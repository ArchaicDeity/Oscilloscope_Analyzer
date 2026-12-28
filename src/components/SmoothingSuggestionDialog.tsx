import React from 'react';
import { AlertTriangle, ChevronRight, Waves } from 'lucide-react';
import type { SmoothingRecommendation } from '@/lib/models/workspace';

interface SmoothingSuggestionDialogProps {
  open: boolean;
  recommendation: SmoothingRecommendation | null;
  onClose: () => void;
  onKeepRaw: () => void;
  onApplyWindow: (windowPoints: 11 | 31) => void;
}

const SmoothingSuggestionDialog: React.FC<SmoothingSuggestionDialogProps> = ({
  open,
  recommendation,
  onClose,
  onKeepRaw,
  onApplyWindow,
}) => {
  if (!open || !recommendation) {
    return null;
  }

  const recommendedWindow = recommendation.recommendedWindowPoints >= 31 ? 31 : 11;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 px-4">
      <div className="w-full max-w-xl rounded-lg border border-border bg-surface-1 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Waves className="h-4 w-4 text-primary" />
              Small-Signal Smoothing Suggested
            </div>
            <p className="mt-1 text-xs leading-5 text-secondary-foreground">
              {recommendation.rationale}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="toolbar-btn px-2 py-1 text-[10px]"
          >
            Later
          </button>
        </div>

        <div className="grid gap-4 px-4 py-4 md:grid-cols-[1.3fr_1fr]">
          <div className="space-y-3">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Affected traces</div>
              <div className="mt-2 flex flex-wrap gap-1">
                {recommendation.affectedTraceLabels.map((label) => (
                  <span
                    key={label}
                    className="rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-secondary-foreground"
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded border border-border bg-surface-2/70 p-3">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-status-info">
                <ChevronRight className="h-3 w-3" />
                Why use it
              </div>
              <p className="mt-2 text-[11px] leading-5 text-secondary-foreground">
                A centered moving average can stabilize RMS, phase, and power calculations when the trace amplitude is small and the sampled noise is a meaningful part of the signal.
              </p>
            </div>

            <div className="rounded border border-status-warn/40 bg-status-warn/10 p-3">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-status-warn">
                <AlertTriangle className="h-3 w-3" />
                Tradeoffs
              </div>
              <p className="mt-2 text-[11px] leading-5 text-secondary-foreground">
                Smoothing softens peaks, reduces high-frequency detail, and can make THD and harmonic content look cleaner than the raw measurement really is.
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded border border-border bg-surface-0 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Choose a mode</div>
            <button
              type="button"
              onClick={() => onApplyWindow(11)}
              className={`w-full rounded border px-3 py-2 text-left transition-colors ${
                recommendedWindow === 11
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-surface-2 text-secondary-foreground hover:bg-surface-3 hover:text-foreground'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Use 11-point smoothing</span>
                {recommendedWindow === 11 && <span className="text-[10px] uppercase tracking-wider text-primary">Recommended</span>}
              </div>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                Lighter smoothing. Better if you still want to preserve more waveform texture.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onApplyWindow(31)}
              className={`w-full rounded border px-3 py-2 text-left transition-colors ${
                recommendedWindow === 31
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-surface-2 text-secondary-foreground hover:bg-surface-3 hover:text-foreground'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Use 31-point smoothing</span>
                {recommendedWindow === 31 && <span className="text-[10px] uppercase tracking-wider text-primary">Recommended</span>}
              </div>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                Stronger smoothing. Better for tiny noisy traces, but more aggressive on peaks and harmonics.
              </p>
            </button>

            <button
              type="button"
              onClick={onKeepRaw}
              className="mt-2 w-full rounded border border-border bg-transparent px-3 py-2 text-left text-xs font-medium text-secondary-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              Keep raw calculations
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default React.memo(SmoothingSuggestionDialog);
