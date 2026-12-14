import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Boxes,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Files,
  History,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  getMonthName,
  getWeekdayName,
  t,
  translateOrderText,
} from '../i18n/translations';
import type {
  ActiveOrder,
  CargoCategory,
  OrderEconomyState,
  OrderOffer,
  WeeklyScheduleTask,
  WeeklyTaskSortMode,
} from '../types/orders';
import {
  DAYS_PER_WEEK,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  getCalendarDateFromGameDay,
  getGameClockDisplay,
} from '../utils/gameClock';
import {
  INITIAL_ORDER_SATISFACTION,
  WAREHOUSE_TIERS,
  calculateMonthlyCompanyCosts,
  clampSatisfaction,
  computeShortTermOrderLiveSatisfaction,
  countUnreadOffers,
  formatCurrencyUsd,
  getCargoCategoryConfig,
  getLongTermContractTotalPackages,
  getScheduledTasksForWeekday,
  resolveArchivedOrderConclusionKind,
  roundCurrency,
} from '../utils/orderEconomy';
import type { SupportedLanguage } from '../utils/settingsSystem';

type OrdersTabId = 'offers' | 'special' | 'active' | 'schedule' | 'history';

function getOrderCargoBadgeClass(category: CargoCategory): string {
  switch (category) {
    case 'clothing':
      return 'bg-[#dbeafe] border-[#2563eb]/50 text-[#1d4ed8]';
    case 'furniture':
      return 'bg-[#fef3c7] border-[#b45309]/50 text-[#92400e]';
    case 'electronics':
      return 'bg-[#e0e7ff] border-[#4338ca]/50 text-[#3730a3]';
    case 'medical':
      return 'bg-[#dcfce7] border-[#15803d]/50 text-[#166534]';
    case 'luxury':
      return 'bg-[#fae8ff] border-[#a21caf]/50 text-[#86198f]';
    default:
      return 'bg-[#ede2ce] border-[#9a8368] text-[#5c4e3f]';
  }
}

const PaperclipPin: React.FC<{ className?: string }> = ({ className = 'w-3 h-3' }) => (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`dt-paperclip ${className}`}
    aria-hidden="true"
  >
    <path d="M11.2 4.3 5.8 9.7a1.7 1.7 0 1 0 2.4 2.4l5.4-5.4a3.1 3.1 0 0 0-4.4-4.4L3.6 7.9a4.5 4.5 0 0 0 6.4 6.4l4.4-4.4" />
  </svg>
);

const CargoCategoryBadge: React.FC<{
  category?: CargoCategory;
  language: SupportedLanguage;
}> = ({ category, language }) => {
  const cfg = getCargoCategoryConfig(category);
  const shortLabel = t(language, `cargo.${cfg.id}.short`);
  const badgeText = cfg.bonusPct > 0 ? `${shortLabel} +${cfg.bonusPct}%` : shortLabel;
  return (
    <span
      className={`dt-font-hand dt-tilt-r px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded border text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold whitespace-nowrap shrink-0 leading-tight ${getOrderCargoBadgeClass(cfg.id)}`}
    >
      {badgeText}
    </span>
  );
};

interface OrdersModalProps {
  isOpen: boolean;
  language: SupportedLanguage;
  economyState: OrderEconomyState;
  gameMinutes: number;
  taskAssignmentsByTaskId?: Readonly<Record<string, readonly number[]>>;
  onClose: () => void;
  onMarkOffersSeen: () => void;
  onAcceptOffer: (offerId: string) => void;
  onRejectOffer: (offerId: string) => void;
  onResignOrder?: (orderId: string) => void;
  onMoveWeeklyTaskPriority: (
    weekdayIndex: number,
    taskId: string,
    direction: 'up' | 'down'
  ) => void;
  onSortWeeklyTasksPriority: (weekdayIndex: number, sortMode: WeeklyTaskSortMode) => void;
}

function formatDurationLabel(offer: OrderOffer, lang: SupportedLanguage): string {
  if (offer.kind === 'long_term') {
    return t(lang, 'orders.durationMonths', { months: offer.durationMonths });
  }
  return offer.durationDays === 1
    ? t(lang, 'orders.durationDaysOne')
    : t(lang, 'orders.durationDaysMany', { days: offer.durationDays });
}

function formatLocalizedPackages(count: number, lang: SupportedLanguage): string {
  const abs = Math.abs(count);
  if (lang === 'en') {
    return abs === 1 ? `${count} package` : `${count} packages`;
  }
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (abs === 1) return `${count} paczkę`;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) {
    return `${count} paczki`;
  }
  return `${count} paczek`;
}

function formatWeekdaysList(weekdays: readonly number[], lang: SupportedLanguage): string {
  return weekdays
    .map((wd) => getWeekdayName(lang, wd, true))
    .filter(Boolean)
    .join(', ');
}

function formatTimeRemaining(
  targetMinutes: number,
  currentMinutes: number,
  lang: SupportedLanguage
): string {
  const diffMin = Math.max(0, Math.floor(targetMinutes - currentMinutes));
  if (diffMin <= 0) return t(lang, 'orders.expiresNow');

  const totalHours = Math.floor(diffMin / MINUTES_PER_HOUR);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;

  if (days >= 30) {
    const months = Math.floor(days / 30);
    const remDays = days % 30;
    if (remDays === 0) return t(lang, 'orders.timeMonthsOnly', { months });
    const dayWord =
      remDays === 1 ? t(lang, 'orders.daySingular') : t(lang, 'orders.dayPlural');
    return t(lang, 'orders.timeMonthsDays', { months, days: remDays, dayWord });
  }
  if (days >= 1) {
    const dayWord =
      days === 1 ? t(lang, 'orders.daySingular') : t(lang, 'orders.dayPlural');
    return hours > 0
      ? t(lang, 'orders.timeDaysHours', { days, dayWord, hours })
      : t(lang, 'orders.timeDaysOnly', { days, dayWord });
  }
  if (totalHours >= 1) {
    return t(lang, 'orders.timeHoursOnly', { hours: totalHours });
  }
  return t(lang, 'orders.timeMinutesOnly', { minutes: diffMin });
}

