// Offline (stub HTTP): token that bai khong duoc cache (C3), danh sach duong dan xac thuc chinh xac (I2),
// 2FA meInvoice: negative cache + trang thai theo luong (I11), nhieu don vi Xu ly hoa don (I12), han dung NaN (I10), mask token da cache (I8).
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import os from "node:os";

const hits = [];
let handler = () => null; // (url, bodyObj, req) => { status?, json } | null
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    let body = {};
    try { body = JSON.parse(b || "{}"); } catch {}
    hits.push({ url: req.url, headers: req.headers, body });
    const r = handler(req.url, body, req) || { json: { Success: true, Data: "{}" } };
    res.statusCode = r.status || 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(r.json));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const count = (re) => hits.filter((h) => re.test(h.url)).length;

process.env.MISA_BASE_URL = base;
process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
Object.assign(process.env, {
  AMISKT_CLIENT_ID: "cid-amis", AMISKT_ACCESS_CODE: "access-code-test-0001",
  MEINVOICE_CLIENT_ID: "cid-inv", MEINVOICE_CLIENT_SECRET: "inv-client-secret-1", MEINVOICE_TAXCODE: "0312345678",
  MEINVOICE_USERNAME: "ketoan@congty.vn", MEINVOICE_PASSWORD: "inv-password-1234",
  XLHD_CLIENT_ID: "cid-xlhd", XLHD_TAXCODE: "0109999999", XLHD_USERNAME: "xlhd-user", XLHD_PASSWORD: "xlhd-pass-12345",
});
delete process.env.XLHD_ORGANIZATION_ID;
const auth = await import("../src/auth.js");
const { mask } = await import("../src/http.js");
test.after(() => server.close());

const TOKEN = "stub-token-value-1234567890";
const okToken = (extra = {}) => ({ json: { Success: true, Data: JSON.stringify({ access_token: TOKEN, ...extra }) } });

test("C3: Success=false voi Data la thong bao loi khong bi cache lam token; lan sau dang nhap lai", async () => {
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? { json: { Success: false, Data: "Tài khoản bị khóa" } } : null);
  await assert.rejects(() => auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary"), /khóa/);
  assert.equal(auth.sessionState().AMISKT, undefined, "khong duoc co token trong cache");
  assert.equal(count(/amiskt\/v1\/token/), 1);

  // Success:true nhung "token" khong dung dinh dang (co khoang trang / qua ngan) cung khong nhan
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? { json: { Success: true, Data: "Lỗi không xác định" } } : null);
  await assert.rejects(() => auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary"), /Không lấy được token/);
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? { status: 500, json: { Success: true, Data: JSON.stringify({ access_token: TOKEN }) } } : null);
  await assert.rejects(() => auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary"), /Không lấy được token/);
  assert.equal(count(/amiskt\/v1\/token/), 3, "moi lan that bai la mot lan goi lai, khong cache");

  // Het loi: lan ke tiep dang nhap lai va nhan token. expired_time rac (NaN) -> han mac dinh hop le (I10)
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? okToken({ expired_time: "khong-phai-ngay" }) : null);
  const h = await auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary");
  assert.equal(h["X-MISA-AccessToken"], TOKEN);
  assert.equal(h.ClientID, "cid-amis");
  assert.equal(count(/amiskt\/v1\/token/), 4);
  assert.match(auth.sessionState().AMISKT, /còn \d+ phút/);
  assert.ok(!/NaN/.test(auth.sessionState().AMISKT));
  await auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary");
  assert.equal(count(/amiskt\/v1\/token/), 4, "token hop le duoc cache");
  const tokenReq = hits.filter((x) => /amiskt\/v1\/token/.test(x.url)).pop();
  assert.equal(tokenReq.body.org_company_code, "misa-mcp", "org code mac dinh thong nhat");
});

