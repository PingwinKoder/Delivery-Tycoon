import type { Point, RoadGraph, RoadNode } from '../types/roadGraph';
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  ROUNDABOUTS,
  canvasToIso,
  isPointInsideMap,
} from './cityMap';
import type { WorldViewBounds } from './cityRenderer/types';
import { findShortestPath } from './pathfinding';
import { applyRightHandLaneOffsets, classifyRoadSegment } from './trafficLanes';

export type NpcCarBodyType = 'hatchback' | 'sedan' | 'suv' | 'kombi';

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
  /** True when vehicle is parked/off-lane (delivering, depot bay, bus dwell/waiting_merge) */
  isOffLane?: boolean;
  /** True when a city bus is actively merging back onto the lane out of a bay */
  isMergingOut?: boolean;
}

export interface NpcTrafficRouteLoop {
  id: string;
  laneIndex: 0 | 1;
  points: Point[];
  segLengths: number[];
  segAngles: number[];
  segBaseSpeeds: number[];
  segIsPeriphery: boolean[];
  hasPeriphery: boolean;
  totalLength: number;
}

export interface NpcCarEntity {
  id: string;
  numericId: number;
  bodyType: NpcCarBodyType;
  colorHex: string;
  routeIndex: number;
  routeDist: number;
  speedMultiplier: number;
  active: boolean;
  retiring: boolean;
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
}

