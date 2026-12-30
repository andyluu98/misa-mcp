// Chung tu ngau nhien (hat giong co dinh), so tien MCP dien ra phai bang bo tinh tham chieu doc lap dung so huu ti BigInt.
import "./no-network.js";
import test from "node:test";
import assert from "node:assert/strict";
const { prepareBody } = await import("../src/amiskt-guard.js");

// ---- Bo tinh tham chieu: khong dung ham nao cua src
const gcd = (a, b) => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a || 1n; };
class Q {
  constructor(n, d = 1n) { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); this.n = n / g; this.d = d / g; }
  static of(x) { if (x instanceof Q) return x; const [a, b = ""] = String(x).split("."); return new Q(BigInt(a + b), 10n ** BigInt(b.length)); }
  add(o) { o = Q.of(o); return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { return this.add(Q.of(o).mul(-1)); }
  mul(o) { o = Q.of(o); return new Q(this.n * o.n, this.d * o.d); }
  div(o) { o = Q.of(o); return new Q(this.n * o.d, this.d * o.n); }
  r(k = 0) { const p = 10n ** BigInt(k), n = this.n * p * 2n + (this.n < 0n ? -this.d : this.d); return new Q(n / (2n * this.d), p); }
  get v() { return Number(this.n) / Number(this.d); }
}
const q = Q.of, Z = q(0), sum = (l) => l.reduce((a, b) => a.add(b), Z);
function split(total, w, k, cap) {
  const all = sum(w), last = w.length - 1, out = w.slice(0, last).map((x) => q(total).mul(x).div(all).r(k));
  out.push(q(total).sub(sum(out)));
  if (out[last].n >= 0n && (!cap || cap[last].sub(out[last]).n >= 0n)) return out;
  let run = Z, done = Z;
  return w.map((x, i) => { run = run.add(x); const upto = i === last ? q(total) : q(total).mul(run).div(all).r(k), part = upto.sub(done); done = upto; return part; });
}
function expected(p) {
  const k = p.usd ? 2 : 0, net = p.type === 14 || p.type === 16;
  const L = p.lines.map((l) => { const oc = q(l.quantity).mul(l.unit_price).r(k); return { l, oc, a: oc.mul(p.rate).r(), cut: Z, fee: Z, early: Z }; });
  const third = p.kind === 3 ? split(p.total, L.map((x) => x.oc), k, L.map((x) => x.oc)) : [];
  L.forEach((x, i) => { x.cut = p.kind === 1 ? x.oc.mul(x.l.discount_rate).div(100).r(k) : p.kind === 2 ? x.oc.mul(p.pc).div(100).r(k) : third[i] || Z; });
  if (p.freight) split(p.freight, L.map((x) => x.a), 0).forEach((x, i) => { L[i].fee = x; });
  if (p.custom) split(p.custom, L.map((x) => x.a), 0).forEach((x, i) => { L[i].early = x; });
  const lines = L.map((x) => {
    const cut = x.cut.mul(p.rate).r(), noc = x.oc.sub(x.cut), na = x.a.sub(cut), vr = Math.max(x.l.vat_rate, 0);
    let vat = na.mul(vr).div(100).r(), voc = noc.mul(vr).div(100).r(k), tax = Z;
    if (p.importing) { const price = na.add(x.early), nk = price.mul(x.l.import_tax_rate).div(100).r(), sct = price.add(nk).mul(x.l.special_consume_tax_rate || 0).div(100).r(), base = price.add(nk).add(sct); tax = nk.add(sct); vat = base.mul(vr).div(100).r(); voc = base.mul(vr).div(100).div(p.rate).r(k); }
    return { amount_oc: net ? noc : x.oc, amount: net ? na : x.a, ...(net ? {} : { discount_amount_oc: x.cut, discount_amount: cut }), vat_amount_oc: voc, vat_amount: vat, ...(p.type === 18 ? { inward_amount: na.add(tax).add(x.fee).add(x.early) } : {}), pay: p.importing ? na : na.add(vat) };
  });
  return { lines, total: sum(lines.map((x) => x.pay)) };
}

