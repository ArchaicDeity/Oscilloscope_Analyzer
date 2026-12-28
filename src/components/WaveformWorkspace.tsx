import React, { useMemo } from 'react';
import type { MagneticAnalysis } from '@/lib/models/workspace';
import BhCurvePane from './BhCurvePane';
import WaveformPane from './WaveformPane';
import TraceControls from './TraceControls';
import type { TraceData } from '@/lib/uiModels';

interface WaveformWorkspaceProps {
  traces: TraceData[];
  controlTraces: TraceData[];
  onToggleTrace: (id: string) => void;
  onColorChange: (id: string, color: string) => void;
  timeRange: [number, number];
  maxPoints: number;
  magneticAnalysis: MagneticAnalysis | null;
}

const WaveformWorkspace: React.FC<WaveformWorkspaceProps> = ({
  traces,
  controlTraces,
  onToggleTrace,
  onColorChange,
  timeRange,
  maxPoints,
  magneticAnalysis
}) => {
  const voltageTraces = useMemo(() => traces.filter((t) => t.type === 'voltage'), [traces]);
  const currentTraces = useMemo(() => traces.filter((t) => t.type === 'current'), [traces]);
  const powerTraces = useMemo(() => traces.filter((t) => t.type === 'power'), [traces]);
  const auxTraces = useMemo(() => traces.filter((t) => t.type === 'auxiliary' || t.type === 'unknown'), [traces]);
  const bhTraceId = magneticAnalysis
    ? `derived_bh::${magneticAnalysis.currentTraceId}::${magneticAnalysis.voltageTraceId}`
    : null;
  const bhControlTrace = useMemo(
    () => (bhTraceId ? controlTraces.find((trace) => trace.id === bhTraceId) ?? null : null),
    [bhTraceId, controlTraces]
  );

  const formatTime = (t: number) => {
    if (t < 0.001) return `${(t * 1e6).toFixed(0)}us`;
    if (t < 1) return `${(t * 1000).toFixed(2)}ms`;
    return `${t.toFixed(4)}s`;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-surface-0 overflow-hidden">
      <div className="shrink-0">
        <TraceControls traces={controlTraces} onToggle={onToggleTrace} onColorChange={onColorChange} />
      </div>

      <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-surface-1/60 border-b border-border">
        <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">Time:</span>
        <div className="flex items-center gap-1">
          <label className="text-[10px] text-muted-foreground">Start</label>
          <span className="font-mono text-[11px] text-foreground bg-surface-2 border border-border rounded px-1.5 py-0.5">
            {formatTime(timeRange[0])}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <label className="text-[10px] text-muted-foreground">End</label>
          <span className="font-mono text-[11px] text-foreground bg-surface-2 border border-border rounded px-1.5 py-0.5">
            {formatTime(timeRange[1])}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <label className="text-[10px] text-muted-foreground">Span</label>
          <span className="font-mono text-[11px] text-accent-foreground">
            {formatTime(timeRange[1] - timeRange[0])}
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex min-h-full flex-col">
          <WaveformPane
            title="Voltage"
            unit="V"
            traces={voltageTraces}
            timeRange={timeRange}
            maxPoints={maxPoints}
          />
          <WaveformPane
            title="Current"
            unit="A"
            traces={currentTraces}
            timeRange={timeRange}
            maxPoints={maxPoints}
          />
          <WaveformPane
            title="Power"
            unit="W"
            traces={powerTraces}
            timeRange={timeRange}
            maxPoints={maxPoints}
          />
          {auxTraces.some((t) => t.visible) && (
            <WaveformPane
              title="Auxiliary"
              unit="misc"
              traces={auxTraces}
              timeRange={timeRange}
              maxPoints={maxPoints}
            />
          )}
          {magneticAnalysis && magneticAnalysis.loopPoints.length > 0 && bhControlTrace?.visible !== false && (
            <BhCurvePane
              points={magneticAnalysis.loopPoints}
              currentTraceLabel={magneticAnalysis.currentTraceLabel}
              voltageTraceLabel={magneticAnalysis.voltageTraceLabel}
              color={bhControlTrace?.color ?? '#8a8f96'}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default React.memo(WaveformWorkspace);
