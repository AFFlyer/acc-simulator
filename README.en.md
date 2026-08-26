# ACC Simulator

English | [日本語](README.md)

[![Tests](https://github.com/AFFlyer/acc-simulator/actions/workflows/test.yml/badge.svg)](https://github.com/AFFlyer/acc-simulator/actions/workflows/test.yml)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

A deterministic, dependency-free browser simulator for exploring adaptive cruise control (ACC) behavior. It supports controller comparison, degraded sensor and target-tracking models, selectable stationary-object policies, curve-aware speed planning, and manual driving.

## Run

Open `index.html` in a modern browser. No build step or server is required.

```bash
open index.html  # macOS
```

The simulator does not use external APIs, CDNs, cookies, or analytics, and does not transmit input or driving data over the network.

## Controls

| Input | Action |
|---|---|
| `A` | Toggle ACC |
| `Up` / `Down` | Adjust set speed by 5 km/h with ACC on; throttle/brake while held with ACC off |
| `Space` | Pause/resume |
| `R` | Reset |
| Drag on road | Move the lead vehicle; in Manual mode, click to add one |

## Models and scenarios

The selectable longitudinal controllers are CTHG (default), IDM, and PID. A common safety layer applies comfortable braking below a 4 s TTC and emergency braking below a 1.5 s TTC or when the required deceleration exceeds normal braking capability. Normal operation is jerk-limited.

The seven scenarios cover steady following, lead-vehicle braking, cut-in, stop-and-go, curved-road driving, free driving, and manual interaction. Sensor controls model sampling and hold, seeded Gaussian noise, low-pass filtering, target confirmation, and target-loss hold.

The simulation advances in deterministic 20 ms physics steps independent of display refresh. Collision checks use vehicle dimensions and swept motion between steps. Controller and HUD logic consume the same measured target state rather than bypassing the sensor model.

## Test

Node.js 18 or later is required only for the headless test harness:

```bash
npm test
```

The 42 deterministic checks cover standard scenarios, stationary-object stopping, collision geometry, target tracking lifetime, filter resets, PID time-step consistency, and reproducible random noise.

## Repository layout

| Path | Purpose |
|---|---|
| `index.html` | Complete simulator (HTML, CSS, and JavaScript) |
| `test.js` | Deterministic regression and physical-consistency checks |

## Scope and safety

This project is intended for education, controller comparison, and parameter-sensitivity experiments. It is not a vehicle ECU, a functional-safety analysis, a homologation tool, or a validated model of a specific vehicle. Tire dynamics, grade, aerodynamics, load transfer, communication delays, occlusion, false detections, and diagnostics are simplified or absent.

Contributions are described in [CONTRIBUTING.md](CONTRIBUTING.md). The project is available under the [Apache License 2.0](LICENSE).
