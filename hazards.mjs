// BWO Today's Weather Hazards
// Takes the official NWS watches/warnings/advisories map (forecast.weather.gov/wwamap/png/US.png, mirrored to
// docs/mirror/all_haz.png) and draws labels on it for each alert area and a key, then three forecast cards below it:
// severe storms (SPC), heavy rain (WPC), and snow & ice (WPC). Alert areas are found by their official NWS colors in the picture itself, so the labels line
// up with the map exactly; the NWS alert list says which alert each color is and which states it covers.
//   node hazards.mjs                          -> live data, writes docs/impacts.png (replaces the old 4-panel map)
//   node hazards.mjs --fixtures DIR           -> reads DIR/wwa.json and DIR/all_haz.png (for testing)
import fs from "fs";
import path from "path";
import { PNG } from "pngjs";
import { MS, BBOX, GEO, TZ, getAlertsChecked, getJSON, getPaged, clean, statesOf, listStates, esc, wrap, writeOutputs } from "./lib.mjs";

const OUT_DIR = "docs";
const args = process.argv.slice(2);
const FIXTURES = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const WWA = `${MS}/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query?where=1%3D1&outFields=prod_type${BBOX}${GEO}`;
const MAP_FILES = FIXTURES ? [path.join(FIXTURES, "all_haz.png")] : ["docs/mirror/all_haz.png"];
const MAP_URLS = ["https://forecast.weather.gov/wwamap/png/US.png", "https://johnbwoweather-lgtm.github.io/dailyhazardmap/mirror/all_haz.png"];

// Official NWS map colors (weather.gov hazards map), most serious first. The order also sets which alert is drawn on top.
const NWS = [
  ["Tornado Warning", "#FF0000"], ["Extreme Wind Warning", "#FF8C00"], ["Severe Thunderstorm Warning", "#FFA500"], ["Flash Flood Warning", "#8B0000"],
  ["Hurricane Warning", "#DC143C"], ["Storm Surge Warning", "#B524F7"], ["Typhoon Warning", "#DC143C"], ["Tropical Storm Warning", "#B22222"],
  ["Blizzard Warning", "#FF4500"], ["Ice Storm Warning", "#8B008B"], ["Winter Storm Warning", "#FF69B4"], ["Lake Effect Snow Warning", "#008B8B"],
  ["Extreme Cold Warning", "#0000FF"], ["Extreme Heat Warning", "#C71585"], ["Excessive Heat Warning", "#C71585"], ["High Wind Warning", "#DAA520"],
  ["Red Flag Warning", "#FF1493"], ["Avalanche Warning", "#1E90FF"], ["Dust Storm Warning", "#FFE4C4"], ["Flood Warning", "#00FF00"],
  ["Coastal Flood Warning", "#228B22"], ["Lakeshore Flood Warning", "#228B22"], ["High Surf Warning", "#228B22"], ["Hard Freeze Warning", "#9400D3"],
  ["Freeze Warning", "#483D8B"],
  ["Tornado Watch", "#FFFF00"], ["Severe Thunderstorm Watch", "#DB7093"], ["Hurricane Watch", "#FF00FF"], ["Storm Surge Watch", "#DB7FF7"],
  ["Tropical Storm Watch", "#F08080"], ["Winter Storm Watch", "#4682B4"], ["Extreme Cold Watch", "#5F9EA0"], ["Extreme Heat Watch", "#800000"],
  ["High Wind Watch", "#B8860B"], ["Fire Weather Watch", "#FFDEAD"], ["Flood Watch", "#2E8B57"], ["Flash Flood Watch", "#2E8B57"],
  ["Coastal Flood Watch", "#66CDAA"], ["Lakeshore Flood Watch", "#66CDAA"], ["Hard Freeze Watch", "#4169E1"], ["Freeze Watch", "#00FFFF"],
  ["Avalanche Watch", "#F4A460"],
  ["Winter Weather Advisory", "#7B68EE"], ["Lake Effect Snow Advisory", "#48D1CC"], ["Cold Weather Advisory", "#AFEEEE"], ["Wind Chill Advisory", "#AFEEEE"],
  ["Heat Advisory", "#FF7F50"], ["Wind Advisory", "#D2B48C"], ["Lake Wind Advisory", "#D2B48C"], ["Blowing Dust Advisory", "#BDB76B"],
  ["Dense Fog Advisory", "#708090"], ["Dense Smoke Advisory", "#F0E68C"], ["Freezing Fog Advisory", "#008080"], ["Frost Advisory", "#6495ED"],
  ["Flood Advisory", "#00FF7F"], ["Coastal Flood Advisory", "#7CFC00"], ["Lakeshore Flood Advisory", "#7CFC00"], ["High Surf Advisory", "#BA55D3"],
  ["Air Quality Alert", "#808080"], ["Avalanche Advisory", "#CD853F"], ["Ashfall Advisory", "#696969"],
  ["Beach Hazards Statement", "#40E0D0"], ["Rip Current Statement", "#40E0D0"], ["Coastal Flood Statement", "#6B8E23"], ["Flood Statement", "#00FF00"],
];
const COLOR = Object.fromEntries(NWS), RANK = Object.fromEntries(NWS.map(([t], i) => [t, i]));
const rankOf = t => RANK[t] ?? 999, colorOf = t => COLOR[t] || "#9aa5b1";
const tier = t => /Warning/.test(t) ? "Warning" : /Watch/.test(t) ? "Watch" : /Advisory|Alert/.test(t) ? "Advisory" : "Statement";

