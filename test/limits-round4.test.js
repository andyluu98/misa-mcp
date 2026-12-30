// Vong tan cong thu hai: tai khoan ngan hang, phong ban, ma CRM trung, truong tham chieu, kho CRM, so chung tu da gui, lenh quan tri.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startAll } from "./server-helpers.js";
import { startMcp, ROOT } from "./helpers.js";
import { misa, reply, ORG, BANKS, A, B, C, CN1, CN2, SECRET, g } from "./limits-fixture.js";
import { crm, crmReply, resetCrm, AN, BINH, K1, K2 } from "./crm-fixture.js";

let S, run;
const WRAP = misa.wrap, ZERO = "00000000-0000-0000-0000-000000000000";
before(async () => { S = await startAll(); ({ run } = await import("../src/admin.js")); });
after(async () => { await S?.close(); });
beforeEach(() => { misa.mode = "dung"; misa.wrap = WRAP; resetCrm(); S.stub.reply = (u, b, m) => crmReply(u, b, m) ?? reply(u, b); });
const L1 = { san_pham: "AMISKT", kho: [A], chi_nhanh: [CN1] }, L2 = { ...L1, chi_nhanh: [CN1, CN2] };
const join = async (vai_tro, gh, opt) => { const u = S.add(vai_tro); if (gh) S.store.setLimit(u.id, gh); return { ...u, ...(await S.connect(u.code, opt)) }; };
const call = (c, id, body, more) => c.call("misa_call_endpoint", { id, body, ...more });
const save = (c, v, more) => call(c, "AMISKT:40", { voucher: [v] }, more);
const sent = () => S.stub.hits.filter((h) => /\/save$/.test(h.url));
const go = async (c, id, body) => { const p = await call(c, id, body); assert.equal(p.needs_confirmation, true, JSON.stringify(p).slice(0, 500)); return call(c, id, body, { confirm_token: p.confirm_code }); };
const send = async (c, v) => { const r = await go(c, "AMISKT:40", { voucher: [v] }); assert.equal(r.http_status, 200, JSON.stringify(r)); return JSON.parse(sent().at(-1).body).voucher[0]; };
const no = async (c, v, re) => { const n = sent().length, r = await save(c, v); assert.equal(r.denied, true, JSON.stringify([v, r]).slice(0, 600)); assert.match(r.error, re); assert.ok(!JSON.stringify(r).includes(SECRET)); assert.equal(sent().length, n); };
const line = (x) => ({ inventory_item_code: "VT1", quantity: 1, unit_name: "Kg", stock_code: A.ma, ...x });
const thu = (d, x) => ({ voucher_type: 5, detail: [{ amount: 1, debit_account: "111", credit_account: "131", ...d }], ...x });
const ban = (d, x) => ({ voucher_type: 13, detail: [line(d)], ...x });
const crmW = (c, n, body) => call(c, `AMISCRM:${n}`, body);
const crmNo = async (c, n, body, re = /./) => { const k = crm.sent.length, r = await crmW(c, n, body); assert.equal(r.denied, true, JSON.stringify([body, r]).slice(0, 400)); assert.match(r.error, re); assert.equal(crm.sent.length, k); return r; };
async function cmd(...argv) {
  const keep = process.stdout.write; let text = "";
  process.stdout.write = function (s, ...a) { if (typeof s !== "string") return keep.call(this, s, ...a); text += s; return true; };
  try { return { code: await run(argv, S.store), text }; } catch (e) { return { code: 1, text, error: e.message }; } finally { process.stdout.write = keep; }
}
const gh = (id) => S.store.get(id).gioi_han;

