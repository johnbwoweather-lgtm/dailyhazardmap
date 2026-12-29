// BWO week-ahead weather hazards (today + next 6 days, including everything on the WPC Days 3-7 outlook): one map box per hazard
//   node week.mjs                       -> live data, writes docs/week.png
//   node week.mjs --fixtures DIR        -> saved JSON files instead (testing)
import { MS, BBOX, GEO, TZ, getJSON, getAlertsChecked, clean, statesOf, listStates, makeProjection, nation, borders, esc, wrap, writeOutputs, boxRows, boxPath } from "./lib.mjs";

const args = process.argv.slice(2);
const FIX = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const now = FIX && process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();

// ---------------------------------------------------------------- dates
const ymd = d => d.toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD in Central time
const TODAY = ymd(now);
const dayIdx = s => Math.round((Date.parse(s + "T00:00:00Z") - Date.parse(TODAY + "T00:00:00Z")) / 864e5);
const addDays = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const DAYS = [...Array(7)].map((_, i) => {
  const d = new Date(Date.parse(addDays(TODAY, i) + "T12:00:00Z"));
  return { short: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }), md: d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" }) };
});

// ---------------------------------------------------------------- sources
const SPC = `${MS}/vector/rest/services/outlooks/SPC_wx_outlks/MapServer`;
const ERO = `${MS}/vector/rest/services/hazards/wpc_precip_hazards/MapServer`;
const FIRE = `${MS}/vector/rest/services/fire_weather/SPC_firewx/MapServer`;
const WPC37 = `${MS}/vector/rest/services/hazards/cpc_weather_hazards/MapServer`;
const WWA = `${MS}/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query`;
const q = (base, layer, fields, where = "1%3D1") => `${base}/${layer}/query?where=${where}&outFields=${fields}${GEO}`;
const SPC_LAYERS = [1, 9, 17, 21, 22, 23, 24];       // SPC Day 1..7 (Days 4+ are probabilistic)
const FIRE_LAYERS = [1, 4, 8, 11, 14, 17, 20];       // SPC fire Day 1..7 (Days 3+ are probabilistic)

const ALERTS = {
  tropical: { "Hurricane Warning": [4, "WARN"], "Storm Surge Warning": [4, "WARN"], "Hurricane Watch": [3, "WATCH"], "Tropical Storm Warning": [3, "WARN"], "Storm Surge Watch": [2, "WATCH"], "Tropical Storm Watch": [2, "WATCH"] },
  flood: { "Flash Flood Warning": [3, "WARN"], "Flood Warning": [2, "WARN"], "Flood Watch": [2, "WATCH"] },
  winter: { "Blizzard Warning": [4, "WARN"], "Ice Storm Warning": [4, "WARN"], "Winter Storm Warning": [3, "WARN"], "Lake Effect Snow Warning": [3, "WARN"], "Winter Storm Watch": [2, "WATCH"], "Winter Weather Advisory": [1, "ADV"] },
  cold: { "Extreme Cold Warning": [3, "WARN"], "Extreme Cold Watch": [2, "WATCH"], "Hard Freeze Warning": [2, "FREEZE"], "Freeze Warning": [1, "FREEZE"], "Cold Weather Advisory": [1, "ADV"] },
  heat: { "Extreme Heat Warning": [3, "WARN"], "Excessive Heat Warning": [3, "WARN"], "Extreme Heat Watch": [2, "WATCH"], "Heat Advisory": [1, "ADV"] },
  wind: { "Extreme Wind Warning": [4, "WARN"], "High Wind Warning": [3, "WARN"] }, // warnings only: High Wind Watches and Wind Advisories are left out on purpose
  fire: { "Red Flag Warning": [2, "RFW"], "Fire Weather Watch": [1, "WATCH"] },
};
const ALERT_TYPES = Object.values(ALERTS).flatMap(o => Object.keys(o));

