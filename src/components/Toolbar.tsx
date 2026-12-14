import React, { useEffect, useState } from 'react';
import {
  BellRing,
  Building2,
  Clock,
  DollarSign,
  Files,
  Frown,
  Gauge,
  Meh,
  Moon,
  Pause,
  Settings,
  SkipForward,
  Smile,
  Wrench,
} from 'lucide-react';
import { getMonthName, getWeekdayName, t, type TranslationKey } from '../i18n/translations';
import type { ActiveRandomEvent, ActiveTemporaryEffect } from '../types/orders';
import {
  GAME_SPEED_OPTIONS,
  type GameSpeed,
  MINUTES_PER_DAY,
  formatBalanceUsd,
  getGameClockDisplay,
} from '../utils/gameClock';
import type { SupportedLanguage } from '../utils/settingsSystem';

interface ToolbarProps {
  hudVisible: boolean;
  language: SupportedLanguage;
  balance: number;
  companySatisfaction: number;
  gameMinutes: number;
  gameSpeed: GameSpeed;
  isNightMode: boolean;
  ordersOpen: boolean;
  companyOpen: boolean;
  settingsOpen: boolean;
  unreadOffersCount: number;
  activeRandomEvent?: ActiveRandomEvent | null;
  randomEventOpen?: boolean;
  activeTemporaryEffects?: readonly ActiveTemporaryEffect[];
  fps: number | null;
  rendererMode?: 'webgl' | 'canvas2d';
  showFpsCounter?: boolean;
  onChangeGameSpeed: (speed: GameSpeed) => void;
  onOpenSkipTime: () => void;
  onOpenOrders: () => void;
  onOpenCompany: () => void;
  onOpenSettings: () => void;
  onOpenRandomEvent?: () => void;
}

