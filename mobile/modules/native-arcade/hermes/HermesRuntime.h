#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Wraps a copied-out typed array (its JS constructor's name and its bytes) in whatever the caller keeps.
typedef id _Nonnull (^HermesArrayMaker)(NSString *type, NSData *bytes);

/// A Hermes runtime with one script in it, spoken to in Foundation types. Not thread-safe.
@interface HermesRuntime : NSObject
@property (nonatomic, readonly) double copyMS;
- (instancetype)initWithArrays:(HermesArrayMaker)arrays;
- (void)installClock;
- (void)setGlobal:(NSString *)name flag:(BOOL)value;
- (void)setGlobal:(NSString *)name body:(void (^)(NSString *))body;
/// `script` is JavaScript source or the bytecode `hermesc` made of it.
- (BOOL)run:(NSData *)script name:(NSString *)name error:(NSError **)error;
/// Calls `nativeGame[method]`. The result (nil for null and undefined) is copied to three levels when `copying`.
- (BOOL)call:(NSString *)method args:(NSArray *)args copying:(BOOL)copying result:(id _Nullable *_Nullable)result error:(NSError **)error;
- (nullable id)property:(NSString *)name;
- (nullable NSString *)callGlobal:(NSString *)name argument:(NSString *)argument;
@end

NS_ASSUME_NONNULL_END
