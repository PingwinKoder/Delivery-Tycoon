import type { Point } from '../types/roadGraph';
import type { ScooterModelId, VanCondition, VanTier } from '../types/orders';
import type { BaseBikeRackSpec, BaseLoadingZoneSpec } from './cityMap';
import { isoToCanvas } from './cityMap';
import type { ParcelLockerSlot } from './buildings';
import type { SupportedLanguage } from './settingsSystem';

/** Compact, minimalist bicycle & rider scale (~20% smaller than 0.67 for crisp city readability) */
export const DEFAULT_BICYCLE_SCALE = 0.54;
/** Orthographic isometric scale for courier scooters (compact 2-wheeler silhouette slightly fuller than bicycles) */
export const DEFAULT_SCOOTER_SCALE = 0.62;
/** Orthographic isometric scale for delivery vans (fits cleanly in P1–P8 stalls) */
export const DEFAULT_VAN_SCALE = 1.0;
/** Orthographic isometric scale for full-size city buses */
export const DEFAULT_CITY_BUS_SCALE = 1.0;
/** Orthographic isometric scale for civilian NPC passenger cars */
export const DEFAULT_NPC_CAR_SCALE = 1.0;

export interface NpcCarRenderOptions {
  x: number;
  y: number;
  /** World-canvas heading angle in radians (Math.atan2(dy, dx)) */
  angle: number;
  /** Wheel rotation phase in radians */
  wheelPhase: number;
  /** Passenger car silhouette variant */
  bodyType: 'hatchback' | 'sedan' | 'suv' | 'kombi';
  /** Base paint color in hex (e.g. '#cbd5e1', '#1e3a8a') */
  colorHex: string;
  /** True when braking/halted so rear brake lights glow brighter */
  isBraking?: boolean;
  /** Scale multiplier (defaults to DEFAULT_NPC_CAR_SCALE) */
  scale?: number;
}

export interface CityBusRenderOptions {
  x: number;
  y: number;
  /** World-canvas heading angle in radians (Math.atan2(dy, dx)) */
  angle: number;
  /** Wheel rotation phase in radians */
  wheelPhase: number;
  /** City bus line number controlling municipal livery & destination display */
  lineNumber: '101' | '102';
  /** True when warm interior cabin lighting illuminates the side passenger windows at night */
  interiorLightsOn?: boolean;
  /** True when the left amber turn signal (front-left & rear-left corners) is currently lit */
  leftBlinkerOn?: boolean;
  /** True when brake/stop lights should glow brighter (halted at bay or traffic) */
  isStopped?: boolean;
  /** Scale multiplier (defaults to DEFAULT_CITY_BUS_SCALE) */
  scale?: number;
}

export interface ScooterRenderOptions {
  x: number;
  y: number;
  /** World-canvas heading angle in radians (Math.atan2(dy, dx)) */
  angle: number;
  /** True when courier rider wearing a helmet sits on the scooter; false when parked empty */
  withRider: boolean;
  /** Wheel rotation angle in radians */
  wheelPhase: number;
  /** Scooter catalog model: 'scooter_city' (compact top box) or 'scooter_cargo' (larger insulated cargo box) */
  modelId?: ScooterModelId;
  /** True while halted at destination handing parcels */
  isDelivering?: boolean;
  /** Optional 1-based courier slot index (#1–#6) shown in the floating label */
  courierSlotIndex?: number;
  /** Current number of packages onboard */
  cargoCount?: number;
  /** Maximum scooter cargo capacity (7 or 8) */
  cargoCapacity?: number;
  /** Inverse zoom scale factor for crisp floating cargo badge */
  invScale?: number;
  /** Scale multiplier (defaults to DEFAULT_SCOOTER_SCALE) */
  scale?: number;
}

export interface DeliveryVanRenderOptions {
  x: number;
  y: number;
  /** World-canvas heading angle in radians (Math.atan2(dy, dx)) */
  angle: number;
  /** Wheel rotation phase in radians */
  wheelPhase: number;
  /** True while halted at destination handing off parcels */
  isDelivering?: boolean;
  /** Vehicle condition styling ('used' warm cream + ribs/steel rims vs 'new' crisp white + LED/alloys) */
  condition?: VanCondition;
  /** Van tier controlling roof height (Lite/Standard/Pro) and 1/2/3 horizontal livery stripes */
  tier?: VanTier;
  /** Optional external supply-van livery ('player' default orange vs independent supermarket suppliers) */
  livery?: 'player' | 'supply_green' | 'supply_blue';
  /** Optional 1-based courier slot index (#1–#6) shown in the floating label (e.g. "#2 • 14/20") */
  courierSlotIndex?: number;
  /** Current number of packages onboard (draws crisp cargo counter when provided) */
  cargoCount?: number;
  /** Maximum van cargo capacity (defaults to 12) */
  cargoCapacity?: number;
  /** Inverse zoom scale factor for crisp floating cargo badge */
  invScale?: number;
  /** Scale multiplier (defaults to DEFAULT_VAN_SCALE) */
  scale?: number;
}

export interface BicycleRenderOptions {
  x: number;
  y: number;
  /** World-canvas heading angle in radians (Math.atan2(dy, dx)) */
  angle: number;
  /** True when courier rider with orange backpack is on the bike; false for empty parked bike */
  withRider: boolean;
  /** Wheel rotation angle in radians (drives subtle spoke spin & riding motion) */
  wheelPhase: number;
  /** True while paused at destination handing off the parcel (rider inside building/yard, empty bike parked) */
  isDelivering?: boolean;
  /** Optional 1-based courier slot index (#1–#6) shown in the floating label (e.g. "#1 • 3/5") */
  courierSlotIndex?: number;
  /** Current number of packages onboard (draws crisp floating badge on active couriers when provided) */
  cargoCount?: number;
  /** Maximum bicycle cargo capacity (defaults to 5) */
  cargoCapacity?: number;
  /** Inverse zoom scale factor for crisp floating cargo badge */
  invScale?: number;
  /** Scale multiplier (defaults to DEFAULT_BICYCLE_SCALE in world pixel units) */
  scale?: number;
}

interface Vec2 {
  x: number;
  y: number;
}

export function drawCourierFloatingBadge(
  ctx: CanvasRenderingContext2D,
  anchor: Vec2,
  cargoCount: number,
  cargoCapacity: number,
  invScale: number,
  courierSlotIndex?: number
) {
  const badgeScale = Math.max(0.75, Math.min(1.55, invScale));
  const label =
    typeof courierSlotIndex === 'number'
      ? `#${courierSlotIndex} • ${cargoCount}/${cargoCapacity}`
      : `${cargoCount}/${cargoCapacity}`;
  const fontSize = 9.2 * badgeScale;
  ctx.font = `700 ${fontSize}px 'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
  const textW = ctx.measureText(label).width;
  const padX = 4.2 * badgeScale;
  const boxW = textW + padX * 2;
  const boxH = 13.5 * badgeScale;
  const bx = anchor.x - boxW / 2;
  const by = anchor.y - boxH;
  const r = 3.2 * badgeScale;

  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + boxW - r, by);
  ctx.quadraticCurveTo(bx + boxW, by, bx + boxW, by + r);
  ctx.lineTo(bx + boxW, by + boxH - r);
  ctx.quadraticCurveTo(bx + boxW, by + boxH, bx + boxW - r, by + boxH);
  ctx.lineTo(bx + r, by + boxH);
  ctx.quadraticCurveTo(bx, by + boxH, bx, by + boxH - r);
  ctx.lineTo(bx, by + r);
  ctx.quadraticCurveTo(bx, by, bx + r, by);
  ctx.closePath();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
  ctx.fill();
  ctx.strokeStyle = cargoCount > 0 ? '#f97316' : '#64748b';
  ctx.lineWidth = 1.15 * badgeScale;
  ctx.stroke();

  ctx.fillStyle = cargoCount > 0 ? '#fed7aa' : '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, anchor.x, by + boxH / 2 + 0.3 * badgeScale);
}

/**
 * Computes orthonormal 2:1 isometric ground basis vectors for a canvas heading angle:
 *  - forward (fwdX, fwdY): unit vector along road heading in canvas pixels
 *  - side (sideX, sideY): perpendicular vector in the isometric (u, v) ground plane
 *  - vertical up is straight screen-up (0, -1), keeping bike & rider cleanly upright.
 */
function buildIsoBasis(angle: number): {
  fwdX: number;
  fwdY: number;
  sideX: number;
  sideY: number;
} {
  const fwdX = Math.cos(angle);
  const fwdY = Math.sin(angle);

  const du = fwdX * 0.5 + fwdY;
  const dv = fwdX * 0.5 - fwdY;

  const rawSideX = -dv + du;
  const rawSideY = (-dv - du) * 0.5;
  const rawLen = Math.hypot(rawSideX, rawSideY) || 1;

  const sideScale = 0.72;
  return {
    fwdX,
    fwdY,
    sideX: (rawSideX / rawLen) * sideScale,
    sideY: (rawSideY / rawLen) * sideScale,
  };
}

/**
 * Renders a crisp, minimalist orthographic isometric bicycle (and optional courier rider
 * with orange backpack) directly in canvas world pixel space.
 */
export function drawIsometricBicycle(
  ctx: CanvasRenderingContext2D,
  opts: BicycleRenderOptions
) {
  const {
    x,
    y,
    angle,
    withRider,
    wheelPhase: _wheelPhase,
    isDelivering = false,
    courierSlotIndex,
    cargoCount,
    cargoCapacity = 5,
    invScale = 1,
    scale = DEFAULT_BICYCLE_SCALE,
  } = opts;
  void _wheelPhase;

  const { fwdX, fwdY, sideX, sideY } = buildIsoBasis(angle);
  const s = scale;

  const pt = (fwd: number, side: number, up: number): Vec2 => ({
    x: x + (fwd * fwdX + side * sideX) * s,
    y: y + (fwd * fwdY + side * sideY - up) * s,
  });

  const line = (a: Vec2, b: Vec2) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };

  const ridingBob = 0;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Subtle orange handoff ring around the parked empty bike while courier delivers
  if (isDelivering) {
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.85)';
    ctx.fillStyle = 'rgba(249, 115, 22, 0.16)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(x, y, 10.5 * s + 2.5, 5.2 * s + 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 2. Grounded shadow ellipse
  ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const p = pt(Math.cos(a) * 9.8, Math.sin(a) * 3.4, 0);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fill();

  // 3. Minimalist isometric wheels (clean dark tire + 2 rotating crossed spokes)
  const drawWheel = (centerFwd: number) => {
    const r = 4.2;
    const centerUp = r;
    const steps = 12;

    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const p = pt(centerFwd + Math.cos(theta) * r, 0, centerUp + Math.sin(theta) * r);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.16)';
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.0 * s;
    ctx.stroke();

    // Static crossed spokes (no wheel-spin animation)
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.lineWidth = 0.8 * s;
    for (let k = 0; k < 2; k++) {
      const a = 0.4 + (k * Math.PI) / 2;
      line(
        pt(centerFwd + Math.cos(a) * (r - 0.8), 0, centerUp + Math.sin(a) * (r - 0.8)),
        pt(centerFwd - Math.cos(a) * (r - 0.8), 0, centerUp - Math.sin(a) * (r - 0.8))
      );
    }
  };

  const rearAxle = pt(-6.5, 0, 4.2);
  const frontAxle = pt(6.5, 0, 4.2);
  if (rearAxle.y <= frontAxle.y) {
    drawWheel(-6.5);
    drawWheel(6.5);
  } else {
    drawWheel(6.5);
    drawWheel(-6.5);
  }

  // 4. Clean diamond bicycle frame (dark outline + BAZA orange core)
  const bb = pt(-0.8, 0, 4.4);
  const seatTop = pt(-3.2, 0, 10.5 + ridingBob * 0.25);
  const headTop = pt(4.3, 0, 11.4 + ridingBob * 0.25);

  const strokeFrame = (color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * s;
    line(rearAxle, bb);
    line(rearAxle, seatTop);
    line(bb, seatTop);
    line(bb, headTop);
    line(seatTop, headTop);
    line(frontAxle, headTop);
  };

  strokeFrame('#0f172a', 2.9);
  strokeFrame('#f97316', 1.65);

  // Compact saddle
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.5 * s;
  line(pt(-4.7, 0, 11.2 + ridingBob * 0.25), pt(-1.7, 0, 11.2 + ridingBob * 0.25));

  // Clean handlebar
  const barL = pt(4.0, -3.9, 12.0 + ridingBob * 0.25);
  const barR = pt(4.0, 3.9, 12.0 + ridingBob * 0.25);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.3 * s;
  line(barL, barR);

  // 5. Minimalist courier rider silhouette (legs, torso, arms, vivid orange backpack, helmet)
  if (withRider) {
    const shoulderL = pt(0.5, -2.6, 18.2 + ridingBob);
    const shoulderR = pt(0.5, 2.6, 18.2 + ridingBob);
    const hipL = pt(-2.8, -1.8, 11.5 + ridingBob);
    const hipR = pt(-2.8, 1.8, 11.5 + ridingBob);

    // Static pedal stance (wheelPhase intentionally ignored)
    const pedal = 0;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.4 * s;
    line(hipL, pt(-0.8, -1.5, 4.6 + pedal));
    line(hipR, pt(-0.8, 1.5, 4.6 - pedal));

    // Far arm
    const leftIsFar = shoulderL.y < shoulderR.y;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.2 * s;
    line(leftIsFar ? shoulderL : shoulderR, leftIsFar ? barL : barR);

    // Leaning dark-slate torso
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.15 * s;
    ctx.beginPath();
    ctx.moveTo(hipL.x, hipL.y);
    ctx.lineTo(hipR.x, hipR.y);
    ctx.lineTo(shoulderR.x, shoulderR.y);
    ctx.lineTo(shoulderL.x, shoulderL.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Bold minimalist orange courier backpack (clean rounded block on rider's back)
    const bpBack = -6.0;
    const bpFront = -1.6;
    const bpHalf = 2.8;
    const bpBot = 13.0 + ridingBob;
    const bpTop = 20.4 + ridingBob;

    const b1 = pt(bpBack, -bpHalf, bpBot);
    const b2 = pt(bpFront, -bpHalf, bpBot);
    const b3 = pt(bpFront, bpHalf, bpBot);
    const b4 = pt(bpBack, bpHalf, bpBot);
    const t1 = pt(bpBack, -bpHalf, bpTop);
    const t2 = pt(bpFront, -bpHalf, bpTop);
    const t3 = pt(bpFront, bpHalf, bpTop);
    const t4 = pt(bpBack, bpHalf, bpTop);

    const drawQuad = (a: Vec2, b: Vec2, c: Vec2, d: Vec2, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#7c2d12';
      ctx.lineWidth = 0.9 * s;
      ctx.stroke();
    };

    const sideFaces: Array<{ avgY: number; pts: [Vec2, Vec2, Vec2, Vec2]; fill: string }> = [
      { avgY: (b1.y + b4.y) / 2, pts: [b1, b4, t4, t1], fill: '#ea580c' },
      { avgY: (b2.y + b3.y) / 2, pts: [b2, b3, t3, t2], fill: '#c2410c' },
      { avgY: (b1.y + b2.y) / 2, pts: [b1, b2, t2, t1], fill: '#f97316' },
      { avgY: (b4.y + b3.y) / 2, pts: [b4, b3, t3, t4], fill: '#ea580c' },
    ];
    sideFaces.sort((a, b) => a.avgY - b.avgY);
    drawQuad(...sideFaces[2].pts, sideFaces[2].fill);
    drawQuad(...sideFaces[3].pts, sideFaces[3].fill);
    drawQuad(t1, t2, t3, t4, '#fb923c');

    // Near arm
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.2 * s;
    line(leftIsFar ? shoulderR : shoulderL, leftIsFar ? barR : barL);

    // Clean head + white courier helmet dome
    const headPos = pt(1.5, 0, 21.6 + ridingBob);
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y + 0.7 * s, 2.3 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y - 0.3 * s, 2.9 * s, Math.PI * 0.92, Math.PI * 2.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 6. Crisp floating courier & cargo badge (`#1 • 3/5`) above active courier bicycle
  if (typeof cargoCount === 'number') {
    const anchor = pt(-0.8, 0, withRider ? 27.5 + ridingBob : 17.0);
    drawCourierFloatingBadge(ctx, anchor, cargoCount, cargoCapacity, invScale, courierSlotIndex);
  }

  ctx.restore();
}

/**
 * Computes exact 2:1 isometric ground basis vectors aligned to a canvas heading angle,
 * where 1 unit of `fwd` or `side` equals 1 exact isometric grid unit on the city ground plane.
 */
function buildExactIsoGroundBasis(angle: number): {
  fwdX: number;
  fwdY: number;
  sideX: number;
  sideY: number;
} {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rawU = cos * 0.5 + sin;
  const rawV = cos * 0.5 - sin;
  const isoLen = Math.hypot(rawU, rawV) || 1;
  const uFwd = rawU / isoLen;
  const vFwd = rawV / isoLen;

  // 90° clockwise right vector in isometric (u, v) space
  const uSide = vFwd;
  const vSide = -uFwd;

  return {
    fwdX: uFwd + vFwd,
    fwdY: (uFwd - vFwd) * 0.5,
    sideX: uSide + vSide,
    sideY: (uSide - vSide) * 0.5,
  };
}

/**
 * Draws a true 3D orthographic-isometric vehicle wheel (inner sidewall, 3D tread cylinder band,
 * outer tire sidewall, static 3D rim, and static 3D center hub) projected strictly via `pt(fwd, side, up)`
 * with zero 2D `ctx.arc`/`ctx.ellipse` circles and zero wheel-spin animation.
 */
