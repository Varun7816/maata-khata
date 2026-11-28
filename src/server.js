// Maata Khata server: serves the app and turns what the shopkeeper says into ledger entries.

const path = require('path');
const express = require('express');
const { Store } = require('./store');
const { parse, applyCorrection, matchCustomers } = require('./parser');
const { tokenize, nameKey } = require('./telugu');
const replies = require('./replies');
const sarvam = require('./sarvam');

const PORT = Number(process.env.PORT) || 3000;
const SHOP_NAME = process.env.SHOP_NAME || 'లక్ష్మి స్టోర్స్';
const LLM_THRESHOLD = 0.75; // below this rule confidence, ask the LLM (when a key is set)
const UNUSUAL_FACTOR = 3; // amounts over 3x a customer's usual credit get an extra check

const store = new Store(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const log = (...args) => console.log(new Date().toISOString(), ...args);

// ---------- Understanding ----------

/** Merge an LLM reading into the rule-based result, keeping our own customer matching. */
function mergeLLM(rules, llm) {
  if (!llm || typeof llm !== 'object') return rules;
  const merged = { ...rules, source: 'llm', missing: [] };
  if (['credit', 'payment', 'cash_sale', 'query'].includes(llm.intent)) merged.intent = llm.intent;
  if (llm.intent === 'query' && llm.query) merged.query = llm.query;
  if (typeof llm.amount === 'number' && llm.amount > 0) merged.amount = Math.round(llm.amount);
  if (Array.isArray(llm.items)) merged.items = llm.items.filter((i) => i && i.name);
  if (llm.customer && !rules.customer) {
    const found = matchCustomers(tokenize(llm.customer), store.customers());
    if (found.length === 1) { merged.customer = found[0].customer; merged.newCustomerName = null; }
    else if (found.length > 1) merged.customerOptions = found.map((f) => f.customer);
    else merged.newCustomerName = String(llm.customer).trim();
  }
  if (typeof llm.due_in_days === 'number' && merged.intent === 'credit' && !merged.dueDate) {
    const d = new Date(Date.now() + (5.5 * 3600 + llm.due_in_days * 86400) * 1000);
    merged.dueDate = d.toISOString().slice(0, 10);
  }
  if (!['credit', 'payment', 'cash_sale', 'query'].includes(merged.intent)) merged.missing.push('intent');
  if (merged.intent !== 'query' && merged.amount === null) merged.missing.push('amount');
  if (merged.intent !== 'query' && !merged.customer && !merged.newCustomerName && !(merged.customerOptions || []).length) {
    merged.missing.push('customer');
  }
  merged.confidence = Math.max(rules.confidence, merged.missing.length ? 0.5 : 0.8);
  return merged;
}

async function understandText(text, hint) {
  const rules = parse(text, { customers: store.customers(), forceStock: hint === 'stock' });
  const needsHelp = rules.confidence < LLM_THRESHOLD && !['confirm_yes', 'confirm_no', 'query'].includes(rules.intent);
  if (needsHelp && sarvam.enabled() && rules.transcript) {
    try {
      const llm = await sarvam.extract(text, store.customers().map((c) => c.name));
      return mergeLLM(rules, llm);
    } catch (err) {
      log('LLM fallback failed, using rules:', err.message);
    }
  }
  return rules;
}

/** Re-attach the stored customer so a client cannot send back a modified one. */
function refreshPending(pending) {
  if (!pending) return null;
  const p = { ...pending };
  if (p.customer && p.customer.id) p.customer = store.getCustomer(p.customer.id);
  if (Array.isArray(p.customerOptions)) p.customerOptions = p.customerOptions.map((c) => store.getCustomer(c.id)).filter(Boolean);
  return p;
}

function saveStock(pending) {
  const added = pending.stock.map((i) => store.addStockIn({ ...i, raw: pending.transcript || '' }));
  const products = added.map((a) => store.product(a)).filter(Boolean);
  return { kind: 'stock', stockIns: added, products, reply: replies.stockSavedReply(products) };
}

function saveEntry(pending) {
  if (pending.intent === 'stock_in') return saveStock(pending);
  let customer = pending.walkIn ? store.walkInCustomer() : pending.customer;
  if (!customer) {
    if (!pending.newCustomerName) throw new Error('No customer to save against');
    const existing = store.customers().find((c) => c.key === nameKey(pending.newCustomerName));
    customer = existing || store.addCustomer(pending.newCustomerName);
  }
  const entry = store.addEntry({
    customerId: customer.id,
    intent: pending.intent,
    amount: pending.amount,
    items: pending.items || [],
    dueDate: pending.dueDate || null,
    raw: pending.transcript || '',
    method: pending.method || null,
    confidence: pending.confidence,
    source: pending.source || 'voice',
  });
  const balance = store.balance(customer.id);
  let reply = customer.walkIn
    ? { te: 'నగదు అమ్మకం సేవ్ అయ్యింది.', en: 'Cash sale saved.' }
    : replies.savedReply(entry, customer, balance);
  // Selling something can run it out: say so right away.
  const note = replies.lowStockNote((entry.items || []).filter((i) => i.name).map((i) => store.product(i)));
  if (note) reply = { te: `${reply.te} ${note.te}`, en: `${reply.en} ${note.en}` };
  return {
    entry, customer, balance, reply, stockNote: note,
    receipt: customer.walkIn ? null : receiptFor(entry, customer, balance),
  };
}

/** wa.me link to the customer's number (or a contact picker when no number is saved). */
function whatsappLink(customer, message) {
  const phone = customer.phone ? customer.phone.replace(/^\+/, '').replace(/^(\d{10})$/, '91$1') : '';
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function receiptFor(entry, customer, balance) {
  const message = replies.receiptMessage(entry, customer, balance, SHOP_NAME);
  return { message, whatsapp: whatsappLink(customer, message) };
}

/** Decide what to say and what state the conversation is in. */
async function respond(text, pendingIn, hint = null) {
  const pending = refreshPending(pendingIn);

  if (pending) {
    const fix = applyCorrection(pending, text, { customers: store.customers() });
    if (fix.kind === 'confirm_yes') {
      if (pending.missing && pending.missing.length) return { state: 'needs_info', result: pending, reply: replies.clarifyReply(pending) };
      if ((pending.customerOptions || []).length > 0 && !pending.customer) {
        return { state: 'needs_info', result: pending, reply: replies.clarifyReply(pending) };
      }
      const saved = saveEntry(pending);
      log('saved', pending.intent, pending.amount || '', saved.customer ? saved.customer.name : 'stock');
      return { state: 'saved', ...saved };
    }
    if (fix.kind === 'confirm_no') {
      return { state: 'cancelled', reply: { te: 'సరే, మళ్ళీ చెప్పండి. లేదా మొత్తం మాత్రమే చెప్పండి.', en: 'OK. Say it again, or say just the correct amount.' }, result: pending };
    }
    if (fix.kind === 'corrected') return decide(fix.result);
    // Anything else is a fresh sentence: fall through and treat it as new.
  }

  const result = await understandText(text, hint);
  if (result.intent === 'confirm_yes' || result.intent === 'confirm_no') {
    return { state: 'idle', result, reply: { te: 'ఏమీ సేవ్ చేయడానికి లేదు. చెప్పండి.', en: 'Nothing waiting to save. Go ahead and speak.' } };
  }
  return decide(result);
}

/**
 * No price said ("32 gudlu teeskunnadu")? Use the selling price from stock:
 * 32 eggs x Rs 6.5 = Rs 208. Only when every item has a quantity and a known price.
 */
function priceFromStock(result) {
  if (!['credit', 'cash_sale'].includes(result.intent) || result.amount !== null) return;
  const items = (result.items || []).filter((i) => i.name);
  if (!items.length || items.some((i) => !i.qty)) return;
  const priced = items.map((i) => ({ i, p: store.product(i) }));
  if (priced.some(({ p }) => !p || !p.sell)) return;
  for (const { i, p } of priced) i.price = Math.round(i.qty * p.sell * 100) / 100;
  result.amount = Math.round(items.reduce((s, i) => s + i.price, 0));
  result.pricedFromStock = priced.map(({ i, p }) => ({ name: i.name, en: i.en, qty: i.qty, sell: p.sell }));
  result.missing = result.missing.filter((m) => m !== 'amount');
}

function decide(result) {
  if (result.intent === 'query') return answerQuery(result);
  priceFromStock(result);
  if (result.intent === 'stock_in') {
    if (result.missing.length) return { state: 'needs_info', result, reply: replies.clarifyReply(result) };
    return { state: 'confirm', result, reply: replies.stockConfirmReply(result) };
  }
  const choosing = !result.customer && (result.customerOptions || []).length > 0;
  if (result.missing.length || choosing) {
    const reply = replies.clarifyReply(result);
    // One-tap answers for the credit-or-paid question.
    const onlyPayType = !choosing && result.missing.length === 1 && result.missing[0] === 'paytype';
    const choices = onlyPayType ? ['అప్పు', 'నగదు ఇచ్చాడు', 'UPI లో ఇచ్చాడు'] : [];
    return { state: 'needs_info', result, reply, choices };
  }
  let unusualAmount = false;
  if (result.customer && result.intent === 'credit') {
    const typical = store.typicalCredit(result.customer.id);
    unusualAmount = Boolean(typical && result.amount > typical * UNUSUAL_FACTOR);
  }
  // Low confidence is never saved silently: the read-back below always waits for "sare".
  return { state: 'confirm', result, unusualAmount, reply: replies.confirmReply(result, { unusualAmount }) };
}

function answerQuery(result) {
  switch (result.query) {
    case 'customer_balance': {
      const customer = result.customer || (result.customerOptions || [])[0];
      if (!customer) return { state: 'needs_info', result, reply: replies.clarifyReply(result) };
      const balance = store.balance(customer.id);
      return { state: 'answer', result, reply: replies.balanceReply(customer, balance), data: { customer, balance, entries: store.entriesFor(customer.id).slice(0, 5) } };
    }
    case 'stock_item': {
      const product = store.product(result.stockItem);
      return { state: 'answer', result, reply: replies.stockItemReply(product, result.stockItem), data: { product } };
    }
    case 'stock_out': {
      const report = store.inventory();
      return { state: 'answer', result, reply: replies.stockOutReply(report), data: { stockList: [...report.out, ...report.low] } };
    }
    case 'top_items': {
      const report = store.inventory();
      return { state: 'answer', result, reply: replies.topItemsReply(report), data: { stockList: report.topSellers } };
    }
    case 'top_debtors': {
      const list = store.topDebtors(5);
      return { state: 'answer', result, reply: replies.topReply(list), data: { list } };
    }
    default: {
      const totals = store.dayTotals();
      return { state: 'answer', result, reply: replies.todayReply(totals, result.query), data: { totals } };
    }
  }
}

// ---------- API ----------

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log('error', req.method, req.path, err.message);
  res.status(err.status || 500).json({ error: err.message });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, shopName: SHOP_NAME, sarvam: sarvam.enabled(), keyMessage: sarvam.enabled() ? null : 'Sarvam key not set: using browser speech and built-in Telugu parser' });
});

