use std::cmp::Ordering;

use crate::domain::{
    AnalysisMode, AnalysisView, BhPoint, BhSourceSuggestion, CenteringRecommendation,
    CurrentAnalysisSummary, FileAnalysisSummary, HarmonicSummary, MagneticAnalysis,
    MagneticAnalysisConfig, PlotPayload, PlotPoint, PlotRequest, PlotSeries,
    SmoothingRecommendation, TimeRange, TraceRole,
    TraceInterpretation, VoltageAnalysisSummary,
};
use crate::parsers::{ParsedDataset, SignalSeries};

const MIN_SPECTRAL_SAMPLES: usize = 16;
const MAX_FREQUENCY_BINS: usize = 4096;
const MAX_THD_HARMONIC: usize = 10;
const MAX_REPORTED_HARMONICS: usize = 5;
const EPSILON: f64 = 1.0e-12;
const RECOMMENDATION_NOISE_RATIO_THRESHOLD: f64 = 0.08;
const STRONG_RECOMMENDATION_NOISE_RATIO_THRESHOLD: f64 = 0.18;
const CURRENT_SMALL_SIGNAL_RMS_THRESHOLD: f64 = 0.25;
const VOLTAGE_SMALL_SIGNAL_RMS_THRESHOLD: f64 = 10.0;
const CENTERING_OFFSET_PERCENT_THRESHOLD: f64 = 12.0;
const HYSTERESIS_HINT_THRESHOLD: f64 = 10.0;

pub fn summarize_dataset(
    dataset: &ParsedDataset,
    view: AnalysisView,
    trace_interpretations: &[TraceInterpretation],
) -> FileAnalysisSummary {
    let normalized_view = view.normalized();
    let prepared_series = prepare_series(dataset, normalized_view, trace_interpretations);

    summarize_prepared_dataset(dataset, &prepared_series, normalized_view)
}

pub fn analyze_magnetic_loop(
    dataset: &ParsedDataset,
    view: AnalysisView,
    trace_interpretations: &[TraceInterpretation],
    start_time_seconds: Option<f64>,
    end_time_seconds: Option<f64>,
    config: &MagneticAnalysisConfig,
) -> Option<MagneticAnalysis> {
    let config = normalize_magnetic_config(config)?;
    let current_trace_id = config.current_trace_id.clone()?;
    let voltage_trace_id = config.voltage_trace_id.clone()?;
    let prepared_series = prepare_series(dataset, view.normalized(), trace_interpretations);
    let current = prepared_series
        .iter()
        .find(|series| series.id == current_trace_id)?;
    let voltage = prepared_series
        .iter()
        .find(|series| series.id == voltage_trace_id)?;
    let selected = select_window(&dataset.time_values, start_time_seconds, end_time_seconds);

    let count = selected
        .end_index
        .saturating_sub(selected.start_index)
        .min(current.samples.len().saturating_sub(selected.start_index))
        .min(voltage.samples.len().saturating_sub(selected.start_index));
    if count < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let range = selected.start_index..(selected.start_index + count);
    let time_values = &dataset.time_values[range.clone()];
    let current_window = &current.samples[range.clone()];
    let voltage_window = &voltage.samples[range];
    let frequency_hz = spectral_metrics(time_values, current_window)
        .as_ref()
        .map(|spectral| spectral.frequency_hz)
        .or_else(|| spectral_metrics(time_values, voltage_window).as_ref().map(|spectral| spectral.frequency_hz));

    let mut h_values = current_window
        .iter()
        .map(|sample| {
            apply_polarity(*sample, config.invert_current)
                * config.current_scale_amps_per_unit
                * config.primary_turns
                / config.magnetic_path_length_m
        })
        .collect::<Vec<_>>();
    let voltage_values = voltage_window
        .iter()
        .map(|sample| apply_polarity(*sample, config.invert_voltage) * config.voltage_scale_volts_per_unit)
        .collect::<Vec<_>>();
    let centered_voltage = centered_samples(&voltage_values);
    let integrated_b = integrate_b_field(time_values, &centered_voltage, config.secondary_turns, config.core_area_m2)?;
    let mut b_values = compensate_integrated_drift(&integrated_b);

    if view.centering_enabled {
        h_values = centered_samples(&h_values);
        b_values = centered_samples(&b_values);
    }

    let mut notes = vec![
        "B is derived from integrated voltage after DC-offset removal and linear drift compensation. The plotted loop is built from a representative complete cycle instead of the raw multi-cycle cloud.".into()
    ];
    if current.unit.trim() != "A" || (config.current_scale_amps_per_unit - 1.0).abs() > EPSILON {
        notes.push(format!(
            "The selected H-source '{}' is interpreted using {:.6} A per source unit. Use this when the trace is a shunt or probe output rather than amperes directly.",
            current.label,
            config.current_scale_amps_per_unit
        ));
    }
    if voltage.unit.trim() != "V" || (config.voltage_scale_volts_per_unit - 1.0).abs() > EPSILON {
        notes.push(format!(
            "The selected B-source '{}' is interpreted using {:.6} V per source unit before integration.",
            voltage.label,
            config.voltage_scale_volts_per_unit
        ));
    }
    let (loop_h_values, loop_b_values, cycle_variation_percent, cycle_count, averaged_cycle_count) =
        representative_bh_loop(time_values, &h_values, &b_values, frequency_hz);

    let max_h_amp_per_meter = loop_h_values.iter().fold(0.0_f64, |acc, value| acc.max(value.abs()));
    let max_b_tesla = loop_b_values.iter().fold(0.0_f64, |acc, value| acc.max(value.abs()));
    let coercivity_amp_per_meter = intercept_at_zero(&loop_b_values, &loop_h_values);
    let remanence_tesla = intercept_at_zero(&loop_h_values, &loop_b_values);
    let loop_area = polygon_loop_area(&loop_h_values, &loop_b_values);
    let point_budget = 900usize.min(loop_h_values.len().max(64));
    let loop_points = decimate_loop_points(&loop_h_values, &loop_b_values, point_budget);

    if !view.centering_enabled {
        notes.push("Loop uses the current analysis conditioning only. If the B-H loop looks vertically or horizontally shifted, enable centering before interpreting remanence or coercivity.".into());
    }
    if cycle_count <= 1 {
        notes.push("Only one complete cycle was available, so the loop is based on a single-cycle trace.".into());
    } else {
        if averaged_cycle_count > 1 {
            notes.push(format!(
                "Loop is averaged across the {averaged_cycle_count} most consistent cycles out of {cycle_count} complete cycles. Cycle-to-cycle spread is about {:.1}% of loop span.",
                cycle_variation_percent
            ));
        } else {
            notes.push(format!(
                "Loop is taken from the most self-consistent cycle out of {cycle_count} complete cycles. Cycle-to-cycle spread is about {:.1}% of loop span.",
                cycle_variation_percent
            ));
        }
        if cycle_variation_percent > 8.0 {
            notes.push("The loop changes noticeably from cycle to cycle. Tektronix notes that a stable B-H curve should retrace a consistent symmetrical path, so this spread may indicate saturation, measurement noise, or incorrect trace assignment.".into());
        }
    }
    if spectral_metrics(time_values, &voltage.samples[..count])
        .as_ref()
        .and_then(|spectral| spectral.thd_percent)
        .unwrap_or_default()
        > 15.0
    {
        notes.push("High harmonic content is present on the selected pickup voltage, so the B-H loop may widen or distort beyond the fundamental response.".into());
    }

    Some(MagneticAnalysis {
        current_trace_id: current.id.clone(),
        voltage_trace_id: voltage.id.clone(),
        current_trace_label: current.label.clone(),
        voltage_trace_label: voltage.label.clone(),
        config,
        point_count: loop_points.len(),
        max_h_amp_per_meter,
        max_b_tesla,
        remanence_tesla,
        coercivity_amp_per_meter,
        loop_area,
        frequency_hz,
        notes,
        loop_points,
    })
}

pub fn recommend_bh_source_pair(
    dataset: &ParsedDataset,
    view: AnalysisView,
    trace_interpretations: &[TraceInterpretation],
    start_time_seconds: Option<f64>,
    end_time_seconds: Option<f64>,
) -> Option<BhSourceSuggestion> {
    let prepared_series = prepare_series(dataset, view.normalized(), trace_interpretations);
    let selected = select_window(&dataset.time_values, start_time_seconds, end_time_seconds);
    let time_values = &dataset.time_values[selected.start_index..selected.end_index];
    let candidates = prepared_series
        .iter()
        .filter(|series| series.role != TraceRole::Power)
        .filter_map(|series| {
            let samples = &series.samples[selected.start_index..selected.end_index];
            let basic = basic_metrics(samples);
            if basic.peak_to_peak.abs() <= EPSILON {
                return None;
            }

            Some(PreparedSeries {
                id: series.id.clone(),
                label: series.label.clone(),
                unit: series.unit.clone(),
                role: series.role,
                samples: samples.to_vec(),
            })
        })
        .filter(|series| {
            let basic = basic_metrics(&series.samples);
            basic.peak_to_peak.abs() > EPSILON
        })
        .collect::<Vec<_>>();

    if candidates.len() < 2 {
        return None;
    }

    let analyzed = candidates
        .iter()
        .map(|series| AnalyzedSeries {
            series,
            analysis: analyze_series(time_values, &series.samples),
        })
        .collect::<Vec<_>>();

    let mut best: Option<(f64, usize, usize, String)> = None;

    for current_index in 0..analyzed.len() {
        for voltage_index in 0..analyzed.len() {
            if current_index == voltage_index {
                continue;
            }

            let (score, rationale) = score_bh_pair(&analyzed[current_index], &analyzed[voltage_index]);
            match &best {
                Some((best_score, _, _, _)) if score <= *best_score => {}
                _ => best = Some((score, current_index, voltage_index, rationale)),
            }
        }
    }

    let (score, current_index, voltage_index, rationale) = best?;
    let current = analyzed[current_index].series;
    let voltage = analyzed[voltage_index].series;

    Some(BhSourceSuggestion {
        current_trace_id: current.id.clone(),
        voltage_trace_id: voltage.id.clone(),
        current_trace_label: current.label.clone(),
        voltage_trace_label: voltage.label.clone(),
        confidence_percent: (score / 10.0 * 100.0).clamp(15.0, 99.0),
        candidate_count: candidates.len(),
        rationale,
    })
}

