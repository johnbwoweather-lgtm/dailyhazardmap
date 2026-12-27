// BWO daily weather impacts map
// Pulls today's NOAA outlooks and active NWS alerts and draws one summary image.
//   node render.mjs                 -> live data, writes docs/impacts.png
//   node render.mjs --fixtures DIR  -> reads saved JSON files instead (for testing)
import { geoAlbers, geoPath, geoContains, geoCentroid, geoBounds } from "d3-geo";
import { feature, mesh, merge } from "topojson-client";
import { Resvg } from "@resvg/resvg-js";
import fs from "fs";
import path from "path";
import { statesOf, listStates, clean, writeOutputs, getAlertsChecked, boxRows, boxPath } from "./lib.mjs";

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
  flood: ["Flood Warning", "Flood Watch"],                 // named in the card only; the map shows the WPC areas (no county shapes, no Flash Flood Warnings)
  winter: ["Blizzard Warning", "Ice Storm Warning", "Winter Storm Warning", "Lake Effect Snow Warning", "Winter Storm Watch", "Winter Weather Advisory"],
  cold: ["Extreme Cold Warning", "Extreme Cold Watch", "Cold Weather Advisory"],
  heat: ["Extreme Heat Warning", "Excessive Heat Warning", "Extreme Heat Watch", "Heat Advisory"],
  wind: ["Extreme Wind Warning", "High Wind Warning"], // warnings only: High Wind Watches and Wind Advisories are left out on purpose
  fire: ["Red Flag Warning", "Fire Weather Watch"],
  coastal: ["Coastal Flood Warning", "High Surf Warning", "High Surf Advisory"]          // Coastal Flood Advisories are left out on purpose,
};
const ALL_ALERTS = Object.values(ALERT_GROUPS).flat();

