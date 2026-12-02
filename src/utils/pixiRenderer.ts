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
import type { ScooterModelId, VanCondition, VanTier } from '../types/orders';
import type { Point } from '../types/roadGraph';
import type { DepthSortedEntity, ParcelLockerSlot } from './buildings';
import {
  type BaseBikeRackSpec,
  type BaseLoadingZoneSpec,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  isoToCanvas,
} from './cityMap';
import {
  type StaticScene3DItem,
  getSortedStaticSceneItems,
  isIsoBoxBehind,
  mergeEntitiesIntoBackToFrontOrder,
} from './cityRenderer/buildings';
import type { SceneSpriteAtlas, StaticGroundBuffer } from './cityRenderer/types';
import {
  type ParkedScooterRenderEntry,
  drawBikeRackWithOptionalBike,
  drawIsometricBicycle,
  drawIsometricDeliveryVan,
  drawIsometricScooter,
  drawQuickBoxActiveLocker,
  drawQuickBoxConstructionSite,
} from './courierRenderer';

const DEFAULT_BACKGROUND_COLOR = 0x161b22;

const ENTITY_OCCLUDER_MARGIN_X = 28;
const ENTITY_OCCLUDER_MARGIN_TOP = 48;
const ENTITY_OCCLUDER_MARGIN_BOTTOM = 24;

// Reusable offscreen sprite dimensions in world units for dynamic GPU pool
const PARKED_VAN_WORLD_W = 56;
const PARKED_VAN_WORLD_H = 48;
const PARKED_VAN_ORIGIN_X = 28;
const PARKED_VAN_ORIGIN_Y = 32;

const ACTIVE_COURIER_WORLD_W = 112;
const ACTIVE_COURIER_WORLD_H = 84;
const ACTIVE_COURIER_ORIGIN_X = 56;
const ACTIVE_COURIER_ORIGIN_Y = 60;

export interface PixiQuickBoxItem {
  id: string;
  slot: ParcelLockerSlot;
  status: 'building' | 'active';
}

export interface PixiParkedVanInput {
  vanIndex: number;
  u: number;
  v: number;
  x: number;
  y: number;
  angle: number;
  condition: VanCondition;
  tier: VanTier;
}

export interface PixiActiveCourierInput {
  slotIndex: number;
  vehicleType: 'bike' | 'scooter' | 'van';
  vehicleIndex: number;
  x: number;
  y: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  angle: number;
  wheelPhase: number;
  withRider: boolean;
  isDelivering: boolean;
  cargoCount: number;
  cargoCapacity: number;
  condition?: VanCondition;
  tier?: VanTier;
  scooterModelId?: ScooterModelId;
}

export interface PixiDynamicEntitiesInput {
  rack: BaseBikeRackSpec;
  parkedBikeIndices: readonly number[];
  parkedScooters: readonly ParkedScooterRenderEntry[];
  parkedVans: readonly PixiParkedVanInput[];
  activeCouriers: readonly PixiActiveCourierInput[];
  invScale: number;
  spriteScale: number;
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

interface StaticDepthMeta {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  zIndex: number;
}

interface DynamicSpriteSlot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  source: CanvasSource;
  texture: Texture;
  sprite: Sprite;
  worldWidth: number;
  worldHeight: number;
  scale: number;
  lastStateKey: string | null;
  lastScene3DKey: string | null;
}

/**
 * Manages the PixiJS v8 (WebGL 2D) GPU stage mounted underneath the interactive 2D overlay
 * canvas in `MapCanvas.tsx`.
 *
 * - Step 3A: tiled static city ground & road network (`groundLayer`).
 * - Step 3B: batched static 3D cast shadows (`shadowLayer`) and Z-sorted static buildings, fences,
 *   trees, urban props & QuickBox lockers (`scene3DLayer`) directly from `SceneSpriteAtlas`.
 * - Step 3C: ground overlays (`groundOverlayLayer`: Base loading zone & orange courier routes) and
 *   pooled GPU dynamic 3D entities (bike shelter, parked fleet vans, active couriers) natively
 *   depth-interleaved inside `scene3DLayer` via `sortableChildren`.
 * - Prepares `dynamicLayer` and `lightingLayer` for Step 3D (day/night cycle & dynamic shadows).
 */
