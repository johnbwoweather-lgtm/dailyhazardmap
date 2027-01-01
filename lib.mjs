// Shared helpers for the BWO impact maps (base map, geometry, fetching, PNG output)
import { geoAlbers, geoPath, geoCentroid, geoArea, geoBounds } from "d3-geo";
import { feature, mesh, merge } from "topojson-client";
import { Resvg } from "@resvg/resvg-js";
import fs from "fs";
import path from "path";

export const TZ = "America/Chicago";
export const MS = "https://mapservices.weather.noaa.gov";
export const BBOX = "&geometry=-125.5,24,-66,49.6&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects";
export const GEO = "&outSR=4326&f=geojson&maxAllowableOffset=0.02&returnGeometry=true";

// ---------- fetching (fixtures dir = offline test mode)
export async function getJSON(name, url, fixtures) {
  if (fixtures) {
    const f = path.join(fixtures, `${name}.json`);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { type: "FeatureCollection", features: [] };
  }
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (j.error) throw new Error(JSON.stringify(j.error)); // NOAA sometimes answers "400 Failed to execute query" for a moment, so try again
      return j;
    } catch (e) {
      console.warn(`${name}: attempt ${attempt} failed: ${e.message}`);
      if (attempt < 4) await new Promise(r => setTimeout(r, (+process.env.RETRY_MS || 5000) * attempt));
    }
  }
  console.warn(`${name}: giving up, drawing without it`);
  return null;
}

// Page through a layer that may return more than one batch of features
export async function getPaged(name, baseUrl, fixtures) {
  if (fixtures) return getJSON(name, "", fixtures);
  const feats = [];
  for (let offset = 0; offset < 20000; offset += 2000) {
    const j = await getJSON(name, `${baseUrl}&orderByFields=objectid&resultOffset=${offset}&resultRecordCount=2000`);
    if (!j) return feats.length ? { type: "FeatureCollection", features: feats } : null;
    feats.push(...(j.features || []));
    if (!(j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit))) break;
  }
  return { type: "FeatureCollection", features: feats };
}

// ---------- NWS alerts, with a safety check
// NOAA's map service sometimes answers "no alerts" for a few minutes while it reloads its data, which
// would draw a false "all clear". So an empty or missing answer is tried again, then checked against a
// second source (api.weather.gov). If the two don't agree, the script stops and the last map is kept.
const LOWER48 = new Set("AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
export const ALERTS_UNCONFIRMED = 3; // exit code the workflow looks for
const PAUSE = +(process.env.ALERT_RETRY_MS || 20000);

// How many of these alert types api.weather.gov has in effect for the lower 48 (null = no answer)
async function countActiveAlerts(types) {
  const j = await getJSON("api.weather.gov", "https://api.weather.gov/alerts/active?status=actual&message_type=alert,update");
  if (!j || !Array.isArray(j.features)) return null;
  const want = new Set(types);
  return j.features.filter(({ properties: p }) => p && want.has(p.event)
    && !(Date.parse(p.ends || p.expires) < Date.now())
    && ((p.geocode && p.geocode.UGC) || []).some(u => LOWER48.has(u.slice(0, 2)))).length;
}

export async function getAlertsChecked(baseUrl, types, fixtures) {
  if (fixtures) return getJSON("wwa", "", fixtures);
  let fc = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    fc = await getPaged("wwa", baseUrl);
    if (fc && fc.features.length) return fc;
    console.warn(`wwa: ${fc ? "empty alert list" : "no answer"} (try ${attempt} of 3)`);
    if (attempt < 3) await new Promise(r => setTimeout(r, PAUSE));
  }
  const n = await countActiveAlerts(types);
  if (n === 0) { console.log("wwa: api.weather.gov also has no alerts of these types, so it really is quiet"); return { type: "FeatureCollection", features: [] }; }
  console.log(`::error::NWS alerts could not be confirmed (map service: ${fc ? "empty list" : "no answer"}; api.weather.gov: ${n === null ? "no answer" : n + " alerts"}). Keeping the previous map.`);
  process.exit(ALERTS_UNCONFIRMED);
}

