import {
  Application,
  CanvasSource,
  Container,
  Graphics,
  Mesh,
  MeshGeometry,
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
  isoToCanvas,
} from './cityMap';
import {
  type AnimatedGarageDoorWorldBounds,
  type StaticScene3DItem,
  computeAnimatedGarageDoorBounds,
  drawAnimatedGarageDoorOverlay,
  getSortedStaticSceneItems,
  isIsoBoxBehind,
  mergeEntitiesIntoBackToFrontOrder,
} from './cityRenderer/buildings';
import { STREET_LABEL_PLACEMENTS } from './cityRenderer/terrainAndRoads';
import type { SceneSpriteAtlas, StaticGroundBuffer, WorldViewBounds } from './cityRenderer/types';
import {
  type ParkedScooterRenderEntry,
  drawBikeRackWithOptionalBike,
  drawCourierFloatingBadge,
  drawIsometricBicycle,
  drawIsometricCityBus,
  drawIsometricDeliveryVan,
  drawIsometricNpcCar,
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

// Compact vehicle-only offscreen canvas (badge renders into its own GPU-scaled sprite)
const ACTIVE_COURIER_WORLD_W = 76;
const ACTIVE_COURIER_WORLD_H = 64;
const ACTIVE_COURIER_ORIGIN_X = 38;
const ACTIVE_COURIER_ORIGIN_Y = 44;

// Full-size municipal city bus offscreen canvas dimensions in world units
const BUS_WORLD_W = 96;
const BUS_WORLD_H = 80;
const BUS_ORIGIN_X = 48;
const BUS_ORIGIN_Y = 56;

// Compact NPC passenger car offscreen canvas dimensions in world units (optimized for 60 FPS mobile)
const NPC_CAR_WORLD_W = 54;
const NPC_CAR_WORLD_H = 44;
const NPC_CAR_ORIGIN_X = 27;
const NPC_CAR_ORIGIN_Y = 30;
const NPC_CAR_CULL_MARGIN = 72;

// Dedicated lightweight GPU sprite for floating `#N • cargo/cap` badge (baked strictly on cargo change)
const BADGE_WORLD_W = 84;
const BADGE_WORLD_H = 24;
const ROUTE_TIER_INV_SCALES: readonly [number, number, number] = [0.78, 1.02, 1.38];

// Quarter-resolution offscreen lightmap scale for 60-144 FPS even on mobile GPUs
const LIGHTMAP_SCALE = 0.25;
const MAX_DYNAMIC_SHADOW_LEN = 46;
const STATIC_DEPTH_GRID_CELL_SIZE = 160;
const VIEWPORT_CULL_MOVE_THRESHOLD = 8;
const GROUND_CULL_MARGIN = 64;
const STATIC_3D_CULL_MARGIN = 96;

// Precomputed unit 8-gon vertices for lightweight round cast shadows (~60% fewer vertices than ellipses)
const SHADOW_OCTAGON_COS: readonly number[] = Array.from({ length: 8 }, (_, k) =>
  Math.cos(((k + 0.5) * Math.PI) / 4)
);
const SHADOW_OCTAGON_SIN: readonly number[] = Array.from({ length: 8 }, (_, k) =>
  Math.sin(((k + 0.5) * Math.PI) / 4)
);

// Precomputed parabolic droplet landing targets for Park Central Fountain (zero per-frame allocations)
const FOUNTAIN_DROPLET_TARGETS: ReadonlyArray<readonly [number, number]> = [
  [-10.4, -5.7],
  [10.4, -5.7],
  [-6.0, -3.7],
  [6.0, -3.7],
  [-8.2, -7.3],
  [8.2, -7.3],
];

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

export interface PixiCityBusInput {
  id: string;
  lineNumber: '101' | '102';
  x: number;
  y: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  angle: number;
  wheelPhase: number;
  leftBlinkerOn: boolean;
  isStopped: boolean;
  /** True while the bus is operating on route; false when parked asleep at the depot */
  inService?: boolean;
  /** True when warm interior passenger cabin lighting is switched on at night */
  interiorLightsOn?: boolean;
}

export interface PixiNpcCarInput {
  id: string;
  vehicleRole?: 'car' | 'supply_van';
  livery?: 'supply_green' | 'supply_blue';
  bodyType: 'hatchback' | 'sedan' | 'suv' | 'kombi';
  colorHex: string;
  x: number;
  y: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  angle: number;
  wheelPhase: number;
  isBraking?: boolean;
  /** False when parked in a lot or unloading in a delivery bay (switches off night headlights/taillights) */
  lightsOn?: boolean;
}

export interface PixiAnimatedGarageDoorInput {
  garageId: string;
  building: Building;
  openProgress: number;
}

export interface PixiDynamicEntitiesInput {
  rack: BaseBikeRackSpec;
  parkedBikeIndices: readonly number[];
  parkedScooters: readonly ParkedScooterRenderEntry[];
  parkedVans: readonly PixiParkedVanInput[];
  activeCouriers: readonly PixiActiveCourierInput[];
  buses?: readonly PixiCityBusInput[];
  npcCars?: readonly PixiNpcCarInput[];
  animatedGarageDoors?: readonly PixiAnimatedGarageDoorInput[];
  viewBounds?: WorldViewBounds;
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
  visitStamp: number;
}

interface GroundTileCullEntry {
  sprite: Sprite;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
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
  lastZCalcX: number;
  lastZCalcY: number;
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
  id: string;
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
  tint: number;
  alpha: number;
  bulbX: number;
  bulbY: number;
  bulbRadius: number;
  bulbTint: number;
  kind:
    | 'streetLamp'
    | 'lamp'
    | 'gazebo'
    | 'quickbox'
    | 'busStopShelter'
    | 'roadsideBillboard'
    | 'cityNeonSign';
  beamWidth?: number;
  beamHeight?: number;
  extraGlowX?: number;
  extraGlowY?: number;
  extraGlowRadius?: number;
  extraGlowTint?: number;
}

interface StaticBulbSpriteEntry {
  sprite: Sprite;
  alphaScale: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  inViewport: boolean;
}

interface CullableNightSpriteEntry {
  sprite: Sprite;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  inViewport: boolean;
}

interface WindowQuad2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  fillColor: string;
  glowColor: string;
  brightness: number;
  shadowBlur: number;
}

