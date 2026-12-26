# Writes the Xcode project for the Mac and iPhone apps that can play with friends into the
# folder given, and prints its path. The Apple TV app has its own project, ALittleFireTV.xcodeproj.
require "fileutils"
require "json"
require "xcodeproj"

output = ARGV.fetch(0)
FileUtils.mkdir_p(output)
module_dir = File.expand_path("../../mobile/modules/native-arcade", __dir__)
native = File.join(module_dir, "ios")
here = ->(names) { names.map { |name| File.join(__dir__, name) } }
engine = %w[NativeRayScene.swift NativeGPUTimers.swift NativeGameScript.swift NativeGameView.swift NativeGameShaders.swift].map { |name| File.join(native, name) }
shared = here.(%w[GameControllerDriver.swift GameLink.swift SaveStore.swift SoundEngine.swift])

# The Mac's sandbox needs both directions for Game Center, and JavaScriptCore needs its compiler: without it the game costs four times as much.
sandbox = %w[com.apple.security.app-sandbox com.apple.security.network.client com.apple.security.network.server com.apple.security.cs.allow-jit]
plist = lambda do |name, body|
  File.join(output, name).tap do |path|
    File.write(path, <<~PLIST)
      <?xml version="1.0" encoding="UTF-8"?>
      <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
      <plist version="1.0"><dict>#{body}</dict></plist>
    PLIST
  end
end
entitlements = ->(name, keys) { plist.("#{name}.entitlements", ["com.apple.developer.game-center", *keys].map { |key| "<key>#{key}</key><true/>" }.join) }

path = File.join(output, "ALittleFire.xcodeproj")
FileUtils.rm_rf(path)
project = Xcodeproj::Project.new(path)
files = Hash.new { |known, file| known[file] = project.main_group.new_file(file) }
# A folder reference: music and ambience have files of the same name.
audio = project.main_group.new_reference(File.join(__dir__, "AudioAssets"))
audio.last_known_file_type = "folder"

add = lambda do |name, platform, version, sources, resources, settings|
  target = project.new_target(:application, name, platform, version)
  target.add_file_references(sources.map { |file| files[file] })
  resources.each { |file| target.resources_build_phase.add_file_reference(files[file]) }
  target.resources_build_phase.add_file_reference(audio)
  target.build_configurations.each do |configuration|
    configuration.build_settings.merge!({
      # The same as on Apple TV, so they are one app to Game Center.
      "PRODUCT_BUNDLE_IDENTIFIER" => "com.cairn.alittlefire",
      "DEVELOPMENT_TEAM" => "DA48HNTSEZ",
      "CODE_SIGN_STYLE" => "Automatic",
      "MARKETING_VERSION" => "1.0",
      "CURRENT_PROJECT_VERSION" => "1",
      "GENERATE_INFOPLIST_FILE" => "YES",
      "INFOPLIST_KEY_CFBundleDisplayName" => "A Little Fire",
      "INFOPLIST_KEY_LSApplicationCategoryType" => "public.app-category.games",
      # Only Game Center's own encryption, so App Store Connect need not ask about it for every build.
      "INFOPLIST_KEY_ITSAppUsesNonExemptEncryption" => "NO"
    }.merge(settings))
  end
  target
end

# The phone's icon in the sizes a Mac wants.
icons = File.join(output, "Mac.xcassets")
FileUtils.rm_rf(icons)
FileUtils.mkdir_p(File.join(icons, "AppIcon.appiconset"))
images = [16, 32, 128, 256, 512].product([1, 2]).map do |size, scale|
  name = "#{size}@#{scale}x.png"
  system("sips", "-z", *[(size * scale).to_s] * 2, File.join(__dir__, "Phone.xcassets/AppIcon.appiconset/icon.png"),
         "--out", File.join(icons, "AppIcon.appiconset", name), out: File::NULL) or abort "Could not size the Mac icon"
  { filename: name, idiom: "mac", size: "#{size}x#{size}", scale: "#{scale}x" }
