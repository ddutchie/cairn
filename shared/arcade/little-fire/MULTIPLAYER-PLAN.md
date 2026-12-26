# A Little Fire — Multiplayer plan

Planning baseline: `2fe362f7`. **Status: phases 0 to 5 built.** Three nights have been played over Game Center on an Apple TV and a Mac, by autopilots. On 2026-12-25 a person on an iPhone Duo, with the app from TestFlight, joined the Mac's autopilot and played with it for about a minute and a half, until they chose to leave. No two people have yet played together. Names and numbers are proposals. Section 10 lists what needs a decision.

**Two or three people keep one fire alive.** Each plays a different hero. In the valley they split up: one feeds the fire, one chops, one helps the camps. Into the cave or up the world tree they go together, or not at all.

**Scope.** Only the dedicated A Little Fire apps, on iPhone, iPad and Apple TV. The world is always a generated one (`standalone-world.ts`). The game inside Cairn and Android stay single-player. Browsers play together through a small server of our own (`prototypes/little-fire-relay/`), but not yet with the apps. They share the simulation, so they must keep playing exactly as they do now.

## 1. From the title screen to the first log

The mode is called **Félag**, Old Norse for a fellowship: people who pool what they have.

| Step | What the player sees |
| --- | --- |
| Title | A new `FÉLAG` entry beside the solo run |
| Choose | `FIND PLAYERS` joins the queue. `INVITE FRIENDS` sends an invitation |
| Wait | "Sending word on the wind", with three stones round an unlit fire. One lights for each person found. Leaving is always one press |
| Two found | A 20-second countdown starts, so nobody waits forever for a third. A third person joining resets it to 10 |
| Heroes | Ranger, Mystic and Warden, one of each. First to pick gets it, and picks can change until everyone is ready |
| Start | The fire is lit and the run begins on day 1 |

- Nobody found after 60 seconds: offer to keep waiting or start a solo run.
- The Hearth Keeper stays solo. That class is balanced as a one-person army.
- Each player gets a Norse name for the run (`YRSA`, `KETIL`), shown over their hero in their own colour. No account names appear on screen.
- Players talk through quick calls and spoken bubbles, see "Talking to each other" below. There is no live voice chat.

### Talking to each other

**Decided: quick calls and spoken bubbles, no live voice.** Both appear as a speech bubble over the hero who said it, and at the edge of the screen when that hero is out of view.

- **Quick calls, for everyone.** A small ring: `HELP`, `COME HERE`, `FIRE IS LOW`, `GOING OUT`, `THANKS`. They work with touch, controller and Siri Remote.
- **Spoken bubbles, on iPhone, iPad and Mac.** Hold a button and speak, and the words appear over your hero. Letting go sends it. Sliding away cancels.
- **Only text leaves the device.** Speech is recognised on the device and the recording is thrown away. If the device cannot do that for the player's language, the button is hidden.
- **Apple TV shows bubbles and sends quick calls.** Apps have no way we found to use the Siri Remote's microphone. A nearby iPhone or iPad can act as one, which could follow later.
- **The microphone is asked for on the first hold**, never at the title. Saying no leaves the quick calls.
- **One line, short.** About 60 characters, shown for around five seconds, and one bubble per hero at a time.

Free speech between strangers needs care, since Apple's rules for user content ask for filtering, reporting and blocking:

- **Proposed: spoken bubbles only when the whole group came through `INVITE FRIENDS`.** Anyone from the queue makes it quick calls only.
- Words are filtered before they are sent and again before they are shown. Any player can be muted or reported from the pause menu.
- Game Center says when a player may not communicate (`isPersonalizedCommunicationRestricted`, always true for underage accounts). They neither send nor see spoken bubbles.

**Why not live voice:** GameKit's own voice chat is marked "No longer supported" from iOS 18, tvOS 18 and macOS 15. We would have to build the echo handling, mixing, muting and recovery from lost audio ourselves, and it would add work and heat.

## 2. Going into the cave or the world tree

**Decided: all or nothing.** Everyone says yes and the whole group goes, or nobody does.

1. Someone uses the cave mouth or the root. They wait at the door.
2. Everyone else gets a message without their game stopping, so they can finish feeding the fire or a camp trade: **"YRSA wants to enter the cavern. YES / NO"**. It shows who has answered.
3. When all have said yes, a five-second countdown runs, everyone is gathered at the door and the group enters together.
4. One `NO`, or no answer in 20 seconds, calls it off. The caller sees who was not ready and can ask again after 30 seconds.

