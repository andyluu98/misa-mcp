// Vong 3: config (MISA_BASE_URL), OTP throttle, normHeaders, che bi mat (khong lam hong du lieu ke toan), parseBody, validate. Offline.
// Cac loi VULN da duoc sua o vong fix3; test giu lai lam hoi quy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { startStub, startMcp, ROOT, NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
// bi mat that (chi trong tien trinh test nay) de kiem tra che theo gia tri tren du lieu ke toan binh thuong
process.env.AMISKT_ACCESS_CODE = "1234567890123456"; // 16 chu so
process.env.ASP_ACCESS_CODE = "98765432"; // 8 chu so
process.env.XLHD_PASSWORD = "Ab12cd"; // ngan, co chu + so
process.env.CRM_API_KEY = "0319472254"; // 10 chu so, giong ma so thue
const { checkBaseUrl } = await import("../src/config.js");
const { mask, normHeaders, request, resetRateLimits, isOtpUrl } = await import("../src/http.js");
const { validateAmisktWrite } = await import("../src/amiskt-validate.js");

let stub;
before(async () => { stub = await startStub(); });
after(async () => { await stub?.close(); });

// ===================== MISA_BASE_URL =====================
test("checkBaseUrl: cac cach lach 'localhost' bang ten mien/nip.io/user-info/IP la deu bi tu choi", () => {
  for (const u of ["http://localhost.evil.com", "http://127.0.0.1.nip.io", "http://localhost@evil.com/", "http://localhost:80@evil.com", "http://localhost%2eevil.com", "http://localhost.", "http://127.0.0.2", "http://0.0.0.0", "http://[::ffff:127.0.0.1]", "http://[::2]", "ws://localhost", "ftp://localhost", "http://evil.com", "file:///etc/passwd", "", "developer.misa.vn", "https://user:pw@developer.misa.vn/apis"]) {
    assert.throws(() => checkBaseUrl(u), Error, u);
  }
});

test("checkBaseUrl: https bat ky, va loopback http (ke ca viet hoa, IPv6 day du, 127.1) duoc chap nhan", () => {
  for (const u of ["https://developer.misa.vn/apis", "HTTPS://DEVELOPER.MISA.VN/apis", "HTTP://LOCALHOST:8080/x", "http://127.0.0.1:9", "http://[::1]:9/", "http://[0:0:0:0:0:0:0:1]/", "http://127.1/"]) {
    assert.doesNotThrow(() => checkBaseUrl(u), u);
  }
});

test("MISA_BASE_URL sai: tien trinh thoat ma != 0, thong bao doc duoc tren STDERR, STDOUT (kenh MCP) khong bi ban", () => {
  const r = spawnSync(process.execPath, ["src/index.js"], { cwd: ROOT, encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: "http://127.0.0.1.nip.io/apis" } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /MISA_BASE_URL phải dùng https/);
  assert.equal(r.stdout, "");
});

test("MISA_BASE_URL co khoang trang/dau / cuoi: gia tri duoc CHUAN HOA (khong ghep thanh duong dan hong '//')", () => {
  assert.equal(checkBaseUrl("  https://x.example/apis  "), "https://x.example/apis");
  assert.equal(checkBaseUrl("https://developer.misa.vn/apis/"), "https://developer.misa.vn/apis");
});

// ===================== OTP throttle + normHeaders =====================
test("OTP: duong dan /token cua meInvoice (hoa/thuong, dau / cuoi, query) deu bi dem; lan thu 4 that bai NGAY (khong ngu), khong gui", async () => {
  resetRateLimits();
  const base = `${stub.url}/itg/meinvoice/invoice/token`;
  const n0 = stub.hits.length;
  const urls = [base, base + "/", base.toUpperCase().replace("HTTP://127.0.0.1", "http://127.0.0.1"), base + "?x=1"];
  for (const u of urls.slice(0, 3)) assert.equal((await request("POST", u, { body: {} })).status, 200);
  const t0 = Date.now();
  const r4 = await request("POST", urls[3], { body: {} });
  assert.ok(Date.now() - t0 < 1000, "khong duoc ngu cho");
  assert.equal(r4.status, 0);
  assert.equal(r4.data._rate_limited, true);
  assert.equal(stub.hits.slice(n0).length, 3);
  resetRateLimits();
});

