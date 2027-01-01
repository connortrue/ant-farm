# Belfry town sim

A small living town in the browser: citizens with needs and jobs, mood, a day cycle, a log book and a 1x / 5x / 20x speed control. Each citizen has a homeland accent, playable yip samples, caution numbers per accent and a small accent drift from daily contact. The bell board has odd jobber slots with tiers and flat wages, and citizens with their own tasks done can send help asks that follow own-things-first help rules. Two towns sit on the map with roads between them, and caravans carry members and supplies on the road with a travel log.

Static files only. No build step, no dependencies.

- `index.html`: page shell
- `styles.css`: layout and phone styles
- `app.js`: 2D canvas view, controls, voice line, Voices panel, bell board, Help panel, Caravans panel, send form, travel log, save/load and log book
- `town.mjs`: town simulation (citizens, jobs, needs, mood, day cycle, accents, caution, drift) with T-803 and T-800 hooks into the day loop
- `help.mjs`: own tasks, odd jobbers, help asks, free windows, yes chance, Help readout and save/load
- `caravans.mjs`: towns, roads, caravans, supply draw and drain, road needs, turning back, arrival and travel log
- `rules/accents.json`: rules data for the six invented homelands, one sound recipe per homeland, caution values, drift limits, help rules, tiers and flat wages, towns, placement, colours, road lengths and caravan rates. No real people, culture or language is named.
- `tests/accents.test.mjs`: T-801 tests
- `tests/help.test.mjs`: T-803 tests
- `tests/caravans.test.mjs`: T-800 tests
- `docs/design/t800-caravans.md`: T-800 design note
- `docs/evidence/`: saved red and green test runs (`t801-*`, `t803-*`, `t800-*`)

Open `index.html` through any static web server (for example `python3 -m http.server 3024`) so the page can load `rules/accents.json`.

Run tests:

```sh
node --test tests/accents.test.mjs
node --test tests/help.test.mjs
node --test tests/caravans.test.mjs
```

## How accents and caution work

- An accent is a sound recipe: pitch offset, rhythm, vowel shift and yip shape. It is seeded from the citizen's homeland. The voice line has 3 to 5 playable yip samples.
- Caution is per citizen and per accent: near 5 for the citizen's own accent and near 35 for outside accents. It falls with town hours of contact and rises slightly after two full days with no contact.
- Daily contact can add a small drift of a second accent, capped at 25 percent of the way to that recipe. The homeland accent stays the base accent.
- High caution lowers the weight of a partner for a shared job, a trade or a help ask. It never changes food, rest or housing.
- Each citizen has a reset button in the Voices panel. One toggle sets the whole town's caution to zero.

## How help asks work

- The bell board lists odd jobber slots: jobs nobody is assigned to, each with a tier (Light, Steady, Heavy) and a flat wage. Tiers and wages come from rules data, not from value paths.
- A citizen finishes today's own tasks by working at their work lot. Only a citizen with today's own tasks done may ask or accept help, and never on a road, never asleep.
- A citizen with own tasks done selects a task (their own task or an open odd jobber slot) and one other citizen to ask. The asker shows a small `?` above their head while the ask waits for an answer.
- The helper must be in the same town, awake, own tasks done, not busy, and must have not helped today. One help task a day per helper.
- Own things first: the helper drops the ask at once if hunger, rest or low mood calls, or a shift calls. Self-care goes first and free hours come from leisure only (2 hours a day), never sleep or meals.
- Free window: the task must fit in both the helper's free hours left and the time before their next need is due, else the helper says no with a reason.
- Yes chance starts from a flat base rate, then adds small mood and own-need terms and subtracts the T-801 caution number toward the asker's accent. No T-802 value paths are used.
- If refused or dropped, the asker does the task alone; the asker's needs keep running. A finished help adds a small capped social and mood gain to both citizens.
- The log has plain lines for ask, yes, no and dropped, each with a reason. Click or tap a help log line to open the ask and its reason. The Help panel shows the day's asks, who said yes or no and why, and each helper's free hours left.
- Save and Load buttons keep the town, help asks, odd jobber slots, free hours, towns and caravans in browser local storage.

## How caravans work

- Two towns appear on the map, each with its name and colour from rules data. Town 2 gets its own small set of lots around its centre. Roads are drawn between town centres as visible lines.
- Sending a caravan opens a small form: origin town, members, destination, food, water and goods cargo. The party leaves at once and draws its chosen supplies from origin town stock on the same tick. The Caravans panel shows the drop in town stock at once.
- Road length drives travel time: road hours from length plus the walk time Belfry already uses. The party moves along a dashed route line and arrives after that time, never at once.
- Food and water drain per member for every hour on the road. If supplies run out, the party gets hungry and thirsty, mood drops, and the matching need falls. If hunger or thirst hits zero, the party turns back and the travel log says why. Returned members and leftover supplies go back to the origin town.
- On arrival, members join the destination town and remaining food, water and cargo goods go into its stock. The travel log records expected and real arrival time.
- Members on a road cannot ask for help, be asked, or take a bell-board task. They are not drawn at town lots; their caravan marker shows their place on the route.
- Town colour, placement, road lengths, drain rates and shortage rates live in `rules/accents.json` under `caravans` so a designer can change them without code.

