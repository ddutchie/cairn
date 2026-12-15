require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'NativeArcade'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = 'MIT'
  s.author         = 'Cairn'
  s.homepage       = 'https://github.com/ddutchie/cairn'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '6.0'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "*.swift"
  # Built by mobile/scripts/gen-native-arcade.js from js/NativeGame.js.
  resources = ['NativeGame.js']
  resources << 'steam-logo.png' if File.exist?(File.expand_path('steam-logo.png', __dir__))
  # Keep the subdirectories (music and ambience have overlapping filenames).
  assets = 'AudioAssets'
  resources << assets if File.directory?(File.expand_path(assets, __dir__))
  s.resource_bundles = { 'NativeArcade' => resources }
end
