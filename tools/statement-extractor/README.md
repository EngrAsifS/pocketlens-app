# PocketLens statement extractor (Windows, local AI)

Point it at your statements folder, however it's organized. Files can be badly named, CSV or PDF, from many banks, with several accounts per bank. For each file, the **local** model in LM Studio works out:

- which bank, account type and account (by the last 4 digits) the file belongs to, and whether it's a statement at all
- for PDFs: the statement period, the opening and closing balance of every account in it (combined chequing + savings statements are split), and every transaction
- for CSVs: which column is the date, description, amount (or debit/credit), balance and account, and which way the signs go

The program then checks each statement adds up, removes duplicates where files overlap, groups everything into accounts and writes CSVs for PocketLens. Nothing leaves your PC: the only connection is to LM Studio on `localhost`.

## Setup (once)

1. **Python 3.10+**: `winget install Python.Python.3.12`.
2. **LM Studio**: download `qwen3.5-9b` (or `gemma-4-12b`) and load it. In the load settings, set **Context Length to 16384**, because a statement page plus the instructions doesn't fit the small default. Then go to the **Developer** tab and switch the server on (port 1234). On AMD Radeon, LM Studio uses Vulkan out of the box.
   Ollama works too. The program finds it on port 11434 if LM Studio isn't running.

## Run

Double-click `run.bat` and drag your statements folder into the window. Or from a terminal:

```
python extract.py "C:\Users\you\Downloads\All Banks Statements" --model qwen3.5-9b
```

Each PDF page takes a few seconds to a minute. Results are cached per file in `_pocketlens\.cache`, so a rerun only reads new or changed files.

## Speed

The model writes out every transaction, so a busy statement page takes tens of seconds even on a good GPU. Years of statements can take hours, so leave it running. It's safe to stop at any time: finished files are kept, and the next run picks up where it stopped. Each line shows the seconds and tokens/s for that file. The three things that matter most:

1. **Thinking off.** Qwen 3.5 can "think" before answering, which writes thousands of extra words per page. The program asks for thinking off, but LM Studio may ignore that. If you see the WARNING line, turn thinking off for the model in LM Studio's model settings. If your version has no such switch, load a model without thinking (for example Gemma 4 12B).
2. **All of the model on the GPU.** In the model's load settings, drag **GPU Offload** to the maximum. Under about 20 tokens/s usually means part of the model is running on the CPU.
3. **Context Length 16384.** Bigger is slower and uses more VRAM. Smaller cuts pages off.

## Output (in `<your folder>\_pocketlens`)

| File | What to do with it |
|---|---|
| `account-map.csv` | The accounts it found, one row per bank, type and last-4. **Edit it** to rename accounts ("Name in PocketLens"), merge two rows by giving them the same name, or drop one (`Include` = `no`). Then run again. It's instant, and your edits are kept. |
| `accounts\<account>.csv` | One per account. In PocketLens go to Import CSV, pick or create the account, choose "Negative = money out", and import. Only history older than what the account already has is added. |
| `all-transactions.csv` | All accounts in the PocketLens export format (Date, Merchant, Category, Amount, Account, Notes), for PocketLens Ask |
| `balances.csv` | Opening and closing balance per statement, plus month-end balances from CSV balance columns. "Adds up" shows whether the transactions match the balances. |
| `review.txt` | Everything to check. **DUPLICATE FILE** means an exact copy (ignored). **DUPLICATE STATEMENT** means the same account and period in two files. **DUPLICATE TRANSACTIONS** means a count of transactions that appeared in two files and were kept once. **MISSING STATEMENT** means a gap between one statement's end and the next one's start. **MISSING MONTHS** means months with no statement and no transactions. It also lists statements that don't add up and files that were skipped (not statements, unreadable, scanned images). |
| `coverage.csv` | Every account, month by month: transaction count, whether a statement covers it, which files, and a flag on missing months |
| `duplicates-removed.csv` | Each dropped duplicate transaction and the one that was kept, with both file names |

## Privacy

- The text given to the model has addresses removed by their shape (postal code, street, PO box, plus the name lines above them), so old and new addresses are both caught without a list. Account and card numbers are cut down to their last 4 digits. SIN, phone numbers and emails are removed too.
- Names printed elsewhere, such as a cardholder column in a CSV, are seen only by your local model. Output descriptions have account and card numbers masked.

## How the checks work

- "Adds up": opening balance + transactions = closing balance. For credit cards, loans and lines of credit, the amount owed goes up when money goes out.
- Duplicates: the same amount within 3 days, in two different files of the same account (for example a statement and a CSV export), is kept once, and the statement's wording wins. Identical purchases inside one file are all kept.
- Statements that print only month and day get the year from the statement period, so December purchases on a January statement land in the right year.
- A file with no account number (many CSV exports) joins the one account of the same bank and type that has a number. If there are several, it gets its own row in `account-map.csv` for you to merge.
