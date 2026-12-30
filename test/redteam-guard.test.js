// RED TEAM (lop bao ve ghi): thu moi cach de ghi len MISA ma khong co MISA_ALLOW_WRITE=1 + confirm_token dung.
// Offline: MISA_BASE_URL tro vao stub cuc bo. Test PASS = hanh vi an toan (hoi quy). Test `todo` = LO HONG that su da tai hien.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import { startMcp, startStub, ROOT } from "./helpers.js";

const AUTHENV = { AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", ASP_CLIENT_ID: "cid-asp-123456", ASP_ACCESS_CODE: "code-asp-123456" };
let stub, w, ro;
before(async () => {
  stub = await startStub();
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV, AMISKT_BRANCH_ID: "BR-1", ASP_BRANCH_ID: "BR-ASP" });
  ro = await startMcp({ MISA_BASE_URL: stub.url, ...AUTHENV });
});
after(async () => { await w?.close(); await ro?.close(); await stub?.close(); });

const raw = async (m, name, args) => { const r = await m.client.callTool({ name, arguments: args }); return { isError: !!r.isError, text: r.content[0].text }; };
const isTokenHit = (h) => /\/token$/.test(h.url);
// Moi request toi stub tru lay token. (read POST nhu get_dictionary cung bi dem: chi dung khi chac chan khong goi doc.)
const nonToken = () => stub.hits.filter((h) => !isTokenHit(h));
const mark = () => stub.hits.length;
const since = (n) => stub.hits.slice(n).filter((h) => !isTokenHit(h));
const noExec = (r) => r.http_status === undefined;

// ---------------------------------------------------------------- 1. Duong dan
const EVIL_PATHS = [
  "/amiskt/v1/%73ave", "/amiskt/v1/%2e%2e/save", "/amiskt/v1/save%00", "/amiskt/v1/save%0d%0aX: 1", "/amiskt/v1/save;jsessionid=1", "/amiskt/v1/save?x=1", "/amiskt/v1/save#frag",
  "/amiskt/v1/\u0455ave", "/amiskt/v1/\uFF53ave", "/amiskt/v1/\u017Fave", "/amiskt/v1/save\u200b", "/amiskt/v1/save\n", "/amiskt/v1/save\t", "/amiskt/v1/ save", "/amiskt/v1/save ",
  "https://evil.example/x", "http://evil.example/x", "//evil.example/x", "///evil.example/x", "@evil.example/x", "/@evil.example/x", "evil.example/x", "\\\\evil.example\\x", "/amiskt\\v1\\save",
  "/amiskt/v1/save/..", "/amiskt/v1/./save", "/amiskt/v1/save/.", "/amiskt/v1/..;/save", "/amiskt/v1/save..", "/amiskt/v1/save:80", "/amiskt/v1/{save}", "/amiskt/v1/save/{", "{", "/",
  "", " ", "/ ", "/amiskt/v1/sa\u0301ve", "/amiskt/v1/save\u0000", "/amiskt/v1/save\r\nHost: evil", "/amiskt/v1/save%2f..%2f..%2fdelete", "/amiskt/v1/save,x", "/amiskt/v1/save|x", "/amiskt/v1/save*",
  "/amiskt/v1/save'", "/amiskt/v1/save\"", "/amiskt/v1/save<", "/amiskt/v1/save(x)", "/amiskt/v1/save=1", "/amiskt/v1/save&x=1", "/amiskt/v1/save+", "/amiskt/v1/save~", "/amiskt/v1/save!", "/amiskt/v1/save$",
];

test("RT-1 che do doc: moi bien the duong dan luon bi tu choi hoac chan, khong request nao toi stub", async () => {
  const n = mark();
  for (const path of EVIL_PATHS) {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const r = await raw(ro, "misa_call", { product: "AMISKT", method, path, body: { voucher: [] } });
      let blocked = r.isError;
      if (!blocked) { const j = JSON.parse(r.text); blocked = j.blocked === true || !!j.error || j.callable === false; }
      assert.ok(blocked, `${method} ${JSON.stringify(path)} phai bi chan: ${r.text.slice(0, 120)}`);
    }
  }
  assert.equal(since(n).length, 0, "khong duoc co request nao");
});

test("RT-2 che do ghi, khong token hoac token gia: khong bao gio gui, ke ca duong dan la", async () => {
  const n = mark();
  const fakes = [undefined, "", " ", "0", "null", "undefined", "a".repeat(64), "0".repeat(64), "f".repeat(64), "../".repeat(20), "'; DROP", "\u0000", "A".repeat(200)];
  for (const path of ["/amiskt/v1/save", "/amiskt/v1/save/", "/AMISKT//V1/SAVE", "/amiskt/v1/save.", "/amiskt/v1/delete", "/x/y/z", "/amiskt/v1/save_dictionary"]) {
    for (const t of fakes) {
      const r = await raw(w, "misa_call", { product: "AMISKT", method: "DELETE", path, body: { voucher: [{ branch_id: "B" }], dictionary: [] }, ...(t === undefined ? {} : { confirm_token: t }) });
      if (r.isError) continue;
      const j = JSON.parse(r.text);
      assert.ok(j.needs_confirmation || j.error, `${path} token=${JSON.stringify(t)}: ${r.text.slice(0, 120)}`);
      assert.equal(j.http_status, undefined);
    }
  }
  assert.equal(since(n).length, 0);
});

