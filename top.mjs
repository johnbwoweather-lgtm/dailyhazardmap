// BWO Today's Most Significant Weather, one map -> docs/impacts.png (same address as the earlier maps)
//   node top.mjs                    -> live data
//   node top.mjs --fixtures DIR     -> saved JSON files instead (testing)
import { MS, BBOX, GEO, TZ, getJSON, getAlertsChecked, clean } from "./lib.mjs";
import { HZ, place, drawMap } from "./mapkit.mjs";
const args = process.argv.slice(2);
const FIX = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const now = FIX && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const TYPES = Object.values(HZ).flatMap(h => Object.keys(h.alerts));
const NAME = { "Hurricane Warning": "Hurricane", "Storm Surge Warning": "Storm Surge", "Tropical Storm Warning": "Tropical Storm", "Tornado Warning": "Tornadoes", "Flash Flood Warning": "Flash Flooding",
  "Blizzard Warning": "Blizzard", "Ice Storm Warning": "Ice Storm", "Winter Storm Warning": "Winter Storm", "Lake Effect Snow Warning": "Lake-Effect Snow", "Extreme Wind Warning": "Extreme Wind", "High Wind Warning": "Damaging Wind",
  "Extreme Heat Warning": "Dangerous Heat", "Excessive Heat Warning": "Dangerous Heat", "Extreme Cold Warning": "Dangerous Cold", "Red Flag Warning": "Wildfire Danger" };
const WHAT = { tropical: "Follow Local Officials' Instructions", severe: "Damaging Wind, Hail and Tornadoes Possible", flood: "Flash Flooding Ongoing or Likely", winter: "Dangerous Travel", wind: "Power Outages and Downed Trees Possible",
  heat: "Limit Time Outdoors, Drink Water", cold: "Limit Time Outdoors, Dress in Layers", fire: "Fires Could Spread Quickly" };
const SPC = { HIGH: [99, "High", 5], MDT: [92, "Moderate", 4], ENH: [80, "Enhanced", 3], SLGT: [62, "Slight", 2] };
const ERO = [[/high/i, 97, "High", 4], [/moderate/i, 84, "Moderate", 3], [/slight/i, 55, "Slight", 2]];

// ---------------------------------------------------------------- data
const CHART = `${MS}/vector/rest/services/outlooks/natl_fcst_wx_chart/MapServer`, NEAR = "&geometry=-130,20,-62,53&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&f=geojson";
const g = (n, u) => getJSON(n, u, FIX);
const wwa = await getAlertsChecked(`${MS}/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query?where=${encodeURIComponent(`prod_type IN (${TYPES.map(t => `'${t}'`).join(",")})`)}&outFields=prod_type,onset,ends,expiration${BBOX}${GEO}`, TYPES, FIX);
const [ero, spc, hl, fronts, text] = await Promise.all([
  g("ero1", `${MS}/vector/rest/services/hazards/wpc_precip_hazards/MapServer/0/query?where=1%3D1&outFields=outlook,dn,valid_time${GEO}`),
  g("spc1", `${MS}/vector/rest/services/outlooks/SPC_wx_outlks/MapServer/1/query?where=1%3D1&outFields=label,dn,valid${GEO}`),
  g("hl1", `${CHART}/1/query?where=1%3D1&outFields=feat${NEAR}`), g("fronts1", `${CHART}/2/query?where=1%3D1&outFields=feat${NEAR}`),
  g("text", `https://api.weather.gov/alerts/active?status=actual&event=${encodeURIComponent("High Wind Warning,Extreme Wind Warning,Winter Storm Warning,Blizzard Warning,Lake Effect Snow Warning,Ice Storm Warning")}`)]);
const missing = [[ero, "WPC Rainfall Outlook"], [spc, "SPC Severe Outlook"], [hl, "Highs and Lows"], [fronts, "Fronts"]].filter(([d]) => !d).map(([, n]) => n);
const alerts = clean(wwa), ofType = t => alerts.filter(f => f.properties.prod_type === t);

