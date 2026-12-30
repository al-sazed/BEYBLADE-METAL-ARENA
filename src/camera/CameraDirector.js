/**
 * CameraDirector — one damped camera rig for every shot in the game.
 *
 * States: loading → menu → select → launch → battle (overview / tracking /
 * impact / recovery sub-states, blended continuously) → closeup (slow-mo
 * finish) → victory / defeat. Every target change is eased with a
 * frame-rate-independent exponential approach; impacts feed a critically
 * damped spring kick instead of teleporting or jittering the camera.
 */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/utils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _dir = new THREE.Vector3();
// Per-frame scratch vectors. `_computeTargets` runs every frame, so allocating
// fresh Vector3s here was the single largest source of GC churn in the loop.
const _p = new THREE.Vector3();
const _r = new THREE.Vector3();
const _ovPos = new THREE.Vector3();
const _ovLook = new THREE.Vector3();
const _trPos = new THREE.Vector3();
const _trLook = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _focus = new THREE.Vector3();
const _win = new THREE.Vector3();
const _impactLook = new THREE.Vector3();
const _toward = new THREE.Vector3();

export class CameraDirector {
  constructor(camera) {
    this.camera = camera;
    this.reducedMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    this.pos = V(0.3, 0.58, 1.55);
    this.look = V(0, 0.2, -0.4);
    this.fov = 35;
    this.mode = 'loading';
    this.modeTime = 0;
    this.totalTime = 0;
    this.substate = 'loading';

    this.targetPos = V(0.3, 0.58, 1.55);
    this.targetLook = V(0, 0.2, -0.4);
    this.targetFov = 35;

    // impact spring + timers
    this.kickPos = new THREE.Vector3();
    this.kickVel = new THREE.Vector3();
    this.impactTimer = 0;
    this.impactDuration = 0.42;
    this.impactStrength = 0;
    this.impactPoint = new THREE.Vector3();
    this.recoveryTimer = 0;

    // finish focus lock (copied each frame from live physics when omitted)
    this.focusId = null;
    this.orbitAngle = 0.42;
    camera.position.copy(this.pos);
    camera.lookAt(this.look);
    camera.fov = this.fov;
    camera.updateProjectionMatrix();
  }

  /**
   * Switch shot. Position/look are never reset here — the rig eases from its
   * current pose into the new framing.
   */
  setMode(mode, opts = {}) {
    this.mode = mode;
    this.modeTime = 0;
    if (opts.focusId !== undefined) this.focusId = opts.focusId;
    if (mode === 'battle') {
      this.impactTimer = 0;
      this.recoveryTimer = 0;
      this._wasImpact = false;
      this.substate = 'overview';
    } else {
      this.substate = mode;
    }
  }

  /** Feed a real collision impulse into the spring rig. */
  registerImpact(strength = 3, position = null) {
    const s = clamp(strength, 0.4, 9.5);
    const k = this.reducedMotion ? 0.45 : 1;
    this.impactStrength = s;
    this.impactDuration = 0.3 + Math.min(0.28, s * 0.035);
    this.impactTimer = this.impactDuration;
    this.recoveryTimer = 0;
    if (position) this.impactPoint.set(position.x, position.y, position.z);

    // kick along camera-local right/up/back directions so the frame "thuds"
    // without ever breaking the composition
    this.camera.getWorldDirection(_fwd);
    _right.crossVectors(_fwd, _up).normalize();
    const impulse = (0.075 + 0.034 * s) * k;
    const side = Math.sin(this.totalTime * 37.1 + s * 3.0) >= 0 ? 1 : -1;
    this.kickVel.addScaledVector(_right, impulse * 0.62 * side);
    this.kickVel.addScaledVector(_up, impulse * 0.42);
    this.kickVel.addScaledVector(_fwd, -impulse * 0.34);
  }

  /** Small decaying jolt for heavy wall scrapes (no full impact framing). */
  nudge(strength = 0.6) {
    const k = this.reducedMotion ? 0.4 : 1;
    this.camera.getWorldDirection(_fwd);
    _right.crossVectors(_fwd, _up).normalize();
    const j = 0.035 * clamp(strength, 0.2, 1.2) * k;
    this.kickVel.addScaledVector(_right, j * (Math.random() < 0.5 ? -1 : 1));
    this.kickVel.addScaledVector(_up, j * 0.55);
  }

  _beyVec(bey, out) {
    if (!bey) return out.set(0, 0, 0);
    return out.set(bey.pos.x, bey.pos.y, bey.pos.z);
  }

