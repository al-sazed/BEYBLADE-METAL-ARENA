<div align="center">

# BEYBLADE: METAL ARENA

**A real-time, physics-driven 3D Beyblade duel — built with Three.js, Rapier, and Web Audio.**

[![Three.js](https://img.shields.io/badge/Three.js-0.188-000000?logo=three.js&logoColor=white)](https://threejs.org/)
[![Rapier](https://img.shields.io/badge/Rapier-3D-ff5a1f)](https://rapier.rs/)
[![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-f2b84b.svg)](LICENSE)


*Ride the gale. Stand like a wall*


</div>

---
## Playable Link

https://beyblade-generation-2.netlify.app/

---

## Overview

**BEYBLADE: METAL ARENA** is an unofficial, fan-made browser game that turns the classic spinning-top duel into a full 3D, rigid-body simulation. Two true-scale Beyblades fight inside a concave metal stadium, using real physics for spin, friction, momentum, clashes, ring-outs, and spin-outs.

- **Storm Pegasus 105RF** — fast, lightweight Attack type with a high spin ceiling and aggressive rushes.
- **Rock Leone 145WB** — patient Defense type built to absorb hits, guard, and counter-attack.

The game includes a Blender-authored 3D arena, a golden-hour rooftop dojo, a fully synthesized soundscape, an AI rival, and a looping AI-vs-AI attract match behind the title screen.

---

## Highlights

| | |
|---|---|
| **Real physics** | Rapier 3D rigid bodies stepped at a fixed 360 Hz. Gyroscopic righting, wobble, spin decay, stamina, rushes, guards, and true ring-out physics. |
| **True-scale blades** | GLB models with face stickers, energy rings, metal wheels, spin tracks, and performance tips. |
| **Two playstyles** | Attack vs. Defense with distinct stats and AI personalities. |
| **Attract mode** | The title screen runs a live AI-vs-AI match inside the arena. |
| **Procedural audio** | Every sound is synthesized with the Web Audio API — impacts, wall scrapes, spin whine, rushes, and victory/defeat stings. No sample files. |
| **Metal effects** | Pooled dust, velocity-aligned fire streaks, shockwaves, flashes, a victory beam, and fading silver arena scratches. |
| **Responsive controls** | Full keyboard support, mouse launch charging, and touch controls for mobile devices. |
| **Performance-minded** | Fixed particle/decal pools, instanced effects, adaptive pixel ratio, reusable scratch math, and clean end-of-round simulation. |

---

## Quick Start

**Requirements:** Node.js `^20.19.0` or `>=22.12.0` (required by Vite 8).

```bash
npm install
npm run dev
```

Open the URL shown by Vite (typically `http://localhost:5173`).

### Production build

```bash
npm run build
npm run preview
```

### Optional: rebuild the Blender models

Requires Blender installed and available as `blender` on your `PATH`.

```bash
npm run model
```

---

## Controls

### Keyboard

| Context | Input | Action |
|---|---|---|
| Menu | `Enter` / `Space` | Start |
| Menu / any screen | `M` | Toggle sound |
| Blade select | `A` / `D` or `←` / `→` | Switch blade |
| Blade select | `Enter` / `Space` | Confirm |
| Blade select | `Esc` / `Backspace` | Back |
| Launch | Hold `Space`, mouse, or touch | Charge power |
| Launch | Release | Let it rip |
| Launch | `A` / `D` or `←` / `→` | Aim left / right |
| Battle | `W` `A` `S` `D` or `↑` `↓` `←` `→` | Steer |
| Battle | `Space` | Rush |
| Battle | `Shift` | Guard |
| Battle | `Esc` / `P` | Pause |
| Pause | `Esc` / `P` | Resume |
| Pause | `R` | Restart launch |
| Pause | `C` | Change blade |
| Pause | `Q` | Main menu |
| Result | `Enter` / `Space` | Rematch |
| Result | `C` | Change blade |
| Result | `Esc` / `Q` | Main menu |

Numpad arrow keys are also supported as arrow-key equivalents.

### Touch

- Drag the on-screen stick to steer.
- Use **Rush** and **Guard** buttons during battle.
- Hold the launch pill to charge, then release to launch.
- Tap the on-screen buttons for menu actions.

---

## Match Flow

```
Title / Attract → Blade Select → Launch → Battle → Finish (slow motion) → Result
                                                              ↑            │
                                                              └── Rematch ─┘
```

- **Launch:** Hold to charge. Power and aim change the first clash and the spin you carry into the battle. Auto-launch fires after 9 seconds.
- **Battle:** Steer, guard, and rush while spin and stamina drain. Rushing costs stamina; guarding absorbs impacts but drains stamina faster.
- **Finish:** A ring-out or spin-out triggers slow-motion, a close-up camera, and effects.
- **Result:** Stats show match time, clashes, heaviest hit, and winner spin.

---

## How It Works

### Rendering

- **Three.js** handles the scene, PBR materials, shadows, and post-free tone-mapped output.
- The stadium is generated from the same analytic profile used by the physics collider, so the visible bowl and the collision mesh line up.
- The environment is fully procedural: golden-hour sky shader, distant hills, torii approach, pagoda, cedar silhouettes, haze, lanterns, banners, string lights, and drifting dust.
- Title mode suppresses the outer scenery and tightly frames the bowl for the attract match.
- **Adaptive DPR** steps the pixel ratio down when frame time rises on modest GPUs.

### Physics

- Rapier 3D runs at a fixed `1 / 360 s` timestep with an accumulator.
- Each Beyblade is one dynamic rigid body with a ring of wheel colliders and a tip collider.
- Bey-vs-Bey clashes are resolved with real impulses, spin damage, closing-speed impact strength, and post-round separation so dead tops do not overlap the winner.
- Spin is the authoritative yaw rate and is damped explicitly; a gyroscopic righting torque keeps tops upright until spin falls and they wobble and topple.

### Effects & Audio

- Dust, sparks, fire streaks, shockwaves, flashes, and the victory beam use fixed-size pools.
- Fire sparks use a single preallocated instanced streak buffer (max 180 particles, 65 ms cooldown).
- Arena scratches use a fixed decal ring buffer with one shared canvas texture and per-decal fade.
- Audio is built from oscillators, filtered noise, and envelopes. One-shot voices disconnect when finished; spin-voice automation is throttled and silenced when inactive.

---

## Tech Stack

| Layer | Technology |
|---|---|
| 3D rendering | Three.js 0.188 |
| Physics | Rapier 3D (`@dimforge/rapier3d-compat`) |
| Build tool | Vite 8 |
| Audio | Web Audio API (procedural synthesis) |
| Models | Blender → GLB |
| Fonts | Bebas Neue, Barlow Condensed, Inter via Fontsource |
| Language | Modern JavaScript (ES modules) |

---

## Project Structure

```
.
├── index.html                  # App shell, screens, HUD, modals, touch controls
├── public/
│   ├── assets/models/          # Blender-authored GLB Beyblades
│   └── textures/               # Face-sticker SVGs
├── scripts/
│   ├── blender/                # Model build and preview renders
│   ├── sim_test.mjs            # Headless physics regression trials
│   └── sim_tune.mjs            # Physics tuning harness
└── src/
    ├── main.js                 # Entry point
    ├── camera/CameraDirector.js # Damped camera rig for every shot
    ├── core/
    │   ├── Game.js             # Round state machine and game loop
    │   ├── AIController.js     # Rival AI personalities
    │   ├── AudioEngine.js      # Procedural Web Audio soundscape
    │   ├── Input.js            # Keyboard, pointer, and touch input
    │   ├── AssetLoader.js      # GLB/face texture/font loading
    │   └── utils.js            # Shared math helpers
    ├── data/beyblades.js       # Data-driven Beyblade registry
    ├── physics/
    │   ├── PhysicsWorld.js     # Rapier simulation and clash resolution
    │   └── stadiumShape.js     # Shared arena geometry and collision profiles
    ├── render/
    │   ├── Stadium.js          # Bowl, shell, bumpers, table, pedestals
    │   ├── Environment.js      # Sky, dojo, scenery, lights
    │   ├── BeybladeView.js     # GLB wrapper and visual accents
    │   ├── Effects.js          # Pooled particles, streaks, decals, flashes
    │   └── textures.js         # Procedural canvas textures
    ├── styles/main.css         # UI, HUD, animations, responsive layout
    └── ui/UIController.js      # DOM overlay state and HUD updates
```

---

## Adding a Beyblade

The roster is data-driven. To add a new top:

1. Add its id to `BEYBLADE_LIST` and a matching entry to `BEYBLADES` in `src/data/beyblades.js` with its stats, parts, physics, and color accents.
2. Drop a GLB into `public/assets/models/` using the expected component node names (`FusionWheel`, `EnergyRing`, `SpinTrack`, `PerformanceTip`, `FaceBolt`, `FaceSticker`, optional `TipRubber` and `Accents`).
3. Add a face artwork file under `public/textures/` if needed.

No changes to the core physics loop are required.

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the Vite development server |
| `npm run build` | Create a production build in `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run model` | Rebuild the Beyblade GLBs with Blender |
| `node scripts/sim_test.mjs` | Run headless physics trials |
| `node scripts/sim_tune.mjs` | Sweep physics tuning parameters |

---

## Browser Support

Best experienced in a modern desktop browser with WebGL 2 and hardware acceleration enabled. The UI is responsive and includes a touch control layout for mobile devices.

---

## Credits & Disclaimer

**BEYBLADE: METAL ARENA** is an unofficial, non-commercial fan project. **BEYBLADE** and its characters and products are trademarks of TOMY Company, Ltd. and/or Hasbro. This project is not affiliated with or endorsed by them.

Built with [Three.js](https://threejs.org/), [Rapier](https://rapier.rs/), and [Vite](https://vite.dev/). Models authored in [Blender](https://www.blender.org/). UI fonts served locally via [Fontsource](https://fontsource.org/).

This project is released under the [MIT License](LICENSE).
