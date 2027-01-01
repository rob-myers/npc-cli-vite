# Camera

The World's camera: `service/camera-controls.ts`, a custom `MapControls`, driven by `WorldView`.

![the camera, overall](camera/camera-overview.svg)

Its parts, each a section below:
1. **Gestures and keys**: what a drag, a wheel, a finger or a key moves.
2. **Framing**: the fov, and the floor seen at each zoom stop.
3. **Zoom**: two stops, eased between. Only a pure pinch zooms.
4. **Turning**: about `target`, or a pivot.
5. **`embodied` mode**: what may be steered, by zoom.
6. **WASD heading**: where the w-key heads, from the view.
7. **Following the player**: the view frames them and their frontier.

The diagrams are in `docs/camera/`. `diagrams.py` there regenerates them, writing to the folder it is run from.

**Setup**
- Props flow: `WorldView.tsx` `ctrlOpts` → `<CameraControls>` (JSX wrapper) → `<primitive>` on the controls instance.
- `CameraControls.jsx` exposes a JSDoc `@typedef Props`. `WorldView.tsx` types `ctrlOpts` as `MapControlsProps`.
- r3f skips `undefined` props, so a prop `ctrlOpts` omits keeps the class default. That is how `zoomToCursor` stays on.

## Gestures and keys

![what each gesture moves](camera/camera-gestures.svg)

**Pointer** (`onMouseDown`)
- A left drag pans, a right drag turns. Shift, ctrl or alt held swaps them. A tap of Shift without a press strafes instead. The middle button zooms.
- Whilst following, panning is off (`enablePan`), so a left drag turns.

**Touch** (`onTouchStart`)
- One finger pans, and two turn or pinch.
- Whilst following, a one-finger drag moves where the player looks instead (`touchLook`), and a tap still picks. Two fingers turn or pinch as ever.
- Whilst following and paused, the player can't turn, so a one-finger drag turns the view about them (`touches.ONE` is `ROTATE`). A pan would leave them, and the follow would pull it back on resuming.
- A two-finger tap is a look, at their midpoint (`w.player.onTouch`).

**Keys**
- No key sets the fade mode. The menu's button does: a tap swaps `sight` and `sense` (from `ship`, back to `sight`), and only a long press enters `ship`.
- `0` toggles the spots overlay (`w.spots.toggle`), as **spots** in the player bar's options menu does.
- `-` and `+` (or `=`) step the camera's framing down or up through the presets, low, mid and high (`stepCameraPreset`), from whichever is nearest by fov.

## Framing

`w.view.cameraView`, `setCameraView`, `service/camera-view.ts`.

- Set by its fov and the metres of floor seen top to bottom at each zoom stop, not by the stops' distances: `distanceOfView(view, fov)`.
- So a new fov keeps the floor seen at each stop, as a dolly zoom: only the perspective changes.
- The menu's **framing** row, beneath **camera**, has the presets, a reset, and a pop-up with a vertical slider for each. Only its button opens or closes it, so it stays open beside the menu, and goes with it.
- Its presets (`cameraPresets`) are whole framings: a wider fov nearer in, its near view a smaller share of the device's base (`cameraFov` and its default stops), and its far view too (`mid` 0.85, `high` 0.7), to stay zoomed in. The default, and so `reset`, is `high` (`getDefaultCameraView`).
- Saved site-wide (`getSiteStore`, key `site`), as the light slider is. `ctrlOpts`, reset on hmr, reads it back.

## Zoom

![zoom](camera/camera-zoom.svg)

**Zoom has two stops**, `minDistance` and `maxDistance`. There is no continuous dolly.
- `zoomProgress` is what gestures move: 0 at `maxDistance`, 1 at `minDistance`. The wheel moves it by `deltaY`, a pinch by the `ln` of its spread.
- `getZoomRadius()` maps it to the radius.
- Once input pauses (`zoomSettleMs`), `syncZoom()` eases to whichever stop is nearer. So reversing partway cancels a zoom.
- It sustains itself via `dispatchEvent(changeEvent)` → `r3f.invalidate()`, which makes it work in a demand frameloop. The arriving frame dispatches nothing, so the frames can stop.

**The radius is not persistent state.** `update()` re-derives it from `position - target` each frame.
- So zoom must be written inside `update()`.
- Anything that moves the camera itself (e.g. `WorldView.lookAt`) must call `setZoomFromRadius` afterwards, else the next settle undoes it.

