// Detect hover on this app's Dock item through the macOS accessibility tree.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_ref__ *napi_ref;
typedef struct napi_handle_scope__ *napi_handle_scope;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern napi_status napi_create_reference(napi_env, napi_value, uint32_t, napi_ref *);
extern napi_status napi_get_reference_value(napi_env, napi_ref, napi_value *);
extern napi_status napi_get_global(napi_env, napi_value *);
extern napi_status napi_get_boolean(napi_env, bool, napi_value *);
extern napi_status napi_call_function(napi_env, napi_value, napi_value, size_t, const napi_value *, napi_value *);
extern napi_status napi_create_function(napi_env, const char *, size_t, void *, void *, napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern napi_status napi_get_typedarray_info(napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *);
extern napi_status napi_get_value_bool(napi_env, napi_value, bool *);
extern napi_status napi_get_undefined(napi_env, napi_value *);
extern napi_status napi_open_handle_scope(napi_env, napi_handle_scope *);
extern napi_status napi_close_handle_scope(napi_env, napi_handle_scope);
extern napi_status napi_delete_reference(napi_env, napi_ref);

static napi_env env;
static napi_ref callback;
static AXObserverRef observer;
static AXUIElementRef dockList;
static id mouseMonitor;
static bool hovering;
static pid_t dockPid;

static CFTypeRef attribute(AXUIElementRef element, CFStringRef name) {
  CFTypeRef value = NULL;
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return NULL;
  return value;
}

static void publish(bool next) {
  if (next == hovering || !callback) return;
  hovering = next;
  napi_handle_scope scope;
  if (napi_open_handle_scope(env, &scope) != 0) return;
  napi_value fn, global, value;
  if (napi_get_reference_value(env, callback, &fn) == 0 && napi_get_global(env, &global) == 0 &&
      napi_get_boolean(env, next, &value) == 0) {
    napi_call_function(env, global, fn, 1, &value, NULL);
  }
  napi_close_handle_scope(env, scope);
}

static bool ownItem(AXUIElementRef item) {
  CFTypeRef value = attribute(item, CFSTR("AXURL"));
  if (!value) return false;
  bool matches = false;
  if (CFGetTypeID(value) == CFURLGetTypeID()) {
    NSURL *url = (__bridge NSURL *)value;
    NSString *itemPath = url.URLByResolvingSymlinksInPath.path;
    NSString *appPath = NSBundle.mainBundle.bundleURL.URLByResolvingSymlinksInPath.path;
    matches = itemPath && appPath && [itemPath isEqualToString:appPath];
  }
  CFRelease(value);
  return matches;
}

static bool cursorInItem(AXUIElementRef item) {
  CFTypeRef pos = attribute(item, kAXPositionAttribute);
  CFTypeRef size = attribute(item, kAXSizeAttribute);
  CGPoint point;
  CGSize extent;
  bool valid = pos && size && CFGetTypeID(pos) == AXValueGetTypeID() &&
      CFGetTypeID(size) == AXValueGetTypeID() &&
      AXValueGetValue((AXValueRef)pos, kAXValueCGPointType, &point) &&
      AXValueGetValue((AXValueRef)size, kAXValueCGSizeType, &extent);
  if (pos) CFRelease(pos);
  if (size) CFRelease(size);
  if (!valid) return false;
  CGEventRef event = CGEventCreate(NULL);
  if (!event) return false;
  CGPoint mouse = CGEventGetLocation(event);
  CFRelease(event);
  return CGRectContainsPoint(CGRectMake(point.x, point.y, extent.width, extent.height), mouse);
}

static void refresh(void) {
  if (!dockList) return;
  CFTypeRef value = attribute(dockList, kAXSelectedChildrenAttribute);
  bool next = false;
  if (value && CFGetTypeID(value) == CFArrayGetTypeID() && CFArrayGetCount((CFArrayRef)value) > 0) {
    AXUIElementRef item = (AXUIElementRef)CFArrayGetValueAtIndex((CFArrayRef)value, 0);
    next = ownItem(item) && cursorInItem(item);
  }
  if (value) CFRelease(value);
  publish(next);
  if (next && !mouseMonitor) {
    mouseMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskMouseMoved | NSEventMaskLeftMouseDragged
        handler:^(__unused NSEvent *event) { refresh(); }];
  } else if (!next && mouseMonitor) {
    [NSEvent removeMonitor:mouseMonitor];
    mouseMonitor = nil;
  }
}

static void changed(__unused AXObserverRef ref, __unused AXUIElementRef element,
                    __unused CFStringRef notification, __unused void *context) {
  refresh();
}

