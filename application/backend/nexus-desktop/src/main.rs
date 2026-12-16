#![deny(warnings)]
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use nexus_core::error::ApiErrorPayload;
use nexus_core::NexusEngine;
use serde_json::Value;
use tauri::State;

#[tauri::command]
async fn nexus_rpc(
    cmd: String,
    args: Value,
    engine: State<'_, NexusEngine>,
) -> Result<Value, ApiErrorPayload> {
    engine
        .dispatch(&cmd, args)
        .await
        .map_err(|e| e.to_payload())
}

fn main() {
    let engine = NexusEngine::init_default().expect("Failed to initialize NEXUS Core Engine");

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(engine)
        .invoke_handler(tauri::generate_handler![nexus_rpc])
        .run(tauri::generate_context!())
        .expect("Error while running NEXUS Tauri desktop application");
}
