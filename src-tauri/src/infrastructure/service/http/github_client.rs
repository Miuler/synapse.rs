//! API REST de GitHub Issues. Cada conexión tiene su servidor (por defecto `https://api.github.com`)
//! y su token (en 1Password, llavero o `GITHUB_TOKEN`).

use crate::application::service::issue_provider::{IssueProvider, ProviderFuture};
use crate::domain::issue::connection::Connection;
use crate::domain::issue::filter::{Criterion, IssueFilter, ME};
use crate::domain::issue::issue::{
    Account, EntryKind, Issue, IssueChanges, IssueEntry, IssueState, NewIssue, Person,
    StateCategory, TypeStates,
};
use crate::domain::issue::issue_error::{IssueError, IssueErrorKind as Kind};
use crate::domain::issue::provider_descriptor::{
    Capabilities, ConflictCheck, ConnectionField, ProviderDescriptor, StateChange,
};
use crate::infrastructure::service::os::one_password;
use crate::infrastructure::service::os::secret_store::SecretStore;
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use reqwest::{Method, Url};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::Duration;

pub const PROVIDER: &str = "github";
const DEFAULT_SERVER: &str = "https://api.github.com";
const DEFAULT_QUERY: &str = "is:issue is:open";
const USER_AGENT_VALUE: &str = "synapse-rs";
const PAGE_SIZE: usize = 100;
/// La búsqueda de GitHub no entrega más de mil resultados.
const MAX_PAGES: usize = 10;

#[derive(Debug, Clone)]
pub struct GitHubClient {
    http: reqwest::Client,
    server: String,
    token: Option<String>,
    connection_keyring: Option<String>,
}

impl GitHubClient {
    pub fn descriptor() -> ProviderDescriptor {
        let states = |names: &[&str]| names.iter().map(|n| n.to_string()).collect();
        ProviderDescriptor {
            id: PROVIDER.into(),
            name: "GitHub".into(),
            query_language: "GitHub Search".into(),
            default_query: DEFAULT_QUERY.into(),
            default_issue_type: "Issue".into(),
            default_states: [
                ("todo".to_string(), states(&["open"])),
                ("doing".to_string(), states(&["in progress", "doing"])),
                ("done".to_string(), states(&["closed"])),
            ]
            .into(),
            task_prefix: String::new(),
            scope_example: "owner/repo".into(),
            filter_criteria: vec![Criterion::State, Criterion::Assignee, Criterion::Tag],
            connection_fields: vec![ConnectionField {
                id: "server".into(),
                required: false,
                example: DEFAULT_SERVER.into(),
            }],
            capabilities: Capabilities {
                create: true,
                comment: true,
                state_change: StateChange::OpenClosed,
                conflict_check: ConflictCheck::UpdatedAt,
            },
        }
    }

    pub fn configured(_config_dir: &std::path::Path, connection: Option<&Connection>) -> Self {
        let server = connection
            .map(|c| c.server.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_end_matches('/').to_string())
            .unwrap_or_else(|| DEFAULT_SERVER.to_string());
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_default();
        Self {
            http,
            server,
            token: None,
            connection_keyring: connection.map(Connection::keyring_name),
        }
    }

    async fn resolve_token(&self) -> Result<String, IssueError> {
        if let Some(t) = &self.token {
            return Ok(t.clone());
        }
        if let Some(keyring) = &self.connection_keyring {
            let store = SecretStore::from_env();
            if let Ok(Some(secret)) = store.get(keyring) {
                if secret.starts_with("op://") {
                    return one_password::read("op", &secret)
                        .await
                        .map_err(|e| IssueError::new(Kind::OnePassword, e));
                }
                return Ok(secret);
            }
        }
        if let Ok(env_token) = std::env::var("GITHUB_TOKEN")
            && !env_token.trim().is_empty() {
                return Ok(env_token);
            }
        Err(IssueError::new(
            Kind::MissingToken,
            "GitHub token not configured (set connection secret or GITHUB_TOKEN)",
        ))
    }

