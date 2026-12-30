// Nguoi bi gioi han theo kho chi xoa duoc de nghi do chinh minh gui (AMISKT:43), qua may chu that voi MISA gia lap.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { startAll } from "./server-helpers.js";
import { reply, A, B, CN1, SECRET } from "./limits-fixture.js";

let S, ans = { Success: true };
before(async () => { S = await startAll(); S.stub.reply = (u, b) => (/\/delete$/.test(u) ? ans : reply(u, b)); });
after(async () => { await S?.close(); });
const gh = (x) => ({ san_pham: "AMISKT", kho: [A, B], ...x });
const join = async (vai_tro, x) => { const u = S.add(vai_tro); if (x) S.store.setLimit(u.id, x); return { ...u, ...(await S.connect(u.code)) }; };
const twice = async (c, id, body) => { const p = await c.call("misa_call_endpoint", { id, body }); return p.needs_confirmation ? { p, r: await c.call("misa_call_endpoint", { id, body, confirm_token: p.confirm_code }) } : { r: p }; };
const nhap = (n) => ({ voucher: [{ voucher_type: 7, refno: n, detail: [{ inventory_item_code: "VT1", quantity: 1, unit_name: "Kg", stock_code: A.ma }] }] });
const xoa = (org_refid, voucher_type = 7, x) => ({ voucher: [{ voucher_type, org_refid, ...x }] });
const dels = () => S.stub.hits.filter((h) => /\/delete$/.test(h.url));

test("nguoi bi gioi han: xoa duoc cai minh gui; cua nguoi khac, sai loai, ma la, them truong thi chan va khong goi MISA", async () => {
  const c = await join("ke-toan-truong", gh()), d = await join("ke-toan-truong", gh({ chi_nhanh: [CN1] }));
  const mine = (await twice(c, "AMISKT:40", nhap("1"))).r.org_refid[0], other = (await twice(d, "AMISKT:40", nhap("2"))).r.org_refid[0];
  const n = S.stub.hits.length;
  for (const body of [xoa(other), xoa(mine, 8), xoa("66666666-6666-4666-8666-666666666666"), xoa(mine, 7, { stock_code: A.ma }), { voucher: [xoa(mine).voucher[0], xoa(other).voucher[0]] }, { voucher: [] }, {}, { ...xoa(mine), Voucher: [] }, xoa([mine])]) {
    const r = await c.call("misa_call_endpoint", { id: "AMISKT:43", body });
    assert.equal(r.denied, true, JSON.stringify([body, r]));
  }
  assert.equal(S.stub.hits.length, n);
  ans = { Success: true, Data: { x: SECRET } };
  const { p, r } = await twice(c, "AMISKT:43", xoa(mine.toUpperCase()));
  assert.match(p.guard_notes[0], /XÓA 1 đề nghị/); assert.equal(r.verification.da_xoa, "misa_da_nhan_lenh", JSON.stringify(r)); assert.ok(!JSON.stringify(r).includes(SECRET));
  assert.equal(dels().length, 1); assert.deepEqual(JSON.parse(dels()[0].body).voucher, xoa(mine.toUpperCase()).voucher);
  ans = { Success: false, ErrorCode: "VoucherNotFound" };
  assert.match((await twice(c, "AMISKT:43", xoa(mine))).r.verification.note, /Không tìm thấy đề nghị/);
  await c.close(); await d.close();
});
test("vai tro khong co quyen xoa thi khong xoa duoc, ke ca cai minh gui; nguoi khong bi gioi han xoa theo quyen vai tro", async () => {
  const k = await join("thu-kho", gh()), id = (await twice(k, "AMISKT:40", nhap("3"))).r.org_refid[0], n = dels().length;
  assert.match((await twice(k, "AMISKT:43", xoa(id))).r.error, /không có quyền xóa/); assert.ok(!(await k.call("misa_list_endpoints", { limit: 200 })).endpoints.some((e) => e.id === "AMISKT:43"));
  assert.equal(dels().length, n);
  ans = { Success: true };
  const t = await join("ke-toan-truong"); assert.equal((await twice(t, "AMISKT:43", xoa(id))).r.verification.da_xoa, "misa_da_nhan_lenh");
  assert.match((await twice(t, "AMISKT:43", xoa("PN001"))).r.error, /không phải số chứng từ/);
  await k.close(); await t.close();
});
test("mo ta API chung tu tra kem huong dan va mau toi thieu", async () => {
  const t = await join("ke-toan-truong"), r = await t.call("misa_describe_endpoint", { id: "AMISKT:22" });
  assert.match(r.huong_dan.dinh_khoan, /Có 111x/); assert.match(r.body_example, /<UUID mới>/); assert.equal(r.kind, "ghi");
  await t.close();
});
