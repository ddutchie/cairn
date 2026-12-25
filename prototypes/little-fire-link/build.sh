#!/bin/zsh
# build.sh check                 test the message code on this Mac
# build.sh phone|tv sim          build for the simulator
# build.sh phone|tv <device id>  build signed, then install on that device
# build.sh mac                   build signed, then install in ~/Applications
set -e
cd "${0:h}"
OUT="${TMPDIR%/}/little-fire-link"; mkdir -p "$OUT"
if [[ $1 == check ]]; then
  xcrun swiftc -parse-as-library LinkWire.swift check.swift -o "$OUT/check"; exec "$OUT/check"
fi
case $1 in
  phone) scheme=LinkPhone; os=iOS; sdk=iphone ;;
  tv) scheme=LinkTV; os=tvOS; sdk=appletv ;;
  mac) scheme=LinkMac; os=macOS; sdk=mac; set -- mac here ;;
  *) sed -n 2,5p "$0:t"; exit 1 ;;
esac
[[ -n $2 ]] || { sed -n 2,5p "$0:t"; exit 1; }
# The xcodeproj gem comes with CocoaPods.
gems=(/opt/homebrew/Cellar/cocoapods/*/libexec(N))
project=$(GEM_HOME=${gems[-1]} /opt/homebrew/opt/ruby/bin/ruby make-project.rb | tail -1)
log="$OUT/$1-$2.log"; products="$OUT/$1"
if [[ $2 == sim ]]; then args=(-configuration Debug -destination "generic/platform=$os Simulator"); app="$products/Build/Products/Debug-${sdk}simulator/$scheme.app"
else
  destination="id=$2"; app="$products/Build/Products/Release-${sdk}os/$scheme.app"
  [[ $1 == mac ]] && destination="platform=macOS,arch=$(uname -m)" app="$products/Build/Products/Release/$scheme.app"
  args=(-configuration Release -destination "$destination" DEVELOPMENT_TEAM=${LINK_TEAM:?set LINK_TEAM to your Apple team id} -allowProvisioningUpdates)
fi
xcodebuild -project "$project" -scheme $scheme $args -derivedDataPath "$products" build > "$log" 2>&1 || { grep "error:" "$log" | sort -u | head; echo "see $log"; exit 1; }
if [[ $1 == mac ]]; then
  # Game Center refused a Mac app run from the temporary folder: it could not read the version.
  installed="$HOME/Applications/$scheme.app"; mkdir -p "$HOME/Applications"; rm -rf "$installed"; ditto "$app" "$installed"; app="$installed"
fi
echo "$app"
[[ $2 == sim || $1 == mac ]] || xcrun devicectl device install app --device "$2" "$app"
