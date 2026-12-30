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
  const r = await k.call("misa_call_endpoint", { id: "MEINVOICE:25", query: { invoiceWithCode: true }, body: [{}] });
  assert.equal(r.preview?.headers?.TaxCode ?? r.preview?.headers?.taxcode, "0100000000", JSON.stringify(r).slice(0, 300));
  assert.equal((await k.call("misa_call_endpoint", { id: "MEINVOICE:25", body: [{}], headers: { TaxCode: "0999999999" } })).denied, true);
  await k.close();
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
