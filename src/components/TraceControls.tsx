import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { TraceData } from '@/lib/uiModels';
import { cn } from '@/lib/utils';

interface TraceControlsProps {
  traces: TraceData[];
  onToggle: (id: string) => void;
  onColorChange: (id: string, color: string) => void;
}

const typeBadge = (type: TraceData['type']) => {
  const styles: Record<string, string> = {
    voltage: 'border-trace-voltage/40 text-trace-voltage bg-trace-voltage/10',
    current: 'border-trace-current/40 text-trace-current bg-trace-current/10',
    power: 'border-trace-power/40 text-trace-power bg-trace-power/10',
    auxiliary: 'border-trace-aux/40 text-trace-aux bg-trace-aux/10',
    unknown: 'border-trace-unknown/40 text-trace-unknown bg-trace-unknown/10',
  };
  return styles[type] || styles.unknown;
};

const TraceControls: React.FC<TraceControlsProps> = ({ traces, onToggle, onColorChange }) => {
  return (
    <div className="flex items-center gap-1 px-3 py-1.5 bg-surface-1 border-b border-border overflow-x-auto">
      <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold mr-2 shrink-0">
        Traces / Colors
      </span>
      {traces.map((trace) => (
        <div
          key={trace.id}
          className={cn(
            "flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium transition-all duration-150 shrink-0 border",
            trace.visible
              ? "bg-surface-2 text-foreground border-border"
              : "text-muted-foreground opacity-70 border-transparent bg-transparent"
          )}
        >
          <button
            type="button"
            onClick={() => onToggle(trace.id)}
            className="inline-flex items-center gap-1.5"
          >
            <div
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: trace.visible ? trace.color : 'hsl(var(--muted-foreground))' }}
            />
            <span className="font-mono text-[11px]">{trace.name}</span>
            <span className={cn("trace-badge ml-0.5", typeBadge(trace.type))}>
              {trace.type.slice(0, 3).toUpperCase()}
            </span>
            {trace.visible
              ? <Eye className="w-3 h-3 text-muted-foreground" />
              : <EyeOff className="w-3 h-3" />
            }
          </button>

          <div className="w-px h-4 bg-border/60" />

          <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <span>Clr</span>
            <input
              type="color"
              value={trace.color}
              onChange={(event) => onColorChange(trace.id, event.target.value)}
              className="h-4 w-5 cursor-pointer rounded border border-border bg-transparent p-0"
              aria-label={`Change color for ${trace.name}`}
            />
          </label>
        </div>
      ))}
    </div>
  );
};

export default React.memo(TraceControls);
