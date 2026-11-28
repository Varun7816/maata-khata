const test = require('node:test');
const assert = require('node:assert');
const { inventoryReport } = require('../src/inventory');

const now = new Date('2026-11-28T06:00:00Z');
const ago = (d) => new Date(now.getTime() - d * 86400000).toISOString();
const stockIns = [
  { name: 'బియ్యం', en: 'rice', unit: 'కిలో', qty: 50, cost: 40, sell: 48, expiry: '2027-03-31', createdAt: ago(20) },
  { name: 'బియ్యం', en: 'rice', unit: 'కిలో', qty: 20, cost: 42, sell: 50, expiry: '2027-06-30', createdAt: ago(5) },
  { name: 'అగరబత్తి', en: 'agarbatti', unit: 'ప్యాకెట్', qty: 30, cost: 18, sell: 18.5, expiry: null, createdAt: ago(20) },
  { name: 'బ్రెడ్', en: 'bread', unit: 'ప్యాకెట్', qty: 10, cost: 30, sell: 40, expiry: '2026-11-30', createdAt: ago(3) },
];
const sale = (en, name, qty, d) => ({ intent: 'cash_sale', createdAt: ago(d), items: [{ name, en, qty }] });
const entries = [sale('rice', 'బియ్యం', 55, 10), sale('bread', 'బ్రెడ్', 10, 1), sale('agarbatti', 'అగరబత్తి', 1, 8)];

test('first in, first out: remaining stock is from the newest batch', () => {
  const rice = inventoryReport(stockIns, entries, now).products.find((p) => p.en === 'rice');
  assert.equal(rice.qty, 15);
  assert.equal(rice.invested, 15 * 42);
  assert.equal(rice.nextExpiry, '2027-06-30');
});

test('out of stock, fast sellers and things to avoid', () => {
  const r = inventoryReport(stockIns, entries, now);
  assert.deepEqual(r.out.map((p) => p.en), ['bread']);
  assert.equal(r.topSellers[0].en, 'rice');
  const agarbatti = r.avoid.find((p) => p.en === 'agarbatti');
  assert.ok(agarbatti && agarbatti.avoid.length === 2); // slow and thin margin
});

test('profit earned counts sales at their price minus first-in cost', () => {
  const r = inventoryReport(stockIns, entries, now);
  const rice = r.products.find((p) => p.en === 'rice');
  // 55 rice sold, no sale price given: 50 from the Rs 40->48 batch, 5 from the Rs 42->50 batch
  assert.equal(rice.revenue30, 50 * 48 + 5 * 50);
  assert.equal(rice.profit30, 50 * 8 + 5 * 8);
  assert.ok(r.totals.profit30 > 0);
});

// Stock money: sold in 30 days, and profit earned, must match what was actually sold.
const riceIn = (qty, cost, sell, d = 10) => ({ name: 'బియ్యం', en: 'rice', unit: 'కిలో', qty, cost, sell, createdAt: ago(d) });
const riceSale = (qty, amount, d = 1, unit = 'కిలో') => ({ intent: 'credit', amount, createdAt: ago(d), items: [{ name: 'బియ్యం', en: 'rice', qty, unit }] });
const money = (ins, sales) => {
  const r = inventoryReport(ins, sales, now);
  return { left: r.products[0].qty, sold: r.totals.sales30, profit: r.totals.profit30, invested: r.totals.invested };
};

test('half a kilo is half a kilo, in stock and in money', () => {
  assert.deepEqual(money([riceIn(10, 40, 48)], [riceSale(0.5, 24)]), { left: 9.5, sold: 24, profit: 4, invested: 380 });
  assert.deepEqual(money([riceIn(10, 40, 48)], [riceSale(1.5, 72)]), { left: 8.5, sold: 72, profit: 12, invested: 340 });
});

test('grams are taken out of stock kept in kilos', () => {
  assert.deepEqual(money([riceIn(10, 40, 48)], [riceSale(500, 24, 1, 'గ్రాములు')]), { left: 9.5, sold: 24, profit: 4, invested: 380 });
});

test('sales from before the stock was added do not use it up', () => {
  assert.deepEqual(money([riceIn(10, 40, 48, 1)], [riceSale(2, 96, 3)]), { left: 10, sold: 0, profit: 0, invested: 400 });
});

test('no buying price means no profit is claimed', () => {
  assert.deepEqual(money([riceIn(10, null, null)], [riceSale(2, 100)]), { left: 8, sold: 100, profit: 0, invested: 0 });
});