// Coastal flood and surf alerts, which are not labeled
const COASTAL = /Coastal|Lakeshore|Surf|Rip Current|Beach/;

// Marine alerts: on the NWS map but not in the land alert list
const MARINE = [["Hurricane Force Wind Warning", "#CD5C5C"], ["Storm Warning", "#9400D3"], ["Special Marine Warning", "#FFA500"], ["Heavy Freezing Spray Warning", "#00BFFF"],
  ["Small Craft Advisory", "#D8BFD8"], ["Hazardous Seas Warning", "#D8BFD8"], ["Gale Warning", "#DDA0DD"], ["Freezing Spray Advisory", "#00BFFF"], ["Brisk Wind Advisory", "#D8BFD8"], ["Low Water Advisory", "#A52A2A"]];
const MARINE_SET = new Set(MARINE.map(([t]) => t));
const ALL = [...NWS, ...MARINE];
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
// color -> every alert type drawn in that color
const PALETTE = [];
for (const [t, c] of ALL) { let p = PALETTE.find(p => p.c === c.toUpperCase()); if (!p) PALETTE.push(p = { c: c.toUpperCase(), rgb: hex(c), types: [] }); p.types.push(t); }

// ---------------------------------------------------------------- read the NWS map
async function loadMap() {
  for (const f of MAP_FILES) if (fs.existsSync(f)) try { return PNG.sync.read(fs.readFileSync(f)); } catch (e) { console.warn(`${f}: ${e.message}`); }
  if (FIXTURES) return null;
  for (const u of MAP_URLS) for (let k = 1; k <= 3; k++) try {
    const r = await fetch(u, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return PNG.sync.read(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.warn(`${u}: try ${k} failed: ${e.message}`); await new Promise(r => setTimeout(r, 4000 * k)); }
  return null;
}

// Every alert-colored pixel, grouped into areas (county lines split areas, so nearby pieces are joined)
function findAreas(img) {
  const { width: w, height: h, data } = img, CELL = 8, TOL = 6;
  const idx = new Int16Array(w * h).fill(-1);
  const near = (i, rgb) => Math.abs(data[i] - rgb[0]) <= TOL && Math.abs(data[i + 1] - rgb[1]) <= TOL && Math.abs(data[i + 2] - rgb[2]) <= TOL;
  for (let p = 0; p < w * h; p++) { const i = p * 4; if (data[i + 3] < 128) continue;
    for (let k = 0; k < PALETTE.length; k++) if (near(i, PALETTE[k].rgb)) { idx[p] = k; break; } }
  const cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL), areas = [];
  for (let k = 0; k < PALETTE.length; k++) {
    const cnt = new Int32Array(cw * ch), sx = new Float64Array(cw * ch), sy = new Float64Array(cw * ch);
    let any = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (idx[y * w + x] === k) { const c = ((y / CELL) | 0) * cw + ((x / CELL) | 0); cnt[c]++; sx[c] += x; sy[c] += y; any++; }
    if (any < 30) continue;
    const seen = new Uint8Array(cw * ch);
    for (let c0 = 0; c0 < cw * ch; c0++) {
      if (seen[c0] || cnt[c0] < 4) continue;
      const stack = [c0], cells = []; seen[c0] = 1;
      while (stack.length) { const c = stack.pop(); cells.push(c); const cx = c % cw, cy = (c / cw) | 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= cw || y >= ch) continue;
          const n = y * cw + x; if (!seen[n] && cnt[n] >= 4) { seen[n] = 1; stack.push(n); } } }
      let n = 0, X = 0, Y = 0; for (const c of cells) { n += cnt[c]; X += sx[c]; Y += sy[c]; }
      X /= n; Y /= n;
      // anchor: the most filled cell nearest the middle, so the pointer always lands on the area
      let best = cells[0], bd = Infinity; for (const c of cells) { const ax = sx[c] / cnt[c], ay = sy[c] / cnt[c], d = Math.hypot(ax - X, ay - Y) - cnt[c] * 0.15; if (d < bd) { bd = d; best = c; } }
      areas.push({ k, n, x: X, y: Y, ax: sx[best] / cnt[best], ay: sy[best] / cnt[best] });
    }
  }
  // obstacle mask for labels: alert colors plus dark text (the "Created" time stamp)
  const block = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) { const i = p * 4; block[p] = idx[p] >= 0 || (data[i] + data[i + 1] + data[i + 2] < 180) ? 1 : 0; }
  return { areas, block, w, h };
}

