# Little Fire link test

A bare app for iPhone, Apple TV and Mac that answers phase 0 of [`MULTIPLAYER-PLAN.md`](../../shared/arcade/little-fire/MULTIPLAYER-PLAN.md): can they find each other through Game Center, and is the connection good enough to play over? It contains none of the game.

## Set up once

1. **App record.** In App Store Connect, create an app with the identifier `com.cairn.alittlefire`, on iOS, tvOS and macOS, and turn on Game Center for each. Nothing has to be submitted. The first signed build can register the identifier.
2. **Two Game Center accounts.** Every device in a match must be signed in as a different player. Check Settings, Game Center on the phone, System Settings, Game Center on the Mac, and Settings, Users and Accounts on the TV.

Use another identifier with `LINK_BUNDLE_ID=… ./build.sh …`.

## Build

```bash
./build.sh check
./build.sh phone sim
LINK_TEAM=<team id> ./build.sh phone <device id>
LINK_TEAM=<team id> ./build.sh tv <device id>
LINK_TEAM=<team id> ./build.sh mac
```

`xcrun devicectl list devices` shows the ids. Launching with `--auto` joins the queue without a button press.

## Run

| Step | What it answers |
| --- | --- |
| Press **Find players** on both | Do an iPhone and an Apple TV match, and how long does it take? |
| Leave both alone for two minutes | Delay and loss on the same Wi-Fi. Blocks of 1 KB to 256 KB go out after 25 seconds, to find the largest message |
| Repeat with the phone on mobile data | Delay and loss over the internet |
| Lock the phone for 5 seconds, then 60 | When does the TV notice, and does the phone come back by itself? |
| Switch away from the app on each | The same, for a call or the TV's home button |
| Press **Invite** on one | Do invitations reach the other kind of device? |
| Add a third device | Does everyone agree on the best host? |

## Read the results

Every device writes `Library/Caches/link-log.txt` and shows the newest lines first. Players are numbered, so the log holds no account names. Each device also logs a player code: two devices with the same code are signed in as the same player, and cannot match. To copy it off a device:

```bash
xcrun devicectl device copy from --device <device id> --domain-type appDataContainer --domain-identifier com.cairn.alittlefire --source Library/Caches/link-log.txt --destination link-log.txt
```

On the Mac the app also prints the log: `open --stdout link-mac.txt <path>/LinkMac.app`, with the path that `build.sh mac` ended on.

Every 10 seconds there is one line per player:

- **Round trip**: middle, 95% and worst, for fast and for guaranteed messages. The game aims to stay playable at 150 ms.
- **Snapshots lost**: the share of 15-a-second, 400-byte updates that never arrived. The game aims to cope with 5%.
- **Longest silence**: the largest gap between any two messages.
