// Phu kien hoi quy cho auth.js: tung san pham, single-flight, tu lam moi token (401) co chong vong lap, eSign/WeSign.
import "./no-network.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const hits = [];
let handler = () => null; // (url, body, req) => { status?, json, delay? } | null
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", async () => {
    let body = {};
    try { body = JSON.parse(b || "{}"); } catch {}
    hits.push({ method: req.method, url: req.url, headers: req.headers, body });
    const r = handler(req.url, body, req) || { json: { Success: true, Data: "{}" } };
    if (r.delay) await new Promise((x) => setTimeout(x, r.delay));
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
for (const k of ["AMISKT_CLIENT_ID", "AMISKT_ACCESS_CODE", "ASP_CLIENT_ID", "ASP_ACCESS_CODE", "ESIGN_CLIENT_ID", "WESIGN_CLIENT_ID", "CRM_API_KEY", "XLHD_CLIENT_ID", "MEINVOICE_DEVICE_ID"]) delete process.env[k];
const auth = await import("../src/auth.js");
const { request } = await import("../src/http.js");

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
after(() => { Date.now = realNow; server.close(); });

const tok = (n) => `token-${n}-abcdefghijklmnopqrstuvwxyz`;
const ok = (data, extra = {}) => ({ json: { Success: true, Data: typeof data === "string" ? data : JSON.stringify(data), ...extra } });

test("chua cau hinh -> bao thieu bien nao, khong goi mang", async () => {
  const n = hits.length;
  await assert.rejects(() => auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary"), /Chưa cấu hình AMIS Kế toán: thiếu AMISKT_CLIENT_ID, AMISKT_ACCESS_CODE/);
  await assert.rejects(() => auth.authHeaders("ASP", "/asp/v1/x"), /MISA ASP.*ASP_CLIENT_ID/);
  await assert.rejects(() => auth.authHeaders("AMISCRM", "/amiscrm/v1/x"), /CRM_API_KEY/);
  assert.equal(hits.length, n);
  assert.deepEqual(await auth.authHeaders("AMISKT", "/amiskt/v1/token"), {}, "duong dan xac thuc khong can cau hinh");
});

test("AMISKT: single-flight (nhieu loi goi dong thoi chi dang nhap 1 lan), body co org_company_code + access_code", async () => {
  Object.assign(process.env, { AMISKT_CLIENT_ID: "cid-kt", AMISKT_ACCESS_CODE: "access-code-kt-0001" });
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? { ...ok({ access_token: tok(1) }), delay: 80 } : null);
  const rs = await Promise.all([1, 2, 3, 4].map(() => auth.authHeaders("AMISKT", "/amiskt/v1/get_dictionary")));
  assert.equal(count(/amiskt\/v1\/token/), 1);
  for (const h of rs) assert.deepEqual(h, { ClientID: "cid-kt", "X-MISA-AccessToken": tok(1) });
  const req = hits.find((h) => /amiskt\/v1\/token/.test(h.url));
  assert.equal(req.body.access_code, "access-code-kt-0001");
  assert.equal(req.headers.clientid, "cid-kt");
  assert.equal(req.body.org_company_code, "misa-mcp");
  assert.match(auth.sessionState().AMISKT, /^có token, còn \d+ phút$/);
});

test("AMISKT: het han that (expired_time gan) -> lay lai token moi; con han -> dung cache", async () => {
  const n = count(/amiskt\/v1\/token/);
  await auth.authHeaders("AMISKT", "/amiskt/v1/x");
  assert.equal(count(/amiskt\/v1\/token/), n, "con han");
  skew += 12 * 60 * 60 * 1000; // qua han mac dinh 11 gio
  handler = (u) => (u.endsWith("/amiskt/v1/token") ? ok({ access_token: tok(2) }) : null);
  const h = await auth.authHeaders("AMISKT", "/amiskt/v1/x");
  assert.equal(count(/amiskt\/v1\/token/), n + 1);
  assert.equal(h["X-MISA-AccessToken"], tok(2));
});

test("reauth: token da cap > 15s ma gap 401 -> dang nhap lai 1 lan va goi lai thanh cong", async () => {
  skew += 20000; // > 15s ke tu lan cap token
  const n = count(/amiskt\/v1\/token/);
  let apiCalls = 0;
  handler = (u, b, req) => {
    if (u.endsWith("/amiskt/v1/token")) return ok({ access_token: tok(3) });
    if (u.endsWith("/amiskt/v1/x")) {
      apiCalls++;
      return req.headers["x-misa-accesstoken"] === tok(3) ? { json: { Success: true, Data: "fine" } } : { status: 401, json: { Success: false } };
    }
    return null;
  };
  const h = await auth.authHeaders("AMISKT", "/amiskt/v1/x");
  const r = await request("POST", `${base}/amiskt/v1/x`, { headers: h, body: {} });
  assert.equal(r.status, 200);
  assert.equal(apiCalls, 2);
  assert.equal(count(/amiskt\/v1\/token/), n + 1);
});

