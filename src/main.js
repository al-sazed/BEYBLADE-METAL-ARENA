/**
 * BEYBLADE: METAL ARENA — entry point.
 * Imports webfonts + global styles, boots the Game and surfaces any fatal
 * startup error in the DOM error panel instead of failing silently.
 */
import '@fontsource/bebas-neue/400.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import './styles/main.css';
import { Game } from './core/Game.js';

const canvas = document.getElementById('scene');

function showFatal(err) {
  console.error('[BEYBLADE: METAL ARENA] fatal startup error:', err);
  const panel = document.getElementById('error-panel');
  const text = document.getElementById('error-text');
  const status = document.getElementById('load-status');
  const message = err && err.message ? err.message : String(err || 'Unknown error');
  if (text) {
    text.textContent = /webgl/i.test(message)
      ? 'WebGL could not be initialised in this browser. Enable hardware acceleration or try a recent desktop browser, then reload.'
      : `The 3D scene could not start: ${message}`;
  }
  if (status) status.textContent = 'Startup failed — see message below.';
  if (panel) panel.classList.remove('is-hidden');
}

async function boot() {
  if (!canvas) throw new Error('Canvas element #scene was not found.');
  const game = new Game(canvas);
  await game.init();
  game.start();
}

boot().catch(showFatal);
