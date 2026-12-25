require "tmpdir"
require "xcodeproj"

output = Dir.mktmpdir("cairn-edr-")
project_path = File.join(output, "CairnEDR.xcodeproj")
asset = File.expand_path("../../src/webview-assets/gpu-arcade-assets.ts", __dir__)
html, result = IO.popen(["node", "-e", "process.stdout.write(require(process.argv[1]).GPU_ARCADE_HTML)", asset], &:read), $?
abort "Could not load the generated arcade bundle" unless result.success?
root = File.expand_path("../../..", __dir__)
module_dir = File.expand_path("../../modules/native-arcade", __dir__)
esbuild = File.join(root, "node_modules/esbuild")
def bundle(esbuild, entry)
  js = IO.popen(["node", "-e", "process.stdout.write(require(process.argv[1]).buildSync({entryPoints:[process.argv[2]],bundle:true,write:false,format:'iife'}).outputFiles[0].text)", esbuild, entry], &:read)
  abort "Could not bundle #{entry}" unless $?.success?
  js
end
prelude = bundle(esbuild, File.join(__dir__, "GameBridge.js"))
simulation_path = File.join(output, "NativeSimulation.js")
File.write(simulation_path, bundle(esbuild, File.join(__dir__, "NativeSimulation.js")))
native_game_path = File.join(output, "NativeGame.js")
File.write(native_game_path, bundle(esbuild, File.join(module_dir, "js/NativeGame.js")))
# The game runs in Hermes, from the copy CocoaPods fetched for the app (`npx pod-install` in mobile/).
hermes = File.join(root, "mobile/ios/Pods/hermes-engine/destroot")
bytecode_path = File.join(output, "NativeGame.hbc")
abort "Could not compile NativeGame.js for Hermes" unless system(File.join(hermes, "bin/hermesc"), "-O", "-w", "-emit-binary", "-out", bytecode_path, native_game_path)
sky_table_path = File.join(output, "SkyTable.json")
sky_js = IO.popen(["node", "-e", "process.stdout.write(require(process.argv[1]).buildSync({entryPoints:[process.argv[2]],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text)", esbuild, File.join(__dir__, "SkyTable.ts")], &:read)
abort "Could not bundle SkyTable.ts" unless $?.success?
File.write(sky_table_path, IO.popen(["node", "-"], "r+") { |io| io.write(sky_js); io.close_write; io.read })
abort "Could not build SkyTable.json" unless $?.success?
game_path = File.join(output, "LittleFire.html")
File.write(game_path, html.sub("initial-scale=1", "viewport-fit=cover,initial-scale=1").sub("<body>") { "<body><script>#{prelude}</script>" })
# ProMotion iPhones cap apps at 60 Hz without this key.
info_path = File.join(output, "Info.plist")
File.write(info_path, <<~PLIST)
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict><key>CADisableMinimumFrameDurationOnPhone</key><true/></dict></plist>
PLIST
project = Xcodeproj::Project.new(project_path)
target = project.new_target(:application, "CairnEDR", :ios, "17.0")
local_swift = %w[EDRPrototype.swift NativeSimulationProbe.swift SkyLab.swift ../../../prototypes/little-fire-tv/PhoneHaptics.swift].map { |filename| File.expand_path(filename, __dir__) }
module_swift = %w[NativeGameView.swift NativeGameShaders.swift NativeGameScript.swift NativeRayScene.swift NativeGPUTimers.swift SoundEngine.swift].map { |filename| File.join(module_dir, "ios", filename) }
hermes_sources = %w[HermesRuntime.mm HermesEngine.swift].map { |filename| File.join(module_dir, "hermes", filename) }
target.add_file_references((local_swift + module_swift + hermes_sources).map { |path| project.main_group.new_file(path) })
target.resources_build_phase.add_file_reference(project.main_group.new_file(File.join(__dir__, "FrameSource.html")))
target.resources_build_phase.add_file_reference(project.main_group.new_file(game_path))
target.resources_build_phase.add_file_reference(project.main_group.new_file(simulation_path))
target.resources_build_phase.add_file_reference(project.main_group.new_file(native_game_path))
target.resources_build_phase.add_file_reference(project.main_group.new_file(bytecode_path))
target.resources_build_phase.add_file_reference(project.main_group.new_file(sky_table_path))
framework = project.frameworks_group.new_file(File.join(hermes, "Library/Frameworks/universal/hermesvm.xcframework"))
target.frameworks_build_phase.add_file_reference(framework)
embed = target.new_copy_files_build_phase("Embed Frameworks")
embed.symbol_dst_subfolder_spec = :frameworks
embed.add_file_reference(framework).settings = { "ATTRIBUTES" => %w[CodeSignOnCopy RemoveHeadersOnCopy] }
# A folder reference: music and ambience have files of the same name.
audio = project.main_group.new_reference(File.realpath(File.join(module_dir, "ios/AudioAssets")))
audio.last_known_file_type = "folder"
target.resources_build_phase.add_file_reference(audio)
target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(
    "PRODUCT_BUNDLE_IDENTIFIER" => "dev.cairn.edr-prototype",
    "SWIFT_VERSION" => "6.0",
    "SWIFT_OBJC_BRIDGING_HEADER" => File.join(module_dir, "hermes/Hermes-Bridging-Header.h"),
    "HEADER_SEARCH_PATHS" => ["$(inherited)", File.join(hermes, "include")],
    "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
    "CLANG_ENABLE_OBJC_ARC" => "YES",
    "LD_RUNPATH_SEARCH_PATHS" => ["$(inherited)", "@executable_path/Frameworks"],
    "GENERATE_INFOPLIST_FILE" => "YES",
    "INFOPLIST_KEY_CFBundleDisplayName" => "Cairn EDR",
    "INFOPLIST_KEY_UIApplicationSceneManifest_Generation" => "YES",
    "INFOPLIST_KEY_UILaunchScreen_Generation" => "YES",
    "INFOPLIST_FILE" => info_path,
    "TARGETED_DEVICE_FAMILY" => "1,2",
    "CODE_SIGN_STYLE" => "Automatic"
  )
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(target, nil)
scheme.save_as(project_path, "CairnEDR", true)
puts project_path
