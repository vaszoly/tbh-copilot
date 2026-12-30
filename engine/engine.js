

;(function (g) {
 'use strict';
 const DB = (typeof g.TBH_DB !== 'undefined') ? g.TBH_DB
 : (typeof require !== 'undefined') ? require('./gamedata.js') : null;
 if (!DB) throw new Error('TBH_DB not loaded (include engine/gamedata.js before engine.js)');
 // Unique item effects. Text and the parsed effect table come from tbhindex's
 // game-data-uniquemods + build calculator.  Direct stat uniques are folded into
 // itemStatLines; skill effects are consumed by skillDpsEst.
 const RD = (typeof g.TBH_RELIC_DATA !== 'undefined') ? g.TBH_RELIC_DATA
 : (typeof require === 'function') ? (() => { try { return require('./relicdata.js'); } catch (e) { return null; } })() : null;
 if (RD) {
 DB.relicResonances = RD.resonances || {};
 DB.relicResonanceText = RD.text || {};
 DB.relicColors = RD.colors || [];
 DB.relicSocketColors = RD.socketColors || [];
 DB.relicValueUp = RD.valueUp || {};
 DB.relicStatText = RD.statText || {};
 DB.relicPoolStatText = RD.poolStat || {};
 }
 const UQ = (typeof g.TBH_UNIQUE_DATA !== 'undefined') ? g.TBH_UNIQUE_DATA
 : (typeof require === 'function') ? (() => { try { return require('./uniquemods.js'); } catch (e) { return null; } })() : null;
 if (UQ) {
 DB.uniqueMods = UQ.mods || {};
 DB.uniqueModI18n = UQ.i18n || {};
 DB.uniqueEffects = UQ.effects || {};
 DB.uniqueDirect = UQ.direct || {};
 }

 // “Lost” variants are the suffix-4 gear items whose display name starts
 // with "Lost ".  They cannot be re-affixed, so the Affixes tab offers a
 // best-owned-build comparison instead.
 function gearNameMap() {
 const globalMap = (typeof g !== 'undefined' && g && g.TBH_GEARNAMES) ? g.TBH_GEARNAMES : null;
 if (globalMap) return globalMap;
 if (typeof require === 'function') { try { const m = require('./gearnames.js'); return m.TBH_GEARNAMES || m; } catch (e) {} }
 return null;
 }
 function isLostItem(itemKey) { const m = gearNameMap(); const n = m && m[String(itemKey)]; return !!n && /^Lost /.test(n); }
 const PARAMS = {
 // From the decompiled binary via wiki/mechanics (HIGH confidence):
 MITIG_CAP: 0.75, ARMOR_PIERCE: 0.4,
 CRITDMG_DIVISOR: 1000,
 PERCENT_DIVISOR: 1000,
 // The game's in-game DPS is AD * attacks/sec * crit factor * element * delivery.
 // tbhindex's dpsFrom() (the datamined calculator) has no separate 1.9 multiplier.
 BASIC_ATTACK_MULT: 1,
 OFFLINE_CAP_SECONDS: 28800,
 // Clear-time priors, empirically tuned against measured stage clears (2026-06; the
 // docs' first estimate was 1.2/2.0). Only the *ranking* depends weakly on them — live
 // calibration (clearSamples/clearSec) replaces them whenever the player has data.
 T_WAVE: 5.1, T_FIXED: 1.0,
 CLEAR_DUTY: 0.65, // fraction of wall-clock actually spent clearing; matches sustained rates
 CLEAR_CAP: 90, // soft kill-speed cap (s) so one-shot stages don't divide by ~0
 ALMOST_FREE_FRACTION: 0.1, // a rune is "almost free" if it costs <=10% of the gold balance
 SKIP_COST: 1e6, // mega-priced rune nodes are "skip" — but only while the player can't afford them
 SAFE_DANGER: 0.6, DANGER_TOL: 1.15, // survival-margin bands (comfortable / tight)
 SKILL_SCALE: 1.0, // labeled estimate: active-skill damage assumed proportional to AD
 SLOT_TYPES: [null, null, 'HELMET', 'ARMOR', 'GLOVES', 'BOOTS', 'AMULET', 'EARING', 'RING', 'BRACER'],
 };
 const GOLD_KEY = 100001;
 // Rune keys that grant OfflineReward{Gold,Exp}Percent / unlock offline rewards, from
 // data/wiki/runes.json. test.cjs asserts they exist in the DB and grant exactly these
 // stats, so a game update that renumbers runes fails loudly instead of summing zeros.
 const OFFLINE_GOLD_RUNES = [110011, 15002, 180201, 180401];
 const OFFLINE_EXP_RUNES = [110012, 150021, 180301, 180501];
 const OFFLINE_UNLOCK_RUNE = 11001;
 const BASE_STATS = ['AttackDamage','AttackSpeed','CastSpeed','CriticalChance','CriticalDamage','MaxHp','Armor','MovementSpeed','CooldownReduction'];
 const RUNE_MAP = {
 AllHeroAttackDamage: ['AttackDamage','FLAT'], AllHeroAttackDamagePercent: ['AttackDamage','ADDITIVE'],
 AllHeroAttackSpeed: ['AttackSpeed','ADDITIVE'], AllHeroArmor: ['Armor','FLAT'],
 AllHeroArmorPercent: ['Armor','ADDITIVE'], AllHeroMoveSpeed: ['MovementSpeed','ADDITIVE'],
 };

 function parseSave(raw) {
 const fixed = String(raw).replace(/([:\[,])(\s*)(\d{16,})(?=\s*[,\]}])/g, (m, p, sp, num) => p + sp + '"' + num + '"');
 return JSON.parse(fixed);
 }

 const gold = psd => { const c = (psd.currenySaveDatas||[]).find(x => x.Key === GOLD_KEY); return c ? c.Quantity : 0; };
 const party = psd => ((psd.commonSaveData||{}).arrangedHeroKey || []).filter(k => k != null && Number(k) > 0);
 const heroSaveMap = psd => Object.fromEntries((psd.heroSaveDatas||[]).map(h => [h.heroKey, h]));
 const itemSaveMap = psd => Object.fromEntries((psd.itemSaveDatas||[]).map(it => [it.UniqueId, it]));
 const maxPartyLevel = psd => { const m = heroSaveMap(psd); return Math.max(1, ...party(psd).map(k => (m[k]||{}).HeroLevel||1)); };

 function runeContrib(psd) {
 const out = {};
 for (const rs of psd.RuneSaveData || []) {
 if (!rs.Level || rs.Level <= 0) continue;
 const rd = DB.runes[rs.RuneKey]; if (!rd) continue;
 const rl = DB.runeLevels[rd.ldk]; if (!rl) continue;
 for (let L = 1; L <= rs.Level; L++) { const row = rl[L]; if (row) out[row.st] = (out[row.st]||0) + (row.v||0); }
 }
 return out;
 }

 function baseItemKey(key) {
 const n = Number(key);
 if (!Number.isFinite(n)) return key;
 if (DB.items[n] || DB.gear[n] || DB.relics && DB.relics[n] || DB.reliquaries && DB.reliquaries[n]) return n;
 const b = Math.floor(n / 1000);
 if (DB.items[b] || DB.gear[b] || DB.relics && DB.relics[b] || DB.reliquaries && DB.reliquaries[b]) return b;
 return n;
 }
 function uniqueModIdForGear(gearKey) {
 const gr = DB.gear[baseItemKey(gearKey)];
 return gr && gr.uniq ? String(gr.uniq) : null;
 }
 function uniqueDirectLines(modId) {
 return (DB.uniqueDirect && DB.uniqueDirect[String(modId)]) || [];
 }
 function uniqueModText(modId, locale) {
 if (modId == null) return '';
 const id = String(modId);
 const l = locale || (typeof g.LOC === 'string' ? g.LOC : 'en-US');
 const byLoc = DB.uniqueModI18n || {};
 return (byLoc[l] && byLoc[l][id]) || (DB.uniqueMods || {})[id] || '';
 }
 function uniqueModCoverage(modId) {
 const id = String(modId);
 if (uniqueDirectLines(id).length) return 'modeled';
 const fx = DB.uniqueEffects && DB.uniqueEffects[id];
 if (!fx) return (DB.uniqueMods && DB.uniqueMods[id]) ? 'text' : 'unknown';
 if (fx.when) return 'conditional';
 return Object.keys(fx).length ? 'modeled' : 'text';
 }
 function uniqueModSkillLinked(modId) {
 const fx = DB.uniqueEffects && DB.uniqueEffects[String(modId)];
 return !!(fx && fx.skillKey != null);
 }
 function uniqueModActiveForHero(modId, heroSave) {
 const id = String(modId);
 const fx = DB.uniqueEffects && DB.uniqueEffects[id];
 if (!fx) return uniqueDirectLines(id).length ? true : null;
 if (fx.skillKey == null) return true;
 const h = DB.heroes[String((heroSave || {}).heroKey)] || {};
 const equipped = new Set();
 for (const sk of (heroSave || {}).equippedSKillKey || []) if (sk > 0) equipped.add(Number(sk));
 if (Number(fx.skillKey) === Number(h.skillKey)) return true;
 if (fx.procPerAttack) return true;
 return equipped.has(Number(fx.skillKey));
 }
 function uniqueModsForLoadout(heroSave, psd, replacement) {
 const ism = itemSaveMap(psd), out = [];
 const eq = heroSave.equippedItemIds || [];
 const rslot = replacement ? Number(replacement.slot) : -1;
 for (let slot = 0; slot < eq.length; slot++) {
 let it = null;
 if (slot === rslot) {
 it = replacement.itemSave || (replacement.itemKey != null ? { ItemKey: replacement.itemKey } : null);
 } else {
 const uid = eq[slot]; if (uid) it = ism[uid] || null;
 }
 if (!it) continue;
 const id = uniqueModIdForGear(it.ItemKey);
 if (!id) continue;
 out.push({ id: id, slot: slot, itemKey: it.ItemKey, coverage: uniqueModCoverage(id), active: uniqueModActiveForHero(id, heroSave), skillLinked: uniqueModSkillLinked(id) });
 }
 return out;
 }
 function uniqueEffectsForLoadout(heroSave, psd, replacement) {
 const out = [];
 for (const m of uniqueModsForLoadout(heroSave, psd, replacement)) {
 const fx = DB.uniqueEffects && DB.uniqueEffects[m.id];
 if (!fx || !Object.keys(fx).length) continue;
 out.push(Object.assign({ id: m.id, slot: m.slot, itemKey: m.itemKey }, fx));
 }
 return out;
 }
 function gearStatLines(gearKey, itemSave) {
 const key = baseItemKey(gearKey);
 const gr = DB.gear[key]; if (!gr) return [];
 const idb = DB.items[key];
 const gt = idb ? DB.gearTypes[idb.gt] : null;
 const out = [];
 if (gt && gt.b1s && gr.b1 != null) out.push([gt.b1s, gt.b1m, gr.b1]);
 if (gt && gt.b2s && gr.b2 != null) out.push([gt.b2s, gt.b2m, gr.b2]);
 const MODS = ['FLAT', 'ADDITIVE', 'MULTIPLICATIVE'];
 // 1.02+ items carry a random inherent pool.  The save records the actual
 // rolled stats (StatType/ModType/Value); use them instead of the template's
 // illustrative `inh` lines.  Older/unequipped items keep the template.
 const rolled = gr.pool && itemSave && Array.isArray(itemSave.InherentStats) && itemSave.InherentStats.length
   ? itemSave.InherentStats : null;
 if (rolled) {
 for (const r of rolled) {
 const st = DB.statTypes && DB.statTypes[String(r.StatType)];
 const v = Number(r.Value);
 if (!st || !Number.isFinite(v)) continue;
 out.push([st, MODS[Number(r.ModType) || 0] || 'FLAT', v]);
 }
 } else {
 for (const [st, mt, v] of gr.inh || []) out.push([st, mt, v]);
 }
 return out;
 }

 // A saved item's full stat package: base/inherents plus its already-rolled
 // decorations/engravings/inscriptions.  Every call that adds or removes an
 // item must use this, otherwise comparisons silently keep the old item's
 // affixes in the totals or drop the new item's affixes.
 function itemStatLines(itemSave, gearKey) {
 const key = gearKey || (itemSave && itemSave.ItemKey);
 const out = gearStatLines(key, itemSave);
 const uniq = uniqueModIdForGear(key);
 if (uniq) for (const line of uniqueDirectLines(uniq)) out.push(line);
 if (!itemSave) return out;
 for (const a of activeEnchantEntries(itemSave)) out.push(a.line);
 return out;
 }
 function relicColorName(value) {
 if (typeof value === 'string') {
  const raw = value.trim();
  if (!raw) return 'Red';
  const colors = DB.relicColors && DB.relicColors.length ? DB.relicColors : ['Red','Blue','Yellow','Purple','White'];
  const hit = colors.find(c => c.toLowerCase() === raw.toLowerCase());
  return hit || 'Red';
 }
 const n = Number(value);
 if (!Number.isFinite(n)) return 'Red';
 const colors = (DB.relicSocketColors && DB.relicSocketColors.length ? DB.relicSocketColors : ['Red','Blue','Yellow','Purple']);
 return colors[n >= 22 ? n - 22 : n] || 'Red';
 }
 function relicSocketColors(item) {
  const key = item && item.ItemKey != null ? baseItemKey(item.ItemKey) : '';
  const def = key ? DB.reliquaries && DB.reliquaries[String(key)] : null;
  const slots = def && Array.isArray(def.slots) ? def.slots : [];
  const raw = item && item.RelicData && Array.isArray(item.RelicData.SlotColors) ? item.RelicData.SlotColors : [];
  const out = [];
  for (let i = 0; i < slots.length; i++) out.push(relicColorName(raw[i]));
  return out;
 }
 // Resonance abilities are informational unless we can put a number on them.
 // The trade-off ones are the game's "in exchange"/replacement effects; when
 // the model cannot value them, keeping them inactive is the safer best case.
 const RELIC_RESONANCE_TRADEOFF = new Set([
  'FrozenFireIgnite', 'CooldownReductionToSkillDamage', 'ProjectileCountUpDamageDown',
  'FrozenTargetCritDamageUp', 'ColdCausesChillFireDamageDown', 'ChaosDamageCritConvert',
  'LifestealDoubleDisableOtherHeal', 'NoCooldownMaxHpCost', 'NoBaseAttackCountMaxHpCost',
  'ElementLock', 'ElementConvertToChaos',
 ]);
 function relicResonancePolarity(info) {
  const fx = info && info.meta && info.meta.fx;
  if (!fx) return 'none';
  if (fx === 'StatValueUp' || fx === 'ResonanceValueUp') return 'modeled';
  return RELIC_RESONANCE_TRADEOFF.has(fx) ? 'tradeoff' : 'positive';
 }
 function relicResonanceInfo(item, colorsOverride) {
  const key = item && item.ItemKey != null ? baseItemKey(item.ItemKey) : '';
  const def = key ? DB.reliquaries && DB.reliquaries[String(key)] : null;
  const id = def && Array.isArray(def.resonance) && def.resonance.length ? String(def.resonance[0]) : null;
  if (!id) return null;
  const meta = DB.relicResonances && DB.relicResonances[id] ? DB.relicResonances[id] : null;
  const colors = Array.isArray(colorsOverride) ? colorsOverride.map(relicColorName) : relicSocketColors(item), counts = {};
  for (const c of colors) counts[c] = (counts[c] || 0) + 1;
  const active = !!meta && (meta.need || []).every(([c, n]) => (counts[c] || 0) >= Number(n || 0));
  return { id, meta, need: meta && meta.need ? meta.need : [], active, colors, counts };
 }
 function relicResonanceText(id, loc) {
  const table = DB.relicResonanceText || {};
  const own = table[loc] || table['en-US'] || table['en-us'] || {};
  return own[String(id)] || (table['en-US'] && table['en-US'][String(id)]) || '';
 }
 function relicStatText(key, loc) {
  const def = DB.relics && DB.relics[String(key)];
  if (!def || !def.stat) return '';
  const id = def.stat.mk + '.' + def.stat.tier;
  const table = DB.relicStatText || {};
  const own = table[loc] || {};
  const en = table['en-US'] || {};
  return own[id] || en[id] || '';
 }
 function relicPoolStatText(key, index, loc) {
  const def = DB.reliquaries && DB.reliquaries[String(key)];
  if (!def) return '';
  const id = def.pool + '.' + index;
  const table = DB.relicPoolStatText || {};
  const own = table[loc] || {};
  const en = table['en-US'] || {};
  return own[id] || en[id] || '';
 }
 function relicResonanceValue(item, meta) {
  if (!meta || meta.fx !== 'StatValueUp' || !Array.isArray(meta.stat)) return null;
  const params = item && item.RelicData && Array.isArray(item.RelicData.ResonanceParams) ? item.RelicData.ResonanceParams : [];
  const p = params.find(x => x && Number(x.PartyModKey) === Number(meta.mod)) || params[0];
  let v = p && Array.isArray(p.Values) ? Number(p.Values[1]) : NaN;
  if (!Number.isFinite(v)) v = Number(meta.stat[2]);
  return Number.isFinite(v) ? v : null;
 }
 function relicStatLines(psd) {
 const out = [];
 const slots = (((psd || {}).relicEquipSaveData || {}).ReliquarySlots || []).slice(0, 2);
 if (!slots.length) return out;
 const items = itemSaveMap(psd);
 const MODS = ['FLAT', 'ADDITIVE', 'MULTIPLICATIVE'];
 const add = (st, mt, v) => {
 if (!st || !Number.isFinite(v)) return;
 if (st === 'DecreaseAttackDamage') { out.push(['AttackDamage', 'MULTIPLICATIVE', -v]); return; }
 if (st === 'AttackAndCastSpeed') { out.push(['AttackSpeed', mt, v]); out.push(['CastSpeed', mt, v]); return; }
 out.push([st, mt, v]);
 };
 const active = [];
 for (const slot of slots) {
 if (!slot) continue;
 const rq = items[String(slot.ReliquaryUid)];
 const info = rq ? relicResonanceInfo(rq) : null;
 if (rq) {
 const rd = rq.RelicData || {};
 for (const inh of rd.InherentStats || []) {
 const st = DB.statTypes && DB.statTypes[String(inh.StatType)];
 if (st) add(st, MODS[Number(inh.ModType) || 0] || 'FLAT', Number(inh.Value));
 }
 }
 for (const uid of slot.RelicUids || []) {
 if (!uid) continue;
 const it = items[String(uid)];
 if (!it) continue;
 const rk = baseItemKey(it.ItemKey);
 const def = DB.relics && DB.relics[rk];
 if (!def || !def.stat) continue;
 const v = Number((it.RelicData || {}).Value);
 if (!Number.isFinite(v)) continue;
 add(def.stat.type, def.stat.mod || 'FLAT', v);
 }
 if (rq && info) active.push({ item: rq, info, boost: 1 });
 }
 // ResonanceValueUp increases the other reliquary's resonant effect values.
 for (const src of active) {
 if (!src.info.active || !src.info.meta || src.info.meta.fx !== 'ResonanceValueUp') continue;
 const pct = Number((DB.relicValueUp || {})[String(src.info.id)] || 0);
 if (!Number.isFinite(pct) || !pct) continue;
 for (const dst of active) if (dst !== src) dst.boost += pct / 100;
 }
 for (const slot of active) {
 const meta = slot.info.meta;
 if (!slot.info.active || !meta || meta.fx !== 'StatValueUp' || !Array.isArray(meta.stat)) continue;
 const value = relicResonanceValue(slot.item, meta);
 if (value != null) add(meta.stat[0], meta.stat[1] || 'FLAT', value * slot.boost);
 }
 return out;
 }

 // ── Relic board ──────────────────────────────────────────────────────────
 // The save stores two reliquaries in relicEquipSaveData.ReliquarySlots. A
 // reliquary's RelicData.SlotColors holds one random socket colour per socket
 // (in the same order as DB.reliquaries[key].slots), and RelicUids is indexed by
 // that socket order. Relics fit a socket of their colour; White relics fit any.
 function relicItemType(it) {
  if (!it) return null;
  const k = baseItemKey(it.ItemKey);
  return (DB.items[String(it.ItemKey)] && DB.items[String(it.ItemKey)].type) || (DB.items[String(k)] && DB.items[String(k)].type) || null;
 }
 function relicStateFromSave(psd) {
  const items = itemSaveMap(psd);
  const raw = (((psd || {}).relicEquipSaveData || {}).ReliquarySlots || []).slice(0, 2);
  const slots = [];
  for (let i = 0; i < 2; i++) {
   const rs = raw[i] || {};
   const ruid = rs.ReliquaryUid;
   const rq = ruid ? items[String(ruid)] : null;
   const key = rq ? baseItemKey(rq.ItemKey) : null;
   const def = key ? DB.reliquaries && DB.reliquaries[String(key)] : null;
   const n = def && Array.isArray(def.slots) ? def.slots.length : 0;
   const uids = [];
   for (let j = 0; j < n; j++) { const u = (rs.RelicUids || [])[j]; uids.push(u ? String(u) : null); }
   slots.push({ reliquaryUid: ruid ? String(ruid) : null, relicUids: uids, colors: rq ? relicSocketColors(rq) : [] });
  }
  return { slots };
 }
 function relicOwned(psd) {
  const reliquaries = [], relics = [];
  for (const it of (psd && psd.itemSaveDatas) || []) {
   const type = relicItemType(it);
   const key = String(baseItemKey(it.ItemKey));
   if (type === 'RELIQUARY') reliquaries.push({ uid: String(it.UniqueId), key, item: it });
   else if (type === 'RELIC') relics.push({ uid: String(it.UniqueId), key, item: it });
  }
  return { reliquaries, relics };
 }
 function relicSlotModel(psd, state, index) {
  const items = itemSaveMap(psd);
  const slot = ((state && state.slots) || [])[index] || { reliquaryUid: null, relicUids: [] };
  const rq = slot.reliquaryUid ? items[String(slot.reliquaryUid)] : null;
  const rkey = rq ? baseItemKey(rq.ItemKey) : null;
  const rdef = rkey ? DB.reliquaries && DB.reliquaries[String(rkey)] : null;
  if (!rq || !rdef) return { index, empty: true, reliquary: null, sockets: [], resonance: null };
  const rd = rq.RelicData || {};
  const slotsColors = Array.isArray(slot.colors) ? slot.colors.map(relicColorName) : relicSocketColors(rq);
  const sockets = (rdef.slots || []).map((position, ordinal) => {
   const color = relicColorName(slotsColors[ordinal]);
   const uid = (slot.relicUids || [])[ordinal] || null;
   const it = uid ? items[String(uid)] : null;
   const relDef = it ? DB.relics && DB.relics[String(baseItemKey(it.ItemKey))] : null;
   return { ordinal, position, color, uid: uid ? String(uid) : null,
    relic: it && relDef ? { uid: String(uid), key: String(baseItemKey(it.ItemKey)), item: it, color: relDef.color, stat: relDef.stat, value: Number((it.RelicData || {}).Value) } : null };
  });
  const inherents = (rd.InherentStats || []).map(inh => ({
   type: DB.statTypes && DB.statTypes[String(inh.StatType)] || null,
   mod: ['FLAT','ADDITIVE','MULTIPLICATIVE'][Number(inh.ModType) || 0] || 'FLAT', value: Number(inh.Value) }));
  const resonance = relicResonanceInfo(rq, slotsColors);
  return { index, empty: false, reliquary: { uid: slot.reliquaryUid, key: String(rkey), item: rq, grade: rdef.grade, inherents }, sockets, resonance };
 }
 function relicRelicFits(psd, state, slot, ordinal, uid) {
  const model = relicSlotModel(psd, state, slot);
  const sock = (model.sockets || []).find(x => x.ordinal === ordinal);
  const it = uid ? itemSaveMap(psd)[String(uid)] : null;
  const def = it ? DB.relics && DB.relics[String(baseItemKey(it.ItemKey))] : null;
  return !!sock && !!def && (def.color === 'White' || def.color === sock.color);
 }
 function relicSwapReliquary(psd, state, slot, uid) {
  const items = itemSaveMap(psd);
  const old = (state.slots || [])[slot] || { relicUids: [] };
  const rq = uid ? items[String(uid)] : null;
  const rkey = rq ? baseItemKey(rq.ItemKey) : null;
  const rdef = rkey ? DB.reliquaries && DB.reliquaries[String(rkey)] : null;
  const colors = rq ? relicSocketColors(rq) : [];
  const sockets = rdef && Array.isArray(rdef.slots) ? rdef.slots : [];
  const keep = []; let kept = 0, dropped = 0;
  for (let r = 0; r < sockets.length; r++) {
   const oldUid = (old.relicUids || [])[r] || null;
   const oldIt = oldUid ? items[String(oldUid)] : null;
   const oldDef = oldIt ? DB.relics && DB.relics[String(baseItemKey(oldIt.ItemKey))] : null;
   if (oldIt && oldDef && (oldDef.color === 'White' || oldDef.color === colors[r])) { keep.push(String(oldUid)); kept++; }
   else { keep.push(null); if (oldUid) dropped++; }
  }
  dropped += (old.relicUids || []).slice(sockets.length).filter(Boolean).length;
  const slots = (state.slots || []).map((s, i) => i === slot ? { reliquaryUid: uid ? String(uid) : null, relicUids: keep, colors } : { reliquaryUid: s.reliquaryUid, relicUids: (s.relicUids || []).slice(), colors: (s.colors || []).slice() });
  return { state: { slots }, kept, dropped };
 }
 function relicSwapRelic(psd, state, slot, ordinal, uid) {
  const slots = (state.slots || []).map((s, i) => {
   const uids = (s.relicUids || []).slice();
   if (i === slot) uids[ordinal] = uid ? String(uid) : null;
   return { reliquaryUid: s.reliquaryUid, relicUids: uids, colors: (s.colors || []).slice() };
  });
  return { state: { slots } };
 }
 function relicContext(psd, stageLevel) {
  const sl = stageLevel || refStageLevel(psd);
  const rstats = runeContrib(psd), keys = party(psd), hsm = heroSaveMap(psd);
  const baseRelic = relicStatLines(psd);
  const heroes = keys.map(hk => {
   const h = hsm[hk]; if (!h) return null;
   const base = heroStats(h, psd, rstats, sl);
   return { hk, h, base, contrib: base.contrib, uniqueEffects: base.uniqueEffects };
  }).filter(Boolean);
  return { psd, sl, dmg: refDamage(psd), rstats, hsm, keys, baseRelic, heroes };
 }
 function relicStatsForState(ctx, state) {
  const p2 = { ...ctx.psd, relicEquipSaveData: { ...((ctx.psd || {}).relicEquipSaveData || {}),
   ReliquarySlots: ((state && state.slots) || []).map(s => ({ ReliquaryUid: s.reliquaryUid || 0, RelicUids: (s.relicUids || []).map(u => u || 0), Colors: (s.colors || []).slice() })) } };
  const next = relicStatLines(p2);
  let dps = 0, minEhp = Infinity;
  for (const hero of ctx.heroes) {
   const c = {};
   for (const [st, mods] of Object.entries(hero.contrib)) { c[st] = {}; for (const [mt, arr] of Object.entries(mods)) c[st][mt] = arr.slice(); }
   const rm = line => { const [st, mt, v] = line; if (c[st] && c[st][mt]) { const i = c[st][mt].indexOf(v); if (i >= 0) c[st][mt].splice(i, 1); } };
   for (const line of ctx.baseRelic) rm(line);
   for (const line of next) { const [st, mt, v] = line; (c[st] = c[st] || {})[mt] = c[st][mt] || []; c[st][mt].push(v); }
   const s = aggregate(c);
   dps += effDpsOf(hero.h, p2, s, hero.uniqueEffects);
   minEhp = Math.min(minEhp, ehp(s, ctx.sl, ctx.dmg));
  }
  return { dps, ehp: Number.isFinite(minEhp) ? minEhp : 0 };
 }
 function relicColorCounts(colors) {
  const counts = {};
  for (const c of colors || []) counts[c] = (counts[c] || 0) + 1;
  return counts;
 }
 // Build a socket-colour multiset that fits the selected relics and either
 // satisfies the resonance requirement or deliberately misses it.
 function relicPlanColors(selected, n, need, makeActive, hasResonance) {
  const forced = {}; let nonWhite = 0;
  for (const r of selected) {
   if (r.color === 'White') continue;
   forced[r.color] = (forced[r.color] || 0) + 1; nonWhite++;
  }
  const free = n - nonWhite;
  const counts = { ...forced };
  if (free < 0) return null;
  if (hasResonance && makeActive) {
   let deficit = 0;
   for (const [c, req] of need || []) deficit += Math.max(0, Number(req || 0) - (forced[c] || 0));
   if (deficit > free) return null;
   for (const [c, req] of need || []) {
    const d = Math.max(0, Number(req || 0) - (forced[c] || 0));
    if (d) counts[c] = (counts[c] || 0) + d;
   }
   counts.Red = (counts.Red || 0) + (free - deficit);
  } else if (hasResonance) {
   if (!need || !need.length) return null;
   if ((need || []).every(([c, req]) => (forced[c] || 0) >= Number(req || 0))) return null;
   const target = (need || []).find(([c, req]) => (forced[c] || 0) < Number(req || 0));
   if (!target) return null;
   const fill = (DB.relicSocketColors || ['Red','Blue','Yellow','Purple']).find(c => c !== target[0]) || 'Red';
   counts[fill] = (counts[fill] || 0) + free;
  } else {
   counts.Red = (counts.Red || 0) + free;
  }
  const order = DB.relicSocketColors || ['Red','Blue','Yellow','Purple'];
  const colors = [];
  for (const c of order) for (let i = 0; i < (counts[c] || 0); i++) colors.push(c);
  return colors.length === n ? colors : null;
 }
 function relicPlanAssign(selected, colors) {
  const uids = new Array(colors.length).fill(null);
  const free = colors.map((c, i) => ({ c, i, used: false }));
  for (const r of selected) {
   if (r.color === 'White') continue;
   const slot = free.find(x => !x.used && x.c === r.color);
   if (!slot) return null;
   slot.used = true; uids[slot.i] = r.uid;
  }
  for (const r of selected) {
   if (r.color !== 'White') continue;
   const slot = free.find(x => !x.used);
   if (!slot) return null;
   slot.used = true; uids[slot.i] = r.uid;
  }
  return uids;
 }
 function relicPlanBetter(a, b, metric, polarity) {
  const sa = metric === 'ehp' ? a.ehp : a.dps, sb = metric === 'ehp' ? b.ehp : b.dps;
  if (sa !== sb) return sa > sb;
  if (a.kept !== b.kept) return a.kept > b.kept;
  const oa = metric === 'ehp' ? a.dps : a.ehp, ob = metric === 'ehp' ? b.dps : b.ehp;
  if (oa !== ob) return oa > ob;
  const aa = !!a.active, ab = !!b.active;
  if (aa !== ab) return polarity === 'tradeoff' ? !aa : aa;
  return false;
 }
 function relicStateWithPlan(state, slot, uid, relicUids, colors) {
  return { slots: (state.slots || []).map((s, i) => i === slot
   ? { reliquaryUid: uid ? String(uid) : null, relicUids, colors }
   : { reliquaryUid: s.reliquaryUid, relicUids: (s.relicUids || []).slice(), colors: (s.colors || []).slice() }) };
 }
 // For a candidate reliquary, search every subset of the relics currently in
 // the slot and every resonance state. Socket colours are free to roll. This is
 // deliberately per-candidate: the two equipped slots stay independent.
 function relicBestReroll(psd, ctx, state, slot, uid, metric) {
  const items = itemSaveMap(psd), cand = items[String(uid)];
  if (!cand) return null;
  const key = String(baseItemKey(cand.ItemKey));
  const def = DB.reliquaries && DB.reliquaries[key];
  if (!def) return null;
  const n = (def.slots || []).length;
  const info = relicResonanceInfo(cand);
  const hasResonance = !!(info && info.meta);
  const need = info && info.need ? info.need : [];
  const polarity = relicResonancePolarity(info);
  const poolUids = (((state.slots || [])[slot] || {}).relicUids || []).filter(Boolean);
  const pool = poolUids.map(u => {
   const it = items[String(u)]; if (!it) return null;
   const rk = String(baseItemKey(it.ItemKey));
   const rd = DB.relics && DB.relics[rk];
   return rd ? { uid: String(u), color: rd.color || 'Red', key: rk, item: it } : null;
  }).filter(Boolean);
  let best = null;
  const modes = !hasResonance ? [false] : (need.length ? [true, false] : [true]);
  for (let mask = 0; mask < (1 << pool.length); mask++) {
   const selected = pool.filter((_, i) => (mask >> i) & 1);
   if (selected.length > n) continue;
   for (const makeActive of modes) {
    const colors = relicPlanColors(selected, n, need, makeActive, hasResonance);
    if (!colors) continue;
    const relicUids = relicPlanAssign(selected, colors);
    if (!relicUids) continue;
    const next = relicStateWithPlan(state, slot, uid, relicUids, colors);
    const st = relicStatsForState(ctx, next);
    const plan = { uid: String(uid), key, item: cand, state: next, dps: st.dps, ehp: st.ehp,
     kept: selected.length, dropped: pool.length - selected.length, colors,
     active: hasResonance ? need.every(([c, req]) => (relicColorCounts(colors)[c] || 0) >= Number(req || 0)) : false };
    if (polarity === 'tradeoff' && hasResonance && best) {
     if (!best.active && plan.active) continue;
     if (best.active && !plan.active) { best = plan; continue; }
    }
    if (!best || relicPlanBetter(plan, best, metric, polarity)) best = plan;
   }
  }
  return best;
 }
 function relicReliquaryChoices(psd, ctx, state, slot, metric) {
  metric = metric === 'ehp' ? 'ehp' : 'dps';
  const base = relicStatsForState(ctx, state);
  const other = ((state.slots || [])[1 - slot] || {}).reliquaryUid;
  const current = ((state.slots || [])[slot] || {}).reliquaryUid || null;
  const list = [];
  for (const o of relicOwned(psd).reliquaries) {
   if (other && String(other) === o.uid) continue;
   const best = relicBestReroll(psd, ctx, state, slot, o.uid, metric);
   if (!best) continue;
   list.push({ uid: o.uid, key: o.key, item: o.item, current: current === o.uid, kept: best.kept, dropped: best.dropped,
    state: best.state, model: relicSlotModel(psd, best.state, slot), dps: best.dps, ehp: best.ehp,
    dDps: best.dps - base.dps, dEhp: best.ehp - base.ehp, best: true, active: best.active, colors: best.colors });
  }
  return { base, candidates: list };
 }
 function relicRelicChoices(psd, ctx, state, slot, ordinal) {
  const base = relicStatsForState(ctx, state);
  const model = relicSlotModel(psd, state, slot);
  const sock = (model.sockets || []).find(s => s.ordinal === ordinal);
  if (!sock) return { base, candidates: [], socket: null };
  const current = ((state.slots || [])[slot] || {}).relicUids?.[ordinal] || null;
  const used = new Set();
  for (const s of (state.slots || [])) for (const u of (s.relicUids || [])) if (u) used.add(String(u));
  const list = [];
  for (const o of relicOwned(psd).relics) {
   if (o.uid !== String(current || '') && used.has(o.uid)) continue;
   const def = DB.relics && DB.relics[o.key];
   if (!def || !def.stat) continue;
   if (def.color !== 'White' && def.color !== sock.color) continue;
   const sw = relicSwapRelic(psd, state, slot, ordinal, o.uid);
   const st = relicStatsForState(ctx, sw.state);
   list.push({ uid: o.uid, key: o.key, item: o.item, current: String(current || '') === o.uid, fits: true,
    color: def.color, stat: def.stat, value: Number((o.item.RelicData || {}).Value), state: sw.state, dps: st.dps, ehp: st.ehp, dDps: st.dps - base.dps, dEhp: st.ehp - base.ehp });
  }
  return { base, candidates: list, socket: sock };
 }

 function collect(heroSave, psd, runeStats) {
 const c = {};
 const add = (st, mt, v) => { (c[st] = c[st] || {})[mt] = (c[st][mt] || []); c[st][mt].push(v); };
 const hero = DB.heroes[heroSave.heroKey] || {};
 for (const st of BASE_STATS) add(st, 'FLAT', hero[st] || 0);
 const ism = itemSaveMap(psd);
 for (const uid of heroSave.equippedItemIds || []) {
 if (!uid) continue;
 const si = ism[uid]; if (!si) continue;
 for (const [st, mt, v] of itemStatLines(si, si.ItemKey)) add(st, mt, v);
 }
 for (const a of psd.attributeSaveDatas || []) {
 if (!a.Level || a.Level <= 0) continue;
 const node = DB.attributes[a.Key];
 if (!node || node.hero !== heroSave.heroKey || node.atype !== 'PASSIVESKILL') continue;
 const p = DB.passives[node.val]; if (p) add(p.st, p.mt, p.v * a.Level);
 }
 for (const [rst, val] of Object.entries(runeStats || {})) {
 if (RUNE_MAP[rst] && val) add(RUNE_MAP[rst][0], RUNE_MAP[rst][1], val);
 }
 for (const [st, mt, v] of relicStatLines(psd)) add(st, mt, v);
 return c;
 }

 // tbhindex's stat value formula (heroStatCalc) treats these stats as sums of
 // their flat + additive rolls, not as a percentage of the flat base.  The
 // consumers below divide by 1000 (crit/crit-damage) or 1000 (percentage-point
 // damage buckets), matching the game's Status panel and build calculator.
 // Critical Chance is deliberately NOT in this set: its FLAT roll is the direct
 // chance, while its ADDITIVE roll is the Critical Chance Multiplier, applied as
 // flat * (1 + additive/1000) * multiplicative.  Critical Damage additive rolls
 // are still point sums.
 const ADDITIVE_POINT_STATS = new Set([
 'CriticalDamage', 'CooldownReduction',
 'BlockChance', 'DodgeChance', 'MaxDodgeChance', 'MaxBlockChance',
 'ElementalDodgeChance', 'ElementalBlockChance', 'MaxElementalDodgeChance', 'MaxElementalBlockChance',
 'DamageReduction', 'DamageAbsorption', 'HpLeech', 'HpRegenPerSec',
 'FireResistance', 'ColdResistance', 'LightningResistance', 'ChaosResistance', 'AllElementalResistance',
 'MaxFireResistance', 'MaxColdResistance', 'MaxLightningResistance', 'MaxChaosResistance',
 'PhysicalDamagePercent', 'FireDamagePercent', 'ColdDamagePercent',
 'LightningDamagePercent', 'ChaosDamagePercent',
 'IncreaseMeleeDamage', 'IncreaseProjectileDamage', 'IncreaseAreaOfEffectDamage',
 'IncreaseSummonDamage', 'IncreaseProjectileSpeed', 'AreaOfEffect',
 'IncreaseExpAmount', 'SkillHealIncrease', 'SkillDurationIncrease', 'SkillRangeExpansion',
 ]);
 function aggregate(c) {
 const out = {};
 for (const [st, mods] of Object.entries(c)) {
 const flat = (mods.FLAT || []).reduce((a, b) => a + b, 0);
 const add = (mods.ADDITIVE || []).reduce((a, b) => a + b, 0);
 let mult = 1; for (const v of mods.MULTIPLICATIVE || []) mult *= (1 + v / PARAMS.PERCENT_DIVISOR);
 out[st] = ADDITIVE_POINT_STATS.has(st)
 ? (flat + add) * mult
 : flat * (1 + add / PARAMS.PERCENT_DIVISOR) * mult;
 }
 // tbhindex's display normalizer adds AllElementalResistance into the three
 // elemental resistances.
 const allEl = out.AllElementalResistance || 0;
 if (allEl) for (const r of ['FireResistance', 'ColdResistance', 'LightningResistance']) out[r] = (out[r] || 0) + allEl;
 return out;
 }

 const atkPerSec = s => (s.AttackSpeed || 0) / 100;
 const critChance = s => Math.min((s.CriticalChance || 0) / PARAMS.PERCENT_DIVISOR, 1); // multiplicative bucket already applied
 const critMult = s => (s.CriticalDamage || 0) / PARAMS.CRITDMG_DIVISOR;
 const avgHit = s => (s.AttackDamage || 0) * (1 - critChance(s) + critChance(s) * critMult(s));

 const DELIVERY = { Knight: 'Melee', Slayer: 'Melee', Ranger: 'Projectile', Hunter: 'Projectile', Sorcerer: 'AOE', Priest: 'AOE' };
 const INC_KEY = { Melee: 'IncreaseMeleeDamage', Projectile: 'IncreaseProjectileDamage', AOE: 'IncreaseAreaOfEffectDamage', Summon: 'IncreaseSummonDamage' };
 const ELEM_KEY = { Physical: 'PhysicalDamagePercent', Fire: 'FireDamagePercent', Cold: 'ColdDamagePercent', Lightning: 'LightningDamagePercent', Chaos: 'ChaosDamagePercent' };
 const deliveryOf = heroKey => DELIVERY[(DB.heroes[String(heroKey)] || {}).cls] || 'Melee';

 // tbhindex BASIC_ATTACK table: basic attacks do not necessarily use the same
 // element/delivery as the hero's active skill.  Ranger/Hunter basic attacks are
 // physical projectiles, Sorcerer's are fire projectiles, etc.
 const BASIC_ATTACK = {
 101: { delivery: 'Melee', element: 'Physical' },
 201: { delivery: 'Projectile', element: 'Physical' },
 301: { delivery: 'Projectile', element: 'Fire' },
 401: { delivery: 'Melee', element: 'Physical' },
 501: { delivery: 'Projectile', element: 'Physical' },
 601: { delivery: 'Melee', element: 'Physical' },
 };
 const basicAttackOf = (heroKey, uniqueEffects) => {
 const base = BASIC_ATTACK[Number(heroKey)];
 let b;
 if (base) b = { delivery: base.delivery, element: base.element };
 else {
 const bk = (DB.heroes[String(heroKey)] || {}).skillKey;
 const bs = bk && DB.skills[String(bk)];
 b = { delivery: deliveryOf(heroKey), element: (bs && (bs.dmgType || bs.DamageType)) || 'Physical' };
 }
 // Unique mods can change a basic attack's element (e.g. Slayer 60003).
 const bsk = (DB.heroes[String(heroKey)] || {}).skillKey;
 for (const e of uniqueEffects || []) if (e.skillKey === bsk && e.element) b.element = e.element;
 return b;
 };
 const autoElementOf = heroKey => basicAttackOf(heroKey).element;
 function uniqueProcTotal(fx) {
 let p = 0; for (const e of fx || []) if (e.procPerAttack) p += e.procPerAttack;
 return Math.min(1, p);
 }

 // Matches tbhindex's basic-attack DPS:
 //   AD * attacks/sec * (1 + cc*(critMult-1)) * (1 + elementPct) * (1 + deliveryPct)
 // Multistrike applies extra skill casts; it is not a basic-attack damage multiplier.
 function dmgMult(s, delivery, element) {
 const elemPct = s[ELEM_KEY[element] || 'PhysicalDamagePercent'] || 0;
 return (1 + elemPct / PARAMS.PERCENT_DIVISOR) * (1 + (s[INC_KEY[delivery]] || 0) / PARAMS.PERCENT_DIVISOR);
 }
 const dps = s => avgHit(s) * atkPerSec(s) * PARAMS.BASIC_ATTACK_MULT;
 const dpsOf = (s, delivery, element) => dps(s) * dmgMult(s, delivery, element);
 const refStageLevel = psd => (DB.stages[String((psd.commonSaveData||{}).currentStageKey)] || {}).lvl || 1;
 const refDamage = psd => ((DB.stageThreat||{})[String((psd.commonSaveData||{}).currentStageKey)] || {}).hit || 0;
 function mitigation(armor, stageLevel, damage) {
 stageLevel = stageLevel || 1; damage = damage || 0;
 const a = armor || 0, T = 14 * stageLevel + 12;
 const denom = a * a + T * (a + PARAMS.ARMOR_PIERCE * damage);
 const red = denom > 0 ? (a * a) / denom : 0;
 return Math.min(red, PARAMS.MITIG_CAP);
 }
 function mitigMult(s, sl, dmg) {
 // Dodge/Block/DamageReduction are percentage-point stats stored at 10x
 // (tbhindex's p() shows raw/10).  The old /100 made 70 raw into 70%
 // instead of the game's 7%; caps are 75% / 90%.
 const dodge = Math.min(s.DodgeChance || 0, 750) / 1000;
 const block = Math.min(s.BlockChance || 0, 750) / 1000;
 const armorRed = mitigation(s.Armor || 0, sl, dmg);
 const dr = Math.min(s.DamageReduction || 0, 750) / 1000;
 // tbhindex ehpFrom: absorption is raw/10 and reduces the reference hit.
 const absorb = Math.max(0, s.DamageAbsorption || 0) / 10;
 const refHit = Math.max(1, dmg || 0);
 const absorbMult = Math.max(1, refHit - absorb) / refHit;
 return Math.max(1e-9, (1 - dodge) * (1 - block * 0.5) * (1 - armorRed) * (1 - dr) * absorbMult);
 }
 const ehp = (s, sl, dmg) => (s.MaxHp || 0) / mitigMult(s, sl, dmg);
 const power = (s, sl, dmg, delivery) => Math.sqrt(Math.max(0, dpsOf(s, delivery)) * Math.max(0, ehp(s, sl, dmg)));

 const DELIVERY_STR = { Melee: 'Melee', Projectile: 'Projectile', AOE: 'AOE', Summon: 'Summon' };
 // Base hit/projectile counts from tbhindex's skill tables.  Unique effects
 // add to these ("consecutive attack count +1", "projectile count +1").
 const SKILL_BASE_HITS = { 20101: 3, 10301: 2 };
 const SKILL_BASE_PROJECTILES = { 20201: 3 };
 const SKILL_NO_MULTISTRIKE = new Set([10401, 10501, 30401, 40301, 40401, 50501, 60301]);
 const SKILL_SUMMON = new Set([30401, 50501]);
// tbhindex's isDamageSkill map. Utility skills (buffs/heals) are still shown in
 // the skill exchange but flagged, because their buff/heal contribution is not
 // part of the skill damage model.
 const SKILL_DAMAGE = {10101:true,10201:true,10301:true,10401:false,10501:false,10601:false,20101:true,20201:true,20301:true,20401:false,20501:true,20601:true,30101:true,30201:true,30301:true,30401:true,30501:true,30601:true,40101:false,40201:false,40301:false,40401:false,40501:false,40601:false,50101:true,50201:true,50301:false,50401:true,50501:true,50601:true,60101:true,60201:true,60301:false,60401:true,60501:true,60601:false};
 const skillIsDamage = k => SKILL_DAMAGE[Number(k)] !== false;
// tbhindex skill animation timings (pre/action/post seconds).  Used only for
 // the activation frequency, matching tbhindex's skillDpsFrom.
 const SKILL_TIMINGS = {10101:{pre:.05,action:1,post:.15},10201:{pre:.01,action:.25,post:.3},10301:{pre:.01,action:.17,post:.3},10401:{pre:.01,action:1,post:.3},10501:{pre:.01,action:1,post:.3},10601:{pre:.01,action:.25,post:.3},20101:{pre:.05,action:.25,post:.25},20201:{pre:.05,action:.6,post:.35},20301:{pre:.05,action:1.3,post:.3},20401:{pre:.05,action:.6,post:.03},20501:{pre:.05,action:1.4,post:.2},20601:{pre:.05,action:.6,post:.1},30101:{pre:.05,action:1,post:.4},30201:{pre:.05,action:1,post:.2},30301:{pre:.05,action:1.5,post:.35},30401:{pre:.02,action:.3,post:.5},30501:{pre:.05,action:.5,post:.35},30601:{pre:.05,action:.5,post:.35},40101:{pre:.05,action:.6,post:.25},40201:{pre:.05,action:.6,post:.25},40301:{pre:.05,action:.9,post:.25},40401:{pre:.05,action:.6,post:.25},40501:{pre:.05,action:.6,post:.25},40601:{pre:.05,action:.6,post:.25},50101:{pre:.05,action:.6,post:.25},50201:{pre:.05,action:.6,post:.25},50301:{pre:.05,action:.6,post:.25},50401:{pre:.05,action:.45,post:.05},50501:{pre:.05,action:.5,post:.2},50601:{pre:.05,action:.6,post:.25},60101:{pre:.05,action:.4,post:.1},60201:{pre:.05,action:.6,post:.25},60301:{pre:.05,action:.6,post:.25},60401:{pre:.05,action:.6,post:.25},60501:{pre:.05,action:.6,post:.25},60601:{pre:.05,action:.6,post:.25}};
 const SKILL_CAST_ATTACK = new Set([20101, 10301]);
 function skillCastTime(skillKey, activation, castSpeed, atkSpeed) {
 const t = SKILL_TIMINGS[skillKey]; if (!t) return 0;
 const sk = Number(skillKey);
 if (SKILL_CAST_ATTACK.has(sk)) return (t.pre + t.action) / Math.max(0.01, atkSpeed);
 if (sk === 60501) return t.pre + t.action + t.post;
 const mode = activation === 'COOLDOWN' ? 'CAST_SPEED' : (activation === 'CONTINUOUS' ? 'NONE' : 'ATTACK_SPEED');
 if (mode === 'NONE') return t.pre + t.action + t.post;
 if (mode === 'CAST_SPEED') return t.pre + t.action / Math.max(0.01, castSpeed) + t.post;
 const r = Math.max(0.01, atkSpeed);
 return ((t.pre + t.post) / (t.pre + t.action + t.post) + t.action) / r;
 }
 function skillDmgMult(s, delivery, element) {
 let m = 1;
 for (const token of String(delivery || '').split(/\s+/)) {
 const k = INC_KEY[token]; if (k) m *= Math.max(0, 1 + (s[k] || 0) / PARAMS.PERCENT_DIVISOR);
 }
 return (1 + (s[ELEM_KEY[element] || 'PhysicalDamagePercent'] || 0) / PARAMS.PERCENT_DIVISOR) * m;
 }
 function skillLevelOf(heroSave, psd, skillKey, addAll) {
 let lvl = 1 + Math.max(0, Math.floor(addAll || 0)); const alloc = {}; for (const a of psd.attributeSaveDatas || []) alloc[a.Key] = a.Level;
 for (const [ak, node] of Object.entries(DB.attributes)) if (node.hero === heroSave.heroKey && node.atype === 'ACTIVESKILL' && node.val === skillKey) lvl += alloc[ak] || 0;
 return Math.max(1, Math.min(10, lvl));
 }
 function skillDpsEst(heroSave, psd, stats, uniqueEffects) {
 const fx = uniqueEffects || uniqueEffectsForLoadout(heroSave, psd);
 const AD = stats.AttackDamage || 0;
 const cc = critChance(stats), critF = 1 - cc + cc * critMult(stats);
 const as = atkPerSec(stats);
 const castSpeed = (stats.CastSpeed || 0) / 1000;
 const cdrBase = Math.min(0.75, (stats.CooldownReduction || 0) / PARAMS.PERCENT_DIVISOR);
 const equipped = new Set();
 for (const sk of heroSave.equippedSKillKey || []) if (sk > 0) equipped.add(Number(sk));
 const proc = {};
 for (const e of fx) if (e.procPerAttack && e.skillKey != null) proc[e.skillKey] = (proc[e.skillKey] || 0) + e.procPerAttack;
 const keys = new Set(equipped);
 for (const k of Object.keys(proc)) keys.add(Number(k));
 let total = 0;
 for (const sk of keys) {
 const s = DB.skills[String(sk)];
 if (!s || s.slot !== 'SKILL' || !(s.cd > 0)) continue;
 const lvls = DB.skillLevels[String(s.lvlKey)]; if (!lvls) continue;
 let cdrPct = 0, cdFlat = 0, cdPerCrit = 0, hits = 0, projectiles = 0, atkLess = 0, atkMult = 1, dmgX = 1, element = null, summonRate = 0, summonCap = 0;
 for (const e of fx) {
 if (e.when) continue;
 if (e.skillKey !== undefined && e.skillKey !== sk) continue;
 if (e.cdrPct) cdrPct += e.cdrPct;
 if (e.cdFlat) cdFlat += e.cdFlat;
 if (e.cdPerCrit) cdPerCrit += e.cdPerCrit;
 if (e.hits) hits += e.hits;
 if (e.projectiles) projectiles += e.projectiles;
 if (e.atkCountLess) atkLess += e.atkCountLess;
 if (e.atkCountMult != null) atkMult *= e.atkCountMult;
 if (e.dmgMult != null) dmgX *= e.dmgMult;
 if (e.element) element = e.element;
 if (e.summonRate) summonRate += e.summonRate;
 if (e.summonCap) summonCap += e.summonCap;
 }
 const lvl = skillLevelOf(heroSave, psd, sk, stats.AddAllSkillLevel);
 const val = lvls[String(lvl)] || lvls[String(Object.keys(lvls).length)] || 0;
 const elem = element || s.dmgType || s.DamageType || 'Physical';
 const delivery = s.delivery || deliveryOf(heroSave.heroKey);
 const takesMulti = !SKILL_NO_MULTISTRIKE.has(Number(sk));
 const hitCount = (SKILL_BASE_HITS[sk] || 1) + hits + (takesMulti ? Math.max(0, stats.Multistrike || 0) : 0);
 const projCount = (SKILL_BASE_PROJECTILES[sk] || 1) + projectiles + (takesMulti && /\bProjectile\b/.test(String(delivery)) ? Math.max(0, stats.ProjectileCount || 0) : 0);
 let perCast = (val / 1000) * AD * critF * skillDmgMult(stats, delivery, elem) * dmgX * hitCount * projCount;
 if (SKILL_SUMMON.has(Number(sk))) perCast *= (1 + summonRate) * (1 + summonCap);
 const castTime = skillCastTime(Number(sk), s.act, castSpeed || 1, as);
 if (equipped.has(Number(sk))) {
 let freq = 0;
 if (s.act === 'BASEATTACK_COUNT') {
 const need = Math.max(1, Math.ceil((s.cd - atkLess - (stats.BaseAttackCountReduction || 0)) * atkMult));
 const activation = (as > 0 ? need / as : Infinity) + hitCount * castTime;
 freq = activation > 0 && Number.isFinite(activation) ? 1 / activation : 0;
 } else if (s.act === 'COOLDOWN') {
 const effCd = Math.max(0.1, s.cd * (1 - Math.min(1, cdrPct)) * (1 - cdrBase) - cdFlat);
 const activation = effCd / (1 + as * cc * cdPerCrit) + hitCount * castTime;
 freq = activation > 0 ? 1 / activation : 0;
 }
 total += perCast * freq;
 }
 const pr = proc[sk] || 0;
 if (pr > 0) total += perCast * as * pr;
 }
 return total;
 }

// Compare every other active skill for each equipped active-skill slot of one
 // hero.  The basic attack slot is fixed; active slots can be empty (-1).
 function skillAdvisor(psd, heroKey, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), rstats = runeContrib(psd);
 const hs = hsm[heroKey]; if (!hs) return null;
 const base = heroStats(hs, psd, rstats, stageLevel);
 const keys = (hs.equippedSKillKey || []).slice();
 const addAll = base.stats.AddAllSkillLevel || 0;
 const all = Object.keys(DB.skills).map(Number).filter(k => {
 const sk = DB.skills[String(k)]; return sk && sk.slot === 'SKILL' && Math.floor(k / 1000) === Math.floor(Number(heroKey) / 10);
 });
 const activeIdx = [];
 for (let i = 1; i < keys.length; i++) activeIdx.push(i);
 const slots = activeIdx.map(index => {
 const curKey = Number(keys[index]) > 0 ? Number(keys[index]) : null;
 const curSkill = curKey ? (DB.skills[String(curKey)] || {}) : {};
 const usedElse = new Set(activeIdx.filter(j => j !== index).map(j => Number(keys[j])).filter(k => k > 0));
 const cands = all.filter(k => k !== curKey && !usedElse.has(k)).map(k => {
 const ns = { ...hs, equippedSKillKey: keys.map((v, j) => j === index ? k : v) };
 const h = heroStats(ns, psd, rstats, stageLevel);
 const sk = DB.skills[String(k)] || {};
 return { key: k, level: skillLevelOf(hs, psd, k, addAll), act: sk.act, cd: sk.cd, delivery: sk.delivery, dmgType: sk.dmgType, utility: !skillIsDamage(k), dps: h.dps, ehp: h.ehp, skillDps: h.skillDpsEst, dDps: h.dps - base.dps, dEhp: h.ehp - base.ehp, dPower: h.power - base.power };
 });
 return {
 index,
 current: curKey ? { key: curKey, level: skillLevelOf(hs, psd, curKey, addAll), act: curSkill.act, cd: curSkill.cd, delivery: curSkill.delivery, dmgType: curSkill.dmgType, utility: !skillIsDamage(curKey), dps: base.dps, ehp: base.ehp, skillDps: base.skillDpsEst } : null,
 candidates: cands,
 };
 });
 return { heroKey, base: { dps: base.dps, ehp: base.ehp, power: base.power, skillDps: base.skillDpsEst }, slots };
 }

 function autoBreakdown(s, b, procMult) {
 const cc = critChance(s), cm = critMult(s), critF = 1 - cc + cc * cm;
 const elemKey = ELEM_KEY[b.element] || 'PhysicalDamagePercent';
 const delKey = INC_KEY[b.delivery] || 'IncreaseMeleeDamage';
 const pm = procMult == null ? 1 : Math.max(0, 1 - procMult);
 return {
 attackDamage: s.AttackDamage || 0, attacksPerSecond: atkPerSec(s),
 critChance: cc, critDamage: cm, critFactor: critF,
 element: b.element, elementStat: elemKey, elementPercent: s[elemKey] || 0,
 delivery: b.delivery, deliveryStat: delKey, deliveryPercent: s[delKey] || 0,
 multiplier: dmgMult(s, b.delivery, b.element), replacement: pm,
 total: dpsOf(s, b.delivery, b.element) * pm,
 };
 }
 function effDpsOf(heroSave, psd, s, uniqueEffects) {
 const fx = uniqueEffects || uniqueEffectsForLoadout(heroSave, psd);
 const b = basicAttackOf(heroSave.heroKey, fx);
 return dpsOf(s, b.delivery, b.element) * (1 - uniqueProcTotal(fx)) + skillDpsEst(heroSave, psd, s, fx) * (PARAMS.SKILL_SCALE || 1);
 }
 function effPower(heroSave, psd, s, sl, dmg, uniqueEffects) { return Math.sqrt(Math.max(0, effDpsOf(heroSave, psd, s, uniqueEffects)) * Math.max(0, ehp(s, sl, dmg))); }

 function heroStats(heroSave, psd, runeStats, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const dmg = refDamage(psd);
 const uniqueMods = uniqueModsForLoadout(heroSave, psd);
 const fx = uniqueEffectsForLoadout(heroSave, psd);
 const b = basicAttackOf(heroSave.heroKey, fx);
 const c = collect(heroSave, psd, runeStats || runeContrib(psd));
 const s = aggregate(c);
 const delivered = deliveryOf(heroSave.heroKey);

 const proc = uniqueProcTotal(fx);
 const autoDps = dpsOf(s, b.delivery, b.element) * (1 - proc);
 const skillDps = skillDpsEst(heroSave, psd, s, fx) * (PARAMS.SKILL_SCALE || 1);
 const effDps = autoDps + skillDps;
 const eHp = ehp(s, stageLevel, dmg);
 return { heroKey: heroSave.heroKey, cls: (DB.heroes[heroSave.heroKey]||{}).cls, level: heroSave.HeroLevel,
 stats: s, dps: effDps, autoDps, skillDpsEst: skillDps,
 ehp: eHp, power: Math.sqrt(Math.max(0, effDps) * Math.max(0, eHp)),
 delivery: b.delivery, skillDelivery: delivered, auto: autoBreakdown(s, b, proc), uniqueEffects: fx, uniqueMods: uniqueMods, contrib: c, stageLevel };
 }

 function powerDelta(heroSave, psd, slot, newGearKey, runeStats, stageLevel, newItem) {
 stageLevel = stageLevel || refStageLevel(psd);
 const dmg = refDamage(psd);
 runeStats = runeStats || runeContrib(psd);
 const base = heroStats(heroSave, psd, runeStats, stageLevel);
 const ism = itemSaveMap(psd);
 const oldUid = (heroSave.equippedItemIds || [])[slot];
 const oldKey = oldUid ? (ism[oldUid] || {}).ItemKey : null;

 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [mt, arr] of Object.entries(mods)) c[st][mt] = arr.slice(); }
 const rm = (st, mt, v) => { if (c[st] && c[st][mt]) { const i = c[st][mt].indexOf(v); if (i >= 0) c[st][mt].splice(i, 1); } };
 const oldItem = oldUid ? ism[oldUid] : null;
 if (oldKey) for (const [st, mt, v] of itemStatLines(oldItem, oldKey)) rm(st, mt, v);
 if (newGearKey) for (const [st, mt, v] of itemStatLines(newItem, newGearKey)) { (c[st] = c[st]||{})[mt] = (c[st][mt]||[]); c[st][mt].push(v); }
 const s2 = aggregate(c);
 const nextFx = uniqueEffectsForLoadout(heroSave, psd, { slot: slot, itemSave: newItem || null, itemKey: newGearKey || null });
 const next = { dps: effDpsOf(heroSave, psd, s2, nextFx), ehp: ehp(s2, stageLevel, dmg), power: effPower(heroSave, psd, s2, stageLevel, dmg, nextFx) };
 return { base: { dps: base.dps, ehp: base.ehp, power: base.power },
 next, dPower: next.power - base.power, dDps: next.dps - base.dps, dEhp: next.ehp - base.ehp,
 dPowerPct: base.power ? (next.power - base.power) / base.power * 100 : null,
 dDpsPct: base.dps ? (next.dps - base.dps) / base.dps * 100 : null,
 dEhpPct: base.ehp ? (next.ehp - base.ehp) / base.ehp * 100 : null };
 }

 const cumXP = (() => { const cum = [0]; for (let i = 0; i < DB.levels.length; i++) cum.push(cum[i] + (DB.levels[i]||0)); return cum; })();
 function expToNext(level, heroExp) { const inc = DB.levels[level-1] || 0; return Math.max(0, inc - (heroExp||0)); }
 function partyExp(psd) { const hsm = heroSaveMap(psd); let t = 0; for (const k of party(psd)) { const h = hsm[k]; if (h) t += (cumXP[(h.HeroLevel||1)-1]||0) + (h.HeroExp||0); } return t; }
 function aggVal(psd, type, sub) { const a = (psd.aggregateSaveDatas||[]).find(x => x.Type === type && x.SubKey === sub); return a ? a.Value : null; }
 // aggregateSaveDatas Type 13 is StageClear (per-stage SubKey) and Type 14 is
 // StageFail.  Type 15 is PlayTime (minutes) — using it as a clear counter was
 // the bug that produced impossible PB estimates.  Type 13 is the durable
 // per-stage clear counter.
 function stageClearCount(psd, key) {
 const a = (psd.aggregateSaveDatas || []).find(x => Number(x.Type) === 13 && (x.Content == null || Number(x.Content) === 0) && String(x.SubKey) === String(key));
 return a ? Number(a.Value) || 0 : 0;
 }
 function totalClears(psd) {
 let t = 0; for (const x of psd.aggregateSaveDatas || []) if (Number(x.Type) === 13 && (x.Content == null || Number(x.Content) === 0)) t += Number(x.Value) || 0;
 return t;
 }
 function plagueInfo(key) {
 const s = DB.stages[String(key)]; if (!s || s.type !== 'PLAGUE') return null;
 const intensity = Number(s.no); const diff = s.diff;
 if (!diff || !(intensity >= 1 && intensity <= 20)) return null;
 return { intensity, diff };
 }
 // The game unlocks Plague intensities from StageClear / StageFail counters and
 // the current stage (same rule as tbhindex's stage-map code).  Normal stages
 // are still driven by maxCompletedStage.
 function unlockedPlagueKeys(psd) {
 const max = { NIGHTMARE: 0, HELL: 0, TORMENT: 0 };
 for (const a of psd.aggregateSaveDatas || []) {
 if (a.Content != null && Number(a.Content) !== 0) continue;
 const p = plagueInfo(a.SubKey); if (!p) continue;
 if (Number(a.Type) === 13 && Number(a.Value) > 0) max[p.diff] = Math.max(max[p.diff], p.intensity);
 else if (Number(a.Type) === 14) max[p.diff] = Math.max(max[p.diff], p.intensity - 1);
 }
 const cur = plagueInfo((psd.commonSaveData || {}).currentStageKey); if (cur) max[cur.diff] = Math.max(max[cur.diff], cur.intensity - 1);
 const set = new Set();
 for (const [key, st] of Object.entries(DB.stages)) if (st.type === 'PLAGUE' && st.no <= max[st.diff]) set.add(Number(key));
 return set;
 }
 function stageUnlockedAny(psd, key) {
 const s = DB.stages[String(key)]; if (!s) return false;
 if (s.type === 'PLAGUE') return unlockedPlagueKeys(psd).has(Number(key));
 if (s.type === 'NORMAL') return stageUnlocked(key, psd.commonSaveData.maxCompletedStage);
 return false;
 }
 function levelInfo(heroSave, eps) {
 const L = heroSave.HeroLevel || 1, cap = 100, maxed = L >= cap;
 const need = maxed ? 0 : expToNext(L, heroSave.HeroExp || 0);
 const incr = DB.levels[L-1] || 0;
 return { heroKey: heroSave.heroKey, level: L, cap, heroExp: heroSave.HeroExp || 0,
 expToNext: Math.round(need), pct: maxed ? 1 : (incr ? Math.min(1, (heroSave.HeroExp||0) / incr) : 1),
 ap: heroSave.AbilityPoint || 0, etaSec: (maxed || !(eps > 0)) ? null : need / eps };
 }

 const stageLevelOf = key => (DB.stages[key] || {}).lvl;
 function stageUnlocked(key, maxCompleted) {
 const ord = DB.stageOrder, iMax = ord.indexOf(Number(maxCompleted));
 const iS = ord.indexOf(Number(key));
 if (iS < 0) return false;
 return iMax < 0 ? true : iS <= iMax + 1;
 }
 function clearTime(s, D) { return (s.totalHP / Math.max(1, D)) + PARAMS.T_WAVE * s.waves + PARAMS.T_FIXED; }
 // EXP falloff when over-leveled for a stage: logistic curve centered 8 levels above the
 // stage, slope 2/3 per level. Both values were hand-fit to observed sustained EXP rates
 // (see the 2026-06 EXP-rate validation); clamped to [0.01, 1].
 function fitFactor(partyLevel, stageLvl) {
 return Math.min(1, Math.max(0.01, 1 / (1 + Math.exp((partyLevel - stageLvl - 8) * (2 / 3)))));
 }
 function projectLevel(startLevel, startExp, expPerSec, stageLvl, hours) {
 if (!(expPerSec > 0)) return startLevel;
 const f0 = fitFactor(startLevel, stageLvl) || 1e-6;
 let L = startLevel, eil = startExp || 0, t = 0; const cap = hours * 3600;
 while (t < cap) {
 const rate = expPerSec * fitFactor(L, stageLvl) / f0;
 if (!(rate > 0)) break;
 const inc = DB.levels[L - 1]; if (!inc) break;
 const tl = (inc - eil) / rate;
 if (t + tl <= cap) { t += tl; L++; eil = 0; if (L > 200) break; }
 else { eil += rate * (cap - t); t = cap; }
 }
 return L + (DB.levels[L - 1] ? eil / DB.levels[L - 1] : 0);
 }
 function farmBonuses(psd) {
 const rc = runeContrib(psd);
 return { goldMult: 1 + (rc.IncreaseGoldAmount || 0) / PARAMS.PERCENT_DIVISOR,
 expMult: 1 + (rc.IncreaseExpAmount || 0) / PARAMS.PERCENT_DIVISOR };
 }
 function fitClearModel(samples) {
 const pts = (samples || []).filter(s => s && s.clearSec > 0 && s.hp > 0 && s.waves > 0);
 if (pts.length < 2) return null;
 let Sww = 0, Swh = 0, Shh = 0, Swy = 0, Shy = 0;
 for (const s of pts) { const w = s.waves, h = s.hp, y = s.clearSec - PARAMS.T_FIXED; Sww += w*w; Swh += w*h; Shh += h*h; Swy += w*y; Shy += h*y; }
 const det = Sww * Shh - Swh * Swh;
 if (Math.abs(det) > 1e-9) {
 const tWave = (Swy * Shh - Shy * Swh) / det, invD = (Sww * Shy - Swh * Swy) / det;
 if (invD > 1e-12 && tWave >= 0) return { tWave, D: 1 / invD, n: pts.length };
 }
 if (Shh > 1e-9) { const invD0 = Shy / Shh; if (invD0 > 1e-12) return { tWave: 0, D: 1 / invD0, n: pts.length }; }
 return null;
 }
 function stageRates(s, t, goldMult, expMult, fit) {
 fit = fit == null ? 1 : fit;
 return { clearTime: t, fit, goldPerSec: s.gold * (goldMult || 1) / t, expPerSec: s.exp * fit * (expMult || 1) / t };
 }

 function bestFarm(psd, D, opts) {
 opts = opts || {};
 const stat = farmBonuses(psd);
 const partyLevel = maxPartyLevel(psd);
 const partySize = Math.max(1, party(psd).length);
 const maxC = psd.commonSaveData.maxCompletedStage, curKey = String(psd.commonSaveData.currentStageKey);
 const ord = DB.stageOrder;
 const idxOf = k => ord.indexOf(Number(k));
 let idxMax = idxOf(maxC) - 1;
 if (idxMax < 0) idxMax = idxOf(curKey);
 const curStage = DB.stages[curKey];

 let Dcal = Math.max(1, D), tWave = PARAMS.T_WAVE, calibrated = false, calSource = 'model';
 let goldMult = stat.goldMult, expMult = stat.expMult;
 const mgps = opts.measuredGoldPerSec, meps = opts.measuredExpPerSec, mcs = opts.measuredClearSec;
 const fitM = fitClearModel(opts.clearSamples);
 const ovh = w => tWave * w + PARAMS.T_FIXED;
 if (fitM) {
 tWave = fitM.tWave; Dcal = fitM.D; calibrated = true; calSource = 'fit';
 } else if (mcs && curStage && curStage.totalHP > 0 && mcs > ovh(curStage.waves)) {
 Dcal = curStage.totalHP / Math.max(0.5, mcs - ovh(curStage.waves)); calibrated = true; calSource = 'clears';
 } else if (mgps && mgps > 0 && curStage && curStage.gold > 0) {
 const mct = (curStage.gold * goldMult) / mgps;
 Dcal = curStage.totalHP / Math.max(0.1, mct - ovh(curStage.waves)); calibrated = true; calSource = 'rate';
 }
 const dutyMul = (calSource === 'fit' || calSource === 'clears') ? 1 / PARAMS.CLEAR_DUTY : 1;
 const ct = s => (PARAMS.T_FIXED + tWave * s.waves + s.totalHP / Dcal) * dutyMul;
 if (calibrated && curStage) {
 const cc = ct(curStage);
 if (mgps > 0 && curStage.gold > 0) goldMult = (mgps * cc) / curStage.gold;
 if (meps > 0 && curStage.exp > 0) { const cf = Math.max(0.01, fitFactor(partyLevel, curStage.lvl)); expMult = (meps / partySize * cc) / (curStage.exp * cf); }
 }
 const rows = [];
 const plagueSet = unlockedPlagueKeys(psd);
 const DIFF_ORDER = { NORMAL: 0, NIGHTMARE: 1, HELL: 2, TORMENT: 3 };
 for (const [key, s] of Object.entries(DB.stages)) {
 // Act-boss gates, events, dungeons and guild bosses are not repeatable
 // farm targets.  Unlocked Plaguelands stages are now first-class farm rows.
 if (s.type !== 'NORMAL' && s.type !== 'PLAGUE') continue;
 const isPlague = s.type === 'PLAGUE';
 let iS, unlocked, cleared;
 if (isPlague) {
 unlocked = plagueSet.has(Number(key)); if (!unlocked) continue;
 iS = 10000 + (DIFF_ORDER[s.diff] || 0) * 100 + Number(s.no || 0);
 cleared = true;
 } else {
 const i0 = idxOf(key);
 unlocked = i0 >= 0 && (idxMax < 0 || i0 <= idxMax + 1); if (!unlocked) continue;
 iS = i0;
 cleared = idxMax < 0 || i0 <= idxMax;
 }
 const fit = fitFactor(partyLevel, s.lvl);
 const r = stageRates(s, ct(s), goldMult, expMult, fit);
 rows.push({ key, label: s.label, lvl: s.lvl, diff: s.diff, type: s.type, idx: iS, gold: s.gold, exp: s.exp,
 goldPerSec: r.goldPerSec, expPerSec: r.expPerSec, clearTime: r.clearTime, fit: r.fit,
 goldPerHour: r.goldPerSec * 3600, expPerHour: r.expPerSec * 3600,
 expDensity: s.totalHP ? s.exp / s.totalHP : 0, goldDensity: s.totalHP ? s.gold / s.totalHP : 0,
 totalHP: s.totalHP, waves: s.waves, cleared });
 }
 rows.sort((a, b) => a.idx - b.idx);
 const current = rows.find(r => r.key === curKey) || null;
 // Farming options now include unlocked Plaguelands, but "push / unlock"
 // progression stays on the normal campaign ladder so an unlocked-but-tough
 // plague tier never becomes the recommended next campaign clear.
 const normalRows = rows.filter(r => r.type === 'NORMAL');
 const frontier = normalRows.length ? normalRows[normalRows.length - 1] : null;
 const push = (frontier && (idxMax < 0 || frontier.idx > idxMax)) ? frontier : null;

 const minLvl = current ? current.lvl : 0;
 const farmable = rows.filter(r => (r.cleared && r.lvl >= minLvl) || (current && r.key === current.key));
 const pool = farmable.length ? farmable : rows;
 const bestGold = pool.slice().sort((a, b) => b.goldPerSec - a.goldPerSec)[0] || null;
 const bestExp = pool.slice().sort((a, b) => b.expPerSec - a.expPerSec)[0] || null;
 const recommend = bestGold;
 const onBest = !!(current && recommend && recommend.key === current.key);
 const stagesMeasured = fitM ? fitM.n : (calSource === 'clears' ? 1 : 0);
 return { current, recommend, frontier, push, onBest, calibrated, calSource, Dcal, tWave, partyLevel, stagesMeasured,
 goldBonusPct: Math.round((goldMult - 1) * 100), expBonusPct: Math.round((expMult - 1) * 100),
 goldOptimal: bestGold, expOptimal: bestExp, bestGold, bestExp, all: rows };
 }

 function offlineBonuses(psd) {
 let g_ = 0, e_ = 0;
 const rs = Object.fromEntries((psd.RuneSaveData||[]).map(r => [r.RuneKey, r.Level]));
 const sum = (keys, st) => { let v = 0; for (const k of keys) { const lv = rs[k]||0; const rd = DB.runes[k]; if (!lv||!rd) continue; const rl = DB.runeLevels[rd.ldk]; for (let L=1;L<=lv;L++){ const row=rl&&rl[L]; if(row&&row.st===st) v+=row.v||0; } } return v; };
 g_ = sum(OFFLINE_GOLD_RUNES, 'OfflineRewardGoldPercent');
 e_ = sum(OFFLINE_EXP_RUNES, 'OfflineRewardExpPercent');
 return { goldBonus: g_/100, expBonus: e_/100 };
 }
 const offlineUnlocked = psd => ((psd.RuneSaveData||[]).find(r => r.RuneKey === OFFLINE_UNLOCK_RUNE)||{}).Level > 0;
 function idleInfo(psd, elapsedSec) {
 const sl = stageLevelOf(String(psd.commonSaveData.currentStageKey));
 const row = DB.offlineRewards[sl];
 const cap = PARAMS.OFFLINE_CAP_SECONDS;
 if (!row || !offlineUnlocked(psd)) return { unlocked: offlineUnlocked(psd), stageLevel: sl, cap, fullGold: 0, fullExp: 0 };
 const { goldBonus, expBonus } = offlineBonuses(psd);
 const fullGold = Math.round(row.gold * row.kills * (1 + goldBonus));
 const fullExp = Math.round(row.exp * row.kills * (1 + expBonus));
 const frac = elapsedSec != null ? Math.min(1, Math.max(0, elapsedSec) / cap) : null;
 return {
 unlocked: true, stageLevel: sl, cap, capHours: cap/3600, goldBonus, expBonus,
 fullGold, fullExp, goldPerSec: fullGold / cap, expPerSec: fullExp / cap,
 accruedGold: frac != null ? Math.round(fullGold * frac) : null,
 accruedExp: frac != null ? Math.round(fullExp * frac) : null,
 frac, secsToCap: frac != null ? Math.max(0, cap - Math.min(cap, elapsedSec)) : null,
 };
 }
 function bestParkStage(psd, D) {
 const f = bestFarm(psd, D);
 let best = null;
 for (const r of (f.all || [])) { const row = DB.offlineRewards[r.lvl]; if (!row) continue; const fg = row.gold*row.kills; if (!best || fg > best.fullGold) best = { key: r.key, label: r.label, lvl: r.lvl, fullGold: fg, fullExp: row.exp*row.kills }; }
 return best;
 }

 const runeParent = (() => { const p = {}; for (const [from, to] of DB.runeTree.edges) p[to] = from; return p; })();
 const runeReq = key => { const r = DB.runes[key]; return (r && r.prevReq != null) ? r.prevReq : 1; };
 function ownedRuneLevels(psd) { const m = {}; for (const r of psd.RuneSaveData||[]) m[r.RuneKey] = r.Level||0; return m; }
 function runeUnlocked(key, owned) {
 if ((DB.runeTree.starts||[]).includes(Number(key)) || runeParent[key] == null) return true;
 const par = runeParent[key];
 return (owned[par]||0) >= runeReq(key);
 }

 function runePartyPowerDelta(psd, statType, value, stageLevel) {
 if (!RUNE_MAP[statType] || !value) return 0;
 stageLevel = stageLevel || refStageLevel(psd);
 const [stat, mt] = RUNE_MAP[statType];
 const rstats = runeContrib(psd), hsm = heroSaveMap(psd);
 let d = 0;
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 const base = heroStats(hs, psd, rstats, stageLevel);
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[stat] = c[stat]||{})[mt] = (c[stat][mt]||[]); c[stat][mt].push(value);
 d += effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd)) - base.power;
 }
 return d;
 }
 function runePlan(psd, goldPerSec, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const owned = ownedRuneLevels(psd), have = gold(psd);
 const afThreshold = have * PARAMS.ALMOST_FREE_FRACTION;
 const cands = [];
 for (const [key, rd] of Object.entries(DB.runes)) {
 const lv = owned[key] || 0;
 if (lv >= rd.max) continue;
 const isNew = lv === 0;
 if (isNew && !runeUnlocked(key, owned)) continue;
 const rl = DB.runeLevels[rd.ldk]; const row = rl && rl[lv + 1]; if (!row) continue;
 const isCombat = !!RUNE_MAP[row.st];
 const dPower = isCombat ? runePartyPowerDelta(psd, row.st, row.v, stageLevel) : 0;
 cands.push({ key: Number(key), name: rd.name, level: lv, nextLevel: lv + 1, max: rd.max,
 cost: row.cost, st: row.st, value: row.v, isNew, isCombat, dPower,
 affordable: row.cost <= have, almostFree: row.cost <= afThreshold,
 farmSeconds: (goldPerSec && goldPerSec > 0) ? row.cost / goldPerSec : null,
 valuePerGold: isCombat && dPower > 0 ? dPower / row.cost : null });
 }
 const almostFree = cands.filter(c => c.almostFree).sort((a, b) => a.cost - b.cost);
 const combat = cands.filter(c => c.isCombat).sort((a, b) => (b.valuePerGold||0) - (a.valuePerGold||0) || a.cost - b.cost);
 const pathTo = (target) => {
 const steps = []; let cur = Number(target); const chain = [];
 while (cur != null) { chain.unshift(cur); cur = runeParent[cur]; }
 let total = 0;
 for (let i = 0; i < chain.length; i++) {
 const k = chain[i], rd = DB.runes[k], rl = DB.runeLevels[rd.ldk];
 const haveLv = owned[k] || 0;
 const needLv = (i === chain.length - 1) ? Math.max(haveLv, 1) : Math.max(haveLv, runeReq(chain[i+1]));
 for (let L = haveLv + 1; L <= needLv; L++) { const row = rl[L]; if (row) { total += row.cost; steps.push({ key: k, level: L, cost: row.cost, st: row.st, value: row.v, name: rd.name }); } }
 }
 return { target: Number(target), totalCost: total, steps };
 };

 let firstDpsPath = null;
 for (const [key, rd] of Object.entries(DB.runes)) {
 const rl = DB.runeLevels[rd.ldk]; const row1 = rl && rl['1'];
 if (!row1 || row1.st !== 'AllHeroAttackDamagePercent') continue;
 if ((owned[key] || 0) >= 1) continue;
 const p = pathTo(Number(key));
 if (p.totalCost > 0 && (!firstDpsPath || p.totalCost < firstDpsPath.totalCost)) firstDpsPath = p;
 }
 return { almostFree, combat, all: cands, afThreshold, gold: have, goldPerSec: goldPerSec || null,
 firstDpsPath, pathTo };
 }

 function runeTreeStatus(psd, goldPerSec, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const owned = ownedRuneLevels(psd), have = gold(psd);
 const af = have * PARAMS.ALMOST_FREE_FRACTION;
 const plan = runePlan(psd, goldPerSec, stageLevel);
 const dpsPath = new Set(plan.firstDpsPath ? plan.firstDpsPath.steps.map(s => s.key) : []);
 const nodes = {};
 for (const [key, pos] of Object.entries(DB.runeNodes)) {
 const rd = DB.runes[key];
 const base = { x: pos.x, y: pos.y, cat: pos.cat, level: owned[key] || 0 };
 if (!rd) { nodes[key] = Object.assign(base, { status: 'available', max: 1 }); continue; }
 const lv = owned[key] || 0, maxL = rd.max, rl = DB.runeLevels[rd.ldk];
 const nextRow = (lv < maxL && rl) ? rl[lv + 1] : null;
 const unlockable = lv > 0 || runeUnlocked(key, owned);
 const isCombat = nextRow && !!RUNE_MAP[nextRow.st];
 const dPower = isCombat ? runePartyPowerDelta(psd, nextRow.st, nextRow.v, stageLevel) : 0;
 let status;
 if (maxL > 0 && lv >= maxL) status = 'maxed';
 else if (lv > 0) status = 'owned';
 else if (!unlockable) status = 'locked';
 else if (nextRow && nextRow.cost >= PARAMS.SKIP_COST && nextRow.cost > have) status = 'skip';
 else if (dpsPath.has(Number(key)) || (isCombat && dPower > 0)) status = 'recommended';
 else if (nextRow && nextRow.cost <= af) status = 'almostfree';
 else status = 'available';
 nodes[key] = Object.assign(base, {
 status, max: maxL, name: rd.name,
 cost: nextRow ? nextRow.cost : null, st: nextRow ? nextRow.st : (rl && rl['1'] ? rl['1'].st : null),
 value: nextRow ? nextRow.v : null, dPower, affordable: nextRow ? nextRow.cost <= have : false,
 onDpsPath: dpsPath.has(Number(key)),
 important: !!(isCombat && /AttackDamage|AttackSpeed/.test(nextRow.st || '')),
 farmSeconds: nextRow && goldPerSec > 0 ? nextRow.cost / goldPerSec : null,
 });
 }
 return { nodes, bounds: DB.runeBounds, edges: DB.runeTree.edges, firstDpsPath: plan.firstDpsPath };
 }

 function decodeItem(itemKey, itemSave) {
 const idb = DB.items[itemKey] || {};
 return { itemKey, gearType: idb.gt, grade: idb.grade, level: idb.lvl, lines: itemStatLines(itemSave, itemKey) };
 }
 function slotGearType(heroKey, slot) {
 const h = DB.heroes[heroKey] || {};
 if (slot === 0) return h.mainW; if (slot === 1) return h.subW;
 return PARAMS.SLOT_TYPES[slot];
 }
 // Cross-character verdicts for an item that is equipped on another hero.
 // ownerDps/ownerEhp are the positive losses if it were removed; hereDps/
 // hereEhp are the signed gains over the selected hero's current item.
 // Priest priority only applies when the move is a real upgrade for the
 // Priest; it must never override "this would be a downgrade on the Priest".
 function gearTransferVerdicts(ownerDps, ownerEhp, hereDps, hereEhp, ownerKey, selectedKey) {
 const dpsVerdict = hereDps > ownerDps + 1 ? 'here' : (hereDps < ownerDps - 1 ? 'owner' : 'same');
 const ownerPriest = (DB.heroes[String(ownerKey)] || {}).cls === 'Priest';
 const selPriest = (DB.heroes[String(selectedKey)] || {}).cls === 'Priest';
 let ehpVerdict, ehpPriority = false;
 if (selPriest && !ownerPriest) {
 if (hereEhp > 1) { ehpVerdict = 'here'; ehpPriority = true; }
 else ehpVerdict = hereEhp > ownerEhp + 1 ? 'here' : (hereEhp < ownerEhp - 1 ? 'owner' : 'same');
 } else if (ownerPriest && !selPriest) {
 if (ownerEhp > 1) { ehpVerdict = 'owner'; ehpPriority = true; }
 else ehpVerdict = hereEhp > ownerEhp + 1 ? 'here' : (hereEhp < ownerEhp - 1 ? 'owner' : 'same');
 } else {
 ehpVerdict = hereEhp > ownerEhp + 1 ? 'here' : (hereEhp < ownerEhp - 1 ? 'owner' : 'same');
 }
 return { dpsVerdict, ehpVerdict, ehpPriority };
 }
 function gearAdvisor(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd);

 const equippedUids = new Set();
 for (const hk of party(psd)) for (const u of (hsm[hk]||{}).equippedItemIds||[]) if (u) equippedUids.add(u);
 const ownerByUid = new Map();
 for (const hk of Object.keys(hsm)) { const eh = hsm[hk] || {}; for (let s = 0; s < (eh.equippedItemIds || []).length; s++) { const u = eh.equippedItemIds[s]; if (u) ownerByUid.set(String(u), { heroKey: Number(hk), slot: s }); } }
 const result = []; const upgrades = [];
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 for (let slot = 0; slot < 10; slot++) {
 const gt = slotGearType(hk, slot); if (!gt) continue;
 const curUid = (hs.equippedItemIds||[])[slot] || 0;
 const curKey = curUid ? (ism[curUid]||{}).ItemKey : null;

 const cands = [];
 for (const it of psd.itemSaveDatas||[]) {
 const idb = DB.items[it.ItemKey]; if (!idb || idb.gt !== gt) continue;
 cands.push(it);
 }

 const destRole = (DB.heroes[String(hk)] || {}).cls === 'Priest' ? 'ehp' : 'dps';
 let best = { uid: curUid, key: curKey, item: null, dPower: 0 };
 let upgrade = null;
 for (const ci of cands) {
 if (ci.UniqueId === curUid) continue;
 const d = powerDelta(hs, psd, slot, ci.ItemKey, rstats, stageLevel, ci);
 if (!equippedUids.has(ci.UniqueId) && d.dPower > best.dPower + 1e-6) best = { uid: ci.UniqueId, key: ci.ItemKey, item: ci, dPower: d.dPower, detail: d };
 const own = ownerByUid.get(String(ci.UniqueId));
 let worth = false, tv = null, ownerDps = 0, ownerEhp = 0;
 if (own && own.heroKey !== hk) {
 const ohs = ism[String(ci.UniqueId)] ? hsm[own.heroKey] : null;
 if (ohs) {
 const od = powerDelta(ohs, psd, own.slot, null, rstats, stageLevel);
 ownerDps = -od.dDps; ownerEhp = -od.dEhp;
 tv = gearTransferVerdicts(ownerDps, ownerEhp, d.dDps, d.dEhp, own.heroKey, hk);
 const roleVerdict = destRole === 'ehp' ? tv.ehpVerdict : tv.dpsVerdict;
 worth = roleVerdict === 'here';
 if (worth && destRole === 'dps' && (DB.heroes[String(own.heroKey)] || {}).cls === 'Priest' && tv.ehpVerdict === 'owner') worth = false;
 }
 } else if (!own) {
 worth = (destRole === 'ehp' ? d.dEhp : d.dDps) > 1;
 }
 if (worth) {
 const roleMetric = destRole === 'ehp' ? d.dEhp : d.dDps;
 if (!upgrade || roleMetric > upgrade.roleMetric) upgrade = { uid: ci.UniqueId, key: ci.ItemKey, item: ci, dDps: d.dDps, dEhp: d.dEhp, dPower: d.dPower, roleMetric, destRole, ownerKey: own ? own.heroKey : null, ownerDps, ownerEhp, tv };
 }
 }
 const curItem = curUid ? ism[curUid] : null;
 result.push({
 heroKey: hk, slot, gearType: gt,
 current: curKey ? decodeItem(curKey, curItem) : null,
 best: best.uid && best.uid !== curUid ? Object.assign(decodeItem(best.key, best.item), { dPower: best.dPower }) : null,
 empty: !curKey,
 worth: !!(best.uid && best.uid !== curUid && best.dPower > 0),
 upgrade,
 });
 if (upgrade) upgrades.push(Object.assign({ heroKey: hk, slot, gearType: gt }, upgrade));
 }
 }

 const emptyJewelry = result.filter(r => r.empty && ['AMULET','EARING','RING','BRACER'].includes(r.gearType));
 const swaps = result.filter(r => r.worth);
 return { slots: result, swaps, upgrades, emptyJewelry };
 }

 function apAdvisor(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), rstats = runeContrib(psd);
 const out = [];
 for (const hk of Object.keys(DB.heroes).map(Number)) {
 const hs = hsm[hk]; if (!hs || !(hs.AbilityPoint > 0)) continue;
 const allocated = hs.AllocatedHeroAbilityPoint || 0;
 const attrLevels = {}; for (const a of psd.attributeSaveDatas || []) attrLevels[a.Key] = a.Level;
 const base = heroStats(hs, psd, rstats, stageLevel);
 let best = null;
 for (const [ak, node] of Object.entries(DB.attributes)) {
 if (node.hero !== hk || node.atype !== 'PASSIVESKILL') continue;
 if ((attrLevels[ak] || 0) >= node.max) continue;
 if (allocated < (DB.attributeGroups[node.grp] || 0)) continue;
 const p = DB.passives[node.val]; if (!p) continue;
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[p.st] = c[p.st] || {})[p.mt] = (c[p.st][p.mt] || []); c[p.st][p.mt].push(p.v);
 const dP = effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd)) - base.power;
 if (!best || dP > best.dPower) best = { attrKey: Number(ak), stat: p.st, mod: p.mt, value: p.v, dPower: dP };
 }
 out.push({ heroKey: hk, ap: hs.AbilityPoint, best });
 }
 return out;
 }

 // ── affix / decoration / engraving / inscription slots ────────────────────
 // Materials live in engine/materialfx.js (TBH_MATFX), loaded separately so the
 // research tab can use the same catalogue.  These helpers map the save's
 // MaterialKey rows back onto its type and grade-slot budget.
 let MATFX_CACHE = null;
 function materialFxList() {
 if (MATFX_CACHE) return MATFX_CACHE;
 let list = (typeof g !== 'undefined' && g.TBH_MATFX) || null;
 if (!list && typeof require === 'function') { try { list = require('./materialfx.js'); } catch (e) {} }
 if (list && list.length) MATFX_CACHE = list;
 return list || [];
 }
 const AFFIX_WEAPON = new Set(['SWORD','SHIELD','BOW','ARROW','STAFF','ORB','SCEPTER','TOME','CROSSBOW','BOLT','AXE','HATCHET']);
 const AFFIX_ARMOR = new Set(['HELMET','ARMOR','GLOVES','BOOTS']);
 const AFFIX_TYPES = ['Decoration','Engraving','Inscription'];
 const AFFIX_RAW_PCT = new Set(['FireResistance', 'ColdResistance', 'LightningResistance', 'ChaosResistance', 'AllElementalResistance',
 'MaxFireResistance', 'MaxColdResistance', 'MaxLightningResistance', 'MaxChaosResistance']);
 function affixRawValue(stat, parsed) {
 if (!parsed) return 0;
 if (!parsed.pct) return parsed.avg;
 return AFFIX_RAW_PCT.has(stat) ? parsed.avg : parsed.avg * 10;
 }
 function affixStatKey(name) {
 return name === 'Critical Chance Multiplier' ? 'CriticalChance' : String(name).replace(/\bHP\b/g, 'Hp').replace(/\s+/g, '');
 }
 function itemAffixCategory(idb) {
 if (!idb || !idb.gt) return 'Accessory';
 if (AFFIX_WEAPON.has(idb.gt)) return 'Weapon';
 if (AFFIX_ARMOR.has(idb.gt)) return 'Armor';
 return 'Accessory';
 }
 function enchantEntryLine(e) {
 if (!e) return null;
 const stNum = Number(e.StatType), val = Number(e.Value);
 if (stNum > 0 && Number.isFinite(val)) {
 const st = DB.statTypes && DB.statTypes[String(stNum)];
 if (st) return [st, ['FLAT', 'ADDITIVE', 'MULTIPLICATIVE'][Number(e.ModType) || 0] || 'FLAT', val];
 } else if (e.StatModKey) {
 const sm = DB.statMods[`${e.StatModKey}:${e.Tier}`];
 if (sm) return [sm.st, sm.mt, Number(e.Value) || 0];
 }
 return null;
 }
 // Only the live affixes count.  EnchantData keeps historical rolls and the
 // *AppliedTotalCount fields are lifetime counters, not current slot usage.
 // EnchantCount[3] is the current per-type count; cap to the grade's slot
 // budget and to the entries that still have a real stat.
 function activeEnchantEntries(itemSave, idb, fxByKey) {
 if (!itemSave) return [];
 const eb = idb || DB.items[String(itemSave.ItemKey)]; if (!eb) return [];
 const gs = DB.gradeSlots[eb.grade];
 const budget = { Decoration: (gs && gs.deco) || 0, Engraving: (gs && gs.engr) || 0, Inscription: (gs && gs.inscr) || 0 };
 let byKey = fxByKey;
 if (!byKey) { byKey = {}; for (const m of materialFxList()) byKey[String(m.key)] = m; }
 const ec = Array.isArray(itemSave.EnchantCount) ? itemSave.EnchantCount : null;
 const idx = { Decoration: 0, Engraving: 1, Inscription: 2 };
 const lim = {};
 for (const t of AFFIX_TYPES) {
 const b = budget[t] || 0;
 const cur = ec ? Math.max(0, Number(ec[idx[t]]) || 0) : b;
 lim[t] = Math.min(b, cur);
 }
 const used = { Decoration: 0, Engraving: 0, Inscription: 0 };
 const out = [];
 const ench = itemSave.EnchantData || [];
 for (let ei = 0; ei < ench.length; ei++) {
 const e = ench[ei]; if (!e || !e.MaterialKey) continue;
 const m = byKey[String(e.MaterialKey)]; if (!m || !m.type || used[m.type] == null) continue;
 const line = enchantEntryLine(e); if (!line) continue;
 if (used[m.type] >= lim[m.type]) continue;
 used[m.type]++;
 out.push({ entry: e, line: line, type: m.type, material: m, index: ei });
 }
 return out;
 }
 function itemAffixSlots(it, idb, fxByKey) {
 const gs = idb && DB.gradeSlots[idb.grade];
 const budget = { Decoration: (gs && gs.deco) || 0, Engraving: (gs && gs.engr) || 0, Inscription: (gs && gs.inscr) || 0 };
 const used = { Decoration: 0, Engraving: 0, Inscription: 0 };
 const usedByType = { Decoration: [], Engraving: [], Inscription: [] };
 const usedList = [];
 for (const a of activeEnchantEntries(it, idb, fxByKey)) {
 used[a.type]++;
 const e = a.entry;
 const target = { index: a.index, type: a.type, stat: a.line[0], mod: a.line[1], value: a.line[2], tier: e.Tier,
 materialKey: String(e.MaterialKey), materialName: a.material.name, materialNames: a.material.names || null, line: a.line };
 usedByType[a.type].push(target); usedList.push(target);
 }
 const open = {}; let total = 0;
 for (const t of AFFIX_TYPES) { open[t] = Math.max(0, budget[t] - used[t]); total += open[t]; }
 return { budget, used, usedByType, usedList, open, total, category: itemAffixCategory(idb) };
 }
 function affixSuggestions(psd, adv, stageLevel) {
 const fx = materialFxList(); if (!fx.length) return [];
 const byKey = {}; for (const m of fx) byKey[String(m.key)] = m;
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd);
 const out = [];
 for (const h of adv.perHero) {
 const hs = hsm[h.heroKey]; if (!hs) continue;
 const base = heroStats(hs, psd, rstats, stageLevel);
 const openCats = new Set();
 for (const item of h.items || []) for (const t of AFFIX_TYPES) if (item.open[t] > 0) openCats.add(item.category);
 const openType = t => (h.openByType && h.openByType[t]) || 0;
 const typeRows = [];
 for (const t of AFFIX_TYPES) {
 if (!openType(t)) continue;
 const candidates = new Map();
 for (const m of fx) {
 if (m.type !== t) continue;
 for (const gr of m.grants || []) {
 if (gr.slot !== 'All slots' && !openCats.has(gr.slot)) continue;
 const key = affixStatKey(gr.stat); if (!key || candidates.has(key)) continue;
 const rep = DB.affixRep[key]; if (!rep) continue;
 candidates.set(key, { key, value: rep.value, mod: rep.mod, materials: [] });
 }
 }
 // attach material names for each candidate
 for (const c of candidates.values()) {
 for (const m of fx) {
 if (m.type !== t) continue;
 const gs = (m.grants || []).filter(gr => (gr.slot === 'All slots' || openCats.has(gr.slot)) && affixStatKey(gr.stat) === c.key);
 if (!gs.length) continue;
 c.materials.push({ key: String(m.key), name: m.name, names: m.names || null, tier: gs[0].tier, range: gs[0].value, grade: m.grade });
 }
 c.materials.sort((a, b) => String(b.tier).localeCompare(String(a.tier))).splice(4);
 }
 for (const c of candidates.values()) {
 const cc = {}; for (const [st, mods] of Object.entries(base.contrib)) { cc[st] = {}; for (const [mt, arr] of Object.entries(mods)) cc[st][mt] = arr.slice(); }
 (cc[c.key] = cc[c.key] || {})[c.mod] = (cc[c.key][c.mod] || []); cc[c.key][c.mod].push(c.value);
 const s2 = aggregate(cc);
 const dps = effDpsOf(hs, psd, s2), ehpv = ehp(s2, stageLevel, refDamage(psd));
 const power = Math.sqrt(Math.max(0, dps) * Math.max(0, ehpv));
 typeRows.push({ type: t, stat: c.key, value: c.value, mod: c.mod, materials: c.materials, dPower: power - base.power, dDps: dps - base.dps, dEhp: ehpv - base.ehp });
 }
 typeRows.sort((a, b) => b.dPower - a.dPower);
 }
 // take the top five per affix type, not a cross-type pile
 const byType = {};
 for (const r of typeRows) { (byType[r.type] = byType[r.type] || []).push(r); }
 for (const t in byType) byType[t] = byType[t].slice(0, 5);
 out.push({ heroKey: h.heroKey, openByType: h.openByType, items: h.items, suggestions: byType });
 }
 return out;
 }
 function ownedMaterialCounts(psd) {
 const counts = {};
 for (const it of psd.itemSaveDatas || []) {
 const idb = DB.items[String(it.ItemKey)];
 if (idb && idb.type === 'MATERIAL') counts[String(it.ItemKey)] = (counts[String(it.ItemKey)] || 0) + 1;
 }
 // Type 0 rows whose SubKey is itself an ItemKey are stack quantities (the
 // material catalogue lives in 1xxxxx-6xxxxx).  Only merge direct item-key
 // rows: the lower kill-count SubKeys must NOT be mapped into materials.
 for (const a of psd.aggregateSaveDatas || []) {
 const key = Number(a.SubKey);
 if (Number(a.Type) !== 0 || key < 110001 || key > 639999) continue;
 const idb = DB.items[String(key)]; if (!idb || idb.type !== 'MATERIAL') continue;
 const have = Number(a.Value) || 0; if (have > (counts[String(key)] || 0)) counts[String(key)] = have;
 }
 return counts;
 }
 function parseAffixRange(value) {
 const raw = String(value == null ? '' : value);
 const nums = raw.match(/-?\d+(?:\.\d+)?/g);
 if (!nums || !nums.length) return null;
 const min = Number(nums[0]), max = Number(nums[nums.length - 1]), avg = (min + max) / 2;
 if (!Number.isFinite(avg)) return null;
 const pct = /%/.test(raw);
 return { min, max, avg, pct, rawValue: pct ? avg * 10 : avg, raw };
 }
 function affixCandidates(psd, heroKey, slot, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd);
 const hs = hsm[heroKey]; if (!hs) return null;
 const uid = (hs.equippedItemIds || [])[slot]; const it = uid ? ism[uid] : null;
 const idb = it && DB.items[it.ItemKey]; if (!idb || !idb.gt) return null;
 const fx = materialFxList(); const byKey = {}; for (const m of fx) byKey[String(m.key)] = m;
 const slots = itemAffixSlots(it, idb, byKey);
 const owned = ownedMaterialCounts(psd);
 const base = heroStats(hs, psd, runeContrib(psd), stageLevel);
 const byType = { Decoration: [], Engraving: [], Inscription: [] };
 const replaceByType = { Decoration: [], Engraving: [], Inscription: [] };
 const all = [], replaceAll = [];
 const buildRows = (t, target, outAll, outByType) => {
 for (const m of fx) {
 if (m.type !== t) continue;
 for (const gr of m.grants || []) {
 if (gr.slot !== 'All slots' && gr.slot !== slots.category) continue;
 const stat = affixStatKey(gr.stat);
 const parsed = parseAffixRange(gr.value); if (!stat || !parsed) continue;
 const mod = parsed.pct ? 'ADDITIVE' : 'FLAT';
 const rawVal = affixRawValue(stat, parsed);
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [mt, arr] of Object.entries(mods)) c[st][mt] = arr.slice(); }
 if (target) {
 const [ts, tm, tv] = target.line;
 if (c[ts] && c[ts][tm]) { const i = c[ts][tm].indexOf(tv); if (i >= 0) c[ts][tm].splice(i, 1); }
 }
 (c[stat] = c[stat] || {})[mod] = (c[stat][mod] || []); c[stat][mod].push(rawVal);
 const s2 = aggregate(c);
 const dps = effDpsOf(hs, psd, s2), ehpv = ehp(s2, stageLevel, refDamage(psd));
 const power = Math.sqrt(Math.max(0, dps) * Math.max(0, ehpv));
 const row = {
 materialKey: String(m.key), materialName: m.name, materialNames: m.names || null,
 materialGrade: m.grade, materialTier: gr.tier || null, type: t,
 stat, mod, range: gr.value, min: parsed.min, max: parsed.max, avg: parsed.avg, value: rawVal,
 owned: owned[String(m.key)] || 0,
 dDps: dps - base.dps, dDpsPct: base.dps ? (dps - base.dps) / base.dps * 100 : 0,
 dEhp: ehpv - base.ehp, dEhpPct: base.ehp ? (ehpv - base.ehp) / base.ehp * 100 : 0,
 dPower: power - base.power, dPowerPct: base.power ? (power - base.power) / base.power * 100 : 0,
 target: target || null, replaces: target || null, mode: target ? 'replace' : 'empty',
 };
 outByType[t].push(row); outAll.push(row);
 }
 }
 };
 for (const t of AFFIX_TYPES) {
 if (slots.open[t]) buildRows(t, null, all, byType);
 for (const target of slots.usedByType[t] || []) buildRows(t, target, replaceAll, replaceByType);
 }
 return { heroKey, slot, itemKey: it.ItemKey, grade: idb.grade, level: idb.lvl, category: slots.category,
 budget: slots.budget, used: slots.used, open: slots.open, total: slots.total,
 usedByType: slots.usedByType, usedList: slots.usedList,
 byType, all, replaceByType, replaceAll,
 base: { dps: base.dps, ehp: base.ehp, power: base.power } };
 }

 // Lost items cannot have affixes changed. Instead: over every owned, non-Lost
 // item of the same slot, greedily apply the best owned affix material (add or
 // replace) for the selected metric, then report the best final build vs the
 // Lost item.
 const lostPlanCache = new WeakMap();
 function lostAffixPlan(psd, heroKey, slot, stageLevel, metric) {
 stageLevel = stageLevel || refStageLevel(psd);
 metric = metric === 'ehp' ? 'ehp' : 'dps';
 let lpc = lostPlanCache.get(psd); if (!lpc) { lpc = {}; lostPlanCache.set(psd, lpc); }
 const lpcKey = heroKey + ':' + slot + ':' + stageLevel + ':' + metric;
 if (lpc[lpcKey] !== undefined) return lpc[lpcKey];
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), owned = ownedMaterialCounts(psd), fx = materialFxList();
 const hs = hsm[heroKey]; if (!hs) return null;
 const curUid = (hs.equippedItemIds || [])[slot] || 0;
 const curIt = curUid ? ism[String(curUid)] : null; if (!curIt) return null;
 if (!isLostItem(curIt.ItemKey)) return null;
 const curIdb = DB.items[String(curIt.ItemKey)] || {};
 const currentAdv = affixCandidates(psd, heroKey, slot, stageLevel);
 const lostValue = metric === 'ehp' ? currentAdv.base.ehp : currentAdv.base.dps;
 const byKey = {}; for (const m of fx) byKey[String(m.key)] = m;
 const ownerByUid = new Map();
 for (const hk of Object.keys(hsm)) { const eh = hsm[hk] || {}; for (let si = 0; si < (eh.equippedItemIds || []).length; si++) { const u = eh.equippedItemIds[si]; if (u) ownerByUid.set(String(u), { heroKey: Number(hk), slot: si }); } }
 const statId = {}; for (const [id, name] of Object.entries(DB.statTypes || {})) statId[name] = Number(id);
 const typeIdx = { Decoration: 0, Engraving: 1, Inscription: 2 };
 const typeRecipe = { Decoration: 3, Engraving: 4, Inscription: 5 };
 const bases = (psd.itemSaveDatas || []).filter(it => {
 const b = DB.items[String(it.ItemKey)]; return b && b.gt === curIdb.gt && it.UniqueId !== curUid && !isLostItem(it.ItemKey) && !ownerByUid.has(String(it.UniqueId));
 });
 let best = null, checked = 0;
 for (const raw of bases) {
 const idb = DB.items[String(raw.ItemKey)] || {};
 const itemCopy = { ...raw, EnchantData: (raw.EnchantData || []).map(e => ({ ...e })), EnchantCount: Array.isArray(raw.EnchantCount) ? raw.EnchantCount.slice() : null };
 const baseItemSlots = itemAffixSlots(itemCopy, idb, byKey);
 if (!itemCopy.EnchantCount) itemCopy.EnchantCount = [baseItemSlots.used.Decoration, baseItemSlots.used.Engraving, baseItemSlots.used.Inscription];
 const baseItem = itemCopy;
 const basePsd = { ...psd,
 itemSaveDatas: (psd.itemSaveDatas || []).map(x => x.UniqueId === raw.UniqueId ? baseItem : x),
 heroSaveDatas: (psd.heroSaveDatas || []).map(h => h.heroKey === heroKey ? { ...h, equippedItemIds: (h.equippedItemIds || []).map((u, i) => i === slot ? baseItem.UniqueId : u) } : h),
 };
 let adv = affixCandidates(basePsd, heroKey, slot, stageLevel); if (!adv) continue;
 const remaining = { ...owned }; const changes = [];
 for (let step = 0; step < 8; step++) {
 const rows = [...(adv.all || []), ...(adv.replaceAll || [])];
 const cand = rows.filter(r => (remaining[r.materialKey] || 0) > 0 && (metric === 'ehp' ? r.dEhp : r.dDps) > 1e-6)
 .sort((a, b) => (metric === 'ehp' ? b.dEhp - a.dEhp : b.dDps - a.dDps))[0];
 if (!cand) break;
 const tier = Number(String(cand.materialTier || '').replace(/[^0-9]/g, '')) || 0;
 const ent = { StatType: statId[cand.stat] || 0, ModType: cand.mod === 'FLAT' ? 0 : cand.mod === 'ADDITIVE' ? 1 : 2, Value: cand.value, MaterialKey: Number(cand.materialKey), Tier: tier, RecipeType: typeRecipe[cand.type] || 0 };
 if (cand.mode === 'replace' && cand.target) {
 baseItem.EnchantData[cand.target.index] = { ...baseItem.EnchantData[cand.target.index], ...ent };
 changes.push({ ...cand, action: 'replace', target: cand.target });
 } else {
 baseItem.EnchantData.push(ent);
 baseItem.EnchantCount[typeIdx[cand.type]] = (baseItem.EnchantCount[typeIdx[cand.type]] || 0) + 1;
 changes.push({ ...cand, action: 'add', newIndex: baseItem.EnchantData.length - 1 });
 }
 remaining[cand.materialKey] = Math.max(0, (remaining[cand.materialKey] || 0) - 1);
 adv = affixCandidates(basePsd, heroKey, slot, stageLevel);
 }
 const final = adv.base;
 const sourceByIndex = {};
 for (const ch of changes) { if (ch.action === 'replace' && ch.target) sourceByIndex[ch.target.index] = 'replaced'; else if (ch.action === 'add') sourceByIndex[ch.newIndex] = 'added'; }
 const finalAffixes = (adv.usedList || []).map(a => ({ ...a, source: sourceByIndex[a.index] || 'kept' }));
 const val = metric === 'ehp' ? final.ehp : final.dps;
 const candBest = {
 uniqueId: raw.UniqueId, itemKey: raw.ItemKey, grade: idb.grade || null, level: idb.lvl != null ? idb.lvl : null,
 dps: final.dps, ehp: final.ehp, value: val, dDps: final.dps - currentAdv.base.dps, dEhp: final.ehp - currentAdv.base.ehp,
 finalAffixes, changes, metric,
 };
 if (!best || candBest.value > best.value) best = candBest;
 checked++;
 }
 const result = {
 lost: { uniqueId: curUid, itemKey: curIt.ItemKey, dps: currentAdv.base.dps, ehp: currentAdv.base.ehp, value: lostValue },
 metric, better: !!best && best.value > lostValue + 1e-6, best, checked,
 };
 lpc[lpcKey] = result;
 return result;
 }

 // Plan actual affix upgrades the player can perform right now.  An upgrade is
 // EHP for the Priest and DPS for everyone else.  Counts slots: open slots that
 // have at least one owned positive material, plus used slots that have an
 // owned positive replacement.  Both adding and replacing count.
 function affixUpgradePlan(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), owned = ownedMaterialCounts(psd);
 if (!Object.keys(owned).length) return { slots: 0, details: [] };
 const details = []; let slots = 0;
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 const role = (DB.heroes[String(hk)] || {}).cls === 'Priest' ? 'ehp' : 'dps';
 const metric = c => role === 'ehp' ? c.dEhp : c.dDps;
 for (let slot = 0; slot < 10; slot++) {
 const uid = (hs.equippedItemIds || [])[slot]; if (!uid || !ism[uid]) continue;
 const adv = affixCandidates(psd, hk, slot, stageLevel); if (!adv) continue;
 for (const t of AFFIX_TYPES) {
 if (!adv.open[t]) continue;
 const rows = (adv.byType[t] || []).filter(c => c.owned > 0 && metric(c) > 1);
 if (rows.length) {
 rows.sort((a, b) => metric(b) - metric(a));
 slots += adv.open[t];
 details.push({ heroKey: hk, slot, type: t, kind: 'open', role, count: adv.open[t], best: rows[0], metric: metric(rows[0]) });
 }
 }
 for (const target of adv.usedList || []) {
 const rows = (adv.replaceAll || []).filter(c => c.target && c.target.index === target.index && c.owned > 0 && metric(c) > 1);
 if (rows.length) {
 rows.sort((a, b) => metric(b) - metric(a));
 slots++;
 details.push({ heroKey: hk, slot, type: target.type, kind: 'replace', role, target, best: rows[0], metric: metric(rows[0]) });
 }
 }
 }
 }
 return { slots, details };
 }

 function affixAdvice(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const fx = materialFxList(); const byKey = {}; for (const m of fx) byKey[String(m.key)] = m;
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd);
 const perHero = [];
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 const openByType = { Decoration: 0, Engraving: 0, Inscription: 0 };
 const items = [];
 let total = 0;
 for (let si = 0; si < 10; si++) {
 const uid = (hs.equippedItemIds || [])[si]; if (!uid) continue;
 const it = ism[uid]; if (!it) continue;
 const idb = DB.items[it.ItemKey]; if (!idb || !idb.gt) continue;
 const sl = itemAffixSlots(it, idb, byKey);
 if (!sl.total) continue;
 for (const t of AFFIX_TYPES) openByType[t] += sl.open[t];
 total += sl.total;
 items.push({ slot: si, itemKey: it.ItemKey, grade: idb.grade, level: idb.lvl, category: sl.category, budget: sl.budget, used: sl.used, open: sl.open, total: sl.total });
 }
 if (items.length) perHero.push({ heroKey: hk, total, openByType, items });
 }
 const adv = { perHero, totalOpen: perHero.reduce((a, h) => a + h.total, 0) };
 adv.suggestions = affixSuggestions(psd, adv, stageLevel);
 return adv;
 }

 function enchantAdvisor(psd, stageLevel, affixFactor) {
 stageLevel = stageLevel || refStageLevel(psd);
 affixFactor = affixFactor || 0.25;
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd), comp = partyComp(psd);
 const roleStat = role => (role === 'tank' || role === 'bruiser' || role === 'support') ? 'MaxHp' : 'AttackDamage';
 const fx = materialFxList(), fxByKey = {}; for (const m of fx) fxByKey[String(m.key)] = m;
 const perHero = []; let totalOpen = 0;
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 let open = 0; const openByType = { Decoration: 0, Engraving: 0, Inscription: 0 }, items = [];
 for (let si = 0; si < 10; si++) {
 const uid = (hs.equippedItemIds || [])[si]; if (!uid) continue; const it = ism[uid]; if (!it) continue;
 const idb = DB.items[it.ItemKey]; if (!idb || !idb.gt) continue;
 const sl = itemAffixSlots(it, idb, fxByKey);
 if (!sl.total) continue;
 open += sl.total; totalOpen += sl.total;
 for (const t of AFFIX_TYPES) openByType[t] += sl.open[t];
 items.push({ slot: si, itemKey: it.ItemKey, grade: idb.grade, level: idb.lvl, category: sl.category, open: sl.open, total: sl.total });
 }
 const role = (comp.roles.find(r => r.heroKey === hk) || {}).role || 'dps';
 const stat = roleStat(role), aff = DB.affixRep[stat] || { value: 0, mod: 'FLAT' };
 const perSlot = Math.round(aff.value * affixFactor);
 const base = heroStats(hs, psd, rstats, stageLevel);
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[stat] = c[stat] || {})[aff.mod] = (c[stat][aff.mod] || []); for (let i = 0; i < open; i++) c[stat][aff.mod].push(perSlot);
 const estPower = effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd));
 perHero.push({ heroKey: hk, open, openByType, items, stat, mod: aff.mod, perSlot, basePower: base.power, estPower, dPower: estPower - base.power });
 }
 return { perHero, totalOpen, affixFactor };
 }

 function stageDanger(psd, heroes, D, stageKey) {
 const s = DB.stages[String(stageKey)], threat = (DB.stageThreat || {})[String(stageKey)];
 if (!s || !threat) return null;
 const partyEHP = heroes.reduce((a, h) => a + ehp(h.stats, s.lvl, threat.hit), 0);
 const incomingDps = threat.dps * Math.min(threat.perWave || 1, 4);
 const ct = clearTime(s, D);
 return { stageKey: String(stageKey), lvl: s.lvl, partyEHP, incomingDps, clearTime: ct,
 danger: (incomingDps * ct) / Math.max(1, partyEHP), elem: threat.elem };
 }

 function survival(psd, heroes, D, pushKey, refKey) {
 const push = stageDanger(psd, heroes, D, pushKey); if (!push) return null;
 const ref = refKey ? stageDanger(psd, heroes, D, refKey) : null;
 const readiness = (ref && ref.danger > 0) ? ref.danger / push.danger : (push.danger <= 1 ? 2 : 0.5);
 return Object.assign(push, {
 readiness, margin: readiness, refStage: ref ? ref.stageKey : null,
 rating: readiness >= 1 ? 'comfortable' : readiness >= 0.6 ? 'tight' : 'risky',
 survivable: readiness >= 0.8,
 });
 }

 const ROLE = { Knight: 'tank', Slayer: 'bruiser', Priest: 'support', Ranger: 'dps', Hunter: 'dps', Sorcerer: 'caster' };
 const tankiness = hk => { const h = DB.heroes[String(hk)] || {}; return (h.MaxHp || 0) + (h.Armor || 0) * 10; };
 function partyComp(psd) {
 const fielded = party(psd), solo = fielded.length <= 1;
 const inParty = new Set(fielded), hsm = heroSaveMap(psd);
 const roles = Object.keys(DB.heroes).map(k => Number(k)).map(hk => ({
 heroKey: hk, cls: DB.heroes[String(hk)].cls, role: ROLE[DB.heroes[String(hk)].cls] || 'dps',
 fielded: inParty.has(hk), tank: tankiness(hk), level: (hsm[hk] || {}).HeroLevel || 0,
 }));
 const hasFront = roles.some(r => r.fielded && (r.role === 'tank' || r.role === 'bruiser' || r.role === 'support'));
 const bench = roles.filter(r => !r.fielded && (r.role === 'tank' || r.role === 'bruiser')).sort((a, b) => b.tank - a.tank);
 return { roles, hasFront, solo, recommendTank: (!solo && !hasFront && bench[0]) ? bench[0].heroKey : null };
 }

 function xpForecast(psd, eps) {
 const hsm = heroSaveMap(psd);
 const xpTo = (L, prog, target) => { if (target <= L) return 0; let xp = (DB.levels[L-1] || 0) - prog; for (let l = L + 1; l < target; l++) xp += DB.levels[l-1] || 0; return Math.max(0, xp); };
 return party(psd).map(hk => { const hs = hsm[hk] || {}, L = hs.HeroLevel || 1, prog = hs.HeroExp || 0;
 return { heroKey: hk, level: L, targets: [20, 30, 50, 100].filter(t => t > L).map(t => { const xp = xpTo(L, prog, t); return { level: t, xp, etaSec: eps > 0 ? xp / eps : null }; }) }; });
 }

 function petAdvisor(psd) {
 const BAT_KEY = 1001;
 const unlockedSet = new Set((psd.PetSaveData || []).filter(p => p.IsUnlock).map(p => p.PetKey));
 const unlocked = [...unlockedSet];
 const arranged = (psd.commonSaveData || {}).ArrangedPetKey;
 const locked = Object.keys(DB.pets).map(Number).filter(k => !unlockedSet.has(k));
 const score = (pk, stType) => { const pet = DB.pets[String(pk)]; if (!pet) return 0; const s = (DB.petStats[String(pet.statKey)] || []).find(x => x.st === stType); return s ? s.v : 0; };
 const rank = stType => unlocked.map(pk => ({ petKey: pk, name: DB.pets[String(pk)] && DB.pets[String(pk)].name, value: score(pk, stType) })).filter(x => x.value > 0).sort((a, b) => b.value - a.value);
 const batUnlocked = unlockedSet.has(BAT_KEY);
 return { arranged, unlocked, locked, passive: true, batUnlocked,
 unlockNext: !batUnlocked ? BAT_KEY : (locked[0] || null), // Bat first, then the rest naturally
 bestGold: rank('IncreaseGoldAmount')[0] || null, bestExp: rank('IncreaseExpAmount')[0] || null, bestDrop: rank('DropChanceNormalChestPercent')[0] || null };
 }

 function alchemyValue(psd) {
 const equipped = new Set(); for (const h of psd.heroSaveDatas || []) for (const u of h.equippedItemIds || []) if (u) equipped.add(u);
 let sellGold = 0, cubeExp = 0, count = 0;
 for (const it of psd.itemSaveDatas || []) { if (equipped.has(it.UniqueId)) continue; const g = DB.itemSell[String(it.ItemKey)]; if (g != null) { sellGold += g; count++; } cubeExp += DB.itemCubeExp[String(it.ItemKey)] || 0; }
 return { looseItems: count, sellGold, cubeExp };
 }

 // The game's in-game "Records" tab is not persisted in the save.  The only
 // exact source is the combat log written to Player.log:
 //   [Combat] Cleared Stage 3-8. (191s)
 // Map its act-stage label into the difficulty of the player's current stage.
 function playerLogClearTimes(text, psd) {
 const cur = DB.stages[String((psd.commonSaveData || {}).currentStageKey)] || {};
 const diff = cur.diff || null;
 if (!diff) return [];
 const maps = {};
 for (const [key, st] of Object.entries(DB.stages)) {
 const d = st.diff; if (!maps[d]) maps[d] = {};
 maps[d][String(st.label).toLowerCase()] = Number(key);
 if (st.type === 'PLAGUE') {
 maps[d]['plaguelands ' + st.no] = Number(key);
 maps[d]['plague ' + st.no] = Number(key);
 }
 }
 const out = [];
 const re = /Cleared Stage\s+(.+?)\.\s*\((\d+(?:\.\d+)?)s\)/gi;
 let m; while ((m = re.exec(String(text || ''))) !== null) {
 let label = m[1].replace(/<[^>]+>/g, '').replace(/\u001b\[[0-9;]*m/g, '').trim();
 let useDiff = diff;
 const dm = label.match(/^(Normal|Nightmare|Hell|Torment)\s+/i);
 if (dm) { useDiff = dm[1].toUpperCase(); label = label.slice(dm[0].length); }
 label = label.replace(/\s*[·]\s*(Normal|Nightmare|Hell|Torment)\s*$/i, '').trim().toLowerCase();
 const key = useDiff && maps[useDiff] ? maps[useDiff][label] : null;
 if (key) out.push({ stageKey: key, sec: Number(m[2]), label: m[1].trim() });
 }
 return out;
 }
 function gearProgression(psd, frontierLvl) {
 const ism = itemSaveMap(psd), hsm = heroSaveMap(psd), items = [];
 for (const hk of party(psd)) for (let slot = 0; slot < 10; slot++) {
 const u = (hsm[hk] && hsm[hk].equippedItemIds || [])[slot]; if (!u) continue;
 const it = ism[u], idb = it && DB.items[it.ItemKey];
 if (idb && idb.lvl != null) items.push({ heroKey: hk, slot, level: idb.lvl });
 }
 const avg = items.length ? items.reduce((a, x) => a + x.level, 0) / items.length : 0;
 // Compare against the highest gear drop band reachable at the frontier, NOT
 // the stage level.  A stage level of 95/100 cannot drop level-100 gear; the
 // current tables top out at band 90.
 const band = frontierLvl ? bandOfLevel(frontierLvl) : null;
 const cap = band != null ? band : Math.max(0, ...Object.keys(DB.boxDrops || {}).map(Number));
 const below = items.filter(x => x.level < cap).sort((a, b) => a.level - b.level || a.heroKey - b.heroKey || a.slot - b.slot);
 return { avgItemLevel: Math.round(avg), maxGearLevel: cap, frontierLevel: frontierLvl || 0, gap: Math.max(0, cap - Math.round(avg)), cap, below,
 advice: below.length ? 'below_cap' : 'at_cap' };
 }

 // ── drop finder ────────────────────────────────────────────────────────────
 // Stages drop the monster box of their 5-level band; DB.boxDrops holds each band's
 // weighted item-group table and DB.dropGroups the gear items per group. An item's
 // chance = its groups' weight share of the box, split across each group's items.
 // Hero-conditioned (DLC) rows are counted for everyone — the skew is tiny and only
 // relative ranking matters here.
 const dropBandKeys = () => Object.keys(DB.boxDrops || {}).map(Number).sort((a, b) => a - b);
 function bandOfLevel(lvl) { let b = null; for (const x of dropBandKeys()) if (x <= lvl) b = x; return b; }
 function dropBands(itemKey) {
 const k = Number(itemKey), out = [];
 for (const band in DB.boxDrops || {}) {
 let total = 0, mine = 0;
 for (const [g, w] of DB.boxDrops[band]) { total += w; const its = DB.dropGroups[g] || []; if (its.indexOf(k) >= 0) mine += w / its.length; }
 if (mine > 0 && total > 0) out.push({ band: +band, chance: mine / total });
 }
 return out.sort((a, b) => a.band - b.band);
 }
 function dropStages(itemKey, psd) {
 const bands = {}; for (const b of dropBands(itemKey)) bands[b.band] = b.chance;
 const maxC = psd ? psd.commonSaveData.maxCompletedStage : null;
 const out = [];
 for (const [key, s] of Object.entries(DB.stages)) {
 const b = bandOfLevel(s.lvl);
 if (b == null || bands[b] == null) continue;
 if (s.type !== 'NORMAL' && s.type !== 'PLAGUE') continue;
 if (psd && !stageUnlockedAny(psd, key)) continue;
 out.push({ key: Number(key), lvl: s.lvl, label: s.label, diff: s.diff, type: s.type, chance: bands[b], unlocked: psd ? stageUnlockedAny(psd, key) : true });
 }
 return out.sort((a, b) => a.lvl - b.lvl);
 }
 // rank the player's reachable stages by how much of the wishlist drops there
 function favFarm(psd, favKeys) {
 const infos = (favKeys || []).map(k => { const m = {}; for (const b of dropBands(k)) m[b.band] = b.chance; return { key: Number(k), bands: m }; });
 const rows = [];
 for (const [key, s] of Object.entries(DB.stages)) {
 if (s.type !== 'NORMAL' && s.type !== 'PLAGUE') continue;
 if (!stageUnlockedAny(psd, key)) continue;
 const b = bandOfLevel(s.lvl); if (b == null) continue;
 const favs = infos.filter(f => f.bands[b]).map(f => ({ key: f.key, chance: f.bands[b] }));
 if (favs.length) rows.push({ key: Number(key), lvl: s.lvl, favs, score: favs.reduce((a, f) => a + f.chance, 0) });
 }
 rows.sort((a, b) => b.score - a.score || b.lvl - a.lvl);
 return rows;
 }

 // ── chest auto-open timers ───────────────────────────────────────────────
 // The game auto-opens one chest of each type every N seconds. The Unlock rune's
 // value IS that base cooldown (Normal 300s, Stage-boss 600s, Act-boss 60s) and is 0
 // when the player hasn't unlocked auto-open; the Reduce runes shave seconds off it.
 // Capacity = how many chests the player can stockpile before the backpack overflows
 // and new drops stop. All of it comes straight from the save's rune contributions.
 const CHEST_BASE = { normal: 300, boss: 600, act: 60 };
 function chestInfo(psd) {
 const rc = runeContrib(psd);
 const one = (kind, unlockKey, reduceKey, capKey) => {
 const unlockVal = rc[unlockKey] || 0, unlocked = unlockVal > 0;
 const base = unlockVal || CHEST_BASE[kind], reduce = rc[reduceKey] || 0;
 return { kind, unlocked, base, reduce, cooldown: Math.max(1, base - reduce), capacity: rc[capKey] || 0 };
 };
 return {
 normal: one('normal', 'UnlockAutoOpenNormalChest', 'ReduceAutoOpenNormalChestTime', 'MaxAmountNormalChest'),
 boss: one('boss', 'UnlockAutoOpenStageBossChest', 'ReduceAutoOpenStageBossChestTime', 'MaxAmountStageBossChest'),
 act: one('act', 'UnlockAutoOpenActBossChest', 'ReduceAutoOpenActBossChestTime', 'MaxAmountActBossChest'),
 };
 }

 // A save-driven chest planner. Three honest, save-grounded pieces:
 //  (1) the per-type AUTO-OPEN cooldown + stockpile capacity (from chestInfo / runes);
 //  (2) the FIELD-DROP cooldown — chests are server-limited to ~1 every 5 min, a single
 //      limit SHARED across all chest types (community-measured on Steam; the reduce-time
 //      runes only trim a few seconds). It is global, NOT per-stage — so rotating stages
 //      cannot earn more chests; stage choice is about loot quality, not chest count;
 //  (3) the best reachable stage to farm for chest loot — the wishlist farm (favFarm) when
 //      the player has starred gear, else the recommended farm — annotated with the player's
 //      real clear time and how many clears fit inside one drop window.
 // Fill-time is only estimated for a type with NO auto-open (it then piles up at the drop
 // cadence: capacity * dropCooldown). With auto-open faster than the drop cadence a stockpile
 // never fills; an auto-open SLOWER than drops (boss) only slowly stockpiles — flagged, not
 // given a false precise countdown, since the shared-cooldown interplay isn't verified.
 const CHEST_DROP_COOLDOWN = 300;
 function chestPlan(psd, opts) {
 opts = opts || {};
 const ci = chestInfo(psd), drop = CHEST_DROP_COOLDOWN;
 const types = ['normal', 'boss', 'act'].map(k => {
 const c = ci[k];
 const slowOpen = c.unlocked && c.cooldown > drop;
 const fillSec = (!c.unlocked && c.capacity > 0) ? c.capacity * drop : null;
 return { kind: k, unlocked: c.unlocked, cooldown: c.cooldown, base: c.base, reduce: c.reduce, capacity: c.capacity, slowOpen, fillSec };
 });
 let best = null, source = null;
 const favKeys = (opts.favKeys || []).map(Number).filter(Boolean);
 const farm = opts.farm || null;
 const byKey = {}; if (farm && farm.all) for (const r of farm.all) byKey[String(r.key)] = r;
 if (favKeys.length) {
 const ff = favFarm(psd, favKeys);
 if (ff.length) { const top = ff[0], row = byKey[String(top.key)], st = DB.stages[String(top.key)] || {};
 best = { key: top.key, lvl: top.lvl, label: (row && row.label) || st.label || null, clearTime: row ? row.clearTime : null, favCount: top.favs.length }; source = 'wishlist'; }
 }
 if (!best && farm) { const r = farm.recommend || farm.current || farm.frontier;
 if (r) { best = { key: r.key, lvl: r.lvl, label: r.label, clearTime: r.clearTime }; source = 'recommend'; } }
 if (best && best.clearTime > 0) best.clearsPerWindow = drop / best.clearTime;
 return { dropCooldown: drop, types, best, source };
 }

 // ── inventory / stash browser ────────────────────────────────────────────
 // Join every item instance (itemSaveDatas) with its slot (equipped on a hero, stash,
 // backpack, or the trading stash) and its template (DB.items → name/grade/level/type),
 // so the UI can reproduce the stash and filter it — something the game itself can't do.
 const GRADE_ORDER = { COMMON: 0, UNCOMMON: 1, RARE: 2, LEGENDARY: 3, IMMORTAL: 4, ARCANA: 5, BEYOND: 6, CELESTIAL: 7, DIVINE: 8, COSMIC: 9 };
 function inventory(psd) {
 const loc = {}, slotOf = {}, heroOf = {};
 for (const h of psd.heroSaveDatas || []) {
 const eq = h.equippedItemIds || [];
 for (let s = 0; s < eq.length; s++) { const u = eq[s]; if (u && u !== '0') { loc[String(u)] = 'equipped'; slotOf[String(u)] = s; heroOf[String(u)] = h.heroKey; } }
 }
 const mark = (rows, name) => { for (const r of rows || []) { const u = r.ItemUniqueId; if (u && u !== '0' && u !== 0 && !loc[String(u)]) { loc[String(u)] = name; slotOf[String(u)] = r.Index; } } };
 mark(psd.stashSaveDatas, 'stash'); mark(psd.inventorySaveDatas, 'inventory'); mark(psd.tradingStashSaveDatas, 'trading');
 // Relics live in relicEquipSaveData rather than a hero's equipment slots.
 // Mark them as equipped and keep them out of the loose/stash fallback.
 for (const slot of ((psd.relicEquipSaveData || {}).ReliquarySlots || [])) {
 if (!slot) continue;
 for (const u of [slot.ReliquaryUid, ...(slot.RelicUids || [])]) if (u && u !== '0' && u !== 0) {
 loc[String(u)] = 'equipped'; if (slotOf[String(u)] == null) slotOf[String(u)] = -1;
 }
 }
 const items = [];
 for (const it of psd.itemSaveDatas || []) {
 // some gear instances carry a 9-digit ItemKey = <6-digit template>*1000 + a 900 variant suffix the item DB doesn't list; fall back to the base template so name/grade/type/icon resolve instead of a bare "#<key>" with a broken icon.
   let key = it.ItemKey, idb = DB.items[String(key)];
   if (!idb) { const base = Math.floor(key / 1000); if (DB.items[String(base)]) { key = base; idb = DB.items[String(base)]; } }
   idb = idb || {};
   // Stage boxes are logged in itemSaveDatas when opened, but they are not
   // inventory; the game stores unopened chests separately in BoxData.
   if (idb.type === 'STAGEBOX') continue;
 const u = String(it.UniqueId);
 const enchants = Array.isArray(it.EnchantCount) ? it.EnchantCount.reduce((a, b) => a + (b || 0), 0) : 0;
 items.push({
 uid: u, key: key, name: idb.name || null, grade: idb.grade || null,
 gradeRank: GRADE_ORDER[idb.grade] != null ? GRADE_ORDER[idb.grade] : -1,
 level: idb.lvl != null ? idb.lvl : null, type: idb.type || null, gt: idb.gt || null,
 icon: idb.icon || null, loc: loc[u] || 'loose', slot: slotOf[u] != null ? slotOf[u] : null,
 hero: heroOf[u] != null ? heroOf[u] : null, enchants, blocked: !!it.IsBlocked, chaotic: !!it.IsChaotic,
 });
 }
 return items;
 }

 // the raw slot grid of a storage container (stash / backpack / trading), in Index order,
 // so the UI can reproduce the in-game layout: each slot is empty, locked, or holds an item.
 // (The grid's column count is NOT in the game data — only the slot Index is, which is exact.)
 const STORAGE_KEY = { stash: 'stashSaveDatas', inventory: 'inventorySaveDatas', trading: 'tradingStashSaveDatas' };
 function storageGrid(psd, which) {
 const rows = psd[STORAGE_KEY[which]] || [];
 return rows.slice().sort((a, b) => a.Index - b.Index).map(s => {
 const u = s.ItemUniqueId, has = u && u !== '0' && u !== 0;
 return { slot: s.Index, locked: !(s.IsUnLock || s.IsUnlock), uid: has ? String(u) : null };
 });
 }

 function runeROI(psd, goldPerSec, stageLevel) {
 const plan = runePlan(psd, goldPerSec, stageLevel);
 return plan.combat.filter(c => c.dPower > 0).map(c => ({ key: c.key, name: c.name, st: c.st, value: c.value, cost: c.cost, dPower: c.dPower, perGold: c.dPower / c.cost, affordable: c.affordable })).sort((a, b) => b.perGold - a.perGold);
 }

 function goldPlan(psd, goldPerSec, stageLevel) {
 const have = gold(psd), roi = runeROI(psd, goldPerSec, stageLevel);
 const cart = []; let spent = 0;
 for (const r of roi) { if (spent + r.cost <= have) { cart.push(r); spent += r.cost; } }
 return { gold: have, cart, totalCost: spent, totalPower: cart.reduce((a, c) => a + c.dPower, 0) };
 }

 function lastClearedKey(psd) {
 const cs = psd.commonSaveData || {}, ord = DB.stageOrder;
 const i = ord.indexOf(Number(cs.maxCompletedStage));
 if (i > 0) return String(ord[i - 1]);
 const ic = ord.indexOf(Number(cs.currentStageKey));
 return ic >= 0 ? String(ord[ic]) : null;
 }

 function goalPlan(psd, heroes, D, targetKey) {
 const s = DB.stages[String(targetKey)]; if (!s) return null;
 const refKey = lastClearedKey(psd);
 const sv = survival(psd, heroes, D, targetKey, DB.stages[refKey] ? refKey : targetKey);
 return { stage: String(targetKey), label: s.label, level: s.lvl, levelGap: Math.max(0, s.lvl - maxPartyLevel(psd)),
 readiness: sv ? sv.readiness : null, rating: sv ? sv.rating : null, needsMorePower: sv ? sv.readiness < 0.8 : false };
 }

 function synthesisPlan(psd) {
 const equipped = new Set(); for (const h of psd.heroSaveDatas || []) for (const u of h.equippedItemIds || []) if (u) equipped.add(u);
 const byGrade = {};
 for (const it of psd.itemSaveDatas || []) { if (equipped.has(it.UniqueId)) continue; const idb = DB.items[it.ItemKey]; if (!idb || !idb.gt) continue; byGrade[idb.grade] = (byGrade[idb.grade] || 0) + 1; }
 const out = [];
 for (const [grade, n] of Object.entries(byGrade)) { const r = DB.synthesis[grade]; if (r && n >= r.amount) out.push({ grade, have: n, need: r.amount, fuses: Math.floor(n / r.amount), nextGrade: DB.grades[DB.grades.indexOf(grade) + 1] }); }
 return out;
 }

 function forecast(psd, level, idle, goldPerSec) {
 return { nextLevel: level.map(l => ({ heroKey: l.heroKey, etaSec: l.etaSec })).filter(x => x.etaSec),
 idleCapSec: idle && idle.unlocked ? idle.cap : null, goldPerSec: goldPerSec || null,
 gold100kSec: goldPerSec > 0 ? Math.max(0, 100000 - gold(psd)) / goldPerSec : null };
 }

 function recommend(psd, opts) {
 opts = opts || {};
 const rstats = runeContrib(psd), hsm = heroSaveMap(psd);
 const refSL = refStageLevel(psd);
 const heroes = party(psd).map(hk => hsm[hk] ? heroStats(hsm[hk], psd, rstats, refSL) : null).filter(Boolean);
 const D = heroes.reduce((a, h) => a + h.dps, 0);
 const partySkillDps = heroes.reduce((a, h) => a + (h.skillDpsEst || 0), 0);
 const partyEHP = heroes.length ? Math.min(...heroes.map(h => h.ehp)) : 0;
 const farm = bestFarm(psd, D, { heroes, measuredGoldPerSec: opts.goldPerSec, measuredExpPerSec: opts.expPerSec, measuredClearSec: opts.clearSec, clearSamples: opts.clearSamples });
 const epsCur = farm.current ? farm.current.expPerSec : (farm.bestExp ? farm.bestExp.expPerSec : 0);
 const gpsCur = farm.current ? farm.current.goldPerSec : (farm.bestGold ? farm.bestGold.goldPerSec : 0);
 const level = party(psd).map(hk => levelInfo(hsm[hk], epsCur));
 const elapsed = opts.elapsedSec != null ? opts.elapsedSec
 : (psd.commonSaveData.lastSavedTime ? (Date.now()/1000 - ticksToUnix(psd.commonSaveData.lastSavedTime)) : null);
 const idle = idleInfo(psd, elapsed);
 idle.bestPark = bestParkStage(psd, D);

 const runes = runePlan(psd, opts.goldPerSec, refSL);
 const runeTree = runeTreeStatus(psd, opts.goldPerSec, refSL);
 const gear = gearAdvisor(psd, refSL);
 const pushKey = farm.push ? farm.push.key : (farm.frontier && farm.frontier.key);
 const refKey = lastClearedKey(psd);
 const surv = pushKey ? survival(psd, heroes, D, pushKey, DB.stages[refKey] ? refKey : null) : null;
 const comp = partyComp(psd);
 const enchant = enchantAdvisor(psd, refSL);
 const affixUpgrade = affixUpgradePlan(psd, refSL);
 const ap = apAdvisor(psd, refSL);
 const pets = petAdvisor(psd);
 const alchemy = alchemyValue(psd);
 const gearProg = gearProgression(psd, farm.frontier ? farm.frontier.lvl : refSL);
 const roi = runeROI(psd, opts.goldPerSec, refSL);
 const goldShop = goldPlan(psd, opts.goldPerSec, refSL);
 const goal = farm.push ? goalPlan(psd, heroes, D, farm.push.key) : null;
 const synth = synthesisPlan(psd);
 const xp = xpForecast(psd, epsCur);
 const fc = forecast(psd, level, idle, gpsCur);
 const carry = heroes.slice().sort((a, b) => b.dps - a.dps)[0] || null;
 const actions = buildActions({ farm, runes, gear, idle, heroes, carry, comp, enchant, affixUpgrade, pets, synth });
 return {
 meta: { party: party(psd), gold: gold(psd), maxPartyLevel: maxPartyLevel(psd),
 currentStage: String(psd.commonSaveData.currentStageKey),
 partyDPS: D, partySkillDps, partyEHP, carryHero: carry ? carry.heroKey : null,
 carryShare: carry && D ? carry.dps / D : null },
 heroes, farm, level, idle, runes, runeTree, gear, survival: surv, partyComp: comp, enchant, affixUpgrade, ap,
 pets, alchemy, gearProgression: gearProg, runeROI: roi, goldPlan: goldShop, goal, synthesis: synth, xpForecast: xp, forecast: fc,
 actions, coach: actions[0] || null,
 params: PARAMS,
 };
 }

 function buildActions(x) {
 const a = [];
 if (x.runes.almostFree.length) a.push({ k: 'rune_almostfree', n: x.runes.almostFree.length,
 items: x.runes.almostFree.slice(0, 4).map(r => r.key) });
 if (x.farm.recommend && x.farm.current && x.farm.recommend.key !== x.farm.current.key)
 a.push({ k: 'farm_switch', from: x.farm.current.key, to: x.farm.recommend.key });
 else if (x.farm.push) a.push({ k: 'farm_push', to: x.farm.push.key, lvl: x.farm.push.lvl });
 // Beginner hint for the fire wall: stages 3-6..3-9 (lvl 28-31) deal fire damage. Only
 // warn while the frontier is approaching or inside that band — a player who already
 // cleared past it obviously survived and the hint would just be noise.
 { const fr = x.farm || {}, reach = Math.max((fr.current && fr.current.lvl) || 0, (fr.frontier && fr.frontier.lvl) || 0);
 if (reach >= 26 && reach <= 31 && (x.heroes || []).length) { let front = null; for (const h of x.heroes) if (!front || (h.ehp || 0) > (front.ehp || 0)) front = h;
 const st = (front && front.stats) || {}, res = (st.FireResistance || 0) + (st.AllElementalResistance || 0);
 if (res < 30) a.push({ k: 'fire_protection', lvl: reach, res: Math.round(res), hero: front && front.heroKey }); } }
 if (x.runes.firstDpsPath) a.push({ k: 'rune_dps_path', target: x.runes.firstDpsPath.target, cost: x.runes.firstDpsPath.totalCost });
 if (x.comp && x.comp.recommendTank) a.push({ k: 'party_tank', hero: x.comp.recommendTank });
 if (x.affixUpgrade && x.affixUpgrade.slots > 0) a.push({ k: 'gear_enchant', n: x.affixUpgrade.slots });
 if (x.gear.upgrades && x.gear.upgrades.length) a.push({ k: 'gear_swap', n: x.gear.upgrades.length });
 if (x.synth && x.synth.length) a.push({ k: 'synthesis', grade: x.synth[0].grade, n: x.synth[0].fuses });
 return a;
 }

 function ticksToUnix(ticks) { return Number(ticks) / 1e7 - 62135596800; }

 const API = { DB, PARAMS, parseSave, recommend, heroStats, powerDelta, runePlan, runeTreeStatus, gearAdvisor,
 bestFarm, idleInfo, levelInfo, survival, stageDanger, partyComp, gearTransferVerdicts, enchantAdvisor, affixAdvice, affixCandidates, affixUpgradePlan, lostAffixPlan, isLostItem, skillAdvisor, skillIsDamage, ownedMaterialCounts, apAdvisor,
 xpForecast, petAdvisor, alchemyValue, gearProgression, runeROI, goldPlan, goalPlan, synthesisPlan, forecast,
 collect, aggregate, dps, ehp, power, mitigation,
 runeContrib, itemStatLines, uniqueModIdForGear, uniqueModText, uniqueModCoverage, uniqueModActiveForHero, uniqueModSkillLinked, uniqueModsForLoadout, uniqueEffectsForLoadout, relicStatLines, relicColorName, relicSocketColors, relicResonanceInfo, relicResonanceText, relicStatText, relicPoolStatText, relicBestReroll, relicStateFromSave, relicOwned, relicSlotModel, relicRelicFits, relicSwapReliquary, relicSwapRelic, relicContext, relicStatsForState, relicReliquaryChoices, relicRelicChoices, gold, party, heroSaveMap, gearStatLines, expToNext, partyExp, totalClears, stageClearCount, playerLogClearTimes, unlockedPlagueKeys, plagueInfo, cumXP, ticksToUnix, stageUnlocked,
 bestParkStage, refStageLevel, refDamage, projectLevel, fitFactor,
 bandOfLevel, dropBands, dropStages, favFarm, chestInfo, chestPlan, inventory, storageGrid,
 OFFLINE_RUNES: { gold: OFFLINE_GOLD_RUNES, exp: OFFLINE_EXP_RUNES, unlock: OFFLINE_UNLOCK_RUNE } };
 g.TBHEngine = API;
 if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
