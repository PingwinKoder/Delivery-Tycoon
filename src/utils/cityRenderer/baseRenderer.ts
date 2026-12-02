import type { Building } from '../../types/building';
import type { OwnedVan } from '../../types/orders';
import type { BuildingPrismPoints, DepthSortedEntity } from '../buildings';
import { type BaseDepotSpec, type BaseParkingSpec, isoToCanvas } from '../cityMap';
import {
  PARKING_GROUND_STYLE,
  computeBaseParkingLayout,
  computeBaseParkingPerimeterSegments,
  getBaseParkedVanSlots,
} from '../parkingLayout';
import {
  GROUND_PALETTE,
  drawHazardFrameBorder,
  drawHazardStripeRect,
  strokeContourSegments,
} from './helpers';
import { createParkedVanDepthEntity } from './vehiclesAndTraffic';

/**
 * Draws special logistics yard markings on the player's BAZA plot:
 * industrial apron, yellow-graphite hazard frame, white loading bay dividers,
 * and dedicated loadingZone dock threshold strip.
 */
export function drawBaseYardMarkings(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  const apronU = baseDepot.u - 42;
  const apronV = baseDepot.v - 38;
  const apronW = 86;
  const apronH = 76;

  // Darker industrial concrete apron under BAZA loading zone
  ctx.fillStyle = 'rgba(38, 43, 51, 0.14)';
  ctx.fillRect(apronU, apronV, apronW, apronH);

  // Bold yellow-and-graphite hazard warning frame around the BAZA loading/unloading apron
  drawHazardFrameBorder(ctx, apronU, apronV, apronW, apronH, 3.6, 7.2);

  // Crisp white loading bay dividers
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.82)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let offset = -22; offset <= 22; offset += 22) {
    ctx.moveTo(baseDepot.u + 22, baseDepot.v + offset);
    ctx.lineTo(baseDepot.u + 40, baseDepot.v + offset);
  }
  ctx.stroke();

  // Dedicated yellow-and-graphite hazard warning threshold strip directly along Base loadingZone dock edge
  const lz = baseDepot.loadingZone;
  const lzH = lz.vMax - lz.vMin;
  drawHazardStripeRect(ctx, lz.uMax - 3.6, lz.vMin, 3.6, lzH, 5.5, 2.6);
  ctx.strokeStyle = GROUND_PALETTE.inkOutline;
  ctx.lineWidth = 1.25;
  ctx.strokeRect(lz.uMin, lz.vMin, lz.uMax - lz.uMin, lzH);
}

/**
 * Draws the BAZA dedicated fleet parking lot directly from baseDepot.parking
 * with sharp dark ink contours, crisp white stalls, and yellow-graphite wheel-stop bars.
 */
export function drawBaseParking(
  ctx: CanvasRenderingContext2D,
  parking: BaseParkingSpec,
  asphaltFill: CanvasPattern | string
) {
  if (parking.spots.length === 0 || parking.uMax <= parking.uMin || parking.vMax <= parking.vMin) {
    return;
  }

  const uW = parking.uMax - parking.uMin;
  const vW = parking.vMax - parking.vMin;
  const layout = computeBaseParkingLayout(parking);

  ctx.save();

  // 1. Warm curb border
  ctx.fillStyle = PARKING_GROUND_STYLE.curbFill;
  ctx.fillRect(parking.uMin - 2.2, parking.vMin - 2.2, uW + 4.4, vW + 4.4);

  // 2. Curb-step inner shadow + deep slate-graphite parking tarmac
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.fillRect(parking.uMin, parking.vMin, uW, vW);

  ctx.fillStyle = asphaltFill;
  ctx.fillRect(parking.uMin + 1.4, parking.vMin + 1.4, uW - 2.8, vW - 2.8);

  // 3. Sharp dark ink contours around parking lot (cleanly open at internal connector mouth)
  const innerSegments = computeBaseParkingPerimeterSegments(parking, 0);
  const outerSegments = computeBaseParkingPerimeterSegments(parking, 2.2);
  strokeContourSegments(ctx, innerSegments, PARKING_GROUND_STYLE.inkDark, 1.55);
  strokeContourSegments(ctx, outerSegments, PARKING_GROUND_STYLE.inkOutline, 1.9);

  // 4. Crisp white stall lines for each active row (Row 0: spots 1–4; Row 1: spots 5–8)
  ctx.strokeStyle = PARKING_GROUND_STYLE.stallLine;
  ctx.lineWidth = 1.65;
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (const row of layout.rows) {
    if (row.spots.length === 0) continue;
    const rowStartU = row.spots[0].uMin;
    const rowEndU = row.spots[row.spots.length - 1].uMax;

    // Back curb line spanning the unlocked spots in this row
    ctx.moveTo(rowStartU, row.backCoord);
    ctx.lineTo(rowEndU, row.backCoord);

    // Individual stall divider lines
    for (const spot of row.spots) {
      ctx.moveTo(spot.uMin, row.openCoord);
      ctx.lineTo(spot.uMin, row.backCoord);
    }
    ctx.moveTo(rowEndU, row.openCoord);
    ctx.lineTo(rowEndU, row.backCoord);
  }
  ctx.stroke();

  // 5. Crisp yellow-and-graphite safety stop strips along the back edge of each active fleet row
  for (const row of layout.rows) {
    if (row.spots.length === 0) continue;
    const rowStartU = row.spots[0].uMin;
    const rowEndU = row.spots[row.spots.length - 1].uMax;
    const stripH = 2.8;
    const stripV = row.row === 0 ? row.backCoord - stripH - 1.2 : row.backCoord + 1.2;
    drawHazardStripeRect(ctx, rowStartU + 1.5, stripV, rowEndU - rowStartU - 3, stripH, 5.5, 2.6);
    ctx.strokeStyle = PARKING_GROUND_STYLE.inkOutline;
    ctx.lineWidth = 0.95;
    ctx.strokeRect(rowStartU + 1.5, stripV, rowEndU - rowStartU - 3, stripH);
  }

  // 6. Subtle painted P1–P8 stall markings near the open aisle edge (baked once into static ground buffer)
  ctx.font = '700 6.5px "Plus Jakarta Sans", ui-monospace, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(248, 250, 252, 0.42)';
  for (const spot of parking.spots) {
    const labelV = spot.row === 0 ? spot.vMin + 5.2 : spot.vMax - 5.2;
    ctx.fillText(`P${spot.index}`, spot.u, labelV);
  }

  ctx.restore();
}

/**
 * BAZA straight driveway outer sidewalk ink border (stops cleanly at yard perimeter).
 */
export function drawBaseDrivewayOuterInk(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  const dwHalf = baseDepot.drivewayAsphaltWidth / 2 + baseDepot.drivewaySidewalkWidth + 1.75;
  const dwEndU = baseDepot.yardUMin + 4;
  ctx.fillRect(
    baseDepot.exitU,
    baseDepot.v - dwHalf,
    dwEndU - baseDepot.exitU,
    dwHalf * 2
  );
}

/**
 * BAZA straight driveway warm cream-sand sidewalk strip.
 */
export function drawBaseDrivewaySidewalk(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  const dwHalf = baseDepot.drivewayAsphaltWidth / 2 + baseDepot.drivewaySidewalkWidth;
  const dwEndU = baseDepot.yardUMin + 4;
  ctx.fillRect(
    baseDepot.exitU,
    baseDepot.v - dwHalf,
    dwEndU - baseDepot.exitU,
    dwHalf * 2
  );
}

/**
 * BAZA straight driveway dark ink curb contour.
 */
export function drawBaseDrivewayCurbInk(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  const dwHalf = baseDepot.drivewayAsphaltWidth / 2 + 1.75;
  const dwEndU = baseDepot.u - 10;
  ctx.fillRect(
    baseDepot.exitU,
    baseDepot.v - dwHalf,
    dwEndU - baseDepot.exitU,
    dwHalf * 2
  );
}

/**
 * Lateral-only ink curb edges on BAZA internal parking connector (stopping cleanly at baseDepot.parking mouth).
 */
export function drawBaseParkingConnectorCurbInk(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  for (const seg of baseDepot.parking.connectorSegments) {
    const uMaxTrim = Math.min(seg.uMax, baseDepot.parking.uMin - 1.5);
    const vMinTrim = Math.max(seg.vMin, baseDepot.v);
    if (uMaxTrim > seg.uMin) {
      ctx.fillRect(
        seg.uMin - 1.75,
        vMinTrim - 1.75,
        uMaxTrim - seg.uMin + 3.5,
        seg.vMax - vMinTrim + 3.5
      );
    }
  }
}

/**
 * BAZA internal asphalt road directly connecting BAZA courier driveway into baseDepot.parking (open entrance).
 */
export function drawBaseParkingConnectorAsphalt(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec,
  asphaltFill: CanvasPattern | string
) {
  for (const seg of baseDepot.parking.connectorSegments) {
    const extU = seg.uMax >= baseDepot.parking.uMin - 1 ? 3 : 0;
    ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
    ctx.fillRect(seg.uMin, seg.vMin, seg.uMax - seg.uMin + extU, seg.vMax - seg.vMin);
    ctx.fillStyle = asphaltFill;
    ctx.fillRect(
      seg.uMin + 1.2,
      seg.vMin + 1.2,
      seg.uMax - seg.uMin + extU - 2.0,
      seg.vMax - seg.vMin - 2.4
    );
  }
}

