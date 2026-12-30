// Gioi han theo kho, chi nhanh: qua may chu that voi MISA gia lap loc dung, phot lo bo loc, hoac tra dong khong co ma kho.
import test, { before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll, BRANCH } from "./server-helpers.js";
import { misa, reply, A, B, C, CN1, CN2, SECRET, g, ton } from "./limits-fixture.js";

let S;
const WRAP = misa.wrap;
before(async () => { S = await startAll(); S.stub.reply = reply; });
after(async () => { await S?.close(); });
beforeEach(() => { misa.mode = "dung"; misa.wrap = WRAP; });
const limit = (kho, chi_nhanh, san_pham = "AMISKT") => ({ san_pham, kho, ...(chi_nhanh ? { chi_nhanh } : {}) });
const join = async (vai_tro, gh, opt) => { const u = S.add(vai_tro); if (gh) S.store.setLimit(u.id, gh); return { ...u, ...(await S.connect(u.code, opt)) }; };
const TON = "AMISKT:44";
const read = (c, id, body = {}) => c.call("misa_read_endpoint", { id, body });
// Goi va khang dinh: bi chan, khong co yeu cau nao ra MISA.
async function blocked(c, tool, args, re) {
  const n = S.stub.hits.length, r = await c.call(tool, args);
  assert.equal(r.denied, true, JSON.stringify([args, r]).slice(0, 600));
  if (re) assert.match(r.error, re);
  assert.ok(!JSON.stringify(r).includes(C.ma), "thong bao loi khong duoc neu kho ngoai pham vi");
  assert.equal(S.stub.hits.length, n, "khong duoc gui gi ra MISA");
}
const line = (k, x = {}) => ({ inventory_item_code: "VT1", quantity: 1, unit_name: "Kg", stock_code: k.ma, ...x });
const move = (a, b, x = {}) => ({ inventory_item_code: "VT1", quantity: 1, unit_name: "Kg", from_stock_code: a.ma, to_stock_code: b.ma, ...x });
const phieu = (voucher_type, detail, x = {}) => ({ voucher: [{ voucher_type, org_refid: "1", branch_id: BRANCH, detail, ...x }] });
const note = (x = {}) => ({ sort_order: 9, is_description: true, description: "ghi chú", value: "ghi chú", ...x });
const save = (body, more) => ["misa_call_endpoint", { id: "AMISKT:40", body, ...more }];