pub fn recommend_smoothing(
    dataset: &ParsedDataset,
    trace_interpretations: &[TraceInterpretation],
) -> Option<SmoothingRecommendation> {
    let mut candidates = dataset
        .series
        .iter()
        .map(|series| interpreted_signal_series(series, trace_interpretations))
        .filter_map(|series| smoothing_candidate(&series))
        .collect::<Vec<_>>();

    if candidates.is_empty() {
        return None;
    }

    candidates.sort_by(|left, right| {
        right
            .noise_ratio
            .partial_cmp(&left.noise_ratio)
            .unwrap_or(Ordering::Equal)
    });

    let recommended_window_points = candidates
        .iter()
        .map(|candidate| candidate.recommended_window_points)
        .max()
        .unwrap_or(11);
    let average_noise_percent = candidates.iter().map(|candidate| candidate.noise_ratio).sum::<f64>()
        / candidates.len() as f64
        * 100.0;
    let affected_trace_ids = candidates
        .iter()
        .map(|candidate| candidate.trace_id.clone())
        .collect::<Vec<_>>();
    let affected_trace_labels = candidates
        .iter()
        .map(|candidate| candidate.label.clone())
        .collect::<Vec<_>>();
    let rationale = format!(
        "{} low-amplitude trace{} show an average {:.1}% high-frequency residual. A centered {}-point moving average can stabilize downstream power calculations, but it will soften peaks and harmonic detail.",
        candidates.len(),
        if candidates.len() == 1 { "" } else { "s" },
        average_noise_percent,
        recommended_window_points,
    );

    Some(SmoothingRecommendation {
        should_suggest: true,
        recommended_window_points,
        affected_trace_ids,
        affected_trace_labels,
        average_noise_percent,
        rationale,
    })
}

pub fn recommend_centering(
    dataset: &ParsedDataset,
    trace_interpretations: &[TraceInterpretation],
) -> Option<CenteringRecommendation> {
    let mut candidates = dataset
        .series
        .iter()
        .map(|series| interpreted_signal_series(series, trace_interpretations))
        .filter_map(|series| centering_candidate(&dataset.time_values, &series))
        .collect::<Vec<_>>();

    if candidates.is_empty() {
        return None;
    }

    candidates.sort_by(|left, right| {
        right
            .offset_percent
            .partial_cmp(&left.offset_percent)
            .unwrap_or(Ordering::Equal)
    });

    let average_offset_percent = candidates
        .iter()
        .map(|candidate| candidate.offset_percent)
        .sum::<f64>()
        / candidates.len() as f64;
    let affected_trace_ids = candidates
        .iter()
        .map(|candidate| candidate.trace_id.clone())
        .collect::<Vec<_>>();
    let affected_trace_labels = candidates
        .iter()
        .map(|candidate| candidate.label.clone())
        .collect::<Vec<_>>();
    let hysteresis_hint_labels = candidates
        .iter()
        .filter(|candidate| candidate.hysteresis_hint_percent.unwrap_or(0.0) >= HYSTERESIS_HINT_THRESHOLD)
        .map(|candidate| candidate.label.clone())
        .collect::<Vec<_>>();

    let rationale = if hysteresis_hint_labels.is_empty() {
        format!(
            "{} trace{} show an average baseline offset of {:.1}% of half-span. Centering can clean up equipment-induced baseline drift, but it will remove genuine DC content.",
            candidates.len(),
            if candidates.len() == 1 { "" } else { "s" },
            average_offset_percent,
        )
    } else {
        format!(
            "{} trace{} show an average baseline offset of {:.1}% of half-span. {} also show hysteresis-like half-cycle asymmetry, which can happen with sensor lag or baseline drift. Centering can clean up the display, but it will remove genuine DC content.",
            candidates.len(),
            if candidates.len() == 1 { "" } else { "s" },
            average_offset_percent,
            hysteresis_hint_labels.join(", "),
        )
    };

    Some(CenteringRecommendation {
        should_suggest: true,
        affected_trace_ids,
        affected_trace_labels,
        average_offset_percent,
        hysteresis_hint_labels,
        rationale,
    })
}

pub fn build_plot_payload(dataset: &ParsedDataset, request: &PlotRequest) -> PlotPayload {
    let view = request.view.normalized();
    let prepared_series = prepare_series(dataset, view, &request.trace_interpretations);
    let target_points = request.max_points.unwrap_or(1200).max(32);
    let selected = select_window(&dataset.time_values, request.start_time_seconds, request.end_time_seconds);
    let visible_trace_ids = if request.visible_trace_ids.is_empty() {
        prepared_series
            .iter()
            .map(|series| series.id.as_str())
            .collect::<Vec<_>>()
    } else {
        request.visible_trace_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>()
    };

    let time_slice = &dataset.time_values[selected.start_index..selected.end_index];
    let visible_series = prepared_series
        .iter()
        .filter(|series| visible_trace_ids.iter().any(|id| *id == series.id))
        .collect::<Vec<_>>();

    let mut series = visible_series
        .iter()
        .map(|series| PlotSeries {
            trace_id: series.id.clone(),
            label: series.label.clone(),
            unit: series.unit.clone(),
            role: series.role,
            points: decimate_points(
                time_slice,
                &series.samples[selected.start_index..selected.end_index],
                target_points,
            ),
        })
        .collect::<Vec<_>>();

    let visible_voltage_analyses = visible_series
        .iter()
        .filter(|series| series.role == TraceRole::Voltage)
        .map(|series| AnalyzedSeries {
            series: *series,
            analysis: analyze_series(time_slice, &series.samples[selected.start_index..selected.end_index]),
        })
        .collect::<Vec<_>>();

    let visible_current_analyses = visible_series
        .iter()
        .filter(|series| series.role == TraceRole::Current)
        .map(|series| AnalyzedSeries {
            series: *series,
            analysis: analyze_series(time_slice, &series.samples[selected.start_index..selected.end_index]),
        })
        .collect::<Vec<_>>();

    for current in &visible_current_analyses {
        if let Some(voltage) = choose_best_voltage(time_slice, &visible_voltage_analyses, current) {
            let voltage_slice = &voltage.series.samples[selected.start_index..selected.end_index];
            let current_slice = &current.series.samples[selected.start_index..selected.end_index];
            let instantaneous_power = instantaneous_power_samples(voltage_slice, current_slice);
            if instantaneous_power.is_empty() {
                continue;
            }

            series.push(PlotSeries {
                trace_id: format!("derived_power::{}::{}", voltage.series.id, current.series.id),
                label: format!("Power | {} vs {}", voltage.series.label, current.series.label),
                unit: "W".into(),
                role: TraceRole::Power,
                points: decimate_points(time_slice, &instantaneous_power, target_points),
            });
        }
    }

    let point_count = series.first().map(|item| item.points.len()).unwrap_or_default();

    PlotPayload {
        source_file_id: dataset.imported_file.id.clone(),
        view,
        point_count,
        time_range: TimeRange {
            start_seconds: selected.start_time,
            end_seconds: selected.end_time,
        },
        series,
    }
}

struct WindowSelection {
    start_index: usize,
    end_index: usize,
    start_time: f64,
    end_time: f64,
}

#[derive(Clone)]
struct BasicMetrics {
    rms: f64,
    peak: f64,
    trough: f64,
    peak_to_peak: f64,
    crest_factor: Option<f64>,
    dc_offset: f64,
}

#[derive(Clone)]
struct SpectralMetrics {
    frequency_hz: f64,
    thd_percent: Option<f64>,
    harmonic_summaries: Vec<HarmonicSummary>,
}

#[derive(Clone)]
struct SeriesAnalysis {
    basic: BasicMetrics,
    spectral: Option<SpectralMetrics>,
}

#[derive(Clone)]
struct PreparedSeries {
    id: String,
    label: String,
    unit: String,
    role: TraceRole,
    samples: Vec<f64>,
}

#[derive(Clone)]
struct AnalyzedSeries<'a> {
    series: &'a PreparedSeries,
    analysis: SeriesAnalysis,
}

#[derive(Clone)]
struct SmoothingCandidate {
    trace_id: String,
    label: String,
    noise_ratio: f64,
    recommended_window_points: u32,
}

