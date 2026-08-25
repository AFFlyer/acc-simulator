# Contributing

Issues and pull requests are welcome. Keep changes focused and preserve the simulator's dependency-free browser runtime.

## Before opening a pull request

1. Run `npm test` with Node.js 18 or later.
2. Open `index.html` in a browser and exercise the affected controls and scenarios.
3. Add a deterministic regression test for behavior changes when practical.
4. Update both READMEs when user-visible behavior or stated results change.

Do not weaken safety assertions or change calibrated constants without explaining the model rationale and providing before/after measurements. Avoid tests that depend on wall-clock timing or unseeded randomness.

## Reporting problems

Use GitHub Issues for reproducible bugs and feature proposals. For a security concern, follow [SECURITY.md](SECURITY.md).
