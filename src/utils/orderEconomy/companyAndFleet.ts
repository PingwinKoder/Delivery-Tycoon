import type { Building } from '../../types/building';
import type {
  ActiveVehicleSelection,
  ActiveVehicleType,
  CompanyCourier,
  CompanyEmployee,
  CourierQualification,
  EmployeeLicenseUpgradeInfo,
  HirableEmployeeRole,
  MonthlyCostBreakdown,
  OrderEconomyState,
  OwnedQuickBox,
  OwnedScooter,
  OwnedVan,
  ParkingSpotUpgradeInfo,
  ScooterModelId,
  UpgradePurchaseResult,
  VanModelId,
  VehicleRefuelResult,
  VehicleRepairRequestResult,
  VehicleRepairTask,
  WarehouseLoadForBikeResult,
  WarehouseLoadedBatch,
  WarehouseTier,
  WarehouseTierConfig,
  WarehouseUnloadResult,
  WarehouseUpgradeInfo,
} from '../../types/orders';
import { PROCEDURAL_BUILDINGS } from '../buildings';
import {
  INITIAL_BALANCE,
  INITIAL_GAME_MINUTES,
  MINUTES_PER_DAY,
  POLISH_MONTHS,
  getCalendarDateFromElapsedDays,
  getCalendarDateFromGameDay,
} from '../gameClock';
import {
  BASE_FUEL_BURN_LITERS_PER_WORLD_PX,
  BASE_FUEL_PRICE_PER_LITER,
  BICYCLE_PURCHASE_COST,
  BIKE_COURIER_CAPACITY,
  BIKE_REPAIR_COST_MULTIPLIER,
  BIKE_WEAR_PER_WORLD_PX,
  CAT_B_COURSE_COST,
  CAT_B_COURSE_DURATION_DAYS,
  COURIER_INSURANCE_COST,
  DEFAULT_LEGACY_SCOOTER_MODEL_ID,
  DEFAULT_LEGACY_VAN_MODEL_ID,
  DEFAULT_VEHICLE_DURABILITY,
  EMPLOYEE_LICENSE_COSTS,
  EMPTY_FUEL_SPEED_MULTIPLIER,
  HIRED_BIKE_COURIER_SALARY,
  HIRED_VAN_DRIVER_SALARY,
  INITIAL_BICYCLES,
  INITIAL_COMPANY_SATISFACTION,
  INITIAL_MAX_EMPLOYEES,
  INITIAL_NEXT_FUEL_PRICE_CHANGE_GAME_DAY,
  INITIAL_OFFERS_COUNT,
  INITIAL_PARKING_SPOTS,
  INITIAL_SCOOTERS,
  INITIAL_VANS,
  INITIAL_WAREHOUSE_TIER,
  LOW_DURABILITY_SPEED_MULTIPLIER,
  LOW_DURABILITY_SPEED_THRESHOLD,
  MAX_CARGO_LICENSE_TIER,
  MAX_EMPLOYEES,
  MAX_PARKING_SPOTS,
  MAX_TWO_WHEELERS,
  MAX_VANS,
  MAX_WAREHOUSE_TIER,
  NEW_VAN_WEAR_PER_WORLD_PX,
  PARKING_SPOT_COST,
  QUICKBOX_BUILD_COST,
  QUICKBOX_LICENSE_COST,
  QUICKBOX_MAX_SLOTS,
  RANDOM_EVENT_INITIAL_MAX_DAY,
  RANDOM_EVENT_INITIAL_MIN_DAY,
  REPAIR_AVAILABLE_DURABILITY_THRESHOLD,
  SCOOTER_CARGO_REPAIR_COST_MULTIPLIER,
  SCOOTER_CARGO_WEAR_PER_WORLD_PX,
  SCOOTER_CITY_REPAIR_COST_MULTIPLIER,
  SCOOTER_CITY_WEAR_PER_WORLD_PX,
  SCOOTER_MODELS,
  USED_VAN_WEAR_PER_WORLD_PX,
  VAN_COURIER_CAPACITY,
  VAN_MODELS,
  VAN_REPAIR_COST_MULTIPLIER,
  WAREHOUSE_TIERS,
  calculateQuickBoxReadyTime,
  clampCargoLicenseTier,
  clampFuelLiters,
  clampVehicleDurability,
  createClockRandomSeed,
  createDefaultOwnedVans,
  createEmptyCurrentMonthLedger,
  createEmptyWeeklyPriorityOrder,
  createOwnedScooter,
  createOwnedVan,
  getBicycleResaleValue,
  getNextCargoLicenseConfig,
  getScooterModelSpec,
  getScooterResaleValue,
  getVanModelSpec,
  getVanResaleValue,
  rollRandomEventMinutesInDayRange,
  roundCurrency,
} from './constantsAndHelpers';
import { generateOffersBatch } from './offerGenerator';

/** Returns normalized owned bicycle count (may reach 0 after selling starter bike once another vehicle exists). */
export function getOwnedBikesCount(state: OrderEconomyState): number {
  const raw = state.bikesCount ?? state.bicyclesCount ?? INITIAL_BICYCLES;
  return Math.max(0, Math.min(MAX_TWO_WHEELERS, Math.floor(raw)));
}

/** Returns normalized list of owned delivery scooters. */
export function getOwnedScooters(state: OrderEconomyState): OwnedScooter[] {
  if (Array.isArray(state.scooters)) {
    return state.scooters;
  }
  return [];
}

/** Finds an owned scooter by its 1-based fleet index (`Skuter #1..#4`). */
export function getOwnedScooterByIndex(
  state: OrderEconomyState,
  index: number
): OwnedScooter | undefined {
  const scooters = getOwnedScooters(state);
  return scooters.find((s) => s.index === index) ?? scooters[index - 1];
}

/** Total number of owned two-wheelers occupying the shared 4-bay Base shelter. */
export function getTotalTwoWheelersCount(state: OrderEconomyState): number {
  return getOwnedBikesCount(state) + getOwnedScooters(state).length;
}

/** Total number of owned vehicles across the whole company (bikes + scooters + vans). */
export function getTotalOwnedVehiclesCount(state: OrderEconomyState): number {
  return getTotalTwoWheelersCount(state) + getOwnedVans(state).length;
}

/** Returns package capacity for the selected generic vehicle type (5 for bicycle, 8 max scooter, 20 max van). */
export function getVehicleCourierCapacity(vehicleType: ActiveVehicleType): number {
  if (vehicleType === 'van') return VAN_COURIER_CAPACITY;
  if (vehicleType === 'scooter') return SCOOTER_MODELS.scooter_cargo.capacity;
  return BIKE_COURIER_CAPACITY;
}

/** Returns the normalized list of owned delivery vans (falls back cleanly for legacy saves). */
export function getOwnedVans(state: OrderEconomyState): OwnedVan[] {
  if (Array.isArray(state.vans) && state.vans.length > 0) {
    return state.vans;
  }
  const legacyCount = Math.max(0, state.vansCount ?? state.deliveryVansCount ?? INITIAL_VANS);
  if (legacyCount > 0) {
    return createDefaultOwnedVans(legacyCount, DEFAULT_LEGACY_VAN_MODEL_ID);
  }
  return [];
}

/** Finds an owned delivery van by its 1-based fleet index (`Bus #1..#8`). */
export function getOwnedVanByIndex(
  state: OrderEconomyState,
  index: number
): OwnedVan | undefined {
  const vans = getOwnedVans(state);
  return vans.find((v) => v.index === index) ?? vans[index - 1];
}

/**
 * Returns the exact package carrying capacity for a concrete vehicle selection
 * (`5` for bicycle, `7`/`8` for scooter models, or `10..20` matching the specific `Bus #N` model).
 */
export function getVehicleCourierCapacityForSelection(
  state: OrderEconomyState,
  selection: ActiveVehicleSelection | null | undefined
): number {
  if (!selection || selection.type === 'bike') {
    return BIKE_COURIER_CAPACITY;
  }
  if (selection.type === 'scooter') {
    const ownedScooter = getOwnedScooterByIndex(state, selection.index);
    return getScooterModelSpec(ownedScooter?.modelId ?? DEFAULT_LEGACY_SCOOTER_MODEL_ID).capacity;
  }
  const ownedVan = getOwnedVanByIndex(state, selection.index);
  if (!ownedVan) {
    return VAN_MODELS[DEFAULT_LEGACY_VAN_MODEL_ID].capacity;
  }
  return getVanModelSpec(ownedVan.modelId).capacity;
}

// ============================================================================
// Courier Roster & Vehicle Assignment Helpers
// ============================================================================

/**
 * Returns whether a courier is qualified to drive the given vehicle type.
 * - Bicycles & Scooters: all couriers (Owner, bike_only, bike_and_van)
 * - Vans: only Właściciel (#1) and couriers with 'bike_and_van' qualification
 */
export function canCourierDriveVehicle(
  courier: Pick<CompanyCourier, 'isOwner' | 'qualification'>,
  vehicleType: ActiveVehicleType
): boolean {
  if (vehicleType === 'bike' || vehicleType === 'scooter') return true;
  return courier.isOwner || courier.qualification === 'bike_and_van';
}

/**
 * Returns the monthly salary in USD for a courier slot based on qualification profile:
 * - Kurier #1 (Właściciel): $0/mies. (Rower + Bus from start)
 * - Vacant/locked slot: $0/mies.
 * - Hired courier (#2–#6) with 'bike_only' qualification: $1 600/mies.
 * - Hired courier (#2–#6) with 'bike_and_van' qualification: $2 300/mies.
 */
export function getCourierMonthlySalary(
  isOwner: boolean,
  hired: boolean,
  qualification: CourierQualification = 'bike_only'
): number {
  if (isOwner || !hired) return 0;
  return qualification === 'bike_and_van' ? HIRED_VAN_DRIVER_SALARY : HIRED_BIKE_COURIER_SALARY;
}

export interface ProratedCourierSalaryInfo {
  fullMonthlySalary: number;
  effectiveSalary: number;
  isProrated: boolean;
  workedDays: number;
  daysInMonth: number;
}