#[derive(Clone)]
struct CenteringCandidate {
    trace_id: String,
    label: String,
    offset_percent: f64,
    hysteresis_hint_percent: Option<f64>,
}

#[derive(Clone, Copy)]
struct SineFit {
    rms: f64,
    phase_radians: f64,
}

fn summarize_prepared_dataset(
    dataset: &ParsedDataset,
    prepared_series: &[PreparedSeries],
    view: AnalysisView,
) -> FileAnalysisSummary {
    let voltage_analyses = prepared_series
        .iter()
        .filter(|series| series.role == TraceRole::Voltage)
        .map(|series| AnalyzedSeries {
            series,
            analysis: analyze_series(&dataset.time_values, &series.samples),
        })
        .collect::<Vec<_>>();

    let current_analyses = prepared_series
        .iter()
        .filter(|series| series.role == TraceRole::Current)
        .map(|series| AnalyzedSeries {
            series,
            analysis: analyze_series(&dataset.time_values, &series.samples),
        })
        .collect::<Vec<_>>();

    let voltage_summaries = voltage_analyses
        .iter()
        .map(|entry| VoltageAnalysisSummary {
            trace_id: entry.series.id.clone(),
            label: entry.series.label.clone(),
            rms_voltage: entry.analysis.basic.rms,
            frequency_hz: entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz),
            peak_voltage: entry.analysis.basic.peak,
            trough_voltage: entry.analysis.basic.trough,
            peak_to_peak_voltage: entry.analysis.basic.peak_to_peak,
            crest_factor: entry.analysis.basic.crest_factor,
            dc_offset: entry.analysis.basic.dc_offset,
            thd_percent: entry.analysis.spectral.as_ref().and_then(|spectral| spectral.thd_percent),
            hysteresis_hint_percent: half_cycle_asymmetry_hint(
                &dataset.time_values,
                &entry.series.samples,
                entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz),
            ),
            harmonic_summaries: entry
                .analysis
                .spectral
                .as_ref()
                .map(|spectral| spectral.harmonic_summaries.clone())
                .unwrap_or_default(),
        })
        .collect::<Vec<_>>();

    let current_summaries = current_analyses
        .iter()
        .map(|entry| {
            let paired_voltage = choose_best_voltage(&dataset.time_values, &voltage_analyses, entry);
            let paired_voltage_trace_id = paired_voltage.map(|voltage| voltage.series.id.clone());
            let average_power = paired_voltage.map(|voltage| average_power(&voltage.series.samples, &entry.series.samples));
            let apparent_power = paired_voltage.map(|voltage| voltage.analysis.basic.rms * entry.analysis.basic.rms);
            let energy_joules = paired_voltage.and_then(|voltage| {
                energy_joules(&dataset.time_values, &voltage.series.samples, &entry.series.samples)
            });
            let power_factor = match (average_power, apparent_power) {
                (Some(real_power), Some(apparent)) if apparent > 0.0 => Some((real_power / apparent).clamp(-1.0, 1.0)),
                _ => None,
            };
            let phase_degrees = paired_voltage.and_then(|voltage| {
                phase_degrees_between(
                    &dataset.time_values,
                    &voltage.series.samples,
                    &entry.series.samples,
                    voltage
                        .analysis
                        .spectral
                        .as_ref()
                        .map(|spectral| spectral.frequency_hz)
                        .or(entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz)),
                )
            });

            CurrentAnalysisSummary {
                trace_id: entry.series.id.clone(),
                label: entry.series.label.clone(),
                paired_voltage_trace_id,
                rms_current: entry.analysis.basic.rms,
                frequency_hz: entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz),
                peak_current: entry.analysis.basic.peak,
                trough_current: entry.analysis.basic.trough,
                peak_to_peak_current: entry.analysis.basic.peak_to_peak,
                crest_factor: entry.analysis.basic.crest_factor,
                dc_offset: entry.analysis.basic.dc_offset,
                thd_percent: entry.analysis.spectral.as_ref().and_then(|spectral| spectral.thd_percent),
                hysteresis_hint_percent: half_cycle_asymmetry_hint(
                    &dataset.time_values,
                    &entry.series.samples,
                    entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz),
                ),
                harmonic_summaries: entry
                    .analysis
                    .spectral
                    .as_ref()
                    .map(|spectral| spectral.harmonic_summaries.clone())
                    .unwrap_or_default(),
                average_power,
                apparent_power,
                energy_joules,
                power_factor,
                phase_degrees,
            }
        })
        .collect::<Vec<_>>();

    let reference_voltage = voltage_analyses.first();

    FileAnalysisSummary {
        source_file_id: dataset.imported_file.id.clone(),
        analysis_view: view,
        voltage_trace_id: reference_voltage.map(|entry| entry.series.id.clone()),
        duration_seconds: duration_seconds(&dataset.time_values),
        rms_voltage: reference_voltage.map(|entry| entry.analysis.basic.rms),
        reference_frequency_hz: reference_voltage
            .and_then(|entry| entry.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz)),
        voltage_summaries,
        current_summaries,
    }
}

fn prepare_series(
    dataset: &ParsedDataset,
    view: AnalysisView,
    trace_interpretations: &[TraceInterpretation],
) -> Vec<PreparedSeries> {
    let normalized_view = view.normalized();

    dataset
        .series
        .iter()
        .map(|series| {
            let interpreted = interpreted_signal_series(series, trace_interpretations);
            let mut samples = match normalized_view.mode {
                AnalysisMode::Raw => interpreted.samples.clone(),
                AnalysisMode::Smoothed if matches!(interpreted.role, TraceRole::Voltage | TraceRole::Current) => {
                    moving_average(&interpreted.samples, normalized_view.smoothing_window().unwrap_or(11))
                }
                AnalysisMode::Smoothed => interpreted.samples.clone(),
            };

            if normalized_view.centering_enabled && matches!(interpreted.role, TraceRole::Voltage | TraceRole::Current) {
                samples = center_signal(&samples);
            }

            PreparedSeries {
                id: interpreted.id,
                label: interpreted.label,
                unit: interpreted.unit,
                role: interpreted.role,
                samples,
            }
        })
        .collect()
}

fn interpreted_signal_series(
    series: &SignalSeries,
    trace_interpretations: &[TraceInterpretation],
) -> SignalSeries {
    let interpretation = trace_interpretations
        .iter()
        .find(|interpretation| interpretation.trace_id == series.id);
    let role = interpretation
        .and_then(|interpretation| interpretation.role_override)
        .unwrap_or(series.role);
    let scale_factor = interpretation
        .map(|interpretation| interpretation.scale_factor)
        .filter(|scale_factor| *scale_factor > 0.0)
        .unwrap_or(1.0);
    let unit = match interpretation.and_then(|interpretation| interpretation.role_override) {
        Some(TraceRole::Current) => "A".to_string(),
        Some(TraceRole::Voltage) => "V".to_string(),
        Some(TraceRole::Auxiliary) => series.unit.clone(),
        Some(TraceRole::Unknown) => series.unit.clone(),
        Some(TraceRole::Power) => "W".to_string(),
        None => series.unit.clone(),
    };

    SignalSeries {
        id: series.id.clone(),
        label: series.label.clone(),
        unit,
        role,
        samples: series.samples.iter().map(|sample| sample * scale_factor).collect(),
    }
}

fn center_signal(samples: &[f64]) -> Vec<f64> {
    centered_samples(samples)
}

fn moving_average(samples: &[f64], window_points: usize) -> Vec<f64> {
    if samples.is_empty() {
        return Vec::new();
    }

    let normalized_window = window_points.max(3) | 1;
    let half_window = normalized_window / 2;
    let mut prefix_sum = Vec::with_capacity(samples.len() + 1);
    prefix_sum.push(0.0);
    for sample in samples {
        let running = prefix_sum.last().copied().unwrap_or_default() + sample;
        prefix_sum.push(running);
    }

    (0..samples.len())
        .map(|index| {
            let start = index.saturating_sub(half_window);
            let end = (index + half_window + 1).min(samples.len());
            (prefix_sum[end] - prefix_sum[start]) / (end - start) as f64
        })
        .collect()
}

fn smoothing_candidate(series: &SignalSeries) -> Option<SmoothingCandidate> {
    if !matches!(series.role, TraceRole::Voltage | TraceRole::Current) || series.samples.len() < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let centered = centered_samples(&series.samples);
    let centered_rms = rms(&centered);
    if centered_rms <= EPSILON || !is_small_signal(series.role, centered_rms) {
        return None;
    }

    let smoothed_11 = moving_average(&series.samples, 11);
    let residual = series
        .samples
        .iter()
        .zip(smoothed_11.iter())
        .map(|(raw, smooth)| raw - smooth)
        .collect::<Vec<_>>();
    let residual_rms = rms(&residual);
    let noise_ratio = residual_rms / centered_rms;
    if noise_ratio < RECOMMENDATION_NOISE_RATIO_THRESHOLD {
        return None;
    }

    Some(SmoothingCandidate {
        trace_id: series.id.clone(),
        label: series.label.clone(),
        noise_ratio,
        recommended_window_points: if noise_ratio >= STRONG_RECOMMENDATION_NOISE_RATIO_THRESHOLD
            && series.samples.len() >= 31
        {
            31
        } else {
            11
        },
    })
}

