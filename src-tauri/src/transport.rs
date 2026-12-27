use cookie::Cookie;
use reqwest::{header, redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri_plugin_keyring_store::KeyringStore;

#[cfg(any(all(feature = "local-preview",feature = "local-beta"),all(feature = "local-preview",feature = "remote-beta"),all(feature = "local-beta",feature = "remote-beta")))]
compile_error!("Choose a single local client channel");

pub const API_ORIGIN: &str = if cfg!(feature = "remote-beta") {
    "https://beta.zhishangwall.cn"
} else if cfg!(feature = "local-beta") {
    "http://127.0.0.1:5190"
} else if cfg!(feature = "local-preview") {
    "http://127.0.0.1:5180"
} else {
    "https://zhishangwall.cn"
};
const COOKIE_NAME: &str = if cfg!(feature = "remote-beta") {
    "__Secure-paper-beta-020.session_token"
} else if cfg!(feature = "local-beta") {
    "paper-beta-020.session_token"
} else if cfg!(feature = "local-preview") {
    "paper-accounts-preview.session_token"
} else {
    "__Secure-paper-wall.session_token"
};
const SESSION_KEY: &str = "paper-wall-session-v1";
const MAX_RESPONSE: usize = 16 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct Failure {
    pub kind: &'static str,
}
impl Failure {
    pub fn new(kind: &'static str) -> Self {
        Self { kind }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApiRequest {
    pub path: String,
    pub method: String,
    pub body: Option<String>,
    pub expected_account_id: Option<String>,
}
#[derive(Serialize)]
pub struct ApiReply {
    pub status: u16,
    pub body: String,
}
#[derive(Serialize, Deserialize)]
struct Session {
    cookie: String,
    expires_at: u64,
}
fn unix_time() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn allowed_request(method: &str, path: &str) -> bool {
    if cfg!(any(feature = "local-beta",feature = "remote-beta")) {
        // The Beta server enforces the active registration policy and owner protection.
        if matches!(path, "/api/auth/send-verification-email" | "/api/auth/request-password-reset" | "/api/auth/reset-password") { return false; }
        if method == "GET" && matches!(path, "/api/beta/access" | "/api/beta/admin") { return true; }
        if method == "GET" {
            if let Some(n) = path.strip_prefix("/api/beta/feedback/inbox?page=") {
                return !n.is_empty() && n.len() <= 5 && n.bytes().all(|b| b.is_ascii_digit()) && n.parse::<u32>().is_ok_and(|p| (1..=10000).contains(&p));
            }
        }
        if method == "POST" && matches!(path, "/api/beta/admin" | "/api/beta/feedback" | "/api/beta/feedback/import") { return true; }
    }
    match method {
        "GET" => matches!(
            path,
            "/api/runtime" | "/api/items" | "/api/auth/get-session"
        ),
        "PUT" => path == "/api/items",
        "POST" => matches!(
            path,
            "/api/auth/sign-in/email"
                | "/api/auth/sign-up/email"
                | "/api/auth/sign-out"
                | "/api/auth/send-verification-email"
                | "/api/auth/request-password-reset"
                | "/api/auth/reset-password"
                | "/api/auth/delete-user"
        ),
        _ => false,
    }
}

pub fn sanitize_auth(body: &str) -> Result<String, Failure> {
    let value: Value = serde_json::from_str(body).map_err(|_| Failure::new("response"))?;
    if value.is_null() {
        return Ok("null".into());
    }
    let input = value.as_object().ok_or_else(|| Failure::new("response"))?;
    let mut result = serde_json::Map::new();
    for key in ["code", "message", "error", "status", "success"] {
        if let Some(value) = input.get(key) {
            result.insert(key.into(), value.clone());
        }
    }
    if let Some(user) = input.get("user").and_then(Value::as_object) {
        let mut public_user = serde_json::Map::new();
        for key in ["id", "name", "email", "emailVerified"] {
            if let Some(value) = user.get(key) {
                public_user.insert(key.into(), value.clone());
            }
        }
        result.insert("user".into(), Value::Object(public_user));
    }
    Ok(Value::Object(result).to_string())
}

pub struct Transport {
    client: Client,
    vault: KeyringStore,
}
impl Transport {
    pub fn new(service: &str) -> Result<Self, Failure> {
        // Separate application IDs prevent a preview package from sharing either
        // OS credentials or WebView storage with the future production client.
        if cfg!(feature = "local-preview") != service.ends_with(".preview") || cfg!(feature = "local-beta") != service.ends_with(".beta") || cfg!(feature = "remote-beta") != service.ends_with(".beta.cloud") {
            return Err(Failure::new("configuration"));
        }
        let client = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .user_agent("PaperWall/0.1.0")
            .build()
            .map_err(|_| Failure::new("configuration"))?;
        Ok(Self {
            client,
            vault: KeyringStore::new(service),
        })
    }
    fn session(&self) -> Result<Option<Session>, Failure> {
        let Some(secret) = self
            .vault
            .get_password(SESSION_KEY)
            .map_err(|_| Failure::new("storage"))?
        else {
            return Ok(None);
        };
        let session: Session =
            serde_json::from_str(&secret).map_err(|_| Failure::new("storage"))?;
        if session.expires_at <= unix_time() {
            self.vault
                .delete(SESSION_KEY)
                .map_err(|_| Failure::new("storage"))?;
            return Ok(None);
        }
        Ok(Some(session))
    }
    fn remember_cookie(&self, raw: &str) -> Result<(), Failure> {
        let cookie = Cookie::parse(raw).map_err(|_| Failure::new("response"))?;
        if cookie.name() != COOKIE_NAME {
            return Ok(());
        }
        if cookie.value().is_empty() || cookie.max_age().is_some_and(|age| age.whole_seconds() <= 0)
        {
            return self
                .vault
                .delete(SESSION_KEY)
                .map_err(|_| Failure::new("storage"));
        }
        if cookie.value().len() > 1024 || cookie.path().is_some_and(|path| path != "/") {
            return Err(Failure::new("response"));
        }
        let expires_at = cookie
            .max_age()
            .map(|age| unix_time().saturating_add(age.whole_seconds().max(0) as u64))
            .or_else(|| {
                cookie
                    .expires_datetime()
                    .map(|date| date.unix_timestamp().max(0) as u64)
            })
            .unwrap_or_else(|| unix_time() + 60 * 60 * 24 * 30);
        let secret = serde_json::to_string(&Session {
            cookie: format!("{}={}", COOKIE_NAME, cookie.value()),
            expires_at,
        })
        .map_err(|_| Failure::new("storage"))?;
        self.vault
            .set_password(SESSION_KEY, &secret)
            .map_err(|_| Failure::new("storage"))
    }
    pub async fn request(&mut self, request: ApiRequest) -> Result<ApiReply, Failure> {
        if !allowed_request(&request.method, &request.path)
            || request.body.as_ref().is_some_and(|body| body.len() > 24000)
        {
            return Err(Failure::new("request"));
        }
        if request.expected_account_id.as_ref().is_some_and(|id| {
            id.len() > 128
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        }) {
            return Err(Failure::new("request"));
        }
        let method = reqwest::Method::from_bytes(request.method.as_bytes())
            .map_err(|_| Failure::new("request"))?;
        let mut outgoing = self
            .client
            .request(method, format!("{}{}", API_ORIGIN, request.path))
            .header(header::ORIGIN, API_ORIGIN)
            .header(header::ACCEPT, "application/json")
            .header("X-Paper-Zones", "1");
        if let Some(session) = self.session()? {
            outgoing = outgoing.header(header::COOKIE, session.cookie);
        }
        if let Some(id) = request.expected_account_id {
            outgoing = outgoing.header("X-Paper-Account-Id", id);
        }
        if let Some(body) = request.body {
            outgoing = outgoing
                .header(header::CONTENT_TYPE, "application/json")
                .body(body);
        }
        let mut response = outgoing.send().await.map_err(|_| Failure::new("network"))?;
        let status = response.status().as_u16();
        // Redirects are never followed: a server or link cannot forward account
        // passwords/session cookies to another host or downgrade HTTPS to HTTP.
        if (300..400).contains(&status) {
            return Err(Failure::new("response"));
        }
        for value in response.headers().get_all(header::SET_COOKIE).iter() {
            self.remember_cookie(value.to_str().map_err(|_| Failure::new("response"))?)?;
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE as u64)
        {
            return Err(Failure::new("response"));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| Failure::new("network"))?
        {
            if bytes.len() + chunk.len() > MAX_RESPONSE {
                return Err(Failure::new("response"));
            }
            bytes.extend_from_slice(&chunk);
        }
        let body = String::from_utf8(bytes).map_err(|_| Failure::new("response"))?;
        if status == 200
            && (matches!(
                request.path.as_str(),
                "/api/auth/sign-out" | "/api/auth/delete-user"
            ) || (request.path == "/api/auth/get-session" && body.trim() == "null"))
        {
            self.vault
                .delete(SESSION_KEY)
                .map_err(|_| Failure::new("storage"))?;
        }
        let body = if request.path.starts_with("/api/auth/") {
            if status >= 500 {
                "{\"error\":\"服务暂时不可用\"}".into()
            } else {
                sanitize_auth(&body)?
            }
        } else {
            body
        };
        Ok(ApiReply { status, body })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_destination_and_methods() {
        for path in [
            "https://evil.example/api/items",
            "//evil.example/api/items",
            "/api/items?redirect=x",
            "/api/../items",
            "/__local-mail/secret",
            "/api/auth/verify-email?token=secret",
        ] {
            assert!(!allowed_request("GET", path));
        }
        assert!(allowed_request("GET", "/api/items"));
        assert!(allowed_request("PUT", "/api/items"));
        assert!(!allowed_request("DELETE", "/api/items"));
        assert!(!allowed_request("GET", "/api/auth/sign-in/email"));
    }
    #[test]
    fn beta_routes_are_channel_bound_and_query_limited() {
        assert!(allowed_request("POST", "/api/auth/sign-up/email"));
        assert!(!allowed_request("GET", "/api/auth/sign-up/email"));
        assert_eq!(allowed_request("POST", "/api/beta/feedback"), cfg!(any(feature="local-beta",feature="remote-beta")));
        assert_eq!(allowed_request("POST", "/api/auth/request-password-reset"), !cfg!(any(feature="local-beta",feature="remote-beta")));
        assert_eq!(allowed_request("GET", "/api/beta/feedback/inbox?page=1"), cfg!(any(feature="local-beta",feature="remote-beta")));
        assert!(!allowed_request("GET", "/api/beta/feedback/inbox?page=1&token=bad"));
        assert!(!allowed_request("GET", "/api/beta/feedback/inbox?page=10001"));
        assert!(!allowed_request("GET", "/api/beta/feedback/inbox?page=0"));
        assert!(!allowed_request("GET", "http://127.0.0.1:5190/api/beta/admin"));
    }
    #[test]
    fn never_returns_tokens_or_private_session_fields_to_webview() {
        let clean=sanitize_auth(r#"{"token":"secret","session":{"token":"secret"},"url":"https://x/reset?token=secret","user":{"id":"u","name":"A","email":"a@example.invalid","emailVerified":true,"internal":"private"}}"#).unwrap();
        assert!(!clean.contains("secret"));
        assert!(!clean.contains("private"));
        assert!(clean.contains("emailVerified"));
        assert_eq!(sanitize_auth("null").unwrap(), "null");
        assert_eq!(
            serde_json::from_str::<Value>(
                &sanitize_auth(r#"{"code":"INVALID_PASSWORD"}"#).unwrap()
            )
            .unwrap()["code"],
            "INVALID_PASSWORD"
        );
    }
    #[test]
    fn preview_and_production_namespaces_cannot_mix() {
        let wrong = if cfg!(feature = "local-preview") {
            "cn.zhishangwall.paper"
        } else {
            "cn.zhishangwall.paper.preview"
        };
        assert!(Transport::new(wrong).is_err());
    }
    #[cfg(feature = "local-preview")]
    #[test]
    #[ignore = "requires the synthetic local account preview on port 5180"]
    fn restores_native_session_from_os_vault_and_keeps_account_bound() {
        tauri::async_runtime::block_on(async {
            let service = format!("cn.zhishangwall.native-qa-{}.preview", unix_time());
            let mut first = Transport::new(&service).unwrap();
            let login=first.request(ApiRequest {
                path:"/api/auth/sign-in/email".into(),method:"POST".into(),
                body:Some(serde_json::json!({"email":"offline-preview@example.invalid","password":"OfflinePreview2026-local","rememberMe":true}).to_string()),
                expected_account_id:None,
            }).await.unwrap();
            assert_eq!(login.status, 200);
            let value: Value = serde_json::from_str(&login.body).unwrap();
            let user_id = value["user"]["id"].as_str().unwrap().to_string();
            assert!(value.get("token").is_none());
            assert!(first.session().unwrap().is_some());
            drop(first);
            let mut restarted = Transport::new(&service).unwrap();
            let restored = restarted
                .request(ApiRequest {
                    path: "/api/auth/get-session".into(),
                    method: "GET".into(),
                    body: None,
                    expected_account_id: None,
                })
                .await
                .unwrap();
            let restored: Value = serde_json::from_str(&restored.body).unwrap();
            assert_eq!(restored["user"]["id"], user_id);
            assert!(restored.get("session").is_none());
            let denied = restarted
                .request(ApiRequest {
                    path: "/api/items".into(),
                    method: "GET".into(),
                    body: None,
                    expected_account_id: Some("other-account".into()),
                })
                .await
                .unwrap();
            assert_eq!(denied.status, 401);
            let accepted = restarted
                .request(ApiRequest {
                    path: "/api/items".into(),
                    method: "GET".into(),
                    body: None,
                    expected_account_id: Some(user_id),
                })
                .await
                .unwrap();
            assert_eq!(accepted.status, 200);
            let logout = restarted
                .request(ApiRequest {
                    path: "/api/auth/sign-out".into(),
                    method: "POST".into(),
                    body: Some("{}".into()),
                    expected_account_id: None,
                })
                .await
                .unwrap();
            assert_eq!(logout.status, 200);
            assert!(restarted.session().unwrap().is_none());
        });
    }
}
