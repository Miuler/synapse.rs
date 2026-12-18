//! API REST de Jira (Cloud / Server). Cada conexión tiene su servidor (por ejemplo
//! `https://empresa.atlassian.net`) y su token (en 1Password, llavero o `JIRA_TOKEN`).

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
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, USER_AGENT};
use reqwest::{Method, Url};
use serde_json::{Value, json};
use std::time::Duration;

pub const PROVIDER: &str = "jira";
const DEFAULT_QUERY: &str = "resolution = Unresolved ORDER BY updated DESC";
const USER_AGENT_VALUE: &str = "synapse-rs";

#[derive(Debug, Clone)]
pub struct JiraClient {
    http: reqwest::Client,
    server: String,
    token: Option<String>,
    connection_keyring: Option<String>,
}

impl JiraClient {
    pub fn descriptor() -> ProviderDescriptor {
        let states = |names: &[&str]| names.iter().map(|n| n.to_string()).collect();
        ProviderDescriptor {
            id: PROVIDER.into(),
            name: "Jira".into(),
            query_language: "JQL".into(),
            default_query: DEFAULT_QUERY.into(),
            default_issue_type: "Task".into(),
            default_states: [
                ("todo".to_string(), states(&["To Do", "Open", "Backlog"])),
                ("doing".to_string(), states(&["In Progress", "In Review"])),
                ("done".to_string(), states(&["Done", "Closed", "Resolved"])),
            ]
            .into(),
            task_prefix: String::new(),
            scope_example: "PROJ".into(),
            filter_criteria: vec![Criterion::State, Criterion::Assignee, Criterion::Tag],
            connection_fields: vec![ConnectionField {
                id: "server".into(),
                required: true,
                example: "https://company.atlassian.net".into(),
            }],
            capabilities: Capabilities {
                create: true,
                comment: true,
                state_change: StateChange::Transition,
                conflict_check: ConflictCheck::UpdatedAt,
            },
        }
    }

    pub fn configured(_config_dir: &std::path::Path, connection: Option<&Connection>) -> Self {
        let server = connection
            .map(|c| c.server.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_end_matches('/').to_string())
            .unwrap_or_default();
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

    #[cfg(test)]
    pub fn with_base_url(base_url: &str, token: Option<&str>) -> Self {
        Self {
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .unwrap_or_default(),
            server: base_url.trim_end_matches('/').to_string(),
            token: token.map(|s| s.to_string()),
            connection_keyring: None,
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
        if let Ok(env_token) = std::env::var("JIRA_TOKEN")
            && !env_token.trim().is_empty() {
                return Ok(env_token);
            }
        Err(IssueError::new(
            Kind::MissingToken,
            "Jira token not configured (set connection secret or JIRA_TOKEN)",
        ))
    }

    async fn request_json(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, IssueError> {
        if self.server.is_empty() {
            return Err(IssueError::new(
                Kind::InvalidUrl,
                "missing Jira server URL",
            ));
        }
        let token = self.resolve_token().await?;
        let url = format!("{}{}", self.server, path);
        let parsed = Url::parse(&url).map_err(|e| IssueError::new(Kind::InvalidUrl, e.to_string()))?;
        let mut req = self
            .http
            .request(method, parsed)
            .header(USER_AGENT, USER_AGENT_VALUE)
            .header(ACCEPT, "application/json")
            .header(AUTHORIZATION, format!("Bearer {token}"));
        if let Some(b) = body {
            req = req.header(CONTENT_TYPE, "application/json").json(&b);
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
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(IssueError::new(Kind::Auth, text));
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(IssueError::new(Kind::NotFound, text));
        }
        if !status.is_success() {
            return Err(IssueError::new(
                Kind::Request,
                format!("HTTP {}: {}", status.as_u16(), text),
            ));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|e| IssueError::new(Kind::Request, e.to_string()))
    }
}

fn state_category_from_jira(key: &str) -> StateCategory {
    match key {
        "done" => StateCategory::Done,
        "indeterminate" => StateCategory::Doing,
        _ => StateCategory::Todo,
    }
}

fn parse_person(v: &Value) -> Option<Person> {
    let name = v
        .get("displayName")
        .or_else(|| v.get("name"))
        .and_then(|s| s.as_str())?
        .to_string();
    let id = v
        .get("accountId")
        .or_else(|| v.get("name"))
        .and_then(|s| s.as_str())
        .unwrap_or(&name)
        .to_string();
    Some(Person { id, name })
}

fn parse_issue(v: &Value, server: &str) -> Option<Issue> {
    let key = v.get("key")?.as_str()?.to_string();
    let fields = v.get("fields")?;
    let title = fields.get("summary")?.as_str()?.to_string();
    let status_obj = fields.get("status")?;
    let state_name = status_obj
        .get("name")
        .and_then(|s| s.as_str())
        .unwrap_or("To Do")
        .to_string();
    let cat_key = status_obj
        .get("statusCategory")
        .and_then(|c| c.get("key"))
        .and_then(|s| s.as_str())
        .unwrap_or("new");
    let issue_type = fields
        .get("issuetype")
        .and_then(|t| t.get("name"))
        .and_then(|s| s.as_str())
        .unwrap_or("Task")
        .to_string();
    let assignee = fields.get("assignee").and_then(parse_person);
    let revision = fields
        .get("updated")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let labels = fields
        .get("labels")
        .and_then(|l| l.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    Some(Issue {
        id: key.clone(),
        key: key.clone(),
        title,
        state: IssueState {
            name: state_name,
            category: state_category_from_jira(cat_key),
        },
        issue_type,
        assignee,
        labels,
        updated_at: None,
        priority: None,
        severity: None,
        iteration: None,
        area: None,
        parent: None,
        predecessors: Vec::new(),
        estimate: None,
        due_date: None,
        start_date: None,
        created_at: None,
        changed_by: None,
        acceptance_criteria: None,
        url: Some(format!("{server}/browse/{key}")),
        description: None,
        created_by: None,
        reason: None,
        extra: Default::default(),
        revision: Some(revision),
    })
}

fn build_jql(scope: &str, filter: &IssueFilter) -> String {
    let mut parts = Vec::new();
    let project = scope.trim();
    if !project.is_empty() {
        parts.push(format!("project = \"{project}\""));
    }
    if !filter.states.is_empty() {
        let quoted: Vec<String> = filter
            .states
            .iter()
            .map(|s| format!("\"{}\"", s.replace('"', "\\\"")))
            .collect();
        parts.push(format!("status IN ({})", quoted.join(", ")));
    }
    if let Some(assignee) = filter.assignees.first() {
        if assignee == ME {
            parts.push("assignee = currentUser()".to_string());
        } else {
            parts.push(format!("assignee = \"{}\"", assignee.replace('"', "\\\"")));
        }
    }
    if !filter.tags.is_empty() {
        let quoted: Vec<String> = filter
            .tags
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "\\\"")))
            .collect();
        parts.push(format!("labels IN ({})", quoted.join(", ")));
    }
    if parts.is_empty() {
        DEFAULT_QUERY.to_string()
    } else {
        format!("{} ORDER BY updated DESC", parts.join(" AND "))
    }
}

impl IssueProvider for JiraClient {
    fn describe(&self) -> ProviderDescriptor {
        Self::descriptor()
    }

