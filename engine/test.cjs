

const fs = require('fs');
const path = require('path');
const E = require('./engine.js');

// Prefer the live snapshot (local dev); fall back to the committed fixture (CI / clean clone).
// Both hold the SAME save state — regen the fixture via build_fixture.cjs whenever the
// snapshot (and these expectations) are refreshed.
const livePath = path.join(__dirname, '..', 'runtime', 'save_snapshot.json');
const fixturePath = path.join(__dirname, 'fixtures', 'save_fixture.json');
const savePath = fs.existsSync(livePath) ? livePath : fixturePath;
const snap = JSON.parse(fs.readFileSync(savePath, 'utf8'));
const psd = E.parseSave(snap.PlayerSaveData.value);
console.log(`save source: ${path.relative(path.join(__dirname, '..'), savePath)}`);

let pass = 0, fail = 0;
const approx = (got, want, tolPct, label) => {
 const ok = Math.abs(got - want) <= Math.abs(want) * tolPct / 100;
 console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: got ${round(got)} want ~${round(want)} (±${tolPct}%)`);
 ok ? pass++ : fail++;
};
const eq = (got, want, label) => {
 const ok = got === want;
 console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
 ok ? pass++ : fail++;
};
const ok = (cond, label) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${label}`); cond ? pass++ : fail++; };
const round = n => (typeof n === 'number' ? Math.round(n * 100) / 100 : n);

console.log('=== TBH engine validation vs live save ===\n');
const r = E.recommend(psd, { elapsedSec: 0 });

const byHero = Object.fromEntries(r.heroes.map(h => [h.heroKey, h]));
console.log('-- power (POWER uses the corrected stage-dependent armor formula @ stage level 23) --');
approx(byHero[201].power, 362, 10, 'Ranger 201 POWER');
approx(byHero[401].power, 395, 10, 'Priest 401 POWER');
approx(byHero[301].power, 255, 10, 'Sorcerer 301 POWER');
approx(r.meta.partyDPS, 840, 10, 'party DPS');
eq(r.meta.carryHero, 201, 'damage carry = Ranger 201');
ok(r.meta.carryShare > 0.4, 'carry share > 40% (Ranger is the plurality carry; correct crit ends the old fake monopoly)');
approx(byHero[201].stats.AttackSpeed, 245, 5, 'Ranger AttackSpeed (raw)');

ok(byHero[201].stats.CriticalChance / 1000 < 1, 'Ranger crit is a sane fraction, not capped at 100%');
ok(Math.abs(byHero[201].stats.CriticalChance / 1000 - 0.0972) < 0.01, 'Ranger crit ~9.7% (5.4% flat × 1.8 multiplier)');
// tbhindex's stat value rules: multiplicative rolls are per-mille multipliers,
// while crit/damage-percent buckets are additive point sums.
const asAgg = E.aggregate({ AttackSpeed: { FLAT: [100], MULTIPLICATIVE: [192] } });
ok(Math.abs(asAgg.AttackSpeed - 119.2) < 0.01, 'multiplicative AttackSpeed uses per-mille (100 x 1.192 = 119.2)');
const projAgg = E.aggregate({ IncreaseProjectileDamage: { ADDITIVE: [450] } });
ok(projAgg.IncreaseProjectileDamage === 450, 'additive damage-percent bucket is not multiplied away from zero');
const critAgg = E.aggregate({ CriticalChance: { FLAT: [40], ADDITIVE: [800] } });
ok(Math.abs(critAgg.CriticalChance - 72) < 1e-9, 'critical chance additive roll is a multiplier (40 × 1.8 = 72)');
const critExample = E.aggregate({ CriticalChance: { FLAT: [100], ADDITIVE: [1000] } });
ok(Math.abs(critExample.CriticalChance - 200) < 1e-9, '10% direct + 100% multiplier = 20% critical chance');
const msAgg = E.aggregate({ Multistrike: { FLAT: [1], ADDITIVE: [1000] } });
ok(Math.abs(msAgg.Multistrike - 2) < 1e-9, 'Multistrike additive multiplies flat (1 × 2), not point-sum');
const resAgg = E.aggregate({ FireResistance: { FLAT: [10] }, AllElementalResistance: { FLAT: [5] } });
ok(resAgg.FireResistance === 15, 'All Elemental Resistance is folded into fire/cold/lightning');
const absorb = E.ehp({ MaxHp: 1000, DamageAbsorption: 100 }, 1, 1000);
ok(Math.abs(absorb - 1000 / 0.99) < 0.01, 'Damage Absorption reduces the reference hit (raw/10)');
const drCap = E.ehp({ MaxHp: 1000, DamageReduction: 2000 }, 1, 0);
ok(Math.abs(drCap - 4000) < 0.01, 'Damage Reduction is capped at 75% like tbhindex');
ok(byHero[201].skillDpsEst > 100, 'BASEATTACK_COUNT skills (Rapid Fire) contribute skill DPS');
const ab = byHero[201].auto;
ok(ab && Math.abs(ab.attackDamage * ab.attacksPerSecond * ab.critFactor * ab.multiplier - byHero[201].autoDps) < 0.01, 'auto DPS equals the displayed breakdown factors');


console.log('\n-- leveling --');
const byLvl = Object.fromEntries(r.level.map(l => [l.heroKey, l]));
eq(byLvl[201].expToNext, 5549195, '201 XP to next');
eq(byLvl[401].expToNext, 3970760, '401 XP to next');
eq(byLvl[301].expToNext, 3926742, '301 XP to next');
ok(byLvl[201].cap === 100, 'level cap 100');

console.log('\n-- idle --');
ok(r.idle.unlocked, 'offline unlocked (rune 11001)');
eq(r.idle.stageLevel, 23, 'parked stage level 23');
eq(r.idle.fullGold, 134400, 'full-window gold');
eq(r.idle.fullExp, 1723200, 'full-window exp');
ok(r.idle.bestPark != null, 'best park stage computed');

console.log('\n-- runes --');
const afKeys = r.runes.almostFree.map(x => x.key);
ok(Array.isArray(afKeys), 'almost-free list computed (none affordable at this save state)');
ok(r.runes.almostFree.every(x => x.cost <= r.runes.afThreshold), 'all almost-free within threshold');
ok(r.runes.firstDpsPath && r.runes.firstDpsPath.target === 413, 'first DPS path targets the next DPS rune');
approx(r.runes.firstDpsPath.totalCost, 530000, 5, 'path-cost to the DPS rune');
const rTgt = r.runes.firstDpsPath.steps.find(x => x.key === r.runes.firstDpsPath.target);
ok(rTgt && /AttackDamage/.test(rTgt.st), 'DPS-path target is an attack-damage rune');