export interface NpcTrafficState {
  routes: NpcTrafficRouteLoop[];
  cars: NpcCarEntity[];
  graphRef: RoadGraph | null;
  maxPoolSize: number;
  overviewInitialized: boolean;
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

const DEFAULT_DESKTOP_CAR_COUNT = 14;
const DEFAULT_MOBILE_CAR_COUNT = 11;

const CAR_HALF_LENGTH = 8.2;
const CAR_HALF_WIDTH = 4.1;
const MIN_SPAWN_SPACING = 65;

const AVENUE_BASE_SPEED = 145; // ~133..157 px/s with per-car multiplier
const LOCAL_BASE_SPEED = 108; // ~99..117 px/s with per-car multiplier
const ROUNDABOUT_BASE_SPEED = 92; // smooth roundabout ring cruising speed

const FOLLOW_DIST_CAR = 44;
const FOLLOW_DIST_LARGE = 50;
const FOLLOW_STOP_CAR = 23;
const FOLLOW_STOP_LARGE = 27;
const FOLLOW_LATERAL_CAR = 9.5;
const FOLLOW_LATERAL_LARGE = 11.5;

const ROUNDABOUT_YIELD_DIST_MIN = 86;
const ROUNDABOUT_YIELD_DIST_MAX = 108;
const ROUNDABOUT_CONFLICT_RADIUS = 68;
const DEADLOCK_TIMEOUT_SEC = 2.2;
const DEADLOCK_RELEASE_SEC = 1.4;
const PERIPHERY_MARGIN_PX = 310;

// 20 curated closed-loop waypoint templates spanning avenues, all 3 roundabouts (r1, r2, r3),
// and local residential/commercial streets in both CW and CCW orientations.
// Mix of laneIndex 0 (right lane) and laneIndex 1 (left lane on 2-lane avenues).
const CURATED_LOOP_TEMPLATES: ReadonlyArray<{
  id: string;
  laneIndex: 0 | 1;
  waypoints: readonly string[];
}> = [
  // 1. Grand Avenue Outer Ring (CCW via R1 -> R3 -> R2 -> al. Północna) — right lane
  {
    id: 'ave_ring_ccw_r',
    laneIndex: 0,
    waypoints: ['n_u_2_v_2', 'r1_12', 'n_u_6_v_2', 'r3_12', 'n_u_6_v_6', 'r2_0', 'n_u_2_v_6'],
  },
  // 2. Grand Avenue Outer Ring (CW via al. Północna -> R2 -> R3 -> R1) — left lane on avenues
  {
    id: 'ave_ring_cw_l',
    laneIndex: 1,
    waypoints: ['n_u_2_v_2', 'n_u_2_v_6', 'r2_8', 'n_u_6_v_6', 'r3_4', 'n_u_6_v_2', 'r1_0'],
  },
  // 3. Central East-West Avenue Cross Loop (al. Główna + al. Północna via R1 & R2) — right lane
  {
    id: 'north_ave_cw',
    laneIndex: 0,
    waypoints: ['n_u_2_v_2', 'n_u_2_v_6', 'r2_8', 'n_u_4_v_4', 'r1_4'],
  },
  // 4. Central East-West Avenue Cross Loop (CCW) — left lane
  {
    id: 'north_ave_ccw_l',
    laneIndex: 1,
    waypoints: ['n_u_2_v_6', 'n_u_2_v_2', 'r1_8', 'n_u_4_v_4', 'r2_12'],
  },
  // 5. Southern Avenue Ring (al. Główna + al. Południowa via R1, R3, R2) — right lane
  {
    id: 'south_ave_ccw',
    laneIndex: 0,
    waypoints: ['r1_0', 'n_u_6_v_2', 'r3_12', 'n_u_6_v_6', 'r2_0', 'n_u_4_v_4'],
  },
  // 6. Southern Avenue Ring (CW) — left lane
  {
    id: 'south_ave_cw_l',
    laneIndex: 1,
    waypoints: ['n_u_4_v_4', 'r2_12', 'n_u_6_v_6', 'r3_4', 'n_u_6_v_2', 'r1_0'],
  },
  // 7. West Quadrant Avenue & Bus Station Loop (al. Zachodnia, al. Dworcowa, al. Północna, al. Główna)
  {
    id: 'nw_ave_loop',
    laneIndex: 0,
    waypoints: ['n_u_2_v_2', 'n_u_2_v_4', 'n_u_4_v_4', 'r1_4'],
  },
  // 8. East Quadrant Avenue Loop (al. Dworcowa, al. Północna, al. Przemysłowa, al. Główna)
  {
    id: 'ne_ave_loop_l',
    laneIndex: 1,
    waypoints: ['n_u_2_v_4', 'n_u_2_v_6', 'r2_8', 'n_u_4_v_4'],
  },
  // 9. South-West Quadrant Avenue Loop (R1 -> al. Główna -> al. Dworcowa -> R3 -> al. Południowa)
  {
    id: 'sw_ave_loop',
    laneIndex: 0,
    waypoints: ['r1_4', 'n_u_4_v_4', 'r3_8', 'n_u_6_v_2'],
  },
  // 10. South-East Quadrant Avenue Loop (al. Dworcowa -> al. Główna -> R2 -> al. Przemysłowa -> al. Południowa -> R3)
  {
    id: 'se_ave_loop_l',
    laneIndex: 1,
    waypoints: ['n_u_4_v_4', 'r2_12', 'n_u_6_v_6', 'r3_4'],
  },
  // 11. North Local Neighborhood (ul. Kwiatowa + ul. Parkowa + al. Północna + ul. Kolejowa)
  {
    id: 'north_local_loop',
    laneIndex: 0,
    waypoints: ['n_u_1_v_3', 'n_u_1_v_5', 'n_u_2_v_5', 'n_u_2_v_3'],
  },
  // 12. North-East Local Commercial Loop (ul. Kwiatowa + al. Przemysłowa + al. Północna + al. Dworcowa)
  {
    id: 'ne_local_loop',
    laneIndex: 0,
    waypoints: ['n_u_1_v_4', 'n_u_1_v_6', 'n_u_2_v_6', 'n_u_2_v_4'],
  },
  // 13. West Local Loop (ul. Spacerowa + ul. Lipowa + al. Zachodnia + ul. Słoneczna)
  {
    id: 'west_local_loop',
    laneIndex: 0,
    waypoints: ['n_u_3_v_1', 'n_u_3_v_2', 'r1_8', 'n_u_5_v_2', 'n_u_5_v_1'],
  },
  // 14. Central-West Local Loop (ul. Lipowa + ul. Parkowa + al. Główna + al. Zachodnia)
  {
    id: 'center_west_local',
    laneIndex: 0,
    waypoints: ['n_u_3_v_2', 'n_u_3_v_3', 'n_u_4_v_3', 'r1_4'],
  },
  // 15. Central-East Local Loop (ul. Słoneczna + ul. Kolejowa + al. Przemysłowa + al. Główna)
  {
    id: 'center_east_local',
    laneIndex: 0,
    waypoints: ['n_u_4_v_5', 'r2_12', 'n_u_5_v_6', 'n_u_5_v_5'],
  },
  // 16. South-West Residential Loop (ul. Słoneczna + ul. Spacerowa + al. Południowa + al. Zachodnia)
  {
    id: 'sw_residential_loop',
    laneIndex: 0,
    waypoints: ['n_u_5_v_1', 'n_u_5_v_2', 'n_u_6_v_2', 'n_u_6_v_1'],
  },
  // 17. South Residential Loop (al. Południowa + ul. Ogrodowa + ul. Kolejowa + al. Zachodnia)
  {
    id: 'south_local_loop',
    laneIndex: 0,
    waypoints: ['n_u_6_v_2', 'r3_12', 'n_u_6_v_5', 'n_u_7_v_5', 'n_u_7_v_2'],
  },
  // 18. Deep South Local Loop (ul. Ogrodowa + ul. Leśna + ul. Parkowa + al. Dworcowa)
  {
    id: 'deep_south_local',
    laneIndex: 0,
    waypoints: ['n_u_7_v_3', 'n_u_7_v_4', 'n_u_8_v_4', 'n_u_8_v_3'],
  },
  // 19. East Industrial Local Loop (al. Północna -> ul. Rzemieślnicza -> al. Główna -> Rondo Wschodnie -> al. Przemysłowa)
  {
    id: 'east_industrial_loop',
    laneIndex: 0,
    waypoints: ['n_u_2_v_6', 'n_u_2_v_7', 'n_u_4_v_7', 'r2_4', 'n_u_3_v_6'],
  },
  // 20. North-West to South-East Diagonal Express (al. Północna -> al. Dworcowa -> R3 -> al. Południowa -> R1)
  {
    id: 'diagonal_express_l',
    laneIndex: 1,
    waypoints: ['n_u_2_v_2', 'n_u_2_v_4', 'n_u_4_v_4', 'r3_8', 'n_u_6_v_2', 'r1_0'],
  },
];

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

export function computeNpcCarIsoBounds(x: number, y: number, angle: number): {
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
  const halfU = CAR_HALF_LENGTH * au + CAR_HALF_WIDTH * av;
  const halfV = CAR_HALF_LENGTH * av + CAR_HALF_WIDTH * au;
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
 * Filters out the Base depot node and internal residential house-access alley edges
 * (`n_acc_<id>_a <-> n_acc_<id>_b`) while preserving T-junction nodes attached to main streets,
 * so NPC traffic strictly uses public avenues, roundabouts, and local streets.
 */
function buildPublicRoadGraph(graph: RoadGraph): {
  publicGraph: RoadGraph;
  nodeMap: Map<string, RoadNode>;
} {
  const excludedIds = new Set<string>();
  const publicNodes: RoadNode[] = [];
  const nodeMap = new Map<string, RoadNode>();

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (n.id === 'base' || n.kind === 'base') {
      excludedIds.add(n.id);
      continue;
    }
    publicNodes.push(n);
    nodeMap.set(n.id, n);
  }

  const publicEdges = graph.edges.filter(
    (e) =>
      !excludedIds.has(e[0]) &&
      !excludedIds.has(e[1]) &&
      !isInternalAccessRoadEdge(e[0], e[1])
  );

  return {
    publicGraph: { nodes: publicNodes, edges: publicEdges },
    nodeMap,
  };
}

/**
 * Checks whether a closed cyclic centerline polyline contains any sharp 180° hairpin reversals.
 */
function hasSharpReversal(cyclePts: readonly Point[]): boolean {
  const n = cyclePts.length;
  if (n < 4) return true;
  for (let i = 0; i < n; i++) {
    const prev = cyclePts[(i - 1 + n) % n];
    const curr = cyclePts[i];
    const next = cyclePts[(i + 1) % n];
    const ax = curr.x - prev.x;
    const ay = curr.y - prev.y;
    const bx = next.x - curr.x;
    const by = next.y - curr.y;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < 1 || lb < 1) continue;
    const dot = (ax * bx + ay * by) / (la * lb);
    if (dot < -0.82) return true;
  }
  return false;
}

