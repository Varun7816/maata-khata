// Rule-based understanding of one spoken ledger sentence.
// It runs on every request (fast, free, works offline). When it is unsure and a
// Sarvam key is set, server.js asks the LLM instead and checks its answer here too.

const { tokenize, findNumbers, norm, nameKey, similarNames } = require('./telugu');

// Keyword lists are written as people say them and normalised once.
const words = (...list) => new Set(list.map(norm));

const CURRENCY = words('rupayalu', 'rupaayalu', 'rupaay', 'rupaya', 'rupayi', 'rupees', 'rupee', 'rs', 'rupiya',
  'rupaiya', 'rupaye', 'రూపాయలు', 'రూపాయి', 'రూపాయల', 'రూ', '₹', 'bucks');
const QTY_UNITS = words('kilo', 'kilolu', 'kilola', 'kg', 'kgs', 'kejee', 'litre', 'liter', 'litru', 'litrlu', 'packet',
  'packetlu', 'paket', 'dozen', 'dajanu', 'bag', 'sanchi', 'కిలో', 'కిలోలు', 'కిలోల', 'లీటర్', 'లీటరు', 'ప్యాకెట్',
  'ప్యాకెట్లు', 'డజను', 'సంచి', 'గ్రాములు', 'grams', 'gram');
const CREDIT_WORDS = words('appu', 'అప్పు', 'udhaar', 'udhar', 'ఉద్దెర', 'uddera', 'credit', 'khata', 'ఖాతా', 'baaki', 'బాకీ');
const QUESTION_WORDS = words('entha', 'ఎంత', 'enti', 'how', 'kitna', 'cheppu', 'చెప్పు', 'evaru', 'ఎవరు', 'who', 'evari');
const TODAY_WORDS = words('ivvala', 'ఇవాళ', 'ఈరోజు', 'eeroju', 'today', 'aaj', 'ఇవ్వాళ');
const TOP_WORDS = words('ekkuva', 'ఎక్కువ', 'evaru', 'ఎవరు', 'who', 'top', 'most');
const RECEIVED_WORDS = words('vachindi', 'వచ్చింది', 'vachinayi', 'వచ్చాయి', 'vachaayi', 'received', 'jama', 'జమ', 'collection');
const SOLD_WORDS = words('ammanu', 'అమ్మాను', 'ammakam', 'అమ్మకం', 'sales', 'sold', 'bikri');
const YES_WORDS = words('sare', 'సరే', 'avunu', 'అవును', 'ok', 'okay', 'yes', 'haa', 'హా', 'save', 'cheyyi', 'correct', 'కరెక్ట్', 'హాఁ', 'ha', 'sari', 'saree');
const NO_WORDS = words('kaadu', 'కాదు', 'vaddu', 'వద్దు', 'no', 'cancel', 'tappu', 'తప్పు', 'wrong', 'nahi', 'kadu');
const NAME_STOP = words('garu', 'గారు', 'ki', 'ku', 'ne', 'ni', 'lo', 'ఒక', 'oka', 'mariyu', 'and', 'inka', 'కి', 'కు',
  'upi', 'cash', 'క్యాష్', 'phonepe', 'gpay', 'paytm', 'nundi', 'నుంచి', 'tho', 'ga', 'aa', 'ee', 'ఈ', 'ఆ',
  'repu', 'రేపు', 'ellundi', 'ఎల్లుండి', 'malli', 'మళ్ళీ', 'amount', 'naaku', 'naa', 'customer', 'kottha', 'కొత్త');

// Verb stems, matched on the start of the normalised token.
const TOOK_STEMS = ['tisuk', 'tisk', 'tesk', 'tiska', 'konadu', 'konaru', 'koni', 'konindi', 'ttook', 'took', 'bought', 'liya', 'tisindi'];
const PAID_STEMS = ['icadu', 'icindi', 'icaru', 'icindu', 'icanu', 'icesadu', 'icesaru', 'icesindi', 'katadu', 'katindi',
  'kataru', 'katesadu', 'celinc', 'paid', 'gave', 'diya', 'deke', 'jamacesadu'];