test("1. tai khoan ngan hang: chi tai khoan MISA ghi ro thuoc chi nhanh duoc giao moi qua, o dau phieu, o dong, moi tien to", async () => {
  const c = await join("ke-toan-truong", L1), re = /tài khoản ngân hàng.*Bỏ trống mọi trường bank_\*, kế toán chọn/;
  for (const b of [{ bank_account_id: g(501) }, { bank_account_number: "TK1" }, { bank_account_id: g(501).toUpperCase(), bank_account_number: "TK1", bank_name: "bất kỳ" }, { bank_account_id: g(503) }, { bank_account_id: g(507) }, { debit_bank_account: "TK1" }, { bank_account_id: ZERO }, { bank_account_id: null, bank_name: "" }]) for (const v of [thu(b), thu({}, b)]) assert.equal((await save(c, v)).needs_confirmation, true, JSON.stringify(b));
  assert.equal((await send(c, thu({ bank_account_id: ZERO }))).detail[0].bank_account_id, undefined);
  assert.equal((await save(c, { voucher_type: 3, account_object_bank_account: "CUA-DOI-TAC", detail: [{ amount: 1 }] })).needs_confirmation, true);
  for (const b of [{ bank_account_id: g(502) }, { bank_account_number: "TK2" }, { bank_account_id: g(504) }, { bank_account_id: g(505) }, { bank_account_id: g(506) }, { bank_account_id: "la" }, { bank_account_id: g(501), bank_account_number: "TK2" }, { bank_account_id: g(501), bank_account_number: "TK3" }, { bank_name: "NH" }, { bank_code: "x" }, { debit_bank_account: "TK2" }, { bank_account_id: g(501), debit_bank_account: "TK2" }]) for (const v of [thu(b), thu({}, b)]) await no(c, v, re);
  await no(c, ban({}, { sa_invoice: { bank_account_id: g(502) } }), re);
  const k = await join("thu-kho", { san_pham: "AMISKT", kho: [A] }); await no(k, { voucher_type: 7, detail: [line({ bank_account_id: g(501) })] }, re);
  await c.close(); await k.close();
});
test("1. danh muc ngan hang rong hoac khong doc duoc thi chan; chi nhanh cua tai khoan doi trong luc cho xac nhan thi khong gui", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 100000 }); // bo ban nho dem cua bai truoc
  const c = await join("ke-toan-truong", L1), keep = [...BANKS], v = thu({ bank_account_id: g(501) });
  try {
    BANKS.length = 0; await no(c, v, /Bỏ trống mọi trường bank_/); t.mock.timers.tick(61000);
    const real = S.stub.reply; S.stub.reply = (u, b, m) => (/get_dictionary/.test(u) && JSON.parse(b).data_type === 8 ? { Success: false } : real(u, b, m));
    await no(c, v, /Bỏ trống mọi trường bank_/); S.stub.reply = real;
    BANKS.push(...keep); const p = await save(c, v); assert.equal(p.needs_confirmation, true); BANKS[0] = { ...keep[0], branch_id: CN2.id }; t.mock.timers.tick(61000);
    const n = sent().length; assert.equal((await save(c, v, { confirm_token: p.confirm_code })).denied, true); assert.equal(sent().length, n);
  } finally { BANKS.splice(0, BANKS.length, ...keep); t.mock.timers.tick(61000); }
  await c.close();
});
test("13. phong ban cua chi nhanh duoc giao thi qua; cua chi nhanh khac, id va ma lech nhau, khong co, khong tra duoc thi chan", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 400000 });
  const c = await join("ke-toan-truong", L1), P = { organization_unit_id: g(90), organization_unit_code: "PKD", organization_unit_name: "Phòng kinh doanh" };
  for (const d of [P, { organization_unit_code: "PKD" }, { organization_unit_id: g(90) }, { organization_unit_id: CN1.id }]) assert.equal((await save(c, thu(d))).needs_confirmation, true, JSON.stringify(d));
  for (const d of [{ organization_unit_code: "PKD2" }, { organization_unit_id: g(91) }, { organization_unit_id: CN2.id }, { organization_unit_id: g(90), organization_unit_code: "PKD2" }, { organization_unit_id: CN1.id, organization_unit_code: "PKD" }, { organization_unit_code: "khong-co" }]) await no(c, thu(d), /phòng ban thuộc chi nhánh/);
  await no(c, thu({ organization_unit_name: "Phòng kinh doanh" }), /chỉ ghi/); await no(c, thu({ branch_id: g(90) }), /chi nhánh/); // phong ban khong thay duoc branch_id
  ORG.push({ organization_unit_id: g(92), organization_unit_code: "PKD", organization_unit_name: "Trùng mã", branch_id: CN2.id }); t.mock.timers.tick(61000);
  try { await no(c, thu({ organization_unit_code: "PKD" }), /phòng ban/); } finally { ORG.pop(); }
  t.mock.timers.tick(61000); const real = S.stub.reply; S.stub.reply = (u, b, m) => (/get_dictionary/.test(u) && JSON.parse(b).data_type === 6 ? { Success: false } : real(u, b, m));
  await no(c, thu(P), /Không đọc được danh mục cơ cấu tổ chức/); await c.close();
});
test("7. id toan so 0 la bo trong: bo khoi noi dung gui, phieu con lay chi nhanh cua chung tu", async () => {
  const c = await join("ke-toan-truong", L1);
  for (const k of ["in_outward", "sa_invoice"]) for (const x of [ZERO, "-".repeat(36), "0".repeat(36)]) { const v = await send(c, ban({ stock_id: ZERO, from_stock_id: ZERO }, { [k]: { branch_id: x } })); assert.equal(v[k].branch_id, CN1.id); assert.ok(!JSON.stringify(v).includes(ZERO)); assert.ok(!JSON.stringify(v).includes(x)); }
  assert.equal((await send(c, ban({}, { branch_id: ZERO }))).branch_id, CN1.id);
  for (const x of ["0", "-", "0".repeat(35), "0".repeat(37)]) { await no(c, ban({}, { sa_invoice: { branch_id: x } }), /chi nhánh/); await no(c, ban({ stock_id: x }), /kho/); }
  for (const x of [ZERO, "-".repeat(36)]) await no(c, { voucher_type: 7, detail: [{ inventory_item_code: "VT1", quantity: 1, stock_id: x }] }, /chưa ghi rõ kho/);
  // Dong MISA tra ve: chi dung GUID toan so 0 moi la bo trong.
  const real = S.stub.reply; for (const [x, con] of [[ZERO, 1], ["-".repeat(36), 0], ["0".repeat(36), 0]]) { S.stub.reply = (u, b, m) => (/balance/.test(u) ? misa.wrap([{ stock_id: A.id, branch_id: CN1.id, to_stock_id: x }]) : real(u, b, m)); assert.equal((await c.call("misa_read_endpoint", { id: "AMISKT:44", body: {} })).response.Data.length, con, x); }
  await c.close();
});
test("8. hop dong, don hang, hoa don mua, chung tu goc: chan nhu tham chieu chung tu khac", async () => {
  const c = await join("ke-toan-truong", L1);
  for (const f of ["contract_id", "contract_code", "pu_contract_id", "pu_contract_code", "contract_detail_id", "order_id", "order_code", "order_no", "sa_order_no", "orderid", "pu_voucher_inv_no", "pu_voucher_inv_date", "pu_voucher_inv_series", "loan_agreement_refno", "confronting_ref_no", "refid_ref", "ref_ids", "parent_ref", "crm_id", "quote_refid"]) await no(c, ban({ [f]: "x" }), /trỏ tới chứng từ khác/);
  for (const f of ["contract_code", "adjust_refid", "adjust_inv_no", "transaction_id", "einvoice_transaction_id", "inv_id"]) await no(c, ban({}, { [f]: "x" }), /trỏ tới chứng từ khác/);
  assert.equal((await save(c, ban({ inv_no: "0001", sort_order: 1 }, { refno_finance: "BH1", ca_refno_finance: "PT1" }))).needs_confirmation, true);
  assert.equal((await save(c, { voucher_type: 8, contract_code: "HĐ 12", order_no: "LĐ 3", detail: [line()] })).needs_confirmation, true); // chu in tren phieu xuat
  await no(c, { voucher_type: 7, contract_code: "x", detail: [line()] }, /trỏ tới/); await c.close();
});
test("14. nhieu chi nhanh: branch_code suy ra dung branch_id; ma ngoai pham vi, chi co ten thi khong dien chi nhanh mac dinh", async () => {
  const c = await join("ke-toan-truong", L2), d = await join("ke-toan-truong", L1);
  assert.equal((await send(c, thu({}, { branch_code: "CN2" }))).branch_id, CN2.id); assert.equal((await send(c, thu({}, { branch_code: "CN1", branch_id: ZERO }))).branch_id, CN1.id);
  for (const x of [{ branch_code: "CN9" }, { branch_code: "cn2" }, { branch_name: CN2.ten }]) await no(c, thu({}, x), /branch_id/);
  await no(d, thu({}, { branch_code: "CN2" }), /branch_id/); await no(c, thu({}, { branch_code: "CN2", branch_id: CN1.id }), /chi nhánh/);
  const v = await send(c, ban({}, { in_outward: { note: "x" } })); assert.equal(v.branch_id, CN1.id); assert.equal(v.in_outward.branch_id, CN1.id); // chi nhanh mac dinh cua may chu: phieu con theo cung
  await c.close(); await d.close();
});

