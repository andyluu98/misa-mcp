// C1, C2, I1, I4, I6, I13, I16, I17: kiem thu offline qua MCP that + stub MISA.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMcp, startStub } from "./helpers.js";

const AUTHENV = { AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISCRM_X: "1" };
let stub, w, ro;
before(async () => {
  stub = await startStub();
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV, AMISKT_BRANCH_ID: "BR-1" });
  ro = await startMcp({ MISA_BASE_URL: stub.url, ...AUTHENV });
});
after(async () => { await w?.close(); await ro?.close(); await stub?.close(); });

const raw = async (m, name, args) => { const r = await m.client.callTool({ name, arguments: args }); return { isError: r.isError, text: r.content[0].text }; };
const written = () => stub.hits.filter((h) => h.method !== "GET" && !/\/token$/.test(h.url));

test("C2: path khong hop le bi tu choi (query, #, .., backslash, khoang trang, ky tu la)", async () => {
  for (const path of ["/amiskt/v1/save?x=/token", "/amiskt/v1/save#x", "/amiskt/../v1/save", "/amiskt\\v1", "/a b", "/a%2fb", "amiskt/v1/save", "/", "/a/./b"]) {
    const r = await raw(ro, "misa_call", { product: "AMISKT", method: "POST", path });
    assert.ok(r.isError || /không hợp lệ/i.test(r.text), `phai tu choi ${path}`);
  }
  assert.equal(written().length, 0);
});

test("C1/C2: bien the cua /amiskt/v1/save (slash cuoi, hoa thuong, //) van la GHI va bi chan", async () => {
  for (const path of ["/amiskt/v1/save/", "/AMISKT/V1/SAVE", "/amiskt//v1/save", "/Amiskt/v1/Save_Dictionary/"]) {
    const r = await ro.call("misa_call", { product: "AMISKT", method: "POST", path, body: { voucher: [] } });
    assert.equal(r.blocked, true, path);
  }
  assert.equal(stub.hits.length, 0);
});

test("C1: POST toi duong dan la ma co chu doc (status-update, token, list) la GHI", async () => {
  for (const path of ["/xyz/status-update", "/xyz/token", "/xyz/list", "/invoice/publishing/token", "/xyz/status"]) {
    const r = await ro.call("misa_call", { product: "MEINVOICE", method: "POST", path, body: {} });
    assert.equal(r.blocked, true, path);
  }
  for (const method of ["PUT", "DELETE", "PATCH"]) {
    assert.equal((await ro.call("misa_call", { product: "AMISCRM", method, path: "/amiscrm/v1/Customers/get" })).blocked, true);
  }
});

test("C1: POST khop dung API doc trong danh muc van la doc; GET la doc", async () => {
  const r = await ro.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary/", body: { data_type: 3, skip: 0, take: 1 } });
  assert.equal(r.http_status, 200);
  const g = await ro.call("misa_call", { product: "AMISCRM", method: "GET", path: "/amiscrm/v1/Customers" });
  assert.ok(!g.blocked);
});

test("I1: ghi khong token -> xem truoc + confirm_code; confirm=true khong du", async () => {
  const before = stub.hits.length;
  const a = { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: { Name: "A" } };
  const r = await w.call("misa_call", { ...a, confirm: true });
  assert.equal(r.needs_confirmation, true);
  assert.match(r.confirm_code, /^[0-9a-f]{64}$/);
  const bad = await w.call("misa_call", { ...a, confirm_token: "x".repeat(64) });
  assert.equal(bad.needs_confirmation, true);
  assert.match(bad.reason, /không hợp lệ/);
  assert.equal(stub.hits.length, before);
});

test("I1: token cua body A khong dung duoc cho body B; token dung 1 lan", async () => {
  const mk = (name) => ({ product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { Name: name } });
  const pa = await w.call("misa_call", mk("A"));
  const n0 = stub.hits.length;
  const cross = await w.call("misa_call", { ...mk("B"), confirm_token: pa.confirm_code });
  assert.equal(cross.needs_confirmation, true);
  assert.match(cross.reason, /KHÁC/);
  assert.equal(stub.hits.length, n0, "khong duoc gui");
  const ok = await w.call("misa_call", { ...mk("A"), confirm_token: pa.confirm_code });
  assert.equal(ok.http_status, 200);
  const replay = await w.call("misa_call", { ...mk("A"), confirm_token: pa.confirm_code });
  assert.match(replay.error, /đã được dùng/, "dung lai token phai bi tu choi");
  assert.equal(replay.confirm_code, undefined);
});

test("I1: token het han bi tu choi", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, MISA_CONFIRM_TTL_MS: "50", ...AUTHENV });
  try {
    const a = { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: { Name: "E" } };
    const p = await m.call("misa_call", a);
    await new Promise((r) => setTimeout(r, 150));
    const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    assert.equal(r.needs_confirmation, true);
    assert.match(r.reason, /hết hạn/);
  } finally { await m.close(); }
});

test("I1: tham so khac (query/header) cung doi token", async () => {
  const a = { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: { Name: "Q" } };
  const p = await w.call("misa_call", a);
  const r = await w.call("misa_call", { ...a, query: { x: 1 }, confirm_token: p.confirm_code });
  assert.equal(r.needs_confirmation, true);
});

