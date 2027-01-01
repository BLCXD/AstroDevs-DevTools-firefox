const UNLOCK_ID = "adt-unlock";

async function setUnlock(on) {
  const reg = await chrome.scripting.getRegisteredContentScripts({ ids: [UNLOCK_ID] });
  if (on && !reg.length) {
    await chrome.scripting.registerContentScripts([{
      id: UNLOCK_ID, js: ["unlock.js"], matches: ["<all_urls>"],
      runAt: "document_start", world: "MAIN", allFrames: true, persistAcrossSessions: true,
    }]);
  } else if (!on && reg.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [UNLOCK_ID] });
  }
  await chrome.storage.local.set({ unlock: on });
  return on;
}
chrome.runtime.onInstalled.addListener(async () => {
  const { unlock } = await chrome.storage.local.get("unlock");
  await setUnlock(unlock !== false);
});

async function checkUrl(u) {
  const t0 = Date.now(); const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    let r = await fetch(u, { method: "HEAD", redirect: "follow", credentials: "omit", cache: "no-store", signal: ctl.signal });
    if ([400, 403, 404, 405, 429, 501].includes(r.status)) r = await fetch(u, { method: "GET", redirect: "follow", credentials: "omit", cache: "no-store", signal: ctl.signal });
    return { url: u, status: r.status, final: r.url, redirected: r.redirected || (r.url && r.url.replace(/\/$/, "") !== u.replace(/#.*$/, "").replace(/\/$/, "")), ms: Date.now() - t0 };
  } catch (e) {
    return { url: u, status: 0, err: e.name === "AbortError" ? "timeout (12 s)" : String(e.message || e), ms: Date.now() - t0 };
  } finally { clearTimeout(tm); }
}
async function checkLinks(urls) {
  const out = []; const q = [...urls];
  await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) out.push(await checkUrl(q.shift())); }));
  return out;
}

const handlers = {
  "cookies": m => chrome.cookies.getAll({ url: m.url }).then(c => ({ cookies: c })),
  "unlock-get": () => chrome.storage.local.get("unlock").then(s => ({ on: s.unlock !== false })),
  "unlock-set": m => setUnlock(!!m.on).then(on => ({ on })),
  "check-links": m => checkLinks(m.urls).then(results => ({ results })),
};
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  const h = msg && handlers[msg.type];
  if (!h) return;
  Promise.resolve().then(() => h(msg)).then(send).catch(e => send({ error: String(e && e.message || e) }));
  return true;
});

function cleanupPage() {
  const e = document.getElementById("__adt_taborder"); if (e) e.remove();
  try { if (window.__adtFps) window.__adtFps.run = false; } catch { }
  delete window.__adtR;
}
chrome.runtime.onConnect.addListener(port => {
  const m = /^adt-panel-(\d+)$/.exec(port.name);
  if (!m) return;
  const tabId = +m[1];
  port.onMessage.addListener(() => { });
  port.onDisconnect.addListener(async () => {
    try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", func: cleanupPage }); } catch { }
  });
});
