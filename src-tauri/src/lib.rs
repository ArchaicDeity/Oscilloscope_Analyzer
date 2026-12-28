mod analysis;
mod application;
mod commands;
mod domain;
mod errors;
mod parsers;

use application::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::health_check,
            commands::get_workspace_snapshot,
            commands::get_analysis_payload,
            commands::import_files,
            commands::get_plot_payload,
            commands::export_plot_svg
        ])
        .run(tauri::generate_context!())
        .expect("failed to run oscilloscope analyzer");
}
