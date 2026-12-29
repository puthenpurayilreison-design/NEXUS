#![cfg(target_os = "windows")]
#![allow(unsafe_op_in_unsafe_fn)] // Rust 2024: the Win32 calls inside these unsafe fns are the reason they are unsafe.

//! Native Win32 + WebView2 COM Desktop Window for NEXUS on Windows 11.
//! Eliminates `msedge.exe --app=...` browser chrome and Edge right-click context menus
//! while delegating all external http/https links to the user's default OS browser (e.g. Firefox).

use crate::win32_around as around;
use core::ffi::c_void;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};

type HRESULT = i32;
type BOOL = i32;
type HWND = *mut c_void;
type HINSTANCE = *mut c_void;
type HICON = *mut c_void;
type HCURSOR = *mut c_void;
type HBRUSH = *mut c_void;
type HMENU = *mut c_void;
type LPCWSTR = *const u16;
type LPWSTR = *mut u16;
type UINT = u32;
type DWORD = u32;
type WPARAM = usize;
type LPARAM = isize;
type LRESULT = isize;

const S_OK: HRESULT = 0;
const E_NOINTERFACE: HRESULT = 0x8000_4002u32 as i32;
const E_POINTER: HRESULT = 0x8000_4003u32 as i32;
const E_OUTOFMEMORY: HRESULT = 0x8007_000Eu32 as i32;
const COINIT_APARTMENTTHREADED: DWORD = 0x2;

const WS_OVERLAPPEDWINDOW: DWORD = 0x00CF_0000;
const WS_CLIPCHILDREN: DWORD = 0x0200_0000;
const WS_MAXIMIZE: DWORD = 0x0100_0000;
const CS_HREDRAW: UINT = 0x0002;
const CS_VREDRAW: UINT = 0x0001;

const SW_HIDE: i32 = 0;
const SW_SHOWMAXIMIZED: i32 = 3;
const SW_SHOW: i32 = 5;
const SW_SHOWMINNOACTIVE: i32 = 7;
const SW_RESTORE: i32 = 9;
const SW_SHOWNORMAL: i32 = 1;

const WM_CREATE: UINT = 0x0001;
const WM_DESTROY: UINT = 0x0002;
const WM_MOVE: UINT = 0x0003;
const WM_SIZE: UINT = 0x0005;
const WM_GETMINMAXINFO: UINT = 0x0024;
const WM_DPICHANGED: UINT = 0x02E0;
const WM_NULL: UINT = 0x0000;
const WM_CLOSE: UINT = 0x0010;
const WM_ENDSESSION: UINT = 0x0016;
const WM_TIMER: UINT = 0x0113;
const WM_LBUTTONUP: UINT = 0x0202;
const WM_RBUTTONUP: UINT = 0x0205;
const SIZE_MINIMIZED: WPARAM = 1;
const WM_APP_WEBVIEW_FALLBACK: UINT = 0x8001;
/// Something happened to the small icon beside the clock.
const WM_APP_TRAY: UINT = 0x8002;
/// NEXUS was started again: the window comes back.
const WM_APP_REVEAL: UINT = 0x8003;
/// The page changed its colours.
const WM_APP_COLOURS: UINT = 0x8004;
const WM_APP_ZOOM: UINT = 0x8005;
/// How far the work is, for the button in the taskbar.
const WM_APP_WORK: UINT = 0x8006;
/// The program that draws the page has died.
const WM_APP_PAGE_LOST: UINT = 0x8007;
/// The page could not be opened: once more, started in the other way.
const WM_APP_OPEN_AGAIN: UINT = 0x8008;
/// New keys that open NEXUS from any program: what is held with them, and the key. Answers 1 when they are ours.
const WM_APP_KEYS: UINT = 0x8009;
/// Something fills the screen of this window, or does not any more.
const WM_APP_COVERED: UINT = 0x800A;
/// One line of Windows from the icon beside the clock: a `Box<(String, String)>`.
const WM_APP_TELL: UINT = 0x800B;
const WM_APP_QUIT: UINT = 0x800C;
/// The page shows something whole (a channel, a count), or stops.
const WM_APP_FULL: UINT = 0x800D;
/// Asked by a second start: the port of this one.
const WM_APP_PORT: UINT = 0x800E;
const WM_SETFOCUS: UINT = 0x0007;
const TIMER_STILL_NEEDED: usize = 1;
/// Out of sight for a while: the page gives its memory back.
const TIMER_REST: usize = 2;
/// The icon that came only to say something goes away again.
const TIMER_TOLD: usize = 3;

const GWLP_USERDATA: i32 = -21;
const GWL_STYLE: i32 = -16;
const IMAGE_ICON: UINT = 1;
const LR_DEFAULTSIZE: UINT = 0x0000_0040;
const LR_SHARED: UINT = 0x0000_8000;
const IDC_ARROW: LPCWSTR = 32512usize as LPCWSTR;

const SM_CXICON: i32 = 11;
const SM_CYICON: i32 = 12;
const SM_CXSMICON: i32 = 49;
const SM_CYSMICON: i32 = 50;

const SWP_NOSIZE: UINT = 0x0001;
const SWP_NOMOVE: UINT = 0x0002;
const SWP_NOZORDER: UINT = 0x0004;
const SWP_NOACTIVATE: UINT = 0x0010;
const SWP_FRAMECHANGED: UINT = 0x0020;
const SWP_NOOWNERZORDER: UINT = 0x0200;

const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: isize = -4;
const DWMWA_USE_IMMERSIVE_DARK_MODE: DWORD = 20;
const DWMWA_WINDOW_CORNER_PREFERENCE: DWORD = 33;
const DWMWA_CAPTION_COLOR: DWORD = 35;
const DWMWA_TEXT_COLOR: DWORD = 36;
const DWMWCP_SQUARE: i32 = 1;
const DWMWCP_ROUND: i32 = 2;

