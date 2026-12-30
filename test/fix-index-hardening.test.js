// Kiem thu cac ban va trong src/index.js (token 1 lan, header, GET route ghi, canonical, redirect WeSign, dictionary, ASP).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMcp, startStub } from "./helpers.js";

const AUTHENV = { AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456" };
let stub, w, ro, bare;
before(async () => {
  stub = await startStub();
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV, WESIGN_REDIRECT_HOSTS: "sign.example.vn", WESIGN_CLIENT_ID: "wcid" });
  ro = await startMcp({ MISA_BASE_URL: stub.url, ...AUTHENV, WESIGN_CLIENT_ID: "wcid" });
  bare = await startMcp({ MISA_BASE_URL: stub.url });
});
after(async () => { await w?.close(); await ro?.close(); await bare?.close(); await stub?.close(); });
const since = (n) => stub.hits.slice(n).filter((h) => !/\/token$/.test(h.url));
const A = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { k: 1 } };

test("token: moi lan xem truoc cap ma moi (ngau nhien), cung noi dung khac ma", async () => {
  const a = await w.call("misa_call", A);
  const b = await w.call("misa_call", A);
  assert.notEqual(a.confirm_code, b.confirm_code);
  assert.match(a.confirm_code, /^[0-9a-f]{64}$/);
});

test("token da dung: replay KHONG cap ma moi, khong ghi lai; xem truoc moi (khong token) van cho ma moi", async () => {
  const p = await w.call("misa_call", A);
  const n = stub.hits.length;
  assert.equal((await w.call("misa_call", { ...A, confirm_token: p.confirm_code })).http_status, 200);
  for (let i = 0; i < 3; i++) {
    const r = await w.call("misa_call", { ...A, confirm_token: p.confirm_code });
    assert.match(r.error, /đã được dùng/);
    assert.match(r.error, /KHÔNG kèm confirm_token/);
    assert.equal(r.confirm_code, undefined);
  }
  assert.equal(since(n).length, 1);
  const fresh = await w.call("misa_call", A);
  assert.ok(fresh.confirm_code && fresh.confirm_code !== p.confirm_code);
});

test("token: 30 confirm dong thoi => dung 1 lan ghi", async () => {
  const p = await w.call("misa_call", A);
  const n = stub.hits.length;
  const rs = await Promise.all(Array.from({ length: 30 }, () => w.call("misa_call", { ...A, confirm_token: p.confirm_code })));
  assert.equal(rs.filter((r) => r.http_status === 200).length, 1);
  assert.equal(since(n).length, 1);
});

test("header: cam method-override va CR/LF trong gia tri", async () => {
  const n = stub.hits.length;
  for (const headers of [{ "x-http-method-override": "DELETE" }, { "X-Method-Override": "PUT" }, { "X-HTTP-Method": "DELETE" }, { "X-A": "a\r\nX-B: 1" }, { "X-A": "a\nb" }]) {
    const r = await ro.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "GET", path: "/amiskt/v1/x", headers } });
    assert.ok(r.isError || /error/.test(r.content[0].text), JSON.stringify(headers));
  }
  assert.equal(since(n).length, 0);
});

test("header: TaxCode / Content-Type hop le van di qua, ten ha chu thuong", async () => {
  const n = stub.hits.length;
  const r = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x", headers: { TaxCode: "0100", "Content-Type": "application/json" } });
  assert.equal(r.http_status, 200);
  const h = since(n)[0].headers;
  assert.equal(h.taxcode, "0100");
});

