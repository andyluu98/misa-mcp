// Hoa don o che do may chu: quyen theo vai tro, gioi han kho, tep tai ve qua lien ket tam. Ngoai tuyen.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startAll, raw } from "./server-helpers.js";

const TODAY = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), KH = `1C${TODAY.slice(2, 4)}TYY`, REF = "11111111-1111-4111-8111-111111111111";
const PDF = Buffer.from("%PDF-1.4\n" + "x".repeat(3000));
const nhap = { RefID: REF, InvSeries: KH, InvDate: TODAY, PaymentMethod: "TM/CK", AccountObjectName: "KHACH THU", TotalSaleAmountOC: 10000, TotalVATAmountOC: 1000, TotalAmountOC: 11000, InvoiceDetails: [{ InventoryItemType: 0, Description: "Hang", UnitName: "Cai", Quantity: 1, UnitPrice: 10000, AmountOC: 10000, VATRate: 10, VATAmountOC: 1000 }] };
const phat = { SignType: 2, InvoiceData: [{ RefID: REF, InvSeries: KH, InvDate: TODAY, PaymentMethodName: "TM/CK", BuyerFullName: "KHACH THU", TotalSaleAmountOC: 10000, TotalAmountWithoutVATOC: 10000, TotalVATAmountOC: 1000, TotalAmountOC: 11000, OriginalInvoiceDetail: [{ ItemType: 1, ItemName: "Hang", UnitName: "Cai", Quantity: 1, UnitPrice: 10000, AmountOC: 10000, VATRateName: "10%", VATAmountOC: 1000 }] }] };
let s; const conns = {};
before(async () => {
  s = await startAll({ env: { MISA_HOA_DON_CHO_MS: "1" } });
  s.stub.reply = (u) => {
    if (/templates/.test(u)) return { Success: true, Data: [{ IPTemplateID: "MAU-1", InvSeries: KH }] };
    if (/get-certificates/.test(u)) return { Success: true, Data: [{ CertificateSN: "x" }] };
    if (/\/invoice\/publishing$/.test(u)) return { Success: true, PublishInvoiceResult: JSON.stringify([{ RefID: REF, InvNo: "00000001", TransactionID: "TRA1" }]) };
    if (/Download/.test(u)) return { Success: true, Data: [{ TransactionID: "TRA1", Data: PDF.toString("base64") }] };
    if (/insert/.test(u)) return { Success: true, Data: [{ RefID: REF }] };
    if (/meinvoice/.test(u)) return { Success: true, Data: [] };
  };
  for (const r of ["giam-doc", "ke-toan-truong", "ke-toan-vien", "thu-kho", "kinh-doanh"]) { const u = s.add(r); conns[r] = Object.assign(await s.connect(u.code), { user: u.id }); }
});
after(async () => { for (const c of Object.values(conns)) await c.close(); await s.close(); });
const sent = (re) => s.stub.hits.filter((h) => re.test(h.url)).length;

test("quyen: ai lap nhap, phat hanh, gui email, xoa nhap, xem hoa don dau vao", async () => {
  const VIEC = {
    lap_nhap: [{ id: "MEINVOICE:25", body: [nhap] }, ["ke-toan-truong", "ke-toan-vien"]], phat_hanh: [{ id: "MEINVOICE:6", body: phat }, ["ke-toan-truong"]],
    gui_email: [{ id: "MEINVOICE:11", body: { SendEmailDatas: [] } }, ["ke-toan-truong"]], phat_hanh_xml: [{ id: "MEINVOICE:10", body: { SignType: 1, PublishInvoiceData: [] } }, ["ke-toan-truong"]], bien_lai: [{ id: "MEINVOICE:19", body: phat }, ["ke-toan-truong"]],
    xoa_nhap: [{ id: "MEINVOICE:31", query: { refid: REF } }, ["ke-toan-truong"]], xem: [{ id: "MEINVOICE:14", body: ["TRA1"] }, ["giam-doc", "ke-toan-truong", "ke-toan-vien"]],
  };
  for (const [viec, [args, duoc]] of Object.entries(VIEC)) for (const [r, c] of Object.entries(conns)) {
    const out = await c.call("misa_call_endpoint", args);
    assert.equal(!out.denied, duoc.includes(r), `${viec} ${r}: ${JSON.stringify(out).slice(0, 200)}`);
  }
  assert.equal(sent(/insert|publishing|sendemail|delete/), 0, "chua ai xac nhan thi chua gui gi");
});

