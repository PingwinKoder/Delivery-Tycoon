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
  const nextDayText = `${getWeekdayName(language, nextDayClock.dayIndex, false)} | ${nextDayClock.dayOfMonth} ${getMonthName(language, nextDayClock.monthIndex, false)} | 08:00`;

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
            <span className="dt-rivet shrink-0" aria-hidden="true" />
            <SkipForward className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 text-[#9a3412] shrink-0" aria-hidden="true" />
            <h2 id="skip-time-modal-title" className="text-sm sm:text-base [@media(max-height:540px)]:text-sm font-extrabold text-[#231c16] tracking-tight">
              {t(language, 'skipTime.title')}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t(language, 'skipTime.closeAria')}
            className="min-w-[40px] min-h-[40px] [@media(max-height:540px)]:min-w-[32px] [@media(max-height:540px)]:min-h-[32px] p-2 [@media(max-height:540px)]:p-1.5 rounded-lg flex items-center justify-center dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            <X className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Helper description on cream schedule plate */}
        <div className="px-4 sm:px-5 [@media(max-height:540px)]:px-3 pt-4 [@media(max-height:540px)]:pt-2.5 pb-3 [@media(max-height:540px)]:pb-2">
          <div className="dt-paper-card p-3 [@media(max-height:540px)]:p-2 text-xs sm:text-sm [@media(max-height:540px)]:text-xs text-[#5c4e3f] leading-relaxed [@media(max-height:540px)]:leading-snug">
            <p>
              <span className="font-bold text-[#231c16]">{t(language, 'skipTime.dayLabel')}</span>{' '}
              {t(language, 'skipTime.dayDescPrefix')}
              <span className="font-mono-nums font-extrabold text-[#9a3412] px-1 py-[1px] rounded bg-[#efe4cf] border border-[#c9b496]">{nextDayText}</span>
              {t(language, 'skipTime.dayDescSuffix')}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="px-4 sm:px-5 [@media(max-height:540px)]:px-3 pb-4 [@media(max-height:540px)]:pb-2.5 pt-2 [@media(max-height:540px)]:pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 [@media(max-height:540px)]:gap-1.5 border-t border-[#9a7c58]/60">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] [@media(max-height:540px)]:min-h-0 px-4 [@media(max-height:540px)]:px-3 py-2 [@media(max-height:540px)]:py-2 rounded-lg dt-btn-paper text-xs sm:text-sm [@media(max-height:540px)]:text-xs font-bold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            {t(language, 'skipTime.cancel')}
          </button>

          <button
            type="button"
            onClick={onSkipDay}
            className="min-h-[42px] [@media(max-height:540px)]:min-h-0 px-4 [@media(max-height:540px)]:px-3 py-2 [@media(max-height:540px)]:py-2 rounded-lg dt-btn-accent text-xs sm:text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            <SkipForward className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0" aria-hidden="true" />
            <span>{t(language, 'skipTime.skipDayBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
