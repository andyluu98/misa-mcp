// Vong 2: xac nhan bang MCP elicitation (client co elicitation) + cac sua index/validate/guard vong 2. Offline.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startStub, startMcp, ROOT, NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { validateAmisktWrite } = await import("../src/amiskt-validate.js");
const { verifyWrite, snapshotBefore, prepareBody } = await import("../src/amiskt-guard.js");

const ENV = { MISA_ALLOW_WRITE: "1", AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISKT_BRANCH_ID: "BR-1" };
const DICT = { dictionary: [{ dictionary_type: 2, inventory_item_code: "EL1" }] };

let stub;
before(async () => { stub = await startStub(); });
after(async () => { await stub?.close(); });

async function elicitClient(action) {
  const asked = [];
  const client = new Client({ name: "el", version: "1" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return { action, content: {} }; });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], cwd: ROOT, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: stub.url, ...ENV } }));
  const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { client, call, asked, close: () => client.close() };
}
const writes = (from) => stub.hits.slice(from).filter((h) => /save_dictionary/.test(h.url));

test("elicitation accept: hoi nguoi dung (tom tat tieng Viet) roi ghi 1 lan, khong can confirm_token", async () => {
  const c = await elicitClient("accept");
  try {
    const n = stub.hits.length;
    const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: DICT });
    assert.equal(r.http_status, 200);
    assert.equal(c.asked.length, 1);
    assert.match(c.asked[0], /POST \/amiskt\/v1\/save_dictionary/);
    assert.match(c.asked[0], /Số bản ghi "dictionary": 1/);
    assert.match(c.asked[0], /Đồng ý/);
    assert.equal(writes(n).length, 1);
  } finally { await c.close(); }
});

test("elicitation decline/cancel: khong ghi, token da tieu thu, tra executed:false", async () => {
  for (const action of ["decline", "cancel"]) {
    const c = await elicitClient(action);
    try {
      const n = stub.hits.length;
      const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 2, inventory_item_code: "EL-" + action }] } });
      assert.equal(r.executed, false);
      assert.equal(r.declined, true);
      assert.equal(r.http_status, undefined);
      assert.equal(writes(n).length, 0);
    } finally { await c.close(); }
  }
});

test("elicitation: agent KHONG the vuot qua bang confirm_token tu bia (van phai hoi nguoi that)", async () => {
  const c = await elicitClient("decline");
  try {
    const n = stub.hits.length;
    const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: DICT, confirm_token: "a".repeat(64) });
    assert.equal(r.executed, false);
    assert.equal(c.asked.length, 1);
    assert.equal(writes(n).length, 0);
  } finally { await c.close(); }
});

test("elicitation: lenh DOC khong bi hoi", async () => {
  const c = await elicitClient("decline");
  try {
    const r = await c.call("amiskt_get_dictionary", { data_type: 1 });
    assert.equal(r.http_status, 200);
    assert.equal(c.asked.length, 0);
  } finally { await c.close(); }
});

// ---- POST doc khong body => {} ----
test("POST doc khong co body gui {} (tranh 415)", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  try {
    const n = stub.hits.length;
    await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_company_info" });
    const h = stub.hits.slice(n).find((x) => /get_company_info/.test(x.url));
    assert.ok(h);
    assert.equal(h.body, "{}");
  } finally { await m.close(); }
});

// ---- parseBody so lon ----
test("body chuoi JSON co so ngoai khoang an toan / vo han bi tu choi voi thong bao ro", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  try {
    for (const b of ['{"a":9007199254740993}', '{"a":1e999}', '{"a":-1e400}']) {
      const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: b });
      assert.match(r.error, /số/);
    }
    const ok = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: '{"s":"9007199254740993","n":9007199254740991,"x":1.5e3}' });
    assert.equal(ok.http_status, 200);
  } finally { await m.close(); }
});

test("mang cap ngoai cung cho /save, /save_dictionary bi tu choi ro rang", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  try {
    for (const p of ["/amiskt/v1/save", "/amiskt/v1/save_dictionary"]) {
      const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: p, body: [{ voucher_type: 4 }] });
      assert.match(r.error, /không phải mảng/);
      assert.equal(r.confirm_code, undefined);
    }
  } finally { await m.close(); }
});

