# clawd-band

A Claude Code mod: Clawd (the orange logo character) lives in the band above the prompt,
walks, reacts to the session and teases the user. UI text and quips are Russian.

## Layout

- `hooks/register.tsx`: all logic and drawing. Pure functions (`step`, `react`, `poke`,
  `toolStart`/`toolEnd`, `agentStart`/`agentEnd`, `contextNote`, `pose`, `snow`/`bats`) + hooks.
- `hooks/quips.ts`: every phrase (`Q`) and turn-summary templates (`FACTS`).
- `types/index.d.ts`: `$.state` contract (`Clawd`), `Memory` (kept in `$.store`), `TurnStats`.
- `hooks/register.test.ts`: tests for the pure logic and rendering.
- `.claude-plugin/`: `plugin.json`, `marketplace.json` (marketplace `local-mods`, source `./`).
  `.claude-plugin/types/` is engine-generated: never edit or commit it.

## Commands

- Validate (also type-checks): `claude plugin validate .`
- Test: `claude plugin test .`
- Apply changes in a running session: `/reload-plugins` (installed as `clawd-band@local-mods`,
  read straight from this folder).

## Engine rules learned the hard way

- Call `$` at the call site only (`$.fs.read(...)`); passing `$.x.y` as a value fails validation.
- `ui.render` may read state but never write it. Width (`cols`) lives in a module variable
  set while drawing and read by the timer.
- A reload keeps `$.state`: always merge `{ ...INITIAL, ...stored }` before use.
- Subagents: count buddies by `turn.start`/`turn.complete` with `e.agentId`, not by the
  `Agent` tool call (background agents return immediately).
- `$.session.usage()` without `breakdown` is free; `context.percent` drives context quips.
- Tests: a test hook answers a `$` call as `{ value }`; stub `turn.start`/`turn.complete`
  bottoms; use `mock.clock(on)` for time; `Math.random` is read-only.

## Look

- The idle sprite must equal the Claude Code logo exactly:
  ` ▐▛███▜▌ ` / `▝▜█████▛▘` / `  ▘▘ ▝▝  `, colour theme key `claude`.
- Poses and moods use only block glyphs; every sprite row is 9 cells, the side column 4.
- Hats add a 4th row only when `maxRows >= 4`; too small a band hides Clawd.

## Behaviour knobs (register.tsx)

- `TPS` 10 ticks/s, sleeps after 3 min idle, long-turn complaint after 90 s.
- Haiku jokes: `model: 'haiku'` only, `AI_EVERY` 60 s, `AI_CHANCE` 0.6, 60 max tokens;
  toggled by `/clawd ии`. Never switch to the session's model.
- Seasons: New Year 20.12–10.01, Halloween 24.10–01.11; `/clawd ёлка|хэллоуин|праздники`.
- Context quips at 50/75/90 %, relief after `/compact` drops it below 30 %.
- Rate limits (`usage.rateLimits`): five-hour window teased when burnt at >= 40 %/h, else at 80/95 %;
  weekly at 70/90 %. Each window+threshold once (`limitSaid`).
- Subscription renewal is not exposed by the engine: the user sets it via `/clawd подписка 15|15.01`;
  reminders at 7/3/1/0 days, once each (`renewSaid` in `Memory`).

## Quips

- Russian, at most ~45 characters (longer ones are skipped when they do not fit).
- Teasing but friendly: no profanity, no insults.
- Placeholders: `{p}` percent, `{t}` time spent, `{r}` time to reset, `{d}` days left.
- A test fails if any quip is longer than 46 characters.

## Repo

- GitHub: `samestump/clawd-band` (public, MIT). Commit as `samestump` with the GitHub
  noreply email (set in this repo's git config), never the personal one.
- Keep commits to the mod's files; nothing from `.claude-plugin/types/`.