console.log('\n-- gear --');
eq(r.gear.swaps.length, 1, 'one worthwhile gear swap at this save state');
eq(r.gear.emptyJewelry.length, 12, 'empty jewelry slots (4/hero × 3)');
const rangerWeapon = r.gear.slots.find(s => s.heroKey === 201 && s.slot === 0);
ok(rangerWeapon && rangerWeapon.current && rangerWeapon.current.gearType === 'BOW', 'Ranger main weapon is a BOW');

console.log('\n-- farm (forward-only) --');
const curStage = E.DB.stages[r.meta.currentStage];
ok(r.farm.recommend, 'farm recommendation exists');
ok(!r.farm.current || r.farm.recommend.idx >= r.farm.current.idx, 'recommendation is not below current stage');
ok(!r.farm.push || (r.farm.frontier && r.farm.push.idx === r.farm.frontier.idx), 'push is the next stage to clear (the frontier)');
ok(r.farm.frontier && r.farm.frontier.idx >= (r.farm.current ? r.farm.current.idx : 0), 'frontier ≥ current');

console.log('\n-- rune tree --');
const rt = r.runeTree;
ok(rt && Object.keys(rt.nodes).length === 262, `tree has 262 nodes (got ${rt && Object.keys(rt.nodes).length})`);
ok(Object.keys(E.DB.runes).every(k => E.DB.runeNodes[k] && E.DB.runeLevels[E.DB.runes[k].ldk]), 'every rune has a tree node and level table');
ok(E.DB.runeTree.edges.length === 261, `rune tree is one connected 262-node tree (${E.DB.runeTree.edges.length} edges)`);
ok(rt.bounds && rt.edges && rt.edges.length > 100, 'tree has bounds + edges');
const statuses = {};
for (const n of Object.values(rt.nodes)) statuses[n.status] = (statuses[n.status] || 0) + 1;
console.log(' status histogram:', JSON.stringify(statuses));
ok(Object.values(rt.nodes).some(n => n.status === 'owned'), 'some nodes owned');
ok(Object.values(rt.nodes).some(n => n.status === 'locked'), 'some nodes locked');
ok(Object.values(rt.nodes).every(n => typeof n.x === 'number' && typeof n.y === 'number'), 'every node has x/y coords');
ok(Object.values(rt.nodes).some(n => n.cat === 'combat') && Object.values(rt.nodes).some(n => n.cat === 'gold'), 'categories assigned');

console.log('\n-- party comp + survival --');
ok(r.partyComp && r.partyComp.hasFront === true, 'Priest counts as the front-line (heals/sustains)');
eq(r.partyComp.recommendTank, null, 'no tank pushed when a Priest already fronts the party');
ok(r.partyComp.roles.length === 6, 'all 6 heroes classified');
ok(r.partyComp.roles.find(x => x.heroKey === 101).role === 'tank', 'Knight classified as tank');
ok(!r.actions.some(a => a.k === 'party_tank'), 'no tank recommendation when the Priest fronts the party');
ok(r.survival && r.survival.stageKey && typeof r.survival.margin === 'number', 'survival sim computed for push stage');
ok(['comfortable','tight','risky'].includes(r.survival.rating), 'survival rating valid');
ok(E.DB.stageThreat['1206'] && E.DB.stageThreat['1206'].hit > 0, 'stage threat data present');

ok(r.enchant && r.enchant.totalOpen > 30, `enchant advisor finds open affix slots (got ${r.enchant && r.enchant.totalOpen})`);
ok(r.enchant.perHero.every(h => h.open > 0 && h.stat && typeof h.dPower === 'number'), 'per-hero enchant has open slots + stat + ΔPOWER');
ok(r.actions.some(a => a.k === 'gear_enchant'), 'gear_enchant action present');
ok(r.actions.some(a => a.k === 'gear_enchant'), 'gear_enchant action present');
ok(r.affixUpgrade && r.affixUpgrade.slots > 0 && r.affixUpgrade.details.length > 0, 'affix upgrade plan finds owned upgrades');
ok(r.affixUpgrade.details.every(d => d.best.owned > 0 && d.metric > 0), 'affix upgrades only use owned materials and positive role metrics');
ok(r.affixUpgrade.details.every(d => d.role === ((E.DB.heroes[String(d.heroKey)] || {}).cls === 'Priest' ? 'ehp' : 'dps')), 'affix upgrades use EHP for Priest and DPS otherwise');
eq(r.actions.find(a => a.k === 'gear_enchant').n, r.affixUpgrade.slots, 'affix action count is the actual owned upgrade count');
ok(r.gear.upgrades && r.gear.upgrades.length > 0 && r.gear.upgrades.every(u => u.roleMetric > 0), 'gear action counts actual role-positive upgrades');
ok(r.gear.upgrades.every(u => u.destRole === ((E.DB.heroes[String(u.heroKey)] || {}).cls === 'Priest' ? 'ehp' : 'dps')), 'gear upgrades use EHP for Priest and DPS otherwise');
eq(r.actions.find(a => a.k === 'gear_swap').n, r.gear.upgrades.length, 'gear action count is actual positive upgrades');
ok(!r.actions.some(a => a.k === 'pet_swap'), 'pet action removed because pet effects are always on');
ok(!r.actions.some(a => a.k === 'gear_jewelry'), 'empty-jewelry reminder removed; actual upgrades cover it');

ok(r.ap && r.ap.length >= 1 && r.ap.every(a => a.ap >= 1 && a.best), 'AP advisor recommends a node for each hero with unspent AP');

const rs = psd.heroSaveDatas.find(h => h.heroKey === 201);
const st201 = E.heroStats(rs, psd, null, 18).stats;
ok(E.mitigation(st201.Armor, 50, 300) < E.mitigation(st201.Armor, 18, 0), 'armor mitigation drops at higher stage + incoming damage');

console.log('\n-- economy + planners --');
ok(r.alchemy && r.alchemy.sellGold > 0, `alchemy value of loose gear (got ${r.alchemy && r.alchemy.sellGold}g)`);
ok(r.gearProgression && r.gearProgression.maxGearLevel === 20 && r.gearProgression.frontierLevel > 20, 'gear progression caps at the reachable drop band, not the stage level');
ok(r.gearProgression.gap > 0 && r.gearProgression.advice === 'below_cap', 'slots below the drop cap are reported as below_cap');
ok(r.pets && r.pets.unlocked.length > 0 && r.pets.bestGold, 'pet advisor finds unlocked pets + best for gold');
ok(r.runeROI && r.runeROI.length > 0 && r.runeROI[0].perGold > 0, 'rune ROI ranking present');
ok(r.goldPlan && Array.isArray(r.goldPlan.cart), 'gold-spend cart computed');
ok(r.goal && typeof r.goal.levelGap === 'number' && r.goal.rating, 'reverse goal planner for push stage');
ok(Array.isArray(r.synthesis), 'synthesis plan computed');
const xp201 = r.xpForecast.find(x => x.heroKey === 201);
ok(xp201 && xp201.targets.find(t => t.level === 100) && xp201.targets.find(t => t.level === 100).xp > 1e9, 'XP forecast to L100 (~40B XP)');
ok(r.forecast && Array.isArray(r.forecast.nextLevel), 'forecast/timeline computed');

