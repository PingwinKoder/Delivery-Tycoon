import type { Building } from '../../types/building';
import type {
  ActiveLongTermOrder,
  ActiveOrder,
  ActiveRandomEvent,
  ActiveShortTermOrder,
  ActiveTemporaryEffect,
  MonthlySettlementRecord,
  OrderDeliveryStop,
  OrderEconomyState,
  OrderOffer,
  RandomEventId,
  RandomEventResolution,
  WeeklyOrderSettlementResult,
  WeeklyScheduleTask,
  WeeklyTaskSortMode,
  WeeklyTaskType,
} from '../../types/orders';
import {
  RANDOM_EVENTS,
  getRandomEventDefinition,
  isRandomEventEligible,
  scaleEventMoney,
} from '../../data/randomEvents';
import { PROCEDURAL_BUILDINGS } from '../buildings';
import {
  DAYS_PER_WEEK,
  type GameCalendarDate,
  MINUTES_PER_DAY,
  POLISH_MONTHS,
  addCalendarMonthsToGameDay,
  getCalendarDateFromElapsedDays,
  getCalendarDateFromGameDay,
  getGameClockDisplay,
} from '../gameClock';
import {
  activateReadyQuickBoxes,
  calculateMonthlyCompanyCosts,
  completeDueCourierTrainings,
  getFreeWarehouseCapacity,
  getPendingVehicleRepairs,
  getRepairCourierReadiness,
  getStoredPackagesForOrder,
  getVehicleDurability,
  hasEnoughWarehouseSpaceForPickup,
} from './companyAndFleet';
import {
  BASE_FUEL_PRICE_PER_LITER,
  BIKE_COURIER_CAPACITY,
  CONTRACT_TERMINATION_THRESHOLD,
  DAILY_OFFERS_MAX,
  EARLY_OFFERS_DAY_LIMIT,
  FUEL_PRICE_CHANGE_MAX_DAYS,
  FUEL_PRICE_CHANGE_MIN_DAYS,
  HIGH_SATISFACTION_THRESHOLD,
  INITIAL_COMPANY_SATISFACTION,
  INITIAL_NEXT_FUEL_PRICE_CHANGE_GAME_DAY,
  INITIAL_ORDER_SATISFACTION,
  INITIAL_SHORT_TERM_ORDER_SATISFACTION,
  LATE_PICKUP_SATISFACTION_PENALTY,
  LONG_TERM_DELIVERY_WINDOW_DAYS,
  LOW_SATISFACTION_THRESHOLD,
  MAX_MONTHLY_SETTLEMENTS_HISTORY,
  MAX_VEHICLE_DURABILITY,
  MIN_FUEL_PRICE_PER_LITER,
  QUICKBOX_READY_MINUTE_OF_DAY,
  RANDOM_EVENT_AUTO_OPEN_DELAY_MINUTES,
  RANDOM_EVENT_END_MINUTE_OF_DAY,
  RANDOM_EVENT_INITIAL_MAX_DAY,
  RANDOM_EVENT_INITIAL_MIN_DAY,
  RANDOM_EVENT_INTERVAL_MAX_DAYS,
  RANDOM_EVENT_INTERVAL_MIN_DAYS,
  RANDOM_EVENT_RECENT_HISTORY_LIMIT,
  RANDOM_EVENT_START_MINUTE_OF_DAY,
  SATISFACTION_HISTORY_RETENTION_DAYS,
  SPECIAL_OFFER_INITIAL_MAX_DAY,
  SPECIAL_OFFER_INITIAL_MIN_DAY,
  SPECIAL_OFFER_INTERVAL_MAX_DAYS,
  SPECIAL_OFFER_INTERVAL_MIN_DAYS,
  SUNDAY_SETTLEMENT_MINUTE_OF_DAY,
  SUNDAY_WEEKDAY_INDEX,
  UNDELIVERED_PACKAGE_PENALTY_MULTIPLIER,
  UNDELIVERED_WEEK_SATISFACTION_PENALTY,
  WEEKLY_ON_TIME_SATISFACTION_BONUS,
  calculateReputationLevel,
  clampFuelPrice,
  clampSatisfaction,
  computeShortTermOrderLiveSatisfaction,
  createEmptyCurrentMonthLedger,
  getRolling30DaySatisfaction,
  getScooterModelSpec,
  getSeasonalTargetFuelPrice,
  getVanModelSpec,
  isNightHoursForTime,
  nextRng,
  recordMonthlySatisfactionSample,
  recordRollingSatisfactionSample,
  rngInt,
  rngPick,
  rollRandomEventMinutesInDayRange,
  roundCurrency,
} from './constantsAndHelpers';
import {
  buildDeliveryStops,
  generateOffersBatch,
  generateSpecialOffer,
  getBuildingPools,
} from './offerGenerator';

/**
 * Returns the canonical merged weekly schedule task ID for an order (one row per order per day).
 */
export function makeWeeklyTaskId(orderId: string, _taskType?: WeeklyTaskType): string {
  return orderId;
}

/**
 * Computes the final 1-based game day to finish delivering packages picked up on `pickupGameDay`
 * under a long-term contract: up to 3 in-game days (`pickupGameDay + 2`), capped at the same
 * week's Sunday (`23:59` weekly settlement) and the contract's final active day.
 */
export function getLongTermDeliveryDeadlineGameDay(
  pickupGameDay: number,
  endGameDay?: number
): number {
  const safePickupDay = Math.max(1, Math.floor(pickupGameDay));
  const pickupDate = getCalendarDateFromGameDay(safePickupDay);
  const sundayGameDay = safePickupDay + (SUNDAY_WEEKDAY_INDEX - pickupDate.dayIndex);
  const threeDayDeadline = safePickupDay + (LONG_TERM_DELIVERY_WINDOW_DAYS - 1);
  let deadline = Math.min(threeDayDeadline, sundayGameDay);
  if (typeof endGameDay === 'number' && Number.isFinite(endGameDay)) {
    deadline = Math.min(deadline, Math.max(safePickupDay, Math.floor(endGameDay) - 1));
  }
  return deadline;
}

function getLongTermPickupDayQuota(order: ActiveLongTermOrder, weekdayIndex: number): number {
  const idxInPickups = order.pickupWeekdays.indexOf(weekdayIndex);
  if (idxInPickups === -1) return 0;
  const basePerDay = Math.floor(order.packagesPerWeek / order.pickupDaysPerWeek);
  const remainder = order.packagesPerWeek % order.pickupDaysPerWeek;
  return basePerDay + (idxInPickups < remainder ? 1 : 0);
}

/**
 * Returns the package count scheduled for the nearest upcoming pickup date (including next week
 * if no pickup days remain in the current Mon–Sun week) for an active long-term contract.
 */
export function getUpcomingLongTermPickupQuota(
  order: ActiveLongTermOrder,
  currentGameDay: number
): number {
  if (order.status !== 'active' || order.pickupWeekdays.length === 0) return 0;
  const safeDay = Math.max(1, Math.floor(currentGameDay));
  const currentDate = getCalendarDateFromGameDay(safeDay);

  for (let offset = 0; offset < DAYS_PER_WEEK; offset++) {
    const candidateDay = safeDay + offset;
    if (candidateDay < order.acceptedAtGameDay) continue;
    if (candidateDay >= order.endGameDay) break;
    const candidateWeekday = (currentDate.dayIndex + offset) % DAYS_PER_WEEK;
    if (order.pickupWeekdays.includes(candidateWeekday)) {
      return getLongTermPickupDayQuota(order, candidateWeekday);
    }
  }

  return 0;
}

/**
 * Deterministically computes the total number of packages scheduled across the entire
 * active duration `[acceptedAtGameDay, endGameDay)` of a long-term contract.
 */
export function getLongTermContractTotalPackages(order: ActiveLongTermOrder): number {
  const startDay = Math.max(1, Math.floor(order.acceptedAtGameDay));
  const endDay = Math.max(startDay, Math.floor(order.endGameDay));
  let total = 0;
  if (order.pickupWeekdays.length > 0 && order.pickupDaysPerWeek > 0) {
    for (let day = startDay; day < endDay; day++) {
      const weekday = getCalendarDateFromGameDay(day).dayIndex;
      total += getLongTermPickupDayQuota(order, weekday);
    }
  }
  return Math.max(total, order.pickedUpPackagesTotal ?? 0, order.deliveredPackagesTotal);
}

function extractOrderIdFromTaskKey(taskKey: string): string {
  const sepIdx = taskKey.lastIndexOf(':');
  if (sepIdx === -1) return taskKey;
  const suffix = taskKey.slice(sepIdx + 1);
  if (suffix === 'pickup' || suffix === 'delivery') {
    return taskKey.slice(0, sepIdx);
  }
  return taskKey;
}

const MAX_ARCHIVED_ORDERS = 40;

function removeOrderIdsFromWeeklyPriority(
  priorityMap: Record<number, string[]>,
  idsToRemove: ReadonlySet<string>
): Record<number, string[]> {
  if (idsToRemove.size === 0) return priorityMap;
  const next: Record<number, string[]> = {};
  for (let wd = 0; wd < DAYS_PER_WEEK; wd++) {
    next[wd] = (priorityMap[wd] ?? []).filter(
      (entryId) => !idsToRemove.has(entryId) && !idsToRemove.has(extractOrderIdFromTaskKey(entryId))
    );
  }
  return next;
}

function pruneInactiveOrderIdsFromWeeklyPriority(
  priorityMap: Record<number, string[]>,
  activeOrders: readonly ActiveOrder[]
): Record<number, string[]> {
  const activeIds = new Set<string>();
  for (let i = 0; i < activeOrders.length; i++) {
    if (activeOrders[i].status === 'active') {
      activeIds.add(activeOrders[i].id);
    }
  }
  let changed = false;
  const next: Record<number, string[]> = {};
  for (let wd = 0; wd < DAYS_PER_WEEK; wd++) {
    const list = priorityMap[wd] ?? [];
    const filtered = list.filter(
      (entryId) =>
        entryId.startsWith('repair:') ||
        activeIds.has(entryId) ||
        activeIds.has(extractOrderIdFromTaskKey(entryId))
    );
    if (filtered.length !== list.length) {
      changed = true;
    }
    next[wd] = filtered;
  }
  return changed ? next : priorityMap;
}

function removeOrderIdsFromWarehouseInventory(
  warehouseInventory: Record<string, number>,
  warehousePackages: number,
  idsToRemove: ReadonlySet<string>
): { warehouseInventory: Record<string, number>; warehousePackages: number } {
  if (idsToRemove.size === 0) {
    return { warehouseInventory, warehousePackages };
  }

  let removedTotal = 0;
  let changed = false;
  const nextInventory: Record<string, number> = {};

  for (const [id, count] of Object.entries(warehouseInventory)) {
    if (idsToRemove.has(id)) {
      removedTotal += Math.max(0, count);
      changed = true;
    } else if (count > 0) {
      nextInventory[id] = count;
    }
  }

  if (!changed) {
    return { warehouseInventory, warehousePackages };
  }

  return {
    warehouseInventory: nextInventory,
    warehousePackages: Math.max(0, warehousePackages - removedTotal),
  };
}

/**
 * Counts only newly generated, not-yet-seen pending offers (expired offers are already pruned).
 */
export function countUnreadOffers(state: OrderEconomyState): number {
  let count = 0;
  for (let i = 0; i < state.pendingOffers.length; i++) {
    if (!state.pendingOffers[i].isSeen) {
      count += 1;
    }
  }
  return count;
}

/**
 * Marks all currently visible pending offers as seen (clears the unread notification badge).
 */
export function markAllPendingOffersSeen(state: OrderEconomyState): OrderEconomyState {
  if (countUnreadOffers(state) === 0) return state;
  return {
    ...state,
    pendingOffers: state.pendingOffers.map((offer) =>
      offer.isSeen ? offer : { ...offer, isSeen: true }
    ),
  };
}

// ============================================================================
// Order Signing, Delivery & Penalty Actions
// ============================================================================

function computeInitialExpectedWeeklyPackages(
  offer: OrderOffer,
  acceptedDate: GameCalendarDate,
  endGameDay: number
): number {
  const daysUntilSunday = SUNDAY_WEEKDAY_INDEX - acceptedDate.dayIndex;
  const upcomingSundayGameDay = acceptedDate.gameDay + daysUntilSunday;

  if (offer.kind === 'long_term') {
    const remainingPickupDaysThisWeek = offer.pickupWeekdays.filter(
      (wd) => wd >= acceptedDate.dayIndex
    ).length;
    if (remainingPickupDaysThisWeek <= 0) {
      return 0;
    }
    return Math.round(
      offer.packagesPerWeek * (remainingPickupDaysThisWeek / offer.pickupDaysPerWeek)
    );
  }

  // Short-term order: if due on or before upcoming Sunday, all packages are expected this week
  if (endGameDay <= upcomingSundayGameDay) {
    return offer.totalPackages;
  }

  const totalRemainingDays = Math.max(1, endGameDay - acceptedDate.gameDay + 1);
  const daysThisWeek = Math.max(1, daysUntilSunday + 1);
  return Math.min(
    offer.totalPackages,
    Math.max(1, Math.ceil((offer.totalPackages * daysThisWeek) / totalRemainingDays))
  );
}

/**
 * Signs a pending offer and moves it to `activeOrders` (no upper cap on active orders).
 * Short-term orders start at 100% satisfaction (dropping dynamically across thresholds),
 * while long-term contracts start at 80%.
 */
