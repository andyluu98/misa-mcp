// Gioi han tren AMIS CRM: khach hang, lien he, don hang theo nguoi phu trach (owner_name); kho va ton kho theo kho_crm.
// CRM khong co bo loc theo nguoi phu trach, nen may chu tu doc nhieu trang roi loc. Chua co du lieu CRM that de do: dang la thi hien rong hoac chan.
import { fold } from "./permissions.js";
import { isObj, empty, lower, deny, pick, eachObject } from "./limit-base.js";
import crypto from "node:crypto";

// So ten: chi bo qua khac biet ve dang Unicode, khoang trang, hoa thuong. Khong khop gan dung; ky tu an lam ten khac di.
export const sameName = (s) => String(s).normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const inTeam = (g, v) => typeof v === "string" && g.phu_trach.find((x) => sameName(x) === sameName(v));
const isOwnerKey = (k) => /owner/.test(fold(k));
// Dong cua nguoi trong danh sach: phai co owner_name va MOI truong chu so huu (ke ca trong doi tuong long nhau, JSON trong chuoi) deu khop. is_public khong tinh.
function owned(g, row) {
  if (!isObj(row)) return false;
  let ok = Object.entries(row).some(([k, v]) => fold(k) === "owner_name" && !empty(v));
  const done = eachObject(row, (o) => { for (const [k, v] of Object.entries(o)) if (isOwnerKey(k) && /name$/.test(fold(k)) && !empty(v) && !inTeam(g, v)) ok = false; }, /owner/);
  return ok && done;
}
const LIST = { customers: "khách hàng", contacts: "liên hệ", saleorders: "đơn hàng" };
const PATH = { customers: "Customers", contacts: "Contacts", saleorders: "SaleOrders", stocks: "Stocks" };
const CODE = { customers: "account_number", contacts: "contact_code", saleorders: "sale_order_no", stocks: "stock_code" };
const PAGE = 100, TURN = 10; // moi luot doc 10 trang, moi trang 100 dong
const MAX_ITEMS = 20; // moi ban ghi phai doc CRM de kiem, ca luc xem truoc lan truoc khi gui
const route = (path) => { const m = /^\/amiscrm\/v1\/([a-z]+)(?:\/(id|code|product_ledger))?\/*$/.exec(lower(path)); return m ? { res: m[1], sub: m[2] || "" } : null; };

export function crmSees(g, ep, scope) {
  if (ep.product !== "AMISCRM") return null;
  if (["crm_khach_hang", "crm_don_hang"].includes(scope)) return !!g.phu_trach || !g.kho;
  if (scope === "crm_kho") return g.kho_crm ? ep.read === true || /product_ledger$/.test(ep.path) : !g.kho;
  return !g.kho || !!g.cho_xem?.includes(scope);
}

// ---- Doc ----
function onlyQuery(g, query, allowed) {
  for (const k of Object.keys(query || {})) if (!allowed.includes(k)) throw deny(g, `Lệnh này chỉ nhận các tham số ${allowed.join(", ")}, viết đúng chữ hoa, chữ thường.`);
  return query || {};
}
// Doc theo luot: luot p = 10 trang CRM lien tiep. Khong bao gio tra tong so dong, so dong da bo hay vi tri dong trong danh sach ca cong ty.
function listPlan(g, res, query, keep, what, info) {
  const q = onlyQuery(g, query, ["page", "pageSize", "orderBy", "isDescending"]);
  const luot = empty(q.page) || Number(q.page) === 0 ? 1 : Number(q.page);
  if (!Number.isInteger(luot) || luot < 1 || luot > 10000) throw deny(g, "page phải là số nguyên dương.");
  const base = { ...Object.fromEntries(Object.entries(q).filter(([k]) => k !== "page")), pageSize: PAGE };
  return {
    query: q,
    // Tai lieu khong noi trang dau la 0 hay 1: luot dau doc tu trang 0, dong trung thi bo.
    pages: { count: TURN, make: (i) => ({ query: { ...base, page: (luot - 1) * TURN + i } }), fromZero: luot === 1 },
    show: (d, { het, loi, http } = {}) => {
      const rows = rowsOf(d);
      if (!rows) return { response: { success: false }, bo: 0, http, note: { ...info, loi: "CRM báo lỗi hoặc trả dữ liệu không đúng dạng nên không hiển thị." } };
      const mine = rows.filter(keep);
      return { response: { success: true, data: mine }, bo: rows.length - mine.length, http, note: {
        ...info, luot_doc: luot, con_nua: !het,
        ghi_chu: `Chỉ gồm ${what} thuộc phạm vi của tài khoản. ${het ? "Đã đọc hết danh sách." : `Mỗi lượt máy chủ đọc một phần danh sách của CRM rồi lọc; chưa đọc hết, gọi lại với page=${luot + 1} để đọc tiếp. Lượt không có dòng nào không có nghĩa là đã hết.`}`,
        loi: loi ? "Lượt này đọc dở dang vì CRM báo lỗi; có thể thiếu dòng." : undefined,
      } };
    },
  };
}
// Doc theo ID, theo ma. Ban ghi cua nguoi khac, ban ghi khong ton tai, du lieu la: tra loi GIONG HET nhau, ke ca ma HTTP.
function onePlan(g, res, sub, query, keep, info) {
  const key = sub === "id" ? "ids" : "code", q = onlyQuery(g, query, [key]);
  if (empty(q[key]) || String(q[key]).length > 200) throw deny(g, `Thiếu tham số ${key}.`);
  return { query: q, show: (d, { http } = {}) => {
    if ([0, 401, 403, 429].includes(http)) return { response: { success: false }, bo: 0, http, note: { ...info, loi: "Không gọi được CRM lúc này, thử lại sau." } };
    const rows = rowsOf(d) || [], mine = rows.filter(keep);
    return { response: { success: true, data: mine }, bo: rows.length - mine.length, http: 200, note: { ...info, ghi_chu: `Chỉ gồm bản ghi thuộc phạm vi của tài khoản. ${sub === "id" ? "ID" : "Mã"} không có trong kết quả nghĩa là không tồn tại hoặc ngoài phạm vi; hệ thống không phân biệt hai trường hợp này.` } };
  } };
}
// Danh sach dong trong tra loi cua CRM: mang, mot doi tuong, hoac rong. null = khong doc duoc.
export function rowsOf(d) {
  if (!isObj(d)) return Array.isArray(d) ? d : null;
  const keys = Object.keys(d).filter((k) => fold(k) === "data"), v = keys.length ? d[keys[0]] : undefined;
  if (keys.length > 1 || Object.entries(d).some(([k, x]) => fold(k) === "success" && [false, "false"].includes(x))) return null;
  return Array.isArray(v) ? v : empty(v) ? (keys.length ? [] : null) : isObj(v) ? [v] : null;
}

// ---- Ghi ----
const scalar = (v) => ["string", "number"].includes(typeof v);
const idText = (g, v) => { if (!scalar(v) || !/^[\w-]{1,64}$/.test(String(v))) throw deny(g, "ID bản ghi không hợp lệ."); return String(v); };
const exact = (row, key, v) => { const l = Object.entries(row).filter(([k]) => fold(k) === key); return l.length > 0 && l.every(([, x]) => scalar(x) && String(x) === v); };
function items(g, body) {
  if (!Array.isArray(body) || !body.length) throw deny(g, "Nội dung gửi phải là mảng các bản ghi.");
  if (body.length > MAX_ITEMS) throw deny(g, `Mỗi lệnh tối đa ${MAX_ITEMS} bản ghi vì hệ thống phải kiểm từng bản ghi trên CRM.`);
  return body;
}
function checkFields(g, it, label) {
  if (!isObj(it)) throw deny(g, `${label} phải là đối tượng JSON.`);
  let top = true;
  const done = eachObject(it, (o) => {
    for (const [k, v] of Object.entries(o)) {
      const name = k.slice(0, 40);
      if (!/^[a-z0-9_]+$/.test(k)) throw deny(g, `${label} có trường "${name}" không hợp lệ: tên trường chỉ gồm chữ thường không dấu, chữ số và dấu gạch dưới.`);
      if (empty(v)) continue;
      if (isOwnerKey(k) && !(top && k === "owner_name")) throw deny(g, `${label} có trường chủ sở hữu "${name}" không được phép. Chỉ dùng owner_name ở cấp ngoài cùng.`);
      if (/(^|_)id$/.test(k) && !(top && k === "id")) throw deny(g, `${label}.${name} trỏ tới bản ghi khác theo ID, hệ thống không kiểm được bản ghi đó thuộc ai. Bỏ trường này.`);
      // Don hang ghi kho: nguoi bi gioi han kho chi dung kho CRM duoc giao.
      if ((g.kho || g.kho_crm) && /stock|(^|_)kho(_|$)/.test(k) && !g.kho_crm?.some((p) => [p.ma, p.ten].includes(v))) throw deny(g, `${label}.${name} không thuộc kho CRM được phép.${g.kho_crm ? "" : " Tài khoản chưa được giao kho trên CRM (gioi-han --kho-crm)."}`);
    }
    top = false;
  }, /owner|stock|_id/);
  if (!done) throw deny(g, `${label} có nội dung không đọc được nên không kiểm được phạm vi.`);
}
function setOwner(g, it, label, create) {
  if (empty(it.owner_name)) {
    if (!create) { if (Object.hasOwn(it, "owner_name")) throw deny(g, `${label}: không được xóa trống owner_name.`); return it; }
    if (g.phu_trach.length === 1) return { ...it, owner_name: g.phu_trach[0] };
    throw deny(g, `${label} chưa ghi owner_name. Tài khoản phụ trách nhiều người nên phải ghi rõ một trong các tên được phép.`);
  }
  const name = inTeam(g, it.owner_name);
  if (!name) throw deny(g, `${label}: owner_name không thuộc danh sách người phụ trách được phép.`);
  return { ...it, owner_name: name };
}
// Lien ket tra duoc bang ma: khach hang cua don hang, khach hang tren hoa don, don hang cha.
const LINKS = { saleorders: [["account_name", "customers"], ["billing_account", "customers"], ["parent_name", "saleorders"]] };
function writePlan(g, res, method, body) {
  const rows = items(g, body);
  if (method === "DELETE") {
    const ids = rows.map((x) => idText(g, x));
    return { body, show: crmResult, check: async (get) => { for (const id of ids) await mustOwn(g, get, res, "id", id); } };
  }
  const create = method === "POST";
  const next = rows.map((it, i) => {
    const label = `Bản ghi ${i + 1}`;
    checkFields(g, it, label);
    if (create ? !empty(it.id) : empty(it.id)) throw deny(g, create ? `${label}: thêm mới không được ghi id. Muốn sửa bản ghi có sẵn thì dùng API sửa.` : `${label} thiếu id.`);
    if (!create) idText(g, it.id);
    return setOwner(g, it, label, create);
  });
  return { body: next, show: crmResult, check: async (get) => {
    for (const it of next) {
      if (!create) await mustOwn(g, get, res, "id", String(it.id));
      // Trung ma voi ban ghi cua nguoi khac: chua biet CRM co ghi de khong, nen khong gui.
      else if (!empty(it[CODE[res]])) {
        const r = await get(`/amiscrm/v1/${PATH[res]}/code`, { code: String(it[CODE[res]]) });
        if (r.rows?.some((x) => !owned(g, x))) throw deny(g, `Mã ${CODE[res]} này không dùng được. Hãy chọn mã khác.`);
      }
      for (const [k, to] of LINKS[res] || []) if (!empty(it[k])) await mustOwn(g, get, to, "code", String(it[k]), k);
    }
  } };
}
// Doc lai ban ghi hien tai: phai thay dung ban ghi do va thuoc nguoi duoc phep. Khong doc duoc = khong cho.
async function mustOwn(g, get, res, by, v, field) {
  const r = await get(`/amiscrm/v1/${PATH[res]}/${by}`, by === "id" ? { ids: v } : { code: v });
  const hit = (r.rows || []).filter((x) => isObj(x) && exact(x, by === "id" ? "id" : CODE[res], v));
  if (hit.length && hit.every((x) => owned(g, x))) return;
  const name = JSON.stringify(v.slice(0, 60));
  throw deny(g, field ? `${field}=${name}: không tìm thấy ${LIST[res]} có mã này trong phạm vi phụ trách. Trường ${field} phải ghi đúng ${CODE[res]} (mã), không ghi tên. Lệnh KHÔNG được gửi.` : `Không tìm thấy ${LIST[res]} có ID ${name} trong phạm vi phụ trách, hoặc CRM chưa trả lời được. Lệnh KHÔNG được gửi.`);
}
// Tra loi cua lenh ghi: { success, data (ID vua ghi), validate_infos }. Phan con lai bo.
function crmResult(d) {
  const plain = (v) => (typeof v === "string" ? (/[[{]/.test(v) ? undefined : v.slice(0, 300)) : v);
  const clean = (v, depth = 0) => {
    if (Array.isArray(v)) return depth > 3 ? undefined : v.slice(0, 200).map((x) => clean(x, depth + 1));
    if (!isObj(v)) return plain(v);
    return Object.fromEntries(Object.entries(v).filter(([k]) => ["success", "code", "data", "validate_infos", "error_message", "message", "field_name", "_error"].includes(k)).map(([k, x]) => [k, k === "data" && isObj(x) ? undefined : clean(x, depth + 1)]));
  };
  return { response: clean(d), bo: 0 };
}

// ---- Kho CRM ----
// Dong danh muc kho: dung ma va dung id (CRM co hai loai id: id so va async_id).
const crmStock = (l) => (r) => isObj(r) && l.some((p) => exact(r, "stock_code", p.ma) && ["id", "async_id"].some((k) => { const v = Object.entries(r).find(([x]) => fold(x) === k)?.[1]; return scalar(v) && lower(v) === lower(p.id); }));
export const crmStockId = (r) => [r?.async_id, r?.id].find((v) => scalar(v) && v !== "");
const LEDGER = new Set(["async_id", "product_code", "product_name", "product_category_name", "usage_unit_name", "main_stock_quantity", "stock_code", "stock_name"]);
// Tai lieu CRM: dong ton kho KHONG ghi thuoc kho nao, nen khong loc lai tung dong duoc. Thay vao do thu bo loc: hoi mot kho khong ton tai,
// CRM phai tra rong. Tra ra dong nao = CRM phot lo stockID => khong hien gi. Nho ket qua 10 phut.
const PROBE_MS = 600000;
const probes = new Map(); // dang id -> han dung ket qua dat
async function filterWorks(g, get, id) {
  const so = /^\d+$/.test(id), key = so ? "so" : "guid";
  if (probes.get(key) > Date.now()) return;
  const stockID = so ? String(crypto.randomInt(1e14, 2e14)) : crypto.randomUUID();
  const [p0, p1] = [await get("/amiscrm/v1/Stocks/product_ledger", { page: 0, pageSize: 1, stockID }), await get("/amiscrm/v1/Stocks/product_ledger", { page: 1, pageSize: 1, stockID })];
  if (p0.rows?.length || !p1.rows || p1.rows.length) throw deny(g, "Không xác nhận được CRM lọc tồn kho theo stockID, nên không hiển thị tồn kho CRM để tránh lộ số liệu của kho khác. Báo quản trị kiểm tra bằng lệnh thu-ket-noi.");
  probes.set(key, Date.now() + PROBE_MS);
}
function stockPlan(g, r, method, query, body) {
  const info = { kho_crm: g.kho_crm };
  if (method === "GET" && r.sub === "") return listPlan(g, r.res, query, crmStock(g.kho_crm), "kho", info);
  if (method === "GET" && r.sub !== "product_ledger") return onePlan(g, r.res, r.sub, query, crmStock(g.kho_crm), info);
  if (method === "GET") {
    const q = onlyQuery(g, query, ["page", "pageSize", "stockID"]), kho = pick(g, g.kho_crm, q.stockID, "stockID", "kho CRM");
    return { query: { ...q, stockID: kho.id }, check: (get) => filterWorks(g, get, kho.id), show: (d, { http } = {}) => {
      const rows = rowsOf(d);
      if (!rows) return { response: { success: false }, bo: 0, http, note: { kho, loi: "CRM báo lỗi hoặc trả dữ liệu không đúng dạng nên không hiển thị." } };
      const mine = rows.filter((x) => {
        let ok = isObj(x);
        const done = eachObject(x, (o) => { for (const [k, v] of Object.entries(o)) if (!empty(v) && /^stock_?(id|code)$/.test(fold(k)) && !(/code/.test(fold(k)) ? String(v) === kho.ma : lower(v) === lower(kho.id))) ok = false; }, /stock_?(id|code)/);
        return ok && done;
      });
      return { response: { success: true, data: mine.map((x) => Object.fromEntries(Object.entries(x).filter(([k, v]) => LEDGER.has(k) && !(v && typeof v === "object")))) }, bo: rows.length - mine.length, http, note: { kho, so_dong_da_bo: rows.length - mine.length, ghi_chu: "Chỉ hiện số lượng tồn của kho này; các số tổng hợp theo đơn hàng đã được bỏ vì không rõ có theo kho hay không." } };
    } };
  }
  if (method === "POST" && r.sub === "product_ledger") {
    const used = items(g, body).map((it, i) => {
      if (!isObj(it) || Object.keys(it).some((k) => !["product_code", "stock_code", "quantity"].includes(k))) throw deny(g, `Dòng ${i + 1} chỉ được gồm product_code, stock_code, quantity, viết đúng chữ thường.`);
      const p = g.kho_crm.find((x) => x.ma === it.stock_code);
      if (!p) throw deny(g, `Dòng ${i + 1}: stock_code không thuộc kho CRM được phép.`);
      return p;
    });
    return { body, show: crmResult, check: async (get) => {
      for (const p of new Set(used)) {
        const x = await get("/amiscrm/v1/Stocks/code", { code: p.ma }), hit = (x.rows || []).filter((y) => isObj(y) && exact(y, "stock_code", p.ma));
        if (hit.length !== 1 || !crmStock([p])(hit[0])) throw deny(g, `Kho ${p.ma} trên CRM đã đổi mã, bị xóa, đang dùng cho kho khác hoặc không đọc được. Lệnh KHÔNG được gửi. Nhờ quản trị kiểm tra và chạy lại lệnh gioi-han với --kho-crm.`);
      }
    } };
  }
  throw deny(g, "Tài khoản bị giới hạn kho CRM chỉ được xem kho, tồn kho và cập nhật số tồn trong kho được giao; không thêm, sửa, xóa danh mục kho.");
}

// undefined = phan nay cua CRM khong thuoc gioi han nao o day; noi goi quyet theo gioi han kho.
export function crmCall(g, { method, path, query, body }) {
  const r = route(path);
  if (!r) throw deny(g, "Chức năng CRM này chưa kiểm được theo phạm vi của tài khoản nên bị chặn.");
  if (LIST[r.res]) {
    if (!g.phu_trach) { if (g.kho) throw deny(g, `Tài khoản bị giới hạn theo kho nên chưa dùng được ${LIST[r.res]} trên CRM. Quản trị giao người phụ trách bằng lệnh gioi-han với --phu-trach thì dùng được phần do người đó phụ trách.`); return undefined; }
    const info = { phu_trach: g.phu_trach }, keep = (x) => owned(g, x);
    if (method === "GET") return r.sub ? onePlan(g, r.res, r.sub, query, keep, info) : listPlan(g, r.res, query, keep, LIST[r.res], info);
    if (r.sub || !["POST", "PUT", "DELETE"].includes(method)) throw deny(g, "Chức năng CRM này chưa kiểm được theo phạm vi của tài khoản nên bị chặn.");
    if (Object.keys(query || {}).length) throw deny(g, "Lệnh ghi trên CRM không nhận tham số trên đường dẫn.");
    return writePlan(g, r.res, method, body);
  }
  if (r.res === "stocks") {
    if (g.kho_crm) return stockPlan(g, r, method, query, body);
    if (g.kho) throw deny(g, "Tài khoản bị giới hạn theo kho nhưng chưa được giao kho trên CRM (mã kho của CRM khác AMIS Kế toán). Quản trị đặt bằng lệnh gioi-han với --kho-crm.");
  }
  return undefined;
}
