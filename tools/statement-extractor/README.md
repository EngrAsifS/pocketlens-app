# PocketLens statement extractor (Windows, runs on your PC)

Turns years of statement PDFs from any bank into CSVs that PocketLens can import. It reads the PDFs, removes your personal details, and has a **local** model read the transactions and balances. It then checks that every statement adds up. Nothing goes to the internet: the only connection is to your own model server on `localhost`.

## You need

1. **Python 3.10+**: run `winget install Python.Python.3.12`, or install it from python.org.
2. **A local model server** with its API turned on. Either one works:
   - **LM Studio** (easiest on AMD Radeon, uses Vulkan): download a model, then Developer tab → Start server (port 1234).
   - **Ollama** (port 11434): `ollama pull qwen3.5:9b`. On AMD, if `ollama ps` doesn't show 100% GPU, set the `OLLAMA_VULKAN=1` environment variable for the Ollama service and restart it.
   The program finds either server by itself. Hermes Agent can keep using the same server.
3. **A model.** `qwen3.5:9b` (about 7.6 GB) fits a 12 GB card fully. `gemma4:12b` is the other good fit. Larger models (`gemma4:26b`, `qwen3.6:27b`, about 19 GB) spill into system RAM and run much slower. Only try them if many statements come back "does not add up".

## Run

Double-click `run.bat`. The first time, it sets itself up and opens `words.txt`: put your name (each spelling), street, city and employer there, one per line. Then drag your statements folder (for example `Downloads\PocketLens`) into the window and press Enter.

Or from a terminal:

```
python extract.py "C:\Users\you\Downloads\PocketLens" --words words.txt --model qwen3.5:9b
```

Each PDF takes a few seconds to a minute, depending on the model. Results are cached in `extracted\.cache`, so running it again only reads new statements.

## What you get (in `<folder>\extracted`)

| File | Use |
|---|---|
| `accounts\<Bank Account 1234>.csv` | One per account. In PocketLens go to Import CSV, pick the account, choose "Negative = money out", and import. Only history older than what the account already has is added. |
| `all-transactions.csv` | Every account in the PocketLens export format (Date, Merchant, Category, Amount, Account, Notes), ready for PocketLens Ask |
| `balances.csv` | Opening and closing balance for every statement, plus whether its transactions add up. This gives you month-end balances, investments included. |
| `review.txt` | Statements that don't add up, or that couldn't be read. Open those PDFs and check them. |

## Privacy

- The text sent to the model has addresses, card, account and transit numbers, SIN, phone numbers, emails and your `words.txt` entries removed. It uses the same rules as the browser extension's redaction page.
- The last 4 digits of a card or account are kept, only in the account name, so accounts stay apart.
- Scanned (image-only) PDFs have no text and are listed in `review.txt`.

## Checks

"Adds up" means: opening balance plus the transactions equals the closing balance. For credit cards and loans the amount owed goes up when money goes out. Two identical purchases on one statement are both kept. A transaction that appears on two overlapping statements is kept once. Month/day dates get their year from the statement period, so December purchases on a January statement land in the right year.
