// Gioi han tung nhan vien: theo kho, chi nhanh (AMIS Ke toan, ASP), theo nguoi phu trach va kho tren CRM. MISA khong phan quyen, nen day la hang rao duy nhat.
//
// Nguyen tac:
//  1. Khong co truong `gioi_han` = khong gioi han. Truong co mat ma hong = chan nguoi do, khong hieu la khong gioi han.
//  2. Co gioi han kho thi MAC DINH CAM: chi goi duoc cac API kiem duoc theo kho, chi nhanh; vai tro cho phep cung khong mo them.
//     Quan tri co the mo rieng mot so nghiep vu XEM khong tach duoc theo kho (cho_xem): nguoi do thay so lieu ca cong ty.
//  3. KHONG TIN bo loc cua MISA: loc lai tung dong tra ve. Dong khong ro thuoc ai, kho nao thi bo.
//  4. id, ma kho chi co nghia trong san pham da tra ra chung: kho "K1" cua AMIS Ke toan khac kho "K1" cua ASP va cua CRM.
import { PermissionError, TYPE_TABLES, SCOPES, ENDPOINT_SCOPE, ACTION_IDS, actionOf } from "./permissions.js";
import { isObj, own, lower, deny, hideStock } from "./limit-base.js";
import { amisCall, apiOf, STOCK_APIS } from "./limits-amis.js";
import { crmCall, crmSees, sameName } from "./limits-crm.js";

// ---- Ban ghi gioi han trong nhan-vien.json ----
// { san_pham, kho: [{ id, ma, ten }], chi_nhanh?: [{ id, ma, ten }], cho_xem?: [nghiep vu], phu_trach?: [ten], kho_crm?: [{ id, ma, ten }] }
// Phai co it nhat mot trong kho, phu_trach, kho_crm. san_pham, chi_nhanh, cho_xem di kem kho.
export const LIMIT_PRODUCTS = ["AMISKT", "ASP"];
// Nghiep vu XEM khong tach duoc theo kho ma quan tri duoc phep mo ca cong ty. Khong co ton_kho, kho, crm_kho: phan do phai theo kho.
export const OPENABLE = ["doi_tuong", "cong_no", "ngan_hang", "to_chuc", "chi_phi", "hoa_don", "hoa_don_dau_vao", "crm_hang_hoa"];
const KEYS = ["san_pham", "kho", "chi_nhanh", "cho_xem", "phu_trach", "kho_crm"];
const text = (s) => typeof s === "string" && s.length <= 200 && !/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/.test(s);
const unique = (l) => new Set(l).size === l.length;
const list = (l, ok) => Array.isArray(l) && l.length > 0 && l.every(ok);
const places = (l, needCode) => list(l, (p) => isObj(p) && Object.keys(p).every((k) => ["id", "ma", "ten"].includes(k)) && typeof p.id === "string" && /^[\w-]{1,64}$/.test(p.id) && text(p.ma) && text(p.ten) && (!needCode || p.ma.trim()))
  && unique(l.map((p) => lower(p.id))) && unique(l.filter((p) => p.ma).map((p) => lower(p.ma)));
const opt = (g, k, ok) => !own(g, k) || ok(g[k]);
export const validLimit = (g) => isObj(g) && Object.keys(g).every((k) => KEYS.includes(k)) && ["kho", "phu_trach", "kho_crm"].some((k) => own(g, k))
  && (own(g, "kho") ? LIMIT_PRODUCTS.includes(g.san_pham) && places(g.kho, true) : !["san_pham", "chi_nhanh", "cho_xem"].some((k) => own(g, k)))
  && opt(g, "chi_nhanh", (l) => places(l, false)) && opt(g, "kho_crm", (l) => places(l, true))
  && opt(g, "cho_xem", (l) => list(l, (s) => OPENABLE.includes(s)) && unique(l))
  && opt(g, "phu_trach", (l) => list(l, (s) => text(s) && s.trim() && s.length <= 100 && !/[\u00AD\u061C\u180E]/.test(s)) && unique(l.map(sameName)));