test("reauth: 401 ngay sau khi vua cap token (< 15s) -> khong dang nhap lai (khong phai do het han)", async () => {
  const n = count(/amiskt\/v1\/token/);
  handler = (u) => (u.endsWith("/amiskt/v1/y") ? { status: 401, json: { Success: false } } : u.endsWith("/amiskt/v1/token") ? ok({ access_token: tok(4) }) : null);
  const h = await auth.authHeaders("AMISKT", "/amiskt/v1/y");
  const r = await request("GET", `${base}/amiskt/v1/y`, { headers: h });
  assert.equal(r.status, 401);
  assert.equal(count(/amiskt\/v1\/token/), n, "khong goi lai /token");
});

test("reauth: duong dan la va duong dan xac thuc khong duoc lam moi", async () => {
  const n = hits.length;
  handler = () => ({ status: 401, json: {} });
  assert.equal((await request("GET", `${base}/khong-biet/x`)).status, 401);
  assert.equal(hits.length - n, 1, "url khong thuoc san pham nao: khong lam moi");
  assert.equal((await request("POST", `${base}/amiskt/v1/token`, { body: {} })).status, 401);
  assert.equal(hits.length - n, 2);
});

test("ASP: dung ASP_ORG_CODE; mac dinh misa-mcp", async () => {
  Object.assign(process.env, { ASP_CLIENT_ID: "cid-asp", ASP_ACCESS_CODE: "access-code-asp-0001", ASP_ORG_CODE: "ORG-ASP" });
  handler = (u) => (u.endsWith("/asp/v1/token") ? ok({ access_token: tok(5) }) : null);
  const h = await auth.authHeaders("ASP", "/asp/v1/get_dictionary");
  assert.equal(h["X-MISA-AccessToken"], tok(5));
  assert.equal(hits.filter((x) => /asp\/v1\/token/.test(x.url)).pop().body.org_company_code, "ORG-ASP");
});

test("AMIS CRM: dang nhap, scheme Bearer mac dinh, scheme rong -> token tran, that bai -> loi", async () => {
  Object.assign(process.env, { CRM_API_KEY: "crm-key-0001-abcdef", CRM_APP_ID: "app1", CRM_CONNECT_CODE: "connect-code-0001" });
  handler = (u) => (/amiscrm\/v1\/Account$/.test(u) ? { json: { Success: false, Data: "sai ma" } } : null);
  await assert.rejects(() => auth.authHeaders("AMISCRM", "/amiscrm/v1/Customers"), /AMIS CRM: không lấy được token/);
  handler = (u) => (/amiscrm\/v1\/Account$/.test(u) ? ok({ token: tok(6) }) : null);
  const h = await auth.authHeaders("AMISCRM", "/amiscrm/v1/Customers");
  assert.deepEqual(h, { "api-key": "crm-key-0001-abcdef", Clientid: "app1", Authorization: `Bearer ${tok(6)}` }); // Clientid: muc Authentication cua tai lieu CRM
  const req = hits.filter((x) => /amiscrm\/v1\/Account$/.test(x.url)).pop();
  assert.deepEqual(req.body, { client_id: "app1", client_secret: "connect-code-0001" });
});

test("meInvoice: luong invoice gui DeviceID, invoiceweb dung khoa viet hoa; token co han 13 ngay (invoice) / 11 gio", async () => {
  Object.assign(process.env, { MEINVOICE_CLIENT_ID: "cid-inv", MEINVOICE_CLIENT_SECRET: "inv-secret-0001", MEINVOICE_TAXCODE: "0312345678", MEINVOICE_USERNAME: "u@x.vn", MEINVOICE_PASSWORD: "inv-pass-0001", MEINVOICE_DEVICE_ID: "dev-1" });
  handler = (u) => (/\/token$/.test(u) ? ok({ access_token: tok(7) }) : null);
  await auth.authHeaders("MEINVOICE", "/invoice/templates");
  await auth.authHeaders("MEINVOICE", "/invoiceweb/templates");
  await auth.authHeaders("MEINVOICE", "/receipt123/list");
  const inv = hits.filter((x) => /meinvoice\/invoice\/token$/.test(x.url)).pop();
  const web = hits.filter((x) => /meinvoice\/invoiceweb\/token$/.test(x.url)).pop();
  const rc = hits.filter((x) => /meinvoice\/receipt123\/token$/.test(x.url)).pop();
  assert.deepEqual(inv.body, { taxcode: "0312345678", username: "u@x.vn", password: "inv-pass-0001", DeviceID: "dev-1" });
  assert.deepEqual(web.body, { TaxCode: "0312345678", UserName: "u@x.vn", Password: "inv-pass-0001" });
  assert.equal(rc.body.DeviceID, undefined);
  assert.equal(inv.headers.clientsecret, "inv-secret-0001");
  const st = auth.sessionState();
  const mins = (k) => Number(/còn (\d+) phút/.exec(st[k])[1]);
  assert.ok(mins("MEINVOICE:invoice") > 12 * 24 * 60, "13 ngay");
  assert.ok(mins("MEINVOICE:invoiceweb") < 12 * 60 && mins("MEINVOICE:invoiceweb") > 10 * 60, "11 gio");
});