// ---------------------------------------------------------------- fetching
async function getJSON(name, url) {
  if (FIXTURES) {
    const f = path.join(FIXTURES, `${name}.json`);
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
  return null; // null = source unavailable (shown as a note on the image)
}

async function getAlerts() {
  const where = encodeURIComponent(`prod_type IN (${ALL_ALERTS.map(a => `'${a}'`).join(",")})`);
  return getAlertsChecked(`${SOURCES.wwa}&where=${where}`, ALL_ALERTS, FIXTURES);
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
// Severe storms = reds, winter weather = blue, rain & flooding = green
const COLORS = {
  severe: "#d62828", severeLow: "#e8726c", tropical: "#d7263d", flood: "#2f9e44", winter: "#1f6fd1",
  cold: "#3fb7c9", heat: "#e4572e", wind: "#b8894a", fire: "#d9480f", coastal: "#8e44ad", fog: "#8a96a3",
};
// Official SPC convective outlook / WPC excessive rainfall colors: fill and outline
const CAT_STYLE = [null,
  { name: "Marginal", fill: "#7fc57f", line: "#3c9a3c" },
  { name: "Slight", fill: "#f6f67f", line: "#ff9600" },
  { name: "Enhanced", fill: "#e6c27f", line: "#ff6600" },
  { name: "Moderate", fill: "#e67f7f", line: "#cd0000" },
  { name: "High", fill: "#ff7fff", line: "#ff00ff" }];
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
    // Slight risk or higher only: SPC Marginal is left out on purpose
    const spc = clean(data.spc).filter(f => SPC_RANK[(f.properties.label || "").toUpperCase()] >= 2);
    if (spc.length) {
      spc.sort((a, b) => SPC_RANK[a.properties.label] - SPC_RANK[b.properties.label]);
      const best = spc[spc.length - 1].properties.label;
      const topStates = statesOf(spc.filter(f => f.properties.label === best), 0.15);
      const watch = top("severe");
      let text = `${SPC_TEXT[best]} Highest risk: ${listStates(topStates, 8)} (${SPC_NAME[best]}).`;
      if (watch) text += ` ${watch.type} in effect for ${listStates(statesOf(watch.feats), 6)}.`;
      const major = SPC_RANK[best] >= 4 ? { src: "SPC", name: SPC_NAME[best], what: "severe storms", states: topStates } : null;
      impacts.push({ key: "severe", major, title: "Severe storms", level: `${SPC_NAME[best]} risk`, states: statesOf(spc), text, color: SPC_RANK[best] >= 2 ? COLORS.severe : COLORS.severeLow, tagFeats: spc.filter(f => f.properties.label === best) });
      for (const f of spc) { const st = CAT_STYLE[SPC_RANK[f.properties.label]]; layers.push({ key: "severe", feats: [f], fill: st.fill, stroke: st.line, name: st.name, opacity: 0.85 }); }
    } else if (top("severe")) { // a tornado or severe thunderstorm watch is still shown when no Slight risk is in effect
      const watch = top("severe"), all = groupFeats("severe");
      impacts.push({ key: "severe", title: "Severe storms", level: watch.type, states: statesOf(all), text: `${watch.type} in effect for ${listStates(statesOf(watch.feats), 8)}.`, color: COLORS.severe, tagFeats: watch.feats });
      layers.push({ key: "severe", feats: all, opacity: 0.45 });
    } else quiet.push("severe storms");
  } else missing.push("SPC severe outlook");

  // Flooding (WPC ERO + flood alerts)
  const floodAlert = top("flood");
  let ero = [];
  if (data.ero) ero = clean(data.ero).filter(f => ERO_RANK(f.properties.outlook) >= 2); /* Slight or higher only: WPC Marginal is left out on purpose */ else missing.push("WPC rainfall outlook");
  if (ero.length || floodAlert) {
    const best = ero.reduce((m, f) => Math.max(m, ERO_RANK(f.properties.outlook)), 0);
    let text = best ? `${ERO_TEXT[best]}` : "";
    const inEffect = ALERT_GROUPS.flood.filter(t => byType(t).length).map(plural).join(" and ");
    if (floodAlert) text += `${text ? " " : ""}${inEffect} in effect for ${listStates(statesOf(groupFeats("flood"), 0.02), 12)}.`;
    const fFeats = groupFeats("flood");
    const fTag = best ? ero.filter(f => ERO_RANK(f.properties.outlook) === best) : floodAlert.feats;
    const major = best >= 3 ? { src: "WPC", name: ERO_NAME[best], what: "excessive rainfall", states: statesOf(fTag, 0.1) } : null;
    impacts.push({ key: "flood", major, title: "Heavy Rain and Flooding", level: best ? `${ERO_NAME[best]} risk` : floodAlert.type, states: statesOf(ero.length ? ero : fFeats), text, tagFeats: fTag });
    for (const f of ero.slice().sort((a, b) => ERO_RANK(a.properties.outlook) - ERO_RANK(b.properties.outlook))) {
      const st = CAT_STYLE[[0, 1, 2, 4, 5][ERO_RANK(f.properties.outlook)]];
      layers.push({ key: "flood", feats: [f], fill: st.fill, stroke: st.line, name: st.name, opacity: 0.85 });
    }
  } else if (data.ero) quiet.push("flash flooding");

  // Alert-only categories
  const simple = [
    ["heat", "Dangerous heat", t => /Extreme|Excessive/.test(t) ? "Dangerous heat. Limit outdoor activity and stay hydrated." : "Hot conditions. Take breaks and drink water."],
    ["wind", "Strong winds", t => /High|Extreme/.test(t) ? "Damaging winds possible. Secure loose objects; travel may be difficult for high-profile vehicles." : "Gusty winds. Secure loose objects."],
    ["coastal", "Coastal flooding & high surf", t => /Warning/.test(t) ? "Coastal flooding or dangerous surf expected." : "Rough surf and dangerous currents possible."],
  ];
  // Winter weather: winter storm warnings, watches and advisories plus cold wind chill alerts, in one box
  {
    const w = top("winter"), c = top("cold");
    const wAll = groupFeats("winter"), cAll = groupFeats("cold");
    if (w || c) {
      const wMsg = !w ? "" : /Blizzard|Ice Storm|Warning/.test(w.type) ? "Snow and ice will make travel hazardous." : /Watch/.test(w.type) ? "A significant winter storm is possible." : "Slick roads possible. Allow extra travel time.";
      const cMsg = !c ? "" : /Extreme/.test(c.type) ? "Dangerously cold wind chills; limit time outdoors." : "Cold wind chills; dress in layers.";
      impacts.push({ key: "winter", title: "Winter weather", level: (w || c).type, states: statesOf([...wAll, ...cAll]), text: [wMsg, cMsg].filter(Boolean).join(" "), tagFeats: (w || c).feats });
      if (wAll.length) layers.push({ key: "winter", feats: wAll, opacity: 0.45 });
      if (cAll.length) layers.push({ key: "winter", feats: cAll, opacity: 0.45, fill: COLORS.cold });
    } else if (alerts) { const m = new Date().getUTCMonth() + 1; if (m >= 10 || m <= 4) quiet.push("winter weather"); }
  }
  for (const [key, title, msg] of simple) {
    const t = top(key);
    if (!t) { const m = new Date().getUTCMonth() + 1; const inSeason = key === "winter" ? (m >= 10 || m <= 4) : key === "heat" ? (m >= 5 && m <= 9) : false; if (alerts && inSeason) quiet.push(title.toLowerCase()); continue; }
    const all = groupFeats(key);
    impacts.push({ key, title: typeof title === "function" ? title(t.type) : title, level: t.type, states: statesOf(all), text: msg(t.type), tagFeats: t.feats });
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
// Light red (Slight) to deep red (High), so higher risk reads as darker
function spcColor(l) { return { SLGT: "#e5484d", ENH: "#c92a2a", MDT: "#a4161a", HIGH: "#6a040f" }[l] || COLORS.severe; }

// ---------------------------------------------------------------- drawing
const plural = t => /Watch$/.test(t) ? t + "es" : t + "s";
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function wrap(text, max) {
  const words = text.split(" "); const lines = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim()); return lines;
}


// Rank hazards so the most significant get a quadrant first
function rankOf(it) {
  const l = String(it.level || "");
  let r = it.major ? 1000 : 0;
  r += /High|Extreme|Hurricane|Blizzard|Ice Storm/.test(l) ? 300 : /Moderate|Enhanced|Warning|Critical/.test(l) ? 200 : /Slight|Watch|Elevated/.test(l) ? 100 : 50;
  const order = ["tropical", "severe", "flood", "winter", "fire", "heat", "cold", "wind", "coastal", "fog"];
  return r + (order.length - order.indexOf(it.key));
}

// Label for one hazard area: SPC/WPC category or the NWS alert type
function areaLabel(key, f) {
  const p = f.properties || {};
  if (p.prod_type) return p.prod_type;
  const spc = String(p.label || "").toUpperCase();
  if (key === "severe" && SPC_RANK[spc]) return `SPC ${SPC_NAME[spc]} Risk (${SPC_RANK[spc]} of 5)`;
  if (key === "fire" && FIRE_LEVEL(f)) return `SPC ${["", "Elevated", "Critical", "Extremely Critical"][FIRE_LEVEL(f)]} Fire Weather`;
  if (key === "flood" && ERO_RANK(p.outlook)) return `WPC ${ERO_NAME[ERO_RANK(p.outlook)]} Risk (${ERO_RANK(p.outlook)} of 4)`;
  return null;
}

// Most open spot inside a hazard area: inside this area, outside any smaller area drawn on top of it
// (so a Marginal label sits on the Marginal ring, not on the Slight area inside it), within the panel.
function spotFor(gp, f, all, [x0, y0, x1, y1]) {
  const proj = gp.projection(), A = gp.area(f);
  const inner = all.filter(g => g !== f && gp.area(g) < A);
  let [[bx0, by0], [bx1, by1]] = gp.bounds(f);
  bx0 = Math.max(bx0, x0); by0 = Math.max(by0, y0); bx1 = Math.min(bx1, x1); by1 = Math.min(by1, y1);
  if (!(bx1 > bx0 && by1 > by0)) return gp.centroid(f);
  const step = Math.max(5, Math.min(bx1 - bx0, by1 - by0) / 40);
  const good = [], bad = [];
  for (let y = by0 - step; y <= by1 + step; y += step) for (let x = bx0 - step; x <= bx1 + step; x += step) {
    const ll = proj.invert([x, y]);
    const ok = x >= x0 && x <= x1 && y >= y0 && y <= y1 && ll && geoContains(f, ll) && !inner.some(g => geoContains(g, ll));
    (ok ? good : bad).push([x, y]);
  }
  if (!good.length) return gp.centroid(f);
  // Labels are wide, so horizontal room counts for less than vertical room
  let bestP = good[0], bestD = -1;
  for (const [x, y] of good) {
    let d = Infinity;
    for (const [u, v] of bad) { const e = ((u - x) * 0.35) ** 2 + (v - y) ** 2; if (e < d) d = e; }
    if (d > bestD) { bestD = d; bestP = [x, y]; }
  }
  return bestP;
}

let layersForAnno = [];
// One callout per area type, placed on its largest piece; nudged so labels don't overlap
function annoSvg(gp, key, [x0, y0, x1, y1]) {
  const best = new Map();
  for (const L of layersForAnno.filter(L => L.key === key)) for (const f of L.feats) {
    const t = areaLabel(key, f); if (!t) continue;
    const a = gp.area(f); if (!(a > 0)) continue;
    const b = best.get(t); if (!b || a > b.a) best.set(t, { a, f, c: L.stroke || L.fill || COLORS[key] });
  }
  const all = layersForAnno.filter(L => L.key === key).flatMap(L => L.feats);
  const placed = []; let out = "";
  // Highest category first so it gets the best spot
  const items = [...best.entries()].sort((p, q) => q[1].a - p[1].a);
  for (const [t, { f, c }] of items) {
    const w = t.length * 7.4 + 18, h = 22;
    let [cx, cy] = spotFor(gp, f, all, [x0, y0, x1, y1]); if (!isFinite(cx)) continue;
    cx = Math.min(Math.max(cx, x0 + w / 2 + 4), x1 - w / 2 - 4); cy = Math.min(Math.max(cy, y0 + h / 2 + 2), y1 - h / 2 - 2);
    for (let k = 0; k < 8 && placed.some(r => Math.abs(r[0] - cx) < (r[2] + w) / 2 && Math.abs(r[1] - cy) < h + 2); k++) {
      cy += (k % 2 ? -1 : 1) * (k + 1) * (h + 3); cy = Math.min(Math.max(cy, y0 + h / 2 + 2), y1 - h / 2 - 2);
    }
    placed.push([cx, cy, w]);
    out += `<g><rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="5" fill="#fff" fill-opacity="0.93" stroke="${c}" stroke-width="1.6"/>
      <text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1f2933">${esc(t)}</text></g>`;
  }
  return out;
}

// One zoomed map per hazard (same look as the Days 3-7 outlook)
function hazardBoxes(boxes, y, W, shape) {
  const GAP = 12, HEAD = 58; let svg = "";
  for (const row of boxRows(boxes, b => b.key)) {
    const pw = (W - 40 - GAP * (row.length - 1)) / row.length, PH = boxes.length <= 2 ? 470 : 400;
    row.forEach((b, k) => {
      const x = 20 + k * (pw + GAP), feats = b.ls.flatMap(L => L.feats), c = b.it.color || COLORS[b.key];
      const gp = boxPath(feats, x, y + HEAD, pw, PH - HEAD);
      // Labels: each alert or risk type once per part of the country, clear of each other
      const X0 = x + 4, X1 = x + pw - 4, Y0 = y + HEAD + 4, Y1 = y + PH - 42, cands = [];
      for (const L of b.ls) {
        const groups = [];
        for (const f of L.feats.slice().sort((p, q) => gp.area(q) - gp.area(p))) {
          const t = areaLabel(b.key, f), a = gp.area(f), [cx, cy] = gp.centroid(f); if (!t || !(a > 0) || !isFinite(cx)) continue;
          const g = groups.find(g => g.t === t && Math.hypot(g.cx - cx, g.cy - cy) < 190), bb = gp.bounds(f);
          if (g) { g.a += a; g.top = Math.min(g.top, bb[0][1]); g.bot = Math.max(g.bot, bb[1][1]); } else groups.push({ t, a, cx, cy, f, c: L.c, top: bb[0][1], bot: bb[1][1] });
        }
        cands.push(...groups);
      }
      cands.sort((p, q) => q.a - p.a);
      const placed = [], count = {}; let labels = "";
      for (const g of cands) {
        if ((count[g.t] || 0) >= 3 || (count[g.t] && g.a < 60)) continue;
        const w = g.t.length * 7.4 + 18, h = 22; let cx = g.cx, cy = g.cy;
        const alert = g.f.properties.prod_type;
        if (!alert) { const s = spotFor(gp, g.f, feats, [X0, Y0, X1, Y1]); if (isFinite(s[0])) [cx, cy] = s; }
        // Small alert areas get their label just above or below, so the label doesn't hide them
        const tries = (alert && g.bot - g.top < 110 ? [g.top - 14, g.bot + 14] : [cy]).concat([26, -26, 52, -52, 78, -78].map(d => cy + d));
        for (const yy of tries) {
          const px = Math.min(Math.max(cx, X0 + w / 2), X1 - w / 2), py = Math.min(Math.max(yy, Y0 + h / 2), Y1 - h / 2);
          if (placed.some(r => Math.abs(r[0] - px) < (r[2] + w) / 2 + 4 && Math.abs(r[1] - py) < h + 3)) continue;
          placed.push([px, py, w]); count[g.t] = (count[g.t] || 0) + 1;
          labels += `<g><rect x="${px - w / 2}" y="${py - h / 2}" width="${w}" height="${h}" rx="5" fill="#fff" fill-opacity="0.94" stroke="${g.c}" stroke-width="2"/>
            <text x="${px}" y="${py + 4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1f2933">${esc(g.t)}</text></g>`;
          break;
        }
      }
      const seen = new Set(), items = b.ls.slice().reverse().filter(L => !seen.has(L.lab) && seen.add(L.lab)); let kx = x + 14, key = "";
      if (items.length > 1) {
        for (const L of items) { const t = L.lab.replace(/^.*: /, "");
          key += `<rect x="${kx}" y="${y + PH - 30}" width="14" height="12" rx="2" fill="${L.c}" fill-opacity="0.7" stroke="${L.c}" stroke-width="1.5"/><text x="${kx + 19}" y="${y + PH - 19}" font-size="12" fill="#1f2933">${esc(t)}</text>`; kx += 30 + t.length * 7.2; }
        key = `<rect x="${x + 8}" y="${y + PH - 36}" width="${kx - x - 4}" height="24" rx="5" fill="#fff" fill-opacity="0.92" stroke="#e2e5e9"/>` + key;
      }
      const lvl = String(b.it.level || "").toUpperCase();
      svg += `<g><rect x="${x}" y="${y}" width="${pw}" height="${PH}" rx="10" fill="#dbe9f5"/>
        <path d="M${x} ${y + HEAD}V${y + 10}a10 10 0 0 1 10 -10H${x + pw - 10}a10 10 0 0 1 10 10V${y + HEAD}Z" fill="#fff"/>
        <rect x="${x}" y="${y}" width="7" height="${HEAD}" fill="${c}"/>
        <text x="${x + 20}" y="${y + 26}" font-size="20" font-weight="700" fill="#0f2a3d">${esc(b.it.title)}</text>
        <text x="${x + pw - 14}" y="${y + (b.it.title.length * 12 + lvl.length * 9.2 < pw - 50 ? 26 : 47)}" text-anchor="end" font-size="13" font-weight="700" fill="${c}">${esc(lvl)}</text>
        <text x="${x + 20}" y="${y + 47}" font-size="14" font-weight="700" fill="#5f6b78">${esc(listStates(b.it.states, row.length === 1 ? 16 : 9))}</text>
        <clipPath id="box-${b.key}"><rect x="${x}" y="${y + HEAD}" width="${pw}" height="${PH - HEAD}"/></clipPath>
        <g clip-path="url(#box-${b.key})"><path d="${gp(nation)}" fill="#fff" stroke="#9aa5b1" stroke-width="1.2"/>
        ${b.ls.map(L => shape(gp, L)).join("")}
        <path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.8" stroke-opacity="0.6"/>
        <path d="${gp(nation)}" fill="none" stroke="#7d8894" stroke-width="1.2"/>${labels}</g>${key}</g>`;
    });
    y += PH + GAP;
  }
  return { svg, y };
}

function draw({ impacts, layers, quiet, missing }, now) {
  layersForAnno = layers;
  const W = 1200, MAP_TOP = 96;
  const colorOf = k => COLORS[k];
  const shapeSvg = (gp, key) => layers.filter(L => L.key === key).map(L => {
    const c = L.fill || colorOf(L.key);
    const d = L.feats.map(f => gp(f) || "").join(" ");
    if (!d.trim()) return "";
    if (L.outline) return `<path d="${d}" fill="none" stroke="${L.stroke}" stroke-width="2.2" stroke-dasharray="6 4"/>`;
    if (L.stroke) return `<path d="${d}" fill="${c}" fill-opacity="${L.opacity}" stroke="${L.stroke}" stroke-width="2"/>`;
    return L.hatch
      ? `<path d="${d}" fill="url(#hatch-${L.key})" stroke="${c}" stroke-width="1" stroke-opacity="0.6"/>`
      : `<path d="${d}" fill="${c}" fill-opacity="${Math.max(L.opacity, 0.5)}" stroke="${c}" stroke-width="1.2" stroke-opacity="0.9"/>`;
  }).join("\n");

  // Significant threat banner (SPC or WPC Moderate/High) across the top of the map area
  let y = MAP_TOP, alertSvg = "";
  const majors = impacts.filter(i => i.major).map(i => ({ ...i.major, c: (CAT_STYLE.find(c => c && c.name === i.major.name) || {}).fill || COLORS[i.key] }));
  if (majors.length) {
    const rowsTxt = majors.map(m => `${m.src} ${m.name.toUpperCase()} RISK of ${m.what}${m.states.length ? ": " + listStates(m.states, 10) : ""}`);
    const bh = 46 + majors.length * 26;
    alertSvg = `<g><rect x="20" y="${y}" width="${W - 40}" height="${bh}" rx="8" fill="#fff" stroke="#e00000" stroke-width="4"/>
      <text x="40" y="${y + 30}" font-size="18" font-weight="700" fill="#c00000">⚠ SIGNIFICANT THREAT TODAY</text>
      ${rowsTxt.map((t, k) => `<rect x="40" y="${y + 46 + k * 26}" width="14" height="14" rx="2" fill="${majors[k].c}" stroke="#555" stroke-width="1"/><text x="64" y="${y + 58 + k * 26}" font-size="17" font-weight="700" fill="#1f2933">${esc(t)}</text>`).join("")}</g>`;
    y += bh + 12;
  }

  // One map with every hazard on it, so they can be compared. Each hazard has its own color family
  // (SPC and WPC share official colors, so here severe uses reds and rain uses greens by category).
  const SEV_SHADE = { Marginal: "#f2a0a0", Slight: "#e5484d", Enhanced: "#c92a2a", Moderate: "#a4161a", High: "#6a040f" };
  const RAIN_SHADE = { Marginal: "#a9dcab", Slight: "#52b45a", Moderate: "#2b8a3e", High: "#145c25" };
  const ORDER = ["wind", "cold", "winter", "heat", "fire", "coastal", "flood", "severe", "tropical"];
  const lyr = layers.map(L => {
    let c = L.fill || COLORS[L.key], lab = L.name, dash = false, hatch = !!L.hatch;
    if (L.key === "severe" && L.name) { c = SEV_SHADE[L.name] || COLORS.severe; lab = `Severe storms: SPC ${L.name}`; }
    else if (L.key === "flood" && L.outline) { c = "#0b6e2f"; lab = "Flood watch/warning"; dash = true; }
    else if (L.key === "flood" && L.name) { c = RAIN_SHADE[L.name] || COLORS.flood; lab = `Heavy rain: WPC ${L.name}`; }
    else if (L.key === "winter" && L.fill === COLORS.cold) lab = "Cold wind chills";
    else lab = (impacts.find(i => i.key === L.key) || {}).title || L.key;
    return { ...L, c, lab, dash, hatch };
  }).sort((a, b) => (ORDER.indexOf(a.key) - ORDER.indexOf(b.key)) || (a.dash - b.dash));
  const MH = 700, mx0 = 30, my0 = y + 10, mx1 = W - 30, my1 = y + MH - 60;
  const gp = geoPath(geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5]).fitExtent([[mx0 + 10, my0 + 6], [mx1 - 10, my1 - 14]], nation));
  // NWS alerts come as separate counties. Paint a colored edge first, then cover everything inside it with the
  // fill, so only the outside edge of each area shows and no county outlines do.
  const tint = (c, t = 0.5) => "#" + [1, 3, 5].map(i => Math.round(255 - (255 - parseInt(c.slice(i, i + 2), 16)) * t).toString(16).padStart(2, "0")).join("");
  const shape = (gp, L) => {
    const d = L.feats.map(f => gp(f) || "").join(" "); if (!d.trim()) return "";
    if (L.feats.some(f => f.properties && f.properties.prod_type)) {
      const t = tint(L.c, L.hatch ? 0.3 : 0.6);
      return `<g opacity="0.88"><path d="${d}" fill="${L.c}" stroke="${L.c}" stroke-width="3.4" stroke-linejoin="round"/><path d="${d}" fill="${t}" stroke="${t}" stroke-width="1.3" stroke-linejoin="round"/>${L.hatch ? `<path d="${d}" fill="url(#hatch-${L.key})"/>` : ""}</g>`;
    }
    return L.hatch ? `<path d="${d}" fill="url(#hatch-${L.key})" stroke="${L.c}" stroke-width="1" stroke-opacity="0.7"/>`
      : `<path d="${d}" fill="${L.c}" fill-opacity="0.6" stroke="${L.c}" stroke-width="1.3" stroke-opacity="0.95"/>`;
  };
  const shapes = lyr.filter(L => !L.dash).map(L => shape(gp, L)).join("\n") + lyr.filter(L => L.dash).map(L => `<path d="${L.feats.map(f => gp(f) || "").join(" ")}" fill="none" stroke="${L.c}" stroke-width="2.2" stroke-dasharray="6 4"/>`).join("");
  // Labels: one per area type, on its largest piece, kept apart from each other
  const placed = []; let labels = "";
  const box = [mx0 + 4, my0 + 4, mx1 - 4, my1 + 4];
  for (const key of ORDER.slice().reverse()) {
    const mine = lyr.filter(L => L.key === key);
    const best = new Map();
    for (const L of mine) for (const f of L.feats) {
      const t = areaLabel(key, f); if (!t) continue;
      const a = gp.area(f); if (!(a > 0)) continue;
      const b = best.get(t); if (!b || a > b.a) best.set(t, { a, f, c: L.dash ? "#0b6e2f" : L.c });
    }
    const all = mine.flatMap(L => L.feats);
    for (const [t, { f, c }] of [...best.entries()].sort((p, q) => q[1].a - p[1].a)) {
      const w = t.length * 7.4 + 18, h = 22;
      let [cx, cy] = spotFor(gp, f, all, box); if (!isFinite(cx)) continue;
      const clamp = () => { cx = Math.min(Math.max(cx, box[0] + w / 2), box[2] - w / 2); cy = Math.min(Math.max(cy, box[1] + h / 2), box[3] - h / 2); };
      clamp(); const ox = cx, oy = cy;
      for (let k = 0; k < 12 && placed.some(r => Math.abs(r[0] - cx) < (r[2] + w) / 2 + 4 && Math.abs(r[1] - cy) < h + 3); k++) {
        cy = oy + (k % 2 ? -1 : 1) * (Math.floor(k / 2) + 1) * (h + 4); cx = ox; clamp();
      }
      placed.push([cx, cy, w]);
      labels += `<g><rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="5" fill="#fff" fill-opacity="0.94" stroke="${c}" stroke-width="2"/>
        <text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1f2933">${esc(t)}</text></g>`;
    }
  }
  // Key: one swatch per hazard / category, in the same order as the drawing (top layer first)
  const keyItems = []; const seenK = new Set();
  for (const L of lyr.slice().reverse()) { if (seenK.has(L.lab)) continue; seenK.add(L.lab); keyItems.push(L); }
  let kx = mx0 + 12, ky = my1 + 22, keySvg = "";
  for (const L of keyItems) {
    const wItem = 26 + L.lab.length * 7.6 + 18;
    if (kx + wItem > mx1 - 8) { kx = mx0 + 12; ky += 24; }
    const sw = L.dash ? `<rect x="${kx}" y="${ky - 11}" width="16" height="13" fill="none" stroke="${L.c}" stroke-width="2" stroke-dasharray="4 2"/>`
      : L.hatch ? `<rect x="${kx}" y="${ky - 11}" width="16" height="13" fill="url(#hatch-${L.key})" stroke="${L.c}" stroke-width="1.2"/>`
      : `<rect x="${kx}" y="${ky - 11}" width="16" height="13" rx="2" fill="${L.c}" fill-opacity="0.75" stroke="${L.c}" stroke-width="1.2"/>`;
    keySvg += sw + `<text x="${kx + 22}" y="${ky}" font-size="13.5" fill="#1f2933">${esc(L.lab)}</text>`;
    kx += wItem;
  }
  const panelH = Math.max(MH, ky + 16 - y);
  let panels = `<g>
    <rect x="20" y="${y}" width="${W - 40}" height="${panelH}" rx="10" fill="#dbe9f5"/>
    <path d="${gp(nation)}" fill="#fff" stroke="#9aa5b1" stroke-width="1.2"/>
    ${shapes}
    <path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.8" stroke-opacity="0.6"/>
    <path d="${gp(nation)}" fill="none" stroke="#7d8894" stroke-width="1.2"/>
    ${labels}
    ${keyItems.length ? `<rect x="${mx0}" y="${my1 + 4}" width="${mx1 - mx0}" height="${ky + 10 - my1 - 4}" rx="6" fill="#fff" fill-opacity="0.92" stroke="#e2e5e9"/>${keySvg}` : ""}
  </g>`;
  // When the hazards are far apart (over ~25 degrees of longitude, about 1,300 miles), draw one zoomed box per
  // hazard instead of a single national map, like the Days 3-7 outlook.
  const boxes = ORDER.map(key => ({ key, it: impacts.find(i => i.key === key), ls: lyr.filter(L => L.key === key && !L.dash) }))
    .filter(b => b.it && b.ls.some(L => L.feats.length)).sort((a, b) => rankOf(b.it) - rankOf(a.it));
  const [[west], [east]] = boxes.length ? geoBounds({ type: "FeatureCollection", features: boxes.flatMap(b => b.ls.flatMap(L => L.feats)) }) : [[0], [0]];
  if (boxes.length > 1 && east - west > 25) {
    const r = hazardBoxes(boxes.slice(0, 6), y, W, shape); panels = r.svg; y = r.y + 2;
  } else y += panelH + 14;
  const MAP_END = y;

  // Cards
  const PANEL_TOP = MAP_END + 4, colW = (W - 60 - 24) / 2;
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
  if (false && quiet.length) { // "Not expected today" card turned off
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
<defs>${hatches}</defs>
<rect width="${W}" height="${H}" fill="#f4f6f8"/>
<rect width="${W}" height="${MAP_TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">Today's Weather Impacts</text>
<text x="30" y="74" font-size="18" fill="#b9def2" xml:space="preserve">${" ".repeat(43)}${esc(date)}</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">NOAA outlooks &amp; NWS alerts as of ${esc(time)} CT</text>
${alertSvg}
${panels}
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
