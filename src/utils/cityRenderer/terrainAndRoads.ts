import type { RoadGraph } from '../../types/roadGraph';
import { translateStreetName } from '../../i18n/translations';
import type { SupportedLanguage } from '../settingsSystem';
import {
  PROCEDURAL_BUILDINGS,
  PROCEDURAL_BUS_STOPS,
  type BusStopSpec,
  type DeliveryZone,
  type GarageDrivewaySpec,
  type HouseYardFence,
  type MarketSquareLayoutSpec,
  type ParcelLockerSlot,
  type ParkLayoutSpec,
  type ParkingLot,
  type PlaygroundSquareSpec,
  type SchoolSportsGroundSpec,
  type ServiceFacilitySpec,
  type CafeTerraceSpec,
  type UrbanPlazaSpec,
  computeParkingLayout,
} from '../buildings';
import {
  ALL_STREETS,
  AVENUE_SIDEWALK_WIDTH,
  BASE_DEPOT,
  CITY_QUARTERS,
  CONCRETE_PLOTS,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  MAP_HEIGHT,
  MAP_WIDTH,
  RESIDENTIAL_ACCESS_ROADS,
  ROUNDABOUTS,
  U_STREETS,
  V_STREETS,
  type BaseDepotSpec,
  type BusStationSpec,
  type ConcretePlot,
  type IntersectionInfo,
  type ResidentialAccessRoad,
  type RoundaboutSpec,
  type StreetSpec,
  getAllIntersections,
  getRoundaboutAt,
  isPointInsideMap,
  isoToCanvas,
  rectOverlapsActiveStreet,
  rectOverlapsRoundabout,
  streetCoversValue,
} from '../cityMap';
import {
  PARKING_GROUND_STYLE,
  computeParkingLotPerimeterSegments,
  computeRectPerimeterWithGaps,
  groupContiguousStallRuns,
} from '../parkingLayout';
import type { ParkingNavNetwork } from '../parkingNavigation';
import { drawBaseYardMarkings } from './baseRenderer';
import {
  GROUND_PALETTE,
  STATIC_GRID_INV_SCALE,
  VIEWPORT_CAMERA_POS_EPSILON,
  VIEWPORT_CAMERA_ZOOM_EPSILON,
  drawHazardFrameBorder,
  drawHazardStripeRect,
  mulberry32,
  strokeContourSegments,
} from './helpers';
import type {
  ClampedDrawImageRect,
  GrassTuft,
  MeadowPatch,
  StaticGroundBuffer,
  StreetLabelPlacement,
  ViewportGroundCache,
  ViewportGroundUpdateParams,
  WorldViewBounds,
} from './types';

export type { StreetLabelPlacement };

export const INTERSECTIONS: IntersectionInfo[] = getAllIntersections();

