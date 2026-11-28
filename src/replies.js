const { transliterate } = require('./telugu');

// What the app says back, in Telugu script (for text-to-speech) with an English line for the screen.

const DUE_WORDS = {
  repu: 'రేపటికి',
  ellundi: 'ఎల్లుండికి',
  'vacche vaaram': 'వచ్చే వారానికి',
  'vacche nela': 'వచ్చే నెలకి',
};

function rupees(n) {
  return `${Number(n).toLocaleString('en-IN')} రూపాయలు`;
}

function dueText(entry) {
  if (!entry.dueDate) return '';
  if (DUE_WORDS[entry.dueLabel]) return `, ${DUE_WORDS[entry.dueLabel]}`;
  const [, m, d] = entry.dueDate.split('-');
  return `, ${Number(d)}/${Number(m)} కి`;
}

function displayName(r) {
  return r.customer ? r.customer.name : r.newCustomerName;
}

/** Latin spelling for the English line on screen ("రమేష్" -> "Ramesh"). */
function enName(nameOrCustomer) {
  const name = typeof nameOrCustomer === 'string' ? nameOrCustomer : nameOrCustomer.name;
  const latin = transliterate(name);
  return latin.charAt(0).toUpperCase() + latin.slice(1);
}

/** Read-back for an entry waiting for "sare". */
function confirmReply(r, { unusualAmount = false } = {}) {
  const name = displayName(r);
  const nm = enName(name);
  const lines = [];
  const en = [];
  const itemsTe = (r.items || []).filter((i) => i.name).map((i) => i.name).join(', ');
  const itemsEn = (r.items || []).filter((i) => i.en || i.name).map((i) => `${i.qty ? `${i.qty} ` : ''}${i.en || i.name}`).join(', ');
  if (r.intent === 'credit') {
    lines.push(`${name} కి ${itemsTe ? `${itemsTe}, ` : ''}${rupees(r.amount)} అప్పు${dueText(r)}.`);
    en.push(`Credit ₹${r.amount} to ${nm}${itemsEn ? ` for ${itemsEn}` : ''}${r.dueDate ? `, due ${r.dueDate}` : ''}.`);
  } else if (r.intent === 'payment') {
    lines.push(`${name} నుంచి ${rupees(r.amount)} వచ్చాయి.`);
    en.push(`Payment of ₹${r.amount} received from ${nm}.`);
  } else if (r.intent === 'cash_sale') {
    lines.push(`${name} ${rupees(r.amount)} సరుకు, డబ్బు ఇచ్చేశారు.`);
    en.push(`Cash sale of ₹${r.amount} to ${nm} (no credit).`);
  }
  if (!r.customer && r.newCustomerName) {
    lines.push(`${name} కొత్త కస్టమర్.`);
    en.push(`${nm} is a new customer.`);
  }
  if (unusualAmount) {
    lines.push(`${rupees(r.amount)} ఆ? మామూలు కంటే చాలా ఎక్కువ.`);
    en.push(`₹${r.amount} is much more than usual. Please check.`);
  }
  lines.push('సరేనా?');
  en.push('Say "sare" to save or "kaadu" to change.');
  return { te: lines.join(' '), en: en.join(' ') };
}

/** Ask only for what is missing or unclear. */
function clarifyReply(r) {
  if (r.missing.includes('speech')) {
    return { te: 'సరిగ్గా వినపడలేదు, మళ్ళీ చెప్పండి.', en: "Didn't hear clearly. Please say it again." };
  }
  if (r.customerOptions && r.customerOptions.length > 1) {
    const names = r.customerOptions.slice(0, 3).map((c) => `${c.name} ఆ`).join(', ');
    return { te: `${names}?`, en: `Which customer: ${r.customerOptions.map(enName).join(' or ')}?` };
  }
  if (r.missing.includes('customer')) return { te: 'ఎవరికి?', en: 'For which customer?' };
  if (r.missing.includes('amount')) return { te: 'ఎంత రూపాయలు?', en: 'How many rupees?' };
  if (r.missing.includes('intent')) {
    return { te: 'అప్పా, లేక డబ్బు ఇచ్చారా?', en: 'Is this credit, or did they pay?' };
  }
  return { te: 'మళ్ళీ చెప్పండి.', en: 'Please say it again.' };
}

function savedReply(entry, customer, balance) {
  return {
    te: `సేవ్ అయ్యింది. ${customer.name} మొత్తం బాకీ ${rupees(Math.max(balance, 0))}.`,
    en: `Saved. ${enName(customer)} now owes ₹${Math.max(balance, 0)}.`,
  };
}

