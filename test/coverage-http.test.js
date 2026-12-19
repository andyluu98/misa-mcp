// Phu kien hoi quy cho http.js: retry chi cho lenh doc, Retry-After, timeout, status 0, lam moi token (401), gioi han toc do, mask dong.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT } from "./helpers.js";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const { request, setReauthHandler, looksLikeTokenError, registerSecret, unregisterSecret, mask } = await import("../src/http.js");

let script = []; // hang doi phan hoi theo thu tu; het thi tra 200 {ok:true}
const hits = [];
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", async () => {
    hits.push({ method: req.method, url: req.url, headers: req.headers, body: b });
    const s = script.shift() || { status: 200, body: { ok: true } };
    if (s.delay) await new Promise((r) => setTimeout(r, s.delay));
    if (s.destroy) return req.socket.destroy();
    res.statusCode = s.status ?? 200;
    for (const [k, v] of Object.entries(s.headers || {})) res.setHeader(k, v);
    res.end(typeof s.body === "string" ? s.body : JSON.stringify(s.body ?? {}));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { setReauthHandler(null); server.close(); });
const reset = (s = []) => { script = s; hits.length = 0; };

test("GET gap 503 -> tu thu lai (mac dinh retry voi GET) va tra 200", async () => {
  reset([{ status: 503, headers: { "Retry-After": "0" } }, { status: 200, body: { ok: 1 } }]);
  const r = await request("GET", `${base}/x`);
  assert.equal(r.status, 200);
  assert.equal(hits.length, 2);
});

test("GET gap 429 / 502 / 504 cung duoc thu lai", async () => {
  for (const st of [429, 502, 504]) {
    reset([{ status: st, headers: { "Retry-After": "0" } }, { status: 200 }]);
    assert.equal((await request("GET", `${base}/x`)).status, 200, String(st));
    assert.equal(hits.length, 2, String(st));
  }
});

test("GET 4xx khac (404) khong thu lai", async () => {
  reset([{ status: 404, body: { e: 1 } }]);
  const r = await request("GET", `${base}/x`);
  assert.equal(r.status, 404);
  assert.equal(hits.length, 1);
});

test("Retry-After (giay) duoc ton trong: cho >= ~1s thay vi backoff 250-500ms", async () => {
  reset([{ status: 503, headers: { "Retry-After": "1" } }, { status: 200 }]);
  const t0 = Date.now();
  await request("GET", `${base}/x`);
  assert.ok(Date.now() - t0 >= 900, `da cho ${Date.now() - t0}ms`);
});

test("Retry-After dang ngay HTTP va gia tri rac van khong lam hong vong lap", async () => {
  reset([{ status: 503, headers: { "Retry-After": new Date(Date.now() + 300).toUTCString() } }, { status: 200 }]);
  assert.equal((await request("GET", `${base}/x`)).status, 200);
  reset([{ status: 503, headers: { "Retry-After": "khong-hop-le" } }, { status: 200 }]);
  assert.equal((await request("GET", `${base}/x`)).status, 200);
  assert.equal(hits.length, 2);
});

test("GET 503 mai mai: dung o 3 lan (MAX_ATTEMPTS), tra trang thai cuoi", async () => {
  reset(Array.from({ length: 6 }, () => ({ status: 503, headers: { "Retry-After": "0" } })));
  const r = await request("GET", `${base}/x`);
  assert.equal(r.status, 503);
  assert.equal(hits.length, 3);
});

test("POST/DELETE mac dinh KHONG thu lai khi 503 (lenh ghi khong tu lap lai)", async () => {
  for (const m of ["POST", "DELETE", "PUT"]) {
    reset([{ status: 503, headers: { "Retry-After": "0" } }, { status: 200 }]);
    const r = await request(m, `${base}/x`, { body: { a: 1 } });
    assert.equal(r.status, 503, m);
    assert.equal(hits.length, 1, m);
  }
});

test("POST retry:true (doc) thi duoc thu lai; GET retry:false thi khong", async () => {
  reset([{ status: 503, headers: { "Retry-After": "0" } }, { status: 200 }]);
  assert.equal((await request("POST", `${base}/x`, { body: {}, retry: true })).status, 200);
  assert.equal(hits.length, 2);
  reset([{ status: 503 }, { status: 200 }]);
  assert.equal((await request("GET", `${base}/x`, { retry: false })).status, 503);
  assert.equal(hits.length, 1);
});