const WILL_PAY_STEMS = ['istadu', 'istaru', 'istundi', 'istadi', 'istanu', 'istamu', 'istanannadu', 'ivali', 'ivvali', 'dega', 'degi', 'willpay'];

const startsWithAny = (n, stems) => stems.some((s) => n.startsWith(s));
const has = (tokens, set) => tokens.some((t) => set.has(t.n));

/** Today's date as YYYY-MM-DD in Indian time, so "repu" means the shopkeeper's tomorrow. */
function istDate(base = new Date(), addDays = 0) {
  const ist = new Date(base.getTime() + 5.5 * 3600 * 1000);
  ist.setUTCDate(ist.getUTCDate() + addDays);
  return ist.toISOString().slice(0, 10);
}

/** Relative due dates: repu (tomorrow), ellundi (day after), vacche vaaram (next week), N rojulo. */
function findDueDate(tokens, now) {
  const ns = tokens.map((t) => t.n);
  // Browser speech often drops the final vowel: "రేప్" / "rep" still means repu (tomorrow).
  const TOMORROW = ['repu', 'రేపు', 'రేప్', 'repatiki', 'రేపటికి', 'tomorrow', 'kal'].map(norm);
  if (ns.some((n) => TOMORROW.includes(n) || n === 'rep')) {
    return { date: istDate(now, 1), label: 'repu' };
  }
  if (['ellundi', 'ఎల్లుండి', 'ఎల్లుండ్', 'parson'].map(norm).some((w) => ns.includes(w))) {
    return { date: istDate(now, 2), label: 'ellundi' };
  }
  const weekIdx = ns.findIndex((n) => n === norm('vaaram') || n === norm('వారం') || n === 'vek' || n === 'week');
  if (weekIdx >= 0) return { date: istDate(now, 7), label: 'vacche vaaram' };
  const monthIdx = ns.findIndex((n) => n === norm('nela') || n === norm('నెల') || n === 'month' || n.startsWith('nelakar'));
  if (monthIdx >= 0) return { date: istDate(now, 30), label: 'vacche nela' };
  const daysIdx = ns.findIndex((n) => n.startsWith('roj') || n === 'days' || n === 'din');
  if (daysIdx > 0) {
    const nums = findNumbers(tokens).filter((x) => x.end === daysIdx);
    if (nums.length) return { date: istDate(now, nums[0].value), label: `${nums[0].value} rojulu` };
  }
  return null;
}

/** Split numbers into the money amount and item quantities ("2 kilolu biyyam"). */
function findAmountAndItems(tokens) {
  const nums = findNumbers(tokens);
  const items = [];
  let amount = null;
  let amountSure = false;
  const loose = [];
  for (const num of nums) {
    const next = tokens[num.end];
    const prev = tokens[num.start - 1];
    if ((next && CURRENCY.has(next.n)) || (prev && (prev.raw === '₹' || prev.n === 'rs'))) {
      amount = num.value;
      amountSure = true;
    } else if (next && QTY_UNITS.has(next.n)) {
      const itemTok = tokens[num.end + 1];
      items.push({
        qty: num.value,
        unit: next.raw,
        name: itemTok && !CURRENCY.has(itemTok.n) && !findNumbers([itemTok]).length ? itemTok.raw : '',
      });
    } else if (next && (next.n.startsWith('roj') || next.n === 'days')) {
      // "5 rojulo" is a due date, not money.
    } else {
      loose.push(num.value);
    }
  }
  if (amount === null && loose.length) amount = loose[loose.length - 1];
  return { amount, amountSure, items };
}

