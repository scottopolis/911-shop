import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { play } from './sound.js';

// Red oil drums standing in clusters down the pit lane, the main straight and
// the first corner. A
// bullet sets one off at once. The car knocks one flying, and if it was going
// fast the drum goes off a moment later. Every blast throws the burnt drum
// into the air and sets off the drums close by, one after another.
// `onBlast(center)` does the explosion itself (blast() in src/damage.js).
//
// SPOTS are the clusters' middles, in world space, with how many drums each
// has. `groundAt(point)` finds the height of the track below a point, or null.
const SPOTS = [
  [30, 0.3, 3],
  [45, -6, 4],
  [76, -18, 3],
  [75, 3.5, 2],
  [110, -1.2, 5],
  [150, 3.0, 3],
  [35, 9.5, 4],
  [90, 10, 3],
];
const RADIUS = 0.29; // a 55 gallon drum
const HEIGHT = 0.88;
// The car, in its rig's space (+x forward), reaches this far from its middle.
const CAR_LENGTH = 2.27;
const CAR_WIDTH = 0.95;
const CAR_HEIGHT = 1.3;
const ARMED_SPEED = 6; // m/s: a drum the car hits faster than this goes off
const FUSE = 0.55; // seconds a knocked drum flies before it goes off
const CHAIN = 4.5; // m: drums this close to a blast go off too
const CHAIN_DELAY = 0.06; // seconds per meter between a blast and the next
const GRAVITY = 9.8;

const rand = (a, b) => a + Math.random() * (b - a);

export function createBarrels(scene, { groundAt, onBlast }) {
  const paint = [labelMaterial(), new THREE.MeshStandardMaterial({ color: 0x9e1016, roughness: 0.45, metalness: 0.5 })];
  const charred = new THREE.MeshStandardMaterial({ color: 0x161311, roughness: 0.95, metalness: 0.2 });
  const geometry = drumGeometry();
  const drums = [];
  for (const [x, z, count] of SPOTS) {
    for (let i = 0; i < count; i++) {
      // Packed close, so one blast sets off the rest.
      const angle = (i / count) * Math.PI * 2 + rand(-0.3, 0.3);
      const out = count > 1 ? rand(0.45, 0.8) : 0;
      const mesh = new THREE.Mesh(geometry, paint);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      drums.push({ mesh, home: new THREE.Vector3(x + Math.cos(angle) * out, 0, z + Math.sin(angle) * out), velocity: new THREE.Vector3(), axis: new THREE.Vector3(), rate: 0 });
    }
  }
  const meshes = drums.map((d) => d.mesh);
  const raycaster = new THREE.Raycaster();
  reset();

  // Every drum back on its spot, standing and unburnt.
  function reset() {
    for (const drum of drums) {
      drum.home.y = groundAt(drum.home.clone().setY(2)) ?? 0;
      drum.mesh.position.copy(drum.home);
      drum.mesh.rotation.set(0, rand(0, Math.PI * 2), 0);
      drum.mesh.material = paint;
      Object.assign(drum, { moving: false, burnt: false, fuse: Infinity });
    }
  }

  function detonate(drum) {
    drum.burnt = true;
    drum.fuse = Infinity;
    drum.mesh.material = charred;
    const center = drum.mesh.position.clone();
    onBlast(center);
    // The empty drum goes up, tumbling.
    throwDrum(drum, new THREE.Vector3(rand(-3, 3), rand(9, 14), rand(-3, 3)));
    for (const other of drums) {
      if (other.burnt || other.fuse < Infinity) continue;
      const away = other.mesh.position.clone().sub(center);
      const distance = away.length();
      if (distance > CHAIN) continue;
      other.fuse = CHAIN_DELAY * distance + rand(0.05, 0.15);
      throwDrum(other, away.setY(0).normalize().multiplyScalar(rand(2, 5)).setY(rand(3, 6)));
    }
  }

  function throwDrum(drum, velocity) {
    drum.moving = true;
    drum.velocity.copy(velocity);
    drum.axis.set(rand(-1, 1), rand(-0.3, 0.3), rand(-1, 1)).normalize();
    drum.rate = rand(4, 10);
  }

  // Each frame: the car knocks drums it drives into, drums fly and land, and
  // fuses burn down. `rig` is the car's rig and `velocity` its world-space
  // velocity. Returns how many drums the car struck this frame.
  function update(dt, { rig, velocity }) {
    let struck = 0;
    const speed = velocity.length();
    const turn = new THREE.Quaternion();
    for (const drum of drums) {
      const { mesh } = drum;
      if (rig && !drum.burnt && speed > 1) {
        const local = rig.worldToLocal(mesh.position.clone());
        if (Math.abs(local.x) < CAR_LENGTH + RADIUS && Math.abs(local.z) < CAR_WIDTH + RADIUS && local.y > -1 && local.y < CAR_HEIGHT) {
          struck++;
          play('crash.mp3', 0.3, rand(1.3, 1.5));
          throwDrum(drum, velocity.clone().multiplyScalar(rand(1.1, 1.4)).add(new THREE.Vector3(rand(-1, 1), 2 + speed * 0.2, rand(-1, 1))));
          if (speed > ARMED_SPEED && drum.fuse === Infinity) drum.fuse = FUSE;
        }
      }
      if (drum.moving) {
        drum.velocity.y -= GRAVITY * dt;
        mesh.position.addScaledVector(drum.velocity, dt);
        mesh.quaternion.premultiply(turn.setFromAxisAngle(drum.axis, drum.rate * dt));
        const floor = (groundAt(mesh.position) ?? drum.home.y) + RADIUS;
        if (mesh.position.y < floor) {
          mesh.position.y = floor;
          drum.velocity.set(drum.velocity.x * 0.5, -drum.velocity.y * 0.3, drum.velocity.z * 0.5);
          drum.rate *= 0.5;
          if (drum.velocity.length() < 0.8) {
            // It comes to rest on its side.
            drum.moving = false;
            const yaw = Math.atan2(drum.velocity.x, drum.velocity.z) + rand(-1, 1);
            mesh.rotation.set(Math.PI / 2, yaw, 0, 'YXZ');
          }
        }
      }
      drum.fuse -= dt;
      if (drum.fuse <= 0) detonate(drum);
    }
    return struck;
  }

  // A bullet from `origin` along `direction`, reaching `far` meters, sets off
  // the first unburnt drum in its path. Returns where it struck, or null.
  function shoot(origin, direction, far) {
    raycaster.set(origin, direction);
    raycaster.far = far;
    const hit = raycaster.intersectObjects(meshes.filter((m) => m.material !== charred), false)[0];
    if (!hit) return null;
    detonate(drums[meshes.indexOf(hit.object)]);
    return hit.point;
  }

  return { meshes, update, shoot, reset };
}

