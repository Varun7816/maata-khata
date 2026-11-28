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
  assert.deepEqual(r.items, [{ name: 'బియ్యం', en: 'rice', qty: 2, unit: 'కిలో', price: null }]);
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

test('stock coming in: quantity, buying and selling price, expiry', () => {
  const r = parse('50 కిలోల బియ్యం కొన్నాను, కిలో 40 కి, 48 కి అమ్ముతాను, expiry మార్చి 2027', ctx);
  assert.equal(r.intent, 'stock_in');
  assert.deepEqual(r.stock[0], { name: 'బియ్యం', en: 'rice', qty: 50, unit: 'కిలో', cost: 40, sell: 48, expiry: '2027-03-31' });
});

test('stock total cost is divided per unit, expiry in months', () => {
  const r = parse('20 litre nune stock vachindi, mottam 2400 ki konnanu, litre 135 ki ammutanu, expiry 6 nelalu', ctx);
  assert.equal(r.stock[0].cost, 120);
  assert.equal(r.stock[0].sell, 135);
  assert.equal(r.stock[0].expiry, '2027-05-28');
});

test('walk-in cash sale needs no customer name', () => {
  const r = parse('rendu kilolu biyyam ammanu 96 rupayalu', ctx);
  assert.equal(r.intent, 'cash_sale');
  assert.equal(r.walkIn, true);
  assert.deepEqual(r.missing, []);
});

test('stock questions', () => {
  assert.equal(parse('biyyam stock entha undi', ctx).query, 'stock_item');
  assert.equal(parse('emi ayipoyayi', ctx).query, 'stock_out');
  assert.equal(parse('ekkuva ammudupoyevi evi', ctx).query, 'top_items');
});

test('a new name that only sounds close to a customer is asked about, not assumed', () => {
  const r = parse('Rajesh 120 rupayalu appu', ctx);
  assert.equal(r.customer, null);
  assert.deepEqual(r.customerOptions.map((c) => c.name), ['రమేష్']);
  assert.equal(r.possibleNewName, 'Rajesh');
  assert.equal(applyCorrection(r, 'Rajesh', ctx).result.newCustomerName, 'Rajesh');
  assert.equal(applyCorrection(r, 'కొత్త కస్టమర్', ctx).result.newCustomerName, 'Rajesh');
  assert.equal(applyCorrection(r, 'రమేష్', ctx).result.customer.name, 'రమేష్');
});

test('spelling and honorific variations still match the customer directly', () => {
  for (const s of ['Rameshu garu 120 appu', 'రమేష్ 120 అప్పు', 'Ramesh garu 120 appu']) {
    assert.equal(parse(s, ctx).customer.name, 'రమేష్', s);
  }
});

test('saying just a new name switches the entry to a new customer', () => {
  const r = parse('Ramesh 120 rupayalu appu', ctx);
  assert.equal(applyCorrection(r, 'Ravi', ctx).result.newCustomerName, 'Ravi');
});

test('payments and cash sales record Cash or UPI', () => {
  assert.equal(parse('Ramesh 100 UPI lo icchadu', ctx).method, 'upi');
  assert.equal(parse('Ramesh 100 phonepe chesadu icchadu', ctx).method, 'upi');
  assert.equal(parse('Ramesh 100 icchadu', ctx).method, 'cash');
  assert.equal(parse('rendu kilolu biyyam ammanu 96 rupayalu gpay', ctx).method, 'upi');
  assert.equal(parse('Ramesh 120 appu', ctx).method, undefined);
});

test('a number right before an item is the quantity, not the price', () => {
  const r = parse('నూతన్ 32 గుడ్లు కొన్నాడు', ctx);
  assert.equal(r.intent, 'credit');
  assert.equal(r.newCustomerName, 'నూతన్');
  assert.deepEqual(r.items.map((i) => [i.en, i.qty]), [['eggs', 32]]);
  assert.equal(r.amount, null); // no price said: the server fills it from stock
});

test('names ending in -ni are kept whole', () => {
  assert.equal(parse('Phani 5 bread packets konnadu', ctx).newCustomerName, 'Phani');
  assert.equal(parse('Rani 50 rupayalu appu', ctx).newCustomerName, 'Rani');
  assert.equal(parse('రమేష్‌కి 50 రూపాయలు అప్పు', ctx).customer.name, 'రమేష్');
});

test('any form of a unit counts: ప్యాకెట్ల, packets, litres', () => {
  const qty = (s) => parse(s, ctx).items.map((i) => [i.en, i.qty, i.unit]);
  assert.deepEqual(qty('ఫణి 5 ప్యాకెట్ల బ్రెడ్ తీసుకున్నాడు'), [['bread', 5, 'ప్యాకెట్']]);
  assert.deepEqual(qty('Phani 5 bread packets konnadu'), [['bread', 5, '']]);
  assert.deepEqual(qty('Ramesh 2 litres nune teeskunnadu 270 rupayalu'), [['oil', 2, 'లీటర్']]);
});

test('"konnadu" alone asks whether it was credit or paid', () => {
  const r = parse('ఫణి 5 బ్రెడ్ ప్యాకెట్లు కొన్నాడు', ctx);
  assert.ok(r.missing.includes('paytype'));
  const appu = applyCorrection(r, 'అప్పు', ctx).result;
  assert.equal(appu.intent, 'credit');
  assert.ok(!appu.missing.includes('paytype'));
  const cash = applyCorrection(r, 'నగదు ఇచ్చాడు', ctx).result;
  assert.equal(cash.intent, 'cash_sale');
  assert.equal(cash.method, 'cash');
  const upi = applyCorrection(r, 'UPI లో ఇచ్చాడు', ctx).result;
  assert.equal(upi.intent, 'cash_sale');
  assert.equal(upi.method, 'upi');
});

