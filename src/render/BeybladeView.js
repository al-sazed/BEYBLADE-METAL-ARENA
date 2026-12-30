/**
 * Runtime wrapper for one Beyblade GLB.
 *  - upgrades the exported PBR materials for the in-game lighting (transmissive
 *    energy rings, chrome boost, face-bolt sticker texture)
 *  - adds lightweight render-only accents (motion-blur halo, ground spin glow,
 *    guard dome) driven by the real spin/guard state of the simulation
 *  - exposes both physics-synced posing and idle "display" posing (menu/select)
 */
import * as THREE from 'three';
import { makeGlowRingTexture } from './textures.js';
import { clamp01 } from '../core/utils.js';

const _q = new THREE.Quaternion();

let sharedRingGlow = null;

function makeHaloTexture(colorCss) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  ctx.clearRect(0, 0, S, S);
  // soft base ring
  const g = ctx.createRadialGradient(cx, cy, S * 0.26, cx, cy, S * 0.48);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.72, colorCss + 'aa');
  g.addColorStop(0.9, colorCss + '55');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, S / 2, 0, Math.PI * 2);
  ctx.fill();
  // arc streaks (motion blur feel)
  ctx.lineCap = 'round';
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = S * (0.28 + Math.random() * 0.16);
    const len = 0.12 + Math.random() * 0.55;
    ctx.strokeStyle = Math.random() < 0.35 ? 'rgba(255,255,255,' + (0.18 + Math.random() * 0.3) + ')' : colorCss + (0.25 + Math.random() * 0.4).toFixed(2) + ')';
    ctx.lineWidth = 1 + Math.random() * 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a, a + len);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const RING_TOP = { pegasus: 0.0352, leone: 0.0424 };

