#![cfg(target_os = "windows")]
#![allow(dead_code)]

//! Native Win32 + WebView2 COM Desktop Window for NEXUS on Windows 11.
//! Eliminates `msedge.exe --app=...` browser chrome and Edge right-click context menus
//! while delegating all external http/https links to the user's default OS browser (e.g. Firefox).

use core::ffi::c_void;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicU32, Ordering};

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
const COINIT_APARTMENTTHREADED: DWORD = 0x2;

const WS_OVERLAPPEDWINDOW: DWORD = 0x00CF_0000;
const WS_CLIPCHILDREN: DWORD = 0x0200_0000;
const CS_HREDRAW: UINT = 0x0002;
const CS_VREDRAW: UINT = 0x0001;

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
const WM_APP_WEBVIEW_FALLBACK: UINT = 0x8001;

const GWLP_USERDATA: i32 = -21;
const IMAGE_ICON: UINT = 1;
const LR_DEFAULTSIZE: UINT = 0x0000_0040;
const LR_SHARED: UINT = 0x0000_8000;
const IDC_ARROW: LPCWSTR = 32512usize as LPCWSTR;

const SM_CXSCREEN: i32 = 0;
const SM_CYSCREEN: i32 = 1;
const SM_CXICON: i32 = 11;
const SM_CYICON: i32 = 12;
const SM_CXSMICON: i32 = 49;
const SM_CYSMICON: i32 = 50;

const SWP_NOZORDER: UINT = 0x0004;
const SWP_NOACTIVATE: UINT = 0x0010;

const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: isize = -4;
const DWMWA_USE_IMMERSIVE_DARK_MODE: DWORD = 20;
const DWMWA_WINDOW_CORNER_PREFERENCE: DWORD = 33;
const DWMWA_CAPTION_COLOR: DWORD = 35;
const DWMWCP_ROUND: i32 = 2;

