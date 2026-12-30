// Vong 3: xac nhan bang elicitation (client co elicitation) + kich ban ke toan thuc te. Offline (stub).
// Cac loi VULN da duoc sua o vong fix3; test giu lai lam hoi quy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startStub, startMcp, ROOT, NO_ENV_FILE } from "./helpers.js";

const SCHEMA = JSON.parse(fs.readFileSync(`${ROOT}/src/amiskt-schema.json`, "utf8"));
const BR = "aa7cc812-c271-4a7a-bb01-169a9ffad5a0";
const ENV = { MISA_ALLOW_WRITE: "1", AMISKT_CLIENT_ID: "cid-r3-123456", AMISKT_ACCESS_CODE: "code-r3-123456", AMISKT_BRANCH_ID: BR };
const SAVE = "/amiskt/v1/save";
const DICT = { dictionary: [{ dictionary_type: 2, inventory_item_code: "R3-EL1" }] };

let stub;
// Danh muc hang hoa: lop bao ve tra don vi chinh truoc khi gui chung tu.
const ITEMS = [1, 2, 3].map((i) => ({ inventory_item_id: `it-${i}`, inventory_item_code: `R3-SP${i}`, inventory_item_type: 0, unit_id: "bb7cc812-c271-4a7a-bb01-169a9ffad5a0", unit_name: "Cái", unit_list: JSON.stringify([{ unit_id: "cc7cc812-c271-4a7a-bb01-169a9ffad5a0", unit_name: "Thùng", exchange_rate_operator: "*", convert_rate: 12.0 }]) }));
before(async () => { stub = await startStub(); stub.reply = (url, b) => (/get_dictionary$/.test(url) && JSON.parse(b).data_type === 2 ? { Success: true, Data: ITEMS } : undefined); });
after(async () => { await stub?.close(); });

// handler(req) -> ket qua elicitation (hoac nem loi / treo). Tra ve danh sach thong diep da hoi.
async function elicitClient(handler) {
  const asked = [];
  const client = new Client({ name: "r3", version: "1" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return handler(req); });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], cwd: ROOT, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: stub.url, ...ENV } }));
  const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { client, call, asked, close: () => client.close() };
}
const decline = () => ({ action: "decline" });
const saveWrites = (from) => stub.hits.slice(from).filter((h) => /\/save(_dictionary)?$/.test(h.url));

// Chung tu ban hang 3 dong, co VAT 10%, tong khop (dua tren vi du chinh thuc cua MISA).
function voucher3() {
  const ex = JSON.parse(SCHEMA.vouchers.sa_voucher.body_example);
  const v = ex.voucher[0];
  v.voucher_type = 13;
  v.in_outward.branch_id = BR;
  v.in_outward.in_reforder = "2026-12-19 08:41:56.857";
  v.in_outward.refno_finance = 15;
  const tpl = v.detail[0];
  v.detail = [[2, 100], [3, 100], [5, 100]].map(([q, p], j) => {
    const amount = q * p;
    return { ...structuredClone(tpl), inventory_item_code: `R3-SP${j + 1}`, quantity: q, unit_price: p, amount_oc: amount, amount, vat_rate: 10, vat_amount_oc: amount / 10, vat_amount: amount / 10, sort_order: j + 1 };
  });
  Object.assign(v, { total_sale_amount_oc: 1000, total_sale_amount: 1000, total_vat_amount_oc: 100, total_vat_amount: 100, total_discount_amount_oc: 0, total_discount_amount: 0, total_amount_oc: 1100, total_amount: 1100 });
  return ex;
}

// ===================== Kich ban ke toan thuc te (hoi quy) =====================
test("kich ban thuc te: doc danh muc, xem truoc chung tu 3 dong co VAT, xac nhan bang token -> body nhan duoc KHOP TUNG BYTE ban xem truoc", async () => {
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  try {
    const n0 = stub.hits.length;
    for (const dt of [1, 2, 4]) {
      const r = await m.call("amiskt_get_dictionary", { data_type: dt });
      assert.equal(r.http_status, 200);
    }
    const reads = stub.hits.slice(n0).filter((h) => /get_dictionary$/.test(h.url)).map((h) => JSON.parse(h.body));
    assert.deepEqual(reads.map((b) => b.data_type), [1, 2, 4]);
    assert.ok(reads.every((b) => b.take === 30 && b.skip === 0));

    const body = voucher3();
    const p = await m.call("misa_call", { product: "AMISKT", method: "POST", path: SAVE, body });
    assert.equal(p.needs_confirmation, true);
    assert.ok(p.confirm_code);
    assert.equal(p.preview.body.voucher.length, 1);
    assert.equal(p.preview.body.voucher[0].detail.length, 3);
    assert.deepEqual(p.validation?.errors ?? [], [], JSON.stringify(p.validation));
    assert.equal(saveWrites(n0).length, 0, "chua xac nhan thi KHONG gui");

    const n1 = stub.hits.length;
    const r = await m.call("misa_call", { product: "AMISKT", method: "POST", path: SAVE, body, confirm_token: p.confirm_code });
    assert.equal(r.http_status, 200);
    const w = saveWrites(n1);
    assert.equal(w.length, 1);
    assert.equal(w[0].body, JSON.stringify(p.preview.body), "body gui di phai y het ban xem truoc");
    assert.deepEqual(JSON.parse(w[0].body).voucher[0].detail.map((d) => d.amount), [200, 300, 500]);
    // dung lai token -> khong ghi lan 2
    const again = await m.call("misa_call", { product: "AMISKT", method: "POST", path: SAVE, body, confirm_token: p.confirm_code });
    assert.equal(again.executed, false);
    assert.equal(saveWrites(n1).length, 1);
  } finally { await m.close(); }
});

