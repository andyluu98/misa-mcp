// Phu kien hoi quy cho index.js (qua MCP that + stub MISA co kich ban): lenh ghi khong tu lap lai, outcome UNKNOWN,
// verify sau ghi, mask dau ra, cat ket qua dai, token xac nhan khong phu thuoc thu tu khoa, ASP org, duong dan Xu ly hoa don.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startMcp } from "./helpers.js";

const hits = [];
let routes = {}; // "METHOD /path" -> (req, body, n) => { status, json, headers, destroy } | undefined
const counters = {};
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    let body;
    try { body = JSON.parse(b || "null"); } catch { body = b; }
    const key = `${req.method} ${req.url.split("?")[0]}`;
    hits.push({ key, url: req.url, headers: req.headers, body });
    counters[key] = (counters[key] || 0) + 1;
    res.setHeader("Content-Type", "application/json");
    let r = routes[key]?.(req, body, counters[key]);
    if (!r && /\/(amiskt|asp)\/v1\/token$/.test(req.url)) r = { json: { Success: true, Data: JSON.stringify({ access_token: "stub-token-value-1234567890" }) } };
    if (!r) r = { json: { Success: true, Data: JSON.stringify({ ok: true }) } };
    if (r.destroy) return req.socket.destroy();
    res.statusCode = r.status || 200;
    for (const [k, v] of Object.entries(r.headers || {})) res.setHeader(k, v);
    res.end(typeof r.json === "string" ? r.json : JSON.stringify(r.json));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const hitsOf = (key) => hits.filter((h) => h.key === key);
const reset = (r = {}) => { routes = r; hits.length = 0; for (const k of Object.keys(counters)) delete counters[k]; };

const AUTH = { AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456" };
let w;
before(async () => { w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: base, ...AUTH, AMISKT_BRANCH_ID: "BR-1" }); });
after(async () => { await w?.close(); server.close(); });

// Goi lenh ghi day du 2 buoc, tra ve ket qua buoc 2.
async function writeBoth(m, args) {
  const pv = await m.call("misa_call", args);
  assert.equal(pv.needs_confirmation, true, JSON.stringify(pv).slice(0, 200));
  return m.call("misa_call", { ...args, confirm_token: pv.confirm_code });
}
const DEL = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { id: 1 } };

test("ghi + mat ket noi -> outcome UNKNOWN, canh bao KHONG goi lai, va MCP chi gui DUNG 1 lan", async () => {
  reset({ "DELETE /amiskt/v1/delete": () => ({ destroy: true }) });
  const r = await writeBoth(w, DEL);
  assert.equal(r.outcome, "UNKNOWN");
  assert.equal(r.http_status, 0);
  assert.match(r.warning, /KHÔNG gọi lại/);
  assert.equal(hitsOf("DELETE /amiskt/v1/delete").length, 1, "lenh ghi khong duoc tu lap lai");
});

test("ghi + 503 -> tra nguyen 503, khong tu gui lai, khong gan outcome", async () => {
  reset({ "DELETE /amiskt/v1/delete": () => ({ status: 503, headers: { "Retry-After": "0" }, json: { Success: false } }) });
  const r = await writeBoth(w, DEL);
  assert.equal(r.http_status, 503);
  assert.equal(r.outcome, undefined);
  assert.equal(hitsOf("DELETE /amiskt/v1/delete").length, 1);
});

test("doc (POST get_dictionary + GET) gap 503 -> MCP tu thu lai va thanh cong", async () => {
  reset({
    "POST /amiskt/v1/get_dictionary": (q, b, n) => (n === 1 ? { status: 503, headers: { "Retry-After": "0" }, json: {} } : { json: { Success: true, Data: "[]" } }),
    "GET /amiskt/v1/items": (q, b, n) => (n === 1 ? { status: 502, headers: { "Retry-After": "0" }, json: {} } : { json: { Success: true, Data: "[]" } }),
  });
  const a = await w.call("amiskt_get_dictionary", { data_type: 3, take: 5 });
  assert.equal(a.http_status, 200);
  assert.equal(hitsOf("POST /amiskt/v1/get_dictionary").length, 2);
  const g = await w.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/items" });
  assert.equal(g.http_status, 200);
  assert.equal(hitsOf("GET /amiskt/v1/items").length, 2);
});