fn centering_candidate(time_values: &[f64], series: &SignalSeries) -> Option<CenteringCandidate> {
    if !matches!(series.role, TraceRole::Voltage | TraceRole::Current) || series.samples.len() < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let basic = basic_metrics(&series.samples);
    let half_span = basic.peak_to_peak.abs() * 0.5;
    if half_span <= EPSILON {
        return None;
    }

    let offset_percent = (basic.dc_offset.abs() / half_span) * 100.0;
    if offset_percent < CENTERING_OFFSET_PERCENT_THRESHOLD {
        return None;
    }

    let frequency_hz = spectral_metrics(time_values, &series.samples).map(|spectral| spectral.frequency_hz);

    Some(CenteringCandidate {
        trace_id: series.id.clone(),
        label: series.label.clone(),
        offset_percent,
        hysteresis_hint_percent: half_cycle_asymmetry_hint(time_values, &series.samples, frequency_hz),
    })
}

fn is_small_signal(role: TraceRole, centered_rms: f64) -> bool {
    match role {
        TraceRole::Current => centered_rms <= CURRENT_SMALL_SIGNAL_RMS_THRESHOLD,
        TraceRole::Voltage => centered_rms <= VOLTAGE_SMALL_SIGNAL_RMS_THRESHOLD,
        _ => false,
    }
}

fn normalize_magnetic_config(config: &MagneticAnalysisConfig) -> Option<MagneticAnalysisConfig> {
    if config.current_scale_amps_per_unit <= 0.0
        || config.voltage_scale_volts_per_unit <= 0.0
        || config.primary_turns <= 0.0
        || config.secondary_turns <= 0.0
        || config.magnetic_path_length_m <= 0.0
        || config.core_area_m2 <= 0.0
    {
        return None;
    }

    Some(MagneticAnalysisConfig {
        current_trace_id: config.current_trace_id.clone(),
        voltage_trace_id: config.voltage_trace_id.clone(),
        current_scale_amps_per_unit: config.current_scale_amps_per_unit,
        voltage_scale_volts_per_unit: config.voltage_scale_volts_per_unit,
        primary_turns: config.primary_turns,
        secondary_turns: config.secondary_turns,
        magnetic_path_length_m: config.magnetic_path_length_m,
        core_area_m2: config.core_area_m2,
        invert_current: config.invert_current,
        invert_voltage: config.invert_voltage,
    })
}

fn score_bh_pair(current: &AnalyzedSeries<'_>, voltage: &AnalyzedSeries<'_>) -> (f64, String) {
    let current_basic = &current.analysis.basic;
    let voltage_basic = &voltage.analysis.basic;
    let mut score: f64 = 2.0;
    let mut reasons = Vec::new();

    if current.series.role == TraceRole::Current {
        score += 2.0;
        reasons.push("H-source is already classified as current".to_string());
    } else if current.series.role == TraceRole::Voltage {
        score += 0.5;
        reasons.push("H-source is voltage-labeled, so it may be a shunt or probe output".to_string());
    }

    if voltage.series.role == TraceRole::Voltage {
        score += 2.0;
        reasons.push("B-source is voltage-labeled, which matches flux pickup workflows".to_string());
    }

    let current_label = current.series.label.to_ascii_lowercase();
    let voltage_label = voltage.series.label.to_ascii_lowercase();
    if contains_any(&current_label, &["current", "shunt", "sense", "primary", "mag"]) {
        score += 1.5;
        reasons.push("H-source label looks current-related".to_string());
    }
    if contains_any(&voltage_label, &["pickup", "secondary", "flux", "search", "sense"]) {
        score += 1.5;
        reasons.push("B-source label looks pickup-related".to_string());
    }

    let current_frequency = current.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz);
    let voltage_frequency = voltage.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz);
    if let (Some(current_frequency), Some(voltage_frequency)) = (current_frequency, voltage_frequency) {
        let frequency_delta = (current_frequency - voltage_frequency).abs() / current_frequency.max(voltage_frequency).max(EPSILON);
        if frequency_delta <= 0.02 {
            score += 3.0;
            reasons.push("sources share the same dominant frequency".to_string());
        } else if frequency_delta <= 0.05 {
            score += 2.0;
            reasons.push("sources are very close in frequency".to_string());
        } else if frequency_delta <= 0.10 {
            score += 1.0;
            reasons.push("sources are reasonably close in frequency".to_string());
        } else {
            score -= 2.0;
        }
    }

    if current.series.unit == voltage.series.unit {
        if current_basic.rms >= voltage_basic.rms {
            score += 0.5;
            reasons.push("H-source carries the larger same-unit amplitude".to_string());
        }
        if current_basic.peak_to_peak.abs() >= voltage_basic.peak_to_peak.abs() {
            score += 0.5;
        }
    }

    if reasons.is_empty() {
        reasons.push("pair selected from the strongest non-flat traces in the capture".to_string());
    }

    (
        score.max(0.0),
        format!(
            "Suggested H-source '{}' with B-source '{}' because {}.",
            current.series.label,
            voltage.series.label,
            reasons.join(", ")
        ),
    )
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

fn apply_polarity(sample: f64, invert: bool) -> f64 {
    if invert { -sample } else { sample }
}

fn integrate_b_field(
    time_values: &[f64],
    voltage_values: &[f64],
    secondary_turns: f64,
    core_area_m2: f64,
) -> Option<Vec<f64>> {
    let count = time_values.len().min(voltage_values.len());
    if count < 2 {
        return None;
    }

    let scale = 1.0 / (secondary_turns * core_area_m2);
    let mut b_values = Vec::with_capacity(count);
    b_values.push(0.0);

    let mut running = 0.0;
    for index in 1..count {
        let dt = time_values[index] - time_values[index - 1];
        if dt <= 0.0 {
            b_values.push(running);
            continue;
        }

        let area = (voltage_values[index - 1] + voltage_values[index]) * 0.5 * dt;
        running += area * scale;
        b_values.push(running);
    }

    Some(b_values)
}

fn compensate_integrated_drift(integrated_values: &[f64]) -> Vec<f64> {
    let count = integrated_values.len();
    if count < 2 {
        return integrated_values.to_vec();
    }

    let start = integrated_values[0];
    let end = *integrated_values.last().unwrap_or(&start);
    let detrended = integrated_values
        .iter()
        .enumerate()
        .map(|(index, value)| {
            let ratio = index as f64 / (count - 1) as f64;
            let drift = start + (end - start) * ratio;
            value - drift
        })
        .collect::<Vec<_>>();

    centered_samples(&detrended)
}

fn representative_bh_loop(
    time_values: &[f64],
    h_values: &[f64],
    b_values: &[f64],
    frequency_hz: Option<f64>,
) -> (Vec<f64>, Vec<f64>, f64, usize, usize) {
    let centered_h = centered_samples(h_values);
    let crossings = rising_zero_crossings(time_values, &centered_h, frequency_hz);
    if crossings.len() < 2 {
        return (h_values.to_vec(), b_values.to_vec(), 0.0, 1, 1);
    }

    let cycle_count = crossings.len() - 1;
    let target_points = 256usize;
    let mut h_cycles = Vec::new();
    let mut b_cycles = Vec::new();

    for window in crossings.windows(2) {
        if let (Some(h_cycle), Some(b_cycle)) = (
            resample_cycle(time_values, h_values, window[0], window[1], target_points),
            resample_cycle(time_values, b_values, window[0], window[1], target_points),
        ) {
            h_cycles.push(h_cycle);
            b_cycles.push(b_cycle);
        }
    }

    if h_cycles.is_empty() || b_cycles.is_empty() {
        return (h_values.to_vec(), b_values.to_vec(), 0.0, 1, 1);
    }

    let reference_h = average_cycles(&h_cycles);
    let reference_b = average_cycles(&b_cycles);
    let variability_percent = cycle_variation_percent(&h_cycles, &b_cycles, &reference_h, &reference_b);
    let (selected_h, selected_b, selected_cycle_count) =
        select_representative_cycle(&h_cycles, &b_cycles, variability_percent);
    let (rotated_h, rotated_b) = rotate_loop_to_largest_gap(&selected_h, &selected_b);

    (rotated_h, rotated_b, variability_percent, cycle_count, selected_cycle_count)
}

fn select_representative_cycle(
    h_cycles: &[Vec<f64>],
    b_cycles: &[Vec<f64>],
    variability_percent: f64,
) -> (Vec<f64>, Vec<f64>, usize) {
    if h_cycles.is_empty() || b_cycles.is_empty() {
        return (Vec::new(), Vec::new(), 0);
    }

    let mut scored = (0..h_cycles.len().min(b_cycles.len()))
        .map(|index| {
            (
                index,
                closure_score(&h_cycles[index], &b_cycles[index]),
            )
        })
        .collect::<Vec<_>>();
    scored.sort_by(|left, right| left.1.partial_cmp(&right.1).unwrap_or(Ordering::Equal));

    let selected_count = if variability_percent <= 3.0 && scored.len() > 1 {
        scored.len().min(3)
    } else {
        1
    };

    let selected_indexes = scored
        .iter()
        .take(selected_count)
        .map(|(index, _)| *index)
        .collect::<Vec<_>>();
    let selected_h = selected_indexes
        .iter()
        .map(|index| h_cycles[*index].clone())
        .collect::<Vec<_>>();
    let selected_b = selected_indexes
        .iter()
        .map(|index| b_cycles[*index].clone())
        .collect::<Vec<_>>();

    (
        average_cycles(&selected_h),
        average_cycles(&selected_b),
        selected_count,
    )
}