/** Remove Telugu case endings from a spoken name: "రమేష్‌కి" -> "రమేష్", "Rameshki" -> "Ramesh". */
function cleanName(raw) {
  let name = raw.replace(/‌/g, '');
  name = name.replace(/(గారికి|గారు|గారి|కి|కు|ని|తో|ది)$/u, (m) => (Array.from(name).length - m.length >= 2 ? '' : m));
  name = name.replace(/(garu|gaariki|ki|ku|ne|ni|tho)$/i, (m) => (name.length - m.length >= 3 ? '' : m));
  return name;
}

/** Customers whose name matches any word (or pair of words) in the sentence. */
function matchCustomers(tokens, customers) {
  const matches = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const one = nameKey(cleanName(tokens[i].raw));
    const two = tokens[i + 1] ? `${one} ${nameKey(cleanName(tokens[i + 1].raw))}` : null;
    if (!one || one.length < 2) continue;
    for (const c of customers) {
      const key = c.key || nameKey(c.name);
      const firstName = key.split(' ')[0];
      if (two && similarNames(two, key)) matches.set(c.id, { customer: c, score: 3, index: i });
      else if (similarNames(one, key)) matches.set(c.id, { customer: c, score: 2, index: i });
      else if (similarNames(one, firstName) && !matches.has(c.id)) matches.set(c.id, { customer: c, score: 1, index: i });
    }
  }
  const list = [...matches.values()].sort((a, b) => b.score - a.score);
  if (list.length > 1 && list[0].score > list[1].score) return [list[0]];
  return list;
}

/** First word that looks like a person's name, for customers we have not seen before. */
function guessNewName(tokens, usedIdx) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (usedIdx.has(i) || NAME_STOP.has(t.n) || CURRENCY.has(t.n) || QTY_UNITS.has(t.n)) continue;
    if (CREDIT_WORDS.has(t.n) || QUESTION_WORDS.has(t.n) || TODAY_WORDS.has(t.n)) continue;
    if (startsWithAny(t.n, [...TOOK_STEMS, ...PAID_STEMS, ...WILL_PAY_STEMS])) continue;
    if (/^\d/.test(t.n) || t.n.length < 2) continue;
    return cleanName(t.raw);
  }
  return null;
}

function detectQuery(tokens, customerMatch) {
  const isQuestion = has(tokens, QUESTION_WORDS) || tokens.some((t) => t.n.endsWith('enta'));
  const today = has(tokens, TODAY_WORDS);
  if (has(tokens, TOP_WORDS) && (has(tokens, CREDIT_WORDS) || tokens.some((t) => t.n === 'ekuva')) && !customerMatch) {
    return { type: 'top_debtors' };
  }
  if (today && (isQuestion || has(tokens, RECEIVED_WORDS) || has(tokens, SOLD_WORDS))) {
    if (has(tokens, RECEIVED_WORDS)) return { type: 'today_received' };
    if (has(tokens, CREDIT_WORDS) || tokens.some((t) => startsWithAny(t.n, ['icanu', 'icam']))) return { type: 'today_credit' };
    return { type: 'today_summary' };
  }
  if (isQuestion && customerMatch) return { type: 'customer_balance' };
  return null;
}

/**
 * Understand one sentence.
 * @param {string} text what the shopkeeper said
 * @param {{customers?: Array, now?: Date, pending?: object}} ctx
 */