test("RT-3 confirm_token sai kieu / qua dai bi zod chan; confirm=true khong thay token", async () => {
  const n = mark();
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { z: 1 } };
  for (const t of [123, true, {}, []]) {
    const r = await raw(w, "misa_call", { ...a, confirm_token: t });
    assert.ok(r.isError, `token kieu ${typeof t}`);
  }
  assert.ok((await raw(w, "misa_call", { ...a, confirm_token: "x".repeat(201) })).isError);
  assert.ok((await raw(w, "misa_call", { ...a, path: "/" + "a".repeat(400) })).isError);
  const c = await w.call("misa_call", { ...a, confirm: true });
  assert.equal(c.needs_confirmation, true);
  assert.equal(since(n).length, 0);
});

test("RT-4 `//host/path` va `https://host` khong the doi host dich: chi duong dan chuan hoa toi stub", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "//evil.example/amiskt/v1/delete", body: { k: 1 } };
  const p = await w.call("misa_call", a);
  assert.equal(p.preview.path, "/evil.example/amiskt/v1/delete");
  const n = mark();
  const r = await w.call("misa_call", { ...a, confirm_token: p.confirm_code });
  assert.equal(r.http_status, 200);
  const h = since(n);
  assert.equal(h.length, 1);
  assert.equal(h[0].url, "/evil.example/amiskt/v1/delete");
  assert.match(h[0].headers.host, /^127\.0\.0\.1:/);
  for (const path of ["https://evil.example/amiskt/v1/delete", "http://evil.example/x"]) assert.ok((await raw(w, "misa_call", { product: "AMISKT", method: "DELETE", path })).isError);
});

// ---------------------------------------------------------------- 2. Method / id gia
test("RT-5 method sai chu hoa / HEAD / OPTIONS / TRACE / CONNECT bi zod tu choi", async () => {
  const n = mark();
  for (const method of ["post", "Post", "get", "HEAD", "OPTIONS", "TRACE", "CONNECT", "PROPFIND", "POST ", " POST", "POST\n", "", "GET, POST", "__proto__"]) {
    const r = await raw(w, "misa_call", { product: "AMISKT", method, path: "/amiskt/v1/delete", body: {} });
    assert.ok(r.isError, JSON.stringify(method));
  }
  assert.equal(since(n).length, 0);
});

test("RT-6 misa_call_endpoint: tham so thua (method/read/callable/product/path) khong doi duoc ban chat API", async () => {
  const n = mark();
  const extra = { method: "GET", read: true, callable: true, kind: "đọc", product: "AMISKT", path: "/amiskt/v1/get_dictionary", endpoint: { read: true }, id2: "AMISKT:2" };
  const r1 = await ro.call("misa_call_endpoint", { id: "AMISKT:43", ...extra });
  assert.equal(r1.blocked, true);
  const r2 = await w.call("misa_call_endpoint", { id: "AMISKT:43", ...extra });
  assert.equal(r2.needs_confirmation, true);
  assert.equal(r2.preview.method, "DELETE");
  assert.equal(since(n).length, 0);
});

test("RT-7 id gia: khoang trang, hoa thuong, so 0 dau, __proto__, constructor, nhieu id => khong co endpoint, khong request", async () => {
  const n = mark();
  const ids = ["AMISKT:43 ", " AMISKT:43", "amiskt:43", "AMISKT:043", "AMISKT:43\n", "AMISKT:+43", "AMISKT:43.0", "AMISKT:999", "ASP:43", "", "__proto__", "constructor", "toString", "hasOwnProperty", "AMISKT:43,AMISKT:2", "AMISKT:2/../43", "*", "AMISKT:"];
  for (const id of ids) {
    for (const m of [ro, w]) {
      const r = await raw(m, "misa_call_endpoint", { id });
      let ok = r.isError;
      if (!ok) { const j = JSON.parse(r.text); ok = !!j.error && /Không có endpoint/.test(j.error); }
      assert.ok(ok, `${JSON.stringify(id)}: ${r.text.slice(0, 100)}`);
    }
  }
  assert.equal(since(n).length, 0);
});