fn closure_score(h_values: &[f64], b_values: &[f64]) -> f64 {
    let h_span = h_values
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let b_span = b_values
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let h_scale = (h_span.1 - h_span.0).abs().max(EPSILON);
    let b_scale = (b_span.1 - b_span.0).abs().max(EPSILON);

    let start_h = *h_values.first().unwrap_or(&0.0);
    let end_h = *h_values.last().unwrap_or(&0.0);
    let start_b = *b_values.first().unwrap_or(&0.0);
    let end_b = *b_values.last().unwrap_or(&0.0);

    let normalized_h_gap = (start_h - end_h).abs() / h_scale;
    let normalized_b_gap = (start_b - end_b).abs() / b_scale;
    (normalized_h_gap * normalized_h_gap + normalized_b_gap * normalized_b_gap).sqrt()
}

fn rotate_loop_to_largest_gap(h_values: &[f64], b_values: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let count = h_values.len().min(b_values.len());
    if count < 3 {
        return (h_values.to_vec(), b_values.to_vec());
    }

    let h_span = h_values
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let b_span = b_values
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let h_scale = (h_span.1 - h_span.0).abs().max(EPSILON);
    let b_scale = (b_span.1 - b_span.0).abs().max(EPSILON);

    let mut seam_index = count - 1;
    let mut max_gap = f64::NEG_INFINITY;

    for index in 0..count {
        let next = (index + 1) % count;
        let dh = (h_values[next] - h_values[index]) / h_scale;
        let db = (b_values[next] - b_values[index]) / b_scale;
        let gap = (dh * dh + db * db).sqrt();
        if gap > max_gap {
            max_gap = gap;
            seam_index = index;
        }
    }

    let start_index = (seam_index + 1) % count;
    if start_index == 0 {
        return (h_values.to_vec(), b_values.to_vec());
    }

    let rotated_h = (0..count)
        .map(|offset| h_values[(start_index + offset) % count])
        .collect::<Vec<_>>();
    let rotated_b = (0..count)
        .map(|offset| b_values[(start_index + offset) % count])
        .collect::<Vec<_>>();

    (rotated_h, rotated_b)
}

fn rising_zero_crossings(time_values: &[f64], centered_h_values: &[f64], frequency_hz: Option<f64>) -> Vec<usize> {
    let count = time_values.len().min(centered_h_values.len());
    if count < 3 {
        return Vec::new();
    }

    let expected_samples_per_period = frequency_hz
        .and_then(|frequency| {
            let dt = average_sample_interval(&time_values[..count])?;
            if dt <= 0.0 || frequency <= 0.0 {
                return None;
            }
            Some((1.0 / frequency / dt).round() as usize)
        });

    let mut crossings = Vec::new();
    for index in 1..count {
        let previous = centered_h_values[index - 1];
        let current = centered_h_values[index];
        if previous <= 0.0 && current > 0.0 && current > previous {
            crossings.push(index);
        }
    }

    if crossings.len() < 2 {
        return crossings;
    }

    if let Some(expected) = expected_samples_per_period {
        let min_samples = ((expected as f64) * 0.6).round() as usize;
        let max_samples = ((expected as f64) * 1.4).round() as usize;
        let mut filtered = Vec::new();
        let mut last = crossings[0];
        filtered.push(last);
        for &crossing in crossings.iter().skip(1) {
            let delta = crossing.saturating_sub(last);
            if delta >= min_samples.max(2) && delta <= max_samples.max(min_samples + 1) {
                filtered.push(crossing);
                last = crossing;
            }
        }
        if filtered.len() >= 2 {
            return filtered;
        }
    }

    crossings
}

fn resample_cycle(
    time_values: &[f64],
    values: &[f64],
    start_index: usize,
    end_index: usize,
    target_points: usize,
) -> Option<Vec<f64>> {
    if end_index <= start_index + 1 || target_points < 2 {
        return None;
    }

    let times = &time_values[start_index..=end_index];
    let samples = &values[start_index..=end_index];
    let start_time = *times.first()?;
    let end_time = *times.last()?;
    if end_time <= start_time {
        return None;
    }

    let mut result = Vec::with_capacity(target_points);
    for step in 0..target_points {
        let target_time = start_time + (end_time - start_time) * (step as f64) / ((target_points - 1) as f64);
        result.push(sample_linear(times, samples, target_time)?);
    }

    Some(result)
}

fn sample_linear(time_values: &[f64], values: &[f64], target_time: f64) -> Option<f64> {
    let count = time_values.len().min(values.len());
    if count == 0 {
        return None;
    }
    if target_time <= time_values[0] {
        return Some(values[0]);
    }
    if target_time >= time_values[count - 1] {
        return Some(values[count - 1]);
    }

    let mut low = 0usize;
    let mut high = count - 1;
    while low + 1 < high {
        let mid = (low + high) / 2;
        if time_values[mid] < target_time {
            low = mid;
        } else {
            high = mid;
        }
    }

    let t0 = time_values[low];
    let t1 = time_values[high];
    if (t1 - t0).abs() <= EPSILON {
        return Some(values[low]);
    }
    let ratio = (target_time - t0) / (t1 - t0);
    Some(values[low] + (values[high] - values[low]) * ratio)
}

fn average_cycles(cycles: &[Vec<f64>]) -> Vec<f64> {
    if cycles.is_empty() {
        return Vec::new();
    }

    let point_count = cycles[0].len();
    (0..point_count)
        .map(|index| cycles.iter().map(|cycle| cycle[index]).sum::<f64>() / cycles.len() as f64)
        .collect()
}

fn cycle_variation_percent(
    h_cycles: &[Vec<f64>],
    b_cycles: &[Vec<f64>],
    averaged_h: &[f64],
    averaged_b: &[f64],
) -> f64 {
    if h_cycles.is_empty() || b_cycles.is_empty() || averaged_h.is_empty() || averaged_b.is_empty() {
        return 0.0;
    }

    let h_span = averaged_h
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let b_span = averaged_b
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| (min.min(*value), max.max(*value)));
    let h_scale = (h_span.1 - h_span.0).abs().max(EPSILON);
    let b_scale = (b_span.1 - b_span.0).abs().max(EPSILON);

    let mut total = 0.0;
    let mut samples = 0usize;
    for cycle_index in 0..h_cycles.len().min(b_cycles.len()) {
        for point_index in 0..averaged_h.len().min(h_cycles[cycle_index].len()).min(averaged_b.len()).min(b_cycles[cycle_index].len()) {
            let dh = (h_cycles[cycle_index][point_index] - averaged_h[point_index]) / h_scale;
            let db = (b_cycles[cycle_index][point_index] - averaged_b[point_index]) / b_scale;
            total += (dh * dh + db * db).sqrt();
            samples += 1;
        }
    }

    if samples == 0 {
        0.0
    } else {
        (total / samples as f64) * 100.0
    }
}

fn intercept_at_zero(domain_values: &[f64], target_values: &[f64]) -> Option<f64> {
    let count = domain_values.len().min(target_values.len());
    if count < 2 {
        return None;
    }

    let mut candidates = Vec::new();
    for index in 1..count {
        let previous_domain = domain_values[index - 1];
        let current_domain = domain_values[index];
        if previous_domain.abs() <= EPSILON {
            candidates.push(target_values[index - 1].abs());
            continue;
        }
        if current_domain.abs() <= EPSILON {
            candidates.push(target_values[index].abs());
            continue;
        }
        if previous_domain.signum() == current_domain.signum() {
            continue;
        }

        let t = previous_domain / (previous_domain - current_domain);
        let interpolated = target_values[index - 1] + (target_values[index] - target_values[index - 1]) * t;
        candidates.push(interpolated.abs());
    }

    candidates.into_iter().max_by(|left, right| left.partial_cmp(right).unwrap_or(Ordering::Equal))
}

fn polygon_loop_area(h_values: &[f64], b_values: &[f64]) -> f64 {
    let count = h_values.len().min(b_values.len());
    if count < 3 {
        return 0.0;
    }

    let mut area = 0.0;
    for index in 0..count {
        let next = (index + 1) % count;
        area += h_values[index] * b_values[next] - h_values[next] * b_values[index];
    }
    area.abs() * 0.5
}

