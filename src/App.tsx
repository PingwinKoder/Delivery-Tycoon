import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Package, X } from 'lucide-react';
import { INITIAL_ROAD_GRAPH } from './data/initialRoadGraph';
import { CompanyModal } from './components/CompanyModal';
import { MapCanvas, type MapCanvasController } from './components/MapCanvas';
import { MonthlyReportModal } from './components/MonthlyReportModal';
import { OrdersModal } from './components/OrdersModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RandomEventModal } from './components/RandomEventModal';
import { SettingsModal, type SettingsOpenedFrom } from './components/SettingsModal';
import { SkipTimeModal } from './components/SkipTimeModal';
import { StartScreenModal } from './components/StartScreenModal';
import { Toolbar } from './components/Toolbar';
import { t } from './i18n/translations';
import {
  PARCEL_LOCKER_SLOTS,
  PROCEDURAL_BUILDINGS,
  applyWarehouseTierToBuildings,
} from './utils/buildings';
import { buildBaseDepotSpec } from './utils/cityMap';
import type { CourierFleetStatusSnapshot } from './utils/courierSim';
import type {
  ActiveVehicleSelection,
  CompanyCourier,
  CourierQualification,
  MonthlySettlementRecord,
  OrderEconomyState,
  RandomEventResolution,
  ScooterModelId,
  VanModelId,
  WarehouseLoadedBatch,
  WarehouseTier,
  WeeklyScheduleTask,
  WeeklyTaskSortMode,
} from './types/orders';
import {
  DAYS_PER_WEEK,
  type GameSpeed,
  INITIAL_GAME_MINUTES,
  MINUTES_PER_DAY,
  NIGHT_MODE_SPEED,
  WORKDAY_START_MINUTES,
  getCalendarDateFromGameDay,
  getGameMinutesPerRealSecond,
  getNearestMorningMinutes,
} from './utils/gameClock';
import {
  QUICKBOX_BUILD_COST,
  acceptOrderOffer,
  advanceOrderEconomy,
  applyVehicleWearBatch,
  assignCourierVehicle,
  buyNextCargoLicense,
  clampCargoLicenseTier,
  completeVehicleRepair,
  countUnreadOffers,
  createInitialOrderEconomyState,
  fireCourierInSlot,
  formatCurrencyUsd,
  getActiveTemporaryEffects,
  getFreeWarehouseCapacity,
  getMonthlySatisfaction,
  getRemainingPickupPackagesForOrderToday,
  getRolling30DaySatisfaction,
  getScheduledTasksForWeekday,
  getVehicleCourierCapacityForSelection,
  getWarehouseTierConfig,
  hasEconomyBoundaryBetween,
  hireCourierInSlot,
  isNightHoursForTime,
  loadPackagesFromWarehouseForBike,
  markAllPendingOffersSeen,
  moveWeeklyTaskPriority,
  orderQuickBoxConstruction,
  promoteCourierInSlot,
  purchaseBicycle,
  purchaseEmployeeLicense,
  purchaseParkingSpot,
  purchaseQuickBoxLicense,
  purchaseScooter,
  purchaseVan,
  purchaseWarehouseUpgrade,
  recordPackageDelivery,
  recordPackagePickup,
  refuelVehicleInEconomy,
  rejectOrderOffer,
  requestVehicleRepair,
  resignActiveOrder,
  resolveRandomEventChoice,
  returnPackagesToWarehouse,
  sellVehicle,
  setOwnerActiveVehicle,
  sortWeeklyTasksPriority,
  unloadPackagesToWarehouse,
} from './utils/orderEconomy';
import {
  type SaveSlotEntry,
  type SaveSlotId,
  type SavedGameState,
  createSavedGameState,
  deleteSaveSlot,
  getAllSaveSlots,
  loadGameFromSlot,
  saveGameToSlot,
} from './utils/saveSystem';
import {
  type GameSettings,
  isMobileTouchDevice,
  loadGameSettings,
  saveGameSettings,
} from './utils/settingsSystem';

const MAX_CLOCK_REAL_DT = 0.1;

const INITIAL_COURIER_AT_BASE_BY_SLOT: Record<number, boolean> = {
  1: true,
  2: true,
  3: true,
  4: true,
  5: true,
  6: true,
};

const devModules = import.meta.glob('./devVanTest.ts', { eager: true }) as Record<
  string,
  {
    DEV_VAN_OVERRIDE?: {
      parkingSpots: number;
      vansCount: number;
      activeVehicle: { type: 'bike' | 'van'; index: number };
    };
    DEV_ALL_QUICKBOXES_BUILT?: boolean;
    DEV_WAREHOUSE_TIER_PREVIEW?: boolean;
  }
>;
const devOverride = Object.values(devModules)[0]?.DEV_VAN_OVERRIDE;
const devAllQuickBoxesBuilt = Boolean(Object.values(devModules)[0]?.DEV_ALL_QUICKBOXES_BUILT);
const devWarehouseTierPreview = Boolean(
  Object.values(devModules)[0]?.DEV_WAREHOUSE_TIER_PREVIEW
);

function applyDevQuickBoxesOverride(state: OrderEconomyState): OrderEconomyState {
  if (!devAllQuickBoxesBuilt) return state;
  return {
    ...state,
    quickBoxLicenseOwned: true,
    quickBoxes: PARCEL_LOCKER_SLOTS.map((slot) => ({
      slotId: slot.id,
      status: 'active' as const,
      orderedAtGameDay: 1,
      readyAtGameDay: 1,
      readyAtMinutes: 0,
    })),
  };
}

function createNewCareerEconomyState(): OrderEconomyState {
  const initial = createInitialOrderEconomyState(PROCEDURAL_BUILDINGS);
  const withVanOverride = !devOverride
    ? initial
    : {
        ...initial,
        parkingSpots: devOverride.parkingSpots,
        vansCount: devOverride.vansCount,
        deliveryVansCount: devOverride.vansCount,
        activeVehicle: { ...devOverride.activeVehicle },
        couriers: initial.couriers.map((c) =>
          c.slotIndex === 1 ? { ...c, assignedVehicle: { ...devOverride.activeVehicle } } : c
        ),
      };
  return applyDevQuickBoxesOverride(withVanOverride);
}

/**
 * Produces a consistent economy state snapshot where any packages currently in transit on
 * courier vehicles are safely placed back into Base warehouse up to its capacity, and any
 * overflow beyond warehouse capacity is returned to the respective active order's pending
 * pickup pool so no package is ever lost or overflows the warehouse after reloading.
 */
function buildConsistentEconomyForSave(
  state: OrderEconomyState,
  inFlightCargo: readonly WarehouseLoadedBatch[]
): OrderEconomyState {
  if (inFlightCargo.length === 0) return state;

  let current = state;
  const overflowByOrder = new Map<string, number>();

  for (const batch of inFlightCargo) {
    if (batch.count <= 0) continue;
    const isActive = current.activeOrders.some(
      (o) => o.id === batch.orderId && o.status === 'active'
    );
    if (!isActive) continue;

    const unloaded = unloadPackagesToWarehouse(current, batch.orderId, batch.count);
    current = unloaded.state;
    if (unloaded.overflowCount > 0) {
      overflowByOrder.set(
        batch.orderId,
        (overflowByOrder.get(batch.orderId) ?? 0) + unloaded.overflowCount
      );
    }
  }

  if (overflowByOrder.size === 0) {
    return current;
  }

  return {
    ...current,
    activeOrders: current.activeOrders.map((order) => {
      const overflow = overflowByOrder.get(order.id) ?? 0;
      if (overflow <= 0 || order.status !== 'active') return order;

      const stored = current.warehouseInventory[order.id] ?? 0;
      const minPickedTotal = order.deliveredPackagesTotal + stored;
      const nextPickedTotal = Math.max(
        minPickedTotal,
        (order.pickedUpPackagesTotal ?? 0) - overflow
      );
      const nextPickedThisWeek = Math.max(
        order.weekly.deliveredPackagesThisWeek,
        order.weekly.pickedUpPackagesThisWeek - overflow
      );
      const nextPickedOnLastDay =
        typeof order.weekly.pickedUpOnLastPickupDay === 'number'
          ? Math.max(0, order.weekly.pickedUpOnLastPickupDay - overflow)
          : order.weekly.pickedUpOnLastPickupDay;

      return {
        ...order,
        pickedUpPackagesTotal: nextPickedTotal,
        weekly: {
          ...order.weekly,
          pickedUpPackagesThisWeek: nextPickedThisWeek,
          pickedUpOnLastPickupDay: nextPickedOnLastDay,
        },
      };
    }),
  };
}

function buildWeeklyPlanSnapshot(
  ecoState: OrderEconomyState,
  currentMinutes: number
): Record<number, WeeklyScheduleTask[]> {
  const gameDay = Math.floor(Math.max(0, currentMinutes) / MINUTES_PER_DAY) + 1;
  const plan: Record<number, WeeklyScheduleTask[]> = {};
  for (let wd = 0; wd < DAYS_PER_WEEK; wd++) {
    plan[wd] = getScheduledTasksForWeekday(ecoState, wd, gameDay).map(
      ({ assignedCourierId: _dropped, ...task }) => task
    );
  }
  return plan;
}

