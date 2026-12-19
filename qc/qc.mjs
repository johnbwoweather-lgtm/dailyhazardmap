// BWO Quality Control: checks the GitHub workflows, the published outputs, and the weather
// shown on the BWO Monitor page (rainforecaster.com/bwo/). Writes qc-out/report.json and
// qc-out/report.md. Changes nothing; a Claude scheduled task reads the report and tells the owner.
import fs from "node:fs";

const OWNER = "johnbwoweather-lgtm";
const REPOS = ["dailyhazardmap", "Weather-Summary", "BWO-Weekly-Weather-Briefing"];
const UA = "BWO Quality Control (john.bwoweather@gmail.com)";
const TOKEN = process.env.GITHUB_TOKEN || "";
const now = new Date();
const hoursAgo = iso => iso ? Math.round((now - new Date(iso)) / 36e5 * 10) / 10 : null;

async function get(url, { json = true, gh = false, tries = 3 } = {}) {
  let err;
  for (let i = 1; i <= tries; i++) {
    try {
      const headers = { "User-Agent": UA, Accept: gh ? "application/vnd.github+json" : "application/geo+json, application/json" };
      if (gh && TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return json ? await r.json() : await r.text();
    } catch (e) { err = e; await new Promise(s => setTimeout(s, 2000 * i)); }
  }
  throw err;
}

// ------------------------------------------------------------ 1. GitHub workflows
async function workflows() {
  const out = [];
  for (const repo of REPOS) {
    const base = `https://api.github.com/repos/${OWNER}/${repo}`;
    let wfs;
    try { wfs = (await get(`${base}/actions/workflows?per_page=100`, { gh: true })).workflows; }
    catch (e) { out.push({ repo, error: `could not list workflows: ${e.message}` }); continue; }
    for (const wf of wfs) {
      if (wf.state !== "active") continue;
      const item = { repo, workflow: wf.name, file: wf.path };
      try {
        const runs = (await get(`${base}/actions/workflows/${wf.id}/runs?per_page=10&exclude_pull_requests=true`, { gh: true })).workflow_runs;
        const done = runs.filter(r => r.status === "completed");
        const last = done[0];
        if (!last) { item.status = "never ran"; out.push(item); continue; }
        Object.assign(item, {
          branch: last.head_branch, event: last.event, conclusion: last.conclusion,
          finished: last.updated_at, hours_ago: hoursAgo(last.updated_at), url: last.html_url,
          recent: done.slice(0, 10).map(r => r.conclusion),
        });
        const lastOk = done.find(r => r.conclusion === "success");
        item.last_success_hours_ago = lastOk ? hoursAgo(lastOk.updated_at) : null;
        if (last.conclusion !== "success" && last.conclusion !== "skipped") {
          // Which steps failed, and the error messages GitHub recorded
          const jobs = (await get(`${base}/actions/runs/${last.id}/jobs`, { gh: true })).jobs;
          item.failed = [];
          for (const j of jobs.filter(j => j.conclusion === "failure")) {
            const steps = (j.steps || []).filter(s => s.conclusion === "failure").map(s => s.name);
            let notes = [];
            try { notes = (await get(`${base}/check-runs/${j.id}/annotations`, { gh: true })).filter(a => a.annotation_level !== "notice").map(a => a.message.slice(0, 300)); } catch {}
            item.failed.push({ job: j.name, steps, messages: notes.slice(0, 5) });
          }
        }
      } catch (e) { item.error = e.message; }
      out.push(item);
    }
  }
  return out;
}

// ------------------------------------------------------------ 2. Published outputs
async function outputs() {
  const o = {};
  const PAGES = `https://${OWNER}.github.io`;
  try { const j = await get(`${PAGES}/dailyhazardmap/impacts.json?t=${Date.now()}`); o.impacts_map = { generated: j.generated, hours_ago: hoursAgo(j.generated), impacts: (j.impacts || []).map(i => i.title), missing_sources: j.missing || [] }; }
  catch (e) { o.impacts_map = { error: e.message }; }
  try { const j = await get(`${PAGES}/dailyhazardmap/mirror/status.json?t=${Date.now()}`);
    o.email_images = { run: j.run_utc, hours_ago: hoursAgo(j.run_utc), failed: Object.entries(j.images || {}).filter(([, v]) => !v.ok).map(([k, v]) => ({ image: k, error: v.error, kept_previous_copy: v.kept_previous_copy })) }; }
  catch (e) { o.email_images = { error: e.message }; }
  for (const f of ["map_tv.png", "map_forecast.png"]) {
    try { const c = await get(`https://api.github.com/repos/${OWNER}/Weather-Summary/commits?path=${f}&per_page=1`, { gh: true });
      o[`weekly_map_${f.replace(".png", "")}`] = { last_updated: c[0]?.commit?.committer?.date, hours_ago: hoursAgo(c[0]?.commit?.committer?.date), message: c[0]?.commit?.message }; }
    catch (e) { o[`weekly_map_${f}`] = { error: e.message }; }
  }
  try { const j = await get(`${PAGES}/BWO-Weekly-Weather-Briefing/status.json?t=${Date.now()}`); o.weekly_briefing = { deck_date: j.deck_date, warnings: j.warnings || [] }; }
  catch (e) { o.weekly_briefing = { error: e.message }; }
  return o;
}

// ------------------------------------------------------------ 3. BWO Monitor weather
// Same data, coordinates and flag rules as the page's "Active Weather Hazards" module.
const METRICS = {
  gust:   { name: "Wind gust",     dir: ">=", levels: [[60, "warning"], [50, "watch"], [35, "advisory"]], label: v => `Gusts ${Math.round(v)} mph` },
  precip: { name: "Precipitation", dir: ">=", levels: [[2, "watch"], [1, "advisory"]],                    label: v => `Precip ${v.toFixed(1)} in` },
  snow:   { name: "Snowfall",      dir: ">=", levels: [[6, "watch"], [2, "advisory"]],                    label: v => `Snow ${v.toFixed(1)} in` },
  high:   { name: "High temp",     dir: ">=", levels: [[105, "watch"], [100, "advisory"]],                label: v => `High ${Math.round(v)}°F` },
  low:    { name: "Low temp",      dir: "<=", levels: [[0, "watch"], [10, "advisory"]],                   label: v => `Low ${Math.round(v)}°F` },
};
const RANK = { warning: 0, watch: 1, advisory: 2, statement: 3 };
const levelOf = e => { e = (e || "").toLowerCase(); return e.includes("warning") || e.includes("emergency") ? "warning" : e.includes("watch") ? "watch" : e.includes("advisory") ? "advisory" : "statement"; };
const levelFor = (m, v) => { if (v == null || !isFinite(v)) return null; for (const [t, l] of m.levels) if (m.dir === ">=" ? v >= t : v <= t) return l; return null; };
const API = "https://api.weather.gov", GEO = { headers: {} };
function localDate(ms, tz) { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }
// The report saves SAVE_DAYS of forecast (the SDC Weather Impact sheet uses them all); flags still use the first FLAG_DAYS, like the page.
const SAVE_DAYS = 8, FLAG_DAYS = 5;
function nextDays(tz) { const s = new Date(localDate(Date.now(), tz) + "T12:00:00Z"); return Array.from({ length: SAVE_DAYS }, (_, i) => new Date(s.getTime() + i * 864e5).toISOString().slice(0, 10)); }
function conv(v, u = "") { if (/degC/.test(u)) return v * 9 / 5 + 32; if (/km_h-1/.test(u)) return v * 0.621371; if (/m_s-1/.test(u)) return v * 2.23694; if (/:mm$/.test(u)) return v / 25.4; if (/:m$/.test(u)) return v * 39.3701; return v; }
function durHours(d) { const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(d || "") || []; return Math.max(1, (+m[1] || 0) * 24 + (+m[2] || 0)); }
function inRing(lon, lat, ring) { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
function inGeometry(lon, lat, g) { if (!g) return false; const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []; return polys.some(p => inRing(lon, lat, p[0]) && !p.slice(1).some(h => inRing(lon, lat, h))); }

async function nwsDays(z) {
  const g = (await get(z.gridUrl)).properties, tz = z.timeZone || "UTC", dates = nextDays(tz), acc = {};
  dates.forEach(d => { acc[d] = { gust: null, precip: 0, snow: 0, high: null, low: null, pop: null, precip_hours: 0, snow_hours: 0 }; });   // *_hours: hours with NWS amounts (0 = none issued, not dry)
  const each = (s, fn) => { for (const v of (s && s.values) || []) { if (v.value == null) continue; const [t, d] = v.validTime.split("/"); const n = durHours(d), t0 = Date.parse(t), val = conv(v.value, s.uom); for (let h = 0; h < n; h++) { const a = acc[localDate(t0 + h * 36e5, tz)]; if (a) fn(a, val, n); } } };
  each(g.windGust, (a, v) => { a.gust = Math.max(a.gust ?? -Infinity, v); });
  each(g.quantitativePrecipitation, (a, v, n) => { a.precip += v / n; a.precip_hours++; });
  each(g.snowfallAmount, (a, v, n) => { a.snow += v / n; a.snow_hours++; });
  each(g.probabilityOfPrecipitation, (a, v) => { a.pop = Math.max(a.pop ?? 0, v); });
  each(g.temperature, (a, v) => { a.high = Math.max(a.high ?? -Infinity, v); a.low = Math.min(a.low ?? Infinity, v); });
  return dates.map(d => ({ date: d, ...acc[d] }));
}
async function omDays(L) {
  const d = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${L.lat}&longitude=${L.lon}&daily=temperature_2m_max,temperature_2m_min,rain_sum,snowfall_sum,wind_gusts_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&forecast_days=${SAVE_DAYS}`)).daily;
  return d.time.map((date, i) => ({ date, high: d.temperature_2m_max[i], low: d.temperature_2m_min[i], precip: d.rain_sum[i], snow: d.snowfall_sum[i], gust: d.wind_gusts_10m_max[i] }));
}
function flagsOf(days) {
  const by = {};   // metric -> worst flag
  days.slice(0, FLAG_DAYS).forEach(day => Object.entries(METRICS).forEach(([k, m]) => {
    const l = levelFor(m, day[k]); if (!l) return;
    if (!by[k] || RANK[l] < RANK[by[k].level]) by[k] = { level: l, text: `${m.label(day[k])} ${day.date}` };
  }));
  return by;
}

async function weather() {
  const { locations } = JSON.parse(fs.readFileSync(new URL("./locations.json", import.meta.url)));
  let mds = null, mdErr = "";
  try {
    const d = await get("https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=1%3D1&outFields=*&returnGeometry=true&outSR=4326&f=geojson");
    mds = (d.features || []).map(f => { const p = f.properties || {}; const m = /(\d{1,4})/.exec(p.name || "") || /md(\d{3,4})/i.exec(p.popupinfo || ""); return m && f.geometry ? { num: String(+m[1]), geometry: f.geometry } : null; }).filter(Boolean);
  } catch (e) { mdErr = e.message; }
  const out = [];
  for (const L of locations) {
    const r = { name: L.name, outages: [], notes: [] };
    let z = null;
    try { const p = (await get(`${API}/points/${L.lat},${L.lon}`)).properties;
      z = { office: p.cwa, forecastZone: (p.forecastZone || "").split("/").pop(), countyZone: (p.county || "").split("/").pop(), gridUrl: p.forecastGridData, timeZone: p.timeZone }; r.nws_office = z.office; }
    catch (e) { r.outages.push(`NWS point lookup failed (${e.message}): hazards and NWS flags would show Unavailable`); }
    // Hazards exactly as the summary tiles get them (zone query + point/zone filter)
    if (z) try {
      const d = await get(`${API}/alerts/active?zone=${[z.forecastZone, z.countyZone].filter(Boolean).join(",")}`); const seen = new Set();
      r.alerts = d.features.filter(f => { const p = f.properties; if (p.status !== "Actual" || p.messageType === "Cancel") return false;
          if (f.geometry) return inGeometry(L.lon, L.lat, f.geometry); const u = p.geocode?.UGC || []; return u.includes(z.forecastZone) || u.includes(z.countyZone); })
        .filter(f => !seen.has(f.properties.id) && seen.add(f.properties.id))
        .map(f => ({ event: f.properties.event, level: levelOf(f.properties.event), ends: f.properties.ends || f.properties.expires }))
        .sort((a, b) => RANK[a.level] - RANK[b.level]);
    } catch (e) { r.outages.push(`NWS alerts failed (${e.message})`); }
    // The location's own tab uses alerts?point= ; report it if that list differs from the summary tile
    try { const pt = (await get(`${API}/alerts/active?point=${L.lat},${L.lon}`)).features.map(f => f.properties.event);
      if (r.alerts) { const a = new Set(r.alerts.map(x => x.event)), b = new Set(pt);
        const onlyTab = [...b].filter(x => !a.has(x)), onlyTile = [...a].filter(x => !b.has(x));
        if (onlyTab.length || onlyTile.length) r.notes.push(`Summary tile and location tab disagree on alerts: tab only [${onlyTab.join(", ")}], tile only [${onlyTile.join(", ")}]`); } }
    catch {}
    r.spc_mds = mds ? mds.filter(m => inGeometry(L.lon, L.lat, m.geometry)).map(m => `Mesoscale Discussion #${m.num}`) : null;
    if (!mds) r.outages.push(`SPC mesoscale discussions could not load (${mdErr})`);
    // Forecast flags (next 5 days), NWS gridpoint vs Open-Meteo
    let nf = null, of = null;
    if (z) try { const days = await nwsDays(z); nf = flagsOf(days); r.nws_days = days; } catch (e) { r.outages.push(`NWS forecast data failed (${e.message}): NWS flag tile would show Unavailable`); }
    try { const days = await omDays(L); of = flagsOf(days); r.openmeteo_days = days; } catch (e) { r.outages.push(`Open-Meteo forecast failed (${e.message}): Open-Meteo flag tile would show Unavailable`); }
    if (nf) r.nws_flags = Object.entries(nf).map(([k, f]) => `${f.level}: ${f.text}`);
    if (of) r.openmeteo_flags = Object.entries(of).map(([k, f]) => `${f.level}: ${f.text}`);
    if (nf && of) {
      r.mismatches = [];
      for (const k of new Set([...Object.keys(nf), ...Object.keys(of)])) {
        const a = nf[k], b = of[k];
        if (a && !b) r.mismatches.push(`${METRICS[k].name}: NWS flags it (${a.level}, ${a.text}), Open-Meteo doesn't`);
        else if (b && !a) r.mismatches.push(`${METRICS[k].name}: Open-Meteo flags it (${b.level}, ${b.text}), NWS doesn't`);
        else if (a.level !== b.level) r.mismatches.push(`${METRICS[k].name}: NWS ${a.level} (${a.text}) vs Open-Meteo ${b.level} (${b.text})`);
      }
    }
    out.push(r);
  }
  return out;
}

// ------------------------------------------------------------ report
const report = { generated: now.toISOString(), workflows: await workflows(), outputs: await outputs(), bwo_monitor: await weather() };
fs.mkdirSync("qc-out", { recursive: true });
fs.writeFileSync("qc-out/report.json", JSON.stringify(report, null, 2));

const md = [`# BWO Quality Control: ${now.toLocaleString("en-US", { timeZone: "America/Chicago" })} CT`, "", "## Workflows"];
for (const w of report.workflows) {
  if (w.error) { md.push(`- ${w.repo}: ERROR ${w.error}`); continue; }
  md.push(`- ${w.repo} / ${w.workflow}: ${w.conclusion || w.status} (${w.hours_ago ?? "?"} h ago, ${w.event}, branch ${w.branch}); last success ${w.last_success_hours_ago ?? "never"} h ago`);
  for (const f of w.failed || []) md.push(`  - failed: ${f.job} > ${f.steps.join(", ")}${f.messages.length ? " :: " + f.messages.join(" | ") : ""}`);
}
md.push("", "## Published outputs", "```", JSON.stringify(report.outputs, null, 1), "```", "", "## BWO Monitor locations");
for (const r of report.bwo_monitor) {
  md.push(`- **${r.name}** (${r.nws_office || "?"}): hazards ${r.alerts ? (r.alerts.map(a => a.event).join(", ") || "none") : "?"}${r.spc_mds && r.spc_mds.length ? "; " + r.spc_mds.join(", ") : ""}; NWS flags ${r.nws_flags ? (r.nws_flags.join("; ") || "none") : "?"}; Open-Meteo flags ${r.openmeteo_flags ? (r.openmeteo_flags.join("; ") || "none") : "?"}`);
  for (const m of r.mismatches || []) md.push(`  - mismatch: ${m}`);
  for (const n of r.notes) md.push(`  - note: ${n}`);
  for (const o of r.outages) md.push(`  - outage: ${o}`);
}
fs.writeFileSync("qc-out/report.md", md.join("\n") + "\n");
console.log(md.join("\n"));