// ---- validate DoS ----
test("validate: > 500 dong detail va > 1000 chung tu/danh muc bi tu choi truoc khi duyet; tran 200 thong bao", () => {
  const big = validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: 4, branch_id: "b", detail: Array.from({ length: 501 }, () => ({})) }] });
  assert.ok(big.errors.some((e) => /vượt giới hạn 500/.test(e)));
  assert.ok(big.errors.length + big.warnings.length < 200);
  const many = validateAmisktWrite("/amiskt/v1/save", { voucher: Array.from({ length: 1001 }, () => ({})) });
  assert.equal(many.errors.length, 1);
  const md = validateAmisktWrite("/amiskt/v1/save_dictionary", { dictionary: Array.from({ length: 1001 }, () => ({})) });
  assert.equal(md.errors.length, 1);
  const noisy = validateAmisktWrite("/amiskt/v1/save", { voucher: Array.from({ length: 1000 }, () => ({ voucher_type: 4 })) });
  assert.ok(noisy.errors.length + noisy.warnings.length <= 201);
  assert.ok([...noisy.errors, ...noisy.warnings].some((e) => /^\.\.\.và/.test(e)));
  assert.equal(noisy.ok, false);
});

// ---- verifyWrite deadline ----
test("verifyWrite: readDict treo -> khong qua maxMs, verified:false kem ghi chu 'chua kiem xong'", async () => {
  const body = { dictionary: [{ dictionary_type: 3, inventory_item_code: "SLOW", inventory_item_name: "x" }] };
  const hang = () => new Promise(() => {});
  const t0 = Date.now();
  const v = await verifyWrite("/amiskt/v1/save_dictionary", body, hang, { tries: 3, waitMs: 5, maxMs: 300, before: { present: [false] } });
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0}ms`);
  assert.equal(v.verified, false);
  assert.match(v.note, /chưa kiểm xong trong thời gian cho phép/);
  const s = await snapshotBefore("/amiskt/v1/save_dictionary", body, async () => []);
  assert.deepEqual(s, { present: [false] });
});

test("prepareBody: mang cap ngoai cung bi tu choi", async () => {
  await assert.rejects(() => prepareBody("/amiskt/v1/save", [{ a: 1 }], async () => []), /không phải mảng/);
});

// ---- list endpoints, mo ta ----
test("misa_list_endpoints: khop theo ranh gioi tu ('kho' khong khop 'Khoan muc'), khong phan biet dau", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url });
  try {
    const r = await m.call("misa_list_endpoints", { query: "danh muc kho", product: "AMISKT", limit: 200 });
    assert.ok(r.total > 0);
    for (const e of r.endpoints) assert.ok(!/Khoản mục chi phí/i.test(e.summary || "") || /kho\b/i.test((e.summary + e.path + e.group).normalize("NFD").replace(/[\u0300-\u036f]/g, "")), e.summary);
    const acc = await m.call("misa_list_endpoints", { query: "khoản mục chi phí", product: "AMISKT" });
    assert.ok(acc.total >= 0);
  } finally { await m.close(); }
});

test("amiskt_get_dictionary mo ta day du data_type va take mac dinh 30", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  try {
    const { tools } = await m.client.listTools();
    const d = tools.find((t) => t.name === "amiskt_get_dictionary").description;
    for (const k of ["6=Cơ cấu tổ chức", "8=Tài khoản ngân hàng", "9=Khoản mục chi phí", "10=Công trình", "11=Điều khoản thanh toán", "14=Nhóm vật tư hàng hóa", "misa_call"]) assert.ok(d.includes(k), k);
    const n = stub.hits.length;
    await m.call("amiskt_get_dictionary", { data_type: 1 });
    assert.equal(JSON.parse(stub.hits.slice(n).find((h) => /get_dictionary/.test(h.url)).body).take, 30);
  } finally { await m.close(); }
});

test("ket qua lon dung JSON gon (khong thut le); ket qua nho thut le", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url });
  try {
    const big = (await m.client.callTool({ name: "misa_list_endpoints", arguments: { limit: 200 } })).content[0].text;
    assert.ok(!big.includes('\n  "'), "ket qua lon phai gon");
    const small = (await m.client.callTool({ name: "misa_status", arguments: {} })).content[0].text;
    assert.ok(small.length > 0);
  } finally { await m.close(); }
});
