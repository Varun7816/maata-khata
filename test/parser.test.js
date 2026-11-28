const test = require('node:test');
const assert = require('node:assert');
const { parse, applyCorrection } = require('../src/parser');
const { nameKey, findNumbers, tokenize, transliterate } = require('../src/telugu');

const customers = ['రమేష్', 'సురేష్', 'లక్ష్మి', 'వెంకట్'].map((name, i) => ({ id: i + 1, name, key: nameKey(name) }));
const ctx = { customers, now: new Date('2026-11-28T06:00:00Z') };

test('Telugu script credit sentence', () => {
  const r = parse('రమేష్ రెండు కిలోల బియ్యం తీసుకున్నాడు, 120 రూపాయలు, రేపు ఇస్తాడు', ctx);
  assert.equal(r.intent, 'credit');
  assert.equal(r.customer.name, 'రమేష్');
  assert.equal(r.amount, 120);
  assert.equal(r.dueDate, '2026-11-29');
  assert.deepEqual(r.items, [{ name: 'బియ్యం', en: 'rice', qty: 2, unit: 'కిలోల', price: null }]);
});

test('romanised Telugu matches a Telugu-script customer', () => {
  const r = parse('Rameshu garu 120 rupayalu appu', ctx);
  assert.equal(r.customer.name, 'రమేష్');
  assert.equal(r.intent, 'credit');
});

test('payment by UPI', () => {
  const r = parse('Ramesh 100 UPI lo icchadu', ctx);
  assert.equal(r.intent, 'payment');
  assert.equal(r.amount, 100);
});

test('took and paid now is a cash sale', () => {
  assert.equal(parse('Suresh 30 rupayalu sarukulu teeskunnadu cash icchadu', ctx).intent, 'cash_sale');
});

test('spoken numbers', () => {
  const val = (s) => findNumbers(tokenize(s)).map((n) => n.value);
  assert.deepEqual(val('నూట ఇరవై'), [120]);
  assert.deepEqual(val('one twenty'), [120]);
  assert.deepEqual(val('rendu vandala yabhai'), [250]);
  assert.deepEqual(val('oka veyyi'), [1000]);
  assert.deepEqual(val('1,250'), [1250]);
});

test('questions', () => {
  assert.equal(parse('Ramesh entha baaki unnadu?', ctx).query, 'customer_balance');
  assert.equal(parse('ఈరోజు ఎంత అప్పు ఇచ్చాను', ctx).query, 'today_credit');
  assert.equal(parse('evaru ekkuva baaki unnaru', ctx).query, 'top_debtors');
});

test('yes / no', () => {
  assert.equal(parse('సరే', ctx).intent, 'confirm_yes');
  assert.equal(parse('kaadu', ctx).intent, 'confirm_no');
});

test('new customer and missing amount', () => {
  const r = parse('Ravi appu teeskunnadu', ctx);
  assert.equal(r.newCustomerName, 'Ravi');
  assert.ok(r.missing.includes('amount'));
});

test('a follow-up fills in the missing amount', () => {
  const first = parse('Ramesh appu repu istadu', ctx);
  const fix = applyCorrection(first, '150 rupayalu', ctx);
  assert.equal(fix.kind, 'corrected');
  assert.equal(fix.result.amount, 150);
  assert.deepEqual(fix.result.missing, []);
});

test('empty speech asks again', () => {
  assert.deepEqual(parse('   ', ctx).missing, ['speech']);
});

test('transliteration', () => {
  assert.equal(transliterate('రమేష్'), 'ramesh');
  assert.equal(transliterate('రెండు'), 'rendu');
});

test('clipped "రేప్" from browser speech still means tomorrow', () => {
  const r = parse('రమేష్ 120 రూపాయల అప్పు రేప్ ఇస్తాడు', ctx);
  assert.equal(r.intent, 'credit');
  assert.equal(r.amount, 120);
  assert.equal(r.dueDate, '2026-11-29');
});

test('several items in one sentence', () => {
  const r = parse('Ramesh rendu kilo biyyam, oka litre nune, rendu sabbulu teeskunnadu, mottam 270 rupayalu', ctx);
  assert.equal(r.amount, 270);
  assert.deepEqual(r.items.map((i) => [i.en, i.qty]), [['rice', 2], ['oil', 1], ['soap', 2]]);
});

test('per-item prices add up to the amount', () => {
  const r = parse('Suresh biyyam 120 nune 150 appu', ctx);
  assert.deepEqual(r.items.map((i) => [i.en, i.price]), [['rice', 120], ['oil', 150]]);
  assert.equal(r.amount, 270);
});

test('items without quantity, total in rupees', () => {
  const r = parse('లక్ష్మి పాలు పెరుగు 60 రూపాయలు అప్పు', ctx);
  assert.equal(r.amount, 60);
  assert.deepEqual(r.items.map((i) => i.en), ['milk', 'curd']);
});
