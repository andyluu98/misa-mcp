// MISA gia lap co kho va chi nhanh, tra loi theo ba kieu: loc dung, phot lo bo loc, tra dong khong co ma kho.
export const g = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const CN1 = { id: g(1), ma: "CN1", ten: "Chi nhánh Một" }, CN2 = { id: g(2), ma: "CN2", ten: "Chi nhánh Hai" };
export const A = { id: "00000000-0000-4000-8000-0000000000aa", ma: "KHO_A", ten: "Kho A" }, B = { id: g(12), ma: "KHO_B", ten: "Kho B" }, C = { id: g(13), ma: "KHO_C", ten: "Kho C" };
export const SECRET = "BIMAT"; // moi du lieu cua kho C va chi nhanh 2 mang dau nay; khong duoc xuat hien trong tra loi cho nguoi bi gioi han
const row = (k, cn) => ({ stock_id: k.id, stock_code: k.ma, stock_name: k.ten, branch_id: cn.id });
const STOCKS = [{ ...row(A, CN1) }, { ...row(B, CN1) }, { ...row(C, CN2), description: `${SECRET}-kho` }];
const BALANCE = [{ inventory_item_code: "VT1", quantity_balance: 5, ...row(A, CN1) }, { inventory_item_code: "VT1", quantity_balance: 6, ...row(B, CN1) }, { inventory_item_code: `${SECRET}-VT`, quantity_balance: 777, ...row(C, CN2) }];
const DEBT = [{ account_object_code: "KH1", debt_amount: 1, branch_id: CN1.id }, { account_object_code: `${SECRET}-KH`, debt_amount: 2, branch_id: CN2.id }];
const ORG = [{ organization_unit_id: g(90), organization_unit_code: "PKD", organization_unit_name: "Phòng kinh doanh", branch_id: CN1.id }, ...[CN1, CN2].map((c) => ({ organization_unit_id: c.id, organization_unit_code: c.ma, organization_unit_name: c.ten, branch_id: c.id }))];
const ITEMS = [{ inventory_item_code: "VT1", inventory_item_name: "Thép", closing_quantity: `${SECRET}-tong`, default_stock_id: C.id, units: JSON.stringify([{ unit_name: "Kg", stock_code: `${SECRET}-long` }]) }];
const low = (s) => String(s ?? "").toLowerCase();
export const misa = { mode: "dung", wrap: (rows) => ({ Success: true, Data: JSON.stringify(rows) }) };
export function reply(url, text) {
  const b = text ? JSON.parse(text) : {};
  const page = (l) => misa.wrap(l.slice(Number(b.skip || 0), Number(b.skip || 0) + Number(b.take || 1000)));
  const pick = (l) => {
    if (misa.mode === "dung") return l.filter((r) => (!b.stock_id || low(r.stock_id) === low(b.stock_id)) && (!b.branch_id || low(r.branch_id) === low(b.branch_id)));
    return misa.mode === "phot_lo" ? l : l.map(({ stock_id, stock_code, stock_name, branch_id, ...r }) => r);
  };
  if (/get_list_inventory_balance(_delete)?$/.test(url)) return page(pick(BALANCE));
  if (/get_list_acc_obj_debt$/.test(url)) return page(pick(DEBT));
  if (/get_dictionary(_delete)?$/.test(url)) return page({ 2: ITEMS, 3: pick(STOCKS), 6: ORG }[b.data_type] || [{ name: "x", data_type: b.data_type }]);
  if (/get_call_back|get_company/.test(url) || /amiscrm|meinvoice/i.test(url)) return { Success: true, Data: [{ x: SECRET }] };
}
