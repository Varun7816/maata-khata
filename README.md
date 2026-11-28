# మాట ఖాతా · Maata Khata

**A Telugu voice ledger for kirana shop credit (appu).** The shopkeeper holds one button and says what happened, the way they would tell a family member:

> "రమేష్ రెండు కిలోల బియ్యం తీసుకున్నాడు, 120 రూపాయలు, రేపు ఇస్తాడు"
> (Ramesh took 2 kg rice, ₹120, will pay tomorrow)

The app reads it back in Telugu ("రమేష్ కి 120 రూపాయలు అప్పు, రేపటికి. సరేనా?"), and saves it when the owner says **"సరే"**. No typing, no English menus.

Built for *India Runs on Voice* (Scaler × Wispr), theme: **Livelihoods and small business**.

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**. It starts with **no keys and no `.env` file**.

- **No key (default):** speech recognition comes from the browser (Chrome supports Telugu, `te-IN`) and a built-in Telugu parser understands the sentence. You can also type a sentence in the box under the mic.
- **With a Sarvam AI key:** copy `.env.example` to `.env` and set `SARVAM_API_KEY`. The app then records audio and uses Sarvam for Telugu speech-to-text, the `sarvam-105b` LLM for sentences the rules can't pin down, and Bulbul for spoken Telugu replies.

Without Docker: `npm install && npm start` (Node 20+).

## Try these sentences

| Say (or type) | What happens |
|---|---|
| `Ramesh rendu kilolu biyyam teeskunnadu, 120 rupayalu, repu istadu` | Credit ₹120 to Ramesh, due tomorrow, then "sare" to save |
| `రమేష్ వంద రూపాయలు UPI లో ఇచ్చాడు` | Payment ₹100 from Ramesh |
| `Ramesh entha baaki unnadu?` | Speaks Ramesh's balance and shows his last entries |
| `ivvala entha appu icchanu` | Credit given today |
| `evaru ekkuva baaki unnaru` | Top 5 customers by amount owed |
| `Ravi appu teeskunnadu`, then `nooru iravai rupayalu` | Asks only for the missing amount, then a new-customer confirmation |
| `Suresh biyyam 120 nune 150 appu` | Two items with their own prices, total ₹270 |
| `Suresh 2000 appu` | Flags the amount as unusually high for Suresh before saving |

## The voice flow

1. **Hold** the mic (or Space on a laptop) and speak. Recording stops on release, after 1.5 s of silence, or at 15 s.
2. **Understand:** a rule-based Telugu parser runs first (fast, free, offline-friendly). It handles Telugu script, romanised Telugu, English and Hindi words, spoken numbers (`నూట ఇరవై`, `one twenty`, `rendu vandala yabhai`) and relative dates (`repu`, `ellundi`, `vacche vaaram`). If its confidence is below 0.75 and a key is set, the LLM reads the sentence instead.
3. **Read back** the entry on a large card and out loud in Telugu.
4. **Confirm** with "sare"/"avunu", or tap ✓. Say "kaadu" or just the right amount ("150 rupayalu") to correct it.

## When things go wrong

- **Empty or noisy audio:** "సరిగ్గా వినపడలేదు, మళ్ళీ చెప్పండి." Nothing is saved. Mic noise suppression is on.
- **Name spelled or accented differently:** "Ramesh", "Rameshu garu", "రమేష్కి" all match the same customer through phonetic keys and fuzzy matching. Two close matches mean the app asks "Ramesh Kumar ఆ, Ramesh Reddy ఆ?".
- **Missing piece:** the app asks only for that piece ("ఎంత రూపాయలు?" / "ఎవరికి?").
- **Unusual amount:** more than 3× the customer's usual credit gets an extra spoken check.
- **Never silent:** every entry is read back and waits for a yes. The exact words heard are stored with each entry.
- **Two misunderstandings in a row:** large customer buttons and a number keypad appear, so the sale is never lost.
- **No API key, or the API is down:** the app falls back to browser speech and the built-in parser.

## When a customer says "I never took that"

Credit disputes are the biggest risk of selling on appu, so every entry carries proof:

- **What was taken:** items are picked out of the sentence, with quantities and per-item prices. For example, "rendu kilo biyyam, oka litre nune, rendu sabbulu, mottam 270" becomes three items and ₹270. About 35 common kirana items are recognised in Telugu, romanised Telugu, English and Hindi.
- **Voice receipt:** the shopkeeper's own recording is saved with the entry, and anyone can play it back (▶ వినండి) next to that line in the ledger.
- **WhatsApp receipt, the same day:** after saving, one tap sends the customer an itemised message with the date, time and new balance. It ends with "తప్పు ఉంటే ఈరోజే చెప్పండి" ("if anything is wrong, tell us today"), so mistakes surface while everyone still remembers.
- **Full statement:** the customer page sends their whole khata, with every entry, the items and a running balance.

Nothing is ever sent automatically. WhatsApp opens with the message ready, and the shopkeeper taps send.

## Other screens

- **Customers:** sorted by amount owed, full history, phone number editing.
- **Reminders:** overdue customers with a WhatsApp button that opens a polite Telugu message. Nothing is ever sent automatically.
- **Export:** CSV with a BOM so Excel shows Telugu correctly.

## Code map

```
src/telugu.js    Telugu→Latin transliteration, phonetic keys, spoken numbers, fuzzy names
src/parser.js    intent, customer, amount, items, due date, questions, corrections
src/server.js    Express API and the conversation state machine
src/store.js     JSON-file ledger (Docker volume), balances, overdue, CSV
src/sarvam.js    optional Sarvam STT, LLM and TTS calls
src/replies.js   what the app says back (Telugu + English)
public/          mobile web app (tap-to-talk, read-back, confirm, voice receipts)
public/fonts/    Ramabhadra + Noto Sans Telugu (SIL Open Font License), bundled for offline use
test/            node --test parser tests  (npm test)
```

Data is stored in `/app/data/ledger.json` inside the `ledger` Docker volume and is seeded with 5 sample customers.