// Left off the labels, key and cards on purpose. They stay visible on the NWS map itself.
//   ocean (marine) alerts; coastal flood and surf alerts; dense and freezing fog; frost and freeze; air quality;
//   wind advisories and High Wind Watches (High Wind Warnings are kept);
//   every flood alert except Flash Flood Warnings
const LEFT_OFF = /^(Dense|Freezing) Fog|Freeze |^Frost |^Air Quality|^(Lake )?Wind Advisory$|^High Wind Watch$|^Flood |^Flash Flood Watch$/;
const SKIP = t => MARINE_SET.has(t) || COASTAL.test(t) || LEFT_OFF.test(t);
// Which alert a color stands for: the most serious one in the NWS alert list (never a skipped one)
function nameFor(k, active) {
  const types = PALETTE[k].types.filter(t => !SKIP(t));
  const on = types.filter(t => active && active.has(t)).sort((a, b) => rankOf(a) - rankOf(b));
  if (on.length) return on[0];
  if (!types.length || PALETTE[k].types.some(SKIP)) return null; // a color shared with a skipped alert: only name it when the alert list confirms it
  return active ? null : types[0];
}

// ---------------------------------------------------------------- forecast cards (SPC and WPC Day 1 forecasts)
const SVC = `${MS}/vector/rest/services`;
const src = (svc, layer, fields, where = "1=1") => `${SVC}/${svc}/MapServer/${layer}/query?where=${encodeURIComponent(where)}&outFields=${fields}${BBOX}${GEO}`;
const SPC = "outlooks/SPC_wx_outlks", WINTER = "precip/wpc_prob_winter_precip";
const SOURCES = { // name in the "not available" note, address, true = may come in several pages
  spc_cat: ["SPC outlook", src(SPC, 1, "label,expire")],
  spc_torn: ["SPC tornado risk", src(SPC, 3, "label,expire")], spc_hail: ["SPC hail risk", src(SPC, 5, "label,expire")], spc_wind: ["SPC wind risk", src(SPC, 7, "label,expire")],
  ero: ["WPC rainfall risk", src("hazards/wpc_precip_hazards", 0, "outlook,end_time")],
  qpf: ["WPC rain amounts", src("precip/wpc_qpf", 1, "qpf,end_time", "qpf>=1")],
  snow4: ["WPC snow chances (4 in.)", src(WINTER, 1, "outlook,end_time")], snow8: ["WPC snow chances (8 in.)", src(WINTER, 2, "outlook,end_time")],
  snow12: ["WPC snow chances (12 in.)", src(WINTER, 3, "outlook,end_time")], ice: ["WPC ice chances", src(WINTER, 4, "outlook,end_time")],
  wssi: ["WPC winter storm severity", src("outlooks/wpc_wssi", 1, "impact,end_time", "impact IN ('MODERATE','MAJOR','EXTREME')"), true],
};
// The end time comes as "202612311200", "2026-12-31 12:00:00" or "12Z 2026/12/31" (all UTC)
function endOf(p) {
  const t = String(p.expire || p.end_time || ""); let m;
  if ((m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(t)) || (m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(t))) return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  if ((m = /^(\d\d)Z (\d{4})\/(\d\d)\/(\d\d)$/.exec(t))) return Date.UTC(+m[2], m[3] - 1, +m[4], +m[1]);
  return null;
}
// Loads every forecast. One that failed to load, or has already run out, is null and is named in `missing`.
async function loadForecasts(now) {
  const names = Object.keys(SOURCES), out = {}, missing = [];
  const got = await Promise.all(names.map(n => SOURCES[n][2] ? getPaged(n, SOURCES[n][1], FIXTURES) : getJSON(n, SOURCES[n][1], FIXTURES)));
  names.forEach((n, i) => {
    const raw = got[i] && got[i].features, ends = (raw || []).map(f => endOf(f.properties || {})).filter(Boolean);
    if (!raw || (ends.length && Math.max(...ends) <= now)) { out[n] = null; missing.push(SOURCES[n][0]); return; }
    out[n] = { end: ends.length ? Math.max(...ends) : null, feats: clean(got[i]) };
  });
  return { out, missing };
}