// ---------------------------------------------------------------- amounts, from the WHAT part of the NWS warnings (left out when there is no clear number)
const L48 = /^(AL|AZ|AR|CA|CO|CT|DE|DC|FL|GA|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)/;
const whatOf = types => ((text && text.features) || []).map(f => f.properties || {}).filter(p => types.includes(p.event) && ((p.geocode && p.geocode.UGC) || []).some(u => L48.test(u)))
  .map(p => ((/\*\s*WHAT\.\.\.([\s\S]*?)(?:\n\s*\n\*|\n\*|$)/.exec(p.description || "") || [])[1] || "").replace(/\s+/g, " "));
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
function gusts(types) { const v = whatOf(types).flatMap(t => [...t.matchAll(/gust[a-z]*[^.]*?(\d{2,3})(?:\s*(?:to|-)\s*(\d{2,3}))?\s*mph/gi)].map(m => +(m[2] || m[1]))).filter(n => n >= 40 && n <= 200); return v.length ? Math.max(...v) : 0; }
function snow(types) { // largest forecast snow total, in inches. Elevations ("above 8000 feet") are too big to count as snow.
  const v = whatOf(types).filter(t => /snow/i.test(t)).flatMap(t => [...t.matchAll(/(\d[\d,]*(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s*(inch(?:es)?|feet|foot|ft)\b/gi)]
    .map(m => { const n = WORDS[m[1].toLowerCase()] || +m[1].replace(/,/g, ""); return /^f/i.test(m[2]) ? (n <= 12 ? n * 12 : 0) : n; })).filter(n => n > 0 && n <= 144);
  return v.length ? Math.max(...v) : 0; }

// ---------------------------------------------------------------- when
const ymd = d => d.toLocaleDateString("en-CA", { timeZone: TZ }), TODAY = ymd(now);
const dayNo = s => Math.round((Date.parse(s + "T00:00:00Z") - Date.parse(TODAY + "T00:00:00Z")) / 864e5);
const dayName = n => new Date(Date.parse(TODAY + "T12:00:00Z") + n * 864e5).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
function when(feats) {
  const span = feats.map(f => { const p = f.properties, e = p.ends || p.expiration; return [p.onset ? dayNo(ymd(new Date(p.onset))) : 0, e ? dayNo(ymd(new Date(new Date(e) - 6e4))) : 0]; });
  const a = Math.max(0, Math.min(...span.map(s => s[0]))), b = Math.max(a, ...span.map(s => s[1]));
  const nm = n => n === 0 ? "Today" : dayName(n);
  return b > 6 ? `${nm(a)} Into Next Week` : a === b ? nm(a) : `${nm(a)}–${nm(b)}`;
}

// ---------------------------------------------------------------- pick the top three
const threats = [];
for (const [k, h] of Object.entries(HZ)) {
  let best = null;
  const types = Object.keys(h.alerts).filter(t => h.alerts[t] > 0 && ofType(t).length).sort((a, b) => h.alerts[b] - h.alerts[a]);
  if (types.length) best = { k, score: h.alerts[types[0]], name: NAME[types[0]], feats: types.flatMap(ofType), lead: ofType(types[0]), what: WHAT[k], types };
  if (k === "severe" && spc) { const c = clean(spc).filter(f => SPC[String(f.properties.label).toUpperCase()]), top = c.sort((a, b) => SPC[b.properties.label.toUpperCase()][0] - SPC[a.properties.label.toUpperCase()][0])[0];
    if (top) { const [score, nm, n] = SPC[top.properties.label.toUpperCase()], lead = c.filter(f => f.properties.label === top.properties.label); if (!best || score >= best.score) best = { k, score, name: "Severe Storms", feats: lead, lead, what: `${nm} Risk (Level ${n} of 5)`, when: "Today & Tonight" }; } }
  if (k === "flood" && ero) { const r = f => ERO.find(([re]) => re.test(f.properties.outlook || "")), c = clean(ero).filter(r).sort((a, b) => r(b)[1] - r(a)[1]), top = c[0];
    if (top) { const [, score, nm, n] = r(top), lead = c.filter(f => r(f) === r(top)); if (!best || score >= best.score) best = { k, score, name: "Flash Flooding", feats: lead, lead, what: `${nm} Risk (Level ${n} of 4)`, when: "Today & Tonight" }; } }
  if (!best) continue;
  if (k === "wind") { const v = gusts(best.types); if (v) { best.what = `Gusts up to ${v} mph`; console.log("  strongest gust text:", whatOf(best.types).find(t => t.includes(String(v)))); } }
  if (k === "winter") { const v = snow(best.types); console.log("  most snow:", v, "in. from:", whatOf(best.types).find(t => t.includes(String(v)) || t.includes(`${v / 12} feet`))); if (v >= 6 && best.name === "Winter Storm") best.name = "Heavy Snow"; if (v >= 4 && best.name !== "Ice Storm") best.what = v >= 24 ? `Up to ${Math.floor(v / 12)} ft on the Highest Terrain` : `Up to ${Math.round(v)} in. of Snow`; }
  const pl = place(best.feats); best.title = best.name; best.st = pl.st; best.where = pl.name; best.when = best.when || when(best.feats);
  if (best.st.length) threats.push(best);
}
threats.sort((a, b) => b.score - a.score);
const top = threats.filter(t => t.score >= 60).slice(0, 3);
if (!top.length && threats.length) top.push(threats[0]);                       // a quiet day still names the one Slight risk in effect


// everything else in effect, in soft colors
const named = new Set(top.flatMap(t => t.feats)), soft = {};
for (const k of Object.keys(HZ)) soft[k] = alerts.filter(f => f.properties.prod_type in HZ[k].alerts && !named.has(f));
// never say "no major threats" when a risk outlook could not be loaded
if (!top.length && (!ero || !spc)) { console.error(`Quiet map not confirmed (missing: ${missing.join(", ")}) - keeping the previous map`); process.exit(1); }
drawMap({ file: "impacts", kicker: `Today’s Most Significant Weather  ·  ${now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" })}`, top, soft, fronts, hl, softTitle: "Other Alerts:",
  source: "NWS, WPC and SPC Data  ·  Check Local Alerts", missing, now, quiet: ["No Major Weather Threats Today", Object.values(soft).some(v => v.length) ? "Other Alerts in Effect Are Shown in Soft Colors" : "No Warnings or Elevated Risk Areas in Effect"] });
