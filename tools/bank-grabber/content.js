// PocketLens Bank Grabber, page helper (isolated from the bank's own scripts).
// 1) Saves PDF/CSV blobs that hook.js passes over.
// 2) Runs the popup's commands: scan, download all, walk years/periods, page map.
(() => {
  if (window.__plGrabber) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\b|janv|févr|mars|avr|mai|juin|juil|août|sept|déc/i;
  const YEAR = /\b(19|20)\d{2}\b/;
  const DATEISH = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/;
  const ACTION = /statement|e-?statement|relev|pdf|download|télécharg|view|voir|afficher/i;
  const AVOID = /sign ?out|log ?out|déconnex|help|aide|terms|privacy|faq|apply|contact|chat|settings|paramètres|go paperless|enrol|mail me|paper/i;

  let lastClickText = '';
  let lastClickAt = 0;
  document.addEventListener('click', (e) => {
    const el = e.target.closest('a,button,[role=button],[role=link],li,tr') || e.target;
    lastClickText = contextText(el).slice(0, 60);
    lastClickAt = Date.now();
  }, true);

  function textOf(el) {
    return (el.innerText || el.getAttribute('aria-label') || el.title || el.value || '').replace(/\s+/g, ' ').trim();
  }
  // The row/card around an element usually holds the statement date.
  function contextText(el) {
    let node = el;
    for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
      const t = textOf(node);
      if ((MONTH.test(t) || YEAR.test(t) || DATEISH.test(t)) && t.length < 300) return t;
    }
    return textOf(el);
  }
  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  async function sha256(buf) {
    const d = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function extFor(type, bytes) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf'; // %PDF
    if (/csv|excel/i.test(type)) return 'csv';
    if (/ofx|qfx/i.test(type)) return 'qfx';
    return /pdf/i.test(type) ? 'pdf' : 'bin';
  }
  async function saveBlob(blob, type) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf.slice(0, 4));
    const ext = extFor(type, bytes);
    if (ext === 'bin') return;
    const hash = await sha256(buf);
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
    const hint = Date.now() - lastClickAt < 15000 ? lastClickText : document.title;
    return chrome.runtime.sendMessage({ kind: 'save', dataUrl, ext, hash, hint });
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__plGrabber !== 'blob') return;
    saveBlob(e.data.blob, e.data.type).catch(() => {});
  });

  // ---- popup commands ----
  function candidates() {
    const els = [...document.querySelectorAll('a,button,[role=button],[role=link]')].filter(visible);
    const out = [];
    for (const el of els) {
      const t = textOf(el);
      const href = el.tagName === 'A' ? el.getAttribute('href') || '' : '';
      const ctx = contextText(el);
      if (AVOID.test(t) || AVOID.test(href)) continue;
      const pdfLink = /\.pdf(\?|$)|statement/i.test(href) && !/^javascript:/i.test(href);
      const looksLikeStatement = (ACTION.test(t) || ACTION.test(href)) && (MONTH.test(ctx) || DATEISH.test(ctx) || YEAR.test(ctx));
      if (pdfLink || looksLikeStatement) out.push({ el, label: ctx.slice(0, 60), href: pdfLink ? new URL(href, location.href).href : '' });
    }
    // One action per row: keep the first match inside each row/card.
    const rows = new Set();
    return out.filter((c) => {
      const row = c.el.closest('tr,li,[role=row],article') || c.el;
      if (rows.has(row)) return false;
      rows.add(row);
      return true;
    });
  }

  async function progress(text) { try { await chrome.runtime.sendMessage({ kind: 'progress', text }); } catch (_) {} }

  async function grabAll(delayMs = 3500) {
    const list = candidates();
    let n = 0;
    for (const c of list) {
      n++;
      await progress(`${n}/${list.length}`);
      lastClickText = c.label; lastClickAt = Date.now();
      if (c.href) {
        await chrome.runtime.sendMessage({ kind: 'save', url: c.href, ext: 'pdf', hash: 'url:' + c.href, hint: c.label });
        await sleep(800);
      } else {
        c.el.click();
        await sleep(delayMs);
        // Close a viewer dialog if the bank opened one.
        const close = [...document.querySelectorAll('[role=dialog] button,[aria-modal=true] button')].find((b) => /close|fermer|×|done/i.test(textOf(b) || b.getAttribute('aria-label') || ''));
        if (close) { close.click(); await sleep(500); }
      }
    }
    await progress('');
    return list.length;
  }

  // Year/period pickers: <select> menus and tab-like buttons labelled with a year.
  function setSelect(sel, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, value);
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // When the period picker chooses one statement at a time (for example Canadian Tire's
  // month-by-month list), the Download/View button has no date next to it. Press it once,
  // naming the file after the chosen period.
  async function downloadCurrent(label) {
    const btns = [...document.querySelectorAll('a,button,[role=button],[role=link]')].filter((b) => {
      const t = textOf(b) || b.getAttribute('aria-label') || '';
      return visible(b) && ACTION.test(t) && !AVOID.test(t) && t.length < 60;
    });
    if (!btns.length) return 0;
    const best = btns.find((b) => /download|télécharg|pdf/i.test(textOf(b) || b.getAttribute('aria-label') || '')) || btns[0];
    lastClickText = label; lastClickAt = Date.now();
    best.click();
    await sleep(4000);
    const close = [...document.querySelectorAll('[role=dialog] button,[aria-modal=true] button')].find((b) => /close|fermer|×|done/i.test(textOf(b) || b.getAttribute('aria-label') || ''));
    if (close) { close.click(); await sleep(500); }
    return 1;
  }
  async function afterPick(label) {
    await sleep(3500);
    const n = await grabAll();
    return n || downloadCurrent(label);
  }
  const isPeriod = (t) => YEAR.test(t) || MONTH.test(t) || DATEISH.test(t);

  // Custom drop-downs (not <select>): open, read the month/year options, pick each in turn.
  function customPickers() {
    return [...document.querySelectorAll('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=true],[aria-haspopup=menu]')]
      .filter((el) => visible(el) && el.tagName !== 'SELECT' && !AVOID.test(textOf(el)));
  }
  function openOptions() {
    return [...document.querySelectorAll('[role=option],[role=menuitem],[role=menuitemradio],[role=listbox] li')]
      .filter((o) => visible(o) && isPeriod(textOf(o)));
  }
  async function walkCustom(picker) {
    picker.click(); await sleep(800);
    const labels = openOptions().map(textOf);
    if (!labels.length) { picker.click(); await sleep(300); return 0; }
    // Close the menu again before starting.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    let total = 0;
    for (let i = 0; i < labels.length; i++) {
      await progress(`${i + 1}/${labels.length}`);
      picker.click(); await sleep(800);
      const opt = openOptions().find((o) => textOf(o) === labels[i]);
      if (!opt) continue;
      opt.click();
      total += await afterPick(labels[i]);
    }
    return total;
  }

  async function walkPeriods() {
    let total = 0;
    const selects = [...document.querySelectorAll('select')].filter((s) => visible(s) && [...s.options].filter((o) => isPeriod(o.text)).length >= 2);
    for (const sel of selects) {
      const opts = [...sel.options].filter((o) => isPeriod(o.text));
      for (let i = 0; i < opts.length; i++) {
        await progress(`${i + 1}/${opts.length}`);
        setSelect(sel, opts[i].value);
        total += await afterPick(opts[i].text);
      }
    }
    if (!selects.length) {
      for (const picker of customPickers()) total += await walkCustom(picker);
    }
    if (!total) {
      const yearButtons = [...document.querySelectorAll('button,[role=tab],a')].filter((b) => visible(b) && /^\s*(19|20)\d{2}\s*$/.test(textOf(b)));
      for (const b of yearButtons) {
        b.click();
        total += await afterPick(textOf(b));
      }
      if (!yearButtons.length) total += await grabAll();
    }
    await progress('');
    return total;
  }

  // A map of the page's buttons, links, menus and tables with every digit replaced by #,
  // so an adapter can be written for this bank without seeing any account data.
  async function pageMap() {
    const m = (s) => String(s || '').replace(/\d/g, '#').slice(0, 80);
    const sel = (el) => el.tagName.toLowerCase() + (el.id ? '#' + m(el.id) : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 3).map(m).join('.') : '');
    const path = (el) => { const parts = []; for (let n = el; n && n !== document.body && parts.length < 6; n = n.parentElement) parts.unshift(sel(n)); return parts.join(' > '); };
    const map = {
      url: location.origin + m(location.pathname),
      title: m(document.title),
      frames: [...document.querySelectorAll('iframe')].map((f) => m((f.src || '').split('?')[0])),
      clickables: [...document.querySelectorAll('a,button,[role=button],[role=link],[role=tab],input[type=submit]')].filter(visible).slice(0, 400).map((el) => ({
        path: path(el), text: m(textOf(el)), aria: m(el.getAttribute('aria-label')), href: el.tagName === 'A' ? m((el.getAttribute('href') || '').split('?')[0]) : undefined, candidate: undefined,
      })),
      selects: [...document.querySelectorAll('select')].map((s) => ({ path: path(s), options: [...s.options].slice(0, 40).map((o) => m(o.text)) })),
      tables: [...document.querySelectorAll('table,[role=table],[role=grid]')].map((t) => ({ path: path(t), headers: [...t.querySelectorAll('th,[role=columnheader]')].map((h) => m(textOf(h))), rows: t.querySelectorAll('tr,[role=row]').length })),
      candidates: candidates().map((c) => m(c.label)),
      requests: await chrome.runtime.sendMessage({ kind: 'requests' }),
    };
    const json = JSON.stringify(map, null, 2);
    const dataUrl = 'data:application/json;base64,' + btoa(unescape(encodeURIComponent(json)));
    await chrome.runtime.sendMessage({ kind: 'save', url: dataUrl, ext: 'json', hint: 'page-map', force: true });
    return map.clickables.length;
  }

  window.__plGrabber = {
    run: async (cmd) => {
      if (cmd === 'scan') return candidates().map((c) => c.label);
      if (cmd === 'grab') return grabAll();
      if (cmd === 'walk') return walkPeriods();
      if (cmd === 'map') return pageMap();
      return null;
    },
  };
})();
