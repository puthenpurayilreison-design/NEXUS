//! GitHub for NEXUS Agents (REST API v3, version 2022-11-28). Reading: account,
//! repositories, branches, file tree, files, code search, issues. Writing: an issue, or a
//! branch with commits and a draft pull request, only through an action the person
//! approves in the page (run.rs). The token stays in the protected keyring.

use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use base64::Engine as _;
use reqwest::Method;
use serde_json::{json, Value};
use std::time::Duration;

const KEY: &str = "github_token";
const BASE: &str = "https://api.github.com";
/// Largest file the agents read (GitHub sends files up to 1 MB inline).
pub(crate) const MAX_FILE: usize = 200_000;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

/// "owner/name", each part made of the characters GitHub allows.
pub(crate) fn check_repo(full: &str) -> NexusResult<()> {
    let ok = full.split('/').count() == 2
        && full.split('/').all(|p| {
            !p.is_empty()
                && p.len() <= 100
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
                && p != "."
                && p != ".."
        });
    if ok {
        Ok(())
    } else {
        Err(invalid("Choose a repository as owner/name."))
    }
}

/// A file path inside a repository: relative, no "..", no backslashes.
pub(crate) fn check_path(p: &str) -> NexusResult<()> {
    let bad = p.is_empty()
        || p.len() > 300
        || p.starts_with('/')
        || p.contains('\\')
        || p.split('/').any(|s| s.is_empty() || s == "." || s == "..")
        || p.chars().any(|c| c.is_control());
    if bad {
        Err(invalid(format!("“{p}” is not a valid file path.")))
    } else {
        Ok(())
    }
}

pub(crate) fn check_branch(b: &str) -> NexusResult<()> {
    let bad = b.is_empty()
        || b.len() > 120
        || b.starts_with('/')
        || b.ends_with('/')
        || b.contains("..")
        || b.ends_with(".lock")
        || b.chars()
            .any(|c| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c));
    if bad {
        Err(invalid("That is not a valid branch name."))
    } else {
        Ok(())
    }
}

pub(crate) struct GitHub<'a> {
    vault: &'a CredentialVault,
    http: &'a reqwest::Client,
    base: String,
}

impl<'a> GitHub<'a> {
    pub(crate) fn new(vault: &'a CredentialVault, http: &'a reqwest::Client) -> NexusResult<Self> {
        let base = std::env::var("NEXUS_GITHUB_URL").unwrap_or_else(|_| BASE.into());
        if base != BASE {
            let u = url::Url::parse(&base).map_err(|_| invalid("Invalid GitHub test address."))?;
            if u.scheme() != "http" || !matches!(u.host_str(), Some("127.0.0.1" | "[::1]")) {
                return Err(invalid(
                    "Use a loopback address for the GitHub test endpoint.",
                ));
            }
        }
        Ok(Self {
            vault,
            http,
            base: base.trim_end_matches('/').to_string(),
        })
    }

    pub(crate) fn connected(vault: &CredentialVault) -> bool {
        vault.has_secret(KEY)
    }

    fn token(&self) -> NexusResult<String> {
        self.vault
            .get_secret(KEY)?
            .map(|t| t.to_string())
            .ok_or_else(|| invalid("Connect GitHub first."))
    }

