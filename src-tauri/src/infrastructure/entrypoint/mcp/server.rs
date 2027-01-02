use crate::infrastructure::repository::file::mcp_port_registry;
use crate::domain::note::note_repository::NoteRepository;
use crate::domain::search::full_text_index::FullTextIndex;
use crate::domain::version::version_control::VersionControl;
use crate::infrastructure::entrypoint::mcp::config_tools::{ConfigAssistant, PRIVATE_TOOL_PREFIX};
use crate::infrastructure::entrypoint::mcp::dto::*;
use crate::infrastructure::entrypoint::mcp::tool_handler::McpToolHandler;
use crate::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
use crate::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl;
use crate::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl;
use crate::infrastructure::repository::git::version_control_impl::VersionControlImpl;
use bytes::Bytes;
use http::{HeaderMap, HeaderValue, Method, Request, Response, StatusCode, header};
use http_body_util::{BodyExt, Full, Limited, combinators::BoxBody};
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, Extensions, GetPromptRequestParams,
    GetPromptResponse, Implementation, ListPromptsResult, ListResourcesResult, ListToolsResult,
    PaginatedRequestParams, ProtocolVersion, ReadResourceRequestParams, ReadResourceResponse,
    ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::{RequestContext, RoleServer, ServerInitializeError};
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData as McpError, ServerHandler, ServiceExt};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::convert::Infallible;
use std::future::Future;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpListener as TokioTcpListener;
use tokio_util::sync::CancellationToken;

/// Cabecera HTTP con el token de sesión de un agente abierto por Synapse: abre las herramientas
/// privadas. No figura en las cabeceras que admite el preflight, así que una página no puede enviarla.
pub const SESSION_HEADER: &str = "x-synapse-session";
/// El mismo token para el puente stdio: va en su entorno, nunca en sus argumentos.
pub const SESSION_ENV: &str = "SYNAPSE_MCP_SESSION";

/// Límite máximo de lectura del cuerpo HTTP en el endpoint MCP / peer (4 MiB).
const MAX_HTTP_BODY_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
struct SessionOwner {
    conversation: Option<String>,
    session: Option<String>,
}

/// Los tokens de las sesiones de agentes abiertas. Solo viven en memoria.
#[derive(Default)]
pub struct SessionTokens(Mutex<HashMap<String, SessionOwner>>);

impl SessionTokens {
    fn owners(&self) -> std::sync::MutexGuard<'_, HashMap<String, SessionOwner>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Un token nuevo, válido desde ya: el agente puede usarlo mientras abre la sesión.
    pub fn issue(&self, conversation: Option<&str>) -> String {
        let token = mcp_port_registry::random_token();
        let owner = SessionOwner {
            conversation: conversation.map(str::to_string),
            session: None,
        };
        self.owners().insert(token.clone(), owner);
        token
    }

    /// La sesión quedó abierta con `token`: los anteriores de esa sesión o conversación dejan de valer.
    pub fn bind(&self, token: &str, session: &str) {
        let mut owners = self.owners();
        let Some(mut owner) = owners.remove(token) else {
            return;
        };
        owners.retain(|_, other| {
            other.session.as_deref() != Some(session)
                && (owner.conversation.is_none() || other.conversation != owner.conversation)
        });
        owner.session = Some(session.to_string());
        owners.insert(token.to_string(), owner);
    }

    pub fn revoke(&self, token: &str) {
        self.owners().remove(token);
    }

    pub fn revoke_session(&self, session: &str) {
        self.owners()
            .retain(|_, owner| owner.session.as_deref() != Some(session));
    }

    pub fn accepts(&self, token: &str) -> bool {
        self.owners().contains_key(token)
    }
}

pub fn session_tokens() -> &'static SessionTokens {
    static TOKENS: std::sync::OnceLock<SessionTokens> = std::sync::OnceLock::new();
    TOKENS.get_or_init(SessionTokens::default)
}

/// Si el cuerpo de un pedido llama a una herramienta privada.
fn calls_private_tool(body: &str) -> bool {
    serde_json::from_str::<Value>(body).is_ok_and(|request| {
        request["method"] == "tools/call"
            && request["params"]["name"]
                .as_str()
                .is_some_and(|name| name.starts_with(PRIVATE_TOOL_PREFIX))
    })
}

/// Configuración compartida del servidor MCP anunciada tanto en `initialize` como en `server/discover`.
fn server_config() -> ServerConfig {
    let capabilities = ServerCapabilities::builder()
        .enable_tools()
        .enable_resources()
        .enable_prompts()
        .build();
    ServerConfig::new(capabilities)
        .with_protocol_version(ProtocolVersion::LATEST_WITH_INITIALIZE)
        .with_server_info(Implementation::new(
            "synapse-mcp-server",
            env!("CARGO_PKG_VERSION"),
        ))
}

async fn run_blocking<F, T>(f: F) -> Result<T, McpError>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| McpError::internal_error(format!("MCP worker failed: {e}"), None))
}

async fn delegate_list_tools<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
) -> Result<ListToolsResult, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    let res = run_blocking(move || handler.list_tools()).await?;
    Ok(ListToolsResult::with_all_items(
        res.tools.into_iter().map(Into::into).collect(),
    ))
}

fn find_tool<R, I, G>(handler: &McpToolHandler<R, I, G>, name: &str) -> Option<Tool>
where
    R: NoteRepository,
    I: FullTextIndex + ?Sized,
    G: VersionControl,
{
    handler
        .list_tools()
        .tools
        .into_iter()
        .find(|t| t.name == name)
        .map(Into::into)
}

async fn delegate_call_tool<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
    request: CallToolRequestParams,
) -> Result<CallToolResponse, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    let name = request.name;
    let args = request.arguments.map(Value::Object);
    let res = run_blocking(move || handler.call_tool(&name, args)).await?;
    Ok(CallToolResult::from(res).into())
}