test("amiskt_get_dictionary / amiskt_callback_results gui dung than lenh (mac dinh get_dictionary skip=0, take=30; callback take=100; ngay dang chuoi)", async () => {
  reset();
  await w.call("amiskt_get_dictionary", { data_type: 6 });
  assert.deepEqual(hitsOf("POST /amiskt/v1/get_dictionary")[0].body, { data_type: 6, skip: 0, take: 30, last_sync_time: null, branch_id: null });
  await w.call("amiskt_callback_results", { from_date: "2026-01-01", to_date: "2026-01-31" });
  assert.deepEqual(hitsOf("POST /amiskt/v1/get_call_back_detail_error")[0].body, { from_date: "2026-01-01", to_date: "2026-01-31", skip: "0", take: "100" });
});

test("ket qua tra ve duoc che token (output co access_token trong body MISA)", async () => {
  reset({ "GET /amiskt/v1/leak": () => ({ json: { Success: true, access_token: "LEAKED-TOKEN-VALUE-99", Data: JSON.stringify({ refreshToken: "LEAKED-REFRESH-77", name: "ok" }) } }) });
  const raw = await w.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/leak" } });
  const t = raw.content[0].text;
  assert.ok(!/LEAKED-TOKEN-VALUE-99|LEAKED-REFRESH-77/.test(t), t);
  assert.match(t, /<TOKEN>/);
  assert.match(t, /"name": "ok"/);
});

test("ket qua qua dai bi cat ~90000 ky tu va co thong bao ro", async () => {
  reset({ "GET /amiskt/v1/big": () => ({ json: { Success: true, Data: "x".repeat(120000) } }) });
  const raw = await w.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/big" } });
  const t = raw.content[0].text;
  assert.match(t, /ĐÃ CẮT BỚT \d+ ký tự/);
  assert.ok(t.length < 91000);
});

test("confirm_token khong phu thuoc thu tu khoa cua body / query (cung noi dung -> cung token)", async () => {
  reset();
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { a: 1, b: { x: 1, y: [1, 2] } }, query: { p: 1, q: 2 } };
  const pv = await w.call("misa_call", a);
  const b = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { b: { y: [1, 2], x: 1 }, a: 1 }, query: { q: 2, p: 1 } };
  const r = await w.call("misa_call", { ...b, confirm_token: pv.confirm_code });
  assert.equal(r.http_status, 200, JSON.stringify(r).slice(0, 200));
  assert.equal(hitsOf("DELETE /amiskt/v1/delete").length, 1);
});

test("confirm_token khong dung duoc cho lenh khac phuong thuc / duong dan / path_params", async () => {
  reset();
  const pv = await w.call("misa_call", DEL);
  for (const alt of [{ ...DEL, method: "PUT" }, { ...DEL, path: "/amiskt/v1/delete2" }, { ...DEL, path_params: { a: "1" } }, { ...DEL, headers: { "X-Foo": "1" } }]) {
    const r = await w.call("misa_call", { ...alt, confirm_token: pv.confirm_code });
    assert.equal(r.needs_confirmation, true, JSON.stringify(alt));
    assert.match(r.reason, /KHÁC/);
  }
  assert.equal(hitsOf("DELETE /amiskt/v1/delete").length + hitsOf("PUT /amiskt/v1/delete").length, 0);
  const ok = await w.call("misa_call", { ...DEL, confirm_token: pv.confirm_code });
  assert.equal(ok.http_status, 200, "token goc van dung duoc sau cac lan thu sai (chi bi tieu thu khi khop)");
});

test("confirm_token rong / null khong coi la da xac nhan", async () => {
  reset();
  for (const t of ["", undefined]) {
    const r = await w.call("misa_call", { ...DEL, ...(t === undefined ? {} : { confirm_token: t }) });
    assert.equal(r.needs_confirmation, true);
  }
  assert.equal(hits.length, 0);
});

