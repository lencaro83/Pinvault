import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error);
    let friendly = 'Something went wrong while loading PinVault.';
    if (raw.includes('Quota exceeded')) {
      friendly = 'Daily Firestore free-tier quota was reached. Quota resets at midnight Pacific time.';
    } else if (raw.includes('permission-denied') || raw.includes('insufficient permissions')) {
      friendly = 'Cloud sync permission check failed. Please sign in again with your Google account.';
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: unknown) {
    console.error('PinVault ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="disney-night-sky flex min-h-screen items-center justify-center p-6 text-[#FAF6EC]">
        <div className="w-full max-w-md rounded-2xl border border-[#E6BC5C]/30 bg-[#0F1D3D] p-6 text-center shadow-2xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#E09F3E]/40 bg-[#E09F3E]/15 text-[#E6BC5C]">
            <AlertTriangle size={22} />
          </div>
          <h1 className="mt-4 font-display text-lg font-bold text-white">Sync Interrupted</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#B4C4E4]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-xs font-bold text-[#081228] hover:bg-[#F2CE78]"
          >
            <RefreshCw size={14} />
            <span>Reload PinVault</span>
          </button>
        </div>
      </div>
    );
  }
}