test("loi mang khi ghi -> status 0, _error, khong gui lai; khi doc -> thu lai toi 3 lan", async () => {
  reset([{ destroy: true }, { destroy: true }, { destroy: true }]);
  const w = await request("POST", `${base}/x`, { body: {} });
  assert.equal(w.status, 0);
  assert.match(w.data._error, /Lỗi mạng/);
  assert.equal(hits.length, 1);
  reset([{ destroy: true }, { destroy: true }, { destroy: true }]);
  const g = await request("GET", `${base}/x`);
  assert.equal(g.status, 0);
  assert.equal(hits.length, 3);
});

test("timeout -> status 0 voi thong bao het thoi gian (AbortController)", async () => {
  reset([{ delay: 600, status: 200 }]);
  const r = await request("POST", `${base}/x`, { body: {}, timeoutMs: 100 });
  assert.equal(r.status, 0);
  assert.match(r.data._error, /Hết thời gian chờ/);
});

test("phan hoi khong phai JSON -> data._raw; body chuoi duoc gui nguyen", async () => {
  reset([{ status: 500, body: "MS: Invalid request" }, { status: 200, body: "plain" }]);
  const r = await request("POST", `${base}/x`, { body: "raw-body", reauth: false });
  assert.equal(r.data._raw, "MS: Invalid request");
  assert.equal(hits[0].body, "raw-body");
  assert.equal(hits[0].headers["content-type"], "application/json");
});

test("looksLikeTokenError: 401, 500 'MS: Invalid request', thong bao token o 200/400/403; bo qua Success:true va 404", () => {
  assert.equal(looksLikeTokenError(401, {}), true);
  assert.equal(looksLikeTokenError(500, { _raw: "MS: Invalid request" }), true);
  assert.equal(looksLikeTokenError(500, { _raw: "loi khac" }), false);
  for (const st of [200, 400, 403]) assert.equal(looksLikeTokenError(st, { error: "Invalid token" }), true, String(st));
  assert.equal(looksLikeTokenError(404, { error: "Invalid token" }), false);
  assert.equal(looksLikeTokenError(200, { Success: true, Data: "Invalid token trong noi dung hoa don" }), false, "Success:true thi khong phai loi token");
  assert.equal(looksLikeTokenError(200, { Success: true, Data: "x" }), false);
});

test("reauth: 401 -> goi handler 1 lan, gui lai voi header moi (ca lenh ghi, vi 401 = MISA chua xu ly)", async () => {
  let calls = 0;
  setReauthHandler(async (url, h) => { calls++; return { ...h, Authorization: "Bearer NEW" }; });
  reset([{ status: 401, body: { e: "x" } }, { status: 200, body: { ok: 1 } }]);
  const r = await request("POST", `${base}/x`, { body: {}, headers: { Authorization: "Bearer OLD" } });
  assert.equal(r.status, 200);
  assert.equal(calls, 1);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].headers.authorization, "Bearer OLD");
  assert.equal(hits[1].headers.authorization, "Bearer NEW");
});

test("reauth: loi token trong than 200 chi thu lai voi lenh DOC, KHONG voi lenh ghi", async () => {
  let calls = 0;
  setReauthHandler(async (url, h) => { calls++; return { ...h, Authorization: "Bearer NEW" }; });
  reset([{ status: 200, body: { Message: "Invalid token" } }, { status: 200, body: { ok: 1 } }]);
  const w = await request("POST", `${base}/x`, { body: { a: 1 } });
  assert.equal(hits.length, 1, "lenh ghi khong duoc gui lai");
  assert.equal(calls, 0);
  assert.equal(w.data.Message, "Invalid token");
  reset([{ status: 200, body: { Message: "Invalid token" } }, { status: 200, body: { ok: 1 } }]);
  const g = await request("GET", `${base}/x`);
  assert.equal(hits.length, 2);
  assert.equal(g.data.ok, 1);
  assert.equal(calls, 1);
});