const SPC_RISK = { MRGL: [1, "Marginal", "Isolated severe storms are possible."], SLGT: [2, "Slight", "Scattered severe storms are possible."], ENH: [3, "Enhanced", "Numerous severe storms are possible, and some could be intense."],
  MDT: [4, "Moderate", "Widespread severe storms are likely, and some could be intense."], HIGH: [5, "High", "A major outbreak of severe storms is expected."] };
const RAIN_RISK = { Marginal: [1, "Isolated flash floods are possible."], Slight: [2, "Scattered flash floods are possible."], Moderate: [3, "Numerous flash floods are likely."], High: [4, "Widespread, dangerous flash flooding is expected."] };
const SNOW_IMPACT = [["EXTREME", "Substantial disruptions in the hardest-hit spots. Travel could be impossible, with long closures."], ["MAJOR", "Considerable disruptions in the hardest-hit spots. Driving could be dangerous or impossible."], ["MODERATE", "Disruptions to daily life in the hardest-hit spots. Expect hazardous driving."]];
const CHANCE = [["High", "70%+ chance"], ["Moderate", "40\u201369% chance"], ["Slight", "10\u201339% chance"]];

// Each card: { key, title, level, color, states, text, rows: [[what, details]], end }, or null when that hazard is not expected
function cardsFrom(d) {
  const p = f => f.properties, st = (feats, n = 10) => listStates(statesOf(feats, 0.01), n), cards = [], quiet = [];
  // severe storms (SPC)
  if (d.spc_cat) {
    const risk = d.spc_cat.feats.filter(f => SPC_RISK[p(f).label]).sort((a, b) => SPC_RISK[p(b).label][0] - SPC_RISK[p(a).label][0]);
    if (!risk.length) quiet.push("Severe storms"); else {
      const top = p(risk[0]).label, [n, name, text] = SPC_RISK[top], rows = [];
      for (const [k, what] of [["spc_torn", "Tornadoes"], ["spc_wind", "Damaging winds (58+ mph)"], ["spc_hail", "Large hail (1+ in.)"]]) {
        if (!d[k]) continue;
        const fs = d[k].feats.filter(f => +p(f).label > 0), max = Math.max(0, ...fs.map(f => +p(f).label));
        rows.push([what, max ? `Up to a ${Math.round(max * 100)}% chance within 25 miles of any point: ${st(fs.filter(f => +p(f).label === max))}` : "Not a main threat"]);
      }
      const lower = ["MDT", "ENH", "SLGT", "MRGL"].filter(l => SPC_RISK[l][0] < n).map(l => [l, risk.filter(f => p(f).label === l)]).filter(([, fs]) => fs.length);
      if (lower.length) rows.push(["Lower risk areas", lower.map(([l, fs]) => `${SPC_RISK[l][1]}: ${st(fs)}`).join("; ")]);
      cards.push({ key: "severe", title: "Severe storms", level: `SPC ${name} risk (level ${n} of 5)`, color: "#e8a800", states: statesOf(risk.filter(f => p(f).label === top), 0.01), text, rows, end: d.spc_cat.end });
    }
  }
  // heavy rain (WPC): risk of flash flooding rain, and how much is forecast
  if (d.ero) {
    const nameOf = f => String(p(f).outlook || "").split(" ")[0], risk = d.ero.feats.filter(f => RAIN_RISK[nameOf(f)]).sort((a, b) => RAIN_RISK[nameOf(b)][0] - RAIN_RISK[nameOf(a)][0]);
    if (!risk.length) quiet.push("Heavy rain"); else {
      const top = nameOf(risk[0]), [n, text] = RAIN_RISK[top], rows = [];
      if (d.qpf && d.qpf.feats.length) {
        const max = Math.max(...d.qpf.feats.map(f => +p(f).qpf)), steps = [max, ...[6, 4, 2, 1].filter(v => v < max)];
        const seen = new Set();
        const parts = steps.map(v => { const list = statesOf(d.qpf.feats.filter(f => +p(f).qpf >= v), 0.01).filter(x => !seen.has(x)); list.forEach(x => seen.add(x)); return [v, list]; }).filter(([, l]) => l.length).slice(0, 4);
        parts.forEach(([v, l], i) => rows.push([i ? `${v}+ in. in spots` : `Heaviest: ${v}+ in.`, listStates(l, 14)]));
      }
      const lower = ["Moderate", "Slight", "Marginal"].filter(l => RAIN_RISK[l][0] < n).map(l => [l, risk.filter(f => nameOf(f) === l)]).filter(([, fs]) => fs.length);
      if (lower.length) rows.push(["Lower risk areas", lower.map(([l, fs]) => `${l}: ${st(fs, 8)}`).join("; ")]);
      cards.push({ key: "rain", title: "Heavy rain", level: `WPC ${top} risk of excessive rain (level ${n} of 4)`, color: "#146c2e", states: statesOf(risk.filter(f => nameOf(f) === top), 0.01), text, rows, end: d.ero.end, note: rows.length && d.qpf ? "Amounts include melted snow in the mountains." : "" });
    }
  }
  // snow and ice (WPC): chances of reaching each amount, and the winter storm severity index
  const snow = [["snow12", "12+ in. of snow"], ["snow8", "8+ in. of snow"], ["snow4", "4+ in. of snow"], ["ice", "1/4+ in. of ice"]].filter(([k]) => d[k]);
  if (snow.length) {
    const at = (k, c) => d[k].feats.filter(f => String(p(f).outlook || "").startsWith(c + " ")), rows = [];
    for (const [k, what] of snow) {
      const seen = new Set(), parts = [];
      for (const [c, say] of CHANCE) { const l = statesOf(at(k, c), 0.01).filter(x => !seen.has(x)); l.forEach(x => seen.add(x)); if (l.length) parts.push(`${say}: ${listStates(l, 8)}`); }
      if (parts.length) rows.push([what, parts.join("; ")]);
    }
    const hit = d.wssi && SNOW_IMPACT.map(([i, text]) => [i, text, d.wssi.feats.filter(f => p(f).impact === i)]).find(x => x[2].length);
    if (!rows.length && !hit) { if (snow.length === 4 && d.wssi) quiet.push("Snow & ice"); } else { // "no risk" only when every part loaded
      if (d.ice && !rows.some(r => /ice$/.test(r[0]))) rows.push(["1/4+ in. of ice", "Less than a 10% chance"]);
      const main = snow.map(([k]) => k).find(k => CHANCE.slice(0, 2).some(([c]) => at(k, c).length)) || snow.map(([k]) => k).find(k => at(k, "Slight").length);
      const best = main && CHANCE.map(([c]) => at(main, c)).find(x => x.length);
      cards.push({ key: "winter", title: "Snow & ice", level: hit ? `WPC winter storm severity: ${hit[0].toLowerCase()} impacts` : "WPC snow and ice forecast", color: "#5b7fd6",
        states: statesOf(hit ? hit[2] : best, 0.01), text: hit ? hit[1] : "Slick roads possible. Allow extra travel time.", rows, end: d[snow[0][0]].end });
    }
  }
  return { cards, quiet };
}