test("meInvoice verify 2FA: that bai khong luu token; gui UserID/DeviceID/Code mac dinh", async () => {
  handler = (u) => (/invoice\/token\/2fa$/.test(u) ? { json: { Success: false, Data: "OTP sai" } } : null);
  const r = await auth.meinvoiceVerify2fa({ code: "000000", user_id: "U-1", flow: "receipt123" });
  assert.equal(r.status, 200);
  const req = hits.filter((x) => /token\/2fa$/.test(x.url)).pop();
  assert.equal(req.body.UserID, "U-1");
  assert.equal(req.body.Code, "000000");
  assert.equal(req.body.Remember, true);
  assert.equal(req.body.DeviceID, "dev-1");
  assert.equal(req.body.HasAuthenticator, true);
});

test("Xu ly hoa don: sai tai khoan -> loi; thieu JWT -> loi; thanh cong luu cache", async () => {
  Object.assign(process.env, { XLHD_CLIENT_ID: "cid-x", XLHD_TAXCODE: "0109999999", XLHD_USERNAME: "xu", XLHD_PASSWORD: "xlhd-pass-0001" });
  handler = (u) => (u.endsWith("/validateuser") ? { json: { Success: false, Data: "sai" } } : null);
  await assert.rejects(() => auth.authHeaders("MEINVOICEBOT", "/meinvoicebot/v1/x"), /sai tài khoản hoặc mật khẩu/);
  handler = (u) => (u.endsWith("/validateuser") ? ok("a;secure-token-0123456789") : u.endsWith("/jwttoken") ? { json: { Success: true, Data: JSON.stringify({}) } } : null);
  await assert.rejects(() => auth.authHeaders("MEINVOICEBOT", "/meinvoicebot/v1/x"), /không lấy được JWT/);
  handler = (u) => (u.endsWith("/validateuser") ? ok("a;secure-token-0123456789") : u.endsWith("/jwttoken") ? ok({ AccessToken: tok(8), ExpiredAt: new Date(Date.now() + 3600e3).toISOString() }) : null);
  const h = await auth.authHeaders("MEINVOICEBOT", "/meinvoicebot/v1/x");
  assert.deepEqual(h, { ClientId: "cid-x", Authorization: `Bearer ${tok(8)}` });
  const jw = hits.filter((x) => /jwttoken$/.test(x.url)).pop();
  assert.equal(jw.headers.securetoken, "secure-token-0123456789");
  const n = hits.length;
  await auth.authHeaders("MEINVOICEBOT", "/meinvoicebot/v1/x");
  assert.equal(hits.length, n, "cache");
});