fn decimate_loop_points(h_values: &[f64], b_values: &[f64], max_points: usize) -> Vec<BhPoint> {
    let count = h_values.len().min(b_values.len());
    if count == 0 {
        return Vec::new();
    }
    if count <= max_points {
        return (0..count)
            .map(|index| BhPoint {
                h_amp_per_meter: h_values[index],
                b_tesla: b_values[index],
            })
            .collect();
    }

    let last_index = count - 1;
    let mut selected_indexes = Vec::with_capacity(max_points);
    for step in 0..max_points {
        let index = ((step as f64) * (last_index as f64) / ((max_points - 1) as f64)).round() as usize;
        if selected_indexes.last().copied() != Some(index) {
            selected_indexes.push(index);
        }
    }

    selected_indexes
        .into_iter()
        .map(|index| BhPoint {
            h_amp_per_meter: h_values[index],
            b_tesla: b_values[index],
        })
        .collect()
}
fn half_cycle_asymmetry_hint(
    time_values: &[f64],
    samples: &[f64],
    frequency_hz: Option<f64>,
) -> Option<f64> {
    let frequency_hz = frequency_hz?;
    if frequency_hz <= 0.0 {
        return None;
    }

    let count = time_values.len().min(samples.len());
    if count < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let dt = average_sample_interval(&time_values[..count])?;
    if dt <= 0.0 {
        return None;
    }

    let samples_per_period = ((1.0 / frequency_hz) / dt).round() as usize;
    let half_period = samples_per_period / 2;
    if half_period < 2 || count <= half_period {
        return None;
    }

    let centered = centered_samples(&samples[..count]);
    let centered_rms = rms(&centered);
    if centered_rms <= EPSILON {
        return None;
    }

    let pair_sums = centered
        .iter()
        .take(count - half_period)
        .zip(centered.iter().skip(half_period))
        .map(|(left, right)| left + right)
        .collect::<Vec<_>>();

    if pair_sums.is_empty() {
        return None;
    }

    Some((rms(&pair_sums) / centered_rms) * 100.0)
}

fn analyze_series(time_values: &[f64], samples: &[f64]) -> SeriesAnalysis {
    SeriesAnalysis {
        basic: basic_metrics(samples),
        spectral: spectral_metrics(time_values, samples),
    }
}

fn basic_metrics(samples: &[f64]) -> BasicMetrics {
    if samples.is_empty() {
        return BasicMetrics {
            rms: 0.0,
            peak: 0.0,
            trough: 0.0,
            peak_to_peak: 0.0,
            crest_factor: None,
            dc_offset: 0.0,
        };
    }

    let rms_value = rms(samples);
    let peak = samples.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let trough = samples.iter().copied().fold(f64::INFINITY, f64::min);
    let dc_offset = mean(samples);
    let crest_factor = if rms_value.abs() > EPSILON {
        Some(peak.abs().max(trough.abs()) / rms_value)
    } else {
        None
    };

    BasicMetrics {
        rms: rms_value,
        peak,
        trough,
        peak_to_peak: peak - trough,
        crest_factor,
        dc_offset,
    }
}

fn spectral_metrics(time_values: &[f64], samples: &[f64]) -> Option<SpectralMetrics> {
    let count = time_values.len().min(samples.len());
    if count < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let times = &time_values[..count];
    let centered = centered_samples(&samples[..count]);
    let signal_energy = centered.iter().map(|value| value * value).sum::<f64>();
    if signal_energy <= EPSILON {
        return None;
    }

    let duration = duration_seconds(times);
    let dt = average_sample_interval(times)?;
    if duration <= 0.0 || dt <= 0.0 {
        return None;
    }

    let nyquist_hz = 0.5 / dt;
    let max_bin = ((nyquist_hz * duration).floor() as usize)
        .min(count / 2)
        .min(MAX_FREQUENCY_BINS)
        .max(1);

    let mut best_bin = 1usize;
    let mut best_rms = 0.0;

    for bin in 1..=max_bin {
        let frequency_hz = bin as f64 / duration;
        if let Some(fit) = fit_sinusoid(times, &centered, frequency_hz) {
            if fit.rms > best_rms {
                best_rms = fit.rms;
                best_bin = bin;
            }
        }
    }

    if best_rms <= EPSILON {
        return None;
    }

    let fundamental_frequency_hz = refine_frequency(times, &centered, duration, best_bin, max_bin);
    let fundamental_fit = fit_sinusoid(times, &centered, fundamental_frequency_hz)?;
    if fundamental_fit.rms <= EPSILON {
        return None;
    }

    let max_harmonic = ((nyquist_hz / fundamental_frequency_hz).floor() as usize)
        .min(MAX_THD_HARMONIC)
        .max(1);
    let mut harmonic_power_sum = 0.0;
    let mut harmonic_summaries = Vec::new();

    for harmonic_number in 2..=max_harmonic {
        let harmonic_frequency_hz = fundamental_frequency_hz * harmonic_number as f64;
        if harmonic_frequency_hz >= nyquist_hz {
            break;
        }

        if let Some(harmonic_fit) = fit_sinusoid(times, &centered, harmonic_frequency_hz) {
            harmonic_power_sum += harmonic_fit.rms * harmonic_fit.rms;
            if harmonic_summaries.len() < MAX_REPORTED_HARMONICS {
                harmonic_summaries.push(HarmonicSummary {
                    harmonic_number: harmonic_number as u32,
                    frequency_hz: harmonic_frequency_hz,
                    rms: harmonic_fit.rms,
                    percent_of_fundamental: (harmonic_fit.rms / fundamental_fit.rms) * 100.0,
                });
            }
        }
    }

    Some(SpectralMetrics {
        frequency_hz: fundamental_frequency_hz,
        thd_percent: Some((harmonic_power_sum.sqrt() / fundamental_fit.rms) * 100.0),
        harmonic_summaries,
    })
}

fn refine_frequency(time_values: &[f64], centered_samples: &[f64], duration: f64, best_bin: usize, max_bin: usize) -> f64 {
    let base_frequency_hz = best_bin as f64 / duration;
    let fine_step_hz = 0.125 / duration;
    let min_frequency_hz = ((best_bin.saturating_sub(1)).max(1) as f64) / duration;
    let max_frequency_hz = (((best_bin + 1).min(max_bin)) as f64) / duration;

    let mut candidate_frequency_hz = base_frequency_hz;
    let mut candidate_rms = fit_sinusoid(time_values, centered_samples, base_frequency_hz)
        .map(|fit| fit.rms)
        .unwrap_or(0.0);

    let mut frequency_hz = min_frequency_hz;
    while frequency_hz <= max_frequency_hz + fine_step_hz * 0.5 {
        if let Some(fit) = fit_sinusoid(time_values, centered_samples, frequency_hz) {
            if fit.rms > candidate_rms {
                candidate_rms = fit.rms;
                candidate_frequency_hz = frequency_hz;
            }
        }
        frequency_hz += fine_step_hz;
    }

    candidate_frequency_hz
}

fn choose_best_voltage<'a>(
    time_values: &[f64],
    voltage_candidates: &'a [AnalyzedSeries<'a>],
    current: &AnalyzedSeries<'_>,
) -> Option<&'a AnalyzedSeries<'a>> {
    voltage_candidates.iter().max_by(|left, right| {
        let left_score = pairing_score(time_values, left, current).unwrap_or(f64::NEG_INFINITY);
        let right_score = pairing_score(time_values, right, current).unwrap_or(f64::NEG_INFINITY);
        left_score.partial_cmp(&right_score).unwrap_or(Ordering::Equal)
    })
}

fn pairing_score(
    time_values: &[f64],
    voltage: &AnalyzedSeries<'_>,
    current: &AnalyzedSeries<'_>,
) -> Option<f64> {
    let reference_frequency_hz = voltage
        .analysis
        .spectral
        .as_ref()
        .map(|spectral| spectral.frequency_hz)
        .or(current.analysis.spectral.as_ref().map(|spectral| spectral.frequency_hz));

    max_normalized_cross_correlation(time_values, &voltage.series.samples, &current.series.samples, reference_frequency_hz)
}

fn max_normalized_cross_correlation(
    time_values: &[f64],
    a: &[f64],
    b: &[f64],
    reference_frequency_hz: Option<f64>,
) -> Option<f64> {
    let count = time_values.len().min(a.len()).min(b.len());
    if count < 8 {
        return None;
    }

    let dt = average_sample_interval(&time_values[..count])?;
    let max_lag = match reference_frequency_hz {
        Some(frequency_hz) if frequency_hz > 0.0 => (((1.0 / frequency_hz) / dt).round() as usize).max(1),
        _ => (count / 8).max(1),
    }
    .min(count.saturating_sub(2))
    .max(1);

    let centered_a = centered_samples(&a[..count]);
    let centered_b = centered_samples(&b[..count]);
    let mut best = f64::NEG_INFINITY;

    for lag in -(max_lag as isize)..=(max_lag as isize) {
        let mut cross = 0.0;
        let mut energy_a = 0.0;
        let mut energy_b = 0.0;

        for index in 0..count {
            let shifted = index as isize + lag;
            if !(0..count as isize).contains(&shifted) {
                continue;
            }

            let a_value = centered_a[index];
            let b_value = centered_b[shifted as usize];
            cross += a_value * b_value;
            energy_a += a_value * a_value;
            energy_b += b_value * b_value;
        }

        if energy_a <= EPSILON || energy_b <= EPSILON {
            continue;
        }

        let normalized = (cross / (energy_a * energy_b).sqrt()).abs();
        if normalized > best {
            best = normalized;
        }
    }

    if best.is_finite() {
        Some(best)
    } else {
        None
    }
}

