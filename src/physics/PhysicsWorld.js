/**
 * Rapier-powered battle simulation.
 * Pure JS (no rendering imports) so it can also be exercised from Node for tuning.
 *
 * Model summary
 *  - Stadium: static trimesh matching the rendered concave bowl + banked wall + lip.
 *  - Beyblade: one dynamic rigid body with two colliders:
 *      body cylinder (wheel/ring collision) + a small tip collider (stadium contact).
 *  - Spin is the rigid body's real yaw angular velocity, driven at launch and
 *    damped by friction/energy loss. A gyroscopic righting torque keeps a
 *    spinning top upright; as spin drops the top wobbles and topples.
 *  - Impacts are detected from Rapier collision events, augmented with
 *    physically-motivated spin damage and clash impulses (no teleporting).
 */
import { STADIUM, bowlHeight, buildCollisionMesh, collisionHeight } from './stadiumShape.js';

export const PHYSICS_DT = 1 / 360;

// Collision layers: beys collide physically with the stadium only. Bey-vs-bey
// contacts are resolved by _checkBeyCollisions() using real impulses, because
// Rapier's solver bleeds unrealistic spin when two 240 rad/s cylinders touch.
const GROUP_BEY = 0x0001;
const GROUP_STADIUM = 0x0002;
const groups = (membership, filter) => ((membership << 16) | filter) >>> 0;

export class PhysicsWorld {
  constructor(RAPIER) {
    this.R = RAPIER;
    this.world = null;
    this.eventQueue = null;
    this.stadiumCollider = null;
    this.beys = [];
    this.colliderMap = new Map();
    this.pairCooldown = new Map();
    this.time = 0;
    this.callbacks = {};
    this.stats = { collisions: 0, majorImpacts: 0 };
    // Reused Rapier vector/rotation targets: no allocation in the 360 Hz step.
    this._sPos = { x: 0, y: 0, z: 0 };
    this._sRot = { x: 0, y: 0, z: 0, w: 1 };
    this._sVel = { x: 0, y: 0, z: 0 };
    this._sAng = { x: 0, y: 0, z: 0 };
    this._sOut = { x: 0, y: 0, z: 0 };
    this._sOutRot = { x: 0, y: 0, z: 0, w: 1 };
  }

  init() {
    const R = this.R;
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS_DT;
    this.eventQueue = new R.EventQueue(true);

    // --- stadium (heightfield matching the rendered concave bowl + wall) ----
    const mesh = buildCollisionMesh();
    const groundBody = this.world.createRigidBody(R.RigidBodyDesc.fixed());
    const groundDesc = R.ColliderDesc.trimesh(mesh.positions, mesh.indices)
      .setFriction(0.46)
      .setRestitution(0.24)
      .setCollisionGroups(groups(GROUP_STADIUM, GROUP_BEY));
    this.stadiumCollider = this.world.createCollider(groundDesc, groundBody);
    // Reused per-step drain callback (avoids allocating a closure 360×/s).
    this._drainOne = (h1, h2, started) => {
      if (!started) return;
      const a = this.colliderMap.get(h1);
      const b = this.colliderMap.get(h2);
      const hit = a || b;
      if (!hit || hit.part !== 'body' || !hit.bey.alive || !hit.bey.launched) return;
      const otherHandle = a ? h2 : h1;
      if (otherHandle === this.stadiumCollider.handle) this._onWallHit(hit.bey);
    };
    return this;
  }

  clear() {
    for (const bey of this.beys) {
      if (bey.rb) this.world.removeRigidBody(bey.rb);
    }
    this.beys.length = 0;
    this.colliderMap.clear();
    this.pairCooldown.clear();
    this.time = 0;
    this.stats = { collisions: 0, majorImpacts: 0 };
  }

