// RED TEAM (ro ri bi mat, stdout, treo/crash). Offline. Test `todo` = LO HONG that su da tai hien.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { startMcp, startStub, ROOT, NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { mask } = await import("../src/http.js");

// ---- Server gia lap co the tuy bien ----
async function startCustom(handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.setHeader("Content-Type", "application/json");
      const out = handler(req, body);
      res.statusCode = out.status || 200;
      res.end(typeof out.body === "string" ? out.body : JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) };
}
const okToken = () => ({ body: { Success: true, Data: JSON.stringify({ access_token: "tok-echo-session-abcdef123456", expired_time: new Date(Date.now() + 3600e3).toISOString() }) } });

// ---------------------------------------------------------------- stdout
test("RL-1 ma nguon khong ghi stdout ngoai SDK (khong console.log/info/debug, process.stdout)", () => {
  // admin.js la lenh quan ly chay tay trong terminal (can in ra man hinh), khong phai tien trinh MCP: chi mien khi khong tep nao khac nap no.
  const files = fs.readdirSync(`${ROOT}/src`).filter((x) => x.endsWith(".js"));
  for (const f of files) assert.ok(!/admin\.js/.test(fs.readFileSync(`${ROOT}/src/${f}`, "utf8")), `${f}: khong duoc nap admin.js`);
  for (const f of files.filter((x) => x !== "admin.js")) {
    const code = fs.readFileSync(`${ROOT}/src/${f}`, "utf8").split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join("\n");
    assert.ok(!/console\.(log|info|debug|dir|table|trace|warn|error)/.test(code), `${f}: console.*`);
    assert.ok(!/process\.stdout|fs\.writeSync\(\s*1\b|writeFileSync\(\s*["']\/dev\/stdout/.test(code), `${f}: ghi stdout truc tiep`);
  }
});

test("RL-2 stdout CHI chua JSON-RPC (ke ca khi loi mang, dong JSON hong, loi cong cu); khong lo bi mat ra stdout/stderr", async () => {
  const SECRETS = { AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911", MEINVOICE_CLIENT_SECRET: "meinv-client-SECRET-9922", MEINVOICE_PASSWORD: "meinv-pass-SECRET-9933", CRM_API_KEY: "crm-api-key-SECRET-9944", CRM_CONNECT_CODE: "crm-connect-SECRET-9955", XLHD_PASSWORD: "xlhd-pass-SECRET-9966", ESIGN_PASSWORD: "esign-pass-SECRET-9977", WESIGN_CLIENT_SECRET: "wesign-sec-SECRET-9988" };
  const child = spawn(process.execPath, ["src/index.js"], { cwd: ROOT, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, MISA_ALLOW_WRITE: "1", MISA_BASE_URL: "http://127.0.0.1:1", ...SECRETS } });
  let out = "", err = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (err += c));
  const send = (o) => child.stdin.write((typeof o === "string" ? o : JSON.stringify(o)) + "\n");
  const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
  const call = (id, name, args) => rpc(id, "tools/call", { name, arguments: args });
  try {
    send(rpc(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "rt", version: "1" } }));
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send("{this is not json");
    send(rpc(2, "tools/list", {}));
    send(call(3, "misa_status", {}));
    send(call(4, "misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x" })); // loi mang
    send(call(5, "misa_call", { product: "AMISKT", method: "POST", path: "/bad path" }));
    send(call(6, "misa_call_endpoint", { id: "NOPE" }));
    send(call(7, "misa_call", { product: "CRM", method: "GET", path: "/x" }));
    send(call(8, "esign_login", {}));
    send(call(9, "meinvoice_verify_2fa", { code: "123456" }));
    send(call(10, "wesign_set_sid", { sid: "sid-xyz" }));
    send(call(11, "misa_call", { product: "AMISCRM", method: "GET", path: "/amiscrm/v1/Customers" }));
    send(call(12, "misa_call", { product: "MEINVOICEBOT", method: "GET", path: "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices/v2/modified" }));
    send(rpc(13, "tools/call", { name: "misa_status", arguments: "not-an-object" }));
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const ids = new Set(out.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l).id; } catch { return null; } }));
      if ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].every((i) => ids.has(i))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally { child.kill(); }
  const lines = out.split("\n").filter((l) => l.trim());
  assert.ok(lines.length >= 12, `chi nhan ${lines.length} dong`);
  for (const l of lines) {
    let j;
    try { j = JSON.parse(l); } catch { assert.fail(`stdout co dong khong phai JSON: ${l.slice(0, 120)}`); }
    assert.equal(j.jsonrpc, "2.0", l.slice(0, 100));
  }
  for (const [k, v] of Object.entries(SECRETS)) {
    if (/CLIENT_ID/.test(k)) continue;
    assert.ok(!out.includes(v), `${k} lo ra stdout`);
    assert.ok(!err.includes(v), `${k} lo ra stderr`);
  }
});

