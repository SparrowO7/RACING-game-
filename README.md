# NEON STREET RUN

https://1race.netlify.app/

An original low-poly arcade street racer that runs in a browser and as a desktop app.
Plain HTML/CSS/JS with [Three.js](https://threejs.org) — no framework, no build step for
development, and no network access required at runtime.



All art is generated in code: the cars, circuits, city, sky and textures are procedural,
and every sound is synthesised with the Web Audio API. There are no third-party game
assets in this repository.

## Play

```bash
npm install
npm run serve        # http://localhost:8200
```

ES modules need to be served over HTTP — opening `index.html` from the filesystem will
not work. To play on a phone, open `http://<your-LAN-IP>:8200` from the same Wi-Fi.

Desktop app:

```bash
npm start            # Electron
npm run build        # packaged Windows installer in dist/
```

## Controls

| Action | Player 1 | Player 2 | Touch |
| --- | --- | --- | --- |
| Drive / steer | `W A S D` or arrows outside split screen | Arrow keys | wheel, arrows or tilt |
| Handbrake (drift) | `Space` | `Right-Shift` | DRIFT |
| Nitrous | `Left-Shift` | `Numpad 0` | NOS |
| Slow-mo | `C` | — | — |
| Gear up / down | `E` / `Q` | `.` / `,` | AUTO by default |
| Reset car | `R` | `Right-Ctrl` | RESET |
| Pause / menu | `Esc` | | tap menu |

Tap the handbrake to swing the tail out, then hold the slide with counter-steer and
throttle — grip returns as the slip angle comes down. Shift up to unlock more speed.

Mobile: choose Wheel or Arrows under Driving. Dragging outside the wheel stays captured until release.
Gentle, Normal and Quick adjust tilt sensitivity. Thumb input temporarily overrides tilt.
Hold DRIFT for the handbrake or NITRO for boost while steering.
MENU / PAUSE is always available, including during the countdown. Resume continues the
race, Restart resets it, and Exit to Menu discards the race and waits for Start Race.
Returning from another app leaves the race paused. Portrait also suspends gameplay.
The Fullscreen button requests browser fullscreen; browser/OS policy can refuse it.

Enable TILT while holding the phone comfortably. Settings provide INVERT TILT and
CENTER TILT; rotating the screen or resuming recalibrates steering. Motion sensors need
HTTPS (or localhost), so an ordinary LAN HTTP URL can test touch controls but not tilt.
Unsupported sensors or denied permission fall back to the touch wheel.

Camera settings work on desktop and mobile: Far Chase preserves the original view,
Close Chase moves nearer while keeping road visibility, and Cockpit / Driver uses a
lightweight cabin. Switching interpolates immediately without resetting race state.
The selection survives map changes and page reloads in the same browser session.

## What's in the menu

Mode (solo vs 3 AI, or two players split-screen), lap count, five circuits, time of day
(day / dusk / night), graphics quality, and a garage with five cars that genuinely differ
in top speed, acceleration, handling, grip, nitro and silhouette — plus paint, underglow
and wheel options that are purely cosmetic and never touch the physics.

## Layout

```
index.html style.css   the page
js/                    game modules (physics, cars, tracks, world, AI, UI, audio, …)
vendor/                Three.js, committed so the app runs offline
electron/              desktop wrapper
tools/                 dev server, validation suite, build scripts
```

`js/` has one responsibility per module. The handling model lives entirely in
`physics.js`; `cars.js` and `maps.js` are pure data, so adding a car or a circuit needs no
code changes.

## Validation

There is no browser in CI, so the parts that can be checked headlessly are:

```bash
npm run check
node tools/check-visuals.mjs  # geometry and resource lifecycle smoke checks; no GPU needed
```

- **imports** — every named import resolves
- **cars** — gear tables are monotonic and reachable; the baseline car still gears exactly
  as it originally did
- **tracks** — no self-intersections, no sections crowding each other, drivable corner
  radii, uniform sampling, correct normal direction
- **time of day** — every field the renderer reads is present; the glow registry scales
  and respects its floors
- **input** — the touch controller's interface matches the keyboard controller's, edge
  flags self-clear, quality presets are ordered by cost
- **physics** — a headless driving simulation: nitrous, braking and reverse, drift and
  recovery, surface grip, frame-rate independence, NaN fuzzing, car-to-car collisions and
  tunnelling at top speed
- **mobile/menu/camera** — explicit tilt directions and angle wrap, captured touch input
  cleanup, keyboard signs, pause/countdown/lap transitions, viewport aspect, fullscreen
  success/refusal, and camera transitions through simulated corners/drift/impact shake.
  DOM and fullscreen boundaries are mocked here; these are not physical-device tests.

This suite has caught several bugs that reading the code did not, including nitrous being
silently cancelled by the gear speed cap and cars passing through each other above
240 km/h.

The procedural art now includes shaped body panels, open wheel arches, framed glazing,
spoked wheels with stationary calipers, soft underglow and sky reflections. Each circuit
has district scenery: Dockside cargo cranes, Waterfront marina and cable bridge, Canyon
rock formations, Grand Circuit's stepped tower, and Airport hangars and control tower.
Roads include textured asphalt, continuous corner kerbs, grid markings and named gantries.
`vehicle-design.js`, `road-design.js` and `scenery.js` own these visual details. Geometry
checks cover all cars, wheel options, maps and quality presets, but do not replace a
browser check of the final rendered appearance.

## Deploy

```bash
npm run build:web    # assembles dist-web/ (~1.5 MB)
```

`netlify.toml` builds and publishes that directory. Any static host works — the output is
plain files with no server requirements.

## Licence

Project code: MIT. Three.js is bundled in `vendor/` under its own MIT licence
(`vendor/three.LICENSE`).