// ---------------------------------------------------------------- draw
function draw(img, found, fc, now, { cards, quiet }, missing) {
  const W = 1200, TOP = 96, PAD = 20, IW = W - 2 * PAD, S = IW / img.width, IH = img.height * S;
  const active = fc ? new Set(clean(fc).map(f => f.properties && f.properties.prod_type).filter(Boolean)) : null;
  const { areas, block } = found;
  const named = areas.map(a => ({ ...a, t: nameFor(a.k, active) })).filter(a => a.t);

  // Labels: up to 3 areas per alert type, warnings first, then the biggest areas
  const per = {}, pick = [];
  for (const a of named.slice().sort((p, q) => ((tier(p.t) === "Warning") !== (tier(q.t) === "Warning") ? (tier(p.t) === "Warning" ? -1 : 1) : q.n - p.n))) {
    const max = 3, c = per[a.t] || 0;
    if (c >= max || (c && a.n < 120)) continue; per[a.t] = c + 1; pick.push(a);
  }
  const placed = [], leaders = []; let labels = "";
  // does the line from (x1,y1) to (x2,y2) pass through box [x0,y0,x1,y1]? (checked at small steps)
  const segHitsBox = (x1, y1, x2, y2, b) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 4); for (let i = 1; i < n; i++) { const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n; if (x > b[0] + 1 && x < b[2] - 1 && y > b[1] + 1 && y < b[3] - 1) return true; } return false; };
  const covered = (x0, y0, x1, y1) => { // share of the label's area that would hide alert colors or text
    let hit = 0, all = 0;
    for (let y = Math.max(0, y0 / S | 0); y < Math.min(img.height, y1 / S); y += 2) for (let x = Math.max(0, x0 / S | 0); x < Math.min(img.width, x1 / S); x += 2) { all++; hit += block[(y | 0) * img.width + (x | 0)]; }
    return all ? hit / all : 1;
  };
  for (const a of pick.slice(0, 26)) {
    const w = a.t.length * 7.4 + 34, h = 24, ax = a.ax * S, ay = a.ay * S;
    let best = null;
    for (const r of [0, 45, 80, 120, 165, 215]) for (let i = 0; i < (r ? 16 : 1); i++) {
      const ang = (i / 16) * 2 * Math.PI, cx = ax + r * Math.cos(ang) * 1.25, cy = ay + r * Math.sin(ang);
      const x0 = cx - w / 2, y0 = cy - h / 2;
      if (x0 < 4 || y0 < 4 || x0 + w > IW - 4 || y0 + h > IH - 4) continue;
      if (placed.some(p => x0 < p[2] + 5 && x0 + w > p[0] - 5 && y0 < p[3] + 4 && y0 + h > p[1] - 4)) continue;
      // a pointer must not cross another label, and this label must not sit on another pointer
      const ex = Math.min(Math.max(ax, x0), x0 + w), ey = Math.min(Math.max(ay, y0), y0 + h);
      const crossings = placed.filter(p => segHitsBox(ax, ay, ex, ey, p)).length + leaders.filter(L => segHitsBox(...L, [x0, y0, x0 + w, y0 + h])).length;
      const score = covered(x0, y0, x0 + w, y0 + h) * 400 + r * 0.6 + crossings * 250;
      if (!best || score < best.s) best = { s: score, x0, y0, cx, cy };
    }
    if (!best) continue;
    placed.push([best.x0, best.y0, best.x0 + w, best.y0 + h]);
    leaders.push([ax, ay, Math.min(Math.max(ax, best.x0), best.x0 + w), Math.min(Math.max(ay, best.y0), best.y0 + h)]);
    const c = colorOf(a.t) !== "#9aa5b1" ? colorOf(a.t) : PALETTE[a.k].c, far = Math.hypot(best.cx - ax, best.cy - ay) > 14;
    const ex = Math.min(Math.max(ax, best.x0), best.x0 + w), ey = Math.min(Math.max(ay, best.y0), best.y0 + h);
    labels += `${far ? `<line x1="${ax}" y1="${ay}" x2="${ex}" y2="${ey}" stroke="#111" stroke-width="1.6"/><circle cx="${ax}" cy="${ay}" r="3.6" fill="#111" stroke="#fff" stroke-width="1.2"/>` : ""}
      <g><rect x="${best.x0}" y="${best.y0}" width="${w}" height="${h}" rx="5" fill="#fff" fill-opacity="0.96" stroke="#111" stroke-opacity="0.55"/>
      <rect x="${best.x0 + 7}" y="${best.y0 + 6}" width="12" height="12" rx="2" fill="${c}" stroke="#111" stroke-opacity="0.5"/>
      <text x="${best.x0 + 25}" y="${best.y0 + 16.5}" font-size="12.5" font-weight="700" fill="#1f2933">${esc(a.t)}</text></g>`;
  }

  // Key: every alert type found on the map, most serious first
  const keyTypes = [...new Set(named.map(a => a.t))].sort((a, b) => (MARINE_SET.has(a) - MARINE_SET.has(b)) || (rankOf(a) - rankOf(b)));
  const KY0 = TOP + IH + 12; let kx = PAD + 14, ky = KY0 + 24, keySvg = "";
  for (const t of keyTypes) {
    const wi = 24 + t.length * 7.3 + 18; if (kx + wi > W - PAD - 8) { kx = PAD + 14; ky += 24; }
    const c = (ALL.find(x => x[0] === t) || [, "#999"])[1];
    keySvg += `<rect x="${kx}" y="${ky - 11}" width="15" height="13" rx="2" fill="${c}" stroke="#1f2933" stroke-opacity="0.4"/><text x="${kx + 21}" y="${ky}" font-size="13.5" fill="#1f2933">${esc(t)}</text>`; kx += wi;
  }
  const keyEnd = keyTypes.length ? ky + 14 : KY0;

  // Forecast cards, one under another
  let y = keyEnd + 16, cardSvg = "";
  const until = t => new Date(t).toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric" }).replace(",", "") + " CT";
  for (const it of cards) {
    const x = 30, w = W - 60, LX = x + 24, VX = x + 262, where = wrap(listStates(it.states, 20), 100), rows = it.rows.map(([k, v]) => [k, wrap(v, 92)]);
    const h = 62 + where.length * 20 + 30 + rows.reduce((n, r) => n + r[1].length * 20 + 6, 0) + (it.note ? 22 : 0) + 12; let yy = y + 32;
    let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="#fff" stroke="#e2e5e9"/><rect x="${x}" y="${y}" width="8" height="${h}" rx="3" fill="${it.color}"/>
      <text x="${LX}" y="${yy}" font-size="21" font-weight="700" fill="#0f2a3d">${esc(it.title)}</text>${it.end ? `<text x="${x + w - 18}" y="${yy}" text-anchor="end" font-size="14" fill="#5f6b78">Now through ${esc(until(it.end))}</text>` : ""}`;
    yy += 23; s += `<rect x="${LX}" y="${yy - 11}" width="12" height="12" rx="2" fill="${it.color}" stroke="#1f2933" stroke-opacity="0.4"/><text x="${LX + 18}" y="${yy}" font-size="14" font-weight="700" fill="#3a4651">${esc(it.level.toUpperCase())}</text>`;
    for (const l of where) { yy += 20; s += `<text x="${LX}" y="${yy}" font-size="15" font-weight="700" fill="#5f6b78">${esc(l)}</text>`; }
    yy += 27; s += `<text x="${LX}" y="${yy}" font-size="17" fill="#1f2933">${esc(it.text)}</text>`; yy += 6;
    for (const [k, v] of rows) { yy += 6; v.forEach((l, i) => { yy += 20; s += `${i ? "" : `<text x="${LX}" y="${yy}" font-size="14.5" font-weight="700" fill="#0f2a3d">${esc(k)}</text>`}<text x="${VX}" y="${yy}" font-size="14.5" fill="#1f2933">${esc(l)}</text>`; }); }
    if (it.note) { yy += 24; s += `<text x="${LX}" y="${yy}" font-size="13" fill="#5f6b78">${esc(it.note)}</text>`; }
    cardSvg += `<g>${s}</g>`; y += h + 14;
  }
  if (quiet.length) { cardSvg += `<g><rect x="30" y="${y}" width="${W - 60}" height="62" rx="8" fill="#f8fafb" stroke="#e2e5e9"/><text x="54" y="${y + 27}" font-size="17" font-weight="700" fill="#0f2a3d">No significant risk today (SPC and WPC)</text><text x="54" y="${y + 49}" font-size="15" fill="#1f2933">${esc(quiet.join(", "))}</text></g>`; y += 76; }
  const notes = [...(fc ? [] : ["The NWS alert list was not available at build time, so some map labels may be missing."]), ...(missing.length ? wrap(`Not available at build time: ${missing.join(", ")}`, 120) : [])];
  const footY = y + 6, H = footY + 58 + notes.length * 20;
  const date = now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  const b64 = PNG.sync.write(img).toString("base64");
  return { labels: pick.length, keyTypes, svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<rect width="${W}" height="${H}" fill="#f4f6f8"/>
<rect width="${W}" height="${TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">Today's Weather Hazards</text>
<text x="30" y="74" font-size="18" fill="#b9def2">${esc(date)} · Active NWS watches, warnings &amp; advisories</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">Built ${esc(time)} CT</text>
<rect x="${PAD - 2}" y="${TOP - 2}" width="${IW + 4}" height="${keyEnd - TOP + 4}" rx="6" fill="#fff" stroke="#d6dee8"/>
<image x="${PAD}" y="${TOP}" width="${IW}" height="${IH}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${b64}" href="data:image/png;base64,${b64}"/>
<g transform="translate(${PAD} ${TOP})">${labels}</g>
${keySvg}
${cardSvg}
<text x="30" y="${footY + 18}" font-size="14" fill="#5f6b78">Map: National Weather Service. Warning = act now; Watch = be ready; Advisory = use caution. Follow official NWS warnings.</text>
<text x="30" y="${footY + 38}" font-size="14" fill="#5f6b78">Forecast details: NOAA Storm Prediction Center (SPC) and Weather Prediction Center (WPC).</text>
${notes.map((l, i) => `<text x="30" y="${footY + 60 + i * 20}" font-size="14" font-weight="700" fill="#c2410c">${esc(l)}</text>`).join("")}
</svg>` };
}

// ---------------------------------------------------------------- main
const img = await loadMap();
if (!img) { console.error("The NWS hazards map could not be loaded - keeping the previous image."); process.exit(1); }
let fc = null;
try { fc = await getAlertsChecked(WWA, NWS.map(([t]) => t), FIXTURES); } catch (e) { console.warn(`NWS alert list: ${e.message}`); }
const now = FIXTURES && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const { out: forecasts, missing } = await loadForecasts(+now), info = cardsFrom(forecasts);
const out = draw(img, findAreas(img), fc, now, info, missing);
// Saved as impacts.png: it replaces the old 4-panel "Today's Weather Impacts" map everywhere that map was shown.
// (impacts.json keeps the "impacts" and "missing" lists the daily QC check reads.)
writeOutputs(OUT_DIR, "impacts", out.svg, { generated: now.toISOString(), impacts: info.cards, missing: [...(fc ? [] : ["NWS alerts"]), ...missing], types: out.keyTypes });
console.log(`Wrote ${OUT_DIR}/impacts.png  (${out.labels} labels; ${out.keyTypes.join(", ") || "no alerts"})`);
