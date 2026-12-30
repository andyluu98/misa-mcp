// Phan quyen theo vai tro cho che do may chu (nhieu nguoi dung). Che do chay tren may ca nhan khong dung lop nay.
//
// Nguyen tac:
//  1. MAC DINH CAM: API khong co trong danh muc, hoac chua xep nghiep vu, hoac body khong ro loai => tu choi.
//  2. Quyen tinh tren DUONG DAN THAT va NOI DUNG THAT se gui, khong tin id API ma nguoi goi khai bao:
//     AMIS dung chung /get_dictionary, /save, /save_dictionary cho moi loai, loai nam trong body.
//  3. Vai tro chi thu hep, khong bao gio mo rong: che do ghi (MISA_ALLOW_WRITE) va buoc xac nhan van giu nguyen.
import fs from "node:fs";
import { amisktOrgCode, env, DEFAULT_ORG_CODE } from "./config.js";

export class PermissionError extends Error {
  constructor(message) {
    super(message);
    this.name = "PermissionError";
    this.denied = true;
  }
}

// Nghiep vu (scope) -> ten hien thi.
export const SCOPES = {
  doi_tuong: "Đối tượng AMIS (khách hàng, nhà cung cấp, nhân viên)",
  hang_hoa: "Vật tư hàng hóa, nhóm hàng, đơn vị tính",
  kho: "Danh mục kho",
  ton_kho: "Số lượng tồn kho",
  tai_khoan: "Hệ thống tài khoản kế toán, điều khoản thanh toán",
  ngan_hang: "Tài khoản ngân hàng",
  to_chuc: "Cơ cấu tổ chức, thông tin công ty",
  chi_phi: "Khoản mục chi phí, công trình",
  cong_no: "Công nợ phải thu, phải trả",
  ket_qua_ghi: "Kết quả xử lý chứng từ (callback)",
  ct_thu_chi: "Chứng từ thu, chi tiền mặt và tiền gửi",
  ct_mua_hang: "Chứng từ mua hàng, mua dịch vụ, đơn mua hàng",
  ct_ban_hang: "Chứng từ bán hàng, hóa đơn bán hàng, đơn đặt hàng",
  ct_kho: "Chứng từ nhập, xuất, chuyển, kiểm kê kho",
  ct_khac: "Chứng từ kế toán khác",
  hoa_don: "Hóa đơn điện tử, biên lai: tra cứu, hóa đơn nháp",
  hoa_don_phat_hanh: "Phát hành hóa đơn, biên lai, gửi hóa đơn cho khách",
  hoa_don_dau_vao: "Hóa đơn đầu vào, đầu ra, nhà cung cấp (Xử lý hóa đơn)",
  crm_khach_hang: "Khách hàng, liên hệ trên CRM",
  crm_don_hang: "Đơn hàng trên CRM",
  crm_hang_hoa: "Hàng hóa trên CRM",
  crm_kho: "Kho và tồn kho trên CRM",
  ky_so: "Chữ ký số eSign",
  tai_lieu_ky: "Tài liệu điện tử WeSign",
};
const ACTIONS = { xem: "xem", ghi: "ghi", xoa: "xóa" };

const KE_TOAN = ["doi_tuong", "hang_hoa", "kho", "ton_kho", "tai_khoan", "ngan_hang", "to_chuc", "chi_phi", "cong_no", "ket_qua_ghi"];
const CHUNG_TU = ["ct_thu_chi", "ct_mua_hang", "ct_ban_hang", "ct_kho", "ct_khac"];
const DANH_MUC = ["doi_tuong", "hang_hoa", "kho", "ngan_hang", "chi_phi"];

// Vai tro mau. Cong ty sua bang tep vai-tro.json trong thu muc du lieu (lenh: npm run quan-ly -- xuat-vai-tro).
// an_gia: an gia mua, gia von, thanh tien trong du lieu AMIS Ke toan / ASP tra ve.
export const DEFAULT_ROLES = {
  "giam-doc": { ten: "Giám đốc", xem: ["*"], ghi: [], xoa: [] },
  "ke-toan-truong": {
    ten: "Kế toán trưởng",
    xem: ["*"],
    ghi: [...DANH_MUC, ...CHUNG_TU, "hoa_don", "hoa_don_phat_hanh", "hoa_don_dau_vao"],
    xoa: [...CHUNG_TU, "hoa_don"],
  },
  "ke-toan-vien": {
    ten: "Kế toán viên",
    xem: [...KE_TOAN, "hoa_don", "hoa_don_dau_vao"],
    ghi: [...CHUNG_TU, "hoa_don"],
    xoa: [],
  },
  "thu-kho": { ten: "Thủ kho", xem: ["hang_hoa", "kho", "ton_kho", "crm_hang_hoa", "crm_kho"], ghi: ["ct_kho"], xoa: [], an_gia: true },
  "kinh-doanh": {
    ten: "Kinh doanh",
    xem: ["crm_khach_hang", "crm_don_hang", "crm_hang_hoa", "crm_kho", "hang_hoa", "kho", "ton_kho"],
    ghi: ["crm_khach_hang", "crm_don_hang"],
    xoa: [],
    an_gia: true,
  },
};

