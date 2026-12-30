#!/usr/bin/env node
/*
 * Refresh the bundled game data from tbhindex.com.
 *
 * tbhindex publishes the tables it reads out of the game files as hashed ES
 * modules.  The wiki mirror the project originally used stopped at 1.00.17;
 * this script resolves the current tbhindex bundles, merges them into the
 * schema engine/gamedata.js already uses, and regenerates the derived name /
 * material bundles and the images the UI needs.
 *
 * Run from the repository root:
 *   node engine/update_from_tbhindex.cjs
 *
 * The script keeps a local source cache under data/tbhindex/ (gitignored) so a
 * failed network request can be retried without refetching everything.  It
 * never uploads save data; this is a build-time refresh of public game tables.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'data', 'tbhindex');
const SITE = 'https://tbhindex.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) tbh-copilot-data-refresh';
const OLD = require('./gamedata.js');

// Locale keys used by tbhindex -> locale keys used by the app.
const LOCALE_MAP = {
  en: 'en-US', pt: 'pt-BR', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
  ja: 'ja-JP', ko: 'ko-KR', 'zh-TW': 'zh-Hant', zh: 'zh-Hans',
  ru: 'ru-RU', pl: 'pl-PL', tr: 'tr-TR', uk: 'uk-UA', id: 'id-ID',
  th: 'th-TH', vi: 'vi-VN',
};
const LOCALES = Object.values(LOCALE_MAP);

function log(...a) { console.log(...a); }
function extractBalanced(src, open) {
  if (src[open] !== '{') throw new Error('extractBalanced: not at an object');
  let depth = 0, inStr = null, esc = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error('extractBalanced: unterminated object');
}
function extractBalancedArray(src, open) {
  if (src[open] !== '[') throw new Error('extractBalancedArray: not at an array');
  let depth = 0, inStr = null, esc = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error('extractBalancedArray: unterminated array');
}
function evalObject(src, open, context) {
  return vm.runInNewContext('(' + extractBalanced(src, open) + ')', context || {});
}
function jsonPayloads(src) {
  return [...src.matchAll(/JSON\.parse\(`([\s\S]*?)`\)/g)].map(m => JSON.parse(m[1]));
}
function mapNames(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const app = LOCALE_MAP[k];
    if (app && v) out[app] = v;
  }
  if (!out['en-US'] && obj && obj.en) out['en-US'] = obj.en;
  return out;
}
function gradeFull(g) {
  return ({
    COM: 'COMMON', COMMON: 'COMMON', UNC: 'UNCOMMON', UNCOMMON: 'UNCOMMON',
    RAR: 'RARE', RARE: 'RARE', LEG: 'LEGENDARY', LEGENDARY: 'LEGENDARY',
    IMM: 'IMMORTAL', IMMORTAL: 'IMMORTAL', ARC: 'ARCANA', ARCANA: 'ARCANA',
    BEY: 'BEYOND', BEYOND: 'BEYOND', CEL: 'CELESTIAL', CELESTIAL: 'CELESTIAL',
    DIV: 'DIVINE', DIVINE: 'DIVINE', COS: 'COSMIC', COSMIC: 'COSMIC',
  })[String(g).toUpperCase()] || String(g).toUpperCase();
}
function gradeTitle(g) {
  return gradeFull(g).toLowerCase().replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase());
}

async function get(url, dest) {
  if (dest && fs.existsSync(dest) && fs.statSync(dest).size > 0) return fs.readFileSync(dest, 'utf8');
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, buf); }
  return buf.toString('utf8');
}
async function getBuffer(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return true;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  return true;
}

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  const home = await get(SITE + '/');
  const mainPath = home.match(/<script[^>]+src="([^"]*assets\/index-[^"]+\.js)"/)[1];
  const mainSrc = await get(SITE + mainPath);
  // tbhindex's rune page draws the real tree from this positions map and edge
  // list in the app bundle.  They are the authoritative 1.04.00 layout; the
  // node tables alone do not carry parent links.
  let runePositions = null, runeEdges = null;
  try {
    const pi = mainSrc.indexOf('{1:{x:');
    const ei = mainSrc.indexOf('[[1,10],[1,20],[10,11]');
    if (pi >= 0 && ei >= 0) {
      runePositions = vm.runInNewContext('(' + extractBalanced(mainSrc, pi) + ')', {});
      runeEdges = vm.runInNewContext('(' + extractBalancedArray(mainSrc, ei) + ')', {});
    }
  } catch (e) { log('exact rune tree unavailable:', e.message); }
  const runeLabelLocales = {};
  for (const m of mainSrc.matchAll(/\{en:`/g)) {
    try {
      const o = vm.runInNewContext('(' + extractBalanced(mainSrc, m.index) + ')', {});
      if (o && typeof o.en === 'string' && !runeLabelLocales[o.en]) runeLabelLocales[o.en] = o;
    } catch (e) { /* not a label object */ }
  }
  log('exact rune tree:', runePositions ? Object.keys(runePositions).length + ' nodes / ' + (runeEdges ? runeEdges.length : 0) + ' edges' : 'fallback inference',
      '| localized rune labels:', Object.keys(runeLabelLocales).length);
  function asset(prefix) {
    const skip = prefix === 'game-data' ? '(?!uniquemods-)' : '';
    const re = new RegExp('(?:/)?assets/' + prefix + '-' + skip + '([A-Za-z0-9_-]+)\\.js');
    const m = mainSrc.match(re);
    if (!m) throw new Error('asset not found: ' + prefix);
    return `/assets/${prefix}-${m[1]}.js`;
  }
  const names = [
    'game-data', 'tbhGear', 'tbhStages', 'tbhMonsters',
    'tbhNames', 'tbhRunes', 'tbhRuneCosts', 'tbhSkillTree', 'tbhPets',
    'tbhChestNames', 'heroStatCalc', 'gradeConstants',
    'useWikiBackTo', 'obtainSources', 'itemI18n', 'patchNotesData',
    'relicData', 'relicHelpers', 'relicResonanceData', 'game-data-uniquemods', 'builds',
  ];
  const files = {};
  for (const n of names) {
    const p = asset(n);
    files[n] = p;
    await get(SITE + p, path.join(CACHE, p.split('/').pop()));
  }
  log('resolved', names.length, 'tbhindex modules');

  const read = n => fs.readFileSync(path.join(CACHE, files[n].split('/').pop()), 'utf8');
  const latest = jsonPayloads(read('patchNotesData'))[0];
  const version = latest.version;
  log('latest tbhindex game data:', version, latest.date ? new Date(latest.date * 1000).toISOString().slice(0, 10) : '');
  if (version === '1.04.00') log('target is the current 1.4.0 data set');

  // ── raw tables ────────────────────────────────────────────────────────────
  const gd = jsonPayloads(read('game-data'));
  const itemsRaw = gd[0];
  const materialRaw = gd[1];
  const iconsRaw = gd[2];
  const tbhNames = jsonPayloads(read('tbhNames'))[0];
  const gearP = jsonPayloads(read('tbhGear'));
  const gearRaw = gearP[0], gearTypesRaw = gearP[1], statNamesRaw = gearP[2];
  const stageData = jsonPayloads(read('tbhStages'))[0];
  const monstersRaw = jsonPayloads(read('tbhMonsters'))[0];
  const petsRaw = jsonPayloads(read('tbhPets'))[0];
  const dropsRaw = jsonPayloads(read('useWikiBackTo'))[0];
  const obtainRaw = jsonPayloads(read('obtainSources'))[0];

  const runesSrc = read('tbhRunes');
  const runesObj = evalObject(runesSrc, runesSrc.indexOf('{', runesSrc.indexOf('var e=')));
  const costsSrc = read('tbhRuneCosts');
  const costsObj = evalObject(costsSrc, costsSrc.indexOf('{', costsSrc.indexOf('var e=')));
  const skillSrc = read('tbhSkillTree');
  const passStart = skillSrc.indexOf('{', skillSrc.indexOf('var e='));
  const passivesRaw = evalObject(skillSrc, passStart);
  const activeStart = skillSrc.indexOf('{', skillSrc.indexOf('t={', passStart));
  const activeRaw = evalObject(skillSrc, activeStart);
  const heroSrc = read('heroStatCalc');
  const heroBase = evalObject(heroSrc, heroSrc.indexOf('{', heroSrc.indexOf('s={101:{AttackDamage')));
  const statTypes = evalObject(heroSrc, heroSrc.indexOf('{', heroSrc.indexOf('a={1:')));
  const gradeSrc = read('gradeConstants');
  const gradeConst = evalObject(gradeSrc, gradeSrc.indexOf('{', gradeSrc.indexOf('x={Common:{inherentSlots')));

  // tbhindex's chest-name module merges its generic box map (n) into a full map (h).
  const chestSrc = read('tbhChestNames');
  const chestBase = evalObject(chestSrc, chestSrc.indexOf('{', chestSrc.indexOf('var n={')));
  const chestFullStart = chestSrc.indexOf('{', chestSrc.indexOf('h={...n,'));
  const chestNames = evalObject(chestSrc, chestFullStart, { n: chestBase });

  // Relics and Reliquaries are separate item types with their own table, names
  // and artwork.  They appear in itemSaveDatas (71xxxx-75xxxx / 79xxxx) and are
  // equipped through relicEquipSaveData, not through a hero's gear slots.
  const relicSrc = read('relicData');
  const reliquariesRaw = vm.runInNewContext('(' + extractBalancedArray(relicSrc, relicSrc.indexOf('[{key:790001,grade')) + ')', {});
  const relicsRaw = vm.runInNewContext('(' + extractBalancedArray(relicSrc, relicSrc.indexOf('[{key:710001,grade')) + ')', {});
  const relicNameObj = evalObject(relicSrc, relicSrc.indexOf('{', relicSrc.indexOf('m={names:')));
  const relicNames = relicNameObj.names || {};
  const relicHelperSrc = read('relicHelpers');
  const relicLocaleFiles = Object.fromEntries(
    [...relicHelperSrc.matchAll(/"\.\.\/\.\.\/i18n\/relics\/([^"]+)\.js":\(\)=>n\(\(\)=>import\(`\.\/([^`]+)`\)/g)]
      .map(m => [m[1], m[2]])
  );
  const relicLocalNames = { 'en-US': relicNames };
  const relicLocalRes = { 'en-US': relicNameObj.res || {} };
  const relicLocalStat = { 'en-US': relicNameObj.relicStat || {} };
  const relicLocalPool = { 'en-US': relicNameObj.poolStat || {} };
  for (const [loc, fn] of Object.entries(relicLocaleFiles)) {
    const app = LOCALE_MAP[loc];
    if (!app) continue;
    const src = await get(SITE + '/assets/' + fn, path.join(CACHE, fn));
    const first = src.indexOf('{');
    try {
      const obj = evalObject(src, first);
      relicLocalNames[app] = obj.names || {};
      if (obj.res) relicLocalRes[app] = obj.res;
      if (obj.relicStat) relicLocalStat[app] = obj.relicStat;
      if (obj.poolStat) relicLocalPool[app] = obj.poolStat;
    } catch (e) { log('relic locale parse failed:', loc, e.message); }
  }
  // Resonance conditions/effects plus the localised stat text used by the relic board.
  const relicResonanceRaw = vm.runInNewContext('(' + extractBalancedArray(relicSrc, relicSrc.indexOf('[{key:20101,need')) + ')', {});
  const relicColors = vm.runInNewContext('(' + extractBalancedArray(relicSrc, relicSrc.indexOf('[`Red`')) + ')', {});
  const relicValueUp = evalObject(relicSrc, relicSrc.indexOf('{', relicSrc.indexOf('s={20509')));
  const relicEffectSrc = read('relicResonanceData');
  const relicEffects = evalObject(relicEffectSrc, relicEffectSrc.indexOf('{'));
  const relicResonances = {};
  for (const r of relicResonanceRaw) {
    const id = String(r.key), e = relicEffects[id] || {};
    relicResonances[id] = { need: r.need, mod: r.mod, ...(e.fx ? { fx: e.fx } : {}), ...(e.p ? { p: e.p } : {}), ...(e.stat ? { stat: e.stat } : {}) };
  }
  const relicDataOut = {
    resonances: relicResonances, text: relicLocalRes, statText: relicLocalStat, poolStat: relicLocalPool,
    colors: relicColors, socketColors: relicColors.filter(c => c !== 'White'), valueUp: relicValueUp,
  };
  const relicDataFile = path.join(ROOT, 'engine', 'relicdata.js');
  fs.writeFileSync(relicDataFile, '// AUTO-GENERATED from tbhindex relicData/relicResonanceData — resonance conditions/effects, localised relic and reliquary stat text, socket colours.\n' +
    ';(function(root){\n  var DATA = ' + JSON.stringify(relicDataOut) + ';\n  root.TBH_RELIC_DATA = DATA;\n' +
    '  if (typeof module !== "undefined" && module.exports) module.exports = DATA;\n})(typeof globalThis !== "undefined" ? globalThis : this);\n');
  log('relic resonance:', Object.keys(relicResonances).length, '| stat text locales:', Object.keys(relicLocalStat).length,
      '| pool text locales:', Object.keys(relicLocalPool).length);
  log('relics/reliquaries:', relicsRaw.length + '/' + reliquariesRaw.length, '| names:', Object.keys(relicNames).length,
      '| locales:', Object.keys(relicLocalNames).length);

  // Localised item names.  The module lists exactly which hashed file belongs to
  // each locale, so we follow its own map instead of guessing filenames.
  const i18nSrc = read('itemI18n');
  const localeFiles = Object.fromEntries(
    [...i18nSrc.matchAll(/"\.\/items\/([^"]+)\.js":\(\)=>e\(\(\)=>import\(`\.\/([^`]+)`\)/g)]
      .map(m => [m[1], m[2]])
  );
  const localNames = { 'en-US': tbhNames };
  for (const [loc, fn] of Object.entries(localeFiles)) {
    const app = LOCALE_MAP[loc];
    if (!app) continue;
    const src = await get(SITE + '/assets/' + fn, path.join(CACHE, fn));
    localNames[app] = jsonPayloads(src)[0];
  }
  log('locale names:', Object.keys(localNames).join(', '));

  // ── helpers ───────────────────────────────────────────────────────────────
  const out = JSON.parse(JSON.stringify(OLD));
  out.version = { wiki: version, save: version };
  out.locales = LOCALES;

  // ── heroes ────────────────────────────────────────────────────────────────
  for (const [k, h] of Object.entries(out.heroes)) {
    const b = heroBase[k];
    if (!b) continue;
    for (const f of ['AttackDamage', 'AttackSpeed', 'CriticalChance', 'CriticalDamage', 'MaxHp', 'Armor', 'CooldownReduction', 'MovementSpeed']) {
      if (b[f] != null) h[f] = b[f];
    }
    if (b.CastSpeed != null) h.CastSpeed = b.CastSpeed / 10;
  }

  // ── gear + items ──────────────────────────────────────────────────────────
  out.gearTypes = {};
  for (const [k, v] of Object.entries(gearTypesRaw)) out.gearTypes[k] = {
    b1s: v.b1s, b1m: v.b1m, b2s: v.b2s, b2m: v.b2m,
  };
  out.gear = gearRaw;

  const itemNameSource = {};
  for (const [key, it] of Object.entries(itemsRaw)) {
    const isMaterial = it.tp === 'MATERIAL';
    const isGear = !isMaterial && !!it.t;
    const type = isMaterial ? 'MATERIAL' : (isGear ? 'GEAR' : undefined);
    if (!type) continue;
    const grade = gradeFull(it.g);
    let icon = null;
    const s = it.s || null;
    if (s) {
      if (isGear) icon = `/game/gear/${String(it.t).toLowerCase()}/${s}.webp`;
      else icon = `/game/items/materials/${s}.webp`;
    }
    // The baseline's PNG artwork is still current for the items it already had;
    // only newly added items use the new webp images.
    if (OLD.items[key] && OLD.items[key].icon && !OLD.items[key].icon.endsWith('.webp')) icon = OLD.items[key].icon;
    out.items[key] = {
      gt: isGear ? it.t : null,
      grade,
      lvl: it.l != null ? it.l : null,
      type,
      icon,
    };
    // Full localised names for non-gear display; gear names stay English because
      // they are also the Steam market hash.
    if (!isGear) {
      const nm = {};
      for (const loc of LOCALES) {
        const n = localNames[loc] && localNames[loc][key];
        if (n) nm[loc] = n;
      }
      if (Object.keys(nm).length) itemNameSource[key] = nm;
    }
  }

  // STAGEBOX entries are not in the item table any more, but saves and the drop
  // finder still refer to them.  Keep the old ones and add the current boxes
  // (normal, plague, dungeon, event) from the drop/chest tables.
  const oldBoxes = Object.entries(OLD.items).filter(([, v]) => v.type === 'STAGEBOX');
  for (const [key, v] of oldBoxes) {
    if (!out.items[key]) out.items[key] = { ...v };
    if (OLD.itemNames && OLD.itemNames[key]) itemNameSource[key] = OLD.itemNames[key];
  }
  for (const [key, box] of Object.entries(chestNames)) {
    if (out.items[key]) continue;
    out.items[key] = {
      gt: null,
      grade: gradeFull(box.grade),
      lvl: null,
      type: 'STAGEBOX',
      icon: oldBoxIcon(key),
    };
    const nm = { 'en-US': box.name };
    itemNameSource[key] = nm;
  }
  // Old boxes that the current game no longer lists keep their old artwork and
  // name only when the current tables stop referring to them.
  const dropBoxIds = new Set(Object.keys(dropsRaw));
  for (const key of dropBoxIds) {
    if (!out.items[key]) {
      out.items[key] = {
        gt: null, grade: gradeFull(chestNames[key] && chestNames[key].grade || 'COMMON'),
        lvl: null, type: 'STAGEBOX', icon: oldBoxIcon(key),
      };
      itemNameSource[key] = { 'en-US': (chestNames[key] && chestNames[key].name) || 'Box ' + key };
    }
  }

  // Relics / Reliquaries are inventory items too; tbhindex merges them into its
  // own item table with a dedicated RELIC type and /items/relics artwork.
  out.relics = {};
  out.reliquaries = {};
  out.statTypes = statTypes;
  for (const r of relicsRaw) {
    const key = String(r.key);
    out.items[key] = { gt: null, grade: gradeFull(r.grade), lvl: null, type: 'RELIC',
      icon: `/items/relics/${r.icon}.webp` };
    out.relics[key] = { grade: gradeFull(r.grade), color: r.color, icon: r.icon, stat: r.stat, extra: r.extra || null };
    const nm = {};
    for (const loc of LOCALES) { const n = relicLocalNames[loc] && relicLocalNames[loc][key]; if (n) nm[loc] = n; }
    if (!nm['en-US'] && relicNames[key]) nm['en-US'] = relicNames[key];
    if (Object.keys(nm).length) itemNameSource[key] = nm;
  }
  for (const r of reliquariesRaw) {
    const key = String(r.key);
    out.items[key] = { gt: null, grade: gradeFull(r.grade), lvl: null, type: 'RELIQUARY',
      icon: `/items/relics/${r.icon}.webp` };
    out.reliquaries[key] = {
      grade: gradeFull(r.grade), icon: r.icon, pool: r.pool, stats: r.stats,
      slots: r.slots, resonance: r.resonance,
    };
    const nm = {};
    for (const loc of LOCALES) { const n = relicLocalNames[loc] && relicLocalNames[loc][key]; if (n) nm[loc] = n; }
    if (!nm['en-US'] && relicNames[key]) nm['en-US'] = relicNames[key];
    if (Object.keys(nm).length) itemNameSource[key] = nm;
  }

  // Sell/cube values are not published by tbhindex.  The game's values are a
  // pure function of (gear type, level, grade), so reuse the baseline's bucket
  // for every newly added item.  Every new gear combination maps to an old one.
  const oldSellBucket = {};
  for (const [key, it] of Object.entries(OLD.items)) {
    if (it.type !== 'GEAR') continue;
    oldSellBucket[[it.lvl, it.grade, it.gt].join('|')] = {
      sell: OLD.itemSell[key], cube: OLD.itemCubeExp[key],
    };
  }
  out.itemSell = {}; out.itemCubeExp = {};
  for (const [key, it] of Object.entries(out.items)) {
    if (it.type !== 'GEAR') continue;
    const b = oldSellBucket[[it.lvl, it.grade, it.gt].join('|')];
    if (b && b.sell != null) {
      out.itemSell[key] = b.sell;
      out.itemCubeExp[key] = b.cube;
    }
  }

  // ── skills / passives / attributes ────────────────────────────────────────
  out.passives = {};
  for (const [k, p] of Object.entries(passivesRaw)) out.passives[k] = { st: p.statType, mt: p.modType, v: p.value };
  out.skills = out.skills || {};
  out.skillLevels = {};
  for (const [k, s] of Object.entries(activeRaw)) {
    const old = out.skills[k] || {};
    out.skills[k] = {
      act: s.activationType, cd: s.activationValue, lvlKey: k,
      delivery: s.delivery, base: old.base != null ? old.base : null,
      slot: 'SKILL', dmgType: s.damageType,
    };
    const lv = {};
    (s.levelValues || []).forEach((v, i) => { lv[String(i + 1)] = v; });
    out.skillLevels[k] = lv;
  }
  // Base attacks and monster skills are not in the active table; keep them.
  for (const [k, s] of Object.entries(OLD.skills)) {
    if (!out.skills[k]) out.skills[k] = s;
  }
  for (const [k, a] of Object.entries(out.attributes)) {
    if (a.atype === 'PASSIVESKILL' && out.passives[a.val] && passivesRaw[a.val]) {
      a.max = passivesRaw[a.val].maxLevel;
    } else if (a.atype === 'ACTIVESKILL' && activeRaw[a.val]) {
      a.max = activeRaw[a.val].maxLevel;
    }
  }
  out.attributeGroups = { ...OLD.attributeGroups };

  // ── runes ─────────────────────────────────────────────────────────────────
  const runeTree = { starts: (OLD.runeTree && OLD.runeTree.starts) || [1], edges: [] };
  const oldEdges = (OLD.runeTree && OLD.runeTree.edges) || [];
  const edgeSet = new Set();
  const addEdge = (a, b) => {
    const key = a + '>' + b;
    if (edgeSet.has(key) || String(a) === String(b)) return;
    if (!runesObj[a] || !runesObj[b]) return;
    edgeSet.add(key); runeTree.edges.push([Number(a), Number(b)]);
  };
  for (const [a, b] of oldEdges) addEdge(String(a), String(b));
  const oldParent = {};
  for (const [a, b] of oldEdges) oldParent[String(b)] = String(a);
  const inferParent = id => {
    if (oldParent[id]) return oldParent[id];
    // New trunk continuations in 1.02/1.4.
    const overrides = {
      '129': '128', '130': '129', '131': '130', '132': '131',
      '415': '414', '416': '415', '417': '416', '418': '417',
      '419': '418', '420': '419', '421': '420', '422': '421',
      '1162': '116', '1163': '116', '1164': '116', '1165': '116', '1166': '116', '1167': '116',
      '1211': '121', '1242': '124', '1271': '127', '1301': '130', '1302': '130',
      '1311': '131', '1322': '132',
      '2033': '203', '2034': '203', '2035': '203', '2036': '203', '2037': '203', '2038': '203',
      '3081': '308', '3101': '310', '3111': '311', '3131': '313', '3141': '314',
      '4171': '417', '4172': '417', '4211': '421',
      '11621': '1162', '11622': '1162', '11623': '1162', '11624': '1162', '11629': '1162',
      '11631': '1163', '11632': '1163', '11633': '1163',
      '11641': '1164', '11642': '1164', '11643': '1164', '11644': '1164', '11649': '1164',
      '11651': '1165', '11652': '1165', '11653': '1165',
      '11661': '1166', '11662': '1166', '11663': '1166', '11664': '1166',
      '11671': '1167', '11672': '1167', '11673': '1167',
      '1906001': '1906', '1906002': '1906', '1906003': '1906',
    };
    if (overrides[id]) return overrides[id];
    // Longest existing numeric prefix that is a real node (e.g. 1211 -> 121).
    for (let n = id.length - 1; n >= 1; n--) {
      const p = id.slice(0, n);
      if (runesObj[p] && p !== id) return p;
    }
    return null;
  };
  for (const id of Object.keys(runesObj)) {
    if (oldParent[id] || id === '1') continue;
    const p = inferParent(id);
    if (p) addEdge(p, id);
  }
  if (!runeTree.edges.length) runeTree.edges = oldEdges;
  out.runeTree = runeTree;

  // Layout: keep every coordinate the hand-made tree already has.  New nodes
  // are attached at the nearest free 72px grid cell around their parent.
  const pos = {};
  for (const [k, n] of Object.entries(OLD.runeNodes || {})) pos[k] = { x: n.x, y: n.y };
  const occupancy = new Map();
  for (const [k, p] of Object.entries(pos)) occupancy.set(p.x + ',' + p.y, k);
  const parentOf = {};
  for (const [a, b] of runeTree.edges) parentOf[String(b)] = String(a);
  const dirs = [[72, 0], [0, 72], [0, -72], [-72, 0], [72, 72], [-72, 72], [72, -72], [-72, -72]];
  const newIds = Object.keys(runesObj).filter(k => !pos[k]);
  // Process in parent-before-child order so children can be placed near their
  // newly placed parent.
  const ordered = [];
  const seen = new Set();
  const visit = id => {
    if (seen.has(id) || !runesObj[id]) return;
    seen.add(id);
    const p = parentOf[id];
    if (p) visit(p);
    ordered.push(id);
  };
  newIds.forEach(visit);
  for (const id of ordered) {
    if (pos[id]) continue;
    const p = pos[parentOf[id]] || { x: 0, y: 0 };
    let found = null;
    for (let r = 1; r <= 16 && !found; r++) {
      for (const [dx, dy] of dirs) {
        const x = p.x + dx * r, y = p.y + dy * r;
        if (!occupancy.has(x + ',' + y)) { found = { x, y }; break; }
      }
    }
    if (!found) found = { x: p.x + 72, y: p.y + 72 * (ordered.indexOf(id) + 1) };
    pos[id] = found;
    occupancy.set(found.x + ',' + found.y, id);
  }
  const runeCat = st => {
    const s = st || '';
    if (s.startsWith('AllHero') || /AttackDamage|AttackSpeed|Armor|Critical|MoveSpeed/.test(s)) return 'combat';
    if (s.includes('OfflineReward')) return 'offline';
    if (s.includes('Gold')) return 'gold';
    if (s.includes('Exp')) return 'exp';
    if (/Chest|Drop|AutoOpen|Open|Cube/.test(s)) return 'loot';
    return 'qol';
  };
  out.runes = {};
  out.runeLevels = {};
  out.runeNodes = {};
  for (const [id, meta] of Object.entries(runesObj)) {
    const costs = costsObj[id];
    const old = OLD.runes[id];
    const posMeta = runePositions && runePositions[id];
    const label = (posMeta && posMeta.label) || meta.label;
    const local = runeLabelLocales[label];
    const name = (old && old.name && Object.keys(old.name).length > 1) ? old.name : (local ? mapNames(local) : { 'en-US': label });
    const st = costs && costs.levels && costs.levels[0] ? costs.levels[0].statType : (old && OLD.runeLevels[id] && OLD.runeLevels[id]['1'] && OLD.runeLevels[id]['1'].st) || '';
    out.runes[id] = {
      max: costs ? costs.maxLevel : 1,
      prevReq: old ? old.prevReq : null,
      ldk: Number(id),
      next: null,
      name,
    };
    const levels = {};
    (costs ? costs.levels : []).forEach((row, i) => {
      levels[String(i + 1)] = {
        cost: row.cost, costItem: 100001, st: row.statType, v: Number(row.statValue),
      };
    });
    out.runeLevels[id] = levels;
    out.runeNodes[id] = {
      x: pos[id].x, y: pos[id].y, cat: runeCat(st), icon: `/game/runes/${meta.icon}.webp`,
    };
  }
  // Replace the heuristic layout with tbhindex's exact tree data when present.
  if (runePositions && runeEdges) {
    const root = runePositions['1'] || { x: 0, y: 0 };
    out.runeTree = { starts: [1], edges: runeEdges.map(([a, b]) => [Number(a), Number(b)]) };
    for (const [id, n] of Object.entries(out.runeNodes)) {
      const p = runePositions[id];
      if (!p) continue;
      n.x = Number(p.x) - Number(root.x);
      n.y = Number(p.y) - Number(root.y);
      if (p.icon) n.icon = `/game/runes/${p.icon}.webp`;
    }
  }

  // Preserve the old localized names for nodes that still exist (the loop above
  // already does), and fill the old path to loose PNG files for old nodes.
  for (const [id, n] of Object.entries(OLD.runeNodes || {})) {
    if (!out.runeNodes[id]) continue;
    out.runeNodes[id].icon = /\.webp$/.test(out.runeNodes[id].icon) && fs.existsSync(path.join(ROOT, 'assets', out.runeNodes[id].icon.slice(1)))
      ? out.runeNodes[id].icon : n.icon;
  }
  for (const [id, r] of Object.entries(out.runes)) {
    const next = runeTree.edges.filter(([a]) => String(a) === id).map(([, b]) => b);
    r.next = next.length ? next.join(' ') : null;
  }
  out.runeBounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const n of Object.values(out.runeNodes)) {
    out.runeBounds.minX = Math.min(out.runeBounds.minX, n.x);
    out.runeBounds.maxX = Math.max(out.runeBounds.maxX, n.x);
    out.runeBounds.minY = Math.min(out.runeBounds.minY, n.y);
    out.runeBounds.maxY = Math.max(out.runeBounds.maxY, n.y);
  }
  for (const k of ['minX', 'maxX', 'minY', 'maxY']) if (!Number.isFinite(out.runeBounds[k])) out.runeBounds[k] = 0;

  // ── stage scaling / monster helpers ───────────────────────────────────────
  out.stageLevels = stageData.levelScale;
  const monsterByKey = Object.fromEntries(monstersRaw.map(m => [String(m.key), m]));
  const lvlScale = l => out.stageLevels[String(l)] || { atk: 100, hp: 100, gold: 100, exp: 100 };
  function calcStage(s) {
    const ls = lvlScale(s.level);
    const mons = (s.monsters || []).map(x => ({ ...monsterByKey[String(x.key)], pct: x.pct })).filter(x => x.key != null);
    const n = (s.waves || 0) * (s.waveMonsters || 0);
    const avg = key => mons.reduce((a, m) => a + (m[key] || 0) * (m.pct / 100), 0);
    const boss = s.boss && s.boss.key ? monsterByKey[String(s.boss.key)] : null;
    const bossHp = boss ? (boss.hp || 0) * (s.boss.hp || 0) * ls.hp / 1000 : 0;
    const bossGold = boss ? (boss.gold || 0) * (s.boss.gold || 0) * ls.gold / 1000 : 0;
    const bossExp = boss ? (boss.exp || 0) * (s.boss.exp || 0) * ls.exp / 1000 : 0;
    // The wiki bundle's HP scale is 10x the raw monster table (damage numbers
    // are published in tenths); gold and EXP are already in display units.
    const totalHP = (n * avg('hp') * ls.hp / 1000 + bossHp) * 10;
    const gold = n * avg('gold') * ls.gold / 1000 + bossGold;
    const exp = n * avg('exp') * ls.exp / 1000 + bossExp;
    return { totalHP, gold, exp, n, mons, boss };
  }
  const tbhName = s => mapNames(s.name || {});
  const normType = t => String(t || 'NORMAL').toUpperCase();
  const allStageList = [
    ...(stageData.stages || []),
    ...(stageData.dungeonStages || []),
    ...(stageData.eventStages || []),
  ];
  out.stages = {};
  for (const s of allStageList) {
    const c = calcStage(s);
    const hasWaves = (s.waves || 0) > 0 && c.n > 0;
    const old = OLD.stages[String(s.key)];
    const label = old && old.label ? old.label : (s.type === 'NORMAL' || s.type === 'ACTBOSS' || s.type === 'PLAGUE' || s.type === 'CONTAMINACTBOSS'
      ? `${s.act}-${s.no}` : String(s.name && (s.name.en || s.name['en-US'] || s.key)));
    out.stages[String(s.key)] = {
      label, act: s.act, no: s.no, lvl: s.level, diff: s.diff, waves: s.waves || 0,
      totalHP: Math.round(c.totalHP), gold: Math.round(c.gold), exp: Math.round(c.exp),
      goldPerHP: c.totalHP > 0 ? +(c.gold / c.totalHP).toFixed(4) : 0,
      expPerHP: c.totalHP > 0 ? +(c.exp / c.totalHP).toFixed(4) : 0,
      name: { ...((old && old.name) || {}), ...tbhName(s) },
      type: normType(s.type),
      farmable: hasWaves,
      stageKey: s.key,
      monsterBox: s.monsterBox || null, monsterBoxRate: s.monsterBoxRate ?? null,
      bossBox: s.bossBox || null, bossBoxRate: s.bossBoxRate ?? null,
      firstClear: s.firstClear ?? null,
      soulstoneKey: s.soulstoneKey ?? null,
      isDemo: !!s.isDemo,
    };
  }
  // Existing order is the completed-stage progression; new area types are kept
  // as separate data because their unlock rules are not the linear one.
  out.stageOrder = (OLD.stageOrder || []).slice();
  out.dungeons = (stageData.dungeonStages || []).map(s => s.key);
  out.events = (stageData.eventStages || []).map(s => s.key);
  out.plagueIntensity = stageData.plagueIntensity || {};

  // Threat uses the hardest monster in the stage (base attack, not boss
  // multipliers) and the stage's level attack scaling.
  out.stageThreat = {};
  out.stageMonster = {};
  for (const s of allStageList) {
    const c = calcStage(s);
    const all = [...c.mons];
    if (c.boss) all.push(c.boss);
    if (!all.length) continue;
    const rep = all.slice().sort((a, b) => (b.atk || 0) - (a.atk || 0))[0];
    const ls = lvlScale(s.level);
    const hit = (rep.atk || 0) * (ls.atk / 100);
    out.stageThreat[String(s.key)] = {
      hit: round1(hit), dps: round1(hit * ((rep.atkSpeed || 0) / 100)),
      elem: [rep.baseAttack && rep.baseAttack.element].filter(Boolean),
      nmon: new Set(all.map(m => m.key)).size, perWave: s.waveMonsters || 0,
    };
    const bossKey = s.boss && s.boss.key ? String(s.boss.key) : null;
    const repKey = bossKey || (s.monsters && s.monsters[0] && String(s.monsters[0].key)) || String(rep.key);
    out.stageMonster[String(s.key)] = { mk: Number(repKey), boss: !!bossKey };
  }
  out.monsterArt = {};
  for (const [key, m] of Object.entries(monsterByKey)) {
    out.monsterArt[key] = { icon: `/game/monsters/${key}.webp`, name: { ...((OLD.monsterArt[key] && OLD.monsterArt[key].name) || {}), ...mapNames(m.name) } };
  }

  // ── drops ─────────────────────────────────────────────────────────────────
  const bandOfBox = boxId => {
    const s = String(boxId);
    if (!/^910\d{3}$/.test(s)) return null;
    return Number(s.slice(3, 5));
  };
  const boxTables = {};
  const dropGroups = {};
  const boxDrops = {};
  for (const [box, table] of Object.entries(dropsRaw)) {
    const rows = (table.drops || []).map((d, i) => ({
      w: d.w, items: d.items || [], hero: d.hero ? String(d.hero) : null,
      grade: d.grade ? gradeFull(d.grade) : null, level: d.level != null ? Number(d.level) : null,
      group: !!d.group,
    }));
    boxTables[box] = rows;
    const band = bandOfBox(box);
    if (band != null) {
      const arr = [];
      rows.forEach((r, i) => {
        const gid = 'b' + box + ':' + i;
        dropGroups[gid] = r.items;
        arr.push([gid, r.w, r.hero || 0]);
      });
      boxDrops[band] = arr;
    }
  }
  out.boxTables = boxTables;
  out.boxDrops = boxDrops;
  out.dropGroups = dropGroups;

  // ── craft recipes (the tbhindex data lists them by output item) ───────────
  const slotNo = { MainWeapon: 1, SubWeapon: 2, Helmet: 3, Armor: 4, Gloves: 5, Boots: 6, Accessory: 7 };
  const craftGroups = {};
  for (const [itemKey, v] of Object.entries(obtainRaw)) {
    for (const c of (v.c || [])) {
      if (!(c.slot in slotNo)) continue;
      const mats = (c.mats || []).map(m => [Number(m.id), Number(m.qty)]);
      const key = [c.tier, c.slot, JSON.stringify(mats)].join('|');
      (craftGroups[key] = craftGroups[key] || {
        type: c.slot, tier: c.tier, mats, outs: [],
      }).outs.push({
        g: gradeFull(c.outputGrade), rep: Number(itemKey), w: Number(c.gradePct),
      });
    }
  }
  out.craft = {};
  for (const r of Object.values(craftGroups)) {
    const byGrade = {};
    for (const o of r.outs) if (!byGrade[o.g]) byGrade[o.g] = o;
    out.craft[String(6000000 + r.tier * 1000 + slotNo[r.type])] = {
      type: r.type, tier: r.tier, mats: r.mats, outs: Object.values(byGrade),
    };
  }

  // ── pets ──────────────────────────────────────────────────────────────────
  out.pets = {};
  out.petStats = {};
  for (const p of petsRaw) {
    out.pets[String(p.key)] = {
      name: { ...((OLD.pets[String(p.key)] && OLD.pets[String(p.key)].name) || {}), ...mapNames(p.name) }, statKey: p.key,
      unlock: p.unlock && p.unlock.type, param1: p.unlock && p.unlock.monster,
    };
    out.petStats[String(p.key)] = (p.bonuses || []).map(b => ({
      st: b.stat, mt: b.mod, v: b.value,
    }));
  }

  // Stat/skill/mod tables that tbhindex does not expose: retain the baseline
  // shape so every existing panel keeps working.
  out.stages = Object.fromEntries(Object.entries(out.stages).sort((a, b) => Number(a[0]) - Number(b[0])));
  // Remove stale data keys from the old bundle only where a newer source owns
  // the whole table; everything else was copied above.
  out.synthesis = OLD.synthesis;
  out.offlineRewards = OLD.offlineRewards;
  out.levels = OLD.levels;
  out.statMods = OLD.statMods;
  out.affixRep = OLD.affixRep;
  out.gradeSlots = {};
  for (const [g, v] of Object.entries(gradeConst)) {
    if (!v.inherentSlots && !v.decorationSlots && !v.engravingSlots && !v.inscriptionSlots) continue;
    // keep all grades, including Common/Uncommon with zero extra slots
  }
  for (const g of out.grades) {
    const v = gradeConst[gradeTitle(g)];
    if (!v) continue;
    out.gradeSlots[g] = {
      inherent: v.inherentSlots || 0, deco: v.decorationSlots || 0,
      engr: v.engravingSlots || 0, inscr: v.inscriptionSlots || 0,
      extra: (v.decorationSlots || 0) + (v.engravingSlots || 0) + (v.inscriptionSlots || 0),
    };
  }
  out.grades = OLD.grades;
  out.statStrings = OLD.statStrings;
  for (const [k, v] of Object.entries(statNamesRaw || {})) {
    if (!out.statStrings[k]) out.statStrings[k] = { name: { 'en-US': v } };
    else if (!out.statStrings[k].name) out.statStrings[k].name = { 'en-US': v };
  }

  // ── write the JS bundles ──────────────────────────────────────────────────
  const gearNames = {};
  for (const [key, it] of Object.entries(out.items)) {
    if (it.type === 'GEAR' && tbhNames[key]) gearNames[key] = tbhNames[key];
  }
  fs.writeFileSync(path.join(ROOT, 'engine', 'gearnames.js'),
    ';(function(x){x.TBH_GEARNAMES=' + JSON.stringify(gearNames) +
    ';if(typeof module!=="undefined"&&module.exports)module.exports=x.TBH_GEARNAMES;})(typeof globalThis!=="undefined"?globalThis:this);\n');

  // Non-gear items (materials and the various chest boxes).  Stage boxes get
  // the current chest name map, with the baseline supplying any old localized name.
  let oldItemNames = {};
  try {
    global.window = global.window || {};
    delete require.cache[require.resolve('./itemnames.js')];
    oldItemNames = require('./itemnames.js');
  } catch (e) { /* optional */ }
  const itemNames = { ...itemNameSource };
  for (const [key, nm] of Object.entries(oldItemNames)) {
    if (itemNames[key]) continue;
    if (out.items[key]) itemNames[key] = nm;
  }
  fs.writeFileSync(path.join(ROOT, 'engine', 'itemnames.js'),
    ';(function(g){g.TBH_ITEMNAMES=' + JSON.stringify(itemNames) +
    ';if(typeof module!=="undefined"&&module.exports)module.exports=g.TBH_ITEMNAMES;})(typeof globalThis!=="undefined"?globalThis:this);\n');

  // material effects (Decoration / Engraving / Inscription)
  const matfx = [];
  for (const [key, m] of Object.entries(materialRaw)) {
    const item = out.items[key];
    if (!item) continue;
    const names = {};
    for (const loc of LOCALES) {
      const n = localNames[loc] && localNames[loc][key];
      if (n) names[loc] = n;
    }
    matfx.push({
      key, name: tbhNames[key] || key, names: Object.keys(names).length ? names : null,
      grade: gradeTitle(item.grade), type: m.type,
      grants: (m.grants || []).map(g => ({
        slot: g.s, stat: g.n, value: g.v, tier: g.t, chance: g.c || null,
      })),
    });
  }
  fs.writeFileSync(path.join(ROOT, 'engine', 'materialfx.js'),
    ';(function(x){x.TBH_MATFX=' + JSON.stringify(matfx) +
    ';if(typeof module!=="undefined"&&module.exports)module.exports=x.TBH_MATFX;})(typeof globalThis!=="undefined"?globalThis:this);\n');

  // ── images ────────────────────────────────────────────────────────────────
  let imgOk = 0, imgSkip = 0;
  const imgTasks = [];
  for (const [key, it] of Object.entries(out.items)) {
    if (!it.icon || !it.icon.endsWith('.webp')) continue;
    const raw = itemsRaw[key];
    if (!raw || !raw.s) continue;
    // Only new items use webp.  Existing PNG artwork is retained as-is.
    if (OLD.items[key] && OLD.items[key].icon && !OLD.items[key].icon.endsWith('.webp')) {
      it.icon = OLD.items[key].icon;
      continue;
    }
    const b64 = iconsRaw[raw.s];
    if (!b64) continue;
    const dest = path.join(ROOT, 'assets', it.icon.slice(1));
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { imgSkip++; continue; }
    imgTasks.push({ dest, b64 });
  }
  for (const t of imgTasks) {
    fs.mkdirSync(path.dirname(t.dest), { recursive: true });
    fs.writeFileSync(t.dest, Buffer.from(t.b64.split(',')[1], 'base64'));
    imgOk++;
  }
  log('item icons written:', imgOk, 'cached:', imgSkip, 'webp tasks:', imgTasks.length);

  // relic / reliquary artwork (tbhindex serves these under /items/relics/)
  const relicIcons = new Set([...relicsRaw, ...reliquariesRaw].map(r => r.icon).filter(Boolean));
  const relicTasks = [];
  for (const icon of relicIcons) {
    const dest = path.join(ROOT, 'assets', 'items', 'relics', icon + '.webp');
    if (!fs.existsSync(dest) || fs.statSync(dest).size === 0) relicTasks.push({ dest, url: SITE + '/items/relics/' + icon + '.webp' });
  }
  for (const t of relicTasks) {
    try { await getBuffer(t.url, t.dest); } catch (e) { log('relic icon failed:', t.url, e.message); }
  }
  log('relic icons:', relicIcons.size, 'new:', relicTasks.length);

  // rune icons: old PNGs stay, new runes use tbhindex's webp assets
  const runeTasks = [];
  for (const meta of Object.values(runesObj)) {
    const file = path.join(ROOT, 'assets', 'game', 'runes', meta.icon + '.webp');
    if (!fs.existsSync(file) && !fs.existsSync(path.join(ROOT, 'assets', 'game', 'runes', meta.icon + '.png'))) {
      runeTasks.push({ file, url: SITE + '/assets/runes/' + meta.icon + '.webp' });
    }
  }
  for (const t of runeTasks) {
    try { await getBuffer(t.url, t.file); } catch (e) { log('rune icon failed:', t.url, e.message); }
  }
  // use the webp path only when there is no legacy png
  for (const [id, n] of Object.entries(out.runeNodes)) {
    const name = path.basename(n.icon, path.extname(n.icon));
    const png = path.join(ROOT, 'assets', 'game', 'runes', name + '.png');
    const webp = path.join(ROOT, 'assets', 'game', 'runes', name + '.webp');
    if (fs.existsSync(png)) n.icon = `/game/runes/${name}.png`;
    else if (fs.existsSync(webp)) n.icon = `/game/runes/${name}.webp`;
  }
  log('rune icons fetched:', runeTasks.length);

  // monster idle art.  Some entries are only walk sprites (dungeon minions) or
  // share another creature's art; prefer the creature's own walk frame, then a
  // same-creature / same-name sibling, and leave the icon empty when none exists.
  let monOk = 0, monSkip = 0;
  const srcFile = (m, kind) => m.sprites && (m.sprites[kind] || m.sprites.idle || m.sprites.walk) && (m.sprites[kind] || m.sprites.idle || m.sprites.walk).file;
  for (const m of monstersRaw) {
    let src = m, kind = m.sprites && m.sprites.idle ? 'idle' : (m.sprites && m.sprites.walk ? 'walk' : null);
    if (!kind) {
      const alt = monstersRaw.find(x => x !== m && (x.sprites && (x.sprites.idle || x.sprites.walk)) &&
        ((m.creature && x.creature && x.creature === m.creature) || (m.nameKey && x.nameKey === m.nameKey)));
      if (alt) { src = alt; kind = alt.sprites.idle ? 'idle' : 'walk'; }
    }
    if (!kind) { out.monsterArt[String(m.key)].icon = ''; continue; }
    const dest = path.join(ROOT, 'assets', 'game', 'monsters', m.key + '.webp');
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { monSkip++; continue; }
    try {
      await getBuffer(SITE + srcFile(src, kind), dest);
      monOk++;
    } catch (e) {
      out.monsterArt[String(m.key)].icon = '';
      log('monster art failed:', m.key, e.message);
    }
  }
  log('monster art written:', monOk, 'cached:', monSkip);

  // stage-box icons: use the item icon map when available, otherwise keep the
  // legacy stage-box art, and fall back to the game's generic chest artwork for
  // the new plague / Halloween / event boxes.
  const GENERIC_CHEST = {
    normal: { monster: '/assets/chests/default_idle.webp', stageBoss: '/assets/chests/bossbox_idle.webp', actBoss: '/assets/chests/actbossbox_idle.webp' },
    plague: { monster: '/assets/chests/default_plague_idle.webp', stageBoss: '/assets/chests/bossbox_plague_idle.webp', actBoss: '/assets/chests/actbossbox_plague_idle.webp' },
    halloween: { monster: '/assets/chests/halloween_idle.webp', stageBoss: '/assets/chests/halloween_boss_idle.webp' },
  };
  const boxTasks = [];
  for (const [key, it] of Object.entries(out.items)) {
    if (it.type !== 'STAGEBOX') continue;
    if (it.icon && it.icon.startsWith('/game/items/boxes/') && fs.existsSync(path.join(ROOT, 'assets', it.icon.slice(1)))) continue;
    const box = chestNames[key];
    if (box && box.icon) {
      const dest = path.join(ROOT, 'assets', 'game', 'items', 'boxes', key + '.webp');
      it.icon = `/game/items/boxes/${key}.webp`;
      if (!fs.existsSync(dest)) boxTasks.push({ dest, url: SITE + box.icon });
      continue;
    }
    const name = (box && box.name) || '';
    const family = /^Contaminated /.test(name) ? 'plague' : (/^Halloween /.test(name) ? 'halloween' : 'normal');
    const tier = (box && box.tier) || 'monster';
    const url = (GENERIC_CHEST[family] && GENERIC_CHEST[family][tier]) || GENERIC_CHEST.normal.monster;
    const safe = '/game/items/boxes/generic_' + family + '_' + tier + '.webp';
    const dest = path.join(ROOT, 'assets', safe.slice(1));
    it.icon = safe;
    if (!fs.existsSync(dest)) boxTasks.push({ dest, url: SITE + url });
  }
  for (const t of boxTasks) {
    try { await getBuffer(t.url, t.dest); } catch (e) { log('box icon failed:', t.url, e.message); }
  }

  // Unique item mods: the text comes from tbhindex's game-data-uniquemods
  // module, while its parsed effects live in the builds route chunk.  Direct
  // stat uniques are tiny and maintained here; the parsed effects are the
  // machine-readable table the DPS model consumes.
  const uniqSrc = read('game-data-uniquemods');
  const modPos = uniqSrc.search(/,n=\{/);
  const i18nPos = uniqSrc.search(/,r=\{/);
  const uniqueModsRaw = modPos >= 0 ? evalObject(uniqSrc, uniqSrc.indexOf('{', modPos), {}) : OLD.uniqueMods || {};
  const uniqueI18nRaw = i18nPos >= 0 ? evalObject(uniqSrc, uniqSrc.indexOf('{', i18nPos), {}) : {};
  const uniqueI18n = {};
  for (const [id, obj] of Object.entries(uniqueI18nRaw)) {
    for (const [loc, txt] of Object.entries(obj || {})) {
      const app = LOCALE_MAP[loc]; if (!app || !txt) continue;
      (uniqueI18n[app] = uniqueI18n[app] || {})[id] = txt;
    }
  }
  let uniqueEffects = OLD.uniqueEffects || {};
  try {
    const bsrc = read('builds');
    const at = bsrc.indexOf('={10001:{cdFlat');
    if (at >= 0) uniqueEffects = evalObject(bsrc, bsrc.indexOf('{', at), {});
  } catch (e) { log('unique effect table parse failed:', e.message); }
  const uniqueDirect = {
    '1001001': [['MaxHp', 'FLAT', 1000]], '1001002': [['MaxHp', 'FLAT', 2000]],
    '1001003': [['MaxHp', 'ADDITIVE', 500]], '1001004': [['MaxHp', 'ADDITIVE', 1000]],
    '1001005': [['MaxFireResistance', 'FLAT', 5]],
    '1001006': [['MaxFireResistance', 'FLAT', 3], ['MaxColdResistance', 'FLAT', 3], ['MaxLightningResistance', 'FLAT', 3]],
    '1001007': [['MaxFireResistance', 'FLAT', 5], ['MaxColdResistance', 'FLAT', 5], ['MaxLightningResistance', 'FLAT', 5]],
    '1001008': [['ElementalDodgeChance', 'FLAT', 200]], '1001009': [['ElementalDodgeChance', 'FLAT', 400]],
    '1001010': [['CooldownReduction', 'FLAT', 70]], '1001011': [['CooldownReduction', 'FLAT', 150]],
    '1001012': [['AddAllSkillLevel', 'FLAT', 1.5]], '1002001': [['CooldownReduction', 'FLAT', 35]],
    '1002015': [['CooldownReduction', 'FLAT', 75]], '1002028': [['AddAllSkillLevel', 'FLAT', 1.5]],
  };
  const uqPayload = JSON.stringify({ mods: uniqueModsRaw, i18n: uniqueI18n, effects: uniqueEffects, direct: uniqueDirect });
  const uqOut = '// AUTO-GENERATED by engine/update_from_tbhindex.cjs — tbhindex unique mods\n' +
    ';(function(root){\n  var DATA = ' + uqPayload + ';\n  root.TBH_UNIQUE_DATA = DATA;\n' +
    '  if (typeof module !== "undefined" && module.exports) module.exports = DATA;\n})(typeof globalThis !== "undefined" ? globalThis : this);\n';
  fs.writeFileSync(path.join(ROOT, 'engine', 'uniquemods.js'), uqOut);
  log('unique mods:', Object.keys(uniqueModsRaw).length, 'texts,', Object.keys(uniqueEffects).length,
      'parsed effects,', Object.keys(uniqueI18n || {}).length, 'locales');
  // Every icon path was finalised above; build the bundle only now so the committed
  // data cannot point at a file the script later renamed or replaced.
  const payload = JSON.stringify(out, null, 0);
  const gdOut = '// AUTO-GENERATED by engine/update_from_tbhindex.cjs — tbhindex.com datamine\n' +
    ';(function(g){\n  var DB = ' + payload + ';\n  g.TBH_DB = DB;\n' +
    '  if (typeof module !== "undefined" && module.exports) module.exports = DB;\n' +
    '})(typeof globalThis !== "undefined" ? globalThis : this);\n';
  fs.writeFileSync(path.join(ROOT, 'engine', 'gamedata.js'), gdOut);

  log('wrote gamedata.js:', (gdOut.length / 1024).toFixed(0) + 'KB', 'items', Object.keys(out.items).length,
    'gear', Object.keys(out.gear).length, 'stages', Object.keys(out.stages).length,
    'runes', Object.keys(out.runes).length, 'monsters', monstersRaw.length,
    'pets', Object.keys(out.pets).length, 'craft', Object.keys(out.craft).length,
    'boxes', Object.keys(out.boxTables).length);
  log('derived names:', Object.keys(gearNames).length, 'gear names,', Object.keys(itemNames).length, 'item names,', matfx.length, 'materials');
  log('version:', JSON.stringify(out.version), 'stageOrder:', out.stageOrder.length);
  console.log('wrote item icons / monster art / rune icons to assets/');
}

function round1(n) { return Math.round(n * 10) / 10; }
function oldBoxIcon(key) {
  return `/game/items/boxes/Item_${key}.png`;
}

main().catch(e => { console.error(e.stack || e); process.exit(1); });
