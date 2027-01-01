// BWO outlook maps in the same look as today's map: one map each
//   node ahead.mjs                  -> live data, writes docs/week.png (Days 3-7) and docs/days8-14.png, the same addresses as the earlier maps
//   node ahead.mjs --fixtures DIR   -> saved files instead (testing)
import fs from "fs";
import path from "path";
import { MS, BBOX, GEO, TZ, getJSON, clean } from "./lib.mjs";
import { place, drawMap } from "./mapkit.mjs";
const args = process.argv.slice(2), FIX = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const now = FIX && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const ymd = d => d.toLocaleDateString("en-CA", { timeZone: TZ }), TODAY = ymd(now);
const add = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const md = s => new Date(Date.parse(s + "T12:00:00Z")).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const span = (a, b) => a === b ? md(a) : md(a).slice(0, 3) === md(b).slice(0, 3) ? `${md(a)}–${+b.slice(8)}` : `${md(a)}–${md(b)}`;

// hazard label -> [hazard, score, name on the map, what it means]. Flooding areas are left off: they are mostly rivers already in flood.
const LABEL = {
  "Severe Weather": ["severe", 88, "Severe Storms", "Damaging Wind, Hail and Tornadoes Possible"], "Heavy Ice": ["winter", 92, "Ice Storm", "Dangerous Travel, Power Outages Possible"], "Freezing Rain": ["winter", 86, "Freezing Rain", "Icy Roads Possible"],
  "Heavy Snow": ["winter", 80, "Heavy Snow", "Difficult Travel Possible"], "Hazardous Cold": ["cold", 76, "Hazardous Cold", "Limit Time Outdoors, Dress in Layers"], "Hazardous Heat": ["heat", 76, "Hazardous Heat", "Limit Time Outdoors, Drink Water"], "Excessive Heat": ["heat", 84, "Dangerous Heat", "Limit Time Outdoors, Drink Water"],
  "Critical Wildfire Risk": ["fire", 74, "Wildfire Danger", "Fires Could Spread Quickly"], "Heavy Rain": ["flood", 70, "Heavy Rain", "Localized Flooding Possible"], "Heavy Precipitation": ["flood", 70, "Heavy Rain", "Localized Flooding Possible"],
  "High Winds": ["wind", 66, "High Winds", "Gusts Over 55 mph Possible"], "Frost/Freeze": ["cold", 0, "Frost and Freeze", ""], "Much Below Normal Temperatures": ["cold", 62, "Unusual Cold", "Well Below Normal Temperatures"],
};
const g = (n, u) => getJSON(n, u, FIX), V = `${MS}/vector/rest/services`, HZD = `${V}/hazards/cpc_weather_hazards/MapServer`;
const q = l => `${HZD}/${l}/query?where=1%3D1&outFields=label,start_date,end_date${BBOX}${GEO}`, day = v => new Date(+v).toISOString().slice(0, 10);

// areas -> the top three hazards plus everything else. One hazard = its strongest areas; weaker ones stay in the soft color.
function rank(areas) {
  const by = {}; for (const a of areas) (by[a.k] ||= []).push(a);
  const all = Object.entries(by).map(([k, v]) => { const s = Math.max(...v.map(a => a.score)), lead = v.find(a => a.score === s), feats = v.filter(a => a.score >= Math.min(s, 60) && a.name === lead.name || a.score === s).filter(a => a.score >= 60 || a.score === s);
    const p = place(feats.map(a => a.f)); return { k, score: s, title: lead.name, what: lead.what, feats: feats.map(a => a.f), st: p.st, where: p.name, when: span(feats.map(a => a.a).sort()[0], feats.map(a => a.b).sort().pop()) }; })
    .filter(t => t.score > 0 && t.st.length).sort((a, b) => b.score - a.score);
  const top = all.filter(t => t.score >= 60).slice(0, 3); if (!top.length && all.length) top.push(all[0]);
  const named = new Set(top.flatMap(t => t.feats)), soft = {}; for (const a of areas) if (!named.has(a.f)) (soft[a.k] ||= []).push(a.f);
  return { top, soft };
}
const fromHazards = (fc, from) => clean(fc).filter(f => LABEL[f.properties.label] && f.properties.start_date).map(f => { const [k, score, name, what] = LABEL[f.properties.label], a = day(f.properties.start_date), b = day(f.properties.end_date || f.properties.start_date); return { k, score, name, what, f, a: a < from ? from : a, b }; }).filter(x => x.b >= from);