function parse(text, ctx = {}) {
  const customers = ctx.customers || [];
  const now = ctx.now || new Date();
  const tokens = tokenize(text);
  const result = {
    transcript: String(text || '').trim(),
    intent: 'unknown',
    customer: null,
    customerOptions: [],
    newCustomerName: null,
    amount: null,
    items: [],
    dueDate: null,
    dueLabel: null,
    query: null,
    confidence: 0,
    missing: [],
    source: 'rules',
  };
  if (!tokens.length) { result.missing.push('speech'); return result; }

  // Short yes/no answers to "Sare na?"
  if (tokens.length <= 3) {
    if (tokens.some((t) => NO_WORDS.has(t.n))) { result.intent = 'confirm_no'; result.confidence = 0.95; return result; }
    if (tokens.every((t) => YES_WORDS.has(t.n) || NAME_STOP.has(t.n))) { result.intent = 'confirm_yes'; result.confidence = 0.95; return result; }
  }

  const matches = matchCustomers(tokens, customers);
  const usedIdx = new Set(matches.map((m) => m.index));
  if (matches.length === 1) result.customer = matches[0].customer;
  else if (matches.length > 1) result.customerOptions = matches.map((m) => m.customer);

  const query = detectQuery(tokens, result.customer || result.customerOptions[0]);
  if (query) {
    result.intent = 'query';
    result.query = query.type;
    if (query.type === 'customer_balance' && !result.customer && !result.customerOptions.length) result.missing.push('customer');
    result.confidence = 0.9;
    return result;
  }

  const ns = tokens.map((t) => t.n);
  const took = ns.some((n) => startsWithAny(n, TOOK_STEMS));
  const paid = ns.some((n) => startsWithAny(n, PAID_STEMS)) || has(tokens, RECEIVED_WORDS);
  const willPay = ns.some((n) => startsWithAny(n, WILL_PAY_STEMS));
  const creditWord = has(tokens, CREDIT_WORDS);
  const { amount, amountSure, items } = findAmountAndItems(tokens);
  const due = findDueDate(tokens, now);

  if (paid && !took && !willPay) result.intent = 'payment';
  else if (paid && took && !willPay && !creditWord) result.intent = 'cash_sale';
  else if (took || willPay || creditWord) result.intent = 'credit';
  else if (amount !== null && (result.customer || result.customerOptions.length)) result.intent = 'credit';

  if (!result.customer && !result.customerOptions.length) {
    result.newCustomerName = guessNewName(tokens, usedIdx);
  }
  result.amount = amount;
  result.items = items;
  if (due && result.intent === 'credit') { result.dueDate = due.date; result.dueLabel = due.label; }

  if (result.intent === 'unknown') result.missing.push('intent');
  if (result.amount === null) result.missing.push('amount');
  if (!result.customer && !result.customerOptions.length && !result.newCustomerName) result.missing.push('customer');

  // Confidence: how much of the sentence we could pin down for certain.
  let c = 0.3;
  if (result.intent !== 'unknown') c += (took || paid || willPay || creditWord) ? 0.2 : 0.1;
  if (result.customer) c += 0.25; else if (result.newCustomerName) c += 0.1;
  if (amountSure) c += 0.25; else if (amount !== null) c += 0.1;
  result.confidence = Math.min(1, Number(c.toFixed(2)));
  return result;
}

/**
 * Apply a short follow-up to an entry waiting for confirmation:
 * "150 rupayalu" or "amount 150" changes the amount, a name changes the customer.
 */
function applyCorrection(pending, text, ctx = {}) {
  const fresh = parse(text, ctx);
  if (fresh.intent === 'confirm_yes' || fresh.intent === 'confirm_no') return { kind: fresh.intent };
  const updated = { ...pending };
  let changed = false;
  if (fresh.amount !== null) { updated.amount = fresh.amount; changed = true; }
  if (fresh.customer) { updated.customer = fresh.customer; updated.newCustomerName = null; updated.customerOptions = []; changed = true; }
  else if (fresh.customerOptions.length) { updated.customerOptions = fresh.customerOptions; changed = true; }
  const intentKnownNow = !['unknown', 'query'].includes(fresh.intent);
  if (intentKnownNow && fresh.intent !== pending.intent && (fresh.amount !== null || fresh.customer || pending.intent === 'unknown')) {
    updated.intent = fresh.intent;
    changed = true;
  }
  if (!changed) return { kind: 'new', result: fresh };
  updated.missing = [];
  if (updated.intent === 'unknown') updated.missing.push('intent');
  if (updated.amount === null) updated.missing.push('amount');
  if (!updated.customer && !updated.newCustomerName && !(updated.customerOptions || []).length) updated.missing.push('customer');
  return { kind: 'corrected', result: updated };
}

module.exports = { parse, applyCorrection, istDate, cleanName, matchCustomers };