test("OTP: /token/2fa khong tinh la API gui OTP; isOtpUrl khong khop duong dan khac", () => {
  assert.equal(isOtpUrl("https://h/apis/itg/meinvoice/invoice/token/2fa"), false);
  assert.equal(isOtpUrl("https://h/apis/itg/meinvoice/invoice/token"), true);
  assert.equal(isOtpUrl("https://h/apis/esign/v1/auth/login-api"), true);
  assert.equal(isOtpUrl("https://h/apis/esign/v1/auth/resend-otp-auth"), true);
  assert.equal(isOtpUrl("https://h/apis/amiskt/v1/token"), false);
});

test("normHeaders: ha chu thuong, khoa trung (khac hoa thuong) -> khoa sau thang, bo null/undefined", () => {
  assert.deepEqual(normHeaders({ ClientID: "a", clientid: "b", X: null, Y: undefined, "X-Z": 1 }), { clientid: "b", "x-z": 1 });
  assert.deepEqual(normHeaders(undefined), {});
});

test("tieu de nguoi dung KHONG de len header xac thuc: khoa cam (ke ca hoa thuong lan lon) bi tu choi truoc khi gui", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-r3-123456", AMISKT_ACCESS_CODE: "code-r3-123456" });
  try {
    const n = stub.hits.length;
    for (const h of ["ClientId", "X-MISA-ACCESSTOKEN", "AUTHORIZATION", "x-http-method-override", "X-Method_Override"]) {
      const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: { data_type: 1 }, headers: { [h]: "x" } });
      assert.ok(r.error || /Invalid|không hợp lệ/i.test(JSON.stringify(r)), h);
    }
    assert.equal(stub.hits.slice(n).filter((x) => /get_dictionary/.test(x.url)).length, 0);
  } finally { await m.close(); }
});

// ===================== Che bi mat: khong pha du lieu ke toan =====================
test("che bi mat: so tien, ngay, so hoa don, MST, GUID, so 8/10 chu so trung bi mat NGAN van khong bi thay (chi che theo khoa nhay cam)", () => {
  const data = '{"InvoiceNo":"0000098765432","TaxCode":"0319472254","MST":"0319472254-001","amount":98765432,"n":"98765432","total":1500000,"date":"2026-12-19 08:41:56.857","GUID":"4c5cdf97-4194-488d-9591-c1ea711882e5","code":"12345678901234567"}';
  assert.equal(mask(data), data);
});

test("che bi mat: bi mat toan so >= 13 chu so che theo RANH GIOI CHU SO (khong cat vao so dai hon), ca khi la so tran/chuoi", () => {
  assert.equal(mask('{"x":1234567890123456,"y":"1234567890123456","z":"a1234567890123456b"}'), '{"x":***,"y":"***","z":"a***b"}');
  assert.equal(mask('{"big":12345678901234567,"big2":"01234567890123456"}'), '{"big":12345678901234567,"big2":"01234567890123456"}');
});

test("che bi mat: mat khau ngan co dang dac trung chi che khi dung nguyen tu; khong che chuoi chua no", () => {
  assert.equal(mask("mk Ab12cd, Ab12cdE, xAb12cd"), "mk ***, Ab12cdE, xAb12cd");
});

test("che bi mat: khoa nhay cam voi gia tri so/chuoi van duoc che, tieng Viet va chu 'password' trong van ban thuong khong bi dong vao", () => {
  assert.equal(mask('{"password": 123456789}'), '{"password": "<TOKEN>"}');
  assert.equal(mask("Authorization: Bearer abcdefgh12345678"), "Authorization: Bearer <TOKEN>");
  const normal = '{"note":"password reset requested; Công ty TNHH Một Thành Viên","customer":"Nguyễn Văn A"}';
  assert.equal(mask(normal), normal);
});

// ===================== parseBody (so nguyen/so thuc trong chuoi JSON) =====================
const callBody = (m, body) => m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body });