test("GET toi route ghi trong danh muc bi chan o che do chi doc; GET route la van la doc", async () => {
  const n = stub.hits.length;
  for (const [product, path] of [["AMISKT", "/amiskt/v1/save"], ["AMISKT", "/AMISKT/v1/save_dictionary/"], ["ASP", "/asp/v1/save"], ["AMISKT", "/amiskt/v1/delete"]]) {
    const r = await ro.call("misa_call", { product, method: "GET", path });
    assert.equal(r.blocked, true, path);
  }
  assert.equal(since(n).length, 0);
  assert.equal((await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x" })).http_status, 200);
});

test("GET route ghi o che do ghi: can xac nhan", async () => {
  const r = await w.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/delete" });
  assert.equal(r.needs_confirmation, true);
});

test("canonical: path_params va headers trung khoa khac hoa thuong bi tu choi; xem truoc dung khoa chu thuong", async () => {
  const dup = await w.call("misa_call", { ...A, path: "/amiskt/v1/x/{id}", path_params: { ID: "1", id: "2" } });
  assert.match(dup.error, /trùng nhau/);
  const p = await w.call("misa_call", { ...A, path: "/amiskt/v1/x/{id}", path_params: { ID: "7" }, headers: { "X-Foo": "1" } });
  assert.deepEqual(p.preview.path_params, { id: "7" });
  assert.deepEqual(p.preview.headers, { "x-foo": "1" });
  const n = stub.hits.length;
  const r = await w.call("misa_call", { ...A, path: "/amiskt/v1/x/{id}", path_params: { id: "7" }, headers: { "x-foo": "1" }, confirm_token: p.confirm_code });
  assert.equal(r.http_status, 200);
  assert.equal(since(n)[0].url, "/amiskt/v1/x/7");
});

test("misa_list_endpoints: query > 200 ky tu bi tu choi, nhanh; tim kiem van dung", async () => {
  const t = Date.now();
  const r = await ro.client.callTool({ name: "misa_list_endpoints", arguments: { query: "a ".repeat(6000) } });
  assert.ok(r.isError);
  assert.ok(Date.now() - t < 1500);
  const ok = await ro.call("misa_list_endpoints", { query: "danh muc", product: "AMISKT" });
  assert.ok(ok.total > 0);
});

test("wesign_login_url: chi https + host trong danh sach (mac dinh + WESIGN_REDIRECT_HOSTS)", async () => {
  const bad = ["https://evil.example/x", "https://www.misa.vn.evil.example/", "https://user@evil.example/", "https://user:p@www.misa.vn/", "http://www.misa.vn/"];
  for (const u of bad) {
    const r = await ro.client.callTool({ name: "wesign_login_url", arguments: { redirect_uri: u } });
    assert.ok(r.isError || /error/.test(r.content[0].text), u);
    assert.ok(!/redirectUri=/.test(r.content[0].text), u);
  }
  for (const u of ["https://www.misa.vn", "https://amisapp.misa.vn/x", "https://misa.vn/"]) assert.match((await ro.call("wesign_login_url", { redirect_uri: u })).url, /redirectUri=/);
  assert.match((await ro.call("wesign_login_url", {})).url, /redirectUri=/);
  assert.match((await w.call("wesign_login_url", { redirect_uri: "https://sign.example.vn/cb" })).url, /redirectUri=/);
  assert.match((await ro.call("wesign_login_url", { redirect_uri: "https://sign.example.vn/cb" })).error, /danh sách host/);
});

test("misa_call_endpoint toi token endpoint cua san pham chua cau hinh: loi than thien, khong goi mang", async () => {
  const n = stub.hits.length;
  const viaEndpoint = await bare.call("misa_call_endpoint", { id: "AMISKT:1", body: {} });
  const viaCall = await bare.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/token", body: {} });
  // API cap token duoc danh dau callable:false (MCP tu xac thuc): tra loi giai thich, khong goi mang
  for (const v of [viaEndpoint, viaCall]) {
    assert.equal(v.callable, false);
    assert.match(v.explanation, /tự xác thực/);
  }
  assert.equal(stub.hits.length, n);
});

test("amiskt_get_dictionary: data_type phai nam trong tap co trong danh muc", async () => {
  const n = stub.hits.length;
  const bad = await ro.call("amiskt_get_dictionary", { data_type: 49 });
  assert.match(bad.error, /không hợp lệ/);
  assert.match(bad.error, /1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 14/);
  assert.equal(stub.hits.length, n);
  assert.equal((await ro.call("amiskt_get_dictionary", { data_type: 14 })).http_status, 200);
});

test("mo ta tham so confirm: ghi ro la legacy, bi bo qua", async () => {
  const { tools } = await ro.client.listTools();
  const t = tools.find((x) => x.name === "misa_call");
  assert.match(t.inputSchema.properties.confirm.description, /CŨ.*BỎ QUA/);
});

test("ASP ghi co guard, xem truoc co bo kiem tra rieng cua ASP", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ASP_CLIENT_ID: "cid-asp-123456", ASP_ACCESS_CODE: "code-asp-123456", ASP_BRANCH_ID: "B" });
  try {
    const p = await m.call("misa_call", { product: "ASP", method: "POST", path: "/asp/v1/save", body: { voucher: [{ voucher_type: 1 }] } });
    assert.equal(p.validation.ok, false); assert.match(p.validation.errors.join(" "), /thiếu detail/); assert.match(p.validation.note, /tài liệu MISA/);
  } finally { await m.close(); }
});
