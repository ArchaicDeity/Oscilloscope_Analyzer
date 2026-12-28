import React from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';

interface ActionOption {
  label: string;
  description: string;
  recommended?: boolean;
  onClick: () => void;
}

interface ConditioningSuggestionDialogProps {
  open: boolean;
  title: string;
  rationale: string;
  affectedLabels: string[];
  whyItHelps: string;
  tradeoffs: string;
  actions: ActionOption[];
  onClose: () => void;
  onKeepCurrent: () => void;
  keepCurrentLabel: string;
}

const ConditioningSuggestionDialog: React.FC<ConditioningSuggestionDialogProps> = ({
  open,
  title,
  rationale,
  affectedLabels,
  whyItHelps,
  tradeoffs,
  actions,
  onClose,
  onKeepCurrent,
  keepCurrentLabel,
}) => {
  if (!open) {
    return null;
  }

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 px-4">
      <div className="w-full max-w-xl rounded-lg border border-border bg-surface-1 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-foreground">{title}</div>
            <p className="mt-1 text-xs leading-5 text-secondary-foreground">{rationale}</p>
          </div>
          <button type="button" onClick={onClose} className="toolbar-btn px-2 py-1 text-[10px]">
            Later
          </button>
        </div>

        <div className="grid gap-4 px-4 py-4 md:grid-cols-[1.3fr_1fr]">
          <div className="space-y-3">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Affected traces</div>
              <div className="mt-2 flex flex-wrap gap-1">
                {affectedLabels.map((label) => (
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
              <p className="mt-2 text-[11px] leading-5 text-secondary-foreground">{whyItHelps}</p>
            </div>

            <div className="rounded border border-status-warn/40 bg-status-warn/10 p-3">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-status-warn">
                <AlertTriangle className="h-3 w-3" />
                Tradeoffs
              </div>
              <p className="mt-2 text-[11px] leading-5 text-secondary-foreground">{tradeoffs}</p>
            </div>
          </div>

          <div className="space-y-2 rounded border border-border bg-surface-0 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Choose a mode</div>
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className={`w-full rounded border px-3 py-2 text-left transition-colors ${
                  action.recommended
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-surface-2 text-secondary-foreground hover:bg-surface-3 hover:text-foreground'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{action.label}</span>
                  {action.recommended && <span className="text-[10px] uppercase tracking-wider text-primary">Recommended</span>}
                </div>
                <p className="mt-1 text-[11px] leading-5 text-muted-foreground">{action.description}</p>
              </button>
            ))}

            <button
              type="button"
              onClick={onKeepCurrent}
              className="mt-2 w-full rounded border border-border bg-transparent px-3 py-2 text-left text-xs font-medium text-secondary-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              {keepCurrentLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default React.memo(ConditioningSuggestionDialog);
