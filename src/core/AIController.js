/**
 * AI rival controller. It drives its Beyblade through exactly the same public
 * physics API a human uses — setControl(x, z, guard) and requestRush() — so the
 * AI obeys identical stamina, cooldown and impulse rules.
 *
 * Two personalities (keyed by the bey, so the rival behaves consistently):
 *  - Storm Pegasus: aggressive attacker — closes distance, orbits, rushes often.
 *  - Rock Leone: patient defender — holds the centre, guards incoming rushes
 *    and counter-attacks with timed bursts.
 */

const PERSONALITIES = {
  pegasus: {
    style: 'aggressive',
    reaction: 0.12,
    aimError: 0.045,
    orbit: 0.6,
    orbitFlip: [1.4, 2.8],
    approach: 1.12,
    range: 0.05,
    centerRadius: 0.18,
    centerPull: 0.65,
    rushRange: 0.22,
    rushChance: 0.6,
    rushMinStamina: 10,
    guardChance: 0.4,
    guardMinStamina: 22,
    guardTime: [0.32, 0.62],
    guardCooldown: [1.2, 2.2],
    leadTime: 0.1,
  },
  leone: {
    style: 'defensive',
    reaction: 0.16,
    aimError: 0.04,
    orbit: 0.6,
    orbitFlip: [1.6, 3.0],
    approach: 0.95,
    range: 0.06,
    centerRadius: 0.13,
    centerPull: 0.8,
    rushRange: 0.2,
    rushChance: 0.36,
    rushMinStamina: 16,
    guardChance: 0.45,
    guardMinStamina: 22,
    guardTime: [0.38, 0.72],
    guardCooldown: [1.4, 2.6],
    leadTime: 0.08,
  },
};

export class AIController {
  constructor(physics, me, foe, rng = Math.random) {
    this.physics = physics;
    this.me = me;
    this.foe = foe;
    this.rng = rng;
    this.p = PERSONALITIES[me.id] || PERSONALITIES.leone;
    this.reset();
  }

  reset() {
    const rng = this.rng;
    this.think = 0;
    this.orbitDir = rng() < 0.5 ? -1 : 1;
    this.orbitTimer = 1.2 + rng() * 1.6;
    this.aim = { x: this.foe.pos.x, z: this.foe.pos.z };
    this.guardTimer = 0;
    this.guardCooldown = 0.6 + rng() * 1.2;
    this.decisionClock = 0;
    this.counterRush = 0;
    this.wasFoeRushing = false;
    this.wantGuard = false;
    this.justStartedGuard = false;
    this.lastRushAt = -10;
    this.ramp = 0;
  }

  _range(a, b) {
    return this.p.orbitFlip[0] + this.rng() * (this.p.orbitFlip[1] - this.p.orbitFlip[0]);
  }

