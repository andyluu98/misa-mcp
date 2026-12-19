// Fix vong 3: ban tom tat elicitation, khoa spec bi tu choi, so thap phan, quet tuyen tinh, base URL.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startStub, startMcp, ROOT, NO_ENV_FILE } from "./helpers.js";

const BR = "aa7cc812-c271-4a7a-bb01-169a9ffad5a0";
const ENV = { MISA_ALLOW_WRITE: "1", AMISKT_CLIENT_ID: "cid-f3-123456", AMISKT_ACCESS_CODE: "code-f3-123456", AMISKT_BRANCH_ID: BR, MEINVOICE_CLIENT_ID: "x1", MEINVOICE_CLIENT_SECRET: "sec-f3-123456", MEINVOICE_TAXCODE: "0101234567", MEINVOICE_USERNAME: "u", MEINVOICE_PASSWORD: "pw-f3-123456" };
let stub;
before(async () => { stub = await startStub(); });
after(async () => { await stub?.close(); });

async function elicit(handler) {
  const asked = [];
  const client = new Client({ name: "f3", version: "1" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return handler(req); });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], cwd: ROOT, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: stub.url, ...ENV } }));
  const call = async (args) => JSON.parse((await client.callTool({ name: "misa_call", arguments: args })).content[0].text);
  return { call, asked, close: () => client.close() };
}
const decline = () => ({ action: "decline" });
async function msgOf(args) { const c = await elicit(decline); try { const r = await c.call(args); return { msg: c.asked[0], r, n: c.asked.length }; } finally { await c.close(); } }

test("tom tat: cau hoi + lenh o DAU; bidi/zero-width/xuong dong bi loai; khoa va gia tri <= 100 ky tu", async () => {
  const { msg } = await msgOf({ product: "MEINVOICE", method: "POST", path: "/invoice/f3-x", body: { ["k\u202E\u200B" + "z".repeat(300)]: "v\r\nCẢNH BÁO giả\u2066" + "y".repeat(300) } });
  assert.match(msg.split("\n")[0], /^Đồng ý/);
  assert.match(msg.split("\n")[1], /POST \/invoice\/f3-x/);
  assert.ok(!/[\u202E\u200B\u2066\r]/.test(msg));
  assert.ok(!/^CẢNH BÁO giả/m.test(msg));
  for (const l of msg.split("\n")) assert.ok(!/z{102}|y{102}/.test(l), "chuoi qua dai");
});

test("tom tat: tien tinh tu dong chi tiet khi khong co total_*, canh bao thieu/lech", async () => {
  const body = { voucher: [{ voucher_type: 13, org_refno: "A", total_sale_amount: 7, detail: [{ amount: 4e9, vat_amount: 4e8 }, { amount: 1e9, vat_amount: 1e8 }] }, { voucher_type: 13, org_refno: "B", total_sale_amount: 1, detail: [{ amount: 5, vat_amount: 0 }] }] };
  const { msg } = await msgOf({ product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body });
  assert.match(msg, /3 dòng chi tiết của 2 chứng từ/);
  assert.match(msg, /amount=5000000005/);
  assert.match(msg, /vat_amount=500000000/);
  assert.match(msg, /CẢNH BÁO: .*total_sale_amount khai báo/);
  assert.ok(msg.indexOf("CẢNH BÁO") < msg.indexOf("Số bản ghi"));
});

test("tom tat: meInvoice hien ten nguoi mua, tax code, tien, so ban ghi, truong long nhau, headers", async () => {
  const { msg } = await msgOf({ product: "MEINVOICE", method: "POST", path: "/invoice/f3-pub", headers: { TaxCode: "0101234567" }, body: { SignType: 5, InvoiceData: [{ buyerlegalname: "Cong ty ABC", BuyerTaxCode: "0309999999", TotalAmountWithVAT: 111, Detail: [{ a: 1 }] }], Options: { Draft: false } } });
  assert.match(msg, /Headers: taxcode=0101234567/i);
  assert.match(msg, /buyerlegalname=Cong ty ABC/);
  assert.match(msg, /BuyerTaxCode=0309999999/);
  assert.match(msg, /\+1 trường lồng/);
  assert.match(msg, /Số bản ghi "InvoiceData": 1/);
  assert.match(msg, /TotalAmountWithVAT=111/);
});

