# Writes the Xcode project for the signed Mac app into the folder given, and prints its path.
# The Apple TV app has its own project, ALittleFireTV.xcodeproj.
require "fileutils"
require "xcodeproj"

output = ARGV.fetch(0)
FileUtils.mkdir_p(output)
native = File.expand_path("../../mobile/modules/native-arcade/ios", __dir__)
entitlements = File.join(output, "ALittleFireMac.entitlements")
# The sandbox needs both directions for Game Center, and JavaScriptCore needs its compiler: without it the game costs four times as much.
keys = %w[com.apple.developer.game-center com.apple.security.app-sandbox com.apple.security.network.client com.apple.security.network.server com.apple.security.cs.allow-jit]
File.write(entitlements, <<~PLIST)
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict>#{keys.map { |key| "<key>#{key}</key><true/>" }.join}</dict></plist>
PLIST
path = File.join(output, "ALittleFireMac.xcodeproj")
FileUtils.rm_rf(path)
project = Xcodeproj::Project.new(path)
target = project.new_target(:application, "ALittleFireMac", :osx, "14.0")
app = %w[GameControllerDriver.swift GameLink.swift SaveStore.swift SoundEngine.swift PerfOverlay.swift main.swift].map { |name| File.join(__dir__, name) }
engine = %w[NativeRayScene.swift NativeGPUTimers.swift NativeGameScript.swift NativeGameView.swift NativeGameShaders.swift].map { |name| File.join(native, name) }
target.add_file_references((app + engine).map { |file| project.main_group.new_file(file) })
%w[NativeGame.js steam-logo.png].each { |name| target.resources_build_phase.add_file_reference(project.main_group.new_file(File.join(native, name))) }
# A folder reference: music and ambience have files of the same name.
audio = project.main_group.new_reference(File.join(__dir__, "AudioAssets"))
audio.last_known_file_type = "folder"
target.resources_build_phase.add_file_reference(audio)
target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(
    # The same as on Apple TV, so they are one app to Game Center.
    "PRODUCT_BUNDLE_IDENTIFIER" => "com.cairn.alittlefire",
    "DEVELOPMENT_TEAM" => "DA48HNTSEZ",
    "CODE_SIGN_STYLE" => "Automatic",
    "CODE_SIGN_IDENTITY" => "Apple Development",
    "CODE_SIGN_ENTITLEMENTS" => entitlements,
    "ENABLE_HARDENED_RUNTIME" => "YES",
    "SWIFT_VERSION" => "5.0",
    "MARKETING_VERSION" => "1.0",
    "CURRENT_PROJECT_VERSION" => "1",
    "GENERATE_INFOPLIST_FILE" => "YES",
    "INFOPLIST_KEY_CFBundleDisplayName" => "A Little Fire",
    "INFOPLIST_KEY_NSPrincipalClass" => "NSApplication"
  )
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(target, nil)
scheme.save_as(path, "ALittleFireMac", true)
puts path