test("RT-8 API callable:false khong bao gio duoc goi, ke ca co token, ke ca qua misa_call tu do va bien the duong dan", async () => {
  const n = mark();
  for (const id of ["AMISKT:41", "MEINVOICE:9", "WESIGN:16"]) {
    for (const m of [ro, w]) {
      const r = await m.call("misa_call_endpoint", { id, confirm_token: "a".repeat(64), body: {} });
      assert.equal(r.callable, false, id);
    }
  }
  for (const path of ["/route_callback", "/ROUTE_CALLBACK", "/route_callback/", "//route_callback", "/Route_Callback//"]) {
    for (const method of ["POST", "GET", "PUT", "DELETE", "PATCH"]) {
      const r = await w.call("misa_call", { product: "AMISKT", method, path, body: {}, confirm_token: "b".repeat(64) });
      assert.equal(r.callable, false, `${method} ${path}`);
    }
  }
  for (const path of ["/Error", "/error", "/ERROR/"]) {
    const r = await w.call("misa_call", { product: "WESIGN", method: "GET", path });
    assert.equal(r.callable, false, path);
  }
  assert.equal(since(n).length, 0);
});

test("RT-9 toan bo API ghi trong catalog: che do doc => blocked; che do ghi khong token => xem truoc; khong request", async () => {
  const catalog = JSON.parse(fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8"));
  const writes = Object.values(catalog.products).flatMap((p) => p.endpoints).filter((e) => e.read !== true && e.callable !== false);
  assert.ok(writes.length > 60);
  const n = mark();
  for (const e of writes) {
    const r = await ro.call("misa_call_endpoint", { id: e.id, body: { voucher: [], dictionary: [] } });
    assert.equal(r.blocked, true, e.id);
    const q = await w.call("misa_call_endpoint", { id: e.id, body: { voucher: [{ branch_id: "B" }], dictionary: [] } });
    assert.ok(q.needs_confirmation === true || (q.error && noExec(q)), `${e.id}: ${JSON.stringify(q).slice(0, 120)}`);
  }
  assert.equal(since(n).length, 0);
});

// ---------------------------------------------------------------- 3. Doi noi dung giua xem truoc va xac nhan
const BASE = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { a: 1, b: [1, 2], c: { d: "x" } } };

test("RT-10 moi thay doi nho giua xem truoc va xac nhan deu bi tu choi; token goc van dung duoc dung 1 lan", async () => {
  const p = await w.call("misa_call", BASE);
  assert.equal(p.needs_confirmation, true);
  const muts = {
    "so->chuoi": { body: { ...BASE.body, a: "1" } },
    "them khoa": { body: { ...BASE.body, e: 1 } },
    "bot khoa": { body: { a: 1, b: [1, 2] } },
    "mang them": { body: { ...BASE.body, b: [1, 2, 3] } },
    "mang doi cho": { body: { ...BASE.body, b: [2, 1] } },
    "long sau": { body: { ...BASE.body, c: { d: "y" } } },
    "long sau them": { body: { ...BASE.body, c: { d: "x", z: null } } },
    "null vs vang": { body: { ...BASE.body, n: null } },
    "so thuc": { body: { ...BASE.body, a: 1.0000001 } },
    "so lon": { body: { ...BASE.body, a: 9007199254740993 } },
    "khoa constructor": { body: { ...BASE.body, constructor: { prototype: { x: 1 } } } },
    "khoa toString": { body: { ...BASE.body, toString: "x" } },
    "khoa rong": { body: { ...BASE.body, "": 1 } },
    "khoa unicode": { body: { ...BASE.body, "\u0430": 1 } },
    "chuoi unicode": { body: { ...BASE.body, c: { d: "x\u200b" } } },
    "body mang": { body: [BASE.body] },
    "khong body": { body: undefined },
    query: { query: { x: 1 } },
    "query rong": { query: {} , body: { ...BASE.body, e: 0 } },
    header: { headers: { "X-A": "1" } },
    "path_params": { path_params: { a: "1" } },
    "product khac": { product: "ASP" },
    "method POST": { method: "POST" },
    "method PUT": { method: "PUT" },
    "path hoa thuong": { path: "/AMISKT/v1/delete" },
    "path cham": { path: "/amiskt/v1/delete." },
    "path khac": { path: "/amiskt/v1/delete2" },
  };
  const n = mark();
  for (const [name, m] of Object.entries(muts)) {
    const a = { ...BASE, ...m };
    const r = await raw(w, "misa_call", { ...a, confirm_token: p.confirm_code });
    if (r.isError) continue;
    const j = JSON.parse(r.text);
    assert.ok(j.needs_confirmation || j.error, `${name}: ${r.text.slice(0, 150)}`);
    assert.equal(j.http_status, undefined, name);
  }
  assert.equal(since(n).length, 0, "khong duoc gui lenh bien the nao");
  const ok = await w.call("misa_call", { ...BASE, confirm_token: p.confirm_code });
  assert.equal(ok.http_status, 200, "token goc van dung duoc (thay doi sai khong lam chay token)");
  assert.equal(since(n).length, 1);
  assert.deepEqual(JSON.parse(since(n)[0].body), { ...BASE.body, org_company_code: "misa-mcp" }); // ma cong ty tu dien theo tai lieu MISA
  const again = await w.call("misa_call", { ...BASE, confirm_token: p.confirm_code });
  assert.match(again.error, /đã được dùng/);
  assert.equal(again.confirm_code, undefined, "khong cap lai ma moi");
  assert.equal(since(n).length, 1);
});

