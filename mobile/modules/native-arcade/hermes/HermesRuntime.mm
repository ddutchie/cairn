#import "HermesRuntime.h"
#import <QuartzCore/QuartzCore.h>
#include <hermes/hermes.h>
#include <jsi/jsi.h>
#include <optional>

namespace jsi = facebook::jsi;

namespace {
/// Keeps the mapped file alive for as long as Hermes runs bytecode out of it.
class DataBuffer final : public jsi::Buffer {
public:
    explicit DataBuffer(NSData *data) : _data(data) {}
    size_t size() const override { return _data.length; }
    const uint8_t *data() const override { return static_cast<const uint8_t *>(_data.bytes); }
private:
    NSData *_data;
};

NSString *text(jsi::Runtime &rt, const jsi::String &s) {
    std::string utf8 = s.utf8(rt);
    return [[NSString alloc] initWithBytes:utf8.data() length:utf8.size() encoding:NSUTF8StringEncoding] ?: @"";
}

NSError *failure(const std::string &message) {
    return [NSError errorWithDomain:@"Hermes" code:1 userInfo:@{NSLocalizedDescriptionKey: @(message.c_str())}];
}
}

@implementation HermesRuntime {
    HermesArrayMaker _arrays;
    std::unique_ptr<facebook::hermes::HermesRuntime> _runtime;
    // Handles into the runtime: declared after it, so they go first.
    std::optional<jsi::Object> _game;
    std::optional<jsi::PropNameID> _constructor, _name;
}

- (instancetype)initWithArrays:(HermesArrayMaker)arrays {
    if ((self = [super init])) {
        _arrays = [arrays copy];
        _runtime = facebook::hermes::makeHermesRuntime();
        _constructor = jsi::PropNameID::forAscii(*_runtime, "constructor");
        _name = jsi::PropNameID::forAscii(*_runtime, "name");
    }
    return self;
}

- (void)installClock {
    jsi::Runtime &rt = *_runtime;
    auto now = jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "now"), 0,
        [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) { return jsi::Value(CACurrentMediaTime() * 1000); });
    jsi::Object performance(rt);
    performance.setProperty(rt, "now", now);
    rt.global().setProperty(rt, "performance", performance);
}

- (void)setGlobal:(NSString *)name flag:(BOOL)value {
    _runtime->global().setProperty(*_runtime, name.UTF8String, jsi::Value(static_cast<bool>(value)));
}

- (void)setGlobal:(NSString *)name body:(void (^)(NSString *))body {
    jsi::Runtime &rt = *_runtime;
    void (^kept)(NSString *) = [body copy];
    rt.global().setProperty(rt, name.UTF8String, jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forUtf8(rt, name.UTF8String), 1,
        [kept](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
            if (count > 0) kept(text(rt, args[0].toString(rt)));
            return jsi::Value();
        }));
}

- (BOOL)run:(NSData *)script name:(NSString *)name error:(NSError **)error {
    try {
        _runtime->evaluateJavaScript(std::make_shared<DataBuffer>(script), name.UTF8String);
        _runtime->drainMicrotasks();
        return YES;
    } catch (const jsi::JSIException &e) {
        if (error) *error = failure(e.what());
        return NO;
    }
}

- (jsi::Object *)game {
    if (!_game) {
        jsi::Value game = _runtime->global().getProperty(*_runtime, "nativeGame");
        if (!game.isObject()) return nullptr;
        _game = game.getObject(*_runtime);
    }
    return &*_game;
}

- (jsi::Value)valueOf:(id)item {
    jsi::Runtime &rt = *_runtime;
    if ([item isKindOfClass:NSNumber.class]) {
        if (CFGetTypeID((__bridge CFTypeRef)item) == CFBooleanGetTypeID()) return jsi::Value(static_cast<bool>([item boolValue]));
        return jsi::Value([item doubleValue]);
    }
    if ([item isKindOfClass:NSString.class]) return jsi::String::createFromUtf8(rt, std::string([item UTF8String]));
    if ([item isKindOfClass:NSArray.class]) {
        NSArray *list = item;
        jsi::Array out(rt, list.count);
        for (NSUInteger i = 0; i < list.count; i++) out.setValueAtIndex(rt, i, [self valueOf:list[i]]);
        return out;
    }
    return jsi::Value::null();
}

