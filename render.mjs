// BWO daily weather impacts map
// Pulls today's NOAA outlooks and active NWS alerts and draws one summary image.
//   node render.mjs                 -> live data, writes docs/impacts.png
//   node render.mjs --fixtures DIR  -> reads saved JSON files instead (for testing)
import { geoAlbers, geoPath, geoContains, geoCentroid, geoBounds } from "d3-geo";
import { feature, mesh, merge } from "topojson-client";
import { Resvg } from "@resvg/resvg-js";
import fs from "fs";
import path from "path";
import { statesOf, listStates, clean, writeOutputs } from "./lib.mjs";

const OUT_DIR = "docs";
const args = process.argv.slice(2);
const FIXTURES = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const TZ = "America/Chicago";

// ---------------------------------------------------------------- data sources
const MS = "https://mapservices.weather.noaa.gov";
const BBOX = "&geometry=-125.5,24,-66,49.6&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects";
const Q = "&outSR=4326&f=geojson&maxAllowableOffset=0.02&returnGeometry=true";
const SOURCES = {
  spc: `${MS}/vector/rest/services/outlooks/SPC_wx_outlks/MapServer/1/query?where=1%3D1&outFields=label,label2,dn,valid,expire${Q}`,
  ero: `${MS}/vector/rest/services/hazards/wpc_precip_hazards/MapServer/0/query?where=1%3D1&outFields=outlook,dn,valid_time${Q}`,
  fire: `${MS}/vector/rest/services/fire_weather/SPC_firewx/MapServer/1/query?where=1%3D1&outFields=*${Q}`,
  wwa: `${MS}/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query?outFields=prod_type${BBOX}${Q}`,
};

// NWS alert types we care about, grouped into impact categories (most severe first)
const ALERT_GROUPS = {
  tropical: ["Hurricane Warning", "Storm Surge Warning", "Hurricane Watch", "Tropical Storm Warning", "Storm Surge Watch", "Tropical Storm Watch"],
  severe: ["Tornado Watch", "Severe Thunderstorm Watch"],
  flood: ["Flash Flood Warning", "Flood Warning", "Flood Watch"],
  winter: ["Blizzard Warning", "Ice Storm Warning", "Winter Storm Warning", "Lake Effect Snow Warning", "Winter Storm Watch", "Winter Weather Advisory"],
  cold: ["Extreme Cold Warning", "Extreme Cold Watch", "Hard Freeze Warning", "Freeze Warning", "Cold Weather Advisory"],
  heat: ["Extreme Heat Warning", "Excessive Heat Warning", "Extreme Heat Watch", "Heat Advisory"],
  wind: ["Extreme Wind Warning", "High Wind Warning", "High Wind Watch", "Wind Advisory"],
  fire: ["Red Flag Warning", "Fire Weather Watch"],
  coastal: ["Coastal Flood Warning", "High Surf Warning", "Coastal Flood Advisory", "High Surf Advisory"],
  fog: ["Dense Fog Advisory", "Freezing Fog Advisory"],
};
const ALL_ALERTS = Object.values(ALERT_GROUPS).flat();

// ---------------------------------------------------------------- fetching
async function getJSON(name, url) {
  if (FIXTURES) {
    const f = path.join(FIXTURES, `${name}.json`);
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
  return null; // null = source unavailable (shown as a note on the image)
}

async function getAlerts() {
  const where = encodeURIComponent(`prod_type IN (${ALL_ALERTS.map(a => `'${a}'`).join(",")})`);
  if (FIXTURES) return getJSON("wwa", "");
  const feats = [];
  for (let offset = 0; offset < 20000; offset += 2000) {
    const j = await getJSON("wwa", `${SOURCES.wwa}&where=${where}&orderByFields=objectid&resultOffset=${offset}&resultRecordCount=2000`);
    if (!j) return feats.length ? { type: "FeatureCollection", features: feats } : null;
    feats.push(...(j.features || []));
    const more = j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit);
    if (!more) break;
  }
  return { type: "FeatureCollection", features: feats };
}

// ---------------------------------------------------------------- geometry helpers