const WINDOW_CLASS_NAME: &str = "NEXUS_NATIVE_DESKTOP_WINDOW_CLASS";
const WINDOW_TITLE: &str = "NEXUS \u{2014} Ultimate PC Toolbox";
const APP_USER_MODEL_ID: &str = "com.nexus.toolbox";

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct GUID {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

impl GUID {
    const fn from_u128(v: u128) -> Self {
        Self {
            data1: (v >> 96) as u32,
            data2: (v >> 80) as u16,
            data3: (v >> 64) as u16,
            data4: [
                (v >> 56) as u8,
                (v >> 48) as u8,
                (v >> 40) as u8,
                (v >> 32) as u8,
                (v >> 24) as u8,
                (v >> 16) as u8,
                (v >> 8) as u8,
                v as u8,
            ],
        }
    }
}

const IID_IUNKNOWN: GUID = GUID::from_u128(0x00000000_0000_0000_c000_000000000046);
const IID_CONTROLLER2: GUID = GUID::from_u128(0xc979903e_d4ca_4228_92eb_47ee3fa96eab);
const IID_ENV_COMPLETED: GUID = GUID::from_u128(0x4e8a3389_c9d8_4bd2_b6b5_124fee6cc14d);
const IID_CTRL_COMPLETED: GUID = GUID::from_u128(0x6c4819f3_c9b7_4260_8127_c9f5bde7f68c);
const IID_NAV_STARTING: GUID = GUID::from_u128(0x9adbe429_f36d_432b_9ddc_f8881fbd76e3);
const IID_PROCESS_FAILED: GUID = GUID::from_u128(0x79e0aea4_990b_42d9_aa1d_0fcc2e5bc7f1);
const IID_ENV_OPTIONS: GUID = GUID::from_u128(0x2fde08a8_1e9a_4766_8c05_95a9ceb9d1c5);
const IID_WEBVIEW2_19: GUID = GUID::from_u128(0x6921f954_79b0_437f_a997_c85811897c68);
const IID_NEW_WINDOW_REQ: GUID = GUID::from_u128(0xd4c185fe_c81c_4989_97af_2d3fa7ab5651);
const IID_FULL_CHANGED: GUID = GUID::from_u128(0xe45d98b1_afef_45be_8baf_6c7728867f73);

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct RECT {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

/// What Windows tells of a screen: all of it, and what the taskbar leaves.
#[repr(C)]
#[derive(Default)]
struct MONITORINFO {
    size: DWORD,
    all: RECT,
    work: RECT,
    flags: DWORD,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct POINT {
    x: i32,
    y: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct MINMAXINFO {
    pt_reserved: POINT,
    pt_max_size: POINT,
    pt_max_position: POINT,
    pt_min_track_size: POINT,
    pt_max_track_size: POINT,
}

#[repr(C)]
struct MSG {
    hwnd: HWND,
    message: UINT,
    w_param: WPARAM,
    l_param: LPARAM,
    time: DWORD,
    pt: POINT,
}

#[repr(C)]
struct WNDCLASSEXW {
    cb_size: UINT,
    style: UINT,
    lpfn_wnd_proc: unsafe extern "system" fn(HWND, UINT, WPARAM, LPARAM) -> LRESULT,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: HINSTANCE,
    h_icon: HICON,
    h_cursor: HCURSOR,
    hbr_background: HBRUSH,
    lpsz_menu_name: LPCWSTR,
    lpsz_class_name: LPCWSTR,
    h_icon_sm: HICON,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct COREWEBVIEW2_COLOR {
    a: u8,
    r: u8,
    g: u8,
    b: u8,
}

// --- Minimal COM Vtables matching webview2-com-sys 0.39.1 exact layout ---

#[repr(C)]
struct IUnknownVtbl {
    query_interface:
        unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
}

#[repr(C)]
struct ICoreWebView2EnvironmentVtbl {
    base: IUnknownVtbl,
    create_core_webview2_controller:
        unsafe extern "system" fn(*mut c_void, HWND, *mut c_void) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2ControllerVtbl {
    base: IUnknownVtbl,
    is_visible: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_visible: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    bounds: unsafe extern "system" fn(*mut c_void, *mut RECT) -> HRESULT,
    set_bounds: unsafe extern "system" fn(*mut c_void, RECT) -> HRESULT,
    zoom_factor: unsafe extern "system" fn(*mut c_void, *mut f64) -> HRESULT,
    set_zoom_factor: unsafe extern "system" fn(*mut c_void, f64) -> HRESULT,
    add_zoom_factor_changed:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_zoom_factor_changed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    set_bounds_and_zoom_factor: unsafe extern "system" fn(*mut c_void, RECT, f64) -> HRESULT,
    move_focus: unsafe extern "system" fn(*mut c_void, i32) -> HRESULT,
    add_move_focus_requested:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_move_focus_requested: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_got_focus: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_got_focus: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_lost_focus: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_lost_focus: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_accelerator_key_pressed:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_accelerator_key_pressed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    parent_window: unsafe extern "system" fn(*mut c_void, *mut HWND) -> HRESULT,
    set_parent_window: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
    notify_parent_window_position_changed: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    close: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    core_webview2: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2Controller2Vtbl {
    base: ICoreWebView2ControllerVtbl,
    default_background_color:
        unsafe extern "system" fn(*mut c_void, *mut COREWEBVIEW2_COLOR) -> HRESULT,
    set_default_background_color:
        unsafe extern "system" fn(*mut c_void, COREWEBVIEW2_COLOR) -> HRESULT,
}

/// Only what we call of the newest page interface: 117 functions before it (counted in webview2-com-sys 0.38).
#[repr(C)]
struct ICoreWebView2_19Vtbl {
    base: IUnknownVtbl,
    _before: [usize; 117],
    set_memory_usage_target_level: unsafe extern "system" fn(*mut c_void, i32) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2ProcessFailedEventArgsVtbl {
    base: IUnknownVtbl,
    process_failed_kind: unsafe extern "system" fn(*mut c_void, *mut i32) -> HRESULT,
}

/// The buttons of the taskbar (shobjidl_core.h).
#[repr(C)]
struct ITaskbarList3Vtbl {
    base: IUnknownVtbl,
    init: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    _tabs: [usize; 4],
    mark_fullscreen_window: unsafe extern "system" fn(*mut c_void, HWND, BOOL) -> HRESULT,
    set_progress_value: unsafe extern "system" fn(*mut c_void, HWND, u64, u64) -> HRESULT,
    set_progress_state: unsafe extern "system" fn(*mut c_void, HWND, i32) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2Vtbl {
    base: IUnknownVtbl,
    settings: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT,
    source: unsafe extern "system" fn(*mut c_void, *mut LPWSTR) -> HRESULT,
    navigate: unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT,
    navigate_to_string: unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT,
    add_navigation_starting:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_navigation_starting: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_content_loading: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_content_loading: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_source_changed: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_source_changed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_history_changed: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_history_changed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_navigation_completed:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_navigation_completed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_frame_navigation_starting:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_frame_navigation_starting: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_frame_navigation_completed:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_frame_navigation_completed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_script_dialog_opening:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_script_dialog_opening: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_permission_requested:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_permission_requested: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_process_failed: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_process_failed: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    add_script_to_execute_on_document_created:
        unsafe extern "system" fn(*mut c_void, LPCWSTR, *mut c_void) -> HRESULT,
    remove_script_to_execute_on_document_created:
        unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT,
    execute_script: unsafe extern "system" fn(*mut c_void, LPCWSTR, *mut c_void) -> HRESULT,
    capture_preview:
        unsafe extern "system" fn(*mut c_void, i32, *mut c_void, *mut c_void) -> HRESULT,
    reload: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    post_web_message_as_json: unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT,
    post_web_message_as_string: unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT,
    add_web_message_received:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_web_message_received: unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    call_devtools_protocol_method:
        unsafe extern "system" fn(*mut c_void, LPCWSTR, LPCWSTR, *mut c_void) -> HRESULT,
    browser_process_id: unsafe extern "system" fn(*mut c_void, *mut u32) -> HRESULT,
    can_go_back: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    can_go_forward: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    go_back: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    go_forward: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    get_devtools_protocol_event_receiver:
        unsafe extern "system" fn(*mut c_void, LPCWSTR, *mut *mut c_void) -> HRESULT,
    stop: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    add_new_window_requested:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    /// remove_NewWindowRequested … OpenDevToolsWindow, in the order of webview2-com-sys 0.39.1.
    _between: [usize; 7],
    add_contains_full_screen_element_changed:
        unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> HRESULT,
    remove_contains_full_screen_element_changed:
        unsafe extern "system" fn(*mut c_void, i64) -> HRESULT,
    contains_full_screen_element: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2SettingsVtbl {
    base: IUnknownVtbl,
    is_script_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_script_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    is_web_message_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_web_message_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    are_default_script_dialogs_enabled:
        unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_are_default_script_dialogs_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    is_status_bar_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_status_bar_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    are_dev_tools_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_are_dev_tools_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    are_default_context_menus_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_are_default_context_menus_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    are_host_objects_allowed: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_are_host_objects_allowed: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    is_zoom_control_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_zoom_control_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    is_built_in_error_page_enabled: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_is_built_in_error_page_enabled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2NewWindowRequestedEventArgsVtbl {
    base: IUnknownVtbl,
    uri: unsafe extern "system" fn(*mut c_void, *mut LPWSTR) -> HRESULT,
    set_new_window: unsafe extern "system" fn(*mut c_void, *mut c_void) -> HRESULT,
    new_window: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT,
    set_handled: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
}

#[repr(C)]
struct ICoreWebView2NavigationStartingEventArgsVtbl {
    base: IUnknownVtbl,
    uri: unsafe extern "system" fn(*mut c_void, *mut LPWSTR) -> HRESULT,
    is_user_initiated: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    is_redirected: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    request_headers: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT,
    cancel: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_cancel: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct WINDOWPLACEMENT {
    length: UINT,
    flags: UINT,
    show_cmd: UINT,
    pt_min_position: POINT,
    pt_max_position: POINT,
    rc_normal_position: RECT,
}

#[repr(C)]
struct NOTIFYICONDATAW {
    cb_size: DWORD,
    hwnd: HWND,
    id: UINT,
    flags: UINT,
    callback_message: UINT,
    icon: HICON,
    tip: [u16; 128],
    state: DWORD,
    state_mask: DWORD,
    info: [u16; 256],
    version: UINT,
    info_title: [u16; 64],
    info_flags: DWORD,
    guid: GUID,
    balloon_icon: HICON,
}

#[repr(C)]
#[derive(Default)]
struct SYSTEM_POWER_STATUS {
    /// 0 on battery, 1 plugged in, 255 nobody knows
    ac_line: u8,
    battery_flag: u8,
    battery_percent: u8,
    system_flag: u8,
    battery_seconds: DWORD,
    battery_full_seconds: DWORD,
}

#[cfg(not(target_env = "gnu"))]
unsafe extern "system" {
    fn CreateCoreWebView2EnvironmentWithOptions(
        browser_executable_folder: LPCWSTR,
        user_data_folder: LPCWSTR,
        environment_options: *mut c_void,
        environment_created_handler: *mut c_void,
    ) -> HRESULT;
}

#[cfg(target_env = "gnu")]
type CreateEnvironment =
    unsafe extern "system" fn(LPCWSTR, LPCWSTR, *mut c_void, *mut c_void) -> HRESULT;

/// Microsoft's loader, from the folder of NEXUS or else from the copy inside
/// this program.
#[cfg(target_env = "gnu")]
fn loader(into: &Path) -> Option<CreateEnvironment> {
    unsafe extern "system" {
        fn LoadLibraryW(name: LPCWSTR) -> HINSTANCE;
        fn GetProcAddress(module: HINSTANCE, name: *const u8) -> *mut c_void;
    }
    const LOADER: &[u8] = include_bytes!("../vendor/x64/WebView2Loader.dll");
    let open = |path: &Path| unsafe {
        let module = LoadLibraryW(to_wide(&path.to_string_lossy()).as_ptr());
        if module.is_null() {
            return None;
        }
        let f = GetProcAddress(
            module,
            c"CreateCoreWebView2EnvironmentWithOptions".as_ptr().cast(),
        );
        (!f.is_null()).then(|| std::mem::transmute::<*mut c_void, CreateEnvironment>(f))
    };
    let beside = std::env::current_exe()
        .ok()
        .map(|e| e.with_file_name("WebView2Loader.dll"))
        .filter(|p| p.is_file());
    if let Some(f) = beside.and_then(|p| open(&p)) {
        return Some(f);
    }
    let own = into.join("WebView2Loader.dll");
    if std::fs::metadata(&own).map(|m| m.len()).unwrap_or(0) != LOADER.len() as u64 {
        std::fs::create_dir_all(into).ok()?;
        std::fs::write(&own, LOADER).ok()?;
    }
    open(&own)
}

unsafe extern "system" {
    fn GetWindowPlacement(h_wnd: HWND, placement: *mut WINDOWPLACEMENT) -> BOOL;
    fn SetWindowPlacement(h_wnd: HWND, placement: *const WINDOWPLACEMENT) -> BOOL;
    fn MonitorFromRect(rect: *const RECT, flags: DWORD) -> *mut c_void;
    fn MonitorFromWindow(h_wnd: HWND, flags: DWORD) -> *mut c_void;
    fn GetMonitorInfoW(monitor: *mut c_void, info: *mut MONITORINFO) -> BOOL;
    fn IsWindowVisible(h_wnd: HWND) -> BOOL;
    fn SetTimer(h_wnd: HWND, id: usize, every_ms: UINT, f: *mut c_void) -> usize;
    fn KillTimer(h_wnd: HWND, id: usize) -> BOOL;
    fn RegisterWindowMessageW(name: LPCWSTR) -> UINT;
    fn AllowSetForegroundWindow(process: DWORD) -> BOOL;
    fn GetCursorPos(point: *mut POINT) -> BOOL;
    fn CreatePopupMenu() -> HMENU;
    fn AppendMenuW(menu: HMENU, flags: UINT, id: usize, text: LPCWSTR) -> BOOL;
    fn SetMenuDefaultItem(menu: HMENU, item: UINT, by_position: UINT) -> BOOL;
    fn TrackPopupMenu(
        menu: HMENU,
        flags: UINT,
        x: i32,
        y: i32,
        reserved: i32,
        h_wnd: HWND,
        rect: *const RECT,
    ) -> BOOL;
    fn DestroyMenu(menu: HMENU) -> BOOL;
    fn Shell_NotifyIconW(message: DWORD, data: *const NOTIFYICONDATAW) -> BOOL;
    fn SHCreateItemFromParsingName(
        path: LPCWSTR,
        bind: *mut c_void,
        iid: *const GUID,
        out: *mut *mut c_void,
    ) -> HRESULT;
    fn CoCreateInstance(
        class: *const GUID,
        outer: *mut c_void,
        context: DWORD,
        iid: *const GUID,
        out: *mut *mut c_void,
    ) -> HRESULT;
    fn InvalidateRect(h_wnd: HWND, rect: *const RECT, erase: BOOL) -> BOOL;
    fn SetClassLongPtrW(h_wnd: HWND, index: i32, value: isize) -> usize;

    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: DWORD) -> HRESULT;
    fn CoUninitialize();
    fn CoTaskMemAlloc(bytes: usize) -> *mut c_void;
    fn CoTaskMemFree(pv: *mut c_void);
    fn GetSystemPowerStatus(status: *mut SYSTEM_POWER_STATUS) -> BOOL;

    fn SetCurrentProcessExplicitAppUserModelID(app_id: LPCWSTR) -> HRESULT;
    fn ShellExecuteW(
        hwnd: HWND,
        lp_operation: LPCWSTR,
        lp_file: LPCWSTR,
        lp_parameters: LPCWSTR,
        lp_directory: LPCWSTR,
        n_show_cmd: i32,
    ) -> isize;

    fn GetModuleHandleW(lp_module_name: LPCWSTR) -> HINSTANCE;
    fn SetProcessDpiAwarenessContext(value: isize) -> BOOL;
    fn GetDpiForSystem() -> UINT;
    fn GetDpiForWindow(hwnd: HWND) -> UINT;
    fn GetSystemMetrics(n_index: i32) -> i32;
    fn LoadCursorW(h_instance: HINSTANCE, lp_cursor_name: LPCWSTR) -> HCURSOR;
    fn LoadImageW(
        h_inst: HINSTANCE,
        name: LPCWSTR,
        type_: UINT,
        cx: i32,
        cy: i32,
        fu_load: UINT,
    ) -> *mut c_void;
    fn CreateSolidBrush(color: DWORD) -> HBRUSH;
    fn DeleteObject(object: *mut c_void) -> BOOL;
    fn RegisterClassExW(lpwcx: *const WNDCLASSEXW) -> u16;
    fn CreateWindowExW(
        dw_ex_style: DWORD,
        lp_class_name: LPCWSTR,
        lp_window_name: LPCWSTR,
        dw_style: DWORD,
        x: i32,
        y: i32,
        n_width: i32,
        n_height: i32,
        h_wnd_parent: HWND,
        h_menu: HMENU,
        h_instance: HINSTANCE,
        lp_param: *mut c_void,
    ) -> HWND;
    fn DestroyWindow(h_wnd: HWND) -> BOOL;
    fn ShowWindow(h_wnd: HWND, n_cmd_show: i32) -> BOOL;
    fn UpdateWindow(h_wnd: HWND) -> BOOL;
    fn FindWindowW(lp_class_name: LPCWSTR, lp_window_name: LPCWSTR) -> HWND;
    fn IsIconic(h_wnd: HWND) -> BOOL;
    fn SetForegroundWindow(h_wnd: HWND) -> BOOL;
    fn GetClientRect(h_wnd: HWND, lp_rect: *mut RECT) -> BOOL;
    fn SetWindowPos(
        h_wnd: HWND,
        h_wnd_insert_after: HWND,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        u_flags: UINT,
    ) -> BOOL;
    fn SetWindowLongPtrW(h_wnd: HWND, n_index: i32, dw_new_long: isize) -> isize;
    fn GetWindowLongPtrW(h_wnd: HWND, n_index: i32) -> isize;
    fn PostMessageW(h_wnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> BOOL;
    fn IsZoomed(h_wnd: HWND) -> BOOL;
    fn PostQuitMessage(n_exit_code: i32);
    fn DefWindowProcW(h_wnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    fn GetMessageW(
        lp_msg: *mut MSG,
        h_wnd: HWND,
        w_msg_filter_min: UINT,
        w_msg_filter_max: UINT,
    ) -> BOOL;
    fn TranslateMessage(lp_msg: *const MSG) -> BOOL;
    fn DispatchMessageW(lp_msg: *const MSG) -> LRESULT;
    fn MessageBoxW(h_wnd: HWND, text: LPCWSTR, caption: LPCWSTR, kind: UINT) -> i32;

    fn DwmSetWindowAttribute(
        hwnd: HWND,
        dw_attribute: DWORD,
        pv_attribute: *const c_void,
        cb_attribute: DWORD,
    ) -> HRESULT;
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// A plain message of the system, for when there is no window of NEXUS to say it in.
pub fn say(title: &str, text: &str) {
    const ICON_ERROR: UINT = 0x10;
    let (title, text) = (to_wide(title), to_wide(text));
    // SAFETY: both strings end with a zero and live until the box is closed.
    unsafe { MessageBoxW(null_mut(), text.as_ptr(), title.as_ptr(), ICON_ERROR) };
}

unsafe fn pwstr_to_string_and_free(ptr: LPWSTR) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let mut len = 0usize;
    while *ptr.add(len) != 0 {
        len += 1;
    }
    let slice = std::slice::from_raw_parts(ptr, len);
    let out = String::from_utf16_lossy(slice);
    CoTaskMemFree(ptr as *mut c_void);
    Some(out)
}

unsafe fn com_add_ref(obj: *mut c_void) {
    if !obj.is_null() {
        let vtbl = *(obj as *mut *const IUnknownVtbl);
        ((*vtbl).add_ref)(obj);
    }
}

unsafe fn com_release(obj: *mut c_void) {
    if !obj.is_null() {
        let vtbl = *(obj as *mut *const IUnknownVtbl);
        ((*vtbl).release)(obj);
    }
}

/// Opens an external HTTP/HTTPS URL using Windows ShellExecuteW("open"),
/// respecting the user's configured default browser (e.g., Firefox) rather than Edge.
pub fn open_url_in_default_browser(url: &str) {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return;
    }
    let op = to_wide("open");
    let target = to_wide(trimmed);
    unsafe {
        ShellExecuteW(
            null_mut(),
            op.as_ptr(),
            target.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        );
    }
}

/// Brings back the window of a NEXUS that already runs, also when it only
/// shows the small icon beside the clock.
pub fn focus_existing_nexus_window() -> bool {
    let cls = to_wide(WINDOW_CLASS_NAME);
    unsafe {
        let hwnd = FindWindowW(cls.as_ptr(), null());
        if hwnd.is_null() {
            return false;
        }
        // This program was just started by a click, so it may hand over the front.
        const ANY_PROCESS: DWORD = u32::MAX;
        AllowSetForegroundWindow(ANY_PROCESS);
        PostMessageW(hwnd, WM_APP_REVEAL, 0, 0) != 0
    }
}

/// The port of a NEXUS that has a window already: the usual one can belong to another program.
pub fn port_of_running() -> Option<u16> {
    let cls = to_wide(WINDOW_CLASS_NAME);
    let hwnd = unsafe { FindWindowW(cls.as_ptr(), null()) };
    (!hwnd.is_null())
        .then(|| around::ask(hwnd, WM_APP_PORT, 0, 0))
        .flatten()
        .and_then(|port| u16::try_from(port).ok())
        .filter(|port| *port != 0)
}

// ============================================================================
// What the window keeps between two starts
// ============================================================================

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(default)]
pub struct Kept {
    /// left, top, right, bottom
    place: Option<[i32; 4]>,
    maximized: bool,
    dark: bool,
    /// 0xRRGGBB
    bar: u32,
    text: u32,
    /// Percent.
    zoom: u32,
}

impl Default for Kept {
    fn default() -> Self {
        Self {
            place: None,
            maximized: false,
            dark: true,
            bar: 0x050B1A,
            text: 0xF8FAFC,
            zoom: 100,
        }
    }
}

impl Kept {
    fn read(file: &Path) -> Self {
        std::fs::read(file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }
    fn write(&self, file: &Path) {
        if let Ok(text) = serde_json::to_vec(self) {
            let _ = std::fs::write(file, text);
        }
    }
}

/// Windows writes colours the other way round.
fn colorref(rgb: u32) -> DWORD {
    (rgb & 0xFF) << 16 | (rgb & 0xFF00) | rgb >> 16 & 0xFF
}

unsafe fn colour_title_bar(hwnd: HWND, kept: &Kept) {
    let dark = i32::from(kept.dark);
    let (bar, text) = (colorref(kept.bar), colorref(kept.text));
    DwmSetWindowAttribute(
        hwnd,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
        (&dark as *const i32).cast(),
        4,
    );
    DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, (&bar as *const DWORD).cast(), 4);
    DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR, (&text as *const DWORD).cast(), 4);
}

// ============================================================================
// What the page may ask the window
// ============================================================================

static WINDOW: AtomicIsize = AtomicIsize::new(0);
static OUT_OF_SIGHT: AtomicBool = AtomicBool::new(false);
static ZOOM: AtomicU32 = AtomicU32::new(100);

fn window() -> Option<HWND> {
    Some(WINDOW.load(Ordering::SeqCst))
        .filter(|h| *h != 0)
        .map(|h| h as HWND)
}

/// Minimised, or only the icon beside the clock.
pub fn out_of_sight() -> bool {
    OUT_OF_SIGHT.load(Ordering::Relaxed)
}

/// The size of everything in percent, when there is a window of our own.
pub fn zoom() -> Option<u32> {
    window().map(|_| ZOOM.load(Ordering::Relaxed))
}

pub fn set_zoom(percent: u32) {
    if let Some(hwnd) = window() {
        unsafe { PostMessageW(hwnd, WM_APP_ZOOM, percent as WPARAM, 0) };
    }
}

/// The three round buttons of the Apple Classic theme: close, minimize, and zoom (which
/// fills the screen, or gives the window its size back). Close goes the usual way, so
/// "Keep running when I close the window" still holds.
pub fn act(what: &str) {
    const WM_SYSCOMMAND: UINT = 0x0112;
    const SC_CLOSE: WPARAM = 0xF060;
    const SC_MINIMIZE: WPARAM = 0xF020;
    const SC_MAXIMIZE: WPARAM = 0xF030;
    const SC_RESTORE: WPARAM = 0xF120;
    if let Some(hwnd) = window() {
        let cmd = match what {
            "close" => SC_CLOSE,
            "minimize" => SC_MINIMIZE,
            "zoom" if unsafe { IsZoomed(hwnd) } != 0 => SC_RESTORE,
            "zoom" => SC_MAXIMIZE,
            _ => return,
        };
        unsafe { PostMessageW(hwnd, WM_SYSCOMMAND, cmd, 0) };
    }
}

/// Hears what happens at the window: `called` (the keys were pressed; with whether it was in front) and the files another NEXUS
/// was given.
pub enum Heard {
    Called { front: bool },
    Files(Vec<PathBuf>),
}
static HEARS: std::sync::OnceLock<Box<dyn Fn(Heard) + Send + Sync>> = std::sync::OnceLock::new();
pub fn on_heard(f: impl Fn(Heard) + Send + Sync + 'static) {
    let _ = HEARS.set(Box::new(f));
}

/// The number of the window, for who only compares it.
pub fn handle() -> isize {
    WINDOW.load(Ordering::SeqCst)
}

/// The keys that open NEXUS from any program. `None`: there is no window yet. `Some(false)`: another program has them.
pub fn set_keys(keys: Option<nexus_core::hotkey::Keys>) -> Option<bool> {
    let k = keys.map_or(0, |k| (k.with as usize) << 16 | k.key as usize);
    around::ask(window()?, WM_APP_KEYS, k, 0).map(|a| a == 1)
}

/// While something fills the screen of this window it draws nothing.
pub fn covered(on: bool) {
    static LAST: AtomicBool = AtomicBool::new(false);
    if let Some(hwnd) = window() {
        if LAST.swap(on, Ordering::Relaxed) != on {
            unsafe { PostMessageW(hwnd, WM_APP_COVERED, usize::from(on), 0) };
        }
    }
}

/// A message of Windows, also over other programs.
pub fn tell(title: &str, text: &str) {
    if let Some(hwnd) = window() {
        let said = Box::into_raw(Box::new((title.to_string(), text.to_string())));
        if unsafe { PostMessageW(hwnd, WM_APP_TELL, 0, said as LPARAM) } == 0 {
            drop(unsafe { Box::from_raw(said) });
        }
    }
}

/// Closes for good, whatever is set for the cross.
pub fn quit() -> bool {
    window().is_some_and(|hwnd| unsafe { PostMessageW(hwnd, WM_APP_QUIT, 0, 0) } != 0)
}

/// Hands files to a NEXUS that already runs.
pub fn hand_files(paths: &[PathBuf]) -> bool {
    let cls = to_wide(WINDOW_CLASS_NAME);
    let hwnd = unsafe { FindWindowW(cls.as_ptr(), null()) };
    !hwnd.is_null() && around::hand_over(hwnd, paths)
}

/// What the button in the taskbar shows.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Work {
    None,
    /// Something runs and nothing measures it.
    Going,
    /// Thousandths.
    Share(u16),
    Paused(u16),
}

static LAST_WORK: AtomicU32 = AtomicU32::new(0);

pub fn show_work(work: Work) {
    const NOTHING: u32 = 0;
    const MOVING: u32 = 1;
    const NORMAL: u32 = 2;
    const PAUSED: u32 = 8;
    let said = match work {
        Work::None => NOTHING,
        Work::Going => MOVING,
        Work::Share(k) => NORMAL | u32::from(k.min(1000)) << 8,
        Work::Paused(k) => PAUSED | u32::from(k.min(1000)) << 8,
    };
    let Some(hwnd) = window() else { return };
    if LAST_WORK.swap(said, Ordering::Relaxed) != said {
        unsafe { PostMessageW(hwnd, WM_APP_WORK, said as WPARAM, 0) };
    }
}

/// Gives the title bar the colours of the page.
pub fn set_colours(dark: bool, bar: u32, text: u32) {
    if let Some(hwnd) = window() {
        unsafe {
            PostMessageW(
                hwnd,
                WM_APP_COLOURS,
                (bar as usize) | usize::from(dark) << 24,
                text as LPARAM,
            )
        };
    }
}

/// The folder window of Windows. Blocks until it is closed; `None` when the
/// person changed their mind.
pub fn pick_folder(title: &str, start: &str) -> Result<Option<String>, String> {
    const CLASS: GUID = GUID::from_u128(0xDC1C5A9C_E88A_4DDE_A5A1_60F82A20AEF7);
    const DIALOG: GUID = GUID::from_u128(0xD57C7288_D4AD_4768_BE02_9D969532D960);
    const ITEM: GUID = GUID::from_u128(0x43826D1E_E718_42EE_BC55_A1E261C37BFE);
    const IN_PROCESS: DWORD = 1;
    const FOLDERS_ON_DISK: DWORD = 0x20 | 0x40 | 0x800 | 0x8;
    const FILE_SYSTEM_PATH: u32 = 0x8005_8000;
    const CHANGED_MIND: HRESULT = 0x8007_04C7u32 as i32;
    // Places in the list of functions, in the order of the Windows header.
    const SHOW: usize = 3;
    const SET_OPTIONS: usize = 9;
    const SET_FOLDER: usize = 12;
    const SET_TITLE: usize = 17;
    const GET_RESULT: usize = 20;
    const ITEM_NAME: usize = 5;
    unsafe fn f(object: *mut c_void, at: usize) -> *const c_void {
        *(*(object as *const *const *const c_void)).add(at)
    }
    type One = unsafe extern "system" fn(*mut c_void, *mut c_void) -> HRESULT;
    unsafe {
        let started = CoInitializeEx(null_mut(), COINIT_APARTMENTTHREADED) >= 0;
        let mut dialog: *mut c_void = null_mut();
        let hr = CoCreateInstance(&CLASS, null_mut(), IN_PROCESS, &DIALOG, &mut dialog);
        let answer = if hr < 0 || dialog.is_null() {
            Err(format!(
                "Windows could not open the folder window (0x{:08X}).",
                hr as u32
            ))
        } else {
            let options: unsafe extern "system" fn(*mut c_void, DWORD) -> HRESULT =
                std::mem::transmute(f(dialog, SET_OPTIONS));
            options(dialog, FOLDERS_ON_DISK);
            let name: One = std::mem::transmute(f(dialog, SET_TITLE));
            name(dialog, to_wide(title).as_ptr() as *mut c_void);
            let mut here: *mut c_void = null_mut();
            if Path::new(start).is_dir()
                && SHCreateItemFromParsingName(
                    to_wide(start).as_ptr(),
                    null_mut(),
                    &ITEM,
                    &mut here,
                ) >= 0
            {
                let folder: One = std::mem::transmute(f(dialog, SET_FOLDER));
                folder(dialog, here);
                com_release(here);
            }
            let show: One = std::mem::transmute(f(dialog, SHOW));
            let shown = show(dialog, window().unwrap_or(null_mut()));
            if shown == CHANGED_MIND {
                Ok(None)
            } else if shown < 0 {
                Err(format!(
                    "Windows closed the folder window (0x{:08X}).",
                    shown as u32
                ))
            } else {
                let mut item: *mut c_void = null_mut();
                let result: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT =
                    std::mem::transmute(f(dialog, GET_RESULT));
                if result(dialog, &mut item) < 0 || item.is_null() {
                    Ok(None)
                } else {
                    let mut path: LPWSTR = null_mut();
                    let of: unsafe extern "system" fn(*mut c_void, u32, *mut LPWSTR) -> HRESULT =
                        std::mem::transmute(f(item, ITEM_NAME));
                    let named = of(item, FILE_SYSTEM_PATH, &mut path);
                    com_release(item);
                    if named < 0 {
                        Err("This place has no path on a drive.".into())
                    } else {
                        Ok(pwstr_to_string_and_free(path))
                    }
                }
            }
        };
        com_release(dialog);
        if started {
            CoUninitialize();
        }
        answer
    }
}

/// Whether NEXUS goes on when its window is closed.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Stay {
    /// The person wants it to wait beside the clock.
    Always,
    /// Something is still being downloaded or converted.
    Working,
    No,
}

unsafe fn screen(monitor: *mut c_void) -> Option<MONITORINFO> {
    let mut info = MONITORINFO {
        size: core::mem::size_of::<MONITORINFO>() as DWORD,
        ..Default::default()
    };
    (!monitor.is_null() && GetMonitorInfoW(monitor, &mut info) != 0).then_some(info)
}

/// The screen that shows most of the window.
unsafe fn screen_of(hwnd: HWND) -> Option<MONITORINFO> {
    const NEAREST: DWORD = 2;
    screen(MonitorFromWindow(hwnd, NEAREST))
}

struct WindowShellState {
    hwnd: HWND,
    kept: Kept,
    kept_file: PathBuf,
    stays: Box<dyn Fn() -> Stay>,
    icon: HICON,
    in_tray: bool,
    /// The icon is there for a message, not because the window is away.
    only_to_tell: bool,
    told: bool,
    quitting: bool,
    /// Sent by Windows when the bar with the icons was built anew.
    bar_is_new: UINT,
    ui_url: Vec<u16>,
    ui_url_str: String,
    local_port: u16,
    controller: *mut c_void,
    webview: *mut c_void,
    fallback_triggered: bool,
    /// Where WebView2 keeps its things.
    profile: Vec<u16>,
    /// What the page was last told; Windows sends WM_SIZE for every pixel of a resize.
    shown: Option<bool>,
    resting: bool,
    taskbar: *mut c_void,
    /// When the page last died, and how many times shortly one after the other.
    lost: (Option<std::time::Instant>, u32),
    /// The page is drawn by the fast graphics card.
    fast: bool,
    /// Opening it failed once, and it was tried in the other way.
    second_try: bool,
    /// How the window was (its frame and its place) before it took the whole screen.
    before_full: Option<(isize, WINDOWPLACEMENT)>,
}

impl WindowShellState {
    /// Memory the page may keep: all it likes, or as little as it can. Its clocks and reminders go on either way
    /// (that is why it is not put to sleep with TrySuspend).
    unsafe fn rest(&mut self, on: bool) {
        if self.webview.is_null() || self.resting == on {
            return;
        }
        let unk = *(self.webview as *mut *const IUnknownVtbl);
        let mut newest: *mut c_void = null_mut();
        // A WebView2 from before 2023 does not have it: then nothing changes.
        if ((*unk).query_interface)(self.webview, &IID_WEBVIEW2_19, &mut newest) >= 0
            && !newest.is_null()
        {
            let vtbl = *(newest as *mut *const ICoreWebView2_19Vtbl);
            let _ = ((*vtbl).set_memory_usage_target_level)(newest, i32::from(on));
            com_release(newest);
        }
        self.resting = on;
    }

    /// Asks Windows for a WebView2; the page comes into the window when it answers.
    unsafe fn open_page(&mut self) -> HRESULT {
        let options: *mut c_void = if self.fast {
            Box::into_raw(Box::new(EnvOptions {
                vtbl: &ENV_OPTIONS_VTBL,
                refs: AtomicU32::new(1),
                arguments: to_wide(FAST_CARD),
            })) as *mut c_void
        } else {
            null_mut()
        };
        let env_handler = Box::into_raw(Box::new(EnvCompletedHandler {
            vtbl: &ENV_COMPLETED_VTBL,
            refs: AtomicU32::new(1),
            state_ptr: self,
        }));
        #[cfg(target_env = "gnu")]
        let hr = match loader(Path::new(&String::from_utf16_lossy(
            &self.profile[..self.profile.len() - 1],
        ))) {
            Some(create) => create(
                null(),
                self.profile.as_ptr(),
                options,
                env_handler as *mut c_void,
            ),
            None => E_POINTER,
        };
        #[cfg(not(target_env = "gnu"))]
        let hr = CreateCoreWebView2EnvironmentWithOptions(
            null(),
            self.profile.as_ptr(),
            options,
            env_handler as *mut c_void,
        );
        env_release(env_handler as *mut c_void);
        com_release(options);
        hr
    }

    /// It did not open. The browser of a NEXUS that is still closing may have been started in the other way, and
    /// two ways cannot share one folder (ERROR_INVALID_STATE); or this computer does not take the fast card. The
    /// other way is tried once, then NEXUS goes on in the browser of the user.
    unsafe fn open_again(&mut self) {
        if !self.second_try {
            self.second_try = true;
            self.fast = !self.fast;
            self.shutdown_webview();
            if self.open_page() >= 0 {
                return;
            }
        }
        PostMessageW(self.hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
    }

    /// The taskbar, asked for the first time it is needed.
    unsafe fn taskbar(&mut self) -> Option<&'static ITaskbarList3Vtbl> {
        const CLASS: GUID = GUID::from_u128(0x56fdf344_fd6d_11d0_958a_006097c9a090);
        const LIST: GUID = GUID::from_u128(0xea1afb91_9e28_4b86_90e9_9e9f8a5eefaf);
        const IN_PROCESS: DWORD = 1;
        if self.taskbar.is_null() {
            let mut list: *mut c_void = null_mut();
            if CoCreateInstance(&CLASS, null_mut(), IN_PROCESS, &LIST, &mut list) < 0
                || list.is_null()
            {
                return None;
            }
            let vtbl = *(list as *mut *const ITaskbarList3Vtbl);
            if ((*vtbl).init)(list) < 0 {
                com_release(list);
                return None;
            }
            self.taskbar = list;
        }
        Some(&**(self.taskbar as *mut *const ITaskbarList3Vtbl))
    }

    /// What the page shows whole gets the whole screen: by itself WebView2 only fills the window, and the title and the
    /// taskbar stayed. Then the window is again as it was, also when it was maximised.
    unsafe fn whole_screen(&mut self, on: bool) {
        if on == self.before_full.is_some() {
            return;
        }
        let corners = if on { DWMWCP_SQUARE } else { DWMWCP_ROUND };
        if on {
            let mut was = WINDOWPLACEMENT {
                length: core::mem::size_of::<WINDOWPLACEMENT>() as UINT,
                ..Default::default()
            };
            let Some(MONITORINFO { all, .. }) = screen_of(self.hwnd) else {
                return;
            };
            if GetWindowPlacement(self.hwnd, &mut was) == 0 {
                return;
            }
            let frame = GetWindowLongPtrW(self.hwnd, GWL_STYLE);
            self.before_full = Some((frame, was));
            let bare = frame & !((WS_OVERLAPPEDWINDOW | WS_MAXIMIZE) as isize);
            SetWindowLongPtrW(self.hwnd, GWL_STYLE, bare);
            SetWindowPos(
                self.hwnd,
                null_mut(),
                all.left,
                all.top,
                all.right - all.left,
                all.bottom - all.top,
                SWP_NOOWNERZORDER | SWP_FRAMECHANGED,
            );
        } else if let Some((frame, was)) = self.before_full.take() {
            // Without the sign of "maximised": the place below puts it back, and does nothing for a window that has it already.
            SetWindowLongPtrW(self.hwnd, GWL_STYLE, frame & !(WS_MAXIMIZE as isize));
            SetWindowPlacement(self.hwnd, &was);
            SetWindowPos(
                self.hwnd,
                null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED,
            );
        }
        DwmSetWindowAttribute(
            self.hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corners as *const i32).cast(),
            4,
        );
        if let Some(bar) = self.taskbar() {
            let _ = (bar.mark_fullscreen_window)(self.taskbar, self.hwnd, i32::from(on));
        }
    }

    /// The bar that fills in the button of the taskbar.
    unsafe fn show_work(&mut self, said: u32) {
        let Some(vtbl) = self.taskbar() else { return };
        let (state, share) = (said & 0xFF, u64::from(said >> 8));
        let _ = (vtbl.set_progress_state)(self.taskbar, self.hwnd, state as i32);
        if state > 1 {
            let _ = (vtbl.set_progress_value)(self.taskbar, self.hwnd, share, 1000);
        }
    }

    /// The page has died: it is opened again. Three times in a minute means that it cannot live here: then NEXUS
    /// goes on in the browser instead of showing an empty window.
    unsafe fn page_lost(&mut self, whole: bool) {
        self.whole_screen(false);
        let now = std::time::Instant::now();
        let soon = self
            .lost
            .0
            .is_some_and(|t| now.duration_since(t).as_secs() < 60);
        self.lost = (Some(now), if soon { self.lost.1 + 1 } else { 1 });
        if self.lost.1 > 3 {
            PostMessageW(self.hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
            return;
        }
        self.resting = false;
        self.shown = None;
        if whole {
            // Twice in a minute: the next one starts as Windows would start it.
            self.fast &= self.lost.1 < 2;
            self.second_try = false;
            self.shutdown_webview();
            if self.open_page() < 0 {
                PostMessageW(self.hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
            }
        } else if !self.webview.is_null() {
            let vtbl = *(self.webview as *mut *const ICoreWebView2Vtbl);
            let _ = ((*vtbl).reload)(self.webview);
        }
    }

    unsafe fn remember_place(&mut self) {
        let mut p = WINDOWPLACEMENT {
            length: core::mem::size_of::<WINDOWPLACEMENT>() as UINT,
            ..Default::default()
        };
        let there = GetWindowPlacement(self.hwnd, &mut p) != 0;
        // Closed while it filled the screen: the place it had before that.
        if let Some((_, was)) = self.before_full {
            p = was;
        }
        if there {
            let r = p.rc_normal_position;
            self.kept.place = Some([r.left, r.top, r.right, r.bottom]);
            const WAS_MAXIMIZED: UINT = 0x2;
            self.kept.maximized = p.show_cmd == SW_SHOWMAXIMIZED as UINT
                || (p.show_cmd == 2 && p.flags & WAS_MAXIMIZED != 0);
            self.kept.write(&self.kept_file);
        }
    }

    /// A page nobody sees draws nothing: no animation, no readings.
    unsafe fn show_page(&mut self, visible: bool) {
        OUT_OF_SIGHT.store(!visible, Ordering::Relaxed);
        if self.controller.is_null() || self.shown == Some(visible) {
            return;
        }
        self.shown = Some(visible);
        if visible {
            KillTimer(self.hwnd, TIMER_REST);
            self.rest(false);
        } else {
            // Not at once: who minimises for a moment finds everything as it was.
            SetTimer(self.hwnd, TIMER_REST, 20_000, null_mut());
        }
        if !self.controller.is_null() {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            ((*vtbl).set_is_visible)(self.controller, i32::from(visible));
        }
    }

    /// The keyboard goes to the page, where it was the last time.
    unsafe fn focus_page(&self) {
        const AS_IT_WAS: i32 = 0;
        if !self.controller.is_null() {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            let _ = ((*vtbl).move_focus)(self.controller, AS_IT_WAS);
        }
    }

    unsafe fn apply_zoom(&self) {
        ZOOM.store(self.kept.zoom, Ordering::Relaxed);
        if !self.controller.is_null() {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            ((*vtbl).set_zoom_factor)(self.controller, f64::from(self.kept.zoom) / 100.0);
        }
    }

    /// The icon beside the clock. `say` is shown once as a message from it.
    unsafe fn tray(&mut self, on: bool, say: Option<(&str, &str)>) {
        const ADD: DWORD = 0;
        const MODIFY: DWORD = 1;
        const DELETE: DWORD = 2;
        const MESSAGE: UINT = 0x1;
        const ICON: UINT = 0x2;
        const TIP: UINT = 0x4;
        const INFO: UINT = 0x10;
        const USE_OUR_ICON: DWORD = 0x4;
        let mut d: NOTIFYICONDATAW = core::mem::zeroed();
        d.cb_size = core::mem::size_of::<NOTIFYICONDATAW>() as DWORD;
        d.hwnd = self.hwnd;
        d.id = 1;
        if !on {
            Shell_NotifyIconW(DELETE, &d);
            self.in_tray = false;
            return;
        }
        let put = |into: &mut [u16], text: &str| {
            let last = into.len() - 1;
            for (slot, c) in into[..last].iter_mut().zip(text.encode_utf16()) {
                *slot = c;
            }
        };
        d.flags = MESSAGE | ICON | TIP;
        d.callback_message = WM_APP_TRAY;
        d.icon = self.icon;
        put(&mut d.tip, "NEXUS");
        if let Some((title, text)) = say {
            d.flags |= INFO;
            d.info_flags = USE_OUR_ICON;
            d.balloon_icon = self.icon;
            put(&mut d.info_title, title);
            put(&mut d.info, text);
        }
        Shell_NotifyIconW(if self.in_tray { MODIFY } else { ADD }, &d);
        self.in_tray = true;
    }

    /// Closing the window while there is a reason to stay.
    unsafe fn step_back(&mut self, why: Stay) {
        ShowWindow(self.hwnd, SW_HIDE);
        self.show_page(false);
        let say = match why {
            Stay::Working => Some((
                "NEXUS finishes its work",
                "It closes by itself when everything is done.",
            )),
            _ if !self.told => Some((
                "NEXUS stays here",
                "Click the icon to open it again. The right button quits it.",
            )),
            _ => None,
        };
        self.told = true;
        self.tray(true, say);
        SetTimer(self.hwnd, TIMER_STILL_NEEDED, 2500, null_mut());
    }

    unsafe fn come_back(&mut self) {
        KillTimer(self.hwnd, TIMER_STILL_NEEDED);
        KillTimer(self.hwnd, TIMER_TOLD);
        self.only_to_tell = false;
        if self.in_tray {
            self.tray(false, None);
        }
        ShowWindow(
            self.hwnd,
            if IsIconic(self.hwnd) != 0 {
                SW_RESTORE
            } else {
                SW_SHOW
            },
        );
        self.show_page(true);
        self.sync_bounds();
        SetForegroundWindow(self.hwnd);
    }

    unsafe fn tray_menu(&mut self) {
        const OPEN: usize = 1;
        const QUIT: usize = 2;
        const RETURN_CHOICE: UINT = 0x100;
        const RIGHT_BUTTON: UINT = 0x2;
        let menu = CreatePopupMenu();
        if menu.is_null() {
            return;
        }
        AppendMenuW(menu, 0, OPEN, to_wide("Open NEXUS").as_ptr());
        AppendMenuW(menu, 0, QUIT, to_wide("Quit NEXUS").as_ptr());
        SetMenuDefaultItem(menu, OPEN as UINT, 0);
        let mut at = POINT::default();
        GetCursorPos(&mut at);
        // Without this the menu stays open when somebody clicks elsewhere.
        SetForegroundWindow(self.hwnd);
        let choice = TrackPopupMenu(
            menu,
            RETURN_CHOICE | RIGHT_BUTTON,
            at.x,
            at.y,
            0,
            self.hwnd,
            null(),
        );
        PostMessageW(self.hwnd, WM_NULL, 0, 0);
        DestroyMenu(menu);
        match choice as usize {
            OPEN => self.come_back(),
            QUIT => {
                self.remember_place();
                self.quitting = true;
                DestroyWindow(self.hwnd);
            }
            _ => {}
        }
    }

    unsafe fn sync_bounds(&self) {
        if self.controller.is_null() || self.hwnd.is_null() {
            return;
        }
        let mut rc = RECT::default();
        // A minimised window has no inside: told so, the page would be laid out for nothing at all, and again when it comes back.
        if GetClientRect(self.hwnd, &mut rc) != 0 && rc.right > 0 && rc.bottom > 0 {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            let _ = ((*vtbl).set_bounds)(self.controller, rc);
        }
    }

    unsafe fn notify_moved(&self) {
        if !self.controller.is_null() {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            let _ = ((*vtbl).notify_parent_window_position_changed)(self.controller);
        }
    }

    unsafe fn shutdown_webview(&mut self) {
        if !self.webview.is_null() {
            com_release(self.webview);
            self.webview = null_mut();
        }
        if !self.controller.is_null() {
            let vtbl = *(self.controller as *mut *const ICoreWebView2ControllerVtbl);
            let _ = ((*vtbl).close)(self.controller);
            com_release(self.controller);
            self.controller = null_mut();
        }
    }
}

// ============================================================================
// How the browser inside the window is started
// ============================================================================

/// The whole page on the fast graphics card. On a laptop with two, Windows gives every browser to the small one, and
/// then nothing in NEXUS can follow a fast screen; what a page can ask for (`powerPreference`) does not move the rest
/// of the window. Two names for the same wish: the older WebView2 and the newer. One it does not know is not read.
const FAST_CARD: &str = "--force_high_performance_gpu --force-high-performance-gpu";

/// On battery Windows chooses, as for every other program: the fast card would empty it.
fn plugged_in() -> bool {
    let mut now = SYSTEM_POWER_STATUS::default();
    // SAFETY: the struct is ours and has the layout of the system.
    unsafe { GetSystemPowerStatus(&mut now) == 0 || now.ac_line != 0 }
}

/// ICoreWebView2EnvironmentOptions, only read by WebView2.
#[repr(C)]
struct EnvOptions {
    vtbl: *const EnvOptionsVtbl,
    refs: AtomicU32,
    arguments: Vec<u16>,
}

type GetText = unsafe extern "system" fn(*mut c_void, *mut LPWSTR) -> HRESULT;
type SetText = unsafe extern "system" fn(*mut c_void, LPCWSTR) -> HRESULT;

#[repr(C)]
struct EnvOptionsVtbl {
    base: IUnknownVtbl,
    additional_browser_arguments: GetText,
    set_additional_browser_arguments: SetText,
    language: GetText,
    set_language: SetText,
    target_compatible_browser_version: GetText,
    set_target_compatible_browser_version: SetText,
    allow_single_sign_on: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
    set_allow_single_sign_on: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
}

static ENV_OPTIONS_VTBL: EnvOptionsVtbl = EnvOptionsVtbl {
    base: IUnknownVtbl {
        query_interface: options_qi,
        add_ref: options_add_ref,
        release: options_release,
    },
    additional_browser_arguments: options_arguments,
    set_additional_browser_arguments: options_keep_text,
    language: options_language,
    set_language: options_keep_text,
    target_compatible_browser_version: options_version,
    set_target_compatible_browser_version: options_keep_text,
    allow_single_sign_on: options_sign_on,
    set_allow_single_sign_on: options_keep_flag,
};

unsafe extern "system" fn options_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    // The newer kinds of options are asked for one by one: without them everything stays as Microsoft made it.
    if *riid == IID_IUNKNOWN || *riid == IID_ENV_OPTIONS {
        *ppv = this;
        options_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn options_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const EnvOptions);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn options_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const EnvOptions);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut EnvOptions));
    }
    prev - 1
}

/// A copy of `text` that whoever asked frees with CoTaskMemFree.
unsafe fn hand_over(text: &[u16], out: *mut LPWSTR) -> HRESULT {
    if out.is_null() {
        return E_POINTER;
    }
    let copy = CoTaskMemAlloc(core::mem::size_of_val(text)) as LPWSTR;
    if copy.is_null() {
        *out = null_mut();
        return E_OUTOFMEMORY;
    }
    core::ptr::copy_nonoverlapping(text.as_ptr(), copy, text.len());
    *out = copy;
    S_OK
}

unsafe extern "system" fn options_arguments(this: *mut c_void, out: *mut LPWSTR) -> HRESULT {
    hand_over(&(*(this as *const EnvOptions)).arguments, out)
}

/// None: that of Windows.
unsafe extern "system" fn options_language(_: *mut c_void, out: *mut LPWSTR) -> HRESULT {
    if out.is_null() {
        return E_POINTER;
    }
    *out = null_mut();
    S_OK
}

/// The oldest WebView2 that was ever given out: whatever is installed is new enough to be tried.
unsafe extern "system" fn options_version(_: *mut c_void, out: *mut LPWSTR) -> HRESULT {
    hand_over(&to_wide("86.0.616.0"), out)
}

unsafe extern "system" fn options_sign_on(_: *mut c_void, out: *mut BOOL) -> HRESULT {
    if out.is_null() {
        return E_POINTER;
    }
    *out = 0;
    S_OK
}

unsafe extern "system" fn options_keep_text(_: *mut c_void, _: LPCWSTR) -> HRESULT {
    S_OK
}

unsafe extern "system" fn options_keep_flag(_: *mut c_void, _: BOOL) -> HRESULT {
    S_OK
}

// ============================================================================
// COM Event Handlers (EnvironmentCompleted, ControllerCompleted, NewWindow, NavStarting)
// ============================================================================

#[repr(C)]
struct ComCallbackVtbl2 {
    base: IUnknownVtbl,
    invoke: unsafe extern "system" fn(*mut c_void, HRESULT, *mut c_void) -> HRESULT,
}

#[repr(C)]
struct ComEventVtbl2 {
    base: IUnknownVtbl,
    invoke: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut c_void) -> HRESULT,
}

#[repr(C)]
struct EnvCompletedHandler {
    vtbl: *const ComCallbackVtbl2,
    refs: AtomicU32,
    state_ptr: *mut WindowShellState,
}

static ENV_COMPLETED_VTBL: ComCallbackVtbl2 = ComCallbackVtbl2 {
    base: IUnknownVtbl {
        query_interface: env_qi,
        add_ref: env_add_ref,
        release: env_release,
    },
    invoke: env_invoke,
};

unsafe extern "system" fn env_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_ENV_COMPLETED {
        *ppv = this;
        env_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn env_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const EnvCompletedHandler);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn env_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const EnvCompletedHandler);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut EnvCompletedHandler));
    }
    prev - 1
}

