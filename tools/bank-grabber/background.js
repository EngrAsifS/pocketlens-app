// PocketLens Bank Grabber, background worker.
// Saves statement PDFs / CSVs into Downloads/PocketLens/<bank>/ and keeps a small, masked
// log of the bank site's data requests for the "page map". Nothing leaves this browser.

const BANKS = [
  [/scotiabank\.com$/, 'scotia'],
  [/pcfinancial\.ca$/, 'pc-financial'],
  [/(ctfs\.com|triangle\.com|canadiantire\.ca)$/, 'canadian-tire'],
];
const EXT = { 'application/pdf': 'pdf', 'text/csv': 'csv', 'application/vnd.ms-excel': 'csv' };

function bankFor(url) {
  try {
    const host = new URL(url).hostname;
    for (const [re, name] of BANKS) if (re.test(host)) return name;
  } catch (_) {}
  return 'other';
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
// Mask anything that could be an account or card number before it is stored.
function mask(s) { return String(s || '').replace(/\d/g, '#'); }

async function getState() {
  const s = await chrome.storage.local.get({ autoSave: true, seen: [], saved: 0, requests: [] });
  return s;
}

let counter = 0;
// Saves run one at a time so the duplicate list stays correct.
let queue = Promise.resolve();
function save(args) {
  const run = queue.then(() => saveNow(args));
  queue = run.catch(() => {});
  return run;
}
async function saveNow({ url, ext, pageUrl, hash, hint, force }) {
  const st = await getState();
  if (!st.autoSave && !force) return { skipped: 'auto-save off' };
  if (hash && st.seen.includes(hash)) return { skipped: 'duplicate' };
  const bank = bankFor(pageUrl || url);
  const safeHint = (hint || '').replace(/[^\w\- ]+/g, '').trim().slice(0, 40).replace(/\s+/g, '-');
  const filename = `PocketLens/${bank}/${bank}_${stamp()}_${++counter}${safeHint ? '_' + safeHint : ''}.${ext || 'pdf'}`;
  await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  const seen = hash ? [...st.seen, hash].slice(-5000) : st.seen;
  await chrome.storage.local.set({ seen, saved: st.saved + 1 });
  return { saved: filename };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.kind === 'save') {
      reply(await save({ url: msg.dataUrl || msg.url, ext: msg.ext, pageUrl: sender.tab?.url, hash: msg.hash, hint: msg.hint, force: msg.force }));
    } else if (msg.kind === 'requests') {
      reply((await getState()).requests);
    } else if (msg.kind === 'state') {
      const st = await getState();
      reply({ autoSave: st.autoSave, saved: st.saved, seen: st.seen.length });
    } else if (msg.kind === 'setAutoSave') {
      await chrome.storage.local.set({ autoSave: !!msg.value });
      reply({ ok: true });
    } else if (msg.kind === 'progress') {
      chrome.action.setBadgeText({ tabId: sender.tab?.id, text: msg.text || '' });
      reply({ ok: true });
    } else if (msg.kind === 'reset') {
      requestLog = [];
      await chrome.storage.local.set({ seen: [], saved: 0, requests: [] });
      reply({ ok: true });
    }
  })();
  return true;
});

// Statements that open as a normal PDF page (GET): download the same URL with your session.
// Files the bank already sends as a download (Content-Disposition: attachment) are left alone.
const pdfSeenUrls = new Set();
let requestLog = null;
let flushTimer = null;
async function logRequest(d, type) {
  if (!requestLog) requestLog = (await getState()).requests;
  const u = new URL(d.url);
  requestLog.push({ method: d.method, type: d.type, host: u.hostname, path: mask(u.pathname), query: [...u.searchParams.keys()], contentType: type, status: d.statusCode });
  requestLog = requestLog.slice(-300);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => chrome.storage.local.set({ requests: requestLog }), 500);
}
chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
    const type = (h['content-type'] || '').split(';')[0].trim().toLowerCase();
    // Masked log of data requests, for writing a per-bank adapter later.
    if (['xmlhttprequest', 'main_frame', 'sub_frame'].includes(d.type)) logRequest(d, type);
    if (d.method !== 'GET' || type !== 'application/pdf') return;
    if (/attachment/i.test(h['content-disposition'] || '')) return;
    if (!['main_frame', 'sub_frame', 'object'].includes(d.type)) return;
    if (pdfSeenUrls.has(d.url)) return;
    pdfSeenUrls.add(d.url);
    save({ url: d.url, ext: 'pdf', pageUrl: d.initiator || d.url, hash: 'url:' + d.url });
  },
  { urls: ['https://*.scotiabank.com/*', 'https://*.pcfinancial.ca/*', 'https://*.ctfs.com/*', 'https://*.triangle.com/*', 'https://*.canadiantire.ca/*'] },
  ['responseHeaders']
);