end
info = { author: "xcode", version: 1 }
File.write(File.join(icons, "Contents.json"), JSON.generate({ info: info }))
File.write(File.join(icons, "AppIcon.appiconset/Contents.json"), JSON.generate({ images: images, info: info }))

script, logo = %w[NativeGame.js steam-logo.png].map { |name| File.join(native, name) }
mac = add.("ALittleFireMac", :osx, "14.0", shared + here.(%w[Couch.swift PerfOverlay.swift main.swift]) + engine, [script, logo, icons, *here.(%w[PrivacyInfo.xcprivacy])], {
  "ASSETCATALOG_COMPILER_APPICON_NAME" => "AppIcon",
  "CODE_SIGN_IDENTITY" => "Apple Development",
  "CODE_SIGN_ENTITLEMENTS" => entitlements.("ALittleFireMac", sandbox),
  "ENABLE_HARDENED_RUNTIME" => "YES",
  "SWIFT_VERSION" => "5.0",
  "INFOPLIST_KEY_NSPrincipalClass" => "NSApplication"
})

# On the phone the game runs in Hermes, from the copy CocoaPods fetched for the Cairn app (`npx pod-install` in mobile/).
hermes = File.expand_path("../../mobile/ios/Pods/hermes-engine/destroot", __dir__)
bytecode = File.join(output, "NativeGame.hbc")
abort "Could not compile NativeGame.js for Hermes" unless system(File.join(hermes, "bin/hermesc"), "-O", "-w", "-emit-binary", "-out", bytecode, script)
runtime = %w[HermesRuntime.mm HermesEngine.swift].map { |name| File.join(module_dir, "hermes", name) }
phone = add.("ALittleFirePhone", :ios, "17.0", shared + here.(%w[PhoneHaptics.swift phoneApp.swift]) + engine + runtime,
             [script, bytecode, logo, *here.(%w[Phone.xcassets PrivacyInfo.xcprivacy])], {
  "CODE_SIGN_ENTITLEMENTS" => entitlements.("ALittleFirePhone", []),
  "SWIFT_VERSION" => "6.0",
  "SWIFT_OBJC_BRIDGING_HEADER" => File.join(module_dir, "hermes/Hermes-Bridging-Header.h"),
  "HEADER_SEARCH_PATHS" => ["$(inherited)", File.join(hermes, "include")],
  "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
  "CLANG_ENABLE_OBJC_ARC" => "YES",
  "LD_RUNPATH_SEARCH_PATHS" => ["$(inherited)", "@executable_path/Frameworks"],
  "ASSETCATALOG_COMPILER_APPICON_NAME" => "AppIcon",
  "TARGETED_DEVICE_FAMILY" => "1,2",
  "INFOPLIST_KEY_UIApplicationSceneManifest_Generation" => "YES",
  "INFOPLIST_KEY_UILaunchScreen_Generation" => "YES",
  "INFOPLIST_KEY_UIStatusBarHidden" => "YES",
  "INFOPLIST_KEY_UISupportedInterfaceOrientations" => %w[Portrait PortraitUpsideDown LandscapeLeft LandscapeRight].map { |way| "UIInterfaceOrientation#{way}" }.join(" ")
})
framework = project.frameworks_group.new_file(File.join(hermes, "Library/Frameworks/universal/hermesvm.xcframework"))
phone.frameworks_build_phase.add_file_reference(framework)
embed = phone.new_copy_files_build_phase("Embed Frameworks")
embed.symbol_dst_subfolder_spec = :frameworks
embed.add_file_reference(framework).settings = { "ATTRIBUTES" => %w[CodeSignOnCopy RemoveHeadersOnCopy] }

project.save
[mac, phone].each do |target|
  scheme = Xcodeproj::XCScheme.new
  scheme.configure_with_targets(target, nil)
  scheme.save_as(path, target.name, true)
end
puts path