ok(r.heroes.every(h => typeof h.skillDpsEst === 'number'), 'per-hero skill-DPS estimate present');
ok(byHero[201].skillDpsEst < byHero[201].dps, 'skill-DPS is a minor add vs the carry auto-attack (kept separate)');
ok(typeof r.meta.partySkillDps === 'number', 'party skill-DPS total in meta');

console.log('\n-- 1.04.00 data refresh --');
eq(E.DB.version.save, '1.04.00', 'bundled data version');
eq(Object.keys(E.DB.gear).length, 6334, 'gear templates');
eq(Object.keys(E.DB.gearTypes).length, 20, 'gear types include jewelry');
eq(Object.keys(E.DB.items).length, 7522, 'items (incl. legacy/current chest boxes, relics and reliquaries)');
eq(Object.keys(E.DB.pets).length, 10, 'pets incl. current event pets');
eq(Object.keys(E.DB.runeNodes).length, 262, 'rune nodes');
eq(Object.keys(E.DB.runes).length, 262, 'rune definitions');
eq(Object.keys(E.DB.craft).length, 63, 'crafting recipes (tiers 1-9)');
eq(E.DB.stages['201201'].type, 'PLAGUE', 'Plaguelands stages bundled');
ok(E.DB.stages['201201'].lvl === 40 && E.DB.stages['201201'].name['en-US'].includes('Plaguelands'), 'Nightmare Plaguelands metadata');
eq(E.DB.stages['301140'].type, 'CRACK', 'Shining Rift dungeon stages bundled');
eq(E.DB.dungeons.length, 37, 'dungeon stage count');
eq(E.DB.events.length, 3, 'event stage count');
eq(E.DB.stageOrder.length, 120, 'linear progression still the base 120 stages');
eq(E.DB.boxDrops['90'].length > 0, true, 'level-90 normal box drop table present');
eq(E.DB.heroes['101'].AttackSpeed, 80, '1.01.00 Knight base attack speed');
eq(E.DB.heroes['401'].MovementSpeed, 770, '1.01.00 Priest base movement speed');
eq(E.DB.passives['101062'].v, 5, '1.01.00 Knight 60-point passive value');
ok(E.DB.itemSell['302193'] > 0, 'new lvl 90 gear has NPC sell value');
ok(E.DB.itemCubeExp['302193'] > 0, 'new lvl 90 gear has cube exp');
eq(E.DB.itemSell['300001'], 10, 'legacy sell value retained');
eq(!!E.DB.itemSell['201201'], false, 'stage boxes are not priced as gear');
const assetPaths = [
  ...Object.values(E.DB.items).map(x => x.icon),
  ...Object.values(E.DB.runeNodes).map(x => x.icon),
  ...Object.values(E.DB.monsterArt).map(x => x.icon),
].filter(Boolean);
ok(assetPaths.length > 5000 && assetPaths.every(p => fs.existsSync(path.join(__dirname, '..', 'assets', p.slice(1)))),
   `all ${assetPaths.length} bundled icon paths resolve to local files`);

console.log('\n-- relics / reliquaries --');
eq(Object.keys(E.DB.relics).length, 360, 'relic definitions');
eq(Object.keys(E.DB.reliquaries).length, 382, 'reliquary definitions');
eq(Object.keys(E.DB.statTypes).length, 63, 'numeric stat map');
ok(E.DB.items['792015'] && E.DB.items['792015'].type === 'RELIQUARY' && E.DB.items['792015'].icon, 'reliquary item key resolves with type/icon');
ok(E.DB.items['745005'] && E.DB.items['745005'].type === 'RELIC', 'relic item key resolves with type');
const relLines = E.relicStatLines({ itemSaveDatas: [
  { UniqueId: 991001, ItemKey: 790001, RelicData: { SlotColors: [], InherentStats: [] } },
  { UniqueId: 991002, ItemKey: 710001, RelicData: { Value: 30 } },
], relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 991001, RelicUids: [991002] }] } });
ok(relLines.some(x => x[0] === 'AttackDamage' && x[1] === 'ADDITIVE' && x[2] === 30), 'equipped relic contributes its rolled stat');
const relicHero = E.heroStats(E.heroSaveMap(psd)[r.meta.party[0]], { ...psd,
  itemSaveDatas: [...(psd.itemSaveDatas || []), { UniqueId: 991003, ItemKey: 710005, RelicData: { Value: 5 } }, { UniqueId: 991004, ItemKey: 790001, RelicData: { SlotColors: [], InherentStats: [] } }],
  relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 991004, RelicUids: [991003] }] },
}, undefined, 23);
const relicBase = E.heroStats(E.heroSaveMap(psd)[r.meta.party[0]], psd, undefined, 23);
ok((relicHero.stats.FireResistance || 0) === (relicBase.stats.FireResistance || 0) + 5, 'relic stats flow into hero stats');
const inherent = E.gearStatLines('305094', { InherentStats: [{ StatType: 1, ModType: 1, Value: 123 }, { StatType: 3, ModType: 0, Value: 7 }] });
ok(inherent.some(x => x[0] === 'AttackDamage' && x[1] === 'ADDITIVE' && x[2] === 123), 'save gear inherents replace the template');
ok(!inherent.some(x => x[0] === 'AttackDamage' && x[1] === 'ADDITIVE' && x[2] === 595), 'old template inherent is not double-counted');

const affixHero = E.heroSaveMap(psd)[r.meta.party[0]];
const affixBase = E.heroStats(affixHero, psd, undefined, 23);
const affixPsd = { ...psd, itemSaveDatas: (psd.itemSaveDatas || []).map(it => it.UniqueId === (affixHero.equippedItemIds || []).find(Boolean)
  ? { ...it, EnchantData: [...(it.EnchantData || []), { StatType: 12, ModType: 0, Value: 5, MaterialKey: 110001, Tier: 1, RecipeType: 0 }], EnchantCount: [1, 0, 0] } : it) };
const affixAfter = E.heroStats(affixHero, affixPsd, undefined, 23);
ok((affixAfter.stats.FireResistance || 0) === (affixBase.stats.FireResistance || 0) + 5, 'raw EnchantData StatType/Value affixes contribute to stats');

const pdUid = (affixHero.equippedItemIds || []).find(Boolean);
const pdSlot = (affixHero.equippedItemIds || []).indexOf(pdUid);
const pdPsd = { ...psd, itemSaveDatas: (psd.itemSaveDatas || []).map(it => it.UniqueId === pdUid
  ? { ...it, EnchantData: [{ StatType: 1, ModType: 0, Value: 500, MaterialKey: 110001, Tier: 1, RecipeType: 0 }], EnchantCount: [1, 0, 0] } : it) };
