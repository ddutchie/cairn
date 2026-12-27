# The Workspace

An idle office that mirrors the open workspace. It isn't a game with a score: you leave it open and watch your work happen in it. Plan and later phases: `docs/plans/the-workspace.md`.

## The room

- **One room is the workspace.** The back wall has windows (as many as fit either side of the clock and the done board, narrower on a phone), a done board and a clock hung above the paper bin, with the printer to the right. Planters stand in front of the windows, alternating sides so a few spread across the room, never in front of the done board or crowding the bin and printer; one in a sunbeam throws its shadow into it. A phone's short wall left of the clock still gets a narrow window. The coffee machine and the water cooler stand in the bottom-right corner, on the front strip; the robot's charging pad sits on the same strip, bottom left, with the waist-high robot docked on it.
- **Each project is a desk.** Busiest projects come first. A desk's paper pile grows with its open tasks: one voxel layer each up to four, then one per two, capped at ten. Its book pile grows with its notes the same way, capped at eight. A red tab on the pile means a card is overdue. The desk's front edge is in the project's colour, and its name tag floats below it.
- **People sit where they're busiest.** Each assignee sits at the project where they hold the most cards in progress. The busiest people choose first, and a second person on the same project stands beside the desk. Unassigned work in progress brings the contractor, in hi-vis. A lit monitor means somebody is working there.
- **Idle life.** Seated people get up every 10–35 seconds to go to the coffee machine, the water cooler or a colleague's desk. Everyone — workers, robot, janitor, cat — walks the same walkability map (`routeFree` over `walkBlocks`, rebuilt from the placed desks, machines, planters and wall margins on every trip, with string-pulled legs and a last step onto the exact chair or machine), never through a desk, and comes back. At dusk the day crew streams out through the main entrance in the right wall instead of vanishing (`leaving` on the worker, `doorOpen` holding its door open with a cool spill), and at dawn they walk back in and sit down; new hires walk in the same way, and whoever stays late is spared the walk. In-flight walks re-route when the floor re-lays, and soft body separation keeps walkers from stacking. The manager never walks and his office shows no door: a woven MGR mat halfway down the side wall marks a hidden sliding panel (a seam in the side wall), with constant blind-slat window light slanting onto the boards by day, baked into the floor. On his cadence, or tapped, the blinds part first — his shadow swaying behind the slats with one line (`stir`) — then the panel opens and he bursts out with warm light and his shadow stretching in it (`peekManager`/`stepManager`, office-quips plus workspace-aware lines from `managerLine`), gone at night and offstage while a desk or the week wall is open. The janitor's closet gets the same treatment: a JAN mat bottom-left, dark and open at night while he's out, a knock by day earning a BACK AT NIGHT note.
- **Daylight follows the clock.** Sun falls through the windows by day. From 17:00 the room dims, and after dark each monitor left on is the light: a dithered pool of screen-blue light on its desk, its piles and whoever sits there, while the rest of the room stays dark. The darkness is one cached image (`nightMap`), rebuilt only when the room, the lit desks, the open windows or the hour change; daylight through the open windows cuts warm beams through it at dusk or with the lights off. The floor planks and sunlight are cached the same way. `calm` (Reduce Motion) keeps people at their desks.
- **The footer** shows the hint, or what's under the pointer. A line too long for the strip runs as a ticker: it holds, slides to its end, holds and starts over (Reduce Motion jumps between the two ends).
- **Sizes.** A workspace small enough to fit gets desks at 3× (`zoom`); otherwise they're drawn at 2×, and pages hold the rest (arrows in the header, or ← →). A desk needs `deskHeight(k)` of floor (its tallest pile down to its name tag), and desks stay between the back wall's props (`BACK_GAP`) and the front strip kept for planters and the robot's pad (`FRONT_STRIP`). A test checks that no desks overlap across project counts and screen sizes. Seated people move with their desk when the floor is laid out again.

## An opened desk

Click a desk to look down at its project:

- **Board**: a cork tray per board column, with cards pinned in board order. Each card shows its priority colour, the assignee's initials in that person's shirt colour, and a pin that is red when overdue and amber when due today. A done column shows the week's count instead of cards. A column that runs out of room shows "+N more", and columns that don't fit a narrow screen are counted in the corner.
- **Notes**: a ruled page of note spines, pinned notes in gold, paged when there are many.
- Clicking a card or note emits `{ k: "open", ref }`. The desktop host opens it in the side preview pane, so the office stays in view. Esc (or "< OFFICE") goes back; ← → step through the desks; B and N switch tabs.

