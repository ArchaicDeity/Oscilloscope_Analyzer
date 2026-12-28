use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub phase: AppPhase,
    pub available_phases: Vec<AppPhase>,
    pub imported_files: Vec<ImportedFile>,
    pub traces: Vec<SignalTrace>,
    pub analysis_summaries: Vec<FileAnalysisSummary>,
    pub supported_extensions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedFile {
    pub id: String,
    pub display_name: String,
    pub source_path: String,
    pub format: FileFormat,
    pub parser: ParserKind,
    pub byte_size: u64,
    pub sample_count: usize,
    pub time_range: Option<TimeRange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalTrace {
    pub id: String,
    pub source_file_id: String,
    pub label: String,
    pub unit: String,
    pub role: TraceRole,
    pub sample_count: usize,
    pub min_value: f64,
    pub max_value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAnalysisSummary {
    pub source_file_id: String,
    pub analysis_view: AnalysisView,
    pub voltage_trace_id: Option<String>,
    pub duration_seconds: f64,
    pub rms_voltage: Option<f64>,
    pub reference_frequency_hz: Option<f64>,
    pub voltage_summaries: Vec<VoltageAnalysisSummary>,
    pub current_summaries: Vec<CurrentAnalysisSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoltageAnalysisSummary {
    pub trace_id: String,
    pub label: String,
    pub rms_voltage: f64,
    pub frequency_hz: Option<f64>,
    pub peak_voltage: f64,
    pub trough_voltage: f64,
    pub peak_to_peak_voltage: f64,
    pub crest_factor: Option<f64>,
    pub dc_offset: f64,
    pub thd_percent: Option<f64>,
    pub hysteresis_hint_percent: Option<f64>,
    pub harmonic_summaries: Vec<HarmonicSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentAnalysisSummary {
    pub trace_id: String,
    pub label: String,
    pub paired_voltage_trace_id: Option<String>,
    pub rms_current: f64,
    pub frequency_hz: Option<f64>,
    pub peak_current: f64,
    pub trough_current: f64,
    pub peak_to_peak_current: f64,
    pub crest_factor: Option<f64>,
    pub dc_offset: f64,
    pub thd_percent: Option<f64>,
    pub hysteresis_hint_percent: Option<f64>,
    pub harmonic_summaries: Vec<HarmonicSummary>,
    pub average_power: Option<f64>,
    pub apparent_power: Option<f64>,
    pub energy_joules: Option<f64>,
    pub power_factor: Option<f64>,
    pub phase_degrees: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarmonicSummary {
    pub harmonic_number: u32,
    pub frequency_hz: f64,
    pub rms: f64,
    pub percent_of_fundamental: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AnalysisMode {
    Raw,
    Smoothed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisView {
    pub mode: AnalysisMode,
    pub smoothing_window_points: Option<u32>,
    pub centering_enabled: bool,
}

impl Default for AnalysisView {
    fn default() -> Self {
        Self {
            mode: AnalysisMode::Raw,
            smoothing_window_points: None,
            centering_enabled: false,
        }
    }
}

impl AnalysisView {
    pub fn normalized(self) -> Self {
        match self.mode {
            AnalysisMode::Raw => Self {
                mode: AnalysisMode::Raw,
                smoothing_window_points: None,
                centering_enabled: self.centering_enabled,
            },
            AnalysisMode::Smoothed => Self {
                mode: AnalysisMode::Smoothed,
                smoothing_window_points: Some(normalize_smoothing_window_points(
                    self.smoothing_window_points.unwrap_or(11),
                )),
                centering_enabled: self.centering_enabled,
            },
        }
    }

    pub fn smoothing_window(self) -> Option<usize> {
        self.normalized().smoothing_window_points.map(|points| points as usize)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmoothingRecommendation {
    pub should_suggest: bool,
    pub recommended_window_points: u32,
    pub affected_trace_ids: Vec<String>,
    pub affected_trace_labels: Vec<String>,
    pub average_noise_percent: f64,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CenteringRecommendation {
    pub should_suggest: bool,
    pub affected_trace_ids: Vec<String>,
    pub affected_trace_labels: Vec<String>,
    pub average_offset_percent: f64,
    pub hysteresis_hint_labels: Vec<String>,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MagneticAnalysisConfig {
    pub current_trace_id: Option<String>,
    pub voltage_trace_id: Option<String>,
    pub current_scale_amps_per_unit: f64,
    pub voltage_scale_volts_per_unit: f64,
    pub primary_turns: f64,
    pub secondary_turns: f64,
    pub magnetic_path_length_m: f64,
    pub core_area_m2: f64,
    pub invert_current: bool,
    pub invert_voltage: bool,
}

impl Default for MagneticAnalysisConfig {
    fn default() -> Self {
        Self {
            current_trace_id: None,
            voltage_trace_id: None,
            current_scale_amps_per_unit: 1.0,
            voltage_scale_volts_per_unit: 1.0,
            primary_turns: 100.0,
            secondary_turns: 100.0,
            magnetic_path_length_m: 0.1,
            core_area_m2: 1.0e-4,
            invert_current: false,
            invert_voltage: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BhPoint {
    pub h_amp_per_meter: f64,
    pub b_tesla: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MagneticAnalysis {
    pub current_trace_id: String,
    pub voltage_trace_id: String,
    pub current_trace_label: String,
    pub voltage_trace_label: String,
    pub config: MagneticAnalysisConfig,
    pub point_count: usize,
    pub max_h_amp_per_meter: f64,
    pub max_b_tesla: f64,
    pub remanence_tesla: Option<f64>,
    pub coercivity_amp_per_meter: Option<f64>,
    pub loop_area: f64,
    pub frequency_hz: Option<f64>,
    pub notes: Vec<String>,
    pub loop_points: Vec<BhPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BhSourceSuggestion {
    pub current_trace_id: String,
    pub voltage_trace_id: String,
    pub current_trace_label: String,
    pub voltage_trace_label: String,
    pub confidence_percent: f64,
    pub candidate_count: usize,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisRequest {
    pub source_file_id: String,
    pub view: AnalysisView,
    pub trace_interpretations: Vec<TraceInterpretation>,
    pub start_time_seconds: Option<f64>,
    pub end_time_seconds: Option<f64>,
    pub magnetic_config: Option<MagneticAnalysisConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisPayload {
    pub source_file_id: String,
    pub view: AnalysisView,
    pub summary: FileAnalysisSummary,
    pub smoothing_recommendation: Option<SmoothingRecommendation>,
    pub centering_recommendation: Option<CenteringRecommendation>,
    pub bh_source_suggestion: Option<BhSourceSuggestion>,
    pub magnetic_analysis: Option<MagneticAnalysis>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotRequest {
    pub source_file_id: String,
    pub view: AnalysisView,
    pub trace_interpretations: Vec<TraceInterpretation>,
    pub visible_trace_ids: Vec<String>,
    pub start_time_seconds: Option<f64>,
    pub end_time_seconds: Option<f64>,
    pub max_points: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotPayload {
    pub source_file_id: String,
    pub view: AnalysisView,
    pub point_count: usize,
    pub time_range: TimeRange,
    pub series: Vec<PlotSeries>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotSeries {
    pub trace_id: String,
    pub label: String,
    pub unit: String,
    pub role: TraceRole,
    pub points: Vec<PlotPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotPoint {
    pub time_seconds: f64,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub start_seconds: f64,
    pub end_seconds: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheck {
    pub status: &'static str,
    pub service_version: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBatchResult {
    pub imported_files: Vec<ImportedFile>,
    pub warnings: Vec<String>,
    pub workspace: WorkspaceSnapshot,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileFormat {
    Csv,
    Txt,
    Unknown,
}

impl FileFormat {
    pub fn from_path(path: &std::path::Path) -> Self {
        match path.extension().and_then(|ext| ext.to_str()).map(|ext| ext.to_ascii_lowercase()) {
            Some(ext) if ext == "csv" => Self::Csv,
            Some(ext) if ext == "txt" => Self::Txt,
            _ => Self::Unknown,
        }
    }

    pub fn as_warning(&self, display_name: &str) -> Option<String> {
        match self {
            Self::Unknown => Some(format!("{display_name} does not have a recognized oscilloscope export extension yet.")),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ParserKind {
    TiePieAscii,
    GenericDelimited,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TraceRole {
    Voltage,
    Current,
    Power,
    Auxiliary,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceInterpretation {
    pub trace_id: String,
    pub role_override: Option<TraceRole>,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum AppPhase {
    Discovery,
    #[default]
    Skeleton,
    Import,
    Analysis,
    Visualization,
}

impl AppPhase {
    pub const ALL: [AppPhase; 5] = [
        AppPhase::Discovery,
        AppPhase::Skeleton,
        AppPhase::Import,
        AppPhase::Analysis,
        AppPhase::Visualization,
    ];
}

fn normalize_smoothing_window_points(points: u32) -> u32 {
    if points >= 31 {
        31
    } else {
        11
    }
}