**Zooms aim at a point.**
- `setDollyTowards(clientX, clientY)` takes the cursor (wheel) or the pinch centroid.
- `applyZoomTowards(prev, next)` moves the camera along that aim and re-derives `target`.
- Only a **pure** pinch zooms. Two fingers also turn and pan, so `twoFingerRotateRatio` (the smoothed share of centroid motion) must be under `pinchPurity` (0.35).

## Turning

![turns pivot on a point](camera/camera-pivot.svg)

**Turns can pivot on a point.**
- `rotateAbout` names one. `WorldView` gives the zoom crosshair whilst it shows, and nothing whilst following.
- `setRotateAbout` takes it as a turn begins, mouse or touch alike. `update` then slides the whole rig by `slideAboutPivot`.
- Turning about the pivot and about `target` leave `position - target` identical, so they differ by a pure translation. That is all the helper applies.
- With no point named, the turn is about `target`.

## `embodied` mode

**`embodied` restricts what may be steered, by zoom.**

On touch `embodied` is greyed out in the World menu, and a saved one loads as `loose`.

## `loose` mode

**`loose` follows loosely.** Following, the view eases towards the follow's goal slowly (`looseFollowRate`), and a pan, pinch or turn of their own pauses it whilst pressed. Released, its momentum is dropped, so the follow eases on at once. Otherwise it is `embodied` on desktop (`isEmbodied`) and `free` on touch. It is touch's default.