test("I8: token da cache bi che theo gia tri o moi noi; ma so thue khong bi che", () => {
  assert.equal(mask(`{"x":"${TOKEN}"}`), '{"x":"***"}');
  assert.equal(mask("MST 0312345678 user ketoan@congty.vn"), "MST 0312345678 user ketoan@congty.vn");
});

test("I2: isAuthPath chi khop dung cac API cap token", () => {
  for (const p of ["/amiskt/v1/token", "/asp/v1/token", "/invoice/token", "/invoice/token/2fa", "/invoice/token/refresh", "/receipt123/token", "/invoiceweb/token",
    "/meinvoicebot/v1/validateuser", "/meinvoicebot/v1/auth/jwttoken", "/amiscrm/v1/Account", "/esign/v1/auth/login-api", "/esign/v1/auth/two-factor-auth",
    "/wesign/v1/auth/credentials", "/apis/itg/meinvoice/invoice/token", "/apis/amiskt/v1/token?x=1"]) {
    assert.ok(auth.isAuthPath(p), `${p} phai la duong dan xac thuc`);
  }
  for (const p of ["/invoice/publishing/token", "/apis/itg/meinvoice/invoice/publishing/token", "/amiskt/v1/get_dictionary", "/invoice/templates",
    "/meinvoicebot/v1/subscribers/code/123", "/amiscrm/v1/Accounts/list", "/esign/v1/certificates", "/get-sid"]) {
    assert.ok(!auth.isAuthPath(p), `${p} KHONG phai duong dan xac thuc`);
  }
});

test("I2: /invoice/publishing/token duoc gan Authorization; cac API token that thi khong", async () => {
  handler = (u) => (/\/invoice\/token$/.test(u) ? okToken() : null);
  const h = await auth.authHeaders("MEINVOICE", "/invoice/publishing/token");
  assert.equal(h.Authorization, `Bearer ${TOKEN}`);
  for (const [code, p] of [["MEINVOICE", "/invoice/token"], ["MEINVOICE", "/invoice/token/2fa"], ["MEINVOICE", "/invoice/token/refresh"], ["MEINVOICE", "/invoiceweb/token"],
    ["MEINVOICE", "/receipt123/token"], ["AMISKT", "/amiskt/v1/token"], ["ASP", "/asp/v1/token"]]) {
    assert.deepEqual(await auth.authHeaders(code, p), {}, `${p} khong duoc gan token`);
  }
});

test("I2: 401 tren duong dan xac thuc khong kich hoat dang nhap lai (khong vong lap)", async () => {
  const { request } = await import("../src/http.js");
  handler = (u) => (u.endsWith("/itg/meinvoice/invoice/token/refresh") ? { status: 401, json: { Success: false } } : null);
  const before = hits.length;
  const r = await request("POST", `${base}/itg/meinvoice/invoice/token/refresh`, { body: {} });
  assert.equal(r.status, 401);
  assert.equal(hits.length - before, 1);
});

