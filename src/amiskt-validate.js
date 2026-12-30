// Kiem tra truoc khi ghi AMIS Ke toan (POST /amiskt/v1/save va /amiskt/v1/save_dictionary).
// Ly do: API ghi chay bat dong bo, tra "Success: true" (da nhan) ngay ca khi ban ghi sai; danh muc sai thi AMIS
// am tham bo ban ghi, chung tu thi nam o man hinh de nghi. Loi that chi gui ve callback. Module nay bat truoc nhung loi nhin thay duoc tu tai lieu.
//
// Nguon luat: src/amiskt-schema.json, sinh boi scripts/build-amiskt-schema.py tu AMISKT.json (tai lieu MISA):
//   - Header:  bang "Cau truc voucher - <ten> (<ma>)"         -> schema.vouchers[<ma>].header
//   - Detail:  bang "Mo ta thong tin <ma>_detail"              -> schema.vouchers[<ma>].detail
//   - Doi tuong long nhau: bang "Mo ta thong tin in_outward / sa_invoice / in_inward / pu_invoice" -> .sub[...]
//   - Danh muc: bang "Mo ta thong tin <Ten>" cua save_dictionary -> schema.dictionaries[<ten>]
//   - Enum: cot "Dien giai" (vd reftype, discount_type, include_invoice, inventory_item_type) + bang
//     "Enum Danh sach loai chung tu (voucher_type)".
//
// Nguyen tac "thieu bao thua": chi bao LOI (errors) khi tai lieu danh dau bat buoc (cot "Bat buoc" = x)
// VA khong co dau hieu tai lieu tu mau cung bo qua. Phan con lai (x nhung vi du chinh thuc cua MISA bo qua,
// bat buoc co dieu kien, enum la, tong tien lech) chi la CANH BAO (warnings).
import { readFileSync } from "node:fs";

const SCHEMA = JSON.parse(readFileSync(new URL("./amiskt-schema.json", import.meta.url), "utf8"));
const SAVE_DICT = /\/amiskt\/v1\/save_dictionary$/i;
const SAVE_VOUCHER = /\/amiskt\/v1\/save$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DETAIL = 500; // tai lieu: "Gioi han: toi da 500 dong/chung tu" (mo ta endpoint /save)
const MAX_ITEMS = 1000; // so chung tu / danh muc toi da moi lan /save, /save_dictionary (chong DoS)
const MAX_MSGS = 200; // tran tong so loi + canh bao tra ve
const TOL = 1; // sai so 1 VND khi doi chieu tong

// voucher_type -> ma bang trong schema (sa_voucher...)
const TYPE_TO_KEY = new Map(Object.entries(SCHEMA.vouchers).map(([k, v]) => [String(v.voucher_type), k])); // Map: khong dinh khoa prototype ("constructor"...)
const KT = { vouchers: SCHEMA.vouchers, keys: TYPE_TO_KEY }; // MISA ASP dung cung luat voi bang truong rieng: asp-validate.js
// Mot loai chung tu: ten goi va tai lieu co truong main_quantity o dong chi tiet hay khong. Loai la -> null.
export function voucherSpec(voucher_type) {
  const v = SCHEMA.vouchers[TYPE_TO_KEY.get(String(voucher_type ?? "").trim())];
  return v ? { title: v.title.replace(/\s*\(.*$/, ""), mainQuantity: v.detail.some((f) => f.name === "main_quantity") } : null;
}
// Cap "id | ma/ten": tai lieu ghi "co the chi dung code cung mapping duoc" -> co mot trong hai la du.
const ID_PAIRS = {
  inventory_item_id: ["inventory_item_code", "inventory_item_name"],
  stock_id: ["stock_code", "stock_name"],
  unit_id: ["unit_name"],
  main_unit_id: ["main_unit_name"],
  account_object_id: ["account_object_code"],
  employee_id: ["employee_code"],
  bank_account_id: ["bank_account_number"],
};
// Tai lieu sa_voucher.reftype: ma "hang hoa & dich vu" va ma "dich vu" tuong ung.
const SERVICE_REFTYPE = { 3530: 3570, 3531: 3571, 3537: 3572 };
const IS_SERVICE_REFTYPE = new Set([3570, 3571, 3572]);
// vat_rate: "0%:0 5%:5 8%:8 10%:10 KCT:-1 KKKNT:-2 KHAC:-3" (sa_voucher_detail.vat_rate)
const VAT_CODES = new Set([0, 5, 8, 10, -1, -2, -3]);

const empty = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : NaN);
const sum = (arr, k) => arr.reduce((s, d) => s + (num(d?.[k]) || 0), 0);
const fmt = (n) => Number(n.toFixed(4)).toString();