  _computeTargets(ctx, dt) {
    const t = this.totalTime;
    const motion = this.reducedMotion ? 0.35 : 1;
    const player = ctx?.player;
    const rival = ctx?.rival;
    const P = _p;
    const R = _r;
    this._beyVec(player, P);
    this._beyVec(rival, R);

    switch (this.mode) {
      case 'loading': {
        this.targetPos.set(0.42, 0.62, 1.7);
        this.targetLook.set(0, 0.22, -0.9);
        this.targetFov = 34;
        return 2.0;
      }

      case 'menu': {
        // Tight angled orbit on the bowl; the title backdrop is suppressed so
        // the demo battle is the only thing that reads.
        const ang = 0.55 + Math.sin(t * 0.11) * 0.5;
        const radius = 0.72 + Math.sin(t * 0.21 + 0.9) * 0.04 * motion;
        const height = 0.37 + Math.sin(t * 0.33) * 0.018 * motion;
        const cx = Math.sin(ang);
        const cz = Math.cos(ang);
        this.targetPos.set(cx * radius, height, cz * radius);
        this.targetLook.set(0, 0.045, -0.01);
        this.targetFov = 42;
        return 1.9;
      }

      case 'select': {
        const sway = Math.sin(t * 0.5) * 0.022 * motion;
        this.targetPos.set(sway, 0.395 + Math.sin(t * 0.43) * 0.006 * motion, 1.41);
        this.targetLook.set(0, 0.074, 0.545);
        this.targetFov = 34;
        return 2.7;
      }

      case 'launch': {
        const bob = Math.sin(t * 0.7) * 0.006 * motion;
        // subtle aim parallax: camera drifts opposite the aim so the player can read the angle
        const aimShift = (ctx?.aim || 0) * 0.045 * motion;
        this.targetPos.set(-aimShift, 0.5 + bob, 0.83);
        // look below the bowl plane so the player's top (near the camera) sits
        // higher in frame, clear of the launch meter panel at the bottom
        this.targetLook.set(aimShift * 0.35, -0.058, -0.02);
        this.targetFov = 36;
        return 2.8;
      }

      case 'battle': {
        const dx = R.x - P.x;
        const dz = R.z - P.z;
        const d = Math.hypot(dx, dz);
        const mx = (P.x + R.x) * 0.5;
        const mz = (P.z + R.z) * 0.5;

        // --- overview framing: whole dish, readable HUD margins ---
        const ox = clamp(mx * 0.7, -0.18, 0.18);
        const oz = clamp(mz * 0.6, -0.16, 0.16);
        _ovPos.set(ox * 0.9, 0.56 + clamp(d, 0, 0.35) * 0.1, 0.68 + oz * 0.38);
        _ovLook.set(clamp(mx * 0.55, -0.2, 0.2), 0.012, clamp(mz * 0.55, -0.2, 0.2));
        const ovFov = 43;

        // --- tracking framing: push in when the tops are close ---
        const closeness = 1 - smoothstep(0.09, 0.33, d);
        const tx = clamp(mx * 0.86, -0.2, 0.2);
        const tz = clamp(mz * 0.78, -0.18, 0.18);
        _trPos.set(tx, 0.355 + d * 0.42, 0.43 + tz + d * 0.24 + 0.02);
        _trLook.set(clamp(mx * 0.93, -0.22, 0.22), 0.024, clamp(mz * 0.93, -0.22, 0.22));
        const trFov = 37;

        let w = closeness * 0.82;
        // slight breathing so the shot never feels frozen
        const breathe = Math.sin(t * 0.8) * 0.0035 * motion;
        const pos = _ovPos.lerp(_trPos, w);
        pos.y += breathe;
        const look = _ovLook.lerp(_trLook, w);
        let fov = lerp(ovFov, trFov, w);

        // --- impact framing: short, eased punch-in toward the contact point ---
        if (this.impactTimer > 0) {
          this.impactTimer = Math.max(0, this.impactTimer - dt);
          const q = Math.sin(clamp(this.impactTimer / this.impactDuration, 0, 1) * Math.PI);
          const amount = q * (0.35 + 0.65 * Math.min(1, this.impactStrength / 6));
          _dir.set(this.impactPoint.x, this.impactPoint.y, this.impactPoint.z);
          _impactLook.copy(_dir);
          _impactLook.y = 0.026;
          _toward.copy(_impactLook).sub(pos).normalize();
          pos.addScaledVector(_toward, 0.085 * amount);
          look.lerp(_impactLook, 0.55 * amount);
          fov -= 3.4 * amount;
          this.substate = 'impact';
        } else if (this.recoveryTimer > 0) {
          this.recoveryTimer = Math.max(0, this.recoveryTimer - dt);
          const q = Math.sin(clamp(this.recoveryTimer / 0.8, 0, 1) * Math.PI);
          // gently pull back up and re-centre the whole dish
          _tmpVec.set(ox * 0.9, 0.575, 0.71 + oz * 0.35);
          pos.lerp(_tmpVec, 0.35 * q);
          _tmpVec.set(mx * 0.5, 0.01, mz * 0.5);
          look.lerp(_tmpVec, 0.3 * q);
          fov = lerp(fov, ovFov + 0.5, 0.4 * q);
          this.substate = 'recovery';
        } else {
          if (this._wasImpact) this.recoveryTimer = 0.8;
          this.substate = closeness > 0.24 ? 'tracking' : 'overview';
        }
        this._wasImpact = this.impactTimer > 0;
        this.targetPos.copy(pos);
        this.targetLook.copy(look);
        this.targetFov = fov;
        // Track harder once pushed in, so fast top movement doesn't leave the
        // action drifting off-centre; overview framing stays calm and slow.
        if (this.impactTimer > 0) return 9;
        return 2.3 + w * 2.9;
      }

      case 'closeup': {
        // slow-motion finish: orbit low and close around the loser / clash point
        const focus = _focus;
        if (ctx?.finishFocus) {
          focus.set(ctx.finishFocus.x, ctx.finishFocus.y || 0.03, ctx.finishFocus.z);
        } else if (this.focusId === 'player') {
          focus.copy(P);
        } else if (this.focusId === 'rival') {
          focus.copy(R);
        } else {
          focus.copy(P).lerp(R, 0.5);
        }
        if (focus.lengthSq() < 1e-6) focus.set(0, 0.04, 0);
        const fr = Math.hypot(focus.x, focus.z);
        if (fr > 0.3) {
          // ring-out at the lip: shoot from inside the dish, looking outward
          // over the rim so the toppling top stands against the sunset deck
          const outAng = Math.atan2(focus.x, focus.z);
          const ang = outAng + Math.PI + 0.46 + Math.sin(this.modeTime * 0.42) * 0.22;
          const r = 0.46;
          this.targetPos.set(
            focus.x + Math.sin(ang) * r,
            0.3 + Math.sin(this.modeTime * 0.6) * 0.012,
            focus.z + Math.cos(ang) * r,
          );
          // aim a touch above the lip so the subject sits below the announcement
          this.targetLook.set(focus.x, focus.y + 0.085, focus.z);
          this.targetFov = 35;
          return 3.1;
        }
        // spin-out / centre finish: slow orbit around the toppling top
        const ang = 0.38 + Math.sin(this.modeTime * 0.32) * 0.24 + this.modeTime * 0.05;
        const r = 0.4;
        this.targetPos.set(
          focus.x + Math.sin(ang) * r,
          0.245 + Math.sin(this.modeTime * 0.6) * 0.012,
          focus.z + Math.cos(ang) * r,
        );
        this.targetLook.set(focus.x, Math.max(0.035, focus.y + 0.068), focus.z);
        this.targetFov = 34;
        return 3.1;
      }

      case 'victory':
      case 'defeat': {
        const win = _win;
        if (this.focusId === 'player') win.copy(P);
        else if (this.focusId === 'rival') win.copy(R);
        else win.copy(P).lerp(R, 0.5);
        if (win.lengthSq() < 1e-6) win.set(0, 0.04, 0);
        const ang = this.orbitAngle + this.modeTime * (this.mode === 'victory' ? 0.3 : 0.2);
        const r = this.mode === 'victory' ? 0.34 : 0.42;
        const h = this.mode === 'victory' ? 0.215 : 0.25;
        const fov = this.mode === 'victory' ? 33 : 36;
        this.targetPos.set(
          win.x + Math.sin(ang) * r,
          h + Math.sin(this.modeTime * 0.8) * 0.01 * motion,
          win.z + Math.cos(ang) * r,
        );
        // On wide screens the result panel docks to the right, so aim slightly
        // right of the winner to place the top in the open left half of frame.
        const aspect = clamp(ctx?.aspect || 1.6, 0.5, 2.4);
        let lookX = win.x;
        let lookZ = win.z;
        if (aspect > 1.05) {
          const dist = Math.hypot(r, h - (win.y + 0.036));
          const off = 0.36 * dist * Math.tan((fov * Math.PI) / 360) * Math.min(aspect, 2.2);
          lookX += Math.cos(ang) * off;
          lookZ += -Math.sin(ang) * off;
        }
        this.targetLook.set(lookX, Math.max(0.03, win.y + 0.036), lookZ);
        this.targetFov = fov;
        return 2.35;
      }

      default: {
        this.targetPos.set(0.3, 0.55, 1.45);
        this.targetLook.set(0, 0.15, -0.2);
        this.targetFov = 36;
        return 2;
      }
    }
  }