// ---------------------------------------------------------------- base map
const us = JSON.parse(fs.readFileSync(new URL("./node_modules/us-atlas/states-10m.json", import.meta.url)));
const SKIP = new Set(["02", "15", "60", "66", "69", "72", "78"]);
const stateGeoms = us.objects.states.geometries.filter(g => !SKIP.has(g.id));
const nation = merge(us, stateGeoms);
const borders = mesh(us, { type: "GeometryCollection", geometries: stateGeoms }, (a, b) => a !== b);
const states = feature(us, { type: "GeometryCollection", geometries: stateGeoms }).features;
const ABBR = { "01":"AL","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY" };


// ---------------------------------------------------------------- build the impact list
const COLORS = {
  severe: "#e8a800", severeLow: "#5aa95a", tropical: "#d7263d", flood: "#1f8fcf", winter: "#5b7fd6",
  cold: "#3fb7c9", heat: "#e4572e", wind: "#b8894a", fire: "#d9480f", coastal: "#8e44ad", fog: "#8a96a3",
};
const SPC_RANK = { MRGL: 1, SLGT: 2, ENH: 3, MDT: 4, HIGH: 5 };
const SPC_NAME = { MRGL: "Marginal", SLGT: "Slight", ENH: "Enhanced", MDT: "Moderate", HIGH: "High" };
const SPC_TEXT = {
  MRGL: "Isolated severe storms possible.", SLGT: "Scattered severe storms possible.",
  ENH: "Numerous severe storms possible.", MDT: "Widespread severe storms likely.",
  HIGH: "Widespread, intense severe storms expected. Take action now to be ready.",
};
const ERO_RANK = s => /high/i.test(s) ? 4 : /moderate/i.test(s) ? 3 : /slight/i.test(s) ? 2 : /marginal/i.test(s) ? 1 : 0;
const ERO_TEXT = ["", "Isolated flash flooding possible.", "Scattered flash flooding possible.", "Numerous flash floods likely.", "Widespread, dangerous flash flooding expected."];
const ERO_NAME = ["", "Marginal", "Slight", "Moderate", "High"];
const FIRE_LEVEL = f => { const p = f.properties || {}; const s = `${p.label || ""} ${p.label2 || ""}`.toUpperCase(); const dn = +p.dn;
  if (/EXTREM/.test(s) || dn === 10) return 3; if (/CRIT/.test(s) || dn === 8) return 2; if (/ELEV/.test(s) || dn === 5) return 1; return 0; };

