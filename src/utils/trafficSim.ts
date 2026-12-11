import type { Point, RoadGraph, RoadNode } from '../types/roadGraph';
import {
  PROCEDURAL_BUILDINGS,
  PROCEDURAL_DELIVERY_ZONES,
  PROCEDURAL_GARAGE_DRIVEWAYS,
  type DeliveryZone,
  type GarageDrivewaySpec,
} from './buildings';
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  ROUNDABOUTS,
  canvasToIso,
  isPointInsideMap,
  isoToCanvas,
} from './cityMap';
import type { WorldViewBounds } from './cityRenderer/types';
import {
  ALL_PARKING_NAV_NETWORKS,
  buildAllParkingNavNetworks,
  planParkingEntryRoute,
  planParkingExitRoute,
  type ParkingNavNetwork,
  type ParkingSpotNav,
} from './parkingNavigation';
import {
  findClosestRoadTarget,
  findShortestPath,
  findShortestPathFromEdgePoint,
  findShortestPathToEdgePoint,
} from './pathfinding';
import { applyRightHandLaneOffsets, classifyRoadSegment } from './trafficLanes';

export type NpcCarBodyType = 'hatchback' | 'sedan' | 'suv' | 'kombi';
export type NpcVehicleRole = 'car' | 'supply_van';
export type SupplyVanLivery = 'supply_green' | 'supply_blue';

export type NpcVehiclePhase =
  | 'inactive'
  | 'driving_to_target'
  | 'entering_parking'
  | 'parked'
  | 'exiting_parking'
  | 'exiting_city'
  | 'entering_garage'
  | 'in_garage'
  | 'exiting_garage'
  | 'entering_bay'
  | 'unloading_bay'
  | 'exiting_bay';

export type NpcTargetKind = 'transit' | 'parking' | 'garage' | 'supply_bay';

export interface NpcTrafficObstacle {
  id: string;
  /** Optional numeric ID for fast NPC tie-breaking without string parsing */
  numericId?: number;
  x: number;
  y: number;
  angle: number;
  priority: 'courier' | 'bus' | 'npc';
  /** Large vehicle (van or city bus) requiring slightly larger following clearance */
  isLarge?: boolean;
  /** True when vehicle is parked/off-lane (delivering, depot bay, bus dwell/waiting_merge, parked NPC, unloading supply van) */
  isOffLane?: boolean;
  /** True when a city bus is actively merging back onto the lane out of a bay */
  isMergingOut?: boolean;
}

export interface NpcCompiledPath {
  points: Point[];
  segLengths: number[];
  segAngles: number[];
  segBaseSpeeds: number[];
  totalLength: number;
}

interface BorderPortal {
  nodeId: string;
  x: number;
  y: number;
  /** Direction vector pointing INWARD into the city along the portal's connected edge */
  inwardX: number;
  inwardY: number;
  /** Polar angle around the city center for selecting opposite-side exit portals */
  edgeAngle: number;
}

interface PublicParkingLotEntry {
  network: ParkingNavNetwork;
  entryEdge: [string, string];
  entryRoadPoint: Point;
  exitEdge: [string, string];
  exitRoadPoint: Point;
  spotAngles: Map<string, number>;
}

interface ResidentGarageEntry {
  garageId: string;
  drivewayId: string;
  doorPoint: Point;
  mouthPoint: Point;
  roadPoint: Point;
  roadEdge: [string, string];
  /** Heading angle pointing outward from garage door toward street */
  exitAngle: number;
  /** Heading angle pointing inward from street toward garage door */
  entryAngle: number;
}

interface SupermarketBayEntry {
  zone: DeliveryZone;
  buildingId: string;
  mouthPoint: Point;
  stopPoint: Point;
  roadPoint: Point;
  roadEdge: [string, string];
  parkedAngle: number;
}

export interface NpcCarEntity {
  id: string;
  numericId: number;
  vehicleRole: NpcVehicleRole;
  livery?: SupplyVanLivery;
  bodyType: NpcCarBodyType;
  colorHex: string;
  phase: NpcVehiclePhase;
  targetKind: NpcTargetKind;
  /** True when the vehicle is currently present in the city (including parked/unloading, excluding hidden-in-garage or inactive) */
  active: boolean;
  /** True when a resident car is parked inside its closed garage (hidden from rendering & lights) */
  inGarage: boolean;
  /** False when parked in a lot, unloading in a bay, hidden in garage, or inactive */
  lightsOn: boolean;
  /** Current open-polyline path being followed (null while stationary/inactive) */
  path: NpcCompiledPath | null;
  pathDist: number;
  speedMultiplier: number;
  x: number;
  y: number;
  u: number;
  v: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  angle: number;
  speed: number;
  wheelPhase: number;
  isBraking: boolean;
  blockedTimer: number;
  deadlockReleaseTimer: number;
  /** Portal ID the vehicle entered from (used to avoid immediately exiting the same portal) */
  entryPortalId: string | null;
  /** Portal ID the vehicle is currently heading toward for city exit */
  exitPortalId: string | null;
  /** Assigned public parking lot & spot ID while en route / parked / exiting */
  assignedParkingLotId: string | null;
  assignedParkingSpotId: string | null;
  /** Assigned residential garage ID (permanent for resident commuter cars) */
  assignedGarageId: string | null;
  /** Daily commute schedule (minutes of day) for resident garage cars */
  morningDepartMin: number;
  eveningReturnMin: number;
  lastDepartedDay: number;
  lastReturnedDay: number;
  /** Assigned supermarket building ID while a supply van is en route / unloading / exiting */
  assignedSupplyBuildingId: string | null;
  /** Game minute timestamp when parked/unloading vehicle should depart (or next spawn cooldown) */
  parkedUntilGameMinutes: number;
  /** Wait timer when checking street clearance at a parking/garage/bay exit mouth */
  exitYieldTimer: number;
}

export interface NpcTrafficState {
  publicGraph: RoadGraph;
  residentGraph: RoadGraph;
  portals: BorderPortal[];
  parkingLots: PublicParkingLotEntry[];
  parkingLotById: Map<string, PublicParkingLotEntry>;
  occupiedParkingSpotIds: Set<string>;
  occupiedCountByLotId: Map<string, number>;
  garages: ResidentGarageEntry[];
  garageById: Map<string, ResidentGarageEntry>;
  supplyBays: SupermarketBayEntry[];
  supplyBayByBuildingId: Map<string, SupermarketBayEntry>;
  occupiedSupplyBuildingIds: Set<string>;
  cars: NpcCarEntity[];
  graphRef: RoadGraph | null;
  maxPoolSize: number;
  overviewInitialized: boolean;
  rngState: number;
  rotationCounter: number;
  spawnCooldownSec: number;
}

// 8 realistic civilian car paint colors (silver, graphite, navy, white, burgundy, sand, olive, sky-blue)
export const NPC_CAR_COLORS: readonly string[] = [
  '#cbd5e1', // srebrny
  '#475569', // grafitowy
  '#1e3a8a', // granatowy
  '#f1f5f9', // biały
  '#881337', // bordowy
  '#d6c3a5', // piaskowy
  '#4d6b3c', // oliwkowy
  '#5b9bd5', // błękitny
];

const NPC_CAR_BODY_TYPES: readonly NpcCarBodyType[] = [
  'hatchback',
  'sedan',
  'suv',
  'kombi',
];

const DEFAULT_DESKTOP_DRIVING_CAR_COUNT = 14;
const DEFAULT_MOBILE_DRIVING_CAR_COUNT = 11;
const RESIDENT_GARAGE_CAR_COUNT = 7; // within 6–8 range
const SUPPLY_VAN_POOL_COUNT = 3; // 2–3 external supermarket supply vans
const MIN_FREE_PARKING_SPOTS_FOR_PLAYER = 3;
const TARGET_PARKING_FILL_RATIO = 0.28; // 25–30% natural occupancy
const MAX_TOTAL_PARKED_CARS = 28;

const CAR_HALF_LENGTH = 8.2;
const CAR_HALF_WIDTH = 4.1;
const SUPPLY_VAN_HALF_LENGTH = 9.1;
const SUPPLY_VAN_HALF_WIDTH = 4.4;
const MIN_SPAWN_SPACING = 62;

const AVENUE_BASE_SPEED = 145; // ~133..157 px/s with per-car multiplier
const LOCAL_BASE_SPEED = 108; // ~99..117 px/s with per-car multiplier
const ROUNDABOUT_BASE_SPEED = 92; // smooth roundabout ring cruising speed
const SUPPLY_VAN_AVENUE_SPEED = 128;
const SUPPLY_VAN_LOCAL_SPEED = 96;
const SUPPLY_VAN_ROUNDABOUT_SPEED = 84;
const PARKING_AISLE_SPEED = 46;
const DRIVEWAY_MANEUVER_SPEED = 38;

const FOLLOW_DIST_CAR = 44;
const FOLLOW_DIST_LARGE = 50;
const FOLLOW_STOP_CAR = 23;
const FOLLOW_STOP_LARGE = 27;
const FOLLOW_LATERAL_CAR = 9.5;
const FOLLOW_LATERAL_LARGE = 11.5;

const EXIT_MOUTH_CLEARANCE_RADIUS = 34;
const EXIT_MOUTH_YIELD_MAX_SEC = 4.8;
const ROUNDABOUT_YIELD_DIST_MIN = 86;
const ROUNDABOUT_YIELD_DIST_MAX = 108;
const ROUNDABOUT_CONFLICT_RADIUS = 68;
const DEADLOCK_TIMEOUT_SEC = 2.2;
const DEADLOCK_RELEASE_SEC = 1.4;

