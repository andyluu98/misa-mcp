// Phu kien hoi quy cho amiskt-validate.js: tung luat kiem tra truoc khi ghi AMIS Ke toan.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ROOT } from "./helpers.js";

const { validateAmisktWrite, AMISKT_SCHEMA_INFO } = await import("../src/amiskt-validate.js");
const SCHEMA = JSON.parse(fs.readFileSync(`${ROOT}/src/amiskt-schema.json`, "utf8"));
const SAVE = "/amiskt/v1/save";
const DICT = "/amiskt/v1/save_dictionary";
const GUID = "4c5cdf97-4194-488d-9591-c1ea711882e5";
const BR = "aa7cc812-c271-4a7a-bb01-169a9ffad5a0";

// Chung tu ban hang hop le toi thieu (dua tren vi du chinh thuc cua MISA, da sua cac loi cua vi du).
function good() {
  const ex = JSON.parse(SCHEMA.vouchers.sa_voucher.body_example);
  const v = ex.voucher[0];
  v.voucher_type = 13;
  v.in_outward.branch_id = BR;
  v.in_outward.in_reforder = "2025-05-22 08:41:56.857";
  v.in_outward.refno_finance = 15;
  v.detail[0].quantity = 2;
  v.detail[0].unit_price = 100;
  v.detail[0].amount_oc = 200;
  v.detail[0].amount = 200;
  v.detail[0].vat_rate = 10;
  v.detail[0].vat_amount_oc = 20;
  v.detail[0].vat_amount = 20;
  Object.assign(v, { total_sale_amount_oc: 200, total_sale_amount: 200, total_vat_amount_oc: 20, total_vat_amount: 20, total_discount_amount_oc: 0, total_discount_amount: 0, total_amount_oc: 220, total_amount: 220 });
  return ex;
}
const run = (b, p = SAVE) => validateAmisktWrite(p, b);
const has = (arr, re) => arr.some((m) => re.test(m));

test("duong dan khong phai save/save_dictionary -> ok, khong kiem tra", () => {
  const r = validateAmisktWrite("/amiskt/v1/get_dictionary", null);
  assert.deepEqual(r, { ok: true, errors: [], warnings: [] });
  assert.equal(validateAmisktWrite(undefined, {}).ok, true);
});

test("chung tu hop le -> ok, khong loi (mau de sua cac test bien the)", () => {
  const r = run(good());
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
});

test("body khong phai object / thieu mang voucher / mang rong -> loi", () => {
  assert.equal(run(null).ok, false);
  assert.ok(has(run("x").errors, /Body không phải/));
  assert.ok(has(run({ org_company_code: "A" }).errors, /Thiếu mảng "voucher"/));
  assert.ok(has(run({ org_company_code: "A", voucher: [] }).errors, /Thiếu mảng "voucher"/));
  assert.ok(has(run({ org_company_code: "A", dictionary: [] }, DICT).errors, /Thiếu mảng "dictionary"/));
});

test("thieu org_company_code chi la canh bao (lop bao ve tu dien)", () => {
  const b = good();
  delete b.org_company_code;
  const r = run(b);
  assert.equal(r.ok, true);
  assert.ok(has(r.warnings, /org_company_code/));
});

test("chung tu thieu branch_id -> LOI (AMIS bo qua am tham)", () => {
  const b = good();
  delete b.voucher[0].branch_id;
  const r = run(b);
  assert.equal(r.ok, false);
  assert.ok(has(r.errors, /thiếu branch_id/));
});

test("voucher_type thieu / la / khong phai doi tuong -> loi", () => {
  let b = good();
  delete b.voucher[0].voucher_type;
  assert.ok(has(run(b).errors, /thiếu voucher_type/));
  b = good();
  b.voucher[0].voucher_type = 9999;
  assert.ok(has(run(b).errors, /voucher_type 9999 không có trong tài liệu/));
  b = good();
  b.voucher = [null];
  assert.ok(has(run(b).errors, /không phải đối tượng JSON/));
});

test("thieu detail / detail rong -> loi; qua 500 dong -> loi", () => {
  let b = good();
  delete b.voucher[0].detail;
  assert.ok(has(run(b).errors, /thiếu detail/));
  b = good();
  b.voucher[0].detail = [];
  assert.ok(has(run(b).errors, /thiếu detail/));
  b = good();
  const row = b.voucher[0].detail[0];
  b.voucher[0].detail = Array.from({ length: 501 }, () => ({ ...row }));
  const r = run(b);
  assert.ok(has(r.errors, /501 dòng chi tiết, vượt giới hạn 500/));
  b.voucher[0].detail.pop();
  assert.ok(!has(run(b).errors, /vượt giới hạn/), "dung 500 dong thi duoc");
});