test("parseBody: du lieu hop le KHONG bi tu choi nham (so dai trong dau nhay, GUID, so hoa don, 2^53-1, so am, so mu nho, chuoi chua dau nhay thoat)", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-r3-123456", AMISKT_ACCESS_CODE: "code-r3-123456" });
  try {
    const ok = [
      '{"inv":"0123456789012345678901234567890","guid":"4c5cdf97-4194-488d-9591-c1ea711882e5","mst":"0319472254-001"}',
      '{"n":9007199254740991,"m":-9007199254740991,"x":1.5e3,"y":-0.000001,"z":1234.5600}',
      '{"note":"so 9007199254740993 va \\"99999999999999999999\\" trong chuoi"}',
      '{"a":[1,2,{"b":123456789012345}],"c":null,"d":true}',
    ];
    for (const b of ok) {
      const n = stub.hits.length;
      const r = await callBody(m, b);
      assert.equal(r.http_status, 200, b);
      const h = stub.hits.slice(n).find((x) => /get_dictionary/.test(x.url));
      assert.deepEqual(JSON.parse(h.body), JSON.parse(b), b);
    }
    for (const b of ['{"a":9007199254740993}', '{"a":-9007199254740993}', '{"a":1e999}', '{"a":[1,{"b":123456789012345678901}]}']) {
      const r = await callBody(m, b);
      assert.match(r.error, /số/, b);
    }
  } finally { await m.close(); }
});

test("VULN (THAP): so thap phan co hon ~16 chu so co nghia (vd 123456789012345.678) bi doi THAM LANG khi gui; chi so NGUYEN moi bi kiem tra", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-r3-123456", AMISKT_ACCESS_CODE: "code-r3-123456" });
  try {
    const n = stub.hits.length;
    const r = await callBody(m, '{"amount":123456789012345.678}');
    const h = stub.hits.slice(n).find((x) => /get_dictionary/.test(x.url));
    assert.ok(r.error || (h && h.body.includes("123456789012345.678")), "phai tu choi hoac gui nguyen gia tri");
  } finally { await m.close(); }
});

test("VULN (THAP): body chuoi 'dau nhay chua dong' + nhieu \\\" lam quet so nguyen chay O(n^2) -> treo tien trinh MCP nhieu giay", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-r3-123456", AMISKT_ACCESS_CODE: "code-r3-123456" });
  try {
    const body = '"' + '\\"'.repeat(50000);
    const t0 = Date.now();
    await callBody(m, body).catch(() => {});
    assert.ok(Date.now() - t0 < 1500, `mat ${Date.now() - t0}ms`);
  } finally { await m.close(); }
});

// ===================== amiskt-validate =====================
test("validate: voucher_type/dictionary_type/khoa ten nguyen mau ('__proto__', 'constructor', 'toString') -> bao loi, khong nem ngoai le, khong lam hong prototype", () => {
  for (const t of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const r = validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: t, branch_id: "b", detail: [{}] }] });
    assert.equal(r.ok, false, t);
    const d = validateAmisktWrite("/amiskt/v1/save_dictionary", { dictionary: [{ dictionary_type: t, branch_id: "b" }] });
    assert.equal(d.ok, false, t);
  }
  const body = JSON.parse('{"voucher":[{"voucher_type":13,"branch_id":"b","__proto__":{"x":1},"constructor":"c","detail":[{"__proto__":{"y":2}}]}]}');
  assert.doesNotThrow(() => validateAmisktWrite("/amiskt/v1/save", body));
  assert.equal({}.x, undefined);
  assert.equal({}.y, undefined);
});

test("validate: gioi han 500 dong/chung tu va 1000 chung tu van chay nhanh voi chung tu hop le co 500 dong", () => {
  const detail = Array.from({ length: 500 }, () => ({ is_description: true }));
  const t0 = Date.now();
  const r = validateAmisktWrite("/amiskt/v1/save", { voucher: Array.from({ length: 1000 }, () => ({ voucher_type: 13, branch_id: "b", detail })) });
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0}ms`);
  assert.ok(r.errors.length + r.warnings.length <= 201);
});

test("VULN (THAP): org_refno rat dai duoc nhan ban vao MOI thong bao loi/canh bao (khuech dai ~100 lan)", () => {
  const r = validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: 13, org_refno: "x".repeat(200000), detail: [{}, {}, {}] }] });
  const total = [...r.errors, ...r.warnings].reduce((a, m) => a + m.length, 0);
  assert.ok(total < 400000, `tong ${total} ky tu`);
});
