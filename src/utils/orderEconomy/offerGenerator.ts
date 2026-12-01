import type { Building } from '../../types/building';
import { formatBuildingAddress } from '../../types/building';
import type {
  CargoCategory,
  CargoLicenseTier,
  LongTermDurationMonths,
  LongTermOrderOffer,
  OrderDeliveryStop,
  OrderEconomyState,
  OrderLocation,
  OrderOffer,
  ReputationLevel,
  ShortTermOrderOffer,
  WarehouseTier,
} from '../../types/orders';
import { MINUTES_PER_DAY, getCalendarDateFromElapsedDays } from '../gameClock';
import {
  INITIAL_COMPANY_SATISFACTION,
  LONG_TERM_OFFER_EXPIRY_DAYS,
  MAX_PENDING_OFFERS,
  SHORT_TERM_OFFER_EXPIRY_DAYS,
  SPECIAL_OFFER_CAPACITY_MAX_RATIO,
  SPECIAL_OFFER_CAPACITY_MIN_RATIO,
  SPECIAL_OFFER_DURATION_DAYS,
  SPECIAL_OFFER_EXPIRY_DAYS,
  SPECIAL_OFFER_INITIAL_MAX_DAY,
  SPECIAL_OFFER_INITIAL_MIN_DAY,
  SPECIAL_OFFER_RATE_MULTIPLIER_MAX,
  SPECIAL_OFFER_RATE_MULTIPLIER_MIN,
  TWO_DAY_LONG_TERM_MIN_COMPLETED_ORDERS,
  TWO_DAY_LONG_TERM_OFFER_CHANCE,
  WAREHOUSE_TIERS,
  clampCargoLicenseTier,
  getCargoCategoryConfig,
  getOfferRateEventMultiplier,
  getReputationTierConfig,
  getRolling30DaySatisfaction,
  getSatisfactionRateBiasExponent,
  getUnlockedCargoCategories,
  nextRng,
  rngInt,
  rngPick,
  rngRate,
  roundCurrency,
} from './constantsAndHelpers';

export const SHOP_CLIENT_NAMES = [
  'Market Świeży Koszyk',
  'Delikatesy Centrum',
  'Sklep Spożywczy Gama',
  'Hurtownia EkoSmak',
  'Supermarket Blisko',
  'Sklep Elektroniczny Volt',
  'Dom i Ogród Kwadrat',
  'Sklep Wielobranżowy Plus',
  'Apteka i Drogeria Zdrowie',
  'Księgarnia Papiernicza A4',
] as const;

export const STATION_CLIENT_NAMES = [
  'Punkt Przesyłek — Dworzec Autobusowy',
  'Terminal Kurierski PKS',
  'Biuro Nadawcze Dworzec',
] as const;

export const KIOSK_CLIENT_NAMES = [
  'Pawilon Usługowy Kropka',
  'Kwiaciarnia i Upominki',
  'Piekarnia Rzemieślnicza',
  'Punkt Ksero i Druk',
  'Kiosk Prasowy i Paczki',
  'Pracownia Optyczna Fokus',
] as const;

export const CLINIC_CLIENT_NAMES = [
  'Przychodnia Zdrowia — Rejestracja',
  'Centrum Medyczne i Laboratorium',
  'Poradnia Specjalistyczna Vita',
] as const;

export const CAFE_CLIENT_NAMES = [
  'Kawiarnia i Pizzeria Bella',
  'Bistro Aromat i Wypieki',
  'Pizzeria Rzemieślnicza Napoletana',
] as const;

export const ELEMENTARY_SCHOOL_CLIENT_NAMES = [
  'Szkoła Podstawowa nr 1',
  'Sekretariat Szkoły Podstawowej',
] as const;

export const HIGH_SCHOOL_CLIENT_NAMES = [
  'Liceum Ogólnokształcące nr 1',
  'Sekretariat Liceum',
] as const;

/** Business weekdays (Poniedziałek–Piątek: 0..4) allowed for long-term pickup schedules */
export const LONG_TERM_PICKUP_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4] as const;

/** All 2x/week long-term pickup weekday pairs strictly within Monday–Friday (0..4) */
export const TWO_DAY_WEEKDAY_PAIRS: readonly (readonly [number, number])[] = [
  [0, 3], // Poniedziałek, Czwartek
  [1, 4], // Wtorek, Piątek
  [0, 4], // Poniedziałek, Piątek
  [1, 3], // Wtorek, Czwartek
  [2, 4], // Środa, Piątek
] as const;