function restoreEconomyStateFromSavedEntry(saved: SavedGameState): OrderEconomyState {
  const base = saved.economyState
    ? saved.economyState
    : createInitialOrderEconomyState(PROCEDURAL_BUILDINGS);

  const warehouseLevel = saved.warehouseLevel;
  const warehouseConfig = getWarehouseTierConfig(warehouseLevel);
  const cleanCouriers: CompanyCourier[] =
    saved.couriers.length > 0
      ? saved.couriers.map(({ inRoute: _inRoute, ...courier }) => ({
        ...courier,
        assignedVehicle: courier.assignedVehicle ? { ...courier.assignedVehicle } : null,
      }))
      : base.couriers;

  const unlockedCount = Math.max(1, cleanCouriers.filter((c) => c.unlocked).length);

  let weeklyPriorityOrder = base.weeklyPriorityOrder;
  if (!saved.economyState && saved.weeklyPlan) {
    const derived: Record<number, string[]> = {};
    for (let wd = 0; wd < DAYS_PER_WEEK; wd++) {
      const tasks = saved.weeklyPlan[wd] ?? [];
      derived[wd] = tasks.map((t) => t.taskId);
    }
    weeklyPriorityOrder = derived;
  }

  // Clamp restored warehouse inventory against warehouse capacity in case an older save overflowed
  const clampedInventory: Record<string, number> = {};
  const overflowBatches: WarehouseLoadedBatch[] = [];
  let storedTotal = 0;
  for (const [orderId, rawCount] of Object.entries(saved.warehouseInventory)) {
    const count = Math.max(0, Math.floor(Number(rawCount) || 0));
    if (count <= 0) continue;
    const room = Math.max(0, warehouseConfig.capacity - storedTotal);
    const keep = Math.min(count, room);
    if (keep > 0) {
      clampedInventory[orderId] = keep;
      storedTotal += keep;
    }
    const overflow = count - keep;
    if (overflow > 0) {
      overflowBatches.push({ orderId, count: overflow });
    }
  }

  const restoredGameDay = Math.max(
    1,
    Math.floor(
      typeof saved.gameDay === 'number' && Number.isFinite(saved.gameDay) && saved.gameDay >= 1
        ? saved.gameDay
        : Math.floor(Math.max(0, saved.gameMinutes) / MINUTES_PER_DAY) + 1
    )
  );
  const restoredSatisfactionHistory = Array.isArray(saved.satisfactionHistory)
    ? saved.satisfactionHistory.map((e) => ({ ...e }))
    : Array.isArray(saved.economyState?.satisfactionHistory)
      ? saved.economyState.satisfactionHistory.map((e) => ({ ...e }))
      : Array.isArray(base.satisfactionHistory)
        ? base.satisfactionHistory.map((e) => ({ ...e }))
        : [];
  const restoredRecentDailyOfferCounts = Array.isArray(saved.recentDailyOfferCounts)
    ? [...saved.recentDailyOfferCounts]
    : Array.isArray(saved.economyState?.recentDailyOfferCounts)
      ? [...saved.economyState.recentDailyOfferCounts]
      : Array.isArray(base.recentDailyOfferCounts)
        ? [...base.recentDailyOfferCounts]
        : [];
  const restoredNextSpecialOfferGameDay =
    saved.nextSpecialOfferGameDay ??
    saved.economyState?.nextSpecialOfferGameDay ??
    base.nextSpecialOfferGameDay;
  const restoredSpecialOfferHigherTierNext =
    saved.specialOfferHigherTierNext ??
    saved.economyState?.specialOfferHigherTierNext ??
    false;
  const restoredUnlockedCargoTier = clampCargoLicenseTier(
    saved.unlockedCargoTier ??
      saved.economyState?.unlockedCargoTier ??
      base.unlockedCargoTier ??
      0
  );
  const restoredNextRandomEventMinutes =
    saved.nextRandomEventMinutes ??
    saved.economyState?.nextRandomEventMinutes ??
    base.nextRandomEventMinutes;
  const restoredActiveRandomEvent =
    saved.activeRandomEvent !== undefined
      ? saved.activeRandomEvent
        ? { ...saved.activeRandomEvent }
        : null
      : saved.economyState?.activeRandomEvent !== undefined
        ? saved.economyState.activeRandomEvent
          ? { ...saved.economyState.activeRandomEvent }
          : null
        : null;
  const restoredRecentRandomEventIds = Array.isArray(saved.recentRandomEventIds)
    ? [...saved.recentRandomEventIds]
    : Array.isArray(saved.economyState?.recentRandomEventIds)
      ? [...saved.economyState.recentRandomEventIds]
      : [];
  const restoredTemporaryEffects = Array.isArray(saved.activeTemporaryEffects)
    ? saved.activeTemporaryEffects.map((e) => ({ ...e }))
    : Array.isArray(saved.economyState?.activeTemporaryEffects)
      ? saved.economyState.activeTemporaryEffects.map((e) => ({ ...e }))
      : [];

  const fallbackSatisfaction =
    saved.companySatisfaction ?? base.companySatisfaction ?? saved.annualSatisfactionAvg;
  const minRollingSatDay = Math.max(1, restoredGameDay - 30 + 1);
  const hasRecentSatisfactionSamples = restoredSatisfactionHistory.some(
    (entry) => entry.gameDay >= minRollingSatDay && entry.gameDay <= restoredGameDay
  );

  const restoredBase: OrderEconomyState = {
    ...base,
    balance: saved.cash,
    completedOrdersCount: saved.completedOrdersCount,
    companySatisfaction: fallbackSatisfaction,
    annualSatisfactionAvg: fallbackSatisfaction,
    satisfactionHistory: restoredSatisfactionHistory,
    recentDailyOfferCounts: restoredRecentDailyOfferCounts,
    nextSpecialOfferGameDay: restoredNextSpecialOfferGameDay,
    specialOfferHigherTierNext: restoredSpecialOfferHigherTierNext,
    unlockedCargoTier: restoredUnlockedCargoTier,
    nextRandomEventMinutes: restoredNextRandomEventMinutes,
    activeRandomEvent: restoredActiveRandomEvent,
    recentRandomEventIds: restoredRecentRandomEventIds,
    activeTemporaryEffects: restoredTemporaryEffects,
    currentMonthLedger: saved.currentMonthLedger
      ? { ...saved.currentMonthLedger }
      : base.currentMonthLedger,
    reputationLevel: saved.reputationLevel,
    warehouseLevel,
    warehouseTier: warehouseLevel,
    warehouseCapacity: warehouseConfig.capacity,
    warehousePackages: storedTotal,
    warehouseInventory: clampedInventory,
    parkingSpots: saved.parkingSpots,
    maxEmployees: Math.max(base.maxEmployees, unlockedCount),
    couriers: cleanCouriers,
    bikesCount: saved.bikesCount,
    bicyclesCount: saved.bikesCount,
    bikeDurabilities: saved.bikeDurabilities ? [...saved.bikeDurabilities] : base.bikeDurabilities,
    scooters: saved.scooters ? saved.scooters.map((s) => ({ ...s })) : base.scooters ?? [],
    scootersCount:
      saved.scootersCount ?? saved.scooters?.length ?? base.scootersCount ?? 0,
    vans: saved.vans ? saved.vans.map((v) => ({ ...v })) : base.vans,
    vansCount: saved.vansCount,
    deliveryVansCount: saved.vansCount,
    activeVehicle: { ...saved.activeVehicle },
    pendingVehicleRepairs: saved.pendingVehicleRepairs ?? base.pendingVehicleRepairs,
    pendingOffers: saved.offeredOrders,
    activeOrders: saved.activeOrders,
    weeklyPriorityOrder,
    lastProcessedMinutes: saved.gameMinutes,
    currentFuelPricePerLiter:
      saved.currentFuelPricePerLiter ?? base.currentFuelPricePerLiter,
    previousFuelPricePerLiter:
      saved.previousFuelPricePerLiter ?? base.previousFuelPricePerLiter,
    quickBoxLicenseOwned: saved.quickBoxLicenseOwned ?? base.quickBoxLicenseOwned ?? false,
    quickBoxes: Array.isArray(saved.quickBoxes)
      ? saved.quickBoxes.map((qb) => ({ ...qb }))
      : base.quickBoxes ?? [],
    nextFuelPriceChangeGameDay:
      saved.nextFuelPriceChangeGameDay ?? base.nextFuelPriceChangeGameDay,
  };

  if (hasRecentSatisfactionSamples) {
    const rollingSatisfaction = getRolling30DaySatisfaction(restoredBase, restoredGameDay);
    restoredBase.companySatisfaction = rollingSatisfaction;
    restoredBase.annualSatisfactionAvg = rollingSatisfaction;
  }

  // Reconcile any residual overflow or legacy inTransitCargo safely without exceeding warehouse capacity
  const residualCargo: WarehouseLoadedBatch[] = [
    ...overflowBatches,
    ...(saved.inTransitCargo ?? []),
  ];
  const reconciled =
    residualCargo.length > 0
      ? buildConsistentEconomyForSave(restoredBase, residualCargo)
      : restoredBase;
  return applyDevQuickBoxesOverride(reconciled);
}

