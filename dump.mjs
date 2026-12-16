import fs from "fs"; fs.mkdirSync("fx", { recursive: true });
const f = globalThis.fetch; globalThis.fetch = async (u, o) => { const r = await f(u, o); const t = await r.text(); const s = String(u);
  const n = s.includes("watch_warn_adv") ? "wwa" : s.includes("SPC_wx_outlks") ? "spc" : s.includes("wpc_precip") ? "ero" : s.includes("SPC_firewx") ? "fire" : "other";
  fs.writeFileSync(`fx/${n}.json`, t); return new Response(t, { status: r.status }); };
await import("./render.mjs");