// ---------- geometry
const ringArea = r => { let a = 0; for (let i = 0, n = r.length - 1; i < n; i++) a += (r[i + 1][0] - r[i][0]) * (r[i + 1][1] + r[i][1]); return a; }; // >0 = clockwise
// Drop slivers: rings with fewer than 4 points or (almost) no area. NOAA data contains these,
// and the map library can mistake them for "everything except this sliver", painting the whole map.
const goodRing = r => r && r.length >= 4 && Math.abs(ringArea(r)) > 1e-6;
function fixPoly(rings) {
  if (!goodRing(rings[0])) return null;
  return rings.filter(goodRing).map((r, i) => { const cw = ringArea(r) > 0; return (i === 0) === cw ? r : r.slice().reverse(); });
}
function fixFeature(f) {
  const g = f && f.geometry; if (!g) return null;
  let polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : null;
  if (!polys) return null;
  polys = polys.map(fixPoly).filter(Boolean);
  if (!polys.length) return null;
  f.geometry = polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
  // Safety net: anything bigger than the whole lower 48 (~0.25 steradians) is inside-out; flip it or drop it
  if (geoArea(f) > 2 * Math.PI) f.geometry.coordinates = f.geometry.type === "Polygon" ? f.geometry.coordinates.map(r => r.slice().reverse()) : f.geometry.coordinates.map(p => p.map(r => r.slice().reverse()));
  if (geoArea(f) > 0.6) return null;
  return f;
}
const inLower48 = f => { const [x, y] = geoCentroid(f); return x > -126 && x < -65 && y > 23.5 && y < 50; };
export const clean = fc => (fc && fc.features ? fc.features.map(fixFeature).filter(f => f && inLower48(f)) : []);

// ---------- base map
const us = JSON.parse(fs.readFileSync(new URL("./node_modules/us-atlas/states-10m.json", import.meta.url)));
const SKIP = new Set(["02", "15", "60", "66", "69", "72", "78"]);
const stateGeoms = us.objects.states.geometries.filter(g => !SKIP.has(g.id));
export const nation = merge(us, stateGeoms);
export const borders = mesh(us, { type: "GeometryCollection", geometries: stateGeoms }, (a, b) => a !== b);
const states = feature(us, { type: "GeometryCollection", geometries: stateGeoms }).features;
const ABBR = { "01":"AL","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY" };
// Fast flat-map point-in-polygon against simplified state outlines (even-odd rule; holes handled)
function pip(rings, x, y) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const decimate = (r, max = 500) => { if (r.length <= max) return r; const k = Math.ceil(r.length / max); const o = r.filter((_, i) => i % k === 0); o.push(r[0]); return o; };
const polysOf = g => g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
const bboxOf = rings => { let x0 = 180, y0 = 90, x1 = -180, y1 = -90; for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
const statePolys = states.flatMap(s => polysOf(s.geometry).map(p => { const rings = p.map(r => decimate(r)); return { id: s.id, rings, b: bboxOf(rings) }; }));
function stateAt(x, y) {
  for (const sp of statePolys) {
    const b = sp.b; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (pip(sp.rings, x, y)) return sp.id;
  }
  return null;
}
// Area (in grid cells) of one feature that falls in each state; cached because the same shape is reused
const weightCache = new WeakMap();
function featureWeights(f) {
  if (weightCache.has(f)) return weightCache.get(f);
  const out = new Map();
  for (const p of polysOf(f.geometry)) {
    const [x0, y0, x1, y1] = bboxOf(p);
    const step = Math.max(0.03, Math.sqrt(((x1 - x0) * (y1 - y0)) / 900)); // fine enough that a narrow band is not missed in any state
    let hits = 0;
    for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) {
      if (!pip(p, x, y)) continue; hits++;
      const id = stateAt(x, y); if (id) out.set(id, (out.get(id) || 0) + step * step);
    }
    if (!hits) { // tiny polygon: use its middle
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, id = stateAt(cx, cy);
      if (id) out.set(id, (out.get(id) || 0) + Math.max(0.0009, (x1 - x0) * (y1 - y0) / 2));
    }
  }
  weightCache.set(f, out);
  return out;
}
// Even spots across every state (about 60 each), used to find states that an area covers
const stateSpots = states.map(s => {
  const mine = statePolys.filter(p => p.id === s.id), x0 = Math.min(...mine.map(p => p.b[0])), y0 = Math.min(...mine.map(p => p.b[1])), x1 = Math.max(...mine.map(p => p.b[2])), y1 = Math.max(...mine.map(p => p.b[3]));
  const step = Math.sqrt((x1 - x0) * (y1 - y0) / 100), pts = [];
  for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) if (mine.some(p => pip(p.rings, x, y))) pts.push([x, y]);
  return { id: s.id, pts };
});
// States with at least a tenth of their land inside the polygons
function statesCovered(feats) {
  const polys = [...new Set(feats)].flatMap(f => polysOf(f.geometry)).map(p => ({ p, b: bboxOf(p) }));
  return stateSpots.filter(({ pts }) => pts.length && pts.filter(([x, y]) => polys.some(({ p, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && pip(p, x, y))).length >= pts.length * 0.1).map(s => s.id);
}
// States holding at least `minShare` of the polygons' area, plus every state that is at least a tenth covered
export function statesOf(feats, minShare = 0.04) {
  const count = new Map(); let total = 0;
  for (const f of new Set(feats)) for (const [id, w] of featureWeights(f)) { count.set(id, (count.get(id) || 0) + w); total += w; }
  const ids = new Set([...[...count].filter(([, c]) => c / total >= minShare).map(([id]) => id), ...statesCovered(feats)]);
  return [...ids].map(id => ABBR[id]).filter(Boolean).sort();
}
export const listStates = (arr, max = 12) => arr.length <= max ? arr.join(", ") : `${arr.slice(0, max).join(", ")} +${arr.length - max} more`;

export function makeProjection(W, top, h) {
  const proj = geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5])
    .fitExtent([[70, top + 16], [W - 70, top + h - 60]], nation);
  return geoPath(proj);
}

