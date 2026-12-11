// BWO extended hazards outlooks in the same style as the daily maps
//   node outlook.mjs                  -> docs/days3-7.png and docs/days8-14.png (live data)
//   node outlook.mjs --fixtures DIR   -> saved files instead (testing)
// Days 3-7:  WPC Days 3-7 Hazards (precipitation, temperature, wildfire/drought)
// Days 8-14: CPC Week-2 Hazards (composite + Slight/Moderate/High risk probabilistic areas)
// Forecaster notes on each image: WPC Extended Forecast Discussion (Weather/Hazards Highlights)
//   and CPC Week-2 Hazards Outlook (synopsis + hazards list), read from their web pages each run.
import { geoArea, geoAlbers, geoPath, geoBounds } from "d3-geo";
import fs from "fs";
import path from "path";
import { MS, BBOX, GEO, TZ, getJSON, clean, statesOf, listStates, makeProjection, nation, borders, esc, wrap, writeOutputs } from "./lib.mjs";

// (unused now that each hazard has its own map)
const biggestPart = (feats, gp) => { let best = null, ba = 0;
  for (const f of feats) { const g = f && f.geometry; if (!g) continue;
    for (const c of g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) {
      const p = { type: "Feature", geometry: { type: "Polygon", coordinates: c } }; const a = gp.area(p); if (a > ba) { ba = a; best = p; } } }
  return best; };


const args = process.argv.slice(2);
const FIX = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const now = FIX && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const ymd = d => d.toLocaleDateString("en-CA", { timeZone: TZ });
const TODAY = ymd(now);
const addDays = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const diff = (a, b) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 864e5);
const dayInfo = s => { const d = new Date(Date.parse(s + "T12:00:00Z")); return {
  short: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
  md: d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" }),
  mon: d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) }; };

// ---------------------------------------------------------------- sources
const HZD = `${MS}/vector/rest/services/hazards/cpc_weather_hazards/MapServer`;
const q = layer => `${HZD}/${layer}/query?where=1%3D1&outFields=label,start_date,end_date${BBOX}${GEO}`;
const CPC = "https://www.cpc.ncep.noaa.gov/products/predictions/threats";
const PROB_KML = ["prcp_prob_D8_14", "snow_prob_D8_14", "wind_prob_D8_14", "temp_prob_D8_14", "excess_heat_prob_D8_14"];

async function getText(name, url) {
  if (FIX) { const f = path.join(FIX, `${name}.kml`); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null; }
  for (let a = 1; a <= 3; a++) {
    try { const r = await fetch(url, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } }); if (r.ok) return await r.text(); if (r.status < 500) return null; }
    catch (e) { console.warn(`${name}: ${e.message}`); }
    await new Promise(r => setTimeout(r, 3000 * a));
  }
  return null;
}

// Minimal KML reader for CPC's files: name, Start_Date / End_Date (M/D/YYYY) and polygons
function parseKML(text) {
  if (!text) return null;
  const decode = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/<!\[CDATA\[|\]\]>/g, "");
  const coords = s => s.trim().split(/\s+/).map(t => t.split(",").slice(0, 2).map(Number)).filter(p => p.length === 2 && p.every(isFinite));
  const toISO = m => m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
  const feats = [];
  for (const pm of text.match(/<Placemark[\s\S]*?<\/Placemark>/g) || []) {
    const name = ((pm.match(/<name>([\s\S]*?)<\/name>/) || [])[1] || "").trim();
    const desc = decode((pm.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || "").replace(/<[^>]+>/g, " ");
    const start = toISO(/Start_Date\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(desc));
    const end = toISO(/End_Date\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(desc)) || start;
    const polys = [];
    for (const pg of pm.match(/<Polygon[\s\S]*?<\/Polygon>/g) || []) {
      const outer = (pg.match(/<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1];
      if (!outer) continue;
      const inners = [...pg.matchAll(/<innerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)].map(m => coords(m[1]));
      polys.push([coords(outer), ...inners]);
    }
    if (polys.length && name) feats.push({ type: "Feature", properties: { label: name, start, end }, geometry: { type: "MultiPolygon", coordinates: polys } });
  }
  return { type: "FeatureCollection", features: feats };
}

// ---------------------------------------------------------------- forecaster notes (text)
const WPC_EPD = "https://www.wpc.ncep.noaa.gov/discussions/hpcdiscussions.php?disc=pmdepd";
const CPC_PAGE = `${CPC}/threats.php`;
async function getPage(name, url) {
  if (FIX) { const f = path.join(FIX, `${name}.html`); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null; }
  for (let a = 1; a <= 3; a++) {
    try { const r = await fetch(url, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } }); if (r.ok) return await r.text(); if (r.status < 500) return null; }
    catch (e) { console.warn(`${name}: ${e.message}`); }
    await new Promise(r => setTimeout(r, 3000 * a));
  }
  return null;
}
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", deg: "°" };
const decodeEnt = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
// HTML -> plain text, keeping line breaks
const toText = html => decodeEnt(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "")
  .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|pre|b|strong)>|<(ul|ol|li)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n");
