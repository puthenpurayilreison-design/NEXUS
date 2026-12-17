/* poke.exe <what> : does to the NEXUS window what a person would do. For tests only. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static HWND dialog;
static BOOL CALLBACK look(HWND h, LPARAM p)
{
    char cls[64];
    (void)p;
    GetClassNameA(h, cls, sizeof cls);
    if (!strcmp(cls, "#32770") && IsWindowVisible(h)) dialog = h;
    return TRUE;
}

int main(int n, char **a)
{
    HWND w = FindWindowA("NEXUS_NATIVE_DESKTOP_WINDOW_CLASS", NULL);
    const char *what = n > 1 ? a[1] : "state";
    if (!w) { puts("no window"); return 1; }
    if (!strcmp(what, "close")) PostMessageA(w, WM_CLOSE, 0, 0);
    else if (!strcmp(what, "reveal")) PostMessageA(w, 0x8003, 0, 0);
    else if (!strcmp(what, "icon")) PostMessageA(w, 0x8002, 1, WM_LBUTTONUP);
    else if (!strcmp(what, "iconmenu")) PostMessageA(w, 0x8002, 1, WM_RBUTTONUP);
    else if (!strcmp(what, "max")) ShowWindow(w, SW_MAXIMIZE);
    else if (!strcmp(what, "min")) ShowWindow(w, SW_MINIMIZE);
    else if (!strcmp(what, "place")) MoveWindow(w, atoi(a[2]), atoi(a[3]), atoi(a[4]), atoi(a[5]), TRUE);
    else if (!strcmp(what, "dialog")) {
        int i;
        char t[200] = "";
        for (i = 0; i < 100 && !dialog; i++) { EnumWindows(look, 0); Sleep(100); }
        if (!dialog) { puts("no dialog"); return 2; }
        Sleep(700);
        GetWindowTextA(dialog, t, sizeof t);
        printf("dialog \"%s\", belongs to the window: %d\n", t, GetWindow(dialog, GW_OWNER) == w);
        PostMessageA(dialog, WM_COMMAND, strcmp(a[2], "ok") ? IDCANCEL : IDOK, 0);
        return 0;
    }
    Sleep(400);
    if (!IsWindow(w)) { puts("window gone"); return 0; }
    {
        RECT r;
        GetWindowRect(w, &r);
        printf("visible %d, minimised %d, maximised %d, at %ld %ld, size %ld x %ld\n", IsWindowVisible(w), IsIconic(w), IsZoomed(w), r.left, r.top, r.right - r.left, r.bottom - r.top);
    }
    return 0;
}