// ---- Xep nghiep vu cho tung API ----
// BODY = loai nam trong body, xem DATA_TYPE / DICT_TYPE / VOUCHER_TYPE ben duoi. AUTH = API dang nhap, MCP tu goi, khong ai duoc goi tay.
const BODY = "@body";
const AUTH = "@auth";
const span = (code, from, to, scope) => Array.from({ length: to - from + 1 }, (_, i) => [`${code}:${from + i}`, scope]);
export const ENDPOINT_SCOPE = new Map([
  ["AMISKT:1", AUTH], ...span("AMISKT", 2, 40, BODY), ["AMISKT:41", AUTH], ["AMISKT:42", "ket_qua_ghi"], ["AMISKT:43", BODY],
  ["AMISKT:44", "ton_kho"], ["AMISKT:45", "ton_kho"], ["AMISKT:46", "cong_no"], ["AMISKT:47", BODY], ["AMISKT:48", "to_chuc"],
  ["ASP:1", AUTH], ...span("ASP", 2, 27, BODY), ["ASP:28", "ton_kho"],
  ...span("MEINVOICE", 1, 3, AUTH), ["MEINVOICE:4", "hoa_don_phat_hanh"], ["MEINVOICE:5", "hoa_don"], ["MEINVOICE:6", "hoa_don_phat_hanh"],
  ["MEINVOICE:7", "hoa_don"], ...span("MEINVOICE", 8, 11, "hoa_don_phat_hanh"), ...span("MEINVOICE", 12, 14, "hoa_don"),
  ["MEINVOICE:15", "hoa_don_phat_hanh"], ["MEINVOICE:16", "hoa_don"], ["MEINVOICE:17", AUTH], ["MEINVOICE:18", "hoa_don"],
  ["MEINVOICE:19", "hoa_don_phat_hanh"], ["MEINVOICE:20", "hoa_don"], ["MEINVOICE:21", "hoa_don"], ["MEINVOICE:22", AUTH], ...span("MEINVOICE", 23, 31, "hoa_don"),
  ["MEINVOICEBOT:1", AUTH], ["MEINVOICEBOT:2", AUTH], ...span("MEINVOICEBOT", 3, 14, "hoa_don_dau_vao"),
  ["AMISCRM:1", AUTH], ...span("AMISCRM", 2, 7, "crm_hang_hoa"), ...span("AMISCRM", 8, 19, "crm_khach_hang"),
  ...span("AMISCRM", 20, 25, "crm_don_hang"), ...span("AMISCRM", 26, 33, "crm_kho"),
  ...span("ESIGN", 1, 4, AUTH), ...span("ESIGN", 5, 10, "ky_so"),
  ...span("WESIGN", 1, 3, AUTH), ...span("WESIGN", 4, 15, "tai_lieu_ky"), ["WESIGN:16", AUTH],
]);