// ---------------------------------------------------------------- Days 3-7: WPC hazards + WPC rainfall risk (Days 3-5) + SPC severe risk (Days 4-7)
async function days37() {
  const from = add(TODAY, 2), to = add(TODAY, 6), SPC = `${V}/outlooks/SPC_wx_outlks/MapServer`, ERO = `${V}/hazards/wpc_precip_hazards/MapServer`;
  const [p, t, w, ...rest] = await Promise.all([g("wpcp", q(4)), g("wpct", q(1)), g("wpcw", q(7)), ...[2, 3, 4].map(l => g(`ero${l + 1}`, `${ERO}/${l}/query?where=1%3D1&outFields=outlook,dn,valid_time${GEO}`)), ...[21, 22, 23, 24].map((l, i) => g(`spc${i + 4}`, `${SPC}/${l}/query?where=1%3D1&outFields=dn,idp_source${GEO}`))]);
  if (!p && !t) { console.error("Days 3-7: no WPC data - keeping the previous map"); return false; }
  const missing = [[p, "Precipitation"], [t, "Temperature and Wind"], [w, "Wildfire"]].filter(([d]) => !d).map(([, n]) => "WPC " + n), areas = [p, t, w].filter(Boolean).flatMap(fc => fromHazards(fc, from));
  rest.slice(0, 3).forEach((fc, i) => { if (!fc) return missing.push(`WPC Rainfall Day ${i + 3}`); for (const f of clean(fc)) { const o = f.properties.outlook || "", r = /high/i.test(o) ? [97, "High", 4] : /moderate/i.test(o) ? [90, "Moderate", 3] : null; if (!r) continue;
    const m = /(\d{2})Z\s+(\d{2})\/(\d{2})\/(\d{2})/.exec(f.properties.valid_time || ""), d = m ? ymd(new Date(Date.UTC(2000 + +m[4], m[2] - 1, +m[3], +m[1]))) : add(TODAY, 2 + i); if (d >= from) areas.push({ k: "flood", score: r[0], name: "Flash Flooding", what: `${r[1]} Risk (Level ${r[2]} of 4)`, f, a: d, b: d }); } });
  rest.slice(3).forEach((fc, i) => { if (!fc) return missing.push(`SPC Day ${i + 4}`); for (const f of clean(fc)) { const n = +f.properties.dn; if (n < 15) continue; const m = /_(\d{4})(\d\d)(\d\d)_/.exec(f.properties.idp_source || ""), d = m ? add(`${m[1]}-${m[2]}-${m[3]}`, i + 3) : add(TODAY, 3 + i); if (d >= from) areas.push({ k: "severe", score: n >= 30 ? 94 : 88, name: "Severe Storms", what: `${n}% or Greater Chance Nearby`, f, a: d, b: d }); } });
  const { top, soft } = rank(areas);
  drawMap({ file: "week", kicker: `Days 3–7 Most Significant Weather  ·  ${span(from, to)}`, top, soft, outlook: true, keyNames: { flood: "Heavy Rain", winter: "Snow and Ice" }, softTitle: "Also Possible:", source: "WPC and SPC Outlooks  ·  Forecasts May Change", missing, now, quiet: ["No Major Weather Threats Expected", "No Hazards Highlighted for Days 3–7"] });
  return true;
}

