// Build with: zig c++ -target <x86_64|aarch64>-windows-gnu -std=c++17 -O2
// windows-dock-hover.cpp -o dock-hover-<x64|arm64>.exe -lole32 -loleaut32 -luiautomationcore -luser32
// Reports Vex taskbar hover changes on stdout. It exits when its parent exits.
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <uiautomation.h>
#include <atomic>
#include <cwchar>
#include <cstdio>
#include <cstdlib>

static std::atomic<DWORD> worker_id;
static const UINT MOUSE_MOVE = WM_APP + 1;
static bool hovering = false;
static std::atomic<bool> worker_ready;
static DWORD main_id;

static bool is_taskbar(POINT point) {
  HWND window = WindowFromPoint(point);
  HWND root = GetAncestor(window, GA_ROOT);
  wchar_t name[80] = {};
  if (!root || !GetClassNameW(root, name, 80)) return false;
  return wcscmp(name, L"Shell_TrayWnd") == 0 || wcscmp(name, L"Shell_SecondaryTrayWnd") == 0;
}

static LRESULT CALLBACK mouse_hook(int code, WPARAM message, LPARAM data) {
  if (code == HC_ACTION && message == WM_MOUSEMOVE) {
    auto *event = reinterpret_cast<MSLLHOOKSTRUCT *>(data);
    if (worker_id)
      PostThreadMessageW(worker_id, MOUSE_MOVE, (WPARAM)event->pt.x, (LPARAM)event->pt.y);
  }
  return CallNextHookEx(nullptr, code, message, data);
}

static bool vex_name(BSTR name) {
  if (!name) return false;
  return _wcsicmp(name, L"Vex") == 0 || _wcsicmp(name, L"Vex Dev") == 0 ||
      _wcsnicmp(name, L"Vex - ", 6) == 0 || _wcsnicmp(name, L"Vex Dev - ", 10) == 0;
}

static bool over_vex(IUIAutomation *automation, POINT point) {
  if (!is_taskbar(point)) return false;
  IUIAutomationElement *element = nullptr;
  if (FAILED(automation->ElementFromPoint(point, &element)) || !element) return false;
  IUIAutomationTreeWalker *walker = nullptr;
  if (FAILED(automation->get_ControlViewWalker(&walker)) || !walker) { element->Release(); return false; }
  bool result = false;
  for (int depth = 0; depth < 8 && element; ++depth) {
    BSTR name = nullptr;
    CONTROLTYPEID role = 0;
    element->get_CurrentName(&name);
    element->get_CurrentControlType(&role);
    result = role == UIA_ButtonControlTypeId && vex_name(name);
    SysFreeString(name);
    if (result) break;
    IUIAutomationElement *parent = nullptr;
    walker->GetParentElement(element, &parent);
    element->Release();
    element = parent;
  }
  if (element) element->Release();
  walker->Release();
  return result;
}

static DWORD WINAPI watch(LPVOID ready) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IUIAutomation *automation = nullptr;
  HRESULT hr = CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER,
      __uuidof(IUIAutomation), (void **)&automation);
  MSG message;
  PeekMessageW(&message, nullptr, WM_USER, WM_USER, PM_NOREMOVE);
  worker_id = GetCurrentThreadId();
  worker_ready = SUCCEEDED(hr) && automation;
  SetEvent((HANDLE)ready);
  if (FAILED(hr) || !automation) return 1;
  while (GetMessageW(&message, nullptr, 0, 0) > 0) {
    if (message.message != MOUSE_MOVE) continue;
    MSG newer;
    while (PeekMessageW(&newer, nullptr, MOUSE_MOVE, MOUSE_MOVE, PM_REMOVE)) message = newer;
    POINT point = { (LONG)message.wParam, (LONG)message.lParam };
    bool next = over_vex(automation, point);
    if (next != hovering) { hovering = next; puts(next ? "1" : "0"); fflush(stdout); }
  }
  automation->Release();
  CoUninitialize();
  return 0;
}

static DWORD WINAPI watch_parent(LPVOID parent) {
  WaitForSingleObject((HANDLE)parent, INFINITE);
  CloseHandle((HANDLE)parent);
  PostThreadMessageW(main_id, WM_QUIT, 0, 0);
  return 0;
}

int main(int argc, char **argv) {
  if (argc != 2) return 1;
  // Mouse hook and UI Automation coordinates are physical pixels, including on mixed-DPI displays.
  using SetDpiContext = BOOL (WINAPI *)(DPI_AWARENESS_CONTEXT);
  auto set_dpi = reinterpret_cast<SetDpiContext>(
      GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetProcessDpiAwarenessContext"));
  if (!set_dpi || !set_dpi(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) SetProcessDPIAware();
  DWORD parent_id = (DWORD)strtoul(argv[1], nullptr, 10);
  HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, parent_id);
  if (!parent) return 1;
  main_id = GetCurrentThreadId();
  MSG init;
  PeekMessageW(&init, nullptr, WM_USER, WM_USER, PM_NOREMOVE);
  HANDLE parent_thread = CreateThread(nullptr, 0, watch_parent, parent, 0, nullptr);
  if (!parent_thread) { CloseHandle(parent); return 1; }
  CloseHandle(parent_thread);
  HANDLE ready = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!ready) return 1;
  HANDLE thread = CreateThread(nullptr, 0, watch, ready, 0, nullptr);
  if (!thread) { CloseHandle(ready); return 1; }
  WaitForSingleObject(ready, INFINITE);
  CloseHandle(ready);
  if (!worker_ready) { CloseHandle(thread); return 1; }
  HHOOK hook = SetWindowsHookExW(WH_MOUSE_LL, mouse_hook, GetModuleHandleW(nullptr), 0);
  if (!hook) return 1;
  MSG message;
  while (GetMessageW(&message, nullptr, 0, 0) > 0) { TranslateMessage(&message); DispatchMessageW(&message); }
  UnhookWindowsHookEx(hook);
  PostThreadMessageW(worker_id, WM_QUIT, 0, 0);
  WaitForSingleObject(thread, 2000);
  CloseHandle(thread);
  return 0;
}
