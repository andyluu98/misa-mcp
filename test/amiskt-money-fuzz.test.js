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
// Phan bo: khong chep thuat toan cua src, chi kiem bat bien. Tong bang so goc, khong am, khong vuot tran, moi dong lech so chia deu khong qua muc lam tron.
function sound(total, parts, w, k, cap, at) {
  const all = sum(w), step = q(1).div(10 ** k), most = Math.max(1, w.length / 2);
  assert.equal(sum(parts).sub(total).n, 0n, `tong phan bo ${at}`);
  parts.forEach((x, i) => { assert.ok(x.n >= 0n && (!cap || cap[i].sub(x).n >= 0n), `phan bo am hoac vuot tran ${at}`); assert.ok(Math.abs(x.sub(q(total).mul(w[i]).div(all)).div(step).v) <= most + 1e-9, `phan bo lech ${at}`); });
  return parts;
}
// `got`: cac dong MCP dien, chi dung de lay phan bo (sau khi kiem bat bien); moi so khac tinh lai tu dau vao.
function expected(p, got, at = "") {
  const k = p.usd ? 2 : 0, net = p.type === 14 || p.type === 16, hq = p.hq || p.rate;
  const L = p.lines.map((l) => { const oc = q(l.quantity).mul(l.unit_price).r(k); return { l, oc, a: oc.mul(p.rate).r(), cut: Z, fee: Z, early: Z }; });
  const paid = L.map((x, i) => ({ x, g: got[i] })).filter(({ x }) => x.oc.n), take = (f) => paid.map(({ g }) => q(g[f] || 0));
  if (p.kind === 3) sound(p.total, net ? paid.map(({ x, g }) => x.oc.sub(g.amount_oc)) : take("discount_amount_oc"), paid.map(({ x }) => x.oc), k, paid.map(({ x }) => x.oc), at).forEach((x, i) => { paid[i].x.cut = x; });
  if (p.kind === 1 || p.kind === 2) for (const x of L) x.cut = x.oc.mul(p.kind === 1 ? x.l.discount_rate || 0 : p.pc).div(100).r(k);
  if (p.freight) sound(p.freight, take("freight_amount"), paid.map(({ x }) => x.a), 0, null, at).forEach((x, i) => { paid[i].x.fee = x; });
  if (p.custom) sound(p.custom, take("import_charge_amount"), paid.map(({ x }) => x.a), 0, null, at).forEach((x, i) => { paid[i].x.early = x; });
  const lines = L.map((x) => {
    const cut = x.cut.mul(p.rate).r(), noc = x.oc.sub(x.cut), na = x.a.sub(cut), vr = Math.max(x.l.vat_rate, 0), feeOc = q(x.l.import_charge_before_custom_amount_oc || 0), env = q(x.l.environmental_tax_amount || 0);
    let vat = na.mul(vr).div(100).r(), voc = noc.mul(vr).div(100).r(k), tax = Z, more = {};
    if (p.importing) {
      const price = (hq === p.rate ? na : noc.mul(hq).r()).add(feeOc.mul(hq).r()).add(x.early), nk = price.mul(x.l.import_tax_rate).div(100).r(), sct = price.add(nk).mul(x.l.special_consume_tax_rate || 0).div(100).r(), base = price.add(nk).add(sct).add(env);
      tax = nk.add(sct).add(env); vat = base.mul(vr).div(100).r(); voc = base.mul(vr).div(100).div(p.rate).r(k); more = { import_tax_rate_price: price, import_tax_amount: nk, import_tax_amount_oc: nk.div(p.rate).r(k), special_consume_tax_amount: sct };
    }
    return { amount_oc: net ? noc : x.oc, amount: net ? na : x.a, ...(net ? {} : { discount_amount_oc: x.cut, discount_amount: cut }), vat_amount_oc: voc, vat_amount: vat, ...more, ...(p.type === 18 ? { inward_amount: na.add(tax).add(x.fee).add(x.early).add(feeOc.mul(p.rate).r()) } : {}) };
  });
  const S = (f) => sum(lines.map((x) => x[f] || Z)), head = {};
  for (const x of ["", "_oc"]) Object.assign(head, { [`total_sale_amount${x}`]: S(`amount${x}`), [`total_vat_amount${x}`]: S(`vat_amount${x}`), [`total_amount${x}`]: S(`amount${x}`).sub(S(`discount_amount${x}`)).add(p.importing ? Z : S(`vat_amount${x}`)), ...(net ? {} : { [`total_discount_amount${x}`]: S(`discount_amount${x}`) }) });
  return { lines, head: Object.fromEntries(Object.entries(head).map(([f, x]) => [f, x.v])) };
}

