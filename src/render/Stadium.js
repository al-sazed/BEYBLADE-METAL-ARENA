/**
 * The Metal Arena stadium: a concave, radially-printed bowl with a steep banked
 * wall, segmented rubber lip bumpers, fluted outer shell, rivets and ribs, all
 * sitting on a lacquered display table with a woven rug underneath.
 * Geometry mirrors src/physics/stadiumShape.js (shared analytic profiles).
 */
import * as THREE from 'three';
import { STADIUM, bowlHeight, innerProfile, outerProfile } from '../physics/stadiumShape.js';
import {
  makeBowlTexture,
  makeWallTexture,
  makeTableTexture,
  makeRugTexture,
  makePlaqueTexture,
  makeDeckTexture,
  makePedestalTexture,
  makeGlowRingTexture,
} from './textures.js';

/** Radial triangular grid for the bowl dish with planar, camera-upright UVs. */
function buildBowlGeometry() {
  const rings = STADIUM.bowlRings;
  const seg = STADIUM.radialSegments;
  const count = (rings + 1) * seg;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const idx = new Uint32Array(rings * seg * 6);
  const BW = STADIUM.bowlRadius;
  for (let r = 0; r <= rings; r++) {
    const rad = (BW * r) / rings;
    const y = bowlHeight(rad);
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const k = r * seg + s;
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      // planar UV: image top (BEYBLADE) sits at -Z (far side from the camera)
      uv[k * 2] = x / (2 * BW) + 0.5;
      uv[k * 2 + 1] = 0.5 - z / (2 * BW);
    }
  }
  let n = 0;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < seg; s++) {
      const s2 = (s + 1) % seg;
      const a = r * seg + s;
      const b = r * seg + s2;
      const c = (r + 1) * seg + s;
      const d = (r + 1) * seg + s2;
      idx[n++] = a;
      idx[n++] = b;
      idx[n++] = c;
      idx[n++] = b;
      idx[n++] = d;
      idx[n++] = c;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Lathe from the bowl edge up the inner wall to the lip crest, arc-length UVs. */
function buildWallGeometry(segments = 160) {
  const prof = innerProfile();
  const start = STADIUM.bowlRings;
  const crestIdx = prof.findIndex((p) => Math.abs(p[0] - STADIUM.lipRadius) < 1e-4 && p[1] >= STADIUM.wallTopY - 1e-4);
  const pts = [];
  for (let i = start; i <= crestIdx; i++) pts.push(new THREE.Vector2(prof[i][0], prof[i][1]));
  // cumulative arc length → v (0 at bowl junction, 1 at lip crest)
  const arc = [0];
  for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = arc[arc.length - 1] || 1;
  const geo = new THREE.LatheGeometry(pts, segments);
  const uv = geo.attributes.uv;
  const perPoint = pts.length;
  for (let i = 0; i <= segments; i++) {
    for (let j = 0; j < perPoint; j++) {
      uv.setY(i * perPoint + j, arc[j] / total);
    }
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export class Stadium {
  constructor(renderer) {
    this.group = new THREE.Group();
    this.group.name = 'Stadium';
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.aniso = aniso;
    this._buildBowl(aniso);
    this._buildShell();
    this._buildDetails();
    this._buildTable(aniso);
  }

  _buildBowl(aniso) {
    const bowlGeo = buildBowlGeometry();
    const bowlMat = new THREE.MeshStandardMaterial({
      map: makeBowlTexture(aniso),
      roughness: 0.46,
      metalness: 0.02,
      envMapIntensity: 0.5,
    });
    const bowl = new THREE.Mesh(bowlGeo, bowlMat);
    bowl.receiveShadow = true;
    bowl.name = 'Bowl';
    this.group.add(bowl);

    const wallGeo = buildWallGeometry();
    const wallMat = new THREE.MeshStandardMaterial({
      map: makeWallTexture(aniso),
      roughness: 0.3,
      metalness: 0.28,
      envMapIntensity: 0.85,
      side: THREE.DoubleSide,
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.receiveShadow = true;
    wall.castShadow = true;
    wall.name = 'Wall';
    this.group.add(wall);
  }

  _buildShell() {
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x1a2c50,
      roughness: 0.34,
      metalness: 0.62,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
    });
    const pts = outerProfile().map((p) => new THREE.Vector2(p[0], p[1]));
    const shellGeo = new THREE.LatheGeometry(pts, 160);
    const shell = new THREE.Mesh(shellGeo, shellMat);
    shell.castShadow = true;
    shell.receiveShadow = true;
    shell.name = 'OuterShell';
    this.group.add(shell);

    // inner skirt closing the underside to the table
    const skirtGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.503, 0.004),
        new THREE.Vector2(0.515, 0.0035),
        new THREE.Vector2(0.53, 0.0),
        new THREE.Vector2(0.5, 0.0),
      ],
      120,
    );
    const skirt = new THREE.Mesh(skirtGeo, new THREE.MeshStandardMaterial({ color: 0x0b1428, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide }));
    this.group.add(skirt);
  }

  _buildDetails() {
    // --- segmented lip bumpers -------------------------------------------------
    const bumperIvory = new THREE.MeshPhysicalMaterial({
      color: 0xf3e7d2,
      roughness: 0.34,
      metalness: 0.02,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.7,
    });
    const bumperRed = new THREE.MeshPhysicalMaterial({
      color: 0xd4352b,
      roughness: 0.32,
      metalness: 0.02,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.7,
    });
    const segments = 8;
    const tube = 0.0072;
    const gap = 0.075;
    const arc = (Math.PI * 2) / segments - gap;
    const bumperGeo = new THREE.TorusGeometry(STADIUM.lipRadius + 0.0005, tube, 14, 28, arc);
    for (let k = 0; k < segments; k++) {
      const m = new THREE.Mesh(bumperGeo, k === 3 || k === 7 ? bumperRed : bumperIvory);
      const start = k * ((Math.PI * 2) / segments) + gap / 2;
      m.rotation.order = 'YXZ';
      m.rotation.x = -Math.PI / 2;
      m.rotation.y = -(start + arc);
      m.position.y = STADIUM.wallTopY - 0.0012;
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }

    // --- gold base trim rings ---------------------------------------------------
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.95, roughness: 0.28, envMapIntensity: 1.2 });
    for (const [rad, y, tubeR] of [
      [0.536, 0.0075, 0.003],
      [0.529, 0.0135, 0.0016],
    ]) {
      const trim = new THREE.Mesh(new THREE.TorusGeometry(rad, tubeR, 8, 160), gold);
      trim.rotation.x = Math.PI / 2;
      trim.position.y = y;
      this.group.add(trim);
    }

    // --- rivets on the outer shoulder -------------------------------------------
    const rivetGeo = new THREE.CylinderGeometry(0.0042, 0.0046, 0.0032, 6);
    const rivetMat = new THREE.MeshStandardMaterial({ color: 0xe2d4b8, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.1 });
    const rivetCount = 24;
    const rivets = new THREE.InstancedMesh(rivetGeo, rivetMat, rivetCount);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const nrm = new THREE.Vector3(0.56, 0.83, 0).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(up, nrm);
    for (let i = 0; i < rivetCount; i++) {
      const a = (i / rivetCount) * Math.PI * 2 + 0.13;
      dummy.position.set(Math.cos(a) * 0.4695, 0.0825, Math.sin(a) * 0.4695);
      dummy.quaternion.copy(q);
      dummy.rotateOnAxis(up, -a);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      rivets.setMatrixAt(i, dummy.matrix);
    }
    rivets.castShadow = true;
    this.group.add(rivets);

    // --- radial ribs around the flared outer wall ------------------------------
    const ribGeo = new THREE.BoxGeometry(0.02, 0.052, 0.013);
    const ribMat = new THREE.MeshStandardMaterial({ color: 0x0f1d36, metalness: 0.55, roughness: 0.42, envMapIntensity: 0.8 });
    const ribCount = 40;
    const ribs = new THREE.InstancedMesh(ribGeo, ribMat, ribCount);
    for (let i = 0; i < ribCount; i++) {
      const a = (i / ribCount) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * 0.5045, 0.031, Math.sin(a) * 0.5045);
      dummy.rotation.set(0, -a, 0.56, 'XYZ');
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ribs.setMatrixAt(i, dummy.matrix);
    }
    ribs.castShadow = true;
    this.group.add(ribs);

    // small accent bars between ribs (cream + crimson) for a hand-built toy look
    const capGeo = new THREE.BoxGeometry(0.006, 0.012, 0.02);
    const capMat = new THREE.MeshStandardMaterial({ color: 0xf3e7d2, roughness: 0.4, metalness: 0.05 });
    const caps = new THREE.InstancedMesh(capGeo, capMat, 8);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      dummy.position.set(Math.cos(a) * 0.482, 0.069, Math.sin(a) * 0.482);
      dummy.rotation.set(0, -a, 0.55, 'XYZ');
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);
    }
    this.group.add(caps);

    // --- front name plaque -------------------------------------------------------
    const plaqueTex = makePlaqueTexture();
    plaqueTex.anisotropy = this.aniso;
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.05),
      new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.4, metalness: 0.5, envMapIntensity: 0.9 }),
    );
    plaque.position.set(0, 0.031, 0.5105);
    plaque.rotation.x = -0.56;
    this.group.add(plaque);
    const plaqueBack = new THREE.Mesh(
      new THREE.BoxGeometry(0.212, 0.062, 0.006),
      new THREE.MeshStandardMaterial({ color: 0x0c1529, roughness: 0.5, metalness: 0.5 }),
    );
    plaqueBack.position.copy(plaque.position);
    plaqueBack.rotation.copy(plaque.rotation);
    plaqueBack.translateZ(-0.004);
    this.group.add(plaqueBack);
  }

  _buildTable(aniso) {
    // --- display table (top at y = 0) --------------------------------------------
    const sideTex = makeDeckTexture(aniso);
    sideTex.repeat.set(3, 1);
    const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, color: 0x9a7a5c, roughness: 0.42, metalness: 0.08, envMapIntensity: 0.6 });
    const topTex = makeTableTexture(aniso);
    topTex.flipY = false;
    const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.38, metalness: 0.08, envMapIntensity: 0.7 });
    const bottomMat = new THREE.MeshStandardMaterial({ color: 0x2a1810, roughness: 0.7 });
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.665, 0.055, 120, 1, false), [sideMat, topMat, bottomMat]);
    table.position.y = -0.0275;
    table.receiveShadow = true;
    table.castShadow = true;
    table.name = 'Table';
    this.group.add(table);

    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.95, roughness: 0.3, envMapIntensity: 1.2 });
    for (const [rad, y] of [
      [0.6405, -0.003],
      [0.6635, -0.052],
    ]) {
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.0032, 8, 140), goldMat);
      ringMesh.rotation.x = Math.PI / 2;
      ringMesh.position.y = y;
      this.group.add(ringMesh);
    }

    // --- woven round rug ---------------------------------------------------------
    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(1.18, 96),
      new THREE.MeshStandardMaterial({ map: makeRugTexture(aniso), roughness: 0.95, metalness: 0, envMapIntensity: 0.25 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.y = -0.0518;
    rug.receiveShadow = true;
    rug.name = 'Rug';
    this.group.add(rug);
  }
}