export class PixiCityStage {
  readonly worldContainer: Container;
  readonly groundLayer: Container;
  readonly groundOverlayLayer: Container;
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

  private groundOverlayGfx: Graphics;
  private lastGroundOverlayKey: string | null = null;

  private currentScene3DKey: string | null = null;
  private pendingScene3D: PendingScene3DSync | null = null;
  private staticSprites: Sprite[] = [];
  private staticDepthItems: StaticDepthMeta[] = [];
  private maxStaticZIndex = 0;
  private ownedScene3DTextures: Texture[] = [];
  private ownedScene3DSources: TextureSource[] = [];
  private ownedQuickBoxCanvases: HTMLCanvasElement[] = [];

  // Reusable GPU sprite pools for dynamic 3D objects inside `scene3DLayer` (<= 15 objects total)
  private bikeRackSlot: DynamicSpriteSlot | null = null;
  private parkedVanPool = new Map<number, DynamicSpriteSlot>();
  private activeCourierPool = new Map<number, DynamicSpriteSlot>();

  constructor() {
    this.worldContainer = new Container({ label: 'worldContainer' });
    this.groundLayer = new Container({ label: 'groundLayer' });
    this.groundOverlayLayer = new Container({ label: 'groundOverlayLayer' });
    this.shadowLayer = new Container({ label: 'shadowLayer' });
    this.scene3DLayer = new Container({ label: 'scene3DLayer' });
    this.scene3DLayer.sortableChildren = true;
    this.dynamicLayer = new Container({ label: 'dynamicLayer' });
    this.lightingLayer = new Container({ label: 'lightingLayer' });

    this.groundOverlayGfx = new Graphics();
    this.groundOverlayLayer.addChild(this.groundOverlayGfx);

    // Ordered back-to-front scene hierarchy:
    // ground -> ground overlays (loading zone & routes) -> shadows -> 3D scene -> dynamic -> lighting
    this.worldContainer.addChild(
      this.groundLayer,
      this.groundOverlayLayer,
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
   * Assigns monotonic `zIndex = staticIdx * 10` to every static sprite and preserves dynamic pool
   * sprites already mounted inside `scene3DLayer`.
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

    // 4. Populate scene3DLayer in exact back-to-front Painter's Algorithm order with `zIndex = staticIdx * 10`
    const buildingSprites = atlas.buildings.sprites;
    const fenceSegments = atlas.fences.segments;
    const gatePostSprite = atlas.fences.gatePost;
    const cornerPostSprite = atlas.fences.cornerPost;
    const urbanPropSprites = atlas.urbanProps;

    let staticIdx = 0;

    const addStaticSprite = (
      sprite: Sprite,
      uMin: number,
      uMax: number,
      vMin: number,
      vMax: number,
      minX: number,
      maxX: number,
      minY: number,
      maxY: number
    ) => {
      const zIndex = staticIdx * 10;
      staticIdx += 1;
      sprite.zIndex = zIndex;
      this.scene3DLayer.addChild(sprite);
      this.staticSprites.push(sprite);
      this.staticDepthItems.push({
        uMin,
        uMax,
        vMin,
        vMax,
        minX,
        maxX,
        minY,
        maxY,
        zIndex,
      });
      this.maxStaticZIndex = zIndex;
    };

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
        addStaticSprite(
          sprite,
          staticEntry.uMin,
          staticEntry.uMax,
          staticEntry.vMin,
          staticEntry.vMax,
          staticEntry.minX,
          staticEntry.maxX,
          staticEntry.minY,
          staticEntry.maxY
        );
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
        addStaticSprite(
          sprite,
          staticEntry.uMin,
          staticEntry.uMax,
          staticEntry.vMin,
          staticEntry.vMax,
          staticEntry.minX,
          staticEntry.maxX,
          staticEntry.minY,
          staticEntry.maxY
        );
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
        addStaticSprite(
          sprite,
          staticEntry.uMin,
          staticEntry.uMax,
          staticEntry.vMin,
          staticEntry.vMax,
          staticEntry.minX,
          staticEntry.maxX,
          staticEntry.minY,
          staticEntry.maxY
        );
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
      addStaticSprite(
        sprite,
        staticEntry.uMin,
        staticEntry.uMax,
        staticEntry.vMin,
        staticEntry.vMax,
        staticEntry.minX,
        staticEntry.maxX,
        staticEntry.minY,
        staticEntry.maxY
      );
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
          addStaticSprite(
            sprite,
            entry.entity.uMin,
            entry.entity.uMax,
            entry.entity.vMin,
            entry.entity.vMax,
            qbBaked.drawX,
            qbBaked.drawX + qbBaked.worldWidth,
            qbBaked.drawY,
            qbBaked.drawY + qbBaked.worldHeight
          );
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
   * Renders the Base loading zone and active orange courier routes on `groundOverlayLayer`
   * (strictly below `shadowLayer` and `scene3DLayer` so routes naturally pass behind tall buildings).
   * Skips redrawing when neither the loading zone nor active routes/zoom changed.
   */
  syncGroundOverlays(
    loadingZone: BaseLoadingZoneSpec | null,
    routes: readonly (readonly Point[])[],
    invScale: number
  ): void {
    if (!this.isReady()) return;

    const qInv = Math.round(invScale * 200);
    let key = loadingZone
      ? `lz:${loadingZone.uMin},${loadingZone.uMax},${loadingZone.vMin},${loadingZone.vMax}`
      : 'lz:none';
    if (routes.length > 0) {
      key += `|s:${qInv}|r:`;
      for (let i = 0; i < routes.length; i++) {
        const r = routes[i];
        if (r.length < 2) continue;
        const first = r[0];
        const last = r[r.length - 1];
        key += `${r.length}:${Math.round(first.x)},${Math.round(first.y)}>${Math.round(last.x)},${Math.round(last.y)};`;
      }
    }

    if (key === this.lastGroundOverlayKey) {
      return;
    }
    this.lastGroundOverlayKey = key;

    const gfx = this.groundOverlayGfx;
    gfx.clear();

    // 1. Base loading zone (matches `drawBaseLoadingZone` visual design)
    if (loadingZone) {
      const p0 = isoToCanvas(loadingZone.uMin, loadingZone.vMin);
      const p1 = isoToCanvas(loadingZone.uMax, loadingZone.vMin);
      const p2 = isoToCanvas(loadingZone.uMax, loadingZone.vMax);
      const p3 = isoToCanvas(loadingZone.uMin, loadingZone.vMax);

      // Subtle translucent amber transfer bay fill
      gfx
        .moveTo(p0.x, p0.y)
        .lineTo(p1.x, p1.y)
        .lineTo(p2.x, p2.y)
        .lineTo(p3.x, p3.y)
        .closePath()
        .fill({ color: 0xf59e0b, alpha: 0.13 });

      // Dashed amber logistics zone border ([4, 3] dashes around all 4 isometric edges)
      const borderPts = [p0, p1, p2, p3];
      for (let e = 0; e < 4; e++) {
        const a = borderPts[e];
        const b = borderPts[(e + 1) & 3];
        this.traceDashedSegment(gfx, a.x, a.y, b.x, b.y, 4, 3);
      }
      gfx.stroke({
        color: 0xf59e0b,
        alpha: 0.72,
        width: 1.25,
        cap: 'round',
        join: 'round',
      });

      // Accent loading dock threshold strip flush against Base entrance (uMax edge)
      const dockIn0 = isoToCanvas(loadingZone.uMax - 3.2, loadingZone.vMin + 2.0);
      const dockIn1 = isoToCanvas(loadingZone.uMax - 0.6, loadingZone.vMin + 2.0);
      const dockIn2 = isoToCanvas(loadingZone.uMax - 0.6, loadingZone.vMax - 2.0);
      const dockIn3 = isoToCanvas(loadingZone.uMax - 3.2, loadingZone.vMax - 2.0);
      gfx
        .moveTo(dockIn0.x, dockIn0.y)
        .lineTo(dockIn1.x, dockIn1.y)
        .lineTo(dockIn2.x, dockIn2.y)
        .lineTo(dockIn3.x, dockIn3.y)
        .closePath()
        .fill({ color: 0xf97316, alpha: 0.34 });

      // Small directional chevron at bay center pointing toward Base entrance (+u)
      const tip = isoToCanvas(loadingZone.stopU + 2.4, loadingZone.stopV);
      const wingL = isoToCanvas(loadingZone.stopU - 1.6, loadingZone.stopV - 3.0);
      const wingR = isoToCanvas(loadingZone.stopU - 1.6, loadingZone.stopV + 3.0);
      gfx
        .moveTo(wingL.x, wingL.y)
        .lineTo(tip.x, tip.y)
        .lineTo(wingR.x, wingR.y)
        .stroke({
          color: 0xfbbf24,
          alpha: 0.78,
          width: 1.35,
          cap: 'round',
          join: 'round',
        });
    }

    // 2. Active courier routes (dark outer casing + bright orange inner line)
    let hasValidRoute = false;
    for (let i = 0; i < routes.length; i++) {
      if (routes[i].length >= 2) {
        hasValidRoute = true;
        break;
      }
    }

    if (hasValidRoute) {
      // Pass A: dark outer casing for all active routes in 1 batched stroke
      for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        if (route.length < 2) continue;
        gfx.moveTo(route[0].x, route[0].y);
        for (let p = 1; p < route.length; p++) {
          gfx.lineTo(route[p].x, route[p].y);
        }
      }
      gfx.stroke({
        color: 0x0f172a,
        alpha: 0.58,
        width: 4.2 * invScale,
        cap: 'round',
        join: 'round',
      });

      // Pass B: orange inner line for all active routes in 1 batched stroke
      for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        if (route.length < 2) continue;
        gfx.moveTo(route[0].x, route[0].y);
        for (let p = 1; p < route.length; p++) {
          gfx.lineTo(route[p].x, route[p].y);
        }
      }
      gfx.stroke({
        color: 0xf97316,
        alpha: 1,
        width: 2.1 * invScale,
        cap: 'round',
        join: 'round',
      });
    }
  }

