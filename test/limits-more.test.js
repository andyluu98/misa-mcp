// Nguoi bi gioi han kho dung duoc nhieu hon: ket qua xu ly chung tu cua minh, chung tu cua chi nhanh, nghiep vu quan tri mo xem ca cong ty.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startAll } from "./server-helpers.js";
import { misa, reply, ORG, BANKS, A, B, C, CN1, CN2, SECRET, g } from "./limits-fixture.js";
import { crmReply, resetCrm } from "./crm-fixture.js";

let S;
const WRAP = misa.wrap;
before(async () => { S = await startAll(); });
after(async () => { await S?.close(); });
const KEEP = [[...ORG], [...BANKS]];
beforeEach(() => { misa.mode = "dung"; misa.wrap = WRAP; ORG.splice(0, ORG.length, ...KEEP[0]); BANKS.splice(0, BANKS.length, ...KEEP[1]); resetCrm(); S.stub.reply = (u, b, m) => crmReply(u, b, m) ?? reply(u, b); });
const gh = (x) => ({ san_pham: "AMISKT", kho: [A, B], ...x }), cn = { chi_nhanh: [CN1] };
const join = async (vai_tro, x) => { const u = S.add(vai_tro); if (x) S.store.setLimit(u.id, x); return { ...u, ...(await S.connect(u.code)) }; };
const save = (c, voucher, more) => c.call("misa_call_endpoint", { id: "AMISKT:40", body: { voucher: [voucher].flat() }, ...more });
const send = async (c, v) => { const p = await save(c, v); assert.equal(p.needs_confirmation, true, JSON.stringify(p)); const r = await save(c, v, { confirm_token: p.confirm_code }); assert.equal(r.http_status, 200, JSON.stringify(r)); return r.org_refid; };
const line = (k, x) => ({ inventory_item_code: "VT1", quantity: 1, unit_name: "Kg", stock_code: k.ma, ...x });
const nhap = (x) => ({ voucher_type: 7, detail: [line(A)], ...x });
async function denied(c, v, re) { const n = S.stub.hits.length, r = await save(c, v); assert.equal(r.denied, true, JSON.stringify([v, r]).slice(0, 700)); if (re) assert.match(r.error, re); assert.equal(S.stub.hits.length, n); }