const PORTAL_LEAD_EXTENSION_PX = 76;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function distPt(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(current: number, target: number, t: number): number {
  const diff = normalizeAngle(target - current);
  return normalizeAngle(current + diff * clamp(t, 0, 1));
}

function nextRand(state: NpcTrafficState): number {
  let s = (state.rngState + 0x6d2b79f5) | 0;
  state.rngState = s;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function getMinuteOfDay(gameMinutes: number): number {
  const m = gameMinutes % 1440;
  return m < 0 ? m + 1440 : m;
}

function getGameDayIndex(gameMinutes: number): number {
  return Math.floor(gameMinutes / 1440);
}

export function computeNpcCarIsoBounds(
  x: number,
  y: number,
  angle: number,
  isSupplyVan = false
): {
  u: number;
  v: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
} {
  const isoPos = canvasToIso(x, y);
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const du = fx * 0.5 + fy;
  const dv = fx * 0.5 - fy;
  const dLen = Math.hypot(du, dv) || 1;
  const au = Math.abs(du / dLen);
  const av = Math.abs(dv / dLen);
  const halfLen = isSupplyVan ? SUPPLY_VAN_HALF_LENGTH : CAR_HALF_LENGTH;
  const halfWid = isSupplyVan ? SUPPLY_VAN_HALF_WIDTH : CAR_HALF_WIDTH;
  const halfU = halfLen * au + halfWid * av;
  const halfV = halfLen * av + halfWid * au;
  return {
    u: isoPos.u,
    v: isoPos.v,
    uMin: isoPos.u - halfU,
    uMax: isoPos.u + halfU,
    vMin: isoPos.v - halfV,
    vMax: isoPos.v + halfV,
  };
}

/**
 * Returns true if an edge is an internal residential house-access alley connecting
 * the two endpoints (`_a` <-> `_b`) of the same `n_acc_*` stub road.
 */
function isInternalAccessRoadEdge(a: string, b: string): boolean {
  if (!a.startsWith('n_acc_') || !b.startsWith('n_acc_')) return false;
  const rootA = a.endsWith('_a') || a.endsWith('_b') ? a.slice(0, -2) : '';
  const rootB = b.endsWith('_a') || b.endsWith('_b') ? b.slice(0, -2) : '';
  return rootA.length > 0 && rootA === rootB;
}

/**
 * Builds both the public city graph (excluding Base depot and internal house-access alleys)
 * and the resident graph (excluding only Base depot so garage cars on residential stubs can drive home).
 */
function buildFilteredRoadGraphs(graph: RoadGraph): {
  publicGraph: RoadGraph;
  residentGraph: RoadGraph;
  nodeMap: Map<string, RoadNode>;
} {
  const excludedIds = new Set<string>();
  const keptNodes: RoadNode[] = [];
  const nodeMap = new Map<string, RoadNode>();

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (n.id === 'base' || n.kind === 'base') {
      excludedIds.add(n.id);
      continue;
    }
    keptNodes.push(n);
    nodeMap.set(n.id, n);
  }

  const residentEdges = graph.edges.filter(
    (e) => !excludedIds.has(e[0]) && !excludedIds.has(e[1])
  );
  const publicEdges = residentEdges.filter((e) => !isInternalAccessRoadEdge(e[0], e[1]));

  return {
    publicGraph: { nodes: keptNodes, edges: publicEdges },
    residentGraph: { nodes: keptNodes, edges: residentEdges },
    nodeMap,
  };
}

/**
 * Discovers all border entry/exit portals (`kind === 'endpoint'`, `ep_*`) connected to `publicGraph`.
 */
function discoverBorderPortals(
  publicGraph: RoadGraph,
  nodeMap: Map<string, RoadNode>
): BorderPortal[] {
  const neighborById = new Map<string, RoadNode>();
  for (let i = 0; i < publicGraph.edges.length; i++) {
    const [aId, bId] = publicGraph.edges[i];
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b) continue;
    if (!neighborById.has(aId)) neighborById.set(aId, b);
    if (!neighborById.has(bId)) neighborById.set(bId, a);
  }

  const cx = MAP_WIDTH * 0.5;
  const cy = MAP_HEIGHT * 0.5;
  const portals: BorderPortal[] = [];

  for (let i = 0; i < publicGraph.nodes.length; i++) {
    const n = publicGraph.nodes[i];
    if (n.kind !== 'endpoint' && !n.id.startsWith('ep_')) continue;
    const nb = neighborById.get(n.id);
    if (!nb) continue;
    const dx = nb.x - n.x;
    const dy = nb.y - n.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    portals.push({
      nodeId: n.id,
      x: n.x,
      y: n.y,
      inwardX: dx / len,
      inwardY: dy / len,
      edgeAngle: Math.atan2(n.y - cy, n.x - cx),
    });
  }

  // Fallback for custom-edited maps without explicit endpoint nodes: pick outermost intersections
  if (portals.length < 2) {
    for (let i = 0; i < publicGraph.nodes.length; i++) {
      const n = publicGraph.nodes[i];
      if (isPointInsideMap(n, 210)) continue;
      const nb = neighborById.get(n.id);
      if (!nb) continue;
      const dx = nb.x - n.x;
      const dy = nb.y - n.y;
      const len = Math.hypot(dx, dy) || 1;
      portals.push({
        nodeId: n.id,
        x: n.x,
        y: n.y,
        inwardX: dx / len,
        inwardY: dy / len,
        edgeAngle: Math.atan2(n.y - cy, n.x - cx),
      });
    }
  }

  return portals;
}

/**
 * Discovers all public market & courtyard parking lots (excluding Bus Station and Base fleet lot)
 * that have > MIN_FREE_PARKING_SPOTS_FOR_PLAYER stalls and valid street connections.
 */
function discoverPublicParkingLots(graph: RoadGraph): PublicParkingLotEntry[] {
  const networks =
    graph.nodes.length > 0 && ALL_PARKING_NAV_NETWORKS.length > 0
      ? ALL_PARKING_NAV_NETWORKS
      : buildAllParkingNavNetworks(graph);

  const result: PublicParkingLotEntry[] = [];
  for (let i = 0; i < networks.length; i++) {
    const net = networks[i];
    if (net.kind !== 'market' && net.kind !== 'courtyard') continue;
    if (net.spots.length <= MIN_FREE_PARKING_SPOTS_FOR_PLAYER) continue;

    const entryNode = net.nodes.find((n) => n.id === net.entryRoadNodeId);
    const exitNode = net.nodes.find((n) => n.id === net.exitRoadNodeId);
    if (!entryNode?.roadConnection || !exitNode?.roadConnection) continue;

    const spotAngles = new Map<string, number>();
    for (let s = 0; s < net.spots.length; s++) {
      const spot: ParkingSpotNav = net.spots[s];
      const p0 = isoToCanvas(spot.parkPoint.u, spot.parkPoint.v);
      const p1 = isoToCanvas(
        spot.parkPoint.u + spot.entryDirIso.u,
        spot.parkPoint.v + spot.entryDirIso.v
      );
      spotAngles.set(spot.id, Math.atan2(p1.y - p0.y, p1.x - p0.x));
    }

    result.push({
      network: net,
      entryEdge: entryNode.roadConnection.edge,
      entryRoadPoint: { x: entryNode.x, y: entryNode.y },
      exitEdge: exitNode.roadConnection.edge,
      exitRoadPoint: { x: exitNode.x, y: exitNode.y },
      spotAngles,
    });
  }

  return result;
}

/**
 * Matches procedural residential garages (`typ === 'garaz'`) with their `PROCEDURAL_GARAGE_DRIVEWAYS`
 * and selects 6–8 spatially well-spread garages with valid road access for resident commuter cars.
 */
function discoverResidentGarages(
  residentGraph: RoadGraph,
  portals: readonly BorderPortal[]
): ResidentGarageEntry[] {
  if (portals.length === 0) return [];
  const drivewayBySeq = new Map<string, GarageDrivewaySpec>();
  for (let i = 0; i < PROCEDURAL_GARAGE_DRIVEWAYS.length; i++) {
    const dw = PROCEDURAL_GARAGE_DRIVEWAYS[i];
    const m = /^gdw_(\d+)$/.exec(dw.id);
    if (m) drivewayBySeq.set(m[1], dw);
  }

  const allCandidates: ResidentGarageEntry[] = [];
  const samplePortalId = portals[0].nodeId;

  for (let i = 0; i < PROCEDURAL_BUILDINGS.length; i++) {
    const b = PROCEDURAL_BUILDINGS[i];
    if (b.typ !== 'garaz') continue;
    const seqMatch = /^b_garaz_(\d+)$/.exec(b.id);
    const dw = seqMatch ? drivewayBySeq.get(seqMatch[1]) : undefined;
    if (!dw) continue;

    const side = b.streetSide;
    if (!side) continue;

    let doorIso: { u: number; v: number };
    let mouthIso: { u: number; v: number };

    if (side === 'vMin') {
      const uc = (dw.uMin + dw.uMax) * 0.5;
      doorIso = { u: uc, v: b.vMin };
      mouthIso = { u: uc, v: dw.vMin };
    } else if (side === 'vMax') {
      const uc = (dw.uMin + dw.uMax) * 0.5;
      doorIso = { u: uc, v: b.vMax };
      mouthIso = { u: uc, v: dw.vMax };
    } else if (side === 'uMin') {
      const vc = (dw.vMin + dw.vMax) * 0.5;
      doorIso = { u: b.uMin, v: vc };
      mouthIso = { u: dw.uMin, v: vc };
    } else {
      const vc = (dw.vMin + dw.vMax) * 0.5;
      doorIso = { u: b.uMax, v: vc };
      mouthIso = { u: dw.uMax, v: vc };
    }

    const doorPoint = isoToCanvas(doorIso.u, doorIso.v);
    const mouthPoint = isoToCanvas(mouthIso.u, mouthIso.v);
    const roadSnap = findClosestRoadTarget(residentGraph, mouthPoint, 56);
    if (!roadSnap || !roadSnap.edge || roadSnap.edgeMeta?.oneWay) continue;

    // Verify garage road point is reachable from the border portal network
    const probe = findShortestPathToEdgePoint(
      residentGraph,
      samplePortalId,
      roadSnap.edge,
      roadSnap.point
    );
    if (!probe || probe.points.length < 2) continue;

    const exitAngle = Math.atan2(mouthPoint.y - doorPoint.y, mouthPoint.x - doorPoint.x);
    const entryAngle = normalizeAngle(exitAngle + Math.PI);

    allCandidates.push({
      garageId: b.id,
      drivewayId: dw.id,
      doorPoint,
      mouthPoint,
      roadPoint: roadSnap.point,
      roadEdge: roadSnap.edge,
      exitAngle,
      entryAngle,
    });
  }

  if (allCandidates.length <= RESIDENT_GARAGE_CAR_COUNT) {
    return allCandidates;
  }

  // Greedy farthest-point spread so selected 7 resident garages cover different neighborhoods
  const selected: ResidentGarageEntry[] = [allCandidates[0]];
  const used = new Set<number>([0]);
  while (selected.length < RESIDENT_GARAGE_CAR_COUNT) {
    let bestIdx = -1;
    let bestMinDist = -1;
    for (let i = 0; i < allCandidates.length; i++) {
      if (used.has(i)) continue;
      const cand = allCandidates[i];
      let minD = Infinity;
      for (let j = 0; j < selected.length; j++) {
        const d = distPt(cand.mouthPoint, selected[j].mouthPoint);
        if (d < minD) minD = d;
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    used.add(bestIdx);
    selected.push(allCandidates[bestIdx]);
  }

  return selected;
}

/**
 * Discovers all supermarket delivery bays (`buildingType === 'sklep'`) with valid public road snaps.
 */
function discoverSupermarketBays(
  publicGraph: RoadGraph,
  portals: readonly BorderPortal[]
): SupermarketBayEntry[] {
  if (portals.length === 0) return [];
  const samplePortalId = portals[0].nodeId;
  const result: SupermarketBayEntry[] = [];

  for (let i = 0; i < PROCEDURAL_DELIVERY_ZONES.length; i++) {
    const dz = PROCEDURAL_DELIVERY_ZONES[i];
    if (dz.buildingType !== 'sklep') continue;

    const mouthPoint: Point = { x: dz.mouth.x, y: dz.mouth.y };
    const stopPoint: Point = { x: dz.stop.x, y: dz.stop.y };
    const roadSnap = findClosestRoadTarget(publicGraph, mouthPoint, 58);
    if (!roadSnap || !roadSnap.edge || roadSnap.edgeMeta?.oneWay) continue;

    const probe = findShortestPathToEdgePoint(
      publicGraph,
      samplePortalId,
      roadSnap.edge,
      roadSnap.point
    );
    if (!probe || probe.points.length < 2) continue;

    const parkedAngle = Math.atan2(stopPoint.y - mouthPoint.y, stopPoint.x - mouthPoint.x);
    result.push({
      zone: dz,
      buildingId: dz.buildingId,
      mouthPoint,
      stopPoint,
      roadPoint: roadSnap.point,
      roadEdge: roadSnap.edge,
      parkedAngle,
    });
  }

  return result;
}

function compileOpenPath(
  rawPoints: readonly Point[],
  mode: 'road_car' | 'road_van' | 'parking_aisle' | 'driveway'
): NpcCompiledPath | null {
  if (rawPoints.length < 2) return null;
  const clean: Point[] = [{ x: rawPoints[0].x, y: rawPoints[0].y }];
  for (let i = 1; i < rawPoints.length; i++) {
    if (distPt(clean[clean.length - 1], rawPoints[i]) >= 0.75) {
      clean.push({ x: rawPoints[i].x, y: rawPoints[i].y });
    }
  }
  if (clean.length < 2) return null;

  const segLengths: number[] = [];
  const segAngles: number[] = [];
  const segBaseSpeeds: number[] = [];
  let totalLength = 0;

  for (let i = 0; i < clean.length - 1; i++) {
    const a = clean[i];
    const b = clean[i + 1];
    const len = distPt(a, b);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    let baseSpeed: number;
    if (mode === 'parking_aisle') {
      baseSpeed = PARKING_AISLE_SPEED;
    } else if (mode === 'driveway') {
      baseSpeed = DRIVEWAY_MANEUVER_SPEED;
    } else {
      const spec = classifyRoadSegment(a, b);
      if (mode === 'road_van') {
        baseSpeed =
          spec.roadClass === 'roundabout'
            ? SUPPLY_VAN_ROUNDABOUT_SPEED
            : spec.roadClass === 'avenue'
              ? SUPPLY_VAN_AVENUE_SPEED
              : SUPPLY_VAN_LOCAL_SPEED;
      } else {
        baseSpeed =
          spec.roadClass === 'roundabout'
            ? ROUNDABOUT_BASE_SPEED
            : spec.roadClass === 'avenue'
              ? AVENUE_BASE_SPEED
              : LOCAL_BASE_SPEED;
      }
    }
    segLengths.push(len);
    segAngles.push(angle);
    segBaseSpeeds.push(baseSpeed);
    totalLength += len;
  }

  if (totalLength < 2) return null;

  return {
    points: clean,
    segLengths,
    segAngles,
    segBaseSpeeds,
    totalLength,
  };
}

/**
 * Extends the start or end of a road polyline smoothly off the map edge so vehicles
 * appear from and vanish beyond the visible city boundary without popping in mid-road.
 */
function extendPortalRoadPoints(
  pts: Point[],
  extendStart: boolean,
  extendEnd: boolean
): Point[] {
  if (pts.length < 2) return pts;
  const out = pts.map((p) => ({ x: p.x, y: p.y }));
  if (extendStart) {
    const p0 = out[0];
    const p1 = out[1];
    const dx = p0.x - p1.x;
    const dy = p0.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len > 1 && !isPointInsideMap(p0, 95)) {
      out.unshift({
        x: p0.x + (dx / len) * PORTAL_LEAD_EXTENSION_PX,
        y: p0.y + (dy / len) * PORTAL_LEAD_EXTENSION_PX,
      });
    }
  }
  if (extendEnd) {
    const pn = out[out.length - 1];
    const prev = out[out.length - 2];
    const dx = pn.x - prev.x;
    const dy = pn.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 1 && !isPointInsideMap(pn, 95)) {
      out.push({
        x: pn.x + (dx / len) * PORTAL_LEAD_EXTENSION_PX,
        y: pn.y + (dy / len) * PORTAL_LEAD_EXTENSION_PX,
      });
    }
  }
  return out;
}