// Text in (from browser speech recognition or the type-instead box).
app.post('/api/understand', wrap(async (req, res) => {
  const text = String((req.body && req.body.text) || '').slice(0, 500);
  res.json(await respond(text, req.body && req.body.pending, req.body && req.body.hint));
}));

// Audio in (hold-to-talk recording), transcribed by Sarvam.
app.post('/api/voice', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '8mb' }), wrap(async (req, res) => {
  if (!sarvam.enabled()) return res.status(501).json({ error: 'key not set', message: 'Set SARVAM_API_KEY to use server speech recognition.' });
  if (!req.body || req.body.length < 2000) {
    return res.json({ state: 'needs_info', transcript: '', reply: replies.clarifyReply({ missing: ['speech'] }) });
  }
  let pending = null;
  try { pending = req.get('x-pending') ? JSON.parse(decodeURIComponent(req.get('x-pending'))) : null; } catch { pending = null; }
  const transcript = await sarvam.transcribe(req.body, req.get('content-type') || 'audio/webm');
  log('heard:', transcript);
  if (!transcript) return res.json({ state: 'needs_info', transcript, result: pending, reply: replies.clarifyReply({ missing: ['speech'] }) });
  res.json({ transcript, ...(await respond(transcript, pending, req.get('x-hint') || null)) });
}));