function computeProratedSalaryAmount(
  fullMonthlySalary: number,
  hiredAtGameDay: number | null | undefined,
  referenceGameDay: number | undefined
): ProratedCourierSalaryInfo {
  if (fullMonthlySalary <= 0) {
    return {
      fullMonthlySalary: 0,
      effectiveSalary: 0,
      isProrated: false,
      workedDays: 0,
      daysInMonth: 30,
    };
  }

  if (
    typeof referenceGameDay !== 'number' ||
    !Number.isFinite(referenceGameDay) ||
    referenceGameDay < 1
  ) {
    return {
      fullMonthlySalary,
      effectiveSalary: fullMonthlySalary,
      isProrated: false,
      workedDays: 30,
      daysInMonth: 30,
    };
  }

  const refDate = getCalendarDateFromGameDay(Math.floor(referenceGameDay));
  const daysInMonth = POLISH_MONTHS[refDate.monthIndex]?.days ?? 30;
  const monthFirstGameDay = refDate.gameDay - (refDate.dayOfMonth - 1);
  const monthLastGameDay = monthFirstGameDay + daysInMonth - 1;

  // Legacy saves without a valid `hiredAtGameDay` fall back to the full monthly salary
  if (
    typeof hiredAtGameDay !== 'number' ||
    !Number.isFinite(hiredAtGameDay) ||
    hiredAtGameDay < 1
  ) {
    return {
      fullMonthlySalary,
      effectiveSalary: fullMonthlySalary,
      isProrated: false,
      workedDays: daysInMonth,
      daysInMonth,
    };
  }

  const hiredDay = Math.floor(hiredAtGameDay);
  if (hiredDay <= monthFirstGameDay) {
    return {
      fullMonthlySalary,
      effectiveSalary: fullMonthlySalary,
      isProrated: false,
      workedDays: daysInMonth,
      daysInMonth,
    };
  }

  if (hiredDay > monthLastGameDay) {
    return {
      fullMonthlySalary,
      effectiveSalary: 0,
      isProrated: true,
      workedDays: 0,
      daysInMonth,
    };
  }

  const workedDays = Math.max(1, Math.min(daysInMonth, monthLastGameDay - hiredDay + 1));
  const effectiveSalary = Math.round(fullMonthlySalary * (workedDays / daysInMonth));
  return {
    fullMonthlySalary,
    effectiveSalary,
    isProrated: workedDays < daysInMonth,
    workedDays,
    daysInMonth,
  };
}

/**
 * Computes a hired courier's salary for the calendar month containing `referenceGameDay`.
 * In the first partial month of employment (`hiredAtGameDay > 1st day of month`), salary is
 * prorated proportionally to worked days (`Math.round(monthlySalary * workedDays / daysInMonth)`).
 */
export function getCourierProratedSalaryForMonth(
  courier: Pick<CompanyCourier, 'isOwner' | 'hired' | 'qualification' | 'hiredAtGameDay'>,
  referenceGameDay?: number
): ProratedCourierSalaryInfo {
  const fullMonthlySalary = getCourierMonthlySalary(
    courier.isOwner,
    courier.hired,
    courier.qualification
  );
  return computeProratedSalaryAmount(fullMonthlySalary, courier.hiredAtGameDay, referenceGameDay);
}

export function vehiclesEqual(
  a: ActiveVehicleSelection | null | undefined,
  b: ActiveVehicleSelection | null | undefined
): boolean {
  return Boolean(a && b && a.type === b.type && a.index === b.index);
}

/** Lists all concrete vehicles currently owned by the company (Rower, Skuter, Bus). */
export function getOwnedFleetVehicles(state: OrderEconomyState): ActiveVehicleSelection[] {
  const bikesCount = getOwnedBikesCount(state);
  const ownedScooters = getOwnedScooters(state);
  const ownedVans = getOwnedVans(state);
  const list: ActiveVehicleSelection[] = [];
  for (let i = 1; i <= bikesCount; i++) {
    list.push({ type: 'bike', index: i });
  }
  for (const s of ownedScooters) {
    list.push({ type: 'scooter', index: s.index });
  }
  for (const v of ownedVans) {
    list.push({ type: 'van', index: v.index });
  }
  return list;
}

/** Finds a hired courier (optionally excluding `excludeSlotIndex`) currently assigned to `vehicle`. */
export function findCourierAssignedToVehicle(
  couriers: readonly CompanyCourier[],
  vehicle: ActiveVehicleSelection,
  excludeSlotIndex?: number
): CompanyCourier | null {
  for (const c of couriers) {
    if (!c.hired) continue;
    if (excludeSlotIndex !== undefined && c.slotIndex === excludeSlotIndex) continue;
    if (vehiclesEqual(c.assignedVehicle, vehicle)) {
      return c;
    }
  }
  return null;
}

/** Counts currently employed couriers across all 6 company slots (includes Kurier #1 Właściciel). */
export function countHiredCouriers(state: OrderEconomyState): number {
  if (state.couriers && state.couriers.length > 0) {
    return state.couriers.filter((c) => c.hired).length;
  }
  return state.employees.length;
}

function syncEmployeesFromCouriers(couriers: readonly CompanyCourier[]): CompanyEmployee[] {
  const result: CompanyEmployee[] = [];
  for (const c of couriers) {
    if (!c.hired) continue;
    const hasVanLicense = c.qualification === 'bike_and_van';
    result.push({
      id: c.isOwner ? 'emp-owner' : c.id,
      name: c.name,
      role: c.isOwner ? 'owner_bike_courier' : hasVanLicense ? 'van_driver' : 'bike_courier',
      isOwner: c.isOwner,
      monthlySalary: c.monthlySalary,
      monthlyInsurance: 0,
      hiredAtGameDay: c.hiredAtGameDay ?? 1,
    });
  }
  return result;
}

function createInitialCouriers(
  startGameDay: number,
  ownerVehicle: ActiveVehicleSelection
): CompanyCourier[] {
  return Array.from({ length: MAX_EMPLOYEES }, (_, idx) => {
    const slotIndex = idx + 1;
    const isOwner = slotIndex === 1;
    return {
      slotIndex,
      id: `courier-${slotIndex}`,
      name: isOwner ? 'Właściciel' : `Kurier #${slotIndex}`,
      isOwner,
      unlocked: isOwner,
      hired: isOwner,
      qualification: isOwner ? 'bike_and_van' : 'bike_only',
      assignedVehicle: isOwner ? { ...ownerVehicle } : null,
      monthlySalary: 0,
      hiredAtGameDay: isOwner ? startGameDay : null,
    };
  });
}

// ============================================================================
// Initial State Factory
// ============================================================================

export function createInitialOrderEconomyState(
  buildings: readonly Building[] = PROCEDURAL_BUILDINGS,
  initialSeed = 133742,
  randomSeed?: number
): OrderEconomyState {
  const startDate = getCalendarDateFromElapsedDays(0);

  const starterWarehouse = getWarehouseTierConfig(INITIAL_WAREHOUSE_TIER);
  const starterVehicle: ActiveVehicleSelection = { type: 'bike', index: 1 };
  const initialCouriers = createInitialCouriers(startDate.gameDay, starterVehicle);
  const initialEmployees = syncEmployeesFromCouriers(initialCouriers);
  const initialRandomRngSeed = (randomSeed ?? createClockRandomSeed()) >>> 0;
  const initialEventSchedule = rollRandomEventMinutesInDayRange(
    initialRandomRngSeed,
    RANDOM_EVENT_INITIAL_MIN_DAY,
    RANDOM_EVENT_INITIAL_MAX_DAY
  );

  const baseState: OrderEconomyState = {
    balance: INITIAL_BALANCE,
    completedOrdersCount: 0,
    annualSatisfactionSum: INITIAL_COMPANY_SATISFACTION,
    annualSatisfactionCount: 1,
    companySatisfaction: INITIAL_COMPANY_SATISFACTION,
    annualSatisfactionAvg: INITIAL_COMPANY_SATISFACTION,
    satisfactionHistory: [],
    annualStatsYear: startDate.year,
    currentMonthLedger: createEmptyCurrentMonthLedger(INITIAL_COMPANY_SATISFACTION),
    reputationLevel: 1,
    warehouseLevel: starterWarehouse.tier,
    warehouseTier: starterWarehouse.tier,
    warehouseCapacity: starterWarehouse.capacity,
    warehousePackages: 0,
    warehouseInventory: {},
    parkingSpots: INITIAL_PARKING_SPOTS,
    maxEmployees: INITIAL_MAX_EMPLOYEES,
    couriers: initialCouriers,
    employees: initialEmployees,
    bikesCount: INITIAL_BICYCLES,
    bicyclesCount: INITIAL_BICYCLES,
    bikeDurabilities: Array.from({ length: INITIAL_BICYCLES }, () => DEFAULT_VEHICLE_DURABILITY),
    scooters: [],
    scootersCount: INITIAL_SCOOTERS,
    vans: [],
    vansCount: INITIAL_VANS,
    deliveryVansCount: INITIAL_VANS,
    activeVehicle: starterVehicle,
    pendingVehicleRepairs: [],
    pendingOffers: [],
    activeOrders: [],
    archivedOrders: [],
    pendingMonthlyLongTermPayout: 0,
    monthlySettlements: [],
    recentWeeklySettlements: [],
    lastOfferGenerationGameDay: startDate.gameDay, // Day 1
    specialOfferHigherTierNext: false,
    lastProcessedMinutes: INITIAL_GAME_MINUTES,
    lastSettledMonthKey: startDate.monthKey, // "1-06" so 1 Czerwiec is not billed; 1 Lipiec is first
    nextOrderSeq: 1,
    rngState: initialSeed >>> 0,
    randomRngState: initialEventSchedule.nextState,
    weeklyPriorityOrder: createEmptyWeeklyPriorityOrder(),
    currentFuelPricePerLiter: BASE_FUEL_PRICE_PER_LITER,
    previousFuelPricePerLiter: BASE_FUEL_PRICE_PER_LITER,
    nextFuelPriceChangeGameDay: INITIAL_NEXT_FUEL_PRICE_CHANGE_GAME_DAY,
    quickBoxLicenseOwned: false,
    quickBoxes: [],
    unlockedCargoTier: 0,
    nextRandomEventMinutes: initialEventSchedule.minutes,
    activeRandomEvent: null,
    recentRandomEventIds: [],
    activeTemporaryEffects: [],
  };

  // Day 1 starts with 2 deterministic unread offers immediately available
  return generateOffersBatch(baseState, INITIAL_OFFERS_COUNT, INITIAL_GAME_MINUTES, buildings, false);
}

// ============================================================================
// Employee Salaries, Insurance, Monthly Cost Breakdown & Fleet Helpers
// ============================================================================

/**
 * Computes the complete monthly operating cost breakdown for the 1st-of-month settlement,
 * OrdersModal forecast, and CompanyModal summary:
 * - Base upkeep & tax by warehouse level: $350 (Poz. 1) / $440 (Poz. 2) / $540 (Poz. 3) / $680 (Poz. 4)
 *   (Base Poz. 1 includes the starter bicycle; owner salary is $0/mies.)
 * - Additional courier bicycles (2nd & 3rd bike): +$50/mies. insurance each
 * - Owned used delivery vans (20-package class): +$130/mies. insurance each
 * - Hired employees (future stages): monthly salaries
 */