/**
 * Display pedestals used on the Beyblade-selection screen. They sit on the deck
 * in front of the stadium with the tops at y = 0.055 (where the two beys idle).
 */
export class Pedestals {
  constructor(renderer, beys, aniso = 8) {
    this.group = new THREE.Group();
    this.group.name = 'Pedestals';
    this.topY = 0.055;
    this.spots = {};
    const glowTex = makeGlowRingTexture();
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x3d2417, roughness: 0.4, metalness: 0.25, envMapIntensity: 0.7 });
    const bottomMat = new THREE.MeshStandardMaterial({ color: 0x1a100b, roughness: 0.8 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.95, roughness: 0.28, envMapIntensity: 1.3 });
    const H = 0.11;
    const baseY = -0.055;
    for (const bey of beys) {
      const side = bey.id === 'pegasus' ? -1 : 1;
      // kept close to the centre so both tops stay in the open gap between
      // the selection cards on 16:9 screens
      const x = side * 0.128;
      const z = 0.555;
      const topMat = new THREE.MeshStandardMaterial({
        map: makePedestalTexture(bey, aniso),
        roughness: 0.38,
        metalness: 0.35,
        envMapIntensity: 0.9,
      });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.083, 0.097, H, 64, 1, false), [sideMat, topMat, bottomMat]);
      body.position.set(x, baseY + H / 2, z);
      body.castShadow = true;
      body.receiveShadow = true;
      this.group.add(body);

      // gold foot + rim rings
      for (const [rad, y, tube] of [
        [0.0975, baseY + 0.006, 0.0032],
        [0.0845, baseY + H - 0.005, 0.0028],
        [0.088, baseY + H * 0.42, 0.0018],
      ]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(rad, tube, 8, 72), goldMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y, z);
        this.group.add(ring);
      }

      // accent glow ring on top, brightens when the bey is selected
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.235, 0.235),
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: new THREE.Color(bey.accentSoft),
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(x, baseY + H + 0.0006, z);
      glow.renderOrder = 3;
      this.group.add(glow);

      this.spots[bey.id] = {
        x,
        z,
        y: baseY + H,
        glow,
        accent: new THREE.Color(bey.accentSoft),
      };
    }
  }

  /** Update the glow of each pedestal for the selected bey. */
  update(selectedId, time) {
    for (const id of Object.keys(this.spots)) {
      const s = this.spots[id];
      const active = id === selectedId;
      const target = active ? 0.78 + 0.12 * Math.sin(time * 2.6) : 0.2;
      const m = s.glow.material;
      m.opacity += (target - m.opacity) * 0.1;
      const sc = active ? 1.08 : 0.92;
      s.glow.scale.x += (sc - s.glow.scale.x) * 0.1;
      s.glow.scale.y = s.glow.scale.x;
    }
  }
}