// Join hard-wrapped lines into paragraphs; blank lines separate paragraphs
const paras = s => s.split(/\n\s*\n/).map(p => p.replace(/([a-z])-\s*\n\s*([a-z])/g, "$1-$2").replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  January: 0, February: 1, March: 2, April: 3, June: 5, July: 6, August: 7, September: 8, October: 9, November: 10, December: 11 };
const isoOf = (mon, day, yr) => MON[mon] === undefined ? null : `${yr}-${String(MON[mon] + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const prettyIssued = (time, iso) => iso ? `${time ? time + ", " : ""}${dayInfo(iso).short} ${dayInfo(iso).mon}` : (time || "");

// WPC Extended Forecast Discussion -> headline + Weather/Hazards Highlights
function parseWPC(html) {
  if (!html) return null;
  const txt = toText(html);
  const start = txt.search(/Extended Forecast Discussion\s*\n\s*NWS Weather Prediction Center/i);
  const body = start >= 0 ? txt.slice(start) : txt;
  const iss = /\n\s*(\d{3,4} [AP]M [A-Z]{3,4}) \w{3} (\w{3}) (\d{1,2}) (\d{4})/.exec(body);
  const time = iss ? iss[1].replace(/^(\d{1,2})(\d\d)/, "$1:$2") : "";
  const issued = iss ? isoOf(iss[2], iss[3], iss[4]) : null;
  const head = /Valid[^\n]*\n[\s\S]*?\.\.\.([^.\n][\s\S]*?)\.\.\./.exec(body);
  const sec = /\.\.\.\s*Pattern Overview and Weather\/Hazards Highlights\s*\.\.\.([\s\S]*?)(?:Additional 3-7 Day Hazard information|\$\$|$)/i.exec(body)
    || /\.\.\.\s*Weather\/Hazards Highlights\s*\.\.\.([\s\S]*?)(?:Additional 3-7 Day Hazard information|\$\$|$)/i.exec(body);
  if (!sec) return null;
  let ps = paras(sec[1]);
  // Drop the forecaster sign-off ("Kebede/Oudit") left at the end
  if (ps.length) ps[ps.length - 1] = ps[ps.length - 1].replace(/([.!?])\s+[A-Z][A-Za-z'.-]*(?:\s*\/\s*[A-Z][A-Za-z'.-]*)*\s*$/, "$1");
  ps = ps.filter(p => !/^[A-Z][A-Za-z'.-]*(\s*\/\s*[A-Z][A-Za-z'.-]*)*$/.test(p));
  if (!ps.length) return null;
  return { issued, time, headline: head ? head[1].replace(/\s+/g, " ").trim() : "", paras: ps, bullets: [] };
}

// CPC Week-2 Hazards Outlook page -> synopsis + hazards list
function parseCPC(html) {
  if (!html) return null;
  const txt = toText(html);
  const iss = /(\d{3,4} [AP]M [A-Z]{3,4}) (\w+) (\d{1,2}),? (\d{4})/.exec(txt);
  const made = /Made (\w+) (\d{1,2}), (\d{4})/.exec(txt);
  const time = iss ? iss[1].replace(/^(\d{1,2})(\d\d)/, "$1:$2") : "";
  const issued = iss ? isoOf(iss[2], iss[3], iss[4]) : made ? isoOf(made[1], made[2], made[3]) : null;
  const syn = /Synopsis:\s*([\s\S]*?)\n\s*Hazards\b/i.exec(txt);
  // Hazard bullets: the <li> items between the "Hazards" heading and "Detailed Summary"
  const s0 = Math.max(0, html.search(/Synopsis:/i)), sub = html.slice(s0);
  const hs0 = sub.search(/>\s*Hazards\s*</i), he0 = sub.search(/Detailed Summary/i);
  const hs = hs0 >= 0 ? s0 + hs0 : -1, he = he0 >= 0 ? s0 + he0 : -1;
  let bullets = hs >= 0 ? [...html.slice(hs, he > hs ? he : undefined).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
    .map(m => decodeEnt(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()).filter(Boolean) : [];
  if (!bullets.length) { // plain-text fallback
    const b = /\n\s*Hazards\s*\n([\s\S]*?)\n\s*Detailed Summary/i.exec(txt);
    if (b) bullets = b[1].split("\n").map(s => s.replace(/^[\s*•-]+/, "").trim()).filter(s => s.length > 20);
  }
  const synopsis = syn ? syn[1].replace(/\s+/g, " ").trim() : "";
  if (!synopsis && !bullets.length) return null;
  return { issued, time, headline: "", paras: synopsis ? [synopsis] : [], bullets };
}

// ---------------------------------------------------------------- hazard vocabulary
// color = map/bar fill; ink = darker shade for text on white (optional); darkLabel = dark text on filled cells (for light colors)
const HZ = {
  severe: { title: "Severe storms", tag: "SEVERE", color: "#eab308", ink: "#a16207", darkLabel: true },
  flood: { title: "Heavy rain & flooding", tag: "RAIN", color: "#2f9e44" },
  winter: { title: "Snow & ice", tag: "SNOW/ICE", color: "#1f6fd1" },
  cold: { title: "Hazardous cold", tag: "COLD", color: "#3fb7c9" },
  warm: { title: "Much above normal temps", tag: "WARM", color: "#f08c00" },
  heat: { title: "Hazardous heat", tag: "HEAT", color: "#e4572e" },
  wind: { title: "High winds", tag: "WIND", color: "#b8894a" },
  coastal: { title: "High seas & waves", tag: "WAVES", color: "#8e44ad" },
  fire: { title: "Wildfire risk", tag: "FIRE", color: "#d9480f" },
  drought: { title: "Drought", tag: "DROUGHT", color: "#a07c32" },
};
const COMPOSITE = {
  "Severe Weather": ["severe", 2, "SEVERE", "Severe storms possible"],
  "Heavy Rain": ["flood", 1, "RAIN", "Heavy rain"], "Heavy Precipitation": ["flood", 1, "RAIN", "Heavy precipitation"],
  "Flooding Possible": ["flood", 1, "POSS", "Flooding possible"], "Flooding Likely": ["flood", 2, "LIKELY", "Flooding likely"],
  "Flooding Occurring or Imminent": ["flood", 3, "FLOODING", "Flooding occurring or imminent"],
  "Heavy Snow": ["winter", 2, "SNOW", "Heavy snow"], "Freezing Rain": ["winter", 2, "ICE", "Freezing rain"], "Heavy Ice": ["winter", 3, "ICE", "Heavy ice"],
  "Hazardous Cold": ["cold", 2, "COLD", "Hazardous cold"], "Much Below Normal Temperatures": ["cold", 2, "COLD", "Much below normal temperatures"],
  "Frost/Freeze": ["cold", 1, "FREEZE", "Frost/freeze"],
  "Much Above Normal Temperatures": ["warm", 1, "WARM", "Much above normal temperatures"],
  "Hazardous Heat": ["heat", 2, "HEAT", "Hazardous heat"], "Excessive Heat": ["heat", 3, "HEAT", "Excessive heat"],
  "High Winds": ["wind", 2, "WIND", "High winds"], "Significant Waves": ["coastal", 1, "WAVES", "Significant waves"],
  "Critical Wildfire Risk": ["fire", 2, "FIRE", "Critical wildfire risk"],
  "Severe Drought": ["drought", 1, "DROUGHT", "Severe drought"], "Rapid Onset Drought Risk": ["drought", 2, "RAPID", "Rapid onset drought risk"],
};
// When CPC's probabilistic files load, they replace these composite labels (same areas, but with risk levels)
const PROB_REPLACES = new Set(["Heavy Precipitation", "Heavy Rain", "Heavy Snow", "High Winds", "Much Above Normal Temperatures", "Much Below Normal Temperatures", "Excessive Heat", "Hazardous Heat", "Hazardous Cold"]);
function probHazard(label) {
  const m = /^(Slight|Moderate|High)\s+Risk\s+of\s+(.+)$/i.exec(label.trim()); if (!m) return null;
  const lv = { slight: 1, moderate: 2, high: 3 }[m[1].toLowerCase()], what = m[2];
  const hz = /precip|rain/i.test(what) ? "flood" : /snow/i.test(what) ? "winter" : /wind/i.test(what) ? "wind"
    : /heat/i.test(what) ? "heat" : /below|cold/i.test(what) ? "cold" : /above|warm/i.test(what) ? "warm" : null;
  return hz ? [hz, lv, ["", "SLGT", "MDT", "HIGH"][lv], `${m[1]} risk of ${what.toLowerCase()}`] : null;
}
const TEXT = {
  severe: ["", "Some thunderstorms could be strong to severe.", "Some thunderstorms could be strong to severe.", "Severe thunderstorms likely; watch for updates."],
  flood: ["", "Periods of heavy rain; some flooding possible.", "Heavy rain likely; flooding possible.", "Heavy rain and flooding likely."],
  winter: ["", "Snow or ice could affect travel.", "Heavy snow or ice possible; plan for travel delays.", "Heavy snow or ice likely; travel may be dangerous."],
  cold: ["", "Freezing temperatures; protect plants, pets and pipes.", "Hazardous cold possible; dress in layers.", "Dangerous cold likely."],
  warm: ["", "Temperatures well above normal for the season.", "Temperatures well above normal for the season.", "Record warmth possible."],
  heat: ["", "Hot conditions possible; plan for breaks and water.", "Hazardous heat possible.", "Dangerous heat likely."],
  wind: ["", "Gusty winds possible.", "High winds possible; secure loose objects.", "Damaging winds likely."],
  coastal: ["", "Rough seas and large waves possible.", "Rough seas and large waves likely.", "Dangerous seas likely."],
  fire: ["", "Dry, windy weather could help fires spread.", "Critical wildfire conditions possible.", "Extremely critical wildfire conditions."],
  drought: ["", "Drought may persist or worsen.", "Drought could develop or worsen quickly.", "Rapidly worsening drought."],
};
const ORDER = ["severe", "flood", "winter", "cold", "heat", "warm", "wind", "coastal", "fire", "drought"];

// ---------------------------------------------------------------- build events for one period
function eventsFrom(fcs, probFcs, missing) {
  const ev = [];
  const probLoaded = probFcs && probFcs.some(Boolean);
  for (const [fc, name] of fcs) {
    if (!fc) { missing.push(name); continue; }
    for (const f of clean(fc)) {
      const p = f.properties; const m = COMPOSITE[p.label]; if (!m) continue;
      if (probLoaded && PROB_REPLACES.has(p.label)) continue;
      const s = p.start_date ? new Date(+p.start_date).toISOString().slice(0, 10) : null;
      const e = p.end_date ? new Date(+p.end_date).toISOString().slice(0, 10) : s;
      if (s) ev.push({ hz: m[0], level: m[1], label: m[2], long: m[3], start: s, end: e || s, f });
    }
  }
  if (probFcs) probFcs.forEach((fc, i) => {
    if (!fc) { missing.push(`CPC ${PROB_KML[i].replace("_prob_D8_14", "").replace("prcp", "precipitation").replace("excess_heat", "heat")} risk`); return; }
    for (const f of clean(fc)) {
      const m = probHazard(f.properties.label || ""); if (!m || !f.properties.start) continue;
      ev.push({ hz: m[0], level: m[1], label: m[2], long: m[3], start: f.properties.start, end: f.properties.end || f.properties.start, f });
    }
  });
  return ev;
}

function summarize(ev, days) {
  const rows = [];
  for (const hz of ORDER) {
    const e = ev.filter(x => x.hz === hz); if (!e.length) continue;
    const cells = days.map(d => { const on = e.filter(x => x.start <= d && d <= x.end); return on.length ? on.reduce((m, x) => x.level > m.level ? x : m) : null; });
    if (!cells.some(Boolean)) continue;
    const peak = cells.reduce((m, c) => c && (!m || c.level > m.level) ? c : m, null);
    const peakStates = statesOf(e.filter(x => x.level === peak.level).map(x => x.f), 0.12);
    rows.push({ hz, cells, peak, peakStates, states: [...new Set([...statesOf(e.map(x => x.f)), ...peakStates])].sort(), when: ranges(cells.map((c, i) => c ? i : -1).filter(i => i >= 0), days), text: TEXT[hz][Math.min(peak.level, 3)] });
  }
  return rows;
}
function ranges(ix, days) {
  const parts = []; let s = null, p = null;
  for (const i of ix) { if (s === null) s = p = i; else if (i === p + 1) p = i; else { parts.push([s, p]); s = p = i; } }
  if (s !== null) parts.push([s, p]);
  return parts.map(([a, b]) => a === b ? dayInfo(days[a]).mon : `${dayInfo(days[a]).mon}–${dayInfo(days[b]).mon.replace(/^\w+ /, m => dayInfo(days[a]).mon.startsWith(m) ? "" : m)}`).join(", ");
}

// ---------------------------------------------------------------- draw (same look as the daily maps)
// Significant: CPC Moderate/High risk, or WPC flooding likely/occurring
const isMajor = x => ["MDT", "HIGH", "LIKELY", "FLOODING"].includes(x.label);
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const titleCase = t => t.replace(/\b\w+/g, (w, i) => i && /^(of|or|and|to|in|the)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1));

function draw({ title, days, rows, ev, missing, sourceLine, src, notes, notesFrom, notesMaxAge }) {
  const W = 1200, MAP_TOP = 96;
  let y = MAP_TOP;

  // Significant threat banner
  let alertSvg = "";
  const majors = rows.map(r => { const m = ev.filter(x => x.hz === r.hz && isMajor(x)); if (!m.length) return null;
    const top = m.reduce((a, b) => b.level > a.level ? b : a);
    const on = days.map((d, i) => m.some(x => x.start <= d && d <= x.end) ? i : -1).filter(i => i >= 0);
    return { r, text: `${src} ${top.long.toUpperCase()}: ${listStates(statesOf(m.filter(x => x.level === top.level).map(x => x.f), 0.1), 8)}${on.length ? " · " + ranges(on, days) : ""}` }; }).filter(Boolean);
  if (majors.length) {
    const bh = 46 + majors.length * 26;
    alertSvg = `<g><rect x="20" y="${y}" width="${W - 40}" height="${bh}" rx="8" fill="#fff" stroke="#e00000" stroke-width="4"/>
      <text x="40" y="${y + 30}" font-size="18" font-weight="700" fill="#c00000">⚠ SIGNIFICANT THREAT</text>
      ${majors.map((m, k) => `<rect x="40" y="${y + 46 + k * 26}" width="14" height="14" rx="2" fill="${HZ[m.r.hz].color}"/><text x="64" y="${y + 58 + k * 26}" font-size="${m.text.length > 95 ? 14 : m.text.length > 80 ? 15.5 : 17}" font-weight="700" fill="#1f2933">${esc(m.text)}</text>`).join("")}</g>`;
    y += bh + 12;
  }

  // Quadrants: one zoomed map per hazard, most significant first (up to 4)
  const rank = r => (majors.some(m => m.r === r) ? 1000 : 0) + r.peak.level * 100 + (ORDER.length - ORDER.indexOf(r.hz));
  const shown = rows.slice().sort((a, b) => rank(b) - rank(a)).slice(0, 4);
  const rest = rows.filter(r => !shown.includes(r));
  const prow = shown.length <= 2 ? [shown] : [shown.slice(0, 2), shown.slice(2)];
  const GAP = 12, PH = shown.length <= 2 ? 470 : 400, HEAD = 58;
  const op = lv => [0, 0.35, 0.55, 0.8][Math.min(3, lv)];
  let panels = "";
  for (const row of prow) {
    if (!row.length) continue;
    const pw = (W - 40 - GAP * (row.length - 1)) / row.length;
    row.forEach((r, k) => {
      const x = 20 + k * (pw + GAP), c = HZ[r.hz].color;
      const evs = ev.filter(e => e.hz === r.hz).sort((a, b) => a.level - b.level);
      // Zoom to the hazard (plus a margin), never tighter than ~14° x 8°, never wider than the lower 48
      let [[lo0, la0], [lo1, la1]] = geoBounds({ type: "FeatureCollection", features: evs.map(e => e.f) });
      lo0 -= 1.5; lo1 += 1.5; la0 -= 1.2; la1 += 1.2;
      const grow = (a0, a1, min) => { const m = (a0 + a1) / 2, h = Math.max(a1 - a0, min) / 2; return [m - h, m + h]; };
      [lo0, lo1] = grow(lo0, lo1, 14); [la0, la1] = grow(la0, la1, 8);
      lo0 = Math.max(lo0, -125.5); lo1 = Math.min(lo1, -66.5); la0 = Math.max(la0, 24); la1 = Math.min(la1, 49.6);
      const box = []; for (let i = 0; i <= 8; i++) { const t = i / 8; box.push([lo0 + (lo1 - lo0) * t, la0], [lo0 + (lo1 - lo0) * t, la1], [lo0, la0 + (la1 - la0) * t], [lo1, la0 + (la1 - la0) * t]); }
      const gp = geoPath(geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5])
        .fitExtent([[x + 10, y + HEAD + 6], [x + pw - 10, y + PH - 8]], { type: "MultiPoint", coordinates: box }));
      let shapes = ""; const seen = new Set();
      for (const e of evs) { const kk = `${e.level}|${geoArea(e.f).toFixed(9)}`; if (seen.has(kk)) continue; seen.add(kk);
        const d = gp(e.f); if (d) shapes += `<path d="${d}" fill="${c}" fill-opacity="${op(e.level)}" stroke="${c}" stroke-width="${1 + 0.5 * e.level}"/>`; }
      // Map labels like NOAA's: hazard name + dates on each area (largest parts first, no overlaps)
      const cands = [];
      for (const e of evs) { const g = e.f && e.f.geometry; if (!g) continue;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        for (const pc of polys) { const part = { type: "Feature", geometry: { type: "Polygon", coordinates: pc } };
          const ar = gp.area(part); if (ar < 120) continue; const [cx, cy] = gp.centroid(part); if (!isFinite(cx)) continue;
          cands.push({ e, ar, cx, cy }); } }
      cands.sort((a, b) => b.e.level - a.e.level || b.ar - a.ar);
      const placed = [], seenLbl = new Set(); let labels = "";
      const L0 = y + HEAD + 4, L1 = y + PH - 40;
      for (const k of cands) {
        const name = titleCase(k.e.long), md = dayInfo(k.e.start).md + (k.e.end && k.e.end !== k.e.start ? `–${dayInfo(k.e.end).md}` : "");
        const key2 = `${name}|${md}|${Math.round(k.cx / 40)}|${Math.round(k.cy / 40)}`; if (seenLbl.has(key2)) continue;
        const bw = Math.max(name.length * 7.4, md.length * 7.4) + 8, bh = 32;
        let spot = null;
        for (const [dx, dy] of [[0, 0], [0, -34], [0, 34], [bw * 0.6, 0], [-bw * 0.6, 0], [0, -68], [0, 68]]) {
          let bx = Math.min(Math.max(k.cx + dx - bw / 2, x + 4), x + pw - bw - 4), by = Math.min(Math.max(k.cy + dy - bh / 2, L0), L1 - bh);
          if (!placed.some(q => bx < q[0] + q[2] && q[0] < bx + bw && by < q[1] + q[3] && q[1] < by + bh)) { spot = [bx, by]; break; }
        }
        if (!spot) continue; seenLbl.add(key2); placed.push([spot[0], spot[1], bw, bh]);
        const tx = spot[0] + bw / 2;
        labels += `<g font-weight="700" text-anchor="middle" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">
          <text x="${tx}" y="${spot[1] + 13}" font-size="12.5" fill="#0f2a3d">${esc(name)}</text>
          <text x="${tx}" y="${spot[1] + 28}" font-size="12.5" fill="${HZ[r.hz].ink || "#0f2a3d"}">${esc(md)}</text></g>`;
      }
      // Key: the levels on this map, lightest to darkest
      const lv = []; for (const e of evs) if (!lv.some(l => l.long === e.long)) lv.push(e);
      let kx = x + 14, key = "";
      for (const e of lv.slice(-4)) { const t = cap(e.long.replace(/^(slight|moderate|high) risk of .*/i, "$1 risk"));
        key += `<rect x="${kx}" y="${y + PH - 30}" width="14" height="12" rx="2" fill="${c}" fill-opacity="${op(e.level)}" stroke="${c}" stroke-width="1.5"/><text x="${kx + 19}" y="${y + PH - 19}" font-size="12" fill="#1f2933">${esc(t)}</text>`;
        kx += 30 + t.length * 7.2; }
      if (key) key = `<rect x="${x + 8}" y="${y + PH - 36}" width="${kx - x - 4}" height="24" rx="5" fill="#fff" fill-opacity="0.92" stroke="#e2e5e9"/>` + key;
      const where = r.states.length ? listStates(r.states, row.length === 1 ? 16 : 9) : "";
      panels += `<g>
        <rect x="${x}" y="${y}" width="${pw}" height="${PH}" rx="10" fill="#dbe9f5"/>
        <path d="M${x} ${y + HEAD}V${y + 10}a10 10 0 0 1 10 -10H${x + pw - 10}a10 10 0 0 1 10 10V${y + HEAD}Z" fill="#fff"/>
        <rect x="${x}" y="${y}" width="7" height="${HEAD}" fill="${c}"/>
        <text x="${x + 20}" y="${y + 26}" font-size="20" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>
        <text x="${x + pw - 14}" y="${y + 26}" text-anchor="end" font-size="13" font-weight="700" fill="${HZ[r.hz].ink || c}">${esc(r.when.toUpperCase())}</text>
        <text x="${x + 20}" y="${y + 47}" font-size="14" font-weight="700" fill="#5f6b78">${esc(where)}</text>
        <clipPath id="clip-${r.hz}"><rect x="${x}" y="${y + HEAD}" width="${pw}" height="${PH - HEAD}"/></clipPath>
        <g clip-path="url(#clip-${r.hz})">
        <path d="${gp(nation)}" fill="#fff" stroke="#9aa5b1" stroke-width="1.2"/>
        ${shapes}
        <path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.8" stroke-opacity="0.6"/>
        <path d="${gp(nation)}" fill="none" stroke="#7d8894" stroke-width="1.2"/>
        ${labels}
        </g>
        ${key}
      </g>`;
    });
    y += PH + GAP;
  }
  if (!shown.length) {
    const gp = makeProjection(W, y, 470);
    panels += `<rect x="20" y="${y}" width="${W - 40}" height="470" rx="10" fill="#dbe9f5"/><path d="${gp(nation)}" fill="#fff" stroke="#7d8894" stroke-width="1.1"/><path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.7" stroke-opacity="0.55"/>`;
    y += 470 + GAP;
  }
  if (rest.length) { panels += `<text x="30" y="${y + 6}" font-size="15" fill="#5f6b78">Also in this period (not mapped): ${esc(rest.map(r => HZ[r.hz].title).join(" · "))}. Details below.</text>`; y += 22; }
  const MAP_END = y;

  // Day-by-day grid
  const GT = MAP_END + 8, LBL = 250, colW = (W - 60 - LBL) / days.length, RH = 44;
  let grid = `<text x="30" y="${GT + 22}" font-size="18" font-weight="700" fill="#0f2a3d">Day by day</text>`;
  days.forEach((d, i) => { const di = dayInfo(d), x = 30 + LBL + i * colW + colW / 2;
    grid += `<text x="${x}" y="${GT + 16}" text-anchor="middle" font-size="15" font-weight="700" fill="#0f2a3d">${di.short.toUpperCase()}</text><text x="${x}" y="${GT + 34}" text-anchor="middle" font-size="13" fill="#5f6b78">${di.md}</text>`; });
  rows.forEach((r, k) => {
    const y = GT + 46 + k * RH, c = HZ[r.hz].color;
    grid += `<rect x="30" y="${y}" width="${W - 60}" height="${RH - 6}" rx="6" fill="#fff" stroke="#e2e5e9"/><rect x="30" y="${y}" width="7" height="${RH - 6}" rx="3" fill="${c}"/>
      <text x="48" y="${y + 25}" font-size="16" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>`;
    r.cells.forEach((cell, i) => {
      const x = 30 + LBL + i * colW + 4;
      if (!cell) { grid += `<rect x="${x}" y="${y + 5}" width="${colW - 8}" height="${RH - 16}" rx="5" fill="#f1f3f5"/>`; return; }
      const o = Math.min(1, 0.4 + 0.2 * cell.level);
      grid += `<rect x="${x}" y="${y + 5}" width="${colW - 8}" height="${RH - 16}" rx="5" fill="${c}" fill-opacity="${o}"/><text x="${x + (colW - 8) / 2}" y="${y + 24}" text-anchor="middle" font-size="13" font-weight="700" fill="${o > 0.6 && !HZ[r.hz].darkLabel ? "#fff" : "#0f2a3d"}">${esc(cell.label)}</text>`;
    });
  });
  if (!rows.length) grid += `<text x="30" y="${GT + 72}" font-size="17" fill="#1f2933">No hazards are highlighted for this period.</text>`;
  let y0 = GT + 46 + Math.max(1, rows.length) * RH + 12;

  // Cards
  const cW = (W - 60 - 24) / 2, py = [y0, y0]; let cards = "";
  for (const r of rows) {
    const col = py[0] <= py[1] ? 0 : 1, x = 30 + col * (cW + 24), cy = py[col], c = HZ[r.hz].color;
    const level = r.peak.long; const fits = HZ[r.hz].title.length * 12 + r.when.length * 9.7 < cW - 50; const off = fits ? 0 : 22;
    const where = r.states.length ? wrap(listStates(r.states, 14), 60) : [];
    const body = wrap(`${level}${r.peakStates.length ? ` (${listStates(r.peakStates, 6)})` : ""}. ${r.text}`, 56);
    const h = 60 + off + where.length * 20 + 10 + body.length * 22 + 6;
    cards += `<g><rect x="${x}" y="${cy}" width="${cW}" height="${h}" rx="8" fill="#fff" stroke="#e2e5e9"/><rect x="${x}" y="${cy}" width="7" height="${h}" rx="3" fill="${c}"/>
      <text x="${x + 24}" y="${cy + 31}" font-size="20" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>
      ${fits ? `<text x="${x + cW - 16}" y="${cy + 30}" text-anchor="end" font-size="14" font-weight="700" fill="${HZ[r.hz].ink || c}">${esc(r.when.toUpperCase())}</text>` : `<text x="${x + 24}" y="${cy + 54}" font-size="14" font-weight="700" fill="${HZ[r.hz].ink || c}">${esc(r.when.toUpperCase())}</text>`}
      ${where.map((l, k) => `<text x="${x + 24}" y="${cy + 55 + off + k * 20}" font-size="15" font-weight="700" fill="#5f6b78">${esc(l)}</text>`).join("")}
      ${body.map((l, k) => `<text x="${x + 24}" y="${cy + 60 + off + where.length * 20 + 20 + k * 22}" font-size="16.5" fill="#1f2933">${esc(l)}</text>`).join("")}</g>`;
    py[col] += h + 14;
  }
  // Forecaster notes
  let notesSvg = "", ny = Math.max(...py) + 4;
  if (notes) {
    const NX = 30, NW = W - 60, CH = 118, LH = 23;
    const age = notes.issued ? diff(TODAY, notes.issued) : 99;
    const old = age > notesMaxAge;
    const hdr = `${notesFrom}${notes.time || notes.issued ? " · issued " + prettyIssued(notes.time, notes.issued) : ""}`;
    const items = [];
    if (notes.headline) wrap(notes.headline, CH - 4).forEach(l => items.push({ t: l, b: true }));
    let budget = 22;
    for (const p of notes.paras) { const ls = wrap(p, CH); if (budget <= 0) break;
      const take = ls.slice(0, budget); if (take.length < ls.length) take[take.length - 1] = take[take.length - 1].replace(/\s*\S*$/, " …");
      take.forEach(l => items.push({ t: l })); budget -= take.length; items.push({ gap: true }); }
    for (const b of notes.bullets) wrap(b, CH - 3).forEach((l, k) => items.push({ t: l, bullet: k === 0, indent: true }));
    while (items.length && items[items.length - 1].gap) items.pop();
    const lines = items.reduce((n, it) => n + (it.gap ? 0.45 : 1), 0);
    const h = 58 + (old ? 24 : 0) + lines * LH + 12;
    let yy = ny + 58 + (old ? 24 : 0), body = "";
    for (const it of items) {
      if (it.gap) { yy += LH * 0.45; continue; }
      const x0 = NX + 24 + (it.indent ? 20 : 0);
      if (it.bullet) body += `<circle cx="${NX + 32}" cy="${yy - 5}" r="3.5" fill="#0f2a3d"/>`;
      body += `<text x="${x0}" y="${yy}" font-size="16" ${it.b ? 'font-weight="700" ' : ""}fill="#1f2933">${esc(it.t)}</text>`;
      yy += LH;
    }
    notesSvg = `<g><rect x="${NX}" y="${ny}" width="${NW}" height="${h}" rx="8" fill="#fff" stroke="#e2e5e9"/><rect x="${NX}" y="${ny}" width="7" height="${h}" rx="3" fill="#0f2a3d"/>
      <text x="${NX + 24}" y="${ny + 31}" font-size="20" font-weight="700" fill="#0f2a3d">Forecaster notes</text>
      <text x="${NX + NW - 16}" y="${ny + 30}" text-anchor="end" font-size="14" font-weight="700" fill="${old ? "#c2410c" : "#5f6b78"}">${esc(hdr.toUpperCase())}</text>
      ${old ? `<text x="${NX + 24}" y="${ny + 56}" font-size="14" font-weight="700" fill="#c2410c">${esc(`Not current: these notes are ${age} days old; a newer discussion was not available.`)}</text>` : ""}
      ${body}</g>`;
    ny += h + 14;
  }
  const footY = ny + 2, H = footY + (missing.length ? 74 : 52);
  const a = dayInfo(days[0]), b = dayInfo(days[days.length - 1]);
  const time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<rect width="${W}" height="${H}" fill="#f4f6f8"/><rect width="${W}" height="${MAP_TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">${esc(title)}</text>