test("kieu du lieu sai: GUID, so nguyen, so thap phan, bool, ngay", () => {
  const b = good();
  const v = b.voucher[0];
  v.org_refid = "khong-phai-guid";
  v.reftype = "abc";
  v.is_sale_with_outward = "true";
  v.posted_date = "khong phai ngay";
  v.detail[0].quantity = "nhieu";
  const r = run(b);
  assert.equal(r.ok, false);
  assert.ok(has(r.errors, /"org_refid" không phải GUID/));
  assert.ok(has(r.errors, /"reftype" phải là số nguyên/));
  assert.ok(has(r.errors, /"is_sale_with_outward" phải là true\/false/));
  assert.ok(has(r.errors, /"posted_date" không đọc được thành ngày giờ/));
  assert.ok(has(r.errors, /"quantity" phải là số/));
});

test("enum la chi la canh bao; vat_rate ngoai ma thue chi canh bao", () => {
  let b = good();
  b.voucher[0].reftype = 1234;
  let r = run(b);
  assert.ok(has(r.warnings, /"reftype" = 1234 không nằm trong danh sách/));
  assert.ok(!has(r.errors, /reftype/));
  b = good();
  b.voucher[0].detail[0].vat_rate = 7;
  r = run(b);
  assert.ok(has(r.warnings, /vat_rate = 7 không thuộc mã thuế suất/));
});

