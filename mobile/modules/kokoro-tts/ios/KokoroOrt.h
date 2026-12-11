#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// The Kokoro model on ONNX Runtime. A small Objective-C face over its C++ API,
/// so the Swift module needs only the runtime library itself.
@interface KokoroOrt : NSObject

- (nullable instancetype)initWithModelPath:(NSString *)path error:(NSError **)error;

/// `ids` is int64 token ids, `style` float32 values. Returns float32 PCM at 24 kHz.
- (nullable NSData *)synthesizeIds:(NSData *)ids style:(NSData *)style speed:(float)speed error:(NSError **)error;

@end

NS_ASSUME_NONNULL_END
