// AMIS CRM gia lap: khach hang, lien he, don hang cua nhieu nguoi phu trach; kho va ton kho rieng cua CRM.
import { SECRET, g } from "./limits-fixture.js";
export const AN = "Nguyễn Văn An", BINH = "Trần Thị Bình";
export const K1 = { id: g(301), ma: "CRM_1", ten: "Kho CRM Một" }, K2 = { id: g(302), ma: "CRM_2", ten: "Kho CRM Hai" };
const RES = { Customers: ["account_number", "KH"], Contacts: ["contact_code", "LH"], SaleOrders: ["sale_order_no", "DH"] };
const stock = (k, n) => ({ id: n, async_id: k.id, stock_code: k.ma, stock_name: k.ten });
export const crm = {};
export function resetCrm() {
  // 12 trang 100 dong moi loai; dong thu 50 cua moi trang la cua An, con lai cua Binh.
  const make = (res) => Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, [RES[res][0]]: `${RES[res][1]}${i + 1}`, name: i % 100 === 49 ? `an-${i + 1}` : `${SECRET}-${i + 1}`, owner_name: i % 100 === 49 ? AN : BINH, is_public: true }));
  Object.assign(crm, {
    firstPage: 1, rows: Object.fromEntries(Object.keys(RES).map((r) => [r, make(r)])), stocks: [stock(K1, 1), stock(K2, 2)], ledgerFilter: true,
    ledger: [[K1, { async_id: g(401), product_code: "SP1", main_stock_quantity: 5, amount_summary: `${SECRET}-tong` }], [K2, { async_id: g(402), product_code: `${SECRET}-SP`, main_stock_quantity: 777 }]],
    wrap: (rows, total) => ({ success: true, code: 200, data: rows, total, TotalRecord: 777123 }), one: null, sent: [],
  });
}
resetCrm();
export function crmReply(url, body, method) {
  const u = new URL(url, "http://x"), m = /^\/amiscrm\/v1\/(\w+)(?:\/(id|code|product_ledger))?$/.exec(u.pathname);
  if (!m) return undefined;
  if (m[1] === "Account") return { success: true, code: 200, data: "stub-crm-token-1234567890" };
  const q = Object.fromEntries(u.searchParams), [, res, sub] = m;
  if (method !== "GET") { crm.sent.push({ method, res, sub, body: JSON.parse(body) }); return crm.answer ?? { success: true, data: [{ success: true, data: 9001 }] }; }
  const all = res === "Stocks" ? (sub === "product_ledger" ? crm.ledger.filter(([k]) => !crm.ledgerFilter || !q.stockID || k.id === q.stockID).map(([, r]) => r) : crm.stocks) : crm.rows[res] || [{ product_code: "SP", default_stock: `${SECRET}-kho` }];
  if (sub === "id" || sub === "code") {
    if (crm.one) return crm.one(all, q);
    const key = sub === "id" ? "id" : res === "Stocks" ? "stock_code" : RES[res]?.[0] ?? "product_code", want = String(q.ids ?? q.code).split(",");
    return crm.wrap(all.filter((r) => want.includes(String(r[key]))));
  }
  const page = Number(q.page) - crm.firstPage, size = Math.min(Number(q.pageSize || 10), 100);
  if (page < 0) return { success: false, error_message: "page" };
  return crm.wrap(crm.noPaging ? all.slice(0, size) : all.slice(page * size, (page + 1) * size), all.length);
}