unsafe extern "system" fn env_invoke(
    this: *mut c_void,
    error_code: HRESULT,
    created_env: *mut c_void,
) -> HRESULT {
    let me = &*(this as *const EnvCompletedHandler);
    let st = me.state_ptr;
    if st.is_null() {
        return S_OK;
    }
    if error_code < 0 || created_env.is_null() {
        PostMessageW((*st).hwnd, WM_APP_OPEN_AGAIN, 0, 0);
        return S_OK;
    }

    let ctrl_handler = Box::into_raw(Box::new(CtrlCompletedHandler {
        vtbl: &CTRL_COMPLETED_VTBL,
        refs: AtomicU32::new(1),
        state_ptr: st,
    }));

    let env_vtbl = *(created_env as *mut *const ICoreWebView2EnvironmentVtbl);
    let hr = ((*env_vtbl).create_core_webview2_controller)(
        created_env,
        (*st).hwnd,
        ctrl_handler as *mut c_void,
    );
    ctrl_release(ctrl_handler as *mut c_void);

    if hr < 0 {
        PostMessageW((*st).hwnd, WM_APP_OPEN_AGAIN, 0, 0);
    }
    S_OK
}

#[repr(C)]
struct CtrlCompletedHandler {
    vtbl: *const ComCallbackVtbl2,
    refs: AtomicU32,
    state_ptr: *mut WindowShellState,
}