    /// One request to GitHub. A short hiccup (the network, 429, 502–504, the secondary
    /// limit) is tried again by itself, twice at most, waiting as GitHub asks (up to 20 s).
    async fn call(
        &self,
        token: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> NexusResult<Value> {
        let mut tries = 0u32;
        loop {
            match self.call_once(token, method.clone(), path, body.clone()).await {
                Ok(v) => return Ok(v),
                Err((_, Some(after_ms))) if tries < 2 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(after_ms.min(20_000))).await;
                }
                Err((e, _)) => return Err(e),
            }
        }
    }

    async fn call_once(
        &self,
        token: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, (NexusError, Option<u64>)> {
        let mut req = self
            .http
            .request(method.clone(), format!("{}{}", self.base, path))
            .timeout(Duration::from_secs(30))
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "NEXUS-Agents");
        if let Some(b) = body {
            req = req.json(&b);
        }
        let resp = req.send().await.map_err(|e| {
            (
                NexusError::Network(format!("GitHub did not answer: {}", super::short_err(&e))),
                Some(800),
            )
        })?;
        let code = resp.status().as_u16();
        let header = |k: &str| {
            resp.headers()
                .get(k)
                .and_then(|h| h.to_str().ok())
                .map(String::from)
        };
        let remaining = header("x-ratelimit-remaining");
        let after = header("retry-after").and_then(|s| s.trim().parse::<u64>().ok()).map(|s| s * 1000);
        let v: Value = resp.json().await.unwrap_or(Value::Null);
        let msg = v["message"].as_str().unwrap_or_default().to_string();
        let lower = msg.to_lowercase();
        match code {
            200..=299 => Ok(v),
            401 => Err((
                invalid("GitHub did not accept the token. Create a new one and connect again."),
                None,
            )),
            403 if remaining.as_deref() == Some("0") => Err((
                NexusError::Network("GitHub's hourly limit is used up. Try again later.".into()),
                None,
            )),
            403 | 429 if lower.contains("secondary rate limit") || code == 429 => Err((
                NexusError::Network("GitHub asks to slow down. Try again in a minute.".into()),
                Some(after.unwrap_or(3_000)),
            )),
            403 => Err((
                invalid(format!(
                    "The token cannot do this here ({}). Give it access to this repository.",
                    if msg.is_empty() { "forbidden".into() } else { msg }
                )),
                None,
            )),
            404 => Err((invalid("GitHub cannot find that (or the token cannot see it)."), None)),
            409 | 422 => Err((invalid(format!("GitHub refused: {msg}")), None)),
            500 | 502..=504 => Err((
                NexusError::Network(format!("GitHub answered {code}. Try again in a moment.")),
                Some(after.unwrap_or(1_200)),
            )),
            _ => Err((NexusError::Network(format!("GitHub answered {code}.")), None)),
        }
    }

    async fn get(&self, path: &str) -> NexusResult<Value> {
        let t = self.token()?;
        self.call(&t, Method::GET, path, None).await
    }

    pub(crate) async fn status(&self) -> NexusResult<Value> {
        if !Self::connected(self.vault) {
            return Ok(json!({"connected": false}));
        }
        let u = self.get("/user").await?;
        Ok(
            json!({"connected": true, "login": u["login"], "name": u["name"], "avatar": u["avatar_url"]}),
        )
    }

    pub(crate) async fn connect(&self, token: &str) -> NexusResult<Value> {
        let token = token.trim();
        if token.len() < 20 || token.len() > 300 || token.chars().any(|c| c.is_whitespace()) {
            return Err(invalid("That does not look like a GitHub token."));
        }
        let u = self.call(token, Method::GET, "/user", None).await?;
        self.vault.put_secret(KEY, token)?;
        Ok(
            json!({"connected": true, "login": u["login"], "name": u["name"], "avatar": u["avatar_url"]}),
        )
    }

    pub(crate) async fn repos(&self) -> NexusResult<Value> {
        let v = self.get("/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member").await?;
        Ok(json!(v.as_array().cloned().unwrap_or_default().into_iter().map(|r| json!({
            "full_name": r["full_name"], "private": r["private"], "description": r["description"],
            "default_branch": r["default_branch"], "pushed_at": r["pushed_at"], "language": r["language"],
            "stars": r["stargazers_count"], "can_push": r["permissions"]["push"],
        })).collect::<Vec<_>>()))
    }

    pub(crate) async fn repo(&self, full: &str) -> NexusResult<Value> {
        check_repo(full)?;
        self.get(&format!("/repos/{full}")).await
    }

    pub(crate) async fn branches(&self, full: &str) -> NexusResult<Value> {
        check_repo(full)?;
        let v = self
            .get(&format!("/repos/{full}/branches?per_page=100"))
            .await?;
        Ok(json!(v
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|b| b["name"].as_str())
            .collect::<Vec<_>>()))
    }

    /// Files of a branch (blobs only), at most 2000 entries.
    pub(crate) async fn tree(&self, full: &str, branch: &str) -> NexusResult<Vec<(String, u64)>> {
        check_repo(full)?;
        check_branch(branch)?;
        let v = self
            .get(&format!(
                "/repos/{full}/git/trees/{}?recursive=1",
                urlenc(branch)
            ))
            .await?;
        Ok(v["tree"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|e| e["type"] == "blob")
            .filter_map(|e| {
                Some((
                    e["path"].as_str()?.to_string(),
                    e["size"].as_u64().unwrap_or(0),
                ))
            })
            .take(2000)
            .collect())
    }

    /// A text file: (content, sha). None when it does not exist.
    pub(crate) async fn file(
        &self,
        full: &str,
        path: &str,
        branch: &str,
    ) -> NexusResult<Option<(String, String)>> {
        check_repo(full)?;
        check_path(path)?;
        let t = self.token()?;
        let res = self
            .call(
                &t,
                Method::GET,
                &format!(
                    "/repos/{full}/contents/{}?ref={}",
                    path.split('/').map(urlenc).collect::<Vec<_>>().join("/"),
                    urlenc(branch)
                ),
                None,
            )
            .await;
        let v = match res {
            Ok(v) => v,
            Err(NexusError::Validation(m)) if m.starts_with("GitHub cannot find") => {
                return Ok(None)
            }
            Err(e) => return Err(e),
        };
        if v["type"] != "file" {
            return Err(invalid(format!("“{path}” is a folder, not a file.")));
        }
        if v["size"].as_u64().unwrap_or(0) as usize > MAX_FILE {
            return Err(invalid(format!(
                "“{path}” is too large for the agents to read."
            )));
        }
        let raw = v["content"].as_str().unwrap_or_default().replace('\n', "");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw)
            .map_err(|_| invalid("GitHub sent a file NEXUS cannot read."))?;
        let text = String::from_utf8(bytes)
            .map_err(|_| invalid(format!("“{path}” is not a text file.")))?;
        Ok(Some((
            text,
            v["sha"].as_str().unwrap_or_default().to_string(),
        )))
    }

    pub(crate) async fn search(&self, full: &str, q: &str) -> NexusResult<Value> {
        check_repo(full)?;
        let q = q.trim();
        if q.is_empty() || q.len() > 200 {
            return Err(invalid("Write what to look for."));
        }
        let v = self
            .get(&format!(
                "/search/code?per_page=30&q={}",
                urlenc(&format!("{q} repo:{full}"))
            ))
            .await?;
        Ok(json!(v["items"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|i| i["path"].as_str())
            .collect::<Vec<_>>()))
    }

    pub(crate) async fn issues(&self, full: &str) -> NexusResult<Value> {
        check_repo(full)?;
        let v = self
            .get(&format!("/repos/{full}/issues?state=open&per_page=30"))
            .await?;
        Ok(json!(v.as_array().cloned().unwrap_or_default().into_iter().filter(|i| i["pull_request"].is_null()).map(|i| json!({"number": i["number"], "title": i["title"], "url": i["html_url"], "labels": i["labels"].as_array().map(|l| l.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>())})).collect::<Vec<_>>()))
    }

    // ───────────────────────────── writing (only after Approve) ─────────────────────────────

    pub(crate) async fn create_issue(
        &self,
        full: &str,
        title: &str,
        body: &str,
    ) -> NexusResult<String> {
        check_repo(full)?;
        let t = self.token()?;
        let v = self
            .call(
                &t,
                Method::POST,
                &format!("/repos/{full}/issues"),
                Some(json!({"title": title, "body": body})),
            )
            .await?;
        Ok(v["html_url"].as_str().unwrap_or_default().to_string())
    }

    /// New branch from `base`, one commit per file, then a draft pull request. Returns its address.
    pub(crate) async fn open_pull_request(
        &self,
        full: &str,
        base: &str,
        branch: &str,
        title: &str,
        body: &str,
        files: &[(String, String)],
    ) -> NexusResult<String> {
        check_repo(full)?;
        check_branch(base)?;
        check_branch(branch)?;
        if files.is_empty() || files.len() > 40 {
            return Err(invalid("A pull request needs between 1 and 40 files."));
        }
        for (p, _) in files {
            check_path(p)?;
        }
        let t = self.token()?;
        // One commit with every file, made with the Git data API: about six requests for
        // any number of files, and nothing is left half done if one fails.
        let head = self
            .call(&t, Method::GET, &format!("/repos/{full}/git/ref/heads/{}", urlenc(base)), None)
            .await?;
        let parent = head["object"]["sha"]
            .as_str()
            .ok_or_else(|| invalid("GitHub did not give the branch's last commit."))?
            .to_string();
        let commit = self
            .call(&t, Method::GET, &format!("/repos/{full}/git/commits/{parent}"), None)
            .await?;
        let base_tree = commit["tree"]["sha"]
            .as_str()
            .ok_or_else(|| invalid("GitHub did not give the branch's files."))?
            .to_string();
        let entries: Vec<Value> = files
            .iter()
            .map(|(p, c)| json!({"path": p, "mode": "100644", "type": "blob", "content": c}))
            .collect();
        let tree = self
            .call(
                &t,
                Method::POST,
                &format!("/repos/{full}/git/trees"),
                Some(json!({"base_tree": base_tree, "tree": entries})),
            )
            .await?;
        let tree_sha = tree["sha"].as_str().ok_or_else(|| invalid("GitHub did not save the files."))?;
        let made = self
            .call(
                &t,
                Method::POST,
                &format!("/repos/{full}/git/commits"),
                Some(json!({"message": title, "tree": tree_sha, "parents": [parent]})),
            )
            .await?;
        let sha = made["sha"].as_str().ok_or_else(|| invalid("GitHub did not make the commit."))?;
        // The branch is new; after a failed try it may be there already, and only a branch
        // NEXUS made is moved.
        if let Err(e) = self
            .call(
                &t,
                Method::POST,
                &format!("/repos/{full}/git/refs"),
                Some(json!({"ref": format!("refs/heads/{branch}"), "sha": sha})),
            )
            .await
        {
            if !branch.starts_with("nexus-agents/") {
                return Err(e);
            }
            self.call(
                &t,
                Method::PATCH,
                &format!("/repos/{full}/git/refs/heads/{}", branch.split('/').map(urlenc).collect::<Vec<_>>().join("/")),
                Some(json!({"sha": sha, "force": true})),
            )
            .await?;
        }
        let ask = |draft: bool| json!({"title": title, "head": branch, "base": base, "body": body, "draft": draft});
        let pr = match self.call(&t, Method::POST, &format!("/repos/{full}/pulls"), Some(ask(true))).await {
            Ok(pr) => pr,
            // Draft pull requests need a paid plan on private repositories.
            Err(e) if e.to_string().to_lowercase().contains("draft") => {
                match self.call(&t, Method::POST, &format!("/repos/{full}/pulls"), Some(ask(false))).await {
                    Ok(pr) => pr,
                    Err(e) => self.open_one(&t, full, branch).await.ok_or(e)?,
                }
            }
            // Already open (a try again after a lost answer): the commit is on it, use it.
            Err(e) => self.open_one(&t, full, branch).await.ok_or(e)?,
        };
        Ok(pr["html_url"].as_str().unwrap_or_default().to_string())
    }

    /// The open pull request of a branch, if there is one.
    async fn open_one(&self, t: &str, full: &str, branch: &str) -> Option<Value> {
        let owner = full.split('/').next()?;
        let v = self
            .call(
                t,
                Method::GET,
                &format!("/repos/{full}/pulls?state=open&head={}", urlenc(&format!("{owner}:{branch}"))),
                None,
            )
            .await
            .ok()?;
        v.as_array()?.first().cloned()
    }

    pub(crate) async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let s = |k: &str| {
            args[k]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| invalid(format!("Missing {k}.")))
        };
        Ok(match cmd {
            "github_status" => self.status().await?,
            "github_connect" => self.connect(s("token")?).await?,
            "github_disconnect" => {
                self.vault.delete_secret(KEY)?;
                json!({"connected": false})
            }
            "github_repos" => self.repos().await?,
            "github_branches" => self.branches(s("repo")?).await?,
            "github_tree" => {
                let repo = s("repo")?;
                let branch = match args["branch"].as_str().filter(|b| !b.is_empty()) {
                    Some(b) => b.to_string(),
                    None => self.repo(repo).await?["default_branch"]
                        .as_str()
                        .unwrap_or("main")
                        .to_string(),
                };
                json!(self
                    .tree(repo, &branch)
                    .await?
                    .into_iter()
                    .map(|(p, size)| json!({"path": p, "size": size}))
                    .collect::<Vec<_>>())
            }
            "github_file" => {
                let repo = s("repo")?;
                let branch = match args["branch"].as_str().filter(|b| !b.is_empty()) {
                    Some(b) => b.to_string(),
                    None => self.repo(repo).await?["default_branch"]
                        .as_str()
                        .unwrap_or("main")
                        .to_string(),
                };
                match self.file(repo, s("path")?, &branch).await? {
                    Some((text, sha)) => json!({"content": text, "sha": sha}),
                    None => return Err(invalid("That file is not in the repository.")),
                }
            }
            "github_search" => self.search(s("repo")?, s("q")?).await?,
            "github_issues" => self.issues(s("repo")?).await?,
            // Only from the issue sheet, after the person has read it and pressed Create.
            "github_issue_create" => {
                if args["confirmed"] != true {
                    return Err(invalid("Press Create to open the issue."));
                }
                json!({"url": self.create_issue(s("repo")?, s("title")?, s("body").unwrap_or("")).await?})
            }
            _ => return Err(invalid(format!("Unknown command {cmd}"))),
        })
    }
}

pub(crate) fn urlenc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}
