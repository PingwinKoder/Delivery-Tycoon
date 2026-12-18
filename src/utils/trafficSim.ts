import type { Building } from '../types/building';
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
  U_STREETS,
  V_STREETS,
  canvasToIso,
  isPointInsideMap,
  isoToCanvas,
  streetCoversValue,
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
  /** Optional current speed in px/s (used to distinguish moving cross-traffic from queued vehicles) */
  speed?: number;
}

export interface AnimatedGarageDoorState {
  garageId: string;
  building: Building;
  /** Door open progress in [0..1]: 0 = closed, 1 = fully lifted */
  progress: number;
  /** Desired target state (0 = closing/closed, 1 = opening/open) */
  target: 0 | 1;
  /** True when the garage door sits on a viewer-facing wall (`vMin` or `uMax`) */
  hasVisibleDoor: boolean;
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

interface IntersectionNodeInfo {
  id: string;
  x: number;
  y: number;
  u: number;
  v: number;
  /** Priority rank of street running along ±u (3 = avenue, 2 = local, 1 = access) */
  alongUClassRank: number;
  /** Priority rank of street running along ±v (3 = avenue, 2 = local, 1 = access) */
  alongVClassRank: number;
  /** Half-width in iso u units of the street running along ±v */
  halfBoxU: number;
  /** Half-width in iso v units of the street running along ±u */
  halfBoxV: number;
  isMixedPriority: boolean;
  /** Single-winner anti-deadlock state (updated in-place, zero per-frame allocations) */
  releaseCarId: number;
  releaseTimer: number;
  bestWaitCarId: number;
  bestWaitScore: number;
  boxOccupied: boolean;
}

interface PublicParkingLotEntry {
  network: ParkingNavNetwork;
  /** True for apartment-block courtyard lots (`kind === 'courtyard'`), false for commercial market lots */
  isResidential: boolean;
  entryEdge: [string, string];
  entryRoadPoint: Point;
  exitEdge: [string, string];
  exitRoadPoint: Point;
  spotAngles: Map<string, number>;
}

interface ResidentGarageEntry {
  garageId: string;
  building: Building;
  drivewayId: string;
  hasVisibleDoor: boolean;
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
  /** Optional midday short return/departure minutes (-1 when resident stays out all day) */
  middayReturnMin: number;
  middayDepartMin: number;
  eveningReturnMin: number;
  lastDepartedDay: number;
  lastMiddayReturnedDay: number;
  lastMiddayDepartedDay: number;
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
  intersections: IntersectionNodeInfo[];
  parkingLots: PublicParkingLotEntry[];
  parkingLotById: Map<string, PublicParkingLotEntry>;
  occupiedParkingSpotIds: Set<string>;
  occupiedCountByLotId: Map<string, number>;
  garages: ResidentGarageEntry[];
  garageById: Map<string, ResidentGarageEntry>;
  /** Pre-allocated door animation records for every resident garage (0 per-frame allocs) */
  garageDoorEntries: AnimatedGarageDoorState[];
  garageDoorById: Map<string, AnimatedGarageDoorState>;
  /** Reusable list of ONLY currently animating/open visible garage doors (`progress > 0.001`) */
  activeGarageDoors: AnimatedGarageDoorState[];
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
const RESIDENT_GARAGE_CAR_COUNT = 13; // 12–14 spread across house neighborhoods (0 CPU while in_garage)
const SUPPLY_VAN_POOL_COUNT = 3; // 2–3 external supermarket supply vans
const MIN_FREE_PARKING_SPOTS_FOR_PLAYER = 3;
const MAX_TOTAL_PARKED_CARS = 68;
const DAY_RESIDENTIAL_PARKING_FILL = 0.26;
const DAY_COMMERCIAL_PARKING_FILL = 0.32;
const NIGHT_RESIDENTIAL_PARKING_FILL = 0.65; // ~55–70% overnight occupancy under apartment blocks
const GARAGE_DOOR_ANIM_SPEED = 1.15; // ~0.87s smooth open/close transition

const CAR_HALF_LENGTH = 8.2;
const CAR_HALF_WIDTH = 4.1;
const SUPPLY_VAN_HALF_LENGTH = 9.1;
const SUPPLY_VAN_HALF_WIDTH = 4.4;
const MIN_SPAWN_SPACING = 62;

const AVENUE_BASE_SPEED = 142; // ~131..153 px/s with per-car multiplier
const LOCAL_BASE_SPEED = 108; // ~99..117 px/s with per-car multiplier
const ROUNDABOUT_BASE_SPEED = 92; // smooth roundabout ring cruising speed
const SUPPLY_VAN_AVENUE_SPEED = 126;
const SUPPLY_VAN_LOCAL_SPEED = 96;
const SUPPLY_VAN_ROUNDABOUT_SPEED = 84;
const PARKING_AISLE_SPEED = 46;
const DRIVEWAY_MANEUVER_SPEED = 36;

const FOLLOW_DIST_CAR = 44;
const FOLLOW_DIST_LARGE = 50;
const FOLLOW_STOP_CAR = 23;
const FOLLOW_STOP_LARGE = 27;
const FOLLOW_LATERAL_CAR = 9.5;
const FOLLOW_LATERAL_LARGE = 11.5;

const EXIT_MOUTH_CLEARANCE_RADIUS = 38;
const EXIT_MOUTH_YIELD_MAX_SEC = 4.8;
const ROUNDABOUT_YIELD_DIST_MIN = 86;
const ROUNDABOUT_YIELD_DIST_MAX = 108;
const ROUNDABOUT_CONFLICT_RADIUS = 68;
const DEADLOCK_TIMEOUT_SEC = 1.8;
const DEADLOCK_RELEASE_SEC = 2.2;

const PORTAL_LEAD_EXTENSION_PX = 108;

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
 * Precomputes all non-roundabout 3-way & 4-way street intersections once on graph init/rebuild,
 * classifying incident U-axis and V-axis road ranks (avenue = 3, local = 2, access = 1) so
 * right-of-way checks run with zero per-frame allocations.
 */
function discoverIntersections(
  residentGraph: RoadGraph,
  nodeMap: Map<string, RoadNode>
): IntersectionNodeInfo[] {
  const neighborsById = new Map<string, RoadNode[]>();
  const linkNeighbor = (aId: string, b: RoadNode) => {
    let list = neighborsById.get(aId);
    if (!list) {
      list = [];
      neighborsById.set(aId, list);
    }
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === b.id) return;
    }
    list.push(b);
  };

