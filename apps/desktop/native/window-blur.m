// A Node-API addon for the Electron main process (macOS only): sets how strongly the window
// server blurs what lies behind a window, so a see-through page reads as frosted glass at any
// strength rather than Apple's fixed vibrancy material.
//
// Exports: setBlurRadius(nativeWindowHandle: Buffer, radius: number) => boolean
//
// The radius comes from the window server's private CGSSetWindowBackgroundBlurRadius, the call
// terminal apps use for the same effect. Both symbols are looked up at run time, so on a macOS
// without them the addon still loads and answers false, and the app falls back to vibrancy.

#import <AppKit/AppKit.h>
#include <dlfcn.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// Node-API, declared here so the build needs no Node headers; the symbols resolve against the
// Electron binary when the addon loads.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);

extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *,
                                    napi_value *, void **);
extern napi_status napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern napi_status napi_get_value_int32(napi_env, napi_value, int32_t *);
extern napi_status napi_get_boolean(napi_env, bool, napi_value *);
extern napi_status napi_create_function(napi_env, const char *, size_t, napi_callback, void *,
                                        napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);

typedef int32_t (*ConnectionFn)(void);
typedef int32_t (*BlurFn)(int32_t connection, int32_t window, int32_t radius);

static const int32_t kRadiusLimit = 100;

/** Applies `radius` to `window`; false when the window server's calls are missing or refuse. */
static bool applyBlur(NSWindow *window, int32_t radius) {
  static ConnectionFn connection = NULL;
  static BlurFn blur = NULL;
  static bool looked = false;

  if (!looked) {
    looked = true;
    connection = (ConnectionFn)dlsym(RTLD_DEFAULT, "CGSMainConnectionID");
    blur = (BlurFn)dlsym(RTLD_DEFAULT, "CGSSetWindowBackgroundBlurRadius");
  }

  if (connection == NULL || blur == NULL) return false;

  // The blur shows only through a window that is not opaque. A fully clear background leaves a
  // gap between the native shadow and the content, so a trace of alpha stays.
  [window setOpaque:NO];
  [window setBackgroundColor:[[NSColor clearColor] colorWithAlphaComponent:0.01]];

  bool applied = blur(connection(), (int32_t)[window windowNumber], radius) == 0;

  [window setHasShadow:YES];
  [window invalidateShadow];

  return applied;
}

static napi_value SetBlurRadius(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value args[2] = {NULL, NULL};
  void *handle = NULL;
  size_t handleLength = 0;
  int32_t radius = 0;
  bool applied = false;

  bool valid = napi_get_cb_info(env, info, &count, args, NULL, NULL) == 0 && count == 2 &&
               napi_get_buffer_info(env, args[0], &handle, &handleLength) == 0 &&
               handleLength == sizeof(void *) && napi_get_value_int32(env, args[1], &radius) == 0;

  if (valid) {
    // On macOS, BrowserWindow.getNativeWindowHandle() is a buffer holding the content NSView*.
    NSView *view = (__bridge NSView *)(*(void **)handle);
    NSWindow *window = [view window];

    if (window != nil) {
      radius = radius < 0 ? 0 : (radius > kRadiusLimit ? kRadiusLimit : radius);
      applied = applyBlur(window, radius);
    }
  }

  napi_value result = NULL;

  napi_get_boolean(env, applied, &result);

  return result;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env,
                                                                         napi_value exports) {
  napi_value fn = NULL;

  if (napi_create_function(env, "setBlurRadius", (size_t)-1, SetBlurRadius, NULL, &fn) == 0) {
    napi_set_named_property(env, exports, "setBlurRadius", fn);
  }

  return exports;
}