  /** Create a dynamic Beyblade body resting at its tip contact point. */
  spawnBey(def, { isAI = false, x = 0, z = 0, yaw = 0 } = {}) {
    const R = this.R;
    const p = def.physics;
    const y = bowlHeight(Math.hypot(x, z)) + 0.0015;
    const half = Math.sin(yaw / 2);
    const rbDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation({ x: 0, y: half, z: 0, w: Math.cos(yaw / 2) })
      .setLinearDamping(p.linearDamping)
      // yaw decay is modeled explicitly in _postStep (linear + spin-proportional)
      // and XZ wobble damping in _applyGyro/_postStep, so Rapier's own angular
      // damping is disabled (it would silently add 0.15/s to the yaw spin).
      .setAngularDamping(0)
      // held in the launcher: no gravity until launchBey() releases it
      .setGravityScale(0)
      .setCcdEnabled(false)
      .setCanSleep(false);
    const rb = this.world.createRigidBody(rbDesc);

    // main wheel/ring collider — a ring of small spheres rather than one
    // cylinder. Spheres are rotation-invariant, so a 240 rad/s top does not
    // jitter against the banked wall the way a spinning cylinder trimesh contact
    // does; two rows approximate the wheel's top and bottom rim.
    const bodyH = p.bodyTop - p.bodyBottom;
    const rimR = 0.0072;
    const rimRing = Math.max(0.004, p.bodyRadius - rimR);
    const rimRows = [p.bodyBottom + rimR, p.bodyTop - rimR];
    const bodyColliders = [];
    for (const yy of rimRows) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const desc = R.ColliderDesc.ball(rimR)
          .setTranslation(Math.cos(a) * rimRing, yy, Math.sin(a) * rimRing)
          .setDensity(p.density / 16)
          .setFriction(0)
          .setRestitution(p.restitution)
          .setFrictionCombineRule(R.CoefficientCombineRule.Min)
          .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
          .setCollisionGroups(groups(GROUP_BEY, GROUP_STADIUM))
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
        const c = this.world.createCollider(desc, rb);
        bodyColliders.push(c);
        this.colliderMap.set(c.handle, { bey: null, part: 'body' });
      }
    }
    // (the map entries are bound to the bey object once it exists below)
    const bodyCollider = bodyColliders[0];

    // tip collider (the only part touching the stadium surface)
    let tipDesc;
    // Both tips use a small rounded contact collider: the WB is a true ball and
    // the RF's flat rubber puck is approximated by a slightly smaller ball so
    // that its spinning contact is stable against the heightfield.
    tipDesc = R.ColliderDesc.ball(p.tipRadius).setTranslation(0, p.tipRadius, 0);
    tipDesc
      .setDensity(p.density)
      .setFriction(p.tipFriction)
      .setRestitution(0.04)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
      .setCollisionGroups(groups(GROUP_BEY, GROUP_STADIUM))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
    const tipCollider = this.world.createCollider(tipDesc, rb);

    const bey = {
      def,
      id: def.id,
      isAI,
      rb,
      bodyCollider,
      tipCollider,
      alive: true,
      out: false,
      spinOut: false,
      launched: false,
      launchTime: -10,
      stamina: 100,
      guarding: false,
      rushTimer: 0,
      rushCooldown: 0,
      guardLock: 0,
      lastWallHit: -10,
      lastHitTime: -10,
      slowTime: 0,
      control: { x: 0, z: 0, guard: false },
      spin: 0,
      maxSpin: p.maxSpin,
      mass: rb.mass(),
      inertia: 0.5 * rb.mass() * p.bodyRadius * p.bodyRadius,
      // latest world transform, used by the renderer
      pos: { x, y, z },
      quat: { x: 0, y: half, z: 0, w: Math.cos(yaw / 2) },
      // transform before the latest step, for render interpolation
      prevPos: { x, y, z },
      prevQuat: { x: 0, y: half, z: 0, w: Math.cos(yaw / 2) },
      vel: { x: 0, y: 0, z: 0 },
      upY: 1,
    };
    bey.bodyColliders = bodyColliders;
    for (const c of bodyColliders) this.colliderMap.get(c.handle).bey = bey;
    this.colliderMap.set(tipCollider.handle, { bey, part: 'tip' });
    this.beys.push(bey);
    return bey;
  }

  launchBey(bey, { dirX = 0, dirZ = -1, speed = 3.0, spin = 220 } = {}) {
    const len = Math.hypot(dirX, dirZ) || 1;
    const rb = bey.rb;
    const out = this._sOut;
    rb.setGravityScale(1, true);
    out.x = (dirX / len) * speed; out.y = 0; out.z = (dirZ / len) * speed;
    rb.setLinvel(out, true);
    out.x = 0; out.y = spin; out.z = 0;
    rb.setAngvel(out, true);
    bey.spin = spin;
    bey.launched = true;
    bey.launchTime = this.time;
  }

  setControl(bey, x, z, guard = false) {
    if (!bey) return;
    bey.control.x = x;
    bey.control.z = z;
    bey.control.guard = !!guard;
  }

  requestRush(bey, dirX = 0, dirZ = 0) {
    if (!bey || !bey.alive || !bey.launched) return false;
    const p = bey.def.physics;
    if (bey.rushCooldown > 0 || bey.stamina < p.rushCost) return false;
    // brief settle window after launch so a rush can't stack on top of the
    // launch throw and fire a top straight out of the stadium
    if (this.time - bey.launchTime < 0.55) return false;
    let dx = dirX, dz = dirZ;
    let len = Math.hypot(dx, dz);
    if (len < 0.1) {
      // default: charge straight at the opponent
      const other = this.otherBey(bey);
      if (other) {
        dx = other.pos.x - bey.pos.x;
        dz = other.pos.z - bey.pos.z;
        len = Math.hypot(dx, dz) || 1;
      } else {
        dx = 0; dz = -1; len = 1;
      }
    }
    dx /= len; dz /= len;
    // Don't let a rush double as a ramp over the lip: at the edge of the dish
    // a rush that points outward would carry the rusher itself out of the
    // stadium. The top can still steer or be knocked out by a clash there.
    const rMe = Math.hypot(bey.pos.x, bey.pos.z);
    if (rMe > 0.3) {
      const outward = (dx * bey.pos.x + dz * bey.pos.z) / (rMe || 1);
      if (outward > 0.15 && rMe + outward * 0.12 > 0.39) return false;
    }
    bey.rushCooldown = p.rushCooldown;
    bey.rushTimer = 0.46;
    bey.stamina = Math.max(0, bey.stamina - p.rushCost);
    const m = bey.mass;
    // Burst toward the target speed instead of adding it on top of the current
    // velocity, so a rush from a slow drift and a rush from a charge both peak
    // at the same readable rush speed (p.rushSpeed) rather than compounding
    // into a launch over the rim.
    const lv = bey.rb.linvel(this._sVel);
    const along = lv.x * dx + lv.z * dz;
    const sideX = (lv.x - dx * along) * 0.55;
    const sideZ = (lv.z - dz * along) * 0.55;
    const rushAlong = along < p.rushSpeed ? p.rushSpeed : along;
    const out = this._sOut;
    out.x = dx * rushAlong + sideX; out.y = lv.y; out.z = dz * rushAlong + sideZ;
    bey.rb.setLinvel(out, true);
    out.x = 0; out.y = m * 0.22; out.z = 0;
    bey.rb.applyImpulse(out, true);
    // attacking flurry costs a sliver of spin
    bey.spin = Math.max(0, bey.spin - p.rushSpinCost);
    const av = bey.rb.angvel(this._sAng);
    out.x = av.x; out.y = Math.sign(av.y || 1) * bey.spin; out.z = av.z;
    bey.rb.setAngvel(out, true);
    this.callbacks.onRush?.(bey, dx, dz);
    return true;
  }

  otherBey(bey) {
    return this.beys.find((b) => b !== bey) || null;
  }

  /** Advance one fixed step. */
  step(dt) {
    this.time += dt;
    for (const bey of this.beys) {
      Object.assign(bey.prevPos, bey.pos);
      Object.assign(bey.prevQuat, bey.quat);
    }
    for (const bey of this.beys) {
      if (!bey.launched) continue;
      this._applyControl(bey, dt);
      this._applyGyro(bey, dt);
    }
    this.world.timestep = dt;
    this.world.step(this.eventQueue);
    this._drainEvents();
    for (const bey of this.beys) {
      if (!bey.launched) continue;
      this._postStep(bey, dt);
    }
    this._checkBeyCollisions();
  }

  _applyControl(bey, dt) {
    const p = bey.def.physics;
    const rb = bey.rb;
    if (bey.rushTimer > 0) bey.rushTimer = Math.max(0, bey.rushTimer - dt);
    if (bey.rushCooldown > 0) bey.rushCooldown = Math.max(0, bey.rushCooldown - dt);
    if (bey.guardLock > 0) bey.guardLock = Math.max(0, bey.guardLock - dt);

    const alive = bey.alive;
    const spinFrac = Math.min(1, Math.max(0, bey.spin / bey.maxSpin));
    const c = bey.control;
    const moving = alive && (Math.abs(c.x) + Math.abs(c.z) > 0.08);
    const wantsGuard = alive && c.guard && bey.stamina > 0.5 && bey.rushTimer <= 0;
    bey.guarding = wantsGuard;

    // stamina economy: recovers quickly at rest, slowly while steering or
    // guarding, so a top is never stuck at zero just for staying mobile.
    // Rushes and absorbed hits are what actually empty the tank.
    const activeMove = bey.guarding || moving;
    bey.stamina += p.staminaRegen * (activeMove ? 0.32 : 1) * dt;
    if (bey.guarding) bey.stamina -= p.guardCost * dt;
    else if (moving) bey.stamina -= p.moveCost * dt * Math.min(1, Math.hypot(c.x, c.z));
    bey.stamina = Math.min(100, Math.max(0, bey.stamina));

    if (!alive) return;

    if (moving) {
      let mx = c.x, mz = c.z;
      const mlen = Math.hypot(mx, mz);
      if (mlen > 1) { mx /= mlen; mz /= mlen; }
      const tired = bey.stamina <= 0.01 ? 0.4 : 1;
      const accel = p.moveAccel * (0.34 + 0.66 * spinFrac) * (bey.guarding ? 0.32 : 1) * tired * (bey.rushTimer > 0 ? 0.2 : 1);
      const m = bey.mass;
      const v = rb.linvel(this._sVel);
      // limit top speed for controllable, readable movement (external impulses can exceed it)
      const maxSp = p.maxSpeed * (0.5 + 0.5 * spinFrac) * (bey.guarding ? 0.55 : 1);
      const along = v.x * mx + v.z * mz;
      const throttled = along > maxSp ? 0.12 : 1;
      // steady thrust over this fixed step (applyImpulse -> force * dt; using
      // addForce here would accumulate persistently across Rapier steps)
      const out = this._sOut;
      out.x = mx * accel * m * throttled * dt; out.y = 0; out.z = mz * accel * m * throttled * dt;
      rb.applyImpulse(out, true);
      // light brake when above the control speed so inputs feel crisp
      if (along > maxSp * 1.25 && bey.rushTimer <= 0) {
        const k = Math.max(0, 1 - 3.2 * dt);
        out.x = v.x * k; out.y = v.y; out.z = v.z * k;
        rb.setLinvel(out, true);
      }
    }
  }

  _applyGyro(bey, dt) {
    const rb = bey.rb;
    const q = rb.rotation(this._sRot);
    // world-space up axis of the top: (0,1,0) rotated by q
    const upX = 2 * (q.x * q.y - q.w * q.z);
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    const upZ = 2 * (q.y * q.z + q.w * q.x);
    const spinFrac = Math.min(1, Math.max(0, Math.abs(bey.spin) / bey.maxSpin));
    const av = rb.angvel(this._sAng);
    const out = this._sOut;
    // gyroscopic righting: stronger with more spin; guard adds extra stability
    const power = spinFrac * (bey.guarding ? 1.35 : 1) * (bey.rushTimer > 0 ? 0.85 : 1);
    if (power > 0.005) {
      const k = 5200; // angular acceleration (rad/s^2) per radian of tilt
      const ax = -upZ, az = upX;
      out.x = ax * bey.inertia * k * power * dt; out.y = 0; out.z = az * bey.inertia * k * power * dt;
      rb.applyTorqueImpulse(out, true);
    }
    // precession / wobble damping, scaled by spin
    const dampXZ = Math.exp(-(2.0 + 22.0 * power) * dt);
    // subtle disequilibrium wobble as spin runs low (only while still alive)
    if (bey.alive && spinFrac < 0.35 && spinFrac > 0.02) {
      const wob = (0.35 - spinFrac) * 5.5;
      out.x = Math.sin(this.time * 9.0 + (bey.isAI ? 1.7 : 0)) * bey.inertia * wob * dt;
      out.y = 0;
      out.z = Math.cos(this.time * 7.3 + (bey.isAI ? 0.4 : 0)) * bey.inertia * wob * dt;
      rb.applyTorqueImpulse(out, true);
    }
    bey.upY = upY;
  }

  _postStep(bey, dt) {
    const p = bey.def.physics;
    const rb = bey.rb;
    const t = rb.translation(this._sPos);
    const r = rb.rotation(this._sRot);
    const v = rb.linvel(this._sVel);
    bey.pos.x = t.x; bey.pos.y = t.y; bey.pos.z = t.z;
    bey.quat.x = r.x; bey.quat.y = r.y; bey.quat.z = r.z; bey.quat.w = r.w;
    bey.vel.x = v.x; bey.vel.y = v.y; bey.vel.z = v.z;

    // spin decay (linear + proportional) and extra costs for actions.
    // bey.spin is the authoritative yaw rate: Rapier contact impulses can
    // otherwise trade large chunks of yaw for tiny tilt during a wall hit.
    // Wall/friction spin loss is applied explicitly in _onWallHit/_loseSpin.
    const av = rb.angvel(this._sAng);
    let spin = bey.spin;
    const absSpin = Math.abs(spin);
    const sign = spin >= 0 ? 1 : -1;
    let decay = p.spinDecayBase + p.spinDecayLinear * absSpin;
    if (bey.guarding) decay += 0.4;
    if (bey.stamina <= 0.01) decay += 0.8;
    if (bey.alive) {
      spin -= sign * decay * dt;
    } else {
      // after the battle is decided let the top wind down gently
      spin -= sign * (decay * 0.9) * dt;
    }
    if (sign > 0 && spin < 0 && bey.alive) spin = 0;
    if (sign < 0 && spin > 0 && bey.alive) spin = 0;

    const dampXZ = Math.exp(-(bey.alive ? 1.0 : 0.25) * dt);
    const out = this._sOut;
    if (bey.alive) {
      out.x = av.x * dampXZ; out.y = spin; out.z = av.z * dampXZ;
      rb.setAngvel(out, true);
    } else {
      out.x = av.x; out.y = spin; out.z = av.z;
      rb.setAngvel(out, true);
    }
    bey.spin = spin;

    // Grounded vertical-velocity limit. A spinning top's tip is in permanent
    // contact with the dish: real tops do not bounce. Trimesh contact solving
    // can convert a fast slide into a spurious upward "catapult" at triangle
    // seams; clamping vy while the tip is near the surface absorbs that energy
    // the way a real rubber/ball tip would. Just after a genuine clash the
    // limit is loosened so a heavy hit can still pop a top over the lip.
    if (bey.alive && !bey.out) {
      const groundY = collisionHeight(Math.hypot(bey.pos.x, bey.pos.z));
      if (bey.pos.y < groundY + 0.03) {
        const vyMax = this.time - bey.lastHitTime < 0.25 ? 1.35 : 0.95;
        if (v.y > vyMax) {
          out.x = v.x; out.y = vyMax; out.z = v.z;
          rb.setLinvel(out, true);
          bey.vel.y = vyMax;
        }
      }
    }

    // numerical safety rails (never expected in normal play, protects the
    // particle lookups from a stray NaN or solver spike)
    if (!Number.isFinite(bey.pos.x + bey.pos.y + bey.pos.z + bey.spin + bey.upY)) {
      this._resetBey(bey);
    } else {
      const sp3 = Math.hypot(v.x, v.y, v.z);
      if (sp3 > 7) {
        const k = 7 / sp3;
        out.x = v.x * k; out.y = v.y * k; out.z = v.z * k;
        rb.setLinvel(out, true);
      }
    }

    stillCheck(bey, dt, this);
  }

  _resetBey(bey) {
    const out = this._sOut;
    out.x = 0; out.y = 0.05; out.z = 0;
    bey.rb.setTranslation(out, true);
    out.x = 0; out.y = 0; out.z = 0;
    bey.rb.setLinvel(out, true);
    bey.rb.setAngvel(out, true);
    const rot = this._sOutRot;
    rot.x = 0; rot.y = 0; rot.z = 0; rot.w = 1;
    bey.rb.setRotation(rot, true);
    bey.spin = 0; bey.vel.x = bey.vel.y = bey.vel.z = 0; bey.upY = 1;
  }

  /** Resolve bey-vs-bey contact with impulses and spin damage. */
  _checkBeyCollisions() {
    const a = this.beys[0];
    const b = this.beys[1];
    if (!a || !b || !a.launched || !b.launched) return;
    // ignore beys that have clearly left the stadium or are airborne apart
    if (a.out || b.out) return;
    const dx = b.pos.x - a.pos.x;
    const dz = b.pos.z - a.pos.z;
    const dist = Math.hypot(dx, dz);
    const sumR = a.def.physics.bodyRadius + b.def.physics.bodyRadius;
    if (dist > sumR + 0.0008) return;
    const dead = !a.alive || !b.alive;
    if (Math.abs(a.pos.y - b.pos.y) > (dead ? 0.09 : 0.034)) return;
    if (dead) {
      this._separatePair(a, b, dist, dx, dz, sumR);
      return;
    }
    // The top edges touching is still a clash; treat any horizontal overlap as contact.
    this._onBeyClash(a, b, 1, 2, dist, dx, dz);
  }

  /** After the round is decided, keep a dead/toppled top from sitting inside the winner. */
  _separatePair(a, b, dist, dx, dz, sumR) {
    const overlap = sumR - dist;
    if (overlap <= 0) return;
    let nx = 1, nz = 0;
    if (dist > 1e-5) { nx = dx / dist; nz = dz / dist; }
    const total = Math.min(0.006, overlap * 0.5);
    const aShare = a.alive && !b.alive ? 0.25 : !a.alive && b.alive ? 0.75 : 0.5;
    const bShare = 1 - aShare;
    const pos = this._sPos;
    pos.x = a.pos.x - nx * total * aShare; pos.y = a.pos.y; pos.z = a.pos.z - nz * total * aShare;
    a.rb.setTranslation(pos, true);
    pos.x = b.pos.x + nx * total * bShare; pos.y = b.pos.y; pos.z = b.pos.z + nz * total * bShare;
    b.rb.setTranslation(pos, true);
    a.pos.x -= nx * total * aShare; a.pos.z -= nz * total * aShare;
    b.pos.x += nx * total * bShare; b.pos.z += nz * total * bShare;
    const invA = 1 / a.mass, invB = 1 / b.mass;
    const closing = -((b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz);
    if (closing > 0) {
      const jn = (closing * 1.05) / (invA + invB);
      const out = this._sOut;
      out.x = -nx * jn; out.y = 0; out.z = -nz * jn;
      a.rb.applyImpulse(out, true);
      out.x = nx * jn; out.y = 0; out.z = nz * jn;
      b.rb.applyImpulse(out, true);
    }
  }

  _drainEvents() {
    this.eventQueue.drainCollisionEvents(this._drainOne);
  }

  _onBeyClash(a, b, h1, h2, dist, dx, dz) {
    if (!a.alive && !b.alive) return;
    const key = 'beys';
    const last = this.pairCooldown.get(key) ?? -10;
    if (this.time - last < 0.10) return;
    const d0 = Math.hypot(dx, dz);
    let nx, nz;
    if (d0 > 1e-5) { nx = dx / d0; nz = dz / d0; }
    else {
      // perfectly stacked: separate along the relative velocity (or +X fallback)
      const rvx0 = b.vel.x - a.vel.x, rvz0 = b.vel.z - a.vel.z;
      const rl = Math.hypot(rvx0, rvz0);
      nx = rl > 0.01 ? -rvx0 / rl : 1; nz = rl > 0.01 ? -rvz0 / rl : 0;
    }
    this.pairCooldown.set(key, this.time);
    const sumR = a.def.physics.bodyRadius + b.def.physics.bodyRadius;

    // closing speed along the line of centres
    const rvx = b.vel.x - a.vel.x;
    const rvz = b.vel.z - a.vel.z;
    const closing = Math.max(0, -(rvx * nx + rvz * nz));
    // tangential surface-speed mismatch from the two spinning wheels
    const spinDiff = Math.abs(a.spin - b.spin);
    const spinSpeed = spinDiff * 0.5 * (a.def.physics.bodyRadius + b.def.physics.bodyRadius) * 0.5;
    const tangential = Math.hypot(rvx - (rvx * nx + rvz * nz) * nx, rvz - (rvx * nx + rvz * nz) * nz);
    let impact = 0.35 + closing * 1.55 + spinSpeed * 0.55 + tangential * 0.35;
    impact = Math.min(impact, 9.5);

    this.stats.collisions++;
    const major = impact >= 2.55;
    if (major) this.stats.majorImpacts++;

    // --- spin damage & attack/defense traits ------------------------------
    const baseDmg = 0.22 + impact * 1.02;
    const aRush = a.rushTimer > 0 ? 1.35 : 1;
    const bRush = b.rushTimer > 0 ? 1.35 : 1;
    const dmgToA = baseDmg * b.def.physics.dealSpinMult * bRush * (a.guarding ? a.def.physics.guardAbsorb : 1) * a.def.physics.takeSpinMult;
    const dmgToB = baseDmg * a.def.physics.dealSpinMult * aRush * (b.guarding ? b.def.physics.guardAbsorb : 1) * b.def.physics.takeSpinMult;
    this._loseSpin(a, dmgToA);
    this._loseSpin(b, dmgToB);

    // --- normal restitution impulse: reverse part of the closing velocity ----
    const rest = 0.38;
    const invA = 1 / a.mass, invB = 1 / b.mass;
    const jn = closing > 0.02 ? ((1 + rest) * closing) / (invA + invB) : 0;
    if (jn > 0) {
      // a (or sliver) positional overlap nudge keeps centres from stacking
      const overlap = Math.max(0, sumR - dist);
      const bias = overlap > 0 ? overlap * 38 : 0;
      const jn2 = jn + bias / (invA + invB);
      const out = this._sOut;
      out.x = -nx * jn2; out.y = 0; out.z = -nz * jn2;
      a.rb.applyImpulse(out, true);
      out.x = nx * jn2; out.y = 0; out.z = nz * jn2;
      b.rb.applyImpulse(out, true);
    }

    // --- clash pop + separation impulse (real impulses, no teleporting) ----
    const excess = Math.max(0, impact - 1.5);
    const sep = 0.10 + 0.21 * Math.min(excess, 4.2);
    const pop = 0.01 + 0.032 * Math.min(excess, 4.2);
    const aGuard = a.guarding ? 0.55 : 1;
    const bGuard = b.guarding ? 0.55 : 1;
    const sepA = sep * a.def.physics.knockback * aGuard * (a.rushTimer > 0 ? 1.12 : 1);
    const sepB = sep * b.def.physics.knockback * bGuard * (b.rushTimer > 0 ? 1.12 : 1);
    const popA = pop * a.def.physics.popScale * (a.guarding ? 0.62 : 1);
    const popB = pop * b.def.physics.popScale * (b.guarding ? 0.62 : 1);
    const out = this._sOut;
    out.x = -nx * a.mass * sepA; out.y = a.mass * popA; out.z = -nz * a.mass * sepA;
    a.rb.applyImpulse(out, true);
    out.x = nx * b.mass * sepB; out.y = b.mass * popB; out.z = nz * b.mass * sepB;
    b.rb.applyImpulse(out, true);

    // Cap the impulse-induced launch speed so a rush cannot turn a routine
    // centre clash into a bey flying metres out of the arena.
    for (let i = 0; i < 2; i++) {
      const bey = i === 0 ? a : b;
      const lv = bey.rb.linvel(this._sVel);
      const sp = Math.hypot(lv.x, lv.z);
      const maxH = bey.rushTimer > 0 ? 3.6 : 2.9;
      if (sp > maxH) {
        const k = maxH / sp;
        out.x = lv.x * k; out.y = Math.min(lv.y, 1.25); out.z = lv.z * k;
        bey.rb.setLinvel(out, true);
      }
    }

    a.lastHitTime = this.time;
    b.lastHitTime = this.time;

    // contact point estimate: on the line between centres, at wheel height
    const cx = a.pos.x + nx * Math.min(dist * 0.5, a.def.physics.bodyRadius);
    const cz = a.pos.z + nz * Math.min(dist * 0.5, a.def.physics.bodyRadius);
    const cy = (a.pos.y + b.pos.y) * 0.5 + 0.026;
    this.callbacks.onImpact?.({
      a, b, impact, major,
      position: { x: cx, y: cy, z: cz },
      normal: { x: nx, z: nz },
      closing,
    });
  }

  _loseSpin(bey, amount) {
    if (!bey.alive) return;
    const av = bey.rb.angvel(this._sAng);
    const sign = av.y >= 0 ? 1 : -1;
    bey.spin = Math.max(0, bey.spin - amount);
    const out = this._sOut;
    out.x = av.x; out.y = sign * bey.spin; out.z = av.z;
    bey.rb.setAngvel(out, true);
    // being hit costs a little balance/stamina
    bey.stamina = Math.max(0, bey.stamina - amount * 0.5);
  }

  _onWallHit(bey) {
    if (!bey.alive || !bey.launched) return;
    if (this.time - bey.lastWallHit < 0.2) return;
    const r0 = Math.hypot(bey.pos.x, bey.pos.z);
    // Only count genuine banked-wall contact; ignore stray rim contacts that
    // the solver reports while the top is still bouncing around the dish floor.
    if (r0 < 0.37) return;
    const v = bey.vel;
    const speed = Math.hypot(v.x, v.z);
    if (speed < 0.5) return;
    bey.lastWallHit = this.time;
    const strength = Math.min(1, speed / 2.6);
    // scraping the banked wall bleeds spin and a little outward momentum
    this._loseSpin(bey, 0.45 + strength * 1.6);
    const r = Math.hypot(bey.pos.x, bey.pos.z) || 1;
    const lv = bey.rb.linvel(this._sVel);
    const outN = (lv.x * bey.pos.x + lv.z * bey.pos.z) / r;
    if (outN > 0) {
      const k = 0.22 * strength;
      const out = this._sOut;
      out.x = lv.x - (bey.pos.x / r) * outN * k; out.y = lv.y; out.z = lv.z - (bey.pos.z / r) * outN * k;
      bey.rb.setLinvel(out, true);
    }
    const pr = Math.min(0.438, r + 0.016);
    this.callbacks.onWall?.({
      bey,
      strength,
      position: { x: (bey.pos.x / r) * pr, y: bey.pos.y + 0.026, z: (bey.pos.z / r) * pr },
    });
  }
}

/** Out-of-stadium and spin-out checks, shared by step loop. */
function stillCheck(bey, dt, world) {
  if (!bey.alive) return;
  if (world.time < 0.5) return;
  const r = Math.hypot(bey.pos.x, bey.pos.z);
  if (r > STADIUM.koRadius || bey.pos.y < STADIUM.koBelowY) {
    bey.alive = false;
    bey.out = true;
    world.callbacks.onOut?.(bey);
    return;
  }
  const slow = Math.abs(bey.spin) < 7.5;
  const toppled = bey.upY < 0.32 && Math.abs(bey.spin) < 60;
  if (slow || toppled) {
    bey.slowTime += dt;
    if (bey.slowTime > 0.12) {
      bey.alive = false;
      bey.spinOut = true;
      world.callbacks.onSpinOut?.(bey);
    }
  } else {
    bey.slowTime = 0;
  }
}
