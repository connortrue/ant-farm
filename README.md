# Belfry town sim

A small living town in the browser: citizens with needs and jobs, mood, a day cycle, a log book and a 1x / 5x / 20x speed control. Each citizen has a homeland accent, playable yip samples, caution numbers per accent and a small accent drift from daily contact.

Static files only. No build step, no dependencies.

- `index.html`: page shell
- `styles.css`: layout and phone styles
- `app.js`: 2D canvas view, controls, voice line, Voices panel and log book
- `town.mjs`: town simulation (citizens, jobs, needs, mood, day cycle, accents, caution, drift)
- `rules/accents.json`: rules data for the six invented homelands, one sound recipe per homeland, caution values and drift limits. No real people, culture or language is named.
- `tests/accents.test.mjs`: T-801 tests
- `docs/evidence/`: saved red and green test runs

Open `index.html` through any static web server (for example `python3 -m http.server 3024`) so the page can load `rules/accents.json`.

Run tests:

```sh
node --test tests/accents.test.mjs
```

## How accents and caution work

- An accent is a sound recipe: pitch offset, rhythm, vowel shift and yip shape. It is seeded from the citizen's homeland. The voice line has 3 to 5 playable yip samples.
- Caution is per citizen and per accent: near 5 for the citizen's own accent and near 35 for outside accents. It falls with town hours of contact and rises slightly after two full days with no contact.
- Daily contact can add a small drift of a second accent, capped at 25 percent of the way to that recipe. The homeland accent stays the base accent.
- High caution lowers the weight of a partner for a shared job, a trade or a help ask. It never changes food, rest or housing.
- Each citizen has a reset button in the Voices panel. One toggle sets the whole town's caution to zero.