// ---------------------------------------------------------------- Ro ri bi mat
test("RL-3 server phan hoi lai header/body (echo): token phien, access_code, mat khau deu bi che", async () => {
  const SEC = { AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" };
  const s = await startCustom((req, body) => {
    if (/\/token$/.test(req.url)) return okToken();
    return { body: { Success: true, Data: JSON.stringify({ echoHeaders: req.headers, echoBody: body, note: `raw token ${req.headers["x-misa-accesstoken"]} and code access-code-SECRET-9911 end`, nested: { auth: `Bearer ${req.headers["x-misa-accesstoken"]}` } }) } };
  });
  const m = await startMcp({ MISA_BASE_URL: s.url, ...SEC });
  try {
    const r = await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/echo" } });
    const t = r.content[0].text;
    assert.ok(t.includes("echoHeaders"), "phai co echo: " + t.slice(0, 200));
    assert.ok(!t.includes("tok-echo-session-abcdef123456"), "token phien lo");
    assert.ok(!t.includes("access-code-SECRET-9911"), "access_code lo");
    assert.ok(t.includes("cid-visible-123456"), "ClientID khong phai bi mat, khong duoc che");
    // Va qua misa_status khong bao gio hien gia tri bi mat.
    const st = (await m.client.callTool({ name: "misa_status", arguments: {} })).content[0].text;
    assert.ok(!st.includes("access-code-SECRET-9911") && !st.includes("tok-echo-session"));
  } finally { await m.close(); await s.close(); }
});

test("RL-4 loi dang nhap co echo access_code (chuoi thuong): ca `error` va `misa_response` deu bi che", async () => {
  const s = await startCustom((req, body) => ({ body: { Success: false, ErrorMessage: `bad code ${JSON.parse(body || "{}").access_code} for client`, Data: `echo ${JSON.parse(body || "{}").access_code}` } }));
  const m = await startMcp({ MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
  try {
    const t = (await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/x" } })).content[0].text;
    assert.match(t, /Không lấy được token/);
    assert.ok(!t.includes("access-code-SECRET-9911"), t.slice(0, 400));
  } finally { await m.close(); await s.close(); }
});

test("RL-5 bi mat chua dau nhay / backslash: MISA phan hoi lai trong loi dang nhap thi `misa_response` van phai bi che", async () => {
  const SECRET = 'sp"ec\\ial-code-SECRET-9988';
  const s = await startCustom((req, body) => ({ body: { Success: false, ErrorMessage: `bad code ${JSON.parse(body || "{}").access_code} for client` } }));
  const m = await startMcp({ MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: SECRET });
  try {
    const t = (await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/x" } })).content[0].text;
    const esc = JSON.stringify(SECRET).slice(1, -1);
    assert.ok(!t.includes(SECRET) && !t.includes(esc) && !t.includes("ial-code-SECRET-9988"), "bi mat lo ra o dang JSON-escape: " + t.slice(0, 500));
  } finally { await m.close(); await s.close(); }
});

test("RL-6 bi mat dang URL-encode / base64 trong phan hoi", async () => {
  const SECRET = "pass word&SECRET=9911+x";
  const s = await startCustom((req, body) => ({ body: { Success: false, ErrorMessage: `retry with ${encodeURIComponent(JSON.parse(body || "{}").access_code)} or ${Buffer.from(JSON.parse(body || "{}").access_code).toString("base64")}` } }));
  const m = await startMcp({ MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: SECRET });
  try {
    const t = (await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/x" } })).content[0].text;
    assert.ok(!t.includes(encodeURIComponent(SECRET)) && !t.includes(Buffer.from(SECRET).toString("base64")), t.slice(0, 400));
  } finally { await m.close(); await s.close(); }
});

test("RL-7 khoa nhay cam long nhau / dang chuoi JSON long / key=value / Basic / JWT / token khong khoa deu bi che", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop";
  const cases = [
    JSON.stringify({ a: { b: { access_token: "SECRETVALUE-1" } } }),
    JSON.stringify({ x: JSON.stringify({ refresh_token: "SECRETVALUE-1" }) }),
    JSON.stringify({ x: JSON.stringify({ x: JSON.stringify({ password: "SECRETVALUE-1" }) }) }),
    `url?api_key=SECRETVALUE-1&x=1`, `"api_key":"SECRETVALUE-1"`, `{'client_secret': 'SECRETVALUE-1'}`,
    `Authorization: Basic ${Buffer.from("u:SECRETVALUE-1").toString("base64")}`, `Bearer SECRETVALUE-1xx`, jwt,
    `connect_code=SECRETVALUE-1`, `"access-code":"SECRETVALUE-1"`, `sid=SECRETVALUE-1`, `"x-amis-sid": "SECRETVALUE-1"`,
  ];
  for (const c of cases) {
    const m = mask(c);
    assert.ok(!m.includes("SECRETVALUE-1") && !m.includes(jwt) && !m.includes(Buffer.from("u:SECRETVALUE-1").toString("base64")), `lo: ${c} -> ${m}`);
  }
});

test("RL-7b header-style `X-Api-Key: value` / `api-key: value` (khong dau = va khong co dau nhay) bi che", () => {
  for (const c of [`"x_api_key":"SECRETVALUE-1"`, `"my_api_key":"SECRETVALUE-1"`, `X-Api-Key: "SECRETVALUE-1"`, `X-Api-Key: SECRETVALUE-1`, `api-key: SECRETVALUE-1`, `Authorization: Token SECRETVALUE-1`]) {
    assert.ok(!mask(c).includes("SECRETVALUE-1"), `lo: ${c}`);
  }
});

// ---------------------------------------------------------------- Treo / ReDoS
test("RL-8 mask() voi chuoi nhieu backslash (JSON escape) chay tuyen tinh, khong ReDoS", () => {
  const s = "\\".repeat(16000);
  const t = Date.now();
  mask(s);
  const ms = Date.now() - t;
  assert.ok(ms < 300, `mask 16k backslash mat ${ms}ms`);
});

test("RL-9 mask() voi chuoi lap `eyJ` (tien to JWT) khong ReDoS", () => {
  const s = "eyJ".repeat(20000);
  const t = Date.now();
  mask(s);
  const ms = Date.now() - t;
  assert.ok(ms < 300, `mask 60k ky tu eyJ mat ${ms}ms`);
});

test("RL-10 (e2e) body co nhieu backslash lam xem truoc treo server", async () => {
  const stub = await startStub();
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456" });
  try {
    const t = Date.now();
    const r = await m.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { a: "\\".repeat(9000) } });
    const ms = Date.now() - t;
    assert.equal(r.needs_confirmation, true);
    assert.ok(ms < 1000, `xem truoc mat ${ms}ms`);
  } finally { await m.close(); await stub.close(); }
});

test("RL-11 phan hoi lon 20MB tu MISA: bi cat 90k ky tu, server khong crash/khong bi treo vo han", async () => {
  const big = "A".repeat(20 * 1024 * 1024);
  const s = await startCustom((req) => (/\/token$/.test(req.url) ? okToken() : { body: JSON.stringify({ Success: true, Data: big }) }));
  const m = await startMcp({ MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
  try {
    const t = Date.now();
    const r = (await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/big" } })).content[0].text;
    assert.ok(Date.now() - t < 20000, `mat ${Date.now() - t}ms`);
    assert.match(r, /ĐÃ CẮT BỚT/);
    assert.ok((await m.call("misa_status")).write_mode);
  } finally { await m.close(); await s.close(); }
});

test("RL-12 phan hoi khong phai JSON / rong / JSON dang `null` / mang / so: khong crash", async () => {
  const bodies = ["", "not json at all <html>", "null", "[]", "5", '"str"', '{"Success":true,"Data":null}', '{"Success":true,"Data":"{broken"}', '{"Data":"[1,2"}', "{".repeat(100000), "\u0000\u0001"];
  let i = 0;
  const s = await startCustom((req) => (/\/token$/.test(req.url) ? okToken() : { body: bodies[i++ % bodies.length] }));
  const m = await startMcp({ MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
  try {
    for (let k = 0; k < bodies.length; k++) {
      const r = await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: `/amiskt/v1/r${k}` } });
      assert.ok(r.content[0].text.length > 0, `body #${k}`);
    }
    assert.ok((await m.call("misa_status")).write_mode);
  } finally { await m.close(); await s.close(); }
});

test("RL-13 phan hoi 401 lien tuc tren lenh GHI da xac nhan: khong lap vo han, khong gui qua 2 lan", async () => {
  const s = await startCustom((req) => (/\/token$/.test(req.url) ? okToken() : { status: 401, body: { Success: false, ErrorMessage: "Unauthorized" } }));
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
  try {
    const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { u: 1 } };
    const p = await m.call("misa_call", a);
    const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(r.http_status, 401);
    assert.ok(s.hits.filter((h) => h.method === "DELETE").length <= 2, `so lan gui DELETE: ${s.hits.filter((h) => h.method === "DELETE").length}`);
  } finally { await m.close(); await s.close(); }
});

test("RL-14 loi 500/429/503 tren lenh GHI da xac nhan khong bi tu thu lai (khong ghi trung)", async () => {
  for (const status of [429, 500, 502, 503, 504]) {
    const s = await startCustom((req) => (/\/token$/.test(req.url) ? okToken() : { status, body: { Success: false } }));
    const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: s.url, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
    try {
      const a = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ branch_id: "B", voucher_type: 13 }] } };
      const p = await m.call("misa_call", a);
      const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
      assert.equal(r.http_status, status);
      assert.equal(s.hits.filter((h) => h.url === "/amiskt/v1/save").length, 1, `status ${status}`);
    } finally { await m.close(); await s.close(); }
  }
});

