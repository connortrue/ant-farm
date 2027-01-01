# T-800 — Belfry caravans between towns

Design note written before the build. Branch: `t800/caravans`, cut from `t803/help-asks` at `7653ef7`.

## Look and feel

- Two towns sit on the existing canvas map. Each town has a name, a colour and a centre from rules data. Town 1 keeps the current lots in their current places. Town 2 gets a small set of lots around its centre: hall, market, farm, workshop, garden and houses.
- Each town is drawn as a tinted town area with a coloured ring and name. Roads are drawn between town centres as thick tan lines. An active caravan draws a dashed route line from origin to destination and a marker that moves along it.
- A new **Caravans** panel shows:
  - each town's stock (food, water, goods, coins-worth visible as goods),
  - a **Send caravan** button that opens a small form: origin town, members, destination, food, water and goods cargo,
  - every caravan: members, supplies carried, origin, destination, expected arrival time, real arrival time, status and latest event.
- A **Travel log** panel keeps one line per caravan with departure, expected arrival, real arrival and events on the way. Arrival lines show expected against real time.

## Rules data (`rules/accents.json` → `caravans`)

- `towns`: `{ id, name, color, x, z, stock: { food, water, goods } }`. Placement and colour come only from this data. Town 2 position or colour can change without code.
- `roads`: `{ id, from, to, length }`. Roads are undirected for travel. Road length drives travel time.
- `roadTravelHoursPerUnit`: road hours per unit of length.
- `walkSpeed`: world units per real second used by the existing walk code (4.2). One town hour is 60 real seconds at 10 Hz, so walk hours = `length / (walkSpeed * 60)`.
- `foodPerMemberPerHour`, `waterPerMemberPerHour`: supply drain per member per town hour on the road.
- `shortageNeedDrainPerHour`: drop in party hunger/thirst per hour after food/water runs out.
- `shortageMoodDropPerHour`: mood drop per hour while food or water is missing.
- `shortageNeedStart`: 100. Party needs `hunger` and `thirst` run from 100 down while supplies are missing. A need at zero turns the party back.

Travel time in ticks: `round((length * roadTravelHoursPerUnit + length / (walkSpeed * 60)) * 60 * 10)`. This is road time from length plus the existing walk time. Travel time is never less than 1 tick.

## Simulation model

### Towns and lots

- `state.towns` is built from rules data with copied stock. `state.lots` keeps the existing town 1 lots and adds town 2 lots with `townId`. Town 1 lot ids and positions stay unchanged so T-801 and T-803 tests keep their exact setup.
- Every citizen gets `townId`, `onRoad` and `caravanId`. `chooseJobs` gives work only in the citizen's own town. Town 1 job choices stay the same.

### Sending a caravan

`sendCaravan(state, { originTownId, destTownId, memberIds, food, water, goods })`

- Checks: towns exist, distinct, road exists, members exist, all in origin town, awake or not is not required, none on road, none with an open help ask (pending or accepted). Supplies are non-negative and no more than origin stock.
- Draws food, water and goods from origin stock at once. Town stock shows the drop on the same tick.
- Creates a travelling caravan with `departTick`, `expectedArrivalTick`, `realArrivalTick: null`, `status: 'travelling'`, `progress: 0`, `needs: { hunger: 100, thirst: 100 }`, supplies, members, route and event list.
- Marks each member `onRoad = true`, `caravanId = id`. Members cannot ask for help, be asked, or take a bell-board task while marked on road. The T-803 road check also reads this flag.

### On the road

`updateCaravans(state)` runs each tick.

- Progress = elapsed ticks / travel ticks. The party moves along the route line.
- Food and water drain every tick by `members * perMemberPerHour * dtHours`. Amounts are clamped at zero.
- When food reaches zero, the party is hungry; when water reaches zero, it is thirsty. Each shortage lowers party mood and each member's mood, and logs one event per shortage type.
- While a supply is missing, the matching need (`hunger` or `thirst`) drops by `shortageNeedDrainPerHour * dtHours`.
- When `hunger <= 0` or `thirst <= 0`, the party turns back. Status becomes `returning`; the log records the reason (for example "turned back: hunger hit zero (food ran out)"). Members stay on the road until they get back to the origin.
- Return travel takes the same ticks as the distance already walked, never less than 1 tick. On return, leftover supplies go back to origin stock, members rejoin origin town and leave the road, `realArrivalTick` is written, status is `returned`, and the log records the return.
- On arrival at destination, status is `arrived`, `realArrivalTick` is written (real tick), remaining food, water and goods go into destination stock. Members join the destination town: `townId`, `homeLot` and `workplaceLot` point at destination lots, `onRoad` clears. Log records arrival and expected vs real time.
- Travel log has one entry per caravan, built fresh from caravan state, with departure, expected arrival, real arrival, members, supplies and all events.

### T-801 and T-803 compatibility

- On-road citizens are skipped by normal town movement, jobs, social rounds and accent contact, so they do not wander back into the old town.
- T-803 `isOnRoad` returns true when `c.onRoad` is true, so help asks and bell-board tasks stay blocked on the road. `updateOwnTasks` skips on-road citizens.
- Save/load keeps the new state because it is plain JSON on `state`. Old saves without towns/caravans get a minimal backfill.
- No auto-generated caravans run in the day loop. Caravans are sent by the player through the form or API, matching the help-ask pattern.

## Tests (first, red then green)

New `tests/caravans.test.mjs` covers:
1. Rules data drives town placement and colour, and road travel time grows with road length.
2. Sending a caravan subtracts food, water and goods from origin stock at once and does not arrive at once.
3. Travel time from road length: expected arrival tick equals the formula; stepping to that tick arrives.
4. Food and water drain per hour per member on the road (tolerance check).
5. Arrival moves members to the destination town and goods into destination stock, writes expected and real times, and travel log shows both.
6. Shortage sets hungry/thirsty and lowers mood; empty need turns the party back, logs the reason, and returns members to origin.
7. Members on the road cannot ask for help, be asked, or take a bell-board task.
8. T-801 and T-803 test files still pass unchanged.

## Blind-check fixes

- T-803: one open ask per asker; a new ask while a pending or accepted ask exists is refused with "already has an open help ask".
- T-800: returning caravans keep draining supplies and member needs every tick on the way home, with road needs accumulated to three decimals so small per-tick changes are kept.
- T-800: `loadTown` backfills missing town lots, so Eastmere gets its lots and arrivals get a home lot and a workplace lot in Eastmere.
- T-801: when all homeland caution values tie, `voiceReadout` names the citizen's own homeland.

Merged into main: T-801, T-803 and T-800 are merged as one set; the full test suite passes 41 tests.
