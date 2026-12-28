import { invoke } from "@tauri-apps/api/core";
import type {
  AnalysisPayload,
  AnalysisRequest,
  HealthCheck,
  ImportBatchResult,
  PlotPayload,
  PlotRequest,
  WorkspaceSnapshot,
} from "../models/workspace";

export function healthCheck() {
  return invoke<HealthCheck>("health_check");
}

export function getWorkspaceSnapshot() {
  return invoke<WorkspaceSnapshot>("get_workspace_snapshot");
}

export function getAnalysisPayload(request: AnalysisRequest) {
  return invoke<AnalysisPayload>("get_analysis_payload", { request });
}

export function importFiles(paths: string[]) {
  return invoke<ImportBatchResult>("import_files", { paths });
}

export function getPlotPayload(request: PlotRequest) {
  return invoke<PlotPayload>("get_plot_payload", { request });
}

export function exportPlotSvg(path: string, svg: string) {
  return invoke<void>("export_plot_svg", { path, svg });
}