function build(data) {
  const impacts = [], layers = [], quiet = [], missing = [];
  const alerts = data.wwa ? clean(data.wwa) : null;
  if (!alerts) missing.push("NWS alerts");
  const byType = t => (alerts || []).filter(f => f.properties && f.properties.prod_type === t);
  const top = group => { for (const t of ALERT_GROUPS[group]) { const f = byType(t); if (f.length) return { type: t, feats: f }; } return null; };
  const groupFeats = group => ALERT_GROUPS[group].flatMap(byType);

  // Tropical
  const trop = top("tropical");
  if (trop) { const all = groupFeats("tropical");
    impacts.push({ key: "tropical", title: "Tropical storm threat", level: trop.type, states: statesOf(all), text: `${plural(trop.type)} in effect. Follow local officials' instructions.`, tagFeats: trop.feats });
    layers.push({ key: "tropical", feats: all, opacity: 0.45 }); }

  // Severe storms (SPC Day 1 + watches)
  if (data.spc) {
    const spc = clean(data.spc).filter(f => SPC_RANK[(f.properties.label || "").toUpperCase()]);
    if (spc.length) {
      spc.sort((a, b) => SPC_RANK[a.properties.label] - SPC_RANK[b.properties.label]);
      const best = spc[spc.length - 1].properties.label;
      const topStates = statesOf(spc.filter(f => f.properties.label === best), 0.15);
      const watch = top("severe");
      let text = `${SPC_TEXT[best]} Highest risk: ${listStates(topStates, 8)} (${SPC_NAME[best]}).`;
      if (watch) text += ` ${watch.type} in effect for ${listStates(statesOf(watch.feats), 6)}.`;
      impacts.push({ key: "severe", title: "Severe storms", level: `${SPC_NAME[best]} risk`, states: statesOf(spc), text, color: SPC_RANK[best] >= 2 ? COLORS.severe : COLORS.severeLow, tagFeats: spc.filter(f => f.properties.label === best) });
      for (const f of spc) layers.push({ key: "severe", feats: [f], fill: SPC_RANK[f.properties.label] >= 2 ? spcColor(f.properties.label) : COLORS.severeLow, opacity: SPC_RANK[f.properties.label] >= 2 ? 0.8 : 0.4 });
    } else quiet.push("severe storms");
  } else missing.push("SPC severe outlook");

  // Flooding (WPC ERO + flood alerts)
  const floodAlert = top("flood");
  let ero = [];
  if (data.ero) ero = clean(data.ero).filter(f => ERO_RANK(f.properties.outlook) > 0); else missing.push("WPC rainfall outlook");
  if (ero.length || floodAlert) {
    const best = ero.reduce((m, f) => Math.max(m, ERO_RANK(f.properties.outlook)), 0);
    let text = best ? `${ERO_TEXT[best]}` : "";
    if (floodAlert) text += `${text ? " " : ""}${plural(floodAlert.type)} in effect.`;
    const fFeats = groupFeats("flood");
    const fTag = best ? ero.filter(f => ERO_RANK(f.properties.outlook) === best) : floodAlert.feats;
    impacts.push({ key: "flood", title: "Flooding", level: best ? `${ERO_NAME[best]} risk` : floodAlert.type, states: statesOf([...ero, ...fFeats]), text, tagFeats: fTag });
    layers.push({ key: "flood", feats: [...ero, ...fFeats], opacity: 0.45 });
  } else if (data.ero) quiet.push("flash flooding");

  // Alert-only categories
  const simple = [
    ["winter", "Winter weather", t => /Blizzard|Ice Storm|Warning/.test(t) ? "Snow and ice will make travel hazardous." : /Watch/.test(t) ? "A significant winter storm is possible." : "Slick roads possible. Allow extra travel time."],
    ["cold", "Dangerous cold", t => /Extreme/.test(t) ? "Dangerously cold wind chills. Limit time outdoors." : /Freeze/.test(t) ? "Freezing temperatures. Protect plants, pets and pipes." : "Cold wind chills. Dress in layers."],
    ["heat", "Dangerous heat", t => /Extreme|Excessive/.test(t) ? "Dangerous heat. Limit outdoor activity and stay hydrated." : "Hot conditions. Take breaks and drink water."],
    ["wind", "Strong winds", t => /High|Extreme/.test(t) ? "Damaging winds possible. Secure loose objects; travel may be difficult for high-profile vehicles." : "Gusty winds. Secure loose objects."],
    ["coastal", "Coastal flooding & high surf", t => /Warning/.test(t) ? "Coastal flooding or dangerous surf expected." : "Minor coastal flooding or rough surf possible."],
    ["fog", "Dense fog", () => "Reduced visibility. Slow down and use low-beam headlights."],
  ];
  for (const [key, title, msg] of simple) {
    const t = top(key);
    if (!t) { const m = new Date().getUTCMonth() + 1; const inSeason = key === "winter" ? (m >= 10 || m <= 4) : key === "heat" ? (m >= 5 && m <= 9) : false; if (alerts && inSeason) quiet.push(title.toLowerCase()); continue; }
    const all = groupFeats(key);
    impacts.push({ key, title, level: t.type, states: statesOf(all), text: msg(t.type), tagFeats: t.feats });
    layers.push({ key, feats: all, opacity: key === "wind" ? 0.3 : 0.45, hatch: key === "wind" });
  }

  // Fire (SPC Day 1 fire outlook + Red Flag Warnings)
  const fireAlert = top("fire");
  let fire = [];
  if (data.fire) fire = clean(data.fire).filter(f => FIRE_LEVEL(f) > 0); else missing.push("SPC fire outlook");
  if (fire.length || fireAlert) {
    const best = fire.reduce((m, f) => Math.max(m, FIRE_LEVEL(f)), 0);
    const name = ["", "Elevated", "Critical", "Extremely critical"][best];
    let text = best ? `${name} fire weather: dry air and wind could help fires spread.` : "";
    if (fireAlert) text += `${text ? " " : ""}${plural(fireAlert.type)} in effect.`;
    const ff = groupFeats("fire");
    impacts.push({ key: "fire", title: "Fire weather", level: best ? name : fireAlert.type, states: statesOf([...fire, ...ff]), text, tagFeats: best ? fire.filter(f => FIRE_LEVEL(f) === best) : fireAlert.feats });
    layers.push({ key: "fire", feats: [...fire, ...ff], opacity: 0.45 });
  } else if (data.fire) quiet.push("fire weather");

  return { impacts, layers, quiet, missing };
}
function spcColor(l) { return { SLGT: "#f2c230", ENH: "#f08c00", MDT: "#e03131", HIGH: "#c2255c" }[l] || COLORS.severe; }

