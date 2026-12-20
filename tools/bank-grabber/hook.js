// Runs in the bank page itself (MAIN world). Banks often build a statement PDF in memory
// (a Blob) and show it with URL.createObjectURL. We pass a copy of each PDF/CSV blob to
// content.js, which hands it to the extension to save. Nothing is sent anywhere else.
(() => {
  if (window.__plGrabberHooked) return;
  window.__plGrabberHooked = true;
  const original = URL.createObjectURL;
  const WANTED = /pdf|csv|octet-stream|excel|spreadsheet|ofx|qfx/i;
  URL.createObjectURL = function (obj) {
    try {
      if (obj instanceof Blob && obj.size > 200 && WANTED.test(obj.type || '')) {
        window.postMessage({ __plGrabber: 'blob', blob: obj, type: obj.type }, '*');
      }
    } catch (_) { /* never break the bank's page */ }
    return original.apply(this, arguments);
  };
})();