/**
 * BAZA straight asphalt driveway connecting yard cleanly onto Central Main Avenue.
 */
export function drawBaseDrivewayAsphalt(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec,
  asphaltFill: CanvasPattern | string
) {
  const dwHalf = baseDepot.drivewayAsphaltWidth / 2;
  const dwEndU = baseDepot.u - 10;
  ctx.fillStyle = GROUND_PALETTE.asphaltCurbShadow;
  ctx.fillRect(
    baseDepot.exitU,
    baseDepot.v - dwHalf,
    dwEndU - baseDepot.exitU,
    dwHalf * 2
  );
  ctx.fillStyle = asphaltFill;
  ctx.fillRect(
    baseDepot.exitU,
    baseDepot.v - dwHalf + 1.4,
    dwEndU - baseDepot.exitU,
    (dwHalf - 1.4) * 2
  );
}

/**
 * BAZA driveway & internal fleet parking connector dashed yellow guide lines and stop bar.
 */
export function drawBaseDrivewayMarkings(
  ctx: CanvasRenderingContext2D,
  baseDepot: BaseDepotSpec
) {
  ctx.save();
  ctx.strokeStyle = GROUND_PALETTE.markingYellow;
  ctx.lineWidth = 1.65;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.moveTo(baseDepot.exitU + 28, baseDepot.v);
  ctx.lineTo(baseDepot.u - 16, baseDepot.v);
  // Branch line leading neatly from BAZA courier driveway into the fleet parking lot aisle
  if (baseDepot.parking.spots.length > 0) {
    ctx.moveTo(82, baseDepot.v);
    ctx.lineTo(82, baseDepot.parking.aisleV);
    ctx.lineTo(baseDepot.parking.uMin + 4, baseDepot.parking.aisleV);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = GROUND_PALETTE.markingWhite;
  ctx.fillRect(baseDepot.exitU + 28, baseDepot.v - 10, 2.2, 20);
  ctx.restore();
}

/**
 * Identifies the player's Base warehouse building so future visual upgrades
 * (tiered warehouse architecture, dock doors, signage) can be developed here.
 */
export function isBaseWarehouseBuilding(b: Building): boolean {
  return b.typ === 'baza';
}

function isoPtZ(u: number, v: number, z: number): { x: number; y: number } {
  const base = isoToCanvas(u, v);
  return { x: base.x, y: base.y - z };
}

function drawIsoQuad(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  fillStyle?: string,
  strokeStyle?: string,
  lineWidth = 1
) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  zBottom: number,
  zTop: number,
  colors: {
    roof: string;
    leftWall: string;
    rightWall: string;
    outline?: string;
    ridge?: string;
  },
  invScale: number,
  outlineWidth = 1.05
) {
  const bBack = isoPtZ(uMin, vMax, zBottom);
  const bLeft = isoPtZ(uMin, vMin, zBottom);
  const bRight = isoPtZ(uMax, vMax, zBottom);
  const bFront = isoPtZ(uMax, vMin, zBottom);
  const tBack = isoPtZ(uMin, vMax, zTop);
  const tLeft = isoPtZ(uMin, vMin, zTop);
  const tRight = isoPtZ(uMax, vMax, zTop);
  const tFront = isoPtZ(uMax, vMin, zTop);

  // Left wall (SW-facing, v = vMin)
  drawIsoQuad(ctx, [bLeft, bFront, tFront, tLeft], colors.leftWall);
  // Right wall (SE-facing, u = uMax)
  drawIsoQuad(ctx, [bFront, bRight, tRight, tFront], colors.rightWall);
  // Roof top face
  drawIsoQuad(ctx, [tBack, tRight, tFront, tLeft], colors.roof);

  if (colors.ridge !== 'none') {
    ctx.strokeStyle = colors.ridge ?? 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 0.9 * invScale;
    ctx.beginPath();
    ctx.moveTo(tLeft.x, tLeft.y);
    ctx.lineTo(tFront.x, tFront.y);
    ctx.lineTo(tRight.x, tRight.y);
    ctx.stroke();
  }

  const outline = colors.outline ?? '#1e293b';
  ctx.strokeStyle = outline;
  ctx.lineWidth = outlineWidth * invScale;
  ctx.beginPath();
  ctx.moveTo(tBack.x, tBack.y);
  ctx.lineTo(tRight.x, tRight.y);
  ctx.lineTo(bRight.x, bRight.y);
  ctx.lineTo(bFront.x, bFront.y);
  ctx.lineTo(bLeft.x, bLeft.y);
  ctx.lineTo(tLeft.x, tLeft.y);
  ctx.closePath();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
  ctx.lineWidth = Math.max(0.6, outlineWidth * 0.8) * invScale;
  ctx.beginPath();
  ctx.moveTo(tFront.x, tFront.y);
  ctx.lineTo(bFront.x, bFront.y);
  ctx.stroke();
}

/**
 * Progressive 4-tier cartoon 3D vector renderer for the player's Base logistics complex (`b_base_garage`).
 * All geometry (walls, docks, canopies, office glazing, numbers, signage, pallets, planters, solar panels)
 * is projected strictly on isometric planes (`vMin`, `uMax`, and roof) with zero screen-aligned `fillRect` calls,
 * keeping full compatibility with `SceneSpriteAtlas` and `StaticScene3DBuffer`:
 *  - Tier 1: Humble starter courier garage (1 roller door, bollards, pallet/parcel stack, pitched roof & gutter)
 *  - Tier 2: Renovated local warehouse (2 numbered loading bays under sloped canopy, 2 skylights + HVAC)
 *  - Tier 3: Regional sorting hub (3 sealed dock doors w/ signal lights, 2-level corner dispatch office, logo sign, roof penthouse)
 *  - Tier 4: Modern HQ logistics center (4 sealed dock doors, 2-story glazed HQ corner + pillar portico, planters, totem, solar arrays & antenna)
 */