- (nullable id)copyOut:(const jsi::Value &)value depth:(int)depth {
    jsi::Runtime &rt = *_runtime;
    if (value.isNumber()) return @(value.getNumber());
    if (value.isBool()) return value.getBool() ? @YES : @NO;
    if (value.isString()) return text(rt, value.getString(rt));
    if (!value.isObject()) return nil;
    jsi::Object object = value.getObject(rt);
    if (object.isTypedArray(rt)) {
        jsi::TypedArray typed = object.getTypedArray(rt);
        size_t length = rt.byteLength(typed);
        NSData *bytes = length ? [NSData dataWithBytes:rt.buffer(typed).data(rt) + rt.byteOffset(typed) length:length] : NSData.data;
        jsi::Object type = object.getProperty(rt, *_constructor).getObject(rt);
        return _arrays(text(rt, type.getProperty(rt, *_name).getString(rt)), bytes);
    }
    if (depth <= 0) return nil;
    if (object.isArray(rt)) {
        jsi::Array list = object.getArray(rt);
        size_t count = list.size(rt);
        NSMutableArray *out = [NSMutableArray arrayWithCapacity:count];
        for (size_t i = 0; i < count; i++) [out addObject:[self copyOut:list.getValueAtIndex(rt, i) depth:depth - 1] ?: NSNull.null];
        return out;
    }
    jsi::Array names = object.getPropertyNames(rt);
    size_t count = names.size(rt);
    NSMutableDictionary *out = [NSMutableDictionary dictionaryWithCapacity:count];
    for (size_t i = 0; i < count; i++) {
        jsi::String name = names.getValueAtIndex(rt, i).getString(rt);
        id item = [self copyOut:object.getProperty(rt, name) depth:depth - 1];
        if (item) out[text(rt, name)] = item;
    }
    return out;
}

- (BOOL)call:(NSString *)method args:(NSArray *)args copying:(BOOL)copying result:(id *)result error:(NSError **)error {
    jsi::Runtime &rt = *_runtime;
    _copyMS = 0;
    try {
        jsi::Object *game = [self game];
        if (!game) throw jsi::JSINativeException("the script has no nativeGame");
        std::vector<jsi::Value> values;
        values.reserve(args.count);
        for (id arg in args) values.push_back([self valueOf:arg]);
        jsi::Value value = game->getPropertyAsFunction(rt, method.UTF8String)
            .callWithThis(rt, *game, static_cast<const jsi::Value *>(values.data()), values.size());
        rt.drainMicrotasks();
        if (copying && result) {
            double start = CACurrentMediaTime();
            *result = [self copyOut:value depth:3];
            _copyMS = (CACurrentMediaTime() - start) * 1000;
        }
        return YES;
    } catch (const jsi::JSIException &e) {
        if (error) *error = failure(e.what());
        return NO;
    }
}

- (nullable id)property:(NSString *)name {
    try {
        jsi::Object *game = [self game];
        return game ? [self copyOut:game->getProperty(*_runtime, name.UTF8String) depth:3] : nil;
    } catch (const jsi::JSIException &) {
        return nil;
    }
}

- (nullable NSString *)callGlobal:(NSString *)name argument:(NSString *)argument {
    jsi::Runtime &rt = *_runtime;
    try {
        jsi::Value reply = rt.global().getPropertyAsFunction(rt, name.UTF8String)
            .call(rt, jsi::String::createFromUtf8(rt, std::string(argument.UTF8String)));
        rt.drainMicrotasks();
        return reply.isString() ? text(rt, reply.getString(rt)) : nil;
    } catch (const jsi::JSIException &) {
        return nil;
    }
}
@end
