// MISA gia lap co kho va chi nhanh, tra loi theo ba kieu: loc dung, phot lo bo loc, tra dong khong co ma kho.
export const g = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const CN1 = { id: g(1), ma: "CN1", ten: "Chi nhánh Một" }, CN2 = { id: g(2), ma: "CN2", ten: "Chi nhánh Hai" };
export const A = { id: "00000000-0000-4000-8000-0000000000aa", ma: "KHO_A", ten: "Kho A" }, B = { id: g(12), ma: "KHO_B", ten: "Kho B" }, C = { id: g(13), ma: "KHO_C", ten: "Kho C" };
export const SECRET = "BIMAT"; // moi du lieu cua kho C va chi nhanh 2 mang dau nay; khong duoc xuat hien trong tra loi cho nguoi bi gioi han
const KHONG = "00000000-0000-0000-0000-000000000000"; // MISA that ghi id toan so 0 o truong khong dung
const row = (k, cn) => ({ from_stock_id: KHONG, to_stock_id: KHONG, stock_id: k.id, stock_code: k.ma, stock_name: k.ten, branch_id: cn.id });
const STOCKS = [{ ...row(A, CN1) }, { ...row(B, CN1) }, { ...row(C, CN2), description: `${SECRET}-kho` }];
// Dong ton kho dung dang MISA that (do 30/12/2026): khong co branch_id, chi nhanh nam o organization_unit_*.
export const ton = (k, cn, ma, sl) => ({ inventory_item_id: g(70), inventory_item_code: ma, inventory_item_name: "Vật tư", stock_id: k.id, stock_code: k.ma, stock_name: k.ten, organization_unit_id: cn.id, organization_unit_code: cn.ma, organization_unit_name: cn.ten, quantity_balance: sl, amount_balance: sl * 1000, unit_price: 1000 });
const BALANCE = [ton(A, CN1, "VT1", 5), ton(B, CN1, "VT1", 6), ton(C, CN2, `${SECRET}-VT`, 777)];
// Dong cong no dung dang MISA that (do 30/12/2026): khong co branch_id, chi nhanh nam o organization_unit_*; data_type 1 (phai tra) dang rong.
const no = (cn, ma, tien) => ({ account_object_id: g(80), account_object_code: ma, account_object_name: "Khách", organization_unit_id: cn.id, organization_unit_code: cn.ma, organization_unit_name: cn.ten, debt_amount: tien, invoice_debt_amount: 0 });
const DEBT = [no(CN1, "KH1", 1100000), no(CN2, `${SECRET}-KH`, 2)];
export const ORG = [{ organization_unit_id: g(91), organization_unit_code: "PKD2", organization_unit_name: `${SECRET}-phong`, branch_id: CN2.id }, { organization_unit_id: g(90), organization_unit_code: "PKD", organization_unit_name: "Phòng kinh doanh", branch_id: CN1.id }, ...[CN1, CN2].map((c) => ({ organization_unit_id: c.id, organization_unit_code: c.ma, organization_unit_name: c.ten, branch_id: c.id }))];
// Tai khoan ngan hang (data_type 8): MISA that chua co dong nao de do, nen thu ca hai cach ghi chi nhanh va dong khong ghi chi nhanh.
const bank = (n, so, x) => ({ bank_account_id: g(n), bank_account_number: so, bank_name: "NH", ...x });
export const BANKS = [bank(501, "TK1", { branch_id: CN1.id }), bank(502, "TK2", { branch_id: CN2.id }), bank(503, "TK3", { organization_unit_id: CN1.id }), bank(504, "TK4", { organization_unit_id: CN2.id }), bank(505, "TK5", {}), bank(506, "TK6", { branch_name: CN1.ten }), bank(507, "TK7", { organization_unit_id: g(90) })];
const ITEMS = [{ inventory_item_code: "VT1", inventory_item_name: "Thép", unit_id: g(80), unit_name: "Kg", closing_quantity: `${SECRET}-tong`, default_stock_id: C.id, units: JSON.stringify([{ unit_name: "Kg", stock_code: `${SECRET}-long` }]) }];
const low = (s) => String(s ?? "").toLowerCase();
export const misa = { mode: "dung", wrap: (rows) => ({ Success: true, Data: JSON.stringify(rows) }) };
export function reply(url, text) {
  const b = text ? JSON.parse(text) : {};
  const page = (l) => misa.wrap(l.slice(Number(b.skip || 0), Number(b.skip || 0) + Number(b.take || 1000)));
  const pick = (l) => {
    if (misa.mode === "dung") return l.filter((r) => (!b.stock_id || low(r.stock_id) === low(b.stock_id)) && (!b.branch_id || low(r.branch_id ?? r.organization_unit_id) === low(b.branch_id)));
    return misa.mode === "phot_lo" ? l : l.map(({ stock_id, stock_code, stock_name, branch_id, organization_unit_id, organization_unit_code, organization_unit_name, ...r }) => r);
  };
  if (/balance/.test(url) && b.stock_id && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(b.stock_id)) return { Success: false, ErrorMessage: "param is null" };
  if (/get_list_inventory_balance(_delete)?$/.test(url)) return page(pick(BALANCE));
  if (/get_list_acc_obj_debt$/.test(url)) return page(String(b.data_type) === "0" ? pick(DEBT) : []);
  if (/get_dictionary(_delete)?$/.test(url)) return page({ 2: ITEMS, 3: pick(STOCKS), 6: ORG, 8: BANKS }[b.data_type] || [{ name: "x", data_type: b.data_type }]);
  if (/get_call_back|get_company/.test(url) || /amiscrm|meinvoice/i.test(url)) return { Success: true, Data: [{ x: SECRET }] };
}