// ---------- boxes (one map per hazard), shared by today's map and the extended outlooks
// With an odd number of boxes one is full width: always rain or snow if there is any, never wind.
// Returns rows of items; the wide box comes first. "ranked" is most significant first.
export function boxRows(ranked, keyOf) {
  if (ranked.length < 3) return ranked.length ? [ranked] : [];
  const list = ranked.slice(), rows = [];
  if (list.length % 2) {
    let k = list.findIndex(r => ["flood", "winter"].includes(keyOf(r)));
    if (k < 0) k = Math.max(0, list.findIndex(r => keyOf(r) !== "wind"));
    rows.push(list.splice(k, 1));
  }
  while (list.length) rows.push(list.splice(0, 2));
  return rows;
}
// Zoom a box to its hazard areas (plus a margin): never tighter than ~14 x 8 degrees, never wider than the lower 48.
// Wide boxes show more land on either side instead of empty ocean.
export function boxPath(feats, x, y, w, h) {
  let [[lo0, la0], [lo1, la1]] = geoBounds({ type: "FeatureCollection", features: feats });
  const E = [-125.5, -66.5], N = [24, 49.6];
  const grow = (a0, a1, min) => { const m = (a0 + a1) / 2, d = Math.max(a1 - a0, min) / 2; return [m - d, m + d]; };
  const slide = (a, b, [mn, mx]) => { if (a < mn) { b += mn - a; a = mn; } if (b > mx) { a -= b - mx; b = mx; } return [Math.max(a, mn), b]; };
  [la0, la1] = slide(...grow(la0 - 1.2, la1 + 1.2, 8), N);
  [lo0, lo1] = slide(...grow(lo0 - 1.5, lo1 + 1.5, Math.max(14, (la1 - la0) * (w / h) / 0.78)), E);
  const box = []; for (let i = 0; i <= 8; i++) { const t = i / 8; box.push([lo0 + (lo1 - lo0) * t, la0], [lo0 + (lo1 - lo0) * t, la1], [lo0, la0 + (la1 - la0) * t], [lo1, la0 + (la1 - la0) * t]); }
  return geoPath(geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5])
    .fitExtent([[x + 10, y + 6], [x + w - 10, y + h - 8]], { type: "MultiPoint", coordinates: box }));
}

