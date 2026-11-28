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
// Common kirana items, so entries record WHAT was taken, not just how much.
// Each entry: canonical Telugu name, English name, then the ways people say it.
const ITEM_LIST = [
  ['బియ్యం', 'rice', 'biyyam', 'biyam', 'బియ్యం', 'rice', 'chaval'],
  ['కందిపప్పు', 'toor dal', 'kandipappu', 'కందిపప్పు', 'kandi'],
  ['పప్పు', 'dal', 'pappu', 'పప్పు', 'dal', 'daal'],
  ['మినపప్పు', 'urad dal', 'minapappu', 'మినపప్పు'],
  ['నూనె', 'oil', 'nune', 'noone', 'నూనె', 'oil', 'tel'],
  ['పాలు', 'milk', 'paalu', 'palu', 'పాలు', 'milk', 'doodh'],
  ['పెరుగు', 'curd', 'perugu', 'పెరుగు', 'curd', 'dahi'],
  ['చక్కెర', 'sugar', 'chakkera', 'చక్కెర', 'panchadara', 'పంచదార', 'sugar', 'cheeni'],
  ['ఉప్పు', 'salt', 'uppu', 'ఉప్పు', 'salt'],
  ['సబ్బు', 'soap', 'sabbu', 'సబ్బు', 'soap', 'sabbulu', 'సబ్బులు'],
  ['గోధుమ పిండి', 'atta', 'godhuma', 'గోధుమ', 'atta', 'pindi', 'పిండి'],
  ['రవ్వ', 'rava', 'ravva', 'రవ్వ', 'rava', 'suji'],
  ['టీ పొడి', 'tea powder', 'tea', 'టీ', 'chai'],
  ['కాఫీ పొడి', 'coffee powder', 'coffee', 'కాఫీ'],
  ['గుడ్లు', 'eggs', 'gudlu', 'గుడ్లు', 'egg', 'eggs', 'kodiguddu', 'కోడిగుడ్లు', 'anda'],
  ['బ్రెడ్', 'bread', 'bread', 'బ్రెడ్'],
  ['బిస్కెట్లు', 'biscuits', 'biscuit', 'biscuits', 'బిస్కెట్', 'బిస్కెట్లు'],
  ['చింతపండు', 'tamarind', 'chintapandu', 'చింతపండు'],
  ['కారం', 'chilli powder', 'karam', 'kaaram', 'కారం', 'mirchi'],
  ['పసుపు', 'turmeric', 'pasupu', 'పసుపు', 'haldi'],
  ['ఉల్లిపాయలు', 'onions', 'ullipayalu', 'ఉల్లిపాయలు', 'ullipaya', 'ఉల్లిపాయ', 'onion', 'onions', 'pyaz'],
  ['టమాటాలు', 'tomatoes', 'tomato', 'tomatoes', 'టమాటా', 'టమాటాలు', 'tamata'],
  ['బంగాళదుంపలు', 'potatoes', 'bangaladumpa', 'బంగాళదుంప', 'potato', 'aloo'],
  ['అగరబత్తి', 'agarbatti', 'agarbatti', 'అగరబత్తి', 'agarbathi'],
  ['పేస్ట్', 'toothpaste', 'paste', 'పేస్ట్', 'colgate'],
  ['షాంపూ', 'shampoo', 'shampoo', 'షాంపూ'],
  ['మ్యాగీ', 'noodles', 'maggi', 'మ్యాగీ', 'noodles'],
  ['కూల్ డ్రింక్', 'cold drink', 'cooldrink', 'కూల్డ్రింక్', 'thumsup', 'pepsi', 'coke'],
  ['నీళ్ల బాటిల్', 'water bottle', 'bottle', 'బాటిల్', 'water'],
  ['సిగరెట్లు', 'cigarettes', 'cigarette', 'సిగరెట్', 'cigarettes'],
  ['బెల్లం', 'jaggery', 'bellam', 'బెల్లం', 'gud'],
  ['వెల్లుల్లి', 'garlic', 'vellulli', 'వెల్లుల్లి', 'garlic'],
  ['అల్లం', 'ginger', 'allam', 'అల్లం', 'ginger'],
];
const ITEMS = new Map();
for (const [te, en, ...spellings] of ITEM_LIST) {
  for (const sp of spellings) ITEMS.set(norm(sp), { name: te, en });
}
/** Item a token refers to, allowing Telugu case endings ("బియ్యాన్ని", "nunelo"). */
function itemFor(token) {
  if (!token) return null;
  if (ITEMS.has(token.n)) return ITEMS.get(token.n);
  if (token.n.length >= 4) {
    for (const [key, item] of ITEMS) {
      if (key.length >= 4 && token.n.startsWith(key) && token.n.length - key.length <= 3) return item;
    }
  }
  return null;
}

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
  'repu', 'రేపు', 'ellundi', 'ఎల్లుండి', 'malli', 'మళ్ళీ', 'amount', 'naaku', 'naa', 'customer', 'kottha', 'కొత్త', 'mottam', 'మొత్తం', 'total', 'motham');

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

