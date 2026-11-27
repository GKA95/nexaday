import React, {useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {Download, Monitor, Smartphone, WifiOff, X} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../lib/pwa';
import {NEXA_EASE} from './MotionPrimitives';

export const PWAInstallButton: React.FC<{
  variant?: 'primary' | 'outline' | 'compact';
  className?: string;
}> = ({variant = 'outline', className = ''}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide install triggers when already running in installed standalone mode
  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const baseStyles =
    variant === 'primary'
      ? 'bg-[#2563EB] text-white hover:bg-blue-700'
      : variant === 'compact'
        ? 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700'
        : 'border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${baseStyles} ${className}`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className={variant === 'compact' ? 'hidden xs:inline sm:inline' : ''}>
          {isInstallable ? 'Install' : 'Install App'}
        </span>
        {variant === 'compact' && <span className="xs:hidden sm:hidden">Install</span>}
      </button>

      <AnimatePresence>
        {showGuide && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.18}}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-guide-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowGuide(false);
            }}
          >
            <motion.div
              initial={{opacity: 0, y: 24, scale: 0.97}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 24, scale: 0.97}}
              transition={{duration: 0.24, ease: NEXA_EASE}}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 p-6 shadow-xl"
            >
            <div className="flex items-center justify-between gap-4">
              <h3
                id="pwa-guide-title"
                className="text-lg font-semibold text-[#101828] dark:text-white"
              >
                Install NexaDay on Your Device
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm text-slate-600 dark:text-slate-300">
              {isIOS ? (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 font-semibold text-[#101828] dark:text-white">
                    <Smartphone className="w-4 h-4 text-[#2563EB]" />
                    <span>iPhone & iPad (Safari)</span>
                  </div>
                  <ol className="mt-2 list-decimal list-inside space-y-1.5">
                    <li>Open NexaDay in Safari.</li>
                    <li>
                      Tap the <strong>Share</strong> icon in the Safari toolbar.
                    </li>
                    <li>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </li>
                    <li>Tap Add to launch NexaDay like a native mobile app.</li>
                  </ol>
                </div>
              ) : (
                <>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 font-semibold text-[#101828] dark:text-white">
                      <Smartphone className="w-4 h-4 text-[#2563EB]" />
                      <span>Android (Google Chrome)</span>
                    </div>
                    <ol className="mt-2 list-decimal list-inside space-y-1">
                      <li>Tap the three-dot browser menu in Chrome.</li>
                      <li>
                        Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                      </li>
                    </ol>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 font-semibold text-[#101828] dark:text-white">
                      <Monitor className="w-4 h-4 text-[#7C3AED]" />
                      <span>Desktop (Chrome / Edge)</span>
                    </div>
                    <p className="mt-2">
                      Click the install icon on the right side of your browser address bar, or open
                      the browser menu and choose <strong>Install NexaDay</strong>.
                    </p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#101828] dark:bg-white text-white dark:text-[#101828] font-medium text-sm"
            >
              Done
            </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Offline Mode — Local workspace active</span>
    </div>
  );
};