app.post('/api/tts', wrap(async (req, res) => {
  if (!sarvam.enabled()) return res.status(501).json({ error: 'key not set' });
  const audio = await sarvam.speak(String(req.body.text || ''));
  res.json({ audio });
}));

// Tap-to-save and the manual fallback (customer buttons + keypad).
app.post('/api/entries', wrap(async (req, res) => {
  const b = req.body || {};
  let pending = refreshPending(b.pending);
  if (!pending) {
    const customer = b.customerId ? store.getCustomer(b.customerId) : null;
    pending = {
      intent: b.intent, amount: Number(b.amount), customer, newCustomerName: customer ? null : b.newCustomerName,
      dueDate: b.dueDate || null, items: [], transcript: b.note || '(typed)', source: 'manual', confidence: 1, method: b.method || 'cash',
    };
  }
  if (b.customerId && !pending.customer) pending.customer = store.getCustomer(b.customerId);
  const saved = saveEntry(pending);
  res.json({ state: 'saved', ...saved });
}));

// The shopkeeper's recording for an entry ("voice receipt").
app.post('/api/entries/:id/audio', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '5mb' }), wrap(async (req, res) => {
  if (!req.body || !req.body.length) return res.status(400).json({ error: 'no audio' });
  const entry = store.saveAudio(req.params.id, req.body, req.get('content-type') || 'audio/webm');
  if (!entry) return res.status(404).json({ error: 'entry not found' });
  res.json({ ok: true, audio: entry.audio });
}));