async fn delegate_list_resources<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
) -> Result<ListResourcesResult, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    run_blocking(move || handler.list_resources()).await
}

async fn delegate_read_resource<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
    request: ReadResourceRequestParams,
) -> Result<ReadResourceResponse, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    let uri = request.uri;
    let res = run_blocking(move || handler.read_resource(&uri)).await?;
    res.map(Into::into)
        .map_err(|e| McpError::invalid_params(e, None))
}

async fn delegate_list_prompts<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
) -> Result<ListPromptsResult, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    run_blocking(move || handler.list_prompts()).await
}

async fn delegate_get_prompt<R, I, G>(
    handler: Arc<McpToolHandler<R, I, G>>,
    request: GetPromptRequestParams,
) -> Result<GetPromptResponse, McpError>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    let name = request.name;
    let args = request.arguments.map(Value::Object);
    let res = run_blocking(move || handler.get_prompt(&name, args)).await?;
    res.map(Into::into)
        .map_err(|e| McpError::invalid_params(e, None))
}

/// Adaptador `rmcp::ServerHandler` para un manejador estático (modo stdio `--mcp`).
struct StaticMcpHandler<R: NoteRepository, I: FullTextIndex + ?Sized, G: VersionControl>(
    Arc<McpToolHandler<R, I, G>>,
);

impl<R, I, G> ServerHandler for StaticMcpHandler<R, I, G>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    fn get_info(&self) -> ServerConfig {
        server_config()
    }

    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, McpError>> + Send + '_ {
        delegate_list_tools(Arc::clone(&self.0))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        find_tool(&self.0, name)
    }

    fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<CallToolResponse, McpError>> + Send + '_ {
        delegate_call_tool(Arc::clone(&self.0), request)
    }

    fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListResourcesResult, McpError>> + Send + '_ {
        delegate_list_resources(Arc::clone(&self.0))
    }

    fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ReadResourceResponse, McpError>> + Send + '_ {
        delegate_read_resource(Arc::clone(&self.0), request)
    }

    fn list_prompts(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListPromptsResult, McpError>> + Send + '_ {
        delegate_list_prompts(Arc::clone(&self.0))
    }

    fn get_prompt(
        &self,
        request: GetPromptRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<GetPromptResponse, McpError>> + Send + '_ {
        delegate_get_prompt(Arc::clone(&self.0), request)
    }
}

/// Servidor MCP local que se comunica a través de entrada/salida estándar (stdio) mediante `rmcp`.
pub struct McpStdioServer<R: NoteRepository, I: FullTextIndex + ?Sized, G: VersionControl> {
    tool_handler: Arc<McpToolHandler<R, I, G>>,
}

impl<R: NoteRepository, I: FullTextIndex + ?Sized, G: VersionControl> McpStdioServer<R, I, G> {
    pub fn new(tool_handler: McpToolHandler<R, I, G>) -> Self {
        Self {
            tool_handler: Arc::new(tool_handler),
        }
    }
}