const DATA_TYPE = { 1: "doi_tuong", 2: "hang_hoa", 3: "kho", 4: "hang_hoa", 5: "tai_khoan", 6: "to_chuc", 8: "ngan_hang", 9: "chi_phi", 10: "chi_phi", 11: "tai_khoan", 14: "hang_hoa" };
const DICT_TYPE = { 1: "doi_tuong", 2: "doi_tuong", 3: "hang_hoa", 4: "hang_hoa", 5: "kho", 6: "hang_hoa", 7: "ngan_hang", 9: "chi_phi", 13: "chi_phi" };
const VOUCHER_TYPE = {
  1: "ct_thu_chi", 3: "ct_thu_chi", 4: "ct_thu_chi", 5: "ct_thu_chi", 6: "ct_khac",
  7: "ct_kho", 8: "ct_kho", 9: "ct_kho", 19: "ct_kho",
  10: "ct_ban_hang", 11: "ct_ban_hang", 12: "ct_ban_hang", 13: "ct_ban_hang", 20: "ct_ban_hang",
  14: "ct_mua_hang", 16: "ct_mua_hang", 17: "ct_mua_hang", 18: "ct_mua_hang", 21: "ct_mua_hang",
};
// Trong mot chung tu, `reftype` va cac khoi con (in_outward, sa_invoice...) cung noi len loai chung tu:
// chi nhan dung cac ma va khoi con ma tai lieu MISA ghi cho loai do (phieu xuat kho khong mang ma ban hang).
const SCHEMA = JSON.parse(fs.readFileSync(new URL("./amiskt-schema.json", import.meta.url), "utf8"));
const codesOf = (fields) => [...((fields || []).find((f) => f.name === "reftype")?.desc || "").matchAll(/^\s*(\d{3,4})\s*:/gm)].map((m) => m[1]);
// voucher_type -> { ref: ma reftype hop le, sub: Map(khoi con -> ma reftype hop le trong khoi do) }
const VOUCHER_RULE = new Map(Object.values(SCHEMA.vouchers).map((v) => [String(v.voucher_type), {
  ref: new Set(codesOf(v.header)),
  sub: new Map([["detail", new Set(codesOf(v.detail))], ...Object.entries(v.sub || {}).map(([k, f]) => [k, new Set(codesOf(f))])]),
}]));
// Mot so khoi con chi co trong vi du chinh thuc cua MISA ma khong co trong bang mo ta truong: lay them tu danh muc API.
for (const p of Object.values(JSON.parse(fs.readFileSync(new URL("./catalog.json", import.meta.url), "utf8")).products)) {
  for (const e of p.endpoints) {
    if (!/\/(amiskt|asp)\/v1\/save$/.test(e.path)) continue;
    for (const v of JSON.parse(e.body_example).voucher) {
      const rule = VOUCHER_RULE.get(String(v.voucher_type));
      for (const [k, x] of Object.entries(v)) {
        if (!rule || !x || typeof x !== "object") continue;
        if (!rule.sub.has(k)) rule.sub.set(k, new Set());
        for (const it of [x].flat()) if (it?.reftype) rule.sub.get(k).add(String(it.reftype));
      }
    }
  }
}
const BLOCKS = new Set([...VOUCHER_RULE.values()].flatMap((r) => [...r.sub.keys()]));
function checkReftype(k, v, allowed, label) {
  if (fold(k) !== "reftype") return;
  if (k !== "reftype") throw new PermissionError(`${label} có trường "${k.slice(0, 40)}" không hợp lệ (chỉ chấp nhận "reftype").`);
  if (v !== null && !(["string", "number"].includes(typeof v) && allowed.has(String(v)))) throw new PermissionError(`${label}.reftype=${String(v).slice(0, 20)} không thuộc loại chứng từ này.`);
}
function checkVoucher(it, label) {
  const rule = VOUCHER_RULE.get(String(it.voucher_type));
  if (!rule) throw new PermissionError(`${label}: loại chứng từ chưa có quy tắc nên bị chặn theo mặc định.`);
  for (const [k, v] of Object.entries(it)) {
    checkReftype(k, v, rule.ref, label);
    if (v === null || v === undefined) continue;
    const isBlock = BLOCKS.has(fold(k));
    if (typeof v !== "object" && !isBlock) continue;
    const codes = rule.sub.get(k);
    if (typeof v !== "object" || !codes) throw new PermissionError(`${label} có khối dữ liệu "${k.slice(0, 40)}" không thuộc loại chứng từ này.`);
    // Ben trong khoi con chi co gia tri don: khong long them chung tu khac.
    for (const row of Array.isArray(v) ? v : [v]) {
      if (!isObj(row)) throw new PermissionError(`${label}.${k} phải gồm các đối tượng JSON.`);
      noShadowTypeKeys(row, "", `${label}.${k}`);
      for (const [k2, v2] of Object.entries(row)) {
        checkReftype(k2, v2, codes, `${label}.${k}`);
        if (v2 !== null && (typeof v2 === "object" || BLOCKS.has(fold(k2)))) throw new PermissionError(`${label}.${k} có khối lồng "${k2.slice(0, 40)}" không được phép.`);
      }
    }
  }
}
export const TYPE_TABLES = { DATA_TYPE, DICT_TYPE, VOUCHER_TYPE };

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Loai phai la so nguyen (hoac chuoi so viet chuan). "07", 7.5, [7], "7 " deu bi tu choi de MCP va MISA khong hieu khac nhau.
function typeScope(table, value, label) {
  const ok = Number.isInteger(value) || (typeof value === "string" && /^[1-9]\d{0,3}$/.test(value));
  if (!ok) throw new PermissionError(`Thiếu hoặc sai ${label}: phải là số nguyên. Hệ thống phân quyền cần biết rõ loại dữ liệu trước khi cho gọi.`);
  const k = String(value);
  if (!own(table, k)) throw new PermissionError(`${label}=${k} chưa được xếp vào nghiệp vụ nào nên bị chặn theo mặc định.`);
  return table[k];
}
// MISA (.NET) doc khoa JSON khong phan biet hoa thuong: "Voucher_Type" se de len "voucher_type".
// => Chi chap nhan khoa viet dung chu thuong trong danh sach cho phep.
function onlyKeys(obj, allowed, label) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new PermissionError(`${label} có trường "${String(k).slice(0, 40)}" ngoài danh sách cho phép (${allowed.join(", ")}). Viết đúng chữ thường, không thêm trường lạ.`);
}
const TYPE_KEYS = ["voucher_type", "dictionary_type", "data_type"];
const fold = (k) => k.normalize("NFKC").trim().toLowerCase();
function noShadowTypeKeys(obj, allowed, label) {
  for (const k of Object.keys(obj)) {
    if (TYPE_KEYS.includes(fold(k)) && k !== allowed) throw new PermissionError(`${label} có trường loại "${String(k).slice(0, 40)}" không hợp lệ (chỉ chấp nhận "${allowed}").`);
  }
}
function itemScopes(list, key, table, label, out, action) {
  if (!Array.isArray(list)) throw new PermissionError(`${label} phải là mảng.`);
  list.forEach((it, i) => {
    if (!isObj(it)) throw new PermissionError(`${label}[${i}] phải là đối tượng JSON.`);
    noShadowTypeKeys(it, key, `${label}[${i}]`);
    out.push([action, typeScope(table, it[key], `${label}[${i}].${key}`)]);
    if (key === "voucher_type") checkVoucher(it, `${label}[${i}]`);
  });
}

