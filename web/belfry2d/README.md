# Belfry 2D town sim (travel time, work time, skill checks)

Static page, no build step, no dependencies. Open `index.html` through any static web server.

- `town.mjs`: town sim. Citizens walk between home and job at a real walk speed (distance / speed), batches take work time, each job has a skill that sets batch time and fail chance, failed or interrupted batches waste the supplies spent, and a builder waits idle until planks are in stock.
- `app.js`: 2D canvas view, speed 1x / 5x / 20x, Pause, tap panel, job log and log book.
- `index.html`, `styles.css`: phone-first page shell.
- `tests/sim.test.mjs`: sim tests, run with `node --test tests/sim.test.mjs`.

Ticks are 0.1 s at 1x. Speed 5x and 20x run 5 or 20 times as many ticks per second, so travel and work scale with speed and nothing teleports.
