/**
 * UIController — owns every DOM overlay: screen visibility, generated Beyblade
 * cards, launch meter, battle HUD, announcement banner, pause/result modals,
 * mute state and touch-mode detection. It never touches the 3D scene; Game
 * calls these methods in response to state changes and simulation data.
 */
import { BEYBLADES, BEYBLADE_LIST } from '../data/beyblades.js';
import { clamp, clamp01, formatTime } from '../core/utils.js';

const STAT_ROWS = [
  ['attack', 'Attack'],
  ['defense', 'Defense'],
  ['stamina', 'Stamina'],
  ['weight', 'Weight'],
];
const STAT_MAX = { attack: 5, defense: 5, stamina: 5, weight: 5 };

const SCREEN_FOR_STATE = {
  loading: 'loading',
  menu: 'menu',
  select: 'select',
  launch: 'launch',
  battle: 'battle',
  finish: 'battle',
  result: 'battle',
};

function fmtStat(v) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export class UIController {
  constructor() {
    this.state = 'loading';
    this.selectedId = BEYBLADE_LIST[0];
    this.callbacks = {};
    this.onGesture = null;
    this._announceTimer = 0;
    this._lastAuto = -1;
    this._lastAim = null;
    this._lastPower = null;
    this._hudCache = {};
    this._lastHudTime = -1;
    this._cards = {};

    this._cache();
    this._buildCards();
    this._bind();
    this._detectTouch();
  }

  _cache() {
    const ids = [
      'app', 'ui', 'screen-loading', 'screen-menu', 'screen-select', 'screen-launch', 'screen-battle',
      'load-fill', 'load-status', 'bey-cards', 'btn-start', 'btn-confirm',
      'launch-matchup', 'launch-fill', 'launch-power', 'launch-aim-needle', 'launch-aim', 'launch-auto',
      'hud-player', 'hud-rival', 'hud-p-tag', 'hud-p-name', 'hud-p-pct', 'hud-p-spin', 'hud-p-stamina', 'hud-p-rush', 'hud-p-guard',
      'hud-r-tag', 'hud-r-name', 'hud-r-pct', 'hud-r-spin', 'hud-r-stamina', 'hud-r-rush', 'hud-r-guard',
      'hud-timer', 'hud-clash', 'hud-hint',
      'modal-pause', 'modal-result', 'result-kicker', 'result-title', 'result-method', 'result-winner', 'result-stats',
      'announce', 'error-panel', 'error-text', 'touch-ui',
    ];
    this.el = {};
    for (const id of ids) this.el[id] = document.getElementById(id);
    this.el.resultPanel = this.el['modal-result']?.querySelector('.result-panel') || null;
    this.el.hudScreen = this.el['screen-battle'];
    this.el.screens = {
      loading: this.el['screen-loading'],
      menu: this.el['screen-menu'],
      select: this.el['screen-select'],
      launch: this.el['screen-launch'],
      battle: this.el['screen-battle'],
    };
  }

  /* ------------------------------------------------------------------ */
  /* Beyblade cards                                                      */
  /* ------------------------------------------------------------------ */

  _buildCards() {
    const host = this.el['bey-cards'];
    if (!host) return;
    host.innerHTML = '';
    for (const id of BEYBLADE_LIST) {
      const def = BEYBLADES[id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bey-card';
      card.dataset.bey = id;
      card.dataset.action = 'pick-bey';
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', `Choose ${def.fullName}, ${def.type} type`);

      const stats = STAT_ROWS.map(([key, label]) => {
        const v = def.stats[key] ?? 0;
        const pct = clamp01(v / (STAT_MAX[key] || 5)) * 100;
        return `<div class="stat"><span>${label}</span><div class="stat-bar"><i style="--v:${pct.toFixed(0)}%"></i></div><b>${fmtStat(v)}</b></div>`;
      }).join('');

      const traits = def.traits.map(([title, text]) => `<li><span><b>${title}.</b> ${text}</span></li>`).join('');
      const wheelName = def.parts?.[2]?.[1]?.split(' — ')[0] || '';
      const partsLine = [wheelName ? `${wheelName} Wheel` : '', def.parts?.[3]?.[1]?.split(' — ')[0], def.parts?.[4]?.[1]?.split(' — ')[0]]
        .filter(Boolean)
        .join(' · ');

      card.innerHTML = `
        <div class="card-top">
          <span class="type-badge">${def.type} Type</span>
          <span class="card-code">${def.modelCode}</span>
        </div>
        <h3 class="card-name">${def.name}</h3>
        <p class="card-tagline">${def.tagline}</p>
        <p class="card-desc">${def.description}</p>
        <div class="stat-list">${stats}</div>
        <ul class="card-traits">${traits}</ul>
        <div class="card-parts">${partsLine}</div>
        <div class="card-pick">
          <span class="pick-state"><span class="pick-dot"></span><span class="pick-label">Pick this blade</span></span>
          <span class="pick-rival">${def.element} · ${def.type}</span>
        </div>
      `;
      host.appendChild(card);
      this._cards[id] = card;
    }
    this.setSelected(this.selectedId);
  }

  setSelected(id) {
    if (!BEYBLADES[id]) return;
    this.selectedId = id;
    for (const key of Object.keys(this._cards)) {
      const card = this._cards[key];
      const active = key === id;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
      const label = card.querySelector('.pick-label');
      if (label) label.textContent = active ? 'Selected — Your Blade' : 'Pick this blade';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Event wiring                                                        */
  /* ------------------------------------------------------------------ */

  _bind() {
    this.el.ui?.addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      this.onGesture?.();
      if (action === 'pick-bey') {
        this.callbacks.onPick?.(target.dataset.bey);
        return;
      }
      this.callbacks[action]?.();
    });

    // stop canvas launch pointer from firing when interacting with modals/buttons
    for (const modal of [this.el['modal-pause'], this.el['modal-result']]) {
      modal?.addEventListener('pointerdown', (e) => e.stopPropagation());
    }

    // a tap on the big touch-launch pill shouldn't also trigger the canvas pointer
    document.getElementById('touch-launch')?.addEventListener('pointerdown', (e) => {
      this.onGesture?.();
      e.stopPropagation();
    });

    const mq = window.matchMedia?.('(hover: none), (pointer: coarse)');
    if (mq?.addEventListener) mq.addEventListener('change', () => this._detectTouch());
  }

  _detectTouch() {
    const fine = window.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
    const touchPoints = (navigator.maxTouchPoints || 0) > 0;
    // Prefer the pointer media query; maxTouchPoints is a fallback for hybrids
    const isTouch = coarse || (touchPoints && !fine);
    document.body.classList.toggle('is-touch', !!isTouch);
    this.isTouch = !!isTouch;
  }

  /* ------------------------------------------------------------------ */
  /* Loading / screens                                                    */
  /* ------------------------------------------------------------------ */

  setLoading(frac, label) {
    const pct = Math.round(clamp01(frac) * 100);
    if (this.el['load-fill']) this.el['load-fill'].style.width = `${pct}%`;
    if (this.el['load-status'] && label) this.el['load-status'].textContent = label;
  }

  setState(state) {
    this.state = state;
    document.body.dataset.state = state;
    // drop focus from buttons that are about to be hidden so Space/Enter never
    // re-activates an invisible control from a previous screen
    const active = document.activeElement;
    if (active && active !== document.body && typeof active.blur === 'function') active.blur();
    const screenName = SCREEN_FOR_STATE[state] || 'menu';
    for (const [name, node] of Object.entries(this.el.screens)) {
      if (!node) continue;
      node.classList.toggle('is-hidden', name !== screenName);
    }
    if (state !== 'result') this.el['modal-result']?.classList.add('is-hidden');
    if (state === 'result') this.el['modal-result']?.classList.remove('is-hidden');
    if (state !== 'battle' && state !== 'finish') {
      this.showPause(false);
    }
  }

  setMatchup(playerDef, rivalDef) {
    this.playerDef = playerDef;
    this.rivalDef = rivalDef;
    if (this.el['launch-matchup']) {
      this.el['launch-matchup'].innerHTML = `${playerDef.name} <em>vs</em> ${rivalDef.name}`;
    }
    if (this.el.hudScreen) {
      this.el.hudScreen.style.setProperty('--p-accent', playerDef.accent);
      this.el.hudScreen.style.setProperty('--p-soft', playerDef.accentSoft);
      this.el.hudScreen.style.setProperty('--r-accent', rivalDef.accent);
      this.el.hudScreen.style.setProperty('--r-soft', rivalDef.accentSoft);
    }
    const setText = (id, html) => {
      if (this.el[id]) this.el[id].innerHTML = html;
    };
    setText('hud-p-tag', `You · ${playerDef.type}`);
    setText('hud-p-name', `${playerDef.name} <small>${playerDef.modelCode}</small>`);
    setText('hud-r-tag', `Rival · ${rivalDef.type}`);
    setText('hud-r-name', `${rivalDef.name} <small>${rivalDef.modelCode}</small>`);
    this._lastPower = null;
    this._lastAim = null;
    this._lastAuto = -1;
  }

  /* ------------------------------------------------------------------ */
  /* Launch                                                              */
  /* ------------------------------------------------------------------ */

  setLaunch({ power = 0, aim = 0, aimMax = 0.5, autoLeft = 9, charging = false } = {}) {
    const p = clamp01(power);
    const powerPct = Math.round(p * 100);
    if (powerPct !== this._lastPower) {
      this._lastPower = powerPct;
      if (this.el['launch-fill']) this.el['launch-fill'].style.width = `${powerPct}%`;
      if (this.el['launch-power']) this.el['launch-power'].textContent = `${powerPct}%`;
    }
    const a = clamp(aim, -aimMax, aimMax);
    const aimKey = Math.round(a * 1000);
    if (aimKey !== this._lastAim) {
      this._lastAim = aimKey;
      const frac = a / aimMax; // -1..1
      if (this.el['launch-aim-needle']) this.el['launch-aim-needle'].style.left = `${50 + frac * 50}%`;
      if (this.el['launch-aim']) {
        const deg = Math.round((a * 180) / Math.PI);
        this.el['launch-aim'].textContent = deg === 0 ? '0°' : `${deg > 0 ? '+' : '−'}${Math.abs(deg)}°`;
      }
    }
    const secs = Math.max(0, Math.ceil(autoLeft));
    const autoKey = charging ? 999 : secs;
    if (autoKey !== this._lastAuto) {
      this._lastAuto = autoKey;
      if (this.el['launch-auto']) {
        this.el['launch-auto'].innerHTML = charging
          ? 'Release to rip!'
          : `Auto-launch in <b>${secs}</b>s`;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Battle HUD                                                          */
  /* ------------------------------------------------------------------ */

  _initHudCache() {
    if (this._hudCache.ready) return;
    const c = this._hudCache;
    for (const side of ['p', 'r']) {
      const spin = this.el[`hud-${side}-spin`];
      const stam = this.el[`hud-${side}-stamina`];
      c[`spin_${side}`] = spin;
      c[`stam_${side}`] = stam;
      c[`spinGauge_${side}`] = spin?.closest('.gauge');
      c[`stamGauge_${side}`] = stam?.closest('.gauge');
      c[`pct_${side}`] = this.el[`hud-${side}-pct`];
      c[`rush_${side}`] = this.el[`hud-${side}-rush`];
      c[`guard_${side}`] = this.el[`hud-${side}-guard`];
    }
    c.plateP = this.el['hud-player'];
    c.plateR = this.el['hud-rival'];
    c.timer = this.el['hud-timer'];
    c.clash = this.el['hud-clash'];
    c.ready = true;
  }

  updateBattle(player, rival, time, clashes) {
    if (time >= this._lastHudTime && time - this._lastHudTime < 0.05) return;
    this._lastHudTime = time;
    this._initHudCache();
    const c = this._hudCache;
    this._updateSide(c, 'p', player);
    this._updateSide(c, 'r', rival);
    if (c.timer) c.timer.textContent = formatTime(time);
    if (c.clash) c.clash.textContent = `Clash ${clashes}`;
  }

  _updateSide(c, side, bey) {
    const p = bey.def.physics;
    const launched = !!bey.launched;
    // a top still sitting in the launcher shows full gauges, not zero
    const spinFrac = launched ? clamp01(Math.abs(bey.spin) / bey.maxSpin) : 1;
    const stamFrac = clamp01(bey.stamina / 100);
    const spinPct = bey.alive ? Math.round(spinFrac * 100) : 0;
    if (c[`spin_${side}`]) c[`spin_${side}`].style.width = `${spinPct}%`;
    if (c[`stam_${side}`]) c[`stam_${side}`].style.width = `${(stamFrac * 100).toFixed(1)}%`;
    if (c[`pct_${side}`]) c[`pct_${side}`].textContent = `${spinPct}%`;
    c[`spinGauge_${side}`]?.classList.toggle('low', spinFrac < 0.25);
    c[`stamGauge_${side}`]?.classList.toggle('low', stamFrac < 0.2);

    const rushEl = c[`rush_${side}`];
    if (rushEl) {
      const rushing = launched && bey.rushTimer > 0;
      const canRush = launched && bey.rushCooldown <= 0 && bey.stamina >= p.rushCost && bey.alive;
      rushEl.classList.toggle('active', rushing);
      rushEl.classList.toggle('ready', canRush && !rushing);
      rushEl.classList.toggle('cooling', launched && !rushing && bey.rushCooldown > 0);
      rushEl.textContent = rushing
        ? 'Rushing'
        : canRush
          ? 'Rush ready'
          : launched && bey.rushCooldown > 0
            ? `Rush ${bey.rushCooldown.toFixed(1)}s`
            : 'Rush';
    }
    const guardEl = c[`guard_${side}`];
    if (guardEl) {
      const guarding = launched && bey.guarding && bey.alive;
      const canGuard = launched && bey.stamina > 4 && bey.alive;
      guardEl.classList.toggle('active', guarding);
      guardEl.classList.toggle('ready', canGuard && !guarding);
      guardEl.textContent = guarding ? 'Guarding' : 'Guard';
    }
  }

  flashPlate(side) {
    const plate = side === 'rival' ? this.el['hud-rival'] : this.el['hud-player'];
    if (!plate) return;
    plate.classList.remove('hit');
    // restart the CSS animation
    void plate.offsetWidth;
    plate.classList.add('hit');
  }

  dimHints(dim = true) {
    this.el['hud-hint']?.classList.toggle('dimmed', dim);
  }

  /* ------------------------------------------------------------------ */
  /* Announcements, pause, result                                        */
  /* ------------------------------------------------------------------ */

  announce(text, sub = '', duration = 1300) {
    const el = this.el.announce;
    if (!el) return;
    window.clearTimeout(this._announceTimer);
    el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    // retrigger the entrance transition
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    this._announceTimer = window.setTimeout(() => el.classList.remove('show'), duration);
  }

  clearAnnounce() {
    window.clearTimeout(this._announceTimer);
    this.el.announce?.classList.remove('show');
  }

  showPause(show) {
    this.el['modal-pause']?.classList.toggle('is-hidden', !show);
  }

  showResult(data) {
    const {
      victory = true,
      kicker = '',
      title = 'VICTORY',
      method = '',
      winner = '',
      winnerRole = '',
      stats = [],
    } = data || {};
    this.el['result-panel']?.classList.toggle('is-defeat', !victory);
    if (this.el['result-kicker']) this.el['result-kicker'].innerHTML = `<i></i>${kicker || (victory ? 'Victory · Match Complete' : 'Defeat · Match Complete')}`;
    if (this.el['result-title']) this.el['result-title'].textContent = title;
    if (this.el['result-method']) this.el['result-method'].textContent = method;
    if (this.el['result-winner']) {
      this.el['result-winner'].innerHTML = `${winner}${winnerRole ? ` <b>· ${winnerRole}</b>` : ''}`;
    }
    if (this.el['result-stats']) {
      this.el['result-stats'].innerHTML = stats
        .map((s) => `<div><b>${s.value}</b><span>${s.label}</span></div>`)
        .join('');
    }
    this.el['modal-result']?.classList.remove('is-hidden');
  }

  hideResult() {
    this.el['modal-result']?.classList.add('is-hidden');
  }

  /* ------------------------------------------------------------------ */
  /* Misc                                                                */
  /* ------------------------------------------------------------------ */

  setMuted(muted) {
    document.body.classList.toggle('is-muted', !!muted);
    for (const btn of document.querySelectorAll('[data-mute-btn]')) {
      btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      btn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    }
  }

  setTouchMode(isTouch) {
    document.body.classList.toggle('is-touch', !!isTouch);
  }

  showError(message) {
    if (this.el['error-text']) this.el['error-text'].textContent = message || 'The 3D scene could not start.';
    this.el['error-panel']?.classList.remove('is-hidden');
  }

  hideError() {
    this.el['error-panel']?.classList.add('is-hidden');
  }
}
