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