// Cac quyen can co de gui dung body nay toi duong dan nay (AMIS Ke toan, ASP). Tra ve [[hanh dong, nghiep vu], ...].
export function bodyRequirements(path, body) {
  const p = String(path).toLowerCase().replace(/\/+$/, "").replace(/^\/(amiskt|asp)\/v1\//, "");
  if (!isObj(body)) throw new PermissionError("Body phải là đối tượng JSON.");
  if (p === "get_dictionary" || p === "get_dictionary_delete") {
    onlyKeys(body, ["org_company_code", "data_type", "skip", "take", "last_sync_time", "branch_id"], "Body");
    return [["xem", typeScope(DATA_TYPE, body.data_type, "data_type")]];
  }
  const out = [];
  if (p === "save_dictionary") {
    onlyKeys(body, ["org_company_code", "dictionary"], "Body");
    itemScopes(body.dictionary, "dictionary_type", DICT_TYPE, "dictionary", out, "ghi");
  } else if (p === "save") {
    onlyKeys(body, ["org_company_code", "voucher", "dictionary"], "Body");
    itemScopes(body.voucher, "voucher_type", VOUCHER_TYPE, "voucher", out, "ghi");
    // Chung tu co the keo theo danh muc tao moi: can them quyen ghi danh muc do.
    if (body.dictionary !== undefined && body.dictionary !== null) itemScopes(body.dictionary, "dictionary_type", DICT_TYPE, "dictionary", out, "ghi");
  } else if (p === "delete") {
    onlyKeys(body, ["org_company_code", "voucher"], "Body");
    itemScopes(body.voucher, "voucher_type", VOUCHER_TYPE, "voucher", out, "xoa");
  } else {
    throw new PermissionError("API này chưa được xếp nghiệp vụ nên bị chặn theo mặc định.");
  }
  if (!out.length) throw new PermissionError("Danh sách gửi lên rỗng.");
  return out;
}

// ---- Vai tro ----
const LIST = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
export function validateRoles(roles) {
  if (!isObj(roles) || !Object.keys(roles).length) throw new Error("Tệp vai trò phải là đối tượng JSON có ít nhất một vai trò.");
  for (const [id, r] of Object.entries(roles)) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error(`Mã vai trò "${id}" không hợp lệ (chữ thường không dấu, số, dấu gạch nối).`);
    if (!isObj(r) || typeof r.ten !== "string" || !r.ten.trim()) throw new Error(`Vai trò "${id}" thiếu "ten".`);
    for (const k of Object.keys(r)) if (!["ten", "xem", "ghi", "xoa", "an_gia"].includes(k)) throw new Error(`Vai trò "${id}" có trường lạ "${k}".`);
    if (r.an_gia !== undefined && typeof r.an_gia !== "boolean") throw new Error(`Vai trò "${id}": "an_gia" phải là true hoặc false.`);
    for (const a of Object.keys(ACTIONS)) {
      const l = r[a] ?? [];
      if (!LIST(l)) throw new Error(`Vai trò "${id}": "${a}" phải là danh sách nghiệp vụ.`);
      for (const s of l) {
        if (s === "*") {
          if (a !== "xem") throw new Error(`Vai trò "${id}": chỉ "xem" được dùng "*"; quyền "${a}" phải liệt kê từng nghiệp vụ.`);
        } else if (!own(SCOPES, s)) throw new Error(`Vai trò "${id}": nghiệp vụ "${s}" không tồn tại.`);
      }
    }
  }
  return roles;
}
export function readRolesFile(file) {
  if (!file || !fs.existsSync(file)) return DEFAULT_ROLES;
  let v;
  try { v = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch (e) { throw new Error(`Tệp vai trò hỏng, không đọc được: ${e.message}`); }
  return validateRoles(v);
}
export const roleAllows = (role, action, scope) => {
  const l = role?.[action];
  return Array.isArray(l) && (l.includes(scope) || (action === "xem" && l.includes("*")));
};

// Hanh dong cua mot API theo danh muc.
export const actionOf = (ep) => (ep.read === true ? "xem" : String(ep.method).toUpperCase() === "DELETE" || ep.id === "WESIGN:10" ? "xoa" : "ghi");

// API trong danh muc co thuoc quyen cua vai tro khong (dung de loc danh sach hien thi).
export function endpointAllowed(role, ep) {
  const s = ENDPOINT_SCOPE.get(ep.id);
  if (!s || s === AUTH) return false;
  if (s !== BODY) return roleAllows(role, actionOf(ep), s);
  try {
    let b = ep.body_example;
    if (typeof b === "string") b = JSON.parse(b);
    if (isObj(b) && String(ep.path).toLowerCase().endsWith("/save")) b = { org_company_code: b.org_company_code, voucher: b.voucher }; // danh muc kem theo la tuy chon
    if (String(ep.path).toLowerCase().endsWith("/delete")) return Object.keys(SCOPES).some((x) => x.startsWith("ct_") && roleAllows(role, "xoa", x));
    if (String(ep.path).toLowerCase().endsWith("/get_dictionary_delete")) return Object.values(DATA_TYPE).some((x) => roleAllows(role, "xem", x));
    return bodyRequirements(ep.path, b).every(([a, x]) => roleAllows(role, a, x));
  } catch {
    return false;
  }
}

// Kiem quyen cho mot lenh goi. `matches` = MOI API trong danh muc trung (method, duong dan da dien tham so).
// Nem PermissionError neu khong duoc phep.
// Header nghiep vu duoc phep dat tay. Moi header khac (vd X-Original-URL) co the lam may chu trung gian hieu sai duong dan.
const HEADERS_OK = new Set(["taxcode", "companytaxcode"]);
// Lenh ghi phai ghi lai duoc day du trong nhat ky: khong khoa trung ten (MISA khong phan biet hoa thuong), khong qua nhieu ban ghi hay tham so.
function checkLoggable({ body, query, path }) {
  const walk = (v, d) => {
    if (d > 20) throw new PermissionError("Nội dung lồng quá sâu.");
    if (Array.isArray(v)) return v.forEach((x) => walk(x, d + 1));
    if (!isObj(v)) return;
    const seen = new Set();
    for (const [k, x] of Object.entries(v)) {
      if (seen.has(fold(k))) throw new PermissionError(`Nội dung có hai trường trùng tên khi bỏ phân biệt hoa thường: "${k.slice(0, 40)}".`);
      seen.add(fold(k));
      walk(x, d + 1);
    }
  };
  walk(body, 0);
  for (const l of isObj(body) ? Object.values(body) : [body]) if (Array.isArray(l) && l.length > 200) throw new PermissionError("Mỗi lệnh ghi tối đa 200 bản ghi. Hãy chia thành nhiều lô.");
  const q = Object.entries(query || {});
  if (q.length > 10 || q.some(([k, v]) => k.length > 60 || String(v).length > 250) || String(path).length > 280) throw new PermissionError("Lệnh ghi có quá nhiều hoặc quá dài tham số trên đường dẫn.");
}
export function authorizeCall(role, { code, method, path, matches, body, read, query, headers }) {
  for (const h of Object.keys(headers || {})) if (!HEADERS_OK.has(h.toLowerCase())) throw new PermissionError(`Không được đặt header "${h.slice(0, 40)}" ở chế độ máy chủ.`);
  if ((code === "AMISKT" || code === "ASP") && query && Object.keys(query).length) throw new PermissionError("API này chỉ nhận tham số trong body, không nhận tham số trên đường dẫn.");
  if (!matches?.length) throw new PermissionError(`${method} ${path} không có trong danh mục API đã xếp quyền nên bị chặn theo mặc định.`);
  if (!read) checkLoggable({ body, query, path });
  const need = [];
  for (const ep of matches) {
    const s = ENDPOINT_SCOPE.get(ep.id);
    if (!s) throw new PermissionError(`API ${ep.id} chưa được xếp nghiệp vụ nên bị chặn theo mặc định.`);
    if (s === AUTH) throw new PermissionError("API đăng nhập, lấy token do hệ thống tự gọi; người dùng không được gọi trực tiếp.");
    if (s !== BODY) need.push([actionOf(ep), s]);
  }
  if (matches.some((ep) => ENDPOINT_SCOPE.get(ep.id) === BODY)) {
    need.push(...bodyRequirements(path, body));
  }
  if (code === "AMISKT" || code === "ASP") {
    // Khong cho doi sang ma cong ty khac voi cau hinh cua may chu.
    const org = code === "AMISKT" ? amisktOrgCode() : env("ASP_ORG_CODE", DEFAULT_ORG_CODE);
    const sent = isObj(body) ? Object.entries(body).filter(([k]) => k.toLowerCase() === "org_company_code") : [];
    for (const [, v] of sent) if (v !== undefined && v !== null && v !== "" && v !== org) throw new PermissionError("org_company_code khác với công ty đã cấu hình trên máy chủ. Bỏ trống trường này để hệ thống tự điền.");
  }
  for (const [a, s] of need) {
    if (!roleAllows(role, a, s)) throw new PermissionError(`Vai trò "${role?.ten || "không rõ"}" không có quyền ${ACTIONS[a]}: ${SCOPES[s] || s}. Liên hệ quản trị của công ty nếu cần cấp thêm.`);
    if (read && a !== "xem") throw new PermissionError("Phân loại đọc, ghi không khớp nên bị chặn.");
  }
  return need;
}

// An truong gia mua, gia von, thanh tien trong du lieu AMIS Ke toan / ASP (gia ban van hien).
// Tren CRM chi an gia mua, gia von vi don hang can gia ban va thanh tien.
const PRICE = /(price|cost|amount|value|purchase_discount|gia_?(mua|von|nhap))/i;
const PRICE_OK = /sale_?price/i;
const COST = /(purchas|cost|gia_?(mua|von|nhap)|import_?price)/i;
const hiddenKey = (k, crm) => (crm ? COST.test(k) : PRICE.test(k) && !PRICE_OK.test(k));
export function hidePrices(v, crm = false, depth = 0) {
  if (depth > 60) return "[đã ẩn]";
  if (Array.isArray(v)) return v.map((x) => hidePrices(x, crm, depth + 1));
  if (typeof v === "string" && /^\s*["[{]/.test(v)) {
    // JSON long trong chuoi: mo ra de loc; khong mo duoc ma co ten truong gia thi an ca chuoi.
    try { const p = JSON.parse(v), r = hidePrices(p, crm, depth + 1); return r === p ? v : r; } catch { return (crm ? COST : PRICE).test(v) ? "[đã ẩn]" : v; }
  }
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !hiddenKey(k, crm)).map(([k, x]) => [k, hidePrices(x, crm, depth + 1)]));
}
export const roleHidesPrices = (role, code) => role?.an_gia === true && ["AMISKT", "ASP", "AMISCRM"].includes(code);
