// Phan quyen qua may chu that: nhieu nguoi, moi nguoi mot vai tro, MISA gia lap dem tung yeu cau gui di.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { startAll, BRANCH } from "./server-helpers.js";
const sha256 = (t) => crypto.createHash("sha256").update(t).digest("hex");

let S, kho, ktv, ktt, gd, kd;
before(async () => {
  S = await startAll();
  [kho, ktv, ktt, gd, kd] = await Promise.all(["thu-kho", "ke-toan-vien", "ke-toan-truong", "giam-doc", "kinh-doanh"].map(async (r) => { const u = S.add(r); return { ...u, ...(await S.connect(u.code)) }; }));
});
after(async () => { for (const c of [kho, ktv, ktt, gd, kd]) await c?.close(); await S?.close(); });
const quiet = async (fn) => { const n = S.stub.hits.length; const r = await fn(); assert.equal(S.stub.hits.length, n, "khong duoc co yeu cau nao toi MISA"); return r; };
const phieu = (t, extra = {}) => ({ org_company_code: undefined, voucher: [{ voucher_type: t, refno: "PX-01", branch_id: BRANCH, detail: [], ...extra }] });

test("thu kho xem cong no: bi chan, khong co yeu cau toi MISA, co nhat ky", async () => {
  for (const [name, args] of [
    ["misa_call_endpoint", { id: "AMISKT:46", body: { data_type: 0, skip: 0, take: 1 } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/get_list_acc_obj_debt", body: { data_type: 0 } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/AMISKT/v1//Get_List_Acc_Obj_Debt/", body: { data_type: 0 } }],
    ["misa_call", { product: "AMISCRM", method: "POST", path: "/amiskt/v1/get_list_acc_obj_debt", body: { data_type: 0 } }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{x}", path_params: { x: "get_list_acc_obj_debt" }, body: { data_type: 0 } }],
    ["misa_call", { product: "AMISKT", method: "GET", path: "/amiskt/v1/get_list_acc_obj_debt" }],
    ["amiskt_get_dictionary", { data_type: 1 }],
    ["amiskt_callback_results", { from_date: "2026-12-01", to_date: "2026-12-30" }],
    ["misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{x}", path_params: { x: "token" }, body: {} }],
    ["misa_describe_endpoint", { id: "AMISKT:46" }],
    ["esign_login", {}], ["esign_verify_otp", { code: "1" }], ["meinvoice_verify_2fa", { code: "1" }], ["wesign_login_url", {}], ["wesign_set_sid", { sid: "x" }],
  ]) {
    const r = await quiet(() => kho.call(name, args));
    assert.equal(r.denied, true, `${name} ${JSON.stringify(args)} => ${JSON.stringify(r)}`);
  }
  const l = S.logs().filter((x) => x.nguoi === kho.id && x.ket_qua === "bi_chan");
  assert.ok(l.length >= 15);
  assert.ok(l.some((x) => x.api === "AMISKT:46" && /công nợ/i.test(x.ly_do)));
});
test("API la khong co trong danh muc: bi chan voi moi vai tro, ke ca giam doc", async () => {
  for (const c of [gd, ktt]) for (const method of ["GET", "POST"]) {
    const r = await quiet(() => c.call("misa_call", { product: "AMISKT", method, path: "/amiskt/v2/export_all", body: method === "GET" ? undefined : {} }));
    assert.equal(r.denied, true);
  }
});
test("tham so duong dan khong bien API nay thanh API khac", async () => {
  // InvoiceId = "InvoicePayment": duong dan that trung API ghi thanh toan
  const r = await quiet(() => gd.call("misa_call", { product: "MEINVOICEBOT", method: "POST", path: "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices/{InvoiceId}", path_params: { SubscribersId: "s", OrganizationId: "o", InvoiceId: "InvoicePayment" }, body: {} }));
  assert.equal(r.denied, true);
});
test("ai duoc xem thi xem duoc; danh sach API loc theo vai tro", async () => {
  assert.equal((await kho.call("amiskt_get_dictionary", { data_type: 3 })).http_status, 200);
  assert.equal((await ktv.call("misa_call_endpoint", { id: "AMISKT:46", body: { data_type: 0 } })).http_status, 200);
  assert.equal((await kd.call("misa_call_endpoint", { id: "AMISKT:44", body: { skip: 0, take: 1 } })).http_status, 200);
  assert.equal((await kd.call("misa_call_endpoint", { id: "AMISCRM:14" })).denied, undefined); // qua duoc lop quyen (MISA gia lap khong cap token CRM)
  assert.equal((await quiet(() => kho.call("misa_call_endpoint", { id: "AMISCRM:14" }))).denied, true);
  const all = async (c) => (await c.call("misa_list_endpoints", { limit: 200 })).endpoints.map((e) => e.id);
  const k = await all(kho);
  assert.ok(k.includes("AMISKT:44") && k.includes("AMISKT:39") && !k.includes("AMISKT:46") && !k.includes("AMISKT:22"));
  assert.ok((await all(gd)).length > k.length);
  const st = await kho.call("misa_status");
  assert.equal(st.nguoi_dung.vai_tro, "Thủ kho");
});
test("giam doc khong ghi duoc gi", async () => {
  for (const args of [{ id: "AMISKT:39", body: phieu(8) }, { id: "AMISCRM:17", body: {} }, { id: "MEINVOICE:6", body: {} }]) assert.equal((await quiet(() => gd.call("misa_call_endpoint", args))).denied, true);
});
test("ke toan vien khong phat hanh hoa don, khong xoa", async () => {
  assert.equal((await quiet(() => ktv.call("misa_call_endpoint", { id: "MEINVOICE:6", body: {} }))).denied, true);
  assert.equal((await quiet(() => ktv.call("misa_call_endpoint", { id: "MEINVOICE:31", body: {} }))).denied, true);
  assert.equal((await quiet(() => ktv.call("misa_call_endpoint", { id: "AMISKT:43", body: { voucher: [{ voucher_type: 13, org_refid: "x" }] } }))).denied, true);
});
test("thu kho lap phieu xuat: xem truoc roi xac nhan; ma xac nhan khong chuyen cho nguoi khac dung", async () => {
  const args = { id: "AMISKT:39", body: phieu(8) };
  const p = await quiet(() => kho.call("misa_call_endpoint", args));
  assert.equal(p.needs_confirmation, true);
  const steal = await quiet(() => ktt.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code }));
  assert.equal(steal.needs_confirmation, true);
  assert.match(steal.reason, /KHÁC/);
  const ok = await kho.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code });
  assert.equal(ok.http_status, 200, JSON.stringify(ok));
  const l = S.logs().filter((x) => x.nguoi === kho.id);
  assert.ok(l.some((x) => x.su_kien === "gui_lenh_ghi" && x.noi_dung.ban_ghi[0].refno === "PX-01"));
  assert.ok(l.some((x) => x.su_kien === "ket_qua" && x.http === 200));
});
test("doi vai tro giua phien: co hieu luc o lenh ke tiep; doi trong luc cho xac nhan thi lenh khong gui", async () => {
  const u = S.add("thu-kho", "Doi vai tro");
  const c = await S.connect(u.code, { elicit: async () => { S.store.setRole(u.id, "giam-doc"); return { action: "accept", content: {} }; } });
  const r = await quiet(() => c.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(7) }));
  assert.equal(r.denied, true, JSON.stringify(r));
  await c.close();
});
test("hop hoi xac nhan chay duoc qua HTTP: dong y thi gui, tu choi thi khong", async () => {
  const u = S.add("thu-kho", "Hoi xac nhan");
  let ans = "accept", asked = 0;
  const c = await S.connect(u.code, { elicit: async (q) => { asked++; assert.match(q.params.message, /Đồng ý ghi/); return { action: ans, ...(ans === "accept" ? { content: {} } : {}) }; } });
  assert.equal((await c.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(7, { refno: "PN-1" }) })).http_status, 200);
  ans = "decline";
  const r = await quiet(() => c.call("misa_call_endpoint", { id: "AMISKT:40", body: phieu(7, { refno: "PN-2" }) }));
  assert.equal(r.declined, true);
  assert.equal(asked, 2);
  await c.close();
});
test("khong ghi duoc nhat ky thi khong gui lenh ghi", async () => {
  const args = { id: "AMISKT:39", body: phieu(8, { refno: "PX-LOI" }) };
  const p = await kho.call("misa_call_endpoint", args);
  const dir = S.audit.dir;
  S.audit.dir = "\0khong-hop-le";
  try {
    const n = S.misaCalls().length;
    const r = await kho.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code });
    assert.ok(r.error);
    assert.equal(S.misaCalls().length, n);
  } finally { S.audit.dir = dir; }
});
test("nhat ky khong bi lam hong hay giau noi dung: chuoi gay nhieu, duong dan qua tham so, truong rac", async () => {
  const l0 = S.logs().length; // doc duoc = moi dong la JSON hop le
  await kho.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/{x}", path_params: { x: "save" }, body: phieu(8, { refno: '"token":123456 \n{"nguoi":"nv999"}', a1: 1, a2: 2, a3: 3, id: 4, code: 5, a6: 6, a7: 7, total_amount: 777 }) });
  await gd.call("misa_call", { product: "AMISKT", method: "POST", path: "/token:123456", body: {} });
  await ktt.call("misa_call_endpoint", { id: "MEINVOICE:31", query: { refid: "HD-123" } });
  const l = S.logs().slice(l0);
  const w = l.find((x) => x.nguoi === kho.id);
  assert.equal(w.lenh, "POST /amiskt/v1/save");
  assert.equal(w.noi_dung.ban_ghi[0].total_amount, 777);
  assert.ok(w.noi_dung.ban_ghi[0].refno);
  assert.match(w.noi_dung.ma_bam, /^[0-9a-f]{64}$/);
  assert.ok(l.some((x) => x.tham_so?.refid === "HD-123"));
  assert.ok(!l.some((x) => x.nguoi === "nv999"));
  await ktt.call("misa_call_endpoint", { id: "MEINVOICE:6", body: { SignType: 2, InvoiceData: [{ RefID: "HD-9", TotalAmount: 5000 }] } });
  assert.deepEqual(S.logs().at(-1).noi_dung.ban_ghi, [{ RefID: "HD-9", TotalAmount: 5000 }]);
  const rac = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a${i}`, 1]));
  assert.equal((await quiet(() => ktt.call("misa_call_endpoint", { id: "MEINVOICE:31", query: { ...rac, refid: "HD-1" } }))).denied, true);
  // Ma bam trong nhat ky trung noi dung that da gui (sau khi tu dien ma cong ty)
  const args = { id: "AMISKT:39", body: phieu(8, { refno: "PX-BAM" }) };
  const p = await kho.call("misa_call_endpoint", args);
  await kho.call("misa_call_endpoint", { ...args, confirm_token: p.confirm_code });
  const sent = S.stub.hits.filter((h) => h.body.includes("PX-BAM")).at(-1).body;
  assert.equal(S.logs().filter((x) => x.su_kien === "gui_lenh_ghi").at(-1).noi_dung.ma_bam, sha256(sent));
});
test("header la, tham so tren duong dan bi chan", async () => {
  for (const extra of [{ headers: { "X-Original-URL": "/amiskt/v1/get_list_acc_obj_debt" } }, { headers: { "X-Rewrite-Url": "/x" } }, { query: { data_type: 1 } }]) {
    assert.equal((await quiet(() => kho.call("misa_call_endpoint", { id: "AMISKT:14", body: { data_type: 3 }, ...extra }))).denied, true, JSON.stringify(extra));
  }
});
test("mot nguoi xem truoc nhieu khong day ma xac nhan cua nguoi khac", async () => {
  const a = { id: "AMISKT:39", body: phieu(8, { refno: "PX-GIU" }) };
  const p = await kho.call("misa_call_endpoint", a);
  for (let k = 0; k < 12; k++) await Promise.all(Array.from({ length: 25 }, (_, i) => ktt.call("misa_call_endpoint", { id: "AMISKT:39", body: phieu(8, { refno: `N${k}-${i}` }) })));
  assert.equal((await kho.call("misa_call_endpoint", { ...a, confirm_token: p.confirm_code })).http_status, 200);
});
test("noi dung lon day dau gach cheo khong lam dung may chu", async () => {
  const t = Date.now();
  await kho.call("misa_call_endpoint", { id: "AMISKT:39", body: phieu(8, { description: "\\".repeat(200000) }) });
  assert.ok(Date.now() - t < 2500, `${Date.now() - t} ms`);
});
test("ket qua va nhat ky khong lo ma MISA, ma ca nhan", async () => {
  const t = JSON.stringify([await gd.call("misa_status"), await gd.call("misa_call_endpoint", { id: "AMISKT:48", body: { branch_id: BRANCH } }), S.logs()]);
  for (const s of ["BI-MAT", kho.code, gd.code, "stub-token-value"]) assert.ok(!t.includes(s), s);
});
