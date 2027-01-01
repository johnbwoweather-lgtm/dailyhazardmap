// Shared look for the BWO "most significant weather" maps (today, days 3-7, days 8-14):
// a headline, one map with the top three in bold colors, everything else in soft colors with a key, and three cards.
import { geoAlbers, geoPath, geoBounds } from "d3-geo";
import { Resvg } from "@resvg/resvg-js";
import fs from "fs";
import { TZ, statesOf, nation, borders, esc, INDEX_HTML } from "./lib.mjs";
const FONT = "Inter, DejaVu Sans", FONTS = { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" };

// ---------------------------------------------------------------- hazards
// bold = top-three color, soft = everything else. alerts: score for a top threat (0 = soft color only, never named).
// Watches and advisories always score 0: only warnings and the official SPC / WPC risk areas can be named.
export const HZ = {
  tropical: { bold: "#a3195b", soft: "#e9a9c6", key: "Tropical", alerts: { "Hurricane Warning": 100, "Storm Surge Warning": 98, "Tropical Storm Warning": 85, "Hurricane Watch": 0, "Tropical Storm Watch": 0, "Storm Surge Watch": 0 } },
  severe: { bold: "#c81e3a", soft: "#f07878", key: "Severe Storms", alerts: { "Tornado Warning": 75, "Severe Thunderstorm Warning": 0, "Tornado Watch": 0, "Severe Thunderstorm Watch": 0 } },
  flood: { bold: "#1b7f3b", soft: "#9ed0ac", key: "Flooding", alerts: { "Flash Flood Warning": 72, "Flood Warning": 0, "Flood Watch": 0, "Flash Flood Watch": 0, "Flood Advisory": 0 } },
  winter: { bold: "#2b67d8", soft: "#aac4f2", key: "Winter", alerts: { "Blizzard Warning": 90, "Ice Storm Warning": 90, "Winter Storm Warning": 78, "Lake Effect Snow Warning": 68, "Winter Storm Watch": 0, "Winter Weather Advisory": 0, "Avalanche Warning": 0 } },
  wind: { bold: "#c56a00", soft: "#f0cda0", key: "Wind", alerts: { "Extreme Wind Warning": 95, "High Wind Warning": 66, "High Wind Watch": 0, "Wind Advisory": 0 } },
  heat: { bold: "#b3261e", soft: "#f6bfae", key: "Heat", alerts: { "Extreme Heat Warning": 74, "Excessive Heat Warning": 74, "Extreme Heat Watch": 0, "Heat Advisory": 0 } },
  cold: { bold: "#0b7f95", soft: "#a0e1e8", key: "Cold", alerts: { "Extreme Cold Warning": 70, "Extreme Cold Watch": 0, "Cold Weather Advisory": 0, "Hard Freeze Warning": 0, "Freeze Warning": 0, "Freeze Watch": 0, "Frost Advisory": 0 } },
  fire: { bold: "#8a4b12", soft: "#dcb98f", key: "Fire Weather", alerts: { "Red Flag Warning": 64, "Fire Weather Watch": 0 } },
  fog: { bold: "#5f6b78", soft: "#bdc5ce", key: "Fog", alerts: { "Dense Fog Advisory": 0, "Freezing Fog Advisory": 0, "Dense Smoke Advisory": 0 } },
};
export const SOFT_ORDER = ["fog", "cold", "heat", "fire", "wind", "winter", "flood", "severe", "tropical"];
// ---------------------------------------------------------------- where
const AB = { AL:"Alabama",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"Washington, DC",FL:"Florida",GA:"Georgia",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming" };
const LAT = { CA: [32.5, 42], TX: [25.8, 36.5], FL: [24.5, 31], NV: [35, 42], AZ: [31.3, 37], NM: [31.3, 37], UT: [37, 42], ID: [42, 49], IL: [37, 42.5], MN: [43.5, 49.4], AL: [30.2, 35], MS: [30.2, 35], GA: [30.4, 35], LA: [29, 33], ME: [43, 47.5], WI: [42.5, 47], MI: [41.7, 47.5], IN: [37.8, 41.8], MO: [36, 40.6], NJ: [38.9, 41.4], OH: [38.4, 42], NY: [40.5, 45] };
const REGION = { West: "WA OR CA NV ID MT WY UT CO AZ NM", Plains: "ND SD NE KS OK TX", Midwest: "MN IA MO WI IL IN MI OH", South: "AR LA MS AL GA FL SC NC TN KY VA WV", Northeast: "MD DE DC PA NJ NY CT RI MA VT NH ME" };
const AREA = { "West Coast": ["WA", "OR", "CA"], Northwest: ["WA", "OR", "ID", "MT"], Southwest: ["AZ", "NM", "NV", "UT"], "Southern Plains": ["TX", "OK", "KS"], "Northern Plains": ["ND", "SD", "NE", "MN"], "Great Lakes": ["MI", "WI", "OH", "IN", "IL", "MN"], Southeast: ["FL", "GA", "SC", "NC", "AL"], "Mid-Atlantic": ["MD", "DE", "DC", "PA", "NJ", "VA", "WV"], "New England": ["CT", "RI", "MA", "VT", "NH", "ME"] };
const regionOf = s => Object.keys(REGION).find(r => REGION[r].split(" ").includes(s));
const and = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
// "Southern California", "Ohio and Indiana", "the West", "the Plains and Midwest"
export function place(feats) {
  const st = statesOf(feats, 0.02);
  if (!st.length) return { st, name: "" };
  if (st.length === 1) { const s = st[0], r = LAT[s]; if (r) { const [[, a], [, b]] = geoBounds({ type: "FeatureCollection", features: feats }), lo = (a - r[0]) / (r[1] - r[0]), hi = (b - r[0]) / (r[1] - r[0]); if (hi < 0.5) return { st, name: "Southern " + AB[s] }; if (lo > 0.5) return { st, name: "Northern " + AB[s] }; } return { st, name: AB[s] }; }
  if (st.length === 2) return { st, name: and(st.map(s => AB[s])) };
  const set = Object.keys(AREA).find(a => st.every(s => AREA[a].includes(s))); if (set) return { st, name: "the " + set };
  const n = {}; for (const s of st) n[regionOf(s)] = (n[regionOf(s)] || 0) + 1;
  const top = Object.entries(n).sort((a, b) => b[1] - a[1]);
  if (top[0][1] / st.length >= 0.75) return { st, name: "the " + top[0][0] };
  if ((top[0][1] + top[1][1]) / st.length >= 0.75) return { st, name: `the ${top[0][0]} and ${top[1][0]}` };
  return { st, name: "Much of the Country" };
}

// ---------------------------------------------------------------- headline
const LEVEL = s => s >= 84 ? "Dangerous " : "";
const inThe = p => p === "Much of the Country" ? "Across Much of the Country" : /^the /.test(p) ? `Across ${p}` : `in ${p}`;
const plainName = t => /^(Dangerous|Damaging|Extreme|Hurricane|Blizzard|Ice|Tropical|Heavy)/.test(t.title) ? t.title : LEVEL(t.score) + t.title;
// first line: the biggest threat and where. Second line: the others.
export function headline(top, quiet, outlook) {
  const may = outlook ? " Possible" : "";
  const t0 = top[0], rest = top.slice(1); if (!t0) return quiet;
  return [`${outlook ? t0.title : plainName(t0)}${may} ${inThe(t0.where)}`, rest.length ? `${and(rest.map(t => t.title))}${may} ${inThe(place(rest.flatMap(t => t.feats)).name)}` : t0.what];
}

// ---------------------------------------------------------------- drawing
// The outlook maps use calmer colors than today's map: paler areas, slightly muted labels.
const mix = (c, to, p) => "#" + [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - p) + parseInt(to.slice(i, i + 2), 16) * p).toString(16).padStart(2, "0")).join("");
const LOUD = { fill: c => c, tag: c => c, soft: c => c }, CALM = { fill: c => mix(mix(c, "#8a94a0", 0.18), "#ffffff", 0.34), tag: c => mix(c, "#66727f", 0.3), soft: c => mix(c, "#ffffff", 0.4) };
const W = 1200, MT = 196, MH = 660, BLUE = "#1438d6", RED = "#e01b24", PURPLE = "#8200ff";
const gp = geoPath(geoAlbers().rotate([96, 0]).center([0, 38.5]).parallels([29.5, 45.5]).fitExtent([[36, MT + 24], [W - 36, MT + MH - 24]], nation)), P = gp.projection();
const width = (t, size, weight = 700) => { const b = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="200"><text x="10" y="100" font-family="${FONT}" font-size="${size}" font-weight="${weight}">${esc(t)}</text></svg>`, { font: FONTS }).getBBox(); return b ? b.width : t.length * size * 0.6; };
const fit = (t, size, max, weight = 700) => { const w = width(t, size, weight); return w > max ? Math.floor(size * max / w * 10) / 10 : size; };
const area = (feats, c) => { const d = [...new Set(feats)].map(f => gp(f)).filter(Boolean).join(""); return d ? `<path d="${d}" fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>` : ""; };
// fronts: triangles point left of the line's direction (the way the front moves), half circles on the right of a stalled front
const curve = pts => { const p = pts.map(q => P(q)), o = []; for (let i = 0; i < p.length - 1; i++) { const [a, b, c, d] = [p[i - 1] || p[i], p[i], p[i + 1], p[i + 2] || p[i + 1]];
  for (let k = 0; k < 24; k++) { const t = k / 24, f = j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3); o.push([f(0), f(1)]); } } o.push(p[p.length - 1]); return o; };
const pathOf = q => "M" + q.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L");
function front(p, kind) {
  const cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const T = cum[cum.length - 1]; if (!(T > 8)) return "";
  const at = s => { s = Math.min(Math.max(s, 0), T); let i = cum.findIndex(c => c >= s); if (i < 1) i = 1; const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t]; };
  const n = Math.max(1, Math.round(T / 44)), g = T / n; let line = "", pip = "";
  for (let i = 0; i < n; i++) { const round = kind === "warm" || (kind !== "cold" && i % 2), c = kind === "occluded" ? PURPLE : round ? RED : BLUE, seg = []; for (let k = 0; k <= 10; k++) seg.push(at(g * (i + k / 10)));
    line += `<path d="${pathOf(seg)}" fill="none" stroke="${c}" stroke-width="4.5"/>`;
    const m = g * (i + 0.5), h = Math.min(9, g * 0.3), M = at(m), U = at(m - h), V = at(m + h), L = Math.hypot(V[0] - U[0], V[1] - U[1]) || 1, right = round && kind === "stalled" ? -1 : 1, nx = (V[1] - U[1]) / L * right, ny = -(V[0] - U[0]) / L * right;
    pip += round ? `<path d="M${U}A${h} ${h} 0 0 ${right > 0 ? 1 : 0} ${V}Z" fill="${c}" stroke="#fff"/>` : `<path d="M${U}L${M[0] + nx * 15} ${M[1] + ny * 15}L${V}Z" fill="${c}" stroke="#fff"/>`; }
  return `<path d="${pathOf(p)}" fill="none" stroke="#fff" stroke-width="9" stroke-opacity=".85" stroke-linejoin="round"/>${pip}${line}`; }
const hit = ([x1, y1, x2, y2], [x, y, w, h]) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 4); for (let i = 0; i <= n; i++) { const a = x1 + (x2 - x1) * i / n, b = y1 + (y2 - y1) * i / n; if (a > x && a < x + w && b > y && b < y + h) return true; } return false; };
const cross = (a, b) => { const s = (p, q, r, t, u, v) => (r - p) * (v - q) - (t - q) * (u - p); return s(a[0], a[1], a[2], a[3], b[0], b[1]) * s(a[0], a[1], a[2], a[3], b[2], b[3]) < 0 && s(b[0], b[1], b[2], b[3], a[0], a[1]) * s(b[0], b[1], b[2], b[3], a[2], a[3]) < 0; };

// o: { file, kicker, top, soft: { hazard: [areas] }, fronts, hl, softTitle, source, missing, now, quiet }
// top: [{ k: hazard, title, where, st: [states], when, what, feats }] most serious first
export function drawMap(o) {
  const tone = o.outlook ? CALM : LOUD, { top, missing, now } = o, [head, sub] = headline(top, o.quiet, o.outlook), softKeys = SOFT_ORDER.filter(k => (o.soft[k] || []).length);
  // soft areas first, then the top threats (least serious first, so number 1 is never covered)
  const softSvg = softKeys.map(k => area(o.soft[k], tone.soft(HZ[k].soft))).join(""), boldSvg = top.slice().reverse().map(t => area(t.feats, tone.fill(HZ[t.k].bold))).join("");
const KIND = { "Cold Front Valid": "cold", "Warm Front Valid": "warm", "Stationary Front Valid": "stalled", "Occluded Front Valid": "occluded" }, seenFront = new Set();
const inMap = ([x, y]) => x > 20 && x < W - 20 && y > MT && y < MT + MH;
const frontLines = ((o.fronts && o.fronts.features) || []).flatMap(f => { const k = KIND[f.properties.feat], G = f.geometry; if (!k || !G) return []; return (G.type === "LineString" ? [G.coordinates] : G.coordinates).map(c => ({ k, p: curve(c) })); })
  .map(f => ({ ...f, p: f.p.filter(inMap) })).filter(f => f.p.length > 3); // troughs are left out on purpose
const frontSvg = frontLines.map(f => { seenFront.add(f.k); return front(f.p, f.k); }).join("");
const land = ([x, y]) => x > 50 && x < W - 50 && y > MT + 30 && y < MT + MH - 20;
const centers = ((o.hl && o.hl.features) || []).map(f => ({ t: /^High/.test(f.properties.feat) ? "H" : "L", p: P(f.geometry.coordinates), c: f.geometry.coordinates })).filter(c => c.p && land(c.p) && c.c[1] > 24 && c.c[1] < 49.5);
const hlSvg = centers.map(({ t, p: [x, y] }) => `<text x="${x}" y="${y + 13}" text-anchor="middle" font-size="38" font-weight="700" fill="${t === "H" ? BLUE : RED}" stroke="#fff" stroke-width="6" stroke-linejoin="round" paint-order="stroke">${t}</text>`).join("");

// name tags: put each one where it hides the least, with a pointer to its area
const mask = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${MH}" viewBox="0 ${MT} ${W} ${MH}"><g opacity="1">${softSvg}${boldSvg}</g>${frontSvg}${hlSvg}</svg>`, { font: FONTS }).render().pixels;
const landMask = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${MH}" viewBox="0 ${MT} ${W} ${MH}"><path d="${gp(nation)}"/></svg>`).render().pixels;
const on = (m, x, y) => { x = Math.round(x); y = Math.round(y - MT); return x >= 0 && y >= 0 && x < W && y < MH && m[(y * W + x) * 4 + 3] > 90; };
  // middles of the biggest pieces, moved onto the shape when the middle is outside it
  const seen = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${MH}" viewBox="0 ${MT} ${W} ${MH}"><clipPath id="u"><path d="${gp(nation)}"/></clipPath><g clip-path="url(#u)">${boldSvg}</g></svg>`).render().pixels;
  // the pointer may only touch the hazard's own color, with a little room around it
  const shows = (c, x, y) => [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].every(([a, b]) => { const X = Math.round(x + a), Y = Math.round(y + b - MT), i = (Y * W + X) * 4; return X >= 0 && Y >= 0 && X < W && Y < MH && seen[i + 3] > 200 && [1, 3, 5].every((h, j) => Math.abs(seen[i + j] - parseInt(c.slice(h, h + 2), 16)) < 12); });
  const anchors = (feats, c0) => { const parts = []; for (const f of new Set(feats)) { const G = f.geometry; for (const c of G.type === "Polygon" ? [G.coordinates] : G.coordinates) { const q = { type: "Feature", geometry: { type: "Polygon", coordinates: c } }, a = gp.area(q), m = gp.centroid(q); if (a > 0 && isFinite(m[0])) parts.push({ a, m, q }); } }
    parts.sort((x, y) => y.a - x.a); const big = parts[0] ? parts[0].a : 0;
    return parts.filter((p, i) => i < 6 && p.a > big * 0.15).map(({ a, m }) => { let b = null; if (shows(c0, ...m)) b = m; else out: for (let r = 2; r < 160; r += 2) for (let i = 0; i < 24; i++) { const c = [m[0] + r * Math.cos(i * Math.PI / 12), m[1] + r * Math.sin(i * Math.PI / 12)]; if (shows(c0, ...c)) { b = c; break out; } } if (!b) b = m; return { p: b, w: a / big }; }); };
  const info = top.map(t => { const w = Math.ceil(width(t.title, 28)) + 92, h = 56, spots = [];
    for (let y = MT + 8; y <= MT + MH - h - 8; y += 12) for (let x = 28; x <= W - 28 - w; x += 16) { let n = 0, col = 0, ln = 0; for (let b = y; b <= y + h; b += 7) for (let a = x; a <= x + w; a += 9) { n++; col += on(mask, a, b); ln += on(landMask, a, b); } spots.push({ x, y, base: col / n * 900 + ln / n * 90 }); }
    const as = anchors(t.feats, tone.fill(HZ[t.k].bold));
    for (const s of spots) s.to = as.map(a => { const ex = Math.min(Math.max(a.p[0], s.x + 28), s.x + w - 28), ey = a.p[1] < s.y ? s.y : a.p[1] > s.y + h ? s.y + h : s.y + h / 2, d = Math.hypot(ex - a.p[0], ey - a.p[1]); if (d < 26) return null;
      const L = [a.p[0], a.p[1], ex, ey]; let over = 0; const k = Math.ceil(d / 6); for (let j = 3; j < k; j++) over += on(mask, a.p[0] + (ex - a.p[0]) * j / k, a.p[1] + (ey - a.p[1]) * j / k);
      return { L, s: s.base + d * 0.45 + (d / 30) ** 2 + over * 1.2 + (1 - a.w) * 30 + centers.filter(c => hit(L, [c.p[0] - 16, c.p[1] - 20, 32, 40])).length * 120 }; }).filter(Boolean);
    return { w, h, spots }; });
  const perms = n => n < 1 ? [[]] : perms(n - 1).flatMap(p => [...Array(n)].map((_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
  let tags = [], bestSum = Infinity;
  for (const order of perms(top.length)) { const put = []; let sum = 0;
    for (const i of order) { const { w, h, spots } = info[i]; let best = null;
      for (const { x, y, to } of spots) { if (put.some(q => x < q.x + q.w + 10 && q.x < x + w + 10 && y < q.y + q.h + 10 && q.y < y + h + 10)) continue;
        for (const { L, s: s0 } of to) { if (best && s0 >= best.s) continue; const s = s0 + put.filter(q => hit(L, [q.x, q.y, q.w, q.h])).length * 600 + put.filter(q => hit(q.L, [x - 4, y - 4, w + 8, h + 8]) || cross(q.L, L)).length * 500; if (!best || s < best.s) best = { s, x, y, w, h, L, i }; } }
      if (best) { put.push(best); sum += best.s; } else sum += 5000; }
    if (sum < bestSum) { bestSum = sum; tags = put; } }
const tagSvg = tags.map(({ x, y, w, h, L, i }) => { const t = top[i], c = tone.tag(HZ[t.k].bold); return `<line x1="${L[0]}" y1="${L[1]}" x2="${L[2]}" y2="${L[3]}" stroke="#fff" stroke-width="6" stroke-opacity=".8"/><line x1="${L[0]}" y1="${L[1]}" x2="${L[2]}" y2="${L[3]}" stroke="#14263a" stroke-width="3"/><circle cx="${L[0]}" cy="${L[1]}" r="7" fill="#14263a" stroke="#fff" stroke-width="2.5"/>
<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="${c}" stroke="#fff" stroke-width="4"/><circle cx="${x + 29}" cy="${y + 28}" r="20" fill="#fff"/><text x="${x + 29}" y="${y + 38}" font-size="28" font-weight="700" text-anchor="middle" fill="${c}">${i + 1}</text><text x="${x + 60}" y="${y + 38}" font-size="28" font-weight="700" fill="#fff">${esc(t.title)}</text>`; }).join("");

// key rows, wrapped to fit
let KY = MT + MH + 37; const keyRow = (title, items) => { if (!items.length) return ""; let x = 236, o = `<text x="44" y="${KY}" font-size="25" font-weight="700" fill="#0f2a3d">${title}</text>`;
  for (const { w, d, t } of items) { const tw = width(t, 25, 400); if (x + w + 10 + tw > W - 36) { x = 236; KY += 40; } o += d(x, KY) + `<text x="${x + w + 10}" y="${KY}" font-size="25" fill="#1f2d3d">${esc(t)}</text>`; x += w + 10 + tw + 30; } KY += 44; return o; };
const line = k => (x, y) => front([[x, y - 9], [x + 82, y - 9]], k), letter = (l, c) => (x, y) => `<text x="${x}" y="${y}" font-size="28" font-weight="700" fill="${c}">${l}</text>`;
const keySvg = keyRow(o.softTitle, SOFT_ORDER.slice().reverse().filter(k => softKeys.includes(k)).map(k => ({ w: 28, t: (o.keyNames || {})[k] || HZ[k].key, d: (x, y) => `<rect x="${x}" y="${y - 22}" width="28" height="26" rx="5" fill="${tone.soft(HZ[k].soft)}" stroke="#5f6f80" stroke-opacity=".5"/>` })))
  + keyRow("Weather Map:", [["cold", "Cold Front"], ["warm", "Warm Front"], ["stalled", "Stalled Front"], ["occluded", "Occluded Front"]].filter(([k]) => seenFront.has(k)).map(([k, t]) => ({ w: 82, t, d: line(k) })).concat(centers.some(c => c.t === "H") ? [{ w: 20, t: "High", d: letter("H", BLUE) }] : [], centers.some(c => c.t === "L") ? [{ w: 17, t: "Low", d: letter("L", RED) }] : []));
const KEND = KY - 20, RT = KEND + 16, RH = 138;

// cards
const ICON = { flood: `<path d="M18 30a10 10 0 0 1 2-20 14 14 0 0 1 26 3 9 9 0 0 1 0 17z"/><path d="M22 37l-3 7M33 37l-3 7M44 37l-3 7M6 52q6.500-6 13 0t13 0 13 0 13 0"/>`, winter: [0, 60, 120].map(a => `<g transform="rotate(${a} 32 32)"><path d="M32 6V58M25 12l7 7 7-7M25 52l7-7 7 7"/></g>`).join(""),
  wind: `<path d="M6 24H40a8 8 0 1 0-8-8M6 34H52a8 8 0 1 1-8 8M6 44H28a7 7 0 1 1-7 7"/>`, severe: `<path d="M18 32a10 10 0 0 1 2-20 14 14 0 0 1 26 3 9 9 0 0 1 0 17"/><path d="M34 26L25 42H36L28 58"/>`, tropical: `<circle cx="32" cy="32" r="8"/><path d="M32 14a18 18 0 0 0-18 18q0 14 12 24M32 50a18 18 0 0 0 18-18q0-14-12-24"/>`,
  heat: `<circle cx="32" cy="32" r="12"/><path d="M32 6V13M32 51V58M6 32H13M51 32H58M14 14l5 5M45 45l5 5M50 14l-5 5M19 45l-5 5"/>`, cold: `<path d="M26 38V12a6 6 0 0 1 12 0V38a12 12 0 1 1-12 0z"/><path d="M32 30V48"/>`, fire: `<path d="M32 6q4 12 12 20a18 18 0 1 1-26 4q4 4 7 4 0-16 7-28z"/>` };
const cards = top.map((t, i) => { const y = RT + i * (RH + 12), c = tone.tag(HZ[t.k].bold), ww = width(t.when, 28), where = t.st.length === 1 ? t.where : t.st.length === 2 ? t.where : t.st.join(", ");
  return `<rect x="20" y="${y}" width="${W - 40}" height="${RH}" rx="12" fill="#fff" stroke="#d6dee8" stroke-width="1.5"/><path d="M32 ${y}H140V${y + RH}H32a12 12 0 0 1-12-12V${y + 12}a12 12 0 0 1 12-12z" fill="${c}"/><g transform="translate(40 ${y + 29}) scale(1.25)" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${ICON[t.k] || ""}</g>
<text x="164" y="${y + 46}" font-size="${fit(`${i + 1}. ${t.title}`, 33, W - 230 - ww)}" font-weight="700" fill="#0f2a3d">${i + 1}. ${esc(t.title)}</text><text x="${W - 44}" y="${y + 45}" font-size="28" font-weight="700" text-anchor="end" fill="${c}">${esc(t.when)}</text>
<text x="164" y="${y + 84}" font-size="${fit(where, 28, W - 210, 400)}" fill="#1f2d3d">${esc(where)}</text><text x="164" y="${y + 120}" font-size="${fit(t.what, 28, W - 210)}" font-weight="700" fill="#1f2d3d">${esc(t.what)}</text>`; }).join("");

const H = RT + top.length * (RH + 12) + (missing.length ? 78 : 46), time = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const foot = `Updated ${time} CT  ·  ${o.source}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">
<rect width="${W}" height="${H}" fill="#f4f6f8"/><rect width="${W}" height="176" fill="#0f2a3d"/>
<text x="30" y="52" font-size="28" font-weight="700" fill="#8fd3ea">${esc(o.kicker)}</text>
<text x="30" y="106" font-size="${fit(head, 42, W - 60)}" font-weight="700" fill="#fff">${esc(head)}</text><text x="30" y="152" font-size="${fit(sub, 31, W - 60, 400)}" fill="#dcebf5">${esc(sub)}</text>
<rect x="20" y="${MT}" width="${W - 40}" height="${KEND - MT}" rx="12" fill="#fff"/><rect x="20" y="${MT}" width="${W - 40}" height="${MH}" rx="12" fill="#dbe9f5"/>
<clipPath id="us"><path d="${gp(nation)}"/></clipPath><clipPath id="map"><rect x="20" y="${MT}" width="${W - 40}" height="${MH}"/></clipPath>
<path d="${gp(nation)}" fill="#fff"/><g clip-path="url(#us)">${softSvg}${boldSvg}</g><path d="${gp(borders)}" fill="none" stroke="#5f6f80" stroke-opacity=".55" stroke-width="1.2"/><path d="${gp(nation)}" fill="none" stroke="#8796a5" stroke-width="2"/>
<g clip-path="url(#map)">${frontSvg}${hlSvg}</g>${tagSvg}${keySvg}${cards}
<text x="30" y="${RT + top.length * (RH + 12) + 24}" font-size="22" fill="#5a6b80">${esc(foot)}</text>${missing.length ? `<text x="30" y="${H - 20}" font-size="22" font-weight="700" fill="#c2410c">Not Available: ${esc(missing.join(", "))}</text>` : ""}</svg>`;

  fs.mkdirSync("docs", { recursive: true }); fs.writeFileSync("docs/index.html", INDEX_HTML);
  fs.writeFileSync(`docs/${o.file}.png`, new Resvg(svg, { fitTo: { mode: "width", value: 1600 }, font: FONTS }).render().asPng());
  fs.writeFileSync(`docs/${o.file}.json`, JSON.stringify({ generated: now.toISOString(), headline: head, sub, impacts: top.map(t => ({ title: t.title })), top: top.map(t => ({ hazard: t.k, name: t.title, where: t.where, states: t.st, when: t.when, what: t.what })), also: softKeys, missing }, null, 2));
  console.log(`Wrote docs/${o.file}.png  (${head} | ${sub})${missing.length ? "  MISSING: " + missing.join(", ") : ""}`);
}