Rules around it:

- **One trip a day for the whole group**, as in the solo game. The message says that it uses today's trip.
- **The dream camp stays free.** The root asks once, and choosing a branch asks again, since that is where the trip is spent.
- **The lantern takes fire from home.** The branch message shows the cost: "takes 20 from the fire".
- **Leaving early** is the same yes or no question. Nobody goes home alone.
- A player who has lost connection is not counted. Someone who is down must be lifted before the question can be asked.

## 3. What happens at home meanwhile

**The valley stands still, as it does today.** A full day and night lasts 90 seconds, so a valley that kept running would go through several nights during one long trip. With nobody left at home, the fire, foes and clock all wait (`suspendSurface` in `sim.ts`), and the group comes back to the same moment of the day.

The fire and the camps are therefore shared work between trips. The daylight before a trip is short, about 50 seconds, so the group has to agree on what gets done before the door.

## 4. Falling, sharing and stopping

| Topic | Rule |
| --- | --- |
| Falling | At zero health a hero falls and can be lifted by a friend standing close for 3 seconds. After 30 seconds alone they wake at the fire at the next dawn. Inside a cave or realm they stay down until lifted or the trip ends |
| Losing | The fire goes out, or everyone in the valley is down |
| Failed trip | Everyone inside is down: they wake at home, as now |
| Wood | Carried by each hero. The fire is shared |
| Camp upgrades | Paid by one, enjoyed by all |
| Weapons, outfits, relics | Each hero's own. Everyone gets their own pick from a chest, so nobody races for it |
| Oaths | Everyone picks at dawn. Most picks win, and the seed breaks ties |
| Score | One shared score |

**Nothing one player does may stop the others.** Trades, the map, the hero sheet, settings and story cards currently freeze the world. In a group they open over a live game for that player only. Freeze-frames and slow motion on big kills are switched off. The act cards at dawn become a shared 20-second pause that ends early when all are ready.

## 5. Scaling with the number of players

Starting values for tuning. One player must match today's game exactly.

| | 1 | 2 | 3 |
| --- | --- | --- | --- |
| Raiders per night (`raidersForNight`) | ×1 | ×1.5 | ×1.9 |
| Raiders alive at once (now 5 to 8) | +0 | +3 | +5 |
| Boss health | ×1 | ×1.7 | ×2.3 |
| Fire burn | ×1 | ×1.15 | ×1.3 |
| Ordinary foe health and damage | ×1 | ×1 | ×1 |
| Foe health in caves and realms | ×1 | ×1.4 | ×1.75 |

- More foes instead of tougher ones, so each hero's hits still feel the same. Caves and realms are the exception: their rooms are laid out for a set number of foes, so those foes have more health instead.
- Caves and realms use the same number of players, fixed when the group enters.
- When someone leaves, the next wave uses the new number. A wave already running does not change.
- Foes that hunt heroes take the nearest standing one, and hold that choice briefly so they don't flicker between two.

## 6. How the devices stay in step

**Recommendation: one player's device runs the game and the others follow it**, connected through Apple's Game Center. That needs no server of ours.

Apple lists real-time matches for iOS, iPadOS and tvOS, with queues, invitations, fast and guaranteed messages, a way to pick the best host, and adding players to a running match.

- **Every device builds the world itself** from the shared seed, so only changes are sent.
- **The host** runs the simulation at its usual rate and sends positions about 15 times a second. Hits, pickups, trades and answers go as guaranteed messages.
- **Your own hero moves at once** on your device and is corrected gently if the host disagrees. Everything else is drawn about a tenth of a second behind, to stay smooth.
- **Guests send intentions** ("moving this way", "strike"), never results. The host checks them.

**Checked for this plan.** I ran three seeds in the engines behind the browser, the Mac and the Apple apps:

| Check | Result |
| --- | --- |
| World layout, about 1,500 objects per seed | Identical to a tenth of a unit |
| 3,000 steps of night 5 on autopilot | Same hero position, foe count, fuel and score at all three sampled moments |
| Exact numbers underneath | Different between engines, as are `sin`, `atan2` and `hypot` |

Building the world locally therefore looks safe. Having every device run the full game from shared inputs is tempting, but I advise against it. One small difference would split the game for good, and everyone would wait for the slowest connection.

