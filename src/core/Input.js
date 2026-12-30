/**
 * Unified input: keyboard, mouse (charge & release on the canvas), and optional
 * touch controls (virtual stick + Rush / Guard / Launch buttons).
 *
 * `pressed` codes and one-shot pointer/touch releases live for exactly one frame;
 * the game loop calls `endFrame()` after reading them.
 */
const PREVENT_DEFAULT = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
]);

// Keypad arrows and legacy key names behave like the real arrow keys.
const KEY_ALIAS = {
  Numpad8: 'ArrowUp',
  Numpad2: 'ArrowDown',
  Numpad4: 'ArrowLeft',
  Numpad6: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
};

const normalizeCode = (e) => {
  const code = e.code || '';
  if (KEY_ALIAS[code]) return KEY_ALIAS[code];
  if (code) return code;
  return KEY_ALIAS[e.key] || e.key || '';
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.onGesture = null;

    this.pointer = { down: false, released: false, pressTime: 0 };
    this._move = { x: 0, z: 0 };
    this.touch = {
      x: 0,
      z: 0,
      guard: false,
      launchHeld: false,
      launchReleased: false,
      rush: false,
    };
    this.touchActive = false;

    this._bindKeyboard();
    this._bindPointer();
    this._bindTouch();
  }

  _gesture() {
    this.onGesture?.();
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      const code = normalizeCode(e);
      if (PREVENT_DEFAULT.has(code)) e.preventDefault();
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!code) return;
      this._gesture();
      if (!e.repeat) {
        this.pressed.add(code);
        this.keys.add(code);
      }
    });
    window.addEventListener('keyup', (e) => {
      const code = normalizeCode(e);
      if (this.keys.has(code)) this.released.add(code);
      this.keys.delete(code);
    });
    window.addEventListener('blur', () => this.clearHeld());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearHeld();
    });
  }

  _bindPointer() {
    this.canvas.addEventListener('pointerdown', (e) => {
      this._gesture();
      if (e.button !== 0) return;
      this.pointer.down = true;
      this.pointer.released = false;
      this.pointer.pressTime = performance.now();
    });
    const release = () => {
      if (!this.pointer.down) return;
      this.pointer.down = false;
      this.pointer.released = true;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
  }

  _bindTouch() {
    const stick = document.getElementById('touch-stick');
    const knob = document.getElementById('touch-knob');
    const rushBtn = document.getElementById('touch-rush');
    const guardBtn = document.getElementById('touch-guard');
    const launchBtn = document.getElementById('touch-launch');
    if (!stick || !knob || !rushBtn || !guardBtn || !launchBtn) return;

    const MAX = 44;
    let stickId = null;
    const updateStick = (e) => {
      const r = stick.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > MAX) {
        dx = (dx / len) * MAX;
        dy = (dy / len) * MAX;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.touch.x = dx / MAX;
      this.touch.z = dy / MAX;
    };
    stick.addEventListener('pointerdown', (e) => {
      this._gesture();
      stickId = e.pointerId;
      try {
        stick.setPointerCapture(stickId);
      } catch {}
      this.touchActive = true;
      updateStick(e);
      e.preventDefault();
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      updateStick(e);
      e.preventDefault();
    });
    const endStick = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      this.touch.x = 0;
      this.touch.z = 0;
      knob.style.transform = 'translate(0px, 0px)';
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    rushBtn.addEventListener('pointerdown', (e) => {
      this._gesture();
      this.touch.rush = true;
      rushBtn.classList.add('is-down');
      e.preventDefault();
    });
    const endRush = () => rushBtn.classList.remove('is-down');
    rushBtn.addEventListener('pointerup', endRush);
    rushBtn.addEventListener('pointercancel', endRush);

    guardBtn.addEventListener('pointerdown', (e) => {
      this._gesture();
      this.touch.guard = true;
      guardBtn.classList.add('is-down');
      try {
        guardBtn.setPointerCapture(e.pointerId);
      } catch {}
      e.preventDefault();
    });
    const endGuard = () => {
      this.touch.guard = false;
      guardBtn.classList.remove('is-down');
    };
    guardBtn.addEventListener('pointerup', endGuard);
    guardBtn.addEventListener('pointercancel', endGuard);

    launchBtn.addEventListener('pointerdown', (e) => {
      this._gesture();
      this.touch.launchHeld = true;
      this.touch.launchReleased = false;
      launchBtn.textContent = 'Release to rip!';
      try {
        launchBtn.setPointerCapture(e.pointerId);
      } catch {}
      e.preventDefault();
    });
    const endLaunch = () => {
      if (!this.touch.launchHeld) return;
      this.touch.launchHeld = false;
      this.touch.launchReleased = true;
      launchBtn.textContent = 'Hold to charge · release to rip';
    };
    launchBtn.addEventListener('pointerup', endLaunch);
    launchBtn.addEventListener('pointercancel', endLaunch);
  }

  /** Clear held state (focus loss, pause, state transitions) without queuing presses. */
  clearHeld() {
    this.keys.clear();
    this.touch.x = 0;
    this.touch.z = 0;
    this.touch.guard = false;
    this.touch.launchHeld = false;
    this.pointer.down = false;
    const knob = document.getElementById('touch-knob');
    if (knob) knob.style.transform = 'translate(0px, 0px)';
  }

  /** Forget one-shot presses/releases — call at the end of every frame. */
  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.pointer.released = false;
    this.touch.launchReleased = false;
    this.touch.rush = false;
  }

  isDown(a, b, c, d) {
    if (this.keys.has(a)) return true;
    if (b !== undefined && this.keys.has(b)) return true;
    if (c !== undefined && this.keys.has(c)) return true;
    if (d !== undefined && this.keys.has(d)) return true;
    return false;
  }

  wasPressed(a, b, c, d) {
    if (this.pressed.has(a)) return true;
    if (b !== undefined && this.pressed.has(b)) return true;
    if (c !== undefined && this.pressed.has(c)) return true;
    if (d !== undefined && this.pressed.has(d)) return true;
    return false;
  }

  /** True while the launch should be charging (Space, mouse hold, touch hold). */
  get chargeHeld() {
    return this.keys.has('Space') || this.pointer.down || this.touch.launchHeld;
  }

  /** True on the frame the charge input is released. */
  consumeChargeRelease() {
    const r = this.pointer.released || this.touch.launchReleased || this.released.has('Space');
    this.pointer.released = false;
    this.touch.launchReleased = false;
    return r;
  }

  /** Movement axis: WASD / arrows + virtual stick. Returns un-normalised vector. */
  moveVector() {
    const out = this._move;
    let x = 0;
    let z = 0;
    if (this.isDown('KeyA', 'ArrowLeft')) x -= 1;
    if (this.isDown('KeyD', 'ArrowRight')) x += 1;
    if (this.isDown('KeyW', 'ArrowUp')) z -= 1;
    if (this.isDown('KeyS', 'ArrowDown')) z += 1;
    x += this.touch.x;
    z += this.touch.z;
    out.x = x;
    out.z = z;
    return out;
  }

  guardHeld() {
    return this.isDown('ShiftLeft', 'ShiftRight') || this.touch.guard;
  }

  /** True on the frame a Rush was requested (Space or touch button). */
  consumeRush() {
    const r = this.pressed.has('Space') || this.touch.rush;
    this.touch.rush = false;
    return r;
  }
}
