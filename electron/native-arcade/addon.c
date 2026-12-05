#define NAPI_VERSION 8
#include <node_api.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef void (*cairn_arcade_cb)(void *ctx, const char *json);

extern int32_t cairn_arcade_capabilities(void);
extern uintptr_t cairn_arcade_create(
    void *parent_nsview,
    const char *script_path,
    const char *boot_json,
    double x,
    double y,
    double w,
    double h,
    int32_t cap60,
    void *cb_ctx,
    cairn_arcade_cb on_message,
    cairn_arcade_cb on_perf,
    cairn_arcade_cb on_error,
    char *err_buf,
    size_t err_buf_len
);
extern void cairn_arcade_set_frame(uintptr_t handle, double x, double y, double w, double h, int32_t visible);
extern void cairn_arcade_set_running(uintptr_t handle, int32_t running);
extern void cairn_arcade_set_cap60(uintptr_t handle, int32_t cap60);
extern void cairn_arcade_command(uintptr_t handle, const char *json);
extern void cairn_arcade_key(uintptr_t handle, const char *code, int32_t down);
extern void cairn_arcade_destroy(uintptr_t handle);

typedef struct CallbackContext {
    uintptr_t handle;
    napi_threadsafe_function on_message;
    napi_threadsafe_function on_perf;
    napi_threadsafe_function on_error;
    struct CallbackContext *next;
} CallbackContext;

static CallbackContext *g_contexts = NULL;

static void call_js_string(napi_env env, napi_value js_cb, void *context, void *data) {
    (void)context;
    char *str = (char *)data;
    if (env != NULL && js_cb != NULL && str != NULL) {
        napi_value undefined, arg;
        napi_get_undefined(env, &undefined);
        if (napi_create_string_utf8(env, str, NAPI_AUTO_LENGTH, &arg) == napi_ok) {
            napi_call_function(env, undefined, js_cb, 1, &arg, NULL);
        }
    }
    free(str);
}

static void dispatch_tsfn(napi_threadsafe_function tsfn, const char *json) {
    if (!tsfn || !json) return;
    char *copy = strdup(json);
    if (!copy) return;
    if (napi_call_threadsafe_function(tsfn, copy, napi_tsfn_nonblocking) != napi_ok) {
        free(copy);
    }
}

static void on_message_cb(void *ctx, const char *json) {
    CallbackContext *c = (CallbackContext *)ctx;
    if (c) dispatch_tsfn(c->on_message, json);
}

static void on_perf_cb(void *ctx, const char *json) {
    CallbackContext *c = (CallbackContext *)ctx;
    if (c) dispatch_tsfn(c->on_perf, json);
}

static void on_error_cb(void *ctx, const char *json) {
    CallbackContext *c = (CallbackContext *)ctx;
    if (c) dispatch_tsfn(c->on_error, json);
}

static char *dup_napi_string(napi_env env, napi_value val) {
    napi_valuetype type;
    if (napi_typeof(env, val, &type) != napi_ok || type != napi_string) return NULL;
    size_t len = 0;
    if (napi_get_value_string_utf8(env, val, NULL, 0, &len) != napi_ok) return NULL;
    char *buf = (char *)malloc(len + 1);
    if (!buf) return NULL;
    napi_get_value_string_utf8(env, val, buf, len + 1, &len);
    buf[len] = '\0';
    return buf;
}

static napi_threadsafe_function make_tsfn(napi_env env, napi_value obj, const char *prop, const char *name) {
    napi_value fn;
    if (napi_get_named_property(env, obj, prop, &fn) != napi_ok) return NULL;
    napi_valuetype type;
    if (napi_typeof(env, fn, &type) != napi_ok || type != napi_function) return NULL;
    napi_value res_name;
    napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &res_name);
    napi_threadsafe_function tsfn = NULL;
    if (napi_create_threadsafe_function(env, fn, NULL, res_name, 0, 1, NULL, NULL, NULL, call_js_string, &tsfn) != napi_ok) {
        return NULL;
    }
    return tsfn;
}

static double get_double_prop(napi_env env, napi_value obj, const char *prop, double fallback) {
    napi_value v;
    if (napi_get_named_property(env, obj, prop, &v) != napi_ok) return fallback;
    double out = fallback;
    napi_get_value_double(env, v, &out);
    return out;
}

static int32_t get_bool_prop(napi_env env, napi_value obj, const char *prop, int32_t fallback) {
    napi_value v;
    if (napi_get_named_property(env, obj, prop, &v) != napi_ok) return fallback;
    bool out = fallback != 0;
    if (napi_get_value_bool(env, v, &out) != napi_ok) return fallback;
    return out ? 1 : 0;
}

static void release_ctx(CallbackContext *ctx) {
    if (!ctx) return;
    if (ctx->on_message) napi_release_threadsafe_function(ctx->on_message, napi_tsfn_release);
    if (ctx->on_perf) napi_release_threadsafe_function(ctx->on_perf, napi_tsfn_release);
    if (ctx->on_error) napi_release_threadsafe_function(ctx->on_error, napi_tsfn_release);
    free(ctx);
}

static napi_value js_capabilities(napi_env env, napi_callback_info info) {
    (void)info;
    int32_t flags = cairn_arcade_capabilities();
    napi_value obj, metal, rt;
    napi_create_object(env, &obj);
    napi_get_boolean(env, (flags & 1) != 0, &metal);
    napi_get_boolean(env, (flags & 2) != 0, &rt);
    napi_set_named_property(env, obj, "metal", metal);
    napi_set_named_property(env, obj, "rayTracing", rt);
    return obj;
}