static void reset(void) {
  publish(false);
  if (mouseMonitor) { [NSEvent removeMonitor:mouseMonitor]; mouseMonitor = nil; }
  if (observer) {
    CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), kCFRunLoopCommonModes);
    CFRelease(observer);
    observer = NULL;
  }
  if (dockList) { CFRelease(dockList); dockList = NULL; }
  if (callback) { napi_delete_reference(env, callback); callback = NULL; }
  dockPid = 0;
}

static napi_value Start(napi_env callEnv, napi_callback_info info) {
  size_t count = 1;
  napi_value args[1], result;
  bool started = false;
  NSRunningApplication *dock = nil;
  if (napi_get_cb_info(callEnv, info, &count, args, NULL, NULL) != 0 || count != 1) goto done;
  dock = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.apple.dock"].firstObject;
  if (observer && dock && dockPid == dock.processIdentifier) { started = true; goto done; }
  if (observer) reset();
  if (!dock) goto done;
  AXUIElementRef app = AXUIElementCreateApplication(dock.processIdentifier);
  CFTypeRef children = attribute(app, kAXChildrenAttribute);
  CFRelease(app);
  if (!children || CFGetTypeID(children) != CFArrayGetTypeID()) { if (children) CFRelease(children); goto done; }
  for (CFIndex i = 0; i < CFArrayGetCount((CFArrayRef)children); i++) {
    AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex((CFArrayRef)children, i);
    CFTypeRef role = attribute(child, kAXRoleAttribute);
    bool list = role && CFEqual(role, kAXListRole);
    if (role) CFRelease(role);
    if (list) { dockList = (AXUIElementRef)CFRetain(child); break; }
  }
  CFRelease(children);
  if (!dockList) goto done;
  if (AXObserverCreate(dock.processIdentifier, changed, &observer) != kAXErrorSuccess) goto fail;
  if (AXObserverAddNotification(observer, dockList, kAXSelectedChildrenChangedNotification, NULL) != kAXErrorSuccess) goto fail;
  env = callEnv;
  if (napi_create_reference(env, args[0], 1, &callback) != 0) goto fail;
  CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), kCFRunLoopCommonModes);
  dockPid = dock.processIdentifier;
  started = true;
  refresh();
  goto done;
fail:
  if (observer) { CFRelease(observer); observer = NULL; }
  if (dockList) { CFRelease(dockList); dockList = NULL; }
done:
  napi_get_boolean(callEnv, started, &result);
  return result;
}

static napi_value Frame(napi_env callEnv, napi_callback_info info) {
  size_t count = 2, length = 0;
  napi_value args[2], result;
  void *raw = NULL;
  int type = 0;
  bool dark = true;
  napi_get_undefined(callEnv, &result);
  if (napi_get_cb_info(callEnv, info, &count, args, NULL, NULL) != 0 || count != 2 ||
      napi_get_typedarray_info(callEnv, args[0], &type, &length, &raw, NULL, NULL) != 0 ||
      type != 7 || !raw || length % 5 != 0 || napi_get_value_bool(callEnv, args[1], &dark) != 0) return result;

  float *dots = raw;
  NSImage *image = [[NSImage alloc] initWithSize:NSMakeSize(256, 256)];
  [image lockFocus];
  [[NSColor colorWithWhite:dark ? 0.0392 : 0.9804 alpha:1] setFill];
  [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(25, 25, 206, 206) xRadius:46.25 yRadius:46.25] fill];
  for (size_t i = 0; i < length; i += 5) {
    CGFloat x = 56 + dots[i] * 2.25;
    CGFloat y = 200 - dots[i + 1] * 2.25;
    CGFloat r = dots[i + 2] * 2.25;
    CGFloat alpha = MIN(1, dots[i + 4] * (1 - dots[i + 3]) * 2);
    [[NSColor colorWithWhite:dark ? 0.9804 : 0.0392 alpha:alpha] setFill];
    [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(x - r, y - r, r * 2, r * 2)] fill];
  }
  [image unlockFocus];
  NSApp.applicationIconImage = image;
  return result;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env callEnv, napi_value exports) {
  napi_value fn;
  napi_create_function(callEnv, "start", (size_t)-1, Start, NULL, &fn);
  napi_set_named_property(callEnv, exports, "start", fn);
  napi_create_function(callEnv, "frame", (size_t)-1, Frame, NULL, &fn);
  napi_set_named_property(callEnv, exports, "frame", fn);
  return exports;
}