test("I11: 2FA meInvoice co negative cache 60s va trang thai rieng tung luong", async () => {
  // Luong receipt123 + invoiceweb: tai khoan can OTP (Success nhung khong co token, co UserID)
  const need2fa = (id) => ({ json: { Success: true, Data: JSON.stringify({ UserID: id, Need2FA: true }) } });
  handler = (u) => (/\/invoiceweb\/token$/.test(u) ? need2fa("W-USER") : /\/receipt123\/token$/.test(u) ? need2fa("R-USER") : null);
  await assert.rejects(() => auth.authHeaders("MEINVOICE", "/invoiceweb/templates"), /xác thực 2 lớp/);
  await assert.rejects(() => auth.authHeaders("MEINVOICE", "/invoiceweb/templates"), /Đã thử gần đây/);
  await assert.rejects(() => auth.authHeaders("MEINVOICE", "/invoiceweb/xyz"), /Đã thử gần đây/);
  assert.equal(count(/invoiceweb\/token$/), 1, "lap lai trong 60s khong goi lai /token (khong spam OTP)");
  await assert.rejects(() => auth.authHeaders("MEINVOICE", "/receipt123/list"), /xác thực 2 lớp/);

  // Luong invoice cung can OTP voi UserID khac; luong khac khong duoc ghi de
  const inv0 = count(/\/invoice\/token$/);
  handler = (u) => (/\/invoice\/token$/.test(u) ? need2fa("I-USER") : /\/invoice\/token\/2fa$/.test(u) ? okToken() : null);
  // luong invoice da co token tu test truoc (publishing) -> xoa bang cach dung luong khac: dung user_id khong can
  const r = await auth.meinvoiceVerify2fa({ code: "123456", flow: "invoiceweb" });
  const req = hits.filter((x) => /invoice\/token\/2fa$/.test(x.url)).pop();
  assert.equal(req.body.UserID, "W-USER", "UserID cua luong invoiceweb, khong bi luong khac ghi de");
  assert.equal(r.status, 200);
  const h = await auth.authHeaders("MEINVOICE", "/invoiceweb/templates");
  assert.equal(h.Authorization, `Bearer ${TOKEN}`, "sau 2FA thanh cong dung duoc ngay (xoa negative cache)");
  await auth.meinvoiceVerify2fa({ code: "123456", flow: "receipt123" });
  assert.equal(hits.filter((x) => /invoice\/token\/2fa$/.test(x.url)).pop().body.UserID, "R-USER");
  assert.equal(count(/\/invoice\/token$/), inv0);
});

test("I12: nhieu don vi ma chua dat XLHD_ORGANIZATION_ID -> bao loi kem danh sach, khong cache, khong doan", async () => {
  handler = (u) => {
    if (u.endsWith("/validateuser")) return { json: { Success: true, Data: "x;secure-token-abcdefghijklmnop" } };
    if (u.endsWith("/auth/jwttoken")) return { json: { Success: true, Data: JSON.stringify({ AccessToken: "jwt-access-token-abcdefghijklmnop" }) } };
    if (/subscribers\/code\//.test(u)) return { json: { Success: true, Data: JSON.stringify({ Id: "SUB-1" }) } };
    if (/\/SUB-1\/organizations$/.test(u)) return { json: { Success: true, Data: JSON.stringify([{ Id: "ORG-A", Name: "Chi nhanh A" }, { Id: "ORG-B", Name: "Chi nhanh B" }]) } };
    return null;
  };
  await assert.rejects(() => auth.botPathVars(), (e) => /ORG-A/.test(e.message) && /ORG-B/.test(e.message) && /XLHD_ORGANIZATION_ID/.test(e.message));
  const subCalls = count(/subscribers\/code\//), orgCalls = count(/\/organizations$/);
  await assert.rejects(() => auth.botPathVars(), /ORG-A/); // khong cache loi don vi: goi lai that
  assert.equal(count(/\/organizations$/), orgCalls + 1);
  assert.equal(count(/subscribers\/code\//), subCalls, "SubscribersId da cache doc lap voi don vi");

  // Khong tim thay subscriber -> loi, khong cache gia tri thieu
  auth.resetBotVars();
  handler = (u) => (/subscribers\/code\//.test(u) ? { json: { Success: false, Data: null } } : u.endsWith("/validateuser") || u.endsWith("/jwttoken") ? null : null);
  await assert.rejects(() => auth.botPathVars(), /SubscribersId/);

  // Chon don vi bang cau hinh -> thanh cong va chi cache khi du ca hai
  process.env.XLHD_ORGANIZATION_ID = "ORG-B";
  handler = (u) => (/subscribers\/code\//.test(u) ? { json: { Success: true, Data: JSON.stringify({ Id: "SUB-1" }) } } : null);
  const v = await auth.botPathVars();
  assert.deepEqual(v, { subscriber: "SUB-1", organization: "ORG-B", tax: "0109999999" });
  const c = count(/subscribers\/code\//);
  await auth.botPathVars();
  assert.equal(count(/subscribers\/code\//), c, "subscriber da duoc cache");
  delete process.env.XLHD_ORGANIZATION_ID;
});