test("Xu ly hoa don: botPathVars: chi 1 don vi thi tu chon (khong can XLHD_ORGANIZATION_ID)", async () => {
  delete process.env.XLHD_ORGANIZATION_ID;
  handler = (u) => {
    if (/subscribers\/code\//.test(u)) return ok({ Id: "SUB-9" });
    if (/\/SUB-9\/organizations$/.test(u)) return ok([{ Id: "ONLY", Name: "Cty", Children: [] }]);
    return null;
  };
  const v = await auth.botPathVars();
  assert.deepEqual(v, { subscriber: "SUB-9", organization: "ONLY", tax: "0109999999" });
});

test("eSign: chua dang nhap -> huong dan; dang nhap that bai khong luu; thanh cong gan Authorization + AuthorizationRM; 401 khong tu lam moi", async () => {
  Object.assign(process.env, { ESIGN_CLIENT_ID: "cid-es", ESIGN_CLIENT_SECRET: "es-secret-0001", ESIGN_USERNAME: "esu", ESIGN_PASSWORD: "es-pass-0001" });
  await assert.rejects(() => auth.authHeaders("ESIGN", "/esign/v1/certs"), /gọi esign_login/);
  handler = (u) => (/login-api$/.test(u) ? { json: { Success: false, Data: "x" } } : null);
  await auth.esignLogin();
  await assert.rejects(() => auth.authHeaders("ESIGN", "/esign/v1/certs"), /gọi esign_login/);
  handler = (u) => (/two-factor-auth$/.test(u) ? { json: { Success: true, data: JSON.stringify({ accessToken: tok(9), remoteSigningAccessToken: tok(10), expiresIn: 3600 }) } } : null);
  await auth.esignVerifyOtp({ code: "123456" });
  const req = hits.filter((x) => /two-factor-auth$/.test(x.url)).pop();
  assert.deepEqual(req.body, { userName: "esu", code: "123456", otpType: 0, remember: true });
  const h = await auth.authHeaders("ESIGN", "/esign/v1/certs");
  assert.deepEqual(h, { ClientID: "cid-es", ClientSecret: "es-secret-0001", Authorization: `Bearer ${tok(9)}`, AuthorizationRM: `Bearer ${tok(10)}` });
  skew += 20000;
  handler = () => ({ status: 401, json: {} });
  const n = hits.length;
  assert.equal((await request("GET", `${base}/esign/v1/certs`, { headers: h })).status, 401);
  assert.equal(hits.length - n, 1, "eSign can nguoi dung dang nhap lai (OTP), khong tu goi lai");
  await assert.rejects(() => auth.authHeaders("ESIGN", "/esign/v1/certs"), /esign_login/, "token cu bi xoa sau 401");
});

test("eSign: expiresIn khong hop le -> dung han mac dinh 24 gio", async () => {
  handler = (u) => (/login-api$/.test(u) ? { json: { Success: true, data: { remoteSigningAccessToken: tok(11), expiresIn: "rac" } } } : null);
  await auth.esignLogin();
  assert.match(auth.sessionState().ESIGN, /còn 14\d\d phút/);
});

test("WeSign: link dang nhap ma hoa tham so; chua co SID -> huong dan; doi SID thanh cong; that bai khong luu", async () => {
  Object.assign(process.env, { WESIGN_CLIENT_ID: "cid we&1", WESIGN_CLIENT_SECRET: "we-secret-0001" });
  assert.equal(auth.wesignLoginUrl("https://a.b/c?d=1"), "https://amisapp.misa.vn/login?clientID=cid%20we%261&redirectUri=https%3A%2F%2Fa.b%2Fc%3Fd%3D1");
  await assert.rejects(() => auth.authHeaders("WESIGN", "/wesign/v1/docs"), /wesign_login_url/);
  handler = (u) => (/auth\/credentials$/.test(u) ? { status: 400, json: { Success: false } } : null);
  await auth.wesignExchangeSid("SID-1");
  await assert.rejects(() => auth.authHeaders("WESIGN", "/wesign/v1/docs"), /wesign_login_url/);
  handler = (u) => (/auth\/credentials$/.test(u) ? ok({ accessToken: tok(12) }) : null);
  await auth.wesignExchangeSid("SID-2");
  assert.equal(hits.filter((x) => /auth\/credentials$/.test(x.url)).pop().headers["x-amis-sid"], "SID-2");
  const h = await auth.authHeaders("WESIGN", "/wesign/v1/docs");
  assert.deepEqual(h, { ClientID: "cid we&1", Authorization: `Bearer ${tok(12)}` });
});

test("san pham la (khong co trong PRODUCTS) -> {} ; sessionState chi liet ke muc co token", async () => {
  assert.deepEqual(await auth.authHeaders("KHAC", "/x"), {});
  const st = auth.sessionState();
  for (const [k, v] of Object.entries(st)) assert.match(v, /còn \d+ phút/, k);
  assert.ok(!("BOT_VARS" in st), "BOT_VARS khong phai token");
});

test("pickToken: Data la chuoi token tran, chap nhan ten truong khac; tu choi khi Success la chuoi 'false'", () => {
  assert.equal(auth.pickToken({ status: 200, data: { Success: true, Data: tok(20) } }, "access_token").token, tok(20));
  assert.equal(auth.pickToken({ status: 200, data: { Data: JSON.stringify({ Token: tok(21) }) } }, "access_token", "Token").token, tok(21));
  assert.equal(auth.pickToken({ status: 200, data: { Success: "false", Data: tok(22) } }, "access_token").token, null);
  assert.equal(auth.pickToken({ status: 200, data: { success: false, Data: tok(22) } }, "access_token").token, null);
  assert.equal(auth.pickToken({ status: 200, data: { Data: JSON.stringify({ access_token: "ngan" }) } }, "access_token").token, null);
  assert.equal(auth.pickToken(null, "x").token, null);
});

test("AUTH_PATHS KHONG co /get-sid (URL dang nhap trinh duyet) va isAuthPath chap nhan tien to /apis + query + hoa thuong", () => {
  assert.ok(!auth.AUTH_PATHS.includes("/get-sid"));
  assert.ok(auth.isAuthPath("/APIS/AMISKT/V1/TOKEN/?a=1"));
  assert.ok(!auth.isAuthPath(undefined));
  assert.ok(!auth.isAuthPath("/amiskt/v1/tokens"));
});
