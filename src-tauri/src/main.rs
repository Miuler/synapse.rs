// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use app_lib::infrastructure::entrypoint::mcp::server::McpStdioServer;
use app_lib::infrastructure::entrypoint::mcp::tool_handler::McpToolHandler;
use app_lib::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
use app_lib::infrastructure::repository::git::version_control_impl::VersionControlImpl;
use app_lib::infrastructure::repository::tantivy::full_text_index_impl::FullTextIndexImpl;
use std::env;
use std::io;
use std::path::PathBuf;
use std::sync::Arc;

fn main() {
    let args: Vec<String> = env::args().collect();

    // Puente stdio → HTTP hacia el MCP de la instancia de Synapse abierta (lo usan los agentes)
    if let Some(i) = args.iter().position(|a| a == "--mcp-proxy") {
        let Some(url) = args.get(i + 1) else {
            eprintln!("Uso: synapsers --mcp-proxy <url>");
            std::process::exit(2);
        };
        let stdin = io::stdin();
        let stdout = io::stdout();
        if let Err(e) = app_lib::infrastructure::entrypoint::mcp::stdio_http_bridge::run(
            url,
            stdin.lock(),
            stdout.lock(),
        ) {
            eprintln!("[Synapse MCP proxy] {e}");
        }
        return;
    }

    // Comprobar si se solicitó arrancar como servidor MCP
    let is_mcp_mode = args.iter().any(|arg| arg == "--mcp");

    if is_mcp_mode {
        // En modo MCP, todos los logs deben ir a stderr para no contaminar stdout (canal JSON-RPC)
        eprintln!("[Synapse MCP] Iniciando servidor MCP local vía stdio...");

        // Determinar ruta de la bóveda
        let mut vault_path = None;
        let mut iter = args.iter().skip(1);
        while let Some(arg) = iter.next() {
            if (arg == "--vault" || arg == "-v")
                && let Some(target) = iter.next()
            {
                vault_path = Some(PathBuf::from(target));
            }
        }

        let resolved_vault =
            vault_path.unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));

        let canonical_vault = resolved_vault.canonicalize().unwrap_or(resolved_vault);
        eprintln!("[Synapse MCP] Bóveda activa: {:?}", canonical_vault);

        let note_repo = NoteRepositoryImpl::new();

        // Inicializar Tantivy Index si existe el directorio .synapse/index o abrir/crear
        let fts_dir = canonical_vault.join(".synapse").join("index");
        let full_text_index = match FullTextIndexImpl::open_or_create(&fts_dir) {
            Ok(idx) => Some(Arc::new(idx)),
            Err(e) => {
                eprintln!(
                    "[Synapse MCP] Advertencia: No se pudo abrir índice Tantivy: {}",
                    e
                );
                None
            }
        };

        // Inicializar VersionControlImpl
        let git_service = Some(Arc::new(VersionControlImpl));

        let mcp_tool_handler = McpToolHandler::new(canonical_vault, note_repo, full_text_index, git_service, std::sync::Arc::new(app_lib::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl), std::sync::Arc::new(app_lib::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl));
        // Sin ventana no hay a quién preguntar: solo se consultan las bóvedas ya autorizadas
        let mcp_tool_handler = mcp_tool_handler.with_vaults(
            Some(Arc::new(
                app_lib::infrastructure::integration::service::vault_catalog_impl::VaultCatalogImpl,
            )),
            None,
        );
        let mcp_server = McpStdioServer::new(mcp_tool_handler);

        let rt = match tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                eprintln!("[Synapse MCP] Error iniciando runtime Tokio: {}", e);
                return;
            }
        };

        if let Err(e) = rt.block_on(mcp_server.serve_stdio()) {
            eprintln!("[Synapse MCP] Error en el bucle stdio: {}", e);
        }
        return;
    }

    // Modo normal: aplicación de escritorio Tauri
    app_lib::run();
}
