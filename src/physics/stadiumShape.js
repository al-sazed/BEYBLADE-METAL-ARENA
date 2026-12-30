/**
 * Shared analytic shape of the Metal Arena stadium.
 * Used by both the renderer (lathe / bowl meshes) and the Rapier trimesh collider,
 * so what you see is exactly what the physics simulates.
 * World origin = centre of the bowl floor. +Y is up.
 */
export const STADIUM = {
  bowlRadius: 0.42,
  bowlDepth: 0.038,
  bowlPower: 2.05,
  wallTopY: 0.102,
  lipRadius: 0.446,
  outerRadius: 0.522,
  baseRadius: 0.535,
  koRadius: 0.492,
  koBelowY: -0.045,
  radialSegments: 112,
  bowlRings: 30,
};

/** Height of the concave battle surface at radius r. */
export function bowlHeight(r) {
  const t = Math.min(1, Math.max(0, r / STADIUM.bowlRadius));
  return STADIUM.bowlDepth * Math.pow(t, STADIUM.bowlPower);
}

/** Inner surface profile from the centre up the banked wall and over the lip.
 *  [radius, height] pairs; first point on the axis, remaining points ordered
 *  from centre → rim → wall → lip → outer drop. */
export function innerProfile() {
  const S = STADIUM;
  const pts = [[0, 0]];
  for (let i = 1; i <= S.bowlRings; i++) {
    const r = (S.bowlRadius * i) / S.bowlRings;
    pts.push([r, bowlHeight(r)]);
  }
  // steeply banked wall + rounded lip + outer slide.
  // The inner face turns vertical quickly so wall hits bounce tops back into
  // the dish instead of acting as a launch ramp.
  pts.push(
    [0.4205, 0.0388], [0.4222, 0.0425], [0.4240, 0.0500], [0.4258, 0.0600],
    [0.4275, 0.0720], [0.4295, 0.0840], [0.4325, 0.0935], [0.4370, 0.0995],
    [0.4460, 0.1020], // lip crest
    [0.4530, 0.0990], [0.4620, 0.0900], [0.4720, 0.0760], [0.4810, 0.0580],
    [0.4880, 0.0400], [0.4930, 0.0240], [0.4970, 0.0120],
  );
  return pts;
}

/** Outer cosmetic shell profile: lip → flared side wall → base foot. */
export function outerProfile() {
  return [
    [0.446, 0.1020], [0.455, 0.0985], [0.466, 0.0870], [0.477, 0.0700],
    [0.487, 0.0500], [0.497, 0.0280], [0.506, 0.0150], [0.517, 0.0080],
    [0.526, 0.0050], [0.535, 0.0035], [0.535, 0.0], [0.505, 0.0],
    [0.503, 0.0040],
  ];
}

/** Collision surface height (used for debugging/profiling). */
export function collisionHeight(r) {
  const S = STADIUM;
  if (r <= S.bowlRadius) return bowlHeight(r);
  const pts = [[S.bowlRadius, S.bowlDepth]];
  for (const p of innerProfile().slice(S.bowlRings + 1)) pts.push(p);
  pts.push([0.530, 0.004], [0.560, 0.0]);
  if (r >= 0.560) return 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [r0, y0] = pts[i], [r1, y1] = pts[i + 1];
    if (r <= r1) return y0 + ((r - r0) / (r1 - r0)) * (y1 - y0);
  }
  return 0;
}

/** Collision trimesh matching the rendered concave bowl, banked wall, lip and
 *  outer apron. Built as a clean radial grid so contact normals are smooth and
 *  predictable at the 300+ Hz simulation rate. */
export function buildCollisionMesh(segments = STADIUM.radialSegments) {
  const prof = [];
  for (let i = 0; i <= STADIUM.bowlRings; i++) {
    const r = (STADIUM.bowlRadius * i) / STADIUM.bowlRings;
    prof.push([r, bowlHeight(r)]);
  }
  for (const p of innerProfile().slice(STADIUM.bowlRings + 1)) prof.push(p);
  prof.push([0.530, 0.004], [0.560, 0.0], [0.600, 0.0]);

  // Each ring gets only as many vertices as its size needs. A fixed count made
  // hundreds of needle-thin triangles at the centre, where toppled tops come to
  // rest, and contact solving there stalled the frame rate.
  const verts = [];
  const loops = prof.map(([rad, y]) => {
    const n = rad === 0 ? 1 : Math.min(segments, Math.max(8, Math.round((Math.PI * 2 * rad) / 0.03)));
    const start = verts.length / 3;
    for (let s = 0; s < n; s++) {
      const a = (s / n) * Math.PI * 2;
      verts.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
    }
    return { start, n };
  });
  const tris = [];
  for (let r = 0; r < loops.length - 1; r++) {
    const A = loops[r], B = loops[r + 1];
    const na = A.n === 1 ? 0 : A.n;
    // walk both loops by angle, adding one triangle per step (up-facing winding)
    for (let i = 0, k = 0; i < na || k < B.n; ) {
      const a = A.start + (i % A.n);
      const c = B.start + (k % B.n);
      if (k < B.n && (i >= na || (k + 1) / B.n <= (i + 1) / na)) {
        tris.push(a, c, B.start + ((k + 1) % B.n));
        k++;
      } else {
        tris.push(a, c, A.start + ((i + 1) % A.n));
        i++;
      }
    }
  }
  const positions = new Float32Array(verts);
  const indices = new Uint32Array(tris);
  return { positions, indices };
}

/** Launch positions on the bowl (player near the camera at +Z, rival at -Z). */
export const LAUNCH_SPOTS = {
  player: { x: 0.0, z: 0.265, yaw: Math.PI },
  rival: { x: 0.0, z: -0.265, yaw: 0 },
};
