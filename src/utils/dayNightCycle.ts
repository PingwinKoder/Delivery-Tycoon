export interface DayNightLightingState {
  /** Minute within the 24h cycle [0, 1440) */
  minuteInDay: number;
  /** Ambient multiply tint color for the screen lightmap (0xffffff at midday, ~0x28385e at night) */
  ambientTintHex: number;
  /** Ambient tint color for 3D buildings & props (0xffffff by day -> 0x46587e at night for readability) */
  buildingAmbientTintHex: number;
  /** Normalized RGB components [0..1] of ambientTintHex for zero-alloc WebGL clearColor */
  ambientR: number;
  ambientG: number;
  ambientB: number;
  /** Shadow projection offset X per unit of object height (positive = right, negative = left) */
  shadowDx: number;
  /** Shadow projection offset Y per unit of object height (positive = down) */
  shadowDy: number;
  /** Shadow opacity (0.20–0.24 daytime sun, 0.11–0.13 nighttime moon, smoothly faded at transitions) */
  shadowAlpha: number;
  /** Smooth 0..1 intensity for street lamps, park lamps, Base lights, QuickBoxes & headlights */
  nightLightsIntensity: number;
  /** Smooth 0..1 intensity for warm illuminated residential/commercial building windows */
  warmWindowAlpha: number;
  /** True when full midday lighting applies and the lightmap pass can be skipped completely */
  isFullDaylight: boolean;
}

const MINUTES_PER_DAY = 1440;

interface AmbientKeyframe {
  minute: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Smooth 24-hour ambient tint palette designed for `multiply` lightmapping:
 *  - 05:30–07:30 Dawn (cool navy -> lavender twilight -> warm peach-gold sunrise -> crisp morning)
 *  - 07:30–18:30 Day  (clean neutral white 0xffffff)
 *  - 18:30–20:45 Dusk (golden-orange sunset -> twilight indigo -> readable night navy)
 *  - 20:45–05:30 Night (~0x28385e: dark enough for glowing lamps/headlights while keeping roads readable)
 */
const AMBIENT_KEYFRAMES: readonly AmbientKeyframe[] = [
  { minute: 0, r: 0x28, g: 0x38, b: 0x5e },
  { minute: 330, r: 0x28, g: 0x38, b: 0x5e }, // 05:30 — night ends, dawn begins
  { minute: 375, r: 0x7c, g: 0x6c, b: 0x92 }, // 06:15 — cool pre-dawn lavender
  { minute: 410, r: 0xf4, g: 0xb8, b: 0x8e }, // 06:50 — warm peach-gold sunrise
  { minute: 450, r: 0xff, g: 0xf6, b: 0xea }, // 07:30 — bright crisp morning
  { minute: 510, r: 0xff, g: 0xff, b: 0xff }, // 08:30 — full neutral daylight
  { minute: 1065, r: 0xff, g: 0xff, b: 0xff }, // 17:45 — full neutral daylight
  { minute: 1110, r: 0xff, g: 0xf2, b: 0xde }, // 18:30 — warm late afternoon
  { minute: 1160, r: 0xff, g: 0xbd, b: 0x82 }, // 19:20 — warm golden-orange sunset
  { minute: 1205, r: 0x6d, g: 0x59, b: 0x88 }, // 20:05 — evening twilight
  { minute: 1245, r: 0x28, g: 0x38, b: 0x5e }, // 20:45 — full readable night
  { minute: 1440, r: 0x28, g: 0x38, b: 0x5e }, // 24:00 — seamless wrap to 00:00
];

/**
 * Slightly brighter ambient tint curve for 3D buildings, roofs, brickwork & props
 * (0xffffff midday -> 0x46587e night) so architectural silhouettes remain crisp after dark.
 */
const BUILDING_AMBIENT_KEYFRAMES: readonly AmbientKeyframe[] = [
  { minute: 0, r: 0x46, g: 0x58, b: 0x7e },
  { minute: 330, r: 0x46, g: 0x58, b: 0x7e }, // 05:30 — night ends, dawn begins
  { minute: 375, r: 0x8e, g: 0x80, b: 0xa4 }, // 06:15 — cool pre-dawn lavender
  { minute: 410, r: 0xf6, g: 0xc6, b: 0xa2 }, // 06:50 — warm peach-gold sunrise
  { minute: 450, r: 0xff, g: 0xf7, b: 0xee }, // 07:30 — bright crisp morning
  { minute: 510, r: 0xff, g: 0xff, b: 0xff }, // 08:30 — full neutral daylight
  { minute: 1065, r: 0xff, g: 0xff, b: 0xff }, // 17:45 — full neutral daylight
  { minute: 1110, r: 0xff, g: 0xf4, b: 0xe4 }, // 18:30 — warm late afternoon
  { minute: 1160, r: 0xff, g: 0xc8, b: 0x94 }, // 19:20 — warm golden-orange sunset
  { minute: 1205, r: 0x7f, g: 0x6f, b: 0x9c }, // 20:05 — evening twilight
  { minute: 1245, r: 0x46, g: 0x58, b: 0x7e }, // 20:45 — full readable night for 3D structures
  { minute: 1440, r: 0x46, g: 0x58, b: 0x7e }, // 24:00 — seamless wrap to 00:00
];

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sampleKeyframesRgb(
  keyframes: readonly AmbientKeyframe[],
  minuteInDay: number
): { r: number; g: number; b: number } {
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (minuteInDay >= a.minute && minuteInDay <= b.minute) {
      const t = smoothstep(a.minute, b.minute, minuteInDay);
      return {
        r: Math.round(a.r + (b.r - a.r) * t),
        g: Math.round(a.g + (b.g - a.g) * t),
        b: Math.round(a.b + (b.b - a.b) * t),
      };
    }
  }
  return { r: 0xff, g: 0xff, b: 0xff };
}

