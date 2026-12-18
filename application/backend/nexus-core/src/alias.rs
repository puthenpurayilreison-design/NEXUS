//! Permanent forwarding addresses via addy.io API v1. Verified against the official
//! anonaddy/anonaddy routes/api.php, UserResource, AliasResource and StoreAliasRequest:
//! GET account-details, domain-options, aliases; POST aliases, active-aliases;
//! PATCH aliases/{id}; DELETE aliases/{id}, active-aliases/{id}.
use crate::{
    error::{NexusError, NexusResult},
    tempmail::keyring::CredentialVault,
};
use reqwest::{Client, Method};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use uuid::Uuid;

const KEY: &str = "addy_api_key";
const BASE: &str = "https://app.addy.io/api/v1";

fn invalid(message: &str) -> NexusError {
    NexusError::Validation(message.into())
}
fn malformed() -> NexusError {
    NexusError::Network("Unexpected reply from addy.io.".into())
}
fn decode<T: DeserializeOwned>(v: Value) -> NexusResult<T> {
    serde_json::from_value(v).map_err(|_| malformed())
}

// Deliberately whitelist fields: account-details can also contain a webhook secret.
#[derive(Deserialize, Serialize)]
struct Account {
    username: String,
    #[serde(alias = "subscription")]
    plan: Option<String>,
    #[serde(alias = "bandwidth")]
    bandwidth_used: u64,
    bandwidth_limit: Option<u64>,
    #[serde(alias = "active_shared_domain_alias_count")]
    shared_alias_count: u64,
    #[serde(alias = "active_shared_domain_alias_limit")]
    shared_alias_limit: Option<u64>,
}
#[derive(Deserialize, Serialize)]
struct Alias {
    id: Uuid,
    email: String,
    active: bool,
    description: Option<String>,
    emails_forwarded: u64,
    emails_blocked: u64,
    created_at: String,
}
#[derive(Deserialize)]
struct Options {
    data: Vec<String>,
    #[serde(rename = "defaultAliasDomain")]
    default_domain: Option<String>,
    #[serde(rename = "defaultAliasFormat")]
    default_format: Option<String>,
}