export function acceptOrderOffer(
  state: OrderEconomyState,
  offerId: string,
  currentMinutes: number = state.lastProcessedMinutes
): OrderEconomyState {
  const offerIndex = state.pendingOffers.findIndex((o) => o.id === offerId);
  if (offerIndex === -1) return state;

  const offer = state.pendingOffers[offerIndex];
  // Hard validation: rare special orders cannot be accepted if Base warehouse lacks enough free space
  if (
    offer.kind === 'short_term' &&
    offer.isSpecial &&
    offer.totalPackages > getFreeWarehouseCapacity(state)
  ) {
    return state;
  }

  const acceptedDate = getCalendarDateFromElapsedDays(
    Math.floor(currentMinutes / MINUTES_PER_DAY)
  );
  const acceptedAtGameDay = acceptedDate.gameDay;

  const endGameDay =
    offer.kind === 'short_term'
      ? acceptedAtGameDay + offer.durationDays
      : addCalendarMonthsToGameDay(acceptedAtGameDay, offer.durationMonths);
  const endMinutes = (endGameDay - 1) * MINUTES_PER_DAY;

  const expectedPackagesThisWeek = computeInitialExpectedWeeklyPackages(
    offer,
    acceptedDate,
    endGameDay
  );

  const commonBase = {
    status: 'active' as const,
    acceptedAtGameDay,
    acceptedAtMinutes: currentMinutes,
    endGameDay,
    endMinutes,
    satisfaction:
      offer.kind === 'short_term'
        ? INITIAL_SHORT_TERM_ORDER_SATISFACTION
        : INITIAL_ORDER_SATISFACTION,
    pickedUpPackagesTotal: 0,
    deliveredPackagesTotal: 0,
    totalEarnedPayout: 0,
    totalPenaltiesPaid: 0,
    weekly: {
      weekStartGameDay: acceptedAtGameDay,
      expectedPackagesThisWeek,
      pickedUpPackagesThisWeek: 0,
      deliveredPackagesThisWeek: 0,
      latePickupsThisWeek: 0,
      lastSettledSundayGameDay: null,
    },
  };

  let activeOrder: ActiveOrder;
  if (offer.kind === 'short_term') {
    const shortActive: ActiveShortTermOrder = {
      ...offer,
      ...commonBase,
      deliveryStops: offer.deliveryStops.map((s) => ({ ...s })),
      lumpSumPaid: false,
    };
    activeOrder = shortActive;
  } else {
    const longActive: ActiveLongTermOrder = {
      ...offer,
      ...commonBase,
      accruedMonthlyPayout: 0,
      currentWeekDeliveryStops: offer.sampleDeliveryStops.map((s) => ({ ...s })),
    };
    activeOrder = longActive;
  }

  const nextPending = [
    ...state.pendingOffers.slice(0, offerIndex),
    ...state.pendingOffers.slice(offerIndex + 1),
  ];

  // Register accepted order as a single merged task in per-weekday priority queues
  const mergedTaskId = makeWeeklyTaskId(activeOrder.id);
  const nextPriorityOrder: Record<number, string[]> = {};
  for (let wd = 0; wd < DAYS_PER_WEEK; wd++) {
    const existing = state.weeklyPriorityOrder[wd] ?? [];
    const appliesToDay =
      activeOrder.kind === 'long_term' ? activeOrder.pickupWeekdays.includes(wd) : true;
    if (!appliesToDay) {
      nextPriorityOrder[wd] = existing;
      continue;
    }
    const updated = [...existing];
    if (!updated.includes(mergedTaskId)) {
      updated.push(mergedTaskId);
    }
    nextPriorityOrder[wd] = updated;
  }

  const nextActiveOrders = [...state.activeOrders, activeOrder];
  if (activeOrder.kind === 'long_term') {
    const nextCompanySatisfaction = getRolling30DaySatisfaction(
      {
        satisfactionHistory: state.satisfactionHistory,
        lastProcessedMinutes: currentMinutes,
        activeOrders: nextActiveOrders,
      },
      acceptedAtGameDay
    );
    const nextReputationLevel = calculateReputationLevel(
      state.completedOrdersCount,
      nextCompanySatisfaction
    );
    return {
      ...state,
      pendingOffers: nextPending,
      activeOrders: nextActiveOrders,
      weeklyPriorityOrder: nextPriorityOrder,
      companySatisfaction: nextCompanySatisfaction,
      annualSatisfactionAvg: nextCompanySatisfaction,
      reputationLevel: nextReputationLevel,
    };
  }

  return {
    ...state,
    pendingOffers: nextPending,
    activeOrders: nextActiveOrders,
    weeklyPriorityOrder: nextPriorityOrder,
  };
}

/**
 * Declines and removes a pending offer from the offers list.
 */
export function rejectOrderOffer(state: OrderEconomyState, offerId: string): OrderEconomyState {
  const nextPending = state.pendingOffers.filter((o) => o.id !== offerId);
  if (nextPending.length === state.pendingOffers.length) return state;
  return {
    ...state,
    pendingOffers: nextPending,
  };
}

/**
 * Resigns an active short-term order or long-term contract:
 * 1. Marks order as `'terminated'` and moves it to `archivedOrders`.
 * 2. Records a `0%` satisfaction sample in `satisfactionHistory` (last 30 days) and `currentMonthLedger`.
 * 3. Deducts a 50% penalty of the order's maximum payout (`totalExpectedPayout` / `totalContractValue`)
 *    from company balance and logs it in `currentMonthLedger.penaltyExpenses`.
 * 4. Clears any remaining packages of this order from Base warehouse inventory.
 */
export function resignActiveOrder(
  state: OrderEconomyState,
  orderId: string,
  currentMinutes?: number
): OrderEconomyState {
  const target = state.activeOrders.find((o) => o.id === orderId && o.status === 'active');
  if (!target) return state;

  const effectiveMinutes =
    typeof currentMinutes === 'number' && Number.isFinite(currentMinutes)
      ? currentMinutes
      : state.lastProcessedMinutes;
  const currentDate = getCalendarDateFromElapsedDays(
    Math.floor(Math.max(0, effectiveMinutes) / MINUTES_PER_DAY)
  );

  const maxPayout =
    target.kind === 'short_term' ? target.totalExpectedPayout : target.totalContractValue;
  const penalty = roundCurrency(maxPayout * 0.5);
  const nextBalance = roundCurrency(state.balance - penalty);

  const nextActiveOrders = state.activeOrders.filter((o) => o.id !== orderId);
  const nextSatisfactionHistory = recordRollingSatisfactionSample(
    state.satisfactionHistory,
    currentDate.gameDay,
    0
  );
  const nextCompanySat = getRolling30DaySatisfaction(
    {
      satisfactionHistory: nextSatisfactionHistory,
      lastProcessedMinutes: effectiveMinutes,
      activeOrders: nextActiveOrders,
    },
    currentDate.gameDay
  );

  const baseLedger =
    state.currentMonthLedger ?? createEmptyCurrentMonthLedger(nextCompanySat);
  const nextLedger = recordMonthlySatisfactionSample(
    {
      ...baseLedger,
      penaltyExpenses: roundCurrency(baseLedger.penaltyExpenses + penalty),
      failedOrdersCount: (baseLedger.failedOrdersCount ?? 0) + 1,
    },
    0
  );
  const nextReputationLevel = calculateReputationLevel(state.completedOrdersCount, nextCompanySat);

  const terminatedOrder: ActiveOrder = {
    ...target,
    status: 'terminated',
    satisfaction: 0,
    totalPenaltiesPaid: roundCurrency(target.totalPenaltiesPaid + penalty),
    concludedAtGameDay: currentDate.gameDay,
    concludedAtMinutes: effectiveMinutes,
    conclusionKind: 'resigned',
    terminationReason: 'Rezygnacja ze zlecenia',
  };

  const nextArchivedOrders = [terminatedOrder, ...state.archivedOrders].slice(
    0,
    MAX_ARCHIVED_ORDERS
  );

  const cleanedWarehouse = removeOrderIdsFromWarehouseInventory(
    state.warehouseInventory,
    state.warehousePackages,
    new Set([orderId])
  );

  return {
    ...state,
    balance: nextBalance,
    companySatisfaction: nextCompanySat,
    annualSatisfactionAvg: nextCompanySat,
    satisfactionHistory: nextSatisfactionHistory,
    reputationLevel: nextReputationLevel,
    currentMonthLedger: nextLedger,
    activeOrders: nextActiveOrders,
    archivedOrders: nextArchivedOrders,
    warehouseInventory: cleanedWarehouse.warehouseInventory,
    warehousePackages: cleanedWarehouse.warehousePackages,
    weeklyPriorityOrder: pruneInactiveOrderIdsFromWeeklyPriority(
      removeOrderIdsFromWeeklyPriority(state.weeklyPriorityOrder, new Set([orderId])),
      nextActiveOrders
    ),
  };
}

/**
 * Records a late pickup incident on an active order (evaluated at Sunday 23:59 for -12% satisfaction).
 */
export function recordLatePickup(state: OrderEconomyState, orderId: string): OrderEconomyState {
  let changed = false;
  const activeOrders = state.activeOrders.map((order) => {
    if (order.id !== orderId || order.status !== 'active') return order;
    changed = true;
    return {
      ...order,
      weekly: {
        ...order.weekly,
        latePickupsThisWeek: order.weekly.latePickupsThisWeek + 1,
      },
    };
  });

  return changed ? { ...state, activeOrders } : state;
}

/**
 * Records packages picked up from the sender during the current week (and optional gameDay)
 * for an active order.
 */
export function recordPackagePickup(
  state: OrderEconomyState,
  orderId: string,
  pickedUpCount = 1,
  currentGameDay?: number
): OrderEconomyState {
  if (pickedUpCount <= 0) return state;
  let changed = false;
  const activeOrders = state.activeOrders.map((order) => {
    if (order.id !== orderId || order.status !== 'active') return order;
    changed = true;
    const nextDailyPickupFields =
      currentGameDay !== undefined
        ? {
          lastPickupGameDay: currentGameDay,
          pickedUpOnLastPickupDay:
            (order.weekly.lastPickupGameDay === currentGameDay
              ? (order.weekly.pickedUpOnLastPickupDay ?? 0)
              : 0) + pickedUpCount,
        }
        : {};
    return {
      ...order,
      pickedUpPackagesTotal: (order.pickedUpPackagesTotal ?? 0) + pickedUpCount,
      weekly: {
        ...order.weekly,
        pickedUpPackagesThisWeek: order.weekly.pickedUpPackagesThisWeek + pickedUpCount,
        ...nextDailyPickupFields,
      },
    };
  });
  return changed ? { ...state, activeOrders } : state;
}

/**
 * Records delivered packages for an active order.
 * - Short-term orders: pays out `totalExpectedPayout` immediately upon delivering the final package,
 *   rating the order 100% if finished within 24 game hours of acceptance, or 80% up to the deadline.
 * - Long-term contracts: accrues `deliveredCount * ratePerPackage` to be paid on the 1st of next month.
 */
export function recordPackageDelivery(
  state: OrderEconomyState,
  orderId: string,
  deliveredCount = 1,
  currentMinutes: number = state.lastProcessedMinutes,
  stopId?: string
): OrderEconomyState {
  if (deliveredCount <= 0) return state;

  const idx = state.activeOrders.findIndex((o) => o.id === orderId && o.status === 'active');
  if (idx === -1) return state;

  const order = state.activeOrders[idx];
  const currentDate = getCalendarDateFromElapsedDays(Math.floor(currentMinutes / MINUTES_PER_DAY));

  const updateStops = (stops: readonly OrderDeliveryStop[], count: number): OrderDeliveryStop[] => {
    let remainingToMark = count;
    return stops.map((stop) => {
      if (remainingToMark <= 0) return stop;
      if (stopId && stop.id !== stopId) return stop;
      const room = Math.max(0, stop.packageCount - stop.deliveredCount);
      if (room <= 0) return stop;
      const delta = Math.min(room, remainingToMark);
      remainingToMark -= delta;
      return { ...stop, deliveredCount: stop.deliveredCount + delta };
    });
  };

  if (order.kind === 'short_term') {
    const remainingPackages = Math.max(0, order.totalPackages - order.deliveredPackagesTotal);
    const applied = Math.min(deliveredCount, remainingPackages);
    if (applied <= 0) return state;

    const newDeliveredTotal = order.deliveredPackagesTotal + applied;
    const newDeliveredThisWeek = order.weekly.deliveredPackagesThisWeek + applied;
    const newPickedUpThisWeek = Math.max(order.weekly.pickedUpPackagesThisWeek, newDeliveredThisWeek);
    const isFinished = newDeliveredTotal >= order.totalPackages;
    const updatedStops = updateStops(order.deliveryStops, applied);

    if (isFinished) {
      const orderScore = computeShortTermOrderLiveSatisfaction(order, currentMinutes);

      const completedOrder: ActiveShortTermOrder = {
        ...order,
        status: 'completed',
        satisfaction: orderScore,
        deliveryStops: updatedStops,
        pickedUpPackagesTotal: Math.max(order.pickedUpPackagesTotal ?? 0, newDeliveredTotal),
        deliveredPackagesTotal: newDeliveredTotal,
        lumpSumPaid: true,
        totalEarnedPayout: roundCurrency(order.totalEarnedPayout + order.totalExpectedPayout),
        weekly: {
          ...order.weekly,
          pickedUpPackagesThisWeek: newPickedUpThisWeek,
          deliveredPackagesThisWeek: newDeliveredThisWeek,
        },
        concludedAtGameDay: currentDate.gameDay,
        concludedAtMinutes: currentMinutes,
        conclusionKind: 'completed',
      };

      const nextActive = [
        ...state.activeOrders.slice(0, idx),
        ...state.activeOrders.slice(idx + 1),
      ];
      const nextCompletedCount = state.completedOrdersCount + 1;
      const nextSatisfactionHistory = recordRollingSatisfactionSample(
        state.satisfactionHistory,
        currentDate.gameDay,
        orderScore
      );
      const nextCompanySatisfaction = getRolling30DaySatisfaction(
        {
          satisfactionHistory: nextSatisfactionHistory,
          lastProcessedMinutes: currentMinutes,
          activeOrders: nextActive,
        },
        currentDate.gameDay
      );
      const baseLedger =
        state.currentMonthLedger ?? createEmptyCurrentMonthLedger(nextCompanySatisfaction);
      const nextLedger = recordMonthlySatisfactionSample(
        {
          ...baseLedger,
          shortTermRevenue: roundCurrency(baseLedger.shortTermRevenue + order.totalExpectedPayout),
          completedOrdersCount: baseLedger.completedOrdersCount + 1,
        },
        orderScore
      );
      const nextReputationLevel = calculateReputationLevel(
        nextCompletedCount,
        nextCompanySatisfaction
      );

      return {
        ...state,
        balance: roundCurrency(state.balance + order.totalExpectedPayout),
        completedOrdersCount: nextCompletedCount,
        companySatisfaction: nextCompanySatisfaction,
        annualSatisfactionAvg: nextCompanySatisfaction,
        satisfactionHistory: nextSatisfactionHistory,
        currentMonthLedger: nextLedger,
        reputationLevel: nextReputationLevel,
        activeOrders: nextActive,
        archivedOrders: [completedOrder, ...state.archivedOrders].slice(0, MAX_ARCHIVED_ORDERS),
        weeklyPriorityOrder: pruneInactiveOrderIdsFromWeeklyPriority(
          removeOrderIdsFromWeeklyPriority(state.weeklyPriorityOrder, new Set([completedOrder.id])),
          nextActive
        ),
      };
    }

    const updatedOrder: ActiveShortTermOrder = {
      ...order,
      satisfaction: computeShortTermOrderLiveSatisfaction(
        {
          ...order,
          deliveredPackagesTotal: newDeliveredTotal,
        },
        currentMinutes
      ),
      deliveryStops: updatedStops,
      pickedUpPackagesTotal: Math.max(order.pickedUpPackagesTotal ?? 0, newDeliveredTotal),
      deliveredPackagesTotal: newDeliveredTotal,
      weekly: {
        ...order.weekly,
        pickedUpPackagesThisWeek: newPickedUpThisWeek,
        deliveredPackagesThisWeek: newDeliveredThisWeek,
      },
    };

    const nextActive = [...state.activeOrders];
    nextActive[idx] = updatedOrder;
    return {
      ...state,
      activeOrders: nextActive,
    };
  }

  // Long-term contract: accrue package earnings for the next 1st-of-month settlement
  const earnedNow = roundCurrency(deliveredCount * order.ratePerPackage);
  const newDeliveredThisWeek = order.weekly.deliveredPackagesThisWeek + deliveredCount;
  const newPickedUpThisWeek = Math.max(order.weekly.pickedUpPackagesThisWeek, newDeliveredThisWeek);
  const nextLongDeliveredTotal = order.deliveredPackagesTotal + deliveredCount;
  const updatedLongOrder: ActiveLongTermOrder = {
    ...order,
    currentWeekDeliveryStops: updateStops(order.currentWeekDeliveryStops, deliveredCount),
    pickedUpPackagesTotal: Math.max(order.pickedUpPackagesTotal ?? 0, nextLongDeliveredTotal),
    deliveredPackagesTotal: nextLongDeliveredTotal,
    accruedMonthlyPayout: roundCurrency(order.accruedMonthlyPayout + earnedNow),
    totalEarnedPayout: roundCurrency(order.totalEarnedPayout + earnedNow),
    weekly: {
      ...order.weekly,
      pickedUpPackagesThisWeek: newPickedUpThisWeek,
      deliveredPackagesThisWeek: newDeliveredThisWeek,
    },
  };

  const nextActive = [...state.activeOrders];
  nextActive[idx] = updatedLongOrder;

  const nextPendingLongTermPayout = roundCurrency(state.pendingMonthlyLongTermPayout + earnedNow);
  const batchCompleted =
    newDeliveredThisWeek >= newPickedUpThisWeek ||
    nextLongDeliveredTotal >= (updatedLongOrder.pickedUpPackagesTotal ?? 0);

  if (!batchCompleted) {
    return {
      ...state,
      pendingMonthlyLongTermPayout: nextPendingLongTermPayout,
      activeOrders: nextActive,
    };
  }

  const baseLedger =
    state.currentMonthLedger ??
    createEmptyCurrentMonthLedger(state.companySatisfaction ?? INITIAL_COMPANY_SATISFACTION);

  return {
    ...state,
    pendingMonthlyLongTermPayout: nextPendingLongTermPayout,
    currentMonthLedger: {
      ...baseLedger,
      longTermAccruedRevenue: nextPendingLongTermPayout,
    },
    activeOrders: nextActive,
  };
}