  update(dt, ctx) {
    const step = Math.min(dt, 0.05);
    this.totalTime += step;
    this.modeTime += step;

    const rate = this._computeTargets(ctx, step);

    // --- eased rig translation / look ---
    this.pos.lerp(this.targetPos, damp(rate, step));
    this.look.lerp(this.targetLook, damp(rate * 1.08, step));
    this.fov += (this.targetFov - this.fov) * damp(rate * 1.2, step);

    // --- critically damped spring kick (impacts, wall nudge) ---
    const K = 96;
    const C = 13.5;
    const ax = -K * this.kickPos.x - C * this.kickVel.x;
    const ay = -K * this.kickPos.y - C * this.kickVel.y;
    const az = -K * this.kickPos.z - C * this.kickVel.z;
    this.kickVel.x += ax * step;
    this.kickVel.y += ay * step;
    this.kickVel.z += az * step;
    this.kickPos.addScaledVector(this.kickVel, step);
    const kickLen = this.kickPos.length();
    const maxKick = this.reducedMotion ? 0.018 : 0.048;
    if (kickLen > maxKick) this.kickPos.multiplyScalar(maxKick / kickLen);

    const cam = this.camera;
    cam.position.copy(this.pos).add(this.kickPos);
    cam.lookAt(this.look);
    if (Math.abs(cam.fov - this.fov) > 0.002) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