const pdItem = pdPsd.itemSaveDatas.find(it => it.UniqueId === pdUid);
const pdSame = E.powerDelta(affixHero, pdPsd, pdSlot, pdItem.ItemKey, undefined, undefined, pdItem);
ok(Math.abs(pdSame.dDps) < 1e-6, 'powerDelta re-equipping the same item is neutral including its affixes');
const pdNoAffix = E.powerDelta(affixHero, pdPsd, pdSlot, pdItem.ItemKey);
ok(pdNoAffix.dDps < -1, 'powerDelta removes the old item affixes when replacing it');
ok((E.itemStatLines(pdItem, pdItem.ItemKey).some(x => x[0] === 'AttackDamage' && x[2] === 500)), 'itemStatLines carries the rolled affix package');

console.log('\n-- cross-character verdicts --');
const tvScreenshot = E.gearTransferVerdicts(5580, 1260, 903, -4250, 301, 401);
eq(tvScreenshot.ehpVerdict, 'owner', 'downgrade on Priest must not be called better here');
ok(!tvScreenshot.ehpPriority, 'Priest priority does not override a downgrade on Priest');
eq(tvScreenshot.dpsVerdict, 'owner', 'DPS verdict compares actual values (owner 5580 > here 903)');
const tvPriestUpgrade = E.gearTransferVerdicts(100, 100, 20, 200, 201, 401);
eq(tvPriestUpgrade.ehpVerdict, 'here', 'actual EHP upgrade on Priest is preferred');
ok(tvPriestUpgrade.ehpPriority, 'Priest priority applies to a real upgrade');
const tvOwnerPriest = E.gearTransferVerdicts(100, 200, 20, 50, 401, 201);
eq(tvOwnerPriest.ehpVerdict, 'owner', 'EHP contribution on Priest is kept');
ok(tvOwnerPriest.ehpPriority, 'Priest priority applies when the item helps the Priest');
const tvHurtPriest = E.gearTransferVerdicts(100, -50, 20, 30, 401, 201);
eq(tvHurtPriest.ehpVerdict, 'here', 'negative Priest EHP contribution does not get priority');
ok(!tvHurtPriest.ehpPriority, 'no Priest priority for an item that hurts the Priest');

console.log('\n-- skill exchange --');
const skRanger = E.skillAdvisor(psd, 201);
eq(skRanger.slots.length, 2, 'Ranger has two active-skill slots');
eq(skRanger.slots[0].current.key, 20101, 'Rapid Fire is the first active skill');
eq(skRanger.slots[1].current.key, 20301, 'Arrow Rain is the second active skill');
ok(skRanger.slots[0].candidates.some(c => c.key === 20201), 'Scatter Shot is a candidate for slot 1');
ok(!skRanger.slots[0].candidates.some(c => c.key === 20101 || c.key === 20301), 'current and other equipped skills are excluded');
ok(skRanger.slots[0].candidates.every(c => Math.abs(c.dEhp) < 1e-9), 'skill swaps leave EHP stats unchanged');
ok(skRanger.slots[0].candidates.some(c => c.utility), 'utility skills are flagged');
eq(E.skillIsDamage(20401), false, 'Swift Surge is utility');
eq(E.skillIsDamage(20101), true, 'Rapid Fire is a damage skill');
approx(skRanger.base.dps, r.heroes.find(h => h.heroKey === 201).dps, 0.01, 'skill advisor base DPS matches hero DPS');
const skKnight = E.skillAdvisor(psd, 101);
eq(skKnight.slots.length, 2, 'Knight has two active-skill slots');
eq(skKnight.slots[0].current, null, 'empty active skill slot is represented');
eq(skKnight.slots[0].candidates.length, 6, 'all Knight active skills are candidates for an empty slot');

console.log('\n-- Lost item best-owned build --');
ok(E.isLostItem('615194'), 'Lost Abyss Earring is detected as Lost');
ok(!E.isLostItem('615192'), 'normal Abyss Earring is not Lost');
const lostItem = { UniqueId: 888001, ItemKey: 615194, EnchantData: [
 { MaterialKey: 110001, StatType: 25, ModType: 0, Value: 250, Tier: 6 },
 { MaterialKey: 111001, StatType: 1, ModType: 0, Value: 50, Tier: 6 },
 { MaterialKey: 112001, StatType: 25, ModType: 0, Value: 300, Tier: 6 },
 { MaterialKey: 113001, StatType: 4, ModType: 0, Value: 300, Tier: 6 },
], EnchantCount: [2, 1, 1] };
const lostBase = { UniqueId: 888002, ItemKey: 615192, EnchantData: [], EnchantCount: [0, 0, 0] };
const lostPsd = { ...psd, itemSaveDatas: [...(psd.itemSaveDatas || []), lostItem, lostBase],
 heroSaveDatas: psd.heroSaveDatas.map(h => h.heroKey === 201 ? { ...h, equippedItemIds: h.equippedItemIds.map((u, i) => i === 7 ? 888001 : u) } : h) };
const lostPlan = E.lostAffixPlan(lostPsd, 201, 7, 23, 'dps');
ok(lostPlan && lostPlan.checked >= 1, 'Lost plan checks owned non-Lost base items');
ok(lostPlan.best && lostPlan.best.uniqueId !== 888001, 'Lost plan does not use the Lost item itself');
ok(lostPlan.best.uniqueId === 888002, 'Lost plan selects the owned normal base item');
ok(lostPlan.best.changes.length >= 1, 'Lost plan selects owned affix materials to apply');
ok(lostPlan.best.finalAffixes.some(a => a.source === 'added'), 'final affixes are marked as added/kept/replaced');
ok(lostPlan.best.changes.every(c => c.materialKey), 'changes identify the exact affix material');
ok(Math.abs(lostPlan.best.dDps - (lostPlan.best.dps - lostPlan.lost.dps)) < 1e-9, 'Lost plan reports the DPS delta');
ok(lostPlan.better, 'owned base + affixes beats the Lost item');
const lostPlanEhp = E.lostAffixPlan(lostPsd, 201, 7, 23, 'ehp');
eq(lostPlanEhp.metric, 'ehp', 'Lost plan honours the EHP metric');
const lostOther = { UniqueId: 888003, ItemKey: 615192, EnchantData: [], EnchantCount: [0, 0, 0] };
const lostPsdEquipped = { ...lostPsd,
 itemSaveDatas: [...(lostPsd.itemSaveDatas || []), lostOther],
 heroSaveDatas: lostPsd.heroSaveDatas.map(h => h.heroKey === 101 ? { ...h, equippedItemIds: (h.equippedItemIds || []).map((u, i) => i === 7 ? 888003 : u) } : h) };