pub(crate) struct Addy<'a> {
    http: Client,
    vault: &'a CredentialVault,
    base: String,
}
impl<'a> Addy<'a> {
    pub(crate) fn new(vault: &'a CredentialVault) -> NexusResult<Self> {
        let base = std::env::var("NEXUS_ADDY_URL").unwrap_or_else(|_| BASE.into());
        if base != BASE {
            let url =
                url::Url::parse(&base).map_err(|_| invalid("Invalid addy.io test endpoint."))?;
            if url.scheme() != "http" || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]")) {
                return Err(invalid(
                    "Use a loopback address for the addy.io test endpoint.",
                ));
            }
        }
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .build()?;
        Ok(Self { http, vault, base })
    }

    async fn request(
        &self,
        key: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> NexusResult<Value> {
        let mut req = self
            .http
            .request(
                method,
                format!("{}/{}", self.base.trim_end_matches('/'), path),
            )
            .bearer_auth(key)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("X-Requested-With", "XMLHttpRequest");
        if let Some(body) = body {
            req = req.json(&body);
        }
        let res = req.send().await.map_err(|_| {
            NexusError::Network(
                "Could not reach addy.io. Check your connection and try again.".into(),
            )
        })?;
        match res.status().as_u16() {
            204 => Ok(Value::Null),
            200..=299 => res.json().await.map_err(|_| malformed()),
            401 => Err(NexusError::Auth("Invalid addy.io API key. Connect again with a valid key.".into())),
            403 | 402 => Err(invalid("Your addy.io plan or API key does not allow this action. Check your account limits.")),
            404 => Err(NexusError::NotFound("This alias no longer exists.".into())),
            422 => Err(invalid("addy.io could not accept this alias. Check the options and your plan limit.")),
            429 => Err(invalid("Too many requests to addy.io. Try again later.")),
            _ => Err(NexusError::Network("addy.io is unavailable. Try again later.".into())),
        }
    }

    fn key(&self) -> NexusResult<zeroize::Zeroizing<String>> {
        self.vault
            .get_secret(KEY)?
            .ok_or_else(|| invalid("Connect your addy.io account first."))
    }
    async fn account(&self, key: &str) -> NexusResult<Value> {
        let mut v = self
            .request(key, Method::GET, "account-details", None)
            .await?;
        let account: Account = decode(v["data"].take())?;
        Ok(json!({"connected":true,"account":account}))
    }
    pub(crate) async fn connect(&self, key: &str) -> NexusResult<Value> {
        let key = key.trim();
        if key.is_empty() || key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(invalid("Enter a valid addy.io API key."));
        }
        let status = self.account(key).await?;
        self.vault.put_secret(KEY, key)?;
        Ok(status)
    }
    pub(crate) fn disconnect(&self) -> NexusResult<Value> {
        self.vault.delete_secret(KEY)?;
        if self.vault.get_secret(KEY)?.is_some() {
            return Err(invalid("Could not remove the addy.io key."));
        }
        Ok(json!({"connected":false,"account":null}))
    }
    pub(crate) async fn status(&self) -> NexusResult<Value> {
        match self.vault.get_secret(KEY)? {
            Some(key) => self.account(&key).await,
            None => Ok(json!({"connected":false,"account":null})),
        }
    }
    pub(crate) async fn list(&self, page: u32) -> NexusResult<Value> {
        if page == 0 {
            return Err(invalid("Page numbers start at one."));
        }
        let mut v = self
            .request(
                &self.key()?,
                Method::GET,
                &format!("aliases?page%5Bnumber%5D={page}&page%5Bsize%5D=25"),
                None,
            )
            .await?;
        let rows: Vec<Alias> = decode(v["data"].take())?;
        Ok(json!({"aliases":rows,"next":v["links"]["next"].is_string()}))
    }
    pub(crate) async fn options(&self) -> NexusResult<Value> {
        let o: Options = decode(
            self.request(&self.key()?, Method::GET, "domain-options", None)
                .await?,
        )?;
        Ok(
            json!({"domains":o.data,"default_domain":o.default_domain,"default_format":o.default_format}),
        )
    }
    pub(crate) async fn create(
        &self,
        description: &str,
        domain: Option<&str>,
        format: Option<&str>,
    ) -> NexusResult<Value> {
        validate_description(description)?;
        let mut body = json!({"description":description});
        if let Some(f) = format {
            if !matches!(
                f,
                "uuid"
                    | "random_characters"
                    | "random_words"
                    | "random_noun"
                    | "random_female_name"
                    | "random_male_name"
            ) {
                return Err(invalid("Choose a supported alias format."));
            }
            body["format"] = json!(f);
        }
        // The current API requires domain even when the caller chooses account defaults.
        body["domain"] = match domain {
            Some(s)
                if !s.is_empty()
                    && s.len() <= 253
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') =>
            {
                json!(s)
            }
            Some(_) => return Err(invalid("Choose a valid alias domain.")),
            None => self.options().await?["default_domain"]
                .as_str()
                .map(|s| json!(s))
                .ok_or_else(|| invalid("Choose a domain for this alias."))?,
        };
        let key = self.key()?;
        let mut v = match self
            .request(&key, Method::POST, "aliases", Some(body))
            .await
        {
            Ok(v) => v,
            Err(err @ NexusError::Validation(_)) => {
                // Read-only follow-up, never retry the POST. Quote a quota only
                // when addy.io actually reports both numbers for this account.
                if err.said().contains("limit") {
                    if let Ok(status) = self.account(&key).await {
                        let a = &status["account"];
                        if let (Some(used), Some(max)) = (
                            a["shared_alias_count"].as_u64(),
                            a["shared_alias_limit"].as_u64(),
                        ) {
                            if used >= max && max > 0 {
                                return Err(invalid(&format!("Shared alias limit reached ({used} / {max}). Switch off an alias or choose another domain.")));
                            }
                        }
                    }
                }
                return Err(err);
            }
            Err(err) => return Err(err),
        };
        Ok(json!(decode::<Alias>(v["data"].take())?))
    }
    pub(crate) async fn edit(&self, id: Uuid, description: &str) -> NexusResult<Value> {
        validate_description(description)?;
        self.request(
            &self.key()?,
            Method::PATCH,
            &format!("aliases/{id}"),
            Some(json!({"description":description})),
        )
        .await?;
        Ok(Value::Null)
    }
    pub(crate) async fn set_active(&self, id: Uuid, active: bool) -> NexusResult<Value> {
        let key = self.key()?;
        if active {
            self.request(&key, Method::POST, "active-aliases", Some(json!({"id":id})))
                .await?;
        } else {
            self.request(&key, Method::DELETE, &format!("active-aliases/{id}"), None)
                .await?;
        }
        Ok(Value::Null)
    }
    pub(crate) async fn delete(&self, id: Uuid) -> NexusResult<Value> {
        self.request(&self.key()?, Method::DELETE, &format!("aliases/{id}"), None)
            .await?;
        Ok(Value::Null)
    }
}
fn validate_description(s: &str) -> NexusResult<()> {
    if s.chars().count() > 200 {
        Err(invalid("Keep the description within 200 characters."))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Bytes,
        extract::OriginalUri,
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        routing::any,
        Json, Router,
    };

    const ID: &str = "c1340e49-2f5b-4e81-b00b-f7beb93bab7d";
    const TEST_KEY: &str = "test-only-credential";

    async fn fixture(
        method: axum::http::Method,
        OriginalUri(uri): OriginalUri,
        headers: HeaderMap,
        bytes: Bytes,
    ) -> Response {
        if headers.get("authorization").and_then(|v| v.to_str().ok())
            != Some("Bearer test-only-credential")
        {
            return (StatusCode::UNAUTHORIZED, TEST_KEY).into_response();
        }
        assert_eq!(headers["x-requested-with"], "XMLHttpRequest");
        assert_eq!(headers["accept"], "application/json");
        assert_eq!(headers["content-type"], "application/json");
        let alias = json!({"id":ID,"email":"shop@example.test","description":"Shop","active":true,"emails_forwarded":1,"emails_blocked":0,"created_at":"2026-01-01","recipients":[TEST_KEY]});
        let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        let path = uri.path();
        let v = match (method.as_str(), path) {
            ("GET", "/account-details") => {
                json!({"data":{"username":"test","bandwidth":42,"bandwidth_limit":1024,"active_shared_domain_alias_count":2,"webhook_secret":TEST_KEY}})
            }
            ("GET", "/domain-options") => {
                json!({"data":["example.test"],"defaultAliasDomain":"example.test","defaultAliasFormat":"uuid"})
            }
            ("GET", "/aliases") => {
                assert!(uri.query().unwrap().contains("page%5Bnumber%5D=2"));
                json!({"data":[alias],"links":{"next":null}})
            }
            ("POST", "/aliases") if body["description"] == "quota" => {
                return (StatusCode::FORBIDDEN, TEST_KEY).into_response()
            }
            ("POST", "/aliases") => {
                assert_eq!(
                    body,
                    json!({"description":"Shop","domain":"example.test","format":"uuid"})
                );
                json!({"data":alias})
            }
            ("POST", "/active-aliases") => {
                assert_eq!(body["id"], ID);
                json!({"data":alias})
            }
            ("PATCH", p) if p == format!("/aliases/{ID}") => {
                assert_eq!(body["description"], "Edited");
                json!({"data":alias})
            }
            ("DELETE", p)
                if p == format!("/aliases/{ID}") || p == format!("/active-aliases/{ID}") =>
            {
                return StatusCode::NO_CONTENT.into_response()
            }
            _ => return StatusCode::NOT_FOUND.into_response(),
        };
        Json(v).into_response()
    }

    #[tokio::test]
    async fn round_trip_through_vault_and_http() {
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let mut api = Addy::new(&vault).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        api.base = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, Router::new().fallback(any(fixture)))
                .await
                .unwrap();
        });
        assert_eq!(api.status().await.unwrap()["connected"], false);
        assert!(api.connect("wrong").await.is_err());
        assert!(!vault.has_secret(KEY));
        let account = api.connect(TEST_KEY).await.unwrap();
        assert_eq!(account["account"]["bandwidth_used"], 42);
        assert!(account["account"]["shared_alias_limit"].is_null());
        assert!(!account.to_string().contains(TEST_KEY));
        assert!(!api
            .connect("wrong")
            .await
            .unwrap_err()
            .to_string()
            .contains(TEST_KEY));
        assert_eq!(api.status().await.unwrap(), account);
        let listed = api.list(2).await.unwrap();
        assert_eq!(listed["aliases"][0]["id"], ID);
        assert!(!listed.to_string().contains(TEST_KEY));
        let created = api.create("Shop", None, Some("uuid")).await.unwrap();
        assert_eq!(created, listed["aliases"][0]);
        let id = Uuid::parse_str(ID).unwrap();
        api.set_active(id, false).await.unwrap();
        api.set_active(id, true).await.unwrap();
        api.edit(id, "Edited").await.unwrap();
        api.delete(id).await.unwrap();
        assert!(api
            .create("quota", Some("example.test"), None)
            .await
            .unwrap_err()
            .said()
            .contains("limit"));
        // Aborting axum's accept loop does not kill keep-alive connections.
        // Reserve a fresh port until the server has stopped, then close it.
        let down = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        api.base = format!("http://{}", down.local_addr().unwrap());
        task.abort();
        let _ = task.await;
        drop(down);
        assert!(api.status().await.unwrap_err().said().contains("reach"));
        assert_eq!(api.disconnect().unwrap()["connected"], false);
        assert!(!vault.has_secret(KEY));
    }
}