// ============================================================================
// Weekly (Sunday 23:59), Daily, Monthly (1st of Month) & Annual (1 Styczeń)
// ============================================================================

/**
 * Evaluates all active contracts on Sunday at 23:59:
 * - No late pickups & no undelivered packages: +4% (max 100%)
 * - Late pickup(s): -12% per late pickup
 * - Undelivered packages: -18% satisfaction + financial penalty of 2x rate per undelivered package
 * - Drops below 20%: contract is terminated and its final score counts toward company annualSatisfactionAvg
 */
export function settleWeeklySatisfaction(
  state: OrderEconomyState,
  sundayGameDay: number,
  sundayMinutes: number,
  buildings: readonly Building[] = PROCEDURAL_BUILDINGS
): OrderEconomyState {
  if (state.activeOrders.length === 0) return state;

  let nextBalance = state.balance;
  let nextSatisfactionHistory = Array.isArray(state.satisfactionHistory)
    ? state.satisfactionHistory
    : [];
  const baseCompanySat = getRolling30DaySatisfaction(state, sundayGameDay);
  let nextLedger =
    state.currentMonthLedger ?? createEmptyCurrentMonthLedger(baseCompanySat);
  const useRandomRng = sundayGameDay >= EARLY_OFFERS_DAY_LIMIT;
  let rngState = useRandomRng ? state.randomRngState : state.rngState;

  const { deliveryBuildings } = getBuildingPools(buildings);
  const remainingActive: ActiveOrder[] = [];
  const newlyArchived: ActiveOrder[] = [];
  const settlementResults: WeeklyOrderSettlementResult[] = [];

  for (const order of state.activeOrders) {
    if (order.status !== 'active' || order.weekly.lastSettledSundayGameDay === sundayGameDay) {
      remainingActive.push(order);
      continue;
    }

    const latePickups = order.weekly.latePickupsThisWeek;
    const undeliveredPackages = Math.max(
      0,
      order.weekly.expectedPackagesThisWeek - order.weekly.deliveredPackagesThisWeek
    );

    let delta = 0;
    let penaltyAmount = 0;

    if (latePickups === 0 && undeliveredPackages === 0) {
      delta = WEEKLY_ON_TIME_SATISFACTION_BONUS;
    } else {
      if (latePickups > 0) {
        delta -= latePickups * LATE_PICKUP_SATISFACTION_PENALTY;
      }
      if (undeliveredPackages > 0) {
        delta -= UNDELIVERED_WEEK_SATISFACTION_PENALTY;
        penaltyAmount = roundCurrency(
          undeliveredPackages * order.ratePerPackage * UNDELIVERED_PACKAGE_PENALTY_MULTIPLIER
        );
        nextBalance = roundCurrency(nextBalance - penaltyAmount);
        nextLedger = {
          ...nextLedger,
          penaltyExpenses: roundCurrency(nextLedger.penaltyExpenses + penaltyAmount),
        };
      }
    }

    const previousSatisfaction =
      order.kind === 'short_term'
        ? computeShortTermOrderLiveSatisfaction(order, sundayMinutes)
        : clampSatisfaction(order.satisfaction);
    let newSatisfaction = clampSatisfaction(previousSatisfaction + delta);
    if (order.kind === 'short_term') {
      // Never allow a Sunday bonus to raise a short-term order above its active time threshold
      const timeCap = computeShortTermOrderLiveSatisfaction(
        {
          ...order,
          satisfaction: INITIAL_SHORT_TERM_ORDER_SATISFACTION,
          weekly: { ...order.weekly, lastSettledSundayGameDay: null },
        },
        sundayMinutes
      );
      newSatisfaction = Math.min(newSatisfaction, timeCap);
    }
    const terminated = newSatisfaction < CONTRACT_TERMINATION_THRESHOLD;

    settlementResults.push({
      orderId: order.id,
      clientName: order.clientName,
      sundayGameDay,
      previousSatisfaction,
      newSatisfaction,
      satisfactionDelta: newSatisfaction - previousSatisfaction,
      latePickups,
      undeliveredPackages,
      penaltyAmount,
      terminated,
    });

    // Record terminated orders (0%) into both rolling 30-day history and monthly ledger.
    // Ongoing non-terminated long-term contracts are reflected live via `state.activeOrders` in
    // `getRolling30DaySatisfaction`, so we only log their weekly sample into `currentMonthLedger`
    // to avoid double-counting them 4x per month in the rolling 30-day window.
    if (terminated) {
      nextSatisfactionHistory = recordRollingSatisfactionSample(
        nextSatisfactionHistory,
        sundayGameDay,
        0
      );
      nextLedger = recordMonthlySatisfactionSample(nextLedger, 0);
    } else if (
      order.kind === 'long_term' &&
      (order.weekly.expectedPackagesThisWeek > 0 ||
        order.weekly.deliveredPackagesThisWeek > 0 ||
        latePickups > 0 ||
        undeliveredPackages > 0)
    ) {
      nextLedger = recordMonthlySatisfactionSample(nextLedger, newSatisfaction);
    }

    if (terminated) {
      nextLedger = {
        ...nextLedger,
        failedOrdersCount: (nextLedger.failedOrdersCount ?? 0) + 1,
      };
      newlyArchived.push({
        ...order,
        status: 'terminated',
        satisfaction: newSatisfaction,
        totalPenaltiesPaid: roundCurrency(order.totalPenaltiesPaid + penaltyAmount),
        concludedAtGameDay: sundayGameDay,
        concludedAtMinutes: sundayMinutes,
        conclusionKind: 'incomplete',
        terminationReason: 'Zadowolenie klienta spadło poniżej 20%',
        weekly: {
          ...order.weekly,
          lastSettledSundayGameDay: sundayGameDay,
        },
      });
      continue;
    }

    // Prepare tracking for the upcoming week starting Monday (sundayGameDay + 1)
    const nextWeekStartGameDay = sundayGameDay + 1;
    const nextSundayGameDay = nextWeekStartGameDay + (DAYS_PER_WEEK - 1);

    if (order.kind === 'long_term') {
      const nextStopsRes = buildDeliveryStops(
        rngState,
        `${order.id}-w${nextWeekStartGameDay}`,
        order.packagesPerWeek,
        order.pickupLocation.buildingId,
        deliveryBuildings
      );
      rngState = nextStopsRes.nextState;

      remainingActive.push({
        ...order,
        satisfaction: newSatisfaction,
        totalPenaltiesPaid: roundCurrency(order.totalPenaltiesPaid + penaltyAmount),
        currentWeekDeliveryStops: nextStopsRes.stops,
        weekly: {
          weekStartGameDay: nextWeekStartGameDay,
          expectedPackagesThisWeek: order.packagesPerWeek,
          pickedUpPackagesThisWeek: 0,
          deliveredPackagesThisWeek: 0,
          latePickupsThisWeek: 0,
          lastSettledSundayGameDay: sundayGameDay,
        },
      });
    } else {
      const remainingPackages = Math.max(0, order.totalPackages - order.deliveredPackagesTotal);
      const nextExpected =
        order.endGameDay <= nextSundayGameDay
          ? remainingPackages
          : Math.min(
            remainingPackages,
            Math.max(
              1,
              Math.ceil(
                (remainingPackages * DAYS_PER_WEEK) /
                Math.max(1, order.endGameDay - nextWeekStartGameDay + 1)
              )
            )
          );

      remainingActive.push({
        ...order,
        satisfaction: newSatisfaction,
        totalPenaltiesPaid: roundCurrency(order.totalPenaltiesPaid + penaltyAmount),
        weekly: {
          weekStartGameDay: nextWeekStartGameDay,
          expectedPackagesThisWeek: nextExpected,
          pickedUpPackagesThisWeek: 0,
          deliveredPackagesThisWeek: 0,
          latePickupsThisWeek: 0,
          lastSettledSundayGameDay: sundayGameDay,
        },
      });
    }
  }

  const companySatisfaction = getRolling30DaySatisfaction(
    {
      satisfactionHistory: nextSatisfactionHistory,
      lastProcessedMinutes: sundayMinutes,
      activeOrders: remainingActive,
    },
    sundayGameDay
  );
  const reputationLevel = calculateReputationLevel(
    state.completedOrdersCount,
    companySatisfaction
  );
  const archivedIds = new Set(newlyArchived.map((o) => o.id));
  const cleanedWarehouse = removeOrderIdsFromWarehouseInventory(
    state.warehouseInventory,
    state.warehousePackages,
    archivedIds
  );

  return {
    ...state,
    balance: nextBalance,
    companySatisfaction,
    annualSatisfactionAvg: companySatisfaction,
    satisfactionHistory: nextSatisfactionHistory,
    currentMonthLedger: nextLedger,
    reputationLevel,
    warehouseInventory: cleanedWarehouse.warehouseInventory,
    warehousePackages: cleanedWarehouse.warehousePackages,
    activeOrders: remainingActive,
    archivedOrders: [...newlyArchived, ...state.archivedOrders].slice(0, MAX_ARCHIVED_ORDERS),
    recentWeeklySettlements: [...settlementResults, ...state.recentWeeklySettlements].slice(0, 20),
    weeklyPriorityOrder: pruneInactiveOrderIdsFromWeeklyPriority(
      removeOrderIdsFromWeeklyPriority(state.weeklyPriorityOrder, archivedIds),
      remainingActive
    ),
    ...(useRandomRng ? { randomRngState: rngState } : { rngState }),
  };
}

/**
 * Executes the automatic 1st-of-month financial settlement (starting 1 Lipiec, Rok 1):
 * - Deducts Base upkeep for current warehouse level ($350/$440/$540/$680) + additional bike insurance
 *   (+$90/mies. for 2nd & 3rd bike) + any hired staff salaries/insurance
 * - Pays out accumulated long-term contract earnings from the previous month
 * - Preserves rolling 30-day client satisfaction without resetting on the 1st of the month
 */
export function processMonthlySettlement(
  state: OrderEconomyState,
  settlementDate: GameCalendarDate
): OrderEconomyState {
  if (settlementDate.dayOfMonth !== 1 || settlementDate.monthKey === state.lastSettledMonthKey) {
    return state;
  }

  const prevMonthIndex = (settlementDate.monthIndex + 11) % 12;
  const prevMonthYear =
    settlementDate.monthIndex === 0 ? settlementDate.year - 1 : settlementDate.year;
  const prevMonthName = POLISH_MONTHS[prevMonthIndex].name;

  const settledMonthLastGameDay = Math.max(1, settlementDate.gameDay - 1);
  const monthlyCosts = calculateMonthlyCompanyCosts(state, settledMonthLastGameDay);
  const longTermContractPayout = roundCurrency(state.pendingMonthlyLongTermPayout);
  const settlementCashDelta = roundCurrency(longTermContractPayout - monthlyCosts.totalFixedCosts);
  const balanceAfter = roundCurrency(state.balance + settlementCashDelta);

  const companySat = getRolling30DaySatisfaction(state, settlementDate.gameDay);
  const ledger = state.currentMonthLedger ?? createEmptyCurrentMonthLedger(companySat);
  const shortTermRevenue = roundCurrency(ledger.shortTermRevenue);
  const fuelExpenses = roundCurrency(ledger.fuelExpenses);
  const repairExpenses = roundCurrency(ledger.repairExpenses);
  const penaltyExpenses = roundCurrency(ledger.penaltyExpenses);
  const trainingExpenses = roundCurrency(ledger.trainingExpenses ?? 0);
  const quickBoxExpenses = roundCurrency(ledger.quickBoxExpenses ?? 0);
  const totalRevenue = roundCurrency(shortTermRevenue + longTermContractPayout);
  const totalExpenses = roundCurrency(
    monthlyCosts.totalFixedCosts +
      fuelExpenses +
      repairExpenses +
      penaltyExpenses +
      trainingExpenses +
      quickBoxExpenses
  );
  const netChange = roundCurrency(totalRevenue - totalExpenses);
  const averageSatisfaction = companySat;

  const record: MonthlySettlementRecord = {
    id: `settlement-${settlementDate.monthKey}`,
    year: settlementDate.year,
    monthIndex: settlementDate.monthIndex,
    monthName: settlementDate.monthName,
    settledPeriodLabel: `${prevMonthName} Rok ${prevMonthYear}`,
    baseUpkeepAndTaxCost: monthlyCosts.baseUpkeepAndTaxCost,
    salariesCost: monthlyCosts.salariesCost,
    courierInsuranceCost: monthlyCosts.courierInsuranceCost,
    scooterInsuranceCost: monthlyCosts.scooterInsuranceCost,
    vanInsuranceCost: monthlyCosts.vanInsuranceCost,
    insuranceCost: monthlyCosts.insuranceCost,
    totalFixedCosts: monthlyCosts.totalFixedCosts,
    longTermContractPayout,
    shortTermRevenue,
    fuelExpenses,
    repairExpenses,
    penaltyExpenses,
    totalRevenue,
    totalExpenses,
    completedOrdersCount: ledger.completedOrdersCount,
    failedOrdersCount: ledger.failedOrdersCount ?? 0,
    averageSatisfaction,
    netChange,
    balanceAfter,
  };

  const resetActiveOrders = state.activeOrders.map((order) =>
    order.kind === 'long_term' ? { ...order, accruedMonthlyPayout: 0 } : order
  );

  return {
    ...state,
    balance: balanceAfter,
    companySatisfaction: companySat,
    annualSatisfactionAvg: companySat,
    pendingMonthlyLongTermPayout: 0,
    currentMonthLedger: createEmptyCurrentMonthLedger(companySat),
    activeOrders: resetActiveOrders,
    monthlySettlements: [record, ...state.monthlySettlements].slice(
      0,
      MAX_MONTHLY_SETTLEMENTS_HISTORY
    ),
    lastSettledMonthKey: settlementDate.monthKey,
  };
}

/**
 * Evaluates end-of-day long-term contract pickup & 3-day delivery-window deadlines
 * when rolling over into `date` (00:00).
 * - Missed/incomplete scheduled pickup on `prevGameDay` counts as a late pickup (`latePickupsThisWeek`).
 * - Picked-up batch still undelivered after its 3-day delivery deadline (`deliveryDeadlineGameDay`)
 *   before Sunday 23:59 records one overdue incident (`latePickupsThisWeek`) per batch.
 */
