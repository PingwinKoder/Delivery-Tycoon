import React, { useEffect, useState } from 'react';
import {
  Activity,
  Gauge,
  Globe,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  Music,
  Settings,
  Signpost,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, t } from '../i18n/translations';
import {
  type GameSettings,
  MOBILE_MAX_FPS_OPTIONS,
  PC_MAX_FPS_OPTIONS,
  isMobileTouchDevice,
} from '../utils/settingsSystem';

export type SettingsOpenedFrom = 'start' | 'game';
type SettingsTab = 'audio' | 'graphics';

export interface SettingsModalProps {
  isOpen: boolean;
  openedFrom: SettingsOpenedFrom;
  settings: GameSettings;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onRequestExitToMenu?: () => void;
  onClose: () => void;
}

function isDesktopEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  return !isMobileTouchDevice();
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  openedFrom,
  settings,
  onUpdateSettings,
  onRequestExitToMenu,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('audio');
  const [isDesktop, setIsDesktop] = useState<boolean>(() => isDesktopEnvironment());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  // Refresh desktop detection and fullscreen status whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    setIsDesktop(isDesktopEnvironment());
    setIsFullscreen(Boolean(document.fullscreenElement));
  }, [isOpen]);

  // Keep desktop detection synced on resize / orientation change
  useEffect(() => {
    if (!isOpen) return;

    const handleResize = () => {
      setIsDesktop(isDesktopEnvironment());
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOpen]);

  // Synchronize fullscreen button state with native browser Fullscreen API (including Esc exits)
  useEffect(() => {
    if (!isOpen) return;

    const syncFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    syncFullscreen();
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, [isOpen]);

  // Escape closes Settings modal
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

  const lang = settings.language;
  const effectiveTab: SettingsTab = activeTab;

  const handleSetWindowed = () => {
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      document.exitFullscreen().catch(() => { });
    }
  };

  const handleSetFullscreen = () => {
    if (
      !document.fullscreenElement &&
      typeof document.documentElement.requestFullscreen === 'function'
    ) {
      document.documentElement.requestFullscreen().catch(() => { });
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-heading"
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className="w-[92vw] max-w-md [@media(min-width:1024px)_and_(min-height:541px)]:max-w-[580px] max-h-[92vh] [@media(max-height:540px)]:max-h-[95vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 px-2.5 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-3.5 dt-kraft-header">
          <div className="flex items-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 min-w-0">
            <div className="w-6 h-6 [@media(min-width:1024px)_and_(min-height:541px)]:w-10 [@media(min-width:1024px)_and_(min-height:541px)]:h-10 rounded-lg bg-[#fbf6ec] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.35)]">
              <Settings className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="settings-modal-heading"
                className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-2xl font-extrabold tracking-wide text-[#231c16] leading-tight truncate"
              >
                {t(lang, 'settings.title')}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 shrink-0">
            <span className="dt-grommet" aria-hidden="true" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t(lang, 'settings.closeAria')}
              className="min-w-[26px] min-h-[26px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[38px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[38px] p-1 [@media(min-width:1024px)_and_(min-height:541px)]:p-1.5 rounded-lg flex items-center justify-center shrink-0 dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <X className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Top Tabs: Audio & Graphics available on both PC and mobile */}
        <div
          role="tablist"
          aria-label={t(lang, 'settings.title')}
          className="flex items-end gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 px-2.5 pt-1.5 pb-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pb-0 dt-folder-tabs-bar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'audio'}
            onClick={() => setActiveTab('audio')}
            className={`dt-font-display uppercase tracking-wide flex-1 py-1.5 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold flex items-center justify-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${effectiveTab === 'audio'
              ? 'dt-folder-tab-active'
              : 'dt-folder-tab'
              }`}
          >
            <Volume2 className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
            <span>{t(lang, 'settings.tabAudio')}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'graphics'}
            onClick={() => setActiveTab('graphics')}
            className={`dt-font-display uppercase tracking-wide flex-1 py-1.5 px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold flex items-center justify-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${effectiveTab === 'graphics'
              ? 'dt-folder-tab-active'
              : 'dt-folder-tab'
              }`}
          >
            <Monitor className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
            <span>{t(lang, 'settings.tabGraphics')}</span>
          </button>
        </div>
        <div className="dt-folder-stack" aria-hidden="true" />

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-5 space-y-2 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3.5">
          {effectiveTab === 'audio' ? (
            <>
              {/* SFX Volume */}
              <div className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                <span className="dt-tape-strip" aria-hidden="true" />
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-sfx-volume"
                    className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16]"
                  >
                    {settings.sfxVolume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#8a7965] shrink-0" aria-hidden="true" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                    )}
                    <span>{t(lang, 'settings.sfxVolume')}</span>
                  </label>
                  <span className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 dt-paper-inset text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold font-mono-nums text-[#9a3412] min-w-[38px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[54px] text-center">
                    {settings.sfxVolume}%
                  </span>
                </div>

                <input
                  id="settings-sfx-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={settings.sfxVolume}
                  onChange={(e) => onUpdateSettings({ sfxVolume: Number(e.target.value) })}
                  className="w-full h-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-2.5 rounded-lg appearance-none bg-[#dfd1b8] border border-[#b8a080] accent-[#ea580c] cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
                />
              </div>

              {/* Music Volume */}
              <div className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-music-volume"
                    className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16]"
                  >
                    <Music
                      className={`w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 shrink-0 ${settings.musicVolume === 0 ? 'text-[#8a7965]' : 'text-[#c2410c]'
                        }`}
                      aria-hidden="true"
                    />
                    <span>{t(lang, 'settings.musicVolume')}</span>
                  </label>
                  <span className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 dt-paper-inset text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-bold font-mono-nums text-[#9a3412] min-w-[38px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[54px] text-center">
                    {settings.musicVolume}%
                  </span>
                </div>

                <input
                  id="settings-music-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={settings.musicVolume}
                  onChange={(e) => onUpdateSettings({ musicVolume: Number(e.target.value) })}
                  className="w-full h-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-2.5 rounded-lg appearance-none bg-[#dfd1b8] border border-[#b8a080] accent-[#ea580c] cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
                />
              </div>

              {/* Language Selector — strictly visible ONLY when opened from Start Screen */}
              {openedFrom === 'start' && (
                <div className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                  <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16]">
                    <Globe className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                    <span>{t(lang, 'settings.language')}</span>
                  </div>

                  <div
                    role="group"
                    aria-label={t(lang, 'settings.language')}
                    className="grid grid-cols-2 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3"
                  >
                    {SUPPORTED_LANGUAGES.map((entry) => {
                      const isSelected = settings.language === entry.code;
                      return (
                        <button
                          key={entry.code}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onUpdateSettings({ language: entry.code })}
                          className={`dt-font-display uppercase tracking-wide py-1.5 px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${isSelected
                            ? 'dt-btn-accent'
                            : 'dt-btn-paper'
                            }`}
                        >
                          {entry.nativeLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Graphics Tab: compact horizontal rows with option pills on the right */
            <>
              {isDesktop && (
                <div className="dt-paper-card px-2.5 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 flex items-center justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  <span className="dt-tape-strip" aria-hidden="true" />
                  <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] min-w-0">
                    <Monitor className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                    <span className="truncate">{t(lang, 'settings.displayMode')}</span>
                  </div>

                  <div
                    role="group"
                    aria-label={t(lang, 'settings.displayMode')}
                    className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0"
                  >
                    <button
                      type="button"
                      aria-pressed={!isFullscreen}
                      onClick={handleSetWindowed}
                      className={`dt-font-display uppercase tracking-wide py-1 px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold flex items-center justify-center gap-1 cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${!isFullscreen
                        ? 'dt-btn-accent'
                        : 'dt-btn-paper'
                        }`}
                    >
                      <Minimize2 className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t(lang, 'settings.windowed')}</span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={isFullscreen}
                      onClick={handleSetFullscreen}
                      className={`dt-font-display uppercase tracking-wide py-1 px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold flex items-center justify-center gap-1 cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${isFullscreen
                        ? 'dt-btn-accent'
                        : 'dt-btn-paper'
                        }`}
                    >
                      <Maximize2 className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t(lang, 'settings.fullscreen')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Max FPS Limit */}
              <div className="dt-paper-card px-2.5 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                {!isDesktop && <span className="dt-tape-strip" aria-hidden="true" />}
                <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] min-w-0">
                  <Gauge className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                  <span className="truncate">{t(lang, 'settings.maxFps')}</span>
                </div>

                {isDesktop ? (
                  <div
                    role="group"
                    aria-label={t(lang, 'settings.maxFps')}
                    className="flex items-center gap-1 shrink-0"
                  >
                    {PC_MAX_FPS_OPTIONS.map((option) => {
                      const isSelected = settings.pcMaxFps === option;
                      const label =
                        option === 'unlimited' ? t(lang, 'settings.fpsUnlimited') : `${option}`;
                      return (
                        <button
                          key={String(option)}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onUpdateSettings({ pcMaxFps: option })}
                          className={`py-1 px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 rounded-lg text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${isSelected
                            ? 'dt-btn-accent'
                            : 'dt-btn-paper'
                            }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    role="group"
                    aria-label={t(lang, 'settings.maxFps')}
                    className="flex items-center gap-1 shrink-0"
                  >
                    {MOBILE_MAX_FPS_OPTIONS.map((option) => {
                      const isSelected = settings.mobileMaxFps === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onUpdateSettings({ mobileMaxFps: option })}
                          className={`py-1 px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 rounded-lg text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${isSelected
                            ? 'dt-btn-accent'
                            : 'dt-btn-paper'
                            }`}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Show FPS Counter Toggle */}
              <div className="dt-paper-card px-2.5 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 flex items-center justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] min-w-0">
                  <Activity className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                  <span className="truncate">{t(lang, 'settings.showFpsCounter')}</span>
                </div>

                <div
                  role="group"
                  aria-label={t(lang, 'settings.showFpsCounter')}
                  className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    aria-pressed={settings.showFpsCounter}
                    onClick={() => onUpdateSettings({ showFpsCounter: true })}
                    className={`dt-font-display uppercase tracking-wide py-1 px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${settings.showFpsCounter
                      ? 'dt-btn-accent'
                      : 'dt-btn-paper'
                      }`}
                  >
                    {t(lang, 'settings.toggleOn')}
                  </button>

                  <button
                    type="button"
                    aria-pressed={!settings.showFpsCounter}
                    onClick={() => onUpdateSettings({ showFpsCounter: false })}
                    className={`dt-font-display uppercase tracking-wide py-1 px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${!settings.showFpsCounter
                      ? 'dt-btn-accent'
                      : 'dt-btn-paper'
                      }`}
                  >
                    {t(lang, 'settings.toggleOff')}
                  </button>
                </div>
              </div>

              {/* Show Street Names on Map Toggle */}
              <div className="dt-paper-card px-2.5 py-2 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 flex items-center justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-semibold text-[#231c16] min-w-0">
                  <Signpost className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                  <span className="truncate">{t(lang, 'settings.showStreetNames')}</span>
                </div>

                <div
                  role="group"
                  aria-label={t(lang, 'settings.showStreetNames')}
                  className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    aria-pressed={settings.showStreetNames}
                    onClick={() => onUpdateSettings({ showStreetNames: true })}
                    className={`dt-font-display uppercase tracking-wide py-1 px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${settings.showStreetNames
                      ? 'dt-btn-accent'
                      : 'dt-btn-paper'
                      }`}
                  >
                    {t(lang, 'settings.toggleOn')}
                  </button>

                  <button
                    type="button"
                    aria-pressed={!settings.showStreetNames}
                    onClick={() => onUpdateSettings({ showStreetNames: false })}
                    className={`dt-font-display uppercase tracking-wide py-1 px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold cursor-pointer touch-manipulation whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${!settings.showStreetNames
                      ? 'dt-btn-accent'
                      : 'dt-btn-paper'
                      }`}
                  >
                    {t(lang, 'settings.toggleOff')}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Exit to Main Menu button (visible only during active gameplay) */}
          {openedFrom === 'game' && onRequestExitToMenu && (
            <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#8c7051]">
              <button
                type="button"
                onClick={onRequestExitToMenu}
                className="dt-font-display uppercase tracking-wide w-full py-1.5 px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 rounded-lg bg-[#fbf4ea] hover:bg-[#fee2e2] text-[#b91c1c] hover:text-[#991b1b] border-[1.5px] border-[#b91c1c] shadow-[0_2px_0_rgba(127,29,29,0.4)] active:translate-y-[1px] text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold flex items-center justify-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dc2626]"
              >
                <LogOut className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 shrink-0" aria-hidden="true" />
                <span>{t(lang, 'settings.exitToMenu')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