test("2, 3, 4. ma trung: chi bao sau khi dong y, loi chung chung; PUT kiem nhu them moi, tru chinh no; CRM khong tra danh sach rong hop le thi chan", async () => {
  let c = await join("kinh-doanh", { phu_trach: [AN] });
  const refuse = async (n, body) => { const k = crm.sent.length, r = await go(c, `AMISCRM:${n}`, body); assert.equal(r.denied, true, JSON.stringify([body, r]).slice(0, 400)); assert.equal(crm.sent.length, k); return r.error; };
  const e = [await refuse(18, [{ id: "50", account_number: "KH51" }]), await refuse(17, [{ account_number: "KH51" }]), await refuse(17, [{ account_number: "KH50" }]), await refuse(17, [{ account_number: "kh51" }])];
  assert.equal(new Set(e).size, 1); assert.ok(!/KH5|người khác|tồn tại/.test(e[0]), e[0]);
  crm.one = () => ({ success: false }); assert.equal(await refuse(17, [{ account_number: "MOI" }]), e[0]); crm.one = null;
  assert.match(await refuse(17, [{ account_number: "MOI" }]), /Đã bị từ chối nhiều lần/); // qua 5 lan trong mot gio
  assert.equal((await go(c, "AMISCRM:17", [{ account_name: "Không ghi mã" }])).http_status, 200);
  c = await join("kinh-doanh", { phu_trach: [AN] });
  assert.equal((await go(c, "AMISCRM:18", [{ id: "50", account_number: "KH50" }])).http_status, 200); assert.equal((await go(c, "AMISCRM:18", [{ id: "50", account_number: "MOI7" }])).http_status, 200);
  for (let i = 0; i < 6; i++) assert.equal((await go(c, "AMISCRM:17", [{ account_number: `TOT${i}` }])).http_status, 200); // ma dung duoc khong tinh la bi tu choi
  assert.match(await refuse(24, [{ id: "50", sale_order_no: "DH51" }]), /sale_order_no/); assert.match(await refuse(12, [{ id: "50", contact_code: "LH51" }]), /contact_code/);
  c = await join("kinh-doanh", { phu_trach: [AN] });
  for (const f of ["<html>", { success: true, data: "x" }, { success: true, data: null }, { success: true }, { data: [] }]) { crm.one = () => f; await refuse(17, [{ account_number: "MOI" }]); }
  await c.close();
});
test("3. gui dong thoi nhieu ma: van chi biet toi da 5 ma trong mot gio, sau mot gio dung lai duoc", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 800000 });
  const c = await join("kinh-doanh", { phu_trach: [AN] }), body = (i) => [{ account_number: `KH${i}` }], codes = [];
  for (let i = 51; i < 63; i++) codes.push([i, (await crmW(c, 17, body(i))).confirm_code]);
  const r = await Promise.all(codes.map(([i, k]) => call(c, "AMISCRM:17", body(i), { confirm_token: k })));
  assert.equal(r.filter((x) => /không dùng được hoặc chưa kiểm được/.test(x.error)).length, 5); assert.equal(r.filter((x) => /nhiều lần/.test(x.error)).length, 7); assert.equal(crm.sent.length, 0);
  t.mock.timers.tick(3601000); assert.equal((await go(c, "AMISCRM:17", [{ account_number: "MOI" }])).http_status, 200); await c.close();
});
test("5. moi truong tro toi khach hang, lien he, don hang deu kiem; ten la, ma co ky tu an, khoang trang, trung trong lo bi chan", async () => {
  const c = await join("kinh-doanh", { phu_trach: [AN] }), dh = (x) => [{ sale_order_no: "MOI", ...x }];
  for (const x of [{ account_name: "KH50", billing_account: "KH150", contact_name: "LH50", billing_contact: "LH150", shipping_contact_name: "LH50", parent_name: "DH50" }, { sale_order_product_mappings: [{ product_code: "A", sort_order: 1, quantity_ordered: 2 }], is_paid: true }]) assert.equal((await crmW(c, 23, dh(x))).needs_confirmation, true, JSON.stringify(x));
  for (const k of ["account_name", "billing_account"]) await crmNo(c, 23, dh({ [k]: "KH51" }), /không tìm thấy khách hàng/);
  for (const k of ["contact_name", "billing_contact", "shipping_contact_name"]) await crmNo(c, 23, dh({ [k]: "LH51" }), /không tìm thấy liên hệ/);
  for (const x of [{ account_number: "KH51" }, { account_code: "KH51" }, { accountid: "51" }, { contactid: "51" }, { contact_code: "LH51" }, { customer_code: "KH51" }, { parentid: 51 }, { parent_code: "DH51" }, { asyncid: "x" }, { ids: ["51"] }, { account_ids: ["51"] }, { quote_name: "x" }, { opportunity_name: "x" }, { ma_khach_hang: "KH51" }, { ct: [{ account_name: "KH51" }] }, { ct: JSON.stringify([{ sale_order_no: "DH51" }]) }]) await crmNo(c, 23, dh(x), /Bỏ trường này/);
  assert.equal((await crmW(c, 11, [{ contact_code: "M", contact_name: "Lê Hà", account_name: "KH50" }])).needs_confirmation, true);
  for (const n of [11, 12]) await crmNo(c, n, [{ ...(n === 12 ? { id: "50" } : {}), account_name: "KH51" }], /không tìm thấy khách hàng/);
  await crmNo(c, 11, [{ account_number: "KH51" }], /Bỏ trường này/); await crmNo(c, 18, [{ id: "50", parent_account_name: "KH51" }], /không tìm thấy khách hàng/);
  for (const m of ["KH51 ", " KH51", "KH  51", "KH51\u200b", "ＫＨ51", "KH\u00ad51", ["KH51"], { a: 1 }, true]) { await crmNo(c, 17, [{ account_number: m }], /viết liền/); await crmNo(c, 23, dh({ account_name: m })); }
  // Mot khoang trang o giua duoc phep, nhung trung ma bo khoang trang cua nguoi khac thi van khong gui; dung lam lien ket thi phai khop dung.
  const p = await crmW(c, 17, [{ account_number: "KH 51" }]); assert.equal(p.needs_confirmation, true); const sent = crm.sent.length;
  assert.match((await call(c, "AMISCRM:17", [{ account_number: "KH 51" }], { confirm_token: p.confirm_code })).error, /không dùng được hoặc chưa kiểm được/); assert.equal(crm.sent.length, sent);
  await crmNo(c, 23, dh({ account_name: "KH 50" }), /không tìm thấy khách hàng/); await crmNo(c, 17, [{ account_number: "Z 1" }, { account_number: "z1" }], /trùng/);
  await crmNo(c, 17, [{ account_number: "Z1" }, { account_number: "z1" }], /trùng/); await crmNo(c, 18, [{ id: "50", website: "a" }, { id: 50, website: "b" }], /trùng/);
  crm.rows.Customers[50].account_name = "CTX"; await crmNo(c, 23, dh({ account_name: "CTX" }), /không ghi tên/);
  await c.close();
});
test("9. danh sach CRM: thu tu do may chu co dinh, khong nhan orderBy, isDescending", async () => {
  const c = await join("kinh-doanh", { phu_trach: [AN] }), n = S.stub.hits.length;
  for (const q of [{ orderBy: "debt" }, { page: 1, isDescending: false }, { OrderBy: "x" }]) assert.equal((await c.call("misa_read_endpoint", { id: "AMISCRM:14", query: q })).denied, true);
  assert.equal(S.stub.hits.length, n); await c.call("misa_read_endpoint", { id: "AMISCRM:14", query: { page: 1 } });
  for (const h of S.stub.hits.slice(n).filter((x) => /Customers/.test(x.url))) assert.match(h.url, /orderBy=modified_date&isDescending=true/); await c.close();
});
test("6. chi co --kho-crm: don hang, hang hoa CRM an kho ngoai pham vi khi doc, chan khi ghi; phan khac theo vai tro", async () => {
  const c = await join("kinh-doanh", { kho_crm: [K1] }), d = await join("kinh-doanh", { kho_crm: [K1], phu_trach: [AN] }), read = async (q, n, query) => (await q.call("misa_read_endpoint", { id: `AMISCRM:${n}`, query })).response;
  crm.rows.Products = [{ product_code: "SP", default_stock: K2.ten }, { product_code: "SP2", default_stock: K1.ten }]; const ct = [{ stock_name: K1.ten, product_code: "A" }, { stock_name: K2.ten, product_code: "B" }];
  Object.assign(crm.rows.SaleOrders[49], { ct, chuoi: JSON.stringify(ct) });
  for (const q of [c, d]) {
    const r = await read(q, 2, { page: 1 }); assert.deepEqual(r.data, [{ product_code: "SP" }, { product_code: "SP2", default_stock: K1.ten }]);
    const o = (await read(q, 21, { ids: "50" })).data[0]; assert.ok(!JSON.stringify(o).includes(K2.ten)); assert.ok(JSON.stringify(o.ct).includes(K1.ten)); assert.equal(o.ct.length, 2);
    for (const x of [{ stock_name: K2.ten }, { warehouse_name: K2.ten }, { inventory_name: K2.ten }, { stockname: K2.ten }]) await crmNo(q, 23, [{ sale_order_no: "M", sale_order_product_mappings: [x] }], /kho CRM/);
    assert.equal((await crmW(q, 23, [{ sale_order_no: "M", sale_order_product_mappings: [{ stock_name: K1.ten }] }])).needs_confirmation, true);
  }
  assert.equal((await read(c, 14, { page: 1, pageSize: 5 })).data.length, 5); await c.close(); await d.close();
});