export class BeybladeView {
  constructor(def, gltf, faceTexture, { isPlayer = false } = {}) {
    this.def = def;
    this.isPlayer = isPlayer;
    this.accent = new THREE.Color(def.accent);
    this.accentSoft = new THREE.Color(def.accentSoft);

    this.root = new THREE.Group();
    this.root.name = `BeyView:${def.id}`;
    this.model = gltf.scene;
    this.root.add(this.model);

    this._upgradeMaterials(faceTexture);
    this._buildAccents();

    // idle animation state
    this.idleYaw = isPlayer ? 0.4 : 2.1;
    this.idleTilt = 0;
    this.guardVis = 0;
    this.haloFrac = 0;
    this.activeSpin = 0;
    this.frozenY = 0;
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  _upgradeMaterials(faceTexture) {
    const def = this.def;
    this.model.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = false;
      obj.frustumCulled = true;
      const mat = obj.material;
      if (!mat) return;
      const name = mat.name || '';
      if (obj.name === 'FaceSticker' || name === 'FaceSticker') {
        mat.map = faceTexture;
        mat.color.set(0xffffff);
        mat.roughness = 0.38;
        mat.metalness = 0.0;
        mat.clearcoat = 0.35;
        mat.clearcoatRoughness = 0.25;
        mat.envMapIntensity = 0.75;
        mat.needsUpdate = true;
        return;
      }
      if (name.includes('EnergyRing')) {
        // Translucent energy ring. We deliberately avoid Three's physical
        // `transmission` here: it forces a second full-scene render pass every
        // frame, which halved the frame rate on integrated GPUs. A glossy
        // tinted alpha material + clearcoat + env reflections reads the same
        // and keeps the frame budget for the arena itself.
        mat.transmission = 0;
        mat.thickness = 0;
        mat.ior = 1.47;
        mat.transparent = true;
        mat.opacity = 0.9;
        mat.depthWrite = false;
        mat.roughness = 0.07;
        mat.metalness = 0.0;
        mat.clearcoat = 1.0;
        mat.clearcoatRoughness = 0.06;
        mat.envMapIntensity = 1.9;
        mat.specularIntensity = 1.0;
        mat.color.set(def.accent).lerp(new THREE.Color('#dff4ff'), 0.16);
        mat.emissive = new THREE.Color(def.accent);
        mat.emissiveIntensity = 0.14;
        mat.needsUpdate = true;
        // the ring is glassy: it should not write a hard shadow of its own
        obj.castShadow = false;
        return;
      }
      if (name.includes('Metal')) {
        mat.metalness = 1.0;
        mat.roughness = Math.max(0.14, Math.min(0.34, mat.roughness * 0.86));
        mat.envMapIntensity = 1.55;
        mat.needsUpdate = true;
        return;
      }
      if (name.includes('Rubber')) {
        mat.roughness = 0.82;
        mat.metalness = 0;
        mat.envMapIntensity = 0.5;
        mat.needsUpdate = true;
        return;
      }
      if (name.includes('Gold')) {
        mat.metalness = 0.95;
        mat.roughness = 0.24;
        mat.envMapIntensity = 1.5;
        mat.needsUpdate = true;
        return;
      }
      // paints and plastics
      mat.envMapIntensity = 0.95;
      if (mat.clearcoat !== undefined) {
        mat.clearcoat = Math.max(mat.clearcoat ?? 0, 0.45);
        mat.clearcoatRoughness = 0.14;
      }
      mat.needsUpdate = true;
    });
  }

  _buildAccents() {
    const def = this.def;
    const ringTop = RING_TOP[def.id] ?? 0.036;

    // motion-blur halo (render-only, hidden when not spinning)
    this.halo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.118, 0.118),
      new THREE.MeshBasicMaterial({
        map: makeHaloTexture(def.accentSoft),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.halo.rotation.x = -Math.PI / 2;
    this.halo.position.y = ringTop - 0.004;
    this.halo.renderOrder = 4;
    this.root.add(this.halo);

    // thin bright spinning ring just above the energy ring
    this.edgeRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0252, 0.00085, 6, 48),
      new THREE.MeshBasicMaterial({
        color: this.accentSoft,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.edgeRing.rotation.x = Math.PI / 2;
    this.edgeRing.position.y = ringTop + 0.0002;
    this.root.add(this.edgeRing);

    // ground glow ring (kept flat in world space, added to the scene by Game)
    if (!sharedRingGlow) sharedRingGlow = makeGlowRingTexture();
    this.glow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.17, 0.17),
      new THREE.MeshBasicMaterial({
        map: sharedRingGlow,
        color: this.accent,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.renderOrder = 2;
    this.glow.visible = false;

    // guard dome: faceted wireframe shield, pulsing while guarding
    this.guardDome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.058, 1),
      new THREE.MeshBasicMaterial({
        color: this.accentSoft,
        wireframe: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.guardDome.position.y = 0.022;
    this.guardDome.visible = false;
    this.root.add(this.guardDome);
  }

  /* ------------------------------------------------------------------ */
  /* Posing                                                              */
  /* ------------------------------------------------------------------ */

  /** @param {number} alpha 0..1, how far we are between the last two physics steps */
  setPhysicsPose(bey, alpha = 1) {
    const { prevPos: a, pos: b, prevQuat: p, quat: q } = bey;
    this.root.position.set(
      a.x + (b.x - a.x) * alpha,
      a.y + (b.y - a.y) * alpha,
      a.z + (b.z - a.z) * alpha,
    );
    this.root.quaternion.set(p.x, p.y, p.z, p.w).slerp(_q.set(q.x, q.y, q.z, q.w), alpha);
    this.activeSpin = bey.spin;
  }

  /** Slowly rotating display pose on the menu bowl / selection pedestals. */
  setIdle(dt, x, y, z, spinRate, time, bob = 0) {
    this.idleYaw += spinRate * dt;
    const tiltA = 0.075;
    const tiltB = 0.05;
    const tx = Math.sin(time * 1.3 + (this.isPlayer ? 0 : 1.8)) * tiltA;
    const tz = Math.cos(time * 1.1 + (this.isPlayer ? 0.5 : 2.6)) * tiltB;
    this._euler.set(tx, this.idleYaw, tz, 'YXZ');
    this.root.quaternion.setFromEuler(this._euler);
    this.root.position.set(x, y + Math.sin(time * 1.6 + (this.isPlayer ? 0 : 1.2)) * bob, z);
    this.activeSpin = spinRate;
  }

  /** Render-only victory celebration on top of the frozen pose. */
  celebrate(dt, time) {
    this.root.rotateY(dt * 1.6);
    const lift = (Math.sin(time * 2.2) * 0.5 + 0.5) * 0.012;
    this.root.position.y = this.frozenY + lift;
  }

  /* ------------------------------------------------------------------ */
  /* Accents                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * @param {number} dt
   * @param {{frac:number, alive:boolean, guarding:boolean, rushing:boolean, active:boolean, wallPos?:{x:number,z:number}}} s
   */
  updateAccents(dt, s, time) {
    const frac = clamp01(s.frac || 0);
    const active = s.active !== false;
    const targetHalo = active ? Math.pow(frac, 1.15) * (s.rushing ? 1.0 : 0.72) : 0;
    this.haloFrac += (targetHalo - this.haloFrac) * Math.min(1, dt * 10);
    const haloMat = this.halo.material;
    haloMat.opacity = this.haloFrac * (s.alive === false ? 0.35 : 1);
    this.halo.rotation.z -= dt * (2.2 + 8 * frac);
    const hs = 0.9 + 0.14 * frac;
    this.halo.scale.set(hs, hs, 1);
    this.halo.visible = haloMat.opacity > 0.01;

    const edgeMat = this.edgeRing.material;
    edgeMat.opacity = active ? Math.min(0.75, frac * 0.55 + (s.rushing ? 0.25 : 0)) : 0;
    this.edgeRing.visible = edgeMat.opacity > 0.01;
    this.edgeRing.rotation.z += dt * 5;

    const glowMat = this.glow.material;
    const glowTarget = active ? frac * 0.5 * (s.rushing ? 1.35 : 1) : 0;
    glowMat.opacity += (glowTarget - glowMat.opacity) * Math.min(1, dt * 8);
    this.glow.visible = glowMat.opacity > 0.012;

    // guard dome
    const gTarget = active && s.guarding ? 1 : 0;
    this.guardVis += (gTarget - this.guardVis) * Math.min(1, dt * 12);
    this.guardDome.visible = this.guardVis > 0.02;
    if (this.guardDome.visible) {
      const pulse = 0.94 + 0.06 * Math.sin(time * 9);
      this.guardDome.scale.setScalar((0.75 + 0.25 * this.guardVis) * pulse);
      this.guardDome.rotation.y += dt * 1.4;
      this.guardDome.material.opacity = this.guardVis * 0.42;
      this.guardDome.position.y = 0.022 + Math.sin(time * 3) * 0.002;
    }
  }

  /** Keep the ground glow on the dish surface under the bey (not tilted). */
  placeGlow(x, y, z, visible) {
    this.glow.position.set(x, y, z);
    this.glow.visible = visible && this.glow.material.opacity > 0.012;
  }

  resetAccents() {
    this.guardVis = 0;
    this.haloFrac = 0;
    this.glow.material.opacity = 0;
    this.halo.material.opacity = 0;
    this.edgeRing.material.opacity = 0;
    this.guardDome.visible = false;
    this.guardDome.material.opacity = 0;
    this.halo.visible = false;
    this.edgeRing.visible = false;
    this.glow.visible = false;
  }
}
