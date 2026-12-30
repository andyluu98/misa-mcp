// Kiem noi dung CRM, tranh bi MISA khoa ma ket noi, lenh thu-ket-noi doi chieu gia dinh voi du lieu that.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll } from "./server-helpers.js";
import { g, CN1 } from "./limits-fixture.js";
import { M, resetM, mockCrm } from "./mock-crm.js";
import { P, resetP, mockAsp } from "./mock-asp.js";

let S, http, block, V, run;
before(async () => {
  S = await startAll({ env: { ASP_BRANCH_ID: CN1.id } });
  S.stub.full = (req, body) => (/^\/amiscrm\//.test(req.url) ? mockCrm(req, body) : /^\/asp\//.test(req.url) ? mockAsp(req, body) : undefined);
  http = await import("../src/http.js"); block = await import("../src/misa-block.js"); V = (await import("../src/crm-validate.js")).validateCrmWrite; ({ run } = await import("../src/admin.js"));
});
after(async () => { await S?.close(); });
beforeEach(() => { resetM(); resetP(); http?.resetRateLimits(); });
const R = "/amiscrm/v1/", all = (r) => [...r.errors, ...r.warnings].join("\n");

test("CRM, kiem noi dung: vi du chinh thuc cua MISA khong co loi; body, id, kieu, trung ma, ngay, lo lon", () => {
  const cat = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8")).products.AMISCRM.endpoints;
  for (const e of cat.filter((x) => ["POST", "PUT", "DELETE"].includes(x.method) && x.callable !== false && x.id !== "AMISCRM:33")) assert.deepEqual(V(e.method, e.path, JSON.parse(e.body_example)).errors, [], e.id);
  const bad = [["POST", "Customers", { a: 1 }, /phải là mảng/], ["POST", "Customers", [], /phải là mảng/], ["DELETE", "Customers", [{ id: 1 }], /phải là ID/], ["DELETE", "Stocks", [1, "1"], /trùng/], ["PUT", "Contacts", [{ first_name: "a" }], /thiếu id/], ["PUT", "Contacts", [{ id: 1, a: 1 }, { id: "1", a: 1 }], /id trùng/],
    ["POST", "Products", [{ product_code: "A", unit_price: "1.000.000" }], /unit_price phải là số/], ["POST", "Products", [{ product_code: "A", unit_price: "5,5" }], /unit_price/], ["POST", "Products", [{ inactive: "có" }], /true hoặc false/], ["POST", "Contacts", [{ date_of_birth: "30/12/2026" }], /ngày dạng/], ["POST", "Customers", [{ number_of_days_owed: 1.5 }], /số nguyên/],
    ["POST", "Customers", [{ account_number: "a" }, { account_number: "A " }], /account_number trùng/], ["POST", "Customers", ["x"], /đối tượng/], ["POST", "Customers", [{ account_name: ["x"] }], /phải là chuỗi/],
    ["POST", "Stocks/product_ledger", [{ stock_code: "K", quantity: 1 }], /thiếu product_code/], ["POST", "Stocks/product_ledger", [{ product_code: "A", stock_code: "K" }], /quantity bắt buộc/], ["POST", "Stocks/product_ledger", [{ product_code: "A", stock_code: "K", quantity: 1 }, { product_code: "a", stock_code: "k", quantity: 2 }], /trùng/]];
  for (const [m, p, b, re] of bad) { const r = V(m, R + p, b); assert.equal(r.ok, false, JSON.stringify(b)); assert.match(r.errors.join("\n"), re); }
  assert.match(all(V("POST", R + "Customers", [{ acount_name: "a", custom_field13: "x" }])), /tài liệu CRM: acount_name\./); assert.match(all(V("POST", R + "Customers", Array.from({ length: 101 }, (_, i) => ({ account_name: `a${i}` })))), /không nêu giới hạn lô/);
  assert.match(all(V("PUT", R + "Customers", [{ id: 1, website: "", tax_code: null }])), /website, tax_code gửi rỗng/); assert.match(V("PUT", R + "Customers", [{ id: 1, website: "a" }]).ghi_chu, /giữ nguyên/);
  assert.match(V("POST", R + "Stocks/product_ledger", [{ product_code: "A", stock_code: "K", quantity: 1 }]).ghi_chu, /THAY.*CỘNG/); assert.equal(V("GET", R + "Customers", []), undefined); assert.equal(V("POST", R + "Account", {}), undefined);
});
test("CRM, don hang: tong tien theo ca hai cach tinh trong tai lieu, lech thi bao; trang thai la; sua dong hang thi canh bao", () => {
  const line = (x) => ({ product_code: "A", amount: 2, price: 100, to_currency: 200, discount: 20, tax: 18, total: 198, ...x }), dh = (x, l = [line()]) => V("POST", R + "SaleOrders", [{ sale_order_no: "D", account_name: "KH", sale_order_amount: 198, total_summary: "198", tax_summary: 18, sale_order_product_mappings: l, ...x }]);
  assert.equal(dh().ok, true); assert.ok(!/khác|khớp/.test(all(dh())), all(dh())); assert.ok(!/khác|khớp/.test(all(dh({}, [line({ to_currency: 180, total: 198 })])))); // thanh tien da tru chiet khau
  assert.match(dh({ sale_order_amount: 500 }).errors.join(), /sale_order_amount = 500 khác tổng total.*198/); assert.match(dh({ tax_summary: 1 }).errors.join(), /tax_summary/); assert.match(all(dh({}, [line({ total: 300 })])), /total 300 không khớp/); assert.match(all(dh({}, [line({ to_currency: 999 })])), /khác price x amount/);
  assert.match(all(dh({ sale_order_amount: undefined })), /tổng các dòng là 198/); assert.match(all(dh({}, [line({ amount: undefined })])), /SỐ LƯỢNG/); assert.match(all(dh({ status: "Xong" })), /status = "Xong"/); assert.match(all(dh({ account_name: "" })), /MÃ khách hàng/); assert.match(dh({}, "x").errors.join(), /danh sách dòng hàng/);
  assert.match(all(V("PUT", R + "SaleOrders", [{ id: 1, sale_order_product_mappings: [line()] }])), /THAY TOÀN BỘ/);
});
test("CRM: hop hoi xac nhan hien ma, ten, tien cua don hang va loi kiem tra", async () => {
  S.store.changeRoles((rs) => ({ ...rs, crm: { ...rs["kinh-doanh"], ten: "CRM" } })); let msg;
  const c = await S.connect(S.add("crm").code, { elicit: async (r) => { msg = r.params.message; return { action: "accept", content: {} }; } });
  const r = await c.call("misa_call_endpoint", { id: "AMISCRM:23", body: [{ description: "x", book_date: "2026-12-30", due_date: "2026-12-30", phone: "1", status: "Chưa thực hiện", deadline_date: "2026-12-30", sale_order_no: "DHM", account_name: "KH1", sale_order_amount: "abc" }, { sale_order_no: "DHN", account_name: "KH1", sale_order_amount: 5 }] });
  assert.equal(r.http_status, 200); assert.match(msg, /sale_order_no=DHM/); assert.match(msg, /account_name=KH1/); assert.match(msg, /sale_order_amount=5/); assert.match(msg, /CẢNH BÁO: kiểm tra tài liệu thấy 1 lỗi/); await c.close();
});

test("tranh bi khoa: gan 30 loi trong 10 giay thi cho; loi cu roi khoi cua so thi goi tiep; san pham khac khong bi cho", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 }); block.resetBlocks(); const U = "https://x/apis/amiscrm/v1/Customers/code?code=a"; let ngu = 0;
  const sleep = async (ms) => { ngu += ms; t.mock.timers.tick(Math.ceil(ms)); };
  for (let i = 0; i < 70; i++) { assert.equal(await block.beforeCall(U, sleep), null); block.afterCall(U, 404, {}); t.mock.timers.tick(10); }
  assert.ok(ngu > 20000 && ngu < 45000, String(ngu)); assert.equal(await block.beforeCall("https://x/apis/asp/v1/save", async () => assert.fail()), null);
  for (const u of ["amiskt/v1/save", "itg/meinvoice/invoice/status", "meinvoicebot/v1/x"]) { for (let i = 0; i < 25; i++) block.afterCall(`https://x/apis/${u}`, 404, {}); ngu = 0; assert.equal(await block.beforeCall(`https://x/apis/${u}`, sleep), null); assert.ok(ngu > 0, u); } // moi san pham deu co quy tac khoa
});
test("MISA bao qua luot goi hoac da khoa: dung ngay, khong tu thu lai, khong goi mang toi gio MISA cho; lenh ghi bao ro la khong gui", async () => {
  S.store.changeRoles((rs) => ({ ...rs, crm: { ...rs["kinh-doanh"], ten: "CRM" } })); const c = await S.connect(S.add("crm").code), n = () => M.hits.filter((h) => !/Account/.test(h.path)).length;
  const say = (code, at, status) => { M.down = () => ({ status, json: { Success: false, ErrorCode: code, [code === "TooManyRequests" ? "RetryAt" : "UnblockAt"]: new Date(Date.now() + at).toISOString() } }); };
  for (const status of [200, 429]) {
    http.resetRateLimits(); say("TooManyRequests", 30000, status); let i = n(); await c.call("misa_read_endpoint", { id: "AMISCRM:2", query: {} }); assert.equal(n(), i + 1, "khong thu lai");
    M.down = null; assert.match((await c.call("misa_read_endpoint", { id: "AMISCRM:2", query: {} })).response._error, /quá giới hạn lượt gọi.*\d+ giây/); assert.equal(n(), i + 1); assert.equal((await c.call("misa_read_endpoint", { id: "AMISCRM:26", query: {} })).http_status, 200); // API khac van goi duoc
  }
  http.resetRateLimits(); say("KeyBlocked", 600000, 403); await c.call("misa_read_endpoint", { id: "AMISCRM:2", query: {} }); M.down = null; const i = n(), body = [{ account_name: "x" }], p = await c.call("misa_call_endpoint", { id: "AMISCRM:17", body });
  const r = await c.call("misa_call_endpoint", { id: "AMISCRM:17", body, confirm_token: p.confirm_code }); assert.equal(r.executed, false); assert.match(r.error, /TẠM KHÓA.*KHÔNG được gửi/); assert.equal(r.outcome, undefined); assert.equal(n(), i); await c.close();
});
test("CRM: ma token ghi san Bearer, han token lay trong JWT", async () => {
  const { crmTokenOf } = await import("../src/auth.js"); const now = Date.now(), jwt = (exp) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.chu-ky-0123456789`;
  const j = jwt(Math.round(now / 1000) + 600); for (const v of [j, `Bearer ${j}`]) { const r = crmTokenOf({ status: 200, data: { success: true, data: v } }); assert.equal(r.token, j); assert.ok(Math.abs(r.exp - now - 600000) < 5000); }
  assert.ok(crmTokenOf({ status: 200, data: { success: true, data: "token-khong-phai-jwt-0123" } }).exp - now > 49 * 60000); for (const x of [{ status: 200, data: { success: false, data: j } }, { status: 401, data: { data: j } }, { status: 200, data: "Bearer x" }, { status: 0 }]) assert.equal(crmTokenOf(x).token, null);
});

async function cmd(...argv) {
  const keep = process.stdout.write; let text = "";
  process.stdout.write = function (x, ...y) { if (typeof x !== "string") return keep.call(this, x, ...y); text += x; return true; }; // Buffer la khung bao cao cua chinh bo chay test
  try { return { code: await run(argv, S.store), text }; } finally { process.stdout.write = keep; }
}
test("thu-ket-noi: doi chieu gia dinh CRM, ASP; chi goi API doc, khong in du lieu khach hang; CRM, ASP khac tai lieu thi bao SAI", async () => {
  M.none = "404"; const { text } = await cmd("thu-ket-noi"), dong = (re) => text.split("\n").find((l) => re.test(l)) || `khong co ${re}\n${text}`;
  for (const re of [/ĐÚNG .*Trang đầu tiên đánh số 1/, /ĐÚNG .*Khách hàng: trường mã là account_number/, /ĐÚNG .*Khách hàng: mã có khoảng trắng hoặc ký tự đặc biệt tra được/, /ĐÚNG .*Tra mã KHÔNG phân biệt hoa thường/, /ĐÚNG .*Khách hàng: nhận ra được trả lời "không tìm thấy": HTTP 404.*yêu cầu lỗi/, /ĐÚNG .*Đơn hàng: account_name là MÃ/, /ĐÚNG .*stock_name khớp danh mục kho: 1\/1 khớp mã/, /ĐÚNG .*stockID không tồn tại trả rỗng/, /async_id của kho: 2\/2/,
    /ĐÚNG .*Phân trang: skip, take/, /ĐÚNG .*ASP_BRANCH_ID đúng/, /ĐÚNG .*Tồn kho: lọc theo stock_id/, /CHƯA RÕ .*unit_list/, /ĐÚNG .*không có danh mục tài khoản ngân hàng/]) assert.match(text, re, dong(/x/));
  assert.ok(!/ SAI /.test(text.replace(/dòng SAI|SAI\./g, "")), dong(/ SAI /)); assert.ok(!/KH1|KH2|Công ty (Một|Hai|Ba)|DH1|Lê Hà|SP1|Thép|VT1|Khách"/.test(text), text); // ten nguoi phu trach (nhan vien) van in de dat --phu-trach
  assert.ok(M.hits.every((h) => h.method === "GET" || /Account/.test(h.path))); assert.ok(P.hits.every((h) => /token|get_/.test(h.path))); assert.equal(M.sent.length + P.sent.length + P.deleted.length, 0);
  assert.ok(M.hits.length < 90, `CRM ${M.hits.length} lan goi`); assert.ok(P.hits.length < 30, `ASP ${P.hits.length} lan goi`);
  // CRM, ASP that khac tai lieu
  http.resetRateLimits(); resetM(); resetP();
  for (const r of M.data.Customers) { r.owner = r.owner_name; delete r.owner_name; } M.data.SaleOrders.forEach((o) => { o.account_name = "Công ty Một"; }); M.down = (req, u) => (/product_ledger/.test(u.pathname) ? { json: { success: true, data: M.ledger[g(701)] } } : undefined);
  P.dict[3].forEach((s) => { s.branch_id = g(999); }); P.dict[8] = [{ bank_account_number: "1" }]; P.dict[2].forEach((x) => { delete x.unit_id; delete x.unit_name; });
  const x = (await cmd("thu-ket-noi")).text;
  for (const re of [/SAI .*Khách hàng: người phụ trách nằm ở owner_name/, /Trường khác có vẻ chỉ người: owner/, /SAI .*Đơn hàng: account_name là MÃ/, /SAI .*stockID không tồn tại trả rỗng/, /SAI .*Kho: branch_id/, /SAI .*data_type 8 CÓ trả/, /SAI .*Vật tư hàng hóa.*thiếu unit_id, unit_name/, /Gửi nguyên các dòng SAI/]) assert.match(x, re);
  const { checkAsp } = await import("../src/connect-check.js"); let i = 0; const nua = await checkAsp(async () => { if (++i > 2) throw new Error("het gio"); return { http_status: 200, response: { Success: true, Data: [] } }; }); assert.match(nua.dong.join("\n"), /data_type 6[^]*dừng giữa chừng: het gio/);
  http.resetRateLimits(); resetM(); M.down = () => ({ status: 403, json: { success: false } }); assert.match((await cmd("thu-ket-noi")).text, /HỎNG +AMIS CRM: HTTP 403/);
});
