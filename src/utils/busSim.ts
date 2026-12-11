import type { Point, RoadEdge, RoadGraph, RoadNode } from '../types/roadGraph';
import { BUS_STOPS, type BusStopLandmarkTag, type BusStopSpec } from './buildings';
import { BUS_STATION, type BusBaySpot, ROUNDABOUTS, canvasToIso, isoToCanvas } from './cityMap';
import { applyRightHandLaneOffsets } from './trafficLanes';

export type CityBusLineNumber = '101' | '102';

export type CityBusPhase =
  | 'parked_depot'
  | 'driving'
  | 'entering_bay'
  | 'dwelling_stop'
  | 'waiting_merge'
  | 'exiting_bay';

export interface BusTrafficVehicleObstacle {
  id: string;
  x: number;
  y: number;
  angle: number;
  /** True when the vehicle is parked off-lane (delivering, bay, shoulder) and should be ignored by road following */
  isOffLane?: boolean;
}

export interface BusIsoBounds {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface CityBusRouteLeg {
  kind: 'depot_exit' | 'road' | 'entering_bay' | 'exiting_bay' | 'depot_return';
  points: Point[];
  segLengths: number[];
  totalLength: number;
  speedLimit: number;
  stop: BusStopSpec | null;
}

export interface CityBusEntity {
  id: string;
  lineNumber: CityBusLineNumber;
  bay: BusBaySpot;
  stops: BusStopSpec[];
  legs: CityBusRouteLeg[];
  legIndex: number;
  legDist: number;
  phase: CityBusPhase;
  dwellTimer: number;
  mergeWaitTimer: number;
  depotLayoverTimer: number;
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
  leftBlinker: boolean;
  leftBlinkerLit: boolean;
  isStopped: boolean;
  /** False when parked at depot during night; true while operating on route */
  inService: boolean;
  currentStopId: string | null;
  departMinuteOfDay: number;
}

export interface CityBusFleetState {
  buses: CityBusEntity[];
  graphRef: RoadGraph | null;
  lastGameMinutes: number | null;
  overviewInitialized: boolean;
}

// Bus physical & simulation constants
const BUS_HALF_LENGTH = 13.8;
const BUS_HALF_WIDTH = 5.1;
const BUS_CRUISE_SPEED = 112;
const BUS_CORNER_SPEED = 78;
const BUS_MANEUVER_SPEED = 42;
const BUS_STOP_DWELL_SEC = 5.5;
const BUS_MERGE_MAX_WAIT_SEC = 8.0;
const BUS_DEPOT_DAY_LAYOVER_SEC = 4.0;
const BUS_CLEARANCE_MARGIN_ISO = 3.0;
const BUS_FOLLOW_DIST = 46;
const BUS_FOLLOW_STOP_DIST = 28;
const BUS_FOLLOW_LATERAL_TOL = 11;
const BUS_NIGHT_STOP_MINUTE = 23 * 60 + 45; // 23:45 — finish loop and park at depot
const BUS_NIGHT_HARD_START_MINUTE = 30; // 00:30 — night parking window starts
const BUS_LINE_101_DEPART_MINUTE = 5 * 60 + 15; // 05:15
const BUS_LINE_102_DEPART_MINUTE = 5 * 60 + 25; // 05:25
const BUS_BLINK_HZ = 2.2;

const LINE_101_PREFERRED_TAGS: readonly BusStopLandmarkTag[] = [
  'school_park',
  'market_square',
  'west_market',
];

const LINE_102_PREFERRED_TAGS: readonly BusStopLandmarkTag[] = [
  'clinic',
  'high_school',
  'south_estate',
];

interface DirectedAdjEdge {
  to: string;
  weight: number;
}

interface DirectedAnchor {
  edge: RoadEdge;
  upstreamNodeId: string;
  downstreamNodeId: string;
  centerPt: Point;
  /** Fraction [0..1] along upstream -> downstream */
  tAlongDir: number;
  edgeLength: number;
}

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

export function computeBusIsoBounds(x: number, y: number, angle: number): BusIsoBounds & {
  u: number;
  v: number;
} {
  const isoPos = canvasToIso(x, y);
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const du = fx * 0.5 + fy;
  const dv = fx * 0.5 - fy;
  const dLen = Math.hypot(du, dv) || 1;
  const au = Math.abs(du / dLen);
  const av = Math.abs(dv / dLen);
  const halfU = BUS_HALF_LENGTH * au + BUS_HALF_WIDTH * av;
  const halfV = BUS_HALF_LENGTH * av + BUS_HALF_WIDTH * au;
  return {
    u: isoPos.u,
    v: isoPos.v,
    uMin: isoPos.u - halfU,
    uMax: isoPos.u + halfU,
    vMin: isoPos.v - halfV,
    vMax: isoPos.v + halfV,
  };
}

function dedupePoints(points: Point[], minDist = 0.6): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (out.length === 0 || distPt(out[out.length - 1], p) >= minDist) {
      out.push(p);
    }
  }
  return out;
}

/**
 * Rounds sharp polyline corners using quadratic Bezier fillets for smooth bus turning arcs.
 */
function smoothPolylineCorners(points: Point[], filletRadius = 10, arcSteps = 4): Point[] {
  const clean = dedupePoints(points, 0.5);
  if (clean.length <= 2) return clean;

  const out: Point[] = [clean[0]];
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const dPrev = distPt(prev, curr);
    const dNext = distPt(curr, next);
    if (dPrev < 1 || dNext < 1) {
      out.push(curr);
      continue;
    }

    const ux1 = (curr.x - prev.x) / dPrev;
    const uy1 = (curr.y - prev.y) / dPrev;
    const ux2 = (next.x - curr.x) / dNext;
    const uy2 = (next.y - curr.y) / dNext;
    const dot = ux1 * ux2 + uy1 * uy2;

    if (dot > 0.985) {
      out.push(curr);
      continue;
    }

    const r = Math.min(filletRadius, dPrev * 0.42, dNext * 0.42);
    const pIn: Point = { x: curr.x - ux1 * r, y: curr.y - uy1 * r };
    const pOut: Point = { x: curr.x + ux2 * r, y: curr.y + uy2 * r };

    out.push(pIn);
    for (let s = 1; s < arcSteps; s++) {
      const t = s / arcSteps;
      const mt = 1 - t;
      out.push({
        x: mt * mt * pIn.x + 2 * mt * t * curr.x + t * t * pOut.x,
        y: mt * mt * pIn.y + 2 * mt * t * curr.y + t * t * pOut.y,
      });
    }
    out.push(pOut);
  }
  out.push(clean[clean.length - 1]);
  return dedupePoints(out, 0.5);
}

/**
 * Samples a cubic Bezier curve in isometric (u, v) space and converts to canvas points.
 */