function drawIsometricWheel3D(
  ctx: CanvasRenderingContext2D,
  pt: (fwd: number, side: number, up: number) => Vec2,
  fillPoly: (pts: readonly Vec2[], fill: string, stroke?: string, lineWidth?: number) => void,
  opts: {
    axleFwd: number;
    sideSign: number;
    halfW: number;
    radius: number;
    centerZ: number;
    tireThickness: number;
    s: number;
    rimFill: string;
    rimStroke: string;
    hubFill: string;
    isNear: boolean;
  }
) {
  const {
    axleFwd,
    sideSign,
    halfW,
    radius,
    centerZ,
    tireThickness,
    s,
    rimFill,
    rimStroke,
    hubFill,
    isNear,
  } = opts;

  const steps = 12;
  const wheelSideOuter = sideSign * (halfW - 0.24);
  const wheelSideInner = sideSign * Math.max(0.2, halfW - 0.24 - tireThickness);

  // Dark recessed wheel-well backing cavity behind near-side wheel so no bright gap shows inside the fender arch
  if (isNear) {
    const wellPts: Vec2[] = [];
    const wellR = radius * 1.12;
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI;
      wellPts.push(pt(axleFwd - Math.cos(a) * wellR, wheelSideInner, centerZ + Math.sin(a) * wellR));
    }
    wellPts.push(pt(axleFwd + wellR, wheelSideInner, Math.max(0.1, centerZ - radius * 0.35)));
    wellPts.push(pt(axleFwd - wellR, wheelSideInner, Math.max(0.1, centerZ - radius * 0.35)));
    fillPoly(wellPts, '#090d16');
  }

  const innerRing: Vec2[] = [];
  const outerRing: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const fwd = axleFwd + ca * radius;
    const up = centerZ + sa * radius;
    innerRing.push(pt(fwd, wheelSideInner, up));
    outerRing.push(pt(fwd, wheelSideOuter, up));
  }

  // 1. Inner tire disc & full 3D tread band connecting inner -> outer sidewall (shows realistic narrow profile head-on/tail-on)
  fillPoly(innerRing, '#0f172a');
  for (let i = 0; i < steps; i++) {
    const next = (i + 1) % steps;
    fillPoly([innerRing[i], innerRing[next], outerRing[next], outerRing[i]], '#0f172a', '#0f172a', 0.35 * s);
  }

  // 2. Outer tire sidewall projected in 3D
  fillPoly(outerRing, '#1e293b', '#0f172a', 0.85 * s);

  // 3. Static 3D alloy/steel rim polygon
  const rimR = radius * 0.56;
  const rimRing: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    rimRing.push(pt(axleFwd + Math.cos(a) * rimR, wheelSideOuter, centerZ + Math.sin(a) * rimR));
  }
  fillPoly(rimRing, rimFill, rimStroke, 0.6 * s);

  // 4. Static 3D center hubcap polygon
  const hubR = radius * 0.22;
  const hubRing: Vec2[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    hubRing.push(pt(axleFwd + Math.cos(a) * hubR, wheelSideOuter, centerZ + Math.sin(a) * hubR));
  }
  fillPoly(hubRing, hubFill);
}

/**
 * Generates the bottom edge of a vehicle's side wall with two smooth rounded wheel-arch cutouts
 * carved upward over `rearAxleL` and `frontAxleL`, plus returns the two arch polylines for fender trim.
 */
function buildBottomEdgeWithWheelArches(
  pt: (fwd: number, side: number, up: number) => Vec2,
  sideCoord: number,
  rearL: number,
  frontL: number,
  zChassis: number,
  rearAxleL: number,
  frontAxleL: number,
  archHalfW: number,
  archRise: number
): { bottomPts: Vec2[]; rearArchPts: Vec2[]; frontArchPts: Vec2[] } {
  const buildArch = (axleL: number): Vec2[] => {
    const archSteps = 6;
    const pts: Vec2[] = [];
    for (let i = 0; i <= archSteps; i++) {
      const t = i / archSteps;
      const theta = t * Math.PI;
      const fwd = axleL - Math.cos(theta) * archHalfW;
      const up = zChassis + Math.sin(theta) * archRise;
      pts.push(pt(fwd, sideCoord, up));
    }
    return pts;
  };

  const rearArchPts = buildArch(rearAxleL);
  const frontArchPts = buildArch(frontAxleL);

  const bottomPts: Vec2[] = [
    pt(rearL, sideCoord, zChassis),
    ...rearArchPts,
    ...frontArchPts,
    pt(frontL, sideCoord, zChassis),
  ];

  return { bottomPts, rearArchPts, frontArchPts };
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  pts: readonly Vec2[],
  stroke: string,
  lineWidth: number
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/**
 * Renders a crisp, sharp-outlined isometric delivery van (20-package class) matching the game's
 * illustrated aesthetic: dark `#1e293b` contours, white body, company orange livery stripe,
 * sloped windshield, wheels, headlights/taillights, and optional live cargo counter (`X/20`).
 */
export function drawIsometricDeliveryVan(
  ctx: CanvasRenderingContext2D,
  opts: DeliveryVanRenderOptions
) {
  const {
    x,
    y,
    angle,
    wheelPhase: _wheelPhase,
    isDelivering = false,
    condition = 'used',
    tier = 'standard',
    livery = 'player',
    courierSlotIndex,
    cargoCount,
    cargoCapacity = 12,
    invScale = 1,
    scale = DEFAULT_VAN_SCALE,
  } = opts;
  void _wheelPhase;

  const isNew = condition === 'new';

  const { fwdX, fwdY, sideX, sideY } = buildExactIsoGroundBasis(angle);
  const s = scale;

  const pt = (fwd: number, side: number, up: number): Vec2 => ({
    x: x + (fwd * fwdX + side * sideX) * s,
    y: y + (fwd * fwdY + side * sideY) * s - up * s,
  });

  const fillPoly = (
    pts: readonly Vec2[],
    fill: string,
    stroke?: string,
    lineWidth = 1.15 * s
  ) => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  // Zero vertical bounce so straight-driving vans never redraw offscreen textures
  const driveBob = 0;

  // Dimensions in isometric units (fits comfortably inside 11.5 x 22 Base parking stall)
  const rearL = -8.6;
  const cabSplitL = 3.2;
  const hoodL = 6.2;
  const frontL = 8.7;
  const halfW = 4.15;
  const rearAxleL = -5.0;
  const frontAxleL = 5.2;

  const roofBaseHeight = tier === 'lite' ? 10.1 : tier === 'pro' ? 12.4 : 11.2;
  const zChassis = 2.0 + driveBob;
  const zBelt = 6.9 + driveBob;
  const zRoof = roofBaseHeight + driveBob;
  const zHood = 6.2 + driveBob;

  // Full-length horizontal stripe bands strictly inside [3.45, 5.95] so they run cleanly from rearL to frontL
  const stripeBands: ReadonlyArray<readonly [number, number]> =
    tier === 'lite'
      ? [[4.45 + driveBob, 5.15 + driveBob]]
      : tier === 'pro'
        ? [
            [3.5 + driveBob, 4.02 + driveBob],
            [4.38 + driveBob, 4.9 + driveBob],
            [5.26 + driveBob, 5.78 + driveBob],
          ]
        : [
            [3.85 + driveBob, 4.5 + driveBob],
            [4.95 + driveBob, 5.6 + driveBob],
          ];

  // Condition & livery-specific color palette
  // - player: crisp white/cream + company orange stripes
  // - supply_green: crisp white cold-chain supplier + forest-green stripes & roof chiller unit
  // - supply_blue: warm cream wholesale supplier + deep navy stripes
  const isSupplyGreen = livery === 'supply_green';
  const isSupplyBlue = livery === 'supply_blue';
  const isSupplyVan = isSupplyGreen || isSupplyBlue;

  const litBodyFill = isSupplyGreen
    ? '#f8fafc'
    : isSupplyBlue
      ? '#fefce8'
      : isNew
        ? '#ffffff'
        : '#f1efe9';
  const shadedBodyFill = isSupplyGreen
    ? '#e2e8f0'
    : isSupplyBlue
      ? '#e7e5d8'
      : isNew
        ? '#e2e8f0'
        : '#d6d3cb';
  const roofFill = isSupplyGreen
    ? '#ffffff'
    : isSupplyBlue
      ? '#fef9e7'
      : isNew
        ? '#ffffff'
        : '#ebe8e0';
  const noseFill = isSupplyGreen
    ? '#f1f5f9'
    : isSupplyBlue
      ? '#f5f2e4'
      : isNew
        ? '#f8fafc'
        : '#e7e4dc';
  const hoodFill = isSupplyGreen
    ? '#ffffff'
    : isSupplyBlue
      ? '#fcf9ec'
      : isNew
        ? '#ffffff'
        : '#edeae2';
  const windshieldFrameFill = isSupplyGreen
    ? '#e2e8f0'
    : isSupplyBlue
      ? '#e7e5d8'
      : isNew
        ? '#f1f5f9'
        : '#d6d3cb';
  const rearBodyFill = isSupplyGreen
    ? '#e2e8f0'
    : isSupplyBlue
      ? '#e5e2d5'
      : isNew
        ? '#e2e8f0'
        : '#d6d3cb';
  const glassFill = isSupplyVan ? '#38bdf8' : isNew ? '#0ea5e9' : '#38bdf8';

  const stripeLitFill = isSupplyGreen ? '#16a34a' : isSupplyBlue ? '#1d4ed8' : '#f97316';
  const stripeShadeFill = isSupplyGreen ? '#15803d' : isSupplyBlue ? '#1e3a8a' : '#ea580c';
  const noseAccentFill = isSupplyGreen ? '#16a34a' : isSupplyBlue ? '#1e40af' : '#f97316';
  const roofAccentFill = isSupplyGreen ? '#15803d' : isSupplyBlue ? '#1e3a8a' : '#f97316';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Subtle orange handoff ring when stopped at a city delivery/pickup point (player couriers only)
  if (isDelivering && !isSupplyVan) {
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.88)';
    ctx.fillStyle = 'rgba(249, 115, 22, 0.15)';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.ellipse(x, y, 14.5 * s + 2.5, 7.6 * s + 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 2. Grounded isometric drop shadow
  const shadowPts = [
    pt(rearL - 0.6, -halfW - 0.5, 0),
    pt(frontL + 0.7, -halfW - 0.5, 0),
    pt(frontL + 0.7, halfW + 0.5, 0),
    pt(rearL - 0.6, halfW + 0.5, 0),
  ].map((p) => ({ x: p.x + 1.2 * s, y: p.y + 0.9 * s }));
  fillPoly(shadowPts, 'rgba(15, 23, 42, 0.30)');

  // Determine which side (left = -halfW vs right = +halfW) and end (front vs rear) face the viewer
  const leftSideCenter = pt(0, -halfW, zBelt);
  const rightSideCenter = pt(0, halfW, zBelt);
  const frontCenter = pt(frontL, 0, zBelt);
  const rearCenter = pt(rearL, 0, zBelt);

  const leftFacingViewer = leftSideCenter.y >= rightSideCenter.y;
  const frontFacingViewer = frontCenter.y >= rearCenter.y;
  const nearSideSign = leftFacingViewer ? -1 : 1;
  const farSideSign = -nearSideSign;

  // Helper to draw a true 3D isometric van wheel tucked beneath the fender arch
  const drawWheel = (axleFwd: number, sideSign: number, isNear: boolean) => {
    drawIsometricWheel3D(ctx, pt, fillPoly, {
      axleFwd,
      sideSign,
      halfW,
      radius: 2.05,
      centerZ: 2.05,
      tireThickness: 1.45,
      s,
      rimFill: isNew ? '#0f172a' : isNear ? '#475569' : '#334155',
      rimStroke: isNew ? '#64748b' : '#cbd5e1',
      hubFill: isNew ? '#94a3b8' : '#1e293b',
      isNear,
    });
  };

  // Draw far-side wheels peeking cleanly under the chassis
  drawWheel(rearAxleL, farSideSign, false);
  drawWheel(frontAxleL, farSideSign, false);

  // 3. Draw vertical hull faces with carved wheel-arch cutouts so wheels sit physically inside fenders
  const drawSideFace = (sideSign: number) => {
    const sideCoord = sideSign * halfW;
    const isLitSide = sideSign === -1;
    const bodyFill = isLitSide ? litBodyFill : shadedBodyFill;
    const stripeFill = isLitSide ? stripeLitFill : stripeShadeFill;

    // Main side silhouette with smooth rounded wheel-arch cutouts over rear & front axles
    const { bottomPts, rearArchPts, frontArchPts } = buildBottomEdgeWithWheelArches(
      pt,
      sideCoord,
      rearL,
      frontL,
      zChassis,
      rearAxleL,
      frontAxleL,
      2.32,
      1.92
    );
    const hullPts = [
      ...bottomPts,
      pt(frontL, sideCoord, zHood),
      pt(hoodL, sideCoord, zBelt),
      pt(cabSplitL, sideCoord, zRoof),
      pt(rearL, sideCoord, zRoof),
    ];
    fillPoly(hullPts, bodyFill);

    // Clip lower sill, stripes & seams cleanly to the fender-cutout hull silhouette
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(hullPts[0].x, hullPts[0].y);
    for (let i = 1; i < hullPts.length; i++) {
      ctx.lineTo(hullPts[i].x, hullPts[i].y);
    }
    ctx.closePath();
    ctx.clip();

    if (isNew) {
      // New van: clean body-colored sill with subtle slim aerodynamic skirt accent
      fillPoly(
        [
          pt(rearL, sideCoord, zChassis),
          pt(frontL, sideCoord, zChassis),
          pt(frontL, sideCoord, zChassis + 0.65),
          pt(rearL, sideCoord, zChassis + 0.65),
        ],
        isLitSide ? '#cbd5e1' : '#94a3b8'
      );
    } else {
      // Used van: prominent dark-gray plastic lower sill cladding & rub strip
      fillPoly(
        [
          pt(rearL, sideCoord, zChassis),
          pt(frontL, sideCoord, zChassis),
          pt(frontL, sideCoord, zChassis + 1.35),
          pt(rearL, sideCoord, zChassis + 1.35),
        ],
        isLitSide ? '#475569' : '#334155'
      );
    }

    // 1 / 2 / 3 horizontal livery stripes running along full body length (rearL -> frontL)
    for (const [zBot, zTop] of stripeBands) {
      fillPoly(
        [
          pt(rearL + 0.16, sideCoord, zBot),
          pt(frontL - 0.18, sideCoord, zBot),
          pt(frontL - 0.18, sideCoord, zTop),
          pt(rearL + 0.16, sideCoord, zTop),
        ],
        stripeFill
      );
    }

    // Side cab window (adapts height cleanly to Lite/Standard/Pro roof)
    const winTop = Math.min(zRoof - 0.85, zBelt + 3.45);
    fillPoly(
      [
        pt(cabSplitL + 0.35, sideCoord, zBelt + 0.2),
        pt(hoodL - 0.3, sideCoord, zBelt + 0.2),
        pt(cabSplitL + 0.55, sideCoord, winTop),
        pt(cabSplitL + 0.35, sideCoord, winTop),
      ],
      glassFill,
      '#1e293b',
      0.85 * s
    );

    // Subtle vertical cargo/cab panel seam
    const seamBot = pt(cabSplitL - 0.1, sideCoord, zChassis + 1.2);
    const seamTop = pt(cabSplitL - 0.1, sideCoord, zRoof - 0.3);
    ctx.strokeStyle = isNew ? 'rgba(30, 41, 59, 0.34)' : 'rgba(30, 41, 59, 0.52)';
    ctx.lineWidth = 0.85 * s;
    ctx.beginPath();
    ctx.moveTo(seamBot.x, seamBot.y);
    ctx.lineTo(seamTop.x, seamTop.y);
    ctx.stroke();

    // Extra subtle body molding crease on used vans
    if (!isNew) {
      const creaseA = pt(rearL + 0.4, sideCoord, zBelt + 0.15);
      const creaseB = pt(cabSplitL - 0.25, sideCoord, zBelt + 0.15);
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.32)';
      ctx.lineWidth = 0.7 * s;
      ctx.beginPath();
      ctx.moveTo(creaseA.x, creaseA.y);
      ctx.lineTo(creaseB.x, creaseB.y);
      ctx.stroke();
    }

    ctx.restore();

    // Re-stroke crisp outer hull outline & wheel-arch fender edges
    ctx.beginPath();
    ctx.moveTo(hullPts[0].x, hullPts[0].y);
    for (let i = 1; i < hullPts.length; i++) {
      ctx.lineTo(hullPts[i].x, hullPts[i].y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.2 * s;
    ctx.stroke();

    strokePolyline(ctx, rearArchPts, '#1e293b', 1.35 * s);
    strokePolyline(ctx, frontArchPts, '#1e293b', 1.35 * s);
  };

  const drawFrontFace = () => {
    // Lower front bumper + grille nose
    const nosePts = [
      pt(frontL, -halfW, zChassis),
      pt(frontL, halfW, zChassis),
      pt(frontL, halfW, zHood),
      pt(frontL, -halfW, zHood),
    ];
    fillPoly(nosePts, noseFill, '#1e293b', 1.2 * s);

    if (isNew) {
      // New van: body-colored front bumper with wide sleek black lower air intake
      fillPoly(
        [
          pt(frontL, -halfW, zChassis),
          pt(frontL, halfW, zChassis),
          pt(frontL, halfW, zChassis + 1.35),
          pt(frontL, -halfW, zChassis + 1.35),
        ],
        '#f8fafc',
        '#94a3b8',
        0.75 * s
      );

      // Wide black lower air intake inset
      fillPoly(
        [
          pt(frontL, -halfW * 0.72, zChassis + 0.22),
          pt(frontL, halfW * 0.72, zChassis + 0.22),
          pt(frontL, halfW * 0.66, zChassis + 1.15),
          pt(frontL, -halfW * 0.66, zChassis + 1.15),
        ],
        '#0f172a'
      );

      // Modern upper dark grille with sharp silver accent trim
      fillPoly(
        [
          pt(frontL, -halfW * 0.54, zChassis + 1.65),
          pt(frontL, halfW * 0.54, zChassis + 1.65),
          pt(frontL, halfW * 0.58, zHood - 0.95),
          pt(frontL, -halfW * 0.58, zHood - 0.95),
        ],
        '#0f172a'
      );
      const trimA = pt(frontL, -halfW * 0.48, zChassis + 2.38);
      const trimB = pt(frontL, halfW * 0.48, zChassis + 2.38);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 0.75 * s;
      ctx.beginPath();
      ctx.moveTo(trimA.x, trimA.y);
      ctx.lineTo(trimB.x, trimB.y);
      ctx.stroke();

      // Sleek brand accent bar across upper nose
      fillPoly(
        [
          pt(frontL, -halfW + 0.2, zHood - 0.78),
          pt(frontL, halfW - 0.2, zHood - 0.78),
          pt(frontL, halfW - 0.2, zHood - 0.18),
          pt(frontL, -halfW + 0.2, zHood - 0.18),
        ],
        noseAccentFill
      );

      // Sharp modern LED headlights (#e0f2fe + cyan LED signature #38bdf8)
      const drawLedHeadlight = (sideSign: number) => {
        fillPoly(
          [
            pt(frontL, sideSign * (halfW - 0.18), zChassis + 1.85),
            pt(frontL, sideSign * (halfW - 1.55), zChassis + 1.7),
            pt(frontL, sideSign * (halfW - 1.55), zChassis + 2.65),
            pt(frontL, sideSign * (halfW - 0.18), zChassis + 2.95),
          ],
          '#e0f2fe',
          '#0f172a',
          0.65 * s
        );
        const ledA = pt(frontL, sideSign * (halfW - 0.28), zChassis + 2.02);
        const ledB = pt(frontL, sideSign * (halfW - 1.42), zChassis + 1.9);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 0.95 * s;
        ctx.beginPath();
        ctx.moveTo(ledA.x, ledA.y);
        ctx.lineTo(ledB.x, ledB.y);
        ctx.stroke();
      };
      drawLedHeadlight(-1);
      drawLedHeadlight(1);
    } else {
      // Used van: prominent dark-gray plastic bumper bar
      fillPoly(
        [
          pt(frontL, -halfW, zChassis),
          pt(frontL, halfW, zChassis),
          pt(frontL, halfW, zChassis + 1.4),
          pt(frontL, -halfW, zChassis + 1.4),
        ],
        '#334155',
        '#1e293b',
        0.95 * s
      );

      // Classic dark radiator grille with horizontal slats
      fillPoly(
        [
          pt(frontL, -halfW * 0.58, zChassis + 1.6),
          pt(frontL, halfW * 0.58, zChassis + 1.6),
          pt(frontL, halfW * 0.58, zHood - 0.9),
          pt(frontL, -halfW * 0.58, zHood - 0.9),
        ],
        '#1e293b'
      );
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 0.65 * s;
      for (const slatZ of [zChassis + 2.0, zChassis + 2.5, zChassis + 3.0]) {
        const slA = pt(frontL, -halfW * 0.52, slatZ);
        const slB = pt(frontL, halfW * 0.52, slatZ);
        ctx.beginPath();
        ctx.moveTo(slA.x, slA.y);
        ctx.lineTo(slB.x, slB.y);
        ctx.stroke();
      }

      // Brand accent bar across upper nose
      fillPoly(
        [
          pt(frontL, -halfW + 0.2, zHood - 0.85),
          pt(frontL, halfW - 0.2, zHood - 0.85),
          pt(frontL, halfW - 0.2, zHood - 0.15),
          pt(frontL, -halfW + 0.2, zHood - 0.15),
        ],
        noseAccentFill
      );

      // Classic rectangular warm halogen headlights
      const drawHalogenHeadlight = (sideSign: number) => {
        fillPoly(
          [
            pt(frontL, sideSign * (halfW - 0.25), zChassis + 1.72),
            pt(frontL, sideSign * (halfW - 1.32), zChassis + 1.72),
            pt(frontL, sideSign * (halfW - 1.32), zChassis + 2.95),
            pt(frontL, sideSign * (halfW - 0.25), zChassis + 2.95),
          ],
          '#fef08a',
          '#1e293b',
          0.65 * s
        );
      };
      drawHalogenHeadlight(-1);
      drawHalogenHeadlight(1);
    }

    // Sloped hood deck
    fillPoly(
      [
        pt(frontL, -halfW, zHood),
        pt(frontL, halfW, zHood),
        pt(hoodL, halfW, zBelt),
        pt(hoodL, -halfW, zBelt),
      ],
      hoodFill,
      '#1e293b',
      1.15 * s
    );

    // Sloped cab windshield frame
    fillPoly(
      [
        pt(hoodL, -halfW, zBelt),
        pt(hoodL, halfW, zBelt),
        pt(cabSplitL, halfW, zRoof),
        pt(cabSplitL, -halfW, zRoof),
      ],
      windshieldFrameFill,
      '#1e293b',
      1.15 * s
    );

    // Tinted windshield glass inset
    fillPoly(
      [
        pt(hoodL - 0.25, -halfW + 0.55, zBelt + 0.4),
        pt(hoodL - 0.25, halfW - 0.55, zBelt + 0.4),
        pt(cabSplitL + 0.35, halfW - 0.55, zRoof - 0.65),
        pt(cabSplitL + 0.35, -halfW + 0.55, zRoof - 0.65),
      ],
      glassFill,
      '#0f172a',
      0.85 * s
    );

    // Crisp diagonal glass glare reflection
    const glA = pt(hoodL - 0.6, -halfW * 0.4, zBelt + 0.9);
    const glB = pt(cabSplitL + 0.65, -halfW * 0.05, zRoof - 1.0);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.76)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(glA.x, glA.y);
    ctx.lineTo(glB.x, glB.y);
    ctx.stroke();
  };

  const drawRearFace = () => {
    const rearPts = [
      pt(rearL, -halfW, zChassis),
      pt(rearL, halfW, zChassis),
      pt(rearL, halfW, zRoof),
      pt(rearL, -halfW, zRoof),
    ];
    fillPoly(rearPts, rearBodyFill, '#1e293b', 1.2 * s);

    // Rear bumper (body-colored on New, dark-gray plastic on Used)
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zChassis + (isNew ? 1.15 : 1.35)),
        pt(rearL, -halfW, zChassis + (isNew ? 1.15 : 1.35)),
      ],
      isNew ? '#cbd5e1' : '#334155',
      '#1e293b',
      0.9 * s
    );

    // Matching 1 / 2 / 3 livery rear stripes
    for (const [zBot, zTop] of stripeBands) {
      fillPoly(
        [
          pt(rearL, -halfW + 0.18, zBot),
          pt(rearL, halfW - 0.18, zBot),
          pt(rearL, halfW - 0.18, zTop),
          pt(rearL, -halfW + 0.18, zTop),
        ],
        stripeShadeFill
      );
    }

    // Split rear cargo door vertical seam
    const midBot = pt(rearL, 0, zChassis + 1.3);
    const midTop = pt(rearL, 0, zRoof - 0.2);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.9 * s;
    ctx.beginPath();
    ctx.moveTo(midBot.x, midBot.y);
    ctx.lineTo(midTop.x, midTop.y);
    ctx.stroke();

    // Red rear taillights
    const drawTailLight = (sideSign: number) => {
      fillPoly(
        [
          pt(rearL, sideSign * (halfW - 0.25), zChassis + 1.6),
          pt(rearL, sideSign * (halfW - 1.2), zChassis + 1.6),
          pt(rearL, sideSign * (halfW - 1.2), zChassis + 3.4),
          pt(rearL, sideSign * (halfW - 0.25), zChassis + 3.4),
        ],
        '#ef4444',
        '#1e293b',
        0.65 * s
      );
    };
    drawTailLight(-1);
    drawTailLight(1);
  };

  // Painter's Algorithm 360°: far end -> near-side 3D wheels recessed inside arches -> near side & near end -> roof
  if (frontFacingViewer) {
    drawRearFace();
  } else {
    drawFrontFace();
  }

  // Draw near-side 3D wheels BEFORE side hull so fenders naturally cover the upper half of each tire
  drawWheel(rearAxleL, nearSideSign, true);
  drawWheel(frontAxleL, nearSideSign, true);

  // Draw the two visible faces back-to-front
  const nearSideY = nearSideSign === -1 ? leftSideCenter.y : rightSideCenter.y;
  const endY = frontFacingViewer ? frontCenter.y : rearCenter.y;

  if (nearSideY <= endY) {
    drawSideFace(nearSideSign);
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
  } else {
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
    drawSideFace(nearSideSign);
  }

  // 4. Cargo roof (Used: warm cream with visible longitudinal stiffening ribs vs New: smooth bright white)
  fillPoly(
    [
      pt(rearL, -halfW, zRoof),
      pt(cabSplitL, -halfW, zRoof),
      pt(cabSplitL, halfW, zRoof),
      pt(rearL, halfW, zRoof),
    ],
    roofFill,
    '#1e293b',
    1.2 * s
  );

  if (!isNew) {
    // Visible longitudinal roof ribs/creases characteristic of older/used cargo vans
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.48)';
    ctx.lineWidth = 0.78 * s;
    for (const ribSide of [-halfW * 0.62, -halfW * 0.21, halfW * 0.21, halfW * 0.62]) {
      const rA = pt(rearL + 0.65, ribSide, zRoof);
      const rB = pt(cabSplitL - 2.55, ribSide, zRoof);
      ctx.beginPath();
      ctx.moveTo(rA.x, rA.y);
      ctx.lineTo(rB.x, rB.y);
      ctx.stroke();
    }
  }

  // Roof accent bar / cold-chain chiller unit near cab edge
  if (isSupplyVan) {
    // Low-profile cold-chain refrigeration pod on roof for supermarket supply vans
    const podB = cabSplitL - 3.0;
    const podF = cabSplitL - 0.4;
    const podW = halfW - 1.25;
    const podTop = zRoof + 1.35;
    fillPoly(
      [
        pt(podB, -podW, zRoof),
        pt(podF, -podW, zRoof),
        pt(podF, -podW, podTop),
        pt(podB, -podW, podTop),
      ],
      '#cbd5e1',
      '#1e293b',
      0.8 * s
    );
    fillPoly(
      [
        pt(podB, -podW, podTop),
        pt(podF, -podW, podTop),
        pt(podF, podW, podTop),
        pt(podB, podW, podTop),
      ],
      '#f8fafc',
      '#1e293b',
      0.85 * s
    );
    fillPoly(
      [
        pt(podB + 0.45, -podW + 0.45, podTop),
        pt(podF - 0.45, -podW + 0.45, podTop),
        pt(podF - 0.45, podW - 0.45, podTop),
        pt(podB + 0.45, podW - 0.45, podTop),
      ],
      roofAccentFill
    );
  } else {
    // Subtle orange company roof accent bar near cab edge
    fillPoly(
      [
        pt(cabSplitL - 2.25, -halfW + 0.75, zRoof),
        pt(cabSplitL - 0.55, -halfW + 0.75, zRoof),
        pt(cabSplitL - 0.55, halfW - 0.75, zRoof),
        pt(cabSplitL - 2.25, halfW - 0.75, zRoof),
      ],
      roofAccentFill
    );
  }

  // 5. Crisp floating courier & onboard cargo badge (`#2 • 14/20`) when active on route (player vans only)
  if (!isSupplyVan && typeof cargoCount === 'number') {
    const anchor = pt(-1.6, 0, zRoof + 4.8);
    drawCourierFloatingBadge(ctx, anchor, cargoCount, cargoCapacity, invScale, courierSlotIndex);
  }

  ctx.restore();
}

