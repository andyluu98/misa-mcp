// Vong 2: Content-Type duy nhat, throttle khong ngu qua 5s, API gui OTP (gioi han cung, khong tu lap lai). Offline, server cuc bo.
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import os from "node:os";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const { request, normHeaders, isOtpUrl, resetRateLimits } = await import("../src/http.js");

const hits = [];
let status = 200;
const server = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    hits.push({ url: req.url, raw: req.rawHeaders });
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end("{}");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const ctValues = (h) => h.raw.reduce((a, v, i) => (i % 2 === 0 && /^content-type$/i.test(v) ? [...a, h.raw[i + 1]] : a), []);

test("normHeaders: ha chu thuong, khoa sau thang, bo undefined", () => {
  assert.deepEqual(normHeaders({ "Content-Type": "a", "content-type": "b", X: undefined, Y: null, ClientID: "c" }), { "content-type": "b", clientid: "c" });
  assert.deepEqual(normHeaders(undefined), {});
});

test("Content-Type: chi MOT gia tri duoc gui du nguoi goi dat 'content-type' hay 'Content-Type'", async () => {
  for (const headers of [{}, { "content-type": "text/plain" }, { "Content-Type": "text/plain" }, { "CONTENT-TYPE": "application/x-www-form-urlencoded", "content-type": "text/plain" }]) {
    hits.length = 0;
    await request("POST", `${base}/ct`, { headers, body: { a: 1 } });
    assert.equal(hits.length, 1);
    const v = ctValues(hits[0]);
    assert.equal(v.length, 1, `so dong content-type: ${JSON.stringify(v)}`);
    assert.ok(!/,/.test(v[0]), v[0]);
  }
  hits.length = 0;
  await request("POST", `${base}/ct`, { headers: { "Content-Type": "text/plain" }, body: "x" });
  assert.equal(ctValues(hits[0])[0], "text/plain", "gia tri cua nguoi goi de len mac dinh");
});

test("Content-Type: header tu reauth handler (khac hoa thuong) cung khong gay trung", async () => {
  const { setReauthHandler } = await import("../src/http.js");
  let n = 0;
  status = 401;
  setReauthHandler(async (_u, old) => { n++; status = 200; return { ...old, "Content-Type": "application/json", ClientID: "new" }; });
  hits.length = 0;
  const r = await request("POST", `${base}/re`, { headers: { clientid: "old" }, body: {}, retry: true });
  setReauthHandler(null);
  assert.equal(n, 1);
  assert.equal(r.status, 200);
  assert.equal(ctValues(hits.at(-1)).length, 1);
  const cid = hits.at(-1).raw.reduce((a, v, i) => (i % 2 === 0 && /^clientid$/i.test(v) ? [...a, hits.at(-1).raw[i + 1]] : a), []);
  assert.deepEqual(cid, ["new"]);
  status = 200;
});

test("API gui OTP: toi da 3 lan/10 phut, lan thu 4 tra loi gioi han toc do NGAY va khong gui", async () => {
  resetRateLimits();
  assert.ok(isOtpUrl(`${base}/esign/v1/auth/login-api`) && isOtpUrl(`${base}/esign/v1/auth/resend-otp-auth`) && isOtpUrl(`${base}/itg/meinvoice/invoice/token`));
  assert.ok(!isOtpUrl(`${base}/itg/meinvoice/invoice/token/2fa`) && !isOtpUrl(`${base}/itg/meinvoice/invoice/templates`));
  hits.length = 0;
  const t0 = Date.now();
  const rs = [];
  for (let i = 0; i < 5; i++) rs.push(await request("POST", `${base}/esign/v1/auth/login-api`, { body: {} }));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(hits.length, 3);
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 0, 0]);
  assert.match(rs[3].data._error, /^Đang giới hạn tốc độ, thử lại sau \d+ giây/);
  assert.equal(rs[3].data._rate_limited, true);
  // resend-otp-auth dung chung nhom eSign
  assert.equal((await request("POST", `${base}/esign/v1/auth/resend-otp-auth`, { body: {} })).status, 0);
  // san pham khac khong bi anh huong
  assert.equal((await request("POST", `${base}/itg/meinvoice/invoice/token`, { body: {} })).status, 200);
});

test("API gui OTP: KHONG BAO GIO tu lap lai (5xx) du retry:true, khong lam moi token khi 401", async () => {
  resetRateLimits();
  const { setReauthHandler } = await import("../src/http.js");
  let reauth = 0;
  setReauthHandler(async () => { reauth++; return { Authorization: "x" }; });
  for (const st of [503, 401]) {
    status = st;
    hits.length = 0;
    resetRateLimits();
    const r = await request("POST", `${base}/esign/v1/auth/login-api`, { body: {}, retry: true });
    assert.equal(r.status, st);
    assert.equal(hits.length, 1, `status ${st}: chi 1 lan gui`);
  }
  setReauthHandler(null);
  assert.equal(reauth, 0);
  status = 200;
});

test("throttle: cho > 5s thi tra loi gioi han toc do ngay (khong ngu), lenh thu 11 cua meInvoice templates", async () => {
  resetRateLimits();
  hits.length = 0;
  const t0 = Date.now();
  const rs = [];
  for (let i = 0; i < 12; i++) rs.push(await request("GET", `${base}/itg/meinvoice/invoice/templates`));
  assert.ok(Date.now() - t0 < 3000, `mat ${Date.now() - t0}ms`);
  assert.equal(hits.length, 10);
  assert.equal(rs.filter((r) => r.data._rate_limited).length, 2);
  assert.match(rs[11].data._error, /Đang giới hạn tốc độ, thử lại sau (\d+) giây/);
  assert.ok(rs[11].data.retry_after >= 50 && rs[11].data.retry_after <= 61);
});
