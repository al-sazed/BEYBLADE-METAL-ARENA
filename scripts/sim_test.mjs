import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../src/physics/PhysicsWorld.js';
import { BEYBLADES } from '../src/data/beyblades.js';

await RAPIER.init();

function runTrial(seed, { verbose = false, control = true } = {}) {
  const phys = new PhysicsWorld(RAPIER);
  phys.init();
  const a = phys.spawnBey(BEYBLADES.pegasus, { x: 0, z: 0.265, yaw: Math.PI });
  const b = phys.spawnBey(BEYBLADES.leone, { x: 0, z: -0.265, yaw: 0 });
  // seeded rng
  let s = seed * 9301 + 49297;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  phys.launchBey(a, { dirX: (rnd() - 0.5) * 0.5, dirZ: -1, speed: 2.9, spin: 238 });
  phys.launchBey(b, { dirX: (rnd() - 0.5) * 0.5, dirZ: 1, speed: 2.7, spin: 216 });
  let impacts = { n: 0, major: 0, max: 0 }, walls = 0, outs = [], spins = [];
  phys.callbacks = {
    onImpact: (e) => { impacts.n++; if (e.major) impacts.major++; impacts.max = Math.max(impacts.max, e.impact); },
    onWall: () => { walls++; },
    onOut: (bey) => outs.push(bey.id + '@' + phys.time.toFixed(1)),
    onSpinOut: (bey) => outs.push(bey.id + ' spin@' + phys.time.toFixed(1)),
  };
  const dt = 1 / 360;
  let t = 0, maxR = 0, maxTilt = 0;
  const ai = { rg: rnd() * 6.28, rushT: 0 };
  for (let i = 0; i < 360 * 140; i++) {
    if (control) {
      ai.rg += dt * 1.8;
      // crude chase AI for both
      for (const [me, foe] of [[a, b], [b, a]]) {
        if (!me.alive || !foe.alive) { phys.setControl(me, 0, 0, false); continue; }
        const dx = foe.pos.x - me.pos.x, dz = foe.pos.z - me.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        let len = 0;
        if (d > 0.04) len = 0.8;
        const orbit = 0.55;
        phys.setControl(me, (dx / d) * len - (dz / d) * orbit, (dz / d) * len + (dx / d) * orbit * (me === a ? 1 : -1), false);
      }
    }
    phys.step(dt);
    t += dt;
    maxR = Math.max(maxR, Math.hypot(a.pos.x, a.pos.z), Math.hypot(b.pos.x, b.pos.z));
    maxTilt = Math.max(maxTilt, Math.acos(Math.min(1, a.upY)), Math.acos(Math.min(1, b.upY)));
    if (!a.alive && !b.alive) break;
    if (t > 3 && (!a.alive || !b.alive)) { /* let finish window run a moment */ }
    if (!a.alive || !b.alive) { if (!a.alive && !b.alive) break; }
    if (i % 720 === 0 && verbose) {
      console.log(`t=${t.toFixed(1)} A: r=${Math.hypot(a.pos.x,a.pos.z).toFixed(2)} y=${a.pos.y.toFixed(3)} spin=${a.spin.toFixed(0)} st=${a.stamina.toFixed(0)} up=${a.upY.toFixed(2)} | B: r=${Math.hypot(b.pos.x,b.pos.z).toFixed(2)} y=${b.pos.y.toFixed(3)} spin=${b.spin.toFixed(0)} st=${b.stamina.toFixed(0)} up=${b.upY.toFixed(2)}`);
    }
    if (!a.alive && b.alive) { // simulate 1 more second then stop
      if (a.finishAt === undefined) a.finishAt = t; if (t - a.finishAt > 1.2) break;
    }
    if (!b.alive && a.alive) {
      if (b.finishAt === undefined) b.finishAt = t; if (t - b.finishAt > 1.2) break;
    }
  }
  return { t, a: { spin: a.spin, r: Math.hypot(a.pos.x, a.pos.z), alive: a.alive, out: a.out }, b: { spin: b.spin, r: Math.hypot(b.pos.x, b.pos.z), alive: b.alive, out: b.out }, impacts, walls, outs, maxR, maxTilt, aMass: a.mass, bMass: b.mass };
}

const trials = [];
for (let seed = 1; seed <= 8; seed++) trials.push(runTrial(seed, { verbose: seed === 1 }));
for (const r of trials) console.log(JSON.stringify({ t: +r.t.toFixed(1), A: +r.a.spin.toFixed(0), B: +r.b.spin.toFixed(0), outs: r.outs, hits: r.impacts.n, major: r.impacts.major, maxI: +r.impacts.max.toFixed(1), walls: r.walls, maxR: +r.maxR.toFixed(2), maxTiltDeg: +(r.maxTilt * 57.3).toFixed(0), mA: +r.aMass.toFixed(4), mB: +r.bMass.toFixed(4) }));