  update(dt) {
    const phys = this.physics;
    const me = this.me;
    const foe = this.foe;
    const P = this.p;
    this.justStartedGuard = false;
    if (!me.alive) {
      this.wantGuard = false;
      this.guardTimer = 0;
      phys.setControl(me, 0, 0, false);
      return;
    }

    this.decisionClock += dt;
    this.guardTimer = Math.max(0, this.guardTimer - dt);
    this.guardCooldown = Math.max(0, this.guardCooldown - dt);
    this.orbitTimer -= dt;
    if (this.orbitTimer <= 0) {
      if (this.rng() < 0.72) this.orbitDir *= -1;
      this.orbitTimer = this._range();
    }

    const dx0 = foe.pos.x - me.pos.x;
    const dz0 = foe.pos.z - me.pos.z;
    const distNow = Math.hypot(dx0, dz0);

    // ---- reaction-delayed observation ----
    this.think -= dt;
    if (this.think <= 0) {
      this.think = P.reaction * (0.85 + this.rng() * 0.3);
      const lead = P.leadTime;
      this.aim.x = foe.pos.x + foe.vel.x * lead + (this.rng() - 0.5) * P.aimError;
      this.aim.z = foe.pos.z + foe.vel.z * lead + (this.rng() - 0.5) * P.aimError;
      this._decide(distNow);
    }

    // ---- guard lifecycle ----
    if (this.wantGuard && this.guardTimer <= 0) {
      // guard only while we still have stamina and are not rushing
      if (me.stamina > 2 && me.rushTimer <= 0) {
        this.guardTimer = P.guardTime[0] + this.rng() * (P.guardTime[1] - P.guardTime[0]);
      }
      this.wantGuard = false;
    }
    const guarding = this.guardTimer > 0 && me.stamina > 1.5 && me.rushTimer <= 0;
    if (guarding && !me.guarding) this.justStartedGuard = true;

    // ---- steering vector ----
    let vx = this.aim.x - me.pos.x;
    let vz = this.aim.z - me.pos.z;
    let d = Math.hypot(vx, vz) || 1e-4;
    const ux = vx / d;
    const uz = vz / d;

    let cx = 0;
    let cz = 0;
    // tangential orbit around the rival
    const orbitScale = guarding ? 0.25 : 1;
    cx += -uz * this.orbitDir * P.orbit * orbitScale;
    cz += ux * this.orbitDir * P.orbit * orbitScale;
    // radial approach / spacing
    if (d > P.range) {
      const approach = guarding ? 0.25 : 1;
      cx += ux * P.approach * approach;
      cz += uz * P.approach * approach;
    } else if (d < P.range * 0.72) {
      cx -= ux * 0.65;
      cz -= uz * 0.65;
    }
    // hold home territory near the centre of the dish
    const r = Math.hypot(me.pos.x, me.pos.z);
    if (r > P.centerRadius) {
      const pull = Math.min(1.25, ((r - P.centerRadius) / 0.2) * P.centerPull + (r > 0.34 ? 0.55 : 0));
      cx -= (me.pos.x / r) * pull;
      cz -= (me.pos.z / r) * pull;
    }
    // when rushing, drive straight at the rival
    if (me.rushTimer > 0) {
      cx = ux * 1.2;
      cz = uz * 1.2;
    }

    const len = Math.hypot(cx, cz);
    if (len > 1) {
      cx /= len;
      cz /= len;
    }
    phys.setControl(me, cx, cz, guarding);
  }

  _decide(distNow) {
    const me = this.me;
    const foe = this.foe;
    const P = this.p;
    const rng = this.rng;
    const foeRushing = foe.rushTimer > 0;

    // fresh sighting of an incoming rush → defensive reflex
    if (foeRushing && !this.wasFoeRushing) {
      const blockChance = P.style === 'defensive' ? 0.68 : 0.58;
      if (me.stamina > 14 && this.guardCooldown <= 0 && rng() < blockChance) {
        this.wantGuard = true;
        this.guardCooldown = 1.0 + rng() * 0.8;
        if (P.style === 'defensive') this.counterRush = 0.34 + rng() * 0.16;
      }
    }
    this.wasFoeRushing = foeRushing;

    // counter-attack shortly after absorbing a rush
    if (this.counterRush > 0) {
      this.counterRush -= P.reaction;
      if (this.counterRush <= 0 && distNow < 0.22 && me.stamina >= me.def.physics.rushCost) {
        if (this.physics.requestRush(me)) {
          this.lastRushAt = this.physics.time;
          this.guardTimer = 0;
        }
      }
    }

    if (me.guardTimer > 5) return; // unreachable guard, keep structure clear

    // proactive guarding when under pressure in close quarters
    if (!foeRushing && this.guardTimer <= 0 && this.guardCooldown <= 0 && me.rushTimer <= 0) {
      const underPressure = distNow < 0.14 && foe.alive;
      const lowStamina = me.stamina < 18;
      if (underPressure && me.stamina > P.guardMinStamina && rng() < P.guardChance * 0.18) {
        this.wantGuard = true;
        this.guardCooldown = P.guardCooldown[0] + rng() * (P.guardCooldown[1] - P.guardCooldown[0]);
      } else if (lowStamina && rng() < 0.25 && me.stamina > 6) {
        // catch a breath behind a brief guard
        this.wantGuard = true;
        this.guardCooldown = 1.4 + rng();
      }
    }

    // attacking rush
    if (
      me.rushCooldown <= 0 &&
      me.stamina >= me.def.physics.rushCost + P.rushMinStamina * 0.35 &&
      me.rushTimer <= 0 &&
      this.guardTimer <= 0 &&
      distNow < P.rushRange &&
      distNow > 0.035 &&
      this.physics.time - this.lastRushAt > 0.35
    ) {
      const chance = P.rushChance * (me.stamina > me.def.physics.rushCost + P.rushMinStamina ? 1 : 0.45);
      if (rng() < chance) {
        if (this.physics.requestRush(me)) {
          this.lastRushAt = this.physics.time;
          this.wantGuard = false;
          this.guardTimer = 0;
        }
      }
    }
  }
}