test("I6: body la chuoi JSON duoc parse; chuoi hong bi tu choi", async () => {
  const r = await w.call("misa_call", { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: '{"Name":"S"}' });
  assert.deepEqual(r.preview.body, { Name: "S" });
  const bad = await w.call("misa_call", { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body: "{khong json" });
  assert.match(bad.error, /JSON/);
});

test("I13: chung tu thieu branch_id va khong co branch cau hinh -> tu choi; co branch_id -> xem truoc", async () => {
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, ...AUTHENV });
  try {
    const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ voucher_type: 13 }] } });
    assert.match(r.error, /branch_id/);
  } finally { await m.close(); }
  const ok = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ voucher_type: 13 }] } });
  assert.equal(ok.preview.body.voucher[0].branch_id, "BR-1");
  assert.match(ok.guard_notes.join(" "), /BR-1/);
});

test("I16: path_params khong hop le / '..' bi tu choi; ten khoa la bi tu choi", async () => {
  const a = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x/{id}", path_params: { id: ".." } });
  assert.match(a.error, /không hợp lệ/);
  const b = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x/{id}", path_params: { "i.d(": "1" } });
  assert.match(b.error, /path_params/);
  const c = await ro.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/x/{id}", path_params: { id: "a/b" } });
  assert.equal(c.http_status, 200);
  assert.ok(stub.hits.some((h) => h.url.includes("/amiskt/v1/x/a%2Fb")));
});

test("I16: API khong goi duoc (callback, SignXML, /Error) tra loi giai thich, khong goi mang", async () => {
  const n = stub.hits.length;
  for (const id of ["AMISKT:41", "MEINVOICE:9", "WESIGN:16"]) {
    const r = await ro.call("misa_call_endpoint", { id });
    assert.equal(r.callable, false, id);
    assert.ok(r.explanation);
  }
  const f = await ro.call("misa_call", { product: "AMISKT", method: "POST", path: "/route_callback", body: {} });
  assert.equal(f.callable, false);
  assert.equal(stub.hits.length, n);
});

test("I17: zod chat (data_type, take, ngay, otp_type, redirect, header, query)", async () => {
  const bad = [
    ["amiskt_get_dictionary", { data_type: 0 }],
    ["amiskt_get_dictionary", { data_type: 51 }],
    ["amiskt_get_dictionary", { data_type: 3, skip: -1 }],
    ["amiskt_get_dictionary", { data_type: 3, take: 0 }],
    ["amiskt_get_dictionary", { data_type: 3, take: 1001 }],
    ["amiskt_callback_results", { from_date: "01/01/2026", to_date: "2026-01-02" }],
    ["amiskt_callback_results", { from_date: "2026-01-01", to_date: "2026-01-02", take: 501 }],
    ["esign_verify_otp", { code: "123456", otp_type: 2 }],
    ["wesign_login_url", { redirect_uri: "http://evil.example" }],
    ["wesign_login_url", { redirect_uri: "javascript:alert(1)" }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", headers: { authorization: "Bearer x" } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", headers: { ClientID: "x" } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", headers: { "X-MISA-AccessToken": "x" } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", headers: { Host: "x" } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", headers: { Cookie: "x" } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/x", query: { a: { b: 1 } } }],
  ];
  for (const [name, args] of bad) {
    const r = await raw(ro, name, args);
    assert.ok(r.isError, `${name} ${JSON.stringify(args)} phai bi tu choi: ${r.text.slice(0, 80)}`);
  }
  const good = await raw(ro, "wesign_login_url", { redirect_uri: "https://example.com/cb" });
  assert.ok(!good.isError);
});

test("M3: misa_list_endpoints tra total that va returned", async () => {
  const r = await ro.call("misa_list_endpoints", { limit: 5 });
  assert.equal(r.total, 180);
  assert.equal(r.returned, 5);
});

test("catalog: co co read cho 180 API; ASP:18 la /asp/v1/save; MEINVOICE:8/10, WESIGN:4, ESIGN:4 la ghi", async () => {
  const d = await ro.call("misa_describe_endpoint", { id: "ASP:18" });
  assert.equal(d.path, "/asp/v1/save");
  for (const id of ["MEINVOICE:8", "MEINVOICE:10", "WESIGN:4", "ESIGN:4"]) assert.equal((await ro.call("misa_describe_endpoint", { id })).kind, "ghi", id);
});

test("I4: loi mang khi GHI -> outcome UNKNOWN, khong tu gui lai", async () => {
  const dead = await startStub();
  const url = dead.url;
  await dead.close(); // cong dong: loi ket noi
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: url, ...AUTHENV });
  try {
    const a = { product: "AMISCRM", method: "DELETE", path: "/amiscrm/v1/Customers" };
    const p = await m.call("misa_call", a);
    const r = await m.call("misa_call", { ...a, confirm_token: p.confirm_code });
    // Khong co AMISCRM auth that nen co the loi truoc khi gui: chap nhan UNKNOWN hoac loi xac thuc, tuyet doi khong thanh cong.
    assert.ok(r.outcome === "UNKNOWN" || r.error, JSON.stringify(r).slice(0, 200));
    if (r.outcome) assert.match(r.warning, /KHÔNG gọi lại/);
  } finally { await m.close(); }
});