  /**
   * Synchronizes all dynamic 3D entities (bike/scooter shelter, parked fleet vans, and active
   * couriers) inside `scene3DLayer` using reusable offscreen-canvas GPU sprite pools and exact
   * isometric `zIndex` interleaving with buildings, fences, trees, and QuickBox lockers.
   */
  syncDynamicEntities(input: PixiDynamicEntitiesInput): void {
    if (!this.isReady()) return;

    const { rack, parkedBikeIndices, parkedScooters, parkedVans, activeCouriers, invScale } = input;
    const spriteScale = Math.max(1, input.spriteScale);

    // 1. Base bike & scooter shelter (redrawn ONLY when parked bikes/scooters or depot changes)
    const r0 = isoToCanvas(rack.uMin, rack.vMin);
    const r1 = isoToCanvas(rack.uMax, rack.vMin);
    const r2 = isoToCanvas(rack.uMax, rack.vMax);
    const r3 = isoToCanvas(rack.uMin, rack.vMax);
    const rackMinX = Math.floor(Math.min(r0.x, r1.x, r2.x, r3.x) - 14);
    const rackMaxX = Math.ceil(Math.max(r0.x, r1.x, r2.x, r3.x) + 14);
    const rackMinY = Math.floor(Math.min(r0.y, r1.y, r2.y, r3.y) - 26);
    const rackMaxY = Math.ceil(Math.max(r0.y, r1.y, r2.y, r3.y) + 10);
    const rackWorldW = Math.max(1, rackMaxX - rackMinX);
    const rackWorldH = Math.max(1, rackMaxY - rackMinY);

    const bikeKey = parkedBikeIndices.join(',');
    const scooterKey = parkedScooters.map((s) => `${s.index}:${s.modelId}`).join(',');
    const rackStateKey = `${rack.id}|${rackMinX},${rackMinY}|b:${bikeKey}|s:${scooterKey}|sc:${spriteScale}`;

    this.bikeRackSlot = this.ensureDynamicSlot(
      this.bikeRackSlot,
      rackWorldW,
      rackWorldH,
      spriteScale
    );
    const rackSlot = this.bikeRackSlot;
    if (rackSlot.lastStateKey !== rackStateKey) {
      const rCtx = rackSlot.ctx;
      rCtx.setTransform(1, 0, 0, 1, 0, 0);
      rCtx.clearRect(0, 0, rackSlot.canvas.width, rackSlot.canvas.height);
      rCtx.save();
      rCtx.setTransform(
        spriteScale,
        0,
        0,
        spriteScale,
        -rackMinX * spriteScale,
        -rackMinY * spriteScale
      );
      drawBikeRackWithOptionalBike(rCtx, rack, parkedBikeIndices, parkedScooters);
      rCtx.restore();
      rackSlot.source.update();
      rackSlot.sprite.x = rackMinX;
      rackSlot.sprite.y = rackMinY;
      rackSlot.sprite.width = rackWorldW;
      rackSlot.sprite.height = rackWorldH;
      rackSlot.lastStateKey = rackStateKey;
      rackSlot.lastScene3DKey = null; // Force zIndex refresh
    }
    if (rackSlot.lastScene3DKey !== this.currentScene3DKey) {
      rackSlot.sprite.zIndex = this.computeDynamicZIndex(rack);
      rackSlot.lastScene3DKey = this.currentScene3DKey;
    }
    rackSlot.sprite.visible = true;

    // 2. Parked fleet vans on Base stalls P1–P8 (redrawn ONLY when a van's state/position changes)
    const activeParkedIndices = new Set<number>();
    for (let i = 0; i < parkedVans.length; i++) {
      const van = parkedVans[i];
      activeParkedIndices.add(van.vanIndex);

      const existing = this.parkedVanPool.get(van.vanIndex) ?? null;
      const slot = this.ensureDynamicSlot(
        existing,
        PARKED_VAN_WORLD_W,
        PARKED_VAN_WORLD_H,
        spriteScale
      );
      if (slot !== existing) {
        this.parkedVanPool.set(van.vanIndex, slot);
      }

      const vanStateKey = `${van.vanIndex}|${Math.round(van.x * 10)},${Math.round(van.y * 10)}|${Math.round(van.angle * 100)}|${van.condition}|${van.tier}|${spriteScale}`;
      if (slot.lastStateKey !== vanStateKey) {
        const vCtx = slot.ctx;
        vCtx.setTransform(1, 0, 0, 1, 0, 0);
        vCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
        vCtx.save();
        vCtx.setTransform(spriteScale, 0, 0, spriteScale, 0, 0);
        drawIsometricDeliveryVan(vCtx, {
          x: PARKED_VAN_ORIGIN_X,
          y: PARKED_VAN_ORIGIN_Y,
          angle: van.angle,
          wheelPhase: 0,
          condition: van.condition,
          tier: van.tier,
        });
        vCtx.restore();
        slot.source.update();
        slot.sprite.x = van.x - PARKED_VAN_ORIGIN_X;
        slot.sprite.y = van.y - PARKED_VAN_ORIGIN_Y;
        slot.sprite.width = PARKED_VAN_WORLD_W;
        slot.sprite.height = PARKED_VAN_WORLD_H;
        slot.lastStateKey = vanStateKey;
        slot.lastScene3DKey = null;
      }
      if (slot.lastScene3DKey !== this.currentScene3DKey) {
        slot.sprite.zIndex = this.computeDynamicZIndex({
          uMin: van.u - 5.0,
          uMax: van.u + 5.0,
          vMin: van.v - 9.6,
          vMax: van.v + 9.6,
        });
        slot.lastScene3DKey = this.currentScene3DKey;
      }
      slot.sprite.visible = true;
    }

    for (const [vanIndex, slot] of this.parkedVanPool.entries()) {
      if (!activeParkedIndices.has(vanIndex)) {
        slot.sprite.visible = false;
      }
    }

    // 3. Active couriers on route (<= 6 slots, each with its own small reusable GPU sprite)
    const visibleCourierSlots = new Set<number>();
    const qInv = Math.round(invScale * 100);

    for (let i = 0; i < activeCouriers.length; i++) {
      const c = activeCouriers[i];
      visibleCourierSlots.add(c.slotIndex);

      const existing = this.activeCourierPool.get(c.slotIndex) ?? null;
      const slot = this.ensureDynamicSlot(
        existing,
        ACTIVE_COURIER_WORLD_W,
        ACTIVE_COURIER_WORLD_H,
        spriteScale
      );
      if (slot !== existing) {
        this.activeCourierPool.set(c.slotIndex, slot);
      }

      const courierStateKey = `${c.vehicleType}|${Math.round(c.angle * 100)}|${Math.round(c.wheelPhase * 20)}|${c.withRider ? 1 : 0}|${c.isDelivering ? 1 : 0}|${c.cargoCount}/${c.cargoCapacity}|${c.condition ?? ''}|${c.tier ?? ''}|${c.scooterModelId ?? ''}|${qInv}|${spriteScale}`;
      if (slot.lastStateKey !== courierStateKey) {
        const cCtx = slot.ctx;
        cCtx.setTransform(1, 0, 0, 1, 0, 0);
        cCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
        cCtx.save();
        // Translate local world coordinates so entity (c.x, c.y) lands at (ORIGIN_X, ORIGIN_Y)
        cCtx.setTransform(
          spriteScale,
          0,
          0,
          spriteScale,
          (ACTIVE_COURIER_ORIGIN_X - c.x) * spriteScale,
          (ACTIVE_COURIER_ORIGIN_Y - c.y) * spriteScale
        );
        if (c.vehicleType === 'van') {
          drawIsometricDeliveryVan(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            wheelPhase: c.wheelPhase,
            isDelivering: c.isDelivering,
            condition: c.condition ?? 'used',
            tier: c.tier ?? 'standard',
            courierSlotIndex: c.slotIndex,
            cargoCount: c.cargoCount,
            cargoCapacity: c.cargoCapacity,
            invScale,
          });
        } else if (c.vehicleType === 'scooter') {
          drawIsometricScooter(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            withRider: c.withRider,
            wheelPhase: c.wheelPhase,
            modelId: c.scooterModelId ?? 'scooter_city',
            isDelivering: c.isDelivering,
            courierSlotIndex: c.slotIndex,
            cargoCount: c.cargoCount,
            cargoCapacity: c.cargoCapacity,
            invScale,
          });
        } else {
          drawIsometricBicycle(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            withRider: c.withRider,
            wheelPhase: c.wheelPhase,
            isDelivering: c.isDelivering,
            courierSlotIndex: c.slotIndex,
            cargoCount: c.cargoCount,
            cargoCapacity: c.cargoCapacity,
            invScale,
          });
        }
        cCtx.restore();
        slot.source.update();
        slot.lastStateKey = courierStateKey;
      }

      slot.sprite.x = c.x - ACTIVE_COURIER_ORIGIN_X;
      slot.sprite.y = c.y - ACTIVE_COURIER_ORIGIN_Y;
      slot.sprite.width = ACTIVE_COURIER_WORLD_W;
      slot.sprite.height = ACTIVE_COURIER_WORLD_H;
      slot.sprite.zIndex = this.computeDynamicZIndex({
        uMin: c.uMin,
        uMax: c.uMax,
        vMin: c.vMin,
        vMax: c.vMax,
      });
      slot.sprite.visible = true;
    }

    for (const [slotIndex, slot] of this.activeCourierPool.entries()) {
      if (!visibleCourierSlots.has(slotIndex)) {
        slot.sprite.visible = false;
      }
    }
  }

  /**
   * Hides GPU ground overlays and dynamic 3D entity sprites (used when switching to 2D footprint mode).
   */
  clearDynamicAndOverlays(): void {
    if (this.lastGroundOverlayKey !== null) {
      this.groundOverlayGfx.clear();
      this.lastGroundOverlayKey = null;
    }
    if (this.bikeRackSlot) {
      this.bikeRackSlot.sprite.visible = false;
    }
    for (const slot of this.parkedVanPool.values()) {
      slot.sprite.visible = false;
    }
    for (const slot of this.activeCourierPool.values()) {
      slot.sprite.visible = false;
    }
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
   * Releases all GPU textures, dynamic sprite pools, Graphics contexts, and removes the WebGL canvas.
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
    this.lastGroundOverlayKey = null;

    this.clearGroundLayer();
    this.clearScene3DLayers();
    this.clearDynamicPool();

    const overlayChildren = this.groundOverlayLayer.removeChildren();
    for (let i = 0; i < overlayChildren.length; i++) {
      overlayChildren[i].destroy({ children: true, context: true });
    }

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
        if (view && view.parentNode) {
          view.parentNode.removeChild(view);
        }
      }
    } else if (this.hostEl) {
      while (this.hostEl.firstChild) {
        this.hostEl.removeChild(this.hostEl.firstChild);
      }
    }

    this.hostEl = null;
  }

  private computeDynamicZIndex(box: {
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
  }): number {
    const eMinX = ISO_ORIGIN_X + box.uMin + box.vMin - ENTITY_OCCLUDER_MARGIN_X;
    const eMaxX = ISO_ORIGIN_X + box.uMax + box.vMax + ENTITY_OCCLUDER_MARGIN_X;
    const eMinY = ISO_ORIGIN_Y + (box.uMin - box.vMax) * 0.5 - ENTITY_OCCLUDER_MARGIN_TOP;
    const eMaxY = ISO_ORIGIN_Y + (box.uMax - box.vMin) * 0.5 + ENTITY_OCCLUDER_MARGIN_BOTTOM;

    let minFrontZIndex = Infinity;
    const items = this.staticDepthItems;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (
        item.maxX < eMinX ||
        item.minX > eMaxX ||
        item.maxY < eMinY ||
        item.minY > eMaxY
      ) {
        continue;
      }
      if (item.zIndex >= minFrontZIndex) continue;
      if (isIsoBoxBehind(box, item)) {
        minFrontZIndex = item.zIndex;
      }
    }

    // Monotonic fractional tie-breaker in [0.05, 0.95] so vehicles sort cleanly against each other
    const isoDepth = box.uMin + box.uMax - (box.vMin + box.vMax);
    const depthTie = 0.5 + Math.max(-0.45, Math.min(0.45, isoDepth / 9000));

    if (minFrontZIndex < Infinity) {
      return minFrontZIndex - 2 + depthTie;
    }
    return this.maxStaticZIndex + 10 + depthTie;
  }

  private ensureDynamicSlot(
    existing: DynamicSpriteSlot | null,
    worldWidth: number,
    worldHeight: number,
    scale: number
  ): DynamicSpriteSlot {
    if (
      existing &&
      existing.worldWidth === worldWidth &&
      existing.worldHeight === worldHeight &&
      Math.abs(existing.scale - scale) < 1e-4
    ) {
      return existing;
    }

    if (existing) {
      this.destroyDynamicSlot(existing);
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(worldWidth * scale));
    canvas.height = Math.max(1, Math.ceil(worldHeight * scale));
    const ctx = canvas.getContext('2d')!;
    const source = new CanvasSource({
      resource: canvas,
      scaleMode: 'linear',
      addressMode: 'clamp-to-edge',
      resolution: 1,
      autoGenerateMipmaps: false,
    });
    const texture = new Texture({ source });
    const sprite = new Sprite(texture);
    sprite.width = worldWidth;
    sprite.height = worldHeight;
    sprite.visible = false;
    this.scene3DLayer.addChild(sprite);

    return {
      canvas,
      ctx,
      source,
      texture,
      sprite,
      worldWidth,
      worldHeight,
      scale,
      lastStateKey: null,
      lastScene3DKey: null,
    };
  }

  private destroyDynamicSlot(slot: DynamicSpriteSlot): void {
    if (slot.sprite.parent) {
      slot.sprite.parent.removeChild(slot.sprite);
    }
    slot.sprite.destroy({ texture: true, textureSource: true });
    slot.canvas.width = 0;
    slot.canvas.height = 0;
  }

  private clearDynamicPool(): void {
    if (this.bikeRackSlot) {
      this.destroyDynamicSlot(this.bikeRackSlot);
      this.bikeRackSlot = null;
    }
    for (const slot of this.parkedVanPool.values()) {
      this.destroyDynamicSlot(slot);
    }
    this.parkedVanPool.clear();
    for (const slot of this.activeCourierPool.values()) {
      this.destroyDynamicSlot(slot);
    }
    this.activeCourierPool.clear();
  }

  private traceDashedSegment(
    gfx: Graphics,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    dashLen: number,
    gapLen: number
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const total = Math.hypot(dx, dy);
    if (total < 1e-4) return;
    const ux = dx / total;
    const uy = dy / total;
    let dist = 0;
    while (dist < total) {
      const segEnd = Math.min(total, dist + dashLen);
      gfx.moveTo(x0 + ux * dist, y0 + uy * dist);
      gfx.lineTo(x0 + ux * segEnd, y0 + uy * segEnd);
      dist = segEnd + gapLen;
    }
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

    // 2. Remove & destroy ONLY static sprites (keep pooled dynamic sprites mounted in scene3DLayer)
    for (let i = 0; i < this.staticSprites.length; i++) {
      const sp = this.staticSprites[i];
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ children: true, texture: false, textureSource: false });
    }
    this.staticSprites = [];
    this.staticDepthItems = [];
    this.maxStaticZIndex = 0;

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