impl<R, I, G> McpStdioServer<R, I, G>
where
    R: NoteRepository + 'static,
    I: FullTextIndex + ?Sized + 'static,
    G: VersionControl + 'static,
{
    /// Ejecuta el servidor MCP sobre `stdin` / `stdout` hasta que el cliente cierre la conexión.
    pub async fn serve_stdio(self) -> Result<(), String> {
        let handler = StaticMcpHandler(self.tool_handler);
        match handler.serve(rmcp::transport::stdio()).await {
            Ok(running) => running
                .waiting()
                .await
                .map(|_| ())
                .map_err(|e| e.to_string()),
            Err(ServerInitializeError::ConnectionClosed(_)) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Ejecuta el servidor MCP sobre un par genérico `AsyncRead` / `AsyncWrite` (útil en pruebas).
    pub async fn serve_io<Rdr, Wtr>(self, reader: Rdr, writer: Wtr) -> Result<(), String>
    where
        Rdr: AsyncRead + Send + Unpin + 'static,
        Wtr: AsyncWrite + Send + Unpin + 'static,
    {
        let handler = StaticMcpHandler(self.tool_handler);
        match handler.serve((reader, writer)).await {
            Ok(running) => running
                .waiting()
                .await
                .map(|_| ())
                .map_err(|e| e.to_string()),
            Err(ServerInitializeError::ConnectionClosed(_)) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Adaptador `rmcp::ServerHandler` dinámico para el runtime HTTP en proceso: resuelve en cada
/// petición la bóveda activa, los servicios de ventana y si las herramientas privadas están habilitadas.
#[derive(Clone)]
struct DynamicMcpHandler {
    provider: Arc<dyn McpContextProvider>,
}

impl DynamicMcpHandler {
    fn new(provider: Arc<dyn McpContextProvider>) -> Self {
        Self { provider }
    }

    fn build_tool_handler(
        &self,
        extensions: &Extensions,
    ) -> Arc<McpToolHandler<NoteRepositoryImpl, dyn FullTextIndex, VersionControlImpl>> {
        let parts = extensions.get::<http::request::Parts>();
        let caller = parts
            .and_then(|p| p.uri.query())
            .and_then(parse_caller_from_query);
        let session_token = parts
            .and_then(|p| p.headers.get(SESSION_HEADER))
            .and_then(|v| v.to_str().ok());
        // Los navegadores declaran el origen: desde una página no hay herramientas privadas
        let from_web = parts.is_some_and(|p| p.headers.contains_key(header::ORIGIN));
        let private = !from_web && session_token.is_some_and(|token| session_tokens().accepts(token));

        let pinned_vault = parts
            .and_then(|p| p.uri.query())
            .and_then(parse_vault_from_query)
            .filter(|p| p.is_dir());
        let (vault_opt, fts_opt) = self.provider.get_context();
        let (active_vault, fts_opt) = match pinned_vault {
            Some(pinned) => {
                let same_as_active = vault_opt.as_ref().is_some_and(|active| {
                    active.canonicalize().unwrap_or_else(|_| active.clone())
                        == pinned.canonicalize().unwrap_or_else(|_| pinned.clone())
                });
                (pinned, if same_as_active { fts_opt } else { None })
            }
            None => (vault_opt.unwrap_or_else(|| PathBuf::from(".")), fts_opt),
        };
        let note_repo = NoteRepositoryImpl::new();
        let git_service = Some(Arc::new(VersionControlImpl));
        let (catalog, prompter) = self.provider.vault_access();

        Arc::new(
            McpToolHandler::new(
                active_vault,
                note_repo,
                fts_opt,
                git_service,
                Arc::new(VaultItemRepositoryImpl),
                Arc::new(PdfDocumentRepositoryImpl),
            )
            .with_feedback(Arc::new(crate::infrastructure::repository::file::feedback_repository_impl::FeedbackRepositoryImpl))
            .with_diagram_renderer(self.provider.diagram_renderer())
            .with_conversations(self.provider.conversation_hub(), caller)
            .with_vaults(catalog, prompter)
            .with_private_tools(private)
            .with_config_assistant(self.provider.config_assistant()),
        )
    }
}

impl ServerHandler for DynamicMcpHandler {
    fn get_info(&self) -> ServerConfig {
        server_config()
    }

    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_list_tools(handler)
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        // Solo se usa internamente en `rmcp` para validar cabeceras `Mcp-Param-*` (SEP-2243).
        let handler = McpToolHandler::new(
            PathBuf::from("."),
            NoteRepositoryImpl::new(),
            None::<Arc<dyn FullTextIndex>>,
            None::<Arc<VersionControlImpl>>,
            Arc::new(VaultItemRepositoryImpl),
            Arc::new(PdfDocumentRepositoryImpl),
        )
        .with_private_tools(true);
        find_tool(&handler, name)
    }

    fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<CallToolResponse, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_call_tool(handler, request)
    }

    fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListResourcesResult, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_list_resources(handler)
    }

    fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ReadResourceResponse, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_read_resource(handler, request)
    }

    fn list_prompts(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListPromptsResult, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_list_prompts(handler)
    }

    fn get_prompt(
        &self,
        request: GetPromptRequestParams,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<GetPromptResponse, McpError>> + Send + '_ {
        let handler = self.build_tool_handler(&context.extensions);
        delegate_get_prompt(handler, request)
    }
}

pub type McpStatusCallback = Arc<dyn Fn(McpRuntimeStatus) + Send + Sync>;

/// Proveedor dinámico para obtener el workspace actual y componentes del AppState
pub trait McpContextProvider: Send + Sync {
    fn get_context(&self) -> (Option<PathBuf>, Option<Arc<dyn FullTextIndex>>);
    /// Quién dibuja los diagramas como imagen, si hay una ventana de Synapse.
    fn diagram_renderer(
        &self,
    ) -> Option<Arc<dyn crate::application::service::diagram_renderer::DiagramRenderer>> {
        None
    }
    /// Otras bóvedas consultables y a quién pedir permiso (la ventana).
    #[allow(clippy::type_complexity)]
    fn vault_access(
        &self,
    ) -> (
        Option<Arc<dyn crate::application::service::vault_catalog::VaultCatalog>>,
        Option<Arc<dyn crate::application::service::vault_catalog::UserPrompter>>,
    ) {
        (None, None)
    }
    /// Ayuda a configurar lo que el usuario tiene abierto en la ventana, si la hay.
    fn config_assistant(&self) -> Option<Arc<ConfigAssistant>> {
        None
    }
    /// Las conversaciones de agentes de la ventana, si la hay.
    fn conversation_hub(
        &self,
    ) -> Option<Arc<dyn crate::application::service::conversation_hub::ConversationHub>> {
        None
    }
}

/// Servidor MCP en segundo plano (Streamable HTTP sobre `rmcp`) que corre en el mismo proceso de Synapse
pub struct McpBackgroundRuntime {
    is_running: Arc<AtomicBool>,
    port: Arc<AtomicUsize>,
    requests_handled: Arc<AtomicUsize>,
    last_error: Arc<Mutex<Option<String>>>,
    worker_handle: Mutex<Option<thread::JoinHandle<()>>>,
    shutdown_token: Mutex<Option<CancellationToken>>,
    provider: Arc<dyn McpContextProvider>,
    on_status_change: Arc<Mutex<Option<McpStatusCallback>>>,
    current_vault: Arc<Mutex<Option<PathBuf>>>,
}

impl McpBackgroundRuntime {
    pub const DEFAULT_PORT: u16 = mcp_port_registry::DEFAULT_MCP_PORT;

    pub fn new(provider: Arc<dyn McpContextProvider>) -> Self {
        Self {
            is_running: Arc::new(AtomicBool::new(false)),
            port: Arc::new(AtomicUsize::new(Self::DEFAULT_PORT as usize)),
            requests_handled: Arc::new(AtomicUsize::new(0)),
            last_error: Arc::new(Mutex::new(None)),
            worker_handle: Mutex::new(None),
            shutdown_token: Mutex::new(None),
            provider,
            on_status_change: Arc::new(Mutex::new(None)),
            current_vault: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_on_status_change(&self, cb: McpStatusCallback) {
        if let Ok(mut lock) = self.on_status_change.lock() {
            *lock = Some(cb);
        }
    }

    fn notify_status_change(&self) {
        let status = self.get_status();
        if let Ok(lock) = self.on_status_change.lock()
            && let Some(ref cb) = *lock
        {
            cb(status);
        }
    }

    pub fn get_status(&self) -> McpRuntimeStatus {
        let running = self.is_running.load(Ordering::SeqCst);
        let (vault_opt, _) = self.provider.get_context();
        let port = if running {
            self.port.load(Ordering::SeqCst) as u16
        } else if let Some(ref v) = vault_opt {
            mcp_port_registry::get_vault_port(v).unwrap_or(Self::DEFAULT_PORT)
        } else {
            self.port.load(Ordering::SeqCst) as u16
        };
        let endpoint = format!("http://127.0.0.1:{}/mcp", port);
        let active_vault = vault_opt.map(|p| p.to_string_lossy().to_string());
        let requests_handled = self.requests_handled.load(Ordering::SeqCst);
        let last_error = self.last_error.lock().ok().and_then(|g| g.clone());

        McpRuntimeStatus {
            running,
            port,
            endpoint,
            active_vault,
            requests_handled,
            last_error,
        }
    }

    pub fn start(&self) -> Result<McpRuntimeStatus, String> {
        if self.is_running.load(Ordering::SeqCst) {
            return Ok(self.get_status());
        }

        let (vault_opt, _) = self.provider.get_context();
        let (listener, actual_port) = match vault_opt {
            Some(ref vault_path) => {
                let res = mcp_port_registry::allocate_and_bind_port(vault_path, None)?;
                mcp_port_registry::record_mcp_started(vault_path, res.1);
                if let Ok(mut lock) = self.current_vault.lock() {
                    *lock = Some(vault_path.clone());
                }
                res
            }
            None => {
                let l = TcpListener::bind(format!("127.0.0.1:{}", Self::DEFAULT_PORT))
                    .or_else(|_| TcpListener::bind("127.0.0.1:0"))
                    .map_err(|e| format!("Fallo al enlazar socket TCP: {}", e))?;
                let p = l.local_addr().map_err(|e| e.to_string())?.port();
                (l, p)
            }
        };

        listener
            .set_nonblocking(true)
            .map_err(|e| format!("No se pudo configurar modo no bloqueante en TcpListener MCP: {e}"))?;

        self.port.store(actual_port as usize, Ordering::SeqCst);
        self.is_running.store(true, Ordering::SeqCst);
        if let Ok(mut lock) = self.last_error.lock() {
            *lock = None;
        }

        let ct = CancellationToken::new();
        if let Ok(mut lock) = self.shutdown_token.lock() {
            *lock = Some(ct.clone());
        }

        let is_running_flag = Arc::clone(&self.is_running);
        let port_num = actual_port;
        let requests_counter = Arc::clone(&self.requests_handled);
        let provider = Arc::clone(&self.provider);
        let last_error_arc = Arc::clone(&self.last_error);
        let on_status_change = Arc::clone(&self.on_status_change);

        let handle = thread::Builder::new()
            .name("mcp-inprocess-server".to_string())
            .spawn(move || {
                let rt = match tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(2)
                    .enable_all()
                    .build()
                {
                    Ok(rt) => rt,
                    Err(e) => {
                        if let Ok(mut lock) = last_error_arc.lock() {
                            *lock = Some(format!("Failed to start Tokio runtime for MCP: {e}"));
                        }
                        is_running_flag.store(false, Ordering::SeqCst);
                        return;
                    }
                };

                let mcp_service = build_streamable_http_service(
                    Arc::clone(&provider),
                    ct.child_token(),
                );

                rt.block_on(async move {
                    let tokio_listener = match TokioTcpListener::from_std(listener) {
                        Ok(l) => l,
                        Err(e) => {
                            if let Ok(mut lock) = last_error_arc.lock() {
                                *lock = Some(format!("Failed to attach MCP TcpListener: {e}"));
                            }
                            is_running_flag.store(false, Ordering::SeqCst);
                            return;
                        }
                    };

                    loop {
                        tokio::select! {
                            _ = ct.cancelled() => break,
                            accepted = tokio_listener.accept() => {
                                let Ok((stream, _peer)) = accepted else {
                                    if ct.is_cancelled() || !is_running_flag.load(Ordering::SeqCst) {
                                        break;
                                    }
                                    tokio::time::sleep(Duration::from_millis(25)).await;
                                    continue;
                                };
                                if ct.is_cancelled() || !is_running_flag.load(Ordering::SeqCst) {
                                    break;
                                }

                                let io = TokioIo::new(stream);
                                let provider = Arc::clone(&provider);
                                let provider_for_status = Arc::clone(&provider);
                                let mcp_service = mcp_service.clone();
                                let requests_counter = Arc::clone(&requests_counter);
                                let on_status_change = Arc::clone(&on_status_change);
                                let is_running_flag = Arc::clone(&is_running_flag);
                                let last_error_arc = Arc::clone(&last_error_arc);
                                let last_error_for_service = Arc::clone(&last_error_arc);
                                let conn_ct = ct.child_token();

                                tokio::spawn(async move {
                                    let service = service_fn(move |req| {
                                        let provider = Arc::clone(&provider);
                                        let provider_for_status = Arc::clone(&provider_for_status);
                                        let mcp_service = mcp_service.clone();
                                        let requests_counter = Arc::clone(&requests_counter);
                                        let on_status_change = Arc::clone(&on_status_change);
                                        let is_running_flag = Arc::clone(&is_running_flag);
                                        let last_error_arc = Arc::clone(&last_error_for_service);
                                        async move {
                                            requests_counter.fetch_add(1, Ordering::SeqCst);
                                            let resp = handle_http_request(req, provider, mcp_service).await;
                                            if let Ok(lock) = on_status_change.lock()
                                                && let Some(ref cb) = *lock
                                            {
                                                let (vault_opt, _) = provider_for_status.get_context();
                                                cb(McpRuntimeStatus {
                                                    running: is_running_flag.load(Ordering::SeqCst),
                                                    port: port_num,
                                                    endpoint: format!("http://127.0.0.1:{}/mcp", port_num),
                                                    active_vault: vault_opt
                                                        .map(|p| p.to_string_lossy().to_string()),
                                                    requests_handled: requests_counter.load(Ordering::SeqCst),
                                                    last_error: last_error_arc
                                                        .lock()
                                                        .ok()
                                                        .and_then(|g| g.clone()),
                                                });
                                            }
                                            resp
                                        }
                                    });

                                    let conn = hyper::server::conn::http1::Builder::new()
                                        .serve_connection(io, service);
                                    tokio::pin!(conn);
                                    tokio::select! {
                                        res = conn.as_mut() => {
                                            if let Err(e) = res
                                                && !e.is_incomplete_message()
                                                && let Ok(mut lock) = last_error_arc.lock()
                                            {
                                                *lock = Some(e.to_string());
                                            }
                                        }
                                        _ = conn_ct.cancelled() => {
                                            conn.as_mut().graceful_shutdown();
                                            let _ = tokio::time::timeout(
                                                Duration::from_millis(150),
                                                conn,
                                            )
                                            .await;
                                        }
                                    }
                                });
                            }
                        }
                    }
                });

                rt.shutdown_timeout(Duration::from_millis(300));
            })
            .map_err(|e| format!("Failed to start MCP thread: {}", e))?;

        if let Ok(mut worker_lock) = self.worker_handle.lock() {
            *worker_lock = Some(handle);
        }

        self.notify_status_change();
        Ok(self.get_status())
    }

    /// Detiene el servidor MCP y libera el hilo/socket efímero sin deshabilitar
    /// la preferencia del vault en disco (usado para shutdown de ventana o cambio de vault).
    pub fn stop(&self) -> Result<McpRuntimeStatus, String> {
        let (vault_opt, _) = self.provider.get_context();

        let target_vault = self
            .current_vault
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .or_else(|| vault_opt.clone());

        if let Some(ref v) = target_vault {
            mcp_port_registry::record_mcp_runtime_stopped(v);
        }

        if !self.is_running.load(Ordering::SeqCst) {
            self.notify_status_change();
            return Ok(self.get_status());
        }

        self.is_running.store(false, Ordering::SeqCst);

        if let Ok(mut lock) = self.shutdown_token.lock()
            && let Some(token) = lock.take()
        {
            token.cancel();
        }

        if let Ok(mut lock) = self.worker_handle.lock()
            && let Some(handle) = lock.take()
        {
            let _ = handle.join();
        }

        self.notify_status_change();
        Ok(self.get_status())
    }

    /// Desactiva explícitamente el servidor MCP para la bóveda (decisión voluntaria del usuario),
    /// persistiendo `enabled: false` en `.synapse/mcp.json` y deteniendo el socket.
    pub fn disable(&self) -> Result<McpRuntimeStatus, String> {
        let (vault_opt, _) = self.provider.get_context();
        let port = self.port.load(Ordering::SeqCst) as u16;

        let target_vault = self
            .current_vault
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .or_else(|| vault_opt.clone());

        if let Some(ref v) = target_vault {
            mcp_port_registry::record_mcp_disabled(v, port);
        }

        self.stop()
    }

    pub fn toggle(&self) -> Result<McpRuntimeStatus, String> {
        if self.is_running.load(Ordering::SeqCst) {
            self.disable()
        } else {
            self.start()
        }
    }

    /// Sincroniza el estado del servidor MCP con la configuración específica de la nueva bóveda
    pub fn sync_for_vault(&self, new_vault: &Path) {
        // `SYNAPSE_START_MCP`: ventana abierta por otra bóveda para conversar con ella
        let should_be_enabled = mcp_port_registry::is_vault_enabled(new_vault)
            || std::env::var_os("SYNAPSE_START_MCP").is_some();
        let currently_running = self.is_running.load(Ordering::SeqCst);

        let is_same_vault = if let Ok(guard) = self.current_vault.lock() {
            guard.as_ref().map(|v| v == new_vault).unwrap_or(false)
        } else {
            false
        };

        if should_be_enabled {
            if !currently_running || !is_same_vault {
                if currently_running {
                    let _ = self.stop();
                }
                let _ = self.start();
            }
        } else if currently_running {
            let _ = self.stop();
        } else {
            // Actualizar current_vault y notificar para que el puerto refleje el de la nueva bóveda
            if let Ok(mut lock) = self.current_vault.lock() {
                *lock = Some(new_vault.to_path_buf());
            }
            if let Some(port) = mcp_port_registry::get_vault_port(new_vault) {
                self.port.store(port as usize, Ordering::SeqCst);
            }
            self.notify_status_change();
        }
    }
}

fn build_streamable_http_service(
    provider: Arc<dyn McpContextProvider>,
    cancellation_token: CancellationToken,
) -> StreamableHttpService<DynamicMcpHandler, NeverSessionManager> {
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_cancellation_token(cancellation_token);
    StreamableHttpService::new(
        move || Ok(DynamicMcpHandler::new(Arc::clone(&provider))),
        Arc::new(NeverSessionManager::default()),
        config,
    )
}

fn parse_caller_from_query(query: &str) -> Option<String> {
    query
        .split('&')
        .find_map(|kv| kv.strip_prefix("conv="))
        .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'))
        .map(str::to_string)
}

fn decode_query_value(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hi = (bytes.get(i + 1).copied()? as char).to_digit(16)? as u8;
            let lo = (bytes.get(i + 2).copied()? as char).to_digit(16)? as u8;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn parse_vault_from_query(query: &str) -> Option<PathBuf> {
    query
        .split('&')
        .find_map(|kv| kv.strip_prefix("vault="))
        .filter(|v| !v.is_empty())
        .and_then(decode_query_value)
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
}

fn empty_response(status: StatusCode) -> Response<BoxBody<Bytes, Infallible>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_LENGTH, "0")
        .body(Full::new(Bytes::new()).boxed())
        .expect("valid HTTP response")
}

fn json_response(
    status: StatusCode,
    payload: &Value,
    cors_origin_star: bool,
) -> Response<BoxBody<Bytes, Infallible>> {
    let bytes = Bytes::from(payload.to_string());
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_LENGTH, bytes.len().to_string());
    if cors_origin_star {
        builder = builder.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    }
    builder
        .body(Full::new(bytes).boxed())
        .expect("valid JSON HTTP response")
}

fn plain_response(status: StatusCode, message: &str) -> Response<BoxBody<Bytes, Infallible>> {
    let bytes = Bytes::from(message.to_string());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .body(Full::new(bytes).boxed())
        .expect("valid text HTTP response")
}

fn is_valid_local_host(headers: &HeaderMap) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    let normalized = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or(rest)
    } else {
        host.split(':').next().unwrap_or(host)
    };
    normalized.eq_ignore_ascii_case("localhost")
        || normalized == "127.0.0.1"
        || normalized == "::1"
}

