# Bageled

**Download Bageled 0.9.0** · **[Windows x64](https://github.com/LucaRodolfo/Squash-Game/releases/tag/v0.9.0-windows)** · **[Mac](https://github.com/LucaRodolfo/Squash-Game/releases/tag/v0.9.0-macos)** · [Native Godot client and build instructions](godot_client/README.md)

## Browser and Electron edition

A 3D single-player squash game for the desktop, played to the World Squash Singles Rules 2025
on a court built to the WSF court specification.

## Play

Double-click **`Play Squash.bat`**. The first run installs dependencies and builds the game.

Or from a terminal:

```
npm install
npm start        # build, then launch
npm run play     # launch the existing build
```

Requires Node.js 20 or newer.

## Graphics and performance

Choose **Settings → Graphics preset** from the main menu or pause screen. Changes apply immediately and are saved on this device. The game starts on Balanced. Every tier keeps stepped shading, cool shadows and rim lighting.

| Preset | Resolution | Shadows | Reflections and atmosphere | Motion and effects |
| --- | --- | --- | --- | --- |
| Performance | Adaptive 0.65–1× | 512² basic, players and ball | Off | Locked camera, 8 trail points, simple impacts |
| Balanced | Adaptive 0.75–1.5× | 1024² PCF, primary court | 256-wide baked studio map, 64 motes | 32 trail points, swing arcs, impact shake and gentle FOV kick |
| Cinematic | Up to 2×, optional adaptive down to 0.85× | 2048² PCF, arena | 1024-wide studio map, floor sheen, 240 motes | Full shots, camera sway, 2× MSAA and vignette |
| +Ultra · Desktop | Native or 1.25× native | 4096² PCF, arena and contact shading | 768² live floor reflection, sharper glass, 560 motes, four shafts | 72 trail points, layered arcs, scuffs, shockwaves, refined cel edges, 4× MSAA, bloom and rail colour split |

The first three tiers use display pixel ratio within their limits. +Ultra requires floating-point render targets for live reflections and HDR glow. Three.js r187 uses PCF in place of the retired PCFSoft filter. Reduced motion and camera preferences still apply.

**Show Performance Stats** reports frame cadence, interval in milliseconds, calls and triangles across render passes, and drawing-buffer pixels per CSS pixel. Use the same court and resolution for comparisons. Frame intervals include display pacing and are not GPU timer queries.

After building, run `node e2e/graphics.mjs` for Edge or Chromium. In PowerShell, set `$env:SQUASH_BENCH_DESKTOP='1'` first for Electron. The benchmark exercises pause settings, checks resource counts on returning to Balanced, then samples 300 animation frames of +Ultra autoplay. Run `node e2e/courts.mjs` to check repeated venue changes and 1v1 selection.

After a Blender export, `node tools/web-courts.mjs` repacks embedded PNGs as quality-94 WebP when smaller, saving original GLBs under the system temporary directory. `node tools/bake-studio.mjs` regenerates the three prefiltered reflection levels offline.

## Play in a browser / host it as a website

The same build is a plain static website: no server code. `npm run build` writes it to `dist/`, and
any static host can serve that folder. Every path in it is relative, so it also works from a
sub-folder.

```
npm run build
npx vite preview     # try the built site locally at the address it prints
```

**Cloudflare Pages**

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable | `ELECTRON_SKIP_BINARY_DOWNLOAD` = `1` (skips a large download the website does not need) |
| Node version | taken from `.node-version` (22) |

Differences from the desktop app, all automatic: there is no Quit button; fullscreen is asked of the
browser (`F`, or the menu button) and can only be started from the keyboard or mouse; sound starts
on the first click or key press, because browsers may not count a controller button; a controller is
only visible to the page after a button on it has been pressed.

`node e2e/web.mjs` serves the build and checks it in a headless browser.

## Play a friend online

Two players, one room, a 4-letter code.

```
npm run online
```

builds the game and starts the room server on http://localhost:3000. Open that address in **two
browser windows** (side by side, not two tabs in one window). In the first choose **Create room**;
in the second choose **Join room** and type the code, or just paste the invite link.
`http://localhost:3000/?lag=80` adds 80 ms of delay to that window's messages, to feel what a real
connection is like.

How it works:

- `server/index.mjs` (Node + Socket.IO) pairs two players under a code and passes their messages
  on. It also serves `dist/`, so the one process is a whole website.
- The **host** (player 1, blue) runs the real match: ball, walls, referee, score. It sends the
  state 60 times a second.
- The **guest** (player 2, red) moves their own player with no delay and flies the ball on their
  own screen between updates, shown slightly ahead by the connection delay. When they hit the
  ball on their screen they tell the host, which accepts it if the ball really was about there
  within the last 0.4 s. So neither player waits on the network to see their own shot.
- An online match cannot be paused. Esc opens the menu while play carries on. If either player
  leaves or drops, the other gets a notice and goes back to the menu.

Hosting it: the server needs a host that runs Node (Render, Railway, Fly.io…); a static host on
its own cannot run rooms.

| | |
|---|---|
| Build command | `npm install --include=dev && npm run build` |
| Start command | `npm run server` (that is `node server/index.mjs`) |
| `PORT` | set by the host; the server reads it |
| `ALLOWED_ORIGINS` | optional: comma-separated sites allowed to connect, e.g. `https://bageled.bageled.workers.dev` |
| `VITE_SERVER_URL` | only when the pages are served from somewhere else (a static host): set it **when building the pages** to the server's address, e.g. `https://your-server.onrender.com` |

Without `VITE_SERVER_URL` the game looks for the room server at the address the page came from. The
desktop app has no server address, so it hides the online buttons unless built with `VITE_SERVER_URL`.

`node e2e/online.mjs [lag ms] [seconds]` plays a match between two headless browser pages through
the server and compares the two screens.

## Tutorial

Choose **Tutorial** on the main menu for 27 guided lessons. Sprint, shuffle, time a reversal and
recover stamina on the T. Hold the racket ready to start each ball feed. Practice slows the ball
near contact, checks your shot and repeats the drill if you miss. You’ll practise volleys,
one-bounce returns, rails, drops, lobs, diagonal shots, overhead smashes, lunges, precision
aiming, side-wall boasts and four serves.

Before the final challenge, review your game speed, prediction line and bounce marker.
Pause to change them in Settings, then resume and press Enter or the controller confirm button.
The last lesson returns to your normal aiming settings. Win three points against Easy to finish.
They can be earned across rallies and games. A let gives neither player a point. Pause to resume,
restart the tutorial or return to the menu. Leaving the tutorial clears your progress.

## Controls

| Input | Action |
|---|---|
| `W` `A` `S` `D` | Sprint. Uses endurance |
| Hold `Shift` | Shuffle: half speed, uses no endurance, faces the front wall |
| `Space` | While serving: stop the timing bar for a power serve. In a rally: press to lunge to the ball when it is just beyond reach, let go to hit it |
| Hold left mouse button | Ready the racket. Release without tilting for a straight shot. Release while tilted to cancel |
| Swipe left / right | Left / right rail |
| Swipe up / down | Lob / drop or overhead smash. Add sideways movement to select a side |
| Hold right click, swipe and release | Boast off a side wall |
| Hold `Q` while releasing in Precision aiming | Drop shot (short serve) |
| Hold `E` while releasing in Precision aiming | Lob (lob serve) |
| `R` | "Let, please": stop and ask the referee |
| `Tab` | Switch service box, when you may choose |
| `Enter` | Start the next game before the interval ends |
| `Esc` or `P` | Pause |
| `F` or `F11` | Fullscreen on or off |

### Xbox controller

Plug in or pair a controller and press any button; the on-screen prompts switch to controller
buttons, and switch back when you touch the keyboard or mouse. Both work at the same time.

| Input | Action |
|---|---|
| Left stick (or D-pad) | Sprint. A light push runs slower |
| Hold `LT` | Shuffle |
| `A` | Lunge, let go to hit. While serving: stop the timing bar for a power serve |
| Hold `RT` | Ready the racket. Release without tilting for a straight shot. Release while tilted to cancel |
| Right stick | While holding `RT`, tilt left/right for rails, up for lobs, down for drops or overhead smashes, or diagonally to pick a side. On serves and in precision mode, steer the target. Release the stick to swing |
| Tap `RB` while holding `RT` | Swipe boast (Square on PlayStation) |
| Tap `X` while holding `RT` | Precision drop or short serve |
| Tap `B` while holding `RT` | Precision lob (lob serve) |
| `Y` | "Let, please" |
| `LB` or `RB` | Switch service box, when you may choose |
| `Menu` (Start) | Pause / resume |
| `View` (Back) | Fullscreen on or off |
| In menus | D-pad or left stick to move, `A` to select, `B` to go back, left/right to change a slider |

**PlayStation controllers** (DualShock 4, DualSense) use the same binds by position except for swipe boasts, and the on-screen
prompts show their names: `✕` lunge, `☐` drop, `○` lob, `△` let, `R2` hit, `L2` shuffle, `L1`/`R1` switch
box, `Options` pause, `Share`/`Create` fullscreen.

The controller buzzes briefly when your racket meets the ball, harder for a harder shot (Chrome and
Edge; Firefox and Safari have no vibration, and it can be turned off in Settings). A small note at
the top of the screen says when a controller connects or disconnects.

The aim sensitivity setting also scales the right stick. Stick speed and deadzone are
`STICK_YAW_PER_S` / `STICK_HEIGHT_PER_S` in `src/main.ts` and `STICK_DEADZONE` in `src/gamepad.ts`.

**Swipe aiming** is the default for mouse and controller. Change it in match setup, the online room or
Settings. On controller, hold `RT` or `R2`, tilt the right stick and let it spring back to swing. Hold left click and move
relative to where you pressed. One of eight arrows around the ball turns green to show your direction. No highlight means straight ahead.
For example, up and right makes a right lob. Move back to the starting point for a straight
drive. Without sideways movement the target lane follows your player until contact.

**Swipe boasts.** Hold right click to ready a boast, swipe and release right click to swing. On controller, hold `RT` or `R2`, tap Xbox `RB` or PlayStation `Square`, then tilt and release the stick. Look for the orange arrows and BOAST label. Left or right picks the first
wall. No horizontal input picks the nearer wall at contact. No swipe plays a standard boast.
Swipe up for a high defensive boast, down for a low attacking boast (even overhead), or
diagonally to choose both height and wall. On controller, tap the modifier again to cancel it.

**Overhead smash.** During a rally, swipe down and make contact above 1.9 m to smash the ball
low against the front wall at 130% of your drive speed. Down-left and down-right aim the smash
to either side. Timing, position and accuracy still matter. If the ball drops to 1.9 m or lower
before contact, you play a drop instead.

Release as the ring turns green. Contact beside you and a little ahead works best. Releasing
early, letting the ball pass or stretching for it can spoil the shot. The game plans the bounce
from the actual contact position and ball heat, then applies accuracy and timing error.

**Precision aiming.** During a rally, the aimpoint starts on the wall your player is facing.
Moving the mouse turns it left and right, all the way round the court (side walls and back wall
included), and up and down from the floor to the ceiling, so the tin and the area above the out
lines can be aimed at too. A straight line joins your player to the aimpoint. The ball is hit at
the aimpoint, plus an error that depends on your accuracy. Without `Q` or `E` the shot is a
standard drive.

**Drive length.** A drive at the front wall is hit only as hard as it takes for its first bounce
to come about three quarters of the way back (`DRIVE_DEPTH` in `src/sim/shots.ts`), so the pace
drops the nearer the front wall you stand and the higher you aim. Your strength is the ceiling:
a low drive, or one from deep in the court, is still hit flat out. Drops, lobs and shots aimed at
a side or back wall are not changed. The mouse is captured while a rally is on, so the cursor cannot leave the window.

**Serve.** Every serve uses precision aiming, starting at the centre of the front wall from either box.
Hold left click to aim. Hold `Q` for a short serve or `E` for a lob.
Release to lock aim and power and start the toss. Contact comes 375 ms later
for standard, short and power serves, or 250 ms later for an underarm lob.
Your selected aiming mode returns during the rally. A normal serve is struck overhead (2.6 m)
and the ball is hit at up to 137 km/h to die around the back of the service
box. Aim higher and it is hit more softly. A lob serve (`E`) is struck underarm and goes up. The computer
serves the same way. The values are `SERVE_CONTACT_Y`, `SERVE_AIM_Y` and `SERVE_MAX_SPEED` in
`src/sim/shots.ts`.

**Power serve.** When you press the left button to serve, a marker starts running back and forth
along a bar with a small green section. Press `Space` while the marker is in the green and the
serve becomes a power serve: same aimpoint, up to 40% faster, as hard as it can go while still
landing in. You get one press per serve; a miss is a normal serve.

**Ball prediction line.** Turn the predicted flight of serves and rally shots on or off in Settings.
The host sets this for both players in the lobby. It stays fixed for the match and leaves each
player's solo preference unchanged. The tracer behind the ball and the bounce marker are independent.

**Stat sliders.** Before each match, set two trade-offs:

- **Accuracy against strength:** harder hitting (drives of up to 83 to 137 km/h, and more warmth per hit)
  costs accuracy. Full accuracy removes stat-based error. Swipe timing still matters.
- **Endurance against speed:** faster legs (4.0 to 6.4 m/s sprint) mean a smaller endurance bar.

**Endurance.** Each full segment under your name pays for one lunge. The default build
holds five segments. Sprinting drains stamina. Recover by resting or shuffling on the T
during a rally. A perfect rally shot without lunge assistance restores a quarter segment.
Stamina carries over between points and refills at the start of a game.

**Timed direction change.** During a rally, hold `Shift` and `A` to shuffle left.
Release `Shift` and switch from `A` to `D` to sprint right with a boost. On a controller,
release `LT` or `L2` and turn the stick sharply. You can turn up to 180 ms after releasing
shuffle or up to 90 ms before it. Your player plants a foot and pushes off. The target
speed rises by up to 22% and returns to normal over 0.2 seconds. Allow 0.65 seconds between boosts.

**Shuffle.** Hold shuffle through racket contact to keep your usual accuracy. Without shuffle,
stat-based shot error increases by 50% during rallies. Lunges and the follow-up shot during
the lunge bonus avoid this penalty and still use your accuracy stat. Swipe timing still matters.

Holding `Shift` turns your player to the front wall at once and lines the aimpoint
up for a rail: straight ahead of you on the front wall, at the ball's height. If you
leave the mouse alone, that height is settled when the racket meets the ball and kept inside the
band that makes a length drive from that spot: not so low that the ball is drilled into the bottom
of the wall and dies short, and not above 1.7 m unless the length needs it (`railAimHeight` in
`src/sim/shots.ts`). Moving the mouse takes the aim from there and it is then exactly yours.

**Lunge lock-on.** Press `Space` to lunge and let go to hit: once `Space` is up, the ball is struck as a
rail as soon as it can be, with no click. You can hold `Space` early and the lunge starts the moment the ball
comes into range. If you press the left button during the lunge, the lock-on steps aside: you aim, and
releasing the button hits. `Q` or `E` held when the hit happens still make it a drop or a lob.

**Lunge.** Works whenever the ball can be played inside the faint outer ring, which is 50% beyond
your normal reach. It is a committed dash to a hitting spot beside the ball's path, and a player
who has lunged sways off the ball's line rather than be hit by it. It costs one stamina segment, has a
short cooldown, lines the aimpoint up for a rail the same way, and makes the next shot more
accurate.

Settings: fullscreen (on by default), game speed (85% by default; 100% is real time), aim
sensitivity, volume, spoken calls, bounce marker, camera shake, and auto-positioning (off by
default; when on, your player runs to the ball by itself).

The ring on the floor around your player is your reach. It turns green when the ball can be hit.
The yellow ring shows where the ball will bounce. The camera is fixed above and behind the back wall.

Opponents: Riley (club beginner), Morgan (league player), Casey (tour professional).
## Look and player model

Choose Male or Female in match setup or in an online room. The game remembers your choice.
Both models use the same gameplay stats, reach and collision rules. P1 wears blue and P2 wears red.
The shared 52-bone rig layers planted footwork and lunges under the racket swing.
The hands adjust to the toss, impact, movement and celebrations. Both players use
the same animation code in local matches, online play and replays.

Press **F9** after loading outside online play, then **Tab** to compare 41 animations
on both models. Cycle with **F9** or **Shift+F9**. Use **S** for 1× or 0.25× playback,
**Space** to pause, **.** to step a frame and **C** to stop at contact. **G** follows
the grip, **M** changes sides where applicable, **R** restarts, the arrow keys orbit
and **Esc** exits. **Tab** returns to the nine static checks, where **B** compares
the bind pose. See the [rig audit and animation list](docs/character-rigs.md) for
joint names, bend axes, grip calibration and the full preview order.

- **Cel shader:** `src/render/cel.ts`. Every dial is in the `CEL` object at the top: band
  thresholds, shadow tint and strength, rim colour, power, threshold and strength. Court colours,
  light strengths and ball-trail colours are in `LOOK` just below it.
- **Effects:** a ribbon trail behind the ball that widens and turns from pale blue to orange
  with pace, and a flash plus swing arc on every hit.
- If the model file is missing or fails to load, the game falls back to simple built-in figures.

Tools: `node tools/inspect-glb.mjs <file.glb>` prints a model's bones, clips, materials and
size; `node e2e/style.mjs` captures close-up screenshots of the model in a hidden window.

## Rules implemented

Rule numbers refer to the World Squash Singles Rules 2025.

- **Scoring (2):** point-a-rally to 11, win by 2 from 10-all, best of 3 or 5. The rally winner serves.
- **Serve (5):**
  - first server by spin (5.1);
  - the server chooses the box at the start of a game and after a hand-out, then alternates (5.2);
  - same box after a let (5.3);
  - the AI waits for the receiver to be still before serving (5.6);
  - foot fault: at least one foot wholly inside the box, the other may be anywhere (5.7.2). Feet
    follow the way the player is turned; when you serve, a dot under each foot is green if that
    foot is wholly inside, and the box turns amber if serving now would be a fault;
  - directly to the front wall, above the service line and below the out-line, not front and side
    wall together (5.7.3);
  - first bounce in the opposite quarter-court unless volleyed (5.7.4);
  - lines are out; one serve only (5.8).
- **Play (6):** the ball must be struck before it bounces twice; it may reach the front wall
  directly or off other walls; it must hit above the tin and stay below the out-lines on all four
  walls. The ceiling is out.
- **Intervals (7):** two minutes between games, ended early when you agree.
- **Interference (8):** an automatic referee rules let, stroke or no let from the positions and
  movement of both players. Covered: 8.5, 8.6.1 to 8.6.7, 8.8.1, 8.9.1, 8.9.2, 8.11.1 to 8.11.4,
  8.12.1, 8.13.1 and 8.13.2. The referee also stops play without a request when a swing would be
  unsafe (8.4); a stop like that never costs the striker the rally.
- **Ball hitting a player (9):** every case in 9.1.1 to 9.1.5 and 9.2.1 to 9.2.3.
- **Marker's calls (Appendix 2):** Fault, Down, Out, Not up, Hand out, the score with the server
  first, Game ball, Match ball, 10-all, Yes let, No let, Stroke, and the game and match
  announcements. They are shown on screen with the rule that decided the rally, and spoken.

### How the referee judges interference

- **Access** is blocked when the opponent stands on the straight line from the striker to the
  earliest place the ball can be reached. A near miss counts as minimal interference.
- **Swing** is prevented when the players are almost touching, and affected when slightly further
  apart.
- **Front wall:** the striker's aimed shot is simulated; if it would hit the opponent before the
  front wall, that is front-wall interference.
- **Every effort to clear:** the opponent has just played, or is moving off the striker's line.
- **Winning return:** the striker's attacking options are simulated and the opponent could not
  reach any of them.
- **Turning:** the ball passed behind the striker's body from one side to the other.
- **Playing on (8.6.3):** the striker swung while the opponent was already crowding them, and
  only then asked for a let.

### Simplifications and rules that do not apply

- The racket is a reach volume, not a physical object. A player always strikes the ball
  "correctly", so double hits and carries cannot happen, and the ball cannot hit a racket.
- A player's own shot cannot hit them on its way to the front wall.
- Not modelled from Rule 8: wrong-footing (8.8.3), an indirect path to the ball (8.8.2), excessive
  swing (8.10), turning to manufacture a let (8.13.3), and lack of fair view as a separate ground
  (8.7). Only the player due to strike can ask for a let.
- No warm-up (4), appeals (10) or video review (Appendix 3): the referee's line calls are exact.
- No broken balls (11), distractions or fallen objects (12), injuries (13) or conduct penalties (14).
- The tin is the standard 480 mm, not the 430 mm professional tin.
- Ball bounce, drag and shot speeds are tuned for play, not measured from a real ball. The ball
  does get livelier as it warms up in long rallies and cools between them.

## Tests

```
npm test         # unit and simulation tests
npm run build
npm run e2e      # plays a whole match through the real window
node e2e/footwork.mjs   # keyboard direction changes on both rigs
node e2e/tutorial.mjs   # play every tutorial drill and finish the Easy challenge
node e2e/swipe.mjs      # mouse swipes, ball arrows, live lob and precision mode
node e2e/controls.mjs    # real mouse and keys: stat sliders, aiming, drop, lob, serve, shuffle, lunge, let
node e2e/fullscreen.mjs  # fullscreen by default, F toggles it, mouse capture (takes over the screen briefly)
node e2e/look.mjs        # captures screenshots to e2e/shots
```

- `tests/rules.test.ts`: court dimensions, ball physics, one test per rule clause, shot solving.
- `tests/match.test.ts`: service and scoring flow, rallies and referee decisions run through the
  physics, and over 30 complete AI-against-AI matches checked for legal scores.
- `tests/controls.test.ts`: aiming at every wall, drop and lob, serving to a target, endurance,
  shuffle, lunge, and the strength and accuracy stats.
- `tests/report.test.ts`: a balance report (rally lengths and how rallies end per difficulty),
  skipped unless `REPORT` is set.

## Layout

```
src/sim/        the game itself: no rendering, deterministic, fixed 240 Hz step
  constants.ts  court dimensions and physical constants
  ball.ts       ball flight and swept collisions with the court
  rules.ts      rule logic as pure functions: flight judging, Rule 8, Rule 9, scoring calls
  shots.ts      turning an intended shot into a launch velocity
  sim.ts        players, serving, rallies, the referee, scoring
  ai.ts         the computer opponent (also drives auto-positioning)
src/render/     Three.js court, players, ball, camera
  cel.ts        the cel shader and the CEL / LOOK style settings
  modelAvatar.ts  the rigged player model: loading, clip blending, procedural poses, racket
  rigMap.ts     anatomical keys for both skeletons
  characterRig.ts  bind transforms, bend axes, fingers and palm socket
  rigPreview.ts  F9 pose comparison
  avatar.ts     simple fallback figures
public/models/  runtime .web.glb characters and original gait donors
src/audio.ts    synthesised sound and spoken calls
src/ui.ts       menus and HUD
src/main.ts     input and the game loop
electron/       desktop window
```

Tuning lives in a few places: opponent skill in `DIFFICULTY` (`src/sim/ai.ts`), ball liveliness in
`wallRestitution` and `floorRestitution` (`src/sim/ball.ts`), movement feel in `AGILITY`, endurance and lunge numbers
(`src/sim/sim.ts`, `src/sim/constants.ts`), what the stat sliders do in `statEffects` (`src/ui.ts`),
and shot shapes in `shotToTarget` (`src/sim/shots.ts`).

## Sources

- World Squash Singles Rules 2025 (effective 1 September 2025), World Squash Federation.
- WSF Court Specifications: 9750 x 6400 mm court, front wall line 4570 mm, service line 1780 mm,
  back wall line 2130 mm, tin 480 mm, short line 4260 mm from the back wall, 1600 mm service
  boxes, 50 mm lines.

## Browser performance

After `npm run build`, run `node e2e/browser-perf.mjs 10` to measure a cold
load, a 1280×720 automated match and a half-second pause in a headless browser.
Pass a second argument pointing to an older build directory for comparisons.
Check the reported resolution scale when comparing frame times across machines.

Run `node tools/web-models.mjs` with Node 22.18+ and Edge or Playwright Chromium to
regenerate the two `.web.glb` files used on desktop and web. Keep the artist exports
in `Models With Fingers/` and the original GLBs in `public/models/` for gait transfer.
The generated skins use only the WebP colour map. Run `node e2e/animation.mjs` to
check grounding, bend directions, grip, stroke contact and celebrations.

## Feedback inbox

Open [Cloudflare D1](https://dash.cloudflare.com/?to=/:account/workers/d1), select **bageled-feedback**, then **Console**.
Run this query to see the 50 newest reports. Timestamps are UTC.

```sql
SELECT * FROM reports ORDER BY id DESC LIMIT 50;
```

To triage a report, replace 123 with its ID.

```sql
UPDATE reports SET status = 'Resolved' WHERE id = 123;
```

Reports may contain private contact details. Keep them out of public issues and commits.
The standalone submission Worker accepts POST requests at `/reports`. It has no public read route.
Players can review optional game details before sending. The Worker limits submissions to five per minute per IP.

To redeploy the API from the repository root, run `node feedback/build.mjs`, then run
`cf deploy --prebuilt --dry-run` and `cf deploy --prebuilt` from `.cloudflare/feedback`.
The existing D1 table is defined in `feedback/schema.sql`. Static game deployments are separate.