// ---- Sinh chung tu
let seed = 20261231;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const pick = (l) => l[Math.floor(rnd() * l.length)];
function plan() {
  const type = pick([10, 11, 12, 13, 14, 16, 17, 18, 18, 18, 20, 21]), usd = rnd() < 0.4, importing = type === 18 && rnd() < 0.5, kind = pick([0, 1, 2, 3]);
  const lines = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => ({ quantity: pick([1, 2, 3, 7, 10, 1.25, 33.333]), unit_price: usd ? pick([1, 0.77, 12.345, 199.99, 1500]) : pick([17, 99.5, 1000, 33333, 1234567]), vat_rate: pick([-1, 0, 5, 8, 10]), ...(kind === 1 ? { discount_rate: pick([2.5, 5, 10, 33.33]) } : {}), ...(importing ? { import_tax_rate: pick([0, 5, 12.5, 20]), ...(rnd() < 0.3 ? { special_consume_tax_rate: 65 } : {}) } : {}) }));
  const worth = lines.reduce((a, l) => a + l.quantity * l.unit_price, 0);
  return { type, usd, importing, kind, rate: usd ? pick([25350, 25412.5, 23187.37]) : 1, lines, pc: pick([3.5, 5, 33.33]), total: usd ? Math.max(0.01, +(worth / 9).toFixed(2)) : Math.max(1, Math.round(worth / 9)), ...(type === 18 && rnd() < 0.4 ? { freight: pick([7, 333, 50001]) } : {}), ...(importing && rnd() < 0.5 ? { custom: pick([700, 50001]) } : {}) };
}
const ID = "33333333-3333-4333-8333-33333333333";
const items = [{ inventory_item_id: `${ID}1`, inventory_item_code: "SP", inventory_item_name: "SP", inventory_item_type: 0, unit_id: `${ID}2`, unit_name: "Cái", unit_list: "[]" }];
const dict = async (t, take, skip) => (t === 2 ? items.slice(skip, skip + take) : []);
const build = (p) => ({ voucher: [{ voucher_type: p.type, branch_id: ID + "9", org_refid: "66666666-6666-4666-8666-666666666666", refdate: "2026-12-31", reftype: p.importing ? 318 : p.type === 18 ? 302 : undefined, currency_id: p.usd ? "USD" : "VND", exchange_rate: p.rate, include_invoice: 1, include_voucher: 1, pu_invoice: [14, 16, 18].includes(p.type) ? { inv_no: "1", inv_date: "2026-12-31" } : undefined,
  ...(p.kind ? { discount_type: p.kind } : {}), ...(p.kind === 2 ? { [[17, 18].includes(p.type) ? "discount_by_invoice_rate" : "discount_rate_voucher"]: p.pc } : {}), ...(p.kind === 3 ? { total_discount_amount_oc: p.total } : {}), ...(p.freight ? { total_freight_amount: p.freight } : {}), ...(p.custom ? { total_custom_before_amount: p.custom } : {}),
  detail: p.lines.map((l) => ({ inventory_item_code: "SP", unit_name: "Cái", ...l })) }] });
const money = (v) => [v, ...v.detail].map((o) => Object.entries(o).filter(([k, x]) => /amount|price|rate|quantity/.test(k) && typeof x !== "object").sort());
const clean = (b) => JSON.parse(JSON.stringify(b));
const send = async (b) => (await prepareBody("/amiskt/v1/save", clean(b), dict)).body;

test("ngau nhien: moi so tien dien ra bang bo tinh tham chieu; gui lai ban xem truoc khong doi", async () => {
  for (let n = 0; n < 600; n++) {
    const p = plan(), out = await send(build(p)), v = out.voucher[0], want = expected(p), at = JSON.stringify(p);
    want.lines.forEach(({ pay, ...x }, i) => { for (const [k, y] of Object.entries(x)) assert.ok(Math.abs(Number(v.detail[i][k] ?? 0) - y.v) < 1e-6 * Math.max(1, Math.abs(y.v) / 1e6), `${k} dong ${i + 1}: ${v.detail[i][k]} khac ${y.v} ${at}`); });
    assert.ok(Math.abs(v.total_amount - want.total.v) < 0.01, `total_amount ${v.total_amount} khac ${want.total.v} ${at}`);
    if (![14, 16].includes(p.type)) assert.deepEqual(money((await send(out)).voucher[0]), money(v), at);
  }
});
test("ngau nhien: xem truoc xong sua mot dau vao, giu so cu thi khong bao gio qua im lang", async () => {
  let bat = 0;
  for (let n = 0; n < 400; n++) {
    const p = plan(), out = clean(await send(build(p))), d = out.voucher[0].detail[0], keys = ["quantity", "unit_price", ...(d.vat_rate > 0 ? ["vat_rate"] : []), ...(p.kind === 1 && ![14, 16].includes(p.type) ? ["discount_rate"] : []), ...(d.import_tax_rate > 0 ? ["import_tax_rate"] : [])], k = pick(keys);
    if (num(d.amount) < 1000 || num(d.amount_oc) < 1) continue;
    d[k] = num(d[k]) * 2; if (k === "quantity") delete d.main_quantity; if (k === "unit_price") delete d.main_unit_price; bat++;
    const r = await prepareBody("/amiskt/v1/save", out, dict).catch((e) => ({ notes: [e.message] }));
    assert.match(r.notes.join("\n"), /đang ghi|không khớp/, `${k} ${JSON.stringify(p)}`);
  }
  assert.ok(bat > 200);
});
function num(x) { return Number(x || 0); }