const WINDOW_ATLAS_MAX_SIZE = 2048;
const WINDOW_ATLAS_GUTTER = 2;
const WINDOW_GLOW_PAD = 8;

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstepUnit(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerpTintHex(fromHex: number, toHex: number, t: number): number {
  if (t <= 0) return fromHex;
  if (t >= 1) return toHex;
  const r0 = (fromHex >> 16) & 0xff;
  const g0 = (fromHex >> 8) & 0xff;
  const b0 = fromHex & 0xff;
  const r1 = (toHex >> 16) & 0xff;
  const g1 = (toHex >> 8) & 0xff;
  const b1 = toHex & 0xff;
  const r = Math.round(r0 + (r1 - r0) * t);
  const g = Math.round(g0 + (g1 - g0) * t);
  const b = Math.round(b0 + (b1 - b0) * t);
  return (r << 16) | (g << 8) | b;
}

/**
 * Quantizes an RGB tint hex to steps of 8 per channel (~28 smooth steps between day & night)
 * so dawn/dusk transitions never re-tint scene sprites every single frame on mobile GPUs.
 */
function quantizeTintHex(tintHex: number): number {
  if (tintHex === 0xffffff) return 0xffffff;
  const r = Math.min(255, Math.round(((tintHex >> 16) & 0xff) / 8) * 8);
  const g = Math.min(255, Math.round(((tintHex >> 8) & 0xff) / 8) * 8);
  const b = Math.min(255, Math.round((tintHex & 0xff) / 8) * 8);
  return (r << 16) | (g << 8) | b;
}

function hashBuildingString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function hashWindowCell(buildingHash: number, wall: number, col: number, floor: number): number {
  let h = buildingHash ^ Math.imul(wall + 1, 374761393) ^ Math.imul(col + 3, 668265263) ^ Math.imul(floor + 7, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function resolveWindowLightStyle(
  cellHash: number,
  allowCoolTv: boolean,
  isStairwell = false
): { fillColor: string; glowColor: string; brightness: number; shadowBlur: number } {
  const tempRoll = (cellHash >>> 8) % 100;
  const brightRoll = (cellHash >>> 16) % 100;

  if (isStairwell) {
    const brightness = 0.42 + (brightRoll / 99) * 0.24;
    const normB = clamp01((brightness - 0.38) / (0.95 - 0.38));
    return {
      fillColor: tempRoll < 55 ? '#fde68a' : '#fef3c7',
      glowColor: tempRoll < 55 ? 'rgba(253, 230, 138, 0.42)' : 'rgba(254, 243, 199, 0.38)',
      brightness,
      shadowBlur: 2.5 + normB * 1.6,
    };
  }

  // Cool blue TV screen glow (~10% of lit apartment block windows) at restrained brightness (0.40..0.58)
  if (allowCoolTv && tempRoll >= 90) {
    const brightness = 0.4 + (brightRoll / 99) * 0.18;
    const normB = clamp01((brightness - 0.38) / (0.95 - 0.38));
    return {
      fillColor: (cellHash & 1) === 0 ? '#7dd3fc' : '#93c5fd',
      glowColor: 'rgba(125, 211, 252, 0.35)',
      brightness,
      shadowBlur: 2.5 + normB * 2.0,
    };
  }

  // 4 warm interior color temperatures (2400K amber -> 2700K honey -> 3000K cream -> 3800K warm white)
  let fillColor: string;
  let glowColor: string;
  if (tempRoll < 25) {
    fillColor = '#f59e0b';
    glowColor = 'rgba(245, 158, 11, 0.55)';
  } else if (tempRoll < 55) {
    fillColor = '#fbbf24';
    glowColor = 'rgba(251, 191, 36, 0.50)';
  } else if (tempRoll < 75) {
    fillColor = '#fde68a';
    glowColor = 'rgba(253, 230, 138, 0.45)';
  } else {
    fillColor = '#fef3c7';
    glowColor = 'rgba(254, 243, 199, 0.40)';
  }

  // Varied per-window brightness (dim lamp 0.38..0.55, medium room 0.60..0.78, rare bright 0.82..0.95)
  let brightness: number;
  if (brightRoll < 40) {
    brightness = 0.38 + (brightRoll / 39) * 0.17;
  } else if (brightRoll < 82) {
    brightness = 0.6 + ((brightRoll - 40) / 41) * 0.18;
  } else {
    brightness = 0.82 + ((brightRoll - 82) / 17) * 0.13;
  }

  const normB = clamp01((brightness - 0.38) / (0.95 - 0.38));
  const shadowBlur = 2.5 + normB * 2.0;

  return { fillColor, glowColor, brightness, shadowBlur };
}

/**
 * Generates deterministic isometric illuminated window pane quads aligned to the real
 * floor & column layout of residential houses (`dom`) and apartment blocks (`blok_*`).
 */
function collectResidentialLitWindows(b: Building): WindowQuad2D[] {
  const isHouse = b.typ === 'dom';
  const isBlock =
    b.typ === 'blok_maly' || b.typ === 'blok_sredni' || b.typ === 'blok_wysoki';
  if (!isHouse && !isBlock) return [];

  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const frontOnRight =
    b.streetSide === 'uMax' || b.streetSide === 'uMin'
      ? true
      : b.streetSide === 'vMin' || b.streetSide === 'vMax'
        ? false
        : lenV > lenU;
  const sideOnRight = !frontOnRight;
  const bHash = hashBuildingString(b.id);
  const quads: WindowQuad2D[] = [];

  const wallPt = (onRight: boolean, f: number, z: number) => {
    const pt = onRight ? isoToCanvas(u1, v0 + lenV * f) : isoToCanvas(u0 + lenU * f, v0);
    return { x: pt.x, y: pt.y - z };
  };

  const pushPane = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    cellHash: number,
    allowCoolTv: boolean,
    isStairwell = false
  ) => {
    if (f1 <= f0 + 0.01 || z1 <= z0 + 1.2) return;
    const p0 = wallPt(onRight, f0, z0);
    const p1 = wallPt(onRight, f1, z0);
    const p2 = wallPt(onRight, f1, z1);
    const p3 = wallPt(onRight, f0, z1);
    const style = resolveWindowLightStyle(cellHash, allowCoolTv, isStairwell);
    quads.push({
      x0: p0.x,
      y0: p0.y,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      x3: p3.x,
      y3: p3.y,
      fillColor: style.fillColor,
      glowColor: style.glowColor,
      brightness: style.brightness,
      shadowBlur: style.shadowBlur,
    });
  };

  if (isHouse) {
    const isTwoStory = h >= 32;
    const plinthH = 3.2;
    const gZ0 = plinthH + 2.8;
    const gZ1 = isTwoStory ? 16.5 : h - 4.8;
    const uZ0 = 23.4;
    const uZ1 = h - 4.8;

    const candidates: Array<{ onRight: boolean; f0: number; f1: number; z0: number; z1: number; col: number; fl: number }> = [
      { onRight: frontOnRight, f0: 0.12, f1: 0.27, z0: gZ0, z1: gZ1, col: 0, fl: 0 },
      { onRight: frontOnRight, f0: 0.73, f1: 0.88, z0: gZ0, z1: gZ1, col: 2, fl: 0 },
      { onRight: sideOnRight, f0: 0.18, f1: 0.36, z0: gZ0, z1: gZ1, col: 0, fl: 0 },
      { onRight: sideOnRight, f0: 0.64, f1: 0.82, z0: gZ0, z1: gZ1, col: 1, fl: 0 },
    ];
    if (isTwoStory) {
      candidates.push(
        { onRight: frontOnRight, f0: 0.12, f1: 0.27, z0: uZ0, z1: uZ1, col: 0, fl: 1 },
        { onRight: frontOnRight, f0: 0.42, f1: 0.58, z0: uZ0, z1: uZ1, col: 1, fl: 1 },
        { onRight: frontOnRight, f0: 0.73, f1: 0.88, z0: uZ0, z1: uZ1, col: 2, fl: 1 },
        { onRight: sideOnRight, f0: 0.2, f1: 0.38, z0: uZ0, z1: uZ1, col: 0, fl: 1 },
        { onRight: sideOnRight, f0: 0.62, f1: 0.8, z0: uZ0, z1: uZ1, col: 1, fl: 1 }
      );
    }

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const ch = hashWindowCell(bHash, c.onRight ? 1 : 0, c.col, c.fl);
      if (ch % 100 < 24) {
        pushPane(c.onRight, c.f0, c.f1, c.z0, c.z1, ch, false);
      }
    }
    return quads;
  }

  // Apartment blocks (blok_maly, blok_sredni, blok_wysoki)
  const floors = Math.max(
    3,
    b.pietra || (b.typ === 'blok_wysoki' ? 7 : b.typ === 'blok_sredni' ? 5 : 3)
  );
  const variant = Math.abs(b.colorVariant) % 8;
  const plinthH = 5.4;
  const topCorniceH = 3.8;
  const floorH = (h - topCorniceH) / floors;
  const frontLen = frontOnRight ? lenV : lenU;
  const sideLen = sideOnRight ? lenV : lenU;

  // Front facade bays
  const bayCount = frontLen >= 61 ? 5 : frontLen >= 50 ? 4 : 3;
  const isStairBay = (bay: number) => (bayCount === 5 ? bay === 1 || bay === 3 : bay === 1);
  const marginF = 0.04;
  const baySpan = (1 - marginF * 2) / bayCount;

  for (let bay = 0; bay < bayCount; bay++) {
    const bf0 = marginF + bay * baySpan;
    const bf1 = bf0 + baySpan;

    if (isStairBay(bay)) {
      const stW0 = bf0 + baySpan * 0.31;
      const stW1 = bf1 - baySpan * 0.31;
      for (let fl = 0; fl < floors - 1; fl++) {
        const ch = hashWindowCell(bHash, 2, bay, fl);
        if (ch % 100 >= 26) continue;
        const wz0 = (fl + 0.54) * floorH + 2.7;
        const wz1 = Math.min(h - topCorniceH - 2.7, wz0 + floorH * 0.48);
        pushPane(frontOnRight, stW0, stW1, wz0, wz1, ch, false, true);
      }
      continue;
    }

    const isBalconyBay =
      bayCount === 3
        ? true
        : (bay + variant) % 2 === 0 || (variant >= 6 && bay !== 2);

    for (let fl = 0; fl < floors; fl++) {
      const ch = hashWindowCell(bHash, frontOnRight ? 1 : 0, bay, fl);
      if (ch % 100 >= 23) continue;

      const flBase = fl * floorH;

      if (fl === 0) {
        const wF0 = bf0 + baySpan * 0.19;
        const wF1 = bf1 - baySpan * 0.19;
        pushPane(frontOnRight, wF0, wF1, plinthH + 2.9, floorH - 3.9, ch, true);
      } else {
        const hasLoggiaHere =
          isBalconyBay && !((variant === 4 || variant === 5) && fl === floors - 1 && bay % 2 === 1);
        if (hasLoggiaHere) {
          // Sit strictly above the balcony balustrade so lit glass never bleeds over the railing
          const wF0 = bf0 + baySpan * 0.19;
          const wF1 = bf1 - baySpan * 0.19;
          pushPane(frontOnRight, wF0, wF1, flBase + 7.5, flBase + floorH - 4.7, ch, true);
        } else {
          const wF0 = bf0 + baySpan * 0.17;
          const wF1 = bf1 - baySpan * 0.17;
          const wZ0 = variant >= 6 ? flBase + 3.2 : flBase + 5.6;
          pushPane(frontOnRight, wF0, wF1, wZ0, flBase + floorH - 3.7, ch, true);
        }
      }
    }
  }

  // Side / gable facade windows
  const sideCols = sideLen >= 42 ? 2 : 1;
  const sideIntervals: ReadonlyArray<[number, number]> =
    sideCols === 2
      ? [
          [0.18, 0.34],
          [0.66, 0.82],
        ]
      : [[0.34, 0.66]];

  for (let fl = 0; fl < floors; fl++) {
    const flBase = fl * floorH;
    const wZ0 = fl === 0 ? plinthH + 3.0 : variant >= 6 ? flBase + 3.4 : flBase + 5.8;
    const wZ1 = flBase + floorH - 3.8;
    for (let col = 0; col < sideIntervals.length; col++) {
      const ch = hashWindowCell(bHash, sideOnRight ? 3 : 4, col, fl);
      if (ch % 100 >= 19) continue;
      const [sf0, sf1] = sideIntervals[col];
      pushPane(sideOnRight, sf0, sf1, wZ0, wZ1, ch, true);
    }
  }

  return quads;
}

/**
 * Manages the PixiJS v8 (WebGL 2D) GPU stage mounted underneath the interactive 2D overlay
 * canvas in `MapCanvas.tsx`.
 *
 * Stage hierarchy on `app.stage` (strictly back-to-front so ground light pools NEVER bleed onto buildings):
 *  1. `groundStageContainer`     — `groundLayer`, `groundOverlayLayer`, `streetLabelsLayer`, `shadowLayer`
 *  2. `lightmapSprite`           — screen-space `multiply` lightmap (darkens ground/asphalt, illuminates lamp & headlight pools)
 *  3. `foregroundWorldContainer` — `scene3DLayer` (`sortableChildren = true`) + `dynamicLayer`
 *     Inside `scene3DLayer` (unified `'normal'` blendMode across all children to prevent WebGL batch breaks):
 *      - static 3D buildings/fences/props/QuickBoxes (`zIndex = staticIdx * 10`, tinted by `buildingAmbientTintHex`)
 *      - crisp residential glowing windows (`blendMode = 'normal'`, `zIndex = buildingSprite.zIndex + 0.1`)
 *      - physical lamp bulbs & soft downward cones (`blendMode = 'normal'`, `zIndex = lampSprite.zIndex + 0.2`)
 *      - dynamic vehicles & vehicle headlight/taillight blooms (`blendMode = 'normal'`, `zIndex = courierZ + 0.2`), 100% occluded behind buildings
 */
export class PixiCityStage {
  readonly groundStageContainer: Container;
  readonly foregroundWorldContainer: Container;
  readonly groundLayer: Container;
  readonly groundOverlayLayer: Container;
  readonly streetLabelsLayer: Container;
  readonly shadowLayer: Container;
  readonly scene3DLayer: Container;
  readonly dynamicLayer: Container;

  private app: Application | null = null;
  private hostEl: HTMLElement | null = null;
  private ready = false;
  private initializing = false;
  private destroyed = false;
  private contextLost = false;
  private boundOnContextLost: ((e: Event) => void) | null = null;
  private boundOnContextRestored: (() => void) | null = null;

  private lastWidth = 0;
  private lastHeight = 0;
  private lastResolution = 1;

  private currentGroundKey: string | null = null;
  private pendingGroundBuffer: StaticGroundBuffer | null = null;
  private groundTileBounds: GroundTileCullEntry[] = [];

  private loadingZoneGfx: Graphics;
  private lastLoadingZoneKey: string | null = null;
  private routesGfx: Graphics;
  private lastRoutesKey: string | null = null;
  private lastRouteRefs: Array<readonly Point[]> = [];
  private lastRouteLengths: number[] = [];
  private lastRouteWidthTier = -1;

  // Street labels GPU cache (rebuilt strictly on language or labelScale change)
  private streetLabelSprites: Sprite[] = [];
  private ownedStreetLabelCanvases: HTMLCanvasElement[] = [];
  private currentStreetLabelsLanguage: SupportedLanguage | null = null;
  private currentStreetLabelsScale = 1;
  private lastStreetLabelsInvScaleKey = -1;

  // Dynamic sun/moon shadow system (1 pre-allocated GPU Mesh draw call, zero per-frame allocations)
  private shadowGradientCanvas: HTMLCanvasElement | null = null;
  private shadowGradientTexture: Texture | null = null;
  private shadowGeometry: MeshGeometry | null = null;
  private shadowMesh: Mesh<MeshGeometry> | null = null;
  private shadowPositions: Float32Array | null = null;
  private shadowCasters: ShadowCaster[] = [];
  private lastShadowDx = NaN;
  private lastShadowDy = NaN;
  private lightingEnabled = true;

  // Night lighting system (1/4-screen ground multiply lightmap + in-scene Z-sorted bulbs, cones & glowing windows)
  private radialGlowCanvas: HTMLCanvasElement | null = null;
  private radialGlowTexture: Texture | null = null;
  private headlightConeCanvas: HTMLCanvasElement | null = null;
  private headlightConeTexture: Texture | null = null;
  private lampConeCanvas: HTMLCanvasElement | null = null;
  private lampConeTexture: Texture | null = null;
  private lightmapRT: RenderTexture | null = null;
  private lightmapSprite: Sprite | null = null;
  private lightmapScene: Container;
  private lightmapGlowPool: Sprite[] = [];
  private lightmapConePool: Sprite[] = [];
  private vehicleBloomPool: Sprite[] = [];
  private lightmapRtW = 0;
  private lightmapRtH = 0;

  private sceneStaticLights: StaticLightPoint[] = [];
  private streetLampLightCoords: Array<{ x: number; y: number }> = [];
  private visibleStreetLampCoords: Array<{ x: number; y: number }> = [];
  private lampTintFrameCounter = 0;
  private staticLampBulbSprites: StaticBulbSpriteEntry[] = [];
  private staticLampBeamSprites: CullableNightSpriteEntry[] = [];
  private buildingWindowSprites: CullableNightSpriteEntry[] = [];
  private ownedWindowAtlasCanvases: HTMLCanvasElement[] = [];

  // Lightweight GPU ambient animation overlay for Park Central Fountain (10 pre-allocated Sprites, zero Graphics.clear)
  private fountainRingCanvas: HTMLCanvasElement | null = null;
  private fountainRingTexture: Texture | null = null;
  private fountainAnimContainer: Container | null = null;
  private fountainNightGlow: Sprite | null = null;
  private fountainLowerRipples: [Sprite, Sprite] | null = null;
  private fountainUpperRipple: Sprite | null = null;
  private fountainCrestSprite: Sprite | null = null;
  private fountainDropletSprites: Sprite[] = [];
  private fountainMeta: { x: number; y: number; rx: number; ry: number } | null = null;

  private currentBuildingTintHex = 0xffffff;
  private lampsNightVisible = false;
  private windowsNightVisible = false;
  private lastAppliedLampIntensityKey = -1;
  private lastAppliedWindowAlphaKey = -1;
  private currentLampBulbAlpha = 0;
  private currentLampBeamAlpha = 0;
  private currentWindowAlpha = 0;

  private currentScene3DKey: string | null = null;
  private pendingScene3D: PendingScene3DSync | null = null;
  private staticSprites: Sprite[] = [];
  private staticDepthItems: StaticDepthMeta[] = [];
  private staticBuildingZIndexById = new Map<string, number>();
  private staticSpatialGrid = new Map<number, StaticDepthMeta[]>();
  private spatialVisitStamp = 0;
  private maxStaticZIndex = 0;
  private hasLastCullBounds = false;
  private lastCullBounds: WorldViewBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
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
  private activeCourierBadgePool = new Map<number, DynamicSpriteSlot>();
  private busPool = new Map<string, DynamicSpriteSlot>();
  private npcCarPool = new Map<string, DynamicSpriteSlot>();
  private garageDoorPool = new Map<string, DynamicSpriteSlot>();
  private garageDoorBoundsCache = new Map<string, AnimatedGarageDoorWorldBounds>();

  // Reusable scratch collections to avoid per-frame GC allocations
  private reusableActiveParkedIndices = new Set<number>();
  private reusableVisibleCourierSlots = new Set<number>();
  private reusableVisibleBusIds = new Set<string>();
  private reusableVisibleNpcCarIds = new Set<string>();
  private reusableVisibleGarageDoorIds = new Set<string>();
  private reusableNearbyStatic: StaticDepthMeta[] = [];
  private reusableFrontStatic: StaticDepthMeta[] = [];
  private reusableClearColor: [number, number, number, number] = [1, 1, 1, 1];

  constructor() {
    this.groundStageContainer = new Container({ label: 'groundStageContainer' });
    this.foregroundWorldContainer = new Container({ label: 'foregroundWorldContainer' });
    this.groundLayer = new Container({ label: 'groundLayer' });
    this.groundOverlayLayer = new Container({ label: 'groundOverlayLayer' });
    this.streetLabelsLayer = new Container({ label: 'streetLabelsLayer' });
    this.streetLabelsLayer.visible = false;
    this.shadowLayer = new Container({ label: 'shadowLayer' });
    this.scene3DLayer = new Container({ label: 'scene3DLayer' });
    this.scene3DLayer.sortableChildren = true;
    this.dynamicLayer = new Container({ label: 'dynamicLayer' });

    this.loadingZoneGfx = new Graphics();
    this.routesGfx = new Graphics();
    this.groundOverlayLayer.addChild(this.loadingZoneGfx, this.routesGfx);

    this.lightmapScene = new Container({ label: 'lightmapScene' });

    this.groundStageContainer.addChild(
      this.groundLayer,
      this.groundOverlayLayer,
      this.streetLabelsLayer,
      this.shadowLayer
    );
    this.foregroundWorldContainer.addChild(this.scene3DLayer, this.dynamicLayer);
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

    const MAX_ATTEMPTS = 3;
    const RETRY_DELAYS_MS = [280, 380] as const;
    let initializedApp: Application | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (this.destroyed) {
        this.initializing = false;
        return false;
      }

      const app = new Application();
      // Final attempt omits `powerPreference` so PixiJS WebGL GlContextSystem uses `'default'`
      const powerPreference = attempt === MAX_ATTEMPTS - 1 ? undefined : ('high-performance' as const);

      try {
        await app.init({
          width: safeW,
          height: safeH,
          resolution: safeRes,
          autoDensity: true,
          backgroundColor: DEFAULT_BACKGROUND_COLOR,
          antialias: false,
          preference: 'webgl',
          powerPreference,
          autoStart: false,
        });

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

        const rendererAny = app.renderer as unknown as {
          gl?: WebGLRenderingContext | WebGL2RenderingContext;
          context?: { gl?: WebGLRenderingContext | WebGL2RenderingContext };
        };
        const gl = rendererAny?.gl ?? rendererAny?.context?.gl;
        if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) {
          throw new Error('WebGL context reported lost right after init');
        }
        if (!app.canvas) {
          throw new Error('PixiJS renderer canvas is unavailable');
        }

        initializedApp = app;
        break;
      } catch (err) {
        lastError = err;
        try {
          app.destroy(
            { removeView: true },
            { children: true, texture: true, textureSource: true }
          );
        } catch {
          // Ignore teardown errors on failed init attempt
        }

        if (attempt < MAX_ATTEMPTS - 1) {
          const delayMs = RETRY_DELAYS_MS[attempt] ?? 320;
          console.warn(
            `[PixiCityStage] WebGL init attempt ${attempt + 1}/${MAX_ATTEMPTS} failed; retrying in ${delayMs}ms:`,
            err
          );
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, delayMs);
          });
        }
      }
    }

    if (!initializedApp || this.destroyed) {
      if (initializedApp) {
        try {
          initializedApp.destroy(
            { removeView: true },
            { children: true, texture: true, textureSource: true }
          );
        } catch {
          // Ignore teardown errors on aborted init
        }
      }
      this.initializing = false;
      this.ready = false;
      if (!this.destroyed) {
        console.warn(
          `[PixiCityStage] WebGL initialization failed after ${MAX_ATTEMPTS} attempts; staying on Canvas 2D fallback:`,
          lastError
        );
      }
      return false;
    }

    const app = initializedApp;
    const view = app.canvas;
    view.style.position = 'absolute';
    view.style.inset = '0';
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.pointerEvents = 'none';
    view.style.zIndex = '0';
    view.setAttribute('aria-hidden', 'true');

    // Keep WebGL resilient when mobile PWA returns from background
    this.contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      console.warn('[PixiCityStage] WebGL context lost; awaiting restore');
    };
    const onContextRestored = () => {
      if (this.destroyed || !this.app) return;
      this.contextLost = false;
      console.info('[PixiCityStage] WebGL context restored; resyncing renderer state');
      try {
        this.app.renderer.resolution = this.lastResolution;
        this.app.renderer.resize(this.lastWidth, this.lastHeight);
        this.ensureLightmapSize(this.lastWidth, this.lastHeight);
        this.lastShadowDx = NaN;
        this.lastShadowDy = NaN;
        this.lastAppliedLampIntensityKey = -1;
        this.lastAppliedWindowAlphaKey = -1;
        this.app.render();
      } catch {
        // Ignore transient restore frame errors
      }
    };
    this.boundOnContextLost = onContextLost;
    this.boundOnContextRestored = onContextRestored;
    view.addEventListener('webglcontextlost', onContextLost, false);
    view.addEventListener('webglcontextrestored', onContextRestored, false);

    hostEl.appendChild(view);

    // Stage order: groundStageContainer -> multiply lightmapSprite -> foregroundWorldContainer
    // Ground light pools multiply ONLY over ground/asphalt/shadows and NEVER bleed onto 3D walls or roofs!
    app.stage.addChild(this.groundStageContainer);

    // Initialize procedural night lighting textures & quarter-resolution screen lightmap
    this.initLightingResources(this.lastWidth, this.lastHeight);
    if (this.lightmapSprite) {
      app.stage.addChild(this.lightmapSprite);
    }
    app.stage.addChild(this.foregroundWorldContainer);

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
      const pendingGround = this.pendingGroundBuffer;
      this.pendingGroundBuffer = null;
      this.syncGroundBuffer(pendingGround);
    }
    if (this.pendingScene3D) {
      const p = this.pendingScene3D;
      this.pendingScene3D = null;
      this.syncStaticScene3D(p.buildings, p.atlas, p.quickBoxItems, p.key, p.scale);
    }

    // Pre-allocate 2 hidden active courier vehicle + badge GPU slots behind the splash screen
    // so dispatching the first route never allocates offscreen canvases or WebGL textures mid-frame
    const preallocScale =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 1024)
        ? 1.5
        : 2.0;
    for (const slotIndex of [1, 2]) {
      const vehSlot = this.ensureDynamicSlot(
        null,
        ACTIVE_COURIER_WORLD_W,
        ACTIVE_COURIER_WORLD_H,
        preallocScale
      );
      vehSlot.source.update();
      this.activeCourierPool.set(slotIndex, vehSlot);

      const badgeSlot = this.ensureDynamicSlot(
        null,
        BADGE_WORLD_W,
        BADGE_WORLD_H,
        preallocScale,
        { anchorX: 0.5, anchorY: 1, applyAmbientTint: false }
      );
      badgeSlot.source.update();
      this.activeCourierBadgePool.set(slotIndex, badgeSlot);
    }

    // Pre-allocate 6 hidden NPC car GPU slots behind the splash screen so emerging cars
    // do not allocate new WebGL textures mid-frame on mobile devices
    for (let i = 1; i <= 6; i++) {
      const carSlot = this.ensureDynamicSlot(
        null,
        NPC_CAR_WORLD_W,
        NPC_CAR_WORLD_H,
        preallocScale
      );
      carSlot.source.update();
      this.npcCarPool.set(`npc_car_${i}`, carSlot);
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
      this.applyBuildingAmbientTint(0xffffff);
      this.applyStaticLampLightVisibility(0);
      this.applyBuildingWindowVisibility(0);
      for (let i = 0; i < this.vehicleBloomPool.length; i++) {
        this.vehicleBloomPool[i].visible = false;
      }
      if (this.shadowMesh) {
        this.shadowMesh.visible = false;
      }
      this.lastShadowDx = NaN;
      this.lastShadowDy = NaN;
    }
  }

  /**
   * Uploads all static ground tiles from `StaticGroundBuffer` onto GPU textures when `key` changes,
   * releasing previous GPU textures to prevent VRAM leaks.
   */
  syncGroundBuffer(groundBuffer: StaticGroundBuffer | null): void {
    if (!this.isReady()) {
      this.pendingGroundBuffer = groundBuffer;
      return;
    }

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
        autoGenerateMipmaps: true,
      });
      const texture = new Texture({ source });
      const sprite = new Sprite(texture);

      sprite.x = tile.worldX;
      sprite.y = tile.worldY;
      sprite.width = tile.worldWidth;
      sprite.height = tile.worldHeight;

      this.groundLayer.addChild(sprite);
      this.groundTileBounds.push({
        sprite,
        minX: tile.worldX,
        maxX: tile.worldX + tile.worldWidth,
        minY: tile.worldY,
        maxY: tile.worldY + tile.worldHeight,
      });
    }

    this.hasLastCullBounds = false;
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
    if (!this.isReady()) {
      this.pendingScene3D = { buildings, atlas, quickBoxItems, key, scale };
      return;
    }

    if (key === this.currentScene3DKey) {
      return;
    }

    this.clearScene3DLayers();

    if (!atlas || atlas.sheets.length === 0) {
      this.currentScene3DKey = key;
      return;
    }

    const staticItems = getSortedStaticSceneItems(buildings);

    // 1. Collect lightweight shadow caster descriptors & 1:1 physical night lights from static 3D objects
    const casters: ShadowCaster[] = [];
    const sceneLights: StaticLightPoint[] = [];
    const lightById = new Map<string, StaticLightPoint>();
    const streetLampCoords: Array<{ x: number; y: number }> = [];

    const registerLight = (lt: StaticLightPoint) => {
      sceneLights.push(lt);
      lightById.set(lt.id, lt);
      if (lt.kind === 'streetLamp') {
        streetLampCoords.push({ x: lt.x, y: lt.y });
      }
    };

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
        const gazeboRx = 68;
        registerLight({
          id: prop.id,
          x: c.x,
          y: c.y,
          radiusX: gazeboRx,
          radiusY: gazeboRx * 0.62,
          tint: 0xffd78a,
          alpha: 0.78,
          bulbX: c.x,
          bulbY: c.y - 14,
          bulbRadius: 8.5,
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
      } else if (prop.propKind === 'streetLamp') {
        const armReach = prop.isAvenue ? 11 : 9.5;
        const basePt = isoToCanvas(prop.u, prop.v);
        const armGroundPt = isoToCanvas(
          prop.u + prop.armDirU * armReach,
          prop.v + prop.armDirV * armReach
        );
        casters.push({
          kind: 'ellipse',
          cx: basePt.x,
          cy: basePt.y,
          rx: 2.0,
          ry: 1.1,
          height: prop.height * 0.68,
        });
        const radiusX = prop.isAvenue ? 74 : 60;
        registerLight({
          id: prop.id,
          x: armGroundPt.x,
          y: armGroundPt.y,
          radiusX,
          radiusY: radiusX * 0.62,
          tint: 0xffd285,
          alpha: prop.isAvenue ? 0.8 : 0.72,
          bulbX: armGroundPt.x,
          bulbY: armGroundPt.y - prop.height,
          bulbRadius: prop.isAvenue ? 8.0 : 6.8,
          bulbTint: 0xffebc2,
          kind: 'streetLamp',
          beamWidth: prop.isAvenue ? 44 : 36,
          beamHeight: prop.height + 6,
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
        const lampRx = 62;
        registerLight({
          id: prop.id,
          x: c.x,
          y: c.y,
          radiusX: lampRx,
          radiusY: lampRx * 0.62,
          tint: 0xffd58f,
          alpha: 0.76,
          bulbX: c.x,
          bulbY: c.y - prop.height - 1.5,
          bulbRadius: 7.5,
          bulbTint: 0xffebba,
          kind: 'lamp',
        });
      } else if (prop.propKind === 'busStopShelter') {
        const bBack = isoToCanvas(prop.uMin, prop.vMax);
        const bRight = isoToCanvas(prop.uMax, prop.vMax);
        const bFront = isoToCanvas(prop.uMax, prop.vMin);
        const bLeft = isoToCanvas(prop.uMin, prop.vMin);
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
          height: prop.height,
        });

        const shelterPt = isoToCanvas(prop.u, prop.v);
        // Shift ground light pool slightly toward the bus bay so warm LED light illuminates both platform & bay
        const poolU = prop.streetAxis === 'u' ? prop.u - prop.sideSign * 2.5 : prop.u;
        const poolV = prop.streetAxis === 'v' ? prop.v - prop.sideSign * 2.5 : prop.v;
        const poolPt = isoToCanvas(poolU, poolV);

        // Citylight display cabinet backlit glow on exit end of shelter
        const clAlong = 10.3;
        const clU = prop.streetAxis === 'u' ? prop.u : prop.u + prop.travelDir * clAlong;
        const clV = prop.streetAxis === 'u' ? prop.v + prop.travelDir * clAlong : prop.v;
        const clPt = isoToCanvas(clU, clV);

        registerLight({
          id: prop.id,
          x: poolPt.x,
          y: poolPt.y,
          radiusX: 48,
          radiusY: 30,
          tint: 0xffe4b5,
          alpha: 0.68,
          bulbX: shelterPt.x,
          bulbY: shelterPt.y - (prop.height - 2.4),
          bulbRadius: 11.0,
          bulbTint: 0xffe8ba,
          kind: 'busStopShelter',
          extraGlowX: clPt.x,
          extraGlowY: clPt.y - 8.2,
          extraGlowRadius: 8.5,
          extraGlowTint: 0xfff3d1,
        });
      } else if (prop.propKind === 'roadsideBillboard') {
        const bBack = isoToCanvas(prop.uMin, prop.vMax);
        const bRight = isoToCanvas(prop.uMax, prop.vMax);
        const bFront = isoToCanvas(prop.uMax, prop.vMin);
        const bLeft = isoToCanvas(prop.uMin, prop.vMin);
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
          height: prop.height * 0.72,
        });

        const c = isoToCanvas(prop.u, prop.v);
        const poolU = prop.axis === 'u' ? prop.u - prop.sideSign * 3.5 : prop.u;
        const poolV = prop.axis === 'v' ? prop.v - prop.sideSign * 3.5 : prop.v;
        const poolPt = isoToCanvas(poolU, poolV);
        registerLight({
          id: prop.id,
          x: poolPt.x,
          y: poolPt.y,
          radiusX: 36,
          radiusY: 24,
          tint: 0xffe8b8,
          alpha: 0.45,
          bulbX: c.x,
          bulbY: c.y - (prop.height - 2.5),
          bulbRadius: 8.0,
          bulbTint: 0xffefc8,
          kind: 'roadsideBillboard',
        });
      } else if (prop.propKind === 'cityNeonSign') {
        const bBack = isoToCanvas(prop.uMin, prop.vMax);
        const bRight = isoToCanvas(prop.uMax, prop.vMax);
        const bFront = isoToCanvas(prop.uMax, prop.vMin);
        const bLeft = isoToCanvas(prop.uMin, prop.vMin);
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
          height: prop.height * 0.78,
        });

        const c = isoToCanvas(prop.u, prop.v);
        const glowY = c.y - prop.height * 0.64;
        registerLight({
          id: prop.id,
          x: c.x,
          y: c.y,
          radiusX: 86,
          radiusY: 56,
          tint: prop.neonColorHex,
          alpha: 0.9,
          bulbX: c.x,
          bulbY: glowY,
          bulbRadius: 24.5,
          bulbTint: prop.neonColorHex,
          kind: 'cityNeonSign',
          extraGlowX: c.x,
          extraGlowY: glowY,
          extraGlowRadius: 12.5,
          extraGlowTint: 0xffffff,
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
        registerLight({
          id: qb.id,
          x: qc.x,
          y: qc.y - 2,
          radiusX: 36,
          radiusY: 23,
          tint: 0xa5dcff,
          alpha: 0.55,
          bulbX: qc.x,
          bulbY: qc.y - 10,
          bulbRadius: 7.0,
          bulbTint: 0xfde68a,
          kind: 'quickbox',
        });
      }
    }

    this.shadowCasters = casters;
    this.sceneStaticLights = sceneLights;
    this.streetLampLightCoords = streetLampCoords;
    this.buildShadowMesh();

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
        autoGenerateMipmaps: true,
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

    // Pending residential window bake jobs (packed into 1-2 shared 2048x2048 GPU sheets for 1-draw-call batching)
    const pendingWindowBakes: Array<{
      zIndex: number;
      quads: WindowQuad2D[];
      minX: number;
      minY: number;
      worldWidth: number;
      worldHeight: number;
    }> = [];

    const attachStaticLightSprites = (ownerId: string, ownerZIndex: number) => {
      const lt = lightById.get(ownerId);
      if (!lt) return;
      if (this.radialGlowTexture) {
        const bulb = new Sprite(this.radialGlowTexture);
        bulb.anchor.set(0.5, 0.5);
        bulb.blendMode = 'normal';
        bulb.position.set(lt.bulbX, lt.bulbY);
        const isShelter = lt.kind === 'busStopShelter';
        const isBillboard = lt.kind === 'roadsideBillboard';
        const isNeon = lt.kind === 'cityNeonSign';
        const bulbW = isShelter
          ? lt.bulbRadius * 2.4
          : isBillboard
            ? lt.bulbRadius * 2.5
            : isNeon
              ? lt.bulbRadius * 1.9
              : lt.bulbRadius * 2;
        const bulbH = isShelter
          ? lt.bulbRadius * 1.45
          : isBillboard
            ? lt.bulbRadius * 1.35
            : isNeon
              ? lt.bulbRadius * 2.35
              : lt.bulbRadius * 2;
        bulb.width = bulbW;
        bulb.height = bulbH;
        bulb.tint = lt.bulbTint;
        bulb.zIndex = ownerZIndex + (isNeon ? 0.18 : isShelter ? 0.15 : isBillboard ? 0.16 : 0.2);
        bulb.visible = false;
        this.scene3DLayer.addChild(bulb);
        this.staticLampBulbSprites.push({
          sprite: bulb,
          alphaScale: isNeon
            ? 2.05
            : isBillboard
              ? 0.55
              : isShelter
                ? 0.62
                : lt.kind === 'quickbox'
                  ? 0.85
                  : 1.0,
          minX: lt.bulbX - bulbW * 0.5,
          maxX: lt.bulbX + bulbW * 0.5,
          minY: lt.bulbY - bulbH * 0.5,
          maxY: lt.bulbY + bulbH * 0.5,
          inViewport: true,
        });

        if (
          lt.extraGlowX !== undefined &&
          lt.extraGlowY !== undefined &&
          lt.extraGlowRadius !== undefined
        ) {
          const extraGlow = new Sprite(this.radialGlowTexture);
          extraGlow.anchor.set(0.5, 0.5);
          extraGlow.blendMode = 'normal';
          extraGlow.position.set(lt.extraGlowX, lt.extraGlowY);
          const extraD = lt.extraGlowRadius * 2;
          extraGlow.width = extraD;
          extraGlow.height = isNeon ? extraD * 1.4 : extraD;
          extraGlow.tint = lt.extraGlowTint ?? lt.bulbTint;
          extraGlow.zIndex = ownerZIndex + (isNeon ? 0.19 : isShelter ? 0.15 : 0.2);
          extraGlow.visible = false;
          this.scene3DLayer.addChild(extraGlow);
          this.staticLampBulbSprites.push({
            sprite: extraGlow,
            alphaScale: isNeon ? 1.25 : 0.54,
            minX: lt.extraGlowX - lt.extraGlowRadius,
            maxX: lt.extraGlowX + lt.extraGlowRadius,
            minY: lt.extraGlowY - lt.extraGlowRadius * (isNeon ? 1.4 : 1),
            maxY: lt.extraGlowY + lt.extraGlowRadius * (isNeon ? 1.4 : 1),
            inViewport: true,
          });
        }
      }
      if (lt.kind === 'streetLamp' && lt.beamWidth && lt.beamHeight && this.lampConeTexture) {
        const beam = new Sprite(this.lampConeTexture);
        beam.anchor.set(0.5, 0);
        beam.blendMode = 'normal';
        beam.position.set(lt.bulbX, lt.bulbY);
        beam.width = lt.beamWidth;
        beam.height = lt.beamHeight;
        beam.tint = 0xffdca0;
        beam.zIndex = ownerZIndex + 0.2;
        beam.visible = false;
        this.scene3DLayer.addChild(beam);
        const halfBeamW = lt.beamWidth * 0.5;
        this.staticLampBeamSprites.push({
          sprite: beam,
          minX: lt.bulbX - halfBeamW,
          maxX: lt.bulbX + halfBeamW,
          minY: lt.bulbY,
          maxY: lt.bulbY + lt.beamHeight,
          inViewport: true,
        });
      }
    };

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
    ): number => {
      const zIndex = staticIdx * 10;
      staticIdx += 1;
      sprite.zIndex = zIndex;
      sprite.tint = this.currentBuildingTintHex;
      this.scene3DLayer.addChild(sprite);
      this.staticSprites.push(sprite);
      const depthMeta: StaticDepthMeta = {
        uMin,
        uMax,
        vMin,
        vMax,
        minX,
        maxX,
        minY,
        maxY,
        zIndex,
        visitStamp: 0,
      };
      this.staticDepthItems.push(depthMeta);

      // Register in lightweight spatial grid for O(1) dynamic zIndex candidate queries
      const cx0 = Math.floor(minX / STATIC_DEPTH_GRID_CELL_SIZE);
      const cx1 = Math.floor(maxX / STATIC_DEPTH_GRID_CELL_SIZE);
      const cy0 = Math.floor(minY / STATIC_DEPTH_GRID_CELL_SIZE);
      const cy1 = Math.floor(maxY / STATIC_DEPTH_GRID_CELL_SIZE);
      for (let cy = cy0; cy <= cy1; cy++) {
        const rowPrefix = cy << 16;
        for (let cx = cx0; cx <= cx1; cx++) {
          const cellKey = rowPrefix | (cx & 0xffff);
          let bucket = this.staticSpatialGrid.get(cellKey);
          if (!bucket) {
            bucket = [];
            this.staticSpatialGrid.set(cellKey, bucket);
          }
          bucket.push(depthMeta);
        }
      }

      this.maxStaticZIndex = zIndex;
      return zIndex;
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
        const bZIndex = addStaticSprite(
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
        this.staticBuildingZIndexById.set(b.id, bZIndex);

        const winQuads = collectResidentialLitWindows(b);
        if (winQuads.length > 0) {
          let wMinX = Infinity;
          let wMaxX = -Infinity;
          let wMinY = Infinity;
          let wMaxY = -Infinity;
          for (let q = 0; q < winQuads.length; q++) {
            const wq = winQuads[q];
            if (wq.x0 < wMinX) wMinX = wq.x0;
            if (wq.x1 < wMinX) wMinX = wq.x1;
            if (wq.x2 < wMinX) wMinX = wq.x2;
            if (wq.x3 < wMinX) wMinX = wq.x3;
            if (wq.x0 > wMaxX) wMaxX = wq.x0;
            if (wq.x1 > wMaxX) wMaxX = wq.x1;
            if (wq.x2 > wMaxX) wMaxX = wq.x2;
            if (wq.x3 > wMaxX) wMaxX = wq.x3;
            if (wq.y0 < wMinY) wMinY = wq.y0;
            if (wq.y1 < wMinY) wMinY = wq.y1;
            if (wq.y2 < wMinY) wMinY = wq.y2;
            if (wq.y3 < wMinY) wMinY = wq.y3;
            if (wq.y0 > wMaxY) wMaxY = wq.y0;
            if (wq.y1 > wMaxY) wMaxY = wq.y1;
            if (wq.y2 > wMaxY) wMaxY = wq.y2;
            if (wq.y3 > wMaxY) wMaxY = wq.y3;
          }
          const minX = Math.floor(wMinX - WINDOW_GLOW_PAD);
          const maxX = Math.ceil(wMaxX + WINDOW_GLOW_PAD);
          const minY = Math.floor(wMinY - WINDOW_GLOW_PAD);
          const maxY = Math.ceil(wMaxY + WINDOW_GLOW_PAD);
          pendingWindowBakes.push({
            zIndex: bZIndex + 0.1,
            quads: winQuads,
            minX,
            minY,
            worldWidth: Math.max(1, maxX - minX),
            worldHeight: Math.max(1, maxY - minY),
          });
        }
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
      const propZIndex = addStaticSprite(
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
      attachStaticLightSprites(staticEntry.prop.id, propZIndex);

      if (
        staticEntry.prop.propKind === 'fountain' &&
        (staticEntry.prop.id === 'park_central_fountain' || this.fountainAnimContainer === null)
      ) {
        const fc = isoToCanvas(staticEntry.prop.u, staticEntry.prop.v);
        const rx = staticEntry.prop.radius * 1.42;
        const ry = staticEntry.prop.radius * 0.71;
        this.setupFountainAnimationOverlay(fc.x, fc.y, rx, ry, propZIndex + 0.05);
      }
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
          const qbZIndex = addStaticSprite(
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
          attachStaticLightSprites(entry.entity.id, qbZIndex);
        } else {
          appendStaticEntry(entry.item);
        }
      }
    } else {
      for (let i = 0; i < staticItems.length; i++) {
        appendStaticEntry(staticItems[i]);
      }
    }

    // 5. Shelf-pack all residential glowing window overlays into compact shared GPU atlas sheet(s)
    //    and mount them in `scene3DLayer` at `buildingSprite.zIndex + 0.1` for 100% native Z-occlusion
    if (pendingWindowBakes.length > 0) {
      const sheets: Array<{
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        placed: Array<{
          zIndex: number;
          sx: number;
          sy: number;
          sw: number;
          sh: number;
          drawX: number;
          drawY: number;
        }>;
      }> = [];

      const createSheet = () => {
        const canvas = document.createElement('canvas');
        canvas.width = WINDOW_ATLAS_MAX_SIZE;
        canvas.height = WINDOW_ATLAS_MAX_SIZE;
        const ctx = canvas.getContext('2d')!;
        const s = { canvas, ctx, placed: [] as typeof sheets[number]['placed'] };
        sheets.push(s);
        return s;
      };

      let curSheet = createSheet();
      let cursorX = WINDOW_ATLAS_GUTTER;
      let cursorY = WINDOW_ATLAS_GUTTER;
      let rowHeight = 0;

      for (let i = 0; i < pendingWindowBakes.length; i++) {
        const job = pendingWindowBakes[i];
        const sw = Math.min(WINDOW_ATLAS_MAX_SIZE - WINDOW_ATLAS_GUTTER * 2, job.worldWidth);
        const sh = Math.min(WINDOW_ATLAS_MAX_SIZE - WINDOW_ATLAS_GUTTER * 2, job.worldHeight);

        if (cursorX + sw + WINDOW_ATLAS_GUTTER > WINDOW_ATLAS_MAX_SIZE) {
          cursorX = WINDOW_ATLAS_GUTTER;
          cursorY += rowHeight + WINDOW_ATLAS_GUTTER;
          rowHeight = 0;
        }
        if (cursorY + sh + WINDOW_ATLAS_GUTTER > WINDOW_ATLAS_MAX_SIZE) {
          curSheet = createSheet();
          cursorX = WINDOW_ATLAS_GUTTER;
          cursorY = WINDOW_ATLAS_GUTTER;
          rowHeight = 0;
        }

        const wCtx = curSheet.ctx;
        wCtx.save();
        wCtx.beginPath();
        wCtx.rect(cursorX, cursorY, sw, sh);
        wCtx.clip();
        wCtx.translate(cursorX - job.minX, cursorY - job.minY);

        for (let q = 0; q < job.quads.length; q++) {
          const wq = job.quads[q];
          wCtx.globalAlpha = wq.brightness;
          wCtx.shadowBlur = wq.shadowBlur;
          wCtx.shadowColor = wq.glowColor;
          wCtx.fillStyle = wq.fillColor;
          wCtx.beginPath();
          wCtx.moveTo(wq.x0, wq.y0);
          wCtx.lineTo(wq.x1, wq.y1);
          wCtx.lineTo(wq.x2, wq.y2);
          wCtx.lineTo(wq.x3, wq.y3);
          wCtx.closePath();
          wCtx.fill();
        }
        wCtx.restore();

        curSheet.placed.push({
          zIndex: job.zIndex,
          sx: cursorX,
          sy: cursorY,
          sw,
          sh,
          drawX: job.minX,
          drawY: job.minY,
        });

        cursorX += sw + WINDOW_ATLAS_GUTTER;
        if (sh > rowHeight) rowHeight = sh;
      }

      for (let si = 0; si < sheets.length; si++) {
        const s = sheets[si];
        if (s.placed.length === 0) {
          s.canvas.width = 0;
          s.canvas.height = 0;
          continue;
        }
        const source = new CanvasSource({
          resource: s.canvas,
          scaleMode: 'linear',
          addressMode: 'clamp-to-edge',
          resolution: 1,
          autoGenerateMipmaps: false,
        });
        this.ownedScene3DSources.push(source);
        this.ownedWindowAtlasCanvases.push(s.canvas);

        for (let pi = 0; pi < s.placed.length; pi++) {
          const p = s.placed[pi];
          const tex = new Texture({
            source,
            frame: new Rectangle(p.sx, p.sy, p.sw, p.sh),
          });
          this.ownedScene3DTextures.push(tex);

          const sp = new Sprite(tex);
          sp.blendMode = 'normal';
          sp.x = p.drawX;
          sp.y = p.drawY;
          sp.width = p.sw;
          sp.height = p.sh;
          sp.zIndex = p.zIndex;
          sp.visible = false;
          this.scene3DLayer.addChild(sp);
          this.buildingWindowSprites.push({
            sprite: sp,
            minX: p.drawX,
            maxX: p.drawX + p.sw,
            minY: p.drawY,
            maxY: p.drawY + p.sh,
            inViewport: true,
          });
        }
      }
    }

    this.lastAppliedLampIntensityKey = -1;
    this.lastAppliedWindowAlphaKey = -1;
    this.currentScene3DKey = key;
  }

  /**
   * Updates dynamic sun/moon shadows, ground-only `multiply` lightmap (strictly beneath 3D buildings),
   * 3D building ambient tint, per-vehicle street-lamp illumination, and Z-occluded bulbs, cones & windows.
   */
  updateDayNightLighting(
    gameMinutes: number,
    activeCouriers: readonly PixiActiveCourierInput[],
    _baseDepot: BaseDepotSpec,
    viewBounds: WorldViewBounds,
    vw: number,
    vh: number,
    camX: number,
    camY: number,
    effectiveZoom: number,
    buses: readonly PixiCityBusInput[] = [],
    npcCars: readonly PixiNpcCarInput[] = []
  ): void {
    if (!this.isReady() || !this.app || this.contextLost) return;

    if (!this.lightingEnabled) {
      if (this.lightmapSprite) {
        this.lightmapSprite.visible = false;
      }
      return;
    }

    const state = computeDayNightLighting(gameMinutes);

    // 1. Dynamic cast shadows (smooth per-frame vertex update on 1 pre-allocated GPU Mesh)
    this.rebuildDynamicShadows(
      state.shadowDx,
      state.shadowDy,
      state.shadowAlpha,
      state.shadowTintHex
    );

    // 2. Apply smooth ambient tint to static 3D solids (buildings, props, parked vehicles)
    this.applyBuildingAmbientTint(state.buildingAmbientTintHex);

    // 3. Zero-cost fast path during full bright daylight
    if (state.isFullDaylight) {
      if (this.lightmapSprite) {
        this.lightmapSprite.visible = false;
      }
      this.applyStaticLampLightVisibility(0);
      this.applyBuildingWindowVisibility(0);
      for (const slot of this.activeCourierPool.values()) {
        if (slot.sprite.visible) {
          slot.sprite.tint = 0xffffff;
        }
      }
      for (const slot of this.busPool.values()) {
        if (slot.sprite.visible) {
          slot.sprite.tint = 0xffffff;
        }
      }
      for (const slot of this.npcCarPool.values()) {
        if (slot.sprite.visible) {
          slot.sprite.tint = 0xffffff;
        }
      }
      for (let i = 0; i < this.vehicleBloomPool.length; i++) {
        this.vehicleBloomPool[i].visible = false;
      }
      return;
    }

    if (!this.lightmapRT || !this.lightmapSprite || !this.radialGlowTexture || !this.headlightConeTexture) {
      return;
    }

    const nightInt = state.nightLightsIntensity;
    this.applyStaticLampLightVisibility(nightInt);
    this.applyBuildingWindowVisibility(state.warmWindowAlpha);

    this.ensureLightmapSize(vw, vh);

    let glowIdx = 0;
    let coneIdx = 0;
    let vehicleBloomIdx = 0;

    const pushLightmapGlow = (
      x: number,
      y: number,
      radiusX: number,
      radiusY: number,
      tint: number,
      alpha: number
    ) => {
      if (alpha <= 0.01) return;
      if (
        x + radiusX < viewBounds.minX ||
        x - radiusX > viewBounds.maxX ||
        y + radiusY < viewBounds.minY ||
        y - radiusY > viewBounds.maxY
      ) {
        return;
      }
      const sp = this.getPooledSprite(
        this.lightmapGlowPool,
        this.lightmapScene,
        this.radialGlowTexture!,
        0.5,
        0.5,
        glowIdx++
      );
      sp.position.set(x, y);
      sp.width = radiusX * 2;
      sp.height = radiusY * 2;
      sp.tint = tint;
      sp.alpha = alpha;
      sp.visible = true;
    };

    const pushVehicleBloom = (
      x: number,
      y: number,
      radius: number,
      tint: number,
      alpha: number,
      zIndex: number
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
      const sp = this.getPooledSprite(
        this.vehicleBloomPool,
        this.scene3DLayer,
        this.radialGlowTexture!,
        0.5,
        0.5,
        vehicleBloomIdx++,
        'normal'
      );
      const diameter = radius * 2;
      sp.position.set(x, y);
      sp.width = diameter;
      sp.height = diameter;
      sp.tint = tint;
      sp.alpha = alpha > 0.92 ? 0.92 : alpha;
      const nextZ = Math.round(zIndex * 4) * 0.25;
      if (Math.abs(sp.zIndex - nextZ) > 0.05) {
        sp.zIndex = nextZ;
      }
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
      const sp = this.getPooledSprite(
        this.lightmapConePool,
        this.lightmapScene,
        this.headlightConeTexture!,
        0.05,
        0.5,
        coneIdx++
      );
      sp.position.set(x, y);
      sp.rotation = angle;
      sp.width = length;
      sp.height = width;
      sp.tint = tint;
      sp.alpha = alpha;
      sp.visible = true;
    };

    const streetCoords = this.hasLastCullBounds
      ? this.visibleStreetLampCoords
      : this.streetLampLightCoords;
    const lampRadiusSq = 75 * 75;
    const shouldUpdateLampTint = this.lampTintFrameCounter === 0;
    this.lampTintFrameCounter = (this.lampTintFrameCounter + 1) % 3;

    // 4. Update per-vehicle tint (brightening smoothly under visible street lamps every 3rd frame)
    //    + ground light pools & headlights
    if (nightInt > 0.01) {
      const bloomScale = 0.36 * nightInt;

      // 4a. Ground-only elliptical light pools for physical static lights
      const sceneLights = this.sceneStaticLights;
      for (let i = 0; i < sceneLights.length; i++) {
        const lt = sceneLights[i];
        pushLightmapGlow(lt.x, lt.y, lt.radiusX, lt.radiusY, lt.tint, lt.alpha * nightInt);
      }

      // 4b. Active couriers: headlight cones on ground, Z-occluded headlight/taillight dots,
      //     and dynamic vehicle tint brightening when passing within 75px of a visible street lamp
      for (let i = 0; i < activeCouriers.length; i++) {
        const c = activeCouriers[i];
        const slot = this.activeCourierPool.get(c.slotIndex);
        let courierZ = this.maxStaticZIndex + 10;

        if (slot && slot.sprite.visible) {
          courierZ = slot.sprite.zIndex;
          if (shouldUpdateLampTint) {
            let minDistSq = lampRadiusSq;
            for (let li = 0; li < streetCoords.length; li++) {
              const dx = c.x - streetCoords[li].x;
              const dy = c.y - streetCoords[li].y;
              const dSq = dx * dx + dy * dy;
              if (dSq < minDistSq) {
                minDistSq = dSq;
              }
            }
            if (minDistSq < lampRadiusSq) {
              const factor = smoothstepUnit(75, 18, Math.sqrt(minDistSq)) * nightInt;
              slot.sprite.tint = lerpTintHex(state.buildingAmbientTintHex, 0xfff2d6, factor);
            } else {
              slot.sprite.tint = state.buildingAmbientTintHex;
            }
          }
        }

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
        const vehR = isVan ? 30 : 20;
        pushLightmapGlow(c.x, c.y - 4, vehR, vehR * 0.65, 0xffe8ba, 0.48 * nightInt);

        // Front headlight dot & red taillight bloom inside scene3DLayer (100% occluded behind buildings)
        pushVehicleBloom(hx, hy, isVan ? 9.0 : 6.2, 0xfff8df, bloomScale * 1.4, courierZ + 0.2);
        pushVehicleBloom(rx, ry, isVan ? 7.2 : 5.0, 0xff3b30, bloomScale * 1.25, courierZ + 0.2);
      }

      // 4c. City buses on route: dual front headlight cones, warm cabin glow, street-lamp tinting,
      //     Z-occluded headlight/taillight dots, and amber left turn-signal bloom when merging
      for (let i = 0; i < buses.length; i++) {
        const bus = buses[i];
        const slot = this.busPool.get(bus.id);
        let busZ = this.maxStaticZIndex + 10;

        if (slot && slot.sprite.visible) {
          busZ = slot.sprite.zIndex;
          if (bus.inService === false) {
            slot.sprite.tint = state.buildingAmbientTintHex;
            continue;
          }
          if (shouldUpdateLampTint) {
            let minDistSq = lampRadiusSq;
            for (let li = 0; li < streetCoords.length; li++) {
              const dx = bus.x - streetCoords[li].x;
              const dy = bus.y - streetCoords[li].y;
              const dSq = dx * dx + dy * dy;
              if (dSq < minDistSq) {
                minDistSq = dSq;
              }
            }
            if (minDistSq < lampRadiusSq) {
              const factor = smoothstepUnit(75, 18, Math.sqrt(minDistSq)) * nightInt;
              slot.sprite.tint = lerpTintHex(state.buildingAmbientTintHex, 0xfff2d6, factor);
            } else {
              slot.sprite.tint = state.buildingAmbientTintHex;
            }
          }
        } else if (bus.inService === false) {
          continue;
        }

        const cosA = Math.cos(bus.angle);
        const sinA = Math.sin(bus.angle);
        // Right-hand perpendicular in canvas screen space (+right = (-sinA, cosA), -left = (sinA, -cosA))
        const rightX = -sinA;
        const rightY = cosA;
        const frontOff = 15.2;
        const rearOff = 14.4;
        const sideHalf = 3.4;
        const zOff = 4.6;

        const flx = bus.x + cosA * frontOff - rightX * sideHalf;
        const fly = bus.y + sinA * frontOff - rightY * sideHalf - zOff;
        const frx = bus.x + cosA * frontOff + rightX * sideHalf;
        const fry = bus.y + sinA * frontOff + rightY * sideHalf - zOff;

        const rlx = bus.x - cosA * rearOff - rightX * sideHalf;
        const rly = bus.y - sinA * rearOff - rightY * sideHalf - zOff;
        const rrx = bus.x - cosA * rearOff + rightX * sideHalf;
        const rry = bus.y - sinA * rearOff + rightY * sideHalf - zOff;

        // Dual strong front headlight cones on ground lightmap (range 118, width 66)
        pushHeadlightCone(flx, fly, bus.angle, 118, 66, 0xfff4d6, 0.96 * nightInt);
        pushHeadlightCone(frx, fry, bus.angle, 118, 66, 0xfff4d6, 0.96 * nightInt);

        // Warm interior cabin glow spilled around the bus body
        pushLightmapGlow(bus.x, bus.y - 5, 38, 24, 0xffe4a3, 0.58 * nightInt);

        // Z-occluded front headlight & rear red taillight blooms
        pushVehicleBloom(flx, fly, 8.8, 0xfff8df, bloomScale * 1.45, busZ + 0.2);
        pushVehicleBloom(frx, fry, 8.8, 0xfff8df, bloomScale * 1.45, busZ + 0.2);
        const tailAlpha = bloomScale * (bus.isStopped ? 1.55 : 1.22);
        const tailRadius = bus.isStopped ? 8.2 : 6.8;
        pushVehicleBloom(rlx, rly, tailRadius, 0xff3b30, tailAlpha, busZ + 0.2);
        pushVehicleBloom(rrx, rry, tailRadius, 0xff3b30, tailAlpha, busZ + 0.2);

        // Amber left turn-signal bloom on front-left & rear-left corners when merging out of a bay
        if (bus.leftBlinkerOn) {
          const blinkAlpha = Math.min(0.65, Math.max(0.24, bloomScale * 1.8));
          pushVehicleBloom(flx, fly - 1.5, 8.4, 0xf59e0b, blinkAlpha, busZ + 0.25);
          pushVehicleBloom(rlx, rly - 1.5, 8.0, 0xf59e0b, blinkAlpha, busZ + 0.25);
        }
      }

      // 4d. On-screen NPC civilian cars: compact front headlight cones, street-lamp tinting,
      //     and Z-occluded headlight & red taillight blooms
      for (let i = 0; i < npcCars.length; i++) {
        const car = npcCars[i];
        const slot = this.npcCarPool.get(car.id);
        if (!slot || !slot.sprite.visible) continue;

        const carZ = slot.sprite.zIndex;
        if (shouldUpdateLampTint) {
          let minDistSq = lampRadiusSq;
          for (let li = 0; li < streetCoords.length; li++) {
            const dx = car.x - streetCoords[li].x;
            const dy = car.y - streetCoords[li].y;
            const dSq = dx * dx + dy * dy;
            if (dSq < minDistSq) {
              minDistSq = dSq;
            }
          }
          if (minDistSq < lampRadiusSq) {
            const factor = smoothstepUnit(75, 18, Math.sqrt(minDistSq)) * nightInt;
            slot.sprite.tint = lerpTintHex(state.buildingAmbientTintHex, 0xfff2d6, factor);
          } else {
            slot.sprite.tint = state.buildingAmbientTintHex;
          }
        }

        if (car.lightsOn === false) continue;

        const isSupplyVan = car.vehicleRole === 'supply_van';
        const cosA = Math.cos(car.angle);
        const sinA = Math.sin(car.angle);
        const frontOff = isSupplyVan ? 8.4 : 7.6;
        const rearOff = isSupplyVan ? 8.2 : 7.4;
        const zOff = isSupplyVan ? 4.0 : 3.6;
        const hx = car.x + cosA * frontOff;
        const hy = car.y + sinA * frontOff - zOff;
        const rx = car.x - cosA * rearOff;
        const ry = car.y - sinA * rearOff - zOff;

        pushHeadlightCone(
          hx,
          hy,
          car.angle,
          isSupplyVan ? 86 : 74,
          isSupplyVan ? 48 : 42,
          0xfff4d6,
          0.78 * nightInt
        );
        pushVehicleBloom(hx, hy, isSupplyVan ? 8.0 : 7.2, 0xfff4d6, bloomScale * 1.25, carZ + 0.2);
        pushVehicleBloom(
          rx,
          ry,
          car.isBraking ? 6.8 : 5.6,
          0xff3b30,
          bloomScale * (car.isBraking ? 1.45 : 1.15),
          carZ + 0.2
        );
      }
    } else {
      for (let i = 0; i < activeCouriers.length; i++) {
        const slot = this.activeCourierPool.get(activeCouriers[i].slotIndex);
        if (slot && slot.sprite.visible) {
          slot.sprite.tint = state.buildingAmbientTintHex;
        }
      }
      for (let i = 0; i < buses.length; i++) {
        const slot = this.busPool.get(buses[i].id);
        if (slot && slot.sprite.visible) {
          slot.sprite.tint = state.buildingAmbientTintHex;
        }
      }
      for (let i = 0; i < npcCars.length; i++) {
        const slot = this.npcCarPool.get(npcCars[i].id);
        if (slot && slot.sprite.visible) {
          slot.sprite.tint = state.buildingAmbientTintHex;
        }
      }
    }

    // Hide unused pooled sprites from previous frame
    for (let i = glowIdx; i < this.lightmapGlowPool.length; i++) {
      this.lightmapGlowPool[i].visible = false;
    }
    for (let i = coneIdx; i < this.lightmapConePool.length; i++) {
      this.lightmapConePool[i].visible = false;
    }
    for (let i = vehicleBloomIdx; i < this.vehicleBloomPool.length; i++) {
      this.vehicleBloomPool[i].visible = false;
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
  }

  /**
   * Renders the Base loading zone and active orange courier routes on separate Graphics objects
   * inside `groundOverlayLayer` (strictly below `streetLabelsLayer`, `shadowLayer`, and `scene3DLayer`).
   * Loading zone never rebuilds on route/zoom changes, and routes use 3 coarse width tiers with
   * fast reference-equality short-circuiting so continuous pinch-zoom never retriangulates routes.
   */
  syncGroundOverlays(
    loadingZone: BaseLoadingZoneSpec | null,
    routes: readonly (readonly Point[])[],
    invScale: number
  ): void {
    if (!this.isReady()) return;

    // 1. Base loading zone (rebuilt strictly when loading zone bounds change)
    const lzKey = loadingZone
      ? `${loadingZone.uMin},${loadingZone.uMax},${loadingZone.vMin},${loadingZone.vMax}`
      : 'none';
    if (lzKey !== this.lastLoadingZoneKey) {
      this.lastLoadingZoneKey = lzKey;
      const lzGfx = this.loadingZoneGfx;
      lzGfx.clear();

      if (loadingZone) {
        const p0 = isoToCanvas(loadingZone.uMin, loadingZone.vMin);
        const p1 = isoToCanvas(loadingZone.uMax, loadingZone.vMin);
        const p2 = isoToCanvas(loadingZone.uMax, loadingZone.vMax);
        const p3 = isoToCanvas(loadingZone.uMin, loadingZone.vMax);

        lzGfx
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
          this.traceDashedSegment(lzGfx, a.x, a.y, b.x, b.y, 4, 3);
        }
        lzGfx.stroke({
          color: 0xf59e0b,
          alpha: 0.72,
          width: 1.25,
          cap: 'butt',
          join: 'bevel',
        });

        const dockIn0 = isoToCanvas(loadingZone.uMax - 3.2, loadingZone.vMin + 2.0);
        const dockIn1 = isoToCanvas(loadingZone.uMax - 0.6, loadingZone.vMin + 2.0);
        const dockIn2 = isoToCanvas(loadingZone.uMax - 0.6, loadingZone.vMax - 2.0);
        const dockIn3 = isoToCanvas(loadingZone.uMax - 3.2, loadingZone.vMax - 2.0);
        lzGfx
          .moveTo(dockIn0.x, dockIn0.y)
          .lineTo(dockIn1.x, dockIn1.y)
          .lineTo(dockIn2.x, dockIn2.y)
          .lineTo(dockIn3.x, dockIn3.y)
          .closePath()
          .fill({ color: 0xf97316, alpha: 0.34 });

        const tip = isoToCanvas(loadingZone.stopU + 2.4, loadingZone.stopV);
        const wingL = isoToCanvas(loadingZone.stopU - 1.6, loadingZone.stopV - 3.0);
        const wingR = isoToCanvas(loadingZone.stopU - 1.6, loadingZone.stopV + 3.0);
        lzGfx
          .moveTo(wingL.x, wingL.y)
          .lineTo(tip.x, tip.y)
          .lineTo(wingR.x, wingR.y)
          .stroke({
            color: 0xfbbf24,
            alpha: 0.78,
            width: 1.35,
            cap: 'butt',
            join: 'bevel',
          });
      }
    }

    // 2. Active courier routes (O(routes.length) fast path + 3 coarse width tiers -> 0 rebuilds on smooth zoom)
    const widthTier: 0 | 1 | 2 = invScale < 0.85 ? 0 : invScale < 1.25 ? 1 : 2;
    if (
      widthTier === this.lastRouteWidthTier &&
      routes.length === this.lastRouteRefs.length &&
      this.lastRoutesKey !== null
    ) {
      let sameRefs = true;
      for (let i = 0; i < routes.length; i++) {
        if (routes[i] !== this.lastRouteRefs[i] || routes[i].length !== this.lastRouteLengths[i]) {
          sameRefs = false;
          break;
        }
      }
      if (sameRefs) {
        return;
      }
    }

    let routesKey = `t:${widthTier}`;
    let hasValidRoute = false;
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      const len = r.length;
      if (len < 2) continue;
      hasValidRoute = true;
      const first = r[0];
      const mid = r[len >> 1];
      const last = r[len - 1];
      let checksum = 0;
      for (let p = 0; p < len; p++) {
        const pt = r[p];
        checksum = (Math.imul(checksum, 31) + Math.round(pt.x) * 17 + Math.round(pt.y)) | 0;
      }
      routesKey += `|${len}:${Math.round(first.x)},${Math.round(first.y)}>${Math.round(mid.x)},${Math.round(mid.y)}>${Math.round(last.x)},${Math.round(last.y)}#${checksum}`;
    }

    this.lastRouteRefs.length = routes.length;
    this.lastRouteLengths.length = routes.length;
    for (let i = 0; i < routes.length; i++) {
      this.lastRouteRefs[i] = routes[i];
      this.lastRouteLengths[i] = routes[i].length;
    }
    this.lastRouteWidthTier = widthTier;

    if (routesKey === this.lastRoutesKey) {
      return;
    }
    this.lastRoutesKey = routesKey;

    const rGfx = this.routesGfx;
    rGfx.clear();

    if (hasValidRoute) {
      const tierInv = ROUTE_TIER_INV_SCALES[widthTier];
      for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        if (route.length < 2) continue;
        rGfx.moveTo(route[0].x, route[0].y);
        for (let p = 1; p < route.length; p++) {
          rGfx.lineTo(route[p].x, route[p].y);
        }
      }
      rGfx.stroke({
        color: 0x0f172a,
        alpha: 0.58,
        width: 4.2 * tierInv,
        cap: 'butt',
        join: 'bevel',
      });

      for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        if (route.length < 2) continue;
        rGfx.moveTo(route[0].x, route[0].y);
        for (let p = 1; p < route.length; p++) {
          rGfx.lineTo(route[p].x, route[p].y);
        }
      }
      rGfx.stroke({
        color: 0xf97316,
        alpha: 1,
        width: 2.1 * tierInv,
        cap: 'butt',
        join: 'bevel',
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
      const nextZ = this.computeDynamicZIndex(rack);
      if (Math.abs(rackSlot.sprite.zIndex - nextZ) > 1e-4) {
        rackSlot.sprite.zIndex = nextZ;
      }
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
        const nextZ = this.computeDynamicZIndex({
          uMin: van.u - 5.0,
          uMax: van.u + 5.0,
          vMin: van.v - 9.6,
          vMax: van.v + 9.6,
        });
        if (Math.abs(slot.sprite.zIndex - nextZ) > 1e-4) {
          slot.sprite.zIndex = nextZ;
        }
        slot.lastScene3DKey = this.currentScene3DKey;
      }
      slot.sprite.visible = true;
    }

    for (const [vanIndex, slot] of this.parkedVanPool.entries()) {
      if (!activeParkedIndices.has(vanIndex)) {
        slot.sprite.visible = false;
      }
    }

    // 3. Active couriers on route (<= 6 slots) — vehicle & floating cargo badge split into independent GPU pools
    //    so pinch-zoom NEVER redraws vehicle canvases or uploads texImage2D!
    const visibleCourierSlots = this.reusableVisibleCourierSlots;
    visibleCourierSlots.clear();
    const badgeScale = Math.max(0.75, Math.min(1.55, invScale));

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

      const isVan = c.vehicleType === 'van';
      const courierStateKey = isVan
        ? `${c.vehicleType}|${Math.round(c.angle * 28)}|${c.withRider ? 1 : 0}|${c.isDelivering ? 1 : 0}|${c.condition ?? ''}|${c.tier ?? ''}|${spriteScale}`
        : `${c.vehicleType}|${Math.round(c.angle * 28)}|${c.withRider ? 1 : 0}|${c.isDelivering ? 1 : 0}|${c.scooterModelId ?? ''}|${spriteScale}`;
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
        if (isVan) {
          drawIsometricDeliveryVan(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            wheelPhase: 0,
            isDelivering: c.isDelivering,
            condition: c.condition ?? 'used',
            tier: c.tier ?? 'standard',
            courierSlotIndex: c.slotIndex,
            cargoCount: undefined,
            cargoCapacity: c.cargoCapacity,
          });
        } else if (c.vehicleType === 'scooter') {
          drawIsometricScooter(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            withRider: c.withRider,
            wheelPhase: 0,
            modelId: c.scooterModelId ?? 'scooter_city',
            isDelivering: c.isDelivering,
            courierSlotIndex: c.slotIndex,
            cargoCount: undefined,
            cargoCapacity: c.cargoCapacity,
          });
        } else {
          drawIsometricBicycle(cCtx, {
            x: c.x,
            y: c.y,
            angle: c.angle,
            withRider: c.withRider,
            wheelPhase: 0,
            isDelivering: c.isDelivering,
            courierSlotIndex: c.slotIndex,
            cargoCount: undefined,
            cargoCapacity: c.cargoCapacity,
          });
        }
        cCtx.restore();
        slot.source.update();
        slot.lastStateKey = courierStateKey;
      }

      const wasVisible = slot.sprite.visible;
      slot.sprite.x = c.x - ACTIVE_COURIER_ORIGIN_X;
      slot.sprite.y = c.y - ACTIVE_COURIER_ORIGIN_Y;
      slot.sprite.width = ACTIVE_COURIER_WORLD_W;
      slot.sprite.height = ACTIVE_COURIER_WORLD_H;
      const needsZUpdate =
        !wasVisible ||
        slot.lastScene3DKey !== this.currentScene3DKey ||
        Number.isNaN(slot.lastZCalcX) ||
        Math.hypot(c.x - slot.lastZCalcX, c.y - slot.lastZCalcY) >= 6;
      let courierZ = slot.sprite.zIndex;
      if (needsZUpdate) {
        const nextZ = this.computeDynamicZIndex({
          uMin: c.uMin,
          uMax: c.uMax,
          vMin: c.vMin,
          vMax: c.vMax,
        });
        if (Math.abs(slot.sprite.zIndex - nextZ) > 1e-4) {
          slot.sprite.zIndex = nextZ;
        }
        courierZ = slot.sprite.zIndex;
        slot.lastZCalcX = c.x;
        slot.lastZCalcY = c.y;
        slot.lastScene3DKey = this.currentScene3DKey;
      }
      slot.sprite.visible = true;

      // Dedicated GPU-scaled floating badge (`#N • cargo/cap`) baked strictly when cargo count changes
      const existingBadge = this.activeCourierBadgePool.get(c.slotIndex) ?? null;
      const badgeSlot = this.ensureDynamicSlot(
        existingBadge,
        BADGE_WORLD_W,
        BADGE_WORLD_H,
        spriteScale,
        { anchorX: 0.5, anchorY: 1, applyAmbientTint: false }
      );
      if (badgeSlot !== existingBadge) {
        this.activeCourierBadgePool.set(c.slotIndex, badgeSlot);
      }

      const badgeStateKey = `${c.slotIndex}|${c.cargoCount}/${c.cargoCapacity}|${spriteScale}`;
      if (badgeSlot.lastStateKey !== badgeStateKey) {
        const bCtx = badgeSlot.ctx;
        bCtx.setTransform(1, 0, 0, 1, 0, 0);
        bCtx.clearRect(0, 0, badgeSlot.canvas.width, badgeSlot.canvas.height);
        bCtx.save();
        bCtx.setTransform(spriteScale, 0, 0, spriteScale, 0, 0);
        drawCourierFloatingBadge(
          bCtx,
          { x: BADGE_WORLD_W * 0.5, y: BADGE_WORLD_H - 3 },
          c.cargoCount,
          c.cargoCapacity,
          1,
          c.slotIndex
        );
        bCtx.restore();
        badgeSlot.source.update();
        badgeSlot.lastStateKey = badgeStateKey;
      }

      const badgeOffsetY = c.vehicleType === 'van' ? 26 : c.withRider ? 24 : 16;
      badgeSlot.sprite.x = c.x;
      badgeSlot.sprite.y = c.y - badgeOffsetY;
      badgeSlot.sprite.width = BADGE_WORLD_W * badgeScale;
      badgeSlot.sprite.height = BADGE_WORLD_H * badgeScale;
      const badgeZ = courierZ + 0.05;
      if (Math.abs(badgeSlot.sprite.zIndex - badgeZ) > 1e-4) {
        badgeSlot.sprite.zIndex = badgeZ;
      }
      badgeSlot.sprite.visible = true;
    }

    for (const [slotIndex, slot] of this.activeCourierPool.entries()) {
      if (!visibleCourierSlots.has(slotIndex)) {
        slot.sprite.visible = false;
      }
    }
    for (const [slotIndex, badgeSlot] of this.activeCourierBadgePool.entries()) {
      if (!visibleCourierSlots.has(slotIndex)) {
        badgeSlot.sprite.visible = false;
      }
    }

    // 4. City Buses (reusable GPU sprite pool in scene3DLayer with depth sorting & night tint)
    const visibleBusIds = this.reusableVisibleBusIds;
    visibleBusIds.clear();
    const buses = input.buses;
    if (buses && buses.length > 0) {
      for (let i = 0; i < buses.length; i++) {
        const bus = buses[i];
        visibleBusIds.add(bus.id);

        const prevSlot = this.busPool.get(bus.id) ?? null;
        const slot = this.ensureDynamicSlot(prevSlot, BUS_WORLD_W, BUS_WORLD_H, spriteScale);
        if (slot !== prevSlot) {
          this.busPool.set(bus.id, slot);
        }

        const wasVisible = slot.sprite.visible;
        const angleBucket = Math.round(bus.angle * 40);
        const busStateKey = `bus:${bus.lineNumber}:${angleBucket}:${bus.leftBlinkerOn ? 1 : 0}:${bus.isStopped ? 1 : 0}:${bus.interiorLightsOn ? 1 : 0}:${spriteScale}`;
        if (slot.lastStateKey !== busStateKey) {
          const bCtx = slot.ctx;
          bCtx.setTransform(1, 0, 0, 1, 0, 0);
          bCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
          bCtx.save();
          bCtx.scale(spriteScale, spriteScale);
          drawIsometricCityBus(bCtx, {
            x: BUS_ORIGIN_X,
            y: BUS_ORIGIN_Y,
            angle: bus.angle,
            wheelPhase: 0,
            lineNumber: bus.lineNumber,
            interiorLightsOn: Boolean(bus.interiorLightsOn),
            leftBlinkerOn: bus.leftBlinkerOn,
            isStopped: bus.isStopped,
          });
          bCtx.restore();
          slot.source.update();
          slot.lastStateKey = busStateKey;
        }

        slot.sprite.x = bus.x - BUS_ORIGIN_X;
        slot.sprite.y = bus.y - BUS_ORIGIN_Y;
        const needsZUpdate =
          !wasVisible ||
          slot.lastScene3DKey !== this.currentScene3DKey ||
          Number.isNaN(slot.lastZCalcX) ||
          Math.hypot(bus.x - slot.lastZCalcX, bus.y - slot.lastZCalcY) >= 7;
        if (needsZUpdate) {
          const busZ = this.computeDynamicZIndex(bus);
          if (Math.abs(slot.sprite.zIndex - busZ) > 1e-4) {
            slot.sprite.zIndex = busZ;
          }
          slot.lastZCalcX = bus.x;
          slot.lastZCalcY = bus.y;
          slot.lastScene3DKey = this.currentScene3DKey;
        }
        slot.sprite.visible = true;
      }
    }

    for (const [busId, slot] of this.busPool.entries()) {
      if (!visibleBusIds.has(busId)) {
        slot.sprite.visible = false;
      }
    }

    // 5. Civilian NPC Traffic Cars (frustum-culled + coarsely quantized cache for 60 FPS on mobile)
    const visibleNpcCarIds = this.reusableVisibleNpcCarIds;
    visibleNpcCarIds.clear();
    const npcCars = input.npcCars;
    const cullBounds = input.viewBounds ?? (this.hasLastCullBounds ? this.lastCullBounds : null);

    if (npcCars && npcCars.length > 0) {
      for (let i = 0; i < npcCars.length; i++) {
        const car = npcCars[i];
        if (
          cullBounds &&
          (car.x < cullBounds.minX - NPC_CAR_CULL_MARGIN ||
            car.x > cullBounds.maxX + NPC_CAR_CULL_MARGIN ||
            car.y < cullBounds.minY - NPC_CAR_CULL_MARGIN ||
            car.y > cullBounds.maxY + NPC_CAR_CULL_MARGIN)
        ) {
          const existing = this.npcCarPool.get(car.id);
          if (existing) {
            existing.sprite.visible = false;
          }
          continue;
        }

        visibleNpcCarIds.add(car.id);
        const isSupplyVan = car.vehicleRole === 'supply_van';
        const worldW = isSupplyVan ? PARKED_VAN_WORLD_W : NPC_CAR_WORLD_W;
        const worldH = isSupplyVan ? PARKED_VAN_WORLD_H : NPC_CAR_WORLD_H;
        const originX = isSupplyVan ? PARKED_VAN_ORIGIN_X : NPC_CAR_ORIGIN_X;
        const originY = isSupplyVan ? PARKED_VAN_ORIGIN_Y : NPC_CAR_ORIGIN_Y;
        const prevSlot = this.npcCarPool.get(car.id) ?? null;
        const slot = this.ensureDynamicSlot(prevSlot, worldW, worldH, spriteScale);
        if (slot !== prevSlot) {
          this.npcCarPool.set(car.id, slot);
        }

        const wasVisible = slot.sprite.visible;
        const angleBucket = Math.round(car.angle * 28);
        const carStateKey = isSupplyVan
          ? `npc_van:${car.livery ?? 'supply_green'}:${angleBucket}:${spriteScale}`
          : `npc:${car.bodyType}:${car.colorHex}:${angleBucket}:${car.isBraking ? 1 : 0}:${spriteScale}`;
        if (slot.lastStateKey !== carStateKey) {
          const cCtx = slot.ctx;
          cCtx.setTransform(1, 0, 0, 1, 0, 0);
          cCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
          cCtx.save();
          cCtx.scale(spriteScale, spriteScale);
          if (isSupplyVan) {
            drawIsometricDeliveryVan(cCtx, {
              x: originX,
              y: originY,
              angle: car.angle,
              wheelPhase: 0,
              condition: 'new',
              tier: 'standard',
              livery: car.livery ?? 'supply_green',
              cargoCount: undefined,
            });
          } else {
            drawIsometricNpcCar(cCtx, {
              x: originX,
              y: originY,
              angle: car.angle,
              wheelPhase: 0,
              bodyType: car.bodyType,
              colorHex: car.colorHex,
              isBraking: car.isBraking,
            });
          }
          cCtx.restore();
          slot.source.update();
          slot.lastStateKey = carStateKey;
        }

        slot.sprite.x = car.x - originX;
        slot.sprite.y = car.y - originY;
        const needsZUpdate =
          !wasVisible ||
          slot.lastScene3DKey !== this.currentScene3DKey ||
          Number.isNaN(slot.lastZCalcX) ||
          Math.hypot(car.x - slot.lastZCalcX, car.y - slot.lastZCalcY) >= 7;
        if (needsZUpdate) {
          const carZ = this.computeDynamicZIndex(car);
          if (Math.abs(slot.sprite.zIndex - carZ) > 1e-4) {
            slot.sprite.zIndex = carZ;
          }
          slot.lastZCalcX = car.x;
          slot.lastZCalcY = car.y;
          slot.lastScene3DKey = this.currentScene3DKey;
        }
        slot.sprite.visible = true;
      }
    }

    for (const [carId, slot] of this.npcCarPool.entries()) {
      if (!visibleNpcCarIds.has(carId)) {
        slot.sprite.visible = false;
      }
    }

    // 6. Animated Resident Garage Doors (strictly active doors with openProgress > 0.001, typically 0–2 slots)
    const visibleGarageDoorIds = this.reusableVisibleGarageDoorIds;
    visibleGarageDoorIds.clear();
    const animatedDoors = input.animatedGarageDoors;
    if (animatedDoors && animatedDoors.length > 0) {
      for (let i = 0; i < animatedDoors.length; i++) {
        const door = animatedDoors[i];
        if (door.openProgress <= 0.001) continue;

        let bounds = this.garageDoorBoundsCache.get(door.garageId);
        if (!bounds) {
          const computed = computeAnimatedGarageDoorBounds(door.building);
          if (!computed) continue;
          bounds = computed;
          this.garageDoorBoundsCache.set(door.garageId, bounds);
        }

        if (
          cullBounds &&
          (bounds.minX + bounds.worldWidth < cullBounds.minX - 24 ||
            bounds.minX > cullBounds.maxX + 24 ||
            bounds.minY + bounds.worldHeight < cullBounds.minY - 24 ||
            bounds.minY > cullBounds.maxY + 24)
        ) {
          const existing = this.garageDoorPool.get(door.garageId);
          if (existing) existing.sprite.visible = false;
          continue;
        }

        visibleGarageDoorIds.add(door.garageId);
        const prevSlot = this.garageDoorPool.get(door.garageId) ?? null;
        const slot = this.ensureDynamicSlot(
          prevSlot,
          bounds.worldWidth,
          bounds.worldHeight,
          spriteScale
        );
        if (slot !== prevSlot) {
          this.garageDoorPool.set(door.garageId, slot);
        }

        const progressBucket = Math.min(24, Math.max(1, Math.round(door.openProgress * 24)));
        const doorStateKey = `gd:${door.garageId}:${progressBucket}:${spriteScale}`;
        if (slot.lastStateKey !== doorStateKey) {
          const dCtx = slot.ctx;
          dCtx.setTransform(1, 0, 0, 1, 0, 0);
          dCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
          dCtx.save();
          dCtx.setTransform(
            spriteScale,
            0,
            0,
            spriteScale,
            -bounds.minX * spriteScale,
            -bounds.minY * spriteScale
          );
          drawAnimatedGarageDoorOverlay(dCtx, door.building, progressBucket / 24, 1);
          dCtx.restore();
          slot.source.update();
          slot.sprite.x = bounds.minX;
          slot.sprite.y = bounds.minY;
          slot.sprite.width = bounds.worldWidth;
          slot.sprite.height = bounds.worldHeight;
          slot.lastStateKey = doorStateKey;
        }

        if (slot.lastScene3DKey !== this.currentScene3DKey) {
          const baseZ = this.staticBuildingZIndexById.get(door.garageId);
          const nextZ =
            baseZ !== undefined
              ? baseZ + 0.06
              : this.computeDynamicZIndex(door.building) + 0.06;
          if (Math.abs(slot.sprite.zIndex - nextZ) > 1e-4) {
            slot.sprite.zIndex = nextZ;
          }
          slot.lastScene3DKey = this.currentScene3DKey;
        }
        slot.sprite.tint = this.currentBuildingTintHex;
        slot.sprite.visible = true;
      }
    }

    for (const [garageId, slot] of this.garageDoorPool.entries()) {
      if (!visibleGarageDoorIds.has(garageId)) {
        slot.sprite.visible = false;
      }
    }
  }

  /**
   * Hides GPU ground overlays, street labels, lighting, and dynamic 3D entity sprites (2D footprint mode).
   */
  clearDynamicAndOverlays(): void {
    if (this.lastLoadingZoneKey !== null) {
      this.loadingZoneGfx.clear();
      this.lastLoadingZoneKey = null;
    }
    if (this.lastRoutesKey !== null) {
      this.routesGfx.clear();
      this.lastRoutesKey = null;
      this.lastRouteRefs = [];
      this.lastRouteLengths = [];
      this.lastRouteWidthTier = -1;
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
    for (const badgeSlot of this.activeCourierBadgePool.values()) {
      badgeSlot.sprite.visible = false;
    }
    for (const busSlot of this.busPool.values()) {
      busSlot.sprite.visible = false;
    }
    for (const carSlot of this.npcCarPool.values()) {
      carSlot.sprite.visible = false;
    }
    for (const doorSlot of this.garageDoorPool.values()) {
      doorSlot.sprite.visible = false;
    }
    if (this.fountainAnimContainer) {
      this.fountainAnimContainer.visible = false;
    }
  }

  private setupFountainAnimationOverlay(
    x: number,
    y: number,
    rx: number,
    ry: number,
    zIndex: number
  ): void {
    this.disposeFountainAnimationOverlay();
    const container = new Container();
    container.position.set(x, y);
    container.zIndex = zIndex;
    container.visible = false;

    if (this.radialGlowTexture) {
      const nightGlow = new Sprite(this.radialGlowTexture);
      nightGlow.anchor.set(0.5, 0.5);
      nightGlow.blendMode = 'normal';
      nightGlow.position.set(0, -5.9);
      nightGlow.width = rx * 2.05;
      nightGlow.height = ry * 2.05;
      nightGlow.tint = 0x38bdf8;
      nightGlow.alpha = 0;
      nightGlow.visible = false;
      container.addChild(nightGlow);
      this.fountainNightGlow = nightGlow;
    }

    if (this.fountainRingTexture) {
      const ring0 = new Sprite(this.fountainRingTexture);
      ring0.anchor.set(0.5, 0.5);
      ring0.blendMode = 'normal';
      ring0.position.set(0, -5.9);
      container.addChild(ring0);

      const ring1 = new Sprite(this.fountainRingTexture);
      ring1.anchor.set(0.5, 0.5);
      ring1.blendMode = 'normal';
      ring1.position.set(0, -5.9);
      container.addChild(ring1);

      const upperRing = new Sprite(this.fountainRingTexture);
      upperRing.anchor.set(0.5, 0.5);
      upperRing.blendMode = 'normal';
      upperRing.position.set(0, -20.5);
      container.addChild(upperRing);

      this.fountainLowerRipples = [ring0, ring1];
      this.fountainUpperRipple = upperRing;
    }

    if (this.radialGlowTexture) {
      const crest = new Sprite(this.radialGlowTexture);
      crest.anchor.set(0.5, 0.5);
      crest.blendMode = 'normal';
      crest.position.set(0, -27.5);
      crest.tint = 0xffffff;
      container.addChild(crest);
      this.fountainCrestSprite = crest;

      const droplets: Sprite[] = [];
      for (let k = 0; k < FOUNTAIN_DROPLET_TARGETS.length; k++) {
        const drop = new Sprite(this.radialGlowTexture);
        drop.anchor.set(0.5, 0.5);
        drop.blendMode = 'normal';
        drop.tint = 0xf0f9ff;
        container.addChild(drop);
        droplets.push(drop);
      }
      this.fountainDropletSprites = droplets;
    }

    this.scene3DLayer.addChild(container);
    this.fountainAnimContainer = container;
    this.fountainMeta = { x, y, rx, ry };
  }

  private disposeFountainAnimationOverlay(): void {
    if (this.fountainAnimContainer) {
      if (this.fountainAnimContainer.parent) {
        this.fountainAnimContainer.parent.removeChild(this.fountainAnimContainer);
      }
      this.fountainAnimContainer.destroy({ children: true, texture: false, textureSource: false });
      this.fountainAnimContainer = null;
    }
    this.fountainNightGlow = null;
    this.fountainLowerRipples = null;
    this.fountainUpperRipple = null;
    this.fountainCrestSprite = null;
    this.fountainDropletSprites = [];
    this.fountainMeta = null;
  }

  /**
   * Updates lightweight ambient GPU animations for Park Central Fountain using 10 pre-allocated
   * Sprites (updating only position/scale/alpha — ZERO `Graphics.clear()` and ZERO allocations).
   * Strictly frustum-culled to 0.001 ms when the fountain is outside `viewBounds`.
   */
  updateAmbientAnimations(
    elapsedSec: number,
    viewBounds: WorldViewBounds,
    nightLightsIntensity: number
  ): void {
    const container = this.fountainAnimContainer;
    const meta = this.fountainMeta;
    if (!container || !meta) return;

    const cullMargin = 60;
    if (
      meta.x < viewBounds.minX - cullMargin ||
      meta.x > viewBounds.maxX + cullMargin ||
      meta.y < viewBounds.minY - cullMargin ||
      meta.y > viewBounds.maxY + cullMargin
    ) {
      if (container.visible) {
        container.visible = false;
      }
      return;
    }

    container.visible = true;

    const nightInt = Math.max(0, Math.min(1, nightLightsIntensity));
    if (this.fountainNightGlow) {
      const showNight = nightInt > 0.01;
      this.fountainNightGlow.visible = showNight;
      if (showNight) {
        this.fountainNightGlow.alpha =
          0.42 * nightInt * (0.9 + 0.1 * Math.sin(elapsedSec * 2.4));
      }
    }

    const { rx, ry } = meta;
    const pulse = Math.sin(elapsedSec * 4.4) * 0.95;
    const spireTopY = -27.5 + pulse * 0.65;
    const rippleColor = nightInt > 0.2 ? 0x7dd3fc : 0xe0f2fe;
    const sprayColor = nightInt > 0.2 ? 0xbae6fd : 0xf0f9ff;

    // 1. Two expanding water ripple rings on the lower basin (ring radius in 64x64 texture = 25px)
    const lowerRipples = this.fountainLowerRipples;
    if (lowerRipples) {
      for (let r = 0; r < 2; r++) {
        const sp = lowerRipples[r];
        const phase = (elapsedSec * 0.44 + r * 0.5) % 1;
        const ringScale = 0.26 + phase * 0.56;
        const alpha = Math.sin(phase * Math.PI) * (0.56 + 0.18 * nightInt);
        sp.scale.set((rx * ringScale) / 25, (ry * ringScale) / 25);
        sp.tint = rippleColor;
        sp.alpha = alpha;
      }
    }

    // 2. Subtle shimmer ring on the upper stone bowl
    const upperRipple = this.fountainUpperRipple;
    if (upperRipple) {
      const upperShimmer = 0.18 + 0.08 * Math.sin(elapsedSec * 3.1);
      upperRipple.scale.set((rx * upperShimmer) / 25, (ry * upperShimmer) / 25);
      upperRipple.tint = sprayColor;
      upperRipple.alpha = 0.52;
    }

    // 3. Sparkling crest glow at the spire tip
    const crest = this.fountainCrestSprite;
    if (crest) {
      const crestScale = (3.4 + 0.8 * Math.sin(elapsedSec * 7.5)) / 64;
      crest.position.set(0, spireTopY);
      crest.scale.set(crestScale, crestScale);
      crest.alpha = 0.78;
    }

    // 4. Six delicate parabolic falling water droplets (radialGlowTexture 128x128)
    const droplets = this.fountainDropletSprites;
    for (let k = 0; k < droplets.length; k++) {
      const drop = droplets[k];
      const t = (elapsedSec * 0.88 + k / droplets.length) % 1;
      const target = FOUNTAIN_DROPLET_TARGETS[k];
      const endX = target[0];
      const endY = target[1];
      const ctrlX = endX * 0.56;
      const ctrlY = spireTopY - 4.6;
      const omt = 1 - t;
      const dx = 2 * omt * t * ctrlX + t * t * endX;
      const dy = omt * omt * spireTopY + 2 * omt * t * ctrlY + t * t * endY;
      const dropAlpha = t < 0.12 ? t / 0.12 : t > 0.88 ? (1 - t) / 0.12 : 0.88;
      const dropScale = t > 0.86 ? 0.042 : 0.028;

      drop.position.set(dx, dy);
      drop.scale.set(dropScale, dropScale);
      drop.tint = sprayColor;
      drop.alpha = dropAlpha * 0.85;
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
   * Hides off-screen ground tiles and static 3D sprites whenever the camera frustum shifts
   * by more than 8 world units (or after ground/scene rebuilds) to minimize GPU vertex/draw work.
   */
  updateViewportCulling(viewBounds: WorldViewBounds): void {
    if (!this.isReady()) return;

    if (this.hasLastCullBounds) {
      const prev = this.lastCullBounds;
      if (
        Math.abs(viewBounds.minX - prev.minX) <= VIEWPORT_CULL_MOVE_THRESHOLD &&
        Math.abs(viewBounds.maxX - prev.maxX) <= VIEWPORT_CULL_MOVE_THRESHOLD &&
        Math.abs(viewBounds.minY - prev.minY) <= VIEWPORT_CULL_MOVE_THRESHOLD &&
        Math.abs(viewBounds.maxY - prev.maxY) <= VIEWPORT_CULL_MOVE_THRESHOLD
      ) {
        return;
      }
    }

    this.lastCullBounds.minX = viewBounds.minX;
    this.lastCullBounds.maxX = viewBounds.maxX;
    this.lastCullBounds.minY = viewBounds.minY;
    this.lastCullBounds.maxY = viewBounds.maxY;
    this.hasLastCullBounds = true;

    const gMinX = viewBounds.minX - GROUND_CULL_MARGIN;
    const gMaxX = viewBounds.maxX + GROUND_CULL_MARGIN;
    const gMinY = viewBounds.minY - GROUND_CULL_MARGIN;
    const gMaxY = viewBounds.maxY + GROUND_CULL_MARGIN;
    const tiles = this.groundTileBounds;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const visible = !(t.maxX < gMinX || t.minX > gMaxX || t.maxY < gMinY || t.minY > gMaxY);
      if (t.sprite.visible !== visible) {
        t.sprite.visible = visible;
      }
    }

    const sMinX = viewBounds.minX - STATIC_3D_CULL_MARGIN;
    const sMaxX = viewBounds.maxX + STATIC_3D_CULL_MARGIN;
    const sMinY = viewBounds.minY - STATIC_3D_CULL_MARGIN;
    const sMaxY = viewBounds.maxY + STATIC_3D_CULL_MARGIN;
    const sprites = this.staticSprites;
    const items = this.staticDepthItems;
    const count = Math.min(sprites.length, items.length);
    const activeTint = this.currentBuildingTintHex;
    for (let i = 0; i < count; i++) {
      const item = items[i];
      const visible = !(
        item.maxX < sMinX ||
        item.minX > sMaxX ||
        item.maxY < sMinY ||
        item.minY > sMaxY
      );
      const sp = sprites[i];
      if (sp.visible !== visible) {
        if (visible && sp.tint !== activeTint) {
          sp.tint = activeTint;
        }
        sp.visible = visible;
      }
    }

    // Frustum culling for in-scene night sprites (bulbs, lamp cones & glowing windows)
    // Sync current dawn/dusk alpha immediately whenever a sprite enters the viewport.
    const lampsActive = this.lampsNightVisible;
    const bulbAlpha = this.currentLampBulbAlpha;
    const bulbs = this.staticLampBulbSprites;
    for (let i = 0; i < bulbs.length; i++) {
      const e = bulbs[i];
      const inView = !(e.maxX < sMinX || e.minX > sMaxX || e.maxY < sMinY || e.minY > sMaxY);
      e.inViewport = inView;
      const vis = lampsActive && inView;
      if (vis) {
        const targetAlpha = Math.min(0.95, bulbAlpha * e.alphaScale);
        if (Math.abs(e.sprite.alpha - targetAlpha) > 1e-4) {
          e.sprite.alpha = targetAlpha;
        }
      }
      if (e.sprite.visible !== vis) {
        e.sprite.visible = vis;
      }
    }

    // Cache visible street-lamp coordinates (margin 100 px) for O(visible) night vehicle tint checks
    const lampMinX = viewBounds.minX - 100;
    const lampMaxX = viewBounds.maxX + 100;
    const lampMinY = viewBounds.minY - 100;
    const lampMaxY = viewBounds.maxY + 100;
    const visLamps = this.visibleStreetLampCoords;
    visLamps.length = 0;
    const allLamps = this.streetLampLightCoords;
    for (let i = 0; i < allLamps.length; i++) {
      const lc = allLamps[i];
      if (lc.x >= lampMinX && lc.x <= lampMaxX && lc.y >= lampMinY && lc.y <= lampMaxY) {
        visLamps.push(lc);
      }
    }

    const beamAlpha = this.currentLampBeamAlpha;
    const beams = this.staticLampBeamSprites;
    for (let i = 0; i < beams.length; i++) {
      const e = beams[i];
      const inView = !(e.maxX < sMinX || e.minX > sMaxX || e.maxY < sMinY || e.minY > sMaxY);
      e.inViewport = inView;
      const vis = lampsActive && inView;
      if (vis && Math.abs(e.sprite.alpha - beamAlpha) > 1e-4) {
        e.sprite.alpha = beamAlpha;
      }
      if (e.sprite.visible !== vis) {
        e.sprite.visible = vis;
      }
    }

    const windowsActive = this.windowsNightVisible;
    const winAlpha = this.currentWindowAlpha;
    const windows = this.buildingWindowSprites;
    for (let i = 0; i < windows.length; i++) {
      const e = windows[i];
      const inView = !(e.maxX < sMinX || e.minX > sMaxX || e.maxY < sMinY || e.minY > sMaxY);
      e.inViewport = inView;
      const vis = windowsActive && inView;
      if (vis && Math.abs(e.sprite.alpha - winAlpha) > 1e-4) {
        e.sprite.alpha = winAlpha;
      }
      if (e.sprite.visible !== vis) {
        e.sprite.visible = vis;
      }
    }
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
    if (!this.isReady() || !this.app || this.contextLost) return;

    const worldPosX = vw * 0.5 - camX * effectiveZoom;
    const worldPosY = vh * 0.5 - camY * effectiveZoom;
    this.groundStageContainer.scale.set(effectiveZoom, effectiveZoom);
    this.groundStageContainer.position.set(worldPosX, worldPosY);
    this.foregroundWorldContainer.scale.set(effectiveZoom, effectiveZoom);
    this.foregroundWorldContainer.position.set(worldPosX, worldPosY);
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
    this.lastLoadingZoneKey = null;
    this.lastRoutesKey = null;
    this.lastRouteRefs = [];
    this.lastRouteLengths = [];
    this.lastRouteWidthTier = -1;
    this.lastShadowDx = NaN;
    this.lastShadowDy = NaN;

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
      if (view) {
        if (this.boundOnContextLost) {
          view.removeEventListener('webglcontextlost', this.boundOnContextLost, false);
        }
        if (this.boundOnContextRestored) {
          view.removeEventListener('webglcontextrestored', this.boundOnContextRestored, false);
        }
      }
      this.boundOnContextLost = null;
      this.boundOnContextRestored = null;
      this.contextLost = false;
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
   * Pre-allocates one shared GPU `MeshGeometry` (`positions`, `uvs`, `indices`) and `Mesh`
   * for all static `shadowCasters` (buildings, fences, QuickBoxes, shelters, trees & props)
   * so the entire city's soft-gradient shadows render in 1 single WebGL draw call with 0 allocations per frame.
   */
  private buildShadowMesh(): void {
    this.disposeShadowMesh();

    const casters = this.shadowCasters;
    if (casters.length === 0) return;

    let totalVertices = 0;
    let totalIndices = 0;
    for (let i = 0; i < casters.length; i++) {
      const kind = casters[i].kind;
      if (kind === 'quad') {
        totalVertices += 6;
        totalIndices += 12;
      } else if (kind === 'segment') {
        totalVertices += 4;
        totalIndices += 6;
      } else {
        totalVertices += 9;
        totalIndices += 24;
      }
    }

    const positions = new Float32Array(totalVertices * 2);
    const uvs = new Float32Array(totalVertices * 2);
    const indices = new Uint32Array(totalIndices);

    let vOffset = 0;
    let iOffset = 0;
    for (let i = 0; i < casters.length; i++) {
      const kind = casters[i].kind;
      const vBase = vOffset;

      if (kind === 'quad') {
        // Vertices 0..2: wall-contact edge chain (v = 0.0), vertices 3..5: extruded soft shadow tip (v = 1.0)
        const uvBase = vBase * 2;
        uvs[uvBase] = 0.5;
        uvs[uvBase + 1] = 0.0;
        uvs[uvBase + 2] = 0.5;
        uvs[uvBase + 3] = 0.0;
        uvs[uvBase + 4] = 0.5;
        uvs[uvBase + 5] = 0.0;
        uvs[uvBase + 6] = 0.5;
        uvs[uvBase + 7] = 1.0;
        uvs[uvBase + 8] = 0.5;
        uvs[uvBase + 9] = 1.0;
        uvs[uvBase + 10] = 0.5;
        uvs[uvBase + 11] = 1.0;

        indices[iOffset] = vBase;
        indices[iOffset + 1] = vBase + 1;
        indices[iOffset + 2] = vBase + 4;
        indices[iOffset + 3] = vBase;
        indices[iOffset + 4] = vBase + 4;
        indices[iOffset + 5] = vBase + 3;
        indices[iOffset + 6] = vBase + 1;
        indices[iOffset + 7] = vBase + 2;
        indices[iOffset + 8] = vBase + 5;
        indices[iOffset + 9] = vBase + 1;
        indices[iOffset + 10] = vBase + 5;
        indices[iOffset + 11] = vBase + 4;

        vOffset += 6;
        iOffset += 12;
      } else if (kind === 'segment') {
        // Vertices 0..1: ground base (v = 0.0), vertices 2..3: extruded top shadow (v = 1.0)
        const uvBase = vBase * 2;
        uvs[uvBase] = 0.5;
        uvs[uvBase + 1] = 0.0;
        uvs[uvBase + 2] = 0.5;
        uvs[uvBase + 3] = 0.0;
        uvs[uvBase + 4] = 0.5;
        uvs[uvBase + 5] = 1.0;
        uvs[uvBase + 6] = 0.5;
        uvs[uvBase + 7] = 1.0;

        indices[iOffset] = vBase;
        indices[iOffset + 1] = vBase + 1;
        indices[iOffset + 2] = vBase + 2;
        indices[iOffset + 3] = vBase;
        indices[iOffset + 4] = vBase + 2;
        indices[iOffset + 5] = vBase + 3;

        vOffset += 4;
        iOffset += 6;
      } else {
        // Vertex 0: soft shadow core (v = 0.18), vertices 1..8: 8-gon crown rim (v = 0.94)
        const uvBase = vBase * 2;
        uvs[uvBase] = 0.5;
        uvs[uvBase + 1] = 0.18;
        for (let k = 0; k < 8; k++) {
          uvs[uvBase + (1 + k) * 2] = 0.5;
          uvs[uvBase + (1 + k) * 2 + 1] = 0.94;

          const triBase = iOffset + k * 3;
          indices[triBase] = vBase;
          indices[triBase + 1] = vBase + 1 + k;
          indices[triBase + 2] = vBase + 1 + ((k + 1) & 7);
        }

        vOffset += 9;
        iOffset += 24;
      }
    }

    const geometry = new MeshGeometry({ positions, uvs, indices });
    const mesh = new Mesh({
      geometry,
      texture: this.shadowGradientTexture ?? Texture.WHITE,
    });
    mesh.visible = false;
    this.shadowLayer.addChild(mesh);

    this.shadowGeometry = geometry;
    this.shadowMesh = mesh;
    this.shadowPositions = positions;
    this.lastShadowDx = NaN;
    this.lastShadowDy = NaN;
  }

  private disposeShadowMesh(): void {
    if (this.shadowMesh) {
      if (this.shadowMesh.parent) {
        this.shadowMesh.parent.removeChild(this.shadowMesh);
      }
      this.shadowMesh.destroy({ texture: false, textureSource: false });
      this.shadowMesh = null;
    }
    if (this.shadowGeometry) {
      this.shadowGeometry.destroy(true);
      this.shadowGeometry = null;
    }
    this.shadowPositions = null;
    this.lastShadowDx = NaN;
    this.lastShadowDy = NaN;
  }

  /**
   * Smoothly updates all sun/moon cast shadows in-place on the single pre-allocated GPU `Mesh`
   * with zero allocations and zero retriangulation, fading from strong contact shadow at walls
   * to a soft diffused tip via `shadowGradientTexture`.
   */
  private rebuildDynamicShadows(
    shadowDx: number,
    shadowDy: number,
    shadowAlpha: number,
    shadowTintHex: number
  ): void {
    const mesh = this.shadowMesh;
    const positions = this.shadowPositions;
    const casters = this.shadowCasters;
    const shouldShow = shadowAlpha > 0.004 && casters.length > 0 && mesh !== null && positions !== null;

    if (!mesh) return;
    if (mesh.visible !== shouldShow) {
      mesh.visible = shouldShow;
    }
    if (!shouldShow || !positions) {
      return;
    }

    mesh.alpha = shadowAlpha;
    mesh.tint = shadowTintHex;

    if (
      Math.abs(shadowDx - this.lastShadowDx) <= 0.0016 &&
      Math.abs(shadowDy - this.lastShadowDy) <= 0.0016
    ) {
      return;
    }
    this.lastShadowDx = shadowDx;
    this.lastShadowDy = shadowDy;

    let pOffset = 0;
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
        // Select the 2 exterior silhouette edges facing the shadow direction seamlessly by (duS, dvS) quadrant:
        // zero layer self-overlap and C0-continuous transitions across quadrant boundaries.
        const duS = ox * 0.5 + oy;
        const dvS = ox * 0.5 - oy;
        let a0x: number;
        let a0y: number;
        let a1x: number;
        let a1y: number;
        let a2x: number;
        let a2y: number;

        if (duS >= 0 && dvS >= 0) {
          // (bBack, bRight, bFront)
          a0x = c.bx0;
          a0y = c.by0;
          a1x = c.bx1;
          a1y = c.by1;
          a2x = c.bx2;
          a2y = c.by2;
        } else if (duS >= 0 && dvS < 0) {
          // (bRight, bFront, bLeft)
          a0x = c.bx1;
          a0y = c.by1;
          a1x = c.bx2;
          a1y = c.by2;
          a2x = c.bx3;
          a2y = c.by3;
        } else if (duS < 0 && dvS < 0) {
          // (bFront, bLeft, bBack)
          a0x = c.bx2;
          a0y = c.by2;
          a1x = c.bx3;
          a1y = c.by3;
          a2x = c.bx0;
          a2y = c.by0;
        } else {
          // (bLeft, bBack, bRight)
          a0x = c.bx3;
          a0y = c.by3;
          a1x = c.bx0;
          a1y = c.by0;
          a2x = c.bx1;
          a2y = c.by1;
        }

        positions[pOffset] = a0x;
        positions[pOffset + 1] = a0y;
        positions[pOffset + 2] = a1x;
        positions[pOffset + 3] = a1y;
        positions[pOffset + 4] = a2x;
        positions[pOffset + 5] = a2y;
        positions[pOffset + 6] = a0x + ox;
        positions[pOffset + 7] = a0y + oy;
        positions[pOffset + 8] = a1x + ox;
        positions[pOffset + 9] = a1y + oy;
        positions[pOffset + 10] = a2x + ox;
        positions[pOffset + 11] = a2y + oy;
        pOffset += 12;
      } else if (c.kind === 'segment') {
        positions[pOffset] = c.x1;
        positions[pOffset + 1] = c.y1;
        positions[pOffset + 2] = c.x2;
        positions[pOffset + 3] = c.y2;
        positions[pOffset + 4] = c.x2 + ox;
        positions[pOffset + 5] = c.y2 + oy;
        positions[pOffset + 6] = c.x1 + ox;
        positions[pOffset + 7] = c.y1 + oy;
        pOffset += 8;
      } else {
        const cx = c.cx + ox * 0.52;
        const cy = c.cy + oy * 0.52;
        const rx = c.rx + Math.abs(ox) * 0.26;
        const ry = c.ry + Math.abs(oy) * 0.22;
        positions[pOffset] = cx;
        positions[pOffset + 1] = cy;
        pOffset += 2;
        for (let k = 0; k < 8; k++) {
          positions[pOffset] = cx + SHADOW_OCTAGON_COS[k] * rx;
          positions[pOffset + 1] = cy + SHADOW_OCTAGON_SIN[k] * ry;
          pOffset += 2;
        }
      }
    }

    mesh.geometry.getBuffer('aPosition').update();
  }

  private initLightingResources(vw: number, vh: number): void {
    // 1. 128x128 natural soft radial glow texture (no harsh white center disc)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128;
    glowCanvas.height = 128;
    const gCtx = glowCanvas.getContext('2d');
    if (gCtx) {
      const grad = gCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.88)');
      grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.52)');
      grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.18)');
      grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.03)');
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

    // 3. 64x96 soft downward volumetric street-lamp beam cone (anchor 0.5, 0 at luminaire)
    const lampConeCanvas = document.createElement('canvas');
    lampConeCanvas.width = 64;
    lampConeCanvas.height = 96;
    const lcCtx = lampConeCanvas.getContext('2d');
    if (lcCtx) {
      const img = lcCtx.createImageData(64, 96);
      const data = img.data;
      for (let py = 0; py < 96; py++) {
        const v = py / 95;
        const halfW = 0.14 + 0.82 * v;
        const vertical = smoothstepUnit(0.0, 0.08, v) * Math.pow(1 - v, 0.85);
        for (let px = 0; px < 64; px++) {
          const dx = Math.abs((px - 31.5) / 31.5);
          const lateral = 1 - smoothstepUnit(0.22, 1.0, dx / halfW);
          const intensity = clamp01(lateral * vertical);
          const idx = (py * 64 + px) * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
          data[idx + 3] = Math.round(intensity * 255);
        }
      }
      lcCtx.putImageData(img, 0, 0);
    }
    this.lampConeCanvas = lampConeCanvas;
    this.lampConeTexture = new Texture({
      source: new CanvasSource({
        resource: lampConeCanvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      }),
    });

    // 3b. 4x64 vertical soft-shadow falloff texture (v=0 contact shadow -> v=1 diffused tip)
    const shadowGradCanvas = document.createElement('canvas');
    shadowGradCanvas.width = 4;
    shadowGradCanvas.height = 64;
    const sgCtx = shadowGradCanvas.getContext('2d');
    if (sgCtx) {
      const sGrad = sgCtx.createLinearGradient(0, 0, 0, 64);
      sGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      sGrad.addColorStop(0.16, 'rgba(255, 255, 255, 0.86)');
      sGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0.46)');
      sGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.10)');
      sgCtx.fillStyle = sGrad;
      sgCtx.fillRect(0, 0, 4, 64);
    }
    this.shadowGradientCanvas = shadowGradCanvas;
    this.shadowGradientTexture = new Texture({
      source: new CanvasSource({
        resource: shadowGradCanvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      }),
    });

    // 3c. 64x64 soft white circular water-ripple ring texture for Park Central Fountain (zero per-frame Graphics)
    const ringCanvas = document.createElement('canvas');
    ringCanvas.width = 64;
    ringCanvas.height = 64;
    const rCtx = ringCanvas.getContext('2d');
    if (rCtx) {
      const img = rCtx.createImageData(64, 64);
      const data = img.data;
      const ringCenterR = 25;
      const ringHalfThickness = 2.6;
      for (let py = 0; py < 64; py++) {
        const dy = py - 31.5;
        for (let px = 0; px < 64; px++) {
          const dx = px - 31.5;
          const dist = Math.hypot(dx, dy);
          const diff = Math.abs(dist - ringCenterR);
          let alpha = 0;
          if (diff < ringHalfThickness) {
            const norm = 1 - diff / ringHalfThickness;
            alpha = norm * norm * (3 - 2 * norm);
          }
          const idx = (py * 64 + px) * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
          data[idx + 3] = Math.round(alpha * 255);
        }
      }
      rCtx.putImageData(img, 0, 0);
    }
    this.fountainRingCanvas = ringCanvas;
    this.fountainRingTexture = new Texture({
      source: new CanvasSource({
        resource: ringCanvas,
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
        resolution: 1,
        autoGenerateMipmaps: false,
      }),
    });

    // 4. Quarter-resolution dynamic RenderTexture + screen-space multiply overlay sprite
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
    index: number,
    blendMode: 'add' | 'normal' = 'add'
  ): Sprite {
    if (index < pool.length) {
      return pool[index];
    }
    const sp = new Sprite(texture);
    sp.anchor.set(anchorX, anchorY);
    sp.blendMode = blendMode;
    sp.visible = false;
    parent.addChild(sp);
    pool.push(sp);
    return sp;
  }

  private applyBuildingAmbientTint(tintHex: number): void {
    const quantized = quantizeTintHex(tintHex);
    if (quantized === this.currentBuildingTintHex) return;
    this.currentBuildingTintHex = quantized;

    // Update tint ONLY on static sprites currently visible in the viewport (off-screen sprites sync on entry)
    const sprites = this.staticSprites;
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      if (sp.visible) {
        sp.tint = quantized;
      }
    }
    if (this.bikeRackSlot) {
      this.bikeRackSlot.sprite.tint = quantized;
    }
    for (const slot of this.parkedVanPool.values()) {
      slot.sprite.tint = quantized;
    }
    for (const slot of this.busPool.values()) {
      slot.sprite.tint = quantized;
    }
    for (const slot of this.npcCarPool.values()) {
      slot.sprite.tint = quantized;
    }
    for (const slot of this.garageDoorPool.values()) {
      slot.sprite.tint = quantized;
    }
  }

  private applyStaticLampLightVisibility(nightIntensity: number): void {
    const key = nightIntensity <= 0.01 ? 0 : Math.round(nightIntensity * 28);
    if (key === this.lastAppliedLampIntensityKey) return;
    this.lastAppliedLampIntensityKey = key;

    const visible = key > 0;
    this.lampsNightVisible = visible;
    const bulbBaseAlpha = visible ? 0.42 * nightIntensity : 0;
    const beamAlpha = visible ? 0.14 * nightIntensity : 0;
    this.currentLampBulbAlpha = bulbBaseAlpha;
    this.currentLampBeamAlpha = beamAlpha;

    const bulbs = this.staticLampBulbSprites;
    for (let i = 0; i < bulbs.length; i++) {
      const entry = bulbs[i];
      if (!entry.inViewport) {
        if (entry.sprite.visible) entry.sprite.visible = false;
        continue;
      }
      entry.sprite.visible = visible;
      if (visible) {
        entry.sprite.alpha = Math.min(0.95, bulbBaseAlpha * entry.alphaScale);
      }
    }

    const beams = this.staticLampBeamSprites;
    for (let i = 0; i < beams.length; i++) {
      const entry = beams[i];
      if (!entry.inViewport) {
        if (entry.sprite.visible) entry.sprite.visible = false;
        continue;
      }
      entry.sprite.visible = visible;
      if (visible) {
        entry.sprite.alpha = beamAlpha;
      }
    }
  }

  private applyBuildingWindowVisibility(warmWindowAlpha: number): void {
    const key = warmWindowAlpha <= 0.01 ? 0 : Math.round(warmWindowAlpha * 28);
    if (key === this.lastAppliedWindowAlphaKey) return;
    this.lastAppliedWindowAlphaKey = key;

    const visible = key > 0;
    const effectiveWinAlpha = visible ? Math.min(0.92, warmWindowAlpha * 1.15) : 0;
    this.windowsNightVisible = visible;
    this.currentWindowAlpha = effectiveWinAlpha;

    const windows = this.buildingWindowSprites;
    for (let i = 0; i < windows.length; i++) {
      const entry = windows[i];
      if (!entry.inViewport) {
        if (entry.sprite.visible) entry.sprite.visible = false;
        continue;
      }
      entry.sprite.visible = visible;
      if (visible) {
        entry.sprite.alpha = effectiveWinAlpha;
      }
    }
  }

  private destroyLightingResources(): void {
    this.lightmapScene.destroy({ children: true, texture: false, textureSource: false });
    this.lightmapGlowPool = [];
    this.lightmapConePool = [];

    for (let i = 0; i < this.vehicleBloomPool.length; i++) {
      const sp = this.vehicleBloomPool[i];
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ texture: false, textureSource: false });
    }
    this.vehicleBloomPool = [];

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

    if (this.lampConeTexture) {
      this.lampConeTexture.destroy(true);
      this.lampConeTexture = null;
    }
    if (this.lampConeCanvas) {
      this.lampConeCanvas.width = 0;
      this.lampConeCanvas.height = 0;
      this.lampConeCanvas = null;
    }

    if (this.shadowGradientTexture) {
      this.shadowGradientTexture.destroy(true);
      this.shadowGradientTexture = null;
    }
    if (this.shadowGradientCanvas) {
      this.shadowGradientCanvas.width = 0;
      this.shadowGradientCanvas.height = 0;
      this.shadowGradientCanvas = null;
    }

    if (this.fountainRingTexture) {
      this.fountainRingTexture.destroy(true);
      this.fountainRingTexture = null;
    }
    if (this.fountainRingCanvas) {
      this.fountainRingCanvas.width = 0;
      this.fountainRingCanvas.height = 0;
      this.fountainRingCanvas = null;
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
    let stamp = ++this.spatialVisitStamp;
    if (stamp > 0x7ffffff0) {
      for (let i = 0; i < this.staticDepthItems.length; i++) {
        this.staticDepthItems[i].visitStamp = 0;
      }
      stamp = 1;
      this.spatialVisitStamp = 1;
    }

    const cx0 = Math.floor(eMinX / STATIC_DEPTH_GRID_CELL_SIZE);
    const cx1 = Math.floor(eMaxX / STATIC_DEPTH_GRID_CELL_SIZE);
    const cy0 = Math.floor(eMinY / STATIC_DEPTH_GRID_CELL_SIZE);
    const cy1 = Math.floor(eMaxY / STATIC_DEPTH_GRID_CELL_SIZE);

    for (let cy = cy0; cy <= cy1; cy++) {
      const rowPrefix = cy << 16;
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = this.staticSpatialGrid.get(rowPrefix | (cx & 0xffff));
        if (!bucket) continue;
        for (let bi = 0; bi < bucket.length; bi++) {
          const item = bucket[bi];
          if (item.visitStamp === stamp) continue;
          item.visitStamp = stamp;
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
    const rawTie = 0.5 + Math.max(-0.45, Math.min(0.45, isoDepth / 9000));
    const depthTie = Math.round(rawTie * 20) / 20;

    if (minFrontZIndex < Infinity) {
      return minFrontZIndex - 2 + depthTie;
    }
    return this.maxStaticZIndex + 10 + depthTie;
  }

  private ensureDynamicSlot(
    existing: DynamicSpriteSlot | null,
    worldWidth: number,
    worldHeight: number,
    scale: number,
    opts?: { anchorX?: number; anchorY?: number; applyAmbientTint?: boolean }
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
    if (opts?.anchorX !== undefined || opts?.anchorY !== undefined) {
      sprite.anchor.set(opts.anchorX ?? 0, opts.anchorY ?? 0);
    }
    sprite.width = worldWidth;
    sprite.height = worldHeight;
    sprite.tint = opts?.applyAmbientTint === false ? 0xffffff : this.currentBuildingTintHex;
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
      lastZCalcX: NaN,
      lastZCalcY: NaN,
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
    for (const badgeSlot of this.activeCourierBadgePool.values()) {
      this.destroyDynamicSlot(badgeSlot);
    }
    this.activeCourierBadgePool.clear();
    for (const busSlot of this.busPool.values()) {
      this.destroyDynamicSlot(busSlot);
    }
    this.busPool.clear();
    for (const carSlot of this.npcCarPool.values()) {
      this.destroyDynamicSlot(carSlot);
    }
    this.npcCarPool.clear();
    for (const doorSlot of this.garageDoorPool.values()) {
      this.destroyDynamicSlot(doorSlot);
    }
    this.garageDoorPool.clear();
    this.garageDoorBoundsCache.clear();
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
    this.groundTileBounds = [];
    this.hasLastCullBounds = false;
  }

  private clearScene3DLayers(): void {
    // 1. Release dynamic shadow GPU Mesh, fountain animation overlay & reset shadow descriptors
    this.disposeShadowMesh();
    this.disposeFountainAnimationOverlay();
    this.shadowCasters = [];
    this.sceneStaticLights = [];
    this.streetLampLightCoords = [];
    this.visibleStreetLampCoords = [];
    this.lampTintFrameCounter = 0;
    this.staticSpatialGrid.clear();
    this.spatialVisitStamp = 0;
    this.hasLastCullBounds = false;
    this.lampsNightVisible = false;
    this.windowsNightVisible = false;
    this.lastAppliedLampIntensityKey = -1;
    this.lastAppliedWindowAlphaKey = -1;
    this.currentLampBulbAlpha = 0;
    this.currentLampBeamAlpha = 0;
    this.currentWindowAlpha = 0;

    // 2. Remove & destroy ONLY static sprites + in-scene lamp bulbs/beams & glowing window sprites
    for (let i = 0; i < this.staticSprites.length; i++) {
      const sp = this.staticSprites[i];
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ children: true, texture: false, textureSource: false });
    }
    this.staticSprites = [];
    this.staticDepthItems = [];
    this.staticBuildingZIndexById.clear();
    this.maxStaticZIndex = 0;

    for (let i = 0; i < this.staticLampBulbSprites.length; i++) {
      const sp = this.staticLampBulbSprites[i].sprite;
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ texture: false, textureSource: false });
    }
    this.staticLampBulbSprites = [];

    for (let i = 0; i < this.staticLampBeamSprites.length; i++) {
      const sp = this.staticLampBeamSprites[i].sprite;
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ texture: false, textureSource: false });
    }
    this.staticLampBeamSprites = [];

    for (let i = 0; i < this.buildingWindowSprites.length; i++) {
      const sp = this.buildingWindowSprites[i].sprite;
      if (sp.parent) {
        sp.parent.removeChild(sp);
      }
      sp.destroy({ texture: false, textureSource: false });
    }
    this.buildingWindowSprites = [];

    // 3. Destroy each cached sub-texture & QuickBox/window texture once (without destroying shared source)
    for (let i = 0; i < this.ownedScene3DTextures.length; i++) {
      this.ownedScene3DTextures[i].destroy(false);
    }
    this.ownedScene3DTextures = [];

    // 4. Destroy each uploaded GPU TextureSource (atlas sheets, window sheets & QuickBox sources) once
    for (let i = 0; i < this.ownedScene3DSources.length; i++) {
      this.ownedScene3DSources[i].destroy();
    }
    this.ownedScene3DSources = [];

    // 5. Release offscreen QuickBox & window atlas 2D canvas backing stores
    for (let i = 0; i < this.ownedQuickBoxCanvases.length; i++) {
      this.ownedQuickBoxCanvases[i].width = 0;
      this.ownedQuickBoxCanvases[i].height = 0;
    }
    this.ownedQuickBoxCanvases = [];

    for (let i = 0; i < this.ownedWindowAtlasCanvases.length; i++) {
      this.ownedWindowAtlasCanvases[i].width = 0;
      this.ownedWindowAtlasCanvases[i].height = 0;
    }
    this.ownedWindowAtlasCanvases = [];
  }
}