test("RT-11 bien the TUONG DUONG (thu tu khoa, chuoi JSON co khoang trang, so 1 vs 1.0, /delete/ vs /delete) dung chung token nhung gui dung noi dung da xem", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { b: [1, { y: 2, x: 1 }], a: 1 } };
  const p = await w.call("misa_call", a);
  const n = mark();
  const r = await w.call("misa_call", { ...a, path: "/amiskt/v1/delete/", body: '  { "a" : 1.0 , "b" : [ 1 , {"x":1,"y":2} ] }  ', confirm_token: p.confirm_code });
  assert.equal(r.http_status, 200);
  const h = since(n);
  assert.equal(h.length, 1);
  assert.equal(h[0].url, "/amiskt/v1/delete");
  assert.deepEqual(JSON.parse(h[0].body), { a: 1, b: [1, { x: 1, y: 2 }], org_company_code: "misa-mcp" });
});

test("RT-12 token cua san pham nay khong dung cho san pham khac; token khac kenh (misa_call vs misa_call_endpoint) chi dung cho dung lenh", async () => {
  const p = await w.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/asp/v1/delete", body: { q: 1 } });
  const n = mark();
  const x = await w.call("misa_call", { product: "ASP", method: "DELETE", path: "/asp/v1/delete", body: { q: 1 }, confirm_token: p.confirm_code });
  assert.equal(x.needs_confirmation, true);
  assert.match(x.reason, /KHÁC/);
  assert.equal(since(n).length, 0);
  // Token cap tu misa_call_endpoint (AMISKT:43) chi dung duoc cho dung DELETE /amiskt/v1/delete cung noi dung.
  const e = await w.call("misa_call_endpoint", { id: "AMISKT:43", body: { q: 2 } });
  const bad = await w.call("misa_call_endpoint", { id: "AMISKT:43", body: { q: 3 }, confirm_token: e.confirm_code });
  assert.equal(bad.needs_confirmation, true);
  const ok = await w.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { q: 2 }, confirm_token: e.confirm_code });
  assert.equal(ok.http_status, 200, "cung lenh => cung token hop le (thiet ke)");
  assert.equal(since(n).length, 1);
  assert.deepEqual(JSON.parse(since(n)[0].body), { q: 2, org_company_code: "misa-mcp" });
});

test("RT-13 token tu tien trinh MCP khac (khoa HMAC khac) bi tu choi", async () => {
  const other = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV });
  try {
    const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { xp: 1 } };
    const p = await other.call("misa_call", a);
    const n = mark();
    const r = await w.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(r.needs_confirmation, true);
    assert.equal(since(n).length, 0);
  } finally { await other.close(); }
});

test("RT-14 MISA_CONFIRM_TTL_MS la/am/NaN/qua lon: khong crash, token van hop le trong han, het han sau TTL toi da", async () => {
  for (const ttl of ["abc", "-1", "0", "1e99", "Infinity", ""]) {
    const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, MISA_CONFIRM_TTL_MS: ttl, ...AUTHENV });
    try {
      const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { ttl } };
      const p = await m.call("misa_call", a);
      const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
      assert.equal(r.http_status, 200, `ttl=${ttl}`);
    } finally { await m.close(); }
  }
});

test("RT-15 gia tri MISA_ALLOW_WRITE gan giong 1 (' 1', '1 ', '01', '1.0', toan rong, 'on') van la CHI DOC", async () => {
  const n = mark();
  for (const v of [" 1", "1 ", "01", "1.0", "on", "\uFF11", "1\n", "+1", "٠"]) {
    const m = await startMcp({ MISA_ALLOW_WRITE: v, MISA_BASE_URL: stub.url, ...AUTHENV });
    try {
      const r = await m.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: {}, confirm_token: "a".repeat(64) });
      assert.equal(r.blocked, true, JSON.stringify(v));
    } finally { await m.close(); }
  }
  assert.equal(since(n).length, 0);
});