export function calculateMonthlyCompanyCosts(
  state: OrderEconomyState,
  referenceGameDay?: number
): MonthlyCostBreakdown {
  const warehouseConfig = getWarehouseTierConfig(state.warehouseLevel ?? state.warehouseTier);
  const baseUpkeepAndTaxCost = warehouseConfig.monthlyUpkeepCost;
  const bikesCount = getOwnedBikesCount(state);
  const ownedScooters = getOwnedScooters(state);
  const ownedVans = getOwnedVans(state);
  const effectiveRefGameDay =
    typeof referenceGameDay === 'number' && Number.isFinite(referenceGameDay) && referenceGameDay >= 1
      ? Math.floor(referenceGameDay)
      : Math.floor(Math.max(0, state.lastProcessedMinutes) / MINUTES_PER_DAY) + 1;

  let salariesCost = 0;

  if (state.couriers && state.couriers.length > 0) {
    for (const courier of state.couriers) {
      salariesCost += getCourierProratedSalaryForMonth(courier, effectiveRefGameDay).effectiveSalary;
    }
  } else {
    for (const emp of state.employees) {
      if (!emp.isOwner) {
        salariesCost += computeProratedSalaryAmount(
          emp.monthlySalary,
          emp.hiredAtGameDay,
          effectiveRefGameDay
        ).effectiveSalary;
      }
    }
  }

  let scooterInsuranceRaw = 0;
  for (const scooter of ownedScooters) {
    scooterInsuranceRaw += getScooterModelSpec(scooter.modelId).monthlyInsurance;
  }

  let vanInsuranceRaw = 0;
  for (const van of ownedVans) {
    vanInsuranceRaw += getVanModelSpec(van.modelId).monthlyInsurance;
  }

  salariesCost = roundCurrency(salariesCost);
  const courierInsuranceCost = roundCurrency(bikesCount * COURIER_INSURANCE_COST);
  const scooterInsuranceCost = roundCurrency(scooterInsuranceRaw);
  const vanInsuranceCost = roundCurrency(vanInsuranceRaw);
  const insuranceCost = roundCurrency(courierInsuranceCost + scooterInsuranceCost + vanInsuranceCost);
  const totalFixedCosts = roundCurrency(baseUpkeepAndTaxCost + salariesCost + insuranceCost);

  return {
    baseUpkeepAndTaxCost,
    salariesCost,
    courierInsuranceCost,
    scooterInsuranceCost,
    vanInsuranceCost,
    insuranceCost,
    totalFixedCosts,
  };
}

/**
 * Purchases an additional bicycle ($450 each) within the shared 4-slot two-wheeler shelter.
 */
export function purchaseBicycle(state: OrderEconomyState): UpgradePurchaseResult {
  const currentBikes = getOwnedBikesCount(state);
  if (getTotalTwoWheelersCount(state) >= MAX_TWO_WHEELERS) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < BICYCLE_PURCHASE_COST) {
    return { state, purchased: false, cost: BICYCLE_PURCHASE_COST, reason: 'insufficient_funds' };
  }

  const nextBikes = currentBikes + 1;
  const normalizedBikeDurabilities = getNormalizedBikeDurabilities(state, currentBikes);
  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - BICYCLE_PURCHASE_COST),
      bikesCount: nextBikes,
      bicyclesCount: nextBikes,
      bikeDurabilities: [...normalizedBikeDurabilities, DEFAULT_VEHICLE_DURABILITY],
    },
    purchased: true,
    cost: BICYCLE_PURCHASE_COST,
  };
}

/**
 * Purchases a courier scooter (City or Cargo) within the shared 4-slot two-wheeler shelter.
 */
export function purchaseScooter(
  state: OrderEconomyState,
  modelId: ScooterModelId = DEFAULT_LEGACY_SCOOTER_MODEL_ID
): UpgradePurchaseResult {
  const spec = getScooterModelSpec(modelId);
  if (getTotalTwoWheelersCount(state) >= MAX_TWO_WHEELERS) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < spec.purchasePrice) {
    return { state, purchased: false, cost: spec.purchasePrice, reason: 'insufficient_funds' };
  }

  const existingScooters = getOwnedScooters(state);
  const nextIndex = existingScooters.length + 1;
  const nextScooters: OwnedScooter[] = [
    ...existingScooters,
    createOwnedScooter(nextIndex, spec.id),
  ];

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - spec.purchasePrice),
      scooters: nextScooters,
      scootersCount: nextScooters.length,
    },
    purchased: true,
    cost: spec.purchasePrice,
  };
}

// ============================================================================
// Vehicle Durability, Dynamic Repair Cost & Service Queue Helpers
// ============================================================================

export function makeVehicleRepairTaskId(vehicle: ActiveVehicleSelection): string {
  return `repair:${vehicle.type}:${vehicle.index}`;
}

export function getNormalizedBikeDurabilities(
  state: OrderEconomyState,
  bikesCountOverride?: number
): number[] {
  const count = Math.max(
    0,
    Math.min(MAX_TWO_WHEELERS, bikesCountOverride ?? getOwnedBikesCount(state))
  );
  const raw = Array.isArray(state.bikeDurabilities) ? state.bikeDurabilities : [];
  return Array.from({ length: count }, (_, idx) =>
    typeof raw[idx] === 'number' && Number.isFinite(raw[idx])
      ? clampVehicleDurability(raw[idx])
      : DEFAULT_VEHICLE_DURABILITY
  );
}

/** Returns current durability (0–100) for any owned bicycle, scooter, or delivery van. */
export function getVehicleDurability(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): number {
  if (!vehicle) return DEFAULT_VEHICLE_DURABILITY;
  if (vehicle.type === 'bike') {
    const durabilities = getNormalizedBikeDurabilities(state);
    return durabilities[vehicle.index - 1] ?? DEFAULT_VEHICLE_DURABILITY;
  }
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    if (!scooter) return DEFAULT_VEHICLE_DURABILITY;
    return typeof scooter.durability === 'number' && Number.isFinite(scooter.durability)
      ? clampVehicleDurability(scooter.durability)
      : DEFAULT_VEHICLE_DURABILITY;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  if (!van) return DEFAULT_VEHICLE_DURABILITY;
  return typeof van.durability === 'number' && Number.isFinite(van.durability)
    ? clampVehicleDurability(van.durability)
    : DEFAULT_VEHICLE_DURABILITY;
}

/** Returns the cruising speed multiplier for a vehicle (0.8 at or below 25% durability, otherwise 1.0). */
export function getVehicleDurabilitySpeedMultiplier(durability: number): number {
  return durability <= LOW_DURABILITY_SPEED_THRESHOLD ? LOW_DURABILITY_SPEED_MULTIPLIER : 1;
}

/** Returns fuel tank capacity in liters for a concrete vehicle (0 for bicycles). */
export function getVehicleFuelTankCapacity(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): number {
  if (!vehicle || vehicle.type === 'bike') return 0;
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    return getScooterModelSpec(scooter?.modelId ?? DEFAULT_LEGACY_SCOOTER_MODEL_ID)
      .fuelTankCapacityLiters;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  return getVanModelSpec(van?.modelId ?? DEFAULT_LEGACY_VAN_MODEL_ID).fuelTankCapacityLiters;
}

/** Returns current fuel level in liters for a concrete vehicle (0 for bicycles). */
export function getVehicleFuelLiters(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): number {
  if (!vehicle || vehicle.type === 'bike') return 0;
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    if (!scooter) return 0;
    const cap = getScooterModelSpec(scooter.modelId).fuelTankCapacityLiters;
    return typeof scooter.fuelLiters === 'number' && Number.isFinite(scooter.fuelLiters)
      ? clampFuelLiters(scooter.fuelLiters, cap)
      : cap;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  if (!van) return 0;
  const cap = getVanModelSpec(van.modelId).fuelTankCapacityLiters;
  return typeof van.fuelLiters === 'number' && Number.isFinite(van.fuelLiters)
    ? clampFuelLiters(van.fuelLiters, cap)
    : cap;
}

/** Returns fuel burn rate in liters per 1 world pixel driven (0 for bicycles). */
export function getVehicleFuelBurnPerWorldPx(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): number {
  if (vehicle.type === 'bike') return 0;
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    const rate = getScooterModelSpec(
      scooter?.modelId ?? DEFAULT_LEGACY_SCOOTER_MODEL_ID
    ).fuelConsumptionRate;
    return BASE_FUEL_BURN_LITERS_PER_WORLD_PX * rate;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  const rate = getVanModelSpec(van?.modelId ?? DEFAULT_LEGACY_VAN_MODEL_ID).fuelConsumptionRate;
  return BASE_FUEL_BURN_LITERS_PER_WORLD_PX * rate;
}

/**
 * Returns the speed multiplier due to fuel level:
 * - Bicycles: always 1.0
 * - Motorized vehicles with fuelLiters <= 0: 0.5x (reserve limp mode — never halts mid-road)
 * - Motorized vehicles with fuelLiters > 0: 1.0
 */
export function getVehicleFuelSpeedMultiplier(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): number {
  if (!vehicle || vehicle.type === 'bike') return 1;
  return getVehicleFuelLiters(state, vehicle) <= 0 ? EMPTY_FUEL_SPEED_MULTIPLIER : 1;
}

export interface VehicleRefuelQuote {
  tankCapacity: number;
  currentFuel: number;
  fillRatio: number;
  litersNeeded: number;
  cost: number;
}

/**
 * Computes exact missing liters, current fill ratio, and USD cost to refuel `vehicle`
 * up to `targetFillRatio` (default 1.0 = full tank) at `state.currentFuelPricePerLiter`.
 */
export function calculateVehicleRefuelCost(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection,
  targetFillRatio = 1
): VehicleRefuelQuote {
  if (vehicle.type === 'bike') {
    return { tankCapacity: 0, currentFuel: 0, fillRatio: 1, litersNeeded: 0, cost: 0 };
  }
  const tankCapacity = getVehicleFuelTankCapacity(state, vehicle);
  if (tankCapacity <= 0) {
    return { tankCapacity: 0, currentFuel: 0, fillRatio: 1, litersNeeded: 0, cost: 0 };
  }
  const currentFuel = getVehicleFuelLiters(state, vehicle);
  const clampedTarget = Math.max(0, Math.min(1, Number.isFinite(targetFillRatio) ? targetFillRatio : 1));
  const targetLiters = tankCapacity * clampedTarget;
  const litersNeeded = Math.max(0, targetLiters - currentFuel);
  const pricePerLiter =
    typeof state.currentFuelPricePerLiter === 'number' &&
    Number.isFinite(state.currentFuelPricePerLiter)
      ? state.currentFuelPricePerLiter
      : BASE_FUEL_PRICE_PER_LITER;
  const cost = litersNeeded > 0.001 ? roundCurrency(litersNeeded * pricePerLiter) : 0;

  return {
    tankCapacity,
    currentFuel,
    fillRatio: Math.max(0, Math.min(1, currentFuel / tankCapacity)),
    litersNeeded,
    cost,
  };
}