function sampleOpenPath(
  path: NpcCompiledPath,
  rawDist: number
): { x: number; y: number; angle: number; baseSpeed: number; clampedDist: number } {
  const clampedDist = clamp(rawDist, 0, path.totalLength);
  let acc = 0;
  for (let i = 0; i < path.segLengths.length; i++) {
    const segLen = path.segLengths[i];
    if (acc + segLen >= clampedDist || i === path.segLengths.length - 1) {
      const a = path.points[i];
      const b = path.points[i + 1];
      const frac = segLen > 1e-5 ? clamp((clampedDist - acc) / segLen, 0, 1) : 0;
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        angle: path.segAngles[i],
        baseSpeed: path.segBaseSpeeds[i],
        clampedDist,
      };
    }
    acc += segLen;
  }
  const lastIdx = path.segLengths.length - 1;
  const lastPt = path.points[path.points.length - 1];
  return {
    x: lastPt.x,
    y: lastPt.y,
    angle: path.segAngles[lastIdx] ?? 0,
    baseSpeed: path.segBaseSpeeds[lastIdx] ?? LOCAL_BASE_SPEED,
    clampedDist: path.totalLength,
  };
}

function computePathLookAheadAngle(
  path: NpcCompiledPath,
  dist: number,
  fallbackAngle: number,
  isOffRoadManeuver: boolean
): number {
  const backOff = isOffRoadManeuver ? 3 : 5;
  const frontOff = isOffRoadManeuver ? 5 : 9;
  const pBack = sampleOpenPath(path, dist - backOff);
  const pFront = sampleOpenPath(path, dist + frontOff);
  const dx = pFront.x - pBack.x;
  const dy = pFront.y - pBack.y;
  if (dx * dx + dy * dy < 0.25) {
    return fallbackAngle;
  }
  return Math.atan2(dy, dx);
}

function computePathCornerSpeedFactor(
  path: NpcCompiledPath,
  dist: number,
  isOffRoadManeuver: boolean
): number {
  if (isOffRoadManeuver) return 1;
  const curAngle = computePathLookAheadAngle(path, dist, 0, false);
  const aheadAngle = computePathLookAheadAngle(path, dist + 30, curAngle, false);
  const turnRad = Math.abs(normalizeAngle(aheadAngle - curAngle));
  if (turnRad <= 0.16) {
    return 1;
  }
  const severity = clamp((turnRad - 0.16) / 0.78, 0, 1);
  return 1 - 0.34 * severity;
}

function syncCarSpatialState(car: NpcCarEntity, x: number, y: number, angle: number): void {
  car.x = x;
  car.y = y;
  car.angle = angle;
  const bounds = computeNpcCarIsoBounds(x, y, angle, car.vehicleRole === 'supply_van');
  car.u = bounds.u;
  car.v = bounds.v;
  car.uMin = bounds.uMin;
  car.uMax = bounds.uMax;
  car.vMin = bounds.vMin;
  car.vMax = bounds.vMax;
}

function isPointOutsideView(
  x: number,
  y: number,
  viewBounds: WorldViewBounds | null | undefined,
  margin = 65
): boolean {
  if (!viewBounds) return true;
  return (
    x < viewBounds.minX - margin ||
    x > viewBounds.maxX + margin ||
    y < viewBounds.minY - margin ||
    y > viewBounds.maxY + margin
  );
}

function isAreaClearOfVehicles(
  x: number,
  y: number,
  radius: number,
  allObstacles: readonly NpcTrafficObstacle[],
  ignoreId?: string
): boolean {
  const rSq = radius * radius;
  for (let i = 0; i < allObstacles.length; i++) {
    const o = allObstacles[i];
    if (o.isOffLane || (ignoreId && o.id === ignoreId)) continue;
    const dx = o.x - x;
    const dy = o.y - y;
    if (dx * dx + dy * dy < rSq) {
      return false;
    }
  }
  return true;
}

function isAreaClearOfPoints(
  x: number,
  y: number,
  radius: number,
  occupiedPts: ReadonlyArray<{ x: number; y: number }>
): boolean {
  const rSq = radius * radius;
  for (let i = 0; i < occupiedPts.length; i++) {
    const o = occupiedPts[i];
    const dx = o.x - x;
    const dy = o.y - y;
    if (dx * dx + dy * dy < rSq) {
      return false;
    }
  }
  return true;
}

function reserveParkingSpot(
  state: NpcTrafficState,
  lotId: string,
  spotId: string
): void {
  if (state.occupiedParkingSpotIds.has(spotId)) return;
  state.occupiedParkingSpotIds.add(spotId);
  state.occupiedCountByLotId.set(lotId, (state.occupiedCountByLotId.get(lotId) ?? 0) + 1);
}

function releaseParkingSpot(state: NpcTrafficState, car: NpcCarEntity): void {
  if (car.assignedParkingSpotId && state.occupiedParkingSpotIds.has(car.assignedParkingSpotId)) {
    state.occupiedParkingSpotIds.delete(car.assignedParkingSpotId);
    if (car.assignedParkingLotId) {
      const prev = state.occupiedCountByLotId.get(car.assignedParkingLotId) ?? 0;
      state.occupiedCountByLotId.set(car.assignedParkingLotId, Math.max(0, prev - 1));
    }
  }
  car.assignedParkingLotId = null;
  car.assignedParkingSpotId = null;
}

function releaseSupplyBay(state: NpcTrafficState, car: NpcCarEntity): void {
  if (car.assignedSupplyBuildingId) {
    state.occupiedSupplyBuildingIds.delete(car.assignedSupplyBuildingId);
    car.assignedSupplyBuildingId = null;
  }
}

function pickEntryPortal(
  state: NpcTrafficState,
  viewBounds: WorldViewBounds | null | undefined,
  occupiedPts: ReadonlyArray<{ x: number; y: number }>,
  avoidPortalId?: string | null
): BorderPortal | null {
  if (state.portals.length === 0) return null;
  const startIdx = Math.floor(nextRand(state) * state.portals.length);
  let fallback: BorderPortal | null = null;

  for (let k = 0; k < state.portals.length; k++) {
    const p = state.portals[(startIdx + k) % state.portals.length];
    if (avoidPortalId && p.nodeId === avoidPortalId && state.portals.length > 1) continue;
    if (!isAreaClearOfPoints(p.x, p.y, MIN_SPAWN_SPACING, occupiedPts)) continue;
    if (isPointOutsideView(p.x, p.y, viewBounds, 40)) {
      return p;
    }
    if (!fallback && !isPointInsideMap(p, 95)) {
      fallback = p;
    }
  }
  return fallback;
}

function pickExitPortal(
  state: NpcTrafficState,
  originPoint: Point,
  avoidPortalId?: string | null
): BorderPortal | null {
  if (state.portals.length === 0) return null;
  const candidates: BorderPortal[] = [];
  for (let i = 0; i < state.portals.length; i++) {
    const p = state.portals[i];
    if (avoidPortalId && p.nodeId === avoidPortalId && state.portals.length > 1) continue;
    if (distPt(originPoint, p) >= 620) {
      candidates.push(p);
    }
  }
  const pool = candidates.length > 0 ? candidates : state.portals;
  return pool[Math.floor(nextRand(state) * pool.length)];
}

/**
 * Picks a random free parking spot across public market/courtyard lots, strictly leaving
 * at least `MIN_FREE_PARKING_SPOTS_FOR_PLAYER` (3) free stalls in every lot for player vans.
 */