app.get('/api/entries/:id/audio', (req, res) => {
  const file = store.audioPath(req.params.id);
  if (!file) return res.status(404).json({ error: 'no recording' });
  res.sendFile(file);
});

app.get('/api/entries/:id/receipt', (req, res) => {
  const entry = store.getEntry(req.params.id);
  if (!entry) return res.status(404).json({ error: 'not found' });
  const customer = store.getCustomer(entry.customerId);
  res.json(receiptFor(entry, customer, store.balance(customer.id)));
});

app.delete('/api/entries/:id', wrap(async (req, res) => {
  res.json({ deleted: store.deleteEntry(req.params.id) });
}));

app.get('/api/stock', (req, res) => res.json(store.inventory()));

app.delete('/api/stock/:id', wrap(async (req, res) => {
  res.json({ deleted: store.deleteStockIn(req.params.id) });
}));

app.get('/api/summary', (req, res) => {
  res.json({ shopName: SHOP_NAME, totals: store.dayTotals(), recent: store.recentEntries(5) });
});

app.get('/api/customers', (req, res) => res.json({ customers: store.customersWithBalance() }));

app.get('/api/customers/:id', (req, res) => {
  const c = store.getCustomer(req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const entries = store.entriesFor(c.id);
  const statement = replies.statementMessage(c, entries, SHOP_NAME);
  res.json({ customer: c, balance: store.balance(c.id), entries, statement: { message: statement, whatsapp: whatsappLink(c, statement) } });
});

app.patch('/api/customers/:id', (req, res) => {
  const c = store.updateCustomer(req.params.id, req.body || {});
  if (!c) return res.status(404).json({ error: 'not found' });
  res.json({ customer: c });
});

app.get('/api/reminders', (req, res) => {
  const list = store.overdue().map((c) => {
    const message = replies.reminderMessage(c, SHOP_NAME);
    return { ...c, message, whatsapp: whatsappLink(c, message) };
  });
  res.json({ reminders: list });
});

app.get('/api/export.csv', (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="maata-khata.csv"');
  res.send(`﻿${store.toCSV()}`); // BOM so Excel shows Telugu correctly
});

if (require.main === module) {
  app.listen(PORT, () => {
    log(`Maata Khata running on http://localhost:${PORT} (Sarvam ${sarvam.enabled() ? 'enabled' : 'key not set, browser speech mode'})`);
  });
}

module.exports = { app, respond, store };
