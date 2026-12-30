// Loi im lang cua 19 loai chung tu va danh muc (amiskt-rules.js), body mau trong huong dan (amiskt-guide.js), lenh xoa de nghi (amiskt-delete.js). Khong goi MISA that.
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const BR = process.env.AMISKT_BRANCH_ID = process.env.ASP_BRANCH_ID = "11111111-1111-4111-8111-111111111111";
const { prepareBody, voucherReceipt } = await import("../src/amiskt-guard.js");
const { validateAmisktWrite } = await import("../src/amiskt-validate.js");
const { voucherGuide, voucherExample } = await import("../src/amiskt-guide.js");
const { TYPES, PURPOSES } = await import("../src/amiskt-rules.js");
const { checkDelete, deleteReceipt } = await import("../src/amiskt-delete.js");

const SAVE = "/amiskt/v1/save", DICT = "/amiskt/v1/save_dictionary", U = "33333333-3333-4333-8333-33333333333";
const items = [["SP", 0], ["DV", 2]].map(([k, t]) => ({ inventory_item_id: `id-${k}`, inventory_item_code: k, inventory_item_name: `Tên ${k}`, inventory_item_type: t, unit_id: `${U}1`, unit_name: "Cái", unit_list: JSON.stringify([{ unit_id: `${U}2`, unit_name: "Thùng", exchange_rate_operator: "*", convert_rate: 12 }]) }));
const DATA = {
  1: [["KH1", { is_customer: true }], ["NCC1", { is_vendor: true }], ["CU", { is_customer: true, is_vendor: true, inactive: true }]].map(([k, x]) => ({ account_object_id: `dt-${k}`, account_object_code: k, account_object_name: `Tên ${k}`, ...x })),
  2: items,
  3: [["K1", BR], ["K2", "khac"]].map(([k, b]) => ({ stock_id: `kho-${k}`, stock_code: k, stock_name: `Kho ${k}`, branch_id: b })),
  5: ["111", "1111", "1112", "112", "1121", "131", "133", "1331", "154", "156", "331", "333", "3331", "33311", "33312", "3332", "3333", "511", "5111", "632", "642", "6422", "711"].map((n, _, l) => ({ account_id: `tk-${n}`, account_number: n, parent_id: l.filter((p) => p !== n && n.startsWith(p)).sort((a, b) => b.length - a.length).map((p) => `tk-${p}`)[0] })),
  8: [{ bank_account_id: "nh-1", bank_account_number: "001" }],
};
const dict = (data = DATA) => { const f = async (t, take, skip) => { f.reads.push(t); return (data[t] || []).slice(skip, skip + take); }; f.reads = []; return f; };
const REF = "66666666-6666-4666-8666-666666666666";
const fill = (type) => JSON.parse(JSON.stringify(voucherExample(type)).replace("<UUID mới>", REF).replaceAll("<mã hàng>", "SP").replaceAll("<mã dịch vụ>", "DV").replaceAll("<đơn vị tính>", "Cái").replaceAll("<mã kho xuất>", "K1").replaceAll("<mã kho nhập>", "K2").replaceAll("<mã kho>", "K1")
  .replaceAll("<mã khách hàng>", "KH1").replaceAll("<mã nhà cung cấp>", "NCC1").replaceAll("<mã đối tượng>", "NCC1").replaceAll("<số tài khoản của công ty>", "001"));
// Mau dung cua loai `type`, sua dau phieu bang h, dong chi tiet bang d (gia tri undefined = bo truong).
const make = (type, h = {}, d = {}) => { const b = fill(type), v = b.voucher[0]; Object.assign(v, h); if (!h.detail) v.detail = [d].flat().map((x) => ({ ...v.detail[0], ...x })); return JSON.parse(JSON.stringify(b)); };
const run = async (body, rd = dict(), who) => { const r = await prepareBody(SAVE, body, rd, who); return { v: r.body.voucher[0], d: r.body.voucher[0].detail, notes: r.notes.join("\n"), body: r.body }; };
const no = (body, re, rd, who) => assert.rejects(prepareBody(SAVE, body, rd || dict(), who), (e) => { assert.match(e.message, /KHÔNG được gửi/); assert.match(e.message, re); return true; });
const ALL = [...TYPES.keys()];

