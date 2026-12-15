use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_files(root, &p, out);
        } else if p.is_file() {
            println!("cargo:rerun-if-changed={}", p.display());
            if let Ok(rel) = p.strip_prefix(root) {
                let route = format!("/{}", rel.to_string_lossy().replace('\\', "/"));
                out.push((route, fs::canonicalize(&p).unwrap_or(p)));
            }
        }
    }
}

fn mime_for(route: &str) -> &'static str {
    if route.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if route.ends_with(".js") || route.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if route.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if route.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if route.ends_with(".wasm") {
        "application/wasm"
    } else if route.ends_with(".png") {
        "image/png"
    } else if route.ends_with(".jpg") || route.ends_with(".jpeg") {
        "image/jpeg"
    } else if route.ends_with(".webp") {
        "image/webp"
    } else if route.ends_with(".svg") {
        "image/svg+xml"
    } else if route.ends_with(".ico") {
        "image/x-icon"
    } else if route.ends_with(".woff2") {
        "font/woff2"
    } else {
        "application/octet-stream"
    }
}

fn fnv1a_update(mut hash: u64, bytes: &[u8]) -> u64 {
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let web_bundle = manifest_dir.join("../../frontend/web-bundle");
    println!("cargo:rerun-if-changed={}", web_bundle.display());

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let mut files = Vec::new();
    if web_bundle.exists() {
        collect_files(&web_bundle, &web_bundle, &mut files);
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));

    let mut bundle_hash: u64 = 0xcbf29ce484222325;
    let mut code = String::from("pub static EMBEDDED_ASSETS: &[(&str, &str, &[u8])] = &[\n");
    for (route, abs_path) in &files {
        bundle_hash = fnv1a_update(bundle_hash, route.as_bytes());
        if let Ok(bytes) = fs::read(abs_path) {
            bundle_hash = fnv1a_update(bundle_hash, &bytes);
        }
        let mime = mime_for(route);
        let escaped = abs_path.to_string_lossy().replace('\\', "\\\\");
        code.push_str(&format!(
            "    ({:?}, {:?}, include_bytes!(\"{}\")),\n",
            route, mime, escaped
        ));
    }
    code.push_str("];\n");
    code.push_str(&format!(
        "pub const EMBEDDED_BUILD_STAMP: &str = \"apex-{:016x}\";\n",
        bundle_hash
    ));
    fs::write(out_dir.join("embedded_assets.rs"), code).unwrap();

    // Embed Windows PE Icon + VersionInfo Resource when targeting Windows
    if env::var("CARGO_CFG_TARGET_OS").unwrap_or_default() == "windows" {
        let ico_path = fs::canonicalize(manifest_dir.join("../../assets/icon.ico"))
            .unwrap_or_else(|_| manifest_dir.join("../../assets/icon.ico"));
        println!("cargo:rerun-if-changed={}", ico_path.display());

        let rc_path = out_dir.join("nexus.rc");
        let res_path = out_dir.join("nexus.res");
        let ico_escaped = ico_path.to_string_lossy().replace('\\', "/");

        let rc_content = format!(
            r#"1 ICON "{ico}"
1 VERSIONINFO
FILEVERSION 1,0,0,11
PRODUCTVERSION 1,0,0,11
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "CompanyName", "NEXUS Engineering"
      VALUE "FileDescription", "NEXUS - Ultimate PC Toolbox"
      VALUE "FileVersion", "1.0.0.11"
      VALUE "InternalName", "NEXUS.exe"
      VALUE "LegalCopyright", "Copyright (c) 2026 NEXUS Engineering (MIT)"
      VALUE "OriginalFilename", "NEXUS.exe"
      VALUE "ProductName", "NEXUS - Ultimate PC Toolbox"
      VALUE "ProductVersion", "1.0.0"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"#,
            ico = ico_escaped
        );
        fs::write(&rc_path, rc_content).unwrap();

        let rc_bin = env::var("RC").unwrap_or_else(|_| "llvm-rc".to_string());
        let status = Command::new(&rc_bin)
            .args(["/FO", res_path.to_str().unwrap(), rc_path.to_str().unwrap()])
            .status();
        if let Ok(st) = status {
            if st.success() && res_path.exists() {
                println!("cargo:rustc-link-arg-bins={}", res_path.display());
            }
        }

        // Statically link WebView2LoaderStatic.lib + Win32 desktop shell libraries for native HWND windowing
        let vendor_x64 = manifest_dir.join("vendor/x64");
        println!(
            "cargo:rerun-if-changed={}",
            vendor_x64.join("WebView2LoaderStatic.lib").display()
        );
        println!("cargo:rustc-link-search=native={}", vendor_x64.display());
        println!("cargo:rustc-link-lib=static=WebView2LoaderStatic");
        for sys_lib in [
            "user32", "gdi32", "shell32", "ole32", "advapi32", "dwmapi", "version", "shlwapi",
        ] {
            println!("cargo:rustc-link-lib=dylib={}", sys_lib);
        }
    }
}