**Cost to the host.** On a Mac without compiled code, a step averaged 0.08 ms on night 8. That is small next to drawing. The test averaged one or two live foes, so it must be repeated with three heroes, full waves and a cave, on a phone and on the Apple TV.

**When someone drops:**

- A guest gets 60 seconds to come back. Their hero sits by the fire, safe. The existing autopilot could play it later on.
- A locked phone slows down after about a minute, so a locked host hands over early. If the host leaves, another device takes over from the last copy of the run. A saved run is about 14 KB at night 8, so sending one every few seconds is reasonable. The save covers the valley only, so a live cave or realm needs its own copy.
- Group runs never touch the solo save.
- Friends can be bots: `PLAY WITH A BOT` starts a group run at once with one or two of them and no link (`Fellowship.playWithHelpers`). A helper keeps by the player on trips, comes when called, and never decides when to go. With bots alone the world waits behind panels, as in a solo run.

### Measured with a Mac, an iPhone and an Apple TV

Two matches on 2026-12-25, all at home: Mac with iPhone for nearly seven minutes, and Mac with Apple TV for 40 seconds. iPhone with Apple TV was not tried directly, since both use one account, but each matches the Mac under the same identifier. Details in `prototypes/little-fire-link/`.

| Measure | Result |
| --- | --- |
| Time to find each other | 6 to 18 seconds |
| Fast message, there and back | 40 to 45 ms typical, about 110 ms for the slowest 5%, on both |
| Guaranteed message, there and back | 45 ms typical, 165 ms at worst |
| Updates lost, at 15 a second | None with the iPhone. One in about 600 with the Apple TV |
| Largest message that arrived | 64 KB, in 140 to 270 ms there and back |
| 100 KB and 256 KB messages | Never arrived, **and no error was given** |
| Phone locked for 7, 24 and 76 seconds | The match held and the phone kept answering. The worst gap was 0.7 seconds. After about a minute it sent roughly half as often |
| App closed on the phone | The Mac was told 0.2 seconds later |
| Best host | The Mac over the iPhone, and the Apple TV over the Mac. Both sides agreed |
| Largest direct match | 16 players |

Keep every message under 64 KB and have the game confirm the important ones itself. A saved run, at about 14 KB, fits in one.

Two failures to plan for, both seen here:

- **A match with nobody in it.** The Mac was paired with a TV session that had just been closed, and waited without an error. If nobody connects within about 10 seconds, leave and rejoin the queue.
- **A passing refusal.** Joining failed once with "not signed in to iCloud" and worked 11 seconds later. Retry before showing an error.

### Not yet known

- **Mobile data, a lost connection and three players.** Not tested yet.
- **Whether a released app may also keep running while locked.** This was a development build started from the Mac. A TestFlight build would show it.
- **The phone app.** Built from `prototypes/little-fire-tv/` with the same identifier as the Apple TV and Mac apps, for iPhone and iPad. The EDR prototype stays as the bench for graphics tests. It runs on a real iPhone Duo from TestFlight. Heat over a long session is not measured yet.

If Game Center cannot match the two, the fallback is a small relay of our own. Keep the connection behind one interface so the game does not care. That interface would also allow Android later.

## 7. What changes in the code

- **One hero becomes a list (done in phase 1).** Each player is a `Player` (`player.ts`): body, class, gear, relics, chill, walking target. `sim.players` holds them and `sim.local` is this device's own. The sim works on one at a time through `asPlayer`, and `sim.hero`, `sim.weapon` and the rest always mean the one being worked on. Menus, keys and touch stay on the sim, since they only exist on the device showing them.
- **Systems already ask for what they need** through `systems/ctx.ts`. That is where "which hero" gets answered: the one acting, the nearest, or all of them.
- **Only one place is live at a time**, as now. `suspendSurface` and its restore step must set aside and return every hero, not just one.
- **"Mine" is separate from "the game's".** The camera, sound, HUD, vibration and panels follow the local player.
- **Drawing** needs up to three heroes, name tags, arrows to friends off screen, and the falling and lifting poses. Three heroes' lights must fit the existing light budget.

## 8. Build order

Each phase ends in something that can be played or measured. The solo game stays shippable throughout.

