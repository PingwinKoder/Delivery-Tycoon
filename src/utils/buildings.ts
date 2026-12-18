import type {
  Building,
  BuildingPalette,
  BuildingType,
  DeliveryStopPoint,
  RoadApproachPoint,
} from '../types/building';
import type { WarehouseTier } from '../types/orders';
import type { Point, RoadGraph } from '../types/roadGraph';
import {
  ALL_STREETS,
  BASE_DEPOT,
  BUS_STATION,
  CITY_QUARTERS,
  MAP_HEIGHT,
  MAP_WIDTH,
  RESIDENTIAL_ACCESS_ROADS,
  ROUNDABOUTS,
  U_STREETS,
  V_STREETS,
  type CityQuarter,
  type ResidentialAccessRoad,
  type StreetAxis,
  type StreetSpec,
  buildProceduralRoadGraph,
  canvasToIso,
  clipUStreetToMap,
  clipVStreetToMap,
  getBaseBuildingSpec,
  isPointInsideMap,
  isoToCanvas,
  rectOverlapsActiveStreet,
  rectOverlapsRoundabout,
  streetCoversValue,
} from './cityMap';
import { type HouseYardFence, generateHouseQuarter } from './houseQuarters';
import {
  type ParkingEdgeSide,
  type ParkingLot,
  type PendingParkingCandidate,
  computeStreetJunctionClearance,
  tryPushParking,
} from './parkingLayout';

export type { HouseYardFence } from './houseQuarters';
export type {
  ParkingCenterIslandLayout,
  ParkingDriveway,
  ParkingEdgeSide,
  ParkingLayout,
  ParkingLot,
  ParkingRowLayout,
  ParkingStallRect,
  ParkingStallSpan,
} from './parkingLayout';
export {
  PARKING_CENTER_ISLAND_END_AISLE,
  PARKING_CENTER_ISLAND_ROW_DEPTH,
  PARKING_OUTER_PAD_ALONG,
  PARKING_OUTER_PAD_DEPTH,
  PARKING_STALL_PITCH,
  computeParkingLayout,
  computeStreetJunctionClearance,
} from './parkingLayout';

export interface BuildingPrismPoints {
  bBack: Point;
  bLeft: Point;
  bRight: Point;
  bFront: Point;
  tBack: Point;
  tLeft: Point;
  tRight: Point;
  tFront: Point;
}

export interface DeliveryZoneDriveway {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** Axis along which the dedicated delivery driveway extends from bay to street */
  axis: StreetAxis;
  streetId: string;
  /** Minimum clearance (iso units) from nearest roundabout approach zebra or intersection crosswalk */
  junctionClearance: number;
}

export interface DeliveryZone {
  id: string;
  buildingId: string;
  buildingType: 'sklep' | 'dworzec';
  /** Marked loading bay rectangle flush beside the building side wall (iso coordinates) */
  bay: { uMin: number; uMax: number; vMin: number; vMax: number };
  /** Dedicated short asphalt driveway directly from the bordering street (independent of parking) */
  driveway: DeliveryZoneDriveway;
  /** Street-edge mouth center where couriers turn off the street into the delivery driveway */
  mouth: { u: number; v: number; x: number; y: number };
  /** Exact courier/van stop point inside the marked delivery bay */
  stop: { u: number; v: number; x: number; y: number };
  /** Unit vector in iso (u, v) pointing from street driveway into the delivery bay */
  entryDir: { u: number; v: number };
}

export interface ParcelLockerSlot {
  id: string;
  /** 0..7 deterministic city zone index */
  zoneIndex: number;
  quarterId: string;
  /** Full reserved plot footprint (QuickBox pad + adjacent single courier parking bay) */
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** QuickBox locker kiosk footprint inside the plot */
  lockerRect: { uMin: number; uMax: number; vMin: number; vMax: number };
  /** Single courier parking bay adjacent to the locker (appears once status === 'active') */
  parkingBay: { uMin: number; uMax: number; vMin: number; vMax: number };
  /** Short asphalt driveway bridging the sidewalk from the bordering street into parkingBay */
  driveway: { uMin: number; uMax: number; vMin: number; vMax: number };
  /** Side of the plot facing the bordering street */
  streetSide: ParkingEdgeSide;
  /** Bordering street ID from ALL_STREETS */
  streetId: string;
  /** Snapped road approach point on the bordering street */
  roadApproachPoint?: RoadApproachPoint;
  /** Dedicated courier bay stop point inside parkingBay */
  deliveryStopPoint?: DeliveryStopPoint;
  /** Isometric center */
  u: number;
  v: number;
  /** Canvas pixel center */
  x: number;
  y: number;
  /** Long axis orientation of the future parcel locker */
  axis: 'u' | 'v';
  nearestStreetName: string;
  occupied: boolean;
}

export interface ServiceFacilityDriveway {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** Axis along which the asphalt driveway extends from yard to street */
  axis: StreetAxis;
  /** Yard side opened by this driveway */
  entrySide: ParkingEdgeSide;
  /** Street id the driveway connects onto (e.g. 'u_3' for ul. Lipowa, 'u_5' for ul. Słoneczna) */
  streetId: string;
}

export interface ServiceFacilitySpec {
  id: string;
  buildingId: string;
  kind: 'mechanik' | 'stacja_paliw';
  quarterId: string;
  /** Asphalt/cobblestone forecourt or service apron rectangle (iso coordinates) */
  yard: { uMin: number; uMax: number; vMin: number; vMax: number };
  /** Asphalt driveway connecting yard directly onto the adjacent street */
  driveway: ServiceFacilityDriveway;
  /** Street-edge mouth center where vehicles turn off the road onto the facility driveway */
  mouth: { u: number; v: number; x: number; y: number };
  /** Exact vehicle service/refueling stop point inside the facility yard */
  stop: { u: number; v: number; x: number; y: number };
  /** Optional intermediate point at yard entrance for smooth turn-in */
  yardEntry?: { u: number; v: number; x: number; y: number };
  /** Footprint of the 3D facility building (iso coordinates) */
  buildingRect: { uMin: number; uMax: number; vMin: number; vMax: number };
}

export type BusStopLandmarkTag =
  | 'school_park'
  | 'market_square'
  | 'high_school'
  | 'clinic'
  | 'west_market'
  | 'south_estate';

export interface BusStopSpec {
  id: string;
  name: string;
  landmarkTag: BusStopLandmarkTag;
  streetId: string;
  streetName: string;
  streetAxis: 'u' | 'v';
  streetCoord: number;
  sideSign: 1 | -1;
  travelDir: 1 | -1;
  centerAlong: number;
  bayFlatLength: number;
  entryTaperLength: number;
  exitTaperLength: number;
  bayDepth: number;
  platformDepth: number;
  bayRect: { uMin: number; uMax: number; vMin: number; vMax: number };
  platformRect: { uMin: number; uMax: number; vMin: number; vMax: number };
  exclusionRect: { uMin: number; uMax: number; vMin: number; vMax: number };
  entryRoadPoint: { u: number; v: number; x: number; y: number };
  stopPoint: { u: number; v: number; x: number; y: number };
  exitMergePoint: { u: number; v: number; x: number; y: number };
  adjacentLaneClearanceZone: { uMin: number; uMax: number; vMin: number; vMax: number };
  waitingSpots: Array<{ u: number; v: number; x: number; y: number }>;
}

type PaletteFootprintBase = Pick<BuildingPalette, 'footprintFill' | 'footprintStroke' | 'accent'>;
type PaletteVariantSpec = Pick<BuildingPalette, 'roof' | 'leftWall' | 'rightWall'> &
  Partial<PaletteFootprintBase>;

const BUILDING_FOOTPRINT_STYLES: Record<BuildingType, PaletteFootprintBase> = {
  baza: {
    footprintFill: 'rgba(249, 115, 22, 0.42)',
    footprintStroke: '#ea580c',
    accent: '#fb923c',
  },
  dworzec: {
    footprintFill: 'rgba(15, 118, 110, 0.46)',
    footprintStroke: '#0d9488',
    accent: '#2dd4bf',
  },
  sklep: {
    footprintFill: 'rgba(37, 99, 235, 0.34)',
    footprintStroke: '#1d4ed8',
    accent: '#93c5fd',
  },
  kiosk: {
    footprintFill: 'rgba(20, 184, 166, 0.40)',
    footprintStroke: '#0d9488',
    accent: '#5eead4',
  },
  blok_wysoki: {
    footprintFill: 'rgba(79, 70, 229, 0.30)',
    footprintStroke: '#4338ca',
    accent: '#818cf8',
  },
  blok_sredni: {
    footprintFill: 'rgba(13, 148, 136, 0.32)',
    footprintStroke: '#0f766e',
    accent: '#2dd4bf',
  },
  blok_maly: {
    footprintFill: 'rgba(217, 119, 6, 0.32)',
    footprintStroke: '#b45309',
    accent: '#f59e0b',
  },
  dom: {
    footprintFill: 'rgba(220, 38, 38, 0.28)',
    footprintStroke: '#b91c1c',
    accent: '#f87171',
  },
  mechanik: {
    footprintFill: 'rgba(234, 88, 12, 0.42)',
    footprintStroke: '#c2410c',
    accent: '#fb923c',
  },
  stacja_paliw: {
    footprintFill: 'rgba(5, 150, 105, 0.42)',
    footprintStroke: '#047857',
    accent: '#34d399',
  },
  quickbox: {
    footprintFill: 'rgba(245, 158, 11, 0.42)',
    footprintStroke: '#b45309',
    accent: '#fbbf24',
  },
  garaz: {
    footprintFill: 'rgba(100, 116, 139, 0.36)',
    footprintStroke: '#475569',
    accent: '#94a3b8',
  },
  szkola_podstawowa: {
    footprintFill: 'rgba(180, 83, 9, 0.42)',
    footprintStroke: '#92400e',
    accent: '#f59e0b',
  },
  liceum: {
    footprintFill: 'rgba(29, 78, 216, 0.38)',
    footprintStroke: '#1e40af',
    accent: '#3b82f6',
  },
  kawiarnia: {
    footprintFill: 'rgba(217, 119, 6, 0.42)',
    footprintStroke: '#b45309',
    accent: '#fbbf24',
  },
  przychodnia: {
    footprintFill: 'rgba(2, 132, 199, 0.38)',
    footprintStroke: '#0369a1',
    accent: '#38bdf8',
  },
};

function buildPalettes(typ: BuildingType, variants: PaletteVariantSpec[]): BuildingPalette[] {
  const base = BUILDING_FOOTPRINT_STYLES[typ];
  return variants.map((v) => ({
    roof: v.roof,
    leftWall: v.leftWall,
    rightWall: v.rightWall,
    footprintFill: v.footprintFill ?? base.footprintFill,
    footprintStroke: v.footprintStroke ?? base.footprintStroke,
    accent: v.accent ?? base.accent,
  }));
}

const PALETTES: Record<BuildingType, BuildingPalette[]> = {
  baza: buildPalettes('baza', [
    { roof: '#ea580c', leftWall: '#788496', rightWall: '#525d6d' },
  ]),
  dworzec: buildPalettes('dworzec', [
    { roof: '#334155', leftWall: '#f6f2e9', rightWall: '#dadfe6', accent: '#f59e0b' },
  ]),
  sklep: buildPalettes('sklep', [
    // 0: Fresh Eco-Market (emerald green + crisp light facade)
    {
      roof: '#475569',
      leftWall: '#f1f5f0',
      rightWall: '#d6dfd4',
      footprintFill: 'rgba(22, 163, 74, 0.34)',
      footprintStroke: '#15803d',
      accent: '#22c55e',
    },
    // 1: Warm Navy & Amber Hypermarket
    {
      roof: '#3f4a59',
      leftWall: '#edf2f7',
      rightWall: '#cfd9e6',
      footprintFill: 'rgba(30, 64, 175, 0.34)',
      footprintStroke: '#1d4ed8',
      accent: '#f59e0b',
    },
    // 2: Classic Red & Cream Market
    {
      roof: '#4b5563',
      leftWall: '#faf3e8',
      rightWall: '#e2d6c3',
      footprintFill: 'rgba(220, 38, 38, 0.34)',
      footprintStroke: '#b91c1c',
      accent: '#ef4444',
    },
    // 3: Modern Graphite & Turquoise/Lime Market
    {
      roof: '#334155',
      leftWall: '#e2e8f0',
      rightWall: '#c2ccd8',
      footprintFill: 'rgba(13, 148, 136, 0.36)',
      footprintStroke: '#0f766e',
      accent: '#14b8a6',
    },
  ]),
  kiosk: buildPalettes('kiosk', [
    // 0: Press / Newsstand kiosk (emerald green + mint-cream)
    {
      roof: '#0f766e',
      leftWall: '#ecfdf5',
      rightWall: '#cceee0',
      footprintFill: 'rgba(16, 185, 129, 0.38)',
      footprintStroke: '#047857',
      accent: '#10b981',
    },
    // 1: Florist kiosk (magenta-rose + pastel blush)
    {
      roof: '#831843',
      leftWall: '#fdf2f8',
      rightWall: '#f2d3e3',
      footprintFill: 'rgba(219, 39, 119, 0.38)',
      footprintStroke: '#be185d',
      accent: '#ec4899',
    },
    // 2: Small bakery / ice-cream kiosk (warm amber + vanilla)
    {
      roof: '#92400e',
      leftWall: '#fef9eb',
      rightWall: '#f0e2be',
      footprintFill: 'rgba(217, 119, 6, 0.38)',
      footprintStroke: '#b45309',
      accent: '#f59e0b',
    },
    // 3: Urban service kiosk (cobalt blue + cool light grey)
    {
      roof: '#1e3a8a',
      leftWall: '#f1f5f9',
      rightWall: '#d4deea',
      footprintFill: 'rgba(37, 99, 235, 0.38)',
      footprintStroke: '#1d4ed8',
      accent: '#38bdf8',
    },
  ]),
  blok_wysoki: buildPalettes('blok_wysoki', [
    // 0: Warm sunny honey-yellow + terracotta stripes
    {
      roof: '#525b68',
      leftWall: '#f9df8e',
      rightWall: '#e0be62',
      footprintFill: 'rgba(79, 70, 229, 0.30)',
      footprintStroke: '#4338ca',
      accent: '#d95d39',
    },
    // 1: Lively pastel peach-coral + white window frames
    {
      roof: '#57534e',
      leftWall: '#f9cbb4',
      rightWall: '#dfab91',
      footprintFill: 'rgba(99, 102, 241, 0.30)',
      footprintStroke: '#3730a3',
      accent: '#ea580c',
    },
    // 2: Fresh sky-blue / coastal turquoise pastel + navy plinth
    {
      roof: '#475569',
      leftWall: '#b8e1f2',
      rightWall: '#92c3da',
      footprintFill: 'rgba(79, 70, 229, 0.28)',
      footprintStroke: '#4f46e5',
      accent: '#0284c7',
    },
    // 3: Lively fresh mint / sage + sunny cream stripes
    {
      roof: '#4b5563',
      leftWall: '#bde8cf',
      rightWall: '#97cba9',
      footprintFill: 'rgba(67, 56, 202, 0.30)',
      footprintStroke: '#4338ca',
      accent: '#eab308',
    },
    // 4: Classic red-brick residential block
    {
      roof: '#4b525c',
      leftWall: '#c96248',
      rightWall: '#a44832',
      footprintFill: 'rgba(185, 28, 28, 0.30)',
      footprintStroke: '#991b1b',
      accent: '#dc2626',
    },
    // 5: Warm golden-ochre clinker brick block
    {
      roof: '#475569',
      leftWall: '#d9a452',
      rightWall: '#b88337',
      footprintFill: 'rgba(180, 83, 9, 0.30)',
      footprintStroke: '#92400e',
      accent: '#d97706',
    },
    // 6: Modern crisp white + warm wood panels + vibrant orange stairwell
    {
      roof: '#334155',
      leftWall: '#f8fafc',
      rightWall: '#dde4ed',
      footprintFill: 'rgba(79, 70, 229, 0.32)',
      footprintStroke: '#312e81',
      accent: '#f97316',
    },
    // 7: Modern elegant light cream + deep navy-graphite bays
    {
      roof: '#2c3543',
      leftWall: '#f6efe2',
      rightWall: '#ddd3c0',
      footprintFill: 'rgba(99, 102, 241, 0.32)',
      footprintStroke: '#3730a3',
      accent: '#1e3a5f',
    },
  ]),
  blok_sredni: buildPalettes('blok_sredni', [
    // 0: Warm sunny honey-yellow + terracotta stripes
    {
      roof: '#525b68',
      leftWall: '#f9df8e',
      rightWall: '#e0be62',
      footprintFill: 'rgba(13, 148, 136, 0.32)',
      footprintStroke: '#0f766e',
      accent: '#d95d39',
    },
    // 1: Lively pastel peach-coral + white window frames
    {
      roof: '#57534e',
      leftWall: '#f9cbb4',
      rightWall: '#dfab91',
      footprintFill: 'rgba(20, 184, 166, 0.30)',
      footprintStroke: '#115e59',
      accent: '#ea580c',
    },
    // 2: Fresh sky-blue / coastal turquoise pastel + navy plinth
    {
      roof: '#475569',
      leftWall: '#b8e1f2',
      rightWall: '#92c3da',
      footprintFill: 'rgba(13, 148, 136, 0.28)',
      footprintStroke: '#0d9488',
      accent: '#0284c7',
    },
    // 3: Lively fresh mint / sage + sunny cream stripes
    {
      roof: '#4b5563',
      leftWall: '#bde8cf',
      rightWall: '#97cba9',
      footprintFill: 'rgba(15, 118, 110, 0.32)',
      footprintStroke: '#134e4a',
      accent: '#eab308',
    },
    // 4: Classic red-brick residential block
    {
      roof: '#4b525c',
      leftWall: '#c96248',
      rightWall: '#a44832',
      footprintFill: 'rgba(185, 28, 28, 0.28)',
      footprintStroke: '#991b1b',
      accent: '#dc2626',
    },
    // 5: Warm golden-ochre clinker brick block
    {
      roof: '#475569',
      leftWall: '#d9a452',
      rightWall: '#b88337',
      footprintFill: 'rgba(180, 83, 9, 0.28)',
      footprintStroke: '#92400e',
      accent: '#d97706',
    },
    // 6: Modern crisp white + warm wood panels + vibrant orange stairwell
    {
      roof: '#334155',
      leftWall: '#f8fafc',
      rightWall: '#dde4ed',
      footprintFill: 'rgba(13, 148, 136, 0.34)',
      footprintStroke: '#0f766e',
      accent: '#f97316',
    },
    // 7: Modern elegant light cream + deep navy-graphite bays
    {
      roof: '#2c3543',
      leftWall: '#f6efe2',
      rightWall: '#ddd3c0',
      footprintFill: 'rgba(20, 184, 166, 0.34)',
      footprintStroke: '#115e59',
      accent: '#1e3a5f',
    },
  ]),
  blok_maly: buildPalettes('blok_maly', [
    // 0: Warm sunny honey-yellow + terracotta stripes
    {
      roof: '#525b68',
      leftWall: '#f9df8e',
      rightWall: '#e0be62',
      footprintFill: 'rgba(217, 119, 6, 0.32)',
      footprintStroke: '#b45309',
      accent: '#d95d39',
    },
    // 1: Lively pastel peach-coral + white window frames
    {
      roof: '#57534e',
      leftWall: '#f9cbb4',
      rightWall: '#dfab91',
      footprintFill: 'rgba(245, 158, 11, 0.30)',
      footprintStroke: '#92400e',
      accent: '#ea580c',
    },
    // 2: Fresh sky-blue / coastal turquoise pastel + navy plinth
    {
      roof: '#475569',
      leftWall: '#b8e1f2',
      rightWall: '#92c3da',
      footprintFill: 'rgba(217, 119, 6, 0.28)',
      footprintStroke: '#b45309',
      accent: '#0284c7',
    },
    // 3: Lively fresh mint / sage + sunny cream stripes
    {
      roof: '#4b5563',
      leftWall: '#bde8cf',
      rightWall: '#97cba9',
      footprintFill: 'rgba(180, 83, 9, 0.30)',
      footprintStroke: '#78350f',
      accent: '#eab308',
    },
    // 4: Classic red-brick residential block
    {
      roof: '#4b525c',
      leftWall: '#c96248',
      rightWall: '#a44832',
      footprintFill: 'rgba(185, 28, 28, 0.30)',
      footprintStroke: '#991b1b',
      accent: '#dc2626',
    },
    // 5: Warm golden-ochre clinker brick block
    {
      roof: '#475569',
      leftWall: '#d9a452',
      rightWall: '#b88337',
      footprintFill: 'rgba(180, 83, 9, 0.30)',
      footprintStroke: '#92400e',
      accent: '#d97706',
    },
    // 6: Modern crisp white + warm wood panels + vibrant orange stairwell
    {
      roof: '#334155',
      leftWall: '#f8fafc',
      rightWall: '#dde4ed',
      footprintFill: 'rgba(217, 119, 6, 0.34)',
      footprintStroke: '#b45309',
      accent: '#f97316',
    },
    // 7: Modern elegant light cream + deep navy-graphite bays
    {
      roof: '#2c3543',
      leftWall: '#f6efe2',
      rightWall: '#ddd3c0',
      footprintFill: 'rgba(245, 158, 11, 0.34)',
      footprintStroke: '#92400e',
      accent: '#1e3a5f',
    },
  ]),
  dom: buildPalettes('dom', [
    // 0: Classic warm cream house with terracotta gable roof
    {
      roof: '#c45b3b',
      leftWall: '#f5ead6',
      rightWall: '#d9c8ad',
      footprintFill: 'rgba(196, 91, 59, 0.34)',
      footprintStroke: '#9a3412',
      accent: '#ea580c',
    },
    // 1: Classic warm sand house with brick-red hipped roof
    {
      roof: '#a63e36',
      leftWall: '#f0dec2',
      rightWall: '#d2bba0',
      footprintFill: 'rgba(166, 62, 54, 0.34)',
      footprintStroke: '#881337',
      accent: '#dc2626',
    },
    // 2: Classic soft sage house with dark graphite gable roof
    {
      roof: '#475569',
      leftWall: '#dce5d5',
      rightWall: '#bcc9b4',
      footprintFill: 'rgba(71, 85, 105, 0.34)',
      footprintStroke: '#334155',
      accent: '#64748b',
    },
    // 3: Older weathered ochre plaster cottage with aged brown gable roof
    {
      roof: '#7c533c',
      leftWall: '#d9c69e',
      rightWall: '#b9a37b',
      footprintFill: 'rgba(124, 83, 60, 0.34)',
      footprintStroke: '#5c3d2e',
      accent: '#a16207',
    },
    // 4: Older dusty blue-grey cottage with patinated brick gable roof
    {
      roof: '#8c4e41',
      leftWall: '#c5cdd4',
      rightWall: '#a3aeb8',
      footprintFill: 'rgba(140, 78, 65, 0.34)',
      footprintStroke: '#6b3a30',
      accent: '#9a5a4a',
    },
    // 5: Modernist white & graphite villa (flat roof + solar panels)
    {
      roof: '#334155',
      leftWall: '#f8fafc',
      rightWall: '#dce3ec',
      footprintFill: 'rgba(51, 65, 85, 0.34)',
      footprintStroke: '#1e293b',
      accent: '#38bdf8',
    },
    // 6: Modernist off-white & timber villa (flat roof + AC/skylight)
    {
      roof: '#3f4b5b',
      leftWall: '#f4f5f0',
      rightWall: '#d7dad2',
      footprintFill: 'rgba(63, 75, 91, 0.34)',
      footprintStroke: '#334155',
      accent: '#b45309',
    },
    // 7: Modern barn (light grey & wood gable + capless anthracite roof)
    {
      roof: '#2d3748',
      leftWall: '#e5e7eb',
      rightWall: '#c7cdd6',
      footprintFill: 'rgba(45, 55, 72, 0.36)',
      footprintStroke: '#1e293b',
      accent: '#d97706',
    },
  ]),
  mechanik: buildPalettes('mechanik', [
    { roof: '#374151', leftWall: '#5c6674', rightWall: '#434c59' },
  ]),
  stacja_paliw: buildPalettes('stacja_paliw', [
    { roof: '#f1f5f9', leftWall: '#059669', rightWall: '#047857' },
    { roof: '#f1f5f9', leftWall: '#0d9488', rightWall: '#0f766e' },
  ]),
  quickbox: buildPalettes('quickbox', [
    { roof: '#f59e0b', leftWall: '#e2e8f0', rightWall: '#94a3b8' },
  ]),
  garaz: buildPalettes('garaz', [
    // 0: Light warm plaster + slate roof
    {
      roof: '#64748b',
      leftWall: '#ece6db',
      rightWall: '#cec6b8',
      footprintFill: 'rgba(100, 116, 139, 0.36)',
      footprintStroke: '#475569',
      accent: '#94a3b8',
    },
    // 1: Warm beige plaster + terracotta ribbed metal roof
    {
      roof: '#b8684c',
      leftWall: '#e9dcc6',
      rightWall: '#c8b89e',
      footprintFill: 'rgba(184, 104, 76, 0.34)',
      footprintStroke: '#9a3412',
      accent: '#d97706',
    },
    // 2: Older ochre-sand plaster + faded brown roof (graffiti wall)
    {
      roof: '#7c5846',
      leftWall: '#dccab0',
      rightWall: '#baa68a',
      footprintFill: 'rgba(124, 88, 70, 0.36)',
      footprintStroke: '#5c3d2e',
      accent: '#06b6d4',
    },
    // 3: Modern light-grey plaster + dark graphite roof
    {
      roof: '#334155',
      leftWall: '#edf0f4',
      rightWall: '#cfd6df',
      footprintFill: 'rgba(51, 65, 85, 0.36)',
      footprintStroke: '#1e293b',
      accent: '#38bdf8',
    },
    // 4: Galvanized steel sheet garage ("blaszak ocynk")
    {
      roof: '#7b8794',
      leftWall: '#cbd5e1',
      rightWall: '#a3b1c2',
      footprintFill: 'rgba(123, 135, 148, 0.36)',
      footprintStroke: '#475569',
      accent: '#94a3b8',
    },
    // 5: Olive-grey utilitarian metal garage + dark slate roof (graffiti wall)
    {
      roof: '#4b5563',
      leftWall: '#c4ccb8',
      rightWall: '#a2ab96',
      footprintFill: 'rgba(75, 85, 99, 0.36)',
      footprintStroke: '#374151',
      accent: '#f97316',
    },
    // 6: Older terracotta-brick plaster + slate roof
    {
      roof: '#475569',
      leftWall: '#cfa08c',
      rightWall: '#ae7e6b',
      footprintFill: 'rgba(180, 100, 80, 0.34)',
      footprintStroke: '#7c2d12',
      accent: '#ea580c',
    },
    // 7: Modern charcoal-trimmed concrete garage (graffiti wall)
    {
      roof: '#2d3748',
      leftWall: '#d6dce3',
      rightWall: '#b4bec9',
      footprintFill: 'rgba(45, 55, 72, 0.38)',
      footprintStroke: '#1e293b',
      accent: '#a855f7',
    },
  ]),
  szkola_podstawowa: buildPalettes('szkola_podstawowa', [
    { roof: '#5c2d35', leftWall: '#c86446', rightWall: '#a34a31' },
  ]),
  liceum: buildPalettes('liceum', [
    { roof: '#475569', leftWall: '#ede5d6', rightWall: '#d2c7b4' },
  ]),
  kawiarnia: buildPalettes('kawiarnia', [
    { roof: '#57534e', leftWall: '#f5e6d3', rightWall: '#dfcbb2' },
  ]),
  przychodnia: buildPalettes('przychodnia', [
    { roof: '#334155', leftWall: '#f1f5f9', rightWall: '#dbeafe' },
  ]),
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function makeIsoCanvasPoint(
  u: number,
  v: number
): { u: number; v: number; x: number; y: number } {
  const pt = isoToCanvas(u, v);
  return {
    u: round1(u),
    v: round1(v),
    x: round1(pt.x),
    y: round1(pt.y),
  };
}

export function getBuildingPalette(typ: BuildingType, variant = 0): BuildingPalette {
  const list = PALETTES[typ];
  return list[Math.abs(variant) % list.length];
}

/**
 * Pronounced vertical architectural scale (~22-23 px per floor):
 *  - kiosk (1p small pavilion): 18 px
 *  - baza (1p garage): 24 px
 *  - sklep (1p wide flat market): 26 px
 *  - dworzec (2p bus station terminal hall): 46 px
 *  - dom (1-2p): 22 px / 40 px
 *  - blok_maly (3p): 68 px
 *  - blok_sredni (5p): 114 px
 *  - blok_wysoki (7p): 162 px
 */
export function getBuildingHeight(typ: BuildingType, pietra: number): number {
  switch (typ) {
    case 'kiosk':
      return 18;
    case 'baza':
      return getBaseBuildingSpec(1).height;
    case 'sklep':
      return 26;
    case 'dworzec':
      return 46;
    case 'dom':
      return pietra <= 1 ? 22 : 40;
    case 'blok_maly':
      return 68;
    case 'blok_sredni':
      return 114;
    case 'blok_wysoki':
      return 162;
    case 'mechanik':
      return 30;
    case 'stacja_paliw':
      return 28;
    case 'quickbox':
      return 20;
    case 'garaz':
      return 18;
    case 'szkola_podstawowa':
      return 40;
    case 'liceum':
      return 64;
    case 'kawiarnia':
      return 29;
    case 'przychodnia':
      return 38;
  }
}

export function getBuildingPrismPoints(
  b: Pick<Building, 'uMin' | 'uMax' | 'vMin' | 'vMax' | 'height'>
): BuildingPrismPoints {
  const bBack = isoToCanvas(b.uMin, b.vMax);
  const bLeft = isoToCanvas(b.uMin, b.vMin);
  const bRight = isoToCanvas(b.uMax, b.vMax);
  const bFront = isoToCanvas(b.uMax, b.vMin);

  return {
    bBack,
    bLeft,
    bRight,
    bFront,
    tBack: { x: bBack.x, y: bBack.y - b.height },
    tLeft: { x: bLeft.x, y: bLeft.y - b.height },
    tRight: { x: bRight.x, y: bRight.y - b.height },
    tFront: { x: bFront.x, y: bFront.y - b.height },
  };
}

function isBuildingVisibleInMap(
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  height: number
): boolean {
  const pts = getBuildingPrismPoints({ uMin, uMax, vMin, vMax, height });
  const margin = 10;
  const checkPoints = [pts.bBack, pts.bLeft, pts.bRight, pts.bFront, pts.tBack];
  return checkPoints.every((pt) => isPointInsideMap(pt, margin));
}

function distToNearestRoundabout(u: number, v: number): number {
  let best = Infinity;
  for (const rb of ROUNDABOUTS) {
    const d = Math.hypot(u - rb.u, v - rb.v);
    if (d < best) best = d;
  }
  return best;
}

function distToNearestAvenue(u: number, v: number): number {
  let best = Infinity;
  for (const s of ALL_STREETS) {
    if (s.kind !== 'avenue') continue;
    const ortho = s.axis === 'u' ? v : u;
    if (!streetCoversValue(s, ortho, 30)) continue;
    const d = Math.abs((s.axis === 'u' ? u : v) - s.coord);
    if (d < best) best = d;
  }
  return best;
}

interface AddressableRoad {
  id: string;
  name: string;
  axis: StreetAxis;
  coord: number;
  asphaltWidth: number;
  sidewalkWidth: number;
  isAvenue: boolean;
  isAccessRoad: boolean;
  covers: (ortho: number, pad: number) => boolean;
}

const ALL_ADDRESSABLE_ROADS: AddressableRoad[] = [
  ...ALL_STREETS.map((s) => ({
    id: s.id,
    name: s.name,
    axis: s.axis,
    coord: s.coord,
    asphaltWidth: s.asphaltWidth,
    sidewalkWidth: s.sidewalkWidth,
    isAvenue: s.kind === 'avenue',
    isAccessRoad: false,
    covers: (ortho: number, pad: number) => streetCoversValue(s, ortho, pad),
  })),
  ...RESIDENTIAL_ACCESS_ROADS.map((ar) => {
    const minCoord = Math.min(ar.startCoord, ar.endCoord);
    const maxCoord = Math.max(ar.startCoord, ar.endCoord);
    return {
      id: ar.id,
      name: ar.name,
      axis: ar.axis,
      coord: ar.coord,
      asphaltWidth: ar.asphaltWidth,
      sidewalkWidth: ar.sidewalkWidth,
      isAvenue: false,
      isAccessRoad: true,
      covers: (ortho: number, pad: number) => ortho >= minCoord - pad && ortho <= maxCoord + pad,
    };
  }),
];

/**
 * Finds the nearest active street (including residential access roads) bordering a footprint.
 */
export function findNearestStreetForBuilding(
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number
): Pick<StreetSpec, 'id' | 'name' | 'axis' | 'coord'> {
  const cu = (uMin + uMax) / 2;
  const cv = (vMin + vMax) / 2;

  let best: AddressableRoad = ALL_ADDRESSABLE_ROADS[0];
  let bestScore = Infinity;

  for (const road of ALL_ADDRESSABLE_ROADS) {
    const ortho = road.axis === 'u' ? cv : cu;
    if (!road.covers(ortho, 50)) continue;

    const edgeDist =
      road.axis === 'u'
        ? Math.min(Math.abs(uMin - road.coord), Math.abs(uMax - road.coord))
        : Math.min(Math.abs(vMin - road.coord), Math.abs(vMax - road.coord));

    const kindBias = road.isAvenue ? -4 : 0;
    const score = edgeDist + kindBias;

    if (score < bestScore) {
      bestScore = score;
      best = road;
    }
  }

  return { id: best.id, name: best.name, axis: best.axis, coord: best.coord };
}

interface RawBuildingCandidate {
  id: string;
  typ: BuildingType;
  pietra: number;
  mieszkania: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  height: number;
  colorVariant: number;
  forcedStreetId?: string;
  dostepnyDlaDostaw?: boolean;
  stanowiskaAutobusowe?: number;
  streetSide?: 'uMin' | 'uMax' | 'vMin' | 'vMax';
}

function isApartmentBlock(typ: BuildingType): boolean {
  return typ === 'blok_maly' || typ === 'blok_sredni' || typ === 'blok_wysoki';
}

function rectsOverlap(
  a: { uMin: number; uMax: number; vMin: number; vMax: number },
  b: { uMin: number; uMax: number; vMin: number; vMax: number },
  pad = 2
): boolean {
  return (
    a.uMin < b.uMax + pad &&
    a.uMax + pad > b.uMin &&
    a.vMin < b.vMax + pad &&
    a.vMax + pad > b.vMin
  );
}

function rectOverlapsBaseYard(
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  pad = 6
): boolean {
  return rectsOverlap(
    { uMin, uMax, vMin, vMax },
    {
      uMin: BASE_DEPOT.yardUMin,
      uMax: BASE_DEPOT.yardUMax,
      vMin: BASE_DEPOT.yardVMin,
      vMax: BASE_DEPOT.yardVMax,
    },
    pad
  );
}

/**
 * Exact sweep-line topological Painter's Algorithm sort for non-overlapping (including
 * wall-to-wall touching) axis-aligned boxes in 2:1 isometric projection
 * (camera views from +u, -v toward -u, +v).
 */
export function sortIsoBoxesBackToFront<
  T extends { id: string; uMin: number; uMax: number; vMin: number; vMax: number },
>(items: T[]): T[] {
  const n = items.length;
  if (n <= 1) return [...items];

  const eps = 1e-3;
  const depthKey = (b: T) => b.uMin + b.uMax - (b.vMin + b.vMax);

  // Sweep-line pre-sort by screen-X start (uMin + vMin) so only X-overlapping pairs are checked
  const xSorted = items
    .map((item) => ({
      item,
      xMin: item.uMin + item.vMin,
      xMax: item.uMax + item.vMax,
      depth: depthKey(item),
    }))
    .sort((a, b) => a.xMin - b.xMin);

  const adj: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const a = xSorted[i];
    for (let j = i + 1; j < n; j++) {
      const b = xSorted[j];
      if (b.xMin >= a.xMax - eps) break;
      if (isBoxBehind(a.item, b.item, eps)) {
        adj[i].push(j);
        inDegree[j]++;
      } else if (isBoxBehind(b.item, a.item, eps)) {
        adj[j].push(i);
        inDegree[i]++;
      }
    }
  }

  const ready: number[] = [];
  for (let i = 0; i < n; i++) {
    if (inDegree[i] === 0) ready.push(i);
  }
  ready.sort((ia, ib) => xSorted[ia].depth - xSorted[ib].depth);

  const insertReady = (idx: number) => {
    const d = xSorted[idx].depth;
    let lo = 0;
    let hi = ready.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (xSorted[ready[mid]].depth <= d) lo = mid + 1;
      else hi = mid;
    }
    ready.splice(lo, 0, idx);
  };

  const ordered: T[] = [];
  while (ready.length > 0) {
    const cur = ready.shift()!;
    ordered.push(xSorted[cur].item);
    for (const nxt of adj[cur]) {
      inDegree[nxt]--;
      if (inDegree[nxt] === 0) {
        insertReady(nxt);
      }
    }
  }

  if (ordered.length < n) {
    const included = new Set(ordered.map((b) => b.id));
    const remaining = items
      .filter((b) => !included.has(b.id))
      .sort((a, b) => depthKey(a) - depthKey(b));
    ordered.push(...remaining);
  }

  return ordered;
}

/**
 * Exact topological Painter's Algorithm sort for non-overlapping (including wall-to-wall
 * touching) axis-aligned boxes in 2:1 isometric projection (camera views from +u, -v toward -u, +v).
 */
export function sortBuildingsBackToFront(buildings: Building[]): Building[] {
  return sortIsoBoxesBackToFront(buildings);
}

export interface FenceSegment3D {
  id: string;
  axis: 'u' | 'v';
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  height: number;
  prism: BuildingPrismPoints;
  sx: number;
  sy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Precomputed vertical picket/board division lines on the front-facing long wall */
  pickets: Array<{ x: number; yBottom: number; yTop: number }>;
}

export interface FencePost3D {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  height: number;
  isGatePost: boolean;
  prism: BuildingPrismPoints;
  sx: number;
  sy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface BuildingSpriteBounds {
  /** World-space top-left X of the padded sprite canvas */
  minX: number;
  /** World-space top-left Y of the padded sprite canvas */
  minY: number;
  /** World-space width of the sprite canvas */
  worldWidth: number;
  /** World-space height of the sprite canvas */
  worldHeight: number;
  /** Anchor offset X relative to building anchor (drawX = anchorX + offsetX) */
  offsetX: number;
  /** Anchor offset Y relative to building anchor (drawY = anchorY + offsetY) */
  offsetY: number;
}

export function getBuildingSpriteBounds(
  prism: BuildingPrismPoints,
  anchorX: number,
  anchorY: number,
  pad = 4
): BuildingSpriteBounds {
  const minX = Math.floor(prism.bLeft.x - pad);
  const maxX = Math.ceil(prism.bRight.x + pad);
  const minY = Math.floor(prism.tBack.y - pad);
  const maxY = Math.ceil(prism.bFront.y + pad);
  const worldWidth = Math.max(1, maxX - minX);
  const worldHeight = Math.max(1, maxY - minY);
  return {
    minX,
    minY,
    worldWidth,
    worldHeight,
    offsetX: minX - anchorX,
    offsetY: minY - anchorY,
  };
}

/**
 * Computes translation-invariant world-space bounds centered around `(anchorX, anchorY)`
 * so buildings sharing identical dimensions/palette reuse a single Texture Atlas slot
 * with zero sub-pixel drift.
 */
export function computeCenteredBuildingSpriteBounds(
  prism: BuildingPrismPoints,
  anchorX: number,
  anchorY: number,
  pad = 3
): BuildingSpriteBounds {
  const halfW = Math.max(
    1,
    Math.ceil(Math.max(anchorX - prism.bLeft.x, prism.bRight.x - anchorX) + pad)
  );
  const topH = Math.max(1, Math.ceil(anchorY - prism.tBack.y + pad));
  const botH = Math.max(1, Math.ceil(prism.bFront.y - anchorY + pad));
  return {
    minX: anchorX - halfW,
    minY: anchorY - topH,
    worldWidth: halfW * 2,
    worldHeight: topH + botH,
    offsetX: -halfW,
    offsetY: -topH,
  };
}

/**
 * Deterministic visual archetype key for a 3D building prism (invariant to world position).
 * Identical buildings share one packed Texture Atlas rect while keeping per-building Z-sorting.
 */
export function getBuildingSpriteArchetypeKey(
  b: Pick<
    Building,
    'typ' | 'colorVariant' | 'uMin' | 'uMax' | 'vMin' | 'vMax' | 'height' | 'streetSide' | 'entranceSide'
  >
): string {
  const du = Math.round((b.uMax - b.uMin) * 100);
  const dv = Math.round((b.vMax - b.vMin) * 100);
  const h = Math.round(b.height * 100);
  const sideKey = isApartmentBlock(b.typ)
    ? b.streetSide === 'uMax' || b.streetSide === 'uMin'
      ? 'R'
      : b.streetSide === 'vMin' || b.streetSide === 'vMax'
        ? 'L'
        : dv > du
          ? 'R'
          : 'L'
    : (b.streetSide ?? '');
  const entranceKey =
    isApartmentBlock(b.typ) && b.entranceSide !== undefined ? `|ent:${b.entranceSide}` : '';
  return `${b.typ}|${b.colorVariant}|${du}|${dv}|${h}|${sideKey}${entranceKey}`;
}

export const SPRITE_ATLAS_MAX_SIZE = 2048;
export const SPRITE_ATLAS_GUTTER = 2;

export interface SpriteAtlasRectInput {
  id: string;
  pixelWidth: number;
  pixelHeight: number;
}

export interface SpriteAtlasSlot {
  id: string;
  sheetIndex: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface SpriteAtlasSheetSpec {
  sheetIndex: number;
  width: number;
  height: number;
}

export interface SpriteAtlasPackResult {
  sheets: SpriteAtlasSheetSpec[];
  slots: Map<string, SpriteAtlasSlot>;
}

/**
 * Packs sprite rectangles row-by-row (shelf packing, sorted by descending height) into
 * compact Texture Atlas sheets capped at `maxSheetSize x maxSheetSize` px (default 2048x2048).
 */
export function packSpritesIntoAtlasSheets(
  items: readonly SpriteAtlasRectInput[],
  maxSheetSize = SPRITE_ATLAS_MAX_SIZE,
  gutter = SPRITE_ATLAS_GUTTER
): SpriteAtlasPackResult {
  const slots = new Map<string, SpriteAtlasSlot>();
  if (items.length === 0) {
    return { sheets: [], slots };
  }

  const sorted = [...items].sort((a, b) => {
    if (b.pixelHeight !== a.pixelHeight) return b.pixelHeight - a.pixelHeight;
    if (b.pixelWidth !== a.pixelWidth) return b.pixelWidth - a.pixelWidth;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const sheets: SpriteAtlasSheetSpec[] = [];
  let sheetIndex = 0;
  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;
  let usedWidth = 0;
  let usedHeight = 0;

  const commitCurrentSheet = () => {
    if (usedWidth > 0 && usedHeight > 0) {
      sheets.push({
        sheetIndex,
        width: Math.min(maxSheetSize, usedWidth),
        height: Math.min(maxSheetSize, usedHeight),
      });
    }
  };

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const sw = Math.max(1, Math.min(maxSheetSize, Math.ceil(item.pixelWidth)));
    const sh = Math.max(1, Math.min(maxSheetSize, Math.ceil(item.pixelHeight)));

    if (cursorX > 0 && cursorX + sw > maxSheetSize) {
      cursorX = 0;
      cursorY += rowHeight + gutter;
      rowHeight = 0;
    }

    if (cursorY > 0 && cursorY + sh > maxSheetSize) {
      commitCurrentSheet();
      sheetIndex += 1;
      cursorX = 0;
      cursorY = 0;
      rowHeight = 0;
      usedWidth = 0;
      usedHeight = 0;
    }

    slots.set(item.id, {
      id: item.id,
      sheetIndex,
      sx: cursorX,
      sy: cursorY,
      sw,
      sh,
    });

    usedWidth = Math.max(usedWidth, cursorX + sw);
    usedHeight = Math.max(usedHeight, cursorY + sh);
    cursorX += sw + gutter;
    rowHeight = Math.max(rowHeight, sh);
  }

  commitCurrentSheet();
  return { sheets, slots };
}

export interface PrecomputedBuilding3D {
  building: Building;
  prism: BuildingPrismPoints;
  /** World-space anchor X of the building footprint center */
  anchorX: number;
  /** World-space anchor Y of the building footprint center */
  anchorY: number;
  sx: number;
  sy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ParkLayoutSpec {
  quarterId: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  centerU: number;
  centerV: number;
  fenceInset: number;
  entranceHalfWidth: number;
  loopInset: number;
  loopPathWidth: number;
  crossPathWidth: number;
  plazaRadius: number;
  fountainRadius: number;
}

export interface GarageDrivewaySpec {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface MarketSquareLayoutSpec {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  plazaUMin: number;
  plazaUMax: number;
  plazaVMin: number;
  plazaVMax: number;
  centerU: number;
  centerV: number;
  pathWidth: number;
  pathUMin: boolean;
  pathUMax: boolean;
  pathVMin: boolean;
  pathVMax: boolean;
}

export interface SchoolSportsGroundSpec {
  id: string;
  kind: 'football' | 'basketball';
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  axis: 'u' | 'v';
  openSide: 'uMin' | 'uMax' | 'vMin' | 'vMax';
  walkway: { uMin: number; uMax: number; vMin: number; vMax: number };
}

export interface PlaygroundSquareSpec {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  epdmUMin: number;
  epdmUMax: number;
  epdmVMin: number;
  epdmVMax: number;
  pathAxis: 'u' | 'v';
}

export interface CafeTerraceSpec {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  secondaryDeck?: { uMin: number; uMax: number; vMin: number; vMax: number };
  streetWalkway?: { uMin: number; uMax: number; vMin: number; vMax: number };
  planters: Array<{ uMin: number; uMax: number; vMin: number; vMax: number }>;
}

export interface UrbanPlazaSpec {
  id: string;
  quarterId: string;
  kind: 'promenade' | 'clinic_gym' | 'block_square' | 'green_island';
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  padBox?: { uMin: number; uMax: number; vMin: number; vMax: number };
  walkwayAxis?: 'u' | 'v' | 'both';
  hasPergola?: boolean;
  isFencedPark?: boolean;
  hasGazebo?: boolean;
}

export type UrbanProp3D =
  | {
      propKind: 'fountain';
      id: string;
      u: number;
      v: number;
      radius: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'parkFenceSegment';
      id: string;
      u1: number;
      v1: number;
      u2: number;
      v2: number;
      axis: 'u' | 'v';
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'parkFencePost';
      id: string;
      u: number;
      v: number;
      height: number;
      isGatePost: boolean;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'tree';
      id: string;
      u: number;
      v: number;
      species: 'deciduous' | 'conifer';
      crownRadius: number;
      height: number;
      variant: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'bench';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      facingSign: 1 | -1;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'lamp';
      id: string;
      u: number;
      v: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'marketStall';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      variant: number;
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'foodBooth';
      id: string;
      u: number;
      v: number;
      boothType: 'ice_cream' | 'hot_dog';
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'footballGoal';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      facingSign: 1 | -1;
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'basketballHoop';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      facingSign: 1 | -1;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'sportsMeshFenceSegment';
      id: string;
      u1: number;
      v1: number;
      u2: number;
      v2: number;
      axis: 'u' | 'v';
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'playgroundEquipment';
      id: string;
      u: number;
      v: number;
      equipmentType: 'slide' | 'swing' | 'sandbox' | 'carousel';
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'cafeUmbrellaTable';
      id: string;
      u: number;
      v: number;
      variant: number;
      hasUmbrella?: boolean;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'outdoorGymStation';
      id: string;
      u: number;
      v: number;
      stationType: 'pullup' | 'elliptical' | 'bench_press' | 'lat_pull';
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'bikeRackProp';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'woodenPergola';
      id: string;
      u: number;
      v: number;
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'parkGazebo';
      id: string;
      u: number;
      v: number;
      radius: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'streetLamp';
      id: string;
      u: number;
      v: number;
      height: number;
      armDirU: number;
      armDirV: number;
      isAvenue: boolean;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'busStopShelter';
      id: string;
      stopId: string;
      u: number;
      v: number;
      streetAxis: 'u' | 'v';
      sideSign: 1 | -1;
      travelDir: 1 | -1;
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'roadsideBillboard';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      sideSign: 1 | -1;
      variant: 0 | 1 | 2 | 3;
      width: number;
      depth: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      propKind: 'cityNeonSign';
      id: string;
      u: number;
      v: number;
      axis: 'u' | 'v';
      sideSign: 1 | -1;
      neonVariant: 'welcome' | 'market' | 'station';
      neonColorHex: number;
      height: number;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    };

export type StaticScene3DItem =
  | {
      kind: 'building';
      id: string;
      item: PrecomputedBuilding3D;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      kind: 'fenceSegment';
      id: string;
      segment: FenceSegment3D;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      kind: 'fencePost';
      id: string;
      post: FencePost3D;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
  | {
      kind: 'urbanProp';
      id: string;
      prop: UrbanProp3D;
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    };

const FENCE_PANEL_HEIGHT = 7.5;
const FENCE_PANEL_HALF_THICK = 0.7;
const CORNER_POST_HEIGHT = 9.0;
const CORNER_POST_HALF = 1.1;
const GATE_POST_HEIGHT = 9.5;
const GATE_POST_HALF = 1.2;
const FENCE_PICKET_PITCH = 4.5;

/**
 * Converts all single-family house yard perimeters into deduplicated, non-overlapping 3D
 * wooden picket fence panel segments and thicker/taller corner & gate posts, keeping every
 * street-facing gate interval [gateMin, gateMax] completely open.
 */
export function buildHouseFence3DGeometry(houseYards: HouseYardFence[]): {
  segments: FenceSegment3D[];
  posts: FencePost3D[];
} {
  type RawPost = {
    u: number;
    v: number;
    isGatePost: boolean;
    half: number;
    height: number;
  };
  type LineGroup = {
    axis: 'u' | 'v';
    fixedCoord: number;
    intervals: Array<{ start: number; end: number }>;
  };

  const uniquePosts: RawPost[] = [];
  const registerPost = (u: number, v: number, isGatePost: boolean) => {
    const half = isGatePost ? GATE_POST_HALF : CORNER_POST_HALF;
    const height = isGatePost ? GATE_POST_HEIGHT : CORNER_POST_HEIGHT;
    for (const p of uniquePosts) {
      if (
        Math.abs(p.u - u) < p.half + half + 0.05 &&
        Math.abs(p.v - v) < p.half + half + 0.05
      ) {
        if (isGatePost && !p.isGatePost) {
          p.isGatePost = true;
          p.half = GATE_POST_HALF;
          p.height = GATE_POST_HEIGHT;
        }
        return;
      }
    }
    uniquePosts.push({ u, v, isGatePost, half, height });
  };

  const lineGroups = new Map<string, LineGroup>();
  const addLineInterval = (
    axis: 'u' | 'v',
    fixedCoord: number,
    start: number,
    end: number
  ) => {
    if (end - start < 0.5) return;
    const key = `${axis}:${Math.round(fixedCoord * 10)}`;
    let group = lineGroups.get(key);
    if (!group) {
      group = { axis, fixedCoord, intervals: [] };
      lineGroups.set(key, group);
    }
    group.intervals.push({ start, end });
  };

  for (const yard of houseYards) {
    const { uMin, uMax, vMin, vMax, streetSide, gateMin, gateMax } = yard;

    // 4 yard corner posts
    registerPost(uMin, vMin, false);
    registerPost(uMax, vMin, false);
    registerPost(uMax, vMax, false);
    registerPost(uMin, vMax, false);

    // 2 sturdier gate posts framing the open entrance [gateMin, gateMax] on streetSide
    if (streetSide === 'uMin' || streetSide === 'uMax') {
      const u = streetSide === 'uMin' ? uMin : uMax;
      registerPost(u, gateMin, true);
      registerPost(u, gateMax, true);
    } else {
      const v = streetSide === 'vMin' ? vMin : vMax;
      registerPost(gateMin, v, true);
      registerPost(gateMax, v, true);
    }

    // uMin & uMax edges (running along v)
    if (streetSide === 'uMin') {
      addLineInterval('v', uMin, vMin, gateMin);
      addLineInterval('v', uMin, gateMax, vMax);
    } else {
      addLineInterval('v', uMin, vMin, vMax);
    }

    if (streetSide === 'uMax') {
      addLineInterval('v', uMax, vMin, gateMin);
      addLineInterval('v', uMax, gateMax, vMax);
    } else {
      addLineInterval('v', uMax, vMin, vMax);
    }

    // vMin & vMax edges (running along u)
    if (streetSide === 'vMin') {
      addLineInterval('u', vMin, uMin, gateMin);
      addLineInterval('u', vMin, gateMax, uMax);
    } else {
      addLineInterval('u', vMin, uMin, uMax);
    }

    if (streetSide === 'vMax') {
      addLineInterval('u', vMax, uMin, gateMin);
      addLineInterval('u', vMax, gateMax, uMax);
    } else {
      addLineInterval('u', vMax, uMin, uMax);
    }
  }

  const segments: FenceSegment3D[] = [];
  let segSeq = 0;

  for (const group of lineGroups.values()) {
    const { axis, fixedCoord, intervals } = group;
    const rawSplits: number[] = [];
    for (const iv of intervals) {
      rawSplits.push(iv.start, iv.end);
    }

    // Also split at any corner/T-junction/gate post intersecting this line so panels never overlap posts
    const touchingPosts: Array<{ along: number; half: number }> = [];
    for (const p of uniquePosts) {
      const perpDist = Math.abs((axis === 'u' ? p.v : p.u) - fixedCoord);
      if (perpDist <= p.half + FENCE_PANEL_HALF_THICK + 0.05) {
        const along = axis === 'u' ? p.u : p.v;
        touchingPosts.push({ along, half: p.half });
        rawSplits.push(along);
      }
    }

    rawSplits.sort((a, b) => a - b);
    const splits: number[] = [];
    for (const val of rawSplits) {
      if (splits.length === 0 || val - splits[splits.length - 1] > 0.05) {
        splits.push(val);
      }
    }

    const findPostTrim = (alongCoord: number): number => {
      let trim = 0;
      for (const tp of touchingPosts) {
        if (Math.abs(tp.along - alongCoord) <= tp.half + 0.15) {
          trim = Math.max(trim, tp.half);
        }
      }
      return trim;
    };

    for (let i = 0; i < splits.length - 1; i++) {
      const a = splits[i];
      const b = splits[i + 1];
      const mid = (a + b) * 0.5;
      const covered = intervals.some((iv) => mid >= iv.start + 0.02 && mid <= iv.end - 0.02);
      if (!covered) continue;

      const startTrim = findPostTrim(a);
      const endTrim = findPostTrim(b);
      const trimmedStart = a + startTrim;
      const trimmedEnd = b - endTrim;
      const segLen = trimmedEnd - trimmedStart;
      if (segLen < 0.4) continue;

      const uMin = axis === 'u' ? trimmedStart : fixedCoord - FENCE_PANEL_HALF_THICK;
      const uMax = axis === 'u' ? trimmedEnd : fixedCoord + FENCE_PANEL_HALF_THICK;
      const vMin = axis === 'u' ? fixedCoord - FENCE_PANEL_HALF_THICK : trimmedStart;
      const vMax = axis === 'u' ? fixedCoord + FENCE_PANEL_HALF_THICK : trimmedEnd;

      const prism = getBuildingPrismPoints({
        uMin,
        uMax,
        vMin,
        vMax,
        height: FENCE_PANEL_HEIGHT,
      });

      const sx = FENCE_PANEL_HEIGHT * 0.24;
      const sy = FENCE_PANEL_HEIGHT * 0.04;

      const pickets: Array<{ x: number; yBottom: number; yTop: number }> = [];
      const picketCount = Math.max(1, Math.round(segLen / FENCE_PICKET_PITCH));
      if (picketCount >= 2) {
        const step = segLen / picketCount;
        for (let k = 1; k < picketCount; k++) {
          const alongPos = trimmedStart + k * step;
          const pt =
            axis === 'u' ? isoToCanvas(alongPos, vMin) : isoToCanvas(uMax, alongPos);
          pickets.push({
            x: pt.x,
            yBottom: pt.y,
            yTop: pt.y - FENCE_PANEL_HEIGHT,
          });
        }
      }

      segments.push({
        id: `fence_seg_${segSeq++}`,
        axis,
        uMin,
        uMax,
        vMin,
        vMax,
        height: FENCE_PANEL_HEIGHT,
        prism,
        sx,
        sy,
        minX: prism.bLeft.x - 2,
        maxX: prism.bRight.x + sx + 2,
        minY: prism.tBack.y - 2,
        maxY: prism.bFront.y + 2,
        pickets,
      });
    }
  }

  const posts: FencePost3D[] = uniquePosts.map((p, idx) => {
    const uMin = p.u - p.half;
    const uMax = p.u + p.half;
    const vMin = p.v - p.half;
    const vMax = p.v + p.half;
    const prism = getBuildingPrismPoints({
      uMin,
      uMax,
      vMin,
      vMax,
      height: p.height,
    });
    const sx = p.height * 0.24;
    const sy = p.height * 0.04;
    return {
      id: `fence_post_${idx}`,
      uMin,
      uMax,
      vMin,
      vMax,
      height: p.height,
      isGatePost: p.isGatePost,
      prism,
      sx,
      sy,
      minX: prism.bLeft.x - 2,
      maxX: prism.bRight.x + sx + 2,
      minY: prism.tBack.y - 2,
      maxY: prism.bFront.y + 2,
    };
  });

  return { segments, posts };
}

/**
 * Builds and topologically sorts the complete static 3D scene (buildings + 3D wooden yard
 * fence segments + corner/gate posts) once so per-frame rendering only sorts dynamic entities.
 */
export function buildStaticScene3DOrder(
  buildings: Building[],
  houseYards: HouseYardFence[],
  urbanProps: readonly UrbanProp3D[] = []
): StaticScene3DItem[] {
  const items: StaticScene3DItem[] = [];

  for (const b of buildings) {
    const prism = getBuildingPrismPoints(b);
    const anchor = isoToCanvas((b.uMin + b.uMax) * 0.5, (b.vMin + b.vMax) * 0.5);
    const sx = Math.min(36, b.height * 0.23);
    const sy = Math.min(6, b.height * 0.035);
    const minX = prism.bLeft.x;
    const maxX = prism.bRight.x + sx;
    const minY = prism.tBack.y;
    const maxY = prism.bFront.y;
    items.push({
      kind: 'building',
      id: b.id,
      item: {
        building: b,
        prism,
        anchorX: anchor.x,
        anchorY: anchor.y,
        sx,
        sy,
        minX,
        maxX,
        minY,
        maxY,
      },
      uMin: b.uMin,
      uMax: b.uMax,
      vMin: b.vMin,
      vMax: b.vMax,
      minX,
      maxX,
      minY,
      maxY,
    });
  }

  const { segments, posts } = buildHouseFence3DGeometry(houseYards);

  for (const segment of segments) {
    items.push({
      kind: 'fenceSegment',
      id: segment.id,
      segment,
      uMin: segment.uMin,
      uMax: segment.uMax,
      vMin: segment.vMin,
      vMax: segment.vMax,
      minX: segment.minX,
      maxX: segment.maxX,
      minY: segment.minY,
      maxY: segment.maxY,
    });
  }

  for (const post of posts) {
    items.push({
      kind: 'fencePost',
      id: post.id,
      post,
      uMin: post.uMin,
      uMax: post.uMax,
      vMin: post.vMin,
      vMax: post.vMax,
      minX: post.minX,
      maxX: post.maxX,
      minY: post.minY,
      maxY: post.maxY,
    });
  }

  for (const prop of urbanProps) {
    items.push({
      kind: 'urbanProp',
      id: prop.id,
      prop,
      uMin: prop.uMin,
      uMax: prop.uMax,
      vMin: prop.vMin,
      vMax: prop.vMax,
      minX: prop.minX,
      maxX: prop.maxX,
      minY: prop.minY,
      maxY: prop.maxY,
    });
  }

  return sortIsoBoxesBackToFront(items);
}

export interface DepthSortedEntity {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export type DepthSceneItem<TBuilding extends { uMin: number; uMax: number; vMin: number; vMax: number }> =
  | { kind: 'building'; item: TBuilding }
  | { kind: 'entity'; entity: DepthSortedEntity };

function isBoxBehind(
  a: { uMin: number; uMax: number; vMin: number; vMax: number },
  b: { uMin: number; uMax: number; vMin: number; vMax: number },
  eps = 1e-3
): boolean {
  const aXMin = a.uMin + a.vMin;
  const aXMax = a.uMax + a.vMax;
  const bXMin = b.uMin + b.vMin;
  const bXMax = b.uMax + b.vMax;
  if (aXMax <= bXMin + eps || bXMax <= aXMin + eps) return false;
  const aBehindB = a.uMax <= b.uMin + eps || a.vMin >= b.vMax - eps;
  const bBehindA = b.uMax <= a.uMin + eps || b.vMin >= a.vMax - eps;
  return aBehindB && !bBehindA;
}

/**
 * Interleaves dynamic isometric entities (e.g. BAZA bike rack, courier on bicycle) into an already
 * topologically sorted back-to-front building list, preserving 100% of building-to-building and
 * entity-to-building occlusion relationships so tall buildings naturally hide a courier passing behind them.
 */
export function mergeEntitiesIntoBackToFrontOrder<
  TBuilding extends { uMin: number; uMax: number; vMin: number; vMax: number },
>(
  buildingsBackToFront: TBuilding[],
  entities: DepthSortedEntity[]
): Array<DepthSceneItem<TBuilding>> {
  const n = buildingsBackToFront.length;
  const list: Array<DepthSceneItem<TBuilding>> = new Array(n);
  for (let i = 0; i < n; i++) {
    list[i] = { kind: 'building', item: buildingsBackToFront[i] };
  }

  if (entities.length === 0) return list;

  // Sort entities back-to-front by isometric depth before inserting sequentially
  const sortedEntities =
    entities.length === 1
      ? entities
      : [...entities].sort(
          (a, b) => a.uMin + a.uMax - (a.vMin + a.vMax) - (b.uMin + b.uMax - (b.vMin + b.vMax))
        );

  const eps = 1e-3;

  for (let ei = 0; ei < sortedEntities.length; ei++) {
    const entity = sortedEntities[ei];
    const eXMin = entity.uMin + entity.vMin;
    const eXMax = entity.uMax + entity.vMax;
    const entityDepth = entity.uMin + entity.uMax - (entity.vMin + entity.vMax);
    const len = list.length;

    // Single linear O(N) scan with fast X-projection overlap filter (no nested O(N^2) pass)
    let lastMustBeBefore = -1;
    let firstMustBeAfter = len;
    let lastDepthBefore = -1;

    for (let i = 0; i < len; i++) {
      const entry = list[i];
      const box = entry.kind === 'building' ? entry.item : entry.entity;
      const overlapsX = box.uMax + box.vMax > eXMin + eps && eXMax > box.uMin + box.vMin + eps;

      if (overlapsX) {
        const entityBehindBox =
          (entity.uMax <= box.uMin + eps || entity.vMin >= box.vMax - eps) &&
          !(box.uMax <= entity.uMin + eps || box.vMin >= entity.vMax - eps);
        if (entityBehindBox) {
          if (i < firstMustBeAfter) firstMustBeAfter = i;
          continue;
        }
        const boxBehindEntity =
          (box.uMax <= entity.uMin + eps || box.vMin >= entity.vMax - eps) &&
          !(entity.uMax <= box.uMin + eps || entity.vMin >= box.vMax - eps);
        if (boxBehindEntity) {
          lastMustBeBefore = i;
        }
      }

      if (i < firstMustBeAfter) {
        const boxDepth = box.uMin + box.uMax - (box.vMin + box.vMax);
        if (boxDepth <= entityDepth) {
          lastDepthBefore = i;
        }
      }
    }

    if (lastMustBeBefore < firstMustBeAfter) {
      const insertIdx = Math.min(firstMustBeAfter, Math.max(lastMustBeBefore, lastDepthBefore) + 1);
      list.splice(insertIdx, 0, { kind: 'entity', entity });
    } else {
      // Rare topological tie span: partition only the narrow [firstMustBeAfter..lastMustBeBefore] window in O(W)
      const sliceBefore: Array<DepthSceneItem<TBuilding>> = [];
      const sliceAfter: Array<DepthSceneItem<TBuilding>> = [];
      for (let i = firstMustBeAfter; i <= lastMustBeBefore; i++) {
        const entry = list[i];
        const box = entry.kind === 'building' ? entry.item : entry.entity;
        if (isBoxBehind(entity, box)) {
          sliceAfter.push(entry);
        } else {
          sliceBefore.push(entry);
        }
      }
      list.splice(
        firstMustBeAfter,
        lastMustBeBefore - firstMustBeAfter + 1,
        ...sliceBefore,
        { kind: 'entity', entity },
        ...sliceAfter
      );
    }
  }

  return list;
}

function blockSpecs(typ: 'blok_maly' | 'blok_sredni' | 'blok_wysoki'): {
  pietra: number;
  mieszkania: number;
} {
  switch (typ) {
    case 'blok_wysoki':
      return { pietra: 7, mieszkania: 14 };
    case 'blok_sredni':
      return { pietra: 5, mieszkania: 10 };
    case 'blok_maly':
      return { pietra: 3, mieszkania: 6 };
  }
}

function splitContiguousSpan(
  start: number,
  end: number,
  minLen: number,
  maxLen: number
): Array<[number, number]> {
  const total = end - start;
  if (total < minLen) return [];
  const ideal = (minLen + maxLen) / 2;
  let count = Math.max(1, Math.round(total / ideal));
  while (count > 1 && total / count < minLen) {
    count--;
  }
  while (total / count > maxLen) {
    count++;
  }
  const segLen = total / count;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const a = start + i * segLen;
    const b = i === count - 1 ? end : start + (i + 1) * segLen;
    out.push([a, b]);
  }
  return out;
}

type CornerKey = 'nw' | 'ne' | 'sw' | 'se';

function findRoundaboutCorner(q: CityQuarter): CornerKey | null {
  const corners: Array<{ key: CornerKey; u: number; v: number }> = [
    { key: 'nw', u: q.uMin, v: q.vMin },
    { key: 'ne', u: q.uMin, v: q.vMax },
    { key: 'sw', u: q.uMax, v: q.vMin },
    { key: 'se', u: q.uMax, v: q.vMax },
  ];
  let bestKey: CornerKey | null = null;
  let bestDist = Infinity;
  for (const c of corners) {
    const d = distToNearestRoundabout(c.u, c.v);
    if (d < 150 && d < bestDist) {
      bestDist = d;
      bestKey = c.key;
    }
  }
  return bestKey;
}

/**
 * Selects up to `targetCount` spatially well-spread candidates using greedy farthest-point sampling
 * so kiosks and parcel locker slots distribute evenly across all city districts.
 */
function selectSpatiallySpread<T extends { u: number; v: number; quarterId: string }>(
  candidates: T[],
  targetCount: number,
  maxPerQuarter = 1
): T[] {
  if (candidates.length === 0 || targetCount <= 0) return [];
  const chosen: T[] = [];
  const usedQuarterCount = new Map<string, number>();

  // Deterministic anchor: start with the candidate closest to city center-west (near BAZA/R1)
  let firstIdx = 0;
  let bestStartScore = Infinity;
  candidates.forEach((c, i) => {
    const d = Math.hypot(c.u - 100, c.v + 400);
    if (d < bestStartScore) {
      bestStartScore = d;
      firstIdx = i;
    }
  });

  const first = candidates[firstIdx];
  chosen.push(first);
  usedQuarterCount.set(first.quarterId, 1);

  while (chosen.length < targetCount) {
    let bestCand: T | null = null;
    let bestMinDist = -1;

    for (const cand of candidates) {
      const qCount = usedQuarterCount.get(cand.quarterId) ?? 0;
      if (qCount >= maxPerQuarter) continue;

      let minDist = Infinity;
      for (const prev of chosen) {
        const d = Math.hypot(cand.u - prev.u, cand.v - prev.v);
        if (d < minDist) minDist = d;
      }

      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestCand = cand;
      }
    }

    if (!bestCand || bestMinDist < 45) break;
    chosen.push(bestCand);
    usedQuarterCount.set(bestCand.quarterId, (usedQuarterCount.get(bestCand.quarterId) ?? 0) + 1);
  }

  return chosen;
}

export interface ProceduralCityStructures {
  buildings: Building[];
  parkingLots: ParkingLot[];
  deliveryZones: DeliveryZone[];
  parcelLockerSlots: ParcelLockerSlot[];
  houseYards: HouseYardFence[];
  serviceFacilities: ServiceFacilitySpec[];
  parkLayout: ParkLayoutSpec | null;
  marketSquareLayout: MarketSquareLayoutSpec | null;
  schoolGrounds: SchoolSportsGroundSpec[];
  playgroundSquares: PlaygroundSquareSpec[];
  cafeTerraces: CafeTerraceSpec[];
  urbanPlazas: UrbanPlazaSpec[];
  garageDriveways: GarageDrivewaySpec[];
  busStops: BusStopSpec[];
  urbanProps: UrbanProp3D[];
}

/**
 * Generates the dense urban city from CITY_QUARTERS:
 *  - 'base': BAZA garage hall (parking lot + internal asphalt road owned by BASE_DEPOT.parking)
 *  - 'park': exactly 2 reserved green parks (0 buildings, 0 parking)
 *  - 'market': wide low market hall + spacious isometric parking lot with street driveway
 *  - 'blocks': wall-to-wall connected (0 px gap) L/U apartment frontages + courtyard parking lots
 *              with straight street driveways + ~20 kiosks + 8 reserved parcel locker slots
 *  - 'houses': dense single-family house estates on pure green grass, split cleanly by narrow
 *              2-lane residential access roads so every interior house has direct street access
 */
export function buildProceduralCityStructures(): ProceduralCityStructures {
  const raw: RawBuildingCandidate[] = [];
  const parkingLots: ParkingLot[] = [];
  const houseYards: HouseYardFence[] = [];
  const pendingParking: PendingParkingCandidate[] = [];
  let bSeq = 0;
  let pSeq = 0;

  const uSorted = [...U_STREETS].sort((a, b) => a.coord - b.coord);
  const vSorted = [...V_STREETS].sort((a, b) => a.coord - b.coord);
  const accessRoadByQuarter = new Map<string, ResidentialAccessRoad>(
    RESIDENTIAL_ACCESS_ROADS.map((ar) => [ar.quarterId, ar])
  );

  const tryPush = (
    candidate: Omit<RawBuildingCandidate, 'id' | 'height'> & {
      id?: string;
      allowBaseYard?: boolean;
      heightOverride?: number;
    }
  ): RawBuildingCandidate | null => {
    const height = candidate.heightOverride ?? getBuildingHeight(candidate.typ, candidate.pietra);
    const minDim = candidate.typ === 'garaz' ? 15 : 18;
    if (candidate.uMax - candidate.uMin < minDim || candidate.vMax - candidate.vMin < minDim) return null;
    if (!isBuildingVisibleInMap(candidate.uMin, candidate.uMax, candidate.vMin, candidate.vMax, height)) {
      return null;
    }
    if (rectOverlapsActiveStreet(candidate.uMin, candidate.uMax, candidate.vMin, candidate.vMax)) {
      return null;
    }
    if (rectOverlapsRoundabout(candidate.uMin, candidate.uMax, candidate.vMin, candidate.vMax, 10)) {
      return null;
    }
    if (!candidate.allowBaseYard && rectOverlapsBaseYard(candidate.uMin, candidate.uMax, candidate.vMin, candidate.vMax, 6)) {
      return null;
    }

    const candIsBlock = isApartmentBlock(candidate.typ);
    const candIsGarage = candidate.typ === 'garaz';
    for (const existing of raw) {
      const pad =
        (candIsBlock && isApartmentBlock(existing.typ)) ||
        (candIsGarage && existing.typ === 'garaz')
          ? -0.5
          : 6;
      if (rectsOverlap(existing, candidate, pad)) {
        return null;
      }
    }

    const placed: RawBuildingCandidate = {
      id: candidate.id ?? `b_${++bSeq}`,
      typ: candidate.typ,
      pietra: candidate.pietra,
      mieszkania: candidate.mieszkania,
      uMin: candidate.uMin,
      uMax: candidate.uMax,
      vMin: candidate.vMin,
      vMax: candidate.vMax,
      height,
      colorVariant: candidate.colorVariant,
      forcedStreetId: candidate.forcedStreetId,
      dostepnyDlaDostaw: candidate.dostepnyDlaDostaw,
      stanowiskaAutobusowe: candidate.stanowiskaAutobusowe,
      streetSide: candidate.streetSide,
    };
    raw.push(placed);
    return placed;
  };

  const tryPushBlock = (
    preferred: 'blok_wysoki' | 'blok_sredni' | 'blok_maly',
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number,
    colorVariant: number,
    streetSide?: 'uMin' | 'uMax' | 'vMin' | 'vMax'
  ): RawBuildingCandidate | null => {
    const order: Array<'blok_wysoki' | 'blok_sredni' | 'blok_maly'> =
      preferred === 'blok_wysoki'
        ? ['blok_wysoki', 'blok_sredni', 'blok_maly']
        : preferred === 'blok_sredni'
          ? ['blok_sredni', 'blok_maly']
          : ['blok_maly'];

    for (const typ of order) {
      const { pietra, mieszkania } = blockSpecs(typ);
      const placed = tryPush({
        typ,
        pietra,
        mieszkania,
        uMin,
        uMax,
        vMin,
        vMax,
        colorVariant,
        streetSide,
      });
      if (placed) return placed;
    }
    return null;
  };

  const pickFrontageBlockType = (
    u: number,
    v: number,
    stepIdx: number,
    quarterSeed: number,
    prevType: BuildingType | null
  ): 'blok_wysoki' | 'blok_sredni' | 'blok_maly' => {
    const distRb = distToNearestRoundabout(u, v);
    const distAve = distToNearestAvenue(u, v);
    const distCenter = Math.hypot(u, v);

    let pattern: Array<'blok_wysoki' | 'blok_sredni' | 'blok_maly'>;
    if (distRb < 420) {
      pattern = ['blok_wysoki', 'blok_sredni', 'blok_wysoki', 'blok_maly', 'blok_sredni'];
    } else if (distAve < 155 && distCenter < 1150) {
      pattern = ['blok_sredni', 'blok_wysoki', 'blok_maly', 'blok_sredni', 'blok_wysoki'];
    } else if (distAve < 250 || distCenter < 1080) {
      pattern = ['blok_maly', 'blok_sredni', 'blok_wysoki', 'blok_sredni', 'blok_maly'];
    } else {
      pattern = ['blok_maly', 'blok_sredni', 'blok_maly', 'blok_sredni'];
    }

    let chosen = pattern[(quarterSeed + stepIdx) % pattern.length];
    if (chosen === prevType && (quarterSeed + stepIdx) % 3 !== 0) {
      chosen =
        chosen === 'blok_wysoki'
          ? 'blok_sredni'
          : chosen === 'blok_sredni'
            ? distAve < 180
              ? 'blok_wysoki'
              : 'blok_maly'
            : 'blok_sredni';
    }
    return chosen;
  };

  const queueParking = (
    quarter: CityQuarter,
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number,
    kind: ParkingLot['kind'],
    preferredAxis?: 'u' | 'v'
  ) => {
    pendingParking.push({ quarter, uMin, uMax, vMin, vMax, kind, preferredAxis });
  };

  // 1. BAZA depot garage hall on flush concrete yard — starts at Warehouse Tier 1
  //    (compact starter garage, ~60% footprint & lower height; scales with warehouseTier 1–4)
  const starterBaseSpec = getBaseBuildingSpec(1);
  tryPush({
    id: 'b_base_garage',
    typ: 'baza',
    pietra: 1,
    mieszkania: 0,
    uMin: starterBaseSpec.uMin,
    uMax: starterBaseSpec.uMax,
    vMin: starterBaseSpec.vMin,
    vMax: starterBaseSpec.vMax,
    heightOverride: starterBaseSpec.height,
    colorVariant: 1,
    forcedStreetId: 'u_4', // al. Główna
    allowBaseYard: true,
    dostepnyDlaDostaw: false,
  });

  // 1b. Central Bus Station (Dworzec Autobusowy) on q_3_4 directly along al. Dworcowa
  //     Expanded terminal footprint absorbing the former platform reserve strip
  tryPush({
    id: 'b_bus_station',
    typ: 'dworzec',
    pietra: 2,
    mieszkania: 0,
    uMin: BUS_STATION.terminalFootprint.uMin,
    uMax: BUS_STATION.terminalFootprint.uMax,
    vMin: BUS_STATION.terminalFootprint.vMin,
    vMax: BUS_STATION.terminalFootprint.vMax,
    colorVariant: 0,
    forcedStreetId: BUS_STATION.streetId, // al. Dworcowa
    dostepnyDlaDostaw: true,
    stanowiskaAutobusowe: BUS_STATION.busBays.length,
  });

  // 2. Populate every quarter according to its urban zoning kind
  CITY_QUARTERS.forEach((q, qIdx) => {
    if (q.kind === 'base' || q.kind === 'park' || q.kind === 'bus_station') return;

    const rbCorner = findRoundaboutCorner(q);

    // -------------------------------------------------------------------------
    // 2A. MARKET QUARTER: Wide flat market hall + dedicated side delivery bay +
    //     large isometric customer parking lot
    // -------------------------------------------------------------------------
    if (q.kind === 'market') {
      const inset = 10;
      const bu0 = q.uMin + inset;
      const bu1 = q.uMax - inset;
      const bv0 = q.vMin + inset;
      const bv1 = q.vMax - inset;
      const uW = bu1 - bu0;
      const vW = bv1 - bv0;

      const splitAlongU = uW >= vW;
      const marketOnHigh =
        rbCorner === 'nw' || rbCorner === 'ne' || (!rbCorner && qIdx % 2 === 0);
      const deliveryReserve = 36;

      let placedMarket: RawBuildingCandidate | null = null;
      if (splitAlongU) {
        const hallDepth = Math.min(136, Math.max(106, uW * 0.46));
        const mU0 = marketOnHigh ? bu1 - hallDepth : bu0;
        const mU1 = marketOnHigh ? bu1 : bu0 + hallDepth;
        let mV0 = bv0 + 6;
        let mV1 = bv1 - 6;
        if (rbCorner === 'nw' && !marketOnHigh) mV0 += 42;
        if (rbCorner === 'ne' && !marketOnHigh) mV1 -= 42;
        if (rbCorner === 'sw' && marketOnHigh) mV0 += 42;
        if (rbCorner === 'se' && marketOnHigh) mV1 -= 42;

        // Reserve a clean side strip for the market's dedicated delivery zone & independent driveway
        // Prefer camera-facing -v (SW) side unless a roundabout sits near vMin
        const reserveOnVMax = rbCorner === 'nw' || rbCorner === 'sw';
        if (reserveOnVMax) {
          mV1 -= deliveryReserve;
        } else {
          mV0 += deliveryReserve;
        }

        const parkingStreetSide = marketOnHigh ? 'uMin' : 'uMax';
        placedMarket =
          tryPush({
            typ: 'sklep',
            pietra: 1,
            mieszkania: 0,
            uMin: mU0,
            uMax: mU1,
            vMin: mV0,
            vMax: mV1,
            colorVariant: qIdx % 4,
            streetSide: parkingStreetSide,
          }) ??
          tryPush({
            typ: 'sklep',
            pietra: 1,
            mieszkania: 0,
            uMin: mU0,
            uMax: mU1,
            vMin: mV0 + 14,
            vMax: mV1 - 14,
            colorVariant: qIdx % 4,
            streetSide: parkingStreetSide,
          });

        if (placedMarket) {
          const pU0 = marketOnHigh ? bu0 + 4 : placedMarket.uMax + 14;
          const pU1 = marketOnHigh ? placedMarket.uMin - 14 : bu1 - 4;
          queueParking(q, pU0, pU1, bv0 + 4, bv1 - 4, 'market', 'v');
        }
      } else {
        const hallDepth = Math.min(136, Math.max(106, vW * 0.46));
        const mV0 = marketOnHigh ? bv1 - hallDepth : bv0;
        const mV1 = marketOnHigh ? bv1 : bv0 + hallDepth;
        let mU0 = bu0 + 6;
        let mU1 = bu1 - 6;
        if (rbCorner === 'nw' && !marketOnHigh) mU0 += 42;
        if (rbCorner === 'sw' && !marketOnHigh) mU1 -= 42;
        if (rbCorner === 'ne' && marketOnHigh) mU0 += 42;
        if (rbCorner === 'se' && marketOnHigh) mU1 -= 42;

        // Reserve a clean side strip for the market's dedicated delivery zone & independent driveway
        // Prefer camera-facing +u (SE) side unless a roundabout sits near uMax (sw or se corner)
        const reserveOnUMin = rbCorner === 'sw' || rbCorner === 'se';
        if (reserveOnUMin) {
          mU0 += deliveryReserve;
        } else {
          mU1 -= deliveryReserve;
        }

        const parkingStreetSide = marketOnHigh ? 'vMin' : 'vMax';
        placedMarket =
          tryPush({
            typ: 'sklep',
            pietra: 1,
            mieszkania: 0,
            uMin: mU0,
            uMax: mU1,
            vMin: mV0,
            vMax: mV1,
            colorVariant: qIdx % 4,
            streetSide: parkingStreetSide,
          }) ??
          tryPush({
            typ: 'sklep',
            pietra: 1,
            mieszkania: 0,
            uMin: mU0 + 14,
            uMax: mU1 - 14,
            vMin: mV0,
            vMax: mV1,
            colorVariant: qIdx % 4,
            streetSide: parkingStreetSide,
          });

        if (placedMarket) {
          const pV0 = marketOnHigh ? bv0 + 4 : placedMarket.vMax + 14;
          const pV1 = marketOnHigh ? placedMarket.vMin - 14 : bv1 - 4;
          queueParking(q, bu0 + 4, bu1 - 4, pV0, pV1, 'market', 'u');
        }
      }

      if (!placedMarket) {
        const mU0 = bu0 + 18;
        const mU1 = bu0 + Math.min(132, uW * 0.52);
        const mV0 = bv0 + 18 + deliveryReserve;
        const mV1 = bv1 - 18;
        placedMarket = tryPush({
          typ: 'sklep',
          pietra: 1,
          mieszkania: 0,
          uMin: mU0,
          uMax: mU1,
          vMin: mV0,
          vMax: mV1,
          colorVariant: qIdx % 4,
          streetSide: 'uMax',
        });
        if (placedMarket) {
          queueParking(q, placedMarket.uMax + 14, bu1 - 4, bv0 + 4, bv1 - 4, 'market', 'v');
        }
      }
      return;
    }

    // -------------------------------------------------------------------------
    // 2B. APARTMENT BLOCKS QUARTER: Wall-to-wall connected (0 px gap) L & U
    //     street frontages + isometric courtyard parking lots with street driveways
    // -------------------------------------------------------------------------
    if (q.kind === 'blocks') {
      const inset = 6;
      const bu0 = q.uMin + inset;
      const bu1 = q.uMax - inset;
      const bv0 = q.vMin + inset;
      const bv1 = q.vMax - inset;
      const uW = bu1 - bu0;
      const vW = bv1 - bv0;
      if (uW < 54 || vW < 54) return;

      const depth = 46;
      const seed = q.ui * 13 + q.vi * 7 + qIdx;
      const quarterTheme = Math.abs(seed) % 8;
      // Harmonious estate pairings: ~73% dominant + close sister shade, ~27% lively contrasting accent
      const QUARTER_ESTATE_PALETTES: ReadonlyArray<{
        primary: number;
        sister: number;
        accent: number;
      }> = [
        { primary: 0, sister: 1, accent: 4 }, // Sunny honey + peach, red-brick accent
        { primary: 1, sister: 0, accent: 6 }, // Peach-coral + sunny honey, modern white/orange accent
        { primary: 2, sister: 3, accent: 7 }, // Sky-turquoise + mint-sage, modern navy/cream accent
        { primary: 3, sister: 2, accent: 5 }, // Lively mint + sky-turquoise, ochre-brick accent
        { primary: 4, sister: 0, accent: 5 }, // Classic red brick + warm honey-cream, ochre clinker accent
        { primary: 5, sister: 4, accent: 6 }, // Golden-ochre clinker + red brick, modern white/wood accent
        { primary: 6, sister: 7, accent: 4 }, // Modern white/wood + navy/cream, red-brick accent
        { primary: 7, sister: 6, accent: 2 }, // Modern navy/cream + white/orange, fresh sky accent
      ];
      const estatePalette = QUARTER_ESTATE_PALETTES[quarterTheme];

      let stepCounter = 0;
      let prevVariant = estatePalette.primary;
      let prevType: BuildingType | null = null;

      const placeContiguousStrip = (
        axis: 'u' | 'v',
        fixedMin: number,
        fixedMax: number,
        spanStart: number,
        spanEnd: number,
        streetSide: 'uMin' | 'uMax' | 'vMin' | 'vMax'
      ) => {
        const segs = splitContiguousSpan(spanStart, spanEnd, 46, 70);
        for (const [s0, s1] of segs) {
          const u0 = axis === 'v' ? fixedMin : s0;
          const u1 = axis === 'v' ? fixedMax : s1;
          const v0 = axis === 'v' ? s0 : fixedMin;
          const v1 = axis === 'v' ? s1 : fixedMax;

          const cu = (u0 + u1) / 2;
          const cv = (v0 + v1) / 2;
          const typ = pickFrontageBlockType(cu, cv, stepCounter, seed, prevType);
          const pick = Math.abs(seed * 7 + stepCounter * 17 + Math.round(cu + cv)) % 100;
          let variant =
            pick < 45
              ? estatePalette.primary
              : pick < 73
                ? estatePalette.sister
                : estatePalette.accent;
          // Gentle anti-monotony swap between primary & sister so neighbors stay varied yet cohesive
          if (stepCounter > 0 && variant === prevVariant && stepCounter % 3 === 1) {
            variant =
              variant === estatePalette.primary ? estatePalette.sister : estatePalette.primary;
          }

          const placed = tryPushBlock(typ, u0, u1, v0, v1, variant, streetSide);
          if (placed) {
            prevVariant = variant;
            prevType = placed.typ;
          }
          stepCounter++;
        }
      };

      type LayoutMode =
        | 'U_open_se'
        | 'U_open_nw'
        | 'U_open_sw'
        | 'U_open_ne'
        | 'L_nw_sw'
        | 'L_nw_ne'
        | 'L_se_sw'
        | 'L_se_ne';

      let mode: LayoutMode;
      if (rbCorner === 'se') {
        mode = 'L_nw_sw';
      } else if (rbCorner === 'sw') {
        mode = 'L_nw_ne';
      } else if (rbCorner === 'ne') {
        mode = 'L_se_sw';
      } else if (rbCorner === 'nw') {
        mode = 'L_se_ne';
      } else if (uW >= 185 && vW >= 185) {
        const modes: LayoutMode[] = [
          'U_open_se',
          'L_nw_ne',
          'U_open_sw',
          'L_se_sw',
          'U_open_ne',
          'U_open_nw',
          'L_nw_sw',
          'L_se_ne',
        ];
        mode = modes[Math.abs(seed) % modes.length];
      } else {
        mode = seed % 2 === 0 ? 'L_nw_sw' : 'L_se_ne';
      }

      let courtU0 = bu0;
      let courtU1 = bu1;
      let courtV0 = bv0;
      let courtV1 = bv1;
      let parkingAxis: 'u' | 'v' = 'u';

      if (mode === 'U_open_se') {
        placeContiguousStrip('v', bu0, bu0 + depth, bv0, bv1, 'uMin');
        placeContiguousStrip('u', bv0, bv0 + depth, bu0 + depth, bu1, 'vMin');
        placeContiguousStrip('u', bv1 - depth, bv1, bu0 + depth, bu1, 'vMax');
        courtU0 = bu0 + depth + 12;
        courtU1 = bu1 - 8;
        courtV0 = bv0 + depth + 12;
        courtV1 = bv1 - depth - 12;
        parkingAxis = 'u';
      } else if (mode === 'U_open_nw') {
        placeContiguousStrip('v', bu1 - depth, bu1, bv0, bv1, 'uMax');
        placeContiguousStrip('u', bv0, bv0 + depth, bu0, bu1 - depth, 'vMin');
        placeContiguousStrip('u', bv1 - depth, bv1, bu0, bu1 - depth, 'vMax');
        courtU0 = bu0 + 8;
        courtU1 = bu1 - depth - 12;
        courtV0 = bv0 + depth + 12;
        courtV1 = bv1 - depth - 12;
        parkingAxis = 'u';
      } else if (mode === 'U_open_sw') {
        placeContiguousStrip('u', bv1 - depth, bv1, bu0, bu1, 'vMax');
        placeContiguousStrip('v', bu0, bu0 + depth, bv0, bv1 - depth, 'uMin');
        placeContiguousStrip('v', bu1 - depth, bu1, bv0, bv1 - depth, 'uMax');
        courtU0 = bu0 + depth + 12;
        courtU1 = bu1 - depth - 12;
        courtV0 = bv0 + 8;
        courtV1 = bv1 - depth - 12;
        parkingAxis = 'v';
      } else if (mode === 'U_open_ne') {
        placeContiguousStrip('u', bv0, bv0 + depth, bu0, bu1, 'vMin');
        placeContiguousStrip('v', bu0, bu0 + depth, bv0 + depth, bv1, 'uMin');
        placeContiguousStrip('v', bu1 - depth, bu1, bv0 + depth, bv1, 'uMax');
        courtU0 = bu0 + depth + 12;
        courtU1 = bu1 - depth - 12;
        courtV0 = bv0 + depth + 12;
        courtV1 = bv1 - 8;
        parkingAxis = 'v';
      } else if (mode === 'L_nw_sw') {
        placeContiguousStrip('v', bu0, bu0 + depth, bv0, bv1, 'uMin');
        placeContiguousStrip('u', bv0, bv0 + depth, bu0 + depth, bu1, 'vMin');
        courtU0 = bu0 + depth + 14;
        courtU1 = bu1 - 10;
        courtV0 = bv0 + depth + 14;
        courtV1 = bv1 - 10;
        parkingAxis = 'u';
      } else if (mode === 'L_nw_ne') {
        placeContiguousStrip('v', bu0, bu0 + depth, bv0, bv1, 'uMin');
        placeContiguousStrip('u', bv1 - depth, bv1, bu0 + depth, bu1, 'vMax');
        courtU0 = bu0 + depth + 14;
        courtU1 = bu1 - 10;
        courtV0 = bv0 + 10;
        courtV1 = bv1 - depth - 14;
        parkingAxis = 'u';
      } else if (mode === 'L_se_sw') {
        placeContiguousStrip('v', bu1 - depth, bu1, bv0, bv1, 'uMax');
        placeContiguousStrip('u', bv0, bv0 + depth, bu0, bu1 - depth, 'vMin');
        courtU0 = bu0 + 10;
        courtU1 = bu1 - depth - 14;
        courtV0 = bv0 + depth + 14;
        courtV1 = bv1 - 10;
        parkingAxis = 'v';
      } else {
        placeContiguousStrip('v', bu1 - depth, bu1, bv0, bv1, 'uMax');
        placeContiguousStrip('u', bv1 - depth, bv1, bu0, bu1 - depth, 'vMax');
        courtU0 = bu0 + 10;
        courtU1 = bu1 - depth - 14;
        courtV0 = bv0 + 10;
        courtV1 = bv1 - depth - 14;
        parkingAxis = 'v';
      }

      if (courtU1 - courtU0 >= 44 && courtV1 - courtV0 >= 44) {
        const pU0 = courtU0 + 4;
        const pU1 = Math.min(courtU1 - 4, pU0 + 138);
        const pV0 = courtV0 + 4;
        const pV1 = Math.min(courtV1 - 4, pV0 + 138);
        queueParking(q, pU0, pU1, pV0, pV1, 'courtyard', parkingAxis);
      }

      return;
    }

    // -------------------------------------------------------------------------
    // 2C. SINGLE-FAMILY HOUSE QUARTER: delegated to houseQuarters.ts
    // -------------------------------------------------------------------------
    if (q.kind === 'houses') {
      const quarterYards = generateHouseQuarter({
        quarter: q,
        quarterIndex: qIdx,
        accessRoad: accessRoadByQuarter.get(q.id),
        tryPush,
        isIsoPointOnRoadAsphalt,
      });
      houseYards.push(...quarterYards);
    }
  });

  // 2D. Finalize all parking lots & compute their unobstructed straight street driveways
  const nextParkingId = () => `park_${++pSeq}`;
  for (const cand of pendingParking) {
    tryPushParking({
      ...cand,
      buildings: raw,
      parkingLots,
      nextParkingId,
      uSorted,
      vSorted,
    });
  }

  // ---------------------------------------------------------------------------
  // 2D.5 DEDICATED DELIVERY ZONES WITH INDEPENDENT STREET DRIVEWAYS
  //      For EVERY Market (sklep) and the Central Bus Station (dworzec)
  // ---------------------------------------------------------------------------
  const deliveryZones: DeliveryZone[] = [];

  // (a) Bus Station (b_bus_station) dedicated side delivery zone along +u (facing al. Główna)
  {
    const station = raw.find((b) => b.id === 'b_bus_station');
    const alGlowna = U_STREETS.find((s) => s.id === 'u_4');
    if (station && alGlowna) {
      const bay = {
        uMin: station.uMax + 2, // -82
        uMax: station.uMax + 32, // -52
        vMin: 252,
        vMax: 294,
      };
      const dwVMin = 264;
      const dwVMax = 282;
      const dwUMax = alGlowna.coord - alGlowna.asphaltWidth / 2 + 2; // -24
      const driveway: DeliveryZoneDriveway = {
        uMin: bay.uMax - 2,
        uMax: dwUMax,
        vMin: dwVMin,
        vMax: dwVMax,
        axis: 'u',
        streetId: alGlowna.id,
        junctionClearance:
          Math.round(computeStreetJunctionClearance(alGlowna, dwVMin, dwVMax) * 10) / 10,
      };
      const mouthU = alGlowna.coord - alGlowna.asphaltWidth / 2 - alGlowna.sidewalkWidth * 0.5;
      const mouthV = (dwVMin + dwVMax) * 0.5;
      const stopU = (bay.uMin + bay.uMax) * 0.5;
      const stopV = (bay.vMin + bay.vMax) * 0.5;

      deliveryZones.push({
        id: 'dz_bus_station',
        buildingId: station.id,
        buildingType: 'dworzec',
        bay,
        driveway,
        mouth: makeIsoCanvasPoint(mouthU, mouthV),
        stop: makeIsoCanvasPoint(stopU, stopV),
        entryDir: { u: -1, v: 0 },
      });
    }
  }

  // (b) Every Market (sklep): dedicated side loading bay + independent asphalt street driveway
  {
    const markets = raw.filter((b) => b.typ === 'sklep');
    const bayDepth = 26;
    const bayLen = 40;
    const dwHalf = 9;

    for (const m of markets) {
      const mCenterU = (m.uMin + m.uMax) * 0.5;
      const mCenterV = (m.vMin + m.vMax) * 0.5;
      const q = CITY_QUARTERS.find(
        (cand) =>
          mCenterU >= cand.uMin &&
          mCenterU <= cand.uMax &&
          mCenterV >= cand.vMin &&
          mCenterV <= cand.vMax
      );
      if (!q || q.ui < 0 || q.ui >= uSorted.length - 1 || q.vi < 0 || q.vi >= vSorted.length - 1) {
        continue;
      }

      const uA = uSorted[q.ui];
      const uB = uSorted[q.ui + 1];
      const vA = vSorted[q.vi];
      const vB = vSorted[q.vi + 1];
      const qLot = parkingLots.find((p) => p.quarterId === q.id) ?? null;

      type DzCandidate = { zone: DeliveryZone; score: number };
      const candidates: DzCandidate[] = [];

      const testSide = (
        side: ParkingEdgeSide,
        street: StreetSpec,
        bay: { uMin: number; uMax: number; vMin: number; vMax: number },
        drivewayBox: { uMin: number; uMax: number; vMin: number; vMax: number },
        mouthIso: { u: number; v: number },
        entryDir: { u: number; v: number }
      ) => {
        const axis: StreetAxis = side === 'uMin' || side === 'uMax' ? 'u' : 'v';
        const dwLen = axis === 'u' ? drivewayBox.uMax - drivewayBox.uMin : drivewayBox.vMax - drivewayBox.vMin;
        if (dwLen < 4 || dwLen > 95) return;

        const orthoMin = axis === 'u' ? drivewayBox.vMin : drivewayBox.uMin;
        const orthoMax = axis === 'u' ? drivewayBox.vMax : drivewayBox.uMax;
        const orthoCenter = (orthoMin + orthoMax) * 0.5;
        if (!streetCoversValue(street, orthoCenter, -6)) return;
        if (rectOverlapsRoundabout(bay.uMin, bay.uMax, bay.vMin, bay.vMax, 8)) return;
        if (rectOverlapsRoundabout(drivewayBox.uMin, drivewayBox.uMax, drivewayBox.vMin, drivewayBox.vMax, 8)) {
          return;
        }
        if (rectOverlapsActiveStreet(bay.uMin, bay.uMax, bay.vMin, bay.vMax)) return;

        const clearance = computeStreetJunctionClearance(street, orthoMin, orthoMax);
        if (clearance < 4) return;

        // Strictly no overlap with buildings, customer parking lots, parking driveways, or other delivery zones
        if (raw.some((b) => rectsOverlap(b, bay, 1.5))) return;
        if (raw.some((b) => rectsOverlap(b, drivewayBox, 2))) return;
        if (parkingLots.some((p) => rectsOverlap(p, bay, 4) || rectsOverlap(p.accessDriveway, bay, 4))) {
          return;
        }
        if (
          parkingLots.some(
            (p) => rectsOverlap(p, drivewayBox, 4) || rectsOverlap(p.accessDriveway, drivewayBox, 10)
          )
        ) {
          return;
        }
        if (
          deliveryZones.some(
            (dz) => rectsOverlap(dz.bay, bay, 4) || rectsOverlap(dz.driveway, drivewayBox, 4)
          )
        ) {
          return;
        }

        const isCameraFacing = side === 'vMin' || side === 'uMax';
        const sameStreetAsParking = qLot !== null && qLot.accessDriveway.streetId === street.id;

        let score = dwLen;
        if (isCameraFacing) score -= 28;
        if (sameStreetAsParking) score += 26;
        if (clearance < 16) {
          score += (16 - clearance) * 10;
        } else {
          score -= Math.min(24, (clearance - 16) * 0.35);
        }

        const stopU = (bay.uMin + bay.uMax) * 0.5;
        const stopV = (bay.vMin + bay.vMax) * 0.5;

        candidates.push({
          score,
          zone: {
            id: `dz_${m.id}`,
            buildingId: m.id,
            buildingType: 'sklep',
            bay: {
              uMin: round1(bay.uMin),
              uMax: round1(bay.uMax),
              vMin: round1(bay.vMin),
              vMax: round1(bay.vMax),
            },
            driveway: {
              uMin: round1(drivewayBox.uMin),
              uMax: round1(drivewayBox.uMax),
              vMin: round1(drivewayBox.vMin),
              vMax: round1(drivewayBox.vMax),
              axis,
              streetId: street.id,
              junctionClearance: round1(clearance),
            },
            mouth: makeIsoCanvasPoint(mouthIso.u, mouthIso.v),
            stop: makeIsoCanvasPoint(stopU, stopV),
            entryDir,
          },
        });
      };

      const sampleAlong = (lo: number, hi: number): number[] => {
        const minC = lo + bayLen * 0.5;
        const maxC = hi - bayLen * 0.5;
        if (minC > maxC) return [(lo + hi) * 0.5];
        const pts: number[] = [(minC + maxC) * 0.5];
        for (let c = minC; c <= maxC; c += 12) pts.push(c);
        pts.push(maxC);
        return pts;
      };

      const vSamples = sampleAlong(m.vMin, m.vMax);
      const uSamples = sampleAlong(m.uMin, m.uMax);

      // Side 1: -u toward uA
      if (m.uMin - q.uMin >= bayDepth + 4) {
        const bayUMax = m.uMin - 2;
        const bayUMin = bayUMax - bayDepth;
        const streetEdge = uA.coord + uA.asphaltWidth / 2 - 2;
        const mouthU = uA.coord + uA.asphaltWidth / 2 + uA.sidewalkWidth * 0.5;
        for (const vc of vSamples) {
          testSide(
            'uMin',
            uA,
            { uMin: bayUMin, uMax: bayUMax, vMin: vc - bayLen / 2, vMax: vc + bayLen / 2 },
            { uMin: streetEdge, uMax: bayUMin + 2, vMin: vc - dwHalf, vMax: vc + dwHalf },
            { u: mouthU, v: vc },
            { u: 1, v: 0 }
          );
        }
      }
      // Side 2: +u toward uB (camera-facing)
      if (q.uMax - m.uMax >= bayDepth + 4) {
        const bayUMin = m.uMax + 2;
        const bayUMax = bayUMin + bayDepth;
        const streetEdge = uB.coord - uB.asphaltWidth / 2 + 2;
        const mouthU = uB.coord - uB.asphaltWidth / 2 - uB.sidewalkWidth * 0.5;
        for (const vc of vSamples) {
          testSide(
            'uMax',
            uB,
            { uMin: bayUMin, uMax: bayUMax, vMin: vc - bayLen / 2, vMax: vc + bayLen / 2 },
            { uMin: bayUMax - 2, uMax: streetEdge, vMin: vc - dwHalf, vMax: vc + dwHalf },
            { u: mouthU, v: vc },
            { u: -1, v: 0 }
          );
        }
      }
      // Side 3: -v toward vA (camera-facing)
      if (m.vMin - q.vMin >= bayDepth + 4) {
        const bayVMax = m.vMin - 2;
        const bayVMin = bayVMax - bayDepth;
        const streetEdge = vA.coord + vA.asphaltWidth / 2 - 2;
        const mouthV = vA.coord + vA.asphaltWidth / 2 + vA.sidewalkWidth * 0.5;
        for (const uc of uSamples) {
          testSide(
            'vMin',
            vA,
            { uMin: uc - bayLen / 2, uMax: uc + bayLen / 2, vMin: bayVMin, vMax: bayVMax },
            { uMin: uc - dwHalf, uMax: uc + dwHalf, vMin: streetEdge, vMax: bayVMin + 2 },
            { u: uc, v: mouthV },
            { u: 0, v: 1 }
          );
        }
      }
      // Side 4: +v toward vB
      if (q.vMax - m.vMax >= bayDepth + 4) {
        const bayVMin = m.vMax + 2;
        const bayVMax = bayVMin + bayDepth;
        const streetEdge = vB.coord - vB.asphaltWidth / 2 + 2;
        const mouthV = vB.coord - vB.asphaltWidth / 2 - vB.sidewalkWidth * 0.5;
        for (const uc of uSamples) {
          testSide(
            'vMax',
            vB,
            { uMin: uc - bayLen / 2, uMax: uc + bayLen / 2, vMin: bayVMin, vMax: bayVMax },
            { uMin: uc - dwHalf, uMax: uc + dwHalf, vMin: bayVMax - 2, vMax: streetEdge },
            { u: uc, v: mouthV },
            { u: 0, v: -1 }
          );
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => a.score - b.score);
        deliveryZones.push(candidates[0].zone);
      }
    }
  }

  // Helper checking if a candidate box overlaps any finalized parking lot, its access driveway,
  // or any dedicated delivery zone / delivery driveway
  const overlapsAnyParking = (
    box: { uMin: number; uMax: number; vMin: number; vMax: number },
    pad = 6
  ): boolean => {
    for (const lot of parkingLots) {
      if (rectsOverlap(lot, box, pad)) return true;
      if (rectsOverlap(lot.accessDriveway, box, pad)) return true;
    }
    for (const dz of deliveryZones) {
      if (rectsOverlap(dz.bay, box, pad)) return true;
      if (rectsOverlap(dz.driveway, box, pad)) return true;
    }
    return false;
  };

  // ---------------------------------------------------------------------------
  // 2E. PAWILONY USŁUGOWE / KIOSKI (~20 evenly spaced small 1-story pavilions
  //     on free concrete plaza corners, beside blocks & parking lots)
  // ---------------------------------------------------------------------------
  interface PlazaSpotCandidate {
    quarterId: string;
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
    u: number;
    v: number;
    axis: 'u' | 'v';
  }

  const scanConcretePlazaSpots = (
    lenLong: number,
    lenShort: number,
    bldgPad: number,
    parkPad: number
  ): PlazaSpotCandidate[] => {
    const spots: PlazaSpotCandidate[] = [];

    for (const q of CITY_QUARTERS) {
      if (q.kind !== 'blocks' && q.kind !== 'market') continue;
      const edgePad = 8;
      const bu0 = q.uMin + edgePad;
      const bu1 = q.uMax - edgePad;
      const bv0 = q.vMin + edgePad;
      const bv1 = q.vMax - edgePad;
      if (bu1 - bu0 < lenLong || bv1 - bv0 < lenLong) continue;

      // Sample perimeter edges and inner plaza spots on a clean architectural grid
      const uAnchors = [
        bu0,
        bu0 + 58,
        (bu0 + bu1) / 2 - lenLong / 2,
        bu1 - 58 - lenShort,
        bu1 - lenShort,
        bu1 - lenLong,
      ];
      const vAnchors = [
        bv0,
        bv0 + 58,
        (bv0 + bv1) / 2 - lenLong / 2,
        bv1 - 58 - lenShort,
        bv1 - lenShort,
        bv1 - lenLong,
      ];

      const trySpot = (u0: number, u1: number, v0: number, v1: number, axis: 'u' | 'v') => {
        if (u0 < bu0 - 0.5 || u1 > bu1 + 0.5 || v0 < bv0 - 0.5 || v1 > bv1 + 0.5) return;
        if (!isBuildingVisibleInMap(u0, u1, v0, v1, 20)) return;
        if (rectOverlapsActiveStreet(u0, u1, v0, v1)) return;
        if (rectOverlapsRoundabout(u0, u1, v0, v1, 12)) return;
        if (rectOverlapsBaseYard(u0, u1, v0, v1, 8)) return;
        const box = { uMin: u0, uMax: u1, vMin: v0, vMax: v1 };
        if (raw.some((b) => rectsOverlap(b, box, bldgPad))) return;
        if (overlapsAnyParking(box, parkPad)) return;

        // Avoid near-duplicate candidate positions inside the same quarter
        const cu = (u0 + u1) / 2;
        const cv = (v0 + v1) / 2;
        if (
          spots.some(
            (s) => s.quarterId === q.id && Math.hypot(s.u - cu, s.v - cv) < 28
          )
        ) {
          return;
        }
        spots.push({
          quarterId: q.id,
          uMin: u0,
          uMax: u1,
          vMin: v0,
          vMax: v1,
          u: cu,
          v: cv,
          axis,
        });
      };

      for (const u0 of uAnchors) {
        for (const v0 of vAnchors) {
          trySpot(u0, u0 + lenLong, v0, v0 + lenShort, 'u');
          trySpot(u0, u0 + lenShort, v0, v0 + lenLong, 'v');
        }
      }
    }

    return spots;
  };

  const kioskCandidates = scanConcretePlazaSpots(26, 20, 8, 7);
  const chosenKiosks = selectSpatiallySpread(kioskCandidates, 20, 2);

  chosenKiosks.forEach((spot, idx) => {
    tryPush({
      id: `b_kiosk_${idx + 1}`,
      typ: 'kiosk',
      pietra: 1,
      mieszkania: 0,
      uMin: spot.uMin,
      uMax: spot.uMax,
      vMin: spot.vMin,
      vMax: spot.vMax,
      colorVariant: idx % 4,
    });
  });

  // ---------------------------------------------------------------------------
  // 2G. REWORK INFRASTRUKTURY SERWISOWEJ (Krok 2A - Część 1):
  //     Usuń 6 wskazanych parkingów (po wygenerowaniu kiosków i paczkomatów, aby
  //     w 100% zachować istniejące kioski/pawilony) i wstaw w miejsce 3 z nich:
  //       1. Stacja Paliw #1 (q_1_5, ul. Kolejowa / al. Północna — zachowany b_kiosk_14)
  //       2. Stacja Paliw #2 (q_4_2, kwartał przy rondzie R1 u zbiegu ul. Słonecznej, al. Zachodniej i al. Głównej — zachowany b_kiosk_1)
  //       3. Garaż Mechanika (q_2_1, z bezpośrednim wjazdem od ul. Lipowej u_3)
  //     Pozostałe 3 peryferyjne / mniejsze parkingi (q_1_6 [0 bloków], q_0_5 [4 bloki],
  //     q_4_6 [mały 96x94]) zostają całkowicie zlikwidowane.
  // ---------------------------------------------------------------------------
  const REMOVED_PARKING_QUARTERS = new Set<string>([
    'q_1_2', // wolna przestrzeń pod Szkołę Podstawową z boiskiem do piłki nożnej
    'q_1_5', // park_2  -> Stacja Paliw #1
    'q_4_2', // park_12 -> Stacja Paliw #2 (bliżej ronda R1, wjazd z al. Zachodniej)
    'q_2_1', // park_4  -> Garaż Mechanika (wjazd od ul. Lipowej)
    'q_1_6', // park_3  -> usunięty całkowicie (0 bloków, peryferyjny NE)
    'q_0_5', // park_1  -> usunięty całkowicie (4 bloki, peryferyjny N)
    'q_4_6', // park_16 -> usunięty całkowicie (mały 96x94, peryferyjny E — miejsce na Liceum i boisko)
  ]);

  const filteredParkingLots = parkingLots.filter(
    (lot) => !REMOVED_PARKING_QUARTERS.has(lot.quarterId)
  );
  parkingLots.length = 0;
  parkingLots.push(...filteredParkingLots);

  const serviceFacilities: ServiceFacilitySpec[] = [];

  // 1) Garaż Mechanika w kwartale q_2_1 (ul. Lipowa / al. Zachodnia / ul. Spacerowa)
  //    Wjazd asfaltowy poprowadzony WYŁĄCZNIE bezpośrednio na ul. Lipową (u_3, u = -360).
  const mechanicBuilding = tryPush({
    id: 'b_mechanic_garage',
    typ: 'mechanik',
    pietra: 1,
    mieszkania: 0,
    uMin: -582,
    uMax: -516,
    vMin: -966,
    vMax: -868,
    colorVariant: 0,
    forcedStreetId: 'u_3',
    dostepnyDlaDostaw: false,
  });
  if (mechanicBuilding) {
    serviceFacilities.push({
      id: 'sf_mechanic_garage',
      buildingId: mechanicBuilding.id,
      kind: 'mechanik',
      quarterId: 'q_2_1',
      yard: { uMin: -590, uMax: -452, vMin: -982, vMax: -852 },
      driveway: {
        uMin: -454,
        uMax: -374,
        vMin: -928,
        vMax: -906,
        axis: 'u',
        entrySide: 'uMax',
        streetId: 'u_3',
      },
      mouth: makeIsoCanvasPoint(-376, -917),
      yardEntry: makeIsoCanvasPoint(-456, -917),
      stop: makeIsoCanvasPoint(-492, -917),
      buildingRect: {
        uMin: mechanicBuilding.uMin,
        uMax: mechanicBuilding.uMax,
        vMin: mechanicBuilding.vMin,
        vMax: mechanicBuilding.vMax,
      },
    });
  }

  // 2) Stacja Paliw #1 w kwartale q_1_5 (skrzyżowanie ul. Kolejowej v = 380 i al. Północnej u = -720)
  //    Istniejący pawilon/kiosk (b_kiosk_14 przy u = -784..-764) pozostaje nienaruszony.
  const gasStation1 = tryPush({
    id: 'b_gas_station_1',
    typ: 'stacja_paliw',
    pietra: 1,
    mieszkania: 0,
    uMin: -966,
    uMax: -864,
    vMin: 454,
    vMax: 544,
    colorVariant: 0,
    forcedStreetId: 'v_5',
    dostepnyDlaDostaw: false,
  });
  if (gasStation1) {
    serviceFacilities.push({
      id: 'sf_gas_station_1',
      buildingId: gasStation1.id,
      kind: 'stacja_paliw',
      quarterId: 'q_1_5',
      yard: { uMin: -984, uMax: -846, vMin: 424, vMax: 562 },
      driveway: {
        uMin: -928,
        uMax: -902,
        vMin: 394,
        vMax: 426,
        axis: 'v',
        entrySide: 'vMin',
        streetId: 'v_5',
      },
      mouth: makeIsoCanvasPoint(-915, 396),
      yardEntry: makeIsoCanvasPoint(-915, 428),
      stop: makeIsoCanvasPoint(-915, 444),
      buildingRect: {
        uMin: gasStation1.uMin,
        uMax: gasStation1.uMax,
        vMin: gasStation1.vMin,
        vMax: gasStation1.vMax,
      },
    });
  }

  // 3) Stacja Paliw #2 w kwartale q_4_2 przy rondzie R1 (u zbiegu ul. Słonecznej u = 340,
  //    al. Zachodniej v = -740 i al. Głównej u = 0). Wjazd asfaltowy bezpośrednio z al. Zachodniej
  //    (v_2, v = -740), z bezpiecznym odstępem od przejść ronda R1, bloków, kiosku i paczkomatu.
  const gasStation2 = tryPush({
    id: 'b_gas_station_2',
    typ: 'stacja_paliw',
    pietra: 1,
    mieszkania: 0,
    uMin: 128,
    uMax: 230,
    vMin: -646,
    vMax: -556,
    colorVariant: 1,
    forcedStreetId: 'v_2',
    dostepnyDlaDostaw: false,
  });
  if (gasStation2) {
    serviceFacilities.push({
      id: 'sf_gas_station_2',
      buildingId: gasStation2.id,
      kind: 'stacja_paliw',
      quarterId: 'q_4_2',
      yard: { uMin: 112, uMax: 246, vMin: -676, vMax: -542 },
      driveway: {
        uMin: 172,
        uMax: 198,
        vMin: -716,
        vMax: -674,
        axis: 'v',
        entrySide: 'vMin',
        streetId: 'v_2',
      },
      mouth: makeIsoCanvasPoint(185, -714),
      yardEntry: makeIsoCanvasPoint(185, -672),
      stop: makeIsoCanvasPoint(185, -656),
      buildingRect: {
        uMin: gasStation2.uMin,
        uMax: gasStation2.uMax,
        vMin: gasStation2.vMin,
        vMax: gasStation2.vMax,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 2H. 8 WIDOCZNYCH, PRZYULICZNYCH DZIAŁEK POD AUTOMATY QUICKBOX (parcelLockerSlots)
  //     Each plot sits flush beside a main street with room for both the QuickBox locker
  //     and a single courier parking bay + driveway, guaranteed unoccluded by 3D buildings.
  // ---------------------------------------------------------------------------
  interface QuickBoxCandidate {
    quarterId: string;
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
    lockerRect: { uMin: number; uMax: number; vMin: number; vMax: number };
    parkingBay: { uMin: number; uMax: number; vMin: number; vMax: number };
    driveway: { uMin: number; uMax: number; vMin: number; vMax: number };
    streetSide: ParkingEdgeSide;
    streetId: string;
    streetName: string;
    axis: 'u' | 'v';
    u: number;
    v: number;
    frontFacingBonus: number;
  }

  // Build 6-vertex 2D isometric prism silhouettes of all placed 3D buildings for strict front-visibility checks
  const buildingSilhouettes = raw
    .filter((b) => b.height > 0)
    .map((b) => {
      const pts = [
        isoToCanvas(b.uMin, b.vMin),
        isoToCanvas(b.uMax, b.vMin),
        isoToCanvas(b.uMax, b.vMax),
        isoToCanvas(b.uMin, b.vMax),
      ];
      let top = pts[0];
      let bottom = pts[0];
      let left = pts[0];
      let right = pts[0];
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].y < top.y) top = pts[i];
        if (pts[i].y > bottom.y) bottom = pts[i];
        if (pts[i].x < left.x) left = pts[i];
        if (pts[i].x > right.x) right = pts[i];
      }
      const h = b.height;
      const poly = [
        { x: top.x, y: top.y - h },
        { x: right.x, y: right.y - h },
        { x: right.x, y: right.y },
        { x: bottom.x, y: bottom.y },
        { x: left.x, y: left.y },
        { x: left.x, y: left.y - h },
      ];
      return {
        minX: left.x - 4,
        maxX: right.x + 4,
        minY: top.y - h - 4,
        maxY: bottom.y + 4,
        poly,
      };
    });

  const isCanvasPtInPoly = (x: number, y: number, poly: readonly { x: number; y: number }[]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x;
      const yi = poly[i].y;
      const xj = poly[j].x;
      const yj = poly[j].y;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };

  const isQuickBoxCandidateOccluded = (
    lockerRect: { uMin: number; uMax: number; vMin: number; vMax: number },
    parkingBay: { uMin: number; uMax: number; vMin: number; vMax: number }
  ): boolean => {
    const lCenter = isoToCanvas((lockerRect.uMin + lockerRect.uMax) / 2, (lockerRect.vMin + lockerRect.vMax) / 2);
    const bCenter = isoToCanvas((parkingBay.uMin + parkingBay.uMax) / 2, (parkingBay.vMin + parkingBay.vMax) / 2);
    const probePts = [
      lCenter,
      { x: lCenter.x, y: lCenter.y - 20 },
      isoToCanvas(lockerRect.uMin, lockerRect.vMin),
      isoToCanvas(lockerRect.uMax, lockerRect.vMin),
      isoToCanvas(lockerRect.uMax, lockerRect.vMax),
      isoToCanvas(lockerRect.uMin, lockerRect.vMax),
      bCenter,
    ];
    for (const pt of probePts) {
      for (let i = 0; i < buildingSilhouettes.length; i++) {
        const sil = buildingSilhouettes[i];
        if (pt.x < sil.minX || pt.x > sil.maxX || pt.y < sil.minY || pt.y > sil.maxY) continue;
        if (isCanvasPtInPoly(pt.x, pt.y, sil.poly)) return true;
      }
    }
    return false;
  };

  const overlapsAccessRoad = (
    box: { uMin: number; uMax: number; vMin: number; vMax: number },
    pad: number
  ): boolean => {
    for (const ar of RESIDENTIAL_ACCESS_ROADS) {
      const half = ar.asphaltWidth / 2 + ar.sidewalkWidth + pad;
      const arBox =
        ar.axis === 'u'
          ? {
              uMin: ar.coord - half,
              uMax: ar.coord + half,
              vMin: Math.min(ar.startCoord, ar.endCoord) - pad,
              vMax: Math.max(ar.startCoord, ar.endCoord) + pad,
            }
          : {
              uMin: Math.min(ar.startCoord, ar.endCoord) - pad,
              uMax: Math.max(ar.startCoord, ar.endCoord) + pad,
              vMin: ar.coord - half,
              vMax: ar.coord + half,
            };
      if (rectsOverlap(box, arBox, 0)) return true;
    }
    return false;
  };

  const scanRoadsideQuickBoxCandidates = (
    plotAlong: number,
    plotDepth: number,
    bldgPad: number,
    otherPad: number
  ): QuickBoxCandidate[] => {
    const out: QuickBoxCandidate[] = [];
    const streetCoversSpan = (s: StreetSpec, a: number, b: number) =>
      s.spans.some(([s0, s1]) => a >= s0 + 8 && b <= s1 - 8);

    const trySide = (
      q: (typeof CITY_QUARTERS)[number],
      streetSide: ParkingEdgeSide,
      street: StreetSpec
    ) => {
      const isUStreet = street.axis === 'u';
      const alongMin = (isUStreet ? q.vMin : q.uMin) + 34;
      const alongMax = (isUStreet ? q.vMax : q.uMax) - 34 - plotAlong;
      if (alongMax < alongMin) return;

      const streetAsphaltEdge =
        streetSide === 'uMin' || streetSide === 'vMin'
          ? street.coord + street.asphaltWidth / 2
          : street.coord - street.asphaltWidth / 2;

      for (let along = alongMin; along <= alongMax; along += 12) {
        if (!streetCoversSpan(street, along, along + plotAlong)) continue;

        let uMin: number;
        let uMax: number;
        let vMin: number;
        let vMax: number;
        let lockerRect: { uMin: number; uMax: number; vMin: number; vMax: number };
        let parkingBay: { uMin: number; uMax: number; vMin: number; vMax: number };
        let driveway: { uMin: number; uMax: number; vMin: number; vMax: number };

        const EDGE_INSET = 5;
        const lockerAlong = 18;
        const lockerDepth = 10;
        const bayAlong = plotAlong - lockerAlong - 4;
        const bayDepth = plotDepth - 4;
        const dwWidth = 14;

        if (streetSide === 'uMin') {
          uMin = q.uMin + EDGE_INSET;
          uMax = uMin + plotDepth;
          vMin = along;
          vMax = along + plotAlong;
          lockerRect = { uMin: uMin + 5, uMax: uMin + 5 + lockerDepth, vMin: vMin + 1, vMax: vMin + 1 + lockerAlong };
          parkingBay = { uMin: uMin + 1, uMax: uMin + 1 + bayDepth, vMin: vMax - bayAlong - 1, vMax: vMax - 1 };
          const dwCenterV = (parkingBay.vMin + parkingBay.vMax) / 2;
          driveway = { uMin: streetAsphaltEdge - 1, uMax: parkingBay.uMin + 1, vMin: dwCenterV - dwWidth / 2, vMax: dwCenterV + dwWidth / 2 };
        } else if (streetSide === 'uMax') {
          uMax = q.uMax - EDGE_INSET;
          uMin = uMax - plotDepth;
          vMin = along;
          vMax = along + plotAlong;
          lockerRect = { uMin: uMax - 5 - lockerDepth, uMax: uMax - 5, vMin: vMin + 1, vMax: vMin + 1 + lockerAlong };
          parkingBay = { uMin: uMax - 1 - bayDepth, uMax: uMax - 1, vMin: vMax - bayAlong - 1, vMax: vMax - 1 };
          const dwCenterV = (parkingBay.vMin + parkingBay.vMax) / 2;
          driveway = { uMin: parkingBay.uMax - 1, uMax: streetAsphaltEdge + 1, vMin: dwCenterV - dwWidth / 2, vMax: dwCenterV + dwWidth / 2 };
        } else if (streetSide === 'vMin') {
          vMin = q.vMin + EDGE_INSET;
          vMax = vMin + plotDepth;
          uMin = along;
          uMax = along + plotAlong;
          lockerRect = { uMin: uMin + 1, uMax: uMin + 1 + lockerAlong, vMin: vMin + 5, vMax: vMin + 5 + lockerDepth };
          parkingBay = { uMin: uMax - bayAlong - 1, uMax: uMax - 1, vMin: vMin + 1, vMax: vMin + 1 + bayDepth };
          const dwCenterU = (parkingBay.uMin + parkingBay.uMax) / 2;
          driveway = { uMin: dwCenterU - dwWidth / 2, uMax: dwCenterU + dwWidth / 2, vMin: streetAsphaltEdge - 1, vMax: parkingBay.vMin + 1 };
        } else {
          vMax = q.vMax - EDGE_INSET;
          vMin = vMax - plotDepth;
          uMin = along;
          uMax = along + plotAlong;
          lockerRect = { uMin: uMin + 1, uMax: uMin + 1 + lockerAlong, vMin: vMax - 5 - lockerDepth, vMax: vMax - 5 };
          parkingBay = { uMin: uMax - bayAlong - 1, uMax: uMax - 1, vMin: vMax - 1 - bayDepth, vMax: vMax - 1 };
          const dwCenterU = (parkingBay.uMin + parkingBay.uMax) / 2;
          driveway = { uMin: dwCenterU - dwWidth / 2, uMax: dwCenterU + dwWidth / 2, vMin: parkingBay.vMax - 1, vMax: streetAsphaltEdge + 1 };
        }

        if (!isBuildingVisibleInMap(uMin, uMax, vMin, vMax, 30)) continue;
        const cu = (uMin + uMax) / 2;
        const cv = (vMin + vMax) / 2;
        // Keep QuickBox plots inside the built-up inner city ring, away from outer exits
        if (cu < -1040 || cu > 960 || cv < -1040 || cv > 1060) continue;
        if (rectOverlapsActiveStreet(uMin, uMax, vMin, vMax)) continue;
        if (rectOverlapsRoundabout(uMin, uMax, vMin, vMax, 32)) continue;
        if (rectOverlapsBaseYard(uMin, uMax, vMin, vMax, 12)) continue;
        const box = { uMin, uMax, vMin, vMax };
        if (overlapsAccessRoad(box, 5)) continue;
        if (raw.some((b) => rectsOverlap(b, box, bldgPad))) continue;
        if (overlapsAnyParking(box, otherPad)) continue;
        if (deliveryZones.some((dz) => rectsOverlap(dz.bay, box, otherPad) || rectsOverlap(dz.driveway, box, otherPad))) continue;
        if (houseYards.some((hy) => rectsOverlap(hy, box, otherPad))) continue;
        if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, otherPad + 2))) continue;
        if (isQuickBoxCandidateOccluded(lockerRect, parkingBay)) continue;

        if (out.some((prev) => prev.quarterId === q.id && Math.hypot(prev.u - cu, prev.v - cv) < 34)) {
          continue;
        }

        // Front-facing bonus: sides where the street opens in front of the plot in isometric view
        const plotCenterCanvas = isoToCanvas(cu, cv);
        const streetProbeCanvas = isoToCanvas(
          streetSide === 'uMin' ? street.coord : streetSide === 'uMax' ? street.coord : cu,
          streetSide === 'vMin' ? street.coord : streetSide === 'vMax' ? street.coord : cv
        );
        const frontFacingBonus = streetProbeCanvas.y > plotCenterCanvas.y ? 1 : 0;

        out.push({
          quarterId: q.id,
          uMin: round1(uMin),
          uMax: round1(uMax),
          vMin: round1(vMin),
          vMax: round1(vMax),
          lockerRect: {
            uMin: round1(lockerRect.uMin),
            uMax: round1(lockerRect.uMax),
            vMin: round1(lockerRect.vMin),
            vMax: round1(lockerRect.vMax),
          },
          parkingBay: {
            uMin: round1(parkingBay.uMin),
            uMax: round1(parkingBay.uMax),
            vMin: round1(parkingBay.vMin),
            vMax: round1(parkingBay.vMax),
          },
          driveway: {
            uMin: round1(driveway.uMin),
            uMax: round1(driveway.uMax),
            vMin: round1(driveway.vMin),
            vMax: round1(driveway.vMax),
          },
          streetSide,
          streetId: street.id,
          streetName: street.name,
          axis: isUStreet ? 'v' : 'u',
          u: round1(cu),
          v: round1(cv),
          frontFacingBonus,
        });
      }
    };

    for (const q of CITY_QUARTERS) {
      if (q.kind === 'park' || q.id === 'q_3_1' || q.id === 'q_3_4') continue;
      for (const s of U_STREETS) {
        const edgePos = s.coord + s.asphaltWidth / 2 + s.sidewalkWidth;
        const edgeNeg = s.coord - s.asphaltWidth / 2 - s.sidewalkWidth;
        if (Math.abs(q.uMin - edgePos) <= 12) trySide(q, 'uMin', s);
        if (Math.abs(q.uMax - edgeNeg) <= 12) trySide(q, 'uMax', s);
      }
      for (const s of V_STREETS) {
        const edgePos = s.coord + s.asphaltWidth / 2 + s.sidewalkWidth;
        const edgeNeg = s.coord - s.asphaltWidth / 2 - s.sidewalkWidth;
        if (Math.abs(q.vMin - edgePos) <= 12) trySide(q, 'vMin', s);
        if (Math.abs(q.vMax - edgeNeg) <= 12) trySide(q, 'vMax', s);
      }
    }

    return out;
  };

  let qbCandidates = scanRoadsideQuickBoxCandidates(42, 22, 4, 4);
  if (qbCandidates.length < 8) {
    const relaxed = scanRoadsideQuickBoxCandidates(38, 20, 2.5, 2.5);
    for (const c of relaxed) {
      if (!qbCandidates.some((p) => Math.hypot(p.u - c.u, p.v - c.v) < 40)) {
        qbCandidates.push(c);
      }
    }
  }
  if (qbCandidates.length < 8) {
    const compact = scanRoadsideQuickBoxCandidates(34, 18, 1.5, 1.5);
    for (const c of compact) {
      if (!qbCandidates.some((p) => Math.hypot(p.u - c.u, p.v - c.v) < 36)) {
        qbCandidates.push(c);
      }
    }
  }

  // Greedy inner-city spatial selection of 8 QuickBox plots across built-up districts
  const CITY_CENTER_U = -120;
  const CITY_CENTER_V = -80;
  const chosenQbSpots: QuickBoxCandidate[] = [];
  if (qbCandidates.length > 0) {
    // Prefer front-facing plots first when picking the seed
    const preferredPool = qbCandidates.filter((c) => c.frontFacingBonus > 0);
    const seedPool = preferredPool.length >= 8 ? preferredPool : qbCandidates;
    // Start with the front-facing candidate closest to downtown (u = -120, v = -80)
    const first = [...seedPool].sort(
      (a, b) =>
        Math.hypot(a.u - CITY_CENTER_U, a.v - CITY_CENTER_V) -
        Math.hypot(b.u - CITY_CENTER_U, b.v - CITY_CENTER_V)
    )[0];
    chosenQbSpots.push(first);

    while (chosenQbSpots.length < 8) {
      let bestCand: QuickBoxCandidate | null = null;
      let bestScore = -Infinity;
      for (const cand of qbCandidates) {
        if (chosenQbSpots.some((c) => c.quarterId === cand.quarterId)) continue;
        let minDist = Infinity;
        for (const picked of chosenQbSpots) {
          const d = Math.hypot(cand.u - picked.u, cand.v - picked.v);
          if (d < minDist) minDist = d;
        }
        if (minDist < 360) continue;
        const distFromCenter = Math.hypot(cand.u - CITY_CENTER_U, cand.v - CITY_CENTER_V);
        const score = minDist + cand.frontFacingBonus * 90 - distFromCenter * 0.35;
        if (score > bestScore) {
          bestScore = score;
          bestCand = cand;
        }
      }
      if (!bestCand) {
        // Fallback: relax spacing/quarter uniqueness if fewer than 8 distinct quarters met minDist >= 360
        for (const cand of qbCandidates) {
          if (chosenQbSpots.includes(cand)) continue;
          let minDist = Infinity;
          for (const picked of chosenQbSpots) {
            const d = Math.hypot(cand.u - picked.u, cand.v - picked.v);
            if (d < minDist) minDist = d;
          }
          if (minDist < 120) continue;
          const distFromCenter = Math.hypot(cand.u - CITY_CENTER_U, cand.v - CITY_CENTER_V);
          const score = minDist + cand.frontFacingBonus * 90 - distFromCenter * 0.35;
          if (score > bestScore) {
            bestScore = score;
            bestCand = cand;
          }
        }
      }
      if (!bestCand) break;
      chosenQbSpots.push(bestCand);
    }
  }

  // Deterministic geographic ordering (NW -> SE) for stable slot IDs & zone indices 0..7
  chosenQbSpots.sort((a, b) => a.u - b.u || a.v - b.v);

  const parcelLockerSlots: ParcelLockerSlot[] = chosenQbSpots.map((spot, idx) => ({
    id: `locker_slot_${idx + 1}`,
    zoneIndex: idx,
    quarterId: spot.quarterId,
    uMin: spot.uMin,
    uMax: spot.uMax,
    vMin: spot.vMin,
    vMax: spot.vMax,
    lockerRect: spot.lockerRect,
    parkingBay: spot.parkingBay,
    driveway: spot.driveway,
    streetSide: spot.streetSide,
    streetId: spot.streetId,
    ...makeIsoCanvasPoint(spot.u, spot.v),
    axis: spot.axis,
    nearestStreetName: spot.streetName,
    occupied: false,
  }));

  // ---------------------------------------------------------------------------
  // 2H-bis. OBIEKTY EDUKACYJNE Z BOISKAMI:
  //         1) Szkoła Podstawowa + boisko do piłki nożnej w kwartale q_1_2 (obok parku q_2_2)
  //         2) Liceum Ogólnokształcące + boisko do koszykówki w kwartale q_4_6 (przy Rondzie Wschodnim r2)
  // ---------------------------------------------------------------------------
  const schoolGrounds: SchoolSportsGroundSpec[] = [];

  const placeSchoolWithCourt = (params: {
    quarterId: string;
    buildingId: string;
    typ: 'szkola_podstawowa' | 'liceum';
    pietra: number;
    height: number;
    schoolSizes: ReadonlyArray<readonly [number, number]>;
    courtKind: 'football' | 'basketball';
    courtSizes: ReadonlyArray<readonly [number, number]>;
    preferredSides: Array<'uMax' | 'vMin'>;
    preferNearUMin?: boolean;
  }) => {
    const q = CITY_QUARTERS.find((cq) => cq.id === params.quarterId);
    if (!q) return;

    const isBoxFreeForSchool = (
      box: { uMin: number; uMax: number; vMin: number; vMax: number },
      visHeight: number,
      bldgPad: number
    ): boolean => {
      if (box.uMin < q.uMin + 4 || box.uMax > q.uMax - 4 || box.vMin < q.vMin + 4 || box.vMax > q.vMax - 4) {
        return false;
      }
      if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, visHeight)) return false;
      if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
      if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14)) return false;
      if (rectOverlapsBaseYard(box.uMin, box.uMax, box.vMin, box.vMax, 10)) return false;
      if (raw.some((b) => rectsOverlap(b, box, bldgPad))) return false;
      if (overlapsAnyParking(box, 5)) return false;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 6))) return false;
      if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, 6))) return false;
      return true;
    };

    const matchActiveEdgeStreetId = (side: 'uMax' | 'vMin', alongCenter: number): string | undefined => {
      const list = side === 'uMax' ? U_STREETS : V_STREETS;
      const edgeCoord = side === 'uMax' ? q.uMax : q.vMin;
      for (const s of list) {
        const half = s.asphaltWidth / 2 + s.sidewalkWidth;
        const expected = side === 'vMin' ? s.coord + half : s.coord - half;
        if (Math.abs(expected - edgeCoord) <= 8 && streetCoversValue(s, alongCenter, -4)) {
          return s.id;
        }
      }
      return undefined;
    };

    type CandidatePair = {
      score: number;
      schoolBox: { uMin: number; uMax: number; vMin: number; vMax: number };
      courtBox: { uMin: number; uMax: number; vMin: number; vMax: number };
      courtAxis: 'u' | 'v';
      openSide: 'uMin' | 'uMax' | 'vMin' | 'vMax';
      walkway: { uMin: number; uMax: number; vMin: number; vMax: number };
      streetSide: 'uMax' | 'vMin';
      forcedStreetId?: string;
    };

    let best: CandidatePair | null = null;
    const walkwayGap = 11;
    const step = 12;

    for (const [schoolLong, schoolShort] of params.schoolSizes) {
      for (const schoolAlongU of [true, false]) {
        const sW = schoolAlongU ? schoolLong : schoolShort;
        const sH = schoolAlongU ? schoolShort : schoolLong;

        for (let su0 = q.uMin + 6; su0 + sW <= q.uMax - 6; su0 += step) {
          for (let sv0 = q.vMin + 6; sv0 + sH <= q.vMax - 6; sv0 += step) {
            const schoolBox = {
              uMin: round1(su0),
              uMax: round1(su0 + sW),
              vMin: round1(sv0),
              vMax: round1(sv0 + sH),
            };
            if (!isBoxFreeForSchool(schoolBox, params.height + 10, 6)) continue;

            const distUMax = q.uMax - schoolBox.uMax;
            const distVMin = schoolBox.vMin - q.vMin;
            const prefSide = params.preferredSides[0];
            const streetSide: 'uMax' | 'vMin' =
              params.preferredSides.length === 1
                ? prefSide
                : distUMax <= distVMin + 12
                  ? 'uMax'
                  : 'vMin';

            const alongCenter =
              streetSide === 'uMax'
                ? (schoolBox.vMin + schoolBox.vMax) * 0.5
                : (schoolBox.uMin + schoolBox.uMax) * 0.5;
            const forcedStreetId = matchActiveEdgeStreetId(streetSide, alongCenter);
            const distToFrontEdge = streetSide === 'uMax' ? distUMax : distVMin;
            const sMidU = (schoolBox.uMin + schoolBox.uMax) * 0.5;
            const sMidV = (schoolBox.vMin + schoolBox.vMax) * 0.5;
            const schoolArea = sW * sH;

            // Find the largest valid sports court that fits adjacent to this school building
            let foundCourtForThisSchool = false;
            for (const [courtLong, courtShort] of params.courtSizes) {
              if (foundCourtForThisSchool) break;
              for (const courtAlongU of [true, false]) {
                const cW = courtAlongU ? courtLong : courtShort;
                const cH = courtAlongU ? courtShort : courtLong;
                const courtAxis: 'u' | 'v' = courtAlongU ? 'u' : 'v';

                const adjacentCourts: Array<{
                  box: { uMin: number; uMax: number; vMin: number; vMax: number };
                  openSide: 'uMin' | 'uMax' | 'vMin' | 'vMax';
                  walkway: { uMin: number; uMax: number; vMin: number; vMax: number };
                }> = [
                  // Court on +v side of school (centered or edge-aligned along U)
                  ...[sMidU - cW * 0.5, schoolBox.uMin, schoolBox.uMax - cW].map((cu0) => {
                    const box = {
                      uMin: round1(cu0),
                      uMax: round1(cu0 + cW),
                      vMin: round1(schoolBox.vMax + walkwayGap),
                      vMax: round1(schoolBox.vMax + walkwayGap + cH),
                    };
                    const ovU0 = Math.max(schoolBox.uMin + 4, box.uMin + 4);
                    const ovU1 = Math.min(schoolBox.uMax - 4, box.uMax - 4);
                    return {
                      box,
                      openSide: 'vMin' as const,
                      walkway: {
                        uMin: round1(ovU1 > ovU0 + 10 ? ovU0 : sMidU - 9),
                        uMax: round1(ovU1 > ovU0 + 10 ? ovU1 : sMidU + 9),
                        vMin: round1(schoolBox.vMax),
                        vMax: round1(schoolBox.vMax + walkwayGap),
                      },
                    };
                  }),
                  // Court on -v side of school
                  ...[sMidU - cW * 0.5, schoolBox.uMin, schoolBox.uMax - cW].map((cu0) => {
                    const box = {
                      uMin: round1(cu0),
                      uMax: round1(cu0 + cW),
                      vMin: round1(schoolBox.vMin - walkwayGap - cH),
                      vMax: round1(schoolBox.vMin - walkwayGap),
                    };
                    const ovU0 = Math.max(schoolBox.uMin + 4, box.uMin + 4);
                    const ovU1 = Math.min(schoolBox.uMax - 4, box.uMax - 4);
                    return {
                      box,
                      openSide: 'vMax' as const,
                      walkway: {
                        uMin: round1(ovU1 > ovU0 + 10 ? ovU0 : sMidU - 9),
                        uMax: round1(ovU1 > ovU0 + 10 ? ovU1 : sMidU + 9),
                        vMin: round1(schoolBox.vMin - walkwayGap),
                        vMax: round1(schoolBox.vMin),
                      },
                    };
                  }),
                  // Court on +u side of school
                  ...[sMidV - cH * 0.5, schoolBox.vMin, schoolBox.vMax - cH].map((cv0) => {
                    const box = {
                      uMin: round1(schoolBox.uMax + walkwayGap),
                      uMax: round1(schoolBox.uMax + walkwayGap + cW),
                      vMin: round1(cv0),
                      vMax: round1(cv0 + cH),
                    };
                    const ovV0 = Math.max(schoolBox.vMin + 4, box.vMin + 4);
                    const ovV1 = Math.min(schoolBox.vMax - 4, box.vMax - 4);
                    return {
                      box,
                      openSide: 'uMin' as const,
                      walkway: {
                        uMin: round1(schoolBox.uMax),
                        uMax: round1(schoolBox.uMax + walkwayGap),
                        vMin: round1(ovV1 > ovV0 + 10 ? ovV0 : sMidV - 9),
                        vMax: round1(ovV1 > ovV0 + 10 ? ovV1 : sMidV + 9),
                      },
                    };
                  }),
                  // Court on -u side of school
                  ...[sMidV - cH * 0.5, schoolBox.vMin, schoolBox.vMax - cH].map((cv0) => {
                    const box = {
                      uMin: round1(schoolBox.uMin - walkwayGap - cW),
                      uMax: round1(schoolBox.uMin - walkwayGap),
                      vMin: round1(cv0),
                      vMax: round1(cv0 + cH),
                    };
                    const ovV0 = Math.max(schoolBox.vMin + 4, box.vMin + 4);
                    const ovV1 = Math.min(schoolBox.vMax - 4, box.vMax - 4);
                    return {
                      box,
                      openSide: 'uMax' as const,
                      walkway: {
                        uMin: round1(schoolBox.uMin - walkwayGap),
                        uMax: round1(schoolBox.uMin),
                        vMin: round1(ovV1 > ovV0 + 10 ? ovV0 : sMidV - 9),
                        vMax: round1(ovV1 > ovV0 + 10 ? ovV1 : sMidV + 9),
                      },
                    };
                  }),
                ];

                for (const ac of adjacentCourts) {
                  if (!isBoxFreeForSchool(ac.box, 22, 5)) continue;
                  // Keep the court from directly blocking the school's own street entrance side
                  if (streetSide === 'vMin' && ac.openSide === 'vMax') continue;
                  if (streetSide === 'uMax' && ac.openSide === 'uMin') continue;

                  foundCourtForThisSchool = true;
                  const longFacesStreet =
                    (streetSide === 'vMin' && schoolAlongU) ||
                    (streetSide === 'uMax' && !schoolAlongU);
                  const courtArea = cW * cH;
                  // Strongly reward filling the available free space of the quarter + street access
                  let score = (schoolArea * 1.15 + courtArea) * 0.08 - distToFrontEdge * 2.2;
                  if (forcedStreetId) score += 95;
                  if (longFacesStreet) score += 40;
                  if (params.preferNearUMin) {
                    score -= (schoolBox.uMin - q.uMin) * 0.35;
                  }
                  if (!best || score > best.score) {
                    best = {
                      score,
                      schoolBox,
                      courtBox: ac.box,
                      courtAxis,
                      openSide: ac.openSide,
                      walkway: ac.walkway,
                      streetSide,
                      forcedStreetId,
                    };
                  }
                }
              }
            }
          }
        }
      }
      // Once we found a large campus pairing at this school size tier, stop dropping to smaller sizes
      if (best) break;
    }

    const winner = best as CandidatePair | null;
    if (!winner) return;
    const placedSchool = tryPush({
      id: params.buildingId,
      typ: params.typ,
      pietra: params.pietra,
      mieszkania: 0,
      uMin: winner.schoolBox.uMin,
      uMax: winner.schoolBox.uMax,
      vMin: winner.schoolBox.vMin,
      vMax: winner.schoolBox.vMax,
      heightOverride: params.height,
      colorVariant: 0,
      dostepnyDlaDostaw: true,
      forcedStreetId: winner.forcedStreetId,
      streetSide: winner.streetSide,
    });
    if (!placedSchool) return;

    schoolGrounds.push({
      id: `sg_${params.buildingId}`,
      kind: params.courtKind,
      uMin: winner.courtBox.uMin,
      uMax: winner.courtBox.uMax,
      vMin: winner.courtBox.vMin,
      vMax: winner.courtBox.vMax,
      axis: winner.courtAxis,
      openSide: winner.openSide,
      walkway: winner.walkway,
    });
  };

  // 1) Duża Szkoła Podstawowa + duże boisko do piłki nożnej w q_1_2 (obok parku q_2_2)
  placeSchoolWithCourt({
    quarterId: 'q_1_2',
    buildingId: 'b_szkola_podstawowa',
    typ: 'szkola_podstawowa',
    pietra: 1,
    height: 40,
    schoolSizes: [
      [134, 68],
      [122, 64],
      [112, 60],
      [102, 56],
      [92, 52],
      [82, 48],
      [68, 44],
    ],
    courtKind: 'football',
    courtSizes: [
      [114, 68],
      [104, 62],
      [96, 58],
      [88, 54],
      [80, 50],
      [72, 46],
    ],
    preferredSides: ['uMax', 'vMin'],
  });

  // 2) Duże 2-piętrowe Liceum Ogólnokształcące + duże boisko do koszykówki w q_4_6 (przy Rondzie Wschodnim r2)
  placeSchoolWithCourt({
    quarterId: 'q_4_6',
    buildingId: 'b_liceum',
    typ: 'liceum',
    pietra: 2,
    height: 64,
    schoolSizes: [
      [142, 74],
      [130, 70],
      [120, 66],
      [110, 62],
      [98, 58],
      [86, 52],
      [72, 46],
    ],
    courtKind: 'basketball',
    courtSizes: [
      [88, 54],
      [80, 50],
      [74, 46],
      [66, 42],
      [58, 36],
    ],
    preferredSides: ['vMin'],
    preferNearUMin: true,
  });

  // ---------------------------------------------------------------------------
  // 2H-ter. KOMPLEKSY UPIĘKSZAJĄCE:
  //         1) Duża Kawiarnia / Pizzeria (typ: 'kawiarnia', dostepnyDlaDostaw: true) z rozległym
  //            drewnianym ogródkiem pod parasolami w kwartale q_0_5 (frontem do ul. Kwiatowej u_1)
  //         2) Duży Park Osiedlowy z dwustrefowym placem zabaw na dziedzińcu kwartału q_5_6
  //            (jeden segment w prawo od Liceum q_4_6)
  // ---------------------------------------------------------------------------
  const playgroundSquares: PlaygroundSquareSpec[] = [];
  const cafeTerraces: CafeTerraceSpec[] = [];

  // 1) Duża Kawiarnia / Pizzeria na w pełni odsłoniętej pozycji wzdłuż ul. Kwiatowej (uMax) w q_0_5
  //    + rozległy dwustrefowy ogródek gastronomiczny wypełniający wolny dziedziniec q_0_5
  const cafeQuarter = CITY_QUARTERS.find((cq) => cq.id === 'q_0_5');
  if (cafeQuarter) {
    const isCafeSpaceFree = (
      box: { uMin: number; uMax: number; vMin: number; vMax: number },
      visH: number,
      bldgPad: number
    ): boolean => {
      if (
        box.uMin < cafeQuarter.uMin + 6 ||
        box.uMax > cafeQuarter.uMax - 6 ||
        box.vMin < cafeQuarter.vMin + 6 ||
        box.vMax > cafeQuarter.vMax - 6
      ) {
        return false;
      }
      if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, visH)) return false;
      if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
      if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14)) return false;
      if (rectOverlapsBaseYard(box.uMin, box.uMax, box.vMin, box.vMax, 10)) return false;
      if (raw.some((b) => rectsOverlap(b, box, bldgPad))) return false;
      if (overlapsAnyParking(box, 5)) return false;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 8))) return false;
      if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, 8))) return false;
      return true;
    };

    const matchKwiatowaStreet = (alongCenter: number): string | undefined => {
      for (const s of U_STREETS) {
        const half = s.asphaltWidth / 2 + s.sidewalkWidth;
        const expected = s.coord - half;
        if (Math.abs(expected - cafeQuarter.uMax) <= 8 && streetCoversValue(s, alongCenter, -4)) {
          return s.id;
        }
      }
      return undefined;
    };

    // Place the Cafe building in the unobstructed right frontage along ul. Kwiatowa (u ~ -1196..-1112, v ~ 545..655)
    // completely clear of the tall corner block at u = -1170..-1110, v = 410..456
    type CafePlacement = {
      score: number;
      box: { uMin: number; uMax: number; vMin: number; vMax: number };
      forcedStreetId?: string;
    };
    let bestCafeBldg: CafePlacement | null = null;
    const cafeSizes: ReadonlyArray<readonly [number, number]> = [
      [84, 58],
      [78, 54],
      [72, 50],
      [64, 46],
    ];

    for (const [cLong, cShort] of cafeSizes) {
      if (bestCafeBldg) break;
      const cw = cShort; // depth perpendicular to ul. Kwiatowa
      const ch = cLong;  // wide storefront along ul. Kwiatowa (V axis)
      const targetUMax = Math.min(cafeQuarter.uMax - 8, -1112);
      const uStart = Math.max(cafeQuarter.uMin + 60, targetUMax - cw - 16);

      for (let u0 = targetUMax - cw; u0 >= uStart; u0 -= 6) {
        for (let v0 = 544; v0 + ch <= Math.min(cafeQuarter.vMax - 8, 675); v0 += 6) {
          const box = { uMin: round1(u0), uMax: round1(u0 + cw), vMin: round1(v0), vMax: round1(v0 + ch) };
          if (!isCafeSpaceFree(box, 34, 8)) continue;
          const forcedStreetId = matchKwiatowaStreet((box.vMin + box.vMax) * 0.5);
          const distToKwiatowa = cafeQuarter.uMax - box.uMax;
          const vMid = (box.vMin + box.vMax) * 0.5;
          const score =
            (forcedStreetId ? 120 : 0) - distToKwiatowa * 3.0 - Math.abs(vMid - 598) * 0.4;
          if (!bestCafeBldg || score > bestCafeBldg.score) {
            bestCafeBldg = { score, box, forcedStreetId };
          }
        }
      }
    }

    const winnerBldg = bestCafeBldg as CafePlacement | null;
    if (winnerBldg) {
      const placedCafe = tryPush({
        id: 'b_kawiarnia',
        typ: 'kawiarnia',
        pietra: 1,
        mieszkania: 0,
        uMin: winnerBldg.box.uMin,
        uMax: winnerBldg.box.uMax,
        vMin: winnerBldg.box.vMin,
        vMax: winnerBldg.box.vMax,
        heightOverride: 29,
        colorVariant: 0,
        dostepnyDlaDostaw: true,
        forcedStreetId: winnerBldg.forcedStreetId,
        streetSide: 'uMax',
      });

      if (placedCafe) {
        // Now expand the primary & secondary wooden patio decks across the open courtyard of q_0_5
        // (u ~ -1332 .. uMax - 6, v ~ 468 .. vMax - 8) with >= 8u clearance from blocks, kiosk & QuickBox
        const isTerraceFree = (
          box: { uMin: number; uMax: number; vMin: number; vMax: number },
          selfPad = 4
        ): boolean => {
          if (
            box.uMin < Math.max(cafeQuarter.uMin + 10, -1338) ||
            box.uMax > cafeQuarter.uMax - 6 ||
            box.vMin < Math.max(cafeQuarter.vMin + 10, 466) ||
            box.vMax > cafeQuarter.vMax - 8
          ) {
            return false;
          }
          if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, 20)) return false;
          if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
          if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14)) return false;
          if (
            raw.some((b) =>
              rectsOverlap(b, box, b.id === 'b_kawiarnia' ? selfPad : 8)
            )
          ) {
            return false;
          }
          if (overlapsAnyParking(box, 5)) return false;
          if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 8))) return false;
          if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, 8))) return false;
          return true;
        };

        // 1. Large primary wooden deck in the main open courtyard beside the cafe (-u side)
        let mainDeck: { uMin: number; uMax: number; vMin: number; vMax: number } | null = null;
        for (const [dw, dh] of [
          [138, 128],
          [128, 118],
          [118, 108],
          [108, 98],
          [98, 88],
          [88, 78],
          [78, 68],
          [68, 58],
        ] as const) {
          if (mainDeck) break;
          for (let u0 = Math.max(cafeQuarter.uMin + 14, -1332); u0 + dw <= winnerBldg.box.uMin - 4; u0 += 8) {
            for (let v0 = 472; v0 + dh <= cafeQuarter.vMax - 12; v0 += 8) {
              const cand = { uMin: round1(u0), uMax: round1(u0 + dw), vMin: round1(v0), vMax: round1(v0 + dh) };
              if (!isTerraceFree(cand, 4)) continue;
              mainDeck = cand;
              break;
            }
            if (mainDeck) break;
          }
        }

        // 2. Secondary sunny wooden deck along the cafe's unobstructed vMin side (facing toward ul. Kwiatowa & courtyard)
        let secondaryDeck: { uMin: number; uMax: number; vMin: number; vMax: number } | undefined = undefined;
        for (const [sw, sh] of [
          [76, 56],
          [68, 50],
          [60, 44],
          [52, 38],
          [44, 34],
        ] as const) {
          if (secondaryDeck) break;
          for (let u0 = winnerBldg.box.uMax - sw; u0 >= winnerBldg.box.uMin - 16; u0 -= 6) {
            for (let v0 = winnerBldg.box.vMin - 5 - sh; v0 >= 468; v0 -= 6) {
              const cand = { uMin: round1(u0), uMax: round1(u0 + sw), vMin: round1(v0), vMax: round1(v0 + sh) };
              if (!isTerraceFree(cand, 4)) continue;
              if (mainDeck && rectsOverlap(mainDeck, cand, 5)) continue;
              secondaryDeck = cand;
              break;
            }
            if (secondaryDeck) break;
          }
        }

        if (!mainDeck && secondaryDeck) {
          mainDeck = secondaryDeck;
          secondaryDeck = undefined;
        }

        if (mainDeck) {
          // Wide stone entrance walkway linking the terrace directly to ul. Kwiatowa (uMax)
          const walkV0 = round1(Math.max(474, (secondaryDeck ? secondaryDeck.vMin : winnerBldg.box.vMin - 16) + 4));
          const walkV1 = round1(Math.min(winnerBldg.box.vMin - 4, walkV0 + 22));
          const streetWalkway =
            walkV1 - walkV0 >= 10
              ? {
                  uMin: round1(mainDeck.uMax),
                  uMax: round1(cafeQuarter.uMax),
                  vMin: walkV0,
                  vMax: walkV1,
                }
              : undefined;

          // Green lawn & flowerbed planter strips framing the patio perimeter
          const rawPlanters: Array<{ uMin: number; uMax: number; vMin: number; vMax: number }> = [
            { uMin: round1(mainDeck.uMin - 13), uMax: round1(mainDeck.uMin - 6), vMin: mainDeck.vMin, vMax: mainDeck.vMax },
            { uMin: mainDeck.uMin, uMax: mainDeck.uMax, vMin: round1(mainDeck.vMin - 13), vMax: round1(mainDeck.vMin - 6) },
            { uMin: mainDeck.uMin, uMax: mainDeck.uMax, vMin: round1(mainDeck.vMax + 6), vMax: round1(mainDeck.vMax + 13) },
            ...(secondaryDeck
              ? [
                  {
                    uMin: secondaryDeck.uMin,
                    uMax: secondaryDeck.uMax,
                    vMin: round1(secondaryDeck.vMin - 12),
                    vMax: round1(secondaryDeck.vMin - 6),
                  },
                ]
              : []),
          ];
          const validPlanters = rawPlanters.filter((pl) => isTerraceFree(pl, 3));

          cafeTerraces.push({
            id: 'ct_kawiarnia',
            uMin: mainDeck.uMin,
            uMax: mainDeck.uMax,
            vMin: mainDeck.vMin,
            vMax: mainDeck.vMax,
            secondaryDeck,
            streetWalkway,
            planters: validPlanters,
          });
        }
      }
    }
  }

  // 2) Duży Park Osiedlowy z dwustrefowym placem zabaw na całym dziedzińcu kwartału q_5_6
  const parkPlaygroundQuarter = CITY_QUARTERS.find((cq) => cq.id === 'q_5_6');
  if (parkPlaygroundQuarter) {
    const pq = parkPlaygroundQuarter;
    let bestPg: PlaygroundSquareSpec | null = null;
    let bestPgArea = -1;

    const parkSizes: ReadonlyArray<readonly [number, number]> = [
      [216, 204],
      [200, 184],
      [184, 168],
      [168, 152],
      [154, 138],
      [140, 124],
      [126, 110],
      [112, 96],
      [96, 82],
      [80, 68],
    ];

    for (const [pLong, pShort] of parkSizes) {
      if (bestPg) break;
      for (const alongU of [true, false]) {
        const pgW = alongU ? pLong : pShort;
        const pgH = alongU ? pShort : pLong;

        for (let u0 = pq.uMin + 6; u0 + pgW <= pq.uMax - 6; u0 += 8) {
          for (let v0 = pq.vMin + 6; v0 + pgH <= pq.vMax - 6; v0 += 8) {
            const box = { uMin: round1(u0), uMax: round1(u0 + pgW), vMin: round1(v0), vMax: round1(v0 + pgH) };
            if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, 28)) continue;
            if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) continue;
            if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14)) continue;
            if (rectOverlapsBaseYard(box.uMin, box.uMax, box.vMin, box.vMax, 10)) continue;
            if (raw.some((b) => rectsOverlap(b, box, 6))) continue;
            if (schoolGrounds.some((sg) => rectsOverlap(sg, box, 6) || rectsOverlap(sg.walkway, box, 4))) continue;
            if (overlapsAnyParking(box, 6)) continue;
            if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 6))) continue;
            if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, 6))) continue;

            const area = pgW * pgH;
            if (area > bestPgArea) {
              bestPgArea = area;
              const padU = Math.min(28, Math.max(14, pgW * 0.22));
              const padV = Math.min(26, Math.max(14, pgH * 0.22));
              bestPg = {
                id: 'pg_q_5_6',
                uMin: box.uMin,
                uMax: box.uMax,
                vMin: box.vMin,
                vMax: box.vMax,
                epdmUMin: round1(box.uMin + padU),
                epdmUMax: round1(box.uMax - padU),
                epdmVMin: round1(box.vMin + padV),
                epdmVMax: round1(box.vMax - padV),
                pathAxis: pgW >= pgH ? 'u' : 'v',
              };
            }
          }
        }
      }
    }

    if (bestPg) {
      playgroundSquares.push(bestPg);
    }
  }

  // ---------------------------------------------------------------------------
  // 2H-quater. DRUGA PARTIA ZABUDOWY MIEJSKIEJ I ZIELENI W KWARTAŁACH BLOKOWYCH:
  //   1) Pasaże 3–4 pawilonów usługowych + szerokie zielono-brukowe aleje w q_2_3, q_3_6, q_3_5
  //      (wyłącznie q.kind === 'blocks', nigdy wewnątrz kwartałów marketowych)
  //   2) Duża Przychodnia Zdrowia (typ: 'przychodnia', h=38) + skwer z siłownią plenerową
  //      w q_4_3 (z zapasowym q_4_4 / q_5_5)
  //   3) Automatyczne wypełnienie WSZYSTKICH pozostałych dużych (>= 64×64 -> skwer osiedlowy)
  //      i średnich (30×30..63×63 -> miejska wyspa zieleni + wiata przystankowa przy alejach)
  //      pustych placów w kwartałach q.kind === 'blocks'
  // ---------------------------------------------------------------------------
  const urbanPlazas: UrbanPlazaSpec[] = [];
  let urbanPlazaSeq = 0;

  const isUrbanPlazaSpaceFree = (
    q: CityQuarter,
    box: { uMin: number; uMax: number; vMin: number; vMax: number },
    visHeight: number,
    clearance = 7
  ): boolean => {
    if (
      box.uMin < q.uMin + 6 ||
      box.uMax > q.uMax - 6 ||
      box.vMin < q.vMin + 6 ||
      box.vMax > q.vMax - 6
    ) {
      return false;
    }
    if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, visHeight)) return false;
    if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
    if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14)) return false;
    if (rectOverlapsBaseYard(box.uMin, box.uMax, box.vMin, box.vMax, 10)) return false;
    for (const ar of RESIDENTIAL_ACCESS_ROADS) {
      const hw = ar.asphaltWidth * 0.5 + ar.sidewalkWidth + clearance;
      const arBox =
        ar.axis === 'u'
          ? { uMin: ar.coord - hw, uMax: ar.coord + hw, vMin: ar.startCoord, vMax: ar.endCoord }
          : { uMin: ar.startCoord, uMax: ar.endCoord, vMin: ar.coord - hw, vMax: ar.coord + hw };
      if (rectsOverlap(arBox, box, 0)) return false;
    }
    if (raw.some((b) => rectsOverlap(b, box, clearance))) return false;
    if (overlapsAnyParking(box, clearance)) return false;
    if (
      serviceFacilities.some(
        (sf) => rectsOverlap(sf.yard, box, clearance) || rectsOverlap(sf.driveway, box, clearance)
      )
    ) {
      return false;
    }
    if (
      parcelLockerSlots.some(
        (s) => rectsOverlap(s, box, clearance) || rectsOverlap(s.driveway, box, clearance)
      )
    ) {
      return false;
    }
    if (
      schoolGrounds.some(
        (sg) => rectsOverlap(sg, box, clearance) || rectsOverlap(sg.walkway, box, 4)
      )
    ) {
      return false;
    }
    if (playgroundSquares.some((pg) => rectsOverlap(pg, box, clearance))) return false;
    if (
      cafeTerraces.some(
        (ct) =>
          rectsOverlap(ct, box, clearance) ||
          (ct.secondaryDeck ? rectsOverlap(ct.secondaryDeck, box, clearance) : false) ||
          (ct.streetWalkway ? rectsOverlap(ct.streetWalkway, box, 4) : false) ||
          ct.planters.some((pl) => rectsOverlap(pl, box, 4))
      )
    ) {
      return false;
    }
    if (urbanPlazas.some((up) => rectsOverlap(up, box, 6))) return false;
    return true;
  };

  const findLargestFreeRectInQuarter = (
    q: CityQuarter,
    minShort: number,
    minLong: number,
    visHeight: number,
    clearance = 7
  ): { uMin: number; uMax: number; vMin: number; vMax: number } | null => {
    const cell = 6;
    const uStart = q.uMin + 6;
    const uEnd = q.uMax - 6;
    const vStart = q.vMin + 6;
    const vEnd = q.vMax - 6;
    const cols = Math.floor((uEnd - uStart) / cell);
    const rows = Math.floor((vEnd - vStart) / cell);
    if (cols < 4 || rows < 4) return null;

    const heights = new Int32Array(cols);
    let bestScore = -1;
    let bestBox: { uMin: number; uMax: number; vMin: number; vMax: number } | null = null;

    for (let r = 0; r < rows; r++) {
      const v0 = vStart + r * cell;
      const v1 = v0 + cell;
      for (let c = 0; c < cols; c++) {
        const u0 = uStart + c * cell;
        const u1 = u0 + cell;
        const cellBox = { uMin: u0, uMax: u1, vMin: v0, vMax: v1 };
        heights[c] = isUrbanPlazaSpaceFree(q, cellBox, visHeight, clearance) ? heights[c] + 1 : 0;
      }

      // Classic O(cols) histogram scan for maximal free rectangles ending at row r
      const stack: number[] = [];
      for (let c = 0; c <= cols; c++) {
        const curH = c < cols ? heights[c] : 0;
        while (stack.length > 0 && heights[stack[stack.length - 1]] > curH) {
          const topIdx = stack.pop()!;
          const hCells = heights[topIdx];
          const leftCol = stack.length > 0 ? stack[stack.length - 1] + 1 : 0;
          const wCells = c - leftCol;
          const rw = wCells * cell;
          const rh = hCells * cell;
          const shortSide = Math.min(rw, rh);
          const longSide = Math.max(rw, rh);
          if (shortSide < minShort || longSide < minLong) continue;

          const aspect = longSide / Math.max(1, shortSide);
          const score = rw * rh * (aspect <= 2.8 ? 1.0 : 0.72);
          if (score > bestScore) {
            const candBox = {
              uMin: round1(uStart + leftCol * cell),
              uMax: round1(uStart + c * cell),
              vMin: round1(vStart + (r - hCells + 1) * cell),
              vMax: round1(vStart + (r + 1) * cell),
            };
            if (isUrbanPlazaSpaceFree(q, candBox, visHeight, clearance)) {
              bestScore = score;
              bestBox = candBox;
            }
          }
        }
        stack.push(c);
      }
    }

    return bestBox;
  };

  // 1) Pasaże 3–4 pawilonów usługowych + szerokie zielono-brukowe aleje (q_2_3, q_3_6, q_3_5)
  for (const promQuarterId of ['q_2_3', 'q_3_6', 'q_3_5']) {
    const q = CITY_QUARTERS.find((cq) => cq.id === promQuarterId && cq.kind === 'blocks');
    if (!q) continue;

    const freeRect = findLargestFreeRectInQuarter(q, 44, 56, 28, 7);
    if (!freeRect) continue;

    const fw = freeRect.uMax - freeRect.uMin;
    const fh = freeRect.vMax - freeRect.vMin;
    const alongU = fw >= fh;
    const longSpan = alongU ? fw : fh;
    const perpSpan = alongU ? fh : fw;

    let pavCount = longSpan >= 112 ? 4 : longSpan >= 74 ? 3 : 2;
    const pavGap = longSpan >= 122 ? 8 : 6;
    let pavLen = Math.min(24, Math.floor((longSpan - pavGap * (pavCount - 1)) / pavCount));
    while (pavCount > 2 && pavLen < 18) {
      pavCount--;
      pavLen = Math.min(24, Math.floor((longSpan - pavGap * (pavCount - 1)) / pavCount));
    }
    const pavDepth = Math.min(20, Math.max(18, Math.floor(perpSpan * 0.3)));
    const totalRowSpan = pavCount * pavLen + (pavCount - 1) * pavGap;
    const rowStartOffset = Math.max(0, (longSpan - totalRowSpan) * 0.5);

    let placedPavilions = 0;
    for (let i = 0; i < pavCount; i++) {
      const startAlong = rowStartOffset + i * (pavLen + pavGap);
      const box = alongU
        ? {
            uMin: round1(freeRect.uMin + startAlong),
            uMax: round1(freeRect.uMin + startAlong + pavLen),
            vMin: round1(freeRect.vMax - pavDepth),
            vMax: freeRect.vMax,
          }
        : {
            uMin: freeRect.uMin,
            uMax: round1(freeRect.uMin + pavDepth),
            vMin: round1(freeRect.vMin + startAlong),
            vMax: round1(freeRect.vMin + startAlong + pavLen),
          };
      const placed = tryPush({
        id: `b_pasaz_${q.id}_${i + 1}`,
        typ: 'kiosk',
        pietra: 1,
        mieszkania: 0,
        uMin: box.uMin,
        uMax: box.uMax,
        vMin: box.vMin,
        vMax: box.vMax,
        heightOverride: 22,
        colorVariant: i % 4,
        dostepnyDlaDostaw: true,
        streetSide: alongU ? 'vMin' : 'uMax',
      });
      if (placed) placedPavilions++;
    }

    const promBox =
      placedPavilions > 0
        ? alongU
          ? {
              uMin: freeRect.uMin,
              uMax: freeRect.uMax,
              vMin: freeRect.vMin,
              vMax: round1(freeRect.vMax - pavDepth - 5),
            }
          : {
              uMin: round1(freeRect.uMin + pavDepth + 5),
              uMax: freeRect.uMax,
              vMin: freeRect.vMin,
              vMax: freeRect.vMax,
            }
        : freeRect;

    if (promBox.uMax - promBox.uMin >= 20 && promBox.vMax - promBox.vMin >= 20) {
      urbanPlazas.push({
        id: `up_prom_${q.id}`,
        quarterId: q.id,
        kind: 'promenade',
        uMin: promBox.uMin,
        uMax: promBox.uMax,
        vMin: promBox.vMin,
        vMax: promBox.vMax,
        walkwayAxis: alongU ? 'u' : 'v',
      });
    }
  }

  // 2) Duża Przychodnia Zdrowia (typ: 'przychodnia', 72–88 × 46–56, h=38) + skwer z siłownią plenerową
  let clinicPlaced = false;
  for (const clinicQuarterId of ['q_4_3', 'q_4_4', 'q_5_5']) {
    if (clinicPlaced) break;
    const q = CITY_QUARTERS.find((cq) => cq.id === clinicQuarterId && cq.kind === 'blocks');
    if (!q) continue;

    const freeRect = findLargestFreeRectInQuarter(q, 52, 102, 46, 7);
    if (!freeRect) continue;

    const fw = freeRect.uMax - freeRect.uMin;
    const fh = freeRect.vMax - freeRect.vMin;

    type ClinicSplit = {
      score: number;
      clinicBox: { uMin: number; uMax: number; vMin: number; vMax: number };
      gymBox: { uMin: number; uMax: number; vMin: number; vMax: number };
      streetSide: 'uMax' | 'vMin';
    };
    const splits: ClinicSplit[] = [];
    const gap = 8;

    // Split A: Clinic at back (vMax, facing vMin camera front) + Gym square in front
    if (fw >= 72 && fh >= 94) {
      const cW = Math.min(88, Math.max(72, round1(fw * 0.62)));
      const cH = Math.min(56, Math.max(46, round1(fh * 0.42)));
      const cUMin = round1(freeRect.uMin + (fw - cW) * 0.5);
      const clinicBox = {
        uMin: cUMin,
        uMax: round1(cUMin + cW),
        vMin: round1(freeRect.vMax - cH),
        vMax: freeRect.vMax,
      };
      const gymBox = {
        uMin: freeRect.uMin,
        uMax: freeRect.uMax,
        vMin: freeRect.vMin,
        vMax: round1(clinicBox.vMin - gap),
      };
      const gw = gymBox.uMax - gymBox.uMin;
      const gh = gymBox.vMax - gymBox.vMin;
      if (gw >= 46 && gh >= 38) {
        splits.push({ score: cW * cH + gw * gh * 1.15, clinicBox, gymBox, streetSide: 'vMin' });
      }
    }

    // Split B: Clinic at left-back (uMin, facing uMax camera front) + Gym square to the right
    if (fw >= 94 && fh >= 72) {
      const cW = Math.min(56, Math.max(46, round1(fw * 0.42)));
      const cH = Math.min(88, Math.max(72, round1(fh * 0.62)));
      const cVMin = round1(freeRect.vMin + (fh - cH) * 0.5);
      const clinicBox = {
        uMin: freeRect.uMin,
        uMax: round1(freeRect.uMin + cW),
        vMin: cVMin,
        vMax: round1(cVMin + cH),
      };
      const gymBox = {
        uMin: round1(clinicBox.uMax + gap),
        uMax: freeRect.uMax,
        vMin: freeRect.vMin,
        vMax: freeRect.vMax,
      };
      const gw = gymBox.uMax - gymBox.uMin;
      const gh = gymBox.vMax - gymBox.vMin;
      if (gw >= 38 && gh >= 46) {
        splits.push({ score: cW * cH + gw * gh * 1.15, clinicBox, gymBox, streetSide: 'uMax' });
      }
    }

    // Split C: Side-by-side along U (for wide rectangular plazas)
    if (fw >= 122 && fh >= 48) {
      const cW = Math.min(84, Math.max(72, round1(fw * 0.46)));
      const cH = Math.min(54, Math.max(46, round1(fh)));
      const cVMin = round1(freeRect.vMax - cH);
      const clinicBox = {
        uMin: freeRect.uMin,
        uMax: round1(freeRect.uMin + cW),
        vMin: cVMin,
        vMax: freeRect.vMax,
      };
      const gymBox = {
        uMin: round1(clinicBox.uMax + gap),
        uMax: freeRect.uMax,
        vMin: freeRect.vMin,
        vMax: freeRect.vMax,
      };
      const gw = gymBox.uMax - gymBox.uMin;
      const gh = gymBox.vMax - gymBox.vMin;
      if (gw >= 42 && gh >= 42) {
        splits.push({ score: cW * cH + gw * gh, clinicBox, gymBox, streetSide: 'vMin' });
      }
    }

    // Split D: Side-by-side along V (for tall rectangular plazas)
    if (fh >= 122 && fw >= 48) {
      const cW = Math.min(54, Math.max(46, round1(fw)));
      const cH = Math.min(84, Math.max(72, round1(fh * 0.46)));
      const clinicBox = {
        uMin: freeRect.uMin,
        uMax: round1(freeRect.uMin + cW),
        vMin: round1(freeRect.vMax - cH),
        vMax: freeRect.vMax,
      };
      const gymBox = {
        uMin: freeRect.uMin,
        uMax: freeRect.uMax,
        vMin: freeRect.vMin,
        vMax: round1(clinicBox.vMin - gap),
      };
      const gw = gymBox.uMax - gymBox.uMin;
      const gh = gymBox.vMax - gymBox.vMin;
      if (gw >= 42 && gh >= 42) {
        splits.push({ score: cW * cH + gw * gh, clinicBox, gymBox, streetSide: 'uMax' });
      }
    }

    splits.sort((a, b) => b.score - a.score);
    const winner = splits[0];
    if (!winner) continue;

    const placedClinic = tryPush({
      id: 'b_przychodnia',
      typ: 'przychodnia',
      pietra: 1,
      mieszkania: 0,
      uMin: winner.clinicBox.uMin,
      uMax: winner.clinicBox.uMax,
      vMin: winner.clinicBox.vMin,
      vMax: winner.clinicBox.vMax,
      heightOverride: 38,
      colorVariant: 0,
      dostepnyDlaDostaw: true,
      streetSide: winner.streetSide,
    });
    if (!placedClinic) continue;

    const gw = winner.gymBox.uMax - winner.gymBox.uMin;
    const gh = winner.gymBox.vMax - winner.gymBox.vMin;
    const padInsetU = Math.min(18, Math.max(6, round1(gw * 0.2)));
    const padInsetV = Math.min(18, Math.max(6, round1(gh * 0.2)));
    const padBox = {
      uMin: round1(winner.gymBox.uMin + padInsetU),
      uMax: round1(winner.gymBox.uMax - padInsetU),
      vMin: round1(winner.gymBox.vMin + padInsetV),
      vMax: round1(winner.gymBox.vMax - padInsetV),
    };

    urbanPlazas.push({
      id: `up_clinic_gym_${q.id}`,
      quarterId: q.id,
      kind: 'clinic_gym',
      uMin: winner.gymBox.uMin,
      uMax: winner.gymBox.uMax,
      vMin: winner.gymBox.vMin,
      vMax: winner.gymBox.vMax,
      padBox:
        padBox.uMax - padBox.uMin >= 18 && padBox.vMax - padBox.vMin >= 18 ? padBox : undefined,
      walkwayAxis: 'both',
    });
    clinicPlaced = true;
  }

  // 3) Automatyczne wypełnienie WSZYSTKICH pozostałych dużych (>= 64×64) i średnich (30×30..63×63)
  //    pustych placów w kwartałach blokowych (q.kind === 'blocks'), z pominięciem Rynku (q_1_6) i Kawiarni (q_0_5)
  let blockSquareSeq = 0;
  let stationParkAssigned = false;
  for (const q of CITY_QUARTERS) {
    if (q.kind !== 'blocks' || q.id === 'q_1_6' || q.id === 'q_0_5') continue;

    for (let pass = 0; pass < 3; pass++) {
      const rect = findLargestFreeRectInQuarter(q, 30, 30, 32, 7);
      if (!rect) break;

      const rw = rect.uMax - rect.uMin;
      const rh = rect.vMax - rect.vMin;
      const isLarge = rw >= 64 && rh >= 64;

      if (isLarge) {
        const isStationPark = q.id === 'q_2_4' && !stationParkAssigned;
        if (isStationPark) {
          stationParkAssigned = true;
        }
        urbanPlazas.push({
          id: `up_sq_${q.id}_${++urbanPlazaSeq}`,
          quarterId: q.id,
          kind: 'block_square',
          uMin: rect.uMin,
          uMax: rect.uMax,
          vMin: rect.vMin,
          vMax: rect.vMax,
          walkwayAxis: 'both',
          hasPergola: isStationPark ? false : blockSquareSeq++ % 2 === 0,
          ...(isStationPark ? { isFencedPark: true, hasGazebo: true } : {}),
        });
      } else {
        urbanPlazas.push({
          id: `up_isl_${q.id}_${++urbanPlazaSeq}`,
          quarterId: q.id,
          kind: 'green_island',
          uMin: rect.uMin,
          uMax: rect.uMax,
          vMin: rect.vMin,
          vMax: rect.vMax,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2I. SZEREGI GARAŻY I POJEDYNCZE GARAŻE MIĘDZY POSESJAMI (typ: 'garaz', dostepnyDlaDostaw: false)
  //     Placed strictly in free roadside gaps between house yards (never inside houseYards)
  //     along all 4 edges ONLY where an active street or residential access road actually exists:
  //     - Standard 1x rows (17 x 24, height 20-22) and larger 1.5x standalone/double garages (25.5 x 29, height 25)
  //     - Varied front setbacks (6 or 9..12 units) with matching driveway lengths extending cleanly to the sidewalk
  //     - 8 deterministic visual palettes (0..7)
  // ---------------------------------------------------------------------------
  const garageDriveways: GarageDrivewaySpec[] = [];
  const GARAGE_BAY_WIDTH = 17;
  const GARAGE_DEPTH = 24;
  const GARAGE_HEIGHT = 21;
  const GARAGE_LARGE_WIDTH = 25.5;
  const GARAGE_LARGE_DEPTH = 29;
  const GARAGE_LARGE_HEIGHT = 25;
  const GARAGE_FRONT_SETBACK = 6;
  const GARAGE_YARD_MARGIN = 3.0;
  let garageSeq = 0;
  let garageRowSeq = 0;

  const garageHashUnit = (seed: number): number => {
    let x = (seed | 0) ^ 0x9e3779b9;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  };

  type GarageStrip = {
    streetSide: 'uMin' | 'uMax' | 'vMin' | 'vMax';
    /** Exact sidewalk/quarter boundary coord along the perpendicular axis (before setback) */
    edgeCoord: number;
    spanMin: number;
    spanMax: number;
    streetId: string;
  };

  const makeGarageBayBox = (
    strip: GarageStrip,
    pos: number,
    setback: number = GARAGE_FRONT_SETBACK,
    width: number = GARAGE_BAY_WIDTH,
    depth: number = GARAGE_DEPTH
  ): { uMin: number; uMax: number; vMin: number; vMax: number } => {
    const frontCoord =
      strip.streetSide === 'uMin' || strip.streetSide === 'vMin'
        ? strip.edgeCoord + setback
        : strip.edgeCoord - setback;
    if (strip.streetSide === 'vMin') {
      return {
        uMin: round1(pos),
        uMax: round1(pos + width),
        vMin: round1(frontCoord),
        vMax: round1(frontCoord + depth),
      };
    }
    if (strip.streetSide === 'vMax') {
      return {
        uMin: round1(pos),
        uMax: round1(pos + width),
        vMin: round1(frontCoord - depth),
        vMax: round1(frontCoord),
      };
    }
    if (strip.streetSide === 'uMin') {
      return {
        uMin: round1(frontCoord),
        uMax: round1(frontCoord + depth),
        vMin: round1(pos),
        vMax: round1(pos + width),
      };
    }
    return {
      uMin: round1(frontCoord - depth),
      uMax: round1(frontCoord),
      vMin: round1(pos),
      vMax: round1(pos + width),
    };
  };

  const pushGarageDriveway = (
    strip: GarageStrip,
    box: { uMin: number; uMax: number; vMin: number; vMax: number },
    actualSetback: number,
    idSeq: number
  ) => {
    const drivewayDepth = round1(actualSetback + 0.5);
    const dw: GarageDrivewaySpec =
      strip.streetSide === 'vMin'
        ? {
            id: `gdw_${idSeq}`,
            uMin: box.uMin + 1.5,
            uMax: box.uMax - 1.5,
            vMin: round1(box.vMin - drivewayDepth),
            vMax: box.vMin,
          }
        : strip.streetSide === 'vMax'
          ? {
              id: `gdw_${idSeq}`,
              uMin: box.uMin + 1.5,
              uMax: box.uMax - 1.5,
              vMin: box.vMax,
              vMax: round1(box.vMax + drivewayDepth),
            }
          : strip.streetSide === 'uMin'
            ? {
                id: `gdw_${idSeq}`,
                uMin: round1(box.uMin - drivewayDepth),
                uMax: box.uMin,
                vMin: box.vMin + 1.5,
                vMax: box.vMax - 1.5,
              }
            : {
                id: `gdw_${idSeq}`,
                uMin: box.uMax,
                uMax: round1(box.uMax + drivewayDepth),
                vMin: box.vMin + 1.5,
                vMax: box.vMax - 1.5,
              };
    garageDriveways.push(dw);
  };

  const canPlaceGarageBay = (box: {
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
  }): boolean => {
    if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, 28)) {
      return false;
    }
    if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
    if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 18)) return false;
    if (rectOverlapsBaseYard(box.uMin, box.uMax, box.vMin, box.vMax, 10)) return false;
    if (overlapsAccessRoad(box, 3.0)) return false;
    if (houseYards.some((hy) => rectsOverlap(hy, box, GARAGE_YARD_MARGIN))) return false;
    if (raw.some((b) => rectsOverlap(b, box, b.typ === 'garaz' ? 3.5 : 5.5))) return false;
    if (overlapsAnyParking(box, 4)) return false;
    if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 4))) return false;
    if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, box, 4))) return false;
    return true;
  };

  const pushActiveStreetEdgeStrips = (
    strips: GarageStrip[],
    side: 'uMin' | 'uMax' | 'vMin' | 'vMax',
    edgeCoord: number,
    alongMin: number,
    alongMax: number
  ) => {
    const list = side === 'uMin' || side === 'uMax' ? U_STREETS : V_STREETS;

    for (const s of list) {
      const half = s.asphaltWidth / 2 + s.sidewalkWidth;
      const expected = side === 'uMin' || side === 'vMin' ? s.coord + half : s.coord - half;
      if (Math.abs(expected - edgeCoord) > 6) continue;

      for (const [sp0, sp1] of s.spans) {
        const sMin = Math.max(alongMin, sp0 + 10);
        const sMax = Math.min(alongMax, sp1 - 10);
        if (sMax - sMin < GARAGE_BAY_WIDTH) continue;
        if (!streetCoversValue(s, (sMin + sMax) * 0.5, -4)) continue;
        strips.push({
          streetSide: side,
          edgeCoord,
          spanMin: sMin,
          spanMax: sMax,
          streetId: s.id,
        });
      }
    }
  };

  for (const q of CITY_QUARTERS) {
    if (q.kind !== 'houses' || q.isOuterBand) continue;
    const housesInQuarter = raw.filter(
      (b) =>
        b.typ === 'dom' &&
        b.uMin >= q.uMin &&
        b.uMax <= q.uMax &&
        b.vMin >= q.vMin &&
        b.vMax <= q.vMax
    ).length;
    if (housesInQuarter <= 0) continue;
    let placedInQuarter = 0;

    const strips: GarageStrip[] = [];
    // Check all 4 quarter edges, adding strips strictly where an active street runs along the edge
    pushActiveStreetEdgeStrips(strips, 'vMin', q.vMin, q.uMin + 14, q.uMax - 14);
    pushActiveStreetEdgeStrips(strips, 'vMax', q.vMax, q.uMin + 14, q.uMax - 14);
    pushActiveStreetEdgeStrips(strips, 'uMin', q.uMin, q.vMin + 14, q.vMax - 14);
    pushActiveStreetEdgeStrips(strips, 'uMax', q.uMax, q.vMin + 14, q.vMax - 14);

    // Also include both sides of any internal residential access road
    const ar = accessRoadByQuarter.get(q.id);
    if (ar) {
      const arHalf = ar.asphaltWidth / 2 + ar.sidewalkWidth;
      const arMin = Math.min(ar.startCoord, ar.endCoord) + 12;
      const arMax = Math.max(ar.startCoord, ar.endCoord) - 12;
      if (ar.axis === 'u') {
        const sMin = Math.max(q.vMin + 14, arMin);
        const sMax = Math.min(q.vMax - 14, arMax);
        if (sMax - sMin >= GARAGE_BAY_WIDTH) {
          strips.push(
            {
              streetSide: 'uMin',
              edgeCoord: ar.coord + arHalf,
              spanMin: sMin,
              spanMax: sMax,
              streetId: ar.id,
            },
            {
              streetSide: 'uMax',
              edgeCoord: ar.coord - arHalf,
              spanMin: sMin,
              spanMax: sMax,
              streetId: ar.id,
            }
          );
        }
      } else {
        const sMin = Math.max(q.uMin + 14, arMin);
        const sMax = Math.min(q.uMax - 14, arMax);
        if (sMax - sMin >= GARAGE_BAY_WIDTH) {
          strips.push(
            {
              streetSide: 'vMin',
              edgeCoord: ar.coord + arHalf,
              spanMin: sMin,
              spanMax: sMax,
              streetId: ar.id,
            },
            {
              streetSide: 'vMax',
              edgeCoord: ar.coord - arHalf,
              spanMin: sMin,
              spanMax: sMax,
              streetId: ar.id,
            }
          );
        }
      }
    }

    for (const strip of strips) {
      if (placedInQuarter >= housesInQuarter) break;
      if (strip.spanMax - strip.spanMin < GARAGE_BAY_WIDTH) continue;
      let pos = strip.spanMin;
      while (pos + GARAGE_BAY_WIDTH <= strip.spanMax && placedInQuarter < housesInQuarter) {
        const clusterSeed = garageRowSeq * 37 + q.ui * 13 + q.vi * 19 + Math.round(pos);
        // ~43% of clusters push back +3..+5.5 units from the sidewalk (total setback 9..11.5) for longer driveways
        const setbackRoll = garageHashUnit(clusterSeed + 7);
        const desiredSetback =
          setbackRoll < 0.22
            ? GARAGE_FRONT_SETBACK + 3.0
            : setbackRoll < 0.43
              ? GARAGE_FRONT_SETBACK + 5.5
              : GARAGE_FRONT_SETBACK;

        // ~28% of standalone/edge garage spots try a larger 1.5x (25.5 x 29, h=25) double/workshop garage
        const wantLargeGarage = garageHashUnit(clusterSeed + 19) < 0.28;
        if (wantLargeGarage && pos + GARAGE_LARGE_WIDTH <= strip.spanMax) {
          let chosenSetback = desiredSetback;
          let largeBox = makeGarageBayBox(
            strip,
            pos,
            chosenSetback,
            GARAGE_LARGE_WIDTH,
            GARAGE_LARGE_DEPTH
          );
          if (!canPlaceGarageBay(largeBox) && chosenSetback > GARAGE_FRONT_SETBACK) {
            chosenSetback = GARAGE_FRONT_SETBACK;
            largeBox = makeGarageBayBox(
              strip,
              pos,
              chosenSetback,
              GARAGE_LARGE_WIDTH,
              GARAGE_LARGE_DEPTH
            );
          }
          if (canPlaceGarageBay(largeBox)) {
            const largeVariant = Math.floor(garageHashUnit(clusterSeed + 31) * 8) % 8;
            garageRowSeq++;
            const placedLarge = tryPush({
              id: `b_garaz_${++garageSeq}`,
              typ: 'garaz',
              pietra: 1,
              mieszkania: 0,
              uMin: largeBox.uMin,
              uMax: largeBox.uMax,
              vMin: largeBox.vMin,
              vMax: largeBox.vMax,
              heightOverride: GARAGE_LARGE_HEIGHT,
              colorVariant: largeVariant,
              dostepnyDlaDostaw: false,
              forcedStreetId: strip.streetId,
              streetSide: strip.streetSide,
            });
            if (placedLarge) {
              placedInQuarter++;
              pushGarageDriveway(strip, largeBox, chosenSetback, garageSeq);
              pos += GARAGE_LARGE_WIDTH + 6;
              continue;
            }
          }
        }

        // Standard 1x bay or contiguous row (17 x 24) with collision-safe deeper setback fallback
        let actualSetback = desiredSetback;
        let firstBox = makeGarageBayBox(strip, pos, actualSetback);
        if (!canPlaceGarageBay(firstBox) && actualSetback > GARAGE_FRONT_SETBACK) {
          actualSetback = GARAGE_FRONT_SETBACK;
          firstBox = makeGarageBayBox(strip, pos, actualSetback);
        }
        if (!canPlaceGarageBay(firstBox)) {
          pos += 2;
          continue;
        }

        // Extend into a contiguous wall-to-wall garage row (up to 5 bays) within the quarter house cap
        const rowBoxes = [firstBox];
        while (rowBoxes.length < 5 && placedInQuarter + rowBoxes.length < housesInQuarter) {
          const nextPos = pos + rowBoxes.length * GARAGE_BAY_WIDTH;
          if (nextPos + GARAGE_BAY_WIDTH > strip.spanMax) break;
          const nextBox = makeGarageBayBox(strip, nextPos, actualSetback);
          if (!canPlaceGarageBay(nextBox)) break;
          rowBoxes.push(nextBox);
        }

        const rowIdx = garageRowSeq++;
        const rowColorVariant = Math.floor(garageHashUnit(rowIdx * 43 + q.ui * 11 + q.vi * 7) * 8) % 8;
        const rowHeight =
          rowBoxes.length === 1
            ? 20 + (Math.floor(garageHashUnit(clusterSeed + 53) * 3) % 3) // 20, 21, or 22
            : GARAGE_HEIGHT;
        let placedCount = 0;
        for (const box of rowBoxes) {
          if (placedInQuarter >= housesInQuarter) break;
          const placedGarage = tryPush({
            id: `b_garaz_${++garageSeq}`,
            typ: 'garaz',
            pietra: 1,
            mieszkania: 0,
            uMin: box.uMin,
            uMax: box.uMax,
            vMin: box.vMin,
            vMax: box.vMax,
            heightOverride: rowHeight,
            colorVariant: rowColorVariant,
            dostepnyDlaDostaw: false,
            forcedStreetId: strip.streetId,
            streetSide: strip.streetSide,
          });
          if (!placedGarage) break;
          placedCount++;
          placedInQuarter++;
          pushGarageDriveway(strip, box, actualSetback, garageSeq);
        }

        pos += placedCount > 0 ? placedCount * GARAGE_BAY_WIDTH + 6 : 2;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2I-bis. 6 PRZYSTANKÓW AUTOBUSOWYCH Z ZATOCZKAMI WCIĘTYMI W CHODNIK
  //         Obsługują 6 głównych celów miasta wzdłuż 2-pasmowych alei,
  //         połączonych z Dworcem Autobusowym (q_3_4, al. Dworcowa).
  // ---------------------------------------------------------------------------
  const busStops: BusStopSpec[] = [];
  {
    const BAY_FLAT_LENGTH = 38;
    const ENTRY_TAPER_LENGTH = 9.5;
    const EXIT_TAPER_LENGTH = 9.5;
    const BAY_DEPTH = 9.2;
    const PLATFORM_DEPTH = 6.6;
    const APRON_WING_EXTRA = 3.0;
    const RIGHT_LANE_CENTER_OFFSET = 19.2;
    const RIGHT_LANE_INNER_OFFSET = 13.0;
    const ADJACENT_CLEARANCE_UPSTREAM = 42;
    const MIN_INTERSECTION_CLEARANCE = 34;
    const FALLBACK_INTERSECTION_CLEARANCE = 24;
    const EXCLUSION_MARGIN = 1.5;
    const MIN_STOP_SPACING = 185;

    const mainAvenues: StreetSpec[] = ALL_STREETS.filter((s) => s.kind === 'avenue');
    const avenueById = new Map(mainAvenues.map((s) => [s.id, s]));

    const buildBusStopCandidate = (
      id: string,
      name: string,
      landmarkTag: BusStopLandmarkTag,
      street: StreetSpec,
      sideSign: 1 | -1,
      centerAlong: number
    ): BusStopSpec => {
      const asphaltHalf = street.asphaltWidth * 0.5;
      const travelDir: 1 | -1 = street.axis === 'u' ? sideSign : (-sideSign as 1 | -1);
      const halfFlat = BAY_FLAT_LENGTH * 0.5;
      const maxTaper = Math.max(ENTRY_TAPER_LENGTH, EXIT_TAPER_LENGTH);

      const curbPerp = street.coord + sideSign * asphaltHalf;
      const bayOuterPerp = street.coord + sideSign * (asphaltHalf + BAY_DEPTH);
      const platformOuterPerp = street.coord + sideSign * (asphaltHalf + BAY_DEPTH + PLATFORM_DEPTH);

      const makeStreetRect = (
        alongMin: number,
        alongMax: number,
        perpA: number,
        perpB: number
      ) => {
        const pMin = Math.min(perpA, perpB);
        const pMax = Math.max(perpA, perpB);
        return street.axis === 'u'
          ? {
              uMin: round1(pMin),
              uMax: round1(pMax),
              vMin: round1(alongMin),
              vMax: round1(alongMax),
            }
          : {
              uMin: round1(alongMin),
              uMax: round1(alongMax),
              vMin: round1(pMin),
              vMax: round1(pMax),
            };
      };

      const makeStreetPoint = (along: number, perp: number) =>
        street.axis === 'u'
          ? makeIsoCanvasPoint(perp, along)
          : makeIsoCanvasPoint(along, perp);

      const bayRect = makeStreetRect(
        centerAlong - halfFlat,
        centerAlong + halfFlat,
        curbPerp,
        bayOuterPerp
      );
      const platformRect = makeStreetRect(
        centerAlong - halfFlat,
        centerAlong + halfFlat,
        bayOuterPerp,
        platformOuterPerp
      );
      const exclHalfAlong = halfFlat + maxTaper + APRON_WING_EXTRA;
      const exclusionRect = makeStreetRect(
        centerAlong - exclHalfAlong,
        centerAlong + exclHalfAlong,
        curbPerp,
        platformOuterPerp
      );

      const rightLanePerp = street.coord + sideSign * RIGHT_LANE_CENTER_OFFSET;
      const stopPerp = street.coord + sideSign * (asphaltHalf + BAY_DEPTH * 0.52);

      const entryRoadPoint = makeStreetPoint(centerAlong - travelDir * 36, rightLanePerp);
      const stopPoint = makeStreetPoint(centerAlong, stopPerp);
      const exitMergePoint = makeStreetPoint(centerAlong + travelDir * 36, rightLanePerp);

      const upstreamEdge =
        centerAlong - travelDir * (halfFlat + ENTRY_TAPER_LENGTH + ADJACENT_CLEARANCE_UPSTREAM);
      const downstreamEdge = centerAlong + travelDir * (halfFlat + EXIT_TAPER_LENGTH);
      const adjacentLaneClearanceZone = makeStreetRect(
        Math.min(upstreamEdge, downstreamEdge),
        Math.max(upstreamEdge, downstreamEdge),
        street.coord + sideSign * RIGHT_LANE_INNER_OFFSET,
        curbPerp
      );

      const waitingSpecs: ReadonlyArray<readonly [number, number]> = [
        [-4.8, 3.9], // inside shelter (rear bench side)
        [1.4, 3.9], // inside shelter (front side)
        [-7.0, 1.8], // front platform (entry end)
        [0.4, 1.7], // front platform (center boarding)
        [7.8, 1.8], // front platform (near D-15 sign)
      ];
      const waitingSpots = waitingSpecs.map(([alongOff, depthOff]) =>
        makeStreetPoint(
          centerAlong + travelDir * alongOff,
          bayOuterPerp + sideSign * depthOff
        )
      );

      return {
        id,
        name,
        landmarkTag,
        streetId: street.id,
        streetName: street.name,
        streetAxis: street.axis,
        streetCoord: street.coord,
        sideSign,
        travelDir,
        centerAlong: round1(centerAlong),
        bayFlatLength: BAY_FLAT_LENGTH,
        entryTaperLength: ENTRY_TAPER_LENGTH,
        exitTaperLength: EXIT_TAPER_LENGTH,
        bayDepth: BAY_DEPTH,
        platformDepth: PLATFORM_DEPTH,
        bayRect,
        platformRect,
        exclusionRect,
        entryRoadPoint,
        stopPoint,
        exitMergePoint,
        adjacentLaneClearanceZone,
        waitingSpots,
      };
    };

    const baseDrivewayBox = {
      uMin: -6,
      uMax: BASE_DEPOT.u + 16,
      vMin:
        BASE_DEPOT.exitV -
        BASE_DEPOT.drivewayAsphaltWidth * 0.5 -
        BASE_DEPOT.drivewaySidewalkWidth -
        6,
      vMax:
        BASE_DEPOT.exitV +
        BASE_DEPOT.drivewayAsphaltWidth * 0.5 +
        BASE_DEPOT.drivewaySidewalkWidth +
        6,
    };

    const isBusStopCandidateValid = (
      cand: BusStopSpec,
      street: StreetSpec,
      existingStops: readonly BusStopSpec[],
      intersectionClearance = MIN_INTERSECTION_CLEARANCE
    ): boolean => {
      const ex = cand.exclusionRect;
      const exU0 = ex.uMin - EXCLUSION_MARGIN;
      const exU1 = ex.uMax + EXCLUSION_MARGIN;
      const exV0 = ex.vMin - EXCLUSION_MARGIN;
      const exV1 = ex.vMax + EXCLUSION_MARGIN;

      // 1. Active avenue span must cover entry road point through exit merge point
      if (
        !streetCoversValue(street, cand.centerAlong - 38, -2) ||
        !streetCoversValue(street, cand.centerAlong + 38, -2)
      ) {
        return false;
      }

      // 2. Strict map bounds check for exclusionRect corners, shelter top, entry & exit points
      const mapCorners = [
        isoToCanvas(exU0, exV0),
        isoToCanvas(exU1, exV0),
        isoToCanvas(exU1, exV1),
        isoToCanvas(exU0, exV1),
        { x: cand.entryRoadPoint.x, y: cand.entryRoadPoint.y },
        { x: cand.exitMergePoint.x, y: cand.exitMergePoint.y },
      ];
      for (let i = 0; i < mapCorners.length; i++) {
        if (!isPointInsideMap(mapCorners[i], 22)) return false;
      }
      if (!isBuildingVisibleInMap(cand.platformRect.uMin, cand.platformRect.uMax, cand.platformRect.vMin, cand.platformRect.vMax, 22)) {
        return false;
      }

      // 3. Intersection / pedestrian crosswalk clearance from street axis crossing
      const crossStreets = street.axis === 'u' ? V_STREETS : U_STREETS;
      const exAlongMin = street.axis === 'u' ? exV0 : exU0;
      const exAlongMax = street.axis === 'u' ? exV1 : exU1;
      for (let i = 0; i < crossStreets.length; i++) {
        const cross = crossStreets[i];
        if (!streetCoversValue(cross, street.coord, 14)) continue;
        const distToCross =
          cross.coord < exAlongMin
            ? exAlongMin - cross.coord
            : cross.coord > exAlongMax
              ? cross.coord - exAlongMax
              : 0;
        if (distToCross < intersectionClearance) return false;
      }

      // 4. Roundabout clearance (< outerSidewalkRadius + 18u from exclusionRect + margin)
      for (let i = 0; i < ROUNDABOUTS.length; i++) {
        const rb = ROUNDABOUTS[i];
        const closestU = Math.max(exU0, Math.min(rb.u, exU1));
        const closestV = Math.max(exV0, Math.min(rb.v, exV1));
        if (Math.hypot(closestU - rb.u, closestV - rb.v) < rb.outerSidewalkRadius + 18) {
          return false;
        }
      }

      // 5. No overlap with any OTHER public street or residential access road corridor/mouth
      for (let i = 0; i < ALL_STREETS.length; i++) {
        const other = ALL_STREETS[i];
        if (other.id === street.id) continue;
        const half = other.asphaltWidth * 0.5 + other.sidewalkWidth + 4;
        if (other.axis === 'u') {
          if (other.coord + half > exU0 && other.coord - half < exU1) {
            if (other.spans.some(([sMin, sMax]) => sMax > exV0 && sMin < exV1)) return false;
          }
        } else {
          if (other.coord + half > exV0 && other.coord - half < exV1) {
            if (other.spans.some(([sMin, sMax]) => sMax > exU0 && sMin < exU1)) return false;
          }
        }
      }
      for (let i = 0; i < RESIDENTIAL_ACCESS_ROADS.length; i++) {
        const ar = RESIDENTIAL_ACCESS_ROADS[i];
        const half = ar.asphaltWidth * 0.5 + ar.sidewalkWidth + 8;
        const arMin = Math.min(ar.startCoord, ar.endCoord) - 8;
        const arMax = Math.max(ar.startCoord, ar.endCoord) + 8;
        const arBox =
          ar.axis === 'u'
            ? { uMin: ar.coord - half, uMax: ar.coord + half, vMin: arMin, vMax: arMax }
            : { uMin: arMin, uMax: arMax, vMin: ar.coord - half, vMax: ar.coord + half };
        if (rectsOverlap(arBox, ex, EXCLUSION_MARGIN)) return false;
      }

      // 6. Strict collision checks against all built structures, driveways, yards, pitches & depots
      //    (platform ends at 41.8u, fitting cleanly in front of 42u block frontages with 0 overlap)
      if (rectOverlapsBaseYard(ex.uMin, ex.uMax, ex.vMin, ex.vMax, 0)) return false;
      if (rectsOverlap(baseDrivewayBox, ex, EXCLUSION_MARGIN)) return false;

      if (rectsOverlap(BUS_STATION.entryDriveway, ex, 8)) return false;
      if (rectsOverlap(BUS_STATION.exitDriveway, ex, 8)) return false;
      if (rectsOverlap(BUS_STATION.asphaltYard, ex, EXCLUSION_MARGIN)) return false;
      if (rectsOverlap(BUS_STATION.terminalFootprint, ex, 0)) return false;

      for (let i = 0; i < raw.length; i++) {
        if (rectsOverlap(raw[i], ex, 0)) return false;
      }
      for (let i = 0; i < parkingLots.length; i++) {
        const lot = parkingLots[i];
        if (rectsOverlap(lot, ex, EXCLUSION_MARGIN)) return false;
        if (rectsOverlap(lot.accessDriveway, ex, EXCLUSION_MARGIN + 2)) return false;
      }
      for (let i = 0; i < deliveryZones.length; i++) {
        const dz = deliveryZones[i];
        if (rectsOverlap(dz.bay, ex, EXCLUSION_MARGIN)) return false;
        if (rectsOverlap(dz.driveway, ex, EXCLUSION_MARGIN + 2)) return false;
      }
      for (let i = 0; i < serviceFacilities.length; i++) {
        const sf = serviceFacilities[i];
        if (rectsOverlap(sf.yard, ex, EXCLUSION_MARGIN)) return false;
        if (rectsOverlap(sf.driveway, ex, EXCLUSION_MARGIN + 2)) return false;
      }
      for (let i = 0; i < parcelLockerSlots.length; i++) {
        const slot = parcelLockerSlots[i];
        if (rectsOverlap(slot, ex, EXCLUSION_MARGIN)) return false;
        if (rectsOverlap(slot.driveway, ex, EXCLUSION_MARGIN + 2)) return false;
        if (rectsOverlap(slot.parkingBay, ex, EXCLUSION_MARGIN)) return false;
      }
      for (let i = 0; i < garageDriveways.length; i++) {
        if (rectsOverlap(garageDriveways[i], ex, EXCLUSION_MARGIN)) return false;
      }
      for (let i = 0; i < houseYards.length; i++) {
        if (rectsOverlap(houseYards[i], ex, EXCLUSION_MARGIN)) return false;
      }
      for (let i = 0; i < schoolGrounds.length; i++) {
        const sg = schoolGrounds[i];
        if (rectsOverlap(sg, ex, EXCLUSION_MARGIN)) return false;
        if (rectsOverlap(sg.walkway, ex, EXCLUSION_MARGIN)) return false;
      }
      for (let i = 0; i < cafeTerraces.length; i++) {
        const ct = cafeTerraces[i];
        if (rectsOverlap(ct, ex, EXCLUSION_MARGIN)) return false;
        if (ct.secondaryDeck && rectsOverlap(ct.secondaryDeck, ex, EXCLUSION_MARGIN)) return false;
        if (ct.streetWalkway && rectsOverlap(ct.streetWalkway, ex, EXCLUSION_MARGIN)) return false;
      }
      for (let i = 0; i < playgroundSquares.length; i++) {
        const pg = playgroundSquares[i];
        if (rectsOverlap(pg, ex, 0)) return false;
      }
      for (let i = 0; i < urbanPlazas.length; i++) {
        const up = urbanPlazas[i];
        if (up.padBox && rectsOverlap(up.padBox, ex, EXCLUSION_MARGIN)) return false;
      }

      // 7. Minimum spacing (>= 185u) from all previously approved bus stops
      for (let i = 0; i < existingStops.length; i++) {
        const prev = existingStops[i];
        if (Math.hypot(cand.stopPoint.u - prev.stopPoint.u, cand.stopPoint.v - prev.stopPoint.v) < MIN_STOP_SPACING) {
          return false;
        }
      }

      return true;
    };

    const rectCenter = (r: { uMin: number; uMax: number; vMin: number; vMax: number }) => ({
      u: (r.uMin + r.uMax) * 0.5,
      v: (r.vMin + r.vMax) * 0.5,
    });

    const findQuarter = (id: string) => CITY_QUARTERS.find((q) => q.id === id);
    const findBuilding = (id: string) => raw.find((b) => b.id === id);

    // Compute logical target anchors for all 6 city destinations
    const schoolBldg = findBuilding('b_szkola_podstawowa');
    const parkQ = findQuarter('q_2_2');
    const schoolParkTarget =
      schoolBldg && parkQ
        ? {
            u: (rectCenter(schoolBldg).u + rectCenter(parkQ).u) * 0.5,
            v: (rectCenter(schoolBldg).v + rectCenter(parkQ).v) * 0.5,
          }
        : parkQ
          ? rectCenter(parkQ)
          : { u: -720, v: -560 };

    const marketSqQ = findQuarter('q_1_6');
    const cafeBldg = findBuilding('b_kawiarnia');
    const marketSqTarget =
      marketSqQ && cafeBldg
        ? {
            u: rectCenter(marketSqQ).u * 0.78 + rectCenter(cafeBldg).u * 0.22,
            v: rectCenter(marketSqQ).v * 0.78 + rectCenter(cafeBldg).v * 0.22,
          }
        : marketSqQ
          ? rectCenter(marketSqQ)
          : { u: -880, v: 900 };

    const liceumBldg = findBuilding('b_liceum');
    const liceumQ = findQuarter('q_4_6');
    const highSchoolTarget = liceumBldg
      ? rectCenter(liceumBldg)
      : liceumQ
        ? rectCenter(liceumQ)
        : { u: 170, v: 880 };

    const clinicBldg = findBuilding('b_przychodnia');
    const clinicQ = findQuarter('q_4_3');
    const clinicTarget = clinicBldg
      ? rectCenter(clinicBldg)
      : clinicQ
        ? rectCenter(clinicQ)
        : { u: 170, v: -190 };

    const westMarketBldg = [...raw]
      .filter((b) => b.typ === 'sklep')
      .sort((a, b) => {
        const ca = rectCenter(a);
        const cb = rectCenter(b);
        return Math.hypot(ca.u + 180, ca.v + 740) - Math.hypot(cb.u + 180, cb.v + 740);
      })[0];
    const westMarketTarget = westMarketBldg ? rectCenter(westMarketBldg) : { u: -180, v: -740 };

    const southPg = playgroundSquares[0];
    const southQ = findQuarter('q_5_6');
    const southEstateTarget = southPg
      ? { u: Math.max(rectCenter(southPg).u, 580), v: Math.min(rectCenter(southPg).v, 680) }
      : southQ
        ? { u: rectCenter(southQ).u, v: Math.min(rectCenter(southQ).v, 680) }
        : { u: 660, v: 480 };

    const busStopGoals: ReadonlyArray<{
      id: string;
      name: string;
      landmarkTag: BusStopLandmarkTag;
      preferredAvenueIds: readonly string[];
      target: { u: number; v: number };
    }> = [
      {
        id: 'bus_stop_school_park',
        name: 'Park Miejski / Szkoła',
        landmarkTag: 'school_park',
        preferredAvenueIds: ['u_2', 'v_2'],
        target: schoolParkTarget,
      },
      {
        id: 'bus_stop_market_square',
        name: 'Rynek Główny',
        landmarkTag: 'market_square',
        preferredAvenueIds: ['u_2', 'v_6'],
        target: marketSqTarget,
      },
      {
        id: 'bus_stop_high_school',
        name: 'Liceum',
        landmarkTag: 'high_school',
        preferredAvenueIds: ['v_6', 'u_4'],
        target: highSchoolTarget,
      },
      {
        id: 'bus_stop_clinic',
        name: 'Przychodnia',
        landmarkTag: 'clinic',
        preferredAvenueIds: ['u_4', 'v_4'],
        target: clinicTarget,
      },
      {
        id: 'bus_stop_west_market',
        name: 'Centrum Handlowe',
        landmarkTag: 'west_market',
        preferredAvenueIds: ['v_2', 'u_4'],
        target: westMarketTarget,
      },
      {
        id: 'bus_stop_south_estate',
        name: 'Osiedle Południowe',
        landmarkTag: 'south_estate',
        preferredAvenueIds: ['u_6', 'v_4'],
        target: southEstateTarget,
      },
    ];

    const pickStopForGoal = (
      goal: (typeof busStopGoals)[number],
      avenueList: readonly StreetSpec[],
      primaryId: string,
      intersectionClearance = MIN_INTERSECTION_CLEARANCE
    ): BusStopSpec | null => {
      let bestCand: BusStopSpec | null = null;
      let bestScore = Infinity;

      for (let ai = 0; ai < avenueList.length; ai++) {
        const street = avenueList[ai];
        const clip =
          street.axis === 'u'
            ? clipUStreetToMap(street.coord, 30)
            : clipVStreetToMap(street.coord, 30);
        if (!clip) continue;
        const [clipMin, clipMax] = clip;

        const targetPerp = street.axis === 'u' ? goal.target.u : goal.target.v;
        const preferredSide: 1 | -1 = targetPerp >= street.coord ? 1 : -1;
        const avenuePenalty = street.id === primaryId ? 0 : ai === 1 ? 65 : 180;

        for (let si = 0; si < street.spans.length; si++) {
          const [sMin, sMax] = street.spans[si];
          const lo = Math.ceil(Math.max(sMin + 40, clipMin) / 8) * 8;
          const hi = Math.floor(Math.min(sMax - 40, clipMax) / 8) * 8;

          for (let along = lo; along <= hi; along += 8) {
            for (const sideSign of [preferredSide, -preferredSide as 1 | -1] as const) {
              const cand = buildBusStopCandidate(
                goal.id,
                goal.name,
                goal.landmarkTag,
                street,
                sideSign,
                along
              );
              if (!isBusStopCandidateValid(cand, street, busStops, intersectionClearance)) continue;

              const distToTarget = Math.hypot(
                cand.stopPoint.u - goal.target.u,
                cand.stopPoint.v - goal.target.v
              );
              const oppositeSidePenalty = sideSign === preferredSide ? 0 : 28;
              let tightFrontagePenalty = 0;
              for (let bi = 0; bi < raw.length; bi++) {
                if (rectsOverlap(raw[bi], cand.exclusionRect, 2.0)) {
                  tightFrontagePenalty = 24;
                  break;
                }
              }
              let plazaOverlapPenalty = 0;
              for (let pi = 0; pi < urbanPlazas.length; pi++) {
                const up = urbanPlazas[pi];
                if (rectsOverlap(up, cand.exclusionRect, 1)) {
                  plazaOverlapPenalty = Math.max(
                    plazaOverlapPenalty,
                    up.isFencedPark ? 90 : 20
                  );
                }
              }

              const score =
                distToTarget +
                avenuePenalty +
                oppositeSidePenalty +
                tightFrontagePenalty +
                plazaOverlapPenalty;
              if (score < bestScore) {
                bestScore = score;
                bestCand = cand;
              }
            }
          }
        }
      }

      return bestCand;
    };

    for (let gi = 0; gi < busStopGoals.length; gi++) {
      const goal = busStopGoals[gi];
      const preferredStreets = goal.preferredAvenueIds
        .map((id) => avenueById.get(id))
        .filter((s): s is StreetSpec => Boolean(s));
      const remainingAvenues = mainAvenues.filter(
        (s) => !goal.preferredAvenueIds.includes(s.id)
      );

      // Stage 1: Preferred avenues with standard intersection clearance (34u)
      let picked = pickStopForGoal(
        goal,
        preferredStreets,
        goal.preferredAvenueIds[0],
        MIN_INTERSECTION_CLEARANCE
      );
      // Stage 2: Remaining main avenues with standard clearance (34u)
      if (!picked) {
        picked = pickStopForGoal(
          goal,
          remainingAvenues,
          goal.preferredAvenueIds[0],
          MIN_INTERSECTION_CLEARANCE
        );
      }
      // Stage 3 (Emergency fallback): All avenues with relaxed clearance (24u) so all 6 stops are guaranteed
      if (!picked) {
        picked = pickStopForGoal(
          goal,
          [...preferredStreets, ...remainingAvenues],
          goal.preferredAvenueIds[0],
          FALLBACK_INTERSECTION_CLEARANCE
        );
      }
      if (picked) {
        busStops.push(picked);
      }
    }
  }

  const overlapsAnyBusStop = (
    box: { uMin: number; uMax: number; vMin: number; vMax: number },
    pad = 3
  ): boolean => busStops.some((bs) => rectsOverlap(bs.exclusionRect, box, pad));

  // ---------------------------------------------------------------------------
  // 2J. PARK MIEJSKI (q_2_2) + ZIELEŃ I ŁAWKI NA WEWNĘTRZNYCH OSIEDLACH DOMKÓW
  //     Precomputed once at startup for 144 FPS static 3D depth sorting.
  // ---------------------------------------------------------------------------
  const urbanProps: UrbanProp3D[] = [];
  let parkLayout: ParkLayoutSpec | null = null;
  let marketSquareLayout: MarketSquareLayoutSpec | null = null;
  let propSeq = 0;

  // Register 3D bus stop shelters aligned near the back edge of each approved platform
  for (let bsi = 0; bsi < busStops.length; bsi++) {
    const stop = busStops[bsi];
    const width = 20;
    const depth = 5.2;
    const height = 17;
    const bayPerpMin = stop.streetAxis === 'u' ? stop.bayRect.uMin : stop.bayRect.vMin;
    const bayPerpMax = stop.streetAxis === 'u' ? stop.bayRect.uMax : stop.bayRect.vMax;
    const bayOuterPerp = stop.sideSign > 0 ? bayPerpMax : bayPerpMin;
    const shelterCenterPerp =
      bayOuterPerp + stop.sideSign * (stop.platformDepth - depth * 0.5 - 0.2);

    const su = round1(stop.streetAxis === 'u' ? shelterCenterPerp : stop.centerAlong);
    const sv = round1(stop.streetAxis === 'u' ? stop.centerAlong : shelterCenterPerp);
    const halfU = (stop.streetAxis === 'u' ? depth : width) * 0.5;
    const halfV = (stop.streetAxis === 'u' ? width : depth) * 0.5;

    const toLocalCanvas = (alongOff: number, perpOff: number, z: number) => {
      const pu =
        stop.streetAxis === 'u' ? su + stop.sideSign * perpOff : su + stop.travelDir * alongOff;
      const pv =
        stop.streetAxis === 'u' ? sv + stop.travelDir * alongOff : sv + stop.sideSign * perpOff;
      const pt = isoToCanvas(pu, pv);
      return { x: pt.x, y: pt.y - z };
    };

    const boundPts = [
      toLocalCanvas(-12, -4, 0),
      toLocalCanvas(12, -4, 0),
      toLocalCanvas(12, 3.6, 0),
      toLocalCanvas(-12, 3.6, 0),
      toLocalCanvas(-12, -4, height + 2),
      toLocalCanvas(12, -4, height + 2),
      toLocalCanvas(12, 3.6, height + 2),
      toLocalCanvas(-12, 3.6, height + 2),
      toLocalCanvas(-15.5, 1.0, 0),
      toLocalCanvas(-15.5, 1.0, 8),
      toLocalCanvas(17.5, -4.5, 0),
      toLocalCanvas(17.5, -4.5, 22),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let k = 0; k < boundPts.length; k++) {
      if (boundPts[k].x < minX) minX = boundPts[k].x;
      if (boundPts[k].x > maxX) maxX = boundPts[k].x;
      if (boundPts[k].y < minY) minY = boundPts[k].y;
      if (boundPts[k].y > maxY) maxY = boundPts[k].y;
    }

    urbanProps.push({
      propKind: 'busStopShelter',
      id: `prop_bus_shelter_${stop.id}`,
      stopId: stop.id,
      u: su,
      v: sv,
      streetAxis: stop.streetAxis,
      sideSign: stop.sideSign,
      travelDir: stop.travelDir,
      width,
      depth,
      height,
      uMin: round1(su - halfU),
      uMax: round1(su + halfU),
      vMin: round1(sv - halfV),
      vMax: round1(sv + halfV),
      minX: Math.floor(minX - 8),
      maxX: Math.ceil(maxX + 8),
      minY: Math.floor(minY - 8),
      maxY: Math.ceil(maxY + 6),
    });
  }

  const makeTreeProp = (
    u: number,
    v: number,
    species: 'deciduous' | 'conifer',
    crownRadius: number,
    height: number,
    variant: number
  ): UrbanProp3D => {
    // Quantize crownRadius (step 1.0) and height (step 3.0) so hundreds of trees share
    // a compact set of deduplicated sprite archetypes in SceneSpriteAtlas (low VRAM, 144 FPS).
    const qCrown = Math.max(5, Math.round(crownRadius));
    const qHeight = Math.max(18, Math.round(height / 3) * 3);
    const c = isoToCanvas(u, v);
    const padX = qCrown * 1.65 + 8;
    const footR = Math.min(4.2, qCrown * 0.42);
    return {
      propKind: 'tree',
      id: `prop_tree_${++propSeq}`,
      u: round1(u),
      v: round1(v),
      species,
      crownRadius: qCrown,
      height: qHeight,
      variant,
      uMin: round1(u - footR),
      uMax: round1(u + footR),
      vMin: round1(v - footR),
      vMax: round1(v + footR),
      minX: c.x - padX,
      maxX: c.x + padX + 10,
      minY: c.y - qHeight - qCrown * 0.95 - 6,
      maxY: c.y + qCrown * 0.75 + 4,
    };
  };

  const makeBenchProp = (u: number, v: number, axis: 'u' | 'v', facingSign: 1 | -1): UrbanProp3D => {
    const halfU = axis === 'u' ? 3.8 : 1.7;
    const halfV = axis === 'u' ? 1.7 : 3.8;
    const c = isoToCanvas(u, v);
    return {
      propKind: 'bench',
      id: `prop_bench_${++propSeq}`,
      u: round1(u),
      v: round1(v),
      axis,
      facingSign,
      uMin: round1(u - halfU),
      uMax: round1(u + halfU),
      vMin: round1(v - halfV),
      vMax: round1(v + halfV),
      minX: c.x - 10,
      maxX: c.x + 10,
      minY: c.y - 10,
      maxY: c.y + 8,
    };
  };

  const makeLampProp = (u: number, v: number, height = 24): UrbanProp3D => {
    const c = isoToCanvas(u, v);
    return {
      propKind: 'lamp',
      id: `prop_lamp_${++propSeq}`,
      u: round1(u),
      v: round1(v),
      height,
      uMin: round1(u - 1.2),
      uMax: round1(u + 1.2),
      vMin: round1(v - 1.2),
      vMax: round1(v + 1.2),
      minX: c.x - 8,
      maxX: c.x + 12,
      minY: c.y - height - 8,
      maxY: c.y + 5,
    };
  };

  const parkQuarter = CITY_QUARTERS.find((q) => q.id === 'q_2_2');
  if (parkQuarter) {
    const centerU = round1((parkQuarter.uMin + parkQuarter.uMax) * 0.5);
    const centerV = round1((parkQuarter.vMin + parkQuarter.vMax) * 0.5);
    const fenceInset = 3.5;
    const entranceHalfWidth = 9.5; // 19u wide open entrances on all 4 sides
    const loopInset = 26;
    const loopPathWidth = 10;
    const crossPathWidth = 12;
    const plazaRadius = 34;
    const fountainRadius = 17;

    parkLayout = {
      quarterId: parkQuarter.id,
      uMin: parkQuarter.uMin,
      uMax: parkQuarter.uMax,
      vMin: parkQuarter.vMin,
      vMax: parkQuarter.vMax,
      centerU,
      centerV,
      fenceInset,
      entranceHalfWidth,
      loopInset,
      loopPathWidth,
      crossPathWidth,
      plazaRadius,
      fountainRadius,
    };

    // 1. Central ornamental 3D fountain
    const fCenter = isoToCanvas(centerU, centerV);
    urbanProps.push({
      propKind: 'fountain',
      id: 'park_central_fountain',
      u: centerU,
      v: centerV,
      radius: fountainRadius,
      uMin: round1(centerU - fountainRadius),
      uMax: round1(centerU + fountainRadius),
      vMin: round1(centerV - fountainRadius),
      vMax: round1(centerV + fountainRadius),
      minX: fCenter.x - fountainRadius * 2.1,
      maxX: fCenter.x + fountainRadius * 2.1,
      minY: fCenter.y - fountainRadius - 32,
      maxY: fCenter.y + fountainRadius + 8,
    });

    // 2. Tall black wrought-iron perimeter fence (height 15px) with 4 open entrances + heavier gate posts
    const fu0 = parkQuarter.uMin + fenceInset;
    const fu1 = parkQuarter.uMax - fenceInset;
    const fv0 = parkQuarter.vMin + fenceInset;
    const fv1 = parkQuarter.vMax - fenceInset;
    const fenceHeight = 15;
    const gatePostHeight = 17;

    const addParkFencePost = (u: number, v: number, isGatePost: boolean) => {
      const c = isoToCanvas(u, v);
      const h = isGatePost ? gatePostHeight : fenceHeight + 1;
      urbanProps.push({
        propKind: 'parkFencePost',
        id: `park_fpost_${++propSeq}`,
        u: round1(u),
        v: round1(v),
        height: h,
        isGatePost,
        uMin: round1(u - 0.9),
        uMax: round1(u + 0.9),
        vMin: round1(v - 0.9),
        vMax: round1(v + 0.9),
        minX: c.x - 5,
        maxX: c.x + 7,
        minY: c.y - h - 4,
        maxY: c.y + 4,
      });
    };

    const addParkFenceSpan = (
      axis: 'u' | 'v',
      fixedCoord: number,
      fromCoord: number,
      toCoord: number,
      startIsGate: boolean,
      endIsGate: boolean
    ) => {
      const spanLen = toCoord - fromCoord;
      if (spanLen < 4) return;
      const segCount = Math.max(1, Math.round(spanLen / 20));
      const step = spanLen / segCount;

      const segActive: boolean[] = new Array(segCount);
      for (let i = 0; i < segCount; i++) {
        const a = fromCoord + i * step;
        const b = fromCoord + (i + 1) * step;
        const u1 = axis === 'u' ? a : fixedCoord;
        const v1 = axis === 'u' ? fixedCoord : a;
        const u2 = axis === 'u' ? b : fixedCoord;
        const v2 = axis === 'u' ? fixedCoord : b;
        const segBox = {
          uMin: Math.min(u1, u2) - 0.6,
          uMax: Math.max(u1, u2) + 0.6,
          vMin: Math.min(v1, v2) - 0.6,
          vMax: Math.max(v1, v2) + 0.6,
        };
        segActive[i] = !overlapsAnyBusStop(segBox, 3.5);
      }

      for (let i = 0; i <= segCount; i++) {
        const hasPrev = i > 0 && segActive[i - 1];
        const hasNext = i < segCount && segActive[i];
        if (!hasPrev && !hasNext) continue;
        const pos = fromCoord + i * step;
        const pu = axis === 'u' ? pos : fixedCoord;
        const pv = axis === 'u' ? fixedCoord : pos;
        const bordersBusGap =
          (i > 0 && !segActive[i - 1]) || (i < segCount && !segActive[i]);
        const isGate =
          (i === 0 && startIsGate) || (i === segCount && endIsGate) || bordersBusGap;
        addParkFencePost(pu, pv, isGate);
      }
      for (let i = 0; i < segCount; i++) {
        if (!segActive[i]) continue;
        const a = fromCoord + i * step;
        const b = fromCoord + (i + 1) * step;
        const u1 = axis === 'u' ? a : fixedCoord;
        const v1 = axis === 'u' ? fixedCoord : a;
        const u2 = axis === 'u' ? b : fixedCoord;
        const v2 = axis === 'u' ? fixedCoord : b;
        const p1 = isoToCanvas(u1, v1);
        const p2 = isoToCanvas(u2, v2);
        urbanProps.push({
          propKind: 'parkFenceSegment',
          id: `park_fseg_${++propSeq}`,
          u1: round1(u1),
          v1: round1(v1),
          u2: round1(u2),
          v2: round1(v2),
          axis,
          height: fenceHeight,
          uMin: round1(Math.min(u1, u2) - 0.6),
          uMax: round1(Math.max(u1, u2) + 0.6),
          vMin: round1(Math.min(v1, v2) - 0.6),
          vMax: round1(Math.max(v1, v2) + 0.6),
          minX: Math.min(p1.x, p2.x) - 3,
          maxX: Math.max(p1.x, p2.x) + 6,
          minY: Math.min(p1.y, p2.y) - fenceHeight - 4,
          maxY: Math.max(p1.y, p2.y) + 4,
        });
      }
    };

    // 4 perimeter sides split at center entrance gaps
    addParkFenceSpan('u', fv0, fu0, centerU - entranceHalfWidth, false, true);
    addParkFenceSpan('u', fv0, centerU + entranceHalfWidth, fu1, true, false);
    addParkFenceSpan('u', fv1, fu0, centerU - entranceHalfWidth, false, true);
    addParkFenceSpan('u', fv1, centerU + entranceHalfWidth, fu1, true, false);
    addParkFenceSpan('v', fu0, fv0, centerV - entranceHalfWidth, false, true);
    addParkFenceSpan('v', fu0, centerV + entranceHalfWidth, fv1, true, false);
    addParkFenceSpan('v', fu1, fv0, centerV - entranceHalfWidth, false, true);
    addParkFenceSpan('v', fu1, centerV + entranceHalfWidth, fv1, true, false);

    // 3. Park street lamps at all 4 entrances, around the central plaza, and along main paths
    const lampOffsetFromGate = entranceHalfWidth + 4.5;
    const pushParkLampClear = (u: number, v: number, h: number) => {
      if (overlapsAnyBusStop({ uMin: u - 2, uMax: u + 2, vMin: v - 2, vMax: v + 2 }, 4)) return;
      urbanProps.push(makeLampProp(u, v, h));
    };
    // Entrance lamps
    pushParkLampClear(centerU - lampOffsetFromGate, fv0 + 4.5, 24);
    pushParkLampClear(centerU + lampOffsetFromGate, fv0 + 4.5, 24);
    pushParkLampClear(centerU - lampOffsetFromGate, fv1 - 4.5, 24);
    pushParkLampClear(centerU + lampOffsetFromGate, fv1 - 4.5, 24);
    pushParkLampClear(fu0 + 4.5, centerV - lampOffsetFromGate, 24);
    pushParkLampClear(fu0 + 4.5, centerV + lampOffsetFromGate, 24);
    pushParkLampClear(fu1 - 4.5, centerV - lampOffsetFromGate, 24);
    pushParkLampClear(fu1 - 4.5, centerV + lampOffsetFromGate, 24);
    // Central plaza 4 diagonal lamps
    const plazaLampDist = plazaRadius - 4;
    urbanProps.push(
      makeLampProp(centerU - plazaLampDist * 0.72, centerV - plazaLampDist * 0.72, 25),
      makeLampProp(centerU + plazaLampDist * 0.72, centerV - plazaLampDist * 0.72, 25),
      makeLampProp(centerU - plazaLampDist * 0.72, centerV + plazaLampDist * 0.72, 25),
      makeLampProp(centerU + plazaLampDist * 0.72, centerV + plazaLampDist * 0.72, 25)
    );
    // Mid-avenue lamps along the 4 cross paths
    const midULeft = (fu0 + loopInset + centerU - plazaRadius) * 0.5;
    const midURight = (fu1 - loopInset + centerU + plazaRadius) * 0.5;
    const midVTop = (fv0 + loopInset + centerV - plazaRadius) * 0.5;
    const midVBot = (fv1 - loopInset + centerV + plazaRadius) * 0.5;
    urbanProps.push(
      makeLampProp(midULeft, centerV - crossPathWidth * 0.5 - 3.5, 23),
      makeLampProp(midURight, centerV + crossPathWidth * 0.5 + 3.5, 23),
      makeLampProp(centerU + crossPathWidth * 0.5 + 3.5, midVTop, 23),
      makeLampProp(centerU - crossPathWidth * 0.5 - 3.5, midVBot, 23)
    );

    // 4. Park benches facing the central fountain and along the cross avenues
    urbanProps.push(
      makeBenchProp(centerU, centerV - plazaRadius + 5.5, 'u', 1),
      makeBenchProp(centerU, centerV + plazaRadius - 5.5, 'u', -1),
      makeBenchProp(centerU - plazaRadius + 5.5, centerV, 'v', 1),
      makeBenchProp(centerU + plazaRadius - 5.5, centerV, 'v', -1),
      // Cross-avenue benches
      makeBenchProp(midULeft, centerV + crossPathWidth * 0.5 + 3.6, 'u', -1),
      makeBenchProp(midURight, centerV - crossPathWidth * 0.5 - 3.6, 'u', 1),
      makeBenchProp(centerU - crossPathWidth * 0.5 - 3.6, midVTop, 'v', 1),
      makeBenchProp(centerU + crossPathWidth * 0.5 + 3.6, midVBot, 'v', -1)
    );

    // 5. Lush trees across the 4 park lawn quadrants (strictly clear of paths, plaza, fence, lamps & benches)
    const loopU0 = parkQuarter.uMin + loopInset;
    const loopU1 = parkQuarter.uMax - loopInset;
    const loopV0 = parkQuarter.vMin + loopInset;
    const loopV1 = parkQuarter.vMax - loopInset;

    const isPointOnParkPathOrPlaza = (u: number, v: number, pad: number): boolean => {
      if (Math.hypot(u - centerU, v - centerV) < plazaRadius + pad) return true;
      if (Math.abs(u - centerU) < crossPathWidth * 0.5 + pad) return true;
      if (Math.abs(v - centerV) < crossPathWidth * 0.5 + pad) return true;
      // Perimeter walking loop
      const halfLoop = loopPathWidth * 0.5 + pad;
      const inOuterU = u >= loopU0 - halfLoop && u <= loopU1 + halfLoop;
      const inOuterV = v >= loopV0 - halfLoop && v <= loopV1 + halfLoop;
      if (inOuterU && (Math.abs(v - loopV0) < halfLoop || Math.abs(v - loopV1) < halfLoop)) return true;
      if (inOuterV && (Math.abs(u - loopU0) < halfLoop || Math.abs(u - loopU1) < halfLoop)) return true;
      return false;
    };

    const placedParkTrees: Array<{ u: number; v: number }> = [];
    let parkSeed = 202607;
    const nextParkRand = () => {
      parkSeed = (parkSeed * 1664525 + 1013904223) >>> 0;
      return parkSeed / 4294967296;
    };

    const treeMargin = fenceInset + 11;
    for (let u = parkQuarter.uMin + treeMargin; u <= parkQuarter.uMax - treeMargin; u += 24) {
      for (let v = parkQuarter.vMin + treeMargin; v <= parkQuarter.vMax - treeMargin; v += 24) {
        const ju = u + (nextParkRand() - 0.5) * 11;
        const jv = v + (nextParkRand() - 0.5) * 11;
        if (
          ju < parkQuarter.uMin + treeMargin ||
          ju > parkQuarter.uMax - treeMargin ||
          jv < parkQuarter.vMin + treeMargin ||
          jv > parkQuarter.vMax - treeMargin
        ) {
          continue;
        }
        if (isPointOnParkPathOrPlaza(ju, jv, 8.5)) continue;
        if (overlapsAnyBusStop({ uMin: ju - 4, uMax: ju + 4, vMin: jv - 4, vMax: jv + 4 }, 6)) continue;
        if (placedParkTrees.some((t) => Math.hypot(t.u - ju, t.v - jv) < 23)) continue;
        // Skip ~34% for airy natural park clearings
        if (nextParkRand() < 0.34) continue;

        const isConifer = nextParkRand() < 0.32;
        const crownRadius = isConifer ? 8.0 + nextParkRand() * 2.4 : 8.8 + nextParkRand() * 3.2;
        const height = isConifer ? 33 + nextParkRand() * 10 : 29 + nextParkRand() * 11;
        const variant = Math.floor(nextParkRand() * 4);
        placedParkTrees.push({ u: ju, v: jv });
        urbanProps.push(makeTreeProp(ju, jv, isConifer ? 'conifer' : 'deciduous', crownRadius, height, variant));
      }
    }
  }

  // 6. Trees on open unfenced green patches inside residential house quarters (no benches near houses/garages)
  let resSeed = 918273;
  const nextResRand = () => {
    resSeed = (resSeed * 1664525 + 1013904223) >>> 0;
    return resSeed / 4294967296;
  };
  const placedResProps: Array<{ u: number; v: number }> = [];

  // Lightweight spatial hash (18u cells) for O(1) tree spacing checks across residential + outer forests
  const PROP_GRID_CELL = 18;
  const propSpatialHash = new Map<string, Array<{ u: number; v: number }>>();
  const recordSpatialProp = (u: number, v: number) => {
    placedResProps.push({ u, v });
    const gx = Math.floor(u / PROP_GRID_CELL);
    const gy = Math.floor(v / PROP_GRID_CELL);
    const key = `${gx},${gy}`;
    let bucket = propSpatialHash.get(key);
    if (!bucket) {
      bucket = [];
      propSpatialHash.set(key, bucket);
    }
    bucket.push({ u, v });
  };
  const hasNearbySpatialProp = (u: number, v: number, minDist: number): boolean => {
    const gx = Math.floor(u / PROP_GRID_CELL);
    const gy = Math.floor(v / PROP_GRID_CELL);
    const minDistSq = minDist * minDist;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = propSpatialHash.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const du = bucket[i].u - u;
          const dv = bucket[i].v - v;
          if (du * du + dv * dv < minDistSq) return true;
        }
      }
    }
    return false;
  };

  for (const q of CITY_QUARTERS) {
    if (q.kind !== 'houses') continue;
    const distFromCenter = Math.hypot((q.uMin + q.uMax) * 0.5, (q.vMin + q.vMax) * 0.5);
    const isInnerHouseQuarter = !q.isOuterBand && distFromCenter < 950;
    const minSpacing = isInnerHouseQuarter ? 20 : 14;
    const skipThreshold = isInnerHouseQuarter ? 0.63 : 0.3;

    for (let u = q.uMin + 6; u <= q.uMax - 6; u += 14) {
      for (let v = q.vMin + 6; v <= q.vMax - 6; v += 14) {
        const ju = u + (nextResRand() - 0.5) * 6;
        const jv = v + (nextResRand() - 0.5) * 6;
        const probeBox = { uMin: ju - 3.5, uMax: ju + 3.5, vMin: jv - 3.5, vMax: jv + 3.5 };
        if (!isBuildingVisibleInMap(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax, 24)) continue;
        if (rectOverlapsActiveStreet(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax)) continue;
        if (rectOverlapsRoundabout(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax, 14)) continue;
        if (overlapsAccessRoad(probeBox, 2.0)) continue;
        if (raw.some((b) => rectsOverlap(b, probeBox, 3.0))) continue;
        if (houseYards.some((hy) => rectsOverlap(hy, probeBox, 1.5))) continue;
        if (overlapsAnyParking(probeBox, 2.5)) continue;
        if (parcelLockerSlots.some((s) => rectsOverlap(s, probeBox, 2.5))) continue;
        if (garageDriveways.some((dw) => rectsOverlap(dw, probeBox, 1.5))) continue;
        if (overlapsAnyBusStop(probeBox, 5)) continue;
        if (hasNearbySpatialProp(ju, jv, minSpacing)) continue;

        const roll = nextResRand();
        if (roll < skipThreshold) continue;

        const isConifer = nextResRand() < 0.28;
        const crownRadius = isConifer ? 7.5 + nextResRand() * 2.2 : 8.2 + nextResRand() * 2.8;
        const height = isConifer ? 30 + nextResRand() * 8 : 27 + nextResRand() * 9;
        const variant = Math.floor(nextResRand() * 4);
        recordSpatialProp(ju, jv);
        urbanProps.push(makeTreeProp(ju, jv, isConifer ? 'conifer' : 'deciduous', crownRadius, height, variant));
      }
    }
  }

  // 7. Garden trees (1–2 per house yard) in back or side corners of fenced single-family yards
  for (const yard of houseYards) {
    const pad = 2.2;
    if (yard.uMax - yard.uMin < pad * 2 + 4 || yard.vMax - yard.vMin < pad * 2 + 4) continue;

    // Prioritize back corners (opposite streetSide), then side-front corners
    const corners: Array<{ u: number; v: number }> =
      yard.streetSide === 'vMin'
        ? [
            { u: yard.uMin + pad, v: yard.vMax - pad },
            { u: yard.uMax - pad, v: yard.vMax - pad },
            { u: yard.uMin + pad, v: yard.vMin + pad },
            { u: yard.uMax - pad, v: yard.vMin + pad },
          ]
        : yard.streetSide === 'vMax'
          ? [
              { u: yard.uMin + pad, v: yard.vMin + pad },
              { u: yard.uMax - pad, v: yard.vMin + pad },
              { u: yard.uMin + pad, v: yard.vMax - pad },
              { u: yard.uMax - pad, v: yard.vMax - pad },
            ]
          : yard.streetSide === 'uMin'
            ? [
                { u: yard.uMax - pad, v: yard.vMin + pad },
                { u: yard.uMax - pad, v: yard.vMax - pad },
                { u: yard.uMin + pad, v: yard.vMin + pad },
                { u: yard.uMin + pad, v: yard.vMax - pad },
              ]
            : [
                { u: yard.uMin + pad, v: yard.vMin + pad },
                { u: yard.uMin + pad, v: yard.vMax - pad },
                { u: yard.uMax - pad, v: yard.vMin + pad },
                { u: yard.uMax - pad, v: yard.vMax - pad },
              ];

    const yardDist = Math.hypot((yard.uMin + yard.uMax) * 0.5, (yard.vMin + yard.vMax) * 0.5);
    const maxYardTrees =
      yardDist < 950
        ? nextResRand() < 0.5
          ? 1
          : 0
        : nextResRand() < 0.55
          ? 2
          : 1;
    let placedInYard = 0;

    for (const corner of corners) {
      if (placedInYard >= maxYardTrees) break;
      const tu = Math.max(
        yard.uMin + 2.0,
        Math.min(yard.uMax - 2.0, corner.u + (nextResRand() - 0.5) * 2.2)
      );
      const tv = Math.max(
        yard.vMin + 2.0,
        Math.min(yard.vMax - 2.0, corner.v + (nextResRand() - 0.5) * 2.2)
      );

      if (!isBuildingVisibleInMap(tu - 4, tu + 4, tv - 4, tv + 4, 34)) continue;
      if (Math.hypot(tu - yard.gateCenter.u, tv - yard.gateCenter.v) < 6) continue;
      const ptBox = { uMin: tu, uMax: tu, vMin: tv, vMax: tv };
      if (raw.some((b) => rectsOverlap(b, ptBox, 3.2))) continue;
      if (overlapsAnyBusStop(ptBox, 5)) continue;
      if (hasNearbySpatialProp(tu, tv, 8.5)) continue;

      const isConifer = nextResRand() < 0.3;
      const crownRadius = isConifer ? 6.5 + nextResRand() * 1.8 : 7.0 + nextResRand() * 2.2;
      const height = isConifer ? 26 + nextResRand() * 7 : 24 + nextResRand() * 7;
      const variant = Math.floor(nextResRand() * 4);
      recordSpatialProp(tu, tv);
      urbanProps.push(makeTreeProp(tu, tv, isConifer ? 'conifer' : 'deciduous', crownRadius, height, variant));
      placedInYard += 1;
    }
  }

  // 8. Dense outer forest belt & natural groves around the city perimeter (q.isOuterBand + open grass outside quarters)
  let forestSeed = 514289;
  const nextForestRand = () => {
    forestSeed = (forestSeed * 1664525 + 1013904223) >>> 0;
    return forestSeed / 4294967296;
  };
  const innerCityQuarters = CITY_QUARTERS.filter((q) => !q.isOuterBand);
  const mapIsoCorners = [
    canvasToIso(0, 0),
    canvasToIso(MAP_WIDTH, 0),
    canvasToIso(MAP_WIDTH, MAP_HEIGHT),
    canvasToIso(0, MAP_HEIGHT),
  ];
  const forestUMin = Math.floor(Math.min(...mapIsoCorners.map((p) => p.u)));
  const forestUMax = Math.ceil(Math.max(...mapIsoCorners.map((p) => p.u)));
  const forestVMin = Math.floor(Math.min(...mapIsoCorners.map((p) => p.v)));
  const forestVMax = Math.ceil(Math.max(...mapIsoCorners.map((p) => p.v)));

  for (let u = forestUMin; u <= forestUMax; u += 20) {
    for (let v = forestVMin; v <= forestVMax; v += 20) {
      const ju = u + (nextForestRand() - 0.5) * 14;
      const jv = v + (nextForestRand() - 0.5) * 14;

      // Natural glades / clearings (~30% skipped so groves feel organic rather than a rigid grid)
      if (nextForestRand() < 0.3) continue;

      // Fast canvas-edge rejection before obstacle checks
      const screenPt = isoToCanvas(ju, jv);
      if (!isPointInsideMap(screenPt, 14)) continue;

      // Stay strictly outside the built-up inner city quarters (allow outer bands + open map grass)
      let inInnerQuarter = false;
      for (let qi = 0; qi < innerCityQuarters.length; qi++) {
        const iq = innerCityQuarters[qi];
        if (ju >= iq.uMin - 2 && ju <= iq.uMax + 2 && jv >= iq.vMin - 2 && jv <= iq.vMax + 2) {
          inInnerQuarter = true;
          break;
        }
      }
      if (inInnerQuarter) continue;

      if (hasNearbySpatialProp(ju, jv, 16.5)) continue;

      const probeBox = { uMin: ju - 4, uMax: ju + 4, vMin: jv - 4, vMax: jv + 4 };
      if (!isBuildingVisibleInMap(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax, 44)) continue;
      if (rectOverlapsActiveStreet(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax)) continue;
      if (rectOverlapsRoundabout(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax, 14)) continue;
      if (rectOverlapsBaseYard(probeBox.uMin, probeBox.uMax, probeBox.vMin, probeBox.vMax, 8)) continue;
      if (overlapsAccessRoad(probeBox, 3)) continue;
      if (raw.some((b) => rectsOverlap(b, probeBox, 4))) continue;
      if (houseYards.some((hy) => rectsOverlap(hy, probeBox, 2.5))) continue;
      if (overlapsAnyParking(probeBox, 3)) continue;
      if (
        deliveryZones.some(
          (dz) => rectsOverlap(dz.bay, probeBox, 3) || rectsOverlap(dz.driveway, probeBox, 3)
        )
      ) {
        continue;
      }
      if (serviceFacilities.some((sf) => rectsOverlap(sf.yard, probeBox, 3.5))) continue;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, probeBox, 3))) continue;
      if (garageDriveways.some((dw) => rectsOverlap(dw, probeBox, 2.5))) continue;
      if (schoolGrounds.some((sg) => rectsOverlap(sg, probeBox, 5) || rectsOverlap(sg.walkway, probeBox, 3))) continue;
      if (playgroundSquares.some((pg) => rectsOverlap(pg, probeBox, 4))) continue;
      if (cafeTerraces.some((ct) => rectsOverlap(ct, probeBox, 4))) continue;
      if (urbanPlazas.some((up) => rectsOverlap(up, probeBox, 4))) continue;
      if (overlapsAnyBusStop(probeBox, 5)) continue;

      const isConifer = nextForestRand() < 0.4;
      const crownRadius = isConifer ? 7.8 + nextForestRand() * 2.8 : 8.4 + nextForestRand() * 3.1;
      const height = isConifer ? 32 + nextForestRand() * 12 : 29 + nextForestRand() * 12;
      const variant = Math.floor(nextForestRand() * 4);
      recordSpatialProp(ju, jv);
      urbanProps.push(makeTreeProp(ju, jv, isConifer ? 'conifer' : 'deciduous', crownRadius, height, variant));
    }
  }

  // 9. Rozbudowany ryneczek miejski w kwartale q_1_6 (bezpiecznie odsunięty od QuickBoxa i kiosku, równomiernie rozłożone stragany i budki)
  const marketQuarter = CITY_QUARTERS.find((q) => q.id === 'q_1_6');
  if (marketQuarter) {
    const mqU0 = marketQuarter.uMin;
    const mqU1 = marketQuarter.uMax;
    const mqV0 = marketQuarter.vMin;
    const mqV1 = marketQuarter.vMax;
    const mqW = mqU1 - mqU0;
    const mqH = mqV1 - mqV0;

    // Start with a comfortable 28u green margin around the plaza perimeter
    const plazaInsetU = Math.min(28, mqW * 0.2);
    const plazaInsetV = Math.min(28, mqH * 0.2);
    let plazaUMin = round1(mqU0 + plazaInsetU);
    let plazaUMax = round1(mqU1 - plazaInsetU);
    let plazaVMin = round1(mqV0 + plazaInsetV);
    let plazaVMax = round1(mqV1 - plazaInsetV);
    const pathWidth = 14;

    // Collect all obstacles inside q_1_6 (QuickBox plot + bay + driveway, and existing buildings/kiosks) + 10u buffer
    const OBSTACLE_BUFFER = 10;
    const marketObstacles: Array<{ uMin: number; uMax: number; vMin: number; vMax: number }> = [];

    for (const s of parcelLockerSlots) {
      if (s.quarterId !== 'q_1_6' && !rectsOverlap(s, marketQuarter, 6)) continue;
      let oU0 = Math.min(s.uMin, s.lockerRect.uMin, s.parkingBay.uMin);
      let oU1 = Math.max(s.uMax, s.lockerRect.uMax, s.parkingBay.uMax);
      let oV0 = Math.min(s.vMin, s.lockerRect.vMin, s.parkingBay.vMin);
      let oV1 = Math.max(s.vMax, s.lockerRect.vMax, s.parkingBay.vMax);
      if (s.driveway) {
        oU0 = Math.min(oU0, s.driveway.uMin);
        oU1 = Math.max(oU1, s.driveway.uMax);
        oV0 = Math.min(oV0, s.driveway.vMin);
        oV1 = Math.max(oV1, s.driveway.vMax);
      }
      marketObstacles.push({
        uMin: oU0 - OBSTACLE_BUFFER,
        uMax: oU1 + OBSTACLE_BUFFER,
        vMin: oV0 - OBSTACLE_BUFFER,
        vMax: oV1 + OBSTACLE_BUFFER,
      });
    }

    for (const b of raw) {
      if (!rectsOverlap(b, marketQuarter, 2)) continue;
      marketObstacles.push({
        uMin: b.uMin - OBSTACLE_BUFFER,
        uMax: b.uMax + OBSTACLE_BUFFER,
        vMin: b.vMin - OBSTACLE_BUFFER,
        vMax: b.vMax + OBSTACLE_BUFFER,
      });
    }

    for (const bs of busStops) {
      if (!rectsOverlap(bs.exclusionRect, marketQuarter, 4)) continue;
      marketObstacles.push({
        uMin: bs.exclusionRect.uMin - 6,
        uMax: bs.exclusionRect.uMax + 6,
        vMin: bs.exclusionRect.vMin - 6,
        vMax: bs.exclusionRect.vMax + 6,
      });
    }

    // Trim the nearest plaza edge (minimal indentation) so cobblestones never touch QuickBox or kiosk
    const MIN_PLAZA_SPAN = 48;
    for (const obs of marketObstacles) {
      const plazaBox = { uMin: plazaUMin, uMax: plazaUMax, vMin: plazaVMin, vMax: plazaVMax };
      if (!rectsOverlap(plazaBox, obs, 0)) continue;

      const trimOptions: Array<{ cost: number; apply: () => void }> = [];
      if (obs.uMax > plazaUMin && plazaUMax - obs.uMax >= MIN_PLAZA_SPAN) {
        trimOptions.push({ cost: obs.uMax - plazaUMin, apply: () => { plazaUMin = round1(obs.uMax); } });
      }
      if (obs.uMin < plazaUMax && obs.uMin - plazaUMin >= MIN_PLAZA_SPAN) {
        trimOptions.push({ cost: plazaUMax - obs.uMin, apply: () => { plazaUMax = round1(obs.uMin); } });
      }
      if (obs.vMax > plazaVMin && plazaVMax - obs.vMax >= MIN_PLAZA_SPAN) {
        trimOptions.push({ cost: obs.vMax - plazaVMin, apply: () => { plazaVMin = round1(obs.vMax); } });
      }
      if (obs.vMin < plazaVMax && obs.vMin - plazaVMin >= MIN_PLAZA_SPAN) {
        trimOptions.push({ cost: plazaVMax - obs.vMin, apply: () => { plazaVMax = round1(obs.vMin); } });
      }
      trimOptions.sort((a, b) => a.cost - b.cost);
      if (trimOptions.length > 0) {
        trimOptions[0].apply();
      }
    }

    const centerU = round1((plazaUMin + plazaUMax) * 0.5);
    const centerV = round1((plazaVMin + plazaVMax) * 0.5);
    const hwPath = pathWidth * 0.5;

    // Only enable entrance walkways on sides where the walkway does not cross QuickBox or kiosk
    const pathVMin = !marketObstacles.some((obs) =>
      rectsOverlap(
        { uMin: centerU - hwPath, uMax: centerU + hwPath, vMin: mqV0, vMax: plazaVMin },
        obs,
        -2
      )
    );
    const pathVMax = !marketObstacles.some((obs) =>
      rectsOverlap(
        { uMin: centerU - hwPath, uMax: centerU + hwPath, vMin: plazaVMax, vMax: mqV1 },
        obs,
        -2
      )
    );
    const pathUMin = !marketObstacles.some((obs) =>
      rectsOverlap(
        { uMin: mqU0, uMax: plazaUMin, vMin: centerV - hwPath, vMax: centerV + hwPath },
        obs,
        -2
      )
    );
    const pathUMax = !marketObstacles.some((obs) =>
      rectsOverlap(
        { uMin: plazaUMax, uMax: mqU1, vMin: centerV - hwPath, vMax: centerV + hwPath },
        obs,
        -2
      )
    );

    marketSquareLayout = {
      uMin: mqU0,
      uMax: mqU1,
      vMin: mqV0,
      vMax: mqV1,
      plazaUMin,
      plazaUMax,
      plazaVMin,
      plazaVMax,
      centerU,
      centerV,
      pathWidth,
      pathUMin,
      pathUMax,
      pathVMin,
      pathVMax,
    };

    let marketSeed = 407319;
    const nextMarketRand = () => {
      marketSeed = (marketSeed * 1664525 + 1013904223) >>> 0;
      return marketSeed / 4294967296;
    };

    const placedMarketBoxes: Array<{ uMin: number; uMax: number; vMin: number; vMax: number }> = [];
    const isMarketSpotClear = (
      box: { uMin: number; uMax: number; vMin: number; vMax: number },
      obstaclePad = 8,
      selfPad = 3.5
    ): boolean => {
      if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, 24)) return false;
      if (rectOverlapsActiveStreet(box.uMin, box.uMax, box.vMin, box.vMax)) return false;
      if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 12)) return false;
      if (raw.some((b) => rectsOverlap(b, box, obstaclePad))) return false;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, box, obstaclePad))) return false;
      if (overlapsAnyBusStop(box, 5)) return false;
      if (placedMarketBoxes.some((mb) => rectsOverlap(mb, box, selfPad))) return false;
      return true;
    };

    const makeMarketStallProp = (u: number, v: number, axis: 'u' | 'v', variant: number): UrbanProp3D => {
      const width = 13;
      const depth = 8;
      const height = 15;
      const halfU = (axis === 'u' ? width : depth) * 0.5;
      const halfV = (axis === 'u' ? depth : width) * 0.5;
      const c = isoToCanvas(u, v);
      return {
        propKind: 'marketStall',
        id: `prop_stall_${++propSeq}`,
        u: round1(u),
        v: round1(v),
        axis,
        variant,
        width,
        depth,
        height,
        uMin: round1(u - halfU),
        uMax: round1(u + halfU),
        vMin: round1(v - halfV),
        vMax: round1(v + halfV),
        minX: c.x - 22,
        maxX: c.x + 22,
        minY: c.y - height - 12,
        maxY: c.y + 14,
      };
    };

    const makeFoodBoothProp = (u: number, v: number, boothType: 'ice_cream' | 'hot_dog'): UrbanProp3D => {
      const width = 15;
      const depth = 11;
      const height = 18;
      const halfU = width * 0.5;
      const halfV = depth * 0.5;
      const c = isoToCanvas(u, v);
      return {
        propKind: 'foodBooth',
        id: `prop_booth_${++propSeq}`,
        u: round1(u),
        v: round1(v),
        boothType,
        width,
        depth,
        height,
        uMin: round1(u - halfU),
        uMax: round1(u + halfU),
        vMin: round1(v - halfV),
        vMax: round1(v + halfV),
        minX: c.x - 24,
        maxX: c.x + 24,
        minY: c.y - height - 18,
        maxY: c.y + 16,
      };
    };

    // 9a. 4 food booths (2 ice cream + 2 hot-dog) at visible entrances & central junction of the trimmed plaza
    const boothCandidates: Array<{ u: number; v: number; type: 'ice_cream' | 'hot_dog' }> = [
      { u: centerU + 20, v: plazaVMin + 13, type: 'ice_cream' },
      { u: plazaUMax - 15, v: centerV - 20, type: 'hot_dog' },
      { u: centerU - 20, v: plazaVMin + 13, type: 'hot_dog' },
      { u: plazaUMax - 15, v: centerV + 20, type: 'ice_cream' },
      { u: centerU + 18, v: centerV - 18, type: 'ice_cream' },
      { u: centerU + 18, v: centerV + 18, type: 'hot_dog' },
      { u: centerU - 18, v: centerV - 18, type: 'hot_dog' },
      { u: centerU - 18, v: centerV + 18, type: 'ice_cream' },
      { u: plazaUMax - 20, v: plazaVMin + 16, type: 'ice_cream' },
      { u: plazaUMin + 16, v: plazaVMin + 14, type: 'hot_dog' },
      { u: centerU + 38, v: plazaVMin + 14, type: 'ice_cream' },
      { u: plazaUMax - 15, v: plazaVMax - 18, type: 'hot_dog' },
    ];
    const placedBoothCenters: Array<{ u: number; v: number }> = [];
    let iceCreamPlaced = 0;
    let hotDogPlaced = 0;
    for (const bc of boothCandidates) {
      if (iceCreamPlaced >= 2 && hotDogPlaced >= 2) break;
      if (bc.type === 'ice_cream' && iceCreamPlaced >= 2) continue;
      if (bc.type === 'hot_dog' && hotDogPlaced >= 2) continue;
      if (bc.u - 7.5 < plazaUMin + 3 || bc.u + 7.5 > plazaUMax - 3) continue;
      if (bc.v - 5.5 < plazaVMin + 3 || bc.v + 5.5 > plazaVMax - 3) continue;
      if (placedBoothCenters.some((p) => Math.hypot(p.u - bc.u, p.v - bc.v) < 24)) continue;

      const box = { uMin: bc.u - 7.5, uMax: bc.u + 7.5, vMin: bc.v - 5.5, vMax: bc.v + 5.5 };
      if (!isMarketSpotClear(box, 8, 4)) continue;
      placedMarketBoxes.push(box);
      placedBoothCenters.push({ u: bc.u, v: bc.v });
      urbanProps.push(makeFoodBoothProp(bc.u, bc.v, bc.type));
      if (bc.type === 'ice_cream') iceCreamPlaced++;
      else hotDogPlaced++;
    }

    // 9b. Collect ALL valid visible stall candidates across the ENTIRE trimmed plaza (4 quadrants),
    //     then select evenly across all 4 quadrants (24–30 stalls total) so stalls never clump in one corner
    type StallCand = {
      u: number;
      v: number;
      axis: 'u' | 'v';
      box: { uMin: number; uMax: number; vMin: number; vMax: number };
    };
    const quadrantCands: [StallCand[], StallCand[], StallCand[], StallCand[]] = [[], [], [], []];
    const stallStep = 22;

    for (let suBase = plazaUMin + 12; suBase <= plazaUMax - 12; suBase += stallStep) {
      for (let svBase = plazaVMin + 12; svBase <= plazaVMax - 12; svBase += stallStep) {
        // Keep central cross-walkway wide and unobstructed
        if (Math.abs(suBase - centerU) < 11 || Math.abs(svBase - centerV) < 11) continue;

        const su = suBase + (nextMarketRand() - 0.5) * 3.0;
        const sv = svBase + (nextMarketRand() - 0.5) * 3.0;
        const qIdx = (su > centerU ? 1 : 0) + (sv > centerV ? 2 : 0);
        const axis: 'u' | 'v' = qIdx === 1 || qIdx === 2 ? 'v' : 'u';
        const halfU = (axis === 'u' ? 13 : 8) * 0.5;
        const halfV = (axis === 'u' ? 8 : 13) * 0.5;

        if (su - halfU < plazaUMin + 3 || su + halfU > plazaUMax - 3) continue;
        if (sv - halfV < plazaVMin + 3 || sv + halfV > plazaVMax - 3) continue;

        const box = { uMin: su - halfU, uMax: su + halfU, vMin: sv - halfV, vMax: sv + halfV };
        if (!isMarketSpotClear(box, 8, 4.5)) continue;
        quadrantCands[qIdx].push({ u: su, v: sv, axis, box });
      }
    }

    // Deterministically shuffle each quadrant's candidates so placement spreads evenly across all 4 quadrants
    for (const qc of quadrantCands) {
      for (let i = qc.length - 1; i > 0; i--) {
        const j = Math.floor(nextMarketRand() * (i + 1));
        const tmp = qc[i];
        qc[i] = qc[j];
        qc[j] = tmp;
      }
    }

    const maxStalls = 28;
    const maxPerQuadrant = 8;
    const quadrantPlaced = [0, 0, 0, 0];
    const quadrantCursor = [0, 0, 0, 0];
    let stallCount = 0;
    let madeProgress = true;

    while (stallCount < maxStalls && madeProgress) {
      madeProgress = false;
      for (let qIdx = 0; qIdx < 4 && stallCount < maxStalls; qIdx++) {
        if (quadrantPlaced[qIdx] >= maxPerQuadrant) continue;
        const list = quadrantCands[qIdx];
        while (quadrantCursor[qIdx] < list.length) {
          const cand = list[quadrantCursor[qIdx]++];
          if (!isMarketSpotClear(cand.box, 8, 4.5)) continue;
          placedMarketBoxes.push(cand.box);
          urbanProps.push(
            makeMarketStallProp(cand.u, cand.v, cand.axis, (stallCount + qIdx) % 4)
          );
          stallCount++;
          quadrantPlaced[qIdx]++;
          madeProgress = true;
          break;
        }
      }
    }

    // 9c. Up to 6 street lamps framing the trimmed plaza corners and central junction
    const lampCandidates = [
      { u: plazaUMin + 3, v: plazaVMin + 3 },
      { u: plazaUMax - 3, v: plazaVMin + 3 },
      { u: plazaUMin + 3, v: plazaVMax - 3 },
      { u: plazaUMax - 3, v: plazaVMax - 3 },
      { u: centerU - 9, v: centerV - 9 },
      { u: centerU + 9, v: centerV + 9 },
      { u: centerU + 9, v: plazaVMin + 4 },
      { u: plazaUMax - 4, v: centerV - 9 },
    ];
    let lampsPlaced = 0;
    for (const lc of lampCandidates) {
      if (lampsPlaced >= 6) break;
      const box = { uMin: lc.u - 2, uMax: lc.u + 2, vMin: lc.v - 2, vMax: lc.v + 2 };
      if (!isMarketSpotClear(box, 8, 2.5)) continue;
      placedMarketBoxes.push(box);
      urbanProps.push(makeLampProp(lc.u, lc.v, 23));
      lampsPlaced++;
    }

    // 9d. 6–8 benches facing the walkways along the trimmed plaza perimeter
    const benchCandidates: Array<{ u: number; v: number; axis: 'u' | 'v'; facing: 1 | -1 }> = [
      { u: centerU - 14, v: plazaVMin + 4, axis: 'u', facing: 1 },
      { u: centerU + 14, v: plazaVMin + 4, axis: 'u', facing: 1 },
      { u: plazaUMax - 4, v: centerV - 14, axis: 'v', facing: -1 },
      { u: plazaUMax - 4, v: centerV + 14, axis: 'v', facing: -1 },
      { u: centerU - 14, v: plazaVMax - 4, axis: 'u', facing: -1 },
      { u: centerU + 14, v: plazaVMax - 4, axis: 'u', facing: -1 },
      { u: plazaUMin + 4, v: centerV - 14, axis: 'v', facing: 1 },
      { u: plazaUMin + 4, v: centerV + 14, axis: 'v', facing: 1 },
      { u: centerU - 32, v: plazaVMin + 4, axis: 'u', facing: 1 },
      { u: centerU + 32, v: plazaVMin + 4, axis: 'u', facing: 1 },
    ];
    let marketBenchesPlaced = 0;
    for (const bc of benchCandidates) {
      if (marketBenchesPlaced >= 8) break;
      const box = { uMin: bc.u - 3.8, uMax: bc.u + 3.8, vMin: bc.v - 3.8, vMax: bc.v + 3.8 };
      if (!isMarketSpotClear(box, 8, 2.5)) continue;
      placedMarketBoxes.push(box);
      urbanProps.push(makeBenchProp(bc.u, bc.v, bc.axis, bc.facing));
      marketBenchesPlaced++;
    }

    // 9e. Decorative trees on the free green strips surrounding the trimmed market plaza
    const borderTreeCandidates: Array<{ u: number; v: number }> = [];
    for (let tu = mqU0 + 14; tu <= mqU1 - 14; tu += 22) {
      if (pathVMin && Math.abs(tu - centerU) < hwPath + 5) continue;
      if (plazaVMin - mqV0 >= 14) {
        borderTreeCandidates.push({ u: tu, v: (mqV0 + plazaVMin) * 0.5 });
      }
      if (mqV1 - plazaVMax >= 14 && !(pathVMax && Math.abs(tu - centerU) < hwPath + 5)) {
        borderTreeCandidates.push({ u: tu, v: (plazaVMax + mqV1) * 0.5 });
      }
    }
    for (let tv = mqV0 + 14; tv <= mqV1 - 14; tv += 22) {
      if (plazaUMin - mqU0 >= 14 && !(pathUMin && Math.abs(tv - centerV) < hwPath + 5)) {
        borderTreeCandidates.push({ u: (mqU0 + plazaUMin) * 0.5, v: tv });
      }
      if (mqU1 - plazaUMax >= 14 && !(pathUMax && Math.abs(tv - centerV) < hwPath + 5)) {
        borderTreeCandidates.push({ u: (plazaUMax + mqU1) * 0.5, v: tv });
      }
    }
    let marketTreesPlaced = 0;
    for (let ti = 0; ti < borderTreeCandidates.length && marketTreesPlaced < 16; ti++) {
      const pt = borderTreeCandidates[ti];
      const box = { uMin: pt.u - 3.5, uMax: pt.u + 3.5, vMin: pt.v - 3.5, vMax: pt.v + 3.5 };
      if (!isMarketSpotClear(box, 8, 3)) continue;
      if (hasNearbySpatialProp(pt.u, pt.v, 14)) continue;
      placedMarketBoxes.push(box);
      recordSpatialProp(pt.u, pt.v);
      const isConifer = ti % 3 === 0;
      urbanProps.push(
        makeTreeProp(
          pt.u,
          pt.v,
          isConifer ? 'conifer' : 'deciduous',
          isConifer ? 8 : 9,
          isConifer ? 33 : 30,
          ti % 4
        )
      );
      marketTreesPlaced++;
    }
  }

  // 10. 3D sports goals, basketball hoops & high ball-stop mesh fences around school sports pitches
  const pushSportsMeshEdge = (
    axis: 'u' | 'v',
    fixedCoord: number,
    spanStart: number,
    spanEnd: number,
    height: number,
    gapCenter: number | null,
    gapHalf: number
  ) => {
    const segLen = 14;
    const intervals: Array<[number, number]> =
      gapCenter !== null
        ? [
            [spanStart, Math.max(spanStart, gapCenter - gapHalf)],
            [Math.min(spanEnd, gapCenter + gapHalf), spanEnd],
          ]
        : [[spanStart, spanEnd]];

    for (const [a, b] of intervals) {
      const total = b - a;
      if (total < 3) continue;
      const count = Math.max(1, Math.round(total / segLen));
      const step = total / count;
      for (let i = 0; i < count; i++) {
        const s0 = round1(a + i * step);
        const s1 = round1(a + (i + 1) * step);
        const u1 = axis === 'u' ? s0 : fixedCoord;
        const v1 = axis === 'u' ? fixedCoord : s0;
        const u2 = axis === 'u' ? s1 : fixedCoord;
        const v2 = axis === 'u' ? fixedCoord : s1;
        const p1 = isoToCanvas(u1, v1);
        const p2 = isoToCanvas(u2, v2);
        urbanProps.push({
          propKind: 'sportsMeshFenceSegment',
          id: `prop_smesh_${++propSeq}`,
          u1,
          v1,
          u2,
          v2,
          axis,
          height,
          uMin: Math.min(u1, u2) - 0.3,
          uMax: Math.max(u1, u2) + 0.3,
          vMin: Math.min(v1, v2) - 0.3,
          vMax: Math.max(v1, v2) + 0.3,
          minX: Math.min(p1.x, p2.x) - 4,
          maxX: Math.max(p1.x, p2.x) + 4,
          minY: Math.min(p1.y, p2.y) - height - 6,
          maxY: Math.max(p1.y, p2.y) + 4,
        });
      }
    }
  };

  for (const sg of schoolGrounds) {
    const midU = round1((sg.uMin + sg.uMax) * 0.5);
    const midV = round1((sg.vMin + sg.vMax) * 0.5);
    const fencePad = 2.0;
    const fU0 = round1(sg.uMin - fencePad);
    const fU1 = round1(sg.uMax + fencePad);
    const fV0 = round1(sg.vMin - fencePad);
    const fV1 = round1(sg.vMax + fencePad);
    const fenceH = sg.kind === 'football' ? 20 : 17;
    const gapHalf = sg.kind === 'football' ? 8.0 : 7.0;

    // 4 fenced sides with an open entrance gap facing the school building
    pushSportsMeshEdge('u', fV0, fU0, fU1, fenceH, sg.openSide === 'vMin' ? midU : null, gapHalf);
    pushSportsMeshEdge('u', fV1, fU0, fU1, fenceH, sg.openSide === 'vMax' ? midU : null, gapHalf);
    pushSportsMeshEdge('v', fU0, fV0, fV1, fenceH, sg.openSide === 'uMin' ? midV : null, gapHalf);
    pushSportsMeshEdge('v', fU1, fV0, fV1, fenceH, sg.openSide === 'uMax' ? midV : null, gapHalf);

    if (sg.kind === 'football') {
      const gWidth = 14.0;
      const gDepth = 4.8;
      const gHeight = 9.0;
      const goalSpecs: Array<{ u: number; v: number; facingSign: 1 | -1 }> =
        sg.axis === 'u'
          ? [
              { u: round1(sg.uMin + 3.2), v: midV, facingSign: 1 },
              { u: round1(sg.uMax - 3.2), v: midV, facingSign: -1 },
            ]
          : [
              { u: midU, v: round1(sg.vMin + 3.2), facingSign: 1 },
              { u: midU, v: round1(sg.vMax - 3.2), facingSign: -1 },
            ];

      for (const gs of goalSpecs) {
        const halfU = (sg.axis === 'u' ? gDepth : gWidth) * 0.5;
        const halfV = (sg.axis === 'u' ? gWidth : gDepth) * 0.5;
        const c = isoToCanvas(gs.u, gs.v);
        urbanProps.push({
          propKind: 'footballGoal',
          id: `prop_goal_${++propSeq}`,
          u: gs.u,
          v: gs.v,
          axis: sg.axis,
          facingSign: gs.facingSign,
          width: gWidth,
          depth: gDepth,
          height: gHeight,
          uMin: round1(gs.u - halfU),
          uMax: round1(gs.u + halfU),
          vMin: round1(gs.v - halfV),
          vMax: round1(gs.v + halfV),
          minX: c.x - 16,
          maxX: c.x + 16,
          minY: c.y - gHeight - 10,
          maxY: c.y + 10,
        });
      }
    } else {
      const hoopH = 14.5;
      const hoopSpecs: Array<{ u: number; v: number; facingSign: 1 | -1 }> =
        sg.axis === 'u'
          ? [
              { u: round1(sg.uMin + 1.8), v: midV, facingSign: 1 },
              { u: round1(sg.uMax - 1.8), v: midV, facingSign: -1 },
            ]
          : [
              { u: midU, v: round1(sg.vMin + 1.8), facingSign: 1 },
              { u: midU, v: round1(sg.vMax - 1.8), facingSign: -1 },
            ];

      for (const hs of hoopSpecs) {
        const c = isoToCanvas(hs.u, hs.v);
        urbanProps.push({
          propKind: 'basketballHoop',
          id: `prop_hoop_${++propSeq}`,
          u: hs.u,
          v: hs.v,
          axis: sg.axis,
          facingSign: hs.facingSign,
          height: hoopH,
          uMin: round1(hs.u - 1.5),
          uMax: round1(hs.u + 1.5),
          vMin: round1(hs.v - 1.5),
          vMax: round1(hs.v + 1.5),
          minX: c.x - 14,
          maxX: c.x + 14,
          minY: c.y - hoopH - 8,
          maxY: c.y + 6,
        });
      }
    }
  }

  // 11. Large Residential Park & Playground in q_5_6 (2 slides, 2 swings, large sandbox, 2 carousels,
  //     12–16 trees, 6–8 benches, 4–6 lamps) AND Cafe / Pizzeria expansive patio in q_0_5 (10–14 umbrellas)
  for (const pg of playgroundSquares) {
    const eMidU = (pg.epdmUMin + pg.epdmUMax) * 0.5;
    const eMidV = (pg.epdmVMin + pg.epdmVMax) * 0.5;
    const eW = pg.epdmUMax - pg.epdmUMin;
    const eH = pg.epdmVMax - pg.epdmVMin;

    // 2 slides, 2 double swings, 1 large wooden sandbox, 2 carousels nicely distributed across the 2 EPDM zones
    const eqItems: Array<{
      u: number;
      v: number;
      type: 'slide' | 'swing' | 'sandbox' | 'carousel';
      halfU: number;
      halfV: number;
      height: number;
    }> = [
      { u: round1(pg.epdmUMin + eW * 0.2), v: round1(pg.epdmVMin + eH * 0.24), type: 'slide', halfU: 4.5, halfV: 3.5, height: 15 },
      { u: round1(pg.epdmUMin + eW * 0.78), v: round1(pg.epdmVMin + eH * 0.24), type: 'swing', halfU: 5.5, halfV: 3.0, height: 13 },
      { u: round1(pg.epdmUMin + eW * 0.5), v: round1(pg.epdmVMin + eH * 0.5), type: 'sandbox', halfU: 6.5, halfV: 5.5, height: 4 },
      { u: round1(pg.epdmUMin + eW * 0.22), v: round1(pg.epdmVMin + eH * 0.76), type: 'swing', halfU: 5.5, halfV: 3.0, height: 13 },
      { u: round1(pg.epdmUMin + eW * 0.78), v: round1(pg.epdmVMin + eH * 0.76), type: 'slide', halfU: 4.5, halfV: 3.5, height: 15 },
      { u: round1(pg.epdmUMin + eW * 0.22), v: round1(pg.epdmVMin + eH * 0.5), type: 'carousel', halfU: 4.5, halfV: 4.5, height: 8 },
      { u: round1(pg.epdmUMin + eW * 0.78), v: round1(pg.epdmVMin + eH * 0.5), type: 'carousel', halfU: 4.5, halfV: 4.5, height: 8 },
    ];
    for (const eq of eqItems) {
      if (!isBuildingVisibleInMap(eq.u - eq.halfU, eq.u + eq.halfU, eq.v - eq.halfV, eq.v + eq.halfV, eq.height + 6)) {
        continue;
      }
      const c = isoToCanvas(eq.u, eq.v);
      urbanProps.push({
        propKind: 'playgroundEquipment',
        id: `prop_play_${++propSeq}`,
        u: eq.u,
        v: eq.v,
        equipmentType: eq.type,
        height: eq.height,
        uMin: round1(eq.u - eq.halfU),
        uMax: round1(eq.u + eq.halfU),
        vMin: round1(eq.v - eq.halfV),
        vMax: round1(eq.v + eq.halfV),
        minX: c.x - 18,
        maxX: c.x + 20,
        minY: c.y - eq.height - 12,
        maxY: c.y + 12,
      });
    }

    // 4–6 park street lamps framing the playground corners and walkway entrances
    const pgLamps = [
      { u: round1(pg.epdmUMin - 3.5), v: round1(pg.epdmVMin - 3.5) },
      { u: round1(pg.epdmUMax + 3.5), v: round1(pg.epdmVMin - 3.5) },
      { u: round1(pg.epdmUMin - 3.5), v: round1(pg.epdmVMax + 3.5) },
      { u: round1(pg.epdmUMax + 3.5), v: round1(pg.epdmVMax + 3.5) },
      { u: round1(eMidU - 8), v: round1(pg.vMin + 5) },
      { u: round1(pg.uMax - 5), v: round1(eMidV + 8) },
    ];
    let pgLampsPlaced = 0;
    for (const lp of pgLamps) {
      if (pgLampsPlaced >= 6) break;
      if (
        lp.u > pg.uMin + 2 &&
        lp.u < pg.uMax - 2 &&
        lp.v > pg.vMin + 2 &&
        lp.v < pg.vMax - 2 &&
        isBuildingVisibleInMap(lp.u - 2, lp.u + 2, lp.v - 2, lp.v + 2, 24) &&
        !overlapsAnyBusStop({ uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 }, 4)
      ) {
        urbanProps.push(makeLampProp(lp.u, lp.v, 22));
        pgLampsPlaced++;
      }
    }

    // 6–8 park benches facing the crossing walkways & playground
    const pgBenches: Array<{ u: number; v: number; axis: 'u' | 'v'; facing: 1 | -1 }> = [
      { u: round1(eMidU - 18), v: round1(pg.epdmVMin - 4.5), axis: 'u', facing: 1 },
      { u: round1(eMidU + 18), v: round1(pg.epdmVMin - 4.5), axis: 'u', facing: 1 },
      { u: round1(eMidU - 18), v: round1(pg.epdmVMax + 4.5), axis: 'u', facing: -1 },
      { u: round1(eMidU + 18), v: round1(pg.epdmVMax + 4.5), axis: 'u', facing: -1 },
      { u: round1(pg.epdmUMin - 4.5), v: round1(eMidV - 16), axis: 'v', facing: 1 },
      { u: round1(pg.epdmUMin - 4.5), v: round1(eMidV + 16), axis: 'v', facing: 1 },
      { u: round1(pg.epdmUMax + 4.5), v: round1(eMidV - 16), axis: 'v', facing: -1 },
      { u: round1(pg.epdmUMax + 4.5), v: round1(eMidV + 16), axis: 'v', facing: -1 },
    ];
    let pgBenchesPlaced = 0;
    for (const bc of pgBenches) {
      if (pgBenchesPlaced >= 8) break;
      if (
        bc.u > pg.uMin + 3 &&
        bc.u < pg.uMax - 3 &&
        bc.v > pg.vMin + 3 &&
        bc.v < pg.vMax - 3 &&
        isBuildingVisibleInMap(bc.u - 3, bc.u + 3, bc.v - 3, bc.v + 3, 12) &&
        !overlapsAnyBusStop({ uMin: bc.u - 3.5, uMax: bc.u + 3.5, vMin: bc.v - 3.5, vMax: bc.v + 3.5 }, 4)
      ) {
        urbanProps.push(makeBenchProp(bc.u, bc.v, bc.axis, bc.facing));
        pgBenchesPlaced++;
      }
    }

    // 12–16 deciduous & conifer trees across all 4 park lawn quadrants surrounding the EPDM pad & walkways
    const epdmBox = { uMin: pg.epdmUMin, uMax: pg.epdmUMax, vMin: pg.epdmVMin, vMax: pg.epdmVMax };
    const pgMidU = (pg.uMin + pg.uMax) * 0.5;
    const pgMidV = (pg.vMin + pg.vMax) * 0.5;
    let pgTreesPlaced = 0;
    let pgTreeSeed = 805612;
    const nextPgRand = () => {
      pgTreeSeed = (pgTreeSeed * 1664525 + 1013904223) >>> 0;
      return pgTreeSeed / 4294967296;
    };

    for (let tu = pg.uMin + 7; tu <= pg.uMax - 7 && pgTreesPlaced < 16; tu += 16) {
      for (let tv = pg.vMin + 7; tv <= pg.vMax - 7 && pgTreesPlaced < 16; tv += 16) {
        const ju = round1(tu + (nextPgRand() - 0.5) * 5);
        const jv = round1(tv + (nextPgRand() - 0.5) * 5);
        if (ju < pg.uMin + 5 || ju > pg.uMax - 5 || jv < pg.vMin + 5 || jv > pg.vMax - 5) continue;
        // Keep crossing stone walkways clear
        if (Math.abs(ju - pgMidU) < 8.5 || Math.abs(jv - pgMidV) < 8.5) continue;
        const ptBox = { uMin: ju - 3, uMax: ju + 3, vMin: jv - 3, vMax: jv + 3 };
        if (rectsOverlap(epdmBox, ptBox, 4)) continue;
        if (overlapsAnyBusStop(ptBox, 5)) continue;
        if (!isBuildingVisibleInMap(ju - 5, ju + 5, jv - 5, jv + 5, 36)) continue;
        if (hasNearbySpatialProp(ju, jv, 13.5)) continue;

        recordSpatialProp(ju, jv);
        const isConifer = pgTreesPlaced % 3 === 1;
        urbanProps.push(
          makeTreeProp(
            ju,
            jv,
            isConifer ? 'conifer' : 'deciduous',
            isConifer ? 8 : 9,
            isConifer ? 33 : 30,
            pgTreesPlaced % 4
          )
        );
        pgTreesPlaced++;
      }
    }
  }

  for (const ct of cafeTerraces) {
    // 18–24 patio seating sets (with 4 chairs; ~65% striped umbrellas + ~35% open-sky tables)
    // distributed cleanly across both the main wooden deck and optional secondary sunny deck
    const decks = ct.secondaryDeck ? [ct, ct.secondaryDeck] : [ct];
    let totalTables = 0;
    const maxTables = 24;

    for (let dIdx = 0; dIdx < decks.length && totalTables < maxTables; dIdx++) {
      const dk = decks[dIdx];
      const dW = dk.uMax - dk.uMin;
      const dH = dk.vMax - dk.vMin;
      const cols = Math.max(2, Math.min(6, Math.round(dW / 18)));
      const rows = Math.max(2, Math.min(6, Math.round(dH / 18)));

      for (let r = 0; r < rows && totalTables < maxTables; r++) {
        for (let c = 0; c < cols && totalTables < maxTables; c++) {
          const uu = round1(dk.uMin + ((c + 0.5) / cols) * dW);
          const vv = round1(dk.vMin + ((r + 0.5) / rows) * dH);
          if (!isBuildingVisibleInMap(uu - 4, uu + 4, vv - 4, vv + 4, 16)) continue;
          const pt = isoToCanvas(uu, vv);
          // Natural mix: ~65% striped patio umbrellas, ~35% open-sky tables with visible tabletops
          const hasUmbrella = (r * 3 + c * 2 + dIdx) % 3 !== 1;
          urbanProps.push({
            propKind: 'cafeUmbrellaTable',
            id: `prop_umbrella_${++propSeq}`,
            u: uu,
            v: vv,
            variant: (totalTables + r + dIdx) % 4,
            hasUmbrella,
            height: 11.5,
            uMin: round1(uu - 3.4),
            uMax: round1(uu + 3.4),
            vMin: round1(vv - 3.4),
            vMax: round1(vv + 3.4),
            minX: pt.x - 14,
            maxX: pt.x + 16,
            minY: pt.y - 16,
            maxY: pt.y + 8,
          });
          totalTables++;
        }
      }
    }

    // 4–6 street lamps, 6–8 park benches & 8–12 decorative trees along the walkways & planters
    const cafeLampSpots: Array<{ u: number; v: number }> = [
      { u: round1(ct.uMin - 3.5), v: round1(ct.vMin - 3.5) },
      { u: round1(ct.uMax + 3.5), v: round1(ct.vMin - 3.5) },
      { u: round1(ct.uMin - 3.5), v: round1(ct.vMax + 3.5) },
      { u: round1(ct.uMax + 3.5), v: round1(ct.vMax + 3.5) },
      ...(ct.secondaryDeck
        ? [
            { u: round1(ct.secondaryDeck.uMax + 3.5), v: round1(ct.secondaryDeck.vMin - 3.5) },
            { u: round1(ct.secondaryDeck.uMin - 3.5), v: round1(ct.secondaryDeck.vMin - 3.5) },
          ]
        : []),
    ];
    let cafeLamps = 0;
    for (const lp of cafeLampSpots) {
      if (cafeLamps >= 6) break;
      const lpBox = { uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 };
      if (!isBuildingVisibleInMap(lpBox.uMin, lpBox.uMax, lpBox.vMin, lpBox.vMax, 24)) continue;
      if (raw.some((b) => rectsOverlap(b, lpBox, 3))) continue;
      if (overlapsAnyBusStop(lpBox, 4)) continue;
      urbanProps.push(makeLampProp(lp.u, lp.v, 22));
      cafeLamps++;
    }

    const ctMidU = (ct.uMin + ct.uMax) * 0.5;
    const ctMidV = (ct.vMin + ct.vMax) * 0.5;
    const cafeBenchSpots: Array<{ u: number; v: number; axis: 'u' | 'v'; facing: 1 | -1 }> = [
      { u: round1(ctMidU - 22), v: round1(ct.vMin - 3.2), axis: 'u', facing: 1 },
      { u: round1(ctMidU + 22), v: round1(ct.vMin - 3.2), axis: 'u', facing: 1 },
      { u: round1(ctMidU - 22), v: round1(ct.vMax + 3.2), axis: 'u', facing: -1 },
      { u: round1(ctMidU + 22), v: round1(ct.vMax + 3.2), axis: 'u', facing: -1 },
      { u: round1(ct.uMin - 3.2), v: round1(ctMidV - 20), axis: 'v', facing: 1 },
      { u: round1(ct.uMin - 3.2), v: round1(ctMidV + 20), axis: 'v', facing: 1 },
      ...(ct.secondaryDeck
        ? [
            {
              u: round1((ct.secondaryDeck.uMin + ct.secondaryDeck.uMax) * 0.5),
              v: round1(ct.secondaryDeck.vMin - 3.2),
              axis: 'u' as const,
              facing: 1 as const,
            },
            {
              u: round1(ct.secondaryDeck.uMax + 3.2),
              v: round1((ct.secondaryDeck.vMin + ct.secondaryDeck.vMax) * 0.5),
              axis: 'v' as const,
              facing: -1 as const,
            },
          ]
        : []),
    ];
    let cafeBenches = 0;
    for (const bc of cafeBenchSpots) {
      if (cafeBenches >= 8) break;
      const bcBox = { uMin: bc.u - 3.5, uMax: bc.u + 3.5, vMin: bc.v - 3.5, vMax: bc.v + 3.5 };
      if (!isBuildingVisibleInMap(bcBox.uMin, bcBox.uMax, bcBox.vMin, bcBox.vMax, 12)) continue;
      if (raw.some((b) => rectsOverlap(b, bcBox, 3.5))) continue;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, bcBox, 4))) continue;
      if (overlapsAnyBusStop(bcBox, 4)) continue;
      urbanProps.push(makeBenchProp(bc.u, bc.v, bc.axis, bc.facing));
      cafeBenches++;
    }

    // 8–12 decorative trees along the green planters framing the cafe terrace
    let cafeTrees = 0;
    for (let pi = 0; pi < ct.planters.length && cafeTrees < 12; pi++) {
      const pl = ct.planters[pi];
      const plW = pl.uMax - pl.uMin;
      const plH = pl.vMax - pl.vMin;
      const plAlongU = plW >= plH;
      const span = Math.max(plW, plH);
      const count = Math.max(2, Math.min(4, Math.round(span / 24)));
      const pMidU = (pl.uMin + pl.uMax) * 0.5;
      const pMidV = (pl.vMin + pl.vMax) * 0.5;

      for (let ti = 0; ti < count && cafeTrees < 12; ti++) {
        const f = (ti + 0.5) / count;
        const tu = plAlongU ? round1(pl.uMin + plW * f) : round1(pMidU);
        const tv = plAlongU ? round1(pMidV) : round1(pl.vMin + plH * f);
        const tBox = { uMin: tu - 3.5, uMax: tu + 3.5, vMin: tv - 3.5, vMax: tv + 3.5 };
        if (!isBuildingVisibleInMap(tu - 5, tu + 5, tv - 5, tv + 5, 32)) continue;
        if (raw.some((b) => rectsOverlap(b, tBox, 4))) continue;
        if (parcelLockerSlots.some((s) => rectsOverlap(s, tBox, 5))) continue;
        if (overlapsAnyBusStop(tBox, 5)) continue;
        if (hasNearbySpatialProp(tu, tv, 13)) continue;
        recordSpatialProp(tu, tv);
        const isConifer = cafeTrees % 4 === 2;
        urbanProps.push(
          makeTreeProp(tu, tv, isConifer ? 'conifer' : 'deciduous', isConifer ? 7 : 8, isConifer ? 30 : 27, cafeTrees % 4)
        );
        cafeTrees++;
      }
    }
  }

  // 12. 3D props for all urban block-quarter plazas (no benches on urban plazas/squares/islands;
  //     trees placed symmetrically inside each individual green lawn quadrant/strip):
  //     - 'promenade': symmetrical trees on flanking green strips, 3–4 lamps, 1–2 city bike racks
  //     - 'clinic_gym': 4–5 outdoor gym stations, symmetrical trees in each lawn quadrant, 2–3 lamps
  //     - 'block_square': wooden pergola or 1–2 bike racks, symmetrical trees in all 4 lawn quadrants, 2–4 lamps
  //     - 'green_island': optional glass-and-steel bus shelter along main avenues, symmetrical trees, 1–2 lamps
  const makeBikeRackProp = (u: number, v: number, axis: 'u' | 'v'): UrbanProp3D => {
    const halfU = axis === 'u' ? 7.0 : 3.5;
    const halfV = axis === 'u' ? 3.5 : 7.0;
    const c = isoToCanvas(u, v);
    return {
      propKind: 'bikeRackProp',
      id: `prop_bikerack_${++propSeq}`,
      u: round1(u),
      v: round1(v),
      axis,
      height: 10,
      uMin: round1(u - halfU),
      uMax: round1(u + halfU),
      vMin: round1(v - halfV),
      vMax: round1(v + halfV),
      minX: c.x - 18,
      maxX: c.x + 18,
      minY: c.y - 16,
      maxY: c.y + 10,
    };
  };

  for (let upIdx = 0; upIdx < urbanPlazas.length; upIdx++) {
    const up = urbanPlazas[upIdx];
    const pw = up.uMax - up.uMin;
    const ph = up.vMax - up.vMin;
    const midU = round1((up.uMin + up.uMax) * 0.5);
    const midV = round1((up.vMin + up.vMax) * 0.5);
    const alongU = pw >= ph;

    const placedBoxes: Array<{ uMin: number; uMax: number; vMin: number; vMax: number }> = [];
    const canPlaceLocal = (
      box: { uMin: number; uMax: number; vMin: number; vMax: number },
      visH: number,
      localPad = 2.2
    ): boolean => {
      if (
        box.uMin < up.uMin + 1.5 ||
        box.uMax > up.uMax - 1.5 ||
        box.vMin < up.vMin + 1.5 ||
        box.vMax > up.vMax - 1.5
      ) {
        return false;
      }
      if (!isBuildingVisibleInMap(box.uMin, box.uMax, box.vMin, box.vMax, visH)) return false;
      if (placedBoxes.some((pb) => rectsOverlap(pb, box, localPad))) return false;
      if (raw.some((b) => rectsOverlap(b, box, 3.0))) return false;
      if (parcelLockerSlots.some((s) => rectsOverlap(s, box, 4.0))) return false;
      if (overlapsAnyBusStop(box, 4.0)) return false;
      return true;
    };

    const placeSymmetricalTreesInLawnRect = (
      lawn: { uMin: number; uMax: number; vMin: number; vMax: number },
      opts: {
        quadrantIndex: number;
        outerSignU?: -1 | 1;
        outerSignV?: -1 | 1;
        excludeBox?: { uMin: number; uMax: number; vMin: number; vMax: number };
        excludeCircle?: { u: number; v: number; r: number };
        treeSize?: 'normal' | 'large';
        denseMiniPark?: boolean;
      }
    ) => {
      const lw = lawn.uMax - lawn.uMin;
      const lh = lawn.vMax - lawn.vMin;
      const isDense = Boolean(opts.denseMiniPark);
      const margin = isDense ? 3.6 : 4.5;
      if (lw < margin * 2 + 2 || lh < margin * 2 + 2) return;

      const inU0 = lawn.uMin + margin;
      const inU1 = lawn.uMax - margin;
      const inV0 = lawn.vMin + margin;
      const inV1 = lawn.vMax - margin;
      const inW = inU1 - inU0;
      const inH = inV1 - inV0;
      const maxSide = Math.max(lw, lh);
      const minSide = Math.min(lw, lh);

      const candidates: Array<{ u: number; v: number }> = [];
      const outU = (opts.outerSignU ?? -1) < 0 ? inU0 : inU1;
      const innU = (opts.outerSignU ?? -1) < 0 ? inU1 : inU0;
      const outV = (opts.outerSignV ?? -1) < 0 ? inV0 : inV1;
      const innV = (opts.outerSignV ?? -1) < 0 ? inV1 : inV0;
      const lerpCoord = (a: number, b: number, t: number) => round1(a + (b - a) * t);

      if (maxSide >= 75 && minSide >= 65) {
        // Very large lawn quadrant: symmetrical 3x3 grid (up to 8–9 trees after central circle clip)
        const fracs = [0.14, 0.5, 0.86];
        for (const fu of fracs) {
          for (const fv of fracs) {
            candidates.push({
              u: round1(inU0 + inW * fu),
              v: round1(inV0 + inH * fv),
            });
          }
        }
      } else if (maxSide >= 58 && minSide >= 48) {
        // Large lawn quadrant: symmetrical 3x2 or 2x3 grid depending on longer axis (up to 5–6 trees)
        const fracsLong = [0.15, 0.5, 0.85];
        const fracsShort = [0.22, 0.78];
        const uFracs = lw >= lh ? fracsLong : fracsShort;
        const vFracs = lw >= lh ? fracsShort : fracsLong;
        for (const fu of uFracs) {
          for (const fv of vFracs) {
            candidates.push({
              u: round1(inU0 + inW * fu),
              v: round1(inV0 + inH * fv),
            });
          }
        }
      } else if (maxSide >= 45 && minSide >= 34) {
        // Medium-large lawn quadrant: 2x2 corners ([0.18, 0.82]) + 5th tree in outer zone so 4 remain after circle clip
        const f0 = 0.18;
        const f1 = 0.82;
        candidates.push(
          { u: round1(inU0 + inW * f0), v: round1(inV0 + inH * f0) },
          { u: round1(inU0 + inW * f1), v: round1(inV0 + inH * f0) },
          { u: round1(inU0 + inW * f0), v: round1(inV0 + inH * f1) },
          { u: round1(inU0 + inW * f1), v: round1(inV0 + inH * f1) }
        );
        let fifthPt = { u: lerpCoord(outU, innU, 0.44), v: lerpCoord(outV, innV, 0.44) };
        if (
          opts.excludeCircle &&
          Math.hypot(fifthPt.u - opts.excludeCircle.u, fifthPt.v - opts.excludeCircle.v) <
            opts.excludeCircle.r
        ) {
          fifthPt = { u: lerpCoord(outU, innU, 0.34), v: lerpCoord(outV, innV, 0.34) };
        }
        candidates.push(fifthPt);
      } else if (isDense) {
        if (maxSide >= 28 && minSide >= 22) {
          // Dense symmetrical mini-park quadrant: 3–4 trees hugging the outer edges & mid-lawn around the central circle
          candidates.push(
            { u: lerpCoord(outU, innU, 0.14), v: lerpCoord(outV, innV, 0.14) },
            { u: lerpCoord(outU, innU, 0.15), v: lerpCoord(outV, innV, 0.64) },
            { u: lerpCoord(outU, innU, 0.64), v: lerpCoord(outV, innV, 0.15) }
          );
          let midPt = { u: lerpCoord(outU, innU, 0.48), v: lerpCoord(outV, innV, 0.48) };
          if (
            opts.excludeCircle &&
            Math.hypot(midPt.u - opts.excludeCircle.u, midPt.v - opts.excludeCircle.v) <
              opts.excludeCircle.r
          ) {
            midPt = { u: lerpCoord(outU, innU, 0.36), v: lerpCoord(outV, innV, 0.36) };
          }
          candidates.push(midPt);
        } else if (maxSide >= 20) {
          const fracs = [0.22, 0.78];
          for (const f of fracs) {
            candidates.push(
              lw >= lh
                ? { u: round1(inU0 + inW * f), v: round1((inV0 + inV1) * 0.5) }
                : { u: round1((inU0 + inU1) * 0.5), v: round1(inV0 + inH * f) }
            );
          }
        } else {
          candidates.push({ u: round1((inU0 + inU1) * 0.5), v: round1((inV0 + inV1) * 0.5) });
        }
      } else if (maxSide >= 45) {
        // Elongated lawn strip: 3 evenly spaced symmetrical trees along centerline
        const fracs = [0.16, 0.5, 0.84];
        for (const f of fracs) {
          candidates.push(
            lw >= lh
              ? { u: round1(inU0 + inW * f), v: round1((inV0 + inV1) * 0.5) }
              : { u: round1((inU0 + inU1) * 0.5), v: round1(inV0 + inH * f) }
          );
        }
      } else if (maxSide >= 30 && minSide >= 22) {
        // Medium lawn quadrant (30–44u): 2 symmetrical trees along the longer axis
        const fracs = [0.26, 0.74];
        for (const f of fracs) {
          candidates.push(
            lw >= lh
              ? { u: round1(inU0 + inW * f), v: round1((inV0 + inV1) * 0.5) }
              : { u: round1((inU0 + inU1) * 0.5), v: round1(inV0 + inH * f) }
          );
        }
      } else {
        // Compact lawn quadrant (22–29u): 1 centered tree (nudged outward if central circle reaches center)
        let cu = round1((inU0 + inU1) * 0.5);
        let cv = round1((inV0 + inV1) * 0.5);
        if (
          opts.excludeCircle &&
          Math.hypot(cu - opts.excludeCircle.u, cv - opts.excludeCircle.v) < opts.excludeCircle.r
        ) {
          cu = round1(cu + (opts.outerSignU ?? 0) * Math.min(inW * 0.32, 4.5));
          cv = round1(cv + (opts.outerSignV ?? 0) * Math.min(inH * 0.32, 4.5));
        }
        candidates.push({ u: cu, v: cv });
      }

      const isLargeTree = opts.treeSize === 'large';
      const minSpatialDist = isDense ? 8.2 : 9.0;
      const localPad = isDense ? 1.7 : 1.8;
      for (let ci = 0; ci < candidates.length; ci++) {
        const pt = candidates[ci];
        if (
          opts.excludeCircle &&
          Math.hypot(pt.u - opts.excludeCircle.u, pt.v - opts.excludeCircle.v) < opts.excludeCircle.r
        ) {
          continue;
        }
        const tBox = { uMin: pt.u - 3.0, uMax: pt.u + 3.0, vMin: pt.v - 3.0, vMax: pt.v + 3.0 };
        if (opts.excludeBox && rectsOverlap(opts.excludeBox, tBox, 3.2)) continue;
        if (!canPlaceLocal(tBox, 34, localPad)) continue;
        if (hasNearbySpatialProp(pt.u, pt.v, minSpatialDist)) continue;

        placedBoxes.push(tBox);
        recordSpatialProp(pt.u, pt.v);
        const isConifer = (ci + opts.quadrantIndex) % 3 === 0;
        const crown = isLargeTree ? (isConifer ? 8 : 9) : isConifer ? 7 : 8;
        const height = isLargeTree ? (isConifer ? 32 : 29) : isConifer ? 30 : 27;
        urbanProps.push(
          makeTreeProp(
            pt.u,
            pt.v,
            isConifer ? 'conifer' : 'deciduous',
            crown,
            height,
            (ci + opts.quadrantIndex + upIdx) % 4
          )
        );
      }
    };

    if (up.kind === 'promenade') {
      // 1–2 city bike racks along the cobblestone promenade
      const rackAxis: 'u' | 'v' = alongU ? 'u' : 'v';
      const rackFracs = Math.max(pw, ph) >= 92 ? [0.22, 0.78] : [0.5];
      for (const frac of rackFracs) {
        const ru = alongU ? round1(up.uMin + pw * frac) : midU;
        const rv = alongU ? midV : round1(up.vMin + ph * frac);
        const halfU = rackAxis === 'u' ? 7.0 : 3.5;
        const halfV = rackAxis === 'u' ? 3.5 : 7.0;
        const rBox = { uMin: ru - halfU, uMax: ru + halfU, vMin: rv - halfV, vMax: rv + halfV };
        if (canPlaceLocal(rBox, 14, 2.5)) {
          placedBoxes.push(rBox);
          urbanProps.push(makeBikeRackProp(ru, rv, rackAxis));
        }
      }

      // 3–4 street lamps along the promenade
      const lampSpots = [
        { u: round1(up.uMin + 6), v: round1(up.vMin + 6) },
        { u: round1(up.uMax - 6), v: round1(up.vMin + 6) },
        { u: round1(up.uMin + 6), v: round1(up.vMax - 6) },
        { u: round1(up.uMax - 6), v: round1(up.vMax - 6) },
      ];
      let lampsPlaced = 0;
      for (const lp of lampSpots) {
        if (lampsPlaced >= 4) break;
        const lBox = { uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 };
        if (!canPlaceLocal(lBox, 24, 2.0)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, 22));
        lampsPlaced++;
      }

      // Symmetrical trees along both flanking green strips of the promenade (3–4 per side, mirrored)
      const stripInset = Math.min(14, Math.min(pw, ph) * 0.22);
      const treeCenterInset = Math.max(4.5, stripInset * 0.5);
      const longSpan = Math.max(pw, ph);
      const treeFracs = longSpan >= 92 ? [0.14, 0.38, 0.62, 0.86] : [0.18, 0.5, 0.82];
      for (let ti = 0; ti < treeFracs.length; ti++) {
        const frac = treeFracs[ti];
        const pair = alongU
          ? [
              { u: round1(up.uMin + pw * frac), v: round1(up.vMin + treeCenterInset) },
              { u: round1(up.uMin + pw * frac), v: round1(up.vMax - treeCenterInset) },
            ]
          : [
              { u: round1(up.uMin + treeCenterInset), v: round1(up.vMin + ph * frac) },
              { u: round1(up.uMax - treeCenterInset), v: round1(up.vMin + ph * frac) },
            ];
        for (let sideIdx = 0; sideIdx < pair.length; sideIdx++) {
          const pt = pair[sideIdx];
          const tBox = { uMin: pt.u - 3.0, uMax: pt.u + 3.0, vMin: pt.v - 3.0, vMax: pt.v + 3.0 };
          if (!canPlaceLocal(tBox, 32, 2.4)) continue;
          if (hasNearbySpatialProp(pt.u, pt.v, 10.5)) continue;
          placedBoxes.push(tBox);
          recordSpatialProp(pt.u, pt.v);
          const isConifer = ti % 3 === 1;
          urbanProps.push(
            makeTreeProp(
              pt.u,
              pt.v,
              isConifer ? 'conifer' : 'deciduous',
              isConifer ? 7 : 8,
              isConifer ? 30 : 27,
              (ti + sideIdx + upIdx) % 4
            )
          );
        }
      }
    } else if (up.kind === 'clinic_gym') {
      const gymArea = up.padBox ?? {
        uMin: round1(up.uMin + pw * 0.2),
        uMax: round1(up.uMax - pw * 0.2),
        vMin: round1(up.vMin + ph * 0.2),
        vMax: round1(up.vMax - ph * 0.2),
      };
      const gw = gymArea.uMax - gymArea.uMin;
      const gh = gymArea.vMax - gymArea.vMin;

      // 4–5 outdoor gym stations inside the tartan fitness pad
      const stationSpecs: Array<{
        fu: number;
        fv: number;
        type: 'pullup' | 'elliptical' | 'bench_press' | 'lat_pull';
        height: number;
      }> = [
        { fu: 0.22, fv: 0.26, type: 'pullup', height: 13.5 },
        { fu: 0.78, fv: 0.26, type: 'elliptical', height: 11.5 },
        { fu: 0.22, fv: 0.74, type: 'bench_press', height: 10.5 },
        { fu: 0.78, fv: 0.74, type: 'lat_pull', height: 13.5 },
        { fu: 0.5, fv: 0.5, type: 'elliptical', height: 11.5 },
      ];
      const maxStations = Math.min(gw, gh) >= 24 ? 5 : 4;
      for (let si = 0; si < maxStations; si++) {
        const st = stationSpecs[si];
        const su = round1(gymArea.uMin + gw * st.fu);
        const sv = round1(gymArea.vMin + gh * st.fv);
        const sBox = { uMin: su - 4.2, uMax: su + 4.2, vMin: sv - 3.4, vMax: sv + 3.4 };
        if (!canPlaceLocal(sBox, st.height + 6, 1.5)) continue;
        const c = isoToCanvas(su, sv);
        placedBoxes.push(sBox);
        urbanProps.push({
          propKind: 'outdoorGymStation',
          id: `prop_gym_${++propSeq}`,
          u: su,
          v: sv,
          stationType: st.type,
          height: st.height,
          uMin: round1(sBox.uMin),
          uMax: round1(sBox.uMax),
          vMin: round1(sBox.vMin),
          vMax: round1(sBox.vMax),
          minX: c.x - 16,
          maxX: c.x + 18,
          minY: c.y - st.height - 10,
          maxY: c.y + 10,
        });
      }

      // 2–3 lamps framing the gym pad corners
      const gymLamps = [
        { u: round1(gymArea.uMin - 3.2), v: round1(gymArea.vMin - 3.2) },
        { u: round1(gymArea.uMax + 3.2), v: round1(gymArea.vMin - 3.2) },
        { u: round1(gymArea.uMax + 3.2), v: round1(gymArea.vMax + 3.2) },
      ];
      let gymLampsPlaced = 0;
      for (const lp of gymLamps) {
        if (gymLampsPlaced >= 3) break;
        const lBox = { uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 };
        if (!canPlaceLocal(lBox, 24, 2.0)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, 22));
        gymLampsPlaced++;
      }

      // Symmetrical trees inside each of the 4 green lawn quadrants around the crossing walkways & gym pad
      const hw = 4.25;
      const gymQuadrants: Array<{
        rect: { uMin: number; uMax: number; vMin: number; vMax: number };
        signU: -1 | 1;
        signV: -1 | 1;
      }> = [
        { rect: { uMin: up.uMin, uMax: midU - hw, vMin: up.vMin, vMax: midV - hw }, signU: -1, signV: -1 },
        { rect: { uMin: midU + hw, uMax: up.uMax, vMin: up.vMin, vMax: midV - hw }, signU: 1, signV: -1 },
        { rect: { uMin: up.uMin, uMax: midU - hw, vMin: midV + hw, vMax: up.vMax }, signU: -1, signV: 1 },
        { rect: { uMin: midU + hw, uMax: up.uMax, vMin: midV + hw, vMax: up.vMax }, signU: 1, signV: 1 },
      ];
      for (let qi = 0; qi < gymQuadrants.length; qi++) {
        const qd = gymQuadrants[qi];
        placeSymmetricalTreesInLawnRect(qd.rect, {
          quadrantIndex: qi,
          outerSignU: qd.signU,
          outerSignV: qd.signV,
          excludeBox: gymArea,
          treeSize: 'normal',
        });
      }
    } else if (up.kind === 'block_square' && up.isFencedPark) {
      // Full City-Park-grade fenced square beside the Bus Station (`q_2_4`):
      // wrought-iron perimeter fence with 4 gated entrances, central circular gazebo with steps,
      // perimeter walking loop, central & entrance lamps, benches, and rich mixed trees.
      const minDim = Math.min(pw, ph);
      const fenceInset = 2.0;
      const fu0 = round1(up.uMin + fenceInset);
      const fu1 = round1(up.uMax - fenceInset);
      const fv0 = round1(up.vMin + fenceInset);
      const fv1 = round1(up.vMax - fenceInset);
      const fenceHeight = 15;
      const gatePostHeight = 17;
      const crossPathWidth = 10;
      const entranceHalfWidth = 7.5; // 15u wide open entrance matching the 10u cross path
      const loopInset = Math.min(20, Math.max(10, minDim * 0.14));
      const loopPathWidth = minDim >= 110 ? 8.5 : 7.0;
      const centerR = Math.max(22, Math.min(34, minDim * 0.22));

      // 1. Wrought-iron perimeter fence (identical style & span subdivision to q_2_2 City Park)
      const addFencedSquarePost = (u: number, v: number, isGatePost: boolean) => {
        const c = isoToCanvas(u, v);
        const h = isGatePost ? gatePostHeight : fenceHeight + 1;
        urbanProps.push({
          propKind: 'parkFencePost',
          id: `park_fpost_${++propSeq}`,
          u: round1(u),
          v: round1(v),
          height: h,
          isGatePost,
          uMin: round1(u - 0.9),
          uMax: round1(u + 0.9),
          vMin: round1(v - 0.9),
          vMax: round1(v + 0.9),
          minX: c.x - 5,
          maxX: c.x + 7,
          minY: c.y - h - 4,
          maxY: c.y + 4,
        });
      };

      const addFencedSquareSpan = (
        axis: 'u' | 'v',
        fixedCoord: number,
        fromCoord: number,
        toCoord: number,
        startIsGate: boolean,
        endIsGate: boolean,
        skipStartCorner = false,
        skipEndCorner = false
      ) => {
        const spanLen = toCoord - fromCoord;
        if (spanLen < 4) return;
        const segCount = Math.max(1, Math.round(spanLen / 20));
        const step = spanLen / segCount;

        const segActive: boolean[] = new Array(segCount);
        for (let i = 0; i < segCount; i++) {
          const a = fromCoord + i * step;
          const b = fromCoord + (i + 1) * step;
          const u1 = axis === 'u' ? a : fixedCoord;
          const v1 = axis === 'u' ? fixedCoord : a;
          const u2 = axis === 'u' ? b : fixedCoord;
          const v2 = axis === 'u' ? fixedCoord : b;
          const segBox = {
            uMin: Math.min(u1, u2) - 0.6,
            uMax: Math.max(u1, u2) + 0.6,
            vMin: Math.min(v1, v2) - 0.6,
            vMax: Math.max(v1, v2) + 0.6,
          };
          segActive[i] = !overlapsAnyBusStop(segBox, 3.5);
        }

        for (let i = 0; i <= segCount; i++) {
          if (i === 0 && skipStartCorner) continue;
          if (i === segCount && skipEndCorner) continue;
          const hasPrev = i > 0 && segActive[i - 1];
          const hasNext = i < segCount && segActive[i];
          if (!hasPrev && !hasNext) continue;
          const pos = fromCoord + i * step;
          const bordersBusGap =
            (i > 0 && !segActive[i - 1]) || (i < segCount && !segActive[i]);
          const isGate =
            (i === 0 && startIsGate) || (i === segCount && endIsGate) || bordersBusGap;
          if (axis === 'u') {
            addFencedSquarePost(pos, fixedCoord, isGate);
          } else {
            addFencedSquarePost(fixedCoord, pos, isGate);
          }
        }
        for (let i = 0; i < segCount; i++) {
          if (!segActive[i]) continue;
          const a = fromCoord + i * step;
          const b = fromCoord + (i + 1) * step;
          const u1 = axis === 'u' ? a : fixedCoord;
          const v1 = axis === 'u' ? fixedCoord : a;
          const u2 = axis === 'u' ? b : fixedCoord;
          const v2 = axis === 'u' ? fixedCoord : b;
          const p1 = isoToCanvas(u1, v1);
          const p2 = isoToCanvas(u2, v2);
          urbanProps.push({
            propKind: 'parkFenceSegment',
            id: `park_fseg_${++propSeq}`,
            u1: round1(u1),
            v1: round1(v1),
            u2: round1(u2),
            v2: round1(v2),
            axis,
            height: fenceHeight,
            uMin: round1(Math.min(u1, u2) - 0.6),
            uMax: round1(Math.max(u1, u2) + 0.6),
            vMin: round1(Math.min(v1, v2) - 0.6),
            vMax: round1(Math.max(v1, v2) + 0.6),
            minX: Math.min(p1.x, p2.x) - 3,
            maxX: Math.max(p1.x, p2.x) + 6,
            minY: Math.min(p1.y, p2.y) - fenceHeight - 4,
            maxY: Math.max(p1.y, p2.y) + 4,
          });
        }
      };

      // 4 perimeter sides split cleanly at the 4 crossing-walkway entrances
      addFencedSquareSpan('u', fv0, fu0, midU - entranceHalfWidth, false, true);
      addFencedSquareSpan('u', fv0, midU + entranceHalfWidth, fu1, true, false);
      addFencedSquareSpan('u', fv1, fu0, midU - entranceHalfWidth, false, true);
      addFencedSquareSpan('u', fv1, midU + entranceHalfWidth, fu1, true, false);
      addFencedSquareSpan('v', fu0, fv0, midV - entranceHalfWidth, false, true, true, false);
      addFencedSquareSpan('v', fu0, midV + entranceHalfWidth, fv1, true, false, false, true);
      addFencedSquareSpan('v', fu1, fv0, midV - entranceHalfWidth, false, true, true, false);
      addFencedSquareSpan('v', fu1, midV + entranceHalfWidth, fv1, true, false, false, true);

      // 2. Central circular roofed park gazebo with entry steps (`radius: 14`, `height: 28`)
      if (up.hasGazebo) {
        const gazeboR = 14;
        const gazeboH = 28;
        const gBox = {
          uMin: round1(midU - gazeboR),
          uMax: round1(midU + gazeboR),
          vMin: round1(midV - gazeboR),
          vMax: round1(midV + gazeboR),
        };
        const gc = isoToCanvas(midU, midV);
        placedBoxes.push(gBox);
        urbanProps.push({
          propKind: 'parkGazebo',
          id: `prop_gazebo_${++propSeq}`,
          u: midU,
          v: midV,
          radius: gazeboR,
          height: gazeboH,
          uMin: gBox.uMin,
          uMax: gBox.uMax,
          vMin: gBox.vMin,
          vMax: gBox.vMax,
          minX: gc.x - 32,
          maxX: gc.x + 36,
          minY: gc.y - gazeboH - 20,
          maxY: gc.y + 22,
        });
      }

      // 3. Park street lamps: 4 diagonal lamps framing the central gazebo plaza + entrance lamps
      const plazaLampDist = Math.max(19.5, centerR - 2.0);
      const centralLamps = [
        { u: round1(midU - plazaLampDist * 0.72), v: round1(midV - plazaLampDist * 0.72), h: 25 },
        { u: round1(midU + plazaLampDist * 0.72), v: round1(midV - plazaLampDist * 0.72), h: 25 },
        { u: round1(midU - plazaLampDist * 0.72), v: round1(midV + plazaLampDist * 0.72), h: 25 },
        { u: round1(midU + plazaLampDist * 0.72), v: round1(midV + plazaLampDist * 0.72), h: 25 },
      ];
      for (const lp of centralLamps) {
        const lBox = { uMin: lp.u - 1.8, uMax: lp.u + 1.8, vMin: lp.v - 1.8, vMax: lp.v + 1.8 };
        if (!canPlaceLocal(lBox, 26, 1.5)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, lp.h));
      }

      const lampGateOff = entranceHalfWidth + 3.0;
      const entranceLamps = [
        { u: round1(midU - lampGateOff), v: round1(fv0 + 3.8) },
        { u: round1(midU + lampGateOff), v: round1(fv0 + 3.8) },
        { u: round1(midU - lampGateOff), v: round1(fv1 - 3.8) },
        { u: round1(midU + lampGateOff), v: round1(fv1 - 3.8) },
        { u: round1(fu0 + 3.8), v: round1(midV - lampGateOff) },
        { u: round1(fu0 + 3.8), v: round1(midV + lampGateOff) },
        { u: round1(fu1 - 3.8), v: round1(midV - lampGateOff) },
        { u: round1(fu1 - 3.8), v: round1(midV + lampGateOff) },
      ];
      for (const lp of entranceLamps) {
        const lBox = { uMin: lp.u - 1.8, uMax: lp.u + 1.8, vMin: lp.v - 1.8, vMax: lp.v + 1.8 };
        if (!canPlaceLocal(lBox, 25, 1.8)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, 23));
      }

      // 4. Park benches: 4 facing inward around the gazebo plaza (offset clear of walkway/step axes)
      //    plus 2–4 benches along the main crossing avenues
      const rimDist = round1(Math.max(18.5, centerR - 2.6));
      const rimShift = round1(Math.min(11.5, Math.max(8.5, centerR * 0.34)));
      const parkBenches: Array<{ u: number; v: number; axis: 'u' | 'v'; facing: 1 | -1 }> = [
        { u: round1(midU - rimShift), v: round1(midV - rimDist), axis: 'u', facing: 1 },
        { u: round1(midU + rimShift), v: round1(midV + rimDist), axis: 'u', facing: -1 },
        { u: round1(midU - rimDist), v: round1(midV + rimShift), axis: 'v', facing: 1 },
        { u: round1(midU + rimDist), v: round1(midV - rimShift), axis: 'v', facing: -1 },
      ];

      const loopU0 = up.uMin + loopInset;
      const loopU1 = up.uMax - loopInset;
      const loopV0 = up.vMin + loopInset;
      const loopV1 = up.vMax - loopInset;
      const innerLoopU0 = loopU0 + loopPathWidth * 0.5;
      const innerLoopU1 = loopU1 - loopPathWidth * 0.5;
      const innerLoopV0 = loopV0 + loopPathWidth * 0.5;
      const innerLoopV1 = loopV1 - loopPathWidth * 0.5;

      const aveBenchOff = crossPathWidth * 0.5 + 3.4;
      if (midU - centerR - innerLoopU0 >= 14) {
        const midULeft = round1((innerLoopU0 + (midU - centerR)) * 0.5);
        parkBenches.push({ u: midULeft, v: round1(midV + aveBenchOff), axis: 'u', facing: -1 });
      }
      if (innerLoopU1 - (midU + centerR) >= 14) {
        const midURight = round1(((midU + centerR) + innerLoopU1) * 0.5);
        parkBenches.push({ u: midURight, v: round1(midV - aveBenchOff), axis: 'u', facing: 1 });
      }
      if (midV - centerR - innerLoopV0 >= 14) {
        const midVTop = round1((innerLoopV0 + (midV - centerR)) * 0.5);
        parkBenches.push({ u: round1(midU - aveBenchOff), v: midVTop, axis: 'v', facing: 1 });
      }
      if (innerLoopV1 - (midV + centerR) >= 14) {
        const midVBot = round1(((midV + centerR) + innerLoopV1) * 0.5);
        parkBenches.push({ u: round1(midU + aveBenchOff), v: midVBot, axis: 'v', facing: -1 });
      }

      for (const bc of parkBenches) {
        const halfU = bc.axis === 'u' ? 3.8 : 1.7;
        const halfV = bc.axis === 'u' ? 1.7 : 3.8;
        const bBox = {
          uMin: round1(bc.u - halfU),
          uMax: round1(bc.u + halfU),
          vMin: round1(bc.v - halfV),
          vMax: round1(bc.v + halfV),
        };
        if (!canPlaceLocal(bBox, 10, 1.4)) continue;
        placedBoxes.push(bBox);
        urbanProps.push(makeBenchProp(bc.u, bc.v, bc.axis, bc.facing));
      }

      // 5. Lush mixed deciduous & conifer trees across all 4 lawn quadrants
      //    (strictly clear of fence, perimeter loop, crossing paths, central plaza, lamps & benches)
      const isPointOnFencedParkPath = (u: number, v: number, pad: number): boolean => {
        if (Math.hypot(u - midU, v - midV) < centerR + pad) return true;
        if (Math.abs(u - midU) < crossPathWidth * 0.5 + pad) return true;
        if (Math.abs(v - midV) < crossPathWidth * 0.5 + pad) return true;
        const halfLoop = loopPathWidth * 0.5 + pad;
        const inOuterU = u >= loopU0 - halfLoop && u <= loopU1 + halfLoop;
        const inOuterV = v >= loopV0 - halfLoop && v <= loopV1 + halfLoop;
        if (inOuterU && (Math.abs(v - loopV0) < halfLoop || Math.abs(v - loopV1) < halfLoop)) return true;
        if (inOuterV && (Math.abs(u - loopU0) < halfLoop || Math.abs(u - loopU1) < halfLoop)) return true;
        return false;
      };

      let fpSeed = 734921;
      const nextFpRand = () => {
        fpSeed = (fpSeed * 1664525 + 1013904223) >>> 0;
        return fpSeed / 4294967296;
      };
      const placedFencedParkTrees: Array<{ u: number; v: number }> = [];
      const fpTreeMargin = fenceInset + 6.5;
      const fpTreeStep = minDim >= 170 ? 20 : 15;
      const fpMinTreeSpacing = minDim >= 170 ? 18.5 : 14.5;

      for (let u = up.uMin + fpTreeMargin; u <= up.uMax - fpTreeMargin; u += fpTreeStep) {
        for (let v = up.vMin + fpTreeMargin; v <= up.vMax - fpTreeMargin; v += fpTreeStep) {
          const ju = round1(u + (nextFpRand() - 0.5) * (fpTreeStep * 0.42));
          const jv = round1(v + (nextFpRand() - 0.5) * (fpTreeStep * 0.42));
          if (
            ju < up.uMin + fpTreeMargin ||
            ju > up.uMax - fpTreeMargin ||
            jv < up.vMin + fpTreeMargin ||
            jv > up.vMax - fpTreeMargin
          ) {
            continue;
          }
          if (isPointOnFencedParkPath(ju, jv, 5.2)) continue;
          if (placedFencedParkTrees.some((t) => Math.hypot(t.u - ju, t.v - jv) < fpMinTreeSpacing)) {
            continue;
          }
          // Skip ~22% for airy natural park glades
          if (nextFpRand() < 0.22) continue;

          const tBox = { uMin: ju - 3.0, uMax: ju + 3.0, vMin: jv - 3.0, vMax: jv + 3.0 };
          if (!canPlaceLocal(tBox, 36, 1.8)) continue;
          if (hasNearbySpatialProp(ju, jv, 11.5)) continue;

          const isConifer = nextFpRand() < 0.34;
          const crownRadius = isConifer ? 7.5 + nextFpRand() * 2.2 : 8.2 + nextFpRand() * 2.8;
          const height = isConifer ? 31 + nextFpRand() * 9 : 28 + nextFpRand() * 10;
          const variant = Math.floor(nextFpRand() * 4);
          placedBoxes.push(tBox);
          placedFencedParkTrees.push({ u: ju, v: jv });
          recordSpatialProp(ju, jv);
          urbanProps.push(
            makeTreeProp(ju, jv, isConifer ? 'conifer' : 'deciduous', crownRadius, height, variant)
          );
        }
      }
    } else if (up.kind === 'block_square') {
      const centerR = Math.min(pw, ph) * 0.2;

      // Central wooden pergola OR 1–2 city bike racks
      if (up.hasPergola) {
        const pW = 18;
        const pD = 14;
        const pBox = {
          uMin: round1(midU - pW * 0.5),
          uMax: round1(midU + pW * 0.5),
          vMin: round1(midV - pD * 0.5),
          vMax: round1(midV + pD * 0.5),
        };
        if (canPlaceLocal(pBox, 20, 2.0)) {
          const c = isoToCanvas(midU, midV);
          placedBoxes.push(pBox);
          urbanProps.push({
            propKind: 'woodenPergola',
            id: `prop_pergola_${++propSeq}`,
            u: midU,
            v: midV,
            width: pW,
            depth: pD,
            height: 15,
            uMin: pBox.uMin,
            uMax: pBox.uMax,
            vMin: pBox.vMin,
            vMax: pBox.vMax,
            minX: c.x - 26,
            maxX: c.x + 28,
            minY: c.y - 28,
            maxY: c.y + 16,
          });
        }
      } else {
        const rackSpots = [
          { u: round1(midU - 12), v: round1(midV - 9), axis: 'u' as const },
          { u: round1(midU + 12), v: round1(midV + 9), axis: 'u' as const },
        ];
        for (const rs of rackSpots) {
          const rBox = { uMin: rs.u - 7, uMax: rs.u + 7, vMin: rs.v - 3.5, vMax: rs.v + 3.5 };
          if (!canPlaceLocal(rBox, 14, 2.5)) continue;
          placedBoxes.push(rBox);
          urbanProps.push(makeBikeRackProp(rs.u, rs.v, rs.axis));
        }
      }

      // 2–4 street lamps around the central stone plaza
      const lampOff = Math.max(9, Math.min(18, centerR + 2));
      const sqLamps = [
        { u: round1(midU - lampOff), v: round1(midV - lampOff) },
        { u: round1(midU + lampOff), v: round1(midV - lampOff) },
        { u: round1(midU - lampOff), v: round1(midV + lampOff) },
        { u: round1(midU + lampOff), v: round1(midV + lampOff) },
      ];
      let sqLampsPlaced = 0;
      for (const lp of sqLamps) {
        if (sqLampsPlaced >= 4) break;
        const lBox = { uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 };
        if (!canPlaceLocal(lBox, 24, 2.0)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, 22));
        sqLampsPlaced++;
      }

      // 4 symmetrical benches around the rim of the central circular stone plaza facing inward
      const benchDist = round1(Math.max(12.8, centerR - 1.6));
      const sqBenches: Array<{ u: number; v: number; axis: 'u' | 'v'; facing: 1 | -1 }> = [
        { u: midU, v: round1(midV - benchDist), axis: 'u', facing: 1 },
        { u: midU, v: round1(midV + benchDist), axis: 'u', facing: -1 },
        { u: round1(midU - benchDist), v: midV, axis: 'v', facing: 1 },
        { u: round1(midU + benchDist), v: midV, axis: 'v', facing: -1 },
      ];
      for (const bc of sqBenches) {
        const halfU = bc.axis === 'u' ? 3.8 : 1.7;
        const halfV = bc.axis === 'u' ? 1.7 : 3.8;
        const bBox = {
          uMin: round1(bc.u - halfU),
          uMax: round1(bc.u + halfU),
          vMin: round1(bc.v - halfV),
          vMax: round1(bc.v + halfV),
        };
        if (!canPlaceLocal(bBox, 10, 1.4)) continue;
        placedBoxes.push(bBox);
        urbanProps.push(makeBenchProp(bc.u, bc.v, bc.axis, bc.facing));
      }

      // Symmetrical dense trees (3–4 per quadrant -> 12–16 total) inside EACH of the 4 green lawn quadrants
      // (pathW = 10 -> half-width 5u, central stone circle radius = centerR)
      const hw = 5.0;
      const sqQuadrants: Array<{
        rect: { uMin: number; uMax: number; vMin: number; vMax: number };
        signU: -1 | 1;
        signV: -1 | 1;
      }> = [
        { rect: { uMin: up.uMin, uMax: midU - hw, vMin: up.vMin, vMax: midV - hw }, signU: -1, signV: -1 },
        { rect: { uMin: midU + hw, uMax: up.uMax, vMin: up.vMin, vMax: midV - hw }, signU: 1, signV: -1 },
        { rect: { uMin: up.uMin, uMax: midU - hw, vMin: midV + hw, vMax: up.vMax }, signU: -1, signV: 1 },
        { rect: { uMin: midU + hw, uMax: up.uMax, vMin: midV + hw, vMax: up.vMax }, signU: 1, signV: 1 },
      ];
      for (let qi = 0; qi < sqQuadrants.length; qi++) {
        const qd = sqQuadrants[qi];
        placeSymmetricalTreesInLawnRect(qd.rect, {
          quadrantIndex: qi,
          outerSignU: qd.signU,
          outerSignV: qd.signV,
          excludeCircle: { u: midU, v: midV, r: centerR + 4.0 },
          treeSize: 'large',
          denseMiniPark: true,
        });
      }
    } else {
      // 'green_island': medium urban greenery island with trees and lamps
      const turfLawn = {
        uMin: round1(up.uMin + 2.4),
        uMax: round1(up.uMax - 2.4),
        vMin: round1(up.vMin + 2.4),
        vMax: round1(up.vMax - 2.4),
      };

      // 1–2 street lamps
      const islLamps = [
        { u: round1(up.uMin + 5), v: round1(up.vMin + 5) },
        { u: round1(up.uMax - 5), v: round1(up.vMax - 5) },
      ];
      let islLampsPlaced = 0;
      for (const lp of islLamps) {
        if (islLampsPlaced >= 2) break;
        const lBox = { uMin: lp.u - 2, uMax: lp.u + 2, vMin: lp.v - 2, vMax: lp.v + 2 };
        if (!canPlaceLocal(lBox, 24, 2.0)) continue;
        placedBoxes.push(lBox);
        urbanProps.push(makeLampProp(lp.u, lp.v, 22));
        islLampsPlaced++;
      }

      // Symmetrical trees inside the green island turf
      placeSymmetricalTreesInLawnRect(turfLawn, {
        quadrantIndex: upIdx % 4,
        treeSize: 'normal',
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2K. FIZYCZNE LATARNIE ULICZNE 3D NA CHODNIKACH, RONDACH I PRZY STREFIE BAZY
  //     Deterministic sidewalk poles with overhanging arms pointing toward asphalt
  // ---------------------------------------------------------------------------
  {
    const makeStreetLampProp = (
      u: number,
      v: number,
      height: number,
      rawArmDirU: number,
      rawArmDirV: number,
      isAvenue: boolean
    ): Extract<UrbanProp3D, { propKind: 'streetLamp' }> => {
      const len = Math.hypot(rawArmDirU, rawArmDirV) || 1;
      const armDirU = Math.round((rawArmDirU / len) * 1000) / 1000;
      const armDirV = Math.round((rawArmDirV / len) * 1000) / 1000;
      const armReach = isAvenue ? 11 : 9.5;
      const basePt = isoToCanvas(u, v);
      const tipGround = isoToCanvas(u + armDirU * armReach, v + armDirV * armReach);
      const ru = round1(u);
      const rv = round1(v);
      return {
        propKind: 'streetLamp',
        id: `prop_street_lamp_${++propSeq}`,
        u: ru,
        v: rv,
        height,
        armDirU,
        armDirV,
        isAvenue,
        uMin: round1(ru - 1.1),
        uMax: round1(ru + 1.1),
        vMin: round1(rv - 1.1),
        vMax: round1(rv + 1.1),
        minX: Math.min(basePt.x, tipGround.x) - 10,
        maxX: Math.max(basePt.x, tipGround.x) + 12,
        minY: Math.min(basePt.y, tipGround.y) - height - 10,
        maxY: Math.max(basePt.y, tipGround.y) + 6,
      };
    };

    // Derive street intersections directly from U_STREETS x V_STREETS (zero circular imports)
    const streetIntersections: Array<{ u: number; v: number }> = [];
    for (let ui = 0; ui < U_STREETS.length; ui++) {
      const us = U_STREETS[ui];
      for (let vi = 0; vi < V_STREETS.length; vi++) {
        const vs = V_STREETS[vi];
        if (streetCoversValue(us, vs.coord, 12) && streetCoversValue(vs, us.coord, 12)) {
          streetIntersections.push({ u: us.coord, v: vs.coord });
        }
      }
    }

    // Gas station price pylon anchors (kept synchronized with GAS_STATION_PRICE_PYLONS)
    const gasStationPylons: ReadonlyArray<{ u: number; v: number }> = [
      { u: -936, v: 414 },
      { u: 164, v: -686 },
    ];

    // Max Tier 4 Base building bounds so warehouse upgrades never collide with Base yard lamps
    const baseMaxBuilding = getBaseBuildingSpec(4);

    // Pre-extract existing prop anchor points & fence segments for O(N) exclusion checks
    const existingPropPoints: Array<{ u: number; v: number }> = [];
    const existingFenceSegments: Array<{ u1: number; v1: number; u2: number; v2: number }> = [];
    for (let i = 0; i < urbanProps.length; i++) {
      const ep = urbanProps[i];
      if (ep.propKind === 'parkFenceSegment' || ep.propKind === 'sportsMeshFenceSegment') {
        existingFenceSegments.push({ u1: ep.u1, v1: ep.v1, u2: ep.u2, v2: ep.v2 });
      } else {
        existingPropPoints.push({ u: ep.u, v: ep.v });
      }
    }

    const placedStreetLamps: Array<{ u: number; v: number }> = [];

    const pointInRect = (
      u: number,
      v: number,
      rect: { uMin: number; uMax: number; vMin: number; vMax: number },
      pad: number
    ): boolean =>
      u >= rect.uMin - pad &&
      u <= rect.uMax + pad &&
      v >= rect.vMin - pad &&
      v <= rect.vMax + pad;

    const pointToSegDist = (
      u: number,
      v: number,
      u1: number,
      v1: number,
      u2: number,
      v2: number
    ): number => {
      const du = u2 - u1;
      const dv = v2 - v1;
      const lenSq = du * du + dv * dv;
      if (lenSq < 1e-6) return Math.hypot(u - u1, v - v1);
      const t = Math.max(0, Math.min(1, ((u - u1) * du + (v - v1) * dv) / lenSq));
      return Math.hypot(u - (u1 + t * du), v - (v1 + t * dv));
    };

    const canPlaceStreetLamp = (
      u: number,
      v: number,
      opts?: {
        ignoreStreetId?: string;
        allowRoundaboutRim?: boolean;
        skipIntersectionCheck?: boolean;
        minLampSpacing?: number;
      }
    ): boolean => {
      const screenPt = isoToCanvas(u, v);
      if (!isPointInsideMap(screenPt, 22)) return false;

      // 1. Roundabouts clearance
      for (let i = 0; i < ROUNDABOUTS.length; i++) {
        const rb = ROUNDABOUTS[i];
        const d = Math.hypot(u - rb.u, v - rb.v);
        if (opts?.allowRoundaboutRim) {
          if (d < rb.outerAsphaltRadius + 2.0) return false;
        } else if (d < rb.outerSidewalkRadius + 18) {
          return false;
        }
      }

      // 2. Street intersections & crosswalks clearance (±44u)
      if (!opts?.skipIntersectionCheck) {
        for (let i = 0; i < streetIntersections.length; i++) {
          const ix = streetIntersections[i];
          if (Math.abs(u - ix.u) < 44 && Math.abs(v - ix.v) < 44) {
            return false;
          }
        }
      }

      // 3. Other public streets asphalt clearance
      for (let i = 0; i < ALL_STREETS.length; i++) {
        const st = ALL_STREETS[i];
        if (opts?.ignoreStreetId && st.id === opts.ignoreStreetId) continue;
        const perp = st.axis === 'u' ? u : v;
        const along = st.axis === 'u' ? v : u;
        if (Math.abs(perp - st.coord) < st.asphaltWidth * 0.5 + 6.5 && streetCoversValue(st, along, 10)) {
          return false;
        }
      }

      // 4. Residential access road mouths & corridors
      for (let i = 0; i < RESIDENTIAL_ACCESS_ROADS.length; i++) {
        const ar = RESIDENTIAL_ACCESS_ROADS[i];
        const perp = ar.axis === 'u' ? u : v;
        const along = ar.axis === 'u' ? v : u;
        const arMin = Math.min(ar.startCoord, ar.endCoord);
        const arMax = Math.max(ar.startCoord, ar.endCoord);
        if (
          Math.abs(perp - ar.coord) < ar.asphaltWidth * 0.5 + 8.5 &&
          along >= arMin - 12 &&
          along <= arMax + 12
        ) {
          return false;
        }
      }

      // 5. Buildings (including max Tier 4 Base footprint)
      if (pointInRect(u, v, baseMaxBuilding, 3.5)) return false;
      for (let i = 0; i < raw.length; i++) {
        if (pointInRect(u, v, raw[i], 4.5)) return false;
      }

      // 6. House yard fences
      for (let i = 0; i < houseYards.length; i++) {
        if (pointInRect(u, v, houseYards[i], 4.0)) return false;
      }

      // 7. Parking lots & parking driveways
      for (let i = 0; i < parkingLots.length; i++) {
        const lot = parkingLots[i];
        if (pointInRect(u, v, lot, 3.5)) return false;
        if (pointInRect(u, v, lot.accessDriveway, 7.5)) return false;
      }

      // 8. Dedicated delivery zones & driveways
      for (let i = 0; i < deliveryZones.length; i++) {
        const dz = deliveryZones[i];
        if (pointInRect(u, v, dz.bay, 4.0)) return false;
        if (pointInRect(u, v, dz.driveway, 7.5)) return false;
      }

      // 9. Service facilities (mechanic & gas stations) yards & driveways
      for (let i = 0; i < serviceFacilities.length; i++) {
        const sf = serviceFacilities[i];
        if (pointInRect(u, v, sf.yard, 4.0)) return false;
        if (pointInRect(u, v, sf.driveway, 8.0)) return false;
      }

      // 10. Bus station entry & exit driveways
      if (pointInRect(u, v, BUS_STATION.entryDriveway, 8.0)) return false;
      if (pointInRect(u, v, BUS_STATION.exitDriveway, 8.0)) return false;

      // 11. Garage driveways
      for (let i = 0; i < garageDriveways.length; i++) {
        if (pointInRect(u, v, garageDriveways[i], 6.0)) return false;
      }

      // 12. QuickBox parcel locker slots & courier bays/driveways
      for (let i = 0; i < parcelLockerSlots.length; i++) {
        const slot = parcelLockerSlots[i];
        if (pointInRect(u, v, slot, 5.5)) return false;
        if (pointInRect(u, v, slot.driveway, 7.5)) return false;
      }

      // 13. Base driveway mouth & corridor (unless placing dedicated Base yard lamps)
      if (!opts?.skipIntersectionCheck) {
        if (
          u >= -6 &&
          u <= BASE_DEPOT.u + 16 &&
          Math.abs(v - BASE_DEPOT.exitV) < BASE_DEPOT.drivewayAsphaltWidth * 0.5 + 8.5
        ) {
          return false;
        }
      }

      // 14. Gas station price pylons
      for (let i = 0; i < gasStationPylons.length; i++) {
        const p = gasStationPylons[i];
        if (Math.hypot(u - p.u, v - p.v) < 18) return false;
      }

      // 14b. Bus stop bays, tapers & shelter platforms (8u clearance)
      for (let i = 0; i < busStops.length; i++) {
        if (pointInRect(u, v, busStops[i].exclusionRect, 8.0)) return false;
      }

      // 15. Existing urban props (trees, benches, park lamps, gazebos, etc. — min 14u clearance)
      for (let i = 0; i < existingPropPoints.length; i++) {
        const ep = existingPropPoints[i];
        if (Math.hypot(u - ep.u, v - ep.v) < 14) return false;
      }
      for (let i = 0; i < existingFenceSegments.length; i++) {
        const fs = existingFenceSegments[i];
        if (pointToSegDist(u, v, fs.u1, fs.v1, fs.u2, fs.v2) < 5.5) return false;
      }

      // 16. Spacing between street lamps themselves
      const minSpacing = opts?.minLampSpacing ?? 40;
      for (let i = 0; i < placedStreetLamps.length; i++) {
        const lp = placedStreetLamps[i];
        if (Math.hypot(u - lp.u, v - lp.v) < minSpacing) return false;
      }

      return true;
    };

    const pushStreetLamp = (
      u: number,
      v: number,
      height: number,
      armDirU: number,
      armDirV: number,
      isAvenue: boolean
    ) => {
      placedStreetLamps.push({ u, v });
      urbanProps.push(makeStreetLampProp(u, v, height, armDirU, armDirV, isAvenue));
    };

    // Pass A: Schematic global-axis rhythm along U_STREETS & V_STREETS
    //   - Avenues: alternating every 70u globally (140u per sidewalk side)
    //   - Local streets: alternating every 140u globally
    //   - Obstacle avoidance: try 0, -16, +16 along sidewalk before skipping a slot
    const streetList = [...U_STREETS, ...V_STREETS];
    const alongNudges: readonly number[] = [0, -16, 16];
    for (let si = 0; si < streetList.length; si++) {
      const street = streetList[si];
      const isAvenue = street.kind === 'avenue';
      const step = isAvenue ? 70 : 140;
      const height = isAvenue ? 24 : 20;
      const sideOffset = street.asphaltWidth * 0.5 + 3.2;

      for (let sp = 0; sp < street.spans.length; sp++) {
        const [sMin, sMax] = street.spans[sp];
        const startSlot = Math.ceil(sMin / step);
        const endSlot = Math.floor(sMax / step);

        for (let slot = startSlot; slot <= endSlot; slot++) {
          const baseAlong = slot * step;
          const sideSign: 1 | -1 = (slot & 1) === 0 ? 1 : -1;
          const armDirU = street.axis === 'u' ? -sideSign : 0;
          const armDirV = street.axis === 'v' ? -sideSign : 0;

          for (let ni = 0; ni < alongNudges.length; ni++) {
            const along = baseAlong + alongNudges[ni];
            if (along < sMin + 12 || along > sMax - 12) continue;

            const u = street.axis === 'u' ? street.coord + sideSign * sideOffset : along;
            const v = street.axis === 'u' ? along : street.coord + sideSign * sideOffset;
            if (!canPlaceStreetLamp(u, v, { ignoreStreetId: street.id })) continue;

            pushStreetLamp(u, v, height, armDirU, armDirV, isAvenue);
            break;
          }
        }
      }
    }

    // Pass B: Exactly 4 symmetrical lamps on the outer sidewalk rim of each roundabout
    const roundaboutAngles = [
      Math.PI * 0.25,
      Math.PI * 0.75,
      Math.PI * 1.25,
      Math.PI * 1.75,
    ];
    for (let ri = 0; ri < ROUNDABOUTS.length; ri++) {
      const rb = ROUNDABOUTS[ri];
      const rDist = rb.outerAsphaltRadius + 3.6;
      for (let k = 0; k < roundaboutAngles.length; k++) {
        const a = roundaboutAngles[k];
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        const u = rb.u + cosA * rDist;
        const v = rb.v + sinA * rDist;
        if (!canPlaceStreetLamp(u, v, { allowRoundaboutRim: true, skipIntersectionCheck: true })) {
          continue;
        }
        pushStreetLamp(u, v, 24, -cosA, -sinA, true);
      }
    }

    // Pass C: 2 physical Base yard lamps framing the loading zone & driveway approach
    // (positioned beside the Base front corner & driveway edge — never in empty concrete or vehicle paths)
    const baseYardLampSpecs: ReadonlyArray<{
      u: number;
      v: number;
      armDirU: number;
      armDirV: number;
      height: number;
    }> = [
      // Lamp beside the +v edge of the loading zone, shining directly onto loadingZone (stopU ~ 200, stopV = -935)
      { u: 200, v: -910, armDirU: 0, armDirV: -1, height: 22 },
      // Lamp beside the -v edge of the Base driveway entrance, shining onto driveway & loading approach
      { u: 166, v: -955, armDirU: 0, armDirV: 1, height: 22 },
    ];
    for (let bi = 0; bi < baseYardLampSpecs.length; bi++) {
      const spec = baseYardLampSpecs[bi];
      if (
        canPlaceStreetLamp(spec.u, spec.v, {
          skipIntersectionCheck: true,
          minLampSpacing: 28,
        })
      ) {
        pushStreetLamp(spec.u, spec.v, spec.height, spec.armDirU, spec.armDirV, false);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2L. BILLBOARDY PRZYDROŻNE (6–8 szt.) ORAZ NEONY MIEJSKIE (5 szt.)
  //     Ustawiane na trawnikach/skwerach za chodnikiem przy głównych wjazdach
  //     alei do miasta oraz przy placu Dworca Autobusowego (q_3_4).
  // ---------------------------------------------------------------------------
  {
    const placedEntranceSigns: Array<{
      u: number;
      v: number;
      kind: 'billboard' | 'neon';
    }> = [];
    const streetLampCoords: Array<{ u: number; v: number }> = [];
    const existingOtherProps: Array<{ u: number; v: number }> = [];

    for (let i = 0; i < urbanProps.length; i++) {
      const p = urbanProps[i];
      if (p.propKind === 'streetLamp') {
        streetLampCoords.push({ u: p.u, v: p.v });
      } else if (p.propKind !== 'parkFenceSegment' && p.propKind !== 'sportsMeshFenceSegment') {
        existingOtherProps.push({ u: p.u, v: p.v });
      }
    }

    const canPlaceEntranceSign = (
      u: number,
      v: number,
      halfU: number,
      halfV: number,
      opts?: {
        allowNearBusStationPlaza?: boolean;
        minSameKindSpacing?: number;
        kind?: 'billboard' | 'neon';
        streetMargin?: number;
        asphaltYardPad?: number;
        lampClearance?: number;
        propClearance?: number;
      }
    ): boolean => {
      const centerPt = isoToCanvas(u, v);
      if (!isPointInsideMap(centerPt, 36)) return false;

      const box = {
        uMin: round1(u - halfU),
        uMax: round1(u + halfU),
        vMin: round1(v - halfV),
        vMax: round1(v + halfV),
      };

      const corners = [
        isoToCanvas(box.uMin, box.vMin),
        isoToCanvas(box.uMax, box.vMin),
        isoToCanvas(box.uMax, box.vMax),
        isoToCanvas(box.uMin, box.vMax),
      ];
      for (let i = 0; i < corners.length; i++) {
        if (!isPointInsideMap(corners[i], 20)) return false;
      }

      // 1. Must sit outside active streets, sidewalks, residential access roads & roundabouts
      const stPad = opts?.streetMargin ?? 2.0;
      if (
        rectOverlapsActiveStreet(
          box.uMin - stPad,
          box.uMax + stPad,
          box.vMin - stPad,
          box.vMax + stPad
        )
      ) {
        return false;
      }
      if (rectOverlapsRoundabout(box.uMin, box.uMax, box.vMin, box.vMax, 14.0)) return false;
      for (let i = 0; i < RESIDENTIAL_ACCESS_ROADS.length; i++) {
        const ar = RESIDENTIAL_ACCESS_ROADS[i];
        const halfCorridor = ar.asphaltWidth * 0.5 + ar.sidewalkWidth + 2.5;
        const arRect =
          ar.axis === 'u'
            ? {
                uMin: ar.coord - halfCorridor,
                uMax: ar.coord + halfCorridor,
                vMin: Math.min(ar.startCoord, ar.endCoord),
                vMax: Math.max(ar.startCoord, ar.endCoord),
              }
            : {
                uMin: Math.min(ar.startCoord, ar.endCoord),
                uMax: Math.max(ar.startCoord, ar.endCoord),
                vMin: ar.coord - halfCorridor,
                vMax: ar.coord + halfCorridor,
              };
        if (rectsOverlap(box, arRect, 0)) return false;
      }

      // 2. No overlap with any building
      for (let i = 0; i < raw.length; i++) {
        if (rectsOverlap(box, raw[i], 4.0)) return false;
      }

      // 3. No overlap with parking lots, delivery zones, service facilities, QuickBoxes, garages
      for (let i = 0; i < parkingLots.length; i++) {
        if (rectsOverlap(box, parkingLots[i], 4.5)) return false;
        if (rectsOverlap(box, parkingLots[i].accessDriveway, 5.0)) return false;
      }
      for (let i = 0; i < deliveryZones.length; i++) {
        if (rectsOverlap(box, deliveryZones[i].bay, 4.5)) return false;
        if (rectsOverlap(box, deliveryZones[i].driveway, 5.0)) return false;
      }
      for (let i = 0; i < serviceFacilities.length; i++) {
        if (rectsOverlap(box, serviceFacilities[i].yard, 4.5)) return false;
        if (rectsOverlap(box, serviceFacilities[i].driveway, 5.0)) return false;
      }
      for (let i = 0; i < parcelLockerSlots.length; i++) {
        if (rectsOverlap(box, parcelLockerSlots[i], 4.5)) return false;
        if (rectsOverlap(box, parcelLockerSlots[i].driveway, 5.0)) return false;
      }
      for (let i = 0; i < garageDriveways.length; i++) {
        if (rectsOverlap(box, garageDriveways[i], 4.5)) return false;
      }

      // 4. No overlap with bus stops, house yards, playgrounds, sports grounds, cafe terraces
      for (let i = 0; i < busStops.length; i++) {
        if (rectsOverlap(box, busStops[i].exclusionRect, 5.0)) return false;
      }
      for (let i = 0; i < houseYards.length; i++) {
        if (rectsOverlap(box, houseYards[i], 3.5)) return false;
      }
      for (let i = 0; i < playgroundSquares.length; i++) {
        if (rectsOverlap(box, playgroundSquares[i], 4.0)) return false;
      }
      for (let i = 0; i < schoolGrounds.length; i++) {
        if (rectsOverlap(box, schoolGrounds[i], 4.0)) return false;
      }
      for (let i = 0; i < cafeTerraces.length; i++) {
        if (rectsOverlap(box, cafeTerraces[i], 4.0)) return false;
      }

      // 5. Keep Base depot yard/driveway and Bus Station driveways/asphalt yard clear
      const baseBox = {
        uMin: -10,
        uMax: BASE_DEPOT.u + 95,
        vMin: BASE_DEPOT.v - 110,
        vMax: BASE_DEPOT.v + 95,
      };
      if (rectsOverlap(box, baseBox, 4.0)) return false;
      if (rectsOverlap(box, BUS_STATION.entryDriveway, 5.0)) return false;
      if (rectsOverlap(box, BUS_STATION.exitDriveway, 5.0)) return false;
      if (!opts?.allowNearBusStationPlaza && rectsOverlap(box, BUS_STATION.asphaltYard, 5.0)) {
        return false;
      }
      if (
        opts?.allowNearBusStationPlaza &&
        rectsOverlap(box, BUS_STATION.asphaltYard, opts.asphaltYardPad ?? 1.5)
      ) {
        return false;
      }

      // 6. Minimum clearance from street lamps
      const lampClear = opts?.lampClearance ?? 18;
      for (let i = 0; i < streetLampCoords.length; i++) {
        if (Math.hypot(u - streetLampCoords[i].u, v - streetLampCoords[i].v) < lampClear) {
          return false;
        }
      }

      // 7. Clearance from existing trees/props and spacing between entrance signs
      const propClear = opts?.propClearance ?? 14;
      for (let i = 0; i < existingOtherProps.length; i++) {
        if (Math.hypot(u - existingOtherProps[i].u, v - existingOtherProps[i].v) < propClear) {
          return false;
        }
      }
      for (let i = 0; i < placedEntranceSigns.length; i++) {
        const s = placedEntranceSigns[i];
        const d = Math.hypot(u - s.u, v - s.v);
        if (d < 42) return false;
        if (
          opts?.kind &&
          opts.minSameKindSpacing &&
          s.kind === opts.kind &&
          d < opts.minSameKindSpacing
        ) {
          return false;
        }
      }

      return true;
    };

    const avenueById = new Map<string, StreetSpec>(
      ALL_STREETS.filter((s) => s.kind === 'avenue').map((s) => [s.id, s])
    );

    const getClippedAvenueBounds = (street: StreetSpec): [number, number] | null => {
      return street.axis === 'u'
        ? clipUStreetToMap(street.coord, 28)
        : clipVStreetToMap(street.coord, 28);
    };

    // --- Pass 1: 5 Iconic City Neon Signs (`cityNeonSign`) ---
    // Guaranteed placement for all 5 landmarks: 4 major urban avenue entrances (closer to built-up
    // areas so they stay clearly visible in-frame) + 1 prominent front-plaza totem at the Bus Station.
    const neonTargets: ReadonlyArray<{
      streetId: string;
      end: 'min' | 'max' | 'bus_station';
      neonVariant: 'welcome' | 'market' | 'station';
      neonColorHex: number;
      preferredSide: 1 | -1;
    }> = [
      // 1. al. Główna West entrance (SW urban approach) — Turquoise Welcome
      { streetId: 'u_4', end: 'min', neonVariant: 'welcome', neonColorHex: 0x38bdf8, preferredSide: -1 },
      // 2. al. Główna East entrance (NE urban approach) — Warm Amber Market
      { streetId: 'u_4', end: 'max', neonVariant: 'market', neonColorHex: 0xfbbf24, preferredSide: 1 },
      // 3. al. Północna North entrance — Turquoise Welcome
      { streetId: 'u_2', end: 'min', neonVariant: 'welcome', neonColorHex: 0x38bdf8, preferredSide: -1 },
      // 4. al. Dworcowa South entrance — Coral Welcome
      { streetId: 'v_4', end: 'max', neonVariant: 'welcome', neonColorHex: 0xfb7185, preferredSide: 1 },
      // 5. Bus Station front plaza (q_3_4, along al. Dworcowa) — Warm Amber Station
      { streetId: 'v_4', end: 'bus_station', neonVariant: 'station', neonColorHex: 0xfbbf24, preferredSide: 1 },
    ];

    let neonSeq = 0;
    for (let ti = 0; ti < neonTargets.length; ti++) {
      const target = neonTargets[ti];
      const street = avenueById.get(target.streetId);
      if (!street) continue;

      const isBusStation = target.end === 'bus_station';
      const sidewalkOuter = street.asphaltWidth * 0.5 + street.sidewalkWidth;

      const alongCandidates: number[] = [];
      if (isBusStation) {
        // Scan outward from the exact center of the Bus Station front apron between entry (-268) & exit (-114)
        const apronMidU = (BUS_STATION.entryDriveway.uMax + BUS_STATION.exitDriveway.uMin) * 0.5;
        for (let delta = 0; delta <= 64; delta += 6) {
          alongCandidates.push(apronMidU + delta);
          if (delta > 0) alongCandidates.push(apronMidU - delta);
        }
        // Extended fallback along the wider Bus Station frontage on al. Dworcowa
        const qMidU = (BUS_STATION.quarterBounds.uMin + BUS_STATION.quarterBounds.uMax) * 0.5;
        for (let delta = 0; delta <= 150; delta += 10) {
          alongCandidates.push(qMidU + delta);
          if (delta > 0) alongCandidates.push(qMidU - delta);
        }
      } else {
        const clip = getClippedAvenueBounds(street);
        if (!clip) continue;
        const [cMin, cMax] = clip;
        // Prefer prominent urban approach zone (170..520u inside map edge) before outer/inner fallbacks
        for (let inset = 170; inset <= 520; inset += 12) {
          alongCandidates.push(target.end === 'min' ? cMin + inset : cMax - inset);
        }
        for (let inset = 156; inset >= 72; inset -= 12) {
          alongCandidates.push(target.end === 'min' ? cMin + inset : cMax - inset);
        }
        for (let inset = 534; inset <= 780; inset += 14) {
          alongCandidates.push(target.end === 'min' ? cMin + inset : cMax - inset);
        }
      }

      const placementTiers: ReadonlyArray<{
        sideOffsets: readonly number[];
        sides: readonly (1 | -1)[];
        streetMargin: number;
        asphaltYardPad: number;
        lampClearance: number;
        propClearance: number;
        minSameKindSpacing: number;
      }> = isBusStation
        ? [
            {
              sideOffsets: [6.8, 7.2, 6.4, 7.6],
              sides: [1],
              streetMargin: 0.4,
              asphaltYardPad: 0.4,
              lampClearance: 14,
              propClearance: 10,
              minSameKindSpacing: 140,
            },
            {
              sideOffsets: [6.8, 7.2, 6.2, 7.8],
              sides: [1, -1],
              streetMargin: 0.3,
              asphaltYardPad: 0.2,
              lampClearance: 6,
              propClearance: 4,
              minSameKindSpacing: 100,
            },
          ]
        : [
            {
              sideOffsets: [9.5, 12.0, 14.5, 7.5],
              sides: [target.preferredSide, (target.preferredSide === 1 ? -1 : 1) as 1 | -1],
              streetMargin: 2.0,
              asphaltYardPad: 1.5,
              lampClearance: 16,
              propClearance: 12,
              minSameKindSpacing: 150,
            },
            {
              sideOffsets: [8.0, 10.5, 13.5, 16.5, 6.2],
              sides: [target.preferredSide, (target.preferredSide === 1 ? -1 : 1) as 1 | -1],
              streetMargin: 0.8,
              asphaltYardPad: 1.0,
              lampClearance: 8,
              propClearance: 6,
              minSameKindSpacing: 110,
            },
          ];

      let placed = false;
      for (let tierIdx = 0; tierIdx < placementTiers.length && !placed; tierIdx++) {
        const tier = placementTiers[tierIdx];
        for (let oi = 0; oi < tier.sideOffsets.length && !placed; oi++) {
          const perpDist = sidewalkOuter + tier.sideOffsets[oi];
          for (let ai = 0; ai < alongCandidates.length && !placed; ai++) {
            const along = alongCandidates[ai];
            for (let si = 0; si < tier.sides.length && !placed; si++) {
              const sideSign = tier.sides[si];
              const u = round1(street.axis === 'u' ? street.coord + sideSign * perpDist : along);
              const v = round1(street.axis === 'u' ? along : street.coord + sideSign * perpDist);
              const halfPerp = isBusStation ? 2.8 : 4.0;
              const halfAlong = isBusStation ? 6.8 : 7.4;
              const halfU = street.axis === 'u' ? halfPerp : halfAlong;
              const halfV = street.axis === 'u' ? halfAlong : halfPerp;

              if (
                !canPlaceEntranceSign(u, v, halfU, halfV, {
                  allowNearBusStationPlaza: isBusStation,
                  kind: 'neon',
                  minSameKindSpacing: tier.minSameKindSpacing,
                  streetMargin: tier.streetMargin,
                  asphaltYardPad: tier.asphaltYardPad,
                  lampClearance: tier.lampClearance,
                  propClearance: tier.propClearance,
                })
              ) {
                continue;
              }

              const c = isoToCanvas(u, v);
              const height = 36;
              urbanProps.push({
                propKind: 'cityNeonSign',
                id: `city_neon_${++neonSeq}`,
                u,
                v,
                axis: street.axis,
                sideSign,
                neonVariant: target.neonVariant,
                neonColorHex: target.neonColorHex,
                height,
                uMin: round1(u - halfU),
                uMax: round1(u + halfU),
                vMin: round1(v - halfV),
                vMax: round1(v + halfV),
                minX: c.x - 26,
                maxX: c.x + 28,
                minY: c.y - height - 16,
                maxY: c.y + 16,
              });
              placedEntranceSigns.push({ u, v, kind: 'neon' });
              placed = true;
            }
          }
        }
      }
    }

    // --- Pass 2: 6–8 Roadside Billboards (`roadsideBillboard`) at Major Avenue Entrances ---
    const billboardTargets: ReadonlyArray<{
      streetId: string;
      end: 'min' | 'max';
      variant: 0 | 1 | 2 | 3;
      preferredSide: 1 | -1;
    }> = [
      { streetId: 'u_2', end: 'max', variant: 0, preferredSide: 1 }, // al. Północna E — City Welcome
      { streetId: 'v_2', end: 'min', variant: 1, preferredSide: -1 }, // al. Zachodnia N — Market
      { streetId: 'u_4', end: 'min', variant: 2, preferredSide: 1 }, // al. Główna W — Service/Fuel
      { streetId: 'u_6', end: 'min', variant: 3, preferredSide: -1 }, // al. Południowa W — Cafe
      { streetId: 'v_6', end: 'min', variant: 0, preferredSide: 1 }, // al. Przemysłowa N — City Welcome
      { streetId: 'v_4', end: 'min', variant: 1, preferredSide: -1 }, // al. Dworcowa N — Market
      { streetId: 'u_6', end: 'max', variant: 2, preferredSide: 1 }, // al. Południowa E — Service/Fuel
      { streetId: 'v_6', end: 'max', variant: 3, preferredSide: -1 }, // al. Przemysłowa S — Cafe
      { streetId: 'v_2', end: 'max', variant: 0, preferredSide: 1 }, // Fallback: al. Zachodnia S
      { streetId: 'u_2', end: 'min', variant: 1, preferredSide: 1 }, // Fallback: al. Północna W
    ];

    const TARGET_BILLBOARD_COUNT = 8;
    let billboardSeq = 0;

    for (let bi = 0; bi < billboardTargets.length && billboardSeq < TARGET_BILLBOARD_COUNT; bi++) {
      const target = billboardTargets[bi];
      const street = avenueById.get(target.streetId);
      if (!street) continue;

      const clip = getClippedAvenueBounds(street);
      if (!clip) continue;
      const [cMin, cMax] = clip;

      const sidewalkOuter = street.asphaltWidth * 0.5 + street.sidewalkWidth;
      const perpOffsets = [11.5, 10.0, 13.0];
      const sides: readonly (1 | -1)[] = [
        target.preferredSide,
        (target.preferredSide === 1 ? -1 : 1) as 1 | -1,
      ];

      let placed = false;
      for (let oi = 0; oi < perpOffsets.length && !placed; oi++) {
        const perpDist = sidewalkOuter + perpOffsets[oi];
        for (let inset = 88; inset <= 460 && !placed; inset += 16) {
          const along = target.end === 'min' ? cMin + inset : cMax - inset;
          for (let si = 0; si < sides.length && !placed; si++) {
            const sideSign = sides[si];
            const u = round1(street.axis === 'u' ? street.coord + sideSign * perpDist : along);
            const v = round1(street.axis === 'u' ? along : street.coord + sideSign * perpDist);
            const halfU = street.axis === 'u' ? 4.5 : 11.5;
            const halfV = street.axis === 'u' ? 11.5 : 4.5;

            if (
              !canPlaceEntranceSign(u, v, halfU, halfV, {
                kind: 'billboard',
                minSameKindSpacing: 165,
              })
            ) {
              continue;
            }

            const c = isoToCanvas(u, v);
            const width = 24;
            const depth = 4.5;
            const height = 23;
            urbanProps.push({
              propKind: 'roadsideBillboard',
              id: `roadside_billboard_${++billboardSeq}`,
              u,
              v,
              axis: street.axis,
              sideSign,
              variant: target.variant,
              width,
              depth,
              height,
              uMin: round1(u - halfU),
              uMax: round1(u + halfU),
              vMin: round1(v - halfV),
              vMax: round1(v + halfV),
              minX: c.x - 24,
              maxX: c.x + 24,
              minY: c.y - height - 12,
              maxY: c.y + 12,
            });
            placedEntranceSigns.push({ u, v, kind: 'billboard' });
            placed = true;
          }
        }
      }
    }
  }

  // 3. Assign realistic Polish street addresses to ALL buildings (including kiosks & houses on access roads)
  const roadById = new Map(ALL_ADDRESSABLE_ROADS.map((r) => [r.id, r]));
  const grouped = new Map<
    string,
    Array<{ raw: RawBuildingCandidate; road: Pick<StreetSpec, 'id' | 'name' | 'axis' | 'coord'> }>
  >();

  for (const item of raw) {
    const forced = item.forcedStreetId ? roadById.get(item.forcedStreetId) : undefined;
    const road = forced
      ? { id: forced.id, name: forced.name, axis: forced.axis, coord: forced.coord }
      : findNearestStreetForBuilding(item.uMin, item.uMax, item.vMin, item.vMax);

    if (!grouped.has(road.id)) {
      grouped.set(road.id, []);
    }
    grouped.get(road.id)!.push({ raw: item, road });
  }

  const addressed: Building[] = [];

  for (const [, entries] of grouped) {
    const road = entries[0].road;
    const negSide: RawBuildingCandidate[] = [];
    const posSide: RawBuildingCandidate[] = [];

    for (const { raw: b } of entries) {
      const perpCenter = road.axis === 'u' ? (b.uMin + b.uMax) / 2 : (b.vMin + b.vMax) / 2;
      if (perpCenter < road.coord) {
        negSide.push(b);
      } else {
        posSide.push(b);
      }
    }

    const alongCoord = (b: RawBuildingCandidate) =>
      road.axis === 'u' ? (b.vMin + b.vMax) / 2 : (b.uMin + b.uMax) / 2;
    const perpDist = (b: RawBuildingCandidate) =>
      road.axis === 'u'
        ? Math.abs((b.uMin + b.uMax) / 2 - road.coord)
        : Math.abs((b.vMin + b.vMax) / 2 - road.coord);

    const compareAlong = (a: RawBuildingCandidate, b: RawBuildingCandidate) => {
      const da = alongCoord(a) - alongCoord(b);
      if (Math.abs(da) > 1e-3) return da;
      return perpDist(a) - perpDist(b);
    };

    negSide.sort(compareAlong);
    posSide.sort(compareAlong);

    const buildAddressedBuilding = (b: RawBuildingCandidate, numerBudynku: number): Building => ({
      id: b.id,
      typ: b.typ,
      nazwaUlicy: road.name,
      numerBudynku,
      pietra: b.pietra,
      mieszkania: b.mieszkania,
      uMin: b.uMin,
      uMax: b.uMax,
      vMin: b.vMin,
      vMax: b.vMax,
      height: b.height,
      colorVariant: b.colorVariant,
      dostepnyDlaDostaw: b.dostepnyDlaDostaw ?? b.typ !== 'baza',
      ...(b.stanowiskaAutobusowe !== undefined
        ? { stanowiskaAutobusowe: b.stanowiskaAutobusowe }
        : {}),
      ...(b.streetSide !== undefined ? { streetSide: b.streetSide } : {}),
    });

    negSide.forEach((b, i) => addressed.push(buildAddressedBuilding(b, i * 2 + 1)));
    posSide.forEach((b, i) => addressed.push(buildAddressedBuilding(b, (i + 1) * 2)));
  }

  // 4. Compute exact roadApproachPoint (on roadGraph edge, zero extra nodes) and off-road
  //    deliveryStopPoint (dedicated delivery zone for markets & bus station, yard gate for
  //    single-family houses, or sidewalk/parking directly in front of entrance for other buildings).
  const baseRoadGraph = buildProceduralRoadGraph();
  attachDeliveryPointsToBuildings(
    addressed,
    parkingLots,
    deliveryZones,
    houseYards,
    serviceFacilities,
    parcelLockerSlots,
    busStops,
    baseRoadGraph
  );

  return {
    buildings: sortBuildingsBackToFront(addressed),
    parkingLots,
    deliveryZones,
    parcelLockerSlots,
    houseYards,
    serviceFacilities,
    parkLayout,
    marketSquareLayout,
    schoolGrounds,
    playgroundSquares,
    cafeTerraces,
    urbanPlazas,
    garageDriveways,
    busStops,
    urbanProps,
  };
}

interface PrecomputedRoadEdge {
  edge: [string, string];
  oneWay: boolean;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  au: number;
  av: number;
  bu: number;
  bv: number;
}

function isIsoPointWithinRoadCorridor(
  u: number,
  v: number,
  getHalfWidth: (road: AddressableRoad) => number,
  streetAlongPad: number,
  accessAlongPad: number,
  inclusive: boolean
): boolean {
  for (const road of ALL_ADDRESSABLE_ROADS) {
    const perp = road.axis === 'u' ? u : v;
    const ortho = road.axis === 'u' ? v : u;
    const dist = Math.abs(perp - road.coord);
    const limit = getHalfWidth(road);
    if (!(inclusive ? dist <= limit : dist < limit)) continue;
    const alongPad = road.isAccessRoad ? accessAlongPad : streetAlongPad;
    if (road.covers(ortho, alongPad)) {
      return true;
    }
  }
  return false;
}

export function isIsoPointOnRoadAsphalt(u: number, v: number, margin = 2.0): boolean {
  if (isIsoPointWithinRoadCorridor(u, v, (r) => r.asphaltWidth / 2 + margin, 4, 4, false)) {
    return true;
  }
  for (const rb of ROUNDABOUTS) {
    if (Math.hypot(u - rb.u, v - rb.v) < rb.outerAsphaltRadius + margin) {
      return true;
    }
  }
  // BAZA driveway asphalt
  if (
    Math.abs(v - BASE_DEPOT.exitV) < BASE_DEPOT.drivewayAsphaltWidth / 2 + margin &&
    u >= Math.min(BASE_DEPOT.exitU, BASE_DEPOT.u) - 4 &&
    u <= Math.max(BASE_DEPOT.exitU, BASE_DEPOT.u) + 4
  ) {
    return true;
  }
  return false;
}

function isIsoPointNearStreetSidewalk(u: number, v: number): boolean {
  return isIsoPointWithinRoadCorridor(
    u,
    v,
    (r) => r.asphaltWidth / 2 + r.sidewalkWidth + 14,
    6,
    4,
    true
  );
}

function isIsoPointInBuilding(
  u: number,
  v: number,
  buildings: Building[],
  pad = 2.0,
  ignoreId?: string
): boolean {
  for (const b of buildings) {
    if (ignoreId && b.id === ignoreId) continue;
    if (u >= b.uMin - pad && u <= b.uMax + pad && v >= b.vMin - pad && v <= b.vMax + pad) {
      return true;
    }
  }
  return false;
}

function projectIsoPointOntoEdges(
  u: number,
  v: number,
  edges: PrecomputedRoadEdge[]
): { approach: RoadApproachPoint; distIso: number } | null {
  let best: { approach: RoadApproachPoint; distIso: number } | null = null;
  for (const e of edges) {
    const du = e.bu - e.au;
    const dv = e.bv - e.av;
    const lenSq = du * du + dv * dv;
    if (lenSq < 1e-4) continue;
    const t = Math.max(0, Math.min(1, ((u - e.au) * du + (v - e.av) * dv) / lenSq));
    const pu = e.au + t * du;
    const pv = e.av + t * dv;
    const d = Math.hypot(u - pu, v - pv);
    if (!best || d < best.distIso) {
      const px = e.ax + t * (e.bx - e.ax);
      const py = e.ay + t * (e.by - e.ay);
      best = {
        distIso: d,
        approach: {
          x: Math.round(px * 10) / 10,
          y: Math.round(py * 10) / 10,
          u: Math.round(pu * 10) / 10,
          v: Math.round(pv * 10) / 10,
          edge: e.edge,
          t: Math.round(t * 10000) / 10000,
        },
      };
    }
  }
  return best;
}

function segmentBlockedByOtherBuilding(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  buildings: Building[],
  selfId: string
): boolean {
  const steps = 6;
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const su = u0 + (u1 - u0) * f;
    const sv = v0 + (v1 - v0) * f;
    if (isIsoPointInBuilding(su, sv, buildings, 1.0, selfId)) {
      return true;
    }
  }
  return false;
}

function isIsoPointInBusStop(
  u: number,
  v: number,
  busStops: readonly BusStopSpec[],
  pad = 3.0
): boolean {
  for (let i = 0; i < busStops.length; i++) {
    const r = busStops[i].exclusionRect;
    if (u >= r.uMin - pad && u <= r.uMax + pad && v >= r.vMin - pad && v <= r.vMax + pad) {
      return true;
    }
  }
  return false;
}

function segmentCrossesBusStop(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  busStops: readonly BusStopSpec[],
  pad = 2.0
): boolean {
  if (busStops.length === 0) return false;
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const su = u0 + (u1 - u0) * f;
    const sv = v0 + (v1 - v0) * f;
    if (isIsoPointInBusStop(su, sv, busStops, pad)) {
      return true;
    }
  }
  return false;
}

type WallSide = 'uMin' | 'uMax' | 'vMin' | 'vMax';

function wallCollidesWithBusStop(
  b: Pick<Building, 'uMin' | 'uMax' | 'vMin' | 'vMax'>,
  side: WallSide,
  busStops: readonly BusStopSpec[],
  outwardDepth = 18.0
): boolean {
  if (busStops.length === 0) return false;
  const zone =
    side === 'uMin'
      ? { uMin: b.uMin - outwardDepth, uMax: b.uMin + 2.0, vMin: b.vMin - 2.0, vMax: b.vMax + 2.0 }
      : side === 'uMax'
        ? { uMin: b.uMax - 2.0, uMax: b.uMax + outwardDepth, vMin: b.vMin - 2.0, vMax: b.vMax + 2.0 }
        : side === 'vMin'
          ? { uMin: b.uMin - 2.0, uMax: b.uMax + 2.0, vMin: b.vMin - outwardDepth, vMax: b.vMin + 2.0 }
          : { uMin: b.uMin - 2.0, uMax: b.uMax + 2.0, vMin: b.vMax - 2.0, vMax: b.vMax + outwardDepth };

  for (let i = 0; i < busStops.length; i++) {
    const bs = busStops[i];
    if (rectsOverlap(zone, bs.exclusionRect, 3.0) || rectsOverlap(zone, bs.bayRect, 3.0)) {
      return true;
    }
  }
  return false;
}

function attachDeliveryPointsToBuildings(
  buildings: Building[],
  parkingLots: ParkingLot[],
  deliveryZones: DeliveryZone[],
  houseYards: HouseYardFence[],
  serviceFacilities: ServiceFacilitySpec[],
  parcelLockerSlots: ParcelLockerSlot[],
  busStops: BusStopSpec[],
  roadGraph: RoadGraph
) {
  const nodeById = new Map(roadGraph.nodes.map((n) => [n.id, n]));
  const streetById = new Map(ALL_STREETS.map((s) => [s.id, s]));
  const addressableRoadById = new Map(ALL_ADDRESSABLE_ROADS.map((r) => [r.id, r]));
  const deliveryZoneByBuildingId = new Map(deliveryZones.map((dz) => [dz.buildingId, dz]));
  const houseYardByBuildingId = new Map(houseYards.map((y) => [y.buildingId, y]));
  const serviceFacilityByBuildingId = new Map(
    serviceFacilities.map((sf) => [sf.buildingId, sf])
  );
  const straightEdges: PrecomputedRoadEdge[] = [];
  const allPublicEdges: PrecomputedRoadEdge[] = [];

  for (const edge of roadGraph.edges) {
    const aId = edge[0];
    const bId = edge[1];
    // Exclude private BAZA driveway from public building approaches
    if (aId === 'base' || bId === 'base') continue;
    const a = nodeById.get(aId);
    const b = nodeById.get(bId);
    if (!a || !b) continue;
    const aIso = canvasToIso(a.x, a.y);
    const bIso = canvasToIso(b.x, b.y);
    const item: PrecomputedRoadEdge = {
      edge: [aId, bId],
      oneWay: Boolean(edge[2]?.oneWay),
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      au: aIso.u,
      av: aIso.v,
      bu: bIso.u,
      bv: bIso.v,
    };
    allPublicEdges.push(item);
    if (!item.oneWay) {
      straightEdges.push(item);
    }
  }

  const candidateEdges = straightEdges.length > 0 ? straightEdges : allPublicEdges;

  const isInsideParkingLot = (u: number, v: number): ParkingLot | null => {
    for (const lot of parkingLots) {
      if (u >= lot.uMin - 2 && u <= lot.uMax + 2 && v >= lot.vMin - 2 && v <= lot.vMax + 2) {
        return lot;
      }
    }
    return null;
  };

  for (const b of buildings) {
    // 0. Service facilities (Mechanic Garage & Gas Stations): excluded from normal parcel deliveries
    //    (dostepnyDlaDostaw === false), yet receive exact roadApproachPoint on their driveway street
    //    and off-road service/refueling stopPoint for future fleet maintenance & refueling routes.
    const sf = serviceFacilityByBuildingId.get(b.id);
    if (sf) {
      const targetStreet = streetById.get(sf.driveway.streetId);
      const streetEdges = targetStreet
        ? candidateEdges.filter((e) =>
            targetStreet.axis === 'u'
              ? Math.abs(e.au - targetStreet.coord) < 5 && Math.abs(e.bu - targetStreet.coord) < 5
              : Math.abs(e.av - targetStreet.coord) < 5 && Math.abs(e.bv - targetStreet.coord) < 5
          )
        : [];
      const proj = projectIsoPointOntoEdges(
        sf.mouth.u,
        sf.mouth.v,
        streetEdges.length > 0 ? streetEdges : candidateEdges
      );
      if (proj) {
        const approachWaypoints: Array<{ x: number; y: number }> = [
          { x: sf.mouth.x, y: sf.mouth.y },
        ];
        if (sf.yardEntry) {
          approachWaypoints.push({ x: sf.yardEntry.x, y: sf.yardEntry.y });
        }
        b.roadApproachPoint = proj.approach;
        b.deliveryStopPoint = {
          x: sf.stop.x,
          y: sf.stop.y,
          u: sf.stop.u,
          v: sf.stop.v,
          surface: 'delivery_zone',
          approachWaypoints,
        };
      }
      continue;
    }

    if (b.typ === 'baza' || b.dostepnyDlaDostaw === false) {
      continue;
    }

    // 1. Dedicated side delivery zone with independent street driveway (all markets & Bus Station):
    //    Couriers enter directly off the bordering street onto the delivery driveway into the bay
    //    (never cutting through customer or bus parking lots).
    const dz = deliveryZoneByBuildingId.get(b.id);
    if (dz) {
      const targetStreet = streetById.get(dz.driveway.streetId);
      const streetEdges = targetStreet
        ? candidateEdges.filter((e) =>
            targetStreet.axis === 'u'
              ? Math.abs(e.au - targetStreet.coord) < 5 && Math.abs(e.bu - targetStreet.coord) < 5
              : Math.abs(e.av - targetStreet.coord) < 5 && Math.abs(e.bv - targetStreet.coord) < 5
          )
        : [];
      const proj = projectIsoPointOntoEdges(
        dz.mouth.u,
        dz.mouth.v,
        streetEdges.length > 0 ? streetEdges : candidateEdges
      );
      if (proj) {
        b.roadApproachPoint = proj.approach;
        b.deliveryStopPoint = {
          x: dz.stop.x,
          y: dz.stop.y,
          u: dz.stop.u,
          v: dz.stop.v,
          surface: 'delivery_zone',
          approachWaypoints: [{ x: dz.mouth.x, y: dz.mouth.y }],
        };
        continue;
      }
    }

    // 1b. Single-family house fence gate (furtka): courier stops directly outside the yard gate
    //     on the bordering street sidewalk and leaves the empty bicycle there during parcel handoff.
    const yard = houseYardByBuildingId.get(b.id);
    if (yard) {
      const targetRoad = addressableRoadById.get(yard.streetId);
      const roadEdges = targetRoad
        ? candidateEdges.filter((e) =>
            targetRoad.axis === 'u'
              ? Math.abs(e.au - targetRoad.coord) < 5 && Math.abs(e.bu - targetRoad.coord) < 5
              : Math.abs(e.av - targetRoad.coord) < 5 && Math.abs(e.bv - targetRoad.coord) < 5
          )
        : [];
      const proj = projectIsoPointOntoEdges(
        yard.deliveryStop.u,
        yard.deliveryStop.v,
        roadEdges.length > 0 ? roadEdges : candidateEdges
      );
      if (proj) {
        b.roadApproachPoint = proj.approach;
        b.deliveryStopPoint = {
          x: yard.deliveryStop.x,
          y: yard.deliveryStop.y,
          u: yard.deliveryStop.u,
          v: yard.deliveryStop.v,
          surface: 'gate',
        };
        continue;
      }
    }

    // 2. General off-road entrance stop search across all 4 building faces
    //    For apartment blocks bordering any bus stop (bay/shelter/exclusionRect), deterministically
    //    audit their entrance side and relocate both visual door (`entranceSide`) and courier stop
    //    to an unobstructed side or backyard wall so no entrance or delivery stop sits inside a bus stop.
    const midU = (b.uMin + b.uMax) * 0.5;
    const midV = (b.vMin + b.vMax) * 0.5;
    const uSpan = b.uMax - b.uMin;
    const vSpan = b.vMax - b.vMin;
    const offsets = [6.0, 4.5, 8.5, 11.5];
    const alongFracs = [0.5, 0.25, 0.75];

    const isBlock = isApartmentBlock(b.typ);
    const defaultFrontOnRight =
      b.streetSide === 'uMax' || b.streetSide === 'uMin'
        ? true
        : b.streetSide === 'vMin' || b.streetSide === 'vMax'
          ? false
          : vSpan > uSpan;
    const defaultVisibleDoorSide: WallSide = defaultFrontOnRight ? 'uMax' : 'vMin';
    const blockNeedsBusStopRelocation =
      isBlock &&
      busStops.length > 0 &&
      (wallCollidesWithBusStop(b, defaultVisibleDoorSide, busStops) ||
        (b.streetSide !== undefined && wallCollidesWithBusStop(b, b.streetSide, busStops)));

    type EvaluatedStopCandidate = {
      score: number;
      side: WallSide;
      stop: DeliveryStopPoint;
      approach: RoadApproachPoint;
    };

    const evaluateCandidatesOnSide = (side: WallSide): EvaluatedStopCandidate | null => {
      let bestOnSide: EvaluatedStopCandidate | null = null;

      for (const off of offsets) {
        for (const f of alongFracs) {
          const isCenter = f === 0.5;
          const uSample = b.uMin + uSpan * f;
          const vSample = b.vMin + vSpan * f;
          const su =
            side === 'uMin' ? b.uMin - off : side === 'uMax' ? b.uMax + off : uSample;
          const sv =
            side === 'vMin' ? b.vMin - off : side === 'vMax' ? b.vMax + off : vSample;

          const stopCanvas = isoToCanvas(su, sv);
          if (!isPointInsideMap(stopCanvas, 12)) continue;
          if (isIsoPointInBuilding(su, sv, buildings, 2.0)) continue;
          if (isIsoPointOnRoadAsphalt(su, sv, 2.0)) continue;
          if (isIsoPointInBusStop(su, sv, busStops, 3.0)) continue;

          const proj = projectIsoPointOntoEdges(su, sv, candidateEdges);
          if (!proj) continue;

          const blocked = segmentBlockedByOtherBuilding(
            su,
            sv,
            proj.approach.u,
            proj.approach.v,
            buildings,
            b.id
          );
          const crossesBusStop = segmentCrossesBusStop(
            su,
            sv,
            proj.approach.u,
            proj.approach.v,
            busStops,
            2.0
          );

          const inLot = isInsideParkingLot(su, sv);
          const surface: DeliveryStopPoint['surface'] = inLot
            ? 'parking'
            : isIsoPointNearStreetSidewalk(su, sv)
              ? 'sidewalk'
              : 'plaza';

          let approachWaypoints: Array<{ x: number; y: number }> | undefined;
          let finalApproach = proj.approach;
          let score =
            proj.distIso +
            (blocked ? 450 : 0) +
            (crossesBusStop ? 650 : 0) +
            (isCenter ? 0 : 5);

          // If this stop sits on/beside a parking lot and direct street line is blocked, enter via parking driveway
          if (inLot && blocked) {
            const dw = inLot.accessDriveway;
            const dwMidU = (dw.uMin + dw.uMax) * 0.5;
            const dwMidV = (dw.vMin + dw.vMax) * 0.5;
            const dwProj = projectIsoPointOntoEdges(dwMidU, dwMidV, candidateEdges);
            if (dwProj) {
              const mouthCanvas = isoToCanvas(dwMidU, dwMidV);
              finalApproach = dwProj.approach;
              approachWaypoints = [
                {
                  x: Math.round(mouthCanvas.x * 10) / 10,
                  y: Math.round(mouthCanvas.y * 10) / 10,
                },
              ];
              score = Math.hypot(su - dwMidU, sv - dwMidV) + dwProj.distIso + 12;
            }
          }

          if (!bestOnSide || score < bestOnSide.score) {
            const stopPt = makeIsoCanvasPoint(su, sv);
            bestOnSide = {
              score,
              side,
              approach: finalApproach,
              stop: {
                x: stopPt.x,
                y: stopPt.y,
                u: stopPt.u,
                v: stopPt.v,
                surface,
                ...(approachWaypoints ? { approachWaypoints } : {}),
              },
            };
          }
        }
      }

      return bestOnSide;
    };

    const allSides: readonly WallSide[] = ['uMax', 'vMin', 'uMin', 'vMax'];
    let bestCandidate: EvaluatedStopCandidate | null = null;

    if (blockNeedsBusStopRelocation) {
      // Strictly choose an unobstructed alternative wall away from the bus stop
      const freeSides = allSides.filter(
        (side) => side !== defaultVisibleDoorSide && !wallCollidesWithBusStop(b, side, busStops)
      );
      for (const side of freeSides) {
        const cand = evaluateCandidatesOnSide(side);
        if (!cand) continue;
        // Slight preference for a visible open side wall when equally reachable from a street
        const visibleBonus = side === 'uMax' || side === 'vMin' ? -8 : 0;
        const rankedScore = cand.score + visibleBonus;
        if (!bestCandidate || rankedScore < bestCandidate.score) {
          bestCandidate = { ...cand, score: rankedScore };
        }
      }
      if (bestCandidate) {
        b.entranceSide = bestCandidate.side;
      } else {
        // Fallback: move entrance visually to the opposite hidden backyard wall so the bus-stop wall has no door
        const backWall: WallSide = defaultVisibleDoorSide === 'uMax' ? 'uMin' : 'vMax';
        b.entranceSide = backWall;
      }
    } else {
      for (const side of allSides) {
        const cand = evaluateCandidatesOnSide(side);
        if (cand && (!bestCandidate || cand.score < bestCandidate.score)) {
          bestCandidate = cand;
        }
      }
      // If a block's best stop landed on a different wall because the default front wall was blocked by a bus stop
      if (
        isBlock &&
        bestCandidate &&
        wallCollidesWithBusStop(b, defaultVisibleDoorSide, busStops) &&
        bestCandidate.side !== defaultVisibleDoorSide
      ) {
        b.entranceSide = bestCandidate.side;
      }
    }

    if (bestCandidate) {
      b.roadApproachPoint = bestCandidate.approach;
      b.deliveryStopPoint = bestCandidate.stop;
    } else {
      // Fallback guaranteed point if building is unusually tight
      const proj = projectIsoPointOntoEdges(midU, midV, allPublicEdges);
      if (proj) {
        const fallbackPt = makeIsoCanvasPoint(midU, midV);
        b.roadApproachPoint = proj.approach;
        b.deliveryStopPoint = {
          x: fallbackPt.x,
          y: fallbackPt.y,
          u: fallbackPt.u,
          v: fallbackPt.v,
          surface: 'plaza',
        };
      }
    }
  }

  // 3. Attach exact roadApproachPoint and dedicated courier bay deliveryStopPoint to every QuickBox slot
  for (const slot of parcelLockerSlots) {
    const targetStreet = streetById.get(slot.streetId);
    const streetEdges = targetStreet
      ? candidateEdges.filter((e) =>
          targetStreet.axis === 'u'
            ? Math.abs(e.au - targetStreet.coord) < 5 && Math.abs(e.bu - targetStreet.coord) < 5
            : Math.abs(e.av - targetStreet.coord) < 5 && Math.abs(e.bv - targetStreet.coord) < 5
        )
      : [];
    const bayCenterU = (slot.parkingBay.uMin + slot.parkingBay.uMax) * 0.5;
    const bayCenterV = (slot.parkingBay.vMin + slot.parkingBay.vMax) * 0.5;
    const mouthU =
      slot.streetSide === 'uMin'
        ? slot.driveway.uMin
        : slot.streetSide === 'uMax'
          ? slot.driveway.uMax
          : bayCenterU;
    const mouthV =
      slot.streetSide === 'vMin'
        ? slot.driveway.vMin
        : slot.streetSide === 'vMax'
          ? slot.driveway.vMax
          : bayCenterV;
    const proj = projectIsoPointOntoEdges(
      mouthU,
      mouthV,
      streetEdges.length > 0 ? streetEdges : candidateEdges
    );
    const stopPt = makeIsoCanvasPoint(bayCenterU, bayCenterV);
    const mouthPt = makeIsoCanvasPoint(mouthU, mouthV);
    if (proj) {
      slot.roadApproachPoint = proj.approach;
      slot.deliveryStopPoint = {
        x: stopPt.x,
        y: stopPt.y,
        u: stopPt.u,
        v: stopPt.v,
        surface: 'delivery_zone',
        approachWaypoints: [{ x: mouthPt.x, y: mouthPt.y }],
      };
    }
  }
}

const CITY_STRUCTURES = buildProceduralCityStructures();

export const PROCEDURAL_BUILDINGS: Building[] = CITY_STRUCTURES.buildings;
export const PROCEDURAL_PARKING_LOTS: ParkingLot[] = CITY_STRUCTURES.parkingLots;
export const PROCEDURAL_DELIVERY_ZONES: DeliveryZone[] = CITY_STRUCTURES.deliveryZones;
export const PARCEL_LOCKER_SLOTS: ParcelLockerSlot[] = CITY_STRUCTURES.parcelLockerSlots;
export const parcelLockerSlots: ParcelLockerSlot[] = PARCEL_LOCKER_SLOTS;
export const QUICKBOX_SLOTS: ParcelLockerSlot[] = PARCEL_LOCKER_SLOTS;

/**
 * Partitions all residential buildings (`dom`, `blok_maly`, `blok_sredni`, `blok_wysoki`)
 * directly to their geographically nearest QuickBox locker (`0..7`) for 100% spatial district coherence.
 */
function buildBalancedQuickBoxZones(
  buildings: readonly Building[],
  slots: readonly ParcelLockerSlot[]
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  if (slots.length === 0) return map;

  for (const b of buildings) {
    if (
      b.typ !== 'dom' &&
      b.typ !== 'blok_maly' &&
      b.typ !== 'blok_sredni' &&
      b.typ !== 'blok_wysoki'
    ) {
      continue;
    }
    const bu = (b.uMin + b.uMax) * 0.5;
    const bv = (b.vMin + b.vMax) * 0.5;
    let nearestZone = slots[0].zoneIndex ?? 0;
    let minDist = Infinity;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const d = Math.hypot(bu - s.u, bv - s.v);
      if (d < minDist) {
        minDist = d;
        nearestZone = s.zoneIndex ?? i;
      }
    }
    map.set(b.id, nearestZone);
  }

  return map;
}

export const QUICKBOX_ZONE_BY_BUILDING_ID: ReadonlyMap<string, number> = buildBalancedQuickBoxZones(
  PROCEDURAL_BUILDINGS,
  PARCEL_LOCKER_SLOTS
);

export function getQuickBoxZoneForBuilding(buildingId: string): number | null {
  const z = QUICKBOX_ZONE_BY_BUILDING_ID.get(buildingId);
  return z !== undefined ? z : null;
}

export function getQuickBoxSlotById(slotId: string): ParcelLockerSlot | undefined {
  return PARCEL_LOCKER_SLOTS.find((s) => s.id === slotId);
}

export function getQuickBoxSlotByZone(zoneIndex: number): ParcelLockerSlot | undefined {
  return PARCEL_LOCKER_SLOTS.find((s) => s.zoneIndex === zoneIndex);
}

/**
 * Builds a synthetic delivery target `Building` representing an active QuickBox locker
 * so bikes, scooters, and vans route directly into its dedicated courier parking bay.
 */
export function createQuickBoxTargetBuilding(slot: ParcelLockerSlot): Building {
  return {
    id: `quickbox_${slot.id}`,
    typ: 'quickbox',
    nazwaUlicy: slot.nearestStreetName,
    numerBudynku: slot.zoneIndex + 1,
    pietra: 1,
    mieszkania: 0,
    uMin: slot.lockerRect.uMin,
    uMax: slot.lockerRect.uMax,
    vMin: slot.lockerRect.vMin,
    vMax: slot.lockerRect.vMax,
    height: 20,
    colorVariant: 0,
    dostepnyDlaDostaw: true,
    roadApproachPoint: slot.roadApproachPoint,
    deliveryStopPoint: slot.deliveryStopPoint,
  };
}
export const PROCEDURAL_HOUSE_YARDS: HouseYardFence[] = CITY_STRUCTURES.houseYards;
export const PROCEDURAL_SERVICE_FACILITIES: ServiceFacilitySpec[] =
  CITY_STRUCTURES.serviceFacilities;
export const PROCEDURAL_PARK_LAYOUT: ParkLayoutSpec | null = CITY_STRUCTURES.parkLayout;
export const PROCEDURAL_MARKET_SQUARE_LAYOUT: MarketSquareLayoutSpec | null =
  CITY_STRUCTURES.marketSquareLayout;
export const PROCEDURAL_SCHOOL_GROUNDS: SchoolSportsGroundSpec[] = CITY_STRUCTURES.schoolGrounds;
export const PROCEDURAL_PLAYGROUND_SQUARES: PlaygroundSquareSpec[] =
  CITY_STRUCTURES.playgroundSquares;
export const PROCEDURAL_CAFE_TERRACES: CafeTerraceSpec[] = CITY_STRUCTURES.cafeTerraces;
export const PROCEDURAL_URBAN_PLAZAS: UrbanPlazaSpec[] = CITY_STRUCTURES.urbanPlazas;
export const PROCEDURAL_GARAGE_DRIVEWAYS: GarageDrivewaySpec[] = CITY_STRUCTURES.garageDriveways;
export const PROCEDURAL_BUS_STOPS: BusStopSpec[] = CITY_STRUCTURES.busStops;
export const BUS_STOPS: BusStopSpec[] = PROCEDURAL_BUS_STOPS;
export const PROCEDURAL_URBAN_PROPS: UrbanProp3D[] = CITY_STRUCTURES.urbanProps;

/**
 * Precomputed, topologically sorted back-to-front static 3D scene order (all buildings +
 * 3D wooden yard fence segments & corner/gate posts + park fountain/iron fence/trees/benches/lamps).
 * Cached once at startup so per-frame rendering only interleaves dynamic entities for 144 FPS.
 */
export const STATIC_SCENE_3D_ORDER: StaticScene3DItem[] = buildStaticScene3DOrder(
  PROCEDURAL_BUILDINGS,
  PROCEDURAL_HOUSE_YARDS,
  PROCEDURAL_URBAN_PROPS
);

const customSceneOrderCache = new WeakMap<Building[], StaticScene3DItem[]>();

export function getStaticScene3DOrder(buildings: Building[]): StaticScene3DItem[] {
  if (buildings === PROCEDURAL_BUILDINGS) {
    return STATIC_SCENE_3D_ORDER;
  }
  let cached = customSceneOrderCache.get(buildings);
  if (!cached) {
    cached = buildStaticScene3DOrder(buildings, PROCEDURAL_HOUSE_YARDS, PROCEDURAL_URBAN_PROPS);
    customSceneOrderCache.set(buildings, cached);
  }
  return cached;
}

export function buildProceduralBuildings(): Building[] {
  return PROCEDURAL_BUILDINGS;
}

/**
 * Returns a buildings list where the Base depot garage (`b_base_garage`) matches the
 * footprint and 3D height of the active `warehouseTier` (1–4).
 */
export function applyWarehouseTierToBuildings(
  buildings: Building[],
  warehouseTier: WarehouseTier
): Building[] {
  const spec = getBaseBuildingSpec(warehouseTier);
  const idx = buildings.findIndex((b) => b.id === 'b_base_garage');
  if (idx === -1) return buildings;

  const existing = buildings[idx];
  if (
    existing.uMin === spec.uMin &&
    existing.uMax === spec.uMax &&
    existing.vMin === spec.vMin &&
    existing.vMax === spec.vMax &&
    existing.height === spec.height &&
    existing.colorVariant === warehouseTier
  ) {
    return buildings;
  }

  const next = [...buildings];
  next[idx] = {
    ...existing,
    uMin: spec.uMin,
    uMax: spec.uMax,
    vMin: spec.vMin,
    vMax: spec.vMax,
    height: spec.height,
    colorVariant: warehouseTier,
  };
  return next;
}

function pointInConvexPolygon(pt: Point, poly: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = s;
    } else if (sign !== s) {
      return false;
    }
  }
  return true;
}

/**
 * Hit-tests a canvas world point against Z-sorted buildings (front-to-back).
 *  - In footprintOnly mode: checks exact isometric base rectangle [uMin..uMax] x [vMin..vMax].
 *  - In 3D mode: checks the 6-vertex outer silhouette hexagon of the extruded prism.
 */
export function hitTestBuilding(
  buildingsBackToFront: Building[],
  worldPt: Point,
  footprintOnly: boolean
): Building | null {
  if (footprintOnly) {
    const iso = canvasToIso(worldPt.x, worldPt.y);
    for (let i = buildingsBackToFront.length - 1; i >= 0; i--) {
      const b = buildingsBackToFront[i];
      if (iso.u >= b.uMin && iso.u <= b.uMax && iso.v >= b.vMin && iso.v <= b.vMax) {
        return b;
      }
    }
    return null;
  }

  for (let i = buildingsBackToFront.length - 1; i >= 0; i--) {
    const b = buildingsBackToFront[i];
    const p = getBuildingPrismPoints(b);
    if (
      worldPt.x < p.bLeft.x - 1 ||
      worldPt.x > p.bRight.x + 1 ||
      worldPt.y < p.tBack.y - 1 ||
      worldPt.y > p.bFront.y + 1
    ) {
      continue;
    }
    const silhouette: Point[] = [
      p.tBack,
      p.tRight,
      p.bRight,
      p.bFront,
      p.bLeft,
      p.tLeft,
    ];
    if (pointInConvexPolygon(worldPt, silhouette)) {
      return b;
    }
  }

  return null;
}

export { BASE_DEPOT, MAP_HEIGHT, MAP_WIDTH };
