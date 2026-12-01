fn main() {
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "native_info",
            "api_request",
            "export_wall",
        ]));
    tauri_build::try_build(attributes).expect("Unable to prepare the Paper Wall client");
}