- [x] **0. Prove the connection.** Two bare test apps, iPhone and Apple TV, find each other through Game Center and pass messages. Built in `prototypes/little-fire-link/`, with a Mac version as an extra player. All three kinds of device match and exchange messages. Mobile data is still to test. *Done when* they match, delay and loss are recorded, and a locked phone's behaviour is known.
- [x] **1. A list of heroes.** Refactor only. Every hero in the list walks, chills, reveals the map and gets the group's upgrades; a friend steers by their own input. The play, world and picture fingerprints and all realm playthroughs are unchanged. Script work read 45.3 million instructions a frame against 45.1 before (0.4%), with no change in time per frame.
  - Left for phase 2: foes only see the local hero, a friend is not drawn, and pickups, sounds, falling and attacks assume the local hero. Caves and realms step only the local hero until phase 3. A save holds only the local hero until phase 6.
- [x] **2. Two heroes on one device.** The second is driven by the autopilot. Adds foe targeting, falling and lifting, scaling and panels that don't freeze the world. *Done when* a two-hero run reaches dawn of day 4. Autopilot groups of two and three reach dawn of day 12 in every world tried (`scripts/arcade-play/group-run.ts`; `group-shot.ts` draws one). The solo fingerprints and realm playthroughs are unchanged, and script work still reads 45.3 million instructions a frame.
  - A group has no camera cutaways (the card or banner comes alone, as under Reduce Motion), no slow motion and no fireside rest with a penguin, since each would hold the world for everyone. A group's run is never saved over the player's solo run.
  - Left for phase 4: the local player alone picks the oath and closes the dawn card, until there are other players' answers to count.
  - Left for phase 7: the autopilots never fall by themselves, so the scaling numbers still need people to test them.
- [x] **3. Trips together.** The yes or no message, gathering at the door, and caves and realms with several heroes. *Done when* two heroes clear a cave and one realm, and return to the valley exactly as they left it. Autopilot groups of two and three clear all six realms and most caverns (`scripts/arcade-play/group-trip.ts`), and `trips.test.ts` compares the valley before and after. Solo play is unchanged.
  - Answers: tap YES or NO, `Y` and `N` on a keyboard, RB and LB on a controller, PLAY and BACK on the Siri Remote. While a question is open those buttons do nothing else.
  - The group shares one lantern's ember. In a cave one chamber fights at a time, wherever the heroes are. Everyone takes their own relic and gear, and the trip ends once all have chosen. Hel bargains with whoever asked to go home.
  - Left for phase 4: a friend's answer comes from their autopilot until there are other devices.
  - Left for phase 7: the cavern and realm health numbers come from autopilot runs, and need people to test them.
- [x] **4. Play over the network.** Host, guests, own-hero movement and guaranteed messages, tested first with simulated delay and loss in one process. *Done when* a phone and an Apple TV finish night 3 together.
  - Built in `net/`: the host runs the whole game, a guest moves its own hero at once and shows the rest as the host tells it. Over a pretend connection with 75 to 115 ms delay each way and 5% loss, autopilot groups of three play ten minutes of valley, a cavern and all six realms, and end with the same state on every device (`npm run arcade:net`). It takes 16 to 33 KB a second for each guest.
  - An Apple TV and a Mac found each other through Game Center and played three nights together, to day 4, in five minutes: the autopilots' health, wood, foes and score agreed all the way, and the guest's own hero was never corrected by more than 16 pixels. A phone stands in the plan, but the iPhone app does not have the connection yet.
  - Apple TV put up its screensaver in the middle of the first two runs, which stops the game for everyone. The apps now keep the screen awake while a group is together.
  - A device silent for 15 seconds is taken for gone. The autopilot takes over a guest's hero; without the host everyone returns to the title until phase 6.
  - The Mac needs its signed app for this: `node scripts/run-little-fire-tv.js --app`. `--felag` lets the autopilot find a group and play, on either device.
- [x] **5. Queue, invitations and heroes.** The Félag screens for touch, controller and Siri Remote. *Done when* three strangers can go from title to day 1 without help.
  - Built in `net/felag.ts` (what each press does) and `passes/hud/felag.ts` (the drawing). The game's font has no É, so it reads `FELAG`. A test takes a touch player, a controller and a Siri Remote from the title to day 1; three real strangers have not tried it.
  - Quick calls come with this phase. The button at the left, `V`, LT or BACK on the Siri Remote puts them up; a flick up, left, down or right says one, and OK says `THANKS`. The world goes on meanwhile.
  - The way out of a group is under the calls, and asks twice. When the host leaves it ends for everyone, until phase 6.
  - An accepted invitation sets a solo run aside; it waits on the title again afterwards.
  - Left: `INVITE FRIENDS` opens Game Center's own screen, which nobody has sent or accepted a real invitation through yet. The iPhone app has found the Mac and played with it from a real Duo. Folding and unfolding have been tried in the simulator only.