// ---- Sinh chung tu
let seed = 20261231;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const pick = (l) => l[Math.floor(rnd() * l.length)];
function plan(small = true) {
  const type = pick([10, 11, 12, 13, 14, 16, 17, 18, 18, 18, 20, 21]), usd = rnd() < 0.4, importing = type === 18 && rnd() < 0.5, kind = pick([0, 1, 2, 3]), custom = importing && rnd() < 0.4 ? pick([700, 50001]) : 0;
  const lines = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => ({ quantity: pick([1, 2, 3, 7, 10, 1.25, 33.333]), unit_price: usd ? pick([...(small ? [0.77, 1] : []), 12.345, 199.99, 1500]) : pick([...(small ? [1, 17, 99.5] : []), 1000, 33333, 1234567]), vat_rate: pick([-1, 0, 5, 8, 10]), ...(kind === 1 ? { discount_rate: pick([2.5, 5, 10, 33.33]) } : {}),
    ...(importing ? { import_tax_rate: pick([0, 5, 12.5, 20]), ...(rnd() < 0.3 ? { special_consume_tax_rate: 65 } : {}), ...(rnd() < 0.3 ? { environmental_tax_amount: 4000 } : {}), ...(usd && !custom && rnd() < 0.4 ? { import_charge_before_custom_amount_oc: pick([1, 12.34]) } : {}) } : {}) }));
  if ([7, 8, 11, 12, 13, 20].includes(type) && rnd() < 0.3) lines.push({ quantity: 2, unit_price: 0, vat_rate: 10, is_promotion: true });
  const worth = lines.reduce((a, l) => a + l.quantity * l.unit_price, 0), rate = usd ? pick([25350, 25412.5, 23187.37]) : 1;
  return { type, usd, importing, kind, rate, ...(usd && importing && rnd() < 0.5 ? { hq: pick([24000, 25100]) } : {}), lines, pc: pick([3.5, 5, 33.33]), total: usd ? Math.max(0.01, +(worth / 9).toFixed(2)) : Math.max(1, Math.round(worth / 9)), ...(type === 18 && rnd() < 0.4 ? { freight: pick([7, 333, 50001]) } : {}), ...(custom ? { custom } : {}) };
}
const ID = "33333333-3333-4333-8333-33333333333";
const items = [{ inventory_item_id: `${ID}1`, inventory_item_code: "SP", inventory_item_name: "SP", inventory_item_type: 0, unit_id: `${ID}2`, unit_name: "Cái", unit_list: "[]" }];
const dict = async (t, take, skip) => (t === 2 ? items.slice(skip, skip + take) : []);
const build = (p) => ({ voucher: [{ voucher_type: p.type, branch_id: ID + "9", org_refid: "66666666-6666-4666-8666-666666666666", refdate: "2026-12-31", reftype: p.importing ? 318 : p.type === 18 ? 302 : undefined, currency_id: p.usd ? "USD" : "VND", exchange_rate: p.rate, include_invoice: 1, include_voucher: 1, pu_invoice: [14, 16, 18].includes(p.type) ? { inv_no: "1", inv_date: "2026-12-31" } : undefined,
  ...(p.kind ? { discount_type: p.kind } : {}), ...(p.kind === 2 ? { [[17, 18].includes(p.type) ? "discount_by_invoice_rate" : "discount_rate_voucher"]: p.pc } : {}), ...(p.kind === 3 ? { total_discount_amount_oc: p.total } : {}), ...(p.freight ? { total_freight_amount: p.freight } : {}), ...(p.custom ? { total_custom_before_amount: p.custom } : {}),
  detail: p.lines.map((l) => ({ inventory_item_code: "SP", unit_name: "Cái", ...(p.hq ? { import_charge_exchange_rate: p.hq } : {}), ...l })) }] });
const money = (v) => [v, ...v.detail].map((o) => Object.entries(o).filter(([k, x]) => /amount|price|rate|quantity/.test(k) && typeof x !== "object").sort());
const clean = (b) => JSON.parse(JSON.stringify(b));
const send = async (b) => (await prepareBody("/amiskt/v1/save", clean(b), dict)).body;

const near = (a, b) => Math.abs(Number(a ?? 0) - b) < 1e-6 * Math.max(1, Math.abs(b) / 1e6);
test("ngau nhien: moi so tien dien ra bang bo tinh tham chieu; gui lai ban xem truoc khong doi", async () => {
  for (let n = 0; n < 700; n++) {
    const p = plan(), v = (await send(build(p))).voucher[0], at = JSON.stringify(p), want = expected(p, v.detail, at);
    want.lines.forEach((x, i) => { for (const [k, y] of Object.entries(x)) assert.ok(near(v.detail[i][k], y.v), `${k} dong ${i + 1}: ${v.detail[i][k]} khac ${y.v} ${at}`); });
    for (const [k, y] of Object.entries(want.head)) assert.ok(Math.abs(Number(v[k] ?? 0) - y) < 0.006, `${k}: ${v[k]} khac ${y} ${at}`);
    if ([14, 16].includes(p.type)) for (const d of v.detail) assert.ok(Math.abs(d.unit_price * d.quantity - d.amount_oc) <= (p.usd ? 0.01 : 1), `don gia sau chiet khau ${d.unit_price} ${at}`);
    assert.deepEqual(money((await send({ voucher: [v] })).voucher[0]), money(v), at);
  }
});
test("ngau nhien: phieu ke toan tu tinh du va dung, theo cac cach lam tron thong dung, khong bi chan", async () => {
  for (let n = 0; n < 500; n++) {
    const p = plan(false), at = JSON.stringify(p), want = expected(p, (await send(build(p))).voucher[0].detail), net = [14, 16].includes(p.type), b = clean(build(net ? { ...p, kind: 0 } : p)), v = b.voucher[0], byTotal = n % 2;
    want.lines.forEach((x, i) => { const d = v.detail[i]; for (const [k, y] of Object.entries(x)) d[k] = y.v; if (net) { delete d.unit_price; delete d.discount_rate; } });
    Object.assign(v, want.head);
    // Cach thu hai: tong quy doi = tong nguyen te x ty gia, khong cong tu cac dong
    if (byTotal) for (const k of Object.keys(want.head)) if (!/_oc$/.test(k)) v[k] = Math.round(want.head[`${k}_oc`] * p.rate);
    const r = await prepareBody("/amiskt/v1/save", clean(b), dict).catch((e) => assert.fail(`${e.message} ${at}`));
    assert.deepEqual(r.notes.filter((x) => /đang ghi/.test(x)), [], at);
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