// ============================================================================
// Cargo Category Weighted Roll
// ============================================================================

/**
 * Draws a cargo category strictly from the player's unlocked tiers (`tier <= unlockedCargoTier`),
 * always including `'standard'`, weighted so newly bought licenses visibly appear in offers.
 */
export function rollCargoCategory(
  rngState: number,
  unlockedCargoTier: CargoLicenseTier
): { category: CargoCategory; nextState: number } {
  const safeTier = clampCargoLicenseTier(unlockedCargoTier);
  if (safeTier <= 0) {
    return { category: 'standard', nextState: rngState };
  }

  const unlocked = getUnlockedCargoCategories(safeTier);
  let totalWeight = 0;
  const weights: number[] = new Array(unlocked.length);
  for (let i = 0; i < unlocked.length; i++) {
    const cfg = unlocked[i];
    const w =
      cfg.tier === 0
        ? 16
        : 14 + cfg.tier * 3 + (cfg.tier === safeTier ? 6 : 0);
    weights[i] = w;
    totalWeight += w;
  }

  const step = nextRng(rngState);
  let cursor = step.value * totalWeight;
  for (let i = 0; i < unlocked.length; i++) {
    cursor -= weights[i];
    if (cursor < 0) {
      return { category: unlocked[i].id, nextState: step.nextState };
    }
  }

  return {
    category: unlocked[unlocked.length - 1]?.id ?? 'standard',
    nextState: step.nextState,
  };
}

// ============================================================================
// Real Map Building Pools & Location Builders
// ============================================================================

function toOrderLocation(building: Building): OrderLocation {
  const stop = building.deliveryStopPoint ?? {
    x: 0,
    y: 0,
    u: (building.uMin + building.uMax) * 0.5,
    v: (building.vMin + building.vMax) * 0.5,
    surface: 'plaza' as const,
  };

  return {
    buildingId: building.id,
    buildingType: building.typ,
    address: formatBuildingAddress(building),
    streetName: building.nazwaUlicy,
    buildingNumber: building.numerBudynku,
    deliveryStopPoint: stop,
    ...(building.roadApproachPoint ? { roadApproachPoint: building.roadApproachPoint } : {}),
  };
}

export function getBuildingPools(
  buildings: readonly Building[],
  cargoCategory: CargoCategory = 'standard'
): {
  pickupBuildings: Building[];
  deliveryBuildings: Building[];
  preferredPickups: Building[];
  preferredDeliveries: Building[];
} {
  const validDeliverable = buildings.filter(
    (b) => b.typ !== 'baza' && b.dostepnyDlaDostaw !== false && b.deliveryStopPoint !== undefined
  );

  const clinics = validDeliverable.filter((b) => b.typ === 'przychodnia');
  const cafes = validDeliverable.filter((b) => b.typ === 'kawiarnia');
  const schools = validDeliverable.filter(
    (b) => b.typ === 'szkola_podstawowa' || b.typ === 'liceum'
  );
  const shops = validDeliverable.filter((b) => b.typ === 'sklep');
  const kiosks = validDeliverable.filter((b) => b.typ === 'kiosk');
  const stations = validDeliverable.filter((b) => b.typ === 'dworzec');
  const residential = validDeliverable.filter(
    (b) =>
      b.typ === 'dom' ||
      b.typ === 'blok_maly' ||
      b.typ === 'blok_sredni' ||
      b.typ === 'blok_wysoki'
  );

  if (cargoCategory === 'medical') {
    const medicalPickups = [...clinics, ...kiosks, ...schools, ...shops];
    const medicalDeliveries = [...clinics, ...schools, ...kiosks, ...residential];
    return {
      pickupBuildings: medicalPickups.length > 0 ? medicalPickups : validDeliverable,
      deliveryBuildings: medicalDeliveries.length > 0 ? medicalDeliveries : validDeliverable,
      preferredPickups: clinics.length > 0 ? clinics : kiosks,
      preferredDeliveries: [...clinics, ...schools],
    };
  }

  if (cargoCategory === 'luxury' || cargoCategory === 'furniture') {
    const upscalePickups = [...cafes, ...shops, ...kiosks, ...stations];
    const upscaleDeliveries = [...residential, ...cafes, ...shops];
    return {
      pickupBuildings: upscalePickups.length > 0 ? upscalePickups : validDeliverable,
      deliveryBuildings: upscaleDeliveries.length > 0 ? upscaleDeliveries : validDeliverable,
      preferredPickups: cafes,
      preferredDeliveries: cafes,
    };
  }

  // 'standard' | 'clothing' | 'electronics': include schools in delivery pool alongside residential
  const generalPickups = [...shops, ...stations, ...kiosks, ...cafes];
  const generalDeliveries = [...residential, ...schools, ...cafes];
  return {
    pickupBuildings: generalPickups.length > 0 ? generalPickups : validDeliverable,
    deliveryBuildings: generalDeliveries.length > 0 ? generalDeliveries : validDeliverable,
    preferredPickups: [],
    preferredDeliveries: schools,
  };
}

