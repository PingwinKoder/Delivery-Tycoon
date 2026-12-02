import {
  Application,
  CanvasSource,
  Container,
  Graphics,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
  type TextureSource,
} from 'pixi.js';
import { translateStreetName } from '../i18n/translations';
import type { Building } from '../types/building';
import type { ScooterModelId, VanCondition, VanTier } from '../types/orders';
import type { Point } from '../types/roadGraph';
import type { DepthSortedEntity, ParcelLockerSlot } from './buildings';
import {
  type BaseBikeRackSpec,
  type BaseDepotSpec,
  type BaseLoadingZoneSpec,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ROUNDABOUTS,
  U_STREETS,
  V_STREETS,
  isPointInsideMap,
  isoToCanvas,
} from './cityMap';
import {
  type StaticScene3DItem,
  getSortedStaticSceneItems,
  isIsoBoxBehind,
  mergeEntitiesIntoBackToFrontOrder,
} from './cityRenderer/buildings';
import { INTERSECTIONS, STREET_LABEL_PLACEMENTS } from './cityRenderer/terrainAndRoads';
import type { SceneSpriteAtlas, StaticGroundBuffer, WorldViewBounds } from './cityRenderer/types';
import {
  type ParkedScooterRenderEntry,
  drawBikeRackWithOptionalBike,
  drawIsometricBicycle,
  drawIsometricDeliveryVan,
  drawIsometricScooter,
  drawQuickBoxActiveLocker,
  drawQuickBoxConstructionSite,
} from './courierRenderer';
import { computeDayNightLighting } from './dayNightCycle';
import type { SupportedLanguage } from './settingsSystem';

const DEFAULT_BACKGROUND_COLOR = 0x161b22;

// Occluder search window matched to full active courier sprite footprint (vehicle + floating cargo badge)
const ENTITY_OCCLUDER_MARGIN_X = 68;
const ENTITY_OCCLUDER_MARGIN_TOP = 74;
const ENTITY_OCCLUDER_MARGIN_BOTTOM = 30;

// Reusable offscreen sprite dimensions in world units for dynamic GPU pool
const PARKED_VAN_WORLD_W = 56;
const PARKED_VAN_WORLD_H = 48;
const PARKED_VAN_ORIGIN_X = 28;
const PARKED_VAN_ORIGIN_Y = 32;

// Generous margins keep >= 4px transparent padding around both vehicle & badge even at max invScale = 1.55
const ACTIVE_COURIER_WORLD_W = 136;
const ACTIVE_COURIER_WORLD_H = 104;
const ACTIVE_COURIER_ORIGIN_X = 68;
const ACTIVE_COURIER_ORIGIN_Y = 74;

// Quarter-resolution offscreen lightmap scale for 60-144 FPS even on mobile GPUs
const LIGHTMAP_SCALE = 0.25;
const MAX_DYNAMIC_SHADOW_LEN = 38;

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

type ShadowCaster =
  | {
      kind: 'quad';
      bx0: number;
      by0: number; // bBack
      bx1: number;
      by1: number; // bRight
      bx2: number;
      by2: number; // bFront
      bx3: number;
      by3: number; // bLeft
      height: number;
    }
  | {
      kind: 'segment';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      height: number;
    }
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      height: number;
    };

interface StaticLightPoint {
  x: number;
  y: number;
  radius: number;
  tint: number;
  alpha: number;
  bulbX: number;
  bulbY: number;
  bulbRadius: number;
  bulbTint: number;
  kind: 'street' | 'lamp' | 'gazebo' | 'quickbox' | 'window';
}

