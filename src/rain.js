import * as THREE from 'three';
import { audio, load, output, play } from './sound.js';
import { createParticles } from './particles.js';

// Rain: streaks falling around the camera, a wet track that darkens and turns
// glossy, spray thrown up behind the rear tires, less grip, the sound of
// steady rain, and now and then lightning with thunder after it.
//
// set(on) starts or stops it. The track soaks in and dries out over DRY_TIME
// seconds, and `wet` (0 to 1) says how far along it is; main.js scales the
// tires' grip by `grip` and dims the sun and haze by `wet`.
const DROPS = 7000;
const BOX = 50; // m across the square of rain kept around the camera
const BELOW = 6; // m below the camera drops fall to before starting again
const TOP = 22; // m above the camera they start
const FALL = new THREE.Vector3(1.2, -11, 0.6); // m/s, slanted by the wind
const STREAK = 0.5; // m, how long a drop looks as it falls
const WET_GRIP = 0.65; // the share of the dry grip the tires keep in the wet
const DRY_TIME = 4;
const WET_DARKEN = 0.4; // how much darker the soaked track is
const WET_GLOSS = 0.55; // how much less rough
const SPRAY_RATE = 1.6; // spray puffs per second per tire, per m/s
const SPRAY = { life: 0.7, size: 0.25, grow: 1.6, from: 0xc9ced4, to: 0xaeb4ba, opacity: 0.28, gravity: 2, drag: 2.5 };

const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (value, from, size) => from + ((((value - from) % size) + size) % size);

export function createRain(scene) {
  const drops = Float32Array.from({ length: DROPS * 3 }, () => rand(0, BOX));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 6), 3));
  const streaks = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xb4bec8, transparent: true, opacity: 0, depthWrite: false }));
  streaks.frustumCulled = false;
  streaks.visible = false;
  const lightning = new THREE.HemisphereLight(0xdfe6ff, 0x404650, 0);
  scene.add(streaks, lightning);
  const spray = createParticles(scene, 250);
  const tail = FALL.clone().setLength(-STREAK);

  let on = false;
  let wet = 0;
  const surfaces = []; // { material, color, roughness }: the track's, dry
  let sound = null;
  let boltAge = Infinity;
  let nextBolt = rand(6, 12);
  let thunderIn = Infinity;
  let sprayDue = 0;

  function set(next) {
    on = next;
    if (on && !sound) {
      const context = audio();
      sound = new GainNode(context, { gain: 0 });
      sound.connect(output());
      load('rain.mp3').then((buffer) => {
        const source = new AudioBufferSourceNode(context, { buffer, loop: true });
        source.connect(sound);
        source.start();
      });
      load('thunder-1.mp3');
      load('thunder-2.mp3');
    }
  }

  // The track's opaque materials, which soak.
  function setTrack(track) {
    track.traverse((o) => {
      const m = o.isMesh && o.material;
      if (!m || m.transparent || !('roughness' in m) || surfaces.some((s) => s.material === m)) return;
      surfaces.push({ material: m, color: m.color.clone(), roughness: m.roughness });
    });
  }

  // `center` is the camera's position, `tires` the rear tires' contact
  // patches and `velocity` the car's, in world space.
  function update(dt, { center, tires, velocity }) {
    const was = wet;
    wet = THREE.MathUtils.clamp(wet + (on ? dt : -dt) / DRY_TIME, 0, 1);
    if (wet !== was) {
      for (const s of surfaces) {
        s.material.color.copy(s.color).multiplyScalar(1 - WET_DARKEN * wet);
        s.material.roughness = s.roughness * (1 - WET_GLOSS * wet);
      }
    }
    sound?.gain.setTargetAtTime(0.6 * wet, audio().currentTime, 0.4);
    streaks.visible = wet > 0;

    if (streaks.visible) {
      streaks.material.opacity = 0.45 * wet;
      const position = geometry.attributes.position;
      for (let i = 0; i < DROPS; i++) {
        const j = i * 3;
        const x = wrap(drops[j] + FALL.x * dt, center.x - BOX / 2, BOX);
        const y = wrap(drops[j + 1] + FALL.y * dt, center.y - BELOW, BELOW + TOP);
        const z = wrap(drops[j + 2] + FALL.z * dt, center.z - BOX / 2, BOX);
        drops[j] = x;
        drops[j + 1] = y;
        drops[j + 2] = z;
        position.setXYZ(i * 2, x, y, z);
        position.setXYZ(i * 2 + 1, x + tail.x, y + tail.y, z + tail.z);
      }
      position.needsUpdate = true;
    }

    // Spray rises behind the tires, more the faster the car goes.
    const speed = velocity.length();
    if (wet > 0.3 && speed > 4) {
      for (sprayDue += SPRAY_RATE * speed * wet * tires.length * dt; sprayDue >= 1; sprayDue--) {
        const tire = tires[Math.floor(Math.random() * tires.length)];
        const push = velocity.clone().multiplyScalar(rand(0.05, 0.2)).add(new THREE.Vector3(rand(-1, 1), rand(0.8, 2), rand(-1, 1)));
        spray.emit(tire.clone().setY(tire.y + 0.15), push, { ...SPRAY, grow: SPRAY.grow * (0.6 + speed / 50) });
      }
    }
    spray.update(dt);

    // In a downpour lightning flickers twice, and thunder follows.
    if (wet > 0.8) nextBolt -= dt;
    if (nextBolt <= 0) {
      nextBolt = rand(12, 28);
      boltAge = 0;
      thunderIn = rand(0.4, 2.5);
    }
    boltAge += dt;
    lightning.intensity = boltAge < 1.5 ? 4 * Math.exp(-boltAge * 14) + (boltAge > 0.16 ? 3 * Math.exp(-(boltAge - 0.16) * 9) : 0) : 0;
    thunderIn -= dt;
    if (thunderIn <= 0) {
      thunderIn = Infinity;
      if (on) play(Math.random() < 0.5 ? 'thunder-1.mp3' : 'thunder-2.mp3', rand(0.6, 1));
    }
  }

  return {
    set,
    setTrack,
    update,
    get on() {
      return on;
    },
    get wet() {
      return wet;
    },
    get grip() {
      return 1 - (1 - WET_GRIP) * wet;
    },
  };
}