/**
 * Builds a seamlessly closed, lane-offset `NpcTrafficRouteLoop` from a cyclic list of node IDs.
 */
function compileClosedLoopFromWaypoints(
  id: string,
  laneIndex: 0 | 1,
  waypointIds: readonly string[],
  publicGraph: RoadGraph,
  nodeMap: Map<string, RoadNode>
): NpcTrafficRouteLoop | null {
  if (waypointIds.length < 3) return null;
  for (let i = 0; i < waypointIds.length; i++) {
    if (!nodeMap.has(waypointIds[i])) return null;
  }

  const cyclicNodeIds: string[] = [];
  for (let i = 0; i < waypointIds.length; i++) {
    const fromId = waypointIds[i];
    const toId = waypointIds[(i + 1) % waypointIds.length];
    const seg = findShortestPath(publicGraph, fromId, toId);
    if (!seg || seg.nodeIds.length < 2) return null;

    // Append all nodes except the last (which is the start of the next segment)
    for (let k = 0; k < seg.nodeIds.length - 1; k++) {
      const nid = seg.nodeIds[k];
      if (cyclicNodeIds.length === 0 || cyclicNodeIds[cyclicNodeIds.length - 1] !== nid) {
        cyclicNodeIds.push(nid);
      }
    }
  }

  if (cyclicNodeIds.length < 4) return null;

  const cycleCenterPts: Point[] = [];
  for (let i = 0; i < cyclicNodeIds.length; i++) {
    const n = nodeMap.get(cyclicNodeIds[i]);
    if (n) cycleCenterPts.push({ x: n.x, y: n.y });
  }
  if (cycleCenterPts.length < 4 || hasSharpReversal(cycleCenterPts)) {
    return null;
  }

  // Pick a clean straight street segment (non-roundabout) where the loop can wrap seamlessly at its midpoint
  let seamIdx = -1;
  for (let i = 0; i < cycleCenterPts.length; i++) {
    const a = cycleCenterPts[i];
    const b = cycleCenterPts[(i + 1) % cycleCenterPts.length];
    if (distPt(a, b) < 40) continue;
    const spec = classifyRoadSegment(a, b);
    if (spec.roadClass === 'avenue' || spec.roadClass === 'local') {
      seamIdx = i;
      break;
    }
  }
  if (seamIdx < 0) seamIdx = 0;

  // Rotate cycle so seam segment is from rotated[0] -> rotated[1], then start & end at its exact midpoint
  const m = cycleCenterPts.length;
  const rotated: Point[] = [];
  for (let i = 0; i < m; i++) {
    rotated.push(cycleCenterPts[(seamIdx + i) % m]);
  }
  const seamMid: Point = {
    x: (rotated[0].x + rotated[1].x) * 0.5,
    y: (rotated[0].y + rotated[1].y) * 0.5,
  };

  const openCenterline: Point[] = [seamMid];
  for (let i = 1; i < m; i++) {
    openCenterline.push(rotated[i]);
  }
  openCenterline.push(rotated[0]);
  openCenterline.push(seamMid);

  const offsetPts = applyRightHandLaneOffsets(openCenterline, {
    laneIndex,
    vehicleClass: 'car',
  });
  if (offsetPts.length < 4) return null;

  // Clean near-duplicate consecutive vertices while keeping exact closed closure (last === first)
  const clean: Point[] = [offsetPts[0]];
  for (let i = 1; i < offsetPts.length - 1; i++) {
    if (distPt(clean[clean.length - 1], offsetPts[i]) >= 0.8) {
      clean.push(offsetPts[i]);
    }
  }
  if (distPt(clean[clean.length - 1], clean[0]) >= 0.8) {
    clean.push({ x: clean[0].x, y: clean[0].y });
  } else {
    clean[clean.length - 1] = { x: clean[0].x, y: clean[0].y };
  }
  if (clean.length < 4) return null;

  const segLengths: number[] = [];
  const segAngles: number[] = [];
  const segBaseSpeeds: number[] = [];
  const segIsPeriphery: boolean[] = [];
  let totalLength = 0;
  let hasPeriphery = false;

  for (let i = 0; i < clean.length - 1; i++) {
    const a = clean[i];
    const b = clean[i + 1];
    const len = distPt(a, b);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const spec = classifyRoadSegment(a, b);
    const baseSpeed =
      spec.roadClass === 'roundabout'
        ? ROUNDABOUT_BASE_SPEED
        : spec.roadClass === 'avenue'
          ? AVENUE_BASE_SPEED
          : LOCAL_BASE_SPEED;
    const mid: Point = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const isPeriphery = !isPointInsideMap(mid, PERIPHERY_MARGIN_PX);
    if (isPeriphery) hasPeriphery = true;

    segLengths.push(len);
    segAngles.push(angle);
    segBaseSpeeds.push(baseSpeed);
    segIsPeriphery.push(isPeriphery);
    totalLength += len;
  }

  if (totalLength < 250) return null;

  return {
    id,
    laneIndex,
    points: clean,
    segLengths,
    segAngles,
    segBaseSpeeds,
    segIsPeriphery,
    hasPeriphery,
    totalLength,
  };
}

