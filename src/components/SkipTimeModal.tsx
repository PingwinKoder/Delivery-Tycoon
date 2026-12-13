import React, { useEffect } from 'react';
import { SkipForward, X } from 'lucide-react';
import { getMonthName, getWeekdayName, t } from '../i18n/translations';
import { getGameClockDisplay } from '../utils/gameClock';
import type { SupportedLanguage } from '../utils/settingsSystem';

interface SkipTimeModalProps {
  isOpen: boolean;
  language: SupportedLanguage;
  nextDayMorningMinutes: number;
  onClose: () => void;
  onSkipDay: () => void;
}

export const SkipTimeModal: React.FC<SkipTimeModalProps> = ({
  isOpen,
  language,
  nextDayMorningMinutes,
  onClose,
  onSkipDay,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const nextDayClock = getGameClockDisplay(nextDayMorningMinutes);
  const nextDayWeekday = getWeekdayName(language, nextDayClock.dayIndex, false);
  const nextDayDate = `${nextDayClock.dayOfMonth} ${getMonthName(language, nextDayClock.monthIndex, false)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 [@media(max-height:540px)]:p-2 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skip-time-modal-title"
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className="w-full max-w-md [@media(max-height:540px)]:max-h-[94vh] rounded-2xl [@media(max-height:540px)]:rounded-xl dt-kraft-shell overflow-hidden touch-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="dt-kraft-header flex items-center justify-between gap-2 px-4 sm:px-5 [@media(max-height:540px)]:px-3 py-3 [@media(max-height:540px)]:py-2">
          <div className="flex items-center gap-2 [@media(max-height:540px)]:gap-1.5 min-w-0">
            <div className="w-7 h-7 [@media(max-height:540px)]:w-6 [@media(max-height:540px)]:h-6 rounded-lg bg-[#fbf6ec] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.35)]">
              <SkipForward className="w-3.5 h-3.5 [@media(max-height:540px)]:w-3 [@media(max-height:540px)]:h-3 shrink-0" aria-hidden="true" />
            </div>
            <h2 id="skip-time-modal-title" className="dt-font-display uppercase text-base sm:text-lg [@media(max-height:540px)]:text-sm font-extrabold text-[#231c16] tracking-wide truncate">
              {t(language, 'skipTime.title')}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="dt-grommet" aria-hidden="true" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t(language, 'skipTime.closeAria')}
              className="min-w-[36px] min-h-[36px] [@media(max-height:540px)]:min-w-[30px] [@media(max-height:540px)]:min-h-[30px] p-1.5 rounded-lg flex items-center justify-center dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <X className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Helper description on cream schedule plate */}
        <div className="px-4 sm:px-5 [@media(max-height:540px)]:px-3 pt-4 [@media(max-height:540px)]:pt-3 pb-3 [@media(max-height:540px)]:pb-2">
          <div className="dt-paper-card p-3 [@media(max-height:540px)]:p-2.5 text-xs sm:text-sm [@media(max-height:540px)]:text-xs text-[#5c4e3f] leading-relaxed [@media(max-height:540px)]:leading-snug">
            <span className="dt-tape-strip" aria-hidden="true" />
            <p className="leading-relaxed">
              <span className="dt-font-hand text-sm sm:text-base font-semibold text-[#231c16]">{t(language, 'skipTime.dayLabel')}</span>{' '}
              {t(language, 'skipTime.dayDescPrefix')}
              <span className="inline-flex flex-wrap items-baseline gap-1.5 mx-0.5 px-1.5 py-0.5 rounded bg-[#efe4cf] border border-[#c9b496] align-baseline">
                <span className="dt-font-display uppercase font-extrabold text-[#9a3412] tracking-wide">
                  {nextDayWeekday}
                </span>
                <span className="font-semibold text-[#231c16]">
                  {nextDayDate}
                </span>
                <span className="font-mono-nums font-bold text-[#9a3412] px-1 py-[0.5px] rounded bg-[#fbf6ec] border border-[#b8a080] leading-none">
                  08:00
                </span>
              </span>
              {t(language, 'skipTime.dayDescSuffix')}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="px-4 sm:px-5 [@media(max-height:540px)]:px-3 pb-4 [@media(max-height:540px)]:pb-2.5 pt-2 [@media(max-height:540px)]:pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 [@media(max-height:540px)]:gap-1.5 border-t border-dashed border-[#8c7051]">
          <button
            type="button"
            onClick={onClose}
            className="dt-font-display uppercase tracking-wide min-h-[42px] [@media(max-height:540px)]:min-h-0 px-4 [@media(max-height:540px)]:px-3 py-2 [@media(max-height:540px)]:py-1.5 rounded-lg dt-btn-paper text-sm [@media(max-height:540px)]:text-xs font-extrabold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            {t(language, 'skipTime.cancel')}
          </button>

          <button
            type="button"
            onClick={onSkipDay}
            className="dt-font-display uppercase tracking-wide min-h-[42px] [@media(max-height:540px)]:min-h-0 px-4 [@media(max-height:540px)]:px-3 py-2 [@media(max-height:540px)]:py-1.5 rounded-lg dt-btn-accent text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            <SkipForward className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0" aria-hidden="true" />
            <span>{t(language, 'skipTime.skipDayBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
