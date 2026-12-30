// Phan dung chung cua cac gioi han tung nguoi: thong bao tu choi, doc doi tuong long nhau, loc dong MISA tra ve.
import { PermissionError, fold } from "./permissions.js";

export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const empty = (v) => v === undefined || v === null || v === "";
export const lower = (v) => String(v).toLowerCase();

const listText = (l) => l.map((p) => `${[p.ma, p.ten].filter(Boolean).join(" ")} (id ${p.id})`).join("; ");
const scopeNote = (g) => `Phạm vi của tài khoản: ${[
  g.kho && `kho ${listText(g.kho)}`, g.chi_nhanh && `chi nhánh ${listText(g.chi_nhanh)}`, g.kho_crm && `kho CRM ${listText(g.kho_crm)}`, g.phu_trach && `người phụ trách trên CRM: ${g.phu_trach.join(", ")}`,
].filter(Boolean).join("; ")}. Cần mở rộng thì liên hệ quản trị của công ty.`;
export const deny = (g, s) => new PermissionError(`${s} ${scopeNote(g)}`);
export function pick(g, list, v, field, what) {
  if (empty(v)) {
    if (list.length === 1) return list[0];
    throw deny(g, `Tài khoản được dùng nhiều ${what}. Hãy gọi riêng từng ${what}, điền ${field} là id của ${what} đó.`);
  }
  const p = typeof v === "string" && list.find((x) => lower(x.id) === lower(v));
  if (!p) throw deny(g, `${field} không thuộc phạm vi ${what} được phép (phải là id, không phải mã hay tên).`);
  return p;
}

export const PLACE_LIKE = /stock|warehouse|branch|(^|_)kho(_|$)/;
// Di qua moi doi tuong long nhau, ke ca JSON nam trong chuoi. Tra ve false neu khong doc het duoc ma chuoi do co nhac toi `like`.
export function eachObject(v, fn, like = PLACE_LIKE, depth = 0) {
  if (depth > 20) return false;
  if (typeof v === "string" && /^\s*["[{]/.test(v)) { try { v = JSON.parse(v); } catch { return !like.test(lower(v)); } if (typeof v === "string") return eachObject(v, fn, like, depth + 1); }
  if (!v || typeof v !== "object") return true;
  if (!Array.isArray(v)) fn(v);
  return Object.values(v).every((x) => eachObject(x, fn, like, depth + 1));
}
// Danh muc dung chung: an truong ve kho, so luong ton neu MISA co tra kem.
const STOCK_FIELD = /stock|warehouse|quantity|balance|closing|on_?hand|(^|_)(kho|ton)(_|$)/;
export function hideStock(v, depth = 0) {
  if (depth > 20) return "[đã ẩn]";
  if (Array.isArray(v)) return v.map((x) => hideStock(x, depth + 1));
  if (typeof v === "string" && /^\s*["[{]/.test(v) && STOCK_FIELD.test(lower(v))) { try { return hideStock(JSON.parse(v), depth + 1); } catch { return "[đã ẩn]"; } }
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !STOCK_FIELD.test(fold(k))).map(([k, x]) => [k, hideStock(x, depth + 1)]));
}
// Ngoai danh sach dong (Data) chi giu trang thai va loi: truong khac co the la so tong cua ca cong ty.
const META = /^_?(success|status|code|error|message|error_?(code|message|type)|system_?message)$/;
export const meta = (k, v) => (META.test(fold(k)) && (v === null || typeof v !== "object") ? [[k, typeof v === "string" ? v.slice(0, 300) : v]] : null);
// Tra loi cua lenh ghi: chi trang thai, loi va cau thong bao. Du lieu kem theo (ke ca JSON nam trong chuoi) khong kiem duoc pham vi nen bo.
export function statusOnly(res) {
  let bo = !isObj(res);
  const plain = (v) => typeof v !== "string" || !/[[{]/.test(v);
  const response = bo ? null : Object.fromEntries(Object.entries(res).flatMap(([k, v]) => {
    const m = fold(k) === "data" && (v === null || typeof v === "string") ? [[k, v && v.slice(0, 300)]] : meta(k, v);
    if (m && plain(v)) return m;
    if (!empty(v)) bo = true;
    return [];
  }));
  return { response, note: bo ? { ly_do: "Đã bỏ phần dữ liệu MISA trả kèm vì không kiểm được phạm vi kho, chi nhánh." } : undefined };
}
// kin: danh muc kho, khong noi so dong da bo vi do la so kho khac cua cong ty (nhat ky cua quan tri van ghi).
export function rowsOnly(res, keep, info, { map = (r) => r, kin = false } = {}) {
  let ngoai = 0, khong_ro = 0, la = !isObj(res);
  const rows = (d) => {
    if (empty(d)) return kin ? [] : d;
    if (!Array.isArray(d)) { la = true; return null; }
    return d.filter((r) => { const t = keep(r); if (t === "ngoai") ngoai++; else if (t !== true) khong_ro++; return t === true; }).map((r) => map(r));
  };
  const response = la ? null : Object.fromEntries(Object.entries(res).flatMap(([k, v]) => {
    if (fold(k) === "data") return [[k, rows(v)]];
    const m = meta(k, v);
    if (m) return m;
    if (!empty(v)) la = true;
    return [];
  }));
  const ly_do = [
    !kin && ngoai && `${ngoai} dòng thuộc kho, chi nhánh ngoài phạm vi`,
    khong_ro && `${kin ? "một số" : khong_ro} dòng không xác định được thuộc kho, chi nhánh nào`,
    la && "phần dữ liệu không theo dạng danh sách nên không kiểm được phạm vi",
  ].filter(Boolean);
  const bo = ngoai + khong_ro;
  if (kin) return { response, bo, note: { ...info, ly_do: ["Chỉ hiện các kho thuộc phạm vi", ...ly_do.map((x) => `đã bỏ ${x}`)].join("; ") + "." } };
  return { response, bo, note: { ...info, so_dong_da_bo: bo, ly_do: ly_do.length ? `Đã bỏ: ${ly_do.join("; ")}. Khi phân trang, tính skip theo số dòng hiện cộng số dòng đã bỏ.` : undefined } };
}