function parseDate(v) {
  if (v instanceof Date) return v;
  if (typeof v !== "string") return null;
  // "2025-05-22 08:41:56.857" (mau trong tai lieu) -> ISO
  if (!/^\s*\d{4}-\d{2}-\d{2}/.test(v)) return null; // "05/12/2026" bi doc thanh thang 5
  const d = new Date(v.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T"));
  return isNaN(d.getTime()) ? null : d;
}

// Kiem tra kieu mot truong theo cot "Kieu du lieu" cua tai lieu. Tra ve chuoi loi hoac null.
function typeProblem(f, v) {
  const t = f.name === "exchange_rate" ? "decimal" : String(f.type || "").toLowerCase().replace("?", ""); // ty gia hang mua tra lai: tai lieu ghi nham Int
  // Tai lieu ghi nham kieu: account_object_code (phieu thu) la Guid, refno_finance (ban hang) la Long, trong khi body mau cua MISA ghi ma va so chung tu dang chu.
  if ((/^guid/.test(t) && !/_id$/.test(f.name) && f.name !== "org_refid") || (/^long/.test(t) && /refno/.test(f.name))) return null;
  if (/^guid/.test(t)) return GUID.test(String(v)) ? null : `không phải GUID hợp lệ (${String(v).slice(0, 40)})`;
  if (/^(int|long)/.test(t)) return Number.isInteger(num(v)) ? null : `phải là số nguyên (đang là ${JSON.stringify(v)})`;
  if (/^decimal/.test(t)) return isNaN(num(v)) ? `phải là số (đang là ${JSON.stringify(v)})` : null;
  if (/^bool/.test(t)) return typeof v === "boolean" ? null : `phải là true/false (đang là ${JSON.stringify(v)})`;
  if (/^date/.test(t)) return parseDate(v) ? null : `không đọc được thành ngày giờ (${JSON.stringify(v)}); dùng dạng "2026-12-19 08:41:56.000"`;
  return null;
}

// Kiem tra mot doi tuong theo danh sach truong tai lieu.
// opts.severity(f): "error" | "warn" | "skip" cho truong bat buoc bi thieu.
function checkObject(obj, fields, label, out, opts = {}) {
  const sev = opts.severity || ((f) => (f.required && !f.conditional && (f.in_example || opts.strict) ? "error" : "warn"));
  for (const f of fields) {
    const v = obj[f.name];
    if (empty(v)) {
      if (!f.required || f.type?.startsWith("List<")) continue;
      const alt = ID_PAIRS[f.name];
      if (alt && alt.some((a) => !empty(obj[a]))) continue; // da co ma/ten thay cho id
      const s = sev(f);
      if (s === "skip") continue;
      const msg = `${label}: thiếu trường "${f.name}"${f.desc ? ` (${f.desc.split("\n")[0].slice(0, 60)})` : ""}.`;
      (s === "error" ? out.errors : out.warnings).push(msg);
      continue;
    }
    if (f.type?.startsWith("List<")) continue;
    const p = typeProblem(f, v);
    if (p) out.errors.push(`${label}: "${f.name}" ${p}.`);
    if (f.enum && !f.enum.includes(num(v)) && !(f.name === "vat_rate")) {
      out.warnings.push(`${label}: "${f.name}" = ${JSON.stringify(v)} không nằm trong danh sách tài liệu (${f.enum.join(", ")}).`);
    }
  }
}

const capped = (out) => out.errors.length + out.warnings.length >= MAX_MSGS;

function checkVoucher(v, i, out, dupRefno, spec) {
  const L = `Chứng từ #${i + 1}${v?.org_refno ? ` (${String(v.org_refno).replace(/[\x00-\x1F\x7F]/g, " ").slice(0, 60)})` : ""}`;
  if (!v || typeof v !== "object") return out.errors.push(`${L}: không phải đối tượng JSON.`);
  const key = spec.keys.get(String(v.voucher_type));
  if (empty(v.voucher_type)) out.errors.push(`${L}: thiếu voucher_type.`);
  if (!key) {
    if (!empty(v.voucher_type)) out.errors.push(`${L}: voucher_type ${JSON.stringify(v.voucher_type)} không có trong tài liệu API /save (hỗ trợ: ${[...spec.keys.keys()].join(", ")}).`);
    return;
  }
  const S = spec.vouchers[key];
  const hdrFields = S.header.filter((f) => !f.type?.startsWith("List<"));

  // branch_id: AMIS bo qua am tham ban ghi thieu (kiem thu 12/2026); tai lieu cung danh dau x o header.
  if (empty(v.branch_id)) out.errors.push(`${L}: thiếu branch_id. AMIS có thể bỏ qua chứng từ mà không báo lỗi (lấy bằng get_dictionary data_type = 6).`);
  // Chuyen kho noi bo (2032): khong co hop dong, phuong tien, doi tuong nhu van chuyen noi bo co hoa don (2030) hay gui dai ly (2031).
  const inner = key === "in_transfer" && num(v.reftype) === 2032;
  checkObject(v, hdrFields.filter((f) => f.name !== "branch_id" && !(inner && /^(account_object|transport|contract)/.test(f.name))), L, out);

  // org_refno trung trong cung lo: AMIS xem la mot de nghi (UNCERTAIN -> canh bao)
  if (!empty(v.org_refno)) {
    if (dupRefno.has(v.org_refno)) out.warnings.push(`${L}: org_refno trùng với chứng từ khác trong cùng lô.`);
    dupRefno.add(v.org_refno);
  }

  // reftype hop le theo tai lieu: da kiem enum o checkObject (header.reftype). Dich vu -> reftype rieng.
  const rt = num(v.reftype);
  const details = Array.isArray(v.detail) ? v.detail : null;
  if (!details || !details.length) {
    out.errors.push(`${L}: thiếu detail (danh sách dòng chi tiết, tài liệu đánh dấu bắt buộc).`);
    return;
  }
  if (details.length > MAX_DETAIL) {
    out.errors.push(`${L}: ${details.length} dòng chi tiết, vượt giới hạn ${MAX_DETAIL} dòng/chứng từ (không kiểm tra từng dòng).`);
    return;
  }

  // Dieu kien: ban hang kiem phieu xuat kho (sa_voucher.in_outward: "Bat buoc khi is_sale_with_outward = true")
  if (key === "sa_voucher") {
    if (v.is_sale_with_outward === true) {
      if (!v.in_outward || typeof v.in_outward !== "object") out.errors.push(`${L}: is_sale_with_outward = true nhưng thiếu đối tượng in_outward (tài liệu: bắt buộc).`);
      else checkObject(v.in_outward, S.sub.in_outward || [], `${L} › in_outward`, out, { strict: spec === KT });
    } else if (v.in_outward) {
      out.warnings.push(`${L}: có in_outward nhưng is_sale_with_outward không phải true; AMIS có thể bỏ qua hoặc xung đột.`);
    }
    if (Number(v.include_invoice) === 1) {
      if (!v.sa_invoice && empty(v.inv_no)) out.warnings.push(`${L}: include_invoice = 1 (nhận kèm hóa đơn) nhưng không có sa_invoice / inv_no / inv_series / inv_template_no / inv_date.`);
      else if (v.sa_invoice) checkObject(v.sa_invoice, S.sub.sa_invoice || [], `${L} › sa_invoice`, out);
    }
  } else {
    // doi tuong long nhau khac (in_inward, sa_invoice, pu_invoice...): neu co thi kiem tra nhe (canh bao)
    for (const [sk, fields] of Object.entries(S.sub)) {
      if (/^Thông/.test(sk) || !v[sk] || typeof v[sk] !== "object") continue;
      checkObject(v[sk], fields, `${L} › ${sk}`, out);
    }
  }

  // Dich vu dung reftype "hang hoa & dich vu"
  const hasService = details.some((d) => Number(d?.inventory_item_type) === 2);
  if (key === "sa_voucher" && hasService && SERVICE_REFTYPE[rt]) {
    out.warnings.push(`${L}: có dòng dịch vụ (inventory_item_type = 2) nhưng reftype = ${rt} (hàng hóa, dịch vụ). Tài liệu có reftype riêng ${SERVICE_REFTYPE[rt]} (bán dịch vụ trong nước) không cần kho.`);
  }

  // Chi tiet
  const hasItems = S.detail.some((f) => f.name === "inventory_item_code"); // thu, chi, chung tu khac khong co hang hoa o dong
  const sums = { amount: 0, amount_oc: 0, vat: 0, vat_oc: 0, disc: 0, disc_oc: 0 };
  for (let j = 0; j < details.length && !capped(out); j++) {
    const d = details[j];
    const DL = `${L} › dòng ${j + 1}`;
    if (!d || typeof d !== "object") { out.errors.push(`${DL}: không phải đối tượng JSON.`); continue; }
    const isDesc = d.is_description === true;
    // sa_voucher_detail: kho bat buoc (x). Voi reftype dich vu tai lieu khong noi ro -> chi canh bao.
    const sev = (f) => {
      if (isDesc && /^(inventory_item|stock|unit|main_unit|main_quantity|main_convert|quantity|unit_price|amount|debit|credit|vat|discount)/.test(f.name)) return "skip";
      // Khong tra duoc qua API, hoac amiskt-rules.js tu dien: thieu thi ke toan chon khi lap, khong bat nguoi goi bia ma.
      if (f.name === "purchase_purpose_id" || f.name === "inventory_resale_type_id") return "warn";
      if (/^stock_/.test(f.name) && IS_SERVICE_REFTYPE.has(rt)) return "warn";
      if (/^stock_/.test(f.name) && ((key === "pu_voucher" && ((rt >= 312 && rt <= 316) || (rt >= 324 && rt <= 328))) || [3032, 3033].includes(rt))) return "skip"; // mua hang, tra lai khong qua kho
      if (f.required && !f.conditional && f.in_example) return "error";
      return "warn";
    };
    checkObject(d, S.detail, DL, out, { severity: sev });
    // inventory_item_id/code: "nếu is_description = false thì không được bỏ trống" (ID_PAIRS da cho phep code)
    if (!isDesc && hasItems && empty(d.inventory_item_id) && empty(d.inventory_item_code)) {
      out.errors.push(`${DL}: is_description không phải true nhưng thiếu cả inventory_item_id lẫn inventory_item_code.`);
    }
    // vat_rate: vat_amount bat buoc khi co vat_rate; vat_rate = -3 -> other_vat_rate
    if (!empty(d.vat_rate)) {
      const vr = num(d.vat_rate);
      if (!VAT_CODES.has(vr)) out.warnings.push(`${DL}: vat_rate = ${JSON.stringify(d.vat_rate)} không thuộc mã thuế suất trong tài liệu (0, 5, 8, 10, -1 KCT, -2 KKKNT, -3 KHAC).`);
      if (empty(d.vat_amount)) out.errors.push(`${DL}: có vat_rate nhưng thiếu vat_amount (tài liệu: bắt buộc khi có vat_rate).`);
      if (empty(d.vat_amount_oc)) out.errors.push(`${DL}: có vat_rate nhưng thiếu vat_amount_oc (tài liệu: bắt buộc khi có vat_rate).`);
      if (vr === -3 && empty(d.other_vat_rate)) out.errors.push(`${DL}: vat_rate = -3 (KHAC) nhưng thiếu other_vat_rate.`);
      const net = num(d.amount) - (num(d.discount_amount) || 0);
      if (!empty(d.vat_amount) && !empty(d.amount) && vr > 0 && !(key === "pu_voucher" && rt >= 318 && rt <= 328) && Math.abs(net * vr / 100 - num(d.vat_amount)) > Math.max(TOL, 1)) {
        out.warnings.push(`${DL}: vat_amount ${d.vat_amount} lệch so với amount × ${vr}% = ${fmt(net * vr / 100)} (amount đã trừ chiết khấu).`);
      }
    }
    if (!isDesc) {
      // amount = quantity * unit_price (canh bao; co the lam tron)
      const q = num(d.quantity), p = num(d.unit_price), a = num(d.amount_oc);
      if (!isNaN(q) && !isNaN(p) && !isNaN(a) && Math.abs(q * p - a) > TOL && num(d.discount_amount_oc) === 0) {
        out.warnings.push(`${DL}: amount_oc ${d.amount_oc} khác quantity × unit_price = ${fmt(q * p)}.`);
      }
      const ex = num(v.exchange_rate);
      if (!isNaN(ex) && ex === 1 && !isNaN(num(d.amount)) && !isNaN(a) && Math.abs(num(d.amount) - a) > TOL) {
        out.warnings.push(`${DL}: exchange_rate = 1 nhưng amount (${d.amount}) khác amount_oc (${d.amount_oc}).`);
      }
    }
    sums.amount += num(d.amount) || 0; sums.amount_oc += num(d.amount_oc) || 0;
    sums.vat += num(d.vat_amount) || 0; sums.vat_oc += num(d.vat_amount_oc) || 0;
    sums.disc += num(d.discount_amount) || 0; sums.disc_oc += num(d.discount_amount_oc) || 0;
  }
  if (capped(out)) return;

  // Tong tien (chi khi header co cac truong tong, vd sa_voucher/sa_invoice/pu_*...)
  const T = (k) => num(v[k]);
  const cmp = (label, a, b, level = "error") => {
    if (isNaN(a) || isNaN(b)) return;
    if (Math.abs(a - b) > TOL) (level === "error" ? out.errors : out.warnings).push(`${L}: ${label}: ${fmt(a)} ≠ ${fmt(b)} (lệch ${fmt(Math.abs(a - b))}, sai số cho phép ${TOL} VND).`);
  };
  if ("total_sale_amount" in v) {
    cmp("tổng detail.amount ≠ total_sale_amount", sums.amount, T("total_sale_amount"));
    cmp("tổng detail.amount_oc ≠ total_sale_amount_oc", sums.amount_oc, T("total_sale_amount_oc"));
  }
  // Tong thue: lech chi la canh bao (tien thue co the lam tron theo hoa don)
  if ("total_vat_amount" in v) {
    cmp("tổng detail.vat_amount ≠ total_vat_amount", sums.vat, T("total_vat_amount"), "warn");
    cmp("tổng detail.vat_amount_oc ≠ total_vat_amount_oc", sums.vat_oc, T("total_vat_amount_oc"), "warn");
  }
  if ("total_discount_amount" in v) cmp("tổng detail.discount_amount ≠ total_discount_amount", sums.disc, T("total_discount_amount"), "warn");
  const imported = key === "pu_voucher" && rt >= 318 && rt <= 328; // nhap khau: thue GTGT nop hai quan, khong nam trong tien thanh toan cho nha cung cap
  if (imported) return;
  // total_amount = sale + vat - discount (cong thuc tu tai lieu: Tong tien thanh toan)
  if (["total_sale_amount", "total_vat_amount", "total_discount_amount", "total_amount"].every((k) => !isNaN(T(k)))) {
    cmp("total_amount ≠ total_sale_amount + total_vat_amount − total_discount_amount", T("total_amount"), T("total_sale_amount") + T("total_vat_amount") - T("total_discount_amount"), "warn");
  }
  if (["total_sale_amount_oc", "total_vat_amount_oc", "total_discount_amount_oc", "total_amount_oc"].every((k) => !isNaN(T(k)))) {
    cmp("total_amount_oc ≠ total_sale_amount_oc + total_vat_amount_oc − total_discount_amount_oc", T("total_amount_oc"), T("total_sale_amount_oc") + T("total_vat_amount_oc") - T("total_discount_amount_oc"), "warn");
  }
}

// Danh muc (save_dictionary): thiet that thieu id/ma/ten/loai/branch moi bao loi; con lai (gender, description,
// inactive, organization_unit_id...) tai lieu danh dau x nhung kiem thu 12/2026 AMIS van nhan khi thieu -> canh bao.
function checkDictionary(item, i, out) {
  const L = `Danh mục #${i + 1}`;
  if (!item || typeof item !== "object") return out.errors.push(`${L}: không phải đối tượng JSON.`);
  const dt = num(item.dictionary_type);
  const entry = Object.values(SCHEMA.dictionaries).find((d) => d.dictionary_type === dt);
  if (!entry) {
    return out.errors.push(`${L}: dictionary_type ${JSON.stringify(item.dictionary_type)} không có trong tài liệu save_dictionary (hỗ trợ: ${Object.values(SCHEMA.dictionaries).map((d) => d.dictionary_type).join(", ")}).`);
  }
  const L2 = `${L} (${entry.title}${item[Object.keys(item).find((k) => /_(code|number)$/.test(k))] ? ` ${item[Object.keys(item).find((k) => /_(code|number)$/.test(k))]}` : ""})`;
  if (empty(item.branch_id)) out.errors.push(`${L2}: thiếu branch_id. AMIS sẽ bỏ qua bản ghi mà không báo lỗi.`);
  const core = (f) => /(_id|_code|_name|_number)$/.test(f.name) || /^dictionary_type$|^branch_id$|_type$/.test(f.name);
  checkObject(item, entry.fields.filter((f) => f.name !== "branch_id"), L2, out, {
    severity: (f) => {
      // khoa chinh: id co the thay bang ma (vd inventory_item_id <-> inventory_item_code)
      if (f.name === "organization_unit_id" && dt === 1 && item.is_employee !== true) return "skip"; // tai lieu: chi bat buoc voi nhan vien
      if (/_id$/.test(f.name) && !/^(branch_id|organization_unit_id)$/.test(f.name)) return "warn";
      return core(f) ? "error" : "warn";
    },
  });
}

export function validateAmisktWrite(pathname, body, spec = KT) {
  const out = { ok: true, errors: [], warnings: [] };
  const isDict = SAVE_DICT.test(pathname || "");
  const isVoucher = spec !== KT || SAVE_VOUCHER.test(pathname || "");
  if (!isDict && !isVoucher) return out;
  if (!body || typeof body !== "object") {
    out.errors.push("Body không phải đối tượng JSON.");
  } else {
    // Body gom: org_company_code + voucher[] (hoac dictionary[]) (mo ta endpoint /save, /save_dictionary)
    if (empty(body.org_company_code)) out.warnings.push("Thiếu org_company_code (lớp bảo vệ sẽ tự điền từ cấu hình nếu có).");
    const items = isDict ? body.dictionary : body.voucher;
    const name = isDict ? "dictionary" : "voucher";
    if (!Array.isArray(items) || !items.length) out.errors.push(`Thiếu mảng "${name}" hoặc mảng rỗng.`);
    else if (items.length > MAX_ITEMS) out.errors.push(`Mảng "${name}" có ${items.length} phần tử, vượt giới hạn kiểm tra ${MAX_ITEMS}/lần gọi (không kiểm tra từng phần tử). Chia nhỏ thành nhiều lần gọi.`);
    else if (isDict) { for (let i = 0; i < items.length && !capped(out); i++) checkDictionary(items[i], i, out); }
    else {
      const dup = new Set();
      for (let i = 0; i < items.length && !capped(out); i++) checkVoucher(items[i], i, out, dup, spec);
    }
  }
  out.ok = out.errors.length === 0;
  const total = out.errors.length + out.warnings.length;
  if (total >= MAX_MSGS) {
    // Cat tran: giu toi da MAX_MSGS muc (uu tien loi), them dong ghi chu so muc bi bo.
    const errs = out.errors.slice(0, MAX_MSGS);
    const warns = out.warnings.slice(0, MAX_MSGS - errs.length);
    const dropped = total - errs.length - warns.length;
    const note = dropped > 0 ? `...và ${dropped} mục khác (đã dừng liệt kê để tránh quá dài)` : "...và có thể còn mục khác (đã dừng kiểm tra khi đủ " + MAX_MSGS + " mục)";
    out.errors = errs;
    out.warnings = warns;
    (out.warnings.length || !out.errors.length ? out.warnings : out.errors).push(note);
  }
  return out;
}

export const AMISKT_SCHEMA_INFO = {
  vouchers: Object.keys(SCHEMA.vouchers),
  dictionaries: Object.fromEntries(Object.values(SCHEMA.dictionaries).map((d) => [d.dictionary_type, d.title])),
};