function pickThematicPickupBuilding(
  rngState: number,
  pools: ReturnType<typeof getBuildingPools>,
  cargoCategory: CargoCategory
): { building: Building; nextState: number } {
  let state = rngState;
  if (pools.preferredPickups.length > 0) {
    const prefChance =
      cargoCategory === 'medical'
        ? 0.45
        : cargoCategory === 'luxury' || cargoCategory === 'furniture'
          ? 0.24
          : 0;
    if (prefChance > 0) {
      const roll = nextRng(state);
      state = roll.nextState;
      if (roll.value < prefChance) {
        const picked = rngPick(state, pools.preferredPickups);
        return { building: picked.value, nextState: picked.nextState };
      }
    }
  }
  const picked = rngPick(state, pools.pickupBuildings);
  return { building: picked.value, nextState: picked.nextState };
}

function pickClientNameForBuilding(
  rngState: number,
  building: Building
): { clientName: string; nextState: number } {
  if (building.typ === 'dworzec') {
    const picked = rngPick(rngState, STATION_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  if (building.typ === 'kiosk') {
    const picked = rngPick(rngState, KIOSK_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  if (building.typ === 'przychodnia') {
    const picked = rngPick(rngState, CLINIC_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  if (building.typ === 'kawiarnia') {
    const picked = rngPick(rngState, CAFE_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  if (building.typ === 'szkola_podstawowa') {
    const picked = rngPick(rngState, ELEMENTARY_SCHOOL_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  if (building.typ === 'liceum') {
    const picked = rngPick(rngState, HIGH_SCHOOL_CLIENT_NAMES);
    return { clientName: picked.value, nextState: picked.nextState };
  }
  const picked = rngPick(rngState, SHOP_CLIENT_NAMES);
  return { clientName: picked.value, nextState: picked.nextState };
}

export function buildDeliveryStops(
  rngState: number,
  orderId: string,
  totalPackages: number,
  pickupBuildingId: string,
  deliveryPool: readonly Building[],
  preferredDeliveries: readonly Building[] = []
): { stops: OrderDeliveryStop[]; nextState: number } {
  let state = rngState;
  const eligible = deliveryPool.filter((b) => b.id !== pickupBuildingId);
  const pool = eligible.length > 0 ? eligible : deliveryPool;

  if (pool.length === 0 || totalPackages <= 0) {
    return { stops: [], nextState: state };
  }

  // Distribute totalPackages across distinct destination buildings (1–3 packages per address)
  const targetStopCount = Math.min(
    pool.length,
    Math.max(1, Math.min(totalPackages, Math.ceil(totalPackages / 2)))
  );

  const chosen: Building[] = [];
  const usedIds = new Set<string>();

  // Optional thematic delivery seed (e.g. Clinic / Schools / Cafe) so landmark destinations participate
  const eligiblePreferred = preferredDeliveries.filter((b) => b.id !== pickupBuildingId);
  if (eligiblePreferred.length > 0 && targetStopCount >= 1) {
    const prefRoll = nextRng(state);
    state = prefRoll.nextState;
    if (prefRoll.value < 0.4) {
      const prefPick = rngPick(state, eligiblePreferred);
      state = prefPick.nextState;
      usedIds.add(prefPick.value.id);
      chosen.push(prefPick.value);
    }
  }

  let guard = 0;

  while (chosen.length < targetStopCount && guard < targetStopCount * 8) {
    guard++;
    const pick = rngPick(state, pool);
    state = pick.nextState;
    if (!usedIds.has(pick.value.id)) {
      usedIds.add(pick.value.id);
      chosen.push(pick.value);
    }
  }

  // Assign at least 1 package to each stop, then distribute remaining packages
  const counts = chosen.map(() => 1);
  let remaining = totalPackages - chosen.length;
  while (remaining > 0) {
    const idxStep = rngInt(state, 0, chosen.length - 1);
    state = idxStep.nextState;
    counts[idxStep.value] += 1;
    remaining -= 1;
  }

  const stops: OrderDeliveryStop[] = chosen.map((building, index) => ({
    id: `${orderId}-stop-${index + 1}`,
    location: toOrderLocation(building),
    packageCount: counts[index],
    deliveredCount: 0,
  }));

  return { stops, nextState: state };
}

// ============================================================================
// Offer Generator
// ============================================================================

const ORDER_NUMBER_MIN = 101;
const ORDER_NUMBER_MAX = 999;
const ORDER_NUMBER_SPAN = ORDER_NUMBER_MAX - ORDER_NUMBER_MIN + 1; // 899

/**
 * Draws a random 3-digit integer in [101, 999] that is not currently used by any
 * active order or pending offer.
 */
export function generateUniqueOrderNumber(usedNumbers: ReadonlySet<number>): number {
  for (let attempt = 0; attempt < 250; attempt++) {
    const candidate = Math.floor(Math.random() * ORDER_NUMBER_SPAN) + ORDER_NUMBER_MIN;
    if (!usedNumbers.has(candidate)) {
      return candidate;
    }
  }
  // Linear fallback scan in case nearly all 899 numbers are occupied simultaneously
  const startOffset = Math.floor(Math.random() * ORDER_NUMBER_SPAN);
  for (let i = 0; i < ORDER_NUMBER_SPAN; i++) {
    const candidate = ORDER_NUMBER_MIN + ((startOffset + i) % ORDER_NUMBER_SPAN);
    if (!usedNumbers.has(candidate)) {
      return candidate;
    }
  }
  return Math.floor(Math.random() * ORDER_NUMBER_SPAN) + ORDER_NUMBER_MIN;
}

export function generateSingleOffer(
  reputationLevel: ReputationLevel,
  currentMinutes: number,
  buildings: readonly Building[],
  orderSeq: number,
  rngState: number,
  usedOrderNumbers?: ReadonlySet<number>,
  completedOrdersCount = 0,
  rollingSatisfaction = INITIAL_COMPANY_SATISFACTION,
  warehouseTier: WarehouseTier = 1,
  unlockedCargoTier: CargoLicenseTier = 0,
  offerRateEventMultiplier = 1
): { offer: OrderOffer; nextState: number } {
  let state = rngState;
  const tier = getReputationTierConfig(reputationLevel);

  const cargoPick = rollCargoCategory(state, unlockedCargoTier);
  state = cargoPick.nextState;
  const cargoCategory = cargoPick.category;
  const cargoConfig = getCargoCategoryConfig(cargoCategory);

  const pools = getBuildingPools(buildings, cargoCategory);
  const { deliveryBuildings, preferredDeliveries } = pools;

  const pickupPick = pickThematicPickupBuilding(state, pools, cargoCategory);
  state = pickupPick.nextState;
  const pickupBuilding = pickupPick.building;
  const pickupLocation = toOrderLocation(pickupBuilding);

  const clientPick = pickClientNameForBuilding(state, pickupBuilding);
  state = clientPick.nextState;

  const rateBiasExponent = getSatisfactionRateBiasExponent(rollingSatisfaction);
  const ratePick = rngRate(
    state,
    tier.ratePerPackageMin,
    tier.ratePerPackageMax,
    rateBiasExponent
  );
  state = ratePick.nextState;
  const ratePerPackage = Math.max(
    0.05,
    roundCurrency(ratePick.value * cargoConfig.multiplier * offerRateEventMultiplier)
  );

  const createdDate = getCalendarDateFromElapsedDays(Math.floor(currentMinutes / MINUTES_PER_DAY));
  const createdAtGameDay = createdDate.gameDay;
  const id = `ord-${orderSeq}`;
  const orderNumber = generateUniqueOrderNumber(usedOrderNumbers ?? new Set<number>());

  // Decide short-term vs long-term based on reputation tier unlocks
  const canGenerateLongTerm = tier.allowedLongTermMonths.length > 0;
  let isLongTerm = false;
  if (canGenerateLongTerm) {
    const roll = nextRng(state);
    state = roll.nextState;
    isLongTerm = roll.value < 0.45;
  }

  const expiryDays = isLongTerm ? LONG_TERM_OFFER_EXPIRY_DAYS : SHORT_TERM_OFFER_EXPIRY_DAYS;
  const expiresAtGameDay = createdAtGameDay + expiryDays;
  const expiresAtMinutes = (expiresAtGameDay - 1) * MINUTES_PER_DAY;

  if (isLongTerm) {
    const monthsPick = rngPick(state, tier.allowedLongTermMonths);
    state = monthsPick.nextState;
    const durationMonths: LongTermDurationMonths = monthsPick.value;

    // Late-game long-term contracts (rep 3–4 or >= 25 completed orders) have a ~33% chance
    // to roll a 2x/week schedule with higher weekly volume split evenly across two weekdays.
    const canRollTwoDays =
      reputationLevel >= 3 || completedOrdersCount >= TWO_DAY_LONG_TERM_MIN_COMPLETED_ORDERS;
    let pickupDaysPerWeek: 1 | 2 = 1;
    if (canRollTwoDays) {
      const twoDayRoll = nextRng(state);
      state = twoDayRoll.nextState;
      pickupDaysPerWeek = twoDayRoll.value < TWO_DAY_LONG_TERM_OFFER_CHANCE ? 2 : 1;
    }

    let packagesPerWeek: number;
    let pickupWeekdays: readonly number[];
    if (pickupDaysPerWeek === 2) {
      const perDayMin = reputationLevel >= 4 ? 12 : 10;
      const perDayMax = reputationLevel >= 4 ? 18 : 16;
      const perDayStep = rngInt(state, perDayMin, perDayMax);
      state = perDayStep.nextState;
      packagesPerWeek = perDayStep.value * 2; // Clean even split across both scheduled days

      const pairStep = rngPick(state, TWO_DAY_WEEKDAY_PAIRS);
      state = pairStep.nextState;
      pickupWeekdays = pairStep.value;
    } else {
      const singleMin = reputationLevel >= 4 ? 16 : reputationLevel >= 3 ? 13 : 10;
      const singleMax = reputationLevel >= 4 ? 24 : reputationLevel >= 3 ? 20 : 16;
      const pkgStep = rngInt(state, singleMin, singleMax);
      state = pkgStep.nextState;
      packagesPerWeek = pkgStep.value;

      const dayStep = rngPick(state, LONG_TERM_PICKUP_WEEKDAYS); // Poniedziałek–Piątek (0..4)
      state = dayStep.nextState;
      pickupWeekdays = [dayStep.value];
    }

    // 3m = 13 weeks, 6m = 26 weeks, 12m = 52 weeks (aligned with 365-day calendar)
    const estimatedTotalWeeks = Math.round((durationMonths * 52) / 12);
    const totalContractValue = roundCurrency(
      packagesPerWeek * estimatedTotalWeeks * ratePerPackage
    );
    const estimatedMonthlyPayout = roundCurrency(totalContractValue / durationMonths);

    const sampleStops = buildDeliveryStops(
      state,
      id,
      packagesPerWeek,
      pickupBuilding.id,
      deliveryBuildings,
      preferredDeliveries
    );
    state = sampleStops.nextState;

    const offer: LongTermOrderOffer = {
      id,
      orderNumber,
      kind: 'long_term',
      clientName: clientPick.clientName,
      title: `Kontrakt ${durationMonths} mies. — ${clientPick.clientName}`,
      description: `Stała obsługa przesyłek z ${pickupLocation.address} (${packagesPerWeek} paczek/tydz., rozliczenie 1. dnia miesiąca).`,
      reputationTierAtCreation: reputationLevel,
      pickupLocation,
      ratePerPackage,
      cargoCategory,
      createdAtGameDay,
      createdAtMinutes: currentMinutes,
      expiresAtGameDay,
      expiresAtMinutes,
      isSeen: false,
      durationMonths,
      packagesPerWeek,
      pickupDaysPerWeek,
      pickupWeekdays,
      estimatedMonthlyPayout,
      totalContractValue,
      sampleDeliveryStops: sampleStops.stops,
    };

    return { offer, nextState: state };
  }

  // Short-term offer scaled directly by player's current Base warehouse tier (max 7 days):
  // - Tier 1: 5–15 packages (1–4 days for 5–9 pkgs, 4–7 days for 10–15 pkgs)
  // - Tier 2: 8–25 packages (2–5 days for 8–15 pkgs, 4–7 days for 16–25 pkgs)
  // - Tier 3: 12–35 packages (3–7 days)
  // - Tier 4: 15–45 packages (4–7 days)
  const maxDays = Math.max(1, tier.maxShortTermDays);
  let totalPackages: number;
  let durationDays: number;

  if (warehouseTier >= 4) {
    const pkgPick = rngInt(state, 15, 45);
    state = pkgPick.nextState;
    totalPackages = pkgPick.value;

    const durPick = rngInt(state, 4, Math.min(7, maxDays));
    state = durPick.nextState;
    durationDays = durPick.value;
  } else if (warehouseTier === 3) {
    const pkgPick = rngInt(state, 12, 35);
    state = pkgPick.nextState;
    totalPackages = pkgPick.value;

    const durPick = rngInt(state, 3, Math.min(7, maxDays));
    state = durPick.nextState;
    durationDays = durPick.value;
  } else if (warehouseTier === 2) {
    const pkgPick = rngInt(state, 8, 25);
    state = pkgPick.nextState;
    totalPackages = pkgPick.value;

    const durPick =
      totalPackages <= 15
        ? rngInt(state, 2, Math.min(5, maxDays))
        : rngInt(state, 4, Math.min(7, maxDays));
    state = durPick.nextState;
    durationDays = durPick.value;
  } else {
    const pkgPick = rngInt(state, 5, 15);
    state = pkgPick.nextState;
    totalPackages = pkgPick.value;

    const durPick =
      totalPackages <= 9
        ? rngInt(state, 1, Math.min(4, maxDays))
        : rngInt(state, 4, Math.min(7, maxDays));
    state = durPick.nextState;
    durationDays = durPick.value;
  }

  const totalExpectedPayout = roundCurrency(totalPackages * ratePerPackage);
  const stopsResult = buildDeliveryStops(
    state,
    id,
    totalPackages,
    pickupBuilding.id,
    deliveryBuildings,
    preferredDeliveries
  );
  state = stopsResult.nextState;

  const dayLabel = durationDays === 1 ? '1 dzień' : `${durationDays} dni`;
  const offer: ShortTermOrderOffer = {
    id,
    orderNumber,
    kind: 'short_term',
    clientName: clientPick.clientName,
    title: `Zlecenie (${dayLabel}) — ${clientPick.clientName}`,
    description: `Odbiór ${totalPackages} paczek z ${pickupLocation.address} i dostawa do odbiorców na terenie miasta.`,
    reputationTierAtCreation: reputationLevel,
    pickupLocation,
    ratePerPackage,
    cargoCategory,
    createdAtGameDay,
    createdAtMinutes: currentMinutes,
    expiresAtGameDay,
    expiresAtMinutes,
    isSeen: false,
    durationDays,
    totalPackages,
    totalExpectedPayout,
    deliveryStops: stopsResult.stops,
  };

  return { offer, nextState: state };
}

/**
 * Generates a single rare large "Special" short-term order:
 * - Visible for 3 gameplay days (`expiresAtGameDay = createdAtGameDay + 3`)
 * - 14-day completion window after acceptance (`durationDays = 14`)
 * - Target warehouse tier & package count (40%–60% of target capacity):
 *   - Tier 1 -> target Tier 2 (65 cap -> 26–39 packages)
 *   - Tier 2/3 -> alternating current tier / tier + 1
 *   - Tier 4 -> always target Tier 4 (180 cap -> 72–108 packages)
 * - Rate per package: 0.85x–1.15x of normal reputation-tier rate, scaled by unlocked cargo category multiplier
 */
export function generateSpecialOffer(
  state: OrderEconomyState,
  currentMinutes: number,
  buildings: readonly Building[]
): {
  offer: ShortTermOrderOffer;
  nextRandomRngState: number;
  nextSpecialOfferHigherTierNext: boolean;
} {
  let rng = state.randomRngState;
  const tier = getReputationTierConfig(state.reputationLevel);

  const unlockedCargoTier = clampCargoLicenseTier(state.unlockedCargoTier ?? 0);
  const cargoPick = rollCargoCategory(rng, unlockedCargoTier);
  rng = cargoPick.nextState;
  const cargoCategory = cargoPick.category;
  const cargoConfig = getCargoCategoryConfig(cargoCategory);

  const pools = getBuildingPools(buildings, cargoCategory);
  const { deliveryBuildings, preferredDeliveries } = pools;

  const pickupPick = pickThematicPickupBuilding(rng, pools, cargoCategory);
  rng = pickupPick.nextState;
  const pickupBuilding = pickupPick.building;
  const pickupLocation = toOrderLocation(pickupBuilding);

  const clientPick = pickClientNameForBuilding(rng, pickupBuilding);
  rng = clientPick.nextState;

  const createdDate = getCalendarDateFromElapsedDays(Math.floor(currentMinutes / MINUTES_PER_DAY));
  const createdAtGameDay = createdDate.gameDay;
  const rollingSatisfaction = getRolling30DaySatisfaction(state, createdAtGameDay);
  const rateBiasExponent = getSatisfactionRateBiasExponent(rollingSatisfaction);

  const baseRatePick = rngRate(
    rng,
    tier.ratePerPackageMin,
    tier.ratePerPackageMax,
    rateBiasExponent
  );
  rng = baseRatePick.nextState;

  const rateMultStep = nextRng(rng);
  rng = rateMultStep.nextState;
  const rateMultiplier =
    SPECIAL_OFFER_RATE_MULTIPLIER_MIN +
    rateMultStep.value *
      (SPECIAL_OFFER_RATE_MULTIPLIER_MAX - SPECIAL_OFFER_RATE_MULTIPLIER_MIN);
  const offerRateEventMult = getOfferRateEventMultiplier(state, currentMinutes);
  const ratePerPackage = Math.max(
    0.05,
    roundCurrency(
      baseRatePick.value * rateMultiplier * cargoConfig.multiplier * offerRateEventMult
    )
  );

  const currentWarehouseTier: WarehouseTier = state.warehouseLevel ?? state.warehouseTier ?? 1;
  const useHigherTier = Boolean(state.specialOfferHigherTierNext);
  let targetTier: WarehouseTier;
  let nextSpecialOfferHigherTierNext = useHigherTier;
  if (currentWarehouseTier === 1) {
    targetTier = 2;
  } else if (currentWarehouseTier >= 4) {
    targetTier = 4;
  } else {
    targetTier = useHigherTier
      ? ((currentWarehouseTier + 1) as WarehouseTier)
      : currentWarehouseTier;
    nextSpecialOfferHigherTierNext = !useHigherTier;
  }

  const targetCapacity =
    (WAREHOUSE_TIERS.find((cfg) => cfg.tier === targetTier) ?? WAREHOUSE_TIERS[0]).capacity;
  const minPackages = Math.max(1, Math.round(targetCapacity * SPECIAL_OFFER_CAPACITY_MIN_RATIO));
  const maxPackages = Math.max(
    minPackages,
    Math.round(targetCapacity * SPECIAL_OFFER_CAPACITY_MAX_RATIO)
  );
  const pkgPick = rngInt(rng, minPackages, maxPackages);
  rng = pkgPick.nextState;
  const totalPackages = pkgPick.value;

  const usedOrderNumbers = new Set<number>();
  for (const active of state.activeOrders) {
    usedOrderNumbers.add(active.orderNumber);
  }
  for (const pending of state.pendingOffers) {
    usedOrderNumbers.add(pending.orderNumber);
  }

  const id = `ord-${state.nextOrderSeq}`;
  const orderNumber = generateUniqueOrderNumber(usedOrderNumbers);
  const durationDays = SPECIAL_OFFER_DURATION_DAYS;
  const expiresAtGameDay = createdAtGameDay + SPECIAL_OFFER_EXPIRY_DAYS;
  const expiresAtMinutes = (expiresAtGameDay - 1) * MINUTES_PER_DAY;
  const totalExpectedPayout = roundCurrency(totalPackages * ratePerPackage);

  const stopsResult = buildDeliveryStops(
    rng,
    id,
    totalPackages,
    pickupBuilding.id,
    deliveryBuildings,
    preferredDeliveries
  );
  rng = stopsResult.nextState;

  const offer: ShortTermOrderOffer = {
    id,
    orderNumber,
    kind: 'short_term',
    isSpecial: true,
    requiredWarehouseTier: targetTier,
    clientName: clientPick.clientName,
    title: `Zlecenie specjalne (${durationDays} dni) — ${clientPick.clientName}`,
    description: `Duże zlecenie specjalne: odbiór ${totalPackages} paczek z ${pickupLocation.address} i dostawa w ciągu ${durationDays} dni.`,
    reputationTierAtCreation: state.reputationLevel,
    pickupLocation,
    ratePerPackage,
    cargoCategory,
    createdAtGameDay,
    createdAtMinutes: currentMinutes,
    expiresAtGameDay,
    expiresAtMinutes,
    isSeen: false,
    durationDays,
    totalPackages,
    totalExpectedPayout,
    deliveryStops: stopsResult.stops,
  };

  return { offer, nextRandomRngState: rng, nextSpecialOfferHigherTierNext };
}

export function generateOffersBatch(
  state: OrderEconomyState,
  desiredCount: number,
  currentMinutes: number,
  buildings: readonly Building[],
  useRandomRng = false
): OrderEconomyState {
  let nextSpecialOfferGameDay = state.nextSpecialOfferGameDay;
  let nextRandomRngState = state.randomRngState;
  if (nextSpecialOfferGameDay === undefined) {
    const initSpecial = rngInt(
      nextRandomRngState,
      SPECIAL_OFFER_INITIAL_MIN_DAY,
      SPECIAL_OFFER_INITIAL_MAX_DAY
    );
    nextSpecialOfferGameDay = initSpecial.value;
    nextRandomRngState = initSpecial.nextState;
  }

  // Only regular (non-special) pending offers count against the standard MAX_PENDING_OFFERS cap
  const regularPendingCount = state.pendingOffers.reduce(
    (sum, o) => sum + (o.kind === 'short_term' && o.isSpecial ? 0 : 1),
    0
  );
  const freeSlots = Math.max(0, MAX_PENDING_OFFERS - regularPendingCount);
  const toGenerate = Math.min(desiredCount, freeSlots);
  if (toGenerate <= 0) {
    if (state.nextSpecialOfferGameDay === undefined) {
      return {
        ...state,
        nextSpecialOfferGameDay,
        randomRngState: nextRandomRngState,
      };
    }
    return state;
  }

  const newOffers: OrderOffer[] = [];
  const usedOrderNumbers = new Set<number>();
  for (const active of state.activeOrders) {
    usedOrderNumbers.add(active.orderNumber);
  }
  for (const pending of state.pendingOffers) {
    usedOrderNumbers.add(pending.orderNumber);
  }

  let activeRngState = useRandomRng ? nextRandomRngState : state.rngState;
  let nextOrderSeq = state.nextOrderSeq;
  const currentGameDay = Math.floor(Math.max(0, currentMinutes) / MINUTES_PER_DAY) + 1;
  const rollingSatisfaction = getRolling30DaySatisfaction(state, currentGameDay);
  const warehouseTier: WarehouseTier = state.warehouseLevel ?? state.warehouseTier ?? 1;
  const unlockedCargoTier = clampCargoLicenseTier(state.unlockedCargoTier ?? 0);
  const offerRateEventMult = getOfferRateEventMultiplier(state, currentMinutes);

  for (let i = 0; i < toGenerate; i++) {
    const generated = generateSingleOffer(
      state.reputationLevel,
      currentMinutes,
      buildings,
      nextOrderSeq,
      activeRngState,
      usedOrderNumbers,
      state.completedOrdersCount,
      rollingSatisfaction,
      warehouseTier,
      unlockedCargoTier,
      offerRateEventMult
    );
    usedOrderNumbers.add(generated.offer.orderNumber);
    newOffers.push(generated.offer);
    activeRngState = generated.nextState;
    nextOrderSeq += 1;
  }

  return {
    ...state,
    pendingOffers: [...state.pendingOffers, ...newOffers],
    nextOrderSeq,
    nextSpecialOfferGameDay,
    randomRngState: useRandomRng ? activeRngState : nextRandomRngState,
    ...(useRandomRng ? {} : { rngState: activeRngState }),
  };
}

/**
 * Picks a random deliverable city building as a package recipient, strictly excluding
 * Base and the order's sender building.
 */
export function pickRandomRecipientBuildingForPackage(
  buildings: readonly Building[],
  senderBuildingId: string | null
): Building | null {
  const eligible = buildings.filter(
    (b) =>
      b.typ !== 'baza' &&
      b.dostepnyDlaDostaw !== false &&
      b.deliveryStopPoint !== undefined &&
      b.roadApproachPoint !== undefined &&
      b.id !== senderBuildingId
  );
  if (eligible.length === 0) return null;
  const idx = Math.floor(Math.random() * eligible.length);
  return eligible[idx] ?? eligible[0];
}
