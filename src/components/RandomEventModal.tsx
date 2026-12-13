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
          iconBg: 'bg-[#f8f2e6] border-[#c2410c] text-[#b43c09]',
          badge: 'dt-stamp dt-stamp-short',
          labelKey: 'events.tone.opportunity' as const,
          Icon: Sparkles,
        }
      : def.tone === 'crisis'
        ? {
            iconBg: 'bg-[#fef2f2] border-[#b91c1c] text-[#b91c1c]',
            badge: 'dt-stamp text-[#b91c1c] border-[#b91c1c] bg-[#dc2626]/10',
            labelKey: 'events.tone.crisis' as const,
            Icon: AlertTriangle,
          }
        : {
            iconBg: 'bg-[#eff6ff] border-[#1d4ed8] text-[#1d4ed8]',
            badge: 'dt-stamp dt-stamp-long',
            labelKey: 'events.tone.dilemma' as const,
            Icon: Scale,
          };

  const ToneIcon = toneStyles.Icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="random-event-heading"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className="w-[94vw] max-w-lg max-h-[90vh] [@media(max-height:540px)]:max-h-[95vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden touch-auto"
      >
        {/* Dispatch Telegram Header */}
        <div className="dt-kraft-header flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg border-[1.5px] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.3)] ${toneStyles.iconBg}`}
            >
              <ToneIcon className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-0.5">
                <span
                  className={`px-2 py-0.5 text-[10px] sm:text-xs leading-tight ${toneStyles.badge}`}
                >
                  {t(language, toneStyles.labelKey)}
                </span>
                <span className="px-1.5 py-[1px] rounded bg-[#f8f2e6] border border-[#a98d68] text-[10px] sm:text-xs font-mono-nums text-[#166534] font-extrabold">
                  {formatCurrencyUsd(economyState.balance)}
                </span>
              </div>
              <h2
                id="random-event-heading"
                className="dt-font-display uppercase text-base sm:text-xl font-extrabold tracking-wide text-[#231c16] leading-tight truncate"
              >
                {t(language, def.titleKey)}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="dt-grommet" aria-hidden="true" />
            {canMinimize && onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                aria-label={t(language, 'events.minimizeAria')}
                className="p-1.5 rounded-lg dt-btn-paper cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto overscroll-contain p-3.5 sm:p-5 space-y-3 sm:space-y-3.5">
          {!resolution ? (
            <>
              <div className="dt-paper-card p-3 sm:p-3.5">
                <span className="dt-tape-strip" aria-hidden="true" />
                <p className="text-xs sm:text-sm text-[#231c16] leading-relaxed font-medium">
                  {t(language, def.descriptionKey)}
                </p>
              </div>

              {/* Mystery Choice Buttons (no spoilers — only decision label, upfront cost & optional dependency hint) */}
              <div className="space-y-2 sm:space-y-2.5 pt-0.5">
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
                      className={`w-full text-left rounded-lg px-3 py-2.5 sm:px-4 sm:py-3 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${
                        canAfford
                          ? 'dt-btn-paper cursor-pointer'
                          : 'dt-btn-disabled opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-bold text-[#231c16] leading-snug">
                          {t(language, choice.labelKey)}
                        </span>
                        {scaledCost > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] sm:text-xs font-extrabold font-mono-nums whitespace-nowrap shrink-0 ${
                              canAfford
                                ? 'bg-[#dc2626]/10 border-[#b91c1c] text-[#b91c1c]'
                                : 'bg-[#e5d8c0] border-[#a98d68] text-[#b91c1c]'
                            }`}
                          >
                            -{formatCurrencyUsd(scaledCost, false)}
                          </span>
                        )}
                      </div>

                      {(choice.outcomeHintKey || !canAfford) && (
                        <div className="mt-1 flex items-center justify-between gap-2 flex-wrap">
                          {choice.outcomeHintKey && (
                            <span className="inline-flex items-center gap-1 text-xs sm:text-[13px] dt-font-hand text-[#5c4e3f] font-semibold">
                              <HelpCircle className="w-3 h-3 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                              <span>{t(language, choice.outcomeHintKey)}</span>
                            </span>
                          )}
                          {!canAfford && (
                            <span className="text-xs sm:text-[13px] dt-font-hand text-[#b91c1c] font-semibold">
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
              {/* Outcome Summary on cream dispatch slip */}
              <div
                className={`dt-paper-card p-3 sm:p-3.5 border-[1.5px] ${
                  resolution.succeeded
                    ? 'border-[#15803d]'
                    : 'border-[#b91c1c]'
                }`}
              >
                <span className="dt-tape-strip" aria-hidden="true" />
                <div className="flex items-center gap-1.5 mb-1 pb-1 border-b border-dashed border-[#c9b496]">
                  {resolution.succeeded ? (
                    <CheckCircle2 className="w-4 h-4 text-[#15803d] shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#b91c1c] shrink-0" aria-hidden="true" />
                  )}
                  <span
                    className={`dt-font-display uppercase tracking-wide text-sm sm:text-base font-extrabold ${
                      resolution.succeeded ? 'text-[#166534]' : 'text-[#b91c1c]'
                    }`}
                  >
                    {t(language, 'events.outcomeHeading')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#231c16] leading-relaxed font-medium">
                  {t(language, resolution.summaryKey as TranslationKey, resolution.summaryParams)}
                </p>
              </div>

              {/* Actual Outcome Badges */}
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {resolution.cashDelta !== 0 && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] text-[11px] sm:text-xs font-extrabold font-mono-nums ${
                      resolution.cashDelta > 0
                        ? 'bg-[#f4fbf6] border-[#15803d] text-[#166534]'
                        : 'bg-[#fef4f4] border-[#b91c1c] text-[#b91c1c]'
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
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] text-[11px] sm:text-xs font-extrabold font-mono-nums ${
                      resolution.satisfactionScore >= 80
                        ? 'bg-[#f4fbf6] border-[#15803d] text-[#166534]'
                        : resolution.satisfactionScore >= 50
                          ? 'bg-[#fffbeb] border-[#b45309] text-[#92400e]'
                          : 'bg-[#fef4f4] border-[#b91c1c] text-[#b91c1c]'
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
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] bg-[#eff6ff] border-[#1d4ed8] text-[#1d4ed8] text-[11px] sm:text-xs font-extrabold font-mono-nums">
                    <Files className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeOffersAdded', {
                        count: resolution.extraOffersAdded,
                      })}
                    </span>
                  </span>
                )}

                {resolution.refueledVehicles !== undefined && resolution.refueledVehicles > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] bg-[#f4fbf6] border-[#15803d] text-[#166534] text-[11px] sm:text-xs font-extrabold font-mono-nums">
                    <Fuel className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t(language, 'events.badgeRefueledVehicles', {
                        count: resolution.refueledVehicles,
                      })}
                    </span>
                  </span>
                )}

                {resolution.repairedVehicles !== undefined && resolution.repairedVehicles > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] bg-[#eff6ff] border-[#1d4ed8] text-[#1d4ed8] text-[11px] sm:text-xs font-extrabold font-mono-nums">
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
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] text-[11px] sm:text-xs font-extrabold font-mono-nums ${
                      resolution.fuelPriceDelta < 0
                        ? 'bg-[#f4fbf6] border-[#15803d] text-[#166534]'
                        : 'bg-[#fef4f4] border-[#b91c1c] text-[#b91c1c]'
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] text-xs sm:text-[13px] dt-font-hand font-semibold dt-tilt-xs ${
                        isGood
                          ? 'bg-[#f4fbf6] border-[#15803d] text-[#166534]'
                          : 'bg-[#fef4f4] border-[#b91c1c] text-[#b91c1c]'
                      }`}
                    >
                      <EffIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t(language, eff.labelKey as TranslationKey)}{' '}
                        <span className="font-mono-nums font-bold text-[11px]">
                          ({sign}{eff.valuePct}%, {durationStr})
                        </span>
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
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-[1.5px] bg-[#f8f2e6] border-[#a98d68] text-[#5c4e3f] text-xs sm:text-[13px] dt-font-hand font-semibold dt-tilt-xs">
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t(language, 'events.badgeNoChange')}</span>
                    </span>
                  )}
              </div>

              {/* Continue Button */}
              <div className="pt-2.5 flex justify-end border-t border-dashed border-[#8c7051]">
                <button
                  type="button"
                  onClick={onContinue}
                  className="dt-font-display uppercase tracking-wide px-5 py-2 rounded-lg dt-btn-accent text-sm sm:text-base font-extrabold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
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
