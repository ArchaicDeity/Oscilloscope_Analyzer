export type AppPhase =
  | "discovery"
  | "skeleton"
  | "import"
  | "analysis"
  | "visualization";

export type FileFormat = "csv" | "txt" | "unknown";
export type ParserKind = "tiePieAscii" | "genericDelimited";
export type TraceRole = "voltage" | "current" | "power" | "auxiliary" | "unknown";
export type InterpretedTraceRole = "voltage" | "current" | "auxiliary" | "unknown";
export type AnalysisMode = "raw" | "smoothed";

export interface AnalysisView {
  mode: AnalysisMode;
  smoothingWindowPoints: number | null;
  centeringEnabled: boolean;
}

export interface MagneticAnalysisConfig {
  currentTraceId: string | null;
  voltageTraceId: string | null;
  currentScaleAmpsPerUnit: number;
  voltageScaleVoltsPerUnit: number;
  primaryTurns: number;
  secondaryTurns: number;
  magneticPathLengthM: number;
  coreAreaM2: number;
  invertCurrent: boolean;
  invertVoltage: boolean;
}

export interface SmoothingRecommendation {
  shouldSuggest: boolean;
  recommendedWindowPoints: number;
  affectedTraceIds: string[];
  affectedTraceLabels: string[];
  averageNoisePercent: number;
  rationale: string;
}

export interface CenteringRecommendation {
  shouldSuggest: boolean;
  affectedTraceIds: string[];
  affectedTraceLabels: string[];
  averageOffsetPercent: number;
  hysteresisHintLabels: string[];
  rationale: string;
}

export interface TimeRange {
  startSeconds: number;
  endSeconds: number;
}

export interface BhPoint {
  hAmpPerMeter: number;
  bTesla: number;
}

export interface MagneticAnalysis {
  currentTraceId: string;
  voltageTraceId: string;
  currentTraceLabel: string;
  voltageTraceLabel: string;
  config: MagneticAnalysisConfig;
  pointCount: number;
  maxHAmpPerMeter: number;
  maxBTesla: number;
  remanenceTesla: number | null;
  coercivityAmpPerMeter: number | null;
  loopArea: number;
  frequencyHz: number | null;
  notes: string[];
  loopPoints: BhPoint[];
}

export interface TraceInterpretation {
  traceId: string;
  roleOverride: InterpretedTraceRole | null;
  scaleFactor: number;
}

export interface BhSourceSuggestion {
  currentTraceId: string;
  voltageTraceId: string;
  currentTraceLabel: string;
  voltageTraceLabel: string;
  confidencePercent: number;
  candidateCount: number;
  rationale: string;
}

export interface ImportedFile {
  id: string;
  displayName: string;
  sourcePath: string;
  format: FileFormat;
  parser: ParserKind;
  byteSize: number;
  sampleCount: number;
  timeRange: TimeRange | null;
}

export interface SignalTrace {
  id: string;
  sourceFileId: string;
  label: string;
  unit: string;
  role: TraceRole;
  sampleCount: number;
  minValue: number;
  maxValue: number;
}

export interface HarmonicSummary {
  harmonicNumber: number;
  frequencyHz: number;
  rms: number;
  percentOfFundamental: number;
}

export interface VoltageAnalysisSummary {
  traceId: string;
  label: string;
  rmsVoltage: number;
  frequencyHz: number | null;
  peakVoltage: number;
  troughVoltage: number;
  peakToPeakVoltage: number;
  crestFactor: number | null;
  dcOffset: number;
  thdPercent: number | null;
  hysteresisHintPercent: number | null;
  harmonicSummaries: HarmonicSummary[];
}

export interface CurrentAnalysisSummary {
  traceId: string;
  label: string;
  pairedVoltageTraceId: string | null;
  rmsCurrent: number;
  frequencyHz: number | null;
  peakCurrent: number;
  troughCurrent: number;
  peakToPeakCurrent: number;
  crestFactor: number | null;
  dcOffset: number;
  thdPercent: number | null;
  hysteresisHintPercent: number | null;
  harmonicSummaries: HarmonicSummary[];
  averagePower: number | null;
  apparentPower: number | null;
  energyJoules: number | null;
  powerFactor: number | null;
  phaseDegrees: number | null;
}

export interface FileAnalysisSummary {
  sourceFileId: string;
  analysisView: AnalysisView;
  voltageTraceId: string | null;
  durationSeconds: number;
  rmsVoltage: number | null;
  referenceFrequencyHz: number | null;
  voltageSummaries: VoltageAnalysisSummary[];
  currentSummaries: CurrentAnalysisSummary[];
}

export interface WorkspaceSnapshot {
  phase: AppPhase;
  availablePhases: AppPhase[];
  importedFiles: ImportedFile[];
  traces: SignalTrace[];
  analysisSummaries: FileAnalysisSummary[];
  supportedExtensions: string[];
}

export interface ImportBatchResult {
  importedFiles: ImportedFile[];
  warnings: string[];
  workspace: WorkspaceSnapshot;
}

export interface HealthCheck {
  status: "ok";
  serviceVersion: string;
}

export interface PlotPoint {
  timeSeconds: number;
  value: number;
}

export interface PlotSeries {
  traceId: string;
  label: string;
  unit: string;
  role: TraceRole;
  points: PlotPoint[];
}

export interface PlotPayload {
  sourceFileId: string;
  view: AnalysisView;
  pointCount: number;
  timeRange: TimeRange;
  series: PlotSeries[];
}

export interface AnalysisRequest {
  sourceFileId: string;
  view: AnalysisView;
  traceInterpretations: TraceInterpretation[];
  startTimeSeconds: number | null;
  endTimeSeconds: number | null;
  magneticConfig: MagneticAnalysisConfig | null;
}

export interface AnalysisPayload {
  sourceFileId: string;
  view: AnalysisView;
  summary: FileAnalysisSummary;
  smoothingRecommendation: SmoothingRecommendation | null;
  centeringRecommendation: CenteringRecommendation | null;
  bhSourceSuggestion: BhSourceSuggestion | null;
  magneticAnalysis: MagneticAnalysis | null;
}

export interface PlotRequest {
  sourceFileId: string;
  view: AnalysisView;
  traceInterpretations: TraceInterpretation[];
  visibleTraceIds: string[];
  startTimeSeconds: number | null;
  endTimeSeconds: number | null;
  maxPoints: number | null;
}
