// AMIS CRM gia lap bam tai lieu AMISCRM.json: header bat buoc, body la mang, them moi tra `results`, sua tra `data` (danh sach), xoa tra `data` true/false.
// Tai lieu khong noi dang "khong tim thay" nen cho chon: M.none = "rong" | "null" | "obj" | "rong_obj" | "404" | "404trong" | "fail" | "blank".
import { g } from "./limits-fixture.js";
export const APP = "crmapp", KEY = "BI-MAT-crm-key-123";
export const AN = "Nguyễn Văn An", BINH = "Trần Thị Bình";
export const CODE = { Products: "product_code", Contacts: "contact_code", Customers: "account_number", SaleOrders: "sale_order_no", Stocks: "stock_code" };
export const M = {};
export function resetM() {
  const own = (o) => ({ owner_name: o, organization_unit_name: "PKD", is_public: false });
  Object.assign(M, {
    none: "rong", down: null, first: 1, next: 9000, sent: [], reject: () => null, hits: [], caseless: true, errors: 0,
    data: {
      Products: [{ id: 1, async_id: g(601), product_code: "SP1", product_name: "Thép", unit_price: 1000 }, { id: 2, async_id: g(602), product_code: "SP 2 & 3", product_name: "Tôn" }],
      Contacts: [{ id: 11, contact_code: "LH1", contact_name: "Lê Hà", account_name: "KH1", ...own(AN) }, { id: 12, contact_code: "LH2", account_name: "KH2", ...own(BINH) }],
      Customers: [{ id: 21, account_number: "KH1", account_name: "Công ty Một", ...own(AN) }, { id: 22, account_number: "KH2", account_name: "Công ty Hai", ...own(BINH) }, { id: 23, account_number: "KH 3&code=KH1", account_name: "Công ty Ba", ...own(AN) }],
      SaleOrders: [{ id: 31, sale_order_no: "DH1", account_name: "KH1", sale_order_product_mappings: [{ product_code: "SP1", stock_name: "KHO1", amount: 1 }], ...own(AN) }, { id: 32, sale_order_no: "DH2", account_name: "KH2", ...own(BINH) }],
      Stocks: [{ id: 41, async_id: g(701), stock_code: "KHO1", stock_name: "Kho Một", inactive: false }, { id: 42, async_id: g(702), stock_code: "KHO2", stock_name: "Kho Hai", inactive: false }],
    },
    ledger: { [g(701)]: [{ async_id: g(601), product_code: "SP1", main_stock_quantity: 5 }], [g(702)]: [{ async_id: g(602), product_code: "SP 2 & 3", main_stock_quantity: 7 }] },
  });
}
resetM();
const ok = (data, x) => ({ json: { success: true, code: "", data, ...x } });
const bad = (status, code) => ({ status, json: { success: false, code } });
const NONE = { rong: () => ok([]), null: () => ok(null), obj: () => ok({}), rong_obj: () => ({ json: {} }), 404: () => ({ status: 404, json: { success: false, code: "NotFound", user_msg: "Không tìm thấy bản ghi" } }), "404trong": () => ({ status: 404, text: "" }), fail: (v) => ({ json: { success: false, code: "NOT_FOUND", user_msg: `Không tìm thấy ${v}`, trace_id: Math.random() } }), blank: () => ok({ id: 0, account_number: null, account_name: "", is_public: false }) };
// Tra ve { status, json | text }.
export function mockCrm(req, body) {
  const u = new URL(req.url, "http://x"), m = /^\/amiscrm\/v1\/(\w+)(?:\/(id|code|product_ledger))?$/.exec(u.pathname), q = Object.fromEntries(u.searchParams);
  M.hits.push({ method: req.method, path: u.pathname, q, raw: req.url, body });
  if (!m || (m[1] !== "Account" && !CODE[m[1]])) return bad(404, "route");
  if (req.headers["api-key"] !== KEY) return bad(401, "api-key");
  if (m[1] === "Account") { const b = JSON.parse(body); return b.client_id === APP && b.client_secret === "BI-MAT-crm-code-123" ? ok("eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.chu-ky-gia-lap-123") : bad(401, "client"); }
  if (!/^Bearer eyJ/.test(req.headers.authorization || "") || req.headers.clientid !== APP) return bad(401, "InvalidToken");
  const down = M.down?.(req, u); if (down) return down;
  const [, res, sub] = m, rows = M.data[res], code = CODE[res];
  if (req.method === "GET") {
    if (sub === "product_ledger") {
      if (!q.page || !q.pageSize) return bad(400, "page");
      const l = q.stockID ? M.ledger[q.stockID] || [] : Object.values(M.ledger).flat(), i = (Number(q.page) - M.first) * Number(q.pageSize);
      return i < 0 ? bad(400, "page") : ok(l.slice(i, i + Number(q.pageSize)), { page_size: Number(q.pageSize), total_pages: 1, total_records: l.length, next_page: 0, previous_page: 0 });
    }
    if (sub) {
      const v = sub === "id" ? q.ids : q.code, norm = (x) => (M.caseless ? String(x).toLowerCase() : String(x));
      if (!v) return bad(400, sub);
      const hit = rows.filter((r) => (sub === "id" ? String(r.id) === v : norm(r[code]) === norm(v)));
      return hit.length ? ok(hit.length === 1 && M.single !== false ? hit[0] : hit) : NONE[M.none](v);
    }
    const size = Math.min(Number(q.pageSize || 10), 100), i = (Number(q.page ?? 1) - M.first) * size;
    return i < 0 ? bad(400, "page") : ok(rows.slice(i, i + size));
  }
  let l; try { l = JSON.parse(body); } catch { return bad(400, "json"); }
  if (!Array.isArray(l) || !l.length) return bad(400, "body phai la mang");
  M.sent.push({ method: req.method, res, sub, body: l });
  if (sub === "product_ledger") return ok(null);
  if (req.method === "DELETE") { const co = l.every((x) => rows.some((r) => String(r.id) === String(x))); if (co) M.data[res] = rows.filter((r) => !l.map(String).includes(String(r.id))); return ok(co); }
  const out = l.map((x, i) => {
    const err = M.reject(x, i);
    if (err) return { success: false, data: 0, validate_infos: [{ error_message: err, field_name: code }] };
    if (req.method === "POST") { const id = ++M.next; rows.push({ ...x, id }); return { success: true, data: id, validate_infos: [] }; }
    const r = rows.find((y) => String(y.id) === String(x.id));
    if (!r) return { success: false, data: 0, validate_infos: [{ error_message: "Không tồn tại", field_name: "id" }] };
    Object.assign(r, x, { id: r.id });
    return { success: true, data: r.id, validate_infos: [] };
  });
  const all = out.every((x) => x.success);
  return { json: { success: all, code: "", ...(req.method === "POST" ? { results: out } : { data: out }) } };
}
