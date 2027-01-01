// BWO Today's Weather Hazards
// Takes the official NWS watches/warnings/advisories map (forecast.weather.gov/wwamap/png/US.png, mirrored to
// docs/mirror/all_haz.png) and draws labels on it for each alert area and a key. Alert areas are found by their official NWS colors in the picture itself, so the labels line
// up with the map exactly; the NWS alert list says which alert each color is and which states it covers.
//   node hazards.mjs                          -> live data, writes docs/impacts.png (replaces the old 4-panel map)
//   node hazards.mjs --fixtures DIR           -> reads DIR/wwa.json and DIR/all_haz.png (for testing)
import fs from "fs";
import path from "path";
import { PNG } from "pngjs";
import { MS, BBOX, GEO, TZ, getAlertsChecked, clean, esc, writeOutputs } from "./lib.mjs";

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

// Left off the labels and key on purpose. They stay visible on the NWS map itself.
//   ocean (marine) alerts; coastal flood and surf alerts; dense and freezing fog; frost and freeze; air quality;
//   wind advisories and High Wind Watches (High Wind Warnings are kept);
//   every flood alert except Flash Flood Warnings; Severe Thunderstorm Warnings; Winter Storm Watches; Cold Weather Advisories
const LEFT_OFF = /^(Dense|Freezing) Fog|Freeze |^Frost |^Air Quality|^(Lake )?Wind Advisory$|^High Wind Watch$|^Flood |^Flash Flood Watch$|^Severe Thunderstorm Warning$|^Cold Weather Advisory$|^Winter Storm Watch$/;
// Warnings only: watches, advisories, alerts and statements are never labeled or listed in the key
const SKIP = t => !/Warning$/.test(t) || MARINE_SET.has(t) || COASTAL.test(t) || LEFT_OFF.test(t);
// Which alert a color stands for: the most serious one in the NWS alert list (never a skipped one)
function nameFor(k, active) {
  const types = PALETTE[k].types.filter(t => !SKIP(t));
  const on = types.filter(t => active && active.has(t)).sort((a, b) => rankOf(a) - rankOf(b));
  if (on.length) return on[0];
  if (!types.length || PALETTE[k].types.some(SKIP)) return null; // a color shared with a skipped alert: only name it when the alert list confirms it
  return active ? null : types[0];
}

// ---------------------------------------------------------------- draw
function draw(img, found, fc, now) {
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

  const note = fc ? "" : "The NWS alert list was not available at build time, so some map labels may be missing.";
  const H = keyEnd + 18 + (note ? 26 : 0);
  const date = now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  const b64 = PNG.sync.write(img).toString("base64");
  return { labels: pick.length, keyTypes, svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<rect width="${W}" height="${H}" fill="#f4f6f8"/>
<rect width="${W}" height="${TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">Today's Weather Hazards</text>
<text x="30" y="74" font-size="18" fill="#b9def2">${esc(date)} · Active NWS Watches, Warnings &amp; Advisories</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">Built ${esc(time)} CT</text>
<rect x="${PAD - 2}" y="${TOP - 2}" width="${IW + 4}" height="${keyEnd - TOP + 4}" rx="6" fill="#fff" stroke="#d6dee8"/>
<image x="${PAD}" y="${TOP}" width="${IW}" height="${IH}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${b64}" href="data:image/png;base64,${b64}"/>
<g transform="translate(${PAD} ${TOP})">${labels}</g>
${keySvg}
${note ? `<text x="30" y="${keyEnd + 26}" font-size="14" font-weight="700" fill="#c2410c">${esc(note)}</text>` : ""}
</svg>` };
}

// ---------------------------------------------------------------- main
const img = await loadMap();
if (!img) { console.error("The NWS hazards map could not be loaded - keeping the previous image."); process.exit(1); }
let fc = null;
try { fc = await getAlertsChecked(WWA, NWS.map(([t]) => t), FIXTURES); } catch (e) { console.warn(`NWS alert list: ${e.message}`); }
const now = FIXTURES && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const out = draw(img, findAreas(img), fc, now);
// Saved as impacts.png: it replaces the old 4-panel "Today's Weather Impacts" map everywhere that map was shown.
// (impacts.json keeps the "impacts" and "missing" lists the daily QC check reads.)
writeOutputs(OUT_DIR, "impacts", out.svg, { generated: now.toISOString(), impacts: out.keyTypes.map(t => ({ title: t })), missing: fc ? [] : ["NWS alerts"], types: out.keyTypes });
console.log(`Wrote ${OUT_DIR}/impacts.png  (${out.labels} labels; ${out.keyTypes.join(", ") || "no alerts"})`);