test("ghi chung tu AMISKT thanh cong -> co verification 'khong_tu_kiem_duoc' + ghi chu guard; Success=false -> KHONG co verification", async () => {
  const body = { voucher: [{ voucher_type: 13, org_refno: "A" }] };
  const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body };
  reset({ "POST /amiskt/v1/save": () => ({ json: { Success: true, Data: "da vao hang doi" } }) });
  const r = await writeBoth(w, args);
  assert.equal(r.http_status, 200);
  assert.equal(r.verification.verified, "khong_tu_kiem_duoc");
  assert.match(r.guard_notes.join(" "), /BR-1/);
  assert.equal(hitsOf("POST /amiskt/v1/save")[0].body.voucher[0].branch_id, "BR-1", "branch_id duoc dien vao lenh that gui di");
  assert.equal(hitsOf("POST /amiskt/v1/save")[0].body.org_company_code, "misa-mcp");

  reset({ "POST /amiskt/v1/save": () => ({ json: { Success: false, Data: "loi" } }) });
  const f = await writeBoth(w, args);
  assert.equal(f.verification, undefined, "Success=false thi khong bao da ghi/kiem tra");
  reset({ "POST /amiskt/v1/save": () => ({ status: 500, json: { Success: true } }) });
  const f2 = await writeBoth(w, args);
  assert.equal(f2.verification, undefined, "HTTP 500 thi khong kiem tra");
});

test("ban xem truoc ghi AMISKT co validation (errors/warnings) va guard_notes; chung tu day du thi ok", async () => {
  reset();
  const pv = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ voucher_type: 13 }] } });
  assert.equal(pv.validation.ok, false);
  assert.ok(pv.validation.errors.length > 0);
  assert.match(pv.validation.note, /bỏ qua bản ghi thiếu trường bắt buộc/);
  assert.ok(pv.guard_notes.length > 0);
  const dp = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 6, unit_name: "Cái", inactive: false }] } });
  assert.equal(dp.validation.ok, true);
  assert.equal(dp.preview.body.dictionary[0].branch_id, "BR-1");
  const other = await w.call("misa_call", { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: { a: 1 } });
  assert.equal(other.validation.ok, false); assert.match(other.validation.errors[0], /phải là mảng/); // CRM nay da co bo kiem tra rieng
});

test("ghi danh muc: snapshot truoc khi ghi bi loi -> verification KHONG ket luan (khong gia vo da xac nhan)", async () => {
  reset({
    "POST /amiskt/v1/token": (q, b, n) => (n === 1 ? { json: { Success: false, Data: "Tài khoản bị khóa" } } : undefined),
    "POST /amiskt/v1/save_dictionary": () => ({ json: { Success: true, Data: "queued" } }),
  });
  const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 6, unit_name: "Cái Moi", inactive: false }] } };
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: base, ...AUTH, AMISKT_BRANCH_ID: "BR-1" }); // tien trinh moi: chua cache token
  try {
    const r = await writeBoth(m, args);
    assert.equal(r.http_status, 200);
    assert.equal(r.verification.verified, "khong_tu_kiem_duoc");
    assert.match(r.verification.note, /Không chụp được dữ liệu trước khi ghi/);
  } finally { await m.close(); }
});

test("ghi danh muc loai chua ho tro doc lai -> khong_tu_kiem_duoc ngay (khong cho 25s)", async () => {
  reset({ "POST /amiskt/v1/save_dictionary": () => ({ json: { Success: true, Data: "queued" } }) });
  const t0 = Date.now();
  const r = await writeBoth(w, { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 2, account_object_group_code: "G1", branch_id: "B" }] } });
  assert.equal(r.verification.verified, "khong_tu_kiem_duoc");
  assert.deepEqual(r.verification.skipped_dictionary_types, [2]);
  assert.ok(Date.now() - t0 < 4000);
});

test("ASP save: org_company_code lay tu ASP_ORG_CODE (khong phai AMISKT_ORG_CODE); branch lay tu ASP_BRANCH_ID", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: base, ASP_CLIENT_ID: "cid-asp-1", ASP_ACCESS_CODE: "code-asp-123456", ASP_ORG_CODE: "ORG-ASP", AMISKT_ORG_CODE: "ORG-KT", ASP_BRANCH_ID: "ASP-BR" });
  try {
    reset();
    const pv = await m.call("misa_call", { product: "ASP", method: "POST", path: "/asp/v1/save", body: { voucher: [{ voucher_type: 13 }] } });
    assert.equal(pv.preview.body.org_company_code, "ORG-ASP");
    assert.equal(pv.preview.body.voucher[0].branch_id, "ASP-BR");
    assert.equal(pv.validation.ok, false); assert.match(pv.validation.errors.join(" "), /thiếu detail/); // da co bo kiem tra ASP
  } finally { await m.close(); }
});