function hashStringDeterministic(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstepUnit(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Generates deterministic roadside streetlight positions along major avenues and local streets,
 * keeping clear of intersections and roundabouts (with 4 dedicated perimeter lights per roundabout).
 */
function buildCityStreetLightSources(): StaticLightPoint[] {
  const lights: StaticLightPoint[] = [];

  const isNearIntersectionOrRoundabout = (u: number, v: number): boolean => {
    for (let i = 0; i < ROUNDABOUTS.length; i++) {
      const rb = ROUNDABOUTS[i];
      if (Math.hypot(u - rb.u, v - rb.v) < rb.outerSidewalkRadius + 18) {
        return true;
      }
    }
    for (let i = 0; i < INTERSECTIONS.length; i++) {
      const ix = INTERSECTIONS[i];
      if (Math.abs(u - ix.u) < 44 && Math.abs(v - ix.v) < 44) {
        return true;
      }
    }
    return false;
  };

  const allStreets = [...U_STREETS, ...V_STREETS];
  let idx = 0;

  for (let si = 0; si < allStreets.length; si++) {
    const street = allStreets[si];
    const isAvenue = street.kind === 'avenue';
    const step = isAvenue ? 142 : 158;
    const sideOffset = street.asphaltWidth * 0.5 + street.sidewalkWidth * 0.45;
    const radius = isAvenue ? 96 : 78;
    const tint = isAvenue ? 0xffe2a8 : 0xffd58a;
    const alpha = isAvenue ? 0.94 : 0.84;
    const bulbH = isAvenue ? 14 : 11;

    for (let sp = 0; sp < street.spans.length; sp++) {
      const [sMin, sMax] = street.spans[sp];
      for (let along = sMin + 48; along <= sMax - 48; along += step) {
        const sideSign = idx % 2 === 0 ? 1 : -1;
        idx += 1;

        const u = street.axis === 'u' ? street.coord + sideSign * sideOffset : along;
        const v = street.axis === 'u' ? along : street.coord + sideSign * sideOffset;
        const pt = isoToCanvas(u, v);
        if (!isPointInsideMap(pt, 24)) continue;
        if (isNearIntersectionOrRoundabout(u, v)) continue;

        lights.push({
          x: pt.x,
          y: pt.y,
          radius,
          tint,
          alpha,
          bulbX: pt.x,
          bulbY: pt.y - bulbH,
          bulbRadius: isAvenue ? 15 : 12,
          bulbTint: 0xffe8b5,
          kind: 'street',
        });
      }
    }
  }

  // 4 symmetrical perimeter lamps around each roundabout
  for (let i = 0; i < ROUNDABOUTS.length; i++) {
    const rb = ROUNDABOUTS[i];
    const rDist = rb.outerSidewalkRadius - 4;
    for (let k = 0; k < 4; k++) {
      const a = (k + 0.5) * (Math.PI * 0.5);
      const pt = isoToCanvas(rb.u + Math.cos(a) * rDist, rb.v + Math.sin(a) * rDist);
      if (!isPointInsideMap(pt, 20)) continue;
      lights.push({
        x: pt.x,
        y: pt.y,
        radius: 92,
        tint: 0xffe2a8,
        alpha: 0.92,
        bulbX: pt.x,
        bulbY: pt.y - 14,
        bulbRadius: 15,
        bulbTint: 0xffe8b5,
        kind: 'street',
      });
    }
  }

  return lights;
}

/**
 * Manages the PixiJS v8 (WebGL 2D) GPU stage mounted underneath the interactive 2D overlay
 * canvas in `MapCanvas.tsx`.
 *
 * Layer hierarchy (back-to-front):
 *  1. `groundLayer`        — tiled static city terrain & road network (`StaticGroundBuffer`)
 *  2. `groundOverlayLayer` — Base loading zone & active orange courier routes
 *  3. `streetLabelsLayer`  — baked GPU street name plaques (naturally occluded by tall buildings)
 *  4. `shadowLayer`        — single-draw-call batched dynamic sun/moon cast shadows for all objects
 *  5. `scene3DLayer`       — sortableChildren Z-interleaved buildings, fences, props, QuickBoxes & vehicles
 *  6. `dynamicLayer`       — optional post-3D dynamic layer
 *  + screen-space `lightmapSprite` (`blendMode = 'multiply'`) on `app.stage` above `worldContainer`
 *  + `lightingLayer` (world-synced additive bloom highlights above `lightmapSprite`: lamp bulbs, headlights, taillights, warm windows)
 */
export class PixiCityStage {
  readonly worldContainer: Container;
  readonly groundLayer: Container;
  readonly groundOverlayLayer: Container;
  readonly streetLabelsLayer: Container;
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

  // Street labels GPU cache (rebuilt strictly on language or labelScale change)
  private streetLabelSprites: Sprite[] = [];
  private ownedStreetLabelCanvases: HTMLCanvasElement[] = [];
  private currentStreetLabelsLanguage: SupportedLanguage | null = null;
  private currentStreetLabelsScale = 1;
  private lastStreetLabelsInvScaleKey = -1;

  // Dynamic sun/moon shadow system (1 GPU draw call, rebuilt strictly when quantized shadow vector changes)
  private shadowGfx: Graphics;
  private shadowCasters: ShadowCaster[] = [];
  private lastShadowKey: string | null = null;
  private lightingEnabled = true;

  // Night lighting system (1/4-screen RenderTexture multiply lightmap + pooled additive bloom)
  private radialGlowCanvas: HTMLCanvasElement | null = null;
  private radialGlowTexture: Texture | null = null;
  private headlightConeCanvas: HTMLCanvasElement | null = null;
  private headlightConeTexture: Texture | null = null;
  private lightmapRT: RenderTexture | null = null;
  private lightmapSprite: Sprite | null = null;
  private lightmapScene: Container;
  private lightmapGlowPool: Sprite[] = [];
  private lightmapConePool: Sprite[] = [];
  private bloomGlowPool: Sprite[] = [];
  private lightmapRtW = 0;
  private lightmapRtH = 0;

  private streetLights: StaticLightPoint[] | null = null;
  private sceneStaticLights: StaticLightPoint[] = [];
  private buildingWindowLights: StaticLightPoint[] = [];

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
  private cachedRackRef: BaseBikeRackSpec | null = null;
  private cachedRackId: string | null = null;
  private cachedRackBounds = { minX: 0, minY: 0, worldW: 1, worldH: 1 };
  private parkedVanPool = new Map<number, DynamicSpriteSlot>();
  private activeCourierPool = new Map<number, DynamicSpriteSlot>();

  // Reusable scratch collections to avoid per-frame GC allocations
  private reusableActiveParkedIndices = new Set<number>();
  private reusableVisibleCourierSlots = new Set<number>();
  private reusableNearbyStatic: StaticDepthMeta[] = [];
  private reusableFrontStatic: StaticDepthMeta[] = [];
  private reusableClearColor: [number, number, number, number] = [1, 1, 1, 1];

  constructor() {
    this.worldContainer = new Container({ label: 'worldContainer' });
    this.groundLayer = new Container({ label: 'groundLayer' });
    this.groundOverlayLayer = new Container({ label: 'groundOverlayLayer' });
    this.streetLabelsLayer = new Container({ label: 'streetLabelsLayer' });
    this.streetLabelsLayer.visible = false;
    this.shadowLayer = new Container({ label: 'shadowLayer' });
    this.scene3DLayer = new Container({ label: 'scene3DLayer' });
    this.scene3DLayer.sortableChildren = true;
    this.dynamicLayer = new Container({ label: 'dynamicLayer' });
    this.lightingLayer = new Container({ label: 'lightingLayer' });
    this.lightingLayer.visible = false;

    this.groundOverlayGfx = new Graphics();
    this.groundOverlayLayer.addChild(this.groundOverlayGfx);

    this.shadowGfx = new Graphics();
    this.shadowLayer.addChild(this.shadowGfx);

    this.lightmapScene = new Container({ label: 'lightmapScene' });

    this.worldContainer.addChild(
      this.groundLayer,
      this.groundOverlayLayer,
      this.streetLabelsLayer,
      this.shadowLayer,
      this.scene3DLayer,
      this.dynamicLayer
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

    // Initialize procedural night lighting textures & quarter-resolution screen lightmap
    this.initLightingResources(this.lastWidth, this.lastHeight);
    if (this.lightmapSprite) {
      app.stage.addChild(this.lightmapSprite);
    }
    // Mount additive bloom layer above the multiply lightmap so lamp bulbs & red taillights shine crisply
    app.stage.addChild(this.lightingLayer);

    this.app = app;
    this.ready = true;
    this.initializing = false;
    console.info('[PixiCityStage] Active renderer: PixiJS WebGL');

    // Apply any viewport resize that occurred while `app.init` was pending
    if (
      this.lastWidth !== safeW ||
      this.lastHeight !== safeH ||
      Math.abs(this.lastResolution - safeRes) > 1e-4
    ) {
      app.renderer.resolution = this.lastResolution;
      app.renderer.resize(this.lastWidth, this.lastHeight);
      this.ensureLightmapSize(this.lastWidth, this.lastHeight);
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
   * Enables or disables day/night lighting & dynamic shadows (disabled in 2D footprintOnly mode
   * so 2D footprints always remain bright and unobstructed).
   */
  setLightingEnabled(enabled: boolean): void {
    this.lightingEnabled = enabled;
    if (!enabled) {
      if (this.lightmapSprite) {
        this.lightmapSprite.visible = false;
      }
      this.lightingLayer.visible = false;
      this.shadowGfx.clear();
      this.lastShadowKey = null;
    }
  }

  /**
   * Uploads all static ground tiles from `StaticGroundBuffer` onto GPU textures when `key` changes,
   * releasing previous GPU textures to prevent VRAM leaks.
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
   * Renders baked street name plaques on `streetLabelsLayer` (strictly below `shadowLayer` and
   * `scene3DLayer` so tall buildings naturally occlude street labels).
   */
  syncStreetLabels(
    visible: boolean,
    language: SupportedLanguage,
    invScale: number,
    labelScale: number
  ): void {
    if (!this.isReady()) return;

    this.streetLabelsLayer.visible = visible;
    if (!visible) return;

    const safeScale = Math.max(1, labelScale);
    const needsRebuild =
      this.streetLabelSprites.length === 0 ||
      this.currentStreetLabelsLanguage !== language ||
      Math.abs(this.currentStreetLabelsScale - safeScale) > 1e-4;

    if (needsRebuild) {
      this.clearStreetLabelsLayer();

      const measureCanvas = document.createElement('canvas');
      measureCanvas.width = 4;
      measureCanvas.height = 4;
      const measureCtx = measureCanvas.getContext('2d');
      const widthCache = new Map<string, number>();

      for (let i = 0; i < STREET_LABEL_PLACEMENTS.length; i++) {
        const label = STREET_LABEL_PLACEMENTS[i];
        const displayName = translateStreetName(language, label.name);
        const isAvenue = label.kind === 'avenue';
        const isAccess = label.kind === 'access';
        const fontSize = isAvenue ? 11.5 : isAccess ? 8.6 : 10;
        const fontStr = `${isAvenue ? 700 : 600} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;

        const wKey = `${label.kind}|${displayName}`;
        let textWidth = widthCache.get(wKey);
        if (textWidth === undefined) {
          if (measureCtx) {
            measureCtx.font = fontStr;
            textWidth = measureCtx.measureText(displayName).width;
          } else {
            textWidth = displayName.length * fontSize * 0.6;
          }
          widthCache.set(wKey, textWidth);
        }

        const padX = isAccess ? 4.4 : 6;
        const padY = isAccess ? 1.9 : 2.6;
        const boxW = textWidth + padX * 2;
        const boxH = fontSize + padY * 2;
        const radius = isAccess ? 2.8 : 3.5;

        const worldW = Math.ceil(boxW + 4);
        const worldH = Math.ceil(boxH + 4);
        const pxW = Math.max(1, Math.ceil(worldW * safeScale));
        const pxH = Math.max(1, Math.ceil(worldH * safeScale));

        const lblCanvas = document.createElement('canvas');
        lblCanvas.width = pxW;
        lblCanvas.height = pxH;
        const lCtx = lblCanvas.getContext('2d');
        if (!lCtx) continue;

        lCtx.save();
        lCtx.setTransform(safeScale, 0, 0, safeScale, pxW * 0.5, pxH * 0.5);
        lCtx.textAlign = 'center';
        lCtx.textBaseline = 'middle';
        lCtx.font = fontStr;

        lCtx.fillStyle = isAvenue
          ? 'rgba(15, 23, 42, 0.78)'
          : isAccess
            ? 'rgba(15, 23, 42, 0.58)'
            : 'rgba(15, 23, 42, 0.66)';
        lCtx.beginPath();
        lCtx.roundRect(-boxW * 0.5, -boxH * 0.5, boxW, boxH, radius);
        lCtx.fill();

        lCtx.strokeStyle = isAvenue
          ? 'rgba(250, 204, 21, 0.45)'
          : isAccess
            ? 'rgba(203, 213, 225, 0.22)'
            : 'rgba(226, 232, 240, 0.25)';
        lCtx.lineWidth = 1;
        lCtx.stroke();

        lCtx.fillStyle = isAvenue ? '#fef9c3' : isAccess ? '#e2e8f0' : '#f1f5f9';
        lCtx.fillText(displayName, 0, 0.5);
        lCtx.restore();

        const source = new CanvasSource({
          resource: lblCanvas,
          scaleMode: 'linear',
          addressMode: 'clamp-to-edge',
          resolution: 1,
          autoGenerateMipmaps: false,
        });
        const texture = new Texture({ source });
        const sprite = new Sprite(texture);
        sprite.anchor.set(0.5, 0.5);
        sprite.position.set(label.x, label.y);
        sprite.rotation = label.angle;
        sprite.scale.set(invScale / safeScale);

        this.streetLabelsLayer.addChild(sprite);
        this.streetLabelSprites.push(sprite);
        this.ownedStreetLabelCanvases.push(lblCanvas);
      }

      measureCanvas.width = 0;
      measureCanvas.height = 0;
      this.currentStreetLabelsLanguage = language;
      this.currentStreetLabelsScale = safeScale;
      this.lastStreetLabelsInvScaleKey = Math.round(invScale * 200);
      return;
    }

    const qInv = Math.round(invScale * 200);
    if (qInv !== this.lastStreetLabelsInvScaleKey) {
      const spriteScale = invScale / this.currentStreetLabelsScale;
      for (let i = 0; i < this.streetLabelSprites.length; i++) {
        this.streetLabelSprites[i].scale.set(spriteScale);
      }
      this.lastStreetLabelsInvScaleKey = qInv;
    }
  }

  /**
   * Synchronizes `scene3DLayer` (all back-to-front sorted static 3D sprites from `SceneSpriteAtlas`
   * interleaved with owned QuickBox lockers), collects dynamic `shadowCasters` for ALL static
   * objects, and extracts static night light sources (park lamps, gazebos, QuickBoxes & building windows).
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

    if (!this.streetLights) {
      this.streetLights = buildCityStreetLightSources();
    }

    const staticItems = getSortedStaticSceneItems(buildings);

    // 1. Collect lightweight shadow caster descriptors & static night lights from all static 3D objects
    const casters: ShadowCaster[] = [];
    const sceneLights: StaticLightPoint[] = [];
    const windowLights: StaticLightPoint[] = [];

    for (let i = 0; i < staticItems.length; i++) {
      const entry = staticItems[i];
      if (entry.kind === 'building') {
        const b = entry.item.building;
        const p = entry.item.prism;
        casters.push({
          kind: 'quad',
          bx0: p.bBack.x,
          by0: p.bBack.y,
          bx1: p.bRight.x,
          by1: p.bRight.y,
          bx2: p.bFront.x,
          by2: p.bFront.y,
          bx3: p.bLeft.x,
          by3: p.bLeft.y,
          height: b.height,
        });

        // Warm illuminated windows on ~35% of residential homes/blocks + civic/commercial landmarks
        const isCivicLandmark =
          b.typ === 'dworzec' ||
          b.typ === 'kawiarnia' ||
          b.typ === 'przychodnia' ||
          b.typ === 'sklep' ||
          b.typ === 'stacja_paliw';
        const isResidential =
          b.typ === 'dom' ||
          b.typ === 'blok_maly' ||
          b.typ === 'blok_sredni' ||
          b.typ === 'blok_wysoki';
        if (isCivicLandmark || isResidential) {
          const h = hashStringDeterministic(b.id);
          if (isCivicLandmark || h % 100 < 36) {
            const zMid = Math.min(b.height * 0.52, Math.max(8, b.height * 0.44));
            const leftX = (p.bLeft.x + p.bFront.x) * 0.5;
            const leftY = (p.bLeft.y + p.bFront.y) * 0.5 - zMid;
            const rightX = (p.bFront.x + p.bRight.x) * 0.5;
            const rightY = (p.bFront.y + p.bRight.y) * 0.5 - zMid;
            const glowR = isCivicLandmark ? 44 : b.typ === 'dom' ? 28 : 36;
            const tint = isCivicLandmark ? 0xffd78a : 0xffc66d;
            const alpha = isCivicLandmark ? 0.62 : 0.50;

            if (isCivicLandmark || (h & 1) === 0) {
              windowLights.push({
                x: leftX,
                y: leftY,
                radius: glowR,
                tint,
                alpha,
                bulbX: leftX,
                bulbY: leftY,
                bulbRadius: isCivicLandmark ? 14 : 10,
                bulbTint: 0xffd888,
                kind: 'window',
              });
            }
            if (isCivicLandmark || (h & 2) === 0) {
              windowLights.push({
                x: rightX,
                y: rightY,
                radius: glowR,
                tint,
                alpha: alpha * 0.9,
                bulbX: rightX,
                bulbY: rightY,
                bulbRadius: isCivicLandmark ? 13 : 9,
                bulbTint: 0xffd888,
                kind: 'window',
              });
            }
          }
        }
        continue;
      }

      if (entry.kind === 'fenceSegment') {
        const p = entry.segment.prism;
        casters.push({
          kind: 'quad',
          bx0: p.bBack.x,
          by0: p.bBack.y,
          bx1: p.bRight.x,
          by1: p.bRight.y,
          bx2: p.bFront.x,
          by2: p.bFront.y,
          bx3: p.bLeft.x,
          by3: p.bLeft.y,
          height: entry.segment.height,
        });
        continue;
      }

      if (entry.kind === 'fencePost') {
        const p = entry.post.prism;
        casters.push({
          kind: 'quad',
          bx0: p.bBack.x,
          by0: p.bBack.y,
          bx1: p.bRight.x,
          by1: p.bRight.y,
          bx2: p.bFront.x,
          by2: p.bFront.y,
          bx3: p.bLeft.x,
          by3: p.bLeft.y,
          height: entry.post.height,
        });
        continue;
      }

      // Urban props: trees, gazebos, pergolas, fountains, stalls, booths, fences, benches, lamps
      const prop = entry.prop;
      if (prop.propKind === 'parkFenceSegment' || prop.propKind === 'sportsMeshFenceSegment') {
        const p1 = isoToCanvas(prop.u1, prop.v1);
        const p2 = isoToCanvas(prop.u2, prop.v2);
        casters.push({
          kind: 'segment',
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          height: prop.height,
        });
      } else if (prop.propKind === 'parkFencePost') {
        const c = isoToCanvas(prop.u, prop.v);
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: prop.isGatePost ? 2.6 : 1.8,
          ry: prop.isGatePost ? 1.4 : 1.0,
          height: prop.height,
        });
      } else if (prop.propKind === 'tree') {
        const c = isoToCanvas(prop.u, prop.v);
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: prop.crownRadius * 1.12,
          ry: prop.crownRadius * 0.55,
          height: prop.height * 0.72,
        });
      } else if (prop.propKind === 'parkGazebo') {
        const c = isoToCanvas(prop.u, prop.v);
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: prop.radius * 1.44,
          ry: prop.radius * 0.72,
          height: prop.height * 0.85,
        });
        sceneLights.push({
          x: c.x,
          y: c.y - 6,
          radius: 74,
          tint: 0xffd78a,
          alpha: 0.86,
          bulbX: c.x,
          bulbY: c.y - 14,
          bulbRadius: 15,
          bulbTint: 0xffe4a3,
          kind: 'gazebo',
        });
      } else if (prop.propKind === 'fountain') {
        const c = isoToCanvas(prop.u, prop.v);
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: prop.radius * 1.38,
          ry: prop.radius * 0.69,
          height: 14,
        });
      } else if (prop.propKind === 'lamp') {
        const c = isoToCanvas(prop.u, prop.v);
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: 2.2,
          ry: 1.2,
          height: prop.height * 0.65,
        });
        sceneLights.push({
          x: c.x,
          y: c.y - prop.height * 0.25,
          radius: 76,
          tint: 0xffd996,
          alpha: 0.92,
          bulbX: c.x,
          bulbY: c.y - prop.height - 1.5,
          bulbRadius: 14,
          bulbTint: 0xffebba,
          kind: 'lamp',
        });
      } else if (
        prop.propKind === 'woodenPergola' ||
        prop.propKind === 'marketStall' ||
        prop.propKind === 'foodBooth' ||
        prop.propKind === 'bench'
      ) {
        const bBack = isoToCanvas(prop.uMin, prop.vMax);
        const bRight = isoToCanvas(prop.uMax, prop.vMax);
        const bFront = isoToCanvas(prop.uMax, prop.vMin);
        const bLeft = isoToCanvas(prop.uMin, prop.vMin);
        const propH = prop.propKind === 'bench' ? 4.5 : prop.height;
        casters.push({
          kind: 'quad',
          bx0: bBack.x,
          by0: bBack.y,
          bx1: bRight.x,
          by1: bRight.y,
          bx2: bFront.x,
          by2: bFront.y,
          bx3: bLeft.x,
          by3: bLeft.y,
          height: propH,
        });
      } else {
        const c = isoToCanvas(prop.u, prop.v);
        const rBase = Math.max(3.5, Math.min(10, (prop.uMax - prop.uMin + prop.vMax - prop.vMin) * 0.28));
        casters.push({
          kind: 'ellipse',
          cx: c.x,
          cy: c.y,
          rx: rBase * 1.1,
          ry: rBase * 0.56,
          height: prop.height * 0.7,
        });
      }
    }

    // Add shadow casters & subtle screen glow for owned QuickBox lockers
    for (let i = 0; i < quickBoxItems.length; i++) {
      const qb = quickBoxItems[i];
      const r = qb.slot.lockerRect;
      const bBack = isoToCanvas(r.uMin, r.vMax);
      const bRight = isoToCanvas(r.uMax, r.vMax);
      const bFront = isoToCanvas(r.uMax, r.vMin);
      const bLeft = isoToCanvas(r.uMin, r.vMin);
      casters.push({
        kind: 'quad',
        bx0: bBack.x,
        by0: bBack.y,
        bx1: bRight.x,
        by1: bRight.y,
        bx2: bFront.x,
        by2: bFront.y,
        bx3: bLeft.x,
        by3: bLeft.y,
        height: 19,
      });

      if (qb.status === 'active') {
        const qc = isoToCanvas((r.uMin + r.uMax) * 0.5, (r.vMin + r.vMax) * 0.5);
        sceneLights.push({
          x: qc.x,
          y: qc.y - 6,
          radius: 56,
          tint: 0xa5dcff,
          alpha: 0.74,
          bulbX: qc.x,
          bulbY: qc.y - 10,
          bulbRadius: 11,
          bulbTint: 0xfde68a,
          kind: 'quickbox',
        });
      }
    }

    this.shadowCasters = casters;
    this.sceneStaticLights = sceneLights;
    this.buildingWindowLights = windowLights;
    this.lastShadowKey = null; // Force dynamic shadow refresh on next updateDayNightLighting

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
   * Updates dynamic sun/moon shadows for ALL static objects (rebuilt only when quantized shadow
   * vector changes) and renders the quarter-resolution `multiply` night lightmap + subtle `add`
   * bloom highlights (skipped at 0 ms cost during full daylight).
   */
  updateDayNightLighting(
    gameMinutes: number,
    activeCouriers: readonly PixiActiveCourierInput[],
    baseDepot: BaseDepotSpec,
    viewBounds: WorldViewBounds,
    vw: number,
    vh: number,
    camX: number,
    camY: number,
    effectiveZoom: number
  ): void {
    if (!this.isReady() || !this.app) return;

    if (!this.lightingEnabled) {
      if (this.lightmapSprite) {
        this.lightmapSprite.visible = false;
      }
      this.lightingLayer.visible = false;
      return;
    }

    const state = computeDayNightLighting(gameMinutes);

    // 1. Dynamic cast shadows (rebuilt strictly when quantized shadow vector/alpha changes)
    this.rebuildDynamicShadows(state.shadowDx, state.shadowDy, state.shadowAlpha);

    // 2. Zero-cost fast path during full bright daylight
    if (state.isFullDaylight) {
      if (this.lightmapSprite) {
        this.lightmapSprite.visible = false;
      }
      this.lightingLayer.visible = false;
      return;
    }

    if (!this.lightmapRT || !this.lightmapSprite || !this.radialGlowTexture || !this.headlightConeTexture) {
      return;
    }

    this.ensureLightmapSize(vw, vh);

    let glowIdx = 0;
    let coneIdx = 0;
    let bloomIdx = 0;

    const pushLightmapGlow = (
      x: number,
      y: number,
      radius: number,
      tint: number,
      alpha: number
    ) => {
      if (alpha <= 0.01) return;
      if (
        x + radius < viewBounds.minX ||
        x - radius > viewBounds.maxX ||
        y + radius < viewBounds.minY ||
        y - radius > viewBounds.maxY
      ) {
        return;
      }
      const sp = this.getPooledSprite(this.lightmapGlowPool, this.lightmapScene, this.radialGlowTexture!, 0.5, 0.5, glowIdx++);
      const diameter = radius * 2;
      sp.position.set(x, y);
      sp.width = diameter;
      sp.height = diameter;
      sp.tint = tint;
      sp.alpha = alpha;
      sp.visible = true;
    };

    const pushBloomGlow = (
      x: number,
      y: number,
      radius: number,
      tint: number,
      alpha: number
    ) => {
      if (alpha <= 0.01) return;
      if (
        x + radius < viewBounds.minX ||
        x - radius > viewBounds.maxX ||
        y + radius < viewBounds.minY ||
        y - radius > viewBounds.maxY
      ) {
        return;
      }
      const sp = this.getPooledSprite(this.bloomGlowPool, this.lightingLayer, this.radialGlowTexture!, 0.5, 0.5, bloomIdx++);
      const diameter = radius * 2;
      sp.position.set(x, y);
      sp.width = diameter;
      sp.height = diameter;
      sp.tint = tint;
      sp.alpha = alpha;
      sp.visible = true;
    };

    const pushHeadlightCone = (
      x: number,
      y: number,
      angle: number,
      length: number,
      width: number,
      tint: number,
      alpha: number
    ) => {
      if (alpha <= 0.01) return;
      const cullR = length + 20;
      if (
        x + cullR < viewBounds.minX ||
        x - cullR > viewBounds.maxX ||
        y + cullR < viewBounds.minY ||
        y - cullR > viewBounds.maxY
      ) {
        return;
      }
      const sp = this.getPooledSprite(this.lightmapConePool, this.lightmapScene, this.headlightConeTexture!, 0.05, 0.5, coneIdx++);
      sp.position.set(x, y);
      sp.rotation = angle;
      sp.width = length;
      sp.height = width;
      sp.tint = tint;
      sp.alpha = alpha;
      sp.visible = true;
    };

    const nightInt = state.nightLightsIntensity;
    const winAlpha = state.warmWindowAlpha;

    if (nightInt > 0.01) {
      const bloomScale = 0.22 * nightInt;

      // 2a. Roadside street lamps
      const streets = this.streetLights;
      if (streets) {
        for (let i = 0; i < streets.length; i++) {
          const lt = streets[i];
          pushLightmapGlow(lt.x, lt.y, lt.radius, lt.tint, lt.alpha * nightInt);
          pushBloomGlow(lt.bulbX, lt.bulbY, lt.bulbRadius, lt.bulbTint, bloomScale);
        }
      }

      // 2b. Park lamps, gazebo lights, and active QuickBox kiosks
      const sceneLights = this.sceneStaticLights;
      for (let i = 0; i < sceneLights.length; i++) {
        const lt = sceneLights[i];
        pushLightmapGlow(lt.x, lt.y, lt.radius, lt.tint, lt.alpha * nightInt);
        pushBloomGlow(
          lt.bulbX,
          lt.bulbY,
          lt.bulbRadius,
          lt.bulbTint,
          lt.kind === 'quickbox' ? bloomScale * 0.85 : bloomScale
        );
      }

      // 2c. Base yard warm working floodlights (loading zone + fleet parking lot)
      const lzPt = isoToCanvas(baseDepot.loadingZone.stopU, baseDepot.loadingZone.stopV);
      pushLightmapGlow(lzPt.x, lzPt.y - 6, 118, 0xffe4ad, 0.96 * nightInt);
      pushBloomGlow(lzPt.x, lzPt.y - 16, 18, 0xffebba, bloomScale * 1.1);

      const parkCenter = isoToCanvas(
        (baseDepot.parking.uMin + baseDepot.parking.uMax) * 0.5,
        (baseDepot.parking.vMin + baseDepot.parking.vMax) * 0.5
      );
      pushLightmapGlow(parkCenter.x, parkCenter.y - 4, 98, 0xffd996, 0.82 * nightInt);
      pushBloomGlow(parkCenter.x, parkCenter.y - 12, 14, 0xffe5a8, bloomScale * 0.85);

      // 2d. Active courier directional headlight cones + front/rear vehicle lights
      for (let i = 0; i < activeCouriers.length; i++) {
        const c = activeCouriers[i];
        const cosA = Math.cos(c.angle);
        const sinA = Math.sin(c.angle);
        const isVan = c.vehicleType === 'van';
        const isScooter = c.vehicleType === 'scooter';

        const frontOff = isVan ? 11 : isScooter ? 6.5 : 5;
        const rearOff = isVan ? 10 : isScooter ? 5.5 : 4.5;
        const zOff = isVan ? 5.5 : 4.5;

        const hx = c.x + cosA * frontOff;
        const hy = c.y + sinA * frontOff - zOff;
        const rx = c.x - cosA * rearOff;
        const ry = c.y - sinA * rearOff - zOff;

        const coneLen = isVan ? 104 : isScooter ? 72 : 48;
        const coneW = isVan ? 58 : isScooter ? 40 : 28;
        const coneAlpha = (isVan ? 0.98 : isScooter ? 0.88 : 0.72) * nightInt;

        pushHeadlightCone(hx, hy, c.angle, coneLen, coneW, 0xfff4d6, coneAlpha);
        // Subtle ambient pool right under the vehicle so its cartoon bodywork stays crisp at night
        pushLightmapGlow(c.x, c.y - 4, isVan ? 30 : 20, 0xffe8ba, 0.52 * nightInt);

        // Front bright headlight dot + red taillight bloom
        pushBloomGlow(hx, hy, isVan ? 9.5 : 6.5, 0xfff8df, bloomScale * 1.45);
        pushBloomGlow(rx, ry, isVan ? 7.5 : 5.2, 0xff3b30, bloomScale * 1.25);
      }
    }

    // 2e. Subtle warm illuminated building windows
    if (winAlpha > 0.01) {
      const winBloom = 0.16 * winAlpha;
      const windows = this.buildingWindowLights;
      for (let i = 0; i < windows.length; i++) {
        const w = windows[i];
        pushLightmapGlow(w.x, w.y, w.radius, w.tint, w.alpha * winAlpha);
        pushBloomGlow(w.bulbX, w.bulbY, w.bulbRadius, w.bulbTint, winBloom);
      }
    }

    // Hide unused pooled sprites from previous frame
    for (let i = glowIdx; i < this.lightmapGlowPool.length; i++) {
      this.lightmapGlowPool[i].visible = false;
    }
    for (let i = coneIdx; i < this.lightmapConePool.length; i++) {
      this.lightmapConePool[i].visible = false;
    }
    for (let i = bloomIdx; i < this.bloomGlowPool.length; i++) {
      this.bloomGlowPool[i].visible = false;
    }

    // Transform offscreen lightmap scene at 1/4 screen scale synchronized with camera
    this.lightmapScene.scale.set(effectiveZoom * LIGHTMAP_SCALE, effectiveZoom * LIGHTMAP_SCALE);
    this.lightmapScene.position.set(
      (vw * 0.5 - camX * effectiveZoom) * LIGHTMAP_SCALE,
      (vh * 0.5 - camY * effectiveZoom) * LIGHTMAP_SCALE
    );

    this.reusableClearColor[0] = state.ambientR;
    this.reusableClearColor[1] = state.ambientG;
    this.reusableClearColor[2] = state.ambientB;
    this.reusableClearColor[3] = 1;

    this.app.renderer.render({
      container: this.lightmapScene,
      target: this.lightmapRT,
      clear: true,
      clearColor: this.reusableClearColor,
    });

    this.lightmapSprite.position.set(0, 0);
    this.lightmapSprite.width = this.lightmapRtW / LIGHTMAP_SCALE;
    this.lightmapSprite.height = this.lightmapRtH / LIGHTMAP_SCALE;
    this.lightmapSprite.visible = true;
    this.lightingLayer.visible = bloomIdx > 0;
  }

  /**
   * Renders the Base loading zone and active orange courier routes on `groundOverlayLayer`
   * (strictly below `streetLabelsLayer`, `shadowLayer`, and `scene3DLayer`).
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
        const len = r.length;
        if (len < 2) continue;
        const first = r[0];
        const mid = r[len >> 1];
        const last = r[len - 1];
        let checksum = 0;
        for (let p = 0; p < len; p++) {
          const pt = r[p];
          checksum = (Math.imul(checksum, 31) + Math.round(pt.x) * 17 + Math.round(pt.y)) | 0;
        }
        key += `${len}:${Math.round(first.x)},${Math.round(first.y)}>${Math.round(mid.x)},${Math.round(mid.y)}>${Math.round(last.x)},${Math.round(last.y)}#${checksum};`;
      }
    }

    if (key === this.lastGroundOverlayKey) {
      return;
    }
    this.lastGroundOverlayKey = key;

    const gfx = this.groundOverlayGfx;
    gfx.clear();

    if (loadingZone) {
      const p0 = isoToCanvas(loadingZone.uMin, loadingZone.vMin);
      const p1 = isoToCanvas(loadingZone.uMax, loadingZone.vMin);
      const p2 = isoToCanvas(loadingZone.uMax, loadingZone.vMax);
      const p3 = isoToCanvas(loadingZone.uMin, loadingZone.vMax);

      gfx
        .moveTo(p0.x, p0.y)
        .lineTo(p1.x, p1.y)
        .lineTo(p2.x, p2.y)
        .lineTo(p3.x, p3.y)
        .closePath()
        .fill({ color: 0xf59e0b, alpha: 0.13 });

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

    let hasValidRoute = false;
    for (let i = 0; i < routes.length; i++) {
      if (routes[i].length >= 2) {
        hasValidRoute = true;
        break;
      }
    }

    if (hasValidRoute) {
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
   * transitive isometric `zIndex` interleaving with buildings, fences, trees, and QuickBox lockers.
   */
  syncDynamicEntities(input: PixiDynamicEntitiesInput): void {
    if (!this.isReady()) return;

    const { rack, parkedBikeIndices, parkedScooters, parkedVans, activeCouriers, invScale } = input;
    const spriteScale = Math.max(1, input.spriteScale);

    // 1. Base bike & scooter shelter
    if (rack !== this.cachedRackRef || rack.id !== this.cachedRackId) {
      const r0 = isoToCanvas(rack.uMin, rack.vMin);
      const r1 = isoToCanvas(rack.uMax, rack.vMin);
      const r2 = isoToCanvas(rack.uMax, rack.vMax);
      const r3 = isoToCanvas(rack.uMin, rack.vMax);
      const minX = Math.floor(Math.min(r0.x, r1.x, r2.x, r3.x) - 14);
      const maxX = Math.ceil(Math.max(r0.x, r1.x, r2.x, r3.x) + 14);
      const minY = Math.floor(Math.min(r0.y, r1.y, r2.y, r3.y) - 26);
      const maxY = Math.ceil(Math.max(r0.y, r1.y, r2.y, r3.y) + 10);
      this.cachedRackRef = rack;
      this.cachedRackId = rack.id;
      this.cachedRackBounds = {
        minX,
        minY,
        worldW: Math.max(1, maxX - minX),
        worldH: Math.max(1, maxY - minY),
      };
    }

    const {
      minX: rackMinX,
      minY: rackMinY,
      worldW: rackWorldW,
      worldH: rackWorldH,
    } = this.cachedRackBounds;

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
      rackSlot.lastScene3DKey = null;
    }
    if (rackSlot.lastScene3DKey !== this.currentScene3DKey) {
      rackSlot.sprite.zIndex = this.computeDynamicZIndex(rack);
      rackSlot.lastScene3DKey = this.currentScene3DKey;
    }
    rackSlot.sprite.visible = true;

    // 2. Parked fleet vans on Base stalls P1–P8
    const activeParkedIndices = this.reusableActiveParkedIndices;
    activeParkedIndices.clear();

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

    // 3. Active couriers on route (<= 6 slots)
    const visibleCourierSlots = this.reusableVisibleCourierSlots;
    visibleCourierSlots.clear();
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
   * Hides GPU ground overlays, street labels, lighting, and dynamic 3D entity sprites (2D footprint mode).
   */
  clearDynamicAndOverlays(): void {
    if (this.lastGroundOverlayKey !== null) {
      this.groundOverlayGfx.clear();
      this.lastGroundOverlayKey = null;
    }
    this.streetLabelsLayer.visible = false;
    this.setLightingEnabled(false);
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
   * Resizes the WebGL renderer and quarter-resolution lightmap only when viewport or DPR changes.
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
    this.ensureLightmapSize(safeW, safeH);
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

    const worldPosX = vw * 0.5 - camX * effectiveZoom;
    const worldPosY = vh * 0.5 - camY * effectiveZoom;
    this.worldContainer.scale.set(effectiveZoom, effectiveZoom);
    this.worldContainer.position.set(worldPosX, worldPosY);
    if (this.lightingLayer.visible) {
      this.lightingLayer.scale.set(effectiveZoom, effectiveZoom);
      this.lightingLayer.position.set(worldPosX, worldPosY);
    }
    this.app.render();
  }

  /**
   * Releases all GPU textures, RenderTexture lightmaps, street labels, dynamic pools, and WebGL renderer.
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
    this.lastShadowKey = null;

    this.clearGroundLayer();
    this.clearStreetLabelsLayer();
    this.clearScene3DLayers();
    this.clearDynamicPool();
    this.destroyLightingResources();

    const overlayChildren = this.groundOverlayLayer.removeChildren();
    for (let i = 0; i < overlayChildren.length; i++) {
      overlayChildren[i].destroy({ children: true, context: true });
    }

    const shadowChildren = this.shadowLayer.removeChildren();
    for (let i = 0; i < shadowChildren.length; i++) {
      shadowChildren[i].destroy({ children: true, context: true });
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

  /**
   * Rebuilds all sun/moon cast shadows in 1 batched GPU Graphics object strictly when the
   * quantized shadow vector or opacity actually changes (0 ms cost on stationary/most frames).
   */
  private rebuildDynamicShadows(shadowDx: number, shadowDy: number, shadowAlpha: number): void {
    const qDx = Math.round(shadowDx * 25);
    const qDy = Math.round(shadowDy * 25);
    const qAlpha = Math.round(shadowAlpha * 100);
    const key = `${qDx}|${qDy}|${qAlpha}|${this.currentScene3DKey ?? ''}`;
    if (key === this.lastShadowKey) return;
    this.lastShadowKey = key;

    const gfx = this.shadowGfx;
    gfx.clear();
    if (shadowAlpha <= 0.004 || this.shadowCasters.length === 0) {
      return;
    }

    const casters = this.shadowCasters;
    for (let i = 0; i < casters.length; i++) {
      const c = casters[i];
      let ox = shadowDx * c.height;
      let oy = shadowDy * c.height;
      const len = Math.hypot(ox, oy);
      if (len > MAX_DYNAMIC_SHADOW_LEN) {
        const s = MAX_DYNAMIC_SHADOW_LEN / len;
        ox *= s;
        oy *= s;
      }

      if (c.kind === 'quad') {
        // Exact convex 6-gon shadow footprint across all 360° light directions (zero self-overlap)
        const duS = ox * 0.5 + oy;
        const dvS = ox * 0.5 - oy;
        if (duS >= 0 && dvS >= 0) {
          // Shadow leans right / right-down: bLeft -> bBack -> T(bBack) -> T(bRight) -> T(bFront) -> bFront
          gfx
            .moveTo(c.bx3, c.by3)
            .lineTo(c.bx0, c.by0)
            .lineTo(c.bx0 + ox, c.by0 + oy)
            .lineTo(c.bx1 + ox, c.by1 + oy)
            .lineTo(c.bx2 + ox, c.by2 + oy)
            .lineTo(c.bx2, c.by2)
            .closePath();
        } else if (duS >= 0 && dvS < 0) {
          // Shadow leans down (midday / early afternoon): bBack -> bRight -> T(bRight) -> T(bFront) -> T(bLeft) -> bLeft
          gfx
            .moveTo(c.bx0, c.by0)
            .lineTo(c.bx1, c.by1)
            .lineTo(c.bx1 + ox, c.by1 + oy)
            .lineTo(c.bx2 + ox, c.by2 + oy)
            .lineTo(c.bx3 + ox, c.by3 + oy)
            .lineTo(c.bx3, c.by3)
            .closePath();
        } else if (duS < 0 && dvS < 0) {
          // Shadow leans left / left-down (late afternoon): bRight -> bFront -> T(bFront) -> T(bLeft) -> T(bBack) -> bBack
          gfx
            .moveTo(c.bx1, c.by1)
            .lineTo(c.bx2, c.by2)
            .lineTo(c.bx2 + ox, c.by2 + oy)
            .lineTo(c.bx3 + ox, c.by3 + oy)
            .lineTo(c.bx0 + ox, c.by0 + oy)
            .lineTo(c.bx0, c.by0)
            .closePath();
        } else {
          // Shadow leans up: bFront -> bLeft -> T(bLeft) -> T(bBack) -> T(bRight) -> bRight
          gfx
            .moveTo(c.bx2, c.by2)
            .lineTo(c.bx3, c.by3)
            .lineTo(c.bx3 + ox, c.by3 + oy)
            .lineTo(c.bx0 + ox, c.by0 + oy)
            .lineTo(c.bx1 + ox, c.by1 + oy)
            .lineTo(c.bx1, c.by1)
            .closePath();
        }
      } else if (c.kind === 'segment') {
        gfx
          .moveTo(c.x1, c.y1)
          .lineTo(c.x2, c.y2)
          .lineTo(c.x2 + ox, c.y2 + oy)
          .lineTo(c.x1 + ox, c.y1 + oy)
          .closePath();
      } else {
        gfx.ellipse(
          c.cx + ox * 0.52,
          c.cy + oy * 0.52,
          c.rx + Math.abs(ox) * 0.26,
          c.ry + Math.abs(oy) * 0.22
        );
      }
    }

    gfx.fill({ color: 0x0f172a, alpha: shadowAlpha });
  }

  private initLightingResources(vw: number, vh: number): void {
    // 1. 128x128 smooth radial glow texture (white -> transparent for tintable GPU batching)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128;
    glowCanvas.height = 128;
    const gCtx = glowCanvas.getContext('2d');
    if (gCtx) {
      const grad = gCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.26, 'rgba(255, 255, 255, 0.72)');
      grad.addColorStop(0.56, 'rgba(255, 255, 255, 0.26)');
      grad.addColorStop(0.84, 'rgba(255, 255, 255, 0.05)');
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      gCtx.fillStyle = grad;
      gCtx.fillRect(0, 0, 128, 128);
    }
    this.radialGlowCanvas = glowCanvas;
    this.radialGlowTexture = new Texture({
      source: new CanvasSource({
        resource: glowCanvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      }),
    });

    // 2. 128x64 smooth directional headlight cone texture pointing +x (anchor 0.05, 0.5)
    const coneCanvas = document.createElement('canvas');
    coneCanvas.width = 128;
    coneCanvas.height = 64;
    const cCtx = coneCanvas.getContext('2d');
    if (cCtx) {
      const img = cCtx.createImageData(128, 64);
      const data = img.data;
      for (let py = 0; py < 64; py++) {
        const dy = Math.abs((py - 31.5) / 30);
        for (let px = 0; px < 128; px++) {
          const dx = (px - 6) / 118;
          let intensity = 0;
          if (dx > -0.04 && dx < 1.0) {
            const halfCone = 0.14 + 0.86 * Math.pow(Math.max(0, dx), 0.72);
            const angular = 1 - smoothstepUnit(0.18, 1.0, dy / halfCone);
            const dist = Math.pow(1 - clamp01(dx), 1.45) * smoothstepUnit(-0.04, 0.05, dx);
            intensity = clamp01(angular * dist);
          }
          const idx = (py * 128 + px) * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
          data[idx + 3] = Math.round(intensity * 255);
        }
      }
      cCtx.putImageData(img, 0, 0);
    }
    this.headlightConeCanvas = coneCanvas;
    this.headlightConeTexture = new Texture({
      source: new CanvasSource({
        resource: coneCanvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      }),
    });

    // 3. Quarter-resolution dynamic RenderTexture + screen-space multiply overlay sprite
    const rtW = Math.max(1, Math.ceil(vw * LIGHTMAP_SCALE));
    const rtH = Math.max(1, Math.ceil(vh * LIGHTMAP_SCALE));
    this.lightmapRtW = rtW;
    this.lightmapRtH = rtH;
    this.lightmapRT = RenderTexture.create({
      width: rtW,
      height: rtH,
      resolution: 1,
      dynamic: true,
      scaleMode: 'linear',
      addressMode: 'clamp-to-edge',
    });

    const lmSprite = new Sprite(this.lightmapRT);
    lmSprite.blendMode = 'multiply';
    lmSprite.position.set(0, 0);
    lmSprite.width = rtW / LIGHTMAP_SCALE;
    lmSprite.height = rtH / LIGHTMAP_SCALE;
    lmSprite.visible = false;
    this.lightmapSprite = lmSprite;
  }

  private ensureLightmapSize(vw: number, vh: number): void {
    const rtW = Math.max(1, Math.ceil(vw * LIGHTMAP_SCALE));
    const rtH = Math.max(1, Math.ceil(vh * LIGHTMAP_SCALE));
    if (this.lightmapRT && (rtW !== this.lightmapRtW || rtH !== this.lightmapRtH)) {
      this.lightmapRT.resize(rtW, rtH, 1);
      this.lightmapRtW = rtW;
      this.lightmapRtH = rtH;
    }
    if (this.lightmapSprite) {
      this.lightmapSprite.width = this.lightmapRtW / LIGHTMAP_SCALE;
      this.lightmapSprite.height = this.lightmapRtH / LIGHTMAP_SCALE;
    }
  }

  private getPooledSprite(
    pool: Sprite[],
    parent: Container,
    texture: Texture,
    anchorX: number,
    anchorY: number,
    index: number
  ): Sprite {
    if (index < pool.length) {
      return pool[index];
    }
    const sp = new Sprite(texture);
    sp.anchor.set(anchorX, anchorY);
    sp.blendMode = 'add';
    sp.visible = false;
    parent.addChild(sp);
    pool.push(sp);
    return sp;
  }

  private destroyLightingResources(): void {
    for (let i = 0; i < this.lightmapGlowPool.length; i++) {
      this.lightmapGlowPool[i].destroy({ texture: false, textureSource: false });
    }
    this.lightmapGlowPool = [];

    for (let i = 0; i < this.lightmapConePool.length; i++) {
      this.lightmapConePool[i].destroy({ texture: false, textureSource: false });
    }
    this.lightmapConePool = [];

    for (let i = 0; i < this.bloomGlowPool.length; i++) {
      const sp = this.bloomGlowPool[i];
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ texture: false, textureSource: false });
    }
    this.bloomGlowPool = [];

    this.lightmapScene.destroy({ children: true });

    if (this.lightmapSprite) {
      if (this.lightmapSprite.parent) {
        this.lightmapSprite.parent.removeChild(this.lightmapSprite);
      }
      this.lightmapSprite.destroy({ texture: false, textureSource: false });
      this.lightmapSprite = null;
    }

    if (this.lightmapRT) {
      this.lightmapRT.destroy(true);
      this.lightmapRT = null;
    }

    if (this.radialGlowTexture) {
      this.radialGlowTexture.destroy(true);
      this.radialGlowTexture = null;
    }
    if (this.radialGlowCanvas) {
      this.radialGlowCanvas.width = 0;
      this.radialGlowCanvas.height = 0;
      this.radialGlowCanvas = null;
    }

    if (this.headlightConeTexture) {
      this.headlightConeTexture.destroy(true);
      this.headlightConeTexture = null;
    }
    if (this.headlightConeCanvas) {
      this.headlightConeCanvas.width = 0;
      this.headlightConeCanvas.height = 0;
      this.headlightConeCanvas = null;
    }
  }

  /**
   * Computes exact transitive zIndex for a dynamic entity relative to nearby static objects.
   */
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

    const nearby = this.reusableNearbyStatic;
    const front = this.reusableFrontStatic;
    nearby.length = 0;
    front.length = 0;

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
      if (isIsoBoxBehind(box, item)) {
        front.push(item);
        if (item.zIndex < minFrontZIndex) {
          minFrontZIndex = item.zIndex;
        }
      } else {
        nearby.push(item);
      }
    }

    if (front.length > 0 && nearby.length > 0) {
      let added = true;
      while (added) {
        added = false;
        for (let ni = 0; ni < nearby.length; ni++) {
          const cand = nearby[ni];
          if (cand.zIndex >= minFrontZIndex && front.includes(cand)) continue;
          let occludesFront = false;
          for (let fi = 0; fi < front.length; fi++) {
            if (isIsoBoxBehind(front[fi], cand)) {
              occludesFront = true;
              break;
            }
          }
          if (occludesFront && !front.includes(cand)) {
            front.push(cand);
            if (cand.zIndex < minFrontZIndex) {
              minFrontZIndex = cand.zIndex;
            }
            added = true;
          }
        }
      }
    }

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
    this.cachedRackRef = null;
    this.cachedRackId = null;
    for (const slot of this.parkedVanPool.values()) {
      this.destroyDynamicSlot(slot);
    }
    this.parkedVanPool.clear();
    for (const slot of this.activeCourierPool.values()) {
      this.destroyDynamicSlot(slot);
    }
    this.activeCourierPool.clear();
  }

  private clearStreetLabelsLayer(): void {
    const children = this.streetLabelsLayer.removeChildren();
    for (let i = 0; i < children.length; i++) {
      children[i].destroy({ children: true, texture: true, textureSource: true });
    }
    this.streetLabelSprites = [];
    for (let i = 0; i < this.ownedStreetLabelCanvases.length; i++) {
      this.ownedStreetLabelCanvases[i].width = 0;
      this.ownedStreetLabelCanvases[i].height = 0;
    }
    this.ownedStreetLabelCanvases = [];
    this.currentStreetLabelsLanguage = null;
    this.lastStreetLabelsInvScaleKey = -1;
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
    // 1. Reset dynamic shadow descriptors & clear shadow graphic (keep reusable shadowGfx mounted)
    this.shadowGfx.clear();
    this.shadowCasters = [];
    this.sceneStaticLights = [];
    this.buildingWindowLights = [];
    this.lastShadowKey = null;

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
