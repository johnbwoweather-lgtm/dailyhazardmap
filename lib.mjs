// Shared helpers for the BWO impact maps (base map, geometry, fetching, PNG output)
import { geoAlbers, geoPath, geoCentroid } from "d3-geo";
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
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (j.error) { if (j.error.code >= 400 && j.error.code < 500) { console.warn(`${name}: ${JSON.stringify(j.error)}`); return null; } throw new Error(JSON.stringify(j.error)); }
      return j;
    } catch (e) {
      console.warn(`${name}: attempt ${attempt} failed: ${e.message}`);
      await new Promise(r => setTimeout(r, 4000 * attempt));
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

// ---------- geometry
const ringArea = r => { let a = 0; for (let i = 0, n = r.length - 1; i < n; i++) a += (r[i + 1][0] - r[i][0]) * (r[i + 1][1] + r[i][1]); return a; };
const rewindPoly = rings => rings.map((r, i) => { const cw = ringArea(r) > 0; return (i === 0) === cw ? r : r.slice().reverse(); });
function rewind(f) {
  const g = f && f.geometry; if (!g) return null;
  if (g.type === "Polygon") g.coordinates = rewindPoly(g.coordinates);
  else if (g.type === "MultiPolygon") g.coordinates = g.coordinates.map(rewindPoly);
  else return null;
  return f;
}
const inLower48 = f => { const [x, y] = geoCentroid(f); return x > -126 && x < -65 && y > 23.5 && y < 50; };
export const clean = fc => (fc && fc.features ? fc.features.map(rewind).filter(f => f && inLower48(f)) : []);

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
    const step = Math.max(0.03, Math.sqrt(((x1 - x0) * (y1 - y0)) / 30)); // at most ~30 sample points per polygon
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
// States holding at least `minShare` of the polygons' area
export function statesOf(feats, minShare = 0.04) {
  const count = new Map(); let total = 0;
  for (const f of new Set(feats)) for (const [id, w] of featureWeights(f)) { count.set(id, (count.get(id) || 0) + w); total += w; }
  return [...count].filter(([, c]) => c / total >= minShare).map(([id]) => ABBR[id]).filter(Boolean).sort();
}
export const listStates = (arr, max = 12) => arr.length <= max ? arr.join(", ") : `${arr.slice(0, max).join(", ")} +${arr.length - max} more`;

export function makeProjection(W, top, h) {
  const proj = geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5])
    .fitExtent([[70, top + 16], [W - 70, top + h - 60]], nation);
  return geoPath(proj);
}

// ---------- text + output
export const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
export function wrap(text, max) {
  const words = String(text).split(" "); const lines = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim()); return lines;
}
export function writeOutputs(dir, base, svg, json) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${base}.svg`), svg);
  const fontDir = new URL("./fonts/", import.meta.url).pathname;
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: 1600 },
    font: { loadSystemFonts: false, fontFiles: [fontDir + "DejaVuSans.ttf", fontDir + "DejaVuSans-Bold.ttf"], defaultFontFamily: "DejaVu Sans" },
  }).render().asPng();
  fs.writeFileSync(path.join(dir, `${base}.png`), png);
  if (json) fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(json, null, 2));
}