function sampleCubicIsoCurve(
  p0: { u: number; v: number },
  p1: { u: number; v: number },
  p2: { u: number; v: number },
  p3: { u: number; v: number },
  steps = 8
): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const u =
      mt * mt * mt * p0.u +
      3 * mt * mt * t * p1.u +
      3 * mt * t * t * p2.u +
      t * t * t * p3.u;
    const v =
      mt * mt * mt * p0.v +
      3 * mt * mt * t * p1.v +
      3 * mt * t * t * p2.v +
      t * t * t * p3.v;
    pts.push(isoToCanvas(u, v));
  }
  return dedupePoints(pts, 0.5);
}

function buildRouteLeg(
  kind: CityBusRouteLeg['kind'],
  rawPoints: Point[],
  speedLimit: number,
  stop: BusStopSpec | null
): CityBusRouteLeg {
  const points = dedupePoints(rawPoints, 0.4);
  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = distPt(points[i], points[i + 1]);
    segLengths.push(len);
    totalLength += len;
  }
  return {
    kind,
    points,
    segLengths,
    totalLength,
    speedLimit,
    stop,
  };
}

function sampleLegAtDistance(
  leg: CityBusRouteLeg,
  dist: number
): { x: number; y: number; angle: number } {
  const pts = leg.points;
  if (pts.length === 0) return { x: 0, y: 0, angle: 0 };
  if (pts.length === 1 || leg.totalLength <= 1e-4) {
    return { x: pts[0].x, y: pts[0].y, angle: 0 };
  }

  const clamped = clamp(dist, 0, leg.totalLength);
  let acc = 0;
  for (let i = 0; i < leg.segLengths.length; i++) {
    const segLen = leg.segLengths[i];
    if (acc + segLen >= clamped || i === leg.segLengths.length - 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const frac = segLen > 1e-5 ? clamp((clamped - acc) / segLen, 0, 1) : 1;
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
      };
    }
    acc += segLen;
  }

  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return {
    x: last.x,
    y: last.y,
    angle: Math.atan2(last.y - prev.y, last.x - prev.x),
  };
}

/**
 * Computes smooth look-ahead steering angle between rear-axle (-7 px) and front-axle (+12 px)
 * points along the bus route leg so long buses enter curves and roundabouts smoothly.
 */
function computeBusLookAheadAngle(
  leg: CityBusRouteLeg,
  dist: number,
  fallbackAngle: number
): number {
  const pBack = sampleLegAtDistance(leg, Math.max(0, dist - 7));
  const pFront = sampleLegAtDistance(leg, Math.min(leg.totalLength, dist + 12));
  const dx = pFront.x - pBack.x;
  const dy = pFront.y - pBack.y;
  if (dx * dx + dy * dy < 0.25) {
    return fallbackAngle;
  }
  return Math.atan2(dy, dx);
}

/**
 * Smoothly slows the bus to ~78 px/s when approaching sharp corners or circulating on roundabouts.
 */
function computeBusCornerSpeedCap(
  leg: CityBusRouteLeg,
  dist: number,
  busU: number,
  busV: number
): number {
  if (leg.kind !== 'road' || leg.totalLength <= 10) {
    return leg.speedLimit;
  }

  // Slow naturally when on or entering a roundabout ring
  for (let r = 0; r < ROUNDABOUTS.length; r++) {
    const rb = ROUNDABOUTS[r];
    if (Math.hypot(busU - rb.u, busV - rb.v) <= rb.outerAsphaltRadius + 16) {
      return Math.min(leg.speedLimit, BUS_CORNER_SPEED);
    }
  }

  // Look ahead ~28..36 px along the leg to anticipate corners smoothly
  const curAngle = computeBusLookAheadAngle(leg, dist, 0);
  const aheadDist = Math.min(leg.totalLength, dist + 32);
  const aheadAngle = computeBusLookAheadAngle(leg, aheadDist, curAngle);
  const turnRad = Math.abs(normalizeAngle(aheadAngle - curAngle));

  if (turnRad <= 0.14) {
    return leg.speedLimit;
  }
  const severity = clamp((turnRad - 0.14) / 0.72, 0, 1);
  return leg.speedLimit - (leg.speedLimit - BUS_CORNER_SPEED) * severity;
}

function buildGraphAdjacency(graph: RoadGraph): {
  nodeMap: Map<string, RoadNode>;
  adj: Map<string, DirectedAdjEdge[]>;
} {
  const nodeMap = new Map<string, RoadNode>();
  const adj = new Map<string, DirectedAdjEdge[]>();

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    nodeMap.set(n.id, n);
    adj.set(n.id, []);
  }

  for (let i = 0; i < graph.edges.length; i++) {
    const e = graph.edges[i];
    const fromId = e[0];
    const toId = e[1];
    const isOneWay = Boolean(e[2]?.oneWay);
    const fromNode = nodeMap.get(fromId);
    const toNode = nodeMap.get(toId);
    if (!fromNode || !toNode) continue;
    const w = distPt(fromNode, toNode);
    adj.get(fromId)!.push({ to: toId, weight: w });
    if (!isOneWay) {
      adj.get(toId)!.push({ to: fromId, weight: w });
    }
  }

  return { nodeMap, adj };
}

/**
 * Finds the best road edge matching an isometric centerline point and travel direction.
 * Returns the edge oriented so `upstreamNodeId -> downstreamNodeId` matches `dirIso`.
 */
function findDirectedAnchor(
  graph: RoadGraph,
  nodeMap: Map<string, RoadNode>,
  centerIso: { u: number; v: number },
  dirIso: { du: number; dv: number }
): DirectedAnchor | null {
  const centerPt = isoToCanvas(centerIso.u, centerIso.v);
  const dirLen = Math.hypot(dirIso.du, dirIso.dv) || 1;
  const ndu = dirIso.du / dirLen;
  const ndv = dirIso.dv / dirLen;

  let best: DirectedAnchor | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < graph.edges.length; i++) {
    const edge = graph.edges[i];
    const a = nodeMap.get(edge[0]);
    const b = nodeMap.get(edge[1]);
    if (!a || !b) continue;
    const isOneWay = Boolean(edge[2]?.oneWay);

    const aIso = canvasToIso(a.x, a.y);
    const bIso = canvasToIso(b.x, b.y);
    const eDu = bIso.u - aIso.u;
    const eDv = bIso.v - aIso.v;
    const eIsoLen = Math.hypot(eDu, eDv);
    if (eIsoLen < 1) continue;

    const dotForward = (eDu * ndu + eDv * ndv) / eIsoLen;
    // Skip edges perpendicular to the required travel direction
    if (Math.abs(dotForward) < 0.72) continue;

    // Respect one-way edges
    if (isOneWay && dotForward < 0) continue;

    const upstreamNode = dotForward >= 0 ? a : b;
    const downstreamNode = dotForward >= 0 ? b : a;
    const dx = downstreamNode.x - upstreamNode.x;
    const dy = downstreamNode.y - upstreamNode.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-4) continue;

    const t = clamp(
      ((centerPt.x - upstreamNode.x) * dx + (centerPt.y - upstreamNode.y) * dy) / lenSq,
      0,
      1
    );
    const projX = upstreamNode.x + dx * t;
    const projY = upstreamNode.y + dy * t;
    const dist = Math.hypot(centerPt.x - projX, centerPt.y - projY);

    // Strongly prefer edges directly along the target street centerline
    const alignmentPenalty = (1 - Math.abs(dotForward)) * 40;
    const score = dist + alignmentPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = {
        edge,
        upstreamNodeId: upstreamNode.id,
        downstreamNodeId: downstreamNode.id,
        centerPt: { x: projX, y: projY },
        tAlongDir: t,
        edgeLength: Math.sqrt(lenSq),
      };
    }
  }

  return best;
}

