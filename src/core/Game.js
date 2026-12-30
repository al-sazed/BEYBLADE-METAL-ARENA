/**
 * Game — the orchestrator. Owns the renderer, scene, simulation, round state
 * machine and ties input, UI, audio, camera, FX and the physics world together.
 *
 * Flow: loading → menu → select → launch → battle → finish (slow-mo) → result
 *       → rematch / change blade / menu.
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BEYBLADES, BEYBLADE_LIST, otherBey } from '../data/beyblades.js';
import { PhysicsWorld, PHYSICS_DT } from '../physics/PhysicsWorld.js';
import { LAUNCH_SPOTS, bowlHeight } from '../physics/stadiumShape.js';
import { AssetLoader } from './AssetLoader.js';
import { Input } from './Input.js';
import { AudioEngine } from './AudioEngine.js';
import { AIController } from './AIController.js';
import { CameraDirector } from '../camera/CameraDirector.js';
import { Stadium, Pedestals } from '../render/Stadium.js';
import { Environment } from '../render/Environment.js';
import { BeybladeView } from '../render/BeybladeView.js';
import { Effects } from '../render/Effects.js';
import { UIController } from '../ui/UIController.js';
import { clamp, clamp01, damp, formatTime, lerp, smoothstep } from './utils.js';

const AIM_MAX = 0.5; // radians, ±28.6°
const AIM_RATE = 1.05; // rad/s
const CHARGE_PERIOD = 1.15; // seconds for a full 0→100→0 oscillation
const AUTO_LAUNCH_TIME = 9;
const FINISH_TIME = 2.3; // real seconds of slow-mo before the result panel

const MENU_SPOTS = {
  pegasus: { x: -0.085, z: 0.055, rate: 2.5 },
  leone: { x: 0.085, z: -0.04, rate: 2.05 },
};

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const ENTER_KEYS = ['Enter', 'NumpadEnter'];

export class Game {
  constructor(canvas) {
    this.canvas = canvas;

    // ---- state ----
    this.state = 'loading';
    this.paused = false;
    this.elapsed = 0;
    this.lastFrame = 0;
    this.raf = 0;
    this.running = false;

    this.selectedId = BEYBLADE_LIST[0];
    this.playerDef = BEYBLADES[this.selectedId];
    this.rivalDef = BEYBLADES[otherBey(this.selectedId)];
    this.muted = false;

    this.playerBey = null;
    this.rivalBey = null;
    this.ai = null;
    this.aiLaunched = false;
    this.aiLaunchTimer = 0;
    this.aiPlan = null;
    // Title-screen attract match (AI vs AI). Reset on every arena round.
    this.attract = {
      active: false,
      resetTimer: 0,
      duration: 0,
      launchPlayer: 0,
      launchRival: 0,
      playerLaunched: false,
      rivalLaunched: false,
      aiPlayer: null,
      aiRival: null,
    };

    this.launch = { charging: false, holdT: 0, power: 0, aim: 0, autoLeft: AUTO_LAUNCH_TIME, tickT: 0 };
    this.launchLock = 0;
    this.menuLock = 0;
    this.selectLock = 0;
    this.pauseLock = 0;

    this.accumulator = 0;
    this.timeScale = 1;
    this.battleTime = 0;
    this.clashes = 0;
    this.maxImpact = 0;
    this.finishStarted = false;
    this.finishTimer = 0;
    this.finishInfo = null;
    this.finishFocus = null;
    this.resultLock = 0;
    this._guardPrev = { player: false, rival: false };

    this.viewEnter = {};
    this.viewEnterT = 1;
    this.idlePos = {};

    // Reused per-frame payloads (avoid allocating in the hot loop).
    this._ctxObj = { player: null, rival: null, aspect: 1, aim: 0, finishFocus: null };
    this._accentState = { active: false, frac: 0, alive: true, guarding: false, rushing: false };
    this._audioState = { active: false, frac: 0, alive: true, rushing: false, guarding: false, pan: 0 };
    this._activeBeys = [null, null];
    this._launchUiState = { power: 0, aim: 0, aimMax: AIM_MAX, autoLeft: AUTO_LAUNCH_TIME, charging: false };

    // adaptive resolution (keeps things smooth on modest GPUs)
    this._frameEma = 16;
    this._qualityCheck = 0;
    this._dprCap = 2;
  }

  /* ================================================================== */
  /* Initialisation                                                      */
  /* ================================================================== */

  async init() {
    const canvas = this.canvas;

    // ---------- UI first so loading progress is visible ----------
    this.ui = new UIController();
    this.ui.setLoading(0.03, 'Calibrating physics…');
    this.ui.onGesture = () => this._onGesture();

    // ---------- renderer ----------
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this._dprCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1b2440');
    this.camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.02, 200);

    // ---------- physics wasm ----------
    await RAPIER.init();
    this.ui.setLoading(0.08, 'Waking the arena…');

    // ---------- load GLBs, face art, fonts ----------
    this.assets = new AssetLoader(this.renderer);
    await this.assets.loadAll((done, total, label) => {
      const frac = 0.1 + 0.62 * clamp01(done / Math.max(1, total));
      this.ui.setLoading(frac, label === 'Ready' ? 'Setting the stage…' : `${label}…`);
    });

    // ---------- audio + input ----------
    this.audio = new AudioEngine();
    try {
      this.muted = window.localStorage.getItem('bma-muted') === '1';
    } catch {
      this.muted = false;
    }
    this.audio.muted = this.muted;
    this.ui.setMuted(this.muted);

    this.input = new Input(canvas);
    this.input.onGesture = () => this._onGesture();

    // ---------- world ----------
    this.ui.setLoading(0.78, 'Painting the Metal Arena…');
    this.env = new Environment(this.renderer, this.scene, [BEYBLADES.pegasus, BEYBLADES.leone]);
    this.stadium = new Stadium(this.renderer);
    this.scene.add(this.stadium.group);

    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.pedestals = new Pedestals(this.renderer, [BEYBLADES.pegasus, BEYBLADES.leone], aniso);
    this.pedestals.group.visible = false;
    this.scene.add(this.pedestals.group);

    this.ui.setLoading(0.9, 'Assembling Storm Pegasus & Rock Leone…');
    this.views = {};
    for (const id of BEYBLADE_LIST) {
      const def = BEYBLADES[id];
      const view = new BeybladeView(def, this.assets.gltfs[id], this.assets.faceTextures[id], {
        isPlayer: id === this.selectedId,
      });
      this.views[id] = view;
      this.scene.add(view.root);
      this.scene.add(view.glow);
      this.idlePos[id] = view.root.position.clone();
    }

    this.effects = new Effects(this.scene, this.renderer);

    this.ui.setLoading(0.96, 'Tuning the launcher…');
    this.physics = new PhysicsWorld(RAPIER);
    this.physics.init();
    this._bindPhysicsCallbacks();

    this.director = new CameraDirector(this.camera);

    // ---------- UI wiring ----------
    this._bindUI();
    window.addEventListener('resize', () => this._resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this._resize(), 120));
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ui.showError('The graphics context was lost. Reload the page to continue.');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'battle' && !this.finishStarted) this.pauseGame();
    });

    this._resize();
    this.ui.setLoading(1, 'Ready');
    this.ui.setMatchup(this.playerDef, this.rivalDef);
    this.enterMenu();

    // expose for QA + debugging (read-only usage in tests)
    window.__game = this;
  }

  _bindUI() {
    const cb = this.ui.callbacks;
    cb.onPick = (id) => {
      if (this.state === 'select') this.selectBey(id);
    };
    cb.start = () => {
      if (this.state === 'menu' && this.menuLock <= 0) this.startFromMenu();
    };
    cb['select-back'] = () => {
      if (this.state === 'select' && this.selectLock <= 0) this.backToMenu();
    };
    cb['confirm-select'] = () => {
      if (this.state === 'select' && this.selectLock <= 0) this.goToLaunch();
    };
    cb.pause = () => this.pauseGame();
    cb.resume = () => this.resumeGame();
    cb.restart = () => {
      if (this.paused) {
        this.paused = false;
        this.audio.setPaused(false);
        this.enterLaunch(true);
      }
    };
    cb.rematch = () => {
      if (this.state === 'result' && this.resultLock <= 0) this.rematch();
    };
    cb['change-bey'] = () => {
      if (this.paused) {
        this.paused = false;
        this.audio.setPaused(false);
      }
      if (['battle', 'finish', 'result', 'select', 'launch'].includes(this.state)) {
        this.enterSelect();
      }
    };
    cb['to-menu'] = () => {
      if (this.paused) {
        this.paused = false;
        this.audio.setPaused(false);
      }
      this.enterMenu();
    };
    cb.mute = () => this.toggleMute();
    cb.reload = () => window.location.reload();
  }

  _bindPhysicsCallbacks() {
    this.physics.callbacks = {
      onImpact: (e) => this._onImpact(e),
      onWall: (e) => this._onWall(e),
      onRush: (bey, dx, dz) => this._onRush(bey, dx, dz),
      onOut: (bey) => this._onBeyOut(bey, 'ko'),
      onSpinOut: (bey) => this._onBeyOut(bey, 'spin'),
    };
  }

  /** A top left the arena: attract rounds simply loop, matches go to slow-mo. */
  _onBeyOut(bey, method) {
    if (this.state === 'menu') {
      this._attractRoundOver(bey);
      return;
    }
    this._triggerFinish(bey, method);
  }

  _resize() {
    if (!this.renderer) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this._dprCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const bufH = this.renderer.domElement.height || h;
    this.effects?.resize(bufH, this.camera.fov);
    this.env?.resize(w, h);
  }

  /* ================================================================== */
  /* Audio + misc helpers                                                */
  /* ================================================================== */

  _onGesture() {
    this.audio.init();
    this.audio.unlock().then(() => {
      this.audio.setMuted(this.muted);
      this.audio.setPaused(this.paused);
      this._ensureAudioVoices();
    });
  }

  _ensureAudioVoices() {
    if (!this.audio || !this.audio.ctx) return;
    this.audio.attachSpinVoice('player');
    this.audio.attachSpinVoice('rival');
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      window.localStorage.setItem('bma-muted', this.muted ? '1' : '0');
    } catch {
      /* private mode */
    }
    this.audio.muted = this.muted;
    this.audio.setMuted(this.muted);
    this.ui.setMuted(this.muted);
    if (!this.muted) {
      this._onGesture();
      this.audio.uiTick();
    }
  }

  _pan(x) {
    return clamp((x / 0.42) * 0.62, -1, 1);
  }

  _ctx() {
    const ctx = this._ctxObj;
    ctx.player = this.playerBey;
    ctx.rival = this.rivalBey;
    ctx.aspect = this.camera.aspect;
    ctx.aim = this.launch?.aim || 0;
    ctx.finishFocus = this.finishFocus;
    return ctx;
  }

  /* ================================================================== */
  /* State transitions                                                   */
  /* ================================================================== */

  _clearRound() {
    this.physics.clear();
    this.playerBey = null;
    this.rivalBey = null;
    this.ai = null;
    this.aiLaunched = false;
    this.aiPlan = null;
    this.finishStarted = false;
    this.finishInfo = null;
    this.finishFocus = null;
    this.finishTimer = 0;
    this.accumulator = 0;
    this.timeScale = 1;
    this.attract.active = false;
    this.attract.resetTimer = 0;
    this.attract.aiPlayer = null;
    this.attract.aiRival = null;
    this.audio.detachSpinVoices?.();
    for (const view of Object.values(this.views)) view.resetAccents();
  }

  _syncIdleFromViews() {
    for (const id of BEYBLADE_LIST) {
      const v = this.views[id];
      if (v) this.idlePos[id].copy(v.root.position);
    }
  }

  enterMenu() {
    this.paused = false;
    this._clearRound();
    this.effects.clear();
    this.pedestals.group.visible = false;
    this._syncIdleFromViews();
    this.state = 'menu';
    this.menuLock = 0.28;
    this.ui.clearAnnounce();
    this.ui.dimHints(false);
    this.ui.setState('menu');
    this.audio.setPaused(false);
    this.director.setMode('menu');
    this._startAttractRound();
    this.env.setTitleMode(true);
  }

  startFromMenu() {
    this.audio.uiConfirm();
    this.enterSelect();
  }

  backToMenu() {
    this.audio.uiBack();
    this.enterMenu();
  }

  enterSelect() {
    this.paused = false;
    this._clearRound();
    this.effects.clear();
    this.pedestals.group.visible = true;
    this._syncIdleFromViews();
    this.state = 'select';
    this.selectLock = 0.24;
    this.ui.clearAnnounce();
    this.ui.setState('select');
    this.ui.setSelected(this.selectedId);
    this.audio.setPaused(false);
    this.director.setMode('select');
    this.env.setTitleMode(false);
  }

  selectBey(id) {
    if (!BEYBLADES[id] || id === this.selectedId) {
      this.audio.uiTick();
      return;
    }
    this.selectedId = id;
    this.playerDef = BEYBLADES[id];
    this.rivalDef = BEYBLADES[otherBey(id)];
    this.views[id].isPlayer = true;
    this.views[otherBey(id)].isPlayer = false;
    this.ui.setSelected(id);
    this.ui.setMatchup(this.playerDef, this.rivalDef);
    this.audio.uiTick();
  }

  goToLaunch() {
    this.audio.uiConfirm();
    this.enterLaunch(false);
  }

  /** Set up the launch/build phase for the current matchup. */
  enterLaunch(fromPause) {
    if (!fromPause) this._syncIdleFromViews();
    else this._syncIdleFromViews();
    this.paused = false;
    this._clearRound();
    this.effects.clear();
    this.pedestals.group.visible = false;
    this.ui.hideResult();
    this.ui.clearAnnounce();
    this.ui.dimHints(false);
    this.audio.setPaused(false);

    // snapshot current display poses so the tops glide into their launch spots
    this.viewEnter = {};
    for (const id of BEYBLADE_LIST) {
      const v = this.views[id];
      this.viewEnter[id] = { pos: v.root.position.clone(), quat: v.root.quaternion.clone() };
    }
    this.viewEnterT = 0;

    // spawn held (gravity-free) beys at the launch spots
    const sP = LAUNCH_SPOTS.player;
    const sR = LAUNCH_SPOTS.rival;
    this.playerBey = this.physics.spawnBey(this.playerDef, { isAI: false, x: sP.x, z: sP.z, yaw: 0.12 });
    this.rivalBey = this.physics.spawnBey(this.rivalDef, { isAI: true, x: sR.x, z: sR.z, yaw: -0.16 });
    this.ai = new AIController(this.physics, this.rivalBey, this.playerBey, Math.random);

    this.state = 'launch';
    this.launch = { charging: false, holdT: 0, power: 0, aim: 0, autoLeft: AUTO_LAUNCH_TIME, tickT: 0 };
    this.launchLock = 0.26;
    this.battleTime = 0;
    this.clashes = 0;
    this.maxImpact = 0;
    this._guardPrev = { player: false, rival: false };
    this.accumulator = 0;
    this.timeScale = 1;

    this.ui.setState('launch');
    this.ui.setMatchup(this.playerDef, this.rivalDef);
    this.ui.setLaunch({ power: 0, aim: 0, aimMax: AIM_MAX, autoLeft: AUTO_LAUNCH_TIME, charging: false });
    this.director.setMode('launch');
    this.env.setTitleMode(false);
    this._ensureAudioVoices();

    // prime the visual blend
    this.viewEnterT = Math.min(1, 0.02);
    this._applyLaunchViewBlend();
  }

  rematch() {
    this.audio.uiConfirm();
    this.enterLaunch(false);
  }

  pauseGame() {
    if (this.state !== 'battle' || this.finishStarted || this.paused) return;
    this.paused = true;
    this.pauseLock = 0.16;
    this.input.clearHeld();
    this.ui.showPause(true);
    this.audio.setPaused(true);
  }

  resumeGame() {
    if (!this.paused) return;
    this.paused = false;
    this.ui.showPause(false);
    this.audio.setPaused(false);
    this.input.clearHeld();
  }

  /* ================================================================== */
  /* Title-screen attract match                                          */
  /* ================================================================== */

  /** Start (or restart) a looping AI-vs-AI bout inside the bowl. */
  _startAttractRound() {
    const A = this.attract;
    this.physics.clear();
    this.playerBey = null;
    this.rivalBey = null;
    this.ai = null;
    this.finishStarted = false;
    this.finishInfo = null;
    this.finishFocus = null;
    this.accumulator = 0;
    this.timeScale = 1;
    A.duration = 0;
    A.resetTimer = 0;
    A.playerLaunched = false;
    A.rivalLaunched = false;
    A.launchPlayer = 0.55 + Math.random() * 0.25;
    A.launchRival = 0.82 + Math.random() * 0.28;

    const sP = LAUNCH_SPOTS.player;
    const sR = LAUNCH_SPOTS.rival;
    this.playerBey = this.physics.spawnBey(this.playerDef, { isAI: true, x: sP.x, z: sP.z, yaw: 0.12 });
    this.rivalBey = this.physics.spawnBey(this.rivalDef, { isAI: true, x: sR.x, z: sR.z, yaw: -0.16 });
    A.aiPlayer = new AIController(this.physics, this.playerBey, this.rivalBey, Math.random);
    A.aiRival = new AIController(this.physics, this.rivalBey, this.playerBey, Math.random);
    A.active = true;

    // Glide both tops from their previous display pose into the launch spots.
    this.viewEnter = {};
    for (const id of BEYBLADE_LIST) {
      const v = this.views[id];
      this.viewEnter[id] = { pos: v.root.position.clone(), quat: v.root.quaternion.clone() };
    }
    this.viewEnterT = 0;
    this.effects.clear();
    this.audio.detachSpinVoices?.();
    for (const view of Object.values(this.views)) view.resetAccents();
    this._ensureAudioVoices();
  }

  _launchAttractBey(bey, def, isPlayer) {
    if (!bey || !bey.alive) return;
    const quality = 0.86 + Math.random() * 0.12;
    const spin = def.physics.maxSpin * (0.84 + 0.16 * quality);
    const speed = 1.9 + 0.65 * quality;
    const foe = isPlayer ? this.rivalBey : this.playerBey;
    let dx = foe ? foe.pos.x - bey.pos.x : 0;
    let dz = foe ? foe.pos.z - bey.pos.z : -1;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const err = (Math.random() - 0.5) * 0.26;
    const c = Math.cos(err);
    const s = Math.sin(err);
    const dirX = dx * c - dz * s;
    const dirZ = dx * s + dz * c;
    this.physics.launchBey(bey, { dirX, dirZ, speed, spin });
    this.audio.launch(quality, isPlayer ? -0.12 : 0.22);
    this.effects.launch({ x: bey.pos.x, y: bey.pos.y, z: bey.pos.z }, dirX, dirZ, def.accent, quality);
    this.director.nudge(0.28 + quality * 0.2);
  }

  /** Step the title-screen bout; loops into a fresh round when it is decided. */
  _updateAttract(raw) {
    const A = this.attract;
    if (!A.active) return;
    const p = this.playerBey;
    const r = this.rivalBey;
    if (!p || !r) return;

    if (A.resetTimer > 0) {
      A.resetTimer -= raw;
      if (A.resetTimer <= 0) {
        this._startAttractRound();
        return;
      }
    } else {
      A.duration += raw;
      if (!A.playerLaunched) {
        A.launchPlayer -= raw;
        if (A.launchPlayer <= 0) {
          A.playerLaunched = true;
          this._launchAttractBey(p, this.playerDef, true);
        }
      }
      if (!A.rivalLaunched) {
        A.launchRival -= raw;
        if (A.launchRival <= 0) {
          A.rivalLaunched = true;
          this._launchAttractBey(r, this.rivalDef, false);
        }
      }
      // Hard cap so a stalemate can never freeze the title loop.
      if (A.duration > 34) this._attractRoundOver(null);
    }

    A.aiPlayer?.update(raw);
    A.aiRival?.update(raw);
    this._stepSim(raw, 1);
  }

  _attractRoundOver(loser) {
    const A = this.attract;
    if (this.state !== 'menu' || !A.active || A.resetTimer > 0) return;
    A.resetTimer = 1.45;
    if (loser) {
      const pos = { x: loser.pos.x, y: loser.pos.y, z: loser.pos.z };
      this.effects.finish(pos, loser.def.accent, loser.out);
      this.audio.finish();
      this.director.registerImpact(3.4, pos);
    }
  }

  /* ================================================================== */
  /* Launch phase                                                        */
  /* ================================================================== */

  _applyLaunchViewBlend() {
    const k = smoothstep(0, 1, clamp01(this.viewEnterT));
    const accent = this._accentState;
    accent.active = false;
    accent.frac = 0;
    accent.alive = true;
    accent.guarding = false;
    accent.rushing = false;
    for (let i = 0; i < 2; i++) {
      const id = i === 0 ? this.playerDef.id : this.rivalDef.id;
      const bey = i === 0 ? this.playerBey : this.rivalBey;
      if (!bey) continue;
      const v = this.views[id];
      const e = this.viewEnter[id];
      if (!e) continue;
      _p.set(bey.pos.x, bey.pos.y, bey.pos.z);
      _q.set(bey.quat.x, bey.quat.y, bey.quat.z, bey.quat.w);
      v.root.position.lerpVectors(e.pos, _p, k);
      v.root.quaternion.slerpQuaternions(e.quat, _q, k);
      v.updateAccents(0, accent, this.elapsed);
      v.placeGlow(0, 0, 0, false);
    }
  }

  _updateLaunch(raw) {
    this.launchLock = Math.max(0, this.launchLock - raw);
    const L = this.launch;

    // ---- aim ----
    let aimDir = 0;
    if (this.input.isDown('KeyA', 'ArrowLeft')) aimDir -= 1;
    if (this.input.isDown('KeyD', 'ArrowRight')) aimDir += 1;
    L.aim = clamp(L.aim + aimDir * AIM_RATE * raw, -AIM_MAX, AIM_MAX);

    // ---- charge / release ----
    if (this.launchLock <= 0) {
      const held = this.input.chargeHeld;
      const released = this.input.consumeChargeRelease();

      if (held && !L.charging) {
        L.charging = true;
        L.holdT = 0;
        L.power = 0;
        L.tickT = 0;
        this.audio.chargeTick(0.05);
      }

      if (L.charging) {
        L.holdT += raw;
        L.power = 0.5 - 0.5 * Math.cos((L.holdT * Math.PI * 2) / CHARGE_PERIOD);
        L.tickT += raw;
        if (L.tickT >= 0.1) {
          L.tickT = 0;
          this.audio.chargeTick(L.power);
        }
        if (released || !held) {
          this._doLaunch(0.3 + 0.7 * L.power, L.aim, false);
          return;
        }
      } else if (released) {
        // ultra-quick tap: still launch, at reduced power
        this._doLaunch(0.52, L.aim, false);
        return;
      }

      L.autoLeft -= raw;
      if (L.autoLeft <= 0) {
        this._doLaunch(0.72, L.aim, true);
        return;
      }
    }

    const uiState = this._launchUiState;
    uiState.power = L.charging ? L.power : 0;
    uiState.aim = L.aim;
    uiState.aimMax = AIM_MAX;
    uiState.autoLeft = L.autoLeft;
    uiState.charging = L.charging;
    this.ui.setLaunch(uiState);

    // ---- visual blend from pedestals to the launch spots ----
    this.viewEnterT = Math.min(1, this.viewEnterT + raw / 0.34);
    this._applyLaunchViewBlend();
  }

  _doLaunch(power, aim, auto) {
    if (this.state !== 'launch' || !this.playerBey || !this.rivalBey) return;
    const p = this.playerBey;
    const r = this.rivalBey;
    const quality = clamp(power, 0.25, 1);
    const pPhys = this.playerDef.physics;
    const rPhys = this.rivalDef.physics;

    // finish the visual glide so the first battle frame is continuous
    this.viewEnterT = 1;
    this._applyLaunchViewBlend();

    // ---- player launch (real velocity + spin into Rapier) ----
    const dirX = Math.sin(aim);
    const dirZ = -Math.cos(aim);
    const spin = pPhys.maxSpin * (0.62 + 0.38 * quality);
    const speed = 1.3 + 1.15 * quality;
    this.physics.launchBey(p, { dirX, dirZ, speed, spin });
    this.lastLaunch = { power: quality, aim, auto };

    // ---- plan the rival's launch 0.55–0.9 s later ----
    const aiQuality = 0.84 + Math.random() * 0.13;
    const aiSpin = rPhys.maxSpin * (0.62 + 0.38 * aiQuality);
    const aiSpeed = 1.3 + 1.15 * aiQuality + 0.05;
    let tx = p.pos.x + p.vel.x * 0.2;
    let tz = p.pos.z + p.vel.z * 0.2;
    let ddx = tx - r.pos.x;
    let ddz = tz - r.pos.z;
    const dl = Math.hypot(ddx, ddz) || 1;
    ddx /= dl;
    ddz /= dl;
    const err = (Math.random() - 0.5) * 0.17 + aim * 0.1;
    const c = Math.cos(err);
    const s = Math.sin(err);
    this.aiPlan = {
      dirX: ddx * c - ddz * s,
      dirZ: ddx * s + ddz * c,
      speed: aiSpeed,
      spin: aiSpin,
      power: aiQuality,
    };
    this.aiLaunchDelay = 0.55 + Math.random() * 0.35;
    this.aiLaunchTimer = this.aiLaunchDelay;
    this.aiLaunched = false;

    // ---- enter battle ----
    this.finishStarted = false;
    this.finishInfo = null;
    this.finishFocus = null;
    this.finishTimer = 0;
    this.battleTime = 0;
    this.clashes = 0;
    this.maxImpact = 0;
    this.accumulator = 0;
    this.timeScale = 1;
    this.paused = false;
    this._guardPrev = { player: false, rival: false };
    this.state = 'battle';

    this.ui.setState('battle');
    this.ui.dimHints(false);
    this.ui.updateBattle(p, r, 0, 0);
    this.ui.announce(
      'LET IT RIP!',
      auto ? 'Auto-launch' : `Launch power ${Math.round(quality * 100)}%`,
      1250,
    );

    // ---- event feedback ----
    this._ensureAudioVoices();
    this.audio.launch(quality, -0.12);
    this.effects.launch({ x: p.pos.x, y: p.pos.y, z: p.pos.z }, dirX, dirZ, this.playerDef.accent, quality);
    this.director.nudge(0.45 + quality * 0.55);
    this.director.setMode('battle');
  }

  _launchAI() {
    if (this.aiLaunched || !this.rivalBey || !this.aiPlan) return;
    if (this.state !== 'battle' || !this.rivalBey.alive) return;
    this.aiLaunched = true;
    const r = this.rivalBey;
    const plan = this.aiPlan;
    this.physics.launchBey(r, { dirX: plan.dirX, dirZ: plan.dirZ, speed: plan.speed, spin: plan.spin });
    this.audio.launch(plan.power, 0.22);
    this.effects.launch({ x: r.pos.x, y: r.pos.y, z: r.pos.z }, plan.dirX, plan.dirZ, this.rivalDef.accent, plan.power);
    this.director.nudge(0.3 + plan.power * 0.25);
  }

  /* ================================================================== */
  /* Battle + finish + result                                            */
  /* ================================================================== */

  _playerRush(mx, mz) {
    if (!this.playerBey || !this.playerBey.alive) return;
    this.physics.requestRush(this.playerBey, mx, mz);
  }

  _updateBattle(raw) {
    const p = this.playerBey;
    const r = this.rivalBey;
    if (!p || !r) return;

    // rival launch delay
    if (!this.aiLaunched) {
      this.aiLaunchTimer -= raw;
      if (this.aiLaunchTimer <= 0) this._launchAI();
    }

    // human control
    if (p.launched) {
      const mv = this.input.moveVector();
      const mx = clamp(mv.x, -1, 1);
      const mz = clamp(mv.z, -1, 1);
      const guard = this.input.guardHeld();
      this.physics.setControl(p, mx, mz, guard);
      if (this.input.consumeRush()) this._playerRush(mx, mz);
    } else {
      this.physics.setControl(p, 0, 0, false);
    }

    // rival control (same API as the player)
    if (this.aiLaunched && this.ai) {
      this.ai.update(raw);
    } else {
      this.physics.setControl(r, 0, 0, false);
    }

    this.battleTime += raw;
    this._stepSim(raw, 1);

    if (this.state === 'battle') {
      this.ui.updateBattle(p, r, this.battleTime, this.clashes);
    }
  }

  _updateFinish(raw) {
    this.finishTimer += raw;
    const p = this.playerBey;
    const r = this.rivalBey;
    if (p) this.physics.setControl(p, 0, 0, false);
    if (r) this.physics.setControl(r, 0, 0, false);

    // slow-motion finish; the first ~1.4 s is a heavier slow-mo, then eases
    const targetScale = this.finishTimer < 1.45 ? 0.22 : 0.34;
    this._stepSim(raw, targetScale);

    if (this.state === 'finish' && this.finishTimer >= FINISH_TIME) {
      this._showResult();
    }
  }

  _updateResult(raw) {
    this.resultLock = Math.max(0, this.resultLock - raw);
    const p = this.playerBey;
    const r = this.rivalBey;
    if (p) this.physics.setControl(p, 0, 0, false);
    if (r) this.physics.setControl(r, 0, 0, false);

    if (this.resultLock <= 0) {
      if (this.input.wasPressed(...ENTER_KEYS, 'Space')) {
        this.rematch();
        return;
      }
      if (this.input.wasPressed('KeyC')) {
        this.enterSelect();
        return;
      }
      if (this.input.wasPressed('Escape', 'KeyQ')) {
        this.enterMenu();
        return;
      }
    }
    this._stepSim(raw, 0.28);
  }

  /**
   * Fixed-timestep Rapier stepping with slow-motion scaling.
   * @param {number} raw real frame delta
   * @param {number} targetScale target simulation speed multiplier
   */
  _stepSim(raw, targetScale) {
    if (!this.physics) return;
    this.timeScale += (targetScale - this.timeScale) * damp(9, raw);
    this.accumulator += raw * this.timeScale;
    let steps = 0;
    const maxSteps = 48;
    while (this.accumulator >= PHYSICS_DT && steps < maxSteps) {
      const before = this.state;
      this.physics.step(PHYSICS_DT);
      this.accumulator -= PHYSICS_DT;
      steps++;
      if (before === 'battle' && this.state === 'finish') {
        // freeze right on the deciding frame, then resume in slow motion
        this.accumulator = 0;
        break;
      }
    }
    if (steps >= maxSteps) this.accumulator = 0;
  }

  _triggerFinish(loser, method) {
    if (this.finishStarted) return;
    if (!this.playerBey || !this.rivalBey) return;
    if (loser !== this.playerBey && loser !== this.rivalBey) return;
    this.finishStarted = true;
    const winner = loser === this.playerBey ? this.rivalBey : this.playerBey;
    const loserId = loser === this.playerBey ? 'player' : 'rival';
    const winnerId = loserId === 'player' ? 'rival' : 'player';
    this.finishInfo = { loser, winner, loserId, winnerId, method };
    this.finishTimer = 0;

    // camera focus: for a ring-out, look at the lip it crossed, not at the
    // falling top beyond the stadium; for a spin-out, at the toppling top
    let fx = loser.pos.x;
    let fy = loser.pos.y;
    let fz = loser.pos.z;
    if (method === 'ko') {
      const rad = Math.hypot(fx, fz) || 1;
      const rr = Math.min(rad, 0.402);
      fx = (fx / rad) * rr;
      fz = (fz / rad) * rr;
      fy = bowlHeight(Math.hypot(fx, fz)) + 0.032;
    } else {
      fy = Math.max(bowlHeight(Math.hypot(fx, fz)) + 0.02, Math.min(fy, 0.09));
    }
    this.finishFocus = { x: fx, y: fy, z: fz };

    this.state = 'finish';
    this.timeScale = Math.max(this.timeScale, 0.5);
    this.ui.setState('finish');
    this.ui.dimHints(true);
    this.ui.flashPlate(loserId);

    this.audio.finish();
    this.effects.finish(this.finishFocus, loser.def.accent, method === 'ko');
    this.director.setMode('closeup', { focusId: loserId });
    this.director.registerImpact(4.6, this.finishFocus);

    const title = method === 'ko' ? 'RING OUT!' : 'SPIN OUT!';
    this.ui.announce(title, `${winner.def.fullName} takes the round`, 1650);
    this.input.clearHeld();
  }

  _showResult() {
    const info = this.finishInfo;
    if (!info) return;
    const victory = info.winner === this.playerBey;
    const methodLabel = info.method === 'ko' ? 'Ring-Out Finish' : 'Spin-Out Finish';
    const spinLeft = Math.round(clamp01(Math.abs(info.winner.spin) / info.winner.maxSpin) * 100);

    this.state = 'result';
    this.resultLock = 0.62;
    this.ui.clearAnnounce();
    this.ui.setState('result');
    this.ui.showResult({
      victory,
      kicker: victory ? 'Victory · Match Complete' : 'Defeat · Match Complete',
      title: victory ? 'VICTORY' : 'DEFEAT',
      method: methodLabel,
      winner: info.winner.def.fullName,
      winnerRole: victory ? 'Your Blade' : "Rival's Blade",
      stats: [
        { value: formatTime(this.battleTime), label: 'Match Time' },
        { value: String(this.clashes), label: 'Clashes' },
        { value: this.maxImpact.toFixed(1), label: 'Heaviest Hit' },
        { value: `${spinLeft}%`, label: 'Winner Spin' },
      ],
    });

    this.director.setMode(victory ? 'victory' : 'defeat', { focusId: info.winnerId });
    if (victory) this.audio.victory();
    else this.audio.defeat();
    this.effects.startCelebration(info.winner.pos, info.winner.def.accent, victory);
  }

  /* ================================================================== */
  /* Simulation callbacks (all driven by real Rapier events)             */
  /* ================================================================== */

  _onImpact(e) {
    const pan = this._pan(e.position.x);
    if (this.state === 'battle' && !this.finishStarted) {
      this.clashes++;
      this.maxImpact = Math.max(this.maxImpact, e.impact);
      this.ui.flashPlate('player');
      this.ui.flashPlate('rival');
    }
    this.audio.impact(e.impact, { pan, major: e.major });
    this.effects.impact(
      e.position,
      e.normal,
      e.impact,
      e.major,
      e.a.def.accent,
      e.b.def.accent,
    );
    if ((this.state === 'battle' && !this.finishStarted) || this.state === 'menu') {
      this.director.registerImpact(e.impact, e.position);
    }
  }

  _onWall(e) {
    const pan = this._pan(e.position.x);
    this.audio.wall(e.strength, pan);
    this.effects.wall(e.position, e.bey.def.accent, e.strength);
    if ((this.state === 'battle' && !this.finishStarted) || this.state === 'menu') {
      this.director.nudge(e.strength * 0.55);
    }
  }

  _onRush(bey, dx, dz) {
    const pan = this._pan(bey.pos.x);
    this.audio.rush(pan);
    this.effects.rush({ x: bey.pos.x, y: bey.pos.y, z: bey.pos.z }, bey.def.accent, dx, dz);
    if (this.state === 'battle' || this.state === 'menu') this.director.nudge(0.34);
  }

  /* ================================================================== */
  /* Per-frame visual updates                                            */
  /* ================================================================== */

  _updateIdle(raw, mode) {
    const accent = this._accentState;
    accent.active = false;
    accent.frac = 0;
    accent.alive = true;
    accent.guarding = false;
    accent.rushing = false;
    for (const id of BEYBLADE_LIST) {
      const view = this.views[id];
      const isPlayerChoice = id === this.playerDef.id;
      view.isPlayer = isPlayerChoice;

      let tx, ty, tz, rate, bob;
      if (mode === 'menu') {
        const spot = MENU_SPOTS[id];
        tx = spot.x;
        tz = spot.z;
        ty = bowlHeight(Math.hypot(tx, tz)) + 0.0012;
        rate = spot.rate;
        bob = 0.0011;
      } else {
        const spot = this.pedestals.spots[id];
        tx = spot.x;
        tz = spot.z;
        ty = spot.y + 0.0012;
        rate = 1.1;
        bob = 0.0022;
      }

      const dp = this.idlePos[id];
      _v.set(tx, ty, tz);
      dp.lerp(_v, damp(mode === 'menu' ? 2.5 : 2.9, raw));

      view.setIdle(raw, dp.x, dp.y, dp.z, rate, this.elapsed, bob);
      view.updateAccents(raw, accent, this.elapsed);
      view.placeGlow(0, 0, 0, false);
    }
    if (mode === 'select') this.pedestals.update(this.selectedId, this.elapsed);
  }

  _syncActiveViews(raw, blend = false) {
    const simDt = raw * this.timeScale;
    const showHudGuard = this.state === 'battle' && !this.finishStarted;
    const audioActive =
      !this.paused &&
      (this.state === 'battle' || this.state === 'finish' || this.state === 'menu');
    const k = smoothstep(0, 1, clamp01(this.viewEnterT));
    const accent = this._accentState;
    const audio = this._audioState;
    // Slow-mo advances only 1-2 physics steps per frame (sometimes 0 on high
    // refresh screens), so blend between steps to keep the motion even.
    const alpha = clamp01(this.accumulator / PHYSICS_DT);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 'player' : 'rival';
      const id = i === 0 ? this.playerDef.id : this.rivalDef.id;
      const bey = i === 0 ? this.playerBey : this.rivalBey;
      if (!bey) continue;
      const view = this.views[id];
      const entry = blend ? this.viewEnter[id] : null;
      view.setPhysicsPose(bey, alpha);
      if (entry) {
        _p.copy(view.root.position);
        _q.copy(view.root.quaternion);
        view.root.position.lerpVectors(entry.pos, _p, k);
        view.root.quaternion.slerpQuaternions(entry.quat, _q, k);
      }
      const frac = clamp01(Math.abs(bey.spin) / bey.maxSpin);
      accent.active = bey.launched;
      accent.frac = frac;
      accent.alive = bey.alive;
      accent.guarding = bey.guarding && bey.alive && bey.launched;
      accent.rushing = bey.rushTimer > 0;
      view.updateAccents(simDt, accent, this.elapsed);
      const gy = bowlHeight(Math.hypot(bey.pos.x, bey.pos.z)) + 0.003;
      view.placeGlow(bey.pos.x, gy, bey.pos.z, bey.launched && bey.alive);

      if (showHudGuard) {
        const pan = this._pan(bey.pos.x);
        if (bey.guarding && bey.alive && bey.launched && !this._guardPrev[side]) {
          this.effects.guardPulse({ x: bey.pos.x, y: bey.pos.y, z: bey.pos.z }, bey.def.accent);
          this.audio.guard(pan, true);
        }
        this._guardPrev[side] = bey.guarding;
      }

      audio.active = audioActive && bey.launched;
      audio.frac = frac;
      audio.alive = bey.alive;
      audio.rushing = bey.rushTimer > 0;
      audio.guarding = bey.guarding;
      audio.pan = this._pan(bey.pos.x);
      this.audio.updateSpin(side, audio);
    }

    this._activeBeys[0] = this.playerBey;
    this._activeBeys[1] = this.rivalBey;
    this.effects.update(simDt, this.elapsed, this._activeBeys);
  }

  _silenceViews() {
    for (const v of Object.values(this.views)) v.placeGlow(0, 0, 0, false);
  }

  /* ================================================================== */
  /* Main loop                                                           */
  /* ================================================================== */

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now() / 1000;
    this._frame = this._frame.bind(this);
    this.raf = requestAnimationFrame(this._frame);
  }

  _frame(nowMs) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this._frame);
    const now = nowMs / 1000;
    let raw = now - this.lastFrame;
    this.lastFrame = now;
    if (!(raw > 0)) raw = 1 / 60;
    if (raw > 0.05) raw = 0.05;
    this.elapsed += raw;

    // adaptive resolution: if the GPU is struggling, step DPR down once
    const ms = raw * 1000;
    this._frameEma += (ms - this._frameEma) * 0.04;
    this._qualityCheck += raw;
    if (this._qualityCheck > 2.2) {
      this._qualityCheck = 0;
      const dpr = window.devicePixelRatio || 1;
      if (this._frameEma > 27 && this._dprCap > 1.25) {
        this._dprCap = Math.max(1.25, this._dprCap - 0.5);
        this._resize();
      } else if (this._frameEma > 34 && dpr > 1 && this._dprCap > 1) {
        this._dprCap = 1;
        this._resize();
      }
    }

    this._update(raw);
    this.input.endFrame();
    this.renderer.render(this.scene, this.camera);
  }

  _handlePausedInput() {
    if (this.input.wasPressed('Escape', 'KeyP')) {
      this.resumeGame();
      return;
    }
    if (this.input.wasPressed('KeyR')) {
      this.paused = false;
      this.audio.setPaused(false);
      this.enterLaunch(true);
      return;
    }
    if (this.input.wasPressed('KeyC')) {
      this.paused = false;
      this.audio.setPaused(false);
      this.enterSelect();
      return;
    }
    if (this.input.wasPressed('KeyQ')) {
      this.paused = false;
      this.audio.setPaused(false);
      this.enterMenu();
    }
  }

  _update(raw) {
    if (this.state === 'loading' || !this.director) return;

    // global mute toggle
    if (this.input.wasPressed('KeyM')) {
      this._onGesture();
      this.toggleMute();
    }

    this._ensureAudioVoices();

    // pause toggle during live battle
    if (
      this.state === 'battle' &&
      !this.finishStarted &&
      !this.paused &&
      this.input.wasPressed('Escape', 'KeyP')
    ) {
      this.pauseGame();
    }

    if (this.paused) {
      this.pauseLock = Math.max(0, this.pauseLock - raw);
      if (this.pauseLock <= 0) this._handlePausedInput();
      // hold the simulation, let the backdrop breathe very slightly
      this.env.update(raw, this.elapsed);
      this.director.update(raw * 0.2, this._ctx());
      return;
    }

    switch (this.state) {
      case 'menu': {
        this.menuLock = Math.max(0, this.menuLock - raw);
        if (this.menuLock <= 0 && this.input.wasPressed(...ENTER_KEYS, 'Space')) {
          this.startFromMenu();
          break;
        }
        this._updateAttract(raw);
        if (this.state === 'menu' && this.playerBey && this.rivalBey) {
          let blend = false;
          if (this.viewEnterT < 1) {
            this.viewEnterT = Math.min(1, this.viewEnterT + raw / 0.34);
            blend = true;
          }
          this._syncActiveViews(raw, blend);
        }
        this.director.update(raw, this._ctx());
        break;
      }

      case 'select': {
        this.selectLock = Math.max(0, this.selectLock - raw);
        if (this.selectLock <= 0) {
          let pick = null;
          if (this.input.wasPressed('KeyA', 'ArrowLeft')) pick = this.selectedId === 'pegasus' ? 'leone' : 'pegasus';
          if (this.input.wasPressed('KeyD', 'ArrowRight')) pick = this.selectedId === 'pegasus' ? 'leone' : 'pegasus';
          if (pick) this.selectBey(pick);
          if (this.input.wasPressed(...ENTER_KEYS, 'Space')) {
            this.goToLaunch();
            break;
          }
          if (this.input.wasPressed('Escape', 'Backspace')) {
            this.backToMenu();
            break;
          }
        }
        this._updateIdle(raw, 'select');
        this.director.update(raw, this._ctx());
        break;
      }

      case 'launch': {
        this._updateLaunch(raw);
        // _updateLaunch may have transitioned to battle on this very frame;
        // sync the views and camera right away so nothing lags the simulation
        if (this.state === 'battle') this._syncActiveViews(raw);
        this.director.update(raw, this._ctx());
        break;
      }

      case 'battle': {
        this._updateBattle(raw);
        if (this.playerBey && this.rivalBey && (this.state === 'battle' || this.state === 'finish')) {
          this._syncActiveViews(raw);
        }
        this.director.update(raw, this._ctx());
        break;
      }

      case 'finish': {
        this._updateFinish(raw);
        if (this.playerBey && this.rivalBey) this._syncActiveViews(raw);
        this.director.update(raw, this._ctx());
        break;
      }

      case 'result': {
        this._updateResult(raw);
        if (this.state === 'result' && this.playerBey && this.rivalBey) {
          this._syncActiveViews(raw);
          this.ui.updateBattle(this.playerBey, this.rivalBey, this.battleTime, this.clashes);
          this.director.update(raw, this._ctx());
        }
        break;
      }

      default:
        break;
    }

    this.env.update(raw, this.elapsed);
  }
}
