mod transport;

use serde::Serialize;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex;
use transport::{ApiReply, ApiRequest, Failure, Transport, API_ORIGIN};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeInfo {
    api_origin: &'static str,
    channel: &'static str,
}
#[tauri::command]
fn native_info() -> NativeInfo {
    NativeInfo {
        api_origin: API_ORIGIN,
        channel: if cfg!(any(feature = "local-beta",feature = "remote-beta")) {
            "beta"
        } else if cfg!(feature = "local-preview") {
            "preview"
        } else {
            "production"
        },
    }
}
#[tauri::command]
async fn api_request(
    state: State<'_, Mutex<Transport>>,
    request: ApiRequest,
) -> Result<ApiReply, Failure> {
    state.lock().await.request(request).await
}

#[tauri::command]
async fn export_wall(app: tauri::AppHandle, contents: String) -> Result<bool, Failure> {
    if contents.len() > 16 * 1024 * 1024 {
        return Err(Failure::new("export"));
    }
    let value: serde_json::Value =
        serde_json::from_str(&contents).map_err(|_| Failure::new("export"))?;
    let feedback = cfg!(any(feature = "local-beta",feature = "remote-beta")) && value["format"] == "paperwall-beta-feedback-v1" && contents.len() <= 12000
        && value.as_object().is_some_and(|obj| obj.len()==7)
        && ["id","name","email","category","body","createdAt"].iter().all(|key| value[*key].as_str().is_some());
    if !feedback && (value["format"] != "paper-wall-export-v1" || !value["items"].is_array()) {
        return Err(Failure::new("export"));
    }
    #[cfg(any(desktop, target_os = "android"))]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        app.dialog()
            .file()
            .add_filter("JSON", &["json"])
            .set_file_name(if feedback {"paperwall-feedback.json"} else {"paper-wall.json"})
            .save_file(move |file| {
                let _ = send.send(file);
            });
        let Some(file) = receive.await.map_err(|_| Failure::new("export"))? else {
            return Ok(false);
        };
        #[cfg(desktop)]
        tauri::async_runtime::spawn_blocking(move || {
            let path = file
                .into_path()
                .map_err(|_| std::io::Error::other("Invalid export path"))?;
            std::fs::write(path, contents)
        })
        .await
        .map_err(|_| Failure::new("export"))?
        .map_err(|_| Failure::new("export"))?;
        #[cfg(target_os = "android")]
        tauri::async_runtime::spawn_blocking(move || {
            use std::io::Write;
            use tauri_plugin_fs::{FsExt, OpenOptions};
            // Android's system picker returns content://, not an ordinary path.
            // Only write to the URI explicitly selected by the user.
            let mut options = OpenOptions::new();
            options.write(true).truncate(true);
            let mut output = app.fs().open(file, options)?;
            output.write_all(contents.as_bytes())?;
            output.flush()
        })
        .await
        .map_err(|_| Failure::new("export"))?
        .map_err(|_| Failure::new("export"))?;
        Ok(true)
    }
    #[cfg(target_os = "ios")]
    {
        let _ = (app, contents);
        Err(Failure::new("export-not-yet-supported"))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init());
    builder
        .setup(|app| {
            let transport = Transport::new(&app.config().identifier)
                .map_err(|_| "Invalid client configuration")?;
            app.manage(Mutex::new(transport));
            let handle = app.handle().clone();
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(move |url| {
                    let local = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (matches!(url.scheme(), "http" | "https")
                            && url.host_str() == Some("tauri.localhost"));
                    if local {
                        return true;
                    }
                    if url.scheme() == "https"
                        && matches!(
                            url.host_str(),
                            Some("beian.miit.gov.cn" | "beian.mps.gov.cn")
                        )
                    {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            native_info,
            api_request,
            export_wall
        ])
        .run(tauri::generate_context!())
        .expect("Paper Wall could not start");
}