export const LIMIT_BROKEN = "Giới hạn của tài khoản này đang ghi sai nên tài khoản tạm bị chặn.";
export function limitOf(u) {
  if (!own(u, "gioi_han")) return null;
  if (!validLimit(u.gioi_han)) throw new PermissionError(LIMIT_BROKEN);
  return u.gioi_han;
}
const codes = (l) => l.map((p) => p.ma || p.ten || p.id).join(", ");
export const limitText = (g) => [
  g.kho && `kho ${codes(g.kho)}`, g.chi_nhanh && `chi nhánh ${codes(g.chi_nhanh)}`, g.kho_crm && `kho CRM ${codes(g.kho_crm)}`, g.phu_trach && `CRM do ${g.phu_trach.join(", ")} phụ trách`,
  g.cho_xem && `xem CẢ CÔNG TY: ${g.cho_xem.join(", ")}`,
].filter(Boolean).join("; ");
// Nhan ngan cho danh sach va nhat ky. Khong nem loi.
export const limitLabel = (u) => (!own(u, "gioi_han") ? "" : validLimit(u.gioi_han) ? limitText(u.gioi_han) : "GHI SAI, ĐANG BỊ CHẶN");

// `moi` co mo rong hon `cu` khong (cu hong = dang bi chan han, nen dat lai cung la mo). can(hanh dong, nghiep vu): vai tro va quyen them cho phep.
export function widens(cu, moi, can = () => false) {
  if (!validLimit(cu)) return true;
  const more = (k, key) => !!cu[k] && !!moi[k] && moi[k].some((p) => !cu[k].some((q) => key(q) === key(p)));
  const id = (p) => lower(p.id);
  if (more("kho", id) || more("chi_nhanh", id) || more("kho_crm", id) || more("phu_trach", sameName)) return true;
  if ((cu.kho && moi.kho && cu.san_pham !== moi.san_pham) || (cu.kho && !moi.kho) || (cu.chi_nhanh && !moi.chi_nhanh) || (cu.phu_trach && !moi.phu_trach && !moi.kho) || (cu.kho_crm && !moi.kho_crm && !moi.kho)) return true;
  return !!moi.cho_xem?.some((s) => !cu.cho_xem?.includes(s)) || ACTION_IDS.some((a) => Object.keys(SCOPES).some((s) => can(a, s) && limitAllows(moi, a, s) && !limitAllows(cu, a, s)));
}

