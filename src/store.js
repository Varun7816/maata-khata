// Ledger storage: one JSON file on disk (a Docker volume in production).
// Small enough for a single shop, readable by hand, and needs no database server.

const fs = require('fs');
const path = require('path');
const { nameKey, transliterate } = require('./telugu');
const { istDate } = require('./parser');

const SEED_CUSTOMERS = [
  { name: 'రమేష్', phone: '' },
  { name: 'సురేష్', phone: '' },
  { name: 'లక్ష్మి', phone: '' },
  { name: 'వెంకట్', phone: '' },
  { name: 'పద్మ', phone: '' },
];

class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'ledger.json');
    this.audioDir = path.join(dataDir, 'audio');
    fs.mkdirSync(this.audioDir, { recursive: true });
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } else {
      this.data = { nextId: 1, customers: [], entries: [] };
      this.seed();
    }
  }

  seed() {
    const now = new Date();
    const ids = SEED_CUSTOMERS.map((c) => this.addCustomer(c.name, c.phone).id);
    const days = (n) => new Date(now.getTime() - n * 86400000).toISOString();
    // A little history so balances, reminders and "top debtors" have something to show.
    this.addEntry({ customerId: ids[0], intent: 'credit', amount: 220, items: [{ name: 'బియ్యం', en: 'rice', qty: 2, unit: 'కిలో', price: null }, { name: 'నూనె', en: 'oil', qty: 1, unit: 'లీటర్', price: null }], dueDate: istDate(now, -3), raw: 'seed', createdAt: days(6) });
    this.addEntry({ customerId: ids[0], intent: 'payment', amount: 100, raw: 'seed', createdAt: days(4) });
    this.addEntry({ customerId: ids[1], intent: 'credit', amount: 450, items: [{ name: 'కందిపప్పు', en: 'toor dal', qty: 2, unit: 'కిలో', price: null }, { name: 'చక్కెర', en: 'sugar', qty: 1, unit: 'కిలో', price: null }, { name: 'సబ్బు', en: 'soap', qty: 3, unit: '', price: null }], dueDate: istDate(now, -1), raw: 'seed', createdAt: days(5) });
    this.addEntry({ customerId: ids[2], intent: 'credit', amount: 80, items: [{ name: 'పాలు', en: 'milk', qty: 2, unit: 'ప్యాకెట్', price: null }], dueDate: istDate(now, 5), raw: 'seed', createdAt: days(2) });
    this.addEntry({ customerId: ids[4], intent: 'credit', amount: 300, raw: 'seed', createdAt: days(9) });
    this.addEntry({ customerId: ids[4], intent: 'payment', amount: 300, raw: 'seed', createdAt: days(3) });
    this.save();
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file); // atomic: a crash never leaves half a ledger
  }

  id() { return this.data.nextId++; }

  addCustomer(name, phone = '') {
    const clean = String(name).trim();
    const customer = {
      id: this.id(),
      name: clean,
      latin: transliterate(clean),
      key: nameKey(clean),
      phone: String(phone || '').replace(/[^\d+]/g, ''),
      createdAt: new Date().toISOString(),
    };
    this.data.customers.push(customer);
    this.save();
    return customer;
  }

  updateCustomer(id, patch) {
    const c = this.getCustomer(id);
    if (!c) return null;
    if (patch.phone !== undefined) c.phone = String(patch.phone).replace(/[^\d+]/g, '');
    if (patch.name) { c.name = patch.name.trim(); c.latin = transliterate(c.name); c.key = nameKey(c.name); }
    this.save();
    return c;
  }

  getCustomer(id) { return this.data.customers.find((c) => c.id === Number(id)) || null; }

  customers() { return this.data.customers; }

  addEntry({ customerId, intent, amount, items = [], dueDate = null, raw = '', confidence = null, source = 'voice', createdAt }) {
    if (!['credit', 'payment', 'cash_sale'].includes(intent)) throw new Error(`Unknown entry type: ${intent}`);
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) throw new Error('Amount must be a positive number');
    if (!this.getCustomer(customerId)) throw new Error('Customer not found');
    const entry = {
      id: this.id(),
      customerId: Number(customerId),
      intent,
      amount: value,
      items,
      dueDate,
      raw, // exact words heard, kept so any entry can be checked later
      confidence,
      source,
      createdAt: createdAt || new Date().toISOString(),
    };
    this.data.entries.push(entry);
    this.save();
    return entry;
  }

  getEntry(id) { return this.data.entries.find((e) => e.id === Number(id)) || null; }

  /** Keep the shopkeeper's own recording with the entry: proof if a customer disputes it. */
  saveAudio(entryId, buffer, mimeType) {
    const entry = this.getEntry(entryId);
    if (!entry) return null;
    const ext = /mp4|m4a|aac/.test(mimeType) ? 'm4a' : /ogg/.test(mimeType) ? 'ogg' : 'webm';
    const file = `${entry.id}.${ext}`;
    fs.writeFileSync(path.join(this.audioDir, file), buffer);
    entry.audio = file;
    this.save();
    return entry;
  }

  audioPath(entryId) {
    const entry = this.getEntry(entryId);
    if (!entry || !entry.audio) return null;
    const full = path.join(this.audioDir, path.basename(entry.audio));
    return fs.existsSync(full) ? full : null;
  }

  deleteEntry(id) {
    const audio = this.audioPath(id);
    if (audio) fs.rmSync(audio, { force: true });
    const before = this.data.entries.length;
    this.data.entries = this.data.entries.filter((e) => e.id !== Number(id));
    this.save();
    return this.data.entries.length < before;
  }

  entriesFor(customerId) {
    return this.data.entries
      .filter((e) => e.customerId === Number(customerId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Amount the customer still owes: credit given minus payments received. */
  balance(customerId) {
    return this.entriesFor(customerId).reduce((sum, e) => {
      if (e.intent === 'credit') return sum + e.amount;
      if (e.intent === 'payment') return sum - e.amount;
      return sum;
    }, 0);
  }

  /** Average credit for this customer, used to flag amounts that look misheard. */
  typicalCredit(customerId) {
    const credits = this.entriesFor(customerId).filter((e) => e.intent === 'credit');
    if (!credits.length) return null;
    return credits.reduce((s, e) => s + e.amount, 0) / credits.length;
  }

  customersWithBalance() {
    return this.data.customers
      .map((c) => ({ ...c, balance: this.balance(c.id), lastEntry: this.entriesFor(c.id)[0] || null }))
      .sort((a, b) => b.balance - a.balance);
  }

  topDebtors(n = 5) {
    return this.customersWithBalance().filter((c) => c.balance > 0).slice(0, n);
  }

  /** Totals for one IST day. */
  dayTotals(day = istDate()) {
    const todays = this.data.entries.filter((e) => istDate(new Date(e.createdAt)) === day);
    const sum = (type) => todays.filter((e) => e.intent === type).reduce((s, e) => s + e.amount, 0);
    return { day, credit: sum('credit'), received: sum('payment'), cashSales: sum('cash_sale'), count: todays.length };
  }

  recentEntries(n = 5) {
    return [...this.data.entries]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, n)
      .map((e) => ({ ...e, customer: this.getCustomer(e.customerId) }));
  }

  /** Customers who still owe money and have a credit whose due date has passed. */
  overdue(today = istDate()) {
    return this.customersWithBalance()
      .filter((c) => c.balance > 0)
      .map((c) => {
        const dueCredits = this.entriesFor(c.id).filter((e) => e.intent === 'credit' && e.dueDate && e.dueDate < today);
        if (!dueCredits.length) return null;
        const oldest = dueCredits.map((e) => e.dueDate).sort()[0];
        const daysLate = Math.round((Date.parse(today) - Date.parse(oldest)) / 86400000);
        return { ...c, oldestDue: oldest, daysLate };
      })
      .filter(Boolean);
  }

  toCSV() {
    const rows = [['date', 'customer', 'type', 'amount', 'due_date', 'heard']];
    for (const e of [...this.data.entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const c = this.getCustomer(e.customerId);
      rows.push([e.createdAt, c ? c.name : '', e.intent, e.amount, e.dueDate || '', e.raw]);
    }
    return rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  }
}

module.exports = { Store };
