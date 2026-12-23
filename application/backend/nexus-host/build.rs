use sha2::{Digest, Sha256};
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

fn b64_encode_std(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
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

    // NEX-6 r24: hardened CSP — sha256 allowlist for the theme-boot inline script
    // (no 'unsafe-inline' for scripts). frame-ancestors includes the sandbox
    // preview proxy (iframe host) so the live preview keeps working.
    let index_html = web_bundle.join("index.html");
    // Only a preview (a debug build) may stand inside another site. The app people install: inside none.
    let ancestors = if env::var("PROFILE").as_deref() == Ok("release") {
        "'self'"
    } else {
        "'self' https://*.e2b.app"
    };
    let base_csp = &format!(
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' http://127.0.0.1:* http://localhost:* https: data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors {ancestors}"
    );
    let csp = match fs::read_to_string(&index_html) {
        Ok(html) => {
            // A frame made with `srcdoc` inherits this policy. Temp Mail shows a mail in
            // one and its own small script (IFRAME_BRIDGE_SCRIPT in TempMail.tsx) tells
            // the page the height and the clicked link. Without this it never ran.
            let mut hashes: Vec<String> =
                vec!["'sha256-KEz5CPzq0vUZGrL3oPN0CBJbed6mNxNV7w1af95c6jo='".to_string()];
            let mut rest: &str = html.as_str();
            while let Some(rel) = rest.find("<script") {
                let seg = &rest[rel..];
                let tag_end = match seg.find('>') {
                    Some(i) => i,
                    None => break,
                };
                let tag = &seg[..=tag_end];
                let after_tag = &seg[tag_end + 1..];
                if tag.contains("src=") {
                    match after_tag.find("</script>") {
                        Some(e) => rest = &after_tag[e + 9..],
                        None => break,
                    }
                } else {
                    match after_tag.find("</script>") {
                        Some(e) => {
                            let body = &after_tag[..e];
                            if !body.trim().is_empty() {
                                // Browsers hash the script after turning CRLF into LF, so a
                                // Windows checkout must not change the value.
                                let body = body.replace("\r\n", "\n").replace('\r', "\n");
                                let digest = Sha256::digest(body.as_bytes());
                                hashes.push(format!("'sha256-{}'", b64_encode_std(&digest)));
                            }
                            rest = &after_tag[e + 9..];
                        }
                        None => break,
                    }
                }
            }
            if hashes.is_empty() {
                format!("script-src 'self' 'unsafe-eval'; {base_csp}")
            } else {
                format!(
                    "script-src 'self' {} 'unsafe-eval'; {base_csp}",
                    hashes.join(" ")
                )
            }
        }
        Err(_) => format!("script-src 'self' 'unsafe-eval'; {base_csp}"),
    };
    println!("cargo:rustc-env=NEXUS_CSP={}", csp);

    // Embed Windows PE Icon + VersionInfo Resource when targeting Windows
    if env::var("CARGO_CFG_TARGET_OS").unwrap_or_default() == "windows" {
        let ico_path = fs::canonicalize(manifest_dir.join("../../assets/icon.ico"))
            .unwrap_or_else(|_| manifest_dir.join("../../assets/icon.ico"));
        println!("cargo:rerun-if-changed={}", ico_path.display());

        let rc_path = out_dir.join("nexus.rc");
        let res_path = out_dir.join(
            if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") {
                "nexus_res.o"
            } else {
                "nexus.res"
            },
        );
        let ico_escaped = ico_path.to_string_lossy().replace('\\', "/");

        // Cargo says 1.0.44, Windows shows 1.0.0.44.
        let build = env::var("CARGO_PKG_VERSION_PATCH").unwrap();
        let rc_content = format!(
            r#"1 ICON "{ico}"
1 VERSIONINFO
FILEVERSION {comma}
PRODUCTVERSION {comma}
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "CompanyName", "NEXUS Engineering"
      VALUE "FileDescription", "NEXUS - Ultimate PC Toolbox"
      VALUE "FileVersion", "{dots}"
      VALUE "InternalName", "NEXUS.exe"
      VALUE "LegalCopyright", "Copyright (c) 2026 NEXUS Engineering (MIT)"
      VALUE "OriginalFilename", "NEXUS.exe"
      VALUE "ProductName", "NEXUS - Ultimate PC Toolbox"
      VALUE "ProductVersion", "{dots}"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"#,
            ico = ico_escaped,
            comma = format!("1,0,0,{build}"),
            dots = format!("1.0.0.{build}")
        );
        fs::write(&rc_path, rc_content).unwrap();

        // The GNU linker wants the icon and the version as an object file.
        let gnu = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default() == "gnu";
        let (tool, args) = if gnu {
            (
                "x86_64-w64-mingw32-windres",
                vec![
                    "-O",
                    "coff",
                    "-c",
                    "65001",
                    "-i",
                    rc_path.to_str().unwrap(),
                    "-o",
                    res_path.to_str().unwrap(),
                ],
            )
        } else {
            (
                "llvm-rc",
                vec!["/FO", res_path.to_str().unwrap(), rc_path.to_str().unwrap()],
            )
        };
        let tool = env::var("RC").unwrap_or_else(|_| tool.to_string());
        match Command::new(&tool).args(&args).status() {
            Ok(st) if st.success() && res_path.exists() => {
                println!("cargo:rustc-link-arg-bins={}", res_path.display())
            }
            other => println!("cargo:warning=NEXUS.exe gets no icon: {tool} said {other:?}"),
        }

        // Statically link WebView2LoaderStatic.lib + Win32 desktop shell libraries for native HWND windowing
        let vendor_x64 = manifest_dir.join("vendor/x64");
        println!(
            "cargo:rerun-if-changed={}",
            vendor_x64.join("WebView2LoaderStatic.lib").display()
        );
        println!("cargo:rustc-link-search=native={}", vendor_x64.display());
        // The static library needs Microsoft's compiler. Built with another one,
        // NEXUS carries the small loader file and opens it from there.
        if !gnu {
            println!("cargo:rustc-link-lib=static=WebView2LoaderStatic");
        }
        for sys_lib in [
            "user32", "gdi32", "shell32", "ole32", "advapi32", "dwmapi", "version", "shlwapi",
        ] {
            println!("cargo:rustc-link-lib=dylib={}", sys_lib);
        }
    }
}