test('saying appu or paid in the sentence needs no question', () => {
  assert.ok(!parse('ఫణి 5 బ్రెడ్ ప్యాకెట్లు అప్పు', ctx).missing.includes('paytype'));
  assert.ok(!parse('ఫణి 5 బ్రెడ్ ప్యాకెట్లు కొన్నాడు, రేపు ఇస్తాడు', ctx).missing.includes('paytype'));
  assert.equal(parse('ఫణి 5 బ్రెడ్ ప్యాకెట్లు కొన్నాడు, డబ్బు ఇచ్చేశాడు', ctx).intent, 'cash_sale');
});

test('"నగదు" and units are never taken as a customer name; no name + paid = walk-in sale', () => {
  for (const s of ['5 బ్రెడ్ ప్యాకెట్లు నగదు ఇచ్చాడు', '5 బ్రెడ్ ప్యాకెట్లు కొన్నాడు నగదు ఇచ్చాడు', '5 bread packets teeskunnadu cash icchadu']) {
    const r = parse(s, ctx);
    assert.equal(r.intent, 'cash_sale', s);
    assert.equal(r.walkIn, true, s);
    assert.equal(r.newCustomerName, null, s);
  }
});

test('paneer and other new items; stock said in any order', () => {
  const a = parse('పనీర్ 10 ప్యాకెట్లు వచ్చాయి', ctx);
  assert.equal(a.intent, 'stock_in');
  assert.deepEqual(a.stock.map((i) => [i.en, i.qty, i.unit]), [['paneer', 10, 'ప్యాకెట్']]);
  const b = parse('కొత్త సరుకు వచ్చింది 10 ప్యాకెట్లు పనీర్ 80 కి కొన్నాను 95 కి అమ్ముతాను', ctx);
  assert.deepEqual(b.stock.map((i) => [i.en, i.qty, i.cost, i.sell]), [['paneer', 10, 80, 95]]);
});

test('from the Stock screen, a bare "10 packets paneer" is new stock', () => {
  const r = parse('10 packets paneer', { ...ctx, forceStock: true });
  assert.equal(r.intent, 'stock_in');
  assert.deepEqual(r.stock.map((i) => [i.en, i.qty]), [['paneer', 10]]);
});

test('an item after a unit is never taken as a customer name', () => {
  const r = parse('2 ప్యాకెట్లు పనీర్ కొన్నాడు', ctx);
  assert.equal(r.newCustomerName, null);
  assert.deepEqual(r.items.map((i) => [i.en, i.qty]), [['paneer', 2]]);
});

test('a number or item after the name does not make the match fuzzy', () => {
  for (const s of ['Ramesh 2 packets paneer appu', 'రమేష్ 2 కిలో బియ్యం అప్పు', 'Ramesh biyyam 120 appu']) {
    assert.equal(parse(s, ctx).customer.name, 'రమేష్', s);
  }
});

test('over 100 everyday items are recognised in Telugu, romanised and English', () => {
  const en = (s) => parse(s, ctx).items.map((i) => i.en);
  assert.deepEqual(en('రమేష్ అర కిలో జీలకర్ర, 2 నిమ్మకాయలు, ఒక కొబ్బరికాయ అప్పు'), ['cumin', 'lemons', 'coconut']);
  assert.deepEqual(en('Ramesh 1 kilo bendakayalu 2 packets idli rava appu'), ['okra', 'idli rava']);
  assert.deepEqual(en('Ramesh oka harpic rendu soaps appu'), ['toilet cleaner', 'soap']);
  assert.deepEqual(en('Ramesh 2 kilo kandi pappu appu'), ['toor dal']);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'parser.js'), 'utf8');
  const block = src.slice(src.indexOf('const ITEM_LIST = ['), src.indexOf('];', src.indexOf('const ITEM_LIST = [')));
  assert.ok((block.match(/^\s*\['/gm) || []).length >= 100);
});

test('new items do not swallow customer names or common words', () => {
  assert.equal(parse('Ravi 50 rupayalu appu', ctx).newCustomerName, 'Ravi');
  assert.equal(parse('Ramesh 100 jama chesadu', ctx).intent, 'payment');
  assert.equal(parse('Ramesh 100 icchadu', ctx).items.length, 0);
});

test('half and quarter quantities: అర కిలో, పావు కిలో', () => {
  const q = (s) => parse(s, ctx).items.map((i) => [i.en, i.qty]);
  assert.deepEqual(q('రమేష్ అర కిలో జీలకర్ర అప్పు'), [['cumin', 0.5]]);
  assert.deepEqual(q('Ramesh pavu kilo menthulu appu'), [['fenugreek', 0.25]]);
  assert.deepEqual(q('Ramesh rendu kilolu biyyam appu'), [['rice', 2]]);
});

test('after a pause, the selling price and expiry are added to the stock entry', () => {
  const first = parse('10 ప్యాకెట్లు పనీర్, 80 కి కొన్నాను', ctx);
  assert.equal(first.stock[0].cost, 80);
  assert.equal(first.stock[0].sell, null);
  const withSell = applyCorrection(first, '95 కి అమ్ముతాను', ctx);
  assert.equal(withSell.kind, 'corrected');
  assert.equal(withSell.result.stock[0].sell, 95);
  assert.equal(withSell.result.stock[0].cost, 80);
  const withExpiry = applyCorrection(withSell.result, 'expiry డిసెంబర్', ctx);
  assert.equal(withExpiry.result.stock[0].expiry, '2026-12-31');
  const bare = applyCorrection(first, '95', ctx); // a bare number fills the missing selling price
  assert.equal(bare.result.stock[0].sell, 95);
  assert.equal(applyCorrection(withExpiry.result, 'సరే', ctx).kind, 'confirm_yes');
});
