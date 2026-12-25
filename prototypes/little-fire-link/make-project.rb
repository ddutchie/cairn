# Writes the Xcode project to a new temporary folder and prints its path.
require "tmpdir"
require "xcodeproj"

output = Dir.mktmpdir("little-fire-link-")
entitlements = File.join(output, "LinkProbe.entitlements")
File.write(entitlements, <<~PLIST)
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict><key>com.apple.developer.game-center</key><true/></dict></plist>
PLIST
# A sandboxed Mac app also has to ask for the network, in both directions.
mac_entitlements = File.join(output, "LinkMac.entitlements")
sandbox = %w[app-sandbox network.client network.server].map { |key| "<key>com.apple.security.#{key}</key><true/>" }.join
File.write(mac_entitlements, File.read(entitlements).sub("</dict>", "#{sandbox}</dict>"))
path = File.join(output, "LinkProbe.xcodeproj")
project = Xcodeproj::Project.new(path)
sources = %w[LinkWire.swift LinkProbe.swift].map { |name| project.main_group.new_file(File.join(__dir__, name)) }
{ "LinkPhone" => [:ios, "17.0", "1,2"], "LinkTV" => [:tvos, "17.0", "3"], "LinkMac" => [:osx, "14.0", nil] }.each do |name, (platform, version, family)|
  target = project.new_target(:application, name, platform, version)
  target.add_file_references(sources)
  target.build_configurations.each do |configuration|
    configuration.build_settings.merge!(
      # One identifier for all, so they are one app to Game Center.
      "PRODUCT_BUNDLE_IDENTIFIER" => ENV.fetch("LINK_BUNDLE_ID", "com.cairn.alittlefire"),
      "SWIFT_VERSION" => "5.0",
      "CODE_SIGN_ENTITLEMENTS" => platform == :osx ? mac_entitlements : entitlements,
      "CODE_SIGN_STYLE" => "Automatic",
      "MARKETING_VERSION" => "1.0",
      "CURRENT_PROJECT_VERSION" => "1",
      "GENERATE_INFOPLIST_FILE" => "YES",
      "INFOPLIST_KEY_CFBundleDisplayName" => "Fire Link",
      "INFOPLIST_KEY_UIApplicationSceneManifest_Generation" => "YES",
      "INFOPLIST_KEY_UILaunchScreen_Generation" => "YES",
      "TARGETED_DEVICE_FAMILY" => family
    )
    # xcodeproj's template signs Mac targets for this machine only.
    configuration.build_settings["CODE_SIGN_IDENTITY"] = "Apple Development" if platform == :osx
  end
  scheme = Xcodeproj::XCScheme.new
  scheme.configure_with_targets(target, nil)
  scheme.save_as(path, name, true)
end
project.save
puts path
