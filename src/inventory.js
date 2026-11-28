// Stock insights from two simple facts: goods that came in (stock-ins) and goods that went out
// (items on credit and cash sales). Stock is used first-in-first-out, so the oldest batch,
// with its own price and expiry, is the one being sold.

const { norm, transliterate } = require('./telugu');

const DAY = 86400000;
const EXPIRY_WARN_DAYS = 15;
const LOW_STOCK_DAYS = 5; // fewer than 5 days of sales left
const SLOW_SHARE = 0.25; // sold under a quarter of what was bought in 30 days
const THIN_MARGIN = 0.05; // under 5% profit

const keyOf = (item) => item.en || norm(item.name);
const EPS = 1e-9;
const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * A sale's quantity in the unit the stock is kept in: 500 గ్రాములు of rice kept in కిలో is 0.5,
 * and one డజను of eggs kept loose is 12. Units that don't convert are left as said.
 */
function inStockUnit(qty, saleUnit, stockUnit) {
  if (!saleUnit || saleUnit === stockUnit) return qty;
  if (saleUnit === 'గ్రాములు' && stockUnit === 'కిలో') return qty / 1000;
  if (saleUnit === 'కిలో' && stockUnit === 'గ్రాములు') return qty * 1000;
  if (saleUnit === 'డజను' && stockUnit !== 'డజను') return qty * 12;
  return qty;
}

/** Group stock-ins and sales by product. */
function collect(stockIns, entries) {
  const products = new Map();
  const get = (item) => {
    const key = keyOf(item);
    if (!products.has(key)) {
      products.set(key, { key, name: item.name, en: item.en || '', unit: item.unit || '', batches: [], sales: [] });
    }
    return products.get(key);
  };
  for (const s of stockIns) {
    const p = get(s);
    if (s.unit) p.unit = s.unit;
    p.batches.push({ qty: s.qty, cost: s.cost, sell: s.sell, expiry: s.expiry, at: s.createdAt });
  }
  for (const e of entries) {
    if (e.intent !== 'credit' && e.intent !== 'cash_sale') continue;
    for (const item of e.items || []) {
      if (!item.name) continue;
      // What the item actually sold for: its own price, or its share of the entry when it is the only item.
      const named = (e.items || []).filter((i) => i.name);
      const price = item.price || (named.length === 1 ? e.amount : null);
      get(item).sales.push({ qty: item.qty || 1, unit: item.unit || '', at: e.createdAt, price });
    }
  }
  return [...products.values()];
}