    async fn request(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, IssueError> {
        let token = self.resolve_token().await?;
        let url = format!("{}{}", self.server, path);
        let mut req = self
            .http
            .request(method, &url)
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, USER_AGENT_VALUE)
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(b) = body {
            req = req.json(&b);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| IssueError::new(Kind::Request, e.to_string()))?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| IssueError::new(Kind::Request, e.to_string()))?;
        if !status.is_success() {
            let code = status.as_u16();
            let limited = code == 429 || (code == 403 && text.to_lowercase().contains("rate limit"));
            let kind = match code {
                _ if limited => Kind::Request,
                401 | 403 => Kind::Auth,
                404 | 410 => Kind::NotFound,
                409 | 412 => Kind::Conflict,
                422 => Kind::Rule,
                _ => Kind::Request,
            };
            return Err(IssueError::new(kind, format!("HTTP {status}: {text}")));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text)
            .map_err(|e| IssueError::new(Kind::Request, format!("Invalid JSON: {e}")))
    }

    /// Todas las páginas de una lista; la búsqueda la entrega dentro de `items`.
    async fn list(&self, path: &str) -> Result<Vec<Value>, IssueError> {
        let separator = if path.contains('?') { '&' } else { '?' };
        let mut all = Vec::new();
        for page in 1..=MAX_PAGES {
            let url = format!("{path}{separator}per_page={PAGE_SIZE}&page={page}");
            let mut v = self.request(Method::GET, &url, None).await?;
            if let Some(items) = v.get_mut("items") {
                v = items.take();
            }
            let Value::Array(items) = v else { break };
            let full = items.len() == PAGE_SIZE;
            all.extend(items);
            if !full {
                break;
            }
        }
        Ok(all)
    }
}

/// Los textos de `field` de cada elemento.
fn texts(items: &[Value], field: &str) -> Vec<String> {
    items
        .iter()
        .filter_map(|item| item.get(field).and_then(Value::as_str).map(String::from))
        .collect()
}

/// Los usuarios asignados a una issue.
fn assignees(issue: &Value) -> Vec<String> {
    issue
        .get("assignees")
        .and_then(Value::as_array)
        .map(|users| texts(users, "login"))
        .unwrap_or_default()
}

fn parse_scope(scope: &str) -> Result<(String, String), IssueError> {
    let trimmed = scope.trim().trim_end_matches('/').trim_end_matches(".git");
    let path = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Url::parse(trimmed)
            .map_err(|_| IssueError::new(Kind::InvalidUrl, scope))?
            .path()
            .trim_matches('/')
            .to_string()
    } else {
        trimmed.trim_matches('/').to_string()
    };
    let mut parts = path.split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(owner), Some(repo), None) if !owner.is_empty() && !repo.is_empty() => {
            Ok((owner.to_string(), repo.to_string()))
        }
        _ => Err(IssueError::new(Kind::InvalidUrl, scope)),
    }
}