async function load() {
  const g = (n, u) => getJSON(n, u, FIX);
  const spc = await Promise.all(SPC_LAYERS.map((l, i) => g(`spc${i + 1}`, q(SPC, l, i < 3 ? "label,dn,valid" : "dn,idp_source", i < 3 ? "label%3C%3E%27TSTM%27" : "1%3D1"))));
  const ero = await Promise.all([0, 1, 2, 3, 4].map(l => g(`ero${l + 1}`, q(ERO, l, "outlook,dn,valid_time"))));
  const fire = await Promise.all(FIRE_LAYERS.map((l, i) => g(`fire${i + 1}`, q(FIRE, l, "*"))));
  const wpcp = await g("wpcp", `${q(WPC37, 4, "label,start_date,end_date")}${BBOX}`);
  const wpct = await g("wpct", `${q(WPC37, 1, "label,start_date,end_date")}${BBOX}`);
  const wpcw = await g("wpcw", `${q(WPC37, 7, "label,start_date,end_date")}${BBOX}`);
  const where = encodeURIComponent(`prod_type IN (${ALERT_TYPES.map(a => `'${a}'`).join(",")})`);
  const wwa = await getAlertsChecked(`${WWA}?where=${where}&outFields=prod_type,onset,ends,expiration${BBOX}${GEO}`, ALERT_TYPES, FIX);
  return { spc, ero, fire, wpcp, wpct, wpcw, wwa };
}

// ---------------------------------------------------------------- normalize into day-by-day events
const HZ = {
  severe: { title: "Severe storms", tag: "SEVERE", color: "#e8a800" },
  flood: { title: "Heavy rain & flooding", tag: "FLOODING", color: "#146c2e" },
  winter: { title: "Winter weather", tag: "WINTER", color: "#5b7fd6" },
  cold: { title: "Hazardous cold", tag: "COLD", color: "#3fb7c9" },
  heat: { title: "Hazardous heat", tag: "HEAT", color: "#e4572e" },
  wind: { title: "High winds", tag: "WIND", color: "#b8894a" },
  fire: { title: "Fire weather", tag: "FIRE", color: "#d9480f" },
  tropical: { title: "Tropical storms", tag: "TROPICAL", color: "#d7263d" },
  warm: { title: "Unusual warmth", tag: "WARM", color: "#f08c00" },
  coastal: { title: "High seas & waves", tag: "WAVES", color: "#8e44ad" },
};
const SPC_CAT = { MRGL: [1, "Marginal risk"], SLGT: [2, "Slight risk"], ENH: [3, "Enhanced risk"], MDT: [4, "Moderate risk"], HIGH: [5, "High risk"] };
const ERO_CAT = [[/high/i, 4, "HIGH", "High risk"], [/moderate/i, 3, "MDT", "Moderate risk"], [/slight/i, 2, "SLGT", "Slight risk"], [/marginal/i, 1, "MRGL", "Marginal risk"]];
const WPC_P = {
  "Severe Weather": ["severe", 2, "RISK", "Severe storms possible (WPC)"],
  "Heavy Rain": ["flood", 1, "RAIN", "Heavy rain"], "Heavy Precipitation": ["flood", 1, "RAIN", "Heavy rain"],
  "Flooding Possible": ["flood", 1, "POSS", "Flooding possible"], "Flooding Likely": ["flood", 2, "LIKELY", "Flooding likely"],
  "Flooding Occurring or Imminent": ["flood", 3, "FLOODING", "Flooding occurring or imminent"],
  "Heavy Snow": ["winter", 2, "SNOW", "Heavy snow"], "Freezing Rain": ["winter", 2, "ICE", "Freezing rain"], "Heavy Ice": ["winter", 3, "ICE", "Heavy ice"], "Significant Waves": ["coastal", 1, "WAVES", "Significant waves"],
};
const WPC_T = {
  "Hazardous Cold": ["cold", 2, "COLD", "Hazardous cold"], "Frost/Freeze": ["cold", 1, "FREEZE", "Frost/freeze"],
  "Hazardous Heat": ["heat", 2, "HEAT", "Hazardous heat"], "Excessive Heat": ["heat", 3, "HEAT", "Excessive heat"],
  "High Winds": ["wind", 2, "WIND", "High winds"], "Significant Waves": ["coastal", 1, "WAVES", "Significant waves"],
  "Much Below Normal Temperatures": ["cold", 2, "COLD", "Much below normal temperatures"], "Much Above Normal Temperatures": ["warm", 1, "WARM", "Much above normal temperatures"],
};
const WPC_W = { "Critical Wildfire Risk": ["fire", 2, "FIRE", "Critical wildfire risk"] }; // drought is left off, as on the Days 3-7 map

