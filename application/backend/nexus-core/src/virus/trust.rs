//! Virus Total › who signed a program. Windows checks the seal itself (WinVerifyTrust), without asking the internet: whether the
//! file is still as it was signed, and whether the signer leads to somebody Windows trusts.

use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Seal {
    /// Signed, and not changed since.
    Good { by: String },
    /// Signed, and changed afterwards.
    Broken,
    /// Signed by somebody Windows does not trust.
    Stranger { by: String },
    None,
}

#[cfg(not(windows))]
pub fn seal(_path: &Path) -> Option<Seal> {
    // Only a program built for tests listens to this.
    #[cfg(any(debug_assertions, test))]
    if std::env::var_os("NEXUS_VIRUS_TEST").is_some() {
        let n = _path.to_string_lossy().to_lowercase();
        return Some(if n.contains("signed") { Seal::Good { by: "Example Software".into() } } else { Seal::None });
    }
    None
}

#[cfg(windows)]
pub fn seal(path: &Path) -> Option<Seal> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    #[repr(C)]
    struct FileInfo { size: u32, path: *const u16, file: *mut c_void, subject: *const c_void }
    #[repr(C)]
    struct Ask {
        size: u32,
        policy: *mut c_void,
        sip: *mut c_void,
        ui: u32,
        revocation: u32,
        choice: u32,
        file: *mut FileInfo,
        action: u32,
        state: *mut c_void,
        url: *const u16,
        flags: u32,
        context: u32,
        settings: *mut c_void,
    }
    #[repr(C)]
    struct Guid(u32, u16, u16, [u8; 8]);
    #[repr(C)]
    struct Cert { size: u32, context: *const c_void }
    #[link(name = "wintrust")]
    unsafe extern "system" {
        fn WinVerifyTrust(window: isize, action: *const Guid, data: *mut Ask) -> i32;
        fn WTHelperProvDataFromStateData(state: *mut c_void) -> *mut c_void;
        fn WTHelperGetProvSignerFromChain(data: *mut c_void, signer: u32, counter: i32, n: u32) -> *mut c_void;
        fn WTHelperGetProvCertFromChain(signer: *mut c_void, n: u32) -> *const Cert;
    }
    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CertGetNameStringW(cert: *const c_void, kind: u32, flags: u32, extra: *const c_void, out: *mut u16, most: u32) -> u32;
    }
    const GENERIC: Guid = Guid(0x00AA_C56B, 0xCD44, 0x11D0, [0x8C, 0xC2, 0x00, 0xC0, 0x4F, 0xC2, 0x95, 0xEE]);
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut file = FileInfo { size: std::mem::size_of::<FileInfo>() as u32, path: wide.as_ptr(), file: std::ptr::null_mut(), subject: std::ptr::null() };
    // No window, no revocation lists from the internet: only what this computer knows.
    let mut ask = Ask { size: std::mem::size_of::<Ask>() as u32, policy: std::ptr::null_mut(), sip: std::ptr::null_mut(), ui: 2, revocation: 0, choice: 1, file: &mut file, action: 1, state: std::ptr::null_mut(), url: std::ptr::null(), flags: 0x1000 | 0x10, context: 0, settings: std::ptr::null_mut() };
    unsafe {
        let said = WinVerifyTrust(-1, &GENERIC, &mut ask) as u32;
        let by = {
            let data = if ask.state.is_null() { std::ptr::null_mut() } else { WTHelperProvDataFromStateData(ask.state) };
            let signer = if data.is_null() { data } else { WTHelperGetProvSignerFromChain(data, 0, 0, 0) };
            let cert = if signer.is_null() { std::ptr::null() } else { WTHelperGetProvCertFromChain(signer, 0) };
            if cert.is_null() || (*cert).context.is_null() {
                String::new()
            } else {
                let mut name = [0u16; 256];
                let n = CertGetNameStringW((*cert).context, 4, 0, std::ptr::null(), name.as_mut_ptr(), 256) as usize;
                String::from_utf16_lossy(&name[..n.saturating_sub(1).min(255)])
            }
        };
        ask.action = 2;
        WinVerifyTrust(-1, &GENERIC, &mut ask);
        Some(match said {
            0 => Seal::Good { by },
            // TRUST_E_BAD_DIGEST
            0x8009_6010 => Seal::Broken,
            // TRUST_E_NOSIGNATURE, TRUST_E_SUBJECT_FORM_UNKNOWN, TRUST_E_PROVIDER_UNKNOWN: nothing there to check.
            0x800B_0100 | 0x800B_0003 | 0x800B_0001 => Seal::None,
            // A file that cannot be read says nothing.
            0x8009_2003 | 0x8007_0002 | 0x8007_0005 | 0x8007_0020 => return None,
            _ => Seal::Stranger { by },
        })
    }
}