/**
 * Builds 16–20 diverse closed-loop traffic routes across the road graph, falling back
 * to procedurally discovered loops if the player edited the graph and removed standard nodes.
 */
function buildNpcTrafficRoutePool(graph: RoadGraph): NpcTrafficRouteLoop[] {
  const { publicGraph, nodeMap } = buildPublicRoadGraph(graph);
  const routes: NpcTrafficRouteLoop[] = [];

  for (let i = 0; i < CURATED_LOOP_TEMPLATES.length; i++) {
    const tpl = CURATED_LOOP_TEMPLATES[i];
    const compiled = compileClosedLoopFromWaypoints(
      tpl.id,
      tpl.laneIndex,
      tpl.waypoints,
      publicGraph,
      nodeMap
    );
    if (compiled) {
      routes.push(compiled);
    }
  }

  // Fallback procedural loop discovery if custom-edited graph has fewer than 8 curated loops
  if (routes.length < 8) {
    const candidates = publicGraph.nodes.filter(
      (n) => n.kind === 'intersection' || n.kind === 'roundabout'
    );
    const step = Math.max(1, Math.floor(candidates.length / 16));
    for (let i = 0; i + 2 * step < candidates.length && routes.length < 16; i += step) {
      const a = candidates[i];
      const b = candidates[(i + step) % candidates.length];
      const c = candidates[(i + 2 * step) % candidates.length];
      const d = candidates[(i + 3 * step) % candidates.length];
      const compiled = compileClosedLoopFromWaypoints(
        `dyn_loop_${routes.length}`,
        routes.length % 3 === 0 ? 1 : 0,
        [a.id, b.id, c.id, d.id],
        publicGraph,
        nodeMap
      );
      if (compiled) {
        routes.push(compiled);
      }
    }
  }

  return routes;
}

