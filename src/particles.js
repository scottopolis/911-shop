import * as THREE from 'three';

// A pool of soft round sprites, reused oldest first: smoke, fire, sparks and
// spray. emit() takes a look, such as SPARK in src/damage.js: life in seconds,
// size and grow in meters from first to last, colors from and to, opacity,
// gravity, drag, and additive for light that glows.
export function createParticles(scene, count) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  const pool = Array.from({ length: count }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, velocity: new THREE.Vector3(), from: new THREE.Color(), to: new THREE.Color() };
  });
  let next = 0;
  return {
    emit(position, velocity, o) {
      const p = pool[next];
      next = (next + 1) % count;
      p.sprite.position.copy(position);
      p.velocity.copy(velocity);
      p.from.set(o.from);
      p.to.set(o.to);
      Object.assign(p, { age: 0, life: o.life, size: o.size, grow: o.grow ?? o.size, opacity: o.opacity, gravity: o.gravity ?? 0, drag: o.drag ?? 0 });
      const material = p.sprite.material;
      const blending = o.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
      if (material.blending !== blending) {
        material.blending = blending;
        material.needsUpdate = true;
      }
      material.rotation = Math.random() * Math.PI * 2;
      p.sprite.visible = true;
    },
    update(dt) {
      for (const p of pool) {
        if (!p.sprite.visible) continue;
        p.age += dt;
        const t = p.age / p.life;
        if (t >= 1) {
          p.sprite.visible = false;
          continue;
        }
        p.velocity.y -= p.gravity * dt;
        p.velocity.multiplyScalar(Math.exp(-p.drag * dt));
        p.sprite.position.addScaledVector(p.velocity, dt);
        p.sprite.scale.setScalar(p.size + (p.grow - p.size) * t);
        p.sprite.material.color.copy(p.from).lerp(p.to, t);
        p.sprite.material.opacity = p.opacity * Math.min(1, t * 8) * (1 - t);
      }
    },
    clear() {
      for (const p of pool) p.sprite.visible = false;
    },
  };
}