test("ton kho: mot kho thi tu dien; dong tra ve chi cua kho do, o ca ba kieu tra loi cua MISA", async () => {
  const c = await join("thu-kho", limit([A]));
  for (const id of ["AMISKT:44", "AMISKT:45"]) for (const mode of ["dung", "phot_lo", "khong_ma"]) {
    misa.mode = mode;
    const r = await read(c, id, { skip: 0, take: 50, last_sync_time: "2020-01-01 00:00:00" });
    assert.equal(JSON.parse(S.stub.hits.at(-1).body).stock_id, A.id);
    assert.deepEqual(r.response.Data.map((x) => x.stock_code), mode === "khong_ma" ? [] : ["KHO_A"], mode);
    assert.equal(r.gioi_han.so_dong_da_bo, { dung: 0, phot_lo: 2, khong_ma: 3 }[mode]);
    if (mode === "khong_ma") assert.match(r.gioi_han.ly_do, /3 dòng không xác định/);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  const log = S.logs().filter((x) => x.nguoi === c.id).at(-1);
  assert.equal(log.gioi_han, "kho KHO_A"); assert.equal(log.so_dong_da_bo, 3);
  await c.close();
});
test("ton kho: nhieu kho thi phai chon; kho ngoai pham vi, gia tri la, khoa khac hoa thuong bi chan truoc khi gui", async () => {
  const c = await join("thu-kho", limit([A, B]));
  await blocked(c, "misa_read_endpoint", { id: TON }, /KHO_A.*KHO_B/);
  for (const stock_id of [C.id, "KHO_A", [A.id], { a: 1 }, 5, " ", `${A.id} `, `{${A.id}}`, g(0)]) await blocked(c, "misa_read_endpoint", { id: TON, body: { stock_id } });
  for (const x of [{ Stock_Id: C.id }, { STOCK_ID: null }, { stock_code: C.ma }, { "stock_id ": C.id }]) await blocked(c, "misa_read_endpoint", { id: TON, body: { stock_id: A.id, ...x } });
  await blocked(c, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_list_inventory_balance", body: { stock_id: C.id } });
  await blocked(c, "misa_call", { product: "AMISKT", method: "POST", path: "/AMISKT/v1//get_list_inventory_balance/", body: JSON.stringify({ stock_id: C.id }) });
  misa.mode = "phot_lo";
  const r = await read(c, TON, { stock_id: B.id });
  assert.deepEqual(r.response.Data.map((x) => x.stock_code), ["KHO_B"]); // kho A cung duoc phep nhung khong phai kho dang hoi
  assert.equal((await read(c, TON, { stock_id: A.id.toUpperCase() })).response.Data.length, 1);
  await c.close();
});
test("du lieu tra ve la: chi giu dong chac chan, khong giu so tong, khong giu khoi khong phai danh sach", async () => {
  const c = await join("thu-kho", limit([A]));
  const ok = { inventory_item_code: "OK", stock_id: A.id };
  const bad = [
    { ...ok, Stock_Id: C.id }, { ...ok, StockID: C.id }, { ...ok, stock_id: C.id, stock_code: A.ma }, { ...ok, kho: [{ stock_id: C.id }] }, { ...ok, them: JSON.stringify([{ stock_code: C.ma }]) },
    { ...ok, them: [{ stock_name: C.ten }] }, { stock_name: A.ten }, { default_stock_id: A.id }, "x", null, [ok],
  ];
  misa.wrap = () => ({ Success: true, Data: JSON.stringify([ok, ...bad, { stock_code: A.ma, inventory_item_code: "OK2", quantity_balance: 3 }]), CustomData: { t: SECRET }, TotalQuantity: 777123, ErrorMessage: "" });
  const r = await read(c, TON);
  assert.deepEqual(r.response.Data.map((x) => x.inventory_item_code), ["OK", "OK2"]);
  assert.equal(r.gioi_han.so_dong_da_bo, bad.length);
  assert.ok(!/777123|BIMAT/.test(JSON.stringify(r)));
  for (const w of [() => ({ Success: true, Data: { [C.ma]: SECRET } }), () => ({ Success: true, Data: `kho ${SECRET}` }), () => [{ stock_id: A.id, x: SECRET }], () => `[{"stock_code":"${C.ma}","x":"${SECRET}"`, () => ({ Success: true, data: { Data: [{ stock_id: C.id, x: SECRET }] } })]) {
    misa.wrap = w;
    const x = await read(c, TON);
    assert.equal(x.http_status, 200); assert.ok(!JSON.stringify(x).includes(SECRET), JSON.stringify(x)); assert.match(x.gioi_han.ly_do, /không theo dạng danh sách/);
  }
  misa.wrap = () => ({ Success: false, ErrorMessage: "Loi tu MISA", Data: null });
  assert.equal((await read(c, TON)).response.ErrorMessage, "Loi tu MISA");
  await c.close();
});
test("danh muc: kho chi con kho duoc phep; hang hoa an truong ton kho; danh muc khac va danh muc da xoa bi chan", async () => {
  const c = await join("giam-doc", limit([A], [CN1]));
  for (const mode of ["dung", "phot_lo", "khong_ma"]) {
    misa.mode = mode;
    const r = await c.call("amiskt_get_dictionary", { data_type: 3 });
    assert.deepEqual(r.response.Data.map((x) => x.stock_code), mode === "khong_ma" ? [] : ["KHO_A"]);
    assert.deepEqual(r.gioi_han.kho_duoc_phep, [A]); assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  const h = await c.call("amiskt_get_dictionary", { data_type: 2 });
  assert.equal(h.response.Data[0].inventory_item_name, "Thép"); assert.ok(!JSON.stringify(h).includes(SECRET)); assert.ok(!JSON.stringify(h).includes(C.id));
  for (const t of [4, 5, 11, 14]) assert.equal((await c.call("amiskt_get_dictionary", { data_type: t })).http_status, 200, String(t));
  for (const t of [1, 6, 8, 9, 10]) await blocked(c, "amiskt_get_dictionary", { data_type: t }, /giới hạn theo kho/);
  for (const t of [2, 3]) await blocked(c, "misa_read_endpoint", { id: "AMISKT:47", body: { data_type: t } }, /giới hạn theo kho/);
  await c.close();
});
test("moi API khac deu bi chan voi nguoi bi gioi han, ke ca vai tro cao nhat; danh sach API chi con API dung duoc", async () => {
  const c = await join("giam-doc", limit([A], [CN1]));
  const cat = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8"));
  misa.mode = "phot_lo";
  const open = [];
  for (const p of Object.values(cat.products)) for (const e of p.endpoints.filter((x) => x.read && x.callable !== false)) {
    let body; try { body = JSON.parse(e.body_example); } catch { /* khong co body mau */ }
    if (body && !Array.isArray(body)) { delete body.org_company_code; if ("stock_id" in body) body.stock_id = null; if ("branch_id" in body) body.branch_id = null; }
    const n = S.stub.hits.length;
    const r = await c.call("misa_read_endpoint", { id: e.id, ...(body ? { body } : {}), path_params: Object.fromEntries([...String(e.path).matchAll(/\{(\w+)\}/g)].map((m) => [m[1], "1"])) });
    assert.ok(!JSON.stringify(r).includes(SECRET), `${e.id} lo du lieu`);
    if (r.http_status) open.push(e.id); else assert.equal(S.stub.hits.length, n, e.id);
  }
  assert.deepEqual(open, ["AMISKT:2", "AMISKT:6", "AMISKT:14", "AMISKT:18", "AMISKT:19", "AMISKT:21", "AMISKT:42", "AMISKT:44", "AMISKT:45", "AMISKT:46"]);
  const seen = (await c.call("misa_list_endpoints", { limit: 200 })).endpoints.map((e) => e.id);
  assert.deepEqual(seen, open);
  assert.match((await c.call("misa_describe_endpoint", { id: "AMISCRM:32" })).error, /giới hạn theo kho/);
  assert.deepEqual((await c.call("amiskt_callback_results", { from_date: "2026-12-01", to_date: "2026-12-02" })).response.data, []);
  await c.close();
  const k = await join("ke-toan-truong", limit([A], [CN1]));
  assert.deepEqual((await k.call("misa_list_endpoints", { limit: 200 })).endpoints.filter((e) => e.kind === "ghi").map((e) => e.id), [...Array(13).keys()].map((i) => `AMISKT:${22 + i}`).concat(["AMISKT:36", "AMISKT:37", "AMISKT:38", "AMISKT:39", "AMISKT:40", "AMISKT:43"]));
  const k0 = await join("ke-toan-truong", limit([A]));
  assert.deepEqual((await k0.call("misa_list_endpoints", { limit: 200 })).endpoints.filter((e) => e.kind === "ghi").map((e) => e.id), ["AMISKT:37", "AMISKT:38", "AMISKT:39", "AMISKT:40", "AMISKT:43"]); // :43 xoa de nghi: chi cai do chinh nguoi do gui
  await blocked(k, "meinvoice_verify_2fa", { code: "123456" }, /giới hạn theo kho/);
  for (const body of [phieu(13, [line(A)]), phieu(18, [line(A)]), phieu(5, [line(A)])]) await blocked(k0, ...save(body), /chỉ lập được chứng từ nhập, xuất/);
  await k0.close();
  await blocked(k, "misa_call_endpoint", { id: "AMISKT:43", body: { voucher: [{ voucher_type: 7, org_refid: "1" }] } }, /giới hạn theo kho/);
  await blocked(k, "misa_call_endpoint", { id: "AMISKT:15", body: { dictionary: [{ dictionary_type: 5, stock_code: A.ma }] } }, /giới hạn theo kho/);
  await k.close();
});
test("cong no: chi gioi han kho thi chan; co chi nhanh thi ep branch_id va loc lai", async () => {
  const a = await join("ke-toan-vien", limit([A])), b = await join("ke-toan-vien", limit([A], [CN1])), d = await join("ke-toan-vien", limit([A], [CN1, CN2]));
  await blocked(a, "misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0, branch_id: CN1.id } }, /công nợ của MISA không tách theo kho/);
  for (const mode of ["dung", "phot_lo", "khong_ma"]) {
    misa.mode = mode;
    const r = await read(b, "AMISKT:46", { data_type: 0 });
    assert.equal(JSON.parse(S.stub.hits.at(-1).body).branch_id, CN1.id);
    assert.deepEqual(r.response.Data.map((x) => x.account_object_code), mode === "khong_ma" ? [] : ["KH1"]); assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  await blocked(b, "misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0, branch_id: CN2.id } });
  await blocked(b, "misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0, Branch_Id: CN2.id } });
  await blocked(d, "misa_read_endpoint", { id: "AMISKT:46", body: { data_type: 0 } }, /CN1.*CN2/);
  await blocked(b, "misa_read_endpoint", { id: TON, body: { branch_id: CN2.id } });
  for (const c of [a, b, d]) await c.close();
});
test("chung tu kho: moi dong phai ro kho va moi kho phai thuoc pham vi", async () => {
  const c = await join("thu-kho", limit([A, B], [CN1]));
  const good = [phieu(7, [line(A)]), phieu(8, [line(A), line(B, { stock_id: B.id.toUpperCase(), stock_name: "Tên cũ" })]), phieu(7, [line(A), note({ stock_code: null })]), phieu(8, [{ stock_id: A.id, stock_code: "", stock_name: null }], { from_stock_id: A.id, to_stock_id: B.id }), phieu(9, [move(A, B)]), phieu(19, [line(A)], { stock_code: A.ma }), { ...phieu(7, [line(A)]), dictionary: [] }, phieu(8, [line(A)], { organization_id: CN1.id })];
  for (const b of good) assert.equal((await c.call(...save(b))).needs_confirmation, true, JSON.stringify(b));
  const zw = "\u200b";
  const bad = [
    phieu(7, []), phieu(7, undefined), phieu(7, line(A)), phieu(7, [line(C)]), phieu(7, [line(A), line(C)]), phieu(7, [{ quantity: 1 }]), phieu(7, [note()]), phieu(7, [line(A), note({ quantity: 1 })]), phieu(7, [line(A), note({ is_description: "true" })]), phieu(7, [line(A), note({ inventory_item_code: "VT1" })]), phieu(7, [line(A), note({ stock_code: C.ma })]), phieu(7, [{ stock_name: A.ten }]), phieu(7, [{ stock_code: " " }]),
    phieu(7, [line(A, { stock_id: B.id })]), phieu(7, [line(A, { stock_id: C.id })]), phieu(7, [{ stock_code: "kho_a" }]), phieu(7, [line(A, { stock_id: g(0) })]),
    phieu(7, [{ Stock_Code: A.ma }]), phieu(7, [line(A, { Stock_Id: C.id })]), phieu(7, [line(A, { StockId: C.id })]), phieu(7, [line(A, { Stock_Code: C.ma })]), phieu(7, [line(A, { from_stock_id: C.id })]), phieu(7, [line(A, { in_stock_code: C.ma })]), phieu(7, [line(A, { warehouse_code: C.ma })]), phieu(7, [line(A, { ma_kho: C.ma })]), phieu(7, [line(A, { [`stock${zw}_id`]: C.id })]), phieu(7, [line(A, { "ｓtock_id": C.id })]),
    phieu(8, [line(A)], { to_stock_id: C.id }), phieu(8, [line(A)], { stock_code: C.ma }), phieu(9, [move(A, C)]), phieu(9, [move(C, A)]), phieu(9, [line(A)]), phieu(9, [{ from_stock_code: A.ma }]), phieu(9, [move(A, B, { to_stock_id: C.id })]), phieu(9, [move(A, B)], { to_stock_code: C.ma }),
    phieu(19, [line(A)]), phieu(19, [line(A)], { stock_name: "Tất cả" }), phieu(19, [line(A)], { stock_code: C.ma }), phieu(19, [line(C)], { stock_code: A.ma }),
    phieu(7, [line(A)], { branch_id: CN2.id }), phieu(7, [line(A)], { Branch_Id: CN2.id }), phieu(7, [line(A, { branch_id: CN2.id })]), phieu(8, [line(A)], { organization_id: CN2.id }), phieu(8, [line(A)], { organization_code: CN2.ma }), phieu(8, [line(A, { organization_unit_name: CN1.ten })]), phieu(7, [line(A)], { branch_code: CN2.ma }),
    phieu(7, [line(A)], { outward_dependent_refid: "x" }), phieu(8, [line(A, { in_transfer_refid: "x" })]), phieu(8, [line(A, { confronting_refid: "x" })]), phieu(8, [line(A, { Sa_Voucher_RefId: "x" })]), phieu(9, [move(A, B, { in_inward_no: "x" })]),
    { voucher: [...phieu(7, [line(A)]).voucher, ...phieu(7, [line(C)]).voucher] },
    { ...phieu(7, [line(A)]), dictionary: [{ dictionary_type: 5, stock_code: "MOI" }] }, { ...phieu(7, [line(A)]), dictionary: [{ dictionary_type: 3, inventory_item_code: "MOI" }] }, { ...phieu(7, [line(A)]), Dictionary: [{ dictionary_type: 5 }] },
  ];
  for (const b of bad) await blocked(c, ...save(b));
  await blocked(c, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: phieu(7, [line(C)]) });
  await blocked(c, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{x}", path_params: { x: "save" }, body: phieu(7, [line(C)]) });
  await c.close();
});
test("chi nhanh he thong tu dien cung phai thuoc pham vi", async () => {
  const c = await join("thu-kho", limit([C], [CN2, { id: g(3), ma: "CN3", ten: "Ba" }])), n = S.stub.hits.length;
  const r = await c.call(...save(phieu(7, [line(C)], { branch_id: undefined }))); // may chu tu dien AMISKT_BRANCH_ID = CN1
  assert.equal(r.denied, true); assert.match(r.error, /branch/); assert.equal(S.stub.hits.length, n);
  await c.close();
});
test("gioi han doi trong luc cho xac nhan: lenh khong gui, ca hai cach xac nhan; dung thi gui dung noi dung", async () => {
  const c = await join("thu-kho", limit([A, B])), sent = () => S.stub.hits.filter((h) => /\/save$/.test(h.url)).length, n = sent();
  const args = save(phieu(7, [line(B)]))[1], p = await c.call("misa_call_endpoint", args);
  S.store.setLimit(c.id, limit([A]), S.store.get(c.id).gioi_han);
  assert.equal((await c.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code })).denied, true);
  const e = await join("thu-kho", null, { elicit: async () => { S.store.setLimit(e.id, limit([A])); return { action: "accept", content: {} }; } });
  assert.equal((await e.call(...save(phieu(7, [line(B)])))).denied, true);
  assert.equal(sent(), n);
  const ok = save(phieu(7, [line(A)]))[1], q = await c.call("misa_call_endpoint", ok);
  assert.equal((await c.call("misa_call_endpoint", { ...ok, confirm_token: q.confirm_code })).http_status, 200);
  assert.equal(sent(), n + 1); assert.equal(JSON.parse(S.stub.hits.at(-1).body).voucher[0].detail[0].stock_code, "KHO_A");
  assert.equal(S.logs().filter((x) => x.nguoi === c.id && x.su_kien === "gui_lenh_ghi").at(-1).gioi_han, "kho KHO_A");
  await c.close(); await e.close();
});
test("gioi han dat dung luc MISA dang tra loi lenh doc: du lieu van bi loc theo gioi han moi", async () => {
  const c = await join("thu-kho"), keep = S.stub.reply;
  S.stub.reply = (u, b) => { if (/balance$/.test(u)) S.store.setLimit(c.id, limit([A])); return keep(u, b); };
  try { const r = await read(c, TON); assert.deepEqual(r.response.Data.map((x) => x.stock_code), ["KHO_A"]); } finally { S.stub.reply = keep; }
  await c.close();
});
test("kho cua san pham khac: gioi han tra tu ASP khong mo AMIS Ke toan va nguoc lai", async () => {
  const c = await join("thu-kho", limit([A], undefined, "ASP")), d = await join("thu-kho", limit([A]));
  await blocked(c, "misa_read_endpoint", { id: TON }); await blocked(d, "misa_read_endpoint", { id: "ASP:28" });
  misa.mode = "phot_lo";
  assert.deepEqual((await read(c, "ASP:28")).response.Data.map((x) => x.stock_code), ["KHO_A"]);
  await blocked(c, "misa_call_endpoint", { id: "ASP:18", body: phieu(7, [line(C)]) });
  assert.equal((await c.call("misa_call_endpoint", { id: "ASP:18", body: phieu(7, [line(A)]) })).needs_confirmation, true);
  await c.close(); await d.close();
});
test("gioi han hong: chan dung nguoi do, nguoi khac van dung duoc", async () => {
  const c = await join("thu-kho", limit([A])), other = await join("thu-kho");
  const good = limit([A]);
  for (const x of [null, {}, [], "", false, 0, { kho: [A] }, limit([]), limit([A], []), limit(["KHO_A"]), limit([{ ...A, id: "" }]), limit([{ ...A, ma: "" }]), limit([A, A]), limit([A, { ...B, ma: "kho_a" }]), { ...good, chi_nhanh: null }, { ...good, chinhanh: [CN1] }, { ...good, san_pham: "AMISCRM" }, { ...good, kho: { 0: A } }]) {
    S.store.edit(c.id, (u) => { u.gioi_han = x; });
    assert.match(S.store.why(S.store.get(c.id)) || "", /ghi sai/, JSON.stringify(x));
    assert.equal(S.store.verifyCode(c.code), null);
  }
  await assert.rejects(read(c, TON)); // phien dang mo cung bi ngat
  assert.equal((await read(other, TON)).http_status, 200);
  await other.close(); await c.close().catch(() => {});
});
test("misa_status neu ro gioi han; nguoi khong bi gioi han van nhu cu", async () => {
  const c = await join("giam-doc", limit([A], [CN1])), d = await join("giam-doc");
  const x = (await c.call("misa_status")).nguoi_dung;
  assert.deepEqual(x.gioi_han.kho, [A]); assert.deepEqual(x.gioi_han.chi_nhanh, [CN1]); assert.equal(x.duoc_xem.length, 6); assert.ok(!x.duoc_xem.includes("Tất cả"));
  assert.equal((await d.call("misa_status")).nguoi_dung.gioi_han, undefined);
  const r = await read(d, TON); assert.equal(r.response.Data.length, 3); assert.equal(r.gioi_han, undefined);
  await c.close(); await d.close();
});
test("tai lieu MISA: phieu mau cua ca bon loai chung tu kho dung duoc khi doi sang kho duoc phep; moi truong kho trong tai lieu deu bi kiem", async () => {
  const { limitCall } = await import("../src/limits.js"); // sau startAll: nap truoc se tro vao MISA that
  const src = (f) => JSON.parse(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"));
  const gh = limit([A, B], [CN1]), check = (body) => limitCall(gh, { code: "AMISKT", path: "/amiskt/v1/save", body, read: false });
  const own = (o) => { for (const k of Object.keys(o)) { if (/stock_code$/.test(k)) o[k] = A.ma; if (/stock_name$/.test(k)) o[k] = A.ten; if (/stock_id$/.test(k)) o[k] = A.id; if (k === "branch_id") o[k] = CN1.id; } return o; };
  for (const id of ["AMISKT:37", "AMISKT:38", "AMISKT:39", "AMISKT:40"]) {
    const b = JSON.parse(src("catalog.json").products.AMISKT.endpoints.find((e) => e.id === id).body_example);
    for (const v of b.voucher) { v.detail.forEach(own); own(v); if (v.voucher_type === 19) v.stock_code = A.ma; }
    check(b);
  }
  assert.throws(() => check({ voucher: [{ voucher_type: 7, detail: [line(A)] }] }), /chưa ghi branch_id/);
  let n = 0;
  const rows = async (t) => (t === 3 ? [A, B].map((k) => ({ stock_id: k.id, stock_code: k.ma })) : []);
  for (const k of ["in_inward", "in_outward", "in_transfer", "in_audit"]) {
    const d = src("amiskt-schema.json").vouchers[k], t = d.voucher_type;
    const base = () => ({ voucher_type: t, branch_id: CN1.id, ...(t === 19 ? { stock_code: A.ma } : {}), detail: [t === 9 ? move(A, B) : line(A)] });
    check({ voucher: [base()] });
    for (const f of [...d.header, ...d.detail, ...Object.values(d.sub).flat()]) if (/(stock|branch|organization|organization_unit)_(id|code)$/.test(f.name)) for (const at of ["dau", "dong"]) {
      const v = base(); (at === "dau" ? v : v.detail[0])[f.name] = C.ma; n++;
      if (/organization_unit/.test(f.name)) await assert.rejects(check({ voucher: [v] }).check({ rows }), /phòng ban/, `${k}.${f.name} o ${at}`); // co the la phong ban: tra danh muc
      else assert.throws(() => check({ voucher: [v] }), /phạm vi/, `${k}.${f.name} o ${at}`);
    }
  }
  assert.ok(n >= 24, String(n));
});

// ---- Cac loi agent tan cong tim ra ----
const withReply = async (fn, body) => { const keep = S.stub.reply; S.stub.reply = (u, b) => { const r = fn(u, b ? JSON.parse(b) : {}); return r === undefined ? keep(u, b) : r; }; try { await body(); } finally { S.stub.reply = keep; } };
const later = () => mock.timers.tick(61000);
const clock = () => mock.timers.enable({ apis: ["Date"], now: Date.now() });
const confirm = async (c, args) => { const p = await c.call("misa_call_endpoint", args); return { p, r: await c.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code }) }; };

test("ton kho cua nguoi gioi han chi nhanh: luon ep branch_id; dong mang chi nhanh, don vi khac bi bo o moi cap", async () => {
  const c = await join("ke-toan-vien", limit([A], [CN1])), d = await join("ke-toan-vien", limit([A], [CN1, CN2]));
  // Cung kho A co ton o hai chi nhanh; bo trong branch_id thi MISA tra ca hai.
  const rows = [ton(A, CN1, "VT1", 5), ton(A, CN2, `${SECRET}-VT`, 777)];
  for (const loc of [true, false]) await withReply((u, b) => (/balance/.test(u) ? misa.wrap(rows.filter((r) => !loc || !b.branch_id || r.organization_unit_id === b.branch_id)) : undefined), async () => {
    for (const body of [{}, { branch_id: null }, { branch_id: "" }, { branch_id: CN1.id }]) for (const id of [TON, "AMISKT:45"]) {
      const r = await read(c, id, body);
      assert.deepEqual(r.response.Data.map((x) => x.quantity_balance), [5]); assert.equal(JSON.parse(S.stub.hits.at(-1).body).branch_id, CN1.id); assert.ok(!JSON.stringify(r).includes(SECRET));
    }
    await blocked(d, "misa_read_endpoint", { id: TON }, /CN1.*CN2/);
    assert.deepEqual((await read(d, TON, { branch_id: CN2.id })).response.Data.map((x) => x.quantity_balance), [777]);
  });
  const good = [{ branch_id: CN1.id }, { organization_unit_id: CN1.id.toUpperCase() }, { organization_unit_code: CN1.ma }, { branch_id: CN1.id, organization_unit_id: CN1.id, organization_unit_name: "Tên mới" }];
  const bad = [{}, { branch_id: CN2.id }, { organization_id: CN2.id }, { organization_unit_id: CN2.id }, { organization_unit_code: CN2.ma }, { OrganizationUnitId: CN2.id }, { branch_name: CN2.ten }, { branch_name: CN1.ten }, { branch_id: CN1.id, ct: [{ branch_id: CN2.id }] }, { branch_id: CN1.id, organization_unit_id: CN2.id }];
  for (const [id, own, body] of [[TON, { stock_id: A.id }, {}], ["AMISKT:46", { account_object_code: "KH" }, { data_type: 0 }]]) await withReply((u) => (/balance|debt/.test(u) ? misa.wrap([...bad, ...good].map((x) => ({ ...own, ...x }))) : undefined), async () => {
    const r = await read(c, id, body);
    assert.equal(r.response.Data.length, good.length, JSON.stringify(r)); assert.equal(r.gioi_han.so_dong_da_bo, bad.length); assert.ok(!JSON.stringify(r).includes(CN2.id));
  });
  await c.close(); await d.close();
});
test("ma kho bi MISA gan cho kho khac, kho doi ma, bi xoa, khong doc duoc danh muc: khong gui chung tu, o ca buoc xem truoc va truoc khi gui", async () => {
  clock();
  try {
    const c = await join("thu-kho", limit([A])), args = save(phieu(7, [line(A)]))[1], sent = () => S.stub.hits.filter((h) => /\/save$/.test(h.url)).length, n = sent();
    let rows; const kho = (k, x) => ({ stock_id: k.id, stock_code: k.ma, stock_name: k.ten, ...x });
    await withReply((u, b) => (/get_dictionary$/.test(u) && b.data_type === 3 ? (typeof rows === "function" ? rows() : misa.wrap(rows.slice(b.skip))) : undefined), async () => {
      const wrong = [[kho(A, { stock_code: "KHO_A1" }), kho(B, { stock_code: "KHO_A" })], [kho(A, { stock_code: "KHO_A1" })], [kho(B, { stock_code: "KHO_A" })], [kho(A), kho(B, { stock_code: "kho_a" })], [kho(B)], [], () => ({ Success: false, ErrorMessage: SECRET }), () => ({ Success: true, Data: "x" })];
      for (rows of wrong) {
        later();
        const r = await c.call("misa_call_endpoint", args);
        assert.equal(r.denied, true, JSON.stringify(r)); assert.match(r.error, typeof rows === "function" ? /Không đọc được danh mục kho/ : /gioi-han/); assert.ok(!JSON.stringify(r).includes(SECRET));
      }
      rows = [kho(A, { stock_name: "Kho A tên mới" })]; later(); // chi doi ten: van dung duoc
      const p = await c.call("misa_call_endpoint", args); assert.equal(p.needs_confirmation, true, JSON.stringify(p));
      const reads = S.stub.hits.length; await c.call("misa_call_endpoint", args); assert.equal(S.stub.hits.length, reads, "trong 60 giay khong doc lai");
      rows = wrong[0]; later();
      assert.equal((await c.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code })).denied, true);
      // Ma kho doi trong luc hop hoi xac nhan dang mo
      rows = [kho(A)]; later();
      const e = await join("thu-kho", limit([A]), { elicit: async () => { rows = wrong[0]; later(); return { action: "accept", content: {} }; } }), x = await e.call("misa_call_endpoint", args);
      assert.equal(x.denied, true, JSON.stringify(x)); assert.match(x.error, /gioi-han/); await e.close();
      assert.equal(sent(), n);
      // Doc: id la chuan, kho doi ma van xem duoc; dong mang id kho khac thi khong
      await withReply((u) => (/balance/.test(u) ? misa.wrap(wrong[0]) : undefined), async () => assert.deepEqual((await read(c, TON)).response.Data.map((x) => x.stock_id), [A.id]));
    });
    later(); assert.equal((await c.call("misa_call_endpoint", args)).needs_confirmation, true); await c.close(); // danh muc dung tro lai
  } finally { mock.timers.reset(); }
});
test("tra loi cua lenh ghi: nguoi bi gioi han chi nhan trang thai, loi, cau thong bao; nguoi khac nhan nguyen ven", async () => {
  const c = await join("thu-kho", limit([A])), d = await join("thu-kho");
  let ans; let i = 0; const go = async (x) => (await confirm(x, save(phieu(7, [line(A)], { refno: `R${i++}` }))[1])).r;
  await withReply((u) => (/\/save$/.test(u) ? ans : undefined), async () => {
    for (ans of [{ Success: true, Data: JSON.stringify([{ stock_code: C.ma, x: SECRET }]) }, { Success: true, Data: { x: SECRET }, Total: 777123 }, { Success: true, ErrorMessage: `[{"x":"${SECRET}"}]` }, { Success: true, Data: `loi: [{"x":"${SECRET}"` }, `[{"x":"${SECRET}"`]) {
      const r = await go(c); assert.equal(r.http_status, 200); assert.ok(!/BIMAT|777123/.test(JSON.stringify(r)), JSON.stringify(r)); assert.match(r.gioi_han.ly_do, /Đã bỏ phần dữ liệu/);
    }
    ans = { Success: true, Data: "Đã ghi nhận vào hàng đợi", ErrorCode: 0, ErrorMessage: "" };
    const r = await go(c); assert.deepEqual(r.response, ans); assert.equal(r.gioi_han, undefined);
    ans = { Success: true, Data: [{ x: 1 }] }; assert.deepEqual((await go(d)).response, ans);
  });
  await c.close(); await d.close();
});
test("danh muc kho khong noi so kho khac cua cong ty", async () => {
  const c = await join("thu-kho", limit([A]));
  misa.mode = "phot_lo";
  const seen = [];
  for (const a of [{}, { take: 1 }, { skip: 2, take: 1 }, { skip: 50 }]) { const r = await c.call("amiskt_get_dictionary", { data_type: 3, ...a }); assert.equal(r.gioi_han.so_dong_da_bo, undefined); assert.ok(!/\d/.test(r.gioi_han.ly_do)); seen.push(JSON.stringify([r.response.Data.length, r.gioi_han])); }
  assert.equal(seen[2], seen[3]); // con kho khac hay het danh sach: tra loi nhu nhau
  await withReply((u) => (/get_dictionary$/.test(u) ? { Success: true, Data: null } : undefined), async () => assert.deepEqual((await c.call("amiskt_get_dictionary", { data_type: 3 })).response.Data, []));
  assert.equal(S.logs().filter((x) => x.nguoi === c.id && x.so_dong_da_bo).length, 2); // nhat ky cua quan tri van ghi
  await c.close();
});
test("ma goc chung tu do he thong dat: xem truoc va ban gui giong nhau, nguoi goi khong chon duoc, hai chung tu khong trung", async () => {
  const c = await join("thu-kho", limit([A])), d = await join("thu-kho", limit([A])), free = await join("thu-kho");
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const args = (x = {}, l = {}) => save({ voucher: [...phieu(7, [line(A, l)], { org_refid: "CUA-KHO-B", refid: g(500), ...x }).voucher, ...phieu(8, [line(A)]).voucher] })[1];
  const sent = () => JSON.parse(S.stub.hits.filter((h) => /\/save$/.test(h.url)).at(-1).body).voucher, seen = new Set();
  const { p, r } = await confirm(c, args({}, { refid: g(1), ref_detail_id: g(2), org_refid: "x" }));
  assert.equal(r.http_status, 200, JSON.stringify(r)); assert.deepEqual(sent(), p.preview.body.voucher); assert.deepEqual(r.org_refid, sent().map((v) => v.org_refid));
  assert.ok(!/CUA-KHO-B|"refid"|ref_detail_id/.test(JSON.stringify(sent()))); assert.match(p.guard_notes.join(), /org_refid/);
  for (const v of sent()) { assert.match(v.org_refid, UUID); seen.add(v.org_refid); }
  const add = async (x, a) => { const q = await confirm(x, a); assert.equal(q.r.http_status, 200, JSON.stringify(q.r)); for (const v of sent()) seen.add(v.org_refid); };
  await add(c, args()); // chung tu giong het, lap lan hai co chu y: ma moi
  await add(d, args()); await add(c, args({ refno: "KHAC" }));
  assert.equal(seen.size, 8);
  // Hai ban xem truoc giong het: chi mot ban gui duoc
  const a = args({ refno: "DOI" }), p1 = await c.call("misa_call_endpoint", a), p2 = await c.call("misa_call_endpoint", a), n = S.stub.hits.filter((h) => /\/save$/.test(h.url)).length;
  assert.deepEqual(p1.preview, p2.preview);
  const two = await Promise.all([p1, p2].map((q) => c.call("misa_call_endpoint", { ...a, confirm_token: q.confirm_code })));
  assert.equal(two.filter((x) => x.http_status === 200).length, 1, JSON.stringify(two)); assert.equal(S.stub.hits.filter((h) => /\/save$/.test(h.url)).length, n + 1);
  assert.equal((await free.call("misa_call_endpoint", args())).preview.body.voucher[0].org_refid, "CUA-KHO-B"); // nguoi khong bi gioi han nhu cu
  for (const x of [c, d, free]) await x.close();
});
test("hop hoi xac nhan: hai lenh giong het dong y cung luc chi gui mot; ma goc gui di la ma da sinh", async () => {
  let free; const gate = new Promise((ok) => { free = ok; });
  const c = await join("thu-kho", limit([A]), { elicit: async () => { await gate; return { action: "accept", content: {} }; } });
  const sent = () => S.stub.hits.filter((h) => /\/save$/.test(h.url)).length, n = sent(), a = save(phieu(7, [line(A)], { refno: "HOP" }));
  const two = [c.call(...a), c.call(...a)]; await new Promise((ok) => setTimeout(ok, 200)); free();
  const r = await Promise.all(two);
  assert.equal(r.filter((x) => x.http_status === 200).length, 1, JSON.stringify(r)); assert.ok(r.some((x) => x.executed === false && /giống hệt/.test(x.error))); assert.equal(sent(), n + 1);
  await c.close();
});
test("ban ghi co truong la: chan dung nguoi do, nguoi khac khong anh huong", async () => {
  const c = await join("thu-kho"), other = await join("thu-kho");
  for (const k of ["gioihan", "Gioi_Han", "gioi_han_moi"]) {
    S.store.edit(c.id, (u) => { u[k] = limit([A]); });
    assert.match(S.store.why(S.store.get(c.id)), /không hiểu/); assert.equal(S.store.verifyCode(c.code), null);
    S.store.edit(c.id, (u) => { delete u[k]; }); assert.equal(S.store.why(S.store.get(c.id)), null);
  }
  S.store.edit(c.id, (u) => { u.gioihan = {}; });
  await assert.rejects(read(c, TON)); assert.equal((await read(other, TON)).http_status, 200);
  await other.close(); await c.close().catch(() => {});
});
test("kiem ke thieu kho o dau phieu: loi noi ro them stock_code o dau phieu; khoa la trong chung tu bi tu choi ke ca khi rong", async () => {
  const c = await join("thu-kho", limit([A], [CN1]));
  for (const x of [{}, { stock_name: "Tất cả", stock_name_en: "All" }, { stock_code: "" }]) await blocked(c, ...save(phieu(19, [line(A)], x)), /thêm stock_code ở đầu phiếu/);
  for (const k of ["ghi chú", "Description", "a-b", "a b", "a\u00ad", "ｍemo", ""]) for (const b of [phieu(7, [line(A, { [k]: "x" })]), phieu(7, [line(A)], { [k]: null })]) await blocked(c, ...save(b), /tên trường chỉ gồm/);
  await c.close();
});
test("mot chi nhanh, bo trong branch_id: dien chi nhanh cua nguoi do thay vi mac dinh cua may chu", async () => {
  const c = await join("thu-kho", limit([C], [CN2])), d = await join("thu-kho", limit([A, C], [CN1, CN2])), e = await join("thu-kho", limit([C]));
  for (const branch_id of [undefined, null, ""]) assert.equal((await c.call(...save(phieu(7, [line(C)], { branch_id })))).preview.body.voucher[0].branch_id, CN2.id);
  assert.equal((await c.call(...save(phieu(7, [line(C)], { branch_id: CN1.id })))).denied, true);
  for (const x of [d, e]) assert.equal((await x.call(...save(phieu(7, [line(C)], { branch_id: undefined })))).preview.body.voucher[0].branch_id, BRANCH); // nhieu hoac khong gioi han chi nhanh: mac dinh cua may chu
  for (const x of [c, d, e]) await x.close();
});