// Exact Glassmorphism midnight-sapphire base (#050B1A -> R=5, G=11, B=26 -> COLORREF 0x00BBGGRR)
const NEXUS_BG_COLORREF: DWORD = 0x001A_0B05;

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
const IID_NEW_WINDOW_REQ: GUID = GUID::from_u128(0xd4c185fe_c81c_4989_97af_2d3fa7ab5651);

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct RECT {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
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
    query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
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

extern "system" {
    fn CreateCoreWebView2EnvironmentWithOptions(
        browser_executable_folder: LPCWSTR,
        user_data_folder: LPCWSTR,
        environment_options: *mut c_void,
        environment_created_handler: *mut c_void,
    ) -> HRESULT;

    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: DWORD) -> HRESULT;
    fn CoUninitialize();
    fn CoTaskMemFree(pv: *mut c_void);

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
    fn PostQuitMessage(n_exit_code: i32);
    fn DefWindowProcW(h_wnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    fn GetMessageW(lp_msg: *mut MSG, h_wnd: HWND, w_msg_filter_min: UINT, w_msg_filter_max: UINT)
        -> BOOL;
    fn TranslateMessage(lp_msg: *const MSG) -> BOOL;
    fn DispatchMessageW(lp_msg: *const MSG) -> LRESULT;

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

/// Brings an already-running native NEXUS desktop window to the foreground.
pub fn focus_existing_nexus_window() -> bool {
    let cls = to_wide(WINDOW_CLASS_NAME);
    unsafe {
        let hwnd = FindWindowW(cls.as_ptr(), null());
        if hwnd.is_null() {
            return false;
        }
        if IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
        } else {
            ShowWindow(hwnd, SW_SHOW);
        }
        SetForegroundWindow(hwnd);
        true
    }
}

fn is_internal_app_uri(uri: &str, local_port: u16) -> bool {
    let lower = uri.trim().to_ascii_lowercase();
    if lower.starts_with("about:")
        || lower.starts_with("blob:")
        || lower.starts_with("data:")
        || lower.starts_with("javascript:")
    {
        return true;
    }
    let p1 = format!("http://127.0.0.1:{}", local_port);
    let p2 = format!("http://localhost:{}", local_port);
    lower.starts_with(&p1) || lower.starts_with(&p2)
}

struct WindowShellState {
    hwnd: HWND,
    ui_url: Vec<u16>,
    ui_url_str: String,
    local_port: u16,
    controller: *mut c_void,
    webview: *mut c_void,
    fallback_triggered: bool,
}

impl WindowShellState {
    unsafe fn sync_bounds(&self) {
        if self.controller.is_null() || self.hwnd.is_null() {
            return;
        }
        let mut rc = RECT::default();
        if GetClientRect(self.hwnd, &mut rc) != 0 {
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
        PostMessageW((*st).hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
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
        PostMessageW((*st).hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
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
        PostMessageW((*st).hwnd, WM_APP_WEBVIEW_FALLBACK, 0, 0);
        return S_OK;
    }

    com_add_ref(created_ctrl);
    (*st).controller = created_ctrl;

    // Paint exact #050B1A midnight-sapphire background on ICoreWebView2Controller2 before first frame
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
                r: 5,
                g: 11,
                b: 26,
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
    let _ = ((*wv_vtbl).add_new_window_requested)(
        webview,
        new_win_handler as *mut c_void,
        &mut tok_nw,
    );
    new_win_release(new_win_handler as *mut c_void);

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
    let _ = ((*ctrl_vtbl).set_is_visible)(created_ctrl, 1);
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
            if !is_internal_app_uri(&uri, me.local_port) {
                let _ = ((*a_vtbl).set_handled)(args, 1);
                open_url_in_default_browser(&uri);
            }
        }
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
            if !is_internal_app_uri(&uri, me.local_port) {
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
                (*state_ptr).sync_bounds();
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
                mmi.pt_min_track_size.x = (980 * dpi) / 96;
                mmi.pt_min_track_size.y = (640 * dpi) / 96;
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
            if !state_ptr.is_null() {
                (*state_ptr).shutdown_webview();
            }
            PostQuitMessage(0);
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
) -> bool {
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

        let bg_brush = CreateSolidBrush(NEXUS_BG_COLORREF);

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
        let screen_w = GetSystemMetrics(SM_CXSCREEN).max(1280);
        let screen_h = GetSystemMetrics(SM_CYSCREEN).max(800);
        let win_w = ((1400 * sys_dpi) / 96).min(screen_w - 48).max(1024);
        let win_h = ((890 * sys_dpi) / 96).min(screen_h - 64).max(680);
        let pos_x = ((screen_w - win_w) / 2).max(0);
        let pos_y = ((screen_h - win_h) / 2).max(0);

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

        // Apply Windows 11 Immersive Dark Titlebar, Rounded Corners & Midnight Sapphire Caption
        let dark_mode: i32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_mode as *const i32 as *const c_void,
            4,
        );
        let corner_pref: i32 = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const i32 as *const c_void,
            4,
        );
        let caption_color: DWORD = NEXUS_BG_COLORREF;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CAPTION_COLOR,
            &caption_color as *const DWORD as *const c_void,
            4,
        );

        let mut shell_state = Box::new(WindowShellState {
            hwnd,
            ui_url: to_wide(ui_url),
            ui_url_str: ui_url.to_string(),
            local_port,
            controller: null_mut(),
            webview: null_mut(),
            fallback_triggered: false,
        });
        let state_raw: *mut WindowShellState = &mut *shell_state;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, state_raw as isize);

        ShowWindow(
            hwnd,
            if start_minimized {
                SW_SHOWMINNOACTIVE
            } else {
                SW_SHOW
            },
        );
        UpdateWindow(hwnd);

        let wv_profile_dir = data_dir.join("WebView2Runtime");
        let _ = std::fs::create_dir_all(&wv_profile_dir);
        let user_data_wide = to_wide(&wv_profile_dir.to_string_lossy());

        let env_handler = Box::into_raw(Box::new(EnvCompletedHandler {
            vtbl: &ENV_COMPLETED_VTBL,
            refs: AtomicU32::new(1),
            state_ptr: state_raw,
        }));

        let hr = CreateCoreWebView2EnvironmentWithOptions(
            null(),
            user_data_wide.as_ptr(),
            null_mut(),
            env_handler as *mut c_void,
        );
        env_release(env_handler as *mut c_void);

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