/**
 * Renders a crisp, cartoon-illustrated 3D orthographic isometric city bus (Lines 101 & 102)
 * with sharp `#1e293b` contours, SW/SE directional shading, municipal livery, panoramic
 * windshield with destination sign, continuous passenger windows (warm-lit at night),
 * dual right-side passenger doors, roof AC unit, side mirrors, rotating wheels, and
 * pulsing left turn signal for merging out of bus stop bays.
 */
export function drawIsometricCityBus(
  ctx: CanvasRenderingContext2D,
  opts: CityBusRenderOptions
) {
  const {
    x,
    y,
    angle,
    wheelPhase: _wheelPhase,
    lineNumber,
    interiorLightsOn = false,
    leftBlinkerOn = false,
    isStopped = false,
    scale = DEFAULT_CITY_BUS_SCALE,
  } = opts;
  void _wheelPhase;

  const { fwdX, fwdY, sideX, sideY } = buildExactIsoGroundBasis(angle);
  const s = scale;

  const pt = (fwd: number, side: number, up: number): Vec2 => ({
    x: x + (fwd * fwdX + side * sideX) * s,
    y: y + (fwd * fwdY + side * sideY) * s - up * s,
  });

  const fillPoly = (
    pts: readonly Vec2[],
    fill: string,
    stroke?: string,
    lineWidth = 1.2 * s
  ) => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  // Bus body dimensions in exact isometric units (length = 27.5, width = 10.2, height = 14.2)
  const rearL = -13.75;
  const frontL = 13.75;
  const frontTopL = 12.95; // Slight modern aerodynamic rake on panoramic windshield
  const halfW = 5.1;
  const zChassis = 2.0;
  const zSkirt = 3.2;
  const zBelt = 6.7;
  const zWinTop = 12.15;
  const zRoof = 14.2;

  // Municipal livery palettes (Line 101: modern blue/white + orange accent; Line 102: emerald/cream + gold accent)
  const isLine101 = lineNumber === '101';
  const palette = isLine101
    ? {
        lowerLit: '#2563eb',
        lowerShade: '#1d4ed8',
        lowerRear: '#1e40af',
        upperLit: '#f8fafc',
        upperShade: '#e2e8f0',
        upperRear: '#cbd5e1',
        roofFill: '#f8fafc',
        roofBorder: '#cbd5e1',
        accentLit: '#f97316',
        accentShade: '#ea580c',
        displayBg: '#0f172a',
        displayGlow: '#f59e0b',
      }
    : {
        lowerLit: '#059669',
        lowerShade: '#047857',
        lowerRear: '#065f46',
        upperLit: '#fefce8',
        upperShade: '#f3ebd0',
        upperRear: '#e5dbb8',
        roofFill: '#fefce8',
        roofBorder: '#e2d9b8',
        accentLit: '#eab308',
        accentShade: '#ca8a04',
        displayBg: '#0f172a',
        displayGlow: '#fbbf24',
      };

  const windowFillLit = interiorLightsOn ? '#fde68a' : '#26466d';
  const windowFillShade = interiorLightsOn ? '#fbbf24' : '#1b3554';
  const windshieldGlass = interiorLightsOn ? '#3b5b7a' : '#224063';
  const doorGlass = interiorLightsOn ? '#fcd34d' : '#1e3a5f';

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. Crisp grounded contact shadow directly beneath the bus chassis
  fillPoly(
    [
      pt(rearL - 0.8, -halfW - 0.7, 0),
      pt(frontL + 0.8, -halfW - 0.7, 0),
      pt(frontL + 0.8, halfW + 0.7, 0),
      pt(rearL - 0.8, halfW + 0.7, 0),
    ],
    'rgba(15, 23, 42, 0.28)'
  );

  // Determine viewer-facing faces cleanly from isometric screen-Y projection
  const frontCenter = pt(frontL, 0, zBelt);
  const rearCenter = pt(rearL, 0, zBelt);
  const leftSideCenter = pt(0, -halfW, zBelt);
  const rightSideCenter = pt(0, halfW, zBelt);

  const frontFacingViewer = frontCenter.y >= rearCenter.y;
  const nearSideSign: -1 | 1 = rightSideCenter.y >= leftSideCenter.y ? 1 : -1;
  const farSideSign: -1 | 1 = nearSideSign === 1 ? -1 : 1;

  // Directional SW/SE shading helper (faces angled toward upper-left/SW get sunlit tone)
  const isSideSunlit = (sideSign: -1 | 1): boolean => {
    const nx = sideSign * sideX;
    const ny = sideSign * sideY;
    return nx * -0.65 + ny * 0.76 >= 0;
  };
  const isFrontSunlit = fwdX * -0.65 + fwdY * 0.76 >= 0;

  // Heavy city bus 3D isometric wheel helper (2 axles: rear at -7.9, front at +7.9)
  const busRearAxleL = -7.9;
  const busFrontAxleL = 7.9;
  const drawWheel = (axleL: number, sideSign: -1 | 1, isNear: boolean) => {
    drawIsometricWheel3D(ctx, pt, fillPoly, {
      axleFwd: axleL,
      sideSign,
      halfW,
      radius: 2.35,
      centerZ: 2.35,
      tireThickness: 1.75,
      s,
      rimFill: isNear ? '#cbd5e1' : '#94a3b8',
      rimStroke: '#334155',
      hubFill: '#334155',
      isNear,
    });
  };

  // Far-side wheels first so chassis properly occludes them
  drawWheel(busRearAxleL, farSideSign, false);
  drawWheel(busFrontAxleL, farSideSign, false);

  const drawSideFace = (sideSign: -1 | 1) => {
    const sideCoord = sideSign * halfW;
    const isRightSide = sideSign === 1; // +side = curb/passenger door side
    const isLeftSide = sideSign === -1; // -side = driver & left turn-signal side
    const lit = isSideSunlit(sideSign);

    const upperFill = lit ? palette.upperLit : palette.upperShade;
    const lowerFill = lit ? palette.lowerLit : palette.lowerShade;
    const accentFill = lit ? palette.accentLit : palette.accentShade;
    const glassFill = lit ? windowFillLit : windowFillShade;

    // 1. Main upper white/cream hull silhouette with carved wheel-arch cutouts over rear & front axles
    const { bottomPts, rearArchPts, frontArchPts } = buildBottomEdgeWithWheelArches(
      pt,
      sideCoord,
      rearL,
      frontL,
      zChassis,
      busRearAxleL,
      busFrontAxleL,
      2.75,
      2.3
    );
    const hullPts = [
      ...bottomPts,
      pt(frontL, sideCoord, zBelt + 0.5),
      pt(frontTopL, sideCoord, zRoof),
      pt(rearL, sideCoord, zRoof),
    ];
    fillPoly(hullPts, upperFill);

    // Clip lower livery, skirt, doors & windows cleanly to the fender-cutout hull silhouette
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(hullPts[0].x, hullPts[0].y);
    for (let i = 1; i < hullPts.length; i++) {
      ctx.lineTo(hullPts[i].x, hullPts[i].y);
    }
    ctx.closePath();
    ctx.clip();

    // 2. Municipal colored lower livery panel (chassis -> beltline)
    fillPoly(
      [
        pt(rearL, sideCoord, zChassis),
        pt(frontL, sideCoord, zChassis),
        pt(frontL, sideCoord, zBelt),
        pt(rearL, sideCoord, zBelt),
      ],
      lowerFill
    );

    // 3. Dark graphite lower rub skirt along chassis edge
    fillPoly(
      [
        pt(rearL, sideCoord, zChassis),
        pt(frontL, sideCoord, zChassis),
        pt(frontL, sideCoord, zSkirt),
        pt(rearL, sideCoord, zSkirt),
      ],
      lit ? '#334155' : '#1e293b'
    );

    // 4. Contrasting accent stripe along beltline
    fillPoly(
      [
        pt(rearL + 0.2, sideCoord, zBelt - 0.65),
        pt(frontL - 0.2, sideCoord, zBelt - 0.65),
        pt(frontL - 0.2, sideCoord, zBelt + 0.45),
        pt(rearL + 0.2, sideCoord, zBelt + 0.45),
      ],
      accentFill
    );

    // 5. Continuous passenger window band
    const winStartL = rearL + 0.9;
    const winEndL = frontTopL - 0.45;
    fillPoly(
      [
        pt(winStartL, sideCoord, zBelt + 0.7),
        pt(frontL - 0.45, sideCoord, zBelt + 0.7),
        pt(winEndL, sideCoord, zWinTop),
        pt(winStartL, sideCoord, zWinTop),
      ],
      glassFill,
      '#0f172a',
      0.95 * s
    );

    // Subtle interior upper cabin ceiling strip when night lights are on, or diagonal sky glare in daylight
    if (interiorLightsOn) {
      fillPoly(
        [
          pt(winStartL + 0.2, sideCoord, zWinTop - 1.15),
          pt(winEndL - 0.2, sideCoord, zWinTop - 1.15),
          pt(winEndL - 0.1, sideCoord, zWinTop - 0.15),
          pt(winStartL + 0.2, sideCoord, zWinTop - 0.15),
        ],
        'rgba(255, 251, 235, 0.55)'
      );
    } else {
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.42)';
      ctx.lineWidth = 1.0 * s;
      for (const glL of [-9.5, -2.5, 4.5, 10.2]) {
        const gA = pt(glL - 1.0, sideCoord, zBelt + 1.2);
        const gB = pt(glL + 0.8, sideCoord, zWinTop - 0.55);
        ctx.beginPath();
        ctx.moveTo(gA.x, gA.y);
        ctx.lineTo(gB.x, gB.y);
        ctx.stroke();
      }
    }

    // Vertical dark window mullions dividing the panoramic side glass into bays
    const mullions = isRightSide ? [-9.0, -4.4, 3.8, 8.8] : [-8.8, -3.8, 1.2, 6.2, 10.4];
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.95 * s;
    for (let i = 0; i < mullions.length; i++) {
      const mL = mullions[i];
      const mBot = pt(mL, sideCoord, zBelt + 0.7);
      const mTop = pt(mL, sideCoord, zWinTop);
      ctx.beginPath();
      ctx.moveTo(mBot.x, mBot.y);
      ctx.lineTo(mTop.x, mTop.y);
      ctx.stroke();
    }

    // 6. Right side (+side): Two double passenger doors (front entry + mid double door)
    if (isRightSide) {
      const doorPairs: Array<[number, number]> = [
        [-2.8, 2.2], // Center double passenger doors
        [9.4, 12.6], // Front boarding doors
      ];
      for (let i = 0; i < doorPairs.length; i++) {
        const [dStart, dEnd] = doorPairs[i];
        const dMid = (dStart + dEnd) * 0.5;
        // Full-height framed door recess
        fillPoly(
          [
            pt(dStart, sideCoord, zChassis + 0.25),
            pt(dEnd, sideCoord, zChassis + 0.25),
            pt(dEnd, sideCoord, zWinTop + 0.15),
            pt(dStart, sideCoord, zWinTop + 0.15),
          ],
          '#1e293b',
          '#0f172a',
          0.95 * s
        );
        // Tall glazed door leaves
        const drawLeaf = (l0: number, l1: number) => {
          fillPoly(
            [
              pt(l0, sideCoord, zChassis + 0.8),
              pt(l1, sideCoord, zChassis + 0.8),
              pt(l1, sideCoord, zWinTop - 0.35),
              pt(l0, sideCoord, zWinTop - 0.35),
            ],
            doorGlass,
            '#334155',
            0.55 * s
          );
          // Lower door livery kick panel
          fillPoly(
            [
              pt(l0, sideCoord, zChassis + 0.8),
              pt(l1, sideCoord, zChassis + 0.8),
              pt(l1, sideCoord, zSkirt + 1.15),
              pt(l0, sideCoord, zSkirt + 1.15),
            ],
            lowerFill
          );
        };
        drawLeaf(dStart + 0.25, dMid - 0.12);
        drawLeaf(dMid + 0.12, dEnd - 0.25);
      }
    }

    // 7. Left side (-side): Side repeater & corner amber turn signals when leftBlinkerOn
    if (isLeftSide) {
      const blinkerFill = leftBlinkerOn ? '#fbbf24' : '#78350f';
      const blinkerStroke = leftBlinkerOn ? '#fef08a' : '#1e293b';
      for (const bL of [rearL + 1.0, 2.2, frontL - 1.35]) {
        fillPoly(
          [
            pt(bL - 0.55, sideCoord, zSkirt + 0.65),
            pt(bL + 0.55, sideCoord, zSkirt + 0.65),
            pt(bL + 0.55, sideCoord, zSkirt + 1.45),
            pt(bL - 0.55, sideCoord, zSkirt + 1.45),
          ],
          blinkerFill,
          blinkerStroke,
          0.65 * s
        );
      }
    }

    ctx.restore();

    // Re-stroke crisp outer hull contour & rounded wheel-arch fender rims
    ctx.beginPath();
    ctx.moveTo(hullPts[0].x, hullPts[0].y);
    for (let i = 1; i < hullPts.length; i++) {
      ctx.lineTo(hullPts[i].x, hullPts[i].y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.25 * s;
    ctx.stroke();

    strokePolyline(ctx, rearArchPts, '#1e293b', 1.45 * s);
    strokePolyline(ctx, frontArchPts, '#1e293b', 1.45 * s);
  };

  const drawFrontFace = () => {
    const frontLowerFill = isFrontSunlit ? palette.lowerLit : palette.lowerShade;
    const frontUpperFill = isFrontSunlit ? palette.upperLit : palette.upperShade;
    const accentFill = isFrontSunlit ? palette.accentLit : palette.accentShade;

    // 1. Lower front apron
    fillPoly(
      [
        pt(frontL, -halfW, zChassis),
        pt(frontL, halfW, zChassis),
        pt(frontL, halfW, zBelt + 0.5),
        pt(frontL, -halfW, zBelt + 0.5),
      ],
      frontLowerFill,
      '#1e293b',
      1.2 * s
    );

    // Heavy front bumper bar
    fillPoly(
      [
        pt(frontL, -halfW, zChassis),
        pt(frontL, halfW, zChassis),
        pt(frontL, halfW, zSkirt + 0.2),
        pt(frontL, -halfW, zSkirt + 0.2),
      ],
      '#334155',
      '#1e293b',
      0.95 * s
    );

    // Contrasting livery stripe under windshield
    fillPoly(
      [
        pt(frontL, -halfW + 0.2, zBelt - 0.65),
        pt(frontL, halfW - 0.2, zBelt - 0.65),
        pt(frontL, halfW - 0.2, zBelt + 0.45),
        pt(frontL, -halfW + 0.2, zBelt + 0.45),
      ],
      accentFill
    );

    // Center front license plate & small intake grille
    fillPoly(
      [
        pt(frontL, -1.65, zSkirt + 0.45),
        pt(frontL, 1.65, zSkirt + 0.45),
        pt(frontL, 1.65, zSkirt + 1.45),
        pt(frontL, -1.65, zSkirt + 1.45),
      ],
      '#f8fafc',
      '#1e293b',
      0.55 * s
    );

    // Dual front headlights
    const drawHeadlight = (sideSign: -1 | 1) => {
      const inner = sideSign * (halfW - 1.75);
      const outer = sideSign * (halfW - 0.3);
      fillPoly(
        [
          pt(frontL, outer, zSkirt + 0.55),
          pt(frontL, inner, zSkirt + 0.55),
          pt(frontL, inner, zSkirt + 1.75),
          pt(frontL, outer, zSkirt + 1.75),
        ],
        '#fef9c3',
        '#1e293b',
        0.65 * s
      );
    };
    drawHeadlight(-1);
    drawHeadlight(1);

    // Prominent front-left amber turn signal (-side)
    fillPoly(
      [
        pt(frontL, -(halfW - 0.22), zSkirt + 1.85),
        pt(frontL, -(halfW - 1.35), zSkirt + 1.85),
        pt(frontL, -(halfW - 1.35), zSkirt + 2.65),
        pt(frontL, -(halfW - 0.22), zSkirt + 2.65),
      ],
      leftBlinkerOn ? '#fbbf24' : '#92400e',
      leftBlinkerOn ? '#fef08a' : '#1e293b',
      0.7 * s
    );
    if (leftBlinkerOn) {
      const bCenter = pt(frontL + 0.1, -(halfW - 0.78), zSkirt + 2.25);
      ctx.beginPath();
      ctx.arc(bCenter.x, bCenter.y, 2.35 * s, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.58)';
      ctx.fill();
    }

    // 2. Slightly raked upper front cab frame (windshield + destination header)
    fillPoly(
      [
        pt(frontL, -halfW, zBelt + 0.5),
        pt(frontL, halfW, zBelt + 0.5),
        pt(frontTopL, halfW, zRoof),
        pt(frontTopL, -halfW, zRoof),
      ],
      frontUpperFill,
      '#1e293b',
      1.2 * s
    );

    // Large panoramic front windshield
    fillPoly(
      [
        pt(frontL - 0.12, -halfW + 0.55, zBelt + 0.9),
        pt(frontL - 0.12, halfW - 0.55, zBelt + 0.9),
        pt(frontTopL + 0.22, halfW - 0.55, zWinTop + 0.2),
        pt(frontTopL + 0.22, -halfW + 0.55, zWinTop + 0.2),
      ],
      windshieldGlass,
      '#0f172a',
      0.9 * s
    );

    // Crisp diagonal windshield sky reflection
    const glA = pt(frontL - 0.2, -halfW * 0.45, zBelt + 1.45);
    const glB = pt(frontTopL + 0.3, halfW * 0.05, zWinTop - 0.25);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.74)';
    ctx.lineWidth = 1.15 * s;
    ctx.beginPath();
    ctx.moveTo(glA.x, glA.y);
    ctx.lineTo(glB.x, glB.y);
    ctx.stroke();

    // Dual windshield wipers
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.75 * s;
    for (const wSide of [-halfW * 0.38, halfW * 0.28]) {
      const wA = pt(frontL - 0.1, wSide, zBelt + 0.95);
      const wB = pt(frontL - 0.28, wSide - 1.25, zBelt + 2.35);
      ctx.beginPath();
      ctx.moveTo(wA.x, wA.y);
      ctx.lineTo(wB.x, wB.y);
      ctx.stroke();
    }

    // Top amber LED destination header display (`101` / `102`)
    fillPoly(
      [
        pt(frontTopL + 0.16, -halfW + 0.75, zWinTop + 0.35),
        pt(frontTopL + 0.16, halfW - 0.75, zWinTop + 0.35),
        pt(frontTopL + 0.02, halfW - 0.75, zRoof - 0.32),
        pt(frontTopL + 0.02, -halfW + 0.75, zRoof - 0.32),
      ],
      palette.displayBg,
      '#0f172a',
      0.7 * s
    );
    // Amber LED matrix bar + crisp line number centered in the display bezel
    const dispCenter = pt(frontTopL + 0.09, 0, (zWinTop + 0.35 + zRoof - 0.32) * 0.5);
    const dispLeft = pt(frontTopL + 0.09, -halfW + 1.15, (zWinTop + 0.35 + zRoof - 0.32) * 0.5);
    const dispRight = pt(frontTopL + 0.09, halfW - 1.15, (zWinTop + 0.35 + zRoof - 0.32) * 0.5);
    const dispAngle = Math.atan2(dispRight.y - dispLeft.y, dispRight.x - dispLeft.x);
    ctx.save();
    ctx.translate(dispCenter.x, dispCenter.y);
    ctx.rotate(dispAngle);
    ctx.fillStyle = palette.displayGlow;
    ctx.font = `900 ${Math.max(3.4, 3.8 * s).toFixed(1)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lineNumber, 0, 0.2 * s);
    ctx.restore();
  };

  const drawRearFace = () => {
    // 1. Upper rear panel
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zRoof),
        pt(rearL, -halfW, zRoof),
      ],
      palette.upperRear,
      '#1e293b',
      1.2 * s
    );

    // 2. Lower municipal livery rear panel
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zBelt),
        pt(rearL, -halfW, zBelt),
      ],
      palette.lowerRear
    );

    // Rear bumper
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zSkirt + 0.15),
        pt(rearL, -halfW, zSkirt + 0.15),
      ],
      '#334155',
      '#1e293b',
      0.95 * s
    );

    // Rear accent stripe
    fillPoly(
      [
        pt(rearL, -halfW + 0.2, zBelt - 0.65),
        pt(rearL, halfW - 0.2, zBelt - 0.65),
        pt(rearL, halfW - 0.2, zBelt + 0.45),
        pt(rearL, -halfW + 0.2, zBelt + 0.45),
      ],
      palette.accentShade
    );

    // Rear passenger window
    fillPoly(
      [
        pt(rearL, -halfW + 0.85, zBelt + 1.0),
        pt(rearL, halfW - 0.85, zBelt + 1.0),
        pt(rearL, halfW - 0.85, zWinTop - 0.2),
        pt(rearL, -halfW + 0.85, zWinTop - 0.2),
      ],
      windowFillShade,
      '#0f172a',
      0.85 * s
    );

    // Rear engine ventilation louvers
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.lineWidth = 0.65 * s;
    for (const lz of [zSkirt + 0.7, zSkirt + 1.35, zSkirt + 2.0]) {
      const a = pt(rearL, -halfW * 0.42, lz);
      const b = pt(rearL, halfW * 0.42, lz);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Rear red taillights (brighter when stopped/braking)
    const tailFill = isStopped ? '#ff4d4f' : '#ef4444';
    const drawTailLight = (sideSign: -1 | 1) => {
      fillPoly(
        [
          pt(rearL, sideSign * (halfW - 0.25), zSkirt + 0.6),
          pt(rearL, sideSign * (halfW - 1.35), zSkirt + 0.6),
          pt(rearL, sideSign * (halfW - 1.35), zSkirt + 2.1),
          pt(rearL, sideSign * (halfW - 0.25), zSkirt + 2.1),
        ],
        tailFill,
        '#1e293b',
        0.65 * s
      );
    };
    drawTailLight(-1);
    drawTailLight(1);

    // Rear-left amber turn signal (-side) above left taillight
    fillPoly(
      [
        pt(rearL, -(halfW - 0.25), zSkirt + 2.2),
        pt(rearL, -(halfW - 1.35), zSkirt + 2.2),
        pt(rearL, -(halfW - 1.35), zSkirt + 3.05),
        pt(rearL, -(halfW - 0.25), zSkirt + 3.05),
      ],
      leftBlinkerOn ? '#fbbf24' : '#92400e',
      leftBlinkerOn ? '#fef08a' : '#1e293b',
      0.7 * s
    );
    if (leftBlinkerOn) {
      const bCenter = pt(rearL - 0.1, -(halfW - 0.8), zSkirt + 2.65);
      ctx.beginPath();
      ctx.arc(bCenter.x, bCenter.y, 2.25 * s, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.56)';
      ctx.fill();
    }

    // Small rear LED line number sign at top center
    fillPoly(
      [
        pt(rearL, -1.8, zWinTop + 0.2),
        pt(rearL, 1.8, zWinTop + 0.2),
        pt(rearL, 1.8, zRoof - 0.35),
        pt(rearL, -1.8, zRoof - 0.35),
      ],
      palette.displayBg,
      '#0f172a',
      0.6 * s
    );
  };

  // Helper for exterior side mirrors mounted on forward stalks
  const drawSideMirror = (sideSign: -1 | 1) => {
    const base = pt(frontL - 0.4, sideSign * halfW, zWinTop - 1.3);
    const armTip = pt(frontL + 1.0, sideSign * (halfW + 1.25), zWinTop - 1.1);
    const mirrorBot = pt(frontL + 1.0, sideSign * (halfW + 1.25), zWinTop - 2.65);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.05 * s;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(armTip.x, armTip.y);
    ctx.stroke();

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.75 * s;
    ctx.beginPath();
    ctx.moveTo(armTip.x, armTip.y);
    ctx.lineTo(mirrorBot.x, mirrorBot.y);
    ctx.stroke();
  };

  // Painter's Algorithm 360°: far end -> far mirror -> near-side 3D wheels recessed inside arches -> near side & near end -> roof -> near mirror
  if (frontFacingViewer) {
    drawRearFace();
  } else {
    drawFrontFace();
  }
  drawSideMirror(farSideSign);

  // Near-side 3D wheels drawn BEFORE near side wall so fender cutouts cleanly cover the upper half of each tire
  drawWheel(busRearAxleL, nearSideSign, true);
  drawWheel(busFrontAxleL, nearSideSign, true);

  // Draw the two visible vertical faces in back-to-front order
  const nearSideY = nearSideSign === -1 ? leftSideCenter.y : rightSideCenter.y;
  const endY = frontFacingViewer ? frontCenter.y : rearCenter.y;

  if (nearSideY <= endY) {
    drawSideFace(nearSideSign);
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
  } else {
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
    drawSideFace(nearSideSign);
  }

  // 3. Bus roof slab + roof-mounted AC pod & twin ventilation hatches
  fillPoly(
    [
      pt(rearL, -halfW, zRoof),
      pt(frontTopL, -halfW, zRoof),
      pt(frontTopL, halfW, zRoof),
      pt(rearL, halfW, zRoof),
    ],
    palette.roofFill,
    '#1e293b',
    1.25 * s
  );

  // Colored roof trim band near front edge
  fillPoly(
    [
      pt(frontTopL - 2.3, -halfW + 0.65, zRoof),
      pt(frontTopL - 0.65, -halfW + 0.65, zRoof),
      pt(frontTopL - 0.65, halfW - 0.65, zRoof),
      pt(frontTopL - 2.3, halfW - 0.65, zRoof),
    ],
    palette.lowerLit
  );

  // Roof HVAC / air-conditioning unit (3D extruded pod centered on roof)
  const acStart = -3.8;
  const acEnd = 5.4;
  const acHalfW = 3.15;
  const acZTop = zRoof + 1.55;

  // AC side faces (near side + visible end)
  const acSideCoord = nearSideSign * acHalfW;
  fillPoly(
    [
      pt(acStart, acSideCoord, zRoof),
      pt(acEnd, acSideCoord, zRoof),
      pt(acEnd, acSideCoord, acZTop),
      pt(acStart, acSideCoord, acZTop),
    ],
    '#cbd5e1',
    '#334155',
    0.85 * s
  );
  const acEndL = frontFacingViewer ? acEnd : acStart;
  fillPoly(
    [
      pt(acEndL, -acHalfW, zRoof),
      pt(acEndL, acHalfW, zRoof),
      pt(acEndL, acHalfW, acZTop),
      pt(acEndL, -acHalfW, acZTop),
    ],
    '#94a3b8',
    '#334155',
    0.85 * s
  );
  // AC top lid with subtle fan grilles
  fillPoly(
    [
      pt(acStart, -acHalfW, acZTop),
      pt(acEnd, -acHalfW, acZTop),
      pt(acEnd, acHalfW, acZTop),
      pt(acStart, acHalfW, acZTop),
    ],
    '#e2e8f0',
    '#1e293b',
    0.95 * s
  );
  for (const fanL of [-1.2, 2.8]) {
    fillPoly(
      [
        pt(fanL - 1.2, -1.75, acZTop),
        pt(fanL + 1.2, -1.75, acZTop),
        pt(fanL + 1.2, 1.75, acZTop),
        pt(fanL - 1.2, 1.75, acZTop),
      ],
      '#94a3b8',
      '#475569',
      0.6 * s
    );
  }

  // Rear roof emergency / ventilation hatch
  fillPoly(
    [
      pt(rearL + 2.0, -2.1, zRoof),
      pt(rearL + 5.2, -2.1, zRoof),
      pt(rearL + 5.2, 2.1, zRoof),
      pt(rearL + 2.0, 2.1, zRoof),
    ],
    palette.roofBorder,
    '#475569',
    0.75 * s
  );

  // 4. Near-side exterior mirror on top
  drawSideMirror(nearSideSign);

  ctx.restore();
}

function shadePaintHex(hex: string, factor: number): string {
  const cleaned = hex.startsWith('#') ? hex.slice(1) : hex;
  if (cleaned.length !== 6) return hex;
  const num = parseInt(cleaned, 16);
  if (Number.isNaN(num)) return hex;
  const r0 = (num >> 16) & 0xff;
  const g0 = (num >> 8) & 0xff;
  const b0 = num & 0xff;
  const adjust = (c: number) =>
    factor >= 0
      ? Math.min(255, Math.round(c + (255 - c) * factor))
      : Math.max(0, Math.round(c * (1 + factor)));
  const r = adjust(r0).toString(16).padStart(2, '0');
  const g = adjust(g0).toString(16).padStart(2, '0');
  const b = adjust(b0).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/**
 * Renders a crisp cartoon-illustrated 3D orthographic isometric civilian NPC passenger car
 * (`hatchback`, `sedan`, `kombi`, or `suv`) with sharp `#1e293b` contours, SW/SE directional
 * shading, reflective front/rear/side glass, roof pillars, mirrors, rotating wheels, headlights,
 * and red taillights.
 */
export function drawIsometricNpcCar(
  ctx: CanvasRenderingContext2D,
  opts: NpcCarRenderOptions
) {
  const {
    x,
    y,
    angle,
    wheelPhase: _wheelPhase,
    bodyType,
    colorHex,
    isBraking = false,
    scale = DEFAULT_NPC_CAR_SCALE,
  } = opts;
  void _wheelPhase;

  const { fwdX, fwdY, sideX, sideY } = buildExactIsoGroundBasis(angle);
  const s = scale;

  const pt = (fwd: number, side: number, up: number): Vec2 => ({
    x: x + (fwd * fwdX + side * sideX) * s,
    y: y + (fwd * fwdY + side * sideY) * s - up * s,
  });

  const fillPoly = (
    pts: readonly Vec2[],
    fill: string,
    stroke?: string,
    lineWidth = 1.05 * s
  ) => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  // Distinct silhouette geometry per civilian car class (compact: ~16.5 length x 8.0 width)
  const isSuv = bodyType === 'suv';
  const isKombi = bodyType === 'kombi';
  const isSedan = bodyType === 'sedan';

  const rearL = bodyType === 'hatchback' ? -7.85 : -8.25;
  const frontL = bodyType === 'hatchback' ? 7.85 : 8.25;
  const halfW = isSuv ? 4.15 : 4.0;
  const cabinHalfW = halfW - (isSuv ? 0.35 : 0.45);

  const zChassis = isSuv ? 1.95 : 1.4;
  const zHood = isSuv ? 4.35 : isKombi ? 3.6 : 3.5;
  const zBelt = isSuv ? 4.75 : isKombi ? 4.05 : 3.9;
  const zRoof = isSuv ? 7.55 : isKombi ? 7.2 : 6.4;

  const hoodL = isSuv ? 4.4 : isSedan ? 4.1 : 4.35;
  const windTopL = isSuv ? 2.25 : 1.85;
  const roofRearL = isSedan ? -3.35 : bodyType === 'hatchback' ? -5.35 : isSuv ? -6.55 : -6.75;
  const trunkL = isSedan ? -5.55 : bodyType === 'hatchback' ? -7.55 : -7.95;

  // Derived SW/SE directional paint shades from base paint hex
  const paintRoof = shadePaintHex(colorHex, 0.14);
  const paintLit = colorHex;
  const paintHood = shadePaintHex(colorHex, 0.06);
  const paintShade = shadePaintHex(colorHex, -0.18);
  const paintRear = shadePaintHex(colorHex, -0.24);
  const glassLit = '#2b4c73';
  const glassShade = '#1d3654';
  const bumperFill = isSuv ? '#1e293b' : '#334155';

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. Soft grounded contact shadow underneath chassis
  fillPoly(
    [
      pt(rearL - 0.65, -halfW - 0.55, 0),
      pt(frontL + 0.65, -halfW - 0.55, 0),
      pt(frontL + 0.65, halfW + 0.55, 0),
      pt(rearL - 0.65, halfW + 0.55, 0),
    ],
    'rgba(15, 23, 42, 0.26)'
  );

  // Determine viewer-facing faces
  const frontCenter = pt(frontL, 0, zBelt);
  const rearCenter = pt(rearL, 0, zBelt);
  const leftSideCenter = pt(0, -halfW, zBelt);
  const rightSideCenter = pt(0, halfW, zBelt);

  const frontFacingViewer = frontCenter.y >= rearCenter.y;
  const nearSideSign: -1 | 1 = rightSideCenter.y >= leftSideCenter.y ? 1 : -1;
  const farSideSign: -1 | 1 = nearSideSign === 1 ? -1 : 1;

  const isSideSunlit = (sideSign: -1 | 1): boolean => {
    const nx = sideSign * sideX;
    const ny = sideSign * sideY;
    return nx * -0.65 + ny * 0.76 >= 0;
  };
  const isFrontSunlit = fwdX * -0.65 + fwdY * 0.76 >= 0;

  // True 3D isometric wheel helper (recessed inside wheel-arch cutouts, static 3D rim)
  const wheelAxleFront = frontL - 2.95;
  const wheelAxleRear = rearL + 2.95;
  const wheelRadius = isSuv ? 1.95 : 1.65;
  const wheelZ = wheelRadius;
  const tireThickness = isSuv ? 1.45 : 1.25;

  const drawWheel = (axleL: number, sideSign: -1 | 1, isNear: boolean) => {
    drawIsometricWheel3D(ctx, pt, fillPoly, {
      axleFwd: axleL,
      sideSign,
      halfW,
      radius: wheelRadius,
      centerZ: wheelZ,
      tireThickness,
      s,
      rimFill: isNear ? '#cbd5e1' : '#94a3b8',
      rimStroke: '#475569',
      hubFill: '#334155',
      isNear,
    });
  };

  // Far-side wheels first (tucked cleanly beneath the chassis)
  drawWheel(wheelAxleRear, farSideSign, false);
  drawWheel(wheelAxleFront, farSideSign, false);

  const drawSideFace = (sideSign: -1 | 1) => {
    const sideCoord = sideSign * halfW;
    const cabCoord = sideSign * cabinHalfW;
    const lit = isSideSunlit(sideSign);
    const bodyFill = lit ? paintLit : paintShade;
    const winFill = lit ? glassLit : glassShade;

    // 1. Lower car body profile with rounded wheel-arch cutouts over rear & front axles
    const { bottomPts, rearArchPts, frontArchPts } = buildBottomEdgeWithWheelArches(
      pt,
      sideCoord,
      rearL,
      frontL,
      zChassis,
      wheelAxleRear,
      wheelAxleFront,
      isSuv ? 2.25 : 1.95,
      isSuv ? 1.85 : 1.65
    );
    const lowerPts = [
      ...bottomPts,
      pt(frontL, sideCoord, zHood),
      pt(hoodL, sideCoord, zBelt),
      pt(trunkL, sideCoord, zBelt),
      pt(rearL, sideCoord, zHood + 0.15),
    ];
    fillPoly(lowerPts, bodyFill);

    // Clip lower sill cladding & door seam cleanly to the wheel-arch-cutout lower body
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lowerPts[0].x, lowerPts[0].y);
    for (let i = 1; i < lowerPts.length; i++) {
      ctx.lineTo(lowerPts[i].x, lowerPts[i].y);
    }
    ctx.closePath();
    ctx.clip();

    // Lower sill trim / SUV dark cladding
    fillPoly(
      [
        pt(rearL + 0.15, sideCoord, zChassis),
        pt(frontL - 0.15, sideCoord, zChassis),
        pt(frontL - 0.15, sideCoord, zChassis + (isSuv ? 1.05 : 0.65)),
        pt(rearL + 0.15, sideCoord, zChassis + (isSuv ? 1.05 : 0.65)),
      ],
      bumperFill
    );

    // Subtle door seam & side body crease
    const doorBot = pt(-0.3, sideCoord, zChassis + 0.8);
    const doorTop = pt(-0.3, sideCoord, zBelt - 0.1);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.36)';
    ctx.lineWidth = 0.7 * s;
    ctx.beginPath();
    ctx.moveTo(doorBot.x, doorBot.y);
    ctx.lineTo(doorTop.x, doorTop.y);
    ctx.stroke();

    ctx.restore();

    // Crisp outer lower-body contour & wheel-arch fender trim (wider dark flare on SUV)
    ctx.beginPath();
    ctx.moveTo(lowerPts[0].x, lowerPts[0].y);
    for (let i = 1; i < lowerPts.length; i++) {
      ctx.lineTo(lowerPts[i].x, lowerPts[i].y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.05 * s;
    ctx.stroke();

    const archTrimColor = isSuv ? '#0f172a' : '#1e293b';
    const archTrimWidth = (isSuv ? 1.85 : 1.25) * s;
    strokePolyline(ctx, rearArchPts, archTrimColor, archTrimWidth);
    strokePolyline(ctx, frontArchPts, archTrimColor, archTrimWidth);

    // 2. Greenhouse / cabin upper side wall
    const greenhousePts = [
      pt(trunkL, sideCoord, zBelt),
      pt(hoodL, sideCoord, zBelt),
      pt(windTopL, cabCoord, zRoof),
      pt(roofRearL, cabCoord, zRoof),
    ];
    fillPoly(greenhousePts, bodyFill, '#1e293b', 1.0 * s);

    // 3. Side window inset (with front + rear door glazing, plus cargo quarter glass on kombi/suv)
    const winPts = [
      pt(trunkL + 0.55, sideCoord * 0.99, zBelt + 0.25),
      pt(hoodL - 0.55, sideCoord * 0.99, zBelt + 0.25),
      pt(windTopL - 0.2, cabCoord, zRoof - 0.42),
      pt(roofRearL + 0.35, cabCoord, zRoof - 0.42),
    ];
    fillPoly(winPts, winFill, '#0f172a', 0.75 * s);

    // Roof pillars (B-pillar on all cars, plus C-pillar dividing cargo quarter glass on kombi & SUV)
    const drawPillar = (lBot: number, lTop: number, width = 0.85 * s) => {
      const a = pt(lBot, sideCoord * 0.99, zBelt + 0.22);
      const b = pt(lTop, cabCoord, zRoof - 0.38);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };
    drawPillar(-0.3, -0.45, 0.95 * s);
    if (isKombi || isSuv) {
      drawPillar(-4.1, -4.3, 0.95 * s);
    }
  };

  const drawFrontFace = () => {
    const noseFill = isFrontSunlit ? paintLit : paintShade;
    // Lower front nose & grille
    fillPoly(
      [
        pt(frontL, -halfW, zChassis),
        pt(frontL, halfW, zChassis),
        pt(frontL, halfW, zHood),
        pt(frontL, -halfW, zHood),
      ],
      noseFill,
      '#1e293b',
      1.05 * s
    );

    // Front bumper strip
    fillPoly(
      [
        pt(frontL, -halfW, zChassis),
        pt(frontL, halfW, zChassis),
        pt(frontL, halfW, zChassis + 0.85),
        pt(frontL, -halfW, zChassis + 0.85),
      ],
      bumperFill
    );

    // Dark center radiator grille
    fillPoly(
      [
        pt(frontL, -halfW * 0.48, zChassis + 0.9),
        pt(frontL, halfW * 0.48, zChassis + 0.9),
        pt(frontL, halfW * 0.52, zHood - 0.35),
        pt(frontL, -halfW * 0.52, zHood - 0.35),
      ],
      '#0f172a'
    );

    // Dual front headlights
    for (const hs of [-1, 1] as const) {
      fillPoly(
        [
          pt(frontL, hs * (halfW - 0.18), zChassis + 1.05),
          pt(frontL, hs * (halfW - 1.25), zChassis + 1.05),
          pt(frontL, hs * (halfW - 1.25), zHood - 0.25),
          pt(frontL, hs * (halfW - 0.18), zHood - 0.25),
        ],
        '#fef9c3',
        '#1e293b',
        0.55 * s
      );
    }

    // Sloped hood deck
    fillPoly(
      [
        pt(frontL, -halfW, zHood),
        pt(frontL, halfW, zHood),
        pt(hoodL, halfW, zBelt),
        pt(hoodL, -halfW, zBelt),
      ],
      paintHood,
      '#1e293b',
      1.0 * s
    );

    // Raked front windshield frame
    fillPoly(
      [
        pt(hoodL, -halfW, zBelt),
        pt(hoodL, halfW, zBelt),
        pt(windTopL, cabinHalfW, zRoof),
        pt(windTopL, -cabinHalfW, zRoof),
      ],
      paintLit,
      '#1e293b',
      1.0 * s
    );

    // Front windshield glass inset
    fillPoly(
      [
        pt(hoodL - 0.25, -halfW + 0.55, zBelt + 0.25),
        pt(hoodL - 0.25, halfW - 0.55, zBelt + 0.25),
        pt(windTopL + 0.25, cabinHalfW - 0.45, zRoof - 0.38),
        pt(windTopL + 0.25, -cabinHalfW + 0.45, zRoof - 0.38),
      ],
      glassLit,
      '#0f172a',
      0.75 * s
    );

    // Diagonal glass reflection
    const glA = pt(hoodL - 0.45, -halfW * 0.4, zBelt + 0.55);
    const glB = pt(windTopL + 0.35, halfW * 0.05, zRoof - 0.55);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.72)';
    ctx.lineWidth = 0.95 * s;
    ctx.beginPath();
    ctx.moveTo(glA.x, glA.y);
    ctx.lineTo(glB.x, glB.y);
    ctx.stroke();
  };

  const drawRearFace = () => {
    // Lower rear tail & bumper
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zHood + 0.15),
        pt(rearL, -halfW, zHood + 0.15),
      ],
      paintRear,
      '#1e293b',
      1.05 * s
    );

    // Rear bumper
    fillPoly(
      [
        pt(rearL, -halfW, zChassis),
        pt(rearL, halfW, zChassis),
        pt(rearL, halfW, zChassis + 0.85),
        pt(rearL, -halfW, zChassis + 0.85),
      ],
      bumperFill
    );

    // Rear license plate
    fillPoly(
      [
        pt(rearL, -1.1, zChassis + 0.95),
        pt(rearL, 1.1, zChassis + 0.95),
        pt(rearL, 1.1, zChassis + 1.55),
        pt(rearL, -1.1, zChassis + 1.55),
      ],
      '#f8fafc'
    );

    // Red rear taillights (brighter when braking)
    const tailColor = isBraking ? '#ff4d4f' : '#ef4444';
    for (const ts of [-1, 1] as const) {
      fillPoly(
        [
          pt(rearL, ts * (halfW - 0.18), zChassis + 1.0),
          pt(rearL, ts * (halfW - 1.3), zChassis + 1.0),
          pt(rearL, ts * (halfW - 1.3), zHood - 0.1),
          pt(rearL, ts * (halfW - 0.18), zHood - 0.1),
        ],
        tailColor,
        '#1e293b',
        0.55 * s
      );
    }

    // Sedan flat rear trunk deck (distinct 3-box silhouette)
    if (isSedan) {
      fillPoly(
        [
          pt(rearL, -halfW, zHood + 0.15),
          pt(rearL, halfW, zHood + 0.15),
          pt(trunkL, halfW, zBelt),
          pt(trunkL, -halfW, zBelt),
        ],
        paintHood,
        '#1e293b',
        0.95 * s
      );
    }

    // Rear window frame
    fillPoly(
      [
        pt(trunkL, -halfW, zBelt),
        pt(trunkL, halfW, zBelt),
        pt(roofRearL, cabinHalfW, zRoof),
        pt(roofRearL, -cabinHalfW, zRoof),
      ],
      paintRear,
      '#1e293b',
      1.0 * s
    );

    // Rear windshield glass inset
    fillPoly(
      [
        pt(trunkL + 0.25, -halfW + 0.55, zBelt + 0.22),
        pt(trunkL + 0.25, halfW - 0.55, zBelt + 0.22),
        pt(roofRearL - 0.2, cabinHalfW - 0.45, zRoof - 0.38),
        pt(roofRearL - 0.2, -cabinHalfW + 0.45, zRoof - 0.38),
      ],
      glassShade,
      '#0f172a',
      0.75 * s
    );

    // Subtle diagonal rear glass highlight
    const rGlA = pt(trunkL + 0.4, -halfW * 0.3, zBelt + 0.5);
    const rGlB = pt(roofRearL - 0.3, halfW * 0.15, zRoof - 0.5);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.48)';
    ctx.lineWidth = 0.85 * s;
    ctx.beginPath();
    ctx.moveTo(rGlA.x, rGlA.y);
    ctx.lineTo(rGlB.x, rGlB.y);
    ctx.stroke();
  };

  // Helper for compact exterior side mirrors (far mirror drawn before cabin, near mirror on top)
  const drawMirror = (sideSign: -1 | 1) => {
    const base = pt(hoodL - 1.05, sideSign * halfW, zBelt + 0.35);
    const tip = pt(hoodL - 1.15, sideSign * (halfW + 0.85), zBelt + 0.55);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
  };

  // Full 360° Painter's Algorithm (far end -> far mirror -> near-side 3D wheels inside arches -> near side & near end -> roof -> near mirror)
  // 2. Always draw the far end first as the base behind the cabin so hood/trunk never pop in/out during rotation
  if (frontFacingViewer) {
    drawRearFace();
  } else {
    drawFrontFace();
  }

  // 3. Far-side exterior mirror before cabin body so it never bleeds through the hull
  drawMirror(farSideSign);

  // 4. Near-side 3D wheels recessed inside wheel-arch cutouts BEFORE side body so fenders cover the upper tire
  drawWheel(wheelAxleRear, nearSideSign, true);
  drawWheel(wheelAxleFront, nearSideSign, true);

  // 5. Near-side wall (with fender cutouts) and near end sorted back-to-front by screen Y
  const nearSideY = nearSideSign === -1 ? leftSideCenter.y : rightSideCenter.y;
  const endY = frontFacingViewer ? frontCenter.y : rearCenter.y;

  if (nearSideY <= endY) {
    drawSideFace(nearSideSign);
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
  } else {
    if (frontFacingViewer) drawFrontFace();
    else drawRearFace();
    drawSideFace(nearSideSign);
  }

  // 6. Car roof top & SUV roof rails always on top of both windshields
  fillPoly(
    [
      pt(roofRearL, -cabinHalfW, zRoof),
      pt(windTopL, -cabinHalfW, zRoof),
      pt(windTopL, cabinHalfW, zRoof),
      pt(roofRearL, cabinHalfW, zRoof),
    ],
    paintRoof,
    '#1e293b',
    1.05 * s
  );

  if (isSuv) {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.05 * s;
    for (const rSide of [-cabinHalfW + 0.45, cabinHalfW - 0.45]) {
      const rA = pt(roofRearL + 0.65, rSide, zRoof + 0.45);
      const rB = pt(windTopL - 0.55, rSide, zRoof + 0.45);
      ctx.beginPath();
      ctx.moveTo(rA.x, rA.y);
      ctx.lineTo(rB.x, rB.y);
      ctx.stroke();
    }
  }

  // 7. Near-side mirror on top
  drawMirror(nearSideSign);

  ctx.restore();
}

