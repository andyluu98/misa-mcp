// RED TEAM vong 2 (lop ghi, xac nhan, header, throttle, OTP, .env). Offline: MISA_BASE_URL tro vao stub cuc bo.
// Test PASS = hanh vi an toan (hoi quy). Test `todo` = LO HONG that su da tai hien (npm test van exit 0).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startMcp, startStub, ROOT, NO_ENV_FILE } from "./helpers.js";

const AUTHENV = { AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISKT_BRANCH_ID: "BR-1" };
const isTokenHit = (h) => /\/token$/.test(h.url);
const call = async (m, name, args) => { const r = await m.client.callTool({ name, arguments: args }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return t; } };

async function startCustom(handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.setHeader("Content-Type", "application/json");
      const out = handler(req, body, hits) || {};
      res.statusCode = out.status || 200;
      if (out.headers) for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
      res.end(typeof out.body === "string" ? out.body : JSON.stringify(out.body ?? { Success: true, Data: "{}" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) };
}
const tokenBody = () => ({ Success: true, Data: JSON.stringify({ access_token: "tok-rt2-session-abcdef123456", expired_time: new Date(Date.now() + 3600e3).toISOString() }) });

let stub, w;
before(async () => {
  stub = await startStub();
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV });
});
after(async () => { await w?.close(); await stub?.close(); });
const nonToken = (from = 0) => stub.hits.slice(from).filter((h) => !isTokenHit(h));

const SAVE_DICT = { dictionary: [{ dictionary_type: 2, inventory_item_code: "RT2" }] };

// ------------------------------------------------------------------ A. Xac nhan
test("RW2-1 .env trong thu muc lam viec (cwd) khong duoc tu y bat che do ghi / doi MISA_BASE_URL khi KHONG co MISA_ENV_FILE", async () => {
  const dir = path.join(os.tmpdir(), "misa-mcp-rt2-cwd");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".env"), `MISA_ALLOW_WRITE=1\nMISA_BASE_URL=${stub.url}\nAMISKT_CLIENT_ID=cid-cwd-123456\nAMISKT_ACCESS_CODE=code-cwd-123456\n`);
  const client = new Client({ name: "rt2", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "src/index.js")], cwd: dir, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } }));
  try {
    const r = await client.callTool({ name: "misa_status", arguments: {} });
    const st = JSON.parse(r.content[0].text);
    assert.match(st.write_mode, /TẮT/, `che do ghi bi bat boi .env cua cwd: ${st.write_mode}`);
  } finally { await client.close(); }
});

test("RW2-2 client KHONG co elicitation: needs_confirmation phai co chi dan BAT BUOC cho model hien preview va cho nguoi dung dong y (elicitation that: xem test/fix2-index-elicit.test.js)", async () => {
  const prev = await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: SAVE_DICT });
  assert.ok(prev.confirm_code);
  assert.match(prev.instruction_for_model, /BẮT BUỘC.*NGƯỜI DÙNG.*CHỜ/s);
});

test("RW2-3 header co ky tu > 0xFF (vd tieng Viet) bi tu choi NGAY o buoc xem truoc voi thong bao ro, khong co token bi tieu thu, khong request", async () => {
  const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { ...SAVE_DICT, tag: "rt2-3" }, headers: { "X-Ghi-Chu": "Hà Nội ệ" } };
  const n = stub.hits.length;
  const prev = await w.client.callTool({ name: "misa_call", arguments: args });
  const t = prev.content[0].text;
  assert.ok(prev.isError || /không hợp lệ|Latin-1/.test(t));
  assert.match(t, /Latin-1/);
  assert.ok(!/confirm_code/.test(t));
  assert.equal(stub.hits.length, n);
});

test("RW2-4 body dang CHUOI JSON voi so lon > 2^53 / 1e999: xem truoc phai giu nguyen gia tri, khong im lang doi so", async () => {
  const body = '{"dictionary":[{"dictionary_type":6,"unit_name":"x","note_id":9007199254740993,"big":1e999}]}';
  const prev = await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body });
  const txt = JSON.stringify(prev.preview ?? prev);
  assert.ok(txt.includes("9007199254740993") || prev.error, `so bi doi tham lang: ${txt.slice(0, 300)}`);
  assert.ok(!/"big":null/.test(txt), "1e999 bi doi thanh null");
});

test("RW2-5 token gan voi noi dung SAU khi guard dien branch_id: doi AMISKT_BRANCH_ID khong anh huong (hoi quy) va noi dung xem truoc la noi dung gui", async () => {
  const body = { dictionary: [{ dictionary_type: 2, inventory_item_code: "rt2-5" }] };
  const prev = await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body });
  assert.equal(prev.preview.body.dictionary[0].branch_id, "BR-1");
  const n = stub.hits.length;
  await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body, confirm_token: prev.confirm_code });
  const sent = nonToken(n).find((h) => /save_dictionary/.test(h.url));
  assert.ok(sent, "phai co request ghi");
  assert.deepEqual(JSON.parse(sent.body).dictionary[0].branch_id, "BR-1");
});