// ---------------------------------------------------------------- drawing
const plural = t => /Watch$/.test(t) ? t + "es" : t + "s";
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function wrap(text, max) {
  const words = text.split(" "); const lines = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim()); return lines;
}

function draw({ impacts, layers, quiet, missing }, now) {
  const W = 1200, MAP_TOP = 96, MAP_H = 690;
  const proj = geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5])
    .fitExtent([[70, MAP_TOP + 16], [W - 70, MAP_TOP + MAP_H - 60]], nation);
  const gp = geoPath(proj);
  const colorOf = k => COLORS[k];

  // Draw broad, low-impact layers first so the most important sit on top
  const DRAW_ORDER = ["fog", "wind", "cold", "heat", "fire", "winter", "coastal", "flood", "severe", "tropical"];
  const sorted = layers.slice().sort((a, b) => DRAW_ORDER.indexOf(a.key) - DRAW_ORDER.indexOf(b.key));
  const layerSvg = sorted.map(L => {
    const c = L.fill || colorOf(L.key);
    const d = L.feats.map(f => gp(f) || "").join(" ");
    if (!d.trim()) return "";
    return L.hatch
      ? `<path d="${d}" fill="url(#hatch-${L.key})" stroke="${c}" stroke-width="1" stroke-opacity="0.6"/>`
      : `<path d="${d}" fill="${c}" fill-opacity="${L.opacity}" stroke="${c}" stroke-width="1.2" stroke-opacity="0.9"/>`;
  }).join("\n");

  // Legend chips for whatever is on the map
  const chips = [];
  for (const i of impacts) {
    if (i.key === "severe") {
      const hasLow = layers.some(L => L.key === "severe" && L.fill === COLORS.severeLow);
      const hasHigh = layers.some(L => L.key === "severe" && L.fill !== COLORS.severeLow);
      if (hasHigh) chips.push({ c: i.color, label: `Severe – ${i.level.replace(" risk", "").toLowerCase()}` });
      if (hasLow) chips.push({ c: COLORS.severeLow, label: "Severe – marginal" });
    } else chips.push({ c: i.color || COLORS[i.key], label: i.title });
  }
  const legendKeys = chips;
  let lx = 14; const legend = chips.map(({ c, label }) => {
    const w = 30 + label.length * 8.4; const s = `<rect x="${lx}" y="10" width="18" height="14" rx="2" fill="${c}" fill-opacity="0.75"/><text x="${lx + 24}" y="22" font-size="14" fill="#1f2933">${esc(label)}</text>`;
    lx += w + 14; return s;
  }).join("");

  // Tags on the map: each hazard's main area, labeled like the week-ahead and outlook maps
  const TAG = { tropical: "TROPICAL", severe: "SEVERE", flood: "FLOODING", winter: "WINTER", cold: "COLD", heat: "HEAT", wind: "WIND", coastal: "COASTAL", fog: "FOG", fire: "FIRE" };
  const shortLevel = l => { l = String(l || "").replace(/ risk$/i, ""); const m = /(Warning|Watch|Advisory)$/.exec(l); return m ? m[1] : l; };
  const tags = []; let tagSvg = "";
  const TAG_MIN = MAP_TOP + 12, TAG_MAX = MAP_TOP + MAP_H - 84; // stay clear of the legend
  for (const it of impacts) {
    // Split into single polygons and use the biggest one, so the tag sits on a real shape
    const parts = (it.tagFeats || []).flatMap(f => { const g = f.geometry; if (!g) return [];
      const ps = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      return ps.map(c => ({ type: "Feature", geometry: { type: "Polygon", coordinates: c } })); }).filter(f => gp.area(f) > 0);
    if (!parts.length) continue;
    const big = parts.reduce((m, f) => gp.area(f) > gp.area(m) ? f : m, parts[0]);
    let pt = gp.centroid(big); if (!pt || isNaN(pt[0])) continue;
    const [[bx0, by0], [bx1, by1]] = gp.bounds(big);
    const small = gp.area(big) < 2500; // tag would hide the area: put it just above, with a pointer
    const dot = pt.slice();
    if (small) pt = [pt[0], by0 - 26];
    const label = `${TAG[it.key] || it.key.toUpperCase()} · ${shortLevel(it.level)}`.toUpperCase();
    const c = it.color || COLORS[it.key];
    const w = label.length * 8.6 + 20;
    let x = Math.max(30, Math.min(W - 30 - w, pt[0] - w / 2)), y = Math.max(TAG_MIN, Math.min(TAG_MAX, pt[1] - 13));
    const hit = yy => tags.some(t => Math.abs(t.cx - (x + w / 2)) < (t.w + w) / 2 + 4 && Math.abs(t.y - yy) < 30);
    let tries = 0; while (hit(y) && tries++ < 12) { y += 30; if (y > TAG_MAX) y = TAG_MIN; }
    tags.push({ cx: x + w / 2, y, w });
    if (small) tagSvg += `<line x1="${dot[0]}" y1="${dot[1]}" x2="${Math.max(x + 13, Math.min(x + w - 13, dot[0]))}" y2="${y + 13}" stroke="${c}" stroke-width="2"/><circle cx="${dot[0]}" cy="${dot[1]}" r="4" fill="${c}" stroke="#fff" stroke-width="1.5"/>`;
    tagSvg += `<g><rect x="${x}" y="${y}" width="${w}" height="26" rx="13" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${x + w / 2}" y="${y + 18}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${esc(label)}</text></g>`;
  }

  // Cards
  const PANEL_TOP = MAP_TOP + MAP_H + 14, colW = (W - 60 - 24) / 2;
  const py = [PANEL_TOP, PANEL_TOP]; let cards = "";
  const list = impacts.length ? impacts : [{ key: "none", title: "No significant weather impacts", level: "", states: [], text: "No major hazards are highlighted by NOAA outlooks or NWS alerts for the lower 48 today.", color: "#5aa95a" }];
  list.forEach(it => {
    const col = py[0] <= py[1] ? 0 : 1; const x = 30 + col * (colW + 24); const y = py[col];
    const c = it.color || COLORS[it.key] || "#5aa95a";
    const where = it.states.length ? listStates(it.states, 14) : "";
    const lines = wrap(it.text, 56); const whereLines = where ? wrap(where, 60) : [];
    const fits = !it.level || it.title.length * 12.3 + it.level.length * 9.7 < colW - 50; // title and label share a line?
    const off = fits ? 0 : 22; // otherwise the label gets its own line under the title
    const h = 62 + off + whereLines.length * 20 + 8 + lines.length * 22 + 6;
    cards += `<g>
      <rect x="${x}" y="${y}" width="${colW}" height="${h}" rx="8" fill="#fff" stroke="#e2e5e9"/>
      <rect x="${x}" y="${y}" width="7" height="${h}" rx="3" fill="${c}"/>
      <text x="${x + 24}" y="${y + 32}" font-size="21" font-weight="700" fill="#0f2a3d">${esc(it.title)}</text>
      ${it.level ? (fits ? `<text x="${x + colW - 16}" y="${y + 31}" text-anchor="end" font-size="14" font-weight="700" fill="${c}">${esc(it.level.toUpperCase())}</text>` : `<text x="${x + 24}" y="${y + 54}" font-size="14" font-weight="700" fill="${c}">${esc(it.level.toUpperCase())}</text>`) : ""}
      ${whereLines.map((l, k) => `<text x="${x + 24}" y="${y + 56 + off + k * 20}" font-size="15" font-weight="700" fill="#5f6b78">${esc(l)}</text>`).join("")}
      ${lines.map((l, k) => `<text x="${x + 24}" y="${y + 62 + off + whereLines.length * 20 + 18 + k * 22}" font-size="17" fill="#1f2933">${esc(l)}</text>`).join("")}
    </g>`;
    py[col] += h + 14;
  });
  if (quiet.length) {
    const col = py[0] <= py[1] ? 0 : 1; const x = 30 + col * (colW + 24); const y = py[col];
    const q = wrap(quiet.map((s, i) => i ? s : s[0].toUpperCase() + s.slice(1)).join(" · "), 58);
    const h = 44 + q.length * 22;
    cards += `<g><rect x="${x}" y="${y}" width="${colW}" height="${h}" rx="8" fill="#f7f8fa" stroke="#e2e5e9"/>
      <text x="${x + 24}" y="${y + 30}" font-size="18" font-weight="700" fill="#0f2a3d">Not expected today</text>
      ${q.map((l, k) => `<text x="${x + 24}" y="${y + 56 + k * 22}" font-size="16" fill="#1f2933">${esc(l)}</text>`).join("")}</g>`;
    py[col] += h + 14;
  }
  const footY = Math.max(...py) + 10;
  const H = footY + (missing.length ? 56 : 36);

  const date = now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  const hatches = ["wind"].map(k => `<pattern id="hatch-${k}" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="10" height="10" fill="${COLORS[k]}" fill-opacity="0.22"/><line x1="0" y1="0" x2="0" y2="10" stroke="${COLORS[k]}" stroke-width="3" stroke-opacity="0.7"/></pattern>`).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<defs>${hatches}<clipPath id="land"><path d="${gp(nation)}"/></clipPath></defs>
