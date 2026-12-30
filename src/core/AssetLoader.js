import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BEYBLADES } from '../data/beyblades.js';
import { assetUrl } from './utils.js';

/**
 * Loads every external asset the game needs before the menu is revealed:
 *  - the two Beyblade GLB models (Blender-authored, true 50 mm scale)
 *  - the face-bolt SVG stickers (rasterised to textures at runtime)
 *  - the webfonts used by canvas-painted textures and the DOM UI
 * Progress is reported as a single 0..1 fraction through `onProgress(done, total, label)`.
 */
export class AssetLoader {
  constructor(renderer) {
    this.renderer = renderer;
    this.gltfs = {};
    this.faceTextures = {};
    this.loaded = 0;
    this.total = 0;
    this.label = '';
    this.onProgress = null;
  }

  _tick(label) {
    this.loaded++;
    this.label = label;
    this.onProgress?.(this.loaded, this.total, label);
  }

  async loadAll(onProgress) {
    this.onProgress = onProgress;
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const ids = Object.keys(BEYBLADES);

    // Rough task count: GLB + face texture per bey, plus font families.
    this.total = ids.length * 2 + 3;
    this.loaded = 0;

    // --- fonts first, so canvas textures can use 'Bebas Neue' immediately ---
    const fontSpecs = [
      '400 48px "Bebas Neue"',
      '600 24px "Barlow Condensed"',
      '700 24px "Barlow Condensed"',
      '400 16px "Inter"',
      '600 16px "Inter"',
    ];
    try {
      await Promise.all(fontSpecs.map((f) => document.fonts.load(f, 'BEYBLADE 0123')));
      await document.fonts.ready;
    } catch {
      /* fonts are best-effort; fallbacks are declared in CSS / canvas helpers */
    }
    this._tick('Typography ready');

    // --- models + face stickers in parallel ---
    for (const id of ids) {
      const def = BEYBLADES[id];
      const gltfPromise = gltfLoader.loadAsync(assetUrl(def.model)).then((gltf) => {
        this.gltfs[id] = gltf;
        this._tick(`${def.name} assembled`);
        return gltf;
      });
      const facePromise = texLoader
        .loadAsync(assetUrl(def.faceTexture))
        .then((tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = aniso;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
          this.faceTextures[id] = tex;
          this._tick(`${def.name} face bolt art`);
          return tex;
        });
      // Stagger the font-related ticks so they are reported as their own units.
      if (id === ids[0]) this._tick('Palette & grain');
      await Promise.all([gltfPromise, facePromise]);
    }
    if (ids.length > 1) this._tick('Paper textures');
    this.onProgress?.(this.total, this.total, 'Ready');
    return this;
  }
}