export function drawBaseWarehouse3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const rawTier = b.colorVariant;
  const tier: 1 | 2 | 3 | 4 =
    rawTier === 4 || b.height >= 28
      ? 4
      : rawTier === 3 || b.height >= 23
        ? 3
        : rawTier === 2 || b.height >= 19
          ? 2
          : 1;

  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const ink = '#1e293b';

  const wallPt = (onRight: boolean, f: number, z: number, out = 0) =>
    onRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

  const wallBox = (onRight: boolean, f0: number, f1: number, out0: number, out1: number) => {
    const a = Math.min(f0, f1);
    const c = Math.max(f0, f1);
    return onRight
      ? { uMin: u1 + out0, uMax: u1 + out1, vMin: v0 + lenV * a, vMax: v0 + lenV * c }
      : { uMin: u0 + lenU * a, uMax: u0 + lenU * c, vMin: v0 - out1, vMax: v0 - out0 };
  };

  const drawWallQuad = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    fill?: string,
    stroke?: string,
    lw = 0.85,
    out = 0
  ) => {
    drawIsoQuad(
      ctx,
      [
        wallPt(onRight, f0, z0, out),
        wallPt(onRight, f1, z0, out),
        wallPt(onRight, f1, z1, out),
        wallPt(onRight, f0, z1, out),
      ],
      fill,
      stroke,
      lw * invScale
    );
  };

  const drawWallLine = (
    onRight: boolean,
    f0: number,
    z0: number,
    f1: number,
    z1: number,
    stroke: string,
    lw = 0.8,
    out = 0
  ) => {
    const a = wallPt(onRight, f0, z0, out);
    const c = wallPt(onRight, f1, z1, out);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw * invScale;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  };

  // Isometric vector digits ('1'..'4') mapped strictly onto wall plane (zero flat fillText/fillRect)
  const drawWallDigit = (
    onRight: boolean,
    fCenter: number,
    zCenter: number,
    wFrac: number,
    hPx: number,
    digit: 1 | 2 | 3 | 4,
    color: string,
    out = 0
  ) => {
    const fL = fCenter - wFrac * 0.5;
    const fR = fCenter + wFrac * 0.5;
    const zB = zCenter - hPx * 0.5;
    const zM = zCenter;
    const zT = zCenter + hPx * 0.5;
    const strokeSeg = (fa: number, za: number, fb: number, zb: number) =>
      drawWallLine(onRight, fa, za, fb, zb, color, 0.85, out);

    if (digit === 1) {
      strokeSeg(fCenter, zB, fCenter, zT);
      strokeSeg(fL + wFrac * 0.18, zT - hPx * 0.25, fCenter, zT);
    } else if (digit === 2) {
      strokeSeg(fL, zT, fR, zT);
      strokeSeg(fR, zT, fR, zM);
      strokeSeg(fR, zM, fL, zM);
      strokeSeg(fL, zM, fL, zB);
      strokeSeg(fL, zB, fR, zB);
    } else if (digit === 3) {
      strokeSeg(fL, zT, fR, zT);
      strokeSeg(fR, zT, fR, zB);
      strokeSeg(fL + wFrac * 0.15, zM, fR, zM);
      strokeSeg(fL, zB, fR, zB);
    } else {
      strokeSeg(fL, zT, fL, zM);
      strokeSeg(fL, zM, fR, zM);
      strokeSeg(fR, zT, fR, zB);
    }
  };

  // Orange-and-white corporate logistics emblem (stylized parcel cube + speed arrow + brand bars)
  const drawBaseBrandSign = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    out: number
  ) => {
    const sw = f1 - f0;
    const sh = z1 - z0;
    const signBox = wallBox(onRight, f0, f1, out - 1.6, out);
    drawIsoBox(
      ctx,
      signBox.uMin,
      signBox.uMax,
      signBox.vMin,
      signBox.vMax,
      z0,
      z1,
      {
        roof: '#f97316',
        leftWall: '#ffffff',
        rightWall: '#f1f5f9',
        outline: ink,
      },
      invScale,
      0.9
    );

    // Bold orange brand accent base stripe
    drawWallQuad(onRight, f0 + sw * 0.03, f1 - sw * 0.03, z0 + 0.4, z0 + sh * 0.22, '#f97316', undefined, 0, out);

    // Stylized orange parcel icon + forward white speed chevron on left side of signboard
    const icF0 = f0 + sw * 0.08;
    const icF1 = f0 + sw * 0.3;
    const icZ0 = z0 + sh * 0.28;
    const icZ1 = z1 - sh * 0.14;
    const icFM = (icF0 + icF1) * 0.5;
    const icZM = (icZ0 + icZ1) * 0.5;
    drawWallQuad(onRight, icF0, icF1, icZ0, icZ1, '#f97316', ink, 0.6, out);
    // White parcel tape cross + right-pointing speed arrow
    drawWallLine(onRight, icFM, icZ0 + 0.3, icFM, icZ1 - 0.3, '#fff7ed', 0.75, out);
    drawWallLine(onRight, icF0 + sw * 0.02, icZM, icF1 - sw * 0.02, icZM, '#fff7ed', 0.65, out);

    // Clean forward arrow chevron beside parcel icon
    const arF0 = f0 + sw * 0.36;
    const arF1 = f0 + sw * 0.5;
    const arZ0 = z0 + sh * 0.32;
    const arZ1 = z1 - sh * 0.18;
    const arZM = (arZ0 + arZ1) * 0.5;
    drawIsoQuad(
      ctx,
      [
        wallPt(onRight, arF0, arZ0, out),
        wallPt(onRight, arF1, arZM, out),
        wallPt(onRight, arF0, arZ1, out),
        wallPt(onRight, arF0 + sw * 0.055, arZM, out),
      ],
      '#ea580c',
      ink,
      0.55 * invScale
    );

    // Crisp slate + orange stylized corporate wordmark bars (readable at all zoom levels)
    drawWallQuad(onRight, f0 + sw * 0.55, f1 - sw * 0.08, arZM + 0.15, arZ1, '#1e293b', undefined, 0, out);
    drawWallQuad(onRight, f0 + sw * 0.55, f1 - sw * 0.22, arZ0, arZM - 0.2, '#f97316', undefined, 0, out);
  };

  // Yellow-and-black industrial safety bollard (drawn strictly as 3D isometric posts)
  const drawSafetyBollard = (onRight: boolean, fCenter: number, out = 1.6, height = 4.6) => {
    const wallLen = onRight ? lenV : lenU;
    const halfF = Math.min(0.012, 0.9 / Math.max(40, wallLen));
    const bb = wallBox(onRight, fCenter - halfF, fCenter + halfF, out - 0.8, out + 0.8);
    drawIsoBox(
      ctx,
      bb.uMin,
      bb.uMax,
      bb.vMin,
      bb.vMax,
      0,
      height,
      { roof: '#facc15', leftWall: '#facc15', rightWall: '#eab308', outline: ink, ridge: 'none' },
      invScale,
      0.7
    );
    drawIsoBox(
      ctx,
      bb.uMin,
      bb.uMax,
      bb.vMin,
      bb.vMax,
      height * 0.44,
      height * 0.72,
      { roof: ink, leftWall: ink, rightWall: '#0f172a', outline: ink, ridge: 'none' },
      invScale,
      0.5
    );
  };

  // Glazed window bay helper with dark mullions + diagonal white reflection
  const drawGlazedWindow = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    panes: number,
    glassFill: string,
    frameFill = '#1e293b'
  ) => {
    drawWallQuad(onRight, f0, f1, z0, z1, glassFill, frameFill, 0.85);
    // Subtle dark interior floor/desk shadow along lower window edge
    drawWallQuad(
      onRight,
      f0 + (f1 - f0) * 0.02,
      f1 - (f1 - f0) * 0.02,
      z0 + 0.2,
      z0 + Math.min(2.6, (z1 - z0) * 0.34),
      'rgba(15, 23, 42, 0.28)'
    );
    for (let i = 0; i < panes; i++) {
      const pf0 = f0 + ((f1 - f0) * i) / panes;
      const pf1 = f0 + ((f1 - f0) * (i + 1)) / panes;
      const pw = pf1 - pf0;
      drawIsoQuad(
        ctx,
        [
          wallPt(onRight, pf0 + pw * 0.14, z1 - 0.35),
          wallPt(onRight, pf0 + pw * 0.42, z1 - 0.35),
          wallPt(onRight, pf0 + pw * 0.22, z0 + 0.4),
          wallPt(onRight, pf0 + pw * 0.06, z0 + 0.4),
        ],
        'rgba(255, 255, 255, 0.42)'
      );
      if (i > 0) {
        drawWallLine(onRight, pf0, z0, pf0, z1, frameFill, 0.8);
      }
    }
  };

  // ===========================================================================
  // 1. MAIN BUILDING SHELL, CLADDING, PLINTH & CORPORATE FASCIA (TIERS 1–4)
  // ===========================================================================
  const wallPalette =
    tier === 1
      ? {
          wallL: '#e5e7eb',
          wallR: '#c8cfd9',
          panelAltL: '#dce0e6',
          panelAltR: '#bec6d2',
          plinthL: '#64748b',
          plinthR: '#475569',
        }
      : tier === 2
        ? {
            wallL: '#f1f5f9',
            wallR: '#d3dde8',
            panelAltL: '#e6edf4',
            panelAltR: '#c9d5e2',
            plinthL: '#475569',
            plinthR: '#334155',
          }
        : tier === 3
          ? {
              wallL: '#f4f6f9',
              wallR: '#d2dbe6',
              panelAltL: '#e7edf4',
              panelAltR: '#c6d1df',
              plinthL: '#334155',
              plinthR: '#1e293b',
            }
          : {
              wallL: '#f8fafc',
              wallR: '#dbe3ee',
              panelAltL: '#edf2f7',
              panelAltR: '#cfd9e6',
              plinthL: '#1e293b',
              plinthR: '#0f172a',
            };

  const plinthH = tier === 1 ? 2.6 : tier === 2 ? 3.2 : tier === 3 ? 3.6 : 4.0;
  const fasciaBot = tier === 1 ? h - 2.6 : tier === 2 ? h - 4.8 : tier === 3 ? h - 5.4 : h - 6.2;

  // Left (SW sunlit) and Right (SE shaded) main walls
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], wallPalette.wallL, ink, 1.15 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], wallPalette.wallR, ink, 1.15 * invScale);

  // Subtle vertical ribbed cladding / insulated sandwich panels on both walls
  const drawWallPanels = (onRight: boolean) => {
    const wallLen = onRight ? lenV : lenU;
    const step = tier === 1 ? 8 : tier === 4 ? 10 : 12;
    const count = Math.max(5, Math.round(wallLen / step));
    for (let i = 0; i < count; i++) {
      const f0 = i / count;
      const f1 = (i + 1) / count;
      if (i % 2 === 1) {
        drawWallQuad(
          onRight,
          f0,
          f1,
          plinthH,
          fasciaBot,
          onRight ? wallPalette.panelAltR : wallPalette.panelAltL
        );
      }
      if (i > 0) {
        drawWallLine(
          onRight,
          f0,
          plinthH,
          f0,
          fasciaBot,
          tier === 4 ? 'rgba(30, 41, 59, 0.22)' : 'rgba(30, 41, 59, 0.14)',
          0.65
        );
      }
    }
  };
  drawWallPanels(false);
  drawWallPanels(true);

  // Base plinth along ground edge
  drawWallQuad(false, 0, 1, 0, plinthH, wallPalette.plinthL, ink, 0.85);
  drawWallQuad(true, 0, 1, 0, plinthH, wallPalette.plinthR, ink, 0.85);

  // Corporate orange-and-graphite upper fascia band wrapping both walls
  if (tier === 1) {
    // Simple corporate orange trim stripe under eaves
    drawWallQuad(false, 0, 1, fasciaBot, h - 0.3, '#f97316', ink, 0.8);
    drawWallQuad(true, 0, 1, fasciaBot, h - 0.3, '#ea580c', ink, 0.8);
  } else if (tier === 2) {
    // Crisp orange stripe + dark graphite upper fascia
    drawWallQuad(false, 0, 1, fasciaBot, fasciaBot + 1.8, '#f97316', ink, 0.75);
    drawWallQuad(true, 0, 1, fasciaBot, fasciaBot + 1.8, '#ea580c', ink, 0.75);
    drawWallQuad(false, 0, 1, fasciaBot + 1.8, h, '#334155', ink, 0.85);
    drawWallQuad(true, 0, 1, fasciaBot + 1.8, h, '#1e293b', ink, 0.85);
  } else if (tier === 3) {
    // Bold graphite parapet fascia + vivid orange logistics stripe
    drawWallQuad(false, 0, 1, fasciaBot, fasciaBot + 2.2, '#f97316', ink, 0.8);
    drawWallQuad(true, 0, 1, fasciaBot, fasciaBot + 2.2, '#ea580c', ink, 0.8);
    drawWallQuad(false, 0, 1, fasciaBot + 2.2, h, '#334155', ink, 0.9);
    drawWallQuad(true, 0, 1, fasciaBot + 2.2, h, '#1e293b', ink, 0.9);
  } else {
    // Tier 4 HQ: Sleek dark anthracite parapet fascia + glowing amber-orange double accent ribbon
    drawWallQuad(false, 0, 1, fasciaBot, fasciaBot + 1.1, '#fbbf24', ink, 0.65);
    drawWallQuad(true, 0, 1, fasciaBot, fasciaBot + 1.1, '#f59e0b', ink, 0.65);
    drawWallQuad(false, 0, 1, fasciaBot + 1.1, fasciaBot + 3.0, '#f97316', ink, 0.75);
    drawWallQuad(true, 0, 1, fasciaBot + 1.1, fasciaBot + 3.0, '#ea580c', ink, 0.75);
    drawWallQuad(false, 0, 1, fasciaBot + 3.0, h, '#1e293b', ink, 0.9);
    drawWallQuad(true, 0, 1, fasciaBot + 3.0, h, '#0f172a', ink, 0.9);
  }

  // ===========================================================================
  // 2. RIGHT WALL (uMax, length 88..126) — LOADING DOCK BAYS & SERVICE DETAILS
  //    (100% clear of the exterior bike rack, which sits along the NW half of vMin)
  // ===========================================================================
  if (tier === 1) {
    // TIER 1: 1 corrugated steel roller shutter door + yellow-black bollards + 2 small office windows + pallet/parcel stack
    const bayF0 = 0.24;
    const bayF1 = 0.54;
    const bayTop = h - 3.6;

    drawWallQuad(true, bayF0, bayF1, 0.3, bayTop, '#334155', ink, 0.95);
    drawWallQuad(true, bayF0 + 0.015, bayF1 - 0.015, 0.6, bayTop - 0.7, '#94a3b8', ink, 0.75);
    for (let z = 2.2; z < bayTop - 0.9; z += 1.9) {
      drawWallLine(true, bayF0 + 0.018, z, bayF1 - 0.018, z, 'rgba(30, 41, 59, 0.48)', 0.65);
    }

    // 2 small office windows on right rear half
    drawGlazedWindow(true, 0.63, 0.75, 5.8, 10.6, 2, '#93c5fd');
    drawGlazedWindow(true, 0.79, 0.91, 5.8, 10.6, 2, '#93c5fd');

    // Yellow-black bumper bollards flanking the roller door (back-to-front: descending f on right wall)
    drawSafetyBollard(true, bayF1 + 0.025, 1.5, 4.4);
    drawSafetyBollard(true, bayF0 - 0.025, 1.5, 4.4);

    // Cozy small stack of wooden pallets & courier cardboard parcels near front-right corner
    const palBox = wallBox(true, 0.04, 0.16, 1.2, 6.2);
    // Lower wooden pallet base
    drawIsoBox(
      ctx,
      palBox.uMin,
      palBox.uMax,
      palBox.vMin,
      palBox.vMax,
      0,
      1.5,
      { roof: '#d97706', leftWall: '#b45309', rightWall: '#92400e', outline: ink, ridge: 'none' },
      invScale,
      0.7
    );
    // Second stacked pallet slightly inset
    drawIsoBox(
      ctx,
      palBox.uMin + 0.3,
      palBox.uMax - 0.3,
      palBox.vMin + 0.4,
      palBox.vMax - 0.4,
      1.5,
      2.8,
      { roof: '#f59e0b', leftWall: '#b45309', rightWall: '#78350f', outline: ink, ridge: 'none' },
      invScale,
      0.65
    );
    // 2 cartoon cardboard parcels resting atop the pallets (back-to-front: larger v first)
    drawIsoBox(
      ctx,
      palBox.uMin + 0.6,
      palBox.uMin + 4.4,
      palBox.vMax - 4.8,
      palBox.vMax - 0.8,
      2.8,
      6.4,
      { roof: '#e2a366', leftWall: '#c88749', rightWall: '#a86b32', outline: ink, ridge: 'none' },
      invScale,
      0.7
    );
    drawIsoBox(
      ctx,
      palBox.uMin + 0.8,
      palBox.uMin + 4.6,
      palBox.vMin + 0.7,
      palBox.vMin + 4.5,
      2.8,
      5.8,
      { roof: '#eab378', leftWall: '#cf8f52', rightWall: '#b07238', outline: ink, ridge: 'none' },
      invScale,
      0.7
    );
    // Cream tape seam on top parcel
    const tpA = isoPtZ(palBox.uMin + 0.8, palBox.vMin + 2.6, 5.85);
    const tpB = isoPtZ(palBox.uMin + 4.6, palBox.vMin + 2.6, 5.85);
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 0.85 * invScale;
    ctx.beginPath();
    ctx.moveTo(tpA.x, tpA.y);
    ctx.lineTo(tpB.x, tpB.y);
    ctx.stroke();
  } else if (tier === 2) {
    // TIER 2: 2 numbered loading bays (1, 2) + sloped overhanging rain canopy + large reflective office window
    const bays: ReadonlyArray<{ f0: number; f1: number; num: 1 | 2 }> = [
      { f0: 0.12, f1: 0.34, num: 1 },
      { f0: 0.42, f1: 0.64, num: 2 },
    ];
    const bayTop = fasciaBot - 1.2;

    for (let i = 0; i < bays.length; i++) {
      const bay = bays[i];
      drawWallQuad(true, bay.f0, bay.f1, 0.3, bayTop, '#334155', ink, 0.95);
      drawWallQuad(true, bay.f0 + 0.012, bay.f1 - 0.012, 0.6, bayTop - 0.7, '#a8b5c5', ink, 0.75);
      for (let z = 2.4; z < bayTop - 1.0; z += 2.0) {
        drawWallLine(true, bay.f0 + 0.015, z, bay.f1 - 0.015, z, 'rgba(30, 41, 59, 0.45)', 0.65);
      }
      // Subtle yellow-black threshold band at bottom of roller door
      drawWallQuad(true, bay.f0 + 0.014, bay.f1 - 0.014, 0.6, 1.8, '#eab308');

      // Isometric bay number plaque above bay ('1', '2')
      const midF = (bay.f0 + bay.f1) * 0.5;
      drawWallQuad(true, midF - 0.032, midF + 0.032, fasciaBot + 0.15, fasciaBot + 3.2, '#0f172a', '#f97316', 0.65);
      drawWallDigit(true, midF, fasciaBot + 1.7, 0.028, 1.9, bay.num, '#ffffff');
    }

    // Large glazed office window beside loading bays
    drawGlazedWindow(true, 0.73, 0.94, 5.2, bayTop - 0.2, 3, '#7dd3fc');

    // Yellow-black safety bollards flanking both bays (back-to-front: descending f)
    const bollardFs = [0.665, 0.38, 0.095];
    for (let i = 0; i < bollardFs.length; i++) {
      drawSafetyBollard(true, bollardFs[i], 1.5, 4.6);
    }

    // Protruding sloped protective rain canopy spanning both loading bays
    const canF0 = 0.09;
    const canF1 = 0.67;
    const canOut = 5.4;
    const canZWall = fasciaBot + 0.2;
    const canZOuter = fasciaBot - 1.4;
    // Left/front thickness edge of sloped canopy
    drawIsoQuad(
      ctx,
      [
        wallPt(true, canF0, canZWall, 0),
        wallPt(true, canF0, canZOuter, canOut),
        wallPt(true, canF0, canZOuter - 1.0, canOut),
        wallPt(true, canF0, canZWall - 1.0, 0),
      ],
      '#334155',
      ink,
      0.8 * invScale
    );
    // Front orange fascia lip of sloped canopy
    drawIsoQuad(
      ctx,
      [
        wallPt(true, canF0, canZOuter, canOut),
        wallPt(true, canF1, canZOuter, canOut),
        wallPt(true, canF1, canZOuter - 1.1, canOut),
        wallPt(true, canF0, canZOuter - 1.1, canOut),
      ],
      '#ea580c',
      ink,
      0.8 * invScale
    );
    // Sloped metal roof plane of canopy
    drawIsoQuad(
      ctx,
      [
        wallPt(true, canF0, canZWall, 0),
        wallPt(true, canF1, canZWall, 0),
        wallPt(true, canF1, canZOuter, canOut),
        wallPt(true, canF0, canZOuter, canOut),
      ],
      '#64748b',
      ink,
      0.9 * invScale
    );
  } else {
    // TIERS 3 & 4: Corner office glass wrap + 3 (T3) or 4 (T4) full dock bays with black seals, numbers, signal lights & long canopy
    const isT4 = tier === 4;
    const officeWrapF1 = isT4 ? 0.15 : 0.13;
    const bayTop = isT4 ? h - 9.8 : fasciaBot - 1.6;

    // Corner office/dispatch wing wrapping onto the front end of right wall (f: 0..officeWrapF1)
    drawWallQuad(
      true,
      0,
      officeWrapF1,
      plinthH,
      fasciaBot,
      isT4 ? '#1e293b' : '#334155',
      ink,
      0.85
    );
    if (isT4) {
      // 2 full reflective curtain-wall office tiers on right corner wrap
      drawGlazedWindow(true, 0.015, officeWrapF1 - 0.012, plinthH + 0.8, 13.0, 2, '#0284c7', '#0f172a');
      drawGlazedWindow(true, 0.015, officeWrapF1 - 0.012, 15.0, fasciaBot - 1.0, 2, '#38bdf8', '#0f172a');
    } else {
      // Tier 3: 2-level dispatch glazing on corner wrap
      drawGlazedWindow(true, 0.015, officeWrapF1 - 0.012, plinthH + 0.6, 10.2, 2, '#0284c7', '#0f172a');
      drawGlazedWindow(true, 0.015, officeWrapF1 - 0.012, 12.0, fasciaBot - 0.8, 2, '#38bdf8', '#0f172a');
    }

    const bays: ReadonlyArray<{ f0: number; f1: number; num: 1 | 2 | 3 | 4; green: boolean }> = isT4
      ? [
          { f0: 0.2, f1: 0.35, num: 1, green: true },
          { f0: 0.4, f1: 0.55, num: 2, green: true },
          { f0: 0.6, f1: 0.75, num: 3, green: false },
          { f0: 0.8, f1: 0.95, num: 4, green: true },
        ]
      : [
          { f0: 0.19, f1: 0.38, num: 1, green: true },
          { f0: 0.45, f1: 0.64, num: 2, green: false },
          { f0: 0.71, f1: 0.9, num: 3, green: true },
        ];

    for (let i = 0; i < bays.length; i++) {
      const bay = bays[i];
      const bw = bay.f1 - bay.f0;
      const sealW = bw * 0.12;
      // Thick black rubber dock cushion seal surrounding the dock bay
      drawWallQuad(true, bay.f0, bay.f1, 0.3, bayTop, '#0f172a', ink, 0.95);
      // Ribbed steel sectional loading door recessed inside dock seal
      drawWallQuad(
        true,
        bay.f0 + sealW,
        bay.f1 - sealW,
        0.8,
        bayTop - 1.8,
        isT4 ? '#b8c5d4' : '#94a3b8',
        ink,
        0.75
      );
      for (let z = 2.6; z < bayTop - 2.0; z += 2.1) {
        drawWallLine(true, bay.f0 + sealW, z, bay.f1 - sealW, z, 'rgba(30, 41, 59, 0.46)', 0.6);
      }
      // Yellow-black dock wheel guide / lower bumper accent
      drawWallQuad(true, bay.f0 + sealW, bay.f1 - sealW, 0.8, 1.9, '#eab308');

      // Bay number plaque + dock traffic signal light above each bay
      const midF = (bay.f0 + bay.f1) * 0.5;
      const badgeZ0 = isT4 ? bayTop + 2.2 : fasciaBot + 0.1;
      const badgeZ1 = badgeZ0 + 3.0;
      drawWallQuad(true, midF - 0.026, midF + 0.026, badgeZ0, badgeZ1, '#0f172a', '#f97316', 0.6);
      drawWallDigit(true, midF, (badgeZ0 + badgeZ1) * 0.5, 0.022, 1.8, bay.num, '#ffffff');

      // Red/green dock status signal light beside bay top
      const sigF0 = bay.f1 - 0.018;
      const sigF1 = bay.f1 + 0.008;
      drawWallQuad(true, sigF0, sigF1, bayTop - 3.0, bayTop - 0.6, '#0f172a', ink, 0.5);
      drawWallQuad(
        true,
        sigF0 + 0.004,
        sigF1 - 0.004,
        bayTop - 2.5,
        bayTop - 1.1,
        bay.green ? '#22c55e' : '#ef4444'
      );
    }

    // Yellow-black dock bumper bollards between & flanking bays (back-to-front: descending f)
    const bollardFs = isT4 ? [0.97, 0.775, 0.575, 0.375, 0.178] : [0.925, 0.675, 0.415, 0.168];
    for (let i = 0; i < bollardFs.length; i++) {
      drawSafetyBollard(true, bollardFs[i], 1.6, 4.8);
    }

    // Long continuous technical rain canopy over all loading docks
    const canF0 = isT4 ? 0.175 : 0.165;
    const canF1 = isT4 ? 0.97 : 0.93;
    const canOut = isT4 ? 6.2 : 5.6;
    const canBox = wallBox(true, canF0, canF1, 0, canOut);
    drawIsoBox(
      ctx,
      canBox.uMin,
      canBox.uMax,
      canBox.vMin,
      canBox.vMax,
      bayTop + 0.1,
      bayTop + 1.8,
      {
        roof: isT4 ? '#475569' : '#64748b',
        leftWall: '#334155',
        rightWall: '#1e293b',
        outline: ink,
      },
      invScale,
      0.9
    );
    // Crisp orange front lip stripe along dock canopy edge
    drawWallQuad(true, canF0, canF1, bayTop + 0.1, bayTop + 0.85, '#f97316', ink, 0.55, canOut);
  }

  // ===========================================================================
  // 3. LEFT WALL (vMin, length 56..88) — OFFICE / DISPATCH ENTRANCE & GLAZING
  //    (All ground-level entrances/porticos/planters sit safely clear of base_bike_rack!)
  // ===========================================================================
  if (tier === 1) {
    // TIER 1: Upper small office windows (above bike rack) + simple staff door & small rain canopy on right half
    drawGlazedWindow(false, 0.14, 0.34, 7.6, 12.0, 2, '#bae6fd');
    drawGlazedWindow(false, 0.42, 0.6, 7.6, 12.0, 2, '#bae6fd');

    // Staff entrance door (f: 0.72..0.88, completely clear of bike rack ending at ~0.66)
    drawWallQuad(false, 0.72, 0.88, 0.3, 11.2, '#475569', ink, 0.9);
    drawWallQuad(false, 0.75, 0.85, 6.2, 9.8, '#bae6fd', ink, 0.6);
    drawWallLine(false, 0.855, 5.2, 0.855, 6.4, '#e2e8f0', 0.8);

    // Small protruding metal rain canopy over entrance door
    const doorCan = wallBox(false, 0.69, 0.91, 0, 3.6);
    drawIsoBox(
      ctx,
      doorCan.uMin,
      doorCan.uMax,
      doorCan.vMin,
      doorCan.vMax,
      11.2,
      12.5,
      { roof: '#64748b', leftWall: '#f97316', rightWall: '#334155', outline: ink },
      invScale,
      0.8
    );
  } else if (tier === 2) {
    // TIER 2: Wide modern office window (above bike rack) + modern glazed office door with sleek canopy
    drawGlazedWindow(false, 0.12, 0.56, 8.4, fasciaBot - 1.0, 3, '#bae6fd');

    // Modern glazed office door (f: 0.68..0.88, completely clear of bike rack ending at ~0.58)
    drawWallQuad(false, 0.68, 0.88, 0.3, 12.6, '#334155', ink, 0.95);
    drawGlazedWindow(false, 0.705, 0.855, 1.4, 11.6, 2, '#7dd3fc', ink);

    const doorCan = wallBox(false, 0.64, 0.92, 0, 4.6);
    drawIsoBox(
      ctx,
      doorCan.uMin,
      doorCan.uMax,
      doorCan.vMin,
      doorCan.vMax,
      12.6,
      14.2,
      { roof: '#64748b', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
      invScale,
      0.85
    );
    drawWallQuad(false, 0.64, 0.92, 12.6, 13.3, '#f97316', ink, 0.55, 4.6);
  } else if (tier === 3) {
    // TIER 3: Upper warehouse windows on left + accented 2-level corner dispatch office wing + covered entrance
    drawGlazedWindow(false, 0.08, 0.44, 11.4, fasciaBot - 1.2, 3, '#bae6fd');

    // Accent dark-graphite framing of corner dispatch/office wing (f: 0.54..1.0, clear of bike rack <= 0.50)
    drawWallQuad(false, 0.54, 1.0, plinthH, fasciaBot, '#334155', ink, 0.9);
    // 2nd-floor continuous dark-tinted dispatch glazing strip
    drawGlazedWindow(false, 0.57, 0.97, 12.0, fasciaBot - 0.8, 4, '#38bdf8', '#0f172a');
    // Ground-floor glazing beside entrance
    drawGlazedWindow(false, 0.87, 0.97, plinthH + 0.6, 10.2, 1, '#0ea5e9', '#0f172a');

    // Main glazed dispatch entrance doors (f: 0.60..0.82)
    drawWallQuad(false, 0.6, 0.82, 0.3, 10.6, '#1e293b', ink, 0.95);
    drawWallQuad(false, 0.62, 0.8, 0.7, 9.8, '#fef3c7');
    drawWallQuad(false, 0.62, 0.706, 0.7, 9.8, 'rgba(56, 189, 248, 0.62)', ink, 0.75);
    drawWallQuad(false, 0.714, 0.8, 0.7, 9.8, 'rgba(125, 211, 252, 0.65)', ink, 0.75);

    // Protruding dispatch entrance canopy
    const entCan = wallBox(false, 0.57, 0.85, 0, 5.4);
    drawIsoBox(
      ctx,
      entCan.uMin,
      entCan.uMax,
      entCan.vMin,
      entCan.vMax,
      10.6,
      12.3,
      { roof: '#64748b', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
      invScale,
      0.9
    );
    drawWallQuad(false, 0.57, 0.85, 10.6, 11.4, '#f97316', ink, 0.55, 5.4);
  } else {
    // TIER 4 HQ: Upper hall clerestory glazing + flagship 2-story glazed HQ corner + pillar portico + planters + totem
    drawGlazedWindow(false, 0.06, 0.39, 15.0, fasciaBot - 1.2, 3, '#bae6fd');
    // Accent vertical dark fins on warehouse section
    drawWallQuad(false, 0.41, 0.44, plinthH, fasciaBot, '#334155', ink, 0.7);

    // Flagship 2-story graphite-and-glass HQ office corner (f: 0.46..1.0, completely clear of bike rack <= 0.42!)
    drawWallQuad(false, 0.46, 1.0, plinthH, fasciaBot, '#1e293b', ink, 0.95);
    // 2nd-floor continuous flagship panoramic curtain wall
    drawGlazedWindow(false, 0.49, 0.97, 15.0, fasciaBot - 1.0, 5, '#38bdf8', '#0f172a');
    // 1st-floor side glazing flanking the main HQ lobby entrance
    drawGlazedWindow(false, 0.49, 0.57, plinthH + 0.8, 13.0, 1, '#0ea5e9', '#0f172a');
    drawGlazedWindow(false, 0.87, 0.97, plinthH + 0.8, 13.0, 1, '#0ea5e9', '#0f172a');

    // Warm lit HQ double automatic lobby entrance doors (f: 0.60..0.84)
    drawIsoQuad(
      ctx,
      [
        wallPt(false, 0.58, 0.05, 0),
        wallPt(false, 0.86, 0.05, 0),
        wallPt(false, 0.86, 0.05, 7.6),
        wallPt(false, 0.58, 0.05, 7.6),
      ],
      'rgba(15, 23, 42, 0.22)'
    );
    drawWallQuad(false, 0.6, 0.84, 0.3, 13.0, '#0f172a', ink, 0.95);
    drawWallQuad(false, 0.62, 0.82, 0.7, 12.2, '#fef3c7');
    drawWallQuad(false, 0.62, 0.715, 0.7, 12.2, 'rgba(56, 189, 248, 0.58)', ink, 0.75);
    drawWallQuad(false, 0.725, 0.82, 0.7, 12.2, 'rgba(125, 211, 252, 0.62)', ink, 0.75);

    // Helper for concrete architectural greenery planters flanking the HQ entrance
    const drawPlanter = (pf0: number, pf1: number) => {
      const pb = wallBox(false, pf0, pf1, 1.4, 5.2);
      drawIsoBox(
        ctx,
        pb.uMin,
        pb.uMax,
        pb.vMin,
        pb.vMax,
        0,
        2.6,
        { roof: '#475569', leftWall: '#cbd5e1', rightWall: '#94a3b8', outline: ink, ridge: 'none' },
        invScale,
        0.75
      );
      const bushC1 = wallPt(false, pf0 + (pf1 - pf0) * 0.34, 3.8, 3.3);
      const bushC2 = wallPt(false, pf0 + (pf1 - pf0) * 0.68, 3.7, 3.1);
      ctx.fillStyle = '#15803d';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      ctx.arc(bushC1.x, bushC1.y, 2.3, 0, Math.PI * 2);
      ctx.arc(bushC2.x, bushC2.y, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(bushC1.x - 0.5, bushC1.y - 0.6, 1.15, 0, Math.PI * 2);
      ctx.arc(bushC2.x - 0.4, bushC2.y - 0.5, 1.0, 0, Math.PI * 2);
      ctx.fill();
    };

    // Draw back-to-front along left wall (ascending f): left planter -> portico pillars & canopy -> right planter
    drawPlanter(0.475, 0.555);

    // 2 slender dark steel pillars supporting the representative HQ entrance portico
    const portOut = 7.4;
    const pilHalf = 0.014;
    const pilFs = [0.58 + pilHalf, 0.86 - pilHalf];
    for (let i = 0; i < pilFs.length; i++) {
      const pf = pilFs[i];
      const pilBox = wallBox(false, pf - pilHalf, pf + pilHalf, portOut - 1.8, portOut - 0.3);
      drawIsoBox(
        ctx,
        pilBox.uMin,
        pilBox.uMax,
        pilBox.vMin,
        pilBox.vMax,
        0,
        13.0,
        { roof: '#334155', leftWall: '#334155', rightWall: '#1e293b', outline: ink, ridge: 'none' },
        invScale,
        0.75
      );
    }

    // Representative protruding HQ entrance canopy slab with glowing orange accent ribbon
    const portBox = wallBox(false, 0.56, 0.88, 0, portOut);
    drawIsoBox(
      ctx,
      portBox.uMin,
      portBox.uMax,
      portBox.vMin,
      portBox.vMax,
      13.0,
      15.2,
      { roof: '#475569', leftWall: '#1e293b', rightWall: '#0f172a', outline: ink },
      invScale,
      0.95
    );
    drawWallQuad(false, 0.56, 0.88, 13.0, 13.9, '#f97316', ink, 0.55, portOut);
    drawWallLine(false, 0.58, 12.85, 0.86, 12.85, 'rgba(254, 243, 199, 0.78)', 0.95, portOut - 0.5);

    drawPlanter(0.89, 0.97);
  }

  // ===========================================================================
  // 4. ROOF ARCHITECTURE (TIERS 1–4)
  // ===========================================================================
  if (tier === 1) {
    // TIER 1: Gently pitched dark bitumen garage roof + rain gutter & downspout + small vent
    const ov = 1.0;
    const slope = 2.2; // higher along rear uMin edge, sloping gently toward uMax loading wall
    const rBack = isoPtZ(u0 - ov, v1 + ov, h + slope);
    const rLeft = isoPtZ(u0 - ov, v0 - ov, h + slope);
    const rRight = isoPtZ(u1 + ov, v1 + ov, h);
    const rFront = isoPtZ(u1 + ov, v0 - ov, h);

    // Subtle gable/sloped wedge infill on left wall top (bLeft->bFront roof slope)
    drawIsoQuad(
      ctx,
      [isoPtZ(u0, v0, h), isoPtZ(u1, v0, h), isoPtZ(u0, v0, h + slope)],
      '#d1d5db',
      ink,
      0.85 * invScale
    );
    // Roof membrane surface
    drawIsoQuad(ctx, [rBack, rRight, rFront, rLeft], '#475569', ink, 1.1 * invScale);

    // Parallel rolled roofing bitumen seams
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.lineWidth = 0.75 * invScale;
    for (let i = 1; i <= 5; i++) {
      const frac = i / 6;
      const sv = v0 + lenV * frac;
      const a = isoPtZ(u0, sv, h + slope);
      const c = isoPtZ(u1, sv, h);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }

    // Metallic rain gutter along lower eave (uMax) + slender corner downspout pipe
    const gA = isoPtZ(u1 + ov, v0 - ov, h - 0.5);
    const gB = isoPtZ(u1 + ov, v1 + ov, h - 0.5);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(gA.x, gA.y);
    ctx.lineTo(gB.x, gB.y);
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.7 * invScale;
    ctx.beginPath();
    ctx.moveTo(gA.x, gA.y + 0.7);
    ctx.lineTo(gB.x, gB.y + 0.7);
    ctx.stroke();
    // Vertical downspout on right-front corner
    drawWallLine(true, 0.015, 0.5, 0.015, h - 0.4, '#64748b', 1.5, 0.35);
    drawWallLine(true, 0.015, 0.5, 0.015, h - 0.4, ink, 0.65, 0.5);

    // Small galvanized roof exhaust vent box near rear center
    const vu = u0 + lenU * 0.38;
    const vv = v0 + lenV * 0.62;
    const vz = h + slope * 0.62;
    drawIsoBox(
      ctx,
      vu - 3.2,
      vu + 3.2,
      vv - 3.2,
      vv + 3.2,
      vz - 0.3,
      vz + 3.2,
      { roof: '#cbd5e1', leftWall: '#94a3b8', rightWall: '#64748b', outline: ink },
      invScale,
      0.8
    );
  } else {
    // TIERS 2, 3, 4: Crisp architectural flat membrane roof with dark parapet coping
    const ov = 0.85;
    const parTop = h + (tier === 4 ? 2.0 : 1.7);
    const parIn = 2.8;
    const deckZ = h + 0.6;

    drawIsoBox(
      ctx,
      u0 - ov,
      u1 + ov,
      v0 - ov,
      v1 + ov,
      h - 0.2,
      parTop,
      {
        roof: tier === 4 ? '#475569' : '#64748b',
        leftWall: tier === 4 ? '#1e293b' : '#334155',
        rightWall: tier === 4 ? '#0f172a' : '#1e293b',
        outline: ink,
        ridge: 'rgba(255, 255, 255, 0.22)',
      },
      invScale,
      1.1
    );

    // Recessed dark roof membrane inside parapet
    drawIsoQuad(
      ctx,
      [
        isoPtZ(u0 + parIn, v1 - parIn, deckZ),
        isoPtZ(u1 - parIn, v1 - parIn, deckZ),
        isoPtZ(u1 - parIn, v0 + parIn, deckZ),
        isoPtZ(u0 + parIn, v0 + parIn, deckZ),
      ],
      tier === 4 ? '#3f4b5b' : '#475569',
      ink,
      0.85 * invScale
    );

    // Inner back parapet lip shadows
    drawIsoQuad(
      ctx,
      [
        isoPtZ(u0 + parIn, v0 + parIn, deckZ),
        isoPtZ(u0 + parIn, v1 - parIn, deckZ),
        isoPtZ(u0 + parIn, v1 - parIn, parTop),
        isoPtZ(u0 + parIn, v0 + parIn, parTop),
      ],
      '#334155',
      ink,
      0.65 * invScale
    );
    drawIsoQuad(
      ctx,
      [
        isoPtZ(u0 + parIn, v1 - parIn, deckZ),
        isoPtZ(u1 - parIn, v1 - parIn, deckZ),
        isoPtZ(u1 - parIn, v1 - parIn, parTop),
        isoPtZ(u0 + parIn, v1 - parIn, parTop),
      ],
      '#273449',
      ink,
      0.65 * invScale
    );

    // Membrane seam lines across roof
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.lineWidth = 0.7 * invScale;
    const seams = Math.max(4, Math.floor((lenU - parIn * 2) / 13));
    for (let s = 1; s < seams; s++) {
      const su = u0 + parIn + ((lenU - parIn * 2) * s) / seams;
      const a = isoPtZ(su, v0 + parIn + 0.4, deckZ);
      const c = isoPtZ(su, v1 - parIn - 0.4, deckZ);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }

    // Tier 4 raised architectural parapet crown accent over the flagship front-corner HQ office wing
    if (tier === 4) {
      drawIsoBox(
        ctx,
        u0 + lenU * 0.46,
        u1 + ov,
        v0 - ov,
        v0 + lenV * 0.16,
        parTop - 0.2,
        parTop + 2.4,
        {
          roof: '#334155',
          leftWall: '#1e293b',
          rightWall: '#0f172a',
          outline: ink,
        },
        invScale,
        0.95
      );
      drawWallQuad(false, 0.46, 1.0, parTop + 1.5, parTop + 2.2, '#f97316', undefined, 0, ov);
      drawWallQuad(true, 0.0, 0.16, parTop + 1.5, parTop + 2.2, '#ea580c', undefined, 0, ov);
    }

    // Build depth-sorted rooftop items (skylights, HVAC units, penthouse/antenna, Tier 4 solar panel rows)
    type BaseRoofItem = {
      kind: 'skylight' | 'hvac' | 'penthouse' | 'solar';
      uMin: number;
      uMax: number;
      vMin: number;
      vMax: number;
      zTop: number;
      withAntenna?: boolean;
    };
    const items: BaseRoofItem[] = [];

    const inU0 = u0 + parIn + 5;
    const inU1 = u1 - parIn - 5;
    const inV0 = v0 + parIn + 5;
    const inV1 = v1 - parIn - 5;
    const inW = inU1 - inU0;
    const inL = inV1 - inV0;

    if (tier === 2) {
      // 2 skylights + 1 HVAC unit
      for (let i = 0; i < 2; i++) {
        const cv = inV0 + inL * (0.28 + i * 0.44);
        const cu = inU0 + inW * 0.56;
        items.push({
          kind: 'skylight',
          uMin: cu - 6.0,
          uMax: cu + 6.0,
          vMin: cv - 13.0,
          vMax: cv + 13.0,
          zTop: deckZ + 2.3,
        });
      }
      const hU = inU0 + inW * 0.22;
      const hV = inV0 + inL * 0.72;
      items.push({
        kind: 'hvac',
        uMin: hU - 5.5,
        uMax: hU + 5.5,
        vMin: hV - 6.5,
        vMax: hV + 6.5,
        zTop: deckZ + 4.4,
      });
    } else if (tier === 3) {
      // Row of 3 skylights + 2 HVAC units + rooftop technical penthouse
      for (let i = 0; i < 3; i++) {
        const cv = inV0 + inL * (0.22 + i * 0.29);
        const cu = inU0 + inW * 0.62;
        items.push({
          kind: 'skylight',
          uMin: cu - 6.2,
          uMax: cu + 6.2,
          vMin: cv - 10.5,
          vMax: cv + 10.5,
          zTop: deckZ + 2.4,
        });
      }
      for (let i = 0; i < 2; i++) {
        const cv = inV0 + inL * (0.26 + i * 0.34);
        const cu = inU0 + inW * 0.24;
        items.push({
          kind: 'hvac',
          uMin: cu - 5.8,
          uMax: cu + 5.8,
          vMin: cv - 6.5,
          vMax: cv + 6.5,
          zTop: deckZ + 4.6,
        });
      }
      // Small technical rooftop penthouse / access hatch near back corner
      items.push({
        kind: 'penthouse',
        uMin: inU0 + 1,
        uMax: inU0 + 15,
        vMin: inV1 - 16,
        vMax: inV1 - 2,
        zTop: deckZ + 5.4,
        withAntenna: false,
      });
    } else {
      // TIER 4 HQ: 2 neat rows of photovoltaic solar panels + row of 3 skylights + 2 HVAC units + technical penthouse w/ antenna
      // Row of 3 skylights along the warehouse right half
      for (let i = 0; i < 3; i++) {
        const cv = inV0 + inL * (0.28 + i * 0.27);
        const cu = inU0 + inW * 0.8;
        items.push({
          kind: 'skylight',
          uMin: cu - 5.8,
          uMax: cu + 5.8,
          vMin: cv - 10.5,
          vMax: cv + 10.5,
          zTop: deckZ + 2.5,
        });
      }

      // 2 parallel rows x 3 photovoltaic solar panel arrays (navy cells w/ bright frames & glare)
      for (let row = 0; row < 2; row++) {
        const cu = inU0 + inW * (0.18 + row * 0.26);
        for (let col = 0; col < 3; col++) {
          const cv = inV0 + inL * (0.2 + col * 0.21);
          items.push({
            kind: 'solar',
            uMin: cu - 7.5,
            uMax: cu + 7.5,
            vMin: cv - 8.5,
            vMax: cv + 8.5,
            zTop: deckZ + 2.8,
          });
        }
      }

      // 2 modern HVAC units near rear-right deck
      for (let i = 0; i < 2; i++) {
        const cu = inU0 + inW * (0.36 + i * 0.24);
        const cv = inV1 - 11;
        items.push({
          kind: 'hvac',
          uMin: cu - 6.0,
          uMax: cu + 6.0,
          vMin: cv - 6.0,
          vMax: cv + 6.0,
          zTop: deckZ + 4.8,
        });
      }

      // Technical penthouse with communication antenna mast at back-left roof corner
      items.push({
        kind: 'penthouse',
        uMin: inU0 + 1,
        uMax: inU0 + 17,
        vMin: inV1 - 18,
        vMax: inV1 - 2,
        zTop: deckZ + 6.4,
        withAntenna: true,
      });
    }

    // Strict isometric back-to-front sorting of all rooftop assemblies
    items.sort(
      (a, c) => a.uMin + a.uMax - (a.vMin + a.vMax) - (c.uMin + c.uMax - (c.vMin + c.vMax))
    );

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'skylight') {
        drawIsoBox(
          ctx,
          it.uMin,
          it.uMax,
          it.vMin,
          it.vMax,
          deckZ,
          it.zTop,
          { roof: '#bae6fd', leftWall: '#475569', rightWall: '#334155', outline: ink },
          invScale,
          0.8
        );
        const spanV = it.vMax - it.vMin;
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
        ctx.lineWidth = 0.65 * invScale;
        for (let m = 1; m <= 2; m++) {
          const mv = it.vMin + (spanV * m) / 3;
          const a = isoPtZ(it.uMin, mv, it.zTop);
          const c = isoPtZ(it.uMax, mv, it.zTop);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
        }
        const gA = isoPtZ(it.uMin + 1.8, it.vMin + 2.2, it.zTop);
        const gB = isoPtZ(it.uMax - 1.8, it.vMax - 2.2, it.zTop);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
        ctx.lineWidth = 0.95 * invScale;
        ctx.beginPath();
        ctx.moveTo(gA.x, gA.y);
        ctx.lineTo(gB.x, gB.y);
        ctx.stroke();
      } else if (it.kind === 'hvac') {
        drawIsoBox(
          ctx,
          it.uMin,
          it.uMax,
          it.vMin,
          it.vMax,
          deckZ,
          it.zTop,
          { roof: '#e2e8f0', leftWall: '#cbd5e1', rightWall: '#94a3b8', outline: ink },
          invScale,
          0.8
        );
        const fc = isoPtZ((it.uMin + it.uMax) * 0.5, (it.vMin + it.vMax) * 0.5, it.zTop + 0.1);
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        ctx.ellipse(fc.x, fc.y, 4.0, 2.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.6 * invScale;
        ctx.beginPath();
        ctx.moveTo(fc.x - 2.8, fc.y);
        ctx.lineTo(fc.x + 2.8, fc.y);
        ctx.moveTo(fc.x, fc.y - 1.4);
        ctx.lineTo(fc.x, fc.y + 1.4);
        ctx.stroke();
      } else if (it.kind === 'solar') {
        // Tilted photovoltaic solar panel array (raised back edge along vMax, dark navy cells + silver frame)
        const tiltLow = deckZ + 0.8;
        const tiltHigh = it.zTop;
        const pB = isoPtZ(it.uMin, it.vMax, tiltHigh);
        const pR = isoPtZ(it.uMax, it.vMax, tiltHigh);
        const pF = isoPtZ(it.uMax, it.vMin, tiltLow);
        const pL = isoPtZ(it.uMin, it.vMin, tiltLow);
        // Dark aluminum mounting struts beneath raised edge
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.9 * invScale;
        const stL0 = isoPtZ(it.uMin + 1, it.vMax - 1, deckZ);
        const stL1 = isoPtZ(it.uMin + 1, it.vMax - 1, tiltHigh);
        const stR0 = isoPtZ(it.uMax - 1, it.vMax - 1, deckZ);
        const stR1 = isoPtZ(it.uMax - 1, it.vMax - 1, tiltHigh);
        ctx.beginPath();
        ctx.moveTo(stL0.x, stL0.y);
        ctx.lineTo(stL1.x, stL1.y);
        ctx.moveTo(stR0.x, stR0.y);
        ctx.lineTo(stR1.x, stR1.y);
        ctx.stroke();

        // Silver-framed navy photovoltaic panel plane
        drawIsoQuad(ctx, [pB, pR, pF, pL], '#1e3a8a', '#e2e8f0', 1.15 * invScale);
        drawIsoQuad(ctx, [pB, pR, pF, pL], undefined, ink, 0.7 * invScale);

        // Photovoltaic cell grid lines
        ctx.strokeStyle = 'rgba(147, 197, 253, 0.45)';
        ctx.lineWidth = 0.55 * invScale;
        const midU = (it.uMin + it.uMax) * 0.5;
        const midV = (it.vMin + it.vMax) * 0.5;
        const midZ = (tiltLow + tiltHigh) * 0.5;
        const gu0 = isoPtZ(midU, it.vMin, tiltLow);
        const gu1 = isoPtZ(midU, it.vMax, tiltHigh);
        const gv0 = isoPtZ(it.uMin, midV, midZ);
        const gv1 = isoPtZ(it.uMax, midV, midZ);
        ctx.beginPath();
        ctx.moveTo(gu0.x, gu0.y);
        ctx.lineTo(gu1.x, gu1.y);
        ctx.moveTo(gv0.x, gv0.y);
        ctx.lineTo(gv1.x, gv1.y);
        ctx.stroke();

        // Diagonal glossy blue-white solar glare streak
        drawIsoQuad(
          ctx,
          [
            isoPtZ(it.uMin + 2.0, it.vMax - 1.5, tiltHigh - 0.1),
            isoPtZ(it.uMin + 6.5, it.vMax - 1.5, tiltHigh - 0.1),
            isoPtZ(it.uMin + 4.0, it.vMin + 1.5, tiltLow + 0.1),
            isoPtZ(it.uMin + 1.2, it.vMin + 1.5, tiltLow + 0.1),
          ],
          'rgba(186, 230, 253, 0.34)'
        );
      } else {
        // Rooftop technical penthouse / service hub
        drawIsoBox(
          ctx,
          it.uMin,
          it.uMax,
          it.vMin,
          it.vMax,
          deckZ,
          it.zTop,
          { roof: '#64748b', leftWall: '#94a3b8', rightWall: '#475569', outline: ink },
          invScale,
          0.9
        );
        // Small louver grille on penthouse front wall
        drawIsoQuad(
          ctx,
          [
            isoPtZ(it.uMin + 3, it.vMin, deckZ + 1.4),
            isoPtZ(it.uMax - 3, it.vMin, deckZ + 1.4),
            isoPtZ(it.uMax - 3, it.vMin, it.zTop - 1.2),
            isoPtZ(it.uMin + 3, it.vMin, it.zTop - 1.2),
          ],
          '#334155',
          ink,
          0.6 * invScale
        );
        if (it.withAntenna) {
          // Slender HQ communication antenna mast + crossbars + amber beacon dot
          const antBase = isoPtZ((it.uMin + it.uMax) * 0.5, (it.vMin + it.vMax) * 0.5, it.zTop);
          const antTop = { x: antBase.x, y: antBase.y - 10.5 };
          ctx.strokeStyle = ink;
          ctx.lineWidth = 1.15 * invScale;
          ctx.beginPath();
          ctx.moveTo(antBase.x, antBase.y);
          ctx.lineTo(antTop.x, antTop.y);
          ctx.moveTo(antTop.x - 3.6, antTop.y + 3.0);
          ctx.lineTo(antTop.x + 3.6, antTop.y + 1.6);
          ctx.moveTo(antTop.x - 2.6, antTop.y + 5.6);
          ctx.lineTo(antTop.x + 2.6, antTop.y + 4.4);
          ctx.stroke();
          ctx.fillStyle = '#f97316';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 0.65 * invScale;
          ctx.beginPath();
          ctx.arc(antTop.x, antTop.y, 1.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // Corporate orange-and-white graphic logo signboard mounted cleanly on parapet (Tiers 3 & 4)
    if (tier === 3) {
      drawBaseBrandSign(true, 0.36, 0.72, parTop - 0.1, parTop + 5.0, ov);
    } else if (tier === 4) {
      drawBaseBrandSign(true, 0.38, 0.76, parTop - 0.1, parTop + 5.6, ov);
    }
  }

  // ===========================================================================
  // 5. TIER 4 EXTERIOR ILLUMINATED HQ TOTEM / PYLON AT FRONT CORNER
  //    (Drawn last since it stands closest to the camera beside bFront = (uMax, vMin))
  // ===========================================================================
  if (tier === 4) {
    const tU0 = u1 + 2.4;
    const tU1 = u1 + 5.4;
    const tV0 = v0 - 5.2;
    const tV1 = v0 - 2.2;
    // Soft ground shadow under totem
    drawIsoQuad(
      ctx,
      [
        isoPtZ(tU0 - 0.8, tV1 + 0.8, 0.05),
        isoPtZ(tU1 + 1.6, tV1 + 0.8, 0.05),
        isoPtZ(tU1 + 1.6, tV0 - 0.8, 0.05),
        isoPtZ(tU0 - 0.8, tV0 - 0.8, 0.05),
      ],
      'rgba(15, 23, 42, 0.3)'
    );
    // Concrete plinth base
    drawIsoBox(
      ctx,
      tU0 - 0.4,
      tU1 + 0.4,
      tV0 - 0.4,
      tV1 + 0.4,
      0,
      1.6,
      { roof: '#94a3b8', leftWall: '#64748b', rightWall: '#475569', outline: ink, ridge: 'none' },
      invScale,
      0.75
    );
    // Tall sleek dark anthracite corporate pylon column
    drawIsoBox(
      ctx,
      tU0,
      tU1,
      tV0,
      tV1,
      1.6,
      14.2,
      { roof: '#f97316', leftWall: '#1e293b', rightWall: '#0f172a', outline: ink },
      invScale,
      0.9
    );
    // Glowing vertical amber-orange brand strip & illuminated white top emblem panel on totem faces
    drawIsoQuad(
      ctx,
      [
        isoPtZ(tU0 + 0.5, tV0, 2.4),
        isoPtZ(tU0 + 1.3, tV0, 2.4),
        isoPtZ(tU0 + 1.3, tV0, 13.4),
        isoPtZ(tU0 + 0.5, tV0, 13.4),
      ],
      '#f97316'
    );
    drawIsoQuad(
      ctx,
      [
        isoPtZ(tU0 + 1.5, tV0, 10.0),
        isoPtZ(tU1 - 0.3, tV0, 10.0),
        isoPtZ(tU1 - 0.3, tV0, 13.2),
        isoPtZ(tU0 + 1.5, tV0, 13.2),
      ],
      '#fef3c7',
      ink,
      0.45 * invScale
    );
    drawIsoQuad(
      ctx,
      [
        isoPtZ(tU1, tV0 + 0.6, 2.4),
        isoPtZ(tU1, tV0 + 1.4, 2.4),
        isoPtZ(tU1, tV0 + 1.4, 13.4),
        isoPtZ(tU1, tV0 + 0.6, 13.4),
      ],
      '#ea580c'
    );
  }
}

/**
 * Creates Z-sorted dynamic isometric entities for all company delivery vans currently parked
 * on Base fleet parking stalls (`P1–P8`), skipping `activeOutVanIndex` while that van is
 * out on a route. Keeps static ground caching (`viewportGroundCanvas`) completely untouched.
 */
export function createBaseParkedVanEntities(
  baseDepot: BaseDepotSpec,
  vansCount: number,
  activeOutVanIndex: number | null,
  ownedVans?: readonly OwnedVan[]
): DepthSortedEntity[] {
  const slots = getBaseParkedVanSlots(baseDepot.parking, vansCount, activeOutVanIndex);
  return slots.map((slot) => {
    const owned = ownedVans?.find((v) => v.index === slot.vanIndex);
    return createParkedVanDepthEntity({
      ...slot,
      condition: owned?.condition ?? 'used',
      tier: owned?.tier ?? 'standard',
    });
  });
}