## Live data

The sim never writes. `setData` takes a fresh `OfficeData` (built by `build.ts` from the store), re-lays out the room, and keeps everyone where they are. Someone whose work moved to another desk walks over to it. An open desk stays open unless its project disappears. Both hosts also rebuild when the date changes, so overdue and "done this week" don't go stale overnight. The desktop host rebuilds 250 ms after a burst of store changes, so a chat agent editing ten cards moves the office once.

## Changes you can see

`setData` diffs the new snapshot against the old one (`events.ts`, pure) and plays a few effects, so you notice work happening without watching a log:

- A new task: a sheet drops onto the desk's pile and a green "+ TASK" label rises. A finished task: a gold "DONE!", and someone takes the card to the done board (below). A task moved to another column: a blue "> COLUMN" label. An edited task or note: an amber "EDITED" label. Deletions show red.
- On an open desk the same labels stack at the bottom right, and the new or changed card or note flashes green for a few seconds.
- A note the AI is writing gets a "WRITING..." bubble and a pulse on its desk until the write ends (the desktop host forwards `note:aiWriteStarted` and `note:aiWriteEnded`).
- A burst folds into one label per project and kind ("+ 6 TASKS"), at most three sheets fly per burst, 24 effects play at once, and a refresh of more than 24 changes (an import, a reload) animates a sample. No animation at all for the demo office or when the workspace is switched.
- A card that moves to a different project arrives there as "+ TASK". A project that just appeared brings its cards without announcing them.

A change for an id an agent just touched (named in a `tool/call`'s arguments or a `tool/result`'s `cairnRef`, in the last ~2 s) is drawn in agent blue and counts as the agent's: a timing guess, not an audit log.

## Finished work

- **Someone carries it.** Whoever finished the card takes it to the done board (else someone at that desk, else whoever is free), saying its title. The count on the wall waits for them (`boardShown`), then pops, and a slip in the project's colour stays pinned under it (the last eight). At most three people carry at once; past that, after dark or with Reduce Motion the card flies there instead.
- **A last card.** Someone with nothing left here pins it and goes home by the door, instead of vanishing with the refresh. New work turns them back.
- **While you were away.** `recap.ts` compares the office with a snapshot from the last sign of you (`OfficeSeen`: ids, columns, titles and counts, kept on the device per workspace, `office_seen:<id>`). After 30 minutes without touching it, or on opening it again, a panel lists what was finished, added and written per project. A project opens its desk; any other click or Esc closes it. Nothing new means no panel. The click that brings it up does nothing else.
- **Traces.** Finished cards leave a scrap by the desk, the sofa gets crumbs, a watered plant drops a leaf: ten at most, and a few already there when you open the office later in the day. The night cleaner sweeps them after the paper and spills, and whatever is left is gone by dawn.

## Agents at work

- **A robot per running session.** `agents.ts` holds the pure part; `src/components/arcade/office-agents.ts` turns the engine's events into `agentWork` / `agentResult` / `agentAsk` / `agentDone`. The resident robot takes the first session; up to two helpers (green and violet lights) come in at the door for further ones and leave when theirs ends. More sessions than that wait for a robot, whoever needs you first. Only the open workspace's chat and coding sessions count, and the running list is checked every 4 s in case an event was missed.
- **Where it stands.** At the desk of the task or note a call names, else at the session's own project (a bash or edit call names nothing). A session with no project works by the dock. Robots keep clear of each other and of whoever stands beside the desk.
- **What it is doing** is on its tag: THINKING, READING, EDITING or RUNNING by tool (`doingFor`), held 90 frames so quick calls can be read, then DONE or STOPPED for 150.
- **NEEDS YOU.** An approval or a question turns the tag amber, raises the robot's hand and lights the floor under it. The footer says so in every view, and a click there or on the robot opens that session. Amber means this and nothing else.
- On the phone there are no session events, so its robot only does chores.

## Getting about

- **Figures.** `buildPerson(look, pose)` builds each pose. A walk mostly sideways uses the `side` figure, deeper and narrower, because the front-on one is a thin post from there; robots have one too. Walkers step left, pass, right, pass (`walkFrame`), arms against legs, and rise on the pass.
- **The lounge.** A floor with room for a rug gets a sofa and lamp on it. Two people can rest there, one to a seat (`rest` errand), and a tap on the sofa calls someone over. The cat keeps the rug's left end.
- **Changes of view** take 16 frames, drawn as the last frame of the old view leaving over the new one, which already takes taps: closing in on a desk and drawing back from it, the week wall coming down like a blind, desks and pages sliding the way the arrows go. None with Reduce Motion.
- **Week cards** put a long title on two lines when every card of the day still fits.