fn person_from_user(v: &Value) -> Option<Person> {
    let login = v.get("login")?.as_str()?;
    Some(Person {
        name: v
            .get("name")
            .and_then(|n| n.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(login)
            .to_string(),
        id: login.to_string(),
    })
}

fn issue_from_json(v: &Value) -> Result<Issue, IssueError> {
    let number = v
        .get("number")
        .and_then(|n| n.as_u64())
        .ok_or_else(|| IssueError::new(Kind::Request, "Missing issue number"))?;
    let title = v
        .get("title")
        .and_then(|t| t.as_str())
        .unwrap_or_default()
        .to_string();
    let description = v
        .get("body")
        .and_then(|b| b.as_str())
        .map(String::from);
    let state_name = v
        .get("state")
        .and_then(|s| s.as_str())
        .unwrap_or("open")
        .to_string();
    let reason = v.get("state_reason").and_then(Value::as_str).map(String::from);
    let category = match (state_name.as_str(), reason.as_deref()) {
        ("closed", Some("not_planned" | "duplicate")) => StateCategory::Cancelled,
        ("closed", _) => StateCategory::Done,
        _ => StateCategory::Todo,
    };
    let labels: Vec<String> = v
        .get("labels")
        .and_then(|l| l.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("name").and_then(|n| n.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let updated_at = v
        .get("updated_at")
        .and_then(|u| u.as_str())
        .map(String::from);
    let created_at = v
        .get("created_at")
        .and_then(|c| c.as_str())
        .map(String::from);

    Ok(Issue {
        id: number.to_string(),
        key: format!("GH#{number}"),
        url: v
            .get("html_url")
            .and_then(|u| u.as_str())
            .map(String::from),
        issue_type: "Issue".to_string(),
        title,
        description,
        state: IssueState {
            name: state_name,
            category,
        },
        assignee: v
            .get("assignees")
            .and_then(|users| users.get(0))
            .and_then(person_from_user),
        labels,
        updated_at: updated_at.clone(),
        priority: None,
        severity: None,
        iteration: None,
        area: None,
        parent: None,
        predecessors: Vec::new(),
        estimate: None,
        due_date: None,
        start_date: None,
        created_at,
        created_by: v.get("user").and_then(person_from_user),
        changed_by: None,
        reason,
        acceptance_criteria: None,
        revision: updated_at,
        extra: BTreeMap::new(),
    })
}

impl IssueProvider for GitHubClient {
    fn describe(&self) -> ProviderDescriptor {
        Self::descriptor()
    }

    fn editable(&self, _scope: &str) -> Vec<String> {
        vec![
            "title".into(),
            "state".into(),
            "assignee".into(),
            "description".into(),
            "tags".into(),
            "comment".into(),
        ]
    }

    fn check<'a>(&'a self) -> ProviderFuture<'a, Account> {
        Box::pin(async move {
            let v = self.request(Method::GET, "/user", None).await?;
            let login = v
                .get("login")
                .and_then(|l| l.as_str())
                .unwrap_or_default();
            let name = v
                .get("name")
                .and_then(|n| n.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(login)
                .to_string();
            Ok(Account {
                name: if name.is_empty() { None } else { Some(name) },
            })
        })
    }

    fn states<'a>(&'a self, _scope: &'a str) -> ProviderFuture<'a, Vec<TypeStates>> {
        Box::pin(async move {
            Ok(vec![TypeStates {
                issue_type: "Issue".into(),
                states: vec![
                    IssueState {
                        name: "open".into(),
                        category: StateCategory::Todo,
                    },
                    IssueState {
                        name: "closed".into(),
                        category: StateCategory::Done,
                    },
                ],
            }])
        })
    }

    fn values<'a>(
        &'a self,
        scope: &'a str,
        criterion: Criterion,
    ) -> ProviderFuture<'a, Vec<String>> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            match criterion {
                Criterion::State => Ok(vec!["open".into(), "closed".into()]),
                Criterion::Assignee => {
                    let path = format!("/repos/{owner}/{repo}/assignees");
                    Ok(texts(&self.list(&path).await?, "login"))
                }
                Criterion::Tag => {
                    let path = format!("/repos/{owner}/{repo}/labels");
                    Ok(texts(&self.list(&path).await?, "name"))
                }
                _ => Ok(vec![]),
            }
        })
    }

    fn filter_query<'a>(
        &'a self,
        _scope: &'a str,
        filter: &'a IssueFilter,
        _today: &'a str,
    ) -> ProviderFuture<'a, String> {
        Box::pin(async move {
            let mut parts = vec!["is:issue".to_string()];
            if !filter.states.is_empty() {
                if filter.states.iter().any(|s| s.eq_ignore_ascii_case("open"))
                    && !filter.states.iter().any(|s| s.eq_ignore_ascii_case("closed"))
                {
                    parts.push("is:open".to_string());
                } else if filter.states.iter().any(|s| s.eq_ignore_ascii_case("closed"))
                    && !filter.states.iter().any(|s| s.eq_ignore_ascii_case("open"))
                {
                    parts.push("is:closed".to_string());
                }
            }
            for assignee in &filter.assignees {
                if assignee == ME {
                    parts.push("assignee:@me".to_string());
                } else {
                    parts.push(format!("assignee:{assignee}"));
                }
            }
            // Dentro de un criterio vale cualquiera de sus valores: en las etiquetas, con comas
            if !filter.tags.is_empty() {
                let tags: Vec<String> = filter
                    .tags
                    .iter()
                    .map(|tag| if tag.contains(' ') { format!("\"{tag}\"") } else { tag.clone() })
                    .collect();
                parts.push(format!("label:{}", tags.join(",")));
            }
            Ok(parts.join(" "))
        })
    }

    fn search<'a>(&'a self, scope: &'a str, query: &'a str) -> ProviderFuture<'a, Vec<String>> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let full_q = format!("repo:{owner}/{repo} {query}");
            let encoded: String = url::form_urlencoded::byte_serialize(full_q.as_bytes()).collect();
            let path = format!("/search/issues?q={encoded}");
            let ids = self
                .list(&path)
                .await?
                .iter()
                .filter_map(|item| item.get("number").and_then(Value::as_u64).map(|n| n.to_string()))
                .collect();
            Ok(ids)
        })
    }

    fn get<'a>(&'a self, scope: &'a str, ids: &'a [String]) -> ProviderFuture<'a, Vec<Issue>> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                let path = format!("/repos/{owner}/{repo}/issues/{id}");
                match self.request(Method::GET, &path, None).await {
                    // La misma ruta entrega pull requests, que no son tareas
                    Ok(v) if v.get("pull_request").is_some() => continue,
                    Ok(v) => out.push(issue_from_json(&v)?),
                    Err(e) if e.kind == Kind::NotFound => continue,
                    Err(e) => return Err(e),
                }
            }
            Ok(out)
        })
    }

    fn activity<'a>(&'a self, scope: &'a str, id: &'a str) -> ProviderFuture<'a, Vec<IssueEntry>> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let path = format!("/repos/{owner}/{repo}/issues/{id}/comments");
            let entries = self
                .list(&path)
                .await?
                .iter()
                .map(|c| IssueEntry {
                            id: c
                                .get("id")
                                .and_then(|i| i.as_u64())
                                .map(|i| i.to_string())
                                .unwrap_or_default(),
                            kind: EntryKind::Comment,
                            author: c.get("user").and_then(person_from_user),
                            at: c
                                .get("created_at")
                                .and_then(|d| d.as_str())
                                .unwrap_or_default()
                                .to_string(),
                            text: c
                                .get("body")
                                .and_then(|b| b.as_str())
                                .unwrap_or_default()
                                .to_string(),
                            changes: vec![],
                        })
                .collect();
            Ok(entries)
        })
    }

    fn create<'a>(&'a self, scope: &'a str, issue: &'a NewIssue) -> ProviderFuture<'a, Issue> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let mut payload = json!({
                "title": issue.title,
                "body": issue.description,
            });
            if let Some(assignee) = &issue.assignee {
                payload["assignees"] = json!([assignee]);
            }
            // Los tipos son de las organizaciones; «Issue» es el que se supone sin ellos
            if !issue.issue_type.is_empty() && issue.issue_type != "Issue" {
                payload["type"] = json!(issue.issue_type);
            }
            if !issue.tags.is_empty() {
                payload["labels"] = json!(issue.tags);
            }
            let path = format!("/repos/{owner}/{repo}/issues");
            let v = self.request(Method::POST, &path, Some(payload)).await?;
            issue_from_json(&v)
        })
    }

    fn update<'a>(
        &'a self,
        scope: &'a str,
        id: &'a str,
        revision: Option<&'a str>,
        changes: &'a IssueChanges,
    ) -> ProviderFuture<'a, Issue> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let path = format!("/repos/{owner}/{repo}/issues/{id}");
            let current = if revision.is_some() || changes.assignee.is_some() {
                self.request(Method::GET, &path, None).await?
            } else {
                Value::Null
            };
            if let Some(expected_rev) = revision {
                let actual_rev = current
                    .get("updated_at")
                    .and_then(|u| u.as_str())
                    .unwrap_or_default();
                if actual_rev != expected_rev {
                    return Err(IssueError::new(
                        Kind::Conflict,
                        format!("Issue {id} changed remotely (expected {expected_rev}, got {actual_rev})"),
                    ));
                }
            }
            let mut payload = serde_json::Map::new();
            if let Some(title) = &changes.title {
                payload.insert("title".into(), json!(title));
            }
            if let Some(state) = &changes.state {
                let gh_state = if state.eq_ignore_ascii_case("closed") {
                    "closed"
                } else {
                    "open"
                };
                payload.insert("state".into(), json!(gh_state));
            }
            if let Some(desc) = &changes.description {
                payload.insert("body".into(), json!(desc));
            }
            if let Some(assignee) = &changes.assignee {
                // El tablero muestra el primero: se cambia ese y los demás se quedan
                let mut users = assignees(&current);
                if assignee.is_empty() {
                    users.clear();
                } else {
                    if !users.is_empty() {
                        users.remove(0);
                    }
                    users.retain(|user| user != assignee);
                    users.insert(0, assignee.clone());
                }
                payload.insert("assignees".into(), json!(users));
            }
            if let Some(tags) = &changes.tags {
                payload.insert("labels".into(), json!(tags));
            }
            let v = self
                .request(Method::PATCH, &path, Some(Value::Object(payload)))
                .await?;
            issue_from_json(&v)
        })
    }

    fn add_comment<'a>(
        &'a self,
        scope: &'a str,
        id: &'a str,
        text: &'a str,
    ) -> ProviderFuture<'a, Option<String>> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let path = format!("/repos/{owner}/{repo}/issues/{id}/comments");
            let v = self
                .request(Method::POST, &path, Some(json!({ "body": text })))
                .await?;
            Ok(v.get("id").and_then(|i| i.as_u64()).map(|i| i.to_string()))
        })
    }

    fn update_comment<'a>(
        &'a self,
        scope: &'a str,
        _id: &'a str,
        comment: &'a str,
        text: &'a str,
    ) -> ProviderFuture<'a, ()> {
        Box::pin(async move {
            let (owner, repo) = parse_scope(scope)?;
            let path = format!("/repos/{owner}/{repo}/issues/comments/{comment}");
            self.request(Method::PATCH, &path, Some(json!({ "body": text })))
                .await?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_scope_acepta_owner_repo_y_url() {
        assert_eq!(
            parse_scope("Miuler/synapse.rs").unwrap(),
            ("Miuler".to_string(), "synapse.rs".to_string())
        );
        assert_eq!(
            parse_scope("https://github.com/Miuler/synapse.rs.git").unwrap(),
            ("Miuler".to_string(), "synapse.rs".to_string())
        );
        assert!(parse_scope("solo-uno").is_err());
    }

    #[test]
    fn la_referencia_es_gh_y_una_descartada_queda_cancelada() {
        let issue = issue_from_json(&json!({
            "number": 5, "state": "closed", "state_reason": "not_planned",
            "assignees": [{"login": "ada"}, {"login": "bob"}]
        }))
        .unwrap();
        assert_eq!(issue.key, "GH#5");
        assert_eq!(issue.state.category, StateCategory::Cancelled);
        assert_eq!(issue.assignee.unwrap().id, "ada");
    }

    #[tokio::test]
    async fn varias_etiquetas_en_el_filtro_valen_cualquiera() {
        let filter = IssueFilter {
            tags: vec!["bug".into(), "en curso".into()],
            ..Default::default()
        };
        let query = GitHubClient::configured(std::path::Path::new("."), None)
            .filter_query("o/r", &filter, "")
            .await
            .unwrap();
        assert_eq!(query, "is:issue label:bug,\"en curso\"");
    }

    /// Servidor falso: responde a cada petición con lo que diga `answer` de su primera línea y cuerpo.
    async fn fake(answer: fn(&str) -> (&'static str, String)) -> GitHubClient {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buffer = vec![0u8; 16 * 1024];
                let read = socket.read(&mut buffer).await.unwrap_or(0);
                let (status, body) = answer(&String::from_utf8_lossy(&buffer[..read]));
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
            }
        });
        let mut client = GitHubClient::configured(std::path::Path::new("."), None);
        client.server = format!("http://{address}");
        client.token = Some("prueba".into());
        client
    }

    #[tokio::test]
    async fn la_busqueda_recorre_todas_las_paginas() {
        let client = fake(|request| {
            let count = if request.contains("&page=1 ") { 100 } else { 1 };
            let items: Vec<Value> = (0..count).map(|n| json!({ "number": n })).collect();
            ("200 OK", json!({ "items": items }).to_string())
        })
        .await;
        assert_eq!(client.search("o/r", "is:issue").await.unwrap().len(), 101);
    }

    #[tokio::test]
    async fn get_salta_los_pull_requests_y_las_borradas() {
        let client = fake(|request| {
            if request.contains("/issues/1 ") {
                ("200 OK", json!({ "number": 1, "pull_request": {} }).to_string())
            } else if request.contains("/issues/2 ") {
                ("410 Gone", "{}".to_string())
            } else {
                ("200 OK", json!({ "number": 3 }).to_string())
            }
        })
        .await;
        let ids = ["1".to_string(), "2".to_string(), "3".to_string()];
        let found = client.get("o/r", &ids).await.unwrap();
        assert_eq!(found.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["3"]);
    }

    #[tokio::test]
    async fn cambiar_el_asignado_conserva_los_demas() {
        let client = fake(|request| {
            // El PATCH responde con lo que recibió, para ver qué se envió
            let body = request.split("\r\n\r\n").nth(1).unwrap_or_default();
            if request.starts_with("PATCH") {
                let sent: Value = serde_json::from_str(body).unwrap_or_default();
                let users: Vec<Value> = assignee_names(&sent).map(|u| json!({ "login": u })).collect();
                ("200 OK", json!({ "number": 1, "assignees": users, "title": body }).to_string())
            } else {
                let users = json!([{ "login": "ada" }, { "login": "bob" }]);
                ("200 OK", json!({ "number": 1, "assignees": users }).to_string())
            }
        })
        .await;
        let changes = IssueChanges {
            assignee: Some("eva".into()),
            tags: Some(vec!["bug".into()]),
            ..Default::default()
        };
        let issue = client.update("o/r", "1", None, &changes).await.unwrap();
        assert_eq!(issue.title, r#"{"assignees":["eva","bob"],"labels":["bug"]}"#);
    }

    fn assignee_names(v: &Value) -> impl Iterator<Item = &str> {
        v["assignees"].as_array().into_iter().flatten().filter_map(Value::as_str)
    }
}