test("co vat_rate ma thieu vat_amount / vat_amount_oc -> loi; vat_rate = -3 thieu other_vat_rate -> loi", () => {
  let b = good();
  delete b.voucher[0].detail[0].vat_amount;
  delete b.voucher[0].detail[0].vat_amount_oc;
  const r = run(b);
  assert.ok(has(r.errors, /thiếu vat_amount \(/));
  assert.ok(has(r.errors, /thiếu vat_amount_oc/));
  b = good();
  b.voucher[0].detail[0].vat_rate = -3;
  assert.ok(has(run(b).errors, /thiếu other_vat_rate/));
  b.voucher[0].detail[0].other_vat_rate = 3;
  assert.ok(!has(run(b).errors, /other_vat_rate/));
});

test("vat_amount lech amount x vat_rate -> canh bao (khong chan)", () => {
  const b = good();
  b.voucher[0].detail[0].vat_amount = 50;
  b.voucher[0].total_vat_amount = 50;
  const r = run(b);
  assert.ok(has(r.warnings, /vat_amount 50 lệch so với amount × 10%/));
  assert.equal(r.ok, true);
});

test("dong khong phai mo ta thieu ca inventory_item_id lan code -> loi; dong mo ta (is_description) thi khong", () => {
  let b = good();
  delete b.voucher[0].detail[0].inventory_item_code;
  assert.ok(has(run(b).errors, /thiếu cả inventory_item_id lẫn inventory_item_code/));
  b = good();
  b.voucher[0].detail[0] = { is_description: true, description: "Ghi chú", sort_order: 0 };
  b.voucher[0].total_sale_amount_oc = 0; b.voucher[0].total_sale_amount = 0;
  b.voucher[0].total_vat_amount_oc = 0; b.voucher[0].total_vat_amount = 0;
  b.voucher[0].total_amount_oc = 0; b.voucher[0].total_amount = 0;
  const r = run(b);
  assert.ok(!has(r.errors, /inventory_item/), JSON.stringify(r.errors));
});

test("dong detail khong phai doi tuong -> loi", () => {
  const b = good();
  b.voucher[0].detail.push(5);
  assert.ok(has(run(b).errors, /dòng 2: không phải đối tượng JSON/));
});

test("amount_oc khac quantity x unit_price -> canh bao; exchange_rate = 1 ma amount khac amount_oc -> canh bao", () => {
  let b = good();
  b.voucher[0].detail[0].amount_oc = 999;
  b.voucher[0].detail[0].discount_amount_oc = 0;
  let r = run(b);
  assert.ok(has(r.warnings, /amount_oc 999 khác quantity × unit_price = 200/));
  b = good();
  b.voucher[0].detail[0].amount = 500;
  r = run(b);
  assert.ok(has(r.warnings, /exchange_rate = 1 nhưng amount \(500\) khác amount_oc \(200\)/));
});

test("tong detail.amount lech total_sale_amount (> 1 VND) -> LOI; lech <= 1 VND thi khong", () => {
  let b = good();
  b.voucher[0].total_sale_amount = 205;
  let r = run(b);
  assert.equal(r.ok, false);
  assert.ok(has(r.errors, /tổng detail\.amount ≠ total_sale_amount: 200 ≠ 205/));
  b = good();
  b.voucher[0].total_sale_amount_oc = 205;
  assert.ok(has(run(b).errors, /total_sale_amount_oc/));
  b = good();
  b.voucher[0].total_sale_amount = 200.9;
  assert.ok(!has(run(b).errors, /total_sale_amount/), "sai so <= 1 VND duoc chap nhan");
});

test("tong thue / chiet khau / total_amount lech chi la canh bao", () => {
  const b = good();
  b.voucher[0].total_vat_amount = 1000;
  b.voucher[0].total_vat_amount_oc = 1000;
  b.voucher[0].total_discount_amount = 300;
  b.voucher[0].total_discount_amount_oc = 300;
  b.voucher[0].total_amount = 7;
  b.voucher[0].total_amount_oc = 8;
  const r = run(b);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  for (const re of [/tổng detail\.vat_amount ≠ total_vat_amount/, /tổng detail\.vat_amount_oc/, /tổng detail\.discount_amount ≠ total_discount_amount/, /total_amount ≠ total_sale_amount \+/, /total_amount_oc ≠/]) assert.ok(has(r.warnings, re), String(re));
});

test("org_refno trung trong cung lo -> canh bao", () => {
  const b = good();
  b.voucher.push(JSON.parse(JSON.stringify(b.voucher[0])));
  const r = run(b);
  assert.ok(has(r.warnings, /org_refno trùng với chứng từ khác/));
  assert.equal(r.ok, true);
});

test("ban hang kem xuat kho: thieu in_outward -> loi; thieu truong bat buoc cua in_outward -> loi; in_outward thua -> canh bao", () => {
  let b = good();
  delete b.voucher[0].in_outward;
  assert.ok(has(run(b).errors, /is_sale_with_outward = true nhưng thiếu đối tượng in_outward/));
  b = good();
  delete b.voucher[0].in_outward.branch_id;
  assert.ok(has(run(b).errors, /in_outward: thiếu trường "branch_id"/));
  b = good();
  b.voucher[0].is_sale_with_outward = false;
  const r = run(b);
  assert.ok(has(r.warnings, /có in_outward nhưng is_sale_with_outward không phải true/));
  assert.equal(r.ok, true);
});

test("include_invoice = 1 ma khong co sa_invoice / inv_no -> canh bao; co sa_invoice thi kiem tra truong", () => {
  let b = good();
  b.voucher[0].include_invoice = 1;
  assert.ok(has(run(b).warnings, /include_invoice = 1/));
  b = good();
  b.voucher[0].include_invoice = 1;
  b.voucher[0].sa_invoice = {};
  const r = run(b);
  assert.ok(!has(r.warnings, /include_invoice = 1 \(nhận kèm/));
  assert.ok(r.warnings.some((m) => /sa_invoice: thiếu trường/.test(m)) || r.errors.some((m) => /sa_invoice: thiếu trường/.test(m)), "sa_invoice rong phai bi bao thieu truong");
});

test("dong dich vu (inventory_item_type = 2) dung reftype hang hoa -> canh bao goi y reftype dich vu", () => {
  const b = good();
  b.voucher[0].detail[0].inventory_item_type = 2;
  const r = run(b);
  assert.ok(has(r.warnings, /reftype = 3530 \(hàng hóa, dịch vụ\).*3570/));
});

test("loai chung tu khac (khong phai sa_voucher) van duoc kiem tra header + detail", () => {
  const key = Object.keys(SCHEMA.vouchers).find((k) => k === "ca_payment");
  assert.ok(key);
  const r = run({ org_company_code: "A", voucher: [{ voucher_type: SCHEMA.vouchers[key].voucher_type, branch_id: BR, detail: [{}] }] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length > 0 || r.warnings.length > 0);
});

test("danh muc: dictionary_type la -> loi; thieu branch_id -> loi; thieu ma/ten -> loi; id thay bang ma thi duoc", () => {
  let r = run({ org_company_code: "A", dictionary: [{ dictionary_type: 99 }] }, DICT);
  assert.ok(has(r.errors, /dictionary_type 99 không có trong tài liệu save_dictionary/));
  r = run({ org_company_code: "A", dictionary: [{ dictionary_type: 6, unit_name: "Cái", inactive: false }] }, DICT);
  assert.ok(has(r.errors, /thiếu branch_id/));
  assert.ok(!has(r.errors, /thiếu trường "unit_id"/), "unit_id chi la canh bao/duoc thay bang ten");
  r = run({ org_company_code: "A", dictionary: [{ dictionary_type: 6, branch_id: BR, inactive: false }] }, DICT);
  assert.ok(has(r.errors, /thiếu trường "unit_name"/));
  r = run({ org_company_code: "A", dictionary: [{ dictionary_type: 6, branch_id: BR, unit_name: "Cái", inactive: false }] }, DICT);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  r = run({ org_company_code: "A", dictionary: [null] }, DICT);
  assert.ok(has(r.errors, /không phải đối tượng JSON/));
});

test("danh muc: nhan nhan ban ghi (ma) vao tieu de thong bao loi", () => {
  const r = run({ org_company_code: "A", dictionary: [{ dictionary_type: 3, inventory_item_code: "VT9" }] }, DICT);
  assert.ok(r.errors.some((m) => /Danh mục #1 \(.*VT9\)/.test(m)), JSON.stringify(r.errors));
});

test("AMISKT_SCHEMA_INFO liet ke day du chung tu va danh muc", () => {
  assert.ok(AMISKT_SCHEMA_INFO.vouchers.includes("sa_voucher"));
  assert.equal(AMISKT_SCHEMA_INFO.dictionaries[6], SCHEMA.dictionaries.unit.title);
});
