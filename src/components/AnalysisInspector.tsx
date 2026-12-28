import React, { useState } from 'react';
import {
  AlertTriangle, ChevronDown, ChevronRight, GripVertical, Info, Activity, Zap, Gauge, Waves, Crosshair
} from 'lucide-react';
import type {
  AnalysisView,
  BhSourceSuggestion,
  CenteringRecommendation,
  InterpretedTraceRole,
  MagneticAnalysis,
  MagneticAnalysisConfig,
  SignalTrace,
  SmoothingRecommendation
} from '@/lib/models/workspace';
import type { TraceInterpretationPreference } from '@/lib/preferences';
import type {
  CaptureFile, VoltageAnalysis, CurrentAnalysis, PairedAnalysis, WarningMessage
} from '@/lib/uiModels';

interface AnalysisInspectorProps {
  capture: CaptureFile | null;
  analysisView: AnalysisView | null;
  smoothingRecommendation: SmoothingRecommendation | null;
  centeringRecommendation: CenteringRecommendation | null;
  fileTraces: SignalTrace[];
  traceInterpretationsById: Record<string, TraceInterpretationPreference>;
  magneticAnalysisEnabled: boolean;
  magneticConfig: MagneticAnalysisConfig;
  bhSourceSuggestion: BhSourceSuggestion | null;
  magneticAnalysis: MagneticAnalysis | null;
  onTraceInterpretationChange: (traceId: string, next: TraceInterpretationPreference) => void;
  onMagneticAnalysisEnabledChange: (enabled: boolean) => void;
  onMagneticConfigChange: (next: MagneticAnalysisConfig) => void;
  voltageAnalysis: VoltageAnalysis[];
  currentAnalysis: CurrentAnalysis[];
  pairedAnalysis: PairedAnalysis[];
  warnings: WarningMessage[];
}

const Metric: React.FC<{ label: string; value: string; unit?: string }> = ({ label, value, unit }) => (
  <div className="flex items-baseline justify-between py-0.5 gap-2">
    <span className="metric-label">{label}</span>
    <span className="metric-value text-right">
      {value}
      {unit && <span className="text-muted-foreground text-[10px] ml-0.5">{unit}</span>}
    </span>
  </div>
);