<rect width="${W}" height="${H}" fill="#f4f6f8"/>
<rect width="${W}" height="${MAP_TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">Today's Weather Impacts</text>
<text x="30" y="74" font-size="18" fill="#b9def2">${esc(date)}</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">NOAA outlooks &amp; NWS alerts as of ${esc(time)} CT</text>
<rect x="20" y="${MAP_TOP}" width="${W - 40}" height="${MAP_H}" rx="10" fill="#dbe9f5"/>
<path d="${gp(nation)}" fill="#fff" stroke="#9aa5b1" stroke-width="1.2"/>
<g>${layerSvg}</g>
<path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.7" stroke-opacity="0.55"/>
<path d="${gp(nation)}" fill="none" stroke="#7d8894" stroke-width="1.1"/>
${tagSvg}
${legendKeys.length ? `<g transform="translate(40, ${MAP_TOP + MAP_H - 44})"><rect width="${Math.min(W - 80, lx)}" height="34" rx="6" fill="#fff" fill-opacity="0.92" stroke="#e2e5e9"/>${legend}</g>` : ""}
${cards}
<text x="30" y="${footY + 16}" font-size="14" fill="#5f6b78">Sources: NOAA Storm Prediction Center, Weather Prediction Center, National Weather Service. Generated automatically; see official maps for detail.</text>
${missing.length ? `<text x="30" y="${footY + 38}" font-size="14" font-weight="700" fill="#c2410c">Not available at build time: ${esc(missing.join(", "))}</text>` : ""}
</svg>`;
}

// ---------------------------------------------------------------- main
const [spc, ero, fire, wwa] = await Promise.all([
  getJSON("spc", SOURCES.spc), getJSON("ero", SOURCES.ero), getJSON("fire", SOURCES.fire), getAlerts(),
]);
if (!spc && !ero && !fire && !wwa) {
  console.error("All NOAA sources failed - keeping the previous image.");
  process.exit(1);
}
const result = build({ spc, ero, fire, wwa });
const now = FIXTURES && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const svg = draw(result, now);
writeOutputs(OUT_DIR, "impacts", svg, { generated: now.toISOString(), impacts: result.impacts.map(({ tagFeats, ...i }) => i), quiet: result.quiet, missing: result.missing });
console.log(`Wrote ${OUT_DIR}/impacts.png  (${result.impacts.length} impacts: ${result.impacts.map(i => i.title).join(", ") || "none"})`);
if (result.missing.length) console.log(`Missing sources: ${result.missing.join(", ")}`);