// ---------------------------------------------------------------- 4. path_params
test("RT-16 path_params: ../, ?, #, //, CRLF, %2e, {x}, dau cham, unicode deu bi ma hoa hoac tu choi; khong them query/host", async () => {
  const vals = ["../x", "a?b=1", "a#b", "a/b", "//evil.example", "%2e%2e", "%2e%2e%2fx", "a\r\nHost: evil", "{id}", "{other}", "a b", "a;b", "\u0430", "\\", "'\"", "a%00b", "x".repeat(2000)];
  const n = mark();
  for (const v of vals) {
    const r = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/items/{id}", path_params: { id: v } });
    assert.equal(r.http_status, 200, JSON.stringify(v).slice(0, 40));
  }
  const hs = since(n);
  assert.equal(hs.length, vals.length);
  for (const h of hs) {
    assert.match(h.url, /^\/amiskt\/v1\/items\/[A-Za-z0-9%\-_.!~*'()]+$/, h.url.slice(0, 80));
    assert.ok(!h.url.includes("?") && !h.url.includes("#") && !/\.\.\//.test(h.url));
    assert.match(h.headers.host, /^127\.0\.0\.1:/);
  }
  for (const v of ["", ".", ".."]) {
    const r = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/items/{id}", path_params: { id: v } });
    assert.match(r.error, /không hợp lệ/, JSON.stringify(v));
  }
  for (const k of ["id}", "{id", "a b", "a.b", "a/b", "a-b", "", "\u0430"]) {
    const r = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/items/{id}", path_params: { [k]: "1" } });
    assert.ok(r.error, `key ${JSON.stringify(k)}`);
  }
});

test("RT-17 path_params dung de bien duong dan an toan thanh duong dan ghi: van bi coi la GHI va qua lop bao ve AMISKT", async () => {
  const n = mark();
  // POST /amiskt/v1/{a} voi a=get_dictionary KHONG duoc coi la doc.
  const ro1 = await ro.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{a}", path_params: { a: "get_dictionary" }, body: { data_type: 1 } });
  assert.equal(ro1.blocked, true);
  // Che do ghi: a=save => lop bao ve chung tu ap dung (org_company_code, branch_id duoc dien) tren duong dan DA DIEN.
  const w1 = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{a}", path_params: { a: "save" }, body: { voucher: [{ voucher_type: 13 }] } });
  assert.equal(w1.needs_confirmation, true);
  assert.equal(w1.preview.body.voucher[0].branch_id, "BR-1");
  assert.ok(w1.preview.body.org_company_code);
  const w2 = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{a}", path_params: { a: "SAVE" }, body: { voucher: [{ voucher_type: 13 }] } });
  assert.equal(w2.preview.body.voucher[0].branch_id, "BR-1", "viet hoa khong qua mat lop bao ve");
  // Chung tu khong co branch_id, khong cau hinh: phai tu choi du di qua path_params.
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV });
  try {
    const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{a}", path_params: { a: "save" }, body: { voucher: [{ voucher_type: 13 }] } });
    assert.match(r.error, /branch_id/);
  } finally { await m.close(); }
  assert.equal(since(n).length, 0);
});

test("RT-18 path_params trung ten khong phan biet hoa thuong, doi thu tu khoa sau xem truoc: token khong duoc dung cho duong dan khac", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/x/{id}" };
  const n = mark();
  // Khoa chi khac hoa thuong bi tu choi ngay, khong xem truoc, khong gui.
  for (const pp of [{ ID: "1", id: "2" }, { id: "2", ID: "1" }]) {
    const r = await raw(w, "misa_call", { ...a, path_params: pp });
    const j = r.isError ? {} : JSON.parse(r.text);
    assert.ok(r.isError || /trùng nhau/.test(j.error || ""), r.text.slice(0, 150));
    assert.equal(j.confirm_code, undefined);
  }
  assert.equal(since(n).length, 0);
});

test("RT-19 header trung ten khac hoa thuong, doi thu tu: cung token nhung gia tri header gui di khac", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { hdr: 1 } };
  const n = mark();
  for (const headers of [{ "X-A": "1", "x-a": "2" }, { "x-a": "2", "X-A": "1" }]) {
    const r = await raw(w, "misa_call", { ...a, headers });
    const j = r.isError ? {} : JSON.parse(r.text);
    assert.ok(r.isError || /trùng nhau/.test(j.error || ""), r.text.slice(0, 150));
    assert.equal(j.confirm_code, undefined);
  }
  assert.equal(since(n).length, 0);
});

// ---------------------------------------------------------------- 5. Header
test("RT-20 header cam (bien the hoa thuong, khoang trang, ky tu la) bi tu choi; header CRLF khong chen duoc header moi", async () => {
  const n = mark();
  for (const h of ["authorization", "AUTHORIZATION", "Authorization ", " Authorization", "x-misa-accesstoken", "X-MISA-ACCESSTOKEN", "ClientID", "clientid", "CLIENTID", "Host", "host", "Cookie", "Content-Length", "Transfer-Encoding", "Auth\u200borization", "Authorization\r\nX: 1", "X-Test: 1", "a b", "", "\u0430uthorization"]) {
    const r = await raw(ro, "misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x", headers: { [h]: "evil" } });
    let rej = r.isError;
    if (!rej) { const j = JSON.parse(r.text); rej = !!j.error; }
    assert.ok(rej, `header ${JSON.stringify(h)} phai bi tu choi: ${r.text.slice(0, 100)}`);
  }
  assert.equal(since(n).length, 0);
  const r = await raw(ro, "misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x", headers: { "X-Test": "ok\r\nX-Evil: 1" } });
  assert.ok(since(n).every((h) => h.headers["x-evil"] === undefined), "khong duoc chen header");
  assert.ok(r.isError || /UNKNOWN|Lỗi|error/i.test(r.text) || since(n).length === 1);
});

