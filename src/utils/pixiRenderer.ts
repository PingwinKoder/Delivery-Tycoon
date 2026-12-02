import { Application, CanvasSource, Container, Sprite, Texture } from 'pixi.js';
import type { StaticGroundBuffer } from './cityRenderer/types';

const DEFAULT_BACKGROUND_COLOR = 0x161b22;

/**
 * Manages the PixiJS v8 (WebGL 2D) GPU stage mounted underneath the interactive 2D overlay
 * canvas in `MapCanvas.tsx`.
 *
 * Step 3A: renders the tiled static city ground & road network (`StaticGroundBuffer`) on GPU
 * with 1:1 camera synchronization, while preparing the container hierarchy for subsequent
 * migration steps (3B: 3D scene/buildings, 3C: dynamic couriers/routes, 3D: shadows & lighting).
 */
export class PixiCityStage {
  readonly worldContainer: Container;
  readonly groundLayer: Container;
  readonly shadowLayer: Container;
  readonly scene3DLayer: Container;
  readonly dynamicLayer: Container;
  readonly lightingLayer: Container;

  private app: Application | null = null;
  private hostEl: HTMLElement | null = null;
  private ready = false;
  private initializing = false;
  private destroyed = false;

  private lastWidth = 0;
  private lastHeight = 0;
  private lastResolution = 1;

  private currentGroundKey: string | null = null;
  private pendingGroundBuffer: StaticGroundBuffer | null = null;

  constructor() {
    this.worldContainer = new Container({ label: 'worldContainer' });
    this.groundLayer = new Container({ label: 'groundLayer' });
    this.shadowLayer = new Container({ label: 'shadowLayer' });
    this.scene3DLayer = new Container({ label: 'scene3DLayer' });
    this.dynamicLayer = new Container({ label: 'dynamicLayer' });
    this.lightingLayer = new Container({ label: 'lightingLayer' });

    // Ordered back-to-front scene hierarchy (Steps 3A -> 3B -> 3C -> 3D)
    this.worldContainer.addChild(
      this.groundLayer,
      this.shadowLayer,
      this.scene3DLayer,
      this.dynamicLayer,
      this.lightingLayer
    );
  }

  /**
   * Asynchronously initializes PixiJS v8 WebGL renderer with `autoStart: false` so `MapCanvas`
   * remains the single source of truth for the rAF loop and `maxFps` throttling.
   * Safe against React StrictMode double-mount / early unmount races.
   */
  async init(
    hostEl: HTMLElement,
    width: number,
    height: number,
    resolution: number
  ): Promise<boolean> {
    if (this.destroyed || this.ready || this.initializing) {
      return this.ready;
    }

    this.initializing = true;
    this.hostEl = hostEl;

    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    const safeRes = Math.max(1, resolution);
    this.lastWidth = safeW;
    this.lastHeight = safeH;
    this.lastResolution = safeRes;

    const app = new Application();
    try {
      await app.init({
        width: safeW,
        height: safeH,
        resolution: safeRes,
        autoDensity: true,
        backgroundColor: DEFAULT_BACKGROUND_COLOR,
        antialias: true,
        preference: 'webgl',
        powerPreference: 'high-performance',
        autoStart: false,
      });
    } catch (err) {
      this.initializing = false;
      this.ready = false;
      console.warn('[PixiCityStage] WebGL initialization failed; staying on Canvas 2D fallback:', err);
      return false;
    }

    // Guard against React StrictMode unmount occurring while `app.init` was awaiting
    if (this.destroyed) {
      try {
        app.destroy(
          { removeView: true },
          { children: true, texture: true, textureSource: true }
        );
      } catch {
        // Ignore teardown errors on aborted init
      }
      this.initializing = false;
      return false;
    }

    const view = app.canvas;
    view.style.position = 'absolute';
    view.style.inset = '0';
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.pointerEvents = 'none';
    view.style.zIndex = '0';
    view.setAttribute('aria-hidden', 'true');

    hostEl.appendChild(view);
    app.stage.addChild(this.worldContainer);

    this.app = app;
    this.ready = true;
    this.initializing = false;

    // Apply any viewport resize that occurred while `app.init` was pending
    if (
      this.lastWidth !== safeW ||
      this.lastHeight !== safeH ||
      Math.abs(this.lastResolution - safeRes) > 1e-4
    ) {
      app.renderer.resolution = this.lastResolution;
      app.renderer.resize(this.lastWidth, this.lastHeight);
    }

    // Upload any ground buffer that was queued before WebGL init finished
    if (this.pendingGroundBuffer) {
      this.syncGroundBuffer(this.pendingGroundBuffer);
    }

    return true;
  }