/** Work out one product's position: what is left, what it cost, how fast it sells. */
function analyse(p, now) {
  const today = now.toISOString().slice(0, 10);
  const batches = [...p.batches].sort((a, b) => a.at.localeCompare(b.at));
  const bought = batches.reduce((s, b) => s + b.qty, 0);
  const firstIn = batches[0] ? new Date(batches[0].at) : null;
  // Every sale in the stock's own unit, oldest first.
  const sales = p.sales
    .map((x) => ({ ...x, qty: inStockUnit(x.qty, x.unit, p.unit) }))
    .sort((a, b) => a.at.localeCompare(b.at));
  // Sales from before the first stock-in came out of goods that were never recorded,
  // so they don't use up stock that arrived later.
  const counted = firstIn ? sales.filter((x) => new Date(x.at) >= firstIn) : [];

  // First in, first out, in fractions too: half a kilo uses half a kilo of the oldest batch.
  // Along the way, money from sales in the last 30 days: what it sold for, and the profit over what it cost.
  const left = batches.map((b) => b.qty);
  let bi = 0;
  let revenue30 = 0;
  let profit30 = 0;
  for (const sale of counted) {
    const recent = now - new Date(sale.at) <= 30 * DAY;
    let q = sale.qty;
    while (q > EPS) {
      const inStock = bi < batches.length;
      const b = inStock ? batches[bi] : batches[batches.length - 1]; // sold more than recorded: price it like the last batch
      const take = inStock ? Math.min(q, left[bi]) : q;
      if (recent) {
        const unitSell = sale.price ? sale.price / sale.qty : b.sell;
        if (unitSell) revenue30 += take * unitSell;
        // Profit only where both prices are known; an unknown cost is not counted as all profit.
        if (unitSell && b.cost) profit30 += take * (unitSell - b.cost);
      }
      q -= take;
      if (inStock) { left[bi] -= take; if (left[bi] <= EPS) bi += 1; }
    }
  }
  const remaining = batches.map((b, i) => ({ ...b, left: round3(left[i]) })).filter((b) => b.left > EPS);
  const qty = round3(remaining.reduce((s, b) => s + b.left, 0));
  const latest = batches[batches.length - 1] || {};
  const cost = latest.cost ?? null;
  const sell = latest.sell ?? null;
  const invested = remaining.reduce((s, b) => s + b.left * (b.cost || 0), 0);
  const worth = remaining.reduce((s, b) => s + b.left * (b.sell || b.cost || 0), 0);

  const since = (days) => round3(sales.filter((x) => now - new Date(x.at) <= days * DAY).reduce((s, x) => s + x.qty, 0));
  const sold30 = since(30);
  const sold7 = since(7);
  const perDay = sold30 / 30;
  const daysLeft = perDay > 0 ? qty / perDay : null;
  const expiries = remaining.map((b) => b.expiry).filter(Boolean).sort();
  const nextExpiry = expiries[0] || null;
  const expiresInDays = nextExpiry ? Math.round((Date.parse(nextExpiry) - Date.parse(today)) / DAY) : null;
  const margin = cost && sell ? (sell - cost) / sell : null;
  const ageDays = firstIn ? Math.round((now - firstIn) / DAY) : null;

  const flags = [];
  if (batches.length && qty <= 0) flags.push('out');
  else if (batches.length && daysLeft !== null && daysLeft < LOW_STOCK_DAYS) flags.push('low');
  if (qty > 0 && expiresInDays !== null && expiresInDays < 0) flags.push('expired');
  else if (qty > 0 && expiresInDays !== null && expiresInDays <= EXPIRY_WARN_DAYS) flags.push('expiring');

  // Reasons not to buy more of this next time.
  const avoid = [];
  if (qty > 0 && ageDays !== null && ageDays >= 14 && bought > 0 && sold30 / bought < SLOW_SHARE) {
    avoid.push({ te: `30 రోజుల్లో ${sold30} మాత్రమే అమ్ముడైంది`, en: `only ${sold30} sold in 30 days` });
  }
  if (margin !== null && margin < THIN_MARGIN) {
    avoid.push({ te: `లాభం ${Math.round(margin * 100)}% మాత్రమే`, en: `margin only ${Math.round(margin * 100)}%` });
  }
  if (flags.includes('expired')) avoid.push({ te: 'గడువు దాటిన సరుకు మిగిలింది', en: 'expired stock left over' });

  return {
    key: p.key, name: p.name, en: p.en, unit: p.unit,
    latin: transliterate(p.name).toLowerCase(), // so "biyyam" finds బియ్యం in search
    tracked: batches.length > 0, qty, bought, sold30, sold7, perDay: Math.round(perDay * 10) / 10,
    daysLeft: daysLeft === null ? null : Math.round(daysLeft), cost, sell,
    margin: margin === null ? null : Math.round(margin * 1000) / 10,
    invested: Math.round(invested), worth: Math.round(worth),
    revenue30: Math.round(revenue30), profit30: Math.round(profit30),
    nextExpiry, expiresInDays, lastIn: latest.at || null, flags, avoid,
  };
}

/** Everything the Stock screen shows. */
function inventoryReport(stockIns, entries, now = new Date()) {
  const all = collect(stockIns, entries).map((p) => analyse(p, now));
  const tracked = all.filter((p) => p.tracked);
  const invested = tracked.reduce((s, p) => s + p.invested, 0);
  const worth = tracked.reduce((s, p) => s + p.worth, 0);
  return {
    totals: {
      invested, // stock in the shop now, at what it cost
      worth,
      profit: worth - invested, // still to be made, if all of it sells
      sales30: tracked.reduce((s, p) => s + p.revenue30, 0), // sold in the last 30 days
      profit30: tracked.reduce((s, p) => s + p.profit30, 0), // profit already made in the last 30 days
      products: tracked.length,
    },
    topSellers: all.filter((p) => p.sold30 > 0).sort((a, b) => b.sold30 - a.sold30).slice(0, 10),
    out: tracked.filter((p) => p.flags.includes('out')),
    low: tracked.filter((p) => p.flags.includes('low')),
    expiring: tracked.filter((p) => p.flags.includes('expiring') || p.flags.includes('expired'))
      .sort((a, b) => a.expiresInDays - b.expiresInDays),
    avoid: tracked.filter((p) => p.avoid.length),
    products: tracked.sort((a, b) => a.name.localeCompare(b.name, 'te')),
  };
}

function productStatus(stockIns, entries, item, now = new Date()) {
  return inventoryReport(stockIns, entries, now).products.find((p) => p.key === keyOf(item)) || null;
}

module.exports = { inventoryReport, productStatus, keyOf };