## The pace of work

`energy(project)` runs from 1 (an agent is on it, or something in it changed in the last ten minutes) down to 0 two hours later, from the newest `updatedAt` of its cards and notes (`activeAt`). People type in bursts, longer and quicker at a busy desk; its screen scrolls at the same pace, and goes to a drifting dot when the project is quiet or its person is away. People are at their desks about four fifths of the time: a break is a spin, a stretch or nothing more often than an errand.

## Idle life

- **Nights are empty.** The room follows the wall clock: after dark everyone goes home and the workers, their hit areas and their errands go with them. The robot keeps working. At dawn they walk back in and sit down again.
- **The done board keeps score.** DONE this week on desktop and all-time on mobile in big green numerals (it pops when a card lands), with an OVERDUE count in red under it. Tapping the wall clock opens a big analogue-or-digital clock with the date; the toggle switches faces, any other tap or Esc closes it. It zooms out of the wall clock, flies back onto the wall when closed (the wall clock is hidden meanwhile: it is the same clock), and the wall shows whichever face was picked, a small flip clock included. It floats over the dimmed room with no panel, lit from the top left like the office: the analogue face has a bevelled wooden bezel, a face sunk into it, raised markers and hands that cast shadows, a red second hand that ticks with a small overshoot, a domed pivot and a glass glint (and a blue cast at night). The digital face is flip cards that turn when the minute changes, with a blinking colon.
- **Paper basketball.** A seated worker crumples a sheet at the bin by the done board on their own cadence, and tapping the bin calls for one on demand: most swish with a splash, about a third clank off and land on the floor, and the idle robot walks over (around desks, never through), steps back and sinks them. Balls arc higher the further they fly and tumble end over end; `calm` (Reduce Motion) stops the cadence but a bin tap still works.
- **Milestone planters.** A project with 10 finished cards earns a planter — the first is a bonsai on a low stand, then bushy pothos and tall snake-plants alternate (`planterKind`), window spots first — kept once unlocked. Up to six show beside the corner one; the host persists the unlocked set per workspace (desktop local storage, phone device storage) and the sim flags new ones with `decorDirty`.
- **Things to tap.** The coffee machine sends the nearest free worker for a cup (steam, and a "CUPS TODAY" count that resets with the date); with nobody free it just brews. The water cooler gathers two people: the first repeats a recent change as gossip ("HEARD? LAUNCH: 2 DONE!", kept in `news`), the second answers. A planter sways and someone walks over with a watering can; the hover names whose milestone it is. The done board lists each project's done count, and a row opens that desk. The light switch (top left of the back wall) is automatic by default; a tap switches the lights on or off by hand until the next dusk or dawn. Off by day, the room dims and only the windows and monitors light it. A window toggles its blinds, which also takes its sunbeam off the floor and out of the dark overlay. The printer prints a test page.
- **Errands.** Seated workers also water planters now and then; every errand carries an `Errand` (coffee, chat, water, print, deliver, visit, tidy) that decides what they do on arrival and what they carry (a can, a sheet, a cup on the way back), and remembers its destination (`dest`) for re-routing when the floor re-lays.
- **The printer.** A new note prints (`printQueue`, three at most). If a worker is free, the nearest one collects it and delivers it when the project's desk is on the current page.
- **Celebrations.** A refresh that empties an open column through finished or moved work (not deletions), or that earns a planter, plays a party: "HIGH FIVE!" or "MILESTONE!", confetti over the desk, and everyone not walking hops. `calm` keeps the label and drops the hops.
- **After dark.** Whoever holds a desk with overdue work stays late at it with a steaming mug and skips errands. You can tap late workers, the robot, the cleaner and the room controls. The night cleaner comes in at the door (bottom left), sweeps up missed paper balls (the robot stays on its pad at night) and patches of floor, says hello when tapped, and leaves at dawn.
- **People look different.** Each person gets a shirt, hair colour and style (short, long, bald, or a cap) from their name, and `castLooks` re-draws anyone who would match someone already in the office, so no two look alike; sticky initials use the same shirt. Caps are bright and never the shirt's colour (a blue cap on a blue shirt read as a uniform).
- **The cat.** It wanders the floor around the desks by day, sits or naps, sometimes hops up and strolls along the front edge of a desk, and after dark curls up on a lit monitor. Tapping it pets it (hearts, and it wakes). It is kept shallow because a stack turns depth into screen height.
- **The cairn.** A stack of stones in a small Japanese sand garden on the front strip, between the robot's pad and the cooler: a low wooden frame, raked lines, rings raked round the base and a mossy rock. People stand at its edge, not on the sand. Tapping it sends the nearest free worker over with a stone (with nobody free, or with Reduce Motion, the stone just goes on), and people stack one now and then as an idle errand. Past five stones each one sets it swaying: the taller it is the likelier the sway grows into a fall (ten always falls), and the top stones tumble out and lie scattered a while before they're tidied away, leaving the two base stones. Whoever placed the last one says "WHOOPS!". The hover shows the count and the best height. Stones are drawn flat (`cairnStone`), widest at the bottom but uneven, lit from the top left.
- **Seasons.** The windows show snow from December to February (with snow on the sills) and falling leaves from September to November, by the northern-hemisphere calendar.