static CTRL_COMPLETED_VTBL: ComCallbackVtbl2 = ComCallbackVtbl2 {
    base: IUnknownVtbl {
        query_interface: ctrl_qi,
        add_ref: ctrl_add_ref,
        release: ctrl_release,
    },
    invoke: ctrl_invoke,
};

unsafe extern "system" fn ctrl_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_CTRL_COMPLETED {
        *ppv = this;
        ctrl_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn ctrl_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const CtrlCompletedHandler);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn ctrl_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const CtrlCompletedHandler);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut CtrlCompletedHandler));
    }
    prev - 1
}

unsafe extern "system" fn ctrl_invoke(
    this: *mut c_void,
    error_code: HRESULT,
    created_ctrl: *mut c_void,
) -> HRESULT {
    let me = &*(this as *const CtrlCompletedHandler);
    let st = me.state_ptr;
    if st.is_null() {
        return S_OK;
    }
    if error_code < 0 || created_ctrl.is_null() {
        PostMessageW((*st).hwnd, WM_APP_OPEN_AGAIN, 0, 0);
        return S_OK;
    }

    com_add_ref(created_ctrl);
    (*st).controller = created_ctrl;

    // The colour of the page before its first picture, so nothing flashes.
    let ctrl_unk = *(created_ctrl as *mut *const IUnknownVtbl);
    let mut ctrl2: *mut c_void = null_mut();
    if ((*ctrl_unk).query_interface)(created_ctrl, &IID_CONTROLLER2, &mut ctrl2) >= 0
        && !ctrl2.is_null()
    {
        let ctrl2_vtbl = *(ctrl2 as *mut *const ICoreWebView2Controller2Vtbl);
        let _ = ((*ctrl2_vtbl).set_default_background_color)(
            ctrl2,
            COREWEBVIEW2_COLOR {
                a: 255,
                r: ((*st).kept.bar >> 16) as u8,
                g: ((*st).kept.bar >> 8) as u8,
                b: (*st).kept.bar as u8,
            },
        );
        com_release(ctrl2);
    }

    let ctrl_vtbl = *(created_ctrl as *mut *const ICoreWebView2ControllerVtbl);
    let mut webview: *mut c_void = null_mut();
    if ((*ctrl_vtbl).core_webview2)(created_ctrl, &mut webview) < 0 || webview.is_null() {
        PostMessageW((*st).hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
        return S_OK;
    }
    (*st).webview = webview;

    // Configure desktop-grade native WebView2 settings (zero Edge context menu / URL bar / DevTools)
    let wv_vtbl = *(webview as *mut *const ICoreWebView2Vtbl);
    let mut settings: *mut c_void = null_mut();
    if ((*wv_vtbl).settings)(webview, &mut settings) >= 0 && !settings.is_null() {
        let s_vtbl = *(settings as *mut *const ICoreWebView2SettingsVtbl);
        let devtools_on = if std::env::var("NEXUS_DEVTOOLS").ok().as_deref() == Some("1") {
            1
        } else {
            0
        };
        let _ = ((*s_vtbl).set_is_script_enabled)(settings, 1);
        let _ = ((*s_vtbl).set_is_web_message_enabled)(settings, 1);
        let _ = ((*s_vtbl).set_are_default_context_menus_enabled)(settings, 0);
        let _ = ((*s_vtbl).set_is_status_bar_enabled)(settings, 0);
        let _ = ((*s_vtbl).set_are_dev_tools_enabled)(settings, devtools_on);
        let _ = ((*s_vtbl).set_is_zoom_control_enabled)(settings, 0);
        let _ = ((*s_vtbl).set_is_built_in_error_page_enabled)(settings, 0);
        com_release(settings);
    }

    // Intercept window.open / target="_blank" -> open in user's OS default browser (Firefox)
    let new_win_handler = Box::into_raw(Box::new(NewWindowHandler {
        vtbl: &NEW_WINDOW_VTBL,
        refs: AtomicU32::new(1),
        local_port: (*st).local_port,
    }));
    let mut tok_nw: i64 = 0;
    let _ =
        ((*wv_vtbl).add_new_window_requested)(webview, new_win_handler as *mut c_void, &mut tok_nw);
    new_win_release(new_win_handler as *mut c_void);

    // The program that draws the page can die (no memory left, a graphics driver): without this the window stayed empty.
    let lost_handler = Box::into_raw(Box::new(LostHandler {
        vtbl: &LOST_VTBL,
        refs: AtomicU32::new(1),
        hwnd: (*st).hwnd,
    }));
    let mut tok_lost: i64 = 0;
    let _ = ((*wv_vtbl).add_process_failed)(webview, lost_handler as *mut c_void, &mut tok_lost);
    lost_release(lost_handler as *mut c_void);

    // A channel or a count shown whole: the window becomes as large as the screen.
    let full_handler = Box::into_raw(Box::new(LostHandler {
        vtbl: &FULL_VTBL,
        refs: AtomicU32::new(1),
        hwnd: (*st).hwnd,
    }));
    let mut tok_full: i64 = 0;
    let _ = ((*wv_vtbl).add_contains_full_screen_element_changed)(
        webview,
        full_handler as *mut c_void,
        &mut tok_full,
    );
    lost_release(full_handler as *mut c_void);

    // Intercept top-level external navigations -> open in user's OS default browser (Firefox)
    let nav_handler = Box::into_raw(Box::new(NavStartingHandler {
        vtbl: &NAV_STARTING_VTBL,
        refs: AtomicU32::new(1),
        local_port: (*st).local_port,
    }));
    let mut tok_nav: i64 = 0;
    let _ = ((*wv_vtbl).add_navigation_starting)(webview, nav_handler as *mut c_void, &mut tok_nav);
    nav_release(nav_handler as *mut c_void);

    (*st).sync_bounds();
    (*st).apply_zoom();
    (*st).show_page(IsWindowVisible((*st).hwnd) != 0 && IsIconic((*st).hwnd) == 0);
    let _ = ((*wv_vtbl).navigate)(webview, (*st).ui_url.as_ptr());

    S_OK
}

#[repr(C)]
struct NewWindowHandler {
    vtbl: *const ComEventVtbl2,
    refs: AtomicU32,
    local_port: u16,
}

static NEW_WINDOW_VTBL: ComEventVtbl2 = ComEventVtbl2 {
    base: IUnknownVtbl {
        query_interface: new_win_qi,
        add_ref: new_win_add_ref,
        release: new_win_release,
    },
    invoke: new_win_invoke,
};

unsafe extern "system" fn new_win_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_NEW_WINDOW_REQ {
        *ppv = this;
        new_win_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn new_win_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const NewWindowHandler);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn new_win_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const NewWindowHandler);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut NewWindowHandler));
    }
    prev - 1
}

