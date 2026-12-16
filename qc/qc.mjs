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
const OM_THUNDER = c => c >= 95;
const OM_WINTER = c => [56, 57, 66, 67, 71, 73, 75, 77, 85, 86].includes(c);
const mph = s => { const m = String(s || "").match(/(\d+)(?:\s*to\s*(\d+))?/); return m ? +(m[2] || m[1]) : 0; };

function nwsFlags(periods) {
  const f = new Set(), why = {};
  const add = (k, p) => { f.add(k); (why[k] ||= []).push(p.name); };
  for (const p of periods) {
    const t = `${p.shortForecast} ${p.detailedForecast}`;
    const pop = p.probabilityOfPrecipitation?.value ?? 0;
    if (/thunder/i.test(t)) add(pop >= 30 ? "thunderstorms" : "thunder (low chance)", p);
    if (/snow|sleet|freezing rain|freezing drizzle|wintry/i.test(t)) add("winter precipitation", p);
    if (!p.isDaytime && p.temperature <= 28) add("hard freeze", p); else if (!p.isDaytime && p.temperature <= 32) add("freeze", p);
    if (p.isDaytime && p.temperature >= 100) add("heat", p);
    const gust = +((t.match(/gusts? (?:as high as|up to|around) (\d+) mph/i) || [])[1] || 0);
    if (gust >= 40 || mph(p.windSpeed) >= 25) add("strong wind", p);
    if (/(?:between|around|up to)?\s*(?:1|one|2|two|\d)\s*(?:and|to)?\s*\d*\s*inch(?:es)? (?:of rain|possible)|rainfall amounts .* (?:inch|inches)/i.test(t) && !/less than (?:a|one) (?:tenth|quarter|half)/i.test(t)) add("heavy rain (1\"+)", p);
  }
  return { flags: [...f], why };
}
function omFlags(d) {
  const f = new Set(), why = {};
  const add = (k, i) => { f.add(k); (why[k] ||= []).push(d.time[i]); };
  for (let i = 0; i < Math.min(5, d.time.length); i++) {
    if (OM_THUNDER(d.weather_code[i])) add("thunderstorms", i);
    if (OM_WINTER(d.weather_code[i]) || d.snowfall_sum[i] > 0.1) add("winter precipitation", i);
    if (d.temperature_2m_min[i] <= 28) add("hard freeze", i); else if (d.temperature_2m_min[i] <= 32) add("freeze", i);
    if (d.temperature_2m_max[i] >= 100) add("heat", i);
    if (d.wind_gusts_10m_max[i] >= 40 || d.wind_speed_10m_max[i] >= 25) add("strong wind", i);
    if (d.precipitation_sum[i] >= 1) add("heavy rain (1\"+)", i);
  }
  return { flags: [...f], why };
}

async function weather() {
  const { locations } = JSON.parse(fs.readFileSync(new URL("./locations.json", import.meta.url)));
  let mds = null;
  try { mds = await get("https://mesonet.agron.iastate.edu/geojson/spc_mcd.geojson"); } catch {}
  const out = [];
  for (const L of locations) {
    const r = { name: L.name, coords_confirmed: !!L.confirmed, outages: [] };
    // NWS alerts
    try { const a = await get(`https://api.weather.gov/alerts/active?point=${L.lat},${L.lon}`);
      r.nws_alerts = a.features.map(f => ({ event: f.properties.event, ends: f.properties.ends || f.properties.expires, headline: f.properties.headline })); }
    catch (e) { r.outages.push(`NWS alerts: ${e.message}`); }
    // SPC mesoscale discussions covering the point
    if (mds) r.spc_mds = (mds.features || []).filter(f => pointIn(f.geometry, [L.lon, L.lat])).map(f => `MD ${f.properties.num || f.properties.product_num || ""}`.trim());
    else r.outages.push("SPC mesoscale discussions: could not load");
    // NWS forecast (next 5 days = 10 periods) and Open-Meteo daily forecast
    let nws = null, om = null;
    try { const p = await get(`https://api.weather.gov/points/${L.lat},${L.lon}`);
      const fc = await get(p.properties.forecast); nws = fc.properties.periods.slice(0, 10);
      r.nws_office = p.properties.gridId; }
    catch (e) { r.outages.push(`NWS forecast: ${e.message}`); }
    try { const j = await get(`https://api.open-meteo.com/v1/forecast?latitude=${L.lat}&longitude=${L.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&forecast_days=5`); om = j.daily; }
    catch (e) { r.outages.push(`Open-Meteo forecast: ${e.message}`); }
    if (nws) { const f = nwsFlags(nws); r.nws_flags = f.flags; r.nws_flag_periods = f.why; }
    if (om) { const f = omFlags(om); r.openmeteo_flags = f.flags; r.openmeteo_flag_days = f.why; }
    if (nws && om) {
      // A flag one source raises and the other doesn't (thunder: compare against any NWS thunder mention)
      const nwsSet = new Set(r.nws_flags.map(x => x === "thunder (low chance)" ? "thunderstorms" : x));
      r.mismatches = [];
      for (const k of r.openmeteo_flags) if (!nwsSet.has(k)) r.mismatches.push({ flag: k, raised_by: "Open-Meteo only", note: k === "thunderstorms" ? "Model thunder codes; the NWS forecast text has no thunder in the next 5 days" : "" });
      for (const k of r.nws_flags) { const kk = k === "thunder (low chance)" ? "thunderstorms" : k; if (!r.openmeteo_flags.includes(kk)) r.mismatches.push({ flag: k, raised_by: "NWS only" }); }
      if (r.nws_flags.includes("thunder (low chance)") && !r.nws_flags.includes("thunderstorms")) r.mismatches.push({ flag: "thunderstorms", raised_by: "NWS text mentions thunder but every chance is under 30%", note: "Page may or may not flag this, depending on its rule" });
    }
    out.push(r);
  }
  return out;
}
function pointIn(g, [x, y]) {
  if (!g) return false;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polys.some(rings => { let inside = false; const ring = rings[0];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; }
    return inside; });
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
  md.push(`- **${r.name}**${r.coords_confirmed ? "" : " (coords unconfirmed)"}: alerts ${r.nws_alerts ? (r.nws_alerts.map(a => a.event).join(", ") || "none") : "?"}; SPC MDs ${r.spc_mds ? (r.spc_mds.join(", ") || "none") : "?"}; NWS flags ${(r.nws_flags || ["?"]).join(", ") || "none"}; Open-Meteo flags ${(r.openmeteo_flags || ["?"]).join(", ") || "none"}`);
  for (const m of r.mismatches || []) md.push(`  - mismatch: ${m.flag} (${m.raised_by})${m.note ? " " + m.note : ""}`);
  for (const o of r.outages) md.push(`  - outage: ${o}`);
}
fs.writeFileSync("qc-out/report.md", md.join("\n") + "\n");
console.log(md.join("\n"));