// A steel drum standing on its base: its side, which carries the label, then
// lids and the rolled hoops in one more group.
function drumGeometry() {
  const side = new THREE.CylinderGeometry(RADIUS, RADIUS, HEIGHT, 28, 1, true).translate(0, HEIGHT / 2, 0);
  const top = new THREE.CircleGeometry(RADIUS, 28).rotateX(-Math.PI / 2).translate(0, HEIGHT - 0.01, 0);
  const bottom = new THREE.CircleGeometry(RADIUS, 28).rotateX(Math.PI / 2);
  const hoops = [0.012, HEIGHT / 3, (2 * HEIGHT) / 3, HEIGHT - 0.012].map((y) =>
    new THREE.TorusGeometry(RADIUS + 0.004, 0.014, 6, 28).rotateX(Math.PI / 2).translate(0, y, 0),
  );
  return mergeGeometries([side, mergeGeometries([top, bottom, ...hoops])], true);
}

// Worn red paint with a flammable warning on two sides.
function labelMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  g.fillStyle = '#a51219';
  g.fillRect(0, 0, 512, 256);
  // Streaks of grime running down, and scuffs.
  for (let i = 0; i < 140; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,10,8' : '200,90,70'},${rand(0.04, 0.14)})`;
    g.fillRect(rand(0, 512), rand(0, 256), rand(1, 6), rand(10, 120));
  }
  for (const x of [128, 384]) {
    g.fillStyle = '#f2efe6';
    g.fillRect(x - 46, 70, 92, 116);
    g.save();
    g.translate(x, 116);
    g.rotate(Math.PI / 4);
    g.fillStyle = '#e8401c';
    g.fillRect(-28, -28, 56, 56);
    g.strokeStyle = '#111';
    g.lineWidth = 3;
    g.strokeRect(-24, -24, 48, 48);
    g.restore();
    g.fillStyle = '#111';
    g.font = 'bold 26px sans-serif';
    g.textAlign = 'center';
    g.fillText('3', x, 126);
    g.font = 'bold 13px sans-serif';
    g.fillText('FLAMMABLE', x, 176);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5, metalness: 0.45 });
}
