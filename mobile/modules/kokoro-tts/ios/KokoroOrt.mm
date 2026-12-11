#import "KokoroOrt.h"

#if __has_include(<onnxruntime/onnxruntime_cxx_api.h>)
#include <onnxruntime/onnxruntime_cxx_api.h>
#else
#include "onnxruntime_cxx_api.h"
#endif

#include <memory>

static NSError *KokoroOrtError(const char *message) {
  return [NSError errorWithDomain:@"KokoroOrt"
                             code:1
                         userInfo:@{NSLocalizedDescriptionKey : @(message)}];
}

@implementation KokoroOrt {
  std::unique_ptr<Ort::Env> _env;
  std::unique_ptr<Ort::Session> _session;
}

- (nullable instancetype)initWithModelPath:(NSString *)path error:(NSError **)error {
  if ((self = [super init])) {
    try {
      _env = std::make_unique<Ort::Env>(ORT_LOGGING_LEVEL_WARNING, "kokoro");
      Ort::SessionOptions options;
      options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
      // Leave cores for audio and the interface.
      options.SetIntraOpNumThreads((int)MAX((NSUInteger)2, NSProcessInfo.processInfo.activeProcessorCount / 2));
      // Let idle worker threads sleep instead of spinning between runs. Spinning burns the
      // CPU while the voice plays, and iOS ends background apps that use too much of it.
      options.AddConfigEntry("session.intra_op.allow_spinning", "0");
      options.AddConfigEntry("session.inter_op.allow_spinning", "0");
      _session = std::make_unique<Ort::Session>(*_env, path.fileSystemRepresentation, options);
    } catch (const std::exception &e) {
      if (error) *error = KokoroOrtError(e.what());
      return nil;
    }
  }
  return self;
}

- (nullable NSData *)synthesizeIds:(NSData *)ids style:(NSData *)style speed:(float)speed error:(NSError **)error {
  try {
    auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const size_t idCount = ids.length / sizeof(int64_t);
    const size_t styleCount = style.length / sizeof(float);
    const int64_t idShape[] = {1, (int64_t)idCount};
    const int64_t styleShape[] = {1, (int64_t)styleCount};
    const int64_t speedShape[] = {1};
    Ort::Value inputs[] = {
        Ort::Value::CreateTensor<int64_t>(memory, (int64_t *)ids.bytes, idCount, idShape, 2),
        Ort::Value::CreateTensor<float>(memory, (float *)style.bytes, styleCount, styleShape, 2),
        Ort::Value::CreateTensor<float>(memory, &speed, 1, speedShape, 1),
    };
    const char *inputNames[] = {"input_ids", "style", "speed"};
    Ort::AllocatorWithDefaultOptions allocator;
    auto outputName = _session->GetOutputNameAllocated(0, allocator);
    const char *outputNames[] = {outputName.get()};
    auto outputs = _session->Run(Ort::RunOptions{nullptr}, inputNames, inputs, 3, outputNames, 1);
    const size_t samples = outputs[0].GetTensorTypeAndShapeInfo().GetElementCount();
    return [NSData dataWithBytes:outputs[0].GetTensorData<float>() length:samples * sizeof(float)];
  } catch (const std::exception &e) {
    if (error) *error = KokoroOrtError(e.what());
    return nil;
  }
}

@end