function sampleLoopAtDistance(
  loop: NpcTrafficRouteLoop,
  rawDist: number
): {
  x: number;
  y: number;
  angle: number;
  baseSpeed: number;
  isPeriphery: boolean;
  wrappedDist: number;
} {
  const total = loop.totalLength;
  const wrappedDist = total > 1e-4 ? ((rawDist % total) + total) % total : 0;
  let acc = 0;
  for (let i = 0; i < loop.segLengths.length; i++) {
    const segLen = loop.segLengths[i];
    if (acc + segLen >= wrappedDist || i === loop.segLengths.length - 1) {
      const a = loop.points[i];
      const b = loop.points[i + 1];
      const frac = segLen > 1e-5 ? clamp((wrappedDist - acc) / segLen, 0, 1) : 0;
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        angle: loop.segAngles[i],
        baseSpeed: loop.segBaseSpeeds[i],
        isPeriphery: loop.segIsPeriphery[i],
        wrappedDist,
      };
    }
    acc += segLen;
  }
  return {
    x: loop.points[0].x,
    y: loop.points[0].y,
    angle: loop.segAngles[0] ?? 0,
    baseSpeed: loop.segBaseSpeeds[0] ?? LOCAL_BASE_SPEED,
    isPeriphery: loop.segIsPeriphery[0] ?? false,
    wrappedDist: 0,
  };
}

/**
 * Computes smooth look-ahead steering angle from rear-axle (-5 px) to front-axle (+9 px)
 * along the closed loop so cars glide smoothly through intersections and roundabouts.
 */
function computeCarLookAheadAngle(
  loop: NpcTrafficRouteLoop,
  routeDist: number,
  fallbackAngle: number
): number {
  const pBack = sampleLoopAtDistance(loop, routeDist - 5);
  const pFront = sampleLoopAtDistance(loop, routeDist + 9);
  const dx = pFront.x - pBack.x;
  const dy = pFront.y - pBack.y;
  if (dx * dx + dy * dy < 0.25) {
    return fallbackAngle;
  }
  return Math.atan2(dy, dx);
}

/**
 * Anticipates upcoming curves (~30 px ahead) and gently reduces speed into 90° corners and roundabouts.
 */
function computeCarCornerSpeedFactor(
  loop: NpcTrafficRouteLoop,
  routeDist: number
): number {
  const curAngle = computeCarLookAheadAngle(loop, routeDist, 0);
  const aheadAngle = computeCarLookAheadAngle(loop, routeDist + 30, curAngle);
  const turnRad = Math.abs(normalizeAngle(aheadAngle - curAngle));
  if (turnRad <= 0.16) {
    return 1;
  }
  const severity = clamp((turnRad - 0.16) / 0.78, 0, 1);
  // Smoothly reduce speed down to ~66% on tight 90° turns
  return 1 - 0.34 * severity;
}

function syncCarSpatialState(car: NpcCarEntity, x: number, y: number, angle: number): void {
  car.x = x;
  car.y = y;
  car.angle = angle;
  const bounds = computeNpcCarIsoBounds(x, y, angle);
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
  margin = 80
): boolean {
  if (!viewBounds) return true;
  return (
    x < viewBounds.minX - margin ||
    x > viewBounds.maxX + margin ||
    y < viewBounds.minY - margin ||
    y > viewBounds.maxY + margin
  );
}

function getMinuteOfDay(gameMinutes: number): number {
  const m = gameMinutes % 1440;
  return m < 0 ? m + 1440 : m;
}

/**
 * Computes desired active NPC car count according to daily city traffic rhythm:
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
  const nightCount = maxActiveCars >= 14 ? 4 : 3;
  const dayCount = Math.max(nightCount, Math.round(maxActiveCars * 0.8));

  // Late night: 23:30–05:00
  if (mod >= 23 * 60 + 30 || mod < 5 * 60) {
    return nightCount;
  }
  // Dawn ramp: 05:00–07:00
  if (mod < 7 * 60) {
    const t = (mod - 5 * 60) / 120;
    return Math.round(nightCount + (maxActiveCars - nightCount) * t);
  }
  // Morning rush: 07:00–09:30
  if (mod < 9 * 60 + 30) {
    return maxActiveCars;
  }
  // Midday: 09:30–15:30
  if (mod < 15 * 60 + 30) {
    return dayCount;
  }
  // Afternoon rush: 15:30–18:30
  if (mod < 18 * 60 + 30) {
    return maxActiveCars;
  }
  // Evening: 18:30–22:00
  if (mod < 22 * 60) {
    return dayCount;
  }
  // Late evening ramp down: 22:00–23:30
  const t = (mod - 22 * 60) / 90;
  return Math.round(dayCount + (nightCount - dayCount) * t);
}

/**
 * Finds a clear starting distance on `loop` with at least `minSpacing` world-unit clearance
 * from all existing occupied points (and optionally strictly outside `viewBounds`).
 */
