import * as pdfjs from './lib/pdf.min.mjs';
import { redactText, redactWords, guessBank, itemsToLines } from './redact-core.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.mjs');

const $ = (id) => document.getElementById(id);
const words = $('words');
let results = [];

chrome.storage.local.get({ redactWords: '' }).then((s) => { words.value = s.redactWords; });
words.addEventListener('change', () => chrome.storage.local.set({ redactWords: words.value }));

async function pdfText(file) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(`--- page ${i} ---\n` + itemsToLines(content.items));
  }
  const n = doc.numPages;
  await task.destroy();
  return { text: pages.join('\n'), pages: n };
}

async function run(fileList) {
  await chrome.storage.local.set({ redactWords: words.value });
  const list = [...fileList].filter((f) => /\.(pdf|csv|txt)$/i.test(f.name));
  const wordList = words.value.split('\n');
  results = [];
  const tbody = $('summary').querySelector('tbody');
  tbody.innerHTML = '';
  $('summary').hidden = false;
  $('save').disabled = true;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const path = f.webkitRelativePath || f.name;
    $('status').textContent = `Reading ${i + 1} of ${list.length}…`;
    try {
      const { text, pages } = /\.pdf$/i.test(f.name) ? await pdfText(f) : { text: await f.text(), pages: 1 };
      const bank = guessBank(path, text);
      const { text: clean, counts } = redactText(text, { words: wordList });
      const name = redactWords(path.split('/').slice(-2).join('/'), wordList);
      const removed = Object.values(counts).reduce((a, b) => a + b, 0);
      results.push({ name, bank, pages, clean, counts });
      const tr = document.createElement('tr');
      tr.className = 'file';
      tr.innerHTML = `<td></td><td>${bank}</td><td class="n">${pages}</td><td class="n">${removed}</td>`;
      tr.firstChild.textContent = name;
      tr.onclick = () => { $('preview').textContent = clean; };
      tbody.appendChild(tr);
    } catch (e) {
      console.error('read failed', f.name, e);
      const tr = document.createElement('tr');
      tr.innerHTML = '<td></td><td colspan="3"></td>';
      tr.firstChild.textContent = f.name;
      tr.lastChild.textContent = `could not read: ${e.message}`;
      tbody.appendChild(tr);
    }
  }
  $('status').textContent = `Done: ${results.length} file(s) read. Click a row to check it, then save.`;
  if (results[0]) $('preview').textContent = results[0].clean;
  $('save').disabled = !results.length;
}

$('folder').onchange = (e) => run(e.target.files);
$('files').onchange = (e) => run(e.target.files);

$('save').onclick = async () => {
  const stamp = new Date().toISOString().slice(0, 10);
  const byBank = {};
  for (const r of results) (byBank[r.bank] ||= []).push(r);
  for (const [bank, rs] of Object.entries(byBank)) {
    rs.sort((a, b) => a.name.localeCompare(b.name));
    const body = rs.map((r) => `===== FILE: ${r.name} | bank: ${r.bank} | pages: ${r.pages} =====\n${r.clean}\n`).join('\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    await chrome.downloads.download({ url, filename: `PocketLens/redacted/${bank}-redacted-${stamp}.txt`, conflictAction: 'uniquify' });
  }
  $('status').textContent = `Saved ${Object.keys(byBank).length} file(s) to Downloads/PocketLens/redacted/. Send them to Claude.`;
};