function balanceReply(customer, balance) {
  if (balance <= 0) return { te: `${customer.name} ఏమీ బాకీ లేరు.`, en: `${enName(customer)} owes nothing.` };
  return { te: `${customer.name} ${rupees(balance)} బాకీ ఉన్నారు.`, en: `${enName(customer)} owes ₹${balance}.` };
}

function todayReply(totals, type) {
  if (type === 'today_credit') {
    return { te: `ఈరోజు ${rupees(totals.credit)} అప్పు ఇచ్చారు.`, en: `Credit given today: ₹${totals.credit}.` };
  }
  if (type === 'today_received') {
    return { te: `ఈరోజు ${rupees(totals.received)} వచ్చాయి.`, en: `Received today: ₹${totals.received}.` };
  }
  return {
    te: `ఈరోజు ${rupees(totals.credit)} అప్పు, ${rupees(totals.received)} వచ్చాయి, ${rupees(totals.cashSales)} నగదు అమ్మకం.`,
    en: `Today: ₹${totals.credit} credit given, ₹${totals.received} received, ₹${totals.cashSales} cash sales.`,
  };
}

function topReply(list) {
  if (!list.length) return { te: 'ఎవరూ బాకీ లేరు.', en: 'Nobody owes anything.' };
  return {
    te: `ఎక్కువ బాకీ: ${list.map((c) => `${c.name} ${c.balance}`).join(', ')}.`,
    en: `Most owed: ${list.map((c) => `${enName(c)} ₹${c.balance}`).join(', ')}.`,
  };
}

/** Polite WhatsApp reminder text the shopkeeper can send with one tap. */
function reminderMessage(customer, shopName) {
  return `నమస్కారం ${customer.name} గారు, మీ ${rupees(customer.balance)} బాకీ ఉంది. వీలైనప్పుడు ఇవ్వండి. ధన్యవాదాలు – ${shopName}`;
}

const istTime = (iso) => new Date(iso).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
});

function itemLine(i) {
  const qty = i.qty ? `${i.qty}${i.unit ? ` ${i.unit}` : ''} ` : '';
  const price = i.price ? ` – ₹${i.price}` : '';
  return `${qty}${i.name}${price}`.trim();
}

const TYPE_TE = { credit: 'అప్పు', payment: 'జమ', cash_sale: 'నగదు' };

/**
 * Receipt the customer gets on WhatsApp right after the entry is saved.
 * They see what was written against their name while the sale is fresh,
 * so "I never took that" can be settled the same day.
 */
function receiptMessage(entry, customer, balance, shopName) {
  const lines = [`నమస్కారం ${customer.name} గారు, ${shopName} నుంచి:`, ''];
  if (entry.intent === 'payment') {
    lines.push(`${istTime(entry.createdAt)} – ₹${entry.amount} జమ అయ్యింది. ధన్యవాదాలు.`);
  } else {
    lines.push(`${istTime(entry.createdAt)} – ${TYPE_TE[entry.intent]} ₹${entry.amount}`);
    for (const i of entry.items || []) if (i.name) lines.push(`• ${itemLine(i)}`);
    if (entry.dueDate) lines.push(`ఇవ్వవలసిన తేదీ: ${entry.dueDate}`);
  }
  lines.push('', `మొత్తం బాకీ: ₹${Math.max(balance, 0)}`, 'తప్పు ఉంటే ఈరోజే చెప్పండి.');
  return lines.join('\n');
}

/** Full statement for a customer: every entry with date, items and running balance. */
function statementMessage(customer, entries, shopName) {
  const lines = [`${customer.name} గారి ఖాతా – ${shopName}`, ''];
  let running = 0;
  for (const e of [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (e.intent === 'credit') running += e.amount;
    if (e.intent === 'payment') running -= e.amount;
    const items = (e.items || []).filter((i) => i.name).map(itemLine).join(', ');
    lines.push(`${istTime(e.createdAt)}  ${TYPE_TE[e.intent]} ₹${e.amount}${items ? ` (${items})` : ''}  → బాకీ ₹${running}`);
  }
  lines.push('', `ఇప్పటి బాకీ: ₹${Math.max(running, 0)}`);
  return lines.join('\n');
}

module.exports = { receiptMessage, statementMessage, confirmReply, clarifyReply, savedReply, balanceReply, todayReply, topReply, reminderMessage };