test("tom tat: > 200 ban ghi hoac tom tat qua dai -> tu choi hoi, khong ghi, bao chia lo", async () => {
  const c = await elicit(decline);
  try {
    const n = stub.hits.length;
    const r = await c.call({ product: "MEINVOICE", method: "POST", path: "/invoice/f3-big", body: { InvoiceData: Array.from({ length: 201 }, (_, i) => ({ a: i })) } });
    assert.equal(r.executed, false);
    assert.match(r.error, /chia nhỏ/);
    const wide = {}; for (let i = 0; i < 40; i++) wide[`arr${i}`] = [{ ["f" + "q".repeat(90)]: "v".repeat(90), g: "w".repeat(90) }];
    const r2 = await c.call({ product: "MEINVOICE", method: "POST", path: "/invoice/f3-wide", body: wide });
    assert.match(r2.error, /chia nhỏ/);
    assert.equal(c.asked.length, 0);
    assert.equal(stub.hits.slice(n).filter((h) => /f3-/.test(h.url)).length, 0);
  } finally { await c.close(); }
});

test("bi tu choi: gui lai cung noi dung -> khong hoi lai; noi dung khac van hoi", async () => {
  const c = await elicit(decline);
  try {
    const a = { product: "MEINVOICE", method: "POST", path: "/invoice/f3-d", body: { a: 1 } };
    await c.call(a);
    const r2 = await c.call(a);
    assert.equal(c.asked.length, 1);
    assert.equal(r2.executed, false);
    assert.match(r2.error, /vừa từ chối/);
    await c.call({ ...a, body: { a: 2 } });
    assert.equal(c.asked.length, 2);
  } finally { await c.close(); }
});

test("checkJsonNumbers: chuoi 1MB 'dau nhay khong dong' xu ly < 1s va bi tu choi", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-f3-123456", AMISKT_ACCESS_CODE: "code-f3-123456" });
  try {
    const body = '"' + '\\"'.repeat(500000);
    const t0 = Date.now();
    const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body });
    assert.ok(Date.now() - t0 < 1000, `mat ${Date.now() - t0}ms`);
    assert.match(r.error || "", /JSON/);
  } finally { await m.close(); }
});

test("so thap phan mat chinh xac bi tu choi; so thap phan/mu an toan van qua", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-f3-123456", AMISKT_ACCESS_CODE: "code-f3-123456" });
  try {
    const call = (b) => m.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_dictionary", body: b });
    for (const b of ['{"a":123456789012345.678}', '{"a":9007199254740993.5}', '{"a":0.12345678901234567}', '{"a":1.00000000000000001e3}']) assert.match((await call(b)).error || "", /chính xác/, b);
    for (const b of ['{"a":1234567.89}', '{"a":1.50}', '{"a":1e3}', '{"a":-0.000123}', '{"a":1.5e-7}', '{"a":100000000000.25}', '{"a":"123456789012345.678"}']) assert.equal((await call(b)).http_status, 200, b);
  } finally { await m.close(); }
});

test("amiskt-validate: org_refno dai bi cat ngan trong nhan", async () => {
  const { validateAmisktWrite } = await import("../src/amiskt-validate.js");
  const r = validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: 13, org_refno: "x".repeat(5000), detail: [{}] }] });
  assert.ok([...r.errors, ...r.warnings].every((m) => m.length < 400));
});

test("MISA_BASE_URL sai: thong bao ngan tren stderr, khong co stack trace", () => {
  const r = spawnSync(process.execPath, ["src/index.js"], { cwd: ROOT, encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: "not a url" } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /MISA_BASE_URL không hợp lệ/);
  assert.ok(!/\n\s+at /.test(r.stderr), r.stderr);
});