  isReady(): boolean {
    return this.ready && !this.destroyed && this.app !== null;
  }

  /**
   * Uploads all static ground tiles from `StaticGroundBuffer` onto GPU textures when `key` changes,
   * releasing previous GPU textures to prevent VRAM leaks.
   * Each tile already includes `STATIC_GROUND_TILE_OVERLAP_WORLD` (1 world unit) on right/bottom
   * interior edges, eliminating sub-pixel seams across any zoom level on GPU.
   */
  syncGroundBuffer(groundBuffer: StaticGroundBuffer | null): void {
    this.pendingGroundBuffer = groundBuffer;
    if (!this.isReady()) return;

    if (!groundBuffer) {
      this.clearGroundLayer();
      this.currentGroundKey = null;
      return;
    }

    if (groundBuffer.key === this.currentGroundKey) {
      return;
    }

    this.clearGroundLayer();

    const tiles = groundBuffer.tiles;
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      if (!tile || tile.canvas.width <= 0 || tile.canvas.height <= 0) continue;

      // Dedicated CanvasSource avoids global Texture.from cache collisions when tile canvases
      // are reused in-place across ground buffer rebuilds (e.g., footprint mode / Base upgrade / QuickBox).
      const source = new CanvasSource({
        resource: tile.canvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      });
      const texture = new Texture({ source });
      const sprite = new Sprite(texture);

      sprite.x = tile.worldX;
      sprite.y = tile.worldY;
      sprite.width = tile.worldWidth;
      sprite.height = tile.worldHeight;

      this.groundLayer.addChild(sprite);
    }

    this.currentGroundKey = groundBuffer.key;
  }

  /**
   * Resizes the WebGL renderer only when logical viewport dimensions or DPR actually changed.
   */
  resize(width: number, height: number, resolution: number): void {
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    const safeRes = Math.max(1, resolution);

    if (
      safeW === this.lastWidth &&
      safeH === this.lastHeight &&
      Math.abs(safeRes - this.lastResolution) < 1e-4
    ) {
      return;
    }

    this.lastWidth = safeW;
    this.lastHeight = safeH;
    this.lastResolution = safeRes;

    if (!this.isReady() || !this.app) return;

    this.app.renderer.resolution = safeRes;
    this.app.renderer.resize(safeW, safeH);
  }

  /**
   * Synchronizes the world container transform 1:1 with the 2D camera math and renders one WebGL frame.
   */
  renderFrame(
    vw: number,
    vh: number,
    camX: number,
    camY: number,
    effectiveZoom: number
  ): void {
    if (!this.isReady() || !this.app) return;

    this.worldContainer.scale.set(effectiveZoom, effectiveZoom);
    this.worldContainer.position.set(
      vw * 0.5 - camX * effectiveZoom,
      vh * 0.5 - camY * effectiveZoom
    );
    this.app.render();
  }

  /**
   * Releases all GPU textures, destroys the PixiJS application, and removes its canvas from DOM.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    this.initializing = false;
    this.pendingGroundBuffer = null;
    this.currentGroundKey = null;

    this.clearGroundLayer();

    if (this.app) {
      const app = this.app;
      this.app = null;
      const view = app.canvas;
      try {
        app.destroy(
          { removeView: true },
          { children: true, texture: true, textureSource: true }
        );
      } catch {
        // Fallback manual DOM removal if renderer was already lost
        if (view && view.parentNode) {
          view.parentNode.removeChild(view);
        }
      }
    } else if (this.hostEl) {
      // Ensure host is clean if torn down mid-init
      while (this.hostEl.firstChild) {
        this.hostEl.removeChild(this.hostEl.firstChild);
      }
    }

    this.hostEl = null;
  }

  private clearGroundLayer(): void {
    const children = this.groundLayer.removeChildren();
    for (let i = 0; i < children.length; i++) {
      children[i].destroy({ children: true, texture: true, textureSource: true });
    }
  }
}