function evaluateDailyLongTermDeadlines(
  state: OrderEconomyState,
  date: GameCalendarDate
): OrderEconomyState {
  const prevGameDay = date.gameDay - 1;
  if (prevGameDay < 1 || state.activeOrders.length === 0) return state;

  const prevWeekdayIndex = (prevGameDay - 1) % DAYS_PER_WEEK;
  let changed = false;

  const nextActiveOrders = state.activeOrders.map((order) => {
    if (order.status !== 'active' || order.kind !== 'long_term') return order;

    let lateIncidentsToAdd = 0;
    let nextPenalizedBatchDay = order.weekly.penalizedDeliveryBatchGameDay;

    // 1. Scheduled pickup day rolled over with unpicked packages
    if (
      order.pickupWeekdays.includes(prevWeekdayIndex) &&
      prevGameDay >= order.acceptedAtGameDay &&
      prevGameDay < order.endGameDay
    ) {
      const acceptedAfterClosingSameDay =
        order.acceptedAtGameDay === prevGameDay && isNightHoursForTime(order.acceptedAtMinutes);
      if (!acceptedAfterClosingSameDay) {
        const dayQuota = getLongTermPickupDayQuota(order, prevWeekdayIndex);
        const pickedUpOnPrevDay =
          order.weekly.lastPickupGameDay === prevGameDay
            ? (order.weekly.pickedUpOnLastPickupDay ?? 0)
            : 0;
        const remainingWeeklyUnpicked = Math.max(
          0,
          order.weekly.expectedPackagesThisWeek - order.weekly.pickedUpPackagesThisWeek
        );
        if (dayQuota - pickedUpOnPrevDay > 0 && remainingWeeklyUnpicked > 0) {
          lateIncidentsToAdd += 1;
        }
      }
    }

    // 2. 3-day post-pickup delivery window elapsed (prior to Sunday 23:59 settlement) with undelivered packages
    if (prevWeekdayIndex !== SUNDAY_WEEKDAY_INDEX) {
      const storedInWarehouse = getStoredPackagesForOrder(state, order.id);
      const undeliveredInPossession = Math.max(
        storedInWarehouse,
        Math.max(0, (order.pickedUpPackagesTotal ?? 0) - order.deliveredPackagesTotal)
      );
      const lastPickupDay = order.weekly.lastPickupGameDay;
      if (
        undeliveredInPossession > 0 &&
        lastPickupDay !== undefined &&
        nextPenalizedBatchDay !== lastPickupDay
      ) {
        const deliveryDeadline = getLongTermDeliveryDeadlineGameDay(
          lastPickupDay,
          order.endGameDay
        );
        if (prevGameDay >= deliveryDeadline) {
          lateIncidentsToAdd += 1;
          nextPenalizedBatchDay = lastPickupDay;
        }
      }
    }

    if (lateIncidentsToAdd === 0) return order;
    changed = true;
    return {
      ...order,
      weekly: {
        ...order.weekly,
        latePickupsThisWeek: order.weekly.latePickupsThisWeek + lateIncidentsToAdd,
        ...(nextPenalizedBatchDay !== undefined
          ? { penalizedDeliveryBatchGameDay: nextPenalizedBatchDay }
          : {}),
      },
    };
  });

  return changed ? { ...state, activeOrders: nextActiveOrders } : state;
}

function concludeDueOrdersOnNewDay(
  state: OrderEconomyState,
  date: GameCalendarDate,
  dayStartMinutes: number
): OrderEconomyState {
  if (state.activeOrders.length === 0) return state;

  let balance = state.balance;
  let completedOrdersCount = state.completedOrdersCount;
  let nextSatisfactionHistory = Array.isArray(state.satisfactionHistory)
    ? state.satisfactionHistory
    : [];
  const baseCompanySat = getRolling30DaySatisfaction(state, date.gameDay);
  let nextLedger =
    state.currentMonthLedger ?? createEmptyCurrentMonthLedger(baseCompanySat);

  const stillActive: ActiveOrder[] = [];
  const newlyArchived: ActiveOrder[] = [];

  for (const order of state.activeOrders) {
    if (order.status !== 'active' || date.gameDay < order.endGameDay) {
      stillActive.push(order);
      continue;
    }

    if (order.kind === 'long_term') {
      // Long-term contract reached its end date without termination -> completed!
      completedOrdersCount += 1;
      const finalScore = clampSatisfaction(order.satisfaction);
      nextSatisfactionHistory = recordRollingSatisfactionSample(
        nextSatisfactionHistory,
        date.gameDay,
        finalScore
      );
      nextLedger = recordMonthlySatisfactionSample(
        {
          ...nextLedger,
          completedOrdersCount: nextLedger.completedOrdersCount + 1,
        },
        finalScore
      );
      newlyArchived.push({
        ...order,
        status: 'completed',
        satisfaction: finalScore,
        concludedAtGameDay: date.gameDay,
        concludedAtMinutes: dayStartMinutes,
        conclusionKind: 'completed',
      });
    } else {
      // Short-term order passed its deadline without finishing all packages:
      // - >= 50% packages delivered -> archived as 'expired' with 50% score
      // - < 50% packages delivered -> archived as 'terminated' with 0% score
      const remainingPackages = Math.max(0, order.totalPackages - order.deliveredPackagesTotal);
      const penalty = roundCurrency(
        remainingPackages * order.ratePerPackage * UNDELIVERED_PACKAGE_PENALTY_MULTIPLIER
      );
      balance = roundCurrency(balance - penalty);
      const deliveredRatio =
        order.totalPackages > 0 ? order.deliveredPackagesTotal / order.totalPackages : 0;
      const metHalfQuota = deliveredRatio >= 0.5;
      const finalSatisfaction = metHalfQuota ? 50 : 0;
      const finalStatus: 'expired' | 'terminated' = metHalfQuota ? 'expired' : 'terminated';

      nextSatisfactionHistory = recordRollingSatisfactionSample(
        nextSatisfactionHistory,
        date.gameDay,
        finalSatisfaction
      );
      nextLedger = recordMonthlySatisfactionSample(
        {
          ...nextLedger,
          penaltyExpenses: roundCurrency(nextLedger.penaltyExpenses + penalty),
          failedOrdersCount: (nextLedger.failedOrdersCount ?? 0) + 1,
        },
        finalSatisfaction
      );

      newlyArchived.push({
        ...order,
        status: finalStatus,
        satisfaction: finalSatisfaction,
        totalPenaltiesPaid: roundCurrency(order.totalPenaltiesPaid + penalty),
        concludedAtGameDay: date.gameDay,
        concludedAtMinutes: dayStartMinutes,
        conclusionKind: 'incomplete',
        terminationReason:
          remainingPackages > 0
            ? `Nie dostarczono ${remainingPackages} paczek w terminie`
            : undefined,
      });
    }
  }

  if (newlyArchived.length === 0) return state;

  const companySatisfaction = getRolling30DaySatisfaction(
    {
      satisfactionHistory: nextSatisfactionHistory,
      lastProcessedMinutes: dayStartMinutes,
      activeOrders: stillActive,
    },
    date.gameDay
  );
  const reputationLevel = calculateReputationLevel(completedOrdersCount, companySatisfaction);

  const archivedIds = new Set(newlyArchived.map((o) => o.id));
  const cleanedWarehouse = removeOrderIdsFromWarehouseInventory(
    state.warehouseInventory,
    state.warehousePackages,
    archivedIds
  );

  return {
    ...state,
    balance,
    completedOrdersCount,
    companySatisfaction,
    annualSatisfactionAvg: companySatisfaction,
    satisfactionHistory: nextSatisfactionHistory,
    currentMonthLedger: nextLedger,
    reputationLevel,
    warehouseInventory: cleanedWarehouse.warehouseInventory,
    warehousePackages: cleanedWarehouse.warehousePackages,
    activeOrders: stillActive,
    archivedOrders: [...newlyArchived, ...state.archivedOrders].slice(0, MAX_ARCHIVED_ORDERS),
    weeklyPriorityOrder: pruneInactiveOrderIdsFromWeeklyPriority(
      removeOrderIdsFromWeeklyPriority(state.weeklyPriorityOrder, archivedIds),
      stillActive
    ),
  };
}

function rollDailyOfferCountWithMemory(
  rngState: number,
  rollingSatisfaction: number,
  recentCounts: readonly number[]
): { count: number; nextRngState: number } {
  // Base daily weights for [0, 1, 2, 3] new offers tuned by 30-day rolling satisfaction:
  // - sat30 > 90: slightly higher weights for 2–3 offers/day (still hard-capped at 3)
  // - 75 <= sat30 <= 90: neutral standard weights
  // - sat30 < 75: slightly higher weights for 0–1 offers/day (still hard-capped at 3)
  let w0: number;
  let w1: number;
  let w2: number;
  let w3: number;

  if (rollingSatisfaction > HIGH_SATISFACTION_THRESHOLD) {
    w0 = 18;
    w1 = 30;
    w2 = 33;
    w3 = 19;
  } else if (rollingSatisfaction < LOW_SATISFACTION_THRESHOLD) {
    w0 = 36;
    w1 = 38;
    w2 = 19;
    w3 = 7;
  } else {
    w0 = 26;
    w1 = 36;
    w2 = 26;
    w3 = 12;
  }

  const prev1 = recentCounts.length >= 1 ? recentCounts[recentCounts.length - 1] : null;
  const prev2 = recentCounts.length >= 2 ? recentCounts[recentCounts.length - 2] : null;

  // Previous-day memory rules for organic pacing with natural breathing room:
  // - Yesterday was 3 -> force today to 0 or 1 (never 3 back-to-back)
  // - Yesterday was 2 -> cap today to 0..2 (and gently cool down after consecutive 2-offer days)
  // - Two consecutive 0-offer days -> force today to 1 or 2
  if (prev1 !== null && prev1 >= DAILY_OFFERS_MAX) {
    w2 = 0;
    w3 = 0;
  } else if (prev1 === 2) {
    w3 = 0;
    if (prev2 !== null && prev2 >= 2) {
      w2 = Math.max(1, Math.round(w2 * 0.35));
    }
  } else if (prev1 === 0 && prev2 === 0) {
    w0 = 0;
    w3 = 0;
  }

  const weights = [w0, w1, w2, w3];
  const totalWeight = w0 + w1 + w2 + w3;
  const step = nextRng(rngState);
  if (totalWeight <= 0) {
    return { count: 1, nextRngState: step.nextState };
  }

  let cursor = step.value * totalWeight;
  for (let count = 0; count <= DAILY_OFFERS_MAX; count++) {
    cursor -= weights[count];
    if (cursor < 0) {
      return { count, nextRngState: step.nextState };
    }
  }

  return { count: Math.min(DAILY_OFFERS_MAX, 1), nextRngState: step.nextState };
}

function processDailyOfferLifecycle(
  state: OrderEconomyState,
  date: GameCalendarDate,
  dayStartMinutes: number,
  buildings: readonly Building[]
): OrderEconomyState {
  // 1. Expire unused offers (2 days short-term / 3 days long-term / 3 days special)
  const validOffers = state.pendingOffers.filter((offer) => offer.expiresAtGameDay > date.gameDay);
  let nextState: OrderEconomyState =
    validOffers.length !== state.pendingOffers.length
      ? { ...state, pendingOffers: validOffers }
      : state;

  // 2. Ensure special offer countdown is initialized (safe fallback for legacy saves)
  if (nextState.nextSpecialOfferGameDay === undefined) {
    const initSpecial = rngInt(
      nextState.randomRngState,
      SPECIAL_OFFER_INITIAL_MIN_DAY,
      SPECIAL_OFFER_INITIAL_MAX_DAY
    );
    const fallbackDay =
      date.gameDay < SPECIAL_OFFER_INITIAL_MIN_DAY
        ? initSpecial.value
        : date.gameDay +
          Math.max(1, initSpecial.value - SPECIAL_OFFER_INITIAL_MIN_DAY + 5);
    nextState = {
      ...nextState,
      nextSpecialOfferGameDay: fallbackDay,
      randomRngState: initSpecial.nextState,
    };
  }

  // 3. Rare Special Offer trigger (appears once every 30–60 gameplay days, starting Day 18..35)
  const hasPendingSpecial = nextState.pendingOffers.some(
    (offer) => offer.kind === 'short_term' && Boolean(offer.isSpecial)
  );
  if (
    !hasPendingSpecial &&
    nextState.nextSpecialOfferGameDay !== undefined &&
    date.gameDay >= nextState.nextSpecialOfferGameDay
  ) {
    const specialGenerated = generateSpecialOffer(nextState, dayStartMinutes, buildings);
    const intervalStep = rngInt(
      specialGenerated.nextRandomRngState,
      SPECIAL_OFFER_INTERVAL_MIN_DAYS,
      SPECIAL_OFFER_INTERVAL_MAX_DAYS
    );
    nextState = {
      ...nextState,
      pendingOffers: [...nextState.pendingOffers, specialGenerated.offer],
      nextOrderSeq: nextState.nextOrderSeq + 1,
      nextSpecialOfferGameDay: date.gameDay + intervalStep.value,
      specialOfferHigherTierNext: specialGenerated.nextSpecialOfferHigherTierNext,
      randomRngState: intervalStep.nextState,
    };
  }

  // 4. Hybrid regular offer inflow schedule:
  //    - Days 1–7: steady 1-1-0 3-day cycle (days 1,2,4,5,7 -> 1 offer; days 3,6 -> 0 offers)
  //    - Day 8+: daily weighted roll of 0 / 1 / 2 / 3 offers with previous-day memory & 30-day satisfaction weighting
  const isEarlyPeriod = date.gameDay <= EARLY_OFFERS_DAY_LIMIT;

  if (isEarlyPeriod) {
    if (date.gameDay > nextState.lastOfferGenerationGameDay) {
      const cycleDayIndex = (date.gameDay - 1) % 3;
      const desiredEarlyCount = cycleDayIndex === 2 ? 0 : 1;
      if (desiredEarlyCount > 0) {
        nextState = generateOffersBatch(
          nextState,
          desiredEarlyCount,
          dayStartMinutes,
          buildings,
          false
        );
      }
      const prevHistory = Array.isArray(nextState.recentDailyOfferCounts)
        ? nextState.recentDailyOfferCounts
        : [];
      nextState = {
        ...nextState,
        lastOfferGenerationGameDay: date.gameDay,
        recentDailyOfferCounts: [...prevHistory, desiredEarlyCount].slice(-4),
      };
    }
    return nextState;
  }

  if (date.gameDay > nextState.lastOfferGenerationGameDay) {
    const rollingSatisfaction = getRolling30DaySatisfaction(nextState, date.gameDay);
    const prevHistory = Array.isArray(nextState.recentDailyOfferCounts)
      ? nextState.recentDailyOfferCounts
      : [];
    const rolled = rollDailyOfferCountWithMemory(
      nextState.randomRngState,
      rollingSatisfaction,
      prevHistory
    );
    const desiredCount = Math.max(0, Math.min(DAILY_OFFERS_MAX, rolled.count));

    nextState = {
      ...nextState,
      randomRngState: rolled.nextRngState,
      lastOfferGenerationGameDay: date.gameDay,
      recentDailyOfferCounts: [...prevHistory, desiredCount].slice(-4),
    };

    if (desiredCount > 0) {
      nextState = generateOffersBatch(
        nextState,
        desiredCount,
        dayStartMinutes,
        buildings,
        true
      );
    }
  }

  return nextState;
}

/**
 * Fast O(1) check whether advancing from `prevMinutes` to `nextMinutes`
 * crosses any economic trigger (day boundary 00:00, QuickBox 10:00, Sunday 23:59,
 * random event daytime trigger, or temporary effect expiration).
 */
const devEventTestModules = import.meta.glob('../../devVanTest.ts', { eager: true }) as Record<
  string,
  { DEV_DAILY_RANDOM_EVENT?: boolean }