function isIsoPointOnConcretePlot(u: number, v: number, margin = 4): boolean {
  for (let i = 0; i < CONCRETE_PLOTS.length; i++) {
    const p = CONCRETE_PLOTS[i];
    if (
      u >= p.uMin - margin &&
      u <= p.uMax + margin &&
      v >= p.vMin - margin &&
      v <= p.vMax + margin
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministically generates soft large-scale tonal meadow patches across the map
 * to enrich the base grass pattern without introducing hard edges or repetition.
 */
function buildMeadowPatches(): MeadowPatch[] {
  const rand = mulberry32(418273);
  const patches: MeadowPatch[] = [];
  const count = 95;

  for (let i = 0; i < count; i++) {
    const x = rand() * MAP_WIDTH;
    const y = rand() * MAP_HEIGHT;
    const rx = 55 + rand() * 95;
    const ry = rx * (0.44 + rand() * 0.18);
    const rotation = (rand() - 0.5) * 0.5;
    const isLight = rand() > 0.48;
    patches.push({
      x,
      y,
      rx,
      ry,
      rotation,
      color: isLight ? GROUND_PALETTE.grassPatchLight : GROUND_PALETTE.grassPatchDark,
      alpha: 0.24 + rand() * 0.14,
    });
  }
  return patches;
}

/**
 * Deterministically scatters small stylized 2–3-blade grass tufts (#3d611e) on
 * residential yards, park lawns, and open green map edges (strictly avoiding
 * concrete quarters, roadways, sidewalks, and roundabouts).
 */
function buildGrassTufts(): GrassTuft[] {
  const rand = mulberry32(773921);
  const tufts: GrassTuft[] = [];

  const tryAddTuftAtIso = (u: number, v: number) => {
    const pt = isoToCanvas(u, v);
    if (!isPointInsideMap(pt, 10)) return;
    if (isIsoPointOnConcretePlot(u, v, 6)) return;
    if (rectOverlapsActiveStreet(u - 5, u + 5, v - 5, v + 5)) return;
    if (rectOverlapsRoundabout(u - 5, u + 5, v - 5, v + 5, 6)) return;

    tufts.push({
      x: Math.round(pt.x * 10) / 10,
      y: Math.round(pt.y * 10) / 10,
      scale: 0.82 + rand() * 0.42,
      blades: rand() < 0.42 ? 2 : 3,
      lean: (rand() - 0.5) * 1.4,
    });
  };

  // 1. Lively clusters across all residential house quarters & open green parks
  for (const q of CITY_QUARTERS) {
    if (q.kind !== 'houses' && q.kind !== 'park') continue;
    const step = q.kind === 'park' ? 28 : 34;
    for (let u = q.uMin + 10; u <= q.uMax - 10; u += step) {
      for (let v = q.vMin + 10; v <= q.vMax - 10; v += step) {
        if (rand() > (q.kind === 'park' ? 0.68 : 0.56)) continue;
        const ju = u + (rand() - 0.5) * (step * 0.72);
        const jv = v + (rand() - 0.5) * (step * 0.72);
        tryAddTuftAtIso(ju, jv);
      }
    }
  }

  // 2. Sparse tufts across outer grassy map corners outside defined quarters
  const stepX = 76;
  const stepY = 58;
  for (let y = 18; y < MAP_HEIGHT - 18; y += stepY) {
    for (let x = 18; x < MAP_WIDTH - 18; x += stepX) {
      if (rand() > 0.36) continue;
      const px = x + (rand() - 0.5) * 44;
      const py = y + (rand() - 0.5) * 34;
      const dx = px - ISO_ORIGIN_X;
      const dy = py - ISO_ORIGIN_Y;
      const u = dx * 0.5 + dy;
      const v = dx * 0.5 - dy;
      // Avoid duplicating tufts inside quarters already populated above
      const inPopulatedQuarter = CITY_QUARTERS.some(
        (q) =>
          (q.kind === 'houses' || q.kind === 'park') &&
          u >= q.uMin &&
          u <= q.uMax &&
          v >= q.vMin &&
          v <= q.vMax
      );
      if (inPopulatedQuarter) continue;
      tryAddTuftAtIso(u, v);
    }
  }

  return tufts;
}

export const MEADOW_PATCHES: MeadowPatch[] = buildMeadowPatches();
export const GRASS_TUFTS: GrassTuft[] = buildGrassTufts();

export function drawGrassTuft(ctx: CanvasRenderingContext2D, tuft: GrassTuft) {
  const { x, y, scale, blades, lean } = tuft;
  const h = 4.5 * scale;
  const spread = 3.2 * scale;

  // Soft ground base accent
  ctx.fillStyle = 'rgba(42, 68, 20, 0.24)';
  ctx.beginPath();
  ctx.ellipse(x, y + 0.6 * scale, 2.8 * scale, 1.0 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = GROUND_PALETTE.grassTuft;
  ctx.lineWidth = 1.25 * scale;
  ctx.lineCap = 'round';
  ctx.beginPath();

  // Left curving blade
  ctx.moveTo(x - 0.5 * scale, y);
  ctx.quadraticCurveTo(
    x - spread * 0.75 + lean * 0.4,
    y - h * 0.58,
    x - spread + lean * 0.6,
    y - h * 0.88
  );

  // Right curving blade
  ctx.moveTo(x + 0.5 * scale, y);
  ctx.quadraticCurveTo(
    x + spread * 0.72 + lean * 0.4,
    y - h * 0.55,
    x + spread * 0.96 + lean * 0.6,
    y - h * 0.84
  );

  // Optional central taller blade for 3-blade tufts
  if (blades === 3) {
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + lean * 0.35,
      y - h * 0.65,
      x + lean * 0.9,
      y - h * 1.12
    );
  }

  ctx.stroke();
}

export function drawConcretePlot(
  ctx: CanvasRenderingContext2D,
  plot: ConcretePlot,
  concreteFill: CanvasPattern | string,
  baseDepot: BaseDepotSpec
) {
  const w = plot.uMax - plot.uMin;
  const h = plot.vMax - plot.vMin;

  // Smooth warm urban architectural concrete slab spanning all the way to the sidewalk edge
  ctx.fillStyle = concreteFill;
  ctx.fillRect(plot.uMin, plot.vMin, w, h);

  ctx.save();
  // Soft inner curb shadow along the outer edges of the quarter
  if (w > 8 && h > 8) {
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.08)';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(plot.uMin + 2.25, plot.vMin + 2.25, w - 4.5, h - 4.5);
  }

  // Subtle light pavement highlight seam just inside the boundary
  ctx.strokeStyle = 'rgba(255, 252, 245, 0.42)';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(plot.uMin + 1.6, plot.vMin + 1.6, w - 3.2, h - 3.2);

  // Sharp dark ink contour framing the concrete plot / BAZA yard
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = plot.isBaseYard ? 2.0 : 1.65;
  ctx.strokeRect(plot.uMin + 0.5, plot.vMin + 0.5, w - 1, h - 1);

  // Special logistics yard markings on the BAZA plot
  if (plot.isBaseYard) {
    drawBaseYardMarkings(ctx, baseDepot);
  }

  ctx.restore();
}

/**
 * Draws a sharp stylized isometric parking lot (warm curb, dark ink contour with open
 * driveway mouth, deep slate-graphite asphalt, and crisp white stall lines) in (u, v) space.
 */
export function drawParkingLot(
  ctx: CanvasRenderingContext2D,
  lot: ParkingLot,
  asphaltFill: CanvasPattern | string
) {
  const uW = lot.uMax - lot.uMin;
  const vW = lot.vMax - lot.vMin;
  if (uW < 30 || vW < 30) return;

  ctx.save();

  // 1. Warm curb frame around parking tarmac
  ctx.fillStyle = PARKING_GROUND_STYLE.curbFill;
  ctx.fillRect(lot.uMin - 2.2, lot.vMin - 2.2, uW + 4.4, vW + 4.4);

  // 2. Subtle curb-drop shadow rim inside parking perimeter
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.fillRect(lot.uMin, lot.vMin, uW, vW);

  // 3. Deep slate-graphite parking asphalt surface
  ctx.fillStyle = asphaltFill;
  ctx.fillRect(lot.uMin + 1.4, lot.vMin + 1.4, uW - 2.8, vW - 2.8);

  // 4. Sharp dark ink contours along both inner asphalt edge and outer curb edge (open at driveway mouth)
  const innerSegments = computeParkingLotPerimeterSegments(lot, 0);
  const outerSegments = computeParkingLotPerimeterSegments(lot, 2.2);
  strokeContourSegments(ctx, innerSegments, PARKING_GROUND_STYLE.inkDark, 1.55);
  strokeContourSegments(ctx, outerSegments, PARKING_GROUND_STYLE.inkOutline, 1.85);

  // 5. Crisp pure white isometric parking stall markings computed from shared layout
  const layout = computeParkingLayout(lot);

  ctx.strokeStyle = PARKING_GROUND_STYLE.stallLine;
  ctx.lineWidth = 1.55;
  ctx.lineCap = 'square';
  ctx.beginPath();

  const drawStallRow = (
    backCoord: number,
    openCoord: number,
    stalls: Array<{ start: number; end: number }>
  ) => {
    const runs = groupContiguousStallRuns(stalls);
    for (const run of runs) {
      if (layout.stallAxis === 'u') {
        ctx.moveTo(run.start, backCoord);
        ctx.lineTo(run.end, backCoord);
        for (let i = run.startIndex; i <= run.endIndex; i++) {
          const s = stalls[i];
          ctx.moveTo(s.start, backCoord);
          ctx.lineTo(s.start, openCoord);
        }
        ctx.moveTo(run.end, backCoord);
        ctx.lineTo(run.end, openCoord);
      } else {
        ctx.moveTo(backCoord, run.start);
        ctx.lineTo(backCoord, run.end);
        for (let i = run.startIndex; i <= run.endIndex; i++) {
          const s = stalls[i];
          ctx.moveTo(backCoord, s.start);
          ctx.lineTo(openCoord, s.start);
        }
        ctx.moveTo(backCoord, run.end);
        ctx.lineTo(openCoord, run.end);
      }
    }
  };

  for (const row of layout.outerRows) {
    drawStallRow(row.backCoord, row.openCoord, row.stalls);
  }

  ctx.stroke();

  // 6. Central back-to-back double-row island on larger parking lots
  if (layout.centerIsland) {
    const ci = layout.centerIsland;

    ctx.fillStyle = PARKING_GROUND_STYLE.islandFill;
    ctx.strokeStyle = PARKING_GROUND_STYLE.inkOutline;
    ctx.lineWidth = 1.25;
    if (layout.stallAxis === 'u') {
      ctx.fillRect(ci.alongMin, ci.spineCoord - 1.8, ci.alongMax - ci.alongMin, 3.6);
      ctx.strokeRect(ci.alongMin, ci.spineCoord - 1.8, ci.alongMax - ci.alongMin, 3.6);
    } else {
      ctx.fillRect(ci.spineCoord - 1.8, ci.alongMin, 3.6, ci.alongMax - ci.alongMin);
      ctx.strokeRect(ci.spineCoord - 1.8, ci.alongMin, 3.6, ci.alongMax - ci.alongMin);
    }

    ctx.strokeStyle = PARKING_GROUND_STYLE.stallLine;
    ctx.lineWidth = 1.55;
    ctx.beginPath();
    drawStallRow(ci.spineCoord - 1.8, ci.rowAMin, ci.stalls);
    drawStallRow(ci.spineCoord + 1.8, ci.rowBMax, ci.stalls);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draws the Central Bus Station ground infrastructure in isometric (u, v) coordinates
 * with sharp ink contours, deep slate asphalt, white bus bays, and crisp yellow-graphite stops.
 */
export function drawBusStationSurface(
  ctx: CanvasRenderingContext2D,
  station: BusStationSpec,
  asphaltFill: CanvasPattern | string
) {
  ctx.save();

  // 1. Asphalt bus parking & maneuvering yard
  const yard = station.asphaltYard;
  const yW = yard.uMax - yard.uMin;
  const yH = yard.vMax - yard.vMin;

  // Warm curb frame around the asphalt bus yard
  ctx.fillStyle = PARKING_GROUND_STYLE.curbFill;
  ctx.fillRect(yard.uMin - 2.4, yard.vMin - 2.4, yW + 4.8, yH + 4.8);

  // Subtle curb-step drop shadow + deep slate-graphite asphalt tarmac
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.fillRect(yard.uMin, yard.vMin, yW, yH);

  ctx.fillStyle = asphaltFill;
  ctx.fillRect(yard.uMin + 1.5, yard.vMin + 1.5, yW - 3.0, yH - 3.0);

  // Sharp dark ink contours around yard perimeter (open at separate Entry & Exit driveway mouths)
  const drivewayGaps = [
    {
      side: 'vMin' as const,
      min: station.entryDriveway.uMin,
      max: station.entryDriveway.uMax,
    },
    {
      side: 'vMin' as const,
      min: station.exitDriveway.uMin,
      max: station.exitDriveway.uMax,
    },
  ];
  const innerYardContour = computeRectPerimeterWithGaps(
    yard.uMin,
    yard.uMax,
    yard.vMin,
    yard.vMax,
    drivewayGaps
  );
  const outerYardContour = computeRectPerimeterWithGaps(
    yard.uMin - 2.4,
    yard.uMax + 2.4,
    yard.vMin - 2.4,
    yard.vMax + 2.4,
    drivewayGaps
  );
  strokeContourSegments(ctx, innerYardContour, PARKING_GROUND_STYLE.inkDark, 1.6);
  strokeContourSegments(ctx, outerYardContour, PARKING_GROUND_STYLE.inkOutline, 1.9);

  // 2. 6 oversized bus parking bays (23 x 48) clearly nested between Entry & Exit lanes
  if (station.busBays.length > 0) {
    const first = station.busBays[0];
    const last = station.busBays[station.busBays.length - 1];

    // Subtle darkened tarmac pad under the 6 bus bays
    ctx.fillStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.fillRect(first.uMin, first.vMin, last.uMax - first.uMin, first.vMax - first.vMin);

    // Crisp pure white stall dividers (open toward +v maneuvering aisle)
    ctx.strokeStyle = PARKING_GROUND_STYLE.stallLine;
    ctx.lineWidth = 1.85;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(first.uMin, first.vMin);
    ctx.lineTo(last.uMax, first.vMin);
    for (const bay of station.busBays) {
      ctx.moveTo(bay.uMin, bay.vMin);
      ctx.lineTo(bay.uMin, bay.vMax);
    }
    ctx.moveTo(last.uMax, last.vMin);
    ctx.lineTo(last.uMax, last.vMax);
    ctx.stroke();

    // Crisp yellow-and-graphite wheel-stop hazard strips inside each bus bay
    for (const bay of station.busBays) {
      drawHazardStripeRect(
        ctx,
        bay.uMin + 2.6,
        bay.vMin + 3.0,
        bay.uMax - bay.uMin - 5.2,
        3.2,
        5.5,
        2.5
      );
      ctx.strokeStyle = PARKING_GROUND_STYLE.inkOutline;
      ctx.lineWidth = 0.9;
      ctx.strokeRect(bay.uMin + 2.6, bay.vMin + 3.0, bay.uMax - bay.uMin - 5.2, 3.2);
    }
  }

  // 3. Bus circulation lane divider separating bay maneuvering aisle & platform pull-through lane
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.78)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([10, 10]);
  ctx.beginPath();
  ctx.moveTo(yard.uMin + 24, 156);
  ctx.lineTo(yard.uMax - 24, 156);
  ctx.stroke();
  ctx.setLineDash([]);

  // 4. Crisp painted road directional arrows for Entry (+v into yard) & Exit (-v onto al. Dworcowa)
  const drawDirectionalArrow = (cx: number, cy: number, dirV: 1 | -1, color: string) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy - dirV * 11);
    ctx.lineTo(cx, cy + dirV * 8);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, cy + dirV * 13);
    ctx.lineTo(cx - 6.5, cy + dirV * 4);
    ctx.lineTo(cx + 6.5, cy + dirV * 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const entryCenterU = (station.entryDriveway.uMin + station.entryDriveway.uMax) / 2;
  const exitCenterU = (station.exitDriveway.uMin + station.exitDriveway.uMax) / 2;
  drawDirectionalArrow(entryCenterU, 82, 1, GROUND_PALETTE.markingWhite);
  drawDirectionalArrow(exitCenterU, 82, -1, GROUND_PALETTE.markingYellow);

  // Horizontal circulation flow arrow along the platform pull-through lane (+u toward Exit)
  ctx.save();
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  const flowU = (yard.uMin + yard.uMax) / 2;
  const flowV = 180;
  ctx.beginPath();
  ctx.moveTo(flowU - 14, flowV);
  ctx.lineTo(flowU + 8, flowV);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(flowU + 15, flowV);
  ctx.lineTo(flowU + 5, flowV - 6);
  ctx.lineTo(flowU + 5, flowV + 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

/**
 * Draws a dedicated side loading/delivery zone (Strefa Dostaw) with sharp ink contour,
 * deep graphite tarmac, bold yellow-and-graphite warning stripes, and stylized parcel icon.
 */
export function drawDeliveryZone(ctx: CanvasRenderingContext2D, zone: DeliveryZone) {
  const { bay, driveway, entryDir } = zone;
  const w = bay.uMax - bay.uMin;
  const h = bay.vMax - bay.vMin;
  if (w < 12 || h < 12) return;

  ctx.save();

  // 1. Warm curb edging around the loading bay
  ctx.fillStyle = PARKING_GROUND_STYLE.curbFill;
  ctx.fillRect(bay.uMin - 2.0, bay.vMin - 2.0, w + 4.0, h + 4.0);

  // 2. Dark graphite loading-bay tarmac
  ctx.fillStyle = PARKING_GROUND_STYLE.asphaltInnerShade;
  ctx.fillRect(bay.uMin, bay.vMin, w, h);

  // 3. Sharp yellow-and-graphite diagonal hazard stripes framing the loading zone
  drawHazardFrameBorder(ctx, bay.uMin + 1.0, bay.vMin + 1.0, w - 2.0, h - 2.0, 3.4, 6.4);

  // Subtle diagonal safety hatching inside the central bay pad
  ctx.save();
  ctx.beginPath();
  ctx.rect(bay.uMin + 4.6, bay.vMin + 4.6, Math.max(0, w - 9.2), Math.max(0, h - 9.2));
  ctx.clip();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.34)';
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  const span = w + h;
  for (let d = -h; d <= span; d += 7) {
    ctx.moveTo(bay.uMin + d, bay.vMin);
    ctx.lineTo(bay.uMin + d - h, bay.vMax);
  }
  ctx.stroke();
  ctx.restore();

  // 4. Sharp dark ink outer contour (open where driveway enters the loading bay)
  const entrySide =
    entryDir.u > 0.5
      ? ('uMin' as const)
      : entryDir.u < -0.5
        ? ('uMax' as const)
        : entryDir.v > 0.5
          ? ('vMin' as const)
          : ('vMax' as const);
  const gap =
    entrySide === 'uMin' || entrySide === 'uMax'
      ? { side: entrySide, min: driveway.vMin, max: driveway.vMax }
      : { side: entrySide, min: driveway.uMin, max: driveway.uMax };

  const outerContour = computeRectPerimeterWithGaps(
    bay.uMin - 2.0,
    bay.uMax + 2.0,
    bay.vMin - 2.0,
    bay.vMax + 2.0,
    [gap]
  );
  strokeContourSegments(ctx, outerContour, PARKING_GROUND_STYLE.inkOutline, 1.8);

  // 5. Central graphite badge with crisp stylized parcel/delivery symbol + entry direction chevron
  const cu = (bay.uMin + bay.uMax) * 0.5;
  const cv = (bay.vMin + bay.vMax) * 0.5;

  ctx.fillStyle = PARKING_GROUND_STYLE.hazardGraphite;
  ctx.fillRect(cu - 6.8, cv - 6.8, 13.6, 13.6);
  ctx.strokeStyle = GROUND_PALETTE.hazardYellow;
  ctx.lineWidth = 1.45;
  ctx.strokeRect(cu - 6.8, cv - 6.8, 13.6, 13.6);

  // Stylized parcel box (crisp cross-taped carton icon)
  ctx.fillStyle = '#fde047';
  ctx.fillRect(cu - 4.0, cv - 4.0, 8.0, 8.0);
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(cu - 4.0, cv - 4.0, 8.0, 8.0);
  ctx.beginPath();
  ctx.moveTo(cu - 4.0, cv);
  ctx.lineTo(cu + 4.0, cv);
  ctx.moveTo(cu, cv - 4.0);
  ctx.lineTo(cu, cv + 4.0);
  ctx.stroke();

  // Sharp yellow directional chevron near the driveway entry side pointing into the bay
  const chevU = cu - entryDir.u * Math.min(w * 0.32, 11);
  const chevV = cv - entryDir.v * Math.min(h * 0.32, 11);
  const perpU = -entryDir.v;
  const perpV = entryDir.u;
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(chevU - entryDir.u * 2.5 + perpU * 4.2, chevV - entryDir.v * 2.5 + perpV * 4.2);
  ctx.lineTo(chevU + entryDir.u * 2.5, chevV + entryDir.v * 2.5);
  ctx.lineTo(chevU - entryDir.u * 2.5 - perpU * 4.2, chevV - entryDir.v * 2.5 - perpV * 4.2);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the static ground yard/forecourt for Mechanic Garage (service apron, cobblestone pad,
 * marked repair bays & hazard thresholds) and Gas Stations (asphalt forecourt, canopy concrete
 * apron, refueling lane guides & pedestrian crosswalk to cashier pavilion).
 * Baked once into the static ground buffer for 0 per-frame cost (60 FPS).
 */
export function drawServiceFacilityGround(
  ctx: CanvasRenderingContext2D,
  facility: ServiceFacilitySpec,
  asphaltFill: CanvasPattern | string
) {
  const { yard, driveway, buildingRect, kind } = facility;
  const uW = yard.uMax - yard.uMin;
  const vW = yard.vMax - yard.vMin;
  if (uW < 24 || vW < 24) return;

  ctx.save();

  // 1. Warm curb edging around yard perimeter
  ctx.fillStyle = PARKING_GROUND_STYLE.curbFill;
  ctx.fillRect(yard.uMin - 2.2, yard.vMin - 2.2, uW + 4.4, vW + 4.4);

  // 2. Curb-step inner shadow + textured slate-graphite asphalt yard
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.fillRect(yard.uMin, yard.vMin, uW, vW);

  ctx.fillStyle = asphaltFill;
  ctx.fillRect(yard.uMin + 1.4, yard.vMin + 1.4, uW - 2.8, vW - 2.8);

  // 3. Sharp dark ink contours cleanly open at the driveway mouth
  const gap =
    driveway.entrySide === 'uMin' || driveway.entrySide === 'uMax'
      ? { side: driveway.entrySide, min: driveway.vMin, max: driveway.vMax }
      : { side: driveway.entrySide, min: driveway.uMin, max: driveway.uMax };

  const innerContour = computeRectPerimeterWithGaps(
    yard.uMin,
    yard.uMax,
    yard.vMin,
    yard.vMax,
    [gap]
  );
  const outerContour = computeRectPerimeterWithGaps(
    yard.uMin - 2.2,
    yard.uMax + 2.2,
    yard.vMin - 2.2,
    yard.vMax + 2.2,
    [gap]
  );
  strokeContourSegments(ctx, innerContour, PARKING_GROUND_STYLE.inkDark, 1.55);
  strokeContourSegments(ctx, outerContour, PARKING_GROUND_STYLE.inkOutline, 1.9);

  if (kind === 'mechanik') {
    // 4a. Interlocking cobblestone/concrete service apron directly in front of workshop bay doors (uMax wall)
    const apronUMin = buildingRect.uMax - 1;
    const apronUMax = Math.min(yard.uMax - 12, buildingRect.uMax + 40);
    const apronVMin = buildingRect.vMin - 4;
    const apronVMax = buildingRect.vMax + 4;
    const apronW = apronUMax - apronUMin;
    const apronH = apronVMax - apronVMin;

    ctx.fillStyle = '#8b939e';
    ctx.fillRect(apronUMin, apronVMin, apronW, apronH);

    // Crisp cobblestone paver grid lines
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (let u = apronUMin + 6; u < apronUMax; u += 6) {
      ctx.moveTo(u, apronVMin);
      ctx.lineTo(u, apronVMax);
    }
    for (let v = apronVMin + 6; v < apronVMax; v += 6) {
      ctx.moveTo(apronUMin, v);
      ctx.lineTo(apronUMax, v);
    }
    ctx.stroke();

    ctx.strokeStyle = PARKING_GROUND_STYLE.inkOutline;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(apronUMin, apronVMin, apronW, apronH);

    // Two dedicated service bays directly facing the workshop roll-up doors
    const baySpanV = (buildingRect.vMax - buildingRect.vMin) * 0.5;
    const bayPadV = 7;
    const bayUMin = buildingRect.uMax + 4.5;
    const bayUMax = apronUMax - 3.5;

    // Yellow-and-graphite hazard threshold strip flush along the garage bay doors
    drawHazardStripeRect(
      ctx,
      buildingRect.uMax + 0.5,
      buildingRect.vMin + 4,
      3.4,
      buildingRect.vMax - buildingRect.vMin - 8,
      5.2,
      2.5
    );
    ctx.strokeStyle = GROUND_PALETTE.inkOutline;
    ctx.lineWidth = 0.95;
    ctx.strokeRect(
      buildingRect.uMax + 0.5,
      buildingRect.vMin + 4,
      3.4,
      buildingRect.vMax - buildingRect.vMin - 8
    );

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.88)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 2; i++) {
      const bV0 = buildingRect.vMin + i * baySpanV + bayPadV;
      const bV1 = buildingRect.vMin + (i + 1) * baySpanV - bayPadV;
      ctx.strokeRect(bayUMin, bV0, bayUMax - bayUMin, bV1 - bV0);
    }

    // Service waiting bay along the far side of the asphalt apron (near vMax corner)
    const waitUMin = apronUMax + 4;
    const waitUMax = yard.uMax - 6;
    const waitVMin = yard.vMax - 36;
    const waitVMax = yard.vMax - 8;
    if (waitUMax - waitUMin >= 14) {
      ctx.strokeStyle = PARKING_GROUND_STYLE.stallLine;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(waitUMin, waitVMin);
      ctx.lineTo(waitUMax, waitVMin);
      ctx.lineTo(waitUMax, waitVMax);
      ctx.lineTo(waitUMin, waitVMax);
      ctx.stroke();
    }

    // Subtle yellow dashed approach guide line leading from ul. Lipowa driveway mouth onto the apron
    const dwMidV = (driveway.vMin + driveway.vMax) * 0.5;
    ctx.strokeStyle = GROUND_PALETTE.markingYellow;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(yard.uMax - 2, dwMidV);
    ctx.lineTo(apronUMax + 1, dwMidV);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    // 4b. Gas station forecourt concrete refueling pad directly beneath the canopy
    const padUMin = buildingRect.uMin - 8;
    const padUMax = buildingRect.uMax + 8;
    const padVMin = buildingRect.vMin - 10;
    const padVMax = buildingRect.vMax + 4;

    ctx.fillStyle = 'rgba(203, 213, 225, 0.16)';
    ctx.fillRect(padUMin, padVMin, padUMax - padUMin, padVMax - padVMin);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.28)';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(padUMin, padVMin, padUMax - padUMin, padVMax - padVMin);

    // Crisp white refueling lane guide lines & emerald-accent forecourt trim
    const laneMidV = buildingRect.vMin - 14;
    const laneMidU = buildingRect.uMin - 14;

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    if (driveway.axis === 'v') {
      // Driveway enters along vMin -> horizontal refueling lane along u
      const laneV = Math.max(yard.vMin + 12, laneMidV);
      ctx.moveTo(yard.uMin + 16, laneV);
      ctx.lineTo(yard.uMax - 16, laneV);
      // Entry stem from driveway
      const dwMidU = (driveway.uMin + driveway.uMax) * 0.5;
      ctx.moveTo(dwMidU, yard.vMin + 2);
      ctx.lineTo(dwMidU, laneV);
    } else {
      // Driveway enters along uMin -> vertical refueling lane along v
      const laneU = Math.max(yard.uMin + 14, laneMidU);
      ctx.moveTo(laneU, yard.vMin + 16);
      ctx.lineTo(laneU, yard.vMax - 16);
      // Entry stem from driveway
      const dwMidV = (driveway.vMin + driveway.vMax) * 0.5;
      ctx.moveTo(yard.uMin + 2, dwMidV);
      ctx.lineTo(laneU, dwMidV);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Small crisp white zebra crossing between canopy pump island and back cashier pavilion
    const crossU = (buildingRect.uMin + buildingRect.uMax) * 0.5;
    const crossV = buildingRect.vMax - 34;
    ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
    for (let offset = -10; offset <= 10; offset += 5) {
      ctx.fillRect(crossU + offset - 1.2, crossV - 2.6, 2.4, 5.2);
    }

    // Subtle green-white safety stop bar near the refueling stop point
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    if (driveway.axis === 'v') {
      ctx.moveTo(facility.stop.u - 12, facility.stop.v + 5);
      ctx.lineTo(facility.stop.u + 12, facility.stop.v + 5);
    } else {
      ctx.moveTo(facility.stop.u + 5, facility.stop.v - 12);
      ctx.lineTo(facility.stop.u + 5, facility.stop.v + 12);
    }
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draws a crisp cobblestone paver pad reserving space for a future parcel locker
 * with a clean dark ink contour matching the stylized ground treatment.
 */
export function drawParcelLockerSlot(ctx: CanvasRenderingContext2D, slot: ParcelLockerSlot) {
  const uW = slot.uMax - slot.uMin;
  const vW = slot.vMax - slot.vMin;

  ctx.save();

  // Outer stone edging + sharp ink contour
  ctx.fillStyle = '#8b939c';
  ctx.fillRect(slot.uMin - 1.3, slot.vMin - 1.3, uW + 2.6, vW + 2.6);

  // Darker textured cobblestone/paver slab contrasting cleanly with warm concrete
  ctx.fillStyle = '#9aa2ab';
  ctx.fillRect(slot.uMin, slot.vMin, uW, vW);

  // Fine cobblestone paver joint pattern
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.32)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  const pitch = 4.5;
  for (let u = slot.uMin + pitch; u < slot.uMax - 1; u += pitch) {
    ctx.moveTo(u, slot.vMin);
    ctx.lineTo(u, slot.vMax);
  }
  for (let v = slot.vMin + pitch; v < slot.vMax - 1; v += pitch) {
    ctx.moveTo(slot.uMin, v);
    ctx.lineTo(slot.uMax, v);
  }
  ctx.stroke();

  // Sharp ink outer border
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(slot.uMin - 1.0, slot.vMin - 1.0, uW + 2.0, vW + 2.0);

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.35;
  const tick = 3.2;
  ctx.beginPath();
  // 4 subtle corner brackets indicating reserved build pad
  ctx.moveTo(slot.uMin + 1.5, slot.vMin + 1.5 + tick);
  ctx.lineTo(slot.uMin + 1.5, slot.vMin + 1.5);
  ctx.lineTo(slot.uMin + 1.5 + tick, slot.vMin + 1.5);

  ctx.moveTo(slot.uMax - 1.5 - tick, slot.vMin + 1.5);
  ctx.lineTo(slot.uMax - 1.5, slot.vMin + 1.5);
  ctx.lineTo(slot.uMax - 1.5, slot.vMin + 1.5 + tick);

  ctx.moveTo(slot.uMax - 1.5, slot.vMax - 1.5 - tick);
  ctx.lineTo(slot.uMax - 1.5, slot.vMax - 1.5);
  ctx.lineTo(slot.uMax - 1.5 - tick, slot.vMax - 1.5);

  ctx.moveTo(slot.uMin + 1.5 + tick, slot.vMax - 1.5);
  ctx.lineTo(slot.uMin + 1.5, slot.vMax - 1.5);
  ctx.lineTo(slot.uMin + 1.5, slot.vMax - 1.5 - tick);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the City Park (`q_2_2`) ground layer in isometric `(u, v)` space:
 * manicured lawn bed, light-stone perimeter walking loop, 4 entrance cross-avenues,
 * central circular plaza, and subtle fountain footprint ring (baked once into static ground buffer).
 */
export function drawCityParkGround(ctx: CanvasRenderingContext2D, park: ParkLayoutSpec) {
  const {
    uMin,
    uMax,
    vMin,
    vMax,
    centerU,
    centerV,
    loopInset,
    loopPathWidth,
    crossPathWidth,
    plazaRadius,
    fountainRadius,
  } = park;
  const loopU0 = uMin + loopInset;
  const loopU1 = uMax - loopInset;
  const loopV0 = vMin + loopInset;
  const loopV1 = vMax - loopInset;

  const tracePathGeometry = (extra: number) => {
    const hwCross = crossPathWidth * 0.5 + extra;
    const hwLoop = loopPathWidth * 0.5 + extra;

    // 1. Cross-avenues connecting all 4 entrances straight through the park
    ctx.fillRect(centerU - hwCross, vMin - 2, hwCross * 2, vMax - vMin + 4);
    ctx.fillRect(uMin - 2, centerV - hwCross, uMax - uMin + 4, hwCross * 2);

    // 2. Perimeter walking loop inside the park
    ctx.fillRect(loopU0 - hwLoop, loopV0 - hwLoop, loopU1 - loopU0 + hwLoop * 2, hwLoop * 2);
    ctx.fillRect(loopU0 - hwLoop, loopV1 - hwLoop, loopU1 - loopU0 + hwLoop * 2, hwLoop * 2);
    ctx.fillRect(loopU0 - hwLoop, loopV0 - hwLoop, hwLoop * 2, loopV1 - loopV0 + hwLoop * 2);
    ctx.fillRect(loopU1 - hwLoop, loopV0 - hwLoop, hwLoop * 2, loopV1 - loopV0 + hwLoop * 2);

    // 3. Central circular stone plaza
    ctx.beginPath();
    ctx.arc(centerU, centerV, plazaRadius + extra, 0, Math.PI * 2);
    ctx.fill();
  };

  ctx.save();

  // Soft manicured park lawn tint inside q_2_2
  ctx.fillStyle = 'rgba(74, 155, 68, 0.22)';
  ctx.fillRect(uMin + 2, vMin + 2, uMax - uMin - 4, vMax - vMin - 4);

  // Outer ink outline around all park stone paths & central plaza
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  tracePathGeometry(1.5);

  // Warm light stone walkway surface (merges cleanly across all path junctions)
  ctx.fillStyle = '#ddd6c7';
  tracePathGeometry(0);

  // Subtle decorative stone paver ring inside central plaza
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.arc(centerU, centerV, plazaRadius - 4.5, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle fountain footprint circle (also makes fountain visible in footprintOnly mode)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.beginPath();
  ctx.arc(centerU, centerV, fountainRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the cozy Market Square in q_1_6 (light stone cobblestone plaza with darker paver border,
 * 4 walking paths connecting to surrounding sidewalks, and manicured corner green beds).
 */
export function drawMarketSquareGround(
  ctx: CanvasRenderingContext2D,
  ms: MarketSquareLayoutSpec
) {
  const {
    uMin,
    uMax,
    vMin,
    vMax,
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
  } = ms;
  const hw = pathWidth * 0.5;
  const pw = plazaUMax - plazaUMin;
  const ph = plazaVMax - plazaVMin;

  const traceSquareAndPaths = (extra: number) => {
    // Only draw entrance walkways on edges that do not cross QuickBox or existing kiosk
    if (pathVMin) {
      ctx.fillRect(centerU - hw - extra, vMin - 2, (hw + extra) * 2, plazaVMin - vMin + 4);
    }
    if (pathVMax) {
      ctx.fillRect(centerU - hw - extra, plazaVMax - 2, (hw + extra) * 2, vMax - plazaVMax + 4);
    }
    if (pathUMin) {
      ctx.fillRect(uMin - 2, centerV - hw - extra, plazaUMin - uMin + 4, (hw + extra) * 2);
    }
    if (pathUMax) {
      ctx.fillRect(plazaUMax - 2, centerV - hw - extra, uMax - plazaUMax + 4, (hw + extra) * 2);
    }
    // Central rectangular market plaza
    ctx.fillRect(plazaUMin - extra, plazaVMin - extra, pw + extra * 2, ph + extra * 2);
  };

  ctx.save();

  // Manicured green corner lawn beds around the market plaza
  ctx.fillStyle = 'rgba(74, 155, 68, 0.24)';
  ctx.fillRect(uMin + 2, vMin + 2, uMax - uMin - 4, vMax - vMin - 4);

  // Thin dark ink outline (#1e293b) around plaza & active entrance walkways
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  traceSquareAndPaths(1.4);

  // Decorative darker cobblestone border around the central plaza
  ctx.fillStyle = '#c4b8a3';
  traceSquareAndPaths(0);

  // Warm light stone/cobblestone inner plaza surface & active entrance walkways
  ctx.fillStyle = '#e5ddce';
  ctx.fillRect(plazaUMin + 3.5, plazaVMin + 3.5, Math.max(2, pw - 7), Math.max(2, ph - 7));
  if (pathVMin) {
    ctx.fillRect(centerU - hw + 1.2, vMin - 1, (hw - 1.2) * 2, plazaVMin - vMin + 6);
  }
  if (pathVMax) {
    ctx.fillRect(centerU - hw + 1.2, plazaVMax - 5, (hw - 1.2) * 2, vMax - plazaVMax + 6);
  }
  if (pathUMin) {
    ctx.fillRect(uMin - 1, centerV - hw + 1.2, plazaUMin - uMin + 6, (hw - 1.2) * 2);
  }
  if (pathUMax) {
    ctx.fillRect(plazaUMax - 5, centerV - hw + 1.2, uMax - plazaUMax + 6, (hw - 1.2) * 2);
  }

  // Subtle decorative inner cobblestone frame line
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
  ctx.lineWidth = 1.0;
  ctx.strokeRect(plazaUMin + 3.5, plazaVMin + 3.5, Math.max(2, pw - 7), Math.max(2, ph - 7));

  ctx.restore();
}

/**
 * Draws a school sports pitch (football turf with mowing stripes & white markings, or
 * terracotta tartan basketball court with painted keys & 3-point arcs) plus connecting walkway.
 * Baked once into the static ground buffer for 144 FPS and clean footprintOnly visibility.
 */
export function drawSchoolSportsGround(
  ctx: CanvasRenderingContext2D,
  sg: SchoolSportsGroundSpec
) {
  const { uMin, uMax, vMin, vMax, axis, walkway } = sg;
  const w = uMax - uMin;
  const h = vMax - vMin;
  if (w < 10 || h < 10) return;

  ctx.save();

  // 1. Connecting light stone schoolyard walkway between the school building and sports pitch
  const ww = walkway.uMax - walkway.uMin;
  const wh = walkway.vMax - walkway.vMin;
  if (ww > 2 && wh > 2) {
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(walkway.uMin - 1.2, walkway.vMin - 1.2, ww + 2.4, wh + 2.4);
    ctx.fillStyle = '#ddd6c7';
    ctx.fillRect(walkway.uMin, walkway.vMin, ww, wh);
    // Subtle stone slab joints across wider schoolyard plazas
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.14)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let u = walkway.uMin + 12; u < walkway.uMax - 4; u += 12) {
      ctx.moveTo(u, walkway.vMin);
      ctx.lineTo(u, walkway.vMax);
    }
    for (let v = walkway.vMin + 12; v < walkway.vMax - 4; v += 12) {
      ctx.moveTo(walkway.uMin, v);
      ctx.lineTo(walkway.uMax, v);
    }
    ctx.stroke();
  }

  // 2. Narrow paved apron framing the fenced pitch
  const apronPad = 3.2;
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  ctx.fillRect(
    uMin - apronPad - 1.2,
    vMin - apronPad - 1.2,
    w + (apronPad + 1.2) * 2,
    h + (apronPad + 1.2) * 2
  );
  ctx.fillStyle = '#d6d3cb';
  ctx.fillRect(uMin - apronPad, vMin - apronPad, w + apronPad * 2, h + apronPad * 2);

  if (sg.kind === 'football') {
    // Mowed turf base + alternating subtle grass stripes
    ctx.fillStyle = '#4ea843';
    ctx.fillRect(uMin, vMin, w, h);

    const stripes = 8;
    ctx.fillStyle = '#44993a';
    if (axis === 'u') {
      const sw = w / stripes;
      for (let i = 0; i < stripes; i += 2) {
        ctx.fillRect(uMin + i * sw, vMin, sw, h);
      }
    } else {
      const sh = h / stripes;
      for (let i = 0; i < stripes; i += 2) {
        ctx.fillRect(uMin, vMin + i * sh, w, sh);
      }
    }

    // Crisp outer field edge
    ctx.strokeStyle = GROUND_PALETTE.inkOutline;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(uMin, vMin, w, h);

    // Crisp white football pitch markings
    const pad = 2.4;
    const fU0 = uMin + pad;
    const fU1 = uMax - pad;
    const fV0 = vMin + pad;
    const fV1 = vMax - pad;
    const fW = fU1 - fU0;
    const fH = fV1 - fV0;
    const midU = (fU0 + fU1) * 0.5;
    const midV = (fV0 + fV1) * 0.5;

    ctx.strokeStyle = '#f8fafc';
    ctx.fillStyle = '#f8fafc';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(fU0, fV0, fW, fH);

    const circleR = Math.min(fW, fH) * 0.19;
    ctx.beginPath();
    if (axis === 'u') {
      ctx.moveTo(midU, fV0);
      ctx.lineTo(midU, fV1);
    } else {
      ctx.moveTo(fU0, midV);
      ctx.lineTo(fU1, midV);
    }
    ctx.stroke();

    // Center circle & center spot
    ctx.beginPath();
    ctx.arc(midU, midV, circleR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(midU, midV, 1.3, 0, Math.PI * 2);
    ctx.fill();

    // Penalty boxes & goal boxes on both ends
    if (axis === 'u') {
      const penD = fW * 0.17;
      const penW = fH * 0.56;
      const goalD = fW * 0.065;
      const goalW = fH * 0.28;
      ctx.strokeRect(fU0, midV - penW * 0.5, penD, penW);
      ctx.strokeRect(fU1 - penD, midV - penW * 0.5, penD, penW);
      ctx.strokeRect(fU0, midV - goalW * 0.5, goalD, goalW);
      ctx.strokeRect(fU1 - goalD, midV - goalW * 0.5, goalD, goalW);
    } else {
      const penD = fH * 0.17;
      const penW = fW * 0.56;
      const goalD = fH * 0.065;
      const goalW = fW * 0.28;
      ctx.strokeRect(midU - penW * 0.5, fV0, penW, penD);
      ctx.strokeRect(midU - penW * 0.5, fV1 - penD, penW, penD);
      ctx.strokeRect(midU - goalW * 0.5, fV0, goalW, goalD);
      ctx.strokeRect(midU - goalW * 0.5, fV1 - goalD, goalW, goalD);
    }
  } else {
    // Basketball tartan court (terracotta surface + contrasting blue paint keys + white lines)
    ctx.fillStyle = '#c85a3a';
    ctx.fillRect(uMin, vMin, w, h);

    ctx.strokeStyle = GROUND_PALETTE.inkOutline;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(uMin, vMin, w, h);

    const pad = 2.2;
    const cU0 = uMin + pad;
    const cU1 = uMax - pad;
    const cV0 = vMin + pad;
    const cV1 = vMax - pad;
    const cW = cU1 - cU0;
    const cH = cV1 - cV0;
    const midU = (cU0 + cU1) * 0.5;
    const midV = (cV0 + cV1) * 0.5;

    // Blue painted keys ("trumny") + center circle fill
    ctx.fillStyle = '#2563eb';
    const centerR = Math.min(cW, cH) * 0.17;
    ctx.beginPath();
    ctx.arc(midU, midV, centerR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.15;

    if (axis === 'u') {
      const keyD = cW * 0.2;
      const keyW = cH * 0.34;
      const arcR = cH * 0.38;

      ctx.fillRect(cU0, midV - keyW * 0.5, keyD, keyW);
      ctx.fillRect(cU1 - keyD, midV - keyW * 0.5, keyD, keyW);

      // Court boundary & halfway line
      ctx.strokeRect(cU0, cV0, cW, cH);
      ctx.beginPath();
      ctx.moveTo(midU, cV0);
      ctx.lineTo(midU, cV1);
      ctx.stroke();

      // Center circle
      ctx.beginPath();
      ctx.arc(midU, midV, centerR, 0, Math.PI * 2);
      ctx.stroke();

      // Keys & free-throw semicircles
      ctx.strokeRect(cU0, midV - keyW * 0.5, keyD, keyW);
      ctx.strokeRect(cU1 - keyD, midV - keyW * 0.5, keyD, keyW);
      ctx.beginPath();
      ctx.arc(cU0 + keyD, midV, keyW * 0.5, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cU1 - keyD, midV, keyW * 0.5, Math.PI * 0.5, Math.PI * 1.5);
      ctx.stroke();

      // 3-point arcs
      ctx.beginPath();
      ctx.arc(cU0 + 3.2, midV, arcR, -Math.PI * 0.44, Math.PI * 0.44);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cU1 - 3.2, midV, arcR, Math.PI * 0.56, Math.PI * 1.44);
      ctx.stroke();
    } else {
      const keyD = cH * 0.2;
      const keyW = cW * 0.34;
      const arcR = cW * 0.38;

      ctx.fillRect(midU - keyW * 0.5, cV0, keyW, keyD);
      ctx.fillRect(midU - keyW * 0.5, cV1 - keyD, keyW, keyD);

      ctx.strokeRect(cU0, cV0, cW, cH);
      ctx.beginPath();
      ctx.moveTo(cU0, midV);
      ctx.lineTo(cU1, midV);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(midU, midV, centerR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeRect(midU - keyW * 0.5, cV0, keyW, keyD);
      ctx.strokeRect(midU - keyW * 0.5, cV1 - keyD, keyW, keyD);
      ctx.beginPath();
      ctx.arc(midU, cV0 + keyD, keyW * 0.5, 0, Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(midU, cV1 - keyD, keyW * 0.5, Math.PI, Math.PI * 2);
      ctx.stroke();

      // 3-point arcs
      ctx.beginPath();
      ctx.arc(midU, cV0 + 3.2, arcR, Math.PI * 0.06, Math.PI * 0.94);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(midU, cV1 - 3.2, arcR, Math.PI * 1.06, Math.PI * 1.94);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Draws a large residential neighborhood park with crossing stone walking paths and a
 * spacious two-zone EPDM safety playground surface (baked once into buildStaticGroundBuffer).
 */
export function drawPlaygroundSquareGround(
  ctx: CanvasRenderingContext2D,
  pg: PlaygroundSquareSpec
) {
  const w = pg.uMax - pg.uMin;
  const h = pg.vMax - pg.vMin;
  if (w < 12 || h < 12) return;

  ctx.save();

  // 1. Crisp outer dark ink curb + lush manicured neighborhood park lawn
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  ctx.fillRect(pg.uMin - 1.3, pg.vMin - 1.3, w + 2.6, h + 2.6);
  ctx.fillStyle = '#5eb054';
  ctx.fillRect(pg.uMin, pg.vMin, w, h);

  // Subtle decorative mowed lawn inner frame
  ctx.fillStyle = 'rgba(74, 155, 68, 0.24)';
  ctx.fillRect(pg.uMin + 4, pg.vMin + 4, Math.max(2, w - 8), Math.max(2, h - 8));

  // 2. Crossing stone walking paths linking the playground square to block passages & sidewalks
  const midU = (pg.uMin + pg.uMax) * 0.5;
  const midV = (pg.vMin + pg.vMax) * 0.5;
  const pathW = 10;
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  ctx.fillRect(pg.uMin - 1, midV - pathW * 0.5 - 1.2, w + 2, pathW + 2.4);
  ctx.fillRect(midU - pathW * 0.5 - 1.2, pg.vMin - 1, pathW + 2.4, h + 2);
  ctx.fillStyle = '#e2dacb';
  ctx.fillRect(pg.uMin - 1, midV - pathW * 0.5, w + 2, pathW);
  ctx.fillRect(midU - pathW * 0.5, pg.vMin - 1, pathW, h + 2);

  // 3. Large two-zone EPDM safety playground surface with thin #1e293b ink contour
  const ew = pg.epdmUMax - pg.epdmUMin;
  const eh = pg.epdmVMax - pg.epdmVMin;
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  ctx.fillRect(pg.epdmUMin - 1.4, pg.epdmVMin - 1.4, ew + 2.8, eh + 2.8);
  // Zone A (warm sandy-orange EPDM)
  ctx.fillStyle = '#e89b5a';
  ctx.fillRect(pg.epdmUMin, pg.epdmVMin, ew, eh);
  // Zone B (contrasting soft teal-sage active play sub-zone on half the pad)
  ctx.fillStyle = '#62b6a5';
  if (ew >= eh) {
    const splitU = pg.epdmUMin + ew * 0.5;
    ctx.fillRect(splitU, pg.epdmVMin + 2.5, ew * 0.5 - 2.5, eh - 5);
    ctx.strokeStyle = 'rgba(255, 247, 237, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(splitU, pg.epdmVMin + 2);
    ctx.lineTo(splitU, pg.epdmVMax - 2);
    ctx.stroke();
  } else {
    const splitV = pg.epdmVMin + eh * 0.5;
    ctx.fillRect(pg.epdmUMin + 2.5, splitV, ew - 5, eh * 0.5 - 2.5);
    ctx.strokeStyle = 'rgba(255, 247, 237, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(pg.epdmUMin + 2, splitV);
    ctx.lineTo(pg.epdmUMax - 2, splitV);
    ctx.stroke();
  }

  // Crisp inner playground safety frame line
  ctx.strokeStyle = 'rgba(255, 247, 237, 0.5)';
  ctx.lineWidth = 1.0;
  ctx.strokeRect(pg.epdmUMin + 2.5, pg.epdmVMin + 2.5, Math.max(2, ew - 5), Math.max(2, eh - 5));

  ctx.restore();
}

/**
 * Draws the Cafe / Pizzeria expansive two-zone outdoor wooden patio terrace framed by light
 * cobblestone walkways (with direct entrance promenade to ul. Kwiatowa) and green lawn planters
 * (baked once into buildStaticGroundBuffer).
 */
export function drawCafeTerraceGround(
  ctx: CanvasRenderingContext2D,
  ct: CafeTerraceSpec
) {
  const w = ct.uMax - ct.uMin;
  const h = ct.vMax - ct.vMin;
  if (w < 6 || h < 6) return;

  const drawWoodenDeck = (
    deck: { uMin: number; uMax: number; vMin: number; vMax: number },
    fillColor: string
  ) => {
    const dw = deck.uMax - deck.uMin;
    const dh = deck.vMax - deck.vMin;
    if (dw < 6 || dh < 6) return;
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(deck.uMin - 1.3, deck.vMin - 1.3, dw + 2.6, dh + 2.6);
    ctx.fillStyle = fillColor;
    ctx.fillRect(deck.uMin, deck.vMin, dw, dh);

    // Crisp wooden plank seams
    ctx.strokeStyle = 'rgba(92, 56, 28, 0.34)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    if (dw >= dh) {
      for (let v = deck.vMin + 3.4; v < deck.vMax - 1; v += 3.4) {
        ctx.moveTo(deck.uMin, v);
        ctx.lineTo(deck.uMax, v);
      }
    } else {
      for (let u = deck.uMin + 3.4; u < deck.uMax - 1; u += 3.4) {
        ctx.moveTo(u, deck.vMin);
        ctx.lineTo(u, deck.vMax);
      }
    }
    ctx.stroke();
  };

  ctx.save();

  // 1. Light cobblestone walkway apron around both decks + wide street entrance walkway
  const apron = 5.5;
  const traceStoneBase = (extra: number) => {
    ctx.fillRect(
      ct.uMin - apron - extra,
      ct.vMin - apron - extra,
      w + (apron + extra) * 2,
      h + (apron + extra) * 2
    );
    if (ct.secondaryDeck) {
      const sd = ct.secondaryDeck;
      ctx.fillRect(
        sd.uMin - apron - extra,
        sd.vMin - apron - extra,
        sd.uMax - sd.uMin + (apron + extra) * 2,
        sd.vMax - sd.vMin + (apron + extra) * 2
      );
    }
    if (ct.streetWalkway) {
      const sw = ct.streetWalkway;
      ctx.fillRect(
        sw.uMin - extra,
        sw.vMin - extra,
        sw.uMax - sw.uMin + extra * 2,
        sw.vMax - sw.vMin + extra * 2
      );
    }
  };

  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  traceStoneBase(1.3);
  ctx.fillStyle = '#ddd6c7';
  traceStoneBase(0);

  // 2. Flanking green lawn & flowerbed planters around the patio
  for (const pl of ct.planters) {
    const pw = pl.uMax - pl.uMin;
    const ph = pl.vMax - pl.vMin;
    if (pw < 2 || ph < 2) continue;
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(pl.uMin - 1.1, pl.vMin - 1.1, pw + 2.2, ph + 2.2);
    ctx.fillStyle = '#53a34a';
    ctx.fillRect(pl.uMin, pl.vMin, pw, ph);
  }

  // 3. Two-zone warm wooden plank patio decks
  drawWoodenDeck(ct, '#c89666');
  if (ct.secondaryDeck) {
    drawWoodenDeck(ct.secondaryDeck, '#d2a374');
  }

  ctx.restore();
}

/**
 * Draws urban block-quarter plazas: service pavilion promenades, Medical Clinic outdoor gym squares,
 * full-size neighborhood green squares, and medium urban greenery islands (baked once into static ground).
 */
export function drawUrbanPlazaGround(
  ctx: CanvasRenderingContext2D,
  plaza: UrbanPlazaSpec
) {
  const { uMin, uMax, vMin, vMax, kind, padBox, walkwayAxis } = plaza;
  const w = uMax - uMin;
  const h = vMax - vMin;
  if (w < 10 || h < 10) return;

  const midU = (uMin + uMax) * 0.5;
  const midV = (vMin + vMax) * 0.5;

  ctx.save();

  if (kind === 'green_island') {
    // Neat dark-bordered urban green planter island with bright mowed turf & subtle inner frame
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(uMin - 1.3, vMin - 1.3, w + 2.6, h + 2.6);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(uMin, vMin, w, h);
    ctx.fillStyle = '#58a84f';
    ctx.fillRect(uMin + 2.4, vMin + 2.4, Math.max(2, w - 4.8), Math.max(2, h - 4.8));
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.25)';
    ctx.lineWidth = 0.9;
    ctx.strokeRect(uMin + 2.4, vMin + 2.4, Math.max(2, w - 4.8), Math.max(2, h - 4.8));
    ctx.restore();
    return;
  }

  if (plaza.isFencedPark) {
    // City-Park-grade fenced park (`q_2_4` beside Bus Station):
    // lush mowed grass, subtle organic lawn patches, perimeter walking loop, crossing paths,
    // central circular gazebo plaza, and crisp upright deterministic grass tufts.
    const minDim = Math.min(w, h);
    const loopInset = Math.min(20, Math.max(10, minDim * 0.14));
    const loopPathWidth = minDim >= 110 ? 8.5 : 7.0;
    const crossPathWidth = 10;
    const plazaRadius = Math.max(22, Math.min(34, minDim * 0.22));
    const loopU0 = uMin + loopInset;
    const loopU1 = uMax - loopInset;
    const loopV0 = vMin + loopInset;
    const loopV1 = vMax - loopInset;

    // 1. Outer dark ink curb + rich lively park grass base
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(uMin - 1.4, vMin - 1.4, w + 2.8, h + 2.8);
    ctx.fillStyle = '#5eb054';
    ctx.fillRect(uMin, vMin, w, h);

    // 2. Clipped lawn texture: subtle mowing bands + organic darker/lighter meadow patches
    ctx.save();
    ctx.beginPath();
    ctx.rect(uMin, vMin, w, h);
    ctx.clip();

    const stripeW = 14;
    ctx.fillStyle = 'rgba(74, 155, 68, 0.22)';
    for (let su = uMin; su < uMax; su += stripeW * 2) {
      ctx.fillRect(su, vMin, stripeW, h);
    }

    const seed =
      Math.abs(Math.round(uMin * 17 + vMin * 31 + w * 13 + h * 7)) ^ 0x51a7b3;
    const rand = mulberry32(seed);
    for (let pi = 0; pi < 14; pi++) {
      const pu = uMin + rand() * w;
      const pv = vMin + rand() * h;
      const rx = 10 + rand() * 18;
      const ry = 8 + rand() * 15;
      ctx.fillStyle =
        pi % 2 === 0 ? 'rgba(61, 132, 54, 0.20)' : 'rgba(124, 179, 71, 0.22)';
      ctx.beginPath();
      ctx.ellipse(pu, pv, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft inner perimeter shade right inside the iron fence
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.10)';
    ctx.lineWidth = 3.2;
    ctx.strokeRect(uMin + 1.6, vMin + 1.6, Math.max(2, w - 3.2), Math.max(2, h - 3.2));
    ctx.restore();

    // 3. Stone walkways: crossing avenues + perimeter walking loop + central circular gazebo plaza
    const traceFencedParkPaths = (extra: number) => {
      const hwCross = crossPathWidth * 0.5 + extra;
      const hwLoop = loopPathWidth * 0.5 + extra;

      // Main crossing avenues connecting all 4 gated park entrances
      ctx.fillRect(uMin - 1.2, midV - hwCross, w + 2.4, hwCross * 2);
      ctx.fillRect(midU - hwCross, vMin - 1.2, hwCross * 2, h + 2.4);

      // Perimeter walking loop framing all 4 lawn quadrants
      ctx.fillRect(
        loopU0 - hwLoop,
        loopV0 - hwLoop,
        loopU1 - loopU0 + hwLoop * 2,
        hwLoop * 2
      );
      ctx.fillRect(
        loopU0 - hwLoop,
        loopV1 - hwLoop,
        loopU1 - loopU0 + hwLoop * 2,
        hwLoop * 2
      );
      ctx.fillRect(
        loopU0 - hwLoop,
        loopV0 - hwLoop,
        hwLoop * 2,
        loopV1 - loopV0 + hwLoop * 2
      );
      ctx.fillRect(
        loopU1 - hwLoop,
        loopV0 - hwLoop,
        hwLoop * 2,
        loopV1 - loopV0 + hwLoop * 2
      );

      // Central circular stone plaza
      ctx.beginPath();
      ctx.arc(midU, midV, plazaRadius + extra, 0, Math.PI * 2);
      ctx.fill();
    };

    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    traceFencedParkPaths(1.35);
    ctx.fillStyle = '#e2dacb';
    traceFencedParkPaths(0);

    // Decorative inner stone paver ring & subtle gazebo pad footprint inside central plaza
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.arc(midU, midV, plazaRadius - 4.0, 0, Math.PI * 2);
    ctx.stroke();

    if (plaza.hasGazebo) {
      ctx.fillStyle = '#d4cab6';
      ctx.beginPath();
      ctx.arc(midU, midV, 14.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.36)';
      ctx.lineWidth = 1.05;
      ctx.stroke();
    }

    // 4. Deterministic upright grass tufts across all 4 lawn quadrants (strictly clear of stone paths)
    const isOnStonePath = (u: number, v: number, pad: number): boolean => {
      if (Math.hypot(u - midU, v - midV) < plazaRadius + pad) return true;
      if (Math.abs(u - midU) < crossPathWidth * 0.5 + pad) return true;
      if (Math.abs(v - midV) < crossPathWidth * 0.5 + pad) return true;
      const hwL = loopPathWidth * 0.5 + pad;
      const inU = u >= loopU0 - hwL && u <= loopU1 + hwL;
      const inV = v >= loopV0 - hwL && v <= loopV1 + hwL;
      if (inU && (Math.abs(v - loopV0) < hwL || Math.abs(v - loopV1) < hwL)) return true;
      if (inV && (Math.abs(u - loopU0) < hwL || Math.abs(u - loopU1) < hwL)) return true;
      return false;
    };

    // Convert screen-pixel offset (ox, oy) back to iso (u, v) so grass blades stand crisp & upright
    const drawUprightIsoTuft = (
      tu: number,
      tv: number,
      scale: number,
      blades: 2 | 3,
      lean: number
    ) => {
      const pt = (ox: number, oy: number) => ({
        u: tu + 0.5 * ox + oy,
        v: tv + 0.5 * ox - oy,
      });
      const th = 4.4 * scale;
      const spread = 3.0 * scale;

      // Soft dark-green base accent under tuft
      const sL = pt(-2.2 * scale, 0.5 * scale);
      const sR = pt(2.2 * scale, 0.5 * scale);
      ctx.strokeStyle = 'rgba(42, 68, 20, 0.28)';
      ctx.lineWidth = 1.45 * scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sL.u, sL.v);
      ctx.lineTo(sR.u, sR.v);
      ctx.stroke();

      ctx.strokeStyle = GROUND_PALETTE.grassTuft;
      ctx.lineWidth = 1.15 * scale;
      ctx.beginPath();

      // Left blade
      const l0 = pt(-0.45 * scale, 0);
      const lC = pt(-spread * 0.72 + lean * 0.4, -th * 0.56);
      const l1 = pt(-spread + lean * 0.6, -th * 0.86);
      ctx.moveTo(l0.u, l0.v);
      ctx.quadraticCurveTo(lC.u, lC.v, l1.u, l1.v);

      // Right blade
      const r0 = pt(0.45 * scale, 0);
      const rC = pt(spread * 0.70 + lean * 0.4, -th * 0.54);
      const r1 = pt(spread * 0.94 + lean * 0.6, -th * 0.82);
      ctx.moveTo(r0.u, r0.v);
      ctx.quadraticCurveTo(rC.u, rC.v, r1.u, r1.v);

      if (blades === 3) {
        const m0 = pt(0, 0);
        const mC = pt(lean * 0.35, -th * 0.64);
        const m1 = pt(lean * 0.85, -th * 1.10);
        ctx.moveTo(m0.u, m0.v);
        ctx.quadraticCurveTo(mC.u, mC.v, m1.u, m1.v);
      }
      ctx.stroke();
    };

    const tuftStep = minDim >= 150 ? 15 : 12;
    const tuftMargin = 4.5;
    for (let tu = uMin + tuftMargin; tu <= uMax - tuftMargin; tu += tuftStep) {
      for (let tv = vMin + tuftMargin; tv <= vMax - tuftMargin; tv += tuftStep) {
        if (rand() < 0.26) continue;
        const ju = tu + (rand() - 0.5) * (tuftStep * 0.55);
        const jv = tv + (rand() - 0.5) * (tuftStep * 0.55);
        if (
          ju < uMin + tuftMargin ||
          ju > uMax - tuftMargin ||
          jv < vMin + tuftMargin ||
          jv > vMax - tuftMargin
        ) {
          continue;
        }
        if (isOnStonePath(ju, jv, 2.8)) continue;
        const tScale = 0.78 + rand() * 0.36;
        const blades: 2 | 3 = rand() < 0.55 ? 3 : 2;
        const lean = (rand() - 0.5) * 1.4;
        drawUprightIsoTuft(ju, jv, tScale, blades, lean);
      }
    }

    ctx.restore();
    return;
  }

  // Outer dark curb + lush manicured lawn base
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  ctx.fillRect(uMin - 1.3, vMin - 1.3, w + 2.6, h + 2.6);
  ctx.fillStyle = '#5eb054';
  ctx.fillRect(uMin, vMin, w, h);

  ctx.fillStyle = 'rgba(74, 155, 68, 0.24)';
  ctx.fillRect(uMin + 3.5, vMin + 3.5, Math.max(2, w - 7), Math.max(2, h - 7));

  if (kind === 'promenade') {
    // Wide warm cobblestone service promenade framed by flanking green strips
    const insetU = w >= h ? 4 : Math.min(14, w * 0.22);
    const insetV = h > w ? 4 : Math.min(14, h * 0.22);
    const pu0 = uMin + insetU;
    const pu1 = uMax - insetU;
    const pv0 = vMin + insetV;
    const pv1 = vMax - insetV;
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    ctx.fillRect(pu0 - 1.2, pv0 - 1.2, pu1 - pu0 + 2.4, pv1 - pv0 + 2.4);
    ctx.fillStyle = '#e5ddce';
    ctx.fillRect(pu0, pv0, pu1 - pu0, pv1 - pv0);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.2)';
    ctx.lineWidth = 0.9;
    ctx.strokeRect(pu0 + 2.5, pv0 + 2.5, Math.max(2, pu1 - pu0 - 5), Math.max(2, pv1 - pv0 - 5));
  } else {
    // Crossing stone walkways for clinic_gym & block_square
    const pathW = kind === 'block_square' ? 10 : 8.5;
    const tracePaths = (extra: number) => {
      const hw = pathW * 0.5 + extra;
      if (!walkwayAxis || walkwayAxis === 'both' || walkwayAxis === 'u') {
        ctx.fillRect(uMin - 1, midV - hw, w + 2, hw * 2);
      }
      if (!walkwayAxis || walkwayAxis === 'both' || walkwayAxis === 'v') {
        ctx.fillRect(midU - hw, vMin - 1, hw * 2, h + 2);
      }
      if (kind === 'block_square') {
        ctx.beginPath();
        ctx.arc(midU, midV, Math.min(w, h) * 0.2 + extra, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    tracePaths(1.2);
    ctx.fillStyle = '#e2dacb';
    tracePaths(0);

    if (kind === 'clinic_gym' && padBox) {
      const pw = padBox.uMax - padBox.uMin;
      const ph = padBox.vMax - padBox.vMin;
      ctx.fillStyle = GROUND_PALETTE.inkOutline;
      ctx.fillRect(padBox.uMin - 1.3, padBox.vMin - 1.3, pw + 2.6, ph + 2.6);
      ctx.fillStyle = '#5ea8b5';
      ctx.fillRect(padBox.uMin, padBox.vMin, pw, ph);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 1.0;
      ctx.strokeRect(padBox.uMin + 2.2, padBox.vMin + 2.2, Math.max(2, pw - 4.4), Math.max(2, ph - 4.4));
    }
  }

  ctx.restore();
}

/**
 * Draws a short cobblestone driveway pad in front of a residential home garage (baked into static ground).
 */
export function drawGarageDriveway(ctx: CanvasRenderingContext2D, dw: GarageDrivewaySpec) {
  const w = dw.uMax - dw.uMin;
  const h = dw.vMax - dw.vMin;
  if (w < 2 || h < 2) return;

  ctx.save();
  ctx.fillStyle = '#b4bcc6';
  ctx.fillRect(dw.uMin, dw.vMin, w, h);

  ctx.strokeStyle = 'rgba(30, 41, 59, 0.28)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  for (let u = dw.uMin + 3.2; u < dw.uMax - 0.8; u += 3.2) {
    ctx.moveTo(u, dw.vMin);
    ctx.lineTo(u, dw.vMax);
  }
  for (let v = dw.vMin + 3.2; v < dw.vMax - 0.8; v += 3.2) {
    ctx.moveTo(dw.uMin, v);
    ctx.lineTo(dw.uMax, v);
  }
  ctx.stroke();

  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.1;
  ctx.strokeRect(dw.uMin, dw.vMin, w, h);
  ctx.restore();
}

export function drawAccessRoadStrip(
  ctx: CanvasRenderingContext2D,
  road: ResidentialAccessRoad,
  halfWidth: number
) {
  if (road.axis === 'u') {
    ctx.fillRect(
      road.coord - halfWidth,
      road.startCoord,
      halfWidth * 2,
      road.endCoord - road.startCoord
    );
  } else {
    ctx.fillRect(
      road.startCoord,
      road.coord - halfWidth,
      road.endCoord - road.startCoord,
      halfWidth * 2
    );
  }
}

export function drawAccessRoadSidewalkJoints(
  ctx: CanvasRenderingContext2D,
  road: ResidentialAccessRoad
) {
  const startStreet = ALL_STREETS.find((s) => s.id === road.startStreetId);
  const endStreet = ALL_STREETS.find((s) => s.id === road.endStreetId);
  const trimStart = startStreet ? startStreet.asphaltWidth / 2 + startStreet.sidewalkWidth + 3 : 24;
  const trimEnd = endStreet ? endStreet.asphaltWidth / 2 + endStreet.sidewalkWidth + 3 : 24;
  const a = road.startCoord + trimStart;
  const b = road.endCoord - trimEnd;
  if (b - a < 16) return;

  const outerHalf = road.asphaltWidth / 2 + road.sidewalkWidth;
  const innerHalf = road.asphaltWidth / 2 + 2.2;
  const pitch = 11;

  ctx.save();
  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  for (let t = Math.ceil(a / pitch) * pitch; t <= b; t += pitch) {
    if (road.axis === 'u') {
      ctx.moveTo(road.coord - outerHalf, t);
      ctx.lineTo(road.coord - innerHalf, t);
      ctx.moveTo(road.coord + innerHalf, t);
      ctx.lineTo(road.coord + outerHalf, t);
    } else {
      ctx.moveTo(t, road.coord - outerHalf);
      ctx.lineTo(t, road.coord - innerHalf);
      ctx.moveTo(t, road.coord + innerHalf);
      ctx.lineTo(t, road.coord + outerHalf);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function drawAccessRoadMarkings(ctx: CanvasRenderingContext2D, road: ResidentialAccessRoad) {
  const startStreet = ALL_STREETS.find((s) => s.id === road.startStreetId);
  const endStreet = ALL_STREETS.find((s) => s.id === road.endStreetId);
  const trimStart = startStreet ? startStreet.asphaltWidth / 2 + startStreet.sidewalkWidth + 8 : 28;
  const trimEnd = endStreet ? endStreet.asphaltWidth / 2 + endStreet.sidewalkWidth + 8 : 28;
  const a = road.startCoord + trimStart;
  const b = road.endCoord - trimEnd;
  if (b - a < 24) return;

  ctx.save();
  // Crisp white dashed 2-lane centerline for narrow residential street
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.86)';
  ctx.lineWidth = 1.3;
  ctx.setLineDash([8, 9]);
  ctx.beginPath();
  if (road.axis === 'u') {
    ctx.moveTo(road.coord, a);
    ctx.lineTo(road.coord, b);
  } else {
    ctx.moveTo(a, road.coord);
    ctx.lineTo(b, road.coord);
  }
  ctx.stroke();

  // Crisp white yield/stop bars at both T-junction exits
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(248, 250, 252, 0.86)';
  const halfBar = road.asphaltWidth / 2 - 2.8;
  if (road.axis === 'u') {
    ctx.fillRect(road.coord - halfBar, a - 4, halfBar * 2, 1.9);
    ctx.fillRect(road.coord - halfBar, b + 2.2, halfBar * 2, 1.9);
  } else {
    ctx.fillRect(a - 4, road.coord - halfBar, 1.9, halfBar * 2);
    ctx.fillRect(b + 2.2, road.coord - halfBar, 1.9, halfBar * 2);
  }

  ctx.restore();
}

export function drawStreetStrip(
  ctx: CanvasRenderingContext2D,
  street: StreetSpec,
  halfWidth: number
) {
  for (const [sMin, sMax] of street.spans) {
    if (street.axis === 'u') {
      // Fixed u, spans along v
      ctx.fillRect(street.coord - halfWidth, sMin, halfWidth * 2, sMax - sMin);
    } else {
      // Fixed v, spans along u
      ctx.fillRect(sMin, street.coord - halfWidth, sMax - sMin, halfWidth * 2);
    }
  }
}

/**
 * Computes clear open intervals along a street's sidewalks between cross-street sidewalks
 * and roundabouts so paving slab division lines stop cleanly before corner aprons.
 */
function getClearSidewalkIntervals(
  street: StreetSpec,
  spanMin: number,
  spanMax: number
): Array<[number, number]> {
  const blocked: Array<[number, number]> = [];
  const crossStreets = street.axis === 'u' ? V_STREETS : U_STREETS;

  for (const cross of crossStreets) {
    if (cross.coord < spanMin - 120 || cross.coord > spanMax + 120) continue;
    if (!streetCoversValue(cross, street.coord)) continue;

    const u = street.axis === 'u' ? street.coord : cross.coord;
    const v = street.axis === 'u' ? cross.coord : street.coord;
    const rb = getRoundaboutAt(u, v);

    if (rb) {
      const clearDist = rb.outerSidewalkRadius + 2;
      blocked.push([cross.coord - clearDist, cross.coord + clearDist]);
    } else {
      const clearDist = cross.asphaltWidth / 2 + cross.sidewalkWidth + 2;
      blocked.push([cross.coord - clearDist, cross.coord + clearDist]);
    }
  }

  for (const ar of RESIDENTIAL_ACCESS_ROADS) {
    if (ar.startStreetId === street.id || ar.endStreetId === street.id) {
      const arHalf = ar.asphaltWidth / 2 + ar.sidewalkWidth + 2;
      blocked.push([ar.coord - arHalf, ar.coord + arHalf]);
    }
  }

  if (street.axis === 'u' && Math.abs(street.coord - BASE_DEPOT.exitU) < 1) {
    const dHalf = BASE_DEPOT.drivewayAsphaltWidth / 2 + BASE_DEPOT.drivewaySidewalkWidth + 2;
    blocked.push([BASE_DEPOT.exitV - dHalf, BASE_DEPOT.exitV + dHalf]);
  }

  blocked.sort((a, b) => a[0] - b[0]);

  const intervals: Array<[number, number]> = [];
  let cursor = spanMin;
  for (const [bMin, bMax] of blocked) {
    if (bMin > cursor + 8) {
      intervals.push([cursor, Math.min(bMin, spanMax)]);
    }
    cursor = Math.max(cursor, bMax);
  }
  if (spanMax > cursor + 8) {
    intervals.push([cursor, spanMax]);
  }
  return intervals;
}

/**
 * Draws crisp paving-slab joints across both warm cream-sand sidewalks of a street,
 * plus subtle longitudinal curb-stone backing lines.
 */
export function drawStreetSidewalkJoints(ctx: CanvasRenderingContext2D, street: StreetSpec) {
  const outerHalf = street.asphaltWidth / 2 + street.sidewalkWidth;
  const curbLineHalf = street.asphaltWidth / 2 + 3.0;
  const pitch = street.kind === 'avenue' ? 14 : 12;

  ctx.save();
  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.9;
  ctx.beginPath();

  for (const [sMin, sMax] of street.spans) {
    const intervals = getClearSidewalkIntervals(street, sMin, sMax);
    for (const [a, b] of intervals) {
      // Longitudinal inner curbstone joint separating curb blocks from sidewalk slabs
      if (street.axis === 'u') {
        ctx.moveTo(street.coord - curbLineHalf, a);
        ctx.lineTo(street.coord - curbLineHalf, b);
        ctx.moveTo(street.coord + curbLineHalf, a);
        ctx.lineTo(street.coord + curbLineHalf, b);
      } else {
        ctx.moveTo(a, street.coord - curbLineHalf);
        ctx.lineTo(b, street.coord - curbLineHalf);
        ctx.moveTo(a, street.coord + curbLineHalf);
        ctx.lineTo(b, street.coord + curbLineHalf);
      }

      // Perpendicular sidewalk paving slab division joints
      const firstTick = Math.ceil(a / pitch) * pitch;
      for (let t = firstTick; t <= b; t += pitch) {
        if (street.axis === 'u') {
          ctx.moveTo(street.coord - outerHalf, t);
          ctx.lineTo(street.coord - curbLineHalf, t);
          ctx.moveTo(street.coord + curbLineHalf, t);
          ctx.lineTo(street.coord + outerHalf, t);
        } else {
          ctx.moveTo(t, street.coord - outerHalf);
          ctx.lineTo(t, street.coord - curbLineHalf);
          ctx.moveTo(t, street.coord + curbLineHalf);
          ctx.lineTo(t, street.coord + outerHalf);
        }
      }
    }
  }

  ctx.stroke();
  ctx.restore();
}

function getBusStopGeometryMetrics(stop: BusStopSpec) {
  const bayPerpMin = stop.streetAxis === 'u' ? stop.bayRect.uMin : stop.bayRect.vMin;
  const bayPerpMax = stop.streetAxis === 'u' ? stop.bayRect.uMax : stop.bayRect.vMax;
  const asphaltHalf = Math.min(
    Math.abs(bayPerpMin - stop.streetCoord),
    Math.abs(bayPerpMax - stop.streetCoord)
  );
  const bayOuter = asphaltHalf + stop.bayDepth;
  const platformOuter = bayOuter + stop.platformDepth;
  const streetSidewalkOuter = asphaltHalf + AVENUE_SIDEWALK_WIDTH;
  const halfFlat = stop.bayFlatLength * 0.5;
  const entrySpan = halfFlat + stop.entryTaperLength;
  const exitSpan = halfFlat + stop.exitTaperLength;
  const tanHalfEntry =
    (Math.hypot(stop.entryTaperLength, stop.bayDepth) - stop.entryTaperLength) / stop.bayDepth;
  const tanHalfExit =
    (Math.hypot(stop.exitTaperLength, stop.bayDepth) - stop.exitTaperLength) / stop.bayDepth;
  return {
    asphaltHalf,
    bayOuter,
    platformOuter,
    streetSidewalkOuter,
    halfFlat,
    entrySpan,
    exitSpan,
    tanHalfEntry,
    tanHalfExit,
  };
}

function busStopIsoPt(
  stop: BusStopSpec,
  alongTravel: number,
  perpFromAxis: number
): { u: number; v: number } {
  const along = stop.centerAlong + stop.travelDir * alongTravel;
  const perp = stop.streetCoord + stop.sideSign * perpFromAxis;
  return stop.streetAxis === 'u' ? { u: perp, v: along } : { u: along, v: perp };
}

function traceBusStopPolygon(
  ctx: CanvasRenderingContext2D,
  stop: BusStopSpec,
  coords: ReadonlyArray<readonly [number, number]>
) {
  ctx.beginPath();
  for (let i = 0; i < coords.length; i++) {
    const pt = busStopIsoPt(stop, coords[i][0], coords[i][1]);
    if (i === 0) ctx.moveTo(pt.u, pt.v);
    else ctx.lineTo(pt.u, pt.v);
  }
  ctx.closePath();
}

/**
 * Draws the smooth trapezoidal sidewalk apron wrapping behind a recessed bus stop bay
 * in isometric (u, v) space across 3 synchronized passes:
 *  - 'ink': dark outer sidewalk ink contour (#1e293b)
 *  - 'surface': warm cream-sand sidewalk pavement (#dfd9ce) merging seamlessly with the street sidewalk
 *  - 'joints': paving slab seams + high-contrast yellow tactile warning strip for visually impaired riders
 */
export function drawBusStopSidewalkApron(
  ctx: CanvasRenderingContext2D,
  stop: BusStopSpec,
  phase: 'ink' | 'surface' | 'joints'
) {
  const m = getBusStopGeometryMetrics(stop);
  const apronPts: ReadonlyArray<readonly [number, number]> = [
    [-m.entrySpan - 4.0, m.asphaltHalf + 2.0],
    [-m.entrySpan - 4.0, m.streetSidewalkOuter],
    [-m.halfFlat - 2.0, m.platformOuter],
    [m.halfFlat + 2.0, m.platformOuter],
    [m.exitSpan + 4.0, m.streetSidewalkOuter],
    [m.exitSpan + 4.0, m.asphaltHalf + 2.0],
  ];

  ctx.save();
  if (phase === 'ink') {
    ctx.fillStyle = GROUND_PALETTE.inkOutline;
    traceBusStopPolygon(ctx, stop, [
      [-m.entrySpan - 5.5, m.asphaltHalf + 2.0],
      [-m.entrySpan - 5.5, m.streetSidewalkOuter + 1.85],
      [-m.halfFlat - 2.7, m.platformOuter + 1.85],
      [m.halfFlat + 2.7, m.platformOuter + 1.85],
      [m.exitSpan + 5.5, m.streetSidewalkOuter + 1.85],
      [m.exitSpan + 5.5, m.asphaltHalf + 2.0],
    ]);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (phase === 'surface') {
    ctx.fillStyle = GROUND_PALETTE.sidewalkFill;
    traceBusStopPolygon(ctx, stop, apronPts);
    ctx.fill();
    ctx.restore();
    return;
  }

  // phase === 'joints': paving-slab divisions + yellow tactile boarding strip clipped strictly inside apron
  traceBusStopPolygon(ctx, stop, apronPts);
  ctx.clip();

  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.88;
  ctx.beginPath();

  // Longitudinal slab seams along the widened platform behind the bay curb
  const seam1 = m.bayOuter + 2.9;
  const seam2 = m.bayOuter + 6.3;
  for (const seamPerp of [seam1, seam2]) {
    const a = busStopIsoPt(stop, -m.halfFlat - 1.6, seamPerp);
    const b = busStopIsoPt(stop, m.halfFlat + 1.6, seamPerp);
    ctx.moveTo(a.u, a.v);
    ctx.lineTo(b.u, b.v);
  }

  // Transverse paving slab joints every 7u across the boarding platform & wing approaches
  for (let along = -m.halfFlat; along <= m.halfFlat + 0.1; along += 7) {
    const p0 = busStopIsoPt(stop, along, seam1);
    const p1 = busStopIsoPt(stop, along, m.platformOuter);
    ctx.moveTo(p0.u, p0.v);
    ctx.lineTo(p1.u, p1.v);
  }
  for (const wingAlong of [-m.halfFlat - 5.5, -m.halfFlat - 11.0, m.halfFlat + 5.5, m.halfFlat + 11.0]) {
    const p0 = busStopIsoPt(stop, wingAlong, m.asphaltHalf + 2.5);
    const p1 = busStopIsoPt(stop, wingAlong, m.platformOuter);
    ctx.moveTo(p0.u, p0.v);
    ctx.lineTo(p1.u, p1.v);
  }
  ctx.stroke();

  // High-contrast yellow tactile guidance strip for visually impaired passengers along platform edge
  const tactInner = m.bayOuter + 2.95;
  const tactOuter = m.bayOuter + 4.15;
  const tactStart = -m.halfFlat + 2.2;
  const tactEnd = m.halfFlat - 2.2;

  traceBusStopPolygon(ctx, stop, [
    [tactStart, tactInner],
    [tactStart, tactOuter],
    [tactEnd, tactOuter],
    [tactEnd, tactInner],
  ]);
  ctx.fillStyle = GROUND_PALETTE.markingYellow;
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 53, 15, 0.58)';
  ctx.lineWidth = 0.55;
  ctx.stroke();

  // Fine tactile rib/stud ticks along the yellow strip
  ctx.strokeStyle = 'rgba(146, 64, 14, 0.48)';
  ctx.lineWidth = 0.65;
  ctx.beginPath();
  for (let along = tactStart + 1.8; along <= tactEnd - 1.2; along += 2.2) {
    const t0 = busStopIsoPt(stop, along, tactInner + 0.2);
    const t1 = busStopIsoPt(stop, along, tactOuter - 0.2);
    ctx.moveTo(t0.u, t0.v);
    ctx.lineTo(t1.u, t1.v);
  }
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the recessed trapezoidal bus stop bay seamlessly cut into the sidewalk:
 *  - Continuous light stone curb cap & sharp dark ink contour along the 3 sidewalk sides ONLY
 *    (roadway side stays 100% open and flush with street asphalt, zero double curbs!)
 *  - Contrasting concrete-paver bay surface (#4b5360) with subtle staggered paver joint grid
 *  - Crisp dashed white separator line showing the adjacent travel lane stays open
 *  - Polish P-17 yellow bus-stop zigzag marking (#facc15) & directional BUS stencil
 */
export function drawBusStopBaySurface(
  ctx: CanvasRenderingContext2D,
  stop: BusStopSpec,
  asphaltFill: CanvasPattern | string
) {
  const m = getBusStopGeometryMetrics(stop);
  const entrySlope = stop.entryTaperLength / stop.bayDepth;
  const exitSlope = stop.exitTaperLength / stop.bayDepth;

  const entryAlongAt = (offsetD: number, perp: number) =>
    -m.entrySpan - offsetD * m.tanHalfEntry + (perp - (m.asphaltHalf + offsetD)) * entrySlope;
  const exitAlongAt = (offsetD: number, perp: number) =>
    m.exitSpan + offsetD * m.tanHalfExit - (perp - (m.asphaltHalf + offsetD)) * exitSlope;

  const traceMiterBay = (offsetD: number, roadPerp: number) => {
    traceBusStopPolygon(ctx, stop, [
      [entryAlongAt(offsetD, roadPerp), roadPerp],
      [-m.halfFlat - offsetD * m.tanHalfEntry, m.bayOuter + offsetD],
      [m.halfFlat + offsetD * m.tanHalfExit, m.bayOuter + offsetD],
      [exitAlongAt(offsetD, roadPerp), roadPerp],
    ]);
  };

  ctx.save();

  // 1. Continuous light stone curb highlight along the 3 outer bay walls (+2.9u matching street curb)
  ctx.fillStyle = GROUND_PALETTE.sidewalkHighlight;
  traceMiterBay(2.9, m.asphaltHalf + 2.9);
  ctx.fill();

  // 2. Sharp dark ink curb contour along the 3 outer bay walls (+1.75u matching street curb ink)
  ctx.fillStyle = GROUND_PALETTE.inkOutline;
  traceMiterBay(1.75, m.asphaltHalf + 1.75);
  ctx.fill();

  // 3. Sunken curb gutter shadow band inside the 3 bay walls (0u..1.6u)
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  traceMiterBay(0, m.asphaltHalf);
  ctx.fill();

  // 4. Seamless roadway-mouth asphalt merge (erases straight street curb/gutter across the bay opening)
  const mouthStart = -m.entrySpan + 1.6 * m.tanHalfEntry;
  const mouthEnd = m.exitSpan - 1.6 * m.tanHalfExit;
  ctx.fillStyle = asphaltFill;
  traceBusStopPolygon(ctx, stop, [
    [mouthStart, m.asphaltHalf - 2.4],
    [mouthStart, m.asphaltHalf - 1.5],
    [mouthEnd, m.asphaltHalf - 1.5],
    [mouthEnd, m.asphaltHalf - 2.4],
  ]);
  ctx.fill();
  traceMiterBay(-1.6, m.asphaltHalf - 1.6);
  ctx.fill();

  // 5. Contrasting reinforced concrete-paver bay surface (#4b5360) with staggered block joint grid
  const padStartPerp = m.asphaltHalf - 0.1;
  ctx.save();
  traceMiterBay(-1.6, padStartPerp);
  ctx.clip();

  ctx.fillStyle = '#4b5360';
  traceMiterBay(-1.6, padStartPerp);
  ctx.fill();

  // Subtle cool concrete block paver grid (longitudinal courses + staggered cross joints)
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
  ctx.lineWidth = 0.72;
  ctx.beginPath();
  let rowIdx = 0;
  for (let perp = padStartPerp + 2.6; perp < m.bayOuter - 1.4; perp += 2.8) {
    const a = busStopIsoPt(stop, -m.entrySpan, perp);
    const b = busStopIsoPt(stop, m.exitSpan, perp);
    ctx.moveTo(a.u, a.v);
    ctx.lineTo(b.u, b.v);
    rowIdx++;
  }
  let coursePerp = padStartPerp;
  rowIdx = 0;
  while (coursePerp < m.bayOuter - 1.4) {
    const nextPerp = Math.min(m.bayOuter - 1.4, coursePerp + 2.8);
    const stagger = (rowIdx & 1) === 0 ? 0 : 2.1;
    for (let along = -m.entrySpan + stagger; along <= m.exitSpan; along += 4.2) {
      const p0 = busStopIsoPt(stop, along, coursePerp);
      const p1 = busStopIsoPt(stop, along, nextPerp);
      ctx.moveTo(p0.u, p0.v);
      ctx.lineTo(p1.u, p1.v);
    }
    coursePerp = nextPerp;
    rowIdx++;
  }
  ctx.stroke();

  // Subtle top concrete specular sheen along the inner bay seam
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.12)';
  ctx.lineWidth = 1.0;
  const rimA = busStopIsoPt(stop, -m.entrySpan, padStartPerp + 0.45);
  const rimB = busStopIsoPt(stop, m.exitSpan, padStartPerp + 0.45);
  ctx.beginPath();
  ctx.moveTo(rimA.u, rimA.v);
  ctx.lineTo(rimB.u, rimB.v);
  ctx.stroke();

  ctx.restore();

  // 6. Crisp dashed white separator line between the open right travel lane and the bus bay
  const sepPerp = m.asphaltHalf - 0.85;
  const sepA = busStopIsoPt(stop, -m.entrySpan + 1.5, sepPerp);
  const sepB = busStopIsoPt(stop, m.exitSpan - 1.5, sepPerp);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'butt';
  ctx.setLineDash([5.5, 4.5]);
  ctx.beginPath();
  ctx.moveTo(sepA.u, sepA.v);
  ctx.lineTo(sepB.u, sepB.v);
  ctx.stroke();
  ctx.setLineDash([]);

  // 7. Polish P-17 yellow bus-stop zigzag marking (#facc15) flanking the central BUS stencil
  const zigInner = m.asphaltHalf + 1.3;
  const zigOuter = m.bayOuter - 2.3;
  const drawZigzagRun = (startAlong: number, endAlong: number, teeth: number) => {
    const aIn = busStopIsoPt(stop, startAlong, zigInner);
    const bIn = busStopIsoPt(stop, endAlong, zigInner);
    const aOut = busStopIsoPt(stop, startAlong, zigOuter);
    const bOut = busStopIsoPt(stop, endAlong, zigOuter);

    ctx.strokeStyle = GROUND_PALETTE.markingYellow;
    ctx.lineWidth = 1.25;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'square';
    ctx.beginPath();
    // Outer & inner P-17 framing lines
    ctx.moveTo(aIn.u, aIn.v);
    ctx.lineTo(bIn.u, bIn.v);
    ctx.moveTo(aOut.u, aOut.v);
    ctx.lineTo(bOut.u, bOut.v);

    // Sawtooth zigzag connecting inner & outer lines
    const halfStep = (endAlong - startAlong) / (teeth * 2);
    for (let k = 0; k <= teeth * 2; k++) {
      const along = startAlong + k * halfStep;
      const perp = (k & 1) === 0 ? zigInner : zigOuter;
      const pt = busStopIsoPt(stop, along, perp);
      if (k === 0) ctx.moveTo(pt.u, pt.v);
      else ctx.lineTo(pt.u, pt.v);
    }
    ctx.stroke();
  };

  drawZigzagRun(-m.halfFlat + 0.8, -9.2, 3);
  drawZigzagRun(9.2, m.halfFlat - 0.8, 3);

  // 8. Bold directional BUS stencil centered inside the bay, oriented along travelDir (non-mirrored)
  const textCenter = busStopIsoPt(stop, 0, (zigInner + zigOuter) * 0.5);
  const tu = stop.streetAxis === 'u' ? 0 : stop.travelDir;
  const tv = stop.streetAxis === 'u' ? stop.travelDir : 0;
  const nu = stop.streetAxis === 'u' ? stop.sideSign : 0;
  const nv = stop.streetAxis === 'u' ? 0 : stop.sideSign;

  ctx.save();
  ctx.transform(tu, tv, nu, nv, textCenter.u, textCenter.v);
  ctx.scale(1.14, 1.0);
  ctx.font = '900 6.1px "Segoe UI", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.lineWidth = 1.05;
  ctx.strokeText('BUS', 0, 0.25);
  ctx.fillStyle = GROUND_PALETTE.markingYellow;
  ctx.fillText('BUS', 0, 0.25);
  ctx.restore();

  ctx.restore();
}

/**
 * Draws neat radial sidewalk paving-slab joints around a roundabout's outer sidewalk ring,
 * skipping the 4 straight avenue approach mouths.
 */
export function drawRoundaboutSidewalkJoints(ctx: CanvasRenderingContext2D, rb: RoundaboutSpec) {
  const innerR = rb.outerAsphaltRadius + 2.8;
  const outerR = rb.outerSidewalkRadius;
  const stepAngle = Math.PI / 18; // every 10 deg
  const approachHalfAngle = Math.asin(Math.min(0.95, 34 / innerR));

  ctx.save();
  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.9;
  ctx.beginPath();

  for (let k = 0; k < 36; k++) {
    const theta = k * stepAngle;
    // Skip angles overlapping the 4 cardinal avenue entries (0, pi/2, pi, 3pi/2)
    const modQuarter = theta % (Math.PI / 2);
    const distToCardinal = Math.min(modQuarter, Math.PI / 2 - modQuarter);
    if (distToCardinal < approachHalfAngle) continue;

    const c = Math.cos(theta);
    const s = Math.sin(theta);
    ctx.moveTo(rb.u + c * innerR, rb.v + s * innerR);
    ctx.lineTo(rb.u + c * outerR, rb.v + s * outerR);
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Computes clear open intervals along a street between intersections & roundabouts
 * so lane markings stop cleanly before crosswalks and circular rings.
 */
function getClearMarkingIntervals(
  street: StreetSpec,
  spanMin: number,
  spanMax: number
): Array<[number, number]> {
  const blocked: Array<[number, number]> = [];
  const crossStreets = street.axis === 'u' ? V_STREETS : U_STREETS;

  for (const cross of crossStreets) {
    if (cross.coord < spanMin - 120 || cross.coord > spanMax + 120) continue;
    if (!streetCoversValue(cross, street.coord)) continue;

    const u = street.axis === 'u' ? street.coord : cross.coord;
    const v = street.axis === 'u' ? cross.coord : street.coord;
    const rb = getRoundaboutAt(u, v);

    if (rb) {
      // Clear out to outside of roundabout approach crosswalk
      const clearDist = rb.outerSidewalkRadius + 30;
      blocked.push([cross.coord - clearDist, cross.coord + clearDist]);
    } else {
      // Clear out past cross-street sidewalk + zebra crosswalk
      const clearDist = cross.asphaltWidth / 2 + cross.sidewalkWidth + 24;
      blocked.push([cross.coord - clearDist, cross.coord + clearDist]);
    }
  }

  // Also leave a tiny neat gap where BAZA driveway joins Central Main Avenue
  if (street.axis === 'u' && Math.abs(street.coord - BASE_DEPOT.exitU) < 1) {
    const dHalf = BASE_DEPOT.drivewayAsphaltWidth / 2 + 4;
    blocked.push([BASE_DEPOT.exitV - dHalf, BASE_DEPOT.exitV + dHalf]);
  }

  // Leave clean T-junction marking gaps where residential access roads join bordering streets
  for (const ar of RESIDENTIAL_ACCESS_ROADS) {
    if (ar.startStreetId === street.id || ar.endStreetId === street.id) {
      const arHalf = ar.asphaltWidth / 2 + ar.sidewalkWidth + 6;
      blocked.push([ar.coord - arHalf, ar.coord + arHalf]);
    }
  }

  blocked.sort((a, b) => a[0] - b[0]);

  const intervals: Array<[number, number]> = [];
  let cursor = spanMin;
  for (const [bMin, bMax] of blocked) {
    if (bMin > cursor + 8) {
      intervals.push([cursor, Math.min(bMin, spanMax)]);
    }
    cursor = Math.max(cursor, bMax);
  }
  if (spanMax > cursor + 8) {
    intervals.push([cursor, spanMax]);
  }
  return intervals;
}

function drawStormDrainGrate(
  ctx: CanvasRenderingContext2D,
  centerU: number,
  centerV: number,
  axis: 'u' | 'v'
) {
  const len = 6.2;
  const thick = 3.2;
  const w = axis === 'u' ? thick : len;
  const h = axis === 'u' ? len : thick;
  const x0 = centerU - w * 0.5;
  const y0 = centerV - h * 0.5;

  // Recessed iron drain pit + sharp dark ink border
  ctx.fillStyle = '#202630';
  ctx.fillRect(x0, y0, w, h);
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.05;
  ctx.strokeRect(x0, y0, w, h);

  // Crisp metallic grate bars
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  if (axis === 'u') {
    for (let dy = 1.4; dy < h - 0.8; dy += 1.55) {
      ctx.moveTo(x0 + 0.5, y0 + dy);
      ctx.lineTo(x0 + w - 0.5, y0 + dy);
    }
  } else {
    for (let dx = 1.4; dx < w - 0.8; dx += 1.55) {
      ctx.moveTo(x0 + dx, y0 + 0.5);
      ctx.lineTo(x0 + dx, y0 + h - 0.5);
    }
  }
  ctx.stroke();
}

function drawManholeCover(ctx: CanvasRenderingContext2D, u: number, v: number) {
  const r = 3.1;

  // Outer cast-iron ring with sharp ink contour
  ctx.fillStyle = '#525b68';
  ctx.beginPath();
  ctx.arc(u, v, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Inner concentric cast-iron detail ring & cross-ribs
  ctx.strokeStyle = '#2a303a';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(u, v, r * 0.62, 0, Math.PI * 2);
  ctx.moveTo(u - r * 0.45, v);
  ctx.lineTo(u + r * 0.45, v);
  ctx.moveTo(u, v - r * 0.45);
  ctx.lineTo(u, v + r * 0.45);
  ctx.stroke();
}

/**
 * Draws crisp deterministic roadside storm drain grates along curbs and sparse
 * cast-iron manhole covers on clear street intervals (never overlapping crosswalks).
 */
export function drawStreetCurbDetails(ctx: CanvasRenderingContext2D, street: StreetSpec) {
  const halfAsphalt = street.asphaltWidth / 2;
  const drainOffset = halfAsphalt - 3.3;
  const manholeOffset = street.kind === 'avenue' ? halfAsphalt * 0.28 : halfAsphalt * 0.34;
  const drainSpacing = 148;
  const streetStops = PROCEDURAL_BUS_STOPS.filter((bs) => bs.streetId === street.id);
  const isInsideBusBayOpening = (sideSign: 1 | -1, alongPos: number) =>
    streetStops.some(
      (bs) => bs.sideSign === sideSign && Math.abs(alongPos - bs.centerAlong) <= 36
    );

  ctx.save();
  for (const [sMin, sMax] of street.spans) {
    const intervals = getClearMarkingIntervals(street, sMin, sMax);
    for (const [a, b] of intervals) {
      const spanLen = b - a;
      if (spanLen < 42) continue;

      const startPos = a + 20;
      const endPos = b - 20;

      // Curbside storm drains on both edges of the street (skipping recessed bus stop bay openings)
      for (let pos = startPos; pos <= endPos; pos += drainSpacing) {
        if (street.axis === 'u') {
          if (!isInsideBusBayOpening(-1, pos)) {
            drawStormDrainGrate(ctx, street.coord - drainOffset, pos, 'u');
          }
          if (!isInsideBusBayOpening(1, pos)) {
            drawStormDrainGrate(ctx, street.coord + drainOffset, pos, 'u');
          }
        } else {
          if (!isInsideBusBayOpening(-1, pos)) {
            drawStormDrainGrate(ctx, pos, street.coord - drainOffset, 'v');
          }
          if (!isInsideBusBayOpening(1, pos)) {
            drawStormDrainGrate(ctx, pos, street.coord + drainOffset, 'v');
          }
        }
      }

      // Sparse cast-iron manhole cover near midpoint of longer street segments
      if (spanLen >= 110) {
        const mid = (a + b) * 0.5;
        const sideSign = ((Math.round(street.coord + mid) & 1) === 0 ? 1 : -1);
        if (street.axis === 'u') {
          drawManholeCover(ctx, street.coord + sideSign * manholeOffset, mid);
        } else {
          drawManholeCover(ctx, mid, street.coord + sideSign * manholeOffset);
        }
      }
    }
  }
  ctx.restore();
}

export function drawStreetMarkings(ctx: CanvasRenderingContext2D, street: StreetSpec) {
  const halfAsphalt = street.asphaltWidth / 2;
  const streetStops = PROCEDURAL_BUS_STOPS.filter((bs) => bs.streetId === street.id);

  const subtractBusStopGaps = (
    a: number,
    b: number,
    sideSign: 1 | -1
  ): Array<[number, number]> => {
    const gaps: Array<[number, number]> = [];
    for (let i = 0; i < streetStops.length; i++) {
      const bs = streetStops[i];
      if (bs.sideSign !== sideSign) continue;
      const halfOpen =
        bs.bayFlatLength * 0.5 + Math.max(bs.entryTaperLength, bs.exitTaperLength) + 1.5;
      const g0 = bs.centerAlong - halfOpen;
      const g1 = bs.centerAlong + halfOpen;
      if (g1 > a && g0 < b) {
        gaps.push([g0, g1]);
      }
    }
    if (gaps.length === 0) return [[a, b]];
    gaps.sort((x, y) => x[0] - y[0]);
    const out: Array<[number, number]> = [];
    let cur = a;
    for (let i = 0; i < gaps.length; i++) {
      const [g0, g1] = gaps[i];
      if (g0 > cur + 2) out.push([cur, Math.min(g0, b)]);
      cur = Math.max(cur, g1);
    }
    if (b > cur + 2) out.push([cur, b]);
    return out;
  };

  for (const [sMin, sMax] of street.spans) {
    const intervals = getClearMarkingIntervals(street, sMin, sMax);
    if (intervals.length === 0) continue;

    // 1. Subtle crisp white shoulder edge lines (cleanly broken across recessed bus stop bays)
    ctx.save();
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.36)';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    const shoulder = halfAsphalt - 2.9;
    for (const [a, b] of intervals) {
      for (const sideSign of [-1, 1] as const) {
        const subIntervals = subtractBusStopGaps(a, b, sideSign);
        const perpCoord = street.coord + sideSign * shoulder;
        for (let k = 0; k < subIntervals.length; k++) {
          const [sa, sb] = subIntervals[k];
          if (street.axis === 'u') {
            ctx.moveTo(perpCoord, sa);
            ctx.lineTo(perpCoord, sb);
          } else {
            ctx.moveTo(sa, perpCoord);
            ctx.lineTo(sb, perpCoord);
          }
        }
      }
    }
    ctx.stroke();

    if (street.kind === 'avenue') {
      // 2. Vivid double yellow solid centerlines on main avenues
      ctx.strokeStyle = GROUND_PALETTE.markingYellow;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      const yellowOffset = 2.15;
      for (const [a, b] of intervals) {
        if (street.axis === 'u') {
          ctx.moveTo(street.coord - yellowOffset, a);
          ctx.lineTo(street.coord - yellowOffset, b);
          ctx.moveTo(street.coord + yellowOffset, a);
          ctx.lineTo(street.coord + yellowOffset, b);
        } else {
          ctx.moveTo(a, street.coord - yellowOffset);
          ctx.lineTo(b, street.coord - yellowOffset);
          ctx.moveTo(a, street.coord + yellowOffset);
          ctx.lineTo(b, street.coord + yellowOffset);
        }
      }
      ctx.stroke();

      // 3. Sharp white dashed lane dividers on each half of the 4-lane avenue
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([12, 12]);
      ctx.beginPath();
      const laneOffset = halfAsphalt * 0.52;
      for (const [a, b] of intervals) {
        if (street.axis === 'u') {
          ctx.moveTo(street.coord - laneOffset, a);
          ctx.lineTo(street.coord - laneOffset, b);
          ctx.moveTo(street.coord + laneOffset, a);
          ctx.lineTo(street.coord + laneOffset, b);
        } else {
          ctx.moveTo(a, street.coord - laneOffset);
          ctx.lineTo(b, street.coord - laneOffset);
          ctx.moveTo(a, street.coord + laneOffset);
          ctx.lineTo(b, street.coord + laneOffset);
        }
      }
      ctx.stroke();
    } else {
      // Local streets: crisp bright white dashed centerline
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
      ctx.lineWidth = 1.55;
      ctx.setLineDash([10, 11]);
      ctx.beginPath();
      for (const [a, b] of intervals) {
        if (street.axis === 'u') {
          ctx.moveTo(street.coord, a);
          ctx.lineTo(street.coord, b);
        } else {
          ctx.moveTo(a, street.coord);
          ctx.lineTo(b, street.coord);
        }
      }
      ctx.stroke();
    }

    ctx.restore();
  }
}

function drawZebraCrosswalk(
  ctx: CanvasRenderingContext2D,
  centerU: number,
  centerV: number,
  axis: 'u' | 'v',
  asphaltWidth: number,
  depth = 14
) {
  const half = asphaltWidth / 2 - 3.5;
  const stripeWidth = 3.2;
  const stripeGap = 3.2;
  const step = stripeWidth + stripeGap;

  ctx.save();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.48)';
  ctx.lineWidth = 0.65;

  if (axis === 'u') {
    // Crossing a u-street (road runs along v), stripes run along v, arrayed across u
    for (let offset = -half + stripeWidth / 2; offset <= half - stripeWidth / 2 + 0.1; offset += step) {
      const rx = centerU + offset - stripeWidth / 2;
      const ry = centerV - depth / 2;
      ctx.fillRect(rx, ry, stripeWidth, depth);
      ctx.strokeRect(rx, ry, stripeWidth, depth);
    }
  } else {
    // Crossing a v-street (road runs along u), stripes run along u, arrayed across v
    for (let offset = -half + stripeWidth / 2; offset <= half - stripeWidth / 2 + 0.1; offset += step) {
      const rx = centerU - depth / 2;
      const ry = centerV + offset - stripeWidth / 2;
      ctx.fillRect(rx, ry, depth, stripeWidth);
      ctx.strokeRect(rx, ry, depth, stripeWidth);
    }
  }
  ctx.restore();
}

function drawStopLine(
  ctx: CanvasRenderingContext2D,
  centerU: number,
  centerV: number,
  axis: 'u' | 'v',
  asphaltWidth: number
) {
  const half = asphaltWidth / 2 - 2.6;
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  if (axis === 'u') {
    ctx.fillRect(centerU - half, centerV - 1.15, half * 2, 2.3);
  } else {
    ctx.fillRect(centerU - 1.15, centerV - half, 2.3, half * 2);
  }
}

export function drawIntersectionCrosswalks(ctx: CanvasRenderingContext2D, ix: IntersectionInfo) {
  if (ix.isRoundabout) return;

  const uClear = ix.vStreet.asphaltWidth / 2 + ix.vStreet.sidewalkWidth + 9;
  const vClear = ix.uStreet.asphaltWidth / 2 + ix.uStreet.sidewalkWidth + 9;

  // Arms along the u-street (moving along v)
  if (ix.hasNegV) {
    drawZebraCrosswalk(ctx, ix.u, ix.v - uClear, 'u', ix.uStreet.asphaltWidth);
    drawStopLine(ctx, ix.u, ix.v - uClear - 11, 'u', ix.uStreet.asphaltWidth);
  }
  if (ix.hasPosV) {
    drawZebraCrosswalk(ctx, ix.u, ix.v + uClear, 'u', ix.uStreet.asphaltWidth);
    drawStopLine(ctx, ix.u, ix.v + uClear + 11, 'u', ix.uStreet.asphaltWidth);
  }

  // Arms along the v-street (moving along u)
  if (ix.hasNegU) {
    drawZebraCrosswalk(ctx, ix.u - vClear, ix.v, 'v', ix.vStreet.asphaltWidth);
    drawStopLine(ctx, ix.u - vClear - 11, ix.v, 'v', ix.vStreet.asphaltWidth);
  }
  if (ix.hasPosU) {
    drawZebraCrosswalk(ctx, ix.u + vClear, ix.v, 'v', ix.vStreet.asphaltWidth);
    drawStopLine(ctx, ix.u + vClear + 11, ix.v, 'v', ix.vStreet.asphaltWidth);
  }
}

export function drawRoundaboutDetails(
  ctx: CanvasRenderingContext2D,
  rb: RoundaboutSpec,
  grassFill: CanvasPattern | string
) {
  ctx.save();

  // 1. Crisp outer asphalt shoulder ring
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.36)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.outerAsphaltRadius - 2.8, 0, Math.PI * 2);
  ctx.stroke();

  // 2. Sharp white dashed circular lane divider right on the roundabout driving centerline (ringRadius)
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.lineWidth = 1.85;
  ctx.setLineDash([10, 9]);
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.ringRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 3. Yield dashed lines & vivid double yellow centerline stubs where the 4 straight roads enter
  ctx.strokeStyle = GROUND_PALETTE.markingYellow;
  ctx.lineWidth = 1.9;
  const stubStart = rb.outerAsphaltRadius + 4;
  const stubEnd = rb.outerSidewalkRadius + 5;
  ctx.beginPath();
  for (const off of [-2.15, 2.15]) {
    ctx.moveTo(rb.u - stubEnd, rb.v + off);
    ctx.lineTo(rb.u - stubStart, rb.v + off);
    ctx.moveTo(rb.u + stubStart, rb.v + off);
    ctx.lineTo(rb.u + stubEnd, rb.v + off);
    ctx.moveTo(rb.u + off, rb.v - stubEnd);
    ctx.lineTo(rb.u + off, rb.v - stubStart);
    ctx.moveTo(rb.u + off, rb.v + stubStart);
    ctx.lineTo(rb.u + off, rb.v + stubEnd);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.lineWidth = 2.3;
  ctx.setLineDash([5, 4]);
  const approachHalf = 22;
  const yieldDist = rb.outerAsphaltRadius + 2;
  ctx.beginPath();
  // -u (NW) & +u (SE)
  ctx.moveTo(rb.u - yieldDist, rb.v - approachHalf);
  ctx.lineTo(rb.u - yieldDist, rb.v + approachHalf);
  ctx.moveTo(rb.u + yieldDist, rb.v - approachHalf);
  ctx.lineTo(rb.u + yieldDist, rb.v + approachHalf);
  // -v (SW) & +v (NE)
  ctx.moveTo(rb.u - approachHalf, rb.v - yieldDist);
  ctx.lineTo(rb.u + approachHalf, rb.v - yieldDist);
  ctx.moveTo(rb.u - approachHalf, rb.v + yieldDist);
  ctx.lineTo(rb.u + approachHalf, rb.v + yieldDist);
  ctx.stroke();
  ctx.setLineDash([]);

  // 4. Crisp white zebra crosswalks on all 4 straight symmetrical approaches
  const zebraDist = rb.outerSidewalkRadius + 14;
  drawZebraCrosswalk(ctx, rb.u - zebraDist, rb.v, 'v', 52);
  drawZebraCrosswalk(ctx, rb.u + zebraDist, rb.v, 'v', 52);
  drawZebraCrosswalk(ctx, rb.u, rb.v - zebraDist, 'u', 52);
  drawZebraCrosswalk(ctx, rb.u, rb.v + zebraDist, 'u', 52);

  // 5. Subtle curb-step drop shadow ring on asphalt right around the raised central island
  ctx.strokeStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.innerCurbRadius + 1.4, 0, Math.PI * 2);
  ctx.stroke();

  // 6. Raised central warm cream-sand concrete island curb with sharp dark ink outlines
  ctx.fillStyle = GROUND_PALETTE.sidewalkFill;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.innerCurbRadius, 0, Math.PI * 2);
  ctx.fill();

  // Subtle curb stone radial joints around central island ring
  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let k = 0; k < 16; k++) {
    const theta = (k * Math.PI * 2) / 16;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    ctx.moveTo(rb.u + c * rb.islandRadius, rb.v + s * rb.islandRadius);
    ctx.lineTo(rb.u + c * rb.innerCurbRadius, rb.v + s * rb.innerCurbRadius);
  }
  ctx.stroke();

  // Light stone highlight bevel inside curb ring
  ctx.strokeStyle = GROUND_PALETTE.sidewalkHighlight;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.innerCurbRadius - 1.8, 0, Math.PI * 2);
  ctx.stroke();

  // Sharp outer dark ink contour around central island curb
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.innerCurbRadius, 0, Math.PI * 2);
  ctx.stroke();

  // 7. Vibrant lush green textured central grass island + dark ink inner curb edge
  ctx.fillStyle = grassFill;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.islandRadius, 0, Math.PI * 2);
  ctx.fill();

  // Subtle manicured inner turf tonal ring
  ctx.strokeStyle = 'rgba(61, 97, 30, 0.34)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.islandRadius - 5, 0, Math.PI * 2);
  ctx.stroke();

  // Sharp dark ink contour between island curb and central grass
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.arc(rb.u, rb.v, rb.islandRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a few crisp deterministic grass tufts in world space inside each roundabout's
 * central green island so islands share the exact stylized meadow finish.
 */
export function drawRoundaboutGrassTufts(
  ctx: CanvasRenderingContext2D,
  tileBounds?: WorldViewBounds
) {
  const tuftOffsets: Array<{ du: number; dv: number; scale: number; blades: 2 | 3; lean: number }> = [
    { du: -10, dv: -8, scale: 0.9, blades: 3, lean: -0.3 },
    { du: 11, dv: -6, scale: 0.85, blades: 2, lean: 0.4 },
    { du: -4, dv: 12, scale: 0.95, blades: 3, lean: 0.1 },
    { du: 9, dv: 9, scale: 0.8, blades: 2, lean: -0.2 },
    { du: 0, dv: -1, scale: 1.0, blades: 3, lean: 0.25 },
  ];

  for (const rb of ROUNDABOUTS) {
    const centerPt = isoToCanvas(rb.u, rb.v);
    if (
      tileBounds &&
      (centerPt.x + 70 < tileBounds.minX ||
        centerPt.x - 70 > tileBounds.maxX ||
        centerPt.y + 40 < tileBounds.minY ||
        centerPt.y - 40 > tileBounds.maxY)
    ) {
      continue;
    }
    for (const off of tuftOffsets) {
      const pt = isoToCanvas(rb.u + off.du, rb.v + off.dv);
      drawGrassTuft(ctx, {
        x: pt.x,
        y: pt.y,
        scale: off.scale,
        blades: off.blades,
        lean: off.lean,
      });
    }
  }
}

/**
 * Draws the warm stone paving walkway threshold across the open 12u gate gap
 * connecting the street sidewalk into each single-family house yard, with crisp ink outline.
 */
export function drawHouseYardWalkway(ctx: CanvasRenderingContext2D, yard: HouseYardFence) {
  const { uMin, uMax, vMin, vMax, streetSide, gateMin, gateMax } = yard;

  const pathPad = 1.6;
  const g0 = gateMin + pathPad;
  const g1 = gateMax - pathPad;
  const pathReachIn = 8.5;
  const pathReachOut = 2.4;

  let x = 0;
  let y = 0;
  let w = 0;
  let h = 0;
  let horizontal = true;

  if (streetSide === 'uMin') {
    x = uMin - pathReachOut;
    y = g0;
    w = pathReachIn + pathReachOut;
    h = g1 - g0;
    horizontal = true;
  } else if (streetSide === 'uMax') {
    x = uMax - pathReachIn;
    y = g0;
    w = pathReachIn + pathReachOut;
    h = g1 - g0;
    horizontal = true;
  } else if (streetSide === 'vMin') {
    x = g0;
    y = vMin - pathReachOut;
    w = g1 - g0;
    h = pathReachIn + pathReachOut;
    horizontal = false;
  } else {
    x = g0;
    y = vMax - pathReachIn;
    w = g1 - g0;
    h = pathReachIn + pathReachOut;
    horizontal = false;
  }

  ctx.save();
  ctx.fillStyle = GROUND_PALETTE.sidewalkFill;
  ctx.fillRect(x, y, w, h);

  // Subtle paving stone division line across the garden walkway
  ctx.strokeStyle = GROUND_PALETTE.sidewalkJoint;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  if (horizontal) {
    const mid = x + w * 0.5;
    ctx.moveTo(mid, y);
    ctx.lineTo(mid, y + h);
  } else {
    const mid = y + h * 0.5;
    ctx.moveTo(x, mid);
    ctx.lineTo(x + w, mid);
  }
  ctx.stroke();

  // Sharp dark ink contour matching sidewalks & wooden yard fences
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.25;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/**
 * Renders static road graph edges, one-way roundabout arrows, internal parking navigation
 * aisles, and non-base road nodes onto the static ground buffer when grid mode is enabled.
 */
export function renderStaticRoadGrid(
  ctx: CanvasRenderingContext2D,
  graph: RoadGraph,
  parkingNavNetworks: ParkingNavNetwork[],
  invScale = STATIC_GRID_INV_SCALE,
  tileBounds?: WorldViewBounds
) {
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const pad = 24;
  const segOutside = (ax: number, ay: number, bx: number, by: number): boolean => {
    if (!tileBounds) return false;
    return (
      Math.max(ax, bx) < tileBounds.minX - pad ||
      Math.min(ax, bx) > tileBounds.maxX + pad ||
      Math.max(ay, by) < tileBounds.minY - pad ||
      Math.min(ay, by) > tileBounds.maxY + pad
    );
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dark road edge casing
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.lineWidth = 6 * invScale;
  ctx.beginPath();
  for (const [aId, bId] of graph.edges) {
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b || segOutside(a.x, a.y, b.x, b.y)) continue;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();

  // Yellow road graph centerline
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
  ctx.lineWidth = 2.6 * invScale;
  ctx.beginPath();
  for (const [aId, bId] of graph.edges) {
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b || segOutside(a.x, a.y, b.x, b.y)) continue;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();

  // Subtle directional arrowheads on one-way roundabout edges (CCW)
  ctx.fillStyle = '#2dd4bf';
  for (const edge of graph.edges) {
    if (!edge[2]?.oneWay) continue;
    const a = nodeMap.get(edge[0]);
    const b = nodeMap.get(edge[1]);
    if (!a || !b || segOutside(a.x, a.y, b.x, b.y)) continue;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const sz = 4.2 * invScale;
    ctx.beginPath();
    ctx.moveTo(mx + Math.cos(ang) * sz, my + Math.sin(ang) * sz);
    ctx.lineTo(
      mx + Math.cos(ang + 2.45) * sz * 0.85,
      my + Math.sin(ang + 2.45) * sz * 0.85
    );
    ctx.lineTo(
      mx + Math.cos(ang - 2.45) * sz * 0.85,
      my + Math.sin(ang - 2.45) * sz * 0.85
    );
    ctx.closePath();
    ctx.fill();
  }

  // Subtle internal parking navigation aisles across ALL parking lots
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.62)';
  ctx.lineWidth = 1.9 * invScale;
  ctx.setLineDash([5 * invScale, 4 * invScale]);
  ctx.beginPath();
  for (const net of parkingNavNetworks) {
    const pNodeMap = new Map(net.nodes.map((n) => [n.id, n]));
    for (const edge of net.edges) {
      const a = pNodeMap.get(edge.from);
      const b = pNodeMap.get(edge.to);
      if (!a || !b || segOutside(a.x, a.y, b.x, b.y)) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Directional arrows on one-way internal parking lanes
  ctx.fillStyle = '#38bdf8';
  for (const net of parkingNavNetworks) {
    const pNodeMap = new Map(net.nodes.map((n) => [n.id, n]));
    for (const edge of net.edges) {
      if (!edge.oneWay) continue;
      const a = pNodeMap.get(edge.from);
      const b = pNodeMap.get(edge.to);
      if (!a || !b || segOutside(a.x, a.y, b.x, b.y)) continue;
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const sz = 3.8 * invScale;
      ctx.beginPath();
      ctx.moveTo(mx + Math.cos(ang) * sz, my + Math.sin(ang) * sz);
      ctx.lineTo(
        mx + Math.cos(ang + 2.45) * sz * 0.85,
        my + Math.sin(ang + 2.45) * sz * 0.85
      );
      ctx.lineTo(
        mx + Math.cos(ang - 2.45) * sz * 0.85,
        my + Math.sin(ang - 2.45) * sz * 0.85
      );
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();

  // Non-base road graph nodes (base marker is rendered dynamically on top)
  const radius = 4.5 * invScale;
  ctx.lineWidth = 1.8 * invScale;
  ctx.strokeStyle = '#0f172a';
  for (const node of graph.nodes) {
    if (node.id === 'base' || node.kind === 'base') continue;
    if (
      tileBounds &&
      (node.x < tileBounds.minX - pad ||
        node.x > tileBounds.maxX + pad ||
        node.y < tileBounds.minY - pad ||
        node.y > tileBounds.maxY + pad)
    ) {
      continue;
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
    if (node.kind === 'roundabout') {
      ctx.fillStyle = '#2dd4bf';
    } else if (node.kind === 'endpoint') {
      ctx.fillStyle = '#cbd5e1';
    } else {
      ctx.fillStyle = '#fbbf24';
    }
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Explicitly releases tile canvas backing stores (useful on unmount to free mobile GPU memory).
 */
export function disposeStaticGroundBuffer(buffer: StaticGroundBuffer | null) {
  if (!buffer) return;
  for (let i = 0; i < buffer.tiles.length; i++) {
    const c = buffer.tiles[i].canvas;
    c.width = 0;
    c.height = 0;
  }
}

/**
 * Strictly clamps the requested source rectangle `(sx, sy, sw, sh)` to the exact pixel
 * bounds `[0..bufferWidth] x [0..bufferHeight]` and proportionally adjusts the destination
 * rectangle `(dx, dy, dw, dh)` in local world coordinates so `ctx.drawImage` never reads
 * outside an offscreen tile buffer (preventing GPU acceleration fallbacks near tile/map edges).
 */
export function clampGroundDrawRect(
  viewBounds: WorldViewBounds,
  bufferWidth: number,
  bufferHeight: number,
  worldWidth: number,
  worldHeight: number
): ClampedDrawImageRect | null {
  if (bufferWidth <= 0 || bufferHeight <= 0 || worldWidth <= 0 || worldHeight <= 0) {
    return null;
  }

  const rawDx = viewBounds.minX;
  const rawDy = viewBounds.minY;
  const rawDw = viewBounds.maxX - viewBounds.minX;
  const rawDh = viewBounds.maxY - viewBounds.minY;
  if (rawDw <= 0 || rawDh <= 0) return null;

  const scaleX = bufferWidth / worldWidth;
  const scaleY = bufferHeight / worldHeight;

  const reqSx = rawDx * scaleX;
  const reqSy = rawDy * scaleY;
  const reqSw = rawDw * scaleX;
  const reqSh = rawDh * scaleY;

  const sx = Math.max(0, Math.min(bufferWidth, Math.floor(reqSx)));
  const sy = Math.max(0, Math.min(bufferHeight, Math.floor(reqSy)));
  const sxEnd = Math.max(sx, Math.min(bufferWidth, Math.ceil(reqSx + reqSw)));
  const syEnd = Math.max(sy, Math.min(bufferHeight, Math.ceil(reqSy + reqSh)));

  const sw = Math.min(bufferWidth - sx, sxEnd - sx);
  const sh = Math.min(bufferHeight - sy, syEnd - sy);
  if (sw <= 0 || sh <= 0) return null;

  // Exact world-coordinate destination rect corresponding to the clamped source pixels
  const dx = sx / scaleX;
  const dy = sy / scaleY;
  const dw = sw / scaleX;
  const dh = sh / scaleY;
  if (dw <= 0 || dh <= 0) return null;

  return { sx, sy, sw, sh, dx, dy, dw, dh };
}

/**
 * Blits only the camera-visible tiles of the 1.25x pre-rendered static ground buffer onto
 * the world-transformed target canvas, with guaranteed in-bounds source pixel clamping.
 */
export function drawStaticGroundBuffer(
  ctx: CanvasRenderingContext2D,
  buffer: StaticGroundBuffer,
  viewBounds: WorldViewBounds
) {
  const clampedMinX = Math.max(0, viewBounds.minX);
  const clampedMaxX = Math.min(buffer.worldWidth, viewBounds.maxX);
  const clampedMinY = Math.max(0, viewBounds.minY);
  const clampedMaxY = Math.min(buffer.worldHeight, viewBounds.maxY);

  if (clampedMaxX <= clampedMinX || clampedMaxY <= clampedMinY) {
    return;
  }

  const colStart = Math.max(0, Math.floor(clampedMinX / buffer.tileWorldStep));
  const colEnd = Math.min(
    buffer.cols - 1,
    Math.floor((clampedMaxX - 1e-6) / buffer.tileWorldStep)
  );
  const rowStart = Math.max(0, Math.floor(clampedMinY / buffer.tileWorldStep));
  const rowEnd = Math.min(
    buffer.rows - 1,
    Math.floor((clampedMaxY - 1e-6) / buffer.tileWorldStep)
  );

  for (let row = rowStart; row <= rowEnd; row++) {
    for (let col = colStart; col <= colEnd; col++) {
      const tile = buffer.tiles[row * buffer.cols + col];
      if (!tile) continue;

      const localBounds: WorldViewBounds = {
        minX: clampedMinX - tile.worldX,
        maxX: clampedMaxX - tile.worldX,
        minY: clampedMinY - tile.worldY,
        maxY: clampedMaxY - tile.worldY,
      };

      const rect = clampGroundDrawRect(
        localBounds,
        tile.canvas.width,
        tile.canvas.height,
        tile.worldWidth,
        tile.worldHeight
      );
      if (!rect) continue;

      ctx.drawImage(
        tile.canvas,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        tile.worldX + rect.dx,
        tile.worldY + rect.dy,
        rect.dw,
        rect.dh
      );
    }
  }
}

/**
 * Allocates a single viewport-sized HTMLCanvasElement cache for the static ground layer.
 */
export function createViewportGroundCache(): ViewportGroundCache {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  return {
    canvas,
    ctx,
    groundKey: '',
    canvasWidth: 0,
    canvasHeight: 0,
    logicalWidth: 0,
    logicalHeight: 0,
    cameraX: Number.NaN,
    cameraY: Number.NaN,
    cameraZoom: Number.NaN,
    hasRendered: false,
  };
}

/**
 * Explicitly releases the viewport ground cache backing store.
 */
export function disposeViewportGroundCache(cache: ViewportGroundCache | null) {
  if (!cache) return;
  cache.canvas.width = 0;
  cache.canvas.height = 0;
  cache.canvasWidth = 0;
  cache.canvasHeight = 0;
  cache.hasRendered = false;
  cache.groundKey = '';
}

/**
 * Re-renders visible static ground tiles into the viewport-sized HTMLCanvasElement buffer
 * ONLY when camera position/zoom, viewport/canvas size, or static ground state changes.
 * Returns `true` if the cache was redrawn, or `false` when it can be blitted directly.
 */
export function updateViewportGroundCache(
  cache: ViewportGroundCache,
  groundBuffer: StaticGroundBuffer,
  params: ViewportGroundUpdateParams
): boolean {
  const {
    canvasWidth,
    canvasHeight,
    logicalWidth,
    logicalHeight,
    cameraX,
    cameraY,
    cameraZoom,
    effectiveZoom,
    backgroundColor = '#161b22',
  } = params;

  const isValid =
    cache.hasRendered &&
    cache.groundKey === groundBuffer.key &&
    cache.canvasWidth === canvasWidth &&
    cache.canvasHeight === canvasHeight &&
    cache.logicalWidth === logicalWidth &&
    cache.logicalHeight === logicalHeight &&
    Math.abs(cache.cameraX - cameraX) <= VIEWPORT_CAMERA_POS_EPSILON &&
    Math.abs(cache.cameraY - cameraY) <= VIEWPORT_CAMERA_POS_EPSILON &&
    Math.abs(cache.cameraZoom - cameraZoom) <= VIEWPORT_CAMERA_ZOOM_EPSILON;

  if (isValid) {
    return false;
  }

  const targetW = Math.max(1, canvasWidth);
  const targetH = Math.max(1, canvasHeight);
  if (cache.canvas.width !== targetW || cache.canvas.height !== targetH) {
    cache.canvas.width = targetW;
    cache.canvas.height = targetH;
  }

  const vgCtx = cache.ctx ?? cache.canvas.getContext('2d');
  if (!vgCtx) return false;
  cache.ctx = vgCtx;

  const dprX = targetW / Math.max(1, logicalWidth);
  const dprY = targetH / Math.max(1, logicalHeight);

  vgCtx.save();
  vgCtx.setTransform(dprX, 0, 0, dprY, 0, 0);
  vgCtx.imageSmoothingEnabled = true;
  vgCtx.imageSmoothingQuality = 'low';

  vgCtx.fillStyle = backgroundColor;
  vgCtx.fillRect(0, 0, logicalWidth, logicalHeight);

  vgCtx.translate(logicalWidth / 2, logicalHeight / 2);
  vgCtx.scale(effectiveZoom, effectiveZoom);
  vgCtx.translate(-cameraX, -cameraY);

  const halfGroundW = logicalWidth / (2 * effectiveZoom) + 4;
  const halfGroundH = logicalHeight / (2 * effectiveZoom) + 4;
  drawStaticGroundBuffer(vgCtx, groundBuffer, {
    minX: cameraX - halfGroundW,
    maxX: cameraX + halfGroundW,
    minY: cameraY - halfGroundH,
    maxY: cameraY + halfGroundH,
  });

  vgCtx.restore();

  cache.groundKey = groundBuffer.key;
  cache.canvasWidth = targetW;
  cache.canvasHeight = targetH;
  cache.logicalWidth = logicalWidth;
  cache.logicalHeight = logicalHeight;
  cache.cameraX = cameraX;
  cache.cameraY = cameraY;
  cache.cameraZoom = cameraZoom;
  cache.hasRendered = true;
  return true;
}

const ISO_ANGLE_U = Math.atan2(-0.5, 1); // SW -> NE (-26.565 deg)
const ISO_ANGLE_V = Math.atan2(0.5, 1); // NW -> SE (+26.565 deg)

interface BuildingPrismSilhouette {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 6-vertex convex silhouette of the extruded 3D building prism in world canvas coordinates */
  poly: Array<{ x: number; y: number }>;
}

function buildBuildingPrismSilhouettes(): BuildingPrismSilhouette[] {
  const result: BuildingPrismSilhouette[] = [];
  for (const b of PROCEDURAL_BUILDINGS) {
    if (b.height <= 0) continue;
    const corners = [
      isoToCanvas(b.uMin, b.vMin),
      isoToCanvas(b.uMax, b.vMin),
      isoToCanvas(b.uMax, b.vMax),
      isoToCanvas(b.uMin, b.vMax),
    ];
    let left = corners[0];
    let right = corners[0];
    let top = corners[0];
    let bottom = corners[0];
    for (let i = 1; i < corners.length; i++) {
      const c = corners[i];
      if (c.x < left.x) left = c;
      if (c.x > right.x) right = c;
      if (c.y < top.y) top = c;
      if (c.y > bottom.y) bottom = c;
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
    result.push({
      minX: left.x - 4,
      maxX: right.x + 4,
      minY: top.y - h - 4,
      maxY: bottom.y + 4,
      poly,
    });
  }
  return result;
}

function isPointInPolygon(x: number, y: number, poly: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function countOccludedLabelSamples(
  x: number,
  y: number,
  angle: number,
  halfLen: number,
  silhouettes: readonly BuildingPrismSilhouette[]
): number {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const samples: Array<{ x: number; y: number }> = [
    { x, y },
    { x: x - cos * halfLen, y: y - sin * halfLen },
    { x: x + cos * halfLen, y: y + sin * halfLen },
    { x: x - cos * (halfLen * 0.5), y: y - sin * (halfLen * 0.5) - 5 },
    { x: x + cos * (halfLen * 0.5), y: y + sin * (halfLen * 0.5) - 5 },
  ];

  let hits = 0;
  for (const s of samples) {
    for (let i = 0; i < silhouettes.length; i++) {
      const b = silhouettes[i];
      if (s.x < b.minX || s.x > b.maxX || s.y < b.minY || s.y > b.maxY) continue;
      if (isPointInPolygon(s.x, s.y, b.poly)) {
        hits += 1;
        break;
      }
    }
  }
  return hits;
}

function buildStreetLabelPlacements(): StreetLabelPlacement[] {
  const placements: StreetLabelPlacement[] = [];
  const silhouettes = buildBuildingPrismSilhouettes();

  // 1. All 18 main streets & avenues (U_STREETS + V_STREETS)
  for (const street of ALL_STREETS) {
    const angle = street.axis === 'u' ? ISO_ANGLE_U : ISO_ANGLE_V;
    const halfLen = street.kind === 'avenue' ? 38 : 32;
    const candidates: Array<{ x: number; y: number; occlusion: number; distFromMid: number }> = [];

    for (const [sMin, sMax] of street.spans) {
      const intervals = getClearMarkingIntervals(street, sMin, sMax);
      for (const [a, b] of intervals) {
        const len = b - a;
        if (len < 72) continue;

        // Split very long uninterrupted stretches into 2–3 sub-segments so long streets get multiple labels
        const subCount = len >= 780 ? 3 : len >= 440 ? 2 : 1;
        const subLen = len / subCount;

        for (let seg = 0; seg < subCount; seg++) {
          const segA = a + seg * subLen;
          const segB = segA + subLen;
          const margin = Math.min(36, Math.max(12, subLen * 0.18));
          const scanMin = segA + margin;
          const scanMax = segB - margin;
          const segMid = (segA + segB) / 2;

          let best: { x: number; y: number; occlusion: number; distFromMid: number } | null = null;
          const step = 20;
          const sampleCoords: number[] = [];
          if (scanMax <= scanMin) {
            sampleCoords.push(segMid);
          } else {
            for (let c = scanMin; c <= scanMax; c += step) {
              sampleCoords.push(c);
            }
            sampleCoords.push(segMid);
          }

          for (const coordVal of sampleCoords) {
            const u = street.axis === 'u' ? street.coord : coordVal;
            const v = street.axis === 'u' ? coordVal : street.coord;
            const pt = isoToCanvas(u, v);
            if (!isPointInsideMap(pt, 45)) continue;
            const occlusion = countOccludedLabelSamples(pt.x, pt.y, angle, halfLen, silhouettes);
            const distFromMid = Math.abs(coordVal - segMid);
            if (
              !best ||
              occlusion < best.occlusion ||
              (occlusion === best.occlusion && distFromMid < best.distFromMid)
            ) {
              best = { x: pt.x, y: pt.y, occlusion, distFromMid };
            }
          }

          if (best) {
            candidates.push(best);
          }
        }
      }
    }

    if (candidates.length === 0) continue;

    // Prefer completely unoccluded placements first, spaced comfortably across different sections of the street
    const cleanCandidates = candidates.filter((c) => c.occlusion === 0);
    const pool = cleanCandidates.length > 0 ? cleanCandidates : candidates;

    const chosen: typeof pool = [];
    const minSpacing = street.kind === 'avenue' ? 420 : 380;
    for (const c of pool) {
      if (chosen.every((prev) => Math.hypot(prev.x - c.x, prev.y - c.y) >= minSpacing)) {
        chosen.push(c);
      }
    }
    if (chosen.length === 0) {
      chosen.push(pool[Math.floor(pool.length / 2)]);
    }

    // Cap to at most 3 labels per street, evenly distributed from start to end
    let finalChosen = chosen;
    if (chosen.length > 3) {
      finalChosen = [
        chosen[0],
        chosen[Math.floor(chosen.length / 2)],
        chosen[chosen.length - 1],
      ];
    }

    for (const c of finalChosen) {
      placements.push({
        name: street.name,
        kind: street.kind,
        x: c.x,
        y: c.y,
        angle,
      });
    }
  }

  // 2. All 24 residential access streets (ul. Cicha .. ul. Chabrowa)
  for (const ar of RESIDENTIAL_ACCESS_ROADS) {
    const angle = ar.axis === 'u' ? ISO_ANGLE_U : ISO_ANGLE_V;
    const minC = Math.min(ar.startCoord, ar.endCoord);
    const maxC = Math.max(ar.startCoord, ar.endCoord);
    const spanLen = maxC - minC;
    const endMargin = Math.min(34, Math.max(12, spanLen * 0.22));
    const scanMin = minC + endMargin;
    const scanMax = maxC - endMargin;
    const mid = (minC + maxC) / 2;

    const sampleCoords: number[] = [];
    if (scanMax <= scanMin) {
      sampleCoords.push(mid);
    } else {
      for (let c = scanMin; c <= scanMax; c += 14) {
        sampleCoords.push(c);
      }
      sampleCoords.push(mid);
    }

    let best: { x: number; y: number; occlusion: number; distFromMid: number } | null = null;
    for (const coordVal of sampleCoords) {
      const u = ar.axis === 'u' ? ar.coord : coordVal;
      const v = ar.axis === 'u' ? coordVal : ar.coord;
      const pt = isoToCanvas(u, v);
      if (!isPointInsideMap(pt, 24)) continue;
      const occlusion = countOccludedLabelSamples(pt.x, pt.y, angle, 24, silhouettes);
      const distFromMid = Math.abs(coordVal - mid);
      if (
        !best ||
        occlusion < best.occlusion ||
        (occlusion === best.occlusion && distFromMid < best.distFromMid)
      ) {
        best = { x: pt.x, y: pt.y, occlusion, distFromMid };
      }
    }

    if (best) {
      placements.push({
        name: ar.name,
        kind: 'access',
        x: best.x,
        y: best.y,
        angle,
      });
    }
  }

  return placements;
}

export const STREET_LABEL_PLACEMENTS: StreetLabelPlacement[] = buildStreetLabelPlacements();
const STREET_LABEL_WIDTH_CACHE = new Map<string, number>();

/**
 * Draws street names directly along the 2:1 isometric road axes (rendered on the road layer
 * beneath 3D buildings) with subtle semi-transparent backing for crisp legibility.
 */
export function renderStreetNames(
  ctx: CanvasRenderingContext2D,
  zoom: number,
  viewBounds?: WorldViewBounds,
  language: SupportedLanguage = 'pl'
) {
  const invScale = 1 / Math.sqrt(zoom);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const label of STREET_LABEL_PLACEMENTS) {
    if (
      viewBounds &&
      (label.x < viewBounds.minX - 60 ||
        label.x > viewBounds.maxX + 60 ||
        label.y < viewBounds.minY - 30 ||
        label.y > viewBounds.maxY + 30)
    ) {
      continue;
    }
    const displayName = translateStreetName(language, label.name);
    const isAvenue = label.kind === 'avenue';
    const isAccess = label.kind === 'access';
    const fontSize = Math.round((isAvenue ? 11.5 : isAccess ? 8.6 : 10) * invScale * 10) / 10;

    ctx.save();
    ctx.translate(label.x, label.y);
    ctx.rotate(label.angle);

    ctx.font = `${isAvenue ? 700 : 600} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const widthCacheKey = `${language}|${label.kind}|${fontSize}|${displayName}`;
    let textWidth = STREET_LABEL_WIDTH_CACHE.get(widthCacheKey);
    if (textWidth === undefined) {
      if (STREET_LABEL_WIDTH_CACHE.size > 500) {
        STREET_LABEL_WIDTH_CACHE.clear();
      }
      textWidth = ctx.measureText(displayName).width;
      STREET_LABEL_WIDTH_CACHE.set(widthCacheKey, textWidth);
    }
    const padX = (isAccess ? 4.4 : 6) * invScale;
    const padY = (isAccess ? 1.9 : 2.6) * invScale;
    const boxW = textWidth + padX * 2;
    const boxH = fontSize + padY * 2;
    const radius = (isAccess ? 2.8 : 3.5) * invScale;

    ctx.fillStyle = isAvenue
      ? 'rgba(15, 23, 42, 0.78)'
      : isAccess
        ? 'rgba(15, 23, 42, 0.58)'
        : 'rgba(15, 23, 42, 0.66)';
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, radius);
    ctx.fill();

    ctx.strokeStyle = isAvenue
      ? 'rgba(250, 204, 21, 0.45)'
      : isAccess
        ? 'rgba(203, 213, 225, 0.22)'
        : 'rgba(226, 232, 240, 0.25)';
    ctx.lineWidth = 1 * invScale;
    ctx.stroke();

    ctx.fillStyle = isAvenue ? '#fef9c3' : isAccess ? '#e2e8f0' : '#f1f5f9';
    ctx.fillText(displayName, 0, 0.5 * invScale);

    ctx.restore();
  }

  ctx.restore();
}
