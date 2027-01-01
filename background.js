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
async function openViewportWindow(msg) {
  const api = globalThis.browser || chrome;
  const target = { width: 1280, height: 800 };
  if (!Number.isInteger(msg.tabId)) throw new Error("Brak karty do otwarcia.");
  const source = await api.tabs.get(msg.tabId);
  if (!source.url || !/^https?:\/\//i.test(source.url)) throw new Error("Okno testowe obsługuje strony HTTP i HTTPS.");
  const win = await api.windows.create({ url: source.url, type: "normal", width: 1280, height: 900 });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let actual = null;
  try {
    const tabs = await api.tabs.query({ windowId: win.id });
    const tabId = tabs[0] && tabs[0].id;
    if (!Number.isInteger(tabId)) throw new Error("Brak karty testowej.");
    for (let i = 0; i < 40; i++) {
      const tab = await api.tabs.get(tabId);
      if (tab.status === "complete") break;
      await wait(250);
    }
    for (let i = 0; i < 4; i++) {
      const results = await api.scripting.executeScript({
        target: { tabId },
        func: () => ({ width: window.innerWidth, height: window.innerHeight }),
      });
      actual = results[0] && results[0].result;
      if (!actual || actual.width === target.width && actual.height === target.height) break;
      if (i === 3) break;
      const bounds = await api.windows.get(win.id);
      if (!bounds.width || !bounds.height) break;
      await api.windows.update(win.id, {
        width: Math.max(200, Math.round(bounds.width + target.width - actual.width)),
        height: Math.max(200, Math.round(bounds.height + target.height - actual.height)),
      });
      await wait(250);
    }
  } catch {
    return { opened: true, actual, warning: "Nie udało się potwierdzić rozmiaru strony." };
  }
  try {
    const tabs = await api.tabs.query({ windowId: win.id });
    const tabId = tabs[0] && tabs[0].id;
    if (Number.isInteger(tabId)) {
      await api.scripting.executeScript({
        target: { tabId },
        func: () => {
          if (window.__adtViewportLock) return;
          window.__adtViewportLock = true;
          let timer, last = 0, attempts = 0;
          window.addEventListener("resize", () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              const now = Date.now();
              if (now - last > 4000) attempts = 0;
              if (++attempts > 4) return;
              last = now;
              try {
                const request = chrome.runtime.sendMessage({ type: "fit-viewport-window" });
                if (request && request.catch) request.catch(() => {});
              } catch {}
            }, 500);
          });
        },
      });
    }
  } catch {
    return { opened: true, actual, warning: "Nie udało się utrzymać rozmiaru po zmianie okna." };
  }
  return { opened: true, actual, warning: actual && (actual.width !== target.width || actual.height !== target.height) ? "Przeglądarka ograniczyła rozmiar okna." : undefined };
}

handlers["open-viewport-window"] = openViewportWindow;

handlers["fit-viewport-window"] = async (_msg, sender) => {
  const api = globalThis.browser || chrome;
  const tab = sender.tab;
  if (!tab || !Number.isInteger(tab.id) || !Number.isInteger(tab.windowId)) return;
  const results = await api.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({ width: window.innerWidth, height: window.innerHeight }),
  });
  const actual = results[0] && results[0].result;
  const bounds = await api.windows.get(tab.windowId);
  if (!actual || !bounds.width || !bounds.height) return;
  const width = Math.max(200, Math.round(bounds.width + 1280 - actual.width));
  const height = Math.max(200, Math.round(bounds.height + 800 - actual.height));
  if (width !== bounds.width || height !== bounds.height) {
    await api.windows.update(tab.windowId, { width, height });
  }
};

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  const h = msg && handlers[msg.type];
  if (!h) return;
  Promise.resolve().then(() => h(msg, sender)).then(send).catch(e => send({ error: String(e && e.message || e) }));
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