/**
 * State-space Dijkstra keyed by `(nodeId, prevNodeId)` that respects one-way roundabouts,
 * enforces directed departure from `startAnchor`, directed arrival into `endAnchor`, and
 * heavily penalizes immediate 180° U-turns so city buses follow realistic traffic loops.
 */
function findDirectedRoadPath(
  nodeMap: Map<string, RoadNode>,
  adj: Map<string, DirectedAdjEdge[]>,
  startAnchor: DirectedAnchor,
  endAnchor: DirectedAnchor
): Point[] | null {
  // Fast case: start and end lie on the exact same directed edge with end ahead of start
  if (
    startAnchor.upstreamNodeId === endAnchor.upstreamNodeId &&
    startAnchor.downstreamNodeId === endAnchor.downstreamNodeId &&
    endAnchor.tAlongDir >= startAnchor.tAlongDir + 0.02
  ) {
    return dedupePoints([startAnchor.centerPt, endAnchor.centerPt], 0.5);
  }

  const startNode = nodeMap.get(startAnchor.downstreamNodeId);
  const startPrev = nodeMap.get(startAnchor.upstreamNodeId);
  const endUpstream = nodeMap.get(endAnchor.upstreamNodeId);
  const endDownstream = nodeMap.get(endAnchor.downstreamNodeId);
  if (!startNode || !startPrev || !endUpstream || !endDownstream) return null;

  const UTURN_PENALTY = 9000;
  const distMap = new Map<string, number>();
  const parentMap = new Map<string, string | null>();
  const stateNode = new Map<string, string>();
  const visited = new Set<string>();

  const makeKey = (currId: string, prevId: string) => `${currId}|${prevId}`;
  const startKey = makeKey(startAnchor.downstreamNodeId, startAnchor.upstreamNodeId);
  const initialDist = distPt(startAnchor.centerPt, startNode);
  distMap.set(startKey, initialDist);
  parentMap.set(startKey, null);
  stateNode.set(startKey, startAnchor.downstreamNodeId);

  // Simple priority array (graph has ~90 nodes / ~260 directed states -> runs in <0.25 ms)
  const openKeys: string[] = [startKey];

  let bestGoalKey: string | null = null;
  let bestGoalCost = Infinity;

  while (openKeys.length > 0) {
    let bestIdx = 0;
    let bestDist = distMap.get(openKeys[0]) ?? Infinity;
    for (let i = 1; i < openKeys.length; i++) {
      const d = distMap.get(openKeys[i]) ?? Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const currKey = openKeys[bestIdx];
    openKeys[bestIdx] = openKeys[openKeys.length - 1];
    openKeys.pop();

    if (visited.has(currKey)) continue;
    visited.add(currKey);

    if (bestDist >= bestGoalCost) continue;

    const sepIdx = currKey.indexOf('|');
    const currId = currKey.slice(0, sepIdx);
    const prevId = currKey.slice(sepIdx + 1);

    // Check if we have reached the upstream node of the target edge
    if (currId === endAnchor.upstreamNodeId) {
      const turnPenalty = prevId === endAnchor.downstreamNodeId ? UTURN_PENALTY : 0;
      const totalCost = bestDist + turnPenalty + distPt(endUpstream, endAnchor.centerPt);
      if (totalCost < bestGoalCost) {
        bestGoalCost = totalCost;
        bestGoalKey = currKey;
      }
    }

    const neighbors = adj.get(currId);
    if (!neighbors) continue;

    const currNode = nodeMap.get(currId);
    const prevNode = nodeMap.get(prevId);

    for (let i = 0; i < neighbors.length; i++) {
      const edge = neighbors[i];
      const nextId = edge.to;
      const nextKey = makeKey(nextId, currId);
      if (visited.has(nextKey)) continue;

      let penalty = 0;
      if (nextId === prevId) {
        penalty = UTURN_PENALTY;
      } else if (currNode && prevNode) {
        const nextNode = nodeMap.get(nextId);
        if (nextNode) {
          const v1x = currNode.x - prevNode.x;
          const v1y = currNode.y - prevNode.y;
          const v2x = nextNode.x - currNode.x;
          const v2y = nextNode.y - currNode.y;
          const l1 = Math.hypot(v1x, v1y);
          const l2 = Math.hypot(v2x, v2y);
          if (l1 > 1e-4 && l2 > 1e-4) {
            const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
            if (cosA < -0.92) {
              penalty = UTURN_PENALTY;
            }
          }
        }
      }

      const candidateDist = bestDist + edge.weight + penalty;
      const existingDist = distMap.get(nextKey);
      if (existingDist === undefined || candidateDist < existingDist) {
        distMap.set(nextKey, candidateDist);
        parentMap.set(nextKey, currKey);
        stateNode.set(nextKey, nextId);
        openKeys.push(nextKey);
      }
    }
  }

  if (!bestGoalKey) return null;

  const nodeIds: string[] = [];
  let cursor: string | null = bestGoalKey;
  while (cursor) {
    const nid = stateNode.get(cursor);
    if (nid) nodeIds.push(nid);
    cursor = parentMap.get(cursor) ?? null;
  }
  nodeIds.reverse();

  const rawPoints: Point[] = [startAnchor.centerPt];
  for (let i = 0; i < nodeIds.length; i++) {
    const n = nodeMap.get(nodeIds[i]);
    if (n) rawPoints.push({ x: n.x, y: n.y });
  }
  rawPoints.push(endAnchor.centerPt);

  const centerline = dedupePoints(rawPoints, 0.5);
  return applyRightHandLaneOffsets(centerline, {
    laneIndex: 0,
    vehicleClass: 'bus',
  });
}

function getStopDirectionIso(stop: BusStopSpec): { du: number; dv: number } {
  return stop.streetAxis === 'u'
    ? { du: 0, dv: stop.travelDir }
    : { du: stop.travelDir, dv: 0 };
}

function getStopRoadCenterIso(
  stop: BusStopSpec,
  point: { u: number; v: number }
): { u: number; v: number } {
  return stop.streetAxis === 'u'
    ? { u: stop.streetCoord, v: point.v }
    : { u: point.u, v: stop.streetCoord };
}

/**
 * Smooth cubic S-curve from the right travel lane (`entryRoadPoint`) deep into the recessed bay (`stopPoint`).
 */
function buildBayEntryPoints(stop: BusStopSpec): Point[] {
  const dir = getStopDirectionIso(stop);
  const p0 = { u: stop.entryRoadPoint.u, v: stop.entryRoadPoint.v };
  const p3 = { u: stop.stopPoint.u, v: stop.stopPoint.v };
  const alongDist = Math.abs(
    stop.streetAxis === 'u' ? p3.v - p0.v : p3.u - p0.u
  );
  const handle = Math.max(8, alongDist * 0.48);

  const p1 = { u: p0.u + dir.du * handle, v: p0.v + dir.dv * handle };
  const p2 = { u: p3.u - dir.du * handle, v: p3.v - dir.dv * handle };
  return sampleCubicIsoCurve(p0, p1, p2, p3, 9);
}

/**
 * Smooth cubic S-curve from the recessed bay (`stopPoint`) merging back onto the right travel lane (`exitMergePoint`).
 */
function buildBayExitPoints(stop: BusStopSpec): Point[] {
  const dir = getStopDirectionIso(stop);
  const p0 = { u: stop.stopPoint.u, v: stop.stopPoint.v };
  const p3 = { u: stop.exitMergePoint.u, v: stop.exitMergePoint.v };
  const alongDist = Math.abs(
    stop.streetAxis === 'u' ? p3.v - p0.v : p3.u - p0.u
  );
  const handle = Math.max(8, alongDist * 0.48);

  const p1 = { u: p0.u + dir.du * handle, v: p0.v + dir.dv * handle };
  const p2 = { u: p3.u - dir.du * handle, v: p3.v - dir.dv * handle };
  return sampleCubicIsoCurve(p0, p1, p2, p3, 9);
}

/**
 * Builds smooth depot exit maneuver from a Bus Station bay onto al. Dworcowa right lane (v = 19.2, -u).
 */
function buildDepotExitPoints(bay: BusBaySpot): {
  points: Point[];
  roadMergeCenterIso: { u: number; v: number };
} {
  const exitU = (BUS_STATION.exitDriveway.uMin + BUS_STATION.exitDriveway.uMax) * 0.5; // -100
  const laneV = 19.2; // Right-hand bus lane on al. Dworcowa heading -u
  const aisleV = 132;
  const mergeU = exitU - 24; // Smooth right turn finishes at u = -124 on al. Dworcowa

  const isoWaypoints: Array<{ u: number; v: number }> = [
    { u: bay.u, v: bay.v }, // Parked center (v = 80)
    { u: bay.u, v: 112 }, // Clear parked bay cleanly before turning
    { u: bay.u + 16, v: aisleV }, // Smooth transition onto maneuvering aisle
    { u: exitU, v: aisleV }, // Drive along yard aisle to exit driveway
    { u: exitU, v: 54 }, // Top of exit driveway
    { u: exitU, v: 26 }, // Curb line at al. Dworcowa
    { u: exitU - 8, v: laneV }, // Right turn onto al. Dworcowa right lane (-u)
    { u: mergeU, v: laneV },
  ];

  const rawPts = isoWaypoints.map((w) => isoToCanvas(w.u, w.v));
  return {
    points: smoothPolylineCorners(rawPts, 9, 4),
    roadMergeCenterIso: { u: mergeU, v: 0 },
  };
}

/**
 * Builds smooth depot return maneuver from al. Dworcowa right lane (v = 19.2, -u) into entry driveway and bay.
 * Ends inside `bay` facing `-v`.
 */
function buildDepotReturnPoints(bay: BusBaySpot): {
  points: Point[];
  roadApproachCenterIso: { u: number; v: number };
} {
  const entryU = (BUS_STATION.entryDriveway.uMin + BUS_STATION.entryDriveway.uMax) * 0.5; // -282
  const laneV = 19.2;
  const aisleV = 132;
  const approachU = entryU + 24; // Approach along -u from u = -258

  const isoWaypoints: Array<{ u: number; v: number }> = [
    { u: approachU, v: laneV },
    { u: entryU + 6, v: laneV },
    { u: entryU, v: 26 },
    { u: entryU, v: 54 },
    { u: entryU, v: aisleV },
    { u: bay.u, v: aisleV },
    { u: bay.u, v: 106 },
    { u: bay.u, v: bay.v }, // Parked center (v = 80), heading -v
  ];

  const rawPts = isoWaypoints.map((w) => isoToCanvas(w.u, w.v));
  return {
    points: smoothPolylineCorners(rawPts, 9, 4),
    roadApproachCenterIso: { u: approachU, v: 0 },
  };
}

/**
 * Splits all stops in `BUS_STOPS` into two balanced, non-empty loops for Lines 101 and 102
 * so that every stop on the map is reliably served.
 */
function assignStopsToBusLines(allStops: readonly BusStopSpec[]): [BusStopSpec[], BusStopSpec[]] {
  if (allStops.length === 0) return [[], []];
  if (allStops.length === 1) return [[allStops[0]], [allStops[0]]];

  const line101: BusStopSpec[] = [];
  const line102: BusStopSpec[] = [];
  const unassigned: BusStopSpec[] = [];

  for (const tag of LINE_101_PREFERRED_TAGS) {
    const found = allStops.find((s) => s.landmarkTag === tag);
    if (found && !line101.includes(found)) line101.push(found);
  }
  for (const tag of LINE_102_PREFERRED_TAGS) {
    const found = allStops.find((s) => s.landmarkTag === tag);
    if (found && !line101.includes(found) && !line102.includes(found)) {
      line102.push(found);
    }
  }
  for (let i = 0; i < allStops.length; i++) {
    const s = allStops[i];
    if (!line101.includes(s) && !line102.includes(s)) {
      unassigned.push(s);
    }
  }

  for (let i = 0; i < unassigned.length; i++) {
    if (line101.length <= line102.length) {
      line101.push(unassigned[i]);
    } else {
      line102.push(unassigned[i]);
    }
  }

  // Rebalance if either line ended up empty
  while (line101.length === 0 && line102.length > 1) {
    line101.push(line102.pop()!);
  }
  while (line102.length === 0 && line101.length > 1) {
    line102.push(line101.pop()!);
  }

  return [line101, line102];
}

function getPermutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  if (items.length > 4) return [items.slice()]; // Avoid factorial blowup if custom stop count is large
  const result: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    const sub = getPermutations(rest);
    for (let j = 0; j < sub.length; j++) {
      result.push([items[i], ...sub[j]]);
    }
  }
  return result;
}