unsafe extern "system" fn new_win_invoke(
    this: *mut c_void,
    _sender: *mut c_void,
    args: *mut c_void,
) -> HRESULT {
    if args.is_null() {
        return S_OK;
    }
    let me = &*(this as *const NewWindowHandler);
    let a_vtbl = *(args as *mut *const ICoreWebView2NewWindowRequestedEventArgsVtbl);
    let mut raw_uri: LPWSTR = null_mut();
    if ((*a_vtbl).uri)(args, &mut raw_uri) >= 0 {
        if let Some(uri) = pwstr_to_string_and_free(raw_uri) {
            if !crate::is_internal_app_uri(&uri, me.local_port) {
                let _ = ((*a_vtbl).set_handled)(args, 1);
                open_url_in_default_browser(&uri);
            }
        }
    }
    S_OK
}

/// Tells the window what happened to the page: it died, or it shows something whole.
#[repr(C)]
struct LostHandler {
    vtbl: *const ComEventVtbl2,
    refs: AtomicU32,
    hwnd: HWND,
}

static LOST_VTBL: ComEventVtbl2 = ComEventVtbl2 {
    base: IUnknownVtbl {
        query_interface: lost_qi,
        add_ref: lost_add_ref,
        release: lost_release,
    },
    invoke: lost_invoke,
};