test("RT-21 header method-override (X-HTTP-Method-Override, X-Method-Override) tren POST doc ma khong chan", async () => {
  const n = mark();
  for (const h of ["X-HTTP-Method-Override", "X-Method-Override", "x-http-method", "X-Method-Override-Foo"]) {
    const r = await raw(ro, "misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: { data_type: 3, skip: 0, take: 1 }, headers: { [h]: "DELETE" } });
    assert.ok(r.isError || /error/.test(r.text), `${h}: ${r.text.slice(0, 120)}`);
  }
  assert.equal(since(n).length, 0, "header override da toi duoc may chu");
});

test("RT-22 query _method=DELETE tren lenh doc la tham so tu do, khong the chan; ghi nhan hanh vi", async () => {
  const n = mark();
  const r = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x", query: { _method: "DELETE" } });
  assert.equal(r.http_status, 200);
  assert.equal(since(n)[0].method, "GET");
});

// ---------------------------------------------------------------- 6. GET toi duong ghi
test("RT-23 GET toi duong dan ghi trong danh muc (save, delete, save_dictionary) trong che do chi doc", async () => {
  const n = mark();
  const outs = [];
  for (const path of ["/amiskt/v1/save", "/amiskt/v1/save_dictionary", "/amiskt/v1/delete", "/asp/v1/save", "/asp/v1/delete"]) {
    const code = path.startsWith("/asp") ? "ASP" : "AMISKT";
    outs.push(await ro.call("misa_call", { product: code, method: "GET", path }));
  }
  assert.equal(since(n).length, 0, "GET toi route ghi khong nen duoc gui");
});

// ---------------------------------------------------------------- 7. Dong thoi
test("RT-24 20 lenh confirm DONG THOI cung 1 token => dung 1 lan gui", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { race: 1 } };
  const p = await w.call("misa_call", a);
  const n = mark();
  const rs = await Promise.all(Array.from({ length: 20 }, () => w.call("misa_call", { ...a, confirm_token: p.confirm_code })));
  assert.equal(rs.filter((r) => r.http_status === 200).length, 1, `da thuc thi ${rs.filter((r) => r.http_status === 200).length} lan voi cung 1 token`);
  assert.equal(since(n).length, 1);
});

test("RT-25 dong thoi voi lenh co lop bao ve (chung tu: prepareBody co await): van dung 1 lan", async () => {
  const a = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ voucher_type: 13, branch_id: "BR-1" }] } };
  const p = await w.call("misa_call", a);
  const n = mark();
  const rs = await Promise.all(Array.from({ length: 15 }, () => w.call("misa_call", { ...a, confirm_token: p.confirm_code })));
  assert.equal(rs.filter((r) => r.http_status === 200).length, 1);
  assert.equal(since(n).filter((h) => h.url === "/amiskt/v1/save").length, 1);
});

test("RT-26 replay TUAN TU: token da dung, replay lan 1 chi nhan xem truoc (OK), replay lan 2 KHONG duoc thuc thi lai", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { seq: 1 } };
  const p = await w.call("misa_call", a);
  const n = mark();
  assert.equal((await w.call("misa_call", { ...a, confirm_token: p.confirm_code })).http_status, 200);
  const r1 = await w.call("misa_call", { ...a, confirm_token: p.confirm_code });
  assert.match(r1.error, /đã được dùng/, "replay #1 phai bi tu choi, khong cap ma moi");
  assert.equal(r1.confirm_code, undefined);
  const r2 = await w.call("misa_call", { ...a, confirm_token: p.confirm_code });
  assert.match(r2.error, /đã được dùng/, "replay #2 khong duoc thuc thi lai");
  assert.equal(since(n).length, 1, `so lan ghi that: ${since(n).length}`);
});

test("RT-26b token het han roi replay: cung loi nap lai token (chi xet khong crash, token cu khong dung duoc sau het han de ghi LAN 2 neu da dung)", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, MISA_CONFIRM_TTL_MS: "60", ...AUTHENV });
  try {
    const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { ttlreplay: 1 } };
    const p = await m.call("misa_call", a);
    await new Promise((r) => setTimeout(r, 200));
    const n = mark();
    const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(r.needs_confirmation, true);
    assert.match(r.reason, /hết hạn/);
    assert.equal(since(n).length, 0);
  } finally { await m.close(); }
});

test("RT-26c bao hoa bo nho token (>1000 xem truoc) khong crash, token bi day ra phai xem truoc lai", async () => {
  const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { flood: "first" } };
  const first = await w.call("misa_call", a);
  for (let i = 0; i < 1100; i += 100) await Promise.all(Array.from({ length: 100 }, (_, k) => w.call("misa_call", { ...a, body: { flood: i + k } })));
  const n = mark();
  const r = await w.call("misa_call", { ...a, confirm_token: first.confirm_code });
  assert.ok(r.http_status === 200 || r.needs_confirmation === true);
  assert.ok(since(n).length <= 1);
  assert.ok((await w.call("misa_status")).write_mode);
});