test("huong dan: du 19 loai; body mau chay duoc ngay, khong loi, khong canh bao sai; mau thay cho mau cua MISA", async () => {
  assert.equal(ALL.length, 19);
  const eps = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8")).products.AMISKT.endpoints.map((e) => ({ ...e, product: "AMISKT" }));
  const seen = new Set();
  for (const e of eps) {
    const g = voucherGuide(e);
    if (e.path !== SAVE) { assert.equal(g, null, e.id); continue; }
    const type = String(JSON.parse(g.body_example).voucher[0].voucher_type);
    assert.equal(type, String(JSON.parse(e.body_example).voucher[0].voucher_type), e.id);
    seen.add(type);
    assert.ok(JSON.stringify(g).length < 6000, `${e.id} huong dan qua dai`);
    const { body, notes } = await run(fill(type)), r = validateAmisktWrite(SAVE, body);
    assert.deepEqual(r.errors, [], `${e.id} ${r.errors[0]}`);
    // Con lai chi la canh bao co chu y: khong co chung tu goc, kiem ke khong tu sua ton.
    for (const l of notes.split("\n").filter((x) => /CẢNH BÁO/.test(x))) assert.match(l, /không gắn với chứng từ gốc|phiếu kiểm kê không tự sửa|thuộc chi nhánh khác/, `${e.id} ${l}`);
  }
  assert.deepEqual([...seen].sort(), [...ALL].sort());
  assert.equal(voucherGuide({ product: "ASP", path: "/asp/v1/save" }), null);
});
test("tu dien: ty gia, ngay, dinh dang tien, thue, tong, ten, doi tuong cua dong, nhom hang mua vao", async () => {
  const { v, d } = await run(make(18, { posted_date: undefined, exchange_rate: undefined }, { quantity: 3, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined, discount_rate: 10 }));
  assert.equal(v.exchange_rate, 1); assert.equal(v.posted_date, v.refdate);
  assert.deepEqual([d[0].amount_oc, d[0].amount, d[0].discount_amount, d[0].vat_amount, d[0].inward_amount], [3000, 3000, 300, 270, 2700]);
  assert.deepEqual([v.total_sale_amount, v.total_discount_amount, v.total_vat_amount, v.total_amount], [3000, 300, 270, 2970]);
  assert.deepEqual([d[0].inventory_item_name, d[0].inventory_item_type, d[0].stock_name, d[0].main_quantity, d[0].account_object_code], ["Tên SP", 0, "Kho K1", 3, "NCC1"]);
  assert.equal(d[0].purchase_purpose_id, PURPOSES[1][0]);
  // Id mau da an danh trong tai lieu cua repo phai doi thanh hang so that cua MISA.
  const sample = /"purchase_purpose_id":\s*"([\w-]{36})"/.exec(TYPES.get("17").detail.get("purchase_purpose_id").desc)[1];
  assert.equal((await run(make(17, {}, { purchase_purpose_id: sample, purchase_purpose_code: undefined }))).d[0].purchase_purpose_id, PURPOSES[1][0]);
  await no(make(17, {}, { purchase_purpose_code: "9" }), /purchase_purpose_code/);
  const c = await run(make(4, { total_amount: undefined }, [{ amount: undefined }, { amount: 7, amount_oc: undefined }]));
  assert.deepEqual([c.v.reftype, c.v.total_amount, c.v.total_amount_oc, c.d[0].amount, c.d[1].amount_oc], [1020, 500007, 500007, 500000, 7]);
  // Ghi chu khong neu gia: vai tro an gia cung doc.
  assert.ok(!/3000|2970/.test((await run(make(18, {}, { quantity: 3, unit_price: 990, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined }))).notes));
});
test("ngoai te: thieu ty gia thi chan; co ty gia thi tu quy doi; quy doi sai thi chan; VND voi ty gia khac 1 thi canh bao", async () => {
  await no(make(5, { currency_id: "USD", exchange_rate: undefined }), /USD chưa ghi tỷ giá/);
  const { d, v } = await run(make(5, { currency_id: "USD", exchange_rate: 25000 }, { amount_oc: 10.5, amount: undefined, debit_account: "1112" }));
  assert.equal(d[0].amount, 262500); assert.deepEqual([v.total_amount_oc, v.total_amount], [10.5, 262500]);
  await no(make(5, { currency_id: "USD", exchange_rate: 25000 }, { amount_oc: 10, amount: 10, debit_account: "1112" }), /amount không bằng amount_oc nhân tỷ giá/);
  await no(make(5, { exchange_rate: 0 }), /phải lớn hơn 0/);
  assert.match((await run(make(5, { exchange_rate: 25000 }, { amount: undefined }))).notes, /loại tiền VND nhưng tỷ giá là 25000/);
});
test("so va ngay viet kieu Viet Nam: chan thay vi hieu nham", async () => {
  await no(make(4, {}, { amount_oc: "500.000", amount: "500.000" }), /không rõ là 500000 hay 500/);
  await no(make(4, {}, { amount: "1.500.000" }), /không phải là số/);
  await no(make(13, {}, { unit_price: "1,5" }), /không phải là số/);
  await no(make(4, { posted_date: "05/12/2026" }), /năm-tháng-ngày/);
  await no(make(13, { in_outward: { refdate: "5-12-2026" } }), /in_outward: refdate/);
  for (const amount of ["500000", "500000.0000", ".0000"]) await run(make(4, {}, { amount_oc: amount, amount }));
  assert.match(validateAmisktWrite(SAVE, make(4, { posted_date: "05/12/2026" })).errors.join(), /không đọc được thành ngày/);
});
test("thu, chi: nguoc ben tai khoan tien, ly do cua loai khac, khong co so tien thi chan", async () => {
  await no(make(4, {}, { debit_account: "1111", credit_account: "131" }), /Chi tiền mặt phải ghi Có tài khoản 111x.*ngược chiều: tiền sẽ tăng thay vì giảm/);
  await no(make(5, {}, { debit_account: "331", credit_account: "1111" }), /Thu tiền mặt phải ghi Nợ.*tiền sẽ giảm thay vì tăng/);
  await no(make(3, {}, { credit_account: "1111" }), /phải ghi Có tài khoản 112x/);
  await no(make(1, {}, { debit_account: "1111" }), /phải ghi Nợ tài khoản 112x/);
  await no(make(4, { reason_type_id: 44 }), /reason_type_id = 44.*24 trả tiền nhà cung cấp/);
  await no(make(4, {}, { amount: undefined, amount_oc: undefined }), /MISA hiểu là 0 đồng/);
  assert.match((await run(make(3, { bank_account_number: undefined }))).notes, /chưa ghi tài khoản ngân hàng/);
});
test("mua, ban: nguoc ben cong no va reftype trai voi tai khoan thi chan", async () => {
  await no(make(13, {}, { debit_account: "5111", credit_account: "131" }), /Chứng từ bán hàng phải ghi Nợ.*Công nợ sẽ thay đổi sai chiều/);
  for (const t of [12, 10]) await no(make(t, {}, { debit_account: "131", credit_account: "5111" }), /sai chiều/);
  for (const t of [14, 16]) await no(make(t, {}, { debit_account: "156", credit_account: "331" }), /sai chiều/);
  for (const t of [17, 18]) await no(make(t, {}, { debit_account: "331", credit_account: "156" }), /sai chiều/);
  await no(make(13, {}, { debit_account: "1111" }), /reftype 3530.*chưa thu tiền.*Dùng tài khoản công nợ/);
  await no(make(13, { reftype: 3531 }), /tài khoản 111x/); await no(make(18, { reftype: 309 }), /tài khoản 112x/);
  await run(make(13, { reftype: 3531 }, { debit_account: "1111" })); await run(make(18, { reftype: 310 }, { credit_account: "1121" }));
  await no(make(13, { reftype: 302 }), /reftype = 302 không thuộc Chứng từ bán hàng/);
});
test("kho: nguoc ben tai khoan kho, thieu so luong thi chan; thieu kho, khong gia, cung kho thi canh bao", async () => {
  await no(make(7, {}, { debit_account: "632", credit_account: "156" }), /Nhập kho phải ghi Nợ tài khoản hàng tồn kho/);
  await no(make(8, {}, { debit_account: "156", credit_account: "632" }), /Xuất kho phải ghi Có/);
  for (const t of [7, 8, 9, 13, 16, 18]) await no(make(t, {}, { quantity: undefined }), /chưa ghi số lượng/);
  await no(make(9, {}, { to_stock_code: undefined }), /chưa ghi to_stock_code/);
  assert.match((await run(make(9, {}, { to_stock_code: "K1" }))).notes, /cùng một kho/);
  for (const t of [7, 8, 13, 16, 18]) assert.match((await run(make(t, {}, { stock_code: undefined }))).notes, /chưa ghi kho/, String(t));
  assert.match((await run(make(7, {}, { unit_price_finance: undefined, amount_finance: undefined, amount_finance_oc: undefined }))).notes, /thành tiền bằng 0.*kéo thấp giá xuất kho/);
  assert.ok(!/thành tiền bằng 0/.test((await run(make(8))).notes), "xuat kho khong can gia");
  // Dieu chinh gia tri: khong co so luong la dung
  await run(make(7, { reftype: 2016 }, { quantity: undefined, amount_finance: 5000, amount_finance_oc: 5000 }));
});
test("ban, tra lai: phieu xuat, phieu nhap kem theo duoc tao; tat co thi noi ro ton kho khong doi", async () => {
  const b = (await run(make(13))).v; assert.deepEqual([b.in_outward.reftype, b.in_outward.branch_id, b.in_outward.account_object_code], [2020, BR, "KH1"]);
  const t = (await run(make(12))).v; assert.deepEqual([t.in_inward.reftype, t.in_inward.unit_price_method, t.in_inward.is_return_with_inward, t.pu_invoice.reftype], [2013, 1, true, 3403]);
  assert.match((await run(make(13, { is_sale_with_outward: false }))).notes, /tồn kho KHÔNG thay đổi/);
  assert.match((await run(make(12, { is_return_with_inward: false }))).notes, /tồn kho KHÔNG thay đổi/);
  assert.match((await run(make(18, { reftype: 312 }))).notes, /reftype không qua kho nên tồn kho KHÔNG/);
  assert.ok(!/KHÔNG thay đổi/.test((await run(make(13, { is_sale_with_outward: false, reftype: 3570 }, { inventory_item_code: "DV", stock_code: undefined }))).notes));
  assert.match((await run(make(12, { in_inward: undefined }, { cost_amount_finance: undefined }))).notes, /giá trị nhập lại có thể bằng 0/);
  assert.match((await run(make(17, {}, { inventory_item_code: "SP" }))).notes, /SP là hàng hóa, chứng từ mua dịch vụ không làm tăng tồn kho/);
});
test("kiem ke: chenh lech, cach xu ly, don vi", async () => {
  const { d, v } = await run(make(19)); assert.deepEqual([d[0].diff_quantity, d[0].diff_amount, d[0].unit_name, v.reftype], [-1, -1000, "Cái", 2060]);
  await no(make(19, {}, { diff_quantity: 1 }), /diff_quantity phải bằng quantity_audit trừ/);
  await no(make(19, {}, { execute_action: 1 }), /thiếu so với sổ thì execute_action phải là 2/);
  await no(make(19, {}, { unit_name: "Thùng" }), /kiểm kê phải ghi theo đơn vị chính "Cái"/);
  assert.match((await run(make(19, {}, { quantity_on_book: undefined }))).notes, /chưa ghi quantity_on_book.*AMISKT:44/);
  assert.match((await run(make(19, { stock_code: undefined }))).notes, /tất cả kho/);
  assert.match((await run(make(19, {}, { execute_action: 0 }))).notes, /execute_action chưa ghi cách xử lý/);
});
test("thue, tong tien, doi tuong: canh bao dung cho", async () => {
  assert.match((await run(make(13, {}, { vat_account: undefined }))).notes, /thiếu vat_account.*33311/);
  assert.match((await run(make(13, {}, { vat_amount: 0, vat_amount_oc: 0 }))).notes, /vat_amount_oc đang ghi 0, tính lại từ thuế suất 10% nhân tiền hàng là 10\.000, chênh 10\.000/);
  await no(make(13, {}, { vat_rate: 0.1 }), /ghi theo phần trăm/);
  assert.match((await run(make(13, { total_amount: 5 }))).notes, /total_amount \(tổng tiền\) ở đầu phiếu không bằng/);
  await no(make(13, {}, { quantity: 10 }), /không bằng số lượng nhân đơn giá/); // truoc 31/12/2026 chi canh bao
  assert.match((await run(make(5, { account_object_code: undefined }))).notes, /Công nợ sẽ không thuộc về ai/);
  assert.match((await run(make(6, {}, { credit_account: undefined }))).notes, /chưa ghi credit_account/);
  assert.match((await run(make(6, {}, { debit_account: "331", credit_account: "131" }))).notes, /cả hai bên đều là công nợ/);
  assert.match((await run(make(13, { account_object_code: "NCC1" }))).notes, /NCC1 chưa được đánh dấu là khách hàng/);
  assert.match((await run(make(13, { account_object_code: "CU" }))).notes, /CU đã ngừng theo dõi/);
  assert.match((await run(make(13, { account_object_name: "Người khác" }))).notes, /tên đã ghi "Người khác" khác tên trên MISA của mã KH1/);
});
test("doi chieu danh muc: tai khoan khong co, tai khoan tong hop, doi tuong, kho, ngan hang, tinh chat hang sai thi chan", async () => {
  await no(make(4, {}, { credit_account: "111" }), /111 là tài khoản tổng hợp.*1111, 1112/);
  await no(make(17, {}, { debit_account: "641" }), /641 không có trong hệ thống tài khoản/);
  await no(make(13, { account_object_code: "LA" }), /account_object LA không có trong danh mục đối tượng/);
  await no(make(13, { account_object_id: "dt-CU" }), /chỉ hai đối tượng khác nhau/);
  await no(make(7, {}, { stock_code: "LA" }), /stock LA không có trong danh mục kho/);
  await no(make(7, {}, { stock_id: "kho-K2" }), /stock_id là của kho K2/);
  await no(make(3, { bank_account_number: "999" }), /999 không có trong danh mục tài khoản ngân hàng/);
  await no(make(13, {}, { inventory_item_type: 2 }), /trên MISA SP là hàng hóa có quản lý tồn/);
  assert.match((await run(make(7, {}, { stock_code: "K2" }))).notes, /K2 thuộc chi nhánh khác/);
  // Danh muc tao kem trong cung lenh thi chua co tren MISA
  const b = make(13, { account_object_code: "MOI" }); b.dictionary = [{ dictionary_type: 1, account_object_code: "MOI" }]; await run(b);
});
test("khong doc duoc danh muc, danh muc trong: canh bao chua doi chieu, khong ket luan ma sai; danh muc duoc nho dem", async () => {
  const part = (x) => dict({ ...DATA, ...x });
  assert.match((await run(make(4), part({ 5: [], 1: [] }))).notes, /Chưa đối chiếu được.*hệ thống tài khoản, đối tượng/);
  const bad = async (t, ...a) => { if (t === 5) throw new Error("BIMAT"); return dict()(t, ...a); };
  const { notes } = await run(make(4), bad); assert.match(notes, /Chưa đối chiếu được/); assert.ok(!/BIMAT/.test(notes));
  const rd = dict(); await run(make(13), rd); const n = rd.reads.length; await run(make(13), rd); assert.equal(rd.reads.length, n);
  // Ma vua tao tren MISA sau lan doc truoc: doc lai mot lan, khong bao sai
  const live = { ...DATA, 1: [...DATA[1]] }, r2 = dict(live); await run(make(13), r2); live[1].push({ account_object_code: "MOI", account_object_id: "m", is_customer: true }); await run(make(13, { account_object_code: "MOI" }), r2);
});
test("nguoi khong duoc xem danh muc doi tuong, tai khoan: loi va noi dung khong lo ten, ma khac", async () => {
  const who = { can: () => false }, r = await run(make(13, { account_object_name: "Người khác" }), dict(), who);
  assert.ok(!/Tên KH1/.test(JSON.stringify(r))); assert.match(r.notes, /khác tên trên MISA của mã KH1/);
  assert.equal((await run(make(13), dict(), who)).v.account_object_name, undefined);
  for (const [b, lo] of [[make(13, { account_object_id: "dt-CU" }), /CU/], [make(4, {}, { credit_account: "111" }), /1112/]]) await assert.rejects(prepareBody(SAVE, b, dict(), who), (e) => !lo.test(e.message));
  const rd = dict(); await run(make(3, { bank_account_number: "999" }), rd, { scoped: true }); assert.ok(!rd.reads.includes(8) && !rd.reads.includes(3), "gioi han theo kho da co buoc doi chieu rieng");
});
test("ASP: khong sua, khong chan them, chi canh bao", async () => {
  const { body, notes } = await prepareBody("/asp/v1/save", make(4, {}, { debit_account: "1111", credit_account: "131" }), dict());
  assert.match(notes.join("\n"), /CẢNH BÁO: Chứng từ #1: Chi tiền mặt phải ghi Có/); assert.equal(body.voucher[0].exchange_rate, undefined); assert.equal(body.voucher[0].reftype, undefined);
});
test("danh muc: don vi quy doi sai, nhan vien thieu phong ban, tai khoan la thi chan; tao o trang thai ngung theo doi thi canh bao", async () => {
  const go = (x) => prepareBody(DICT, { dictionary: [{ branch_id: BR, ...x }] }, dict()), bad = (x, re) => assert.rejects(go(x), (e) => { assert.match(e.message, /KHÔNG được gửi: nội dung danh mục/); assert.match(e.message, re); return true; });
  const hang = { dictionary_type: 3, inventory_item_code: "A", inventory_item_type: 0, unit_name: "Cái" };
  await bad({ ...hang, unit_list: JSON.stringify([{ unit_name: "Thùng", convert_rate: 12 }]) }, /exchange_rate_operator phải là/);
  await bad({ ...hang, unit_list: [{ unit_name: "Thùng", exchange_rate_operator: "*", convert_rate: 0 }] }, /convert_rate phải lớn hơn 0/);
  await bad({ ...hang, unit_list: "{hong" }, /dạng JSON/); await bad({ ...hang, inventory_account: "1561" }, /1561 không có/); await bad({ dictionary_type: 5, stock_code: "K", inventory_account: "111" }, /tổng hợp/);
  await bad({ dictionary_type: 1, account_object_code: "NV", is_employee: true }, /organization_unit_id/);
  await go({ ...hang, inventory_account: "156", unit_list: [{ unit_name: "Thùng", exchange_rate_operator: "*", convert_rate: 12 }] });
  assert.match((await go({ dictionary_type: 6, unit_name: "Cái", inactive: true })).notes.join(), /ngừng theo dõi/);
  assert.match((await go({ dictionary_type: 1, account_object_code: "X" })).notes.join(), /is_customer, is_vendor, is_employee/);
  assert.match((await go({ ...hang, unit_name: undefined })).notes.join(), /chưa có đơn vị tính chính/);
});
test("sau khi gui: ca 19 loai chi dung man hinh da do that", () => {
  const say = (t) => voucherReceipt(SAVE, { voucher: [{ voucher_type: t }] }).viec_ke_toan_can_lam[0];
  for (const [l, re] of [[[7, 8, 9, 19], /: Kho > /], [[10, 11, 12, 13, 20], /: Bán hàng > /], [[14, 16, 17, 18, 21], /: Mua hàng > /], [[4, 5], /: Tiền mặt > /], [[1, 3], /: Tiền gửi > /], [[6], /: Tổng hợp > /]]) for (const t of l) { assert.match(say(t), re, String(t)); assert.ok(!/chưa kiểm chứng/.test(say(t)), String(t)); }
  const steps = (t) => voucherReceipt(SAVE, { voucher: [{ voucher_type: t }] }).viec_ke_toan_can_lam.join();
  for (const t of [11, 19, 20, 21]) assert.ok(!/Ghi sổ/.test(steps(t)), String(t)); // don hang, hoa don, kiem ke khong co buoc ghi so
  for (const t of [7, 13, 18]) assert.match(steps(t), /nhập trước chứng từ xuất/);
});
test("do that 31/12/2026: giam gia hang mua phai co khoi pu_invoice; id doi tuong lay tu danh muc", async () => {
  const id = "77777777-7777-4777-8777-777777777777", rd = () => dict({ ...DATA, 1: DATA[1].map((x) => (x.account_object_code === "NCC1" ? { ...x, account_object_id: id } : x)) });
  const { v } = await run(make("14"), rd());
  assert.equal(v.pu_invoice.reftype, 3402); assert.equal(v.pu_invoice.account_object_code, "NCC1"); assert.equal(v.pu_invoice.inv_date, v.refdate); assert.equal(v.pu_invoice.branch_id, BR);
  assert.equal(v.account_object_id, id); assert.equal(v.pu_invoice.account_object_id, id);
  assert.equal((await run(make("14", { pu_invoice: { inv_no: "9" } }), rd())).v.pu_invoice.inv_no, "9"); // giu noi dung nguoi dung ghi
});
test("do that 31/12/2026: mua hang co thue ma khong kem hoa don thi AMIS bo thue, phai chan", async () => {
  for (const t of ["17", "18"]) for (const n of [0, 2]) await no(make(t, { include_invoice: n }), /AMIS sẽ bỏ toàn bộ tiền thuế/);
  const r = await run(make("18", { include_invoice: undefined, pu_invoice: undefined }));
  assert.equal(r.v.include_invoice, 1); assert.equal(r.v.pu_invoice.include_invoice, 1); assert.equal(r.v.pu_invoice.reftype, 3400); assert.match(r.notes, /chưa ghi số hóa đơn/);
  const free = await run(make("18", { include_invoice: 2, pu_invoice: undefined }, { vat_rate: undefined, vat_amount: undefined, vat_amount_oc: undefined, vat_account: undefined }));
  assert.equal(free.v.include_invoice, 2); assert.equal(free.v.pu_invoice, undefined); // khong thue thi khong dung toi
});
test("do that 31/12/2026: chung tu khac ghi Co 331, 131 phai co doi tuong ben Co", async () => {
  const { d } = await run(make("6"));
  assert.equal(d[0].credit_account_object_code, "NCC1");
  assert.equal((await run(make("6", {}, { credit_account_object_code: "KH1" }))).d[0].credit_account_object_code, "KH1");
  assert.equal((await run(make("6", {}, { debit_account: "331", credit_account: "1111" }))).d[0].credit_account_object_code, undefined);
  assert.equal((await run(make("6", {}, { debit_account: "331", credit_account: "131" }))).d[0].credit_account_object_code, undefined); // hai ben deu la cong no: khong doan
});
const TRONG = { amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined };
const pick = (o, ...k) => k.map((x) => o[x]);
test("do that 31/12/2026: chiet khau theo % hoa don va theo so tien tren tong duoc chia xuong tung dong", async () => {
  const two = [{ ...TRONG, quantity: 3, unit_price: 1000 }, { ...TRONG, quantity: 4, unit_price: 1000 }], K = ["total_discount_amount", "total_vat_amount", "total_amount"];
  for (const [t, key] of [["18", "discount_by_invoice_rate"], ["13", "discount_rate_voucher"]]) {
    const a = await run(make(t, { discount_type: 2, [key]: 5 }, two));
    assert.deepEqual(a.d.map((d) => pick(d, "discount_rate", "discount_amount", "vat_amount")), [[5, 150, 285], [5, 200, 380]], t); assert.deepEqual(pick(a.v, ...K), [350, 665, 7315]);
    const b = await run(make(t, { discount_type: 3, total_discount_amount_oc: 1000 }, two));
    assert.deepEqual(b.d.map((d) => pick(d, "discount_rate", "discount_amount", "vat_amount")), [[14.3, 429, 257], [14.28, 571, 343]], t); assert.deepEqual(pick(b.v, ...K), [1000, 600, 6600]);
    if (t === "18") assert.deepEqual([a.v.total_inward_amount, b.v.total_inward_amount], [6650, 6000]);
    await no(make(t, { discount_type: 2 }, two), /chưa ghi tỷ lệ chiết khấu/); await no(make(t, { discount_type: 3 }, two), /chưa ghi số tiền chiết khấu/);
    await no(make(t, { discount_type: 3, total_discount_amount_oc: 7001 }, two), /lớn hơn tiền hàng/);
    const own = await run(make(t, { discount_type: 3, total_discount_amount_oc: 1000 }, [{ ...two[0], discount_amount_oc: 1000 }, two[1]]));
    assert.deepEqual(own.d.map((d) => d.discount_amount || 0), [1000, 0]); // nguoi dung da chia thi giu nguyen
  }
});
test("do that 31/12/2026: hang nhap khau tinh thue nhap khau, thue GTGT, gia tri nhap kho; no nha cung cap chi la tien hang", async () => {
  const L = { ...TRONG, quantity: 10, unit_price: 1, vat_account: undefined, import_tax_rate: 10, import_charge_before_custom_amount_main_currency: 5000, freight_amount: 3000 }, H = { reftype: 318, currency_id: "USD", exchange_rate: 25000 };
  const { v, d, body, notes } = await run(make("18", H, L));
  assert.deepEqual(pick(d[0], "amount", "import_tax_rate_price", "import_tax_amount", "import_tax_account", "vat_amount", "vat_account", "deduction_debit_account", "inward_amount"), [250000, 255000, 25500, "3333", 28050, "33312", "1331", 283500]);
  assert.deepEqual(pick(v, "total_amount", "total_amount_oc", "total_vat_amount", "total_import_tax_amount", "total_inward_amount"), [250000, 10, 28050, 25500, 283500]);
  assert.match(notes, /Mua dịch vụ/); assert.deepEqual(validateAmisktWrite(SAVE, body).errors, []); assert.doesNotMatch(validateAmisktWrite(SAVE, body).warnings.join(), /vat_amount|total_amount/);
  await no(make("18", H, { ...L, vat_account: "1331" }), /đang ghi ngược/);
  await no(make("18", {}, { ...TRONG, import_tax_rate: 10 }), /Dùng mã mua hàng nhập khẩu/);
  assert.match((await run(make("18", H, { ...L, import_tax_rate: undefined }))).notes, /chưa ghi thuế suất thuế nhập khẩu/);
});
test("do that 31/12/2026: ngoai te, thue quy doi tinh tren tien quy doi; nhac bat muc ngoai te cua cong ty", async () => {
  const H = { currency_id: "USD", exchange_rate: 25350 };
  const a = await run(make("18", H, { ...TRONG, quantity: 7, unit_price: 0.33 }));
  assert.deepEqual(pick(a.d[0], "amount_oc", "amount", "vat_amount_oc", "vat_amount", "inward_amount"), [2.31, 58559, 0.23, 5856, 58559]); assert.equal(a.v.total_amount, 64415);
  assert.match(a.notes, /Có phát sinh nghiệp vụ liên quan đến ngoại tệ/);
  for (const [q, want] of [[3, [0.16, 4056, 0.22, 5450]], [4, [0.22, 5577, 0.29, 7250]]]) {
    const b = await run(make("13", { ...H, discount_type: 1 }, { ...TRONG, quantity: q, unit_price: 0.77, discount_rate: 7 }));
    assert.deepEqual(pick(b.d[0], "discount_amount_oc", "discount_amount", "vat_amount_oc", "vat_amount"), want);
  }
  const step = (b) => voucherReceipt(SAVE, b).viec_ke_toan_can_lam.join();
  assert.match(step(a.body), /không có trong danh mục Loại tiền/); assert.doesNotMatch(step(make("18")), /Loại tiền/);
  assert.doesNotMatch((await run(make("18"))).notes, /ngoại tệ/);
});
const THREE = [{ ...TRONG, quantity: 3, unit_price: 1000, vat_rate: 10 }, { ...TRONG, quantity: 4, unit_price: 1000, vat_rate: 8 }, { ...TRONG, quantity: 2, unit_price: 500, vat_rate: 5 }];
test("do that 31/12/2026: chiet khau nhieu dong, nhieu thue suat o moi loai AMIS co cot chiet khau", async () => {
  for (const t of ["10", "11", "12", "13", "17", "18", "20", "21"]) {
    const key = ["17", "18"].includes(t) ? "discount_by_invoice_rate" : "discount_rate_voucher";
    const a = await run(make(t, { discount_type: 2, [key]: 5 }, THREE)), b = await run(make(t, { discount_type: 3, total_discount_amount_oc: 1001 }, THREE));
    assert.deepEqual(a.d.map((d) => pick(d, "discount_amount", "vat_amount")), [[150, 285], [200, 304], [50, 48]], t); assert.equal(a.v.total_amount, 8237, t);
    assert.deepEqual(b.d.map((d) => pick(d, "discount_amount", "vat_amount")), [[375, 263], [501, 280], [125, 44]], t); assert.equal(b.v.total_amount, 7586, t);
  }
});
test("do that 31/12/2026: tra lai, giam gia hang mua: AMIS bo chiet khau, phai tru vao don gia", async () => {
  for (const t of ["14", "16"]) {
    for (const [h, x] of [[{}, { discount_rate: 5 }], [{ discount_type: 2, discount_rate_voucher: 5 }, {}], [{ discount_type: 2, discount_by_invoice_rate: 5 }, {}]]) {
      const { v, d, notes, body } = await run(make(t, h, THREE.map((o) => ({ ...o, ...x }))));
      assert.deepEqual(d.map((o) => pick(o, "unit_price", "main_unit_price", "amount_oc", "amount", "vat_amount")), [[950, 950, 2850, 2850, 285], [950, 950, 3800, 3800, 304], [475, 475, 950, 950, 48]], t);
      assert.deepEqual(pick(v, "total_sale_amount", "total_discount_amount", "total_vat_amount", "total_amount"), [7600, 0, 637, 8237]);
      assert.ok(d.every((o) => !o.discount_amount && !o.discount_rate) && !("discount_type" in v)); assert.match(notes, /không có cột chiết khấu/); assert.doesNotMatch(notes, /discount_type ở đầu phiếu/);
      assert.deepEqual(validateAmisktWrite(SAVE, body).errors, []);
    }
    const { v, d } = await run(make(t, { discount_type: 3, total_discount_amount_oc: 1001 }, THREE));
    assert.deepEqual([v.total_sale_amount, v.total_amount, d[1].unit_price], [6999, 7586, 874.75]);
    assert.doesNotMatch((await run(make(t))).notes, /chiết khấu/);
  }
});
test("do that 31/12/2026: phi mua hang chia xuong dong, phan le vao dong cuoi; nhac chung tu mua dich vu", async () => {
  const L = { ...TRONG, quantity: 1, unit_price: 1000 }, a = await run(make("18", { total_freight_amount: 1000 }, [L, L, L]));
  assert.deepEqual(a.d.map((d) => pick(d, "freight_amount", "inward_amount")), [[333, 1333], [333, 1333], [334, 1334]]);
  assert.deepEqual(pick(a.v, "total_inward_amount", "total_amount", "total_freight_amount"), [4000, 3300, 1000]); assert.match(a.notes, /loại 17, is_freight_service = true, Nợ 15x/);
  const own = await run(make("18", {}, [{ ...L, freight_amount: 1000 }, L]));
  assert.deepEqual([own.v.total_freight_amount, own.d[0].inward_amount, own.d[1].freight_amount], [1000, 2000, undefined]);
  assert.doesNotMatch((await run(make("18"))).notes, /phí mua hàng/);
});
test("do that 31/12/2026: thue tieu thu dac biet; phi truoc hai quan; hang nhap khau khong qua kho", async () => {
  const N = { ...TRONG, vat_account: undefined, quantity: 10, unit_price: 1000, import_tax_rate: 10 };
  const a = await run(make("18", { reftype: 318 }, { ...N, special_consume_tax_rate: 20, import_charge_before_custom_amount_main_currency: 500, import_charge_amount: 700, freight_amount: 300 }));
  assert.match(a.notes, /import_charge_amount đang ghi 700, tính lại từ phí trước hải quan tính thuế.* là 500/);
  assert.deepEqual(pick(a.d[0], "import_tax_rate_price", "import_tax_amount", "special_consume_tax_amount", "special_consume_tax_account", "vat_amount", "inward_amount"), [10500, 1050, 2310, "3332", 1386, 14360]);
  assert.deepEqual(pick(a.v, "total_amount", "total_special_consume_tax_amount", "total_custom_before_amount"), [10000, 2310, 700]);
  const b = await run(make("18", { reftype: 324, total_custom_before_amount: 700 }, { ...N, stock_code: undefined, debit_account: "632", freight_amount: 300 }));
  assert.deepEqual([b.d[0].inward_amount, b.v.total_inward_amount, b.v.total_amount], [12070, 12070, 10000]); // thieu thi AMIS hien Tong gia tri = 0
  assert.match(b.notes, /tồn kho KHÔNG thay đổi/); assert.deepEqual(validateAmisktWrite(SAVE, b.body).errors, []);
  assert.match((await run(make("18", { reftype: 324 }, N))).notes, /sổ cái tăng kho mà tồn kho không tăng/);
  const step = (x) => voucherReceipt(SAVE, x).viec_ke_toan_can_lam.join();
  assert.match(step((await run(make("18", { discount_type: 1 }, { ...TRONG, discount_rate: 10 }))).body), /trừ hai lần/); assert.doesNotMatch(step(a.body), /trừ hai lần/);
});
test("xoa de nghi: kiem tham so, noi ro ket qua", () => {
  const del = (...voucher) => ({ org_company_code: "x", voucher }), ok = { voucher_type: 7, org_refid: REF };
  const r = checkDelete(del(ok)); assert.deepEqual(r.validation, { ok: true }); assert.match(r.notes[0], /^XÓA 1 đề nghị lập chứng từ: 1 Nhập kho/);
  for (const [v, re] of [[{ ...ok, org_refid: "PN001" }, /không phải số chứng từ/], [{ ...ok, voucher_type: 99 }, /không phải loại chứng từ/], [{ ...ok, org_refno: "PN" }, /trường org_refno không dùng/], ["x", /phải là đối tượng/]]) assert.throws(() => checkDelete(del(v)), re);
  assert.throws(() => checkDelete(del(ok, { ...ok, org_refid: REF.toUpperCase() })), /lặp lại/);
  assert.equal(checkDelete({ id: 1 }).validation.ok, false);
  const s = deleteReceipt(del(ok), 200, { Success: true }); assert.equal(s.da_xoa, "misa_da_nhan_lenh"); assert.deepEqual(s.org_refid, [REF]); assert.match(s.note, /không tự xác nhận được/); assert.match(s.note, /MISA cũng trả thành công khi đề nghị đã lập/);
  assert.match(deleteReceipt(del(ok), 200, { Success: false, ErrorCode: "VoucherNotFound" }).note, /Không tìm thấy đề nghị/); assert.match(deleteReceipt(del(ok), 200, { Success: false, ErrorCode: "IsCreatedVoucher" }).note, /đã lập/);
  assert.equal(deleteReceipt(del(ok), 500, null).da_xoa, false);
});
test("soat doc lap 31/12/2026: phi truoc hai quan vao ca gia tinh thue lan gia tri nhap kho", async () => {
  const L = [{ quantity: 10, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined, vat_account: undefined, vat_rate: 10, import_tax_rate: 10 }, { quantity: 4, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined, vat_account: undefined, vat_rate: 8, import_tax_rate: 5 }];
  const a = await run(make(18, { reftype: 318, total_custom_before_amount: 700 }, L)); // da lap va ghi so tren AMIS
  assert.deepEqual(a.d.map((d) => pick(d, "import_tax_rate_price", "import_tax_amount", "vat_amount", "inward_amount")), [[10500, 1050, 1155, 11550], [4200, 210, 353, 4410]]);
  const usd = { ...L[0], quantity: 1, unit_price: 10, import_charge_exchange_rate: 24000, import_charge_before_custom_amount_oc: 1, import_charge_before_custom_amount_main_currency: 5000 };
  const b = await run(make(18, { reftype: 318, currency_id: "USD", exchange_rate: 25000 }, usd));
  assert.deepEqual(pick(b.d[0], "fob_amount", "import_tax_rate_price", "import_tax_amount", "vat_amount", "import_charge_amount", "inward_amount"), [240000, 269000, 26900, 29590, 30000, 306900]);
  await no(make(18, { total_custom_before_amount: 500 }, L[0]), /total_custom_before_amount.*chỉ dùng cho hàng nhập khẩu/);
  for (const k of ["special_consume_tax_rate", "special_consume_tax_amount"]) await no(make(18, {}, { ...L[0], import_tax_rate: undefined, [k]: 20 }), /chỉ dùng cho hàng nhập khẩu/);
  for (const [k, x] of [["fob_amount", 1], ["import_tax_rate_price", 1000], ["inward_amount", 1], ["vat_amount_oc", 1], ["import_tax_amount", 5]]) await no(make(18, { reftype: 318 }, { ...L[0], [k]: x }), new RegExp(`${k} đang ghi`));
  assert.match((await run(make(18, { reftype: 318 }, { ...L[0], import_tax_amount: 1040 }))).notes, /import_tax_amount đang ghi 1\.040.*tờ khai/); // theo to khai hai quan: chi canh bao
  for (const k of ["import_tax_rate", "special_consume_tax_rate"]) await no(make(18, { reftype: 318 }, { ...L[0], [k]: 0.1 }), /ghi theo phần trăm/);
  assert.equal((await run(make(18, { reftype: 318, currency_id: "USD", exchange_rate: 25000 }, { ...L[0], import_tax_rate: undefined, import_tax_amount_oc: 1000 }))).d[0].import_tax_amount, 25000000);
});
test("soat doc lap 31/12/2026: chiet khau mau thuan thi chan, khong mat im lang", async () => {
  const S = { quantity: 10, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined }, two = (x, y) => [{ ...S, ...x }, { ...S, ...y }];
  for (const t of ["14", "16"]) assert.deepEqual(pick((await run(make(t, {}, { ...S, discount_amount: 1000 }))).d[0], "amount", "vat_amount"), [9000, 900], t);
  for (const t of ["13", "16", "17", "18"]) {
    for (const h of [{ discount_rate_voucher: 5 }, { total_discount_amount_oc: 100 }, { total_discount_amount: 100 }]) await no(make(t, h, S), /discount_type chưa ghi/);
    await no(make(t, { discount_type: 2, [["17", "18"].includes(t) ? "discount_by_invoice_rate" : "discount_rate_voucher"]: 5 }, two({ discount_rate: 10 }, {})), /không đều nhau/);
    await no(make(t, { discount_type: 3, total_discount_amount_oc: 1000 }, two({ discount_rate: 5 }, {})), /khác tổng chiết khấu các dòng/);
    await no(make(t, { discount_type: 3, discount_rate_voucher: 5 }, S), /là tỷ lệ/);
    for (const x of [{ discount_rate: 150 }, { discount_rate: -1 }, { discount_amount_oc: -5 }, { discount_amount_oc: 10001 }]) await no(make(t, {}, { ...S, ...x }), /từ 0 tới 100|trái dấu hoặc lớn hơn/);
    await no(make(t, {}, { ...S, discount_rate: 10, discount_amount_oc: 0 }), /discount_amount_oc đang ghi 0, tính lại từ discount_rate là 1\.000/);
    await no(make(t, {}, { ...S, discount_amount_oc: 1000, discount_amount: 9 }), /discount_amount đang ghi 9/);
  }
  for (const t of ["20", "21"]) assert.equal((await run(make(t, { discount_type: 3, discount_rate_voucher: 500 }, S))).d[0].discount_amount, 500); // tai lieu: truong nay la "Ty le / Tien chiet khau"
  const kept = await run(make(13, { discount_type: 3, total_discount_amount_oc: 1000 }, two({ discount_amount: 700 }, { discount_amount: 300 })));
  assert.deepEqual(kept.d.map((d) => d.discount_amount_oc), [700, 300]);
});
test("soat doc lap 31/12/2026: phan bo nhieu dong nho khong ra so am; hang 0 dong van nhan phi", async () => {
  const S = { quantity: 1, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined }, many = Array.from({ length: 50 }, () => S);
  const a = await run(make(18, { total_freight_amount: 30 }, many)), fee = a.d.map((d) => d.freight_amount);
  assert.ok(fee.every((x) => x >= 0)); assert.equal(fee.reduce((x, y) => x + y, 0), 30);
  const b = await run(make(18, { total_freight_amount: 500 }, { ...S, unit_price: 0 })); assert.deepEqual(pick(b.d[0], "freight_amount", "inward_amount"), [500, 500]);
});
test("soat doc lap 31/12/2026: hang khuyen mai co tien, ty gia, kieu so, dich vu, thu tu canh bao", async () => {
  const S = { quantity: 1, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined };
  await no(make(13, {}, [S, { ...S, is_promotion: true }]), /khuyến mại.*vẫn ghi vào công nợ/); // AMIS: phieu hien 1.100, cong no tang 2.200
  const free = await run(make(13, {}, [S, { ...S, unit_price: 0, is_promotion: true }])); assert.equal(free.v.total_amount, 1100); assert.deepEqual(validateAmisktWrite(SAVE, free.body).errors, []);
  assert.match((await run(make(20, {}, { ...S, is_promotion: true }))).notes, /khuyến mại/);
  const r = await run(make(16, { currency_id: "USD", exchange_rate: 25350.5 }, S)); assert.equal(r.d[0].amount, 25350500); assert.ok(!validateAmisktWrite(SAVE, r.body).errors.some((e) => /exchange_rate/.test(e)));
  await no(make(16, { currency_id: "USD", exchange_rate: "25.350" }, S), /không rõ là 25350/);
  for (const x of [[5], { a: 5 }]) await no(make(18, {}, { ...S, freight_amount: x }), /freight_amount phải là một giá trị/);
  await run(make(17, {}, { ...S, quantity: undefined, unit_price: undefined, amount_oc: 1000 }));
  const many = await run(make(13, { total_amount: 5 }, Array.from({ length: 15 }, () => ({ ...S, vat_account: undefined })))), first = many.notes.split("\n").filter((l) => /CẢNH BÁO/.test(l));
  assert.match(first[0], /total_amount .*đang ghi 5/);
});
// ---- Soat lan hai 31/12/2026: moi muc co chieu chan dung va chieu cho qua dung
const R2 = { quantity: 10, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined }, USD = { currency_id: "USD", exchange_rate: 25000 }, NK = { ...R2, vat_account: undefined, import_tax_rate: 10 };
const lech = (r) => r.notes.split("\n").filter((l) => /đang ghi/.test(l));
test("soat lan hai: thue GTGT khac thue suat nhan tien hang thi canh bao va giu so da ghi; chan khi tu mau thuan", async () => {
  for (const [t, x, tax] of [["13", { quantity: 1, unit_price: 5e9 }, 3e8], ["11", { unit_price: 0 }, 20000], ["10", { unit_price: 0 }, 200000], ["17", {}, 400], ["13", {}, 0]]) for (const both of [true, false]) {
    const r = await run(make(t, {}, { ...R2, ...x, vat_amount_oc: tax, ...(both ? { vat_amount: tax } : {}) }));
    assert.deepEqual(pick(r.d[0], "vat_amount_oc", "vat_amount"), [tax, tax], t); assert.match(lech(r)[0], /vat_amount_oc đang ghi .*tính lại từ thuế suất 10% nhân tiền hàng là .*chênh .*AMIS ghi sổ đúng số thuế đã gửi/, t);
  }
  assert.deepEqual(pick((await run(make(13, USD, { ...R2, vat_amount_oc: 600 }))).d[0], "vat_amount_oc", "vat_amount"), [600, 15e6]);
  assert.deepEqual(pick((await run(make(13, USD, { ...R2, vat_amount: 15e6 }))).d[0], "vat_amount_oc", "vat_amount"), [600, 15e6]);
  assert.deepEqual(lech(await run(make(13, USD, { ...R2, vat_amount_oc: 1000, vat_amount: 25e6 }))), []);
  await no(make(13, USD, { ...R2, vat_amount_oc: 600, vat_amount: 25e6 }), /vat_amount đang ghi 25\.000\.000, tính lại từ vat_amount_oc và tỷ giá là 15\.000\.000/);
  await no(make(13, {}, { ...R2, vat_amount_oc: 1000, vat_amount: 600 }), /tính lại từ vat_amount_oc/);
  for (const vat_rate of [0, -1]) await no(make(13, {}, { ...R2, vat_rate, vat_amount_oc: 5, vat_amount: 5 }), /thuế suất 0%|không chịu thuế/);
  await no(make(13, {}, { ...R2, vat_amount_oc: 10002, vat_amount: 10002 }), /lớn hơn tiền hàng/);
  await no(make(13, {}, [R2, { ...R2, unit_price: 0, is_promotion: true, vat_amount_oc: 100, vat_amount: 100 }]), /khuyến mại.*tiền thuế 100/);
  assert.match((await run(make(18, { reftype: 318 }, { ...NK, vat_amount_oc: 1040, vat_amount: 1040 }))).notes, /tính lại từ thuế suất 10% là 1\.100, chênh 60\. Chỉ giữ khi đúng tờ khai/);
});
test("soat lan hai: phi truoc hai quan ghi mot khoan o ca hai o thi chan, hai khoan khac nhau thi cong", async () => {
  const oc = "import_charge_before_custom_amount_oc", main = "import_charge_before_custom_amount_main_currency", h = { reftype: 318, ...USD };
  for (const x of [{ [oc]: 100, [main]: 2500000 }, { [oc]: 100, [main]: 2500000, import_charge_amount: 2500000 }, { [oc]: 100, [main]: 2400000, import_charge_exchange_rate: 24000 }, { [oc]: 100, [main]: 2510000 }]) await no(make(18, h, { ...NK, ...x }), /Có phải cùng một khoản không/);
  assert.deepEqual(pick((await run(make(18, h, { ...NK, [oc]: 100, [main]: 5000 }))).d[0], "import_charge_amount", "import_tax_rate_price"), [2505000, 252505000]);
  assert.equal((await run(make(18, h, { ...NK, [oc]: 100 }))).d[0][main], undefined);
});
test("soat lan hai: ty gia hai quan lech qua 10% canh bao, qua 50% chan; FOB, gia tinh thue qua 20% chan", async () => {
  const h = { reftype: 318, ...USD }, go = (x) => run(make(18, h, { ...NK, ...x }));
  for (const x of [1, 2400, 250000, 12000, 38000]) await no(make(18, h, { ...NK, import_charge_exchange_rate: x }), /tỷ giá hải quan.*lệch quá 50%/);
  for (const x of [22000, 28000]) assert.match((await go({ import_charge_exchange_rate: x })).notes, /tỷ giá hải quan.*lệch 12% .*đang tính theo tỷ giá hải quan này/);
  assert.deepEqual(lech(await go({ import_charge_exchange_rate: 24000 })), []);
  for (const k of ["fob_amount", "import_tax_rate_price"]) { await no(make(18, h, { ...NK, [k]: 25e7 * 0.75 }), new RegExp(`${k} đang ghi`)); assert.match((await go({ [k]: 25e7 * 0.85 })).notes, new RegExp(`${k} đang ghi .*chênh 37\\.500\\.000\\. Thuế nhập khẩu, thuế GTGT đang tính theo số này`)); }
  assert.match((await go({ import_tax_amount: 35e6 })).notes, /import_tax_amount đang ghi 35\.000\.000.*thuế bổ sung, thuế tuyệt đối/);
  await no(make(18, h, { ...NK, import_tax_amount: 1e6 }), /Thuế tuyệt đối thì giữ import_tax_amount, bỏ import_tax_rate/);
  for (const x of [{ import_tax_rate: undefined, import_tax_amount: -500 }, { freight_amount: -500 }, { environmental_tax_amount: -1 }]) await no(make(18, h, { ...NK, ...x }), /không được âm/);
  await no(make(18, { total_freight_amount: -500 }, R2), /không được âm/);
  const env = await go({ environmental_tax_amount: 1e6 }); assert.deepEqual(pick(env.d[0], "vat_amount", "inward_amount"), [276e5, 276e6]); // (250tr + 25tr + 1tr) x 10%
});
test("soat lan hai: tong quy doi ngoai te lech theo so dong va ty gia; chiet khau lam tron tren hoa don", async () => {
  const L = Array.from({ length: 4 }, () => ({ ...R2, quantity: 1, unit_price: 12.35, discount_rate: 5 })); // moi dong 0,6175 thanh 0,62
  const tong = { total_discount_amount_oc: 2.47, total_discount_amount: 61750, total_vat_amount: 117325, total_amount: 1290575 };
  assert.deepEqual(lech(await run(make(13, { ...USD, discount_type: 1, ...tong }, L))), []);
  await no(make(13, { ...USD, discount_type: 1, total_discount_amount: 63000 }, L), /total_discount_amount .*đang ghi 63\.000/);
  assert.match((await run(make(13, { ...USD, discount_type: 1, total_amount: 1300000 }, L))).notes, /total_amount .*chênh/);
  await no(make(16, { ...USD, total_discount_amount_oc: 2.47, total_discount_amount: 90000 }, L), /total_discount_amount đang ghi 90\.000/);
  const big = { ...R2, quantity: 1, unit_price: 1e7 };
  assert.match(lech(await run(make(13, { discount_type: 1 }, { ...big, discount_rate: 33.3, discount_amount_oc: 3333333 }))).join(), /đã làm tròn thì giữ/); // cho qua, chi nhac
  await no(make(13, { discount_type: 1 }, { ...big, discount_rate: 33.3, discount_amount_oc: 3343333 }), /discount_amount_oc đang ghi/);
  for (const x of [10, 1000]) assert.deepEqual(lech(await run(make(13, { discount_type: 3, discount_rate_voucher: x, total_discount_amount_oc: 1000 }, R2))), []);
  await no(make(13, { discount_type: 3, discount_rate_voucher: 20, total_discount_amount_oc: 1000 }, R2), /không khớp tổng/);
  const ten = Array.from({ length: 10 }, () => ({ ...R2, discount_amount_oc: 51 }));
  assert.deepEqual(lech(await run(make(13, { discount_type: 3, total_discount_amount_oc: 505 }, ten))), []);
  await no(make(13, { discount_type: 3, total_discount_amount_oc: 480 }, ten), /khác tổng chiết khấu các dòng/);
  assert.match((await run(make(13, { discount_type: 1, discount_rate_voucher: 5 }, { ...R2, discount_rate: 10 }))).notes, /tỷ lệ 5% ở đầu phiếu là 500.*AMIS lấy theo dòng/);
  assert.deepEqual(lech(await run(make(13, { discount_type: 1, discount_rate_voucher: 10 }, { ...R2, discount_rate: 10 }))), []);
  for (const [h, x] of [[{ discount_type: 2, discount_rate_voucher: 10 }, {}], [{ discount_type: 1 }, { discount_rate: 10 }]]) {
    assert.equal((await run(make(13, { ...USD, ...h }, { ...R2, ...x, discount_amount: 25e6 }))).d[0].discount_amount_oc, 1000);
    await no(make(13, { ...USD, ...h }, { ...R2, ...x, discount_amount: 9e6 }), /discount_amount đang ghi 9\.000\.000/);
  }
  await no(make(13, { ...USD, discount_type: 1 }, { ...R2, discount_amount: 25e6 }), /thiếu discount_amount_oc/);
});
test("soat lan hai: don gia in tron, dich vu khong so luong, gop canh bao nhieu dong", async () => {
  assert.match((await run(make(13, {}, { ...R2, quantity: 1000, unit_price: 12, amount_oc: 12450 }))).notes, /đang ghi 12\.450, tính lại là 12\.000, chênh 450/);
  await no(make(13, {}, { ...R2, quantity: 1000, unit_price: 12, amount_oc: 12600 }), /không bằng số lượng nhân đơn giá/);
  const none = { ...R2, quantity: undefined, unit_price: undefined, amount_oc: 1000 };
  await run(make(13, {}, { ...none, inventory_item_code: "DV" })); await no(make(13, {}, none), /chưa ghi số lượng/);
  const n = (await run(make(18, { reftype: 318, total_amount: 1 }, Array.from({ length: 8 }, () => ({ ...NK, fob_amount: 9000, import_tax_amount: 890, vat_amount_oc: 980, vat_amount: 980 }))))).notes.split("\n").filter((l) => /CẢNH BÁO|mục khác/.test(l));
  assert.match(n[0], /total_amount .*đang ghi 1,/); assert.match(n[1], /fob_amount cần kiểm tra ở 8 dòng \(dòng 1, 2, 3, 4, 5, 6, 7, 8\), tổng chênh 8\.000\. Dòng 1: /); assert.ok(!n.some((l) => /mục khác/.test(l)));
  assert.match((await run(make(13, {}, Array.from({ length: 3 }, () => ({ ...R2, vat_account: undefined }))))).notes, /Chứng từ #1 › dòng 1, 2, 3: có tiền thuế nhưng thiếu vat_account/);
});
test("soat lan ba: hai quan ap gia tinh thue cao hon gia mua, hang mau 0 dong van chiu thue: cho qua, canh bao; ghi thap hon qua 20% thi chan", async () => {
  const nk = (h, d) => make("18", { reftype: 318, pu_invoice: undefined, ...h }, { quantity: 10, unit_price: 1000000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined, vat_account: undefined, import_tax_rate: 10, vat_rate: 10, ...d });
  const a = await run(nk({}, { import_tax_rate_price: 13000000, import_tax_amount: 1300000, vat_amount_oc: 1430000, vat_amount: 1430000 }));
  assert.deepEqual([a.d[0].import_tax_rate_price, a.d[0].import_tax_amount, a.d[0].vat_amount, a.d[0].vat_rate], [13000000, 1300000, 1430000, 10]);
  assert.match(a.notes, /import_tax_rate_price đang ghi 13\.000\.000.*10\.000\.000.*tờ khai hải quan/);
  const b = await run(nk({}, { import_tax_rate_price: 13000000 })); assert.deepEqual([b.d[0].import_tax_amount, b.d[0].vat_amount], [1300000, 1430000]); // thue tinh theo gia hai quan ap
  const c = await run(nk({}, { unit_price: 0, import_tax_rate_price: 5000000, import_tax_amount: 500000, vat_amount_oc: 550000, vat_amount: 550000 }));
  assert.deepEqual([c.d[0].import_tax_rate_price, c.d[0].import_tax_amount, c.d[0].vat_amount], [5000000, 500000, 550000]); assert.match(c.notes, /import_tax_rate_price/);
  await no(nk({}, { import_tax_rate_price: 7000000 }), /import_tax_rate_price đang ghi 7\.000\.000/);
  await no(nk({}, { vat_amount_oc: 1430000, vat_amount: 1430000 }), /áp giá tính thuế khác thì ghi giá đó vào import_tax_rate_price/); // cau loi chi duoc loi ra
});
test("soat lan ba: canh bao lech nhieu nhat nam dau, khong bi che boi phieu, dong lech it", async () => {
  const line = (over) => ({ quantity: 10, unit_price: 1000000, amount: undefined, amount_oc: undefined, vat_rate: 10, vat_amount_oc: 1000000 + over, vat_amount: 1000000 + over });
  const one = await run(make("13", {}, Array.from({ length: 12 }, (_, i) => line(i === 10 ? 5000000 : 2))));
  const first = one.notes.split("\n").find((x) => /tổng chênh/.test(x)); assert.match(first, /dòng 11,/); assert.match(first, /Dòng 11: .*5\.000\.000/); assert.match(first, /tổng chênh 5\.000\.022/);
  const body = make("13", {}, line(9000000)), many = { ...body, voucher: [] };
  for (let i = 0; i < 13; i++) many.voucher.push({ ...make("13", { org_refid: `66666666-6666-4666-8666-6666666666${10 + i}` }, line(i === 12 ? 9000000 : 10)).voucher[0] });
  assert.match((await prepareBody(SAVE, many, dict())).notes.find((x) => /^CẢNH BÁO/.test(x)), /Chứng từ #13\b.*9\.000\.000/);
});
test("soat lan ba: phi truoc hai quan hai o lech nhau van nhac; ty le mot so le lech dang ke thi canh bao; thue trai dau thi chan", async () => {
  const nk = await run(make("18", { reftype: 318, currency_id: "USD", exchange_rate: 25000, pu_invoice: undefined }, { quantity: 1, unit_price: 1000, amount: undefined, amount_oc: undefined, vat_amount: undefined, vat_amount_oc: undefined, vat_account: undefined, import_tax_rate: 10, import_charge_before_custom_amount_oc: 100, import_charge_before_custom_amount_main_currency: 2000000 }));
  assert.match(nk.notes, /AMIS cộng hai ô lại; cùng một khoản thì bỏ một ô/);
  const ck = (rate, cut) => make("13", { discount_type: 1 }, { quantity: 1, unit_price: 1000000000, amount: undefined, amount_oc: undefined, discount_rate: rate, discount_amount_oc: cut, vat_amount: undefined, vat_amount_oc: undefined });
  assert.match((await run(ck(2.5, 25490000))).notes, /discount_amount_oc đang ghi 25\.490\.000.*25\.000\.000/); await no(ck(2.5, 26000000), /discount_amount_oc/);
  assert.doesNotMatch((await run(ck(2.5, 25000000))).notes, /discount_amount_oc đang ghi/);
  await no(make("13", {}, { quantity: 1, unit_price: 10000, amount: undefined, amount_oc: undefined, vat_rate: 10, vat_amount_oc: -1000, vat_amount: -1000 }), /trái dấu với tiền hàng/);
});