Azimuth:
- Free at every zoom, and untouched by zooming.
- Where the w, a, s and d keys head is set by the view: see [WASD heading](#wasd-heading).
- The older detent, a turn let go snapping to a compass point (`detentEmbodiedAzimuth`), is kept behind `compassSnap`, which nothing sets.
- A drag turns and tilts at once, except whilst the phaser is raised.

Polar:
- Never clamped by the zoom. ONE tilt is tracked, `embodiedPolar`. A zoom neither flattens the view nor tips it back, so both angles survive it.
- A drag owns the polar at every zoom, and `shapeEmbodiedPolar` takes whatever tilt it leaves.
- Entering the mode and a reset set it to the camera's own tilt.

There is no zooming past the outer stop: the radius is only ever a zoom stop.

Whilst the player's phaser is raised (`isAiming`):
- Each turn keeps to one axis, the one its first movement favours, on touch too (`lockTouchRotateAxis`, `pickRotateAxis`).
- Lowering it frees both axes again.

## WASD heading

![wasd heading](camera/camera-wasd.svg)

**The w-key heads along a world axis whenever it can, and where it heads depends on the view alone.** So doors line up without a square view.

Which way (`getWasdDirection`, `syncWasdHeading`, `snapHeading`):
- The w-key heads up the screen, snapped onto the nearest world axis when the view is within `compassSnapRad` (20°) of it. The a, s and d keys are quarter turns from it.
- The arrow keys look rather than move, the same four ways (`lookTurnByCode`).
- The heading is taken as the first move key goes down (`wasdHeading`), and kept whilst any is held, so a camera turn mid-walk does not swerve them.
- A move key pressed afresh whilst another is held takes the heading again, from the view as it is then (`onKeyDown`). So after a camera turn, a tap re-aims.
- A held key stays held whilst another ui is clicked, e.g. a jsh job's pause, and back in the World. Its key-up is heard on the window (`onKeyUp`), so it is let go wherever it is released. Only the window losing focus, e.g. another tab, lets go of every key (`onBlur`).

Whilst a `wasd_delta` runs (`isWasdDriven`: it asked `getWasdDirection` within `wasdAlign.drivenMs`):
- A held move key turns the view towards the nearest axis, until just within 20° of it (`alignWasdAzimuth`). No further: the view keeps its slant.
- Till then the heading is not kept: the w-key heads up the screen, curving gently as the view turns. Once the view is within 20° it snaps onto the axis, and is kept.
- So a given view always ends heading the same way, never depending on the way before.
- The turn is quick, slowing as it nears: its speed is what is left over `wasdAlign.secs`, between `minRadPerSec` and `maxRadPerSec`. Each frame's step goes through `sphericalDelta.theta`, divided by the damping.
- A drag or a `lookAt` comes first. Letting go stops the turn where it got to.

The HUD:
- The compass, desktop and touch, names `compassPoint`, the point nearest the w-key's heading (N is -z). A white marker on its rim shows where that point truly lies on screen (`wasdSkew`), so it never jumps as the w-key snaps.

## Following the player

The follow button toggles following in every mode. Held whilst not following, it pans to the player once (`w.view.lookAtPlayer`). On touch the compass, following alone, toggles a far look, and held whilst there is none, looks far until let go. Whilst any far look is on, the desktop's too, the compass's letter shrinks as if zoomed out, and the grey arc of their look on its circle (`CompassFov`, ±45°) thickens and turns green. A far look frames the frontier in any mode (`framesFrontier`), easing back once it ends.

![following](camera/camera-follow.svg)

Whilst following, the view frames the player and their frontier: the furthest point ahead that they can see.

**Turning it on**
- `follow` is on or off (`setFollow`), off by default on touch. The button, or a tap of `f`, toggles it, but a tap whilst in follow.aim goes back to followed. A long press of `f` turns on follow.aim too (gaze mode), which ending following ends. In follow.aim, it lets go of any lock-on instead.
- `holdFrontier` (MCP's way to show the player) frames them the same way without the follow. It is a `lookAt` tracking the goal, and `frontierHold` keeps it running until the camera is next touched (`onCameraStart`).

**The frontier**
- `service/player-frontier` reads it off the light sweep. A fan of the sweep's polar table, either side of where their head faces, is read back off the GPU (`playerLight.readTable`) into one kept `ReadbackBuffer`.
- One read is in flight at a time, at most one per `frontierConfig.readMinMs`. A read asks for a frame only when the reach changes.
- `reach` is the furthest of the fan. `ahead` is the vector to the frontier point, not eased: `easeFrontier` eases the zoom and pan towards it once, at `frontierConfig.smoothRate` (`calmRate` off the mesh, `backRate` drawing in once a far look ends), so they land together. It gathers speed no faster than `glideAccel`, so a long look eases in rather than leaps, and a long pan, e.g. a 180° turn, still lands quickly. Paused, they hold where they are, e.g. a look running out stops with the World. Unpaused, the ease ramps back up to speed over `frontierConfig.resumeSecs`, so it never jerks off.

**What changes it**
- **A look caps it** (`w.player.look`, the distance in force `lookReach()`). The light still limits it: the frontier is the nearer of the two.
  - A right click or two-finger tap sets the distance (`base`). A right click on an obstacle or a doable is no look (`lookAtPick`). It stays as they walk and turn, until another tap or the hud-toast's "x".
  - In follow.aim (gaze mode), it is held at `followAimMetres` (1m) whilst on (`steer`), then given back. A far look is suppressed meanwhile.
- **A far look is suppressed** in follow.aim, and in followed unless they strafe, stood, by strafe mode or a lock-on (`w.player.farInForce`). Raised too. On touch or not following, it always holds. Suppressed, it is kept, and cast afresh once back in force. A tap then sets the focal distance as ever.
- **A far look extends it**: a long press of `q` (`longPressMs`) turns it on (`w.player.setFarLook`), and another casts it afresh from where they stand. A tap ends it, leaving psi as it is. Raised, it casts along the muzzle's line (`farBearing`). A look, e.g. an arrow key or the pointer, casts along itself at once, raised too: the muzzle's line will pass through it, so it never waits for the arm to come round.
  - It casts to the first wall, door, or obstacle tall enough to hide someone stood, e.g. a cargo crate (`spanBlocksStood`, as the light takes them), up to `farLookMetres` (40m), past the light and the outer stop. The view reaches `frontierConfig.farPadMetres` beyond it, so the wall, and the red dot whilst aiming, keep clear of the canvas edge. A hull window ends it too, where the cast leaves the ship (`RaycastResult.out`), and the readout greys, keeping its last number. It follows their facing, or the pointer in gaze mode.
  - Whilst they turn it holds still, and casts nothing. `recastFarLook` samples their bearing each `farRecastRad` of turn, each tick, and casts only once no sample for `frontierConfig.farSettleMs` has found them turning faster than `farTurnRate`. So nothing glimpsed mid-turn moves it, and a turn costs one cast. The cast shows as it lands, and the camera's own ease carries the view there in a straight line. So a 180° turn along a corridor pans straight along it. The first cast lands at once. Meanwhile the frontier is the far look's alone (`farAhead`), never swapped for the light's, whose readback stops.
  - Stood still it follows the body, never the head, which glances and sways. Sat or lain it follows the head (`farFacing`). Every gait sways the head, and a cast a few degrees off a corridor's axis hits its side wall. So in a gait it follows where they head (`desiredVelocity`), which a turn on the move reaches at once. Strafing or backwards, it follows the body.
  - It casts again (`castFarLook`) only once it swings `farRecastRad`, or a door that stopped it opens (`extendFarLook`). A door recasts along the line it holds, from where that was cast, and only a longer reach is taken. A door shut changes nothing: ending it does.
  - Moving, it holds its distance whilst on. Walking along it shortens it (`farReach`), so its far end stays put. So passing doors or windows sideways changes nothing, and a fresh view needs a turn or a fresh press.
  - It is the look's `far`, in force over `steer` and `base` whilst on. Ending it sets `base` to `farEndMetres` (1.5m), a near focus.
  - The debug **rays** overlay draws each far cast (key `{playerKey}/far`), and a line from the player's select ring to the frontier the camera frames, blue whilst a far look is on, else white (`LightSweep`).
- **Aiming frames the line, not the dot.** The dot stops at whoever the line meets, so sweeping past someone would leap the view. The far look along the muzzle reaches the first wall or door, past anyone, so it changes only as the walls do.
- **The hud-toast.** Whilst a cap holds, the bar shows its reach: "focal 2m" (their focal distance), in gaze mode too, "focal.max" for a far look, in blue, greyed without a number whilst suppressed. Raised, "aim.max" greys, but keeps the dot's range. It is joined to "followed" (or "follow.aim") beside it. Its number is lime, or sky blue whilst gaze mode steers it. It has no "x". With the phaser raised the hud-toast says "aim" ("aim.max", in blue, whilst a far look is on) and shows the dot's range instead.

**How the view frames it** (`easeFrontier`, in `onCameraFrame`)
- **The pan.** `followPlayer` holds the target `frontierConfig.panFrac` (0.5) of the way along `ahead`, at every zoom (`getFollowGoal`). The aimed zoom-in heads there too.
- **The offset eases with the zoom**, else the view lunges ahead then pulls back, e.g. as the phaser is raised. It is never longer than wanted, so keeps pace as the frontier draws in. Its direction always eases, so a sweep never snaps it round.
- **The stops sit further out**, as the 30° fov is narrow.
  - `controls.minDistance` eases to the nearest radius that fits the player and their frontier, with `frontierConfig.margin` to spare. It is clamped between `frontierConfig.nearFrac` of the travel and the persisted outer stop. So zoomed in, a follow is as far out as a free look zoomed out.
  - A far look, aiming too, lets it go `frontierConfig.farOuterScale` past the outer stop, e.g. so the wall fits across a narrow canvas. The red dot, on the way to the wall, fits too. Raised alone, the view keeps the look's own framing. Not on touch, where the zoom is the pinch's alone, except during a far look (the compass).
  - `controls.maxDistance` is that times the persisted stops' ratio (`getFrontierStops`).
  - `t` is measured off the live stop, so a drawn-in view is still fully zoomed out.
  - Not following, both ease back to the persisted stops (`holdFrontier` only pans).
- A `lookAt` in `embodied` carries the stops on its own alpha, so the zoom lands with the pan.
- **On touch** the stops are never drawn in (`getFrontierStops`). A follow only pans, and a pinch zooms continuously between the persisted stops (`freeZoom`), resting wherever it is let go.

**Load, pause and respawn**
- **Until the world has risen** (`w.fold`) and the frontier is read, the stops and offset hold where they are. An early reading can be far off.
- **The saved camera keeps its live stops** (`PersistedCamera.stops`). The controls seed the zoom in them (`openStops`), so a load whilst following opens where it was.
- **Paused**, the World's tick stops, so `onCameraFrame` runs `followPlayer` instead, once the World has run unpaused. A pan under way lands rather than rushing on unpause.
- **A respawn or a switch of player** (`spawned`, `set-player`) calls `onPlayerRespawn`. The frontier is read afresh, and a follow pans there, never quicker than `respawnPanMinMs`. Within `respawnPanSkipMetres` (2.5m) of the camera, unpaused, e.g. a step off a seat, it does not pan: the follow carries on, as a pan landing softly would stall it whilst they walk on.
- Whilst any `lookAt` runs, the frontier's pan eases at `calmRate` rather than snapping, so a turn mid-pan glides. The `lookAt` eases the zoom itself.
- `wasd_delta` emits nothing whilst the npc fades (`npc.fading`): from a seat, a step or a look would be from where they no longer are.