/**
 * Refuels a scooter or delivery van up to `targetFillRatio` (default 1.0 = full tank),
 * charging missing liters at `state.currentFuelPricePerLiter` and deducting from `balance`.
 */
export function refuelVehicleInEconomy(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection,
  targetFillRatio = 1
): VehicleRefuelResult {
  if (vehicle.type === 'bike') {
    return { state, refueled: false, litersAdded: 0, cost: 0, reason: 'not_applicable' };
  }

  const clampedRatio = Math.max(0, Math.min(1, Number.isFinite(targetFillRatio) ? targetFillRatio : 1));
  const pricePerLiter =
    typeof state.currentFuelPricePerLiter === 'number' &&
    Number.isFinite(state.currentFuelPricePerLiter)
      ? state.currentFuelPricePerLiter
      : BASE_FUEL_PRICE_PER_LITER;

  if (vehicle.type === 'scooter') {
    const scooters = getOwnedScooters(state);
    const idx = scooters.findIndex((s) => s.index === vehicle.index);
    if (idx === -1) {
      return { state, refueled: false, litersAdded: 0, cost: 0, reason: 'not_found' };
    }
    const scooter = scooters[idx];
    const cap = getScooterModelSpec(scooter.modelId).fuelTankCapacityLiters;
    const currentFuel = clampFuelLiters(scooter.fuelLiters, cap);
    const targetLiters = cap * clampedRatio;
    const litersNeeded = Math.max(0, targetLiters - currentFuel);
    if (litersNeeded <= 0.001) {
      return { state, refueled: false, litersAdded: 0, cost: 0, reason: 'already_full' };
    }
    const cost = roundCurrency(litersNeeded * pricePerLiter);
    if (state.balance < cost) {
      return { state, refueled: false, litersAdded: 0, cost, reason: 'insufficient_funds' };
    }
    const nextScooters = scooters.map((s, i) =>
      i === idx ? { ...s, fuelLiters: clampFuelLiters(targetLiters, cap) } : s
    );
    const baseLedger =
      state.currentMonthLedger ??
      createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);
    return {
      state: {
        ...state,
        balance: roundCurrency(state.balance - cost),
        scooters: nextScooters,
        scootersCount: nextScooters.length,
        currentMonthLedger: {
          ...baseLedger,
          fuelExpenses: roundCurrency(baseLedger.fuelExpenses + cost),
        },
      },
      refueled: true,
      litersAdded: litersNeeded,
      cost,
    };
  }

  const vans = getOwnedVans(state);
  const idx = vans.findIndex((v) => v.index === vehicle.index);
  if (idx === -1) {
    return { state, refueled: false, litersAdded: 0, cost: 0, reason: 'not_found' };
  }
  const van = vans[idx];
  const cap = getVanModelSpec(van.modelId).fuelTankCapacityLiters;
  const currentFuel = clampFuelLiters(van.fuelLiters, cap);
  const targetLiters = cap * clampedRatio;
  const litersNeeded = Math.max(0, targetLiters - currentFuel);
  if (litersNeeded <= 0.001) {
    return { state, refueled: false, litersAdded: 0, cost: 0, reason: 'already_full' };
  }
  const cost = roundCurrency(litersNeeded * pricePerLiter);
  if (state.balance < cost) {
    return { state, refueled: false, litersAdded: 0, cost, reason: 'insufficient_funds' };
  }
  const nextVans = vans.map((v, i) =>
    i === idx ? { ...v, fuelLiters: clampFuelLiters(targetLiters, cap) } : v
  );
  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);
  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - cost),
      vans: nextVans,
      vansCount: nextVans.length,
      deliveryVansCount: nextVans.length,
      currentMonthLedger: {
        ...baseLedger,
        fuelExpenses: roundCurrency(baseLedger.fuelExpenses + cost),
      },
    },
    refueled: true,
    litersAdded: litersNeeded,
    cost,
  };
}

/** Returns wear rate (% durability lost per world pixel driven) for the concrete vehicle. */
export function getVehicleWearPerWorldPx(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): number {
  if (vehicle.type === 'bike') {
    return BIKE_WEAR_PER_WORLD_PX;
  }
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    return scooter?.modelId === 'scooter_cargo'
      ? SCOOTER_CARGO_WEAR_PER_WORLD_PX
      : SCOOTER_CITY_WEAR_PER_WORLD_PX;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  const condition = van?.condition ?? 'used';
  return condition === 'new' ? NEW_VAN_WEAR_PER_WORLD_PX : USED_VAN_WEAR_PER_WORLD_PX;
}

/**
 * Dynamic repair cost scaling with wear (100 - durability) and vehicle class/model:
 * - Bicycle: -50% (at 50% wear: ~$29)
 * - City Scooter: 0.6x (at 50% wear: ~$65)
 * - Cargo Scooter: 0.65x (at 50% wear: ~$95)
 * - Vans (Used & New): 0.75x (at 50% wear: ~$203–$338 depending on tier)
 */
export function calculateVehicleRepairCost(
  vehicleType: ActiveVehicleType,
  durability: number,
  modelId?: VanModelId | ScooterModelId
): number {
  const clamped = clampVehicleDurability(durability);
  const wear = Math.max(0, 100 - clamped);
  if (wear <= 0.01) return 0;

  if (vehicleType === 'bike') {
    return Math.max(1, Math.round((12 + wear * 0.9) * BIKE_REPAIR_COST_MULTIPLIER));
  }

  if (vehicleType === 'scooter') {
    const scooterId: ScooterModelId =
      modelId === 'scooter_cargo' ? 'scooter_cargo' : 'scooter_city';
    if (scooterId === 'scooter_cargo') {
      return Math.max(1, Math.round((26 + wear * 2.4) * SCOOTER_CARGO_REPAIR_COST_MULTIPLIER));
    }
    return Math.max(1, Math.round((18 + wear * 1.8) * SCOOTER_CITY_REPAIR_COST_MULTIPLIER));
  }

  const vanModel: VanModelId = (modelId as VanModelId | undefined) ?? DEFAULT_LEGACY_VAN_MODEL_ID;
  const vanRates: Record<VanModelId, { base: number; perWearPct: number }> = {
    used_lite: { base: 45, perWearPct: 4.5 },
    used_standard: { base: 55, perWearPct: 5.3 },
    used_pro: { base: 65, perWearPct: 6.3 },
    new_lite: { base: 60, perWearPct: 5.4 },
    new_standard: { base: 70, perWearPct: 6.4 },
    new_pro: { base: 80, perWearPct: 7.4 },
  };
  const rate = vanRates[vanModel] ?? vanRates[DEFAULT_LEGACY_VAN_MODEL_ID];
  return Math.max(1, Math.round((rate.base + wear * rate.perWearPct) * VAN_REPAIR_COST_MULTIPLIER));
}

/** Lists all currently queued/pending vehicle repair tasks. */
export function getPendingVehicleRepairs(state: OrderEconomyState): VehicleRepairTask[] {
  return Array.isArray(state.pendingVehicleRepairs) ? state.pendingVehicleRepairs : [];
}

/** Finds a pending repair task for the given vehicle, if any. */
export function getPendingRepairForVehicle(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): VehicleRepairTask | null {
  if (!vehicle) return null;
  const repairs = getPendingVehicleRepairs(state);
  return repairs.find((r) => vehiclesEqual(r.vehicle, vehicle)) ?? null;
}

/** Returns true if the given vehicle is queued for or undergoing mechanic repair. */
export function isVehicleRepairPending(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection | null | undefined
): boolean {
  return getPendingRepairForVehicle(state, vehicle) !== null;
}

/**
 * Checks whether a qualified hired courier is currently assigned to drive `vehicle`
 * to the Mechanic Garage.
 */
export function getRepairCourierReadiness(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): { ready: boolean; courier: CompanyCourier | null; reason?: 'no_courier' | 'no_van_license' } {
  const assigned = findCourierAssignedToVehicle(state.couriers ?? [], vehicle);
  if (!assigned) {
    return { ready: false, courier: null, reason: 'no_courier' };
  }
  if (!canCourierDriveVehicle(assigned, vehicle.type)) {
    return { ready: false, courier: assigned, reason: 'no_van_license' };
  }
  return { ready: true, courier: assigned };
}

/**
 * Orders a mechanic repair for `vehicle` if durability < 80%, not already pending, and cash covers cost.
 * Deducts repair cost immediately and adds a repair task to today's Plan tygodnia.
 */
export function requestVehicleRepair(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection,
  currentGameDay?: number
): VehicleRepairRequestResult {
  const bikesCount = getOwnedBikesCount(state);
  const ownedScooters = getOwnedScooters(state);
  const ownedVans = getOwnedVans(state);

  let repairModelId: VanModelId | ScooterModelId | undefined;
  if (vehicle.type === 'bike') {
    if (!Number.isInteger(vehicle.index) || vehicle.index < 1 || vehicle.index > bikesCount) {
      return { state, queued: false, cost: 0, reason: 'not_found' };
    }
  } else if (vehicle.type === 'scooter') {
    const ownedScooter = getOwnedScooterByIndex(state, vehicle.index);
    if (!ownedScooter || vehicle.index < 1 || vehicle.index > ownedScooters.length) {
      return { state, queued: false, cost: 0, reason: 'not_found' };
    }
    repairModelId = ownedScooter.modelId;
  } else {
    const ownedVan = getOwnedVanByIndex(state, vehicle.index);
    if (!ownedVan || vehicle.index < 1 || vehicle.index > ownedVans.length) {
      return { state, queued: false, cost: 0, reason: 'not_found' };
    }
    repairModelId = ownedVan.modelId;
  }

  if (isVehicleRepairPending(state, vehicle)) {
    return { state, queued: false, cost: 0, reason: 'already_pending' };
  }

  const durability = getVehicleDurability(state, vehicle);
  if (durability >= REPAIR_AVAILABLE_DURABILITY_THRESHOLD) {
    return { state, queued: false, cost: 0, reason: 'above_threshold' };
  }

  const cost = calculateVehicleRepairCost(vehicle.type, durability, repairModelId);
  if (state.balance < cost) {
    return { state, queued: false, cost, reason: 'insufficient_funds' };
  }

  const gameDay =
    currentGameDay ?? Math.floor(state.lastProcessedMinutes / MINUTES_PER_DAY) + 1;
  const newTask: VehicleRepairTask = {
    id: makeVehicleRepairTaskId(vehicle),
    vehicle: { type: vehicle.type, index: vehicle.index },
    requestedAtGameDay: gameDay,
    costPaid: cost,
  };

  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);
  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - cost),
      pendingVehicleRepairs: [...getPendingVehicleRepairs(state), newTask],
      currentMonthLedger: {
        ...baseLedger,
        repairExpenses: roundCurrency(baseLedger.repairExpenses + cost),
      },
    },
    queued: true,
    cost,
  };
}

