# Velocity Rush 🏎️

A 3D street-racing game in the spirit of Need for Speed. It runs in any modern browser using Three.js and WebGL, with no build step and no internet connection required.

## Features
- **Realistic driving physics.** Tyre grip that peaks and then drops off as the car slides (Pacejka model), weight shifting under braking and acceleration, rear-wheel drive with wheelspin, a 6-speed automatic gearbox, aero drag, a handbrake for drifting, nitrous, and an ABS/stability assist.
- **Fully synthesised audio.** The V8 engine follows the revs, with backfires, a turbo blow-off, tyre screech, wind, road rumble, crash sounds, and opponent engines that pan left/right and shift pitch as they pass.
- **3D world.** Sky lighting with reflective car paint, shadows, tyre smoke, skid marks, body roll and dive, trees, a town, a grandstand and mountains.
- **Racing.** A 3-lap race against 5 AI drivers, with a minimap, rev gauge, lap times and a results screen.
- **Controls.** Keyboard on desktop, on-screen touch buttons on phones.

## Run
```sh
node serve.js
```
Open `http://localhost:8765`, or open one of the printed local-network addresses from another device on the same Wi-Fi.

## Controls
| Key | Action |
|---|---|
| W / ↑ | Throttle |
| S / ↓ | Brake / reverse |
| A D / ← → | Steer |
| Space | Handbrake |
| Shift / N | Nitrous |
| C | Change camera |
| R | Reset car to track |
| M | Mute |
| P / Esc | Pause |
