use std::path::Path;

use crate::domain::{
    FileFormat, ImportedFile, ParserKind, SignalTrace, TimeRange, TraceRole,
};
use crate::errors::AppError;

const TIEPIE_SIGNATURE: &str = "ASCII data file created with TiePie Multi Channel software.";

#[derive(Debug, Clone)]
pub struct ParsedDataset {
    pub imported_file: ImportedFile,
    pub traces: Vec<SignalTrace>,
    pub warnings: Vec<String>,
    pub time_values: Vec<f64>,
    pub series: Vec<SignalSeries>,
}

#[derive(Debug, Clone)]
pub struct SignalSeries {
    pub id: String,
    pub label: String,
    pub unit: String,
    pub role: TraceRole,
    pub samples: Vec<f64>,
}

#[derive(Debug, Clone)]
struct ColumnProfile {
    label: String,
    unit: String,
    role: TraceRole,
    values: Vec<f64>,
}

pub struct ParserRegistry;

impl ParserRegistry {
    pub fn parse_path(path: &Path) -> Result<ParsedDataset, AppError> {
        let text = std::fs::read_to_string(path).map_err(|error| AppError::Io {
            path: path.display().to_string(),
            message: error.to_string(),
        })?;
        let byte_size = std::fs::metadata(path)
            .map_err(|error| AppError::Io {
                path: path.display().to_string(),
                message: error.to_string(),
            })?
            .len();

        let file_format = FileFormat::from_path(path);
        let mut warnings = Vec::new();
        if let Some(warning) = file_format.as_warning(&display_name(path)) {
            warnings.push(warning);
        }

        let mut dataset = if text.contains(TIEPIE_SIGNATURE) {
            TiePieAsciiParser::parse(path, text, byte_size, file_format)?
        } else {
            GenericDelimitedParser::parse(path, text, byte_size, file_format)?
        };
        dataset.warnings.splice(0..0, warnings);
        Ok(dataset)
    }
}

struct TiePieAsciiParser;

impl TiePieAsciiParser {
    fn parse(
        path: &Path,
        text: String,
        byte_size: u64,
        file_format: FileFormat,
    ) -> Result<ParsedDataset, AppError> {
        let lines: Vec<&str> = text.lines().collect();
        let header_index = lines
            .iter()
            .position(|line| line.trim_start().starts_with("Relative time;"))
            .ok_or_else(|| AppError::Parse {
                path: path.display().to_string(),
                message: "TiePie header row was not found".into(),
            })?;

        let headers: Vec<String> = lines[header_index]
            .trim()
            .split(';')
            .map(|value| value.trim().to_string())
            .collect();
        let units: Vec<String> = lines
            .get(header_index + 1)
            .map(|line| line.trim())
            .ok_or_else(|| AppError::Parse {
                path: path.display().to_string(),
                message: "units row missing after TiePie header".into(),
            })?
            .split(';')
            .map(|value| value.trim().to_string())
            .collect();

        if headers.len() != units.len() || headers.len() < 2 {
            return Err(AppError::Parse {
                path: path.display().to_string(),
                message: "header and units rows are inconsistent".into(),
            });
        }

        let mut time_values = Vec::new();
        let mut columns: Vec<ColumnProfile> = headers
            .iter()
            .zip(units.iter())
            .skip(1)
            .map(|(label, unit)| ColumnProfile {
                label: label.clone(),
                unit: unit.clone(),
                role: infer_role(label, unit),
                values: Vec::new(),
            })
            .collect();

        for line in lines.iter().skip(header_index + 2).filter(|line| !line.trim().is_empty()) {
            let fields: Vec<&str> = line.split(';').map(|value| value.trim()).collect();
            if fields.len() != headers.len() {
                return Err(AppError::Parse {
                    path: path.display().to_string(),
                    message: format!("data row has {} fields but expected {}", fields.len(), headers.len()),
                });
            }

            time_values.push(parse_numeric(fields[0], path)?);
            for (index, column) in columns.iter_mut().enumerate() {
                column.values.push(parse_numeric(fields[index + 1], path)?);
            }
        }

        build_dataset(path, byte_size, file_format, ParserKind::TiePieAscii, time_values, columns, Vec::new())
    }
}

struct GenericDelimitedParser;