/**
 * Builds the complete closed-loop route (depot exit -> ordered stops with bay maneuvers -> depot return)
 * choosing the shortest-distance permutation of the line's stops to minimize backtracking.
 */
function buildClosedLoopForBus(
  graph: RoadGraph,
  bay: BusBaySpot,
  rawStops: BusStopSpec[]
): { stops: BusStopSpec[]; legs: CityBusRouteLeg[] } {
  const { nodeMap, adj } = buildGraphAdjacency(graph);
  const depotExit = buildDepotExitPoints(bay);
  const depotReturn = buildDepotReturnPoints(bay);

  const depotExitAnchor = findDirectedAnchor(
    graph,
    nodeMap,
    depotExit.roadMergeCenterIso,
    { du: -1, dv: 0 }
  );
  const depotReturnAnchor = findDirectedAnchor(
    graph,
    nodeMap,
    depotReturn.roadApproachCenterIso,
    { du: -1, dv: 0 }
  );

  if (!depotExitAnchor || !depotReturnAnchor || rawStops.length === 0) {
    return { stops: rawStops, legs: [] };
  }

  // Precompute anchors for each stop
  const stopAnchors = new Map<
    string,
    { entryAnchor: DirectedAnchor; exitAnchor: DirectedAnchor }
  >();
  const validStops: BusStopSpec[] = [];
  for (let i = 0; i < rawStops.length; i++) {
    const stop = rawStops[i];
    const dir = getStopDirectionIso(stop);
    const entryAnchor = findDirectedAnchor(
      graph,
      nodeMap,
      getStopRoadCenterIso(stop, stop.entryRoadPoint),
      dir
    );
    const exitAnchor = findDirectedAnchor(
      graph,
      nodeMap,
      getStopRoadCenterIso(stop, stop.exitMergePoint),
      dir
    );
    if (entryAnchor && exitAnchor) {
      stopAnchors.set(stop.id, { entryAnchor, exitAnchor });
      validStops.push(stop);
    }
  }

  if (validStops.length === 0) {
    return { stops: [], legs: [] };
  }

  // Memoize pairwise directed road segments so evaluating stop permutations is instantaneous
  const segmentCache = new Map<string, Point[] | null>();
  const getCachedRoad = (
    cacheKey: string,
    fromAnchor: DirectedAnchor,
    toAnchor: DirectedAnchor
  ): Point[] | null => {
    if (segmentCache.has(cacheKey)) {
      return segmentCache.get(cacheKey) ?? null;
    }
    const pts = findDirectedRoadPath(nodeMap, adj, fromAnchor, toAnchor);
    segmentCache.set(cacheKey, pts);
    return pts;
  };

  const pathLength = (pts: Point[]): number => {
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += distPt(pts[i], pts[i + 1]);
    }
    return total;
  };

  // Pick the stop ordering that produces the cleanest, shortest road loop
  const perms = getPermutations(validStops);
  let bestOrder = validStops;
  let bestTotalDist = Infinity;

  for (let p = 0; p < perms.length; p++) {
    const order = perms[p];
    let total = 0;
    let ok = true;

    const firstAnchors = stopAnchors.get(order[0].id)!;
    const toFirst = getCachedRoad(
      `depot->${order[0].id}`,
      depotExitAnchor,
      firstAnchors.entryAnchor
    );
    if (!toFirst) {
      ok = false;
    } else {
      total += pathLength(toFirst);
    }

    for (let i = 0; ok && i < order.length - 1; i++) {
      const curr = order[i];
      const next = order[i + 1];
      const seg = getCachedRoad(
        `${curr.id}->${next.id}`,
        stopAnchors.get(curr.id)!.exitAnchor,
        stopAnchors.get(next.id)!.entryAnchor
      );
      if (!seg) {
        ok = false;
      } else {
        total += pathLength(seg);
      }
    }

    if (ok) {
      const last = order[order.length - 1];
      const toDepot = getCachedRoad(
        `${last.id}->depot`,
        stopAnchors.get(last.id)!.exitAnchor,
        depotReturnAnchor
      );
      if (!toDepot) {
        ok = false;
      } else {
        total += pathLength(toDepot);
      }
    }

    if (ok && total < bestTotalDist) {
      bestTotalDist = total;
      bestOrder = order;
    }
  }

  // Assemble the full closed loop of legs
  const legs: CityBusRouteLeg[] = [];
  legs.push(buildRouteLeg('depot_exit', depotExit.points, BUS_MANEUVER_SPEED, null));

  let prevEndPt = depotExit.points[depotExit.points.length - 1];
  let prevAnchor = depotExitAnchor;
  let prevKey = 'depot';

  for (let i = 0; i < bestOrder.length; i++) {
    const stop = bestOrder[i];
    const anchors = stopAnchors.get(stop.id)!;
    const roadPts = getCachedRoad(`${prevKey}->${stop.id}`, prevAnchor, anchors.entryAnchor);

    // Bridge road leg cleanly from previous endpoint to stop.entryRoadPoint
    const combinedRoad: Point[] = [prevEndPt];
    if (roadPts && roadPts.length > 0) {
      // Skip duplicate start/end knots if very close to prevEndPt or entryRoadPoint
      for (let k = 0; k < roadPts.length; k++) {
        const pt = roadPts[k];
        if (k === 0 && distPt(prevEndPt, pt) < 6) continue;
        if (k === roadPts.length - 1 && distPt(pt, stop.entryRoadPoint) < 6) continue;
        combinedRoad.push(pt);
      }
    }
    combinedRoad.push({ x: stop.entryRoadPoint.x, y: stop.entryRoadPoint.y });
    legs.push(
      buildRouteLeg(
        'road',
        smoothPolylineCorners(combinedRoad, 7, 3),
        BUS_CRUISE_SPEED,
        null
      )
    );

    // Recessed bay entry curve -> stopPoint
    const entryPts = buildBayEntryPoints(stop);
    legs.push(buildRouteLeg('entering_bay', entryPts, BUS_MANEUVER_SPEED, stop));

    // Recessed bay exit merge curve -> exitMergePoint
    const exitPts = buildBayExitPoints(stop);
    legs.push(buildRouteLeg('exiting_bay', exitPts, BUS_MANEUVER_SPEED, stop));

    prevEndPt = exitPts[exitPts.length - 1];
    prevAnchor = anchors.exitAnchor;
    prevKey = stop.id;
  }

  // Final road leg back to BUS_STATION entry driveway
  const backRoadPts = getCachedRoad(`${prevKey}->depot`, prevAnchor, depotReturnAnchor);
  const depotReturnStart = depotReturn.points[0];
  const finalRoad: Point[] = [prevEndPt];
  if (backRoadPts && backRoadPts.length > 0) {
    for (let k = 0; k < backRoadPts.length; k++) {
      const pt = backRoadPts[k];
      if (k === 0 && distPt(prevEndPt, pt) < 6) continue;
      if (k === backRoadPts.length - 1 && distPt(pt, depotReturnStart) < 6) continue;
      finalRoad.push(pt);
    }
  }
  finalRoad.push(depotReturnStart);
  legs.push(
    buildRouteLeg(
      'road',
      smoothPolylineCorners(finalRoad, 7, 3),
      BUS_CRUISE_SPEED,
      null
    )
  );

  // Depot entry maneuver back into the bus's assigned bay
  legs.push(buildRouteLeg('depot_return', depotReturn.points, BUS_MANEUVER_SPEED, null));

  return { stops: bestOrder, legs };
}