unsafe extern "system" fn lost_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_PROCESS_FAILED {
        *ppv = this;
        lost_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn lost_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const LostHandler);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn lost_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const LostHandler);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut LostHandler));
    }
    prev - 1
}

unsafe extern "system" fn lost_invoke(
    this: *mut c_void,
    _sender: *mut c_void,
    args: *mut c_void,
) -> HRESULT {
    const BROWSER_EXITED: i32 = 0;
    const PAGE_EXITED: i32 = 1;
    if args.is_null() {
        return S_OK;
    }
    let me = &*(this as *const LostHandler);
    let vtbl = *(args as *mut *const ICoreWebView2ProcessFailedEventArgsVtbl);
    let mut kind: i32 = -1;
    // The others (graphics, sound, a page that thinks for a while) come back by themselves.
    if ((*vtbl).process_failed_kind)(args, &mut kind) >= 0
        && (kind == BROWSER_EXITED || kind == PAGE_EXITED)
    {
        PostMessageW(
            me.hwnd,
            WM_APP_PAGE_LOST,
            usize::from(kind == BROWSER_EXITED),
            0,
        );
    }
    S_OK
}

static FULL_VTBL: ComEventVtbl2 = ComEventVtbl2 {
    base: IUnknownVtbl {
        query_interface: full_qi,
        add_ref: lost_add_ref,
        release: lost_release,
    },
    invoke: full_invoke,
};

unsafe extern "system" fn full_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_FULL_CHANGED {
        *ppv = this;
        lost_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn full_invoke(
    this: *mut c_void,
    sender: *mut c_void,
    _args: *mut c_void,
) -> HRESULT {
    if sender.is_null() {
        return S_OK;
    }
    let me = &*(this as *const LostHandler);
    let vtbl = *(sender as *mut *const ICoreWebView2Vtbl);
    let mut on: BOOL = 0;
    if ((*vtbl).contains_full_screen_element)(sender, &mut on) >= 0 {
        PostMessageW(me.hwnd, WM_APP_FULL, usize::from(on != 0), 0);
    }
    S_OK
}

#[repr(C)]
struct NavStartingHandler {
    vtbl: *const ComEventVtbl2,
    refs: AtomicU32,
    local_port: u16,
}

static NAV_STARTING_VTBL: ComEventVtbl2 = ComEventVtbl2 {
    base: IUnknownVtbl {
        query_interface: nav_qi,
        add_ref: nav_add_ref,
        release: nav_release,
    },
    invoke: nav_invoke,
};

unsafe extern "system" fn nav_qi(
    this: *mut c_void,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_POINTER;
    }
    if *riid == IID_IUNKNOWN || *riid == IID_NAV_STARTING {
        *ppv = this;
        nav_add_ref(this);
        S_OK
    } else {
        *ppv = null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn nav_add_ref(this: *mut c_void) -> u32 {
    let me = &*(this as *const NavStartingHandler);
    me.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn nav_release(this: *mut c_void) -> u32 {
    let me = &*(this as *const NavStartingHandler);
    let prev = me.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut NavStartingHandler));
    }
    prev - 1
}

unsafe extern "system" fn nav_invoke(
    this: *mut c_void,
    _sender: *mut c_void,
    args: *mut c_void,
) -> HRESULT {
    if args.is_null() {
        return S_OK;
    }
    let me = &*(this as *const NavStartingHandler);
    let a_vtbl = *(args as *mut *const ICoreWebView2NavigationStartingEventArgsVtbl);
    let mut raw_uri: LPWSTR = null_mut();
    if ((*a_vtbl).uri)(args, &mut raw_uri) >= 0 {
        if let Some(uri) = pwstr_to_string_and_free(raw_uri) {
            // Keep file export downloads (`/api/file?...`) inside WebView2, delegate external web sites to Firefox
            if !crate::is_internal_app_uri(&uri, me.local_port) {
                let _ = ((*a_vtbl).set_cancel)(args, 1);
                open_url_in_default_browser(&uri);
            }
        }
    }
    S_OK
}

// ============================================================================
// Native Win32 Window Procedure & STA Message Loop
// ============================================================================

