<div align="center">

# TBH Co-pilot

An optimization companion for the idle-RPG [TBH: Task Bar Hero](https://store.steampowered.com/app/3678970/TBH_Task_Bar_Hero/).
It reads your save **locally in the browser**, decrypts it, and tells you the optimal next move: where to
farm, when to come back, when you'll level, which runes and gear to get, and the best team builds to run.

[![CI](https://github.com/shigake/tbh-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/shigake/tbh-copilot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Privacy](https://img.shields.io/badge/privacy-100%25%20local-blue.svg)](#privacy-and-ethics)
[![Languages](https://img.shields.io/badge/languages-16-orange.svg)](#features)

### ▶ [Open the app](https://shigake.github.io/tbh-copilot/dashboard.html) — no install, runs in your browser

100% local &nbsp;&middot;&nbsp; free, no ads, no tracking &nbsp;&middot;&nbsp; no server, no build step &nbsp;&middot;&nbsp; 16 languages

<img src="screenshots/overview.png" width="860" alt="Overview: a coach card with the single best next move, the party roster with DPS and EHP, and a what-to-do-now list">
<img src="screenshots/overview-light.png" width="860" alt="Light theme: the same overview in the light cabinet palette">
<img src="screenshots/relics.png" width="860" alt="Relic board: two equipped reliquaries with coloured relic sockets, resonance conditions, and owned-only pickers showing party DPS and EHP deltas">

</div>

> Unofficial fan project. Not affiliated with or endorsed by the developers of TBH: Task Bar Hero.
> All game content, names, sprites and data belong to their respective owners. You need to own and run the game.

> **Bundled data: game version 1.04.00** (17 Dec 2026), refreshed 30 Dec 2026. The full refresh trail is in [DATA_UPDATE.md](DATA_UPDATE.md).

## Why

Combat is automatic, so the game is less about reflexes and more about decisions: which heroes to field,
where to spend gold, which floor gives the best loot per minute. TBH Co-pilot answers all of that from your
actual save, live, with no spreadsheets and no manual input. Everything is computed in your browser and
nothing ever leaves your machine.

## Features

| Area | What it does |
|---|---|
| **Coach & timeline** | A single "do this now" card distilling the best next action, plus a timeline of what lands when: each hero's next level, the offline-reward cap, the gold target for your next planned purchase. |
| **Party roster** | Game sprites, DPS share, EHP, level and XP/ETA, unspent ability points, equipped gear. The do-now actions only count actual owned affix upgrades and net-positive gear moves (EHP for Priest, DPS otherwise); pet reminders are gone because pet effects are always active. Click a hero for a full stat sheet that breaks every stat down by source, including rolled gear inherents, applied decoration/engraving/inscription rolls, equipped relic/reliquary bonuses and item unique effects. The DPS card can show exactly which attack damage, attack speed, crit and damage multipliers produced the number. |
| **Farm optimizer** | The wiki Farming Optimizer idea, automated. It calibrates your real clear rate from your measured gold/sec and ranks every cleared stage by gold/hour and exp/hour, including unlocked Plaguelands. It has a sortable table (clear time, EXP/HP and Gold/HP density), level/gold projections at 1/3/5/8 h, and an **item farming** target selector for gear drops. It sends you to the dense, fast stage instead of an unclearable floor. |
| **Records** | Exact clear times imported from the game's **Player.log** (the `[Combat] Cleared Stage ... (Ns)` lines), plus manual entries, shown next to the meta benchmark from the build videos. The game does not persist its Records tab in the save, so the log/manual path is the accurate one. |
| **Idle / return timer** | Offline reward curve, the optimal time to come back (the 8 h cap), and what to park on first. |
| **Interactive rune tree** | All 262 nodes laid out and colored by category. Pick a category (EXP, Combat, Gold, Items, Chest, Inventory, Offline, Utility) and the tree highlights that branch and lists the three cheapest buyable nodes. Almost-free runes are called out. A searchable **list view** shows every rune with level, next effect and cost as a fallback. |
| **Skill exchange** | A Skills tab mirrors the Gear exchange: pick a hero and an equipped active-skill slot, then compare every other active skill for that class. Each candidate shows the resulting hero DPS/EHP, the DPS/EHP delta, skill level, activation type and a best marker; sort by DPS or EHP. Empty active-skill slots are supported, utility skills are flagged, and the choice of hero/slot/sort is remembered. |
| **Relic board** | A **Relics** tab mirrors the in-game two-reliquary panel: two equipped reliquary slots, each with its grade-dependent 0–8 random-coloured relic sockets (the current data tops out at 8, not 4). Only owned, unequipped reliquaries and relics appear in the pickers; they are untradable. Click a reliquary to preview every owned reliquary for that slot with the resulting party DPS/EHP and which socketed relics would be kept or dropped, then click any socket to compare owned relics that fit (same colour or White). Because socket colours can be rerolled, each candidate is scored at its **best possible reroll using the relics currently socketed in that slot**: the optimizer searches every subset of those relics and both resonance states, chooses the socket-colour roll for the selected DPS/EHP sort, and shows the best roll and resulting Active/Inactive state. Numeric resonance effects are included; trade-off abilities are kept inactive when the model cannot price them, positive unmodelled abilities only win when they cost no relic, and complex effects/conditional stats remain labelled not estimated. Both panels use the game's 3×3 socket layout. |
| **Gear comparator** | For any slot, the DPS / EHP delta of every item: the ones in your bag, the ones equipped on other characters, and the ones you don't have yet (capped to gear you can realistically farm), with live Steam Market prices, listing links, and **where each item drops**. Equipped-elsewhere items are tagged with their owner and cross-referenced: the card shows the absolute DPS/EHP that character would lose if it were removed versus the absolute gain here. The verdict uses the selected sort metric; DPS compares raw DPS numbers, and EHP comparisons give Priest priority only when the item would actually upgrade the Priest; a downgrade on the Priest never gets priority. The gear list can be sorted by DPS or EHP. Every gear delta uses the complete item — base, rolled inherents, its existing decoration/engraving/inscription affixes and its unique effect — and removes the replaced item's affixes and unique effect. Unique effects are also shown in the gear cards, the Affix tab and the hero sheet; skill-linked uniques show whether they are active for the selected hero, and conditional/utility uniques that the model cannot evaluate are marked instead of silently ignored. Slot icons carry their slot names. An **owned only** filter cuts the list to what you actually have. ★ an item and the Farm tab gains a wishlist view that ranks stages by where your favorites actually drop. Gear-progression now compares against the highest reachable gear drop band, not the stage level. |
| **Affix advisor** | Its own **Affixes** tab with the same hero/slot navigation as Gear. In **empty slots only** it ranks materials for open Decoration/Engraving/Inscription slots; switch to **replacing slots**, pick any applied affix as the target, and it ranks materials against that slot while removing the old affix from the delta. The same DPS/EHP sort, type filter, owned-only filter, best-overall and best-you-own cards stay available. Each replacement card names the affix it would replace. **Lost items** cannot be re-affixed, so instead the tab searches every unequipped owned non-Lost item of that slot plus owned affix materials, builds the best DPS/EHP combination (add or replace), and reports the exact base item and materials — or says no better owned combination exists. The DPS/EHP toggle works for this Lost-item plan too. |
| **Stash & items** | Search and filter every owned instance by type/location/grade. Relics and Reliquaries resolve with their real names and art; opened stage boxes are not presented as inventory. |
| **Shop / build planner** | Pick the effects you want (Decorations, Engravings, Inscriptions), see which materials grant them, and build a cart with live Steam Market prices — then open every listing with one click. |
| **Sell advisor** | With the market limited to 4 listing slots on an 8 h relist interval, it ranks your tradeable gear and materials by estimated value *per slot* (Steam price × how fast that grade tends to sell), compares each against its NPC gold value, and tracks the four slots with an 8 h countdown and a background "slot free" notification. Liquidity is a labeled estimate by grade, not live Steam volume. |
| **Chest timers** | Auto-open countdowns for normal / stage-boss / act-boss chests, pre-filled with *your* real cooldowns (base minus your reduction runes) and capacity, read straight from the save. Repeating timer with a synthesized audio alert and a background notification each cycle. |
| **Notifications** | Opt-in browser notifications while the tab sits in the background: a hero levels up, a planned purchase becomes affordable, a market listing slot frees up, or your offline rewards hit the 8 h cap. |
| **Install & themes** | Installable as an app (PWA) with offline-cached sprites; dark and light themes. |
| **16 languages** | UI, material/relic names and game content localized; the stat buckets follow the game's datamined values. |

<div align="center">
<img src="screenshots/runes.png" width="49%" alt="Interactive rune tree colored by category, with the cheapest buyable nodes recommended">
<img src="screenshots/farm.png" width="49%" alt="Farm optimizer: best stage for gold and exp, idle return timer, and a sortable stage table with projections">
<br>
<img src="screenshots/sell.png" width="49%" alt="Sell advisor: inventory ranked by value per 8 h listing slot, with the four market slots tracked">
<img src="screenshots/chests.png" width="49%" alt="Chest auto-open timers pre-filled with your real cooldowns and capacity from the save">
</div>

## Quick start

**Option 1 — hosted (recommended):** open **[shigake.github.io/tbh-copilot](https://shigake.github.io/tbh-copilot/dashboard.html)**.
Even hosted, your save is read and decrypted *in your browser* — nothing is uploaded anywhere.

**Option 2 — run it yourself:** clone the repo (or download it as a ZIP) and open `dashboard.html`. No build, no dependencies.

Then:

1. Click **Connect save** and pick your save file:
   - **Windows**: `%USERPROFILE%\AppData\LocalLow\TesseractStudio\TaskbarHero\SaveFile_Live.es3`
   - **Linux (Steam Flatpak)**: `~/.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/compatdata/3678970/pfx/drive_c/users/steamuser/AppData/LocalLow/TesseractStudio/TaskbarHero/SaveFile_Live.es3`
   - **Linux (native Steam)**: `~/.local/share/Steam/steamapps/compatdata/3678970/pfx/drive_c/users/steamuser/AppData/LocalLow/TesseractStudio/TaskbarHero/SaveFile_Live.es3`
2. Done. In Chrome/Edge it tracks the save live and updates as you play. Other browsers load the save on
   demand — click the refresh button to re-read. Or click **demo** to look around first.

Everything lives on one page: an **Overview** (party roster and what-to-do-now), the **Farm** optimizer,
your **Records** (clear-time PBs), the **Runes** tree, a **Gear** comparator, the **Shop** build planner,
a **Sell** advisor, and the **Relics** board.

## How it works

The save (encrypted ES3 / AES-CBC) is decrypted with Web Crypto, and the game data the app needs is bundled
into `engine/gamedata.js`. On browsers with the File System Access API (Chrome/Edge) it watches the save
live; on other browsers it falls back to a standard file picker. There is no backend and no build step;
the only things fetched from the network are web fonts and the optional Steam Market prices — your save
data is never part of any request. Optional market prices come from TBH Index’s CORS-enabled Steam mirror
(with the direct Steam/proxy path as a fallback); non-USD totals use a live exchange rate. The bundled
tables are regenerated from tbhindex’s current datamine with `node engine/update_from_tbhindex.cjs`;
see [DATA_UPDATE.md](DATA_UPDATE.md).

One engine drives both surfaces: `engine/engine.js` (UMD, runs in the browser and in Node) computes
effective DPS/EHP, leveling, the calibrated farm optimizer, idle, the rune tree and planners, and the
gear and enchant deltas. Every tab calls the same `recommend()`. The stat model follows the game's stat buckets and base-DPS formula from TBH Index's datamined calculator (including required per-mille scaling; Critical Chance uses direct FLAT chance × its additive multiplier; base-attack-count skills, cast-speed timing and Damage Absorption are modeled), and is checked against a real save,
and a 272-assertion test suite validates it against a real save on every push.

```
index.html            landing page
dashboard.html        the whole app (open this)
engine/               engine.js, gamedata.js, i18n.js, demo.js, tests, build scripts
assets/               game icons and sprites the UI shows
data/                 legacy wiki-build inputs (the app reads engine/gamedata.js)
```

## Development

There is deliberately no toolchain: edit a file, refresh the browser.

```bash
node engine/test.cjs    # run the engine test suite (272 assertions vs a real save)
node engine/update_from_tbhindex.cjs  # refresh the bundled game tables from tbhindex
```

CI runs the same suite on every push. Issues and PRs are welcome — and if the
co-pilot helps your runs, a ⭐ helps other players find it.

## Privacy and ethics

Your save never leaves your computer. It is read and decrypted locally, with no servers, analytics, or
trackers. The project is free, has no ads, and there is no intention to ever make money from it. Use it,
fork it, self-host it.

## License

Code is [MIT](LICENSE). Game content and assets remain the property of their respective owners (see the
note at the bottom of `LICENSE`).