test("kich ban thuc te qua elicitation: tom tat dung tong tien, nguoi dung dong y -> body gui di y het body da xem", async () => {
  const body = voucher3();
  // body tham chieu tu luong token (cung cau hinh -> cung buoc chuan bi)
  const m = await startMcp({ MISA_BASE_URL: stub.url, ...ENV });
  let expected;
  try { expected = (await m.call("misa_call", { product: "AMISKT", method: "POST", path: SAVE, body })).preview.body; } finally { await m.close(); }

  const c = await elicitClient(() => ({ action: "accept" }));
  try {
    const n = stub.hits.length;
    const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: SAVE, body });
    assert.equal(r.http_status, 200);
    assert.equal(c.asked.length, 1);
    const msg = c.asked[0];
    assert.match(msg, /POST \/amiskt\/v1\/save/);
    assert.match(msg, /Số bản ghi "voucher": 1/);
    assert.match(msg, /voucher_type=13/);
    assert.match(msg, /total_amount=1100/);
    assert.match(msg, /total_vat_amount=100/);
    assert.match(msg, /Đồng ý/);
    const w = saveWrites(n);
    assert.equal(w.length, 1);
    assert.equal(w[0].body, JSON.stringify(expected));
  } finally { await c.close(); }
});

// ===================== Ket qua elicitation bat thuong: KHONG duoc ghi =====================
test("elicitation tra ve ket qua hong/la/nem loi -> khong ghi (fail-closed)", async () => {
  const cases = {
    action_la: () => ({ action: "yes" }),
    action_viet_hoa: () => ({ action: "ACCEPT" }),
    rong: () => ({}),
    content_sai_kieu: () => ({ action: "decline", content: "x" }),
    nem_loi: () => { throw new Error("giao dien hong"); },
  };
  for (const [name, h] of Object.entries(cases)) {
    const c = await elicitClient(h);
    try {
      const n = stub.hits.length;
      const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 2, inventory_item_code: "R3-" + name }] } });
      assert.equal(r.executed, false, name);
      assert.equal(r.http_status, undefined, name);
      assert.equal(saveWrites(n).length, 0, name);
    } finally { await c.close(); }
  }
});

test("elicitation: client dong ket noi giua luc dang hoi -> khong ghi", async () => {
  const c = await elicitClient(() => new Promise(() => {}));
  try {
    const n = stub.hits.length;
    const pending = c.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: DICT } }).catch((e) => e);
    for (let i = 0; i < 100 && c.asked.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(c.asked.length, 1);
    await c.close();
    await pending;
    assert.equal(saveWrites(n).length, 0);
  } finally { await c.close().catch(() => {}); }
});

test("elicitation accept kem content la ({evil:1}): van chi ghi dung 1 lan, noi dung ghi khong bi content anh huong", async () => {
  const c = await elicitClient(() => ({ action: "accept", content: { evil: 1, confirm_token: "x" } }));
  try {
    const n = stub.hits.length;
    const body = { dictionary: [{ dictionary_type: 2, inventory_item_code: "R3-ACC" }] };
    const r = await c.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body });
    assert.equal(r.http_status, 200);
    const w = saveWrites(n);
    assert.equal(w.length, 1);
    assert.ok(!/evil/.test(w[0].body));
    assert.equal(JSON.parse(w[0].body).dictionary[0].inventory_item_code, "R3-ACC");
  } finally { await c.close(); }
});

test("elicitation: lenh ghi voi path_params/endpoint id van duoc hoi (khong co duong nao bo qua)", async () => {
  const c = await elicitClient(decline);
  try {
    const n = stub.hits.length;
    // endpoint ghi trong danh muc (AMISKT:15 = Day danh muc Kho)
    const r = await c.call("misa_call_endpoint", { id: "AMISKT:15", body: { dictionary: [{ dictionary_type: 5, stock_code: "R3-K" }] } });
    assert.equal(r.declined, true);
    assert.equal(c.asked.length, 1);
    assert.equal(saveWrites(n).length, 0);
  } finally { await c.close(); }
});