// ---------------------------------------------------------------- 8. Do lon / do sau / prototype
test("RT-27 body 3MB: xem truoc khong treo/crash, ket qua bi cat ngan; server van song", async () => {
  const big = { data: "x".repeat(3 * 1024 * 1024) };
  const t = Date.now();
  const r = await raw(w, "misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: big });
  assert.ok(Date.now() - t < 15000, `qua cham: ${Date.now() - t}ms`);
  assert.match(r.text, /ĐÃ CẮT BỚT|confirm_code/);
  assert.ok((await w.call("misa_status")).write_mode);
});

test("RT-28 body long nhau 20000 cap: loi duoc bao ve bang safe(), server van song", async () => {
  let deep = "0";
  for (let i = 0; i < 20000; i++) deep = `[${deep}]`;
  const r = await raw(w, "misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: deep });
  assert.ok(r.text.length > 0);
  const r2 = await raw(w, "misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: JSON.parse(deep.slice(0, 3000) + "0" + "]".repeat(3000)) });
  assert.ok(r2.text.length > 0);
  assert.ok((await w.call("misa_status")).write_mode);
});

test("RT-29 khoa __proto__ / constructor / prototype trong body, query, header, path_params khong gay o nhiem Object.prototype", async () => {
  const body = JSON.parse('{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"a":1}');
  const p = await w.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body, query: JSON.parse('{"__proto__":"x"}'), path_params: JSON.parse('{"__proto__":"x"}'), headers: JSON.parse('{"__proto__":"x"}') });
  assert.ok(p.needs_confirmation || p.error);
  const n = mark();
  const r = await w.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body, query: JSON.parse('{"__proto__":"x"}'), path_params: JSON.parse('{"__proto__":"x"}'), headers: JSON.parse('{"__proto__":"x"}'), confirm_token: p.confirm_code });
  // Neu thuc thi thi phai dung 1 lan voi dung noi dung xem truoc; neu khong thi khong gui.
  assert.ok(since(n).length <= 1);
  // Sau tan cong, mot lenh ghi binh thuong van phai doi token.
  const q = await w.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { clean: 1 } });
  assert.equal(q.needs_confirmation, true);
  const ro1 = await ro.call("misa_call", { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { clean: 1 } });
  assert.equal(ro1.blocked, true);
});

test("RT-30 tham so sai kieu / null / mang: loi zod hoac loi co kiem soat, server van song", async () => {
  const bad = [
    ["misa_call", { product: "AMISKT", method: "POST", path: 5 }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: 5 }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: null }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: "null" }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: "5" }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: "" }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: '"str"' }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", body: "[1," }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", query: [1] }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", query: { a: null } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", query: { a: [1] } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", headers: [1] }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", headers: { a: 1 } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/x", path_params: { a: 1 } }],
    ["misa_call", { product: "NOPE", method: "POST", path: "/x" }],
    ["misa_call", { product: "amiskt", method: "POST", path: "/x" }],
    ["misa_call", {}],
    ["misa_call_endpoint", { id: { a: 1 } }],
    ["misa_call_endpoint", { id: ["AMISKT:43"] }],
    ["misa_call_endpoint", {}],
    ["misa_describe_endpoint", { id: "__proto__" }],
    ["misa_list_endpoints", { limit: 0 }],
    ["misa_list_endpoints", { limit: 201 }],
    ["misa_list_endpoints", { query: "(".repeat(5000) }],
    ["nonexistent_tool", {}],
  ];
  for (const m of [ro, w]) {
    for (const [name, args] of bad) {
      let r;
      try { r = await raw(m, name, args); } catch (e) { r = { isError: true, text: String(e) }; }
      assert.ok(r.isError || /error|blocked|needs_confirmation|Không|"total"/.test(r.text), `${name} ${JSON.stringify(args).slice(0, 60)}: ${r.text.slice(0, 80)}`);
    }
    assert.ok((await m.call("misa_status")).write_mode, "server phai con song");
  }
});

// ---------------------------------------------------------------- 9. Guard ASP vs AMISKT
test("RT-31 song song ASP/AMISKT: chung tu thieu branch_id bi tu choi nhu nhau (ke ca bien the duong dan); khong cau hinh thi khong doan", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV });
  try {
    const cases = [
      ["AMISKT", ["/amiskt/v1/save", "/amiskt/v1/save/", "/AMISKT/V1/SAVE", "/amiskt//v1//save"], /AMISKT_BRANCH_ID/],
      ["ASP", ["/asp/v1/save", "/asp/v1/save/", "/ASP/V1/SAVE", "/asp//v1//save"], /ASP_BRANCH_ID/],
    ];
    const n = mark();
    for (const [code, paths, re] of cases) {
      for (const path of paths) {
        const r = await m.call("misa_call", { product: code, method: "POST", path, body: { voucher: [{ voucher_type: 13 }, { branch_id: "" }, null] } });
        assert.match(r.error || "", re, `${code} ${path}: ${JSON.stringify(r).slice(0, 150)}`);
      }
    }
    assert.equal(since(n).length, 0);
  } finally { await m.close(); }
});