<text x="30" y="74" font-size="18" fill="#b9def2">${esc(`${a.short} ${a.mon} – ${b.short} ${b.mon}`)}</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">Updated ${esc(time)} CT</text>
${alertSvg}
${panels}
${grid}${cards}
${notesSvg}
<text x="30" y="${footY + 16}" font-size="14" fill="#5f6b78">${esc(sourceLine)}</text>
<text x="30" y="${footY + 36}" font-size="14" fill="#5f6b78">Extended outlooks are less certain and may change. Generated automatically; see official products for detail.</text>
${missing.length ? `<text x="30" y="${footY + 58}" font-size="14" font-weight="700" fill="#c2410c">Not available at build time: ${esc(missing.join(", "))}</text>` : ""}
</svg>`;
}

// ---------------------------------------------------------------- main
const g = (n, u) => getJSON(n, u, FIX);
const [t37, p37, w37, t814, p814, w814] = await Promise.all([g("t37", q(1)), g("p37", q(4)), g("w37", q(7)), g("t814", q(3)), g("p814", q(6)), g("w814", q(8))]);
const probs = await Promise.all(PROB_KML.map(n => getText(n, `${CPC}/${n}.kml`).then(parseKML)));
const [wpcNotes, cpcNotes] = await Promise.all([
  getPage("wpc_epd", WPC_EPD).then(h => { try { return parseWPC(h); } catch (e) { console.warn(`WPC notes: ${e.message}`); return null; } }),
  getPage("cpc_threats", CPC_PAGE).then(h => { try { return parseCPC(h); } catch (e) { console.warn(`CPC notes: ${e.message}`); return null; } })]);

let failures = 0;
for (const period of [
  { key: "days3-7", title: "Days 3–7 Hazards Outlook", n: 5, offset: 3, fcs: [[t37, "WPC temperature hazards"], [p37, "WPC precipitation hazards"], [w37, "WPC wildfire/drought"]], probs: null, src: "WPC", notes: wpcNotes, notesFrom: "WPC Extended Forecast Discussion", notesMaxAge: 1, notesName: "WPC forecaster notes",
    sourceLine: "Source: NOAA Weather Prediction Center Days 3–7 U.S. Hazards Outlook." },
  { key: "days8-14", title: "Days 8–14 Hazards Outlook", n: 7, offset: 8, fcs: [[t814, "CPC temperature hazards"], [p814, "CPC precipitation hazards"], [w814, "CPC wildfire/drought"]], probs, src: "CPC", notes: cpcNotes, notesFrom: "CPC Week-2 Hazards Outlook", notesMaxAge: 3, notesName: "CPC forecaster notes",
    sourceLine: "Source: NOAA Climate Prediction Center Week-2 U.S. Hazards Outlook (composite and probabilistic)." },
]) {
  const missing = [];
  const ev = eventsFrom(period.fcs, period.probs, missing);
  if (!period.notes) missing.push(period.notesName);
  const allMissing = period.fcs.every(([fc]) => !fc) && (!period.probs || period.probs.every(x => !x));
  if (allMissing) { console.error(`${period.key}: all sources failed - keeping the previous image`); failures++; continue; }
  // The outlook's own dates decide the columns (forecasts issued yesterday afternoon start a day earlier)
  const starts = ev.map(x => x.start).sort();
  let first = starts.length ? starts[0] : addDays(TODAY, period.offset);
  if (Math.abs(diff(first, addDays(TODAY, period.offset))) > 2) first = addDays(TODAY, period.offset);
  const days = [...Array(period.n)].map((_, i) => addDays(first, i));
  const rows = summarize(ev, days);
  const svg = draw({ title: period.title, days, rows, ev, missing, sourceLine: period.sourceLine, src: period.src, notes: period.notes, notesFrom: period.notesFrom, notesMaxAge: period.notesMaxAge });
  writeOutputs("docs", period.key, svg, { generated: now.toISOString(), days, hazards: rows.map(r => ({ hazard: r.hz, when: r.when, peak: r.peak.long, states: r.states, cells: r.cells.map(c => c && c.label) })), notes: period.notes, missing });
  console.log(`Wrote docs/${period.key}.png  (${rows.map(r => `${HZ[r.hz].title}: ${r.when}`).join("; ") || "no hazards"})`);
  if (missing.length) console.log(`  missing: ${missing.join(", ")}`);
}
if (failures === 2) process.exit(1);