test("10. so chung tu da gui: dong hong chi mat dong do, giu ban .hong; tep khong doc duoc thi bat dau lai", async () => {
  const { SentLog } = await import("../src/sent.js"), u = { id: "nv001", tao_luc: "t" }, w = { id: "nv002", tao_luc: "t" }, now = Date.now();
  const make = (text) => { const dir = fs.mkdtempSync(path.join(S.dir, "so-")); fs.writeFileSync(path.join(dir, "chung-tu-da-gui.json"), text); return { dir, hong: () => fs.readdirSync(dir).filter((f) => f.endsWith(".hong")) }; };
  const text = JSON.stringify({ "nv001|t": [["a", now, 7, "1"], "hong", ["b"], [5, now], ["c", now, 7, "2"]], "nv002|t": [["d", now]], "nv003|t": 5 });
  const m = make(text), l = new SentLog(m.dir); assert.deepEqual(l.list(u).map((x) => x.id), ["a", "c"]); assert.deepEqual(l.list(w).map((x) => x.id), ["d"]);
  assert.equal(m.hong().length, 1); assert.equal(fs.readFileSync(path.join(m.dir, m.hong()[0]), "utf8"), text);
  l.add(u, [{ id: "E" }]); assert.deepEqual(new SentLog(m.dir).list(u).map((x) => x.id), ["a", "c", "e"]); assert.equal(m.hong().length, 1);
  const n = make(JSON.stringify({ "nv001|t": [["b"], ["a", now]] })); assert.deepEqual(new SentLog(n.dir).list(u).map((x) => x.id), ["a"]); assert.equal(n.hong().length, 1);
  for (const x of ["{hong", "[]", "null"]) { const q = make(x); assert.deepEqual(new SentLog(q.dir).list(u), []); assert.equal(q.hong().length, 1, x); }
});
test("11. doi-vai-tro lam --cho-xem co hieu luc thi can --xac-nhan", async () => {
  const u = S.add("thu-kho"), v = S.add("thu-kho"); S.store.setLimit(u.id, { san_pham: "AMISKT", kho: [A], cho_xem: ["cong_no", "doi_tuong"] });
  const r = await cmd("doi-vai-tro", `${u.id},${v.id}`, "giam-doc"); assert.equal(r.code, 2, r.error); assert.match(r.text, /CẢ CÔNG TY về: Công nợ/); assert.deepEqual([u, v].map((x) => S.store.get(x.id).vai_tro), ["thu-kho", "thu-kho"]);
  assert.equal((await cmd("doi-vai-tro", v.id, "giam-doc")).code, 0); assert.equal((await cmd("doi-vai-tro", u.id, "giam-doc", "--xac-nhan")).code, 0); assert.equal(S.store.get(u.id).vai_tro, "giam-doc");
  assert.equal((await cmd("doi-vai-tro", u.id, "thu-kho")).code, 0); // thu hep thi khong hoi
});
test("12. --phu-trach ten la hoac CRM khong doc duoc can --xac-nhan; `khong` moi kieu chu; --kho khong khong lang le bo phan nao", async () => {
  const u = S.add("kinh-doanh");
  let r = await cmd("gioi-han", u.id, "--phu-trach", "Tên Lạ"); assert.equal(r.code, 2); assert.match(r.text, /Tên Lạ/); assert.equal(gh(u.id), undefined);
  const keep = crm.wrap; crm.wrap = () => ({ success: false }); r = await cmd("gioi-han", u.id, "--phu-trach", AN); assert.equal(r.code, 2); assert.match(r.text, /không đọc được/); crm.wrap = keep;
  assert.equal((await cmd("gioi-han", u.id, "--phu-trach", AN)).code, 0);
  for (const x of [`khong,${AN}`, `${AN}, Không`]) { r = await cmd("gioi-han", u.id, "--phu-trach", x, "--xac-nhan"); assert.equal(r.code, 1); assert.match(r.error, /đứng một mình/); }
  assert.deepEqual(gh(u.id), { phu_trach: [AN] });
  for (const x of ["KHONG", "Khong", " Không "]) { S.store.setLimit(u.id, { san_pham: "AMISKT", kho: [A], phu_trach: [AN] }, gh(u.id)); r = await cmd("gioi-han", u.id, "--phu-trach", x, "--xac-nhan"); assert.equal(r.code, 0, r.error); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [A] }); }
  S.store.setLimit(u.id, { san_pham: "AMISKT", kho: [A], chi_nhanh: [CN1], cho_xem: ["cong_no"], phu_trach: [AN] }, gh(u.id));
  for (const k of [["--cho-xem", "cong_no"], ["--chi-nhanh", "CN1"]]) { const cu = gh(u.id); r = await cmd("gioi-han", u.id, "--kho", "Khong", ...k, "--xac-nhan"); assert.equal(r.code, 1); assert.match(r.error, /chỉ có nghĩa khi có giới hạn kho/); assert.deepEqual(gh(u.id), cu); }
  r = await cmd("gioi-han", u.id, "--kho", "khong"); assert.equal(r.code, 2); assert.match(r.text, /bỏ luôn chi nhánh CN1 và phần xem cả công ty cong_no/);
  assert.equal((await cmd("gioi-han", u.id, "--kho", "khong", "--xac-nhan")).code, 0); assert.deepEqual(gh(u.id), { phu_trach: [AN] });
});