async fn handle_http_request(
    req: Request<Incoming>,
    provider: Arc<dyn McpContextProvider>,
    mcp_service: StreamableHttpService<DynamicMcpHandler, NeverSessionManager>,
) -> Result<Response<BoxBody<Bytes, Infallible>>, Infallible> {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();

    // Canal entre instancias de Synapse: solo con el token de esta instancia
    if method == Method::POST && path == "/peer" {
        if !is_valid_local_host(req.headers()) {
            return Ok(plain_response(
                StatusCode::FORBIDDEN,
                "Forbidden: Host header is not allowed",
            ));
        }
        let peer_token = req
            .headers()
            .get("x-synapse-token")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let body_bytes = match Limited::new(req.into_body(), MAX_HTTP_BODY_BYTES)
            .collect()
            .await
        {
            Ok(collected) => collected.to_bytes(),
            Err(_) => return Ok(plain_response(StatusCode::PAYLOAD_TOO_LARGE, "Payload Too Large")),
        };
        let authorized = peer_token.as_deref() == Some(crate::infrastructure::repository::file::mcp_port_registry::instance_token());
        let (status, payload) = if !authorized {
            (StatusCode::FORBIDDEN, json!({"error": "Invalid token"}))
        } else {
            let request: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            tokio::task::spawn_blocking(move || {
                use crate::infrastructure::integration::service::acp::debug_log;
                let ping = request.get("action").and_then(Value::as_str) == Some("ping");
                if !ping {
                    debug_log::log_value("peer-in", json!({"request": request}));
                }
                let answer = match provider.conversation_hub().map(|hub| hub.peer(request)) {
                    Some(Ok(v)) => (StatusCode::OK, json!({"result": v})),
                    Some(Err(e)) => (StatusCode::OK, json!({"error": e})),
                    None => (StatusCode::OK, json!({"error": "No Synapse window"})),
                };
                if !ping {
                    debug_log::log_value("peer-answer", answer.1.clone());
                }
                answer
            })
            .await
            .unwrap_or_else(|e| (StatusCode::OK, json!({"error": e.to_string()})))
        };
        return Ok(json_response(status, &payload, false));
    }

    // Manejo de CORS Preflight (nunca admitir `x-synapse-session` ni `x-synapse-token`)
    if method == Method::OPTIONS {
        return Ok(Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                "POST, GET, DELETE, OPTIONS",
            )
            .header(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name",
            )
            .header(header::ACCESS_CONTROL_MAX_AGE, "86400")
            .header(header::CONTENT_LENGTH, "0")
            .body(Full::new(Bytes::new()).boxed())
            .expect("valid CORS preflight response"));
    }

    // Endpoint GET /health o /info
    if method == Method::GET && (path == "/health" || path == "/info") {
        let (vault, _) = provider.get_context();
        let vault_str = vault
            .map(|v| v.to_string_lossy().to_string())
            .unwrap_or_else(|| "none".to_string());
        let body = json!({
            "service": "synapse-mcp-server",
            "status": "healthy",
            "active_vault": vault_str
        });
        return Ok(json_response(StatusCode::OK, &body, true));
    }

    // Endpoint MCP Streamable HTTP: /mcp o /
    if (path == "/mcp" || path == "/")
        && matches!(method, Method::POST | Method::GET | Method::DELETE)
    {
        let has_session_header = req.headers().contains_key(SESSION_HEADER);
        if method == Method::POST {
            let caller = parse_caller_from_query(&query);
            let (parts, body) = req.into_parts();
            let body_bytes = match Limited::new(body, MAX_HTTP_BODY_BYTES).collect().await {
                Ok(collected) => collected.to_bytes(),
                Err(_) => {
                    return Ok(plain_response(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "Payload Too Large",
                    ));
                }
            };
            let body_str = String::from_utf8_lossy(&body_bytes).into_owned();
            let body_trimmed = body_str.trim().to_string();
            let suppress_cors = has_session_header || calls_private_tool(&body_trimmed);

            let started_at = now_unix_ms();
            let rebuilt = Request::from_parts(parts, Full::new(body_bytes));
            let mut response = mcp_service.handle(rebuilt).await;

            let is_sse = response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|ct| ct.to_ascii_lowercase().starts_with("text/event-stream"));

            if !is_sse {
                let (mut resp_parts, resp_body) = response.into_parts();
                let resp_bytes = resp_body
                    .collect()
                    .await
                    .map(|c| c.to_bytes())
                    .unwrap_or_default();
                let ended_at = now_unix_ms();

                if let Some(conv_id) = caller {
                    let (vault_opt, _) = provider.get_context();
                    let active_vault = vault_opt.unwrap_or_else(|| PathBuf::from("."));
                    let resp_raw = String::from_utf8_lossy(&resp_bytes).into_owned();
                    let _ = tokio::task::spawn_blocking(move || {
                        record_agent_mcp_call(
                            &active_vault,
                            &conv_id,
                            started_at,
                            ended_at,
                            &body_trimmed,
                            &resp_raw,
                        );
                    })
                    .await;
                }

                if resp_parts.status != StatusCode::NO_CONTENT {
                    resp_parts.headers.insert(
                        header::CONTENT_LENGTH,
                        HeaderValue::from_str(&resp_bytes.len().to_string())
                            .expect("valid content-length"),
                    );
                }
                response = Response::from_parts(resp_parts, Full::new(resp_bytes).boxed());
            }

            if !suppress_cors {
                response
                    .headers_mut()
                    .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
            }
            return Ok(response);
        }

        let mut response = mcp_service.handle(req).await;
        if !has_session_header {
            response
                .headers_mut()
                .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
        }
        return Ok(response);
    }

    Ok(empty_response(StatusCode::NOT_FOUND))
}