>;
const DEV_DAILY_RANDOM_EVENT = Boolean(
  Object.values(devEventTestModules)[0]?.DEV_DAILY_RANDOM_EVENT
);

/**
 * Fast O(1) boundary check used by the 60fps clock tick in `App.tsx` so `advanceOrderEconomy`
 * is only invoked when crossing a day boundary, QuickBox 10:00 opening, Sunday 23:59,
 * a scheduled random event daytime trigger, or a temporary effect expiration.
 */
export function hasEconomyBoundaryBetween(
  prevMinutes: number,
  nextMinutes: number,
  state?: Pick<
    OrderEconomyState,
    'nextRandomEventMinutes' | 'activeRandomEvent' | 'activeTemporaryEffects'
  > &
    Partial<Pick<OrderEconomyState, 'activeOrders'>>
): boolean {
  const prev = Math.floor(prevMinutes);
  const next = Math.floor(nextMinutes);
  if (next <= prev) return false;

  const prevElapsedDay = Math.floor(prev / MINUTES_PER_DAY);
  const nextElapsedDay = Math.floor(next / MINUTES_PER_DAY);
  if (nextElapsedDay > prevElapsedDay) return true;

  // Same day: check if we crossed QuickBox 10:00 opening time
  const quickBoxTrigger = prevElapsedDay * MINUTES_PER_DAY + QUICKBOX_READY_MINUTE_OF_DAY;
  if (prev < quickBoxTrigger && next >= quickBoxTrigger) {
    return true;
  }

  // Same day: check if we crossed Sunday 23:59
  if (prevElapsedDay % DAYS_PER_WEEK === SUNDAY_WEEKDAY_INDEX) {
    const sundayTrigger = prevElapsedDay * MINUTES_PER_DAY + SUNDAY_SETTLEMENT_MINUTE_OF_DAY;
    if (prev < sundayTrigger && next >= sundayTrigger) {
      return true;
    }
  }

  // Same day: check if a scheduled random event triggers during daytime hours
  if (
    state &&
    !state.activeRandomEvent &&
    typeof state.nextRandomEventMinutes === 'number' &&
    Number.isFinite(state.nextRandomEventMinutes) &&
    next >= state.nextRandomEventMinutes
  ) {
    return true;
  }

  // Dev test mode: pull far-future random event schedule into the current/next day on first tick
  if (
    DEV_DAILY_RANDOM_EVENT &&
    state &&
    !state.activeRandomEvent &&
    (typeof state.nextRandomEventMinutes !== 'number' ||
      !Number.isFinite(state.nextRandomEventMinutes) ||
      (state.nextRandomEventMinutes > next + MINUTES_PER_DAY &&
        Math.floor(state.nextRandomEventMinutes / MINUTES_PER_DAY) > nextElapsedDay + 1))
  ) {
    return true;
  }

  // Same day: check if any active temporary effect expired
  if (state && Array.isArray(state.activeTemporaryEffects) && state.activeTemporaryEffects.length > 0) {
    for (let i = 0; i < state.activeTemporaryEffects.length; i++) {
      if (state.activeTemporaryEffects[i].expiresAtMinutes <= next) {
        return true;
      }
    }
  }

  // Same day: check if any active short-term order crossed a live satisfaction threshold
  // (e.g. 24h express window elapsed -> 100% drops to 80%)
  if (state && Array.isArray(state.activeOrders) && state.activeOrders.length > 0) {
    for (let i = 0; i < state.activeOrders.length; i++) {
      const order = state.activeOrders[i];
      if (order && order.kind === 'short_term' && order.status === 'active') {
        const liveSat = computeShortTermOrderLiveSatisfaction(order, next);
        if (liveSat !== order.satisfaction) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Syncs stored `satisfaction` on active short-term orders against their live time thresholds.
 * Allocates zero objects unless at least one active short-term order actually changed threshold.
 */
function syncActiveShortTermOrderSatisfactions(
  state: OrderEconomyState,
  targetMinutes: number
): OrderEconomyState {
  const activeOrders = state.activeOrders;
  if (activeOrders.length === 0) return state;

  let nextActive: ActiveOrder[] | null = null;
  for (let i = 0; i < activeOrders.length; i++) {
    const order = activeOrders[i];
    if (order.kind !== 'short_term' || order.status !== 'active') continue;
    const liveSat = computeShortTermOrderLiveSatisfaction(order, targetMinutes);
    if (liveSat !== order.satisfaction) {
      if (nextActive === null) {
        nextActive = activeOrders.slice();
      }
      nextActive[i] = {
        ...order,
        satisfaction: liveSat,
      };
    }
  }

  return nextActive ? { ...state, activeOrders: nextActive } : state;
}

function processRandomEventsAndEffects(
  state: OrderEconomyState,
  targetMinutes: number
): OrderEconomyState {
  let current = state;

  // 1. Prune expired temporary effects
  const rawEffects = Array.isArray(current.activeTemporaryEffects)
    ? current.activeTemporaryEffects
    : [];
  const validEffects = rawEffects.filter((eff) => eff.expiresAtMinutes > targetMinutes);
  if (validEffects.length !== rawEffects.length) {
    current = {
      ...current,
      activeTemporaryEffects: validEffects,
    };
  }

  const targetElapsedDay = Math.floor(Math.max(0, targetMinutes) / MINUTES_PER_DAY);
  const targetDate = getCalendarDateFromElapsedDays(targetElapsedDay);
  const minuteOfDay = Math.max(0, Math.floor(targetMinutes)) % MINUTES_PER_DAY;

  // 2. Ensure nextRandomEventMinutes is initialized (or shortened in DEV_DAILY_RANDOM_EVENT mode)
  const hasValidNextEvent =
    typeof current.nextRandomEventMinutes === 'number' &&
    Number.isFinite(current.nextRandomEventMinutes);
  const needsDevShorten =
    DEV_DAILY_RANDOM_EVENT &&
    !current.activeRandomEvent &&
    (!hasValidNextEvent ||
      (current.nextRandomEventMinutes! > targetMinutes + MINUTES_PER_DAY &&
        Math.floor(current.nextRandomEventMinutes! / MINUTES_PER_DAY) > targetElapsedDay + 1));

  if (needsDevShorten) {
    // Schedule in the current day (08:00–19:00) if daytime remains, otherwise next day (08:00–19:00)
    if (targetDate.dayOfMonth !== 1 && minuteOfDay < RANDOM_EVENT_END_MINUTE_OF_DAY - 10) {
      const earliestMinute = Math.max(RANDOM_EVENT_START_MINUTE_OF_DAY, minuteOfDay + 5);
      const rolledMinute = rngInt(
        current.randomRngState,
        earliestMinute,
        RANDOM_EVENT_END_MINUTE_OF_DAY
      );
      current = {
        ...current,
        nextRandomEventMinutes: targetElapsedDay * MINUTES_PER_DAY + rolledMinute.value,
        randomRngState: rolledMinute.nextState,
      };
    } else {
      const rolled = rollRandomEventMinutesInDayRange(
        current.randomRngState,
        targetDate.gameDay + 1,
        targetDate.gameDay + 1
      );
      current = {
        ...current,
        nextRandomEventMinutes: rolled.minutes,
        randomRngState: rolled.nextState,
      };
    }
  } else if (!hasValidNextEvent) {
    const minDay =
      targetDate.gameDay < RANDOM_EVENT_INITIAL_MIN_DAY
        ? RANDOM_EVENT_INITIAL_MIN_DAY
        : targetDate.gameDay + 5;
    const maxDay =
      targetDate.gameDay < RANDOM_EVENT_INITIAL_MIN_DAY
        ? RANDOM_EVENT_INITIAL_MAX_DAY
        : targetDate.gameDay + 14;
    const rolled = rollRandomEventMinutesInDayRange(current.randomRngState, minDay, maxDay);
    current = {
      ...current,
      nextRandomEventMinutes: rolled.minutes,
      randomRngState: rolled.nextState,
    };
  }

  // 3. Trigger a new random event when due and none is currently active
  if (
    !current.activeRandomEvent &&
    current.nextRandomEventMinutes !== undefined &&
    targetMinutes >= current.nextRandomEventMinutes
  ) {
    // Avoid colliding with 1st-of-month MonthlyReportModal -> defer to Day 2 at 08:00–19:00
    if (targetDate.dayOfMonth === 1) {
      const deferred = rollRandomEventMinutesInDayRange(
        current.randomRngState,
        targetDate.gameDay + 1,
        targetDate.gameDay + 1
      );
      return {
        ...current,
        nextRandomEventMinutes: deferred.minutes,
        randomRngState: deferred.nextState,
      };
    }

    const eligibleEvents = RANDOM_EVENTS.filter((evt) => isRandomEventEligible(evt, current));
    if (eligibleEvents.length > 0) {
      const recentSet = new Set<RandomEventId>(current.recentRandomEventIds ?? []);
      const freshEvents = eligibleEvents.filter((e) => !recentSet.has(e.id));
      const candidates = freshEvents.length > 0 ? freshEvents : eligibleEvents;

      const pickStep = rngPick(current.randomRngState, candidates);
      const seedStep = nextRng(pickStep.nextState);
      const nextMinDay = DEV_DAILY_RANDOM_EVENT
        ? targetDate.gameDay + 1
        : targetDate.gameDay + RANDOM_EVENT_INTERVAL_MIN_DAYS;
      const nextMaxDay = DEV_DAILY_RANDOM_EVENT
        ? targetDate.gameDay + 1
        : targetDate.gameDay + RANDOM_EVENT_INTERVAL_MAX_DAYS;
      const nextSchedule = rollRandomEventMinutesInDayRange(
        seedStep.nextState,
        nextMinDay,
        nextMaxDay
      );

      const triggeredEvent: ActiveRandomEvent = {
        id: pickStep.value.id,
        triggeredAtGameDay: targetDate.gameDay,
        triggeredAtMinutes: targetMinutes,
        autoOpenAtMinutes: targetMinutes + RANDOM_EVENT_AUTO_OPEN_DELAY_MINUTES,
        seed: Math.max(1, Math.floor(seedStep.value * 0xffffffff) >>> 0),
      };

      current = {
        ...current,
        activeRandomEvent: triggeredEvent,
        nextRandomEventMinutes: nextSchedule.minutes,
        randomRngState: nextSchedule.nextState,
      };
    }
  }

  return current;
}

/**
 * Resolves the player's chosen option on `state.activeRandomEvent`, applying cash changes,
 * monthly ledger tracking, vehicle refueling/repairs, fuel price changes, rolling 30-day
 * satisfaction samples, extra bonus offers, and time-limited temporary effects.
 * Returns updated state + detailed `RandomEventResolution`.
 */
export function resolveRandomEventChoice(
  state: OrderEconomyState,
  choiceId: string,
  currentMinutes: number = state.lastProcessedMinutes,
  buildings: readonly Building[] = PROCEDURAL_BUILDINGS
): { state: OrderEconomyState; resolution: RandomEventResolution | null } {
  const activeEvent = state.activeRandomEvent;
  if (!activeEvent) {
    return { state, resolution: null };
  }

  const def = getRandomEventDefinition(activeEvent.id);
  const choice = def.choices.find((c) => c.id === choiceId);
  if (!choice) {
    return { state, resolution: null };
  }

  const scaledUpfrontCost = scaleEventMoney(choice.baseUpfrontCost, state.reputationLevel);
  if (scaledUpfrontCost > 0 && state.balance < scaledUpfrontCost) {
    return { state, resolution: null };
  }

  const safeMinutes = Math.max(0, Math.floor(currentMinutes));
  const currentDate = getCalendarDateFromElapsedDays(Math.floor(safeMinutes / MINUTES_PER_DAY));
  const currentGameDay = currentDate.gameDay;
  const sat30 = getRolling30DaySatisfaction(state, currentGameDay);
  const roll = nextRng(activeEvent.seed).value;

  let succeeded = true;
  let cashDelta = -scaledUpfrontCost;
  let expenseBucket: 'fuelExpenses' | 'repairExpenses' | 'penaltyExpenses' = 'penaltyExpenses';
  let satisfactionScore: number | undefined;
  let extraOffersRequested = 0;
  const appliedEffects: ActiveTemporaryEffect[] = [];
  let summaryKey = `events.${activeEvent.id}.result.${choice.id}`;
  let summaryParams: Record<string, string | number> | undefined;

  let nextScooters = state.scooters;
  let nextVans = state.vans;
  let nextFuelPrice = state.currentFuelPricePerLiter;
  let nextPrevFuelPrice = state.previousFuelPricePerLiter;
  let refueledVehicles = 0;
  let repairedVehicles = 0;
  let fuelPriceDelta = 0;

  const findLowestDurabilityMotorized = ():
    | { kind: 'scooter'; idx: number; durability: number }
    | { kind: 'van'; idx: number; durability: number }
    | null => {
    let best:
      | { kind: 'scooter'; idx: number; durability: number }
      | { kind: 'van'; idx: number; durability: number }
      | null = null;
    for (let i = 0; i < nextScooters.length; i++) {
      const d = nextScooters[i].durability;
      if (!best || d < best.durability) {
        best = { kind: 'scooter', idx: i, durability: d };
      }
    }
    for (let i = 0; i < nextVans.length; i++) {
      const d = nextVans[i].durability;
      if (!best || d < best.durability) {
        best = { kind: 'van', idx: i, durability: d };
      }
    }
    return best;
  };

  const adjustSingleMotorizedDurability = (
    target: { kind: 'scooter' | 'van'; idx: number },
    nextDurability: number
  ) => {
    if (target.kind === 'scooter') {
      nextScooters = nextScooters.map((s, i) =>
        i === target.idx ? { ...s, durability: nextDurability } : s
      );
    } else {
      nextVans = nextVans.map((v, i) =>
        i === target.idx ? { ...v, durability: nextDurability } : v
      );
    }
  };

  const makeEffect = (
    suffix: string,
    kind: ActiveTemporaryEffect['kind'],
    valuePct: number,
    durationDays: number,
    labelKey: string
  ): ActiveTemporaryEffect => ({
    id: `eff-${activeEvent.id}-${suffix}-${safeMinutes}`,
    sourceEventId: activeEvent.id,
    kind,
    valuePct,
    expiresAtMinutes: safeMinutes + durationDays * MINUTES_PER_DAY,
    labelKey,
  });

  switch (activeEvent.id) {
    // ------------------------------------------------------------------------
    // Pool: 'city' (10)
    // ------------------------------------------------------------------------
    case 'market_festival':
      if (choice.id === 'support_festival') {
        satisfactionScore = 95;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 15, 4, 'events.effect.market_festival_rate')
        );
      } else {
        extraOffersRequested = 1;
      }
      break;

    case 'damaged_parcel_claim':
      if (choice.id === 'pay_compensation') {
        satisfactionScore = 95;
      } else {
        const winChance = Math.max(0.45, Math.min(0.75, 0.45 + ((sat30 - 50) / 50) * 0.3));
        succeeded = roll < winChance;
        if (succeeded) {
          summaryKey = 'events.damaged_parcel_claim.result.reject_claim_win';
        } else {
          satisfactionScore = 20;
          summaryKey = 'events.damaged_parcel_claim.result.reject_claim_lose';
        }
      }
      break;

    case 'avenue_roadworks':
      if (choice.id === 'buy_detours') {
        satisfactionScore = 90;
      } else {
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', -12, 3, 'events.effect.avenue_roadworks_speed')
        );
      }
      break;

    case 'school_charity':
      if (choice.id === 'sponsor_school') {
        satisfactionScore = 100;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 10, 4, 'events.effect.school_charity_rate')
        );
      }
      break;

    case 'cafe_order_surge':
      if (choice.id === 'accept_surge') {
        extraOffersRequested = 2;
      } else {
        satisfactionScore = 90;
      }
      break;

    case 'rainy_week':
      if (choice.id === 'buy_rain_gear') {
        expenseBucket = 'repairExpenses';
        appliedEffects.push(
          makeEffect('wear', 'vehicle_wear_pct', -20, 4, 'events.effect.rainy_week_gear')
        );
      } else {
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', -10, 3, 'events.effect.rainy_week_speed'),
          makeEffect('wear', 'vehicle_wear_pct', 25, 3, 'events.effect.rainy_week_wear')
        );
      }
      break;

    case 'local_press_article':
      if (choice.id === 'sponsored_article') {
        extraOffersRequested = 1;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 10, 5, 'events.effect.local_press_rate')
        );
      } else {
        succeeded = sat30 >= 85;
        if (succeeded) {
          satisfactionScore = 100;
          appliedEffects.push(
            makeEffect('rate', 'offer_rate_pct', 10, 4, 'events.effect.local_press_rate')
          );
          summaryKey = 'events.local_press_article.result.independent_review_win';
        } else {
          satisfactionScore = 50;
          summaryKey = 'events.local_press_article.result.independent_review_lose';
        }
      }
      break;

    case 'station_label_mixup':
      if (choice.id === 'hire_it_fix') {
        expenseBucket = 'repairExpenses';
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', 8, 3, 'events.effect.station_it_speed')
        );
      } else {
        succeeded = roll < 0.5;
        if (succeeded) {
          summaryKey = 'events.station_label_mixup.result.fix_manually_win';
        } else {
          satisfactionScore = 40;
          summaryKey = 'events.station_label_mixup.result.fix_manually_lose';
        }
      }
      break;

    case 'city_hall_urgent':
      if (choice.id === 'take_task') {
        const winChance = Math.max(0.55, Math.min(0.9, 0.55 + ((sat30 - 50) / 50) * 0.35));
        succeeded = roll < winChance;
        if (succeeded) {
          cashDelta = scaleEventMoney(380, state.reputationLevel);
          satisfactionScore = 100;
          summaryKey = 'events.city_hall_urgent.result.take_task_win';
        } else {
          cashDelta = -scaleEventMoney(150, state.reputationLevel);
          expenseBucket = 'penaltyExpenses';
          satisfactionScore = 45;
          summaryKey = 'events.city_hall_urgent.result.take_task_lose';
        }
      }
      break;

    case 'competitor_price_cut':
      if (choice.id === 'loyalty_program') {
        satisfactionScore = 95;
      } else {
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', -10, 4, 'events.effect.competitor_rate')
        );
      }
      break;

    // ------------------------------------------------------------------------
    // Pool A: 'fuel_fleet' (5)
    // ------------------------------------------------------------------------
    case 'roundabout_collision':
      if (choice.id === 'settle_fine') {
        expenseBucket = 'penaltyExpenses';
        satisfactionScore = 90;
      } else {
        const winChance = Math.max(0.45, Math.min(0.82, 0.45 + ((sat30 - 50) / 50) * 0.37));
        succeeded = roll < winChance;
        if (succeeded) {
          satisfactionScore = 100;
          summaryKey = 'events.roundabout_collision.result.go_to_court_win';
        } else {
          cashDelta -= scaleEventMoney(620, state.reputationLevel);
          expenseBucket = 'penaltyExpenses';
          satisfactionScore = 30;
          summaryKey = 'events.roundabout_collision.result.go_to_court_lose';
        }
      }
      break;

    case 'fleet_tech_inspection': {
      const lowest = findLowestDurabilityMotorized();
      if (choice.id === 'submit_inspection') {
        const minDurability = lowest ? lowest.durability : MAX_VEHICLE_DURABILITY;
        succeeded = minDurability >= 65;
        if (succeeded) {
          cashDelta += scaleEventMoney(260, state.reputationLevel);
          satisfactionScore = 100;
          summaryKey = 'events.fleet_tech_inspection.result.submit_inspection_win';
        } else {
          cashDelta -= scaleEventMoney(380, state.reputationLevel);
          expenseBucket = 'penaltyExpenses';
          satisfactionScore = 40;
          summaryKey = 'events.fleet_tech_inspection.result.submit_inspection_lose';
        }
      } else {
        expenseBucket = 'repairExpenses';
        if (lowest) {
          adjustSingleMotorizedDurability(
            lowest,
            Math.min(MAX_VEHICLE_DURABILITY, lowest.durability + 18)
          );
          repairedVehicles = 1;
        }
        satisfactionScore = 90;
      }
      break;
    }

    case 'fuel_station_voucher':
      if (choice.id === 'buy_fuel_pack') {
        expenseBucket = 'fuelExpenses';
        nextScooters = state.scooters.map((s) => ({
          ...s,
          fuelLiters: getScooterModelSpec(s.modelId).fuelTankCapacityLiters,
        }));
        nextVans = state.vans.map((v) => ({
          ...v,
          fuelLiters: getVanModelSpec(v.modelId).fuelTankCapacityLiters,
        }));
        refueledVehicles = nextScooters.length + nextVans.length;

        const oldPrice = state.currentFuelPricePerLiter;
        const loweredPrice = clampFuelPrice(
          Math.max(MIN_FUEL_PRICE_PER_LITER, Math.round((oldPrice - 0.15) * 100) / 100)
        );
        const computedDelta = Math.round((loweredPrice - oldPrice) * 100) / 100;
        if (computedDelta !== 0) {
          nextPrevFuelPrice = oldPrice;
          nextFuelPrice = loweredPrice;
          fuelPriceDelta = computedDelta;
        }
      }
      break;

    case 'mechanic_promo':
      if (choice.id === 'full_tuneup') {
        expenseBucket = 'repairExpenses';
        nextScooters = state.scooters.map((s) => ({
          ...s,
          durability: Math.min(MAX_VEHICLE_DURABILITY, s.durability + 35),
        }));
        nextVans = state.vans.map((v) => ({
          ...v,
          durability: Math.min(MAX_VEHICLE_DURABILITY, v.durability + 35),
        }));
        repairedVehicles = nextScooters.length + nextVans.length;
        appliedEffects.push(
          makeEffect('wear', 'vehicle_wear_pct', -20, 5, 'events.effect.mechanic_promo_wear')
        );
      }
      break;

    case 'flat_tire_rush':
      if (choice.id === 'call_mobile_assist') {
        expenseBucket = 'repairExpenses';
        satisfactionScore = 90;
      } else {
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', -10, 3, 'events.effect.flat_tire_speed')
        );
        const lowest = findLowestDurabilityMotorized();
        if (lowest) {
          const reducedDurability =
            lowest.durability > 10 ? Math.max(10, lowest.durability - 10) : lowest.durability;
          adjustSingleMotorizedDurability(lowest, reducedDurability);
        }
      }
      break;

    // ------------------------------------------------------------------------
    // Pool B: 'employees' (4)
    // ------------------------------------------------------------------------
    case 'courier_sick_leave':
      if (choice.id === 'hire_temp_sub') {
        satisfactionScore = 95;
      } else {
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', -12, 3, 'events.effect.courier_sick_speed')
        );
        satisfactionScore = 65;
      }
      break;

    case 'team_bonus_request':
      if (choice.id === 'grant_bonus') {
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', 10, 5, 'events.effect.team_bonus_speed')
        );
        satisfactionScore = 100;
      } else {
        succeeded = sat30 >= 85;
        if (succeeded) {
          satisfactionScore = 80;
          summaryKey = 'events.team_bonus_request.result.refuse_bonus_win';
        } else {
          appliedEffects.push(
            makeEffect('speed', 'courier_speed_pct', -8, 4, 'events.effect.team_morale_speed')
          );
          satisfactionScore = 55;
          summaryKey = 'events.team_bonus_request.result.refuse_bonus_lose';
        }
      }
      break;

    case 'eco_driving_course':
      if (choice.id === 'fund_training') {
        appliedEffects.push(
          makeEffect('wear', 'vehicle_wear_pct', -25, 6, 'events.effect.eco_driving_wear')
        );
        satisfactionScore = 95;
      }
      break;

    case 'team_referral':
      if (choice.id === 'reward_courier') {
        extraOffersRequested = 2;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 10, 4, 'events.effect.team_referral_rate')
        );
      } else {
        extraOffersRequested = 1;
      }
      break;

    // ------------------------------------------------------------------------
    // Pool C: 'warehouse' (3)
    // ------------------------------------------------------------------------
    case 'warehouse_safety_audit':
      if (choice.id === 'upgrade_equipment') {
        expenseBucket = 'repairExpenses';
        satisfactionScore = 100;
        appliedEffects.push(
          makeEffect('wear', 'vehicle_wear_pct', -10, 5, 'events.effect.warehouse_safety_wear')
        );
      } else {
        succeeded = roll < 0.55;
        if (succeeded) {
          satisfactionScore = 90;
          summaryKey = 'events.warehouse_safety_audit.result.rely_on_current_win';
        } else {
          cashDelta -= scaleEventMoney(340, state.reputationLevel);
          expenseBucket = 'penaltyExpenses';
          satisfactionScore = 45;
          summaryKey = 'events.warehouse_safety_audit.result.rely_on_current_lose';
        }
      }
      break;

    case 'temp_storage_sublease':
      if (choice.id === 'rent_corner') {
        const freeSpace = state.warehouseCapacity - state.warehousePackages;
        if (freeSpace >= 15) {
          cashDelta += scaleEventMoney(360, state.reputationLevel);
          satisfactionScore = 95;
          summaryKey = 'events.temp_storage_sublease.result.rent_corner_spacious';
        } else {
          cashDelta += scaleEventMoney(180, state.reputationLevel);
          appliedEffects.push(
            makeEffect('speed', 'courier_speed_pct', -8, 3, 'events.effect.temp_storage_speed')
          );
          summaryKey = 'events.temp_storage_sublease.result.rent_corner_cramped';
        }
      }
      break;

    case 'sorting_system_pilot':
      if (choice.id === 'install_scanners') {
        expenseBucket = 'repairExpenses';
        appliedEffects.push(
          makeEffect('speed', 'courier_speed_pct', 10, 5, 'events.effect.sorting_pilot_speed')
        );
        extraOffersRequested = 1;
      }
      break;

    // ------------------------------------------------------------------------
    // Pool D: 'quickbox' (3)
    // ------------------------------------------------------------------------
    case 'quickbox_screen_glitch':
      if (choice.id === 'express_technician') {
        expenseBucket = 'repairExpenses';
        satisfactionScore = 95;
      } else {
        succeeded = roll < 0.5;
        if (succeeded) {
          satisfactionScore = 85;
          summaryKey = 'events.quickbox_screen_glitch.result.remote_reboot_win';
        } else {
          cashDelta -= scaleEventMoney(150, state.reputationLevel);
          expenseBucket = 'repairExpenses';
          satisfactionScore = 35;
          summaryKey = 'events.quickbox_screen_glitch.result.remote_reboot_lose';
        }
      }
      break;

    case 'quickbox_local_promo':
      if (choice.id === 'run_city_campaign') {
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 12, 5, 'events.effect.quickbox_promo_rate')
        );
        extraOffersRequested = 1;
      } else {
        cashDelta += scaleEventMoney(300, state.reputationLevel);
      }
      break;

    case 'quickbox_vandalism':
      if (choice.id === 'repair_immediately') {
        expenseBucket = 'repairExpenses';
        satisfactionScore = 95;
      } else {
        succeeded = sat30 >= 80;
        if (succeeded) {
          satisfactionScore = 80;
          summaryKey = 'events.quickbox_vandalism.result.report_and_wait_win';
        } else {
          cashDelta -= scaleEventMoney(160, state.reputationLevel);
          expenseBucket = 'repairExpenses';
          satisfactionScore = 45;
          summaryKey = 'events.quickbox_vandalism.result.report_and_wait_lose';
        }
      }
      break;

    // ------------------------------------------------------------------------
    // Pool E: 'cargo_licenses' (3)
    // ------------------------------------------------------------------------
    case 'fashion_boutique_drop':
      if (choice.id === 'prioritize_drop') {
        extraOffersRequested = 2;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 12, 4, 'events.effect.fashion_drop_rate')
        );
      } else {
        extraOffersRequested = 1;
      }
      break;

    case 'clinic_urgent_supply':
      if (choice.id === 'express_medical_run') {
        cashDelta += scaleEventMoney(480, state.reputationLevel);
        satisfactionScore = 100;
        appliedEffects.push(
          makeEffect('rate', 'offer_rate_pct', 10, 4, 'events.effect.clinic_urgent_rate')
        );
      } else {
        satisfactionScore = 60;
      }
      break;

    case 'vip_jewelry_gala':
      if (choice.id === 'white_glove_service') {
        succeeded = sat30 >= 80;
        if (succeeded) {
          cashDelta += scaleEventMoney(750, state.reputationLevel);
          satisfactionScore = 100;
          appliedEffects.push(
            makeEffect('rate', 'offer_rate_pct', 15, 5, 'events.effect.vip_gala_rate')
          );
          summaryKey = 'events.vip_jewelry_gala.result.white_glove_service_win';
        } else {
          cashDelta += scaleEventMoney(250, state.reputationLevel);
          satisfactionScore = 70;
          summaryKey = 'events.vip_jewelry_gala.result.white_glove_service_lose';
        }
      }
      break;
  }

  // Apply cash & current month ledger (route fuel -> fuelExpenses, service -> repairExpenses,
  // fines/costs -> penaltyExpenses, bonuses/revenues -> shortTermRevenue)
  const nextBalance = roundCurrency(state.balance + cashDelta);
  const baseLedger = state.currentMonthLedger ?? createEmptyCurrentMonthLedger(state.companySatisfaction);
  let nextLedger = { ...baseLedger };
  if (cashDelta > 0) {
    nextLedger.shortTermRevenue = roundCurrency(nextLedger.shortTermRevenue + cashDelta);
  } else if (cashDelta < 0) {
    nextLedger[expenseBucket] = roundCurrency(nextLedger[expenseBucket] + Math.abs(cashDelta));
  }

  // Apply satisfaction sample & recompute 30-day rolling satisfaction + reputation
  let nextSatisfactionHistory = Array.isArray(state.satisfactionHistory)
    ? state.satisfactionHistory
    : [];
  let nextCompanySatisfaction = state.companySatisfaction;
  let nextReputationLevel = state.reputationLevel;
  if (satisfactionScore !== undefined) {
    nextSatisfactionHistory = recordRollingSatisfactionSample(
      nextSatisfactionHistory,
      currentGameDay,
      satisfactionScore
    );
    nextLedger = recordMonthlySatisfactionSample(nextLedger, satisfactionScore);
    nextCompanySatisfaction = getRolling30DaySatisfaction(
      {
        satisfactionHistory: nextSatisfactionHistory,
        lastProcessedMinutes: safeMinutes,
        activeOrders: state.activeOrders,
      },
      currentGameDay
    );
    nextReputationLevel = calculateReputationLevel(
      state.completedOrdersCount,
      nextCompanySatisfaction
    );
  }

  // Merge active temporary effects (pruning expired ones first)
  const survivingEffects = (state.activeTemporaryEffects ?? []).filter(
    (eff) => eff.expiresAtMinutes > safeMinutes
  );
  const nextTemporaryEffects = [...survivingEffects, ...appliedEffects];

  // Record in rolling recent event history (limit 8)
  const nextRecentIds = [
    ...(state.recentRandomEventIds ?? []).filter((id) => id !== activeEvent.id),
    activeEvent.id,
  ].slice(-RANDOM_EVENT_RECENT_HISTORY_LIMIT);

  let nextState: OrderEconomyState = {
    ...state,
    balance: nextBalance,
    currentMonthLedger: nextLedger,
    satisfactionHistory: nextSatisfactionHistory,
    companySatisfaction: nextCompanySatisfaction,
    annualSatisfactionAvg: nextCompanySatisfaction,
    reputationLevel: nextReputationLevel,
    scooters: nextScooters,
    vans: nextVans,
    currentFuelPricePerLiter: nextFuelPrice,
    previousFuelPricePerLiter: nextPrevFuelPrice,
    activeRandomEvent: null,
    recentRandomEventIds: nextRecentIds,
    activeTemporaryEffects: nextTemporaryEffects,
  };

  // Generate guaranteed extra bonus offers (after applying effects so rate modifiers take effect!)
  let extraOffersAdded = 0;
  if (extraOffersRequested > 0) {
    const beforeCount = nextState.pendingOffers.length;
    nextState = generateOffersBatch(nextState, extraOffersRequested, safeMinutes, buildings, true);
    extraOffersAdded = Math.max(0, nextState.pendingOffers.length - beforeCount);
  }

  const resolution: RandomEventResolution = {
    eventId: activeEvent.id,
    choiceId: choice.id,
    succeeded,
    cashDelta,
    ...(satisfactionScore !== undefined ? { satisfactionScore } : {}),
    ...(extraOffersAdded > 0 ? { extraOffersAdded } : {}),
    ...(appliedEffects.length > 0 ? { appliedEffects } : {}),
    ...(refueledVehicles > 0 ? { refueledVehicles } : {}),
    ...(repairedVehicles > 0 ? { repairedVehicles } : {}),
    ...(fuelPriceDelta !== 0 ? { fuelPriceDelta } : {}),
    summaryKey,
    ...(summaryParams ? { summaryParams } : {}),
  };

  return { state: nextState, resolution };
}

