import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { t } from '../i18n/translations';
import type { SupportedLanguage } from '../utils/settingsSystem';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PWAInstallButtonProps {
  language?: SupportedLanguage;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ language = 'pl' }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [showIOSGuide, setShowIOSGuide] = useState<boolean>(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowIOSGuide(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  if (isInstalled) return null;

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
  };

  if (deferredPrompt) {
    return (
      <button
        type="button"
        onClick={handleInstallClick}
        aria-label={t(language, 'pwa.installAria')}
        className="fixed bottom-3 left-3 [@media(max-height:540px)]:bottom-1.5 [@media(max-height:540px)]:left-1.5 z-20 min-h-[40px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:h-8 px-3 [@media(max-height:540px)]:px-2.5 py-2 [@media(max-height:540px)]:py-1 rounded-xl [@media(max-height:540px)]:rounded-lg dt-btn-paper text-xs [@media(max-height:540px)]:text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
      >
        <Download className="w-3.5 h-3.5 text-[#c2410c] shrink-0" aria-hidden="true" />
        <span>{t(language, 'pwa.install')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label={t(language, 'pwa.installIosAria')}
          className="fixed bottom-3 left-3 [@media(max-height:540px)]:bottom-1.5 [@media(max-height:540px)]:left-1.5 z-20 min-h-[40px] [@media(max-height:540px)]:min-h-0 [@media(max-height:540px)]:h-8 px-3 [@media(max-height:540px)]:px-2.5 py-2 [@media(max-height:540px)]:py-1 rounded-xl [@media(max-height:540px)]:rounded-lg dt-btn-paper text-xs [@media(max-height:540px)]:text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
        >
          <Download className="w-3.5 h-3.5 text-[#c2410c] shrink-0" aria-hidden="true" />
          <span>{t(language, 'pwa.install')}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 [@media(max-height:540px)]:p-2 dt-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-pwa-guide-heading"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl [@media(max-height:540px)]:rounded-xl dt-kraft-shell overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="dt-kraft-header px-4 py-3 [@media(max-height:540px)]:px-3 [@media(max-height:540px)]:py-2 flex items-center justify-between gap-2">
                <h3 id="ios-pwa-guide-heading" className="text-base [@media(max-height:540px)]:text-sm font-extrabold text-[#231c16]">
                  {t(language, 'pwa.iosGuideTitle')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t(language, 'pwa.iosGuideCloseAria')}
                  className="min-w-[36px] min-h-[36px] [@media(max-height:540px)]:min-w-[32px] [@media(max-height:540px)]:min-h-[32px] rounded-lg flex items-center justify-center dt-btn-paper cursor-pointer"
                >
                  <X className="w-4 h-4 [@media(max-height:540px)]:w-3.5 [@media(max-height:540px)]:h-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="p-4 [@media(max-height:540px)]:p-3">
                <ol className="dt-paper-card p-3.5 [@media(max-height:540px)]:p-2.5 text-xs sm:text-sm [@media(max-height:540px)]:text-xs text-[#5c4e3f] space-y-2 [@media(max-height:540px)]:space-y-1.5 list-decimal list-inside">
                  <li>
                    {t(language, 'pwa.iosStep1Pre')}
                    <strong className="text-[#231c16]">{t(language, 'pwa.iosStep1Bold')}</strong>
                    {t(language, 'pwa.iosStep1Post')}
                  </li>
                  <li>
                    {t(language, 'pwa.iosStep2Pre')}
                    <strong className="text-[#231c16]">{t(language, 'pwa.iosStep2Bold1')}</strong>
                    {t(language, 'pwa.iosStep2Mid')}
                    <strong className="text-[#231c16]">{t(language, 'pwa.iosStep2Bold2')}</strong>
                    {t(language, 'pwa.iosStep2Post')}
                  </li>
                </ol>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