/**
 * Renders a crisp orthographic isometric delivery scooter (step-through floorboard, front
 * fairing with headlight, wide seat, courier cargo top-box, and optional helmeted rider).
 */
export function drawIsometricScooter(
  ctx: CanvasRenderingContext2D,
  opts: ScooterRenderOptions
) {
  const {
    x,
    y,
    angle,
    withRider,
    wheelPhase: _wheelPhase,
    modelId = 'scooter_city',
    isDelivering = false,
    courierSlotIndex,
    cargoCount,
    cargoCapacity = modelId === 'scooter_cargo' ? 8 : 7,
    invScale = 1,
    scale = DEFAULT_SCOOTER_SCALE,
  } = opts;
  void _wheelPhase;

  const isCargo = modelId === 'scooter_cargo';
  const { fwdX, fwdY, sideX, sideY } = buildIsoBasis(angle);
  const s = scale;

  const pt = (fwd: number, side: number, up: number): Vec2 => ({
    x: x + (fwd * fwdX + side * sideX) * s,
    y: y + (fwd * fwdY + side * sideY - up) * s,
  });

  const fillPoly = (pts: Vec2[], fill: string, stroke?: string, lineWidth = 0.8) => {
    if (pts.length === 0) return;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth * s;
      ctx.stroke();
    }
  };

  const line = (a: Vec2, b: Vec2) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };

  const roadVibe = 0;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Subtle orange handoff ring when stopped at delivery/pickup point
  if (isDelivering) {
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.88)';
    ctx.fillStyle = 'rgba(249, 115, 22, 0.16)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(x, y, 11.2 * s + 2.5, 5.8 * s + 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 2. Grounded shadow ellipse
  ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const p = pt(Math.cos(a) * 10.6, Math.sin(a) * 4.2, 0);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fill();

  // 3. Smaller thicker scooter wheels
  const drawScooterWheel = (centerFwd: number) => {
    const r = 3.0;
    const centerUp = r;
    const steps = 12;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const p = pt(centerFwd + Math.cos(theta) * r, 0, centerUp + Math.sin(theta) * r);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.1 * s;
    ctx.stroke();

    const hubR = r * 0.44;
    const hubPts: Vec2[] = [];
    for (let i = 0; i < 10; i++) {
      const theta = (i / 10) * Math.PI * 2;
      hubPts.push(pt(centerFwd + Math.cos(theta) * hubR, 0, centerUp + Math.sin(theta) * hubR));
    }
    fillPoly(hubPts, '#94a3b8');
  };

  const rearAxle = pt(-6.6, 0, 3.0);
  const frontAxle = pt(6.6, 0, 3.0);
  if (rearAxle.y <= frontAxle.y) {
    drawScooterWheel(-6.6);
    drawScooterWheel(6.6);
  } else {
    drawScooterWheel(6.6);
    drawScooterWheel(-6.6);
  }

  // Body palette: City Scooter = sky-blue + white shield, Cargo Scooter = amber-orange + dark slate trim
  const bodyPrimary = isCargo ? '#ea580c' : '#0284c7';
  const bodyAccent = isCargo ? '#f97316' : '#38bdf8';
  const fairingFront = isCargo ? '#f8fafc' : '#e0f2fe';

  // 4. Step-through floorboard (przekrok) + rear body nacelle + front fairing legshield
  const floorPts = [
    pt(-2.5, -2.0, 2.7 + roadVibe),
    pt(3.8, -2.0, 2.7 + roadVibe),
    pt(3.8, 2.0, 2.7 + roadVibe),
    pt(-2.5, 2.0, 2.7 + roadVibe),
  ];
  fillPoly(floorPts, '#1e293b', '#0f172a', 0.8);

  // Rear body cowling box
  const leftSideCenter = pt(-4.5, -2.3, 6.0);
  const rightSideCenter = pt(-4.5, 2.3, 6.0);
  const nearSign = leftSideCenter.y >= rightSideCenter.y ? -1 : 1;

  fillPoly(
    [
      pt(-8.2, nearSign * 2.2, 4.2 + roadVibe),
      pt(-2.0, nearSign * 2.2, 4.2 + roadVibe),
      pt(-2.0, nearSign * 2.0, 8.6 + roadVibe),
      pt(-7.8, nearSign * 2.0, 8.6 + roadVibe),
    ],
    bodyPrimary,
    '#0f172a',
    0.85
  );
  fillPoly(
    [
      pt(-7.8, -2.0, 8.6 + roadVibe),
      pt(-2.0, -2.0, 8.6 + roadVibe),
      pt(-2.0, 2.0, 8.6 + roadVibe),
      pt(-7.8, 2.0, 8.6 + roadVibe),
    ],
    bodyAccent,
    '#0f172a',
    0.8
  );

  // Front legshield / fairing column
  fillPoly(
    [
      pt(4.0, nearSign * 2.1, 3.8 + roadVibe),
      pt(7.8, nearSign * 1.4, 4.5 + roadVibe),
      pt(6.2, nearSign * 1.4, 11.4 + roadVibe),
      pt(3.4, nearSign * 1.9, 10.8 + roadVibe),
    ],
    bodyPrimary,
    '#0f172a',
    0.85
  );
  // Front apron panel
  fillPoly(
    [
      pt(7.8, -1.4, 4.5 + roadVibe),
      pt(7.8, 1.4, 4.5 + roadVibe),
      pt(6.2, 1.4, 11.4 + roadVibe),
      pt(6.2, -1.4, 11.4 + roadVibe),
    ],
    fairingFront,
    '#0f172a',
    0.8
  );

  // Compact glowing headlight
  const headlight = pt(7.2, 0, 9.5 + roadVibe);
  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.7 * s;
  ctx.beginPath();
  ctx.arc(headlight.x, headlight.y, 1.15 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Wide upholstered scooter saddle
  fillPoly(
    [
      pt(-5.2, -1.8, 9.0 + roadVibe),
      pt(-0.6, -1.7, 9.0 + roadVibe),
      pt(-0.6, 1.7, 9.0 + roadVibe),
      pt(-5.2, 1.8, 9.0 + roadVibe),
    ],
    '#0f172a',
    '#334155',
    0.8
  );

  // Steering stem & wide scooter handlebars
  const stemBase = pt(5.0, 0, 10.6 + roadVibe);
  const stemTop = pt(4.6, 0, 12.2 + roadVibe);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.0 * s;
  line(stemBase, stemTop);

  const barL = pt(4.4, -3.4, 12.2 + roadVibe);
  const barR = pt(4.4, 3.4, 12.2 + roadVibe);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2.2 * s;
  line(barL, barR);

  // Small windscreen on scooter_cargo or clean cowling highlight on scooter_city
  if (isCargo) {
    fillPoly(
      [
        pt(5.3, -1.6, 11.8 + roadVibe),
        pt(5.3, 1.6, 11.8 + roadVibe),
        pt(4.6, 1.4, 14.4 + roadVibe),
        pt(4.6, -1.4, 14.4 + roadVibe),
      ],
      'rgba(186, 230, 253, 0.65)',
      '#334155',
      0.7
    );
  }

  // 5. Rear Courier Top-Box (compact cube on scooter_city, large insulated cargo box on scooter_cargo)
  const boxBack = isCargo ? -11.4 : -9.8;
  const boxFront = isCargo ? -5.2 : -5.4;
  const boxHalf = isCargo ? 3.2 : 2.3;
  const boxBot = 8.9 + roadVibe;
  const boxTop = (isCargo ? 16.0 : 13.6) + roadVibe;

  const b1 = pt(boxBack, -boxHalf, boxBot);
  const b2 = pt(boxFront, -boxHalf, boxBot);
  const b3 = pt(boxFront, boxHalf, boxBot);
  const b4 = pt(boxBack, boxHalf, boxBot);
  const t1 = pt(boxBack, -boxHalf, boxTop);
  const t2 = pt(boxFront, -boxHalf, boxTop);
  const t3 = pt(boxFront, boxHalf, boxTop);
  const t4 = pt(boxBack, boxHalf, boxTop);

  const boxFaces: Array<{ avgY: number; pts: Vec2[]; fill: string }> = [
    { avgY: (b1.y + b4.y) / 2, pts: [b1, b4, t4, t1], fill: isCargo ? '#c2410c' : '#ea580c' },
    { avgY: (b2.y + b3.y) / 2, pts: [b2, b3, t3, t2], fill: isCargo ? '#ea580c' : '#f97316' },
    { avgY: (b1.y + b2.y) / 2, pts: [b1, b2, t2, t1], fill: '#f97316' },
    { avgY: (b4.y + b3.y) / 2, pts: [b4, b3, t3, t4], fill: '#f97316' },
  ].sort((a, b) => a.avgY - b.avgY);

  for (const face of boxFaces) {
    fillPoly(face.pts, face.fill, '#7c2d12', 0.85);
  }
  fillPoly([t1, t2, t3, t4], isCargo ? '#fb923c' : '#fdba74', '#7c2d12', 0.85);

  if (isCargo) {
    // Bold reflective orange/white brand band on larger cargo box roof
    fillPoly(
      [
        pt(boxBack + 1.0, -boxHalf + 0.6, boxTop + 0.1),
        pt(boxFront - 1.0, -boxHalf + 0.6, boxTop + 0.1),
        pt(boxFront - 1.0, boxHalf - 0.6, boxTop + 0.1),
        pt(boxBack + 1.0, boxHalf - 0.6, boxTop + 0.1),
      ],
      '#f8fafc'
    );
  }

  // 6. Upright scooter rider with helmet & tucked boots on the step-through floorboard
  if (withRider) {
    const hipL = pt(-2.2, -1.6, 9.6 + roadVibe);
    const hipR = pt(-2.2, 1.6, 9.6 + roadVibe);
    const shoulderL = pt(-0.6, -2.5, 16.5 + roadVibe);
    const shoulderR = pt(-0.6, 2.5, 16.5 + roadVibe);

    // Legs resting neatly down on the step-through floorboard
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.4 * s;
    line(hipL, pt(1.2, -1.5, 4.0 + roadVibe));
    line(hipR, pt(1.2, 1.5, 4.0 + roadVibe));

    // Arms reaching forward to handlebars
    const leftIsFar = shoulderL.y < shoulderR.y;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.1 * s;
    line(leftIsFar ? shoulderL : shoulderR, leftIsFar ? barL : barR);

    // Rider courier jacket torso
    fillPoly([hipL, hipR, shoulderR, shoulderL], '#1e293b', '#0f172a', 1.0);

    // Orange chest vest accent stripe
    fillPoly(
      [
        pt(-1.6, -1.3, 12.2 + roadVibe),
        pt(-1.6, 1.3, 12.2 + roadVibe),
        pt(-0.8, 1.6, 15.6 + roadVibe),
        pt(-0.8, -1.6, 15.6 + roadVibe),
      ],
      '#f97316'
    );

    // Near arm reaching handlebar
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.1 * s;
    line(leftIsFar ? shoulderR : shoulderL, leftIsFar ? barR : barL);

    // Full-face / open-face courier helmet
    const head = pt(0.2, 0, 19.3 + roadVibe);
    ctx.fillStyle = isCargo ? '#f8fafc' : '#38bdf8';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 2.35 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Tinted visor strip facing forward
    const visor = pt(1.3, 0, 19.2 + roadVibe);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(visor.x, visor.y, 1.1 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Crisp floating courier badge (`#N • cargo/cap`)
  if (typeof cargoCount === 'number') {
    const anchorZ = Math.max(withRider ? 22.8 : 16.0, boxTop + 3.0);
    const anchor = pt(-2.2, 0, anchorZ);
    drawCourierFloatingBadge(ctx, anchor, cargoCount, cargoCapacity, invScale, courierSlotIndex);
  }

  ctx.restore();
}

export interface ParkedScooterRenderEntry {
  index: number;
  modelId: ScooterModelId;
}

/**
 * Draws the upgraded exterior 4-bay covered two-wheeler shelter against the Base SW wall,
 * rendering parked bicycles and scooters neatly beneath the translucent canopy roof.
 */
export function drawBikeRackWithOptionalBike(
  ctx: CanvasRenderingContext2D,
  rack: BaseBikeRackSpec,
  parkedBikes: boolean | readonly number[],
  parkedScooters: readonly ParkedScooterRenderEntry[] = []
) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Concrete shelter pad flush against the BAZA garage wall
  const p0 = isoToCanvas(rack.uMin, rack.vMin);
  const p1 = isoToCanvas(rack.uMax, rack.vMin);
  const p2 = isoToCanvas(rack.uMax, rack.vMax);
  const p3 = isoToCanvas(rack.uMin, rack.vMax);

  ctx.fillStyle = 'rgba(51, 65, 85, 0.42)';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 1.05;
  ctx.stroke();

  // Front safety threshold stripe along yard entrance edge (vMin + 0.6)
  const thA = isoToCanvas(rack.uMin + 0.8, rack.vMin + 0.6);
  const thB = isoToCanvas(rack.uMax - 0.8, rack.vMin + 0.6);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.58)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(thA.x, thA.y);
  ctx.lineTo(thB.x, thB.y);
  ctx.stroke();

  // Painted parking bay dividers across 4 bays
  const bayWidth = (rack.uMax - rack.uMin) / Math.max(1, rack.hoopsU.length);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.36)';
  ctx.lineWidth = 0.85;
  for (let i = 1; i < rack.hoopsU.length; i++) {
    const divU = rack.uMin + bayWidth * i;
    const d0 = isoToCanvas(divU, rack.vMin + 1.0);
    const d1 = isoToCanvas(divU, rack.vMax - 1.2);
    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y);
    ctx.lineTo(d1.x, d1.y);
    ctx.stroke();
  }

  // Subtle roof shadow cast across the pad
  const shadowOffsetX = 2.6;
  const shadowOffsetY = 1.4;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.beginPath();
  ctx.moveTo(p0.x + shadowOffsetX, p0.y + shadowOffsetY);
  ctx.lineTo(p1.x + shadowOffsetX, p1.y + shadowOffsetY);
  ctx.lineTo(p2.x + shadowOffsetX, p2.y + shadowOffsetY);
  ctx.lineTo(p3.x + shadowOffsetX, p3.y + shadowOffsetY);
  ctx.closePath();
  ctx.fill();

  // Horizontal steel mounting rail + compact low wheel-stop bollards at rear of each bay
  const railA = isoToCanvas(rack.uMin + 1.8, rack.vMax - 1.6);
  const railB = isoToCanvas(rack.uMax - 1.8, rack.vMax - 1.6);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(railA.x, railA.y);
  ctx.lineTo(railB.x, railB.y);
  ctx.stroke();

  const drawWheelStop = (u: number) => {
    const baseNear = isoToCanvas(u, rack.vMax - 3.6);
    const baseFar = isoToCanvas(u, rack.vMax - 1.2);
    const stopH = 3.2;

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(baseFar.x, baseFar.y);
    ctx.lineTo(baseFar.x, baseFar.y - stopH);
    ctx.lineTo(baseNear.x, baseNear.y - stopH);
    ctx.lineTo(baseNear.x, baseNear.y);
    ctx.stroke();

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(baseFar.x, baseFar.y - 0.35);
    ctx.lineTo(baseFar.x, baseFar.y - stopH);
    ctx.lineTo(baseNear.x, baseNear.y - stopH);
    ctx.lineTo(baseNear.x, baseNear.y - 0.35);
    ctx.stroke();
  };

  // Back corner posts under the canopy roof (drawn before parked two-wheelers for correct Z order)
  const postBackH = 14.5;
  const postFrontH = 12.2;
  const postInsetU = 1.1;
  const postInsetV = 0.9;
  const bPostL = isoToCanvas(rack.uMin + postInsetU, rack.vMax - postInsetV);
  const bPostR = isoToCanvas(rack.uMax - postInsetU, rack.vMax - postInsetV);
  const fPostL = isoToCanvas(rack.uMin + postInsetU, rack.vMin + postInsetV);
  const fPostR = isoToCanvas(rack.uMax - postInsetU, rack.vMin + postInsetV);

  const drawPost = (base: Vec2, h: number) => {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(base.x, base.y - h);
    ctx.stroke();

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(base.x - 0.25, base.y);
    ctx.lineTo(base.x - 0.25, base.y - h);
    ctx.stroke();
  };

  drawPost(bPostL, postBackH);
  drawPost(bPostR, postBackH);

  // Assign parked bicycles & scooters cleanly into bays 0..3 without overlapping
  const bikeIndices =
    typeof parkedBikes === 'boolean' ? (parkedBikes ? [1] : []) : parkedBikes;

  const baySlotVehicle = new Map<
    number,
    | { kind: 'bike'; seed: number }
    | { kind: 'scooter'; modelId: ScooterModelId; seed: number }
  >();
  const preferredBayOrder = [1, 2, 0, 3];
  const claimFreeBay = (preferred?: number): number | null => {
    if (
      preferred !== undefined &&
      preferred >= 0 &&
      preferred < rack.hoopsU.length &&
      !baySlotVehicle.has(preferred)
    ) {
      return preferred;
    }
    for (const candidate of preferredBayOrder) {
      if (candidate < rack.hoopsU.length && !baySlotVehicle.has(candidate)) {
        return candidate;
      }
    }
    return null;
  };

  for (const bikeIdx of bikeIndices) {
    const preferred = bikeIdx === 1 ? 1 : bikeIdx === 2 ? 2 : bikeIdx === 3 ? 0 : 3;
    const bay = claimFreeBay(preferred);
    if (bay !== null) {
      baySlotVehicle.set(bay, { kind: 'bike', seed: 0.35 + bikeIdx * 0.5 });
    }
  }
  for (const scooter of parkedScooters) {
    const bay = claimFreeBay();
    if (bay !== null) {
      baySlotVehicle.set(bay, {
        kind: 'scooter',
        modelId: scooter.modelId,
        seed: 0.25 + scooter.index * 0.45,
      });
    }
  }

  for (let i = 0; i < rack.hoopsU.length; i++) {
    const u = rack.hoopsU[i];
    drawWheelStop(u);
    const parkedItem = baySlotVehicle.get(i);
    if (!parkedItem) continue;

    const pt =
      i === 1 && Math.abs(u - rack.parkedU) < 0.5
        ? { x: rack.parkedX, y: rack.parkedY }
        : isoToCanvas(u, rack.parkedV);

    if (parkedItem.kind === 'bike') {
      drawIsometricBicycle(ctx, {
        x: pt.x,
        y: pt.y,
        angle: rack.parkedAngle,
        withRider: false,
        wheelPhase: parkedItem.seed,
        scale: DEFAULT_BICYCLE_SCALE,
      });
    } else {
      drawIsometricScooter(ctx, {
        x: pt.x,
        y: pt.y,
        angle: rack.parkedAngle,
        withRider: false,
        wheelPhase: parkedItem.seed,
        modelId: parkedItem.modelId,
        scale: DEFAULT_SCOOTER_SCALE,
      });
    }
  }

  // Front support posts + sloped translucent canopy roof above parked vehicles
  drawPost(fPostL, postFrontH);
  drawPost(fPostR, postFrontH);

  const roof0 = { x: p0.x, y: p0.y - postFrontH };
  const roof1 = { x: p1.x, y: p1.y - postFrontH };
  const roof2 = { x: p2.x, y: p2.y - postBackH };
  const roof3 = { x: p3.x, y: p3.y - postBackH };

  ctx.fillStyle = 'rgba(56, 189, 248, 0.20)';
  ctx.beginPath();
  ctx.moveTo(roof0.x, roof0.y);
  ctx.lineTo(roof1.x, roof1.y);
  ctx.lineTo(roof2.x, roof2.y);
  ctx.lineTo(roof3.x, roof3.y);
  ctx.closePath();
  ctx.fill();

  // Internal roof purlins/ribs aligned with bays
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 0.85;
  for (let i = 1; i < rack.hoopsU.length; i++) {
    const tFrac = i / rack.hoopsU.length;
    ctx.beginPath();
    ctx.moveTo(roof0.x + (roof1.x - roof0.x) * tFrac, roof0.y + (roof1.y - roof0.y) * tFrac);
    ctx.lineTo(roof3.x + (roof2.x - roof3.x) * tFrac, roof3.y + (roof2.y - roof3.y) * tFrac);
    ctx.stroke();
  }

  // Canopy perimeter steel frame + subtle orange courier fascia strip along the front edge
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.moveTo(roof0.x, roof0.y);
  ctx.lineTo(roof1.x, roof1.y);
  ctx.lineTo(roof2.x, roof2.y);
  ctx.lineTo(roof3.x, roof3.y);
  ctx.closePath();
  ctx.stroke();

  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(roof0.x, roof0.y + 0.6);
  ctx.lineTo(roof1.x, roof1.y + 0.6);
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders the courier's active road route with a subtle, slender stroke so streets
 * and buildings remain crisp and unobstructed.
 */
