import {
  Application,
  CanvasSource,
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Texture,
  type TextureSource,
} from 'pixi.js';
import type { Building } from '../types/building';
import type { DepthSortedEntity, ParcelLockerSlot } from './buildings';
import { isoToCanvas } from './cityMap';
import {
  type StaticScene3DItem,
  getSortedStaticSceneItems,
  mergeEntitiesIntoBackToFrontOrder,
} from './cityRenderer/buildings';
import type { SceneSpriteAtlas, StaticGroundBuffer } from './cityRenderer/types';
import { drawQuickBoxActiveLocker, drawQuickBoxConstructionSite } from './courierRenderer';

const DEFAULT_BACKGROUND_COLOR = 0x161b22;

export interface PixiQuickBoxItem {
  id: string;
  slot: ParcelLockerSlot;
  status: 'building' | 'active';
}

interface PendingScene3DSync {
  buildings: Building[];
  atlas: SceneSpriteAtlas | null;
  quickBoxItems: PixiQuickBoxItem[];
  key: string;
  scale: number;
}

interface BakedQuickBoxSprite {
  texture: Texture;
  drawX: number;
  drawY: number;
  worldWidth: number;
  worldHeight: number;
}

/**
 * Manages the PixiJS v8 (WebGL 2D) GPU stage mounted underneath the interactive 2D overlay
 * canvas in `MapCanvas.tsx`.
 *
 * - Step 3A: renders the tiled static city ground & road network (`StaticGroundBuffer`) on GPU.
 * - Step 3B: renders static 3D cast shadows (`shadowLayer`) and all Z-sorted buildings, fences,
 *   trees, urban props & QuickBox lockers (`scene3DLayer`) directly from `SceneSpriteAtlas`
 *   with automatic WebGL batching (no `StaticScene3DBuffer` tile baking needed when WebGL is active).
 * - Prepares `dynamicLayer` (Step 3C) and `lightingLayer` (Step 3D).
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

  private currentScene3DKey: string | null = null;
  private pendingScene3D: PendingScene3DSync | null = null;
  private ownedScene3DTextures: Texture[] = [];
  private ownedScene3DSources: TextureSource[] = [];
  private ownedQuickBoxCanvases: HTMLCanvasElement[] = [];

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
      console.warn(
        '[PixiCityStage] WebGL initialization failed; staying on Canvas 2D fallback:',
        err
      );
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

    // Upload any ground buffer / 3D scene that was queued before WebGL init finished
    if (this.pendingGroundBuffer) {
      this.syncGroundBuffer(this.pendingGroundBuffer);
    }
    if (this.pendingScene3D) {
      const p = this.pendingScene3D;
      this.syncStaticScene3D(p.buildings, p.atlas, p.quickBoxItems, p.key, p.scale);
    }

    return true;
  }

  isReady(): boolean {
    return this.ready && !this.destroyed && this.app !== null;
  }

  isInitializing(): boolean {
    return this.initializing && !this.destroyed;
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
   * Synchronizes `shadowLayer` (single batched GPU Graphics) and `scene3DLayer` (all back-to-front
   * sorted static 3D sprites from `SceneSpriteAtlas` interleaved with owned QuickBox lockers).
   * Rebuilds strictly when `key` changes, releasing all previously allocated GPU resources safely.
   */
  syncStaticScene3D(
    buildings: Building[],
    atlas: SceneSpriteAtlas | null,
    quickBoxItems: PixiQuickBoxItem[],
    key: string,
    scale: number
  ): void {
    this.pendingScene3D = { buildings, atlas, quickBoxItems, key, scale };
    if (!this.isReady()) return;

    if (key === this.currentScene3DKey) {
      return;
    }

    this.clearScene3DLayers();

    if (!atlas || atlas.sheets.length === 0) {
      this.currentScene3DKey = key;
      return;
    }

    const staticItems = getSortedStaticSceneItems(buildings);

    // 1. shadowLayer: all building, fence-segment, and fence-post cast shadows in 1 GPU draw call
    const shadowGfx = new Graphics();
    let hasShadows = false;
    for (let i = 0; i < staticItems.length; i++) {
      const entry = staticItems[i];
      if (entry.kind === 'urbanProp') continue;

      const p =
        entry.kind === 'building'
          ? entry.item.prism
          : entry.kind === 'fenceSegment'
            ? entry.segment.prism
            : entry.post.prism;
      const sx =
        entry.kind === 'building'
          ? entry.item.sx
          : entry.kind === 'fenceSegment'
            ? entry.segment.sx
            : entry.post.sx;
      const sy =
        entry.kind === 'building'
          ? entry.item.sy
          : entry.kind === 'fenceSegment'
            ? entry.segment.sy
            : entry.post.sy;

      shadowGfx
        .moveTo(p.bBack.x, p.bBack.y)
        .lineTo(p.bBack.x + sx, p.bBack.y - sy)
        .lineTo(p.bRight.x + sx, p.bRight.y - sy)
        .lineTo(p.bFront.x + sx * 0.72, p.bFront.y - sy)
        .lineTo(p.bFront.x, p.bFront.y)
        .closePath();
      hasShadows = true;
    }
    if (hasShadows) {
      shadowGfx.fill({ color: 0x0f172a, alpha: 0.19 });
      this.shadowLayer.addChild(shadowGfx);
    } else {
      shadowGfx.destroy({ context: true });
    }

    // 2. Upload each SceneSpriteAtlas sheet once as a shared GPU TextureSource
    const sheetSourceMap = new Map<HTMLCanvasElement, TextureSource>();
    for (let i = 0; i < atlas.sheets.length; i++) {
      const sheet = atlas.sheets[i];
      if (!sheet || sheet.width <= 0 || sheet.height <= 0) continue;
      if (sheetSourceMap.has(sheet)) continue;

      const source = new CanvasSource({
        resource: sheet,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      });
      sheetSourceMap.set(sheet, source);
      this.ownedScene3DSources.push(source);
    }

    // Shared sub-texture cache keyed by `sheetIndex|sx|sy|sw|sh` so identical archetypes
    // (trees, fences, houses, apartment blocks) reuse the exact same Texture & GPU batch
    const subTextureCache = new Map<string, Texture>();
    const getSubTexture = (
      sheet: HTMLCanvasElement,
      sheetIndex: number,
      sx: number,
      sy: number,
      sw: number,
      sh: number
    ): Texture | null => {
      if (sw <= 0 || sh <= 0) return null;
      const cacheKey = `${sheetIndex}|${sx}|${sy}|${sw}|${sh}`;
      const existing = subTextureCache.get(cacheKey);
      if (existing) return existing;

      const source = sheetSourceMap.get(sheet);
      if (!source) return null;

      const tex = new Texture({
        source,
        frame: new Rectangle(sx, sy, sw, sh),
      });
      subTextureCache.set(cacheKey, tex);
      this.ownedScene3DTextures.push(tex);
      return tex;
    };

    // 3. Bake each owned QuickBox once onto a compact offscreen canvas & upload as GPU Texture
    const qbScale = Math.max(1, scale);
    const bakedQuickBoxes = new Map<string, BakedQuickBoxSprite>();
    const qbEntities: DepthSortedEntity[] = [];

    for (let i = 0; i < quickBoxItems.length; i++) {
      const qb = quickBoxItems[i];
      const r = qb.slot.lockerRect;
      const p00 = isoToCanvas(r.uMin, r.vMin);
      const p10 = isoToCanvas(r.uMax, r.vMin);
      const p11 = isoToCanvas(r.uMax, r.vMax);
      const p01 = isoToCanvas(r.uMin, r.vMax);

      const rawMinX = Math.min(p00.x, p10.x, p11.x, p01.x);
      const rawMaxX = Math.max(p00.x, p10.x, p11.x, p01.x);
      const rawMinY = Math.min(p00.y, p10.y, p11.y, p01.y);
      const rawMaxY = Math.max(p00.y, p10.y, p11.y, p01.y);

      // Generous margins for cast shadow (+6.5 right), overhanging amber roof canopy & scaffolding posts
      const minX = Math.floor(rawMinX - 10);
      const maxX = Math.ceil(rawMaxX + 14);
      const minY = Math.floor(rawMinY - 30);
      const maxY = Math.ceil(rawMaxY + 8);
      const worldWidth = Math.max(1, maxX - minX);
      const worldHeight = Math.max(1, maxY - minY);

      const qbCanvas = document.createElement('canvas');
      qbCanvas.width = Math.max(1, Math.ceil(worldWidth * qbScale));
      qbCanvas.height = Math.max(1, Math.ceil(worldHeight * qbScale));
      const qbCtx = qbCanvas.getContext('2d');
      if (qbCtx) {
        qbCtx.save();
        qbCtx.setTransform(qbScale, 0, 0, qbScale, -minX * qbScale, -minY * qbScale);
        if (qb.status === 'active') {
          drawQuickBoxActiveLocker(qbCtx, qb.slot);
        } else {
          drawQuickBoxConstructionSite(qbCtx, qb.slot);
        }
        qbCtx.restore();

        const qbSource = new CanvasSource({
          resource: qbCanvas,
          scaleMode: 'linear',
          addressMode: 'clamp-to-edge',
          resolution: 1,
          autoGenerateMipmaps: false,
        });
        const qbTexture = new Texture({ source: qbSource });
        this.ownedScene3DSources.push(qbSource);
        this.ownedScene3DTextures.push(qbTexture);
        this.ownedQuickBoxCanvases.push(qbCanvas);

        bakedQuickBoxes.set(qb.id, {
          texture: qbTexture,
          drawX: minX,
          drawY: minY,
          worldWidth,
          worldHeight,
        });
        qbEntities.push({
          id: qb.id,
          uMin: r.uMin,
          uMax: r.uMax,
          vMin: r.vMin,
          vMax: r.vMax,
          draw: () => {},
        });
      }
    }

    // 4. Populate scene3DLayer in exact back-to-front Painter's Algorithm order
    const buildingSprites = atlas.buildings.sprites;
    const fenceSegments = atlas.fences.segments;
    const gatePostSprite = atlas.fences.gatePost;
    const cornerPostSprite = atlas.fences.cornerPost;
    const urbanPropSprites = atlas.urbanProps;

    const appendStaticEntry = (staticEntry: StaticScene3DItem) => {
      if (staticEntry.kind === 'building') {
        const { building: b, anchorX, anchorY } = staticEntry.item;
        const meta = buildingSprites.get(b.id);
        if (!meta) return;
        const tex = getSubTexture(
          meta.sheet,
          meta.sheetIndex,
          meta.sx,
          meta.sy,
          meta.sw,
          meta.sh
        );
        if (!tex) return;
        const sprite = new Sprite(tex);
        sprite.x = anchorX + meta.offsetX;
        sprite.y = anchorY + meta.offsetY;
        sprite.width = meta.worldWidth;
        sprite.height = meta.worldHeight;
        this.scene3DLayer.addChild(sprite);
        return;
      }

      if (staticEntry.kind === 'fenceSegment') {
        const meta = fenceSegments.get(staticEntry.id);
        if (!meta) return;
        const tex = getSubTexture(
          meta.sheet,
          meta.sheetIndex,
          meta.sx,
          meta.sy,
          meta.sw,
          meta.sh
        );
        if (!tex) return;
        const sprite = new Sprite(tex);
        sprite.x = meta.anchorX + meta.offsetX;
        sprite.y = meta.anchorY + meta.offsetY;
        sprite.width = meta.worldWidth;
        sprite.height = meta.worldHeight;
        this.scene3DLayer.addChild(sprite);
        return;
      }

      if (staticEntry.kind === 'fencePost') {
        const post = staticEntry.post;
        const meta = post.isGatePost ? gatePostSprite : cornerPostSprite;
        if (!meta) return;
        const tex = getSubTexture(
          meta.sheet,
          meta.sheetIndex,
          meta.sx,
          meta.sy,
          meta.sw,
          meta.sh
        );
        if (!tex) return;
        const postAnchorX = (post.prism.bLeft.x + post.prism.bRight.x) * 0.5;
        const postAnchorY = (post.prism.bBack.y + post.prism.bFront.y) * 0.5;
        const sprite = new Sprite(tex);
        sprite.x = postAnchorX + meta.offsetX;
        sprite.y = postAnchorY + meta.offsetY;
        sprite.width = meta.worldWidth;
        sprite.height = meta.worldHeight;
        this.scene3DLayer.addChild(sprite);
        return;
      }

      const meta = urbanPropSprites.get(staticEntry.prop.id);
      if (!meta) return;
      const tex = getSubTexture(
        meta.sheet,
        meta.sheetIndex,
        meta.sx,
        meta.sy,
        meta.sw,
        meta.sh
      );
      if (!tex) return;
      const sprite = new Sprite(tex);
      sprite.x = meta.anchorX + meta.offsetX;
      sprite.y = meta.anchorY + meta.offsetY;
      sprite.width = meta.worldWidth;
      sprite.height = meta.worldHeight;
      this.scene3DLayer.addChild(sprite);
    };

    if (qbEntities.length > 0) {
      const interleaved = mergeEntitiesIntoBackToFrontOrder(
        staticItems as StaticScene3DItem[],
        qbEntities
      );
      for (let i = 0; i < interleaved.length; i++) {
        const entry = interleaved[i];
        if (entry.kind === 'entity') {
          const qbBaked = bakedQuickBoxes.get(entry.entity.id);
          if (!qbBaked) continue;
          const sprite = new Sprite(qbBaked.texture);
          sprite.x = qbBaked.drawX;
          sprite.y = qbBaked.drawY;
          sprite.width = qbBaked.worldWidth;
          sprite.height = qbBaked.worldHeight;
          this.scene3DLayer.addChild(sprite);
        } else {
          appendStaticEntry(entry.item);
        }
      }
    } else {
      for (let i = 0; i < staticItems.length; i++) {
        appendStaticEntry(staticItems[i]);
      }
    }

    this.currentScene3DKey = key;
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
    this.pendingScene3D = null;
    this.currentScene3DKey = null;

    this.clearGroundLayer();
    this.clearScene3DLayers();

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

  private clearScene3DLayers(): void {
    // 1. Destroy batched shadow Graphics & free its GPU geometry context
    const shadowChildren = this.shadowLayer.removeChildren();
    for (let i = 0; i < shadowChildren.length; i++) {
      shadowChildren[i].destroy({ children: true, context: true });
    }

    // 2. Destroy Sprites without touching shared sub-textures/sources (avoids double-destroy)
    const sceneChildren = this.scene3DLayer.removeChildren();
    for (let i = 0; i < sceneChildren.length; i++) {
      sceneChildren[i].destroy({ children: true, texture: false, textureSource: false });
    }

    // 3. Destroy each cached sub-texture & QuickBox texture once (without destroying shared source)
    for (let i = 0; i < this.ownedScene3DTextures.length; i++) {
      this.ownedScene3DTextures[i].destroy(false);
    }
    this.ownedScene3DTextures = [];

    // 4. Destroy each uploaded GPU TextureSource (atlas sheets & QuickBox sources) once
    for (let i = 0; i < this.ownedScene3DSources.length; i++) {
      this.ownedScene3DSources[i].destroy();
    }
    this.ownedScene3DSources = [];

    // 5. Release offscreen QuickBox 2D canvas backing stores
    for (let i = 0; i < this.ownedQuickBoxCanvases.length; i++) {
      this.ownedQuickBoxCanvases[i].width = 0;
      this.ownedQuickBoxCanvases[i].height = 0;
    }
    this.ownedQuickBoxCanvases = [];
  }
}