/**
 * Applies batched distance-driven wear deltas to one or more vehicles cleanly in a single immutable update.
 */
export function applyVehicleWearBatch(
  state: OrderEconomyState,
  wearEntries: ReadonlyArray<{
    vehicle: ActiveVehicleSelection;
    distancePx: number;
    wearMultiplier?: number;
  }>
): OrderEconomyState {
  if (wearEntries.length === 0) return state;

  let nextBikeDurabilities: number[] | null = null;
  let nextScooters: OwnedScooter[] | null = null;
  let nextVans: OwnedVan[] | null = null;
  let changed = false;

  for (const entry of wearEntries) {
    if (!Number.isFinite(entry.distancePx) || entry.distancePx <= 0) continue;
    const rate = getVehicleWearPerWorldPx(state, entry.vehicle);
    const wearMult =
      typeof entry.wearMultiplier === 'number' && Number.isFinite(entry.wearMultiplier)
        ? Math.max(0.5, Math.min(1.5, entry.wearMultiplier))
        : 1;
    const wearDelta = entry.distancePx * rate * wearMult;
    const fuelBurnDelta = entry.distancePx * getVehicleFuelBurnPerWorldPx(state, entry.vehicle);
    if (wearDelta <= 0 && fuelBurnDelta <= 0) continue;

    if (entry.vehicle.type === 'bike') {
      const idx = entry.vehicle.index - 1;
      const baseBikes: number[] = nextBikeDurabilities ?? getNormalizedBikeDurabilities(state);
      if (idx < 0 || idx >= baseBikes.length) continue;
      const prevDur = baseBikes[idx];
      const nextDur = clampVehicleDurability(prevDur - wearDelta);
      if (nextDur !== prevDur) {
        const updatedBikes: number[] = nextBikeDurabilities ?? [...baseBikes];
        updatedBikes[idx] = nextDur;
        nextBikeDurabilities = updatedBikes;
        changed = true;
      }
    } else if (entry.vehicle.type === 'scooter') {
      const baseScooters: OwnedScooter[] = nextScooters ?? getOwnedScooters(state);
      const targetIdx = baseScooters.findIndex((s) => s.index === entry.vehicle.index);
      if (targetIdx === -1) continue;
      const targetScooter = baseScooters[targetIdx];
      const prevDur =
        typeof targetScooter.durability === 'number'
          ? targetScooter.durability
          : DEFAULT_VEHICLE_DURABILITY;
      const nextDur = clampVehicleDurability(prevDur - wearDelta);
      const cap = getScooterModelSpec(targetScooter.modelId).fuelTankCapacityLiters;
      const prevFuel =
        typeof targetScooter.fuelLiters === 'number' && Number.isFinite(targetScooter.fuelLiters)
          ? clampFuelLiters(targetScooter.fuelLiters, cap)
          : cap;
      const nextFuel = clampFuelLiters(prevFuel - fuelBurnDelta, cap);
      if (nextDur !== prevDur || nextFuel !== prevFuel) {
        const updatedScooters: OwnedScooter[] = nextScooters ?? baseScooters.map((s) => ({ ...s }));
        updatedScooters[targetIdx] = {
          ...updatedScooters[targetIdx],
          durability: nextDur,
          fuelLiters: nextFuel,
        };
        nextScooters = updatedScooters;
        changed = true;
      }
    } else {
      const baseVans: OwnedVan[] = nextVans ?? getOwnedVans(state);
      const targetIdx = baseVans.findIndex((v) => v.index === entry.vehicle.index);
      if (targetIdx === -1) continue;
      const targetVan = baseVans[targetIdx];
      const prevDur =
        typeof targetVan.durability === 'number'
          ? targetVan.durability
          : DEFAULT_VEHICLE_DURABILITY;
      const nextDur = clampVehicleDurability(prevDur - wearDelta);
      const cap = getVanModelSpec(targetVan.modelId).fuelTankCapacityLiters;
      const prevFuel =
        typeof targetVan.fuelLiters === 'number' && Number.isFinite(targetVan.fuelLiters)
          ? clampFuelLiters(targetVan.fuelLiters, cap)
          : cap;
      const nextFuel = clampFuelLiters(prevFuel - fuelBurnDelta, cap);
      if (nextDur !== prevDur || nextFuel !== prevFuel) {
        const updatedVans: OwnedVan[] = nextVans ?? baseVans.map((v) => ({ ...v }));
        updatedVans[targetIdx] = {
          ...updatedVans[targetIdx],
          durability: nextDur,
          fuelLiters: nextFuel,
        };
        nextVans = updatedVans;
        changed = true;
      }
    }
  }

  if (!changed) return state;

  return {
    ...state,
    ...(nextBikeDurabilities ? { bikeDurabilities: nextBikeDurabilities } : {}),
    ...(nextScooters ? { scooters: nextScooters, scootersCount: nextScooters.length } : {}),
    ...(nextVans ? { vans: nextVans } : {}),
  };
}

/**
 * Completes a mechanic repair for `vehicle`: restores durability to 100%, removes the task
 * from `pendingVehicleRepairs`, and cleans its task ID from `weeklyPriorityOrder`.
 */
export function completeVehicleRepair(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): OrderEconomyState {
  const repairTaskId = makeVehicleRepairTaskId(vehicle);
  const nextPendingRepairs = getPendingVehicleRepairs(state).filter(
    (r) => !vehiclesEqual(r.vehicle, vehicle) && r.id !== repairTaskId
  );

  let nextBikeDurabilities = getNormalizedBikeDurabilities(state);
  let nextScooters = getOwnedScooters(state);
  let nextVans = getOwnedVans(state);

  if (vehicle.type === 'bike') {
    const idx = vehicle.index - 1;
    if (idx >= 0 && idx < nextBikeDurabilities.length) {
      nextBikeDurabilities = [...nextBikeDurabilities];
      nextBikeDurabilities[idx] = DEFAULT_VEHICLE_DURABILITY;
    }
  } else if (vehicle.type === 'scooter') {
    nextScooters = nextScooters.map((s) =>
      s.index === vehicle.index ? { ...s, durability: DEFAULT_VEHICLE_DURABILITY } : s
    );
  } else {
    nextVans = nextVans.map((v) =>
      v.index === vehicle.index ? { ...v, durability: DEFAULT_VEHICLE_DURABILITY } : v
    );
  }

  const nextWeeklyPriority: Record<number, string[]> = {};
  for (let wd = 0; wd < 7; wd++) {
    nextWeeklyPriority[wd] = (state.weeklyPriorityOrder[wd] ?? []).filter(
      (id) => id !== repairTaskId
    );
  }

  return {
    ...state,
    bikeDurabilities: nextBikeDurabilities,
    scooters: nextScooters,
    scootersCount: nextScooters.length,
    vans: nextVans,
    pendingVehicleRepairs: nextPendingRepairs,
    weeklyPriorityOrder: nextWeeklyPriority,
  };
}

/**
 * Purchases a delivery van of the chosen `modelId` (Used/New × Lite/Standard/Pro)
 * if a free Base parking spot (`parkingSpots`) is available and balance covers the purchase price.
 */
export function purchaseVan(
  state: OrderEconomyState,
  modelId: VanModelId = DEFAULT_LEGACY_VAN_MODEL_ID
): UpgradePurchaseResult {
  const spec = getVanModelSpec(modelId);
  const existingVans = getOwnedVans(state);
  const currentVans = existingVans.length;
  if (currentVans >= MAX_VANS) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (currentVans >= state.parkingSpots) {
    return { state, purchased: false, cost: spec.purchasePrice, reason: 'no_parking_spot' };
  }
  if (state.balance < spec.purchasePrice) {
    return { state, purchased: false, cost: spec.purchasePrice, reason: 'insufficient_funds' };
  }

  const nextIndex = currentVans + 1;
  const nextVans: OwnedVan[] = [...existingVans, createOwnedVan(nextIndex, spec.id)];
  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - spec.purchasePrice),
      vans: nextVans,
      vansCount: nextVans.length,
      deliveryVansCount: nextVans.length,
    },
    purchased: true,
    cost: spec.purchasePrice,
  };
}

/**
 * Backwards-compatible alias for purchasing a Used Standard delivery van.
 */
export function purchaseUsedVan(state: OrderEconomyState): UpgradePurchaseResult {
  return purchaseVan(state, DEFAULT_LEGACY_VAN_MODEL_ID);
}

export interface VehicleSellResult {
  state: OrderEconomyState;
  sold: boolean;
  refund: number;
  reason?: 'not_found' | 'last_vehicle' | 'in_route' | 'repair_pending';
}

/**
 * Returns the 30% resale refund for any owned vehicle in the fleet (bike, scooter, or van).
 */
export function getVehicleSellRefund(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): number {
  if (vehicle.type === 'bike') {
    return getBicycleResaleValue();
  }
  if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    return scooter ? getScooterResaleValue(scooter.modelId) : 0;
  }
  const van = getOwnedVanByIndex(state, vehicle.index);
  return van ? getVanResaleValue(van.modelId) : 0;
}

/**
 * Sells an owned vehicle (bicycle, scooter, or van) for 30% of its catalog purchase price.
 * Blocked when the vehicle is currently in route, awaiting/undergoing repair, or is the
 * last remaining vehicle in the entire company.
 */