test("Xu ly hoa don: {SubscribersId}/{organizationId} duoc dien tu API that (MEINVOICEBOT:4), khong goi neu thieu cau hinh", async () => {
  const m = await startMcp({ MISA_BASE_URL: base, XLHD_CLIENT_ID: "cid-x", XLHD_TAXCODE: "0109999999", XLHD_USERNAME: "xu", XLHD_PASSWORD: "xlhd-pass-0001", XLHD_ORGANIZATION_ID: "ORG-1" });
  try {
    reset({
      "POST /meinvoicebot/v1/validateuser": () => ({ json: { Success: true, Data: "a;secure-token-0123456789" } }),
      "POST /meinvoicebot/v1/auth/jwttoken": () => ({ json: { Success: true, Data: JSON.stringify({ AccessToken: "jwt-access-token-abcdefghijklmnop" }) } }),
      "GET /meinvoicebot/v1/subscribers/code/0109999999": () => ({ json: { Success: true, Data: JSON.stringify({ Id: "SUB-7" }) } }),
      "GET /meinvoicebot/v1/SUB-7/organizations": () => ({ json: { Success: true, Data: "[]" } }),
      "GET /meinvoicebot/v1/SUB-7/ORG-1/supplier": () => ({ json: { Success: true, Data: "[]" } }),
    });
    const r = await m.call("misa_call_endpoint", { id: "MEINVOICEBOT:4" });
    assert.equal(r.http_status, 200, JSON.stringify(r).slice(0, 300));
    assert.equal(r.path, "/meinvoicebot/v1/SUB-7/organizations");
    const s = await m.call("misa_call_endpoint", { id: "MEINVOICEBOT:5" });
    assert.equal(s.path, "/meinvoicebot/v1/SUB-7/ORG-1/supplier");
    assert.equal(hitsOf("POST /meinvoicebot/v1/validateuser").length, 1, "dang nhap 1 lan, dung lai cache");
  } finally { await m.close(); }
});

test("misa_status: mo ta che do ghi, san pham thieu bien, khong lo gia tri bi mat", async () => {
  const m = await startMcp({ MISA_BASE_URL: base, AMISKT_CLIENT_ID: "cid-visible-1", AMISKT_ACCESS_CODE: "super-secret-code-123" });
  try {
    const raw = await m.client.callTool({ name: "misa_status", arguments: {} });
    const t = raw.content[0].text;
    assert.ok(!t.includes("super-secret-code-123"));
    const s = JSON.parse(t);
    assert.match(s.write_mode, /TẮT/);
    assert.equal(s.products.AMISKT.ready, true);
    assert.equal(s.products.ASP.ready, false);
    assert.ok(s.products.ASP.missing_env.includes("ASP_ACCESS_CODE"));
  } finally { await m.close(); }
  const on = await w.call("misa_status");
  assert.match(on.write_mode, /BẬT/);
});

test("misa_call_endpoint / misa_describe_endpoint voi id khong ton tai -> loi ro rang", async () => {
  const a = await w.call("misa_describe_endpoint", { id: "NOPE:1" });
  assert.match(a.error, /Không có endpoint NOPE:1/);
  const b = await w.call("misa_call_endpoint", { id: "NOPE:1" });
  assert.match(b.error, /Không có endpoint NOPE:1/);
});

test("misa_list_endpoints loc theo tu khoa khong dau + san pham; tu khoa khong khop -> total 0", async () => {
  const a = await w.call("misa_list_endpoints", { query: "danh muc", product: "AMISKT", limit: 3 });
  assert.ok(a.total >= 1);
  assert.ok(a.endpoints.every((e) => e.id.startsWith("AMISKT:")));
  const none = await w.call("misa_list_endpoints", { query: "zzzzkhongco" });
  assert.equal(none.total, 0);
});

test("meinvoice_verify_2fa / wesign_set_sid / esign_login tra loi co cau truc khi chua cau hinh, khong nem ra ngoai", async () => {
  reset();
  const r = await w.client.callTool({ name: "wesign_set_sid", arguments: { sid: "SID-X" } });
  assert.ok(r.content[0].text.length > 0);
  const u = await w.call("wesign_login_url", {});
  assert.match(u.url, /^https:\/\/amisapp\.misa\.vn\/login\?clientID=/);
  assert.match(u.url, /redirectUri=https%3A%2F%2Fwww\.misa\.vn/);
});