export function drawCourierRoute(
  ctx: CanvasRenderingContext2D,
  route: readonly Point[],
  invScale: number
) {
  if (route.length < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Subtle dark outer casing
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
  ctx.lineWidth = 4.2 * invScale;
  ctx.beginPath();
  ctx.moveTo(route[0].x, route[0].y);
  for (let i = 1; i < route.length; i++) {
    ctx.lineTo(route[i].x, route[i].y);
  }
  ctx.stroke();

  // Slender courier orange inner line
  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 2.1 * invScale;
  ctx.beginPath();
  ctx.moveTo(route[0].x, route[0].y);
  for (let i = 1; i < route.length; i++) {
    ctx.lineTo(route[i].x, route[i].y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a crisp, understated destination marker at the active pickup or delivery stop.
 */
export function drawCourierDestinationPin(
  ctx: CanvasRenderingContext2D,
  targetPoint: Point,
  invScale: number
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(targetPoint.x, targetPoint.y, 5.5 * invScale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(249, 115, 22, 0.24)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(targetPoint.x, targetPoint.y, 3.0 * invScale, 0, Math.PI * 2);
  ctx.fillStyle = '#f97316';
  ctx.fill();
  ctx.lineWidth = 1.4 * invScale;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders the dedicated package loading/unloading bay on the Base yard directly opposite
 * the street driveway entrance (flush in front of the Base building front facade).
 */
export function drawBaseLoadingZone(
  ctx: CanvasRenderingContext2D,
  zone: BaseLoadingZoneSpec
) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const p0 = isoToCanvas(zone.uMin, zone.vMin);
  const p1 = isoToCanvas(zone.uMax, zone.vMin);
  const p2 = isoToCanvas(zone.uMax, zone.vMax);
  const p3 = isoToCanvas(zone.uMin, zone.vMax);

  // Subtle translucent concrete/amber transfer bay fill
  ctx.fillStyle = 'rgba(245, 158, 11, 0.13)';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fill();

  // Crisp dashed amber logistics zone border
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
  ctx.lineWidth = 1.25;
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Accent loading dock threshold strip flush against the Base entrance (uMax edge)
  const dockIn0 = isoToCanvas(zone.uMax - 3.2, zone.vMin + 2.0);
  const dockIn1 = isoToCanvas(zone.uMax - 0.6, zone.vMin + 2.0);
  const dockIn2 = isoToCanvas(zone.uMax - 0.6, zone.vMax - 2.0);
  const dockIn3 = isoToCanvas(zone.uMax - 3.2, zone.vMax - 2.0);

  ctx.fillStyle = 'rgba(249, 115, 22, 0.34)';
  ctx.beginPath();
  ctx.moveTo(dockIn0.x, dockIn0.y);
  ctx.lineTo(dockIn1.x, dockIn1.y);
  ctx.lineTo(dockIn2.x, dockIn2.y);
  ctx.lineTo(dockIn3.x, dockIn3.y);
  ctx.closePath();
  ctx.fill();

  // Small directional chevron at bay center pointing toward Base entrance (+u)
  const tip = isoToCanvas(zone.stopU + 2.4, zone.stopV);
  const wingL = isoToCanvas(zone.stopU - 1.6, zone.stopV - 3.0);
  const wingR = isoToCanvas(zone.stopU - 1.6, zone.stopV + 3.0);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.moveTo(wingL.x, wingL.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(wingR.x, wingR.y);
  ctx.stroke();

  ctx.restore();
}

export interface GasStationPylonSpec {
  id: 'sf_gas_station_1' | 'sf_gas_station_2';
  u: number;
  v: number;
}

/** Exact roadside pylon anchors placed beside each gas station driveway without blocking lanes or entry */
export const GAS_STATION_PRICE_PYLONS: readonly GasStationPylonSpec[] = [
  { id: 'sf_gas_station_1', u: -936, v: 414 },
  { id: 'sf_gas_station_2', u: 164, v: -686 },
] as const;

/**
 * Renders a crisp isometric roadside gas-station price pylon with a dark illuminated cabinet,
 * FUEL header, trend arrow, and large high-contrast price readable on both phones and desktops.
 */
export function drawGasStationPricePylon(
  ctx: CanvasRenderingContext2D,
  station: GasStationPylonSpec,
  fuelPricePerLiter: number,
  prevPricePerLiter: number,
  invScale: number,
  language: SupportedLanguage = 'pl'
) {
  const base = isoToCanvas(station.u, station.v);
  // Keep readable floor even when zoomed out on mobile screens, cap when zoomed in closely
  const s = Math.max(0.85, Math.min(2.35, invScale * 1.08));

  const postH = 18 * s;
  const boardW = 54 * s;
  const boardH = 30 * s;
  const bx = base.x - boardW / 2;
  const by = base.y - postH - boardH;
  const r = 4.2 * s;

  const delta = fuelPricePerLiter - prevPricePerLiter;
  const isCheaper = delta < -0.004;
  const isMoreExpensive = delta > 0.004;
  const priceText = `$${fuelPricePerLiter.toFixed(2)}`;
  const trendSymbol = isCheaper ? '▼' : isMoreExpensive ? '▲' : '';
  const priceColor = isCheaper ? '#34d399' : isMoreExpensive ? '#fbbf24' : '#6ee7b7';
  const accentColor = isCheaper ? '#10b981' : isMoreExpensive ? '#f59e0b' : '#38bdf8';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Ground shadow + concrete plinth base
  ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
  ctx.beginPath();
  ctx.ellipse(base.x + 2.2 * s, base.y + 1.2 * s, 7.5 * s, 3.6 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.0 * s;
  ctx.beginPath();
  ctx.ellipse(base.x, base.y, 4.4 * s, 2.2 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 2. Vertical metallic pylon support column
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4.2 * s;
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(base.x, base.y - postH);
  ctx.stroke();

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.9 * s;
  ctx.beginPath();
  ctx.moveTo(base.x - 0.5 * s, base.y);
  ctx.lineTo(base.x - 0.5 * s, base.y - postH);
  ctx.stroke();

  // 3. Dark illuminated pylon sign cabinet
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + boardW - r, by);
  ctx.quadraticCurveTo(bx + boardW, by, bx + boardW, by + r);
  ctx.lineTo(bx + boardW, by + boardH - r);
  ctx.quadraticCurveTo(bx + boardW, by + boardH, bx + boardW - r, by + boardH);
  ctx.lineTo(bx + r, by + boardH);
  ctx.quadraticCurveTo(bx, by + boardH, bx, by + boardH - r);
  ctx.lineTo(bx, by + r);
  ctx.quadraticCurveTo(bx, by, bx + r, by);
  ctx.closePath();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
  ctx.fill();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.6 * s;
  ctx.stroke();

  // Top header band inside sign
  const headerH = 9.5 * s;
  ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
  ctx.beginPath();
  ctx.moveTo(bx + r, by + 0.8 * s);
  ctx.lineTo(bx + boardW - r, by + 0.8 * s);
  ctx.quadraticCurveTo(bx + boardW - 0.8 * s, by + 0.8 * s, bx + boardW - 0.8 * s, by + r);
  ctx.lineTo(bx + boardW - 0.8 * s, by + headerH);
  ctx.lineTo(bx + 0.8 * s, by + headerH);
  ctx.lineTo(bx + 0.8 * s, by + r);
  ctx.quadraticCurveTo(bx + 0.8 * s, by + 0.8 * s, bx + r, by + 0.8 * s);
  ctx.closePath();
  ctx.fill();

  // Miniature fuel pump glyph on header left
  const pumpX = bx + 5.2 * s;
  const pumpY = by + 2.4 * s;
  ctx.fillStyle = accentColor;
  ctx.fillRect(pumpX, pumpY, 4.2 * s, 5.2 * s);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(pumpX + 0.8 * s, pumpY + 0.8 * s, 2.6 * s, 1.8 * s);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 0.8 * s;
  ctx.beginPath();
  ctx.moveTo(pumpX + 4.2 * s, pumpY + 1.5 * s);
  ctx.lineTo(pumpX + 5.6 * s, pumpY + 2.4 * s);
  ctx.lineTo(pumpX + 5.4 * s, pumpY + 4.8 * s);
  ctx.stroke();

  // "PALIWO" / "FUEL" header text + optional trend indicator
  const headerFontSize = (language === 'pl' ? 6.6 : 7.4) * s;
  ctx.font = `800 ${headerFontSize}px 'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(language === 'pl' ? 'PALIWO' : 'FUEL', bx + 12.2 * s, by + headerH / 2 + 0.3 * s);

  if (trendSymbol) {
    ctx.textAlign = 'right';
    ctx.fillStyle = isCheaper ? '#34d399' : '#fb7185';
    ctx.fillText(trendSymbol, bx + boardW - 4.2 * s, by + headerH / 2 + 0.3 * s);
  }

  // 4. Large high-contrast price display ($1.60) with crisp dark outline
  const priceFontSize = 13.6 * s;
  ctx.font = `800 ${priceFontSize}px 'JetBrains Mono', 'Inter', ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const priceY = by + headerH + (boardH - headerH) / 2 + 0.6 * s;

  ctx.strokeStyle = '#020617';
  ctx.lineWidth = 2.6 * s;
  ctx.strokeText(priceText, base.x, priceY);
  ctx.fillStyle = priceColor;
  ctx.fillText(priceText, base.x, priceY);

  ctx.restore();
}

function drawIsoQuad(
  ctx: CanvasRenderingContext2D,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  yOffset = 0
) {
  const p0 = isoToCanvas(uMin, vMin);
  const p1 = isoToCanvas(uMax, vMin);
  const p2 = isoToCanvas(uMax, vMax);
  const p3 = isoToCanvas(uMin, vMax);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y + yOffset);
  ctx.lineTo(p1.x, p1.y + yOffset);
  ctx.lineTo(p2.x, p2.y + yOffset);
  ctx.lineTo(p3.x, p3.y + yOffset);
  ctx.closePath();
}

function drawIsoExtrudedBox(
  ctx: CanvasRenderingContext2D,
  rect: { uMin: number; uMax: number; vMin: number; vMax: number },
  height: number,
  colors: { top: string; left: string; right: string; outline?: string }
) {
  const p00 = isoToCanvas(rect.uMin, rect.vMin);
  const p10 = isoToCanvas(rect.uMax, rect.vMin);
  const p11 = isoToCanvas(rect.uMax, rect.vMax);
  const p01 = isoToCanvas(rect.uMin, rect.vMax);
  // Sort 4 ground vertices into top/right/bottom/left in screen space for axis-independent isometric prism drawing
  const pts = [p00, p10, p11, p01];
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
  const outline = colors.outline ?? '#0f172a';

  // Left visible front face (left -> bottom)
  ctx.fillStyle = colors.left;
  ctx.beginPath();
  ctx.moveTo(left.x, left.y - height);
  ctx.lineTo(bottom.x, bottom.y - height);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(left.x, left.y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Right visible front face (bottom -> right)
  ctx.fillStyle = colors.right;
  ctx.beginPath();
  ctx.moveTo(bottom.x, bottom.y - height);
  ctx.lineTo(right.x, right.y - height);
  ctx.lineTo(right.x, right.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Top roof face
  ctx.fillStyle = colors.top;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y - height);
  ctx.lineTo(right.x, right.y - height);
  ctx.lineTo(bottom.x, bottom.y - height);
  ctx.lineTo(left.x, left.y - height);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.15;
  ctx.stroke();

  return { top, right, bottom, left };
}

/**
 * Draws the dedicated single courier parking bay & short street driveway right next to an ACTIVE QuickBox.
 * Rendered on the ground layer beneath 3D buildings/vehicles (only once status === 'active').
 */
export function drawQuickBoxCourierBay(
  ctx: CanvasRenderingContext2D,
  slot: ParcelLockerSlot
) {
  const { parkingBay: bay, driveway: dw } = slot;
  ctx.save();

  // 1. Short asphalt driveway connecting bordering street edge across sidewalk into the bay
  drawIsoQuad(ctx, dw.uMin, dw.uMax, dw.vMin, dw.vMax);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 2. Curb framing around the single courier parking bay
  drawIsoQuad(ctx, bay.uMin - 1.4, bay.uMax + 1.4, bay.vMin - 1.4, bay.vMax + 1.4);
  ctx.fillStyle = '#64748b';
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 3. Dark graphite tarmac stall surface
  drawIsoQuad(ctx, bay.uMin, bay.uMax, bay.vMin, bay.vMax);
  ctx.fillStyle = '#273244';
  ctx.fill();

  // 4. Crisp amber-yellow courier bay inner border marking
  drawIsoQuad(ctx, bay.uMin + 1.8, bay.uMax - 1.8, bay.vMin + 1.8, bay.vMax - 1.8);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 1.35;
  ctx.stroke();

  // 5. Center amber courier parking badge
  const bayCenter = isoToCanvas((bay.uMin + bay.uMax) * 0.5, (bay.vMin + bay.vMax) * 0.5);
  ctx.fillStyle = 'rgba(250, 204, 21, 0.92)';
  ctx.font = '800 8px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('P', bayCenter.x, bayCenter.y);

  ctx.restore();
}

/**
 * Draws a 3D isometric construction enclosure / scaffolding box with yellow-black warning accents
 * while a QuickBox parcel locker is under construction (`status === 'building'`).
 */
export function drawQuickBoxConstructionSite(
  ctx: CanvasRenderingContext2D,
  slot: ParcelLockerSlot
) {
  const r = slot.lockerRect;
  ctx.save();

  // Soft ground shadow
  drawIsoQuad(ctx, r.uMin - 1, r.uMax + 2, r.vMin - 1, r.vMax + 2, 1.5);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.fill();

  // Lower yellow-and-black construction safety plinth
  drawIsoExtrudedBox(ctx, r, 5, {
    top: '#eab308',
    left: '#ca8a04',
    right: '#1e293b',
    outline: '#0f172a',
  });

  // Main tarpaulin/construction enclosure body
  const inner = {
    uMin: r.uMin + 0.8,
    uMax: r.uMax - 0.8,
    vMin: r.vMin + 0.8,
    vMax: r.vMax - 0.8,
  };
  const box = drawIsoExtrudedBox(ctx, inner, 17, {
    top: '#475569',
    left: '#334155',
    right: '#1e293b',
    outline: '#0f172a',
  });

  // Diagonal yellow hazard stripe bands on both visible front walls
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(box.left.x + 2, box.left.y - 4);
  ctx.lineTo(box.bottom.x - 2, box.bottom.y - 4);
  ctx.moveTo(box.bottom.x + 2, box.bottom.y - 4);
  ctx.lineTo(box.right.x - 2, box.right.y - 4);
  ctx.stroke();

  // Steel scaffolding corner posts rising slightly above the enclosure
  const postHeight = 22;
  const corners = [
    isoToCanvas(r.uMin, r.vMin),
    isoToCanvas(r.uMax, r.vMin),
    isoToCanvas(r.uMax, r.vMax),
    isoToCanvas(r.uMin, r.vMax),
  ];
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.6;
  for (const c of corners) {
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x, c.y - postHeight);
    ctx.stroke();
  }

  // Top scaffolding frame crossbar
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(corners[0].x, corners[0].y - postHeight);
  ctx.lineTo(corners[1].x, corners[1].y - postHeight);
  ctx.lineTo(corners[2].x, corners[2].y - postHeight);
  ctx.lineTo(corners[3].x, corners[3].y - postHeight);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

function drawIsoExtrudedBoxAtZ(
  ctx: CanvasRenderingContext2D,
  rect: { uMin: number; uMax: number; vMin: number; vMax: number },
  zBottom: number,
  zTop: number,
  colors: { top: string; left: string; right: string; outline?: string },
  lineWidth = 1.1
) {
  const p00 = isoToCanvas(rect.uMin, rect.vMin);
  const p10 = isoToCanvas(rect.uMax, rect.vMin);
  const p11 = isoToCanvas(rect.uMax, rect.vMax);
  const p01 = isoToCanvas(rect.uMin, rect.vMax);
  const pts = [p00, p10, p11, p01];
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
  const outline = colors.outline ?? '#1e293b';

  // Left visible face (left -> bottom)
  ctx.fillStyle = colors.left;
  ctx.beginPath();
  ctx.moveTo(left.x, left.y - zTop);
  ctx.lineTo(bottom.x, bottom.y - zTop);
  ctx.lineTo(bottom.x, bottom.y - zBottom);
  ctx.lineTo(left.x, left.y - zBottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Right visible face (bottom -> right)
  ctx.fillStyle = colors.right;
  ctx.beginPath();
  ctx.moveTo(bottom.x, bottom.y - zTop);
  ctx.lineTo(right.x, right.y - zTop);
  ctx.lineTo(right.x, right.y - zBottom);
  ctx.lineTo(bottom.x, bottom.y - zBottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Top face
  ctx.fillStyle = colors.top;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y - zTop);
  ctx.lineTo(right.x, right.y - zTop);
  ctx.lineTo(bottom.x, bottom.y - zTop);
  ctx.lineTo(left.x, left.y - zTop);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  return { top, right, bottom, left };
}

/**
 * Draws a crisp, cartoon-styled 3D isometric active QuickBox parcel locker:
 * solid dark graphite plinth, two-tone cabinet with anthracite side panel & brand stripe,
 * 5-column front facade (S/M/L lockers + 100% isometric touchscreen console — zero fillRect),
 * and a true 3D extruded overhanging amber roof canopy with warm under-eave LED lighting.
 */
export function drawQuickBoxActiveLocker(
  ctx: CanvasRenderingContext2D,
  slot: ParcelLockerSlot
) {
  const r = slot.lockerRect;
  const plinthH = 2.2;
  const bodyTop = 19.2;
  const canopyThickness = 2.6;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. Soft grounded contact shadow + directional cast shadow
  drawIsoQuad(ctx, r.uMin - 0.8, r.uMax + 2.2, r.vMin - 0.8, r.vMax + 2.2, 1.4);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.fill();

  const s00 = isoToCanvas(r.uMin, r.vMin);
  const s10 = isoToCanvas(r.uMax, r.vMin);
  const s11 = isoToCanvas(r.uMax, r.vMax);
  const s01 = isoToCanvas(r.uMin, r.vMax);
  const sPts = [s00, s10, s11, s01];
  let sTop = sPts[0];
  let sRight = sPts[0];
  let sBottom = sPts[0];
  let sLeft = sPts[0];
  for (let i = 1; i < sPts.length; i++) {
    if (sPts[i].y < sTop.y) sTop = sPts[i];
    if (sPts[i].x > sRight.x) sRight = sPts[i];
    if (sPts[i].y > sBottom.y) sBottom = sPts[i];
    if (sPts[i].x < sLeft.x) sLeft = sPts[i];
  }
  const castDx = 6.5;
  const castDy = 3.2;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.beginPath();
  ctx.moveTo(sTop.x, sTop.y);
  ctx.lineTo(sTop.x + castDx, sTop.y - castDy);
  ctx.lineTo(sRight.x + castDx, sRight.y - castDy);
  ctx.lineTo(sBottom.x + castDx * 0.72, sBottom.y - castDy);
  ctx.lineTo(sBottom.x, sBottom.y);
  ctx.closePath();
  ctx.fill();

  // 2. Solid dark graphite base plinth (cokół)
  const plinthRect = {
    uMin: r.uMin - 0.15,
    uMax: r.uMax + 0.15,
    vMin: r.vMin - 0.15,
    vMax: r.vMax + 0.15,
  };
  drawIsoExtrudedBoxAtZ(
    ctx,
    plinthRect,
    0,
    plinthH,
    {
      top: '#475569',
      left: '#334155',
      right: '#1e293b',
      outline: '#1e293b',
    },
    1.05
  );

  // Determine front (longer) vs side (shorter) visible wall
  const leftLen = Math.hypot(sBottom.x - sLeft.x, sBottom.y - sLeft.y);
  const rightLen = Math.hypot(sRight.x - sBottom.x, sRight.y - sBottom.y);
  const frontOnLeft = leftLen >= rightLen;

  // 3. Main cabinet body (two-tone: light front facade + anthracite side panel)
  const body = drawIsoExtrudedBoxAtZ(
    ctx,
    r,
    plinthH,
    bodyTop,
    {
      top: '#475569',
      left: frontOnLeft ? '#f1f5f9' : '#3b4759',
      right: frontOnLeft ? '#273449' : '#cbd5e1',
      outline: '#1e293b',
    },
    1.1
  );

  // Wall-plane coordinate helpers (strictly isometric parallelograms, zero ctx.fillRect)
  const fStart = frontOnLeft ? body.left : body.bottom;
  const fEnd = frontOnLeft ? body.bottom : body.right;
  const sStart = frontOnLeft ? body.bottom : body.left;
  const sEnd = frontOnLeft ? body.right : body.bottom;

  const frontPt = (f: number, z: number) => ({
    x: fStart.x + (fEnd.x - fStart.x) * f,
    y: fStart.y + (fEnd.y - fStart.y) * f - z,
  });

  const sidePt = (f: number, z: number) => ({
    x: sStart.x + (sEnd.x - sStart.x) * f,
    y: sStart.y + (sEnd.y - sStart.y) * f - z,
  });

  const fillPlaneQuad = (
    ptFn: (f: number, z: number) => { x: number; y: number },
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    fill: string,
    stroke?: string,
    lineWidth = 0.6
  ) => {
    const a = ptFn(f0, z0);
    const b = ptFn(f1, z0);
    const c = ptFn(f1, z1);
    const d = ptFn(f0, z1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  const strokePlaneLine = (
    ptFn: (f: number, z: number) => { x: number; y: number },
    f0: number,
    z0: number,
    f1: number,
    z1: number,
    stroke: string,
    lineWidth = 0.6
  ) => {
    const a = ptFn(f0, z0);
    const b = ptFn(f1, z1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  // 4. Anthracite side panel with amber-yellow brand stripe & vent details
  fillPlaneQuad(
    sidePt,
    0.1,
    0.9,
    3.2,
    18.0,
    frontOnLeft ? '#1e293b' : '#2e3b4e',
    'rgba(15, 23, 42, 0.72)',
    0.65
  );
  // Amber brand accent band across side panel
  fillPlaneQuad(
    sidePt,
    0.05,
    0.95,
    13.2,
    16.0,
    frontOnLeft ? '#d97706' : '#f59e0b',
    '#1e293b',
    0.65
  );
  // Bright upper accent strip on amber band
  fillPlaneQuad(
    sidePt,
    0.08,
    0.92,
    15.35,
    15.9,
    frontOnLeft ? '#f59e0b' : '#fbbf24'
  );
  // Subtle lower ventilation louvers on side panel
  strokePlaneLine(sidePt, 0.22, 6.2, 0.78, 6.2, 'rgba(15, 23, 42, 0.7)', 0.65);
  strokePlaneLine(sidePt, 0.22, 4.9, 0.78, 4.9, 'rgba(15, 23, 42, 0.7)', 0.65);

  // 5. Front facade: dark graphite outer frame + 5 columns (2 left lockers, dark center console, 2 right lockers)
  const frameColor = frontOnLeft ? '#334155' : '#1e293b';
  fillPlaneQuad(frontPt, 0.0, 0.045, plinthH, bodyTop, frameColor);
  fillPlaneQuad(frontPt, 0.955, 1.0, plinthH, bodyTop, frameColor);
  fillPlaneQuad(frontPt, 0.0, 1.0, 18.0, bodyTop, frameColor);
  fillPlaneQuad(frontPt, 0.0, 1.0, plinthH, 3.0, frameColor);
  // Dark structural backing behind columns so narrow seams show crisp mullions
  fillPlaneQuad(frontPt, 0.045, 0.955, 3.0, 18.0, '#1e293b');

  // 4 Locker door columns with realistic S (top), M (middle), L (bottom) sizes
  const doorShades = frontOnLeft
    ? ['#f8fafc', '#eef2f6', '#e2e8f0']
    : ['#d5dfe9', '#cbd5e1', '#bfc9d7'];
  const lockerColumns: ReadonlyArray<{
    f0: number;
    f1: number;
    cuts: readonly number[];
    handleRight: boolean;
    seed: number;
  }> = [
    { f0: 0.052, f1: 0.226, cuts: [3.1, 7.6, 11.1, 13.8, 16.0, 17.9], handleRight: true, seed: 0 },
    { f0: 0.236, f1: 0.410, cuts: [3.1, 6.9, 10.6, 13.4, 15.8, 17.9], handleRight: true, seed: 2 },
    { f0: 0.590, f1: 0.764, cuts: [3.1, 6.9, 10.6, 13.4, 15.8, 17.9], handleRight: false, seed: 1 },
    { f0: 0.774, f1: 0.948, cuts: [3.1, 7.6, 11.1, 13.8, 16.0, 17.9], handleRight: false, seed: 3 },
  ];

  for (let ci = 0; ci < lockerColumns.length; ci++) {
    const col = lockerColumns[ci];
    const colW = col.f1 - col.f0;
    const fHandle = col.handleRight ? col.f0 + colW * 0.8 : col.f0 + colW * 0.2;
    const fHinge = col.handleRight ? col.f0 + colW * 0.14 : col.f0 + colW * 0.86;

    for (let ri = 0; ri < col.cuts.length - 1; ri++) {
      const z0 = col.cuts[ri];
      const z1 = col.cuts[ri + 1];
      const doorH = z1 - z0;
      const shadeIdx = (col.seed + ri * 2) % doorShades.length;
      fillPlaneQuad(
        frontPt,
        col.f0,
        col.f1,
        z0,
        z1,
        doorShades[shadeIdx],
        'rgba(30, 41, 59, 0.68)',
        0.55
      );

      // Subtle top door bevel highlight on sunlit face
      if (frontOnLeft) {
        strokePlaneLine(
          frontPt,
          col.f0 + colW * 0.08,
          z1 - 0.22,
          col.f1 - colW * 0.08,
          z1 - 0.22,
          'rgba(255, 255, 255, 0.58)',
          0.4
        );
      }

      // Tiny isometric handle/latch tick & hinge accent
      const zMid = (z0 + z1) * 0.5;
      const halfTick = Math.min(0.65, doorH * 0.18);
      strokePlaneLine(
        frontPt,
        fHandle,
        zMid - halfTick,
        fHandle,
        zMid + halfTick,
        'rgba(51, 65, 85, 0.58)',
        0.55
      );
      strokePlaneLine(
        frontPt,
        fHinge,
        z0 + doorH * 0.28,
        fHinge,
        z0 + doorH * 0.42,
        'rgba(30, 41, 59, 0.42)',
        0.45
      );
    }
  }

  // 6. Center control console column — 100% isometric parallelograms
  fillPlaneQuad(
    frontPt,
    0.42,
    0.58,
    3.0,
    18.0,
    frontOnLeft ? '#1e293b' : '#0f172a',
    '#0f172a',
    0.65
  );

  // Small amber QuickBox logo badge above touchscreen
  fillPlaneQuad(
    frontPt,
    0.44,
    0.56,
    15.7,
    17.3,
    frontOnLeft ? '#f59e0b' : '#d97706',
    '#0f172a',
    0.5
  );
  strokePlaneLine(frontPt, 0.462, 16.5, 0.538, 16.5, '#fef3c7', 0.7);

  // Isometric glowing cyan touchscreen with dark bezel, UI tiles, and diagonal white reflection
  fillPlaneQuad(frontPt, 0.434, 0.566, 9.9, 15.2, '#020617');
  fillPlaneQuad(frontPt, 0.442, 0.558, 10.2, 14.9, '#0ea5e9');
  fillPlaneQuad(frontPt, 0.442, 0.558, 12.6, 14.9, '#38bdf8');
  // Tiny UI tiles on screen
  fillPlaneQuad(frontPt, 0.452, 0.548, 13.4, 14.3, 'rgba(240, 249, 255, 0.78)');
  fillPlaneQuad(frontPt, 0.452, 0.494, 10.65, 12.05, 'rgba(224, 242, 254, 0.86)');
  fillPlaneQuad(frontPt, 0.504, 0.548, 10.65, 12.05, '#fde047');
  // Diagonal white glass reflection polygon strictly on the front wall plane
  const ref0 = frontPt(0.446, 14.8);
  const ref1 = frontPt(0.502, 14.8);
  const ref2 = frontPt(0.468, 10.35);
  const ref3 = frontPt(0.444, 10.35);
  ctx.beginPath();
  ctx.moveTo(ref0.x, ref0.y);
  ctx.lineTo(ref1.x, ref1.y);
  ctx.lineTo(ref2.x, ref2.y);
  ctx.lineTo(ref3.x, ref3.y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.fill();

  // Miniature QR scanner / card payment terminal & LED status bar below screen
  fillPlaneQuad(frontPt, 0.444, 0.556, 7.2, 9.3, '#0f172a', '#475569', 0.5);
  fillPlaneQuad(frontPt, 0.452, 0.494, 7.6, 8.9, '#334155');
  fillPlaneQuad(frontPt, 0.506, 0.548, 8.2, 8.8, '#22d3ee');
  fillPlaneQuad(frontPt, 0.448, 0.552, 6.0, 6.55, '#fbbf24');
  // Bottom console service hatch
  fillPlaneQuad(
    frontPt,
    0.444,
    0.556,
    3.4,
    5.35,
    frontOnLeft ? '#334155' : '#1e293b',
    '#0f172a',
    0.5
  );

  // Subtle warm under-eave LED glow wash on upper front facade
  fillPlaneQuad(frontPt, 0.04, 0.96, 17.6, bodyTop, 'rgba(254, 243, 199, 0.22)');

  // Crisp outer ink vertical edges of main cabinet
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(body.left.x, body.left.y - plinthH);
  ctx.lineTo(body.left.x, body.left.y - bodyTop);
  ctx.moveTo(body.bottom.x, body.bottom.y - plinthH);
  ctx.lineTo(body.bottom.x, body.bottom.y - bodyTop);
  ctx.moveTo(body.right.x, body.right.y - plinthH);
  ctx.lineTo(body.right.x, body.right.y - bodyTop);
  ctx.stroke();

  // 7. True 3D extruded overhanging amber roof canopy (~2.6px thickness)
  const canopyRect = {
    uMin: r.uMin - 1.15,
    uMax: r.uMax + 1.15,
    vMin: r.vMin - 1.15,
    vMax: r.vMax + 1.15,
  };
  const canopy = drawIsoExtrudedBoxAtZ(
    ctx,
    canopyRect,
    bodyTop,
    bodyTop + canopyThickness,
    {
      top: '#fbbf24',
      left: '#f59e0b',
      right: '#d97706',
      outline: '#1e293b',
    },
    1.15
  );

  // Warm illuminated under-eave LED light strip tucked beneath the overhanging front canopy
  const cfStart = frontOnLeft ? canopy.left : canopy.bottom;
  const cfEnd = frontOnLeft ? canopy.bottom : canopy.right;
  ctx.strokeStyle = 'rgba(254, 243, 199, 0.8)';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(
    cfStart.x + (cfEnd.x - cfStart.x) * 0.06,
    cfStart.y + (cfEnd.y - cfStart.y) * 0.06 - bodyTop + 0.35
  );
  ctx.lineTo(
    cfStart.x + (cfEnd.x - cfStart.x) * 0.94,
    cfStart.y + (cfEnd.y - cfStart.y) * 0.94 - bodyTop + 0.35
  );
  ctx.stroke();

  // Subtle crisp sunlit highlight along front top roof edge
  ctx.strokeStyle = 'rgba(254, 243, 199, 0.65)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(canopy.left.x + 1, canopy.left.y - bodyTop - canopyThickness + 0.5);
  ctx.lineTo(canopy.bottom.x - 0.5, canopy.bottom.y - bodyTop - canopyThickness + 0.3);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a crisp, clickable floating '+' bubble directly above an available QuickBox plot
 * while the player is in QuickBox placement mode.
 */
export function drawQuickBoxPlacementBubble(
  ctx: CanvasRenderingContext2D,
  slot: ParcelLockerSlot,
  invScale: number,
  isHovered = false
) {
  const s = Math.max(0.85, Math.min(2.2, invScale * 1.15));
  const anchor = isoToCanvas(slot.u, slot.v);
  const radius = (isHovered ? 15.5 : 13.5) * s;
  const cy = anchor.y - 24 * s;
  const cx = anchor.x;

  ctx.save();

  // Soft ground highlight ring on the available plot
  drawIsoQuad(ctx, slot.uMin, slot.uMax, slot.vMin, slot.vMax);
  ctx.fillStyle = isHovered ? 'rgba(16, 185, 129, 0.34)' : 'rgba(16, 185, 129, 0.18)';
  ctx.fill();
  ctx.strokeStyle = isHovered ? '#34d399' : '#10b981';
  ctx.lineWidth = 2.0 * s;
  ctx.stroke();

  // Pointer stem triangle connecting bubble down to plot center
  ctx.fillStyle = isHovered ? '#34d399' : '#10b981';
  ctx.beginPath();
  ctx.moveTo(cx - 5 * s, cy + radius * 0.72);
  ctx.lineTo(cx + 5 * s, cy + radius * 0.72);
  ctx.lineTo(cx, anchor.y - 3 * s);
  ctx.closePath();
  ctx.fill();

  // Outer drop shadow + glowing emerald circle
  ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
  ctx.beginPath();
  ctx.arc(cx, cy + 2 * s, radius + 1.5 * s, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = isHovered ? '#34d399' : '#10b981';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2 * s;
  ctx.stroke();

  // Crisp bold '+' symbol
  const arm = 5.5 * s;
  ctx.strokeStyle = '#022c22';
  ctx.lineWidth = 2.8 * s;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();

  ctx.restore();
}