/**
 * Computes the parked facing angle (-v direction in isometric canvas space: dx = -1, dy = +0.5).
 */
const PARKED_BAY_FACING_ANGLE = Math.atan2(0.5, -1);

function syncBusSpatialState(bus: CityBusEntity, x: number, y: number, angle: number): void {
  bus.x = x;
  bus.y = y;
  bus.angle = angle;
  const bounds = computeBusIsoBounds(x, y, angle);
  bus.u = bounds.u;
  bus.v = bounds.v;
  bus.uMin = bounds.uMin;
  bus.uMax = bounds.uMax;
  bus.vMin = bounds.vMin;
  bus.vMax = bounds.vMax;
}

function parkBusAtDepot(bus: CityBusEntity): void {
  bus.phase = 'parked_depot';
  bus.legIndex = 0;
  bus.legDist = 0;
  bus.speed = 0;
  bus.dwellTimer = 0;
  bus.mergeWaitTimer = 0;
  bus.depotLayoverTimer = 0;
  bus.leftBlinker = false;
  bus.leftBlinkerLit = false;
  bus.isStopped = true;
  bus.inService = false;
  bus.currentStopId = null;
  syncBusSpatialState(bus, bus.bay.x, bus.bay.y, PARKED_BAY_FACING_ANGLE);
}