function pickFreeParkingSpot(
  state: NpcTrafficState
): { lot: PublicParkingLotEntry; spot: ParkingSpotNav } | null {
  if (state.occupiedParkingSpotIds.size >= MAX_TOTAL_PARKED_CARS) return null;
  if (state.parkingLots.length === 0) return null;

  const eligibleLots: PublicParkingLotEntry[] = [];
  for (let i = 0; i < state.parkingLots.length; i++) {
    const lot = state.parkingLots[i];
    const used = state.occupiedCountByLotId.get(lot.network.lotId) ?? 0;
    const free = lot.network.spots.length - used;
    if (free > MIN_FREE_PARKING_SPOTS_FOR_PLAYER) {
      eligibleLots.push(lot);
    }
  }
  if (eligibleLots.length === 0) return null;

  const chosenLot = eligibleLots[Math.floor(nextRand(state) * eligibleLots.length)];
  const freeSpots: ParkingSpotNav[] = [];
  for (let i = 0; i < chosenLot.network.spots.length; i++) {
    const s = chosenLot.network.spots[i];
    if (!state.occupiedParkingSpotIds.has(s.id)) {
      freeSpots.push(s);
    }
  }
  if (freeSpots.length <= MIN_FREE_PARKING_SPOTS_FOR_PLAYER) return null;

  const spot = freeSpots[Math.floor(nextRand(state) * freeSpots.length)];
  return { lot: chosenLot, spot };
}

function buildPortalToPortalPath(
  state: NpcTrafficState,
  fromPortal: BorderPortal,
  toPortal: BorderPortal,
  laneIndex: 0 | 1
): NpcCompiledPath | null {
  const res = findShortestPath(state.publicGraph, fromPortal.nodeId, toPortal.nodeId);
  if (!res || res.points.length < 2) return null;
  const offsetPts = applyRightHandLaneOffsets(res.points, {
    laneIndex,
    vehicleClass: 'car',
  });
  const extended = extendPortalRoadPoints(offsetPts, true, true);
  return compileOpenPath(extended, 'road_car');
}

function buildRoadToEdgePointPath(
  graph: RoadGraph,
  fromPortalId: string,
  targetEdge: [string, string],
  targetRoadPoint: Point,
  vehicleRole: NpcVehicleRole,
  laneIndex: 0 | 1
): NpcCompiledPath | null {
  const res = findShortestPathToEdgePoint(graph, fromPortalId, targetEdge, targetRoadPoint);
  if (!res || res.points.length < 2) return null;
  const offsetPts = applyRightHandLaneOffsets(res.points, {
    laneIndex,
    vehicleClass: vehicleRole === 'supply_van' ? 'van' : 'car',
  });
  const extended = extendPortalRoadPoints(offsetPts, true, false);
  return compileOpenPath(extended, vehicleRole === 'supply_van' ? 'road_van' : 'road_car');
}

function buildEdgePointToPortalPath(
  graph: RoadGraph,
  startPos: Point,
  fromEdge: [string, string],
  fromRoadPoint: Point,
  toPortalId: string,
  vehicleRole: NpcVehicleRole,
  laneIndex: 0 | 1
): NpcCompiledPath | null {
  const res = findShortestPathFromEdgePoint(graph, fromEdge, fromRoadPoint, toPortalId);
  if (!res || res.points.length < 2) return null;
  const offsetPts = applyRightHandLaneOffsets(res.points, {
    laneIndex,
    vehicleClass: vehicleRole === 'supply_van' ? 'van' : 'car',
  });
  const extended = extendPortalRoadPoints(offsetPts, false, true);
  // Prepend current maneuver position so the turn from driveway onto right lane is continuous
  if (extended.length > 0 && distPt(startPos, extended[0]) > 1.5) {
    extended.unshift({ x: startPos.x, y: startPos.y });
  }
  return compileOpenPath(extended, vehicleRole === 'supply_van' ? 'road_van' : 'road_car');
}

function rotateCarAppearance(state: NpcTrafficState, car: NpcCarEntity): void {
  const idx = state.rotationCounter++;
  car.bodyType = NPC_CAR_BODY_TYPES[idx % NPC_CAR_BODY_TYPES.length];
  car.colorHex =
    NPC_CAR_COLORS[(idx * 3 + Math.floor(idx / 4) + car.numericId) % NPC_CAR_COLORS.length];
  car.speedMultiplier = 0.92 + ((idx * 7 + car.numericId) % 11) * (0.16 / 10);
}

/**
 * Computes desired actively driving NPC passenger car count according to daily city traffic rhythm:
 * - Rush hours (07:00–09:30, 15:30–18:30): 100%
 * - Daytime (09:30–15:30, 18:30–22:00): ~80%
 * - Late night (23:30–05:00): calm 3–4 night cars
 * - Smooth ramps during dawn (05:00–07:00) & late evening (22:00–23:30)
 */
export function computeDesiredNpcCarCount(
  gameMinutes: number,
  maxActiveCars: number,
  overviewMode: boolean
): number {
  if (maxActiveCars <= 0) return 0;
  if (overviewMode) {
    return Math.max(1, Math.min(maxActiveCars, Math.round(maxActiveCars * 0.85)));
  }

  const mod = getMinuteOfDay(gameMinutes);
  const nightCount = maxActiveCars >= 13 ? 4 : 3;
  const dayCount = Math.max(nightCount, Math.round(maxActiveCars * 0.82));

  if (mod >= 23 * 60 + 30 || mod < 5 * 60) {
    return nightCount;
  }
  if (mod < 7 * 60) {
    const t = (mod - 5 * 60) / 120;
    return Math.round(nightCount + (maxActiveCars - nightCount) * t);
  }
  if (mod < 9 * 60 + 30) {
    return maxActiveCars;
  }
  if (mod < 15 * 60 + 30) {
    return dayCount;
  }
  if (mod < 18 * 60 + 30) {
    return maxActiveCars;
  }
  if (mod < 22 * 60) {
    return dayCount;
  }
  const t = (mod - 22 * 60) / 90;
  return Math.round(dayCount + (nightCount - dayCount) * t);
}

function detectDefaultMaxDrivingCars(): number {
  if (typeof window === 'undefined') return DEFAULT_DESKTOP_DRIVING_CAR_COUNT;
  const isCoarseOrSmall =
    window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 1024;
  return isCoarseOrSmall
    ? DEFAULT_MOBILE_DRIVING_CAR_COUNT
    : DEFAULT_DESKTOP_DRIVING_CAR_COUNT;
}

function createEmptyNpcEntity(
  numericId: number,
  vehicleRole: NpcVehicleRole,
  bodyType: NpcCarBodyType,
  colorHex: string,
  livery?: SupplyVanLivery
): NpcCarEntity {
  return {
    id: vehicleRole === 'supply_van' ? `npc_supply_${numericId}` : `npc_car_${numericId}`,
    numericId,
    vehicleRole,
    livery,
    bodyType,
    colorHex,
    phase: 'inactive',
    targetKind: 'transit',
    active: false,
    inGarage: false,
    lightsOn: false,
    path: null,
    pathDist: 0,
    speedMultiplier: 0.92 + ((numericId * 7) % 11) * (0.16 / 10),
    x: 0,
    y: 0,
    u: 0,
    v: 0,
    uMin: 0,
    uMax: 0,
    vMin: 0,
    vMax: 0,
    angle: 0,
    speed: 0,
    wheelPhase: 0,
    isBraking: false,
    blockedTimer: 0,
    deadlockReleaseTimer: 0,
    entryPortalId: null,
    exitPortalId: null,
    assignedParkingLotId: null,
    assignedParkingSpotId: null,
    assignedGarageId: null,
    morningDepartMin: 420,
    eveningReturnMin: 1020,
    lastDepartedDay: -999,
    lastReturnedDay: -999,
    assignedSupplyBuildingId: null,
    parkedUntilGameMinutes: 0,
    exitYieldTimer: 0,
  };
}

/**
 * Spawns a border-entering passenger car on a fresh trip (`parking` or `transit`).
 * Optionally places it mid-trip when `spawnMidRoute === true` (initial game / overview populate).
 */
function spawnCityPassengerTrip(
  state: NpcTrafficState,
  car: NpcCarEntity,
  gameMinutes: number,
  occupiedPts: Array<{ x: number; y: number }>,
  viewBounds: WorldViewBounds | null | undefined,
  opts?: { spawnMidRoute?: boolean; forceTransit?: boolean }
): boolean {
  const spawnMidRoute = Boolean(opts?.spawnMidRoute);
  const mod = getMinuteOfDay(gameMinutes);
  const isNight = mod >= 22 * 60 + 30 || mod < 5 * 60 + 30;

  // Decide between parking visit vs cross-city transit (keep lots at ~25–30% during daytime)
  const totalPublicSpots = state.parkingLots.reduce((acc, l) => acc + l.network.spots.length, 0);
  const targetParkedCount = Math.min(
    MAX_TOTAL_PARKED_CARS,
    Math.round(totalPublicSpots * TARGET_PARKING_FILL_RATIO)
  );
  const wantsParking =
    !opts?.forceTransit &&
    !isNight &&
    state.occupiedParkingSpotIds.size < targetParkedCount &&
    nextRand(state) < 0.45;

  const entryPortal = spawnMidRoute
    ? state.portals[Math.floor(nextRand(state) * state.portals.length)]
    : pickEntryPortal(state, viewBounds, occupiedPts);
  if (!entryPortal) return false;

  rotateCarAppearance(state, car);

  if (wantsParking) {
    const pick = pickFreeParkingSpot(state);
    if (pick) {
      const roadPath = buildRoadToEdgePointPath(
        state.publicGraph,
        entryPortal.nodeId,
        pick.lot.entryEdge,
        pick.lot.entryRoadPoint,
        'car',
        0
      );
      if (roadPath) {
        const startDist = spawnMidRoute
          ? clamp(roadPath.totalLength * (0.12 + nextRand(state) * 0.72), 20, Math.max(20, roadPath.totalLength - 40))
          : 0;
        const sample = sampleOpenPath(roadPath, startDist);
        if (!spawnMidRoute || isAreaClearOfPoints(sample.x, sample.y, MIN_SPAWN_SPACING, occupiedPts)) {
          reserveParkingSpot(state, pick.lot.network.lotId, pick.spot.id);
          car.phase = 'driving_to_target';
          car.targetKind = 'parking';
          car.active = true;
          car.inGarage = false;
          car.lightsOn = true;
          car.path = roadPath;
          car.pathDist = sample.clampedDist;
          car.entryPortalId = entryPortal.nodeId;
          car.exitPortalId = null;
          car.assignedParkingLotId = pick.lot.network.lotId;
          car.assignedParkingSpotId = pick.spot.id;
          car.speed = sample.baseSpeed * car.speedMultiplier;
          car.isBraking = false;
          car.blockedTimer = 0;
          car.deadlockReleaseTimer = 0;
          car.exitYieldTimer = 0;
          syncCarSpatialState(car, sample.x, sample.y, sample.angle);
          occupiedPts.push({ x: sample.x, y: sample.y });
          return true;
        }
      }
    }
  }

  // Transit across the city from entryPortal to a distant opposite border portal
  const exitPortal = pickExitPortal(state, entryPortal, entryPortal.nodeId);
  if (!exitPortal) return false;
  const laneIndex: 0 | 1 = nextRand(state) < 0.35 ? 1 : 0;
  const transitPath = buildPortalToPortalPath(state, entryPortal, exitPortal, laneIndex);
  if (!transitPath) return false;

  const startDist = spawnMidRoute
    ? clamp(transitPath.totalLength * (0.1 + nextRand(state) * 0.78), 20, Math.max(20, transitPath.totalLength - 40))
    : 0;
  const sample = sampleOpenPath(transitPath, startDist);
  if (spawnMidRoute && !isAreaClearOfPoints(sample.x, sample.y, MIN_SPAWN_SPACING, occupiedPts)) {
    return false;
  }

  car.phase = 'driving_to_target';
  car.targetKind = 'transit';
  car.active = true;
  car.inGarage = false;
  car.lightsOn = true;
  car.path = transitPath;
  car.pathDist = sample.clampedDist;
  car.entryPortalId = entryPortal.nodeId;
  car.exitPortalId = exitPortal.nodeId;
  car.speed = sample.baseSpeed * car.speedMultiplier;
  car.isBraking = false;
  car.blockedTimer = 0;
  car.deadlockReleaseTimer = 0;
  car.exitYieldTimer = 0;
  syncCarSpatialState(car, sample.x, sample.y, sample.angle);
  occupiedPts.push({ x: sample.x, y: sample.y });
  return true;
}