fn fit_sinusoid(time_values: &[f64], centered_samples: &[f64], frequency_hz: f64) -> Option<SineFit> {
    if frequency_hz <= 0.0 {
        return None;
    }

    let count = time_values.len().min(centered_samples.len());
    if count < MIN_SPECTRAL_SAMPLES {
        return None;
    }

    let origin = time_values[0];
    let omega = 2.0 * std::f64::consts::PI * frequency_hz;
    let mut ss = 0.0;
    let mut cc = 0.0;
    let mut sc = 0.0;
    let mut ys = 0.0;
    let mut yc = 0.0;

    for index in 0..count {
        let angle = omega * (time_values[index] - origin);
        let sin_term = angle.sin();
        let cos_term = angle.cos();
        let sample = centered_samples[index];

        ss += sin_term * sin_term;
        cc += cos_term * cos_term;
        sc += sin_term * cos_term;
        ys += sample * sin_term;
        yc += sample * cos_term;
    }

    let determinant = ss * cc - sc * sc;
    if determinant.abs() <= EPSILON {
        return None;
    }

    let sin_coefficient = (ys * cc - yc * sc) / determinant;
    let cos_coefficient = (yc * ss - ys * sc) / determinant;
    let amplitude = (sin_coefficient * sin_coefficient + cos_coefficient * cos_coefficient).sqrt();
    if amplitude <= EPSILON {
        return None;
    }

    Some(SineFit {
        rms: amplitude / std::f64::consts::SQRT_2,
        phase_radians: cos_coefficient.atan2(sin_coefficient),
    })
}

fn phase_degrees_between(
    time_values: &[f64],
    voltage: &[f64],
    current: &[f64],
    frequency_hz: Option<f64>,
) -> Option<f64> {
    let shared_frequency_hz = frequency_hz?;
    let centered_voltage = centered_samples(voltage);
    let centered_current = centered_samples(current);
    let voltage_fit = fit_sinusoid(time_values, &centered_voltage, shared_frequency_hz)?;
    let current_fit = fit_sinusoid(time_values, &centered_current, shared_frequency_hz)?;
    Some(wrap_phase_degrees((current_fit.phase_radians - voltage_fit.phase_radians).to_degrees()))
}

fn wrap_phase_degrees(phase_degrees: f64) -> f64 {
    let mut wrapped = phase_degrees.rem_euclid(360.0);
    if wrapped > 180.0 {
        wrapped -= 360.0;
    }
    wrapped
}

fn centered_samples(samples: &[f64]) -> Vec<f64> {
    let offset = mean(samples);
    samples.iter().map(|sample| sample - offset).collect()
}

fn mean(samples: &[f64]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }

    samples.iter().sum::<f64>() / samples.len() as f64
}

fn select_window(time_values: &[f64], start_time: Option<f64>, end_time: Option<f64>) -> WindowSelection {
    if time_values.is_empty() {
        return WindowSelection {
            start_index: 0,
            end_index: 0,
            start_time: 0.0,
            end_time: 0.0,
        };
    }

    let fallback_start = time_values[0];
    let fallback_end = *time_values.last().unwrap_or(&fallback_start);
    let requested_start = start_time.unwrap_or(fallback_start);
    let requested_end = end_time.unwrap_or(fallback_end);
    let bounded_start = requested_start.min(requested_end).max(fallback_start);
    let bounded_end = requested_end.max(requested_start).min(fallback_end);

    let start_index = time_values.iter().position(|value| *value >= bounded_start).unwrap_or(0);
    let end_index = time_values
        .iter()
        .rposition(|value| *value <= bounded_end)
        .map(|index| index + 1)
        .unwrap_or(time_values.len());

    if start_index >= end_index {
        return WindowSelection {
            start_index: 0,
            end_index: time_values.len(),
            start_time: fallback_start,
            end_time: fallback_end,
        };
    }

    WindowSelection {
        start_index,
        end_index,
        start_time: time_values[start_index],
        end_time: time_values[end_index - 1],
    }
}

fn duration_seconds(time_values: &[f64]) -> f64 {
    match (time_values.first(), time_values.last()) {
        (Some(start), Some(end)) => end - start,
        _ => 0.0,
    }
}

fn average_sample_interval(time_values: &[f64]) -> Option<f64> {
    if time_values.len() < 2 {
        return None;
    }

    let total = time_values.windows(2).map(|window| window[1] - window[0]).sum::<f64>();
    Some(total / (time_values.len() - 1) as f64)
}

fn rms(samples: &[f64]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }

    let mean_square = samples.iter().map(|sample| sample * sample).sum::<f64>() / samples.len() as f64;
    mean_square.sqrt()
}

fn average_power(voltage: &[f64], current: &[f64]) -> f64 {
    let count = voltage.len().min(current.len());
    if count == 0 {
        return 0.0;
    }

    voltage
        .iter()
        .zip(current.iter())
        .take(count)
        .map(|(v, i)| v * i)
        .sum::<f64>()
        / count as f64
}

fn energy_joules(time_values: &[f64], voltage: &[f64], current: &[f64]) -> Option<f64> {
    let count = time_values.len().min(voltage.len()).min(current.len());
    if count < 2 {
        return None;
    }

    let mut energy = 0.0;
    for index in 1..count {
        let dt = time_values[index] - time_values[index - 1];
        if dt <= 0.0 {
            continue;
        }

        let previous_power = voltage[index - 1] * current[index - 1];
        let current_power = voltage[index] * current[index];
        energy += (previous_power + current_power) * 0.5 * dt;
    }

    Some(energy)
}

fn instantaneous_power_samples(voltage: &[f64], current: &[f64]) -> Vec<f64> {
    voltage
        .iter()
        .zip(current.iter())
        .map(|(voltage_sample, current_sample)| voltage_sample * current_sample)
        .collect()
}

