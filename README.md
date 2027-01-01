# Belfry town sim

A small living town in the browser: citizens with needs and jobs, mood, a day cycle, a log book and 1x / 5x / 20x speed control. Travel and work take real time, each job has a skill check, and supplies wait on the clock.

Static files only. No build step, no dependencies.

- `index.html` — page shell (phone first)
- `styles.css` — styles
- `app.js` — 2D canvas view, speed 1x / 5x / 20x, Pause, tap panel, job log and log book
- `town.mjs` — town sim: positions and walk speed (distance / speed), work time per batch, skill per job (batch time and fail chance), supplies spent at batch start so a fail or an interruption wastes them, a builder that waits idle until planks are in stock
- `tests/sim.test.mjs` — sim tests
- `tools/build-inline.mjs` — builds the single-file inline copy from the four page files above

Run tests:

```sh
node --test tests/sim.test.mjs
```

Local preview: open `index.html` through any static web server (for example `python3 -m http.server 3024`).

## Inline copy for the gate

`index.html` and the two scripts are ES modules (`app.js` imports `./town.mjs`), so the page is four files on purpose. For a single-file copy, inline them in this order:

1. `styles.css` into a `<style>` tag in `index.html` (replaces the stylesheet link)
2. `town.mjs`, then `app.js` with its `import { ... } from './town.mjs';` line removed, into one `<script type="module">` (replaces the script tag)

One command from a clean checkout of `main` (no install):

```sh
node tools/build-inline.mjs ../preview-gate/worker/belfry_inline.js
```

That writes an ES module whose default export is the single-file HTML string. Use `html` as the second argument (or a `.html` output name) for a plain single-file page instead:

```sh
node tools/build-inline.mjs dist/belfry.html html
```
