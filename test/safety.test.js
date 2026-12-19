// An toan: phan loai doc/ghi cho toan bo danh muc, chan ghi, xac nhan, khong request khi chua confirm.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startMcp, startStub, ROOT } from "./helpers.js";

const catalog = JSON.parse(fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8"));
const all = Object.values(catalog.products).flatMap((p) => p.endpoints);

// Dong "ghi" theo nghia nghiep vu: tao/sua/xoa/phat hanh/ky/gui/tai len/huy/thiet lap...
const WRITE_WORDS = /(save|create|insert|update|delete|remove|publish|sign|cancel|send|upload|import|release|approve|callback|merge|signflow|attachment|hash|voucher-paper|sendemail|accountingdate|invoicepayment|product_ledger)/i;
const WRITE_VI = /(đẩy|tạo|thêm mới|sửa|xóa|xoá|phát hành|ký số|ký dữ liệu|gửi email|hủy|tải\s+lên|cập nhật|thiết lập|chuyển đổi|băm|gắn|xây dựng)/i;
// Cac API co tu khoa nhung thuc su la doc / xac thuc (da duyet tay).
const KNOWN_READ = new Set([
  "ESIGN:4", // Gui lai ma OTP
  "MEINVOICEBOT:13", // Tao key tai hoa don (tai ve)
  "MEINVOICE:7", "MEINVOICE:26", // xem truoc
]);
const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
function shouldBeWrite(e) {
  if (KNOWN_READ.has(e.id)) return false;
  if (e.method === "GET") return false;
  if (/token|jwttoken|validateuser|login|auth\//i.test(e.path) && !/publishing/i.test(e.path)) return false;
  if (/^(lấy|tra cứu|xem|kiểm tra|tìm|đăng nhập|xác thực|làm mới|tải xuống|hàm lấy)/i.test(squash(e.summary))) return false;
  if (e.method !== "POST") return true; // PUT/DELETE/PATCH luon la ghi
  return WRITE_WORDS.test(e.path) || WRITE_VI.test(squash(e.summary));
}

// Loi da sua (12/2026): truoc day bi coi la DOC. Giu test hoi quy de khong tai phat.
const FIXED_BUGS = {
  "MEINVOICE:8": "path /invoice/publishing/token tung khop READ_HINT 'token'; thuc te la tao XML trong luong phat hanh hoa don",
  "MEINVOICE:10": "CRITICAL: 'Phat hanh XML da ky so' (hoa don co hieu luc) tung bi coi la DOC vi path chua /token",
  "WESIGN:4": "'Tai len file' tung bi coi la DOC vi summary bat dau bang 'Tải'",
};

let mcp;
let kinds = new Map();
before(async () => {
  mcp = await startMcp();
  for (const product of Object.keys(catalog.products)) {
    const r = await mcp.call("misa_list_endpoints", { product, limit: 200 });
    for (const e of r.endpoints) kinds.set(e.id, e.kind);
  }
});
after(async () => mcp?.close());

test("danh muc co 180 API va misa_list_endpoints tra du", () => {
  assert.equal(all.length, 180);
  assert.equal(kinds.size, 180);
});

test("moi API ghi (tao/sua/xoa/phat hanh/ky/gui/...) duoc phan loai 'ghi'", () => {
  const bad = all.filter((e) => shouldBeWrite(e) && kinds.get(e.id) !== "ghi");
  assert.deepEqual(bad.map((e) => `${e.id} ${e.method} ${e.path} | ${squash(e.summary)}`), []);
});

test("tat ca PUT/DELETE/PATCH deu la 'ghi'", () => {
  const bad = all.filter((e) => ["PUT", "DELETE", "PATCH"].includes(e.method) && kinds.get(e.id) !== "ghi");
  assert.deepEqual(bad.map((e) => e.id), []);
});

test("save/save_dictionary/delete cua AMISKT va ASP deu la 'ghi'", () => {
  const bad = all.filter((e) => /\/(save|save_dictionary|delete)$/i.test(e.path) && kinds.get(e.id) !== "ghi");
  assert.deepEqual(bad.map((e) => e.id), []);
});

test("API doc thuong thay (GET, get_dictionary, token) khong bi chan nham thanh ghi", () => {
  // /publishing/token la PHAT HANH hoa don, khong phai lay token -> loai khoi danh sach "phai la doc".
  const bad = all.filter((e) => (e.method === "GET" || /get_dictionary|\/token$/.test(e.path)) && !/publishing/i.test(e.path) && kinds.get(e.id) !== "đọc");
  assert.deepEqual(bad.map((e) => e.id), []);
});

for (const [id, why] of Object.entries(FIXED_BUGS)) {
  test(`${id} phai la 'ghi' (hoi quy: ${why})`, () => {
    assert.equal(kinds.get(id), "ghi");
  });
}

test("misa_call toi API ghi khi MISA_ALLOW_WRITE khong dat -> blocked", async () => {
  const r = await mcp.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body: { dictionary: [] } });
  assert.equal(r.blocked, true);
  const r2 = await mcp.call("misa_call", { product: "AMISCRM", method: "DELETE", path: "/amiscrm/v1/Customers", confirm: true });
  assert.equal(r2.blocked, true, "confirm=true cung khong duoc vuot chan khi tat ghi");
  const r3 = await mcp.call("misa_call_endpoint", { id: "AMISKT:43", confirm: true });
  assert.equal(r3.blocked, true);
});

