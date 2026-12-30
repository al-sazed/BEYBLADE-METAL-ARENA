/**
 * Golden-hour rooftop dojo environment: gradient sunset sky with procedural
 * clouds, distant hills, a torii gate and pagoda silhouettes, wooden deck with
 * railing, team banners, lanterns, festoon lights, drifting dust motes, the
 * animated light rig, and a custom PMREM environment for chrome reflections.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/utils.js';
import { makeDeckTexture, makeBannerTexture, makeSoftDiscTexture } from './textures.js';

const SUN_DIR = new THREE.Vector3(-0.42, 0.115, -1.0).normalize();

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uLow;
  uniform vec3 uSunColor;
  uniform vec3 uCloud;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uClouds;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(11.3, 7.1); a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uMid, smoothstep(-0.03, 0.2, h));
    col = mix(col, uTop, smoothstep(0.12, 0.68, h));
    col = mix(col, uLow, smoothstep(0.01, -0.22, h));

    vec3 sd3 = normalize(uSunDir);
    float sd = max(dot(d, sd3), 0.0);
    col += uSunColor * (pow(sd, 1300.0) * 3.2 + pow(sd, 70.0) * 0.5 + pow(sd, 7.0) * 0.16);

    if (uClouds > 0.5) {
      float az = atan(d.z, d.x);
      vec2 cuv = vec2(az * 1.7 + uTime * 0.0035, h * 8.5 + 2.2);
      float n = fbm(cuv + fbm(cuv * 0.5) * 0.8);
      float band = smoothstep(0.015, 0.09, h) * (1.0 - smoothstep(0.15, 0.42, h));
      float c = smoothstep(0.5, 0.74, n) * band;
      float core = smoothstep(0.64, 0.82, n) * band;
      vec3 cc = mix(uCloud, uSunColor * 1.15, pow(sd, 2.2) * 0.8);
      col = mix(col, uCloud * 0.86, c * 0.58);
      col = mix(col, cc, core * 0.34);
    }
    col = mix(col, uHorizon * 1.08, (1.0 - smoothstep(0.0, 0.09, abs(h))) * 0.22);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function makeSkyMaterial({ clouds = 1, sunColor = 1 } = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#2c4c86') },
      uMid: { value: new THREE.Color('#d9786e') },
      uHorizon: { value: new THREE.Color('#ffb466') },
      uLow: { value: new THREE.Color('#5b3c50') },
      uSunColor: { value: new THREE.Color(1.0, 0.62, 0.3).multiplyScalar(1.7 * sunColor) },
      uCloud: { value: new THREE.Color('#ffc5a0') },
      uSunDir: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
      uClouds: { value: clouds },
    },
  });
}

export class Environment {
  constructor(renderer, scene, beyDefs = []) {
    this.renderer = renderer;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Environment';
    scene.add(this.group);
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.time = 0;
    this.banners = [];
    this.sprites = [];
    this.haze = [];

    // Warm exponential haze: barely touches the 0.4–1.5 m stadium, but pushes
    // the torii (≈6 m), pagoda (≈17 m) and hills (≈40 m) behind it into layers.
    scene.fog = new THREE.FogExp2(0xe09369, 0.046);
    this._buildEnvironmentMap();
    this._buildSky();
    this._buildLights();
    this._buildDeck();
    this._buildDistant();
    this._buildTorii();
    this._buildPagoda();
    this._buildBanners(beyDefs);
    this._buildLanterns();
    this._buildStringLights();
    this._buildDust();
  }

  /* ------------------------------------------------------------------ */
  /* Reflections                                                         */
  /* ------------------------------------------------------------------ */

  _buildEnvironmentMap() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const sky = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), makeSkyMaterial({ clouds: 0, sunColor: 1.6 }));
    envScene.add(sky);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(28, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#6b4128'), side: THREE.DoubleSide }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.4;
    envScene.add(ground);

    // sun disc
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 16, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 5, 2.6) }),
    );
    sun.position.copy(SUN_DIR).multiplyScalar(22);
    envScene.add(sun);

    // bright softbox strips for crisp chrome streaks
    const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5.5, 4.4, 3.1), side: THREE.DoubleSide });
    const coolMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.2, 3.4), side: THREE.DoubleSide });
    const panels = [
      [-6, 5, 9, 5, 7, panelMat],
      [9, 4, 4, 3.5, 6, panelMat],
      [1, 7, -11, 8, 3.2, coolMat],
      [-10, 3, -3, 3, 5, coolMat],
      [0, 9, 2, 10, 1.8, panelMat],
    ];
    for (const [x, y, z, w, h, mat] of panels) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      p.position.set(x, y, z);
      p.lookAt(0, 0.3, 0);
      envScene.add(p);
    }
    const rt = pmrem.fromScene(envScene, 0.035, 0.1, 80);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.9;
    pmrem.dispose();
    envScene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }

  _buildSky() {
    this.skyMat = makeSkyMaterial({ clouds: 1 });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(78, 40, 20), this.skyMat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    sky.name = 'Sky';
    this.scene.add(sky);
    this.sky = sky;
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xffd5ae, 0x2c2440, 0.62);
    this.group.add(hemi);

    const key = new THREE.DirectionalLight(0xffe2c0, 2.35);
    key.position.set(-1.25, 1.85, 1.05);
    key.target.position.set(0, 0.02, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -0.78;
    key.shadow.camera.right = 0.78;
    key.shadow.camera.top = 0.72;
    key.shadow.camera.bottom = -0.72;
    key.shadow.camera.near = 0.3;
    key.shadow.camera.far = 6;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.006;
    key.shadow.radius = 2.5;
    key.shadow.blurSamples = 12;
    this.group.add(key);
    this.group.add(key.target);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0xff9d66, 1.45);
    rim.position.set(0.9, 1.2, -1.9);
    this.group.add(rim);
    this.group.add(rim.target);

    const fill = new THREE.DirectionalLight(0x9dbeff, 0.38);
    fill.position.set(1.5, 0.8, 1.6);
    this.group.add(fill);
    this.lightObjects = [hemi, key, key.target, rim, rim.target, fill];
  }

  /** Title screen: hide the outer scenery so only the bowl and demo battle read. */
  setTitleMode(active) {
    const keep = this.lightObjects || [];
    for (const child of this.group.children) {
      if (child === this.dust || keep.includes(child)) continue;
      child.visible = !active;
    }
    if (this.sky) this.sky.visible = !active;
    this.scene.fog.density = active ? 0.3 : 0.046;
    this.scene.fog.color.set(active ? '#04070d' : '#e09369');
    this.scene.background.set(active ? '#04070d' : '#1b2440');
  }

  /* ------------------------------------------------------------------ */
  /* Deck + railing                                                      */
  /* ------------------------------------------------------------------ */

  _buildDeck() {
    const deckTex = makeDeckTexture(this.aniso);
    deckTex.wrapS = deckTex.wrapT = THREE.RepeatWrapping;
    deckTex.repeat.set(5, 5);
    const deck = new THREE.Mesh(
      new THREE.CircleGeometry(6.2, 96),
      new THREE.MeshStandardMaterial({ map: deckTex, color: 0xb59a84, roughness: 0.62, metalness: 0.04, envMapIntensity: 0.45 }),
    );
    deck.rotation.x = -Math.PI / 2;
    deck.position.y = -0.055;
    deck.receiveShadow = true;
    deck.name = 'Deck';
    this.group.add(deck);

    // outer edge trim of the rooftop deck
    const edge = new THREE.Mesh(
      new THREE.CylinderGeometry(6.2, 6.25, 0.12, 96, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x2c1c14, roughness: 0.7, side: THREE.DoubleSide }),
    );
    edge.position.y = -0.115;
    this.group.add(edge);

    // low wooden railing along the far half of the deck
    const wood = new THREE.MeshStandardMaterial({ color: 0x2f1d14, roughness: 0.62, metalness: 0.08 });
    const railR = 5.7;
    const rail = new THREE.Mesh(new THREE.TorusGeometry(railR, 0.045, 8, 80, Math.PI), wood);
    rail.rotation.x = Math.PI / 2;
    rail.rotation.z = 0; // half torus spanning angles 0..π (z >= 0 after rotation) — rotate into the back half
    rail.rotation.order = 'YXZ';
    rail.rotation.x = -Math.PI / 2;
    rail.rotation.y = Math.PI;
    rail.position.y = 0.42;
    this.group.add(rail);
    const rail2 = rail.clone();
    rail2.position.y = 0.2;
    rail2.scale.setScalar(0.999);
    this.group.add(rail2);
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI + (i / 10) * Math.PI; // back half (z < 0)
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 0.09), wood);
      post.position.set(Math.cos(a) * railR, 0.22, Math.sin(a) * railR);
      post.rotation.y = -a;
      this.group.add(post);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.035, 0.13), wood);
      cap.position.set(post.position.x, 0.52, post.position.z);
      cap.rotation.y = -a;
      this.group.add(cap);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Distant scenery                                                     */
  /* ------------------------------------------------------------------ */

  _buildDistant() {
    const hillCols = ['#4a3552', '#3f3557', '#573b55', '#34375a', '#47324b'];
    const hills = [
      [-30, -6, -52, 34, 13, 18, 0],
      [4, -6.5, -58, 38, 12, 18, 1],
      [32, -5.5, -48, 26, 14, 16, 2],
      [-10, -4.2, -40, 22, 7.5, 12, 3],
      [20, -4.0, -36, 18, 8.5, 10, 4],
      [-42, -5, -38, 24, 10, 14, 1],
      // far pale ridge completes the skyline and gives the haze depth to eat
      [-18, -4.5, -78, 46, 15, 24, 2],
      [26, -4, -82, 42, 14, 24, 0],
      [-52, -3.5, -68, 32, 16, 22, 3],
    ];
    for (const [x, y, z, sx, sy, sz, ci] of hills) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(hillCols[ci % hillCols.length]), fog: true });
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), mat);
      hill.position.set(x, y, z);
      hill.scale.set(sx, sy, sz);
      this.group.add(hill);
    }

    // Layered haze bands: near the treeline, in front of the pagoda, and at the
    // far ridge. Each slowly breathes so the backdrop never reads as a backdrop.
    const hazeSpecs = [
      [-47, 1.5, 160, 9, '#ffbf8c', 0.2],
      [-22, 0.95, 110, 5.4, '#f3a778', 0.135],
      [-12, 0.7, 86, 3.6, '#eaa172', 0.09],
    ];
    for (const [z, y, w, h, color, opacity] of hazeSpecs) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity,
        depthWrite: false,
        fog: false,
      });
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mist.position.set(0, y, z);
      mist.renderOrder = 1;
      this.group.add(mist);
      this.haze.push({ mat, base: opacity, phase: this.haze.length * 1.9 });
    }

    // Cedar silhouettes below the rooftop deck: cheap instanced cones add scale
    // between the deck and the hazy hills without adding draw calls.
    const treeGeo = new THREE.ConeGeometry(0.5, 1, 6);
    treeGeo.translate(0, 0.5, 0);
    const treeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
    const treeCount = 46;
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
    const rnd = mulberry32(0x7ee5);
    const dummy = new THREE.Object3D();
    const c1 = new THREE.Color('#1f3540');
    const c2 = new THREE.Color('#2b4550');
    for (let i = 0; i < treeCount; i++) {
      const ang = (0.08 + rnd() * 0.84) * Math.PI;
      const dist = 12 + rnd() * 17;
      const x = Math.cos(ang) * dist;
      const z = -Math.abs(Math.sin(ang) * dist) - 2;
      const hgt = 1.3 + rnd() * 2.1;
      dummy.position.set(x, -1.5 - rnd() * 0.5, z);
      dummy.scale.set(0.55 + rnd() * 0.5, hgt, 0.55 + rnd() * 0.5);
      dummy.rotation.y = rnd() * Math.PI;
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      trees.setColorAt(i, rnd() < 0.5 ? c1 : c2);
    }
    trees.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
    trees.frustumCulled = false;
    this.group.add(trees);
  }

  _buildTorii() {
    const torii = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0xc2402a, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x241a20, roughness: 0.6, metalness: 0.1 });
    const H = 2.55;
    const span = 1.16;
    for (const s of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, H, 16), red);
      pillar.position.set(s * span, H / 2 - 0.055, 0);
      pillar.rotation.z = s * 0.035;
      torii.add(pillar);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.16, 16), dark);
      foot.position.set(s * span, 0.03, 0);
      torii.add(foot);
    }
    // nuki (lower crossbeam)
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.52, 0.13, 0.11), red);
    nuki.position.y = H - 0.58;
    torii.add(nuki);
    // shimaki + kasagi (top lintel with upturned ends)
    const shimaki = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.72, 0.11, 0.17), red);
    shimaki.position.y = H - 0.12;
    torii.add(shimaki);
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 1.05, 0.14, 0.26), dark);
    kasagi.position.y = H + 0.01;
    torii.add(kasagi);
    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.26), dark);
      tip.position.set(s * (span + 0.64), H + 0.055, 0);
      tip.rotation.z = s * 0.2;
      torii.add(tip);
    }
    // centre tablet
    const gaku = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.28, 0.07), dark);
    gaku.position.y = H - 0.3;
    torii.add(gaku);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.22, 0.08), new THREE.MeshStandardMaterial({ color: 0xe0b25c, roughness: 0.4, metalness: 0.5 }));
    plaque.position.y = H - 0.3;
    torii.add(plaque);

    torii.position.set(0, 0, -5.4);
    torii.scale.setScalar(1.12);
    this.group.add(torii);

    // shimenawa rope with paper streamers across the main gate
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.85 });
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, span * 2 + 0.34, 8), ropeMat);
    rope.rotation.z = Math.PI / 2;
    rope.position.y = H - 0.78;
    torii.add(rope);
    const paperMat = new THREE.MeshBasicMaterial({ color: 0xf4ecd8, side: THREE.DoubleSide });
    for (let i = -2; i <= 2; i++) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.17), paperMat);
      strip.position.set(i * 0.42, H - 0.9, 0.015);
      strip.rotation.z = i * 0.04;
      torii.add(strip);
    }

    // Receding row of smaller gates gives the approach a sense of depth.
    const gateB = torii.clone();
    gateB.position.set(-1.3, 0, -7.9);
    gateB.scale.setScalar(0.94);
    gateB.rotation.y = 0.06;
    this.group.add(gateB);
    const gateC = torii.clone();
    gateC.position.set(1.0, 0, -10.6);
    gateC.scale.setScalar(0.8);
    gateC.rotation.y = -0.08;
    this.group.add(gateC);
  }

  _buildPagoda() {
    const pagoda = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8a3428, roughness: 0.65, metalness: 0.02, envMapIntensity: 0.4 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x261c28, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.4 });
    const windowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffca7a') });
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.26, 2.35), roofMat);
    base.position.y = -0.13;
    pagoda.add(base);
    // Eaves, upturned corner caps and warm corner lanterns are batched into
    // three instanced meshes so the extra detail costs 3 draw calls, not 45.
    const dummy = new THREE.Object3D();
    const eaveMatrices = [];
    const tipMatrices = [];
    const lampMatrices = [];
    let y = 0;
    for (let i = 0; i < 5; i++) {
      const w = 1.55 - i * 0.2;
      const h = 0.5;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), bodyMat);
      body.position.y = y + h / 2;
      pagoda.add(body);
      // glowing window
      const win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.22, h * 0.42), windowMat);
      win.position.set(0, y + h * 0.5, w / 2 + 0.006);
      pagoda.add(win);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.72, 0.11, w + 0.72), roofMat);
      roof.position.y = y + h + 0.035;
      pagoda.add(roof);
      const roof2 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.44, 0.1, w + 0.44), roofMat);
      roof2.position.y = y + h + 0.125;
      pagoda.add(roof2);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(w + 1.02, 0.055, w + 1.02);
      dummy.position.set(0, y + h + 0.005, 0);
      dummy.updateMatrix();
      eaveMatrices.push(dummy.matrix.clone());
      dummy.scale.set(1, 1, 1);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          dummy.position.set(sx * (w / 2 + 0.5), y + h + 0.06, sz * (w / 2 + 0.5));
          dummy.rotation.set(-sz * 0.18, 0, sx * 0.18);
          dummy.updateMatrix();
          tipMatrices.push(dummy.matrix.clone());
        }
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(sx * (w / 2 + 0.42), y + h + 0.075, w / 2 + 0.42);
        dummy.updateMatrix();
        lampMatrices.push(dummy.matrix.clone());
      }
      y += h + 0.16;
    }
    const addInstances = (geo, mat, matrices) => {
      const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
      mesh.instanceMatrix.needsUpdate = true;
      pagoda.add(mesh);
    };
    addInstances(new THREE.BoxGeometry(1, 1, 1), roofMat, eaveMatrices);
    addInstances(new THREE.BoxGeometry(0.18, 0.05, 0.18), roofMat, tipMatrices);
    addInstances(new THREE.SphereGeometry(0.034, 8, 6), windowMat, lampMatrices);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.07, 1.0, 8), roofMat);
    spire.position.y = y + 0.5;
    pagoda.add(spire);
    for (const [ry, rr] of [[0.25, 0.11], [0.45, 0.075]]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.014, 6, 16), new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.9, roughness: 0.34 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y + ry;
      pagoda.add(ring);
    }
    pagoda.position.set(-8.6, -0.9, -16.5);
    pagoda.scale.setScalar(1.25);
    this.group.add(pagoda);

    // second, smaller torii far down the right side for depth
    const farTorii = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0xc2402a, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x241a20, roughness: 0.6 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.2, 10), red);
      p.position.set(s * 0.95, 1.05, 0);
      farTorii.add(p);
    }
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 0.12), red);
    b1.position.y = 1.72;
    farTorii.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.15, 0.2), dark);
    b2.position.y = 2.24;
    farTorii.add(b2);
    farTorii.position.set(4.4, -0.055, -9.5);
    farTorii.rotation.y = -0.25;
    this.group.add(farTorii);
  }

  /* ------------------------------------------------------------------ */
  /* Banners                                                             */
  /* ------------------------------------------------------------------ */

  _buildBanners(beyDefs) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x2c1b13, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.6 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.95, roughness: 0.28, envMapIntensity: 1.2 });
    const spots = [
      { x: -1.08, side: 1 },
      { x: 1.08, side: -1 },
    ];
    for (let i = 0; i < beyDefs.length && i < 2; i++) {
      const def = beyDefs[i];
      const { x, side } = spots[i];
      const z = -0.34;
      const baseY = -0.055;
      const poleH = 1.78;
      const holder = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, poleH, 12), wood);
      pole.position.set(x, baseY + poleH / 2, z);
      holder.add(pole);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.035, 14, 10), gold);
      finial.position.set(x, baseY + poleH + 0.02, z);
      holder.add(finial);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.07, 16), wood);
      foot.position.set(x, baseY + 0.035, z);
      holder.add(foot);
      // crossbar
      const armY = baseY + poleH - 0.13;
      const armLen = 0.42;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, armLen, 10), wood);
      arm.rotation.z = Math.PI / 2;
      arm.position.set(x + side * (armLen / 2 - 0.01), armY, z);
      holder.add(arm);

      // hanging cloth
      const bw = 0.3;
      const bh = 0.92;
      const geo = new THREE.PlaneGeometry(bw, bh, 6, 16);
      const mat = new THREE.MeshStandardMaterial({
        map: makeBannerTexture(def, this.aniso),
        roughness: 0.82,
        metalness: 0.0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.4,
      });
      const cloth = new THREE.Mesh(geo, mat);
      cloth.position.set(x + side * (armLen - 0.215), armY - bh / 2 - 0.02, z + 0.02);
      cloth.castShadow = true;
      holder.add(cloth);
      // two hanging rings
      for (const s of [-1, 1]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.003, 6, 12), gold);
        ring.position.set(cloth.position.x + s * (bw / 2 - 0.04), armY, z + 0.02);
        holder.add(ring);
      }
      this.group.add(holder);
      this.banners.push({
        mesh: cloth,
        base: geo.attributes.position.array.slice(),
        phase: i * 1.7 + 0.4,
        width: bw,
        height: bh,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lanterns + string lights                                            */
  /* ------------------------------------------------------------------ */

  _buildLanterns() {
    const wood = new THREE.MeshStandardMaterial({ color: 0x2c1b13, roughness: 0.6 });
    const paper = new THREE.MeshStandardMaterial({
      color: 0xffe2b0,
      emissive: new THREE.Color('#ffb45a'),
      emissiveIntensity: 1.5,
      roughness: 0.75,
      metalness: 0,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1411, roughness: 0.5, metalness: 0.2 });
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      const x = s * 1.05;
      const z = -0.86;
      // short wooden stand
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.04, 14), wood);
      base.position.set(x, -0.055 + 0.02, z);
      g.add(base);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.36, 0.055), wood);
      post.position.set(x, -0.055 + 0.2, z);
      g.add(post);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.04), wood);
      arm.position.set(x - s * 0.09, -0.055 + 0.39, z);
      g.add(arm);
      const lx = x - s * 0.17;
      const ly = -0.055 + 0.24;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.15, 16, 1, true), paper);
      body.material = paper.clone();
      body.material.side = THREE.DoubleSide;
      body.position.set(lx, ly, z);
      g.add(body);
      for (const dy of [-0.078, 0.078]) {
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.022, 16), dark);
        cap.position.set(lx, ly + dy, z);
        g.add(cap);
      }
      const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 6), dark);
      tassel.position.set(lx, ly - 0.115, z);
      g.add(tassel);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.05, 6), dark);
      cord.position.set(lx, ly + 0.105, z);
      g.add(cord);
      const light = new THREE.PointLight(0xffb066, 0.85, 2.4, 2);
      light.position.set(lx, ly, z + 0.03);
      g.add(light);
      this.group.add(g);
      this.sprites.push({ mat: body.material, glow: light, baseIntensity: 0.85, phase: s });
    }
  }

  _buildStringLights() {
    const pts = [
      [-1.08, 1.62, -0.34],
      [-1.75, 1.42, -1.7],
      [-0.1, 1.36, -2.45],
      [1.65, 1.44, -1.8],
      [1.08, 1.62, -0.34],
    ];
    const curvePts = [];
    const bulbGeo = new THREE.SphereGeometry(0.021, 10, 8);
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd28a') });
    const spriteTex = makeSoftDiscTexture();
    const wireMat = new THREE.LineBasicMaterial({ color: 0x231610 });
    const segments = 26;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = new THREE.Vector3(...pts[s]);
      const b = new THREE.Vector3(...pts[s + 1]);
      const sag = 0.16 + s * 0.03;
      const p = [];
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const v = new THREE.Vector3().lerpVectors(a, b, t);
        v.y -= Math.sin(Math.PI * t) * sag;
        p.push(v);
      }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(p), wireMat);
      this.group.add(line);
      const bulbs = 5;
      for (let k = 1; k <= bulbs; k++) {
        const v = p[Math.round((k / (bulbs + 1)) * segments)].clone();
        v.y -= 0.028;
        const bulb = new THREE.Mesh(bulbGeo, bulbMat);
        bulb.position.copy(v);
        this.group.add(bulb);
        const sp = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: spriteTex, color: 0xffb45a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
        );
        sp.position.copy(v);
        sp.scale.setScalar(0.17);
        this.group.add(sp);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Dust motes                                                          */
  /* ------------------------------------------------------------------ */

  _buildDust() {
    const N = 150;
    const rnd = mulberry32(0xd057);
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    const size = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rnd() - 0.5) * 3.2;
      pos[i * 3 + 1] = 0.02 + rnd() * 1.15;
      pos[i * 3 + 2] = -1.2 + rnd() * 2.4;
      seed[i] = rnd() * 100;
      size[i] = 0.012 + rnd() * 0.03;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#ffd8a2') },
        uScale: { value: window.innerHeight * 0.5 },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aSize;
        uniform float uTime;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float t = uTime * 0.16 + aSeed;
          p.x += sin(t * 1.3) * 0.22 + sin(t * 0.4 + 2.0) * 0.1;
          p.y += sin(t * 0.9 + 1.7) * 0.09;
          p.z += cos(t * 1.1) * 0.18;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.25, -mv.z);
          vAlpha = 0.35 + 0.35 * sin(t * 2.3);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.05, d) * clamp(vAlpha, 0.0, 1.0);
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.dust = new THREE.Points(geo, this.dustMat);
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
  }

  /* ------------------------------------------------------------------ */

  resize(w, h) {
    if (this.dustMat) this.dustMat.uniforms.uScale.value = h * 0.5 * Math.min(2, window.devicePixelRatio || 1);
  }

  update(dt, time) {
    this.time = time;
    this.skyMat.uniforms.uTime.value = time;
    this.dustMat.uniforms.uTime.value = time;

    // cloth flutter: hanging banners sway in the rooftop breeze
    for (const b of this.banners) {
      const attr = b.mesh.geometry.attributes.position;
      const arr = attr.array;
      const base = b.base;
      const H = b.height;
      for (let i = 0; i < arr.length; i += 3) {
        const x = base[i];
        const y = base[i + 1];
        const hang = (H / 2 - y) / H; // 0 at the rod, 1 at the hem
        const zOff =
          (Math.sin(y * 7.5 + time * 2.1 + b.phase) * 0.022 + Math.sin(y * 4.2 + x * 6.0 + time * 1.3 + b.phase) * 0.012) * hang +
          Math.sin(x * 5.0 + time * 1.6 + b.phase) * 0.006 * hang;
        arr[i] = x + Math.sin(y * 5.0 + time * 1.2 + b.phase) * 0.012 * hang;
        arr[i + 1] = y;
        arr[i + 2] = base[i + 2] + zOff;
      }
      attr.needsUpdate = true;
    }

    // lantern flicker
    for (const s of this.sprites) {
      const f = 0.86 + 0.14 * Math.sin(time * 5.2 + s.phase * 1.3) * Math.sin(time * 2.3 + s.phase);
      s.glow.intensity = s.baseIntensity * f;
      s.mat.emissiveIntensity = 1.35 + 0.25 * f;
    }

    // slow haze drift
    for (const h of this.haze) {
      h.mat.opacity = h.base * (0.88 + 0.12 * Math.sin(time * 0.14 + h.phase));
    }
  }
}

export { SUN_DIR };
