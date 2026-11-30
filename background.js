// 小咩商品详情卖点生成器 · MV3 后台常驻服务（持久化采集队列与跨标签页保活）
const XM_DB_NAME = "xiaomie_generator_queue_v1";
const XM_STORE = "pending_urls";

function openQueueDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(XM_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(XM_STORE)) {
        db.createObjectStore(XM_STORE, { keyPath: "url" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveQueueToIdb(urls) {
  const db = await openQueueDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(XM_STORE, "readwrite");
    const store = tx.objectStore(XM_STORE);
    store.clear();
    const now = Date.now();
    for (const u of urls || []) {
      const s = String(u || "").trim();
      if (s) store.put({ url: s, savedAt: now });
    }
    tx.oncomplete = () => resolve({ ok: true, count: (urls || []).length });
    tx.onerror = () => reject(tx.error);
  });
}

async function loadQueueFromIdb() {
  const db = await openQueueDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(XM_STORE, "readonly");
    const req = tx.objectStore(XM_STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).map(x => x.url).filter(Boolean));
    req.onerror = () => reject(req.error);
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ xmBgServiceReady: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  if (msg.type === "XM_QUEUE_SAVE") {
    saveQueueToIdb(msg.urls || [])
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg.type === "XM_QUEUE_LOAD") {
    loadQueueFromIdb()
      .then(urls => sendResponse({ ok: true, urls }))
      .catch(err => sendResponse({ ok: false, urls: [], error: String(err?.message || err) }));
    return true;
  }
  if (msg.type === "XM_QUEUE_CLEAR") {
    saveQueueToIdb([])
      .then(() => sendResponse({ ok: true }))
      .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});
