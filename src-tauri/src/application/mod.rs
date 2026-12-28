use std::path::Path;
use std::sync::Mutex;

use crate::analysis::{
    analyze_magnetic_loop, build_plot_payload, recommend_bh_source_pair, recommend_centering, recommend_smoothing,
    summarize_dataset,
};
use crate::domain::{
    AnalysisPayload, AnalysisRequest, AnalysisView, AppPhase, HealthCheck, ImportBatchResult,
    PlotPayload, PlotRequest, WorkspaceSnapshot,
};
use crate::errors::AppError;
use crate::parsers::{ParsedDataset, ParserRegistry};

pub struct AppState {
    inner: Mutex<WorkspaceState>,
}

#[derive(Debug, Clone, Default)]
struct WorkspaceState {
    phase: AppPhase,
    datasets: Vec<ParsedDataset>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(WorkspaceState {
                phase: AppPhase::Skeleton,
                datasets: Vec::new(),
            }),
        }
    }
}

impl AppState {
    pub fn health_check(&self) -> HealthCheck {
        HealthCheck {
            status: "ok",
            service_version: env!("CARGO_PKG_VERSION"),
        }
    }

    pub fn workspace_snapshot(&self) -> Result<WorkspaceSnapshot, AppError> {
        let state = self.inner.lock().map_err(|_| AppError::StatePoisoned)?;
        Ok(state.snapshot())
    }

    pub fn analysis_payload(&self, request: &AnalysisRequest) -> Result<AnalysisPayload, AppError> {
        let state = self.inner.lock().map_err(|_| AppError::StatePoisoned)?;
        let dataset = state
            .datasets
            .iter()
            .find(|dataset| dataset.imported_file.id == request.source_file_id)
            .ok_or_else(|| AppError::DatasetNotFound(request.source_file_id.clone()))?;
        let view = request.view.normalized();

        Ok(AnalysisPayload {
            source_file_id: dataset.imported_file.id.clone(),
            view,
            summary: summarize_dataset(dataset, view, &request.trace_interpretations),
            smoothing_recommendation: recommend_smoothing(dataset, &request.trace_interpretations),
            centering_recommendation: recommend_centering(dataset, &request.trace_interpretations),
            bh_source_suggestion: recommend_bh_source_pair(
                dataset,
                view,
                &request.trace_interpretations,
                request.start_time_seconds,
                request.end_time_seconds,
            ),
            magnetic_analysis: request
                .magnetic_config
                .as_ref()
                .and_then(|config| {
                    analyze_magnetic_loop(
                        dataset,
                        view,
                        &request.trace_interpretations,
                        request.start_time_seconds,
                        request.end_time_seconds,
                        config,
                    )
                }),
        })
    }

    pub fn plot_payload(&self, request: &PlotRequest) -> Result<PlotPayload, AppError> {
        let state = self.inner.lock().map_err(|_| AppError::StatePoisoned)?;
        let dataset = state
            .datasets
            .iter()
            .find(|dataset| dataset.imported_file.id == request.source_file_id)
            .ok_or_else(|| AppError::DatasetNotFound(request.source_file_id.clone()))?;
        Ok(build_plot_payload(dataset, request))
    }

    pub fn import_files(&self, paths: Vec<String>) -> Result<ImportBatchResult, AppError> {
        if paths.is_empty() {
            return Err(AppError::EmptyImportRequest);
        }

        let datasets: Vec<ParsedDataset> = paths
            .iter()
            .map(|raw_path| {
                let path = Path::new(raw_path);
                if !path.exists() {
                    return Err(AppError::MissingPath(raw_path.clone()));
                }
                ParserRegistry::parse_path(path)
            })
            .collect::<Result<_, _>>()?;

        let imported_files = datasets.iter().map(|dataset| dataset.imported_file.clone()).collect();
        let warnings = datasets.iter().flat_map(|dataset| dataset.warnings.iter().cloned()).collect();

        let mut state = self.inner.lock().map_err(|_| AppError::StatePoisoned)?;
        state.datasets = datasets;
        state.phase = if state.datasets.is_empty() {
            AppPhase::Skeleton
        } else {
            AppPhase::Analysis
        };

        Ok(ImportBatchResult {
            imported_files,
            warnings,
            workspace: state.snapshot(),
        })
    }

    pub fn export_plot_svg(&self, path: &str, svg: &str) -> Result<(), AppError> {
        let export_path = Path::new(path);
        if path.trim().is_empty() || export_path.extension().and_then(|extension| extension.to_str()) != Some("svg") {
            return Err(AppError::InvalidExportPath(path.to_string()));
        }

        if let Some(parent) = export_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| AppError::Io {
                path: parent.display().to_string(),
                message: error.to_string(),
            })?;
        }

        std::fs::write(export_path, svg).map_err(|error| AppError::Io {
            path: path.to_string(),
            message: error.to_string(),
        })
    }
}

impl WorkspaceState {
    fn snapshot(&self) -> WorkspaceSnapshot {
        WorkspaceSnapshot {
            phase: self.phase,
            available_phases: AppPhase::ALL.to_vec(),
            imported_files: self.datasets.iter().map(|dataset| dataset.imported_file.clone()).collect(),
            traces: self.datasets.iter().flat_map(|dataset| dataset.traces.clone()).collect(),
            analysis_summaries: self
                .datasets
                .iter()
                .map(|dataset| summarize_dataset(dataset, AnalysisView::default(), &[]))
                .collect(),
            supported_extensions: vec!["csv".into(), "txt".into()],
        }
    }
}