- [ ] **5a. Two players on one screen.** An Apple TV or a Mac with two controllers. *Done when* two people can play from the title to day 4 on the Apple TV at a steady frame rate. It plays on a Mac; two people have not tried it, and the Apple TV has not been timed.
  - Each player has a copy of the game, in a view of its own. The second is a guest of the first, as if they were online, and the app passes the text from one to the other (`prototypes/little-fire-tv/Couch.swift`). So everything built for friends online holds here: own hero, own menu, trips asked of both, falling and lifting.
  - The first copy decides how the screen is shared (`net/couch.ts`). *Whole*: the title, choosing heroes and the end. *Joined*: one camera follows the middle and pulls back as they part; the first copy draws the world, and the second only its own player's words and buttons over the right half. *Split*: beyond that, each draws its own half. Caves and realms work the same way with a camera of their own (`trip-camera.ts`), which also splits when one stands much higher than the other, or the second under a bridge; it does not turn to a chest that one of them opens. With a friend near, every camera draws back a little (`TOGETHER`), on one screen or on two devices, and heroes ease apart rather than stand in one spot (`giveWay` in `sim.ts`). It joins again only once they are clearly closer.
  - A second controller joins from the title with A. A Siri Remote is a controller too, so one player can use it. On a Mac, `⌘2` on the title gives the second player the keyboard.
  - `couch-shot.ts` draws the screens; `--couch` lets two autopilots play, and `--shots N --shots-to DIR` takes a picture of each view every N seconds.
  - Left: friends online cannot join two at one screen.
- [ ] **5b. Spoken bubbles.** First a small test on the iPhone: how well speech is recognised over the game's own sound, and what it costs in heat. Then the hold button, filter, mute and report. *Done when* two friends can hold a conversation in bubbles during a night, and a restricted account sees none.
- [ ] **6. Dropping and coming back.** Rejoining and host takeover, in the valley and in a cave. *Done when* killing the host app at any moment keeps the run alive.
- [ ] **7. Balance and heat.** Full twelve-night runs with two and three people, tuning section 5. *Done when* the Apple TV holds its frame rate and temperature as host and as guest.

Phases 1 to 3 need no network. If phase 0 fails, they still stand and only the connection changes.

## 9. Tests to add

- Same seed, one player: fingerprint identical to the solo game.
- Host and guest agree on health, fuel, foes, wood and score after 10 simulated minutes with 150 ms delay and 5% loss.
- Every answer to the door message: all yes, one no, no answer, caller cancels, caller falls, someone disconnects, and two doors used at once.
- After a trip, the clock, fire, foes and drops are exactly as they were. Someone disconnects inside a cave.
- A spoken bubble never reaches or leaves a restricted, muted or queue-matched player, and an over-long or filtered line is handled on both sides.
- A guest cannot pick up, trade or strike anything their hero could not reach.

## 10. Decisions needed

| Question | Recommendation |
| --- | --- |
| Can one `NO` stop a trip? | **Decided: yes.** All or nothing, and the valley waits |
| Does no answer count as no? | Yes, so nobody is pulled away from a camp unasked |
| May two people play the same hero? | No, one of each |
| Can someone join a run already under way? | Not at first, only rejoin. Joining at dawn could follow |
| What is it called? | Félag. Check the game's font has É, otherwise `FELAG` |
| Can players talk? | **Decided: quick calls and spoken bubbles.** No live voice |
| Who may use spoken bubbles? | Only groups of invited friends at first. Queue groups get quick calls |
| How do reports reach us, and who answers them? | Open. Needed before spoken bubbles ship |
| Android? | Later. Game Center is Apple only, so it needs our own relay |

## Sources

- Apple: [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), section 1.2. Voice chat, speech and microphone support were read from the 27.3 SDK headers
- Apple: [GKMatch](https://developer.apple.com/documentation/gamekit/gkmatch), [GKMatchmaker](https://developer.apple.com/documentation/gamekit/gkmatchmaker), [finding players](https://developer.apple.com/documentation/gamekit/finding-multiple-players-for-a-game), [exchanging data](https://developer.apple.com/documentation/gamekit/exchanging-data-between-players-in-real-time-games)