/**
 * Spawns an external supermarket supply van from a border portal heading to a free supermarket bay.
 */
function spawnSupplyVanTrip(
  state: NpcTrafficState,
  van: NpcCarEntity,
  gameMinutes: number,
  occupiedPts: Array<{ x: number; y: number }>,
  viewBounds: WorldViewBounds | null | undefined,
  busyBuildingIds: ReadonlySet<string> | null | undefined,
  spawnMidRoute = false
): boolean {
  if (state.supplyBays.length === 0 || state.portals.length === 0) return false;

  // Choose an unoccupied supermarket bay that no player courier is currently targeting
  const freeBays: SupermarketBayEntry[] = [];
  for (let i = 0; i < state.supplyBays.length; i++) {
    const bay = state.supplyBays[i];
    if (state.occupiedSupplyBuildingIds.has(bay.buildingId)) continue;
    if (busyBuildingIds?.has(bay.buildingId)) continue;
    freeBays.push(bay);
  }
  if (freeBays.length === 0) return false;

  const chosenBay = freeBays[Math.floor(nextRand(state) * freeBays.length)];
  const entryPortal = spawnMidRoute
    ? state.portals[Math.floor(nextRand(state) * state.portals.length)]
    : pickEntryPortal(state, viewBounds, occupiedPts);
  if (!entryPortal) return false;

  const roadPath = buildRoadToEdgePointPath(
    state.publicGraph,
    entryPortal.nodeId,
    chosenBay.roadEdge,
    chosenBay.roadPoint,
    'supply_van',
    0
  );
  if (!roadPath) return false;

  const startDist = spawnMidRoute
    ? clamp(roadPath.totalLength * (0.2 + nextRand(state) * 0.6), 20, Math.max(20, roadPath.totalLength - 40))
    : 0;
  const sample = sampleOpenPath(roadPath, startDist);
  if (spawnMidRoute && !isAreaClearOfPoints(sample.x, sample.y, MIN_SPAWN_SPACING, occupiedPts)) {
    return false;
  }

  state.occupiedSupplyBuildingIds.add(chosenBay.buildingId);
  van.phase = 'driving_to_target';
  van.targetKind = 'supply_bay';
  van.active = true;
  van.inGarage = false;
  van.lightsOn = true;
  van.path = roadPath;
  van.pathDist = sample.clampedDist;
  van.entryPortalId = entryPortal.nodeId;
  van.exitPortalId = null;
  van.assignedSupplyBuildingId = chosenBay.buildingId;
  van.speed = sample.baseSpeed * van.speedMultiplier;
  van.isBraking = false;
  van.blockedTimer = 0;
  van.deadlockReleaseTimer = 0;
  van.exitYieldTimer = 0;
  van.parkedUntilGameMinutes = gameMinutes;
  syncCarSpatialState(van, sample.x, sample.y, sample.angle);
  occupiedPts.push({ x: sample.x, y: sample.y });
  return true;
}

function populateInitialWorldVehicles(
  state: NpcTrafficState,
  gameMinutes: number,
  overviewMode: boolean,
  maxDrivingCars: number
): void {
  state.occupiedParkingSpotIds.clear();
  state.occupiedCountByLotId.clear();
  state.occupiedSupplyBuildingIds.clear();
  state.cars = [];

  if (state.portals.length === 0) return;

  let nextNumericId = 1;
  const occupiedRoadPts: Array<{ x: number; y: number }> = [];

  // 1. Pre-populate ~25–30% of public parking lots with naturally parked cars (lights off, leaving >= 3 free spots/lot)
  let totalParked = 0;
  for (let li = 0; li < state.parkingLots.length && totalParked < MAX_TOTAL_PARKED_CARS; li++) {
    const lot = state.parkingLots[li];
    const maxAllowed = Math.max(0, lot.network.spots.length - MIN_FREE_PARKING_SPOTS_FOR_PLAYER);
    if (maxAllowed <= 0) continue;

    let desiredInLot = Math.round(lot.network.spots.length * TARGET_PARKING_FILL_RATIO);
    if (desiredInLot === 0 && maxAllowed >= 2) desiredInLot = 1;
    desiredInLot = Math.min(desiredInLot, maxAllowed, MAX_TOTAL_PARKED_CARS - totalParked);
    if (desiredInLot <= 0) continue;

    const step = Math.max(1, Math.floor(lot.network.spots.length / desiredInLot));
    let placedInLot = 0;
    for (let s = 0; s < lot.network.spots.length && placedInLot < desiredInLot; s += step) {
      const spot = lot.network.spots[s];
      if (state.occupiedParkingSpotIds.has(spot.id)) continue;

      const idx = state.rotationCounter++;
      const car = createEmptyNpcEntity(
        nextNumericId++,
        'car',
        NPC_CAR_BODY_TYPES[idx % NPC_CAR_BODY_TYPES.length],
        NPC_CAR_COLORS[(idx * 3 + Math.floor(idx / 4)) % NPC_CAR_COLORS.length]
      );
      const parkedAngle = lot.spotAngles.get(spot.id) ?? 0;
      reserveParkingSpot(state, lot.network.lotId, spot.id);
      car.phase = 'parked';
      car.targetKind = 'parking';
      car.active = true;
      car.inGarage = false;
      car.lightsOn = false;
      car.assignedParkingLotId = lot.network.lotId;
      car.assignedParkingSpotId = spot.id;
      car.speed = 0;
      car.isBraking = false;
      // Stagger departures cleanly across 45..235 game minutes so lots refresh gradually
      car.parkedUntilGameMinutes = gameMinutes + 45 + Math.floor(nextRand(state) * 190);
      syncCarSpatialState(car, spot.parkPoint.x, spot.parkPoint.y, parkedAngle);
      state.cars.push(car);
      placedInLot++;
      totalParked++;
    }
  }

  // 2. General city-roaming / transit / parking-visitor passenger pool
  const roamingPoolCount = Math.max(DEFAULT_DESKTOP_DRIVING_CAR_COUNT + 4, state.maxPoolSize);
  const desiredDriving = computeDesiredNpcCarCount(gameMinutes, maxDrivingCars, overviewMode);
  let spawnedDriving = 0;

  for (let i = 0; i < roamingPoolCount; i++) {
    const idx = state.rotationCounter++;
    const car = createEmptyNpcEntity(
      nextNumericId++,
      'car',
      NPC_CAR_BODY_TYPES[idx % NPC_CAR_BODY_TYPES.length],
      NPC_CAR_COLORS[(idx * 3 + Math.floor(idx / 4)) % NPC_CAR_COLORS.length]
    );
    state.cars.push(car);

    if (spawnedDriving < desiredDriving) {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (
          spawnCityPassengerTrip(state, car, gameMinutes, occupiedRoadPts, null, {
            spawnMidRoute: true,
          })
        ) {
          spawnedDriving++;
          break;
        }
      }
    }
  }

  // 3. Resident garage cars (6–8 cars permanently bound to residential garages)
  const curDay = getGameDayIndex(gameMinutes);
  const curMod = getMinuteOfDay(gameMinutes);
  for (let i = 0; i < state.garages.length; i++) {
    const garage = state.garages[i];
    const idx = state.rotationCounter++;
    const car = createEmptyNpcEntity(
      nextNumericId++,
      'car',
      NPC_CAR_BODY_TYPES[(i + 1) % NPC_CAR_BODY_TYPES.length],
      NPC_CAR_COLORS[(idx * 5 + i) % NPC_CAR_COLORS.length]
    );
    car.assignedGarageId = garage.garageId;
    car.morningDepartMin = 6 * 60 + 45 + Math.floor((i * 115) / Math.max(1, state.garages.length - 1)); // 06:45..08:40
    car.eveningReturnMin = 16 * 60 + Math.floor((i * 255) / Math.max(1, state.garages.length - 1)); // 16:00..20:15

    if (overviewMode || curMod < car.morningDepartMin || curMod >= car.eveningReturnMin || curMod >= 21 * 60) {
      // Parked hidden inside garage
      car.phase = 'in_garage';
      car.active = false;
      car.inGarage = true;
      car.lightsOn = false;
      car.lastDepartedDay = curMod >= car.morningDepartMin ? curDay : curDay - 1;
      car.lastReturnedDay = curMod >= car.eveningReturnMin ? curDay : curDay - 1;
      syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
    } else {
      // Resident already commuted out of the city for the day; will return home at eveningReturnMin
      car.phase = 'inactive';
      car.active = false;
      car.inGarage = false;
      car.lightsOn = false;
      car.lastDepartedDay = curDay;
      car.lastReturnedDay = curDay - 1;
    }

    state.cars.push(car);
  }

  // 4. External supermarket supply vans (2–3 vans with distinct supply_green / supply_blue livery)
  const supplyCount = Math.min(SUPPLY_VAN_POOL_COUNT, Math.max(2, state.supplyBays.length));
  const isBusinessHours = overviewMode || (curMod >= 6 * 60 && curMod < 20 * 60 + 30);
  for (let i = 0; i < supplyCount; i++) {
    const livery: SupplyVanLivery = i % 2 === 0 ? 'supply_green' : 'supply_blue';
    const van = createEmptyNpcEntity(
      nextNumericId++,
      'supply_van',
      'kombi',
      livery === 'supply_green' ? '#16a34a' : '#1e40af',
      livery
    );
    van.speedMultiplier = 0.94 + i * 0.04;
    state.cars.push(van);

    // Put 1–2 supply vans out on the road or unloading at start during daytime so market logistics feel alive immediately
    if (isBusinessHours && i < 2) {
      if (i === 0 && state.supplyBays.length > 0) {
        const bay = state.supplyBays[0];
        state.occupiedSupplyBuildingIds.add(bay.buildingId);
        van.phase = 'unloading_bay';
        van.targetKind = 'supply_bay';
        van.active = true;
        van.inGarage = false;
        van.lightsOn = false;
        van.assignedSupplyBuildingId = bay.buildingId;
        van.speed = 0;
        van.parkedUntilGameMinutes = gameMinutes + 20 + Math.floor(nextRand(state) * 18);
        syncCarSpatialState(van, bay.stopPoint.x, bay.stopPoint.y, bay.parkedAngle);
      } else {
        spawnSupplyVanTrip(state, van, gameMinutes, occupiedRoadPts, null, null, true);
      }
    } else {
      van.parkedUntilGameMinutes = gameMinutes + 18 + i * 22;
    }
  }
}