## Good to leave open

- **Sound.** The sim names what can be heard in `cues` (`office-*` in `pixel/sound.ts`); the hosts play them through the arcade's player and its mute switch. They have a loudness category of their own, `ambient`, 9 LU under the menus. Of the room you hear a few keys now and then from whoever is typing, the printer, the coffee machine, the cooler, a ball in the bin, stones, the cat and the light switch, and only while the floor is on screen. A pinned card, a celebration, an agent that needs you and one that finished are heard over an open desk too. Nothing loops, so the desktop's audio context sleeps between sounds.
- **Ambient mode.** The corners button by WEEK (or A) leaves just the room: no header, footer or hover, and on desktop a still pointer disappears. Any click or Esc ends it and does nothing else. A note at the bottom says so for three seconds, and stays up when an agent needs you.
- **Pace.** The sim always steps 60 times a second, which costs next to nothing; drawing is the expensive part. `frameSteps` says how long a frame may stand: one step while you're using the office or a view is changing, two while anything crosses the room, four when all that moves is typing, snow and dust. Hosts ask `renderer.due` and keep showing the last frame until then. A busy floor nearly always has someone, the robot or the cat on the move, so expect about 30 frames a second.

## Calendar mode

The WEEK tab (C) swaps the floor for the week wall: seven day cork boards from the shared `week.ts` bucketing, with dated open cards pinned on their day (priority stripe, project accent chip) and a red OVERDUE tray along the bottom for everything past due. Today is gold, weekends dim. The ‹ › arrows and arrow keys page the wall week to week (the header names the range); reopening returns to this week. Clicking a pin opens that task in the side panel, exactly like a desk card; Esc or OFFICE goes back. Meeting-room events and workers walking to meetings are not built yet.

## Pixel chat

While the office is on screen the desktop chat panel dresses to match: a pixel face (Pixelify Sans) for messages and the composer, square two-pixel borders with a hard shadow, and the office robot as the agent's avatar. It is a theme layer only: `ArcadeView` sets `officeOpen`, `UnifiedChatPanel` puts `data-pixel="office"` on its root, and CSS in `globals.css` does the rest, so there is one chat component. The user's chat theme keeps its colours, sizes follow the type scale and font-size setting, and code stays monospace. Leaving the office (including by clicking the robot, which opens the agent view) drops the theme.

## Tuning notes

- Sprite stacks turn a model's depth into screen height, so keep heads shallow and chair backs low or a seated person reads as a post. A front face only a voxel or two big gets lost: the waiting robot turns to the room and its eyes are drawn flat on its head.
- The demo office has no due dates of its own; the week wall dates it around today (`withDemoDates`), with its overdue cards due yesterday so the wall agrees with the done board.

- The office is drawn with voxel stacks (`models.ts`) like Task Force and Wayfinder: `makeModel` shades each layer and the renderer drops a shadow under each stack. Desk models are cached by their pile heights, lit state, overdue state and accent, so a model is rebuilt only when its counts change. Draw time in the harness is about 0.5 ms at 480×320.
- A seated person's click area covers only their visible top half, so a click on the desk itself opens the project rather than the person.

## A roomy floor
- A short last row of desks is centred. With 56px or more to spare, desks sit nearer the wall and a rug fills the room below.
