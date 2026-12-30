// Gioi han tren AMIS CRM: khach hang, lien he, don hang theo nguoi phu trach (owner_name); kho va ton kho theo kho_crm.
// CRM khong co bo loc theo nguoi phu trach, nen may chu tu doc nhieu trang roi loc. Chua co du lieu CRM that de do: dang la thi hien rong hoac chan.
import { fold } from "./permissions.js";
import { isObj, empty, lower, deny, pick, eachObject } from "./limit-base.js";
import { absence } from "./crm-lookup.js";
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
  // Thu tu co dinh: neu nguoi dung tu chon truong sap xep (cong no, doanh thu...), vi tri dong cua ho cho biet so lieu cua khach nguoi khac.
  const q = onlyQuery(g, query, ["page", "pageSize"]);
  const luot = empty(q.page) || Number(q.page) === 0 ? 1 : Number(q.page);
  if (!Number.isInteger(luot) || luot < 1 || luot > 10000) throw deny(g, "page phải là số nguyên dương.");
  const base = { pageSize: PAGE, orderBy: "modified_date", isDescending: true };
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
// Kho ghi trong don hang, hang hoa: nguoi bi gioi han kho chi dung kho CRM duoc giao.
const STOCKY = /stock|warehouse|inventory_name|(^|_)kho(_|$)/;
const stockOk = (g, v) => !!g.kho_crm?.some((p) => [p.ma, p.ten].includes(v));
function checkStock(g, k, v, label) {
  if ((g.kho || g.kho_crm) && !empty(v) && STOCKY.test(fold(k)) && !stockOk(g, v)) throw deny(g, `${label}.${k.slice(0, 40)} không thuộc kho CRM được phép.${g.kho_crm ? "" : " Tài khoản chưa được giao kho trên CRM (gioi-han --kho-crm)."}`);
}
// An truong kho ngoai pham vi trong don hang, hang hoa tra ve.
function hideStocks(g, v, depth = 0) {
  if (depth > 20) return "[đã ẩn]";
  if (Array.isArray(v)) return v.map((x) => hideStocks(g, x, depth + 1));
  if (typeof v === "string" && /^\s*["[{]/.test(v) && STOCKY.test(lower(v))) { try { return hideStocks(g, JSON.parse(v), depth + 1); } catch { return "[đã ẩn]"; } }
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => !STOCKY.test(fold(k)) || stockOk(g, x)).map(([k, x]) => [k, hideStocks(g, x, depth + 1)]));
}
// Truong tham chieu sang ho so khac. Ten truong theo tai lieu CRM:
// SELF = thong tin cua chinh ban ghi; LINKS = lien ket tra duoc bang ma (gia tri phai la MA, khong phai ten); con lai co dang tham chieu thi chan.
const REF_LIKE = /account|customer|client|contact|order|parent|quote|opportunit|lead|(^|_)refs?(_|$)|refid|(?<!pa|val)ids?$|khach|lien_?he|don_?hang/;
const ITEM_OK = ["sort_order", "quantity_ordered", "order_quantity"];
const SELF = {
  customers: ["account_number", "account_name", "account_short_name", "account_type", "lead_source", "bank_account"],
  contacts: ["contact_code", "contact_name", "account_type", "lead_source", "bank_account"],
  saleorders: ["sale_order_no", "sale_order_name", "sale_order_type", "sale_order_date", "sale_order_amount", "sale_order_amount_oc", "sale_order_process_cost", "sale_order_product_mappings", "is_parent_sale_order"],
};
const LINKS = {
  customers: [["parent_account_name", "customers"]],
  contacts: [["account_name", "customers"]],
  saleorders: [["account_name", "customers"], ["billing_account", "customers"], ["parent_name", "saleorders"], ["contact_name", "contacts"], ["billing_contact", "contacts"], ["shipping_contact_name", "contacts"]],
};
// Ma ghi vao CRM hoac dung de tim: khong ky tu an, chu toan do rong, khoang trang thua, de hai ma trong giong nhau khong thanh hai ma khac.
// Khoang trang don o giua va ky tu dac biet (& , ; = % ...) di qua duoc: index.js ma hoa URL nen khong chen duoc tham so. Ma co khoang trang con phai khac moi ma bo khoang trang (codeFree).
// Chi chu Latin va chu so 0-9: dau ghep vo hinh, chu so he khac (٢), chu Nga, Hy Lap trong giong Latin co the bi CRM coi la trung ma cua nguoi khac. Tra ve dang NFC.
function codeText(g, v, label) {
  const s = (scalar(v) ? String(v) : "").normalize("NFC");
  if (s.length > 100 || !/^[\p{Script=Latin}0-9#([][\p{Script=Latin}0-9._\/@+:#()[\]&,;=%!*'~|?$-]*(?: [\p{Script=Latin}0-9._\/@+:#()[\]&,;=%!*'~|?$-]+)*$/u.test(s) || s.normalize("NFKC") !== s) throw deny(g, `${label} phải là mã viết liền hoặc cách nhau đúng một khoảng trắng ở giữa: chữ Latin (kể cả tiếng Việt), số 0-9 và các dấu . _ - / @ + : # ( ) [ ] & , ; = % ! * ' ~ | ? $, tối đa 100 ký tự, không có khoảng trắng thừa hay ký tự ẩn.`);
  return s;
}
const sameCode = (a, b) => String(a).normalize("NFKC").toLowerCase() === String(b).normalize("NFKC").toLowerCase();
const codeKey = (v) => String(v).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
function checkFields(g, res, it, label) {
  if (!isObj(it)) throw deny(g, `${label} phải là đối tượng JSON.`);
  let top = true;
  const done = eachObject(it, (o) => {
    for (const [k, v] of Object.entries(o)) {
      const name = k.slice(0, 40);
      if (!/^[a-z0-9_]+$/.test(k)) throw deny(g, `${label} có trường "${name}" không hợp lệ: tên trường chỉ gồm chữ thường không dấu, chữ số và dấu gạch dưới.`);
      if (empty(v)) continue;
      if (isOwnerKey(k) && !(top && k === "owner_name")) throw deny(g, `${label} có trường chủ sở hữu "${name}" không được phép. Chỉ dùng owner_name ở cấp ngoài cùng.`);
      if (/^recorded_sale_users?/.test(k) && !inTeam(g, v)) throw deny(g, `${label}.${name}: doanh số chỉ được ghi nhận cho người thuộc danh sách phụ trách.`);
      if (REF_LIKE.test(k) && !ITEM_OK.includes(k) && !(top && (k === "id" || SELF[res].includes(k) || LINKS[res].some(([x]) => x === k)))) throw deny(g, `${label}.${name} trỏ tới khách hàng, liên hệ, đơn hàng hoặc hồ sơ khác mà hệ thống không kiểm được thuộc ai. Bỏ trường này.`);
      checkStock(g, k, v, label);
    }
    top = false;
  }, /owner|stock|account|contact|order|kho|id|recorded/);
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
// Trung ma voi ban ghi co san: chua biet CRM co ghi de khong, nen khong gui. Chi kiem o buoc gui (sau khi nguoi dung dong y), loi noi chung chung
// va dem so lan bi tu choi, de khong dung lam cach do xem ma nao dang co o nguoi khac.
const MAX_REFUSED = 5, REFUSED_MS = 3600e3;
const refused = new Map(); // ma nhan vien -> { n, het }
async function codeFree(g, nguoi, get, absent, res, code, id) {
  let r = refused.get(nguoi);
  if (!r || r.het <= Date.now()) refused.set(nguoi, (r = { n: 0, het: Date.now() + REFUSED_MS }));
  if (r.n >= MAX_REFUSED) throw deny(g, "Đã bị từ chối nhiều lần khi ghi mã trên CRM. Tạm dừng ghi bản ghi có mã trong 1 giờ; bỏ trống mã để CRM tự sinh, hoặc báo quản trị.");
  r.n++; // tinh truoc khi hoi CRM, dung duoc thi tra lai: gui nhieu lenh cung luc khong vuot duoc gioi han
  for (const v of new Set([code, code.replace(/ /g, "")].flatMap((x) => [x, x.toUpperCase(), x.toLowerCase()]).flatMap((x) => [x, x.normalize("NFD")]))) {
    const x = await get(`/amiscrm/v1/${PATH[res]}/code`, { code: v });
    // Them moi: CRM phai noi ro khong co dong nao. Sua: chi duoc thay chinh ban ghi dang sua. Khong doc duoc = khong cho.
    if ((await absent(x, v)) || (id && x.rows?.length && x.rows.every((y) => isObj(y) && exact(y, "id", id)))) continue;
    throw deny(g, `CRM chưa nhận được bản ghi này: ${CODE[res]} không dùng được hoặc chưa kiểm được. Dùng mã khác, hoặc bỏ trống để CRM tự sinh. Lệnh KHÔNG được gửi.`);
  }
  r.n--;
}
function writePlan(g, res, method, body) {
  const rows = items(g, body);
  if (method === "DELETE") {
    const ids = rows.map((x) => idText(g, x));
    return { body, show: crmResult, check: async ({ get }) => { for (const id of ids) await mustOwn(g, get, res, "id", id); } };
  }
  const create = method === "POST", seen = new Set();
  const next = rows.map((it, i) => {
    const label = `Bản ghi ${i + 1}`;
    checkFields(g, res, it, label);
    if (create ? !empty(it.id) : empty(it.id)) throw deny(g, create ? `${label}: thêm mới không được ghi id. Muốn sửa bản ghi có sẵn thì dùng API sửa.` : `${label} thiếu id.`);
    const keys = create ? [] : [`id ${idText(g, it.id)}`];
    it = { ...it };
    for (const k of [CODE[res], ...LINKS[res].map(([x]) => x)]) if (!empty(it[k])) { const s = codeText(g, it[k], `${label}: ${k}`); if (typeof it[k] === "string") it[k] = s; }
    if (!empty(it[CODE[res]])) keys.push(`ma ${codeKey(it[CODE[res]])}`);
    for (const k of keys) { if (seen.has(k)) throw deny(g, `${label} trùng ID hoặc mã với bản ghi khác trong cùng lệnh.`); seen.add(k); }
    return setOwner(g, it, label, create);
  });
  return { body: next, show: crmResult, check: async (c) => {
    for (const it of next) {
      if (!create) await mustOwn(g, c.get, res, "id", String(it.id));
      for (const [k, to] of LINKS[res]) if (!empty(it[k])) await mustOwn(g, c.get, to, "code", String(it[k]), k);
    }
    const absent = absence(c.get, `/amiscrm/v1/${PATH[res]}`, CODE[res]);
    if (c.gui) for (const it of next) if (!empty(it[CODE[res]])) await codeFree(g, c.nguoi, c.get, absent, res, String(it[CODE[res]]), create ? null : String(it.id));
  } };
}
// Doc lai ban ghi hien tai: phai thay dung ban ghi do va thuoc nguoi duoc phep. Khong doc duoc = khong cho.
async function mustOwn(g, get, res, by, v, field) {
  const r = await get(`/amiscrm/v1/${PATH[res]}/${by}`, by === "id" ? { ids: v } : { code: v });
  const hit = (r.rows || []).filter((x) => isObj(x) && (by === "id" ? exact(x, "id", v) : Object.entries(x).some(([k, y]) => fold(k) === CODE[res] && scalar(y) && sameCode(y, v))));
  if (hit.length && hit.every((x) => owned(g, x))) return;
  const name = JSON.stringify(v.slice(0, 60));
  throw deny(g, field ? `${field}=${name}: không tìm thấy ${LIST[res]} có mã này trong phạm vi phụ trách. Trường ${field} phải ghi đúng ${CODE[res]} (mã), không ghi tên. Lệnh KHÔNG được gửi.` : `Không tìm thấy ${LIST[res]} có ID ${name} trong phạm vi phụ trách, hoặc CRM chưa trả lời được. Lệnh KHÔNG được gửi.`);
}
// Tra loi cua lenh ghi: { success, results (them moi) | data (sua, xoa), validate_infos }. Phan con lai bo.
function crmResult(d) {
  const plain = (v) => (typeof v === "string" ? (/[[{]/.test(v) ? undefined : v.slice(0, 300)) : v);
  const clean = (v, depth = 0) => {
    if (Array.isArray(v)) return depth > 3 ? undefined : v.slice(0, 200).map((x) => clean(x, depth + 1));
    if (!isObj(v)) return plain(v);
    return Object.fromEntries(Object.entries(v).filter(([k]) => ["success", "code", "data", "results", "validate_infos", "error_message", "message", "field_name", "_error"].includes(k)).map(([k, x]) => [k, ["data", "results"].includes(k) && isObj(x) ? undefined : clean(x, depth + 1)]));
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
    return { query: { ...q, stockID: kho.id }, check: ({ get }) => filterWorks(g, get, kho.id), show: (d, { http } = {}) => {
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
    return { body, show: crmResult, check: async ({ get }) => {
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
    if (!g.phu_trach) { if (g.kho) throw deny(g, `Tài khoản bị giới hạn theo kho nên chưa dùng được ${LIST[r.res]} trên CRM. Quản trị giao người phụ trách bằng lệnh gioi-han với --phu-trach thì dùng được phần do người đó phụ trách.`); return r.res === "saleorders" ? stockInRecords(g, method, query, body) : undefined; }
    const info = { phu_trach: g.phu_trach }, keep = (x) => owned(g, x);
    if (method === "GET") { const p = r.sub ? onePlan(g, r.res, r.sub, query, keep, info) : listPlan(g, r.res, query, keep, LIST[r.res], info); return g.kho_crm ? { ...p, show: (...a) => { const x = p.show(...a); return { ...x, response: hideStocks(g, x.response) }; } } : p; }
    if (r.sub || !["POST", "PUT", "DELETE"].includes(method)) throw deny(g, "Chức năng CRM này chưa kiểm được theo phạm vi của tài khoản nên bị chặn.");
    if (Object.keys(query || {}).length) throw deny(g, "Lệnh ghi trên CRM không nhận tham số trên đường dẫn.");
    return writePlan(g, r.res, method, body);
  }
  if (r.res === "stocks") {
    if (g.kho_crm) return stockPlan(g, r, method, query, body);
    if (g.kho) throw deny(g, "Tài khoản bị giới hạn theo kho nhưng chưa được giao kho trên CRM (mã kho của CRM khác AMIS Kế toán). Quản trị đặt bằng lệnh gioi-han với --kho-crm.");
  }
  // Danh muc hang hoa: co kho ngam dinh. Nguoi bi gioi han kho AMIS thi noi goi quyet (--cho-xem).
  if (r.res === "products" && !g.kho) return stockInRecords(g, method, query, body);
  return undefined;
}
// Nguoi chi gioi han --kho-crm: don hang, hang hoa dung nhu vai tro, nhung khong thay va khong ghi kho ngoai pham vi.
function stockInRecords(g, method, query, body) {
  if (!g.kho_crm) return undefined;
  if (method === "GET") return { query, show: (d, { http } = {}) => ({ response: hideStocks(g, d), bo: 0, http, note: { kho_crm: g.kho_crm, ghi_chu: "Các trường kho ngoài phạm vi đã được ẩn." } }) };
  if (method !== "DELETE" && !eachObject(body, (o) => { for (const [k, v] of Object.entries(o)) checkStock(g, k, v, "Bản ghi"); }, STOCKY)) throw deny(g, "Nội dung có phần không đọc được nên không kiểm được kho.");
  return { body, show: (d) => ({ response: hideStocks(g, d), bo: 0 }) };
}
