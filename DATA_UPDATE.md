# Data refresh — game 1.00.17 → 1.04.00 (19 Dec 2026)

TBH Co-pilot's last bundled update was **1.00.17 (20 Jun 2026)**. The game has
had four content releases since then. This refresh brings the bundled tables up
to **1.04.00 (17 Dec 2026)**, the newest release available on the day of the
refresh.

The official Steam announcements are the source for the change list. The table
data itself comes from [tbhindex](https://tbhindex.com/), whose datamine is the
current one the user pointed at; the older `taskbarhero.wiki` mirror still
reports 1.00.17 and was only used as the fallback baseline for fields tbhindex
does not publish.

## What changed in the game

| Version | Date | Main points affecting the co-pilot |
|---|---|---|
| 1.00.18–1.00.28 | 22 Jun–15 Jul 2026 | Market reopens, item-restriction and trade fixes, chest cooldown changes, level-101 offline EXP display fix, many save/trade hotfixes. |
| 1.01.00–1.01.05 | 22 Jul–11 Aug 2026 | **Celestial / Divine / Cosmic materials and gear become tradable again.** Hero balance: attack speeds, movement speeds and passive values (Knight, Priest, Hunter, Slayer), resistances and armor caps, ranged-monster damage reductions. |
| 1.02.00–1.02.08 | 8–22 Sep 2026 | **Plaguelands** (Contamination, intensity, plague chests), level-90 items, new unique stats, new runes, chest/rune balance. |
| 1.03.00–1.03.02 | 22–27 Oct 2026 | **Relic system**, Plaguelands improvements, Halloween event/pets and skins, new stash DLC, rune fixes. |
| 1.04.00 | 17 Dec 2026 | **Guilds, Plaza/Camp chat, Soulstone Altar**, Resource Sanctuary and Gold Smelter dungeons, Shining Rift, Mirrorworld outfits, Cube/alchemy/corrosion improvements, more balance. |

The official source is the game's Steam news feed:
<https://steamcommunity.com/app/3678970/allnews/>. The 1.04.00 notes are also
mirrored on [tbhindex's patch-notes page](https://tbhindex.com/wiki/patch-notes).

## What was refreshed in the bundle

`engine/gamedata.js` was rebuilt from tbhindex's 1.04.00 modules with
`engine/update_from_tbhindex.cjs`:

- **7,522 items** and **6,334 gear templates** (was 5,944 / 5,760), including
  the new level-90 items, the jewellery gear types (`AMULET`, `RING`,
  `EARING`, `BRACER`), and 742 Relic/Reliquary items with their localized names
  and 75 shared artwork files.
- **229 stage records**: the 120 linear stages, the 60 Plaguelands stages, the
  9 Contaminated Act Bosses, the 37 dungeon stages (Shining Rift, Deep Shrifts,
  Resource Sanctuary, Gold Smelter, Guild Soulstone Altar) and the 3 event
  stages.
- **262 runes** (was 197), including the Plague, Rift, chest and
  synthesis/alchemy/corrosion branches, with the exact tree layout/parent links,
  localized names, prices and effects.
- **10 pets** (was 8), including the two Halloween event pets.
- **134 monsters** with current attack/HP/speed values and idle art.
- **104 research materials** with the 1.01 resistance/stat changes and the
  game’s localized item names where published.
- **360 Relics and 382 Reliquaries** with their grades, stat definitions, pools,
  resonance metadata and art, plus the numeric stat map used to resolve rolled
  inherent stats.
- **154 stage/chest drop tables** and the current level-90 normal-monster box
  table, so the drop finder and chest planner see current drops.
- **63 crafting recipes** (tiers 1–9), rebuilt from the item-side recipe data.
- Current hero base stats and passive-skill values (the 1.01 balance pass).
- Saved gear **InherentStats** now override the illustrative template stats on
  the new random-inherent items. Equipped Relic and Reliquary base stats are
  applied party-wide in DPS/EHP; conditional resonance is still outside the
  model. Item unique modifiers are handled by the post-1.04 corrections below.
- Market gating updated: the temporary top-three-grade restriction from
  1.00.20 was **removed** in 1.01.00, and is no longer applied in the Sell,
  Gear and Cube advisors.
- The demo payload was regenerated from the committed save fixture with the new
  tables. The fixture itself is unchanged and still exercises an older save.
- Follow-up UI/data fixes: the Steam price path now uses TBH Index’s CORS-enabled
  price mirror (Steam/proxy fallback remains), the Items tab hides opened stage
  boxes and labels Relics/Reliquaries, the Gear comparator gained an **owned only**
  filter, the hero sheet now shows auto-attack + estimated-skill DPS instead of
  a mismatched single formula, and market lookups use the item key’s A/B/C
  variant instead of always pricing the A listing.

New artwork was added for the new items, runes, monsters and chest boxes. Old
PNG artwork and all existing data fallbacks are retained.

## Intentionally unchanged / known gaps

The refresh updates every table the current UI consumes. It does **not** add
new screens or a save model for the new social systems. Guild bonuses, Plaza/Camp
chat, outfits and Steam friends remain outside the co-pilot's feature set.
Relic stats are now applied, and unique direct stats plus the parsed skill
cooldown/hit/projectile/damage/element/proc effects are simulated. Conditional
resonance, ailment/utility unique effects and the remaining text-only uniques
are still outside the estimate (and are marked in the UI). The new area, chest, item and drop data
is bundled because the existing selectors and planners use those tables. The
base linear farm optimizer continues to rank the 120 normal stages, as before;
the new area types are available in the data bundle but are not silently mixed
into the old progression model.

The wiki-only tables that tbhindex does not publish (per-level EXP curve,
offline-reward curve, random-affix tier table and the synthesis summary) are
carried forward from the 1.00.17 baseline. They are unchanged by the official
notes above. The old `engine/update_data.sh`/`build_bundle.py` path remains for
the historical wiki mirror, but prints a notice that the mirror stops at
1.00.17; use `node engine/update_from_tbhindex.cjs` for current data.

## Post-1.04 playtest corrections

- The DPS model now follows TBH Index's datamined base-attack formula:
  `AD × attacks/sec × (1 + critChance × (critDamage − 1)) × (1 + element%) × (1 + delivery%)`.
  The old model used per-cent instead of per-mille multiplicative buckets, added a
  separate 1.9× basic-hit multiplier, dropped additive damage-percent rolls, and
  treated additive crit/damage rolls as a percentage of the base. Those errors
  compounded to an order-of-magnitude DPS overestimate on high-level 1.04 gear.
- Rolled decoration/engraving/inscription entries are read from the save's
  `StatType`/`ModType`/`Value`, and defense buckets use the same per-mille rules.
- Critical Chance now uses the game's two mechanisms: direct FLAT chance plus the
  ADDITIVE Critical Chance Multiplier — `(base + flat) × (1 + additive/1000)`.
  The old point-sum treatment produced 8.6% + 271.7% = 280.3%. Critical Damage
  additive rolls remain point sums.
- The hero sheet exposes the factor-by-factor auto DPS calculation and shows the
  estimated active-skill part separately.
- The do-now planner now counts only owned, role-positive affix upgrades (add or
  replace; EHP for Priest, DPS for others) and net-positive gear upgrades. Pet
  and empty-jewelry reminder actions were removed.
- Lost items now get a best-owned-build plan in the Affixes tab instead of
  impossible replacement controls: it searches owned, unequipped non-Lost items of the same
  slot and owned affix materials (items equipped on any hero are not candidates), greedily builds the best DPS/EHP combination
  (add or replace), and reports the base item, final affixes, materials to apply,
  the delta vs the Lost item, or that no better combination exists. The
  Lost item's own affixes remain fixed.
- Added the Skills tab: hero picker, active-skill slots, every other class skill as a
  candidate, total DPS/EHP plus deltas, DPS/EHP sort, best marker, empty-slot
  support and a utility flag. Skill buffs/heals/shields/party effects are not
  modeled in the deltas.
- Audited every tbhindex stat bucket. Fixed: Multistrike/ProjectileCount were
  wrongly in the additive-point set; All Elemental Resistance now folds into
  fire/cold/lightning; EHP now uses Damage Absorption and the 75% Damage
  Reduction cap; skill DPS now includes BASEATTACK_COUNT skills (Rapid Fire,
  Piercing Arrow), BaseAttackCountReduction, CastSpeed/cast timing and the
  atkCountLess/atkCountMult uniques. Area of Effect and CastSpeed displays use
  the tbhindex normalization. Remaining estimate: skill-specific multi-hit/tick
  parts, AOE target counts and party buffs; EHP is evaluated at the current
  stage, not tbhindex's max-stage reference.
- Affix slot detection now uses the live `EnchantData` entries capped by the
  current `EnchantCount`, and ignores lifetime `*AppliedTotalCount` counters.
  Removed affixes no longer occupy slots or hide free slots.
- The Gear list can sort by DPS or EHP. Cross-character verdicts compare absolute
  DPS/EHP losses vs gains instead of percentages; EHP comparisons give Priest priority only when it would actually upgrade
  the Priest; a downgrade on the Priest never gets priority.
- The Affixes tab gained **empty slots only** and **replacing slots** views. The
  replacing view exposes every applied affix as a target, removes the selected
  old affix from the calculation, and ranks materials against it with the same
  DPS/EHP, type and owned filters.
- Item unique stats are now read from tbhindex's unique-mods catalogue and its
  parsed effect table. Direct uniques (Max HP, cooldown reduction, max resist,
  elemental dodge, all-skill levels) are folded into the item stat package;
  cooldown/hit/projectile/damage/element/proc skill effects are applied to the
  DPS estimate. Unique text is shown on gear/Affix/hero views; skill-linked uniques show
  active/inactive for the selected hero. Conditional, ailment and utility
  uniques are displayed but marked not modeled.
- Records no longer derive clear times from save deltas — those are averages
  and produced false PBs. The only exact source is the game's Player.log
  (`[Combat] Cleared Stage ... (Ns)`); the Records tab imports/watches it, and
  manual entries remain. Type 13 `StageClear` is still used for farm
  calibration, not as a record.
- The farm table and item-drop lookup include unlocked Plaguelands stages.
- New: item-farming target finder, dedicated material-level Affix tab with owned-material
  filtering and DPS/EHP sorting, rune list fallback, and cleaner gear-slot labels.
- Gear comparisons now include items equipped by other characters, tag their owner,
  and cross-reference the owner's loss against the gain on the selected hero. All
  gear deltas include the candidate item's rolled affixes and remove the replaced
  item's affixes.
- Gear progression compares against the highest gear drop band reachable at the
  frontier (currently 90), not the stage level; the level-90 gear cap is shown
  instead of a misleading trailing frontier gap.

## Relic board (30 Dec 2026)

The 1.04.00 bundle already carried the 382 Reliquaries and 360 Relics. The new
**Relics** tab adds the rest of the in-game relic system from tbhindex's current
`relicData`, `relicResonanceData` and the relic locale modules (wired into
`engine/update_from_tbhindex.cjs`):

- `engine/relicdata.js` now bundles the 63 resonance definitions (socket-colour
  requirements and effect mappings), their 16 localized descriptions, the
  ResonanceValueUp value, and the localized relic / reliquary stat text that the
  cards show.
- The save is read the way tbhindex's `relicLoadout` reads it: two
  `relicEquipSaveData.ReliquarySlots`, each with `ReliquaryUid` and `RelicUids`
  indexed by socket order; `RelicData.SlotColors` gives one random socket colour
  per socket in the same order as `DB.reliquaries[key].slots`.
- A reliquary's socket count is grade-dependent and actually ranges from 0
  (Common) to 8 (Cosmic); the Relics board renders the real count and the
  game's socket positions on a 3x3 grid. Relics fit their own colour, and White
  relics fit any socket. White is a relic colour, not a socket colour.
- Resonance is enabled by the socket colour counts. The rolled direct resonance
  stats (Cooldown Reduction and All Skill Level), the 50% ResonanceValueUp from
  other equipped reliquaries, and the interaction with existing relic/inherent
  stats are included in the crew DPS/EHP. Complex resonance effects
  (execute, chill/ignite, traps, blessings, etc.) and conditional stats the
  current DPS/EHP model does not consume are shown in the UI but labelled not
  estimated.
- The Relics pickers are owned-only and exclude items already equipped in the
  other slot/socket; changing a reliquary keeps compatible relics by socket
  order and reports how many would be dropped.

`node engine/update_from_tbhindex.cjs` regenerates `engine/relicdata.js`
together with `gamedata.js`; the test suite now has 260 assertions, including
the new socket-colour, fit, resonance, ResonanceValueUp, party-total parity and
owned-picker regressions.

### Best socket rerolls

Because reliquary socket colours can be rerolled, the candidate list no longer
freezes the saved colours. For each candidate the engine searches every subset
of the relics currently socketed in that slot and both resonance states, builds
feasible socket-colour rolls, includes the modelled numeric resonance effects,
and picks the best result for the selected DPS/EHP sort. The card shows the best
roll's colour counts and the resulting Active/Inactive state.

Unmodelled abilities are not assumed to help: conditional or trade-off effects
stay inactive when the model cannot price them, and a positive unmodelled effect
is only chosen when it costs no socketed relic. This is why, for example, the
Commander's leader buff can be active while the Vengeful's ally-death buff stays
inactive (its 3 sockets cannot satisfy a 4-colour requirement). The optimizer
intentionally uses the current slot's relic pool; the per-socket comparison
remains the place to swap individual relics.

## Verification

- `node engine/test.cjs` — 272 assertions, including version, item/gear counts,
  rune-tree connectivity, new-area rows, post-1.01 hero values, relic stat
  contribution, rolled gear inherents, applied affixes, material-level affix
  candidates/ownership, affix replacement targets, gear deltas with rolled item
  affixes, unique-modifier DPS/stat contribution, relic board sockets/fits/resonance/party totals, per-stage StageClear counters,
  Player.log clear-time parsing, Plaguelands unlock/drop rows and hidden stage
  boxes.
- `node engine/smoke.cjs` — dashboard script parse, tab wiring, i18n coverage
  and the cache-buster guard.

Data source and license: TBH Index's tables are a datamine of the game's own
data files. The game content remains the property of its rights holders. This
document records provenance only; the bundled game data keeps the project's
existing attribution notice.