/**
 * Computes continuous, jump-free day/night ambient tint, moving sun/moon shadow vector,
 * and night illumination intensities from `gameMinutes`.
 */
export function computeDayNightLighting(gameMinutes: number): DayNightLightingState {
  const safeMinutes = Number.isFinite(gameMinutes) ? gameMinutes : 10 * 60 + 30;
  const minuteInDay = ((safeMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;

  // 1. Smooth ambient multiply tint for ground lightmap & 3D buildings
  const rgb = sampleKeyframesRgb(AMBIENT_KEYFRAMES, minuteInDay);
  const ambientTintHex = (rgb.r << 16) | (rgb.g << 8) | rgb.b;
  const ambientR = rgb.r / 255;
  const ambientG = rgb.g / 255;
  const ambientB = rgb.b / 255;

  const bRgb = sampleKeyframesRgb(BUILDING_AMBIENT_KEYFRAMES, minuteInDay);
  const buildingAmbientTintHex = (bRgb.r << 16) | (bRgb.g << 8) | bRgb.b;

  // 2. Smooth moving light source & shadow vector:
  //    Daytime (05:30..20:30): sun arcs upper-left -> zenith (13:00) -> upper-right,
  //      casting long morning shadows down-right, short compact midday shadows, and long evening shadows down-left.
  //    Nighttime (20:30..05:30): gentler moon arc with softer shorter shadows (alpha 0.11..0.13).
  //    Alpha smoothly fades to 0 at 05:30 and 20:30 so shadow direction switches invisibly with zero jump.
  let shadowDx: number;
  let shadowDy: number;
  let shadowAlpha: number;

  const SUN_START = 330; // 05:30
  const SUN_END = 1230; // 20:30

  if (minuteInDay >= SUN_START && minuteInDay <= SUN_END) {
    const t = (minuteInDay - SUN_START) / (SUN_END - SUN_START); // 0 at 05:30, 0.5 at 13:00, 1 at 20:30
    const u = 1 - 2 * t; // +1 morning (rightward shadow) -> 0 midday -> -1 evening (leftward shadow)
    const elevation = Math.sin(t * Math.PI);
    const horizonFade = smoothstep(0.0, 0.085, t) * (1 - smoothstep(0.915, 1.0, t));

    shadowDx = u * (0.48 + 0.18 * (1 - elevation));
    shadowDy = 0.11 + 0.16 * (1 - elevation);
    shadowAlpha = (0.20 + 0.04 * elevation) * horizonFade;
  } else {
    const nightDuration = MINUTES_PER_DAY - (SUN_END - SUN_START); // 540 min (9h)
    const nightElapsed =
      minuteInDay > SUN_END ? minuteInDay - SUN_END : minuteInDay + (MINUTES_PER_DAY - SUN_END);
    const t = nightElapsed / nightDuration; // 0 at 20:30, 0.5 at 01:00, 1 at 05:30
    const u = 1 - 2 * t;
    const moonElev = Math.sin(t * Math.PI);
    const horizonFade = smoothstep(0.0, 0.10, t) * (1 - smoothstep(0.90, 1.0, t));

    shadowDx = u * 0.36;
    shadowDy = 0.09 + 0.10 * (1 - moonElev);
    shadowAlpha = (0.11 + 0.02 * moonElev) * horizonFade;
  }

  // 3. Night lamps & vehicle headlights intensity:
  //    Ramps 0 -> 1 between 19:00 (1140) and 20:30 (1230), stays 1 overnight, fades 1 -> 0 between 05:30 (330) and 07:00 (420)
  let nightLightsIntensity: number;
  if (minuteInDay >= 1140 && minuteInDay <= 1230) {
    nightLightsIntensity = smoothstep(1140, 1230, minuteInDay);
  } else if (minuteInDay > 1230 || minuteInDay < 330) {
    nightLightsIntensity = 1;
  } else if (minuteInDay >= 330 && minuteInDay <= 420) {
    nightLightsIntensity = 1 - smoothstep(330, 420, minuteInDay);
  } else {
    nightLightsIntensity = 0;
  }

  // 4. Warm building windows intensity:
  //    Peaks at 0.54 in the evening (18:45..23:30) so additive window sprites never clip to harsh white,
  //    softens smoothly through late night (0.30..0.44), and fades cleanly from 0.44 to 0 at dawn (05:30..07:00).
  let warmWindowAlpha: number;
  if (minuteInDay >= 1125 && minuteInDay <= 1215) {
    warmWindowAlpha = 0.54 * smoothstep(1125, 1215, minuteInDay);
  } else if (minuteInDay > 1215 && minuteInDay <= 1440) {
    warmWindowAlpha = 0.54 - 0.10 * smoothstep(1410, 1440, minuteInDay);
  } else if (minuteInDay < 330) {
    // Late-night residential calm (0.44 -> 0.30 around 02:30 -> 0.44 by 05:30)
    const sleepDip = smoothstep(30, 150, minuteInDay) * (1 - smoothstep(240, 330, minuteInDay));
    warmWindowAlpha = 0.44 - 0.14 * sleepDip;
  } else if (minuteInDay <= 420) {
    warmWindowAlpha = 0.44 * (1 - smoothstep(330, 420, minuteInDay));
  } else {
    warmWindowAlpha = 0;
  }

  const isFullDaylight =
    ambientTintHex === 0xffffff &&
    buildingAmbientTintHex === 0xffffff &&
    nightLightsIntensity <= 0.01 &&
    warmWindowAlpha <= 0.01;

  return {
    minuteInDay,
    ambientTintHex,
    buildingAmbientTintHex,
    ambientR,
    ambientG,
    ambientB,
    shadowDx,
    shadowDy,
    shadowAlpha,
    nightLightsIntensity,
    warmWindowAlpha,
    isFullDaylight,
  };
}