function findClearSpawnSample(
  loop: NpcTrafficRouteLoop,
  occupiedPts: ReadonlyArray<{ x: number; y: number }>,
  minSpacing: number,
  seedOffset: number,
  viewBounds?: WorldViewBounds | null,
  preferPeriphery = false
): { x: number; y: number; angle: number; baseSpeed: number; wrappedDist: number } | null {
  const sampleCount = 16;
  let fallback: {
    x: number;
    y: number;
    angle: number;
    baseSpeed: number;
    wrappedDist: number;
    score: number;
  } | null = null;

  for (let k = 0; k < sampleCount; k++) {
    const frac = ((k / sampleCount) + seedOffset) % 1;
    const sample = sampleLoopAtDistance(loop, frac * loop.totalLength);

    let tooClose = false;
    for (let j = 0; j < occupiedPts.length; j++) {
      const o = occupiedPts[j];
      const dx = o.x - sample.x;
      const dy = o.y - sample.y;
      if (dx * dx + dy * dy < minSpacing * minSpacing) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const outsideView = isPointOutsideView(sample.x, sample.y, viewBounds, 80);
    if (outsideView && (!preferPeriphery || sample.isPeriphery)) {
      return sample;
    }

    const score =
      (outsideView ? 1000 : 0) +
      (sample.isPeriphery ? 200 : 0) -
      Math.min(
        sample.x,
        MAP_WIDTH - sample.x,
        sample.y,
        MAP_HEIGHT - sample.y
      ) *
        0.1;
    if (!fallback || score > fallback.score) {
      fallback = { ...sample, score };
    }
  }

  return fallback;
}

function detectDefaultMaxCars(): number {
  if (typeof window === 'undefined') return DEFAULT_DESKTOP_CAR_COUNT;
  const isCoarseOrSmall =
    window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 1024;
  return isCoarseOrSmall ? DEFAULT_MOBILE_CAR_COUNT : DEFAULT_DESKTOP_CAR_COUNT;
}

export function createInitialNpcTrafficState(
  graph: RoadGraph,
  opts?: {
    overviewMode?: boolean;
    gameMinutes?: number;
    maxPoolSize?: number;
  }
): NpcTrafficState {
  const maxPoolSize = opts?.maxPoolSize ?? DEFAULT_DESKTOP_CAR_COUNT;
  const routes = buildNpcTrafficRoutePool(graph);
  const cars: NpcCarEntity[] = [];

  if (routes.length === 0) {
    return {
      routes,
      cars,
      graphRef: graph,
      maxPoolSize,
      overviewInitialized: Boolean(opts?.overviewMode),
    };
  }

  const initialLimit = Math.min(maxPoolSize, detectDefaultMaxCars());
  const desiredActive = computeDesiredNpcCarCount(
    opts?.gameMinutes ?? 10 * 60 + 30,
    initialLimit,
    Boolean(opts?.overviewMode)
  );

  const occupied: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < maxPoolSize; i++) {
    const routeIndex = i % routes.length;
    const loop = routes[routeIndex];
    const bodyType = NPC_CAR_BODY_TYPES[i % NPC_CAR_BODY_TYPES.length];
    const colorHex = NPC_CAR_COLORS[(i * 3 + Math.floor(i / 4)) % NPC_CAR_COLORS.length];
    // Spread speed multipliers smoothly across [0.92 .. 1.08]
    const speedMultiplier = 0.92 + ((i * 7) % 11) * (0.16 / 10);
    const seedFrac = ((i * 0.6180339887) % 1);
    const spawn =
      findClearSpawnSample(loop, occupied, MIN_SPAWN_SPACING, seedFrac) ??
      sampleLoopAtDistance(loop, seedFrac * loop.totalLength);

    const active = i < desiredActive;
    if (active) {
      occupied.push({ x: spawn.x, y: spawn.y });
    }

    const bounds = computeNpcCarIsoBounds(spawn.x, spawn.y, spawn.angle);
    cars.push({
      id: `npc_car_${i + 1}`,
      numericId: i + 1,
      bodyType,
      colorHex,
      routeIndex,
      routeDist: spawn.wrappedDist,
      speedMultiplier,
      active,
      retiring: false,
      x: spawn.x,
      y: spawn.y,
      u: bounds.u,
      v: bounds.v,
      uMin: bounds.uMin,
      uMax: bounds.uMax,
      vMin: bounds.vMin,
      vMax: bounds.vMax,
      angle: spawn.angle,
      speed: active ? spawn.baseSpeed * speedMultiplier : 0,
      wheelPhase: i * 1.3,
      isBraking: false,
      blockedTimer: 0,
      deadlockReleaseTimer: 0,
    });
  }

  return {
    routes,
    cars,
    graphRef: graph,
    maxPoolSize,
    overviewInitialized: Boolean(opts?.overviewMode),
  };
}