function events(data) {
  const ev = [], missing = [], low = new Set(); // low = hazards with only a Marginal risk: not shown, but not called "not expected" either
  const push = (hz, idx, level, label, long, f) => { if (idx >= 0 && idx <= 6) ev.push({ hz, idx, level, label, long, f }); };
  const fromYMD = s => s && s.length >= 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;

  // Outlook times are in UTC. Turn the start time into its Central date, so an evening update (e.g. 01Z) counts as tonight, not tomorrow.
  const utcDay = v => { const m = /^(\d{4})(\d\d)(\d\d)(\d\d)?(\d\d)?/.exec(v || ""); return m ? ymd(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] ?? 12), +(m[5] || 0)))) : null; };
  const eroDay = v => { const m = /(?:(\d{2})Z\s+)?(\d{2})\/(\d{2})\/(\d{2})/.exec(v || ""); return m ? ymd(new Date(Date.UTC(2000 + +m[4], m[2] - 1, +m[3], +(m[1] ?? 12)))) : null; };

  // SPC convective Days 1-7
  data.spc.forEach((fc, i) => {
    if (!fc) { missing.push(`SPC Day ${i + 1}`); return; }
    for (const f of clean(fc)) {
      const p = f.properties;
      if (i < 3) {
        const c = SPC_CAT[(p.label || "").toUpperCase()]; if (!c) continue;
        if (c[0] < 2) { low.add("severe"); continue; } // Slight risk or higher only
        const d = utcDay(p.valid); push("severe", d ? dayIdx(d) : i, c[0], p.label.toUpperCase(), c[1], f);
      } else {
        const pct = +p.dn; if (pct < 15) continue;
        const m = /_(\d{8})_/.exec(p.idp_source || ""); const d = m ? addDays(fromYMD(m[1]), i) : null;
        push("severe", d ? dayIdx(d) : i, pct >= 30 ? 3 : 2, `${pct}%`, `${pct}% chance of severe storms`, f);
      }
    }
  });
  // WPC Excessive Rainfall Days 1-5
  data.ero.forEach((fc, i) => {
    if (!fc) { missing.push(`WPC rainfall Day ${i + 1}`); return; }
    for (const f of clean(fc)) {
      const p = f.properties; const c = ERO_CAT.find(([re]) => re.test(p.outlook || "")); if (!c) continue;
      if (c[1] < 2) { low.add("flood"); continue; } // Slight risk or higher only
      const d = eroDay(p.valid_time);
      push("flood", d ? dayIdx(d) : i, c[1], c[2], `${c[3]} of flash flooding`, f);
    }
  });
  // SPC Fire Days 1-7
  data.fire.forEach((fc, i) => {
    if (!fc) { missing.push(`SPC fire Day ${i + 1}`); return; }
    for (const f of clean(fc)) {
      const p = f.properties; const dn = +p.dn; if (!dn) continue;
      const d = utcDay(p.valid); const idx = d ? dayIdx(d) : i;
      if (i < 2) { const lv = dn >= 10 ? 3 : dn >= 8 ? 2 : dn >= 5 ? 1 : 0; if (lv) push("fire", idx, lv, ["", "ELEV", "CRIT", "EXTR"][lv], ["", "Elevated", "Critical", "Extremely critical"][lv] + " fire weather", f); }
      else if (dn >= 40) push("fire", idx, dn >= 70 ? 3 : 2, `${dn}%`, `${dn}% chance of critical fire weather`, f);
    }
  });
  // WPC Days 3-7 hazards
  for (const [fc, table, name] of [[data.wpcp, WPC_P, "WPC 3–7 day precipitation hazards"], [data.wpct, WPC_T, "WPC 3–7 day temperature hazards"], [data.wpcw, WPC_W, "WPC 3–7 day wildfire risk"]]) {
    if (!fc) { missing.push(name); continue; }
    for (const f of clean(fc)) {
      const p = f.properties; const m = table[p.label]; if (!m || !p.start_date) continue;
      const a = dayIdx(new Date(+p.start_date).toISOString().slice(0, 10)), b = dayIdx(new Date(+(p.end_date || p.start_date)).toISOString().slice(0, 10));
      for (let i = a; i <= b; i++) push(m[0], i, m[1], m[2], m[3], f);
    }
  }
  // NWS watches / warnings / advisories (with start and end times)
  if (!data.wwa) missing.push("NWS alerts");
  else for (const f of clean(data.wwa)) {
    const t = f.properties.prod_type;
    const hz = Object.keys(ALERTS).find(k => ALERTS[k][t]); if (!hz) continue;
    const [lv, lab] = ALERTS[hz][t];
    const on = f.properties.onset ? ymd(new Date(f.properties.onset)) : TODAY;
    const endRaw = f.properties.ends || f.properties.expiration; const end = endRaw ? ymd(new Date(endRaw)) : on;
    for (let i = Math.max(0, dayIdx(on)); i <= Math.min(6, dayIdx(end)); i++) push(hz, i, lv, lab, t, f);
  }
  return { ev, missing, low };
}