/**
 * Advances the entire economy simulation chronologically from `state.lastProcessedMinutes`
 * to `nextMinutes`, handling:
 * 1. Sunday 23:59 weekly satisfaction & penalty settlements
 * 2. Order deadlines & long-term contract completions
 * 3. Annual 1 Styczeń reset of `annualSatisfactionAvg` to 0%
 * 4. Automatic 1st-of-month settlement (-$440 fixed costs + long-term contract payouts)
 * 5. Offer expiration (4 days) and new offer generation (max 7 pending)
 * 6. Random events daytime triggers & temporary effect expiration
 */
export function advanceOrderEconomy(
  state: OrderEconomyState,
  nextMinutes: number,
  buildings: readonly Building[] = PROCEDURAL_BUILDINGS
): OrderEconomyState {
  const prevMinutes = Math.floor(state.lastProcessedMinutes);
  const targetMinutes = Math.floor(nextMinutes);

  if (!hasEconomyBoundaryBetween(prevMinutes, targetMinutes, state)) {
    return state;
  }

  const startElapsedDay = Math.floor(prevMinutes / MINUTES_PER_DAY);
  const endElapsedDay = Math.floor(targetMinutes / MINUTES_PER_DAY);

  let current = state;

  for (let elapsedDay = startElapsedDay; elapsedDay <= endElapsedDay; elapsedDay++) {
    // A. Process 00:00 daily rollover when entering any day strictly after startElapsedDay
    if (elapsedDay > startElapsedDay) {
      const dayStartMinutes = elapsedDay * MINUTES_PER_DAY;
      const date = getCalendarDateFromElapsedDays(elapsedDay);

      // 0. Evaluate missed scheduled pickups & elapsed 3-day delivery windows for long-term contracts
      current = evaluateDailyLongTermDeadlines(current, date);

      // 1. Conclude any orders whose endGameDay was reached & complete due Cat. B driving courses
      current = concludeDueOrdersOnNewDay(current, date, dayStartMinutes);
      current = completeDueCourierTrainings(current, date.gameDay);

      // 1b. Refresh rolling 30-day satisfaction window & prune samples older than 35 days
      const rawHistory = Array.isArray(current.satisfactionHistory)
        ? current.satisfactionHistory
        : [];
      const prunedHistory = rawHistory.filter(
        (entry) => date.gameDay - entry.gameDay <= SATISFACTION_HISTORY_RETENTION_DAYS
      );
      const refreshedSat = getRolling30DaySatisfaction(
        {
          satisfactionHistory: prunedHistory,
          lastProcessedMinutes: dayStartMinutes,
          activeOrders: current.activeOrders,
        },
        date.gameDay
      );
      const refreshedReputation = calculateReputationLevel(
        current.completedOrdersCount,
        refreshedSat
      );
      if (
        prunedHistory.length !== rawHistory.length ||
        current.companySatisfaction !== refreshedSat ||
        current.annualSatisfactionAvg !== refreshedSat ||
        current.reputationLevel !== refreshedReputation
      ) {
        current = {
          ...current,
          satisfactionHistory: prunedHistory,
          companySatisfaction: refreshedSat,
          annualSatisfactionAvg: refreshedSat,
          reputationLevel: refreshedReputation,
        };
      }

      // 2. Every 1 Styczeń (new year): advance calendar stats year without resetting continuous companySatisfaction
      if (date.monthIndex === 0 && date.dayOfMonth === 1 && date.year > current.annualStatsYear) {
        current = {
          ...current,
          annualStatsYear: date.year,
        };
      }

      // 3. Every 1st of a new month (starting 1 Lipiec, Rok 1): deduct dynamic fixed costs + pay long-term contracts
      if (date.dayOfMonth === 1) {
        current = processMonthlySettlement(current, date);
      }

      // 4. Expire old offers (2 days short-term / 3 days long-term) and generate new offers on schedule
      current = processDailyOfferLifecycle(current, date, dayStartMinutes, buildings);

      // 5. Dynamic fuel market price update every 3–5 days with seasonal target pull & ±6–9% market wave
      const nextFuelDay =
        typeof current.nextFuelPriceChangeGameDay === 'number' &&
        Number.isFinite(current.nextFuelPriceChangeGameDay)
          ? current.nextFuelPriceChangeGameDay
          : INITIAL_NEXT_FUEL_PRICE_CHANGE_GAME_DAY;
      if (date.gameDay >= nextFuelDay) {
        const currentPrice =
          typeof current.currentFuelPricePerLiter === 'number' &&
          Number.isFinite(current.currentFuelPricePerLiter)
            ? current.currentFuelPricePerLiter
            : BASE_FUEL_PRICE_PER_LITER;
        const targetPrice = getSeasonalTargetFuelPrice(date.gameDay);
        const pulledPrice = currentPrice + (targetPrice - currentPrice) * 0.35;

        const signStep = nextRng(current.randomRngState);
        const magStep = nextRng(signStep.nextState);
        const intervalStep = rngInt(
          magStep.nextState,
          FUEL_PRICE_CHANGE_MIN_DAYS,
          FUEL_PRICE_CHANGE_MAX_DAYS
        );
        const waveSign = signStep.value < 0.5 ? -1 : 1;
        const waveMagnitude = 0.06 + magStep.value * 0.03; // 6%..9%
        const nextPrice = clampFuelPrice(roundCurrency(pulledPrice * (1 + waveSign * waveMagnitude)));

        current = {
          ...current,
          previousFuelPricePerLiter: currentPrice,
          currentFuelPricePerLiter: nextPrice,
          nextFuelPriceChangeGameDay: date.gameDay + intervalStep.value,
          randomRngState: intervalStep.nextState,
        };
      }
    }

    // B. Process Sunday 23:59 weekly satisfaction settlement if crossed on this day
    if (elapsedDay % DAYS_PER_WEEK === SUNDAY_WEEKDAY_INDEX) {
      const sundayTriggerMinutes = elapsedDay * MINUTES_PER_DAY + SUNDAY_SETTLEMENT_MINUTE_OF_DAY;
      if (prevMinutes < sundayTriggerMinutes && targetMinutes >= sundayTriggerMinutes) {
        const sundayDate = getCalendarDateFromElapsedDays(elapsedDay);
        current = settleWeeklySatisfaction(
          current,
          sundayDate.gameDay,
          sundayTriggerMinutes,
          buildings
        );
      }
    }
  }

  // Activate any QuickBox lockers whose 10:00 construction completion time has been reached
  current = activateReadyQuickBoxes(current, targetMinutes);

  // Prune expired temporary effects and trigger due daytime random events
  current = processRandomEventsAndEffects(current, targetMinutes);

  // Sync live time-threshold satisfaction for active short-term orders (zero-alloc if unchanged)
  current = syncActiveShortTermOrderSatisfactions(current, targetMinutes);

  return {
    ...current,
    lastProcessedMinutes: targetMinutes,
  };
}