test("ket qua xu ly: chi thay chung tu do minh gui, ke ca sau khi khoi dong lai; nguoi khac, dong la, dong long nhau bi bo", async () => {
  const c = await join("ke-toan-vien", gh()), d = await join("ke-toan-vien", gh()), kho = await join("thu-kho", gh());
  const [x] = await send(c, nhap({ refno: "1" })), [y] = await send(d, nhap({ refno: "2" }));
  const row = (id, o) => ({ org_refid: id, success: false, error_code: "E", error_message: "Thiếu trường", session_id: "s", voucher_type: 7, ...o });
  let list, calls = [];
  const cb = async (who, a = {}) => { const keep = S.stub.reply; calls = []; S.stub.reply = (u, b) => { if (!/call_back/.test(u)) return keep(u, b); const q = JSON.parse(b); calls.push(q); return { Success: true, Data: JSON.stringify(list.slice(+q.skip, +q.skip + +q.take)), Total: 777123 }; }; try { return await who.call("amiskt_callback_results", { from_date: "2026-12-01", to_date: "2026-12-31", ...a }); } finally { S.stub.reply = keep; } };
  const la = [row("khac", { error_message: SECRET }), { error_message: SECRET }, row(null, { error_message: SECRET }), row(x, { org_order_refid: "khac", error_message: SECRET }), row(x, { them: [{ org_refid: "khac" }], error_message: SECRET }), "x", null];
  list = [...la, row(x.toUpperCase(), { them: SECRET, kho: SECRET }), row(y)];
  const r = await cb(c); assert.deepEqual(r.response.data, [row(x.toUpperCase())]); assert.ok(!/BIMAT|777123/.test(JSON.stringify(r))); assert.equal(r.gioi_han.con_nua, false);
  assert.deepEqual((await cb(d)).response.data.map((q) => q.org_refid), [y]);
  assert.equal((await cb(kho)).denied, true); // vai tro thu kho khong co quyen ket_qua_ghi
  list = [{ app_id: SECRET, data: JSON.stringify([row(x), row(y)]) }]; assert.deepEqual((await cb(c)).response.data.map((q) => q.org_refid), [x]); // danh sach boc trong chuoi data
  list = [...Array.from({ length: 1500 }, (_, i) => row(`k${i}`)), row(x)];
  const t1 = await cb(c); assert.deepEqual(t1.response.data, []); assert.equal(t1.gioi_han.con_nua, true); assert.equal(calls.length, 10);
  const t2 = await cb(c, { skip: t1.gioi_han.skip_tiep }); assert.equal(t2.response.data.length, 1); assert.equal(t2.gioi_han.con_nua, false);
  const { SentLog } = await import("../src/sent.js");
  const da = (q) => new SentLog(S.dir).list(S.store.get(q.id)).map((z) => z.id); assert.ok(da(c).includes(x)); assert.ok(!da(d).includes(x)); // doc lai tu dia nhu sau khi khoi dong lai
  for (const q of [c, d, kho]) await q.close();
});
test("so chung tu da gui: co gioi han, bo cai cu, tep hong thi bat dau lai, ma nhan vien dung lai khong thua huong", async () => {
  const { SentLog } = await import("../src/sent.js"), dir = fs.mkdtempSync(path.join(S.dir, "sent-")), u = { id: "nv001", tao_luc: "2026-01-01" }, f = path.join(dir, "chung-tu-da-gui.json");
  const nho = (l, w = u) => new Set(l.list(w).map((z) => z.id));
  new SentLog(dir).add(u, Array.from({ length: 2100 }, (_, i) => ({ id: `A${i}`, loai: 7 }))); const ids = nho(new SentLog(dir));
  assert.equal(ids.size, 2000); assert.ok(ids.has("a2099") && !ids.has("a0")); assert.equal(nho(new SentLog(dir), { id: "nv001", tao_luc: "2026-02-02" }).size, 0);
  fs.writeFileSync(f, JSON.stringify({ "nv001|2026-01-01": [["cu", Date.now() - 181 * 864e5], ["moi", Date.now()]], x: "hong" })); assert.deepEqual([...nho(new SentLog(dir))], ["moi"]);
  fs.writeFileSync(f, "{hong"); const s = new SentLog(dir); assert.equal(nho(s).size, 0); s.add(u, [{ id: "m", loai: 7 }]); assert.ok(nho(new SentLog(dir)).has("m")); assert.ok(fs.readdirSync(dir).some((x) => x.endsWith(".hong")));
});
test("khong ghi duoc so chung tu da gui thi khong gui", async () => {
  const c = await join("thu-kho", gh()), v = nhap({ refno: "9" }), p = await save(c, v), keep = S.store.sent.add; S.store.sent.add = () => { throw new Error("o dia day"); };
  const n = S.stub.hits.filter((h) => /\/save$/.test(h.url)).length;
  try { assert.match((await save(c, v, { confirm_token: p.confirm_code })).error, /o dia day/); } finally { S.store.sent.add = keep; }
  assert.equal(S.stub.hits.filter((h) => /\/save$/.test(h.url)).length, n); await c.close();
});
test("co chi nhanh: lap duoc chung tu mua, ban, thu, chi trong pham vi; phieu mau cua MISA dung duoc khi doi sang kho, chi nhanh duoc giao", async () => {
  const c = await join("ke-toan-vien", gh(cn)), cat = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8")).products.AMISKT.endpoints;
  const LINK = /^(inv_refid|in_outward_refid)$|^(debit_|credit_)?bank_/; // lien ket chung tu khac, tai khoan ngan hang: co bai kiem rieng
  const own = (o) => { for (const k of Object.keys(o)) { if (/stock_code$/.test(k)) o[k] = A.ma; else if (/stock_id$/.test(k)) o[k] = A.id; else if (k === "branch_id") o[k] = CN1.id; else if (/^organization_unit|^main_(quantity|unit_id|unit_name|convert_rate)$|^(inventory_item_id|unit_id)$/.test(k) || LINK.test(k)) delete o[k]; else if (k === "inventory_item_code") o[k] = "VT1"; else if (k === "unit_name") o[k] = "Kg"; else if (o[k] && typeof o[k] === "object") [o[k]].flat().forEach(own); } return o; };
  const qua = [];
  for (const e of cat.filter((x) => /\/save$/.test(x.path))) { const v = own(JSON.parse(e.body_example).voucher[0]);
    if (![9, 17].includes(+v.voucher_type)) for (const d of v.detail) if (Object.keys(d).some((k) => /^inventory_item_|quantity/.test(k))) { d.stock_code ??= A.ma; d.inventory_item_code ??= "VT1"; d.unit_name ??= "Kg"; } // mau don mua, don dat hang khong ghi kho
    const r = await save(c, v); if (r.needs_confirmation) qua.push(v.voucher_type); else if (![10, 19].includes(+v.voucher_type)) assert.fail(`${e.id} ${r.error}`); }
  assert.deepEqual(qua.map(Number).sort((a, b) => a - b), [1, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 20, 21]);
  const [id] = await send(c, { voucher_type: 13, reftype: 3530, detail: [line(A)], in_outward: { refid: "x", reftype: 2020 }, sa_invoice: { branch_id: CN1.id } });
  const v = JSON.parse(S.stub.hits.filter((h) => /\/save$/.test(h.url)).at(-1).body).voucher[0]; assert.equal(v.org_refid, id); assert.equal(v.branch_id, CN1.id); assert.equal(v.in_outward.branch_id, CN1.id); assert.equal(v.in_outward.refid, undefined);
  await c.close();
});
test("chung tu cua chi nhanh: ngoai pham vi, thieu kho o dong hang hoa, tro sang chung tu khac, phat hanh hoa don, loai khong kiem duoc deu bi chan", async () => {
  const c = await join("ke-toan-truong", gh(cn)), k0 = await join("ke-toan-truong", gh());
  const ban = (d, x) => ({ voucher_type: 13, detail: [line(A, d)], ...x }), thu = (d, x) => ({ voucher_type: 5, detail: [{ amount: 1, debit_account: "111", credit_account: "131", ...d }], ...x });
  assert.equal((await save(c, thu())).needs_confirmation, true); assert.equal((await save(c, { voucher_type: 17, detail: [{ inventory_item_code: "DV", quantity: 1 }] })).needs_confirmation, true);
  for (const v of [ban({ stock_code: C.ma }), ban({ stock_code: undefined }), ban({ stock_code: undefined, stock_name: A.ten }), { voucher_type: 21, detail: [{ inventory_item_id: g(9) }] }, { voucher_type: 11, detail: [{ quantity: 2 }] }, ban({}, { branch_id: CN2.id }), ban({}, { sa_invoice: { branch_id: CN2.id } }), ban({}, { in_outward: { from_stock_id: C.id } }), ban({ Stock_Code: C.ma }), thu({}, { branch_id: CN2.id }), thu({ organization_id: CN2.id }), thu({ organization_unit_name: "Phòng" }), thu({ stock_code: C.ma }),
    thu({ loan_agreement_refid: "x" }), thu({ debt_agreement_id: "x" }), thu({ order_id: "x" }), thu({}, { gl_voucher_refid: "x" }), ban({ sa_order_ref_detail_id: "x" }), ban({ outward_refid: "x" }), ban({}, { in_outward_refid: "x" }), { voucher_type: 16, detail: [line(A, { pu_voucher_refid: "x" })] }, thu({}, { detail: [] }), [thu(), ban({ stock_code: C.ma })]]) await denied(c, v);
  await denied(c, ban({}, { publish_status: 3 }), /phát hành/); await denied(c, { voucher_type: 10, detail: [line(A)] }, /giảm giá hàng bán/);
  for (const v of [ban(), thu()]) await denied(k0, v, /--chi-nhanh/);
  const t = await join("thu-kho", gh(cn)); assert.match((await save(t, thu())).error, /Vai trò "Thủ kho" không có quyền/); // vai tro van phai cho phep
  for (const q of [c, k0, t]) await q.close();
});
test("--cho-xem: mo dung nghiep vu xem da neu, ca cong ty; khong mo ghi, khong mo ton kho, van can vai tro; khi bi chan thi goi y", async () => {
  const c = await join("giam-doc", gh({ cho_xem: ["doi_tuong", "cong_no", "crm_hang_hoa"] })), d = await join("giam-doc", gh()), t = await join("thu-kho", gh({ cho_xem: ["doi_tuong"] })), k = await join("ke-toan-truong", gh({ cho_xem: ["doi_tuong"] }));
  const dict = (x, n) => x.call("amiskt_get_dictionary", { data_type: n });
  assert.match((await dict(d, 1)).error, /--cho-xem doi_tuong/); const r = await dict(c, 1); assert.equal(r.response.Data.length, 1); assert.match(r.gioi_han.ghi_chu, /cả công ty/);
  assert.equal((await c.call("misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0 } })).response.Data.length, 2); assert.match((await d.call("misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0 } })).error, /--cho-xem cong_no/);
  const h = await c.call("misa_read_endpoint", { id: "AMISCRM:2", query: { page: 1 } }); assert.equal(h.response.data[0].product_code, "SP"); assert.ok(!JSON.stringify(h).includes(SECRET)); // kho ngam dinh bi an
  assert.equal((await dict(c, 6)).denied, true); assert.equal((await c.call("misa_read_endpoint", { id: "AMISKT:44", body: { stock_id: C.id } })).denied, true); assert.equal((await c.call("misa_read_endpoint", { id: "AMISCRM:32", query: { page: 1, pageSize: 1 } })).denied, true);
  assert.match((await dict(t, 1)).error, /Vai trò "Thủ kho" không có quyền/);
  assert.equal((await k.call("misa_call_endpoint", { id: "AMISKT:10", body: { dictionary: [{ dictionary_type: 1, account_object_code: "X" }] } })).denied, true);
  assert.ok((await c.call("misa_list_endpoints", { limit: 200 })).endpoints.some((e) => e.id === "AMISKT:9")); assert.ok(!(await d.call("misa_list_endpoints", { limit: 200 })).endpoints.some((e) => e.id === "AMISKT:9"));
  assert.deepEqual((await c.call("misa_status")).nguoi_dung.gioi_han.xem_ca_cong_ty.length, 3);
  for (const q of [c, d, t, k]) await q.close();
});
test("ban ghi gioi han: dang cu dung nguyen; dang moi hong thi chan; phan mem cu gap phan moi cung coi la hong", async () => {
  const { validLimit } = await import("../src/limits.js");
  const ok = [gh(), gh(cn), gh({ cho_xem: ["cong_no"] }), { phu_trach: ["An"] }, { kho_crm: [A] }, gh({ phu_trach: ["An", "Bình"], kho_crm: [A] })];
  const bad = [{}, cn, { cho_xem: ["cong_no"] }, { san_pham: "AMISKT" }, { phu_trach: [] }, { phu_trach: "An" }, { phu_trach: ["An", " an "] }, { phu_trach: ["An\u200b"] }, { phu_trach: [" "] }, { phu_trach: null }, { phu_trach: ["An"], chi_nhanh: [CN1] }, { phu_trach: ["An"], cho_xem: ["cong_no"] }, gh({ cho_xem: ["ton_kho"] }), gh({ cho_xem: ["*"] }), gh({ cho_xem: [] }), gh({ kho_crm: [] }), gh({ la: 1 }), { ...gh(), san_pham: undefined }];
  for (const x of ok) assert.equal(validLimit(x), true, JSON.stringify(x)); for (const x of bad) assert.equal(validLimit(x), false, JSON.stringify(x));
  const cu = (v) => Object.keys(v).every((k) => ["san_pham", "kho", "chi_nhanh"].includes(k)) && !!v.kho; // cach kiem cua ban truoc
  for (const x of ok.slice(2)) assert.equal(cu(x), false);
});