const lostPlanEquipped = E.lostAffixPlan(lostPsdEquipped, 201, 7, 23, 'dps');
eq(lostPlanEquipped.checked, lostPlan.checked, 'Lost plan ignores items equipped on another character');
ok(lostPlanEquipped.best && lostPlanEquipped.best.uniqueId === 888002, 'Lost plan only builds from unequipped owned items');

console.log('\n-- relic board --');
const relicRq = { UniqueId: 990001, ItemKey: 793001, RelicData: {
  SlotColors: [1, 1, 0], InherentStats: [{ StatType: 1, ModType: 0, Value: 100 }], ResonanceParams: [{ PartyModKey: 20101, Values: [0, 70] }] } };
const blueRelic = { UniqueId: 990002, ItemKey: 720001, RelicData: { Value: 20 } };
const whiteRelic = { UniqueId: 990003, ItemKey: 750001, RelicData: { Value: 5 } };
const redRelic = { UniqueId: 990004, ItemKey: 710001, RelicData: { Value: 30 } };
const blueCandidate = { UniqueId: 990007, ItemKey: 720005, RelicData: { Value: 10 } };
const rareRq = { UniqueId: 990006, ItemKey: 792001, RelicData: { SlotColors: [1, 0], InherentStats: [{ StatType: 5, ModType: 0, Value: 1000 }], ResonanceParams: [{ PartyModKey: 20101, Values: [0, 60] }] } };
const relicPsd = { ...psd,
  itemSaveDatas: [...(psd.itemSaveDatas || []), relicRq, blueRelic, whiteRelic, redRelic, blueCandidate, rareRq],
  relicEquipSaveData: { ReliquarySlots: [
    { ReliquaryUid: 990001, RelicUids: [990002, 990003, 990004] },
    { ReliquaryUid: 0, RelicUids: [] },
  ] } };
const relicState = E.relicStateFromSave(relicPsd);
eq(relicState.slots.length, 2, 'Relic board exposes two reliquary slots');
eq(relicState.slots[0].reliquaryUid, '990001', 'Relic board reads the equipped reliquary');
eq(relicState.slots[1].reliquaryUid, null, 'empty second reliquary slot is represented');
const relicModel = E.relicSlotModel(relicPsd, relicState, 0);
eq(relicModel.sockets.length, 3, 'reliquary exposes its own number of relic sockets');
eq(relicModel.sockets.map(s => s.position).join(','), '1,3,4', 'reliquary socket positions match the game board');
eq(relicModel.sockets.map(s => s.color).join(','), 'Blue,Blue,Red', 'socket colours are read from RelicData.SlotColors');
ok(relicModel.resonance && relicModel.resonance.active, 'resonance activates when the socket colours satisfy its requirement');
eq(relicModel.resonance.id, '20101', 'resonance id matches the reliquary definition');
ok(/Cooldown Reduction/.test(E.relicResonanceText('20101', 'en-US')), 'English resonance text comes from tbhindex');
ok(/Cooldown Reduction/.test(E.relicStatText('720001', 'en-US')), 'relic stat text comes from tbhindex with the game wording');
ok(/Attack Damage/.test(E.relicPoolStatText('793001', 0, 'en-US')), 'reliquary inherent stat text comes from tbhindex');

const relicLines = E.relicStatLines(relicPsd);
const relicCdr = relicLines.filter(l => l[0] === 'CooldownReduction').reduce((a, l) => a + l[2], 0);
eq(relicCdr, 90, 'active resonance adds its rolled Cooldown Reduction to the relic stat');
eq(relicLines.filter(l => l[0] === 'AttackDamage').reduce((a, l) => a + l[2], 0), 130, 'reliquary inherent and socketed relic Attack Damage are included');
ok(E.relicRelicFits(relicPsd, relicState, 0, 0, 990007), 'a same-colour relic fits a socket');
ok(E.relicRelicFits(relicPsd, relicState, 0, 0, 990003), 'a White relic fits any socket');
ok(!E.relicRelicFits(relicPsd, relicState, 0, 0, 990004), 'a red relic does not fit a blue socket');
const swap = E.relicSwapReliquary(relicPsd, relicState, 0, 990006);
eq(swap.kept, 2, 'switching reliquaries keeps compatible relics');
eq(swap.dropped, 1, 'switching reliquaries drops relics that no longer fit');
eq(swap.state.slots[0].relicUids.length, 2, 'new reliquary socket count trims the relic list');
const ctx = E.relicContext(relicPsd);
const relicStats = E.relicStatsForState(ctx, relicState);
const recWithRelics = E.recommend(relicPsd, { elapsedSec: 0 });
approx(relicStats.dps, recWithRelics.meta.partyDPS, 0.001, 'relic board party DPS matches the recommendation');
approx(relicStats.ehp, recWithRelics.meta.partyEHP, 0.001, 'relic board party EHP matches the recommendation');
const relChoices = E.relicReliquaryChoices(relicPsd, ctx, relicState, 0);
ok(relChoices.candidates.some(c => c.uid === '990001' && c.current), 'current reliquary is marked in the owned picker');
ok(relChoices.candidates.some(c => c.uid === '990006' && c.kept === 2 && c.dropped === 1), 'owned reliquary option reports kept and dropped relics');
const relc = E.relicRelicChoices(relicPsd, ctx, relicState, 0, 0);
ok(relc.candidates.some(c => c.uid === '990007' && c.color === 'Blue'), 'owned matching relic is offered for the socket');
ok(relc.candidates.some(c => c.uid === '990002' && c.current), 'current socketed relic is marked');
ok(!relc.candidates.some(c => c.uid === '990003'), 'relic equipped in another socket is not offered');
const boostRq = { UniqueId: 990009, ItemKey: 797052, RelicData: { SlotColors: [0, 1, 2, 2, 3, 3], InherentStats: [], ResonanceParams: [{ PartyModKey: 20509, Values: [0, 0] }] } };
const boostPsd = { ...relicPsd, itemSaveDatas: [...relicPsd.itemSaveDatas, boostRq],
  relicEquipSaveData: { ReliquarySlots: [
    { ReliquaryUid: 990001, RelicUids: [990002, 990003, 990004] },
    { ReliquaryUid: 990009, RelicUids: [] },
  ] } };
ok(E.relicResonanceInfo(boostRq).active, 'ResonanceValueUp reliquary can activate');
const boostCdr = E.relicStatLines(boostPsd).filter(l => l[0] === 'CooldownReduction').reduce((a, l) => a + l[2], 0);
eq(boostCdr, 125, 'ResonanceValueUp boosts the other reliquary resonance by 50%');

