use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "snake_case")]
pub enum AppError {
    #[error("import request did not include any file paths")]
    EmptyImportRequest,
    #[error("file does not exist: {0}")]
    MissingPath(String),
    #[error("failed to read file metadata for {path}: {message}")]
    Io { path: String, message: String },
    #[error("failed to parse oscilloscope export {path}: {message}")]
    Parse { path: String, message: String },
    #[error("workspace state lock was poisoned")]
    StatePoisoned,
    #[error("dataset not found for file id: {0}")]
    DatasetNotFound(String),
    #[error("export path must be a non-empty .svg file path: {0}")]
    InvalidExportPath(String),
}