test("MISA chua tra ket qua nao: noi dung la khong phai loi, va liet ke chung tu nguoi do da gui de doi chieu", async () => {
  const c = await join("ke-toan-vien", gh(cn)), d = await join("ke-toan-vien", gh(cn));
  const [x] = await send(c, nhap({ refno_finance: "NK01" })), [y] = await send(c, { voucher_type: 5, org_refno: "PT01", detail: [{ amount: 1 }] }); await send(d, nhap({ refno: "CUA-D" }));
  S.stub.reply = (u, b) => (/call_back/.test(u) ? { Success: true, Data: "[]" } : reply(u, b));
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), ask = (from_date, to_date) => c.call("amiskt_callback_results", { from_date, to_date });
  const r = await ask(today, today); assert.deepEqual(r.response.data, []);
  assert.match(r.gioi_han.ghi_chu, /MISA chưa trả kết quả nào; không có nghĩa là chứng từ bị lỗi.*Đề nghị lập chứng từ kế toán/);
  assert.deepEqual(r.gioi_han.chung_tu_da_gui.map(({ gui_luc, ...z }) => z), [{ org_refid: y, loai: "Thu tiền mặt (ca_receipt)", so_chung_tu: "PT01" }, { org_refid: x, loai: "Nhập kho (in_inward)", so_chung_tu: "NK01" }]);
  assert.ok(r.gioi_han.chung_tu_da_gui[0].gui_luc.startsWith(today)); assert.deepEqual((await ask("2026-01-01", "2026-01-02")).gioi_han.chung_tu_da_gui, []);
  await c.close(); await d.close();
});
test("truong don vi tinh chinh (main_*) he thong hoac nguoi goi dien deu duoc chap nhan o chung tu cua nguoi bi gioi han", async () => {
  const c = await join("ke-toan-vien", gh(cn)), main = { main_quantity: 1, main_convert_rate: 1, exchange_rate_operator: "*", main_unit_id: g(80), main_unit_name: "Kg", unit_id: g(80), unit_name: "Kg" };
  for (const v of [nhap({ detail: [line(A, main)] }), { voucher_type: 8, detail: [line(A, main)] }, { voucher_type: 9, detail: [{ inventory_item_code: "VT1", quantity: 1, from_stock_code: A.ma, to_stock_code: B.ma, ...main }] }, { voucher_type: 19, stock_code: A.ma, detail: [line(A, main)] }, { voucher_type: 13, detail: [line(A, main)] }, { voucher_type: 18, detail: [line(A, main)] }]) assert.equal((await save(c, v)).needs_confirmation, true, String(v.voucher_type));
  await c.close();
});