/**
 * Computes the ordered list of merged scheduled order tasks (1 tile per order per weekday)
 * for a given weekday (0 = Pon .. 6 = Nd) in the rolling 7-day window starting from `currentGameDay`
 * (`Dziś` .. `Dziś + 6`), or for an explicit `targetGameDayOverride`,
 * respecting the player's saved `weeklyPriorityOrder`.
 */
export function getScheduledTasksForWeekday(
  state: OrderEconomyState,
  weekdayIndex: number,
  currentGameDay: number,
  targetGameDayOverride?: number
): WeeklyScheduleTask[] {
  const currentDate = getCalendarDateFromGameDay(currentGameDay);
  const weekMondayGameDay = currentGameDay - currentDate.dayIndex;
  const dayOffset =
    (((weekdayIndex - currentDate.dayIndex) % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  const targetGameDay = targetGameDayOverride ?? currentGameDay + dayOffset;
  const isToday = targetGameDay === currentGameDay;

  const unsorted: Array<{
    taskId: string;
    taskType: WeeklyTaskType;
    order?: ActiveOrder;
    taskLabel: string;
    packageCount: number;
    pickedUpCount: number;
    deliveredCount: number;
    totalPackages: number;
    sortTimestamp: number;
    sortTieBreaker: number;
    repairVehicle?: WeeklyScheduleTask['repairVehicle'];
    repairDurability?: number;
    repairWaitingForCourier?: boolean;
    repairWaitingReason?: 'no_courier' | 'no_van_license';
    isExpiringOnDay?: boolean;
    isDeliveryWindowDeadline?: boolean;
  }> = [];

  for (const order of state.activeOrders) {
    if (order.status !== 'active') continue;
    const storedInWarehouse = getStoredPackagesForOrder(state, order.id);
    // Packages already picked up from sender and not yet delivered (in Base warehouse or on courier vehicle)
    const undeliveredInPossession = Math.max(
      storedInWarehouse,
      Math.max(0, (order.pickedUpPackagesTotal ?? 0) - order.deliveredPackagesTotal)
    );

    if (order.kind === 'long_term') {
      const withinContract =
        targetGameDay >= order.acceptedAtGameDay && targetGameDay < order.endGameDay;
      if (!withinContract) continue;

      const contractLastActiveDay = Math.max(order.acceptedAtGameDay, order.endGameDay - 1);
      const isContractOrWeekFinalDay =
        targetGameDay === contractLastActiveDay || weekdayIndex === SUNDAY_WEEKDAY_INDEX;

      // Resolve the 3-day delivery window deadline for any already picked-up packages awaiting delivery
      let deliveryDeadlineGameDay: number | null = null;
      if (undeliveredInPossession > 0) {
        let effectivePickupGameDay = order.weekly.lastPickupGameDay;
        if (
          effectivePickupGameDay === undefined ||
          effectivePickupGameDay > currentGameDay ||
          effectivePickupGameDay < weekMondayGameDay
        ) {
          const priorPickups = order.pickupWeekdays.filter((wd) => wd <= currentDate.dayIndex);
          effectivePickupGameDay =
            priorPickups.length > 0
              ? weekMondayGameDay + priorPickups[priorPickups.length - 1]
              : currentGameDay;
        }
        deliveryDeadlineGameDay = getLongTermDeliveryDeadlineGameDay(
          effectivePickupGameDay,
          order.endGameDay
        );
      }

      if (order.pickupWeekdays.includes(weekdayIndex)) {
        const dayQuota = getLongTermPickupDayQuota(order, weekdayIndex);

        if (isToday) {
          const remainingPickupToday = getRemainingPickupPackagesForOrderToday(
            state,
            order,
            weekdayIndex,
            currentGameDay
          );
          const remainingDeliveryToday = undeliveredInPossession + remainingPickupToday;
          if (remainingDeliveryToday > 0) {
            const pickedUpToday =
              order.weekly.lastPickupGameDay === currentGameDay
                ? (order.weekly.pickedUpOnLastPickupDay ?? 0)
                : 0;
            const totalPackages = Math.max(
              dayQuota,
              pickedUpToday + remainingPickupToday,
              remainingDeliveryToday
            );
            const pickedUpCount = Math.max(
              0,
              Math.min(totalPackages, totalPackages - remainingPickupToday)
            );
            const deliveredCount = Math.max(
              0,
              Math.min(pickedUpCount, totalPackages - remainingDeliveryToday)
            );
            const isBatchDeliveryDeadline =
              deliveryDeadlineGameDay !== null && targetGameDay >= deliveryDeadlineGameDay;
            unsorted.push({
              taskId: makeWeeklyTaskId(order.id),
              taskType: 'order',
              order,
              taskLabel: 'Realizacja',
              packageCount: remainingDeliveryToday,
              pickedUpCount,
              deliveredCount,
              totalPackages,
              sortTimestamp: order.acceptedAtMinutes,
              sortTieBreaker: order.orderNumber,
              isExpiringOnDay:
                (isContractOrWeekFinalDay || isBatchDeliveryDeadline) &&
                deliveredCount < totalPackages,
              isDeliveryWindowDeadline: isBatchDeliveryDeadline && deliveredCount < totalPackages,
            });
          }
        } else if (dayQuota > 0) {
          if (targetGameDay > currentGameDay) {
            const isBatchDeliveryDeadline =
              deliveryDeadlineGameDay !== null && targetGameDay === deliveryDeadlineGameDay;
            unsorted.push({
              taskId: makeWeeklyTaskId(order.id),
              taskType: 'order',
              order,
              taskLabel: 'Realizacja',
              packageCount: dayQuota,
              pickedUpCount: 0,
              deliveredCount: 0,
              totalPackages: dayQuota,
              sortTimestamp: order.acceptedAtMinutes,
              sortTieBreaker: order.orderNumber,
              isExpiringOnDay: isContractOrWeekFinalDay || isBatchDeliveryDeadline,
              isDeliveryWindowDeadline: isBatchDeliveryDeadline,
            });
          } else {
            const pickedUpCount = Math.min(dayQuota, order.weekly.pickedUpPackagesThisWeek);
            const deliveredCount = Math.min(pickedUpCount, order.weekly.deliveredPackagesThisWeek);
            if (deliveredCount < dayQuota) {
              unsorted.push({
                taskId: makeWeeklyTaskId(order.id),
                taskType: 'order',
                order,
                taskLabel: 'Realizacja',
                packageCount: Math.max(0, dayQuota - deliveredCount),
                pickedUpCount,
                deliveredCount,
                totalPackages: dayQuota,
                sortTimestamp: order.acceptedAtMinutes,
                sortTieBreaker: order.orderNumber,
                isExpiringOnDay: isContractOrWeekFinalDay,
              });
            }
          }
        }
      } else if (undeliveredInPossession > 0 && deliveryDeadlineGameDay !== null) {
        // Carryover warehouse delivery tile automatically spans subsequent days up to deliveryDeadlineGameDay
        // (and remains visible on `isToday` if overdue so couriers still clear stored packages)
        const withinDeliveryWindow =
          targetGameDay >= currentGameDay && targetGameDay <= deliveryDeadlineGameDay;
        const isOverdueToday = isToday && currentGameDay > deliveryDeadlineGameDay;
        if (withinDeliveryWindow || isOverdueToday) {
          const batchPicked = Math.max(
            undeliveredInPossession,
            order.pickupDaysPerWeek === 1
              ? order.weekly.pickedUpPackagesThisWeek
              : (order.weekly.pickedUpOnLastPickupDay ?? undeliveredInPossession)
          );
          const totalPackages = batchPicked;
          const pickedUpCount = batchPicked;
          const deliveredCount = Math.max(0, totalPackages - undeliveredInPossession);
          const isBatchDeliveryDeadline = targetGameDay >= deliveryDeadlineGameDay;
          unsorted.push({
            taskId: makeWeeklyTaskId(order.id),
            taskType: 'order',
            order,
            taskLabel: 'Realizacja',
            packageCount: undeliveredInPossession,
            pickedUpCount,
            deliveredCount,
            totalPackages,
            sortTimestamp: order.acceptedAtMinutes,
            sortTieBreaker: order.orderNumber,
            isExpiringOnDay: isBatchDeliveryDeadline || isContractOrWeekFinalDay,
            isDeliveryWindowDeadline: isBatchDeliveryDeadline,
          });
        }
      }
    } else {
      const lastActiveDay = Math.max(order.acceptedAtGameDay, order.endGameDay - 1);
      if (targetGameDay >= order.acceptedAtGameDay && targetGameDay <= lastActiveDay) {
        const totalPackages = Math.max(0, order.totalPackages);
        const deliveredCount = Math.min(totalPackages, Math.max(0, order.deliveredPackagesTotal));
        const remainingToDeliver = Math.max(0, totalPackages - deliveredCount);
        const pickedUpCount = Math.min(
          totalPackages,
          Math.max(order.pickedUpPackagesTotal ?? 0, deliveredCount + storedInWarehouse)
        );

        if (totalPackages > 0 && remainingToDeliver > 0) {
          unsorted.push({
            taskId: makeWeeklyTaskId(order.id),
            taskType: 'order',
            order,
            taskLabel: 'Realizacja',
            packageCount: remainingToDeliver,
            pickedUpCount,
            deliveredCount,
            totalPackages,
            sortTimestamp: order.acceptedAtMinutes,
            sortTieBreaker: order.orderNumber,
            isExpiringOnDay: targetGameDay === lastActiveDay,
          });
        }
      }
    }
  }

  // Vehicle repair tasks appear ONLY on the current day (isToday) and automatically carry over
  // to the next day until completed at the Mechanic Garage.
  if (isToday) {
    const pendingRepairs = getPendingVehicleRepairs(state);
    pendingRepairs.forEach((repair, repairIdx) => {
      const durability = Math.round(getVehicleDurability(state, repair.vehicle));
      const readiness = getRepairCourierReadiness(state, repair.vehicle);
      const vehicleName =
        repair.vehicle.type === 'van'
          ? `Bus #${repair.vehicle.index}`
          : `Rower #${repair.vehicle.index}`;

      unsorted.push({
        taskId: repair.id,
        taskType: 'repair',
        taskLabel: 'Serwis',
        packageCount: 0,
        pickedUpCount: 0,
        deliveredCount: 0,
        totalPackages: 0,
        sortTimestamp: repair.requestedAtGameDay * MINUTES_PER_DAY + repairIdx,
        sortTieBreaker: repairIdx,
        repairVehicle: { ...repair.vehicle },
        repairDurability: durability,
        repairWaitingForCourier: !readiness.ready,
        repairWaitingReason: readiness.reason,
      });
      void vehicleName;
    });
  }

  const savedOrder = state.weeklyPriorityOrder[weekdayIndex] ?? [];
  const rankLookup = new Map<string, number>();
  savedOrder.forEach((id, idx) => {
    const normalizedId = extractOrderIdFromTaskKey(id);
    if (!rankLookup.has(id)) {
      rankLookup.set(id, idx);
    }
    if (!rankLookup.has(normalizedId)) {
      rankLookup.set(normalizedId, idx);
    }
  });

  const getRank = (item: { taskId: string; order?: ActiveOrder }): number => {
    const exact = rankLookup.get(item.taskId);
    if (exact !== undefined) return exact;
    if (item.order) {
      const byOrder = rankLookup.get(item.order.id);
      if (byOrder !== undefined) return byOrder;
    }
    return Number.MAX_SAFE_INTEGER;
  };

  unsorted.sort((a, b) => {
    const rankA = getRank(a);
    const rankB = getRank(b);
    if (rankA !== rankB) return rankA - rankB;
    if (a.sortTimestamp !== b.sortTimestamp) {
      return a.sortTimestamp - b.sortTimestamp;
    }
    return a.sortTieBreaker - b.sortTieBreaker;
  });

  return unsorted.map((item, idx) => {
    if (item.taskType === 'repair' && item.repairVehicle) {
      const vehicleName =
        item.repairVehicle.type === 'van'
          ? `Bus #${item.repairVehicle.index}`
          : `Rower #${item.repairVehicle.index}`;
      return {
        taskId: item.taskId,
        taskType: 'repair',
        orderId: item.taskId,
        orderNumber: 0,
        weekdayIndex,
        kind: 'short_term',
        clientName: `Naprawa: ${vehicleName}`,
        pickupAddress: 'ul. Lipowa (Mechanik)',
        taskLabel: 'Serwis',
        packageCount: 0,
        pickedUpCount: 0,
        deliveredCount: 0,
        totalPackages: 0,
        satisfaction: 100,
        priorityRank: idx + 1,
        repairVehicle: item.repairVehicle,
        repairDurability: item.repairDurability,
        repairWaitingForCourier: item.repairWaitingForCourier,
        repairWaitingReason: item.repairWaitingReason,
      };
    }

    const order = item.order!;
    return {
      taskId: item.taskId,
      taskType: item.taskType,
      orderId: order.id,
      orderNumber: order.orderNumber,
      weekdayIndex,
      kind: order.kind,
      isSpecial: order.kind === 'short_term' && Boolean(order.isSpecial),
      clientName: order.clientName,
      pickupAddress: order.pickupLocation.address,
      taskLabel: item.taskLabel,
      packageCount: item.packageCount,
      pickedUpCount: item.pickedUpCount,
      deliveredCount: item.deliveredCount,
      totalPackages: item.totalPackages,
      satisfaction: order.satisfaction,
      priorityRank: idx + 1,
      isExpiringOnDay: Boolean(item.isExpiringOnDay),
      isDeliveryWindowDeadline: Boolean(item.isDeliveryWindowDeadline),
    };
  });
}

/**
 * Moves a merged order task up or down in priority within a specific weekday (0 = Pon .. 6 = Nd)
 * and persists the updated sequence in `state.weeklyPriorityOrder` for courier dispatch.
 */
export function moveWeeklyTaskPriority(
  state: OrderEconomyState,
  weekdayIndex: number,
  taskId: string,
  direction: 'up' | 'down',
  currentGameDay: number
): OrderEconomyState {
  const visibleTasks = getScheduledTasksForWeekday(state, weekdayIndex, currentGameDay);
  const normalizedTarget = extractOrderIdFromTaskKey(taskId);
  const currentIdx = visibleTasks.findIndex(
    (t) => t.taskId === taskId || t.orderId === normalizedTarget
  );
  if (currentIdx === -1) return state;

  const swapIdx = direction === 'up' ? currentIdx - 1 : currentIdx + 1;
  if (swapIdx < 0 || swapIdx >= visibleTasks.length) return state;

  const reorderedVisibleIds = visibleTasks.map((t) => t.taskId);
  const tmp = reorderedVisibleIds[currentIdx];
  reorderedVisibleIds[currentIdx] = reorderedVisibleIds[swapIdx];
  reorderedVisibleIds[swapIdx] = tmp;

  const visibleSet = new Set(reorderedVisibleIds);
  const trailingHiddenIds: string[] = [];
  const seenHidden = new Set<string>();
  for (const rawId of state.weeklyPriorityOrder[weekdayIndex] ?? []) {
    const cleanId = extractOrderIdFromTaskKey(rawId);
    if (!visibleSet.has(cleanId) && !seenHidden.has(cleanId)) {
      seenHidden.add(cleanId);
      trailingHiddenIds.push(cleanId);
    }
  }

  return {
    ...state,
    weeklyPriorityOrder: {
      ...state.weeklyPriorityOrder,
      [weekdayIndex]: [...reorderedVisibleIds, ...trailingHiddenIds],
    },
  };
}

/**
 * Performs a one-shot sort of scheduled tasks for a given weekday (0 = Pon .. 6 = Nd)
 * and persists the resulting order into `state.weeklyPriorityOrder[weekdayIndex]`.
 * Vehicle repair tasks are kept pinned at the top of the list so they are never buried,
 * and the player can freely adjust individual rows afterwards with ▲ / ▼ buttons.
 */
export function sortWeeklyTasksPriority(
  state: OrderEconomyState,
  weekdayIndex: number,
  sortMode: WeeklyTaskSortMode,
  currentGameDay: number
): OrderEconomyState {
  const visibleTasks = getScheduledTasksForWeekday(state, weekdayIndex, currentGameDay);
  if (visibleTasks.length <= 1) return state;

  const repairTasks: WeeklyScheduleTask[] = [];
  const indexedOrderTasks: Array<{ task: WeeklyScheduleTask; index: number }> = [];

  visibleTasks.forEach((task, index) => {
    if (task.taskType === 'repair') {
      repairTasks.push(task);
    } else {
      indexedOrderTasks.push({ task, index });
    }
  });

  indexedOrderTasks.sort((a, b) => {
    switch (sortMode) {
      case 'short_term_first': {
        const ka = a.task.kind === 'short_term' ? 0 : 1;
        const kb = b.task.kind === 'short_term' ? 0 : 1;
        if (ka !== kb) return ka - kb;
        return a.index - b.index;
      }
      case 'long_term_first': {
        const ka = a.task.kind === 'long_term' ? 0 : 1;
        const kb = b.task.kind === 'long_term' ? 0 : 1;
        if (ka !== kb) return ka - kb;
        return a.index - b.index;
      }
      case 'packages_desc': {
        if (b.task.packageCount !== a.task.packageCount) {
          return b.task.packageCount - a.task.packageCount;
        }
        if (b.task.totalPackages !== a.task.totalPackages) {
          return b.task.totalPackages - a.task.totalPackages;
        }
        return a.index - b.index;
      }
      case 'packages_asc': {
        if (a.task.packageCount !== b.task.packageCount) {
          return a.task.packageCount - b.task.packageCount;
        }
        if (a.task.totalPackages !== b.task.totalPackages) {
          return a.task.totalPackages - b.task.totalPackages;
        }
        return a.index - b.index;
      }
    }
  });

  const reorderedVisibleIds = [
    ...repairTasks.map((t) => t.taskId),
    ...indexedOrderTasks.map((entry) => entry.task.taskId),
  ];

  const visibleSet = new Set(reorderedVisibleIds);
  const trailingHiddenIds: string[] = [];
  const seenHidden = new Set<string>();
  for (const rawId of state.weeklyPriorityOrder[weekdayIndex] ?? []) {
    const cleanId = extractOrderIdFromTaskKey(rawId);
    if (!visibleSet.has(cleanId) && !seenHidden.has(cleanId)) {
      seenHidden.add(cleanId);
      trailingHiddenIds.push(cleanId);
    }
  }

  return {
    ...state,
    weeklyPriorityOrder: {
      ...state.weeklyPriorityOrder,
      [weekdayIndex]: [...reorderedVisibleIds, ...trailingHiddenIds],
    },
  };
}

/**
 * Returns how many packages still remain to be picked up from the sender today for an active order.
 * - Short-term orders: remaining packages not yet delivered and not already stored in Base warehouse.
 * - Long-term contracts: remaining portion of today's scheduled pickup quota (capped by weekly quota).
 */
export function getRemainingPickupPackagesForOrderToday(
  state: OrderEconomyState,
  order: ActiveOrder,
  weekdayIndex: number,
  currentGameDay: number
): number {
  if (order.status !== 'active') return 0;

  if (order.kind === 'short_term') {
    const lastActiveDay = Math.max(order.acceptedAtGameDay, order.endGameDay - 1);
    if (currentGameDay < order.acceptedAtGameDay || currentGameDay > lastActiveDay) {
      return 0;
    }
    const storedInWarehouse = getStoredPackagesForOrder(state, order.id);
    const pickedUpTotal = Math.min(
      order.totalPackages,
      Math.max(
        order.pickedUpPackagesTotal ?? 0,
        order.deliveredPackagesTotal + storedInWarehouse
      )
    );
    return Math.max(0, order.totalPackages - pickedUpTotal);
  }

  if (
    !order.pickupWeekdays.includes(weekdayIndex) ||
    currentGameDay < order.acceptedAtGameDay ||
    currentGameDay >= order.endGameDay
  ) {
    return 0;
  }

  const idxInPickups = order.pickupWeekdays.indexOf(weekdayIndex);
  const basePerDay = Math.floor(order.packagesPerWeek / order.pickupDaysPerWeek);
  const remainder = order.packagesPerWeek % order.pickupDaysPerWeek;
  const todayQuota = basePerDay + (idxInPickups < remainder ? 1 : 0);

  const pickedUpToday =
    order.weekly.lastPickupGameDay === currentGameDay
      ? (order.weekly.pickedUpOnLastPickupDay ?? 0)
      : 0;
  const remainingToday = Math.max(0, todayQuota - pickedUpToday);
  const remainingWeekly = Math.max(
    0,
    order.weekly.expectedPackagesThisWeek - order.weekly.pickedUpPackagesThisWeek
  );

  return Math.min(remainingToday, remainingWeekly);
}

export interface CourierPickupSelection {
  order: ActiveOrder;
  pickupCount: number;
}

/**
 * Selects the highest-priority scheduled pickup task for the current day according to
 * the player's `Plan tygodnia` order (`▲` / `▼`), respecting `BIKE_COURIER_CAPACITY` (5)
 * and remaining Base warehouse free capacity.
 */
export function selectNextPickupTaskForCourier(
  state: OrderEconomyState,
  currentMinutes: number
): CourierPickupSelection | null {
  const freeWarehouseSpace = getFreeWarehouseCapacity(state);
  if (freeWarehouseSpace <= 0) return null;

  const clock = getGameClockDisplay(currentMinutes);
  const scheduledTasks = getScheduledTasksForWeekday(state, clock.dayIndex, clock.gameDay);
  if (scheduledTasks.length === 0) return null;

  const activeById = new Map(state.activeOrders.map((o) => [o.id, o]));

  for (const task of scheduledTasks) {
    if (task.taskType === 'delivery') continue;
    const order = activeById.get(task.orderId);
    if (!order || order.status !== 'active') continue;

    const remainingToPickup = getRemainingPickupPackagesForOrderToday(
      state,
      order,
      clock.dayIndex,
      clock.gameDay
    );
    if (remainingToPickup <= 0) continue;
    if (!hasEnoughWarehouseSpaceForPickup(state, remainingToPickup)) continue;

    const pickupCount = Math.min(BIKE_COURIER_CAPACITY, remainingToPickup, freeWarehouseSpace);
    if (pickupCount > 0) {
      return { order, pickupCount };
    }
  }

  return null;
}