export function sellVehicle(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection,
  inRouteVehicles: readonly ActiveVehicleSelection[] = []
): VehicleSellResult {
  if (!Number.isInteger(vehicle.index) || vehicle.index < 1) {
    return { state, sold: false, refund: 0, reason: 'not_found' };
  }

  const bikesCount = getOwnedBikesCount(state);
  const ownedScooters = getOwnedScooters(state);
  const ownedVans = getOwnedVans(state);

  let refund = 0;
  if (vehicle.type === 'bike') {
    if (vehicle.index > bikesCount) {
      return { state, sold: false, refund: 0, reason: 'not_found' };
    }
    refund = getBicycleResaleValue();
  } else if (vehicle.type === 'scooter') {
    const scooter = getOwnedScooterByIndex(state, vehicle.index);
    if (!scooter || vehicle.index > ownedScooters.length) {
      return { state, sold: false, refund: 0, reason: 'not_found' };
    }
    refund = getScooterResaleValue(scooter.modelId);
  } else {
    const van = getOwnedVanByIndex(state, vehicle.index);
    if (!van || vehicle.index > ownedVans.length) {
      return { state, sold: false, refund: 0, reason: 'not_found' };
    }
    refund = getVanResaleValue(van.modelId);
  }

  if (getTotalOwnedVehiclesCount(state) <= 1) {
    return { state, sold: false, refund: 0, reason: 'last_vehicle' };
  }
  if (inRouteVehicles.some((v) => vehiclesEqual(v, vehicle))) {
    return { state, sold: false, refund: 0, reason: 'in_route' };
  }
  if (isVehicleRepairPending(state, vehicle)) {
    return { state, sold: false, refund: 0, reason: 'repair_pending' };
  }

  let nextBikeDurabilities = getNormalizedBikeDurabilities(state, bikesCount);
  let nextBikesCount = bikesCount;
  let nextScooters = ownedScooters;
  let nextVans = ownedVans;

  if (vehicle.type === 'bike') {
    nextBikeDurabilities = nextBikeDurabilities.filter((_, idx) => idx !== vehicle.index - 1);
    nextBikesCount = nextBikeDurabilities.length;
  } else if (vehicle.type === 'scooter') {
    nextScooters = ownedScooters
      .filter((s) => s.index !== vehicle.index)
      .map((s, idx) => ({
        ...s,
        index: idx + 1,
        id: `scooter-${idx + 1}`,
      }));
  } else {
    nextVans = ownedVans
      .filter((v) => v.index !== vehicle.index)
      .map((v, idx) => ({
        ...v,
        index: idx + 1,
        id: `van-${idx + 1}`,
      }));
  }

  const remapSelectionAfterSale = (
    sel: ActiveVehicleSelection | null | undefined
  ): ActiveVehicleSelection | null => {
    if (!sel) return null;
    if (vehiclesEqual(sel, vehicle)) return null;
    if (sel.type === vehicle.type && sel.index > vehicle.index) {
      return { type: sel.type, index: sel.index - 1 };
    }
    return sel;
  };

  let nextCouriers = state.couriers.map((c) => ({
    ...c,
    assignedVehicle: remapSelectionAfterSale(c.assignedVehicle),
  }));

  // If the Owner's vehicle was sold, auto-assign the first free remaining vehicle so Owner stays operational when possible
  const owner = nextCouriers.find((c) => c.isOwner);
  let nextActiveVehicle: ActiveVehicleSelection =
    remapSelectionAfterSale(state.activeVehicle) ?? { type: 'bike', index: 1 };

  const tempFleetState: OrderEconomyState = {
    ...state,
    bikesCount: nextBikesCount,
    bicyclesCount: nextBikesCount,
    bikeDurabilities: nextBikeDurabilities,
    scooters: nextScooters,
    scootersCount: nextScooters.length,
    vans: nextVans,
    vansCount: nextVans.length,
    deliveryVansCount: nextVans.length,
    couriers: nextCouriers,
  };

  const remainingVehicles = getOwnedFleetVehicles(tempFleetState);
  if (owner && owner.assignedVehicle === null) {
    const firstFreeForOwner = remainingVehicles.find(
      (candidate) => findCourierAssignedToVehicle(nextCouriers, candidate, owner.slotIndex) === null
    );
    if (firstFreeForOwner) {
      nextCouriers = nextCouriers.map((c) =>
        c.isOwner ? { ...c, assignedVehicle: firstFreeForOwner } : c
      );
      nextActiveVehicle = firstFreeForOwner;
    } else if (remainingVehicles.length > 0) {
      nextActiveVehicle = remainingVehicles[0];
    }
  } else if (owner?.assignedVehicle) {
    nextActiveVehicle = owner.assignedVehicle;
  } else if (remainingVehicles.length > 0) {
    nextActiveVehicle = remainingVehicles[0];
  }

  // Re-map any pending repairs & weeklyPriorityOrder repair IDs whose vehicle index shifted down
  const idRenameMap = new Map<string, string>();
  const nextPendingRepairs = getPendingVehicleRepairs(state)
    .map((task) => {
      const remapped = remapSelectionAfterSale(task.vehicle);
      if (!remapped) return null;
      const nextId = makeVehicleRepairTaskId(remapped);
      if (nextId !== task.id) {
        idRenameMap.set(task.id, nextId);
      }
      return {
        ...task,
        id: nextId,
        vehicle: remapped,
      };
    })
    .filter((task): task is VehicleRepairTask => task !== null);

  let nextWeeklyPriority = state.weeklyPriorityOrder;
  if (idRenameMap.size > 0) {
    const updatedPriority: Record<number, string[]> = {};
    for (let wd = 0; wd < 7; wd++) {
      updatedPriority[wd] = (state.weeklyPriorityOrder[wd] ?? []).map(
        (id) => idRenameMap.get(id) ?? id
      );
    }
    nextWeeklyPriority = updatedPriority;
  }

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance + refund),
      bikesCount: nextBikesCount,
      bicyclesCount: nextBikesCount,
      bikeDurabilities: nextBikeDurabilities,
      scooters: nextScooters,
      scootersCount: nextScooters.length,
      vans: nextVans,
      vansCount: nextVans.length,
      deliveryVansCount: nextVans.length,
      couriers: nextCouriers,
      employees: syncEmployeesFromCouriers(nextCouriers),
      activeVehicle: nextActiveVehicle,
      pendingVehicleRepairs: nextPendingRepairs,
      weeklyPriorityOrder: nextWeeklyPriority,
    },
    sold: true,
    refund,
  };
}

/**
 * Assigns a specific vehicle from the owned fleet (or `null` = "Brak pojazdu" for slots #2–#6)
 * to the courier in `slotIndex`. Enforces strict uniqueness (one vehicle per courier) and
 * keeps Kurier #1 (Właściciel) synchronized with `state.activeVehicle`.
 * Caller enforces that the target courier is currently at Base.
 */
export function assignCourierVehicle(
  state: OrderEconomyState,
  slotIndex: number,
  vehicle: ActiveVehicleSelection | null
): OrderEconomyState {
  const target = state.couriers.find((c) => c.slotIndex === slotIndex);
  if (!target || !target.unlocked || !target.hired || typeof target.trainingEndGameDay === 'number') {
    return state;
  }

  // Kurier #1 (Właściciel) stays bound when vehicles are assigned (only unset when sold while all others occupied)
  if (target.isOwner && vehicle === null) {
    return state;
  }

  const bikesCount = getOwnedBikesCount(state);
  const scootersCount = getOwnedScooters(state).length;
  const vansCount = getOwnedVans(state).length;

  if (vehicle !== null) {
    if (!Number.isInteger(vehicle.index) || vehicle.index < 1) {
      return state;
    }
    if (vehicle.type === 'bike' && vehicle.index > bikesCount) {
      return state;
    }
    if (vehicle.type === 'scooter' && vehicle.index > scootersCount) {
      return state;
    }
    if (vehicle.type === 'van' && vehicle.index > vansCount) {
      return state;
    }
    if (!canCourierDriveVehicle(target, vehicle.type)) {
      return state;
    }
    if (findCourierAssignedToVehicle(state.couriers, vehicle, slotIndex) !== null) {
      return state;
    }
  }

  if (
    (target.assignedVehicle === null && vehicle === null) ||
    vehiclesEqual(target.assignedVehicle, vehicle)
  ) {
    return state;
  }

  const nextAssigned = vehicle ? { type: vehicle.type, index: vehicle.index } : null;
  const nextCouriers = state.couriers.map((c) =>
    c.slotIndex === slotIndex
      ? {
          ...c,
          assignedVehicle: nextAssigned,
          monthlySalary: getCourierMonthlySalary(c.isOwner, c.hired, c.qualification),
        }
      : c
  );

  return {
    ...state,
    couriers: nextCouriers,
    employees: syncEmployeesFromCouriers(nextCouriers),
    ...(target.isOwner && nextAssigned ? { activeVehicle: nextAssigned } : {}),
  };
}

/**
 * Updates the owner courier's (Kurier #1) active vehicle selection among free owned vehicles.
 * Synchronizes both `activeVehicle` and `couriers[0].assignedVehicle`.
 */
export function setOwnerActiveVehicle(
  state: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): OrderEconomyState {
  return assignCourierVehicle(state, 1, vehicle);
}

/**
 * Hires a new courier in an unlocked, vacant license slot (#2–#6) with $0 recruitment fee.
 * Accepts chosen qualification profile:
 * - `'bike_only'`: $1 600/mies., may drive bicycles and scooters
 * - `'bike_and_van'`: $2 300/mies., may drive bicycles, scooters and delivery vans
 */
export function hireCourierInSlot(
  state: OrderEconomyState,
  slotIndex: number,
  qualification: CourierQualification = 'bike_only',
  currentGameDay?: number
): { state: OrderEconomyState; hired: boolean; courier?: CompanyCourier } {
  const slot = state.couriers.find((c) => c.slotIndex === slotIndex);
  if (!slot || slot.isOwner || !slot.unlocked || slot.hired) {
    return { state, hired: false };
  }

  const bikesCount = getOwnedBikesCount(state);
  const ownedScooters = getOwnedScooters(state);
  const ownedVans = getOwnedVans(state);
  let defaultVehicle: ActiveVehicleSelection | null = null;

  if (qualification === 'bike_and_van') {
    for (const v of ownedVans) {
      const candidate: ActiveVehicleSelection = { type: 'van', index: v.index };
      if (findCourierAssignedToVehicle(state.couriers, candidate) === null) {
        defaultVehicle = candidate;
        break;
      }
    }
  }

  if (defaultVehicle === null) {
    for (const s of ownedScooters) {
      const candidate: ActiveVehicleSelection = { type: 'scooter', index: s.index };
      if (findCourierAssignedToVehicle(state.couriers, candidate) === null) {
        defaultVehicle = candidate;
        break;
      }
    }
  }

  if (defaultVehicle === null) {
    for (let i = 1; i <= bikesCount; i++) {
      const candidate: ActiveVehicleSelection = { type: 'bike', index: i };
      if (findCourierAssignedToVehicle(state.couriers, candidate) === null) {
        defaultVehicle = candidate;
        break;
      }
    }
  }

  const hiredAtGameDay =
    currentGameDay ?? Math.floor(state.lastProcessedMinutes / MINUTES_PER_DAY) + 1;
  const monthlySalary = getCourierMonthlySalary(false, true, qualification);

  let updatedCourier: CompanyCourier | undefined;
  const nextCouriers = state.couriers.map((c) => {
    if (c.slotIndex !== slotIndex) return c;
    updatedCourier = {
      ...c,
      hired: true,
      qualification,
      assignedVehicle: defaultVehicle,
      monthlySalary,
      hiredAtGameDay,
    };
    return updatedCourier;
  });

  return {
    state: {
      ...state,
      couriers: nextCouriers,
      employees: syncEmployeesFromCouriers(nextCouriers),
    },
    hired: true,
    courier: updatedCourier,
  };
}

