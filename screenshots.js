"use strict";

function tabCall(call) {
  return new Promise((resolve, reject) => call(value => {
    const error = chrome.runtime.lastError;
    if (error) reject(new Error(error.message));
    else resolve(value);
  }));
}

async function captureVisibleInspectedTab() {
  const getTab = () => tabCall(done => chrome.tabs.get(TAB_ID, done));
  const before = await getTab();
  if (!before?.active) throw new Error("Uaktywnij badaną kartę przed wykonaniem zrzutu");
  const data = await tabCall(done => chrome.tabs.captureVisibleTab(before.windowId, { format: "png" }, done));
  const after = await getTab();
  if (!after?.active || after.windowId !== before.windowId || after.url !== before.url) {
    throw new Error("Badana karta zmieniła się podczas wykonywania zrzutu. Ponów próbę.");
  }
  if (!data?.startsWith("data:image/png")) throw new Error("Przeglądarka nie zwróciła zrzutu PNG");
  return data;
}

$("#shotView").onclick = async () => {
  const button = $("#shotView");
  button.disabled = true;
  try {
    const data = await captureVisibleInspectedTab();
    let host = "strona";
    try { host = new URL(await evalRaw("location.href")).hostname || host; } catch { }
    const a = document.createElement("a");
    a.href = data;
    a.download = "zrzut-" + host + "-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".png";
    document.body.appendChild(a); a.click(); a.remove();
    toast("Zapisano zrzut ekranu");
  } catch (e) { toast("Błąd zrzutu: " + e.message, 4000); }
  finally { button.disabled = false; }
};