  for (let i = 0; i < residentGraph.edges.length; i++) {
    const [aId, bId] = residentGraph.edges[i];
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b) continue;
    linkNeighbor(aId, b);
    linkNeighbor(bId, a);
  }

  const intersections: IntersectionNodeInfo[] = [];
  for (let i = 0; i < residentGraph.nodes.length; i++) {
    const n = residentGraph.nodes[i];
    if (n.kind === 'endpoint' || n.id.startsWith('ep_') || n.id === 'base' || n.kind === 'base') {
      continue;
    }
    const nbs = neighborsById.get(n.id);
    if (!nbs || nbs.length < 3) continue;

    const iso = canvasToIso(n.x, n.y);

    // Exclude roundabout ring nodes and immediate roundabout approaches (handled by checkRoundaboutYield)
    let nearRoundabout = false;
    for (let r = 0; r < ROUNDABOUTS.length; r++) {
      const rb = ROUNDABOUTS[r];
      if (Math.hypot(iso.u - rb.u, iso.v - rb.v) <= rb.outerSidewalkRadius + 24) {
        nearRoundabout = true;
        break;
      }
    }
    if (nearRoundabout) continue;

    let alongUClassRank = 0;
    let alongVClassRank = 0;
    for (let k = 0; k < nbs.length; k++) {
      const nb = nbs[k];
      const nbIso = canvasToIso(nb.x, nb.y);
      const du = Math.abs(nbIso.u - iso.u);
      const dv = Math.abs(nbIso.v - iso.v);
      const spec = classifyRoadSegment(n, nb);
      const rank = spec.roadClass === 'avenue' ? 3 : spec.roadClass === 'access' ? 1 : 2;
      if (du >= dv) {
        if (rank > alongUClassRank) alongUClassRank = rank;
      } else {
        if (rank > alongVClassRank) alongVClassRank = rank;
      }
    }

    if (alongUClassRank === 0 && alongVClassRank === 0) continue;
    const safeU = alongUClassRank || 2;
    const safeV = alongVClassRank || 2;
    const halfBoxU = safeV >= 3 ? 26 : safeV === 2 ? 16 : 11;
    const halfBoxV = safeU >= 3 ? 26 : safeU === 2 ? 16 : 11;

    intersections.push({
      id: n.id,
      x: n.x,
      y: n.y,
      u: iso.u,
      v: iso.v,
      alongUClassRank: safeU,
      alongVClassRank: safeV,
      halfBoxU,
      halfBoxV,
      isMixedPriority: safeU !== safeV,
      releaseCarId: -1,
      releaseTimer: 0,
      bestWaitCarId: -1,
      bestWaitScore: -Infinity,
      boxOccupied: false,
    });
  }

  return intersections;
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
      isResidential: net.kind === 'courtyard',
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
 * and selects 13 spatially well-spread garages (preferring viewer-facing doors `vMin`/`uMax`)
 * with valid road access for resident commuter cars.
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

  const visibleCandidates: ResidentGarageEntry[] = [];
  const hiddenCandidates: ResidentGarageEntry[] = [];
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
    const hasVisibleDoor = side === 'vMin' || side === 'uMax';

    const entry: ResidentGarageEntry = {
      garageId: b.id,
      building: b,
      drivewayId: dw.id,
      hasVisibleDoor,
      doorPoint,
      mouthPoint,
      roadPoint: roadSnap.point,
      roadEdge: roadSnap.edge,
      exitAngle,
      entryAngle,
    };

    if (hasVisibleDoor) {
      visibleCandidates.push(entry);
    } else {
      hiddenCandidates.push(entry);
    }
  }

  // Prioritize garages whose animated doors face the player camera (`vMin` or `uMax`)
  const primaryPool =
    visibleCandidates.length >= RESIDENT_GARAGE_CAR_COUNT
      ? visibleCandidates
      : [...visibleCandidates, ...hiddenCandidates];

  if (primaryPool.length <= RESIDENT_GARAGE_CAR_COUNT) {
    return primaryPool;
  }

  // Greedy farthest-point spread so all 13 resident garages evenly cover every house neighborhood
  const selected: ResidentGarageEntry[] = [primaryPool[0]];
  const used = new Set<number>([0]);
  while (selected.length < RESIDENT_GARAGE_CAR_COUNT) {
    let bestIdx = -1;
    let bestMinDist = -1;
    for (let i = 0; i < primaryPool.length; i++) {
      if (used.has(i)) continue;
      const cand = primaryPool[i];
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
    selected.push(primaryPool[bestIdx]);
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

/**
 * Classifies a lane-offset road segment accurately (handling 2-lane avenue right-lane offsets of ±19.2u).
 */
function classifyOffsetRoadClass(a: Point, b: Point): 'roundabout' | 'avenue' | 'local' {
  const aIso = canvasToIso(a.x, a.y);
  const bIso = canvasToIso(b.x, b.y);
  const midU = (aIso.u + bIso.u) * 0.5;
  const midV = (aIso.v + bIso.v) * 0.5;

  for (let r = 0; r < ROUNDABOUTS.length; r++) {
    const rb = ROUNDABOUTS[r];
    const dist = Math.hypot(midU - rb.u, midV - rb.v);
    if (dist >= rb.innerCurbRadius - 6 && dist <= rb.outerAsphaltRadius + 6) {
      return 'roundabout';
    }
  }

  const du = Math.abs(bIso.u - aIso.u);
  const dv = Math.abs(bIso.v - aIso.v);
  if (dv >= du) {
    for (let i = 0; i < U_STREETS.length; i++) {
      const us = U_STREETS[i];
      if (
        us.kind === 'avenue' &&
        Math.abs(midU - us.coord) <= us.asphaltWidth * 0.5 + 3 &&
        streetCoversValue(us, midV)
      ) {
        return 'avenue';
      }
    }
  } else {
    for (let i = 0; i < V_STREETS.length; i++) {
      const vs = V_STREETS[i];
      if (
        vs.kind === 'avenue' &&
        Math.abs(midV - vs.coord) <= vs.asphaltWidth * 0.5 + 3 &&
        streetCoversValue(vs, midU)
      ) {
        return 'avenue';
      }
    }
  }

  return 'local';
}

/**
 * Rounds sharp interior corners on parking-aisle & driveway polylines with small 3-point
 * quadratic Bezier fillets so vehicles curve smoothly into stalls, aisles, and garage driveways.
 */
function smoothManeuverCorners(pts: readonly Point[]): Point[] {
  if (pts.length < 3) {
    return pts.map((p) => ({ x: p.x, y: p.y }));
  }
  const out: Point[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 3 || len2 < 3) {
      out.push({ x: curr.x, y: curr.y });
      continue;
    }
    const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2);
    if (dot > 0.8) {
      out.push({ x: curr.x, y: curr.y });
      continue;
    }
    const fillet = Math.min(7.5, len1 * 0.36, len2 * 0.36);
    const p0x = curr.x - (dx1 / len1) * fillet;
    const p0y = curr.y - (dy1 / len1) * fillet;
    const p2x = curr.x + (dx2 / len2) * fillet;
    const p2y = curr.y + (dy2 / len2) * fillet;
    for (let s = 0; s <= 3; s++) {
      const t = s / 3;
      const mt = 1 - t;
      out.push({
        x: mt * mt * p0x + 2 * mt * t * curr.x + t * t * p2x,
        y: mt * mt * p0y + 2 * mt * t * curr.y + t * t * p2y,
      });
    }
  }
  out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
  return out;
}

