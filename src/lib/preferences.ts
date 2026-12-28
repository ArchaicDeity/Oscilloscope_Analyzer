import { LazyStore } from "@tauri-apps/plugin-store";
import type { AnalysisMode, InterpretedTraceRole, MagneticAnalysisConfig } from "@/lib/models/workspace";

export interface TraceInterpretationPreference {
  roleOverride: InterpretedTraceRole | null;
  scaleFactor: number;
}

export interface FileViewportPreference {
  startTimeInput: string;
  endTimeInput: string;
  maxPointsInput: string;
  visibleTraceIds: string[];
  hiddenDerivedTraceIds: string[];
  traceInterpretationsById: Record<string, TraceInterpretationPreference>;
  analysisMode: AnalysisMode;
  smoothingWindowPoints: 11 | 31;
  centeringEnabled: boolean;
  dismissedSmoothingSuggestion: boolean;
  dismissedCenteringSuggestion: boolean;
  magneticAnalysisEnabled: boolean;
  dismissedMagneticSuggestion: boolean;
  magneticConfig: MagneticAnalysisConfig;
}

export interface WorkspaceSession {
  sourcePaths: string[];
  selectedFileId: string | null;
  viewportsByFile: Record<string, FileViewportPreference>;
  colorOverrides: Record<string, string>;
}

const defaultSession: WorkspaceSession = {
  sourcePaths: [],
  selectedFileId: null,
  viewportsByFile: {},
  colorOverrides: {}
};

const store = new LazyStore("workspace-session.json", {
  defaults: {
    workspaceSession: defaultSession
  }
});

export async function loadWorkspaceSession(): Promise<WorkspaceSession> {
  return (await store.get<WorkspaceSession>("workspaceSession")) ?? defaultSession;
}

export async function saveWorkspaceSession(session: WorkspaceSession) {
  await store.set("workspaceSession", session);
}

export function buildDefaultViewport(startTimeInput: string, endTimeInput: string, visibleTraceIds: string[]): FileViewportPreference {
  return {
    startTimeInput,
    endTimeInput,
    maxPointsInput: "900",
    visibleTraceIds,
    hiddenDerivedTraceIds: [],
    traceInterpretationsById: {},
    analysisMode: "raw",
    smoothingWindowPoints: 11,
    centeringEnabled: false,
    dismissedSmoothingSuggestion: false,
    dismissedCenteringSuggestion: false,
    magneticAnalysisEnabled: false,
    dismissedMagneticSuggestion: false,
    magneticConfig: {
      currentTraceId: null,
      voltageTraceId: null,
      currentScaleAmpsPerUnit: 1,
      voltageScaleVoltsPerUnit: 1,
      primaryTurns: 100,
      secondaryTurns: 100,
      magneticPathLengthM: 0.1,
      coreAreaM2: 1.0e-4,
      invertCurrent: false,
      invertVoltage: false
    }
  };
}