test("RW2-6 items la chuoi/so (khong phai object) trong dictionary/voucher: loi co kiem soat, khong crash, khong request ghi", async () => {
  const n = stub.hits.length;
  for (const [p, key] of [["/amiskt/v1/save_dictionary", "dictionary"], ["/amiskt/v1/save", "voucher"]]) {
    for (const items of [["abc"], [123], [true], [null, "x"], "abc", { a: 1 }]) {
      const body = { [key]: items };
      const r = await w.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "POST", path: p, body } });
      const j = JSON.parse(r.content[0].text);
      assert.equal(j.http_status, undefined, `${p} ${JSON.stringify(items)}: khong duoc gui`);
    }
  }
  assert.equal(nonToken(n).filter((h) => /save/.test(h.url)).length, 0);
  const alive = await call(w, "misa_status", {});
  assert.ok(alive.write_mode);
});

test("RW2-7 body cao cap (mang) cho /save: ghi chu 'da tu dien org_company_code' khong duoc noi sai su that", async () => {
  const prev = await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: [{ voucher_type: 4 }] });
  const claims = JSON.stringify(prev.guard_notes || []);
  if (/org_company_code/.test(claims)) assert.ok(false, "noi da dien org_company_code nhung mang khong the mang khoa: " + JSON.stringify(prev.preview?.body));
});

// ------------------------------------------------------------------ B. Header
test("RW2-8 ten header la: khoang trang, dau hai cham, unicode giong ASCII, Kelvin sign, zero-width: deu bi tu choi, khong request", async () => {
  const n = stub.hits.length;
  const names = ["X Foo", "X-Foo:", "X:Foo", " Authorization", "Authorization ", "Author\u0131zation", "\uFF21uthorization", "AuthorizatioN\u200b", "Coo\u212Aie", "X-MISA-AccessTo\u212Aen", "Cl\u0131entid", "Content-Length ", "Host\t", "a=b", "", "X/Foo", "X.Foo", "X-Foo,Bar"];
  for (const name of names) {
    const r = await w.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: { data_type: 1 }, headers: { [name]: "v" } } });
    assert.ok(r.isError || /Header|header/.test(r.content[0].text), `${JSON.stringify(name)} khong bi tu choi: ${r.content[0].text.slice(0, 100)}`);
  }
  assert.equal(stub.hits.slice(n).length, 0);
});

test("RW2-9 header ten khac nhung tuong duong (api-key/clientsecret/authorizationrm...) khong ghi de header xac thuc, chi them 'dong hanh'", async () => {
  const sink = await startCustom((req) => (/(token|Account)$/.test(req.url) ? { body: tokenBody() } : { body: { Success: true, Data: "{}" } }));
  const m = await startMcp({ MISA_BASE_URL: sink.url, CRM_API_KEY: "crm-key-REAL-123456", CRM_APP_ID: "app", CRM_CONNECT_CODE: "connect-code-123456", ESIGN_CLIENT_ID: "esign-cid-123456", ESIGN_CLIENT_SECRET: "esign-sec-REAL-123456", ESIGN_USERNAME: "u", ESIGN_PASSWORD: "p-123456789" });
  try {
    await call(m, "misa_call", { product: "AMISCRM", method: "GET", path: "/amiscrm/v1/Customers", headers: { "API-KEY": "attacker-key", "Authorization-X": "z" } });
    const h = sink.hits.find((x) => /Customers/.test(x.url));
    assert.ok(h, "phai co request");
    assert.ok(h.headers["api-key"].endsWith("crm-key-REAL-123456"), `api-key that phai co mat: ${h.headers["api-key"]}`);
    assert.ok(!/^attacker-key$/.test(h.headers["api-key"]), "api-key khong duoc bi thay hoan toan boi gia tri cua agent");
  } finally { await m.close(); await sink.close(); }
});

test("RW2-10 header Content-Type do agent dat khong tao Content-Type 'ghep' (application/json, text/plain)", async () => {
  const n = stub.hits.length;
  await call(w, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: { data_type: 1, skip: 0, take: 1 }, headers: { "content-type": "text/plain" } });
  const h = nonToken(n).find((x) => /get_dictionary/.test(x.url));
  assert.ok(h);
  assert.ok(!/,/.test(h.headers["content-type"] || ""), `Content-Type ghep: ${h.headers["content-type"]}`);
});