test("RL-15 lenh GHI gap dong ket noi bi cat giua chung (socket destroy): outcome UNKNOWN, khong gui lai", async () => {
  let writes = 0;
  const server = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/\/token$/.test(req.url)) { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ Success: true, Data: JSON.stringify({ access_token: "tok-echo-session-abcdef123456" }) })); }
      writes++;
      req.socket.destroy();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: `http://127.0.0.1:${server.address().port}`, AMISKT_CLIENT_ID: "cid-visible-123456", AMISKT_ACCESS_CODE: "access-code-SECRET-9911" });
  try {
    const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { d: 1 } };
    const p = await m.call("misa_call", a);
    const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(r.outcome, "UNKNOWN");
    assert.equal(writes, 1);
  } finally { await m.close(); await new Promise((r) => server.close(r)); }
});

test("RL-16 file .env hong / ky tu la khong lam server crash luc khoi dong", async () => {
  const f = path.join(os.tmpdir(), `misa-rt-${process.pid}.env`);
  fs.writeFileSync(f, "\uFEFF=novalue\n#c\nK\n===\nAMISKT_CLIENT_ID=\"unterminated\nMISA_ALLOW_WRITE=1 # c\n\u0000\u0001\nX=" + "y".repeat(100000) + "\n");
  try {
    const m = await startMcp({ MISA_ENV_FILE: f });
    try { const st = await m.call("misa_status"); assert.ok(st.write_mode); } finally { await m.close(); }
  } finally { fs.renameSync(f, f + ".done"); }
});
