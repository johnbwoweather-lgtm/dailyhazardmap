// Opens docs/local.html with live data, saves the data it used and pictures of the result.
import { chromium } from "playwright"; import http from "http"; import fs from "fs";
const S = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(fs.readFileSync("docs/local.html")); }).listen(8099);
fs.mkdirSync("preview/out", { recursive: true });
const b = await chromium.launch(), U = "http://localhost:8099/local.html";
async function shot(name, q, o = {}) {
  const c = await b.newContext({ viewport: { width: o.w || 1112, height: 900 }, geolocation: o.geo, permissions: o.geo ? ["geolocation"] : [], acceptDownloads: true }), p = await c.newPage(), data = {}, log = [], waits = [];
  p.on("console", m => log.push(m.type() + ": " + m.text())); p.on("pageerror", e => log.push("PAGEERROR " + e.message));
  p.on("response", r => { const u = r.url(); if (/api\.weather|mapservices|zippopotam|open-meteo/.test(u) && r.ok()) waits.push(r.json().then(j => data[u] = j).catch(() => {})); });
  if (o.block) await p.route(o.block, r => r.abort());
  await p.goto(U + (q ? "?q=" + encodeURIComponent(q) : "")); if (o.geo) await p.click("#geo");
  await p.waitForFunction(() => !/Loading|Finding|Asking/.test(document.getElementById("status").textContent), null, { timeout: 90000 }); await p.waitForTimeout(800); await Promise.all(waits);
  const t = await p.evaluate(() => ({ status: document.getElementById("status").textContent, place: document.getElementById("place").textContent, head: document.getElementById("head").textContent, sum: document.getElementById("sum").innerText, foot: document.getElementById("foot").innerText.slice(0, 200), overflow: document.documentElement.scrollWidth - innerWidth }));
  console.log("==", name, JSON.stringify(t), log.join(" | ").slice(0, 600));
  await p.screenshot({ path: `preview/out/${name}.png`, fullPage: true });
  if (o.save) { await p.pdf({ path: 'preview/out/cumming.pdf', preferCSSPageSize: true, printBackground: true }); const [d] = await Promise.all([p.waitForEvent("download", { timeout: 30000 }), p.click("#save")]); await d.saveAs("preview/out/saved-image.png"); fs.writeFileSync("preview/out/data.json", JSON.stringify({ time: Date.now(), q, data })); }
  await c.close();
}
const run = async (...a) => { try { await shot(...a); } catch (e) { console.log("FAILED", a[0], e.message); } };
await run("cumming", "30040", { save: true }); await run("cumming-phone", "30040", { w: 390 }); await run("cumming-city", "Cumming, GA");
await run("geo", "", { geo: { latitude: 34.2073, longitude: -84.1402 } }); await run("duluth", "55802"); await run("phoenix", "85004"); await run("badzip", "00000");
await run("alerts-down", "30040", { block: /alerts\/active/ }); await b.close(); S.close();