static napi_value js_create(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 1) {
        napi_throw_type_error(env, NULL, "Expected options object");
        return NULL;
    }
    napi_value opts = argv[0];

    napi_value handle_buf;
    if (napi_get_named_property(env, opts, "windowHandle", &handle_buf) != napi_ok) {
        napi_throw_type_error(env, NULL, "Missing windowHandle Buffer");
        return NULL;
    }
    void *buf_data = NULL;
    size_t buf_len = 0;
    if (napi_get_buffer_info(env, handle_buf, &buf_data, &buf_len) != napi_ok || buf_len < sizeof(void *)) {
        napi_throw_type_error(env, NULL, "windowHandle must be a Buffer containing an NSView pointer");
        return NULL;
    }
    void *parent_nsview = *(void **)buf_data;

    napi_value script_val, boot_val;
    napi_get_named_property(env, opts, "scriptPath", &script_val);
    napi_get_named_property(env, opts, "bootJson", &boot_val);
    char *script_path = dup_napi_string(env, script_val);
    char *boot_json = dup_napi_string(env, boot_val);
    if (!script_path) {
        free(boot_json);
        napi_throw_type_error(env, NULL, "Missing scriptPath string");
        return NULL;
    }

    double x = get_double_prop(env, opts, "x", 0);
    double y = get_double_prop(env, opts, "y", 0);
    double w = get_double_prop(env, opts, "width", 0);
    double h = get_double_prop(env, opts, "height", 0);
    int32_t cap60 = get_bool_prop(env, opts, "cap60", 0);

    CallbackContext *ctx = (CallbackContext *)calloc(1, sizeof(CallbackContext));
    if (!ctx) {
        free(script_path);
        free(boot_json);
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    ctx->on_message = make_tsfn(env, opts, "onMessage", "cairn.arcade.message");
    ctx->on_perf = make_tsfn(env, opts, "onPerf", "cairn.arcade.perf");
    ctx->on_error = make_tsfn(env, opts, "onError", "cairn.arcade.error");

    char err_buf[512] = {0};
    uintptr_t handle = cairn_arcade_create(
        parent_nsview,
        script_path,
        boot_json,
        x, y, w, h,
        cap60,
        ctx,
        ctx->on_message ? on_message_cb : NULL,
        ctx->on_perf ? on_perf_cb : NULL,
        ctx->on_error ? on_error_cb : NULL,
        err_buf,
        sizeof(err_buf)
    );

    free(script_path);
    free(boot_json);

    if (handle == 0) {
        release_ctx(ctx);
        napi_throw_error(env, NULL, err_buf[0] ? err_buf : "Failed to create NativeGameView");
        return NULL;
    }

    ctx->handle = handle;
    ctx->next = g_contexts;
    g_contexts = ctx;

    napi_value result;
    napi_create_double(env, (double)handle, &result);
    return result;
}

static uintptr_t get_handle_arg(napi_env env, napi_value val) {
    double d = 0;
    napi_get_value_double(env, val, &d);
    return (uintptr_t)d;
}

static napi_value js_set_frame(napi_env env, napi_callback_info info) {
    size_t argc = 6;
    napi_value argv[6];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 5) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    double x = 0, y = 0, w = 0, h = 0;
    bool visible = true;
    napi_get_value_double(env, argv[1], &x);
    napi_get_value_double(env, argv[2], &y);
    napi_get_value_double(env, argv[3], &w);
    napi_get_value_double(env, argv[4], &h);
    if (argc >= 6) napi_get_value_bool(env, argv[5], &visible);
    cairn_arcade_set_frame(handle, x, y, w, h, visible ? 1 : 0);
    return NULL;
}

static napi_value js_set_running(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 2) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    bool running = false;
    napi_get_value_bool(env, argv[1], &running);
    cairn_arcade_set_running(handle, running ? 1 : 0);
    return NULL;
}

static napi_value js_set_cap60(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 2) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    bool cap60 = false;
    napi_get_value_bool(env, argv[1], &cap60);
    cairn_arcade_set_cap60(handle, cap60 ? 1 : 0);
    return NULL;
}

static napi_value js_command(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 2) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    char *json = dup_napi_string(env, argv[1]);
    if (json) {
        cairn_arcade_command(handle, json);
        free(json);
    }
    return NULL;
}

static napi_value js_key(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value argv[3];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 3) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    char *code = dup_napi_string(env, argv[1]);
    bool down = false;
    napi_get_value_bool(env, argv[2], &down);
    if (code) {
        cairn_arcade_key(handle, code, down ? 1 : 0);
        free(code);
    }
    return NULL;
}

static napi_value js_destroy(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
    if (argc < 1) return NULL;
    uintptr_t handle = get_handle_arg(env, argv[0]);
    cairn_arcade_destroy(handle);

    CallbackContext **cur = &g_contexts;
    while (*cur) {
        if ((*cur)->handle == handle) {
            CallbackContext *dead = *cur;
            *cur = dead->next;
            release_ctx(dead);
            break;
        }
        cur = &(*cur)->next;
    }
    return NULL;
}

static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor props[] = {
        {"capabilities", NULL, js_capabilities, NULL, NULL, NULL, napi_default, NULL},
        {"create", NULL, js_create, NULL, NULL, NULL, napi_default, NULL},
        {"setFrame", NULL, js_set_frame, NULL, NULL, NULL, napi_default, NULL},
        {"setRunning", NULL, js_set_running, NULL, NULL, NULL, napi_default, NULL},
        {"setCap60", NULL, js_set_cap60, NULL, NULL, NULL, napi_default, NULL},
        {"command", NULL, js_command, NULL, NULL, NULL, napi_default, NULL},
        {"key", NULL, js_key, NULL, NULL, NULL, napi_default, NULL},
        {"destroy", NULL, js_destroy, NULL, NULL, NULL, napi_default, NULL},
    };
    napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