/**
 * Places a bus directly along one of its road legs (used for overview panorama & mid-day spawns).
 */
function placeBusAlongRouteFraction(bus: CityBusEntity, targetFraction: number): void {
  if (bus.legs.length === 0) {
    parkBusAtDepot(bus);
    return;
  }

  let totalRoadLen = 0;
  for (let i = 0; i < bus.legs.length; i++) {
    if (bus.legs[i].kind === 'road') {
      totalRoadLen += bus.legs[i].totalLength;
    }
  }
  if (totalRoadLen <= 1) {
    parkBusAtDepot(bus);
    return;
  }

  const targetDist = clamp(targetFraction, 0.08, 0.92) * totalRoadLen;
  let acc = 0;
  for (let i = 0; i < bus.legs.length; i++) {
    const leg = bus.legs[i];
    if (leg.kind !== 'road') continue;
    if (acc + leg.totalLength >= targetDist || i === bus.legs.length - 1) {
      const localDist = clamp(targetDist - acc, 0, leg.totalLength);
      const sample = sampleLegAtDistance(leg, localDist);
      bus.legIndex = i;
      bus.legDist = localDist;
      bus.phase = 'driving';
      bus.speed = leg.speedLimit;
      bus.dwellTimer = 0;
      bus.mergeWaitTimer = 0;
      bus.depotLayoverTimer = 0;
      bus.leftBlinker = false;
      bus.leftBlinkerLit = false;
      bus.isStopped = false;
      bus.inService = true;
      bus.currentStopId = null;
      syncBusSpatialState(bus, sample.x, sample.y, sample.angle);
      return;
    }
    acc += leg.totalLength;
  }
}

function getMinuteOfDay(gameMinutes: number): number {
  const m = gameMinutes % 1440;
  return m < 0 ? m + 1440 : m;
}

function isBusHardNightWindow(minuteOfDay: number): boolean {
  return minuteOfDay >= BUS_NIGHT_HARD_START_MINUTE && minuteOfDay < BUS_LINE_101_DEPART_MINUTE;
}

function shouldBusStartNewLoop(bus: CityBusEntity, minuteOfDay: number): boolean {
  return minuteOfDay >= bus.departMinuteOfDay && minuteOfDay < BUS_NIGHT_STOP_MINUTE;
}

function isAdjacentLaneBlockedForStop(
  stop: BusStopSpec,
  selfBusId: string,
  allBuses: readonly CityBusEntity[],
  activeCouriers: readonly BusTrafficVehicleObstacle[]
): boolean {
  const zone = stop.adjacentLaneClearanceZone;
  const uMin = zone.uMin - BUS_CLEARANCE_MARGIN_ISO;
  const uMax = zone.uMax + BUS_CLEARANCE_MARGIN_ISO;
  const vMin = zone.vMin - BUS_CLEARANCE_MARGIN_ISO;
  const vMax = zone.vMax + BUS_CLEARANCE_MARGIN_ISO;

  for (let i = 0; i < activeCouriers.length; i++) {
    const c = activeCouriers[i];
    if (c.isOffLane) continue;
    const iso = canvasToIso(c.x, c.y);
    if (iso.u >= uMin && iso.u <= uMax && iso.v >= vMin && iso.v <= vMax) {
      return true;
    }
  }

  for (let i = 0; i < allBuses.length; i++) {
    const other = allBuses[i];
    if (other.id === selfBusId) continue;
    if (
      other.phase === 'parked_depot' ||
      other.phase === 'dwelling_stop' ||
      other.phase === 'waiting_merge'
    ) {
      continue;
    }
    if (other.u >= uMin && other.u <= uMax && other.v >= vMin && other.v <= vMax) {
      return true;
    }
  }

  return false;
}

