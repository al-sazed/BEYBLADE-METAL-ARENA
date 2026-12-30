/**
 * Data-driven Beyblade registry.
 * Adding a new Beyblade = add an entry here + drop a GLB with the same component
 * node names (FusionWheel, EnergyRing, SpinTrack, PerformanceTip, FaceBolt,
 * FaceSticker, optional TipRubber / Accents). No physics code changes required.
 *
 * Physical dimensions are in metres, angles in radians, time in seconds.
 * Component layout and dimensions come from the photo references documented in
 * ASSET_REFERENCE_NOTES.md (true 50 mm diameter scale).
 */
export const BEYBLADE_LIST = ['pegasus', 'leone'];

export const BEYBLADES = {
  pegasus: {
    id: 'pegasus',
    name: 'Storm Pegasus',
    modelCode: '105RF',
    fullName: 'Storm Pegasus 105RF',
    type: 'Attack',
    element: 'Wind',
    tagline: 'Ride the gale.',
    accent: '#2f8fff',
    accentSoft: '#7cc4ff',
    ink: '#0b2f6e',
    faceTexture: '/textures/pegasus_face.svg',
    model: '/assets/models/storm_pegasus.glb',
    description:
      'A right-spin attack type built around the Storm Fusion Wheel — five swept chrome wings that bite into the stadium wall. The low 105 track and Rubber Flat tip turn stored spin into sudden, sliding rushes.',
    stats: { attack: 5, defense: 2, stamina: 2.5, weight: 2 },
    parts: [
      ['Face Bolt', 'Pegasus — blue hex bolt'],
      ['Energy Ring', 'Pegasus — translucent azure, 8 swept petals'],
      ['Fusion Wheel', 'Storm — polished chrome, 5-wing swirl'],
      ['Spin Track', '105 — low blue flared hex track'],
      ['Performance Tip', 'RF — Rubber Flat (red rubber)'],
    ],
    traits: [
      ['High spin ceiling', 'Fastest launch spin in the roster.'],
      ['Rush pressure', 'Rush attacks hit harder and reach further.'],
      ['Light frame', 'Easier to knock off balance near the lip.'],
    ],
    physics: {
      // collider layout (body origin = tip contact point, +Z of GLB is +Y world)
      bodyRadius: 0.0242,
      bodyBottom: 0.0245,
      bodyTop: 0.0395,
      tipType: 'flat',
      tipRadius: 0.0042,
      density: 930,
      // handling
      maxSpin: 244,
      linearDamping: 0.55,
      angularDamping: 0.15,
      bodyFriction: 0.0,
      tipFriction: 0.0,
      restitution: 0.02,
      spinDecayBase: 1.5,
      spinDecayLinear: 0.0056,
      moveAccel: 9.4,
      moveCost: 1.6,
      maxSpeed: 1.42,
      rushSpeed: 3.15,
      rushCost: 12,
      rushCooldown: 1.6,
      rushSpinCost: 0,
      guardCost: 6,
      guardAbsorb: 0.65,
      takeSpinMult: 1.05,
      dealSpinMult: 1.25,
      knockback: 1.14,
      popScale: 1.08,
      staminaRegen: 14,
    },
  },

  leone: {
    id: 'leone',
    name: 'Rock Leone',
    modelCode: '145WB',
    fullName: 'Rock Leone 145WB',
    type: 'Defense',
    element: 'Earth',
    tagline: 'Stand like a wall.',
    accent: '#17b39b',
    accentSoft: '#7ee6d2',
    ink: '#0c3f3a',
    faceTexture: '/textures/leone_face.svg',
    model: '/assets/models/rock_leone.glb',
    description:
      'A right-spin defense type with the Rock Fusion Wheel — a thick, gear-toothed chrome wall that shrugs off direct hits. The tall 145 track and Wide Ball tip hold the centre of the dish with stubborn, planted stability.',
    stats: { attack: 2, defense: 5, stamina: 3.5, weight: 4.5 },
    parts: [
      ['Face Bolt', 'Leone — white hex bolt'],
      ['Energy Ring', 'Leone — translucent emerald, 8 crown pads'],
      ['Fusion Wheel', 'Rock — chrome gear rim with knurled band'],
      ['Spin Track', '145 — tall white stepped hex track'],
      ['Performance Tip', 'WB — Wide Ball (white ball tip)'],
    ],
    traits: [
      ['Heavy anchor', 'Harder to move and knock toward the lip.'],
      ['Guard specialist', 'Guard absorbs more spin damage at lower cost.'],
      ['Planted traction', 'Grippier tip resists sliding, slower to reposition.'],
    ],
    physics: {
      bodyRadius: 0.0246,
      bodyBottom: 0.0265,
      bodyTop: 0.0438,
      tipType: 'ball',
      tipRadius: 0.0062,
      density: 1000,
      maxSpin: 234,
      linearDamping: 0.68,
      angularDamping: 0.2,
      bodyFriction: 0.0,
      tipFriction: 0.0,
      restitution: 0.02,
      spinDecayBase: 1.46,
      spinDecayLinear: 0.0056,
      moveAccel: 7.6,
      moveCost: 1.2,
      maxSpeed: 1.18,
      rushSpeed: 2.75,
      rushCost: 14,
      rushCooldown: 2.0,
      rushSpinCost: 0,
      guardCost: 4.5,
      guardAbsorb: 0.4,
      takeSpinMult: 0.76,
      dealSpinMult: 0.92,
      knockback: 0.84,
      popScale: 0.86,
      staminaRegen: 16,
    },
  },
};

export function otherBey(id) {
  return id === 'pegasus' ? 'leone' : 'pegasus';
}