// ---------------------------------------------------------------- summarize per hazard
const TEXT = {
  severe: ["", "Isolated severe storms possible.", "Scattered severe storms possible.", "Numerous severe storms possible.", "Widespread severe storms likely.", "Widespread, intense severe storms expected."],
  flood: ["", "Heavy rain; isolated flash flooding possible.", "Scattered flash flooding possible.", "Numerous flash floods likely.", "Widespread, dangerous flash flooding expected."],
  winter: ["", "Light snow or ice could make roads slick.", "Significant snow or ice possible; plan for travel delays.", "Heavy snow or ice expected; travel will be hazardous.", "Dangerous winter storm; avoid travel."],
  cold: ["", "Freezing temperatures; protect plants, pets and pipes.", "Hazardous cold; dress in layers and limit time outdoors.", "Dangerously cold wind chills."],
  heat: ["", "Hot conditions; take breaks and drink water.", "Hazardous heat; limit outdoor activity.", "Dangerous heat; stay cool and check on others."],
  wind: ["", "Gusty winds; secure loose objects.", "Strong winds possible; secure loose objects.", "Damaging winds; travel may be difficult for high-profile vehicles.", "Extreme, damaging winds."],
  fire: ["", "Elevated fire weather; avoid outdoor burning.", "Critical fire weather; fires could spread quickly.", "Extremely critical fire weather."],
  tropical: ["", "", "Tropical storm conditions possible.", "Tropical storm or hurricane conditions expected.", "Hurricane conditions expected. Follow local officials."],
  warm: ["", "Temperatures well above normal for the season."],
  coastal: ["", "Rough seas and large waves possible."],
};
const ORDER = ["tropical", "severe", "flood", "winter", "cold", "heat", "wind", "fire", "warm", "coastal"];

function summarize(ev) {
  const out = [];
  for (const hz of ORDER) {
    const e = ev.filter(x => x.hz === hz); if (!e.length) continue;
    const cells = [...Array(7)].map((_, i) => { const d = e.filter(x => x.idx === i); return d.length ? d.reduce((m, x) => x.level > m.level ? x : m) : null; });
    const peak = cells.reduce((m, c) => c && (!m || c.level > m.level) ? c : m, null);
    const peakStates = statesOf(e.filter(x => x.idx === peak.idx && x.long === peak.long).map(x => x.f), 0.01);
    const dayIdxs = cells.map((c, i) => c ? i : -1).filter(i => i >= 0);
    out.push({ hz, cells, peak, peakStates, // every named hazard counts on its own, so a big area in one region doesn't hide smaller ones elsewhere
      states: [...new Set([...peakStates, ...[...new Set(e.map(x => x.long))].flatMap(l => statesOf(e.filter(x => x.long === l).map(x => x.f), 0.08))])].sort(), days: dayRanges(dayIdxs), text: TEXT[hz][Math.min(peak.level, TEXT[hz].length - 1)] || "" });
  }
  return out;
}
function dayRanges(ix) {
  const parts = []; let s = null, p = null;
  for (const i of ix) { if (s === null) s = p = i; else if (i === p + 1) p = i; else { parts.push([s, p]); s = p = i; } }
  if (s !== null) parts.push([s, p]);
  const nm = i => i === 0 ? "Today" : DAYS[i].short;
  return parts.map(([a, b]) => a === b ? nm(a) : `${nm(a)}–${nm(b)}`).join(", ");
}

// ---------------------------------------------------------------- draw
const titleCase = t => t.replace(/\b\w+/g, (w, i) => i && /^(of|or|and|to|in|the)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1));
const shortName = t => titleCase(t.replace(/^(.*) risk of flash flooding$/i, "$1 flood risk").replace(/^(\d+%) chance of (critical )?/i, "$1 ").replace(/^(Marginal|Slight|Enhanced|Moderate|High) risk$/i, "$1 severe risk"));
const mdRanges = ix => { const out = []; for (const i of [...ix].sort((a, b) => a - b)) { const l = out[out.length - 1]; if (l && i === l[1] + 1) l[1] = i; else out.push([i, i]); }
  return out.map(([a, b]) => a === b ? DAYS[a].md : `${DAYS[a].md}–${DAYS[b].md}`).join(", "); };

