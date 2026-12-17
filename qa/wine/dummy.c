/* Stands in for Microsoft's loader: says yes and never shows a page,
   so that the window itself can be tested without WebView2. */
#include <windows.h>

__declspec(dllexport) HRESULT __stdcall CreateCoreWebView2EnvironmentWithOptions(
    LPCWSTR folder, LPCWSTR data, void *options, void *handler)
{
    (void)folder; (void)data; (void)options; (void)handler;
    return S_OK;
}