export function App() {
  const [economyState, setEconomyState] = useState<OrderEconomyState>(() =>
    applyDevQuickBoxesOverride(createInitialOrderEconomyState(PROCEDURAL_BUILDINGS))
  );
  const [gameMinutes, setGameMinutes] = useState<number>(INITIAL_GAME_MINUTES);
  // Start paused while StartScreenModal is shown over the map
  const [gameSpeed, setGameSpeed] = useState<GameSpeed>(0);
  const [saveSlots, setSaveSlots] = useState<Record<SaveSlotId, SaveSlotEntry | null>>(() =>
    getAllSaveSlots()
  );
  const [activeSlotId, setActiveSlotId] = useState<SaveSlotId | null>(null);
  const [startScreenOpen, setStartScreenOpen] = useState<boolean>(true);
  const [startScreenMounted, setStartScreenMounted] = useState<boolean>(true);
  const [inStartPanorama, setInStartPanorama] = useState<boolean>(true);
  const [cameraTransition, setCameraTransition] = useState<'to-game' | 'to-menu' | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(false);
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [atlasReady, setAtlasReady] = useState<boolean>(false);
  const [startDataReady, setStartDataReady] = useState<boolean>(false);
  const [stylesReady, setStylesReady] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.readyState === 'complete' && document.styleSheets.length > 0
      : false
  );
  const [fontsReady, setFontsReady] = useState<boolean>(() =>
    typeof document === 'undefined' || !('fonts' in document)
  );
  const splashProgressRef = useRef<number>(15);
  const [sessionEpoch, setSessionEpoch] = useState<number>(0);

  const [settings, setSettings] = useState<GameSettings>(() => loadGameSettings());
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(() => isMobileTouchDevice());
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsOpenedFrom, setSettingsOpenedFrom] = useState<SettingsOpenedFrom>('start');
  const [exitConfirmOpen, setExitConfirmOpen] = useState<boolean>(false);

  // Tracks per-slot courier Base presence (#1–#6) and live Plan tygodnia task assignments
  const [courierAtBaseBySlot, setCourierAtBaseBySlot] = useState<Record<number, boolean>>(
    INITIAL_COURIER_AT_BASE_BY_SLOT
  );
  const [taskAssignmentsByTaskId, setTaskAssignmentsByTaskId] = useState<Record<string, number[]>>(
    {}
  );
  const [refuelingVehicleKeys, setRefuelingVehicleKeys] = useState<string[]>([]);
  // Tracks whether ALL couriers are currently parked at Base (required for automatic 15x Night Mode)
  const [allCouriersAtBase, setAllCouriersAtBase] = useState<boolean>(true);
  const [ordersOpen, setOrdersOpen] = useState<boolean>(false);
  const [companyOpen, setCompanyOpen] = useState<boolean>(false);
  const companyOpenRef = useRef<boolean>(false);
  companyOpenRef.current = companyOpen;
  const [quickBoxPlacementMode, setQuickBoxPlacementMode] = useState<boolean>(false);
  const [pendingQuickBoxSlotId, setPendingQuickBoxSlotId] = useState<string | null>(null);
  const [skipTimeOpen, setSkipTimeOpen] = useState<boolean>(false);
  const [randomEventOpen, setRandomEventOpen] = useState<boolean>(false);
  const [randomEventResolution, setRandomEventResolution] =
    useState<RandomEventResolution | null>(null);
  const speedBeforeRandomEventRef = useRef<GameSpeed>(1);
  const [monthlyReportRecord, setMonthlyReportRecord] =
    useState<MonthlySettlementRecord | null>(null);
  const lastSeenSettlementIdRef = useRef<string | null>(
    economyState.monthlySettlements[0]?.id ?? null
  );
  const speedBeforeMonthlyReportRef = useRef<GameSpeed>(1);
  const gameSpeedRef = useRef<GameSpeed>(gameSpeed);
  gameSpeedRef.current = gameSpeed;
  const [fps, setFps] = useState<number | null>(null);
  const [rendererMode, setRendererMode] = useState<'webgl' | 'canvas2d'>('canvas2d');

  const canvasControllerRef = useRef<MapCanvasController | null>(null);
  const economyStateRef = useRef<OrderEconomyState>(economyState);
  const exactGameMinutesRef = useRef<number>(INITIAL_GAME_MINUTES);
  const lastEconomyCheckMinutesRef = useRef<number>(INITIAL_GAME_MINUTES);
  const courierAtBaseBySlotRef = useRef<Record<number, boolean>>(courierAtBaseBySlot);
  const allCouriersAtBaseRef = useRef<boolean>(allCouriersAtBase);
  const activeSlotIdRef = useRef<SaveSlotId | null>(activeSlotId);
  const lastSavedCompletedOrdersRef = useRef<number>(economyState.completedOrdersCount);
  const lastAutoSavedMorningDayRef = useRef<number>(1);
  const introRafIdsRef = useRef<number[]>([]);
  const outroSaveTimerRef = useRef<number | null>(null);

  const clearIntroRafs = useCallback(() => {
    for (const rafId of introRafIdsRef.current) {
      window.cancelAnimationFrame(rafId);
    }
    introRafIdsRef.current = [];
    if (outroSaveTimerRef.current !== null) {
      window.clearTimeout(outroSaveTimerRef.current);
      outroSaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearIntroRafs();
    };
  }, [clearIntroRafs]);

  const scheduleCinematicFlyInAfterPaint = useCallback(() => {
    clearIntroRafs();
    // Wait two animation frames so React commit, localStorage write, and first post-save paint
    // complete completely before starting the 2.5s camera fly-in, canvas fog dissipation, and HUD slide-in
    const raf1 = window.requestAnimationFrame(() => {
      const raf2 = window.requestAnimationFrame(() => {
        introRafIdsRef.current = [];
        canvasControllerRef.current?.beginArmedIntroFlyIn();
        setHudVisible(true);
      });
      introRafIdsRef.current = [raf2];
    });
    introRafIdsRef.current = [raf1];
  }, [clearIntroRafs]);

  const updateSplashProgress = useCallback((pct: number) => {
    const next = Math.max(splashProgressRef.current, Math.min(100, Math.round(pct)));
    splashProgressRef.current = next;
    const bar = document.getElementById('app-splash-bar');
    const pctEl = document.getElementById('app-splash-pct');
    if (bar) bar.style.width = `${next}%`;
    if (pctEl) pctEl.textContent = `${next}%`;
  }, []);

  const handleAtlasReady = useCallback(() => {
    setAtlasReady(true);
    updateSplashProgress(65);
  }, [updateSplashProgress]);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
  }, []);

  // Ensure StartScreenModal save slots & settings are hydrated before dismissing the splash screen
  useEffect(() => {
    setSaveSlots(getAllSaveSlots());
    setSettings(loadGameSettings());
    setStartDataReady(true);
    updateSplashProgress(35);
  }, [updateSplashProgress]);

  // Wait for web fonts (or 1200ms offline safety cap) before dismissing the splash screen
  useEffect(() => {
    if (fontsReady) return;
    let cancelled = false;
    const finish = () => {
      if (!cancelled) {
        setFontsReady(true);
      }
    };
    const fallbackTimer = window.setTimeout(finish, 1200);
    const fontSet = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fontSet && fontSet.ready) {
      void fontSet.ready.then(finish, finish);
    } else {
      finish();
    }
    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, [fontsReady]);

  // Confirm document & stylesheets have fully loaded before revealing UI
  useEffect(() => {
    const checkLoaded = () => {
      if (document.readyState === 'complete' && document.styleSheets.length > 0) {
        setStylesReady(true);
        return true;
      }
      return false;
    };
    if (checkLoaded()) return;

    const onLoad = () => {
      setStylesReady(true);
    };
    window.addEventListener('load', onLoad, { once: true });
    const poll = window.setInterval(() => {
      if (checkLoaded()) {
        window.clearInterval(poll);
      }
    }, 60);
    return () => {
      window.removeEventListener('load', onLoad);
      window.clearInterval(poll);
    };
  }, []);

  // Keep mobile vs PC detection synced on resize / orientation change for FPS cap selection
  useEffect(() => {
    const handleResize = () => {
      setIsMobileDevice(isMobileTouchDevice());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Keep the HTML splash screen visible until saves/settings, sprite atlas, WebGL + first 4 stable
  // frames, stylesheets, and fonts are all ready, then hold 100% for 600ms before fading out cleanly
  useEffect(() => {
    if (startDataReady && !atlasReady) {
      updateSplashProgress(35);
    }
    if (atlasReady && !mapReady) {
      updateSplashProgress(65);
    }
    if ((rendererMode === 'webgl' || (atlasReady && stylesReady)) && !mapReady) {
      updateSplashProgress(85);
    }
    if (!mapReady || !startDataReady || !stylesReady || !fontsReady) return;
    updateSplashProgress(100);

    const splash = document.getElementById('app-splash');
    if (!splash) return;

    let raf1: number | null = null;
    let raf2: number | null = null;
    let removeTimer: number | null = null;

    const holdTimer = window.setTimeout(() => {
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          splash.classList.add('is-hidden');
          removeTimer = window.setTimeout(() => {
            splash.remove();
          }, 440);
        });
      });
    }, 600);

    return () => {
      window.clearTimeout(holdTimer);
      if (raf1 !== null) window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
      if (removeTimer !== null) window.clearTimeout(removeTimer);
    };
  }, [atlasReady, fontsReady, mapReady, rendererMode, startDataReady, stylesReady, updateSplashProgress]);

  const handleIntroFlyInComplete = useCallback(() => {
    setStartScreenMounted(false);
    setCameraTransition(null);
  }, []);

  const handleOutroFlyOutComplete = useCallback(() => {
    setInStartPanorama(true);
    setCameraTransition(null);
    setStartScreenMounted(true);
    clearIntroRafs();
    // Wait 1 animation frame after full canvas fog & modal mount at opacity 0 before fading in (250ms)
    const rafId = window.requestAnimationFrame(() => {
      introRafIdsRef.current = [];
      setStartScreenOpen(true);
    });
    introRafIdsRef.current = [rafId];
  }, [clearIntroRafs]);

  const handleUpdateSettings = useCallback((patch: Partial<GameSettings>) => {
    setSettings((prev) => saveGameSettings({ ...prev, ...patch }));
  }, []);

  const handleOpenSettingsFromStart = useCallback(() => {
    setSettingsOpenedFrom('start');
    setSettingsOpen(true);
  }, []);

  const handleOpenSettingsFromGame = useCallback(() => {
    setOrdersOpen(false);
    setCompanyOpen(false);
    setSkipTimeOpen(false);
    setExitConfirmOpen(false);
    setSettingsOpenedFrom('game');
    setSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  const handleRequestExitToMenu = useCallback(() => {
    setSettingsOpen(false);
    setCompanyOpen(false);
    setOrdersOpen(false);
    setSkipTimeOpen(false);
    setExitConfirmOpen(true);
  }, []);

  const handleCancelExitToMenu = useCallback(() => {
    setExitConfirmOpen(false);
  }, []);

  // Escape dismisses the exit confirmation dialog
  useEffect(() => {
    if (!exitConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExitConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exitConfirmOpen]);

  const applyEconomyUpdate = useCallback(
    (updater: (prev: OrderEconomyState) => OrderEconomyState): OrderEconomyState => {
      const next = updater(economyStateRef.current);
      if (next !== economyStateRef.current) {
        economyStateRef.current = next;
        setEconomyState(next);
      }
      return next;
    },
    []
  );

  const pendingAutoSaveRef = useRef<{ kind: 'idle' | 'timeout'; id: number } | null>(null);

  const cancelPendingAutoSave = useCallback(() => {
    const pending = pendingAutoSaveRef.current;
    if (!pending) return;
    pendingAutoSaveRef.current = null;
    if (pending.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(pending.id);
    } else {
      window.clearTimeout(pending.id);
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingAutoSave();
    };
  }, [cancelPendingAutoSave]);

  const persistGameToSlot = useCallback(
    (
      slotId: SaveSlotId,
      liveEconomy: OrderEconomyState,
      currentMinutes: number,
      inFlightCargoOverride?: readonly WarehouseLoadedBatch[],
      options?: { async?: boolean }
    ) => {
      const executeSave = () => {
        const inFlightCargo =
          inFlightCargoOverride ?? canvasControllerRef.current?.getInFlightCargo() ?? [];
        const consistentEconomy = buildConsistentEconomyForSave(liveEconomy, inFlightCargo);
        const weeklyPlan = buildWeeklyPlanSnapshot(consistentEconomy, currentMinutes);
        const savedPayload = createSavedGameState(consistentEconomy, currentMinutes, {
          inRouteBySlot: { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false },
          weeklyPlan,
          inTransitCargo: [],
        });
        const updatedSlots = saveGameToSlot(slotId, savedPayload);
        setSaveSlots(updatedSlots);
      };

      cancelPendingAutoSave();

      if (options?.async) {
        if (typeof window.requestIdleCallback === 'function') {
          const id = window.requestIdleCallback(
            () => {
              pendingAutoSaveRef.current = null;
              executeSave();
            },
            { timeout: 1500 }
          );
          pendingAutoSaveRef.current = { kind: 'idle', id };
        } else {
          const id = window.setTimeout(() => {
            pendingAutoSaveRef.current = null;
            executeSave();
          }, 0);
          pendingAutoSaveRef.current = { kind: 'timeout', id };
        }
        return;
      }

      executeSave();
    },
    [cancelPendingAutoSave]
  );

  const handleCourierAtBaseChange = useCallback((atBase: boolean) => {
    allCouriersAtBaseRef.current = atBase;
    setAllCouriersAtBase(atBase);
  }, []);

  const handleCourierStatusChange = useCallback((status: CourierFleetStatusSnapshot) => {
    courierAtBaseBySlotRef.current = status.atBaseBySlot;
    allCouriersAtBaseRef.current = status.allAtBase;
    setCourierAtBaseBySlot(status.atBaseBySlot);
    setAllCouriersAtBase(status.allAtBase);
    setTaskAssignmentsByTaskId(status.taskAssignmentsByTaskId);
    setRefuelingVehicleKeys(status.refuelingVehicleKeys ?? []);
  }, []);

  const handleStartNewGame = useCallback(
    (slotId: SaveSlotId) => {
      // Lock panoramic camera framing before state updates so zero 1-frame jump occurs
      canvasControllerRef.current?.armIntroFlyIn();

      const freshEconomy = createNewCareerEconomyState();
      economyStateRef.current = freshEconomy;
      lastSeenSettlementIdRef.current = freshEconomy.monthlySettlements[0]?.id ?? null;
      setMonthlyReportRecord(null);
      setRandomEventOpen(false);
      setRandomEventResolution(null);
      setEconomyState(freshEconomy);

      exactGameMinutesRef.current = INITIAL_GAME_MINUTES;
      lastEconomyCheckMinutesRef.current = INITIAL_GAME_MINUTES;
      setGameMinutes(INITIAL_GAME_MINUTES);

      // Reset all couriers safely at Base and clear any stale task claims
      handleCourierStatusChange({
        atBaseBySlot: INITIAL_COURIER_AT_BASE_BY_SLOT,
        allAtBase: true,
        taskAssignmentsByTaskId: {},
      });
      canvasControllerRef.current?.resetCouriersToBase(freshEconomy.couriers);
      setSessionEpoch((prev) => prev + 1);

      lastSavedCompletedOrdersRef.current = freshEconomy.completedOrdersCount;
      lastAutoSavedMorningDayRef.current = 1;

      activeSlotIdRef.current = slotId;
      setActiveSlotId(slotId);
      setOrdersOpen(false);
      setCompanyOpen(false);
      setSkipTimeOpen(false);
      setSettingsOpen(false);
      setExitConfirmOpen(false);
      setHudVisible(false);
      setInStartPanorama(false);
      setCameraTransition('to-game');
      setStartScreenOpen(false);
      setGameSpeed(1);

      // Auto-save trigger #1: persist starter state BEFORE starting the camera fly-in timer
      persistGameToSlot(slotId, freshEconomy, INITIAL_GAME_MINUTES, []);
      scheduleCinematicFlyInAfterPaint();
    },
    [handleCourierStatusChange, persistGameToSlot, scheduleCinematicFlyInAfterPaint]
  );

  const handleLoadGame = useCallback(
    (slotId: SaveSlotId) => {
      const entry = loadGameFromSlot(slotId);
      if (!entry) return;

      // Lock panoramic camera framing before state updates so zero 1-frame jump occurs
      canvasControllerRef.current?.armIntroFlyIn();

      const restoredEconomy = restoreEconomyStateFromSavedEntry(entry.state);
      const restoredMinutes = entry.state.gameMinutes;
      const loadedDay = Math.floor(restoredMinutes / MINUTES_PER_DAY) + 1;
      const minuteOfDay = restoredMinutes % MINUTES_PER_DAY;

      economyStateRef.current = restoredEconomy;
      lastSeenSettlementIdRef.current = restoredEconomy.monthlySettlements[0]?.id ?? null;
      setMonthlyReportRecord(null);
      setRandomEventOpen(false);
      setRandomEventResolution(null);
      setEconomyState(restoredEconomy);

      exactGameMinutesRef.current = restoredMinutes;
      lastEconomyCheckMinutesRef.current = restoredMinutes;
      setGameMinutes(restoredMinutes);

      // Reinitialize all couriers safely parked at Base (inRoute: false) with clean weeklyPlan claims
      handleCourierStatusChange({
        atBaseBySlot: INITIAL_COURIER_AT_BASE_BY_SLOT,
        allAtBase: true,
        taskAssignmentsByTaskId: {},
      });
      canvasControllerRef.current?.resetCouriersToBase(restoredEconomy.couriers);
      setSessionEpoch((prev) => prev + 1);

      lastSavedCompletedOrdersRef.current = restoredEconomy.completedOrdersCount;
      lastAutoSavedMorningDayRef.current =
        minuteOfDay >= WORKDAY_START_MINUTES ? loadedDay : Math.max(0, loadedDay - 1);

      activeSlotIdRef.current = slotId;
      setActiveSlotId(slotId);
      setOrdersOpen(false);
      setCompanyOpen(false);
      setSkipTimeOpen(false);
      setSettingsOpen(false);
      setExitConfirmOpen(false);
      setHudVisible(false);
      setInStartPanorama(false);
      setCameraTransition('to-game');
      setStartScreenOpen(false);
      setGameSpeed(1);

      scheduleCinematicFlyInAfterPaint();
    },
    [handleCourierStatusChange, scheduleCinematicFlyInAfterPaint]
  );

  const handleDeleteSaveSlot = useCallback((slotId: SaveSlotId) => {
    deleteSaveSlot(slotId);
    if (activeSlotIdRef.current === slotId) {
      activeSlotIdRef.current = null;
      setActiveSlotId(null);
    }
    setSaveSlots(getAllSaveSlots());
  }, []);

  const beginMirrorReturnToStartScreen = useCallback(
    (shouldSave: boolean) => {
      clearIntroRafs();

      // Snapshot economy, clock & in-flight cargo BEFORE resetting couriers so zero in-transit packages are lost
      const slotId = activeSlotIdRef.current;
      const economySnapshot = economyStateRef.current;
      const minutesSnapshot = exactGameMinutesRef.current;
      const inFlightCargoSnapshot =
        shouldSave && slotId !== null
          ? (canvasControllerRef.current?.getInFlightCargo() ?? [])
          : [];

      // Immediately return all couriers to Base and clear orange routes before camera outro begins
      canvasControllerRef.current?.resetCouriersToBase(economySnapshot.couriers);
      handleCourierStatusChange({
        atBaseBySlot: INITIAL_COURIER_AT_BASE_BY_SLOT,
        allAtBase: true,
        taskAssignmentsByTaskId: {},
      });

      // Step 1: Immediately pause simulation, lock current camera coordinates (no motion yet),
      // close all modals & hide HUD so the outro fly-out + fog animation starts without frame drops.
      canvasControllerRef.current?.armOutroFlyOut();
      setGameSpeed(0);
      setCompanyOpen(false);
      setOrdersOpen(false);
      setSkipTimeOpen(false);
      setSettingsOpen(false);
      setExitConfirmOpen(false);
      setRandomEventOpen(false);
      setRandomEventResolution(null);
      setHudVisible(false);
      setInStartPanorama(false);
      setStartScreenOpen(false);
      setStartScreenMounted(false);
      setCameraTransition('to-menu');

      // Step 2: Decouple animation start by two frames so modals unmount and HUD fades cleanly
      // before starting the synchronized canvas camera zoom-out & fog roll-in.
      const raf1 = window.requestAnimationFrame(() => {
        const raf2 = window.requestAnimationFrame(() => {
          introRafIdsRef.current = [];
          canvasControllerRef.current?.beginArmedOutroFlyOut();
        });
        introRafIdsRef.current = [raf2];
      });
      introRafIdsRef.current = [raf1];

      // Step 3: Delay localStorage JSON serialization by 120 ms so it never blocks animation startup.
      outroSaveTimerRef.current = window.setTimeout(() => {
        outroSaveTimerRef.current = null;
        if (shouldSave && slotId !== null) {
          persistGameToSlot(slotId, economySnapshot, minutesSnapshot, inFlightCargoSnapshot);
        } else {
          setSaveSlots(getAllSaveSlots());
        }
      }, 120);
    },
    [clearIntroRafs, handleCourierStatusChange, persistGameToSlot]
  );

  const handleConfirmSaveAndExit = useCallback(() => {
    beginMirrorReturnToStartScreen(true);
  }, [beginMirrorReturnToStartScreen]);

  const handleConfirmExitWithoutSaving = useCallback(() => {
    beginMirrorReturnToStartScreen(false);
  }, [beginMirrorReturnToStartScreen]);

  // Auto-save trigger #2: defer off-frame whenever completedOrdersCount increases
  useEffect(() => {
    if (activeSlotId === null || startScreenOpen) return;
    const completed = economyState.completedOrdersCount;
    if (completed > lastSavedCompletedOrdersRef.current) {
      lastSavedCompletedOrdersRef.current = completed;
      persistGameToSlot(
        activeSlotId,
        economyStateRef.current,
        exactGameMinutesRef.current,
        undefined,
        { async: true }
      );
    }
  }, [economyState.completedOrdersCount, activeSlotId, startScreenOpen, persistGameToSlot]);

  // Auto-save trigger #3: defer off-frame once each workday morning when game clock reaches 08:00
  useEffect(() => {
    if (activeSlotId === null || startScreenOpen) return;
    const currentDay = Math.floor(gameMinutes / MINUTES_PER_DAY) + 1;
    const minuteOfDay = gameMinutes % MINUTES_PER_DAY;
    if (
      minuteOfDay >= WORKDAY_START_MINUTES &&
      currentDay > lastAutoSavedMorningDayRef.current
    ) {
      lastAutoSavedMorningDayRef.current = currentDay;
      persistGameToSlot(activeSlotId, economyStateRef.current, gameMinutes, undefined, {
        async: true,
      });
    }
  }, [gameMinutes, activeSlotId, startScreenOpen, persistGameToSlot]);

  // Advance world clock smoothly:
  // - Pause (0x), StartScreenModal, SettingsModal, or active camera fly-in stops clock updates
  //   (prevents React re-renders during the 1.2s intro fly-in)
  // - Daytime runs at user's chosen speed (1x/2x/4x -> 2/4/8 in-game min/s)
  // - Night hours (from seasonal closing time until 08:00) auto-switch to 15x when allCouriersAtBase is true
  const isPausedByOverlay =
    startScreenOpen ||
    inStartPanorama ||
    cameraTransition !== null ||
    settingsOpen ||
    exitConfirmOpen ||
    monthlyReportRecord !== null ||
    randomEventOpen ||
    quickBoxPlacementMode;

  useEffect(() => {
    if (isPausedByOverlay || gameSpeed === 0) return;

    const isDesktop =
      typeof window !== 'undefined' &&
      !(window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 1024);

    let rafId: number | null = null;
    let intervalId: number | null = null;
    let lastTime = performance.now();
    let lastRafTime = lastTime;
    let pausedByModalInLoop = false;

    const advanceClockStep = (stepRealDt: number): boolean => {
      if (pausedByModalInLoop || stepRealDt <= 0) return pausedByModalInLoop;

      const currentExact = exactGameMinutesRef.current;
      const prevWhole = Math.floor(currentExact);
      const isNightNow = allCouriersAtBaseRef.current && isNightHoursForTime(currentExact);
      const effectiveSpeed = isNightNow ? NIGHT_MODE_SPEED : gameSpeed;
      const minutesPerRealSecond = getGameMinutesPerRealSecond(effectiveSpeed);

      let nextExact = currentExact + stepRealDt * minutesPerRealSecond;

      // When waking up from 15x Night Mode at 08:00, snap cleanly to 08:00 so player speed resumes accurately
      if (isNightNow && !isNightHoursForTime(nextExact)) {
        const morningDay = Math.floor(nextExact / MINUTES_PER_DAY);
        nextExact = morningDay * MINUTES_PER_DAY + WORKDAY_START_MINUTES;
      }

      exactGameMinutesRef.current = nextExact;
      const nextWhole = Math.floor(nextExact);

      if (nextWhole !== prevWhole) {
        setGameMinutes(nextWhole);

        if (
          hasEconomyBoundaryBetween(
            lastEconomyCheckMinutesRef.current,
            nextWhole,
            economyStateRef.current
          )
        ) {
          lastEconomyCheckMinutesRef.current = nextWhole;
          const updatedEconomy = applyEconomyUpdate((prev) =>
            advanceOrderEconomy(prev, nextWhole, PROCEDURAL_BUILDINGS)
          );
          const latestSettlement = updatedEconomy.monthlySettlements[0];
          if (latestSettlement && latestSettlement.id !== lastSeenSettlementIdRef.current) {
            lastSeenSettlementIdRef.current = latestSettlement.id;
            speedBeforeMonthlyReportRef.current =
              gameSpeedRef.current > 0 ? gameSpeedRef.current : 1;
            setGameSpeed(0);
            setMonthlyReportRecord(latestSettlement);
            pausedByModalInLoop = true;
            return true;
          }
        }

        // Auto-open pending RandomEventModal immediately once its 3h countdown expires
        const pendingEvent = economyStateRef.current.activeRandomEvent;
        if (pendingEvent && nextWhole >= pendingEvent.autoOpenAtMinutes) {
          speedBeforeRandomEventRef.current =
            gameSpeedRef.current > 0 ? gameSpeedRef.current : 1;
          setOrdersOpen(false);
          setCompanyOpen(false);
          setSkipTimeOpen(false);
          setSettingsOpen(false);
          setGameSpeed(0);
          setRandomEventResolution(null);
          setRandomEventOpen(true);
          pausedByModalInLoop = true;
          return true;
        }
      }

      return false;
    };

    const runBackgroundCatchUp = (now: number) => {
      if (pausedByModalInLoop) return;
      const elapsed = Math.min(Math.max(0, (now - lastTime) / 1000), 300);
      lastTime = now;
      if (elapsed <= 0) return;

      const SUB_STEP = 0.05;
      let remaining = elapsed;
      while (remaining > 1e-6) {
        const dtSlice = remaining > SUB_STEP ? SUB_STEP : remaining;
        remaining -= dtSlice;
        const shouldPause = advanceClockStep(dtSlice);
        canvasControllerRef.current?.stepBackgroundSimulation(dtSlice);
        if (shouldPause) {
          break;
        }
      }
    };

    const tick = (now: number) => {
      lastRafTime = now;
      if (pausedByModalInLoop) return;

      const rawElapsed = Math.max(0, (now - lastTime) / 1000);
      if (isDesktop && rawElapsed > MAX_CLOCK_REAL_DT) {
        runBackgroundCatchUp(now);
      } else {
        const realDt = Math.min(rawElapsed, MAX_CLOCK_REAL_DT);
        lastTime = now;
        advanceClockStep(realDt);
      }

      if (!pausedByModalInLoop) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    const handleVisibilityChange = () => {
      if (!document.hidden && !pausedByModalInLoop) {
        const now = performance.now();
        if (now - lastTime >= 80) {
          runBackgroundCatchUp(now);
        }
      }
    };

    if (isDesktop) {
      intervalId = window.setInterval(() => {
        if (pausedByModalInLoop) return;
        const now = performance.now();
        if (document.hidden || now - lastRafTime >= 260) {
          runBackgroundCatchUp(now);
        }
      }, 250);
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      if (isDesktop) {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [gameSpeed, isPausedByOverlay, applyEconomyUpdate]);

  const handleChangeGameSpeed = useCallback((speed: GameSpeed) => {
    setGameSpeed(speed);
  }, []);

  const handleOpenOrders = useCallback(() => {
    setSkipTimeOpen(false);
    setCompanyOpen(false);
    setSettingsOpen(false);
    setOrdersOpen(true);
  }, []);

  const handleCloseOrders = useCallback(() => {
    setOrdersOpen(false);
  }, []);

  const handleOpenCompany = useCallback(() => {
    setEconomyState(economyStateRef.current);
    setOrdersOpen(false);
    setSkipTimeOpen(false);
    setSettingsOpen(false);
    setCompanyOpen(true);
  }, []);

  const handleCloseCompany = useCallback(() => {
    setCompanyOpen(false);
  }, []);

  const handleCloseMonthlyReport = useCallback(() => {
    setMonthlyReportRecord(null);
    setGameSpeed(speedBeforeMonthlyReportRef.current > 0 ? speedBeforeMonthlyReportRef.current : 1);
  }, []);

  const handleOpenRandomEvent = useCallback(() => {
    if (!economyStateRef.current.activeRandomEvent) return;
    speedBeforeRandomEventRef.current = gameSpeedRef.current > 0 ? gameSpeedRef.current : 1;
    setOrdersOpen(false);
    setCompanyOpen(false);
    setSkipTimeOpen(false);
    setSettingsOpen(false);
    setGameSpeed(0);
    setRandomEventResolution(null);
    setRandomEventOpen(true);
  }, []);

  const handleMinimizeRandomEvent = useCallback(() => {
    setRandomEventOpen(false);
    setRandomEventResolution(null);
    setGameSpeed(speedBeforeRandomEventRef.current > 0 ? speedBeforeRandomEventRef.current : 1);
  }, []);

  const handleSelectRandomEventChoice = useCallback(
    (choiceId: string) => {
      const nowMinutes = Math.floor(exactGameMinutesRef.current);
      let resolved: RandomEventResolution | null = null;
      applyEconomyUpdate((prev) => {
        const res = resolveRandomEventChoice(prev, choiceId, nowMinutes, PROCEDURAL_BUILDINGS);
        resolved = res.resolution;
        return res.state;
      });
      if (resolved) {
        setRandomEventResolution(resolved);
      }
    },
    [applyEconomyUpdate]
  );

  const handleContinueRandomEvent = useCallback(() => {
    setRandomEventOpen(false);
    setRandomEventResolution(null);
    setGameSpeed(speedBeforeRandomEventRef.current > 0 ? speedBeforeRandomEventRef.current : 1);
  }, []);

  // Auto-open pending random event modal & pause simulation once its 3h HUD countdown elapses
  useEffect(() => {
    const pendingEvent = economyState.activeRandomEvent;
    if (!pendingEvent) return;
    if (
      randomEventOpen ||
      startScreenOpen ||
      inStartPanorama ||
      cameraTransition !== null ||
      monthlyReportRecord !== null ||
      quickBoxPlacementMode ||
      exitConfirmOpen
    ) {
      return;
    }
    if (gameMinutes >= pendingEvent.autoOpenAtMinutes) {
      speedBeforeRandomEventRef.current = gameSpeedRef.current > 0 ? gameSpeedRef.current : 1;
      setOrdersOpen(false);
      setCompanyOpen(false);
      setSkipTimeOpen(false);
      setSettingsOpen(false);
      setGameSpeed(0);
      setRandomEventResolution(null);
      setRandomEventOpen(true);
    }
  }, [
    economyState.activeRandomEvent,
    gameMinutes,
    randomEventOpen,
    startScreenOpen,
    inStartPanorama,
    cameraTransition,
    monthlyReportRecord,
    quickBoxPlacementMode,
    exitConfirmOpen,
  ]);

  const handleOpenSkipTime = useCallback(() => {
    setOrdersOpen(false);
    setCompanyOpen(false);
    setSettingsOpen(false);
    setSkipTimeOpen(true);
  }, []);

  const handleCloseSkipTime = useCallback(() => {
    setSkipTimeOpen(false);
  }, []);

  const handleLoadFromWarehouse = useCallback(
    (
      orderId?: string,
      priorityOrderIds?: readonly string[],
      capacityOverride?: number
    ): WarehouseLoadedBatch[] => {
      let loaded: WarehouseLoadedBatch[] = [];
      applyEconomyUpdate((prev) => {
        const vehicleCapacity =
          capacityOverride ?? getVehicleCourierCapacityForSelection(prev, prev.activeVehicle);
        const res = loadPackagesFromWarehouseForBike(
          prev,
          orderId,
          vehicleCapacity,
          priorityOrderIds
        );
        loaded = res.loadedPackages;
        return res.state;
      });
      return loaded;
    },
    [applyEconomyUpdate]
  );

  const handlePickupPackagesLoaded = useCallback(
    (
      orderId: string,
      requestedCount: number,
      currentGameDay: number,
      capacityOverride?: number
    ): number => {
      let actualCount = 0;
      applyEconomyUpdate((prev) => {
        const order = prev.activeOrders.find((o) => o.id === orderId && o.status === 'active');
        if (!order) return prev;
        const date = getCalendarDateFromGameDay(currentGameDay);
        const remainingToday = getRemainingPickupPackagesForOrderToday(
          prev,
          order,
          date.dayIndex,
          currentGameDay
        );
        const freeSpace = getFreeWarehouseCapacity(prev);
        const vehicleCapacity =
          capacityOverride ?? getVehicleCourierCapacityForSelection(prev, prev.activeVehicle);
        actualCount = Math.min(
          Math.max(0, requestedCount),
          vehicleCapacity,
          remainingToday,
          freeSpace
        );
        if (actualCount <= 0) return prev;
        return recordPackagePickup(prev, orderId, actualCount, currentGameDay);
      });
      return actualCount;
    },
    [applyEconomyUpdate]
  );

  const handleDeliverPackages = useCallback(
    (items: readonly WarehouseLoadedBatch[], currentGameMinutes: number) => {
      if (items.length === 0) return;
      applyEconomyUpdate((prev) => {
        let current = prev;
        for (const item of items) {
          if (item.count <= 0) continue;
          current = recordPackageDelivery(current, item.orderId, item.count, currentGameMinutes);
        }
        return current;
      });
    },
    [applyEconomyUpdate]
  );

  const handleReturnCargoToWarehouse = useCallback(
    (cargo: readonly WarehouseLoadedBatch[]) => {
      if (cargo.length === 0) return;
      applyEconomyUpdate((prev) => returnPackagesToWarehouse(prev, cargo));
    },
    [applyEconomyUpdate]
  );

  const handleApplyVehicleWearBatch = useCallback(
    (
      entries: ReadonlyArray<{
        vehicle: ActiveVehicleSelection;
        distancePx: number;
        wearMultiplier?: number;
      }>
    ) => {
      if (entries.length === 0) return;
      const prev = economyStateRef.current;
      const next = applyVehicleWearBatch(prev, entries);
      if (next === prev) return;
      economyStateRef.current = next;

      // Sync React UI state when Company/Fleet modal is open, or when a rounded % changed
      let shouldCommitToReact = companyOpenRef.current;
      if (!shouldCommitToReact) {
        for (const entry of entries) {
          if (entry.vehicle.type === 'bike') {
            const pDur = prev.bikeDurabilities[entry.vehicle.index - 1];
            const nDur = next.bikeDurabilities[entry.vehicle.index - 1];
            if (typeof pDur === 'number' && typeof nDur === 'number' && Math.round(pDur) !== Math.round(nDur)) {
              shouldCommitToReact = true;
              break;
            }
          } else if (entry.vehicle.type === 'scooter') {
            const pScooter = prev.scooters.find((s) => s.index === entry.vehicle.index);
            const nScooter = next.scooters.find((s) => s.index === entry.vehicle.index);
            if (
              pScooter &&
              nScooter &&
              (Math.round(pScooter.durability) !== Math.round(nScooter.durability) ||
                Math.round(pScooter.fuelLiters * 10) !== Math.round(nScooter.fuelLiters * 10))
            ) {
              shouldCommitToReact = true;
              break;
            }
          } else {
            const pVan = prev.vans.find((v) => v.index === entry.vehicle.index);
            const nVan = next.vans.find((v) => v.index === entry.vehicle.index);
            if (
              pVan &&
              nVan &&
              (Math.round(pVan.durability) !== Math.round(nVan.durability) ||
                Math.round(pVan.fuelLiters * 10) !== Math.round(nVan.fuelLiters * 10))
            ) {
              shouldCommitToReact = true;
              break;
            }
          }
        }
      }

      if (shouldCommitToReact) {
        setEconomyState(next);
      }
    },
    []
  );

  const handleCompleteVehicleRepair = useCallback(
    (vehicle: ActiveVehicleSelection) => {
      applyEconomyUpdate((prev) => completeVehicleRepair(prev, vehicle));
    },
    [applyEconomyUpdate]
  );

  const handleCompleteVehicleRefuel = useCallback(
    (vehicle: ActiveVehicleSelection) => {
      applyEconomyUpdate((prev) => refuelVehicleInEconomy(prev, vehicle, 1).state);
    },
    [applyEconomyUpdate]
  );

  const handleRequestVehicleRefuel = useCallback((vehicle: ActiveVehicleSelection) => {
    canvasControllerRef.current?.requestVehicleRefuel(vehicle);
  }, []);

  const jumpWorldClockTo = useCallback(
    (targetMinutes: number) => {
      // Recall all couriers back to Base and secure any carried packages in Base warehouse before skipping time
      const recoveredCargo = canvasControllerRef.current?.recallCourierToBase() ?? [];
      handleCourierStatusChange({
        atBaseBySlot: INITIAL_COURIER_AT_BASE_BY_SLOT,
        allAtBase: true,
        taskAssignmentsByTaskId: {},
      });

      const safeTarget = Math.max(
        Math.floor(exactGameMinutesRef.current),
        Math.floor(targetMinutes)
      );
      exactGameMinutesRef.current = safeTarget;
      lastEconomyCheckMinutesRef.current = safeTarget;
      setGameMinutes(safeTarget);

      const updatedAfterJump = applyEconomyUpdate((prev) => {
        const withRecoveredCargo =
          recoveredCargo.length > 0 ? returnPackagesToWarehouse(prev, recoveredCargo) : prev;
        return advanceOrderEconomy(withRecoveredCargo, safeTarget, PROCEDURAL_BUILDINGS);
      });
      const latestSettlement = updatedAfterJump.monthlySettlements[0];
      if (latestSettlement && latestSettlement.id !== lastSeenSettlementIdRef.current) {
        lastSeenSettlementIdRef.current = latestSettlement.id;
        speedBeforeMonthlyReportRef.current =
          gameSpeedRef.current > 0 ? gameSpeedRef.current : 1;
        setGameSpeed(0);
        setMonthlyReportRecord(latestSettlement);
      }
      setSkipTimeOpen(false);
    },
    [applyEconomyUpdate, handleCourierStatusChange]
  );

  const handleSkipOneDay = useCallback(() => {
    const target = getNearestMorningMinutes(exactGameMinutesRef.current);
    jumpWorldClockTo(target);
  }, [jumpWorldClockTo]);

  const handleMarkOffersSeen = useCallback(() => {
    applyEconomyUpdate((prev) => markAllPendingOffersSeen(prev));
  }, [applyEconomyUpdate]);

  const handleAcceptOffer = useCallback(
    (offerId: string) => {
      const nowMinutes = Math.floor(exactGameMinutesRef.current);
      applyEconomyUpdate((prev) => acceptOrderOffer(prev, offerId, nowMinutes));
    },
    [applyEconomyUpdate]
  );

  const handleRejectOffer = useCallback(
    (offerId: string) => {
      applyEconomyUpdate((prev) => rejectOrderOffer(prev, offerId));
    },
    [applyEconomyUpdate]
  );

  const handleResignOrder = useCallback(
    (orderId: string) => {
      const nowMinutes = Math.floor(exactGameMinutesRef.current);
      applyEconomyUpdate((prev) => resignActiveOrder(prev, orderId, nowMinutes));
    },
    [applyEconomyUpdate]
  );

  const handleMoveWeeklyTaskPriority = useCallback(
    (weekdayIndex: number, taskId: string, direction: 'up' | 'down') => {
      const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
      applyEconomyUpdate((prev) =>
        moveWeeklyTaskPriority(prev, weekdayIndex, taskId, direction, currentGameDay)
      );
    },
    [applyEconomyUpdate]
  );

  const handleSortWeeklyTasksPriority = useCallback(
    (weekdayIndex: number, sortMode: WeeklyTaskSortMode) => {
      const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
      applyEconomyUpdate((prev) =>
        sortWeeklyTasksPriority(prev, weekdayIndex, sortMode, currentGameDay)
      );
    },
    [applyEconomyUpdate]
  );

  const handleUpgradeWarehouse = useCallback(() => {
    applyEconomyUpdate((prev) => purchaseWarehouseUpgrade(prev).state);
  }, [applyEconomyUpdate]);

  // DEV TEST: instant free warehouse tier switch (1–4) when DEV_WAREHOUSE_TIER_PREVIEW is enabled
  const handleDevSetWarehouseTier = useCallback(
    (tier: WarehouseTier) => {
      const clampedTier = Math.max(1, Math.min(4, Math.round(tier))) as WarehouseTier;
      const cfg = getWarehouseTierConfig(clampedTier);
      applyEconomyUpdate((prev) => ({
        ...prev,
        warehouseLevel: clampedTier,
        warehouseTier: clampedTier,
        warehouseCapacity: cfg.capacity,
      }));
    },
    [applyEconomyUpdate]
  );

  const handleBuyParkingSpot = useCallback(() => {
    applyEconomyUpdate((prev) => purchaseParkingSpot(prev).state);
  }, [applyEconomyUpdate]);

  const handleBuyBicycle = useCallback(() => {
    applyEconomyUpdate((prev) => purchaseBicycle(prev).state);
  }, [applyEconomyUpdate]);

  const handleBuyScooter = useCallback(
    (modelId: ScooterModelId) => {
      applyEconomyUpdate((prev) => purchaseScooter(prev, modelId).state);
    },
    [applyEconomyUpdate]
  );

  const handleBuyVan = useCallback(
    (modelId: VanModelId) => {
      applyEconomyUpdate((prev) => purchaseVan(prev, modelId).state);
    },
    [applyEconomyUpdate]
  );

  const handleSellVehicle = useCallback(
    (vehicle: ActiveVehicleSelection) => {
      applyEconomyUpdate((prev) => {
        const liveInRoute: ActiveVehicleSelection[] = [];
        for (const c of prev.couriers) {
          if (c.hired && c.assignedVehicle && courierAtBaseBySlotRef.current[c.slotIndex] === false) {
            liveInRoute.push(c.assignedVehicle);
          }
        }
        return sellVehicle(prev, vehicle, liveInRoute).state;
      });
    },
    [applyEconomyUpdate]
  );

  const handleRequestVehicleRepair = useCallback(
    (vehicle: ActiveVehicleSelection) => {
      const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
      applyEconomyUpdate((prev) => requestVehicleRepair(prev, vehicle, currentGameDay).state);
    },
    [applyEconomyUpdate]
  );

  const handleSelectActiveVehicle = useCallback(
    (vehicle: ActiveVehicleSelection) => {
      applyEconomyUpdate((prev) => setOwnerActiveVehicle(prev, vehicle));
    },
    [applyEconomyUpdate]
  );

  const handleBuyEmployeeLicense = useCallback(() => {
    applyEconomyUpdate((prev) => purchaseEmployeeLicense(prev).state);
  }, [applyEconomyUpdate]);

  const handleHireCourier = useCallback(
    (slotIndex: number, qualification: CourierQualification) => {
      const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
      applyEconomyUpdate(
        (prev) => hireCourierInSlot(prev, slotIndex, qualification, currentGameDay).state
      );
    },
    [applyEconomyUpdate]
  );

  const handlePromoteCourier = useCallback(
    (slotIndex: number) => {
      const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
      applyEconomyUpdate((prev) => promoteCourierInSlot(prev, slotIndex, currentGameDay).state);
    },
    [applyEconomyUpdate]
  );

  const handleFireCourier = useCallback(
    (slotIndex: number) => {
      if (courierAtBaseBySlotRef.current[slotIndex] === false) return;
      applyEconomyUpdate((prev) => fireCourierInSlot(prev, slotIndex).state);
    },
    [applyEconomyUpdate]
  );

  const handleAssignCourierVehicle = useCallback(
    (slotIndex: number, vehicle: ActiveVehicleSelection | null) => {
      applyEconomyUpdate((prev) => assignCourierVehicle(prev, slotIndex, vehicle));
    },
    [applyEconomyUpdate]
  );

  const handleBuyQuickBoxLicense = useCallback(() => {
    applyEconomyUpdate((prev) => purchaseQuickBoxLicense(prev).state);
  }, [applyEconomyUpdate]);

  const handleBuyNextCargoLicense = useCallback(() => {
    applyEconomyUpdate((prev) => buyNextCargoLicense(prev).state);
  }, [applyEconomyUpdate]);

  const handleEnterQuickBoxPlacementMode = useCallback(() => {
    setCompanyOpen(false);
    setOrdersOpen(false);
    setSkipTimeOpen(false);
    setSettingsOpen(false);
    setPendingQuickBoxSlotId(null);
    setQuickBoxPlacementMode(true);
  }, []);

  const handleExitQuickBoxPlacementMode = useCallback(() => {
    setPendingQuickBoxSlotId(null);
    setQuickBoxPlacementMode(false);
  }, []);

  const handleSelectQuickBoxSlot = useCallback((slotId: string) => {
    setPendingQuickBoxSlotId(slotId);
  }, []);

  const handleCancelQuickBoxConfirm = useCallback(() => {
    setPendingQuickBoxSlotId(null);
  }, []);

  const handleConfirmBuildQuickBox = useCallback(() => {
    if (!pendingQuickBoxSlotId) return;
    const slotId = pendingQuickBoxSlotId;
    const currentGameDay = Math.floor(exactGameMinutesRef.current / MINUTES_PER_DAY) + 1;
    applyEconomyUpdate((prev) => orderQuickBoxConstruction(prev, slotId, currentGameDay).state);
    setPendingQuickBoxSlotId(null);
    setQuickBoxPlacementMode(false);
  }, [pendingQuickBoxSlotId, applyEconomyUpdate]);

  useEffect(() => {
    if (!quickBoxPlacementMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (pendingQuickBoxSlotId !== null) {
          setPendingQuickBoxSlotId(null);
        } else {
          setQuickBoxPlacementMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickBoxPlacementMode, pendingQuickBoxSlotId]);

  const unreadOffersCount = startScreenOpen ? 0 : countUnreadOffers(economyState);
  const effectiveSimSpeed: GameSpeed = isPausedByOverlay ? 0 : gameSpeed;
  const isNightMode =
    !isPausedByOverlay && allCouriersAtBase && gameSpeed !== 0 && isNightHoursForTime(gameMinutes);

  const nextDayMorningMinutes = useMemo(
    () =>
      startScreenOpen || !skipTimeOpen
        ? INITIAL_GAME_MINUTES
        : getNearestMorningMinutes(gameMinutes),
    [gameMinutes, startScreenOpen, skipTimeOpen]
  );

  const activeWarehouseLevel = economyState.warehouseLevel ?? economyState.warehouseTier;
  const activeBikesCount = economyState.bikesCount ?? economyState.bicyclesCount;
  const activeVansCount =
    economyState.vans?.length ?? economyState.vansCount ?? economyState.deliveryVansCount ?? 0;
  const ownerActiveVehicle = economyState.activeVehicle ?? { type: 'bike' as const, index: 1 };

  const baseDepot = useMemo(
    () => buildBaseDepotSpec(activeWarehouseLevel, economyState.parkingSpots),
    [activeWarehouseLevel, economyState.parkingSpots]
  );

  const mapBuildings = useMemo(
    () => applyWarehouseTierToBuildings(PROCEDURAL_BUILDINGS, activeWarehouseLevel),
    [activeWarehouseLevel]
  );

  const activeTemporaryEffects = useMemo(
    () => getActiveTemporaryEffects(economyState, gameMinutes),
    [economyState, gameMinutes]
  );

  return (
    <main className="relative w-full h-[100dvh] overflow-hidden">
      <MapCanvas
        graph={INITIAL_ROAD_GRAPH}
        buildings={mapBuildings}
        baseDepot={baseDepot}
        bikesCount={activeBikesCount}
        vansCount={activeVansCount}
        activeVehicle={ownerActiveVehicle}
        showGrid={false}
        footprintOnly={false}
        showStreetNames={settings.showStreetNames}
        gameSpeed={effectiveSimSpeed}
        gameMinutesRef={exactGameMinutesRef}
        economyStateRef={economyStateRef}
        overviewMode={inStartPanorama || startScreenOpen}
        interactionBlocked={
          startScreenOpen ||
          inStartPanorama ||
          cameraTransition !== null ||
          ordersOpen ||
          skipTimeOpen ||
          companyOpen ||
          settingsOpen ||
          exitConfirmOpen ||
          monthlyReportRecord !== null ||
          randomEventOpen ||
          pendingQuickBoxSlotId !== null
        }
        sessionEpoch={sessionEpoch}
        maxFps={isMobileDevice ? settings.mobileMaxFps : settings.pcMaxFps}
        language={settings.language}
        quickBoxPlacementMode={quickBoxPlacementMode}
        onSelectQuickBoxSlot={handleSelectQuickBoxSlot}
        onFpsChange={setFps}
        onRendererModeChange={setRendererMode}
        onAtlasReady={handleAtlasReady}
        onMapReady={handleMapReady}
        onIntroFlyInComplete={handleIntroFlyInComplete}
        onOutroFlyOutComplete={handleOutroFlyOutComplete}
        onCourierAtBaseChange={handleCourierAtBaseChange}
        onCourierStatusChange={handleCourierStatusChange}
        onLoadFromWarehouse={handleLoadFromWarehouse}
        onPickupPackagesLoaded={handlePickupPackagesLoaded}
        onDeliverPackages={handleDeliverPackages}
        onReturnCargoToWarehouse={handleReturnCargoToWarehouse}
        onApplyVehicleWearBatch={handleApplyVehicleWearBatch}
        onCompleteVehicleRepair={handleCompleteVehicleRepair}
        onCompleteVehicleRefuel={handleCompleteVehicleRefuel}
        controllerRef={canvasControllerRef}
      />

      <Toolbar
        hudVisible={hudVisible && !quickBoxPlacementMode}
        language={settings.language}
        balance={economyState.balance}
        companySatisfaction={getMonthlySatisfaction(economyState)}
        gameMinutes={gameMinutes}
        gameSpeed={effectiveSimSpeed}
        isNightMode={isNightMode}
        ordersOpen={ordersOpen}
        companyOpen={companyOpen}
        settingsOpen={settingsOpen}
        unreadOffersCount={unreadOffersCount}
        activeRandomEvent={economyState.activeRandomEvent ?? null}
        randomEventOpen={randomEventOpen}
        activeTemporaryEffects={activeTemporaryEffects}
        fps={fps}
        rendererMode={rendererMode}
        showFpsCounter={settings.showFpsCounter}
        onChangeGameSpeed={handleChangeGameSpeed}
        onOpenSkipTime={handleOpenSkipTime}
        onOpenOrders={handleOpenOrders}
        onOpenCompany={handleOpenCompany}
        onOpenSettings={handleOpenSettingsFromGame}
        onOpenRandomEvent={handleOpenRandomEvent}
      />

      {ordersOpen && (
        <OrdersModal
          isOpen={ordersOpen}
          language={settings.language}
          economyState={economyState}
          gameMinutes={gameMinutes}
          taskAssignmentsByTaskId={taskAssignmentsByTaskId}
          onClose={handleCloseOrders}
          onMarkOffersSeen={handleMarkOffersSeen}
          onAcceptOffer={handleAcceptOffer}
          onRejectOffer={handleRejectOffer}
          onResignOrder={handleResignOrder}
          onMoveWeeklyTaskPriority={handleMoveWeeklyTaskPriority}
          onSortWeeklyTasksPriority={handleSortWeeklyTasksPriority}
        />
      )}

      {companyOpen && (
        <CompanyModal
          isOpen={companyOpen}
          language={settings.language}
          economyState={economyState}
          gameMinutes={gameMinutes}
          isOwnerAtBase={courierAtBaseBySlot[1] ?? true}
          courierAtBaseBySlot={courierAtBaseBySlot}
          onClose={handleCloseCompany}
          onUpgradeWarehouse={handleUpgradeWarehouse}
          onDevSetWarehouseTier={
            devWarehouseTierPreview ? handleDevSetWarehouseTier : undefined
          }
          onBuyParkingSpot={handleBuyParkingSpot}
          onBuyBicycle={handleBuyBicycle}
          onBuyScooter={handleBuyScooter}
          onBuyVan={handleBuyVan}
          onSellVehicle={handleSellVehicle}
          onRequestVehicleRepair={handleRequestVehicleRepair}
          onRequestVehicleRefuel={handleRequestVehicleRefuel}
          refuelingVehicleKeys={refuelingVehicleKeys}
          onSelectActiveVehicle={handleSelectActiveVehicle}
          onBuyEmployeeLicense={handleBuyEmployeeLicense}
          onHireCourier={handleHireCourier}
          onPromoteCourier={handlePromoteCourier}
          onFireCourier={handleFireCourier}
          onAssignCourierVehicle={handleAssignCourierVehicle}
          onBuyQuickBoxLicense={handleBuyQuickBoxLicense}
          onEnterQuickBoxPlacementMode={handleEnterQuickBoxPlacementMode}
          onBuyNextCargoLicense={handleBuyNextCargoLicense}
        />
      )}

      {/* HUD-less QuickBox Placement Mode: top-left Close button + centered Yes/No confirmation modal */}
      {quickBoxPlacementMode && (
        <>
          <div className="fixed left-3 top-3 z-40">
            <button
              type="button"
              onClick={handleExitQuickBoxPlacementMode}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#182030] hover:bg-slate-800 text-slate-100 border border-slate-600/90 shadow-lg text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            >
              <X className="w-4 h-4 text-slate-300 shrink-0" aria-hidden="true" />
              <span>{t(settings.language, 'company.quickBoxClosePlacementBtn')}</span>
            </button>
          </div>

          {pendingQuickBoxSlotId !== null && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75"
              role="dialog"
              aria-modal="true"
              aria-labelledby="quickbox-confirm-title"
              onClick={handleCancelQuickBoxConfirm}
            >
              <div
                className="w-full max-w-md rounded-2xl bg-[#182030] border border-amber-400/50 shadow-2xl overflow-hidden text-slate-100"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-700/80 bg-[#141b29]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Package className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                    <h2 id="quickbox-confirm-title" className="text-sm sm:text-base font-bold text-slate-100 truncate">
                      {t(settings.language, 'company.quickBoxConfirmTitle')}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelQuickBoxConfirm}
                    aria-label={t(settings.language, 'company.quickBoxClosePlacementBtn')}
                    className="p-1.5 rounded-lg text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="px-4 sm:px-5 py-4 text-xs sm:text-sm text-slate-200 leading-relaxed">
                  <p>
                    {t(settings.language, 'company.quickBoxConfirmDesc', {
                      amount: formatCurrencyUsd(QUICKBOX_BUILD_COST, false),
                    })}
                  </p>
                </div>

                <div className="px-4 sm:px-5 pb-4 pt-2 flex items-center justify-end gap-2 border-t border-slate-800/90">
                  <button
                    type="button"
                    onClick={handleCancelQuickBoxConfirm}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer touch-manipulation"
                  >
                    {t(settings.language, 'company.quickBoxConfirmNo')}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmBuildQuickBox}
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-bold transition-colors cursor-pointer touch-manipulation"
                  >
                    {t(settings.language, 'company.quickBoxConfirmYes')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {monthlyReportRecord && (
        <MonthlyReportModal
          record={monthlyReportRecord}
          language={settings.language}
          onClose={handleCloseMonthlyReport}
        />
      )}

      {randomEventOpen && (
        <RandomEventModal
          isOpen={randomEventOpen}
          language={settings.language}
          economyState={economyState}
          gameMinutes={gameMinutes}
          activeEvent={economyState.activeRandomEvent ?? null}
          resolution={randomEventResolution}
          onSelectChoice={handleSelectRandomEventChoice}
          onContinue={handleContinueRandomEvent}
          onMinimize={handleMinimizeRandomEvent}
        />
      )}

      {skipTimeOpen && (
        <SkipTimeModal
          isOpen={skipTimeOpen}
          language={settings.language}
          nextDayMorningMinutes={nextDayMorningMinutes}
          onClose={handleCloseSkipTime}
          onSkipDay={handleSkipOneDay}
        />
      )}

      {startScreenMounted && (
        <StartScreenModal
          isVisible={startScreenOpen}
          language={settings.language}
          slots={saveSlots}
          onStartNewGame={handleStartNewGame}
          onLoadGame={handleLoadGame}
          onDeleteSlot={handleDeleteSaveSlot}
          onOpenSettings={handleOpenSettingsFromStart}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          isOpen={settingsOpen}
          openedFrom={settingsOpenedFrom}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onRequestExitToMenu={
            settingsOpenedFrom === 'game' ? handleRequestExitToMenu : undefined
          }
          onClose={handleCloseSettings}
        />
      )}

      {/* Compact Save-Before-Exit Confirmation Dialog ("Karton i List Przewozowy") */}
      {exitConfirmOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-4 dt-modal-backdrop touch-none"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-confirm-heading"
          onClick={handleCancelExitToMenu}
          onWheel={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          <div
            className="w-[92vw] max-w-sm [@media(max-height:540px)]:max-w-xs rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Kraft Folder Header */}
            <div className="dt-kraft-header flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3 [@media(max-height:540px)]:px-3 [@media(max-height:540px)]:py-2">
              <h2
                id="exit-confirm-heading"
                className="dt-font-display uppercase text-base sm:text-xl [@media(max-height:540px)]:text-base font-extrabold tracking-wide text-[#231c16] leading-tight truncate"
              >
                {t(settings.language, 'exitConfirm.title')}
              </h2>

              <div className="flex items-center gap-2 shrink-0">
                <span className="dt-grommet" aria-hidden="true" />
                <button
                  type="button"
                  onClick={handleCancelExitToMenu}
                  aria-label={t(settings.language, 'exitConfirm.cancel')}
                  className="min-w-[30px] min-h-[30px] sm:min-w-[34px] sm:min-h-[34px] p-1.5 rounded-lg flex items-center justify-center shrink-0 dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Cream Waybill Card with Perforation & Action Buttons */}
            <div className="p-3 sm:p-4 [@media(max-height:540px)]:p-2.5 space-y-2.5 [@media(max-height:540px)]:space-y-2">
              <div className="dt-waybill-card py-2.5 pr-3 [@media(max-height:540px)]:py-2 [@media(max-height:540px)]:pr-2.5">
                <span className="dt-tape-strip" aria-hidden="true" />
                <p className="text-sm sm:text-base [@media(max-height:540px)]:text-xs text-[#231c16] leading-snug">
                  {t(settings.language, 'exitConfirm.question')}
                </p>
              </div>

              <div className="flex flex-col gap-2 [@media(max-height:540px)]:gap-1.5">
                <button
                  type="button"
                  onClick={handleConfirmSaveAndExit}
                  className="dt-font-display uppercase tracking-wide w-full py-2.5 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg dt-btn-accent text-sm sm:text-base [@media(max-height:540px)]:text-sm font-extrabold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
                >
                  {t(settings.language, 'exitConfirm.saveAndExit')}
                </button>

                <button
                  type="button"
                  onClick={handleConfirmExitWithoutSaving}
                  className="dt-font-display uppercase tracking-wide w-full py-2 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg dt-btn-danger-outline text-sm sm:text-base [@media(max-height:540px)]:text-xs font-extrabold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dc2626]"
                >
                  {t(settings.language, 'exitConfirm.exitWithoutSaving')}
                </button>

                <button
                  type="button"
                  onClick={handleCancelExitToMenu}
                  className="dt-font-display uppercase tracking-wide w-full py-2 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg dt-btn-paper text-sm sm:text-base [@media(max-height:540px)]:text-xs font-bold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
                >
                  {t(settings.language, 'exitConfirm.cancel')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <PWAInstallButton language={settings.language} />
    </main>
  );
}

export default App;
