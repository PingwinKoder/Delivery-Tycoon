import React, { useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  DollarSign,
  Files,
  Fuel,
  Gauge,
  HelpCircle,
  Scale,
  Smile,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import { getRandomEventDefinition, scaleEventMoney } from '../data/randomEvents';
import { t, type TranslationKey } from '../i18n/translations';
import type {
  ActiveRandomEvent,
  ActiveTemporaryEffect,
  OrderEconomyState,
  RandomEventResolution,
} from '../types/orders';
import { MINUTES_PER_DAY } from '../utils/gameClock';
import { formatCurrencyUsd } from '../utils/orderEconomy';
import type { SupportedLanguage } from '../utils/settingsSystem';

interface RandomEventModalProps {
  isOpen: boolean;
  language: SupportedLanguage;
  economyState: OrderEconomyState;
  gameMinutes: number;
  activeEvent: ActiveRandomEvent | null;
  resolution: RandomEventResolution | null;
  onSelectChoice: (choiceId: string) => void;
  onContinue: () => void;
  onMinimize?: () => void;
}

function formatEffectDurationDays(expiresAtMinutes: number, currentMinutes: number, lang: SupportedLanguage): string {
  const days = Math.max(1, Math.round((expiresAtMinutes - currentMinutes) / MINUTES_PER_DAY));
  return days === 1
    ? t(lang, 'orders.durationDaysOne')
    : t(lang, 'orders.durationDaysMany', { days });
}

function isPositiveTemporaryEffect(eff: ActiveTemporaryEffect): boolean {
  // For vehicle wear, negative percentage means LESS wear (good!). For rate & speed, positive is good.
  if (eff.kind === 'vehicle_wear_pct') {
    return eff.valuePct < 0;
  }
  return eff.valuePct > 0;
}

export const RandomEventModal: React.FC<RandomEventModalProps> = ({
  isOpen,
  language,
  economyState,
  gameMinutes,
  activeEvent,
  resolution,
  onSelectChoice,
  onContinue,
  onMinimize,
}) => {
  const eventId = resolution?.eventId ?? activeEvent?.id ?? null;
  const canMinimize =
    !resolution &&
    activeEvent !== null &&
    gameMinutes < activeEvent.autoOpenAtMinutes &&
    typeof onMinimize === 'function';

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (resolution) {
          e.preventDefault();
          onContinue();
        } else if (canMinimize && onMinimize) {
          e.preventDefault();
          onMinimize();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, resolution, canMinimize, onContinue, onMinimize]);

  if (!isOpen || !eventId) return null;

  const def = getRandomEventDefinition(eventId);
  const toneStyles =
    def.tone === 'opportunity'
      ? {
          border: 'border-amber-400/55',
          iconBg: 'bg-amber-500/15 border-amber-400/45 text-amber-300',
          badge: 'bg-amber-500/15 border-amber-400/45 text-amber-200',
          labelKey: 'events.tone.opportunity' as const,
          Icon: Sparkles,
        }
      : def.tone === 'crisis'
        ? {
            border: 'border-rose-400/55',
            iconBg: 'bg-rose-500/15 border-rose-400/45 text-rose-300',
            badge: 'bg-rose-500/15 border-rose-400/45 text-rose-200',
            labelKey: 'events.tone.crisis' as const,
            Icon: AlertTriangle,
          }
        : {
            border: 'border-sky-400/55',
            iconBg: 'bg-sky-500/15 border-sky-400/45 text-sky-300',
            badge: 'bg-sky-500/15 border-sky-400/45 text-sky-200',
            labelKey: 'events.tone.dilemma' as const,
            Icon: Scale,
          };

  const ToneIcon = toneStyles.Icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="random-event-heading"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className={`w-[94vw] max-w-lg max-h-[90vh] flex flex-col rounded-xl bg-slate-900/95 border ${toneStyles.border} shadow-2xl overflow-hidden text-slate-100 touch-auto`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-5 sm:py-3.5 bg-[#182030] border-b border-slate-700/85">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg border flex items-center justify-center shrink-0 ${toneStyles.iconBg}`}
            >
              <ToneIcon className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 mb-0.5">
                <span
                  className={`px-1.5 py-[1px] rounded border text-[9px] sm:text-[11px] font-bold uppercase tracking-wide ${toneStyles.badge}`}
                >
                  {t(language, toneStyles.labelKey)}
                </span>
                <span className="text-[10px] sm:text-xs font-mono-nums text-emerald-400 font-semibold">
                  {formatCurrencyUsd(economyState.balance)}
                </span>
              </div>
              <h2
                id="random-event-heading"
                className="text-sm sm:text-base font-extrabold text-slate-100 leading-tight truncate"
              >
                {t(language, def.titleKey)}
              </h2>
            </div>
          </div>

          {canMinimize && onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label={t(language, 'events.minimizeAria')}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="overflow-y-auto overscroll-contain p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
          {!resolution ? (
            <>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                {t(language, def.descriptionKey)}
              </p>

              {/* Mystery Choice Buttons (no spoilers — only decision label, upfront cost & optional dependency hint) */}
              <div className="space-y-2 sm:space-y-2.5 pt-1">
                {def.choices.map((choice) => {
                  const scaledCost = scaleEventMoney(
                    choice.baseUpfrontCost,
                    economyState.reputationLevel
                  );
                  const canAfford = scaledCost <= 0 || economyState.balance >= scaledCost;
                  const missing = Math.max(0, scaledCost - economyState.balance);

                  return (
                    <button
                      key={choice.id}
                      type="button"
                      disabled={!canAfford}
                      onClick={() => {
                        if (canAfford) {
                          onSelectChoice(choice.id);
                        }
                      }}
                      className={`w-full text-left rounded-lg border px-3 py-2.5 sm:px-4 sm:py-3 transition-colors touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                        canAfford
                          ? 'bg-[#182234] hover:bg-[#1f2c44] border-slate-700/90 hover:border-amber-400/70 cursor-pointer'
                          : 'bg-slate-900/75 border-slate-800 opacity-65 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-bold text-slate-100 leading-snug">
                          {t(language, choice.labelKey)}
                        </span>
                        {scaledCost > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] sm:text-xs font-bold font-mono-nums whitespace-nowrap shrink-0 ${
                              canAfford
                                ? 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                                : 'bg-slate-800 border-slate-700 text-rose-400'
                            }`}
                          >
                            -{formatCurrencyUsd(scaledCost, false)}
                          </span>
                        )}
                      </div>

                      {(choice.outcomeHintKey || !canAfford) && (
                        <div className="mt-1 flex items-center justify-between gap-2 flex-wrap">
                          {choice.outcomeHintKey && (
                            <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs text-slate-400">
                              <HelpCircle className="w-3 h-3 text-sky-400 shrink-0" aria-hidden="true" />
                              <span>{t(language, choice.outcomeHintKey)}</span>
                            </span>
                          )}
                          {!canAfford && (
                            <span className="text-[10px] sm:text-xs font-mono-nums text-rose-400 font-semibold">
                              {t(language, 'company.missingFunds', {
                                amount: formatCurrencyUsd(missing, false),
                              })}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {/* Outcome Summary */}
              <div
                className={`rounded-lg border p-3 sm:p-3.5 ${
                  resolution.succeeded
                    ? 'bg-emerald-950/30 border-emerald-500/40'
                    : 'bg-rose-950/30 border-rose-500/40'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  {resolution.succeeded ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                  )}
                  <span
                    className={`text-xs sm:text-sm font-bold ${
                      resolution.succeeded ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {t(language, 'events.outcomeHeading')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {t(language, resolution.summaryKey as TranslationKey, resolution.summaryParams)}
                </p>
              </div>

              {/* Actual Outcome Badges */}
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {resolution.cashDelta !== 0 && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] sm:text-xs font-bold font-mono-nums ${
                      resolution.cashDelta > 0
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-400/45 text-rose-300'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {resolution.cashDelta > 0 ? '+' : '-'}
                      {formatCurrencyUsd(Math.abs(resolution.cashDelta), false)}
                    </span>
                  </span>
                )}

                {resolution.satisfactionScore !== undefined && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] sm:text-xs font-bold font-mono-nums ${
                      resolution.satisfactionScore >= 80
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                        : resolution.satisfactionScore >= 50
                          ? 'bg-amber-500/15 border-amber-400/45 text-amber-300'
                          : 'bg-rose-500/15 border-rose-400/45 text-rose-300'
                    }`}
                  >
                    <Smile className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeSatisfaction', {
                        score: resolution.satisfactionScore,
                      })}
                    </span>
                  </span>
                )}

                {resolution.extraOffersAdded !== undefined && resolution.extraOffersAdded > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border bg-sky-500/15 border-sky-400/45 text-sky-200 text-[11px] sm:text-xs font-bold font-mono-nums">
                    <Files className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeOffersAdded', {
                        count: resolution.extraOffersAdded,
                      })}
                    </span>
                  </span>
                )}

                {resolution.refueledVehicles !== undefined && resolution.refueledVehicles > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border bg-emerald-500/15 border-emerald-400/45 text-emerald-200 text-[11px] sm:text-xs font-bold font-mono-nums">
                    <Fuel className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeRefueledVehicles', {
                        count: resolution.refueledVehicles,
                      })}
                    </span>
                  </span>
                )}

                {resolution.repairedVehicles !== undefined && resolution.repairedVehicles > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border bg-cyan-500/15 border-cyan-400/45 text-cyan-200 text-[11px] sm:text-xs font-bold font-mono-nums">
                    <Wrench className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeRepairedVehicles', {
                        count: resolution.repairedVehicles,
                      })}
                    </span>
                  </span>
                )}

                {resolution.fuelPriceDelta !== undefined && resolution.fuelPriceDelta !== 0 && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] sm:text-xs font-bold font-mono-nums ${
                      resolution.fuelPriceDelta < 0
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                        : 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                    }`}
                  >
                    {resolution.fuelPriceDelta < 0 ? (
                      <TrendingDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {t(language, 'events.badgeFuelPriceDelta', {
                        delta: `${resolution.fuelPriceDelta < 0 ? '-' : '+'}$${Math.abs(
                          resolution.fuelPriceDelta
                        ).toFixed(2)}`,
                      })}
                    </span>
                  </span>
                )}

                {resolution.appliedEffects?.map((eff) => {
                  const isGood = isPositiveTemporaryEffect(eff);
                  const EffIcon =
                    eff.kind === 'offer_rate_pct'
                      ? DollarSign
                      : eff.kind === 'courier_speed_pct'
                        ? Gauge
                        : Wrench;
                  const sign = eff.valuePct > 0 ? '+' : '';
                  const durationStr = formatEffectDurationDays(
                    eff.expiresAtMinutes,
                    gameMinutes,
                    language
                  );
                  return (
                    <span
                      key={eff.id}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] sm:text-xs font-bold ${
                        isGood
                          ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                          : 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                      }`}
                    >
                      <EffIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t(language, eff.labelKey as TranslationKey)} ({sign}
                        {eff.valuePct}%, {durationStr})
                      </span>
                    </span>
                  );
                })}

                {resolution.cashDelta === 0 &&
                  resolution.satisfactionScore === undefined &&
                  !resolution.extraOffersAdded &&
                  !resolution.refueledVehicles &&
                  !resolution.repairedVehicles &&
                  !resolution.fuelPriceDelta &&
                  (!resolution.appliedEffects || resolution.appliedEffects.length === 0) && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border bg-slate-800 border-slate-700 text-slate-300 text-[11px] sm:text-xs font-semibold">
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t(language, 'events.badgeNoChange')}</span>
                    </span>
                  )}
              </div>

              {/* Continue Button */}
              <div className="pt-2 flex justify-end border-t border-slate-800">
                <button
                  type="button"
                  onClick={onContinue}
                  className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-extrabold transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
                >
                  {t(language, 'events.continueBtn')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