export function isCourierInTraining(
  courier: Pick<CompanyCourier, 'trainingEndGameDay'>,
  currentGameDay?: number
): boolean {
  if (typeof courier.trainingEndGameDay !== 'number' || !Number.isFinite(courier.trainingEndGameDay)) {
    return false;
  }
  if (typeof currentGameDay === 'number' && Number.isFinite(currentGameDay)) {
    return Math.floor(currentGameDay) < courier.trainingEndGameDay;
  }
  return true;
}

/**
 * Enrolls a hired Cat. AM courier (#2–#6) in a 2-day Category B driving course for $350.
 * Unassigns any currently assigned vehicle for the duration of the course; once
 * `currentGameDay >= trainingEndGameDay`, `completeDueCourierTrainings` upgrades them to Kat. B.
 */
export function promoteCourierInSlot(
  state: OrderEconomyState,
  slotIndex: number,
  currentGameDay = 1
): { state: OrderEconomyState; promoted: boolean; courier?: CompanyCourier } {
  const slot = state.couriers.find((c) => c.slotIndex === slotIndex);
  if (
    !slot ||
    slot.isOwner ||
    !slot.unlocked ||
    !slot.hired ||
    slot.qualification === 'bike_and_van' ||
    isCourierInTraining(slot, currentGameDay) ||
    state.balance < CAT_B_COURSE_COST
  ) {
    return { state, promoted: false };
  }

  const safeDay = Math.max(1, Math.floor(currentGameDay));
  const trainingEndGameDay = safeDay + CAT_B_COURSE_DURATION_DAYS;
  let updatedCourier: CompanyCourier | undefined;
  const nextCouriers = state.couriers.map((c) => {
    if (c.slotIndex !== slotIndex) return c;
    updatedCourier = {
      ...c,
      assignedVehicle: null,
      trainingEndGameDay,
    };
    return updatedCourier;
  });

  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - CAT_B_COURSE_COST),
      currentMonthLedger: {
        ...baseLedger,
        trainingExpenses: roundCurrency((baseLedger.trainingExpenses ?? 0) + CAT_B_COURSE_COST),
      },
      couriers: nextCouriers,
      employees: syncEmployeesFromCouriers(nextCouriers),
    },
    promoted: true,
    courier: updatedCourier,
  };
}

/**
 * Completes any active Category B driving courses whose `trainingEndGameDay <= currentGameDay`,
 * upgrading the courier to `'bike_and_van'` (Kat. B) and updating their monthly salary to $2 300.
 */
export function completeDueCourierTrainings(
  state: OrderEconomyState,
  currentGameDay: number
): OrderEconomyState {
  const safeDay = Math.max(1, Math.floor(currentGameDay));
  let changed = false;
  const nextSalary = getCourierMonthlySalary(false, true, 'bike_and_van');

  const nextCouriers = state.couriers.map((c) => {
    if (
      !c.isOwner &&
      c.hired &&
      typeof c.trainingEndGameDay === 'number' &&
      safeDay >= c.trainingEndGameDay
    ) {
      changed = true;
      return {
        ...c,
        qualification: 'bike_and_van' as const,
        monthlySalary: nextSalary,
        trainingEndGameDay: null,
      };
    }
    return c;
  });

  if (!changed) return state;

  return {
    ...state,
    couriers: nextCouriers,
    employees: syncEmployeesFromCouriers(nextCouriers),
  };
}

/**
 * Fires a hired courier in slot #2–#6, freeing their assigned vehicle and keeping the
 * purchased license permanently unlocked for future hiring.
 * Caller enforces that the courier is currently at Base.
 */
export function fireCourierInSlot(
  state: OrderEconomyState,
  slotIndex: number
): { state: OrderEconomyState; fired: boolean } {
  const slot = state.couriers.find((c) => c.slotIndex === slotIndex);
  if (!slot || slot.isOwner || !slot.hired) {
    return { state, fired: false };
  }

  const nextCouriers = state.couriers.map((c) =>
    c.slotIndex === slotIndex
      ? {
          ...c,
          hired: false,
          qualification: 'bike_only' as const,
          assignedVehicle: null,
          monthlySalary: 0,
          hiredAtGameDay: null,
          trainingEndGameDay: null,
        }
      : c
  );

  return {
    state: {
      ...state,
      couriers: nextCouriers,
      employees: syncEmployeesFromCouriers(nextCouriers),
    },
    fired: true,
  };
}

/**
 * Purchases the one-time QuickBox parcel locker network license ($15,000).
 */
export function purchaseQuickBoxLicense(state: OrderEconomyState): {
  state: OrderEconomyState;
  purchased: boolean;
} {
  if (state.quickBoxLicenseOwned || state.balance < QUICKBOX_LICENSE_COST) {
    return { state, purchased: false };
  }

  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - QUICKBOX_LICENSE_COST),
      quickBoxLicenseOwned: true,
      quickBoxes: Array.isArray(state.quickBoxes) ? state.quickBoxes : [],
      currentMonthLedger: {
        ...baseLedger,
        quickBoxExpenses: roundCurrency((baseLedger.quickBoxExpenses ?? 0) + QUICKBOX_LICENSE_COST),
      },
    },
    purchased: true,
  };
}

/**
 * Orders construction of a QuickBox parcel locker on a free slot ($1,500 one-time).
 * Construction completes after 1 full business day (Mon–Fri) at 10:00.
 */
export function orderQuickBoxConstruction(
  state: OrderEconomyState,
  slotId: string,
  currentGameDay: number
): { state: OrderEconomyState; ordered: boolean; quickBox?: OwnedQuickBox } {
  const existingBoxes = Array.isArray(state.quickBoxes) ? state.quickBoxes : [];
  if (
    !state.quickBoxLicenseOwned ||
    state.balance < QUICKBOX_BUILD_COST ||
    existingBoxes.length >= QUICKBOX_MAX_SLOTS ||
    existingBoxes.some((qb) => qb.slotId === slotId)
  ) {
    return { state, ordered: false };
  }

  const safeDay = Math.max(1, Math.floor(currentGameDay));
  const { readyAtGameDay, readyAtMinutes } = calculateQuickBoxReadyTime(safeDay);
  const newQuickBox: OwnedQuickBox = {
    slotId,
    status: 'building',
    orderedAtGameDay: safeDay,
    readyAtGameDay,
    readyAtMinutes,
  };

  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - QUICKBOX_BUILD_COST),
      quickBoxes: [...existingBoxes, newQuickBox],
      currentMonthLedger: {
        ...baseLedger,
        quickBoxExpenses: roundCurrency((baseLedger.quickBoxExpenses ?? 0) + QUICKBOX_BUILD_COST),
      },
    },
    ordered: true,
    quickBox: newQuickBox,
  };
}

/**
 * Activates any QuickBox parcel lockers whose `readyAtMinutes <= currentMinutes`.
 */
export function activateReadyQuickBoxes(
  state: OrderEconomyState,
  currentMinutes: number
): OrderEconomyState {
  const existingBoxes = state.quickBoxes;
  if (!Array.isArray(existingBoxes) || existingBoxes.length === 0) return state;

  const target = Math.floor(currentMinutes);
  let changed = false;
  const nextBoxes = existingBoxes.map((qb) => {
    if (qb.status === 'building' && target >= qb.readyAtMinutes) {
      changed = true;
      return { ...qb, status: 'active' as const };
    }
    return qb;
  });

  if (!changed) return state;
  return {
    ...state,
    quickBoxes: nextBoxes,
  };
}

/**
 * Legacy helper: hires an additional employee in the next unlocked vacant slot.
 */
export function hireEmployee(
  state: OrderEconomyState,
  role: HirableEmployeeRole,
  name?: string,
  currentGameDay?: number
): { state: OrderEconomyState; hired: boolean; employee?: CompanyEmployee } {
  const vacantSlot = state.couriers.find((c) => c.unlocked && !c.hired && !c.isOwner);
  if (!vacantSlot) {
    return { state, hired: false };
  }

  const qualification: CourierQualification = role === 'van_driver' ? 'bike_and_van' : 'bike_only';
  const res = hireCourierInSlot(state, vacantSlot.slotIndex, qualification, currentGameDay);
  if (!res.hired || !res.courier) {
    return { state, hired: false };
  }

  let nextState = res.state;
  if (name) {
    const renamedCouriers = nextState.couriers.map((c) =>
      c.slotIndex === vacantSlot.slotIndex ? { ...c, name } : c
    );
    nextState = {
      ...nextState,
      couriers: renamedCouriers,
      employees: syncEmployeesFromCouriers(renamedCouriers),
    };
  }

  const employee = nextState.employees.find((e) => e.id === vacantSlot.id);
  return {
    state: nextState,
    hired: true,
    employee: employee ?? {
      id: vacantSlot.id,
      name: name ?? vacantSlot.name,
      role,
      isOwner: false,
      monthlySalary: res.courier.monthlySalary,
      monthlyInsurance: 0,
      hiredAtGameDay: res.courier.hiredAtGameDay ?? 1,
    },
  };
}

/**
 * Dismisses a hired employee by ID. The starter owner-courier cannot be dismissed.
 */
export function dismissEmployee(state: OrderEconomyState, employeeId: string): OrderEconomyState {
  const target = state.employees.find((emp) => emp.id === employeeId);
  if (!target || target.isOwner) return state;
  return {
    ...state,
    employees: state.employees.filter((emp) => emp.id !== employeeId),
  };
}

// ============================================================================
// Base Warehouse Logistics & 3 Independent Upgrade Path Helpers
// ============================================================================

export function getWarehouseTierConfig(tier: WarehouseTier): WarehouseTierConfig {
  return WAREHOUSE_TIERS[tier - 1] ?? WAREHOUSE_TIERS[0];
}

export function getEffectiveWarehouseCapacity(state: OrderEconomyState): number {
  return getWarehouseTierConfig(state.warehouseLevel ?? state.warehouseTier).capacity;
}

export function getFreeWarehouseCapacity(state: OrderEconomyState): number {
  return Math.max(0, getEffectiveWarehouseCapacity(state) - state.warehousePackages);
}