export function createInitialNpcTrafficState(
  graph: RoadGraph,
  opts?: {
    overviewMode?: boolean;
    gameMinutes?: number;
    maxPoolSize?: number;
  }
): NpcTrafficState {
  const maxPoolSize = opts?.maxPoolSize ?? DEFAULT_DESKTOP_DRIVING_CAR_COUNT;
  const { publicGraph, residentGraph, nodeMap } = buildFilteredRoadGraphs(graph);
  const portals = discoverBorderPortals(publicGraph, nodeMap);
  const parkingLots = discoverPublicParkingLots(graph);
  const parkingLotById = new Map<string, PublicParkingLotEntry>(
    parkingLots.map((l) => [l.network.lotId, l])
  );
  const garages = discoverResidentGarages(residentGraph, portals);
  const garageById = new Map<string, ResidentGarageEntry>(
    garages.map((g) => [g.garageId, g])
  );
  const supplyBays = discoverSupermarketBays(publicGraph, portals);
  const supplyBayByBuildingId = new Map<string, SupermarketBayEntry>(
    supplyBays.map((b) => [b.buildingId, b])
  );

  const state: NpcTrafficState = {
    publicGraph,
    residentGraph,
    portals,
    parkingLots,
    parkingLotById,
    occupiedParkingSpotIds: new Set<string>(),
    occupiedCountByLotId: new Map<string, number>(),
    garages,
    garageById,
    supplyBays,
    supplyBayByBuildingId,
    occupiedSupplyBuildingIds: new Set<string>(),
    cars: [],
    graphRef: graph,
    maxPoolSize,
    overviewInitialized: Boolean(opts?.overviewMode),
    rngState: 0x51a7c3d1,
    rotationCounter: 0,
    spawnCooldownSec: 0,
  };

  const initialLimit = Math.min(maxPoolSize, detectDefaultMaxDrivingCars());
  populateInitialWorldVehicles(
    state,
    opts?.gameMinutes ?? 10 * 60 + 30,
    Boolean(opts?.overviewMode),
    initialLimit
  );

  return state;
}

export function rebuildNpcTrafficRoutes(
  state: NpcTrafficState,
  graph: RoadGraph,
  gameMinutes = 10 * 60 + 30,
  overviewMode = false
): void {
  if (state.graphRef === graph) return;
  const { publicGraph, residentGraph, nodeMap } = buildFilteredRoadGraphs(graph);
  state.graphRef = graph;
  state.publicGraph = publicGraph;
  state.residentGraph = residentGraph;
  state.portals = discoverBorderPortals(publicGraph, nodeMap);
  state.parkingLots = discoverPublicParkingLots(graph);
  state.parkingLotById = new Map(state.parkingLots.map((l) => [l.network.lotId, l]));
  state.garages = discoverResidentGarages(residentGraph, state.portals);
  state.garageById = new Map(state.garages.map((g) => [g.garageId, g]));
  state.supplyBays = discoverSupermarketBays(publicGraph, state.portals);
  state.supplyBayByBuildingId = new Map(state.supplyBays.map((b) => [b.buildingId, b]));

  const initialLimit = Math.min(state.maxPoolSize, detectDefaultMaxDrivingCars());
  populateInitialWorldVehicles(state, gameMinutes, overviewMode, initialLimit);
}

/**
 * Reusable scratch obstacle buffer cleared each tick to avoid per-frame allocations.
 */
const reusableAllObstacles: NpcTrafficObstacle[] = [];
const reusableOccupiedPts: Array<{ x: number; y: number }> = [];

/**
 * Checks whether an NPC vehicle approaching a roundabout entry must yield to any vehicle
 * circulating on the CCW roundabout ring from its left.
 */
function checkRoundaboutYield(
  car: NpcCarEntity,
  allObstacles: readonly NpcTrafficObstacle[],
  ignoreNpcYield: boolean
): {
  mustYield: boolean;
  blockedByHigherPriority: boolean;
  blockingNpcId: number | null;
} {
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  const rawU = fx * 0.5 + fy;
  const rawV = fx * 0.5 - fy;
  const isoLen = Math.hypot(rawU, rawV) || 1;
  const uFwd = rawU / isoLen;
  const vFwd = rawV / isoLen;

  for (let r = 0; r < ROUNDABOUTS.length; r++) {
    const rb = ROUNDABOUTS[r];
    const du = car.u - rb.u;
    const dv = car.v - rb.v;
    const distIso = Math.hypot(du, dv);
    if (distIso < ROUNDABOUT_YIELD_DIST_MIN || distIso > ROUNDABOUT_YIELD_DIST_MAX) {
      continue;
    }

    const inwardDot = (du * uFwd + dv * vFwd) / distIso;
    if (inwardDot > -0.55) continue;

    const carTheta = Math.atan2(dv, du);
    let blockedByHigherPriority = false;
    let blockedByAny = false;
    let blockingNpcId: number | null = null;

    for (let i = 0; i < allObstacles.length; i++) {
      const obs = allObstacles[i];
      if (obs.isOffLane || obs.id === car.id) continue;
      if (ignoreNpcYield && obs.priority === 'npc') continue;

      const worldDist = Math.hypot(obs.x - car.x, obs.y - car.y);
      if (worldDist > ROUNDABOUT_CONFLICT_RADIUS) continue;

      const oIso = canvasToIso(obs.x, obs.y);
      const oDu = oIso.u - rb.u;
      const oDv = oIso.v - rb.v;
      const oDist = Math.hypot(oDu, oDv);
      if (oDist < rb.innerCurbRadius - 6 || oDist > rb.outerAsphaltRadius + 8) continue;

      const obsTheta = Math.atan2(oDv, oDu);
      let dTheta = carTheta - obsTheta;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;

      if (dTheta >= -0.15 && dTheta <= 1.25) {
        blockedByAny = true;
        if (obs.priority !== 'npc') {
          blockedByHigherPriority = true;
          break;
        }
        const obsNum = obs.numericId ?? 999;
        if (blockingNpcId === null || obsNum < blockingNpcId) {
          blockingNpcId = obsNum;
        }
      }
    }

    if (blockedByAny) {
      return { mustYield: true, blockedByHigherPriority, blockingNpcId };
    }
  }

  return { mustYield: false, blockedByHigherPriority: false, blockingNpcId: null };
}

function transitionVehicleToCityExit(
  state: NpcTrafficState,
  car: NpcCarEntity,
  graph: RoadGraph,
  fromEdge: [string, string],
  fromRoadPoint: Point
): boolean {
  const exitPortal = pickExitPortal(state, fromRoadPoint, car.entryPortalId);
  if (!exitPortal) return false;
  const laneIndex: 0 | 1 =
    car.vehicleRole === 'car' && nextRand(state) < 0.25 ? 1 : 0;
  const exitPath = buildEdgePointToPortalPath(
    graph,
    { x: car.x, y: car.y },
    fromEdge,
    fromRoadPoint,
    exitPortal.nodeId,
    car.vehicleRole,
    laneIndex
  );
  if (!exitPath) return false;

  car.phase = 'exiting_city';
  car.path = exitPath;
  car.pathDist = 0;
  car.exitPortalId = exitPortal.nodeId;
  car.lightsOn = true;
  car.blockedTimer = 0;
  car.deadlockReleaseTimer = 0;
  car.exitYieldTimer = 0;
  return true;
}

function despawnVehicleSlot(
  state: NpcTrafficState,
  car: NpcCarEntity,
  gameMinutes: number
): void {
  releaseParkingSpot(state, car);
  releaseSupplyBay(state, car);
  car.phase = 'inactive';
  car.active = false;
  car.inGarage = false;
  car.lightsOn = false;
  car.path = null;
  car.pathDist = 0;
  car.speed = 0;
  car.isBraking = false;
  car.blockedTimer = 0;
  car.deadlockReleaseTimer = 0;
  car.exitYieldTimer = 0;
  car.entryPortalId = null;
  car.exitPortalId = null;
  if (car.vehicleRole === 'supply_van') {
    car.parkedUntilGameMinutes = gameMinutes + 18 + Math.floor(nextRand(state) * 26);
  }
}

function handleVehiclePathCompleted(
  state: NpcTrafficState,
  car: NpcCarEntity,
  gameMinutes: number,
  viewBounds: WorldViewBounds | null | undefined,
  busyBuildingIds: ReadonlySet<string> | null | undefined
): void {
  if (car.phase === 'driving_to_target') {
    if (car.targetKind === 'transit') {
      if (isPointOutsideView(car.x, car.y, viewBounds, 25) || !isPointInsideMap(car, 60)) {
        despawnVehicleSlot(state, car, gameMinutes);
      } else {
        // Keep moving smoothly off-edge; already extended past border
        despawnVehicleSlot(state, car, gameMinutes);
      }
      return;
    }

    if (car.targetKind === 'parking' && car.assignedParkingLotId && car.assignedParkingSpotId) {
      const lot = state.parkingLotById.get(car.assignedParkingLotId);
      const entryPlan = lot ? planParkingEntryRoute(lot.network, car.assignedParkingSpotId) : null;
      if (lot && entryPlan && entryPlan.canvasPoints.length >= 2) {
        const pts: Point[] = [{ x: car.x, y: car.y }, ...entryPlan.canvasPoints.slice(1)];
        const compiled = compileOpenPath(pts, 'parking_aisle');
        if (compiled) {
          car.phase = 'entering_parking';
          car.path = compiled;
          car.pathDist = 0;
          car.lightsOn = true;
          car.blockedTimer = 0;
          car.deadlockReleaseTimer = 0;
          return;
        }
      }
      // Fallback if entry plan failed: continue out of city and release stall
      const exitEdge = lot?.exitEdge;
      const exitPt = lot?.exitRoadPoint;
      releaseParkingSpot(state, car);
      if (exitEdge && exitPt && transitionVehicleToCityExit(state, car, state.publicGraph, exitEdge, exitPt)) {
        return;
      }
      despawnVehicleSlot(state, car, gameMinutes);
      return;
    }

    if (car.targetKind === 'garage' && car.assignedGarageId) {
      const garage = state.garageById.get(car.assignedGarageId);
      if (garage) {
        const compiled = compileOpenPath(
          [{ x: car.x, y: car.y }, garage.mouthPoint, garage.doorPoint],
          'driveway'
        );
        if (compiled) {
          car.phase = 'entering_garage';
          car.path = compiled;
          car.pathDist = 0;
          car.lightsOn = true;
          car.blockedTimer = 0;
          car.deadlockReleaseTimer = 0;
          return;
        }
      }
      // Safely tuck inside garage
      car.phase = 'in_garage';
      car.active = false;
      car.inGarage = true;
      car.lightsOn = false;
      car.path = null;
      car.speed = 0;
      return;
    }

    if (car.targetKind === 'supply_bay' && car.assignedSupplyBuildingId) {
      const bay = state.supplyBayByBuildingId.get(car.assignedSupplyBuildingId);
      // If a player courier claimed/targeted this supermarket while we were driving, yield the bay & leave!
      if (bay && !busyBuildingIds?.has(bay.buildingId)) {
        const compiled = compileOpenPath(
          [{ x: car.x, y: car.y }, bay.mouthPoint, bay.stopPoint],
          'driveway'
        );
        if (compiled) {
          car.phase = 'entering_bay';
          car.path = compiled;
          car.pathDist = 0;
          car.lightsOn = true;
          car.blockedTimer = 0;
          car.deadlockReleaseTimer = 0;
          return;
        }
      }
      const roadEdge = bay?.roadEdge;
      const roadPt = bay?.roadPoint;
      releaseSupplyBay(state, car);
      if (roadEdge && roadPt && transitionVehicleToCityExit(state, car, state.publicGraph, roadEdge, roadPt)) {
        return;
      }
      despawnVehicleSlot(state, car, gameMinutes);
      return;
    }

    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'entering_parking') {
    const lot = car.assignedParkingLotId ? state.parkingLotById.get(car.assignedParkingLotId) : undefined;
    const spot = lot?.network.spots.find((s) => s.id === car.assignedParkingSpotId);
    if (lot && spot) {
      const parkedAngle = lot.spotAngles.get(spot.id) ?? car.angle;
      syncCarSpatialState(car, spot.parkPoint.x, spot.parkPoint.y, parkedAngle);
      car.phase = 'parked';
      car.path = null;
      car.pathDist = 0;
      car.speed = 0;
      car.isBraking = false;
      car.lightsOn = false;
      car.blockedTimer = 0;
      car.deadlockReleaseTimer = 0;
      // Park for 2–4 game hours (120–240 game minutes)
      car.parkedUntilGameMinutes = gameMinutes + 120 + Math.floor(nextRand(state) * 121);
      return;
    }
    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'exiting_parking') {
    const lot = car.assignedParkingLotId ? state.parkingLotById.get(car.assignedParkingLotId) : undefined;
    releaseParkingSpot(state, car);
    if (lot && transitionVehicleToCityExit(state, car, state.publicGraph, lot.exitEdge, lot.exitRoadPoint)) {
      return;
    }
    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'entering_garage') {
    const garage = car.assignedGarageId ? state.garageById.get(car.assignedGarageId) : undefined;
    car.phase = 'in_garage';
    car.active = false;
    car.inGarage = true;
    car.lightsOn = false;
    car.path = null;
    car.pathDist = 0;
    car.speed = 0;
    car.isBraking = false;
    car.blockedTimer = 0;
    car.deadlockReleaseTimer = 0;
    if (garage) {
      syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
    }
    return;
  }

  if (car.phase === 'exiting_garage') {
    const garage = car.assignedGarageId ? state.garageById.get(car.assignedGarageId) : undefined;
    if (
      garage &&
      transitionVehicleToCityExit(state, car, state.residentGraph, garage.roadEdge, garage.roadPoint)
    ) {
      return;
    }
    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'entering_bay') {
    const bay = car.assignedSupplyBuildingId
      ? state.supplyBayByBuildingId.get(car.assignedSupplyBuildingId)
      : undefined;
    if (bay) {
      syncCarSpatialState(car, bay.stopPoint.x, bay.stopPoint.y, bay.parkedAngle);
      car.phase = 'unloading_bay';
      car.path = null;
      car.pathDist = 0;
      car.speed = 0;
      car.isBraking = false;
      car.lightsOn = false;
      car.blockedTimer = 0;
      car.deadlockReleaseTimer = 0;
      // Unload for 25–40 game minutes
      car.parkedUntilGameMinutes = gameMinutes + 25 + Math.floor(nextRand(state) * 16);
      return;
    }
    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'exiting_bay') {
    const bay = car.assignedSupplyBuildingId
      ? state.supplyBayByBuildingId.get(car.assignedSupplyBuildingId)
      : undefined;
    releaseSupplyBay(state, car);
    if (bay && transitionVehicleToCityExit(state, car, state.publicGraph, bay.roadEdge, bay.roadPoint)) {
      return;
    }
    despawnVehicleSlot(state, car, gameMinutes);
    return;
  }

  if (car.phase === 'exiting_city') {
    despawnVehicleSlot(state, car, gameMinutes);
  }
}