function formatEventCountdown(remainingMinutes: number): string {
  const safeMin = Math.max(0, Math.ceil(remainingMinutes));
  const hours = Math.floor(safeMin / 60);
  const mins = safeMin % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${Math.max(1, mins)}m`;
}

function formatEffectRemainingShort(remainingMinutes: number, lang: SupportedLanguage): string {
  const safeMin = Math.max(1, Math.ceil(remainingMinutes));
  const days = Math.ceil(safeMin / MINUTES_PER_DAY);
  if (safeMin >= MINUTES_PER_DAY) {
    return `${days}${lang === 'pl' ? 'd' : 'd'}`;
  }
  const hours = Math.max(1, Math.ceil(safeMin / 60));
  return `${hours}h`;
}

export const Toolbar: React.FC<ToolbarProps> = React.memo(({
  hudVisible,
  language,
  balance,
  companySatisfaction,
  gameMinutes,
  gameSpeed,
  isNightMode,
  ordersOpen,
  companyOpen,
  settingsOpen,
  unreadOffersCount,
  activeRandomEvent = null,
  randomEventOpen = false,
  activeTemporaryEffects = [],
  fps,
  rendererMode = 'canvas2d',
  showFpsCounter = true,
  onChangeGameSpeed,
  onOpenSkipTime,
  onOpenOrders,
  onOpenCompany,
  onOpenSettings,
  onOpenRandomEvent,
}) => {
  const [hudSettled, setHudSettled] = useState<boolean>(false);

  useEffect(() => {
    if (!hudVisible) {
      setHudSettled(false);
      return;
    }

    // Fallback in case prefers-reduced-motion skips CSS transitionend
    const settleTimer = window.setTimeout(() => {
      setHudSettled(true);
    }, 2050);

    return () => {
      window.clearTimeout(settleTimer);
    };
  }, [hudVisible]);

  const clock = getGameClockDisplay(gameMinutes);
  const weekdayFull = getWeekdayName(language, clock.dayIndex, false);
  const weekdayShort = getWeekdayName(language, clock.dayIndex, true);
  const monthFull = getMonthName(language, clock.monthIndex, false);
  const monthShort = getMonthName(language, clock.monthIndex, true);
  const formattedBalance = formatBalanceUsd(balance);
  const interactiveClass = hudVisible ? 'pointer-events-auto' : 'pointer-events-none';
  const ordersLabel = t(language, 'hud.orders');
  const companyLabel = t(language, 'hud.company');
  const settingsLabel = t(language, 'hud.settings');

  const headerMotionClass = hudVisible
    ? hudSettled
      ? 'opacity-100 transform-none will-change-auto'
      : 'will-change-[opacity,transform] transition-[opacity,transform] ease-out duration-[1200ms] delay-[800ms] opacity-100 [transform:translate3d(0,0,0)]'
    : 'transition-[opacity,transform] ease-out duration-500 delay-0 opacity-0 [transform:translate3d(0,-16px,0)] will-change-auto';

  return (
    <header
      aria-hidden={!hudVisible}
      onTransitionEnd={(e) => {
        if (hudVisible && e.target === e.currentTarget && e.propertyName === 'transform') {
          setHudSettled(true);
        }
      }}
      className={`pointer-events-none fixed inset-x-0 top-0 z-20 ${headerMotionClass}`}
    >
      {/* Top-center docked status bar (exact compact centered size, organic kraft & brushed metal finish) */}
      <div className="flex justify-center pl-1.5 pr-[54px] min-[560px]:px-2 [@media(max-height:540px)]:px-1.5">
        <div
          className={`${interactiveClass} max-w-full flex flex-col min-[560px]:flex-row items-center gap-1 min-[560px]:gap-2 sm:gap-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 [@media(max-height:540px)]:gap-1.5 px-2.5 min-[560px]:px-2.5 sm:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(max-height:540px)]:px-2 py-1 min-[560px]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 [@media(max-height:540px)]:py-1 rounded-b-xl rounded-t-none dt-kraft-bar border-x-[1.5px] border-b-[1.5px] border-t-0`}
        >
          {/* Balance coupon + Satisfaction badge + Natural Date & Clock */}
          <div className="flex items-center gap-1.5 sm:gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 [@media(max-height:540px)]:gap-1.5 min-w-0">
            {/* Cash Coupon & Satisfaction Tag (separate compact paper chips, zero | bars) */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <div
                aria-label={t(language, 'hud.balanceAria', { amount: formattedBalance })}
                className="px-1.5 sm:px-2 py-0.5 rounded-md bg-[#fcf7ec] border border-[#a98d68] shadow-[0_1px_0_rgba(74,56,39,0.22)] text-xs sm:text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-[15px] [@media(max-height:540px)]:text-xs font-bold dt-font-mono text-[#166534] whitespace-nowrap shrink-0"
              >
                {formattedBalance}
              </div>

              {/* Client Satisfaction Smiley + % Badge */}
              {(() => {
                const satPct = Math.round(Math.max(0, Math.min(100, companySatisfaction)));
                const satColorClass =
                  satPct >= 80
                    ? 'text-[#15803d]'
                    : satPct >= 60
                      ? 'text-[#b45309]'
                      : 'text-[#b91c1c]';
                const SatIcon = satPct >= 80 ? Smile : satPct >= 60 ? Meh : Frown;
                return (
                  <div
                    aria-label={t(language, 'hud.satisfactionAria', { percent: satPct })}
                    className={`px-1.5 py-0.5 rounded-md bg-[#f2e5cd] border border-[#b49b77] shadow-[0_1px_0_rgba(74,56,39,0.18)] flex items-center gap-0.5 sm:gap-1 text-xs sm:text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-[14px] [@media(max-height:540px)]:text-xs font-bold dt-font-mono whitespace-nowrap shrink-0 ${satColorClass}`}
                  >
                    <SatIcon
                      className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{satPct}%</span>
                  </div>
                );
              })()}
            </div>

            {/* Natural Date Hierarchy & Dedicated Clock Window (zero | separators) */}
            <div
              aria-label={t(language, 'hud.dateAria', {
                weekday: weekdayFull,
                day: clock.dayOfMonth,
                month: monthFull,
                year: clock.year,
                time: clock.timeText,
              })}
              className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 [@media(max-height:540px)]:gap-1 text-[11px] sm:text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] [@media(max-height:540px)]:text-[11px] text-[#231c16] whitespace-nowrap shrink-0"
            >
              {isNightMode ? (
                <Moon
                  className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 text-[#3730a3]"
                  aria-hidden="true"
                />
              ) : (
                <Clock
                  className={`hidden min-[420px]:inline-block w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 ${gameSpeed === 0 ? 'text-[#b91c1c]' : 'text-[#9a3412]'
                    }`}
                  aria-hidden="true"
                />
              )}
              <span className="inline [@media(min-width:1024px)_and_(min-height:541px)]:hidden dt-font-display font-extrabold uppercase text-[13px] text-[#231c16] tracking-wide">
                {weekdayShort}
              </span>
              <span className="hidden [@media(min-width:1024px)_and_(min-height:541px)]:inline dt-font-display font-extrabold uppercase text-[15.5px] text-[#231c16] tracking-wide">
                {weekdayFull}
              </span>
              <span className="inline [@media(min-width:1024px)_and_(min-height:541px)]:hidden dt-font-mono text-[#3a2d21] font-medium">
                {clock.dayOfMonth} {monthShort}
              </span>
              <span className="hidden [@media(min-width:1024px)_and_(min-height:541px)]:inline dt-font-mono text-[#3a2d21] font-medium">
                {clock.dayOfMonth} {monthFull}
              </span>
              <span className="inline [@media(min-width:1024px)_and_(min-height:541px)]:hidden dt-font-mono text-[11px] font-medium text-[#5c4e3f]">
                {t(language, 'hud.yearShort', { year: clock.year })}
              </span>
              <span className="hidden [@media(min-width:1024px)_and_(min-height:541px)]:inline dt-font-mono text-[13px] font-medium text-[#5c4e3f]">
                {t(language, 'hud.yearFull', { year: clock.year })}
              </span>
              <span
                className={`px-1.5 py-[1px] rounded-md bg-[#fcf7ec] border-[1.5px] border-[#8c7051] shadow-[inset_0_1px_2px_rgba(72,54,36,0.12)] dt-font-mono font-bold ${isNightMode ? 'text-[#312e81]' : 'text-[#9a3412]'
                  }`}
              >
                {clock.timeText}
              </span>
            </div>
          </div>

          {/* Game Speed Controls + Skip Time Button mounted on brushed metal plate with 4 corner rivets */}
          <div className="dt-metal-plate rounded-lg px-1.5 py-[2.5px] [@media(max-height:540px)]:px-1 flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 [@media(max-height:540px)]:gap-0.5 shrink-0">
            <span className="dt-rivet-sm absolute top-[2px] left-[2px] hidden sm:inline-block" aria-hidden="true" />
            <span className="dt-rivet-sm absolute top-[2px] right-[2px] hidden sm:inline-block" aria-hidden="true" />
            <span className="dt-rivet-sm absolute bottom-[2px] left-[2px] hidden sm:inline-block" aria-hidden="true" />
            <span className="dt-rivet-sm absolute bottom-[2px] right-[2px] hidden sm:inline-block" aria-hidden="true" />

            <div
              role="group"
              aria-label={t(language, 'hud.speedGroupAria')}
              className="flex items-center gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1 shrink-0"
            >
              {GAME_SPEED_OPTIONS.map((speed) => {
                const isActive = gameSpeed === speed;
                const isPause = speed === 0;
                return (
                  <button
                    key={speed}
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onChangeGameSpeed(speed);
                    }}
                    aria-pressed={isActive}
                    aria-label={
                      isPause
                        ? t(language, 'hud.pause')
                        : t(language, 'hud.speedAria', { speed })
                    }
                    className={`h-7 min-w-[28px] min-[560px]:h-auto min-[560px]:min-h-[38px] min-[560px]:min-w-[26px] sm:min-h-[40px] sm:min-w-[36px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[44px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[40px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:h-8 [@media(max-height:540px)]:min-w-[28px] px-1.5 min-[560px]:px-1 sm:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(max-height:540px)]:px-1.5 rounded-md text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] [@media(max-height:540px)]:text-[11px] font-bold dt-font-mono flex items-center justify-center cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${isActive
                      ? isPause
                        ? 'dt-btn-danger'
                        : 'dt-btn-accent'
                      : 'text-[#231c16] hover:bg-[#fcf7ec]/80 border border-transparent hover:border-[#7a6650]/50 transition-colors'
                      }`}
                  >
                    {isPause ? (
                      <Pause className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4" aria-hidden="true" />
                    ) : (
                      <span>{speed}x</span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenSkipTime();
              }}
              aria-label={t(language, 'hud.skipTimeAria')}
              className="ml-0.5 sm:ml-1 h-7 w-7 min-[560px]:h-auto min-[560px]:w-auto min-[560px]:min-h-[38px] min-[560px]:min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[44px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[44px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:min-w-0 [@media(max-height:540px)]:h-8 [@media(max-height:540px)]:w-8 px-1.5 min-[560px]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(max-height:540px)]:px-1.5 rounded-md text-[#231c16] hover:bg-[#fcf7ec]/80 border border-transparent hover:border-[#7a6650]/50 flex items-center justify-center transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c]"
            >
              <SkipForward className="w-3.5 h-3.5 min-[560px]:w-4 min-[560px]:h-4 [@media(min-width:1024px)_and_(min-height:541px)]:w-[18px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[18px] [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Top-left Event Notification (3h countdown) + Compact Active Temporary Effect Pills */}
      {(() => {
        const showEventAlert = Boolean(activeRandomEvent && !randomEventOpen && onOpenRandomEvent);
        const visibleEffects = activeTemporaryEffects.filter(
          (eff) => eff.expiresAtMinutes > gameMinutes
        );
        if (!showEventAlert && visibleEffects.length === 0) {
          return null;
        }
        const remainingEventMinutes = activeRandomEvent
          ? Math.max(0, activeRandomEvent.autoOpenAtMinutes - gameMinutes)
          : 0;

        return (
          <div
            className={`fixed left-2 sm:left-3 [@media(max-height:540px)]:left-1.5 top-[68px] min-[560px]:top-[58px] [@media(min-width:1024px)_and_(min-height:541px)_and_(max-width:1439px)]:top-[68px] [@media(max-height:540px)_and_(min-width:560px)_and_(max-width:1359px)]:top-[46px] min-[1440px]:top-3.5 z-20 flex flex-wrap items-center gap-1.5 [@media(max-height:540px)]:gap-1 max-w-[calc(100%-84px)] sm:max-w-[360px] pointer-events-none`}
          >
            {showEventAlert && activeRandomEvent && onOpenRandomEvent && (
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenRandomEvent();
                }}
                aria-label={t(language, 'events.hudAlertAria', {
                  time: formatEventCountdown(remainingEventMinutes),
                })}
                title={t(language, 'events.hudAlertTooltip')}
                className={`${interactiveClass} relative min-h-[36px] sm:min-h-[40px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[44px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:h-8 px-2.5 sm:px-3 [@media(max-height:540px)]:px-2 py-1.5 rounded-xl [@media(max-height:540px)]:rounded-lg dt-btn-accent dt-btn-hud text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-[15px] [@media(max-height:540px)]:text-xs dt-font-display uppercase font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f97316]`}
              >
                <span className="relative flex items-center justify-center shrink-0">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inline-flex h-full w-full rounded-full bg-white/55 animate-ping"
                  />
                  <BellRing className="relative w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
                </span>
                <span>{t(language, 'events.hudAlertLabel')}</span>
                <span className="px-1.5 py-0.5 rounded bg-[#7c2d12]/40 text-white dt-font-mono text-[10px] sm:text-xs font-bold leading-none normal-case">
                  {formatEventCountdown(remainingEventMinutes)}
                </span>
              </button>
            )}

            {visibleEffects.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {visibleEffects.map((eff) => {
                  const isGood =
                    eff.kind === 'vehicle_wear_pct' ? eff.valuePct < 0 : eff.valuePct > 0;
                  const EffIcon =
                    eff.kind === 'offer_rate_pct'
                      ? DollarSign
                      : eff.kind === 'courier_speed_pct'
                        ? Gauge
                        : Wrench;
                  const sign = eff.valuePct > 0 ? '+' : '';
                  const remainingShort = formatEffectRemainingShort(
                    eff.expiresAtMinutes - gameMinutes,
                    language
                  );
                  const tooltipText = `${t(language, eff.labelKey as TranslationKey)} (${sign}${eff.valuePct}%, ${remainingShort})`;

                  return (
                    <div
                      key={eff.id}
                      title={tooltipText}
                      aria-label={tooltipText}
                      className={`${interactiveClass} h-7 sm:h-8 [@media(max-height:540px)]:h-6 px-2 [@media(max-height:540px)]:px-1.5 rounded-lg border-[1.5px] shadow-[0_2px_0_rgba(72,54,36,0.28)] text-[10px] sm:text-xs [@media(max-height:540px)]:text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        isGood
                          ? 'bg-[#f4fbf6] border-[#15803d] text-[#166534]'
                          : 'bg-[#fef4f4] border-[#b91c1c] text-[#b91c1c]'
                      }`}
                    >
                      <EffIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                      <span className="dt-font-mono">
                        {sign}
                        {eff.valuePct}%
                      </span>
                      <span className="dt-font-hand text-[11px] sm:text-xs opacity-90">{remainingShort}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Right Top Action Cluster: Settings + Orders + Company + FPS badge */}
      <div className="fixed right-2 sm:right-3 [@media(max-height:540px)]:right-1.5 top-2 min-[1360px]:top-3.5 z-20 flex flex-col sm:flex-row items-end sm:items-start gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 [@media(max-height:540px)]:gap-1 pointer-events-none">
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenSettings();
          }}
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          aria-label={settingsLabel}
          className={`${interactiveClass} order-2 sm:order-1 min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[49px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[49px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:min-w-0 [@media(max-height:540px)]:h-8 [@media(max-height:540px)]:w-8 rounded-xl [@media(max-height:540px)]:rounded-lg flex items-center justify-center shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] dt-btn-hud ${settingsOpen
            ? 'dt-btn-accent'
            : 'dt-btn-paper'
            }`}
        >
          <Settings
            className="w-4 h-4 [@media(min-width:1024px)_and_(min-height:541px)]:w-[18px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[18px] [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0"
            aria-hidden="true"
          />
        </button>

        <div className="order-1 sm:order-2 flex flex-col items-end gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 [@media(max-height:540px)]:gap-1 pointer-events-none">
          <div className="flex flex-col items-stretch gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 [@media(max-height:540px)]:gap-1 shrink-0 pointer-events-none">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenOrders();
              }}
              aria-haspopup="dialog"
              aria-expanded={ordersOpen}
              aria-label={
                unreadOffersCount > 0
                  ? t(language, 'hud.ordersUnreadAria', { count: unreadOffersCount })
                  : ordersLabel
              }
              className={`relative ${interactiveClass} min-h-[40px] min-w-[40px] sm:min-h-[44px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[49px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:min-w-0 [@media(max-height:540px)]:h-8 px-2.5 sm:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:px-[18px] [@media(max-height:540px)]:px-2 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(max-height:540px)]:py-1 rounded-xl [@media(max-height:540px)]:rounded-lg text-sm sm:text-base [@media(min-width:1024px)_and_(min-height:541px)]:text-[17px] [@media(max-height:540px)]:text-xs dt-font-display uppercase font-extrabold flex items-center justify-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 [@media(max-height:540px)]:gap-1 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] dt-btn-hud ${ordersOpen
                ? 'dt-btn-accent'
                : 'dt-btn-paper border-l-[4px] border-l-[#ea580c]'
                }`}
            >
              <Files className={`w-4 h-4 [@media(min-width:1024px)_and_(min-height:541px)]:w-[18px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[18px] [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0 ${ordersOpen ? 'text-white' : 'text-[#c2410c]'}`} aria-hidden="true" />
              <span className="hidden sm:inline">{ordersLabel}</span>
              {unreadOffersCount > 0 && (
                <span
                  aria-hidden="true"
                  className="dt-wax-badge dt-font-mono absolute -top-1.5 -right-1.5 [@media(max-height:540px)]:-top-1 [@media(max-height:540px)]:-right-1 min-w-[20px] h-5 [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[22px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[22px] [@media(max-height:540px)]:min-w-[16px] [@media(max-height:540px)]:h-4 px-1.5 [@media(max-height:540px)]:px-1 rounded-full text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs [@media(max-height:540px)]:text-[10px] font-bold leading-none flex items-center justify-center pointer-events-none"
                >
                  {unreadOffersCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenCompany();
              }}
              aria-haspopup="dialog"
              aria-expanded={companyOpen}
              aria-label={companyLabel}
              className={`${interactiveClass} min-h-[40px] min-w-[40px] sm:min-h-[44px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[49px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:min-w-0 [@media(max-height:540px)]:h-8 px-2.5 sm:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:px-[18px] [@media(max-height:540px)]:px-2 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(max-height:540px)]:py-1 rounded-xl [@media(max-height:540px)]:rounded-lg text-sm sm:text-base [@media(min-width:1024px)_and_(min-height:541px)]:text-[17px] [@media(max-height:540px)]:text-xs dt-font-display uppercase font-extrabold flex items-center justify-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 [@media(max-height:540px)]:gap-1 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] dt-btn-hud ${companyOpen
                ? 'dt-btn-accent'
                : 'dt-btn-paper border-l-[4px] border-l-[#1d4ed8]'
                }`}
            >
              <Building2 className={`w-4 h-4 [@media(min-width:1024px)_and_(min-height:541px)]:w-[18px] [@media(min-width:1024px)_and_(min-height:541px)]:h-[18px] [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0 ${companyOpen ? 'text-white' : 'text-[#1d4ed8]'}`} aria-hidden="true" />
              <span className="hidden sm:inline">{companyLabel}</span>
            </button>
          </div>

          {showFpsCounter && (
            <div
              aria-label={
                fps !== null
                  ? t(language, 'hud.fpsAria', { fps })
                  : t(language, 'hud.fpsMeasuringAria')
              }
              className="pointer-events-none select-none px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md bg-[#fcf7ec]/95 border border-[#7a6650] shadow-[0_1.5px_0_rgba(74,56,39,0.45)] text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold dt-font-mono leading-tight flex items-center gap-1"
            >
              <span
                className={
                  fps === null
                    ? 'text-[#766654]'
                    : fps >= 50
                      ? 'text-[#15803d]'
                      : fps >= 30
                        ? 'text-[#b45309]'
                        : 'text-[#b91c1c]'
                }
              >
                {fps ?? '--'}
              </span>
              <span className="text-[#5c4e3f] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[11px]">FPS</span>
              <span
                className={`text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[10px] font-bold tracking-tight ${
                  rendererMode === 'webgl' ? 'text-[#166534]' : 'text-[#b45309]'
                }`}
              >
                {rendererMode === 'webgl' ? 'GL' : '2D'}
              </span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
});