function compileOpenPath(
  rawPoints: readonly Point[],
  mode: 'road_car' | 'road_van' | 'parking_aisle' | 'driveway'
): NpcCompiledPath | null {
  if (rawPoints.length < 2) return null;
  const deduped: Point[] = [{ x: rawPoints[0].x, y: rawPoints[0].y }];
  for (let i = 1; i < rawPoints.length; i++) {
    if (distPt(deduped[deduped.length - 1], rawPoints[i]) >= 0.75) {
      deduped.push({ x: rawPoints[i].x, y: rawPoints[i].y });
    }
  }
  if (deduped.length < 2) return null;

  const rawClean =
    mode === 'parking_aisle' || mode === 'driveway'
      ? smoothManeuverCorners(deduped)
      : deduped;
  const clean: Point[] = [rawClean[0]];
  for (let i = 1; i < rawClean.length; i++) {
    if (distPt(clean[clean.length - 1], rawClean[i]) >= 0.25) {
      clean.push(rawClean[i]);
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
      const roadClass = classifyOffsetRoadClass(a, b);
      if (mode === 'road_van') {
        baseSpeed =
          roadClass === 'roundabout'
            ? SUPPLY_VAN_ROUNDABOUT_SPEED
            : roadClass === 'avenue'
              ? SUPPLY_VAN_AVENUE_SPEED
              : SUPPLY_VAN_LOCAL_SPEED;
      } else {
        baseSpeed =
          roadClass === 'roundabout'
            ? ROUNDABOUT_BASE_SPEED
            : roadClass === 'avenue'
              ? AVENUE_BASE_SPEED
              : LOCAL_BASE_SPEED;
      }
    }
    segLengths.push(len);
    segAngles.push(angle);
    segBaseSpeeds.push(baseSpeed);
    totalLength += len;
  }

  if (totalLength < 2 || segLengths.length === 0) return null;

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
 * appear from and vanish cleanly beyond the visible city boundary without stalling or popping.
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
    if (len > 1 && !isPointInsideMap(p0, 150)) {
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
    if (len > 1 && !isPointInsideMap(pn, 150)) {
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

interface ParkingDemandProfile {
  residentialFill: number;
  commercialFill: number;
  parkingProbability: number;
  isEveningOrNight: boolean;
}

/**
 * Computes time-of-day target parking occupancy for apartment-block courtyard lots vs commercial market lots:
 * - Daytime (06:00–18:45): ~26% under blocks, ~32% at commercial markets
 * - Evening & night (18:45–06:00): ramps up to ~65% under apartment blocks (overnight residents),
 *   while commercial market lots wind down toward empty at night.
 */
function getParkingDemandProfile(
  gameMinutes: number,
  overviewMode: boolean
): ParkingDemandProfile {
  if (overviewMode) {
    return {
      residentialFill: DAY_RESIDENTIAL_PARKING_FILL,
      commercialFill: DAY_COMMERCIAL_PARKING_FILL,
      parkingProbability: 0.42,
      isEveningOrNight: false,
    };
  }
  const mod = getMinuteOfDay(gameMinutes);
  if (mod >= 6 * 60 && mod < 18 * 60 + 45) {
    return {
      residentialFill: DAY_RESIDENTIAL_PARKING_FILL,
      commercialFill: DAY_COMMERCIAL_PARKING_FILL,
      parkingProbability: 0.42,
      isEveningOrNight: false,
    };
  }
  if (mod >= 18 * 60 + 45 && mod < 21 * 60 + 30) {
    const t = (mod - (18 * 60 + 45)) / 165;
    return {
      residentialFill: 0.48 + t * (NIGHT_RESIDENTIAL_PARKING_FILL - 0.48),
      commercialFill: 0.2 * (1 - t),
      parkingProbability: 0.74,
      isEveningOrNight: true,
    };
  }
  // Late evening & night (21:30–06:00): frequent residential block parking, closed commercial markets
  return {
    residentialFill: NIGHT_RESIDENTIAL_PARKING_FILL,
    commercialFill: 0,
    parkingProbability: 0.68,
    isEveningOrNight: true,
  };
}

/**
 * Computes when a parked NPC car should leave its spot:
 * - Overnight residential cars stay under apartment blocks until staggered morning departure (06:00–08:45).
 * - Commercial market cars stay 1.5–3.25h during daytime and gradually vacate in late evening.
 */
function computeParkingDepartureMinute(
  state: NpcTrafficState,
  lot: PublicParkingLotEntry,
  gameMinutes: number,
  isInitialSpawn: boolean
): number {
  const mod = getMinuteOfDay(gameMinutes);
  if (lot.isResidential && (mod >= 18 * 60 + 30 || mod < 5 * 60 + 30)) {
    const morningDay = mod >= 18 * 60 + 30 ? getGameDayIndex(gameMinutes) + 1 : getGameDayIndex(gameMinutes);
    const morningDepart = morningDay * 1440 + 6 * 60 + Math.floor(nextRand(state) * 165); // 06:00..08:45
    return Math.max(gameMinutes + (isInitialSpawn ? 30 : 50), morningDepart);
  }
  if (!lot.isResidential) {
    const duration = isInitialSpawn
      ? 35 + Math.floor(nextRand(state) * 140)
      : 95 + Math.floor(nextRand(state) * 105);
    const rawDepart = gameMinutes + duration;
    // Encourage commercial market lots to empty out gracefully during late evening (20:45–22:15)
    if (mod >= 18 * 60 && mod < 22 * 60 + 15) {
      const todayClose =
        getGameDayIndex(gameMinutes) * 1440 + 20 * 60 + 45 + Math.floor(nextRand(state) * 90);
      return Math.max(gameMinutes + 18, Math.min(rawDepart, todayClose));
    }
    return rawDepart;
  }
  // Daytime visit to a residential block lot (2–4 hours, or staggered initial stay)
  return isInitialSpawn
    ? gameMinutes + 45 + Math.floor(nextRand(state) * 190)
    : gameMinutes + 120 + Math.floor(nextRand(state) * 121);
}

/**
 * Picks a free parking spot weighted by lot occupancy deficit vs the time-of-day profile,
 * strictly leaving at least `MIN_FREE_PARKING_SPOTS_FOR_PLAYER` (3) free stalls in every lot.
 */
function pickFreeParkingSpot(
  state: NpcTrafficState,
  gameMinutes: number,
  overviewMode: boolean
): { lot: PublicParkingLotEntry; spot: ParkingSpotNav } | null {
  if (state.occupiedParkingSpotIds.size >= MAX_TOTAL_PARKED_CARS) return null;
  if (state.parkingLots.length === 0) return null;

  const profile = getParkingDemandProfile(gameMinutes, overviewMode);
  const eligibleLots: Array<{ lot: PublicParkingLotEntry; weight: number }> = [];
  let totalWeight = 0;

  for (let i = 0; i < state.parkingLots.length; i++) {
    const lot = state.parkingLots[i];
    const maxAllowed = Math.max(0, lot.network.spots.length - MIN_FREE_PARKING_SPOTS_FOR_PLAYER);
    if (maxAllowed <= 0) continue;

    const used = state.occupiedCountByLotId.get(lot.network.lotId) ?? 0;
    if (used >= maxAllowed) continue;

    const targetRatio = lot.isResidential ? profile.residentialFill : profile.commercialFill;
    if (targetRatio <= 0.001) continue;

    const targetInLot = Math.min(maxAllowed, Math.max(1, Math.round(lot.network.spots.length * targetRatio)));
    const deficit = targetInLot - used;
    if (deficit <= 0) continue;

    const weight = deficit * (lot.isResidential && profile.isEveningOrNight ? 2.5 : 1);
    eligibleLots.push({ lot, weight });
    totalWeight += weight;
  }
  if (eligibleLots.length === 0 || totalWeight <= 0) return null;

  let pickRoll = nextRand(state) * totalWeight;
  let chosenLot = eligibleLots[eligibleLots.length - 1].lot;
  for (let i = 0; i < eligibleLots.length; i++) {
    pickRoll -= eligibleLots[i].weight;
    if (pickRoll <= 0) {
      chosenLot = eligibleLots[i].lot;
      break;
    }
  }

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
    middayReturnMin: -1,
    middayDepartMin: -1,
    eveningReturnMin: 1020,
    lastDepartedDay: -999,
    lastMiddayReturnedDay: -999,
    lastMiddayDepartedDay: -999,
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
  opts?: { spawnMidRoute?: boolean; forceTransit?: boolean; overviewMode?: boolean }
): boolean {
  const spawnMidRoute = Boolean(opts?.spawnMidRoute);
  const overviewMode = Boolean(opts?.overviewMode);
  const profile = getParkingDemandProfile(gameMinutes, overviewMode);

  // Evenings & nights actively funnel incoming cars into apartment-block courtyard lots (up to ~65% fill)
  const wantsParking =
    !opts?.forceTransit &&
    state.occupiedParkingSpotIds.size < MAX_TOTAL_PARKED_CARS &&
    nextRand(state) < profile.parkingProbability;

  const entryPortal = spawnMidRoute
    ? state.portals[Math.floor(nextRand(state) * state.portals.length)]
    : pickEntryPortal(state, viewBounds, occupiedPts);
  if (!entryPortal) return false;

  rotateCarAppearance(state, car);

  if (wantsParking) {
    const pick = pickFreeParkingSpot(state, gameMinutes, overviewMode);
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

function buildGarageDoorRecords(garages: readonly ResidentGarageEntry[]): {
  entries: AnimatedGarageDoorState[];
  byId: Map<string, AnimatedGarageDoorState>;
} {
  const entries: AnimatedGarageDoorState[] = [];
  const byId = new Map<string, AnimatedGarageDoorState>();
  for (let i = 0; i < garages.length; i++) {
    const g = garages[i];
    const rec: AnimatedGarageDoorState = {
      garageId: g.garageId,
      building: g.building,
      progress: 0,
      target: 0,
      hasVisibleDoor: g.hasVisibleDoor,
    };
    entries.push(rec);
    byId.set(g.garageId, rec);
  }
  return { entries, byId };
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
  state.activeGarageDoors.length = 0;
  for (let i = 0; i < state.garageDoorEntries.length; i++) {
    state.garageDoorEntries[i].progress = 0;
    state.garageDoorEntries[i].target = 0;
  }
  for (let i = 0; i < state.intersections.length; i++) {
    const inter = state.intersections[i];
    inter.releaseCarId = -1;
    inter.releaseTimer = 0;
    inter.bestWaitCarId = -1;
    inter.bestWaitScore = -Infinity;
    inter.boxOccupied = false;
  }

  if (state.portals.length === 0) return;

  let nextNumericId = 1;
  const occupiedRoadPts: Array<{ x: number; y: number }> = [];
  const parkingProfile = getParkingDemandProfile(gameMinutes, overviewMode);

  // 1. Pre-populate public parking lots matching current time of day
  //    (daytime: ~26% residential / ~32% commercial; evening & night: ~60-68% apartment-block courtyards, quiet markets)
  let totalParked = 0;
  for (let li = 0; li < state.parkingLots.length && totalParked < MAX_TOTAL_PARKED_CARS; li++) {
    const lot = state.parkingLots[li];
    const maxAllowed = Math.max(0, lot.network.spots.length - MIN_FREE_PARKING_SPOTS_FOR_PLAYER);
    if (maxAllowed <= 0) continue;

    const targetRatio = lot.isResidential
      ? parkingProfile.residentialFill
      : parkingProfile.commercialFill;
    if (targetRatio <= 0.001) continue;

    let desiredInLot = Math.round(lot.network.spots.length * targetRatio);
    if (desiredInLot === 0 && maxAllowed >= 2 && targetRatio >= 0.15) desiredInLot = 1;
    desiredInLot = Math.min(desiredInLot, maxAllowed, MAX_TOTAL_PARKED_CARS - totalParked);
    if (desiredInLot <= 0) continue;

    const spotCount = lot.network.spots.length;
    let placedInLot = 0;
    for (let k = 0; k < desiredInLot; k++) {
      const s = Math.min(spotCount - 1, Math.floor(((k + 0.5) * spotCount) / desiredInLot));
      const spot = lot.network.spots[s];
      if (!spot || state.occupiedParkingSpotIds.has(spot.id)) continue;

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
      car.parkedUntilGameMinutes = computeParkingDepartureMinute(state, lot, gameMinutes, true);
      syncCarSpatialState(car, spot.parkPoint.x, spot.parkPoint.y, parkedAngle);
      state.cars.push(car);
      placedInLot++;
      totalParked++;
    }
  }

  // 2. General city-roaming / transit / parking-visitor passenger pool
  //    Always allocate ample reserve inactive slots so overnight residential parking never starves driving traffic
  const desiredDriving = computeDesiredNpcCarCount(gameMinutes, maxDrivingCars, overviewMode);
  const reserveSlots = Math.max(
    DEFAULT_DESKTOP_DRIVING_CAR_COUNT + 8,
    MAX_TOTAL_PARKED_CARS - totalParked + Math.max(DEFAULT_DESKTOP_DRIVING_CAR_COUNT + 6, state.maxPoolSize)
  );
  let spawnedDriving = 0;

  for (let i = 0; i < reserveSlots; i++) {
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
            overviewMode,
          })
        ) {
          spawnedDriving++;
          break;
        }
      }
    }
  }

  // 3. Resident garage cars (12–14 cars permanently bound to residential house garages; 0 CPU while in_garage)
  const curDay = getGameDayIndex(gameMinutes);
  const curMod = getMinuteOfDay(gameMinutes);
  const garageCount = state.garages.length;
  for (let i = 0; i < garageCount; i++) {
    const garage = state.garages[i];
    const idx = state.rotationCounter++;
    const car = createEmptyNpcEntity(
      nextNumericId++,
      'car',
      NPC_CAR_BODY_TYPES[(i + 1) % NPC_CAR_BODY_TYPES.length],
      NPC_CAR_COLORS[(idx * 5 + i) % NPC_CAR_COLORS.length]
    );
    const frac = garageCount > 1 ? i / (garageCount - 1) : 0.5;
    car.assignedGarageId = garage.garageId;
    car.morningDepartMin = 6 * 60 + 30 + Math.floor(frac * 150); // 06:30..09:00
    car.eveningReturnMin = 17 * 60 + Math.floor(frac * 320); // 17:00..22:20
    // ~40% of residents also make a short midday return & afternoon re-departure (11:30..14:45)
    if (i % 3 === 0 || i % 5 === 1) {
      car.middayReturnMin = 11 * 60 + 30 + ((i * 23) % 115); // 11:30..13:25
      car.middayDepartMin = car.middayReturnMin + 40 + ((i * 13) % 35); // +40..74 min
    } else {
      car.middayReturnMin = -1;
      car.middayDepartMin = -1;
    }

    const isMiddayAtHome =
      car.middayReturnMin > 0 && curMod >= car.middayReturnMin && curMod < car.middayDepartMin;
    const isNightOrAtHome =
      overviewMode ||
      curMod < car.morningDepartMin ||
      curMod >= car.eveningReturnMin ||
      curMod >= 22 * 60 + 45 ||
      isMiddayAtHome;

    if (isNightOrAtHome) {
      // Parked hidden inside closed garage
      car.phase = 'in_garage';
      car.active = false;
      car.inGarage = true;
      car.lightsOn = false;
      car.lastDepartedDay = curMod >= car.morningDepartMin ? curDay : curDay - 1;
      car.lastMiddayReturnedDay =
        car.middayReturnMin > 0 && curMod >= car.middayReturnMin ? curDay : curDay - 1;
      car.lastMiddayDepartedDay =
        car.middayDepartMin > 0 && curMod >= car.middayDepartMin ? curDay : curDay - 1;
      car.lastReturnedDay = curMod >= car.eveningReturnMin ? curDay : curDay - 1;
      syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
    } else {
      // Resident already commuted out for work/errands; will drive home at middayReturnMin or eveningReturnMin
      car.phase = 'inactive';
      car.active = false;
      car.inGarage = false;
      car.lightsOn = false;
      car.lastDepartedDay = curDay;
      car.lastMiddayReturnedDay =
        car.middayReturnMin > 0 && curMod >= car.middayDepartMin ? curDay : curDay - 1;
      car.lastMiddayDepartedDay =
        car.middayDepartMin > 0 && curMod >= car.middayDepartMin ? curDay : curDay - 1;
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
  const intersections = discoverIntersections(residentGraph, nodeMap);
  const parkingLots = discoverPublicParkingLots(graph);
  const parkingLotById = new Map<string, PublicParkingLotEntry>(
    parkingLots.map((l) => [l.network.lotId, l])
  );
  const garages = discoverResidentGarages(residentGraph, portals);
  const garageById = new Map<string, ResidentGarageEntry>(
    garages.map((g) => [g.garageId, g])
  );
  const { entries: garageDoorEntries, byId: garageDoorById } = buildGarageDoorRecords(garages);
  const supplyBays = discoverSupermarketBays(publicGraph, portals);
  const supplyBayByBuildingId = new Map<string, SupermarketBayEntry>(
    supplyBays.map((b) => [b.buildingId, b])
  );

  const state: NpcTrafficState = {
    publicGraph,
    residentGraph,
    portals,
    intersections,
    parkingLots,
    parkingLotById,
    occupiedParkingSpotIds: new Set<string>(),
    occupiedCountByLotId: new Map<string, number>(),
    garages,
    garageById,
    garageDoorEntries,
    garageDoorById,
    activeGarageDoors: [],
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
  state.intersections = discoverIntersections(residentGraph, nodeMap);
  state.parkingLots = discoverPublicParkingLots(graph);
  state.parkingLotById = new Map(state.parkingLots.map((l) => [l.network.lotId, l]));
  state.garages = discoverResidentGarages(residentGraph, state.portals);
  state.garageById = new Map(state.garages.map((g) => [g.garageId, g]));
  const { entries: garageDoorEntries, byId: garageDoorById } = buildGarageDoorRecords(state.garages);
  state.garageDoorEntries = garageDoorEntries;
  state.garageDoorById = garageDoorById;
  state.activeGarageDoors.length = 0;
  state.supplyBays = discoverSupermarketBays(publicGraph, state.portals);
  state.supplyBayByBuildingId = new Map(state.supplyBays.map((b) => [b.buildingId, b]));

  const initialLimit = Math.min(state.maxPoolSize, detectDefaultMaxDrivingCars());
  populateInitialWorldVehicles(state, gameMinutes, overviewMode, initialLimit);
}

/**
 * Zero-allocation prepared traffic obstacle record populated once per tick with precomputed
 * isometric coordinates & unit forward vectors for fast roundabout & intersection right-of-way checks.
 */
interface PreparedTrafficObstacle {
  id: string;
  numericId: number;
  x: number;
  y: number;
  u: number;
  v: number;
  angle: number;
  uFwd: number;
  vFwd: number;
  priority: 'courier' | 'bus' | 'npc';
  isLarge: boolean;
  isOffLane: boolean;
  isMergingOut: boolean;
  speed: number;
}

const reusablePreparedObstacles: PreparedTrafficObstacle[] = [];
const reusableOccupiedPtsPool: Array<{ x: number; y: number }> = [];
const reusableOccupiedPts: Array<{ x: number; y: number }> = [];
const reusableBusyParkingLots = new Set<string>();

const reusableRoundaboutResult = {
  mustYield: false,
  blockedByHigherPriority: false,
  blockingNpcId: null as number | null,
};

const reusableIntersectionResult = {
  speedFactor: 1,
  mustYield: false,
  blockedByHigherPriority: false,
  blockedByBoxOccupancy: false,
  waitingIntersection: null as IntersectionNodeInfo | null,
};

function writePreparedObstacle(
  index: number,
  id: string,
  numericId: number,
  x: number,
  y: number,
  u: number,
  v: number,
  angle: number,
  priority: 'courier' | 'bus' | 'npc',
  isLarge: boolean,
  isOffLane: boolean,
  isMergingOut: boolean,
  speed: number
): void {
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const rawU = fx * 0.5 + fy;
  const rawV = fx * 0.5 - fy;
  const isoLen = Math.hypot(rawU, rawV) || 1;

  let slot = reusablePreparedObstacles[index];
  if (!slot) {
    slot = {
      id,
      numericId,
      x,
      y,
      u,
      v,
      angle,
      uFwd: rawU / isoLen,
      vFwd: rawV / isoLen,
      priority,
      isLarge,
      isOffLane,
      isMergingOut,
      speed,
    };
    reusablePreparedObstacles[index] = slot;
    return;
  }
  slot.id = id;
  slot.numericId = numericId;
  slot.x = x;
  slot.y = y;
  slot.u = u;
  slot.v = v;
  slot.angle = angle;
  slot.uFwd = rawU / isoLen;
  slot.vFwd = rawV / isoLen;
  slot.priority = priority;
  slot.isLarge = isLarge;
  slot.isOffLane = isOffLane;
  slot.isMergingOut = isMergingOut;
  slot.speed = speed;
}

function pushReusableOccupiedPoint(x: number, y: number): void {
  const idx = reusableOccupiedPts.length;
  let slot = reusableOccupiedPtsPool[idx];
  if (!slot) {
    slot = { x, y };
    reusableOccupiedPtsPool[idx] = slot;
  } else {
    slot.x = x;
    slot.y = y;
  }
  reusableOccupiedPts.push(slot);
}

function isAreaClearOfPreparedObstacles(
  x: number,
  y: number,
  radius: number,
  obstacles: readonly PreparedTrafficObstacle[],
  count: number,
  ignoreId?: string
): boolean {
  const rSq = radius * radius;
  for (let i = 0; i < count; i++) {
    const o = obstacles[i];
    if (o.isOffLane || (ignoreId && o.id === ignoreId)) continue;
    const dx = o.x - x;
    const dy = o.y - y;
    if (dx * dx + dy * dy < rSq) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether an NPC vehicle approaching a roundabout entry must yield to any vehicle
 * circulating on the CCW roundabout ring from its left (writes to reusable scratch result).
 */
function checkRoundaboutYield(
  car: NpcCarEntity,
  uFwd: number,
  vFwd: number,
  obstacles: readonly PreparedTrafficObstacle[],
  obstacleCount: number,
  ignoreNpcYield: boolean
): typeof reusableRoundaboutResult {
  reusableRoundaboutResult.mustYield = false;
  reusableRoundaboutResult.blockedByHigherPriority = false;
  reusableRoundaboutResult.blockingNpcId = null;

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

    for (let i = 0; i < obstacleCount; i++) {
      const obs = obstacles[i];
      if (obs.isOffLane || obs.id === car.id) continue;
      if (ignoreNpcYield && obs.priority === 'npc') continue;

      const worldDist = Math.hypot(obs.x - car.x, obs.y - car.y);
      if (worldDist > ROUNDABOUT_CONFLICT_RADIUS) continue;

      const oDu = obs.u - rb.u;
      const oDv = obs.v - rb.v;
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
        if (blockingNpcId === null || obs.numericId < blockingNpcId) {
          blockingNpcId = obs.numericId;
        }
      }
    }

    if (blockedByAny) {
      reusableRoundaboutResult.mustYield = true;
      reusableRoundaboutResult.blockedByHigherPriority = blockedByHigherPriority;
      reusableRoundaboutResult.blockingNpcId = blockingNpcId;
      return reusableRoundaboutResult;
    }
  }

  return reusableRoundaboutResult;
}

/**
 * Evaluates realistic Polish intersection right-of-way rules in isotropic (u, v) space:
 *  1. Never enter an intersection conflict box while a crossing vehicle is already inside it.
 *  2. Always yield to player couriers and city buses on contested approaches.
 *  3. On mixed intersections (local -> avenue, access -> local), the minor street yields to priority traffic.
 *  4. On equal intersections (avenue x avenue, local x local), enforce the right-hand rule.
 *  5. Left-turning vehicles yield to oncoming traffic on the same priority road.
 *  6. Single-winner per-intersection anti-deadlock releases strictly ONE waiting car at a time.
 */
function checkIntersectionRightOfWay(
  car: NpcCarEntity,
  path: NpcCompiledPath,
  uFwd: number,
  vFwd: number,
  rightU: number,
  rightV: number,
  intersections: readonly IntersectionNodeInfo[],
  obstacles: readonly PreparedTrafficObstacle[],
  obstacleCount: number
): typeof reusableIntersectionResult {
  reusableIntersectionResult.speedFactor = 1;
  reusableIntersectionResult.mustYield = false;
  reusableIntersectionResult.blockedByHigherPriority = false;
  reusableIntersectionResult.blockedByBoxOccupancy = false;
  reusableIntersectionResult.waitingIntersection = null;

  // Vehicles already beyond the playable border exit smoothly without intersection checks
  if (!isPointInsideMap(car, 20)) {
    return reusableIntersectionResult;
  }

  const carAlongU = Math.abs(uFwd) >= Math.abs(vFwd);

  for (let ii = 0; ii < intersections.length; ii++) {
    const inter = intersections[ii];
    const duToCenter = inter.u - car.u;
    const dvToCenter = inter.v - car.v;
    if (Math.abs(duToCenter) > 88 || Math.abs(dvToCenter) > 88) continue;

    const alongToCenter = duToCenter * uFwd + dvToCenter * vFwd;
    const approachBoxHalf = carAlongU ? inter.halfBoxU : inter.halfBoxV;
    const ownHalfWidth = carAlongU ? inter.halfBoxV : inter.halfBoxU;
    const stopLineDist = approachBoxHalf + 11;
    const brakeStartDist = approachBoxHalf + 44;

    if (alongToCenter < approachBoxHalf + 2 || alongToCenter > brakeStartDist) continue;

    const lateralToCenter = Math.abs(duToCenter * rightU + dvToCenter * rightV);
    if (lateralToCenter > ownHalfWidth + 8) continue;

    // Skip if the car's current path terminates before reaching this intersection (e.g. turning into a parking lot)
    if (path.totalLength - car.pathDist < alongToCenter - approachBoxHalf) continue;

    const carRoadRank = carAlongU ? inter.alongUClassRank : inter.alongVClassRank;
    const hasReleaseToken = inter.releaseCarId === car.numericId && inter.releaseTimer > 0;

    // Detect if car is making a left turn through this intersection
    const aheadDist = Math.min(path.totalLength, car.pathDist + alongToCenter + 24);
    const aheadSample = sampleOpenPath(path, aheadDist);
    const aFx = Math.cos(aheadSample.angle);
    const aFy = Math.sin(aheadSample.angle);
    const aRawU = aFx * 0.5 + aFy;
    const aRawV = aFx * 0.5 - aFy;
    const aIsoLen = Math.hypot(aRawU, aRawV) || 1;
    const turnRightDot = (aRawU / aIsoLen) * rightU + (aRawV / aIsoLen) * rightV;
    const isTurningLeft = turnRightDot < -0.45;

    let hasConflict = false;
    let conflictByHigher = false;
    let conflictByBox = false;

    for (let j = 0; j < obstacleCount; j++) {
      const obs = obstacles[j];
      if (obs.isOffLane || obs.id === car.id) continue;

      const oDu = obs.u - inter.u;
      const oDv = obs.v - inter.v;
      if (Math.abs(oDu) > 106 || Math.abs(oDv) > 106) continue;

      const headingDotIso = uFwd * obs.uFwd + vFwd * obs.vFwd;
      // Same-direction vehicles are governed by Case A lane-following
      if (headingDotIso > 0.62) continue;

      const obsAlongToCenter = (inter.u - obs.u) * obs.uFwd + (inter.v - obs.v) * obs.vFwd;
      const obsAlongU = Math.abs(obs.uFwd) >= Math.abs(obs.vFwd);
      const obsBoxHalf = obsAlongU ? inter.halfBoxU : inter.halfBoxV;
      const obsOwnHalf = obsAlongU ? inter.halfBoxV : inter.halfBoxU;
      const obsRoadRank = obsAlongU ? inter.alongUClassRank : inter.alongVClassRank;

      // Ignore vehicles that have already fully exited past this intersection
      if (obsAlongToCenter < -obsBoxHalf - 6) continue;

      const obsInBox =
        Math.abs(oDu) <= inter.halfBoxU + 6 && Math.abs(oDv) <= inter.halfBoxV + 6;
      const obsLateral = Math.abs((inter.u - obs.u) * obs.vFwd - (inter.v - obs.v) * obs.uFwd);

      // Subcase I: Opposite-direction oncoming traffic (conflicts only when turning left)
      if (headingDotIso < -0.62) {
        if (!isTurningLeft) continue;
        if (!obsInBox && obsLateral > obsOwnHalf + 10) continue;
        if (obsAlongToCenter <= -obsBoxHalf - 2) continue;

        if (obsInBox) {
          hasConflict = true;
          conflictByBox = true;
          if (obs.priority !== 'npc') conflictByHigher = true;
          continue;
        }
        const maxOncomingCheck =
          obs.priority !== 'npc' || obs.speed >= 4 ? obsBoxHalf + 56 : obsBoxHalf + 24;
        if (obsAlongToCenter <= maxOncomingCheck) {
          if (obs.priority !== 'npc') {
            hasConflict = true;
            conflictByHigher = true;
          } else if (!hasReleaseToken) {
            hasConflict = true;
          }
        }
        continue;
      }

      // Subcase II: Perpendicular / crossing traffic
      if (!obsInBox && obsLateral > obsOwnHalf + 12) continue;

      // Rule 1: Any vehicle physically occupying the intersection conflict box ALWAYS clears first
      if (obsInBox) {
        hasConflict = true;
        conflictByBox = true;
        inter.boxOccupied = true;
        if (obs.priority !== 'npc') conflictByHigher = true;
        continue;
      }

      // Rule 2: Player couriers & municipal buses always have priority over NPC traffic
      if (obs.priority !== 'npc') {
        if (obsAlongToCenter <= obsBoxHalf + 66) {
          hasConflict = true;
          conflictByHigher = true;
        }
        continue;
      }

      // Rule 3: Mixed-priority intersection — minor street ALWAYS yields to major priority road
      if (carRoadRank < obsRoadRank) {
        const maxPriorityCheck =
          obs.speed >= 4 ? obsBoxHalf + (obsRoadRank >= 3 ? 74 : 58) : obsBoxHalf + 24;
        if (obsAlongToCenter <= maxPriorityCheck) {
          if (!hasReleaseToken || obs.speed >= 8) {
            hasConflict = true;
          }
        }
        continue;
      }

      // Rule 4: Major road has right-of-way over waiting side-street NPC traffic
      if (carRoadRank > obsRoadRank) {
        continue;
      }

      // Rule 5: Equal-priority intersection (avenue x avenue or local x local) -> Right-Hand Rule
      const fromRightPos = oDu * rightU + oDv * rightV;
      const headingFromRight = obs.uFwd * rightU + obs.vFwd * rightV;
      const approachingFromRight = fromRightPos > 4 && headingFromRight < -0.45;
      if (approachingFromRight) {
        const maxRightCheck = obs.speed >= 4 ? obsBoxHalf + 56 : obsBoxHalf + 24;
        if (obsAlongToCenter <= maxRightCheck && !hasReleaseToken) {
          hasConflict = true;
        }
      }
    }

    if (hasConflict) {
      const factor =
        alongToCenter <= stopLineDist + 2
          ? 0
          : clamp((alongToCenter - stopLineDist) / Math.max(1, brakeStartDist - stopLineDist), 0, 1);

      reusableIntersectionResult.mustYield = true;
      if (factor < reusableIntersectionResult.speedFactor) {
        reusableIntersectionResult.speedFactor = factor;
      }
      if (conflictByHigher) {
        reusableIntersectionResult.blockedByHigherPriority = true;
      }
      if (conflictByBox) {
        reusableIntersectionResult.blockedByBoxOccupancy = true;
      }
      if (factor < 0.08 && !reusableIntersectionResult.waitingIntersection) {
        reusableIntersectionResult.waitingIntersection = inter;
      }
    }
  }

  return reusableIntersectionResult;
}

/**
 * Advances smooth [0..1] open/close progress for resident garage doors and populates
 * `state.activeGarageDoors` in-place with ONLY currently open/animating visible doors (0 allocs).
 */
function updateGarageDoors(state: NpcTrafficState, simDt: number): void {
  const entries = state.garageDoorEntries;
  if (entries.length === 0) return;

  for (let i = 0; i < entries.length; i++) {
    entries[i].target = 0;
  }

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (car.assignedGarageId === null) continue;
    const door = state.garageDoorById.get(car.assignedGarageId);
    if (!door) continue;

    if (car.phase === 'exiting_garage' && car.pathDist < 18) {
      door.target = 1;
    } else if (car.phase === 'entering_garage') {
      door.target = 1;
    } else if (
      car.phase === 'driving_to_target' &&
      car.targetKind === 'garage' &&
      car.path &&
      car.path.totalLength - car.pathDist < 42
    ) {
      // Homeowner clicks remote opener as they turn onto their street / driveway
      door.target = 1;
    }
  }

  const delta = GARAGE_DOOR_ANIM_SPEED * Math.max(0, simDt);
  const activeList = state.activeGarageDoors;
  activeList.length = 0;

  for (let i = 0; i < entries.length; i++) {
    const d = entries[i];
    if (delta > 0) {
      if (d.progress < d.target) {
        d.progress = Math.min(1, d.progress + delta);
      } else if (d.progress > d.target) {
        d.progress = Math.max(0, d.progress - delta);
      }
    }
    if (d.hasVisibleDoor && d.progress > 0.001) {
      activeList.push(d);
    }
  }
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
      car.parkedUntilGameMinutes = computeParkingDepartureMinute(state, lot, gameMinutes, false);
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

  // Build prepared traffic obstacle snapshot in-place (ZERO per-frame object/array allocations!)
  let preparedCount = 0;
  const occupiedPts = reusableOccupiedPts;
  occupiedPts.length = 0;
  const busyParkingLots = reusableBusyParkingLots;
  busyParkingLots.clear();

  for (let i = 0; i < externalVehicles.length; i++) {
    const ext = externalVehicles[i];
    const isOff = Boolean(ext.isOffLane);
    const iso = canvasToIso(ext.x, ext.y);
    writePreparedObstacle(
      preparedCount++,
      ext.id,
      ext.numericId ?? -1,
      ext.x,
      ext.y,
      iso.u,
      iso.v,
      ext.angle,
      ext.priority,
      Boolean(ext.isLarge),
      isOff,
      Boolean(ext.isMergingOut),
      ext.speed ?? 90
    );
    if (!isOff) {
      pushReusableOccupiedPoint(ext.x, ext.y);
    }
  }

  let drivingPassengerCount = 0;
  let activeSupplyVanCount = 0;

  for (let i = 0; i < state.cars.length; i++) {
    const c = state.cars[i];
    if (
      (c.phase === 'entering_parking' || c.phase === 'exiting_parking') &&
      c.assignedParkingLotId
    ) {
      busyParkingLots.add(c.assignedParkingLotId);
    }
    if (c.phase === 'exiting_garage' && !c.active) {
      // Car waiting briefly behind its rising garage door still counts as departing
      drivingPassengerCount++;
      continue;
    }
    if (!c.active || c.inGarage) continue;
    const isOffLane = c.phase === 'parked' || c.phase === 'unloading_bay';
    if (!isOffLane) {
      pushReusableOccupiedPoint(c.x, c.y);
      writePreparedObstacle(
        preparedCount++,
        c.id,
        c.numericId,
        c.x,
        c.y,
        c.u,
        c.v,
        c.angle,
        'npc',
        c.vehicleRole === 'supply_van',
        false,
        false,
        c.speed
      );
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
  const isMorningCommuteWindow = curMod >= 6 * 60 && curMod < 9 * 60 + 15;
  const isLateNightCommercialClose = curMod >= 21 * 60 || curMod < 5 * 60 + 30;

  // 1. Wake parked cars, supply vans, and resident garage commuters on schedule
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];

    // 1a. Parked car in public parking lot -> begin exiting when stay ends (and lot driveway is free)
    if (car.phase === 'parked') {
      if (!opts.overviewMode) {
        const lot = car.assignedParkingLotId
          ? state.parkingLotById.get(car.assignedParkingLotId)
          : undefined;
        // Gradually vacate commercial market lots late in the evening so night life shifts under blocks
        if (
          lot &&
          !lot.isResidential &&
          isLateNightCommercialClose &&
          car.parkedUntilGameMinutes > gameMinutes + 22
        ) {
          car.parkedUntilGameMinutes = gameMinutes + 4 + (car.numericId % 18);
        }
        const exitHeadroom = isMorningCommuteWindow ? 3 : 2;
        if (
          gameMinutes >= car.parkedUntilGameMinutes &&
          drivingPassengerCount < desiredDrivingPassengerCars + exitHeadroom &&
          (!lot || !busyParkingLots.has(lot.network.lotId))
        ) {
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
              busyParkingLots.add(lot.network.lotId);
              drivingPassengerCount++;
            }
          } else {
            despawnVehicleSlot(state, car, gameMinutes);
          }
        }
      }
      continue;
    }

    // 1b. Supply van unloading in supermarket bay -> yield immediately if a player courier needs this market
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

    // 1c. Resident garage cars: morning departure (06:30–09:00), optional midday trip, evening return (17:00–22:30)
    if (car.assignedGarageId !== null) {
      const garage = state.garageById.get(car.assignedGarageId);
      if (!garage) continue;

      if (car.phase === 'in_garage') {
        if (!opts.overviewMode) {
          const wantsMorningDepart =
            curDay > car.lastDepartedDay &&
            curMod >= car.morningDepartMin &&
            curMod < Math.min(car.eveningReturnMin - 45, car.morningDepartMin + 75);
          const wantsMiddayDepart =
            car.middayDepartMin > 0 &&
            curDay > car.lastMiddayDepartedDay &&
            curMod >= car.middayDepartMin &&
            curMod < car.eveningReturnMin - 25;

          if (
            (wantsMorningDepart || wantsMiddayDepart) &&
            isAreaClearOfPreparedObstacles(
              garage.roadPoint.x,
              garage.roadPoint.y,
              EXIT_MOUTH_CLEARANCE_RADIUS,
              reusablePreparedObstacles,
              preparedCount
            )
          ) {
            const compiled = compileOpenPath(
              [garage.doorPoint, garage.mouthPoint, garage.roadPoint],
              'driveway'
            );
            if (compiled) {
              car.phase = 'exiting_garage';
              car.targetKind = 'transit';
              // Stay hidden inside garage until animated door rises past 65% (instant if door faces away)
              car.active = !garage.hasVisibleDoor;
              car.inGarage = false;
              car.lightsOn = true;
              car.path = compiled;
              car.pathDist = 0;
              car.speed = 0;
              if (wantsMorningDepart) car.lastDepartedDay = curDay;
              if (wantsMiddayDepart) car.lastMiddayDepartedDay = curDay;
              car.exitYieldTimer = 0;
              car.blockedTimer = 0;
              car.deadlockReleaseTimer = 0;
              syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
              pushReusableOccupiedPoint(garage.doorPoint.x, garage.doorPoint.y);
              drivingPassengerCount++;
            }
          }
        }
        continue;
      }

      if (car.phase === 'inactive') {
        if (!opts.overviewMode) {
          const skippedOvernightToMorning =
            curDay > car.lastDepartedDay &&
            curMod < car.eveningReturnMin &&
            curMod < car.morningDepartMin + 75;
          if (curMod >= 22 * 60 + 45 || curMod < 6 * 60 + 20 || skippedOvernightToMorning) {
            // Night hours (or overnight time-skip to early morning): rest cleanly inside closed garage
            car.phase = 'in_garage';
            car.active = false;
            car.inGarage = true;
            car.lightsOn = false;
            syncCarSpatialState(car, garage.doorPoint.x, garage.doorPoint.y, garage.exitAngle);
          } else {
            const wantsMiddayReturn =
              car.middayReturnMin > 0 &&
              curDay > car.lastMiddayReturnedDay &&
              curMod >= car.middayReturnMin &&
              curMod < car.middayDepartMin - 10;
            const wantsEveningReturn =
              curDay > car.lastReturnedDay &&
              curMod >= car.eveningReturnMin &&
              curMod < 22 * 60 + 45;

            if (wantsMiddayReturn || wantsEveningReturn) {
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
                  if (wantsMiddayReturn) car.lastMiddayReturnedDay = curDay;
                  if (wantsEveningReturn) car.lastReturnedDay = curDay;
                  car.blockedTimer = 0;
                  car.deadlockReleaseTimer = 0;
                  syncCarSpatialState(car, startSample.x, startSample.y, startSample.angle);
                  pushReusableOccupiedPoint(startSample.x, startSample.y);
                  drivingPassengerCount++;
                }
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
        if (
          spawnCityPassengerTrip(state, car, gameMinutes, occupiedPts, opts.viewBounds, {
            overviewMode: opts.overviewMode,
          })
        ) {
          drivingPassengerCount++;
          state.spawnCooldownSec = 0.55;
          break;
        }
      }
    }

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

  // Advance smooth garage door animations even when cars are resting inside closing doors
  updateGarageDoors(state, simDt);

  if (simDt <= 0) return;

  // Prepare per-intersection single-winner deadlock timers & box occupancy flags
  const intersections = state.intersections;
  for (let ii = 0; ii < intersections.length; ii++) {
    const inter = intersections[ii];
    if (inter.releaseTimer > 0) {
      inter.releaseTimer = Math.max(0, inter.releaseTimer - simDt);
      if (inter.releaseTimer <= 0) {
        inter.releaseCarId = -1;
      }
    }
    inter.bestWaitCarId = -1;
    inter.bestWaitScore = -Infinity;
    inter.boxOccupied = false;
  }
  for (let j = 0; j < preparedCount; j++) {
    const obs = reusablePreparedObstacles[j];
    if (obs.isOffLane) continue;
    for (let ii = 0; ii < intersections.length; ii++) {
      const inter = intersections[ii];
      if (
        Math.abs(obs.u - inter.u) <= inter.halfBoxU + 5 &&
        Math.abs(obs.v - inter.v) <= inter.halfBoxV + 5
      ) {
        inter.boxOccupied = true;
      }
    }
  }

  // 3. Step every actively moving NPC vehicle (parked / unloading / in_garage / inactive are 0-CPU skipped)
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (
      car.inGarage ||
      car.phase === 'parked' ||
      car.phase === 'unloading_bay' ||
      car.phase === 'inactive' ||
      !car.path
    ) {
      continue;
    }

    // Hold departing resident car cleanly inside the dark garage until door rises past 65%
    if (car.phase === 'exiting_garage' && !car.active) {
      const door = car.assignedGarageId ? state.garageDoorById.get(car.assignedGarageId) : undefined;
      if (!door || door.progress >= 0.65) {
        car.active = true;
      } else {
        car.speed = 0;
        continue;
      }
    }
    if (!car.active) continue;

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
    let intersectionSpeedFactor = 1;
    let blockedBySameLaneFollow = false;
    let blockedByCrossingOrRoundabout = false;
    let blockedByBoxOccupancy = false;
    let crossingBlockedByHigherPriority = false;
    let crossingBlockedByNpcId: number | null = null;
    let waitingIntersection: IntersectionNodeInfo | null = null;

    // 3a. Pause briefly at garage threshold if door hasn't finished lifting yet
    if (car.phase === 'entering_garage' && car.assignedGarageId) {
      const distRemaining = path.totalLength - car.pathDist;
      if (distRemaining <= 12) {
        const door = state.garageDoorById.get(car.assignedGarageId);
        if (door && door.hasVisibleDoor && door.progress < 0.72) {
          blockedByCrossingOrRoundabout = true;
          crossingBlockedByHigherPriority = true;
        }
      }
    }

    // 3a-bis. Street-entry yield right before emerging from a parking lot, garage driveway, or market bay
    if (isExitingToStreet && !blockedByCrossingOrRoundabout) {
      const distRemaining = path.totalLength - car.pathDist;
      if (distRemaining <= 26 && distRemaining > 4) {
        const exitRoadPt = path.points[path.points.length - 1];
        const streetClear = isAreaClearOfPreparedObstacles(
          exitRoadPt.x,
          exitRoadPt.y,
          EXIT_MOUTH_CLEARANCE_RADIUS,
          reusablePreparedObstacles,
          preparedCount,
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
    const rawU = fwdX * 0.5 + fwdY;
    const rawV = fwdX * 0.5 - fwdY;
    const isoLen = Math.hypot(rawU, rawV) || 1;
    const uFwd = rawU / isoLen;
    const vFwd = rawV / isoLen;
    const rightU = vFwd;
    const rightV = -uFwd;

    // 3b. Roundabout entry yield check (only while driving on city streets)
    if (!isOffRoadManeuver && !blockedByCrossingOrRoundabout) {
      const rbCheck = checkRoundaboutYield(
        car,
        uFwd,
        vFwd,
        reusablePreparedObstacles,
        preparedCount,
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

    // 3b-bis. Full intersection right-of-way (avenue priority, right-hand rule, left-turn & box occupancy)
    if (!isOffRoadManeuver && !blockedByCrossingOrRoundabout) {
      const ixCheck = checkIntersectionRightOfWay(
        car,
        path,
        uFwd,
        vFwd,
        rightU,
        rightV,
        intersections,
        reusablePreparedObstacles,
        preparedCount
      );
      if (ixCheck.mustYield) {
        intersectionSpeedFactor = ixCheck.speedFactor;
        if (ixCheck.speedFactor < 0.08) {
          blockedByCrossingOrRoundabout = true;
        }
        if (ixCheck.blockedByHigherPriority) {
          crossingBlockedByHigherPriority = true;
        }
        if (ixCheck.blockedByBoxOccupancy) {
          blockedByBoxOccupancy = true;
        }
        waitingIntersection = ixCheck.waitingIntersection;
      }
    }

    // 3c. Forward following distance (Case A — always enforced) & emergency close-range crossing guard
    for (let j = 0; j < preparedCount; j++) {
      const obs = reusablePreparedObstacles[j];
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
        ? 7.8
        : isEitherLarge
          ? FOLLOW_LATERAL_LARGE
          : FOLLOW_LATERAL_CAR;
      if (lateral > maxLateral) continue;

      const headingDot = fwdX * Math.cos(obs.angle) + fwdY * Math.sin(obs.angle);

      // Case A: Same direction following in lane (NEVER overridden by deadlock release)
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

      // Case B-offroad: Entering parking car politely yields to exiting car inside narrow driveway
      if (isOffRoadManeuver && car.phase === 'entering_parking' && dist < 24 && lateral < 7.5) {
        blockedByCrossingOrRoundabout = true;
        crossingBlockedByHigherPriority = true;
        continue;
      }

      // Case B-road: Emergency bumper guard if another vehicle is directly in front of our nose
      if (!isOffRoadManeuver && headingDot > -0.65 && dist < (isEitherLarge ? 28 : 23)) {
        if (obs.priority !== 'npc') {
          blockedByCrossingOrRoundabout = true;
          crossingBlockedByHigherPriority = true;
        } else if (car.deadlockReleaseTimer <= 0 && !waitingIntersection) {
          blockedByCrossingOrRoundabout = true;
          if (crossingBlockedByNpcId === null || obs.numericId < crossingBlockedByNpcId) {
            crossingBlockedByNpcId = obs.numericId;
          }
        }
      }
    }

    // 3d. Combine speed constraints & register single-winner anti-deadlock candidate on intersection
    let speedFactor = blockedByCrossingOrRoundabout
      ? 0
      : Math.min(followSpeedFactor, intersectionSpeedFactor);

    if (
      waitingIntersection &&
      blockedByCrossingOrRoundabout &&
      !blockedBySameLaneFollow &&
      !crossingBlockedByHigherPriority &&
      !blockedByBoxOccupancy
    ) {
      car.blockedTimer += simDt;
      if (car.blockedTimer >= DEADLOCK_TIMEOUT_SEC && waitingIntersection.releaseCarId === -1) {
        const waitScore = Math.floor(car.blockedTimer * 10) * 10000 - car.numericId;
        if (waitScore > waitingIntersection.bestWaitScore) {
          waitingIntersection.bestWaitScore = waitScore;
          waitingIntersection.bestWaitCarId = car.numericId;
        }
      }
    } else if (
      !waitingIntersection &&
      blockedByCrossingOrRoundabout &&
      !blockedBySameLaneFollow &&
      !crossingBlockedByHigherPriority &&
      crossingBlockedByNpcId !== null
    ) {
      // Roundabout or non-intersection mutual yield fallback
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
    const accelRate = targetSpeed < car.speed ? 225 : 98;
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

  // Grant single-winner intersection deadlock token (strictly 1 car per empty deadlocked intersection)
  for (let ii = 0; ii < intersections.length; ii++) {
    const inter = intersections[ii];
    if (inter.releaseCarId === -1 && !inter.boxOccupied && inter.bestWaitCarId !== -1) {
      inter.releaseCarId = inter.bestWaitCarId;
      inter.releaseTimer = DEADLOCK_RELEASE_SEC;
      for (let ci = 0; ci < state.cars.length; ci++) {
        if (state.cars[ci].numericId === inter.releaseCarId) {
          state.cars[ci].blockedTimer = 0;
          break;
        }
      }
    }
  }
}
