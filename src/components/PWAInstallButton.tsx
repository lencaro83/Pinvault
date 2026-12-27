import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          compact
            ? 'inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-white/15 bg-[#142449] px-3 py-2 text-xs font-medium text-[#E5ECFA] transition-colors hover:border-[#E6BC5C]/55 hover:text-white'
            : 'inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-xl bg-[#E6BC5C] px-4 py-2.5 text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]'
        }
      >
        {isInstallable ? <Download size={15} /> : <Smartphone size={15} />}
        <span>{isInstallable ? 'Install App' : isIOS ? 'Install on iOS' : 'Get Mobile App'}</span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040917]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E6BC5C]/25 bg-[#0F1D3D] p-6 text-[#FAF6EC] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="pwa-install-title" className="font-display text-lg font-bold text-[#FAF6EC]">
                  Install PinVault on iOS &amp; Android
                </h3>
                <p className="mt-1 text-sm text-[#B4C4E4]">
                  Free, no app store paywalls, works offline in the parks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#B4C4E4] hover:bg-white/5 hover:text-white"
                aria-label="Close install guide"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-sm">
              <div className="rounded-xl border border-white/[0.08] bg-[#142449] p-4">
                <p className="font-semibold text-white">iPhone / iPad (Safari)</p>
                <ol className="mt-2 space-y-2 text-[#B4C4E4]">
                  <li className="flex items-center gap-2">
                    <span className="font-mono-data text-[#E6BC5C]">1.</span>
                    <span>
                      Tap the <Share size={13} className="mx-0.5 inline text-white" /> Share button in Safari.
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="font-mono-data text-[#E6BC5C]">2.</span>
                    <span>Scroll down and select <strong className="text-white">Add to Home Screen</strong>.</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="font-mono-data text-[#E6BC5C]">3.</span>
                    <span>Tap <strong className="text-white">Add</strong> to launch full-screen with camera access.</span>
                  </li>
                </ol>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#142449] p-4">
                <p className="font-semibold text-white">Android (Chrome / Edge)</p>
                <p className="mt-1.5 text-[#B4C4E4]">
                  Open the browser menu (<span className="text-white">⋮</span>) and tap{' '}
                  <strong className="text-white">Install app</strong> or{' '}
                  <strong className="text-white">Add to Home screen</strong>.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 min-h-[44px] w-full rounded-xl bg-[#E6BC5C] text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};
