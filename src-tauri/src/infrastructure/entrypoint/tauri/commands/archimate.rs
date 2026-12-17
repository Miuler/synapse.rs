use crate::infrastructure::archimate::exchange::{ExchangeModel, to_exchange};

/// Recibe el XML y no una ruta: así se ve también lo que aún no se ha guardado.
#[tauri::command]
pub async fn archimate_to_exchange(content: String) -> Result<ExchangeModel, String> {
    tauri::async_runtime::spawn_blocking(move || to_exchange(&content))
        .await
        .map_err(|e| e.to_string())?
}