const SectionCard: React.FC<{
  id?: string;
  title: string;
  icon: React.ReactNode;
  accentColor?: string;
  collapsed?: boolean;
  isDragging?: boolean;
  onToggle?: () => void;
  onDragStart?: (id: string) => void;
  onDragOver?: (id: string) => void;
  onDrop?: (id: string) => void;
  onDragEnd?: () => void;
  children: React.ReactNode;
}> = ({
  id,
  title,
  icon,
  accentColor,
  collapsed,
  isDragging,
  onToggle,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  children
}) => {
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const effectiveCollapsed = collapsed ?? localCollapsed;
  const handleToggle = () => {
    if (onToggle) {
      onToggle();
      return;
    }
    setLocalCollapsed((current) => !current);
  };

  return (
    <div
      draggable={Boolean(id && onDragStart)}
      onDragStart={() => {
        if (id && onDragStart) {
          onDragStart(id);
        }
      }}
      onDragOver={(event) => {
        if (id && onDragOver) {
          event.preventDefault();
          onDragOver(id);
        }
      }}
      onDrop={() => {
        if (id && onDrop) {
          onDrop(id);
        }
      }}
      onDragEnd={onDragEnd}
      className={`border border-border rounded bg-surface-1 mb-2 ${isDragging ? 'opacity-60' : ''}`}
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-border">
        <button
          type="button"
          onClick={handleToggle}
          className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-left"
        >
          {effectiveCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
          <span style={accentColor ? { color: accentColor } : undefined}>{icon}</span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">{title}</span>
        </button>
        {id && onDragStart && (
          <span className="inline-flex cursor-grab items-center text-muted-foreground">
            <GripVertical className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
      {!effectiveCollapsed && <div className="px-3 py-2">{children}</div>}
    </div>
  );
};

const maybe = (value: number | null, digits: number) => value === null ? 'Unavailable' : value.toFixed(digits);

const parsePositive = (value: string, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const traceOptionLabel = (trace: SignalTrace) => `${trace.label} [${trace.unit || '?'}]`;

const roleOptions: Array<{ value: InterpretedTraceRole | null; label: string }> = [
  { value: null, label: 'Auto' },
  { value: 'voltage', label: 'Display as V' },
  { value: 'current', label: 'Display as A' },
  { value: 'auxiliary', label: 'Display as Aux' },
  { value: 'unknown', label: 'Display as Unknown' }
];

const formatAnalysisMode = (analysisView: AnalysisView | null) => {
  if (!analysisView) return 'Raw';
  const parts = [analysisView.mode === 'raw' ? 'Raw' : `Smoothed (${analysisView.smoothingWindowPoints ?? 11}-pt)`];
  if (analysisView.centeringEnabled) {
    parts.push('Centered');
  }
  return parts.join(' + ');
};

const AnalysisInspector: React.FC<AnalysisInspectorProps> = ({
  capture,
  analysisView,
  smoothingRecommendation,
  centeringRecommendation,
  fileTraces,
  traceInterpretationsById,
  magneticAnalysisEnabled,
  magneticConfig,
  bhSourceSuggestion,
  magneticAnalysis,
  onTraceInterpretationChange,
  onMagneticAnalysisEnabledChange,
  onMagneticConfigChange,
  voltageAnalysis,
  currentAnalysis,
  pairedAnalysis,
  warnings,
}) => {
  const bhSourceOptions = fileTraces.filter((trace) => trace.role !== 'power' && Math.abs(trace.maxValue - trace.minValue) > 1.0e-9);

  if (!capture) {
    return (
      <div className="h-full flex items-center justify-center p-4">
        <span className="text-xs text-muted-foreground text-center">
          Select a capture to view analysis
        </span>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-surface-0">
      <div className="panel-header">
        <span>Analysis</span>
      </div>

      <div className="p-2 space-y-0">
        <SectionCard title="Capture Summary" icon={<Info className="w-3.5 h-3.5" />}>
          <Metric label="File" value={capture.fileName.length > 28 ? `${capture.fileName.slice(0, 25)}...` : capture.fileName} />
          <Metric label="Type" value={capture.fileType.toUpperCase()} />
          <Metric label="Mode" value={formatAnalysisMode(analysisView)} />
          <Metric label="Samples" value={capture.sampleCount.toLocaleString()} />
          <Metric label="Duration" value={
            capture.duration < 0.001 ? `${(capture.duration * 1e6).toFixed(0)}` :
            capture.duration < 1 ? `${(capture.duration * 1000).toFixed(1)}` :
            capture.duration.toFixed(2)
          } unit={capture.duration < 0.001 ? 'us' : capture.duration < 1 ? 'ms' : 's'} />
          <Metric label="Channels" value={capture.channels.length.toString()} />
          <div className="mt-1 flex flex-wrap gap-1">
            {capture.channels.map((ch) => (
              <span key={ch} className="text-[10px] font-mono bg-surface-2 border border-border rounded px-1.5 py-0.5 text-secondary-foreground">
                {ch}
              </span>
            ))}
          </div>
          {analysisView?.mode === 'smoothed' && (
            <div className="mt-2 rounded border border-primary/30 bg-primary/10 px-2 py-1.5 text-[11px] text-secondary-foreground">
              Calculations and plots are using a centered {analysisView.smoothingWindowPoints ?? 11}-point moving average on voltage and current traces.
            </div>
          )}
          {analysisView?.centeringEnabled && (
            <div className="mt-2 rounded border border-status-info/30 bg-status-info/10 px-2 py-1.5 text-[11px] text-secondary-foreground">
              Voltage and current traces are currently centered around their mean before plotting and analysis.
            </div>
          )}
          {capture.warnings.length > 0 && (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-status-warn">
              <AlertTriangle className="w-3 h-3" />
              {capture.warnings.length} warning{capture.warnings.length > 1 ? 's' : ''}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Trace Interpretation" icon={<Crosshair className="w-3.5 h-3.5" />} accentColor="hsl(var(--status-info))">
          <div className="mb-2 rounded border border-border bg-surface-2/70 px-2 py-1.5 text-[11px] leading-5 text-secondary-foreground">
            Override how each source trace is interpreted across the app. This affects plotting, analysis, and derived pairings. Use scale to convert raw probe output into physical units.
          </div>
          <div className="space-y-2">
            {fileTraces.map((trace) => {
              const interpretation = traceInterpretationsById[trace.id] ?? { roleOverride: null, scaleFactor: 1 };
              return (
                <div key={trace.id} className="rounded border border-border bg-surface-2/60 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-medium text-foreground">{trace.label}</div>
                      <div className="text-[10px] font-mono text-muted-foreground">{trace.unit} display units</div>
                    </div>
                    <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                      {trace.role.toUpperCase()}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      Display role
                      <select
                        value={interpretation.roleOverride ?? 'auto'}
                        onChange={(event) => onTraceInterpretationChange(trace.id, {
                          ...interpretation,
                          roleOverride: event.target.value === 'auto' ? null : event.target.value as InterpretedTraceRole
                        })}
                        className="mt-1 w-full rounded border border-border bg-surface-1 px-2 py-1 text-[11px] text-foreground"
                      >
                        {roleOptions.map((option) => (
                          <option key={option.label} value={option.value ?? 'auto'}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      Scale
                      <input
                        type="number"
                        min="0"
                        step="0.000001"
                        value={interpretation.scaleFactor}
                        onChange={(event) => onTraceInterpretationChange(trace.id, {
                          ...interpretation,
                          scaleFactor: parsePositive(event.target.value, interpretation.scaleFactor)
                        })}
                        className="mt-1 w-full rounded border border-border bg-surface-1 px-2 py-1 text-[11px] text-foreground"
                      />
                      <span className="mt-1 block text-[10px] normal-case tracking-normal text-muted-foreground">Physical units per source unit</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>

        {smoothingRecommendation && (
          <SectionCard title="Smoothing Guidance" icon={<Waves className="w-3.5 h-3.5" />} accentColor="hsl(var(--primary))">
            <Metric label="Suggested" value={smoothingRecommendation.shouldSuggest ? 'Yes' : 'No'} />
            <Metric label="Window" value={`${smoothingRecommendation.recommendedWindowPoints}`} unit="pts" />
            <Metric label="Noise" value={smoothingRecommendation.averageNoisePercent.toFixed(1)} unit="%" />
            <div className="mt-2 text-[11px] leading-5 text-secondary-foreground">
              {smoothingRecommendation.rationale}
            </div>
          </SectionCard>
        )}

        {centeringRecommendation && (
          <SectionCard title="Centering Guidance" icon={<Crosshair className="w-3.5 h-3.5" />} accentColor="hsl(var(--status-info))">
            <Metric label="Suggested" value={centeringRecommendation.shouldSuggest ? 'Yes' : 'No'} />
            <Metric label="Offset" value={centeringRecommendation.averageOffsetPercent.toFixed(1)} unit="%" />
            <Metric label="Hysteresis Hints" value={centeringRecommendation.hysteresisHintLabels.length.toString()} />
            <div className="mt-2 text-[11px] leading-5 text-secondary-foreground">
              {centeringRecommendation.rationale}
            </div>
          </SectionCard>
        )}

        <SectionCard title="B-H Analysis" icon={<Gauge className="w-3.5 h-3.5" />} accentColor="hsl(var(--trace-power))">
          <div className="mb-2 flex items-center justify-between rounded border border-border bg-surface-2 px-2 py-1.5">
            <span className="text-[11px] text-secondary-foreground">
              {magneticAnalysisEnabled ? 'B-H analysis enabled' : 'B-H analysis off'}
            </span>
            <button
              type="button"
              onClick={() => onMagneticAnalysisEnabledChange(!magneticAnalysisEnabled)}
              className="toolbar-btn text-[10px] px-2 py-1"
            >
              {magneticAnalysisEnabled ? 'Disable' : 'Enable'}
            </button>
          </div>

          {!magneticAnalysisEnabled ? (
            <div className="text-[11px] leading-5 text-secondary-foreground">
              Enable this when you want a derived B-H loop. The H-source can be a current trace or a current-proportional shunt/probe signal, and the B-source should be a pickup or flux-related voltage trace.
            </div>
          ) : (
            <>
              {bhSourceSuggestion && (
                <div className="mb-2 rounded border border-primary/30 bg-primary/10 px-2 py-1.5 text-[11px] text-secondary-foreground">
                  Suggested pair: <span className="font-mono">{bhSourceSuggestion.currentTraceLabel}</span> as H-source and <span className="font-mono">{bhSourceSuggestion.voltageTraceLabel}</span> as B-source.
                </div>
              )}
              <div className="mb-2 rounded border border-border bg-surface-2/70 px-2 py-1.5 text-[11px] leading-5 text-secondary-foreground">
                If your acquisition software labels every external-probe channel as volts, set the physical conversion here. For example, use the H-source scale to convert a shunt/probe output from raw volts into amps before the B-H calculation.
              </div>
              <div className="grid grid-cols-1 gap-2">
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  H-source trace
                  <select
                    value={magneticConfig.currentTraceId ?? ''}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      currentTraceId: event.target.value || null
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  >
                    <option value="">Select H-source trace</option>
                    {bhSourceOptions.map((trace) => (
                      <option key={trace.id} value={trace.id}>{traceOptionLabel(trace)}</option>
                    ))}
                  </select>
                </label>

                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  B-source trace
                  <select
                    value={magneticConfig.voltageTraceId ?? ''}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      voltageTraceId: event.target.value || null
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  >
                    <option value="">Select B-source trace</option>
                    {bhSourceOptions
                      .filter((trace) => trace.id !== magneticConfig.currentTraceId)
                      .map((trace) => (
                      <option key={trace.id} value={trace.id}>{traceOptionLabel(trace)}</option>
                      ))}
                  </select>
                </label>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  H-source scale
                  <input
                    type="number"
                    min="0"
                    step="0.000001"
                    value={magneticConfig.currentScaleAmpsPerUnit}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      currentScaleAmpsPerUnit: parsePositive(event.target.value, magneticConfig.currentScaleAmpsPerUnit)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                  <span className="mt-1 block text-[10px] normal-case tracking-normal text-muted-foreground">A per source unit</span>
                </label>
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  B-source scale
                  <input
                    type="number"
                    min="0"
                    step="0.000001"
                    value={magneticConfig.voltageScaleVoltsPerUnit}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      voltageScaleVoltsPerUnit: parsePositive(event.target.value, magneticConfig.voltageScaleVoltsPerUnit)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                  <span className="mt-1 block text-[10px] normal-case tracking-normal text-muted-foreground">V per source unit</span>
                </label>
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Np
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={magneticConfig.primaryTurns}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      primaryTurns: parsePositive(event.target.value, magneticConfig.primaryTurns)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                </label>
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Ns
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={magneticConfig.secondaryTurns}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      secondaryTurns: parsePositive(event.target.value, magneticConfig.secondaryTurns)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                </label>
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Path length (m)
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={magneticConfig.magneticPathLengthM}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      magneticPathLengthM: parsePositive(event.target.value, magneticConfig.magneticPathLengthM)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                </label>
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Area (m^2)
                  <input
                    type="number"
                    min="0"
                    step="0.000001"
                    value={magneticConfig.coreAreaM2}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      coreAreaM2: parsePositive(event.target.value, magneticConfig.coreAreaM2)
                    })}
                    className="mt-1 w-full rounded border border-border bg-surface-2 px-2 py-1 text-[11px] text-foreground"
                  />
                </label>
              </div>

              <div className="mt-2 flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 text-[11px] text-secondary-foreground">
                  <input
                    type="checkbox"
                    checked={magneticConfig.invertCurrent}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      invertCurrent: event.target.checked
                    })}
                  />
                  Invert current
                </label>
                <label className="inline-flex items-center gap-2 text-[11px] text-secondary-foreground">
                  <input
                    type="checkbox"
                    checked={magneticConfig.invertVoltage}
                    onChange={(event) => onMagneticConfigChange({
                      ...magneticConfig,
                      invertVoltage: event.target.checked
                    })}
                  />
                  Invert voltage
                </label>
              </div>

              {magneticAnalysis ? (
                <div className="mt-3 border-t border-border pt-2">
                  <Metric label="H max" value={magneticAnalysis.maxHAmpPerMeter.toFixed(1)} unit="A/m" />
                  <Metric label="B max" value={magneticAnalysis.maxBTesla.toFixed(4)} unit="T" />
                  <Metric label="Coercivity" value={maybe(magneticAnalysis.coercivityAmpPerMeter, 1)} unit="A/m" />
                  <Metric label="Remanence" value={maybe(magneticAnalysis.remanenceTesla, 4)} unit="T" />
                  <Metric label="Loop Area" value={magneticAnalysis.loopArea.toFixed(3)} unit="J/m^3" />
                  <Metric label="Frequency" value={maybe(magneticAnalysis.frequencyHz, 2)} unit="Hz" />
                  {magneticAnalysis.notes.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {magneticAnalysis.notes.map((note) => (
                        <div key={note} className="text-[11px] leading-5 text-secondary-foreground">
                          {note}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-2 text-[11px] leading-5 text-secondary-foreground">
                  Assign an H-source trace, a B-source trace, and core constants to derive the B-H loop. The H-source can be a direct current channel or a current-proportional shunt/probe signal.
                </div>
              )}
            </>
          )}
        </SectionCard>

        {voltageAnalysis.map((va) => (
          <SectionCard
            key={va.traceName}
            title={`Voltage - ${va.traceName}`}
            icon={<Zap className="w-3.5 h-3.5" />}
            accentColor="hsl(var(--trace-voltage))"
          >
            <Metric label="RMS" value={va.rms.toFixed(1)} unit="V" />
            <Metric label="Frequency" value={maybe(va.frequency, 3)} unit="Hz" />
            <Metric label="Peak" value={va.peak.toFixed(1)} unit="V" />
            <Metric label="Trough" value={va.trough.toFixed(1)} unit="V" />
            <Metric label="Pk-Pk" value={va.peakToPeak.toFixed(1)} unit="V" />
            <Metric label="Crest Factor" value={maybe(va.crestFactor, 3)} />
            <Metric label="DC Offset" value={va.dcOffset.toFixed(2)} unit="V" />
            <Metric label="THD" value={maybe(va.thd, 1)} unit="%" />
            <Metric label="Hysteresis Hint" value={maybe(va.hysteresisHint, 1)} unit="%" />
            <div className="mt-1.5">
              <span className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Harmonics</span>
              <div className="mt-1 space-y-0.5">
                {va.harmonics.map((h) => (
                  <div key={h.order} className="flex items-center gap-2">
                    <span className="text-[10px] font-mono text-muted-foreground w-6">H{h.order}</span>
                    <div className="flex-1 h-1 bg-surface-3 rounded overflow-hidden">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${h.magnitude}%`,
                          backgroundColor: 'hsl(var(--trace-voltage))',
                          opacity: h.order === 1 ? 0.8 : 0.5,
                        }}
                      />
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground w-10 text-right">{h.magnitude.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </SectionCard>
        ))}

        {currentAnalysis.map((ca) => (
          <SectionCard
            key={ca.traceName}
            title={`Current - ${ca.traceName}`}
            icon={<Activity className="w-3.5 h-3.5" />}
            accentColor="hsl(var(--trace-current))"
          >
            <Metric label="RMS" value={ca.rms.toFixed(2)} unit="A" />
            <Metric label="Frequency" value={maybe(ca.frequency, 3)} unit="Hz" />
            <Metric label="Peak" value={ca.peak.toFixed(2)} unit="A" />
            <Metric label="Trough" value={ca.trough.toFixed(2)} unit="A" />
            <Metric label="Pk-Pk" value={ca.peakToPeak.toFixed(2)} unit="A" />
            <Metric label="Crest Factor" value={maybe(ca.crestFactor, 3)} />
            <Metric label="DC Offset" value={ca.dcOffset.toFixed(3)} unit="A" />
            <Metric label="THD" value={maybe(ca.thd, 1)} unit="%" />
            <Metric label="Hysteresis Hint" value={maybe(ca.hysteresisHint, 1)} unit="%" />
            <div className="border-t border-border mt-1.5 pt-1.5">
              <Metric label="Real Power" value={maybe(ca.realPower, 0)} unit="W" />
              <Metric label="Apparent Power" value={maybe(ca.apparentPower, 0)} unit="VA" />
              <Metric label="Energy" value={maybe(ca.energy, 2)} unit="J" />
              <Metric label="Power Factor" value={maybe(ca.powerFactor, 3)} />
              <Metric label="Phase Angle" value={maybe(ca.phaseAngle, 1)} unit="deg" />
            </div>
            <div className="mt-1.5">
              <span className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Harmonics</span>
              <div className="mt-1 space-y-0.5">
                {ca.harmonics.map((h) => (
                  <div key={h.order} className="flex items-center gap-2">
                    <span className="text-[10px] font-mono text-muted-foreground w-6">H{h.order}</span>
                    <div className="flex-1 h-1 bg-surface-3 rounded overflow-hidden">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${h.magnitude}%`,
                          backgroundColor: 'hsl(var(--trace-current))',
                          opacity: h.order === 1 ? 0.8 : 0.5,
                        }}
                      />
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground w-10 text-right">{h.magnitude.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </SectionCard>
        ))}

        {pairedAnalysis.map((pa) => (
          <SectionCard
            key={`${pa.voltageTrace}-${pa.currentTrace}`}
            title="Paired Electrical"
            icon={<Gauge className="w-3.5 h-3.5" />}
            accentColor="hsl(var(--trace-power))"
          >
            <Metric label="V Trace" value={pa.voltageTrace} />
            <Metric label="I Trace" value={pa.currentTrace} />
            <Metric label="P Trace" value={pa.powerTrace} />
            <div className="border-t border-border mt-1.5 pt-1.5">
              <Metric label="Phase Angle" value={maybe(pa.phaseAngle, 1)} unit="deg" />
              <Metric label="Power Factor" value={maybe(pa.powerFactor, 3)} />
              <Metric label="Real Power" value={maybe(pa.realPower, 0)} unit="W" />
              <Metric label="Apparent Power" value={maybe(pa.apparentPower, 0)} unit="VA" />
            </div>
          </SectionCard>
        ))}

        {warnings.length > 0 && (
          <SectionCard title="Parser Warnings" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            <div className="space-y-1.5">
              {warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  {w.severity === 'warn' ? (
                    <AlertTriangle className="w-3 h-3 text-status-warn shrink-0 mt-0.5" />
                  ) : w.severity === 'error' ? (
                    <AlertTriangle className="w-3 h-3 text-status-error shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-3 h-3 text-status-info shrink-0 mt-0.5" />
                  )}
                  <span className="text-[11px] text-secondary-foreground leading-tight">{w.message}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        )}
      </div>
    </div>
  );
};

export default React.memo(AnalysisInspector);