/**
 * Split the sentence into the money amount and the items taken.
 * Handles "2 kilolu biyyam", "rendu sabbulu", "biyyam 120, nune 150" (per-item prices)
 * and a total said with rupees ("mottam 270 rupayalu").
 */
function findAmountAndItems(tokens) {
  const nums = findNumbers(tokens);
  const items = [];
  const usedNum = new Set();
  let amount = null;
  let amountSure = false;
  const numAt = new Map(nums.map((n) => [n.start, n]));
  const numEndingAt = (idx) => nums.find((n) => n.end === idx);

  // Items: "<qty> <unit> <item>", "<qty> <item>" or just "<item>", optionally followed by its price.
  for (let i = 0; i < tokens.length; i++) {
    const item = itemFor(tokens[i]);
    if (!item) continue;
    const entry = { name: item.name, en: item.en, qty: null, unit: '', price: null };
    const before = tokens[i - 1];
    if (before && QTY_UNITS.has(before.n)) {
      const q = numEndingAt(i - 1);
      if (q) { entry.qty = q.value; entry.unit = before.raw; usedNum.add(q); }
    } else {
      // A bare count before an item ("rendu sabbulu"); bigger numbers are prices of the item before.
      const q = numEndingAt(i);
      if (q && !usedNum.has(q) && q.value <= 12) { entry.qty = q.value; usedNum.add(q); }
    }
    // A number right after the item (and not a quantity of the next item) is its price.
    // Not when rupees follow: "60 rupayalu" after the last item is the total.
    const after = numAt.get(i + 1);
    if (after && !usedNum.has(after)) {
      const next = tokens[after.end];
      const isQtyOfNext = next && (QTY_UNITS.has(next.n) || (itemFor(next) && after.value <= 12));
      const isTotal = next && CURRENCY.has(next.n);
      if (!isQtyOfNext && !isTotal) { entry.price = after.value; usedNum.add(after); }
    }
    if (items.some((x) => x.name === entry.name && x.qty === entry.qty)) continue;
    items.push(entry);
  }

  const loose = [];
  for (const num of nums) {
    if (usedNum.has(num)) continue;
    const next = tokens[num.end];
    const prev = tokens[num.start - 1];
    if ((next && CURRENCY.has(next.n)) || (prev && (prev.raw === '₹' || prev.n === 'rs'))) {
      amount = num.value;
      amountSure = true;
    } else if (next && QTY_UNITS.has(next.n)) {
      // Quantity of something not in our item list: keep it with the word after the unit.
      const itemTok = tokens[num.end + 1];
      const name = itemTok && !CURRENCY.has(itemTok.n) && !findNumbers([itemTok]).length ? itemTok.raw : '';
      items.push({ name, en: '', qty: num.value, unit: next.raw, price: null });
    } else if (next && (next.n.startsWith('roj') || next.n === 'days')) {
      // "5 rojulo" is a due date, not money.
    } else {
      loose.push(num.value);
    }
  }
  const priced = items.filter((x) => x.price !== null);
  if (amount === null && priced.length && priced.length === items.length) {
    amount = priced.reduce((s, x) => s + x.price, 0);
    amountSure = true;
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
    if (usedIdx.has(i) || NAME_STOP.has(t.n) || CURRENCY.has(t.n) || QTY_UNITS.has(t.n) || itemFor(t)) continue;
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

module.exports = { parse, applyCorrection, istDate, cleanName, matchCustomers, itemFor };