// ---------- labels on the box maps
// Puts each label (name over dates) beside its area, off the color shading when there is room, with a pointer line back to it.
// items: { cx, cy, name, md, ink } most important first; shapes: svg path data of everything shaded; box: [x, y, w, h] labels may use
export function placeLabels(items, shapes, box, max) {
  const [x, y, w, h] = box.map(Math.round), placed = [], lines = []; let out = "";
  // picture of the shaded areas, to see which spots are covered
  const img = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}"><path d="${shapes}" stroke="#000" stroke-width="3"/></svg>`).render(), px = img.pixels;
  const shaded = (a, b) => { a = Math.round(a - x); b = Math.round(b - y); return a >= 0 && b >= 0 && a < w && b < h && px[(b * w + a) * 4 + 3] > 100; };
  const share = (x0, y0, bw, bh) => { let n = 0, hit = 0; for (let b = y0; b <= y0 + bh; b += 4) for (let a = x0; a <= x0 + bw; a += 4) { n++; hit += shaded(a, b); } return hit / n; };
  const hits = ([x1, y1, x2, y2], [bx, by, bw, bh]) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 3); for (let i = 0; i <= n; i++) { const a = x1 + (x2 - x1) * i / n, b = y1 + (y2 - y1) * i / n; if (a > bx && a < bx + bw && b > by && b < by + bh) return true; } return false; };
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const cross = (l, m) => { const [a, b, c, d] = [[l[0], l[1]], [l[2], l[3]], [m[0], m[1]], [m[2], m[3]]]; return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0; };
  for (const it of items) {
    if (placed.length >= max) break;
    // the pointer must end on the shading: use the middle of the area, or the nearest shaded spot to it
    let ax = it.cx, ay = it.cy;
    if (!shaded(ax, ay)) search: for (let r = 2; r <= 60; r += 2) for (let i = 0; i < 24; i++) { const t = i * Math.PI / 12, a = it.cx + r * Math.cos(t), b = it.cy + r * Math.sin(t); if (shaded(a, b)) { ax = a; ay = b; break search; } }
    if (ax < x || ay < y || ax > x + w || ay > y + h) continue;
    const bw = Math.max(it.name.length, it.md.length) * 7.6 + 8, bh = 32; let best = null;
    for (let r = 0; r <= 190; r += r < 40 ? 20 : 12) for (let i = 0; i < (r ? 24 : 1); i++) {
      // distance is measured from the label's edge, so wide labels can sit right beside an area
      const t = i * Math.PI / 12, c = Math.cos(t), v = Math.sin(t), bx = ax + c * (r + (r ? Math.abs(c) * bw / 2 : 0)) - bw / 2, by = ay + v * (r + (r ? Math.abs(v) * bh / 2 : 0)) - bh / 2;
      if (bx < x + 4 || by < y + 2 || bx + bw > x + w - 4 || by + bh > y + h) continue;
      if (placed.some(q => bx < q[0] + q[2] + 3 && q[0] < bx + bw + 3 && by < q[1] + q[3] + 2 && q[1] < by + bh + 2)) continue;
      const ex = Math.min(Math.max(ax, bx), bx + bw), ey = Math.min(Math.max(ay, by), by + bh), line = [ax, ay, ex, ey];
      const score = share(bx, by, bw, bh) * 260 + r + 200 * placed.filter(q => hits(line, q)).length + 200 * lines.filter(l => hits(l, [bx, by, bw, bh])).length + 60 * lines.filter(l => cross(l, line)).length;
      if (!best || score < best.score) best = { score, bx, by, line };
    }
    if (!best || best.score > 330) continue;                 // no readable spot
    const { bx, by, line } = best, tx = bx + bw / 2; placed.push([bx, by, bw, bh]);
    if (Math.hypot(line[2] - line[0], line[3] - line[1]) > 8) { lines.push(line);
      out += `<line x1="${line[0].toFixed(1)}" y1="${line[1].toFixed(1)}" x2="${line[2].toFixed(1)}" y2="${line[3].toFixed(1)}" stroke="#0f2a3d" stroke-width="1.2"/><circle cx="${line[0].toFixed(1)}" cy="${line[1].toFixed(1)}" r="2.8" fill="#0f2a3d" stroke="#fff" stroke-width="1"/>`; }
    out += `<g font-weight="700" text-anchor="middle" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke" font-size="12.5"><text x="${tx.toFixed(1)}" y="${(by + 13).toFixed(1)}" fill="#0f2a3d">${esc(it.name)}</text><text x="${tx.toFixed(1)}" y="${(by + 28).toFixed(1)}" fill="${it.ink || "#0f2a3d"}">${esc(it.md)}</text></g>`;
  }
  return out;
}