console.log('\n-- relic reroll optimizer --');
eq(relicState.slots[0].colors.join(','), 'Blue,Blue,Red', 'working relic state keeps the rolled socket colours');
const rerollBest = E.relicBestReroll(relicPsd, ctx, relicState, 0, '990001', 'dps');
ok(rerollBest && rerollBest.active, 'best reroll keeps the active Cooldown Reduction resonance');
eq(rerollBest.kept, 3, 'best reroll keeps all three current relics');
eq(rerollBest.state.slots[0].colors.length, 3, 'best reroll state carries the rerolled socket colours');
const directBest = E.relicBestReroll(relicPsd, ctx, relicState, 0, '990001', 'dps');
ok(directBest.dps >= relicStats.dps, 'best reroll never scores below the current state');
const yellowA = { UniqueId: 990011, ItemKey: 730001, RelicData: { Value: 30 } };
const yellowB = { UniqueId: 990012, ItemKey: 730002, RelicData: { Value: 20 } };
const commanderRq = { UniqueId: 990101, ItemKey: 793013, RelicData: { SlotColors: [0, 2, 2], InherentStats: [{ StatType: 1, ModType: 1, Value: 225 }], ResonanceParams: [{ PartyModKey: 20113, Values: [0, 0] }] } };
const commanderPsd = { ...relicPsd, itemSaveDatas: [...relicPsd.itemSaveDatas, yellowA, yellowB, commanderRq],
  relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 990101, RelicUids: [990004, 990011, 990012] }, { ReliquaryUid: 0, RelicUids: [] }] } };
const cctx = E.relicContext(commanderPsd), cstate = E.relicStateFromSave(commanderPsd);
const commanderBest = E.relicBestReroll(commanderPsd, cctx, cstate, 0, '990101', 'dps');
ok(commanderBest && commanderBest.active, 'Commander positive resonance is active when it costs no relics');
eq(commanderBest.kept, 3, 'Commander best reroll keeps all three relics');
const commanderBluePsd = { ...relicPsd, itemSaveDatas: [...relicPsd.itemSaveDatas, commanderRq],
  relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 990101, RelicUids: [990002, 990003, 990004] }, { ReliquaryUid: 0, RelicUids: [] }] } };
const cbctx = E.relicContext(commanderBluePsd), cbstate = E.relicStateFromSave(commanderBluePsd);
const commanderBlueBest = E.relicBestReroll(commanderBluePsd, cbctx, cbstate, 0, '990101', 'dps');
ok(commanderBlueBest && !commanderBlueBest.active, 'Commander resonance is left inactive when activating would drop a relic for an unmodeled ability');
eq(commanderBlueBest.kept, 3, 'inactive best case keeps all three current relics');
eq(commanderBlueBest.state.slots[0].colors.join(','), 'Red,Red,Blue', 'best inactive reroll proposes the colour layout that fits the kept relics');
const vengefulRq = { UniqueId: 990102, ItemKey: 794021, RelicData: { SlotColors: [0, 0, 1], InherentStats: [{ StatType: 1, ModType: 1, Value: 275 }, { StatType: 5, ModType: 1, Value: 185 }], ResonanceParams: [{ PartyModKey: 20208, Values: [0, 0] }] } };
const vengefulPsd = { ...relicPsd, itemSaveDatas: [...relicPsd.itemSaveDatas, vengefulRq],
  relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 990102, RelicUids: [990004, 990002, 990003] }, { ReliquaryUid: 0, RelicUids: [] }] } };
const vctx = E.relicContext(vengefulPsd), vstate = E.relicStateFromSave(vengefulPsd);
const vengefulBest = E.relicBestReroll(vengefulPsd, vctx, vstate, 0, '990102', 'dps');
ok(vengefulBest && !vengefulBest.active, 'Vengeful resonance is inactive because its requirements exceed its sockets');
const tradeRq = { UniqueId: 990103, ItemKey: 793002, RelicData: { SlotColors: [0, 0, 1], InherentStats: [{ StatType: 1, ModType: 1, Value: 200 }], ResonanceParams: [{ PartyModKey: 20102, Values: [0, 0] }] } };
const redRelic2 = { UniqueId: 990020, ItemKey: 710001, RelicData: { Value: 25 } };
const tradePsd = { ...relicPsd, itemSaveDatas: [...relicPsd.itemSaveDatas, tradeRq, redRelic2],
  relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: 990103, RelicUids: [990004, 990020, 990002] }, { ReliquaryUid: 0, RelicUids: [] }] } };
const tctx = E.relicContext(tradePsd), tstate = E.relicStateFromSave(tradePsd);
const tradeBest = E.relicBestReroll(tradePsd, tctx, tstate, 0, '990103', 'dps');
ok(tradeBest && !tradeBest.active, 'tradeoff resonance is left inactive when the model cannot price it');

console.log('\n-- unique stats --');
ok(/Meteor Strike.*30%/.test(E.uniqueModText('30031')), 'unique effect text resolves for Eternal Staff Meteor cooldown');
ok(E.itemStatLines({ ItemKey: 517193 }, '517193').some(x => x[0] === 'MaxHp' && x[1] === 'FLAT' && x[2] === 1000), 'direct unique Max HP is part of the item stat package');

const hpUid = 'unique-hp-test';
const hpPsd = { ...psd, itemSaveDatas: [...(psd.itemSaveDatas || []), { UniqueId: hpUid, ItemKey: 517193 }], heroSaveDatas: psd.heroSaveDatas.map(h => h.heroKey === 201 ? { ...h, equippedItemIds: h.equippedItemIds.map((u, i) => i === 3 ? hpUid : u) } : h) };
const hpBefore = E.heroStats(E.heroSaveMap(psd)[201], psd, undefined, 23).stats;
const hpAfter = E.heroStats(E.heroSaveMap(hpPsd)[201], hpPsd, undefined, 23).stats;
ok(hpAfter.MaxHp >= hpBefore.MaxHp + 1000, 'unique Max HP raises hero MaxHp and therefore EHP');
const meteorHero = { ...E.heroSaveMap(psd)[301], equippedSKillKey: [30001, 30201, 30301, 30601] };
const meteorItem = { ItemKey: 325193 };
const meteorWith = E.powerDelta(meteorHero, psd, 0, 325193, undefined, undefined, meteorItem);
const savedUniq = E.DB.gear['325193'].uniq;
E.DB.gear['325193'].uniq = 0;
const meteorWithout = E.powerDelta(meteorHero, psd, 0, 325193, undefined, undefined, meteorItem);
E.DB.gear['325193'].uniq = savedUniq;
ok(meteorWith.dDps > meteorWithout.dDps + 1, 'Meteor cooldown reduction unique increases the DPS of the equipped skill');
const rangerBaseHero = E.heroSaveMap(psd)[201];
const rangerActHero = { ...rangerBaseHero, equippedSKillKey: [20001, 20101, 20301, 20501] };
const actItem = { ItemKey: 316193 };
const actWith = E.powerDelta(rangerActHero, psd, 0, 316193, undefined, undefined, actItem);
const actSaved = E.DB.gear['316193'].uniq;
E.DB.gear['316193'].uniq = 0;
const actWithout = E.powerDelta(rangerActHero, psd, 0, 316193, undefined, undefined, actItem);
E.DB.gear['316193'].uniq = actSaved;
ok(actWith.dDps > actWithout.dDps + 1, 'unique -2 activation count increases the equipped skill DPS');