/**
 * Checks whether the Base warehouse currently has enough free slots to fit the next
 * single-trip pickup batch (`min(vehicleCapacity, remainingOrderPackagesToPickup)`).
 * When the warehouse cannot accommodate the next batch, the courier temporarily leaves
 * the remaining ODBIÓR on the list and performs a single ROZWÓZKA run to free space.
 */
export function hasEnoughWarehouseSpaceForPickup(
  state: OrderEconomyState,
  remainingOrderPackagesToPickup: number,
  vehicleCapacity: number = BIKE_COURIER_CAPACITY
): boolean {
  if (remainingOrderPackagesToPickup <= 0) return false;
  const capacity = getEffectiveWarehouseCapacity(state);
  const freeSpace = Math.max(0, capacity - state.warehousePackages);
  const nextBatchSize = Math.min(
    Math.max(1, Math.floor(vehicleCapacity)),
    remainingOrderPackagesToPickup,
    capacity
  );
  return freeSpace >= nextBatchSize;
}

export function getStoredPackagesForOrder(state: OrderEconomyState, orderId: string): number {
  return Math.max(0, state.warehouseInventory[orderId] ?? 0);
}

/**
 * Unloads packages picked up from a sender into the Base warehouse,
 * respecting the currently available free warehouse capacity.
 */
export function unloadPackagesToWarehouse(
  state: OrderEconomyState,
  orderId: string,
  packageCount: number
): WarehouseUnloadResult {
  const requested = Math.max(0, Math.floor(packageCount));
  if (requested === 0) {
    return { state, unloadedCount: 0, overflowCount: 0 };
  }

  const freeSpace = getFreeWarehouseCapacity(state);
  const unloadedCount = Math.min(requested, freeSpace);
  const overflowCount = requested - unloadedCount;

  if (unloadedCount <= 0) {
    return { state, unloadedCount: 0, overflowCount };
  }

  const prevOrderCount = state.warehouseInventory[orderId] ?? 0;
  const nextInventory: Record<string, number> = {
    ...state.warehouseInventory,
    [orderId]: prevOrderCount + unloadedCount,
  };

  return {
    state: {
      ...state,
      warehousePackages: state.warehousePackages + unloadedCount,
      warehouseInventory: nextInventory,
    },
    unloadedCount,
    overflowCount,
  };
}

/**
 * Safely returns packages carried by a courier back into the Base warehouse
 * (used both after pickup runs, on end-of-workday return, and when skipping time).
 */
export function returnPackagesToWarehouse(
  state: OrderEconomyState,
  batches: readonly WarehouseLoadedBatch[]
): OrderEconomyState {
  if (batches.length === 0) return state;

  let current = state;
  const activeIds = new Set(current.activeOrders.map((o) => o.id));

  for (const batch of batches) {
    if (batch.count <= 0) continue;
    if (!activeIds.has(batch.orderId)) continue;
    const unloaded = unloadPackagesToWarehouse(current, batch.orderId, batch.count);
    current = unloaded.state;
  }

  return current;
}

/**
 * Loads up to `maxCapacity` (5 for bicycle, up to 20 for delivery van) packages from the Base warehouse
 * for a delivery run. When `orderId` is omitted, packages are drawn from stored orders
 * respecting `priorityOrderIds` (today's Plan tygodnia order), then active orders, then any remaining keys.
 */
export function loadPackagesFromWarehouseForBike(
  state: OrderEconomyState,
  orderId?: string,
  maxCapacity: number = BIKE_COURIER_CAPACITY,
  priorityOrderIds?: readonly string[]
): WarehouseLoadForBikeResult {
  const effectiveCap = Math.max(0, Math.min(Math.floor(maxCapacity), VAN_COURIER_CAPACITY));
  if (effectiveCap === 0 || state.warehousePackages <= 0) {
    return { state, loadedPackages: [], totalLoaded: 0 };
  }

  const nextInventory: Record<string, number> = { ...state.warehouseInventory };
  const loadedPackages: WarehouseLoadedBatch[] = [];
  let remainingSpace = effectiveCap;
  let totalLoaded = 0;

  const candidateOrderIds: string[] = [];
  const seen = new Set<string>();
  const enqueue = (id: string) => {
    if (seen.has(id)) return;
    if ((nextInventory[id] ?? 0) <= 0) return;
    seen.add(id);
    candidateOrderIds.push(id);
  };

  if (orderId) {
    enqueue(orderId);
  } else {
    if (priorityOrderIds) {
      for (const id of priorityOrderIds) {
        enqueue(id);
      }
    }
    for (const active of state.activeOrders) {
      enqueue(active.id);
    }
    for (const invOrderId of Object.keys(nextInventory)) {
      enqueue(invOrderId);
    }
  }

  for (const id of candidateOrderIds) {
    if (remainingSpace <= 0) break;
    const available = Math.max(0, nextInventory[id] ?? 0);
    if (available <= 0) continue;

    const take = Math.min(available, remainingSpace);
    const leftover = available - take;
    if (leftover > 0) {
      nextInventory[id] = leftover;
    } else {
      delete nextInventory[id];
    }

    loadedPackages.push({ orderId: id, count: take });
    remainingSpace -= take;
    totalLoaded += take;
  }

  if (totalLoaded <= 0) {
    return { state, loadedPackages: [], totalLoaded: 0 };
  }

  return {
    state: {
      ...state,
      warehousePackages: Math.max(0, state.warehousePackages - totalLoaded),
      warehouseInventory: nextInventory,
    },
    loadedPackages,
    totalLoaded,
  };
}

/**
 * Returns info about the next Base warehouse expansion tier (1 -> 2 -> 3 -> 4), or null if maxed.
 */
export function getNextWarehouseUpgrade(state: OrderEconomyState): WarehouseUpgradeInfo | null {
  const currentTier = state.warehouseLevel ?? state.warehouseTier;
  if (currentTier >= MAX_WAREHOUSE_TIER) return null;
  const nextTier = (currentTier + 1) as WarehouseTier;
  const currentConfig = getWarehouseTierConfig(currentTier);
  const nextConfig = getWarehouseTierConfig(nextTier);
  return {
    currentTier,
    nextTier,
    currentCapacity: currentConfig.capacity,
    nextCapacity: nextConfig.capacity,
    currentMonthlyUpkeepCost: currentConfig.monthlyUpkeepCost,
    nextMonthlyUpkeepCost: nextConfig.monthlyUpkeepCost,
    cost: nextConfig.upgradeCost,
  };
}

/**
 * Purchases the next Base warehouse expansion tier (deducting USD from balance and updating capacity).
 */
export function purchaseWarehouseUpgrade(state: OrderEconomyState): UpgradePurchaseResult {
  const next = getNextWarehouseUpgrade(state);
  if (!next) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < next.cost) {
    return { state, purchased: false, cost: next.cost, reason: 'insufficient_funds' };
  }

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - next.cost),
      warehouseLevel: next.nextTier,
      warehouseTier: next.nextTier,
      warehouseCapacity: next.nextCapacity,
    },
    purchased: true,
    cost: next.cost,
  };
}

/**
 * Returns info about the next sequential Base car parking spot (2..8 at $3 500 each), or null if maxed.
 */
export function getNextParkingSpotUpgrade(state: OrderEconomyState): ParkingSpotUpgradeInfo | null {
  if (state.parkingSpots >= MAX_PARKING_SPOTS) return null;
  return {
    currentSpots: state.parkingSpots,
    nextSpotNumber: state.parkingSpots + 1,
    maxSpots: MAX_PARKING_SPOTS,
    cost: PARKING_SPOT_COST,
  };
}

/**
 * Purchases the next individual Base car parking spot (1 -> 2 -> ... -> 8).
 */
export function purchaseParkingSpot(state: OrderEconomyState): UpgradePurchaseResult {
  const next = getNextParkingSpotUpgrade(state);
  if (!next) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < next.cost) {
    return { state, purchased: false, cost: next.cost, reason: 'insufficient_funds' };
  }

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - next.cost),
      parkingSpots: next.nextSpotNumber,
    },
    purchased: true,
    cost: next.cost,
  };
}

/**
 * Looks up the USD cost for unlocking a specific employee license slot (2..6).
 */
export function getEmployeeLicenseCost(targetEmployeeSlot: number): number | null {
  const cost = EMPLOYEE_LICENSE_COSTS[targetEmployeeSlot];
  return typeof cost === 'number' ? cost : null;
}

/**
 * Returns info about the next sequential employee license slot (2..6), or null if maxed.
 */
export function getNextEmployeeLicenseUpgrade(
  state: OrderEconomyState
): EmployeeLicenseUpgradeInfo | null {
  if (state.maxEmployees >= MAX_EMPLOYEES) return null;
  const nextEmployeeSlot = state.maxEmployees + 1;
  const cost = getEmployeeLicenseCost(nextEmployeeSlot);
  if (cost === null) return null;
  return {
    currentMaxEmployees: state.maxEmployees,
    nextEmployeeSlot,
    maxEmployees: MAX_EMPLOYEES,
    cost,
  };
}

/**
 * Purchases the next individual employee license slot (1 -> 2 -> ... -> 6),
 * unlocking the corresponding courier position for hiring.
 */
export function purchaseEmployeeLicense(state: OrderEconomyState): UpgradePurchaseResult {
  const next = getNextEmployeeLicenseUpgrade(state);
  if (!next) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < next.cost) {
    return { state, purchased: false, cost: next.cost, reason: 'insufficient_funds' };
  }

  const nextCouriers = state.couriers.map((c) =>
    c.slotIndex === next.nextEmployeeSlot ? { ...c, unlocked: true } : c
  );

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - next.cost),
      maxEmployees: next.nextEmployeeSlot,
      couriers: nextCouriers,
    },
    purchased: true,
    cost: next.cost,
  };
}

/**
 * Purchases the next sequential cargo category license (1 -> 2 -> 3 -> 4 -> 5),
 * deducting its one-time USD fee and unlocking higher-margin parcel offers.
 */
export function buyNextCargoLicense(state: OrderEconomyState): UpgradePurchaseResult {
  const currentTier = clampCargoLicenseTier(state.unlockedCargoTier ?? 0);
  if (currentTier >= MAX_CARGO_LICENSE_TIER) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  const nextConfig = getNextCargoLicenseConfig(currentTier);
  if (!nextConfig) {
    return { state, purchased: false, cost: 0, reason: 'max_reached' };
  }
  if (state.balance < nextConfig.cost) {
    return { state, purchased: false, cost: nextConfig.cost, reason: 'insufficient_funds' };
  }

  return {
    state: {
      ...state,
      balance: roundCurrency(state.balance - nextConfig.cost),
      unlockedCargoTier: nextConfig.tier,
    },
    purchased: true,
    cost: nextConfig.cost,
  };
}
