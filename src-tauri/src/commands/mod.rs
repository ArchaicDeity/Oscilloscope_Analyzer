use tauri::State;

use crate::application::AppState;
use crate::domain::{
    AnalysisPayload, AnalysisRequest, HealthCheck, ImportBatchResult, PlotPayload, PlotRequest,
    WorkspaceSnapshot,
};
use crate::errors::AppError;

#[tauri::command]
pub fn health_check(state: State<'_, AppState>) -> HealthCheck {
    state.health_check()
}

#[tauri::command]
pub fn get_workspace_snapshot(state: State<'_, AppState>) -> Result<WorkspaceSnapshot, AppError> {
    state.workspace_snapshot()
}

#[tauri::command]
pub fn get_analysis_payload(
    request: AnalysisRequest,
    state: State<'_, AppState>,
) -> Result<AnalysisPayload, AppError> {
    state.analysis_payload(&request)
}

#[tauri::command]
pub fn import_files(
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<ImportBatchResult, AppError> {
    state.import_files(paths)
}

#[tauri::command]
pub fn get_plot_payload(
    request: PlotRequest,
    state: State<'_, AppState>,
) -> Result<PlotPayload, AppError> {
    state.plot_payload(&request)
}

#[tauri::command]
pub fn export_plot_svg(
    path: String,
    svg: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    state.export_plot_svg(&path, &svg)
}
