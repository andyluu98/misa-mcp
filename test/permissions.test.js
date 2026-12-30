// Bang quyen: moi API phai duoc xep nghiep vu; body quyet dinh loai; mac dinh cam.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ROOT } from "./helpers.js";
process.env.MISA_ENV_FILE = "khong-co.env";
const { DEFAULT_ROLES: R, ENDPOINT_SCOPE, SCOPES, TYPE_TABLES, bodyRequirements, authorizeCall, endpointAllowed, validateRoles, hidePrices, PermissionError, actionOf } = await import("../src/permissions.js");
const cat = JSON.parse(fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8"));
const EPS = Object.entries(cat.products).flatMap(([c, p]) => p.endpoints.map((e) => ({ ...e, product: c })));
const by = (id) => EPS.find((e) => e.id === id);
const denied = (fn) => assert.throws(fn, PermissionError);

test("moi API trong danh muc deu co nghiep vu, khong thua dong nao", () => {
  assert.equal(EPS.length, 180);
  for (const e of EPS) assert.ok(ENDPOINT_SCOPE.has(e.id), `${e.id} chua xep`);
  assert.equal(ENDPOINT_SCOPE.size, EPS.length);
  for (const [id, s] of ENDPOINT_SCOPE) assert.ok(s.startsWith("@") || SCOPES[s], `${id}: ${s}`);
});
test("API khong goi duoc hoac API dang nhap deu la @auth; khong API nghiep vu nao bi xep nham", () => {
  for (const e of EPS) {
    const login = /\/(token|token\/2fa|token\/refresh|validateuser|jwttoken|Account|login-api|refreshtoken|two-factor-auth|resend-otp-auth|credentials|refresh-token)$/i.test(e.path) && !/publishing/.test(e.path);
    assert.equal(ENDPOINT_SCOPE.get(e.id) === "@auth", login || (e.callable === false && !/SignXML/.test(e.path)), `${e.id} ${e.path}`);
  }
});
test("bang loai khop voi ten nhom trong danh muc MISA", () => {
  const NAME = { "Đối tượng": "doi_tuong", "Nhóm đối tượng": "doi_tuong", "Vật tư hàng hóa": "hang_hoa", "Nhóm vật tư hàng hóa": "hang_hoa", "Đơn vị tính": "hang_hoa", Kho: "kho", "Hệ thống tài khoản": "tai_khoan", "Điều khoản thanh toán": "tai_khoan", "Cơ cấu tổ chức": "to_chuc", "Tài khoản ngân hàng": "ngan_hang", "Khoản mục chi phí": "chi_phi", "Công trình": "chi_phi",
    "Chi tiền mặt": "ct_thu_chi", "Thu tiền mặt": "ct_thu_chi", "Chi tiền gửi": "ct_thu_chi", "Thu tiền gửi": "ct_thu_chi", "Đơn mua hàng": "ct_mua_hang", "Mua dịch vụ": "ct_mua_hang", "Mua hàng nhập kho": "ct_mua_hang", "Trả lại hàng mua": "ct_mua_hang", "Giảm giá hàng mua": "ct_mua_hang", "Đơn đặt hàng": "ct_ban_hang", "Chứng từ bán hàng": "ct_ban_hang", "Hóa đơn bán hàng": "ct_ban_hang", "Trả lại hàng bán": "ct_ban_hang", "Giảm giá hàng bán": "ct_ban_hang", "Chứng từ khác": "ct_khac", "Chuyển kho": "ct_kho", "Kiểm kê kho": "ct_kho", "Xuất kho": "ct_kho", "Nhập kho": "ct_kho" };
  let n = 0;
  for (const e of EPS) {
    if (!/^(Danh mục|Chứng từ) \/ /.test(e.group) || !["AMISKT", "ASP"].includes(e.product)) continue;
    const b = JSON.parse(e.body_example);
    const need = bodyRequirements(e.path, { ...b, ...(b.voucher ? { dictionary: undefined } : {}) });
    const want = NAME[e.group.split(" / ")[1]];
    assert.ok(want, e.group);
    for (const [, s] of need) assert.equal(s, want, `${e.id} ${e.group}`);
    n++;
  }
  assert.ok(n >= 60, String(n));
});

const call = (role, id, over = {}) => { const e = by(id); return authorizeCall(R[role], { code: e.product, method: e.method, path: e.path, matches: [e], body: e.body_example ? JSON.parse(e.body_example) : undefined, read: e.read === true, ...over }); };
test("ke toan truong gui duoc moi chung tu mau cua MISA (khong chan nham reftype, khoi con)", () => {
  let n = 0;
  for (const e of EPS.filter((x) => /\/save$/.test(x.path))) { authorizeCall(R["ke-toan-truong"], { code: e.product, method: e.method, path: e.path, matches: [e], body: { voucher: JSON.parse(e.body_example).voucher }, read: false }); n++; }
  assert.equal(n, 38);
});
test("phieu xuat kho mang ma ban hang, hoac kem hoa don: bi chan", () => {
  for (const x of [{ reftype: 3530 }, { reftype: "3530" }, { RefType: 2022 }, { reftype: [2022] }, { sa_invoice: {} }, { Detail: [] }, { detail: [{ reftype: 3530 }] }, { detail: [{ sa_invoice: { a: 1 } }] }, { detail: [{ x: [1] }] }, { sa_invoice: "{}" }, { detail: "[]" }, { detail: [{ voucher_type: 4 }] }, { refno: "A", RefNo: "B" }]) denied(() => call("thu-kho", "AMISKT:40", { body: { voucher: [{ voucher_type: 8, ...x }] } }));
  call("thu-kho", "AMISKT:40", { body: { voucher: [{ voucher_type: 8, reftype: 2022, detail: [{}] }] } });
});
const V = (t) => ({ voucher: [{ voucher_type: t }] });
test("thu kho: xem kho, ton; ghi chung tu kho; khong cong no, khong thu chi", () => {
  authorizeCall(R["thu-kho"], { code: "AMISKT", method: "POST", path: "/amiskt/v1/get_list_inventory_balance", matches: [by("AMISKT:44")], body: {}, read: true });
  for (const t of [7, 8, 9, 19, "7"]) call("thu-kho", "AMISKT:40", { body: V(t) });
  for (const t of [1, 3, 4, 5, 6, 10, 11, 12, 13, 14, 16, 17, 18, 20, 21]) denied(() => call("thu-kho", "AMISKT:40", { body: V(t) }));
  denied(() => authorizeCall(R["thu-kho"], { code: "AMISKT", method: "POST", path: "/amiskt/v1/get_list_acc_obj_debt", matches: [by("AMISKT:46")], body: {}, read: true }));
  denied(() => call("thu-kho", "AMISKT:43", { body: V(7) }));
});
test("id API khong quyet dinh quyen: goi API Kho nhung body xin Doi tuong", () => {
  denied(() => call("thu-kho", "AMISKT:14", { body: { data_type: 1 } }));
  denied(() => call("thu-kho", "AMISKT:14", { body: { data_type: "1" } }));
});
test("lach bang khoa khac hoa thuong, loai viet la, tron nhieu chung tu, danh muc kem theo", () => {
  const bad = [
    { data_type: 3, Data_Type: 1 }, { DATA_TYPE: 3 }, { data_type: 3.5 }, { data_type: "03" }, { data_type: [3] }, { data_type: "3 " }, { data_type: null }, {}, { data_type: 3, x: 1 }, { data_type: 99 }, { data_type: "constructor" }, [{ data_type: 3 }],
  ];
  for (const body of bad) denied(() => call("thu-kho", "AMISKT:14", { body }));
  const badW = [
    { voucher: [{ voucher_type: 7 }, { voucher_type: 4 }] }, { voucher: [{ voucher_type: 7, Voucher_Type: 4 }] }, { voucher: [{ voucher_type: 7, "voucher_type ": 4 }] }, { voucher: [{ voucher_type: 7, "ｖoucher_type": 4 }] },
    { voucher: [{ voucher_type: 7 }], Voucher: [{ voucher_type: 4 }] }, { voucher: [{ voucher_type: 7 }], dictionary: [{ dictionary_type: 1 }] }, { voucher: { 0: { voucher_type: 7 } } }, { voucher: [] }, { voucher: [null] }, { voucher: [[{ voucher_type: 4 }]] }, {},
  ];
  for (const body of badW) denied(() => call("thu-kho", "AMISKT:40", { body }));
});
test("doi ma cong ty khac bi chan voi moi vai tro", () => {
  denied(() => call("giam-doc", "AMISKT:46", { body: { org_company_code: "cong-ty-khac", data_type: 0 } }));
  denied(() => call("giam-doc", "AMISKT:46", { body: { Org_Company_Code: "cong-ty-khac", data_type: 0 } }));
});
test("giam doc: xem moi API nghiep vu, khong ghi API nao", () => {
  for (const e of EPS) {
    const s = ENDPOINT_SCOPE.get(e.id);
    assert.equal(endpointAllowed(R["giam-doc"], e), s !== "@auth" && e.read === true, `${e.id} ${e.path}`);
  }
});
test("chi ke toan truong phat hanh hoa don; ke toan vien tao nhap", () => {
  for (const [role, ok] of [["giam-doc", false], ["ke-toan-truong", true], ["ke-toan-vien", false], ["thu-kho", false], ["kinh-doanh", false]]) {
    for (const id of ["MEINVOICE:6", "MEINVOICE:8", "MEINVOICE:10", "MEINVOICE:11", "MEINVOICE:15", "MEINVOICE:19"]) assert.equal(endpointAllowed(R[role], by(id)), ok, `${role} ${id}`);
  }
  assert.equal(endpointAllowed(R["ke-toan-vien"], by("MEINVOICE:25")), true);
  assert.equal(endpointAllowed(R["ke-toan-vien"], by("MEINVOICE:31")), false);
});
test("kinh doanh: CRM khach hang va don hang, khong xoa, khong cong no", () => {
  const r = R["kinh-doanh"];
  for (const id of ["AMISCRM:14", "AMISCRM:17", "AMISCRM:18", "AMISCRM:23", "AMISCRM:24", "AMISKT:44"]) assert.equal(endpointAllowed(r, by(id)), true, id);
  for (const id of ["AMISCRM:19", "AMISCRM:25", "AMISCRM:5", "AMISCRM:33", "AMISKT:46", "AMISKT:9", "MEINVOICE:16"]) assert.equal(endpointAllowed(r, by(id)), false, id);
});
test("khong vai tro mau nao duoc ky so hay gui tai lieu ky", () => {
  for (const r of Object.values(R)) for (const e of EPS.filter((x) => ["ESIGN", "WESIGN"].includes(x.product) && actionOf(x) !== "xem")) assert.equal(endpointAllowed(r, e), false, e.id);
});
test("tep vai tro: chan go sai, chan '*' cho quyen ghi", () => {
  validateRoles(R);
  for (const bad of [{}, [], null, { a: { ten: "A", ghi: ["*"] } }, { a: { ten: "A", xem: ["khong_co"] } }, { a: { ten: "A", xem: "*" } }, { "A B": { ten: "A" } }, { a: { xem: [] } }, { a: { ten: "A", gi: [] } }, { a: { ten: "A", an_gia: "false" } }, { a: { ten: "A", xem: ["constructor"] } }]) assert.throws(() => validateRoles(bad));
});
test("an gia mua, gia von nhung giu gia ban va so luong", () => {
  const v = hidePrices({ Data: [{ inventory_item_code: "H1", quantity: 5, unit_price: 9, sale_price1: 12, amount_balance: 45, nested: { main_unit_cost: 1, name: "x" } }] });
  assert.deepEqual(hidePrices({ a: '[{"unit_price":1,"n":2}]', b: '{hong "unit_price":5' }), { a: [{ n: 2 }], b: "[đã ẩn]" });
  assert.deepEqual(hidePrices({ a: JSON.stringify(JSON.stringify({ unit_price: 1, n: 2 })), b: '"ghi chú"' }), { a: { n: 2 }, b: '"ghi chú"' });
  // Ten truong that cua AMIS Ke toan (doi chieu ngay 30/12/2026)
  assert.deepEqual(hidePrices({ unit_price: 1, fixed_unit_price: 1, purchase_last_unit_price: 1, purchase_discount_rate: 1, discount_value: 1, inventory_item_cost_method: 1, purchase_description: "a", sale_price1: 2, minimum_stock: 3 }), { purchase_description: "a", sale_price1: 2, minimum_stock: 3 });
  assert.deepEqual(hidePrices({ purchased_price: 1, unit_cost: 2, price: 3, total: 4, buyer_name: "A" }, true), { price: 3, total: 4, buyer_name: "A" });
  assert.deepEqual(v, { Data: [{ inventory_item_code: "H1", quantity: 5, sale_price1: 12, nested: { name: "x" } }] });
});
test("moi loai trong bang deu tro toi nghiep vu co that", () => { for (const t of Object.values(TYPE_TABLES)) for (const s of Object.values(t)) assert.ok(SCOPES[s]); });
