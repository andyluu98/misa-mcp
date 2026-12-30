// Tron duong qua MCP cho moi API goi duoc cua AMIS CRM (32) va MISA ASP (27), co va khong co gioi han, voi may chu gia lap bam tai lieu.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll } from "./server-helpers.js";
import { A, B, C, CN1, CN2, g } from "./limits-fixture.js";
import { M, resetM, mockCrm, APP, KEY, AN, BINH, CODE } from "./mock-crm.js";
import { P, resetP, mockAsp } from "./mock-asp.js";

const CAT = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8")).products;
const CRM = ["crm_khach_hang", "crm_don_hang", "crm_hang_hoa", "crm_kho"], CT = ["ct_thu_chi", "ct_mua_hang", "ct_ban_hang", "ct_kho", "ct_khac"];
let S, web;
before(async () => {
  S = await startAll({ env: { ASP_BRANCH_ID: CN1.id } });
  S.stub.full = (req, body) => (/^\/amiscrm\//.test(req.url) ? mockCrm(req, body) : /^\/asp\//.test(req.url) ? mockAsp(req, body) : undefined);
  S.store.changeRoles((rs) => ({ ...rs, "tat-ca": { ten: "Tất cả", xem: ["*"], ghi: [...CRM, ...CT, "hoa_don_phat_hanh"], xoa: [...CRM, ...CT] } }));
  web = await import("../src/http.js");
});
after(async () => { await S?.close(); });
beforeEach(() => { resetM(); resetP(); web?.resetRateLimits(); });
const join = async (gh, vai_tro = "tat-ca") => { const u = S.add(vai_tro); if (gh) S.store.setLimit(u.id, gh); return { ...u, ...(await S.connect(u.code)) }; };
const read = (c, id, x) => c.call("misa_read_endpoint", { id, ...x });
const write = (c, id, body, more) => c.call("misa_call_endpoint", { id, body, ...more });
const go = async (c, id, body) => { const p = await write(c, id, body); return { p, r: p.confirm_code ? await write(c, id, body, { confirm_token: p.confirm_code }) : p }; };
const S1 = (x) => JSON.stringify(x);

const LIST = { 2: "Products", 8: "Contacts", 14: "Customers", 20: "SaleOrders", 26: "Stocks" };
test("CRM khong gioi han: 32 API, dung phuong thuc, duong dan, header, dang body; ket qua tung dong", async () => {
  const c = await join(), done = new Set();
  for (const [n, res] of Object.entries(LIST).map(([k, v]) => [Number(k), v])) {
    const rows = M.data[res], ma = CODE[res];
    const l = await read(c, `AMISCRM:${n}`, { query: { page: 1, pageSize: 10, orderBy: "modified_date", isDescending: true } }); assert.equal(l.response.data.length, rows.length, res);
    assert.equal((await read(c, `AMISCRM:${n + 1}`, { query: { ids: String(rows[0].id) } })).response.data.id, rows[0].id);
    for (const r of rows) assert.equal((await read(c, `AMISCRM:${n + 2}`, { query: { code: r[ma] } })).response.data.id, r.id, r[ma]); // ca ma co khoang trang, &, =
    const them = res === "Stocks" ? { stock_code: "M1", stock_name: "Kho" } : JSON.parse(CAT.AMISCRM.endpoints[n + 2].body_example)[0]; // vi du chinh thuc
    const { p, r } = await go(c, `AMISCRM:${n + 3}`, [them]); assert.deepEqual(p.validation.errors, [], S1(p.validation)); assert.equal(r.http_status, 200, S1(r)); assert.deepEqual(M.sent.at(-1), { method: "POST", res, sub: undefined, body: [them] }); assert.equal(r.response.results[0].success, true); assert.match(r.ket_qua_tung_dong.ket_luan, /1 dòng thành công/);
    const id = r.response.results[0].data, s = await go(c, `AMISCRM:${n + 4}`, [{ id: String(id), description: "sửa" }]); assert.equal(s.r.response.data[0].success, true, S1(s.r)); assert.equal(M.data[res].find((x) => x.id === id)[ma], them[ma]); // chi gui truong can sua
    const x = await go(c, `AMISCRM:${n + 5}`, [id]); assert.deepEqual(M.sent.at(-1).body, [id]); assert.match(x.r.ket_qua_tung_dong.ket_luan, /cả lô 1 mục/); assert.ok(!M.data[res].some((y) => y.id === id));
    for (let i = 0; i < 6; i++) done.add(n + i);
  }
  assert.equal((await read(c, "AMISCRM:32", { query: { page: 1, pageSize: 50, stockID: g(701) } })).response.data.length, 1); done.add(32);
  const t = await go(c, "AMISCRM:33", [{ product_code: "SP1", stock_code: "KHO1", quantity: 3 }]); assert.equal(t.r.http_status, 200); assert.match(t.r.ket_qua_tung_dong.ket_luan, /cả lô/); done.add(33);
  assert.equal(done.size, 32);
  const h = S.stub.hits.filter((x) => /amiscrm\/v1\/(?!Account)/.test(x.url)); assert.ok(h.length && h.every((x) => x.headers.clientid === APP && x.headers["api-key"] === KEY && /^Bearer eyJ/.test(x.headers.authorization)));
  assert.equal(S.stub.hits.filter((x) => /Account/.test(x.url)).length, 1); // mot lan dang nhap cho ca phien
  await c.close();
});
test("CRM: moi API bi gioi han chi cham phan duoc giao; phan khac khong gui gi", async () => {
  const c = await join({ phu_trach: [AN] }), k = await join({ kho_crm: [{ id: g(701), ma: "KHO1", ten: "Kho Một" }] }), sent = () => M.sent.length;
  for (const [n, res] of [[8, "Contacts"], [14, "Customers"], [20, "SaleOrders"]]) {
    const ma = CODE[res], mine = M.data[res].filter((r) => r.owner_name === AN), his = M.data[res].find((r) => r.owner_name === BINH);
    assert.deepEqual((await read(c, `AMISCRM:${n}`, { query: { page: 1 } })).response.data.map((r) => r.id), mine.map((r) => r.id));
    for (const [d, q] of [[1, (r) => ({ ids: String(r.id) })], [2, (r) => ({ code: r[ma] })]]) { assert.equal((await read(c, `AMISCRM:${n + d}`, { query: q(mine[0]) })).response.data.length, 1); assert.equal((await read(c, `AMISCRM:${n + d}`, { query: q(his) })).response.data.length, 0); }
    const a = await go(c, `AMISCRM:${n + 3}`, [{ [ma]: `MOI ${n}&x=1` }]); assert.equal(a.r.response.results[0].success, true, S1(a.r)); assert.equal(M.sent.at(-1).body[0].owner_name, AN); assert.match(a.r.ket_qua_tung_dong.ket_luan, /thành công/);
    assert.equal((await go(c, `AMISCRM:${n + 4}`, [{ id: mine[0].id, description: "x" }])).r.http_status, 200);
    let i = sent(); for (const [d, b] of [[4, [{ id: his.id, description: "x" }]], [5, [his.id]]]) assert.equal((await write(c, `AMISCRM:${n + d}`, b)).denied, true); assert.equal(sent(), i);
    assert.match((await go(c, `AMISCRM:${n + 3}`, [{ [ma]: his[ma] }])).r.error, /không dùng được hoặc chưa kiểm được/); assert.equal(sent(), i);
    assert.equal((await go(c, `AMISCRM:${n + 5}`, [mine[0].id])).r.http_status, 200);
  }
  assert.deepEqual((await read(k, "AMISCRM:26", { query: {} })).response.data.map((r) => r.stock_code), ["KHO1"]);
  for (const [n, q, so] of [[27, { ids: "41" }, 1], [27, { ids: "42" }, 0], [28, { code: "KHO1" }, 1], [28, { code: "KHO2" }, 0], [32, { page: 1, pageSize: 5 }, 1]]) assert.equal((await read(k, `AMISCRM:${n}`, { query: q })).response.data.length, so, `${n} ${S1(q)}`);
  assert.equal((await go(k, "AMISCRM:33", [{ product_code: "SP1", stock_code: "KHO1", quantity: 1 }])).r.http_status, 200); const i = sent();
  for (const [n, b] of [[33, [{ product_code: "SP1", stock_code: "KHO2", quantity: 1 }]], [29, [{ stock_code: "X" }]], [30, [{ id: 41, stock_name: "x" }]], [31, [41]]]) assert.equal((await write(k, `AMISCRM:${n}`, b)).denied, true, String(n));
  assert.equal(sent(), i); await c.close(); await k.close();
});
test("CRM: moi dang khong tim thay deu cho ghi ma moi, ma trung van chan; loi quyen, loi may chu, tra giong nhau cho moi ma thi tu choi", async () => {
  for (const none of ["rong", "null", "obj", "rong_obj", "404", "404trong", "fail", "blank"]) {
    resetM(); web.resetRateLimits(); M.none = none; const c = await join({ phu_trach: [AN] });
    const a = await go(c, "AMISCRM:17", [{ account_number: "MOI" }]); assert.equal(a.r.http_status, 200, `${none} ${S1(a.r)}`); assert.equal(M.sent.length, 1);
    assert.match((await go(c, "AMISCRM:17", [{ account_number: "KH2" }])).r.error, /không dùng được/, none); assert.equal(M.sent.length, 1);
    M.data.SaleOrders = []; assert.equal((await go(c, "AMISCRM:23", [{ sale_order_no: "DH-DAU" }])).r.http_status, 200, `${none}: CRM chua co don hang nao`); await c.close();
  }
  const only = (f) => (req, u) => (/\/code$/.test(u.pathname) ? f(u.searchParams.get("code")) : undefined);
  for (const [ten, f] of Object.entries({
    "403": () => ({ status: 403, json: { success: false } }), "500": () => ({ status: 500, json: { success: false } }), html: () => ({ text: "<html>" }), "404 cho moi ma": () => ({ status: 404, json: { success: false } }), "null cho moi ma": () => ({ json: { success: true, data: null } }),
    "quyen trong than": () => ({ json: { success: false, user_msg: "Bạn không có quyền xem" } }), "dang khac ma ngau nhien": (v) => ({ json: { success: false, code: /^KT[0-9A-F]{20}$/.test(v) ? "A" : "B" } }),
  })) {
    resetM(); web.resetRateLimits(); M.down = only(f); const c = await join({ phu_trach: [AN] });
    assert.match((await go(c, "AMISCRM:17", [{ account_number: "MOI" }])).r.error || "", /không dùng được hoặc chưa kiểm được/, ten); assert.equal(M.sent.length, 0); await c.close();
  }
});
test("CRM: lo co dong loi thi noi ro dong nao, ma nao; CRM bao thanh cong chung cung khong che dong loi", async () => {
  M.reject = (x, i) => (i === 1 ? "Mã số thuế không hợp lệ" : null);
  for (const gh of [undefined, { phu_trach: [AN] }]) {
    const c = await join(gh), { r } = await go(c, "AMISCRM:17", [{ account_number: "A1" + !!gh, account_name: "a" }, { account_number: "A2" + !!gh, account_name: "b" }, { account_number: "A3" + !!gh, account_name: "c" }]);
    assert.match(r.ket_qua_tung_dong.ket_luan, /1\/3 dòng LỖI, 2 dòng đã ghi.*KHÔNG gửi lại cả lô/); assert.deepEqual(r.ket_qua_tung_dong.dong_loi, [{ dong: 2, ma: "A2" + !!gh, ly_do: ["account_number: Mã số thuế không hợp lệ"] }]); await c.close();
  }
  const { crmOutcome: o } = await import("../src/crm-validate.js"), P1 = "/amiscrm/v1/Customers", b = [{ id: 1 }, { id: 2 }];
  assert.match(o("PUT", P1, b, { success: true, data: [{ success: true }, { success: false }] }).ket_luan, /1\/2 dòng LỖI/);
  assert.match(o("POST", P1, b, { success: true, results: [{ success: true }] }).ket_luan, /trả 1 kết quả cho 2 bản ghi/); assert.match(o("POST", P1, b, { success: true }).ket_luan, /CHƯA biết/);
  assert.match(o("POST", P1, b, { success: true, results: [{ success: true }, {}] }).ket_luan, /1 dòng không rõ/); assert.match(o("DELETE", P1, [1, 2], { success: true, data: false }).ket_luan, /KHÔNG báo thành công/); assert.equal(o("POST", "/khac", b, {}), undefined);
});

const day = (v) => JSON.parse(v.replace(/\{\{currentDate\}\}/g, "2026-12-30T00:00:00").replace(/\{\{\$?guid\}\}/g, g(900)));
const SAVE = CAT.ASP.endpoints.filter((e) => /\/save$/.test(e.path));
// Vi du chinh thuc cua tung loai, doi ma hang, don vi, chi nhanh sang danh muc gia lap.
function sample(e, k = A, cn = CN1) {
  const b = day(e.body_example), v = b.voucher[0]; delete b.org_company_code; delete b.dictionary;
  const fix = (o) => { for (const [f, x] of Object.entries(o)) {
    if (x && typeof x === "object") { [x].flat().forEach(fix); continue; }
    if (/^(from_|to_)?stock_id$/.test(f)) o[f] = k.id; else if (/^(from_|to_)?stock_code$/.test(f)) o[f] = k.ma; else if (/^(from_|to_)?stock_name$/.test(f)) o[f] = k.ten; else if (f === "branch_id") o[f] = cn.id;
    else if (f === "inventory_item_id") delete o[f]; else if (f === "inventory_item_code") o[f] = "VT1"; else if (f === "unit_id" || /^main_|^exchange_rate_operator$/.test(f)) delete o[f]; else if (f === "unit_name") o[f] = "Cái";
  } };
  fix(v); v.branch_id = cn.id; if (v.voucher_type === 20) v.detail.forEach((d) => { d.inventory_item_code = "VT1"; d.unit_name = "Cái"; });
  return b;
}
test("ASP khong gioi han: 6 danh muc, 19 loai chung tu theo vi du chinh thuc, xoa de nghi, ton kho; tham so dung tai lieu", async () => {
  const c = await join(), done = new Set();
  for (const s of [false, true]) { P.string = s; for (const n of [2, 3, 4, 5, 6, 7]) { const r = await read(c, `ASP:${n}`, { body: JSON.parse(CAT.ASP.endpoints[n - 1].body_example) }); assert.ok(r.response.Data.length, `${n} ${S1(r)}`); done.add(n); } }
  assert.equal((await read(c, "ASP:28", { body: { stock_id: null, branch_id: null, skip: 0, take: 100 } })).response.Data.length, 3); done.add(28);
  for (const e of SAVE) {
    const { p, r } = await go(c, e.id, sample(e)), v = P.sent.at(-1)?.voucher[0]; assert.equal(r.http_status, 200, `${e.id} ${S1(r).slice(0, 600)}`); assert.deepEqual(P.sent.at(-1), p.preview.body);
    if (e.id !== "ASP:24") assert.equal(p.validation.ok, true, `${e.id} ${S1(p.validation.errors)}`); // vi du cua loai 18 tu lech tong tien
    assert.ok(!/AMIS/.test(S1(p.validation)), e.id); assert.equal(r.verification.verified, "khong_tu_kiem_duoc"); assert.match(r.verification.callback, /MISA ASP không có API đọc kết quả/);
    if ([7, 8, 9, 13].includes(v.voucher_type)) assert.equal(v.detail[0].main_quantity, Number(v.detail[0].quantity), e.id); done.add(Number(e.id.slice(4)));
  }
  const x = await go(c, "ASP:27", { voucher: [{ voucher_type: 13, org_refid: g(901) }] }); assert.equal(x.r.http_status, 200, S1(x.r)); assert.equal(x.p.validation.ok, true); assert.deepEqual(P.deleted[0].voucher, [{ voucher_type: 13, org_refid: g(901) }]); done.add(27);
  assert.equal(done.size, 27); await c.close();
});
test("ASP co gioi han kho, chi nhanh: loai lap duoc thi lap trong pham vi, ngoai pham vi khong gui; danh muc, ton kho loc dung", async () => {
  const c = await join({ san_pham: "ASP", kho: [A], chi_nhanh: [CN1] }), sent = () => P.sent.length, kq = {};
  assert.deepEqual((await read(c, "ASP:4", { body: { data_type: 3, skip: 0, take: 10 } })).response.Data.map((x) => x.stock_code), ["KHO_A"]);
  assert.deepEqual((await read(c, "ASP:28", { body: {} })).response.Data.map((x) => x.stock_code), ["KHO_A"]); assert.equal((await read(c, "ASP:28", { body: { stock_id: C.id } })).denied, true);
  for (const n of [2, 5, 7]) assert.ok((await read(c, `ASP:${n}`, { body: JSON.parse(CAT.ASP.endpoints[n - 1].body_example) })).response.Data.length); for (const n of [3, 6]) assert.equal((await read(c, `ASP:${n}`, { body: JSON.parse(CAT.ASP.endpoints[n - 1].body_example) })).denied, true);
  const strip = (o) => { for (const k of Object.keys(o)) if (o[k] && typeof o[k] === "object") [o[k]].flat().forEach(strip); else if (/contract|^(pu|sa)_order|order_(id|no)$|ref_?(detail_)?id|_refid|refno$|voucher_ref|publish|organization|^in_inward_no|crm|quote|transport|allocation|request/.test(k) && !/^(org_refid|org_refno|refno|refno_finance)$/.test(k)) delete o[k]; };
  for (const e of SAVE) {
    const type = day(e.body_example).voucher[0].voucher_type, i = sent();
    const la = sample(e, C, CN2); assert.equal((await write(c, e.id, la)).denied, true, `${e.id} ngoai pham vi`); assert.equal(sent(), i);
    const b = sample(e); strip(b.voucher[0]); for (const d of [b.voucher[0], ...b.voucher[0].detail]) { for (const k of Object.keys(d)) if (/bank/.test(k) && !/^account_object_bank/.test(k)) delete d[k]; if (type !== 17 && d.inventory_item_code && ![9].includes(type)) d.stock_code = A.ma; }
    if (type === 19) b.voucher[0].stock_code = A.ma;
    const { r } = await go(c, e.id, b); kq[type] = r.http_status === 200 ? "duoc" : r.error;
    if (r.http_status === 200) { assert.equal(P.sent.at(-1).voucher[0].branch_id, CN1.id); assert.equal(sent(), i + 1); } else assert.equal(sent(), i);
  }
  const chan = Object.entries(kq).filter(([, v]) => v !== "duoc"); assert.deepEqual(chan.map(([k]) => k), ["10"], S1(chan)); assert.match(kq[10], /không có trường kho/);
  const thu = sample(SAVE.find((e) => day(e.body_example).voucher[0].voucher_type === 1)); strip(thu.voucher[0]); thu.voucher[0].bank_account_number = "123"; assert.match((await write(c, "ASP:25", thu)).error, /MISA ASP không có API danh mục tài khoản ngân hàng/);
  assert.equal((await write(c, "ASP:27", { voucher: [{ voucher_type: 7, org_refid: "1" }] })).denied, true); await c.close();
});
test("ASP: InvalidAccessToken thi lay token moi mot lan; kiem noi dung bat dung loi rieng cua ASP", async (t) => {
  const c = await join(); t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60000 });
  P.expire = 1; assert.equal((await read(c, "ASP:4", { body: { data_type: 3 } })).response.Data.length, 3); t.mock.timers.reset();
  const b = sample(SAVE.find((e) => e.id === "ASP:18")), v = b.voucher[0], ok = structuredClone(b);
  Object.assign(v, { reftype: 3530, truong_la: 1 }); v.detail[0].stok_code = "x"; delete v.org_refno; const { validateAspSave: k, validateAspDelete: d } = await import("../src/asp-validate.js"), r = k({ ...b, org_company_code: "x", dictionary: [{ a: 1 }] });
  assert.match(r.errors.join("\n"), /org_refno/); assert.match(r.warnings.join("\n"), /reftype" = 3530 không nằm/); assert.match(r.warnings.join("\n"), /truong_la, detail\.stok_code/); assert.match(r.warnings[0], /dictionary/); assert.deepEqual(k({ ...ok, org_company_code: "x" }).errors, []);
  assert.match(k({ voucher: [{ voucher_type: 26 }] }).errors.join(), /không có trong tài liệu/); assert.match(d({ voucher: [{ voucher_type: 99 }, { voucher_type: 13, org_refid: "a" }, { voucher_type: 13, org_refid: "A" }] }).errors.join("\n"), /voucher_type[^]*thiếu org_refid[^]*trùng/); assert.equal(d({}).ok, false); await c.close();
});
test("xem chi tiet API CRM, ASP co danh sach truong cua doi tuong", async () => {
  const c = await join(), e = (id) => c.call("misa_describe_endpoint", { id });
  const o = await e("AMISCRM:23"); assert.ok(o.truong.some((x) => /^account_name \(String\): Mã khách hàng/.test(x))); assert.ok(o.truong_dong_hang.some((x) => /^amount .*Số lượng/.test(x))); assert.match((await e("AMISCRM:18")).truong[0], /^id/);
  const v = await e("ASP:15"); assert.ok(v.truong.some((x) => /^branch_id \(Guid\) \*/.test(x))); assert.ok(v.truong_detail.length > 20 && v.truong_in_outward.length); assert.equal((await e("ASP:27")).truong, undefined); await c.close();
});