static MCP_CALL_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Registra el request y response de una llamada de un agente al MCP de Synapse en el sidecar
/// de telemetría de su conversación (`<bóveda>/.synapse/agent-sessions/telemetry/<conv>.json`).
fn record_agent_mcp_call(
    vault: &Path,
    conv_id: &str,
    started_at: i64,
    ended_at: i64,
    request_raw: &str,
    response_raw: &str,
) {
    let Ok(request) = serde_json::from_str::<Value>(request_raw) else {
        return;
    };
    let method = request
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if method.is_empty() || method == "ping" || method == "notifications/initialized" {
        return;
    }
    let tool_name = (method == "tools/call")
        .then(|| {
            request
                .get("params")
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .flatten();
    let jsonrpc_id = request.get("id").cloned();
    let response = if response_raw.is_empty() {
        Value::Null
    } else {
        serde_json::from_str::<Value>(response_raw)
            .unwrap_or_else(|_| Value::String(response_raw.to_string()))
    };
    let is_error = response.get("error").is_some()
        || response
            .get("result")
            .and_then(|r| r.get("isError"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
    let seq = MCP_CALL_SEQ.fetch_add(1, Ordering::Relaxed);
    let call = crate::domain::agent::McpCallTelemetry {
        id: format!("mcp-{started_at}-{seq}"),
        started_at,
        ended_at,
        duration_ms: ended_at.saturating_sub(started_at) as u64,
        method,
        tool_name,
        jsonrpc_id,
        request,
        response,
        is_error,
    };
    use crate::domain::agent::AgentTelemetryRepository;
    let repo = crate::infrastructure::repository::file::agent_telemetry_repository_impl::AgentTelemetryRepositoryImpl::default();
    if let Err(e) = repo.record_mcp_call(&vault.to_string_lossy(), conv_id, call) {
        tracing::debug!("No se pudo registrar telemetría MCP para {conv_id}: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    struct Vault(PathBuf);

    impl McpContextProvider for Vault {
        fn get_context(&self) -> (Option<PathBuf>, Option<Arc<dyn FullTextIndex>>) {
            (Some(self.0.clone()), None)
        }
    }

    /// Un pedido tal cual llega por la red (con el runtime `hyper` + `rmcp`); devuelve la respuesta entera.
    fn send(path: &str, headers: &[(&str, &str)], body: &str) -> String {
        let tmp = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let vault: Arc<dyn McpContextProvider> = Arc::new(Vault(tmp.path().to_path_buf()));
        let server = thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            rt.block_on(async move {
                let tokio_listener = TokioTcpListener::from_std(listener).unwrap();
                let (stream, _) = tokio_listener.accept().await.unwrap();
                let ct = CancellationToken::new();
                let mcp_service = build_streamable_http_service(Arc::clone(&vault), ct);
                let service = service_fn(move |req| {
                    handle_http_request(req, Arc::clone(&vault), mcp_service.clone())
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        });

        let has_header = |target: &str| headers.iter().any(|(k, _)| k.eq_ignore_ascii_case(target));
        let mut req = format!("POST {path} HTTP/1.1\r\n");
        if !has_header("host") {
            req.push_str("Host: 127.0.0.1\r\n");
        }
        if !has_header("content-type") {
            req.push_str("Content-Type: application/json\r\n");
        }
        if !has_header("accept") {
            req.push_str("Accept: application/json, text/event-stream\r\n");
        }
        if !has_header("connection") {
            req.push_str("Connection: close\r\n");
        }
        for (k, v) in headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));

        let mut stream = TcpStream::connect(addr).unwrap();
        stream.write_all(req.as_bytes()).unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        server.join().unwrap();
        answer
    }

    fn response_json(raw_http: &str) -> Value {
        let (_, body) = raw_http.split_once("\r\n\r\n").expect("HTTP separator");
        serde_json::from_str(body).expect("JSON body")
    }

    const LIST: &str = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
    const CALL: &str = r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"config_get_context","arguments":{}}}"#;
    const REJECTED: &str = "only available to agents launched by Synapse";
    const NOTHING_OPEN: &str = "No configuration is open";

    fn assert_rejected(headers: &[(&str, &str)]) {
        let list = send("/mcp", headers, LIST);
        assert!(list.contains("search_notes"), "{list}");
        assert!(!list.contains("config_"), "{list}");
        let call = send("/mcp", headers, CALL);
        assert!(call.contains(REJECTED), "{call}");
        assert!(!call.contains("Access-Control"), "{call}");
    }

    #[test]
    fn un_cliente_sin_token_no_ve_ni_usa_las_privadas() {
        assert_rejected(&[]);
    }

    #[test]
    fn con_otro_token_tampoco() {
        assert_rejected(&[(SESSION_HEADER, "inventado")]);
        assert_rejected(&[(SESSION_HEADER, mcp_port_registry::instance_token())]);
        assert_rejected(&[("x-synapse-token", mcp_port_registry::instance_token())]);
    }

    #[test]
    fn el_token_de_una_sesion_las_abre_sin_cors() {
        let token = session_tokens().issue(Some("conv-abre"));
        let headers = [("X-Synapse-Session", token.as_str())];
        let list = send("/mcp?conv=conv-abre", &headers, LIST);
        for name in [
            "config_get_context",
            "config_describe_source",
            "config_test_query",
            "config_update_draft",
        ] {
            assert!(list.contains(name), "{name} en {list}");
        }
        assert!(!list.contains("Access-Control"), "{list}");
        let call = send("/mcp", &headers, CALL);
        assert!(call.contains(NOTHING_OPEN), "{call}");
        assert!(!call.contains("Access-Control"), "{call}");
    }

    #[test]
    fn desde_un_origen_web_se_rechazan_aun_con_token() {
        let token = session_tokens().issue(None);
        for origin in ["https://example.com", "null", "http://127.0.0.1:1420"] {
            assert_rejected(&[(SESSION_HEADER, &token), ("Origin", origin)]);
        }
    }

    #[test]
    fn el_token_de_sesion_no_abre_el_canal_entre_instancias() {
        let token = session_tokens().issue(None);
        for header in [SESSION_HEADER, "x-synapse-token"] {
            let answer = send("/peer", &[(header, &token)], "{}");
            assert!(answer.starts_with("HTTP/1.1 403"), "{answer}");
        }
    }

    #[test]
    fn al_retomar_o_parar_el_token_anterior_deja_de_valer() {
        let tokens = SessionTokens::default();
        let first = tokens.issue(Some("c1"));
        tokens.bind(&first, "s1");
        let other = tokens.issue(Some("c2"));
        tokens.bind(&other, "s2");
        let resumed = tokens.issue(Some("c1"));
        assert!(tokens.accepts(&first) && tokens.accepts(&resumed));
        tokens.bind(&resumed, "s1");
        assert!(!tokens.accepts(&first) && tokens.accepts(&resumed) && tokens.accepts(&other));
        tokens.revoke_session("s1");
        assert!(!tokens.accepts(&resumed) && tokens.accepts(&other));
        // Sin conversación, cada sesión conserva el suyo
        let (a, b) = (tokens.issue(None), tokens.issue(None));
        tokens.bind(&a, "s3");
        tokens.bind(&b, "s4");
        assert!(tokens.accepts(&a) && tokens.accepts(&b));
        tokens.revoke(&a);
        assert!(!tokens.accepts(&a));
    }

    #[test]
    fn soporta_mcp_2026_07_28_discover_y_llamadas_stateless() {
        let discover_body = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "server/discover",
            "params": {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": {
                        "name": "test-client",
                        "version": "1.0.0"
                    }
                }
            }
        })
        .to_string();
        let raw_discover = send(
            "/mcp",
            &[
                ("MCP-Protocol-Version", "2026-07-28"),
                ("Mcp-Method", "server/discover"),
            ],
            &discover_body,
        );
        assert!(raw_discover.starts_with("HTTP/1.1 200"), "{raw_discover}");
        let discover_json = response_json(&raw_discover);
        assert_eq!(
            discover_json["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
            "synapse-mcp-server"
        );
        let versions = discover_json["result"]["supportedVersions"]
            .as_array()
            .expect("supportedVersions array");
        assert!(
            versions.iter().any(|v| v == "2026-07-28"),
            "{discover_json}"
        );

        let list_2026 = json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/list",
            "params": {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {}
                }
            }
        })
        .to_string();
        let raw_list = send(
            "/mcp",
            &[
                ("MCP-Protocol-Version", "2026-07-28"),
                ("Mcp-Method", "tools/list"),
            ],
            &list_2026,
        );
        let list_json = response_json(&raw_list);
        assert_eq!(list_json["result"]["resultType"], "complete");
        assert!(
            list_json["result"]["tools"]
                .as_array()
                .is_some_and(|tools| tools.iter().any(|t| t["name"] == "search_notes"))
        );

        let call_2026 = json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "tools/call",
            "params": {
                "name": "search_notes",
                "arguments": { "query": "" },
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {}
                }
            }
        })
        .to_string();
        let raw_call = send(
            "/mcp",
            &[
                ("MCP-Protocol-Version", "2026-07-28"),
                ("Mcp-Method", "tools/call"),
                ("Mcp-Name", "search_notes"),
            ],
            &call_2026,
        );
        let call_json = response_json(&raw_call);
        assert_eq!(call_json["result"]["resultType"], "complete");
        assert_eq!(call_json["result"]["isError"], false);
    }

    #[test]
    fn negocia_versiones_legacy_en_initialize() {
        for version in ["2024-11-05", "2025-11-25"] {
            let init_body = json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": version,
                    "capabilities": {},
                    "clientInfo": {
                        "name": "legacy-client",
                        "version": "1.0.0"
                    }
                }
            })
            .to_string();
            let raw = send("/mcp", &[], &init_body);
            assert!(raw.starts_with("HTTP/1.1 200"), "{raw}");
            let parsed = response_json(&raw);
            assert_eq!(parsed["result"]["protocolVersion"], version);
            assert_eq!(parsed["result"]["serverInfo"]["name"], "synapse-mcp-server");
        }
    }

    #[test]
    fn rechaza_host_no_local_contra_dns_rebinding() {
        let raw = send("/mcp", &[("Host", "evil.example.com")], LIST);
        assert!(raw.starts_with("HTTP/1.1 403"), "{raw}");
    }
}