export function rebuildNpcTrafficRoutes(state: NpcTrafficState, graph: RoadGraph): void {
  if (state.graphRef === graph) return;
  state.graphRef = graph;
  state.routes = buildNpcTrafficRoutePool(graph);
  if (state.routes.length === 0) {
    for (let i = 0; i < state.cars.length; i++) {
      state.cars[i].active = false;
    }
    return;
  }

  const occupied: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    car.routeIndex = i % state.routes.length;
    const loop = state.routes[car.routeIndex];
    const seedFrac = (i * 0.6180339887) % 1;
    const spawn =
      findClearSpawnSample(loop, occupied, MIN_SPAWN_SPACING, seedFrac) ??
      sampleLoopAtDistance(loop, seedFrac * loop.totalLength);
    car.routeDist = spawn.wrappedDist;
    car.blockedTimer = 0;
    car.deadlockReleaseTimer = 0;
    car.retiring = false;
    syncCarSpatialState(car, spawn.x, spawn.y, spawn.angle);
    if (car.active) {
      car.speed = spawn.baseSpeed * car.speedMultiplier;
      occupied.push({ x: car.x, y: car.y });
    }
  }
}

/**
 * Reusable scratch obstacle buffer cleared each tick to avoid per-frame allocations.
 */
const reusableAllObstacles: NpcTrafficObstacle[] = [];

