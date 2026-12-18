import type { Building } from '../../types/building';
import {
  PROCEDURAL_URBAN_PROPS,
  SPRITE_ATLAS_GUTTER,
  SPRITE_ATLAS_MAX_SIZE,
  type BuildingPrismPoints,
  type BuildingSpriteBounds,
  type DepthSortedEntity,
  type FencePost3D,
  type FenceSegment3D,
  type SpriteAtlasRectInput,
  type StaticScene3DItem,
  type UrbanProp3D,
  computeCenteredBuildingSpriteBounds,
  getBuildingPalette,
  getBuildingPrismPoints,
  getBuildingSpriteArchetypeKey,
  getStaticScene3DOrder,
  mergeEntitiesIntoBackToFrontOrder,
  packSpritesIntoAtlasSheets,
} from '../buildings';
import { ISO_ORIGIN_X, ISO_ORIGIN_Y, MAP_HEIGHT, MAP_WIDTH, isoToCanvas } from '../cityMap';
import {
  type FenceSpriteAnchorBounds,
  computeCenteredFenceSpriteBounds,
  getFenceSegmentArchetypeKey,
} from '../houseQuarters';
import { drawBaseWarehouse3DVector, isBaseWarehouseBuilding } from './baseRenderer';
import {
  BUILDING_SPRITE_INV_SCALE,
  BUILDING_SPRITE_PAD,
  BUILDING_SPRITE_SCALE,
  FENCE_COLOR_TOP,
  FENCE_COLOR_U,
  FENCE_COLOR_V,
  FENCE_OUTLINE,
  FENCE_PICKET_SEAM,
  FENCE_RIDGE_SEAM,
  FENCE_SPRITE_INV_SCALE,
  FENCE_SPRITE_PAD,
  FENCE_SPRITE_SCALE,
  STATIC_GROUND_BUFFER_SCALE,
  STATIC_GROUND_TILE_PIXEL_SIZE,
  disposeAtlasSheets,
} from './helpers';
import type {
  AtlasBakeJob,
  BuildingSprite,
  BuildingSpriteCache,
  FenceSprite,
  FenceSpriteCache,
  SceneSpriteAtlas,
  StaticGroundTile,
  StaticScene3DBuffer,
  StaticScene3DBufferOptions,
  WorldViewBounds,
} from './types';

export type { StaticScene3DItem } from '../buildings';
export { mergeEntitiesIntoBackToFrontOrder } from '../buildings';

/**
 * Returns the cached, topologically back-to-front sorted static 3D scene items
 * (buildings, yard fences, fence posts, and urban/park props) for GPU scene syncing.
 */
export function getSortedStaticSceneItems(buildings: Building[]): readonly StaticScene3DItem[] {
  return getStaticScene3DOrder(buildings);
}

/**
 * Draws clean, flat 2D isometric building footprints with semi-transparent color-coded fills
 * and crisp outlines (used when "Podstawy budynków" mode is active).
 */
export function renderBuildingFootprints(
  ctx: CanvasRenderingContext2D,
  buildings: Building[],
  selectedId: string | null,
  hoveredId: string | null,
  zoom: number,
  viewBounds?: WorldViewBounds
) {
  const invScale = 1 / Math.sqrt(zoom);

  ctx.save();
  for (const b of buildings) {
    const p = getBuildingPrismPoints(b);
    if (
      viewBounds &&
      (p.bRight.x < viewBounds.minX ||
        p.bLeft.x > viewBounds.maxX ||
        p.bFront.y < viewBounds.minY ||
        p.bBack.y > viewBounds.maxY)
    ) {
      continue;
    }

    const palette = getBuildingPalette(b.typ, b.colorVariant);
    const isSelected = b.id === selectedId;
    const isHovered = b.id === hoveredId;

    ctx.beginPath();
    ctx.moveTo(p.bBack.x, p.bBack.y);
    ctx.lineTo(p.bRight.x, p.bRight.y);
    ctx.lineTo(p.bFront.x, p.bFront.y);
    ctx.lineTo(p.bLeft.x, p.bLeft.y);
    ctx.closePath();

    ctx.fillStyle = isSelected
      ? 'rgba(251, 191, 36, 0.45)'
      : isHovered
        ? 'rgba(255, 255, 255, 0.28)'
        : palette.footprintFill;
    ctx.fill();

    ctx.lineWidth = (isSelected ? 3.2 : isHovered ? 2.4 : 1.9) * invScale;
    ctx.strokeStyle = isSelected
      ? '#fbbf24'
      : isHovered
        ? '#f8fafc'
        : palette.footprintStroke;
    ctx.stroke();

    // Subtle dark hairline seam so wall-to-wall connected blocks clearly show individual borders
    if (!isSelected && !isHovered) {
      ctx.lineWidth = 0.85 * invScale;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.52)';
      ctx.stroke();
    }

    if (isSelected) {
      ctx.lineWidth = 1.4 * invScale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }

  // Also draw simplified 2D footprints for urban structures & props in footprintOnly mode
  for (const prop of PROCEDURAL_URBAN_PROPS) {
    if (
      prop.propKind !== 'marketStall' &&
      prop.propKind !== 'foodBooth' &&
      prop.propKind !== 'playgroundEquipment' &&
      prop.propKind !== 'cafeUmbrellaTable' &&
      prop.propKind !== 'outdoorGymStation' &&
      prop.propKind !== 'bikeRackProp' &&
      prop.propKind !== 'woodenPergola' &&
      prop.propKind !== 'parkGazebo' &&
      prop.propKind !== 'busStopShelter' &&
      prop.propKind !== 'roadsideBillboard' &&
      prop.propKind !== 'cityNeonSign'
    ) {
      continue;
    }
    if (
      viewBounds &&
      (prop.maxX < viewBounds.minX ||
        prop.minX > viewBounds.maxX ||
        prop.maxY < viewBounds.minY ||
        prop.minY > viewBounds.maxY)
    ) {
      continue;
    }
    if (prop.propKind === 'parkGazebo') {
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const ang = (k + 0.5) * (Math.PI / 4);
        const pt = isoToCanvas(
          prop.u + Math.cos(ang) * prop.radius,
          prop.v + Math.sin(ang) * prop.radius
        );
        if (k === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(201, 73, 53, 0.52)';
      ctx.fill();
      ctx.lineWidth = 1.4 * invScale;
      ctx.strokeStyle = '#1e293b';
      ctx.stroke();
      continue;
    }
    const pBack = isoToCanvas(prop.uMin, prop.vMax);
    const pRight = isoToCanvas(prop.uMax, prop.vMax);
    const pFront = isoToCanvas(prop.uMax, prop.vMin);
    const pLeft = isoToCanvas(prop.uMin, prop.vMin);

    ctx.beginPath();
    ctx.moveTo(pBack.x, pBack.y);
    ctx.lineTo(pRight.x, pRight.y);
    ctx.lineTo(pFront.x, pFront.y);
    ctx.lineTo(pLeft.x, pLeft.y);
    ctx.closePath();

    ctx.fillStyle =
      prop.propKind === 'foodBooth'
        ? prop.boothType === 'ice_cream'
          ? 'rgba(244, 114, 182, 0.55)'
          : 'rgba(250, 204, 21, 0.58)'
        : prop.propKind === 'playgroundEquipment'
          ? 'rgba(56, 189, 248, 0.5)'
          : prop.propKind === 'cafeUmbrellaTable'
            ? 'rgba(220, 38, 38, 0.5)'
            : prop.propKind === 'outdoorGymStation'
              ? 'rgba(249, 115, 22, 0.55)'
              : prop.propKind === 'bikeRackProp'
                ? 'rgba(14, 165, 233, 0.5)'
                : prop.propKind === 'woodenPergola'
                  ? 'rgba(180, 83, 9, 0.5)'
                  : prop.propKind === 'busStopShelter'
                    ? 'rgba(14, 165, 233, 0.52)'
                    : prop.propKind === 'roadsideBillboard'
                      ? 'rgba(234, 179, 8, 0.55)'
                      : prop.propKind === 'cityNeonSign'
                        ? 'rgba(56, 189, 248, 0.65)'
                        : 'rgba(234, 88, 12, 0.45)';
    ctx.fill();
    ctx.lineWidth = 1.4 * invScale;
    ctx.strokeStyle = '#1e293b';
    ctx.stroke();
  }
  ctx.restore();
}

function drawFenceSegment3D(
  ctx: CanvasRenderingContext2D,
  seg: FenceSegment3D,
  invScale: number
) {
  const { prism: p, pickets } = seg;

  // 1. Wall along u axis (SW-facing, warm light brown wood)
  ctx.fillStyle = FENCE_COLOR_U;
  ctx.beginPath();
  ctx.moveTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // 2. Wall along v axis (SE-facing, slightly darker shaded wood)
  ctx.fillStyle = FENCE_COLOR_V;
  ctx.beginPath();
  ctx.moveTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.closePath();
  ctx.fill();

  // 3. Lighter top edge rail
  ctx.fillStyle = FENCE_COLOR_TOP;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // 4. Delicate vertical picket/board divisions along the fence length
  if (pickets.length > 0) {
    ctx.strokeStyle = FENCE_PICKET_SEAM;
    ctx.lineWidth = 0.8 * invScale;
    ctx.beginPath();
    for (let i = 0; i < pickets.length; i++) {
      const pk = pickets[i];
      ctx.moveTo(pk.x, pk.yBottom);
      ctx.lineTo(pk.x, pk.yTop);
    }
    ctx.stroke();
  }

  // 5. Crisp inner ridge separating top rail from vertical plank wall
  ctx.strokeStyle = FENCE_RIDGE_SEAM;
  ctx.lineWidth = 0.7 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tLeft.x, p.tLeft.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.stroke();

  // 6. Stylized dark wood outer contour (~1.1px)
  ctx.strokeStyle = FENCE_OUTLINE;
  ctx.lineWidth = 1.1 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.stroke();
}

function drawFencePost3D(
  ctx: CanvasRenderingContext2D,
  post: FencePost3D,
  invScale: number
) {
  const { prism: p } = post;

  // 1. Left face (along u)
  ctx.fillStyle = FENCE_COLOR_U;
  ctx.beginPath();
  ctx.moveTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // 2. Right face (along v)
  ctx.fillStyle = FENCE_COLOR_V;
  ctx.beginPath();
  ctx.moveTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.closePath();
  ctx.fill();

  // 3. Brighter wooden cap
  ctx.fillStyle = FENCE_COLOR_TOP;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // 4. Subtle front top ridge & vertical corner crease
  ctx.strokeStyle = FENCE_RIDGE_SEAM;
  ctx.lineWidth = 0.75 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tLeft.x, p.tLeft.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.moveTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.stroke();

  // 5. Crisp dark wood outer contour
  ctx.strokeStyle = FENCE_OUTLINE;
  ctx.lineWidth = 1.15 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.stroke();
}

export function disposeBuildingSpriteCache(cache: BuildingSpriteCache | null) {
  if (!cache) return;
  disposeAtlasSheets(cache.sheets);
  cache.sheets.length = 0;
  cache.sprites.clear();
}

export function disposeFenceSpriteCache(cache: FenceSpriteCache | null) {
  if (!cache) return;
  disposeAtlasSheets(cache.sheets);
  cache.sheets.length = 0;
  cache.segments.clear();
  cache.cornerPost = null;
  cache.gatePost = null;
}

export function disposeSceneSpriteAtlas(atlas: SceneSpriteAtlas | null) {
  if (!atlas) return;
  disposeAtlasSheets(atlas.sheets);
  atlas.sheets.length = 0;
  atlas.buildings.sheets.length = 0;
  atlas.buildings.sprites.clear();
  atlas.fences.sheets.length = 0;
  atlas.fences.segments.clear();
  atlas.fences.cornerPost = null;
  atlas.fences.gatePost = null;
  atlas.urbanProps.clear();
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

  // Subtle roof edge highlight
  if (colors.ridge !== 'none') {
    ctx.strokeStyle = colors.ridge ?? 'rgba(255, 255, 255, 0.32)';
    ctx.lineWidth = 0.95 * invScale;
    ctx.beginPath();
    ctx.moveTo(tLeft.x, tLeft.y);
    ctx.lineTo(tFront.x, tFront.y);
    ctx.lineTo(tRight.x, tRight.y);
    ctx.stroke();
  }

  // Front vertical crease
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.26)';
  ctx.lineWidth = 0.9 * invScale;
  ctx.beginPath();
  ctx.moveTo(tFront.x, tFront.y);
  ctx.lineTo(bFront.x, bFront.y);
  ctx.stroke();

  // Outer silhouette ink contour
  ctx.strokeStyle = colors.outline ?? 'rgba(15, 23, 42, 0.52)';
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

  return { bBack, bLeft, bRight, bFront, tBack, tLeft, tRight, tFront };
}

/**
 * Dedicated 3D isometric vector renderer for the Mechanic Garage (`b_mechanic_garage`).
 * Industrial steel-graphite service hall with orange-graphite fascia accent, two wide
 * roll-up service bay doors facing ul. Lipowa, side workshop windows, and roof skylights.
 */
function drawMechanicGarage3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  invScale: number
) {
  const wallH = Math.max(20, b.height - 3);
  const { uMin, uMax, vMin, vMax } = b;

  // 1. Main steel-graphite industrial workshop prism
  drawIsoBox(
    ctx,
    uMin,
    uMax,
    vMin,
    vMax,
    0,
    wallH,
    {
      roof: '#3b4453',
      leftWall: '#5b6575',
      rightWall: '#434c5a',
      outline: 'rgba(15, 23, 42, 0.58)',
    },
    invScale,
    1.15
  );

  // 2. Signature orange-graphite upper accent fascia stripe on both visible walls
  const bandZ0 = wallH - 5.2;
  const bandZ1 = wallH - 1.6;
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin, vMin, bandZ0),
      isoPtZ(uMax, vMin, bandZ0),
      isoPtZ(uMax, vMin, bandZ1),
      isoPtZ(uMin, vMin, bandZ1),
    ],
    '#f97316'
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMax, vMin, bandZ0),
      isoPtZ(uMax, vMax, bandZ0),
      isoPtZ(uMax, vMax, bandZ1),
      isoPtZ(uMax, vMin, bandZ1),
    ],
    '#ea580c'
  );
  // Crisp graphite pinstripe below orange fascia
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.0 * invScale;
  ctx.beginPath();
  const sL = isoPtZ(uMin, vMin, bandZ0);
  const sF = isoPtZ(uMax, vMin, bandZ0);
  const sR = isoPtZ(uMax, vMax, bandZ0);
  ctx.moveTo(sL.x, sL.y);
  ctx.lineTo(sF.x, sF.y);
  ctx.lineTo(sR.x, sR.y);
  ctx.stroke();

  // 3. Two wide industrial roll-up service bay doors on SE-facing right wall (u = uMax, facing ul. Lipowa)
  const vSpan = vMax - vMin;
  const bayHalfV = vSpan * 0.5;
  const doorH = Math.min(16.5, bandZ0 - 2.2);
  for (let i = 0; i < 2; i++) {
    const dv0 = vMin + i * bayHalfV + 9;
    const dv1 = vMin + (i + 1) * bayHalfV - 9;
    // Recessed dark frame
    drawIsoQuad(
      ctx,
      [
        isoPtZ(uMax, dv0 - 1.4, 0),
        isoPtZ(uMax, dv1 + 1.4, 0),
        isoPtZ(uMax, dv1 + 1.4, doorH + 1.4),
        isoPtZ(uMax, dv0 - 1.4, doorH + 1.4),
      ],
      '#1e293b'
    );
    // Light corrugated aluminum roll-up shutter
    drawIsoQuad(
      ctx,
      [
        isoPtZ(uMax, dv0, 0.4),
        isoPtZ(uMax, dv1, 0.4),
        isoPtZ(uMax, dv1, doorH),
        isoPtZ(uMax, dv0, doorH),
      ],
      '#cbd5e1',
      '#334155',
      0.85 * invScale
    );
    // Horizontal shutter slats
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
    ctx.lineWidth = 0.75 * invScale;
    ctx.beginPath();
    for (let z = 3.2; z < doorH - 1; z += 2.8) {
      const a = isoPtZ(uMax, dv0, z);
      const c = isoPtZ(uMax, dv1, z);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
    // Subtle dark rubber bottom seal + warm amber bay lamp above each bay door
    drawIsoQuad(
      ctx,
      [
        isoPtZ(uMax, dv0, 0.4),
        isoPtZ(uMax, dv1, 0.4),
        isoPtZ(uMax, dv1, 2.0),
        isoPtZ(uMax, dv0, 2.0),
      ],
      '#334155'
    );
    const lamp = isoPtZ(uMax, (dv0 + dv1) * 0.5, doorH + 2.6);
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 1.55, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Side workshop windows & personnel office door on SW-facing left wall (v = vMin)
  const uSpan = uMax - uMin;
  // Glazed workshop window strip
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin + 8, vMin, 10),
      isoPtZ(uMin + uSpan * 0.58, vMin, 10),
      isoPtZ(uMin + uSpan * 0.58, vMin, 16.5),
      isoPtZ(uMin + 8, vMin, 16.5),
    ],
    '#7dd3fc',
    '#1e293b',
    0.95 * invScale
  );
  // Window mullion divider
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.9 * invScale;
  ctx.beginPath();
  const wmU = uMin + 8 + (uSpan * 0.58 - 8) * 0.5;
  const wmB = isoPtZ(wmU, vMin, 10);
  const wmT = isoPtZ(wmU, vMin, 16.5);
  ctx.moveTo(wmB.x, wmB.y);
  ctx.lineTo(wmT.x, wmT.y);
  ctx.stroke();

  // Office side door
  const pDoorU0 = uMax - 18;
  const pDoorU1 = uMax - 8;
  drawIsoQuad(
    ctx,
    [
      isoPtZ(pDoorU0, vMin, 0.5),
      isoPtZ(pDoorU1, vMin, 0.5),
      isoPtZ(pDoorU1, vMin, 12.5),
      isoPtZ(pDoorU0, vMin, 12.5),
    ],
    '#334155',
    '#0f172a',
    0.9 * invScale
  );
  // Door glass pane
  drawIsoQuad(
    ctx,
    [
      isoPtZ(pDoorU0 + 1.8, vMin, 6.8),
      isoPtZ(pDoorU1 - 1.8, vMin, 6.8),
      isoPtZ(pDoorU1 - 1.8, vMin, 11.2),
      isoPtZ(pDoorU0 + 1.8, vMin, 11.2),
    ],
    '#93c5fd'
  );

  // 5. Roof inset deck + corrugated seams + two rooftop skylight vents (staying <= b.height)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin + 3.5, vMax - 3.5, wallH),
      isoPtZ(uMax - 3.5, vMax - 3.5, wallH),
      isoPtZ(uMax - 3.5, vMin + 3.5, wallH),
      isoPtZ(uMin + 3.5, vMin + 3.5, wallH),
    ],
    '#475569',
    'rgba(15, 23, 42, 0.35)',
    0.85 * invScale
  );

  // Two sleek industrial skylight boxes on the roof (z = wallH..b.height)
  const skyZTop = b.height - 0.3;
  drawIsoBox(
    ctx,
    uMin + 12,
    uMax - 12,
    vMin + 14,
    vMin + 30,
    wallH,
    skyZTop,
    { roof: '#93c5fd', leftWall: '#64748b', rightWall: '#475569', ridge: 'none' },
    invScale,
    0.85
  );
  drawIsoBox(
    ctx,
    uMin + 12,
    uMax - 12,
    vMax - 30,
    vMax - 14,
    wallH,
    skyZTop,
    { roof: '#93c5fd', leftWall: '#64748b', rightWall: '#475569', ridge: 'none' },
    invScale,
    0.85
  );

  // Crisp centered orange workshop emblem on the flat roof between skylights
  const emblemCenter = isoPtZ((uMin + uMax) * 0.5, (vMin + vMax) * 0.5, wallH + 0.2);
  ctx.save();
  ctx.translate(emblemCenter.x, emblemCenter.y);
  ctx.fillStyle = '#ea580c';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.0 * invScale;
  ctx.beginPath();
  ctx.ellipse(0, 0, 12.5, 6.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Stylized white wrench bar inside the roof badge
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.0 * invScale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-5.5, 1.8);
  ctx.lineTo(5.5, -1.8);
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(-5.8, 1.9, 2.2, 0, Math.PI * 2);
  ctx.arc(5.8, -1.9, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Dedicated 3D isometric vector renderer for Gas Stations (`b_gas_station_1`, `b_gas_station_2`).
 * Renders within the building's bounding prism:
 *  - Back glazed cashier/shop pavilion (lower height, behind canopy for zero occlusion)
 *  - Raised concrete fuel pump island with 2 fuel dispenser cabinets & 2 steel support pillars
 *  - Elevated illuminated overhead canopy with bold emerald-green & amber brand fascia
 */
function drawGasStation3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  invScale: number
) {
  const { uMin, uMax, vMin, vMax } = b;
  const uSpan = uMax - uMin;
  const vSpan = vMax - vMin;

  // 1. Back Cashier / Convenience Pavilion along vMax edge (drawn first — behind canopy)
  const shopVMin = vMax - Math.min(28, vSpan * 0.31);
  const shopUMin = uMin + 8;
  const shopUMax = uMax - 8;
  const shopH = 19;

  drawIsoBox(
    ctx,
    shopUMin,
    shopUMax,
    shopVMin,
    vMax,
    0,
    shopH,
    {
      roof: '#475569',
      leftWall: '#e2e8f0',
      rightWall: '#cbd5e1',
      outline: 'rgba(15, 23, 42, 0.56)',
    },
    invScale,
    1.05
  );

  // Emerald green accent fascia band around top of cashier pavilion
  drawIsoQuad(
    ctx,
    [
      isoPtZ(shopUMin, shopVMin, shopH - 3.6),
      isoPtZ(shopUMax, shopVMin, shopH - 3.6),
      isoPtZ(shopUMax, shopVMin, shopH - 0.6),
      isoPtZ(shopUMin, shopVMin, shopH - 0.6),
    ],
    '#10b981'
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(shopUMax, shopVMin, shopH - 3.6),
      isoPtZ(shopUMax, vMax, shopH - 3.6),
      isoPtZ(shopUMax, vMax, shopH - 0.6),
      isoPtZ(shopUMax, shopVMin, shopH - 0.6),
    ],
    '#059669'
  );

  // Wide glazed panoramic storefront windows on cashier front wall (v = shopVMin)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(shopUMin + 5, shopVMin, 3.2),
      isoPtZ(shopUMax - 5, shopVMin, 3.2),
      isoPtZ(shopUMax - 5, shopVMin, 12.8),
      isoPtZ(shopUMin + 5, shopVMin, 12.8),
    ],
    '#7dd3fc',
    '#1e293b',
    0.85 * invScale
  );
  // Central sliding glass door frame
  const shopMidU = (shopUMin + shopUMax) * 0.5;
  drawIsoQuad(
    ctx,
    [
      isoPtZ(shopMidU - 7, shopVMin, 0.6),
      isoPtZ(shopMidU + 7, shopVMin, 0.6),
      isoPtZ(shopMidU + 7, shopVMin, 12.8),
      isoPtZ(shopMidU - 7, shopVMin, 12.8),
    ],
    '#bae6fd',
    '#1e293b',
    0.9 * invScale
  );

  // 2. Fuel Pump Island + 2 Fuel Dispensers + 2 Steel Canopy Pillars under the canopy
  const canopyVMax = Math.min(shopVMin - 6, vMin + vSpan * 0.58);
  const islandMidV = (vMin + canopyVMax) * 0.5;
  const islandVMin = islandMidV - 5.5;
  const islandVMax = islandMidV + 5.5;
  const islandUMin = uMin + 12;
  const islandUMax = uMax - 12;

  // Raised concrete pump island curb
  drawIsoBox(
    ctx,
    islandUMin,
    islandUMax,
    islandVMin,
    islandVMax,
    0,
    2.4,
    {
      roof: '#e2e8f0',
      leftWall: '#94a3b8',
      rightWall: '#64748b',
      ridge: 'none',
    },
    invScale,
    0.85
  );

  // Canopy underside height
  const canopyZ0 = Math.max(19, b.height - 7.5);
  const canopyZ1 = b.height;

  // Draw pillars & fuel dispensers in strict back-to-front order (increasing u)
  const p1U0 = islandUMin + 3;
  const p1U1 = p1U0 + 4.4;
  const d1U0 = uMin + uSpan * 0.31;
  const d1U1 = d1U0 + 10.5;
  const d2U0 = uMin + uSpan * 0.58;
  const d2U1 = d2U0 + 10.5;
  const p2U1 = islandUMax - 3;
  const p2U0 = p2U1 - 4.4;

  // Back-left canopy support pillar
  drawIsoBox(
    ctx,
    p1U0,
    p1U1,
    islandMidV - 2.2,
    islandMidV + 2.2,
    2.4,
    canopyZ0 + 0.6,
    { roof: '#475569', leftWall: '#475569', rightWall: '#334155', ridge: 'none' },
    invScale,
    0.85
  );

  // Fuel Dispenser #1 & #2
  for (const [du0, du1] of [
    [d1U0, d1U1],
    [d2U0, d2U1],
  ]) {
    drawIsoBox(
      ctx,
      du0,
      du1,
      islandMidV - 3.2,
      islandMidV + 3.2,
      2.4,
      12.4,
      {
        roof: '#10b981',
        leftWall: '#f8fafc',
        rightWall: '#e2e8f0',
        outline: '#1e293b',
        ridge: 'none',
      },
      invScale,
      0.85
    );
    // Dark digital display panel on left face
    drawIsoQuad(
      ctx,
      [
        isoPtZ(du0 + 1.8, islandMidV - 3.2, 7.6),
        isoPtZ(du1 - 1.8, islandMidV - 3.2, 7.6),
        isoPtZ(du1 - 1.8, islandMidV - 3.2, 10.8),
        isoPtZ(du0 + 1.8, islandMidV - 3.2, 10.8),
      ],
      '#0f172a'
    );
    // Subtle emerald base stripe
    drawIsoQuad(
      ctx,
      [
        isoPtZ(du0 + 0.5, islandMidV - 3.2, 2.8),
        isoPtZ(du1 - 0.5, islandMidV - 3.2, 2.8),
        isoPtZ(du1 - 0.5, islandMidV - 3.2, 5.2),
        isoPtZ(du0 + 0.5, islandMidV - 3.2, 5.2),
      ],
      '#059669'
    );
  }

  // Front-right canopy support pillar
  drawIsoBox(
    ctx,
    p2U0,
    p2U1,
    islandMidV - 2.2,
    islandMidV + 2.2,
    2.4,
    canopyZ0 + 0.6,
    { roof: '#475569', leftWall: '#475569', rightWall: '#334155', ridge: 'none' },
    invScale,
    0.85
  );

  // 3. Elevated Overhead Canopy Deck (z = canopyZ0..canopyZ1)
  drawIsoBox(
    ctx,
    uMin,
    uMax,
    vMin,
    canopyVMax,
    canopyZ0,
    canopyZ1,
    {
      roof: '#f1f5f9',
      leftWall: '#059669',
      rightWall: '#047857',
      outline: 'rgba(15, 23, 42, 0.62)',
      ridge: 'rgba(255, 255, 255, 0.65)',
    },
    invScale,
    1.15
  );

  // Crisp bright amber-gold accent pinstripe wrapping the visible SW & SE canopy fascia
  const stripeZ0 = canopyZ0 + 1.2;
  const stripeZ1 = canopyZ0 + 3.0;
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin, vMin, stripeZ0),
      isoPtZ(uMax, vMin, stripeZ0),
      isoPtZ(uMax, vMin, stripeZ1),
      isoPtZ(uMin, vMin, stripeZ1),
    ],
    '#f59e0b'
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMax, vMin, stripeZ0),
      isoPtZ(uMax, canopyVMax, stripeZ0),
      isoPtZ(uMax, canopyVMax, stripeZ1),
      isoPtZ(uMax, vMin, stripeZ1),
    ],
    '#d97706'
  );

  // Clean recessed roof panel & emerald brand stripe across top of canopy
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin + 4, canopyVMax - 4, canopyZ1),
      isoPtZ(uMax - 4, canopyVMax - 4, canopyZ1),
      isoPtZ(uMax - 4, vMin + 4, canopyZ1),
      isoPtZ(uMin + 4, vMin + 4, canopyZ1),
    ],
    '#e2e8f0',
    'rgba(100, 116, 139, 0.35)',
    0.8 * invScale
  );
  // Brand green stripe & circular fuel drop badge on canopy roof
  drawIsoQuad(
    ctx,
    [
      isoPtZ(uMin + 5, islandMidV + 4.5, canopyZ1),
      isoPtZ(uMax - 5, islandMidV + 4.5, canopyZ1),
      isoPtZ(uMax - 5, islandMidV - 4.5, canopyZ1),
      isoPtZ(uMin + 5, islandMidV - 4.5, canopyZ1),
    ],
    '#10b981'
  );
  const badgeCenter = isoPtZ((uMin + uMax) * 0.5, islandMidV, canopyZ1 + 0.1);
  ctx.save();
  ctx.translate(badgeCenter.x, badgeCenter.y);
  ctx.fillStyle = '#fef08a';
  ctx.strokeStyle = '#047857';
  ctx.lineWidth = 1.0 * invScale;
  ctx.beginPath();
  ctx.ellipse(0, 0, 9.5, 4.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * Vector rasterizer for a single 3D isometric building volume (walls, roof, architectural edges).
 * Used once per unique building archetype during atlas baking (and as fallback without an atlas).
 */
function drawBuilding3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  if (isBaseWarehouseBuilding(b)) {
    drawBaseWarehouse3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'mechanik') {
    drawMechanicGarage3DVector(ctx, b, invScale);
    return;
  }
  if (b.typ === 'stacja_paliw') {
    drawGasStation3DVector(ctx, b, invScale);
    return;
  }
  if (b.typ === 'garaz') {
    drawResidentialGarage3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'dom') {
    drawSingleFamilyHouse3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'szkola_podstawowa') {
    drawElementarySchool3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'liceum') {
    drawHighSchool3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'kawiarnia') {
    drawCafe3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'przychodnia') {
    drawClinic3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'dworzec') {
    drawBusStation3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'blok_maly' || b.typ === 'blok_sredni' || b.typ === 'blok_wysoki') {
    drawApartmentBlock3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'sklep') {
    drawMarket3DVector(ctx, b, p, invScale);
    return;
  }
  if (b.typ === 'kiosk') {
    if (b.height >= 21) {
      drawServicePavilion3DVector(ctx, b, p, invScale);
    } else {
      drawSmallKiosk3DVector(ctx, b, p, invScale);
    }
    return;
  }

  const palette = getBuildingPalette(b.typ, b.colorVariant);

  // 1. Left wall (SW-facing, mid-lit)
  ctx.fillStyle = palette.leftWall;
  ctx.beginPath();
  ctx.moveTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // 2. Right wall (SE-facing, darker shadow side for crisp 3D volume)
  ctx.fillStyle = palette.rightWall;
  ctx.beginPath();
  ctx.moveTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.closePath();
  ctx.fill();

  // 3. Roof top face (brightest surface)
  ctx.fillStyle = palette.roof;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  // Subtle roof edge highlight + crisp architectural ridge crease
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 1.15 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tLeft.x, p.tLeft.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.stroke();

  // Vertical corner seam between left and right walls
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 1.05 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.stroke();

  // Clean outer silhouette hairline so wall-to-wall touching blocks separate crisply
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.44)';
  ctx.lineWidth = 1.1 * invScale;
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.stroke();
}

/**
 * Detailed cartoon-style 3D vector renderer for residential garages (`typ: 'garaz'`).
 * Supports standard 1x single/row bays and larger 1.5x double/workshop garages with:
 *  - 8 deterministic style variants (plaster, brick, modern graphite, galvanized/olive sheet metal)
 *  - 3 roof types (flat parapet with roof vent, sloped corrugated metal, low gable for large 1.5x garages)
 *  - Street-oriented varied garage doors (modern sectional with lites, ribbed tilt-up, vintage double-leaf,
 *    and wide double / twin doors + side service door + lamp on 1.5x garages)
 *  - Side/rear details (base plinth, corner downspout, high glass-block vent window, aging patches)
 *  - Colorful cartoon isometric "throw-up" graffiti on blank doorless walls of variants 2, 5, and 7.
 */
function drawResidentialGarage3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const variant = Math.abs(b.colorVariant) % 8;
  const palette = getBuildingPalette(b.typ, variant);
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const midU = (u0 + u1) * 0.5;
  const midV = (v0 + v1) * 0.5;
  const ink = '#1e293b';

  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  const frontOnRight =
    b.streetSide === 'uMax' || b.streetSide === 'uMin'
      ? true
      : b.streetSide === 'vMin' || b.streetSide === 'vMax'
        ? false
        : lenV > lenU;
  const hasVisibleDoorWall = b.streetSide === 'vMin' || b.streetSide === 'uMax';
  const doorOnRight = b.streetSide === 'uMax';
  const frontLen = frontOnRight ? lenV : lenU;
  const isLargeGarage = frontLen >= 23;

  const isSheetMetal = variant === 4 || variant === 5;
  const isOlderGarage = variant === 2 || variant === 6;
  const hasGraffiti = variant === 2 || variant === 5 || variant === 7;

  const wallPt = (onRight: boolean, f: number, z: number, out = 0) =>
    onRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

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

  // 1. Main sunlit SW left wall & shaded SE right wall with crisp cartoon ink outline
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], palette.leftWall, ink, 1.05 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], palette.rightWall, ink, 1.05 * invScale);

  // Subtle base plinth along both visible walls
  const plinthH = 2.3;
  const plinthL = isOlderGarage ? '#78716c' : variant === 3 || variant === 7 ? '#475569' : '#7b8794';
  const plinthR = isOlderGarage ? '#57534e' : variant === 3 || variant === 7 ? '#334155' : '#5b6774';
  drawWallQuad(false, 0, 1, 0, plinthH, plinthL, ink, 0.75);
  drawWallQuad(true, 0, 1, 0, plinthH, plinthR, ink, 0.75);

  // Sheet-metal vertical wall ribs on metal garages (variants 4 & 5)
  if (isSheetMetal) {
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 0.6 * invScale;
    ctx.beginPath();
    for (const onRight of [false, true]) {
      const ribCount = Math.max(5, Math.round((onRight ? lenV : lenU) / 3.2));
      for (let i = 1; i < ribCount; i++) {
        const f = i / ribCount;
        const bPt = wallPt(onRight, f, plinthH);
        const tPt = wallPt(onRight, f, h);
        ctx.moveTo(bPt.x, bPt.y);
        ctx.lineTo(tPt.x, tPt.y);
      }
    }
    ctx.stroke();
  }

  // Subtle aging plaster patch & corner brick hint on older variants (2 & 6)
  if (isOlderGarage) {
    drawWallQuad(
      false,
      0.08,
      0.28,
      plinthH + 0.8,
      plinthH + 4.4,
      variant === 2 ? 'rgba(154, 126, 92, 0.32)' : 'rgba(148, 88, 70, 0.28)'
    );
    drawWallQuad(
      true,
      0.66,
      0.88,
      plinthH + 1.2,
      plinthH + 4.6,
      variant === 2 ? 'rgba(130, 106, 76, 0.34)' : 'rgba(128, 74, 58, 0.30)'
    );
  }

  // 2. Garage door(s), optional service door & overhead lamp — strictly on visible street wall (vMin or uMax)
  const drawSingleGarageDoor = (
    onRight: boolean,
    f0: number,
    f1: number,
    zTop: number,
    doorStyle: 'modern_sectional' | 'ribbed_tilt' | 'vintage_double',
    overrideColors?: { fillL: string; fillR: string; lites?: boolean }
  ) => {
    const z0 = 0.5;
    const fillL =
      overrideColors?.fillL ??
      (doorStyle === 'modern_sectional'
        ? variant === 0
          ? '#f1f5f9'
          : '#3b485b'
        : doorStyle === 'ribbed_tilt'
          ? variant === 1
            ? '#ddd8ce'
            : variant === 4
              ? '#cbd5e1'
              : '#a7b29c'
          : variant === 2
            ? '#527885'
            : '#44694f');
    const fillR =
      overrideColors?.fillR ??
      (doorStyle === 'modern_sectional'
        ? variant === 0
          ? '#d6dee8'
          : '#263141'
        : doorStyle === 'ribbed_tilt'
          ? variant === 1
            ? '#bfb9ad'
            : variant === 4
              ? '#9fb0c4'
              : '#87937d'
          : variant === 2
            ? '#3c5b66'
            : '#314e3a');

    // Recessed frame shadow
    drawWallQuad(onRight, f0 - 0.025, f1 + 0.025, z0, zTop + 0.6, '#334155', ink, 0.85);
    // Main door leaf
    drawWallQuad(onRight, f0, f1, z0, zTop, onRight ? fillR : fillL, ink, 0.9);

    if (doorStyle === 'modern_sectional') {
      // Horizontal sectional panel lines
      ctx.strokeStyle = variant === 0 ? 'rgba(30, 41, 59, 0.36)' : 'rgba(248, 250, 252, 0.2)';
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      for (let row = 1; row <= 3; row++) {
        const z = z0 + ((zTop - z0) * row) / 4;
        const a = wallPt(onRight, f0, z);
        const c = wallPt(onRight, f1, z);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();

      // Neat top row of small frosted sky-blue transom lites
      if (overrideColors?.lites !== false) {
        const liteCount = f1 - f0 > 0.5 ? 4 : 3;
        const liteZ0 = zTop - 3.0;
        const liteZ1 = zTop - 1.1;
        const span = f1 - f0;
        for (let i = 0; i < liteCount; i++) {
          const lf0 = f0 + span * (0.08 + (i / liteCount) * 0.84);
          const lf1 = lf0 + span * ((0.84 / liteCount) * 0.72);
          drawWallQuad(
            onRight,
            lf0,
            lf1,
            liteZ0,
            liteZ1,
            onRight ? '#7dd3fc' : '#bae6fd',
            ink,
            0.65
          );
        }
      }
    } else if (doorStyle === 'ribbed_tilt') {
      // Vertical corrugated fluting + centered T-handle + subtle bottom scuff strip
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.34)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      const flutes = Math.max(4, Math.round((f1 - f0) * 10));
      for (let i = 1; i < flutes; i++) {
        const f = f0 + ((f1 - f0) * i) / flutes;
        const a = wallPt(onRight, f, z0 + 0.3);
        const c = wallPt(onRight, f, zTop - 0.3);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();
      // Subtle lower weather scuff bar
      drawWallQuad(onRight, f0, f1, z0, z0 + 1.4, 'rgba(30, 41, 59, 0.2)');
      // Horizontal T-handle
      const fMid = (f0 + f1) * 0.5;
      const hA = wallPt(onRight, fMid - 0.04, z0 + (zTop - z0) * 0.28);
      const hB = wallPt(onRight, fMid + 0.04, z0 + (zTop - z0) * 0.28);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2 * invScale;
      ctx.beginPath();
      ctx.moveTo(hA.x, hA.y);
      ctx.lineTo(hB.x, hB.y);
      ctx.stroke();
    } else {
      // Vintage double-leaf swinging doors with center seam, strap hinges, handles & bottom wear
      const fMid = (f0 + f1) * 0.5;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.95 * invScale;
      ctx.beginPath();
      const mb = wallPt(onRight, fMid, z0);
      const mt = wallPt(onRight, fMid, zTop);
      ctx.moveTo(mb.x, mb.y);
      ctx.lineTo(mt.x, mt.y);
      ctx.stroke();

      // Subtle dark strap hinges & lower scuff
      drawWallQuad(onRight, f0, f1, z0, z0 + 1.6, 'rgba(24, 24, 27, 0.22)');
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      for (const hz of [z0 + (zTop - z0) * 0.24, z0 + (zTop - z0) * 0.76]) {
        const l0 = wallPt(onRight, f0, hz);
        const l1 = wallPt(onRight, f0 + (f1 - f0) * 0.14, hz);
        const r0 = wallPt(onRight, f1 - (f1 - f0) * 0.14, hz);
        const r1 = wallPt(onRight, f1, hz);
        ctx.moveTo(l0.x, l0.y);
        ctx.lineTo(l1.x, l1.y);
        ctx.moveTo(r0.x, r0.y);
        ctx.lineTo(r1.x, r1.y);
      }
      ctx.stroke();

      // Twin door handles
      const handleZ = z0 + (zTop - z0) * 0.48;
      ctx.fillStyle = '#e2e8f0';
      for (const hf of [fMid - 0.035, fMid + 0.035]) {
        const hp = wallPt(onRight, hf, handleZ, 0.1);
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  const drawWallLamp = (onRight: boolean, fCenter: number, z: number) => {
    const lp = wallPt(onRight, fCenter, z, 0.35);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(lp.x, lp.y, 1.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(lp.x, lp.y + 0.3, 0.95, 0, Math.PI * 2);
    ctx.fill();
  };

  if (hasVisibleDoorWall) {
    const doorStyle: 'modern_sectional' | 'ribbed_tilt' | 'vintage_double' =
      variant === 0 || variant === 3 || variant === 7
        ? 'modern_sectional'
        : variant === 1 || variant === 4 || variant === 5
          ? 'ribbed_tilt'
          : 'vintage_double';
    const doorTop = Math.min(h - 3.6, h * 0.74);

    if (isLargeGarage) {
      if (variant % 2 === 0) {
        // 1.5x twin garage doors side by side + central overhead lamp
        drawSingleGarageDoor(doorOnRight, 0.08, 0.45, doorTop, doorStyle);
        drawSingleGarageDoor(doorOnRight, 0.55, 0.92, doorTop, doorStyle);
        drawWallLamp(doorOnRight, 0.5, doorTop + 1.6);
      } else {
        // 1.5x wide double sectional door + separate side technical/service door + lamp
        drawSingleGarageDoor(doorOnRight, 0.07, 0.67, doorTop, 'modern_sectional');
        // Side pedestrian/service door
        const svcTop = doorTop - 0.8;
        drawWallQuad(
          doorOnRight,
          0.74,
          0.91,
          0.5,
          svcTop,
          doorOnRight ? '#334155' : '#475569',
          ink,
          0.85
        );
        const hPt = wallPt(doorOnRight, 0.78, svcTop * 0.5, 0.1);
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(hPt.x, hPt.y, 0.75, 0, Math.PI * 2);
        ctx.fill();
        drawWallLamp(doorOnRight, 0.37, doorTop + 1.6);
      }
    } else {
      // Standard 1x garage door
      drawSingleGarageDoor(doorOnRight, 0.14, 0.86, doorTop, doorStyle);
      if (doorStyle === 'modern_sectional') {
        drawWallLamp(doorOnRight, 0.5, doorTop + 1.5);
      }
    }
  }

  // 3. Side & rear wall details: high ventilation glass-block window (luksfery) + cartoon graffiti
  const drawVentWindow = (onRight: boolean, f0: number, f1: number) => {
    const vz0 = Math.max(plinthH + 5.5, h - 6.8);
    const vz1 = h - 3.0;
    if (vz1 <= vz0 + 1.4) return;
    drawWallQuad(onRight, f0, f1, vz0, vz1, onRight ? '#7dd3fc' : '#bae6fd', ink, 0.8);
    // Crisp glass-block / louver vertical bars
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
    ctx.lineWidth = 0.6 * invScale;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const f = f0 + ((f1 - f0) * i) / 4;
      const a = wallPt(onRight, f, vz0);
      const c = wallPt(onRight, f, vz1);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
  };

  const drawCartoonGraffiti = (onRight: boolean) => {
    const pal =
      variant === 2
        ? { c1: '#06b6d4', c2: '#f97316', c3: '#f8fafc', tag: '#fbbf24' }
        : variant === 5
          ? { c1: '#8b5cf6', c2: '#facc15', c3: '#f472b6', tag: '#38bdf8' }
          : { c1: '#22c55e', c2: '#f43f5e', c3: '#38bdf8', tag: '#fef08a' };

    const f0 = 0.14;
    const f1 = 0.86;
    const z0 = plinthH + 1.4;
    const z1 = Math.min(h - 3.2, plinthH + 13.5);
    if (z1 <= z0 + 4.5) return;

    const O = wallPt(onRight, f0, z0);
    const P1 = wallPt(onRight, f1, z0);
    const P2 = wallPt(onRight, f0, z1);
    const ux = P1.x - O.x;
    const uy = P1.y - O.y;
    const vx = P2.x - O.x;
    const vy = P2.y - O.y;

    ctx.save();
    ctx.transform(ux, uy, vx, vy, O.x, O.y);

    // 1. Soft dark drop-shadow behind cartoon bubble throw-up
    ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
    for (const [cx, cy, rx, ry] of [
      [0.24, 0.50, 0.19, 0.29],
      [0.50, 0.56, 0.21, 0.33],
      [0.77, 0.48, 0.18, 0.28],
    ] as const) {
      ctx.beginPath();
      ctx.ellipse(cx + 0.035, cy - 0.045, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Main vibrant bubble throw-up puffs with bold comic outline
    const bubbles: ReadonlyArray<{ cx: number; cy: number; rx: number; ry: number; fill: string }> =
      [
        { cx: 0.23, cy: 0.52, rx: 0.185, ry: 0.28, fill: pal.c1 },
        { cx: 0.76, cy: 0.50, rx: 0.175, ry: 0.27, fill: pal.c2 },
        { cx: 0.49, cy: 0.58, rx: 0.21, ry: 0.32, fill: pal.c3 },
      ];

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.042;
    for (const bbl of bubbles) {
      ctx.fillStyle = bbl.fill;
      ctx.beginPath();
      ctx.ellipse(bbl.cx, bbl.cy, bbl.rx, bbl.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Contrasting inner belly accent on center bubble
    ctx.fillStyle = pal.c1;
    ctx.beginPath();
    ctx.ellipse(0.49, 0.49, 0.125, 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.028;
    ctx.stroke();

    // Crisp white cartoon glossy shine arcs on upper-left of bubbles
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.lineWidth = 0.032;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0.21, 0.58, 0.09, Math.PI * 0.45, Math.PI * 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0.47, 0.66, 0.10, Math.PI * 0.45, Math.PI * 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0.74, 0.56, 0.08, Math.PI * 0.45, Math.PI * 0.95);
    ctx.stroke();

    // Stylized colorful underline swoosh / tag flourish beneath throw-up
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.055;
    ctx.beginPath();
    ctx.moveTo(0.12, 0.18);
    ctx.quadraticCurveTo(0.48, 0.28, 0.86, 0.16);
    ctx.stroke();
    ctx.strokeStyle = pal.tag;
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    ctx.moveTo(0.12, 0.18);
    ctx.quadraticCurveTo(0.48, 0.28, 0.86, 0.16);
    ctx.stroke();

    ctx.restore();
  };

  if (hasVisibleDoorWall) {
    const blankSideOnRight = !doorOnRight;
    if (hasGraffiti) {
      drawCartoonGraffiti(blankSideOnRight);
    } else {
      drawVentWindow(blankSideOnRight, 0.26, 0.74);
    }
  } else {
    // Street is on rear hidden wall (uMin/vMax): both visible walls are doorless
    if (hasGraffiti) {
      drawCartoonGraffiti(frontOnRight);
      drawVentWindow(!frontOnRight, 0.26, 0.74);
    } else {
      drawVentWindow(frontOnRight, 0.24, 0.76);
      drawVentWindow(!frontOnRight, 0.28, 0.72);
    }
  }

  // Subtle corner rainwater downspout (rynna) along outer side edge
  const gutterOnRight = hasVisibleDoorWall ? !doorOnRight : !frontOnRight;
  const gF = gutterOnRight ? 0.95 : 0.05;
  const gBot = wallPt(gutterOnRight, gF, 0.4, 0.15);
  const gTop = wallPt(gutterOnRight, gF, h, 0.15);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.35 * invScale;
  ctx.beginPath();
  ctx.moveTo(gBot.x, gBot.y);
  ctx.lineTo(gTop.x, gTop.y);
  ctx.stroke();

  // 4. Varied Garage Roof Types:
  //    - Low gable roof for larger 1.5x garages on classic/older variants (0, 1, 2, 6)
  //    - Gently sloped mono-pitch corrugated metal roof for variants 1, 2, 4, 5
  //    - Flat roof with dark metal parapet coping & rooftop vent for variants 0, 3, 6, 7
  const useLowGable = isLargeGarage && (variant === 0 || variant === 1 || variant === 2 || variant === 6);
  const useMonoPitch = !useLowGable && (variant === 1 || variant === 2 || variant === 4 || variant === 5);

  if (useLowGable) {
    const ov = 1.0;
    const ridgeRise = 6.2;
    const eaveZ = h - 0.4;
    const peakZ = h + ridgeRise;
    const eBack = isoPtZ(u0 - ov, v1 + ov, eaveZ);
    const eLeft = isoPtZ(u0 - ov, v0 - ov, eaveZ);
    const eFront = isoPtZ(u1 + ov, v0 - ov, eaveZ);
    const eRight = isoPtZ(u1 + ov, v1 + ov, eaveZ);
    const slopeBright = variant === 1 ? '#c77254' : variant === 2 ? '#8c6550' : '#738399';
    const slopeDark = variant === 1 ? '#a3563c' : variant === 2 ? '#6b4a39' : '#4f5e73';

    if (!frontOnRight) {
      const gPeak = isoPtZ(u1, midV, peakZ);
      drawIsoQuad(ctx, [p.tFront, p.tRight, gPeak], palette.rightWall, ink, 0.95 * invScale);
      const r0 = isoPtZ(u0 - ov, midV, peakZ);
      const r1 = isoPtZ(u1 + ov, midV, peakZ);
      drawIsoQuad(ctx, [eBack, eRight, r1, r0], slopeDark, ink, 1.0 * invScale);
      drawIsoQuad(ctx, [eLeft, eFront, r1, r0], slopeBright, ink, 1.05 * invScale);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      for (let s = 1; s < 6; s++) {
        const a = lerp2(eLeft, eFront, s / 6);
        const c = lerp2(r0, r1, s / 6);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    } else {
      const gPeak = isoPtZ(midU, v0, peakZ);
      drawIsoQuad(ctx, [p.tLeft, p.tFront, gPeak], palette.leftWall, ink, 0.95 * invScale);
      const r0 = isoPtZ(midU, v0 - ov, peakZ);
      const r1 = isoPtZ(midU, v1 + ov, peakZ);
      drawIsoQuad(ctx, [eBack, eLeft, r0, r1], slopeBright, ink, 1.0 * invScale);
      drawIsoQuad(ctx, [eFront, eRight, r1, r0], slopeDark, ink, 1.05 * invScale);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.2)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      for (let s = 1; s < 6; s++) {
        const a = lerp2(eFront, eRight, s / 6);
        const c = lerp2(r0, r1, s / 6);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    }
  } else if (useMonoPitch) {
    // Gently sloped corrugated metal mono-pitch roof sloping away from streetSide
    const ov = 0.85;
    const zHigh = h + 2.4;
    const zLow = h + 0.3;
    const zAt = (uSide: 'min' | 'max', vSide: 'min' | 'max') => {
      if (b.streetSide === 'vMin') return vSide === 'min' ? zHigh : zLow;
      if (b.streetSide === 'vMax') return vSide === 'max' ? zHigh : zLow;
      if (b.streetSide === 'uMax') return uSide === 'max' ? zHigh : zLow;
      return uSide === 'min' ? zHigh : zLow;
    };

    const wTL = isoPtZ(u0, v0, zAt('min', 'min'));
    const wTF = isoPtZ(u1, v0, zAt('max', 'min'));
    const wTR = isoPtZ(u1, v1, zAt('max', 'max'));
    // Fill upper wall wedges cleanly under sloped roof so zero gap shows
    drawIsoQuad(ctx, [p.tLeft, p.tFront, wTF, wTL], palette.leftWall, ink, 0.85 * invScale);
    drawIsoQuad(ctx, [p.tFront, p.tRight, wTR, wTF], palette.rightWall, ink, 0.85 * invScale);

    const rB = isoPtZ(u0 - ov, v1 + ov, zAt('min', 'max'));
    const rR = isoPtZ(u1 + ov, v1 + ov, zAt('max', 'max'));
    const rF = isoPtZ(u1 + ov, v0 - ov, zAt('max', 'min'));
    const rL = isoPtZ(u0 - ov, v0 - ov, zAt('min', 'min'));
    drawIsoQuad(ctx, [rB, rR, rF, rL], palette.roof, ink, 1.05 * invScale);

    // Corrugated trapezoidal metal ribs running down the roof slope
    const slopeAlongV = b.streetSide === 'vMin' || b.streetSide === 'vMax';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.lineWidth = 0.7 * invScale;
    ctx.beginPath();
    const ribCount = Math.max(5, Math.round((slopeAlongV ? lenU : lenV) / 3.0));
    for (let i = 1; i < ribCount; i++) {
      const t = i / ribCount;
      const a = slopeAlongV ? lerp2(rL, rF, t) : lerp2(rF, rR, t);
      const c = slopeAlongV ? lerp2(rB, rR, t) : lerp2(rL, rB, t);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();

    // Subtle sunlit fascia edge highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = 0.85 * invScale;
    ctx.beginPath();
    ctx.moveTo(rL.x, rL.y);
    ctx.lineTo(rF.x, rF.y);
    ctx.lineTo(rR.x, rR.y);
    ctx.stroke();
  } else {
    // Flat roof with raised dark metal parapet trim, recessed felt/gravel deck & rooftop vent
    const paraH = h + 1.8;
    drawWallQuad(false, 0, 1, h, paraH, palette.leftWall, ink, 0.85);
    drawWallQuad(true, 0, 1, h, paraH, palette.rightWall, ink, 0.85);

    const ptB = isoPtZ(u0, v1, paraH);
    const ptR = isoPtZ(u1, v1, paraH);
    const ptF = isoPtZ(u1, v0, paraH);
    const ptL = isoPtZ(u0, v0, paraH);
    drawIsoQuad(ctx, [ptB, ptR, ptF, ptL], '#334155', ink, 1.05 * invScale);

    const pad = 1.8;
    const dkB = isoPtZ(u0 + pad, v1 - pad, paraH);
    const dkR = isoPtZ(u1 - pad, v1 - pad, paraH);
    const dkF = isoPtZ(u1 - pad, v0 + pad, paraH);
    const dkL = isoPtZ(u0 + pad, v0 + pad, paraH);
    drawIsoQuad(ctx, [dkB, dkR, dkF, dkL], palette.roof, ink, 0.75 * invScale);

    // Subtle recessed shadow along rear inner parapet edges
    const shD = 1.2;
    drawIsoQuad(
      ctx,
      [dkB, dkR, isoPtZ(u1 - pad, v1 - pad - shD, paraH), isoPtZ(u0 + pad + shD, v1 - pad - shD, paraH)],
      'rgba(15, 23, 42, 0.28)'
    );

    // Compact galvanized/dark rooftop exhaust vent (wywietrznik)
    const vU = u0 + lenU * 0.35;
    const vV = v1 - lenV * 0.35;
    drawIsoBox(
      ctx,
      vU - 1.6,
      vU + 1.6,
      vV - 1.6,
      vV + 1.6,
      paraH,
      paraH + 2.4,
      {
        roof: '#cbd5e1',
        leftWall: '#64748b',
        rightWall: '#475569',
        outline: ink,
        ridge: 'none',
      },
      invScale,
      0.75
    );
  }
}

export interface AnimatedGarageDoorWorldBounds {
  minX: number;
  minY: number;
  worldWidth: number;
  worldHeight: number;
}

/**
 * Computes the compact world-space bounding box covering a residential garage's visible street door wall
 * (`vMin` or `uMax`) so WebGL can cache the animated garage door overlay on a tiny ~36×28 sprite.
 */
export function computeAnimatedGarageDoorBounds(
  b: Building
): AnimatedGarageDoorWorldBounds | null {
  if (b.typ !== 'garaz') return null;
  if (b.streetSide !== 'vMin' && b.streetSide !== 'uMax') return null;

  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const doorOnRight = b.streetSide === 'uMax';
  const doorTop = Math.min(h - 3.6, h * 0.74) + 1.2;

  const p0 = doorOnRight ? isoPtZ(u1, v0, 0) : isoPtZ(u0, v0, 0);
  const p1 = doorOnRight ? isoPtZ(u1, v1, 0) : isoPtZ(u1, v0, 0);
  const p2 = doorOnRight ? isoPtZ(u1, v1, doorTop) : isoPtZ(u1, v0, doorTop);
  const p3 = doorOnRight ? isoPtZ(u1, v0, doorTop) : isoPtZ(u0, v0, doorTop);

  const pad = 4;
  const minX = Math.floor(Math.min(p0.x, p1.x, p2.x, p3.x) - pad);
  const maxX = Math.ceil(Math.max(p0.x, p1.x, p2.x, p3.x) + pad);
  const minY = Math.floor(Math.min(p0.y, p1.y, p2.y, p3.y) - pad);
  const maxY = Math.ceil(Math.max(p0.y, p1.y, p2.y, p3.y) + pad);

  return {
    minX,
    minY,
    worldWidth: Math.max(2, maxX - minX),
    worldHeight: Math.max(2, maxY - minY),
  };
}

/**
 * Renders ONLY the animated rising/closing garage door overlay (`openProgress` in `(0..1]`)
 * directly aligned over the static residential garage wall (`vMin` or `uMax`).
 * Zero cost for closed garages (`openProgress <= 0.001`).
 */
export function drawAnimatedGarageDoorOverlay(
  ctx: CanvasRenderingContext2D,
  b: Building,
  openProgress: number,
  invScale = 1
): void {
  if (b.typ !== 'garaz' || openProgress <= 0.001) return;
  if (b.streetSide !== 'vMin' && b.streetSide !== 'uMax') return;

  const t = openProgress >= 1 ? 1 : openProgress;
  const variant = Math.abs(b.colorVariant) % 8;
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const ink = '#1e293b';
  const doorOnRight = b.streetSide === 'uMax';
  const frontLen = doorOnRight ? lenV : lenU;
  const isLargeGarage = frontLen >= 23;
  const doorTop = Math.min(h - 3.6, h * 0.74);

  const doorStyle: 'modern_sectional' | 'ribbed_tilt' | 'vintage_double' =
    variant === 0 || variant === 3 || variant === 7
      ? 'modern_sectional'
      : variant === 1 || variant === 4 || variant === 5
        ? 'ribbed_tilt'
        : 'vintage_double';

  const wallPt = (onRight: boolean, f: number, z: number, out = 0) =>
    onRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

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

  const drawAnimatedSingleBay = (
    onRight: boolean,
    f0: number,
    f1: number,
    zTop: number,
    style: 'modern_sectional' | 'ribbed_tilt' | 'vintage_double'
  ) => {
    const z0 = 0.5;
    const doorH = Math.max(2, zTop - z0);
    const fillL =
      style === 'modern_sectional'
        ? variant === 0
          ? '#f1f5f9'
          : '#3b485b'
        : style === 'ribbed_tilt'
          ? variant === 1
            ? '#ddd8ce'
            : variant === 4
              ? '#cbd5e1'
              : '#a7b29c'
          : variant === 2
            ? '#527885'
            : '#44694f';
    const fillR =
      style === 'modern_sectional'
        ? variant === 0
          ? '#d6dee8'
          : '#263141'
        : style === 'ribbed_tilt'
          ? variant === 1
            ? '#bfb9ad'
            : variant === 4
              ? '#9fb0c4'
              : '#87937d'
          : variant === 2
            ? '#3c5b66'
            : '#314e3a';

    // 1. Outer recessed frame & deep dark garage interior opening
    drawWallQuad(onRight, f0 - 0.025, f1 + 0.025, z0, zTop + 0.6, '#334155', ink, 0.85);
    drawWallQuad(onRight, f0, f1, z0, zTop, '#090f1d', ink, 0.85);

    // Subtle interior concrete floor strip & recessed side jamb depth inside the dark bay
    const span = f1 - f0;
    const floorTop = Math.min(zTop, z0 + 2.3);
    drawWallQuad(onRight, f0, f1, z0, floorTop, onRight ? '#1e293b' : '#293548');
    drawWallQuad(onRight, f0, f0 + span * 0.09, z0, zTop, 'rgba(30, 41, 59, 0.52)');
    drawWallQuad(onRight, f1 - span * 0.09, f1, z0, zTop, 'rgba(15, 23, 42, 0.6)');

    // 2. Smoothly lifted door panel sliding upward into the header (leaving ~10% bottom lip at t=1)
    const bottomZ = z0 + doorH * t * 0.9;
    const visibleDoorH = zTop - bottomZ;
    if (visibleDoorH > 0.35) {
      drawWallQuad(onRight, f0, f1, bottomZ, zTop, onRight ? fillR : fillL, ink, 0.85);

      if (style === 'modern_sectional') {
        ctx.strokeStyle = variant === 0 ? 'rgba(30, 41, 59, 0.36)' : 'rgba(248, 250, 252, 0.2)';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        for (let row = 1; row <= 3; row++) {
          const z = bottomZ + (doorH * row) / 4;
          if (z <= bottomZ + 0.4 || z >= zTop - 0.4) continue;
          const a = wallPt(onRight, f0, z);
          const c = wallPt(onRight, f1, z);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
        }
        ctx.stroke();

        // Frosted transom lites rise out of sight as the door nears full open
        const liteZ0 = bottomZ + doorH - 3.0;
        const liteZ1 = bottomZ + doorH - 1.1;
        if (liteZ0 < zTop - 0.6) {
          const clampedZ1 = Math.min(zTop - 0.3, liteZ1);
          if (clampedZ1 - liteZ0 > 0.5) {
            const liteCount = span > 0.5 ? 4 : 3;
            for (let i = 0; i < liteCount; i++) {
              const lf0 = f0 + span * (0.08 + (i / liteCount) * 0.84);
              const lf1 = lf0 + span * ((0.84 / liteCount) * 0.72);
              drawWallQuad(
                onRight,
                lf0,
                lf1,
                liteZ0,
                clampedZ1,
                onRight ? '#7dd3fc' : '#bae6fd',
                ink,
                0.6
              );
            }
          }
        }
      } else if (style === 'ribbed_tilt') {
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.34)';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        const flutes = Math.max(4, Math.round(span * 10));
        for (let i = 1; i < flutes; i++) {
          const f = f0 + (span * i) / flutes;
          const a = wallPt(onRight, f, bottomZ + 0.25);
          const c = wallPt(onRight, f, zTop - 0.25);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
        }
        ctx.stroke();
        drawWallQuad(
          onRight,
          f0,
          f1,
          bottomZ,
          Math.min(zTop, bottomZ + 1.2),
          'rgba(30, 41, 59, 0.22)'
        );
      } else {
        const fMid = (f0 + f1) * 0.5;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 0.9 * invScale;
        ctx.beginPath();
        const mb = wallPt(onRight, fMid, bottomZ);
        const mt = wallPt(onRight, fMid, zTop);
        ctx.moveTo(mb.x, mb.y);
        ctx.lineTo(mt.x, mt.y);
        ctx.stroke();
      }

      // Crisp dark underside shadow lip along the lifted bottom edge of the door
      drawWallQuad(
        onRight,
        f0,
        f1,
        Math.max(z0, bottomZ - 0.55),
        bottomZ,
        '#020617'
      );
    }
  };

  if (isLargeGarage) {
    if (variant % 2 === 0) {
      drawAnimatedSingleBay(doorOnRight, 0.08, 0.45, doorTop, doorStyle);
      drawAnimatedSingleBay(doorOnRight, 0.55, 0.92, doorTop, doorStyle);
    } else {
      drawAnimatedSingleBay(doorOnRight, 0.07, 0.67, doorTop, 'modern_sectional');
    }
  } else {
    drawAnimatedSingleBay(doorOnRight, 0.14, 0.86, doorTop, doorStyle);
  }
}

/**
 * Detailed isometric 3D vector renderer for single-family houses (`typ: 'dom'`).
 * Implements 3 distinct architectural eras across 8 deterministic style variants (`colorVariant % 8`)
 * with crisp `#1e293b` ink outlines, consistent SW-sunlit / SE-shaded lighting, and `streetSide` orientation:
 *  - Variants 0, 1, 2: Classic cozy houses (gable & hipped roofs, warm plaster, mullioned windows, brick chimneys)
 *  - Variants 3, 4: Older slightly weathered cottages (taller gable roofs, wooden shutters, subtle plaster patches & exposed corner bricks)
 *  - Variants 5, 6: Modernist cubes/villas (flat parapet roofs, solar panels or AC/skylight, panoramic glazing, wood/graphite bays)
 *  - Variant 7: Modern barn (capless standing-seam anthracite gable roof, wood-clad gable, slim black chimney, tall narrow windows)
 */
function drawSingleFamilyHouse3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const variant = Math.abs(b.colorVariant) % 8;
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const midU = (u0 + u1) * 0.5;
  const midV = (v0 + v1) * 0.5;
  const isTwoStory = h >= 32;
  const ink = '#1e293b';

  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  // Align the roof ridge parallel to the bordering street:
  // - uMax (visible right wall) & uMin (opposite rear wall) -> ridge along v
  // - vMin (visible left wall) & vMax (opposite rear wall) -> ridge along u
  // Front entrance (door, canopy, steps) is drawn ONLY when the street lies on a visible camera wall (uMax or vMin).
  const frontOnRight =
    b.streetSide === 'uMax' || b.streetSide === 'uMin'
      ? true
      : b.streetSide === 'vMin' || b.streetSide === 'vMax'
        ? false
        : lenV > lenU;
  const hasVisibleStreetEntrance = b.streetSide === 'uMax' || b.streetSide === 'vMin';

  // Wall-local mapper: f in [0..1] always progresses left-to-right on screen on BOTH visible walls
  const wallPt = (onRight: boolean, f: number, z: number, out = 0) =>
    onRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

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

  const drawPlinth = (plinthH: number, leftColor: string, rightColor: string) => {
    drawWallQuad(false, 0, 1, 0, plinthH, leftColor, ink, 0.8);
    drawWallQuad(true, 0, 1, 0, plinthH, rightColor, ink, 0.8);
  };

  const drawClassicWindow = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    opts: {
      frameColor: string;
      glassL: string;
      glassR: string;
      sillColor: string;
      shutterL?: string;
      shutterR?: string;
    }
  ) => {
    // Optional flanking wooden shutters (older cottages)
    if (opts.shutterL && opts.shutterR) {
      const sw = Math.min(0.055, (f1 - f0) * 0.34);
      const shutterColor = onRight ? opts.shutterR : opts.shutterL;
      drawWallQuad(onRight, f0 - sw, f0, z0, z1, shutterColor, ink, 0.72);
      drawWallQuad(onRight, f1, f1 + sw, z0, z1, shutterColor, ink, 0.72);
      // Subtle horizontal louver mid-bar on shutters
      const midZ = (z0 + z1) * 0.5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.4)';
      ctx.lineWidth = 0.6 * invScale;
      ctx.beginPath();
      const sl0 = wallPt(onRight, f0 - sw, midZ);
      const sl1 = wallPt(onRight, f0, midZ);
      const sr0 = wallPt(onRight, f1, midZ);
      const sr1 = wallPt(onRight, f1 + sw, midZ);
      ctx.moveTo(sl0.x, sl0.y);
      ctx.lineTo(sl1.x, sl1.y);
      ctx.moveTo(sr0.x, sr0.y);
      ctx.lineTo(sr1.x, sr1.y);
      ctx.stroke();
    }

    const w0 = wallPt(onRight, f0, z0);
    const w1 = wallPt(onRight, f1, z0);
    const w2 = wallPt(onRight, f1, z1);
    const w3 = wallPt(onRight, f0, z1);

    // Outer frame fill + glass pane
    drawIsoQuad(ctx, [w0, w1, w2, w3], onRight ? opts.glassR : opts.glassL);

    // Diagonal bright sky glint inside the pane
    const gA = lerp2(w3, w0, 0.16);
    const gB = lerp2(w3, w2, 0.58);
    const gC = lerp2(w3, w2, 0.82);
    const gD = lerp2(w3, w0, 0.44);
    drawIsoQuad(ctx, [gA, gB, gC, gD], 'rgba(255, 255, 255, 0.44)');

    // Crisp light inner frame & cross mullions (szprosy)
    ctx.strokeStyle = opts.frameColor;
    ctx.lineWidth = 0.9 * invScale;
    ctx.beginPath();
    ctx.moveTo(w0.x, w0.y);
    ctx.lineTo(w1.x, w1.y);
    ctx.lineTo(w2.x, w2.y);
    ctx.lineTo(w3.x, w3.y);
    ctx.closePath();
    const mBot = lerp2(w0, w1, 0.5);
    const mTop = lerp2(w3, w2, 0.5);
    const mLeft = lerp2(w0, w3, 0.52);
    const mRight = lerp2(w1, w2, 0.52);
    ctx.moveTo(mBot.x, mBot.y);
    ctx.lineTo(mTop.x, mTop.y);
    ctx.moveTo(mLeft.x, mLeft.y);
    ctx.lineTo(mRight.x, mRight.y);
    ctx.stroke();

    // Crisp outer ink outline
    drawIsoQuad(ctx, [w0, w1, w2, w3], undefined, ink, 0.8 * invScale);

    // Protruding sill (parapet)
    ctx.strokeStyle = opts.sillColor;
    ctx.lineWidth = 1.45 * invScale;
    ctx.beginPath();
    const s0 = wallPt(onRight, f0 - 0.015, z0 - 0.15, 0.25);
    const s1 = wallPt(onRight, f1 + 0.015, z0 - 0.15, 0.25);
    ctx.moveTo(s0.x, s0.y);
    ctx.lineTo(s1.x, s1.y);
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.55 * invScale;
    ctx.beginPath();
    ctx.moveTo(s0.x, s0.y + 0.7);
    ctx.lineTo(s1.x, s1.y + 0.7);
    ctx.stroke();
  };

  const drawModernWindow = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    splitPanes = 1
  ) => {
    const w0 = wallPt(onRight, f0, z0);
    const w1 = wallPt(onRight, f1, z0);
    const w2 = wallPt(onRight, f1, z1);
    const w3 = wallPt(onRight, f0, z1);

    drawIsoQuad(ctx, [w0, w1, w2, w3], onRight ? '#54b4eb' : '#93d8fc');

    // Crisp modern diagonal glass reflections
    const r1A = lerp2(w3, w0, 0.12);
    const r1B = lerp2(w3, w2, 0.34);
    const r1C = lerp2(w3, w2, 0.48);
    const r1D = lerp2(w3, w0, 0.54);
    drawIsoQuad(ctx, [r1A, r1B, r1C, r1D], 'rgba(255, 255, 255, 0.45)');

    const r2A = lerp2(w0, w1, 0.52);
    const r2B = lerp2(w3, w2, 0.74);
    const r2C = lerp2(w3, w2, 0.84);
    const r2D = lerp2(w0, w1, 0.66);
    drawIsoQuad(ctx, [r2A, r2B, r2C, r2D], 'rgba(255, 255, 255, 0.28)');

    // Vertical dark anthracite aluminum mullions
    if (splitPanes > 1) {
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      for (let i = 1; i < splitPanes; i++) {
        const t = i / splitPanes;
        const mb = lerp2(w0, w1, t);
        const mt = lerp2(w3, w2, t);
        ctx.moveTo(mb.x, mb.y);
        ctx.lineTo(mt.x, mt.y);
      }
      ctx.stroke();
    }

    // Bold dark anthracite perimeter frame
    drawIsoQuad(ctx, [w0, w1, w2, w3], undefined, '#0f172a', 1.15 * invScale);
  };

  const drawVerticalWoodCladding = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    slatCount: number
  ) => {
    drawWallQuad(onRight, f0, f1, z0, z1, onRight ? '#9a5b2c' : '#be7438', ink, 0.8);
    ctx.strokeStyle = 'rgba(45, 24, 12, 0.48)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    for (let s = 1; s < slatCount; s++) {
      const f = f0 + ((f1 - f0) * s) / slatCount;
      const bPt = wallPt(onRight, f, z0);
      const tPt = wallPt(onRight, f, z1);
      ctx.moveTo(bPt.x, bPt.y);
      ctx.lineTo(tPt.x, tPt.y);
    }
    ctx.stroke();
  };

  const drawEntrance = (
    onRight: boolean,
    f0: number,
    f1: number,
    doorTop: number,
    opts: {
      doorL: string;
      doorR: string;
      canopyL: string;
      canopyR: string;
      stepColor: string;
      porchPosts?: boolean;
      modernFlat?: boolean;
      glassSlit?: boolean;
    }
  ) => {
    // Protruding entrance step(s)
    const stepOut = opts.modernFlat ? 3.2 : 2.8;
    const sB0 = wallPt(onRight, f0 - 0.03, 0, 0);
    const sB1 = wallPt(onRight, f1 + 0.03, 0, 0);
    const sF1 = wallPt(onRight, f1 + 0.03, 0, stepOut);
    const sF0 = wallPt(onRight, f0 - 0.03, 0, stepOut);
    const sT0 = wallPt(onRight, f0 - 0.03, 1.1, 0);
    const sT1 = wallPt(onRight, f1 + 0.03, 1.1, 0);
    const sTF1 = wallPt(onRight, f1 + 0.03, 1.1, stepOut);
    const sTF0 = wallPt(onRight, f0 - 0.03, 1.1, stepOut);
    // Front riser & top tread of step
    drawIsoQuad(ctx, [sF0, sF1, sTF1, sTF0], '#94a3b8', ink, 0.7 * invScale);
    drawIsoQuad(ctx, [sT0, sT1, sTF1, sTF0], opts.stepColor, ink, 0.75 * invScale);

    // Door leaf
    drawWallQuad(
      onRight,
      f0,
      f1,
      1.1,
      doorTop,
      onRight ? opts.doorR : opts.doorL,
      ink,
      0.95
    );

    if (opts.glassSlit) {
      const fMid = (f0 + f1) * 0.5;
      drawWallQuad(
        onRight,
        fMid - 0.024,
        fMid + 0.024,
        4.0,
        doorTop - 1.8,
        '#bae6fd',
        ink,
        0.65
      );
    } else {
      // Small glazed upper door window & door handle
      drawWallQuad(
        onRight,
        f0 + 0.035,
        f1 - 0.035,
        doorTop - 4.8,
        doorTop - 1.6,
        '#bae6fd',
        ink,
        0.6
      );
    }
    const handlePt = wallPt(onRight, f1 - 0.035, doorTop * 0.48, 0.1);
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(handlePt.x, handlePt.y, 0.85, 0, Math.PI * 2);
    ctx.fill();

    // Optional wooden porch posts (older cottages)
    const canopyOut = opts.modernFlat ? 4.0 : 3.5;
    const canopyZ = doorTop + 0.6;
    const canopyFrontZ = opts.modernFlat ? canopyZ : canopyZ - 1.2;
    if (opts.porchPosts) {
      ctx.strokeStyle = '#5c3a21';
      ctx.lineWidth = 1.65 * invScale;
      ctx.beginPath();
      const p0B = wallPt(onRight, f0 - 0.01, 1.1, stepOut - 0.3);
      const p0T = wallPt(onRight, f0 - 0.01, canopyFrontZ, canopyOut - 0.3);
      const p1B = wallPt(onRight, f1 + 0.01, 1.1, stepOut - 0.3);
      const p1T = wallPt(onRight, f1 + 0.01, canopyFrontZ, canopyOut - 0.3);
      ctx.moveTo(p0B.x, p0B.y);
      ctx.lineTo(p0T.x, p0T.y);
      ctx.moveTo(p1B.x, p1B.y);
      ctx.lineTo(p1T.x, p1T.y);
      ctx.stroke();
    }

    // Protruding entrance canopy
    const cB0 = wallPt(onRight, f0 - 0.05, canopyZ, 0);
    const cB1 = wallPt(onRight, f1 + 0.05, canopyZ, 0);
    const cF1 = wallPt(onRight, f1 + 0.05, canopyFrontZ, canopyOut);
    const cF0 = wallPt(onRight, f0 - 0.05, canopyFrontZ, canopyOut);
    if (opts.modernFlat) {
      // Thick modern cantilevered slab fascia
      const cF0Low = wallPt(onRight, f0 - 0.05, canopyFrontZ - 1.3, canopyOut);
      const cF1Low = wallPt(onRight, f1 + 0.05, canopyFrontZ - 1.3, canopyOut);
      drawIsoQuad(ctx, [cF0Low, cF1Low, cF1, cF0], '#1e293b', ink, 0.8 * invScale);
    }
    drawIsoQuad(
      ctx,
      [cB0, cB1, cF1, cF0],
      onRight ? opts.canopyR : opts.canopyL,
      ink,
      0.85 * invScale
    );
  };

  const drawChimney = (
    chU: number,
    chV: number,
    baseZ: number,
    topZ: number,
    halfW: number,
    wallL: string,
    wallR: string,
    capColor: string,
    doubleCap = false
  ) => {
    drawIsoBox(
      ctx,
      chU - halfW,
      chU + halfW,
      chV - halfW,
      chV + halfW,
      baseZ,
      topZ,
      {
        roof: capColor,
        leftWall: wallL,
        rightWall: wallR,
        outline: ink,
        ridge: 'none',
      },
      invScale,
      0.85
    );
    // Overhanging chimney cap lip
    const capW = halfW + (doubleCap ? 0.85 : 0.55);
    const capH = doubleCap ? 1.8 : 1.25;
    drawIsoBox(
      ctx,
      chU - capW,
      chU + capW,
      chV - capW,
      chV + capW,
      topZ,
      topZ + capH,
      {
        roof: capColor,
        leftWall: '#475569',
        rightWall: '#334155',
        outline: ink,
        ridge: 'none',
      },
      invScale,
      0.8
    );
    // Dark inner chimney flue opening
    const flW = Math.max(0.7, halfW * 0.52);
    drawIsoQuad(
      ctx,
      [
        isoPtZ(chU - flW, chV + flW, topZ + capH + 0.1),
        isoPtZ(chU + flW, chV + flW, topZ + capH + 0.1),
        isoPtZ(chU + flW, chV - flW, topZ + capH + 0.1),
        isoPtZ(chU - flW, chV - flW, topZ + capH + 0.1),
      ],
      '#0f172a'
    );
  };

  const drawGableRoof = (opts: {
    ridgeRise: number;
    overhang: number;
    eaveDrop: number;
    slopeBright: string;
    slopeDark: string;
    gableWallL: string;
    gableWallR: string;
    woodGable?: boolean;
    standingSeam?: boolean;
    weatheredTiles?: boolean;
    gableWindow?: 'classic' | 'modern_slit' | 'none';
    chimney: {
      halfW: number;
      extraH: number;
      wallL: string;
      wallR: string;
      capColor: string;
      doubleCap?: boolean;
    };
  }) => {
    const ov = opts.overhang;
    const eaveZ = h - opts.eaveDrop;
    const peakZ = h + opts.ridgeRise;

    const eBack = isoPtZ(u0 - ov, v1 + ov, eaveZ);
    const eLeft = isoPtZ(u0 - ov, v0 - ov, eaveZ);
    const eFront = isoPtZ(u1 + ov, v0 - ov, eaveZ);
    const eRight = isoPtZ(u1 + ov, v1 + ov, eaveZ);

    // 1. Visible triangular gable end wall (drawn before overhanging roof slopes)
    if (!frontOnRight) {
      // Ridge runs along u -> visible gable sits on right shaded wall (u = u1)
      const gPeak = isoPtZ(u1, midV, peakZ);
      drawIsoQuad(
        ctx,
        [p.tFront, p.tRight, gPeak],
        opts.woodGable ? '#9a5b2c' : opts.gableWallR,
        ink,
        1.0 * invScale
      );
      if (opts.woodGable) {
        ctx.strokeStyle = 'rgba(45, 24, 12, 0.5)';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        for (let i = 1; i <= 7; i++) {
          const frac = i / 8;
          const vPos = v0 + lenV * frac;
          const distFromMid = Math.abs(frac - 0.5) * 2;
          const topZ = h + (1 - distFromMid) * opts.ridgeRise;
          const bp = isoPtZ(u1, vPos, h);
          const tp = isoPtZ(u1, vPos, topZ);
          ctx.moveTo(bp.x, bp.y);
          ctx.lineTo(tp.x, tp.y);
        }
        ctx.stroke();
        drawIsoQuad(ctx, [p.tFront, p.tRight, gPeak], undefined, ink, 0.95 * invScale);
      }
      if (opts.gableWindow === 'classic') {
        drawClassicWindow(true, 0.41, 0.59, h + 1.8, h + Math.min(7.2, opts.ridgeRise * 0.54), {
          frameColor: '#f8fafc',
          glassL: '#bae6fd',
          glassR: '#7dd3fc',
          sillColor: '#e2e8f0',
        });
      } else if (opts.gableWindow === 'modern_slit') {
        drawModernWindow(true, 0.42, 0.58, h + 1.2, h + Math.min(8.6, opts.ridgeRise * 0.62), 1);
      }

      // 2. Back (+v, darker) & front (-v, sunlit) roof slopes
      const r0 = isoPtZ(u0 - ov, midV, peakZ);
      const r1 = isoPtZ(u1 + ov, midV, peakZ);
      drawIsoQuad(ctx, [eBack, eRight, r1, r0], opts.slopeDark, ink, 1.05 * invScale);
      drawIsoQuad(ctx, [eLeft, eFront, r1, r0], opts.slopeBright, ink, 1.1 * invScale);

      // Roof surface texture on visible sunlit front slope [eLeft, eFront, r1, r0]
      if (opts.standingSeam) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        for (let s = 1; s < 8; s++) {
          const t = s / 8;
          const bPt = lerp2(eLeft, eFront, t);
          const tPt = lerp2(r0, r1, t);
          ctx.moveTo(bPt.x, bPt.y);
          ctx.lineTo(tPt.x, tPt.y);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.19)';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        for (const f of [0.22, 0.44, 0.66, 0.84]) {
          const a = lerp2(eLeft, r0, f);
          const c = lerp2(eFront, r1, f);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
        }
        ctx.stroke();
        if (opts.weatheredTiles) {
          // 3 tasteful darker roof shingle accent patches on older cottages
          for (const [uA, uB, fA, fB] of [
            [0.18, 0.34, 0.24, 0.42],
            [0.54, 0.72, 0.46, 0.64],
            [0.32, 0.46, 0.68, 0.82],
          ]) {
            const p00 = lerp2(lerp2(eLeft, eFront, uA), lerp2(r0, r1, uA), fA);
            const p10 = lerp2(lerp2(eLeft, eFront, uB), lerp2(r0, r1, uB), fA);
            const p11 = lerp2(lerp2(eLeft, eFront, uB), lerp2(r0, r1, uB), fB);
            const p01 = lerp2(lerp2(eLeft, eFront, uA), lerp2(r0, r1, uA), fB);
            drawIsoQuad(ctx, [p00, p10, p11, p01], 'rgba(30, 20, 15, 0.24)');
          }
        }
      }

      // Ridge cap highlight & crisp front gable verge
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.35 * invScale;
      ctx.beginPath();
      ctx.moveTo(eFront.x, eFront.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.lineTo(eRight.x, eRight.y);
      ctx.stroke();

      // 3. Chimney anchored cleanly near the ridge on the visible front slope
      const chU = u0 + lenU * 0.34;
      const chOffset = Math.min(3.4, lenV * 0.11);
      const chV = midV - chOffset;
      const slopeFrac = Math.min(1, chOffset / (lenV * 0.5 + ov));
      const roofZAtCh = peakZ - slopeFrac * (peakZ - eaveZ);
      drawChimney(
        chU,
        chV,
        roofZAtCh - 1.6,
        peakZ + opts.chimney.extraH,
        opts.chimney.halfW,
        opts.chimney.wallL,
        opts.chimney.wallR,
        opts.chimney.capColor,
        opts.chimney.doubleCap
      );
    } else {
      // Ridge runs along v -> visible gable sits on left sunlit wall (v = v0)
      const gPeak = isoPtZ(midU, v0, peakZ);
      drawIsoQuad(
        ctx,
        [p.tLeft, p.tFront, gPeak],
        opts.woodGable ? '#be7438' : opts.gableWallL,
        ink,
        1.0 * invScale
      );
      if (opts.woodGable) {
        ctx.strokeStyle = 'rgba(45, 24, 12, 0.45)';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        for (let i = 1; i <= 7; i++) {
          const frac = i / 8;
          const uPos = u0 + lenU * frac;
          const distFromMid = Math.abs(frac - 0.5) * 2;
          const topZ = h + (1 - distFromMid) * opts.ridgeRise;
          const bp = isoPtZ(uPos, v0, h);
          const tp = isoPtZ(uPos, v0, topZ);
          ctx.moveTo(bp.x, bp.y);
          ctx.lineTo(tp.x, tp.y);
        }
        ctx.stroke();
        drawIsoQuad(ctx, [p.tLeft, p.tFront, gPeak], undefined, ink, 0.95 * invScale);
      }
      if (opts.gableWindow === 'classic') {
        drawClassicWindow(false, 0.41, 0.59, h + 1.8, h + Math.min(7.2, opts.ridgeRise * 0.54), {
          frameColor: '#f8fafc',
          glassL: '#bae6fd',
          glassR: '#7dd3fc',
          sillColor: '#f1f5f9',
        });
      } else if (opts.gableWindow === 'modern_slit') {
        drawModernWindow(false, 0.42, 0.58, h + 1.2, h + Math.min(8.6, opts.ridgeRise * 0.62), 1);
      }

      // 2. Back-left (-u, sunlit) & front-right (+u, shaded) roof slopes
      const r0 = isoPtZ(midU, v0 - ov, peakZ);
      const r1 = isoPtZ(midU, v1 + ov, peakZ);
      drawIsoQuad(ctx, [eBack, eLeft, r0, r1], opts.slopeBright, ink, 1.05 * invScale);
      drawIsoQuad(ctx, [eFront, eRight, r1, r0], opts.slopeDark, ink, 1.1 * invScale);

      // Roof surface texture on visible front-right slope [eFront, eRight, r1, r0]
      if (opts.standingSeam) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        for (let s = 1; s < 8; s++) {
          const t = s / 8;
          const bPt = lerp2(eFront, eRight, t);
          const tPt = lerp2(r0, r1, t);
          ctx.moveTo(bPt.x, bPt.y);
          ctx.lineTo(tPt.x, tPt.y);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.2)';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        for (const f of [0.22, 0.44, 0.66, 0.84]) {
          const a = lerp2(eFront, r0, f);
          const c = lerp2(eRight, r1, f);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
        }
        ctx.stroke();
        if (opts.weatheredTiles) {
          for (const [vA, vB, fA, fB] of [
            [0.2, 0.36, 0.24, 0.42],
            [0.56, 0.74, 0.46, 0.64],
            [0.34, 0.48, 0.68, 0.82],
          ]) {
            const p00 = lerp2(lerp2(eFront, eRight, vA), lerp2(r0, r1, vA), fA);
            const p10 = lerp2(lerp2(eFront, eRight, vB), lerp2(r0, r1, vB), fA);
            const p11 = lerp2(lerp2(eFront, eRight, vB), lerp2(r0, r1, vB), fB);
            const p01 = lerp2(lerp2(eFront, eRight, vA), lerp2(r0, r1, vA), fB);
            drawIsoQuad(ctx, [p00, p10, p11, p01], 'rgba(30, 20, 15, 0.26)');
          }
        }
      }

      // Ridge highlight & crisp front gable verge
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.35 * invScale;
      ctx.beginPath();
      ctx.moveTo(eLeft.x, eLeft.y);
      ctx.lineTo(r0.x, r0.y);
      ctx.lineTo(eFront.x, eFront.y);
      ctx.stroke();

      // 3. Chimney anchored cleanly near the ridge on the visible front-right slope
      const chV = v1 - lenV * 0.34;
      const chOffset = Math.min(3.4, lenU * 0.11);
      const chU = midU + chOffset;
      const slopeFrac = Math.min(1, chOffset / (lenU * 0.5 + ov));
      const roofZAtCh = peakZ - slopeFrac * (peakZ - eaveZ);
      drawChimney(
        chU,
        chV,
        roofZAtCh - 1.6,
        peakZ + opts.chimney.extraH,
        opts.chimney.halfW,
        opts.chimney.wallL,
        opts.chimney.wallR,
        opts.chimney.capColor,
        opts.chimney.doubleCap
      );
    }
  };

  const drawHippedRoof = (opts: {
    ridgeRise: number;
    overhang: number;
    slopeSW: string;
    slopeNW: string;
    slopeSE: string;
    slopeNE: string;
    chimneyWallL: string;
    chimneyWallR: string;
  }) => {
    const ov = opts.overhang;
    const eaveZ = h - 0.8;
    const peakZ = h + opts.ridgeRise;
    const eBack = isoPtZ(u0 - ov, v1 + ov, eaveZ);
    const eLeft = isoPtZ(u0 - ov, v0 - ov, eaveZ);
    const eFront = isoPtZ(u1 + ov, v0 - ov, eaveZ);
    const eRight = isoPtZ(u1 + ov, v1 + ov, eaveZ);

    if (!frontOnRight) {
      const insetU = Math.min(lenU * 0.25, 9.0);
      const rA = isoPtZ(u0 + insetU, midV, peakZ);
      const rB = isoPtZ(u1 - insetU, midV, peakZ);

      // Draw 4 hipped facets strictly back-to-front
      drawIsoQuad(ctx, [eBack, eRight, rB, rA], opts.slopeNE, ink, 0.95 * invScale);
      drawIsoQuad(ctx, [eBack, eLeft, rA], opts.slopeNW, ink, 0.95 * invScale);
      drawIsoQuad(ctx, [eLeft, eFront, rB, rA], opts.slopeSW, ink, 1.05 * invScale);
      drawIsoQuad(ctx, [eFront, eRight, rB], opts.slopeSE, ink, 1.05 * invScale);

      // Tile course hints on visible SW slope
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      for (const f of [0.28, 0.55, 0.78]) {
        const a = lerp2(eLeft, rA, f);
        const c = lerp2(eFront, rB, f);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(rA.x, rA.y);
      ctx.lineTo(rB.x, rB.y);
      ctx.stroke();

      drawChimney(
        u0 + insetU + 2.2,
        midV - 2.6,
        peakZ - 3.0,
        peakZ + 5.2,
        2.1,
        opts.chimneyWallL,
        opts.chimneyWallR,
        '#475569'
      );
    } else {
      const insetV = Math.min(lenV * 0.25, 9.0);
      const rA = isoPtZ(midU, v0 + insetV, peakZ);
      const rB = isoPtZ(midU, v1 - insetV, peakZ);

      drawIsoQuad(ctx, [eBack, eLeft, rA, rB], opts.slopeNW, ink, 0.95 * invScale);
      drawIsoQuad(ctx, [eBack, eRight, rB], opts.slopeNE, ink, 0.95 * invScale);
      drawIsoQuad(ctx, [eLeft, eFront, rA], opts.slopeSW, ink, 1.05 * invScale);
      drawIsoQuad(ctx, [eFront, eRight, rB, rA], opts.slopeSE, ink, 1.05 * invScale);

      // Tile course hints on visible SE slope
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.19)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      for (const f of [0.28, 0.55, 0.78]) {
        const a = lerp2(eFront, rA, f);
        const c = lerp2(eRight, rB, f);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(rA.x, rA.y);
      ctx.lineTo(rB.x, rB.y);
      ctx.stroke();

      drawChimney(
        midU + 2.6,
        v1 - insetV - 2.2,
        peakZ - 3.0,
        peakZ + 5.2,
        2.1,
        opts.chimneyWallL,
        opts.chimneyWallR,
        '#475569'
      );
    }
  };

  // ============================================================================
  // ERA A: CLASSIC COZY HOUSES (Variants 0, 1, 2)
  // ============================================================================
  if (variant <= 2) {
    const classicSpecs = [
      // 0: Warm cream plaster + terracotta gable roof
      {
        wallL: '#f5ead6',
        wallR: '#d9c8ad',
        plinthL: '#94a3b8',
        plinthR: '#64748b',
        beltL: '#fbf4e6',
        beltR: '#e3d5be',
        roofBright: '#d46a47',
        roofDark: '#b34e30',
        doorL: '#854d27',
        doorR: '#663a1d',
        canopyL: '#c45b3b',
        canopyR: '#9f4428',
        chimneyL: '#b45309',
        chimneyR: '#92400e',
        hipped: false,
      },
      // 1: Warm sand plaster + classic brick-red hipped roof (czterospadowy)
      {
        wallL: '#f0dec2',
        wallR: '#d2bba0',
        plinthL: '#8c8a82',
        plinthR: '#6e6c65',
        beltL: '#f7ebd7',
        beltR: '#dfd0b8',
        roofBright: '#be4d43',
        roofDark: '#96362e',
        doorL: '#5c3a21',
        doorR: '#422916',
        canopyL: '#a63e36',
        canopyR: '#822d27',
        chimneyL: '#9a3412',
        chimneyR: '#7c2d12',
        hipped: true,
      },
      // 2: Soft sage plaster + dark graphite gable roof
      {
        wallL: '#dce5d5',
        wallR: '#bcc9b4',
        plinthL: '#7c8896',
        plinthR: '#5a6674',
        beltL: '#edf2e8',
        beltR: '#cfd9c8',
        roofBright: '#4f5f73',
        roofDark: '#364354',
        doorL: '#7c4a2d',
        doorR: '#5e361f',
        canopyL: '#475569',
        canopyR: '#334155',
        chimneyL: '#64748b',
        chimneyR: '#475569',
        hipped: false,
      },
    ] as const;

    const spec = classicSpecs[variant];
    const plinthH = 3.2;

    // 1. Main walls & stone plinth
    drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], spec.wallL, ink, 1.1 * invScale);
    drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], spec.wallR, ink, 1.1 * invScale);
    drawPlinth(plinthH, spec.plinthL, spec.plinthR);

    if (isTwoStory) {
      drawWallQuad(false, 0, 1, 19.2, 20.8, spec.beltL, ink, 0.65);
      drawWallQuad(true, 0, 1, 19.2, 20.8, spec.beltR, ink, 0.65);
    }

    const winOpts = {
      frameColor: '#f8fafc',
      glassL: '#bae6fd',
      glassR: '#7dd3fc',
      sillColor: '#f1f5f9',
    };

    const gWinZ0 = plinthH + 2.4;
    const gWinZ1 = isTwoStory ? 17.0 : h - 4.4;
    const uWinZ0 = 23.0;
    const uWinZ1 = h - 4.5;

    // 2. Front street-facing wall (with entrance if visible to camera) or symmetrical garden facade
    drawClassicWindow(frontOnRight, 0.1, 0.29, gWinZ0, gWinZ1, winOpts);
    drawClassicWindow(frontOnRight, 0.71, 0.9, gWinZ0, gWinZ1, winOpts);
    if (isTwoStory) {
      drawClassicWindow(frontOnRight, 0.1, 0.29, uWinZ0, uWinZ1, winOpts);
      drawClassicWindow(frontOnRight, 0.405, 0.595, uWinZ0, uWinZ1, winOpts);
      drawClassicWindow(frontOnRight, 0.71, 0.9, uWinZ0, uWinZ1, winOpts);
    }
    if (hasVisibleStreetEntrance) {
      drawEntrance(frontOnRight, 0.39, 0.61, isTwoStory ? 15.8 : 15.4, {
        doorL: spec.doorL,
        doorR: spec.doorR,
        canopyL: spec.canopyL,
        canopyR: spec.canopyR,
        stepColor: '#e2e8f0',
      });
    } else {
      // Rear/garden wall facing camera: symmetrical center window instead of street entrance
      drawClassicWindow(frontOnRight, 0.405, 0.595, gWinZ0, gWinZ1, winOpts);
    }

    // 3. Side wall windows
    const sideOnRight = !frontOnRight;
    drawClassicWindow(sideOnRight, 0.15, 0.38, gWinZ0, gWinZ1, winOpts);
    drawClassicWindow(sideOnRight, 0.62, 0.85, gWinZ0, gWinZ1, winOpts);
    if (isTwoStory) {
      drawClassicWindow(sideOnRight, 0.15, 0.38, uWinZ0, uWinZ1, winOpts);
      drawClassicWindow(sideOnRight, 0.62, 0.85, uWinZ0, uWinZ1, winOpts);
    }

    // 4. Pitched roof (hipped for variant 1, gable for variants 0 & 2) + brick chimney
    if (spec.hipped) {
      drawHippedRoof({
        ridgeRise: 13.5,
        overhang: 2.0,
        slopeSW: spec.roofBright,
        slopeNW: '#ab433a',
        slopeSE: spec.roofDark,
        slopeNE: '#7d2b24',
        chimneyWallL: spec.chimneyL,
        chimneyWallR: spec.chimneyR,
      });
    } else {
      drawGableRoof({
        ridgeRise: 13.0,
        overhang: 1.9,
        eaveDrop: 0.8,
        slopeBright: spec.roofBright,
        slopeDark: spec.roofDark,
        gableWallL: spec.wallL,
        gableWallR: spec.wallR,
        gableWindow: 'classic',
        chimney: {
          halfW: 2.1,
          extraH: 5.5,
          wallL: spec.chimneyL,
          wallR: spec.chimneyR,
          capColor: '#475569',
        },
      });
    }
    return;
  }

  // ============================================================================
  // ERA B: OLDER, SLIGHTLY WEATHERED COTTAGES (Variants 3, 4)
  // ============================================================================
  if (variant === 3 || variant === 4) {
    const oldSpec =
      variant === 3
        ? {
            // 3: Faded ochre plaster + aged brown gable roof + walnut shutters
            wallL: '#d9c69e',
            wallR: '#b9a37b',
            patchL: 'rgba(170, 142, 98, 0.38)',
            patchR: 'rgba(138, 112, 74, 0.38)',
            plinthL: '#706659',
            plinthR: '#544c42',
            roofBright: '#8b5e43',
            roofDark: '#6b452f',
            shutterL: '#5c4033',
            shutterR: '#422d23',
            doorL: '#5c3a21',
            doorR: '#422916',
            canopyL: '#785038',
            canopyR: '#5c3c28',
            chimneyL: '#9a4f38',
            chimneyR: '#7a3c2a',
          }
        : {
            // 4: Dusty blue-grey plaster + patinated brick gable roof + muted green shutters
            wallL: '#c5cdd4',
            wallR: '#a3aeb8',
            patchL: 'rgba(148, 160, 172, 0.42)',
            patchR: 'rgba(116, 128, 140, 0.42)',
            plinthL: '#646c75',
            plinthR: '#495059',
            roofBright: '#9c5648',
            roofDark: '#7a3f34',
            shutterL: '#47634d',
            shutterR: '#334a38',
            doorL: '#634128',
            doorR: '#4a301d',
            canopyL: '#874a3e',
            canopyR: '#69372d',
            chimneyL: '#8f4739',
            chimneyR: '#6e3429',
          };

    const plinthH = 3.6;

    // 1. Main aged plaster walls & darker stone plinth
    drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], oldSpec.wallL, ink, 1.1 * invScale);
    drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], oldSpec.wallR, ink, 1.1 * invScale);
    drawPlinth(plinthH, oldSpec.plinthL, oldSpec.plinthR);

    // Subtle aged plaster patches (clean & tasteful, not messy)
    drawWallQuad(false, 0.62, 0.84, plinthH + 0.6, plinthH + 4.4, oldSpec.patchL);
    drawWallQuad(true, 0.14, 0.36, isTwoStory ? 21.0 : 12.0, isTwoStory ? 25.5 : 16.5, oldSpec.patchR);

    // 3 tiny exposed bricks neatly tucked near front-left lower corner above plinth
    for (const [bf0, bf1, bz0, bz1, col] of [
      [0.86, 0.94, plinthH + 0.5, plinthH + 1.9, '#a8523d'],
      [0.9, 0.98, plinthH + 1.9, plinthH + 3.2, '#8f402e'],
      [0.83, 0.91, plinthH + 1.9, plinthH + 3.2, '#9e4a36'],
    ] as const) {
      drawWallQuad(false, bf0, bf1, bz0, bz1, col, 'rgba(30, 41, 59, 0.55)', 0.55);
    }

    // 2 thin hairline plaster/plinth cracks
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.38)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    const crA0 = wallPt(false, 0.34, plinthH - 0.2);
    const crA1 = wallPt(false, 0.37, plinthH + 2.6);
    const crA2 = wallPt(false, 0.35, plinthH + 4.5);
    ctx.moveTo(crA0.x, crA0.y);
    ctx.lineTo(crA1.x, crA1.y);
    ctx.lineTo(crA2.x, crA2.y);
    const crB0 = wallPt(true, 0.78, h - 1.2);
    const crB1 = wallPt(true, 0.74, h - 4.0);
    ctx.moveTo(crB0.x, crB0.y);
    ctx.lineTo(crB1.x, crB1.y);
    ctx.stroke();

    const winOpts = {
      frameColor: '#ede5d5',
      glassL: '#a9c7d6',
      glassR: '#85a8ba',
      sillColor: '#d6ccb8',
      shutterL: oldSpec.shutterL,
      shutterR: oldSpec.shutterR,
    };

    const gWinZ0 = plinthH + 2.4;
    const gWinZ1 = isTwoStory ? 17.2 : h - 4.4;
    const uWinZ0 = 23.0;
    const uWinZ1 = h - 4.6;

    // 2. Front street-facing wall (with porch if visible) or symmetrical shuttered garden facade
    if (hasVisibleStreetEntrance) {
      drawClassicWindow(frontOnRight, 0.13, 0.27, gWinZ0, gWinZ1, winOpts);
      drawClassicWindow(frontOnRight, 0.73, 0.87, gWinZ0, gWinZ1, winOpts);
      drawEntrance(frontOnRight, 0.39, 0.61, isTwoStory ? 15.8 : 15.2, {
        doorL: oldSpec.doorL,
        doorR: oldSpec.doorR,
        canopyL: oldSpec.canopyL,
        canopyR: oldSpec.canopyR,
        stepColor: '#cbd5e1',
        porchPosts: true,
      });
    } else {
      // Rear/garden wall facing camera: balanced shuttered windows, no front door or porch
      drawClassicWindow(frontOnRight, 0.16, 0.32, gWinZ0, gWinZ1, winOpts);
      drawClassicWindow(frontOnRight, 0.68, 0.84, gWinZ0, gWinZ1, winOpts);
    }
    if (isTwoStory) {
      drawClassicWindow(frontOnRight, 0.16, 0.32, uWinZ0, uWinZ1, winOpts);
      drawClassicWindow(frontOnRight, 0.68, 0.84, uWinZ0, uWinZ1, winOpts);
    }

    // 3. Side wall shuttered windows
    const sideOnRight = !frontOnRight;
    drawClassicWindow(sideOnRight, 0.17, 0.34, gWinZ0, gWinZ1, winOpts);
    drawClassicWindow(sideOnRight, 0.66, 0.83, gWinZ0, gWinZ1, winOpts);
    if (isTwoStory) {
      drawClassicWindow(sideOnRight, 0.17, 0.34, uWinZ0, uWinZ1, winOpts);
      drawClassicWindow(sideOnRight, 0.66, 0.83, uWinZ0, uWinZ1, winOpts);
    }

    // 4. Taller aged gable roof with irregular dark roof tiles & chunkier brick chimney
    drawGableRoof({
      ridgeRise: 15.5,
      overhang: 2.1,
      eaveDrop: 1.0,
      slopeBright: oldSpec.roofBright,
      slopeDark: oldSpec.roofDark,
      gableWallL: oldSpec.wallL,
      gableWallR: oldSpec.wallR,
      weatheredTiles: true,
      gableWindow: 'classic',
      chimney: {
        halfW: 2.75,
        extraH: 6.8,
        wallL: oldSpec.chimneyL,
        wallR: oldSpec.chimneyR,
        capColor: '#3f3b37',
        doubleCap: true,
      },
    });
    return;
  }

  // ============================================================================
  // ERA C1: MODERNIST CUBES / VILLAS (Variants 5, 6)
  // ============================================================================
  if (variant === 5 || variant === 6) {
    const isGraphiteVilla = variant === 5;
    const wallL = isGraphiteVilla ? '#f8fafc' : '#f4f5f0';
    const wallR = isGraphiteVilla ? '#dce3ec' : '#d7dad2';
    const plinthH = 2.8;

    // 1. Clean crisp modern white walls + dark anthracite plinth
    drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], wallL, ink, 1.1 * invScale);
    drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], wallR, ink, 1.1 * invScale);
    drawPlinth(plinthH, '#475569', '#334155');

    // 2. Two-tone modernist facade accent panels (graphite bay on var 5, warm vertical wood cladding on var 6)
    const sideOnRight = !frontOnRight;
    if (isGraphiteVilla) {
      // Sleek graphite architectural accent frame wrapping the entrance bay + upper side accent
      drawWallQuad(frontOnRight, 0.08, 0.39, plinthH, h - 0.2, frontOnRight ? '#273447' : '#3b4a5e', ink, 0.8);
      drawWallQuad(sideOnRight, 0.0, 0.42, isTwoStory ? 19.5 : plinthH, h - 0.2, sideOnRight ? '#273447' : '#3b4a5e', ink, 0.8);
    } else {
      // Warm vertical timber slat cladding framing entrance & side accent bay
      drawVerticalWoodCladding(frontOnRight, 0.08, 0.39, plinthH, h - 0.2, 6);
      drawVerticalWoodCladding(sideOnRight, 0.04, 0.42, plinthH, h - 0.2, 7);
    }

    // Horizontal modern shadow reveal line between floors on 2-story villas
    if (isTwoStory) {
      drawWallQuad(false, 0, 1, 19.2, 20.6, '#334155', ink, 0.65);
      drawWallQuad(true, 0, 1, 19.2, 20.6, '#1e293b', ink, 0.65);
    }

    // 3. Large panoramic glazing + sleek modern covered entrance
    const gZ0 = plinthH + 1.2;
    const gZ1 = isTwoStory ? 17.6 : h - 3.6;
    const uZ0 = 22.2;
    const uZ1 = h - 3.4;

    // Front wall: offset modern entrance on left bay, wide panoramic glass on right bay
    drawModernWindow(frontOnRight, 0.45, 0.9, gZ0, gZ1, 2);
    if (isTwoStory) {
      drawModernWindow(frontOnRight, 0.14, 0.34, uZ0, uZ1, 1);
      drawModernWindow(frontOnRight, 0.44, 0.9, uZ0, uZ1, 2);

      // Minimalist protruding glass balcony balustrade on upper level
      const balOut = 2.0;
      const bFloor0 = wallPt(frontOnRight, 0.42, 20.6, 0);
      const bFloor1 = wallPt(frontOnRight, 0.92, 20.6, 0);
      const bFloorF1 = wallPt(frontOnRight, 0.92, 20.6, balOut);
      const bFloorF0 = wallPt(frontOnRight, 0.42, 20.6, balOut);
      const bRail0 = wallPt(frontOnRight, 0.42, 25.8, balOut);
      const bRail1 = wallPt(frontOnRight, 0.92, 25.8, balOut);
      const bRailB0 = wallPt(frontOnRight, 0.42, 25.8, 0);
      const bRailB1 = wallPt(frontOnRight, 0.92, 25.8, 0);
      drawIsoQuad(ctx, [bFloor0, bFloor1, bFloorF1, bFloorF0], '#334155', ink, 0.7 * invScale);
      drawIsoQuad(ctx, [bFloor0, bFloorF0, bRail0, bRailB0], 'rgba(186, 230, 253, 0.46)', ink, 0.65 * invScale);
      drawIsoQuad(ctx, [bFloorF0, bFloorF1, bRail1, bRail0], 'rgba(186, 230, 253, 0.54)', ink, 0.75 * invScale);
      drawIsoQuad(ctx, [bFloor1, bFloorF1, bRail1, bRailB1], 'rgba(186, 230, 253, 0.42)', ink, 0.65 * invScale);
    }

    if (hasVisibleStreetEntrance) {
      drawEntrance(frontOnRight, 0.14, 0.34, isTwoStory ? 16.2 : 15.8, {
        doorL: '#1e293b',
        doorR: '#0f172a',
        canopyL: '#334155',
        canopyR: '#1e293b',
        stepColor: '#e2e8f0',
        modernFlat: true,
        glassSlit: true,
      });
    } else {
      // Rear/garden elevation facing camera: sleek vertical window in accent bay, no street entrance
      drawModernWindow(frontOnRight, 0.14, 0.34, gZ0, gZ1, 1);
    }

    // Side wall: vertical accent window + wide panoramic living-room window
    drawModernWindow(sideOnRight, 0.14, 0.32, gZ0, gZ1, 1);
    drawModernWindow(sideOnRight, 0.48, 0.88, gZ0, gZ1, 2);
    if (isTwoStory) {
      drawModernWindow(sideOnRight, 0.14, 0.32, uZ0, uZ1, 1);
      drawModernWindow(sideOnRight, 0.48, 0.88, uZ0, uZ1, 2);
    }

    // 4. Flat modernist roof with distinct raised parapet (attyka) & dark metal coping
    const paraH = h + 3.0;
    const deckZ = paraH;
    // Outer parapet walls extending above h
    drawWallQuad(false, 0, 1, h, paraH, wallL, ink, 0.95);
    drawWallQuad(true, 0, 1, h, paraH, wallR, ink, 0.95);
    // Dark metal parapet rim cap
    const ptB = isoPtZ(u0, v1, paraH);
    const ptR = isoPtZ(u1, v1, paraH);
    const ptF = isoPtZ(u1, v0, paraH);
    const ptL = isoPtZ(u0, v0, paraH);
    drawIsoQuad(ctx, [ptB, ptR, ptF, ptL], '#334155', ink, 1.15 * invScale);

    // Recessed gravel roof deck seated strictly inside parapet coping + inner parapet shadow walls
    const pad = 2.6;
    const dkB = isoPtZ(u0 + pad, v1 - pad, deckZ);
    const dkR = isoPtZ(u1 - pad, v1 - pad, deckZ);
    const dkF = isoPtZ(u1 - pad, v0 + pad, deckZ);
    const dkL = isoPtZ(u0 + pad, v0 + pad, deckZ);
    drawIsoQuad(ctx, [dkB, dkR, dkF, dkL], '#94a3b8', ink, 0.85 * invScale);
    // Subtle recessed shadow strips along rear inner parapet edges for crisp 3D depth
    const shDepth = 1.6;
    drawIsoQuad(
      ctx,
      [dkB, dkL, isoPtZ(u0 + pad + shDepth, v0 + pad, deckZ), isoPtZ(u0 + pad + shDepth, v1 - pad - shDepth, deckZ)],
      'rgba(30, 41, 59, 0.24)'
    );
    drawIsoQuad(
      ctx,
      [dkB, dkR, isoPtZ(u1 - pad, v1 - pad - shDepth, deckZ), isoPtZ(u0 + pad + shDepth, v1 - pad - shDepth, deckZ)],
      'rgba(15, 23, 42, 0.34)'
    );

    if (isGraphiteVilla) {
      // 2 tilted photovoltaic solar panels on the flat roof deck
      const drawSolarPanel = (su0: number, su1: number, sv0: number, sv1: number) => {
        const lowZ = deckZ + 1.0;
        const highZ = deckZ + 3.6;
        const pBL = isoPtZ(su0, sv0, lowZ);
        const pBR = isoPtZ(su1, sv0, lowZ);
        const pTR = isoPtZ(su1, sv1, highZ);
        const pTL = isoPtZ(su0, sv1, highZ);
        // Subtle rack shadow under panel
        drawIsoQuad(
          ctx,
          [isoPtZ(su0, sv0, deckZ + 0.1), isoPtZ(su1, sv0, deckZ + 0.1), isoPtZ(su1, sv1, deckZ + 0.1), isoPtZ(su0, sv1, deckZ + 0.1)],
          'rgba(15, 23, 42, 0.25)'
        );
        // Navy solar panel surface
        drawIsoQuad(ctx, [pBL, pBR, pTR, pTL], '#1d4ed8', '#0f172a', 0.9 * invScale);
        // Solar cell grid lines
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.5)';
        ctx.lineWidth = 0.55 * invScale;
        ctx.beginPath();
        for (const t of [0.33, 0.67]) {
          const a = lerp2(pBL, pBR, t);
          const c = lerp2(pTL, pTR, t);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
        }
        const mL = lerp2(pBL, pTL, 0.5);
        const mR = lerp2(pBR, pTR, 0.5);
        ctx.moveTo(mL.x, mL.y);
        ctx.lineTo(mR.x, mR.y);
        ctx.stroke();
      };

      const pSpanU = lenU - pad * 2 - 4;
      const pSpanV = lenV - pad * 2 - 4;
      if (pSpanU >= 16 && pSpanV >= 14) {
        const uA = u0 + pad + 2;
        const uMid = midU;
        const uB = u1 - pad - 2;
        const vA = v0 + pad + 3;
        const vB = v1 - pad - 3;
        drawSolarPanel(uA, uMid - 1.4, vA, vB);
        drawSolarPanel(uMid + 1.4, uB, vA, vB);
      }
    } else {
      // Variant 6: Rooftop HVAC/AC unit + modern rectangular roof skylight
      const acU = u0 + pad + 5.2;
      const acV = v1 - pad - 5.2;
      drawIsoBox(
        ctx,
        acU - 3.2,
        acU + 3.2,
        acV - 2.6,
        acV + 2.6,
        deckZ,
        deckZ + 4.4,
        {
          roof: '#e2e8f0',
          leftWall: '#cbd5e1',
          rightWall: '#94a3b8',
          outline: ink,
          ridge: 'none',
        },
        invScale,
        0.8
      );
      // Dark circular HVAC fan grille on top of AC box
      const fanPt = isoPtZ(acU, acV, deckZ + 4.5);
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      ctx.ellipse(fanPt.x, fanPt.y, 2.3, 1.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rectangular modern skylight on front-right deck quadrant
      const skU = u1 - pad - 8.0;
      const skV = v0 + pad + 7.5;
      drawIsoBox(
        ctx,
        skU - 5.0,
        skU + 5.0,
        skV - 4.0,
        skV + 4.0,
        deckZ,
        deckZ + 1.8,
        {
          roof: '#bae6fd',
          leftWall: '#334155',
          rightWall: '#1e293b',
          outline: ink,
          ridge: 'none',
        },
        invScale,
        0.8
      );
    }
    return;
  }

  // ============================================================================
  // ERA C2: MODERN BARN / "NOWOCZESNA STODOŁA" (Variant 7)
  // ============================================================================
  {
    const plinthH = 2.8;
    const wallL = '#e5e7eb';
    const wallR = '#c7cdd6';

    // 1. Crisp light-grey plaster walls + dark anthracite plinth
    drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], wallL, ink, 1.1 * invScale);
    drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], wallR, ink, 1.1 * invScale);
    drawPlinth(plinthH, '#334155', '#1e293b');

    // Warm vertical timber inlay framing the modern barn entrance
    drawVerticalWoodCladding(frontOnRight, 0.36, 0.64, plinthH, h - 0.2, 5);

    const gZ0 = plinthH + 1.0;
    const gZ1 = isTwoStory ? 18.0 : h - 2.8;
    const uZ0 = 22.0;
    const uZ1 = h - 2.6;

    // 2. Tall narrow anthracite-framed windows on front wall + sleek dark door
    drawModernWindow(frontOnRight, 0.11, 0.27, gZ0, gZ1, 1);
    drawModernWindow(frontOnRight, 0.73, 0.89, gZ0, gZ1, 1);
    if (isTwoStory) {
      drawModernWindow(frontOnRight, 0.11, 0.27, uZ0, uZ1, 1);
      drawModernWindow(frontOnRight, 0.42, 0.58, uZ0, uZ1, 1);
      drawModernWindow(frontOnRight, 0.73, 0.89, uZ0, uZ1, 1);
    }
    if (hasVisibleStreetEntrance) {
      drawEntrance(frontOnRight, 0.41, 0.59, isTwoStory ? 16.0 : 15.6, {
        doorL: '#1e293b',
        doorR: '#0f172a',
        canopyL: '#334155',
        canopyR: '#1e293b',
        stepColor: '#cbd5e1',
        modernFlat: true,
        glassSlit: true,
      });
    } else {
      // Rear/garden wall facing camera: wide modern terrace window inside timber inlay, no street entrance
      drawModernWindow(frontOnRight, 0.4, 0.6, gZ0, gZ1, 2);
    }

    // 3. Tall narrow paired windows on side wall (under the wood-clad gable)
    const sideOnRight = !frontOnRight;
    drawModernWindow(sideOnRight, 0.15, 0.33, gZ0, gZ1, 1);
    drawModernWindow(sideOnRight, 0.67, 0.85, gZ0, gZ1, 1);
    if (isTwoStory) {
      drawModernWindow(sideOnRight, 0.15, 0.33, uZ0, uZ1, 1);
      drawModernWindow(sideOnRight, 0.67, 0.85, uZ0, uZ1, 1);
    }

    // 4. Capless (bezokapowy) standing-seam dark anthracite gable roof + wood-clad gable + slim black chimney
    drawGableRoof({
      ridgeRise: 14.5,
      overhang: 0.4,
      eaveDrop: 0.0,
      slopeBright: '#3b4758',
      slopeDark: '#232c3a',
      gableWallL: wallL,
      gableWallR: wallR,
      woodGable: true,
      standingSeam: true,
      gableWindow: 'modern_slit',
      chimney: {
        halfW: 1.55,
        extraH: 6.2,
        wallL: '#334155',
        wallR: '#1e293b',
        capColor: '#0f172a',
      },
    });
  }
}

/**
 * Draws the 1-story terracotta brick Elementary School (`typ: 'szkola_podstawowa'`)
 * with cartoon-crisp outlines, dynamically scaled rows of bright mullioned school windows,
 * cream stringcourse molding, mansard/hipped dark-burgundy roof with ridge skylights (no flag),
 * and street-facing double entrance with steps, canopy, signboard, and school clock.
 */
function drawElementarySchool3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  // 1. Main warm terracotta brick walls (Left: v0 = bLeft->bFront, Right: u1 = bFront->bRight)
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], '#c86446', '#1e293b', 1.1 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], '#a34a31', '#1e293b', 1.1 * invScale);

  // Light stone foundation plinth
  const plinthH = 4.4;
  const plL = isoPtZ(u0, v0, plinthH);
  const plF = isoPtZ(u1, v0, plinthH);
  const plR = isoPtZ(u1, v1, plinthH);
  drawIsoQuad(ctx, [p.bLeft, p.bFront, plF, plL], '#cbd5e1', '#1e293b', 0.8 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, plR, plF], '#94a3b8', '#1e293b', 0.8 * invScale);

  // Subtle horizontal brick course hints (clean, low-noise rhythm)
  ctx.strokeStyle = 'rgba(82, 30, 18, 0.22)';
  ctx.lineWidth = 0.65 * invScale;
  ctx.beginPath();
  for (const frac of [0.24, 0.38, 0.65, 0.8]) {
    const z = h * frac;
    const bL = isoPtZ(u0, v0, z);
    const bF = isoPtZ(u1, v0, z);
    const bR = isoPtZ(u1, v1, z);
    ctx.moveTo(bL.x, bL.y);
    ctx.lineTo(bF.x, bF.y);
    ctx.lineTo(bR.x, bR.y);
  }
  ctx.stroke();

  // Cream horizontal stringcourse molding separating ground floor & 1st floor
  const beltZ0 = h * 0.49;
  const beltZ1 = beltZ0 + 2.3;
  const btL0 = isoPtZ(u0, v0, beltZ0);
  const btF0 = isoPtZ(u1, v0, beltZ0);
  const btR0 = isoPtZ(u1, v1, beltZ0);
  const btL1 = isoPtZ(u0, v0, beltZ1);
  const btF1 = isoPtZ(u1, v0, beltZ1);
  const btR1 = isoPtZ(u1, v1, beltZ1);
  drawIsoQuad(ctx, [btL0, btF0, btF1, btL1], '#f1e7d5', '#1e293b', 0.75 * invScale);
  drawIsoQuad(ctx, [btF0, btR0, btR1, btF1], '#d9ccb5', '#1e293b', 0.75 * invScale);

  // Determine which visible front face holds the main street-facing entrance
  const entranceOnRight = b.streetSide === 'uMax';
  const entranceWallLen = entranceOnRight ? lenV : lenU;
  const entHalfFrac = Math.min(0.14, Math.max(0.08, 10.5 / Math.max(24, entranceWallLen)));

  // Dynamically scale window column counts to actual wall lengths
  const drawSchoolWindows = (isRightWall: boolean, skipCenterGround: boolean) => {
    const wallLen = isRightWall ? lenV : lenU;
    const cols = Math.max(4, Math.min(12, Math.round(wallLen / 11.2)));
    const rows = [
      { z0: plinthH + 2.6, z1: beltZ0 - 2.6 },
      { z0: beltZ1 + 2.6, z1: h - 3.6 },
    ];
    for (let r = 0; r < rows.length; r++) {
      const { z0, z1 } = rows[r];
      for (let c = 0; c < cols; c++) {
        const f0 = 0.05 + (c / cols) * 0.9;
        const f1 = f0 + (0.9 / cols) * 0.64;
        const fMid = (f0 + f1) * 0.5;
        if (skipCenterGround && r === 0 && Math.abs(fMid - 0.5) < entHalfFrac + 0.03) continue;

        const w0 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f0, z0)
          : isoPtZ(u0 + lenU * f0, v0, z0);
        const w1 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f1, z0)
          : isoPtZ(u0 + lenU * f1, v0, z0);
        const w2 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f1, z1)
          : isoPtZ(u0 + lenU * f1, v0, z1);
        const w3 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f0, z1)
          : isoPtZ(u0 + lenU * f0, v0, z1);

        drawIsoQuad(
          ctx,
          [w0, w1, w2, w3],
          isRightWall ? '#93c5fd' : '#dbeafe',
          '#1e293b',
          0.8 * invScale
        );

        // Crisp white window cross-mullions (szprosy) + cream sill
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        const midBot = lerp2(w0, w1, 0.5);
        const midTop = lerp2(w3, w2, 0.5);
        const midLeft = lerp2(w0, w3, 0.52);
        const midRight = lerp2(w1, w2, 0.52);
        ctx.moveTo(midBot.x, midBot.y);
        ctx.lineTo(midTop.x, midTop.y);
        ctx.moveTo(midLeft.x, midLeft.y);
        ctx.lineTo(midRight.x, midRight.y);
        ctx.stroke();

        ctx.strokeStyle = '#f1e7d5';
        ctx.lineWidth = 1.1 * invScale;
        ctx.beginPath();
        ctx.moveTo(w0.x, w0.y);
        ctx.lineTo(w1.x, w1.y);
        ctx.stroke();
      }
    }
  };

  drawSchoolWindows(false, !entranceOnRight);
  drawSchoolWindows(true, entranceOnRight);

  // 2. Main double entrance with steps, canopy, signboard & school clock on street-facing front wall
  const drawEntrance = (onRight: boolean) => {
    const f0 = 0.5 - entHalfFrac;
    const f1 = 0.5 + entHalfFrac;
    const doorZ0 = 1.6;
    const doorZ1 = beltZ0 - 1.2;
    const ptOnWall = (f: number, z: number, out = 0) =>
      onRight
        ? isoPtZ(u1 + out, v0 + lenV * f, z)
        : isoPtZ(u0 + lenU * f, v0 - out, z);

    // 2 stone entrance steps protruding outward
    const st0 = ptOnWall(f0 - 0.02, 0, 0);
    const st1 = ptOnWall(f1 + 0.02, 0, 0);
    const st2 = ptOnWall(f1 + 0.02, 0, 3.6);
    const st3 = ptOnWall(f0 - 0.02, 0, 3.6);
    drawIsoQuad(ctx, [st0, st1, st2, st3], '#e2e8f0', '#1e293b', 0.85 * invScale);

    // Double timber-and-glass school doors
    const d0 = ptOnWall(f0, doorZ0, 0);
    const d1 = ptOnWall(f1, doorZ0, 0);
    const d2 = ptOnWall(f1, doorZ1, 0);
    const d3 = ptOnWall(f0, doorZ1, 0);
    drawIsoQuad(ctx, [d0, d1, d2, d3], '#334155', '#1e293b', 0.95 * invScale);

    // Center door mullion
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 0.85 * invScale;
    ctx.beginPath();
    const dm0 = lerp2(d0, d1, 0.5);
    const dm1 = lerp2(d3, d2, 0.5);
    ctx.moveTo(dm0.x, dm0.y);
    ctx.lineTo(dm1.x, dm1.y);
    ctx.stroke();

    // Protruding entrance canopy
    const cn0 = ptOnWall(f0 - 0.025, doorZ1 + 0.6, 0);
    const cn1 = ptOnWall(f1 + 0.025, doorZ1 + 0.6, 0);
    const cn2 = ptOnWall(f1 + 0.025, doorZ1 - 0.6, 4.2);
    const cn3 = ptOnWall(f0 - 0.025, doorZ1 - 0.6, 4.2);
    drawIsoQuad(ctx, [cn0, cn1, cn2, cn3], '#475569', '#1e293b', 0.9 * invScale);

    // Cream school plaque above the entrance + round school clock
    const sg0 = ptOnWall(f0 - 0.015, beltZ0 + 0.3, 0.2);
    const sg1 = ptOnWall(f1 + 0.015, beltZ0 + 0.3, 0.2);
    const sg2 = ptOnWall(f1 + 0.015, beltZ1 + 1.9, 0.2);
    const sg3 = ptOnWall(f0 - 0.015, beltZ1 + 1.9, 0.2);
    drawIsoQuad(ctx, [sg0, sg1, sg2, sg3], '#fef3c7', '#1e293b', 0.8 * invScale);

    const clockPt = ptOnWall(0.5, h - 1.5, 0.4);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.9 * invScale;
    ctx.beginPath();
    ctx.arc(clockPt.x, clockPt.y, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(clockPt.x, clockPt.y);
    ctx.lineTo(clockPt.x, clockPt.y - 1.6);
    ctx.moveTo(clockPt.x, clockPt.y);
    ctx.lineTo(clockPt.x + 1.3, clockPt.y + 0.4);
    ctx.stroke();
  };

  drawEntrance(entranceOnRight);

  // 3. Clean mansard / hipped dark burgundy-graphite roof with bright cornice trim & subtle ridge skylights
  const ov = 1.4;
  const eBack = isoPtZ(u0 - ov, v1 + ov, h);
  const eRight = isoPtZ(u1 + ov, v1 + ov, h);
  const eFront = isoPtZ(u1 + ov, v0 - ov, h);
  const eLeft = isoPtZ(u0 - ov, v0 - ov, h);

  const insetU = Math.min(18, lenU * 0.2);
  const insetV = Math.min(16, lenV * 0.22);
  const peakH = h + 11.5;
  const kBack = isoPtZ(u0 + insetU, v1 - insetV, peakH);
  const kRight = isoPtZ(u1 - insetU, v1 - insetV, peakH);
  const kFront = isoPtZ(u1 - insetU, v0 + insetV, peakH);
  const kLeft = isoPtZ(u0 + insetU, v0 + insetV, peakH);

  // Cream roof cornice band
  drawIsoQuad(ctx, [eBack, eRight, eFront, eLeft], '#e7decb', '#1e293b', 1.0 * invScale);
  // Sloped mansard roof facets
  drawIsoQuad(ctx, [eBack, eRight, kRight, kBack], '#4a2128', '#1e293b', 0.9 * invScale);
  drawIsoQuad(ctx, [eBack, eLeft, kLeft, kBack], '#5a2b33', '#1e293b', 0.9 * invScale);
  drawIsoQuad(ctx, [eLeft, eFront, kFront, kLeft], '#6e353e', '#1e293b', 0.95 * invScale);
  drawIsoQuad(ctx, [eFront, eRight, kRight, kFront], '#52262d', '#1e293b', 0.95 * invScale);
  // Clean flat crown ridge deck with subtle skylights (no flag)
  drawIsoQuad(ctx, [kBack, kRight, kFront, kLeft], '#7c3f49', '#1e293b', 0.95 * invScale);

  const alongU = lenU >= lenV;
  const skylightCount = Math.max(2, Math.min(3, Math.round(Math.max(lenU, lenV) / 38)));
  const deckU0 = u0 + insetU + 4;
  const deckU1 = u1 - insetU - 4;
  const deckV0 = v0 + insetV + 4;
  const deckV1 = v1 - insetV - 4;
  if (deckU1 > deckU0 + 6 && deckV1 > deckV0 + 6) {
    for (let si = 0; si < skylightCount; si++) {
      const f = (si + 0.5) / skylightCount;
      const su = alongU ? deckU0 + (deckU1 - deckU0) * f : (deckU0 + deckU1) * 0.5;
      const sv = alongU ? (deckV0 + deckV1) * 0.5 : deckV0 + (deckV1 - deckV0) * f;
      const halfS = alongU ? 5.0 : 3.2;
      const halfT = alongU ? 3.2 : 5.0;
      const sB = isoPtZ(su - halfS, sv + halfT, peakH + 1.4);
      const sR = isoPtZ(su + halfS, sv + halfT, peakH + 1.4);
      const sF = isoPtZ(su + halfS, sv - halfT, peakH + 1.4);
      const sL = isoPtZ(su - halfS, sv - halfT, peakH + 1.4);
      drawIsoQuad(ctx, [sB, sR, sF, sL], '#bae6fd', '#1e293b', 0.8 * invScale);
    }
  }
}

/**
 * Draws the 2-story modern-classic High School (`typ: 'liceum'`) with dynamically scaled
 * 3-floor window bays, warm cream-sandstone facade, dark stone plinth, contrasting navy
 * entrance/stairwell risalit, wide glazed entrance with canopy & steps, and flat roof with
 * attic parapet & skylights.
 */
function drawHighSchool3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  // 1. Main cream-sandstone walls
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], '#ede5d6', '#1e293b', 1.1 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], '#d2c7b4', '#1e293b', 1.1 * invScale);

  // Contrasting dark stone ground plinth
  const plinthH = 5.8;
  const plL = isoPtZ(u0, v0, plinthH);
  const plF = isoPtZ(u1, v0, plinthH);
  const plR = isoPtZ(u1, v1, plinthH);
  drawIsoQuad(ctx, [p.bLeft, p.bFront, plF, plL], '#475569', '#1e293b', 0.85 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, plR, plF], '#334155', '#1e293b', 0.85 * invScale);

  // Subtle floor divider bands (3 stories: ground + 2 upper floors)
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.22)';
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  for (const frac of [0.35, 0.67]) {
    const z = h * frac;
    const fL = isoPtZ(u0, v0, z);
    const fF = isoPtZ(u1, v0, z);
    const fR = isoPtZ(u1, v1, z);
    ctx.moveTo(fL.x, fL.y);
    ctx.lineTo(fF.x, fF.y);
    ctx.lineTo(fR.x, fR.y);
  }
  ctx.stroke();

  // Contrasting vertical dark-navy entrance & stairwell risalit centered on the front wall (v0)
  const midU = (u0 + u1) * 0.5;
  const risHalfW = Math.min(lenU * 0.16, 15.5);
  const risU0 = midU - risHalfW;
  const risU1 = midU + risHalfW;
  const rs0 = isoPtZ(risU0, v0, 0);
  const rs1 = isoPtZ(risU1, v0, 0);
  const rs2 = isoPtZ(risU1, v0, h);
  const rs3 = isoPtZ(risU0, v0, h);
  drawIsoQuad(ctx, [rs0, rs1, rs2, rs3], '#1e3a5f', '#1e293b', 1.0 * invScale);

  // Tall vertical glazed stairwell panels on upper floors of the navy risalit
  for (const [f0, f1] of [
    [0.12, 0.44],
    [0.56, 0.88],
  ] as const) {
    const gu0 = risU0 + (risU1 - risU0) * f0;
    const gu1 = risU0 + (risU1 - risU0) * f1;
    const g0 = isoPtZ(gu0, v0, h * 0.37);
    const g1 = isoPtZ(gu1, v0, h * 0.37);
    const g2 = isoPtZ(gu1, v0, h - 5.2);
    const g3 = isoPtZ(gu0, v0, h - 5.2);
    drawIsoQuad(ctx, [g0, g1, g2, g3], '#7dd3fc', '#0f172a', 0.8 * invScale);
  }

  // 2. Dynamically scaled 3-story classroom windows on both wings of front wall (v0) & side wall (u1)
  const floorBands: ReadonlyArray<[number, number]> = [
    [plinthH + 2.8, h * 0.35 - 2.4],
    [h * 0.35 + 3.0, h * 0.67 - 2.4],
    [h * 0.67 + 3.0, h - 4.6],
  ];

  const drawFrontWingWindows = (wU0: number, wU1: number) => {
    const wingLen = wU1 - wU0;
    const cols = Math.max(2, Math.min(6, Math.round(wingLen / 11.2)));
    for (const [z0, z1] of floorBands) {
      for (let c = 0; c < cols; c++) {
        const f0 = 0.07 + (c / cols) * 0.86;
        const f1 = f0 + (0.86 / cols) * 0.66;
        const wu0 = wU0 + wingLen * f0;
        const wu1 = wU0 + wingLen * f1;
        const w0 = isoPtZ(wu0, v0, z0);
        const w1 = isoPtZ(wu1, v0, z0);
        const w2 = isoPtZ(wu1, v0, z1);
        const w3 = isoPtZ(wu0, v0, z1);
        drawIsoQuad(ctx, [w0, w1, w2, w3], '#bae6fd', '#1e293b', 0.8 * invScale);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 0.65 * invScale;
        ctx.beginPath();
        const m0 = lerp2(w0, w1, 0.5);
        const m1 = lerp2(w3, w2, 0.5);
        ctx.moveTo(m0.x, m0.y);
        ctx.lineTo(m1.x, m1.y);
        ctx.stroke();
      }
    }
  };

  drawFrontWingWindows(u0 + 2.5, risU0 - 2.5);
  drawFrontWingWindows(risU1 + 2.5, u1 - 2.5);

  // Right side wall (u1): dynamic window count × 3 floors
  const sideCols = Math.max(4, Math.min(10, Math.round(lenV / 11.2)));
  for (const [z0, z1] of floorBands) {
    for (let c = 0; c < sideCols; c++) {
      const f0 = 0.06 + (c / sideCols) * 0.88;
      const f1 = f0 + (0.88 / sideCols) * 0.65;
      const w0 = isoPtZ(u1, v0 + lenV * f0, z0);
      const w1 = isoPtZ(u1, v0 + lenV * f1, z0);
      const w2 = isoPtZ(u1, v0 + lenV * f1, z1);
      const w3 = isoPtZ(u1, v0 + lenV * f0, z1);
      drawIsoQuad(ctx, [w0, w1, w2, w3], '#7dd3fc', '#1e293b', 0.8 * invScale);
    }
  }

  // 3. Wide glazed main entrance, concrete steps, modern dark canopy & school nameplate on v0
  const st0 = isoPtZ(risU0 - 1.6, v0, 0);
  const st1 = isoPtZ(risU1 + 1.6, v0, 0);
  const st2 = isoPtZ(risU1 + 1.6, v0 - 4.4, 0);
  const st3 = isoPtZ(risU0 - 1.6, v0 - 4.4, 0);
  drawIsoQuad(ctx, [st0, st1, st2, st3], '#cbd5e1', '#1e293b', 0.85 * invScale);

  const entZ0 = 1.8;
  const entZ1 = h * 0.31;
  const e0 = isoPtZ(risU0 + 2.0, v0, entZ0);
  const e1 = isoPtZ(risU1 - 2.0, v0, entZ0);
  const e2 = isoPtZ(risU1 - 2.0, v0, entZ1);
  const e3 = isoPtZ(risU0 + 2.0, v0, entZ1);
  drawIsoQuad(ctx, [e0, e1, e2, e3], '#38bdf8', '#0f172a', 0.95 * invScale);

  // Modern cantilevered dark-slate entrance canopy
  const cp0 = isoPtZ(risU0 - 1.4, v0, entZ1 + 0.8);
  const cp1 = isoPtZ(risU1 + 1.4, v0, entZ1 + 0.8);
  const cp2 = isoPtZ(risU1 + 1.4, v0 - 5.0, entZ1 + 0.4);
  const cp3 = isoPtZ(risU0 - 1.4, v0 - 5.0, entZ1 + 0.4);
  drawIsoQuad(ctx, [cp0, cp1, cp2, cp3], '#334155', '#0f172a', 0.95 * invScale);

  // School nameplate banner above canopy
  const plq0 = isoPtZ(risU0 + 1.0, v0 - 0.3, entZ1 + 1.6);
  const plq1 = isoPtZ(risU1 - 1.0, v0 - 0.3, entZ1 + 1.6);
  const plq2 = isoPtZ(risU1 - 1.0, v0 - 0.3, entZ1 + 4.8);
  const plq3 = isoPtZ(risU0 + 1.0, v0 - 0.3, entZ1 + 4.8);
  drawIsoQuad(ctx, [plq0, plq1, plq2, plq3], '#f8fafc', '#0f172a', 0.8 * invScale);

  // 4. Flat roof with light parapet attic trim & dynamically spaced skylights
  drawIsoQuad(ctx, [p.tBack, p.tRight, p.tFront, p.tLeft], '#e2ddd2', '#1e293b', 1.15 * invScale);
  const rPad = 3.4;
  const rdB = isoPtZ(u0 + rPad, v1 - rPad, h);
  const rdR = isoPtZ(u1 - rPad, v1 - rPad, h);
  const rdF = isoPtZ(u1 - rPad, v0 + rPad, h);
  const rdL = isoPtZ(u0 + rPad, v0 + rPad, h);
  drawIsoQuad(ctx, [rdB, rdR, rdF, rdL], '#64748b', '#1e293b', 0.9 * invScale);

  // Dynamically scaled glass skylights along the main roof axis
  const roofAlongU = lenU >= lenV;
  const skyCount = Math.max(2, Math.min(4, Math.round(Math.max(lenU, lenV) / 34)));
  const skyMidU = (u0 + u1) * 0.5;
  const skyMidV = (v0 + v1) * 0.5;
  for (let si = 0; si < skyCount; si++) {
    const f = (si + 0.5) / skyCount;
    const su = roofAlongU ? u0 + rPad + 6 + (lenU - (rPad + 6) * 2) * f : skyMidU;
    const sv = roofAlongU ? skyMidV : v0 + rPad + 6 + (lenV - (rPad + 6) * 2) * f;
    const halfU = roofAlongU ? 6.5 : 4.8;
    const halfV = roofAlongU ? 4.8 : 6.5;
    const skB = isoPtZ(su - halfU, sv + halfV, h + 3.0);
    const skR = isoPtZ(su + halfU, sv + halfV, h + 3.0);
    const skF = isoPtZ(su + halfU, sv - halfV, h + 3.0);
    const skL = isoPtZ(su - halfU, sv - halfV, h + 3.0);
    const sbL = isoPtZ(su - halfU, sv - halfV, h);
    const sbF = isoPtZ(su + halfU, sv - halfV, h);
    const sbR = isoPtZ(su + halfU, sv + halfV, h);
    drawIsoQuad(ctx, [sbL, sbF, skF, skL], '#334155', '#1e293b', 0.75 * invScale);
    drawIsoQuad(ctx, [sbF, sbR, skR, skF], '#1e293b', '#0f172a', 0.75 * invScale);
    drawIsoQuad(ctx, [skB, skR, skF, skL], '#bae6fd', '#1e293b', 0.85 * invScale);
  }
}

/**
 * Draws the spacious single-story Cafe / Pizzeria (`typ: 'kawiarnia'`) in warm brick-cream tones,
 * graphite-terracotta framed roof with rooftop signboard & brick pizza chimney, dynamically scaled
 * panoramic cafe display windows, and a wide striped awning over the street-facing main entrance.
 */
function drawCafe3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  // 1. Warm cream walls with terracotta brick lower dado
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], '#f5e6d3', '#1e293b', 1.1 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], '#dfcbb2', '#1e293b', 1.1 * invScale);

  const dadoH = h * 0.28;
  const dL = isoPtZ(u0, v0, dadoH);
  const dF = isoPtZ(u1, v0, dadoH);
  const dR = isoPtZ(u1, v1, dadoH);
  drawIsoQuad(ctx, [p.bLeft, p.bFront, dF, dL], '#c26546', '#1e293b', 0.85 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, dR, dF], '#9e4c32', '#1e293b', 0.85 * invScale);

  const entranceOnRight = b.streetSide === 'uMax';

  // Dynamically scale large sunlit cafe display windows + wide striped awning on the front facade
  const drawCafeFront = (onRight: boolean) => {
    const wallLen = onRight ? lenV : lenU;
    const pt = (f: number, z: number, out = 0) =>
      onRight
        ? isoPtZ(u1 + out, v0 + lenV * f, z)
        : isoPtZ(u0 + lenU * f, v0 - out, z);

    const winZ0 = dadoH + 1.2;
    const winZ1 = h - 4.5;
    const doorHalf = Math.min(0.13, Math.max(0.08, 7.5 / Math.max(24, wallLen)));
    const wingCols = Math.max(1, Math.min(4, Math.round((wallLen * (0.46 - doorHalf)) / 15)));

    // Left and right wing panoramic cafe display windows
    for (const [span0, span1] of [
      [0.05, 0.5 - doorHalf - 0.03],
      [0.5 + doorHalf + 0.03, 0.95],
    ] as const) {
      const span = span1 - span0;
      for (let c = 0; c < wingCols; c++) {
        const f0 = span0 + (c / wingCols) * span + 0.01;
        const f1 = span0 + ((c + 1) / wingCols) * span - 0.01;
        drawIsoQuad(
          ctx,
          [pt(f0, winZ0), pt(f1, winZ0), pt(f1, winZ1), pt(f0, winZ1)],
          onRight ? '#fde68a' : '#fef3c7',
          '#1e293b',
          0.9 * invScale
        );
      }
    }

    // Glazed double cafe entrance door in the center
    drawIsoQuad(
      ctx,
      [pt(0.5 - doorHalf, 1.0), pt(0.5 + doorHalf, 1.0), pt(0.5 + doorHalf, winZ1), pt(0.5 - doorHalf, winZ1)],
      '#78350f',
      '#1e293b',
      0.95 * invScale
    );
    drawIsoQuad(
      ctx,
      [
        pt(0.5 - doorHalf * 0.72, 4.8),
        pt(0.5 + doorHalf * 0.72, 4.8),
        pt(0.5 + doorHalf * 0.72, winZ1 - 1.2),
        pt(0.5 - doorHalf * 0.72, winZ1 - 1.2),
      ],
      '#fef3c7',
      '#1e293b',
      0.7 * invScale
    );

    // Wide striped cafe awning spanning the entire front facade
    const awT0 = pt(0.04, h - 3.6, 0);
    const awT1 = pt(0.96, h - 3.6, 0);
    const awB0 = pt(0.04, h - 7.4, 5.8);
    const awB1 = pt(0.96, h - 7.4, 5.8);
    drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], '#dc2626');
    const stripes = Math.max(8, Math.min(14, Math.round(wallLen / 6.5) * 2));
    for (let s = 1; s < stripes; s += 2) {
      const f0 = s / stripes;
      const f1 = (s + 1) / stripes;
      drawIsoQuad(
        ctx,
        [lerp2(awT0, awT1, f0), lerp2(awT0, awT1, f1), lerp2(awB0, awB1, f1), lerp2(awB0, awB1, f0)],
        '#fefce8'
      );
    }
    drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], undefined, '#1e293b', 0.9 * invScale);
    drawIsoQuad(
      ctx,
      [awB0, awB1, { x: awB1.x, y: awB1.y + 1.9 }, { x: awB0.x, y: awB0.y + 1.9 }],
      '#b91c1c',
      '#1e293b',
      0.75 * invScale
    );
  };

  // Dynamically scaled side wall display windows
  const drawCafeSide = (onRight: boolean) => {
    const wallLen = onRight ? lenV : lenU;
    const cols = Math.max(2, Math.min(6, Math.round(wallLen / 14)));
    const pt = (f: number, z: number) =>
      onRight ? isoPtZ(u1, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0, z);
    const winZ0 = dadoH + 1.4;
    const winZ1 = h - 4.8;
    for (let c = 0; c < cols; c++) {
      const f0 = 0.08 + (c / cols) * 0.84;
      const f1 = f0 + (0.84 / cols) * 0.72;
      drawIsoQuad(
        ctx,
        [pt(f0, winZ0), pt(f1, winZ0), pt(f1, winZ1), pt(f0, winZ1)],
        onRight ? '#fde68a' : '#fef3c7',
        '#1e293b',
        0.85 * invScale
      );
    }
  };

  drawCafeFront(entranceOnRight);
  drawCafeSide(!entranceOnRight);

  // 2. Graphite-terracotta framed roof with overhanging trim, rooftop signboard & pizza chimney
  const ov = 1.3;
  const rB = isoPtZ(u0 - ov, v1 + ov, h);
  const rR = isoPtZ(u1 + ov, v1 + ov, h);
  const rF = isoPtZ(u1 + ov, v0 - ov, h);
  const rL = isoPtZ(u0 - ov, v0 - ov, h);
  drawIsoQuad(ctx, [rB, rR, rF, rL], '#7c2d12', '#1e293b', 1.1 * invScale);

  const inPad = 3.2;
  const dkB = isoPtZ(u0 + inPad, v1 - inPad, h + 1.4);
  const dkR = isoPtZ(u1 - inPad, v1 - inPad, h + 1.4);
  const dkF = isoPtZ(u1 - inPad, v0 + inPad, h + 1.4);
  const dkL = isoPtZ(u0 + inPad, v0 + inPad, h + 1.4);
  drawIsoQuad(ctx, [dkB, dkR, dkF, dkL], '#475569', '#1e293b', 0.9 * invScale);

  // Rooftop cafe/pizzeria signboard mounted along the front roof edge
  const sgPt = (f: number, z: number) =>
    entranceOnRight
      ? isoPtZ(u1 - 2.2, v0 + lenV * f, z)
      : isoPtZ(u0 + lenU * f, v0 + 2.2, z);
  drawIsoQuad(
    ctx,
    [sgPt(0.32, h + 1.4), sgPt(0.68, h + 1.4), sgPt(0.68, h + 7.2), sgPt(0.32, h + 7.2)],
    '#fef3c7',
    '#1e293b',
    0.95 * invScale
  );
  // Warm terracotta accent stripe & golden pizza badge on rooftop sign
  const signMid = sgPt(0.5, h + 4.3);
  ctx.fillStyle = '#ea580c';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.8 * invScale;
  ctx.beginPath();
  ctx.arc(signMid.x, signMid.y, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Brick pizza-oven chimney near back corner
  const chU = u0 + 8;
  const chV = v1 - 8;
  const chH = h + 9.0;
  const cbL = isoPtZ(chU - 2.6, chV - 2.6, h + 1.2);
  const cbF = isoPtZ(chU + 2.6, chV - 2.6, h + 1.2);
  const cbR = isoPtZ(chU + 2.6, chV + 2.6, h + 1.2);
  const ctB = isoPtZ(chU - 2.6, chV + 2.6, chH);
  const ctL = isoPtZ(chU - 2.6, chV - 2.6, chH);
  const ctF = isoPtZ(chU + 2.6, chV - 2.6, chH);
  const ctR = isoPtZ(chU + 2.6, chV + 2.6, chH);
  drawIsoQuad(ctx, [cbL, cbF, ctF, ctL], '#b45309', '#1e293b', 0.8 * invScale);
  drawIsoQuad(ctx, [cbF, cbR, ctR, ctF], '#92400e', '#1e293b', 0.8 * invScale);
  drawIsoQuad(ctx, [ctB, ctR, ctF, ctL], '#334155', '#1e293b', 0.8 * invScale);
}

/**
 * Draws the 1-story Medical Clinic (`typ: 'przychodnia'`) in clean white & sky-blue tones,
 * dark graphite framed roof with rooftop skylight, dense dynamic rows of clinic windows,
 * and a covered main entrance with steps and a bold medical cross emblem above the doors.
 */
function drawClinic3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;

  // 1. Clean bright white-and-sky-blue walls with slate-blue base plinth
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], '#f8fafc', '#1e293b', 1.1 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], '#dbeafe', '#1e293b', 1.1 * invScale);

  const plinthH = 4.2;
  const plL = isoPtZ(u0, v0, plinthH);
  const plF = isoPtZ(u1, v0, plinthH);
  const plR = isoPtZ(u1, v1, plinthH);
  drawIsoQuad(ctx, [p.bLeft, p.bFront, plF, plL], '#64748b', '#1e293b', 0.8 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, plR, plF], '#475569', '#1e293b', 0.8 * invScale);

  // Subtle sky-blue horizontal accent band between ground floor and 1st floor
  const beltZ0 = h * 0.48;
  const beltZ1 = beltZ0 + 2.2;
  const btL0 = isoPtZ(u0, v0, beltZ0);
  const btF0 = isoPtZ(u1, v0, beltZ0);
  const btR0 = isoPtZ(u1, v1, beltZ0);
  const btL1 = isoPtZ(u0, v0, beltZ1);
  const btF1 = isoPtZ(u1, v0, beltZ1);
  const btR1 = isoPtZ(u1, v1, beltZ1);
  drawIsoQuad(ctx, [btL0, btF0, btF1, btL1], '#38bdf8', '#1e293b', 0.75 * invScale);
  drawIsoQuad(ctx, [btF0, btR0, btR1, btF1], '#0284c7', '#1e293b', 0.75 * invScale);

  const entranceOnRight = b.streetSide === 'uMax';
  const entWallLen = entranceOnRight ? lenV : lenU;
  const entHalfFrac = Math.min(0.16, Math.max(0.1, 10 / Math.max(24, entWallLen)));

  // 2. Dense dynamic 2-story clinic windows on both visible facades
  const drawClinicWindows = (isRightWall: boolean, skipCenterGround: boolean) => {
    const wallLen = isRightWall ? lenV : lenU;
    const cols = Math.max(4, Math.min(9, Math.round(wallLen / 10.5)));
    const rows = [
      { z0: plinthH + 2.4, z1: beltZ0 - 2.4 },
      { z0: beltZ1 + 2.4, z1: h - 3.6 },
    ];
    for (let r = 0; r < rows.length; r++) {
      const { z0, z1 } = rows[r];
      for (let c = 0; c < cols; c++) {
        const f0 = 0.05 + (c / cols) * 0.9;
        const f1 = f0 + (0.9 / cols) * 0.68;
        const fMid = (f0 + f1) * 0.5;
        if (skipCenterGround && r === 0 && Math.abs(fMid - 0.5) < entHalfFrac + 0.03) continue;

        const w0 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f0, z0)
          : isoPtZ(u0 + lenU * f0, v0, z0);
        const w1 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f1, z0)
          : isoPtZ(u0 + lenU * f1, v0, z0);
        const w2 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f1, z1)
          : isoPtZ(u0 + lenU * f1, v0, z1);
        const w3 = isRightWall
          ? isoPtZ(u1, v0 + lenV * f0, z1)
          : isoPtZ(u0 + lenU * f0, v0, z1);
        drawIsoQuad(
          ctx,
          [w0, w1, w2, w3],
          isRightWall ? '#7dd3fc' : '#bae6fd',
          '#1e293b',
          0.8 * invScale
        );
      }
    }
  };

  drawClinicWindows(false, !entranceOnRight);
  drawClinicWindows(true, entranceOnRight);

  // 3. Covered main entrance with steps, blue glass canopy & bold medical cross sign
  const ptOnFront = (f: number, z: number, out = 0) =>
    entranceOnRight
      ? isoPtZ(u1 + out, v0 + lenV * f, z)
      : isoPtZ(u0 + lenU * f, v0 - out, z);

  const f0 = 0.5 - entHalfFrac;
  const f1 = 0.5 + entHalfFrac;
  // Entrance steps
  drawIsoQuad(
    ctx,
    [ptOnFront(f0 - 0.02, 0, 0), ptOnFront(f1 + 0.02, 0, 0), ptOnFront(f1 + 0.02, 0, 3.8), ptOnFront(f0 - 0.02, 0, 3.8)],
    '#cbd5e1',
    '#1e293b',
    0.85 * invScale
  );
  // Sliding glass hospital doors
  drawIsoQuad(
    ctx,
    [ptOnFront(f0, 1.4), ptOnFront(f1, 1.4), ptOnFront(f1, beltZ0 - 1.0), ptOnFront(f0, beltZ0 - 1.0)],
    '#0284c7',
    '#0f172a',
    0.95 * invScale
  );
  // Protruding glass-and-steel canopy
  drawIsoQuad(
    ctx,
    [
      ptOnFront(f0 - 0.03, beltZ0 + 0.4, 0),
      ptOnFront(f1 + 0.03, beltZ0 + 0.4, 0),
      ptOnFront(f1 + 0.03, beltZ0 - 0.2, 4.6),
      ptOnFront(f0 - 0.03, beltZ0 - 0.2, 4.6),
    ],
    '#0ea5e9',
    '#0f172a',
    0.95 * invScale
  );

  // 4. Dark graphite framed roof with clean parapet & bright skylight
  const ov = 1.2;
  const rB = isoPtZ(u0 - ov, v1 + ov, h);
  const rR = isoPtZ(u1 + ov, v1 + ov, h);
  const rF = isoPtZ(u1 + ov, v0 - ov, h);
  const rL = isoPtZ(u0 - ov, v0 - ov, h);
  drawIsoQuad(ctx, [rB, rR, rF, rL], '#334155', '#1e293b', 1.15 * invScale);

  const inPad = 3.2;
  const dkB = isoPtZ(u0 + inPad, v1 - inPad, h + 1.0);
  const dkR = isoPtZ(u1 - inPad, v1 - inPad, h + 1.0);
  const dkF = isoPtZ(u1 - inPad, v0 + inPad, h + 1.0);
  const dkL = isoPtZ(u0 + inPad, v0 + inPad, h + 1.0);
  drawIsoQuad(ctx, [dkB, dkR, dkF, dkL], '#64748b', '#1e293b', 0.9 * invScale);

  // Central clinic roof skylight
  const midU = (u0 + u1) * 0.5;
  const midV = (v0 + v1) * 0.5;
  const sB = isoPtZ(midU - 7, midV + 5, h + 3.2);
  const sR = isoPtZ(midU + 7, midV + 5, h + 3.2);
  const sF = isoPtZ(midU + 7, midV - 5, h + 3.2);
  const sL = isoPtZ(midU - 7, midV - 5, h + 3.2);
  drawIsoQuad(ctx, [sB, sR, sF, sL], '#bae6fd', '#1e293b', 0.85 * invScale);

  // 5. Bold white-and-red medical cross emblem mounted cleanly on the front roof cornice above entrance
  const crossPt = ptOnFront(0.5, h + 5.2, -0.4);
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.0 * invScale;
  ctx.beginPath();
  ctx.arc(crossPt.x, crossPt.y, 5.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#dc2626';
  ctx.fillRect(crossPt.x - 1.5, crossPt.y - 3.9, 3.0, 7.8);
  ctx.fillRect(crossPt.x - 3.9, crossPt.y - 1.5, 7.8, 3.0);
}

/**
 * Draws a themed single-story retail service pavilion (`typ: 'kiosk'` with `height >= 21`):
 * 0: Bakery (amber), 1: Pharmacy (emerald green + cross), 2: Parcel Point (orange), 3: Florist (magenta).
 */
function drawServicePavilion3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const themes: ReadonlyArray<{
    wallL: string;
    wallR: string;
    awning: string;
    stripe: string;
    roof: string;
    badge: string;
  }> = [
    { wallL: '#fef3c7', wallR: '#fde68a', awning: '#d97706', stripe: '#fffbeb', roof: '#78350f', badge: '#f59e0b' },
    { wallL: '#f8fafc', wallR: '#e2e8f0', awning: '#059669', stripe: '#ecfdf5', roof: '#065f46', badge: '#10b981' },
    { wallL: '#f1f5f9', wallR: '#cbd5e1', awning: '#ea580c', stripe: '#fff7ed', roof: '#334155', badge: '#f97316' },
    { wallL: '#f0fdf4', wallR: '#dcfce7', awning: '#db2777', stripe: '#fdf2f8', roof: '#831843', badge: '#ec4899' },
  ];
  const theme = themes[b.colorVariant % themes.length];
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

  // Main pavilion walls & dark trim roof
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], theme.wallL, '#1e293b', 1.0 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], theme.wallR, '#1e293b', 1.0 * invScale);

  const frontOnRight = b.streetSide === 'uMax';
  const pt = (f: number, z: number, out = 0) =>
    frontOnRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

  // Bright shopfront display window + door
  drawIsoQuad(
    ctx,
    [pt(0.1, 3.0), pt(0.56, 3.0), pt(0.56, h - 4.5), pt(0.1, h - 4.5)],
    '#bae6fd',
    '#1e293b',
    0.85 * invScale
  );
  drawIsoQuad(
    ctx,
    [pt(0.64, 1.0), pt(0.88, 1.0), pt(0.88, h - 4.5), pt(0.64, h - 4.5)],
    '#334155',
    '#1e293b',
    0.85 * invScale
  );

  // Striped colorful storefront awning
  const awT0 = pt(0.06, h - 3.6, 0);
  const awT1 = pt(0.94, h - 3.6, 0);
  const awB0 = pt(0.06, h - 6.8, 4.2);
  const awB1 = pt(0.94, h - 6.8, 4.2);
  drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], theme.awning);
  for (let s = 1; s < 6; s += 2) {
    const f0 = s / 6;
    const f1 = (s + 1) / 6;
    drawIsoQuad(
      ctx,
      [lerp2(awT0, awT1, f0), lerp2(awT0, awT1, f1), lerp2(awB0, awB1, f1), lerp2(awB0, awB1, f0)],
      theme.stripe
    );
  }
  drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], undefined, '#1e293b', 0.85 * invScale);

  // Overhanging framed roof + small roof shop sign
  const ov = 0.9;
  const rB = isoPtZ(u0 - ov, v1 + ov, h);
  const rR = isoPtZ(u1 + ov, v1 + ov, h);
  const rF = isoPtZ(u1 + ov, v0 - ov, h);
  const rL = isoPtZ(u0 - ov, v0 - ov, h);
  drawIsoQuad(ctx, [rB, rR, rF, rL], theme.roof, '#1e293b', 1.05 * invScale);

  const badgePt = pt(0.5, h + 2.8, -1.0);
  ctx.fillStyle = theme.badge;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  ctx.arc(badgePt.x, badgePt.y, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Green pharmacy cross if variant === 1
  if (b.colorVariant % 4 === 1) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(badgePt.x - 0.8, badgePt.y - 2.1, 1.6, 4.2);
    ctx.fillRect(badgePt.x - 2.1, badgePt.y - 0.8, 4.2, 1.6);
  }
}

interface MarketChainTheme {
  wallL: string;
  wallR: string;
  panelAltL: string;
  panelAltR: string;
  plinthL: string;
  plinthR: string;
  friezeL: string;
  friezeR: string;
  stripeL: string;
  stripeR: string;
  pillarL: string;
  pillarR: string;
  signBgL: string;
  signBgR: string;
  signAccent: string;
  signSecondary: string;
  cartHandle: string;
  emblem: 'leaf' | 'star' | 'basket' | 'diamond';
}

const MARKET_CHAIN_THEMES: readonly MarketChainTheme[] = [
  // 0: Fresh Eco-Market (emerald green + crisp light warm-white facade)
  {
    wallL: '#f3f7f2',
    wallR: '#d7e2d5',
    panelAltL: '#eaf1e8',
    panelAltR: '#cdd9cb',
    plinthL: '#64748b',
    plinthR: '#475569',
    friezeL: '#16a34a',
    friezeR: '#15803d',
    stripeL: '#a3e635',
    stripeR: '#84cc16',
    pillarL: '#475569',
    pillarR: '#334155',
    signBgL: '#ffffff',
    signBgR: '#e2e8f0',
    signAccent: '#16a34a',
    signSecondary: '#84cc16',
    cartHandle: '#16a34a',
    emblem: 'leaf',
  },
  // 1: Warm Navy & Amber Hypermarket
  {
    wallL: '#eef2f6',
    wallR: '#cfd8e4',
    panelAltL: '#e2e8f0',
    panelAltR: '#c3cedd',
    plinthL: '#475569',
    plinthR: '#334155',
    friezeL: '#1e3a8a',
    friezeR: '#172554',
    stripeL: '#f59e0b',
    stripeR: '#d97706',
    pillarL: '#334155',
    pillarR: '#1e293b',
    signBgL: '#1e3a8a',
    signBgR: '#172554',
    signAccent: '#fbbf24',
    signSecondary: '#fef3c7',
    cartHandle: '#f59e0b',
    emblem: 'star',
  },
  // 2: Classic Red & Cream Market
  {
    wallL: '#faf3e8',
    wallR: '#e2d5c1',
    panelAltL: '#f2e8d9',
    panelAltR: '#d8cab4',
    plinthL: '#57534e',
    plinthR: '#44403c',
    friezeL: '#dc2626',
    friezeR: '#b91c1c',
    stripeL: '#fde047',
    stripeR: '#eab308',
    pillarL: '#475569',
    pillarR: '#334155',
    signBgL: '#fffbeb',
    signBgR: '#fef3c7',
    signAccent: '#dc2626',
    signSecondary: '#facc15',
    cartHandle: '#dc2626',
    emblem: 'basket',
  },
  // 3: Modern Graphite & Turquoise/Lime Market
  {
    wallL: '#e6ecf2',
    wallR: '#c5d0dc',
    panelAltL: '#dbe3ec',
    panelAltR: '#b8c5d3',
    plinthL: '#334155',
    plinthR: '#1e293b',
    friezeL: '#1e293b',
    friezeR: '#0f172a',
    stripeL: '#14b8a6',
    stripeR: '#0d9488',
    pillarL: '#334155',
    pillarR: '#1e293b',
    signBgL: '#1e293b',
    signBgR: '#0f172a',
    signAccent: '#2dd4bf',
    signSecondary: '#a3e635',
    cartHandle: '#14b8a6',
    emblem: 'diamond',
  },
];

/**
 * Detailed cartoon-style 3D vector renderer for supermarkets / retail halls (`typ: 'sklep'`).
 * Features 4 deterministic retail chain themes (`colorVariant % 4`), parking-oriented front entrance
 * with protruding 3D portico on slender pillars, raised geometric chain logo signboard, tall glazed
 * storefronts with promo posters, translucent blue polycarbonate shopping cart shelter with nested carts,
 * side delivery roller shutter with yellow-black bollards & canopy, and a detailed flat membrane roof
 * with skylights, HVAC units, and roof access hatch.
 */
function drawMarket3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const variant = Math.abs(b.colorVariant) % MARKET_CHAIN_THEMES.length;
  const theme = MARKET_CHAIN_THEMES[variant];
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const ink = '#1e293b';

  // Determine front (customer entrance) visible wall:
  // uMax -> right visible wall, vMin -> left visible wall; if parking lies behind (uMin/vMax),
  // place the attractive storefront + auxiliary portico on the longer camera-facing wall.
  const frontOnRight =
    b.streetSide === 'uMax'
      ? true
      : b.streetSide === 'vMin'
        ? false
        : lenV > lenU;
  const sideOnRight = !frontOnRight;
  const frontLen = frontOnRight ? lenV : lenU;
  const sideLen = sideOnRight ? lenV : lenU;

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

  const plinthH = 3.8;
  const friezeBot = h - 6.0;
  const stripeBot = friezeBot - 1.3;

  // 1. Main building shell (left sunlit SW wall + right shaded SE wall)
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], theme.wallL, ink, 1.15 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], theme.wallR, ink, 1.15 * invScale);

  // Subtle vertical composite cladding ribs & alternating panels on both visible walls
  const drawFacadePanels = (onRight: boolean) => {
    const wallLen = onRight ? lenV : lenU;
    const bays = Math.max(6, Math.round(wallLen / 13));
    for (let i = 0; i < bays; i++) {
      const f0 = i / bays;
      const f1 = (i + 1) / bays;
      if (i % 2 === 1) {
        drawWallQuad(
          onRight,
          f0,
          f1,
          plinthH,
          stripeBot,
          onRight ? theme.panelAltR : theme.panelAltL
        );
      }
      if (i > 0) {
        const a = wallPt(onRight, f0, plinthH);
        const c = wallPt(onRight, f0, stripeBot);
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.16)';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      }
    }
  };
  drawFacadePanels(false);
  drawFacadePanels(true);

  // Darker architectural base plinth wrapping both walls
  drawWallQuad(false, 0, 1, 0, plinthH, theme.plinthL, ink, 0.85);
  drawWallQuad(true, 0, 1, 0, plinthH, theme.plinthR, ink, 0.85);

  // Bold colored chain fascia band + secondary contrast stripe below roofline
  drawWallQuad(false, 0, 1, stripeBot, friezeBot, theme.stripeL, ink, 0.75);
  drawWallQuad(true, 0, 1, stripeBot, friezeBot, theme.stripeR, ink, 0.75);
  drawWallQuad(false, 0, 1, friezeBot, h, theme.friezeL, ink, 0.9);
  drawWallQuad(true, 0, 1, friezeBot, h, theme.friezeR, ink, 0.9);

  // 2. Front Facade: wide automatic glass entrance + tall promotional display windows
  const entCenter = frontOnRight ? 0.56 : 0.44;
  const entHalf = Math.min(0.14, Math.max(0.095, 16.5 / Math.max(60, frontLen)));
  const entF0 = entCenter - entHalf;
  const entF1 = entCenter + entHalf;

  // Storefront glass window bands flanking the entrance
  const promoColors = ['#fde047', '#fb7185', '#4ade80', '#38bdf8', '#fb923c'];
  const drawStorefrontSpan = (spanF0: number, spanF1: number, seedOffset: number) => {
    const spanLen = (spanF1 - spanF0) * frontLen;
    if (spanLen < 12) return;
    const winZ0 = plinthH + 0.6;
    const winZ1 = stripeBot - 1.2;
    const panes = Math.max(2, Math.round(spanLen / 13.5));

    // Outer dark aluminum storefront frame
    drawWallQuad(
      frontOnRight,
      spanF0,
      spanF1,
      winZ0,
      winZ1,
      frontOnRight ? '#7dd3fc' : '#bae6fd',
      ink,
      0.95
    );
    // Subtle dark lower interior shelf silhouette inside store
    drawWallQuad(
      frontOnRight,
      spanF0 + 0.004,
      spanF1 - 0.004,
      winZ0 + 0.3,
      winZ0 + 4.4,
      frontOnRight ? 'rgba(30, 41, 59, 0.36)' : 'rgba(51, 65, 85, 0.28)'
    );

    // Individual glass panes, diagonal reflections & colorful sale posters
    for (let pi = 0; pi < panes; pi++) {
      const pf0 = spanF0 + ((spanF1 - spanF0) * pi) / panes;
      const pf1 = spanF0 + ((spanF1 - spanF0) * (pi + 1)) / panes;
      const pw = pf1 - pf0;

      // Diagonal white reflection streak
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, pf0 + pw * 0.12, winZ1 - 0.4),
          wallPt(frontOnRight, pf0 + pw * 0.36, winZ1 - 0.4),
          wallPt(frontOnRight, pf0 + pw * 0.2, winZ0 + 0.6),
          wallPt(frontOnRight, pf0 + pw * 0.06, winZ0 + 0.6),
        ],
        'rgba(255, 255, 255, 0.42)'
      );

      // Promotional poster / sale banner inside alternating panes
      if ((pi + seedOffset + variant) % 2 === 0) {
        const posterColor = promoColors[(pi + seedOffset + variant) % promoColors.length];
        drawWallQuad(
          frontOnRight,
          pf0 + pw * 0.24,
          pf0 + pw * 0.78,
          winZ0 + 3.2,
          winZ1 - 2.6,
          posterColor,
          ink,
          0.6
        );
        // Tiny dark header strip on poster
        drawWallQuad(
          frontOnRight,
          pf0 + pw * 0.3,
          pf0 + pw * 0.72,
          winZ1 - 4.4,
          winZ1 - 3.3,
          'rgba(15, 23, 42, 0.65)'
        );
      }

      // Vertical aluminum mullion between panes
      if (pi > 0) {
        const m0 = wallPt(frontOnRight, pf0, winZ0);
        const m1 = wallPt(frontOnRight, pf0, winZ1);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 0.85 * invScale;
        ctx.beginPath();
        ctx.moveTo(m0.x, m0.y);
        ctx.lineTo(m1.x, m1.y);
        ctx.stroke();
      }
    }

    // Horizontal transom bar across upper storefront
    const tr0 = wallPt(frontOnRight, spanF0, winZ1 - 2.4);
    const tr1 = wallPt(frontOnRight, spanF1, winZ1 - 2.4);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.65)';
    ctx.lineWidth = 0.75 * invScale;
    ctx.beginPath();
    ctx.moveTo(tr0.x, tr0.y);
    ctx.lineTo(tr1.x, tr1.y);
    ctx.stroke();
  };

  drawStorefrontSpan(0.04, entF0 - 0.03, 0);
  drawStorefrontSpan(entF1 + 0.03, 0.96, 2);

  // Automatic double-sliding glazed entrance doors
  const doorTop = stripeBot - 0.5;
  // Dark welcome threshold mat on sidewalk
  drawIsoQuad(
    ctx,
    [
      wallPt(frontOnRight, entF0 - 0.01, 0.1, 0),
      wallPt(frontOnRight, entF1 + 0.01, 0.1, 0),
      wallPt(frontOnRight, entF1 + 0.01, 0.1, 4.6),
      wallPt(frontOnRight, entF0 - 0.01, 0.1, 4.6),
    ],
    '#334155',
    ink,
    0.7 * invScale
  );
  // Outer aluminum entrance portal frame
  drawWallQuad(frontOnRight, entF0, entF1, 0.2, doorTop, '#334155', ink, 1.0);
  // Warm illuminated interior vestibule visible behind glass doors
  const doorInner0 = entF0 + (entF1 - entF0) * 0.08;
  const doorInner1 = entF1 - (entF1 - entF0) * 0.08;
  const doorMid = (doorInner0 + doorInner1) * 0.5;
  drawWallQuad(frontOnRight, doorInner0, doorInner1, 0.6, doorTop - 0.9, '#fef3c7');
  drawWallQuad(frontOnRight, doorInner0, doorInner1, 0.6, 4.5, '#cbd5e1');
  // Twin translucent sliding glass leaves
  drawWallQuad(
    frontOnRight,
    doorInner0,
    doorMid - 0.004,
    0.6,
    doorTop - 1.0,
    'rgba(56, 189, 248, 0.54)',
    ink,
    0.8
  );
  drawWallQuad(
    frontOnRight,
    doorMid + 0.004,
    doorInner1,
    0.6,
    doorTop - 1.0,
    'rgba(125, 211, 252, 0.58)',
    ink,
    0.8
  );
  // Diagonal glass glare across both sliding doors
  drawIsoQuad(
    ctx,
    [
      wallPt(frontOnRight, doorInner0 + (doorInner1 - doorInner0) * 0.14, doorTop - 1.4),
      wallPt(frontOnRight, doorInner0 + (doorInner1 - doorInner0) * 0.34, doorTop - 1.4),
      wallPt(frontOnRight, doorInner0 + (doorInner1 - doorInner0) * 0.18, 2.2),
      wallPt(frontOnRight, doorInner0 + (doorInner1 - doorInner0) * 0.08, 2.2),
    ],
    'rgba(255, 255, 255, 0.48)'
  );
  // Horizontal metallic push-bars + sensor box above doors
  const pb0 = wallPt(frontOnRight, doorInner0 + 0.005, 6.2);
  const pb1 = wallPt(frontOnRight, doorInner1 - 0.005, 6.2);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.0 * invScale;
  ctx.beginPath();
  ctx.moveTo(pb0.x, pb0.y);
  ctx.lineTo(pb1.x, pb1.y);
  ctx.stroke();
  drawWallQuad(
    frontOnRight,
    entCenter - 0.028,
    entCenter + 0.028,
    doorTop - 1.6,
    doorTop - 0.4,
    '#0f172a'
  );

  // 3. Side Facade (Delivery & Service Zone): roller shutter gate, bumper bollards, rain canopy, staff door, vent & meter box
  const dockF0 = 0.14;
  const dockF1 = Math.min(0.46, dockF0 + Math.max(0.22, 26 / Math.max(60, sideLen)));
  const dockTop = stripeBot - 1.2;

  // Delivery roller shutter frame & corrugated metal slats
  drawWallQuad(sideOnRight, dockF0, dockF1, 0.4, dockTop, '#334155', ink, 1.0);
  drawWallQuad(
    sideOnRight,
    dockF0 + 0.014,
    dockF1 - 0.014,
    0.8,
    dockTop - 0.8,
    sideOnRight ? '#7b8a9e' : '#94a3b8',
    ink,
    0.8
  );
  for (let z = 2.6; z < dockTop - 1.2; z += 2.1) {
    const l0 = wallPt(sideOnRight, dockF0 + 0.016, z);
    const l1 = wallPt(sideOnRight, dockF1 - 0.016, z);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.46)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    ctx.moveTo(l0.x, l0.y);
    ctx.lineTo(l1.x, l1.y);
    ctx.stroke();
  }

  // Staff / technical door + tiny step & safety lamp
  const staffF0 = Math.min(0.62, dockF1 + 0.09);
  const staffF1 = Math.min(0.74, staffF0 + Math.max(0.075, 9.5 / Math.max(60, sideLen)));
  drawWallQuad(
    sideOnRight,
    staffF0,
    staffF1,
    0.6,
    13.6,
    sideOnRight ? '#475569' : '#64748b',
    ink,
    0.85
  );
  drawWallQuad(
    sideOnRight,
    staffF0 + (staffF1 - staffF0) * 0.26,
    staffF1 - (staffF1 - staffF0) * 0.26,
    8.6,
    11.8,
    '#bae6fd',
    ink,
    0.6
  );
  drawWallQuad(
    sideOnRight,
    (staffF0 + staffF1) * 0.5 - 0.014,
    (staffF0 + staffF1) * 0.5 + 0.014,
    14.4,
    15.5,
    '#fef08a',
    ink,
    0.55
  );

  // Exhaust ventilation louver grille & electrical utility meter box
  const ventF0 = Math.min(0.82, staffF1 + 0.07);
  const ventF1 = Math.min(0.94, ventF0 + 0.11);
  if (ventF1 > ventF0 + 0.04) {
    drawWallQuad(sideOnRight, ventF0, ventF1, 10.8, 16.0, '#334155', ink, 0.8);
    for (let z = 11.7; z <= 15.2; z += 1.15) {
      const vA = wallPt(sideOnRight, ventF0 + 0.01, z);
      const vB = wallPt(sideOnRight, ventF1 - 0.01, z);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 0.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(vA.x, vA.y);
      ctx.lineTo(vB.x, vB.y);
      ctx.stroke();
    }
    // Utility meter box below louver
    drawWallQuad(
      sideOnRight,
      ventF0 + 0.012,
      ventF1 - 0.025,
      4.8,
      9.4,
      sideOnRight ? '#94a3b8' : '#cbd5e1',
      ink,
      0.75
    );
    drawWallQuad(
      sideOnRight,
      ventF0 + 0.028,
      ventF0 + 0.045,
      7.4,
      8.5,
      '#facc15',
      ink,
      0.45
    );
  }

  // Yellow-black safety bollards flanking the delivery roller gate (back-to-front order)
  const bollardHalf = Math.min(0.014, 1.1 / Math.max(50, sideLen));
  const bollardFs = sideOnRight
    ? [dockF1 + 0.022, dockF0 - 0.022]
    : [dockF0 - 0.022, dockF1 + 0.022];
  for (let bi = 0; bi < bollardFs.length; bi++) {
    const bf = bollardFs[bi];
    const bb = wallBox(sideOnRight, bf - bollardHalf, bf + bollardHalf, 1.0, 2.8);
    drawIsoBox(
      ctx,
      bb.uMin,
      bb.uMax,
      bb.vMin,
      bb.vMax,
      0,
      5.0,
      { roof: '#facc15', leftWall: '#facc15', rightWall: '#eab308', outline: ink, ridge: 'none' },
      invScale,
      0.75
    );
    // Dark hazard collar band mid-bollard
    drawIsoBox(
      ctx,
      bb.uMin,
      bb.uMax,
      bb.vMin,
      bb.vMax,
      2.2,
      3.5,
      { roof: ink, leftWall: ink, rightWall: '#0f172a', outline: ink, ridge: 'none' },
      invScale,
      0.55
    );
  }

  // Small protruding steel rain canopy above the delivery roller gate
  const dockCanopyBox = wallBox(sideOnRight, dockF0 - 0.025, dockF1 + 0.025, 0, 4.6);
  drawIsoBox(
    ctx,
    dockCanopyBox.uMin,
    dockCanopyBox.uMax,
    dockCanopyBox.vMin,
    dockCanopyBox.vMax,
    dockTop - 0.2,
    dockTop + 1.5,
    {
      roof: '#64748b',
      leftWall: '#475569',
      rightWall: '#334155',
      outline: ink,
    },
    invScale,
    0.85
  );

  // 4. Flat Bitumen Membrane Roof with Raised Dark Parapet, Skylights, HVAC Units & Access Hatch
  const ov = 0.8;
  const parTop = h + 1.8;
  // Slightly overhanging dark parapet fascia lip
  drawIsoBox(
    ctx,
    u0 - ov,
    u1 + ov,
    v0 - ov,
    v1 + ov,
    h - 0.3,
    parTop,
    {
      roof: '#64748b',
      leftWall: '#334155',
      rightWall: '#1e293b',
      outline: ink,
      ridge: 'rgba(255, 255, 255, 0.22)',
    },
    invScale,
    1.1
  );

  // Recessed dark membrane roof deck inside the parapet wall
  const parIn = 3.0;
  const deckZ = h + 0.6;
  const dkB = isoPtZ(u0 + parIn, v1 - parIn, deckZ);
  const dkR = isoPtZ(u1 - parIn, v1 - parIn, deckZ);
  const dkF = isoPtZ(u1 - parIn, v0 + parIn, deckZ);
  const dkL = isoPtZ(u0 + parIn, v0 + parIn, deckZ);
  drawIsoQuad(ctx, [dkB, dkR, dkF, dkL], '#475569', ink, 0.85 * invScale);

  // Subtle inner vertical parapet lips along back-left (uMin) and back-right (vMax) for crisp depth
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

  // Rolled roofing membrane seam lines across roof deck
  const roofAlongU = lenU >= lenV;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.lineWidth = 0.75 * invScale;
  if (roofAlongU) {
    const seamCount = Math.max(4, Math.floor((lenV - parIn * 2) / 14));
    for (let si = 1; si < seamCount; si++) {
      const sv = v0 + parIn + ((lenV - parIn * 2) * si) / seamCount;
      const a = isoPtZ(u0 + parIn + 0.5, sv, deckZ);
      const c = isoPtZ(u1 - parIn - 0.5, sv, deckZ);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }
  } else {
    const seamCount = Math.max(4, Math.floor((lenU - parIn * 2) / 14));
    for (let si = 1; si < seamCount; si++) {
      const su = u0 + parIn + ((lenU - parIn * 2) * si) / seamCount;
      const a = isoPtZ(su, v0 + parIn + 0.5, deckZ);
      const c = isoPtZ(su, v1 - parIn - 0.5, deckZ);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }
  }

  // Build rooftop equipment list (2–3 elongated skylights, 2–3 HVAC units, 1 access hatch) and depth-sort back-to-front
  type RoofProp = {
    kind: 'skylight' | 'hvac' | 'hatch';
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
    hTop: number;
  };
  const roofProps: RoofProp[] = [];
  const innerU0 = u0 + parIn + 7;
  const innerU1 = u1 - parIn - 7;
  const innerV0 = v0 + parIn + 7;
  const innerV1 = v1 - parIn - 7;
  const inSpanU = Math.max(24, innerU1 - innerU0);
  const inSpanV = Math.max(24, innerV1 - innerV0);

  const skylightCount = Math.max(2, Math.min(3, Math.floor(Math.max(inSpanU, inSpanV) / 48)));
  for (let i = 0; i < skylightCount; i++) {
    const t = (i + 0.5) / skylightCount;
    if (roofAlongU) {
      const cu = innerU0 + inSpanU * t;
      const cv = innerV0 + inSpanV * 0.34;
      const hw = Math.min(18, (inSpanU / skylightCount) * 0.34);
      const hd = Math.min(7.5, inSpanV * 0.11);
      roofProps.push({
        kind: 'skylight',
        uMin: cu - hw,
        uMax: cu + hw,
        vMin: cv - hd,
        vMax: cv + hd,
        hTop: deckZ + 2.5,
      });
    } else {
      const cv = innerV0 + inSpanV * t;
      const cu = innerU0 + inSpanU * 0.66;
      const hw = Math.min(7.5, inSpanU * 0.11);
      const hd = Math.min(18, (inSpanV / skylightCount) * 0.34);
      roofProps.push({
        kind: 'skylight',
        uMin: cu - hw,
        uMax: cu + hw,
        vMin: cv - hd,
        vMax: cv + hd,
        hTop: deckZ + 2.5,
      });
    }
  }

  // 2–3 Industrial HVAC units along the mechanical strip of the roof
  const hvacCount = Math.max(2, Math.min(3, Math.floor(Math.max(inSpanU, inSpanV) / 56) + 1));
  for (let i = 0; i < hvacCount; i++) {
    const t = 0.22 + (hvacCount > 1 ? (i / (hvacCount - 1)) * 0.52 : 0.26);
    if (roofAlongU) {
      const cu = innerU0 + inSpanU * t;
      const cv = innerV0 + inSpanV * 0.76;
      roofProps.push({
        kind: 'hvac',
        uMin: cu - 7.0,
        uMax: cu + 7.0,
        vMin: cv - 5.5,
        vMax: cv + 5.5,
        hTop: deckZ + (i % 2 === 0 ? 4.8 : 4.1),
      });
    } else {
      const cv = innerV0 + inSpanV * t;
      const cu = innerU0 + inSpanU * 0.24;
      roofProps.push({
        kind: 'hvac',
        uMin: cu - 5.5,
        uMax: cu + 5.5,
        vMin: cv - 7.0,
        vMax: cv + 7.0,
        hTop: deckZ + (i % 2 === 0 ? 4.8 : 4.1),
      });
    }
  }

  // Roof access hatch near rear corner
  const hatchU = roofAlongU ? innerU1 - 8 : innerU0 + 7;
  const hatchV = roofAlongU ? innerV1 - 8 : innerV1 - 8;
  roofProps.push({
    kind: 'hatch',
    uMin: hatchU - 4.5,
    uMax: hatchU + 4.5,
    vMin: hatchV - 4.5,
    vMax: hatchV + 4.5,
    hTop: deckZ + 2.6,
  });

  // Depth-sort rooftop props back-to-front by isometric depth (u - v)
  roofProps.sort(
    (a, c) => a.uMin + a.uMax - (a.vMin + a.vMax) - (c.uMin + c.uMax - (c.vMin + c.vMax))
  );

  for (let i = 0; i < roofProps.length; i++) {
    const rp = roofProps[i];
    if (rp.kind === 'skylight') {
      drawIsoBox(
        ctx,
        rp.uMin,
        rp.uMax,
        rp.vMin,
        rp.vMax,
        deckZ,
        rp.hTop,
        {
          roof: '#bae6fd',
          leftWall: '#475569',
          rightWall: '#334155',
          outline: ink,
        },
        invScale,
        0.8
      );
      // Skylight cross-mullions & crisp glass glint
      const skyU = rp.uMax - rp.uMin;
      const skyV = rp.vMax - rp.vMin;
      const steps = 3;
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.58)';
      ctx.lineWidth = 0.65 * invScale;
      for (let s = 1; s < steps; s++) {
        const frac = s / steps;
        const p0 =
          skyU >= skyV
            ? isoPtZ(rp.uMin + skyU * frac, rp.vMin, rp.hTop)
            : isoPtZ(rp.uMin, rp.vMin + skyV * frac, rp.hTop);
        const p1 =
          skyU >= skyV
            ? isoPtZ(rp.uMin + skyU * frac, rp.vMax, rp.hTop)
            : isoPtZ(rp.uMax, rp.vMin + skyV * frac, rp.hTop);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      // Subtle specular glass streak along skylight center
      const g0 = isoPtZ(rp.uMin + skyU * 0.12, rp.vMin + skyV * 0.25, rp.hTop);
      const g1 = isoPtZ(rp.uMax - skyU * 0.12, rp.vMax - skyV * 0.25, rp.hTop);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(g0.x, g0.y);
      ctx.lineTo(g1.x, g1.y);
      ctx.stroke();
    } else if (rp.kind === 'hvac') {
      drawIsoBox(
        ctx,
        rp.uMin,
        rp.uMax,
        rp.vMin,
        rp.vMax,
        deckZ,
        rp.hTop,
        {
          roof: '#e2e8f0',
          leftWall: '#cbd5e1',
          rightWall: '#94a3b8',
          outline: ink,
        },
        invScale,
        0.8
      );
      // Dark circular fan grille on top of HVAC unit
      const fanC = isoPtZ((rp.uMin + rp.uMax) * 0.5, (rp.vMin + rp.vMax) * 0.5, rp.hTop + 0.1);
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      ctx.ellipse(fanC.x, fanC.y, 4.2, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 0.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(fanC.x - 3.0, fanC.y);
      ctx.lineTo(fanC.x + 3.0, fanC.y);
      ctx.moveTo(fanC.x, fanC.y - 1.5);
      ctx.lineTo(fanC.x, fanC.y + 1.5);
      ctx.stroke();
    } else {
      // Roof access hatch
      drawIsoBox(
        ctx,
        rp.uMin,
        rp.uMax,
        rp.vMin,
        rp.vMax,
        deckZ,
        rp.hTop,
        {
          roof: '#94a3b8',
          leftWall: '#64748b',
          rightWall: '#475569',
          outline: ink,
        },
        invScale,
        0.8
      );
    }
  }

  // 5. Protruding Front Structures: Entrance Portico on 3 Slender Pillars + Shopping Cart Shelter
  // Determine placement & draw whichever sits further back first for exact 3D Painter's order
  const canopyF0 = Math.max(0.03, entF0 - 0.04);
  const canopyF1 = Math.min(0.97, entF1 + 0.06);

  const cartSpan = Math.min(0.2, Math.max(0.13, 25 / Math.max(60, frontLen)));
  let cartF0 = canopyF1 + 0.05;
  let cartF1 = cartF0 + cartSpan;
  if (cartF1 > 0.95) {
    cartF1 = canopyF0 - 0.05;
    cartF0 = Math.max(0.04, cartF1 - cartSpan);
  }
  const hasCartShelter = cartF1 - cartF0 >= 0.09;

  const drawEntrancePortico = () => {
    const portOut = 9.6;
    const portBot = stripeBot - 0.4;
    const portTop = h - 2.6;

    // Ground shadow cast beneath the protruding portico
    drawIsoQuad(
      ctx,
      [
        wallPt(frontOnRight, canopyF0, 0.05, 0.2),
        wallPt(frontOnRight, canopyF1, 0.05, 0.2),
        wallPt(frontOnRight, canopyF1, 0.05, portOut + 1.2),
        wallPt(frontOnRight, canopyF0, 0.05, portOut + 1.2),
      ],
      'rgba(15, 23, 42, 0.22)'
    );

    // 3 slender 3D support pillars (left outer, right-of-doors, right outer) drawn back-to-front
    const pHalf = Math.min(0.011, 1.15 / Math.max(60, frontLen));
    const pMid = canopyF0 + (canopyF1 - canopyF0) * 0.72;
    const rawPillars = [canopyF0 + pHalf * 1.8, pMid, canopyF1 - pHalf * 1.8];
    const orderedPillars = frontOnRight ? [...rawPillars].reverse() : rawPillars;

    for (let i = 0; i < orderedPillars.length; i++) {
      const pf = orderedPillars[i];
      // Concrete protective plinth boot at pillar base
      const bootBox = wallBox(frontOnRight, pf - pHalf * 1.35, pf + pHalf * 1.35, portOut - 2.4, portOut - 0.2);
      drawIsoBox(
        ctx,
        bootBox.uMin,
        bootBox.uMax,
        bootBox.vMin,
        bootBox.vMax,
        0,
        2.0,
        {
          roof: '#94a3b8',
          leftWall: '#64748b',
          rightWall: '#475569',
          outline: ink,
          ridge: 'none',
        },
        invScale,
        0.7
      );
      // Slender painted steel column rising to canopy underside
      const colBox = wallBox(frontOnRight, pf - pHalf, pf + pHalf, portOut - 2.0, portOut - 0.6);
      drawIsoBox(
        ctx,
        colBox.uMin,
        colBox.uMax,
        colBox.vMin,
        colBox.vMax,
        2.0,
        portBot,
        {
          roof: theme.pillarL,
          leftWall: theme.pillarL,
          rightWall: theme.pillarR,
          outline: ink,
          ridge: 'none',
        },
        invScale,
        0.75
      );
    }

    // 3D extruded overhanging portico canopy slab with chain-colored fascia & stripe
    const canBox = wallBox(frontOnRight, canopyF0, canopyF1, 0, portOut);
    drawIsoBox(
      ctx,
      canBox.uMin,
      canBox.uMax,
      canBox.vMin,
      canBox.vMax,
      portBot,
      portTop,
      {
        roof: '#cbd5e1',
        leftWall: theme.friezeL,
        rightWall: theme.friezeR,
        outline: ink,
      },
      invScale,
      1.0
    );
    // Secondary accent stripe along bottom edge of portico fascia
    drawWallQuad(
      frontOnRight,
      canopyF0,
      canopyF1,
      portBot,
      portBot + 1.1,
      frontOnRight ? theme.stripeR : theme.stripeL,
      ink,
      0.65,
      portOut
    );
    // Subtle warm under-canopy downlight glow line
    const glow0 = wallPt(frontOnRight, canopyF0 + 0.02, portBot - 0.2, portOut - 0.6);
    const glow1 = wallPt(frontOnRight, canopyF1 - 0.02, portBot - 0.2, portOut - 0.6);
    ctx.strokeStyle = 'rgba(254, 243, 199, 0.72)';
    ctx.lineWidth = 1.0 * invScale;
    ctx.beginPath();
    ctx.moveTo(glow0.x, glow0.y);
    ctx.lineTo(glow1.x, glow1.y);
    ctx.stroke();

    // Raised 3D chain signboard + geometric emblem mounted cleanly above the portico entrance
    const signHalf = (canopyF1 - canopyF0) * 0.36;
    const signMidF = (canopyF0 + canopyF1) * 0.5;
    const signF0 = signMidF - signHalf;
    const signF1 = signMidF + signHalf;
    const signBot = portTop;
    const signTop = h + 4.4;
    const signOut = portOut - 0.2;
    const signBox = wallBox(frontOnRight, signF0, signF1, signOut - 1.8, signOut);

    drawIsoBox(
      ctx,
      signBox.uMin,
      signBox.uMax,
      signBox.vMin,
      signBox.vMax,
      signBot,
      signTop,
      {
        roof: theme.friezeL,
        leftWall: theme.signBgL,
        rightWall: theme.signBgR,
        outline: ink,
      },
      invScale,
      0.95
    );

    // Inner brand accent border strip + clean geometric emblem mapped strictly on sign plane
    const sw = signF1 - signF0;
    const sZMid = (signBot + signTop) * 0.5;
    const sH = signTop - signBot;
    drawWallQuad(
      frontOnRight,
      signF0 + sw * 0.04,
      signF1 - sw * 0.04,
      signBot + 0.5,
      signBot + 1.35,
      theme.signSecondary,
      undefined,
      0,
      signOut
    );

    const emF = signF0 + sw * 0.26;
    const emW = sw * 0.16;
    const emZ = sZMid + 0.35;
    const emR = sH * 0.28;

    if (theme.emblem === 'leaf') {
      // Stylized green eco-leaf polygon + white central vein
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, emF - emW, emZ - emR * 0.6, signOut),
          wallPt(frontOnRight, emF, emZ - emR, signOut),
          wallPt(frontOnRight, emF + emW * 1.1, emZ + emR, signOut),
          wallPt(frontOnRight, emF - emW * 0.15, emZ + emR * 0.75, signOut),
        ],
        theme.signAccent,
        ink,
        0.65 * invScale
      );
      const vA = wallPt(frontOnRight, emF - emW * 0.65, emZ - emR * 0.4, signOut);
      const vB = wallPt(frontOnRight, emF + emW * 0.7, emZ + emR * 0.65, signOut);
      ctx.strokeStyle = '#fefce8';
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      ctx.moveTo(vA.x, vA.y);
      ctx.lineTo(vB.x, vB.y);
      ctx.stroke();
    } else if (theme.emblem === 'star') {
      // Crisp 4-pointed golden hypermarket star
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, emF, emZ + emR * 1.1, signOut),
          wallPt(frontOnRight, emF + emW * 0.45, emZ + emR * 0.32, signOut),
          wallPt(frontOnRight, emF + emW * 1.1, emZ, signOut),
          wallPt(frontOnRight, emF + emW * 0.45, emZ - emR * 0.32, signOut),
          wallPt(frontOnRight, emF, emZ - emR * 1.1, signOut),
          wallPt(frontOnRight, emF - emW * 0.45, emZ - emR * 0.32, signOut),
          wallPt(frontOnRight, emF - emW * 1.1, emZ, signOut),
          wallPt(frontOnRight, emF - emW * 0.45, emZ + emR * 0.32, signOut),
        ],
        theme.signAccent,
        ink,
        0.6 * invScale
      );
    } else if (theme.emblem === 'basket') {
      // Bold crimson shopping basket + arched handle
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, emF - emW * 0.72, emZ - emR * 0.85, signOut),
          wallPt(frontOnRight, emF + emW * 0.72, emZ - emR * 0.85, signOut),
          wallPt(frontOnRight, emF + emW * 0.96, emZ + emR * 0.35, signOut),
          wallPt(frontOnRight, emF - emW * 0.96, emZ + emR * 0.35, signOut),
        ],
        theme.signAccent,
        ink,
        0.65 * invScale
      );
      const hL = wallPt(frontOnRight, emF - emW * 0.55, emZ + emR * 0.35, signOut);
      const hTop = wallPt(frontOnRight, emF, emZ + emR * 1.15, signOut);
      const hR = wallPt(frontOnRight, emF + emW * 0.55, emZ + emR * 0.35, signOut);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.moveTo(hL.x, hL.y);
      ctx.lineTo(hTop.x, hTop.y);
      ctx.lineTo(hR.x, hR.y);
      ctx.stroke();
    } else {
      // Modern turquoise + lime geometric twin diamond mark
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, emF - emW * 0.95, emZ, signOut),
          wallPt(frontOnRight, emF - emW * 0.15, emZ + emR * 0.95, signOut),
          wallPt(frontOnRight, emF + emW * 0.5, emZ, signOut),
          wallPt(frontOnRight, emF - emW * 0.15, emZ - emR * 0.95, signOut),
        ],
        theme.signAccent,
        ink,
        0.6 * invScale
      );
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, emF + emW * 0.05, emZ, signOut),
          wallPt(frontOnRight, emF + emW * 0.65, emZ + emR * 0.75, signOut),
          wallPt(frontOnRight, emF + emW * 1.15, emZ, signOut),
          wallPt(frontOnRight, emF + emW * 0.65, emZ - emR * 0.75, signOut),
        ],
        theme.signSecondary,
        ink,
        0.55 * invScale
      );
    }

    // Two clean bold stylized brand bars beside the geometric emblem (crisp at any zoom, no blurry text)
    drawWallQuad(
      frontOnRight,
      signF0 + sw * 0.46,
      signF1 - sw * 0.1,
      emZ + 0.15,
      emZ + emR * 0.82,
      theme.signAccent,
      undefined,
      0,
      signOut
    );
    drawWallQuad(
      frontOnRight,
      signF0 + sw * 0.46,
      signF1 - sw * 0.24,
      emZ - emR * 0.72,
      emZ - 0.12,
      theme.signSecondary,
      undefined,
      0,
      signOut
    );
  };

  const drawCartShelter = () => {
    if (!hasCartShelter) return;
    const out0 = 1.8;
    const out1 = 9.4;
    const shEave = 7.4;
    const shApex = 9.3;

    // Concrete cart bay floor pad + soft shelter shadow
    drawIsoQuad(
      ctx,
      [
        wallPt(frontOnRight, cartF0, 0.05, out0),
        wallPt(frontOnRight, cartF1, 0.05, out0),
        wallPt(frontOnRight, cartF1, 0.05, out1),
        wallPt(frontOnRight, cartF0, 0.05, out1),
      ],
      'rgba(15, 23, 42, 0.18)',
      'rgba(100, 116, 139, 0.75)',
      0.8 * invScale
    );

    // Back steel posts & rear bumper bar
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.05 * invScale;
    const backPostFs = [cartF0 + 0.006, cartF1 - 0.006];
    for (let i = 0; i < backPostFs.length; i++) {
      const p0 = wallPt(frontOnRight, backPostFs[i], 0, out0 + 0.5);
      const p1 = wallPt(frontOnRight, backPostFs[i], shEave, out0 + 0.5);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    const rb0 = wallPt(frontOnRight, cartF0 + 0.006, 2.8, out0 + 0.5);
    const rb1 = wallPt(frontOnRight, cartF1 - 0.006, 2.8, out0 + 0.5);
    ctx.beginPath();
    ctx.moveTo(rb0.x, rb0.y);
    ctx.lineTo(rb1.x, rb1.y);
    ctx.stroke();

    // Row of 4 cartoon silver shopping carts with brand-colored handles inside the shelter (back-to-front)
    const cartCount = 4;
    const innerPad = (cartF1 - cartF0) * 0.09;
    const usableSpan = cartF1 - cartF0 - innerPad * 2;
    const slotW = usableSpan / cartCount;
    const indices = frontOnRight ? [3, 2, 1, 0] : [0, 1, 2, 3];

    for (let idx = 0; idx < indices.length; idx++) {
      const ci = indices[idx];
      const cf0 = cartF0 + innerPad + ci * slotW + slotW * 0.14;
      const cf1 = cartF0 + innerPad + (ci + 1) * slotW - slotW * 0.14;
      const cOut0 = out0 + 1.4;
      const cOut1 = out1 - 1.4;

      // Tiny dark wheels/undercarriage shadow
      const wh0 = wallPt(frontOnRight, (cf0 + cf1) * 0.5, 0.5, cOut0 + 0.8);
      const wh1 = wallPt(frontOnRight, (cf0 + cf1) * 0.5, 0.5, cOut1 - 0.6);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(wh0.x, wh0.y);
      ctx.lineTo(wh1.x, wh1.y);
      ctx.stroke();

      // Silver wire shopping basket
      const cBox = wallBox(frontOnRight, cf0, cf1, cOut0, cOut1 - 0.8);
      drawIsoBox(
        ctx,
        cBox.uMin,
        cBox.uMax,
        cBox.vMin,
        cBox.vMax,
        1.5,
        4.3,
        {
          roof: '#e2e8f0',
          leftWall: '#cbd5e1',
          rightWall: '#94a3b8',
          outline: '#334155',
          ridge: 'none',
        },
        invScale,
        0.65
      );

      // Colored brand plastic push-handle at outer end of cart
      const hA = wallPt(frontOnRight, cf0, 4.9, cOut1 - 0.2);
      const hB = wallPt(frontOnRight, cf1, 4.9, cOut1 - 0.2);
      const hStemA = wallPt(frontOnRight, cf0, 3.8, cOut1 - 0.8);
      const hStemB = wallPt(frontOnRight, cf1, 3.8, cOut1 - 0.8);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      ctx.moveTo(hStemA.x, hStemA.y);
      ctx.lineTo(hA.x, hA.y);
      ctx.moveTo(hStemB.x, hStemB.y);
      ctx.lineTo(hB.x, hB.y);
      ctx.stroke();

      ctx.strokeStyle = theme.cartHandle;
      ctx.lineWidth = 1.35 * invScale;
      ctx.beginPath();
      ctx.moveTo(hA.x, hA.y);
      ctx.lineTo(hB.x, hB.y);
      ctx.stroke();
    }

    // Front steel shelter posts + side protective rails
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.05 * invScale;
    for (let i = 0; i < backPostFs.length; i++) {
      const fPost = backPostFs[i];
      const fp0 = wallPt(frontOnRight, fPost, 0, out1 - 0.4);
      const fp1 = wallPt(frontOnRight, fPost, shEave, out1 - 0.4);
      const railB = wallPt(frontOnRight, fPost, 2.8, out0 + 0.5);
      const railF = wallPt(frontOnRight, fPost, 2.8, out1 - 0.4);
      ctx.beginPath();
      ctx.moveTo(fp0.x, fp0.y);
      ctx.lineTo(fp1.x, fp1.y);
      ctx.moveTo(railB.x, railB.y);
      ctx.lineTo(railF.x, railF.y);
      ctx.stroke();
    }

    // Translucent bluish arched polycarbonate canopy roof (3 smooth arched segments)
    const archFs = [
      cartF0,
      cartF0 + (cartF1 - cartF0) * 0.28,
      cartF0 + (cartF1 - cartF0) * 0.72,
      cartF1,
    ];
    const archZs = [shEave, shApex, shApex, shEave];
    const segFills = [
      'rgba(147, 197, 253, 0.52)',
      'rgba(186, 230, 253, 0.62)',
      'rgba(125, 211, 252, 0.46)',
    ];
    const segOrder = frontOnRight ? [2, 1, 0] : [0, 1, 2];

    for (let si = 0; si < segOrder.length; si++) {
      const k = segOrder[si];
      drawIsoQuad(
        ctx,
        [
          wallPt(frontOnRight, archFs[k], archZs[k], out0),
          wallPt(frontOnRight, archFs[k + 1], archZs[k + 1], out0),
          wallPt(frontOnRight, archFs[k + 1], archZs[k + 1], out1),
          wallPt(frontOnRight, archFs[k], archZs[k], out1),
        ],
        segFills[k],
        'rgba(30, 41, 59, 0.55)',
        0.7 * invScale
      );
    }

    // Crisp curved dark steel arch ribs along back, center & front edge of shelter
    const ribOuts = [out0, (out0 + out1) * 0.5, out1];
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.85 * invScale;
    for (let ri = 0; ri < ribOuts.length; ri++) {
      const ro = ribOuts[ri];
      ctx.beginPath();
      for (let ai = 0; ai < archFs.length; ai++) {
        const pt = wallPt(frontOnRight, archFs[ai], archZs[ai], ro);
        if (ai === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }

    // Glossy white polycarbonate highlight streak along crown
    const hl0 = wallPt(frontOnRight, (archFs[1] + archFs[2]) * 0.5, shApex + 0.1, out0 + 0.8);
    const hl1 = wallPt(frontOnRight, (archFs[1] + archFs[2]) * 0.5, shApex + 0.1, out1 - 0.8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 0.9 * invScale;
    ctx.beginPath();
    ctx.moveTo(hl0.x, hl0.y);
    ctx.lineTo(hl1.x, hl1.y);
    ctx.stroke();
  };

  // Draw portico & cart shelter strictly back-to-front along the visible front wall
  const cartFurtherBack = frontOnRight ? cartF0 > canopyF0 : cartF0 < canopyF0;
  if (cartFurtherBack) {
    drawCartShelter();
    drawEntrancePortico();
  } else {
    drawEntrancePortico();
    drawCartShelter();
  }
}

interface SmallKioskTheme {
  wallL: string;
  wallR: string;
  plinthL: string;
  plinthR: string;
  friezeL: string;
  friezeR: string;
  awningMain: string;
  awningStripe: string;
  valance: string;
  roof: string;
  counterTop: string;
  windowGlass: string;
  accent: string;
  kind: 'press' | 'florist' | 'bakery' | 'service';
}

const SMALL_KIOSK_THEMES: readonly SmallKioskTheme[] = [
  // 0: Prasa / Kiosk Ruchu (emerald green + mint-cream)
  {
    wallL: '#ecfdf5',
    wallR: '#cceee0',
    plinthL: '#065f46',
    plinthR: '#064e3b',
    friezeL: '#10b981',
    friezeR: '#059669',
    awningMain: '#059669',
    awningStripe: '#ffffff',
    valance: '#047857',
    roof: '#334155',
    counterTop: '#64748b',
    windowGlass: '#bae6fd',
    accent: '#fbbf24',
    kind: 'press',
  },
  // 1: Kwiaciarnia (florist magenta-rose + blush pastel)
  {
    wallL: '#fdf2f8',
    wallR: '#f1d2e3',
    plinthL: '#831843',
    plinthR: '#6b1236',
    friezeL: '#ec4899',
    friezeR: '#db2777',
    awningMain: '#db2777',
    awningStripe: '#fff1f2',
    valance: '#be185d',
    roof: '#4c1d38',
    counterTop: '#92400e',
    windowGlass: '#e0f2fe',
    accent: '#4ade80',
    kind: 'florist',
  },
  // 2: Mała Piekarnia / Lodziarnia (warm amber-coral + vanilla)
  {
    wallL: '#fef9eb',
    wallR: '#efe0bd',
    plinthL: '#78350f',
    plinthR: '#5c280b',
    friezeL: '#f59e0b',
    friezeR: '#d97706',
    awningMain: '#ea580c',
    awningStripe: '#fffbeb',
    valance: '#c2410c',
    roof: '#5c3426',
    counterTop: '#b45309',
    windowGlass: '#fef3c7',
    accent: '#f43f5e',
    kind: 'bakery',
  },
  // 3: Punkt Usługowy (cobalt blue + cool light grey)
  {
    wallL: '#f1f5f9',
    wallR: '#d3dee9',
    plinthL: '#1e3a8a',
    plinthR: '#172554',
    friezeL: '#0284c7',
    friezeR: '#0369a1',
    awningMain: '#2563eb',
    awningStripe: '#eff6ff',
    valance: '#1d4ed8',
    roof: '#1e293b',
    counterTop: '#475569',
    windowGlass: '#bae6fd',
    accent: '#38bdf8',
    kind: 'service',
  },
];

/**
 * Detailed cartoon-style 3D vector renderer for small freestanding urban kiosks
 * (`typ: 'kiosk'` with `height < 21`): 4 lively variants (newsstand/press, florist,
 * small bakery/ice-cream shop, service kiosk) featuring striped awnings, sales windows
 * with protruding counter ledges, themed display stands (magazines/flowers/pastries/vitrine),
 * colored roof fascia, and mini rooftop AC unit / antenna.
 */
function drawSmallKiosk3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const variant = Math.abs(b.colorVariant) % SMALL_KIOSK_THEMES.length;
  const theme = SMALL_KIOSK_THEMES[variant];
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const ink = '#1e293b';

  const frontOnRight =
    b.streetSide === 'uMax' ? true : b.streetSide === 'vMin' ? false : lenV > lenU;
  const sideOnRight = !frontOnRight;

  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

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
    lw = 0.8,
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

  const plinthH = 3.0;
  const friezeBot = h - 3.6;

  // 1. Main kiosk walls + solid colored plinth + bold upper fascia band
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], theme.wallL, ink, 1.05 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], theme.wallR, ink, 1.05 * invScale);
  drawWallQuad(false, 0, 1, 0, plinthH, theme.plinthL, ink, 0.75);
  drawWallQuad(true, 0, 1, 0, plinthH, theme.plinthR, ink, 0.75);
  drawWallQuad(false, 0, 1, friezeBot, h, theme.friezeL, ink, 0.85);
  drawWallQuad(true, 0, 1, friezeBot, h, theme.friezeR, ink, 0.85);

  // 2. Front wall: large glazed sales window + interior counter + protruding pay ledge + themed display case
  const winF0 = 0.08;
  const winF1 = 0.68;
  const winZ0 = 6.2;
  const winZ1 = friezeBot - 0.8;

  // Glazed sales window with dark frame & pass-through opening
  drawWallQuad(frontOnRight, winF0, winF1, winZ0, winZ1, theme.windowGlass, ink, 0.85);
  // Warm/cozy interior shadow depth inside kiosk window
  drawWallQuad(
    frontOnRight,
    winF0 + 0.03,
    winF1 - 0.03,
    winZ0 + 0.2,
    winZ0 + 2.6,
    'rgba(30, 41, 59, 0.25)'
  );
  // Dark service pass-through hatch in lower center of window
  drawWallQuad(
    frontOnRight,
    winF0 + 0.16,
    winF0 + 0.36,
    winZ0 + 0.1,
    winZ0 + 3.4,
    '#1e293b',
    '#475569',
    0.55
  );
  // Crisp diagonal white glass reflection
  drawIsoQuad(
    ctx,
    [
      wallPt(frontOnRight, winF0 + 0.06, winZ1 - 0.4),
      wallPt(frontOnRight, winF0 + 0.22, winZ1 - 0.4),
      wallPt(frontOnRight, winF0 + 0.12, winZ0 + 0.5),
      wallPt(frontOnRight, winF0 + 0.03, winZ0 + 0.5),
    ],
    'rgba(255, 255, 255, 0.48)'
  );

  // Protruding 3D customer counter / windowsill ledge below the sales window
  const counterBox = wallBox(frontOnRight, winF0 - 0.02, winF1 + 0.02, 0, 2.2);
  drawIsoBox(
    ctx,
    counterBox.uMin,
    counterBox.uMax,
    counterBox.vMin,
    counterBox.vMax,
    winZ0 - 1.2,
    winZ0,
    {
      roof: theme.counterTop,
      leftWall: '#475569',
      rightWall: '#334155',
      outline: ink,
      ridge: 'none',
    },
    invScale,
    0.75
  );

  // Small themed showcase / display stand right beside the sales window (f: 0.74..0.94)
  const dispF0 = 0.74;
  const dispF1 = 0.94;
  if (theme.kind === 'press') {
    // Magazine & newspaper rack with colorful miniature covers
    drawWallQuad(frontOnRight, dispF0, dispF1, 3.6, winZ1 - 0.4, '#334155', ink, 0.75);
    const magColors = ['#ef4444', '#facc15', '#38bdf8', '#4ade80', '#f97316', '#e879f9'];
    for (let r = 0; r < 2; r++) {
      const mz0 = 4.4 + r * 4.2;
      const mz1 = mz0 + 3.1;
      for (let c = 0; c < 2; c++) {
        const mf0 = dispF0 + 0.02 + c * 0.085;
        const mf1 = mf0 + 0.072;
        drawWallQuad(
          frontOnRight,
          mf0,
          mf1,
          mz0,
          mz1,
          magColors[(r * 2 + c) % magColors.length],
          ink,
          0.45
        );
      }
    }
  } else if (theme.kind === 'florist') {
    // Outdoor wooden flower display bench with colorful floral blooms
    const benchBox = wallBox(frontOnRight, dispF0 - 0.03, dispF1 + 0.02, 0, 2.8);
    drawIsoBox(
      ctx,
      benchBox.uMin,
      benchBox.uMax,
      benchBox.vMin,
      benchBox.vMax,
      0.2,
      4.2,
      {
        roof: '#b45309',
        leftWall: '#92400e',
        rightWall: '#78350f',
        outline: ink,
        ridge: 'none',
      },
      invScale,
      0.7
    );
    // Colorful flower bucket tops bursting with blooms
    const blooms = [
      { f: dispF0 + 0.04, out: 1.5, color: '#f43f5e' },
      { f: dispF0 + 0.1, out: 1.7, color: '#facc15' },
      { f: dispF0 + 0.16, out: 1.4, color: '#a855f7' },
      { f: dispF0 + 0.08, out: 0.9, color: '#fb7185' },
    ];
    for (let bi = 0; bi < blooms.length; bi++) {
      const bl = blooms[bi];
      const bp = wallPt(frontOnRight, bl.f, 5.4, bl.out);
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(bp.x, bp.y + 0.7, 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = bl.color;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.55 * invScale;
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, 1.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (theme.kind === 'bakery') {
    // Warm illuminated pastry/ice-cream display case + mini chalkboard menu plaque
    drawWallQuad(frontOnRight, dispF0, dispF1, 3.8, winZ1 - 0.6, '#fef3c7', ink, 0.75);
    drawWallQuad(frontOnRight, dispF0 + 0.02, dispF1 - 0.02, 8.2, 11.4, '#1e293b', ink, 0.55);
    // Tiny ice-cream / pastry accents on shelf
    drawWallQuad(frontOnRight, dispF0 + 0.03, dispF0 + 0.09, 4.6, 6.6, '#fb7185', ink, 0.45);
    drawWallQuad(frontOnRight, dispF0 + 0.11, dispF1 - 0.03, 4.6, 6.6, '#fbbf24', ink, 0.45);
  } else {
    // Illuminated blue service vitrine / display cabinet
    drawWallQuad(frontOnRight, dispF0, dispF1, 3.8, winZ1 - 0.6, '#0f172a', ink, 0.75);
    drawWallQuad(frontOnRight, dispF0 + 0.025, dispF1 - 0.025, 4.5, winZ1 - 1.3, '#38bdf8');
    drawWallQuad(frontOnRight, dispF0 + 0.04, dispF1 - 0.04, 8.6, 10.6, '#f8fafc');
    drawWallQuad(frontOnRight, dispF0 + 0.04, dispF1 - 0.04, 5.4, 7.2, '#fde047');
  }

  // 3. Side wall: compact staff door + framed display / poster board so no side is bare
  drawWallQuad(
    sideOnRight,
    0.14,
    0.46,
    0.4,
    12.4,
    sideOnRight ? '#475569' : '#64748b',
    ink,
    0.8
  );
  drawWallQuad(sideOnRight, 0.22, 0.38, 7.6, 10.8, theme.windowGlass, ink, 0.55);
  drawWallQuad(sideOnRight, 0.56, 0.88, 5.0, 12.2, '#ffffff', ink, 0.75);
  drawWallQuad(sideOnRight, 0.6, 0.84, 8.8, 11.4, theme.friezeL);
  drawWallQuad(sideOnRight, 0.6, 0.84, 5.8, 8.0, theme.accent);

  // 4. Bold striped overhanging awning over the sales window & display stand
  const awT0 = wallPt(frontOnRight, 0.04, friezeBot + 0.4, 0);
  const awT1 = wallPt(frontOnRight, 0.96, friezeBot + 0.4, 0);
  const awB0 = wallPt(frontOnRight, 0.04, friezeBot - 2.9, 4.4);
  const awB1 = wallPt(frontOnRight, 0.96, friezeBot - 2.9, 4.4);
  drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], theme.awningMain);
  const stripeCount = 8;
  for (let s = 1; s < stripeCount; s += 2) {
    const f0 = s / stripeCount;
    const f1 = (s + 1) / stripeCount;
    drawIsoQuad(
      ctx,
      [lerp2(awT0, awT1, f0), lerp2(awT0, awT1, f1), lerp2(awB0, awB1, f1), lerp2(awB0, awB1, f0)],
      theme.awningStripe
    );
  }
  drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], undefined, ink, 0.85 * invScale);
  // Crisp front valance drop flap along awning lip
  drawIsoQuad(
    ctx,
    [awB0, awB1, { x: awB1.x, y: awB1.y + 1.45 }, { x: awB0.x, y: awB0.y + 1.45 }],
    theme.valance,
    ink,
    0.7 * invScale
  );

  // 5. Overhanging framed flat roof + mini rooftop AC box & antenna/accent
  const ov = 1.0;
  drawIsoBox(
    ctx,
    u0 - ov,
    u1 + ov,
    v0 - ov,
    v1 + ov,
    h - 0.2,
    h + 1.4,
    {
      roof: theme.roof,
      leftWall: theme.friezeL,
      rightWall: theme.friezeR,
      outline: ink,
    },
    invScale,
    1.0
  );

  // Compact white/grey rooftop AC unit near back-left corner
  const acU0 = u0 + 3.2;
  const acV0 = v1 - 7.6;
  drawIsoBox(
    ctx,
    acU0,
    acU0 + 5.2,
    acV0,
    acV0 + 4.4,
    h + 1.4,
    h + 4.1,
    {
      roof: '#e2e8f0',
      leftWall: '#cbd5e1',
      rightWall: '#94a3b8',
      outline: ink,
    },
    invScale,
    0.7
  );

  // Rooftop antenna mast (variants 0 & 3) or colorful small round shop sign (variants 1 & 2)
  if (theme.kind === 'press' || theme.kind === 'service') {
    const antBase = isoPtZ(u1 - 4.2, v1 - 4.2, h + 1.4);
    const antTop = { x: antBase.x, y: antBase.y - 7.5 };
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.9 * invScale;
    ctx.beginPath();
    ctx.moveTo(antBase.x, antBase.y);
    ctx.lineTo(antTop.x, antTop.y);
    ctx.moveTo(antTop.x - 2.4, antTop.y + 1.8);
    ctx.lineTo(antTop.x + 2.4, antTop.y + 0.6);
    ctx.moveTo(antTop.x - 1.6, antTop.y + 3.6);
    ctx.lineTo(antTop.x + 1.6, antTop.y + 2.8);
    ctx.stroke();
  } else {
    const signC = wallPt(frontOnRight, 0.5, h + 3.4, -0.8);
    ctx.fillStyle = theme.friezeL;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.8 * invScale;
    ctx.beginPath();
    ctx.arc(signC.x, signC.y, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fffbeb';
    ctx.beginPath();
    ctx.arc(signC.x, signC.y, 1.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

interface ApartmentBlockTheme {
  style: 'pastel' | 'brick' | 'modern';
  wallL: string;
  wallR: string;
  plinthL: string;
  plinthR: string;
  accentL: string;
  accentR: string;
  stairBandL: string;
  stairBandR: string;
  balconyPanelL: string;
  balconyPanelR: string;
  windowFrame: string;
  glassL: string;
  glassR: string;
  brickLightL?: string;
  brickDarkL?: string;
  brickLightR?: string;
  brickDarkR?: string;
  lintelL?: string;
  lintelR?: string;
  woodPanelL?: string;
  woodPanelR?: string;
  soffitWood?: string;
  navyBayL?: string;
  navyBayR?: string;
  roofDeck: string;
  parapetL: string;
  parapetR: string;
  chimneyL: string;
  chimneyR: string;
  shopAwningMain: string;
  shopAwningStripe: string;
}

const APARTMENT_BLOCK_THEMES: readonly ApartmentBlockTheme[] = [
  // 0: Warm sunny / honey-yellow plaster + terracotta under-window bands & dark brick plinth
  {
    style: 'pastel',
    wallL: '#f9df8e',
    wallR: '#e0be62',
    plinthL: '#7c3a2d',
    plinthR: '#5c281e',
    accentL: '#d95d39',
    accentR: '#b54424',
    stairBandL: '#f2cb6d',
    stairBandR: '#d4aa4a',
    balconyPanelL: '#f6d57a',
    balconyPanelR: '#d9b553',
    windowFrame: '#ffffff',
    glassL: '#7dd3fc',
    glassR: '#38bdf8',
    roofDeck: '#525b68',
    parapetL: '#64748b',
    parapetR: '#475569',
    chimneyL: '#b45309',
    chimneyR: '#92400e',
    shopAwningMain: '#dc2626',
    shopAwningStripe: '#fefce8',
  },
  // 1: Lively pastel peach-coral + crisp white frames & rich flower boxes
  {
    style: 'pastel',
    wallL: '#f9cbb4',
    wallR: '#dfab91',
    plinthL: '#6b5b53',
    plinthR: '#4f433d',
    accentL: '#ea580c',
    accentR: '#c2410c',
    stairBandL: '#f2b79b',
    stairBandR: '#d49679',
    balconyPanelL: '#f7bda2',
    balconyPanelR: '#da9c80',
    windowFrame: '#ffffff',
    glassL: '#bae6fd',
    glassR: '#7dd3fc',
    roofDeck: '#57534e',
    parapetL: '#64748b',
    parapetR: '#475569',
    chimneyL: '#c2410c',
    chimneyR: '#9a3412',
    shopAwningMain: '#ea580c',
    shopAwningStripe: '#fffbeb',
  },
  // 2: Fresh sunny sky-blue / coastal turquoise pastel + white joinery & navy plinth
  {
    style: 'pastel',
    wallL: '#b8e1f2',
    wallR: '#92c3da',
    plinthL: '#1e3a5f',
    plinthR: '#162b47',
    accentL: '#0284c7',
    accentR: '#0369a1',
    stairBandL: '#9fd3ea',
    stairBandR: '#7cb5d0',
    balconyPanelL: '#a7d7ec',
    balconyPanelR: '#82bad3',
    windowFrame: '#ffffff',
    glassL: '#e0f2fe',
    glassR: '#7dd3fc',
    roofDeck: '#475569',
    parapetL: '#334155',
    parapetR: '#1e293b',
    chimneyL: '#64748b',
    chimneyR: '#475569',
    shopAwningMain: '#0284c7',
    shopAwningStripe: '#f0f9ff',
  },
  // 3: Lively fresh mint / sage green + warm sunny cream-yellow floor stripes
  {
    style: 'pastel',
    wallL: '#bde8cf',
    wallR: '#97cba9',
    plinthL: '#3f5f52',
    plinthR: '#2e473d',
    accentL: '#fde047',
    accentR: '#eab308',
    stairBandL: '#a6dcbe',
    stairBandR: '#82be9c',
    balconyPanelL: '#aee0c4',
    balconyPanelR: '#8ac2a3',
    windowFrame: '#ffffff',
    glassL: '#bae6fd',
    glassR: '#7dd3fc',
    roofDeck: '#4b5563',
    parapetL: '#475569',
    parapetR: '#334155',
    chimneyL: '#94a3b8',
    chimneyR: '#64748b',
    shopAwningMain: '#15803d',
    shopAwningStripe: '#fefce8',
  },
  // 4: Classic red-rust brick block (visible isometric bricks, light plastered lintels, stone plinth)
  {
    style: 'brick',
    wallL: '#c96248',
    wallR: '#a44832',
    plinthL: '#475569',
    plinthR: '#334155',
    accentL: '#15803d',
    accentR: '#166534',
    stairBandL: '#b9553d',
    stairBandR: '#953d29',
    balconyPanelL: '#b8543c',
    balconyPanelR: '#943c27',
    windowFrame: '#f8fafc',
    glassL: '#bae6fd',
    glassR: '#7dd3fc',
    brickLightL: '#de785d',
    brickDarkL: '#a84730',
    brickLightR: '#ba5c43',
    brickDarkR: '#873420',
    lintelL: '#f5efe4',
    lintelR: '#dfd6c5',
    roofDeck: '#4b525c',
    parapetL: '#57534e',
    parapetR: '#44403c',
    chimneyL: '#9a3412',
    chimneyR: '#7c2d12',
    shopAwningMain: '#15803d',
    shopAwningStripe: '#fefce8',
  },
  // 5: Warm golden-ochre clinker brick block (visible clinker bricks, graphite balustrades, red geraniums)
  {
    style: 'brick',
    wallL: '#d9a452',
    wallR: '#b88337',
    plinthL: '#334155',
    plinthR: '#1e293b',
    accentL: '#334155',
    accentR: '#1e293b',
    stairBandL: '#c89342',
    stairBandR: '#a6742b',
    balconyPanelL: '#334155',
    balconyPanelR: '#1e293b',
    windowFrame: '#f8fafc',
    glassL: '#93c5fd',
    glassR: '#60a5fa',
    brickLightL: '#eab96a',
    brickDarkL: '#b87f2f',
    brickLightR: '#ca984c',
    brickDarkR: '#956320',
    lintelL: '#fef3c7',
    lintelR: '#e6d6aa',
    roofDeck: '#475569',
    parapetL: '#334155',
    parapetR: '#1e293b',
    chimneyL: '#a16207',
    chimneyR: '#854d0e',
    shopAwningMain: '#dc2626',
    shopAwningStripe: '#fffbeb',
  },
  // 6: Modern crisp white + warm cedar/oak wood panels between windows + vibrant orange stairwell
  {
    style: 'modern',
    wallL: '#f8fafc',
    wallR: '#dde4ed',
    plinthL: '#334155',
    plinthR: '#1e293b',
    accentL: '#f97316',
    accentR: '#ea580c',
    stairBandL: '#f97316',
    stairBandR: '#ea580c',
    balconyPanelL: '#cbd5e1',
    balconyPanelR: '#94a3b8',
    windowFrame: '#1e293b',
    glassL: '#38bdf8',
    glassR: '#0284c7',
    woodPanelL: '#c27834',
    woodPanelR: '#9f5d24',
    soffitWood: '#b45309',
    roofDeck: '#3b4656',
    parapetL: '#334155',
    parapetR: '#1e293b',
    chimneyL: '#64748b',
    chimneyR: '#475569',
    shopAwningMain: '#f97316',
    shopAwningStripe: '#fff7ed',
  },
  // 7: Modern elegant light cream + deep navy-graphite bays + glass balustrades & greenery
  {
    style: 'modern',
    wallL: '#f6efe2',
    wallR: '#ddd3c0',
    plinthL: '#1e3a5f',
    plinthR: '#162b47',
    accentL: '#f59e0b',
    accentR: '#d97706',
    stairBandL: '#1e3a5f',
    stairBandR: '#162b47',
    balconyPanelL: '#334155',
    balconyPanelR: '#1e293b',
    windowFrame: '#1e293b',
    glassL: '#38bdf8',
    glassR: '#0284c7',
    navyBayL: '#24416b',
    navyBayR: '#193052',
    soffitWood: '#d97706',
    roofDeck: '#334155',
    parapetL: '#1e3a5f',
    parapetR: '#162b47',
    chimneyL: '#475569',
    chimneyR: '#334155',
    shopAwningMain: '#0284c7',
    shopAwningStripe: '#f0f9ff',
  },
];

/**
 * Detailed cartoon-style 3D vector renderer for multi-story residential apartment blocks
 * (`blok_maly` 3p, `blok_sredni` 5p, `blok_wysoki` 7p).
 * Supports 8 vivid, cohesive architectural variants (`b.colorVariant % 8`):
 *  - Variants 0–3 (pastel): sunny honey-yellow, peach-coral, fresh sky-turquoise, lively mint-sage
 *  - Variants 4–5 (brick): classic red brick & golden-ochre clinker brick with visible cartoon brickwork & light lintels
 *  - Variants 6–7 (modern): crisp white + warm wood & orange stairwell, light cream + deep navy-graphite bays
 * Engineered strictly for wall-to-wall 0 px gap L/U strips (gable side walls & roof parapet stay 100% flush).
 */
function drawApartmentBlock3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const variant = Math.abs(b.colorVariant) % APARTMENT_BLOCK_THEMES.length;
  const theme = APARTMENT_BLOCK_THEMES[variant];
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const floors = Math.max(3, b.pietra || (b.typ === 'blok_wysoki' ? 7 : b.typ === 'blok_sredni' ? 5 : 3));
  const ink = '#1e293b';

  // Open long frontage (never a shared wall-to-wall gable):
  const frontOnRight =
    b.streetSide === 'uMax' || b.streetSide === 'uMin'
      ? true
      : b.streetSide === 'vMin' || b.streetSide === 'vMax'
        ? false
        : lenV > lenU;
  const sideOnRight = !frontOnRight;
  const frontLen = frontOnRight ? lenV : lenU;
  const sideLen = sideOnRight ? lenV : lenU;
  const frontWallSide: 'uMax' | 'vMin' = frontOnRight ? 'uMax' : 'vMin';
  const sideWallSide: 'uMax' | 'vMin' = sideOnRight ? 'uMax' : 'vMin';
  const doorOnFrontWall = b.entranceSide === undefined || b.entranceSide === frontWallSide;
  const doorOnSideWall = b.entranceSide !== undefined && b.entranceSide === sideWallSide;

  const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
    x: a.x + (c.x - a.x) * t,
    y: a.y + (c.y - a.y) * t,
  });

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
    lw = 0.75,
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
    lw = 0.75,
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

  // Deterministic archetype-safe hash (depends ONLY on variant, floors, bay, floor — never world position)
  const hashSlot = (bay: number, fl: number, salt: number): number =>
    Math.abs((variant * 37 + floors * 19 + bay * 13 + fl * 29 + salt * 7) % 97);

  const flowerPalette =
    variant === 5
      ? ['#dc2626', '#ef4444', '#f87171', '#facc15', '#dc2626', '#ef4444']
      : ['#ef4444', '#facc15', '#ec4899', '#f97316', '#f8fafc', '#fb7185'];

  // Isometric window-sill / balustrade flower box with lush green foliage & colorful blooms
  const drawFlowerBox = (
    onRight: boolean,
    f0: number,
    f1: number,
    zBase: number,
    seed: number,
    out = 0
  ) => {
    const potColor = theme.style === 'modern' || variant === 5 ? '#334155' : '#9a3412';
    drawWallQuad(onRight, f0, f1, zBase, zBase + 1.5, potColor, ink, 0.5, out);
    const tufts = 3;
    const span = f1 - f0;
    for (let ti = 0; ti < tufts; ti++) {
      const tf = f0 + span * ((ti + 0.5) / tufts);
      const pt = wallPt(onRight, tf, zBase + 2.0, out);
      ctx.fillStyle = ti % 2 === 0 ? '#16a34a' : '#22c55e';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.35, 0, Math.PI * 2);
      ctx.fill();
      if (variant !== 7 || ti === 1) {
        const blossom = flowerPalette[(seed + ti * 2) % flowerPalette.length];
        ctx.fillStyle = blossom;
        ctx.beginPath();
        ctx.arc(pt.x + (ti - 1) * 0.35, pt.y - 0.45, 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  // Standard isometric framed apartment window with diagonal glare + brick lintel or warm interior tint
  const drawApartmentWindow = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    panes: number,
    warmInterior: boolean,
    wideSill: boolean
  ) => {
    const glassFill = warmInterior
      ? onRight
        ? '#fde68a'
        : '#fef3c7'
      : onRight
        ? theme.glassR
        : theme.glassL;
    const framePad = (f1 - f0) * 0.065;

    // Light plastered lintel above windows on brick variants (4 & 5)
    if (theme.style === 'brick' && theme.lintelL && theme.lintelR) {
      const lintExt = (f1 - f0) * 0.08;
      drawWallQuad(
        onRight,
        f0 - lintExt,
        f1 + lintExt,
        z1,
        z1 + 1.4,
        onRight ? theme.lintelR : theme.lintelL,
        ink,
        0.55
      );
    }

    // Outer frame (white on pastel/brick, anthracite on modern; green micro-accent on red brick var 4)
    drawWallQuad(onRight, f0, f1, z0, z1, theme.windowFrame, ink, 0.65);
    if (variant === 4) {
      drawWallQuad(onRight, f0, f0 + framePad * 0.7, z0, z1, '#15803d');
      drawWallQuad(onRight, f1 - framePad * 0.7, f1, z0, z1, '#15803d');
    }
    drawWallQuad(
      onRight,
      f0 + framePad,
      f1 - framePad,
      z0 + 0.55,
      z1 - 0.55,
      glassFill,
      ink,
      0.55
    );
    // Subtle dark lower interior shadow inside room
    drawWallQuad(
      onRight,
      f0 + framePad,
      f1 - framePad,
      z0 + 0.6,
      z0 + Math.min(2.2, (z1 - z0) * 0.25),
      'rgba(15, 23, 42, 0.2)'
    );
    // Diagonal white reflection streak strictly on wall plane
    drawIsoQuad(
      ctx,
      [
        wallPt(onRight, f0 + (f1 - f0) * 0.16, z1 - 0.7),
        wallPt(onRight, f0 + (f1 - f0) * 0.44, z1 - 0.7),
        wallPt(onRight, f0 + (f1 - f0) * 0.22, z0 + 0.8),
        wallPt(onRight, f0 + (f1 - f0) * 0.08, z0 + 0.8),
      ],
      'rgba(255, 255, 255, 0.44)'
    );
    // Mullions between panes
    for (let pi = 1; pi < panes; pi++) {
      const mf = f0 + ((f1 - f0) * pi) / panes;
      drawWallLine(onRight, mf, z0 + 0.5, mf, z1 - 0.5, theme.windowFrame, 0.75);
      drawWallLine(onRight, mf, z0 + 0.5, mf, z1 - 0.5, 'rgba(30, 41, 59, 0.5)', 0.45);
    }
    // Sill line below window
    const sillExt = wideSill ? (f1 - f0) * 0.08 : (f1 - f0) * 0.04;
    drawWallQuad(
      onRight,
      f0 - sillExt,
      f1 + sillExt,
      z0 - (wideSill ? 1.0 : 0.7),
      z0 + 0.1,
      theme.style === 'brick' && theme.lintelL ? (onRight ? theme.lintelR : theme.lintelL) : '#f1f5f9',
      ink,
      0.55
    );
  };

  // Floor vertical geometry
  const plinthH = 5.4;
  const topCorniceH = 3.8;
  const usableH = h - topCorniceH;
  const floorH = usableH / floors;

  // ===========================================================================
  // 1. MAIN BUILDING SHELL, PLINTH, BRICKWORK & STYLE ACCENT BANDS
  // ===========================================================================
  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], theme.wallL, ink, 1.15 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], theme.wallR, ink, 1.15 * invScale);

  // Visible cartoon brickwork for brick variants (4: red brick, 5: ochre clinker brick)
  if (theme.style === 'brick' && theme.brickLightL && theme.brickDarkL && theme.brickLightR && theme.brickDarkR) {
    const drawBrickTexture = (onRight: boolean) => {
      const wLen = onRight ? lenV : lenU;
      const mortarColor = onRight ? 'rgba(30, 41, 59, 0.2)' : 'rgba(254, 243, 199, 0.22)';
      const courseH = 3.5;
      const brickCols = Math.max(7, Math.round(wLen / 6.2));
      const brickSpan = 1 / brickCols;
      const lightBrick = onRight ? theme.brickLightR! : theme.brickLightL!;
      const darkBrick = onRight ? theme.brickDarkR! : theme.brickDarkL!;

      let courseIdx = 0;
      for (let z = plinthH + courseH; z < h - topCorniceH - 0.5; z += courseH) {
        drawWallLine(onRight, 0.005, z, 0.995, z, mortarColor, 0.55);
        const stagger = courseIdx % 2 === 1 ? brickSpan * 0.5 : 0;
        for (let c = 0; c < brickCols; c++) {
          const bh = Math.abs((variant * 53 + courseIdx * 17 + c * 31 + (onRight ? 11 : 3)) % 19);
          if (bh === 0 || bh === 5 || bh === 11) {
            const bf0 = Math.max(0.01, c * brickSpan + stagger);
            const bf1 = Math.min(0.99, bf0 + brickSpan * 0.86);
            if (bf1 > bf0 + 0.02) {
              drawWallQuad(
                onRight,
                bf0,
                bf1,
                z - courseH + 0.35,
                z - 0.25,
                bh === 5 ? lightBrick : darkBrick,
                'rgba(30, 41, 59, 0.22)',
                0.35
              );
            }
          }
        }
        courseIdx++;
      }
    };
    drawBrickTexture(false);
    drawBrickTexture(true);
  }

  // Base plinth wrapping both visible walls
  drawWallQuad(false, 0, 1, 0, plinthH, theme.plinthL, ink, 0.8);
  drawWallQuad(true, 0, 1, 0, plinthH, theme.plinthR, ink, 0.8);

  if (theme.style === 'pastel') {
    // Crisp colorful upper frieze + cheerful floor belt stripes
    drawWallQuad(false, 0, 1, h - topCorniceH, h - 0.4, theme.accentL, ink, 0.8);
    drawWallQuad(true, 0, 1, h - topCorniceH, h - 0.4, theme.accentR, ink, 0.8);
    if (variant === 0 || variant === 3) {
      // Sunny honey (0) gets warm terracotta stripes; lively mint (3) gets sunny cream-yellow floor bands
      for (let fl = 1; fl < floors; fl++) {
        const bz = fl * floorH;
        drawWallQuad(false, 0, 1, bz - 1.3, bz + 0.4, theme.accentL, ink, 0.5);
        drawWallQuad(true, 0, 1, bz - 1.3, bz + 0.4, theme.accentR, ink, 0.5);
      }
    } else {
      drawWallQuad(false, 0, 1, floorH - 1.1, floorH + 0.4, theme.accentL, ink, 0.55);
      drawWallQuad(true, 0, 1, floorH - 1.1, floorH + 0.4, theme.accentR, ink, 0.55);
    }
  } else if (theme.style === 'brick') {
    // Brick cornice band + light stone/cream coping trim under parapet
    drawWallQuad(
      false,
      0,
      1,
      h - topCorniceH,
      h - 0.4,
      theme.lintelL ?? '#f5efe4',
      ink,
      0.8
    );
    drawWallQuad(
      true,
      0,
      1,
      h - topCorniceH,
      h - 0.4,
      theme.lintelR ?? '#dfd6c5',
      ink,
      0.8
    );
    // Subtle dark brick stringcourse above ground floor
    drawWallQuad(false, 0, 1, floorH - 1.0, floorH + 0.3, theme.plinthL, ink, 0.55);
    drawWallQuad(true, 0, 1, floorH - 1.0, floorH + 0.3, theme.plinthR, ink, 0.55);
  } else {
    // Modern Style (variants 6 & 7): crisp dark parapet frieze + vibrant amber/orange highlight line
    drawWallQuad(false, 0, 1, h - topCorniceH, h - 0.4, theme.parapetL, ink, 0.85);
    drawWallQuad(true, 0, 1, h - topCorniceH, h - 0.4, theme.parapetR, ink, 0.85);
    drawWallQuad(false, 0, 1, h - topCorniceH - 1.2, h - topCorniceH, theme.accentL, ink, 0.5);
    drawWallQuad(true, 0, 1, h - topCorniceH - 1.2, h - topCorniceH, theme.accentR, ink, 0.5);
    if (variant === 6) {
      drawWallQuad(false, 0.0, 0.04, plinthH, h - topCorniceH, '#334155', ink, 0.55);
      drawWallQuad(true, 0.96, 1.0, plinthH, h - topCorniceH, '#1e293b', ink, 0.55);
    }
  }

  // ===========================================================================
  // 2. OPEN FRONT FACADE (frontOnRight): STAIRWELL(S), LOGGIAS, BALCONIES & LIFE
  // ===========================================================================
  const bayCount = frontLen >= 61 ? 5 : frontLen >= 50 ? 4 : 3;
  const stairBays: readonly number[] = bayCount === 5 ? [1, 3] : [1];
  const isStairBay = (bay: number) => stairBays.includes(bay);
  const hasGroundShops = b.typ === 'blok_wysoki' && (variant === 0 || variant === 6 || variant === 7);

  const marginF = 0.04;
  const baySpan = (1 - marginF * 2) / bayCount;

  // Vertical bay background accent stripes (stairwell shafts + modern navy/wood bays)
  for (let bay = 0; bay < bayCount; bay++) {
    const bf0 = marginF + bay * baySpan;
    const bf1 = bf0 + baySpan;
    if (isStairBay(bay)) {
      drawWallQuad(
        frontOnRight,
        bf0 + baySpan * 0.08,
        bf1 - baySpan * 0.08,
        plinthH,
        h - topCorniceH,
        frontOnRight ? theme.stairBandR : theme.stairBandL,
        'rgba(30, 41, 59, 0.28)',
        0.55
      );
    } else if (variant === 7 && bay % 2 === 0 && theme.navyBayL && theme.navyBayR) {
      // Modern variant 7: contrasting deep navy-graphite vertical bay projections on cream facade
      drawWallQuad(
        frontOnRight,
        bf0 + baySpan * 0.04,
        bf1 - baySpan * 0.04,
        plinthH,
        h - topCorniceH - 1.2,
        frontOnRight ? theme.navyBayR : theme.navyBayL,
        ink,
        0.6
      );
    }
  }

  // Render every bay from ground floor up to top floor in strict back-to-front order along front wall
  const bayOrder: number[] = [];
  for (let bay = 0; bay < bayCount; bay++) bayOrder.push(bay);
  if (frontOnRight) bayOrder.reverse();

  for (let bi = 0; bi < bayOrder.length; bi++) {
    const bay = bayOrder[bi];
    const bf0 = marginF + bay * baySpan;
    const bf1 = bf0 + baySpan;
    const bMid = (bf0 + bf1) * 0.5;

    if (isStairBay(bay)) {
      // --- STAIRWELL SHAFT: ground entrance (only when entrance is on this wall) + upper stairwell windows ---
      if (doorOnFrontWall) {
        const doorF0 = bf0 + baySpan * 0.22;
        const doorF1 = bf1 - baySpan * 0.22;
        const doorTop = Math.min(13.2, floorH - 4.0);

        // Compact concrete entry threshold steps (out <= 1.8)
        drawIsoQuad(
          ctx,
          [
            wallPt(frontOnRight, doorF0 - 0.01, 0.05, 0),
            wallPt(frontOnRight, doorF1 + 0.01, 0.05, 0),
            wallPt(frontOnRight, doorF1 + 0.01, 0.05, 1.8),
            wallPt(frontOnRight, doorF0 - 0.01, 0.05, 1.8),
          ],
          '#cbd5e1',
          ink,
          0.6 * invScale
        );
        // Glazed stairwell entrance door with dark frame & warm lobby light
        drawWallQuad(frontOnRight, doorF0, doorF1, 0.3, doorTop, '#1e293b', ink, 0.8);
        drawWallQuad(
          frontOnRight,
          doorF0 + baySpan * 0.08,
          doorF1 - baySpan * 0.08,
          2.2,
          doorTop - 1.0,
          '#7dd3fc',
          ink,
          0.55
        );
        drawWallQuad(
          frontOnRight,
          doorF0 + baySpan * 0.1,
          doorF1 - baySpan * 0.1,
          doorTop - 3.6,
          doorTop - 1.2,
          'rgba(254, 243, 199, 0.55)'
        );
        // Tiny intercom + house number plaque beside entrance door
        drawWallQuad(
          frontOnRight,
          doorF1 + baySpan * 0.03,
          doorF1 + baySpan * 0.14,
          6.2,
          8.6,
          '#f8fafc',
          ink,
          0.45
        );
        drawWallQuad(
          frontOnRight,
          doorF1 + baySpan * 0.04,
          doorF1 + baySpan * 0.13,
          9.4,
          11.2,
          '#1d4ed8',
          ink,
          0.45
        );

        // Compact protruding entrance rain canopy (out = 2.4)
        const canBox = wallBox(frontOnRight, doorF0 - baySpan * 0.08, doorF1 + baySpan * 0.08, 0, 2.4);
        drawIsoBox(
          ctx,
          canBox.uMin,
          canBox.uMax,
          canBox.vMin,
          canBox.vMax,
          doorTop + 0.1,
          doorTop + 1.5,
          {
            roof: '#64748b',
            leftWall: theme.accentL,
            rightWall: theme.accentR,
            outline: ink,
            ridge: 'none',
          },
          invScale,
          0.7
        );
      } else {
        // Entrance relocated away from bus stop -> clean ground-floor window with zero door/canopy on this wall
        const wF0 = bf0 + baySpan * 0.18;
        const wF1 = bf1 - baySpan * 0.18;
        const wZ0 = plinthH + 2.4;
        const wZ1 = floorH - 3.4;
        drawApartmentWindow(frontOnRight, wF0, wF1, wZ0, wZ1, 2, false, theme.style === 'brick');
      }

      // Half-floor-offset vertical stairwell windows
      const stW0 = bf0 + baySpan * 0.28;
      const stW1 = bf1 - baySpan * 0.28;
      for (let fl = 0; fl < floors - 1; fl++) {
        const wz0 = (fl + 0.54) * floorH + 2.2;
        const wz1 = Math.min(h - topCorniceH - 2.2, wz0 + floorH * 0.54);
        if (wz1 <= wz0 + 3.5) continue;

        drawWallQuad(frontOnRight, stW0, stW1, wz0, wz1, theme.windowFrame, ink, 0.65);
        const inset = (stW1 - stW0) * 0.1;
        drawWallQuad(
          frontOnRight,
          stW0 + inset,
          stW1 - inset,
          wz0 + 0.5,
          wz1 - 0.5,
          theme.style === 'brick' ? '#a5f3fc' : frontOnRight ? '#7dd3fc' : '#bae6fd',
          ink,
          0.5
        );
        if (theme.style === 'brick') {
          const midF = (stW0 + stW1) * 0.5;
          drawWallLine(frontOnRight, midF, wz0 + 0.5, midF, wz1 - 0.5, 'rgba(30, 41, 59, 0.42)', 0.5);
          for (let rz = wz0 + 2.6; rz < wz1 - 1.2; rz += 2.6) {
            drawWallLine(frontOnRight, stW0 + inset, rz, stW1 - inset, rz, 'rgba(30, 41, 59, 0.36)', 0.5);
          }
        } else {
          const midZ = (wz0 + wz1) * 0.52;
          drawWallLine(frontOnRight, stW0 + inset, midZ, stW1 - inset, midZ, theme.windowFrame, 0.65);
          drawIsoQuad(
            ctx,
            [
              wallPt(frontOnRight, stW0 + inset + 0.004, wz1 - 0.8),
              wallPt(frontOnRight, stW0 + (stW1 - stW0) * 0.52, wz1 - 0.8),
              wallPt(frontOnRight, stW0 + (stW1 - stW0) * 0.25, wz0 + 0.9),
              wallPt(frontOnRight, stW0 + inset, wz0 + 0.9),
            ],
            'rgba(255, 255, 255, 0.45)'
          );
        }
      }
      continue;
    }

    // --- APARTMENT BAYS (ground floor + upper residential floors) ---
    const isBalconyBay =
      bayCount === 3
        ? true
        : (bay + variant) % 2 === 0 || (theme.style === 'modern' && bay !== 2);

    for (let fl = 0; fl < floors; fl++) {
      const flBase = fl * floorH;
      const cellHash = hashSlot(bay, fl, 1);

      if (fl === 0) {
        if (hasGroundShops && (bay === 0 || bay === bayCount - 1)) {
          const shF0 = bf0 + baySpan * 0.08;
          const shF1 = bf1 - baySpan * 0.08;
          const shZ0 = 2.0;
          const shZ1 = floorH - 3.6;
          drawWallQuad(frontOnRight, shF0, shF1, shZ0, shZ1, '#fef3c7', ink, 0.8);
          drawWallQuad(frontOnRight, shF0 + 0.008, shF1 - 0.008, shZ0 + 0.4, shZ1 - 0.4, '#bae6fd', ink, 0.55);
          drawWallQuad(
            frontOnRight,
            shF0 + (shF1 - shF0) * 0.16,
            shF0 + (shF1 - shF0) * 0.44,
            shZ0 + 2.4,
            shZ1 - 3.2,
            '#fde047',
            ink,
            0.45
          );
          const awT0 = wallPt(frontOnRight, shF0, shZ1 + 0.6, 0);
          const awT1 = wallPt(frontOnRight, shF1, shZ1 + 0.6, 0);
          const awB0 = wallPt(frontOnRight, shF0, shZ1 - 2.0, 2.3);
          const awB1 = wallPt(frontOnRight, shF1, shZ1 - 2.0, 2.3);
          drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], theme.shopAwningMain);
          for (let s = 1; s < 6; s += 2) {
            drawIsoQuad(
              ctx,
              [
                lerp2(awT0, awT1, s / 6),
                lerp2(awT0, awT1, (s + 1) / 6),
                lerp2(awB0, awB1, (s + 1) / 6),
                lerp2(awB0, awB1, s / 6),
              ],
              theme.shopAwningStripe
            );
          }
          drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], undefined, ink, 0.7 * invScale);
        } else {
          const wF0 = bf0 + baySpan * 0.16;
          const wF1 = bf1 - baySpan * 0.16;
          const wZ0 = plinthH + 2.4;
          const wZ1 = floorH - 3.4;
          drawApartmentWindow(frontOnRight, wF0, wF1, wZ0, wZ1, 2, cellHash % 6 === 0, theme.style === 'brick');
          if (cellHash % 5 === 1 || (variant === 1 && cellHash % 3 === 0)) {
            drawFlowerBox(frontOnRight, wF0 + baySpan * 0.08, wF1 - baySpan * 0.08, wZ0 - 0.4, cellHash);
          }
        }
        continue;
      }

      // Upper floors (fl >= 1)
      const hasLoggiaHere =
        isBalconyBay && !(theme.style === 'brick' && fl === floors - 1 && bay % 2 === 1);

      if (hasLoggiaHere) {
        const lgF0 = bf0 + baySpan * 0.09;
        const lgF1 = bf1 - baySpan * 0.09;
        const lgZ0 = flBase + 0.8;
        const lgZ1 = flBase + floorH - 2.4;
        const railTop = lgZ0 + 6.8;
        const lgSpan = lgF1 - lgF0;

        // 1) Shaded recessed loggia cavity (strictly flush within wall plane -> 0 px neighbor intrusion)
        const recessFill =
          theme.style === 'modern'
            ? '#334155'
            : theme.style === 'brick'
              ? '#5c3c31'
              : frontOnRight
                ? '#64748b'
                : '#7b8794';
        drawWallQuad(frontOnRight, lgF0, lgF1, lgZ0, lgZ1, recessFill, ink, 0.65);

        drawWallQuad(
          frontOnRight,
          lgF0 + lgSpan * 0.02,
          lgF1 - lgSpan * 0.02,
          lgZ1 - 2.2,
          lgZ1,
          theme.soffitWood ?? 'rgba(15, 23, 42, 0.42)'
        );
        const revF0 = frontOnRight ? lgF1 - lgSpan * 0.14 : lgF0;
        const revF1 = frontOnRight ? lgF1 : lgF0 + lgSpan * 0.14;
        drawWallQuad(frontOnRight, revF0, revF1, lgZ0, lgZ1 - 2.0, 'rgba(15, 23, 42, 0.28)');

        // 2) Tall balcony door & window inside recess
        const glF0 = frontOnRight ? lgF0 + lgSpan * 0.08 : lgF0 + lgSpan * 0.18;
        const glF1 = frontOnRight ? lgF1 - lgSpan * 0.18 : lgF1 - lgSpan * 0.08;
        const glZ0 = theme.style === 'modern' ? lgZ0 + 0.6 : lgZ0 + 1.8;
        const glZ1 = lgZ1 - 2.3;
        drawApartmentWindow(frontOnRight, glF0, glF1, glZ0, glZ1, 2, cellHash % 7 === 0, false);

        // 3) Style-specific balustrade across front of loggia
        if (theme.style === 'modern') {
          drawWallQuad(
            frontOnRight,
            lgF0,
            lgF1,
            lgZ0,
            railTop,
            variant === 6 ? 'rgba(186, 230, 253, 0.48)' : 'rgba(51, 65, 85, 0.56)',
            ink,
            0.7
          );
          drawIsoQuad(
            ctx,
            [
              wallPt(frontOnRight, lgF0 + lgSpan * 0.16, railTop - 0.4),
              wallPt(frontOnRight, lgF0 + lgSpan * 0.42, railTop - 0.4),
              wallPt(frontOnRight, lgF0 + lgSpan * 0.24, lgZ0 + 0.5),
              wallPt(frontOnRight, lgF0 + lgSpan * 0.08, lgZ0 + 0.5),
            ],
            'rgba(255, 255, 255, 0.36)'
          );
          drawWallLine(frontOnRight, lgF0, railTop, lgF1, railTop, '#0f172a', 1.05);
        } else if (theme.style === 'brick') {
          // Variant 5 clinker: dark graphite balustrades; Variant 4 red brick: wrought-iron pickets or masonry parapet
          if (variant === 5) {
            drawWallQuad(
              frontOnRight,
              lgF0,
              lgF1,
              lgZ0,
              railTop - 0.8,
              frontOnRight ? '#1e293b' : '#334155',
              ink,
              0.75
            );
            drawWallLine(frontOnRight, lgF0, railTop, lgF1, railTop, '#0f172a', 1.0);
          } else {
            drawWallQuad(frontOnRight, lgF0, lgF1, lgZ0, lgZ0 + 1.8, '#64748b', ink, 0.6);
            for (let pk = 1; pk <= 4; pk++) {
              const pf = lgF0 + (lgSpan * pk) / 5;
              drawWallLine(frontOnRight, pf, lgZ0 + 1.6, pf, railTop, '#1e293b', 0.7);
            }
            drawWallLine(frontOnRight, lgF0, railTop, lgF1, railTop, ink, 0.95);
          }
        } else {
          // Sunny pastel variants (0..3): cheerful matching lower balustrade panel + crisp dark rail
          drawWallQuad(
            frontOnRight,
            lgF0,
            lgF1,
            lgZ0,
            railTop - 1.2,
            frontOnRight ? theme.balconyPanelR : theme.balconyPanelL,
            ink,
            0.7
          );
          drawWallLine(frontOnRight, lgF0, railTop, lgF1, railTop, ink, 0.95);
          drawWallLine(frontOnRight, lgF0 + lgSpan * 0.5, railTop - 1.2, lgF0 + lgSpan * 0.5, railTop, ink, 0.65);
        }

        // 4) Living details: irregular colorful flower boxes (extra red geraniums on clinker var 5 & peach var 1)
        if (cellHash % 3 === 0 || (variant === 5 && cellHash % 2 === 0)) {
          drawFlowerBox(frontOnRight, lgF0 + lgSpan * 0.14, lgF1 - lgSpan * 0.14, railTop - 0.6, cellHash);
        } else if (cellHash % 5 === 2) {
          drawFlowerBox(frontOnRight, lgF0 + lgSpan * 0.12, bMid, railTop - 0.6, cellHash + 3);
        }

        // Occasional compact colorful sun awning on selected pastel/brick balconies
        if (
          theme.style !== 'modern' &&
          fl >= 2 &&
          cellHash % 13 === 4 &&
          bay > 0 &&
          bay < bayCount - 1
        ) {
          const awColors = [
            ['#ea580c', '#fffbeb'],
            ['#16a34a', '#f0fdf4'],
            ['#be123c', '#fff1f2'],
          ];
          const [awMain, awStripe] = awColors[cellHash % awColors.length];
          const aT0 = wallPt(frontOnRight, lgF0 + lgSpan * 0.04, lgZ1 - 0.4, 0);
          const aT1 = wallPt(frontOnRight, lgF1 - lgSpan * 0.04, lgZ1 - 0.4, 0);
          const aB0 = wallPt(frontOnRight, lgF0 + lgSpan * 0.04, lgZ1 - 2.8, 1.8);
          const aB1 = wallPt(frontOnRight, lgF1 - lgSpan * 0.04, lgZ1 - 2.8, 1.8);
          drawIsoQuad(ctx, [aT0, aT1, aB1, aB0], awMain);
          drawIsoQuad(
            ctx,
            [lerp2(aT0, aT1, 0.33), lerp2(aT0, aT1, 0.66), lerp2(aB0, aB1, 0.66), lerp2(aB0, aB1, 0.33)],
            awStripe
          );
          drawIsoQuad(ctx, [aT0, aT1, aB1, aB0], undefined, ink, 0.65 * invScale);
        }
      } else {
        // Non-balcony apartment window bay
        const wF0 = bf0 + baySpan * 0.14;
        const wF1 = bf1 - baySpan * 0.14;
        const wZ0 = theme.style === 'modern' ? flBase + 2.6 : flBase + 5.2;
        const wZ1 = flBase + floorH - 3.2;

        // Warm wood decorative spandrel panels between windows on Modern white/wood variant 6
        if (variant === 6 && theme.woodPanelL && theme.woodPanelR) {
          drawWallQuad(
            frontOnRight,
            wF0,
            wF1,
            flBase + 0.4,
            wZ0 - 0.6,
            frontOnRight ? theme.woodPanelR : theme.woodPanelL,
            ink,
            0.5
          );
        }

        drawApartmentWindow(
          frontOnRight,
          wF0,
          wF1,
          wZ0,
          wZ1,
          2,
          cellHash % 6 === 1,
          theme.style === 'brick'
        );
        if (theme.style === 'modern') {
          drawWallLine(frontOnRight, wF0, wZ0 + 4.4, wF1, wZ0 + 4.4, '#0f172a', 0.85);
          drawWallLine(frontOnRight, wF0, wZ0 + 2.4, wF1, wZ0 + 2.4, 'rgba(15, 23, 42, 0.55)', 0.55);
        }
        if (cellHash % 4 === 2 || (variant === 1 && cellHash % 3 === 1)) {
          drawFlowerBox(frontOnRight, wF0 + baySpan * 0.08, wF1 - baySpan * 0.08, wZ0 - 0.5, cellHash);
        }
      }
    }
  }

  // ===========================================================================
  // 3. GABLE / SIDE WALL (!frontOnRight) — 100% FLUSH (out = 0), ZERO PROTRUSION
  // ===========================================================================
  const sideCols = sideLen >= 42 ? 2 : 1;
  const sideIntervals: ReadonlyArray<[number, number]> =
    sideCols === 2
      ? [
          [0.16, 0.36],
          [0.64, 0.84],
        ]
      : [[0.32, 0.68]];

  for (let fl = 0; fl < floors; fl++) {
    const flBase = fl * floorH;
    const wZ0 = fl === 0 ? plinthH + 2.6 : theme.style === 'modern' ? flBase + 3.0 : flBase + 5.4;
    const wZ1 = flBase + floorH - 3.4;

    if (fl === 0 && doorOnSideWall) {
      // Relocated entrance placed cleanly flush on the unobstructed visible side wall
      const sDoorF0 = sideCols === 2 ? 0.41 : 0.36;
      const sDoorF1 = sideCols === 2 ? 0.59 : 0.64;
      const sDoorSpan = sDoorF1 - sDoorF0;
      const sDoorTop = Math.min(13.0, floorH - 4.0);
      drawWallQuad(sideOnRight, sDoorF0 - 0.02, sDoorF1 + 0.02, 0.05, 1.6, '#cbd5e1', ink, 0.55);
      drawWallQuad(sideOnRight, sDoorF0, sDoorF1, 0.3, sDoorTop, '#1e293b', ink, 0.8);
      drawWallQuad(
        sideOnRight,
        sDoorF0 + sDoorSpan * 0.14,
        sDoorF1 - sDoorSpan * 0.14,
        2.2,
        sDoorTop - 1.0,
        '#7dd3fc',
        ink,
        0.55
      );
      drawWallQuad(
        sideOnRight,
        sDoorF0 + sDoorSpan * 0.18,
        sDoorF1 - sDoorSpan * 0.18,
        sDoorTop - 3.6,
        sDoorTop - 1.2,
        'rgba(254, 243, 199, 0.55)'
      );
      drawWallQuad(
        sideOnRight,
        sDoorF1 + 0.02,
        Math.min(0.92, sDoorF1 + 0.09),
        6.2,
        8.6,
        '#f8fafc',
        ink,
        0.45
      );
      drawWallQuad(
        sideOnRight,
        sDoorF1 + 0.025,
        Math.min(0.92, sDoorF1 + 0.085),
        9.4,
        11.2,
        '#1d4ed8',
        ink,
        0.45
      );
      if (sideCols === 1) {
        continue;
      }
    }

    for (let ci = 0; ci < sideIntervals.length; ci++) {
      const [sf0, sf1] = sideIntervals[ci];
      if (fl === 0 && doorOnSideWall && sf1 > 0.37 && sf0 < 0.63) {
        continue;
      }
      const sh = hashSlot(ci + 11, fl, 5);
      if (variant === 6 && fl > 0 && theme.woodPanelL && theme.woodPanelR) {
        drawWallQuad(
          sideOnRight,
          sf0,
          sf1,
          flBase + 0.5,
          wZ0 - 0.6,
          sideOnRight ? theme.woodPanelR : theme.woodPanelL,
          ink,
          0.45
        );
      }
      drawApartmentWindow(sideOnRight, sf0, sf1, wZ0, wZ1, 2, sh % 7 === 2, theme.style === 'brick');
      if (sh % 5 === 0) {
        drawFlowerBox(sideOnRight, sf0 + 0.03, sf1 - 0.03, wZ0 - 0.5, sh, 0);
      }
    }
  }

  // Atmospheric climbing green ivy creeping up ground-floor side wall on classic brick blocks (4 & 5)
  if (theme.style === 'brick') {
    const ivyBaseF = 0.48;
    const ivyTopZ = Math.min(floorH * 1.45, h - 14);
    for (let step = 0; step < 9; step++) {
      const t = step / 8;
      const iz = plinthH + (ivyTopZ - plinthH) * t;
      const ifPos = ivyBaseF + Math.sin(step * 1.4) * 0.045;
      const pt = wallPt(sideOnRight, ifPos, iz, 0);
      ctx.fillStyle = step % 2 === 0 ? '#15803d' : '#22c55e';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.3 - t * 0.7, 0, Math.PI * 2);
      ctx.fill();
      if (step % 3 === 0) {
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.arc(pt.x - 0.5, pt.y - 0.6, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // ===========================================================================
  // 4. RICH FLAT ROOF (z = h): FLUSH PARAPET, PENTHOUSE, CHIMNEYS, ANTENNA, SOLAR/GREEN
  // ===========================================================================
  const parTop = h + 2.1;
  const parIn = 2.6;
  const deckZ = h + 0.6;

  // Flush perimeter parapet (zero overhang -> clean 0 px seam between touching wall-to-wall blocks!)
  drawIsoBox(
    ctx,
    u0,
    u1,
    v0,
    v1,
    h - 0.2,
    parTop,
    {
      roof: '#64748b',
      leftWall: theme.parapetL,
      rightWall: theme.parapetR,
      outline: ink,
      ridge: 'rgba(255, 255, 255, 0.22)',
    },
    invScale,
    1.05
  );

  // Recessed dark bitumen/gravel roof surface
  drawIsoQuad(
    ctx,
    [
      isoPtZ(u0 + parIn, v1 - parIn, deckZ),
      isoPtZ(u1 - parIn, v1 - parIn, deckZ),
      isoPtZ(u1 - parIn, v0 + parIn, deckZ),
      isoPtZ(u0 + parIn, v0 + parIn, deckZ),
    ],
    theme.roofDeck,
    ink,
    0.8 * invScale
  );

  // Inner parapet recess shadows along back edges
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
    0.55 * invScale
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
    0.55 * invScale
  );

  // Subtle rolled bitumen seams across roof deck
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.lineWidth = 0.65 * invScale;
  for (let si = 1; si <= 3; si++) {
    const frac = si / 4;
    const a =
      lenU >= lenV
        ? isoPtZ(u0 + parIn + 0.4, v0 + parIn + (lenV - parIn * 2) * frac, deckZ)
        : isoPtZ(u0 + parIn + (lenU - parIn * 2) * frac, v0 + parIn + 0.4, deckZ);
    const c =
      lenU >= lenV
        ? isoPtZ(u1 - parIn - 0.4, v0 + parIn + (lenV - parIn * 2) * frac, deckZ)
        : isoPtZ(u0 + parIn + (lenU - parIn * 2) * frac, v1 - parIn - 0.4, deckZ);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  }

  // Modern variant 6 architectural green eco-roof strip beside roof equipment
  if (variant === 6) {
    const grU0 = u0 + parIn + 3;
    const grU1 = u1 - parIn - 3;
    const grV0 = v0 + parIn + 3;
    const grV1 = v0 + parIn + 11;
    if (grU1 > grU0 + 10 && grV1 < v1 - parIn - 16) {
      drawIsoQuad(
        ctx,
        [
          isoPtZ(grU0, grV1, deckZ + 0.2),
          isoPtZ(grU1, grV1, deckZ + 0.2),
          isoPtZ(grU1, grV0, deckZ + 0.2),
          isoPtZ(grU0, grV0, deckZ + 0.2),
        ],
        '#4d7c0f',
        ink,
        0.65 * invScale
      );
      drawIsoQuad(
        ctx,
        [
          isoPtZ(grU0 + 2, grV1 - 1.8, deckZ + 0.3),
          isoPtZ(grU1 - 2, grV1 - 1.8, deckZ + 0.3),
          isoPtZ(grU1 - 2, grV0 + 1.8, deckZ + 0.3),
          isoPtZ(grU0 + 2, grV0 + 1.8, deckZ + 0.3),
        ],
        '#65a30d'
      );
    }
  }

  // Assemble rooftop structures (elevator penthouse / hatch, ventilation chimneys, solar panels) & depth-sort back-to-front
  type BlockRoofProp = {
    kind: 'penthouse' | 'hatch' | 'chimney' | 'solar';
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
    zTop: number;
    withAntenna?: boolean;
  };
  const roofItems: BlockRoofProp[] = [];
  const midU = (u0 + u1) * 0.5;
  const midV = (v0 + v1) * 0.5;

  if (b.typ === 'blok_sredni' || b.typ === 'blok_wysoki') {
    // Characteristic elevator machine room penthouse on 5p & 7p blocks
    const phH = b.typ === 'blok_wysoki' ? 9.2 : 7.4;
    const phU = midU - 2;
    const phV = midV + 3;
    roofItems.push({
      kind: 'penthouse',
      uMin: phU - 6.5,
      uMax: phU + 6.5,
      vMin: phV - 5.5,
      vMax: phV + 5.5,
      zTop: deckZ + phH,
      withAntenna: true,
    });
  } else {
    // Roof access hatch on 3p blocks
    roofItems.push({
      kind: 'hatch',
      uMin: midU - 4.0,
      uMax: midU + 4.0,
      vMin: midV - 3.5,
      vMax: midV + 3.5,
      zTop: deckZ + 3.2,
      withAntenna: true,
    });
  }

  // 2–3 Ventilation chimneys placed neatly along the rear roof edge
  const chimneyOffsets: ReadonlyArray<[number, number]> =
    lenU >= lenV
      ? [
          [u0 + parIn + 8, v1 - parIn - 7],
          [u1 - parIn - 9, v1 - parIn - 7],
        ]
      : [
          [u0 + parIn + 7, v0 + parIn + 9],
          [u0 + parIn + 7, v1 - parIn - 9],
        ];
  for (let ci = 0; ci < chimneyOffsets.length; ci++) {
    const [cu, cv] = chimneyOffsets[ci];
    roofItems.push({
      kind: 'chimney',
      uMin: cu - 2.4,
      uMax: cu + 2.4,
      vMin: cv - 2.0,
      vMax: cv + 2.0,
      zTop: deckZ + (ci % 2 === 0 ? 5.2 : 4.4),
    });
  }

  // Modern variants (4, 5): 2 compact tilted photovoltaic solar panels on open side of roof
  if (theme.style === 'modern') {
    const sU = u1 - parIn - 11;
    const sV1 = v1 - parIn - 10;
    const sV2 = v0 + parIn + 15;
    if (sU - 5.5 > midU + 5 || sV1 - 4.5 > midV + 6) {
      roofItems.push({
        kind: 'solar',
        uMin: sU - 5.0,
        uMax: sU + 5.0,
        vMin: sV1 - 4.5,
        vMax: sV1 + 4.5,
        zTop: deckZ + 2.4,
      });
    }
    if (sV2 + 4.5 < midV - 5) {
      roofItems.push({
        kind: 'solar',
        uMin: midU - 5.0,
        uMax: midU + 5.0,
        vMin: sV2 - 4.0,
        vMax: sV2 + 4.0,
        zTop: deckZ + 2.4,
      });
    }
  }

  roofItems.sort(
    (a, c) => a.uMin + a.uMax - (a.vMin + a.vMax) - (c.uMin + c.uMax - (c.vMin + c.vMax))
  );

  for (let i = 0; i < roofItems.length; i++) {
    const it = roofItems[i];
    if (it.kind === 'penthouse') {
      drawIsoBox(
        ctx,
        it.uMin,
        it.uMax,
        it.vMin,
        it.vMax,
        deckZ,
        it.zTop,
        {
          roof: '#475569',
          leftWall: theme.wallL,
          rightWall: theme.wallR,
          outline: ink,
        },
        invScale,
        0.9
      );
      // Small steel maintenance door on penthouse left face + louver vent on right face
      drawIsoQuad(
        ctx,
        [
          isoPtZ(it.uMin + 3.2, it.vMin, deckZ + 0.3),
          isoPtZ(it.uMin + 7.2, it.vMin, deckZ + 0.3),
          isoPtZ(it.uMin + 7.2, it.vMin, deckZ + 5.6),
          isoPtZ(it.uMin + 3.2, it.vMin, deckZ + 5.6),
        ],
        '#475569',
        ink,
        0.55 * invScale
      );
      drawIsoQuad(
        ctx,
        [
          isoPtZ(it.uMax, it.vMin + 2.5, deckZ + 2.4),
          isoPtZ(it.uMax, it.vMax - 2.5, deckZ + 2.4),
          isoPtZ(it.uMax, it.vMax - 2.5, deckZ + 5.2),
          isoPtZ(it.uMax, it.vMin + 2.5, deckZ + 5.2),
        ],
        '#334155',
        ink,
        0.5 * invScale
      );
    } else if (it.kind === 'hatch') {
      drawIsoBox(
        ctx,
        it.uMin,
        it.uMax,
        it.vMin,
        it.vMax,
        deckZ,
        it.zTop,
        { roof: '#94a3b8', leftWall: '#64748b', rightWall: '#475569', outline: ink },
        invScale,
        0.8
      );
    } else if (it.kind === 'chimney') {
      drawIsoBox(
        ctx,
        it.uMin,
        it.uMax,
        it.vMin,
        it.vMax,
        deckZ,
        it.zTop,
        {
          roof: '#334155',
          leftWall: theme.chimneyL,
          rightWall: theme.chimneyR,
          outline: ink,
        },
        invScale,
        0.75
      );
    } else if (it.kind === 'solar') {
      const lowZ = deckZ + 0.6;
      const highZ = it.zTop;
      drawIsoQuad(
        ctx,
        [
          isoPtZ(it.uMin, it.vMax, highZ),
          isoPtZ(it.uMax, it.vMax, highZ),
          isoPtZ(it.uMax, it.vMin, lowZ),
          isoPtZ(it.uMin, it.vMin, lowZ),
        ],
        '#1e3a8a',
        '#e2e8f0',
        0.95 * invScale
      );
      drawIsoQuad(
        ctx,
        [
          isoPtZ(it.uMin, it.vMax, highZ),
          isoPtZ(it.uMax, it.vMax, highZ),
          isoPtZ(it.uMax, it.vMin, lowZ),
          isoPtZ(it.uMin, it.vMin, lowZ),
        ],
        undefined,
        ink,
        0.6 * invScale
      );
      // Solar diagonal glare
      drawIsoQuad(
        ctx,
        [
          isoPtZ(it.uMin + 1.4, it.vMax - 1.0, highZ - 0.1),
          isoPtZ(it.uMin + 4.4, it.vMax - 1.0, highZ - 0.1),
          isoPtZ(it.uMin + 2.8, it.vMin + 1.0, lowZ + 0.1),
          isoPtZ(it.uMin + 0.8, it.vMin + 1.0, lowZ + 0.1),
        ],
        'rgba(186, 230, 253, 0.36)'
      );
    }

    // Slender TV antenna mast + miniature white parabolic satellite dish atop penthouse/hatch
    if (it.withAntenna) {
      const antBase = isoPtZ(it.uMin + 2.4, it.vMax - 2.4, it.zTop);
      const antTop = { x: antBase.x, y: antBase.y - 7.8 };
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.moveTo(antBase.x, antBase.y);
      ctx.lineTo(antTop.x, antTop.y);
      ctx.moveTo(antTop.x - 2.6, antTop.y + 1.8);
      ctx.lineTo(antTop.x + 2.6, antTop.y + 0.6);
      ctx.moveTo(antTop.x - 1.9, antTop.y + 3.6);
      ctx.lineTo(antTop.x + 1.9, antTop.y + 2.7);
      ctx.stroke();

      // Miniature white satellite dish mounted on opposite roof corner of penthouse/hatch
      const dishPt = isoPtZ(it.uMax - 2.2, it.vMin + 2.2, it.zTop + 2.0);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.75 * invScale;
      ctx.beginPath();
      ctx.moveTo(dishPt.x, dishPt.y + 2.0);
      ctx.lineTo(dishPt.x, dishPt.y);
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.ellipse(dishPt.x, dishPt.y, 2.0, 1.4, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

/**
 * Detailed cartoon-style 3D vector renderer for the municipal Bus Station terminal
 * (`typ: 'dworzec'`, `id: 'b_bus_station'`).
 *
 * Layout aligned with the city map geometry (`uMin: -322, uMax: -84, vMin: 210, vMax: 336`):
 *  - Left visible long facade (`v = vMin`, facing bus bays & yard): bright civic passenger
 *    concourse with double-tier glazing, wide double automatic sliding entrance doors,
 *    illuminated ticket office vitrine, long protruding colonnade canopy on 6 slender 3D
 *    pillars, promenade street furniture (4 wooden benches, 2 trash bins, 2 entrance greenery
 *    planters, 1 transit bus-info totem), crisp isometric LED departure board (amber route/time
 *    bar segments) and isometric station clock.
 *  - Right visible shorter facade (`u = uMax`, facing al. Główna & `dz_bus_station` at
 *    `f ∈ [0.33, 0.67]`): upper office glazing + dedicated `Punkt Przesyłek` parcel hub with
 *    orange/graphite portal, compact roller shutter door, yellow-black bollards, protruding
 *    technical rain canopy and courier entry door.
 *  - Civic roof (`z = height`): dark parapet with coping, long raised central glazed skylight
 *    lantern, 3 depth-sorted HVAC units with fan grilles, roof access hatch and slender mast.
 */
function drawBusStation3DVector(
  ctx: CanvasRenderingContext2D,
  b: Building,
  p: BuildingPrismPoints,
  invScale: number
) {
  const { uMin: u0, uMax: u1, vMin: v0, vMax: v1, height: h } = b;
  const lenU = u1 - u0;
  const lenV = v1 - v0;
  const ink = '#1e293b';

  const wallPt = (onRight: boolean, f: number, z: number, out = 0) =>
    onRight ? isoPtZ(u1 + out, v0 + lenV * f, z) : isoPtZ(u0 + lenU * f, v0 - out, z);

  const drawWallQuad = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    fill?: string,
    stroke?: string,
    lw = 0.8,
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
    fA: number,
    zA: number,
    fB: number,
    zB: number,
    stroke: string,
    lw = 0.75,
    out = 0
  ) => {
    const a = wallPt(onRight, fA, zA, out);
    const c = wallPt(onRight, fB, zB, out);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw * invScale;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  };

  // Helper to draw a glazed ribbon window bay with mullions, sill, subtle interior warmth & glare
  const drawTerminalWindowBay = (
    onRight: boolean,
    f0: number,
    f1: number,
    z0: number,
    z1: number,
    panes: number,
    warmInterior = false
  ) => {
    const glassFill = onRight ? '#2b547d' : '#4075a5';
    const sillFill = onRight ? '#475569' : '#64748b';
    const glareFill = onRight ? 'rgba(186, 230, 253, 0.26)' : 'rgba(224, 242, 254, 0.40)';

    // Sill & recessed frame
    drawWallQuad(onRight, f0 - 0.003, f1 + 0.003, z0 - 0.8, z0 + 0.2, sillFill, ink, 0.55);
    drawWallQuad(onRight, f0, f1, z0, z1, glassFill, ink, 0.72);

    // Subtle warm indoor concourse glow in lower third
    if (warmInterior) {
      drawWallQuad(
        onRight,
        f0 + 0.002,
        f1 - 0.002,
        z0 + 0.4,
        z0 + (z1 - z0) * 0.42,
        onRight ? 'rgba(254, 243, 199, 0.14)' : 'rgba(254, 243, 199, 0.22)'
      );
    }

    // Crisp diagonal sky reflection streaks across the glass bay
    const span = f1 - f0;
    drawIsoQuad(
      ctx,
      [
        wallPt(onRight, f0 + span * 0.14, z0 + 0.5),
        wallPt(onRight, f0 + span * 0.30, z0 + 0.5),
        wallPt(onRight, f0 + span * 0.46, z1 - 0.5),
        wallPt(onRight, f0 + span * 0.30, z1 - 0.5),
      ],
      glareFill
    );
    drawIsoQuad(
      ctx,
      [
        wallPt(onRight, f0 + span * 0.58, z0 + 0.5),
        wallPt(onRight, f0 + span * 0.66, z0 + 0.5),
        wallPt(onRight, f0 + span * 0.80, z1 - 0.5),
        wallPt(onRight, f0 + span * 0.72, z1 - 0.5),
      ],
      glareFill
    );

    // Horizontal transom bar
    const transomZ = z0 + (z1 - z0) * 0.68;
    drawWallLine(onRight, f0, transomZ, f1, transomZ, '#334155', 0.72);

    // Vertical aluminum mullions
    for (let i = 1; i < panes; i++) {
      const fm = f0 + (span * i) / panes;
      drawWallLine(onRight, fm, z0, fm, z1, '#1e293b', 0.75);
    }

    // Re-stroke outer window frame cleanly
    drawWallQuad(onRight, f0, f1, z0, z1, undefined, ink, 0.75);
  };

  // =========================================================================
  // 1. MAIN BUILDING WALLS, PLINTH, STRINGCOURSE & TRANSIT FRIEZE
  // =========================================================================
  const wallL = '#f6f2e9';
  const wallR = '#dadfe6';
  const plinthH = 4.4;
  const friezeBot = h - 8.4;
  const friezeTop = h - 1.2;

  drawIsoQuad(ctx, [p.bLeft, p.bFront, p.tFront, p.tLeft], wallL, ink, 1.15 * invScale);
  drawIsoQuad(ctx, [p.bFront, p.bRight, p.tRight, p.tFront], wallR, ink, 1.15 * invScale);

  // Dark basalt architectural plinth around base
  drawWallQuad(false, 0, 1, 0, plinthH, '#475569', ink, 0.75);
  drawWallQuad(true, 0, 1, 0, plinthH, '#334155', ink, 0.75);

  // Subtle horizontal concrete slab belt between concourse and upper floor
  drawWallQuad(false, 0, 1, 21.8, 23.4, '#e5e0d5', ink, 0.55);
  drawWallQuad(true, 0, 1, 21.8, 23.4, '#c7cfd9', ink, 0.55);

  // Upper civic transit navy frieze + warm amber transit accent band + cornice trim
  drawWallQuad(false, 0, 1, friezeBot, friezeTop, '#1e3a8a', ink, 0.8);
  drawWallQuad(true, 0, 1, friezeBot, friezeTop, '#172554', ink, 0.8);
  drawWallQuad(false, 0, 1, friezeBot - 1.4, friezeBot, '#f59e0b', ink, 0.65);
  drawWallQuad(true, 0, 1, friezeBot - 1.4, friezeBot, '#d97706', ink, 0.65);
  drawWallQuad(false, 0, 1, friezeTop, h, '#e2e8f0', ink, 0.65);
  drawWallQuad(true, 0, 1, friezeTop, h, '#cbd5e1', ink, 0.65);

  // Clean geometric station crest / transit motif centered on the left navy frieze
  drawWallQuad(false, 0.415, 0.445, friezeBot + 1.4, friezeTop - 1.4, '#fbbf24', ink, 0.6);
  // Stylized tiny isometric bus silhouette inside the amber crest
  drawWallQuad(false, 0.421, 0.439, friezeBot + 2.8, friezeTop - 2.3, '#1e3a8a', undefined, 0);
  drawWallQuad(false, 0.423, 0.429, friezeBot + 1.8, friezeBot + 2.5, '#1e293b', undefined, 0);
  drawWallQuad(false, 0.432, 0.438, friezeBot + 1.8, friezeBot + 2.5, '#1e293b', undefined, 0);
  // Crisp architectural title bars beside crest (readable civic sign look without messy text)
  drawWallQuad(false, 0.456, 0.578, friezeBot + 3.6, friezeBot + 5.3, '#f8fafc', undefined, 0);
  drawWallQuad(false, 0.456, 0.538, friezeBot + 1.7, friezeBot + 2.7, '#93c5fd', undefined, 0);

  // =========================================================================
  // 2. LEFT VISIBLE LONG WALL (`v = v0`, facing bus yard & 6 bus bays)
  // =========================================================================
  // Structural vertical pilasters dividing facade into rhythmic civic bays
  const leftPilasters = [0.008, 0.155, 0.295, 0.412, 0.588, 0.715, 0.855, 0.992];
  for (const pf of leftPilasters) {
    const halfW = pf < 0.02 || pf > 0.98 ? 0.008 : 0.007;
    drawWallQuad(
      false,
      Math.max(0, pf - halfW),
      Math.min(1, pf + halfW),
      plinthH,
      friezeBot - 1.4,
      '#e7e1d6',
      ink,
      0.55
    );
  }

  // Upper floor panoramic waiting-hall ribbon windows
  const upperLeftBays: Array<[number, number, number]> = [
    [0.032, 0.136, 3],
    [0.174, 0.278, 3],
    [0.312, 0.396, 2],
    [0.428, 0.572, 4],
    [0.604, 0.698, 3],
    [0.732, 0.838, 3],
    [0.872, 0.968, 3],
  ];
  for (const [f0, f1, panes] of upperLeftBays) {
    drawTerminalWindowBay(false, f0, f1, 25.0, friezeBot - 2.8, panes, true);
  }

  // Ground floor concourse windows (flanking bays)
  const groundLeftGlassBays: Array<[number, number, number]> = [
    [0.032, 0.136, 3],
    [0.174, 0.278, 3],
    [0.604, 0.698, 3],
    [0.732, 0.838, 3],
    [0.872, 0.968, 3],
  ];
  for (const [f0, f1, panes] of groundLeftGlassBays) {
    drawTerminalWindowBay(false, f0, f1, plinthH + 0.3, 17.6, panes, true);
  }

  // Secondary passenger exit door integrated into bay [0.604, 0.698]
  drawWallQuad(false, 0.662, 0.694, 0.3, 13.6, '#1e293b', ink, 0.75);
  drawWallQuad(false, 0.666, 0.690, 1.0, 12.8, '#60a5fa', ink, 0.5);
  drawWallLine(false, 0.678, 1.0, 0.678, 12.8, '#1e293b', 0.65);
  drawWallLine(false, 0.666, 6.2, 0.690, 6.2, '#e2e8f0', 0.65);

  // Ticket Office Vitrine ("Kasy Biletowe") in bay [0.310, 0.398]
  drawWallQuad(false, 0.310, 0.398, plinthH, 17.8, '#1e293b', ink, 0.8);
  // Illuminated ticket booth interior
  drawWallQuad(false, 0.314, 0.394, plinthH + 0.6, 14.8, '#fef3c7', ink, 0.55);
  // Blue-amber "KASY" header band inside vitrine
  drawWallQuad(false, 0.314, 0.394, 14.8, 17.3, '#1d4ed8', ink, 0.55);
  drawWallQuad(false, 0.322, 0.362, 15.6, 16.5, '#fbbf24', undefined, 0);
  // Two ticket clerk counters + subtle monitor silhouettes behind glass
  drawWallQuad(false, 0.314, 0.394, plinthH + 0.6, plinthH + 3.8, '#b45309', ink, 0.5);
  drawWallQuad(false, 0.326, 0.342, plinthH + 4.1, plinthH + 6.4, '#334155', undefined, 0);
  drawWallQuad(false, 0.364, 0.380, plinthH + 4.1, plinthH + 6.4, '#334155', undefined, 0);
  // Center glass mullion & glass sheen over vitrine
  drawWallLine(false, 0.354, plinthH + 0.6, 0.354, 14.8, '#1e293b', 0.75);
  drawIsoQuad(
    ctx,
    [
      wallPt(false, 0.322, plinthH + 0.8),
      wallPt(false, 0.340, plinthH + 0.8),
      wallPt(false, 0.364, 14.6),
      wallPt(false, 0.346, 14.6),
    ],
    'rgba(224, 242, 254, 0.42)'
  );

  // Wide Central Main Entrance (`f ∈ [0.425, 0.575]`, double automatic sliding glass doors)
  drawWallQuad(false, 0.425, 0.575, 0.2, 18.2, '#1e293b', ink, 0.85);
  // Warm sunlit interior vestibule glow behind glass doors
  drawWallQuad(false, 0.431, 0.569, 0.6, 14.6, '#fde68a', undefined, 0);
  drawWallQuad(false, 0.431, 0.569, 0.6, 4.5, '#d97706', undefined, 0);
  // Upper entrance transom glazing
  drawWallQuad(false, 0.431, 0.569, 14.9, 17.6, '#386996', ink, 0.6);
  drawWallLine(false, 0.466, 14.9, 0.466, 17.6, '#1e293b', 0.65);
  drawWallLine(false, 0.500, 14.9, 0.500, 17.6, '#1e293b', 0.65);
  drawWallLine(false, 0.534, 14.9, 0.534, 17.6, '#1e293b', 0.65);
  // Four glass door leaves (2 fixed outer sidelights + 2 central automatic sliding leaves)
  const doorLeaves: Array<[number, number, string]> = [
    [0.431, 0.464, 'rgba(56, 105, 150, 0.76)'],
    [0.466, 0.496, 'rgba(96, 165, 250, 0.55)'],
    [0.504, 0.534, 'rgba(96, 165, 250, 0.55)'],
    [0.536, 0.569, 'rgba(56, 105, 150, 0.76)'],
  ];
  for (const [df0, df1, tint] of doorLeaves) {
    drawWallQuad(false, df0, df1, 0.6, 14.4, tint, '#0f172a', 0.65);
    // Crisp white safety manifestation stripe across automatic doors
    drawWallLine(false, df0 + 0.002, 7.2, df1 - 0.002, 7.2, 'rgba(248, 250, 252, 0.72)', 0.75);
  }
  // Diagonal glass reflection across entrance doors
  drawIsoQuad(
    ctx,
    [
      wallPt(false, 0.448, 1.0),
      wallPt(false, 0.468, 1.0),
      wallPt(false, 0.500, 14.2),
      wallPt(false, 0.480, 14.2),
    ],
    'rgba(240, 249, 255, 0.34)'
  );
  // Recessed dark entrance doormat on the sidewalk right outside the doors
  drawIsoQuad(
    ctx,
    [
      wallPt(false, 0.456, 0.1, 0.2),
      wallPt(false, 0.544, 0.1, 0.2),
      wallPt(false, 0.544, 0.1, 2.5),
      wallPt(false, 0.456, 0.1, 2.5),
    ],
    '#334155',
    ink,
    0.55 * invScale
  );

  // =========================================================================
  // 3. RIGHT VISIBLE SHORTER WALL (`u = u1`, facing al. Główna & Punkt Przesyłek)
  // =========================================================================
  // Structural pilasters on right wall
  for (const pf of [0.015, 0.325, 0.675, 0.985]) {
    const halfW = pf < 0.03 || pf > 0.97 ? 0.014 : 0.012;
    drawWallQuad(
      true,
      Math.max(0, pf - halfW),
      Math.min(1, pf + halfW),
      plinthH,
      friezeBot - 1.4,
      '#c5cdd8',
      ink,
      0.55
    );
  }

  // Upper floor office & dispatch windows
  const upperRightBays: Array<[number, number, number]> = [
    [0.065, 0.285, 3],
    [0.365, 0.635, 3],
    [0.715, 0.935, 3],
  ];
  for (const [f0, f1, panes] of upperRightBays) {
    drawTerminalWindowBay(true, f0, f1, 25.0, friezeBot - 2.8, panes, true);
  }

  // Flanking ground-floor windows on right wall (waiting room & staff room)
  drawTerminalWindowBay(true, 0.065, 0.285, plinthH + 0.3, 17.6, 3, true);
  drawTerminalWindowBay(true, 0.715, 0.935, plinthH + 0.3, 17.6, 2, false);

  // Dedicated "Punkt Przesyłek" Parcel Hub (`f ∈ [0.34, 0.66]` — aligned with `dz_bus_station`)
  drawWallQuad(true, 0.340, 0.660, 0.1, 18.4, '#334155', ink, 0.85);
  // Bold courier-orange Punkt Przesyłek fascia header band
  drawWallQuad(true, 0.344, 0.656, 15.2, 18.0, '#ea580c', ink, 0.65);
  // Compact amber parcel icon + clean white signage bar on header
  drawWallQuad(true, 0.360, 0.398, 15.8, 17.4, '#fbbf24', ink, 0.5);
  drawWallLine(true, 0.379, 15.8, 0.379, 17.4, '#92400e', 0.55);
  drawWallQuad(true, 0.415, 0.625, 16.2, 17.1, '#f8fafc', undefined, 0);

  // Compact Roller Shutter Parcel Gate (`f ∈ [0.368, 0.542]`)
  drawWallQuad(true, 0.368, 0.542, 0.4, 13.6, '#1e293b', ink, 0.75);
  drawWallQuad(true, 0.374, 0.536, 0.8, 13.0, '#94a3b8', ink, 0.6);
  // Horizontal galvanized shutter slats
  for (let sz = 2.4; sz < 12.6; sz += 1.65) {
    drawWallLine(true, 0.374, sz, 0.536, sz, 'rgba(30, 41, 59, 0.48)', 0.55);
  }
  // Yellow-black hazard bumper strip along shutter base
  drawWallQuad(true, 0.374, 0.536, 0.8, 2.0, '#facc15', ink, 0.45);
  for (let k = 0; k < 5; k++) {
    const sf0 = 0.382 + k * 0.031;
    drawWallQuad(true, sf0, sf0 + 0.015, 0.8, 2.0, '#1e293b', undefined, 0);
  }

  // Courier Service Entry Door (`f ∈ [0.568, 0.642]`)
  drawWallQuad(true, 0.568, 0.642, 0.4, 13.6, '#1e293b', ink, 0.75);
  drawWallQuad(true, 0.574, 0.636, 0.8, 13.0, '#475569', ink, 0.55);
  // Upper glass vision window in courier door
  drawWallQuad(true, 0.582, 0.628, 7.6, 12.1, '#60a5fa', ink, 0.5);
  // Orange parcel accent kickplate & door handle
  drawWallQuad(true, 0.576, 0.634, 1.0, 2.6, '#ea580c', undefined, 0);
  drawWallLine(true, 0.582, 5.6, 0.582, 7.0, '#f8fafc', 0.85);

  // Subtle shadow on ground under Punkt Przesyłek rain canopy
  drawIsoQuad(
    ctx,
    [
      wallPt(true, 0.335, 0.06, 0),
      wallPt(true, 0.665, 0.06, 0),
      wallPt(true, 0.665, 0.06, 5.0),
      wallPt(true, 0.335, 0.06, 5.0),
    ],
    'rgba(15, 23, 42, 0.16)'
  );

  // Yellow-black protective bumper bollards flanking the roller shutter (descending f = back-to-front!)
  for (const bf of [0.554, 0.354]) {
    const bV = v0 + lenV * bf;
    drawIsoBox(
      ctx,
      u1 + 1.5,
      u1 + 2.9,
      bV - 0.7,
      bV + 0.7,
      0,
      4.8,
      { roof: '#facc15', leftWall: '#facc15', rightWall: '#eab308', outline: ink },
      invScale,
      0.65
    );
    // Dark graphite hazard stripes around bollard
    drawIsoBox(
      ctx,
      u1 + 1.5,
      u1 + 2.9,
      bV - 0.7,
      bV + 0.7,
      1.6,
      2.7,
      { roof: '#1e293b', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
      invScale,
      0.55
    );
  }

  // Protruding technical rain canopy over Punkt Przesyłek (`out = 0..4.8`, `z = 14.2..15.6`)
  const pCanV0 = v0 + lenV * 0.335;
  const pCanV1 = v0 + lenV * 0.665;
  drawIsoBox(
    ctx,
    u1,
    u1 + 4.8,
    pCanV0,
    pCanV1,
    14.2,
    15.5,
    { roof: '#64748b', leftWall: '#334155', rightWall: '#ea580c', outline: ink },
    invScale,
    0.8
  );
  // Diagonal steel tension tie-rods anchoring the top of the canopy to the wall
  for (const sf of [0.64, 0.36]) {
    const sv = v0 + lenV * sf;
    const sWall = isoPtZ(u1, sv, 17.8);
    const sOut = isoPtZ(u1 + 4.2, sv, 15.5);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.85 * invScale;
    ctx.beginPath();
    ctx.moveTo(sWall.x, sWall.y);
    ctx.lineTo(sOut.x, sOut.y);
    ctx.stroke();
  }

  // =========================================================================
  // 4. FRONT COLONNADE PROMENADE: SHADOW, FURNITURE, 6 PILLARS, CANOPY & LED BOARD
  // =========================================================================
  const canF0 = 0.032;
  const canF1 = 0.968;
  const canOut = 10.8;
  const canU0 = u0 + lenU * canF0;
  const canU1 = u0 + lenU * canF1;

  // Soft cast shadow of the long colonnade canopy onto the concrete sidewalk
  drawIsoQuad(
    ctx,
    [
      isoPtZ(canU0, v0, 0.06),
      isoPtZ(canU1, v0, 0.06),
      isoPtZ(canU1, v0 - canOut - 0.6, 0.06),
      isoPtZ(canU0, v0 - canOut - 0.6, 0.06),
    ],
    'rgba(15, 23, 42, 0.16)'
  );

  // Helper: 3D cartoon wooden bench with dark steel legs along the promenade
  const drawPromenadeBench = (fStart: number, fEnd: number) => {
    const bu0 = u0 + lenU * fStart;
    const bu1 = u0 + lenU * fEnd;
    const bvFront = v0 - 4.7;
    const bvBack = v0 - 2.1;
    // Two dark steel legs
    for (const lu of [bu0 + 1.2, bu1 - 2.3]) {
      drawIsoBox(
        ctx,
        lu,
        lu + 1.1,
        bvFront + 0.3,
        bvBack - 0.3,
        0,
        2.1,
        { roof: '#475569', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
        invScale,
        0.55
      );
    }
    // Warm oak seat plank
    drawIsoBox(
      ctx,
      bu0,
      bu1,
      bvFront,
      bvBack,
      2.0,
      2.85,
      { roof: '#d97706', leftWall: '#b45309', rightWall: '#92400e', outline: ink },
      invScale,
      0.65
    );
    // Wooden backrest slat mounted cleanly onto the wall-side edge of the seat
    drawIsoBox(
      ctx,
      bu0 + 0.3,
      bu1 - 0.3,
      bvBack - 0.65,
      bvBack,
      2.85,
      4.65,
      { roof: '#e08e36', leftWall: '#c26d1f', rightWall: '#9a4f12', outline: ink },
      invScale,
      0.65
    );
  };

  // Helper: compact 3D urban trash bin
  const drawPromenadeBin = (fCenter: number) => {
    const cu = u0 + lenU * fCenter;
    drawIsoBox(
      ctx,
      cu - 1.5,
      cu + 1.5,
      v0 - 4.4,
      v0 - 2.2,
      0,
      3.7,
      { roof: '#94a3b8', leftWall: '#475569', rightWall: '#334155', outline: ink },
      invScale,
      0.6
    );
    // Dark throw-in slot opening
    drawIsoQuad(
      ctx,
      [
        isoPtZ(cu - 1.0, v0 - 4.42, 2.5),
        isoPtZ(cu + 1.0, v0 - 4.42, 2.5),
        isoPtZ(cu + 1.0, v0 - 4.42, 3.3),
        isoPtZ(cu - 1.0, v0 - 4.42, 3.3),
      ],
      '#0f172a'
    );
  };

  // Helper: architectural concrete greenery planter flanking the main entrance
  const drawPromenadePlanter = (fStart: number, fEnd: number) => {
    const pu0 = u0 + lenU * fStart;
    const pu1 = u0 + lenU * fEnd;
    const pv0 = v0 - 4.8;
    const pv1 = v0 - 1.5;
    // Concrete planter box
    drawIsoBox(
      ctx,
      pu0,
      pu1,
      pv0,
      pv1,
      0,
      3.2,
      { roof: '#713f12', leftWall: '#cbd5e1', rightWall: '#94a3b8', outline: ink },
      invScale,
      0.65
    );
    // Layered cartoon green shrub puffs inside the planter
    const bushCenters = [
      { u: pu0 + (pu1 - pu0) * 0.28, v: (pv0 + pv1) * 0.5, z: 4.3, rx: 3.1, ry: 2.3, col: '#2f7d32' },
      { u: pu0 + (pu1 - pu0) * 0.70, v: (pv0 + pv1) * 0.52, z: 4.5, rx: 3.2, ry: 2.4, col: '#3a8c4a' },
      { u: pu0 + (pu1 - pu0) * 0.50, v: (pv0 + pv1) * 0.46, z: 5.4, rx: 3.0, ry: 2.2, col: '#5cb85c' },
    ];
    for (const bc of bushCenters) {
      const pt = isoPtZ(bc.u, bc.v, bc.z);
      ctx.fillStyle = bc.col;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      ctx.ellipse(pt.x, pt.y, bc.rx, bc.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Tiny warm accent flowers on top of the greenery
    for (const fl of [0.32, 0.54, 0.72]) {
      const fp = isoPtZ(pu0 + (pu1 - pu0) * fl, pv0 + 1.4, 5.7);
      ctx.fillStyle = fl > 0.5 ? '#fbbf24' : '#fb7185';
      ctx.beginPath();
      ctx.arc(fp.x, fp.y, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // Layer A (wall-side promenade band `out = 1.5..4.8`): strictly ascending `u` order
  drawPromenadeBench(0.088, 0.174);
  drawPromenadeBin(0.194);
  drawPromenadeBench(0.246, 0.304);
  drawPromenadePlanter(0.366, 0.402);
  // Central entrance `[0.41, 0.59]` kept wide open
  drawPromenadePlanter(0.598, 0.634);
  drawPromenadeBench(0.658, 0.744);
  drawPromenadeBin(0.794);
  drawPromenadeBench(0.828, 0.914);

  // Layer B (outer colonnade pillar band `out = 8.0..10.1`): strictly in front of Layer A, ascending `u`
  const pillarFs = [0.052, 0.222, 0.406, 0.594, 0.778, 0.948];
  const canBotZ = 19.3;
  const canTopZ = 22.2;
  for (const pf of pillarFs) {
    const cu = u0 + lenU * pf;
    const pu0 = cu - 1.35;
    const pu1 = cu + 1.35;
    const pv0 = v0 - 10.1;
    const pv1 = v0 - 8.0;
    // Dark steel pedestal collar
    drawIsoBox(
      ctx,
      pu0 - 0.2,
      pu1 + 0.2,
      pv0 - 0.2,
      pv1 + 0.2,
      0,
      3.5,
      { roof: '#475569', leftWall: '#475569', rightWall: '#334155', outline: ink },
      invScale,
      0.65
    );
    // Bright brushed-steel structural column shaft
    drawIsoBox(
      ctx,
      pu0,
      pu1,
      pv0,
      pv1,
      3.5,
      canBotZ - 0.9,
      { roof: '#cbd5e1', leftWall: '#e2e8f0', rightWall: '#cbd5e1', outline: ink },
      invScale,
      0.72
    );
    // Dark capital bracket supporting the canopy slab
    drawIsoBox(
      ctx,
      pu0 - 0.25,
      pu1 + 0.25,
      pv0 - 0.25,
      pv1 + 0.25,
      canBotZ - 0.9,
      canBotZ + 0.2,
      { roof: '#334155', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
      invScale,
      0.65
    );
  }

  // Layer C: Long Protruding Colonnade Canopy Slab (`z = 19.3..22.2`)
  drawIsoBox(
    ctx,
    canU0,
    canU1,
    v0 - canOut,
    v0,
    canBotZ,
    canTopZ,
    { roof: '#64748b', leftWall: '#1e3a8a', rightWall: '#172554', outline: ink },
    invScale,
    0.95
  );
  // Subtle light-metal roof seam ribs & rim trim along canopy top deck
  for (let i = 1; i < 12; i++) {
    const su = canU0 + ((canU1 - canU0) * i) / 12;
    const a = isoPtZ(su, v0 - canOut + 0.6, canTopZ);
    const c = isoPtZ(su, v0 - 0.5, canTopZ);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.34)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  }
  drawIsoQuad(
    ctx,
    [
      isoPtZ(canU0 + 1.2, v0 - canOut + 0.8, canTopZ),
      isoPtZ(canU1 - 1.2, v0 - canOut + 0.8, canTopZ),
      isoPtZ(canU1 - 1.2, v0 - 0.8, canTopZ),
      isoPtZ(canU0 + 1.2, v0 - 0.8, canTopZ),
    ],
    undefined,
    'rgba(226, 232, 240, 0.45)',
    0.7 * invScale
  );
  // Warm transit amber trim stripe along lower edge of canopy front & side fascia
  drawWallQuad(false, canF0, canF1, canBotZ, canBotZ + 0.85, '#f59e0b', ink, 0.55, canOut);
  drawIsoQuad(
    ctx,
    [
      isoPtZ(canU1, v0 - canOut, canBotZ),
      isoPtZ(canU1, v0, canBotZ),
      isoPtZ(canU1, v0, canBotZ + 0.85),
      isoPtZ(canU1, v0 - canOut, canBotZ + 0.85),
    ],
    '#d97706',
    ink,
    0.55 * invScale
  );

  // Layer D: Humble Crisp Isometric LED Departure Board (`Tablica Odjazdów`) & Station Clock
  // Mounted right on top of the canopy's front edge above the main entrance!
  const ledF0 = 0.398;
  const ledF1 = 0.582;
  const ledU0 = u0 + lenU * ledF0;
  const ledU1 = u0 + lenU * ledF1;
  const ledV0 = v0 - canOut - 0.15;
  const ledV1 = v0 - canOut + 1.65;
  const ledZ0 = canTopZ + 0.5;
  const ledZ1 = canTopZ + 7.4;

  // Short dark mounting legs anchoring LED cabinet to canopy roof
  for (const lf of [0.425, 0.555]) {
    const lu = u0 + lenU * lf;
    drawIsoBox(
      ctx,
      lu - 0.8,
      lu + 0.8,
      ledV0 + 0.25,
      ledV1 - 0.25,
      canTopZ,
      ledZ0 + 0.3,
      { roof: '#334155', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
      invScale,
      0.55
    );
  }
  // Dark graphite LED display housing
  drawIsoBox(
    ctx,
    ledU0,
    ledU1,
    ledV0,
    ledV1,
    ledZ0,
    ledZ1,
    { roof: '#475569', leftWall: '#1e293b', rightWall: '#0f172a', outline: ink },
    invScale,
    0.85
  );
  // Pitch-dark LED matrix screen surface on front face (`v = ledV0`)
  const screenOut = canOut + 0.17;
  drawWallQuad(false, ledF0 + 0.006, ledF1 - 0.006, ledZ0 + 0.55, ledZ1 - 0.55, '#090d16', '#334155', 0.65, screenOut);
  // Subtle transit-blue header bar inside LED frame
  drawWallQuad(false, ledF0 + 0.008, ledF1 - 0.008, ledZ1 - 1.55, ledZ1 - 0.65, '#1d4ed8', undefined, 0, screenOut);
  drawWallQuad(false, ledF0 + 0.016, ledF0 + 0.056, ledZ1 - 1.32, ledZ1 - 0.88, '#e2e8f0', undefined, 0, screenOut);
  drawWallQuad(false, ledF1 - 0.042, ledF1 - 0.016, ledZ1 - 1.32, ledZ1 - 0.88, '#fbbf24', undefined, 0, screenOut);

  // 4 clean isometric rows of amber LED route/destination/time bars (strictly geometric, zero micro-text!)
  const ledRows: Array<{ z: number; destLen: number; statusCol?: string }> = [
    { z: ledZ1 - 2.45, destLen: 0.072, statusCol: '#4ade80' },
    { z: ledZ1 - 3.60, destLen: 0.058 },
    { z: ledZ1 - 4.75, destLen: 0.078 },
    { z: ledZ1 - 5.90, destLen: 0.052 },
  ];
  for (const row of ledRows) {
    const rz0 = row.z;
    const rz1 = row.z + 0.62;
    // Route badge block (amber)
    drawWallQuad(false, ledF0 + 0.015, ledF0 + 0.036, rz0, rz1, '#f59e0b', undefined, 0, screenOut);
    // Destination bar (warm amber)
    drawWallQuad(
      false,
      ledF0 + 0.046,
      ledF0 + 0.046 + row.destLen,
      rz0,
      rz1,
      '#fbbf24',
      undefined,
      0,
      screenOut
    );
    // Departure time bar (bright pale-amber)
    drawWallQuad(false, ledF1 - 0.040, ledF1 - 0.016, rz0, rz1, '#fde047', undefined, 0, screenOut);
    // Subtle green "departing soon" status pip on top row
    if (row.statusCol) {
      drawWallQuad(false, ledF1 - 0.050, ledF1 - 0.044, rz0 + 0.06, rz1 - 0.06, row.statusCol, undefined, 0, screenOut);
    }
  }
  // Subtle glass reflection sheen over LED screen
  drawIsoQuad(
    ctx,
    [
      wallPt(false, ledF0 + 0.025, ledZ0 + 0.6, screenOut),
      wallPt(false, ledF0 + 0.050, ledZ0 + 0.6, screenOut),
      wallPt(false, ledF0 + 0.088, ledZ1 - 0.6, screenOut),
      wallPt(false, ledF0 + 0.063, ledZ1 - 0.6, screenOut),
    ],
    'rgba(255, 255, 255, 0.08)'
  );

  // Isometric Station Clock right beside the LED departure board (`f ∈ [0.602, 0.646]`)
  const clkF0 = 0.602;
  const clkF1 = 0.646;
  const clkU0 = u0 + lenU * clkF0;
  const clkU1 = u0 + lenU * clkF1;
  const clkZ0 = canTopZ + 0.5;
  const clkZ1 = canTopZ + 6.5;
  drawIsoBox(
    ctx,
    (clkU0 + clkU1) * 0.5 - 0.8,
    (clkU0 + clkU1) * 0.5 + 0.8,
    ledV0 + 0.25,
    ledV1 - 0.25,
    canTopZ,
    clkZ0 + 0.25,
    { roof: '#334155', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
    invScale,
    0.55
  );
  drawIsoBox(
    ctx,
    clkU0,
    clkU1,
    ledV0,
    ledV1,
    clkZ0,
    clkZ1,
    { roof: '#475569', leftWall: '#1e293b', rightWall: '#0f172a', outline: ink },
    invScale,
    0.8
  );
  // True isometric white clock face projected onto the vertical `v = ledV0` plane
  const clkCenterU = (clkU0 + clkU1) * 0.5;
  const clkCenterZ = (clkZ0 + clkZ1) * 0.5;
  const clkRu = (clkU1 - clkU0) * 0.39;
  const clkRz = (clkZ1 - clkZ0) * 0.39;
  const dialPts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    dialPts.push(isoPtZ(clkCenterU + Math.cos(a) * clkRu, ledV0 - 0.03, clkCenterZ + Math.sin(a) * clkRz));
  }
  drawIsoQuad(ctx, dialPts, '#f8fafc', '#334155', 0.65 * invScale);
  // Crisp clock hands (~10:10) projected on the same isometric plane
  const clkC = isoPtZ(clkCenterU, ledV0 - 0.05, clkCenterZ);
  const handMin = isoPtZ(clkCenterU + clkRu * 0.62, ledV0 - 0.05, clkCenterZ + clkRz * 0.48);
  const handHr = isoPtZ(clkCenterU - clkRu * 0.45, ledV0 - 0.05, clkCenterZ + clkRz * 0.36);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 0.8 * invScale;
  ctx.beginPath();
  ctx.moveTo(handHr.x, handHr.y);
  ctx.lineTo(clkC.x, clkC.y);
  ctx.lineTo(handMin.x, handMin.y);
  ctx.stroke();

  // Layer E: Transit Bus-Info Totem Post standing near the front-right corner (`f = 0.980`, clear of canopy)
  const totU0 = u0 + lenU * 0.974;
  const totU1 = u0 + lenU * 0.996;
  const totV0 = v0 - 7.8;
  const totV1 = v0 - 5.8;
  drawIsoBox(
    ctx,
    totU0 - 0.4,
    totU1 + 0.4,
    totV0 - 0.4,
    totV1 + 0.4,
    0,
    1.1,
    { roof: '#475569', leftWall: '#334155', rightWall: '#1e293b', outline: ink },
    invScale,
    0.55
  );
  drawIsoBox(
    ctx,
    totU0,
    totU1,
    totV0,
    totV1,
    1.1,
    13.2,
    { roof: '#f59e0b', leftWall: '#1e3a8a', rightWall: '#172554', outline: ink },
    invScale,
    0.75
  );
  // Amber transit header band + crisp white timetable insert on totem front
  drawIsoBox(
    ctx,
    totU0 - 0.15,
    totU1 + 0.15,
    totV0 - 0.15,
    totV1 + 0.15,
    12.4,
    14.6,
    { roof: '#fbbf24', leftWall: '#f59e0b', rightWall: '#d97706', outline: ink },
    invScale,
    0.7
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(totU0 + 0.7, totV0 - 0.03, 5.2),
      isoPtZ(totU1 - 0.7, totV0 - 0.03, 5.2),
      isoPtZ(totU1 - 0.7, totV0 - 0.03, 10.6),
      isoPtZ(totU0 + 0.7, totV0 - 0.03, 10.6),
    ],
    '#f8fafc',
    ink,
    0.5 * invScale
  );

  // =========================================================================
  // 5. CIVIC ROOF: PARAPET, MEMBRANE DECK, CENTRAL SKYLIGHT LANTERN, HVAC & MAST
  // =========================================================================
  // Outer roof parapet top rim
  drawIsoQuad(ctx, [p.tBack, p.tRight, p.tFront, p.tLeft], '#cbd5e1', ink, 1.15 * invScale);

  // Recessed dark parapet inner rim & light-gray membrane deck
  const padU = 5.4;
  const padV = 5.0;
  const rU0 = u0 + padU;
  const rU1 = u1 - padU;
  const rV0 = v0 + padV;
  const rV1 = v1 - padV;

  // Inner parapet drop walls visible on back-left (u = rU0) & back-right (v = rV1)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(rU0, rV1, h),
      isoPtZ(rU1, rV1, h),
      isoPtZ(rU1, rV0, h),
      isoPtZ(rU0, rV0, h),
    ],
    '#94a3b8',
    ink,
    0.85 * invScale
  );
  // Subtle roof parapet shadow cast along back edges
  drawIsoQuad(
    ctx,
    [
      isoPtZ(rU0, rV1, h),
      isoPtZ(rU1, rV1, h),
      isoPtZ(rU1, rV1 - 4.0, h),
      isoPtZ(rU0, rV1 - 4.0, h),
    ],
    'rgba(30, 41, 59, 0.16)'
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(rU0, rV1, h),
      isoPtZ(rU0 + 4.4, rV1, h),
      isoPtZ(rU0 + 4.4, rV0, h),
      isoPtZ(rU0, rV0, h),
    ],
    'rgba(30, 41, 59, 0.12)'
  );
  // Crisp roof membrane seam lines
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.22)';
  ctx.lineWidth = 0.65 * invScale;
  ctx.beginPath();
  for (let i = 1; i < 6; i++) {
    const su = rU0 + ((rU1 - rU0) * i) / 6;
    const a = isoPtZ(su, rV0, h);
    const c = isoPtZ(su, rV1, h);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
  }
  ctx.stroke();

  // Helper: rooftop HVAC unit with side louver grille + top circular fan opening
  const drawRooftopHVAC = (hu0: number, hu1: number, hv0: number, hv1: number, hh: number) => {
    drawIsoBox(
      ctx,
      hu0,
      hu1,
      hv0,
      hv1,
      h,
      h + hh,
      { roof: '#cbd5e1', leftWall: '#94a3b8', rightWall: '#64748b', outline: ink },
      invScale,
      0.75
    );
    // Side intake louver grille on left visible wall
    drawIsoQuad(
      ctx,
      [
        isoPtZ(hu0 + 2.2, hv0 - 0.02, h + 1.0),
        isoPtZ(hu1 - 2.2, hv0 - 0.02, h + 1.0),
        isoPtZ(hu1 - 2.2, hv0 - 0.02, h + hh - 1.0),
        isoPtZ(hu0 + 2.2, hv0 - 0.02, h + hh - 1.0),
      ],
      '#334155',
      ink,
      0.5 * invScale
    );
    // Circular dark fan grille on top of HVAC unit
    const fanC = isoPtZ((hu0 + hu1) * 0.5, (hv0 + hv1) * 0.5, h + hh);
    const rx = Math.min(hu1 - hu0, hv1 - hv0) * 0.34;
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 0.7 * invScale;
    ctx.beginPath();
    ctx.ellipse(fanC.x, fanC.y, rx * 1.15, rx * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Cross fan-guard lines
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 0.55 * invScale;
    ctx.beginPath();
    ctx.moveTo(fanC.x - rx * 0.95, fanC.y);
    ctx.lineTo(fanC.x + rx * 0.95, fanC.y);
    ctx.moveTo(fanC.x, fanC.y - rx * 0.48);
    ctx.lineTo(fanC.x, fanC.y + rx * 0.48);
    ctx.stroke();
  };

  // Roof Layer 1 (Back `v` band: `v ∈ [0.73, 0.87]`, strictly behind skylight, ascending `u`):
  // 1a. Slender civic communication antenna mast near rear-left corner
  const antU = u0 + lenU * 0.105;
  const antV = v0 + lenV * 0.805;
  drawIsoBox(
    ctx,
    antU - 2.8,
    antU + 2.8,
    antV - 2.4,
    antV + 2.4,
    h,
    h + 2.5,
    { roof: '#64748b', leftWall: '#475569', rightWall: '#334155', outline: ink },
    invScale,
    0.65
  );
  const mastBase = isoPtZ(antU, antV, h + 2.5);
  const mastTop = isoPtZ(antU, antV, h + 18.5);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.25 * invScale;
  ctx.beginPath();
  ctx.moveTo(mastBase.x, mastBase.y);
  ctx.lineTo(mastTop.x, mastTop.y);
  ctx.stroke();
  // Dipole crossbars & small transceiver pod on mast
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.8 * invScale;
  ctx.beginPath();
  ctx.moveTo(mastTop.x - 4.2, mastTop.y + 3.2);
  ctx.lineTo(mastTop.x + 4.2, mastTop.y + 1.4);
  ctx.moveTo(mastTop.x - 3.0, mastTop.y + 6.4);
  ctx.lineTo(mastTop.x + 3.0, mastTop.y + 5.0);
  ctx.stroke();
  // Tiny red aviation warning beacon at mast tip
  ctx.fillStyle = '#ef4444';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.55 * invScale;
  ctx.beginPath();
  ctx.arc(mastTop.x, mastTop.y, 1.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 1b. Two rear HVAC units
  drawRooftopHVAC(
    u0 + lenU * 0.18,
    u0 + lenU * 0.28,
    v0 + lenV * 0.73,
    v0 + lenV * 0.86,
    5.4
  );
  drawRooftopHVAC(
    u0 + lenU * 0.34,
    u0 + lenU * 0.44,
    v0 + lenV * 0.73,
    v0 + lenV * 0.86,
    4.6
  );

  // 1c. Roof maintenance access hatch
  const hatU0 = u0 + lenU * 0.70;
  const hatU1 = u0 + lenU * 0.81;
  const hatV0 = v0 + lenV * 0.73;
  const hatV1 = v0 + lenV * 0.86;
  drawIsoBox(
    ctx,
    hatU0,
    hatU1,
    hatV0,
    hatV1,
    h,
    h + 5.0,
    { roof: '#64748b', leftWall: '#e2e8f0', rightWall: '#cbd5e1', outline: ink },
    invScale,
    0.75
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(hatU0 + 3.5, hatV0 - 0.03, h + 0.3),
      isoPtZ(hatU0 + 9.2, hatV0 - 0.03, h + 0.3),
      isoPtZ(hatU0 + 9.2, hatV0 - 0.03, h + 4.3),
      isoPtZ(hatU0 + 3.5, hatV0 - 0.03, h + 4.3),
    ],
    '#475569',
    ink,
    0.55 * invScale
  );

  // Roof Layer 2 (Middle `v` band: `v ∈ [0.35, 0.65]`): Long Raised Glazed Skylight Lantern
  const skyU0 = u0 + lenU * 0.16;
  const skyU1 = u0 + lenU * 0.84;
  const skyV0 = v0 + lenV * 0.35;
  const skyV1 = v0 + lenV * 0.65;
  const skyMidV = (skyV0 + skyV1) * 0.5;
  const curbZ = h + 2.0;
  const eaveZ = h + 5.2;
  const ridgeZ = h + 8.6;

  // Skylight dark-slate curb base
  drawIsoBox(
    ctx,
    skyU0,
    skyU1,
    skyV0,
    skyV1,
    h,
    curbZ,
    { roof: '#475569', leftWall: '#475569', rightWall: '#334155', outline: ink },
    invScale,
    0.8
  );
  // Clerestory vertical glazing around lantern sides (`z = curbZ..eaveZ`)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(skyU0, skyV0, curbZ),
      isoPtZ(skyU1, skyV0, curbZ),
      isoPtZ(skyU1, skyV0, eaveZ),
      isoPtZ(skyU0, skyV0, eaveZ),
    ],
    '#3b719f',
    ink,
    0.75 * invScale
  );
  drawIsoQuad(
    ctx,
    [
      isoPtZ(skyU1, skyV0, curbZ),
      isoPtZ(skyU1, skyV1, curbZ),
      isoPtZ(skyU1, skyV1, eaveZ),
      isoPtZ(skyU1, skyV0, eaveZ),
    ],
    '#295075',
    ink,
    0.75 * invScale
  );
  // Pitched glazed skylight roof slopes + triangular glazed right gable
  // Far back roof slope (`skyMidV..skyV1`, slightly shaded)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(skyU0, skyV1, eaveZ),
      isoPtZ(skyU1, skyV1, eaveZ),
      isoPtZ(skyU1, skyMidV, ridgeZ),
      isoPtZ(skyU0, skyMidV, ridgeZ),
    ],
    '#579ed4',
    ink,
    0.85 * invScale
  );
  // Front lit roof slope (`skyV0..skyMidV`, bright sky-blue glass)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(skyU0, skyV0, eaveZ),
      isoPtZ(skyU1, skyV0, eaveZ),
      isoPtZ(skyU1, skyMidV, ridgeZ),
      isoPtZ(skyU0, skyMidV, ridgeZ),
    ],
    '#8cd0f8',
    ink,
    0.85 * invScale
  );
  // Right triangular glazed gable end (`u = skyU1`)
  drawIsoQuad(
    ctx,
    [
      isoPtZ(skyU1, skyV0, eaveZ),
      isoPtZ(skyU1, skyV1, eaveZ),
      isoPtZ(skyU1, skyMidV, ridgeZ),
    ],
    '#32618c',
    ink,
    0.8 * invScale
  );
  // Diagonal white glass reflection streaks across the lit skylight slope
  for (const rf of [0.14, 0.48, 0.78]) {
    const ru0 = skyU0 + (skyU1 - skyU0) * rf;
    const ru1 = ru0 + (skyU1 - skyU0) * 0.11;
    drawIsoQuad(
      ctx,
      [
        isoPtZ(ru0, skyV0 + 1.0, eaveZ + 0.15),
        isoPtZ(ru1, skyV0 + 1.0, eaveZ + 0.15),
        isoPtZ(ru1 + 4.5, skyMidV - 0.8, ridgeZ - 0.15),
        isoPtZ(ru0 + 4.5, skyMidV - 0.8, ridgeZ - 0.15),
      ],
      'rgba(240, 249, 255, 0.45)'
    );
  }
  // Structural steel skylight glazing ribs (clerestory + both roof slopes)
  const skyRibs = 9;
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 0.78 * invScale;
  ctx.beginPath();
  for (let i = 1; i < skyRibs; i++) {
    const ru = skyU0 + ((skyU1 - skyU0) * i) / skyRibs;
    const bPt = isoPtZ(ru, skyV0, curbZ);
    const eFront = isoPtZ(ru, skyV0, eaveZ);
    const rTop = isoPtZ(ru, skyMidV, ridgeZ);
    const eBack = isoPtZ(ru, skyV1, eaveZ);
    ctx.moveTo(bPt.x, bPt.y);
    ctx.lineTo(eFront.x, eFront.y);
    ctx.lineTo(rTop.x, rTop.y);
    ctx.lineTo(eBack.x, eBack.y);
  }
  ctx.stroke();
  // Crisp ridge cap line
  const rA = isoPtZ(skyU0, skyMidV, ridgeZ);
  const rB = isoPtZ(skyU1, skyMidV, ridgeZ);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2 * invScale;
  ctx.beginPath();
  ctx.moveTo(rA.x, rA.y);
  ctx.lineTo(rB.x, rB.y);
  ctx.stroke();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.7 * invScale;
  ctx.stroke();

  // Roof Layer 3 (Front `v` band: `v ∈ [0.11, 0.24]`, strictly in front of skylight):
  drawRooftopHVAC(
    u0 + lenU * 0.68,
    u0 + lenU * 0.79,
    v0 + lenV * 0.11,
    v0 + lenV * 0.24,
    4.5
  );
}

const DECIDUOUS_TREE_PALETTES = [
  { dark: '#1e5631', mid: '#2f7d32', light: '#5cb85c' },
  { dark: '#235d3a', mid: '#3a8c4a', light: '#6cc070' },
  { dark: '#2d5a27', mid: '#4a7c38', light: '#7eb356' },
  { dark: '#1c4d32', mid: '#2e7048', light: '#52a36e' },
] as const;

const CONIFER_TREE_PALETTES = [
  { dark: '#163a2c', mid: '#1f543e', light: '#2f7556' },
  { dark: '#1b4332', mid: '#266047', light: '#3b8262' },
] as const;

/**
 * Detailed cartoon-style 3D vector renderer for the circular/octagonal roofed park gazebo
 * (`propKind: 'parkGazebo'`) with raised stone-and-timber platform, front entry steps,
 * wrought-iron & timber balustrade, 8 slender columns, decorative eave frieze, terracotta
 * conical shingled roof with SW/SE shading, and ornamental roof finial.
 */
function drawParkGazebo3D(
  ctx: CanvasRenderingContext2D,
  prop: Extract<UrbanProp3D, { propKind: 'parkGazebo' }>,
  invScale: number
) {
  const cu = prop.u;
  const cv = prop.v;
  const R = prop.radius;
  const h = prop.height;
  const ink = '#1e293b';

  const deckZ = 4.6;
  const railBotZ = deckZ + 0.8;
  const railTopZ = deckZ + 4.4;
  const eaveZ = deckZ + 12.6;
  const apexZ = h + 5.5;
  const roofR = R + 2.5;
  const friezeR = R + 0.9;

  // Regular octagon aligned with cardinal iso axes: edge 5->6 faces -v (sunlit SW front walkway)
  const octAngles: number[] = [];
  for (let k = 0; k < 8; k++) {
    octAngles.push((k + 0.5) * (Math.PI / 4));
  }
  const octUV = (radius: number, k: number) => {
    const a = octAngles[k & 7];
    return { u: cu + Math.cos(a) * radius, v: cv + Math.sin(a) * radius };
  };
  const octPt = (radius: number, k: number, z: number) => {
    const uv = octUV(radius, k);
    return isoPtZ(uv.u, uv.v, z);
  };

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. Soft ground shadow cast across the stone plaza beneath gazebo & entry steps
  const centerScreen = isoToCanvas(cu, cv);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.ellipse(
    centerScreen.x + 4.5,
    centerScreen.y + 2.4,
    R * 1.54,
    R * 0.77,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Front entry steps geometry along edge 5 -> 6 (v = vEdge, facing -v sunlit walkway)
  const vEdge = cv - Math.sin((3 * Math.PI) / 8) * R;
  const stepHalfW = R * 0.30;
  const stepU0 = cu - stepHalfW;
  const stepU1 = cu + stepHalfW;
  const stepDepth = 1.85;
  const cheekW = 0.95;

  // Soft shadow under protruding entry steps
  drawIsoQuad(
    ctx,
    [
      isoPtZ(stepU0 - cheekW, vEdge + 0.2, 0.05),
      isoPtZ(stepU1 + cheekW + 1.4, vEdge + 0.2, 0.05),
      isoPtZ(stepU1 + cheekW + 1.4, vEdge - stepDepth * 3 - 0.8, 0.05),
      isoPtZ(stepU0 - cheekW, vEdge - stepDepth * 3 - 0.8, 0.05),
    ],
    'rgba(15, 23, 42, 0.20)'
  );

  // 2. Raised octagonal stone plinth (`z = 0..deckZ`) — visible front-facing faces: 5->6, 6->7, 7->0
  const plinthFaces: Array<{ k: number; fill: string }> = [
    { k: 5, fill: '#d8d3c8' }, // sunlit SW front-left face (with steps)
    { k: 6, fill: '#c2c8d1' }, // bottom-center transition face
    { k: 7, fill: '#94a3b8' }, // shaded SE front-right face
  ];
  for (const pf of plinthFaces) {
    const kNext = (pf.k + 1) & 7;
    const b0 = octPt(R, pf.k, 0);
    const b1 = octPt(R, kNext, 0);
    const t1 = octPt(R, kNext, deckZ);
    const t0 = octPt(R, pf.k, deckZ);
    drawIsoQuad(ctx, [b0, b1, t1, t0], pf.fill, ink, 0.95 * invScale);

    // Subtle stone block mid-joint line on plinth face
    const midB = { x: (b0.x + b1.x) * 0.5, y: (b0.y + b1.y) * 0.5 };
    const midT = { x: (t0.x + t1.x) * 0.5, y: (t0.y + t1.y) * 0.5 };
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    ctx.moveTo(midB.x, midB.y);
    ctx.lineTo(midT.x, midT.y);
    ctx.stroke();
  }

  // Octagonal stone curb top rim + warm wooden plank interior floor (`z = deckZ`)
  const rimPts = Array.from({ length: 8 }, (_, k) => octPt(R, k, deckZ));
  drawIsoQuad(ctx, rimPts, '#e5e0d5', ink, 1.0 * invScale);

  const woodR = R * 0.87;
  const woodPts = Array.from({ length: 8 }, (_, k) => octPt(woodR, k, deckZ));
  drawIsoQuad(ctx, woodPts, '#c98a4b', ink, 0.75 * invScale);

  // Subtle wooden plank lines clipped cleanly inside the wooden floor octagon
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < woodPts.length; i++) {
    if (i === 0) ctx.moveTo(woodPts[i].x, woodPts[i].y);
    else ctx.lineTo(woodPts[i].x, woodPts[i].y);
  }
  ctx.closePath();
  ctx.clip();
  ctx.strokeStyle = 'rgba(120, 53, 15, 0.34)';
  ctx.lineWidth = 0.7 * invScale;
  ctx.beginPath();
  for (let dv = -woodR + 2.2; dv <= woodR - 2.0; dv += 2.6) {
    const pA = isoPtZ(cu - woodR, cv + dv, deckZ);
    const pB = isoPtZ(cu + woodR, cv + dv, deckZ);
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
  }
  ctx.stroke();
  ctx.restore();

  // Subtle decorative circular inlay medallion in the center of the timber floor
  const floorCenter = isoPtZ(cu, cv, deckZ);
  ctx.fillStyle = '#b47438';
  ctx.strokeStyle = 'rgba(120, 53, 15, 0.45)';
  ctx.lineWidth = 0.7 * invScale;
  ctx.beginPath();
  ctx.ellipse(floorCenter.x, floorCenter.y, R * 0.34, R * 0.17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 3. Entry steps leading up onto the gazebo platform (from front -v walkway onto edge 5->6)
  // Left stone cheek wall (smaller u -> behind steps in isometric painter's order)
  drawIsoBox(
    ctx,
    stepU0 - cheekW,
    stepU0,
    vEdge - stepDepth * 2.9,
    vEdge + 0.4,
    0,
    3.6,
    { roof: '#e7e2d7', leftWall: '#d5cfc2', rightWall: '#94a3b8', outline: ink },
    invScale,
    0.75
  );

  // 3 descending stone steps (top -> middle -> bottom = back-to-front in -v)
  const stepSpecs = [
    { v0: vEdge - stepDepth, v1: vEdge + 0.4, zTop: 3.45 },
    { v0: vEdge - stepDepth * 2, v1: vEdge - stepDepth, zTop: 2.30 },
    { v0: vEdge - stepDepth * 3, v1: vEdge - stepDepth * 2, zTop: 1.15 },
  ];
  for (const st of stepSpecs) {
    drawIsoBox(
      ctx,
      stepU0,
      stepU1,
      st.v0,
      st.v1,
      0,
      st.zTop,
      { roof: '#ebe6dc', leftWall: '#cbd5e1', rightWall: '#94a3b8', outline: ink },
      invScale,
      0.75
    );
  }

  // Right stone cheek wall (larger u -> strictly in front of steps)
  drawIsoBox(
    ctx,
    stepU1,
    stepU1 + cheekW,
    vEdge - stepDepth * 2.9,
    vEdge + 0.4,
    0,
    3.6,
    { roof: '#e7e2d7', leftWall: '#d5cfc2', rightWall: '#94a3b8', outline: ink },
    invScale,
    0.75
  );

  // 4. Depth-sorted 8 slender gazebo columns + 7 open balustrade spans (skip entrance edge 5->6)
  type GazeboPart =
    | { kind: 'rail'; k: number; depth: number }
    | { kind: 'column'; k: number; depth: number }
    | { kind: 'innerBench'; depth: number };

  const colRadius = R * 0.91;
  const parts: GazeboPart[] = [];
  for (let k = 0; k < 8; k++) {
    const uv = octUV(colRadius, k);
    parts.push({ kind: 'column', k, depth: uv.u - uv.v + 0.05 });
    if (k !== 5) {
      const uvNext = octUV(colRadius, (k + 1) & 7);
      parts.push({
        kind: 'rail',
        k,
        depth: (uv.u + uvNext.u) * 0.5 - (uv.v + uvNext.v) * 0.5,
      });
    }
  }
  // Cozy built-in wooden bench tucked along the rear interior side (near edge 1->2 / 2->3)
  const benchCenterUV = octUV(R * 0.62, 2);
  parts.push({ kind: 'innerBench', depth: benchCenterUV.u - benchCenterUV.v });

  parts.sort((a, b) => a.depth - b.depth);

  for (const part of parts) {
    if (part.kind === 'innerBench') {
      // Built-in warm timber bench on back edge inside the gazebo
      const a0 = octUV(R * 0.70, 1);
      const a1 = octUV(R * 0.70, 2);
      const b0 = octUV(R * 0.54, 1);
      const b1 = octUV(R * 0.54, 2);
      const seatZ = deckZ + 2.1;
      drawIsoQuad(
        ctx,
        [
          isoPtZ(a0.u, a0.v, seatZ),
          isoPtZ(a1.u, a1.v, seatZ),
          isoPtZ(b1.u, b1.v, seatZ),
          isoPtZ(b0.u, b0.v, seatZ),
        ],
        '#92400e',
        ink,
        0.7 * invScale
      );
      drawIsoQuad(
        ctx,
        [
          isoPtZ(b0.u, b0.v, deckZ),
          isoPtZ(b1.u, b1.v, deckZ),
          isoPtZ(b1.u, b1.v, seatZ),
          isoPtZ(b0.u, b0.v, seatZ),
        ],
        '#78350f',
        ink,
        0.65 * invScale
      );
    } else if (part.kind === 'rail') {
      const k0 = part.k;
      const k1 = (k0 + 1) & 7;
      const uv0 = octUV(colRadius, k0);
      const uv1 = octUV(colRadius, k1);

      // Vertical wrought-iron balusters (4 evenly spaced spindles)
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 0.95 * invScale;
      ctx.beginPath();
      for (let s = 1; s <= 4; s++) {
        const t = s / 5;
        const su = uv0.u + (uv1.u - uv0.u) * t;
        const sv = uv0.v + (uv1.v - uv0.v) * t;
        const pB = isoPtZ(su, sv, railBotZ);
        const pT = isoPtZ(su, sv, railTopZ);
        ctx.moveTo(pB.x, pB.y);
        ctx.lineTo(pT.x, pT.y);
      }
      ctx.stroke();

      // Lower dark iron rail
      const lb0 = isoPtZ(uv0.u, uv0.v, railBotZ);
      const lb1 = isoPtZ(uv1.u, uv1.v, railBotZ);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.65 * invScale;
      ctx.beginPath();
      ctx.moveTo(lb0.x, lb0.y);
      ctx.lineTo(lb1.x, lb1.y);
      ctx.stroke();

      // Mid decorative cross-bracing diamond in balustrade panel
      const midU = (uv0.u + uv1.u) * 0.5;
      const midV = (uv0.v + uv1.v) * 0.5;
      const midZ = (railBotZ + railTopZ) * 0.5;
      const crL = isoPtZ(uv0.u + (uv1.u - uv0.u) * 0.22, uv0.v + (uv1.v - uv0.v) * 0.22, midZ);
      const crR = isoPtZ(uv0.u + (uv1.u - uv0.u) * 0.78, uv0.v + (uv1.v - uv0.v) * 0.78, midZ);
      const crT = isoPtZ(midU, midV, railTopZ - 0.35);
      const crB = isoPtZ(midU, midV, railBotZ + 0.35);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.72)';
      ctx.lineWidth = 0.8 * invScale;
      ctx.beginPath();
      ctx.moveTo(crL.x, crL.y);
      ctx.lineTo(crT.x, crT.y);
      ctx.lineTo(crR.x, crR.y);
      ctx.lineTo(crB.x, crB.y);
      ctx.closePath();
      ctx.stroke();

      // Upper handrail (dark outline + warm varnished wood top cap)
      const lt0 = isoPtZ(uv0.u, uv0.v, railTopZ);
      const lt1 = isoPtZ(uv1.u, uv1.v, railTopZ);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.4 * invScale;
      ctx.beginPath();
      ctx.moveTo(lt0.x, lt0.y);
      ctx.lineTo(lt1.x, lt1.y);
      ctx.stroke();
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.25 * invScale;
      ctx.stroke();
    } else {
      // Slender cream-white painted timber/cast-iron pavilion column with pedestal base & capital
      const uv = octUV(colRadius, part.k);
      const bot = isoPtZ(uv.u, uv.v, deckZ);
      const top = isoPtZ(uv.u, uv.v, eaveZ);

      // Pedestal base block
      const colHalf = 0.9;
      drawIsoBox(
        ctx,
        uv.u - colHalf,
        uv.u + colHalf,
        uv.v - colHalf,
        uv.v + colHalf,
        deckZ,
        deckZ + 2.2,
        { roof: '#f8fafc', leftWall: '#f1f5f9', rightWall: '#cbd5e1', outline: ink },
        invScale,
        0.65
      );

      // Column shaft (crisp ink outline + sunlit cream shaft + subtle shadow highlight)
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3.2 * invScale;
      ctx.beginPath();
      ctx.moveTo(bot.x, bot.y - 2.0);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.75 * invScale;
      ctx.beginPath();
      ctx.moveTo(bot.x - 0.25, bot.y - 2.0);
      ctx.lineTo(top.x - 0.25, top.y);
      ctx.stroke();

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 0.75 * invScale;
      ctx.beginPath();
      ctx.moveTo(bot.x + 0.55, bot.y - 2.0);
      ctx.lineTo(top.x + 0.55, top.y);
      ctx.stroke();

      // Column capital collar right under eave frieze
      const capPt = isoPtZ(uv.u, uv.v, eaveZ - 1.5);
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.75 * invScale;
      ctx.beginPath();
      ctx.ellipse(capPt.x, capPt.y, 2.2, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Sloped wrought-iron entry handrails flanking the front steps (joining columns 5 & 6 to cheek walls)
  const col5UV = octUV(colRadius, 5);
  const col6UV = octUV(colRadius, 6);
  const stepRailPairs: Array<[{ x: number; y: number }, { x: number; y: number }]> = [
    [
      isoPtZ(col5UV.u, col5UV.v, railTopZ),
      isoPtZ(stepU0 - cheekW * 0.5, vEdge - stepDepth * 2.6, 3.6 + 1.5),
    ],
    [
      isoPtZ(col6UV.u, col6UV.v, railTopZ),
      isoPtZ(stepU1 + cheekW * 0.5, vEdge - stepDepth * 2.6, 3.6 + 1.5),
    ],
  ];
  for (const [rStart, rEnd] of stepRailPairs) {
    // Small front handrail post on top of cheek wall
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5 * invScale;
    ctx.beginPath();
    ctx.moveTo(rEnd.x, rEnd.y + 1.6);
    ctx.lineTo(rEnd.x, rEnd.y);
    ctx.stroke();

    // Sloped handrail bar
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.0 * invScale;
    ctx.beginPath();
    ctx.moveTo(rStart.x, rStart.y);
    ctx.lineTo(rEnd.x, rEnd.y);
    ctx.stroke();
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 1.0 * invScale;
    ctx.stroke();
  }

  // 5. Decorative cream eave frieze & shaded soffit ring below the conical roof (`z = eaveZ - 1.7 .. eaveZ`)
  const friezeFaces: Array<{ k: number; fill: string }> = [
    { k: 5, fill: '#f8fafc' },
    { k: 6, fill: '#e2e8f0' },
    { k: 7, fill: '#cbd5e1' },
  ];
  for (const ff of friezeFaces) {
    const kNext = (ff.k + 1) & 7;
    const b0 = octPt(friezeR, ff.k, eaveZ - 1.7);
    const b1 = octPt(friezeR, kNext, eaveZ - 1.7);
    const t1 = octPt(friezeR, kNext, eaveZ + 0.2);
    const t0 = octPt(friezeR, ff.k, eaveZ + 0.2);
    drawIsoQuad(ctx, [b0, b1, t1, t0], ff.fill, ink, 0.85 * invScale);
  }

  // 6. Octagonal conical tiled roof (`z = eaveZ .. apexZ`) with overhang, shingle rows & SW/SE shading
  const apexPt = isoPtZ(cu, cv, apexZ);
  // Warm terracotta / burgundy shingle palette for strong contrast against lush green park trees
  const roofFacePalette: Record<number, string> = {
    0: '#8a2d22', // right-back shaded
    1: '#7c261d', // back-right dark shade
    2: '#8a2f24', // back shade
    3: '#b94433', // back-left lit
    4: '#d95843', // sunlit left
    5: '#cf4c38', // sunlit front-left SW
    6: '#b03b2c', // front-bottom mid-tone
    7: '#8f2e23', // shaded front-right SE
  };

  // Sort the 8 triangular roof facets back-to-front by edge midpoint isometric depth
  const roofFacets = Array.from({ length: 8 }, (_, k) => {
    const uv0 = octUV(roofR, k);
    const uv1 = octUV(roofR, (k + 1) & 7);
    return {
      k,
      depth: (uv0.u + uv1.u) * 0.5 - (uv0.v + uv1.v) * 0.5,
    };
  }).sort((a, b) => a.depth - b.depth);

  for (const rf of roofFacets) {
    const k0 = rf.k;
    const k1 = (k0 + 1) & 7;
    const p0 = octPt(roofR, k0, eaveZ);
    const p1 = octPt(roofR, k1, eaveZ);
    const fill = roofFacePalette[k0] ?? '#b03b2c';

    // Main triangular roof facet
    drawIsoQuad(ctx, [p0, p1, apexPt], fill, ink, 1.05 * invScale);

    // Subtle shingle courses on visible front & side facets
    if (k0 === 3 || k0 === 4 || k0 === 5 || k0 === 6 || k0 === 7 || k0 === 0) {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.26)';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      for (const t of [0.28, 0.56, 0.80]) {
        const s0x = p0.x + (apexPt.x - p0.x) * t;
        const s0y = p0.y + (apexPt.y - p0.y) * t;
        const s1x = p1.x + (apexPt.x - p1.x) * t;
        const s1y = p1.y + (apexPt.y - p1.y) * t;
        ctx.moveTo(s0x, s0y);
        ctx.lineTo(s1x, s1y);
      }
      ctx.stroke();
    }

    // Subtle sunlit highlight glint on the brightest SW facet (k = 5)
    if (k0 === 5) {
      const h0 = { x: p0.x + (p1.x - p0.x) * 0.18, y: p0.y + (p1.y - p0.y) * 0.18 };
      const h1 = { x: p0.x + (p1.x - p0.x) * 0.44, y: p0.y + (p1.y - p0.y) * 0.44 };
      drawIsoQuad(
        ctx,
        [
          { x: h0.x + (apexPt.x - h0.x) * 0.14, y: h0.y + (apexPt.y - h0.y) * 0.14 },
          { x: h1.x + (apexPt.x - h1.x) * 0.14, y: h1.y + (apexPt.y - h1.y) * 0.14 },
          { x: apexPt.x - 0.6, y: apexPt.y + 1.4 },
        ],
        'rgba(255, 237, 213, 0.22)'
      );
    }
  }

  // Crisp outer hip ridges & dark lower eave trim along visible front edges
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2 * invScale;
  ctx.beginPath();
  for (const k of [4, 5, 6, 7]) {
    const p0 = octPt(roofR, k, eaveZ);
    const p1 = octPt(roofR, (k + 1) & 7, eaveZ);
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
  }
  ctx.stroke();

  // 7. Ornamental brass-and-iron roof finial / spire atop the conical peak
  // Small dark metal peak cap
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  ctx.ellipse(apexPt.x, apexPt.y + 0.4, 2.8, 1.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Slender spire needle
  const spireTopY = apexPt.y - 6.2;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5 * invScale;
  ctx.beginPath();
  ctx.moveTo(apexPt.x, apexPt.y - 0.2);
  ctx.lineTo(apexPt.x, spireTopY);
  ctx.stroke();

  // Warm golden-brass finial orb
  ctx.fillStyle = '#fbbf24';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.8 * invScale;
  ctx.beginPath();
  ctx.arc(apexPt.x, apexPt.y - 3.6, 1.85, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders a cartoon 3D roadside street lamp with a stepped sidewalk plinth, slender tapered
 * dark-steel pole (`#334155` / `#64748b`), gently arched cantilever arm overhanging the roadway,
 * and a modern dark-graphite cobra-head luminaire with warm diffuser glass (`#fef3c7`).
 */
function drawStreetLamp3D(
  ctx: CanvasRenderingContext2D,
  prop: Extract<UrbanProp3D, { propKind: 'streetLamp' }>,
  invScale: number
) {
  const basePt = isoToCanvas(prop.u, prop.v);
  const armReach = prop.isAvenue ? 10 : 8.5;
  const armGroundPt = isoToCanvas(
    prop.u + prop.armDirU * armReach,
    prop.v + prop.armDirV * armReach
  );
  const h = prop.height;
  const poleHalfBottom = prop.isAvenue ? 1.25 : 1.05;
  const poleHalfTop = prop.isAvenue ? 0.8 : 0.7;
  const plinthH = prop.isAvenue ? 3.2 : 2.6;
  const poleTopY = basePt.y - h + 2.2;
  const armTipX = armGroundPt.x;
  const armTipY = armGroundPt.y - h;
  const armCtrlX = basePt.x + (armTipX - basePt.x) * 0.42;
  const armCtrlY = Math.min(poleTopY, armTipY) - 2.6;

  ctx.save();

  // 1. Subtle contact shadow directly beneath sidewalk plinth
  ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.ellipse(basePt.x, basePt.y + 0.3, prop.isAvenue ? 3.0 : 2.6, 1.45, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Stepped sidewalk pedestal / plinth
  const plinthRx = prop.isAvenue ? 2.15 : 1.85;
  const plinthRy = prop.isAvenue ? 1.1 : 0.95;
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  ctx.ellipse(basePt.x, basePt.y, plinthRx, plinthRy, 0, 0, Math.PI);
  ctx.lineTo(basePt.x - plinthRx * 0.78, basePt.y - plinthH);
  ctx.lineTo(basePt.x + plinthRx * 0.78, basePt.y - plinthH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.ellipse(basePt.x, basePt.y - plinthH, plinthRx * 0.78, plinthRy * 0.78, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 3. Slender tapered steel pole (#334155 body, #64748b sunlit edge, #1e293b outline)
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  ctx.moveTo(basePt.x - poleHalfBottom, basePt.y - plinthH + 0.4);
  ctx.lineTo(basePt.x + poleHalfBottom, basePt.y - plinthH + 0.4);
  ctx.lineTo(basePt.x + poleHalfTop, poleTopY);
  ctx.lineTo(basePt.x - poleHalfTop, poleTopY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Subtle lighter steel highlight along left side of pole
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 0.7 * invScale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(basePt.x - poleHalfBottom * 0.42, basePt.y - plinthH - 0.2);
  ctx.lineTo(basePt.x - poleHalfTop * 0.36, poleTopY + 0.6);
  ctx.stroke();

  // 4. Gently arched cantilever arm extending over the roadway
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = (prop.isAvenue ? 2.6 : 2.3) * invScale;
  ctx.beginPath();
  ctx.moveTo(basePt.x, poleTopY + 0.5);
  ctx.quadraticCurveTo(armCtrlX, armCtrlY, armTipX, armTipY);
  ctx.stroke();

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = (prop.isAvenue ? 1.3 : 1.15) * invScale;
  ctx.beginPath();
  ctx.moveTo(basePt.x, poleTopY + 0.5);
  ctx.quadraticCurveTo(armCtrlX, armCtrlY, armTipX, armTipY);
  ctx.stroke();

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 0.5 * invScale;
  ctx.beginPath();
  ctx.moveTo(basePt.x, poleTopY - 0.1);
  ctx.quadraticCurveTo(armCtrlX, armCtrlY - 0.45, armTipX, armTipY - 0.35);
  ctx.stroke();

  // 5. Modern cobra-head luminaire fixture (warm diffuser underside + dark-graphite hood)
  const dx = armGroundPt.x - basePt.x;
  const dy = armGroundPt.y - basePt.y;
  const dLen = Math.hypot(dx, dy) || 1;
  const ux = dx / dLen;
  const uy = dy / dLen;
  const headX = armTipX + ux * 0.9;
  const headY = armTipY + uy * 0.5;
  const tilt = Math.atan2(uy * 0.4, Math.abs(ux) + 0.5) * (ux < 0 ? -1 : 1);

  const hoodRx = prop.isAvenue ? 3.8 : 3.2;
  const hoodRy = prop.isAvenue ? 1.65 : 1.45;
  const lensRx = prop.isAvenue ? 2.9 : 2.45;
  const lensRy = prop.isAvenue ? 1.25 : 1.05;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(tilt);

  // Warm diffuser glass underneath
  ctx.fillStyle = '#fef3c7';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.75 * invScale;
  ctx.beginPath();
  ctx.ellipse(0, 0.85, lensRx, lensRy, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Bright warm filament center
  ctx.fillStyle = '#fffbeb';
  ctx.beginPath();
  ctx.ellipse(0, 0.9, lensRx * 0.58, lensRy * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();

  // Dark-graphite upper hood
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.95 * invScale;
  ctx.beginPath();
  ctx.ellipse(0, -0.25, hoodRx, hoodRy, 0, Math.PI, Math.PI * 2);
  ctx.quadraticCurveTo(hoodRx * 0.55, 0.8, 0, 0.65);
  ctx.quadraticCurveTo(-hoodRx * 0.55, 0.8, -hoodRx, -0.25);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Crisp metallic hood highlight
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 0.65 * invScale;
  ctx.beginPath();
  ctx.moveTo(-hoodRx * 0.55, -hoodRy * 0.58);
  ctx.quadraticCurveTo(0, -hoodRy * 0.95, hoodRx * 0.5, -hoodRy * 0.52);
  ctx.stroke();

  ctx.restore();
  ctx.restore();
}

/**
 * Renders a detailed 3D cartoon isometric bus stop shelter (`propKind: 'busStopShelter'`)
 * plus its roadside D-15 bus stop sign pole & trash bin, open toward `-sideSign` (bay side).
 * Internal sub-elements are depth-sorted by isometric `(u - v)` so all 4 street orientations
 * render cleanly without inside-out overlaps, while sharing <= 4 compact atlas archetypes.
 */
function drawBusStopShelter3D(
  ctx: CanvasRenderingContext2D,
  prop: Extract<UrbanProp3D, { propKind: 'busStopShelter' }>,
  invScale: number
) {
  const halfLen = prop.width * 0.5; // 11u along street
  const backPerp = 2.65;
  const frontPostPerp = -2.0;
  const canopyFrontPerp = -3.5;
  const canopyBackPerp = 3.15;
  const canopyHalfLen = halfLen + 0.65;

  const ptUV = (along: number, perp: number) => ({
    u: prop.streetAxis === 'u' ? prop.u + prop.sideSign * perp : prop.u + prop.travelDir * along,
    v: prop.streetAxis === 'u' ? prop.v + prop.travelDir * along : prop.v + prop.sideSign * perp,
  });

  const ptZ = (along: number, perp: number, z: number) => {
    const p = ptUV(along, perp);
    return isoPtZ(p.u, p.v, z);
  };

  const depthAt = (along: number, perp: number) => {
    const p = ptUV(along, perp);
    return p.u - p.v;
  };

  // Gently sloped modern flat roof (higher on open bay side, draining slightly toward back)
  const roofBottomZ = (perp: number) => {
    const t = (perp - canopyFrontPerp) / (canopyBackPerp - canopyFrontPerp);
    return 16.5 - t * 1.3;
  };

  const drawLocalBox = (
    a0: number,
    a1: number,
    p0: number,
    p1: number,
    z0: number,
    z1: number,
    colors: {
      roof: string;
      leftWall: string;
      rightWall: string;
      outline?: string;
      ridge?: string;
    },
    outlineW = 0.9
  ) => {
    const c00 = ptUV(a0, p0);
    const c10 = ptUV(a1, p0);
    const c11 = ptUV(a1, p1);
    const c01 = ptUV(a0, p1);
    return drawIsoBox(
      ctx,
      Math.min(c00.u, c10.u, c11.u, c01.u),
      Math.max(c00.u, c10.u, c11.u, c01.u),
      Math.min(c00.v, c10.v, c11.v, c01.v),
      Math.max(c00.v, c10.v, c11.v, c01.v),
      z0,
      z1,
      colors,
      invScale,
      outlineW
    );
  };

  const drawGlassPanel = (
    a0: number,
    p0: number,
    a1: number,
    p1: number,
    zBot: number,
    zTop0: number,
    zTop1: number
  ) => {
    const q0 = ptZ(a0, p0, zBot);
    const q1 = ptZ(a1, p1, zBot);
    const q2 = ptZ(a1, p1, zTop1);
    const q3 = ptZ(a0, p0, zTop0);

    // Translucent sky-blue tempered glass fill
    drawIsoQuad(ctx, [q0, q1, q2, q3], 'rgba(125, 211, 252, 0.42)');

    // Subtle deeper blue-cyan tint along lower glass third
    const m0 = ptZ(a0, p0, zBot + (zTop0 - zBot) * 0.34);
    const m1 = ptZ(a1, p1, zBot + (zTop1 - zBot) * 0.34);
    drawIsoQuad(ctx, [q0, q1, m1, m0], 'rgba(56, 189, 248, 0.16)');

    // Crisp diagonal white specular reflection stripe across the glass pane
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const r0 = ptZ(lerp(a0, a1, 0.18), lerp(p0, p1, 0.18), zBot + 0.9);
    const r1 = ptZ(lerp(a0, a1, 0.36), lerp(p0, p1, 0.36), zBot + 0.9);
    const r2 = ptZ(lerp(a0, a1, 0.72), lerp(p0, p1, 0.72), lerp(zTop0, zTop1, 0.72) - 0.8);
    const r3 = ptZ(lerp(a0, a1, 0.54), lerp(p0, p1, 0.54), lerp(zTop0, zTop1, 0.54) - 0.8);
    drawIsoQuad(ctx, [r0, r1, r2, r3], 'rgba(240, 249, 255, 0.48)');

    // Second thin parallel highlight gleam
    const g0 = ptZ(lerp(a0, a1, 0.42), lerp(p0, p1, 0.42), zBot + 1.0);
    const g1 = ptZ(lerp(a0, a1, 0.48), lerp(p0, p1, 0.48), zBot + 1.0);
    const g2 = ptZ(lerp(a0, a1, 0.82), lerp(p0, p1, 0.82), lerp(zTop0, zTop1, 0.82) - 0.9);
    const g3 = ptZ(lerp(a0, a1, 0.76), lerp(p0, p1, 0.76), lerp(zTop0, zTop1, 0.76) - 0.9);
    drawIsoQuad(ctx, [g0, g1, g2, g3], 'rgba(255, 255, 255, 0.34)');

    // Slim dark-graphite steel perimeter frame around the glass pane
    drawIsoQuad(ctx, [q0, q1, q2, q3], undefined, '#1e293b', 0.95 * invScale);

    // Lower horizontal steel kick rail
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.45 * invScale;
    ctx.beginPath();
    ctx.moveTo(q0.x, q0.y);
    ctx.lineTo(q1.x, q1.y);
    ctx.stroke();
  };

  const drawD15SignPole = () => {
    const poleAlong = 16.2;
    const polePerp = -4.0;
    const base = ptZ(poleAlong, polePerp, 0);
    const poleH = 19.8;

    // Ground contact shadow & cast-iron base collar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.beginPath();
    ctx.ellipse(base.x + 1.4, base.y + 0.5, 2.8, 1.35, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.8 * invScale;
    ctx.beginPath();
    ctx.ellipse(base.x, base.y, 1.6, 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Slender galvanized steel pole
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.35 * invScale;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(base.x, base.y - poleH);
    ctx.stroke();

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 0.95 * invScale;
    ctx.beginPath();
    ctx.moveTo(base.x - 0.25, base.y - 0.4);
    ctx.lineTo(base.x - 0.25, base.y - poleH + 0.4);
    ctx.stroke();

    // Mid-height white timetable holder (rozkład jazdy)
    const ttX = base.x + 0.8;
    const ttY = base.y - 11.4;
    const ttW = 3.8;
    const ttH = 4.5;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.8 * invScale;
    ctx.beginPath();
    ctx.roundRect(ttX, ttY, ttW, ttH, 0.7);
    ctx.fill();
    ctx.stroke();

    // Blue top header bar & miniature printed schedule rows
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(ttX + 0.45, ttY + 0.45, ttW - 0.9, 1.0);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 0.55 * invScale;
    ctx.beginPath();
    ctx.moveTo(ttX + 0.65, ttY + 2.15);
    ctx.lineTo(ttX + ttW - 0.65, ttY + 2.15);
    ctx.moveTo(ttX + 0.65, ttY + 2.95);
    ctx.lineTo(ttX + ttW - 0.85, ttY + 2.95);
    ctx.moveTo(ttX + 0.65, ttY + 3.75);
    ctx.lineTo(ttX + ttW - 0.75, ttY + 3.75);
    ctx.stroke();

    // Top Polish D-15 bus stop sign (yellow outer border + royal blue field + white bus icon)
    const signSize = 7.4;
    const sx = base.x - signSize * 0.5;
    const sy = base.y - poleH - 3.6;

    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.0 * invScale;
    ctx.beginPath();
    ctx.roundRect(sx, sy, signSize, signSize, 1.1);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0284c7';
    ctx.beginPath();
    ctx.roundRect(sx + 1.05, sy + 1.05, signSize - 2.1, signSize - 2.1, 0.6);
    ctx.fill();

    // Stylized front bus silhouette inside D-15 sign
    const bx = base.x;
    const by = sy + signSize * 0.5;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(bx - 1.85, by - 1.85, 3.7, 3.2, 0.55);
    ctx.fill();
    // Dark blue bus windshield
    ctx.fillStyle = '#0369a1';
    ctx.fillRect(bx - 1.35, by - 1.3, 2.7, 1.25);
    // Warm tiny headlights & tires
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(bx - 1.4, by + 0.45, 0.75, 0.5);
    ctx.fillRect(bx + 0.65, by + 0.45, 0.75, 0.5);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bx - 1.5, by + 1.35, 0.85, 0.65);
    ctx.fillRect(bx + 0.65, by + 1.35, 0.85, 0.65);
  };

  ctx.save();

  const d15InFront = depthAt(16.2, -4.0) >= depthAt(0, 0);
  if (!d15InFront) {
    drawD15SignPole();
  }

  // 1. Soft ground contact shadow beneath shelter footprint & trash bin
  drawIsoQuad(
    ctx,
    [
      ptZ(-halfLen - 0.5, -2.5, 0),
      ptZ(halfLen + 0.5, -2.5, 0),
      ptZ(halfLen + 0.5, backPerp + 0.6, 0),
      ptZ(-halfLen - 0.5, backPerp + 0.6, 0),
    ],
    'rgba(15, 23, 42, 0.2)'
  );
  const binShadow = ptZ(-13.6, 1.0, 0);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.ellipse(binShadow.x + 1.0, binShadow.y + 0.4, 3.1, 1.55, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Depth-sorted shelter vertical components (walls, steel posts, bench, citylight cabinet, trash bin)
  const verticalParts: Array<{ depth: number; draw: () => void }> = [];

  // 2a. Urban municipal trash bin beside entry side of shelter
  verticalParts.push({
    depth: depthAt(-13.6, 1.0),
    draw: () => {
      drawLocalBox(
        -14.65,
        -12.55,
        -0.05,
        2.05,
        0,
        5.0,
        {
          roof: '#475569',
          leftWall: '#334155',
          rightWall: '#1e293b',
          outline: '#0f172a',
          ridge: 'none',
        },
        0.85
      );
      // Recycling accent collar + domed lid
      drawLocalBox(
        -14.75,
        -12.45,
        -0.15,
        2.15,
        4.6,
        5.6,
        {
          roof: '#22c55e',
          leftWall: '#16a34a',
          rightWall: '#15803d',
          outline: '#0f172a',
          ridge: 'none',
        },
        0.75
      );
      drawLocalBox(
        -14.45,
        -12.75,
        0.15,
        1.85,
        5.6,
        6.4,
        {
          roof: '#334155',
          leftWall: '#1e293b',
          rightWall: '#0f172a',
          outline: '#0f172a',
          ridge: 'none',
        },
        0.7
      );
    },
  });

  // 2b. 4 slender dark-graphite rear steel columns
  const rearPostAlongs = [-halfLen + 0.4, -3.5, 3.5, halfLen - 0.4];
  const rearPostZ = roofBottomZ(backPerp) + 0.2;
  for (let i = 0; i < rearPostAlongs.length; i++) {
    const a = rearPostAlongs[i];
    verticalParts.push({
      depth: depthAt(a, backPerp),
      draw: () => {
        drawLocalBox(
          a - 0.42,
          a + 0.42,
          backPerp - 0.42,
          backPerp + 0.42,
          0,
          rearPostZ,
          {
            roof: '#475569',
            leftWall: '#334155',
            rightWall: '#1e293b',
            outline: '#0f172a',
            ridge: 'none',
          },
          0.8
        );
      },
    });
  }

  // 2c. 3 semi-transparent blue tempered glass panels forming the back wall
  const glassTopBack = roofBottomZ(backPerp) - 0.45;
  for (let i = 0; i < rearPostAlongs.length - 1; i++) {
    const a0 = rearPostAlongs[i] + 0.35;
    const a1 = rearPostAlongs[i + 1] - 0.35;
    verticalParts.push({
      depth: depthAt((a0 + a1) * 0.5, backPerp),
      draw: () => {
        drawGlassPanel(a0, backPerp, a1, backPerp, 1.5, glassTopBack, glassTopBack);
      },
    });
  }

  // 2d. Entry-side glass windbreak wall + slim front-entry steel post
  verticalParts.push({
    depth: depthAt(-halfLen + 0.4, (frontPostPerp + backPerp) * 0.5),
    draw: () => {
      drawGlassPanel(
        -halfLen + 0.4,
        frontPostPerp + 0.25,
        -halfLen + 0.4,
        backPerp - 0.25,
        1.5,
        roofBottomZ(frontPostPerp) - 0.5,
        glassTopBack
      );
    },
  });
  verticalParts.push({
    depth: depthAt(-halfLen + 0.4, frontPostPerp),
    draw: () => {
      drawLocalBox(
        -halfLen,
        -halfLen + 0.85,
        frontPostPerp - 0.42,
        frontPostPerp + 0.42,
        0,
        roofBottomZ(frontPostPerp) + 0.2,
        {
          roof: '#475569',
          leftWall: '#334155',
          rightWall: '#1e293b',
          outline: '#0f172a',
          ridge: 'none',
        },
        0.8
      );
    },
  });

  // 2e. Warm wooden bench on dark metal legs tucked inside shelter along back wall
  verticalParts.push({
    depth: depthAt(-1.6, 1.15),
    draw: () => {
      // Metal leg supports
      for (const legA of [-6.9, 3.6]) {
        drawLocalBox(
          legA - 0.35,
          legA + 0.35,
          0.55,
          1.95,
          0,
          3.1,
          {
            roof: '#334155',
            leftWall: '#1e293b',
            rightWall: '#0f172a',
            outline: '#0f172a',
            ridge: 'none',
          },
          0.7
        );
      }
      // Honey-oak bench seat plank
      drawLocalBox(
        -8.5,
        5.2,
        0.4,
        2.0,
        3.0,
        3.95,
        {
          roof: '#f59e0b',
          leftWall: '#d97706',
          rightWall: '#b45309',
          outline: '#1e293b',
          ridge: 'rgba(255, 251, 235, 0.4)',
        },
        0.8
      );
      // Wooden backrest slat
      drawLocalBox(
        -8.5,
        5.2,
        1.75,
        2.25,
        4.45,
        6.15,
        {
          roof: '#fbbf24',
          leftWall: '#d97706',
          rightWall: '#92400e',
          outline: '#1e293b',
          ridge: 'none',
        },
        0.75
      );
    },
  });

  // 2f. Exit-side illuminated Citylight / Bus Route Map display cabinet in dark-graphite frame
  const cabA0 = halfLen - 1.25;
  const cabA1 = halfLen + 0.2;
  const cabP0 = frontPostPerp - 0.3;
  const cabP1 = backPerp + 0.05;
  const cabTopZ = roofBottomZ((cabP0 + cabP1) * 0.5) - 0.15;
  verticalParts.push({
    depth: depthAt((cabA0 + cabA1) * 0.5, (cabP0 + cabP1) * 0.5),
    draw: () => {
      // Ground steel plinth under citylight cabinet
      drawLocalBox(
        cabA0 + 0.12,
        cabA1 - 0.12,
        cabP0 + 0.35,
        cabP1 - 0.35,
        0,
        1.5,
        {
          roof: '#334155',
          leftWall: '#1e293b',
          rightWall: '#0f172a',
          outline: '#0f172a',
          ridge: 'none',
        },
        0.75
      );
      // Sleek dark-graphite citylight aluminum housing
      drawLocalBox(
        cabA0,
        cabA1,
        cabP0,
        cabP1,
        1.5,
        cabTopZ,
        {
          roof: '#475569',
          leftWall: '#334155',
          rightWall: '#1e293b',
          outline: '#0f172a',
          ridge: 'rgba(148, 163, 184, 0.35)',
        },
        0.95
      );

      // Backlit transit map display panel drawn on whichever broad face faces the camera
      const mapFaceA =
        depthAt(cabA1, 0) > depthAt(cabA0, 0) ? cabA1 + 0.04 : cabA0 - 0.04;
      const mP0 = cabP0 + 0.55;
      const mP1 = cabP1 - 0.55;
      const mZ0 = 2.65;
      const mZ1 = cabTopZ - 1.15;

      // Illuminated cream-white display screen
      drawIsoQuad(
        ctx,
        [
          ptZ(mapFaceA, mP0, mZ0),
          ptZ(mapFaceA, mP1, mZ0),
          ptZ(mapFaceA, mP1, mZ1),
          ptZ(mapFaceA, mP0, mZ1),
        ],
        '#fefce8',
        '#0f172a',
        0.75 * invScale
      );

      // Transit header banner at top of citylight map
      const hdrZ0 = mZ1 - 1.55;
      drawIsoQuad(
        ctx,
        [
          ptZ(mapFaceA, mP0 + 0.15, hdrZ0),
          ptZ(mapFaceA, mP1 - 0.15, hdrZ0),
          ptZ(mapFaceA, mP1 - 0.15, mZ1 - 0.15),
          ptZ(mapFaceA, mP0 + 0.15, mZ1 - 0.15),
        ],
        '#0284c7'
      );

      // Subtle yellow accent title strip in header
      const hdrMidZ = (hdrZ0 + mZ1) * 0.5;
      const hA = ptZ(mapFaceA, mP0 + 0.65, hdrMidZ);
      const hB = ptZ(mapFaceA, mP1 - 0.65, hdrMidZ);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.moveTo(hA.x, hA.y);
      ctx.lineTo(hB.x, hB.y);
      ctx.stroke();

      // Colorful schematic city bus-route network diagram inside the display
      const mapPt = (fp: number, fz: number) =>
        ptZ(mapFaceA, mP0 + (mP1 - mP0) * fp, mZ0 + 1.35 + (hdrZ0 - mZ0 - 1.65) * fz);

      const drawRouteLine = (color: string, pts: ReadonlyArray<readonly [number, number]>) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.95 * invScale;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let k = 0; k < pts.length; k++) {
          const p = mapPt(pts[k][0], pts[k][1]);
          if (k === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      };

      drawRouteLine('#ef4444', [
        [0.14, 0.2],
        [0.45, 0.52],
        [0.86, 0.82],
      ]);
      drawRouteLine('#2563eb', [
        [0.15, 0.78],
        [0.48, 0.52],
        [0.84, 0.24],
      ]);
      drawRouteLine('#16a34a', [
        [0.24, 0.16],
        [0.24, 0.56],
        [0.74, 0.56],
      ]);
      drawRouteLine('#f59e0b', [
        [0.52, 0.84],
        [0.52, 0.2],
      ]);

      // Tiny white transit hub dots on route intersections
      for (const [fp, fz] of [
        [0.48, 0.52],
        [0.24, 0.56],
        [0.74, 0.56],
        [0.52, 0.26],
      ] as const) {
        const dp = mapPt(fp, fz);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 0.55 * invScale;
        ctx.beginPath();
        ctx.arc(dp.x, dp.y, 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Bottom legend bar inside display
      drawIsoQuad(
        ctx,
        [
          ptZ(mapFaceA, mP0 + 0.18, mZ0 + 0.18),
          ptZ(mapFaceA, mP1 - 0.18, mZ0 + 0.18),
          ptZ(mapFaceA, mP1 - 0.18, mZ0 + 1.15),
          ptZ(mapFaceA, mP0 + 0.18, mZ0 + 1.15),
        ],
        '#e2e8f0'
      );
    },
  });

  verticalParts.sort((a, b) => a.depth - b.depth);
  for (let i = 0; i < verticalParts.length; i++) {
    verticalParts[i].draw();
  }

  // 3. Gently sloped modern flat roof canopy (light underside soffit + LED strip + dark graphite fascia + ribbed top deck)
  const zBotFront = roofBottomZ(canopyFrontPerp);
  const zBotBack = roofBottomZ(canopyBackPerp);
  const roofThick = 1.35;
  const zTopFront = zBotFront + roofThick;
  const zTopBack = zBotBack + roofThick;

  const rbFL = ptZ(-canopyHalfLen, canopyFrontPerp, zBotFront);
  const rbFR = ptZ(canopyHalfLen, canopyFrontPerp, zBotFront);
  const rbBR = ptZ(canopyHalfLen, canopyBackPerp, zBotBack);
  const rbBL = ptZ(-canopyHalfLen, canopyBackPerp, zBotBack);

  const rtFL = ptZ(-canopyHalfLen, canopyFrontPerp, zTopFront);
  const rtFR = ptZ(canopyHalfLen, canopyFrontPerp, zTopFront);
  const rtBR = ptZ(canopyHalfLen, canopyBackPerp, zTopBack);
  const rtBL = ptZ(-canopyHalfLen, canopyBackPerp, zTopBack);

  // Light roof underside soffit
  drawIsoQuad(ctx, [rbFL, rbFR, rbBR, rbBL], '#cbd5e1', 'rgba(30, 41, 59, 0.45)', 0.75 * invScale);

  // Thin warm-white LED under-canopy ceiling light bar
  const ledPerp = -1.15;
  const ledZ = roofBottomZ(ledPerp) - 0.05;
  const ledA = ptZ(-halfLen + 1.4, ledPerp, ledZ);
  const ledB = ptZ(halfLen - 1.4, ledPerp, ledZ);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
  ctx.lineWidth = 2.1 * invScale;
  ctx.beginPath();
  ctx.moveTo(ledA.x, ledA.y);
  ctx.lineTo(ledB.x, ledB.y);
  ctx.stroke();
  ctx.strokeStyle = '#fffbeb';
  ctx.lineWidth = 0.9 * invScale;
  ctx.stroke();

  // Camera-facing roof perimeter fascia edges with directional SW/SE shading
  const fasciaEdges: Array<{
    quad: Array<{ x: number; y: number }>;
    outDepth: number;
    baseDepth: number;
    isFront: boolean;
    runsAlongU: boolean;
  }> = [
    {
      quad: [rbFL, rbFR, rtFR, rtFL],
      outDepth: depthAt(0, canopyFrontPerp - 1),
      baseDepth: depthAt(0, canopyFrontPerp),
      isFront: true,
      runsAlongU: prop.streetAxis === 'v',
    },
    {
      quad: [rbBL, rbBR, rtBR, rtBL],
      outDepth: depthAt(0, canopyBackPerp + 1),
      baseDepth: depthAt(0, canopyBackPerp),
      isFront: false,
      runsAlongU: prop.streetAxis === 'v',
    },
    {
      quad: [rbFL, rbBL, rtBL, rtFL],
      outDepth: depthAt(-canopyHalfLen - 1, 0),
      baseDepth: depthAt(-canopyHalfLen, 0),
      isFront: false,
      runsAlongU: prop.streetAxis === 'u',
    },
    {
      quad: [rbFR, rbBR, rtBR, rtFR],
      outDepth: depthAt(canopyHalfLen + 1, 0),
      baseDepth: depthAt(canopyHalfLen, 0),
      isFront: false,
      runsAlongU: prop.streetAxis === 'u',
    },
  ];

  for (let i = 0; i < fasciaEdges.length; i++) {
    const fe = fasciaEdges[i];
    if (fe.outDepth <= fe.baseDepth) continue;
    drawIsoQuad(
      ctx,
      fe.quad,
      fe.runsAlongU ? '#334155' : '#1e293b',
      '#0f172a',
      0.95 * invScale
    );
    // Crisp Polish transit yellow accent pinstripe along front canopy fascia
    if (fe.isFront) {
      const s0 = ptZ(-canopyHalfLen + 0.5, canopyFrontPerp, zBotFront + 0.55);
      const s1 = ptZ(canopyHalfLen - 0.5, canopyFrontPerp, zBotFront + 0.55);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.moveTo(s0.x, s0.y);
      ctx.lineTo(s1.x, s1.y);
      ctx.stroke();
    }
  }

  // Modern flat roof top deck (dark graphite outer frame + inset slate-metallic panels)
  drawIsoQuad(ctx, [rtFL, rtFR, rtBR, rtBL], '#334155', '#0f172a', 1.15 * invScale);

  const deckInset = 0.85;
  const dkFrontP = canopyFrontPerp + deckInset;
  const dkBackP = canopyBackPerp - deckInset;
  const dkZFront = roofBottomZ(dkFrontP) + roofThick + 0.05;
  const dkZBack = roofBottomZ(dkBackP) + roofThick + 0.05;
  drawIsoQuad(
    ctx,
    [
      ptZ(-canopyHalfLen + deckInset, dkFrontP, dkZFront),
      ptZ(canopyHalfLen - deckInset, dkFrontP, dkZFront),
      ptZ(canopyHalfLen - deckInset, dkBackP, dkZBack),
      ptZ(-canopyHalfLen + deckInset, dkBackP, dkZBack),
    ],
    '#64748b',
    'rgba(15, 23, 42, 0.45)',
    0.75 * invScale
  );

  // Subtle architectural glass-skylight sheen & structural roof seam ribs
  drawIsoQuad(
    ctx,
    [
      ptZ(-canopyHalfLen + deckInset + 0.4, dkFrontP + 0.3, dkZFront),
      ptZ(canopyHalfLen - deckInset - 0.4, dkFrontP + 0.3, dkZFront),
      ptZ(canopyHalfLen - deckInset - 0.4, (dkFrontP + dkBackP) * 0.5, (dkZFront + dkZBack) * 0.5),
      ptZ(-canopyHalfLen + deckInset + 0.4, (dkFrontP + dkBackP) * 0.5, (dkZFront + dkZBack) * 0.5),
    ],
    'rgba(226, 232, 240, 0.2)'
  );
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
  ctx.lineWidth = 0.75 * invScale;
  ctx.beginPath();
  for (const ribA of [-3.5, 3.5]) {
    const ra = ptZ(ribA, dkFrontP, dkZFront);
    const rb = ptZ(ribA, dkBackP, dkZBack);
    ctx.moveTo(ra.x, ra.y);
    ctx.lineTo(rb.x, rb.y);
  }
  ctx.stroke();

  // Subtle sunlit highlight rim along leading roof edge
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
  ctx.lineWidth = 0.8 * invScale;
  ctx.beginPath();
  ctx.moveTo(rtFL.x, rtFL.y);
  ctx.lineTo(rtFR.x, rtFR.y);
  ctx.stroke();

  if (d15InFront) {
    drawD15SignPole();
  }

  ctx.restore();
}

/**
 * Renders a crisp, cartoon-illustrated 3D roadside billboard (`propKind: 'roadsideBillboard'`)
 * with concrete plinth, heavy graphite steel pylon, rear steel truss/frame depth, top overhang
 * hood with 2 gooseneck spotlights, and 4 bold iconographic poster designs (no tiny illegible text).
 */
function drawRoadsideBillboard3D(
  ctx: CanvasRenderingContext2D,
  prop: Extract<UrbanProp3D, { propKind: 'roadsideBillboard' }>,
  invScale: number
) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Local isometric basis tilted ~18° toward oncoming avenue traffic for dynamic 3D roadside angle
  const tilt = 0.31; // ~18 degrees
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  const alongDirU = prop.axis === 'u' ? -prop.sideSign * sinT : cosT;
  const alongDirV = prop.axis === 'u' ? cosT : -prop.sideSign * sinT;
  const perpDirU = prop.axis === 'u' ? -prop.sideSign * cosT : -sinT;
  const perpDirV = prop.axis === 'u' ? -sinT : -prop.sideSign * cosT;

  const ptZ = (along: number, perp: number, z: number): { x: number; y: number } => {
    const p = isoToCanvas(
      prop.u + alongDirU * along + perpDirU * perp,
      prop.v + alongDirV * along + perpDirV * perp
    );
    return { x: p.x, y: p.y - z };
  };

  const fillPoly = (
    pts: ReadonlyArray<{ x: number; y: number }>,
    fill: string,
    stroke?: string,
    lineWidth = 1.0 * invScale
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

  const halfW = prop.width * 0.46; // ~11.0u half-span
  const halfD = 1.15;
  const zBoardBot = 9.5;
  const zBoardTop = prop.height; // 23

  // 1. Ground contact shadow ellipse
  const baseC = ptZ(0, 0, 0);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.ellipse(baseC.x + 2.4, baseC.y + 1.4, 11.5, 4.4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Concrete foundation plinth
  const plW = 2.8;
  const plD = 2.2;
  const plH = 2.2;
  const plFL = ptZ(-plW, halfD + 0.8, 0);
  const plFR = ptZ(plW, halfD + 0.8, 0);
  const plBR = ptZ(plW, -plD, 0);
  const plBL = ptZ(-plW, -plD, 0);
  const plTFL = ptZ(-plW, halfD + 0.8, plH);
  const plTFR = ptZ(plW, halfD + 0.8, plH);
  const plTBR = ptZ(plW, -plD, plH);
  const plTBL = ptZ(-plW, -plD, plH);
  fillPoly([plFL, plFR, plTFR, plTFL], '#94a3b8', '#1e293b', 0.9 * invScale);
  fillPoly([plFR, plBR, plTBR, plTFR], '#64748b', '#1e293b', 0.9 * invScale);
  fillPoly([plTFL, plTFR, plTBR, plTBL], '#cbd5e1', '#1e293b', 0.85 * invScale);

  // 3. Heavy graphite steel central pylon + angled support gussets
  const postW = 1.35;
  const postD = 1.05;
  const pFL = ptZ(-postW, postD, plH - 0.2);
  const pFR = ptZ(postW, postD, plH - 0.2);
  const pBR = ptZ(postW, -postD, plH - 0.2);
  const pTFL = ptZ(-postW, postD, zBoardBot + 0.6);
  const pTFR = ptZ(postW, postD, zBoardBot + 0.6);
  const pTBR = ptZ(postW, -postD, zBoardBot + 0.6);
  fillPoly([pFL, pFR, pTFR, pTFL], '#334155', '#1e293b', 1.05 * invScale);
  fillPoly([pFR, pBR, pTBR, pTFR], '#1e293b', '#0f172a', 0.95 * invScale);

  // Diagonal under-board steel truss struts
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5 * invScale;
  ctx.beginPath();
  const sMid = ptZ(0, 0, zBoardBot - 3.6);
  const sL = ptZ(-halfW * 0.56, 0, zBoardBot + 0.2);
  const sR = ptZ(halfW * 0.56, 0, zBoardBot + 0.2);
  ctx.moveTo(sMid.x, sMid.y);
  ctx.lineTo(sL.x, sL.y);
  ctx.moveTo(sMid.x, sMid.y);
  ctx.lineTo(sR.x, sR.y);
  ctx.stroke();

  // Determine which broad face (+halfD vs -halfD) faces the isometric viewer
  const posFaceC = ptZ(0, halfD, (zBoardBot + zBoardTop) * 0.5);
  const negFaceC = ptZ(0, -halfD, (zBoardBot + zBoardTop) * 0.5);
  const frontP = posFaceC.y >= negFaceC.y ? halfD : -halfD;
  const backP = -frontP;

  // 4. 3D metal billboard cabinet box (rear panel + side thickness + top roof cap)
  const bBL = ptZ(-halfW, backP, zBoardBot);
  const bBR = ptZ(halfW, backP, zBoardBot);
  const bTL = ptZ(-halfW, backP, zBoardTop);
  const bTR = ptZ(halfW, backP, zBoardTop);

  const fBL = ptZ(-halfW, frontP, zBoardBot);
  const fBR = ptZ(halfW, frontP, zBoardBot);
  const fTL = ptZ(-halfW, frontP, zBoardTop);
  const fTR = ptZ(halfW, frontP, zBoardTop);

  // Rear backing & subtle metal truss ribs
  fillPoly([bBL, bBR, bTR, bTL], '#334155', '#1e293b', 1.0 * invScale);

  // Visible side edge thickness (left or right side facing camera)
  const leftSideC = ptZ(-halfW, 0, (zBoardBot + zBoardTop) * 0.5);
  const rightSideC = ptZ(halfW, 0, (zBoardBot + zBoardTop) * 0.5);
  if (leftSideC.y >= rightSideC.y) {
    fillPoly([bBL, fBL, fTL, bTL], '#475569', '#1e293b', 1.0 * invScale);
  } else {
    fillPoly([bBR, fBR, fTR, bTR], '#475569', '#1e293b', 1.0 * invScale);
  }

  // Front dark steel frame
  fillPoly([fBL, fBR, fTR, fTL], '#1e293b', '#0f172a', 1.15 * invScale);

  // Helper mapping normalized poster coordinates (u in [0..1] left->right, v in [0..1] bottom->top) onto the 3D board face
  const insetW = halfW - 0.9;
  const insetBot = zBoardBot + 0.9;
  const insetTop = zBoardTop - 0.9;
  const posterPt = (tx: number, tz: number) =>
    ptZ(-insetW + tx * (insetW * 2), frontP, insetBot + tz * (insetTop - insetBot));

  // 5. Crisp 4-variant illustrated poster graphics (bold iconographic shapes, zero unreadable tiny text)
  const posterQuad = [posterPt(0, 0), posterPt(1, 0), posterPt(1, 1), posterPt(0, 1)];
  if (prop.variant === 0) {
    // Variant 0: Green-gold City Welcome banner (skyline silhouettes + golden sun + green trees)
    fillPoly(posterQuad, '#15803d', '#0f172a', 0.7 * invScale);
    // Warm golden upper sky band
    fillPoly(
      [posterPt(0, 0.44), posterPt(1, 0.44), posterPt(1, 1), posterPt(0, 1)],
      '#fef3c7'
    );
    // Golden sun disc
    const sunC = posterPt(0.78, 0.76);
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(sunC.x, sunC.y, 2.3, 0, Math.PI * 2);
    ctx.fill();
    // Stylized city skyline blocks
    const blocks: ReadonlyArray<readonly [number, number, number, string]> = [
      [0.14, 0.28, 0.72, '#1e3a8a'],
      [0.30, 0.48, 0.88, '#0f172a'],
      [0.50, 0.64, 0.68, '#334155'],
    ];
    for (let i = 0; i < blocks.length; i++) {
      const [x0, x1, topZ, col] = blocks[i];
      fillPoly(
        [posterPt(x0, 0.34), posterPt(x1, 0.34), posterPt(x1, topZ), posterPt(x0, topZ)],
        col
      );
    }
    // Lower lush green park strip + 2 bright emerald tree crowns
    fillPoly(
      [posterPt(0, 0), posterPt(1, 0), posterPt(1, 0.36), posterPt(0, 0.36)],
      '#16a34a'
    );
    for (const tx of [0.22, 0.74]) {
      const tc = posterPt(tx, 0.42);
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(tc.x, tc.y, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    // Crisp golden welcome accent bar
    fillPoly(
      [posterPt(0.06, 0.09), posterPt(0.94, 0.09), posterPt(0.94, 0.21), posterPt(0.06, 0.21)],
      '#fbbf24'
    );
  } else if (prop.variant === 1) {
    // Variant 1: Blue-white Local Market banner (stylized shopping basket + fresh produce)
    fillPoly(posterQuad, '#f8fafc', '#0f172a', 0.7 * invScale);
    // Bold royal-blue left diagonal/vertical panel
    fillPoly(
      [posterPt(0, 0), posterPt(0.46, 0), posterPt(0.56, 1), posterPt(0, 1)],
      '#0284c7'
    );
    // Stylized orange-red shopping basket on right half
    fillPoly(
      [posterPt(0.56, 0.22), posterPt(0.88, 0.22), posterPt(0.92, 0.56), posterPt(0.52, 0.56)],
      '#ea580c',
      '#1e293b',
      0.6 * invScale
    );
    // Fresh produce circles peeking above basket
    const produce: ReadonlyArray<readonly [number, number, string]> = [
      [0.62, 0.64, '#22c55e'],
      [0.72, 0.68, '#facc15'],
      [0.82, 0.63, '#ef4444'],
    ];
    for (let i = 0; i < produce.length; i++) {
      const pc = posterPt(produce[i][0], produce[i][1]);
      ctx.fillStyle = produce[i][2];
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, 1.75, 0, Math.PI * 2);
      ctx.fill();
    }
    // Crisp white promotional bars on left blue side
    fillPoly(
      [posterPt(0.08, 0.64), posterPt(0.42, 0.64), posterPt(0.42, 0.78), posterPt(0.08, 0.78)],
      '#ffffff'
    );
    fillPoly(
      [posterPt(0.08, 0.42), posterPt(0.36, 0.42), posterPt(0.36, 0.53), posterPt(0.08, 0.53)],
      '#bae6fd'
    );
  } else if (prop.variant === 2) {
    // Variant 2: Red-yellow Gas Station / Auto Service banner (fuel pump + wheel icon)
    fillPoly(posterQuad, '#dc2626', '#0f172a', 0.7 * invScale);
    // Bold energetic yellow diagonal stripe band
    fillPoly(
      [posterPt(0.38, 0), posterPt(1, 0), posterPt(1, 1), posterPt(0.52, 1)],
      '#facc15'
    );
    // Stylized fuel pump silhouette on left crimson side
    fillPoly(
      [posterPt(0.12, 0.16), posterPt(0.34, 0.16), posterPt(0.34, 0.80), posterPt(0.12, 0.80)],
      '#f8fafc',
      '#1e293b',
      0.65 * invScale
    );
    fillPoly(
      [posterPt(0.16, 0.54), posterPt(0.30, 0.54), posterPt(0.30, 0.72), posterPt(0.16, 0.72)],
      '#0ea5e9'
    );
    // Stylized auto tire/service wheel emblem on right yellow side
    const whC = posterPt(0.74, 0.5);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(whC.x, whC.y, 3.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(whC.x, whC.y, 1.45, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Variant 3: Warm cream-brown Cafe banner (illustrated coffee cup, saucer & steam curls)
    fillPoly(posterQuad, '#fef3c7', '#0f172a', 0.7 * invScale);
    // Rich espresso brown bottom band
    fillPoly(
      [posterPt(0, 0), posterPt(1, 0), posterPt(1, 0.24), posterPt(0, 0.24)],
      '#78350f'
    );
    // Warm coffee cup body
    fillPoly(
      [posterPt(0.32, 0.28), posterPt(0.66, 0.28), posterPt(0.70, 0.64), posterPt(0.28, 0.64)],
      '#92400e',
      '#1e293b',
      0.65 * invScale
    );
    // Cream latte rim
    fillPoly(
      [posterPt(0.30, 0.57), posterPt(0.68, 0.57), posterPt(0.68, 0.64), posterPt(0.30, 0.64)],
      '#fde68a'
    );
    // Saucer line & cup handle
    const hA = posterPt(0.69, 0.56);
    const hB = posterPt(0.78, 0.46);
    const hC = posterPt(0.67, 0.36);
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.2 * invScale;
    ctx.beginPath();
    ctx.moveTo(hA.x, hA.y);
    ctx.quadraticCurveTo(hB.x, hB.y, hC.x, hC.y);
    ctx.stroke();
    // Two gentle steam curls above cup
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 0.85 * invScale;
    for (const sx of [0.43, 0.56]) {
      const s0 = posterPt(sx, 0.68);
      const s1 = posterPt(sx + 0.04, 0.80);
      const s2 = posterPt(sx - 0.02, 0.90);
      ctx.beginPath();
      ctx.moveTo(s0.x, s0.y);
      ctx.quadraticCurveTo(s1.x, s1.y, s2.x, s2.y);
      ctx.stroke();
    }
  }

  // 6. Top protective overhang hood + 2 small gooseneck lighting fixtures
  const hoodFrontP = frontP + (frontP > 0 ? 1.5 : -1.5);
  const hBL = ptZ(-halfW - 0.3, backP, zBoardTop + 0.2);
  const hBR = ptZ(halfW + 0.3, backP, zBoardTop + 0.2);
  const hFR = ptZ(halfW + 0.3, hoodFrontP, zBoardTop - 0.2);
  const hFL = ptZ(-halfW - 0.3, hoodFrontP, zBoardTop - 0.2);
  fillPoly([hBL, hBR, hFR, hFL], '#334155', '#1e293b', 0.95 * invScale);

  const lampFrontP = frontP + (frontP > 0 ? 2.4 : -2.4);
  for (const lx of [-halfW * 0.48, halfW * 0.48]) {
    const lRoot = ptZ(lx, frontP, zBoardTop + 0.1);
    const lTip = ptZ(lx, lampFrontP, zBoardTop + 0.7);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.15 * invScale;
    ctx.beginPath();
    ctx.moveTo(lRoot.x, lRoot.y);
    ctx.lineTo(lTip.x, lTip.y);
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.7 * invScale;
    ctx.beginPath();
    ctx.arc(lTip.x, lTip.y + 0.4, 1.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Renders a sleek vertical urban neon totem / city entrance pylon (`propKind: 'cityNeonSign'`)
 * with twin steel columns, truss crossbars, charcoal housing, and glowing neon tube emblem
 * (turquoise `#38bdf8`, warm amber `#fbbf24`, or coral `#fb7185`).
 */
function drawCityNeonSign3D(
  ctx: CanvasRenderingContext2D,
  prop: Extract<UrbanProp3D, { propKind: 'cityNeonSign' }>,
  invScale: number
) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const tilt = 0.24;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  const alongDirU = prop.axis === 'u' ? -prop.sideSign * sinT : cosT;
  const alongDirV = prop.axis === 'u' ? cosT : -prop.sideSign * sinT;
  const perpDirU = prop.axis === 'u' ? -prop.sideSign * cosT : -sinT;
  const perpDirV = prop.axis === 'u' ? -sinT : -prop.sideSign * cosT;

  const ptZ = (along: number, perp: number, z: number): { x: number; y: number } => {
    const p = isoToCanvas(
      prop.u + alongDirU * along + perpDirU * perp,
      prop.v + alongDirV * along + perpDirV * perp
    );
    return { x: p.x, y: p.y - z };
  };

  const fillPoly = (
    pts: ReadonlyArray<{ x: number; y: number }>,
    fill: string,
    stroke?: string,
    lineWidth = 1.0 * invScale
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

  const neonHex = `#${prop.neonColorHex.toString(16).padStart(6, '0')}`;
  const neonCoreHex =
    prop.neonColorHex === 0x38bdf8
      ? '#e0f2fe'
      : prop.neonColorHex === 0xfbbf24
        ? '#fef9c3'
        : '#ffe4e6';

  const halfW = 7.8;
  const halfD = 1.65;
  const zSignBot = 10.5;
  const zSignTop = prop.height; // 36

  // 1. Ground shadow ellipse
  const baseC = ptZ(0, 0, 0);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.beginPath();
  ctx.ellipse(baseC.x + 2.6, baseC.y + 1.5, 10.4, 4.8, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Stepped concrete base plinth with crisp cartoon outline
  const bW = 6.2;
  const bD = 2.5;
  const bH = 3.2;
  fillPoly(
    [ptZ(-bW, bD, 0), ptZ(bW, bD, 0), ptZ(bW, bD, bH), ptZ(-bW, bD, bH)],
    '#94a3b8',
    '#1e293b',
    1.15 * invScale
  );
  fillPoly(
    [ptZ(bW, bD, 0), ptZ(bW, -bD, 0), ptZ(bW, -bD, bH), ptZ(bW, bD, bH)],
    '#64748b',
    '#1e293b',
    1.15 * invScale
  );
  fillPoly(
    [ptZ(-bW, bD, bH), ptZ(bW, bD, bH), ptZ(bW, -bD, bH), ptZ(-bW, -bD, bH)],
    '#cbd5e1',
    '#1e293b',
    1.05 * invScale
  );

  // 3. Twin heavy steel truss columns + horizontal & diagonal X-bracing beneath neon housing
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2.8 * invScale;
  for (const colA of [-halfW * 0.64, halfW * 0.64]) {
    const cBot = ptZ(colA, 0, bH - 0.2);
    const cTop = ptZ(colA, 0, zSignBot + 0.6);
    ctx.beginPath();
    ctx.moveTo(cBot.x, cBot.y);
    ctx.lineTo(cTop.x, cTop.y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.35 * invScale;
  for (const zBar of [bH + 2.2, bH + 5.2]) {
    const lPt = ptZ(-halfW * 0.64, 0, zBar);
    const rPt = ptZ(halfW * 0.64, 0, zBar);
    ctx.beginPath();
    ctx.moveTo(lPt.x, lPt.y);
    ctx.lineTo(rPt.x, rPt.y);
    ctx.stroke();
  }
  // Diagonal truss X-brace
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.05 * invScale;
  const xBL = ptZ(-halfW * 0.64, 0, bH + 0.8);
  const xBR = ptZ(halfW * 0.64, 0, bH + 0.8);
  const xTL = ptZ(-halfW * 0.64, 0, zSignBot - 0.6);
  const xTR = ptZ(halfW * 0.64, 0, zSignBot - 0.6);
  ctx.beginPath();
  ctx.moveTo(xBL.x, xBL.y);
  ctx.lineTo(xTR.x, xTR.y);
  ctx.moveTo(xBR.x, xBR.y);
  ctx.lineTo(xTL.x, xTL.y);
  ctx.stroke();

  // Pick camera-facing broad face for vivid neon tube presentation
  const posFaceC = ptZ(0, halfD, (zSignBot + zSignTop) * 0.5);
  const negFaceC = ptZ(0, -halfD, (zSignBot + zSignTop) * 0.5);
  const frontP = posFaceC.y >= negFaceC.y ? halfD : -halfD;
  const backP = -frontP;

  const bBL = ptZ(-halfW, backP, zSignBot);
  const bBR = ptZ(halfW, backP, zSignBot);
  const bTL = ptZ(-halfW, backP, zSignTop);
  const bTR = ptZ(halfW, backP, zSignTop);

  const fBL = ptZ(-halfW, frontP, zSignBot);
  const fBR = ptZ(halfW, frontP, zSignBot);
  const fTL = ptZ(-halfW, frontP, zSignTop);
  const fTR = ptZ(halfW, frontP, zSignTop);

  // 4. Bold charcoal 3D totem cabinet housing with crisp #1e293b comic outline
  fillPoly([bBL, bBR, bTR, bTL], '#1e293b', '#0f172a', 1.25 * invScale);
  const leftSideC = ptZ(-halfW, 0, (zSignBot + zSignTop) * 0.5);
  const rightSideC = ptZ(halfW, 0, (zSignBot + zSignTop) * 0.5);
  if (leftSideC.y >= rightSideC.y) {
    fillPoly([bBL, fBL, fTL, bTL], '#334155', '#1e293b', 1.25 * invScale);
  } else {
    fillPoly([bBR, fBR, fTR, bTR], '#334155', '#1e293b', 1.25 * invScale);
  }
  // Metallic top cap
  fillPoly([bTL, bTR, fTR, fTL], '#64748b', '#1e293b', 1.2 * invScale);
  // Front dark charcoal neon backdrop with thick #1e293b outer rim
  fillPoly([fBL, fBR, fTR, fTL], '#0f172a', '#1e293b', 1.6 * invScale);

  // Local UV mapper on the front neon panel (tx in [0..1], tz in [0..1])
  const inW = halfW - 0.9;
  const inBot = zSignBot + 1.0;
  const inTop = zSignTop - 1.0;
  const panelPt = (tx: number, tz: number) =>
    ptZ(-inW + tx * (inW * 2), frontP, inBot + tz * (inTop - inBot));

  // Helper to stroke crisp daytime-legible glowing neon glass tubes (soft outer bloom + vivid tube + luminous core)
  const strokeNeonPath = (
    pts: ReadonlyArray<{ x: number; y: number }>,
    closed = false,
    widthScale = 1.0
  ) => {
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      if (closed) ctx.closePath();
    };
    ctx.save();
    ctx.globalAlpha = 0.38;
    ctx.strokeStyle = neonHex;
    ctx.lineWidth = 4.2 * widthScale * invScale;
    trace();
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = neonHex;
    ctx.lineWidth = 2.65 * widthScale * invScale;
    trace();
    ctx.stroke();

    ctx.strokeStyle = neonCoreHex;
    ctx.lineWidth = 1.05 * widthScale * invScale;
    trace();
    ctx.stroke();
  };

  // 5. Outer neon perimeter border tube
  strokeNeonPath(
    [panelPt(0.05, 0.04), panelPt(0.95, 0.04), panelPt(0.95, 0.96), panelPt(0.05, 0.96)],
    true,
    0.9
  );

  // 6. Stylized neon emblem per variant (clean, unmistakable iconography)
  if (prop.neonVariant === 'welcome') {
    // Stylized neon skyline chevron + twin city towers
    strokeNeonPath(
      [panelPt(0.20, 0.24), panelPt(0.20, 0.62), panelPt(0.46, 0.62), panelPt(0.46, 0.24)],
      false,
      0.85
    );
    strokeNeonPath(
      [panelPt(0.46, 0.24), panelPt(0.46, 0.78), panelPt(0.78, 0.78), panelPt(0.78, 0.24)],
      false,
      0.85
    );
    // Glowing horizontal accent bars below skyline
    strokeNeonPath([panelPt(0.18, 0.14), panelPt(0.82, 0.14)], false, 0.8);
    // Top glowing star dot
    const starC = panelPt(0.32, 0.84);
    ctx.fillStyle = neonHex;
    ctx.beginPath();
    ctx.arc(starC.x, starC.y, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = neonCoreHex;
    ctx.beginPath();
    ctx.arc(starC.x, starC.y, 0.8, 0, Math.PI * 2);
    ctx.fill();
  } else if (prop.neonVariant === 'market') {
    // Glowing diamond emblem + twin horizontal marquee neon tubes
    strokeNeonPath(
      [panelPt(0.50, 0.88), panelPt(0.82, 0.60), panelPt(0.50, 0.34), panelPt(0.18, 0.60)],
      true,
      0.92
    );
    strokeNeonPath([panelPt(0.20, 0.20), panelPt(0.80, 0.20)], false, 0.85);
    strokeNeonPath([panelPt(0.28, 0.12), panelPt(0.72, 0.12)], false, 0.75);
  } else {
    // Bus Station totem: stylized rounded bus cab frame + glowing transit chevron arrow
    strokeNeonPath(
      [panelPt(0.22, 0.42), panelPt(0.78, 0.42), panelPt(0.78, 0.84), panelPt(0.22, 0.84)],
      true,
      0.88
    );
    // Windshield bar inside bus icon
    strokeNeonPath([panelPt(0.28, 0.64), panelPt(0.72, 0.64)], false, 0.75);
    // Transit directional chevron below
    strokeNeonPath(
      [panelPt(0.24, 0.26), panelPt(0.50, 0.14), panelPt(0.76, 0.26)],
      false,
      0.9
    );
  }

  // 7. Top metallic finial spire + glowing neon beacon tip
  const spireBot = ptZ(0, 0, zSignTop);
  const spireTop = ptZ(0, 0, zSignTop + 4.8);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2.0 * invScale;
  ctx.beginPath();
  ctx.moveTo(spireBot.x, spireBot.y);
  ctx.lineTo(spireTop.x, spireTop.y);
  ctx.stroke();

  ctx.fillStyle = neonHex;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.85 * invScale;
  ctx.beginPath();
  ctx.arc(spireTop.x, spireTop.y, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = neonCoreHex;
  ctx.beginPath();
  ctx.arc(spireTop.x, spireTop.y, 0.95, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Renders pre-sorted 3D urban props (park fountain, black wrought-iron park fence,
 * trees, benches, park gazebo, park lamps, roadside street lamps, bus stop shelters,
 * roadside billboards, and city neon signs) in exact isometric Painter's Algorithm order.
 */
function drawUrbanProp3D(
  ctx: CanvasRenderingContext2D,
  prop: UrbanProp3D,
  invScale: number
) {
  if (prop.propKind === 'roadsideBillboard') {
    drawRoadsideBillboard3D(ctx, prop, invScale);
    return;
  }

  if (prop.propKind === 'cityNeonSign') {
    drawCityNeonSign3D(ctx, prop, invScale);
    return;
  }

  if (prop.propKind === 'busStopShelter') {
    drawBusStopShelter3D(ctx, prop, invScale);
    return;
  }

  if (prop.propKind === 'streetLamp') {
    drawStreetLamp3D(ctx, prop, invScale);
    return;
  }

  if (prop.propKind === 'parkGazebo') {
    drawParkGazebo3D(ctx, prop, invScale);
    return;
  }

  if (prop.propKind === 'fountain') {
    const c = isoToCanvas(prop.u, prop.v);
    const rx = prop.radius * 1.42;
    const ry = prop.radius * 0.71;
    const rimH = 6.5;

    ctx.save();
    // Ground shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
    ctx.beginPath();
    ctx.ellipse(c.x + 3.5, c.y + 2.2, rx + 2, ry + 1.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Stone outer basin wall
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(c.x - rx, c.y - rimH);
    ctx.ellipse(c.x, c.y - rimH, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.2 * invScale;
    ctx.stroke();

    // Stone top rim
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - rimH, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.15 * invScale;
    ctx.stroke();

    // Turquoise-blue water surface
    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - rimH + 0.6, rx * 0.84, ry * 0.82, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle light water ripple ring
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.72)';
    ctx.lineWidth = 1.0 * invScale;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - rimH + 0.6, rx * 0.56, ry * 0.54, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Central stone pedestal & upper bowl
    const colH = 14;
    ctx.fillStyle = '#cbd5e1';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.0 * invScale;
    ctx.beginPath();
    ctx.roundRect(c.x - 3.6, c.y - rimH - colH, 7.2, colH + 1, 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - rimH - colH, rx * 0.34, ry * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - rimH - colH, rx * 0.25, ry * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();

    // Arcing water spray jets from central spire
    const spireTopY = c.y - rimH - colH - 7;
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.9)';
    ctx.lineWidth = 1.2 * invScale;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y - rimH - colH);
    ctx.lineTo(c.x, spireTopY);
    ctx.moveTo(c.x, spireTopY);
    ctx.quadraticCurveTo(c.x - 6, spireTopY - 4, c.x - 10, c.y - rimH + 0.5);
    ctx.moveTo(c.x, spireTopY);
    ctx.quadraticCurveTo(c.x + 6, spireTopY - 4, c.x + 10, c.y - rimH + 0.5);
    ctx.moveTo(c.x, spireTopY);
    ctx.quadraticCurveTo(c.x - 3, spireTopY - 3, c.x - 5.5, c.y - rimH + 2.5);
    ctx.moveTo(c.x, spireTopY);
    ctx.quadraticCurveTo(c.x + 3, spireTopY - 3, c.x + 5.5, c.y - rimH + 2.5);
    ctx.stroke();

    ctx.restore();
    return;
  }

  if (prop.propKind === 'parkFenceSegment') {
    const p1 = isoToCanvas(prop.u1, prop.v1);
    const p2 = isoToCanvas(prop.u2, prop.v2);
    const h = prop.height;

    ctx.save();
    // Low stone curb plinth
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    // Vertical black wrought-iron pickets
    const segPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const picketCount = Math.max(3, Math.round(segPx / 3.8));
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.05 * invScale;
    ctx.beginPath();
    for (let i = 1; i < picketCount; i++) {
      const t = i / picketCount;
      const x = p1.x + (p2.x - p1.x) * t;
      const y = p1.y + (p2.y - p1.y) * t;
      ctx.moveTo(x, y - 1);
      ctx.lineTo(x, y - h);
    }
    ctx.stroke();

    // Top and lower horizontal black iron rails
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.65 * invScale;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y - h + 1.5);
    ctx.lineTo(p2.x, p2.y - h + 1.5);
    ctx.moveTo(p1.x, p1.y - 3.0);
    ctx.lineTo(p2.x, p2.y - 3.0);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (prop.propKind === 'parkFencePost') {
    const c = isoToCanvas(prop.u, prop.v);
    const h = prop.height;
    const w = prop.isGatePost ? 4.2 : 2.6;

    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(c.x - w / 2, c.y - h, w, h + 1);
    ctx.fillStyle = '#334155';
    ctx.fillRect(c.x - w / 2, c.y - h, w * 0.45, h);
    if (prop.isGatePost) {
      // Ornamental black/slate pillar cap
      ctx.fillStyle = '#475569';
      ctx.fillRect(c.x - w * 0.72, c.y - h - 2.2, w * 1.44, 2.4);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 0.9 * invScale;
      ctx.strokeRect(c.x - w * 0.72, c.y - h - 2.2, w * 1.44, 2.4);
    }
    ctx.restore();
    return;
  }

  if (prop.propKind === 'tree') {
    const c = isoToCanvas(prop.u, prop.v);
    const r = prop.crownRadius;
    const h = prop.height;

    ctx.save();
    // Soft grounded tree shadow on grass scaled to taller silhouette & spreading crown
    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.beginPath();
    ctx.ellipse(
      c.x + r * 0.52 + h * 0.06,
      c.y + r * 0.16,
      r * 1.18,
      r * 0.56,
      0.08,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Natural tapered trunk with subtle root flare at the base
    const trunkH = prop.species === 'conifer' ? h * 0.28 : h * 0.46;
    const baseHalfW = Math.max(1.9, r * 0.23);
    const topHalfW = Math.max(1.05, r * 0.115);
    const rootFlare = baseHalfW * 1.32;

    // Shadowed right half + full trunk base
    ctx.fillStyle = '#4a3222';
    ctx.beginPath();
    ctx.moveTo(c.x - rootFlare, c.y + 1.2);
    ctx.quadraticCurveTo(c.x - baseHalfW * 0.85, c.y - trunkH * 0.24, c.x - topHalfW, c.y - trunkH);
    ctx.lineTo(c.x + topHalfW, c.y - trunkH);
    ctx.quadraticCurveTo(c.x + baseHalfW * 0.85, c.y - trunkH * 0.24, c.x + rootFlare, c.y + 1.2);
    ctx.closePath();
    ctx.fill();

    // Sunlit left side of the trunk
    ctx.fillStyle = '#6b4732';
    ctx.beginPath();
    ctx.moveTo(c.x - rootFlare, c.y + 1.2);
    ctx.quadraticCurveTo(c.x - baseHalfW * 0.85, c.y - trunkH * 0.24, c.x - topHalfW, c.y - trunkH);
    ctx.lineTo(c.x + topHalfW * 0.1, c.y - trunkH);
    ctx.lineTo(c.x - baseHalfW * 0.08, c.y + 1.2);
    ctx.closePath();
    ctx.fill();

    // Trunk ink outline
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.95 * invScale;
    ctx.beginPath();
    ctx.moveTo(c.x - rootFlare, c.y + 1.2);
    ctx.quadraticCurveTo(c.x - baseHalfW * 0.85, c.y - trunkH * 0.24, c.x - topHalfW, c.y - trunkH);
    ctx.lineTo(c.x + topHalfW, c.y - trunkH);
    ctx.quadraticCurveTo(c.x + baseHalfW * 0.85, c.y - trunkH * 0.24, c.x + rootFlare, c.y + 1.2);
    ctx.closePath();
    ctx.stroke();

    if (prop.species === 'conifer') {
      const pal = CONIFER_TREE_PALETTES[prop.variant % CONIFER_TREE_PALETTES.length];
      // 3 stacked evergreen conifer tiers
      const tiers = [
        { baseY: c.y - trunkH * 0.78, topY: c.y - h * 0.62, halfW: r * 1.05 },
        { baseY: c.y - h * 0.42, topY: c.y - h * 0.84, halfW: r * 0.82 },
        { baseY: c.y - h * 0.66, topY: c.y - h, halfW: r * 0.56 },
      ];
      for (const tier of tiers) {
        ctx.fillStyle = pal.mid;
        ctx.beginPath();
        ctx.moveTo(c.x, tier.topY);
        ctx.lineTo(c.x + tier.halfW, tier.baseY);
        ctx.lineTo(c.x, tier.baseY + tier.halfW * 0.28);
        ctx.lineTo(c.x - tier.halfW, tier.baseY);
        ctx.closePath();
        ctx.fill();

        // Sunlit left facet
        ctx.fillStyle = pal.light;
        ctx.beginPath();
        ctx.moveTo(c.x, tier.topY);
        ctx.lineTo(c.x, tier.baseY + tier.halfW * 0.28);
        ctx.lineTo(c.x - tier.halfW, tier.baseY);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.0 * invScale;
        ctx.beginPath();
        ctx.moveTo(c.x, tier.topY);
        ctx.lineTo(c.x + tier.halfW, tier.baseY);
        ctx.lineTo(c.x, tier.baseY + tier.halfW * 0.28);
        ctx.lineTo(c.x - tier.halfW, tier.baseY);
        ctx.closePath();
        ctx.stroke();
      }
    } else {
      const pal = DECIDUOUS_TREE_PALETTES[prop.variant % DECIDUOUS_TREE_PALETTES.length];
      const crownVariant = prop.variant % 4;
      const cy = c.y - h * 0.67;

      // Forked Y-shaped main branches emerging from upper trunk into lower canopy
      const forkY = c.y - trunkH * 0.84;
      const branchSpec: Array<{ tx: number; ty: number; w: number }> = [
        { tx: c.x - r * 0.46, ty: cy + r * 0.22, w: Math.max(1.3, topHalfW * 1.15) },
        { tx: c.x + r * 0.44, ty: cy + r * 0.26, w: Math.max(1.2, topHalfW * 1.05) },
      ];
      if (crownVariant === 1 || crownVariant === 3) {
        branchSpec.push({
          tx: c.x + (crownVariant === 1 ? -r * 0.08 : r * 0.12),
          ty: cy + r * 0.04,
          w: Math.max(1.1, topHalfW * 0.95),
        });
      }
      ctx.lineCap = 'round';
      for (const br of branchSpec) {
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = br.w + 1.4 * invScale;
        ctx.beginPath();
        ctx.moveTo(c.x, forkY);
        ctx.lineTo(br.tx, br.ty);
        ctx.stroke();

        ctx.strokeStyle = '#5a3c29';
        ctx.lineWidth = br.w;
        ctx.beginPath();
        ctx.moveTo(c.x, forkY);
        ctx.lineTo(br.tx, br.ty);
        ctx.stroke();
      }

      // 4 organic multi-lobe canopy archetypes (6-8 overlapping foliage puffs)
      const lobeSets: ReadonlyArray<ReadonlyArray<{ dx: number; dy: number; rx: number; ry: number }>> = [
        // 0: Broad oak / maple dome
        [
          { dx: -0.68, dy: 0.12, rx: 0.56, ry: 0.46 },
          { dx: 0.68, dy: 0.14, rx: 0.55, ry: 0.45 },
          { dx: -0.46, dy: -0.34, rx: 0.54, ry: 0.48 },
          { dx: 0.44, dy: -0.32, rx: 0.52, ry: 0.46 },
          { dx: 0.0, dy: -0.56, rx: 0.56, ry: 0.46 },
          { dx: -0.18, dy: 0.22, rx: 0.58, ry: 0.44 },
          { dx: 0.26, dy: 0.24, rx: 0.54, ry: 0.42 },
        ],
        // 1: Taller linden / park lime
        [
          { dx: -0.56, dy: 0.16, rx: 0.5, ry: 0.46 },
          { dx: 0.56, dy: 0.18, rx: 0.5, ry: 0.45 },
          { dx: -0.42, dy: -0.28, rx: 0.5, ry: 0.5 },
          { dx: 0.4, dy: -0.26, rx: 0.48, ry: 0.48 },
          { dx: -0.12, dy: -0.66, rx: 0.5, ry: 0.48 },
          { dx: 0.18, dy: -0.58, rx: 0.44, ry: 0.44 },
          { dx: 0.04, dy: 0.24, rx: 0.56, ry: 0.42 },
        ],
        // 2: Asymmetric natural park tree
        [
          { dx: -0.74, dy: 0.06, rx: 0.56, ry: 0.46 },
          { dx: 0.6, dy: 0.18, rx: 0.52, ry: 0.44 },
          { dx: -0.48, dy: -0.42, rx: 0.54, ry: 0.48 },
          { dx: 0.34, dy: -0.28, rx: 0.5, ry: 0.44 },
          { dx: -0.06, dy: -0.56, rx: 0.52, ry: 0.45 },
          { dx: -0.24, dy: 0.24, rx: 0.56, ry: 0.42 },
          { dx: 0.24, dy: 0.22, rx: 0.5, ry: 0.4 },
        ],
        // 3: Wide spreading canopy (8 lobes)
        [
          { dx: -0.78, dy: 0.14, rx: 0.54, ry: 0.42 },
          { dx: 0.78, dy: 0.16, rx: 0.54, ry: 0.42 },
          { dx: -0.5, dy: -0.26, rx: 0.52, ry: 0.46 },
          { dx: 0.52, dy: -0.24, rx: 0.5, ry: 0.45 },
          { dx: -0.14, dy: -0.52, rx: 0.52, ry: 0.44 },
          { dx: 0.22, dy: -0.46, rx: 0.48, ry: 0.42 },
          { dx: -0.26, dy: 0.24, rx: 0.56, ry: 0.42 },
          { dx: 0.28, dy: 0.26, rx: 0.54, ry: 0.4 },
        ],
      ];
      const lobes = lobeSets[crownVariant];

      // 1. Continuous outer ink contour around the entire scalloped foliage cloud
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.1 * invScale;
      for (const l of lobes) {
        ctx.beginPath();
        ctx.ellipse(c.x + l.dx * r, cy + l.dy * r, l.rx * r, l.ry * r, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 2. Deep lower & right-side canopy shadow mass
      ctx.fillStyle = pal.dark;
      for (const l of lobes) {
        ctx.beginPath();
        ctx.ellipse(c.x + l.dx * r, cy + l.dy * r, l.rx * r, l.ry * r, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Main mid-tone foliage volume (slightly shifted up-left to reveal dark underside)
      ctx.fillStyle = pal.mid;
      for (const l of lobes) {
        ctx.beginPath();
        ctx.ellipse(
          c.x + (l.dx - 0.06) * r,
          cy + (l.dy - 0.09) * r,
          l.rx * r * 0.92,
          l.ry * r * 0.88,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      // 4. Sunlit upper-left foliage puffs + crisp top light flecks
      ctx.fillStyle = pal.light;
      for (const l of lobes) {
        if (l.dy <= -0.15 || l.dx <= -0.35) {
          ctx.beginPath();
          ctx.ellipse(
            c.x + (l.dx - 0.1) * r,
            cy + (l.dy - 0.14) * r,
            l.rx * r * 0.66,
            l.ry * r * 0.6,
            -0.2,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      for (const l of lobes) {
        if (l.dy <= -0.28 && l.dx <= 0.2) {
          ctx.beginPath();
          ctx.ellipse(
            c.x + (l.dx - 0.12) * r,
            cy + (l.dy - 0.18) * r,
            l.rx * r * 0.34,
            l.ry * r * 0.28,
            -0.25,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }

      // 5. Subtle internal foliage crease arcs separating main crown puffs
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.arc(c.x - r * 0.22, cy - r * 0.14, r * 0.42, 0.25, 1.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c.x + r * 0.24, cy - r * 0.06, r * 0.36, 0.4, 1.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c.x - r * 0.02, cy - r * 0.4, r * 0.34, 0.55, 1.75);
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  if (prop.propKind === 'bench') {
    const halfLen = 3.6;
    const u1 = prop.axis === 'u' ? prop.u - halfLen : prop.u;
    const v1 = prop.axis === 'u' ? prop.v : prop.v - halfLen;
    const u2 = prop.axis === 'u' ? prop.u + halfLen : prop.u;
    const v2 = prop.axis === 'u' ? prop.v : prop.v + halfLen;
    const p1 = isoToCanvas(u1, v1);
    const p2 = isoToCanvas(u2, v2);
    const backShiftU = prop.axis === 'u' ? 0 : -prop.facingSign * 1.3;
    const backShiftV = prop.axis === 'u' ? -prop.facingSign * 1.3 : 0;
    const b1 = isoToCanvas(u1 + backShiftU, v1 + backShiftV);
    const b2 = isoToCanvas(u2 + backShiftU, v2 + backShiftV);

    ctx.save();
    // Ground shadow
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.lineWidth = 4.2 * invScale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p1.x + 1.2, p1.y + 1.0);
    ctx.lineTo(p2.x + 1.2, p2.y + 1.0);
    ctx.stroke();

    // Cast-iron legs
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y + 0.5);
    ctx.lineTo(p1.x, p1.y - 3.2);
    ctx.moveTo(p2.x, p2.y + 0.5);
    ctx.lineTo(p2.x, p2.y - 3.2);
    ctx.stroke();

    // Wooden seat slat
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y - 2.6);
    ctx.lineTo(p2.x, p2.y - 2.6);
    ctx.stroke();

    // Wooden backrest slat
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.1 * invScale;
    ctx.beginPath();
    ctx.moveTo(b1.x, b1.y - 5.2);
    ctx.lineTo(b2.x, b2.y - 5.2);
    ctx.stroke();

    // Dark ink highlight line
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.75 * invScale;
    ctx.beginPath();
    ctx.moveTo(b1.x, b1.y - 6.2);
    ctx.lineTo(b2.x, b2.y - 6.2);
    ctx.stroke();

    ctx.restore();
    return;
  }

  if (prop.propKind === 'marketStall') {
    const awningPalettes: ReadonlyArray<{
      main: string;
      stripe: string;
      goods: readonly [string, string, string];
    }> = [
      { main: '#dc2626', stripe: '#f8fafc', goods: ['#ef4444', '#22c55e', '#facc15'] },
      { main: '#ea580c', stripe: '#fef3c7', goods: ['#f97316', '#eab308', '#4ade80'] },
      { main: '#16a34a', stripe: '#f8fafc', goods: ['#4ade80', '#facc15', '#fb7185'] },
      { main: '#2563eb', stripe: '#f8fafc', goods: ['#ec4899', '#a855f7', '#fef08a'] },
    ];
    const pal = awningPalettes[prop.variant % awningPalettes.length];
    const u0 = prop.uMin;
    const u1 = prop.uMax;
    const v0 = prop.vMin;
    const v1 = prop.vMax;
    const counterH = 5.6;
    const roofH = prop.height;
    const lerp2 = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });

    // Isometric corners matching getBuildingPrismPoints:
    // Back (top)=(u0,v1), Left=(u0,v0), Right=(u1,v1), Front (bottom)=(u1,v0)
    ctx.save();
    // 1. Soft grounded cast shadow
    const sBack = isoToCanvas(u0, v1);
    const sRight = isoToCanvas(u1, v1);
    const sFront = isoToCanvas(u1, v0);
    const sLeft = isoToCanvas(u0, v0);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.beginPath();
    ctx.moveTo(sBack.x + 3.0, sBack.y - 1.2);
    ctx.lineTo(sRight.x + 3.0, sRight.y - 1.2);
    ctx.lineTo(sFront.x + 3.0, sFront.y - 1.2);
    ctx.lineTo(sLeft.x + 3.0, sLeft.y - 1.2);
    ctx.closePath();
    ctx.fill();

    // 2. Solid wooden counter prism (Left->Front along v0, Front->Right along u1, light wood top)
    const cL0 = isoPtZ(u0, v0, 0);
    const cF0 = isoPtZ(u1, v0, 0);
    const cR0 = isoPtZ(u1, v1, 0);
    const cB1 = isoPtZ(u0, v1, counterH);
    const cL1 = isoPtZ(u0, v0, counterH);
    const cF1 = isoPtZ(u1, v0, counterH);
    const cR1 = isoPtZ(u1, v1, counterH);

    drawIsoQuad(ctx, [cL0, cF0, cF1, cL1], '#a67247', '#1e293b', 0.9 * invScale);
    drawIsoQuad(ctx, [cF0, cR0, cR1, cF1], '#7d5231', '#1e293b', 0.9 * invScale);

    // Subtle vertical wood plank seams on both visible counter walls
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 0.65 * invScale;
    ctx.beginPath();
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      const lb = lerp2(cL0, cF0, f);
      const lt = lerp2(cL1, cF1, f);
      ctx.moveTo(lb.x, lb.y);
      ctx.lineTo(lt.x, lt.y);
    }
    for (let k = 1; k <= 2; k++) {
      const f = k / 3;
      const rb = lerp2(cF0, cR0, f);
      const rt = lerp2(cF1, cR1, f);
      ctx.moveTo(rb.x, rb.y);
      ctx.lineTo(rt.x, rt.y);
    }
    ctx.stroke();

    // Light wooden tabletop
    drawIsoQuad(ctx, [cB1, cR1, cF1, cL1], '#d4a373', '#1e293b', 0.85 * invScale);

    // 3. 3 rectangular isometric produce/flower crates resting neatly on the tabletop
    const crateCount = 3;
    const crateH = 1.9;
    const alongU = prop.axis === 'u';
    for (let ci = 0; ci < crateCount; ci++) {
      const f0 = 0.08 + (ci / crateCount) * 0.84;
      const f1 = f0 + 0.24;
      const cu0 = alongU ? u0 + (u1 - u0) * f0 : u0 + (u1 - u0) * 0.16;
      const cu1 = alongU ? u0 + (u1 - u0) * f1 : u0 + (u1 - u0) * 0.84;
      const cv0 = alongU ? v0 + (v1 - v0) * 0.16 : v0 + (v1 - v0) * f0;
      const cv1 = alongU ? v0 + (v1 - v0) * 0.84 : v0 + (v1 - v0) * f1;

      const kL0 = isoPtZ(cu0, cv0, counterH);
      const kF0 = isoPtZ(cu1, cv0, counterH);
      const kR0 = isoPtZ(cu1, cv1, counterH);
      const kB1 = isoPtZ(cu0, cv1, counterH + crateH);
      const kL1 = isoPtZ(cu0, cv0, counterH + crateH);
      const kF1 = isoPtZ(cu1, cv0, counterH + crateH);
      const kR1 = isoPtZ(cu1, cv1, counterH + crateH);

      drawIsoQuad(ctx, [kL0, kF0, kF1, kL1], '#8b5a2b', '#1e293b', 0.65 * invScale);
      drawIsoQuad(ctx, [kF0, kR0, kR1, kF1], '#6f4518', '#1e293b', 0.65 * invScale);
      drawIsoQuad(ctx, [kB1, kR1, kF1, kL1], pal.goods[ci % pal.goods.length], '#1e293b', 0.65 * invScale);

      // Tiny highlight cluster on top of goods
      const gMid = isoPtZ((cu0 + cu1) * 0.5, (cv0 + cv1) * 0.5, counterH + crateH + 0.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.arc(gMid.x - 0.6, gMid.y - 0.3, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. 4 vertical wooden support posts rising from counter corners to pitched awning
    const roofHigh = roofH + 1.8;
    const roofLow = roofH - 1.2;
    const postSpecs: Array<{ u: number; v: number; zTop: number }> = [
      { u: u0 + 0.6, v: v1 - 0.6, zTop: roofHigh }, // Back
      { u: u1 - 0.6, v: v1 - 0.6, zTop: alongU ? roofHigh : roofLow }, // Right
      { u: u0 + 0.6, v: v0 + 0.6, zTop: alongU ? roofLow : roofHigh }, // Left
      { u: u1 - 0.6, v: v0 + 0.6, zTop: roofLow }, // Front
    ];
    ctx.strokeStyle = '#3f2a1d';
    ctx.lineWidth = 1.25 * invScale;
    for (const ps of postSpecs) {
      const bot = isoPtZ(ps.u, ps.v, counterH);
      const top = isoPtZ(ps.u, ps.v, ps.zTop - 0.6);
      ctx.beginPath();
      ctx.moveTo(bot.x, bot.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
    }

    // 5. Pitched striped awning canopy with hanging front valance (2.2 px drop)
    const ov = 0.95;
    const aBack = isoPtZ(u0 - ov, v1 + ov, roofHigh);
    const aRight = isoPtZ(u1 + ov, v1 + ov, alongU ? roofHigh : roofLow);
    const aLeft = isoPtZ(u0 - ov, v0 - ov, alongU ? roofLow : roofHigh);
    const aFront = isoPtZ(u1 + ov, v0 - ov, roofLow);

    drawIsoQuad(ctx, [aBack, aRight, aFront, aLeft], pal.main);

    const stripes = 6;
    const valanceDrop = 2.2;
    if (alongU) {
      // Slope runs from Back->Right down to Left->Front
      for (let s = 0; s < stripes; s++) {
        const f0 = s / stripes;
        const f1 = (s + 1) / stripes;
        const col = s % 2 === 0 ? pal.main : pal.stripe;
        const t0 = lerp2(aBack, aRight, f0);
        const t1 = lerp2(aBack, aRight, f1);
        const b0 = lerp2(aLeft, aFront, f0);
        const b1 = lerp2(aLeft, aFront, f1);
        if (s % 2 === 1) {
          drawIsoQuad(ctx, [t0, t1, b1, b0], col);
        }
        // Hanging front valance flap along Left->Front
        drawIsoQuad(
          ctx,
          [b0, b1, { x: b1.x, y: b1.y + valanceDrop }, { x: b0.x, y: b0.y + valanceDrop }],
          col
        );
      }
      // Subtle side trim along Front->Right
      drawIsoQuad(
        ctx,
        [aFront, aRight, { x: aRight.x, y: aRight.y + 1.4 }, { x: aFront.x, y: aFront.y + valanceDrop }],
        pal.main,
        '#1e293b',
        0.75 * invScale
      );
      // Crisp valance bottom edge outline
      drawIsoQuad(
        ctx,
        [aLeft, aFront, { x: aFront.x, y: aFront.y + valanceDrop }, { x: aLeft.x, y: aLeft.y + valanceDrop }],
        undefined,
        '#1e293b',
        0.85 * invScale
      );
    } else {
      // Slope runs from Back->Left down to Right->Front
      for (let s = 0; s < stripes; s++) {
        const f0 = s / stripes;
        const f1 = (s + 1) / stripes;
        const col = s % 2 === 0 ? pal.main : pal.stripe;
        const t0 = lerp2(aBack, aLeft, f0);
        const t1 = lerp2(aBack, aLeft, f1);
        const b0 = lerp2(aRight, aFront, f0);
        const b1 = lerp2(aRight, aFront, f1);
        if (s % 2 === 1) {
          drawIsoQuad(ctx, [t0, t1, b1, b0], col);
        }
        // Hanging front valance flap along Right->Front
        drawIsoQuad(
          ctx,
          [b0, b1, { x: b1.x, y: b1.y + valanceDrop }, { x: b0.x, y: b0.y + valanceDrop }],
          col
        );
      }
      // Subtle side trim along Left->Front
      drawIsoQuad(
        ctx,
        [aLeft, aFront, { x: aFront.x, y: aFront.y + valanceDrop }, { x: aLeft.x, y: aLeft.y + 1.4 }],
        pal.main,
        '#1e293b',
        0.75 * invScale
      );
      drawIsoQuad(
        ctx,
        [aFront, aRight, { x: aRight.x, y: aRight.y + valanceDrop }, { x: aFront.x, y: aFront.y + valanceDrop }],
        undefined,
        '#1e293b',
        0.85 * invScale
      );
    }

    // Final crisp dark awning outline
    drawIsoQuad(ctx, [aBack, aRight, aFront, aLeft], undefined, '#1e293b', 1.0 * invScale);
    ctx.restore();
    return;
  }

  if (prop.propKind === 'foodBooth') {
    const isIceCream = prop.boothType === 'ice_cream';
    const u0 = prop.uMin;
    const u1 = prop.uMax;
    const v0 = prop.vMin;
    const v1 = prop.vMax;
    const h = prop.height;
    const lerp2 = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });

    const wallLeft = isIceCream ? '#fce7f3' : '#fef08a';
    const wallRight = isIceCream ? '#f9a8d4' : '#facc15';
    const wainscotLeft = isIceCream ? '#f472b6' : '#ef4444';
    const wainscotRight = isIceCream ? '#db2777' : '#dc2626';
    const roofCol = isIceCream ? '#ec4899' : '#dc2626';
    const corniceCol = isIceCream ? '#be185d' : '#991b1b';

    // Exact isometric corners: Back=(u0,v1), Left=(u0,v0), Right=(u1,v1), Front=(u1,v0)
    ctx.save();
    // 1. Ground shadow
    const sBack = isoToCanvas(u0, v1);
    const sRight = isoToCanvas(u1, v1);
    const sFront = isoToCanvas(u1, v0);
    const sLeft = isoToCanvas(u0, v0);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.beginPath();
    ctx.moveTo(sBack.x + 3.5, sBack.y - 1.5);
    ctx.lineTo(sRight.x + 3.5, sRight.y - 1.5);
    ctx.lineTo(sFront.x + 3.5, sFront.y - 1.5);
    ctx.lineTo(sLeft.x + 3.5, sLeft.y - 1.5);
    ctx.closePath();
    ctx.fill();

    // 2. Kiosk body prism (Left->Front along v0, Front->Right along u1)
    const bL = isoPtZ(u0, v0, 0);
    const bF = isoPtZ(u1, v0, 0);
    const bR = isoPtZ(u1, v1, 0);
    const tL = isoPtZ(u0, v0, h);
    const tF = isoPtZ(u1, v0, h);
    const tR = isoPtZ(u1, v1, h);

    drawIsoQuad(ctx, [bL, bF, tF, tL], wallLeft, '#1e293b', 1.0 * invScale);
    drawIsoQuad(ctx, [bF, bR, tR, tF], wallRight, '#1e293b', 1.0 * invScale);

    // Lower painted wainscot band for crisp kiosk character
    const wH = h * 0.34;
    const wlL = isoPtZ(u0, v0, wH);
    const wlF = isoPtZ(u1, v0, wH);
    const wlR = isoPtZ(u1, v1, wH);
    drawIsoQuad(ctx, [bL, bF, wlF, wlL], wainscotLeft, '#1e293b', 0.8 * invScale);
    drawIsoQuad(ctx, [bF, bR, wlR, wlF], wainscotRight, '#1e293b', 0.8 * invScale);

    // 3. Dark serving window + protruding counter ledge + mini striped awning on front wall (v = v0)
    const winU0 = u0 + 2.0;
    const winU1 = u1 - 2.0;
    const winZ0 = wH + 0.5;
    const winZ1 = h - 4.4;
    const w0 = isoPtZ(winU0, v0, winZ0);
    const w1 = isoPtZ(winU1, v0, winZ0);
    const w2 = isoPtZ(winU1, v0, winZ1);
    const w3 = isoPtZ(winU0, v0, winZ1);
    drawIsoQuad(ctx, [w0, w1, w2, w3], '#0f172a', '#1e293b', 0.9 * invScale);

    // Protruding serving counter ledge jutting forward toward v0 - 1.5
    const sh0 = isoPtZ(winU0 - 0.5, v0, winZ0);
    const sh1 = isoPtZ(winU1 + 0.5, v0, winZ0);
    const sh2 = isoPtZ(winU1 + 0.5, v0 - 1.6, winZ0);
    const sh3 = isoPtZ(winU0 - 0.5, v0 - 1.6, winZ0);
    drawIsoQuad(ctx, [sh0, sh1, sh2, sh3], '#f8fafc', '#1e293b', 0.8 * invScale);
    drawIsoQuad(
      ctx,
      [sh3, sh2, { x: sh2.x, y: sh2.y + 1.4 }, { x: sh3.x, y: sh3.y + 1.4 }],
      '#cbd5e1',
      '#1e293b',
      0.75 * invScale
    );

    // Mini striped window awning above the serving counter
    const awT0 = isoPtZ(winU0 - 0.6, v0, winZ1 + 0.6);
    const awT1 = isoPtZ(winU1 + 0.6, v0, winZ1 + 0.6);
    const awB0 = isoPtZ(winU0 - 0.6, v0 - 2.0, winZ1 - 1.4);
    const awB1 = isoPtZ(winU1 + 0.6, v0 - 2.0, winZ1 - 1.4);
    drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], roofCol);
    for (let s = 1; s < 5; s += 2) {
      const f0 = s / 5;
      const f1 = (s + 1) / 5;
      drawIsoQuad(
        ctx,
        [lerp2(awT0, awT1, f0), lerp2(awT0, awT1, f1), lerp2(awB0, awB1, f1), lerp2(awB0, awB1, f0)],
        '#ffffff'
      );
    }
    drawIsoQuad(ctx, [awT0, awT1, awB1, awB0], undefined, '#1e293b', 0.8 * invScale);

    // 4. Overhanging roof with cornice trim
    const ov = 0.85;
    const cornH = 2.0;
    const rB = isoPtZ(u0 - ov, v1 + ov, h + cornH);
    const rR = isoPtZ(u1 + ov, v1 + ov, h + cornH);
    const rF = isoPtZ(u1 + ov, v0 - ov, h + cornH);
    const rL = isoPtZ(u0 - ov, v0 - ov, h + cornH);
    const rcL = isoPtZ(u0 - ov, v0 - ov, h);
    const rcF = isoPtZ(u1 + ov, v0 - ov, h);
    const rcR = isoPtZ(u1 + ov, v1 + ov, h);

    drawIsoQuad(ctx, [rcL, rcF, rF, rL], corniceCol, '#1e293b', 0.85 * invScale);
    drawIsoQuad(ctx, [rcF, rcR, rR, rF], corniceCol, '#1e293b', 0.85 * invScale);
    drawIsoQuad(ctx, [rB, rR, rF, rL], roofCol, '#1e293b', 1.05 * invScale);

    // 5. Roof sign mounted firmly on a small dark plinth
    const signCenter = isoPtZ((u0 + u1) * 0.5, (v0 + v1) * 0.5, h + cornH + 0.8);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(signCenter.x - 3.2, signCenter.y - 1.2, 6.4, 2.0);

    if (isIceCream) {
      // Waffle cone + double pastel scoop
      ctx.fillStyle = '#d97706';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.moveTo(signCenter.x - 2.8, signCenter.y - 5.2);
      ctx.lineTo(signCenter.x + 2.8, signCenter.y - 5.2);
      ctx.lineTo(signCenter.x, signCenter.y - 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.arc(signCenter.x - 1.1, signCenter.y - 6.6, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(signCenter.x + 1.1, signCenter.y - 7.4, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // Hot-dog bun + sausage + yellow mustard stripe
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.ellipse(signCenter.x, signCenter.y - 3.8, 5.6, 2.6, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#b91c1c';
      ctx.beginPath();
      ctx.ellipse(signCenter.x, signCenter.y - 4.3, 4.7, 1.4, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(signCenter.x - 3.2, signCenter.y - 3.8);
      ctx.quadraticCurveTo(signCenter.x - 1.0, signCenter.y - 5.2, signCenter.x + 0.5, signCenter.y - 4.2);
      ctx.quadraticCurveTo(signCenter.x + 2.0, signCenter.y - 3.4, signCenter.x + 3.4, signCenter.y - 4.8);
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  if (prop.propKind === 'footballGoal') {
    const u0 = prop.uMin;
    const u1 = prop.uMax;
    const v0 = prop.vMin;
    const v1 = prop.vMax;
    const h = prop.height;

    ctx.save();
    // 4 base corners + 4 top corners (slightly sloped back net depth)
    const pBack0 = isoPtZ(u0, v1, 0);
    const pRight0 = isoPtZ(u1, v1, 0);
    const pFront0 = isoPtZ(u1, v0, 0);
    const pLeft0 = isoPtZ(u0, v0, 0);
    const pBackT = isoPtZ(u0, v1, h);
    const pRightT = isoPtZ(u1, v1, h);
    const pFrontT = isoPtZ(u1, v0, h);
    const pLeftT = isoPtZ(u0, v0, h);

    // Translucent white goal net back & side panels
    const netFill = 'rgba(248, 250, 252, 0.45)';
    const netStroke = 'rgba(226, 232, 240, 0.72)';
    if (prop.axis === 'u') {
      // Goal mouth faces +u (facingSign=1 -> u1 is front mouth) or -u (facingSign=-1 -> u0 is front mouth)
      const backA0 = prop.facingSign === 1 ? pLeft0 : pFront0;
      const backB0 = prop.facingSign === 1 ? pBack0 : pRight0;
      const backAT = prop.facingSign === 1 ? pLeftT : pFrontT;
      const backBT = prop.facingSign === 1 ? pBackT : pRightT;
      const mouthA0 = prop.facingSign === 1 ? pFront0 : pLeft0;
      const mouthB0 = prop.facingSign === 1 ? pRight0 : pBack0;
      const mouthAT = prop.facingSign === 1 ? pFrontT : pLeftT;
      const mouthBT = prop.facingSign === 1 ? pRightT : pBackT;

      drawIsoQuad(ctx, [backA0, backB0, backBT, backAT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backA0, mouthA0, mouthAT, backAT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backB0, mouthB0, mouthBT, backBT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backAT, backBT, mouthBT, mouthAT], 'rgba(248, 250, 252, 0.35)', netStroke, 0.7 * invScale);

      // Crisp white steel goalposts + crossbar with dark outline
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(mouthA0.x, mouthA0.y);
      ctx.lineTo(mouthAT.x, mouthAT.y);
      ctx.lineTo(mouthBT.x, mouthBT.y);
      ctx.lineTo(mouthB0.x, mouthB0.y);
      ctx.stroke();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5 * invScale;
      ctx.stroke();
    } else {
      // Goal mouth faces +v (facingSign=1 -> v1 is front mouth) or -v (facingSign=-1 -> v0 is front mouth)
      const backA0 = prop.facingSign === 1 ? pLeft0 : pBack0;
      const backB0 = prop.facingSign === 1 ? pFront0 : pRight0;
      const backAT = prop.facingSign === 1 ? pLeftT : pBackT;
      const backBT = prop.facingSign === 1 ? pFrontT : pRightT;
      const mouthA0 = prop.facingSign === 1 ? pBack0 : pLeft0;
      const mouthB0 = prop.facingSign === 1 ? pRight0 : pFront0;
      const mouthAT = prop.facingSign === 1 ? pBackT : pLeftT;
      const mouthBT = prop.facingSign === 1 ? pRightT : pFrontT;

      drawIsoQuad(ctx, [backA0, backB0, backBT, backAT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backA0, mouthA0, mouthAT, backAT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backB0, mouthB0, mouthBT, backBT], netFill, netStroke, 0.7 * invScale);
      drawIsoQuad(ctx, [backAT, backBT, mouthBT, mouthAT], 'rgba(248, 250, 252, 0.35)', netStroke, 0.7 * invScale);

      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(mouthA0.x, mouthA0.y);
      ctx.lineTo(mouthAT.x, mouthAT.y);
      ctx.lineTo(mouthBT.x, mouthBT.y);
      ctx.lineTo(mouthB0.x, mouthB0.y);
      ctx.stroke();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5 * invScale;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (prop.propKind === 'basketballHoop') {
    const h = prop.height;
    const base = isoToCanvas(prop.u, prop.v);
    const armLen = 3.2;
    const armU = prop.axis === 'u' ? prop.u + prop.facingSign * armLen : prop.u;
    const armV = prop.axis === 'v' ? prop.v + prop.facingSign * armLen : prop.v;
    const poleTop = isoPtZ(prop.u, prop.v, h);
    const armEnd = isoPtZ(armU, armV, h - 0.5);

    ctx.save();
    // Ground shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.beginPath();
    ctx.ellipse(base.x + 4, base.y - 1, 5.5, 2.2, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Dark steel stanchion pole & angled support arm
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.4 * invScale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(poleTop.x, poleTop.y);
    ctx.lineTo(armEnd.x, armEnd.y);
    ctx.stroke();

    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.2 * invScale;
    ctx.stroke();

    // White backboard with red shooter's square
    const boardHalfW = 3.8;
    const bU0 = prop.axis === 'u' ? armU : armU - boardHalfW;
    const bU1 = prop.axis === 'u' ? armU : armU + boardHalfW;
    const bV0 = prop.axis === 'v' ? armV : armV - boardHalfW;
    const bV1 = prop.axis === 'v' ? armV : armV + boardHalfW;
    const bb0 = isoPtZ(bU0, bV0, h - 3.0);
    const bb1 = isoPtZ(bU1, bV1, h - 3.0);
    const bb2 = isoPtZ(bU1, bV1, h + 2.8);
    const bb3 = isoPtZ(bU0, bV0, h + 2.8);
    drawIsoQuad(ctx, [bb0, bb1, bb2, bb3], '#f8fafc', '#1e293b', 0.9 * invScale);

    // Red inner rectangle on backboard
    const lerp2 = (a: { x: number; y: number }, c: { x: number; y: number }, t: number) => ({
      x: a.x + (c.x - a.x) * t,
      y: a.y + (c.y - a.y) * t,
    });
    const r0 = lerp2(lerp2(bb0, bb1, 0.28), lerp2(bb3, bb2, 0.28), 0.16);
    const r1 = lerp2(lerp2(bb0, bb1, 0.72), lerp2(bb3, bb2, 0.72), 0.16);
    const r2 = lerp2(lerp2(bb0, bb1, 0.72), lerp2(bb3, bb2, 0.72), 0.62);
    const r3 = lerp2(lerp2(bb0, bb1, 0.28), lerp2(bb3, bb2, 0.28), 0.62);
    drawIsoQuad(ctx, [r0, r1, r2, r3], undefined, '#ef4444', 0.85 * invScale);

    // Orange hoop rim + hanging white net
    const rimU = prop.axis === 'u' ? armU + prop.facingSign * 1.4 : armU;
    const rimV = prop.axis === 'v' ? armV + prop.facingSign * 1.4 : armV;
    const rimPt = isoPtZ(rimU, rimV, h - 2.1);

    ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.lineWidth = 0.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(rimPt.x - 1.9, rimPt.y);
    ctx.lineTo(rimPt.x + 1.9, rimPt.y);
    ctx.lineTo(rimPt.x + 1.1, rimPt.y + 3.2);
    ctx.lineTo(rimPt.x - 1.1, rimPt.y + 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 1.4 * invScale;
    ctx.beginPath();
    ctx.ellipse(rimPt.x, rimPt.y, 2.2, 1.0, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (prop.propKind === 'sportsMeshFenceSegment') {
    const p1 = isoToCanvas(prop.u1, prop.v1);
    const p2 = isoToCanvas(prop.u2, prop.v2);
    const h = prop.height;

    ctx.save();
    // Subtle translucent chain-link / ball-stop mesh fill
    ctx.fillStyle = 'rgba(203, 213, 225, 0.22)';
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p2.x, p2.y - h);
    ctx.lineTo(p1.x, p1.y - h);
    ctx.closePath();
    ctx.fill();

    // Fine diagonal wire mesh lines
    const len = Math.hypot(prop.u2 - prop.u1, prop.v2 - prop.v1);
    const meshCols = Math.max(3, Math.round(len / 3.5));
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.62)';
    ctx.lineWidth = 0.55 * invScale;
    ctx.beginPath();
    for (let i = 1; i < meshCols; i++) {
      const f = i / meshCols;
      const mx = p1.x + (p2.x - p1.x) * f;
      const my = p1.y + (p2.y - p1.y) * f;
      ctx.moveTo(mx, my);
      ctx.lineTo(mx, my - h);
    }
    for (let r = 1; r <= 3; r++) {
      const zh = (h * r) / 4;
      ctx.moveTo(p1.x, p1.y - zh);
      ctx.lineTo(p2.x, p2.y - zh);
    }
    ctx.stroke();

    // Dark steel top crossbar, bottom curb rail & upright end posts
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.45 * invScale;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y - h);
    ctx.lineTo(p2.x, p2.y - h);
    ctx.moveTo(p1.x, p1.y - 1.0);
    ctx.lineTo(p2.x, p2.y - 1.0);
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p1.x, p1.y - h - 1.0);
    ctx.moveTo(p2.x, p2.y);
    ctx.lineTo(p2.x, p2.y - h - 1.0);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (prop.propKind === 'playgroundEquipment') {
    const c = isoToCanvas(prop.u, prop.v);
    ctx.save();

    if (prop.equipmentType === 'sandbox') {
      // Wooden sandbox frame with bright golden sand & colorful toy bucket
      const u0 = prop.uMin;
      const u1 = prop.uMax;
      const v0 = prop.vMin;
      const v1 = prop.vMax;
      const wallH = 2.6;
      const bL = isoPtZ(u0, v0, 0);
      const bF = isoPtZ(u1, v0, 0);
      const bR = isoPtZ(u1, v1, 0);
      const tB = isoPtZ(u0, v1, wallH);
      const tL = isoPtZ(u0, v0, wallH);
      const tF = isoPtZ(u1, v0, wallH);
      const tR = isoPtZ(u1, v1, wallH);

      drawIsoQuad(ctx, [bL, bF, tF, tL], '#b47b47', '#1e293b', 0.85 * invScale);
      drawIsoQuad(ctx, [bF, bR, tR, tF], '#8c5a30', '#1e293b', 0.85 * invScale);
      drawIsoQuad(ctx, [tB, tR, tF, tL], '#d6a46c', '#1e293b', 0.85 * invScale);

      // Golden sand pit interior
      const pad = 1.2;
      const sB = isoPtZ(u0 + pad, v1 - pad, wallH - 0.2);
      const sR = isoPtZ(u1 - pad, v1 - pad, wallH - 0.2);
      const sF = isoPtZ(u1 - pad, v0 + pad, wallH - 0.2);
      const sL = isoPtZ(u0 + pad, v0 + pad, wallH - 0.2);
      drawIsoQuad(ctx, [sB, sR, sF, sL], '#fde08d', '#92400e', 0.7 * invScale);

      // Tiny red & blue sand buckets
      const bk1 = isoPtZ(prop.u - 1.5, prop.v + 0.5, wallH + 0.8);
      const bk2 = isoPtZ(prop.u + 1.8, prop.v - 1.0, wallH + 0.7);
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.65 * invScale;
      ctx.beginPath();
      ctx.arc(bk1.x, bk1.y, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#3b82f6';
      ctx.beginPath();
      ctx.arc(bk2.x, bk2.y, 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (prop.equipmentType === 'slide') {
      // Colorful playground tower with ladder, yellow-red chute, and pitched play canopy
      const u0 = prop.u - 3.0;
      const u1 = prop.u + 3.0;
      const v0 = prop.v - 3.0;
      const v1 = prop.v + 3.0;
      const platH = 7.5;
      const roofH = prop.height;

      // Ground shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.beginPath();
      ctx.ellipse(c.x + 2.5, c.y + 1.0, 9.5, 4.5, 0.1, 0, Math.PI * 2);
      ctx.fill();

      // 4 blue tower posts
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.6 * invScale;
      for (const [pu, pv] of [
        [u0, v1],
        [u1, v1],
        [u0, v0],
        [u1, v0],
      ] as const) {
        const bot = isoPtZ(pu, pv, 0);
        const top = isoPtZ(pu, pv, roofH - 3.0);
        ctx.beginPath();
        ctx.moveTo(bot.x, bot.y);
        ctx.lineTo(top.x, top.y);
        ctx.stroke();
      }

      // Platform deck
      const pB = isoPtZ(u0, v1, platH);
      const pR = isoPtZ(u1, v1, platH);
      const pF = isoPtZ(u1, v0, platH);
      const pL = isoPtZ(u0, v0, platH);
      drawIsoQuad(ctx, [pB, pR, pF, pL], '#d97706', '#1e293b', 0.85 * invScale);

      // Sloped yellow slide chute descending toward +u front
      const slT0 = isoPtZ(u1, v0 + 1.0, platH);
      const slT1 = isoPtZ(u1, v1 - 1.0, platH);
      const slB0 = isoPtZ(u1 + 6.5, v0 + 1.0, 0.6);
      const slB1 = isoPtZ(u1 + 6.5, v1 - 1.0, 0.6);
      drawIsoQuad(ctx, [slT0, slT1, slB1, slB0], '#facc15', '#1e293b', 0.9 * invScale);

      // Red ladder on -u side
      const ld0 = isoPtZ(u0 - 2.2, v0 + 1.4, 0);
      const ld1 = isoPtZ(u0, v0 + 1.4, platH);
      const ld2 = isoPtZ(u0 - 2.2, v1 - 1.4, 0);
      const ld3 = isoPtZ(u0, v1 - 1.4, platH);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.2 * invScale;
      ctx.beginPath();
      ctx.moveTo(ld0.x, ld0.y);
      ctx.lineTo(ld1.x, ld1.y);
      ctx.moveTo(ld2.x, ld2.y);
      ctx.lineTo(ld3.x, ld3.y);
      ctx.stroke();

      // Colorful red pyramidal play canopy on top
      const peak = isoPtZ(prop.u, prop.v, roofH);
      const cB = isoPtZ(u0 - 0.8, v1 + 0.8, roofH - 3.6);
      const cR = isoPtZ(u1 + 0.8, v1 + 0.8, roofH - 3.6);
      const cF = isoPtZ(u1 + 0.8, v0 - 0.8, roofH - 3.6);
      const cL = isoPtZ(u0 - 0.8, v0 - 0.8, roofH - 3.6);
      drawIsoQuad(ctx, [cL, cF, peak, peak], '#ef4444', '#1e293b', 0.9 * invScale);
      drawIsoQuad(ctx, [cF, cR, peak, peak], '#dc2626', '#1e293b', 0.9 * invScale);
      drawIsoQuad(ctx, [cB, cR, peak, peak], '#b91c1c', '#1e293b', 0.85 * invScale);
    } else if (prop.equipmentType === 'swing') {
      // Double A-frame playground swing set
      const h = prop.height;
      const halfSpan = 5.5;
      const spread = 2.6;
      const a0 = isoPtZ(prop.u - halfSpan, prop.v - spread, 0);
      const a1 = isoPtZ(prop.u - halfSpan, prop.v + spread, 0);
      const aTop = isoPtZ(prop.u - halfSpan, prop.v, h);
      const b0 = isoPtZ(prop.u + halfSpan, prop.v - spread, 0);
      const b1 = isoPtZ(prop.u + halfSpan, prop.v + spread, 0);
      const bTop = isoPtZ(prop.u + halfSpan, prop.v, h);

      // Shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
      ctx.beginPath();
      ctx.ellipse(c.x + 2.0, c.y + 0.8, 9.0, 3.6, 0.2, 0, Math.PI * 2);
      ctx.fill();

      // Blue steel A-frame & top crossbar
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.4 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a0.x, a0.y);
      ctx.lineTo(aTop.x, aTop.y);
      ctx.lineTo(a1.x, a1.y);
      ctx.moveTo(b0.x, b0.y);
      ctx.lineTo(bTop.x, bTop.y);
      ctx.lineTo(b1.x, b1.y);
      ctx.moveTo(aTop.x, aTop.y);
      ctx.lineTo(bTop.x, bTop.y);
      ctx.stroke();

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.25 * invScale;
      ctx.stroke();

      // 2 hanging swing seats with chains
      for (const offset of [-2.2, 2.2]) {
        const sTopL = isoPtZ(prop.u + offset - 0.9, prop.v, h);
        const sTopR = isoPtZ(prop.u + offset + 0.9, prop.v, h);
        const sBotL = isoPtZ(prop.u + offset - 0.9, prop.v, 2.6);
        const sBotR = isoPtZ(prop.u + offset + 0.9, prop.v, 2.6);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.7 * invScale;
        ctx.beginPath();
        ctx.moveTo(sTopL.x, sTopL.y);
        ctx.lineTo(sBotL.x, sBotL.y);
        ctx.moveTo(sTopR.x, sTopR.y);
        ctx.lineTo(sBotR.x, sBotR.y);
        ctx.stroke();

        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.0 * invScale;
        ctx.beginPath();
        ctx.moveTo(sBotL.x, sBotL.y);
        ctx.lineTo(sBotR.x, sBotR.y);
        ctx.stroke();
      }
    } else {
      // Small colorful playground merry-go-round carousel
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.beginPath();
      ctx.ellipse(c.x + 1.5, c.y + 1.2, 6.8, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating disc base
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.0 * invScale;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y - 1.2, 6.2, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Central wheel handle & 4 colorful grab rails
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.3 * invScale;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 1.2);
      ctx.lineTo(c.x, c.y - 6.8);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y - 6.8, 2.6, 1.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      for (const [dx, dy] of [
        [-4.2, -1.2],
        [4.2, -1.2],
        [0, 1.0],
        [0, -3.2],
      ] as const) {
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.1 * invScale;
        ctx.beginPath();
        ctx.moveTo(c.x + dx, c.y + dy);
        ctx.lineTo(c.x + dx * 0.72, c.y + dy - 4.0);
        ctx.lineTo(c.x, c.y - 5.2);
        ctx.stroke();
      }
    }

    ctx.restore();
    return;
  }

  if (prop.propKind === 'cafeUmbrellaTable') {
    const palettes: ReadonlyArray<{ main: string; alt: string; chair: string }> = [
      { main: '#dc2626', alt: '#fefce8', chair: '#92400e' },
      { main: '#16a34a', alt: '#fefce8', chair: '#78350f' },
      { main: '#d97706', alt: '#fffbeb', chair: '#854d0e' },
      { main: '#2563eb', alt: '#f8fafc', chair: '#7c2d12' },
    ];
    const pal = palettes[prop.variant % palettes.length];
    const hasUmbrella = prop.hasUmbrella !== false;
    const isSquareTable = prop.variant % 2 === 1;
    const c = isoToCanvas(prop.u, prop.v);
    const h = prop.height;

    ctx.save();
    // Ground shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.beginPath();
    ctx.ellipse(
      c.x + (hasUmbrella ? 2.6 : 1.4),
      c.y + 1.0,
      hasUmbrella ? 7.2 : 5.4,
      hasUmbrella ? 3.8 : 2.8,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // 4 clearly visible bistro chairs around the table (back-left, back-right, front-left, front-right)
    const drawChair = (dx: number, dy: number) => {
      ctx.fillStyle = pal.chair;
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.75 * invScale;
      ctx.beginPath();
      ctx.ellipse(c.x + dx, c.y + dy, 1.75, 1.15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Small backrest arc
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 1.05 * invScale;
      ctx.beginPath();
      ctx.moveTo(c.x + dx - 1.2, c.y + dy - 1.1);
      ctx.lineTo(c.x + dx + 1.2, c.y + dy - 1.1);
      ctx.stroke();
    };

    // Back chairs first
    drawChair(-3.6, -3.4);
    drawChair(3.6, -3.4);

    // Table pedestal leg
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.25 * invScale;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y - 0.3);
    ctx.lineTo(c.x, c.y - 3.0);
    ctx.stroke();

    // Round or square cafe tabletop
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.85 * invScale;
    if (isSquareTable) {
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 5.2);
      ctx.lineTo(c.x + 4.2, c.y - 3.0);
      ctx.lineTo(c.x, c.y - 0.8);
      ctx.lineTo(c.x - 4.2, c.y - 3.0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(c.x, c.y - 3.0, 3.8, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Subtle tabletop detail (tiny pizza plate / coffee cups visible on open-sky tables)
    if (!hasUmbrella) {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.ellipse(c.x - 0.9, c.y - 3.1, 1.1, 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(c.x + 1.3, c.y - 2.9, 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // Front chairs in front of table
    drawChair(-3.8, -0.4);
    drawChair(3.8, -0.4);

    if (hasUmbrella) {
      // Center umbrella pole
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2 * invScale;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 3.0);
      ctx.lineTo(c.x, c.y - h);
      ctx.stroke();

      // Octagonal colorful striped patio umbrella canopy
      const cx = c.x;
      const cy = c.y - h;
      const rx = 6.9;
      const ry = 4.0;
      const peakY = cy - 2.5;
      const segs = 8;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        ctx.fillStyle = i % 2 === 0 ? pal.main : pal.alt;
        ctx.beginPath();
        ctx.moveTo(cx, peakY);
        ctx.lineTo(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry);
        ctx.lineTo(cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.95 * invScale;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(cx, peakY, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return;
  }

  if (prop.propKind === 'outdoorGymStation') {
    const c = isoToCanvas(prop.u, prop.v);
    const h = prop.height;
    ctx.save();

    // Soft cast shadow on tartan fitness pad
    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.beginPath();
    ctx.ellipse(c.x + 2.2, c.y + 0.9, 7.2, 3.3, 0.12, 0, Math.PI * 2);
    ctx.fill();

    if (prop.stationType === 'pullup') {
      // Dual-height steel pull-up bar & horizontal overhead ladder
      const pL0 = isoPtZ(prop.u - 4.2, prop.v, 0);
      const pR0 = isoPtZ(prop.u + 4.2, prop.v, 0);
      const pM0 = isoPtZ(prop.u, prop.v, 0);
      const pLT = isoPtZ(prop.u - 4.2, prop.v, h);
      const pRT = isoPtZ(prop.u + 4.2, prop.v, h);
      const pMT = isoPtZ(prop.u, prop.v, h - 2.6);

      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(pL0.x, pL0.y);
      ctx.lineTo(pLT.x, pLT.y);
      ctx.lineTo(pRT.x, pRT.y);
      ctx.lineTo(pR0.x, pR0.y);
      ctx.moveTo(pM0.x, pM0.y);
      ctx.lineTo(pMT.x, pMT.y);
      ctx.lineTo(pLT.x, pLT.y + 2.6);
      ctx.stroke();

      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 1.45 * invScale;
      ctx.beginPath();
      ctx.moveTo(pLT.x, pLT.y);
      ctx.lineTo(pRT.x, pRT.y);
      ctx.moveTo(pMT.x, pMT.y);
      ctx.lineTo(pLT.x, pLT.y + 2.6);
      ctx.stroke();
    } else if (prop.stationType === 'elliptical') {
      // Outdoor air-walker / elliptical trainer with orange ski handles & twin foot plates
      const base = isoPtZ(prop.u, prop.v, 0);
      const pylonTop = isoPtZ(prop.u, prop.v, h - 1.5);
      const footL = isoPtZ(prop.u - 2.4, prop.v + 1.8, 2.2);
      const footR = isoPtZ(prop.u + 2.4, prop.v - 1.8, 3.0);
      const handleL = isoPtZ(prop.u - 2.8, prop.v + 1.5, h);
      const handleR = isoPtZ(prop.u + 2.8, prop.v - 1.5, h);

      // Anchor plate
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.9 * invScale;
      ctx.beginPath();
      ctx.ellipse(base.x, base.y, 4.6, 2.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Central steel pylon
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.8 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(pylonTop.x, pylonTop.y);
      ctx.stroke();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.4 * invScale;
      ctx.stroke();

      // Orange moving arms & pedals
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.1 * invScale;
      ctx.beginPath();
      ctx.moveTo(handleL.x, handleL.y);
      ctx.lineTo(pylonTop.x, pylonTop.y + 2);
      ctx.lineTo(footL.x, footL.y);
      ctx.moveTo(handleR.x, handleR.y);
      ctx.lineTo(pylonTop.x, pylonTop.y + 2);
      ctx.lineTo(footR.x, footR.y);
      ctx.stroke();

      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 1.15 * invScale;
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      ctx.ellipse(footL.x, footL.y, 2.0, 1.0, 0, 0, Math.PI * 2);
      ctx.ellipse(footR.x, footR.y, 2.0, 1.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (prop.stationType === 'bench_press') {
      // Slanted abdominal / press bench with dark frame & bright orange padded plank
      const legA = isoPtZ(prop.u - 3.6, prop.v, 0);
      const legB = isoPtZ(prop.u + 3.6, prop.v, 0);
      const topA = isoPtZ(prop.u - 3.6, prop.v, 3.2);
      const topB = isoPtZ(prop.u + 3.6, prop.v, 6.2);
      const barTop = isoPtZ(prop.u + 3.2, prop.v, h - 1.5);

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.2 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(legA.x, legA.y);
      ctx.lineTo(topA.x, topA.y);
      ctx.moveTo(legB.x, legB.y);
      ctx.lineTo(barTop.x, barTop.y);
      ctx.stroke();

      // Padded orange fitness bench deck
      const b0 = isoPtZ(prop.u - 4.0, prop.v - 1.4, 3.0);
      const b1 = isoPtZ(prop.u + 4.0, prop.v - 1.4, 6.0);
      const b2 = isoPtZ(prop.u + 4.0, prop.v + 1.4, 6.0);
      const b3 = isoPtZ(prop.u - 4.0, prop.v + 1.4, 3.0);
      drawIsoQuad(ctx, [b0, b1, b2, b3], '#f97316', '#1e293b', 0.9 * invScale);

      // Overhead press handles
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(barTop.x - 3.5, barTop.y);
      ctx.lineTo(barTop.x + 3.5, barTop.y);
      ctx.stroke();
    } else {
      // Lat pulldown / seated chest-pull tower
      const base = isoPtZ(prop.u, prop.v, 0);
      const top = isoPtZ(prop.u, prop.v, h);
      const seat = isoPtZ(prop.u + 2.6, prop.v - 1.8, 3.6);
      const armL = isoPtZ(prop.u + 1.6, prop.v - 3.6, h - 1.2);
      const armR = isoPtZ(prop.u + 3.8, prop.v - 0.6, h - 1.2);

      // Tall central steel tower
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.0 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5 * invScale;
      ctx.stroke();

      // Top yellow-orange pulley arms
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.2 * invScale;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(armL.x, armL.y);
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(armR.x, armR.y);
      ctx.stroke();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.15 * invScale;
      ctx.stroke();

      // Orange seat post & cushion
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.8 * invScale;
      ctx.beginPath();
      ctx.moveTo(seat.x, seat.y + 3.6);
      ctx.lineTo(seat.x, seat.y);
      ctx.stroke();
      ctx.fillStyle = '#f97316';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.85 * invScale;
      ctx.beginPath();
      ctx.ellipse(seat.x, seat.y, 2.6, 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  if (prop.propKind === 'bikeRackProp') {
    const u0 = prop.uMin;
    const u1 = prop.uMax;
    const v0 = prop.vMin;
    const v1 = prop.vMax;
    const alongU = prop.axis === 'u';

    ctx.save();
    // Low slate-concrete bike station pad (exact isometric corners)
    const pB = isoPtZ(u0, v1, 0.9);
    const pR = isoPtZ(u1, v1, 0.9);
    const pF = isoPtZ(u1, v0, 0.9);
    const pL = isoPtZ(u0, v0, 0.9);
    const bL = isoPtZ(u0, v0, 0);
    const bF = isoPtZ(u1, v0, 0);
    const bR = isoPtZ(u1, v1, 0);
    drawIsoQuad(ctx, [bL, bF, pF, pL], '#64748b', '#1e293b', 0.75 * invScale);
    drawIsoQuad(ctx, [bF, bR, pR, pF], '#475569', '#1e293b', 0.75 * invScale);
    drawIsoQuad(ctx, [pB, pR, pF, pL], '#cbd5e1', '#1e293b', 0.85 * invScale);

    // 5 inverted-U galvanized steel bike hoops + 2 colorful docked city bikes
    const hoopCount = 5;
    const bikeColors = ['#ef4444', '#0ea5e9', '#22c55e'];
    for (let i = 0; i < hoopCount; i++) {
      const f = (i + 0.5) / hoopCount;
      const hu = alongU ? u0 + (u1 - u0) * f : (u0 + u1) * 0.5;
      const hv = alongU ? (v0 + v1) * 0.5 : v0 + (v1 - v0) * f;
      const d = 1.9;
      const a0 = alongU ? isoPtZ(hu, hv - d, 0.9) : isoPtZ(hu - d, hv, 0.9);
      const a1 = alongU ? isoPtZ(hu, hv + d, 0.9) : isoPtZ(hu + d, hv, 0.9);
      const aT0 = { x: a0.x, y: a0.y - 4.0 };
      const aT1 = { x: a1.x, y: a1.y - 4.0 };

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.0 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a0.x, a0.y);
      ctx.lineTo(aT0.x, aT0.y);
      ctx.lineTo(aT1.x, aT1.y);
      ctx.lineTo(a1.x, a1.y);
      ctx.stroke();

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.0 * invScale;
      ctx.stroke();

      // Render a recognizable docked city bicycle on slots 1 and 3
      if (i === 1 || i === 3) {
        const w0 = alongU ? isoPtZ(hu + 0.6, hv - 2.3, 2.2) : isoPtZ(hu - 2.3, hv + 0.6, 2.2);
        const w1 = alongU ? isoPtZ(hu + 0.6, hv + 2.3, 2.2) : isoPtZ(hu + 2.3, hv + 0.6, 2.2);
        const mid = { x: (w0.x + w1.x) * 0.5, y: (w0.y + w1.y) * 0.5 - 2.6 };
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.05 * invScale;
        ctx.beginPath();
        ctx.arc(w0.x, w0.y, 1.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w1.x, w1.y, 1.6, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = bikeColors[(i + (alongU ? 0 : 1)) % bikeColors.length];
        ctx.lineWidth = 1.45 * invScale;
        ctx.beginPath();
        ctx.moveTo(w0.x, w0.y);
        ctx.lineTo(mid.x, mid.y);
        ctx.lineTo(w1.x, w1.y);
        ctx.stroke();
      }
    }

    // Small blue 'P' bike station totem sign at one end
    const totemPt = alongU ? isoPtZ(u1 - 1.1, v1 - 1.1, 0.9) : isoPtZ(u1 - 1.1, v1 - 1.1, 0.9);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.6 * invScale;
    ctx.beginPath();
    ctx.moveTo(totemPt.x, totemPt.y);
    ctx.lineTo(totemPt.x, totemPt.y - 8.5);
    ctx.stroke();
    ctx.fillStyle = '#0284c7';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.8 * invScale;
    ctx.beginPath();
    ctx.arc(totemPt.x, totemPt.y - 9.2, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    return;
  }

  if (prop.propKind === 'woodenPergola') {
    const u0 = prop.uMin;
    const u1 = prop.uMax;
    const v0 = prop.vMin;
    const v1 = prop.vMax;
    const h = prop.height;
    const lerp2 = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });

    ctx.save();
    // 1. Soft cast shadow
    const sB = isoToCanvas(u0, v1);
    const sR = isoToCanvas(u1, v1);
    const sF = isoToCanvas(u1, v0);
    const sL = isoToCanvas(u0, v0);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.beginPath();
    ctx.moveTo(sB.x + 4, sB.y - 1.5);
    ctx.lineTo(sR.x + 4, sR.y - 1.5);
    ctx.lineTo(sF.x + 4, sF.y - 1.5);
    ctx.lineTo(sL.x + 4, sL.y - 1.5);
    ctx.closePath();
    ctx.fill();

    // 2. Low wooden deck plinth
    const deckH = 1.4;
    const bL = isoPtZ(u0, v0, 0);
    const bF = isoPtZ(u1, v0, 0);
    const bR = isoPtZ(u1, v1, 0);
    const dB = isoPtZ(u0, v1, deckH);
    const dR = isoPtZ(u1, v1, deckH);
    const dF = isoPtZ(u1, v0, deckH);
    const dL = isoPtZ(u0, v0, deckH);
    drawIsoQuad(ctx, [bL, bF, dF, dL], '#8c5a30', '#1e293b', 0.8 * invScale);
    drawIsoQuad(ctx, [bF, bR, dR, dF], '#6f4518', '#1e293b', 0.8 * invScale);
    drawIsoQuad(ctx, [dB, dR, dF, dL], '#d4a373', '#1e293b', 0.85 * invScale);

    // 3. Cozy wooden bench tucked inside pergola
    const bn0 = isoPtZ(u0 + 2.8, v1 - 2.8, deckH + 2.5);
    const bn1 = isoPtZ(u1 - 2.8, v1 - 2.8, deckH + 2.5);
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 2.8 * invScale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bn0.x, bn0.y);
    ctx.lineTo(bn1.x, bn1.y);
    ctx.stroke();

    // 4. 4 sturdy timber corner posts rising to pergola roof beams
    const postInset = 1.2;
    const corners: Array<[number, number]> = [
      [u0 + postInset, v1 - postInset],
      [u1 - postInset, v1 - postInset],
      [u0 + postInset, v0 + postInset],
      [u1 - postInset, v0 + postInset],
    ];
    for (const [pu, pv] of corners) {
      const bot = isoPtZ(pu, pv, deckH);
      const top = isoPtZ(pu, pv, h);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.0 * invScale;
      ctx.beginPath();
      ctx.moveTo(bot.x, bot.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.6 * invScale;
      ctx.stroke();
    }

    // 5. Overhanging timber pergola beams + slatted wooden rafters
    const ov = 1.2;
    const rB = isoPtZ(u0 - ov, v1 + ov, h);
    const rR = isoPtZ(u1 + ov, v1 + ov, h);
    const rF = isoPtZ(u1 + ov, v0 - ov, h);
    const rL = isoPtZ(u0 - ov, v0 - ov, h);

    // Subtle shaded sunlight canopy wash under rafters
    drawIsoQuad(ctx, [rB, rR, rF, rL], 'rgba(120, 53, 15, 0.22)');

    // 6 parallel timber rafters spanning across the pergola roof
    const rafters = 6;
    for (let i = 0; i < rafters; i++) {
      const f = i / (rafters - 1);
      const p0 = lerp2(rB, rL, f);
      const p1 = lerp2(rR, rF, f);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.6 * invScale;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.45 * invScale;
      ctx.stroke();
    }

    // Outer perimeter beams
    drawIsoQuad(ctx, [rB, rR, rF, rL], undefined, '#78350f', 2.2 * invScale);
    drawIsoQuad(ctx, [rB, rR, rF, rL], undefined, '#1e293b', 0.9 * invScale);

    // Lush green climbing foliage accents draped on back-right roof edge
    const vineDots = [
      lerp2(rB, rR, 0.25),
      lerp2(rB, rR, 0.55),
      lerp2(rB, rR, 0.82),
      lerp2(rR, rF, 0.3),
    ];
    for (let i = 0; i < vineDots.length; i++) {
      const vd = vineDots[i];
      ctx.fillStyle = i % 2 === 0 ? '#22c55e' : '#16a34a';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 0.7 * invScale;
      ctx.beginPath();
      ctx.arc(vd.x, vd.y - 0.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // Park street lamp
  const c = isoToCanvas(prop.u, prop.v);
  const h = prop.height;
  ctx.save();
  // Ground shadow
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.lineWidth = 1.8 * invScale;
  ctx.beginPath();
  ctx.moveTo(c.x, c.y);
  ctx.lineTo(c.x + h * 0.28, c.y - h * 0.08);
  ctx.stroke();

  // Flared cast-iron base
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y, 2.2, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Slender dark pole
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.8 * invScale;
  ctx.beginPath();
  ctx.moveTo(c.x, c.y);
  ctx.lineTo(c.x, c.y - h);
  ctx.stroke();

  // Subtle warm glow halo
  ctx.fillStyle = 'rgba(254, 240, 138, 0.32)';
  ctx.beginPath();
  ctx.arc(c.x, c.y - h - 1.5, 5.2, 0, Math.PI * 2);
  ctx.fill();

  // Lantern globe
  ctx.fillStyle = '#fef9c3';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 0.9 * invScale;
  ctx.beginPath();
  ctx.arc(c.x, c.y - h - 1.5, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Lantern cap
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(c.x - 3.0, c.y - h - 3.2);
  ctx.lineTo(c.x + 3.0, c.y - h - 3.2);
  ctx.lineTo(c.x, c.y - h - 5.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function bakeAtlasJobs(
  jobs: readonly AtlasBakeJob[],
  maxSheetSize = SPRITE_ATLAS_MAX_SIZE,
  gutter = SPRITE_ATLAS_GUTTER
): {
  sheets: HTMLCanvasElement[];
  slots: Map<string, { sheet: HTMLCanvasElement; sheetIndex: number; sx: number; sy: number; sw: number; sh: number }>;
} {
  if (jobs.length === 0) {
    return { sheets: [], slots: new Map() };
  }

  const inputs: SpriteAtlasRectInput[] = new Array(jobs.length);
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    inputs[i] = {
      id: job.slotId,
      pixelWidth: Math.max(1, Math.ceil(job.bounds.worldWidth * job.scale)),
      pixelHeight: Math.max(1, Math.ceil(job.bounds.worldHeight * job.scale)),
    };
  }

  const packed = packSpritesIntoAtlasSheets(inputs, maxSheetSize, gutter);
  const sheets: HTMLCanvasElement[] = new Array(packed.sheets.length);
  const sheetContexts: Array<CanvasRenderingContext2D | null> = new Array(packed.sheets.length);

  for (let i = 0; i < packed.sheets.length; i++) {
    const spec = packed.sheets[i];
    const sheet = document.createElement('canvas');
    sheet.width = spec.width;
    sheet.height = spec.height;
    sheets[i] = sheet;
    sheetContexts[i] = sheet.getContext('2d');
  }

  const slots = new Map<
    string,
    { sheet: HTMLCanvasElement; sheetIndex: number; sx: number; sy: number; sw: number; sh: number }
  >();

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const placement = packed.slots.get(job.slotId);
    if (!placement) continue;

    const sheet = sheets[placement.sheetIndex];
    const sCtx = sheetContexts[placement.sheetIndex];
    if (sCtx) {
      sCtx.save();
      sCtx.beginPath();
      sCtx.rect(placement.sx, placement.sy, placement.sw, placement.sh);
      sCtx.clip();
      sCtx.setTransform(
        job.scale,
        0,
        0,
        job.scale,
        placement.sx - job.bounds.minX * job.scale,
        placement.sy - job.bounds.minY * job.scale
      );
      sCtx.lineJoin = 'round';

      if (job.kind === 'building') {
        drawBuilding3DVector(sCtx, job.item.building, job.item.prism, BUILDING_SPRITE_INV_SCALE);
      } else if (job.kind === 'fenceSegment') {
        drawFenceSegment3D(sCtx, job.segment, FENCE_SPRITE_INV_SCALE);
      } else if (job.kind === 'fencePost') {
        drawFencePost3D(sCtx, job.post, FENCE_SPRITE_INV_SCALE);
      } else {
        drawUrbanProp3D(sCtx, job.prop, BUILDING_SPRITE_INV_SCALE);
      }

      sCtx.restore();
    }

    slots.set(job.slotId, {
      sheet,
      sheetIndex: placement.sheetIndex,
      sx: placement.sx,
      sy: placement.sy,
      sw: placement.sw,
      sh: placement.sh,
    });
  }

  return { sheets, slots };
}

function getUrbanPropAnchor(prop: UrbanProp3D): { x: number; y: number } {
  if (prop.propKind === 'parkFenceSegment' || prop.propKind === 'sportsMeshFenceSegment') {
    return isoToCanvas((prop.u1 + prop.u2) * 0.5, (prop.v1 + prop.v2) * 0.5);
  }
  return isoToCanvas(prop.u, prop.v);
}

function getUrbanPropArchetypeKey(prop: UrbanProp3D): string {
  switch (prop.propKind) {
    case 'tree':
      return `tree:${prop.species}:${prop.variant}:${Math.round(prop.crownRadius * 2)}:${Math.round(prop.height)}`;
    case 'parkFencePost':
      return `post:${prop.isGatePost ? 1 : 0}:${Math.round(prop.height)}`;
    case 'parkFenceSegment':
      return `seg:${prop.axis}:${Math.round(Math.abs(prop.u2 - prop.u1) + Math.abs(prop.v2 - prop.v1))}:${Math.round(prop.height)}`;
    case 'sportsMeshFenceSegment':
      return `mesh:${prop.axis}:${Math.round(Math.abs(prop.u2 - prop.u1) + Math.abs(prop.v2 - prop.v1))}:${Math.round(prop.height)}`;
    case 'lamp':
      return `lamp:${Math.round(prop.height)}`;
    case 'bench':
      return `bench:${prop.axis}:${prop.facingSign}`;
    case 'fountain':
      return `fountain:${Math.round(prop.radius)}`;
    case 'marketStall':
      return `stall:${prop.axis}:${prop.variant}`;
    case 'foodBooth':
      return `booth:${prop.boothType}`;
    case 'footballGoal':
      return `goal:${prop.axis}:${prop.facingSign}`;
    case 'basketballHoop':
      return `hoop:${prop.axis}:${prop.facingSign}`;
    case 'playgroundEquipment':
      return `play:${prop.equipmentType}`;
    case 'cafeUmbrellaTable':
      return `umbrella:${prop.variant}:${prop.hasUmbrella === false ? 0 : 1}`;
    case 'outdoorGymStation':
      return `gym:${prop.stationType}`;
    case 'bikeRackProp':
      return `bikerack:${prop.axis}`;
    case 'woodenPergola':
      return `pergola:${Math.round(prop.width)}:${Math.round(prop.depth)}`;
    case 'parkGazebo':
      return `parkGazebo|${Math.round(prop.radius)}|${Math.round(prop.height)}`;
    case 'streetLamp':
      return `streetLamp|${Math.round(prop.armDirU * 10)}|${Math.round(prop.armDirV * 10)}|${prop.isAvenue ? 1 : 0}|${Math.round(prop.height)}`;
    case 'busStopShelter':
      return `busStopShelter|${prop.streetAxis}|${prop.sideSign}|${prop.travelDir}`;
    case 'roadsideBillboard':
      return `roadsideBillboard|${prop.axis}|${prop.sideSign}|${prop.variant}`;
    case 'cityNeonSign':
      return `cityNeonSign|${prop.axis}|${prop.sideSign}|${prop.neonVariant}|${prop.neonColorHex}`;
  }
}

function computeUrbanPropSpriteBounds(prop: UrbanProp3D): FenceSpriteAnchorBounds {
  const anchor = getUrbanPropAnchor(prop);
  let minX = prop.minX - 4;
  let maxX = prop.maxX + 4;
  let minY = prop.minY - 4;
  let maxY = prop.maxY + 4;

  if (prop.propKind === 'tree') {
    const r = prop.crownRadius;
    const h = prop.height;
    minX = Math.min(minX, anchor.x - r * 1.45 - 6);
    maxX = Math.max(maxX, anchor.x + r * 1.75 + h * 0.08 + 6);
    minY = Math.min(minY, anchor.y - h - r * 1.05 - 6);
    maxY = Math.max(maxY, anchor.y + r * 0.8 + 6);
  } else if (prop.propKind === 'lamp') {
    minX = Math.min(minX, anchor.x - 14);
    maxX = Math.max(maxX, anchor.x + 22);
    minY = Math.min(minY, anchor.y - prop.height - 14);
    maxY = Math.max(maxY, anchor.y + 8);
  } else if (prop.propKind === 'parkFenceSegment' || prop.propKind === 'sportsMeshFenceSegment') {
    const p1 = isoToCanvas(prop.u1, prop.v1);
    const p2 = isoToCanvas(prop.u2, prop.v2);
    minX = Math.min(minX, p1.x, p2.x) - 4;
    maxX = Math.max(maxX, p1.x, p2.x) + 4;
    minY = Math.min(minY, p1.y, p2.y) - prop.height - 6;
    maxY = Math.max(maxY, p1.y, p2.y) + 6;
  } else if (prop.propKind === 'marketStall' || prop.propKind === 'foodBooth') {
    minX = Math.min(minX, anchor.x - 24);
    maxX = Math.max(maxX, anchor.x + 24);
    minY = Math.min(minY, anchor.y - prop.height - 20);
    maxY = Math.max(maxY, anchor.y + 16);
  } else if (prop.propKind === 'footballGoal') {
    minX = Math.min(minX, anchor.x - 20);
    maxX = Math.max(maxX, anchor.x + 20);
    minY = Math.min(minY, anchor.y - prop.height - 14);
    maxY = Math.max(maxY, anchor.y + 14);
  } else if (prop.propKind === 'basketballHoop') {
    minX = Math.min(minX, anchor.x - 16);
    maxX = Math.max(maxX, anchor.x + 16);
    minY = Math.min(minY, anchor.y - prop.height - 10);
    maxY = Math.max(maxY, anchor.y + 8);
  } else if (prop.propKind === 'playgroundEquipment') {
    minX = Math.min(minX, anchor.x - 18);
    maxX = Math.max(maxX, anchor.x + 20);
    minY = Math.min(minY, anchor.y - prop.height - 12);
    maxY = Math.max(maxY, anchor.y + 12);
  } else if (prop.propKind === 'cafeUmbrellaTable') {
    minX = Math.min(minX, anchor.x - 14);
    maxX = Math.max(maxX, anchor.x + 16);
    minY = Math.min(minY, anchor.y - prop.height - 8);
    maxY = Math.max(maxY, anchor.y + 8);
  } else if (prop.propKind === 'outdoorGymStation') {
    minX = Math.min(minX, anchor.x - 16);
    maxX = Math.max(maxX, anchor.x + 18);
    minY = Math.min(minY, anchor.y - prop.height - 10);
    maxY = Math.max(maxY, anchor.y + 10);
  } else if (prop.propKind === 'bikeRackProp') {
    minX = Math.min(minX, anchor.x - 18);
    maxX = Math.max(maxX, anchor.x + 18);
    minY = Math.min(minY, anchor.y - prop.height - 12);
    maxY = Math.max(maxY, anchor.y + 12);
  } else if (prop.propKind === 'woodenPergola') {
    minX = Math.min(minX, anchor.x - 26);
    maxX = Math.max(maxX, anchor.x + 28);
    minY = Math.min(minY, anchor.y - prop.height - 16);
    maxY = Math.max(maxY, anchor.y + 16);
  } else if (prop.propKind === 'parkGazebo') {
    const rx = prop.radius * 1.42 + 12;
    const ry = prop.radius * 0.71 + 10;
    minX = Math.min(minX, anchor.x - rx);
    maxX = Math.max(maxX, anchor.x + rx + 6);
    minY = Math.min(minY, anchor.y - prop.height - 18);
    maxY = Math.max(maxY, anchor.y + ry + 6);
  } else if (prop.propKind === 'streetLamp') {
    const armReach = prop.isAvenue ? 10 : 8.5;
    const tipGround = isoToCanvas(
      prop.u + prop.armDirU * armReach,
      prop.v + prop.armDirV * armReach
    );
    minX = Math.min(minX, anchor.x - 10, tipGround.x - 10);
    maxX = Math.max(maxX, anchor.x + 12, tipGround.x + 12);
    minY = Math.min(minY, anchor.y - prop.height - 10, tipGround.y - prop.height - 10);
    maxY = Math.max(maxY, anchor.y + 8, tipGround.y + 6);
  } else if (prop.propKind === 'busStopShelter') {
    // Translation-invariant relative bounds around anchor so all stops sharing an orientation
    // reuse one compact atlas slot cleanly (including roof overhang, trash bin & front D-15 sign pole).
    const relPt = (along: number, perp: number, z: number) => {
      const du = prop.streetAxis === 'u' ? prop.sideSign * perp : prop.travelDir * along;
      const dv = prop.streetAxis === 'u' ? prop.travelDir * along : prop.sideSign * perp;
      return {
        dx: du + dv,
        dy: (du - dv) * 0.5 - z,
      };
    };
    const samples: ReadonlyArray<readonly [number, number, number]> = [
      [-12.0, -3.8, 0],
      [12.0, -3.8, 0],
      [12.0, 3.4, 0],
      [-12.0, 3.4, 0],
      [-12.0, -3.8, prop.height + 2],
      [12.0, -3.8, prop.height + 2],
      [12.0, 3.4, prop.height + 2],
      [-12.0, 3.4, prop.height + 2],
      [-15.2, 1.0, 0],
      [-15.2, 1.0, 7.5],
      [16.2, -4.0, 0],
      [16.2, -4.0, 24.5],
    ];
    let relMinX = Infinity;
    let relMaxX = -Infinity;
    let relMinY = Infinity;
    let relMaxY = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const s = relPt(samples[i][0], samples[i][1], samples[i][2]);
      if (s.dx < relMinX) relMinX = s.dx;
      if (s.dx > relMaxX) relMaxX = s.dx;
      if (s.dy < relMinY) relMinY = s.dy;
      if (s.dy > relMaxY) relMaxY = s.dy;
    }
    const padMinX = Math.floor(relMinX - 8);
    const padMaxX = Math.ceil(relMaxX + 8);
    const padMinY = Math.floor(relMinY - 6);
    const padMaxY = Math.ceil(relMaxY + 6);
    return {
      minX: anchor.x + padMinX,
      minY: anchor.y + padMinY,
      anchorX: anchor.x,
      anchorY: anchor.y,
      offsetX: padMinX,
      offsetY: padMinY,
      worldWidth: Math.max(1, padMaxX - padMinX),
      worldHeight: Math.max(1, padMaxY - padMinY),
    };
  } else if (prop.propKind === 'roadsideBillboard') {
    // Translation-invariant relative bounds around anchor for shared atlas sprites
    const padMinX = -26;
    const padMaxX = 28;
    const padMinY = -Math.ceil(prop.height + 14);
    const padMaxY = 14;
    return {
      minX: anchor.x + padMinX,
      minY: anchor.y + padMinY,
      anchorX: anchor.x,
      anchorY: anchor.y,
      offsetX: padMinX,
      offsetY: padMinY,
      worldWidth: padMaxX - padMinX,
      worldHeight: padMaxY - padMinY,
    };
  } else if (prop.propKind === 'cityNeonSign') {
    const padMinX = -26;
    const padMaxX = 28;
    const padMinY = -Math.ceil(prop.height + 16);
    const padMaxY = 16;
    return {
      minX: anchor.x + padMinX,
      minY: anchor.y + padMinY,
      anchorX: anchor.x,
      anchorY: anchor.y,
      offsetX: padMinX,
      offsetY: padMinY,
      worldWidth: padMaxX - padMinX,
      worldHeight: padMaxY - padMinY,
    };
  }

  minX = Math.floor(minX);
  minY = Math.floor(minY);
  maxX = Math.ceil(maxX);
  maxY = Math.ceil(maxY);

  return {
    minX,
    minY,
    anchorX: anchor.x,
    anchorY: anchor.y,
    offsetX: minX - anchor.x,
    offsetY: minY - anchor.y,
    worldWidth: Math.max(1, maxX - minX),
    worldHeight: Math.max(1, maxY - minY),
  };
}

/**
 * Packs all 3D buildings, residential yard fences, and urban/park props together into shared
 * row-packed HTMLCanvasElement Texture Atlas sheets (<= 2048x2048 px each).
 * Eliminates hundreds of separate canvas allocations while preserving exact Z-sorting.
 */
export function buildSceneSpriteAtlas(
  buildings: Building[],
  key: string,
  scale = BUILDING_SPRITE_SCALE,
  previousAtlas?: SceneSpriteAtlas | null
): SceneSpriteAtlas {
  if (previousAtlas) {
    disposeSceneSpriteAtlas(previousAtlas);
  }

  const staticScene = getStaticScene3DOrder(buildings);
  const jobs: AtlasBakeJob[] = [];

  const buildingArchetypeToSlot = new Map<
    string,
    { slotId: string; bounds: BuildingSpriteBounds }
  >();
  const buildingInstances: Array<{ id: string; archetypeKey: string }> = [];

  const fenceArchetypeToSlot = new Map<
    string,
    { slotId: string; bounds: FenceSpriteAnchorBounds }
  >();
  const fenceInstances: Array<{
    id: string;
    archetypeKey: string;
    anchorX: number;
    anchorY: number;
  }> = [];

  const urbanPropArchetypeToSlot = new Map<
    string,
    { slotId: string; bounds: FenceSpriteAnchorBounds }
  >();
  const urbanPropInstances: Array<{
    id: string;
    archetypeKey: string;
    anchorX: number;
    anchorY: number;
  }> = [];

  let cornerPostBounds: FenceSpriteAnchorBounds | null = null;
  let gatePostBounds: FenceSpriteAnchorBounds | null = null;

  for (let i = 0; i < staticScene.length; i++) {
    const entry = staticScene[i];
    if (entry.kind === 'building') {
      const archetypeKey = getBuildingSpriteArchetypeKey(entry.item.building);
      if (!buildingArchetypeToSlot.has(archetypeKey)) {
        const slotId = `b:${buildingArchetypeToSlot.size}`;
        const bldg = entry.item.building;
        const extraPad =
          bldg.typ === 'dworzec'
            ? BUILDING_SPRITE_PAD + 34
            : bldg.typ === 'sklep' || bldg.typ === 'baza'
              ? BUILDING_SPRITE_PAD + 28
            : bldg.typ === 'dom'
              ? BUILDING_SPRITE_PAD + 24
              : bldg.typ === 'szkola_podstawowa' || bldg.typ === 'liceum'
                ? BUILDING_SPRITE_PAD + 20
                : bldg.typ === 'kawiarnia' || bldg.typ === 'przychodnia'
                  ? BUILDING_SPRITE_PAD + 16
                  : bldg.typ === 'blok_maly' ||
                      bldg.typ === 'blok_sredni' ||
                      bldg.typ === 'blok_wysoki'
                    ? BUILDING_SPRITE_PAD + 14
                    : bldg.typ === 'kiosk'
                      ? BUILDING_SPRITE_PAD + 12
                      : bldg.typ === 'garaz'
                        ? BUILDING_SPRITE_PAD + 10
                        : BUILDING_SPRITE_PAD;
        const bounds = computeCenteredBuildingSpriteBounds(
          entry.item.prism,
          entry.item.anchorX,
          entry.item.anchorY,
          extraPad
        );
        buildingArchetypeToSlot.set(archetypeKey, { slotId, bounds });
        jobs.push({ kind: 'building', slotId, item: entry.item, bounds, scale });
      }
      buildingInstances.push({ id: entry.id, archetypeKey });
    } else if (entry.kind === 'fenceSegment') {
      const seg = entry.segment;
      const anchorX = (seg.prism.bLeft.x + seg.prism.bRight.x) * 0.5;
      const anchorY = (seg.prism.bBack.y + seg.prism.bFront.y) * 0.5;
      const archetypeKey = getFenceSegmentArchetypeKey(seg.prism, seg.pickets);
      if (!fenceArchetypeToSlot.has(archetypeKey)) {
        const slotId = `f:${fenceArchetypeToSlot.size}`;
        const bounds = computeCenteredFenceSpriteBounds(seg.prism, FENCE_SPRITE_PAD);
        fenceArchetypeToSlot.set(archetypeKey, { slotId, bounds });
        jobs.push({ kind: 'fenceSegment', slotId, segment: seg, bounds, scale });
      }
      fenceInstances.push({ id: entry.id, archetypeKey, anchorX, anchorY });
    } else if (entry.kind === 'fencePost') {
      if (entry.post.isGatePost) {
        if (!gatePostBounds) {
          gatePostBounds = computeCenteredFenceSpriteBounds(entry.post.prism, FENCE_SPRITE_PAD);
          jobs.push({
            kind: 'fencePost',
            slotId: 'p:gate',
            post: entry.post,
            bounds: gatePostBounds,
            scale,
          });
        }
      } else if (!cornerPostBounds) {
        cornerPostBounds = computeCenteredFenceSpriteBounds(entry.post.prism, FENCE_SPRITE_PAD);
        jobs.push({
          kind: 'fencePost',
          slotId: 'p:corner',
          post: entry.post,
          bounds: cornerPostBounds,
          scale,
        });
      }
    } else if (entry.kind === 'urbanProp') {
      const prop = entry.prop;
      const anchor = getUrbanPropAnchor(prop);
      const archetypeKey = getUrbanPropArchetypeKey(prop);
      if (!urbanPropArchetypeToSlot.has(archetypeKey)) {
        const slotId = `u:${urbanPropArchetypeToSlot.size}`;
        const bounds = computeUrbanPropSpriteBounds(prop);
        urbanPropArchetypeToSlot.set(archetypeKey, { slotId, bounds });
        jobs.push({ kind: 'urbanProp', slotId, prop, bounds, scale });
      }
      urbanPropInstances.push({ id: prop.id, archetypeKey, anchorX: anchor.x, anchorY: anchor.y });
    }
  }

  const { sheets, slots } = bakeAtlasJobs(jobs);

  const buildingSprites = new Map<string, BuildingSprite>();
  for (let i = 0; i < buildingInstances.length; i++) {
    const inst = buildingInstances[i];
    const meta = buildingArchetypeToSlot.get(inst.archetypeKey);
    if (!meta) continue;
    const slot = slots.get(meta.slotId);
    if (!slot) continue;
    buildingSprites.set(inst.id, {
      id: inst.id,
      sheet: slot.sheet,
      sheetIndex: slot.sheetIndex,
      sx: slot.sx,
      sy: slot.sy,
      sw: slot.sw,
      sh: slot.sh,
      offsetX: meta.bounds.offsetX,
      offsetY: meta.bounds.offsetY,
      worldWidth: slot.sw / scale,
      worldHeight: slot.sh / scale,
      scale,
    });
  }

  const fenceSegments = new Map<string, FenceSprite>();
  for (let i = 0; i < fenceInstances.length; i++) {
    const inst = fenceInstances[i];
    const meta = fenceArchetypeToSlot.get(inst.archetypeKey);
    if (!meta) continue;
    const slot = slots.get(meta.slotId);
    if (!slot) continue;
    fenceSegments.set(inst.id, {
      id: inst.id,
      sheet: slot.sheet,
      sheetIndex: slot.sheetIndex,
      sx: slot.sx,
      sy: slot.sy,
      sw: slot.sw,
      sh: slot.sh,
      anchorX: inst.anchorX,
      anchorY: inst.anchorY,
      offsetX: meta.bounds.offsetX,
      offsetY: meta.bounds.offsetY,
      worldWidth: slot.sw / scale,
      worldHeight: slot.sh / scale,
      scale,
    });
  }

  const cornerSlot = slots.get('p:corner');
  const cornerPost: FenceSprite | null =
    cornerSlot && cornerPostBounds
      ? {
        id: 'fence_corner_post',
        sheet: cornerSlot.sheet,
        sheetIndex: cornerSlot.sheetIndex,
        sx: cornerSlot.sx,
        sy: cornerSlot.sy,
        sw: cornerSlot.sw,
        sh: cornerSlot.sh,
        anchorX: cornerPostBounds.anchorX,
        anchorY: cornerPostBounds.anchorY,
        offsetX: cornerPostBounds.offsetX,
        offsetY: cornerPostBounds.offsetY,
        worldWidth: cornerSlot.sw / scale,
        worldHeight: cornerSlot.sh / scale,
        scale,
      }
      : null;

  const gateSlot = slots.get('p:gate');
  const gatePost: FenceSprite | null =
    gateSlot && gatePostBounds
      ? {
        id: 'fence_gate_post',
        sheet: gateSlot.sheet,
        sheetIndex: gateSlot.sheetIndex,
        sx: gateSlot.sx,
        sy: gateSlot.sy,
        sw: gateSlot.sw,
        sh: gateSlot.sh,
        anchorX: gatePostBounds.anchorX,
        anchorY: gatePostBounds.anchorY,
        offsetX: gatePostBounds.offsetX,
        offsetY: gatePostBounds.offsetY,
        worldWidth: gateSlot.sw / scale,
        worldHeight: gateSlot.sh / scale,
        scale,
      }
      : null;

  const urbanProps = new Map<string, FenceSprite>();
  for (let i = 0; i < urbanPropInstances.length; i++) {
    const inst = urbanPropInstances[i];
    const meta = urbanPropArchetypeToSlot.get(inst.archetypeKey);
    if (!meta) continue;
    const slot = slots.get(meta.slotId);
    if (!slot) continue;
    urbanProps.set(inst.id, {
      id: inst.id,
      sheet: slot.sheet,
      sheetIndex: slot.sheetIndex,
      sx: slot.sx,
      sy: slot.sy,
      sw: slot.sw,
      sh: slot.sh,
      anchorX: inst.anchorX,
      anchorY: inst.anchorY,
      offsetX: meta.bounds.offsetX,
      offsetY: meta.bounds.offsetY,
      worldWidth: slot.sw / scale,
      worldHeight: slot.sh / scale,
      scale,
    });
  }

  return {
    key,
    sheets,
    buildings: {
      key,
      sheets,
      sprites: buildingSprites,
    },
    fences: {
      sheets,
      segments: fenceSegments,
      cornerPost,
      gatePost,
    },
    urbanProps,
  };
}

/**
 * Packs all 3D building sprites into shared <= 2048x2048 Texture Atlas sheets.
 * Rebuilt only when `warehouseTier` or `footprintOnly` changes.
 */
export function buildBuildingSpriteCache(
  buildings: Building[],
  key: string,
  scale = BUILDING_SPRITE_SCALE
): BuildingSpriteCache {
  const staticScene = getStaticScene3DOrder(buildings);
  const jobs: AtlasBakeJob[] = [];
  const archetypeToSlot = new Map<string, { slotId: string; bounds: BuildingSpriteBounds }>();
  const instances: Array<{ id: string; archetypeKey: string }> = [];

  for (let i = 0; i < staticScene.length; i++) {
    const entry = staticScene[i];
    if (entry.kind !== 'building') continue;
    const archetypeKey = getBuildingSpriteArchetypeKey(entry.item.building);
    if (!archetypeToSlot.has(archetypeKey)) {
      const slotId = `b:${archetypeToSlot.size}`;
      const bounds = computeCenteredBuildingSpriteBounds(
        entry.item.prism,
        entry.item.anchorX,
        entry.item.anchorY,
        BUILDING_SPRITE_PAD
      );
      archetypeToSlot.set(archetypeKey, { slotId, bounds });
      jobs.push({ kind: 'building', slotId, item: entry.item, bounds, scale });
    }
    instances.push({ id: entry.id, archetypeKey });
  }

  const { sheets, slots } = bakeAtlasJobs(jobs);
  const sprites = new Map<string, BuildingSprite>();
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const meta = archetypeToSlot.get(inst.archetypeKey);
    if (!meta) continue;
    const slot = slots.get(meta.slotId);
    if (!slot) continue;
    sprites.set(inst.id, {
      id: inst.id,
      sheet: slot.sheet,
      sheetIndex: slot.sheetIndex,
      sx: slot.sx,
      sy: slot.sy,
      sw: slot.sw,
      sh: slot.sh,
      offsetX: meta.bounds.offsetX,
      offsetY: meta.bounds.offsetY,
      worldWidth: slot.sw / scale,
      worldHeight: slot.sh / scale,
      scale,
    });
  }

  return { key, sheets, sprites };
}

/**
 * Packs all residential yard fence segments and post archetypes into shared <= 2048x2048
 * Texture Atlas sheets for fast single-drawImage blitting.
 */
export function buildFenceSpriteCache(
  buildings: Building[],
  scale = FENCE_SPRITE_SCALE
): FenceSpriteCache {
  const staticScene = getStaticScene3DOrder(buildings);
  const jobs: AtlasBakeJob[] = [];
  const archetypeToSlot = new Map<string, { slotId: string; bounds: FenceSpriteAnchorBounds }>();
  const instances: Array<{
    id: string;
    archetypeKey: string;
    anchorX: number;
    anchorY: number;
  }> = [];

  let cornerPostBounds: FenceSpriteAnchorBounds | null = null;
  let gatePostBounds: FenceSpriteAnchorBounds | null = null;

  for (let i = 0; i < staticScene.length; i++) {
    const entry = staticScene[i];
    if (entry.kind === 'fenceSegment') {
      const seg = entry.segment;
      const anchorX = (seg.prism.bLeft.x + seg.prism.bRight.x) * 0.5;
      const anchorY = (seg.prism.bBack.y + seg.prism.bFront.y) * 0.5;
      const archetypeKey = getFenceSegmentArchetypeKey(seg.prism, seg.pickets);
      if (!archetypeToSlot.has(archetypeKey)) {
        const slotId = `f:${archetypeToSlot.size}`;
        const bounds = computeCenteredFenceSpriteBounds(seg.prism, FENCE_SPRITE_PAD);
        archetypeToSlot.set(archetypeKey, { slotId, bounds });
        jobs.push({ kind: 'fenceSegment', slotId, segment: seg, bounds, scale });
      }
      instances.push({ id: entry.id, archetypeKey, anchorX, anchorY });
    } else if (entry.kind === 'fencePost') {
      if (entry.post.isGatePost) {
        if (!gatePostBounds) {
          gatePostBounds = computeCenteredFenceSpriteBounds(entry.post.prism, FENCE_SPRITE_PAD);
          jobs.push({
            kind: 'fencePost',
            slotId: 'p:gate',
            post: entry.post,
            bounds: gatePostBounds,
            scale,
          });
        }
      } else if (!cornerPostBounds) {
        cornerPostBounds = computeCenteredFenceSpriteBounds(entry.post.prism, FENCE_SPRITE_PAD);
        jobs.push({
          kind: 'fencePost',
          slotId: 'p:corner',
          post: entry.post,
          bounds: cornerPostBounds,
          scale,
        });
      }
    }
  }

  const { sheets, slots } = bakeAtlasJobs(jobs);
  const segments = new Map<string, FenceSprite>();
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const meta = archetypeToSlot.get(inst.archetypeKey);
    if (!meta) continue;
    const slot = slots.get(meta.slotId);
    if (!slot) continue;
    segments.set(inst.id, {
      id: inst.id,
      sheet: slot.sheet,
      sheetIndex: slot.sheetIndex,
      sx: slot.sx,
      sy: slot.sy,
      sw: slot.sw,
      sh: slot.sh,
      anchorX: inst.anchorX,
      anchorY: inst.anchorY,
      offsetX: meta.bounds.offsetX,
      offsetY: meta.bounds.offsetY,
      worldWidth: slot.sw / scale,
      worldHeight: slot.sh / scale,
      scale,
    });
  }

  const cornerSlot = slots.get('p:corner');
  const cornerPost: FenceSprite | null =
    cornerSlot && cornerPostBounds
      ? {
        id: 'fence_corner_post',
        sheet: cornerSlot.sheet,
        sheetIndex: cornerSlot.sheetIndex,
        sx: cornerSlot.sx,
        sy: cornerSlot.sy,
        sw: cornerSlot.sw,
        sh: cornerSlot.sh,
        anchorX: cornerPostBounds.anchorX,
        anchorY: cornerPostBounds.anchorY,
        offsetX: cornerPostBounds.offsetX,
        offsetY: cornerPostBounds.offsetY,
        worldWidth: cornerSlot.sw / scale,
        worldHeight: cornerSlot.sh / scale,
        scale,
      }
      : null;

  const gateSlot = slots.get('p:gate');
  const gatePost: FenceSprite | null =
    gateSlot && gatePostBounds
      ? {
        id: 'fence_gate_post',
        sheet: gateSlot.sheet,
        sheetIndex: gateSlot.sheetIndex,
        sx: gateSlot.sx,
        sy: gateSlot.sy,
        sw: gateSlot.sw,
        sh: gateSlot.sh,
        anchorX: gatePostBounds.anchorX,
        anchorY: gatePostBounds.anchorY,
        offsetX: gatePostBounds.offsetX,
        offsetY: gatePostBounds.offsetY,
        worldWidth: gateSlot.sw / scale,
        worldHeight: gateSlot.sh / scale,
        scale,
      }
      : null;

  return { sheets, segments, cornerPost, gatePost };
}

const VISIBLE_BOUNDS_GRID_PX = 16;
const STATIC_SCENE_3D_TILE_CULL_PAD = 96;
const STATIC_SCENE_3D_TILE_PAD_PX = 2;
const ENTITY_OCCLUDER_MARGIN_X = 28;
const ENTITY_OCCLUDER_MARGIN_TOP = 48;
const ENTITY_OCCLUDER_MARGIN_BOTTOM = 24;

let cachedVisibleBuildingsRef: Building[] | null = null;
let cachedVisibleHasBounds = false;
let cachedVisibleMinX = 0;
let cachedVisibleMaxX = 0;
let cachedVisibleMinY = 0;
let cachedVisibleMaxY = 0;
let cachedVisibleItems: StaticScene3DItem[] = [];

function getVisibleStaticSceneItems(
  buildings: Building[],
  viewBounds?: WorldViewBounds
): StaticScene3DItem[] {
  const hasBounds = Boolean(viewBounds);
  const qMinX = viewBounds
    ? Math.floor(viewBounds.minX / VISIBLE_BOUNDS_GRID_PX) * VISIBLE_BOUNDS_GRID_PX
    : 0;
  const qMaxX = viewBounds
    ? Math.ceil(viewBounds.maxX / VISIBLE_BOUNDS_GRID_PX) * VISIBLE_BOUNDS_GRID_PX
    : 0;
  const qMinY = viewBounds
    ? Math.floor(viewBounds.minY / VISIBLE_BOUNDS_GRID_PX) * VISIBLE_BOUNDS_GRID_PX
    : 0;
  const qMaxY = viewBounds
    ? Math.ceil(viewBounds.maxY / VISIBLE_BOUNDS_GRID_PX) * VISIBLE_BOUNDS_GRID_PX
    : 0;

  if (
    cachedVisibleBuildingsRef === buildings &&
    cachedVisibleHasBounds === hasBounds &&
    (!hasBounds ||
      (cachedVisibleMinX === qMinX &&
        cachedVisibleMaxX === qMaxX &&
        cachedVisibleMinY === qMinY &&
        cachedVisibleMaxY === qMaxY))
  ) {
    return cachedVisibleItems;
  }

  const staticScene = getStaticScene3DOrder(buildings);
  const visible: StaticScene3DItem[] = [];
  for (let i = 0; i < staticScene.length; i++) {
    const entry = staticScene[i];
    if (
      hasBounds &&
      (entry.maxX < qMinX || entry.minX > qMaxX || entry.maxY < qMinY || entry.minY > qMaxY)
    ) {
      continue;
    }
    visible.push(entry);
  }

  cachedVisibleBuildingsRef = buildings;
  cachedVisibleHasBounds = hasBounds;
  cachedVisibleMinX = qMinX;
  cachedVisibleMaxX = qMaxX;
  cachedVisibleMinY = qMinY;
  cachedVisibleMaxY = qMaxY;
  cachedVisibleItems = visible;
  return visible;
}

function drawBuildingSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  p: BuildingPrismPoints,
  isSelected: boolean,
  invScale: number
) {
  ctx.fillStyle = isSelected ? 'rgba(251, 191, 36, 0.24)' : 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.tFront.x, p.tFront.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(p.tBack.x, p.tBack.y);
  ctx.lineTo(p.tRight.x, p.tRight.y);
  ctx.lineTo(p.bRight.x, p.bRight.y);
  ctx.lineTo(p.bFront.x, p.bFront.y);
  ctx.lineTo(p.bLeft.x, p.bLeft.y);
  ctx.lineTo(p.tLeft.x, p.tLeft.y);
  ctx.closePath();
  ctx.lineWidth = (isSelected ? 3.2 : 2.0) * invScale;
  ctx.strokeStyle = isSelected ? '#fbbf24' : 'rgba(248, 250, 252, 0.85)';
  ctx.stroke();
}

function drawStaticSceneEntry(
  ctx: CanvasRenderingContext2D,
  staticEntry: StaticScene3DItem,
  spriteMap: Map<string, BuildingSprite> | undefined,
  fenceSegmentMap: Map<string, FenceSprite> | undefined,
  fenceSpriteCache: FenceSpriteCache | null | undefined,
  urbanPropSpriteMap: Map<string, FenceSprite> | null | undefined,
  invScale: number,
  viewBounds?: WorldViewBounds
) {
  if (staticEntry.kind === 'fenceSegment') {
    const segSprite = fenceSegmentMap?.get(staticEntry.id);
    if (segSprite) {
      const drawX = segSprite.anchorX + segSprite.offsetX;
      const drawY = segSprite.anchorY + segSprite.offsetY;
      if (
        !viewBounds ||
        (drawX + segSprite.worldWidth >= viewBounds.minX &&
          drawX <= viewBounds.maxX &&
          drawY + segSprite.worldHeight >= viewBounds.minY &&
          drawY <= viewBounds.maxY)
      ) {
        ctx.drawImage(
          segSprite.sheet,
          segSprite.sx,
          segSprite.sy,
          segSprite.sw,
          segSprite.sh,
          drawX,
          drawY,
          segSprite.worldWidth,
          segSprite.worldHeight
        );
      }
    } else {
      drawFenceSegment3D(ctx, staticEntry.segment, invScale);
    }
    return;
  }

  if (staticEntry.kind === 'fencePost') {
    const post = staticEntry.post;
    const postSprite = fenceSpriteCache
      ? post.isGatePost
        ? fenceSpriteCache.gatePost
        : fenceSpriteCache.cornerPost
      : null;
    if (postSprite) {
      const postAnchorX = (post.prism.bLeft.x + post.prism.bRight.x) * 0.5;
      const postAnchorY = (post.prism.bBack.y + post.prism.bFront.y) * 0.5;
      const drawX = postAnchorX + postSprite.offsetX;
      const drawY = postAnchorY + postSprite.offsetY;
      if (
        !viewBounds ||
        (drawX + postSprite.worldWidth >= viewBounds.minX &&
          drawX <= viewBounds.maxX &&
          drawY + postSprite.worldHeight >= viewBounds.minY &&
          drawY <= viewBounds.maxY)
      ) {
        ctx.drawImage(
          postSprite.sheet,
          postSprite.sx,
          postSprite.sy,
          postSprite.sw,
          postSprite.sh,
          drawX,
          drawY,
          postSprite.worldWidth,
          postSprite.worldHeight
        );
      }
    } else {
      drawFencePost3D(ctx, post, invScale);
    }
    return;
  }

  if (staticEntry.kind === 'urbanProp') {
    const propSprite = urbanPropSpriteMap?.get(staticEntry.prop.id);
    if (propSprite) {
      const drawX = propSprite.anchorX + propSprite.offsetX;
      const drawY = propSprite.anchorY + propSprite.offsetY;
      if (
        !viewBounds ||
        (drawX + propSprite.worldWidth >= viewBounds.minX &&
          drawX <= viewBounds.maxX &&
          drawY + propSprite.worldHeight >= viewBounds.minY &&
          drawY <= viewBounds.maxY)
      ) {
        ctx.drawImage(
          propSprite.sheet,
          propSprite.sx,
          propSprite.sy,
          propSprite.sw,
          propSprite.sh,
          drawX,
          drawY,
          propSprite.worldWidth,
          propSprite.worldHeight
        );
      }
    } else {
      drawUrbanProp3D(ctx, staticEntry.prop, invScale);
    }
    return;
  }

  const { building: b, prism: p, anchorX, anchorY } = staticEntry.item;
  const sprite = spriteMap?.get(b.id);
  if (sprite) {
    const drawX = anchorX + sprite.offsetX;
    const drawY = anchorY + sprite.offsetY;
    if (
      !viewBounds ||
      (drawX + sprite.worldWidth >= viewBounds.minX &&
        drawX <= viewBounds.maxX &&
        drawY + sprite.worldHeight >= viewBounds.minY &&
        drawY <= viewBounds.maxY)
    ) {
      ctx.drawImage(
        sprite.sheet,
        sprite.sx,
        sprite.sy,
        sprite.sw,
        sprite.sh,
        drawX,
        drawY,
        sprite.worldWidth,
        sprite.worldHeight
      );
    }
  } else {
    drawBuilding3DVector(ctx, b, p, invScale);
  }
}

export function isIsoBoxBehind(
  a: { uMin: number; uMax: number; vMin: number; vMax: number },
  b: { uMin: number; uMax: number; vMin: number; vMax: number },
  eps = 1e-3
): boolean {
  const aBehindB = a.uMax <= b.uMin + eps || a.vMin >= b.vMax - eps;
  const bBehindA = b.uMax <= a.uMin + eps || b.vMin >= a.vMax - eps;
  if (aBehindB && !bBehindA) return true;
  if (bBehindA && !aBehindB) return false;
  if (!aBehindB && !bBehindA) {
    const aDepth = a.uMin + a.uMax - (a.vMin + a.vMax);
    const bDepth = b.uMin + b.uMax - (b.vMin + b.vMax);
    return bDepth > aDepth + eps;
  }
  return false;
}

/**
 * Explicitly releases tile canvas backing stores for the baked static 3D scene buffer
 * to prevent GPU/RAM memory leaks on mobile when upgrading Base or toggling footprint mode.
 */
export function disposeStaticScene3DBuffer(buffer: StaticScene3DBuffer | null): void {
  if (!buffer) return;
  for (let i = 0; i < buffer.tiles.length; i++) {
    const c = buffer.tiles[i].canvas;
    c.width = 0;
    c.height = 0;
  }
}

/**
 * Bakes the entire static 3D scene layer (Pass 1 vector cast shadows + all static 3D buildings,
 * fences, trees, benches, lamps, stalls and urban props from `SceneSpriteAtlas`) once into a
 * non-overlapping grid of transparent tile canvases (`<= 1024x1024 px` each).
 * Each tile renders with a `±96 px` world culling margin so tall roofs and tree crowns spanning
 * tile boundaries are never clipped, while exact non-overlapping destination rects prevent any
 * double-blending seams across translucent shadows.
 */
export function buildStaticScene3DBuffer(
  buildings: Building[],
  atlas: SceneSpriteAtlas | null,
  key: string,
  options?: StaticScene3DBufferOptions,
  existingBuffer?: StaticScene3DBuffer | null
): StaticScene3DBuffer {
  const scale = options?.scale ?? STATIC_GROUND_BUFFER_SCALE;
  const tilePixelSize = options?.tilePixelSize ?? STATIC_GROUND_TILE_PIXEL_SIZE;
  const padPx = STATIC_SCENE_3D_TILE_PAD_PX;
  const staticEntities = options?.staticEntities ?? [];
  const rawStep = Math.floor(tilePixelSize / scale);
  // Align step so tile pixel sizes are exact integers at 1.25x, 1.5x, 1.75x and 2.0x (no sub-pixel seams)
  const stepAlign =
    Math.abs(scale - 1.5) < 1e-6
      ? 2
      : Math.abs(scale - 1.75) < 1e-6
        ? 4
        : Math.abs(scale - 1.25) < 1e-6
          ? 4
          : 1;
  const tileWorldStep = Math.max(64, Math.floor(rawStep / stepAlign) * stepAlign);

  const cols = Math.ceil(MAP_WIDTH / tileWorldStep);
  const rows = Math.ceil(MAP_HEIGHT / tileWorldStep);

  const canReuseTiles =
    existingBuffer != null &&
    existingBuffer.cols === cols &&
    existingBuffer.rows === rows &&
    existingBuffer.scale === scale &&
    existingBuffer.tilePixelSize === tilePixelSize &&
    existingBuffer.padPx === padPx &&
    existingBuffer.tiles.length === cols * rows;

  if (existingBuffer && !canReuseTiles) {
    disposeStaticScene3DBuffer(existingBuffer);
  }

  const tiles: StaticGroundTile[] = new Array(cols * rows);
  const buildingSprites = atlas?.buildings ?? null;
  const fenceSprites = atlas?.fences ?? null;
  const urbanPropSprites = atlas?.urbanProps ?? null;

  for (let row = 0; row < rows; row++) {
    const worldY = row * tileWorldStep;
    const worldEndY = Math.min(MAP_HEIGHT, worldY + tileWorldStep);
    const worldHeight = worldEndY - worldY;
    const pixelHeight = Math.max(1, Math.round(worldHeight * scale));
    const canvasHeight = pixelHeight + padPx * 2;

    for (let col = 0; col < cols; col++) {
      const worldX = col * tileWorldStep;
      const worldEndX = Math.min(MAP_WIDTH, worldX + tileWorldStep);
      const worldWidth = worldEndX - worldX;
      const pixelWidth = Math.max(1, Math.round(worldWidth * scale));
      const canvasWidth = pixelWidth + padPx * 2;

      const idx = row * cols + col;
      const canvas = canReuseTiles
        ? existingBuffer!.tiles[idx].canvas
        : document.createElement('canvas');

      if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
      }

      const tCtx = canvas.getContext('2d');
      if (tCtx) {
        tCtx.save();
        tCtx.setTransform(1, 0, 0, 1, 0, 0);
        tCtx.clearRect(0, 0, canvasWidth, canvasHeight);
        // Offset by +padPx so the outer 2px border holds real neighboring tile pixels (bilinear bleed guard)
        tCtx.setTransform(scale, 0, 0, scale, -worldX * scale + padPx, -worldY * scale + padPx);
        tCtx.imageSmoothingEnabled = true;

        const paddedTileBounds: WorldViewBounds = {
          minX: worldX - STATIC_SCENE_3D_TILE_CULL_PAD,
          maxX: worldEndX + STATIC_SCENE_3D_TILE_CULL_PAD,
          minY: worldY - STATIC_SCENE_3D_TILE_CULL_PAD,
          maxY: worldEndY + STATIC_SCENE_3D_TILE_CULL_PAD,
        };

        let tileStaticEntities: DepthSortedEntity[] = [];
        if (staticEntities.length > 0) {
          for (let i = 0; i < staticEntities.length; i++) {
            const entity = staticEntities[i];
            const eMinX = ISO_ORIGIN_X + entity.uMin + entity.vMin - ENTITY_OCCLUDER_MARGIN_X;
            const eMaxX = ISO_ORIGIN_X + entity.uMax + entity.vMax + ENTITY_OCCLUDER_MARGIN_X;
            const eMinY =
              ISO_ORIGIN_Y + (entity.uMin - entity.vMax) * 0.5 - ENTITY_OCCLUDER_MARGIN_TOP;
            const eMaxY =
              ISO_ORIGIN_Y + (entity.uMax - entity.vMin) * 0.5 + ENTITY_OCCLUDER_MARGIN_BOTTOM;
            if (
              eMaxX < paddedTileBounds.minX ||
              eMinX > paddedTileBounds.maxX ||
              eMaxY < paddedTileBounds.minY ||
              eMinY > paddedTileBounds.maxY
            ) {
              continue;
            }
            tileStaticEntities.push(entity);
          }
        }

        renderBuildings3D(
          tCtx,
          buildings,
          null,
          null,
          1.0,
          paddedTileBounds,
          tileStaticEntities,
          buildingSprites,
          fenceSprites,
          urbanPropSprites
        );

        tCtx.restore();
      }

      tiles[idx] = {
        col,
        row,
        canvas,
        worldX,
        worldY,
        worldWidth,
        worldHeight,
      };
    }
  }

  return {
    key,
    tiles,
    cols,
    rows,
    tileWorldStep,
    tilePixelSize,
    padPx,
    scale,
    worldWidth: MAP_WIDTH,
    worldHeight: MAP_HEIGHT,
  };
}

/**
 * Ultra-fast 3D frame renderer backed by the pre-baked `StaticScene3DBuffer` tile grid:
 * 1. Blits only the 2–6 camera-visible static 3D scene tiles snapped to exact integer screen pixels
 *    with 2px pixel-bleed source cropping (zero hairline tile seams and zero Pass 1 shadow work per frame).
 * 2. Draws visible dynamic entities (couriers, parked vans, bike rack) back-to-front.
 * 3. For each dynamic entity, locally overdraws ONLY the 1–10 static sprites from `SceneSpriteAtlas`
 *    that overlap the entity's screen AABB (`±24 px` + height margin) and stand in front of it in
 *    isometric depth, clipped tightly to the entity box for 100% faithful 3D occlusion.
 */
export function renderBuildings3DFromTileBuffer(
  ctx: CanvasRenderingContext2D,
  sceneBuffer: StaticScene3DBuffer | null,
  buildings: Building[],
  selectedId: string | null,
  hoveredId: string | null,
  zoom: number,
  viewBounds: WorldViewBounds,
  entities: DepthSortedEntity[] = [],
  spriteCache?: BuildingSpriteCache | null,
  fenceSpriteCache?: FenceSpriteCache | null,
  urbanPropSpriteMap?: Map<string, FenceSprite> | null,
  skipStaticTileBlit = false
) {
  // 1. Blit only visible pre-baked static 3D tiles (typically 2–6 drawImage calls total).
  //    Skipped when PixiJS WebGL renders the static 3D scene on the underlying GPU canvas.
  if (sceneBuffer && !skipStaticTileBlit) {
    const clampedMinX = Math.max(0, viewBounds.minX);
    const clampedMaxX = Math.min(sceneBuffer.worldWidth, viewBounds.maxX);
    const clampedMinY = Math.max(0, viewBounds.minY);
    const clampedMaxY = Math.min(sceneBuffer.worldHeight, viewBounds.maxY);

    // Snap shared edges to identical integer screen pixels and sample inside the 2px bleed border
    // so bilinear GPU filtering never pulls transparent (0,0,0,0) edge texels.
    if (clampedMaxX > clampedMinX && clampedMaxY > clampedMinY) {
      const colStart = Math.max(0, Math.floor(clampedMinX / sceneBuffer.tileWorldStep));
      const colEnd = Math.min(
        sceneBuffer.cols - 1,
        Math.floor((clampedMaxX - 1e-6) / sceneBuffer.tileWorldStep)
      );
      const rowStart = Math.max(0, Math.floor(clampedMinY / sceneBuffer.tileWorldStep));
      const rowEnd = Math.min(
        sceneBuffer.rows - 1,
        Math.floor((clampedMaxY - 1e-6) / sceneBuffer.tileWorldStep)
      );

      const padPx = sceneBuffer.padPx ?? 0;
      const m = ctx.getTransform();
      const a = m.a;
      const d = m.d;
      const e = m.e;
      const f = m.f;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let row = rowStart; row <= rowEnd; row++) {
        for (let col = colStart; col <= colEnd; col++) {
          const tile = sceneBuffer.tiles[row * sceneBuffer.cols + col];
          if (!tile) continue;
          const sw = tile.canvas.width - padPx * 2;
          const sh = tile.canvas.height - padPx * 2;
          if (sw <= 0 || sh <= 0) continue;
          const dx0 = Math.round(tile.worldX * a + e);
          const dy0 = Math.round(tile.worldY * d + f);
          const dx1 = Math.round((tile.worldX + tile.worldWidth) * a + e);
          const dy1 = Math.round((tile.worldY + tile.worldHeight) * d + f);
          const dw = dx1 - dx0;
          const dh = dy1 - dy0;
          if (dw <= 0 || dh <= 0) continue;
          ctx.drawImage(tile.canvas, padPx, padPx, sw, sh, dx0, dy0, dw, dh);
        }
      }
      ctx.restore();
    }
  }

  const invScale = 1 / Math.sqrt(zoom);

  // 2. Filter visible dynamic entities and sort them back-to-front by isometric depth
  if (entities.length > 0) {
    const visibleEntityBoxes: Array<{
      entity: DepthSortedEntity;
      depth: number;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }> = [];

    let unionMinX = Infinity;
    let unionMaxX = -Infinity;
    let unionMinY = Infinity;
    let unionMaxY = -Infinity;

    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      const minX = ISO_ORIGIN_X + entity.uMin + entity.vMin - ENTITY_OCCLUDER_MARGIN_X;
      const maxX = ISO_ORIGIN_X + entity.uMax + entity.vMax + ENTITY_OCCLUDER_MARGIN_X;
      const minY =
        ISO_ORIGIN_Y + (entity.uMin - entity.vMax) * 0.5 - ENTITY_OCCLUDER_MARGIN_TOP;
      const maxY =
        ISO_ORIGIN_Y + (entity.uMax - entity.vMin) * 0.5 + ENTITY_OCCLUDER_MARGIN_BOTTOM;

      if (
        maxX < viewBounds.minX ||
        minX > viewBounds.maxX ||
        maxY < viewBounds.minY ||
        minY > viewBounds.maxY
      ) {
        continue;
      }

      if (minX < unionMinX) unionMinX = minX;
      if (maxX > unionMaxX) unionMaxX = maxX;
      if (minY < unionMinY) unionMinY = minY;
      if (maxY > unionMaxY) unionMaxY = maxY;

      visibleEntityBoxes.push({
        entity,
        depth: entity.uMin + entity.uMax - (entity.vMin + entity.vMax),
        minX,
        maxX,
        minY,
        maxY,
      });
    }

    if (visibleEntityBoxes.length > 1) {
      visibleEntityBoxes.sort((a, b) => a.depth - b.depth);
    }

    if (visibleEntityBoxes.length > 0) {
      // Single linear pass over cached visible static items to collect only those near any entity
      const visible = getVisibleStaticSceneItems(buildings, viewBounds);
      const nearbyStatic: Array<{ index: number; item: StaticScene3DItem }> = [];
      for (let i = 0; i < visible.length; i++) {
        const item = visible[i];
        if (
          item.maxX < unionMinX ||
          item.minX > unionMaxX ||
          item.maxY < unionMinY ||
          item.minY > unionMaxY
        ) {
          continue;
        }
        nearbyStatic.push({ index: i, item });
      }

      const spriteMap = spriteCache?.sprites;
      const fenceSegmentMap = fenceSpriteCache?.segments;
      const occluderIndexSet = new Set<number>();

      // 3. Draw each dynamic entity back-to-front and locally overdraw only occluding sprites in front of it
      for (let ei = 0; ei < visibleEntityBoxes.length; ei++) {
        const eBox = visibleEntityBoxes[ei];
        eBox.entity.draw(ctx);

        if (nearbyStatic.length === 0) continue;

        occluderIndexSet.clear();
        const entityOccluders: StaticScene3DItem[] = [];

        for (let ni = 0; ni < nearbyStatic.length; ni++) {
          const { index, item } = nearbyStatic[ni];
          if (
            item.maxX < eBox.minX ||
            item.minX > eBox.maxX ||
            item.maxY < eBox.minY ||
            item.minY > eBox.maxY
          ) {
            continue;
          }

          let shouldOverdraw = isIsoBoxBehind(eBox.entity, item);
          if (!shouldOverdraw && entityOccluders.length > 0) {
            for (let oi = 0; oi < entityOccluders.length; oi++) {
              if (isIsoBoxBehind(entityOccluders[oi], item)) {
                shouldOverdraw = true;
                break;
              }
            }
          }

          if (shouldOverdraw && !occluderIndexSet.has(index)) {
            occluderIndexSet.add(index);
            entityOccluders.push(item);
          }
        }

        if (entityOccluders.length > 0) {
          const m = ctx.getTransform();
          const scaleX = m.a || 1;
          const scaleY = m.d || 1;
          const sx0 = Math.floor(eBox.minX * scaleX + m.e);
          const sy0 = Math.floor(eBox.minY * scaleY + m.f);
          const sx1 = Math.ceil(eBox.maxX * scaleX + m.e);
          const sy1 = Math.ceil(eBox.maxY * scaleY + m.f);
          const clipX = (sx0 - m.e) / scaleX;
          const clipY = (sy0 - m.f) / scaleY;
          const clipW = (sx1 - sx0) / scaleX;
          const clipH = (sy1 - sy0) / scaleY;

          ctx.save();
          ctx.beginPath();
          ctx.rect(clipX, clipY, clipW, clipH);
          ctx.clip();
          for (let oi = 0; oi < entityOccluders.length; oi++) {
            drawStaticSceneEntry(
              ctx,
              entityOccluders[oi],
              spriteMap,
              fenceSegmentMap,
              fenceSpriteCache,
              urbanPropSpriteMap,
              invScale,
              viewBounds
            );
          }
          ctx.restore();
        }
      }
    }
  }

  // Optional selection / hover roof highlight when active
  if (selectedId || hoveredId) {
    const visible = getVisibleStaticSceneItems(buildings, viewBounds);
    ctx.save();
    ctx.lineJoin = 'round';
    for (let i = 0; i < visible.length; i++) {
      const entry = visible[i];
      if (entry.kind !== 'building') continue;
      const b = entry.item.building;
      if (b.id === selectedId || b.id === hoveredId) {
        drawBuildingSelectionOverlay(ctx, entry.item.prism, b.id === selectedId, invScale);
      }
    }
    ctx.restore();
  }
}

/**
 * Draws all buildings and 3D wooden yard fences in exact Painter's Algorithm back-to-front
 * order using the pre-sorted static scene cache and per-building / per-fence cached sprites,
 * dynamically interleaving only moving/interactive entities (bike rack, parked vans, courier) per frame.
 */
export function renderBuildings3D(
  ctx: CanvasRenderingContext2D,
  buildings: Building[],
  selectedId: string | null,
  hoveredId: string | null,
  zoom: number,
  viewBounds?: WorldViewBounds,
  entities: DepthSortedEntity[] = [],
  spriteCache?: BuildingSpriteCache | null,
  fenceSpriteCache?: FenceSpriteCache | null,
  urbanPropSpriteMap?: Map<string, FenceSprite> | null
) {
  const invScale = 1 / Math.sqrt(zoom);
  const visible = getVisibleStaticSceneItems(buildings, viewBounds);

  ctx.save();
  ctx.lineJoin = 'round';

  // Pass 1: Soft grounded cast shadows (strictly below all buildings, fences & vehicles)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.19)';
  ctx.beginPath();
  for (let i = 0; i < visible.length; i++) {
    const entry = visible[i];
    if (entry.kind === 'urbanProp') continue;
    const p =
      entry.kind === 'building'
        ? entry.item.prism
        : entry.kind === 'fenceSegment'
          ? entry.segment.prism
          : entry.post.prism;
    const sx =
      entry.kind === 'building'
        ? entry.item.sx
        : entry.kind === 'fenceSegment'
          ? entry.segment.sx
          : entry.post.sx;
    const sy =
      entry.kind === 'building'
        ? entry.item.sy
        : entry.kind === 'fenceSegment'
          ? entry.segment.sy
          : entry.post.sy;

    ctx.moveTo(p.bBack.x, p.bBack.y);
    ctx.lineTo(p.bBack.x + sx, p.bBack.y - sy);
    ctx.lineTo(p.bRight.x + sx, p.bRight.y - sy);
    ctx.lineTo(p.bFront.x + sx * 0.72, p.bFront.y - sy);
    ctx.lineTo(p.bFront.x, p.bFront.y);
    ctx.closePath();
  }
  ctx.fill();

  // Pass 2: Interleave ONLY dynamic entities (bike rack, courier) into the already-sorted
  // visible static list (buildings + 3D wooden yard fence panels & posts)
  const orderedScene = mergeEntitiesIntoBackToFrontOrder(visible, entities);
  const spriteMap = spriteCache?.sprites;
  const fenceSegmentMap = fenceSpriteCache?.segments;

  for (let i = 0; i < orderedScene.length; i++) {
    const sceneEntry = orderedScene[i];
    if (sceneEntry.kind === 'entity') {
      sceneEntry.entity.draw(ctx);
      continue;
    }

    const staticEntry = sceneEntry.item;
    drawStaticSceneEntry(
      ctx,
      staticEntry,
      spriteMap,
      fenceSegmentMap,
      fenceSpriteCache,
      urbanPropSpriteMap,
      invScale,
      viewBounds
    );

    if (staticEntry.kind === 'building') {
      const { building: b, prism: p } = staticEntry.item;
      const isSelected = b.id === selectedId;
      const isHovered = b.id === hoveredId;
      if (isSelected || isHovered) {
        drawBuildingSelectionOverlay(ctx, p, isSelected, invScale);
      }
    }
  }

  ctx.restore();
}
