/**
 * Effects — render-only particles, shockwaves, light flashes and the victory
 * beam. Everything is triggered by real simulation callbacks (clashes, wall
 * scrapes, rushes, launch, match finish) and uses pooled objects, so there is
 * no per-frame allocation during battles.
 */
import * as THREE from 'three';
import { STADIUM, bowlHeight } from '../physics/stadiumShape.js';
import { clamp01, mulberry32 } from '../core/utils.js';

const MAX_SPARKS = 420;
const MAX_DUST = 220;
const MAX_RINGS = 6;
const MAX_SCRATCHES = 48;
const MAX_FIRE_SPARKS = 180;
const FIRE_SPARK_COOLDOWN = 0.065;
const FIRE_GRAVITY = -2.6;
const FIRE_SPARK_MIN_IMPACT = 1.5;

/* -------------------------------------------------------------------------- */
/* Point particle system                                                      */
/* -------------------------------------------------------------------------- */

class PointPool {
  constructor({ max, scene, additive, gravity, drag, grow = 0, softness = 1.6 }) {
    this.max = max;
    this.cursor = 0;
    this.gravity = gravity;
    this.drag = drag;
    this.grow = grow;
    this._hadParticles = false;

    this.particles = new Array(max);
    for (let i = 0; i < max; i++) {
      this.particles[i] = {
        alive: false,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, size: 0.01, grow: 0,
        r: 1, g: 1, b: 1, alpha: 1, drag: drag, gravity: gravity,
      };
    }

    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.1, 0), 3);
    this.geometry = geo;

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uScale: { value: 450 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(0.10, -mv.z);
          gl_PointSize = clamp(aSize * uScale / dist, 1.0, 96.0);
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p) * 2.0;
          float a = 1.0 - smoothstep(${additive ? '0.0' : '0.25'}, 1.0, d);
          float core = smoothstep(0.55, 0.0, d);
          vec3 col = vColor * (${additive ? '0.85 + 1.6 * core' : '1.0'});
          float alpha = a * a * vAlpha * ${additive ? '1.0' : softnessExpr()};
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 7;
    scene.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, o) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.alive = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.maxLife = o.life;
    p.life = o.life;
    p.size = o.size;
    p.grow = o.grow ?? this.grow;
    p.r = o.r; p.g = o.g; p.b = o.b;
    p.alpha = o.alpha ?? 1;
    p.gravity = o.gravity ?? this.gravity;
    p.drag = o.drag ?? this.drag;
  }

  update(dt) {
    let n = 0;
    const pos = this.positions;
    const col = this.colors;
    const sizes = this.sizes;
    const alphas = this.alphas;
    for (let i = 0; i < this.max; i++) {
      const p = this.particles[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k;
      p.vy = p.vy * k + p.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      // simple floor bounce / settle on the dish so dust hugs the bowl
      const floor = bowlHeight(Math.hypot(p.x, p.z)) + 0.003;
      if (p.y < floor) {
        p.y = floor;
        p.vy = Math.abs(p.vy) * (this.gravity < 0 ? 0.25 : -0.1);
        p.vx *= 0.7; p.vz *= 0.7;
      }
      const t = p.life / p.maxLife;
      let alpha;
      if (this.gravity < 0) {
        // sparks: bright instantly, fade with age
        alpha = p.alpha * Math.pow(t, 0.65);
      } else {
        // dust: fade in quickly, linger, fade out
        alpha = p.alpha * Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.9;
      }
      pos[n * 3] = p.x; pos[n * 3 + 1] = p.y; pos[n * 3 + 2] = p.z;
      col[n * 3] = p.r; col[n * 3 + 1] = p.g; col[n * 3 + 2] = p.b;
      sizes[n] = p.size + p.grow * (1 - t);
      alphas[n] = alpha;
      n++;
    }
    if (n === 0) {
      if (this._hadParticles) {
        this._hadParticles = false;
        this.geometry.setDrawRange(0, 0);
        this.geometry.attributes.position.needsUpdate = true;
        this.geometry.attributes.aColor.needsUpdate = true;
        this.geometry.attributes.aSize.needsUpdate = true;
        this.geometry.attributes.aAlpha.needsUpdate = true;
      }
      return;
    }
    this._hadParticles = true;
    this.geometry.setDrawRange(0, n);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  clear() {
    for (const p of this.particles) p.alive = false;
    this.geometry.setDrawRange(0, 0);
    this._hadParticles = false;
  }
}

// tiny helper kept as a function so the fragment template above stays readable
function softnessExpr() {
  return '0.72';
}

/* -------------------------------------------------------------------------- */
/* Effects                                                                    */
/* -------------------------------------------------------------------------- */

function makePillarTexture() {
  const W = 128;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  // horizontal core falloff, repeated vertically with a soft taper at the top
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.34, 'rgba(255,255,255,0.16)');
  g.addColorStop(0.47, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.5, 'rgba(255,255,255,1)');
  g.addColorStop(0.53, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.66, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // vertical fade: bright at the base, dissolving upward
  const vg = ctx.createLinearGradient(0, 0, 0, H);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.06, 'rgba(0,0,0,0.15)');
  vg.addColorStop(0.32, 'rgba(0,0,0,0.55)');
  vg.addColorStop(0.75, 'rgba(0,0,0,0.92)');
  vg.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  // subtle vertical streaks
  const rnd = mulberry32(0x51a7);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.1 + rnd() * 0.25})`;
    ctx.fillRect(W * (0.2 + rnd() * 0.6), 0, 1 + rnd() * 2, H);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeScratchTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  const rnd = mulberry32(0x5c4a);
  ctx.clearRect(0, 0, S, S);
  ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const y = S * (0.16 + rnd() * 0.68);
    const x0 = S * (0.04 + rnd() * 0.25);
    const x1 = S * (0.7 + rnd() * 0.26);
    const c1 = y + (rnd() - 0.5) * 8;
    const c2 = y + (rnd() - 0.5) * 8;
    const y1 = y + (rnd() - 0.5) * 3;
    // dark gouge edge first, then the bright silver-white core on top
    ctx.strokeStyle = `rgba(22,17,12,${0.55 + rnd() * 0.3})`;
    ctx.lineWidth = 3.4 + rnd() * 2.6;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.bezierCurveTo(S * 0.4, c1, S * 0.65, c2, x1, y1);
    ctx.stroke();
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.15, `rgba(255,255,255,${0.85 + rnd() * 0.15})`);
    g.addColorStop(0.7, `rgba(245,247,255,${0.7 + rnd() * 0.3})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.2 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.bezierCurveTo(S * 0.4, c1, S * 0.65, c2, x1, y1);
    ctx.stroke();
  }
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.6 + rnd() * 0.4})`;
    ctx.beginPath();
    ctx.arc(S * (0.1 + rnd() * 0.8), S * (0.15 + rnd() * 0.7), 0.6 + rnd() * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();

export class Effects {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'Effects';
    scene.add(this.group);

    this.soft = new PointPool({
      max: MAX_DUST,
      scene: this.group,
      additive: false,
      gravity: 0.12, // buoyant dust rises gently
      drag: 2.6,
      grow: 0.085,
    });
    this.sparks = new PointPool({
      max: MAX_SPARKS,
      scene: this.group,
      additive: true,
      gravity: -1.7,
      drag: 1.25,
      grow: -0.002,
    });

    this._buildRings();
    this._buildScratches();
    this._buildFireSparks();
    this._buildFlashLights();
    this._buildPillar();

    this.celebrate = null;
    this.rushAccum = 0;
    this.rng = mulberry32(0x5eed);
    this.uScale = 450;
    this.fireCooldown = 0;
  }

  _buildScratches() {
    this.scratchGeo = new THREE.PlaneGeometry(1, 1);
    this.scratchGeo.rotateX(-Math.PI / 2);
    this._scratchNormal = new THREE.Vector3();
    this._scratchX = new THREE.Vector3();
    this._scratchZ = new THREE.Vector3();
    this._scratchMat = new THREE.Matrix4();
    this._scratchObject = new THREE.Object3D();

    // All skid marks share one material and one instanced draw call. Each
    // instance carries its own alpha so the original independent fade is kept.
    const tex = makeScratchTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        '#include <common>\\nattribute float instanceAlpha;\\nvarying float vInstanceAlpha;',
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\\nvInstanceAlpha = instanceAlpha;',
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\\nvarying float vInstanceAlpha;',
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\\ndiffuseColor.a *= vInstanceAlpha;',
      );
    };
    mat.customProgramCacheKey = () => 'scratch-instanced-alpha-v1';

    this.scratchAlphas = new Float32Array(MAX_SCRATCHES);
    this.scratchGeo.setAttribute(
      'instanceAlpha',
      new THREE.InstancedBufferAttribute(this.scratchAlphas, 1).setUsage(THREE.DynamicDrawUsage),
    );
    this.scratchMesh = new THREE.InstancedMesh(this.scratchGeo, mat, MAX_SCRATCHES);
    this.scratchMesh.count = MAX_SCRATCHES;
    this.scratchMesh.frustumCulled = false;
    this.scratchMesh.renderOrder = 1;
    this.group.add(this.scratchMesh);

    this.scratches = [];
    for (let i = 0; i < MAX_SCRATCHES; i++) {
      this.scratches.push({ life: 0, maxLife: 1, baseOpacity: 0, active: false });
    }
    this.scratchCursor = 0;
    this.scratchAccum = [0, 0];
  }

  _buildFireSparks() {
    this.fireParticles = new Array(MAX_FIRE_SPARKS);
    for (let i = 0; i < MAX_FIRE_SPARKS; i++) {
      this.fireParticles[i] = {
        active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, len: 0.04, width: 0.004,
      };
    }
    this.fireCursor = 0;
    this.firePos = new Float32Array(MAX_FIRE_SPARKS * 3);
    this.fireVel = new Float32Array(MAX_FIRE_SPARKS * 3);
    this.fireShape = new Float32Array(MAX_FIRE_SPARKS * 3);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0,
    ]), 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 2, 1, 2, 3, 1]), 1));
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.firePos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('iVel', new THREE.InstancedBufferAttribute(this.fireVel, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('iShape', new THREE.InstancedBufferAttribute(this.fireShape, 3).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = 0;
    this.fireGeo = geo;
    this.fireMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec3 iPos;
        attribute vec3 iVel;
        attribute vec3 iShape;
        varying float vAlong;
        varying float vAcross;
        varying float vFade;
        void main() {
          float sp = length(iVel);
          vec3 dir = sp > 1e-4 ? iVel / sp : vec3(0.0, 1.0, 0.0);
          vec3 toCam = normalize(cameraPosition - iPos);
          vec3 side = cross(dir, toCam);
          float sl = length(side);
          side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
          float along = position.y + 0.5;
          vec3 world = iPos + dir * ((along - 1.0) * iShape.x) + side * (position.x * iShape.y);
          vAlong = along;
          vAcross = position.x * 2.0;
          vFade = iShape.z;
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying float vAlong;
        varying float vAcross;
        varying float vFade;
        void main() {
          float across = 1.0 - abs(vAcross);
          across = smoothstep(0.0, 0.55, across);
          float fade = smoothstep(0.0, 0.22, vAlong);
          vec3 tail = vec3(1.0, 0.05, 0.005);
          vec3 mid = vec3(1.0, 0.28, 0.015);
          vec3 core = vec3(1.0, 0.92, 0.5);
          vec3 col = mix(tail, mid, smoothstep(0.08, 0.62, vAlong));
          col = mix(col, core, smoothstep(0.78, 0.99, vAlong));
          float alpha = across * fade * vFade;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col * 1.2, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.fireMesh = new THREE.Mesh(geo, this.fireMat);
    this.fireMesh.frustumCulled = false;
    this.fireMesh.renderOrder = 9;
    this.group.add(this.fireMesh);
  }

  _buildRings() {
    this.rings = [];
    const geo = new THREE.RingGeometry(0.76, 1.0, 56);
    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd28a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.rings.push({ mesh, t: 0, dur: 0.5, active: false, radius: 0.2, opacity: 0.8 });
    }
    this.ringCursor = 0;
  }

  _buildFlashLights() {
    this.flashes = [];
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0xffd28a, 0, 1.5, 2);
      light.position.set(0, 0.08, 0);
      this.group.add(light);
      this.flashes.push({ light, intensity: 0, t: 0, dur: 0.25 });
    }
    this.flashCursor = 0;
  }

  _buildPillar() {
    const tex = makePillarTexture();
    this.pillarMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xffe2a8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.pillar = new THREE.Group();
    const w = 0.16;
    const h = 1.7;
    for (let i = 0; i < 4; i++) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.pillarMat);
      plane.position.y = h / 2;
      plane.rotation.y = (i / 4) * Math.PI;
      plane.renderOrder = 9;
      this.pillar.add(plane);
    }
    // soft base disc where the beam meets the dish
    this.pillarBaseMat = new THREE.MeshBasicMaterial({
      color: 0xffe2a8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const base = new THREE.Mesh(new THREE.CircleGeometry(0.12, 40), this.pillarBaseMat);
    base.rotation.x = -Math.PI / 2;
    base.position.y = 0.003;
    this.pillar.add(base);
    this.pillar.visible = false;
    this.pillar.position.set(0, 0, 0);
    this.group.add(this.pillar);
  }

  resize(heightPx, fovDeg) {
    const h = heightPx || 800;
    const f = (fovDeg || 40) * (Math.PI / 180);
    this.uScale = h / (2 * Math.tan(f / 2));
    this.sparks.material.uniforms.uScale.value = this.uScale;
    this.soft.material.uniforms.uScale.value = this.uScale;
  }

  /* ------------------------------------------------------------------ */
  /* Low-level spawners                                                  */
  /* ------------------------------------------------------------------ */

  _spark(x, y, z, vx, vy, vz, o) {
    this.sparks.spawn(x, y, z, vx, vy, vz, o);
  }

  _dust(x, y, z, vx, vy, vz, o) {
    this.soft.spawn(x, y, z, vx, vy, vz, o);
  }

  _colorMix(hex, lighten = 0.35) {
    _c.set(hex);
    _c2.set('#fff4de');
    _c.lerp(_c2, lighten);
    return _c;
  }

  _ring(position, radius, color, strength = 1, dur = 0.55) {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.active = true;
    r.t = 0;
    r.dur = dur;
    r.radius = radius;
    r.opacity = Math.min(0.85, 0.35 + strength * 0.12);
    const gy = bowlHeight(Math.hypot(position.x, position.z));
    r.mesh.position.set(position.x, Math.max(position.y - 0.02, gy + 0.004), position.z);
    r.mesh.material.color.set(color);
    r.mesh.visible = true;
  }

  _flash(position, color, intensity) {
    const f = this.flashes[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % this.flashes.length;
    f.light.color.set(color);
    f.light.position.set(position.x, Math.max(0.06, (position.y || 0.05) + 0.06), position.z);
    // point lights obey inverse-square falloff, so at ~6 cm above a bright
    // cream bowl a "cinematic" intensity of 2-4 blows the whole dish out.
    // Scale into candela that reads as a soft warm kick instead of a glare blob.
    f.intensity = intensity * 0.065;
    f.t = 0;
    f.dur = 0.22;
  }

  /** Replace the oldest scratch decal in the fixed ring buffer. */
  _scratch(x, z, angle, length, width, opacity, life) {
    const index = this.scratchCursor;
    const s = this.scratches[index];
    this.scratchCursor = (this.scratchCursor + 1) % this.scratches.length;
    const r = Math.hypot(x, z);
    const t = Math.min(1, r / STADIUM.bowlRadius);
    const dhdr = t > 0 ? (STADIUM.bowlDepth * STADIUM.bowlPower * Math.pow(t, STADIUM.bowlPower - 1)) / STADIUM.bowlRadius : 0;
    const invR = r > 1e-5 ? 1 / r : 0;
    this._scratchNormal.set(-dhdr * x * invR, 1, -dhdr * z * invR).normalize();
    this._scratchX.set(Math.cos(angle), 0, -Math.sin(angle));
    this._scratchX.addScaledVector(this._scratchNormal, -this._scratchX.dot(this._scratchNormal)).normalize();
    this._scratchZ.crossVectors(this._scratchX, this._scratchNormal).normalize();
    this._scratchMat.makeBasis(this._scratchX, this._scratchNormal, this._scratchZ);

    const object = this._scratchObject;
    object.position.set(x, bowlHeight(r) + 0.0018, z);
    object.quaternion.setFromRotationMatrix(this._scratchMat);
    object.scale.set(length, 1, width);
    object.updateMatrix();
    this.scratchMesh.setMatrixAt(index, object.matrix);
    this.scratchMesh.instanceMatrix.needsUpdate = true;

    s.baseOpacity = Math.min(1, opacity);
    s.maxLife = s.life = life;
    s.active = true;
    this.scratchAlphas[index] = s.baseOpacity;
    this.scratchGeo.attributes.instanceAlpha.needsUpdate = true;
  }

  /** One burst of velocity-aligned fire streaks, capped by the shared cooldown. */
  _fireSparks(position, nx, nz, strength) {
    if (this.fireCooldown > 0) return;
    this.fireCooldown = FIRE_SPARK_COOLDOWN;
    const s = clamp01((strength - FIRE_SPARK_MIN_IMPACT) / (9.5 - FIRE_SPARK_MIN_IMPACT));
    const count = Math.round(8 + s * 24);
    const tx = -nz;
    const tz = nx;
    for (let i = 0; i < count; i++) {
      const p = this.fireParticles[this.fireCursor];
      this.fireCursor = (this.fireCursor + 1) % this.fireParticles.length;
      const side = this.rng() < 0.5 ? -1 : 1;
      const spread = (this.rng() - 0.5) * (2.4 + s * 3.6);
      const out = (0.4 + this.rng() * (1.3 + s * 2.2)) * side;
      const up = 0.7 + this.rng() * (1.5 + s * 2.2);
      const sp = (0.75 + this.rng() * 0.8) * (0.65 + s * 0.9);
      p.active = true;
      p.x = position.x + (this.rng() - 0.5) * 0.012;
      p.y = Math.max(0.02, position.y - 0.004) + (this.rng() - 0.5) * 0.012;
      p.z = position.z + (this.rng() - 0.5) * 0.012;
      p.vx = (tx * spread + nx * out * 0.8) * sp;
      p.vy = up * sp;
      p.vz = (tz * spread + nz * out * 0.8) * sp;
      p.maxLife = p.life = 0.22 + this.rng() * 0.3 + s * 0.2;
      p.width = 0.004 + this.rng() * 0.003 + s * 0.003;
      p.len = 0.03 + Math.min(0.11, sp * 0.04);
    }
  }

  _updateFireSparks(dt) {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    const pos = this.firePos;
    const vel = this.fireVel;
    const shape = this.fireShape;
    let n = 0;
    for (let i = 0; i < this.fireParticles.length; i++) {
      const p = this.fireParticles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy += FIRE_GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const floor = bowlHeight(Math.hypot(p.x, p.z)) + 0.002;
      if (p.y < floor) {
        p.y = floor;
        if (p.vy < 0) p.vy = -p.vy * 0.34;
        p.vx *= 0.58;
        p.vz *= 0.58;
      }
      const u = p.life / p.maxLife;
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      const k = n * 3;
      pos[k] = p.x;
      pos[k + 1] = p.y;
      pos[k + 2] = p.z;
      vel[k] = p.vx;
      vel[k + 1] = p.vy;
      vel[k + 2] = p.vz;
      shape[k] = Math.min(0.14, p.len * (0.4 + 0.6 * u) * (0.55 + Math.min(1.5, speed * 0.45)));
      shape[k + 1] = p.width;
      shape[k + 2] = Math.sqrt(u);
      n++;
    }
    this.fireGeo.instanceCount = n;
    if (n > 0) {
      this.fireGeo.attributes.iPos.needsUpdate = true;
      this.fireGeo.attributes.iVel.needsUpdate = true;
      this.fireGeo.attributes.iShape.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Game events                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Clash between two tops.
   * @param {{x:number,y:number,z:number}} position contact point from physics
   * @param {{x:number,z:number}} normal from A to B
   */
  impact(position, normal, strength, major, accentA, accentB, aPos, bPos) {
    const s = clamp01((strength - 0.8) / 6.5);
    const useFire = strength >= FIRE_SPARK_MIN_IMPACT;
    const count = useFire ? 0 : Math.round(7 + s * 22);
    let nx = normal?.x || 0;
    let nz = normal?.z || 0;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const tx = -nz, tz = nx;

    if (useFire) this._fireSparks(position, nx, nz, strength);

    // bright collision sparks fountaining sideways/up from the contact
    for (let i = 0; i < count; i++) {
      const side = this.rng() < 0.5 ? -1 : 1;
      const tang = (this.rng() - 0.5) * (2.2 + s * 3.2);
      const out = (0.2 + this.rng() * (1.2 + s * 2.8)) * side;
      const up = 0.5 + this.rng() * (1.6 + s * 2.7);
      const sp = 0.55 + this.rng() * 0.6 + s * 0.45;
      const accent = i % 3 === 0 ? (side > 0 ? accentB : accentA) : null;
      const col = accent ? this._colorMix(accent, 0.25) : _c.set(i % 4 === 0 ? '#ffffff' : '#ffd27a');
      this._spark(
        position.x + (this.rng() - 0.5) * 0.016,
        Math.max(0.025, position.y - 0.008) + (this.rng() - 0.5) * 0.018,
        position.z + (this.rng() - 0.5) * 0.016,
        (tx * tang + nx * out * 0.6) * sp,
        up * sp,
        (tz * tang + nz * out * 0.6) * sp,
        {
          life: 0.24 + this.rng() * 0.42 + s * 0.22,
          size: (2.6 + this.rng() * 3.4 + s * 2.3) / 1000,
          r: col.r, g: col.g, b: col.b,
          alpha: 1,
        },
      );
    }
    // a few slower embers
    for (let i = 0; i < (useFire ? 0 : 3 + Math.round(s * 4)); i++) {
      const a = this.rng() * Math.PI * 2;
      this._spark(position.x, position.y, position.z, Math.cos(a) * 0.55, 0.45 + this.rng() * 0.5, Math.sin(a) * 0.55, {
        life: 0.6 + this.rng() * 0.4,
        size: 0.003 + this.rng() * 0.002,
        r: 1.0, g: 0.72, b: 0.36,
        alpha: 0.8,
        gravity: -0.7,
        drag: 1.9,
      });
    }

    // low rolling dust ring hugging the dish
    const dustN = 4 + Math.round(s * 8);
    for (let i = 0; i < dustN; i++) {
      const a = this.rng() * Math.PI * 2;
      const rad = 0.045 + this.rng() * 0.05;
      const px = position.x + Math.cos(a) * rad;
      const pz = position.z + Math.sin(a) * rad;
      const gy = bowlHeight(Math.hypot(px, pz));
      this._dust(px, gy + 0.006 + this.rng() * 0.012, pz, Math.cos(a) * (0.08 + this.rng() * 0.2), 0.05 + this.rng() * 0.12, Math.sin(a) * (0.08 + this.rng() * 0.2), {
        life: 0.65 + this.rng() * 0.65,
        size: 0.025 + this.rng() * 0.04,
        grow: 0.09 + s * 0.07,
        r: 0.86, g: 0.76, b: 0.63,
        alpha: 0.2 + s * 0.14,
        gravity: 0.07,
        drag: 2.2,
      });
    }

    this._ring(position, 0.1 + s * 0.22 + (major ? 0.07 : 0), major ? 0xffdf9e : '#ffe7bb', strength, major ? 0.62 : 0.44);
    this._flash(position, major ? 0xffd9a0 : '#ffe8c0', (major ? 2.8 : 1.5) * (0.55 + s));
    if (major) {
      // second, slower ring for weight
      this._ring(position, 0.14 + s * 0.2, '#fff2d4', strength * 0.8, 0.78);
    }
  }

  wall(position, color, strength) {
    const s = clamp01(strength);
    const n = Math.round(4 + s * 11);
    const r = Math.hypot(position.x, position.z) || 1;
    const nx = position.x / r;
    const nz = position.z / r;
    const tx = -nz, tz = nx;
    if (strength >= 0.65) this._fireSparks(position, -nx, -nz, 2.2 + strength * 3);
    if (strength >= 0.55) {
      const rr = STADIUM.bowlRadius * 0.95;
      this._scratch(
        nx * rr,
        nz * rr,
        Math.atan2(-tz, tx) + (this.rng() - 0.5) * 0.4,
        0.08 + s * 0.1,
        0.03,
        0.85 + s * 0.15,
        8 + this.rng() * 3,
      );
    }
    for (let i = 0; i < n; i++) {
      const tang = (this.rng() - 0.5) * 2.4;
      const inward = -(0.3 + this.rng() * 1.0);
      const up = 0.4 + this.rng() * 1.4;
      const accent = i % 2 === 0;
      const col = accent ? this._colorMix(color, 0.3) : _c.set('#ffe1a6');
      this._spark(position.x, position.y + (this.rng() - 0.5) * 0.02, position.z, tx * tang + nx * inward, up, tz * tang + nz * inward, {
        life: 0.2 + this.rng() * 0.32,
        size: 0.0022 + this.rng() * 0.0028,
        r: col.r, g: col.g, b: col.b,
        alpha: 0.95,
      });
    }
    for (let i = 0; i < 3; i++) {
      const a = Math.atan2(nz, nx) + (this.rng() - 0.5) * 1.2;
      const px = Math.cos(a) * (r - 0.045);
      const pz = Math.sin(a) * (r - 0.045);
      const gy = bowlHeight(Math.hypot(px, pz));
      this._dust(px, gy + 0.01, pz, -Math.cos(a) * 0.12, 0.08 + this.rng() * 0.08, -Math.sin(a) * 0.12, {
        life: 0.55 + this.rng() * 0.4,
        size: 0.022 + this.rng() * 0.02,
        grow: 0.07,
        r: 0.88, g: 0.77, b: 0.62,
        alpha: 0.13,
        gravity: 0.06,
      });
    }
  }

  launch(position, dirX, dirZ, color, quality = 0.8) {
    const gy = bowlHeight(Math.hypot(position.x, position.z));
    // rubber rip dust fan opposite the launch direction
    for (let i = 0; i < 12; i++) {
      const spread = (this.rng() - 0.5) * 1.6;
      const cs = Math.cos(spread), sn = Math.sin(spread);
      const lx = dirX * 0.7 + -dirZ * spread * 0.5;
      const lz = dirZ * 0.7 + dirX * spread * 0.5;
      this._dust(position.x - dirX * 0.012, gy + 0.006 + this.rng() * 0.01, position.z - dirZ * 0.012, -lx * (0.15 + this.rng() * 0.3), 0.04 + this.rng() * 0.14, -lz * (0.15 + this.rng() * 0.3), {
        life: 0.55 + this.rng() * 0.6,
        size: 0.022 + this.rng() * 0.03,
        grow: 0.085,
        r: 0.9, g: 0.8, b: 0.67,
        alpha: 0.16 + quality * 0.1,
      });
      void cs; void sn;
    }
    // accent-tinted spin-up streaks around the top
    const col = this._colorMix(color, 0.35);
    const n = Math.round(6 + quality * 10);
    for (let i = 0; i < n; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 0.02 + this.rng() * 0.02;
      this._spark(position.x + Math.cos(a) * r, gy + 0.024 + this.rng() * 0.02, position.z + Math.sin(a) * r, Math.cos(a) * (0.35 + this.rng() * 0.7), 0.35 + this.rng() * 0.7, Math.sin(a) * (0.35 + this.rng() * 0.7), {
        life: 0.26 + this.rng() * 0.28,
        size: 0.002 + this.rng() * 0.0026,
        r: col.r, g: col.g, b: col.b,
        alpha: 0.95,
      });
    }
    this._ring(position, 0.09 + quality * 0.08, color, 2.5 + quality * 2, 0.5);
  }

  rush(position, color, dirX = 0, dirZ = 0) {
    const gy = bowlHeight(Math.hypot(position.x, position.z));
    const col = this._colorMix(color, 0.3);
    for (let i = 0; i < 3; i++) {
      this._dust(position.x + (this.rng() - 0.5) * 0.02, gy + 0.006 + this.rng() * 0.012, position.z + (this.rng() - 0.5) * 0.02, -dirX * 0.25 + (this.rng() - 0.5) * 0.15, 0.06 + this.rng() * 0.1, -dirZ * 0.25 + (this.rng() - 0.5) * 0.15, {
        life: 0.35 + this.rng() * 0.35,
        size: 0.018 + this.rng() * 0.022,
        grow: 0.06,
        r: 0.9, g: 0.8, b: 0.68,
        alpha: 0.16,
      });
    }
    for (let i = 0; i < 2; i++) {
      const a = this.rng() * Math.PI * 2;
      this._spark(position.x + Math.cos(a) * 0.018, gy + 0.02 + this.rng() * 0.018, position.z + Math.sin(a) * 0.018, -dirX * 0.3 + Math.cos(a) * 0.4, 0.25 + this.rng() * 0.4, -dirZ * 0.3 + Math.sin(a) * 0.4, {
        life: 0.2 + this.rng() * 0.24,
        size: 0.002 + this.rng() * 0.002,
        r: col.r, g: col.g, b: col.b,
        alpha: 0.85,
      });
    }
  }

  guardPulse(position, color) {
    const col = this._colorMix(color, 0.35);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + this.rng();
      this._spark(position.x, position.y + 0.03, position.z, Math.cos(a) * 0.35, 0.25 + this.rng() * 0.3, Math.sin(a) * 0.35, {
        life: 0.3 + this.rng() * 0.2,
        size: 0.0024,
        r: col.r, g: col.g, b: col.b,
        alpha: 0.75,
      });
    }
  }

  /** Slow-motion finishing burst when the round is decided. */
  finish(position, color, isKO = false) {
    const gy = bowlHeight(Math.hypot(position.x, position.z));
    const p = { x: position.x, y: Math.max(position.y, gy + 0.02), z: position.z };
    const col = this._colorMix(color, 0.3);
    for (let i = 0; i < 26; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 0.3 + this.rng() * 1.4;
      this._spark(p.x, p.y + 0.02, p.z, Math.cos(a) * r, 0.7 + this.rng() * 1.8 + (isKO ? 0.5 : 0), Math.sin(a) * r, {
        life: 0.65 + this.rng() * 0.75,
        size: 0.003 + this.rng() * 0.0035,
        r: i % 2 ? col.r : 1.0, g: i % 2 ? col.g : 0.85, b: i % 2 ? col.b : 0.6,
        alpha: 1,
        gravity: -1.1,
        drag: 1.15,
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = this.rng() * Math.PI * 2;
      const rad = 0.04 + this.rng() * 0.06;
      const px = p.x + Math.cos(a) * rad;
      const pz = p.z + Math.sin(a) * rad;
      this._dust(px, bowlHeight(Math.hypot(px, pz)) + 0.008, pz, Math.cos(a) * 0.14, 0.07 + this.rng() * 0.12, Math.sin(a) * 0.14, {
        life: 0.9 + this.rng() * 0.7,
        size: 0.03 + this.rng() * 0.035,
        grow: 0.11,
        r: 0.9, g: 0.8, b: 0.66,
        alpha: 0.17,
      });
    }
    this._ring(p, 0.26, col, 7, 0.9);
    this._ring(p, 0.39, '#fff0cf', 5, 1.25);
    this._flash(p, '#ffe2b0', 3.6);
  }

  /** Start the victory/defeat end sequence at the winner's position. */
  startCelebration(position, color, victory = true) {
    const gy = bowlHeight(Math.hypot(position.x, position.z));
    this.celebrate = {
      t: 0,
      duration: victory ? 4.6 : 2.2,
      x: position.x,
      y: Math.max(gy, position.y || gy),
      z: position.z,
      color: new THREE.Color(color),
      victory,
      emitAcc: 0,
    };
    if (victory) {
      this.pillar.position.set(position.x, gy + 0.002, position.z);
      this.pillar.visible = true;
      this.pillarMat.color.set(color).lerp(new THREE.Color('#fff3d6'), 0.45);
      this.pillarBaseMat.color.copy(this.pillarMat.color);
      this.pillarMat.opacity = 0;
      this.pillarBaseMat.opacity = 0;
      this._ring({ x: position.x, y: gy + 0.02, z: position.z }, 0.34, color, 8, 1.1);
    } else {
      this.pillar.visible = false;
    }
  }

  clearCelebration() {
    this.celebrate = null;
    this.pillar.visible = false;
    this.pillarMat.opacity = 0;
    this.pillarBaseMat.opacity = 0;
  }

  clear() {
    this.sparks.clear();
    this.soft.clear();
    for (let i = 0; i < this.scratches.length; i++) {
      const s = this.scratches[i];
      s.active = false;
      s.life = 0;
      this.scratchAlphas[i] = 0;
    }
    this.scratchGeo.attributes.instanceAlpha.needsUpdate = true;
    this.scratchCursor = 0;
    this.scratchAccum[0] = 0;
    this.scratchAccum[1] = 0;
    for (const p of this.fireParticles) p.active = false;
    this.fireCursor = 0;
    this.fireGeo.instanceCount = 0;
    this.fireCooldown = 0;
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const f of this.flashes) {
      f.intensity = 0;
      f.light.intensity = 0;
    }
    this.clearCelebration();
  }

  /* ------------------------------------------------------------------ */
  /* Update                                                              */
  /* ------------------------------------------------------------------ */

  update(dt, time, beys = []) {
    // continuous rush trail (driven by actual rushTimer / speed of the tops)
    for (const bey of beys) {
      if (!bey || !bey.alive || bey.rushTimer <= 0) continue;
      this.rushAccum += dt;
      if (this.rushAccum > 0.035) {
        this.rushAccum = 0;
        const v = bey.vel;
        const l = Math.hypot(v.x, v.z) || 1;
        this.rush({ x: bey.pos.x, y: bey.pos.y, z: bey.pos.z }, bey.def.accent, v.x / l, v.z / l);
      }
    }

    // metal scratches: fast tops sliding on the dish leave fading marks
    for (let i = 0; i < beys.length && i < 2; i++) {
      const bey = beys[i];
      if (!bey || !bey.alive || !bey.launched) {
        this.scratchAccum[i] = 0;
        continue;
      }
      const r = Math.hypot(bey.pos.x, bey.pos.z);
      const onDish = r < STADIUM.bowlRadius * 0.97 && bey.pos.y <= bowlHeight(r) + 0.028;
      const sp = Math.hypot(bey.vel.x, bey.vel.z);
      if (!onDish || sp < 0.55) {
        this.scratchAccum[i] = 0;
        continue;
      }
      this.scratchAccum[i] += sp * dt;
      if (this.scratchAccum[i] < 0.4) continue;
      this.scratchAccum[i] -= 0.4;
      this._scratch(
        bey.pos.x - bey.vel.x * 0.012,
        bey.pos.z - bey.vel.z * 0.012,
        Math.atan2(-bey.vel.z, bey.vel.x) + (this.rng() - 0.5) * 0.18,
        0.07 + Math.min(0.13, sp * 0.055),
        0.018 + Math.min(0.022, sp * 0.008),
        0.85 + Math.min(0.1, sp * 0.05),
        8 + this.rng() * 3,
      );
    }
    let scratchAlphaChanged = false;
    for (let i = 0; i < this.scratches.length; i++) {
      const s = this.scratches[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        this.scratchAlphas[i] = 0;
        scratchAlphaChanged = true;
        continue;
      }
      const u = s.life / s.maxLife;
      this.scratchAlphas[i] = s.baseOpacity * u;
      scratchAlphaChanged = true;
    }
    if (scratchAlphaChanged) {
      this.scratchGeo.attributes.instanceAlpha.needsUpdate = true;
    }

    this._updateFireSparks(dt);
    this.sparks.update(dt);
    this.soft.update(dt);

    // shockwave rings
    for (const r of this.rings) {
      if (!r.active) continue;
      r.t += dt;
      const u = r.t / r.dur;
      if (u >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const e = 1 - Math.pow(1 - u, 2.4);
      const s = 0.04 + r.radius * e;
      r.mesh.scale.set(s, s, 1);
      r.mesh.material.opacity = r.opacity * Math.pow(1 - u, 1.7);
    }

    // flash lights
    for (const f of this.flashes) {
      if (f.intensity <= 0) continue;
      f.t += dt;
      const u = Math.min(1, f.t / f.dur);
      f.light.intensity = f.intensity * Math.pow(1 - u, 2.2);
      if (u >= 1) {
        f.intensity = 0;
        f.light.intensity = 0;
      }
    }

    // celebration beam + golden sparks
    const cel = this.celebrate;
    if (cel) {
      cel.t += dt;
      const fadeIn = clamp01(cel.t / 0.35);
      const fadeOut = 1 - clamp01((cel.t - (cel.duration - 1.1)) / 1.1);
      const env = fadeIn * fadeOut;
      if (cel.victory) {
        const pulse = 0.86 + 0.14 * Math.sin(time * 5.2);
        this.pillarMat.opacity = env * 0.78 * pulse;
        this.pillarBaseMat.opacity = env * 0.6;
        this.pillar.rotation.y = time * 0.25;
        this.pillar.scale.x = 0.92 + 0.08 * Math.sin(time * 4.1);
        this.pillar.scale.z = this.pillar.scale.x;

        // rising embers around the winner
        cel.emitAcc += dt;
        if (cel.t < cel.duration - 0.5) {
          while (cel.emitAcc > 0.035) {
            cel.emitAcc -= 0.035;
            const a = this.rng() * Math.PI * 2;
            const rad = 0.025 + this.rng() * 0.13;
            const col = _c.copy(cel.color).lerp(_c2.set('#fff2cf'), 0.45 + this.rng() * 0.3);
            this._spark(
              cel.x + Math.cos(a) * rad,
              cel.y + 0.02 + this.rng() * 0.05,
              cel.z + Math.sin(a) * rad,
              Math.cos(a) * 0.08 + (this.rng() - 0.5) * 0.18,
              0.32 + this.rng() * 0.6,
              Math.sin(a) * 0.08 + (this.rng() - 0.5) * 0.18,
              {
                life: 0.7 + this.rng() * 0.7,
                size: 0.0024 + this.rng() * 0.0032,
                r: col.r, g: col.g, b: col.b,
                alpha: 0.95,
                gravity: 0.28,
                drag: 0.7,
              },
            );
          }
        }
      }
      if (cel.t > cel.duration) this.celebrate = null;
    } else if (this.pillar.visible) {
      this.pillarMat.opacity *= Math.exp(-4 * dt);
      this.pillarBaseMat.opacity *= Math.exp(-4 * dt);
      if (this.pillarMat.opacity < 0.01) this.pillar.visible = false;
    }
  }
}
