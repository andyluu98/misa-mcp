// CRM theo nguoi phu trach va kho CRM: qua may chu that voi CRM gia lap.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startAll } from "./server-helpers.js";
import { reply, A, CN1, SECRET, g } from "./limits-fixture.js";
import { crm, crmReply, resetCrm, AN, BINH, K1, K2 } from "./crm-fixture.js";

let S;
before(async () => { S = await startAll(); });
after(async () => { await S?.close(); });
beforeEach(() => { resetCrm(); delete crm.noPaging; delete crm.answer; S.stub.reply = (u, b, m) => crmReply(u, b, m) ?? reply(u, b); });
const join = async (vai_tro, gh, opt) => { const u = S.add(vai_tro); if (gh) S.store.setLimit(u.id, gh); return { ...u, ...(await S.connect(u.code, opt)) }; };
const read = (c, n, query) => c.call("misa_read_endpoint", { id: `AMISCRM:${n}`, query });
const write = (c, n, body, more) => c.call("misa_call_endpoint", { id: `AMISCRM:${n}`, body, ...more });
const both = async (c, n, body) => { const p = await write(c, n, body); return p.confirm_code ? { p, r: await write(c, n, body, { confirm_token: p.confirm_code }) } : { p, r: p }; };
const clean = (r) => { const t = JSON.stringify(r); assert.ok(!/BIMAT|777123|"total/i.test(t), t.slice(0, 600)); return r; };
const own = { phu_trach: [AN] };
async function denied(c, n, body, re) { const k = crm.sent.length, r = await write(c, n, body); assert.equal(r.denied, true, JSON.stringify([body, r]).slice(0, 500)); if (re) assert.match(r.error, re); clean(r); assert.equal(crm.sent.length, k); return r; }

test("danh sach: may chu tu doc nhieu trang, chi giu dong cua nguoi phu trach, khong lo tong so; trang dau la 0 hay 1 deu khong sot, khong trung", async () => {
  const c = await join("kinh-doanh", own);
  for (const n of [14, 8, 20]) for (const first of [0, 1]) {
    crm.firstPage = first;
    const a = clean(await read(c, n, { page: 1, pageSize: 5 })), b = clean(await read(c, n, { page: 2 }));
    assert.equal(a.gioi_han.con_nua, true); assert.match(a.gioi_han.ghi_chu, /page=2/); assert.equal(b.gioi_han.con_nua, false);
    const ids = [...a.response.data, ...b.response.data].map((x) => x.id);
    assert.deepEqual([...ids].sort((x, y) => x - y), Array.from({ length: 12 }, (_, i) => i * 100 + 50), `${n} ${first}`); assert.equal(new Set(ids).size, 12);
  }
  assert.ok(S.logs().filter((x) => x.nguoi === c.id).at(-1).so_dong_da_bo > 0); // chi nhat ky cua quan tri thay
  crm.noPaging = true; const x = clean(await read(c, 14, {})); assert.equal(x.response.data.length, 1); assert.equal(x.gioi_han.con_nua, false); // CRM phot lo phan trang
  await c.close();
});
test("khop ten: chi bo qua dang Unicode, khoang trang, hoa thuong; thieu, gan giong, ky tu an, long nhau, dung chung deu bi bo", async () => {
  const c = await join("kinh-doanh", { phu_trach: [AN, "Lê Hà"] }), ok = [AN, AN.normalize("NFD"), "  nguyễn  VĂN an ", "LÊ HÀ"];
  const bad = [BINH, "Nguyễn Văn Ân", "Nguyen Van An", "Nguyễn Văn An (NV01)", "Nguyễn Văn", `${AN}\u200b`, "Nguyễn\u200bVăn An", "", null, undefined, 5, [AN], { a: AN }, `${AN}, ${BINH}`];
  const row = (o, x) => ({ owner_name: o, name: "n", is_public: true, ...x });
  const long = [{ khach: { owner_name: BINH } }, { khach: JSON.stringify([{ owner_name: BINH }]) }, { ct: '[{"owner_name": hong' }, { Owner_Name: BINH }, { OwnerName: BINH }, { account_owner_name: BINH }];
  crm.rows.Customers = [...ok.map((o) => row(o)), ...bad.map((o) => row(o, { name: SECRET })), ...long.map((x) => row(AN, { ...x, name: SECRET })), { name: SECRET, OwnerName: AN }, "x", null].map((r, i) => (r && typeof r === "object" ? { id: i, ...r } : r));
  const r = clean(await read(c, 14, {})); assert.equal(r.response.data.length, ok.length); assert.equal(r.gioi_han.con_nua, false);
  await c.close();
});
test("du lieu CRM dang la: khong hien, khong bao tong; loi giua chung thi noi ro", async () => {
  const c = await join("kinh-doanh", own);
  for (const w of [() => ({ success: true, data: { items: [{ owner_name: AN, x: SECRET }], total: 5 } }), () => ({ success: true, data: `[{"x":"${SECRET}"` }), () => `<html>${SECRET}`, () => ({ success: false, error_message: SECRET }), () => ({ success: true, data: [], Data: [{ x: SECRET }] })]) {
    crm.wrap = w; const r = clean(await read(c, 14, {})); assert.ok(!r.response.data?.length, JSON.stringify(r));
  }
  resetCrm(); const keep = crm.wrap; let n = 0; crm.wrap = (...a) => (++n > 4 ? { success: false } : keep(...a));
  const r = clean(await read(c, 14, {})); assert.match(r.gioi_han.loi, /dở dang/); assert.equal(r.gioi_han.con_nua, true); assert.ok(r.response.data.length > 0);
  await c.close();
});
test("doc theo ID, theo ma: ban ghi cua nguoi khac tra loi giong het ban ghi khong ton tai", async () => {
  const c = await join("kinh-doanh", own), same = (r) => JSON.stringify({ ...r, path: 0 });
  for (const [n, key, mine, other, none] of [[15, "ids", "50", "51", "999999"], [16, "code", "KH50", "KH51", "KH999999"], [9, "ids", "50", "51", "999999"], [22, "code", "DH50", "DH51", "KHONG-CO"]]) {
    assert.equal(clean(await read(c, n, { [key]: mine })).response.data[0].owner_name, AN);
    const a = clean(await read(c, n, { [key]: other })), b = await read(c, n, { [key]: none });
    assert.equal(same(a), same(b)); assert.deepEqual(a.response.data, []);
  }
  assert.equal(same(await read(c, 15, { ids: "50,51" })), same(await read(c, 15, { ids: "50,999999" }))); // lo tron
  const none = same(await read(c, 15, { ids: "999999" }));
  for (const one of [() => ({ success: false, error_message: "not found" }), () => ({ success: true, data: null }), (all) => ({ success: true, data: all[0] }), (all) => ({ success: true, data: all.slice(0, 49) }), () => "hong"]) { crm.one = one; assert.equal(same(await read(c, 15, { ids: "51" })), none); }
  for (const q of [{ IDS: "50" }, { ids: "50", Ids: "51" }, { ids: "50", x: "1" }, {}]) assert.equal((await read(c, 15, q)).denied, true);
  await c.close();
});
test("them moi: tu dien nguoi phu trach; ten khac, truong chu so huu la, id, ma trung cua nguoi khac deu bi chan", async () => {
  const c = await join("kinh-doanh", own), d = await join("kinh-doanh", { phu_trach: [AN, BINH] });
  const { p, r } = await both(c, 17, [{ account_number: "MOI1", account_name: "X" }, { account_number: "MOI2", owner_name: " nguyễn văn AN" }]);
  assert.equal(r.http_status, 200, JSON.stringify(r)); assert.deepEqual(crm.sent[0].body, p.preview.body); assert.deepEqual(crm.sent[0].body.map((x) => x.owner_name), [AN, AN]); assert.equal(r.response.data[0].data, 9001);
  for (const x of [{ owner_name: BINH }, { owner_name: `${AN}\u200b` }, { Owner_Name: BINH }, { ownername: BINH }, { owner_id: "5" }, { "owner_name ": BINH }, { ct: { owner_name: BINH } }, { ct: JSON.stringify({ owner_name: BINH }) }, { id: "51" }, { account_id: "51" }, { account_number: "KH51" }, { "ｏwner_name": BINH }]) await denied(c, 17, [{ account_name: "X", ...x }]);
  await denied(c, 17, [{ account_name: "OK" }, { account_name: "X", owner_name: BINH }]);
  await denied(d, 17, [{ account_name: "X" }], /owner_name/); assert.equal((await write(d, 17, [{ account_name: "X", owner_name: BINH }])).needs_confirmation, true);
  for (const b of [{ account_name: "X" }, [], ["x"], Array.from({ length: 21 }, () => ({ account_name: "X" }))]) await denied(c, 17, b);
  await c.close(); await d.close();
});
test("sua, xoa: moi ID trong lo phai cua nguoi do; khong doc duoc thi chan; khong chuyen cho nguoi ngoai danh sach", async () => {
  const c = await join("kinh-doanh", own), { r } = await both(c, 18, [{ id: "50", account_name: "Mới" }, { id: 150 }]);
  assert.equal(r.http_status, 200, JSON.stringify(r)); assert.deepEqual(crm.sent[0].body, [{ id: "50", account_name: "Mới" }, { id: 150 }]);
  for (const b of [[{ id: "51" }], [{ id: "50" }, { id: "51" }], [{ id: "999999" }], [{ id: "050" }], [{ id: "50,51" }], [{ id: ["50"] }], [{ Id: "51", account_name: "x" }], [{ id: "50", Id: "51" }], [{ account_name: "x" }], [{ id: "50", owner_name: BINH }], [{ id: "50", owner_name: "" }]]) await denied(c, 18, b);
  await denied(c, 18, [{ id: "51" }], /Không tìm thấy khách hàng/);
  for (const one of [() => ({ success: false }), () => "hong", (all) => ({ success: true, data: all[0] }), (all) => ({ success: true, data: [{ owner_name: AN }] }), (all) => ({ success: true, data: [{ id: 50, owner_name: AN }, { id: 50, owner_name: BINH }] })]) { crm.one = one; await denied(c, 18, [{ id: "50" }]); }
  crm.one = null;
  S.store.changeRoles((rs) => ({ ...rs, "kd-xoa": { ...rs["kinh-doanh"], ten: "KD xóa", xoa: ["crm_khach_hang", "crm_don_hang"] } }));
  const x = await join("kd-xoa", own);
  assert.equal((await both(x, 19, [50, "150"])).r.http_status, 200);
  for (const b of [[50, 51], ["51"], [{ id: 50 }], {}, []]) await denied(x, 19, b);
  await c.close(); await x.close();
});
test("doi chu so huu giua buoc xem truoc va gui: khong gui, ca ma xac nhan lan hop hoi", async () => {
  const c = await join("kinh-doanh", own), body = [{ id: "50", account_name: "x" }], p = await write(c, 18, body);
  crm.rows.Customers[49].owner_name = BINH;
  assert.equal((await write(c, 18, body, { confirm_token: p.confirm_code })).denied, true);
  const e = await join("kinh-doanh", own, { elicit: async () => { crm.rows.Customers[149].owner_name = BINH; return { action: "accept", content: {} }; } });
  assert.equal((await write(e, 18, [{ id: "150" }])).denied, true); assert.equal(crm.sent.length, 0);
  await c.close(); await e.close();
});
test("don hang: khach hang, khach hang tren hoa don, don hang cha phai thuoc pham vi", async () => {
  const c = await join("kinh-doanh", own), dh = (x) => [{ sale_order_no: "MOI", account_name: "KH50", ...x }];
  assert.equal((await both(c, 23, dh({ parent_name: "DH50", billing_account: "KH150", sale_order_product_mappings: [{ product_code: "A", stock_name: "KHOHH" }] }))).r.http_status, 200);
  for (const x of [{ account_name: "KH51" }, { account_name: "Công ty A" }, { billing_account: "KH51" }, { parent_name: "DH51" }, { sale_order_no: "DH51" }]) await denied(c, 23, dh(x));
  await denied(c, 23, dh({ account_name: "KH51" }), /account_number/); await denied(c, 24, [{ id: "50", account_name: "KH51" }]);
  assert.equal((await write(c, 24, [{ id: "50", account_name: "KH150" }])).needs_confirmation, true);
  await c.close();
});
test("tra loi cua lenh ghi CRM: chi ket qua, loi; khong kem ban ghi", async () => {
  const c = await join("kinh-doanh", own); let i = 0;
  for (const a of [{ success: true, data: { owner_name: BINH, x: SECRET }, total: 777123 }, [{ success: false, validate_infos: [{ error_message: `trùng [{"x":"${SECRET}"}]`, field_name: "a", row: { x: SECRET } }] }], { success: true, data: [{ id: 1, x: SECRET }] }]) { crm.answer = a; const { r } = await both(c, 17, [{ account_number: `T${i++}` }]); assert.equal(r.http_status, 200); clean(r); }
  crm.answer = { success: false, data: [{ success: false, validate_infos: [{ error_message: "Thiếu tên", field_name: "account_name" }] }] };
  assert.equal((await both(c, 17, [{ account_number: "T9" }])).r.response.data[0].validate_infos[0].error_message, "Thiếu tên");
  await c.close();
});
test("chi co --phu-trach: phan ngoai CRM theo vai tro nhu cu; dung cung --kho thi CRM mo dung phan phu trach", async () => {
  const c = await join("kinh-doanh", own), d = await join("kinh-doanh", { san_pham: "AMISKT", kho: [A], ...own }), e = await join("kinh-doanh", { san_pham: "AMISKT", kho: [A] }), f = await join("kinh-doanh");
  assert.equal((await c.call("misa_read_endpoint", { id: "AMISKT:44", body: {} })).response.Data.length, 3); assert.equal((await read(c, 2, {})).http_status, 200); assert.equal((await read(c, 32, { page: 1, pageSize: 5 })).http_status, 200);
  assert.equal((await d.call("misa_read_endpoint", { id: "AMISKT:44", body: {} })).response.Data.length, 1); assert.ok(clean(await read(d, 14, {})).response.data.length);
  for (const n of [2, 32, 26]) assert.equal((await read(d, n, { page: 1, pageSize: 5 })).denied, true, String(n));
  assert.match((await read(e, 14, {})).error, /--phu-trach/); assert.match((await read(e, 32, { page: 1, pageSize: 5 })).error, /--kho-crm/);
  await denied(d, 23, [{ account_name: "KH50", sale_order_product_mappings: [{ stock_name: "KHOHH" }] }], /kho CRM/);
  const all = await read(f, 14, { page: 1, pageSize: 100 }); assert.equal(all.response.data.length, 100); assert.equal(all.gioi_han, undefined);
  const seen = (await d.call("misa_list_endpoints", { product: "AMISCRM", limit: 200 })).endpoints.map((x) => x.id);
  assert.deepEqual(seen, [8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24].map((n) => `AMISCRM:${n}`));
  for (const x of [c, d, e, f]) await x.close();
});

const kho = { san_pham: "AMISKT", kho: [A], chi_nhanh: [CN1], kho_crm: [K1] };
test("ton kho CRM: ep stockID; CRM phot lo bo loc thi khong hien gi; dong ghi kho khac bi bo; bo so tong hop", async () => {
  const c = await join("thu-kho", kho), q = { page: 1, pageSize: 50 };
  crm.ledgerFilter = false;
  assert.match((await read(c, 32, q)).error, /Không xác nhận được CRM lọc/);
  crm.ledgerFilter = true;
  const r = clean(await read(c, 32, q)); assert.deepEqual(r.response.data, [{ async_id: g(401), product_code: "SP1", main_stock_quantity: 5 }]);
  assert.equal(new URL(S.stub.hits.at(-1).url, "http://x").searchParams.get("stockID"), K1.id);
  crm.ledger = [{ stock_code: K2.ma }, { stockId: K2.id }, { ct: JSON.stringify([{ stock_code: K2.ma }]) }, { stock_code: K1.ma }].map((x) => [K1, { product_code: x.stock_code === K1.ma ? "OK" : SECRET, ...x }]);
  assert.deepEqual(clean(await read(c, 32, q)).response.data.map((x) => x.product_code), ["OK"]);
  for (const x of [{ stockID: K2.id }, { stockID: K1.ma }, { stockid: K2.id }, { StockID: K2.id }, { stockID: K1.id, STOCKID: K2.id }]) assert.equal((await read(c, 32, { ...q, ...x })).denied, true, JSON.stringify(x));
  const two = await join("thu-kho", { ...kho, kho_crm: [K1, K2] }); assert.match((await read(two, 32, q)).error, /nhiều kho CRM/);
  await c.close(); await two.close();
});
test("kho CRM: danh sach, tra cuu chi con kho duoc giao; ghi ton kiem stock_code va doi chieu voi CRM; khong sua danh muc kho", async () => {
  S.store.changeRoles((rs) => ({ ...rs, "kho-crm": { ...rs["thu-kho"], ten: "Kho CRM", ghi: ["ct_kho", "crm_kho"], xoa: ["crm_kho"] } }));
  const c = await join("kho-crm", kho);
  assert.deepEqual((await read(c, 26, {})).response.data.map((x) => x.stock_code), [K1.ma]);
  const drop = (r) => ({ ...r, path: 0 }); assert.deepEqual(drop(await read(c, 28, { code: K2.ma })), drop(await read(c, 28, { code: "KHONG" }))); assert.equal((await read(c, 28, { code: K1.ma })).response.data.length, 1);
  const line = (x) => [{ product_code: "SP1", stock_code: K1.ma, quantity: 3, ...x }];
  assert.equal((await both(c, 33, line())).r.http_status, 200);
  for (const b of [line({ stock_code: K2.ma }), line({ stock_code: "crm_1" }), line({ stock_code: "" }), line({ Stock_Code: K2.ma }), line({ stock_id: K2.id }), [...line(), ...line({ stock_code: K2.ma })], line()[0]]) await denied(c, 33, b);
  const p = await write(c, 33, line()); crm.stocks[0].stock_code = "KHAC"; crm.stocks[1].stock_code = K1.ma; // ma bi gan cho kho khac
  assert.match((await write(c, 33, line(), { confirm_token: p.confirm_code })).error, /--kho-crm/);
  for (const [n, b] of [[29, [{ stock_code: "M" }]], [30, [{ id: "1" }]], [31, [1]]]) await denied(c, n, b);
  await c.close();
});