// ---- Viec nguoi bi gioi han con lam duoc (vai tro van phai cho phep) ----
// tai_khoan: phieu nhap, xuat bat buoc ghi tai khoan no, co; danh muc nay dung chung, khong mang so lieu cua kho nao.
const OF_STOCK = ["hang_hoa", "kho", "ton_kho", "tai_khoan"];
const OF_BRANCH = ["ct_thu_chi", "ct_mua_hang", "ct_ban_hang", "ct_khac"]; // chung tu khong nhat thiet co kho: chi khi kiem duoc chi nhanh
export function limitAllows(g, action, scope) {
  if (!g) return true;
  if (["crm_khach_hang", "crm_don_hang"].includes(scope)) return !!g.phu_trach || !g.kho;
  if (scope === "crm_kho") return g.kho_crm ? action !== "xoa" : !g.kho;
  if (!g.kho) return true;
  if (action === "xem") return OF_STOCK.includes(scope) || !!g.cho_xem?.includes(scope) || (g.san_pham === "AMISKT" && (scope === "ket_qua_ghi" || (scope === "cong_no" && !!g.chi_nhanh)));
  // Xoa: chi de nghi do chinh nguoi do gui (limits-amis.js); ASP khong co API xoa.
  return (action === "ghi" || (action === "xoa" && g.san_pham === "AMISKT")) && (scope === "ct_kho" || (!!g.chi_nhanh && OF_BRANCH.includes(scope)));
}
const typeScope = (table, v) => (own(TYPE_TABLES[table], String(v)) ? TYPE_TABLES[table][String(v)] : null);
// API co hien trong danh sach cua nguoi bi gioi han khong.
export function limitSees(g, ep) {
  const s = ENDPOINT_SCOPE.get(ep.id), act = actionOf(ep), crm = crmSees(g, ep, s);
  if (crm !== null) return crm;
  if (!g.kho) return true;
  if (act === "xem" && g.cho_xem?.includes(s)) return true;
  const api = apiOf(g, ep.product, ep.path);
  try {
    const b = typeof ep.body_example === "string" && ep.body_example ? JSON.parse(ep.body_example) : ep.body_example;
    const dict = /\/get_dictionary(_delete)?$/.test(ep.path) ? typeScope("DATA_TYPE", b.data_type) : null;
    if (dict && g.cho_xem?.includes(dict)) return true;
    if (api === "get_dictionary") return limitAllows(g, "xem", dict);
    if (api === "save") return b.voucher.every((v) => limitAllows(g, "ghi", typeScope("VOUCHER_TYPE", v.voucher_type)) && String(v.voucher_type) !== "10");
  } catch { return false; }
  if (api === "delete") return Object.values(TYPE_TABLES.VOUCHER_TYPE).some((x) => limitAllows(g, "xoa", x));
  return STOCK_APIS.includes(api) || (["get_list_acc_obj_debt", "get_call_back_detail_error"].includes(api) && limitAllows(g, "xem", s));
}
// Ten nghiep vu con dung duoc, de hien cho quan tri va cho chinh nguoi do.
export const limitedScopes = (g, action, l) => (!g ? l : (l.includes("*") ? Object.keys(SCOPES) : l).filter((s) => limitAllows(g, action, s)));

// ---- Kiem mot lenh goi ----
// need = [[hanh dong, nghiep vu], ...] ma lenh nay can (authorizeCall). sent() = [{ id, luc, loai, so }] chung tu nguoi nay da gui.
// `final` = false: lan kiem dau, truoc khi he thong tu dien branch_id cho chung tu.
// Tra ve null neu gioi han khong dung toi lenh nay, hoac:
//   body, query  noi dung se gui (da ep pham vi)
//   show(du lieu MISA tra ve, { http, het, loi }) = { response, note, bo, http } da loc
//   pages        doc nhieu trang trong mot lenh (vi loc sau khi phan trang)
//   refs         he thong tu dat org_refid
//   check({ get, rows, gui, nguoi })   kiem bang cach doc CRM (get) hoac danh muc MISA (rows), nem loi neu ngoai pham vi; gui = true: ngay truoc khi gui
export function limitCall(g, call) {
  if (call.code === "AMISCRM") { const p = crmCall(g, call); if (p !== undefined) return p; }
  if (!g.kho) return null;
  const opened = call.read && call.need?.length > 0 && call.need.every(([a, s]) => a === "xem" && g.cho_xem?.includes(s));
  if (opened) {
    const map = call.need.some(([, s]) => s === "crm_hang_hoa") ? hideStock : (d) => d; // hang hoa CRM: khong de lo ton kho qua duong nay
    return { body: call.body, show: (d) => ({ response: map(d), note: { ghi_chu: "Dữ liệu của cả công ty: quản trị đã mở nghiệp vụ này cho tài khoản, không lọc theo kho." }, bo: 0 }) };
  }
  const p = amisCall(g, call);
  if (p) return p;
  const s = call.need?.find(([a, x]) => a === "xem" && OPENABLE.includes(x))?.[1];
  throw deny(g, `Tài khoản bị giới hạn theo kho, chi nhánh nên không dùng được chức năng này, kể cả khi vai trò cho phép: dữ liệu của chức năng này không tách được theo kho, chi nhánh.${s ? ` Nếu công việc cần xem "${SCOPES[s]}" của cả công ty, quản trị có thể mở bằng lệnh gioi-han với --cho-xem ${s}.` : ""}`);
}
