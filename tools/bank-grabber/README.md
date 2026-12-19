# PocketLens Bank Grabber (Chrome extension)

Downloads your statements and exports from **Scotiabank, PC Financial and Canadian Tire (Triangle)** while you are logged in, so you don't have to click through years of statements one by one. Wealthsimple isn't included because its own custom statement CSV already covers it.

## Privacy

- Runs only in your own Chrome. No server, no analytics, no network calls of its own.
- Never sees or stores your password. You log in yourself, 2FA included.
- Only runs on the bank sites listed in `manifest.json`.
- Files are saved to `Downloads/PocketLens/<bank>/`.
- The "page map" replaces every digit with `#` and contains no amounts, names or account numbers.

## Install (once)

1. Download this folder (`tools/bank-grabber`) to your computer.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode** (top right) and click **Load unpacked**.
3. Pick the `bank-grabber` folder, then pin the extension.

## Use

1. Log in to your bank and open its **statements / eStatements** page.
2. Click the extension icon and press **Download every statement (all years)**. It goes through the year or month picker (a normal drop-down or a custom one), picks each period in turn and presses that period's View/Download button. Every PDF is saved. This also handles month-by-month sites like Canadian Tire. Keep the tab open; the icon badge shows progress.
3. With **Auto-save** on, every statement or export you open yourself is saved as well.
4. Use **Preview what it will download** to check what it found first.

If a bank page finds nothing or misses statements, press **Save page map** on that page and send the `page-map` JSON file to Claude. Claude uses it to tune that bank without seeing any of your data.

## Redact statements before sharing

Click the icon and choose **Redact statements to send Claude**. A local page opens.

1. List your name, street, city and any other words to remove.
2. Choose the `Downloads/PocketLens` folder, or pick files. PDF, CSV and TXT are supported.
3. Check the preview, then press **Save redacted files**. You get one text file per bank in `Downloads/PocketLens/redacted/`.

It removes address blocks (postal code, street, PO box and the name line above them), card, account, transit and reference numbers (any number with 5 or more digits that isn't an amount or a date), SIN, phone numbers, emails and your listed words. Dates, merchants, amounts, balances, years and "ending in 1234" stay. The PDFs are read with Mozilla pdf.js, which is bundled in `lib/` under the Apache-2.0 license. Nothing is uploaded.

Tests: `node tools/bank-grabber/test/redact-core.test.mjs`

## How it works

| Way a bank delivers a statement | What the extension does |
|---|---|
| Opens a PDF URL in a tab or frame | Downloads the same URL with your session (`background.js`, webRequest) |
| Builds the PDF in the page (Blob URL) | Copies the blob when it's created (`hook.js` → `content.js`) |
| Direct "Download PDF" link | Downloads the link |

Duplicates are skipped by content hash. To start over, press **Forget saved-file history**.

## Limits

- The statement detection is generic (date-labelled "View / Download / Statement" buttons and year menus). It has only been tested on mock pages so far, not on the real bank sites, which need your login. Page maps let us add per-bank adapters.
- A file the bank downloads on its own (for example a CSV export) can be saved twice: once by the bank in Downloads and once in `Downloads/PocketLens/`.
- Redaction is pattern-based, so always check the preview before sharing.
- Turning the redacted text into PocketLens CSV rows (transactions + month-end balances) is the next step, the statement parser.
