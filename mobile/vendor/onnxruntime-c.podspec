# ONNX Runtime for the natural voice, taken from Microsoft's NuGet package.
#
# The CocoaPods release downloads from download.onnxruntime.ai, which has been
# serving the wrong TLS certificate (microsoft/onnxruntime#34408). The NuGet
# package holds the same iOS xcframework; its checksum is pinned below. Once the
# host is fixed this file, and its `extraPods` entry in app.json, can go.
Pod::Spec.new do |s|
  s.name           = 'onnxruntime-c'
  s.version        = '1.24.3'
  s.summary        = 'ONNX Runtime C/C++ library'
  s.license        = { :type => 'MIT', :file => 'LICENSE' }
  s.author         = 'Microsoft'
  s.homepage       = 'https://github.com/microsoft/onnxruntime'
  s.platforms      = { :ios => '15.1' }
  s.source         = {
    :http => "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/#{s.version}/microsoft.ml.onnxruntime.#{s.version}.nupkg",
    :type => 'zip',
    :sha256 => 'e4ab3b236c1b803e1e7167fe9a75caa1b82a2fd4ae82abbd130937c07517bcdb'
  }
  s.prepare_command = <<-CMD
    unzip -q -o runtimes/ios/native/onnxruntime.xcframework.zip
    mkdir -p Headers
    cp onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers/*.h Headers/
  CMD
  s.vendored_frameworks = 'onnxruntime.xcframework'
  s.static_framework    = true
  s.source_files        = 'Headers/*.h'
  s.preserve_paths      = 'LICENSE'
  s.weak_frameworks     = 'CoreML'
  s.library             = 'c++'
end
