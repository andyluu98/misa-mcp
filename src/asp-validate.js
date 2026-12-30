// Kiem tra truoc khi ghi MISA ASP: POST /asp/v1/save va DELETE /asp/v1/delete. Bang truong: src/asp-schema.json, sinh boi scripts/build-asp-schema.py tu ASP.json.
// Luat chung (truong bat buoc, kieu, thue, tong tien) dung lai cua AMIS Ke toan vi tai lieu hai ben ghi cung cau truc. Khac biet that theo tai lieu:
//   - 19 loai chung tu, body chi gom org_company_code va voucher; khong co API ghi danh muc, khong co danh muc tai khoan ngan hang (data_type 8).
//   - reftype it hon o ban hang (khong co 3534-3536, 3538); giam gia hang mua (14) co khoi pu_invoice thay vi truong hoa don nam o tung dong.
//   - truong bat buoc lech mot so cho (vd tai khoan no, co cua dong chi tien khong bat buoc). CHUA doi chieu voi MISA ASP that nen chi canh bao, khong chan.
import { readFileSync } from "node:fs";
import { validateAmisktWrite } from "./amiskt-validate.js";

export const ASP_SCHEMA = JSON.parse(readFileSync(new URL("./asp-schema.json", import.meta.url), "utf8"));
const SPEC = { vouchers: ASP_SCHEMA.vouchers, keys: new Map(Object.entries(ASP_SCHEMA.vouchers).map(([k, v]) => [String(v.voucher_type), k])) };
export const aspVoucher = (type) => ASP_SCHEMA.vouchers[SPEC.keys.get(String(type ?? "").trim())];
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const FILLED = ["main_quantity", "main_convert_rate", "exchange_rate_operator", "main_unit_id", "main_unit_name"]; // he thong tu dien (amiskt-units.js)
const show = (k) => String(k).replace(/[^\w.-]/g, "?").slice(0, 40);

function strange(v, i) {
  const s = aspVoucher(v.voucher_type);
  if (!s) return [];
  const la = new Set(), scan = (o, fields, at) => { if (isObj(o)) for (const k of Object.keys(o)) if (!/^custom_field\d*$/.test(k) && !FILLED.includes(k) && !fields.some((f) => f.name === k)) la.add(at + show(k)); };
  const head = [...s.header, { name: "detail" }, ...Object.keys(s.sub).map((name) => ({ name }))];
  scan(v, head, "");
  for (const d of Array.isArray(v.detail) ? v.detail : []) scan(d, s.detail, "detail.");
  for (const [k, f] of Object.entries(s.sub)) for (const o of [v[k]].flat()) scan(o, f, `${k}.`);
  return la.size ? [`Chứng từ #${i + 1}: trường không có trong tài liệu MISA ASP của loại ${s.title}: ${[...la].slice(0, 15).join(", ")}${la.size > 15 ? "..." : ""}. MISA có thể bỏ qua mà không báo; kiểm tra lại cách viết.`] : [];
}

export function validateAspSave(body) {
  const r = validateAmisktWrite("/asp/v1/save", body, SPEC);
  const fix = (l) => l.map((s) => s.replace(/AMIS Kế toán|AMIS/g, "MISA ASP"));
  r.errors = fix(r.errors); r.warnings = fix(r.warnings);
  if (Array.isArray(body?.dictionary) ? body.dictionary.length : body?.dictionary) r.warnings.unshift("Body có phần dictionary: tài liệu MISA ASP ghi body chỉ gồm org_company_code và voucher, danh mục kèm theo có thể bị bỏ qua. Tạo danh mục trên phần mềm trước.");
  (Array.isArray(body?.voucher) ? body.voucher : []).slice(0, 50).forEach((v, i) => { if (isObj(v)) r.warnings.push(...strange(v, i)); });
  return r;
}

export function validateAspDelete(body) {
  const errors = [], seen = new Set(), l = body?.voucher;
  if (!Array.isArray(l) || !l.length) errors.push('Thiếu mảng "voucher" hoặc mảng rỗng: mỗi phần tử gồm voucher_type và org_refid.');
  else l.forEach((v, i) => {
    const L = `Đề nghị #${i + 1}`;
    if (!isObj(v)) return errors.push(`${L}: không phải đối tượng JSON.`);
    if (!aspVoucher(v.voucher_type)) errors.push(`${L}: voucher_type thiếu hoặc không có trong tài liệu MISA ASP (${[...SPEC.keys.keys()].join(", ")}).`);
    if (typeof v.org_refid !== "string" || !v.org_refid.trim()) errors.push(`${L}: thiếu org_refid (mã gốc đã dùng khi đẩy chứng từ).`);
    else if (seen.has(v.org_refid.toLowerCase())) errors.push(`${L}: org_refid trùng với đề nghị khác trong cùng lệnh.`);
    else seen.add(v.org_refid.toLowerCase());
    return undefined;
  });
  return { ok: !errors.length, errors, warnings: ["Chỉ xóa được đề nghị CHƯA lập thành chứng từ kế toán. Đã lập rồi thì phải xử lý trên MISA ASP."] };
}

// Bang truong de xem truoc khi soan noi dung (misa_describe_endpoint): lay loai theo vi du cua chinh API do.
export function aspFields(ep) {
  if (!/^\/asp\/v1\/save$/i.test(ep.path)) return undefined;
  let s;
  try { s = aspVoucher(JSON.parse(ep.body_example).voucher[0].voucher_type); } catch { return undefined; }
  if (!s) return undefined;
  const brief = (l) => l.map((f) => `${f.name}${f.type ? ` (${f.type})` : ""}${f.required ? " *" : ""}${f.desc ? `: ${f.desc}` : ""}`);
  return { truong_ghi_chu: "Dấu * là trường tài liệu ghi bắt buộc.", truong: brief(s.header), truong_detail: brief(s.detail), ...Object.fromEntries(Object.entries(s.sub).map(([k, l]) => [`truong_${k}`, brief(l)])) };
}
