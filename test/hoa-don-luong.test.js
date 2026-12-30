// Luong hoa don qua chinh MCP (stdio) voi MISA gia lap: phat hanh, khong ro ket qua, tep tai ve, hop xac nhan. Ngoai tuyen.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startMcp, ROOT, NO_ENV_FILE } from "./helpers.js";

const TODAY = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), KH = `1C${TODAY.slice(2, 4)}TYY`;
const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const hd = (n, o = {}) => ({ RefID: id(n), InvSeries: KH, InvDate: TODAY, PaymentMethodName: "TM/CK", BuyerFullName: `KHACH ${n}`, TotalSaleAmountOC: 10000, TotalAmountWithoutVATOC: 10000, TotalVATAmountOC: 1000, TotalAmountOC: 11000, OriginalInvoiceDetail: [{ ItemType: 1, ItemName: "Hang", UnitName: "Cai", Quantity: 1, UnitPrice: 10000, AmountOC: 10000, VATRateName: "10%", VATAmountOC: 1000 }], ...o });
const PDF = Buffer.from("%PDF-1.4\n" + "x".repeat(200000)), ZIP = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))]);
const MK = "BI-MAT-mat-khau-hoa-don";

// tra(duong dan, body) -> { status, json } | { buf } | "cat" (cat ket noi)
let srv, url, dir, m, hits = [], daPhat = new Map(), kieu = "binh_thuong";
function tra(u, body) {
  const p = new URL(u, "http://x").pathname, ok = (Data, o = {}) => ({ json: { Success: true, Data, ...o } });
  if (/validateuser$/.test(p)) return ok("a;secure-token-0123456789");
  if (/jwttoken$/.test(p)) return ok({ AccessToken: "jwt-access-token-abcdefghijklmnop" });
  if (/\/token$/.test(p) && !/publishing/.test(p)) return ok(JSON.stringify({ access_token: "stub-token-value-1234567890" }));
  if (/get-certificates$/.test(p)) return ok([{ CertificateSN: "x", ExpirationTime: "2099-01-01" }]);
  if (/templates$/.test(p)) return ok([{ IPTemplateID: "MAU-1", InvSeries: KH, Inactive: false }]);
  if (/invoice\/status$/.test(p)) return ok(body.map((r) => (daPhat.has(r) ? { RefID: r, InvNo: daPhat.get(r), TransactionID: "TRA" + daPhat.get(r), InvoiceCode: "CQT1", PublishStatus: 1, SendTaxStatus: 2 } : null)));
  if (/invoice\/publishing$/.test(p)) {
    if (kieu === "cat") return "cat";
    if (kieu === "500") return { status: 502, json: { Success: false } };
    return { json: { Success: true, PublishInvoiceResult: JSON.stringify(body.InvoiceData.map((x, i) => { if (/LOI/.test(x.BuyerFullName)) return { RefID: x.RefID, ErrorCode: "InvoiceDuplicated" }; daPhat.set(x.RefID, `0000000${i + 1}`); return { RefID: x.RefID, InvNo: `0000000${i + 1}`, TransactionID: `TRA0000000${i + 1}` }; })) } };
  }
  if (/publishing\/token$/.test(p)) return { json: { Success: true, CreateInvoiceResult: JSON.stringify(body.InvoiceData.map((x) => ({ RefID: x.RefID, TransactionID: "TXML", InvSeries: KH, InvoiceData: "<?xml version=\"1.0\"?><HDon><DLHDon Id=\"TXML\"></DLHDon></HDon>" }))) } };
  if (/Download$/.test(p)) return ok([{ TransactionID: "TRA1", Data: /Xml/.test(u) ? "<?xml version=\"1.0\"?><HDon>noi dung hoa don dai hon bon muoi ky tu</HDon>" : PDF.toString("base64") }]);
  if (/\/download$/.test(p)) return { buf: ZIP };
  return ok([]);
}
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "misa-hd-"));
  srv = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { let j; try { j = JSON.parse(b); } catch { j = null; } hits.push({ url: q.url, body: j, headers: q.headers }); const r = tra(q.url, j); if (r === "cat") return q.socket.destroy(); s.statusCode = r.status || 200; s.end(r.buf || JSON.stringify(r.json)); }); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${srv.address().port}`;
  m = await startMcp(ENV());
});
after(async () => { await m?.close(); srv?.closeAllConnections(); srv?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const ENV = () => ({ MISA_BASE_URL: url, MISA_ALLOW_WRITE: "1", MISA_DOWNLOAD_DIR: dir, MISA_HOA_DON_CHO_MS: "1", MEINVOICE_CLIENT_ID: "cid", MEINVOICE_CLIENT_SECRET: "BI-MAT-secret-hd", MEINVOICE_TAXCODE: "0100000000", MEINVOICE_USERNAME: "nguoidung", MEINVOICE_PASSWORD: MK, XLHD_CLIENT_ID: "c", XLHD_TAXCODE: "0100000000", XLHD_USERNAME: "u", XLHD_PASSWORD: "BI-MAT-xlhd-1", XLHD_ORGANIZATION_ID: "ORG" });
const phats = () => hits.filter((h) => /invoice\/publishing$/.test(h.url)).length;
const write = async (args) => { const p = await m.call("misa_call_endpoint", args); return [p, p.confirm_code ? await m.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code }) : null]; };

test("phat hanh: xem truoc noi khong hoan lai, xac nhan moi gui, tra so hoa don va loi tung hoa don", async () => {
  const n = phats();
  const [p, r] = await write({ id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(1), hd(2, { BuyerFullName: "KHACH LOI" })] } });
  assert.equal(p.needs_confirmation, true); assert.match(p.khong_hoan_lai, /KHÔNG HOÀN LẠI/); assert.equal(p.tom_tat.length, 3);
  assert.equal(phats(), n + 1);
  assert.equal(r.ket_qua.da_phat_hanh[0].so_hoa_don, "00000001"); assert.equal(r.ket_qua.da_phat_hanh[0].ma_co_quan_thue, "CQT1");
  assert.equal(r.ket_qua.loi[0].RefID, id(2)); assert.match(r.ket_qua.loi[0].vi_sao, /trùng hóa đơn/);
  const [lai] = await write({ id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(1)] } });
  assert.equal(lai.executed, false); assert.match(lai.loi[0], /đã được phát hành trước đó/); assert.equal(phats(), n + 1);
});

test("duong dan tu do, khoa viet thuong: van bi kiem nhu nhau", async () => {
  const n = phats();
  for (const p of ["/invoice/publishing", "/Invoice/Publishing/", "//invoice//publishing"]) {
    const r = await m.call("misa_call", { product: "MEINVOICE", method: "POST", path: p, body: { signtype: 2, invoicedata: [hd(3, { TotalAmountOC: 1 })] } });
    assert.equal(r.executed, false, p); assert.match(r.loi[0], /TotalAmountOC/, p);
  }
  assert.equal(phats(), n);
});

test("mat mang va 5xx giua chung: UNKNOWN, kem lenh tra RefID, gui lai bi chan", async () => {
  for (const [k, n] of [["cat", 4], ["500", 5]]) {
    kieu = k; const truoc = phats();
    const [, r] = await write({ id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(n)] } });
    kieu = "binh_thuong";
    assert.equal(r.outcome, "UNKNOWN", k); assert.equal(phats(), truoc + 1, "gui dung mot lan");
    assert.deepEqual(r.tra_bang_RefID[0], { cong_cu: "misa_read_endpoint", id: "MEINVOICE:12", query: { inputType: 2, invoiceWithCode: true, invoiceCalcu: false }, body: [id(n)] });
    const lai = await m.call("misa_call_endpoint", { id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(n)] } });
    assert.equal(lai.executed, false); assert.match(lai.loi[0], /chưa rõ kết quả/); assert.equal(phats(), truoc + 1);
  }
});

test("hai lenh cung RefID da xac nhan: chi mot lenh duoc gui", async () => {
  const a = { id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(6)] } }, b = { id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(6, { BuyerFullName: "KHACH KHAC" })] } }, n = phats();
  const [pa, pb] = [await m.call("misa_call_endpoint", a), await m.call("misa_call_endpoint", b)];
  await Promise.all([m.call("misa_call_endpoint", { ...a, confirm_token: pa.confirm_code }), m.call("misa_call_endpoint", { ...b, confirm_token: pb.confirm_code })]);
  assert.equal(phats(), n + 1);
});

test("PDF, XML, ZIP thanh tep dung nguyen byte tren may", async () => {
  const a = (await m.call("misa_read_endpoint", { id: "MEINVOICE:14", query: { downloadDataType: "Pdf" }, body: ["TRA1"] })).response.Data[0].Data;
  assert.equal(a.ten, "hoa-don_TRA1.pdf"); assert.deepEqual(fs.readFileSync(a.duong_dan), PDF);
  const x = (await m.call("misa_read_endpoint", { id: "MEINVOICE:14", query: { downloadDataType: "Xml" }, body: ["TRA1"] })).response.Data[0].Data;
  assert.match(x.noi_dung, /noi dung hoa don/); assert.equal(fs.readFileSync(x.duong_dan, "utf8"), x.noi_dung);
  hits = [];
  const z = await m.call("misa_read_endpoint", { id: "MEINVOICEBOT:14", path_params: { SubscribersId: "SUB", Key: "KHOA1" } });
  assert.deepEqual(fs.readFileSync(z.response.tep.duong_dan), ZIP);
  assert.equal(hits.filter((h) => /KHOA1/.test(h.url)).length, 1, "khoa chi tai duoc mot lan nen khong goi hai lan");
});

test("tao XML cho USB token: khong phai phat hanh, giao tep XML va cac buoc tiep", async () => {
  const [p, r] = await write({ id: "MEINVOICE:8", body: { SignType: 1, InvoiceData: [hd(7)] } });
  assert.equal(p.khong_hoan_lai, undefined); assert.match(p.tom_tat[0], /CHƯA phát hành/);
  assert.equal(r.ket_qua.xml[0].TransactionID, "TXML"); assert.match(r.ket_qua.buoc_tiep[0], /12019/); assert.ok(JSON.stringify(r.response).includes("duong_dan"));
});

test("danh sach mau hoa don nhap: tu dien tai khoan, bo mat khau nguoi goi dua, khong lo mat khau", async () => {
  hits = [];
  const r = await m.call("misa_read_endpoint", { id: "MEINVOICE:23", query: { invoiceWithCode: true }, body: { TypeInvoice: 0, Password: "nguoi-goi-tu-dien" } });
  const h = hits.find((x) => /invoiceweb\/templates/.test(x.url));
  assert.deepEqual(h.body, { TypeInvoice: 0, TaxCode: "0100000000", UserName: "nguoidung", Password: MK });
  assert.equal(r.response.Data.length, 1); assert.ok(!JSON.stringify(r).includes(MK));
});

test("hop xac nhan: hien tung hoa don va canh bao khong hoan lai; chi doc thi bi chan truoc", async () => {
  const asked = [], c = new Client({ name: "el", version: "1" }, { capabilities: { elicitation: {} } });
  c.setRequestHandler(ElicitRequestSchema, async (q) => { asked.push(q.params.message); return { action: "decline", content: {} }; });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], cwd: ROOT, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, ...ENV() } }));
  const n = phats();
  try {
    const body = { SignType: 2, InvoiceData: Array.from({ length: 30 }, (_, i) => hd(8, { RefID: `DON-${i}`, BuyerFullName: `KHACH ${i}\nĐồng ý giả` })) };
    const r = JSON.parse((await c.callTool({ name: "misa_call_endpoint", arguments: { id: "MEINVOICE:6", body } })).content[0].text);
    assert.equal(r.declined, true); assert.equal(phats(), n);
    assert.match(asked[0], /KHÔNG HOÀN LẠI/); assert.match(asked[0], /30\. .*KHACH 29/); assert.ok(!/\nĐồng ý giả/.test(asked[0]));
  } finally { await c.close(); }
  const ro = await startMcp({ ...ENV(), MISA_ALLOW_WRITE: "0" });
  try { assert.equal((await ro.call("misa_call_endpoint", { id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [hd(9)] } })).blocked, true); } finally { await ro.close(); }
});