function draw(rows, ev, missing, low) {
  const W = 1200, MAP_TOP = 96;
  let top = MAP_TOP;
  const major = r => r.peak.level >= 3;

  // Significant threat banner: only the days and states where the named (peak) hazard applies
  let alertSvg = "";
  const majors = rows.filter(major).map(r => { const m = ev.filter(x => x.hz === r.hz && x.long === r.peak.long);
    return { r, text: `${r.peak.long.replace(/^(Slight|Enhanced|Moderate|High) risk$/, "$1 risk of severe storms").toUpperCase()}: ${listStates(statesOf(m.map(x => x.f), 0.01), 8)} · ${dayRanges([...new Set(m.map(x => x.idx))].sort((a, b) => a - b))}` }; });
  if (majors.length) {
    const bh = 46 + majors.length * 26;
    alertSvg = `<g><rect x="20" y="${top}" width="${W - 40}" height="${bh}" rx="8" fill="#fff" stroke="#e00000" stroke-width="4"/>
      <text x="40" y="${top + 30}" font-size="18" font-weight="700" fill="#c00000">⚠ SIGNIFICANT THREAT</text>
      ${majors.map((m, k) => `<rect x="40" y="${top + 46 + k * 26}" width="14" height="14" rx="2" fill="${HZ[m.r.hz].color}"/><text x="64" y="${top + 58 + k * 26}" font-size="${m.text.length > 95 ? 14 : m.text.length > 80 ? 15.5 : 17}" font-weight="700" fill="#1f2933">${esc(m.text)}</text>`).join("")}</g>`;
    top += bh + 12;
  }

  // Boxes: one zoomed map per hazard, most significant first (up to 6), same look as the extended outlooks
  const rank = r => (major(r) ? 1000 : 0) + r.peak.level * 100 + (ORDER.length - ORDER.indexOf(r.hz));
  const shown = rows.slice().sort((a, b) => rank(b) - rank(a)).slice(0, 6), rest = rows.filter(r => !shown.includes(r));
  const GAP = 12, PH = shown.length <= 2 ? 470 : 400, HEAD = 58;
  const op = lv => Math.min(0.85, 0.2 + 0.15 * lv);
  let panels = "";
  for (const row of boxRows(shown, r => r.hz)) {
    const pw = (W - 40 - GAP * (row.length - 1)) / row.length, y = top;
    row.forEach((r, k) => {
      const x = 20 + k * (pw + GAP), c = HZ[r.hz].color, evs = ev.filter(e => e.hz === r.hz);
      const gp = boxPath([...new Set(evs.map(e => e.f))], x, y + HEAD, pw, PH - HEAD);
      const tint = lv => "#" + [1, 3, 5].map(i => Math.round(255 - (255 - parseInt(c.slice(i, i + 2), 16)) * op(lv)).toString(16).padStart(2, "0")).join("");
      // Areas of the same level are joined, so only their outside edge is drawn; strongest on top
      const levels = [...new Set(evs.map(e => e.level))].sort((a, b) => a - b);
      const shapes = levels.map(lv => { const d = [...new Set(evs.filter(e => e.level === lv).map(e => gp(e.f)).filter(Boolean))].join(""), t = tint(lv);
        return d ? `<g opacity="0.9"><path d="${d}" fill="${c}" stroke="${c}" stroke-width="3" stroke-linejoin="round"/><path d="${d}" fill="${t}" stroke="${t}" stroke-width="0.8" stroke-linejoin="round"/></g>` : ""; }).join("");
      // Labels: hazard name + dates. Nearby pieces of the same hazard share one label.
      const groups = [], byName = new Map();
      for (const e of evs) { if (!byName.has(e.long)) byName.set(e.long, new Map()); const m = byName.get(e.long); if (!m.has(e.f)) m.set(e.f, { level: e.level, ix: new Set() }); m.get(e.f).ix.add(e.idx); }
      for (const [long, m] of byName) { const parts = [];
        for (const [f, { level, ix }] of m) { const g = f.geometry;
          for (const pc of g.type === "Polygon" ? [g.coordinates] : g.coordinates) { const part = { type: "Feature", geometry: { type: "Polygon", coordinates: pc } };
            const ar = gp.area(part), [cx, cy] = gp.centroid(part); if (isFinite(cx) && ar > 3) parts.push({ long, level, ix, ar, cx, cy }); } }
        parts.sort((a, b) => b.ar - a.ar); const mine = [];
        for (const q of parts) { const g = mine.find(g => Math.hypot(g.cx - q.cx, g.cy - q.cy) < 95); if (g) { q.ix.forEach(i => g.ix.add(i)); g.sum += q.ar; } else mine.push({ ...q, ix: new Set(q.ix), sum: q.ar }); }
        groups.push(...mine.filter((g, i) => g.sum >= 120 || !i)); }
      // the biggest area of every hazard name first, then the rest
      const first = new Set(); for (const g of groups.slice().sort((a, b) => b.sum - a.sum)) if (![...first].some(h => h.long === g.long)) first.add(g);
      groups.sort((a, b) => first.has(b) - first.has(a) || b.level - a.level || b.sum - a.sum);
      const placed = []; let labels = ""; const L0 = y + HEAD + 4, L1 = y + PH - 40;
      for (const g of groups) {
        if (placed.length >= (row.length === 1 ? 14 : 11)) break;
        const name = shortName(g.long), md = mdRanges(g.ix), bw = Math.max(name.length, md.length) * 7.6 + 8, bh = 32; let spot = null;
        for (const [dx, dy] of [[0, 0], [0, -34], [0, 34], [bw * 0.6, 0], [-bw * 0.6, 0], [bw * 0.6, -34], [bw * 0.6, 34], [-bw * 0.6, -34], [-bw * 0.6, 34], [0, -68], [0, 68]]) {
          const bx = Math.min(Math.max(g.cx + dx - bw / 2, x + 4), x + pw - bw - 4), by = Math.min(Math.max(g.cy + dy - bh / 2, L0), L1 - bh);
          if (!placed.some(q => bx < q[0] + q[2] && q[0] < bx + bw && by < q[1] + q[3] && q[1] < by + bh)) { spot = [bx, by]; break; }
        }
        if (!spot) continue; placed.push([...spot, bw, bh]); const tx = spot[0] + bw / 2;
        labels += `<g font-weight="700" text-anchor="middle" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke" font-size="12.5" fill="#0f2a3d"><text x="${tx}" y="${spot[1] + 13}">${esc(name)}</text><text x="${tx}" y="${spot[1] + 28}">${esc(md)}</text></g>`;
      }
      const kw = levels.length * 18 + 160;
      const key = levels.length > 1 ? `<rect x="${x + 8}" y="${y + PH - 32}" width="${kw}" height="24" rx="5" fill="#fff" fill-opacity="0.92" stroke="#e2e5e9"/>${levels.map((lv, i) => `<rect x="${x + 16 + i * 18}" y="${y + PH - 26}" width="14" height="12" rx="2" fill="${tint(lv)}" stroke="${c}" stroke-width="1.5"/>`).join("")}<text x="${x + 22 + levels.length * 18}" y="${y + PH - 15.5}" font-size="12" fill="#1f2933">Darker = higher risk</text>` : "";
      panels += `<g>
        <rect x="${x}" y="${y}" width="${pw}" height="${PH}" rx="10" fill="#dbe9f5"/>
        <path d="M${x} ${y + HEAD}V${y + 10}a10 10 0 0 1 10 -10H${x + pw - 10}a10 10 0 0 1 10 10V${y + HEAD}Z" fill="#fff"/>
        <rect x="${x}" y="${y}" width="7" height="${HEAD}" fill="${c}"/>
        <text x="${x + 20}" y="${y + 26}" font-size="20" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>
        <text x="${x + pw - 14}" y="${y + 26}" text-anchor="end" font-size="13" font-weight="700" fill="${c}">${esc(r.days.toUpperCase())}</text>
        <text x="${x + 20}" y="${y + 47}" font-size="14" font-weight="700" fill="#5f6b78">${esc(listStates(r.states, row.length === 1 ? 16 : 9))}</text>
        <clipPath id="clip-${r.hz}"><rect x="${x}" y="${y + HEAD}" width="${pw}" height="${PH - HEAD}"/></clipPath>
        <g clip-path="url(#clip-${r.hz})"><path d="${gp(nation)}" fill="#fff" stroke="#9aa5b1" stroke-width="1.2"/>${shapes}
        <path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.8" stroke-opacity="0.6"/><path d="${gp(nation)}" fill="none" stroke="#7d8894" stroke-width="1.2"/>${labels}</g>${key}</g>`;
    });
    top += PH + GAP;
  }
  if (!shown.length) { const gp = makeProjection(W, top, 470);
    panels += `<rect x="20" y="${top}" width="${W - 40}" height="470" rx="10" fill="#dbe9f5"/><path d="${gp(nation)}" fill="#fff" stroke="#7d8894" stroke-width="1.1"/><path d="${gp(borders)}" fill="none" stroke="#6f7b87" stroke-width="0.7" stroke-opacity="0.55"/>`; top += 470 + GAP; }
  if (rest.length) { panels += `<text x="30" y="${top + 6}" font-size="15" fill="#5f6b78">Also this week (not mapped): ${esc(rest.map(r => HZ[r.hz].title).join(" · "))}. Details below.</text>`; top += 22; }

  // Timeline grid
  const GT = top + 8, LBL = 250, colW = (W - 60 - LBL) / 7, RH = 44;
  let grid = `<text x="30" y="${GT + 22}" font-size="18" font-weight="700" fill="#0f2a3d">Day by day</text>`;
  DAYS.forEach((d, i) => {
    const x = 30 + LBL + i * colW + colW / 2;
    grid += `<text x="${x}" y="${GT + 16}" text-anchor="middle" font-size="15" font-weight="700" fill="#0f2a3d">${i === 0 ? "TODAY" : d.short.toUpperCase()}</text><text x="${x}" y="${GT + 34}" text-anchor="middle" font-size="13" fill="#5f6b78">${d.md}</text>`;
  });
  const listRows = rows.length ? rows : [];
  listRows.forEach((r, k) => {
    const y = GT + 46 + k * RH; const c = HZ[r.hz].color;
    grid += `<rect x="30" y="${y}" width="${W - 60}" height="${RH - 6}" rx="6" fill="#fff" stroke="#e2e5e9"/>
      <rect x="30" y="${y}" width="7" height="${RH - 6}" rx="3" fill="${c}"/>
      <text x="48" y="${y + 25}" font-size="16" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>`;
    r.cells.forEach((cell, i) => {
      const x = 30 + LBL + i * colW + 4;
      if (!cell) { grid += `<rect x="${x}" y="${y + 5}" width="${colW - 8}" height="${RH - 16}" rx="5" fill="#f1f3f5"/>`; return; }
      const o = Math.min(1, 0.35 + 0.17 * cell.level);
      grid += `<rect x="${x}" y="${y + 5}" width="${colW - 8}" height="${RH - 16}" rx="5" fill="${c}" fill-opacity="${o}"/>
        <text x="${x + (colW - 8) / 2}" y="${y + 24}" text-anchor="middle" font-size="13" font-weight="700" fill="${o > 0.6 ? "#fff" : "#0f2a3d"}">${esc(cell.label)}</text>`;
    });
  });
  if (!listRows.length) grid += `<text x="30" y="${GT + 72}" font-size="17" fill="#1f2933">No significant hazards are highlighted in NOAA outlooks for the next seven days.</text>`;
  let y = GT + 46 + Math.max(1, listRows.length) * RH + 12;

  // Cards
  const cW = (W - 60 - 24) / 2; const py = [y, y]; let cards = "";
  for (const r of rows) {
    const col = py[0] <= py[1] ? 0 : 1, x = 30 + col * (cW + 24), cy = py[col], c = HZ[r.hz].color;
    const peakDay = r.peak.idx === 0 ? "today" : `${DAYS[r.peak.idx].short} ${DAYS[r.peak.idx].md}`;
    const peakLine = `Peak ${peakDay}: ${r.peak.long}${r.peakStates.length ? ` (${listStates(r.peakStates, 6)})` : ""}.`;
    const body = wrap(`${peakLine} ${r.text}`, 56);
    const where = r.states.length ? wrap(listStates(r.states, 14), 60) : [];
    const h = 60 + where.length * 20 + 10 + body.length * 22 + 6;
    cards += `<g><rect x="${x}" y="${cy}" width="${cW}" height="${h}" rx="8" fill="#fff" stroke="#e2e5e9"/><rect x="${x}" y="${cy}" width="7" height="${h}" rx="3" fill="${c}"/>
      <text x="${x + 24}" y="${cy + 31}" font-size="20" font-weight="700" fill="#0f2a3d">${esc(HZ[r.hz].title)}</text>
      <text x="${x + cW - 16}" y="${cy + 30}" text-anchor="end" font-size="14" font-weight="700" fill="${c}">${esc(r.days.toUpperCase())}</text>
      ${where.map((l, k) => `<text x="${x + 24}" y="${cy + 55 + k * 20}" font-size="15" font-weight="700" fill="#5f6b78">${esc(l)}</text>`).join("")}
      ${body.map((l, k) => `<text x="${x + 24}" y="${cy + 60 + where.length * 20 + 20 + k * 22}" font-size="16.5" fill="#1f2933">${esc(l)}</text>`).join("")}</g>`;
    py[col] += h + 14;
  }
  const quiet = ["severe", "flood", "fire"].filter(h => !low.has(h) && !rows.some(r => r.hz === h)).map(h => HZ[h].title.toLowerCase());
  const m = now.getUTCMonth() + 1;
  if ((m >= 10 || m <= 4) && !rows.some(r => r.hz === "winter")) quiet.push("winter weather");
  if (m >= 5 && m <= 9 && !rows.some(r => r.hz === "heat")) quiet.push("hazardous heat");
  if (quiet.length) {
    const col = py[0] <= py[1] ? 0 : 1, x = 30 + col * (cW + 24), cy = py[col];
    const ql = wrap(quiet.map((s, i) => i ? s : s[0].toUpperCase() + s.slice(1)).join(" · "), 58), h = 44 + ql.length * 22;
    cards += `<g><rect x="${x}" y="${cy}" width="${cW}" height="${h}" rx="8" fill="#f7f8fa" stroke="#e2e5e9"/><text x="${x + 24}" y="${cy + 30}" font-size="18" font-weight="700" fill="#0f2a3d">Not expected this week</text>
      ${ql.map((l, k) => `<text x="${x + 24}" y="${cy + 56 + k * 22}" font-size="16" fill="#1f2933">${esc(l)}</text>`).join("")}</g>`;
    py[col] += h + 14;
  }
  const footY = Math.max(...py) + 6;
  const H = footY + (missing.length ? 74 : 52);
  const range = `${DAYS[0].short} ${DAYS[0].md} – ${DAYS[6].short} ${DAYS[6].md}`;
  const time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<rect width="${W}" height="${H}" fill="#f4f6f8"/>
<rect width="${W}" height="${MAP_TOP - 10}" fill="#0f2a3d"/>
<text x="30" y="46" font-size="32" font-weight="700" fill="#fff">Week Ahead Weather Hazards</text>
<text x="30" y="74" font-size="18" fill="#b9def2">${esc(range)}</text>
<text x="${W - 30}" y="74" text-anchor="end" font-size="15" fill="#b9def2">NOAA outlooks &amp; NWS alerts as of ${esc(time)} CT</text>
${alertSvg}
${panels}
${grid}
${cards}
<text x="30" y="${footY + 16}" font-size="14" fill="#5f6b78">Days 4–7 have lower confidence and may change. Sources: NOAA Storm Prediction Center, Weather Prediction Center, National Weather Service.</text>
<text x="30" y="${footY + 36}" font-size="14" fill="#5f6b78">Generated automatically from official outlooks; see NWS products for detail.</text>
${missing.length ? `<text x="30" y="${footY + 58}" font-size="14" font-weight="700" fill="#c2410c">Not available at build time: ${esc(missing.join(", "))}</text>` : ""}
</svg>`;
}

// ---------------------------------------------------------------- main
const data = await load();
const allNull = [...data.spc, ...data.ero, ...data.fire, data.wpcp, data.wpct, data.wpcw, data.wwa].every(x => !x);
if (allNull) { console.error("All NOAA sources failed - keeping the previous image."); process.exit(1); }
const { ev, missing, low } = events(data);
const rows = summarize(ev);
const svg = draw(rows, ev, missing, low);
writeOutputs("docs", "week", svg, { generated: now.toISOString(), days: DAYS, hazards: rows.map(r => ({ hazard: r.hz, days: r.days, peak: { day: r.peak.idx, label: r.peak.long }, states: r.states, cells: r.cells.map(c => c && c.label) })), missing });
console.log(`Wrote docs/week.png  (${rows.map(r => `${HZ[r.hz].title}: ${r.days}`).join("; ") || "no hazards"})`);
if (missing.length) console.log(`Missing: ${missing.join(", ")}`);