// ---------- key strip under a box map: items { text, fill, opacity, line }, wrapped onto as many rows as needed
const keyLayout = (items, w) => { const out = []; let x = 14, row = 0;
  for (const it of items) { const iw = 24 + it.text.length * 7.7 + 18; if (x > 14 && x + iw > w - 4) { x = 14; row++; } out.push({ it, x, row }); x += iw; }
  return { out, rows: row + 1 }; };
export const keyHeight = (items, w) => keyLayout(items, w).rows * 22 + 12;
export function keyRows(x, y, w, h, items) {
  return keyLayout(items, w).out.map(({ it, x: dx, row }) => `<rect x="${x + dx}" y="${y + 10 + row * 22}" width="15" height="13" rx="2" fill="${it.fill}" fill-opacity="${it.opacity ?? 1}" stroke="${it.line}" stroke-width="1.5"/><text x="${x + dx + 22}" y="${y + 21 + row * 22}" font-size="13" fill="#1f2933">${esc(it.text)}</text>`).join("");
}

// ---------- text + output
export const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
export function wrap(text, max) {
  const words = String(text).split(" "); const lines = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim()); return lines;
}
// Fonts: bundled files in ./fonts if they were uploaded, plus the computer's own fonts as a backup
export function fontOptions() {
  const dir = new URL("./fonts/", import.meta.url).pathname;
  const files = ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map(f => dir + f).filter(f => fs.existsSync(f));
  if (!files.length) console.warn("fonts/ folder not found - using system fonts");
  return { loadSystemFonts: true, fontFiles: files, defaultFontFamily: "DejaVu Sans" };
}
const INDEX_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>BWO Weather Impacts</title>
<style>body{margin:0;padding:16px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933}main{max-width:800px;margin:0 auto}
img{display:block;width:100%;height:auto;border-radius:8px;margin-bottom:8px}h2{font-size:18px;color:#0f2a3d;margin:18px 0 8px}p{font-size:13px;color:#5f6b78}</style></head>
<body><main><h2>Today's weather hazards</h2><img class="map" data-src="impacts.png" alt="NWS map of active watches, warnings and advisories, labeled, with what each means">
<h2>Week ahead</h2><img class="map" data-src="week.png" alt="Map and day-by-day summary of weather hazards for the next seven days">
<h2>Days 3–7</h2><img class="map" data-src="days3-7.png" alt="Days 3 to 7 hazards outlook map and summary">
<h2>Days 8–14</h2><img class="map" data-src="days8-14.png" alt="Days 8 to 14 hazards outlook map and summary">
<p>Updated automatically each morning from NOAA Storm Prediction Center, Weather Prediction Center and National Weather Service data.</p></main>
<script>document.querySelectorAll("img.map").forEach(function(i){i.src=i.dataset.src+"?t="+Date.now();});</script></body></html>
`;
export function writeOutputs(dir, base, svg, json) {
  fs.mkdirSync(dir, { recursive: true });
  const idx = path.join(dir, "index.html"); fs.writeFileSync(idx, INDEX_HTML); // web page, in case docs/ wasn't uploaded
  fs.writeFileSync(path.join(dir, `${base}.svg`), svg);
  const png = new Resvg(svg, { fitTo: { mode: "width", value: 1600 }, font: fontOptions() }).render().asPng();
  fs.writeFileSync(path.join(dir, `${base}.png`), png);
  if (json) fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(json, null, 2));
}
