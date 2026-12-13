import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  FolderOpen,
  LogOut,
  Package,
  Play,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import { getMonthName, t } from '../i18n/translations';
import { formatBalanceUsd, getGameClockDisplay } from '../utils/gameClock';
import {
  SAVE_SLOT_IDS,
  type SaveSlotEntry,
  type SaveSlotId,
} from '../utils/saveSystem';
import {
  type SupportedLanguage,
  requestMobileFullscreen,
} from '../utils/settingsSystem';

export interface StartScreenModalProps {
  isVisible: boolean;
  language: SupportedLanguage;
  slots: Record<SaveSlotId, SaveSlotEntry | null>;
  onStartNewGame: (slotId: SaveSlotId) => void;
  onLoadGame: (slotId: SaveSlotId) => void;
  onDeleteSlot: (slotId: SaveSlotId) => void;
  onOpenSettings: () => void;
}

type StartScreenView = 'menu' | 'load' | 'exited';

function formatSavedTimestamp(isoString: string, lang: SupportedLanguage): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return t(lang, 'save.noDate');
  }
  const locale = lang === 'en' ? 'en-US' : 'pl-PL';
  try {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toLocaleString();
  }
}

export const StartScreenModal: React.FC<StartScreenModalProps> = ({
  isVisible,
  language,
  slots,
  onStartNewGame,
  onLoadGame,
  onDeleteSlot,
  onOpenSettings,
}) => {
  const [view, setView] = useState<StartScreenView>('menu');
  const [confirmDeleteSlotId, setConfirmDeleteSlotId] = useState<SaveSlotId | null>(null);

  const firstFreeSlot = useMemo<SaveSlotId | null>(() => {
    for (const slotId of SAVE_SLOT_IDS) {
      if (slots[slotId] === null) {
        return slotId;
      }
    }
    return null;
  }, [slots]);

  const savedSlotsCount = useMemo(() => {
    let count = 0;
    for (const slotId of SAVE_SLOT_IDS) {
      if (slots[slotId] !== null) count += 1;
    }
    return count;
  }, [slots]);

  // Reset to main menu whenever the Start Screen is shown again (e.g. after Save & Exit)
  useEffect(() => {
    if (isVisible) {
      setView('menu');
      setConfirmDeleteSlotId(null);
    }
  }, [isVisible]);

  // Clear pending delete confirmation if the target slot is removed externally
  useEffect(() => {
    if (confirmDeleteSlotId !== null && slots[confirmDeleteSlotId] === null) {
      setConfirmDeleteSlotId(null);
    }
  }, [confirmDeleteSlotId, slots]);

  // Escape returns from Load view back to Main Menu
  useEffect(() => {
    if (!isVisible || view !== 'load') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setConfirmDeleteSlotId(null);
        setView('menu');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVisible, view]);

  const [isSettledVisible, setIsSettledVisible] = useState<boolean>(isVisible);

  // Release will-change-[opacity] cleanly after the 250ms fade-in completes
  useEffect(() => {
    if (!isVisible) {
      setIsSettledVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setIsSettledVisible(true);
    }, 290);
    return () => window.clearTimeout(timer);
  }, [isVisible]);

  const handleConfirmDelete = (slotId: SaveSlotId) => {
    setConfirmDeleteSlotId(null);
    onDeleteSlot(slotId);
  };

  const handleExitGame = () => {
    setConfirmDeleteSlotId(null);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    try {
      const cap = (
        window as { Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } } }
      ).Capacitor;
      cap?.Plugins?.App?.exitApp?.();
    } catch {
      // Ignore outside native wrapper
    }
    try {
      window.close();
    } catch {
      // Standard browser tabs ignore window.close(); show friendly exit notice below
    }
    setView('exited');
  };

  return (
    <div
      onTransitionEnd={(e) => {
        if (isVisible && e.target === e.currentTarget && e.propertyName === 'opacity') {
          setIsSettledVisible(true);
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3 [@media(max-height:540px)]:p-1.5 transition-opacity duration-[250ms] ease-out touch-none ${
        isVisible
          ? isSettledVisible
            ? 'opacity-100 pointer-events-auto will-change-auto'
            : 'opacity-100 pointer-events-auto will-change-[opacity]'
          : 'opacity-0 pointer-events-none will-change-[opacity]'
      }`}
      role="dialog"
      aria-modal={isVisible}
      aria-hidden={!isVisible}
      aria-labelledby="start-screen-heading"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      {view === 'menu' ? (
        <div className="w-[92vw] max-w-sm [@media(max-height:540px)]:max-w-xs flex flex-col rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto">
          {/* Brand Header */}
          <div className="px-4 py-4 [@media(max-height:540px)]:px-3.5 [@media(max-height:540px)]:py-2.5 dt-kraft-header flex flex-col items-center text-center gap-2 [@media(max-height:540px)]:gap-1">
            <span className="dt-grommet absolute top-2.5 right-2.5 [@media(max-height:540px)]:top-2 [@media(max-height:540px)]:right-2" aria-hidden="true" />
            <div className="w-11 h-11 [@media(max-height:540px)]:w-8 [@media(max-height:540px)]:h-8 rounded-xl bg-[#fbf6ec] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shadow-[0_2px_0_rgba(74,56,39,0.38)]">
              <Package
                className="w-6 h-6 [@media(max-height:540px)]:w-4 [@media(max-height:540px)]:h-4"
                aria-hidden="true"
              />
            </div>
            <div>
              <h1
                id="start-screen-heading"
                className="dt-font-display uppercase text-2xl sm:text-3xl [@media(max-height:540px)]:text-lg font-extrabold tracking-wider text-[#231c16] leading-tight"
              >
                {t(language, 'game.title')}
              </h1>
              <p className="dt-font-hand text-sm [@media(max-height:540px)]:text-xs font-semibold text-[#4a3a2b] mt-0.5 leading-snug">
                {t(language, 'start.subtitle')}
              </p>
            </div>
          </div>

          {/* 3 Primary Menu Buttons */}
          <div className="p-4 [@media(max-height:540px)]:p-2.5 flex flex-col gap-2 [@media(max-height:540px)]:gap-1.5">
            <div className="space-y-1">
              <button
                type="button"
                disabled={firstFreeSlot === null || !isVisible}
                onClick={() => {
                  if (firstFreeSlot !== null) {
                    requestMobileFullscreen();
                    setConfirmDeleteSlotId(null);
                    onStartNewGame(firstFreeSlot);
                  }
                }}
                className={`dt-font-display uppercase tracking-wide w-full py-2.5 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg text-base [@media(max-height:540px)]:text-sm font-extrabold flex items-center justify-center gap-2 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${
                  firstFreeSlot !== null
                    ? 'dt-btn-accent cursor-pointer'
                    : 'dt-btn-disabled'
                }`}
              >
                <Plus className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 shrink-0" aria-hidden="true" />
                <span>{t(language, 'start.newGame')}</span>
              </button>
              {firstFreeSlot === null && (
                <p className="dt-font-hand text-xs [@media(max-height:540px)]:text-[11px] font-semibold text-[#991b1b] bg-[#fef2f2] border border-[#dc2626]/45 rounded px-2 py-0.5 leading-tight text-center">
                  {t(language, 'start.noFreeSlots')}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!isVisible}
              onClick={() => {
                setConfirmDeleteSlotId(null);
                setView('load');
              }}
              className="dt-font-display uppercase tracking-wide w-full py-2.5 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg dt-btn-paper text-base [@media(max-height:540px)]:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <FolderOpen className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 text-[#c2410c] shrink-0" aria-hidden="true" />
              <span>{t(language, 'start.loadGame')}</span>
              <span className="px-1.5 py-0.5 dt-paper-inset text-[10px] font-bold font-mono-nums text-[#5c4e3f] leading-none">
                {savedSlotsCount}/{SAVE_SLOT_IDS.length}
              </span>
            </button>

            <button
              type="button"
              disabled={!isVisible}
              onClick={onOpenSettings}
              className="dt-font-display uppercase tracking-wide w-full py-2.5 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg dt-btn-paper text-base [@media(max-height:540px)]:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <Settings className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5 text-[#c2410c] shrink-0" aria-hidden="true" />
              <span>{t(language, 'start.settings')}</span>
            </button>

            <button
              type="button"
              disabled={!isVisible}
              onClick={handleExitGame}
              className="dt-font-display uppercase tracking-wide w-full py-2 [@media(max-height:540px)]:py-1.5 px-4 rounded-lg bg-[#fbf4ea] hover:bg-[#fee2e2] text-[#b91c1c] hover:text-[#991b1b] border-[1.5px] border-[#b91c1c] shadow-[0_2px_0_rgba(127,29,29,0.4)] active:translate-y-[1px] text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dc2626]"
            >
              <LogOut className="w-3.5 h-3.5 text-[#b91c1c] shrink-0" aria-hidden="true" />
              <span>{t(language, 'start.exitGame')}</span>
            </button>
          </div>
        </div>
      ) : view === 'exited' ? (
        <div className="w-full max-w-sm [@media(max-height:540px)]:max-w-xs rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto p-4 [@media(max-height:540px)]:p-3 text-center space-y-3">
          <div className="dt-paper-card p-3.5 space-y-2.5">
            <span className="dt-tape-strip" aria-hidden="true" />
            <div className="w-11 h-11 rounded-xl bg-[#efe4cf] border-[1.5px] border-[#c2410c]/55 text-[#c2410c] flex items-center justify-center mx-auto">
              <LogOut className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1
                id="start-screen-heading"
                className="dt-font-display uppercase text-xl font-extrabold tracking-wide text-[#231c16]"
              >
                {t(language, 'start.exitTitle')}
              </h1>
              <p className="text-xs text-[#5c4e3f] leading-relaxed">
                {t(language, 'start.exitBrowserHint')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setView('menu')}
            className="dt-font-display uppercase tracking-wide w-full py-2.5 px-4 rounded-lg dt-btn-paper text-base font-extrabold flex items-center justify-center gap-2 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t(language, 'start.exitReturnBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="w-[95vw] max-w-3xl max-h-[92vh] [@media(max-height:540px)]:max-h-[96vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto overscroll-contain">
          {/* Compact Header: Back Button + Load Game Title */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3 [@media(max-height:540px)]:px-3 [@media(max-height:540px)]:py-2 dt-kraft-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 [@media(max-height:540px)]:w-7 [@media(max-height:540px)]:h-7 rounded-lg bg-[#fbf6ec] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.35)]">
                <FolderOpen className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1
                  id="start-screen-heading"
                  className="dt-font-display uppercase text-lg sm:text-xl [@media(max-height:540px)]:text-base font-extrabold tracking-wide text-[#231c16] leading-tight truncate"
                >
                  {t(language, 'start.loadTitle')}
                </h1>
                <p className="dt-font-hand text-xs [@media(max-height:540px)]:text-[11px] font-semibold text-[#4a3a2b] leading-tight truncate">
                  {t(language, 'start.loadSubtitle')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="dt-grommet hidden sm:inline-block" aria-hidden="true" />
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteSlotId(null);
                  setView('menu');
                }}
                className="dt-font-display uppercase tracking-wide px-3 py-1.5 [@media(max-height:540px)]:px-2.5 [@media(max-height:540px)]:py-1 rounded-lg dt-btn-paper text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t(language, 'start.backToMenu')}</span>
              </button>
            </div>
          </div>

          {/* 3 Save Slot Cards */}
          <div
            className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4 [@media(max-height:540px)]:p-2"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <div className="pt-1 grid grid-cols-1 md:grid-cols-3 gap-2.5 [@media(max-height:540px)]:grid-cols-3 [@media(max-height:540px)]:gap-2">
              {SAVE_SLOT_IDS.map((slotId) => {
                const entry = slots[slotId];
                const isConfirmingDelete = confirmDeleteSlotId === slotId;

                if (!entry) {
                  return (
                    <article
                      key={slotId}
                      className="dt-paper-card p-3 [@media(max-height:540px)]:p-2 flex flex-col justify-between gap-2.5 [@media(max-height:540px)]:gap-1.5 min-h-[156px] [@media(max-height:540px)]:min-h-[120px]"
                    >
                      <span className="dt-tape-strip" aria-hidden="true" />
                      <div className="flex items-center justify-between gap-1.5 border-b border-dashed border-[#c9b496] pb-1.5 [@media(max-height:540px)]:pb-1">
                        <span className="dt-font-display uppercase text-sm [@media(max-height:540px)]:text-xs font-extrabold text-[#231c16] tracking-wide">
                          {t(language, 'save.slotLabel', { slot: slotId })}
                        </span>
                        <span className="px-1.5 py-0.5 dt-paper-inset text-[11px] dt-font-hand font-semibold dt-tilt-xs text-[#5c4e3f] leading-none">
                          {t(language, 'save.emptyBadge')}
                        </span>
                      </div>

                      <div className="flex-1 flex flex-col items-center justify-center text-center py-2 [@media(max-height:540px)]:py-0.5">
                        <FolderOpen
                          className="w-5 h-5 text-[#9a866e] mb-1 [@media(max-height:540px)]:w-4 [@media(max-height:540px)]:h-4"
                          aria-hidden="true"
                        />
                        <p className="dt-font-hand text-sm font-semibold text-[#5c4e3f]">
                          {t(language, 'save.emptyBadge')}
                        </p>
                        <p className="text-[10px] text-[#766654] mt-0.5 hidden sm:block [@media(max-height:540px)]:hidden">
                          {t(language, 'save.emptyHint')}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={!isVisible}
                        onClick={() => {
                          requestMobileFullscreen();
                          setConfirmDeleteSlotId(null);
                          onStartNewGame(slotId);
                        }}
                        className="dt-font-display uppercase tracking-wide w-full py-1.5 [@media(max-height:540px)]:py-1 px-2.5 rounded-md dt-btn-accent text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c]"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t(language, 'start.newGame')}</span>
                      </button>
                    </article>
                  );
                }

                const clock = getGameClockDisplay(entry.state.gameMinutes);
                const savedAtLabel = formatSavedTimestamp(entry.updatedAt, language);
                const gameDateLabel = t(language, 'save.calendarTime', {
                  day: clock.dayOfMonth,
                  month: getMonthName(language, clock.monthIndex, false),
                  yearFull: t(language, 'hud.yearFull', { year: clock.year }),
                  time: clock.timeText,
                });

                return (
                  <article
                    key={slotId}
                    className="dt-paper-card p-3 [@media(max-height:540px)]:p-2 flex flex-col justify-between gap-2 [@media(max-height:540px)]:gap-1.5 min-h-[156px] [@media(max-height:540px)]:min-h-[120px]"
                  >
                    <span className="dt-tape-strip" aria-hidden="true" />
                    {/* Slot Header & Real-World Save Date */}
                    <div className="flex items-center justify-between gap-1.5 border-b border-dashed border-[#c9b496] pb-1.5 [@media(max-height:540px)]:pb-1">
                      <span className="dt-font-display uppercase text-sm [@media(max-height:540px)]:text-xs font-extrabold text-[#9a3412] tracking-wide shrink-0">
                        {t(language, 'save.slotLabel', { slot: slotId })}
                      </span>
                      <span
                        className="text-[10px] font-mono-nums text-[#5c4e3f] truncate"
                      >
                        {savedAtLabel}
                      </span>
                    </div>

                    {/* Progress Summary */}
                    <div className="space-y-1.5 [@media(max-height:540px)]:space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1 text-[#231c16] font-semibold font-mono-nums text-[11px] truncate">
                          <Clock className="w-3 h-3 text-[#c2410c] shrink-0" aria-hidden="true" />
                          <span className="truncate">{gameDateLabel}</span>
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-1 dt-paper-inset px-2 py-1">
                        <span className="dt-font-hand text-xs font-semibold text-[#5c4e3f]">
                          {t(language, 'save.cash')}
                        </span>
                        <span
                          className={`text-xs font-extrabold font-mono-nums ${
                            entry.state.cash >= 0 ? 'text-[#166534]' : 'text-[#b91c1c]'
                          }`}
                        >
                          {formatBalanceUsd(entry.state.cash)}
                        </span>
                      </div>
                    </div>

                    {/* Slot Actions: Load + Two-Step Delete Confirmation */}
                    <div className="pt-1.5 border-t border-dashed border-[#c9b496]">
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleConfirmDelete(slotId)}
                            className="dt-font-display uppercase tracking-wide flex-1 py-1.5 [@media(max-height:540px)]:py-1 px-2 rounded-md dt-btn-danger text-xs font-extrabold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#dc2626]"
                          >
                            {t(language, 'save.confirmDelete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSlotId(null)}
                            className="dt-font-display uppercase tracking-wide py-1.5 [@media(max-height:540px)]:py-1 px-2 rounded-md dt-btn-paper text-xs font-bold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c]"
                          >
                            {t(language, 'save.cancel')}
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!isVisible}
                            onClick={() => {
                              requestMobileFullscreen();
                              setConfirmDeleteSlotId(null);
                              onLoadGame(slotId);
                            }}
                            className="dt-font-display uppercase tracking-wide flex-1 py-1.5 [@media(max-height:540px)]:py-1 px-2.5 rounded-md dt-btn-accent text-sm [@media(max-height:540px)]:text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c]"
                          >
                            <Play className="w-3.5 h-3.5 shrink-0 fill-current" aria-hidden="true" />
                            <span>{t(language, 'save.load')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSlotId(slotId)}
                            aria-label={t(language, 'save.deleteAria', { slot: slotId })}
                            className="dt-font-display uppercase tracking-wide py-1.5 [@media(max-height:540px)]:py-1 px-2.5 rounded-md dt-btn-danger-outline text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#dc2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t(language, 'save.delete')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