test("15. kiem thu khong the goi ra ngoai: ket noi trong tien trinh, tien trinh con deu loi; nap src truoc khi dung may chu thi dung ngay", async () => {
  const code = async (p) => { try { await p; return "noi duoc"; } catch (e) { return (e.cause || e).code; } };
  assert.equal(await code(fetch("http://192.0.2.1/")), "ECHANMANG"); assert.equal(await code(fetch("https://192.0.2.1/")), "ECHANMANG");
  for (const a of [[80, "192.0.2.1"], [{ host: "192.0.2.1", port: 80 }]]) assert.equal(await code(new Promise((ok, bad) => net.connect(...a).on("connect", ok).on("error", bad))), "ECHANMANG");
  const node = (js, env) => spawnSync(process.execPath, ["--input-type=module", "-e", js], { cwd: ROOT, encoding: "utf8", timeout: 30000, env });
  for (const env of [undefined, { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }]) assert.match(node('fetch("http://192.0.2.1/").catch((e) => console.log(e.cause.code))', env).stdout, /ECHANMANG/);
  const { MISA_BASE_URL, ...sach } = process.env, r = node('await import("./src/config.js"); const { startAll } = await import("./test/server-helpers.js"); await startAll().catch((e) => { console.log(e.message); process.exit(3); });', sach);
  assert.equal(r.status, 3, r.stderr); assert.match(r.stdout, /Dung kiem thu/);
  await assert.rejects(startMcp({ MISA_BASE_URL: "https://misa.example/apis" }), /Dung kiem thu/);
  for (const f of fs.readdirSync(path.join(ROOT, "test")).filter((x) => x.endsWith(".test.js"))) assert.match(fs.readFileSync(path.join(ROOT, "test", f), "utf8"), /^import .*"\.\/(no-network|helpers|server-helpers)\.js"/m, f);
});
test("CRM: ghi co is_deleted la xoa, can quyen xoa; doanh so khong ghi cho nguoi ngoai nhom", async () => {
  const c = await join("kinh-doanh"), n = crm.sent.length;
  for (const x of [{ is_deleted: true }, { Is_Deleted: 1 }, { isDeleted: "true" }, { them: { is_deleted: true } }, { them: JSON.stringify([{ is_deleted: true }]) }]) {
    const r = await crmW(c, 18, [{ id: 1, ...x }]); assert.equal(r.denied, true, JSON.stringify([x, r]).slice(0, 300)); assert.match(r.error, /không có quyền xóa/);
  }
  assert.equal((await crmW(c, 18, [{ id: 1, is_deleted: false, phone: "1" }])).needs_confirmation, true); assert.equal(crm.sent.length, n); await c.close();
  const d = await join("kinh-doanh", { phu_trach: [AN] });
  await crmNo(d, 23, [{ sale_order_no: "DH-MOI", recorded_sale_users_name: BINH }], /doanh số/);
  assert.equal((await crmW(d, 23, [{ sale_order_no: "DH-MOI", recorded_sale_users_name: AN }])).needs_confirmation, true); await d.close();
});