export function stepNpcTrafficState(
  state: NpcTrafficState,
  graph: RoadGraph,
  simDt: number,
  gameMinutes: number,
  externalVehicles: readonly NpcTrafficObstacle[],
  opts: {
    overviewMode: boolean;
    maxActiveCars?: number;
    viewBounds?: WorldViewBounds | null;
    /** Building IDs currently targeted by active player couriers (supply vans avoid & yield these market bays) */
    playerCourierBusyBuildingIds?: ReadonlySet<string> | null;
  }
): void {
  if (state.graphRef !== graph) {
    rebuildNpcTrafficRoutes(state, graph, gameMinutes, opts.overviewMode);
  }
  if (state.portals.length === 0 || state.cars.length === 0) return;

  if (opts.overviewMode && !state.overviewInitialized) {
    const cap = clamp(opts.maxActiveCars ?? detectDefaultMaxDrivingCars(), 1, 16);
    populateInitialWorldVehicles(state, gameMinutes, true, cap);
    state.overviewInitialized = true;
    return;
  }

  const maxDrivingCap = clamp(
    opts.maxActiveCars ?? detectDefaultMaxDrivingCars(),
    1,
    16
  );
  const desiredDrivingPassengerCars = computeDesiredNpcCarCount(
    gameMinutes,
    maxDrivingCap,
    opts.overviewMode
  );
  const maxActiveSupplyVans = maxDrivingCap <= 11 ? 2 : 3;

  // Build combined traffic obstacle snapshot in reusable scratch array (zero per-frame array allocs)
  const allObstacles = reusableAllObstacles;
  allObstacles.length = 0;
  for (let i = 0; i < externalVehicles.length; i++) {
    allObstacles.push(externalVehicles[i]);
  }

  let drivingPassengerCount = 0;
  let activeSupplyVanCount = 0;
  const occupiedPts = reusableOccupiedPts;
  occupiedPts.length = 0;

  for (let i = 0; i < externalVehicles.length; i++) {
    if (!externalVehicles[i].isOffLane) {
      occupiedPts.push({ x: externalVehicles[i].x, y: externalVehicles[i].y });
    }
  }

  for (let i = 0; i < state.cars.length; i++) {
    const c = state.cars[i];
    if (!c.active || c.inGarage) continue;
    const isOffLane = c.phase === 'parked' || c.phase === 'unloading_bay';
    if (!isOffLane) {
      occupiedPts.push({ x: c.x, y: c.y });
      allObstacles.push({
        id: c.id,
        numericId: c.numericId,
        x: c.x,
        y: c.y,
        angle: c.angle,
        priority: 'npc',
        isLarge: c.vehicleRole === 'supply_van',
        isOffLane: false,
      });
      if (c.vehicleRole === 'car') {
        drivingPassengerCount++;
      }
    }
    if (c.vehicleRole === 'supply_van') {
      activeSupplyVanCount++;
    }
  }

  const curDay = getGameDayIndex(gameMinutes);
  const curMod = getMinuteOfDay(gameMinutes);
  const busyBuildingIds = opts.playerCourierBusyBuildingIds;

  // 1. Wake parked cars whose 2–4 hour stay has ended (or resident garage / supply van schedules)
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];

    // 1a. Parked car in public parking lot -> begin exiting when stay finishes
    if (car.phase === 'parked') {
      if (
        !opts.overviewMode &&
        gameMinutes >= car.parkedUntilGameMinutes &&
        drivingPassengerCount < desiredDrivingPassengerCars + 2
      ) {
        const lot = car.assignedParkingLotId
          ? state.parkingLotById.get(car.assignedParkingLotId)
          : undefined;
        const exitPlan =
          lot && car.assignedParkingSpotId
            ? planParkingExitRoute(lot.network, car.assignedParkingSpotId)
            : null;
        if (lot && exitPlan && exitPlan.canvasPoints.length >= 2) {
          const compiled = compileOpenPath(exitPlan.canvasPoints, 'parking_aisle');
          if (compiled) {
            car.phase = 'exiting_parking';
            car.path = compiled;
            car.pathDist = 0;
            car.lightsOn = true;
            car.exitYieldTimer = 0;
            car.blockedTimer = 0;
            car.deadlockReleaseTimer = 0;
            drivingPassengerCount++;
          }
        } else {
          // Graceful cleanup if parking spot disappeared after graph edit
          despawnVehicleSlot(state, car, gameMinutes);
        }
      }
      continue;
    }

    // 1b. Supply van unloading in supermarket bay -> yield immediately if a player courier needs this market,
    //     or leave normally once 25–40 game minutes finish
    if (car.phase === 'unloading_bay') {
      let playerNeedsBay =
        Boolean(car.assignedSupplyBuildingId && busyBuildingIds?.has(car.assignedSupplyBuildingId));
      if (!playerNeedsBay) {
        for (let e = 0; e < externalVehicles.length; e++) {
          const ext = externalVehicles[e];
          if (ext.priority !== 'courier') continue;
          const dx = ext.x - car.x;
          const dy = ext.y - car.y;
          if (dx * dx + dy * dy < 88 * 88) {
            playerNeedsBay = true;
            break;
          }
        }
      }

      if (!opts.overviewMode && (playerNeedsBay || gameMinutes >= car.parkedUntilGameMinutes)) {
        const bay = car.assignedSupplyBuildingId
          ? state.supplyBayByBuildingId.get(car.assignedSupplyBuildingId)
          : undefined;
        if (bay) {
          const compiled = compileOpenPath(
            [bay.stopPoint, bay.mouthPoint, bay.roadPoint],
            'driveway'
          );
          if (compiled) {
            car.phase = 'exiting_bay';
            car.path = compiled;
            car.pathDist = 0;
            car.lightsOn = true;
            car.exitYieldTimer = 0;
            car.blockedTimer = 0;
            car.deadlockReleaseTimer = 0;
          }
        } else {
          despawnVehicleSlot(state, car, gameMinutes);
        }
      }
      continue;
    }

    // 1c. Resident garage cars: morning departure (06:45–08:45) & evening return (16:00–20:30)
    if (car.assignedGarageId !== null) {
      const garage = state.garageById.get(car.assignedGarageId);
      if (!garage) continue;

      if (car.phase === 'in_garage') {
        if (
          !opts.overviewMode &&
          curDay > car.lastDepartedDay &&
          curMod >= car.morningDepartMin &&
          curMod < car.morningDepartMin + 45
        ) {
          // Wait until street directly in front of the driveway is clear before emerging
          if (isAreaClearOfVehicles(garage.roadPoint.x, garage.roadPoint.y, EXIT_MOUTH_CLEARANCE_RADIUS, allObstacles)) {
            const compiled = compileOpenPath(
              [garage.doorPoint, garage.mouthPoint, garage.roadPoint],
              'driveway'
            );
            if (compiled) {
              car.phase = 'exiting_garage';
              car.targetKind = 'transit';
              car.active = true;
              car.inGarage = false;
              car.lightsOn = true;
              car.path = compiled;
              car.pathDist = 0;
              car.speed = 0;
              car.lastDepartedDay = curDay;
              car.exitYieldTimer = 0;
              car.blockedTimer = 0;
              car.deadlockReleaseTimer = 0;
              syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
              occupiedPts.push({ x: garage.doorPoint.x, y: garage.doorPoint.y });
              drivingPassengerCount++;
            }
          }
        }
        continue;
      }

      if (car.phase === 'inactive') {
        if (!opts.overviewMode) {
          if (curMod >= 21 * 60 || curMod < 6 * 60 + 45) {
            // Night hours: ensure resident car rests cleanly inside garage
            car.phase = 'in_garage';
            car.active = false;
            car.inGarage = true;
            car.lightsOn = false;
            syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
          } else if (
            curDay > car.lastReturnedDay &&
            curMod >= car.eveningReturnMin &&
            curMod < 21 * 60
          ) {
            const entryPortal = pickEntryPortal(state, opts.viewBounds, occupiedPts);
            if (entryPortal) {
              const homePath = buildRoadToEdgePointPath(
                state.residentGraph,
                entryPortal.nodeId,
                garage.roadEdge,
                garage.roadPoint,
                'car',
                0
              );
              if (homePath) {
                const startSample = sampleOpenPath(homePath, 0);
                car.phase = 'driving_to_target';
                car.targetKind = 'garage';
                car.active = true;
                car.inGarage = false;
                car.lightsOn = true;
                car.path = homePath;
                car.pathDist = 0;
                car.entryPortalId = entryPortal.nodeId;
                car.exitPortalId = null;
                car.speed = startSample.baseSpeed * car.speedMultiplier;
                car.lastReturnedDay = curDay;
                car.blockedTimer = 0;
                car.deadlockReleaseTimer = 0;
                syncCarSpatialState(car, startSample.x, startSample.y, startSample.angle);
                occupiedPts.push({ x: startSample.x, y: startSample.y });
                drivingPassengerCount++;
              }
            }
          }
        }
        continue;
      }
    }
  }

  // 2. Spawn new border-entering passenger cars & supermarket supply vans (staggered smoothly)
  if (simDt > 0) {
    state.spawnCooldownSec = Math.max(0, state.spawnCooldownSec - simDt);
  }
  if (state.spawnCooldownSec <= 0) {
    // 2a. Spawn city-entering passenger car if actively driving count is below desired level
    if (drivingPassengerCount < desiredDrivingPassengerCars) {
      for (let i = 0; i < state.cars.length; i++) {
        const car = state.cars[i];
        if (
          car.vehicleRole !== 'car' ||
          car.assignedGarageId !== null ||
          car.phase !== 'inactive'
        ) {
          continue;
        }
        if (spawnCityPassengerTrip(state, car, gameMinutes, occupiedPts, opts.viewBounds)) {
          drivingPassengerCount++;
          state.spawnCooldownSec = 0.55;
          break;
        }
      }
    }

    // 2b. Spawn external supermarket supply van during daytime business hours (06:00–20:30)
    const supplyHours = opts.overviewMode || (curMod >= 6 * 60 && curMod < 20 * 60 + 30);
    if (supplyHours && activeSupplyVanCount < maxActiveSupplyVans) {
      for (let i = 0; i < state.cars.length; i++) {
        const van = state.cars[i];
        if (van.vehicleRole !== 'supply_van' || van.phase !== 'inactive') continue;
        if (gameMinutes < van.parkedUntilGameMinutes) continue;
        if (
          spawnSupplyVanTrip(
            state,
            van,
            gameMinutes,
            occupiedPts,
            opts.viewBounds,
            busyBuildingIds,
            false
          )
        ) {
          activeSupplyVanCount++;
          state.spawnCooldownSec = Math.max(state.spawnCooldownSec, 0.7);
          break;
        }
      }
    }
  }

  if (simDt <= 0) return;

  // 3. Step every actively moving NPC vehicle (parked / unloading / in_garage / inactive are 0-CPU skipped)
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (
      !car.active ||
      car.inGarage ||
      car.phase === 'parked' ||
      car.phase === 'unloading_bay' ||
      car.phase === 'inactive' ||
      !car.path
    ) {
      continue;
    }

    const path = car.path;
    const isOffRoadManeuver =
      car.phase === 'entering_parking' ||
      car.phase === 'exiting_parking' ||
      car.phase === 'entering_garage' ||
      car.phase === 'exiting_garage' ||
      car.phase === 'entering_bay' ||
      car.phase === 'exiting_bay';
    const isExitingToStreet =
      car.phase === 'exiting_parking' ||
      car.phase === 'exiting_garage' ||
      car.phase === 'exiting_bay';

    if (car.deadlockReleaseTimer > 0) {
      car.deadlockReleaseTimer = Math.max(0, car.deadlockReleaseTimer - simDt);
    }

    const currentSample = sampleOpenPath(path, car.pathDist);
    const cornerFactor = computePathCornerSpeedFactor(path, car.pathDist, isOffRoadManeuver);
    const cruiseSpeed = currentSample.baseSpeed * car.speedMultiplier * cornerFactor;

    let followSpeedFactor = 1;
    let blockedBySameLaneFollow = false;
    let blockedByCrossingOrRoundabout = false;
    let crossingBlockedByHigherPriority = false;
    let crossingBlockedByNpcId: number | null = null;

    // 3a. Street-entry yield right before emerging from a parking lot, garage driveway, or market bay
    if (isExitingToStreet) {
      const distRemaining = path.totalLength - car.pathDist;
      if (distRemaining <= 28 && distRemaining > 4) {
        const exitRoadPt = path.points[path.points.length - 1];
        const streetClear = isAreaClearOfVehicles(
          exitRoadPt.x,
          exitRoadPt.y,
          EXIT_MOUTH_CLEARANCE_RADIUS,
          allObstacles,
          car.id
        );
        if (!streetClear && car.exitYieldTimer < EXIT_MOUTH_YIELD_MAX_SEC) {
          car.exitYieldTimer += simDt;
          blockedByCrossingOrRoundabout = true;
          crossingBlockedByHigherPriority = true;
        }
      }
    }

    const fwdX = Math.cos(car.angle);
    const fwdY = Math.sin(car.angle);

    // 3b. Roundabout entry yield check (only while driving on city streets)
    if (!isOffRoadManeuver && !blockedByCrossingOrRoundabout) {
      const rbCheck = checkRoundaboutYield(
        car,
        allObstacles,
        car.deadlockReleaseTimer > 0
      );
      if (rbCheck.mustYield) {
        blockedByCrossingOrRoundabout = true;
        if (rbCheck.blockedByHigherPriority) {
          crossingBlockedByHigherPriority = true;
        } else {
          crossingBlockedByNpcId = rbCheck.blockingNpcId;
        }
      }
    }

    // 3c. Forward following distance (Case A — always enforced) & intersection crossing yield (Case B)
    for (let j = 0; j < allObstacles.length; j++) {
      const obs = allObstacles[j];
      if (obs.isOffLane || obs.id === car.id) continue;

      const dx = obs.x - car.x;
      const dy = obs.y - car.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 0.5 || dist > 56) continue;

      const fwdDot = (dx * fwdX + dy * fwdY) / dist;
      const lateral = Math.abs(-dx * fwdY + dy * fwdX);

      // Give way politely to a city bus that is already pulling out of a recessed bay
      if (
        !isOffRoadManeuver &&
        obs.priority === 'bus' &&
        obs.isMergingOut &&
        dist < 42 &&
        fwdDot > 0.55 &&
        lateral < 16
      ) {
        blockedByCrossingOrRoundabout = true;
        crossingBlockedByHigherPriority = true;
      }

      const isEitherLarge = Boolean(obs.isLarge || car.vehicleRole === 'supply_van');
      const triggerDist = isOffRoadManeuver
        ? 26
        : isEitherLarge
          ? FOLLOW_DIST_LARGE
          : FOLLOW_DIST_CAR;
      if (dist >= triggerDist) continue;
      if (fwdDot <= 0.78) continue;

      const maxLateral = isOffRoadManeuver
        ? 8.0
        : isEitherLarge
          ? FOLLOW_LATERAL_LARGE
          : FOLLOW_LATERAL_CAR;
      if (lateral > maxLateral) continue;

      const headingDot = fwdX * Math.cos(obs.angle) + fwdY * Math.sin(obs.angle);

      // Case A: Same direction following in lane (never overridden by deadlockReleaseTimer)
      if (headingDot > 0.45) {
        const stopDist = isOffRoadManeuver
          ? 16
          : isEitherLarge
            ? FOLLOW_STOP_LARGE
            : FOLLOW_STOP_CAR;
        const f = clamp((dist - stopDist) / Math.max(1, triggerDist - stopDist), 0, 1);
        if (f < followSpeedFactor) {
          followSpeedFactor = f;
        }
        if (f < 0.08) {
          blockedBySameLaneFollow = true;
        }
        continue;
      }

      // Case B: Crossing vehicle directly ahead inside an intersection
      if (!isOffRoadManeuver && headingDot > -0.65 && dist < (isEitherLarge ? 32 : 26)) {
        if (obs.priority !== 'npc') {
          blockedByCrossingOrRoundabout = true;
          crossingBlockedByHigherPriority = true;
        } else if (car.deadlockReleaseTimer <= 0) {
          blockedByCrossingOrRoundabout = true;
          const otherNum = obs.numericId ?? 999;
          if (crossingBlockedByNpcId === null || otherNum < crossingBlockedByNpcId) {
            crossingBlockedByNpcId = otherNum;
          }
        }
      }
    }

    // 3d. Combine speed constraints & apply anti-deadlock strictly to crossing/roundabout mutual yields
    let speedFactor = blockedByCrossingOrRoundabout ? 0 : followSpeedFactor;
    if (
      blockedByCrossingOrRoundabout &&
      !blockedBySameLaneFollow &&
      !crossingBlockedByHigherPriority &&
      crossingBlockedByNpcId !== null
    ) {
      car.blockedTimer += simDt;
      if (car.blockedTimer >= DEADLOCK_TIMEOUT_SEC) {
        if (car.numericId < crossingBlockedByNpcId || car.blockedTimer >= DEADLOCK_TIMEOUT_SEC + 1.4) {
          car.deadlockReleaseTimer = DEADLOCK_RELEASE_SEC;
          car.blockedTimer = 0;
          speedFactor = Math.min(followSpeedFactor, 0.75);
        }
      }
    } else if (car.speed > 10 || !blockedByCrossingOrRoundabout) {
      car.blockedTimer = Math.max(0, car.blockedTimer - simDt * 2.2);
    }

    // Gentle slowdown as vehicle pulls into a parking stall, garage door, or market bay
    if (
      (car.phase === 'entering_parking' ||
        car.phase === 'entering_garage' ||
        car.phase === 'entering_bay') &&
      path.totalLength - car.pathDist < 18
    ) {
      const approachFrac = clamp((path.totalLength - car.pathDist) / 18, 0.32, 1);
      speedFactor = Math.min(speedFactor, approachFrac);
    }

    const targetSpeed = cruiseSpeed * speedFactor;
    const accelRate = targetSpeed < car.speed ? 210 : 95;
    const maxDelta = accelRate * simDt;
    if (targetSpeed > car.speed) {
      car.speed = Math.min(targetSpeed, car.speed + maxDelta);
    } else {
      car.speed = Math.max(targetSpeed, car.speed - maxDelta);
    }

    car.isBraking = targetSpeed < car.speed - 4 || car.speed < 4;

    const moveDist = car.speed * simDt;
    car.pathDist += moveDist;

    if (car.pathDist >= path.totalLength) {
      const endSample = sampleOpenPath(path, path.totalLength);
      syncCarSpatialState(car, endSample.x, endSample.y, endSample.angle);
      handleVehiclePathCompleted(state, car, gameMinutes, opts.viewBounds, busyBuildingIds);
      continue;
    }

    const nextSample = sampleOpenPath(path, car.pathDist);
    const lookAheadAngle = computePathLookAheadAngle(
      path,
      car.pathDist,
      nextSample.angle,
      isOffRoadManeuver
    );
    const smoothAngle = lerpAngle(
      car.angle,
      lookAheadAngle,
      Math.min(1, simDt * (isOffRoadManeuver ? 16 : 14))
    );
    syncCarSpatialState(car, nextSample.x, nextSample.y, smoothAngle);
  }
}
