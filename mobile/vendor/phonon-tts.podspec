# Phonon (Gradium), the natural voice's engine: its Swift wrapper from the tagged
# source and the compiled core from the same release, checked against the
# checksum the release's own Package.swift pins. Code is MIT or Apache-2.0.
Pod::Spec.new do |s|
  s.name         = 'PhononTTS'
  s.version      = '0.8.4'
  s.summary      = 'Phonon text to speech, on the device.'
  s.license      = 'Apache-2.0'
  s.author       = 'Gradium'
  s.homepage     = 'https://github.com/gradium-ai/xn-ptts'
  s.source       = { git: 'https://github.com/gradium-ai/xn-ptts.git', tag: 'v0.8.4' }
  s.platforms    = { :ios => '18.0' }
  s.swift_version = '6.0'
  s.static_framework = true

  s.prepare_command = <<-CMD
    set -e
    curl -fsSL -o PhononCore.zip https://github.com/gradium-ai/xn-ptts/releases/download/v0.8.4/PhononCore.xcframework.zip
    echo "35967282fa62a821244b09665e09ea2deb9a1994a5cfecd49b7e926c49780dac  PhononCore.zip" | shasum -a 256 -c -
    unzip -q -o PhononCore.zip
    rm PhononCore.zip
  CMD

  # Only the voice: the package's player and speech-to-text aren't used.
  s.source_files = 'ios/PhononTTS/Sources/PhononTTS/{Phonon,PhononModels}.swift'
  s.vendored_frameworks = 'PhononCore.xcframework'
  s.frameworks = 'CoreML', 'CoreVideo', 'Accelerate', 'AVFoundation'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_INCLUDE_PATHS' => '"${PODS_XCFRAMEWORKS_BUILD_DIR}/PhononTTS/Headers"'
  }
  # The compiled core is arm64 only.
  s.user_target_xcconfig = { 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
end
