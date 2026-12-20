const out = document.getElementById('out');
const show = (t) => { out.textContent = t; };

async function refresh() {
  const st = await chrome.runtime.sendMessage({ kind: 'state' });
  document.getElementById('auto').checked = st.autoSave;
  document.getElementById('state').textContent = `${st.saved} file(s) saved so far.`;
}

async function run(cmd) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (c) => (window.__plGrabber ? window.__plGrabber.run(c) : null),
      args: [cmd],
    });
    return results.map((r) => r.result).filter((r) => r !== null && r !== undefined);
  } catch (e) {
    show('This page is not a supported bank page. Open Scotia, PC Financial or Canadian Tire online banking.');
    return null;
  }
}

document.getElementById('auto').onchange = async (e) => {
  await chrome.runtime.sendMessage({ kind: 'setAutoSave', value: e.target.checked });
  refresh();
};
document.getElementById('scan').onclick = async () => {
  const r = await run('scan');
  if (!r) return;
  const items = r.flat();
  show(items.length ? `${items.length} statement(s) found:\n` + items.join('\n') : 'No statements found on this page. Open the statements page, or press "Save page map" and send the file to Claude.');
};
// Downloading needs auto-save on, so the buttons switch it on.
async function ensureAuto() {
  await chrome.runtime.sendMessage({ kind: 'setAutoSave', value: true });
  document.getElementById('auto').checked = true;
}
document.getElementById('grab').onclick = async () => {
  await ensureAuto();
  show('Downloading… keep this tab open. The icon shows progress.');
  const r = await run('grab');
  if (r) show(`Done: went through ${r.reduce((a, b) => a + b, 0)} statement(s).`);
  refresh();
};
document.getElementById('walk').onclick = async () => {
  await ensureAuto();
  show('Going through every year/period… keep this tab open. The icon shows progress.');
  const r = await run('walk');
  if (r) show(`Done: went through ${r.reduce((a, b) => a + b, 0)} statement(s).`);
  refresh();
};
document.getElementById('map').onclick = async () => {
  const r = await run('map');
  if (r) show('Saved a page map to Downloads/PocketLens/. Every digit is replaced with #. Send it to Claude so it can tune this bank.');
};
document.getElementById('redact').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('redact.html') });
document.getElementById('reset').onclick = async () => {
  await chrome.runtime.sendMessage({ kind: 'reset' });
  refresh();
};
refresh();