impl GenericDelimitedParser {
    fn parse(
        path: &Path,
        text: String,
        byte_size: u64,
        file_format: FileFormat,
    ) -> Result<ParsedDataset, AppError> {
        let delimiter = detect_delimiter(&text).ok_or_else(|| AppError::Parse {
            path: path.display().to_string(),
            message: "failed to detect a supported delimiter".into(),
        })?;
        let rows: Vec<Vec<String>> = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(|line| line.split(delimiter).map(|value| value.trim().to_string()).collect())
            .collect();

        if rows.len() < 3 {
            return Err(AppError::Parse {
                path: path.display().to_string(),
                message: "not enough rows for header, units, and data".into(),
            });
        }

        let headers = &rows[0];
        let units = &rows[1];
        if headers.len() != units.len() || headers.len() < 2 {
            return Err(AppError::Parse {
                path: path.display().to_string(),
                message: "header and units rows are inconsistent".into(),
            });
        }

        let mut warnings = vec!["Parsed with the generic delimited parser. Column semantics may need refinement.".into()];
        let mut time_values = Vec::new();
        let mut columns: Vec<ColumnProfile> = headers
            .iter()
            .zip(units.iter())
            .skip(1)
            .map(|(label, unit)| ColumnProfile {
                label: label.clone(),
                unit: unit.clone(),
                role: infer_role(label, unit),
                values: Vec::new(),
            })
            .collect();

        for row in rows.iter().skip(2) {
            if row.len() != headers.len() {
                warnings.push(format!("Skipped malformed row with {} fields; expected {}.", row.len(), headers.len()));
                continue;
            }

            time_values.push(parse_numeric(&row[0], path)?);
            for (index, column) in columns.iter_mut().enumerate() {
                column.values.push(parse_numeric(&row[index + 1], path)?);
            }
        }

        build_dataset(path, byte_size, file_format, ParserKind::GenericDelimited, time_values, columns, warnings)
    }
}

fn build_dataset(
    path: &Path,
    byte_size: u64,
    file_format: FileFormat,
    parser: ParserKind,
    time_values: Vec<f64>,
    columns: Vec<ColumnProfile>,
    warnings: Vec<String>,
) -> Result<ParsedDataset, AppError> {
    if time_values.is_empty() {
        return Err(AppError::Parse {
            path: path.display().to_string(),
            message: "no numeric sample rows were found".into(),
        });
    }

    let imported_file_id = path.to_string_lossy().into_owned();
    let imported_file = ImportedFile {
        id: imported_file_id.clone(),
        display_name: display_name(path),
        source_path: path.to_string_lossy().into_owned(),
        format: file_format,
        parser,
        byte_size,
        sample_count: time_values.len(),
        time_range: Some(TimeRange {
            start_seconds: *time_values.first().expect("time values are present"),
            end_seconds: *time_values.last().expect("time values are present"),
        }),
    };

    let mut traces = Vec::with_capacity(columns.len());
    let mut series = Vec::with_capacity(columns.len());

    for (index, column) in columns.into_iter().enumerate() {
        let trace_id = format!("{}::{}", imported_file_id, index + 1);
        let (min_value, max_value) = value_range(&column.values);
        traces.push(SignalTrace {
            id: trace_id.clone(),
            source_file_id: imported_file_id.clone(),
            label: column.label.clone(),
            unit: column.unit.clone(),
            role: column.role,
            sample_count: column.values.len(),
            min_value,
            max_value,
        });
        series.push(SignalSeries {
            id: trace_id,
            label: column.label,
            unit: column.unit,
            role: column.role,
            samples: column.values,
        });
    }

    Ok(ParsedDataset {
        imported_file,
        traces,
        warnings,
        time_values,
        series,
    })
}

fn parse_numeric(value: &str, path: &Path) -> Result<f64, AppError> {
    value.parse::<f64>().map_err(|error| AppError::Parse {
        path: path.display().to_string(),
        message: format!("failed to parse numeric value '{value}': {error}"),
    })
}

fn value_range(values: &[f64]) -> (f64, f64) {
    let mut min_value = f64::INFINITY;
    let mut max_value = f64::NEG_INFINITY;
    for value in values {
        min_value = min_value.min(*value);
        max_value = max_value.max(*value);
    }
    (min_value, max_value)
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| path.display().to_string())
}

fn detect_delimiter(text: &str) -> Option<char> {
    [';', ',', '\t']
        .into_iter()
        .max_by_key(|delimiter| text.lines().take(8).map(|line| line.matches(*delimiter).count()).sum::<usize>())
        .filter(|delimiter| text.lines().take(8).any(|line| line.contains(*delimiter)))
}

fn infer_role(label: &str, unit: &str) -> TraceRole {
    let label_lower = label.to_ascii_lowercase();
    let unit_lower = unit.to_ascii_lowercase();

    if unit_lower == "a" || label_lower.contains("current") {
        TraceRole::Current
    } else if unit_lower == "v" || label_lower.contains("voltage") {
        TraceRole::Voltage
    } else if label_lower.contains("aux") || label_lower.contains("reference") {
        TraceRole::Auxiliary
    } else {
        TraceRole::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_delimiter_from_tiepie_sample() {
        let text = "Relative time;Ch1;Ch2
s;A;V
0.0;1.0;2.0
";
        assert_eq!(detect_delimiter(text), Some(';'));
    }

    #[test]
    fn infers_current_and_voltage_roles() {
        assert!(matches!(infer_role("Ch1", "A"), TraceRole::Current));
        assert!(matches!(infer_role("Ch2", "V"), TraceRole::Voltage));
        assert!(matches!(infer_role("Aux Ref", "arb"), TraceRole::Auxiliary));
    }
}