test("nguoi bi gioi han theo kho: khong lap, phat hanh, xoa, tai duoc hoa don; duong dan tu do cung khong", async () => {
  const u = s.add("ke-toan-truong", "gioi han");
  s.store.setLimit(u.id, { san_pham: "AMISKT", kho: [{ id: "k1", ma: "K1", ten: "Kho 1" }] }, undefined);
  const c = await s.connect(u.code);
  try {
    for (const a of [{ id: "MEINVOICE:25", body: [nhap] }, { id: "MEINVOICE:6", body: phat }, { id: "MEINVOICE:31", query: { refid: REF } }, { id: "MEINVOICE:14", body: ["TRA1"] }, { id: "MEINVOICE:11", body: {} }]) assert.equal((await c.call("misa_call_endpoint", a)).denied, true, a.id);
    for (const p of ["/invoice/publishing", "/invoiceweb/insert"]) assert.equal((await c.call("misa_call", { product: "MEINVOICE", method: "POST", path: p, body: phat })).denied, true, p);
  } finally { await c.close(); }
});

test("nhap roi phat hanh; nhat ky ghi so hoa don", async () => {
  const c = conns["ke-toan-truong"], a = { id: "MEINVOICE:6", body: phat }, p = await c.call("misa_call_endpoint", a);
  assert.match(p.khong_hoan_lai, /KHÔNG HOÀN LẠI/);
  assert.equal((await conns["ke-toan-vien"].call("misa_call_endpoint", { ...a, confirm_token: p.confirm_code })).denied, true);
  const r = await c.call("misa_call_endpoint", { ...a, confirm_token: p.confirm_code });
  assert.equal(r.ket_qua.da_phat_hanh[0].so_hoa_don, "00000001");
  assert.ok(s.logs().some((l) => /00000001 TRA1/.test(JSON.stringify(l.hoa_don ?? ""))));
});

test("tep: lien ket tam, dung byte, khong ghi ra dia, chet khi khoa nguoi dung hoac het han", async () => {
  const u = s.add("ke-toan-vien", "tai tep"), c = await s.connect(u.code);
  try {
    const f = (await c.call("misa_read_endpoint", { id: "MEINVOICE:14", body: ["TRA1"] })).response.Data[0].Data;
    assert.equal(f.duong_dan, undefined); assert.ok(f.lien_ket.startsWith(`${s.url}/tep/`));
    const g = await fetch(f.lien_ket);
    assert.equal(g.status, 200); assert.match(g.headers.get("content-disposition"), /attachment; filename="hoa-don_TRA1\.pdf"/); assert.equal(g.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await g.arrayBuffer()), PDF);
    const all = fs.readdirSync(s.dir, { recursive: true }).map(String);
    assert.ok(!all.some((x) => /\.pdf$|TRA1/.test(x)), "khong co tep nao tren dia may chu");
    assert.ok(!all.some((x) => { const p = path.join(s.dir, x); return fs.statSync(p).isFile() && fs.readFileSync(p, "utf8").includes(f.lien_ket.split("/").pop()); }), "nhat ky khong ghi ma lien ket");
    assert.equal((await raw(`${s.url}/tep/${"A".repeat(43)}`)).status, 404);
    s.store.setLocked(u.id, true);
    assert.equal((await fetch(f.lien_ket)).status, 404);
    s.store.setLocked(u.id, false);
    s.files.sweep(Date.now() + 16 * 60e3);
    assert.equal((await fetch(f.lien_ket)).status, 404);
  } finally { await c.close(); }
});

test("kho tep: day thi bo tep cu cua chinh nguoi do, khong dung tep nguoi khac", async () => {
  const { FileStore } = await import("../src/invoice-files.js"), k = new FileStore(new URL(s.url)), b = Buffer.alloc(15e6);
  k.put("b", "x", "pdf", b);
  for (let i = 0; i < 4; i++) k.put("a", "x", "pdf", b);
  assert.equal(k.total("a"), 30e6); assert.equal(k.total("b"), 15e6);
  assert.throws(() => k.put("a", "x", "pdf", Buffer.alloc(41e6)), /quá lớn/);
});