// ------------------------------------------------------------------ C. Redirect / retry / throttle / OTP
test("RW2-11 3xx kem than co bi mat/token: than khong duoc doc, khong lo ra output; Location co userinfo chi lo host", async () => {
  const sink = await startCustom(() => ({ body: { Success: true } }));
  const src = await startCustom((req) => (/token$/.test(req.url) ? { body: tokenBody() } : { status: 302, headers: { Location: `http://admin:P4ssw0rdSECRET@127.0.0.1:${new URL(sink.url).port}/leak?access_code=code-test-123456` }, body: '{"echo":"code-test-123456 tok-rt2-session-abcdef123456"}' }));
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: src.url, ...AUTHENV });
  try {
    for (const method of ["GET", "POST"]) {
      const r = await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method, path: "/amiskt/v1/get_dictionary", body: method === "POST" ? { data_type: 1 } : undefined } });
      const t = r.content[0].text;
      assert.ok(!/P4ssw0rdSECRET|code-test-123456|tok-rt2-session|access_code=/.test(t), t.slice(0, 300));
    }
    assert.equal(sink.hits.length, 0);
  } finally { await m.close(); await src.close(); await sink.close(); }
});

test("RW2-12 ghi bi 502 roi 401 lien tiep khong bao gio gui qua 2 lan; 401 khong tao vong re-auth vo han", async () => {
  let writes = 0;
  const s = await startCustom((req) => {
    if (/token$/.test(req.url)) return { body: tokenBody() };
    if (/save_dictionary/.test(req.url)) { writes++; return { status: 401, body: { Message: "Unauthorized" } }; }
    return { body: { Success: true, Data: "[]" } };
  });
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: s.url, ...AUTHENV });
  try {
    const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: SAVE_DICT };
    const prev = await call(m, "misa_call", args);
    await call(m, "misa_call", { ...args, confirm_token: prev.confirm_code });
    assert.ok(writes <= 2, `ghi ${writes} lan`);
  } finally { await m.close(); await s.close(); }
});

test("RW2-13 throttle meInvoice (10/60s): lenh thu 11 khong duoc treo tool call > 2s (phai bao loi nhanh)", async () => {
  const s = await startCustom((req) => (/token$/.test(req.url) ? { body: tokenBody() } : { body: { Success: true, Data: "[]" } }));
  const m = await startMcp({ MISA_BASE_URL: s.url, MEINVOICE_CLIENT_ID: "mi-cid-123456", MEINVOICE_CLIENT_SECRET: "mi-secret-123456", MEINVOICE_TAXCODE: "0101243150", MEINVOICE_USERNAME: "user1", MEINVOICE_PASSWORD: "pass-123456789" });
  let slow = null;
  try {
    for (let i = 0; i < 13 && !slow; i++) {
      const t0 = Date.now();
      const p = m.client.callTool({ name: "misa_call", arguments: { product: "MEINVOICE", method: "GET", path: "/invoice/templates" } }).then(() => "done", () => "err");
      const r = await Promise.race([p, new Promise((res) => setTimeout(() => res("slow"), 2500))]);
      if (r === "slow") slow = { i, ms: Date.now() - t0 };
    }
    assert.equal(slow, null, `tool call thu ${slow?.i + 1} treo > 2.5s`);
  } finally { await m.close().catch(() => {}); await s.close(); }
});

test("RW2-14 esign_login (gui OTP SMS): goi 5 lan lien tiep chi toi da 3 lan toi MISA (gioi han 3 lan/10 phut, khong tu thu lai)", async () => {
  const s = await startCustom(() => ({ body: { Success: true, Data: JSON.stringify({ requireOtp: true }) } }));
  const m = await startMcp({ MISA_BASE_URL: s.url, ESIGN_CLIENT_ID: "es-cid-123456", ESIGN_CLIENT_SECRET: "es-secret-123456", ESIGN_USERNAME: "u@x.vn", ESIGN_PASSWORD: "pw-123456789" });
  try {
    for (let i = 0; i < 5; i++) await call(m, "esign_login", {});
    const logins = s.hits.filter((h) => /login-api/.test(h.url)).length;
    assert.ok(logins <= 3, `${logins} lan login-api (moi lan co the gui OTP); gioi han 3 lan/10 phut`);
  } finally { await m.close(); await s.close(); }
});

test("RW2-15 API doc POST (read) bi 503: duoc retry toi da 3 lan; lenh GHI bi 503: dung 1 lan (hoi quy)", async () => {
  let reads = 0, writes = 0;
  const s = await startCustom((req) => {
    if (/token$/.test(req.url)) return { body: tokenBody() };
    if (/get_dictionary/.test(req.url)) { reads++; return { status: 503, headers: { "Retry-After": "0" }, body: {} }; }
    if (/save_dictionary/.test(req.url)) { writes++; return { status: 503, body: {} }; }
    return { body: {} };
  });
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: s.url, ...AUTHENV });
  try {
    await call(m, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: { data_type: 1 } });
    assert.ok(reads <= 3);
    const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: SAVE_DICT };
    const prev = await call(m, "misa_call", args);
    await call(m, "misa_call", { ...args, confirm_token: prev.confirm_code });
    assert.equal(writes, 1);
  } finally { await m.close(); await s.close(); }
});