test("reauth: chi 1 lan moi request; handler tra null hoac nem loi -> tra nguyen phan hoi", async () => {
  let calls = 0;
  setReauthHandler(async (url, h) => { calls++; return { ...h, Authorization: "Bearer NEW" }; });
  reset([{ status: 401 }, { status: 401 }, { status: 200 }]);
  const r = await request("GET", `${base}/x`);
  assert.equal(r.status, 401);
  assert.equal(calls, 1, "khong lam moi lan 2");
  setReauthHandler(async () => null);
  reset([{ status: 401 }, { status: 200 }]);
  assert.equal((await request("POST", `${base}/x`, { body: {} })).status, 401);
  assert.equal(hits.length, 1);
  setReauthHandler(async () => { throw new Error("boom"); });
  reset([{ status: 401 }, { status: 200 }]);
  assert.equal((await request("POST", `${base}/x`, { body: {} })).status, 401);
  reset([{ status: 401 }]);
  assert.equal((await request("POST", `${base}/x`, { body: {}, reauth: false })).status, 401);
  setReauthHandler(async () => { calls += 100; return { Authorization: "x" }; });
  const before = calls;
  reset([{ status: 401 }, { status: 200 }]);
  await request("POST", `${base}/x`, { body: {}, reauth: false });
  assert.equal(calls, before, "reauth:false khong goi handler");
  setReauthHandler(null);
});

test("gioi han toc do meInvoice 10 luot/60s: luot thu 11 tra loi 'gioi han toc do' ngay (khong ngu > 5s, khong gui)", () => {
  const code = `
    import http from "node:http";
    const { request } = await import(process.argv[1]);
    let n = 0;
    const s = http.createServer((q, r) => { n++; r.setHeader("Content-Type","application/json"); r.end("{}"); });
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    const b = "http://127.0.0.1:" + s.address().port;
    const rs = [];
    for (let i = 0; i < 12; i++) rs.push(request("POST", b + "/itg/meinvoice/invoice/templates", { body: {} }));
    const out = await Promise.all(rs);
    console.log("SERVED=" + n + " LIMITED=" + out.filter((x) => x.data._rate_limited).length + " MSG=" + out.find((x) => x.data._rate_limited)?.data._error);
    process.exit(0);
  `;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, pathToFileURL(path.join(ROOT, "src", "http.js")).href], {
    cwd: os.tmpdir(), encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MISA_ENV_FILE: path.join(os.tmpdir(), "misa-mcp-test-no-such.env") },
  });
  assert.match(r.stdout, /SERVED=10 LIMITED=2 MSG=Đang giới hạn tốc độ, thử lại sau \d+ giây/, r.stdout + r.stderr);
});

test("API khong thuoc nhom gioi han khong bi cho (12 luot toi /x chay ngay)", async () => {
  reset();
  const t0 = Date.now();
  for (let i = 0; i < 12; i++) await request("GET", `${base}/itg/meinvoice/invoice/other`);
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(hits.length, 12);
});

test("registerSecret / unregisterSecret: che theo gia tri dong; bo qua gia tri ngan hoac khong phai chuoi", () => {
  registerSecret("dyn-secret-value-1");
  assert.equal(mask("a dyn-secret-value-1 b"), "a *** b");
  unregisterSecret("dyn-secret-value-1");
  assert.equal(mask("a dyn-secret-value-1 b"), "a dyn-secret-value-1 b");
  registerSecret("short");
  registerSecret(12345678);
  registerSecret(null);
  assert.equal(mask("short 12345678"), "short 12345678");
});

test("registerSecret giu toi da 200 gia tri gan nhat (gia tri cu nhat bi day ra)", () => {
  const vals = Array.from({ length: 205 }, (_, i) => `evict-secret-${String(i).padStart(4, "0")}`);
  for (const v of vals) registerSecret(v);
  assert.equal(mask(vals[0]), vals[0], "gia tri cu nhat da bi day ra");
  assert.equal(mask(vals[204]), "***");
  for (const v of vals) unregisterSecret(v);
});

test("mask: che Basic, truong secret long trong chuoi, giu gia tri thuong", () => {
  assert.equal(mask("Authorization: Basic dXNlcjpwYXNzd29yZA=="), "Authorization: Basic <TOKEN>");
  assert.ok(!mask('{"clientSecret":"abcdefg123"}').includes("abcdefg123"));
  assert.equal(mask('{"name":"cong ty"}'), '{"name":"cong ty"}');
});