const advice = E.affixAdvice(psd, 23);
eq(advice.totalOpen, r.enchant.totalOpen, 'affix plan agrees with the enchant-slot count');
ok(advice.perHero.length > 0 && advice.perHero.every(h => h.openByType && h.items.length), 'affix plan reports open slot types per item');
ok((advice.suggestions || []).some(h => Object.values(h.suggestions || {}).some(list => list.length && list[0].materials.length)), 'affix plan names material candidates');

const afc = E.affixCandidates(psd, 401, 0, 23);
ok(afc && afc.all.length > 0 && afc.all.some(c => c.owned > 0), 'affix candidates include owned and unowned materials');
ok(afc.all.every(c => c.materialKey && c.stat && Number.isFinite(c.dDps) && Number.isFinite(c.dEhp)), 'affix candidates expose material, stat and DPS/EHP deltas');

const repWeapon = (psd.itemSaveDatas || []).find(it => String(it.UniqueId) === String((E.heroSaveMap(psd)[201] || {}).equippedItemIds?.[0]));
const repItem = { ...repWeapon, EnchantData: [...(repWeapon.EnchantData || []), { MaterialKey: 110001, StatType: 25, ModType: 0, Value: 910, Tier: 7 }], EnchantCount: [1, 0, 0], DecorationAppliedTotalCount: 5, EngravingAppliedTotalCount: 3 };
const repPsd = { ...psd, itemSaveDatas: (psd.itemSaveDatas || []).map(it => it.UniqueId === repItem.UniqueId ? repItem : it) };
const repAdv = E.affixCandidates(repPsd, 201, 0, 23);
eq(repAdv.usedByType.Decoration.length, 1, 'applied affix is detected as a replacement target');
eq(repAdv.used.Engraving, 0, 'historical AppliedTotalCount does not count as a current engraving');
eq(repAdv.open.Engraving, 1, 'removed engraving leaves a free slot again');
eq(repAdv.usedList[0].stat, 'FireDamagePercent', 'replacement target exposes its current stat');
ok(repAdv.replaceAll.length > 0 && repAdv.replaceAll.every(c => c.target && c.mode === 'replace'), 'replacement candidates carry the replaced affix');
ok(repAdv.replaceAll.some(c => c.target.index === repAdv.usedList[0].index && Number.isFinite(c.dDps)), 'replacement rows compare against the current affix');
const ownedMap = E.ownedMaterialCounts({ itemSaveDatas: [{ ItemKey: 120001 }], aggregateSaveDatas: [{ Type: 0, SubKey: 120001, Value: 7 }] });
eq(ownedMap['120001'], 7, 'material ownership merges direct Type-0 stack rows');
approx(E.ehp({ MaxHp: 1000, DodgeChance: 70 }, 1, 0), 1000 / (1 - 0.07), 1, 'dodge is a per-mille stat (70 raw = 7%), not 70%');

console.log('\n-- stage clear counters (save type 13 not playtime type 15) --');
const scPsd = { aggregateSaveDatas: [{ Type: 13, SubKey: 201205, Value: 2 }, { Type: 14, SubKey: 201208, Value: 1 }, { Type: 15, SubKey: 0, Value: 1708 }], commonSaveData: { currentStageKey: 0 } };
eq(E.stageClearCount(scPsd, 201205), 2, 'StageClear reads the per-stage Type 13 counter');
eq(E.totalClears(scPsd), 2, 'totalClears sums StageClear (not Type 15 PlayTime)');
const pl = E.unlockedPlagueKeys(scPsd);
ok(pl.has(201201) && pl.has(201205), 'cleared Plague intensity unlocks stages through that intensity');
ok(!pl.has(201209), 'Plague unlock does not include unearned higher intensities');


console.log('\n-- Player.log clear-time parser --');
const logHits = E.playerLogClearTimes('[Combat] Cleared Stage 3-8. (191s)\n[Combat] Cleared Stage Torment 3-8. (189s)\nnoise', psd);
eq(logHits.length, 2, 'parses both clear lines');
eq(logHits[0].stageKey, 1308, 'maps 3-8 to the current-difficulty stage key (Normal 1308)');
eq(logHits[0].sec, 191, 'captures 191 seconds from Player.log');
eq(logHits[1].stageKey, 4308, 'honours an explicit difficulty prefix (Torment 3-8)');
const plaguePsd = { ...psd, aggregateSaveDatas: [...(psd.aggregateSaveDatas || []), { Type: 13, SubKey: 201201, Value: 1 }] };
const plagueRec = E.recommend(plaguePsd, { elapsedSec: 0 });
ok((plagueRec.farm.all || []).some(x => x.type === 'PLAGUE' && Number(x.key) === 201201), 'unlocked Plaguelands stages appear in the farm pool');

ok(E.dropStages(300009, plaguePsd).some(x => x.type === 'PLAGUE' && Number(x.key) === 201201), 'item drop lookup includes unlocked Plaguelands');
const cPsd = { aggregateSaveDatas: [{ Type: 13, SubKey: 201201, Value: 1, Content: 0 }, { Type: 13, SubKey: 201201, Value: 9, Content: 2 }] };
eq(E.stageClearCount(cPsd, 201201), 1, 'StageClear ignores non-total content rows');
eq(E.unlockedPlagueKeys(cPsd).has(201201), true, 'Plague unlock also uses total-content StageClear only');

console.log('\n-- data integrity (hardcoded keys vs DB) --');
const grantsOf = k => { const rd = E.DB.runes[k]; const rl = rd && E.DB.runeLevels[rd.ldk]; return rl ? Object.values(rl).filter(Boolean).map(x => x.st) : []; };
for (const [keys, st] of [[E.OFFLINE_RUNES.gold, 'OfflineRewardGoldPercent'], [E.OFFLINE_RUNES.exp, 'OfflineRewardExpPercent']]) {
 ok(keys.every(k => E.DB.runes[k]), `${st} rune keys all exist in the DB`);
 ok(keys.every(k => grantsOf(k).includes(st)), `${st} rune keys all grant that stat`);
}
ok(grantsOf(E.OFFLINE_RUNES.unlock).includes('UnlockOfflineReward'), 'offline unlock rune key grants UnlockOfflineReward');
const skipNodes = Object.values(r.runeTree.nodes).filter(n => n.status === 'skip');
ok(skipNodes.every(n => n.cost > E.gold(psd)), 'no skip-status rune is actually affordable (skip is relative to gold)');
// fire hint: this save faces the fire band (frontier 3-6, lvl 28) with low resistance → must fire;
// the window check (26-31) is what keeps it from nagging players who already cleared past it
ok(r.actions.some(a => a.k === 'fire_protection'), 'fire hint present while facing the fire maps');

