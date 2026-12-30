import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../src/physics/PhysicsWorld.js';
import { BEYBLADES } from '../src/data/beyblades.js';

await RAPIER.init();

export function runTrial(seed, opts = {}) {
  const {
    verbose = false, control = true, vA = 2.0, vB = 1.9, sA = 238, sB = 216, maxT = 120,
    aiRush = true, rushProb = 0.012,
  } = opts;
  const phys = new PhysicsWorld(RAPIER);
  phys.init();
  phys.world.step();
  const a = phys.spawnBey(BEYBLADES.pegasus, { x: 0, z: 0.265, yaw: Math.PI });
  const b = phys.spawnBey(BEYBLADES.leone, { x: 0, z: -0.265, yaw: 0 });
  let s = seed * 9301 + 49297;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  phys.launchBey(a, { dirX: (rnd() - 0.5) * 0.25, dirZ: -1, speed: vA, spin: sA });
  phys.launchBey(b, { dirX: (rnd() - 0.5) * 0.25, dirZ: 1, speed: vB, spin: sB });
  const impacts = { n: 0, major: 0, max: 0 };
  if (verbose) { const origI = phys.callbacks; }
  let walls = 0; const outs = [];
  phys.callbacks = {
    onImpact: (e) => { impacts.n++; if (e.major) impacts.major++; impacts.max = Math.max(impacts.max, e.impact); if (verbose && e.major) console.log('   IMPACT t', phys.time.toFixed(2), 'I', e.impact.toFixed(2), 'close', e.closing.toFixed(2)); },
    onWall: (e) => { walls++; if (verbose) console.log('   WALL', e.bey.id, 't', phys.time.toFixed(2), e.strength.toFixed(2)); },
    onOut: (bey) => outs.push(bey.id + '@' + phys.time.toFixed(1)),
    onSpinOut: (bey) => outs.push(bey.id + ' spin@' + phys.time.toFixed(1)),
  };
  const dt = 1 / 360;
  let t = 0, maxR = 0, maxTilt = 0, minY = 1, ended = null, endedAt = 0;
  const orbitDir = [1, -1];
  for (let i = 0; i < 360 * maxT; i++) {
    if (control) {
      for (const [me, foe, idx] of [[a, b, 0], [b, a, 1]]) {
        if (!me.alive || !foe.alive) { phys.setControl(me, 0, 0, false); continue; }
        const dx = foe.pos.x - me.pos.x, dz = foe.pos.z - me.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        // approach + orbit: tries to stay near center while engaging
        const centerPull = 0.35 * Math.min(1, Math.hypot(me.pos.x, me.pos.z) / 0.35);
        const cx = -me.pos.x, cz = -me.pos.z;
        let ux = 0, uz = 0;
        if (d > 0.075) { ux += (dx / d) * 0.9; uz += (dz / d) * 0.9; }
        ux += -(dz / d) * 0.55 * orbitDir[idx]; uz += (dx / d) * 0.55 * orbitDir[idx];
        ux += (cx / (Math.hypot(cx, cz) || 1)) * centerPull; uz += (cz / (Math.hypot(cx, cz) || 1)) * centerPull;
        const guard = me.stamina < 22 || (me.def.physics.type === 'guard');
        phys.setControl(me, ux, uz, false);
        if (aiRush && d < 0.16 && rnd() < rushProb) phys.requestRush(me);
      }
    }
    phys.step(dt);
    t += dt;
    maxR = Math.max(maxR, Math.hypot(a.pos.x, a.pos.z), Math.hypot(b.pos.x, b.pos.z));
    maxTilt = Math.max(maxTilt, Math.acos(Math.min(1, a.upY)), Math.acos(Math.min(1, b.upY)));
    minY = Math.min(minY, a.pos.y, b.pos.y);
    if (verbose && i % 36 === 0) {
      const fmt = (x) => `r=${Math.hypot(x.pos.x, x.pos.z).toFixed(2)} y=${x.pos.y.toFixed(3)} sp=${x.spin.toFixed(0)} st=${x.stamina.toFixed(0)} up=${x.upY.toFixed(2)}`;
      console.log(`t=${t.toFixed(1)} A[${a.alive ? ' ' : 'x'}]: ${fmt(a)} | B[${b.alive ? ' ' : 'x'}]: ${fmt(b)}`);
    }
    if (!a.alive || !b.alive) {
      if (!ended) { ended = !a.alive && !b.alive ? 'double' : (!a.alive ? 'A' : 'B'); endedAt = t; }
      if (t - endedAt > 1.5) break;
    }
    if (t > maxT - 0.01) { ended = ended || 'timeout'; endedAt = t; }
  }
  return {
    t, ended, winner: null,
    a: { spin: a.spin, alive: a.alive, out: a.out, spinOut: a.spinOut, stamina: a.stamina },
    b: { spin: b.spin, alive: b.alive, out: b.out, spinOut: b.spinOut, stamina: b.stamina },
    impacts, walls, outs, maxR, maxTilt: maxTilt * 57.3, minY,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = Object.fromEntries(process.argv.slice(2).map((s) => s.split('=')).map(([k, v]) => [k, Number(v)]));
  const opts = { ...args };
  if (args.verbose) { runTrial(args.seed || 1, { ...opts, verbose: true }); }
  else {
    for (let seed = 1; seed <= (args.n || 8); seed++) {
      const r = runTrial(seed, opts);
      const fmt = (x) => `${x.alive ? 'alive' : (x.out ? 'OUT' : 'spin')} sp=${x.spin.toFixed(0)}`;
      console.log(JSON.stringify({ seed, t: +r.t.toFixed(1), end: r.ended, A: fmt(r.a), B: fmt(r.b), outs: r.outs, hits: r.impacts.n, major: r.impacts.major, maxI: +r.impacts.max.toFixed(1), walls: r.walls, maxR: +r.maxR.toFixed(2), tilt: +r.maxTilt.toFixed(0) }));
    }
  }
}