    fn editable(&self, _scope: &str) -> Vec<String> {
        vec![
            "title".into(),
            "state".into(),
            "assignee".into(),
            "description".into(),
            "comment".into(),
        ]
    }

    fn check<'a>(&'a self) -> ProviderFuture<'a, Account> {
        Box::pin(async move {
            let v = self
                .request_json(Method::GET, "/rest/api/3/myself", None)
                .await?;
            let name = v
                .get("displayName")
                .or_else(|| v.get("name"))
                .and_then(|s| s.as_str())
                .unwrap_or("Jira User")
                .to_string();
            Ok(Account { name: Some(name) })
        })
    }

    fn states<'a>(&'a self, _scope: &'a str) -> ProviderFuture<'a, Vec<TypeStates>> {
        Box::pin(async move { Ok(Vec::new()) })
    }

    fn values<'a>(
        &'a self,
        _scope: &'a str,
        _criterion: Criterion,
    ) -> ProviderFuture<'a, Vec<String>> {
        Box::pin(async move { Ok(Vec::new()) })
    }

    fn filter_query<'a>(
        &'a self,
        scope: &'a str,
        filter: &'a IssueFilter,
        _today: &'a str,
    ) -> ProviderFuture<'a, String> {
        let jql = build_jql(scope, filter);
        Box::pin(async move { Ok(jql) })
    }

    fn search<'a>(&'a self, scope: &'a str, query: &'a str) -> ProviderFuture<'a, Vec<String>> {
        let scope = scope.trim().to_string();
        let query = query.trim().to_string();
        Box::pin(async move {
            let jql = if !query.is_empty() {
                if scope.is_empty() || query.to_ascii_lowercase().contains("project") {
                    query
                } else {
                    format!("project = \"{scope}\" AND ({query})")
                }
            } else if !scope.is_empty() {
                format!("project = \"{scope}\" AND {DEFAULT_QUERY}")
            } else {
                DEFAULT_QUERY.to_string()
            };

            let encoded: String = url::form_urlencoded::byte_serialize(jql.as_bytes()).collect();
            let path = format!("/rest/api/3/search/jql?jql={encoded}&maxResults=100");
            let v = self.request_json(Method::GET, &path, None).await?;
            let ids = v
                .get("issues")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.get("key").and_then(|k| k.as_str()).map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            Ok(ids)
        })
    }

    fn get<'a>(&'a self, _scope: &'a str, ids: &'a [String]) -> ProviderFuture<'a, Vec<Issue>> {
        let ids = ids.to_vec();
        Box::pin(async move {
            if ids.is_empty() {
                return Ok(Vec::new());
            }
            let jql = format!("key IN ({})", ids.join(", "));
            let encoded: String = url::form_urlencoded::byte_serialize(jql.as_bytes()).collect();
            let path = format!("/rest/api/3/search/jql?jql={encoded}&maxResults=100");
            let v = self.request_json(Method::GET, &path, None).await?;
            let issues = v
                .get("issues")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| parse_issue(item, &self.server))
                        .collect()
                })
                .unwrap_or_default();
            Ok(issues)
        })
    }

    fn activity<'a>(&'a self, _scope: &'a str, id: &'a str) -> ProviderFuture<'a, Vec<IssueEntry>> {
        let id = id.to_string();
        Box::pin(async move {
            let v = self
                .request_json(Method::GET, &format!("/rest/api/3/issue/{id}/comment"), None)
                .await?;
            let entries = v
                .get("comments")
                .and_then(|c| c.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|c| {
                            let cid = c.get("id").and_then(|s| s.as_str())?.to_string();
                            let body = c
                                .get("body")
                                .and_then(|b| b.as_str())
                                .unwrap_or("")
                                .to_string();
                            let author = c
                                .get("author")
                                .and_then(|a| a.get("displayName"))
                                .and_then(|s| s.as_str())
                                .unwrap_or("Unknown")
                                .to_string();
                            let timestamp = c
                                .get("created")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string();
                            Some(IssueEntry {
                                id: cid,
                                at: timestamp,
                                author: Some(Person { id: author.clone(), name: author }),
                                kind: EntryKind::Comment,
                                text: body,
                                changes: Vec::new(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(entries)
        })
    }

    fn create<'a>(&'a self, scope: &'a str, item: &'a NewIssue) -> ProviderFuture<'a, Issue> {
        let scope = scope.trim().to_string();
        let item = item.clone();
        Box::pin(async move {
            if scope.is_empty() {
                return Err(IssueError::new(
                    Kind::InvalidUrl,
                    "Jira project key is required",
                ));
            }
            let mut fields = json!({
                "project": { "key": scope },
                "summary": item.title,
                "issuetype": { "name": if item.issue_type.is_empty() { "Task" } else { &item.issue_type } }
            });
            if let Some(desc) = &item.description
                && !desc.trim().is_empty()
            {
                fields["description"] = json!(desc);
            }
            if !item.tags.is_empty() {
                fields["labels"] = json!(item.tags);
            }
            let created = self
                .request_json(
                    Method::POST,
                    "/rest/api/3/issue",
                    Some(json!({ "fields": fields })),
                )
                .await?;
            let key = created
                .get("key")
                .and_then(|s| s.as_str())
                .ok_or_else(|| IssueError::new(Kind::Request, "missing issue key"))?;
            let fetched = self
                .request_json(Method::GET, &format!("/rest/api/3/issue/{key}"), None)
                .await?;
            parse_issue(&fetched, &self.server)
                .ok_or_else(|| IssueError::new(Kind::Request, "invalid Jira issue response"))
        })
    }

    fn update<'a>(
        &'a self,
        _scope: &'a str,
        id: &'a str,
        _revision: Option<&'a str>,
        changes: &'a IssueChanges,
    ) -> ProviderFuture<'a, Issue> {
        let id = id.to_string();
        let changes = changes.clone();
        Box::pin(async move {
            let mut fields = serde_json::Map::new();
            if let Some(title) = &changes.title {
                fields.insert("summary".into(), json!(title));
            }
            if let Some(desc) = &changes.description {
                fields.insert("description".into(), json!(desc));
            }
            if let Some(assignee) = &changes.assignee {
                if assignee.is_empty() {
                    fields.insert("assignee".into(), Value::Null);
                } else {
                    fields.insert("assignee".into(), json!({ "accountId": assignee }));
                }
            }
            if !fields.is_empty() {
                self.request_json(
                    Method::PUT,
                    &format!("/rest/api/3/issue/{id}"),
                    Some(json!({ "fields": fields })),
                )
                .await?;
            }
            if let Some(state) = &changes.state {
                let transitions = self
                    .request_json(
                        Method::GET,
                        &format!("/rest/api/3/issue/{id}/transitions"),
                        None,
                    )
                    .await?;
                if let Some(tid) = transitions
                    .get("transitions")
                    .and_then(|t| t.as_array())
                    .and_then(|arr| {
                        arr.iter().find(|tr| {
                            tr.get("name")
                                .and_then(|n| n.as_str())
                                .map(|n| n.eq_ignore_ascii_case(state))
                                .unwrap_or(false)
                        })
                    })
                    .and_then(|tr| tr.get("id").and_then(|s| s.as_str()))
                {
                    self.request_json(
                        Method::POST,
                        &format!("/rest/api/3/issue/{id}/transitions"),
                        Some(json!({ "transition": { "id": tid } })),
                    )
                    .await?;
                }
            }
            let fetched = self
                .request_json(Method::GET, &format!("/rest/api/3/issue/{id}"), None)
                .await?;
            parse_issue(&fetched, &self.server)
                .ok_or_else(|| IssueError::new(Kind::Request, "invalid Jira issue response"))
        })
    }

    fn add_comment<'a>(
        &'a self,
        _scope: &'a str,
        id: &'a str,
        text: &'a str,
    ) -> ProviderFuture<'a, Option<String>> {
        let id = id.to_string();
        let text = text.to_string();
        Box::pin(async move {
            let v = self
                .request_json(
                    Method::POST,
                    &format!("/rest/api/3/issue/{id}/comment"),
                    Some(json!({ "body": text })),
                )
                .await?;
            Ok(v.get("id").and_then(|s| s.as_str()).map(String::from))
        })
    }

    fn update_comment<'a>(
        &'a self,
        _scope: &'a str,
        id: &'a str,
        comment: &'a str,
        text: &'a str,
    ) -> ProviderFuture<'a, ()> {
        let id = id.to_string();
        let comment = comment.to_string();
        let text = text.to_string();
        Box::pin(async move {
            self.request_json(
                Method::PUT,
                &format!("/rest/api/3/issue/{id}/comment/{comment}"),
                Some(json!({ "body": text })),
            )
            .await?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_fake_jira() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let (status, body) = if first_line.starts_with("GET /rest/api/3/myself") {
                        ("200 OK", r#"{"accountId":"u1","displayName":"Ada"}"#)
                    } else if first_line.starts_with("GET /rest/api/3/search/jql") {
                        (
                            "200 OK",
                            r#"{"issues":[{"key":"PROJ-1","fields":{"summary":"Fix bug","status":{"name":"To Do","statusCategory":{"key":"new"}},"issuetype":{"name":"Task"},"updated":"2026-01-01T00:00:00Z","labels":[]}}]}"#,
                        )
                    } else if first_line.starts_with("POST /rest/api/3/issue ") {
                        ("201 Created", r#"{"key":"PROJ-2"}"#)
                    } else if first_line.starts_with("GET /rest/api/3/issue/PROJ-2") {
                        (
                            "200 OK",
                            r#"{"key":"PROJ-2","fields":{"summary":"New task","status":{"name":"To Do","statusCategory":{"key":"new"}},"issuetype":{"name":"Task"},"updated":"2026-01-01T00:00:00Z","labels":[]}}"#,
                        )
                    } else {
                        ("404 Not Found", r#"{"errorMessages":["Not found"]}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn jira_fake_server_check_search_get_and_create() {
        let base = spawn_fake_jira().await;
        let client = JiraClient::with_base_url(&base, Some("tok"));
        let me = client.check().await.unwrap();
        assert_eq!(me.name.as_deref(), Some("Ada"));

        let ids = client.search("PROJ", "").await.unwrap();
        assert_eq!(ids, vec!["PROJ-1"]);

        let list = client.get("PROJ", &ids).await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "PROJ-1");
        assert_eq!(list[0].title, "Fix bug");

        let created = client
            .create(
                "PROJ",
                &NewIssue {
                    title: "New task".into(),
                    issue_type: "Task".into(),
                    description: None,
                    assignee: None,
                    tags: Vec::new(),
                    iteration: None,
                    today: String::new(),
                },
            )
            .await
            .unwrap();
        assert_eq!(created.id, "PROJ-2");
    }

    #[tokio::test]
    async fn jira_filter_query_builds_jql() {
        let client = JiraClient::with_base_url("http://localhost", Some("tok"));
        let jql = client
            .filter_query(
                "PROJ",
                &IssueFilter {
                    states: vec!["To Do".into()],
                    assignees: vec![ME.into()],
                    tags: vec!["urgent".into()],
                    ..Default::default()
                },
                "2026-12-05",
            )
            .await
            .unwrap();
        assert!(jql.contains("project = \"PROJ\""));
        assert!(jql.contains("status IN (\"To Do\")"));
        assert!(jql.contains("assignee = currentUser()"));
        assert!(jql.contains("labels IN (\"urgent\")"));
    }
}