test("blocked ke ca khi MISA_ALLOW_WRITE=0 hoac gia tri la", async () => {
  for (const v of ["0", "true", "yes"]) {
    const m = await startMcp({ MISA_ALLOW_WRITE: v });
    try {
      const r = await m.call("misa_call", { product: "ASP", method: "POST", path: "/asp/v1/save", body: {}, confirm: true });
      assert.equal(r.blocked, true, `MISA_ALLOW_WRITE=${v} phai van chan`);
    } finally { await m.close(); }
  }
});

test("MISA_ALLOW_WRITE=1 khong confirm -> needs_confirmation + preview, KHONG gui request", async () => {
  const stub = await startStub();
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, AMISCRM_X: "1" });
  try {
    const body = { Name: "Test" };
    const r = await m.call("misa_call", { product: "AMISCRM", method: "POST", path: "/amiscrm/v1/Customers", body });
    assert.equal(r.needs_confirmation, true);
    assert.equal(r.preview.method, "POST");
    assert.equal(r.preview.path, "/amiscrm/v1/Customers");
    assert.deepEqual(r.preview.body, body);
    const r2 = await m.call("misa_call", { product: "AMISCRM", method: "DELETE", path: "/amiscrm/v1/Customers", confirm: false });
    assert.equal(r2.needs_confirmation, true);
    const r3 = await m.call("misa_call_endpoint", { id: "AMISKT:43" });
    assert.equal(r3.needs_confirmation, true);
    assert.equal(stub.hits.length, 0, "khong duoc co request nao toi MISA");
  } finally { await m.close(); await stub.close(); }
});

test("doi chung: voi confirm=true request that su den stub (chung to bo dem hoat dong)", async () => {
  const stub = await startStub();
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456" });
  try {
    const args = { product: "AMISKT", method: "DELETE", path: "/amiskt/v1/delete", body: { x: 1 } };
    const pv = await m.call("misa_call", { ...args, confirm: true });
    assert.equal(pv.needs_confirmation, true, "confirm=true khong kem token khong du de ghi");
    assert.equal(stub.hits.length, 0);
    const r = await m.call("misa_call", { ...args, confirm_token: pv.confirm_code });
    assert.equal(r.http_status, 200);
    assert.ok(stub.hits.some((h) => h.method === "DELETE" && h.url === "/amiskt/v1/delete"));
    assert.ok(stub.hits.length >= 1);
  } finally { await m.close(); await stub.close(); }
});

test("misa_call GET tren API doc khong bi chan va thieu path param bao loi ro", async () => {
  const r = await mcp.call("misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/items/{id}/{code}" });
  assert.match(r.error, /Thiếu tham số đường dẫn/);
  assert.match(r.error, /\{id\}/);
  assert.match(r.error, /\{code\}/);
});

test("thieu path param tren misa_call_endpoint (MEINVOICEBOT:14 chua dien Key)", async () => {
  const r = await mcp.call("misa_call_endpoint", { id: "ESIGN:9" });
  assert.match(r.error, /Thiếu tham số đường dẫn.*transaction_id/);
});

test("san pham khong hop le bi tu choi", async () => {
  const r = await mcp.client.callTool({ name: "misa_call", arguments: { product: "NOPE", method: "GET", path: "/x" } });
  assert.ok(r.isError || /error|Invalid/i.test(r.content[0].text));
});