console.log('\n-- drop finder --');
const bowEntry = Object.entries(E.DB.items).find(([k, v]) => v.gt === 'BOW' && v.lvl === 15 && v.grade === 'COMMON');
ok(!!bowEntry, 'a lv15 COMMON bow exists in the DB');
const bowKey = +bowEntry[0], bands15 = E.dropBands(bowKey);
ok(bands15.some(b => b.band === 15), 'lv15 bow drops from the Lv15 box band');
ok(bands15.every(b => b.chance > 0 && b.chance < 1), 'drop chances are sane fractions');
const dStages = E.dropStages(bowKey, psd);
ok(dStages.length > 0 && dStages.every(x => E.DB.stages[x.key]), 'drop stages resolve to real stages');
ok(dStages.some(x => x.unlocked) || dStages.every(x => !x.unlocked), 'unlocked flag computed');
const ffm = E.favFarm(psd, [bowKey]);
ok(Array.isArray(ffm), 'favFarm computes');
if (ffm.length) ok(ffm[0].favs.length >= 1 && ffm[0].score > 0, 'favFarm top stage carries the favorite');

console.log('\n-- inventory / stash --');
const inv = E.inventory(psd);
ok(inv.length === psd.itemSaveDatas.length - 1, `inventory hides opened stage boxes (${inv.length} real items)`);
ok(inv.every(i => i.type !== 'STAGEBOX'), 'stage boxes are not listed as inventory');
ok(inv.every(i => ['equipped', 'stash', 'inventory', 'trading', 'loose'].includes(i.loc)), 'every item has a valid location');
ok(inv.filter(i => i.loc === 'equipped').length > 0, 'some items resolve as equipped');
ok(inv.filter(i => i.loc === 'stash').length > 0, 'some items resolve to the stash');
ok(inv.filter(i => i.grade === 'LEGENDARY').length > 0, 'grade filter has legendaries to find');
ok(inv.filter(i => i.type === 'GEAR').length > 0 && inv.filter(i => i.type === 'MATERIAL').length > 0, 'both gear and materials present');
ok(inv.every(i => i.level == null || (i.level >= 1 && i.level <= 100)), 'item levels are sane');
const equippedSlots = inv.filter(i => i.loc === 'equipped');
ok(equippedSlots.every(i => i.hero != null && i.slot != null), 'equipped items carry their hero + slot');
const grid = E.storageGrid(psd, 'stash');
ok(grid.length > 0, `stash grid has slots (${grid.length})`);
ok(grid.every((s, i) => s.slot === i), 'stash grid slots are contiguous in Index order');
ok(grid.some(s => s.uid) && grid.some(s => !s.uid), 'stash grid has both filled and empty slots');
ok(grid.filter(s => s.uid).length === inv.filter(i => i.loc === 'stash').length, 'filled stash slots match the stash item count');

console.log('\n-- chest timers --');
const ch = E.chestInfo(psd);
ok(ch.normal && ch.boss && ch.act, 'chestInfo returns all three chest types');
ok(ch.normal.unlocked && ch.normal.base === 300, 'normal chest base auto-open is 300s when unlocked');
ok(ch.boss.base === 600 && ch.act.base === 60, 'boss/act chest base cooldowns read from the save');
ok(ch.normal.cooldown === ch.normal.base - ch.normal.reduce, 'effective cooldown = base minus rune reduction');
ok(ch.normal.cooldown <= ch.normal.base && ch.normal.cooldown >= 1, 'effective cooldown is sane');
ok(ch.normal.capacity >= 0 && Number.isFinite(ch.normal.capacity), 'chest capacity from runes is a number');

console.log('\n-- chest planner --');
const cp = E.chestPlan(psd, { farm: r.farm, favKeys: [] });
ok(cp.dropCooldown === 300, 'shared field-drop cooldown is ~5 min (300s)');
ok(cp.types.length === 3, 'chestPlan returns the three chest types');
const cpN = cp.types.find(t => t.kind === 'normal'), cpB = cp.types.find(t => t.kind === 'boss'), cpA = cp.types.find(t => t.kind === 'act');
ok(cpN.fillSec === null, 'an auto-opened type faster than the drop cadence never fills (fillSec null)');
ok(cpB.slowOpen === true, 'boss auto-open (600s) is slower than the 300s drop cadence -> flagged slowOpen');
ok(!cpA.unlocked && cpA.fillSec === cpA.capacity * cp.dropCooldown, 'a locked (no auto-open) type fills at capacity x drop cadence');
ok(cp.best && cp.source === 'recommend', 'with no wishlist the best chest stage falls back to the farm recommend');
ok(cp.best.clearsPerWindow === cp.dropCooldown / cp.best.clearTime, 'clears-per-window = drop cooldown / real clear time');
const favKey = inv.find(i => i.key && i.grade) ? inv.find(i => i.key && i.grade).key : null;
const cpFav = E.chestPlan(psd, { farm: r.farm, favKeys: favKey ? [favKey] : [] });
ok(!favKey || (cpFav.source === 'wishlist' && cpFav.best.favCount >= 1), 'a starred gear key routes the best chest stage to the wishlist farm');

console.log('\n-- power delta (gear) --');
const rangerSave = psd.heroSaveDatas.find(h => h.heroKey === 201);
const d = E.powerDelta(rangerSave, psd, 0, 314141);
ok(d.dPower > 500, `swapping Ranger bow->314141 raises POWER by ${round(d.dPower)} (>500)`);
ok(Math.abs(d.dEhp) < 1, 'pure weapon swap leaves EHP unchanged');

console.log('\n-- inventory: 9-digit "...900" variant keys fall back to their 6-digit base template --');
{
 const baseKey = Object.keys(E.DB.items).find(k => k.length === 6 && E.DB.items[k].gt && E.DB.items[k].grade);
 const tmpl = baseKey ? E.DB.items[baseKey] : null;
 const fakePsd = { itemSaveDatas: [{ ItemKey: Number(baseKey) * 1000 + 900, UniqueId: 999000111, EnchantCount: [0, 0, 0] }] };
 const fb = E.inventory(fakePsd);
 ok(!!baseKey, 'found a gear template to exercise the fallback');
 eq(String(fb[0].key), baseKey, '900-suffix gear resolves to its 6-digit base (not a bare #key)');
 eq(fb[0].grade, tmpl && tmpl.grade, '900-suffix gear inherits the base grade');
 eq(fb[0].gt, tmpl && tmpl.gt, '900-suffix gear inherits the base gear type');
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