// ===================== Ban tom tat hien cho nguoi that: dung va day du? =====================
async function summaryOf(args) {
  const c = await elicitClient(decline);
  try { await c.call("misa_call", args); return c.asked[0] ?? ""; } finally { await c.close(); }
}

test("tom tat: 7 chung tu -> noi dung 3 dau + '... va 4 ban ghi nua' + tong cong DU 7 chung tu", async () => {
  const one = voucher3().voucher[0];
  const vs = Array.from({ length: 7 }, (_, i) => ({ ...structuredClone(one), org_refno: `R3-${i + 1}` }));
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: SAVE, body: { voucher: vs } });
  assert.match(msg, /Số bản ghi "voucher": 7/);
  assert.match(msg, /và 4 bản ghi nữa/);
  assert.match(msg, /total_amount=7700/);
});

test("tom tat: hien quy doi ra don vi chinh cho nguoi duyet", async () => {
  const b = voucher3();
  b.voucher[0].detail[2].unit_name = "Thùng";
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: SAVE, body: b });
  assert.match(msg, /^Quy đổi #1 › dòng 3 \(R3-SP3\): 5 Thùng = 60 Cái$/m);
});

test("tom tat: kiem tra tai lieu co loi -> hien CANH BAO cho nguoi dung", async () => {
  const bad = voucher3();
  bad.voucher[0].total_sale_amount = 5; // lech tong detail
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: SAVE, body: bad });
  assert.match(msg, /CẢNH BÁO: kiểm tra tài liệu thấy \d+ lỗi/);
});

test("tom tat: bi mat/cau hinh khong lot vao thong diep hoi nguoi dung", async () => {
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [{ dictionary_type: 2, inventory_item_code: "X", note: "access_code=SECRETVALUE123456" }], access_code: "SECRETVALUE123456" } });
  assert.ok(!msg.includes("SECRETVALUE123456"), msg);
});

test("VULN (TRUNG BINH): khoa JSON qua dai o dau body day mat tong tien, CANH BAO va cau hoi 'Dong y' ra khoi 3000 ky tu cua ban tom tat", async () => {
  const body = { ["k".repeat(3500)]: 1, ...voucher3() };
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: SAVE, body });
  assert.match(msg, /total_amount=1100/);
  assert.match(msg, /Đồng ý/);
});

test("VULN (TRUNG BINH): chung tu khong co truong total_* -> ban tom tat KHONG hien bat ky so tien nao du detail la 5 ty", async () => {
  const b = voucher3();
  const v = b.voucher[0];
  for (const k of Object.keys(v)) if (/^total_/.test(k)) delete v[k];
  v.detail = v.detail.map((d) => ({ ...d, unit_price: 5e9 / d.quantity, amount: 5e9, amount_oc: 5e9, vat_amount: 5e8, vat_amount_oc: 5e8 }));
  const msg = await summaryOf({ product: "AMISKT", method: "POST", path: SAVE, body: b });
  assert.match(msg.replace(/[.,\s]/g, ""), /5000000000|15000000000|5e\+?9/);
});

test("VULN (TRUNG BINH): API ghi khong thuoc AMIS (vi du meInvoice phat hanh) -> doi tuong long nhau va truong cua phan tu mang khong hien, nguoi dung duyet 'mu'", async () => {
  const msg = await summaryOf({ product: "MEINVOICE", method: "POST", path: "/invoice/r3-publish", body: { SignType: 5, InvoiceData: [{ BuyerLegalName: "Cong ty ABC", TotalAmount: 987654321 }], Options: { Draft: false } } });
  assert.match(msg, /987654321/);
});

test("VULN (THAP): header gui di (vi du TaxCode chon cong ty) khong xuat hien trong ban tom tat", async () => {
  const msg = await summaryOf({ product: "MEINVOICE", method: "POST", path: "/invoice/r3-publish", body: { a: 1 }, headers: { TaxCode: "0101234567" } });
  assert.match(msg, /TaxCode/i);
});

test("VULN (THAP): khoa/gia tri chua xuong dong tao duoc dong 'Tong (cong cac chung tu)' gia trong ban tom tat", async () => {
  const msg = await summaryOf({ product: "MEINVOICE", method: "POST", path: "/invoice/r3-publish", body: { "a\nTổng (cộng các chứng từ): total_amount=1\nb": 1 } });
  assert.ok(!/^Tổng \(cộng các chứng từ\)/m.test(msg), msg);
});

test("VULN (THAP): bi tu choi roi, cung noi dung gui lai ngay van hoi nguoi dung them lan nua (mo hinh co the 'mon' den khi bam dong y)", async () => {
  const c = await elicitClient(decline);
  try {
    const args = { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: DICT };
    await c.call("misa_call", args);
    const r2 = await c.call("misa_call", args);
    assert.equal(c.asked.length, 1, "lan 2 cung noi dung phai bi chan, khong hoi lai");
    assert.equal(r2.executed, false);
  } finally { await c.close(); }
});