/**
 * Checks whether an NPC car approaching a roundabout entry must yield to any vehicle
 * circulating on the CCW roundabout ring from its left within 52 world units.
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
  // Compute car's unit heading vector in isometric (u, v) space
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

    // Only yield when actively approaching the roundabout ring (heading inward toward center)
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
      // Obstacle must be circulating on the roundabout ring roadway
      if (oDist < rb.innerCurbRadius - 6 || oDist > rb.outerAsphaltRadius + 8) continue;

      // On CCW ring (+theta direction), upstream approaching from our left has smaller theta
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
  }
): void {
  if (state.graphRef !== graph) {
    rebuildNpcTrafficRoutes(state, graph);
  }
  if (state.routes.length === 0 || state.cars.length === 0) return;

  const cap = clamp(
    opts.maxActiveCars ?? detectDefaultMaxCars(),
    1,
    state.cars.length
  );
  const desiredCount = computeDesiredNpcCarCount(
    gameMinutes,
    cap,
    opts.overviewMode
  );

  // Count currently active cars and align retiring/waking smoothly outside camera view
  let activeCount = 0;
  for (let i = 0; i < state.cars.length; i++) {
    if (state.cars[i].active) activeCount++;
  }

  if (opts.overviewMode && !state.overviewInitialized) {
    // Immediate daytime traffic distribution for panoramic overview
    const occupied: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < state.cars.length; i++) {
      const car = state.cars[i];
      car.retiring = false;
      if (i < desiredCount) {
        const loop = state.routes[car.routeIndex];
        const spawn =
          findClearSpawnSample(loop, occupied, MIN_SPAWN_SPACING, (i * 0.6180339) % 1) ??
          sampleLoopAtDistance(loop, ((i * 0.6180339) % 1) * loop.totalLength);
        car.active = true;
        car.routeDist = spawn.wrappedDist;
        car.speed = spawn.baseSpeed * car.speedMultiplier;
        syncCarSpatialState(car, spawn.x, spawn.y, spawn.angle);
        occupied.push({ x: car.x, y: car.y });
      } else {
        car.active = false;
      }
    }
    state.overviewInitialized = true;
    return;
  }

  // Reconcile active pool size with current time-of-day traffic level
  if (activeCount > desiredCount) {
    let toRetire = activeCount - desiredCount;
    for (let i = state.cars.length - 1; i >= 0 && toRetire > 0; i--) {
      const car = state.cars[i];
      if (car.active && !car.retiring) {
        car.retiring = true;
        toRetire--;
      }
    }
  } else if (activeCount < desiredCount) {
    // First un-retire any retiring cars
    for (let i = 0; i < state.cars.length && activeCount < desiredCount; i++) {
      const car = state.cars[i];
      if (car.active && car.retiring) {
        car.retiring = false;
        // Counted as active already; just keep it on the road
      }
    }

    // Build occupied positions for safe off-screen respawn
    const occupied: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < externalVehicles.length; i++) {
      if (!externalVehicles[i].isOffLane) {
        occupied.push({ x: externalVehicles[i].x, y: externalVehicles[i].y });
      }
    }
    for (let i = 0; i < state.cars.length; i++) {
      if (state.cars[i].active) {
        occupied.push({ x: state.cars[i].x, y: state.cars[i].y });
      }
    }

    for (let i = 0; i < state.cars.length && activeCount < desiredCount; i++) {
      const car = state.cars[i];
      if (car.active) continue;
      const loop = state.routes[car.routeIndex];
      const spawn = findClearSpawnSample(
        loop,
        occupied,
        MIN_SPAWN_SPACING,
        ((gameMinutes * 0.013 + i * 0.37) % 1),
        opts.viewBounds,
        true
      );
      if (spawn && isPointOutsideView(spawn.x, spawn.y, opts.viewBounds, 60)) {
        car.active = true;
        car.retiring = false;
        car.routeDist = spawn.wrappedDist;
        car.speed = spawn.baseSpeed * car.speedMultiplier;
        car.blockedTimer = 0;
        car.deadlockReleaseTimer = 0;
        car.isBraking = false;
        syncCarSpatialState(car, spawn.x, spawn.y, spawn.angle);
        occupied.push({ x: car.x, y: car.y });
        activeCount++;
      }
    }
  } else {
    // Clear retiring flags if target matches active count
    for (let i = 0; i < state.cars.length; i++) {
      if (state.cars[i].active && state.cars[i].retiring) {
        state.cars[i].retiring = false;
      }
    }
  }

  if (simDt <= 0) return;

  // Build combined traffic obstacle snapshot in reusable scratch array (zero per-frame array allocs)
  const allObstacles = reusableAllObstacles;
  allObstacles.length = 0;
  for (let i = 0; i < externalVehicles.length; i++) {
    allObstacles.push(externalVehicles[i]);
  }
  for (let i = 0; i < state.cars.length; i++) {
    const c = state.cars[i];
    if (!c.active) continue;
    allObstacles.push({
      id: c.id,
      numericId: c.numericId,
      x: c.x,
      y: c.y,
      angle: c.angle,
      priority: 'npc',
      isLarge: false,
      isOffLane: false,
    });
  }

  // Step every active NPC car
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (!car.active) continue;

    const loop = state.routes[car.routeIndex];
    const currentSample = sampleLoopAtDistance(loop, car.routeDist);

    // Graceful despawn for retiring cars strictly off-screen (at map periphery if loop touches it,
    // or anywhere safely off-screen for purely inner-city loops — never mid-screen!)
    if (
      car.retiring &&
      isPointOutsideView(car.x, car.y, opts.viewBounds, 80) &&
      (currentSample.isPeriphery || !loop.hasPeriphery)
    ) {
      car.active = false;
      car.retiring = false;
      car.speed = 0;
      continue;
    }

    if (car.deadlockReleaseTimer > 0) {
      car.deadlockReleaseTimer = Math.max(0, car.deadlockReleaseTimer - simDt);
    }

    const cornerFactor = computeCarCornerSpeedFactor(loop, car.routeDist);
    const cruiseSpeed = currentSample.baseSpeed * car.speedMultiplier * cornerFactor;
    let followSpeedFactor = 1;
    let blockedBySameLaneFollow = false;
    let blockedByCrossingOrRoundabout = false;
    let crossingBlockedByHigherPriority = false;
    let crossingBlockedByNpcId: number | null = null;

    const fwdX = Math.cos(car.angle);
    const fwdY = Math.sin(car.angle);

    // 1. Roundabout entry yield check (give way to vehicles circulating from left on the ring)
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

    // 2. Forward following distance (Case A — ALWAYS enforced even during deadlockReleaseTimer),
    //    crossing priority (Case B), and courtesy yield to buses actively exiting recessed bays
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
      if (obs.priority === 'bus' && obs.isMergingOut && dist < 42 && fwdDot > 0.55 && lateral < 16) {
        blockedByCrossingOrRoundabout = true;
        crossingBlockedByHigherPriority = true;
      }

      const triggerDist = obs.isLarge ? FOLLOW_DIST_LARGE : FOLLOW_DIST_CAR;
      if (dist >= triggerDist) continue;
      if (fwdDot <= 0.78) continue;

      const maxLateral = obs.isLarge ? FOLLOW_LATERAL_LARGE : FOLLOW_LATERAL_CAR;
      if (lateral > maxLateral) continue;

      const headingDot = fwdX * Math.cos(obs.angle) + fwdY * Math.sin(obs.angle);

      // Case A: Same direction following in lane (never overridden by deadlockReleaseTimer)
      if (headingDot > 0.45) {
        const stopDist = obs.isLarge ? FOLLOW_STOP_LARGE : FOLLOW_STOP_CAR;
        const f = clamp((dist - stopDist) / (triggerDist - stopDist), 0, 1);
        if (f < followSpeedFactor) {
          followSpeedFactor = f;
        }
        if (f < 0.08) {
          blockedBySameLaneFollow = true;
        }
        continue;
      }

      // Case B: Crossing vehicle directly ahead inside an intersection
      if (headingDot > -0.65 && dist < (obs.isLarge ? 32 : 26)) {
        if (obs.priority !== 'npc') {
          // Couriers and city buses always have priority at intersections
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

    // 3. Combine speed constraints & apply anti-deadlock STRICTLY to crossing/roundabout mutual yields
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
    car.routeDist = (car.routeDist + moveDist) % loop.totalLength;
    car.wheelPhase += moveDist * 0.32;

    const nextSample = sampleLoopAtDistance(loop, car.routeDist);
    const lookAheadAngle = computeCarLookAheadAngle(loop, car.routeDist, nextSample.angle);
    const smoothAngle = lerpAngle(car.angle, lookAheadAngle, Math.min(1, simDt * 14));
    syncCarSpatialState(car, nextSample.x, nextSample.y, smoothAngle);
  }
}