function formatSatisfactionValue(value: number): string {
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function getSatisfactionVisuals(
  satisfaction: number,
  lang: SupportedLanguage
): {
  textClass: string;
  barClass: string;
  label: string;
} {
  if (satisfaction >= 75) {
    return {
      textClass: 'text-[#15803d]',
      barClass: 'dt-progress-fill-green',
      label: t(lang, 'orders.satHigh'),
    };
  }
  if (satisfaction >= 45) {
    return {
      textClass: 'text-[#b45309]',
      barClass: 'dt-progress-fill-amber',
      label: t(lang, 'orders.satMedium'),
    };
  }
  if (satisfaction >= 20) {
    return {
      textClass: 'text-[#c2410c]',
      barClass: 'dt-progress-fill-orange',
      label: t(lang, 'orders.satRisk'),
    };
  }
  return {
    textClass: 'text-[#b91c1c]',
    barClass: 'dt-progress-fill-red',
    label: t(lang, 'orders.satCritical'),
  };
}

export const OrdersModal: React.FC<OrdersModalProps> = ({
  isOpen,
  language,
  economyState,
  gameMinutes,
  taskAssignmentsByTaskId,
  onClose,
  onMarkOffersSeen,
  onAcceptOffer,
  onRejectOffer,
  onResignOrder,
  onMoveWeeklyTaskPriority,
  onSortWeeklyTasksPriority,
}) => {
  const [activeTab, setActiveTab] = useState<OrdersTabId>('offers');
  const [sortMenuOpen, setSortMenuOpen] = useState<boolean>(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  const clock = useMemo(() => getGameClockDisplay(gameMinutes), [gameMinutes]);
  /** `null` = pinned to "Today" (leftmost tile); positive number = pinned to a specific future `targetGameDay` */
  const [selectedScheduleGameDay, setSelectedScheduleGameDay] = useState<number | null>(null);

  const unreadOffersCount = useMemo(() => countUnreadOffers(economyState), [economyState]);
  const [locallySeenOfferKeys, setLocallySeenOfferKeys] = useState<Record<string, true>>({});

  const regularOffers = useMemo(
    () =>
      economyState.pendingOffers.filter(
        (offer) => !(offer.kind === 'short_term' && Boolean(offer.isSpecial))
      ),
    [economyState.pendingOffers]
  );
  const specialOffers = useMemo(
    () =>
      economyState.pendingOffers.filter(
        (offer) => offer.kind === 'short_term' && Boolean(offer.isSpecial)
      ),
    [economyState.pendingOffers]
  );
  const sortedArchivedOrders = useMemo(() => {
    const raw = Array.isArray(economyState.archivedOrders) ? economyState.archivedOrders : [];
    if (raw.length <= 1) return raw;
    return [...raw].sort((a, b) => {
      const timeA =
        typeof a.concludedAtMinutes === 'number' && Number.isFinite(a.concludedAtMinutes)
          ? a.concludedAtMinutes
          : typeof a.concludedAtGameDay === 'number' && Number.isFinite(a.concludedAtGameDay)
            ? (a.concludedAtGameDay - 1) * MINUTES_PER_DAY
            : a.endMinutes ?? 0;
      const timeB =
        typeof b.concludedAtMinutes === 'number' && Number.isFinite(b.concludedAtMinutes)
          ? b.concludedAtMinutes
          : typeof b.concludedAtGameDay === 'number' && Number.isFinite(b.concludedAtGameDay)
            ? (b.concludedAtGameDay - 1) * MINUTES_PER_DAY
            : b.endMinutes ?? 0;
      return timeB - timeA;
    });
  }, [economyState.archivedOrders]);

  const getOfferSeenKey = (offer: OrderOffer) =>
    `${offer.id}:${offer.orderNumber}:${offer.createdAtGameDay}`;

  const unreadRegularCount = useMemo(
    () =>
      regularOffers.reduce(
        (sum, offer) =>
          sum + (!offer.isSeen && !locallySeenOfferKeys[getOfferSeenKey(offer)] ? 1 : 0),
        0
      ),
    [regularOffers, locallySeenOfferKeys]
  );
  const unreadSpecialCount = useMemo(
    () =>
      specialOffers.reduce(
        (sum, offer) =>
          sum + (!offer.isSeen && !locallySeenOfferKeys[getOfferSeenKey(offer)] ? 1 : 0),
        0
      ),
    [specialOffers, locallySeenOfferKeys]
  );

  // Default Weekly Plan selector to today whenever the modal opens
  useEffect(() => {
    if (isOpen) {
      setSelectedScheduleGameDay(null);
      setSortMenuOpen(false);
    }
  }, [isOpen]);

  // If a previously selected future day has now become today (crossed 00:00), snap cleanly to pinned "Today" mode
  useEffect(() => {
    if (selectedScheduleGameDay !== null && selectedScheduleGameDay <= clock.gameDay) {
      setSelectedScheduleGameDay(null);
    }
  }, [selectedScheduleGameDay, clock.gameDay]);

  // Close sort menu when switching tabs or selected day
  useEffect(() => {
    setSortMenuOpen(false);
  }, [activeTab, selectedScheduleGameDay]);

  // Close sort menu on outside pointer press
  useEffect(() => {
    if (!sortMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [sortMenuOpen]);

  // Clear local per-tab seen cache once all economy offers are marked seen
  useEffect(() => {
    if (unreadOffersCount === 0 && Object.keys(locallySeenOfferKeys).length > 0) {
      setLocallySeenOfferKeys({});
    }
  }, [unreadOffersCount, locallySeenOfferKeys]);

  // Mark offers on the currently viewed tab ("New Offers" or "Special") as seen;
  // propagate to economy state once both tabs' unread offers have been viewed.
  useEffect(() => {
    if (!isOpen) return;
    if (activeTab !== 'offers' && activeTab !== 'special') return;

    const visibleOffers = activeTab === 'offers' ? regularOffers : specialOffers;
    const newlyViewedKeys: string[] = [];
    for (const offer of visibleOffers) {
      const key = getOfferSeenKey(offer);
      if (!offer.isSeen && !locallySeenOfferKeys[key]) {
        newlyViewedKeys.push(key);
      }
    }

    const nextSeenMap: Record<string, true> =
      newlyViewedKeys.length > 0
        ? {
            ...locallySeenOfferKeys,
            ...Object.fromEntries(newlyViewedKeys.map((k) => [k, true as const])),
          }
        : locallySeenOfferKeys;

    if (newlyViewedKeys.length > 0) {
      setLocallySeenOfferKeys(nextSeenMap);
    }

    if (unreadOffersCount > 0) {
      const anyRemainingUnread = economyState.pendingOffers.some(
        (offer) => !offer.isSeen && !nextSeenMap[getOfferSeenKey(offer)]
      );
      if (!anyRemainingUnread) {
        onMarkOffersSeen();
      }
    }
  }, [
    isOpen,
    activeTab,
    regularOffers,
    specialOffers,
    economyState.pendingOffers,
    locallySeenOfferKeys,
    unreadOffersCount,
    onMarkOffersSeen,
  ]);

  // Close sort menu first, or modal on Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (sortMenuOpen) {
          setSortMenuOpen(false);
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, sortMenuOpen, onClose]);

  const weeklyColumns = useMemo(() => {
    return Array.from({ length: DAYS_PER_WEEK }, (_, dayOffset) => {
      const targetGameDay = clock.gameDay + dayOffset;
      const date = getCalendarDateFromGameDay(targetGameDay);
      const weekdayIndex = date.dayIndex;
      const isToday = dayOffset === 0;
      const rawTasks = getScheduledTasksForWeekday(
        economyState,
        weekdayIndex,
        clock.gameDay,
        targetGameDay
      );
      const tasks: WeeklyScheduleTask[] = isToday
        ? rawTasks.map((task) => {
          const byTaskId = taskAssignmentsByTaskId?.[task.taskId] ?? [];
          const byOrderId =
            task.orderId !== task.taskId ? (taskAssignmentsByTaskId?.[task.orderId] ?? []) : [];
          const merged = Array.from(new Set([...byTaskId, ...byOrderId])).sort((a, b) => a - b);
          return merged.length > 0
            ? { ...task, assignedCourierId: merged[0], assignedCourierIds: merged }
            : task;
        })
        : rawTasks;
      return {
        targetGameDay,
        weekdayIndex,
        weekdayName: getWeekdayName(language, weekdayIndex, false),
        weekdayShort: getWeekdayName(language, weekdayIndex, true),
        dateLabel: `${date.dayOfMonth} ${getMonthName(language, date.monthIndex, true)}`,
        isToday,
        tasks,
      };
    });
  }, [economyState, clock.gameDay, taskAssignmentsByTaskId, language]);

  const selectedDay =
    selectedScheduleGameDay === null || selectedScheduleGameDay <= clock.gameDay
      ? weeklyColumns[0]
      : weeklyColumns.find((day) => day.targetGameDay === selectedScheduleGameDay) ??
        weeklyColumns[0];

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="orders-modal-heading"
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className="w-[96vw] max-w-5xl h-[min(86vh,680px)] max-h-[86vh] [@media(max-height:540px)]:w-[97vw] [@media(max-height:540px)]:h-[95vh] [@media(max-height:540px)]:max-h-[95vh] [@media(min-width:1024px)_and_(min-height:541px)]:w-[90vw] [@media(min-width:1024px)_and_(min-height:541px)]:max-w-[1160px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[min(90vh,860px)] [@media(min-width:1024px)_and_(min-height:541px)]:max-h-[90vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Handcrafted Kraft Folder Header with Metallic Grommet */}
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 dt-kraft-header">
          <div className="flex items-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 min-w-0">
            <div className="w-6 h-6 [@media(min-width:1024px)_and_(min-height:541px)]:w-8 [@media(min-width:1024px)_and_(min-height:541px)]:h-8 rounded-lg bg-[#fcf8ef] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.38)]">
              <Files
                className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0"
                aria-hidden="true"
              />
            </div>
            <h2
              id="orders-modal-heading"
              className="dt-font-display uppercase text-base [@media(min-width:1024px)_and_(min-height:541px)]:text-2xl font-extrabold text-[#231c16] leading-none truncate"
            >
              {t(language, 'hud.orders')}
            </h2>
          </div>

          <div className="flex items-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 shrink-0">
            <span className="dt-grommet hidden sm:inline-block" aria-hidden="true" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t(language, 'orders.closeAria')}
              className="min-w-[26px] min-h-[26px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[38px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[38px] p-1 [@media(min-width:1024px)_and_(min-height:541px)]:p-1.5 rounded-lg flex items-center justify-center shrink-0 dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <X className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Trapezoidal Manila Folder Tabs Bar */}
        <div className="px-2 pt-1.5 pb-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pb-0 dt-folder-tabs-bar">
          <div
            className="flex items-end gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 overflow-x-auto overscroll-x-contain"
            role="tablist"
            aria-label={t(language, 'orders.tabsAria')}
          >
            <button
              id="tab-offers"
              type="button"
              role="tab"
              aria-selected={activeTab === 'offers'}
              aria-controls="panel-offers"
              onClick={() => setActiveTab('offers')}
              className={`relative px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'offers'
                ? 'dt-folder-tab-active font-extrabold'
                : 'dt-folder-tab font-bold'
                }`}
            >
              <Files className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'orders.tabOffers')}</span>
              <span
                className={`dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${activeTab === 'offers' ? 'text-[#9a3412]' : 'text-[#5c4e3f]'
                  }`}
              >
                ({regularOffers.length})
              </span>
              {activeTab !== 'offers' && unreadRegularCount > 0 && (
                <span
                  aria-label={t(language, 'orders.unreadCountAria', { count: unreadRegularCount })}
                  className="ml-0.5 min-w-[15px] h-4 [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[20px] [@media(min-width:1024px)_and_(min-height:541px)]:h-5 px-1 rounded-full dt-wax-badge text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold dt-font-mono inline-flex items-center justify-center"
                >
                  {unreadRegularCount}
                </span>
              )}
            </button>

            <button
              id="tab-special"
              type="button"
              role="tab"
              aria-selected={activeTab === 'special'}
              aria-controls="panel-special"
              onClick={() => setActiveTab('special')}
              className={`relative px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7e22ce] ${activeTab === 'special'
                ? 'dt-folder-tab-special-active font-extrabold'
                : specialOffers.length > 0
                  ? 'dt-folder-tab-special-idle font-bold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Sparkles
                className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 text-[#6d28d9]"
                aria-hidden="true"
              />
              <span>{t(language, 'orders.tabSpecial')}</span>
              <span
                className={`dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${activeTab === 'special' || specialOffers.length > 0 ? 'text-[#6d28d9]' : 'text-[#5c4e3f]'
                  }`}
              >
                ({specialOffers.length})
              </span>
              {activeTab !== 'special' && unreadSpecialCount > 0 && (
                <span
                  aria-label={t(language, 'orders.unreadCountAria', { count: unreadSpecialCount })}
                  className="ml-0.5 inline-flex items-center gap-1"
                >
                  <span className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 rounded-full dt-wax-badge shrink-0" />
                </span>
              )}
            </button>

            <button
              id="tab-active"
              type="button"
              role="tab"
              aria-selected={activeTab === 'active'}
              aria-controls="panel-active"
              onClick={() => setActiveTab('active')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'active'
                ? 'dt-folder-tab-active font-extrabold'
                : 'dt-folder-tab font-bold'
                }`}
            >
              <ClipboardList className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'orders.tabActive')}</span>
              <span
                className={`dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${activeTab === 'active' ? 'text-[#9a3412]' : 'text-[#5c4e3f]'
                  }`}
              >
                ({economyState.activeOrders.length})
              </span>
            </button>

            <button
              id="tab-schedule"
              type="button"
              role="tab"
              aria-selected={activeTab === 'schedule'}
              aria-controls="panel-schedule"
              onClick={() => setActiveTab('schedule')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'schedule'
                ? 'dt-folder-tab-active font-extrabold'
                : 'dt-folder-tab font-bold'
                }`}
            >
              <CalendarDays className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'orders.tabSchedule')}</span>
            </button>

            <button
              id="tab-history"
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              aria-controls="panel-history"
              onClick={() => setActiveTab('history')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'history'
                ? 'dt-folder-tab-active font-extrabold'
                : 'dt-folder-tab font-bold'
                }`}
            >
              <History className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'orders.tabHistory')}</span>
              <span
                className={`dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${activeTab === 'history' ? 'text-[#9a3412]' : 'text-[#5c4e3f]'
                  }`}
              >
                ({sortedArchivedOrders.length})
              </span>
            </button>
          </div>
        </div>

        {/* Stacked paper edge peeking beneath active folder tab */}
        <div className="dt-folder-stack" aria-hidden="true" />

        {/* Scrollable Tab Content Area */}
        <div
          className="flex-1 overflow-y-auto overscroll-contain p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5"
          onWheel={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          {/* TAB 1: NEW OFFERS (STANDARD) */}
          {activeTab === 'offers' && (
            <div id="panel-offers" role="tabpanel" aria-labelledby="tab-offers">
              {regularOffers.length === 0 ? (
                <div className="py-6 [@media(min-width:1024px)_and_(min-height:541px)]:py-10 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-center dt-paper-card">
                  <span className="dt-tape-top" aria-hidden="true" />
                  <p className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16]">
                    {t(language, 'orders.offersEmptyTitle')}
                  </p>
                  <p className="mt-1 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#5c4e3f]">
                    {t(language, 'orders.offersEmptyDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[540px]:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 pt-1">
                  {regularOffers.map((offer) => (
                    <OfferCard
                      key={offer.id}
                      offer={offer}
                      language={language}
                      gameMinutes={gameMinutes}
                      warehouseCapacity={economyState.warehouseCapacity}
                      onAccept={onAcceptOffer}
                      onReject={onRejectOffer}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SPECIAL OFFERS */}
          {activeTab === 'special' && (
            <div id="panel-special" role="tabpanel" aria-labelledby="tab-special">
              {specialOffers.length === 0 ? (
                <div className="py-6 [@media(min-width:1024px)_and_(min-height:541px)]:py-10 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-center dt-paper-card border-[#7e22ce]/55">
                  <span className="dt-tape-top" aria-hidden="true" />
                  <p className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16]">
                    {t(language, 'orders.specialEmptyTitle')}
                  </p>
                  <p className="mt-1 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#5c4e3f]">
                    {t(language, 'orders.specialEmptyDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[540px]:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 pt-1">
                  {specialOffers.map((offer) => (
                    <OfferCard
                      key={offer.id}
                      offer={offer}
                      language={language}
                      gameMinutes={gameMinutes}
                      warehouseCapacity={economyState.warehouseCapacity}
                      onAccept={onAcceptOffer}
                      onReject={onRejectOffer}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: ACTIVE ORDERS */}
          {activeTab === 'active' && (
            <div id="panel-active" role="tabpanel" aria-labelledby="tab-active">
              {economyState.activeOrders.length === 0 ? (
                <div className="py-6 [@media(min-width:1024px)_and_(min-height:541px)]:py-10 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-center dt-paper-card">
                  <span className="dt-tape-top" aria-hidden="true" />
                  <p className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16]">
                    {t(language, 'orders.activeEmptyTitle')}
                  </p>
                  <p className="mt-1 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#5c4e3f]">
                    {t(language, 'orders.activeEmptyDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[540px]:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 pt-1">
                  {economyState.activeOrders.map((order) => (
                    <ActiveOrderCard
                      key={order.id}
                      order={order}
                      language={language}
                      gameMinutes={gameMinutes}
                      storedInWarehouse={economyState.warehouseInventory[order.id] ?? 0}
                      onResignOrder={onResignOrder}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: WEEKLY PLAN */}
          {activeTab === 'schedule' && selectedDay && (
            <div id="panel-schedule" role="tabpanel" aria-labelledby="tab-schedule" className="space-y-2 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3 pt-1">
              {/* Tier 1: 7 Calendar-Card Day-Selector Tiles */}
              <div
                className="grid grid-cols-7 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2"
                role="group"
                aria-label={t(language, 'orders.weekdayGroupAria')}
              >
                {weeklyColumns.map((day) => {
                  const isSelected = day.targetGameDay === selectedDay.targetGameDay;
                  return (
                    <button
                      key={day.targetGameDay}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        setSelectedScheduleGameDay(day.isToday ? null : day.targetGameDay)
                      }
                      className={`relative min-w-0 rounded-lg border-[1.5px] p-1 [@media(min-width:1024px)_and_(min-height:541px)]:p-2.5 text-left flex flex-col justify-between gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${isSelected
                        ? 'bg-[#fcf8ef] border-[#ea580c] shadow-[0_2.5px_0_#9a3412]'
                        : day.isToday
                          ? 'bg-[#f6eddc] border-[#c2410c]/75 hover:border-[#ea580c]'
                          : 'bg-[#efe3cd] border-[#bfa98b] hover:border-[#8c7051]'
                        }`}
                    >
                      {isSelected && <span className="dt-tape-top" aria-hidden="true" />}
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-baseline gap-1 min-w-0 truncate">
                          <span
                            className={`dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 ${isSelected || day.isToday ? 'text-[#9a3412]' : 'text-[#231c16]'
                              }`}
                          >
                            {day.weekdayShort}
                          </span>
                          <span
                            className={`text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs dt-font-mono truncate ${isSelected ? 'text-[#5c4e3f]' : 'text-[#766654]'
                              }`}
                          >
                            {day.dateLabel}
                          </span>
                        </div>
                        {day.isToday && (
                          <span className="hidden md:inline dt-font-hand dt-tilt-r px-1.5 py-0.5 rounded bg-[#ea580c]/15 border border-[#c2410c]/50 text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#9a3412] shrink-0 leading-none">
                            {t(language, 'orders.todayBadge')}
                          </span>
                        )}
                      </div>

                      <span
                        className={`text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs dt-font-mono font-semibold leading-none ${day.tasks.length > 0
                          ? isSelected
                            ? 'text-[#9a3412]'
                            : 'text-[#5c4e3f]'
                          : 'text-[#8a7965]'
                          }`}
                      >
                        {t(language, 'orders.tasksCountShort', { count: day.tasks.length })}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Tier 2: Compact Single-Row Task List */}
              <section
                aria-label={t(language, 'orders.scheduleDayAria', {
                  weekday: selectedDay.weekdayName,
                  date: selectedDay.dateLabel,
                })}
                className="rounded-lg dt-kraft-inner p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-3 min-h-[160px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[260px]"
              >
                <div className="flex items-center justify-between gap-2 px-1 pb-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pb-2 mb-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:mb-2.5 border-b border-dashed border-[#a98d68]">
                  <div className="flex items-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 min-w-0">
                    <span className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-xl font-extrabold text-[#231c16] truncate leading-none">
                      {selectedDay.weekdayName}
                    </span>
                    <span className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] dt-font-mono font-semibold shrink-0">
                      {selectedDay.dateLabel}
                    </span>
                    <span className="px-1.5 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded bg-[#fcf8ef] border border-[#bfa98b] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] dt-font-mono font-bold shrink-0">
                      {t(language, 'orders.tasksCountShort', { count: selectedDay.tasks.length })}
                    </span>
                  </div>

                  <div ref={sortMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      disabled={selectedDay.tasks.length === 0}
                      aria-haspopup="menu"
                      aria-expanded={sortMenuOpen}
                      aria-label={t(language, 'orders.sortAria', {
                        weekday: selectedDay.weekdayName,
                      })}
                      onClick={() => setSortMenuOpen((prev) => !prev)}
                      className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${selectedDay.tasks.length === 0
                        ? 'dt-btn-disabled'
                        : sortMenuOpen
                          ? 'dt-btn-accent cursor-pointer'
                          : 'dt-btn-paper cursor-pointer'
                        }`}
                    >
                      <ArrowUpDown className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
                      <span>{t(language, 'orders.sortBtn')}</span>
                      <ChevronDown
                        className={`w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 transition-transform duration-150 ${sortMenuOpen ? 'rotate-180' : ''
                          }`}
                        aria-hidden="true"
                      />
                    </button>

                    {sortMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full mt-1 z-30 w-48 [@media(min-width:1024px)_and_(min-height:541px)]:w-64 rounded-lg bg-[#fbf6ec] border-[1.5px] border-[#7a6650] shadow-lg py-1 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#231c16]"
                      >
                        <div className="px-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 py-1 text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold uppercase tracking-wider text-[#766654]">
                          {t(language, 'orders.sortGroupType')}
                        </div>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSortWeeklyTasksPriority(selectedDay.weekdayIndex, 'short_term_first');
                            setSortMenuOpen(false);
                          }}
                          className="w-full text-left px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[#231c16] hover:bg-[#efe4cf] hover:text-[#9a3412] font-medium transition-colors cursor-pointer touch-manipulation"
                        >
                          {t(language, 'orders.sortShortTermFirst')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSortWeeklyTasksPriority(selectedDay.weekdayIndex, 'long_term_first');
                            setSortMenuOpen(false);
                          }}
                          className="w-full text-left px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[#231c16] hover:bg-[#efe4cf] hover:text-[#9a3412] font-medium transition-colors cursor-pointer touch-manipulation"
                        >
                          {t(language, 'orders.sortLongTermFirst')}
                        </button>

                        <div className="my-1 border-t border-dashed border-[#c9b496]" />

                        <div className="px-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 py-1 text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold uppercase tracking-wider text-[#766654]">
                          {t(language, 'orders.sortGroupPackages')}
                        </div>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSortWeeklyTasksPriority(selectedDay.weekdayIndex, 'packages_desc');
                            setSortMenuOpen(false);
                          }}
                          className="w-full text-left px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[#231c16] hover:bg-[#efe4cf] hover:text-[#9a3412] font-medium transition-colors cursor-pointer touch-manipulation"
                        >
                          {t(language, 'orders.sortPackagesDesc')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSortWeeklyTasksPriority(selectedDay.weekdayIndex, 'packages_asc');
                            setSortMenuOpen(false);
                          }}
                          className="w-full text-left px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[#231c16] hover:bg-[#efe4cf] hover:text-[#9a3412] font-medium transition-colors cursor-pointer touch-manipulation"
                        >
                          {t(language, 'orders.sortPackagesAsc')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {selectedDay.tasks.length === 0 ? (
                  <div className="py-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-8 px-3 text-center dt-paper-card">
                    <p className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold text-[#231c16]">
                      {t(language, 'orders.scheduleEmptyTitle')}
                    </p>
                    <p className="mt-0.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f]">
                      {t(language, 'orders.scheduleEmptyDesc')}
                    </p>
                  </div>
                ) : (
                  <ol className="flex flex-col gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5">
                    {selectedDay.tasks.map((task, idx) => {
                      const isFirst = idx === 0;
                      const isLast = idx === selectedDay.tasks.length - 1;

                      if (task.taskType === 'repair' && task.repairVehicle) {
                        const durabilityPct = Math.round(task.repairDurability ?? 0);
                        const repairTitle =
                          task.repairVehicle.type === 'van'
                            ? t(language, 'orders.repairVanTitle', {
                              index: task.repairVehicle.index,
                              durability: durabilityPct,
                            })
                            : task.repairVehicle.type === 'scooter'
                              ? t(language, 'orders.repairScooterTitle', {
                                index: task.repairVehicle.index,
                                durability: durabilityPct,
                              })
                              : t(language, 'orders.repairBikeTitle', {
                                index: task.repairVehicle.index,
                                durability: durabilityPct,
                              });
                        const mechanicLocation = t(language, 'orders.repairMechanicLocation');

                        return (
                          <li
                            key={`${selectedDay.weekdayIndex}-${task.taskId}`}
                            className="dt-paper-card border-l-[3px] border-l-[#d97706] py-1 px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm min-w-0"
                          >
                            <Wrench
                              className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#b45309] shrink-0"
                              aria-hidden="true"
                            />
                            <p
                              className="flex-1 min-w-0 truncate text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm leading-tight text-[#231c16]"
                            >
                              <span className="font-bold text-[#9a3412] font-mono-nums">
                                {repairTitle}
                              </span>
                              <span className="text-[#5c4e3f]"> ({mechanicLocation})</span>
                            </p>

                            {(() => {
                              const assignedIds =
                                task.assignedCourierIds && task.assignedCourierIds.length > 0
                                  ? task.assignedCourierIds
                                  : task.assignedCourierId !== undefined
                                    ? [task.assignedCourierId]
                                    : [];
                              if (assignedIds.length > 0) {
                                return (
                                  <div className="flex items-center gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1 shrink-0">
                                    {assignedIds.map((courierId) => (
                                      <span
                                        key={courierId}
                                        className={`inline-flex items-center gap-0.5 dt-font-hand px-1.5 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] font-bold border whitespace-nowrap shrink-0 leading-none ${courierId === 1
                                          ? 'bg-[#fef3c7] text-[#92400e] border-[#d97706]/65 dt-tilt-xs'
                                          : 'bg-[#f3e8ff] text-[#6d28d9] border-[#7e22ce]/55 dt-tilt-r'
                                          }`}
                                      >
                                        <PaperclipPin className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 opacity-75" />
                                        <span>
                                          {courierId === 1
                                            ? t(language, 'orders.ownerBadge')
                                            : t(language, 'orders.courierBadge', {
                                              slot: courierId,
                                            })}
                                        </span>
                                      </span>
                                    ))}
                                  </div>
                                );
                              }
                              if (task.repairWaitingForCourier) {
                                return (
                                  <span
                                    className="dt-font-hand px-1.5 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] font-semibold border whitespace-nowrap shrink-0 leading-none bg-[#fef3c7] text-[#92400e] border-[#d97706]/55"
                                  >
                                    {t(language, 'orders.repairWaitingCourierShort')}
                                  </span>
                                );
                              }
                              return null;
                            })()}

                            <div className="flex items-center gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={isFirst}
                                onClick={() =>
                                  onMoveWeeklyTaskPriority(
                                    selectedDay.weekdayIndex,
                                    task.taskId,
                                    'up'
                                  )
                                }
                                aria-label={t(language, 'orders.repairMoveUpAria', {
                                  weekday: selectedDay.weekdayName,
                                  title: repairTitle,
                                })}
                                className={`w-5 h-5 [@media(min-width:1024px)_and_(min-height:541px)]:w-7 [@media(min-width:1024px)_and_(min-height:541px)]:h-7 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold flex items-center justify-center touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${isFirst
                                  ? 'dt-btn-disabled'
                                  : 'dt-btn-paper cursor-pointer'
                                  }`}
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                disabled={isLast}
                                onClick={() =>
                                  onMoveWeeklyTaskPriority(
                                    selectedDay.weekdayIndex,
                                    task.taskId,
                                    'down'
                                  )
                                }
                                aria-label={t(language, 'orders.repairMoveDownAria', {
                                  weekday: selectedDay.weekdayName,
                                  title: repairTitle,
                                })}
                                className={`w-5 h-5 [@media(min-width:1024px)_and_(min-height:541px)]:w-7 [@media(min-width:1024px)_and_(min-height:541px)]:h-7 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold flex items-center justify-center touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${isLast
                                  ? 'dt-btn-disabled'
                                  : 'dt-btn-paper cursor-pointer'
                                  }`}
                              >
                                ▼
                              </button>
                            </div>
                          </li>
                        );
                      }

                      const totalPkgs = Math.max(0, task.totalPackages);
                      const pickedUp = Math.max(0, Math.min(totalPkgs, task.pickedUpCount));
                      const delivered = Math.max(0, Math.min(totalPkgs, task.deliveredCount));
                      const allPickedUp = totalPkgs > 0 && pickedUp >= totalPkgs;
                      const isExpiring = Boolean(task.isExpiringOnDay) && delivered < totalPkgs;
                      const expiringTooltip = task.isDeliveryWindowDeadline
                        ? t(language, 'orders.expiringDeliveryWindowTooltip')
                        : t(language, 'orders.expiringLastDayTooltip');
                      const translatedClient = translateOrderText(language, task.clientName);
                      const translatedAddress = translateOrderText(language, task.pickupAddress);
                      const isSpecialTask = Boolean(task.isSpecial);
                      const isLongTermTask = !isSpecialTask && task.kind === 'long_term';
                      const scheduleTypeBadge = isSpecialTask
                        ? t(language, 'orders.scheduleTypeSpecialBadge')
                        : isLongTermTask
                          ? t(language, 'orders.scheduleTypeLongBadge')
                          : t(language, 'orders.scheduleTypeShortBadge');
                      const scheduleTypeFull = isSpecialTask
                        ? t(language, 'orders.scheduleTypeSpecialFull')
                        : isLongTermTask
                          ? t(language, 'orders.scheduleTypeLongFull')
                          : t(language, 'orders.scheduleTypeShortFull');
                      const scheduleTypeClass = isSpecialTask
                        ? 'dt-stamp-inline dt-stamp-special'
                        : isLongTermTask
                          ? 'dt-stamp-inline dt-stamp-long'
                          : 'dt-stamp-inline dt-stamp-short';
                      return (
                        <li
                          key={`${selectedDay.weekdayIndex}-${task.taskId}`}
                          className={`rounded-md py-0.5 px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm min-w-0 ${isExpiring
                            ? 'expiring-task-row border-[1.5px]'
                            : 'dt-paper-card'
                            }`}
                        >
                          {isExpiring && (
                            <span
                              aria-label={expiringTooltip}
                              className="inline-flex items-center justify-center w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 rounded-full bg-[#dc2626] border border-[#7f1d1d] text-white text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-extrabold leading-none shrink-0"
                            >
                              !
                            </span>
                          )}
                          <span
                            title={scheduleTypeFull}
                            aria-label={scheduleTypeFull}
                            className={`shrink-0 whitespace-nowrap text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11.5px] px-1.5 py-[1px] leading-none ${scheduleTypeClass}`}
                          >
                            {scheduleTypeBadge}
                          </span>
                          <p
                            className="flex-1 min-w-0 truncate text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm leading-tight text-[#231c16] flex items-baseline gap-1.5"
                          >
                            <span className={`px-1 py-[0.5px] rounded bg-[#efe3cc] border border-[#bfa98b] dt-font-mono text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${isSpecialTask ? 'text-[#6d28d9]' : 'text-[#9a3412]'}`}>
                              #{task.orderNumber}
                            </span>
                            <span className="truncate">
                              <span className="font-semibold">{translatedClient}</span>
                              <span className="text-[#5c4e3f]"> ({translatedAddress})</span>
                            </span>
                          </p>

                          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0 dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                            <span
                              aria-label={t(language, 'orders.pickedUpAria', {
                                picked: pickedUp,
                                total: totalPkgs,
                              })}
                              className={`inline-flex items-center gap-1 px-1 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded border leading-none whitespace-nowrap ${allPickedUp
                                ? 'bg-[#dcfce7] text-[#166534] border-[#15803d]/50'
                                : 'bg-[#dbeafe] text-[#1d4ed8] border-[#2563eb]/50'
                                }`}
                            >
                              <Boxes className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span className="font-bold">
                                {pickedUp}/{totalPkgs}
                              </span>
                            </span>

                            <span
                              aria-label={t(language, 'orders.deliveredAria', {
                                delivered,
                                total: totalPkgs,
                              })}
                              className="inline-flex items-center gap-1 px-1 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded border leading-none whitespace-nowrap bg-[#dcfce7] text-[#166534] border-[#15803d]/50"
                            >
                              <Check className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0 stroke-[2.5]" aria-hidden="true" />
                              <span className="font-bold">
                                {delivered}/{totalPkgs}
                              </span>
                            </span>
                          </div>

                          {(() => {
                            const assignedIds =
                              task.assignedCourierIds && task.assignedCourierIds.length > 0
                                ? task.assignedCourierIds
                                : task.assignedCourierId !== undefined
                                  ? [task.assignedCourierId]
                                  : [];
                            if (assignedIds.length === 0) return null;
                            return (
                              <div className="flex items-center gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1 shrink-0">
                                {assignedIds.map((courierId) => (
                                  <span
                                    key={courierId}
                                    className={`inline-flex items-center gap-0.5 dt-font-hand px-1.5 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] font-bold border whitespace-nowrap shrink-0 leading-none ${courierId === 1
                                      ? 'bg-[#fef3c7] text-[#92400e] border-[#d97706]/65 dt-tilt-xs'
                                      : 'bg-[#f3e8ff] text-[#6d28d9] border-[#7e22ce]/55 dt-tilt-r'
                                      }`}
                                  >
                                    <PaperclipPin className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 opacity-75" />
                                    <span>
                                      {courierId === 1
                                        ? t(language, 'orders.ownerBadge')
                                        : t(language, 'orders.courierBadge', {
                                          slot: courierId,
                                        })}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            );
                          })()}

                          <div className="flex items-center gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isFirst}
                              onClick={() =>
                                onMoveWeeklyTaskPriority(
                                  selectedDay.weekdayIndex,
                                  task.taskId,
                                  'up'
                                )
                              }
                              aria-label={t(language, 'orders.moveUpAria', {
                                weekday: selectedDay.weekdayName,
                                orderNumber: task.orderNumber,
                                clientName: translatedClient,
                              })}
                              className={`w-5 h-5 [@media(min-width:1024px)_and_(min-height:541px)]:w-7 [@media(min-width:1024px)_and_(min-height:541px)]:h-7 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold flex items-center justify-center touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${isFirst
                                ? 'dt-btn-disabled'
                                : 'dt-btn-paper cursor-pointer'
                                }`}
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              disabled={isLast}
                              onClick={() =>
                                onMoveWeeklyTaskPriority(
                                  selectedDay.weekdayIndex,
                                  task.taskId,
                                  'down'
                                )
                              }
                              aria-label={t(language, 'orders.moveDownAria', {
                                weekday: selectedDay.weekdayName,
                                orderNumber: task.orderNumber,
                                clientName: translatedClient,
                              })}
                              className={`w-5 h-5 [@media(min-width:1024px)_and_(min-height:541px)]:w-7 [@media(min-width:1024px)_and_(min-height:541px)]:h-7 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold flex items-center justify-center touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${isLast
                                ? 'dt-btn-disabled'
                                : 'dt-btn-paper cursor-pointer'
                                }`}
                            >
                              ▼
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </div>
          )}

          {/* TAB 5: HISTORY / COMPLETED ORDERS */}
          {activeTab === 'history' && (
            <div id="panel-history" role="tabpanel" aria-labelledby="tab-history">
              {sortedArchivedOrders.length === 0 ? (
                <div className="py-6 [@media(min-width:1024px)_and_(min-height:541px)]:py-10 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-center dt-paper-card">
                  <span className="dt-tape-top" aria-hidden="true" />
                  <p className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16]">
                    {t(language, 'orders.historyEmptyTitle')}
                  </p>
                  <p className="mt-1 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#5c4e3f]">
                    {t(language, 'orders.historyEmptyDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[540px]:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 pt-1">
                  {sortedArchivedOrders.map((order, idx) => (
                    <ArchivedOrderCard
                      key={`${order.id}-${order.concludedAtMinutes ?? idx}`}
                      order={order}
                      language={language}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Offer Card (Tab 1: New Offers & Tab 2: Special)
// ============================================================================

interface OfferCardProps {
  offer: OrderOffer;
  language: SupportedLanguage;
  gameMinutes: number;
  warehouseCapacity: number;
  onAccept: (offerId: string) => void;
  onReject: (offerId: string) => void;
}

const OfferCard: React.FC<OfferCardProps> = ({
  offer,
  language,
  gameMinutes,
  warehouseCapacity,
  onAccept,
  onReject,
}) => {
  const isLongTerm = offer.kind === 'long_term';
  const isSpecial = offer.kind === 'short_term' && Boolean(offer.isSpecial);
  const warehouseTooSmall =
    isSpecial && offer.kind === 'short_term' && offer.totalPackages > warehouseCapacity;
  const requiredMinWarehouseTier =
    isSpecial && offer.kind === 'short_term'
      ? WAREHOUSE_TIERS.find((tier) => tier.capacity >= offer.totalPackages)?.tier ??
        offer.requiredWarehouseTier ??
        4
      : null;

  const durationLabel = formatDurationLabel(offer, language);
  const rawRemaining = formatTimeRemaining(offer.expiresAtMinutes, gameMinutes, language);
  const expiresLabel =
    offer.expiresAtMinutes - gameMinutes <= 0
      ? rawRemaining
      : t(language, 'orders.expiresInPrefix', { time: rawRemaining });
  const expiresUrgent = offer.expiresAtMinutes - gameMinutes < MINUTES_PER_DAY;
  const translatedClient = translateOrderText(language, offer.clientName);
  const translatedAddress = translateOrderText(language, offer.pickupLocation.address);

  const volumeChip =
    offer.kind === 'long_term'
      ? `${offer.packagesPerWeek}${t(language, 'orders.perWeekShort')} (${formatWeekdaysList(offer.pickupWeekdays, language)})`
      : formatLocalizedPackages(offer.totalPackages, language);
  const rateChip = `${formatCurrencyUsd(offer.ratePerPackage)}${t(language, 'orders.perPkgShort')}`;

  return (
    <article
      className={`dt-waybill-card min-w-0 flex flex-col justify-between py-1.5 pr-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pr-3 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 ${
        isSpecial ? 'dt-waybill-card-special' : ''
      }`}
    >
      <span
        className={`dt-tape-strip ${isSpecial ? 'dt-tape-strip-special' : ''}`}
        aria-hidden="true"
      />

      {/* 1. Order type stamp + cargo category badge + expiry */}
      <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight pb-1 border-b border-dashed border-[#c9b496]">
        <div className="flex items-center flex-wrap gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
          <span
            className={`dt-stamp px-1 py-[0.5px] [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[1px] text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight shrink-0 ${
              isSpecial
                ? 'dt-stamp-special'
                : isLongTerm
                  ? 'dt-stamp-long'
                  : 'dt-stamp-short'
            }`}
          >
            {isSpecial && (
              <Sparkles
                className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 shrink-0"
                aria-hidden="true"
              />
            )}
            <span>
              {isSpecial
                ? t(language, 'orders.kindSpecial')
                : isLongTerm
                  ? t(language, 'orders.kindLongTerm')
                  : t(language, 'orders.kindShortTerm')}
            </span>
          </span>
          <CargoCategoryBadge category={offer.cargoCategory} language={language} />
          {offer.kind === 'long_term' && offer.pickupDaysPerWeek === 2 && (
            <span className="dt-font-hand dt-tilt-xs px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded bg-[#dbeafe] border border-[#2563eb]/50 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#1d4ed8] whitespace-nowrap shrink-0 leading-tight">
              {t(language, 'orders.freqTwicePerWeek')}
            </span>
          )}
        </div>
        <span
          className={`dt-font-mono shrink-0 text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] ${expiresUrgent ? 'text-[#b91c1c] font-bold' : 'text-[#5c4e3f] font-medium'
            }`}
        >
          {expiresLabel}
        </span>
      </div>

      {/* 2. Order # tag + Client name & street address (zero • separator) */}
      <div className="min-w-0">
        <h3
          className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 leading-tight min-w-0"
        >
          <span
            className={`px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[0.5px] rounded bg-[#efe3cc] border border-[#bfa98b] dt-font-mono text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${
              isSpecial ? 'text-[#6d28d9]' : 'text-[#9a3412]'
            }`}
          >
            #{offer.orderNumber}
          </span>
          <span className="truncate">{translatedClient}</span>
        </h3>
        <p
          className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] truncate leading-tight"
        >
          {translatedAddress}
        </p>
      </div>

      {/* 3. Parameters chips (+ Special warehouse & duration details, zero • dots) */}
      <div className="min-w-0 dt-paper-inset px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight">
          <span className="dt-font-mono font-semibold text-[#231c16] whitespace-nowrap">{durationLabel}</span>
          <span className="font-medium text-[#4a3a2b] truncate">{volumeChip}</span>
          <span className="px-1 py-0 rounded bg-[#fcf8ef] border border-[#cbb697] dt-font-mono font-bold text-[#166534] whitespace-nowrap shrink-0">
            {rateChip}
          </span>
        </div>
        {offer.kind === 'long_term' && (
          <p
            className="dt-font-hand text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#1d4ed8] font-bold truncate leading-tight"
          >
            {t(language, 'orders.deliveryWindow3Days')}
          </p>
        )}
        {isSpecial && offer.kind === 'short_term' && requiredMinWarehouseTier !== null && (
          <>
            <p
              className={`dt-font-hand text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight ${
                warehouseTooSmall ? 'text-[#b91c1c] font-bold' : 'text-[#6d28d9] font-bold'
              }`}
            >
              {t(language, 'orders.specialReqWarehouse', {
                tier: requiredMinWarehouseTier,
                minCapacity: offer.totalPackages,
              })}
            </p>
            <p className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] dt-font-mono leading-tight">
              {t(language, 'orders.specialDeadlineLabel', { days: offer.durationDays })}
            </p>
          </>
        )}
      </div>

      {/* 4. Bottom action bar with accounting price stamp (+ optional warehouse alert) */}
      <div className="space-y-1 pt-1 [@media(min-width:1024px)_and_(min-height:541px)]:pt-1.5 border-t border-dashed border-[#c3ae90]">
        <div className="flex flex-wrap items-center justify-between gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5">
          <div className={`min-w-0 leading-none px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 dt-price-stamp ${isSpecial ? 'dt-price-stamp-special' : ''}`}>
            <span className={`text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-bold dt-font-mono ${isSpecial ? 'text-[#6d28d9]' : 'text-[#166534]'}`}>
              {formatCurrencyUsd(
                offer.kind === 'long_term' ? offer.totalContractValue : offer.totalExpectedPayout
              )}
            </span>
            {offer.kind === 'long_term' && (
              <span className="text-[8.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] text-[#5c4e3f] dt-font-mono whitespace-nowrap">
                ({formatCurrencyUsd(offer.estimatedMonthlyPayout, false)}
                {t(language, 'orders.perMonthShort')})
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              disabled={warehouseTooSmall}
              onClick={() => {
                if (!warehouseTooSmall) {
                  onAccept(offer.id);
                }
              }}
              className={`dt-font-display uppercase px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold whitespace-nowrap touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 ${
                warehouseTooSmall
                  ? 'dt-btn-disabled focus-visible:outline-[#7a6650]'
                  : 'dt-btn-accept cursor-pointer focus-visible:outline-[#16a34a]'
              }`}
            >
              {t(language, 'orders.accept')}
            </button>
            <button
              type="button"
              onClick={() => onReject(offer.id)}
              className="dt-font-display uppercase px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md dt-btn-danger-outline text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold whitespace-nowrap cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#dc2626]"
            >
              {t(language, 'orders.reject')}
            </button>
          </div>
        </div>

        {warehouseTooSmall && offer.kind === 'short_term' && (
          <div
            role="alert"
            className="flex items-start gap-1 rounded-md bg-[#fef2f2] border border-[#dc2626]/55 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs dt-font-hand text-[#991b1b] font-bold leading-snug"
          >
            <AlertTriangle
              className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#dc2626] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              {t(language, 'orders.specialWarehouseTooSmall', {
                minCapacity: offer.totalPackages,
              })}
            </span>
          </div>
        )}
      </div>
    </article>
  );
};

// ============================================================================
// Active Order Card (Tab 3: Active)
// ============================================================================

interface ActiveOrderCardProps {
  order: ActiveOrder;
  language: SupportedLanguage;
  gameMinutes: number;
  storedInWarehouse: number;
  onResignOrder?: (orderId: string) => void;
}

const ActiveOrderCard: React.FC<ActiveOrderCardProps> = ({
  order,
  language,
  gameMinutes,
  storedInWarehouse,
  onResignOrder,
}) => {
  const [confirmingResign, setConfirmingResign] = useState<boolean>(false);
  const isLongTerm = order.kind === 'long_term';
  const isSpecial = order.kind === 'short_term' && Boolean(order.isSpecial);
  const resignPenalty = roundCurrency(
    (order.kind === 'short_term' ? order.totalExpectedPayout : order.totalContractValue) * 0.5
  );
  const weeklyFullPayout =
    order.kind === 'long_term' ? roundCurrency(order.packagesPerWeek * order.ratePerPackage) : 0;
  const remainingText = formatTimeRemaining(order.endMinutes, gameMinutes, language);
  const endDate = getCalendarDateFromGameDay(order.endGameDay);
  const endDateShort = `${endDate.dayOfMonth} ${getMonthName(language, endDate.monthIndex, true)}`;
  const liveSatisfaction =
    order.kind === 'short_term'
      ? computeShortTermOrderLiveSatisfaction(order, gameMinutes)
      : clampSatisfaction(
          typeof order.satisfaction === 'number' && Number.isFinite(order.satisfaction)
            ? order.satisfaction
            : INITIAL_ORDER_SATISFACTION
        );
  const satisfactionVis = getSatisfactionVisuals(liveSatisfaction, language);
  const translatedClient = translateOrderText(language, order.clientName);
  const translatedAddress = translateOrderText(language, order.pickupLocation.address);

  const pickedUpThisWeek = order.weekly.pickedUpPackagesThisWeek;

  const contractTotalPackages =
    order.kind === 'long_term' ? getLongTermContractTotalPackages(order) : order.totalPackages;
  const totalPickedUpPackages = Math.min(
    contractTotalPackages,
    Math.max(
      order.pickedUpPackagesTotal ?? 0,
      order.deliveredPackagesTotal + storedInWarehouse,
      order.kind === 'short_term' ? pickedUpThisWeek : 0
    )
  );
  const totalDeliveredPackages = Math.min(contractTotalPackages, order.deliveredPackagesTotal);

  const progressText = t(language, 'orders.progressSummary', {
    picked: totalPickedUpPackages,
    delivered: totalDeliveredPackages,
    total: contractTotalPackages,
  });
  const progressParts = progressText
    .split('•')
    .map((part) => part.trim())
    .filter(Boolean);

  return (
    <article
      className={`dt-waybill-card min-w-0 flex flex-col justify-between py-1.5 pr-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pr-3 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 ${
        isSpecial ? 'dt-waybill-card-special' : ''
      }`}
    >
      <span
        className={`dt-tape-strip ${isSpecial ? 'dt-tape-strip-special' : ''}`}
        aria-hidden="true"
      />

      {/* 1. Order type stamp + cargo category badge + remaining time */}
      <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight pb-1 border-b border-dashed border-[#c9b496]">
        <div className="flex items-center flex-wrap gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
          <span
            className={`dt-stamp px-1 py-[0.5px] [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[1px] text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight shrink-0 ${
              isSpecial
                ? 'dt-stamp-special'
                : isLongTerm
                  ? 'dt-stamp-long'
                  : 'dt-stamp-short'
            }`}
          >
            {isSpecial && (
              <Sparkles
                className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 shrink-0"
                aria-hidden="true"
              />
            )}
            <span>
              {isSpecial
                ? t(language, 'orders.kindSpecial')
                : isLongTerm
                  ? t(language, 'orders.kindLongTerm')
                  : t(language, 'orders.kindShortTerm')}
            </span>
          </span>
          <CargoCategoryBadge category={order.cargoCategory} language={language} />
          {order.kind === 'long_term' && order.pickupDaysPerWeek === 2 && (
            <span className="dt-font-hand dt-tilt-xs px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded bg-[#dbeafe] border border-[#2563eb]/50 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#1d4ed8] whitespace-nowrap shrink-0 leading-tight">
              {t(language, 'orders.freqTwicePerWeek')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 dt-font-mono text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px]">
          <span className="text-[#5c4e3f] font-semibold">{remainingText}</span>
          {isLongTerm && (
            <span className="px-1 py-0 rounded bg-[#efe3cd] border border-[#cbb697] text-[#4a3a2b] font-semibold">
              {endDateShort}
            </span>
          )}
        </div>
      </div>

      {/* 2. Order # tag + Client name & street address (zero • separator) */}
      <div className="min-w-0">
        <h3
          className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 leading-tight min-w-0"
        >
          <span
            className={`px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[0.5px] rounded bg-[#efe3cc] border border-[#bfa98b] dt-font-mono text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${
              isSpecial ? 'text-[#6d28d9]' : 'text-[#9a3412]'
            }`}
          >
            #{order.orderNumber}
          </span>
          <span className="truncate">{translatedClient}</span>
        </h3>
        <p
          className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] truncate leading-tight"
        >
          {translatedAddress}
        </p>
      </div>

      {/* 2b. Scheduled pickup weekday(s) & 3-day delivery window for long-term contracts (zero • separator) */}
      {order.kind === 'long_term' && (
        <div
          className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5 dt-paper-inset px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight"
        >
          <span className="flex items-center gap-1 min-w-0 truncate">
            <CalendarDays className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 text-[#1d4ed8] shrink-0" aria-hidden="true" />
            <span className="text-[#5c4e3f] shrink-0">
              {order.pickupWeekdays.length > 1
                ? t(language, 'orders.pickupDayPlural')
                : t(language, 'orders.pickupDaySingle')}
            </span>
            <span className="font-bold text-[#1d4ed8] truncate">
              {order.pickupWeekdays.length === 1
                ? getWeekdayName(language, order.pickupWeekdays[0], false)
                : formatWeekdaysList(order.pickupWeekdays, language)}
            </span>
          </span>
          <span className="dt-font-hand text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#1d4ed8] whitespace-nowrap shrink-0">
            {t(language, 'orders.deliveryWindow3Days')}
          </span>
        </div>
      )}

      {/* 3. Separated package progress pills & accounting price stamp (zero • dot) */}
      <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {progressParts.map((part, idx) => (
            <span
              key={idx}
              className="px-1 py-[0.5px] [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[1px] rounded bg-[#efe3cd] border border-[#c6af8e] dt-font-mono font-semibold text-[#231c16] whitespace-nowrap leading-tight"
            >
              {part}
            </span>
          ))}
        </div>
        {order.kind === 'long_term' ? (
          <div className="dt-price-stamp px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 flex flex-wrap items-baseline justify-end gap-x-1 shrink-0 ml-auto text-right leading-tight">
            <span className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold dt-font-mono text-[#166534] whitespace-nowrap">
              {formatCurrencyUsd(order.totalContractValue)}
            </span>
            <span className="text-[8.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] text-[#5c4e3f] dt-font-mono whitespace-nowrap">
              ({formatCurrencyUsd(weeklyFullPayout, false)}
              {t(language, 'orders.perWeekShort')})
            </span>
          </div>
        ) : (
          <span
            className={`dt-price-stamp px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold dt-font-mono shrink-0 ml-auto whitespace-nowrap ${
              isSpecial ? 'dt-price-stamp-special text-[#6d28d9]' : 'text-[#166534]'
            }`}
          >
            {formatCurrencyUsd(order.totalExpectedPayout)}
          </span>
        )}
      </div>

      {/* 4. Compact satisfaction bar (zero • dot) */}
      <div className="pt-1 [@media(min-width:1024px)_and_(min-height:541px)]:pt-1.5 border-t border-dashed border-[#c3ae90] space-y-1">
        <div className="flex items-center justify-between gap-1 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-none">
          <span className="text-[#5c4e3f] font-medium">{t(language, 'orders.satisfactionLabel')}</span>
          <span className={`inline-flex items-baseline gap-1 ${satisfactionVis.textClass}`}>
            <span className="font-bold dt-font-mono">{liveSatisfaction}%</span>
            <span className="dt-font-hand text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold">
              {satisfactionVis.label}
            </span>
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t(language, 'orders.satisfactionAria', { client: translatedClient })}
          aria-valuenow={liveSatisfaction}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-2 w-full dt-progress-track"
        >
          <div
            className={`dt-progress-fill ${satisfactionVis.barClass}`}
            style={{ width: `${Math.max(0, Math.min(100, liveSatisfaction))}%` }}
          />
        </div>

        {onResignOrder && (
          <div className="pt-0.5 flex items-center justify-end gap-1">
            {confirmingResign ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmingResign(false)}
                  className="dt-font-display uppercase px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md dt-btn-paper text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold whitespace-nowrap cursor-pointer touch-manipulation"
                >
                  {t(language, 'orders.resignCancelBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingResign(false);
                    onResignOrder(order.id);
                  }}
                  className="dt-font-display uppercase px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md dt-btn-danger text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold whitespace-nowrap cursor-pointer touch-manipulation"
                >
                  {t(language, 'orders.resignConfirmBtn', {
                    penalty: formatCurrencyUsd(resignPenalty, false),
                  })}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingResign(true)}
                className="dt-font-display uppercase px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md dt-btn-danger-outline text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold whitespace-nowrap cursor-pointer touch-manipulation"
              >
                {t(language, 'orders.resignBtn')}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
};

// ============================================================================
// Archived Order Card (Tab 5: History)
// ============================================================================

interface ArchivedOrderCardProps {
  order: ActiveOrder;
  language: SupportedLanguage;
}

const ArchivedOrderCard: React.FC<ArchivedOrderCardProps> = ({ order, language }) => {
  const isLongTerm = order.kind === 'long_term';
  const isSpecial = order.kind === 'short_term' && Boolean(order.isSpecial);
  const conclusionKind = resolveArchivedOrderConclusionKind(order);

  const statusStampLabel =
    conclusionKind === 'completed'
      ? t(language, 'orders.statusCompleted')
      : conclusionKind === 'resigned'
        ? t(language, 'orders.statusResigned')
        : t(language, 'orders.statusIncomplete');
  const statusStampClass =
    conclusionKind === 'completed'
      ? 'text-[#15803d] border-[#15803d] bg-[#16a34a]/10'
      : conclusionKind === 'resigned'
        ? 'text-[#b91c1c] border-[#dc2626] bg-[#dc2626]/10'
        : 'text-[#b45309] border-[#c2410c] bg-[#ea580c]/10';

  const typeBadgeLabel = isSpecial
    ? t(language, 'orders.scheduleTypeSpecialBadge')
    : isLongTerm
      ? t(language, 'orders.scheduleTypeLongBadge')
      : t(language, 'orders.scheduleTypeShortBadge');
  const typeBadgeClass = isSpecial
    ? 'dt-stamp-inline dt-stamp-special'
    : isLongTerm
      ? 'dt-stamp-inline dt-stamp-long'
      : 'dt-stamp-inline dt-stamp-short';

  const translatedClient = translateOrderText(language, order.clientName);
  const translatedAddress = translateOrderText(language, order.pickupLocation.address);

  const totalPackages =
    order.kind === 'long_term'
      ? getLongTermContractTotalPackages(order)
      : Math.max(0, Number(order.totalPackages) || 0);
  const deliveredPackages = Math.max(
    0,
    Math.min(
      totalPackages > 0 ? totalPackages : Number.MAX_SAFE_INTEGER,
      Math.floor(Number(order.deliveredPackagesTotal) || 0)
    )
  );

  const finalSatisfaction = clampSatisfaction(
    typeof order.satisfaction === 'number' && Number.isFinite(order.satisfaction)
      ? order.satisfaction
      : 0
  );
  const satisfactionVis = getSatisfactionVisuals(finalSatisfaction, language);

  const earned = roundCurrency(Math.max(0, Number(order.totalEarnedPayout) || 0));
  const penalties = roundCurrency(Math.max(0, Number(order.totalPenaltiesPaid) || 0));
  const netOutcome = roundCurrency(earned - penalties);

  const concludedGameDay =
    typeof order.concludedAtGameDay === 'number' &&
    Number.isFinite(order.concludedAtGameDay) &&
    order.concludedAtGameDay >= 1
      ? Math.floor(order.concludedAtGameDay)
      : typeof order.endGameDay === 'number' &&
          Number.isFinite(order.endGameDay) &&
          order.endGameDay >= 1
        ? Math.floor(order.endGameDay)
        : null;
  const concludedDateShort = concludedGameDay
    ? (() => {
        const d = getCalendarDateFromGameDay(concludedGameDay);
        return `${d.dayOfMonth} ${getMonthName(language, d.monthIndex, true)}`;
      })()
    : null;

  const outcomeStampClass =
    netOutcome > 0
      ? 'text-[#166534]'
      : netOutcome < 0
        ? '!border-[#b91c1c] !outline-[#b91c1c]/35 !bg-[#dc2626]/10 text-[#b91c1c]'
        : '!border-[#7a6650] !outline-[#7a6650]/30 !bg-[#efe3cd]/65 text-[#5c4e3f]';
  const outcomeFormatted =
    netOutcome > 0
      ? `+${formatCurrencyUsd(netOutcome)}`
      : netOutcome < 0
        ? `-${formatCurrencyUsd(Math.abs(netOutcome))}`
        : formatCurrencyUsd(0);

  return (
    <article
      className={`dt-waybill-card min-w-0 flex flex-col justify-between py-1.5 pr-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pr-3 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 ${
        isSpecial ? 'dt-waybill-card-special' : ''
      }`}
    >
      <span
        className={`dt-tape-strip ${isSpecial ? 'dt-tape-strip-special' : ''}`}
        aria-hidden="true"
      />

      {/* 1. Prominent tilted final status stamp + concluded date */}
      <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight pb-1 border-b border-dashed border-[#c9b496]">
        <span
          className={`dt-stamp px-1.5 py-[0.5px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-[1px] text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight shrink-0 ${statusStampClass}`}
        >
          {statusStampLabel}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          <span
            className={`px-1 py-[0.5px] text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] leading-none whitespace-nowrap shrink-0 ${typeBadgeClass}`}
          >
            {typeBadgeLabel}
          </span>
          {concludedDateShort && (
            <span className="px-1 py-0 rounded bg-[#efe3cd] border border-[#cbb697] dt-font-mono text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] font-semibold text-[#5c4e3f] whitespace-nowrap">
              {concludedDateShort}
            </span>
          )}
        </div>
      </div>

      {/* 2. Order # tag + Client name + Cargo category badge (no title attribute) */}
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center justify-between gap-1 min-w-0">
          <h3 className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 leading-tight min-w-0">
            <span
              className={`px-1 py-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-[0.5px] rounded bg-[#efe3cc] border border-[#bfa98b] dt-font-mono text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${
                isSpecial ? 'text-[#6d28d9]' : 'text-[#9a3412]'
              }`}
            >
              #{order.orderNumber}
            </span>
            <span className="truncate">{translatedClient}</span>
          </h3>
          <CargoCategoryBadge category={order.cargoCategory} language={language} />
        </div>
        <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] truncate leading-tight">
          {translatedAddress}
        </p>
      </div>

      {/* 3. Delivered packages (X / Y) & final financial outcome (+$... / -$...) */}
      <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
        <div className="inline-flex items-center gap-1 px-1.5 py-[1px] [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded bg-[#efe3cd] border border-[#c6af8e] text-[#4a3a2b] whitespace-nowrap leading-tight">
          <span className="font-medium text-[#5c4e3f]">
            {t(language, 'orders.historyDeliveredLabel')}
          </span>
          <span className="dt-font-mono font-bold text-[#231c16]">
            {deliveredPackages} / {totalPackages}
          </span>
        </div>

        <div
          className={`dt-price-stamp px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 flex flex-wrap items-baseline justify-end gap-x-1 shrink-0 ml-auto leading-tight ${outcomeStampClass}`}
        >
          <span className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold dt-font-mono whitespace-nowrap">
            {outcomeFormatted}
          </span>
          {earned > 0 && penalties > 0 && (
            <span className="text-[8.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px] text-[#b91c1c] dt-font-mono whitespace-nowrap">
              (-{formatCurrencyUsd(penalties, false)})
            </span>
          )}
        </div>
      </div>

      {/* 4. Final satisfaction % & bar */}
      <div className="pt-1 [@media(min-width:1024px)_and_(min-height:541px)]:pt-1.5 border-t border-dashed border-[#c3ae90] space-y-1">
        <div className="flex items-center justify-between gap-1 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-none">
          <span className="text-[#5c4e3f] font-medium">
            {t(language, 'orders.satisfactionLabel')}
          </span>
          <span className={`inline-flex items-baseline gap-1 ${satisfactionVis.textClass}`}>
            <span className="font-bold dt-font-mono">{finalSatisfaction}%</span>
            <span className="dt-font-hand text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold">
              {satisfactionVis.label}
            </span>
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t(language, 'orders.satisfactionAria', { client: translatedClient })}
          aria-valuenow={finalSatisfaction}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-2 w-full dt-progress-track"
        >
          <div
            className={`dt-progress-fill ${satisfactionVis.barClass}`}
            style={{ width: `${Math.max(0, Math.min(100, finalSatisfaction))}%` }}
          />
        </div>
      </div>
    </article>
  );
};