fn decimate_points(time_values: &[f64], samples: &[f64], max_points: usize) -> Vec<PlotPoint> {
    let count = time_values.len().min(samples.len());
    if count == 0 {
        return Vec::new();
    }
    if count <= max_points {
        return time_values
            .iter()
            .zip(samples.iter())
            .take(count)
            .map(|(time_seconds, value)| PlotPoint {
                time_seconds: *time_seconds,
                value: *value,
            })
            .collect();
    }

    let last_index = count - 1;
    let mut selected_indexes = Vec::with_capacity(max_points);
    for step in 0..max_points {
        let index = ((step as f64) * (last_index as f64) / ((max_points - 1) as f64)).round() as usize;
        if selected_indexes.last().copied() != Some(index) {
            selected_indexes.push(index);
        }
    }
    if selected_indexes.last().copied() != Some(last_index) {
        selected_indexes.push(last_index);
    }

    selected_indexes
        .into_iter()
        .map(|index| PlotPoint {
            time_seconds: time_values[index],
            value: samples[index],
        })
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_rms_from_known_samples() {
        let samples = [1.0, -1.0, 1.0, -1.0];
        assert!((rms(&samples) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn computes_average_power_from_voltage_and_current() {
        let voltage = [2.0, 2.0, 2.0, 2.0];
        let current = [3.0, 3.0, 3.0, 3.0];
        assert!((average_power(&voltage, &current) - 6.0).abs() < 1e-9);
    }

    #[test]
    fn builds_instantaneous_power_samples() {
        let voltage = [2.0, -2.0, 1.0];
        let current = [3.0, 4.0, -5.0];
        assert_eq!(instantaneous_power_samples(&voltage, &current), vec![6.0, -8.0, -5.0]);
    }

    #[test]
    fn moving_average_is_centered_and_shrinks_edges() {
        let smoothed = moving_average(&[0.0, 0.0, 10.0, 0.0, 0.0], 3);
        assert_eq!(smoothed.len(), 5);
        assert!((smoothed[0] - 0.0).abs() < 1e-9);
        assert!((smoothed[1] - (10.0 / 3.0)).abs() < 1e-9);
        assert!((smoothed[2] - (10.0 / 3.0)).abs() < 1e-9);
    }

    #[test]
    fn centering_removes_mean_offset() {
        let centered = center_signal(&[2.0, 4.0, 6.0, 8.0]);
        assert!(mean(&centered).abs() < 1e-9);
    }

    #[test]
    fn selects_time_window_bounds() {
        let time_values = [-0.02, -0.01, 0.0, 0.01, 0.02];
        let window = select_window(&time_values, Some(-0.005), Some(0.015));
        assert_eq!(window.start_index, 2);
        assert_eq!(window.end_index, 4);
        assert!((window.start_time - 0.0).abs() < 1e-9);
        assert!((window.end_time - 0.01).abs() < 1e-9);
    }

    #[test]
    fn estimates_frequency_phase_and_thd_for_clean_sine() {
        let dt = 0.0002;
        let frequency_hz = 50.0;
        let phase_deg: f64 = 30.0;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let voltage = time_values
            .iter()
            .map(|time| (2.0 * std::f64::consts::PI * frequency_hz * time).sin())
            .collect::<Vec<_>>();
        let current = time_values
            .iter()
            .map(|time| (2.0 * std::f64::consts::PI * frequency_hz * time + phase_deg.to_radians()).sin())
            .collect::<Vec<_>>();

        let voltage_spectral = spectral_metrics(&time_values, &voltage).unwrap();
        assert!((voltage_spectral.frequency_hz - frequency_hz).abs() < 0.5);
        assert!(voltage_spectral.thd_percent.unwrap() < 1.0);

        let estimated_phase = phase_degrees_between(&time_values, &voltage, &current, Some(voltage_spectral.frequency_hz)).unwrap();
        assert!((estimated_phase - phase_deg).abs() < 3.0);
    }

    #[test]
    fn reports_distortion_for_harmonic_content() {
        let dt = 0.0002;
        let frequency_hz = 50.0;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let distorted = time_values
            .iter()
            .map(|time| {
                let fundamental = (2.0 * std::f64::consts::PI * frequency_hz * time).sin();
                let third_harmonic = 0.1 * (2.0 * std::f64::consts::PI * frequency_hz * 3.0 * time).sin();
                fundamental + third_harmonic
            })
            .collect::<Vec<_>>();

        let spectral = spectral_metrics(&time_values, &distorted).unwrap();
        assert!(spectral.thd_percent.unwrap() > 5.0);
        assert!(spectral.harmonic_summaries.iter().any(|harmonic| harmonic.harmonic_number == 3));
    }

    #[test]
    fn computes_energy_from_constant_power() {
        let time_values = [0.0, 1.0, 2.0, 3.0];
        let voltage = [2.0, 2.0, 2.0, 2.0];
        let current = [3.0, 3.0, 3.0, 3.0];
        let energy = energy_joules(&time_values, &voltage, &current).unwrap();
        assert!((energy - 18.0).abs() < 1e-9);
    }

    #[test]
    fn pairing_prefers_correlated_voltage_trace() {
        let dt = 0.0005;
        let frequency_hz = 60.0;
        let time_values = (0..1200).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let voltage_a = time_values
            .iter()
            .map(|time| (2.0 * std::f64::consts::PI * frequency_hz * time).sin())
            .collect::<Vec<_>>();
        let voltage_b = time_values
            .iter()
            .map(|time| (2.0 * std::f64::consts::PI * frequency_hz * time + std::f64::consts::FRAC_PI_2).sin())
            .collect::<Vec<_>>();
        let current = time_values
            .iter()
            .map(|time| (2.0 * std::f64::consts::PI * frequency_hz * time + 0.2).sin())
            .collect::<Vec<_>>();

        let voltage_a_series = PreparedSeries {
            id: "va".into(),
            label: "Voltage A".into(),
            unit: "V".into(),
            role: TraceRole::Voltage,
            samples: voltage_a,
        };
        let voltage_b_series = PreparedSeries {
            id: "vb".into(),
            label: "Voltage B".into(),
            unit: "V".into(),
            role: TraceRole::Voltage,
            samples: voltage_b,
        };
        let current_series = PreparedSeries {
            id: "ia".into(),
            label: "Current A".into(),
            unit: "A".into(),
            role: TraceRole::Current,
            samples: current,
        };

        let voltages = vec![
            AnalyzedSeries {
                series: &voltage_a_series,
                analysis: analyze_series(&time_values, &voltage_a_series.samples),
            },
            AnalyzedSeries {
                series: &voltage_b_series,
                analysis: analyze_series(&time_values, &voltage_b_series.samples),
            },
        ];
        let current_entry = AnalyzedSeries {
            series: &current_series,
            analysis: analyze_series(&time_values, &current_series.samples),
        };

        let matched = choose_best_voltage(&time_values, &voltages, &current_entry).unwrap();
        assert_eq!(matched.series.id, "va");
    }

    #[test]
    fn recommends_smoothing_for_small_noisy_current_trace() {
        let dt = 0.0005;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let current = time_values
            .iter()
            .enumerate()
            .map(|(index, time)| {
                let signal = 0.08 * (2.0 * std::f64::consts::PI * 50.0 * time).sin();
                let noise = if index % 2 == 0 { 0.03 } else { -0.03 };
                signal + noise
            })
            .collect::<Vec<_>>();

        let series = SignalSeries {
            id: "ia".into(),
            label: "Current A".into(),
            unit: "A".into(),
            role: TraceRole::Current,
            samples: current,
        };

        let recommendation = smoothing_candidate(&series).unwrap();
        assert!(recommendation.noise_ratio > RECOMMENDATION_NOISE_RATIO_THRESHOLD);
        assert!(matches!(recommendation.recommended_window_points, 11 | 31));
    }

    #[test]
    fn recommends_centering_for_offset_trace() {
        let dt = 0.0005;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let voltage = time_values
            .iter()
            .map(|time| 3.0 + (2.0 * std::f64::consts::PI * 50.0 * time).sin())
            .collect::<Vec<_>>();

        let series = SignalSeries {
            id: "va".into(),
            label: "Voltage A".into(),
            unit: "V".into(),
            role: TraceRole::Voltage,
            samples: voltage,
        };

        let recommendation = centering_candidate(&time_values, &series).unwrap();
        assert!(recommendation.offset_percent > CENTERING_OFFSET_PERCENT_THRESHOLD);
    }

    #[test]
    fn half_cycle_asymmetry_detects_even_harmonic_bias() {
        let dt = 0.0002;
        let frequency_hz = 50.0;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let distorted = time_values
            .iter()
            .map(|time| {
                let fundamental = (2.0 * std::f64::consts::PI * frequency_hz * time).sin();
                let second_harmonic = 0.2 * (2.0 * std::f64::consts::PI * frequency_hz * 2.0 * time).sin();
                fundamental + second_harmonic
            })
            .collect::<Vec<_>>();

        let asymmetry = half_cycle_asymmetry_hint(&time_values, &distorted, Some(frequency_hz)).unwrap();
        assert!(asymmetry > HYSTERESIS_HINT_THRESHOLD);
    }

    #[test]
    fn summarize_dataset_marks_conditioning_flags() {
        let time_values = (0..64).map(|i| i as f64 * 0.001).collect::<Vec<_>>();
        let dataset = ParsedDataset {
            imported_file: crate::domain::ImportedFile {
                id: "file".into(),
                display_name: "file.csv".into(),
                source_path: "file.csv".into(),
                format: crate::domain::FileFormat::Csv,
                parser: crate::domain::ParserKind::GenericDelimited,
                byte_size: 0,
                sample_count: time_values.len(),
                time_range: Some(TimeRange {
                    start_seconds: 0.0,
                    end_seconds: *time_values.last().unwrap(),
                }),
            },
            traces: Vec::new(),
            warnings: Vec::new(),
            time_values: time_values.clone(),
            series: vec![SignalSeries {
                id: "voltage".into(),
                label: "Voltage".into(),
                unit: "V".into(),
                role: TraceRole::Voltage,
                samples: time_values
                    .iter()
                    .map(|time| 1.5 + (2.0 * std::f64::consts::PI * 50.0 * time).sin())
                    .collect(),
            }],
        };

        let summary = summarize_dataset(
            &dataset,
            AnalysisView {
                mode: AnalysisMode::Smoothed,
                smoothing_window_points: Some(11),
                centering_enabled: true,
            },
            &[],
        );

        assert_eq!(summary.analysis_view.mode, AnalysisMode::Smoothed);
        assert_eq!(summary.analysis_view.smoothing_window_points, Some(11));
        assert!(summary.analysis_view.centering_enabled);
    }

    #[test]
    fn derives_magnetic_loop_metrics() {
        let dt = 0.0002;
        let frequency_hz = 50.0;
        let time_values = (0..2000).map(|i| i as f64 * dt).collect::<Vec<_>>();
        let current = time_values
            .iter()
            .map(|time| 0.5 * (2.0 * std::f64::consts::PI * frequency_hz * time).sin())
            .collect::<Vec<_>>();
        let pickup_voltage = time_values
            .iter()
            .map(|time| 0.2 * (2.0 * std::f64::consts::PI * frequency_hz * time).cos())
            .collect::<Vec<_>>();

        let dataset = ParsedDataset {
            imported_file: crate::domain::ImportedFile {
                id: "file".into(),
                display_name: "file.csv".into(),
                source_path: "file.csv".into(),
                format: crate::domain::FileFormat::Csv,
                parser: crate::domain::ParserKind::GenericDelimited,
                byte_size: 0,
                sample_count: time_values.len(),
                time_range: Some(TimeRange {
                    start_seconds: 0.0,
                    end_seconds: *time_values.last().unwrap(),
                }),
            },
            traces: Vec::new(),
            warnings: Vec::new(),
            time_values: time_values.clone(),
            series: vec![
                SignalSeries {
                    id: "voltage".into(),
                    label: "Pickup".into(),
                    unit: "V".into(),
                    role: TraceRole::Voltage,
                    samples: pickup_voltage,
                },
                SignalSeries {
                    id: "current".into(),
                    label: "Magnetizing".into(),
                    unit: "A".into(),
                    role: TraceRole::Current,
                    samples: current,
                },
            ],
        };

        let result = analyze_magnetic_loop(
            &dataset,
            AnalysisView::default(),
            &[],
            None,
            None,
            &MagneticAnalysisConfig {
                current_trace_id: Some("current".into()),
                voltage_trace_id: Some("voltage".into()),
                current_scale_amps_per_unit: 1.0,
                voltage_scale_volts_per_unit: 1.0,
                primary_turns: 100.0,
                secondary_turns: 50.0,
                magnetic_path_length_m: 0.25,
                core_area_m2: 2.0e-4,
                invert_current: false,
                invert_voltage: false,
            },
        )
        .unwrap();

        assert!(result.max_h_amp_per_meter > 0.0);
        assert!(result.max_b_tesla > 0.0);
        assert!(result.loop_points.len() >= 64);
    }
}
