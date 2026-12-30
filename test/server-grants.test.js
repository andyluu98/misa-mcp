// Quyen them, khoa giua luc gui, trang thai phat hanh, tu dien ma cong ty: qua may chu that voi MISA gia lap.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll, BRANCH } from "./server-helpers.js";

let S;
before(async () => { S = await startAll(); });
after(async () => { await S?.close(); });
const join = async (vai_tro, opt) => { const u = S.add(vai_tro); return { ...u, ...(await S.connect(u.code, opt)) }; };
const phieu = (t, extra = {}) => ({ voucher: [{ voucher_type: t, refno: "PX-01", branch_id: BRANCH, detail: [], ...extra }] });
const soon = (ms = 86400e3) => new Date(Date.now() + ms).toISOString();

test("quyen them co hieu luc ngay giua phien va chi cho nguoi do; nhat ky ghi quyen them da dung; het han thi chan", async () => {
  const a = await join("thu-kho"), b = await join("thu-kho");
  const no = { id: "AMISKT:46", body: { data_type: 0 } };
  assert.equal((await a.call("misa_read_endpoint", no)).denied, true);
  S.store.grant(a.id, { hanh_dong: "xem", nghiep_vu: "cong_no", het_han: soon() });
  assert.equal((await a.call("misa_read_endpoint", no)).http_status, 200);
  assert.equal((await b.call("misa_read_endpoint", no)).denied, true);
  assert.deepEqual(S.logs().filter((x) => x.nguoi === a.id).at(-1).quyen_them, ["xem cong_no"]);
  S.store.edit(a.id, (u) => { u.quyen_them[0].het_han = soon(-1000); });
  assert.equal((await a.call("misa_read_endpoint", no)).denied, true);
  await a.close(); await b.close();
});
test("quyen them het han trong luc cho xac nhan: lenh khong gui", async () => {
  const c = await join("thu-kho", { elicit: async () => { S.store.revoke(c.id, "ghi", "ct_khac"); return { action: "accept", content: {} }; } });
  S.store.grant(c.id, { hanh_dong: "ghi", nghiep_vu: "ct_khac", het_han: soon() });
  const n = S.misaCalls().length;
  assert.equal((await c.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(6) })).denied, true);
  assert.equal(S.misaCalls().filter((h) => /\/save$/.test(h.url)).length, 0); assert.ok(S.misaCalls().length >= n);
  await c.close();
});
test("khoa dung luc MISA dang xu ly lenh ghi: khong bao la chua thuc hien", async () => {
  const c = await join("thu-kho");
  const args = { id: "AMISKT:39", body: phieu(8) };
  const p = await c.call("misa_call_endpoint", args);
  const push = S.stub.hits.push;
  S.stub.hits.push = function (h) { if (/\/save$/.test(h.url)) S.store.setLocked(c.id, true); return push.call(this, h); };
  try {
    const r = await c.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code });
    assert.equal(r.denied, undefined, JSON.stringify(r)); assert.equal(r.http_status, 200);
  } finally { S.stub.hits.push = push; }
  assert.equal(S.logs().filter((x) => x.nguoi === c.id && x.su_kien === "ket_qua").at(-1).http, 200);
  await c.close().catch(() => {});
});
test("chung tu ban hang mang trang thai phat hanh, huy hoa don: chi nguoi duoc phat hanh moi gui duoc", async () => {
  const ktv = await join("ke-toan-vien"), ktt = await join("ke-toan-truong");
  const bad = [[13, { publish_status: 3 }], [13, { Publish_Status: "1" }], [13, { sa_invoice: { publish_taxcode: "M1" } }], [11, { einvoice_status: [{ send_publish_tax_status: 1 }] }], [11, { einvoice_status: { is_invoice_cancel: true } }]];
  for (const [t, x] of bad) assert.equal((await ktv.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(t, x) })).denied, true, JSON.stringify(x));
  assert.equal((await ktv.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(13, { publish_status: 0, publish_taxcode: "" }) })).denied, undefined);
  assert.equal((await ktt.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(13, { publish_status: 3 }) })).needs_confirmation, true);
  await ktv.close(); await ktt.close();
});
test("ma cong ty, ma so thue tu dien; ma so thue cua phap nhan khac bi chan", async () => {
  const k = await join("ke-toan-vien");
  await k.call("misa_read_endpoint", { id: "AMISKT:44", body: { skip: 0, take: 1 } });
  assert.equal(JSON.parse(S.stub.hits.at(-1).body).org_company_code, "misa-mcp");
  await k.call("misa_read_endpoint", { id: "AMISKT:48" });
  assert.equal(JSON.parse(S.stub.hits.at(-1).body).org_company_code, undefined); // API khong yeu cau thi khong them
  // Hoa don rong bi chan truoc khi xem truoc (meinvoice-check.js), nen dung mot hoa don nhap hop le.
  const ngay = new Date().toISOString().slice(0, 10), kh = `1C${ngay.slice(2, 4)}TYY`, reply = S.stub.reply;
  S.stub.reply = (u, ...a) => (/invoiceweb\/templates/.test(u) ? { Success: true, Data: [{ IPTemplateID: "M1", InvSeries: kh }] } : /getlist/.test(u) ? { Success: true, Data: [] } : reply?.(u, ...a));
  const hoaDon = { RefID: "11111111-1111-4111-8111-111111111111", InvSeries: kh, InvDate: ngay, PaymentMethod: "TM/CK", AccountObjectName: "A", TotalSaleAmountOC: 1000, TotalVATAmountOC: 0, TotalAmountOC: 1000, InvoiceDetails: [{ InventoryItemType: 0, Description: "Hang", UnitName: "Cai", Quantity: 1, UnitPrice: 1000, AmountOC: 1000, VATRate: 0, VATAmountOC: 0 }] };
  const r = await k.call("misa_call_endpoint", { id: "MEINVOICE:25", query: { invoiceWithCode: true }, body: [hoaDon] });
  S.stub.reply = reply;
  assert.equal(r.preview?.headers?.TaxCode ?? r.preview?.headers?.taxcode, "0100000000", JSON.stringify(r).slice(0, 300));
  assert.equal((await k.call("misa_call_endpoint", { id: "MEINVOICE:25", body: [{}], headers: { TaxCode: "0999999999" } })).denied, true);
  await k.close();
});
test("Xu ly hoa don: khong dien tay don vi khac; vai tro an gia khong tai duoc tep hoa don", async () => {
  const k = await join("ke-toan-vien"), n = S.stub.hits.length;
  for (const a of [
    ["misa_read_endpoint", { id: "MEINVOICEBOT:6", path_params: { SubscribersId: "S", OrganizationId: "O" } }],
    ["misa_read_endpoint", { id: "MEINVOICEBOT:6", path_params: { OrganizationId: "O" } }],
    ["misa_read_endpoint", { id: "MEINVOICEBOT:3", path_params: { CompanyTaxCode: "0999999999" } }],
    ["misa_read_endpoint", { id: "MEINVOICEBOT:9", path_params: { subscribersID: "S", organizationsID: "O", invoiceID: "1" } }],
    ["misa_call", { product: "MEINVOICEBOT", method: "GET", path: "/meinvoicebot/v1/S/O/supplier" }],
    ["misa_call", { product: "MEINVOICEBOT", method: "GET", path: "/meinvoicebot/v1/{SubscribersId}/O/supplier" }],
    ["misa_call_endpoint", { id: "MEINVOICEBOT:12", path_params: { SubscribersId: "S", OrganizationId: "O" }, body: {} }],
  ]) assert.equal((await k.call(...a)).denied, true, JSON.stringify(a));
  assert.equal((await k.call("misa_read_endpoint", { id: "MEINVOICEBOT:6" })).denied, undefined);
  const t = await join("thu-kho");
  S.store.grant(t.id, { hanh_dong: "xem", nghiep_vu: "hoa_don_dau_vao", het_han: soon() });
  assert.equal((await t.call("misa_read_endpoint", { id: "MEINVOICEBOT:14", path_params: { Key: "K" } })).denied, true);
  assert.equal((await t.call("misa_read_endpoint", { id: "MEINVOICEBOT:6" })).denied, undefined);
  assert.ok(S.stub.hits.length >= n); await k.close(); await t.close();
});
test("moi nguoi toi da 5 hop xac nhan dang cho; tra loi xong thi gui tiep duoc; nguoi khac khong anh huong", async () => {
  let free; const gate = new Promise((ok) => { free = ok; });
  const a = await join("thu-kho", { elicit: async () => { await gate; return { action: "decline" }; } });
  const b = await join("thu-kho", { elicit: async () => ({ action: "decline" }) });
  const send = (c, i) => c.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(7, { refno: `W-${c.id}-${i}` }) });
  const first = Array.from({ length: 5 }, (_, i) => send(a, i));
  await new Promise((ok) => setTimeout(ok, 300));
  assert.match((await send(a, 9)).error, /chờ người dùng xác nhận/);
  assert.equal((await send(b, 1)).declined, true);
  free(); for (const r of await Promise.all(first)) assert.equal(r.declined, true);
  assert.equal((await send(a, 10)).declined, true);
  await a.close(); await b.close();
});
test("cong cu doc rieng khong goi duoc API ghi; cong cu co nhan doc, ghi", async () => {
  const k = await join("ke-toan-truong");
  assert.match((await k.call("misa_read_endpoint", { id: "AMISKT:40", body: phieu(8) })).error, /API ghi/);
  const t = Object.fromEntries((await k.client.listTools()).tools.map((x) => [x.name, x.annotations]));
  assert.equal(t.misa_read_endpoint.readOnlyHint, true); assert.equal(t.misa_status.readOnlyHint, true);
  for (const n of ["misa_call", "misa_call_endpoint", "esign_login"]) { assert.equal(t[n].readOnlyHint, false, n); assert.equal(t[n].destructiveHint, true, n); }
  await k.close();
});
test("luong nhan vien chi hien voi vai tro xem tat ca", async () => {
  const { hideSalary } = await import("../src/permissions.js"); // sau startAll: nap truoc se tro vao MISA that
  const v = { Data: [{ name: "A", agreement_salary: 1, x: '{"insurance_salary":2,"b":3}' }] };
  assert.deepEqual(hideSalary(v), { Data: [{ name: "A", x: { b: 3 } }] });
});
test("/healthz bao hong khi tep vai tro hong", async () => {
  assert.equal((await fetch(`${S.url}/healthz`)).status, 200);
  fs.writeFileSync(S.store.rolesFile, "{hong");
  assert.equal((await fetch(`${S.url}/healthz`)).status, 503);
});