function computeFollowingSpeedFactor(
  bus: CityBusEntity,
  allBuses: readonly CityBusEntity[],
  activeCouriers: readonly BusTrafficVehicleObstacle[]
): number {
  if (bus.phase !== 'driving') return 1;

  const fwdX = Math.cos(bus.angle);
  const fwdY = Math.sin(bus.angle);
  let minFactor = 1;

  const checkVehicle = (vx: number, vy: number, vAngle: number) => {
    const dx = vx - bus.x;
    const dy = vy - bus.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 1 || dist >= BUS_FOLLOW_DIST) return;

    const fwdProj = (dx * fwdX + dy * fwdY) / dist;
    if (fwdProj < 0.72) return;

    const lateral = Math.abs(-dx * fwdY + dy * fwdX);
    if (lateral > BUS_FOLLOW_LATERAL_TOL) return;

    const headingDot = fwdX * Math.cos(vAngle) + fwdY * Math.sin(vAngle);
    if (headingDot < 0.65) return;

    const factor = clamp(
      (dist - BUS_FOLLOW_STOP_DIST) / (BUS_FOLLOW_DIST - BUS_FOLLOW_STOP_DIST),
      0,
      1
    );
    if (factor < minFactor) {
      minFactor = factor;
    }
  };

  for (let i = 0; i < activeCouriers.length; i++) {
    const c = activeCouriers[i];
    if (c.isOffLane) continue;
    checkVehicle(c.x, c.y, c.angle);
  }

  for (let i = 0; i < allBuses.length; i++) {
    const other = allBuses[i];
    if (other.id === bus.id) continue;
    if (
      other.phase === 'parked_depot' ||
      other.phase === 'dwelling_stop' ||
      other.phase === 'waiting_merge' ||
      other.phase === 'entering_bay'
    ) {
      continue;
    }
    checkVehicle(other.x, other.y, other.angle);
  }

  return minFactor;
}

export function createInitialCityBusFleet(
  graph: RoadGraph,
  opts?: { overviewMode?: boolean; gameMinutes?: number }
): CityBusFleetState {
  const [stops101, stops102] = assignStopsToBusLines(BUS_STOPS);
  const bay101 = BUS_STATION.busBays[1] ?? BUS_STATION.busBays[0];
  const bay102 = BUS_STATION.busBays[4] ?? BUS_STATION.busBays[BUS_STATION.busBays.length - 1];

  const createBus = (
    id: string,
    lineNumber: CityBusLineNumber,
    bay: BusBaySpot,
    assignedStops: BusStopSpec[],
    departMinuteOfDay: number
  ): CityBusEntity => {
    const built = buildClosedLoopForBus(graph, bay, assignedStops);
    const bounds = computeBusIsoBounds(bay.x, bay.y, PARKED_BAY_FACING_ANGLE);
    return {
      id,
      lineNumber,
      bay,
      stops: built.stops,
      legs: built.legs,
      legIndex: 0,
      legDist: 0,
      phase: 'parked_depot',
      dwellTimer: 0,
      mergeWaitTimer: 0,
      depotLayoverTimer: 0,
      x: bay.x,
      y: bay.y,
      u: bounds.u,
      v: bounds.v,
      uMin: bounds.uMin,
      uMax: bounds.uMax,
      vMin: bounds.vMin,
      vMax: bounds.vMax,
      angle: PARKED_BAY_FACING_ANGLE,
      speed: 0,
      wheelPhase: 0,
      leftBlinker: false,
      leftBlinkerLit: false,
      isStopped: true,
      inService: false,
      currentStopId: null,
      departMinuteOfDay,
    };
  };

  const bus101 = createBus(
    'city_bus_101',
    '101',
    bay101,
    stops101,
    BUS_LINE_101_DEPART_MINUTE
  );
  const bus102 = createBus(
    'city_bus_102',
    '102',
    bay102,
    stops102,
    BUS_LINE_102_DEPART_MINUTE
  );

  const fleet: CityBusFleetState = {
    buses: [bus101, bus102],
    graphRef: graph,
    lastGameMinutes: typeof opts?.gameMinutes === 'number' ? opts.gameMinutes : null,
    overviewInitialized: false,
  };

  if (opts?.overviewMode) {
    placeBusAlongRouteFraction(bus101, 0.27);
    placeBusAlongRouteFraction(bus102, 0.66);
    fleet.overviewInitialized = true;
  } else if (typeof opts?.gameMinutes === 'number') {
    const mod = getMinuteOfDay(opts.gameMinutes);
    if (!isBusHardNightWindow(mod) && mod >= BUS_LINE_102_DEPART_MINUTE && mod < BUS_NIGHT_STOP_MINUTE) {
      placeBusAlongRouteFraction(bus101, 0.24);
      placeBusAlongRouteFraction(bus102, 0.62);
    } else {
      parkBusAtDepot(bus101);
      parkBusAtDepot(bus102);
    }
  }

  return fleet;
}

export function rebuildCityBusRoutes(fleet: CityBusFleetState, graph: RoadGraph): void {
  if (fleet.graphRef === graph) return;
  fleet.graphRef = graph;
  const [stops101, stops102] = assignStopsToBusLines(BUS_STOPS);

  for (let i = 0; i < fleet.buses.length; i++) {
    const bus = fleet.buses[i];
    const assigned = bus.lineNumber === '101' ? stops101 : stops102;
    const built = buildClosedLoopForBus(graph, bus.bay, assigned);
    bus.stops = built.stops;
    bus.legs = built.legs;

    if (bus.phase === 'parked_depot' || bus.legs.length === 0) {
      parkBusAtDepot(bus);
    } else {
      placeBusAlongRouteFraction(bus, bus.lineNumber === '101' ? 0.27 : 0.66);
    }
  }
}