// ---------------------------------------------------------------- Days 8-14: CPC risk areas. Moderate and High are named, Slight is soft.
function parseKML(text) {
  if (!text) return null;
  const xy = s => s.trim().split(/\s+/).map(t => t.split(",").slice(0, 2).map(Number)).filter(p => p.length === 2 && p.every(isFinite)), iso = m => m && `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`, features = [];
  for (const pm of text.match(/<Placemark[\s\S]*?<\/Placemark>/g) || []) {
    const label = ((/<name>([\s\S]*?)<\/name>/.exec(pm) || [])[1] || "").trim(), desc = ((/<description>([\s\S]*?)<\/description>/.exec(pm) || [])[1] || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ");
    const d = k => iso(new RegExp(k + "\\s*:?\\s*(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})").exec(desc)), a = d("Start_Date"), b = d("End_Date") || a, polys = [];
    for (const pg of pm.match(/<Polygon[\s\S]*?<\/Polygon>/g) || []) { const o = (/<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(pg) || [])[1]; if (o) polys.push([xy(o), ...[...pg.matchAll(/<innerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)].map(m => xy(m[1]))]); }
    if (label && a && polys.length) features.push({ type: "Feature", properties: { label, a, b }, geometry: { type: "MultiPolygon", coordinates: polys } });
  }
  return { type: "FeatureCollection", features };
}
async function getKML(name) {
  if (FIX) { const f = path.join(FIX, name + ".kml"); return fs.existsSync(f) ? parseKML(fs.readFileSync(f, "utf8")) : { type: "FeatureCollection", features: [] }; }
  for (let k = 1; k <= 3; k++) { try { const r = await fetch(`https://www.cpc.ncep.noaa.gov/products/predictions/threats/${name}.kml`, { headers: { "User-Agent": "BWO-impacts-map (github actions)" } }); if (r.ok) return parseKML(await r.text()); if (r.status === 404) return { type: "FeatureCollection", features: [] }; } catch (e) { console.warn(`${name}: ${e.message}`); } await new Promise(r => setTimeout(r, 3000 * k)); }
  return null;
}
async function days814() {
  const SRC = [["prcp_prob_D8_14", "Precipitation", "flood", 4, "Heavy Precipitation", "Flooding Possible"], ["snow_prob_D8_14", "Snow", "winter", 5, "Heavy Snow", "Difficult Travel Possible"], ["wind_prob_D8_14", "Wind", "wind", 2, "High Winds", "Power Outages Possible"], ["temp_prob_D8_14", "Temperature", null, 3], ["excess_heat_prob_D8_14", "Heat", "heat", 6, "Dangerous Heat", "Limit Time Outdoors"]];
  const got = await Promise.all(SRC.map(([n]) => getKML(n))), missing = SRC.filter((_, i) => !got[i]).map(s => "CPC " + s[1]), areas = [];
  if (got.every(x => !x)) { console.error("Days 8-14: no CPC data - keeping the previous map"); return false; }
  got.forEach((fc, i) => { let [, , k, bonus, name, what] = SRC[i]; for (const f of fc ? clean(fc) : []) { const p = f.properties, m = /^(Slight|Moderate|High)\s+Risk/i.exec(p.label); if (!m) continue;
    let K = k, N = name, Y = what; if (!K) { if (/below|cold/i.test(p.label)) [K, N, Y] = ["cold", "Unusual Cold", "Well Below Normal Temperatures"]; else [K, N, Y] = ["heat", "Unusual Warmth", "Well Above Normal Temperatures"]; }
    const lv = { slight: 50, moderate: 80, high: 92 }[m[1].toLowerCase()]; areas.push({ k: K, score: lv + bonus, name: N, what: `${m[1]} Risk, ${Y}`, f, a: p.a, b: p.b }); } });
  const { top, soft } = rank(areas), from = areas.map(a => a.a).sort()[0] || add(TODAY, 7), a = Math.abs(Date.parse(from) - Date.parse(add(TODAY, 7))) > 2 * 864e5 ? add(TODAY, 7) : from;
  drawMap({ file: "days8-14", kicker: `Days 8–14 Most Significant Weather  ·  ${span(a, add(a, 6))}`, top, soft, outlook: true, keyNames: { flood: "Heavy Rain", winter: "Snow and Ice" }, softTitle: "Slight Risk:", source: "NWS Climate Prediction Center Outlook  ·  Forecasts May Change", missing, now, quiet: ["No Major Weather Threats Expected", "No Hazards Highlighted for Days 8–14"] });
  return true;
}
// one map failing never stops the other; a map that fails keeps its previous picture
const ok = []; for (const [n, f] of [["Days 3-7", days37], ["Days 8-14", days814]]) { try { ok.push(await f()); } catch (e) { console.error(`${n}: ${e.stack || e}`); ok.push(false); } }
if (ok[0]) for (const x of ["png", "json"]) fs.copyFileSync(`docs/week.${x}`, `docs/days3-7.${x}`); // older address, still works
if (!ok.every(Boolean)) process.exit(1);