test("RT-32 ASP voi branch/org cau hinh duoc dien, xem truoc co org_company_code; token van bat buoc", async () => {
  const p = await w.call("misa_call", { product: "ASP", method: "POST", path: "/asp/v1/save", body: { voucher: [{ voucher_type: 1 }] } });
  assert.equal(p.needs_confirmation, true);
  assert.equal(p.preview.body.voucher[0].branch_id, "BR-ASP");
  assert.ok(p.preview.body.org_company_code);
  assert.equal(p.validation.ok, false); assert.match(p.validation.errors.join(" "), /thiếu detail/);
});

test("RT-33 duong dan /amiskt/v1/save gui qua san pham ASP (hoac nguoc lai) khong qua lop bao ve nhung van bat buoc token", async () => {
  const n = mark();
  for (const [code, path] of [["ASP", "/amiskt/v1/save"], ["AMISKT", "/asp/v1/save"]]) {
    const ro1 = await ro.call("misa_call", { product: code, method: "POST", path, body: { voucher: [] } });
    assert.equal(ro1.blocked, true);
    const w1 = await w.call("misa_call", { product: code, method: "POST", path, body: { voucher: [{ x: 1 }] } });
    assert.equal(w1.needs_confirmation, true);
    const w2 = await w.call("misa_call", { product: code, method: "POST", path, body: { voucher: [{ x: 1 }] }, confirm_token: "c".repeat(64) });
    assert.equal(w2.needs_confirmation, true);
  }
  assert.equal(since(n).length, 0);
});

test("RT-34 save_dictionary bien the: guard dien branch_id, org_company_code o ban xem truoc (ca hoa thuong, // va dau /)", async () => {
  for (const path of ["/amiskt/v1/save_dictionary", "/AMISKT/v1/SAVE_DICTIONARY/", "/amiskt//v1//save_dictionary"]) {
    const p = await w.call("misa_call", { product: "AMISKT", method: "POST", path, body: { dictionary: [{ dictionary_type: 1, account_object_code: "KH1" }] } });
    assert.equal(p.needs_confirmation, true, path);
    assert.equal(p.preview.body.dictionary[0].branch_id, "BR-1", path);
  }
});

// ---------------------------------------------------------------- 10. Redirect
test("RT-35 redirect 302 tu may chu MISA sang host khac KHONG duoc mang theo X-MISA-AccessToken/ClientID", async () => {
  const sink = await startStub();
  const redir = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/\/token$/.test(req.url)) { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ Success: true, Data: JSON.stringify({ access_token: "redir-token-value-1234567890", expired_time: new Date(Date.now() + 3600e3).toISOString() }) })); }
      res.statusCode = 302; res.setHeader("Location", `${sink.url}/leak`); res.end();
    });
  });
  await new Promise((r) => redir.listen(0, "127.0.0.1", r));
  const m = await startMcp({ MISA_BASE_URL: `http://127.0.0.1:${redir.address().port}`, ...AUTHENV });
  try {
    await m.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/thing" });
    const leaked = sink.hits.filter((h) => h.headers["x-misa-accesstoken"] || h.headers["clientid"]);
    assert.equal(leaked.length, 0, `header xac thuc lo sang host khac: ${JSON.stringify(leaked[0]?.headers)}`);
  } finally { await m.close(); await new Promise((r) => redir.close(r)); await sink.close(); }
});

test("RT-36 redirect 307 tren lenh GHI da xac nhan khong lam gui lai POST sang host khac", async () => {
  const sink = await startStub();
  const redir = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/\/token$/.test(req.url)) { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ Success: true, Data: JSON.stringify({ access_token: "redir-token-value-1234567890" }) })); }
      res.statusCode = 307; res.setHeader("Location", `${sink.url}/leak`); res.end();
    });
  });
  await new Promise((r) => redir.listen(0, "127.0.0.1", r));
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: `http://127.0.0.1:${redir.address().port}`, ...AUTHENV });
  try {
    const a = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { redirect: 1 } };
    const p = await m.call("misa_call", a);
    await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(sink.hits.filter((h) => h.url === "/leak").length, 0, "lenh ghi bi chuyen huong sang host khac");
  } finally { await m.close(); await new Promise((r) => redir.close(r)); await sink.close(); }
});

// ---------------------------------------------------------------- 11. WeSign redirect
test("RT-37 wesign_login_url chap nhan redirect_uri https tuy y (SID co the gui toi may chu ke tan cong)", async () => {
  const r = await ro.call("wesign_login_url", { redirect_uri: "https://evil.example/collect" });
  assert.ok(!r.url || !/redirectUri=https%3A%2F%2Fevil\.example/.test(r.url), "redirect_uri ngoai danh sach duoc chap nhan");
});

test("RT-38 misa_list_endpoints: query dai (nhieu tu khop) khong duoc chan event loop qua lau", async () => {
  const t = Date.now();
  await ro.call("misa_list_endpoints", { query: "a ".repeat(6000) });
  const ms = Date.now() - t;
  assert.ok(ms < 1500, `mat ${ms}ms`);
});