export function stepCityBusFleet(
  fleet: CityBusFleetState,
  graph: RoadGraph,
  simDt: number,
  gameMinutes: number,
  activeCouriers: readonly BusTrafficVehicleObstacle[],
  overviewMode: boolean,
  elapsedSec: number
): void {
  if (fleet.graphRef !== graph) {
    rebuildCityBusRoutes(fleet, graph);
  }

  if (overviewMode) {
    if (!fleet.overviewInitialized) {
      if (fleet.buses[0]) placeBusAlongRouteFraction(fleet.buses[0], 0.27);
      if (fleet.buses[1]) placeBusAlongRouteFraction(fleet.buses[1], 0.66);
      fleet.overviewInitialized = true;
    }
    return;
  }

  const minuteOfDay = getMinuteOfDay(gameMinutes);
  const blinkerPulseOn = Math.floor(elapsedSec * BUS_BLINK_HZ * 2) % 2 === 0;

  // Handle abrupt clock jumps (e.g., sleep skip night or save load)
  if (fleet.lastGameMinutes !== null && Math.abs(gameMinutes - fleet.lastGameMinutes) > 25) {
    if (isBusHardNightWindow(minuteOfDay)) {
      for (let i = 0; i < fleet.buses.length; i++) {
        parkBusAtDepot(fleet.buses[i]);
      }
    } else if (minuteOfDay >= BUS_LINE_102_DEPART_MINUTE && minuteOfDay < BUS_NIGHT_STOP_MINUTE) {
      if (fleet.buses[0]?.phase === 'parked_depot') {
        placeBusAlongRouteFraction(fleet.buses[0], 0.24);
      }
      if (fleet.buses[1]?.phase === 'parked_depot') {
        placeBusAlongRouteFraction(fleet.buses[1], 0.62);
      }
    }
  }
  fleet.lastGameMinutes = gameMinutes;

  if (simDt <= 0) {
    for (let i = 0; i < fleet.buses.length; i++) {
      const bus = fleet.buses[i];
      bus.leftBlinkerLit = bus.leftBlinker && blinkerPulseOn;
    }
    return;
  }

  for (let i = 0; i < fleet.buses.length; i++) {
    const bus = fleet.buses[i];
    if (bus.legs.length === 0) {
      parkBusAtDepot(bus);
      continue;
    }

    // Hard night window 00:30–05:15: ensure buses parked at depot stay asleep
    if (bus.phase === 'parked_depot') {
      bus.leftBlinker = false;
      bus.leftBlinkerLit = false;
      bus.isStopped = true;
      bus.speed = 0;

      if (shouldBusStartNewLoop(bus, minuteOfDay)) {
        if (bus.depotLayoverTimer > 0) {
          bus.depotLayoverTimer = Math.max(0, bus.depotLayoverTimer - simDt);
        }
        if (bus.depotLayoverTimer <= 0) {
          // Start a fresh loop out of the Bus Station bay
          bus.legIndex = 0;
          bus.legDist = 0;
          bus.phase = 'driving';
          bus.inService = true;
          bus.isStopped = false;
          bus.currentStopId = null;
        }
      } else {
        bus.inService = false;
      }
      continue;
    }

    // Dwelling inside recessed bus bay (5.5s sim time, well clear of the adjacent travel lane)
    if (bus.phase === 'dwelling_stop') {
      bus.speed = 0;
      bus.isStopped = true;
      bus.leftBlinker = false;
      bus.leftBlinkerLit = false;
      bus.dwellTimer += simDt;
      if (bus.dwellTimer >= BUS_STOP_DWELL_SEC) {
        bus.phase = 'waiting_merge';
        bus.mergeWaitTimer = 0;
        bus.leftBlinker = true;
        bus.leftBlinkerLit = blinkerPulseOn;
      }
      continue;
    }

    // Yield check before merging out of the recessed bay onto the right lane
    if (bus.phase === 'waiting_merge') {
      bus.speed = 0;
      bus.isStopped = true;
      bus.leftBlinker = true;
      bus.leftBlinkerLit = blinkerPulseOn;
      bus.mergeWaitTimer += simDt;

      const nextLeg = bus.legs[bus.legIndex];
      const stop = nextLeg?.stop ?? null;
      const laneBlocked =
        stop !== null &&
        isAdjacentLaneBlockedForStop(stop, bus.id, fleet.buses, activeCouriers);

      if (!laneBlocked || bus.mergeWaitTimer >= BUS_MERGE_MAX_WAIT_SEC) {
        bus.phase = 'exiting_bay';
        bus.isStopped = false;
      }
      continue;
    }

    // Active motion along current route leg (`driving`, `entering_bay`, `exiting_bay`)
    const leg = bus.legs[bus.legIndex];
    if (!leg) {
      parkBusAtDepot(bus);
      continue;
    }

    const followFactor = computeFollowingSpeedFactor(bus, fleet.buses, activeCouriers);
    const cornerSpeedCap = computeBusCornerSpeedCap(leg, bus.legDist, bus.u, bus.v);
    const targetSpeed = Math.min(leg.speedLimit, cornerSpeedCap) * followFactor;
    const accelRate = targetSpeed < bus.speed ? 135 : 68;
    const maxDelta = accelRate * simDt;
    if (targetSpeed > bus.speed) {
      bus.speed = Math.min(targetSpeed, bus.speed + maxDelta);
    } else {
      bus.speed = Math.max(targetSpeed, bus.speed - maxDelta);
    }

    const moveDist = bus.speed * simDt;
    bus.legDist += moveDist;
    bus.wheelPhase += moveDist * 0.24;
    bus.isStopped = bus.speed < 1.2;

    if (bus.phase === 'exiting_bay') {
      bus.leftBlinker = true;
      bus.leftBlinkerLit = blinkerPulseOn;
    } else {
      bus.leftBlinker = false;
      bus.leftBlinkerLit = false;
    }

    // Handle reaching end of current leg
    if (bus.legDist >= leg.totalLength) {
      const endSample = sampleLegAtDistance(leg, leg.totalLength);
      const endAngle =
        leg.kind === 'depot_return' ? PARKED_BAY_FACING_ANGLE : endSample.angle;
      syncBusSpatialState(bus, endSample.x, endSample.y, endAngle);

      if (leg.kind === 'entering_bay' && leg.stop) {
        // Arrived deep inside recessed bus bay -> start stop dwell
        bus.legIndex = (bus.legIndex + 1) % bus.legs.length;
        bus.legDist = 0;
        bus.phase = 'dwelling_stop';
        bus.dwellTimer = 0;
        bus.speed = 0;
        bus.isStopped = true;
        bus.currentStopId = leg.stop.id;
        continue;
      }

      if (leg.kind === 'depot_return') {
        // Returned safely to assigned bay at Dworzec Autobusowy
        parkBusAtDepot(bus);
        if (shouldBusStartNewLoop(bus, minuteOfDay)) {
          bus.depotLayoverTimer = BUS_DEPOT_DAY_LAYOVER_SEC;
        }
        continue;
      }

      // Advance smoothly to next leg
      const overflow = bus.legDist - leg.totalLength;
      bus.legIndex = (bus.legIndex + 1) % bus.legs.length;
      const nextLeg = bus.legs[bus.legIndex];
      bus.legDist = Math.min(overflow, nextLeg.totalLength * 0.5);

      if (nextLeg.kind === 'entering_bay') {
        bus.phase = 'entering_bay';
        bus.currentStopId = nextLeg.stop?.id ?? null;
        bus.leftBlinker = false;
        bus.leftBlinkerLit = false;
      } else {
        bus.phase = 'driving';
        bus.currentStopId = null;
        bus.leftBlinker = false;
        bus.leftBlinkerLit = false;
      }

      const nextSample = sampleLegAtDistance(nextLeg, bus.legDist);
      const nextLookAngle = computeBusLookAheadAngle(nextLeg, bus.legDist, nextSample.angle);
      const smoothAngle = lerpAngle(bus.angle, nextLookAngle, Math.min(1, simDt * 12));
      syncBusSpatialState(bus, nextSample.x, nextSample.y, smoothAngle);
    } else {
      const sample = sampleLegAtDistance(leg, bus.legDist);
      const lookAngle = computeBusLookAheadAngle(leg, bus.legDist, sample.angle);
      const smoothAngle = lerpAngle(bus.angle, lookAngle, Math.min(1, simDt * 12));
      syncBusSpatialState(bus, sample.x, sample.y, smoothAngle);
    }
  }
}