unsafe extern "system" fn nexus_wnd_proc(
    hwnd: HWND,
    msg: UINT,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if msg == WM_CREATE {
        return 0;
    }

    let state_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut WindowShellState;

    match msg {
        WM_SIZE => {
            if !state_ptr.is_null() {
                (*state_ptr).show_page(w_param != SIZE_MINIMIZED && IsWindowVisible(hwnd) != 0);
                (*state_ptr).sync_bounds();
            }
            0
        }
        WM_CLOSE => {
            if !state_ptr.is_null() {
                (*state_ptr).remember_place();
                let why = ((*state_ptr).stays)();
                if why != Stay::No && !(*state_ptr).quitting {
                    (*state_ptr).step_back(why);
                    return 0;
                }
            }
            DestroyWindow(hwnd);
            0
        }
        WM_ENDSESSION => {
            if w_param != 0 && !state_ptr.is_null() {
                (*state_ptr).remember_place();
            }
            0
        }
        WM_TIMER => {
            if w_param == TIMER_REST && !state_ptr.is_null() {
                KillTimer(hwnd, TIMER_REST);
                (*state_ptr).rest(true);
            }
            if w_param == TIMER_TOLD && !state_ptr.is_null() {
                KillTimer(hwnd, TIMER_TOLD);
                let st = &mut *state_ptr;
                if st.only_to_tell {
                    st.only_to_tell = false;
                    if IsWindowVisible(hwnd) != 0 {
                        st.tray(false, None);
                    }
                }
            }
            if w_param == TIMER_STILL_NEEDED
                && !state_ptr.is_null()
                && ((*state_ptr).stays)() == Stay::No
            {
                KillTimer(hwnd, TIMER_STILL_NEEDED);
                DestroyWindow(hwnd);
            }
            0
        }
        WM_APP_TRAY => {
            if !state_ptr.is_null() {
                match l_param as UINT & 0xFFFF {
                    WM_LBUTTONUP => (*state_ptr).come_back(),
                    WM_RBUTTONUP => (*state_ptr).tray_menu(),
                    _ => {}
                }
            }
            0
        }
        WM_APP_REVEAL => {
            if !state_ptr.is_null() {
                (*state_ptr).come_back();
            }
            0
        }
        // Coming back with Alt+Tab the keyboard was with the empty window behind the page, until somebody clicked.
        WM_SETFOCUS => {
            if !state_ptr.is_null() {
                (*state_ptr).focus_page();
            }
            0
        }
        around::WM_HOTKEY => {
            if !state_ptr.is_null() {
                let front = around::is_in_front(hwnd);
                (*state_ptr).come_back();
                (*state_ptr).focus_page();
                if let Some(hear) = HEARS.get() {
                    hear(Heard::Called { front });
                }
            }
            0
        }
        around::WM_COPYDATA => {
            let Some(paths) = around::received(l_param) else { return 0 };
            if !state_ptr.is_null() {
                (*state_ptr).come_back();
            }
            if let Some(hear) = HEARS.get() {
                // Looking through a folder takes a moment: the other NEXUS does not wait for it.
                std::thread::spawn(move || hear(Heard::Files(paths)));
            }
            1
        }
        WM_APP_KEYS => {
            let keys = (w_param != 0).then_some(nexus_core::hotkey::Keys { with: (w_param >> 16) as u32, key: w_param as u32 & 0xFFFF });
            LRESULT::from(around::set_keys(hwnd, keys))
        }
        WM_APP_COVERED => {
            if !state_ptr.is_null() {
                (*state_ptr).show_page(w_param == 0 && IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0);
            }
            0
        }
        WM_APP_TELL => {
            let said = Box::from_raw(l_param as *mut (String, String));
            if !state_ptr.is_null() {
                let st = &mut *state_ptr;
                st.only_to_tell = !st.in_tray || st.only_to_tell;
                st.tray(true, Some((&said.0, &said.1)));
                SetTimer(hwnd, TIMER_TOLD, 20_000, null_mut());
            }
            0
        }
        WM_APP_QUIT => {
            if !state_ptr.is_null() {
                (*state_ptr).remember_place();
                (*state_ptr).quitting = true;
            }
            DestroyWindow(hwnd);
            0
        }
        WM_APP_COLOURS => {
            if !state_ptr.is_null() {
                let st = &mut *state_ptr;
                let (bar, text, dark) = (
                    w_param as u32 & 0xFF_FFFF,
                    l_param as u32 & 0xFF_FFFF,
                    w_param >> 24 & 1 == 1,
                );
                if (st.kept.bar, st.kept.text, st.kept.dark) != (bar, text, dark) {
                    st.kept = Kept {
                        bar,
                        text,
                        dark,
                        ..st.kept
                    };
                    st.kept.write(&st.kept_file);
                    colour_title_bar(hwnd, &st.kept);
                    const BACKGROUND: i32 = -10;
                    let before = SetClassLongPtrW(hwnd, BACKGROUND, CreateSolidBrush(colorref(bar)) as isize);
                    if before != 0 {
                        DeleteObject(before as *mut c_void);
                    }
                    InvalidateRect(hwnd, null(), 1);
                }
            }
            0
        }
        WM_APP_WORK => {
            if !state_ptr.is_null() {
                (*state_ptr).show_work(w_param as u32);
            }
            0
        }
        WM_APP_PAGE_LOST => {
            if !state_ptr.is_null() {
                (*state_ptr).page_lost(w_param != 0);
            }
            0
        }
        WM_APP_PORT => {
            if state_ptr.is_null() {
                0
            } else {
                (*state_ptr).local_port as LRESULT
            }
        }
        WM_APP_FULL => {
            if !state_ptr.is_null() {
                (*state_ptr).whole_screen(w_param != 0);
            }
            0
        }
        WM_APP_ZOOM => {
            if !state_ptr.is_null() {
                let st = &mut *state_ptr;
                st.kept.zoom = (w_param as u32).clamp(75, 175);
                st.kept.write(&st.kept_file);
                st.apply_zoom();
            }
            0
        }
        WM_MOVE => {
            if !state_ptr.is_null() {
                (*state_ptr).notify_moved();
            }
            0
        }
        WM_DPICHANGED => {
            if l_param != 0 {
                let suggested = &*(l_param as *const RECT);
                SetWindowPos(
                    hwnd,
                    null_mut(),
                    suggested.left,
                    suggested.top,
                    suggested.right - suggested.left,
                    suggested.bottom - suggested.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            if !state_ptr.is_null() {
                (*state_ptr).sync_bounds();
            }
            0
        }
        WM_GETMINMAXINFO => {
            if l_param != 0 {
                let mmi = &mut *(l_param as *mut MINMAXINFO);
                let dpi = GetDpiForWindow(hwnd).max(96) as i32;
                // Never more than the taskbar leaves: on a small laptop that shows everything larger, the least was taller than the
                // screen, and the bottom of the page could not be reached.
                let (most_w, most_h) = screen_of(hwnd).map_or((i32::MAX, i32::MAX), |s| {
                    (s.work.right - s.work.left, s.work.bottom - s.work.top)
                });
                mmi.pt_min_track_size.x = (980 * dpi / 96).min(most_w);
                mmi.pt_min_track_size.y = (640 * dpi / 96).min(most_h);
            }
            0
        }
        WM_APP_OPEN_AGAIN => {
            if !state_ptr.is_null() {
                (*state_ptr).open_again();
            }
            0
        }
        WM_APP_WEBVIEW_FALLBACK => {
            if !state_ptr.is_null() && !(*state_ptr).fallback_triggered {
                (*state_ptr).fallback_triggered = true;
                open_url_in_default_browser(&(*state_ptr).ui_url_str);
                DestroyWindow(hwnd);
            }
            0
        }
        WM_DESTROY => {
            WINDOW.store(0, Ordering::SeqCst);
            if !state_ptr.is_null() {
                if (*state_ptr).in_tray {
                    (*state_ptr).tray(false, None);
                }
                (*state_ptr).shutdown_webview();
                if !(*state_ptr).taskbar.is_null() {
                    com_release((*state_ptr).taskbar);
                    (*state_ptr).taskbar = null_mut();
                }
            }
            PostQuitMessage(0);
            0
        }
        // The bar with the icons crashed and came back without ours.
        _ if !state_ptr.is_null() && msg != 0 && msg == (*state_ptr).bar_is_new => {
            if (*state_ptr).in_tray {
                (*state_ptr).in_tray = false;
                (*state_ptr).tray(true, None);
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, w_param, l_param),
    }
}

/// Runs the native NEXUS Win32 + WebView2 desktop window on an STA thread until closed.
/// Returns `true` if the native window ran normally, or `false` if it fell back to the OS default browser.
pub fn run_native_desktop_window(
    ui_url: &str,
    local_port: u16,
    data_dir: &Path,
    start_minimized: bool,
    stays: Box<dyn Fn() -> Stay>,
) -> bool {
    let kept_file = data_dir.join("window.json");
    let kept = Kept::read(&kept_file);
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let aumid = to_wide(APP_USER_MODEL_ID);
        let _ = SetCurrentProcessExplicitAppUserModelID(aumid.as_ptr());

        let _ = CoInitializeEx(null_mut(), COINIT_APARTMENTTHREADED);

        let hinstance = GetModuleHandleW(null());
        let cls_name = to_wide(WINDOW_CLASS_NAME);
        let title = to_wide(WINDOW_TITLE);

        // Load embedded PE resource icon ID 1 (`assets/icon.ico` compiled via build.rs)
        let embedded_icon_res = 1usize as LPCWSTR;
        let icon_big = LoadImageW(
            hinstance,
            embedded_icon_res,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXICON),
            GetSystemMetrics(SM_CYICON),
            LR_SHARED | LR_DEFAULTSIZE,
        );
        let icon_small = LoadImageW(
            hinstance,
            embedded_icon_res,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON),
            GetSystemMetrics(SM_CYSMICON),
            LR_SHARED | LR_DEFAULTSIZE,
        );

        let bg_brush = CreateSolidBrush(colorref(kept.bar));

        let wcx = WNDCLASSEXW {
            cb_size: core::mem::size_of::<WNDCLASSEXW>() as UINT,
            style: CS_HREDRAW | CS_VREDRAW,
            lpfn_wnd_proc: nexus_wnd_proc,
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: hinstance,
            h_icon: icon_big,
            h_cursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbr_background: bg_brush,
            lpsz_menu_name: null(),
            lpsz_class_name: cls_name.as_ptr(),
            h_icon_sm: icon_small,
        };
        let _ = RegisterClassExW(&wcx);

        let sys_dpi = GetDpiForSystem().max(96) as i32;
        // The first time: in the middle of what the taskbar leaves of the main screen, and never larger than that.
        const MAIN: DWORD = 1;
        let room = screen(MonitorFromRect(&RECT::default(), MAIN)).map_or(
            RECT {
                left: 0,
                top: 0,
                right: 1280,
                bottom: 752,
            },
            |s| s.work,
        );
        let (room_w, room_h) = (room.right - room.left, room.bottom - room.top);
        let win_w = (1400 * sys_dpi / 96).min(room_w - 24);
        let win_h = (890 * sys_dpi / 96).min(room_h - 16);
        let pos_x = room.left + (room_w - win_w) / 2;
        let pos_y = room.top + (room_h - win_h) / 2;

        let hwnd = CreateWindowExW(
            0,
            cls_name.as_ptr(),
            title.as_ptr(),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            pos_x,
            pos_y,
            win_w,
            win_h,
            null_mut(),
            null_mut(),
            hinstance,
            null_mut(),
        );

        if hwnd.is_null() {
            CoUninitialize();
            open_url_in_default_browser(ui_url);
            return false;
        }

        let corner_pref: i32 = DWMWCP_ROUND;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corner_pref as *const i32).cast(),
            4,
        );
        colour_title_bar(hwnd, &kept);

        let wv_profile_dir = data_dir.join("WebView2Runtime");
        let _ = std::fs::create_dir_all(&wv_profile_dir);
        let mut shell_state = Box::new(WindowShellState {
            hwnd,
            kept,
            kept_file,
            stays,
            icon: icon_small,
            in_tray: false,
            only_to_tell: false,
            told: false,
            quitting: false,
            bar_is_new: RegisterWindowMessageW(to_wide("TaskbarCreated").as_ptr()),
            ui_url: to_wide(ui_url),
            ui_url_str: ui_url.to_string(),
            local_port,
            controller: null_mut(),
            webview: null_mut(),
            fallback_triggered: false,
            profile: to_wide(&wv_profile_dir.to_string_lossy()),
            shown: None,
            resting: false,
            taskbar: null_mut(),
            lost: (None, 0),
            fast: plugged_in(),
            second_try: false,
            before_full: None,
        });
        let state_raw: *mut WindowShellState = &mut *shell_state;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, state_raw as isize);

        WINDOW.store(hwnd as isize, Ordering::SeqCst);
        ZOOM.store(kept.zoom, Ordering::Relaxed);

        // Where it was last time, if that screen is still there.
        if let Some([left, top, right, bottom]) = kept.place {
            let rect = RECT {
                left,
                top,
                right,
                bottom,
            };
            if right - left >= 600 && bottom - top >= 400 && !MonitorFromRect(&rect, 0).is_null() {
                let p = WINDOWPLACEMENT {
                    length: core::mem::size_of::<WINDOWPLACEMENT>() as UINT,
                    show_cmd: SW_HIDE as UINT,
                    rc_normal_position: rect,
                    ..Default::default()
                };
                SetWindowPlacement(hwnd, &p);
            }
        }
        if start_minimized && (shell_state.stays)() == Stay::Always {
            // Started with Windows and allowed to stay: the icon is enough.
            shell_state.told = true;
            OUT_OF_SIGHT.store(true, Ordering::Relaxed);
            shell_state.tray(true, None);
        } else {
            let how = if start_minimized {
                SW_SHOWMINNOACTIVE
            } else if kept.maximized {
                SW_SHOWMAXIMIZED
            } else {
                SW_SHOW
            };
            ShowWindow(hwnd, how);
            UpdateWindow(hwnd);
        }

        let mut hr = shell_state.open_page();
        if hr < 0 && shell_state.fast {
            shell_state.fast = false;
            shell_state.second_try = true;
            hr = shell_state.open_page();
        }
        if hr < 0 {
            shell_state.fallback_triggered = true;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            DestroyWindow(hwnd);
            CoUninitialize();
            open_url_in_default_browser(ui_url);
            return false;
        }

        let mut msg: MSG = core::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
        shell_state.shutdown_webview();
        let used_native = !shell_state.fallback_triggered;
        drop(shell_state);
        CoUninitialize();
        used_native
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    unsafe extern "system" {
        fn GetWindowRect(h_wnd: HWND, rect: *mut RECT) -> BOOL;
    }

    /// Lets Windows and WebView2 work until `done`, for at most `secs`.
    unsafe fn until(secs: u64, mut done: impl FnMut() -> bool) -> bool {
        unsafe extern "system" {
            fn PeekMessageW(m: *mut MSG, h: HWND, a: UINT, b: UINT, remove: UINT) -> BOOL;
        }
        let end = std::time::Instant::now() + std::time::Duration::from_secs(secs);
        while std::time::Instant::now() < end {
            let mut m: MSG = core::mem::zeroed();
            while PeekMessageW(&mut m, null_mut(), 0, 0, 1) != 0 {
                TranslateMessage(&m);
                DispatchMessageW(&m);
            }
            if done() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        false
    }

    /// One click of the mouse at this place of the screen.
    unsafe fn press(x: i32, y: i32) {
        #[repr(C)]
        struct Mouse {
            kind: UINT,
            gap: UINT,
            dx: i32,
            dy: i32,
            data: UINT,
            flags: UINT,
            time: UINT,
            extra: usize,
        }
        unsafe extern "system" {
            fn SetCursorPos(x: i32, y: i32) -> BOOL;
            fn SendInput(n: UINT, all: *const Mouse, size: i32) -> UINT;
        }
        SetCursorPos(x, y);
        let part = |flags| Mouse { kind: 0, gap: 0, dx: 0, dy: 0, data: 0, flags, time: 0, extra: 0 };
        let down_and_up = [part(0x0002), part(0x0004)];
        SendInput(2, down_and_up.as_ptr(), core::mem::size_of::<Mouse>() as i32);
    }

    /// What we call by its place in a table, on a real Windows with a real WebView2: a wrong place would crash or
    /// answer something else. Without WebView2 (Wine) only the taskbar is tried.
    #[test]
    fn the_window_talks_to_windows() {
        unsafe {
            let _ = CoInitializeEx(null_mut(), COINIT_APARTMENTTHREADED);
            let class = to_wide("NexusTestWindow");
            let wcx = WNDCLASSEXW {
                cb_size: core::mem::size_of::<WNDCLASSEXW>() as UINT,
                style: 0,
                lpfn_wnd_proc: nexus_wnd_proc,
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance: GetModuleHandleW(null()),
                h_icon: null_mut(),
                h_cursor: null_mut(),
                hbr_background: null_mut(),
                lpsz_menu_name: null(),
                lpsz_class_name: class.as_ptr(),
                h_icon_sm: null_mut(),
            };
            RegisterClassExW(&wcx);
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                class.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                40,
                40,
                700,
                500,
                null_mut(),
                null_mut(),
                GetModuleHandleW(null()),
                null_mut(),
            );
            assert!(!hwnd.is_null(), "no window");
            ShowWindow(hwnd, SW_SHOW);
            let profile = std::env::temp_dir().join(format!("nexus-wv-{}", std::process::id()));
            let _ = std::fs::create_dir_all(&profile);
            let mut st = Box::new(WindowShellState {
                hwnd,
                kept: Kept::default(),
                kept_file: profile.join("window.json"),
                stays: Box::new(|| Stay::No),
                icon: null_mut(),
                in_tray: false,
                only_to_tell: false,
                told: true,
                quitting: false,
                bar_is_new: 0,
                ui_url: to_wide("about:blank"),
                ui_url_str: "about:blank".into(),
                local_port: 1,
                controller: null_mut(),
                webview: null_mut(),
                // A failure must not open the browser of whoever runs the tests.
                fallback_triggered: true,
                profile: to_wide(&profile.to_string_lossy()),
                shown: None,
                resting: false,
                taskbar: null_mut(),
                lost: (None, 0),
                fast: true,
                second_try: false,
                before_full: None,
            });
            let raw: *mut WindowShellState = &mut *st;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, raw as isize);

            // The taskbar: none on a server without a desktop, then there is nothing to try.
            (*raw).show_work(2 | 420 << 8);
            println!("taskbar: {}", !(*raw).taskbar.is_null());
            for said in [1, 8 | 900 << 8, 0] {
                (*raw).show_work(said);
            }

            let there = (*raw).open_page() >= 0 && until(60, || !(*raw).webview.is_null());
            println!("webview: {there}");
            if !there {
                assert!(
                    std::env::var("NEXUS_NEEDS_WEBVIEW").is_err(),
                    "no WebView2 here"
                );
                return;
            }
            // The browser was started with the wish for the fast card.
            let said = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { $_.CommandLine }"])
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                .unwrap_or_default();
            let mine = format!("nexus-wv-{}", std::process::id());
            let started = said.lines().filter(|l| l.contains(&mine)).count();
            println!("browser processes of this window: {started}");
            assert!(
                said.lines()
                    .any(|l| l.contains(&mine) && l.contains("--force-high-performance-gpu")),
                "the browser was not asked for the fast card"
            );
            // A second window on the same folder, started in the other way: refused, then opened like the first.
            let hwnd2 = CreateWindowExW(
                0,
                class.as_ptr(),
                class.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                60,
                60,
                400,
                300,
                null_mut(),
                null_mut(),
                GetModuleHandleW(null()),
                null_mut(),
            );
            let mut other = Box::new(WindowShellState {
                hwnd: hwnd2,
                kept: Kept::default(),
                kept_file: profile.join("window2.json"),
                stays: Box::new(|| Stay::No),
                icon: null_mut(),
                in_tray: false,
                only_to_tell: false,
                told: true,
                quitting: false,
                bar_is_new: 0,
                ui_url: to_wide("about:blank"),
                ui_url_str: "about:blank".into(),
                local_port: 1,
                controller: null_mut(),
                webview: null_mut(),
                fallback_triggered: true,
                profile: to_wide(&profile.to_string_lossy()),
                shown: None,
                resting: false,
                taskbar: null_mut(),
                lost: (None, 0),
                fast: false,
                second_try: false,
                before_full: None,
            });
            let raw2: *mut WindowShellState = &mut *other;
            SetWindowLongPtrW(hwnd2, GWLP_USERDATA, raw2 as isize);
            let opened = (*raw2).open_page() >= 0 && until(60, || !(*raw2).webview.is_null());
            println!(
                "second window: opened {opened}, tried again {}, fast {}",
                (*raw2).second_try,
                (*raw2).fast
            );
            assert!(opened, "the other way was not tried");
            SetWindowLongPtrW(hwnd2, GWLP_USERDATA, 0);
            (*raw2).shutdown_webview();
            DestroyWindow(hwnd2);

            let level = || {
                let unk = *((*raw).webview as *mut *const IUnknownVtbl);
                let mut newest: *mut c_void = null_mut();
                assert!(
                    ((*unk).query_interface)((*raw).webview, &IID_WEBVIEW2_19, &mut newest) >= 0
                );
                // The place before the one that sets it is the one that reads it.
                let table = *(newest as *mut *const [usize; 121]);
                let read: unsafe extern "system" fn(*mut c_void, *mut i32) -> HRESULT =
                    core::mem::transmute((*table)[119]);
                let mut l = -1;
                assert!(read(newest, &mut l) >= 0);
                com_release(newest);
                l
            };
            assert_eq!(level(), 0, "normal at the start");
            (*raw).rest(true);
            assert_eq!(level(), 1, "low when out of sight");
            (*raw).rest(false);
            assert_eq!(level(), 0, "normal again");

            // What the page shows whole gets the whole screen, and the window comes back as it was, maximised too.
            let place = || {
                let mut p = WINDOWPLACEMENT {
                    length: core::mem::size_of::<WINDOWPLACEMENT>() as UINT,
                    ..Default::default()
                };
                let mut r = RECT::default();
                assert!(GetWindowPlacement(hwnd, &mut p) != 0 && GetWindowRect(hwnd, &mut r) != 0);
                (p.show_cmd, [r.left, r.top, r.right, r.bottom])
            };
            let vtbl = *((*raw).webview as *mut *const ICoreWebView2Vtbl);
            let run = |what: &str| {
                let asked = to_wide(&format!(r#"{{"expression":"{what}"}}"#));
                ((*vtbl).call_devtools_protocol_method)((*raw).webview, to_wide("Runtime.evaluate").as_ptr(), asked.as_ptr(), null_mut())
            };
            // The end of the address is what the page says of itself.
            let says = || {
                let (mut at, mut whole): (LPWSTR, BOOL) = (null_mut(), -1);
                ((*vtbl).source)((*raw).webview, &mut at);
                ((*vtbl).contains_full_screen_element)((*raw).webview, &mut whole);
                format!("{} whole {whole}, before {}", pwstr_to_string_and_free(at).unwrap_or_default(), (*raw).before_full.is_some())
            };
            assert!(run("document.onclick=()=>document.documentElement.requestFullscreen().then(()=>location.hash='yes',(e)=>location.hash='no:'+e.message)") >= 0);
            for show in [SW_SHOWNORMAL, SW_SHOWMAXIMIZED] {
                ShowWindow(hwnd, show);
                until(1, || false);
                let before = place();
                let all = screen_of(hwnd).expect("a screen").all;
                let whole = [all.left, all.top, all.right, all.bottom];
                assert!(run("location.hash='asked:'+document.visibilityState+':'+document.hasFocus()") >= 0);
                // A page may not do it by itself, and to a click of its own tools WebView2 says "not granted": this one is of the mouse.
                SetForegroundWindow(hwnd);
                press(before.1[0] + 160, before.1[1] + 220);
                let by_page = until(8, || (*raw).before_full.is_some());
                println!("\n::notice::whole screen of a window ({show}), asked by the page: {by_page}. {}", says());
                // Where there is no mouse the window is told directly, like the page would: what it does then is the same.
                if !by_page {
                    (*raw).whole_screen(true);
                }
                assert!(until(5, || place().1 == whole), "not the whole screen: {:?} of {whole:?}; the page: {}", place(), says());
                (*raw).remember_place();
                assert_eq!((*raw).kept.maximized, show == SW_SHOWMAXIMIZED, "closed now, it opens as before");
                if by_page {
                    assert!(run("document.exitFullscreen()") >= 0);
                } else {
                    (*raw).whole_screen(false);
                }
                assert!(until(20, || (*raw).before_full.is_none() && place() == before), "not as before: {:?}, was {before:?}; the page: {}", place(), says());
                println!("whole screen and back: {before:?}");
            }
            assert!(run("location.hash=''") >= 0);

            // The page dies; it is opened again and works.
            until(3, || false);
            let vtbl = *((*raw).webview as *mut *const ICoreWebView2Vtbl);
            let hr = ((*vtbl).call_devtools_protocol_method)(
                (*raw).webview,
                to_wide("Page.crash").as_ptr(),
                to_wide("{}").as_ptr(),
                null_mut(),
            );
            println!("crash asked: 0x{:08X}", hr as u32);
            assert!(
                until(30, || (*raw).lost.1 == 1),
                "nobody heard that the page died"
            );
            until(3, || false);
            assert_eq!((*raw).lost.1, 1, "it stays alive after that");
            let mut source: LPWSTR = null_mut();
            assert!(((*vtbl).source)((*raw).webview, &mut source) >= 0);
            assert_eq!(pwstr_to_string_and_free(source).unwrap_or_default().trim_end_matches('#'), "about:blank");

            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            (*raw).shutdown_webview();
            DestroyWindow(hwnd);
            let _ = std::fs::remove_dir_all(&profile);
        }
    }
}
