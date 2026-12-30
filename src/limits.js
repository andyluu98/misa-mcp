// Gioi han tung nhan vien theo kho va chi nhanh. MISA khong phan quyen, nen day la hang rao duy nhat.
//
// Nguyen tac:
//  1. Khong co truong `gioi_han` = khong gioi han. Truong co mat ma hong = chan nguoi do, khong hieu la khong gioi han.
//  2. MAC DINH CAM: nguoi bi gioi han chi goi duoc cac API trong limitCall; vai tro cho phep cung khong mo them.
//  3. KHONG TIN bo loc cua MISA: loc lai tung dong tra ve. Dong khong ro thuoc kho nao thi bo va bao so dong da bo.
//  4. id, ma kho chi co nghia trong san pham da tra ra chung: kho "K1" cua AMIS Ke toan khac kho "K1" cua ASP.
import { PermissionError, TYPE_TABLES, SCOPES, fold } from "./permissions.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const empty = (v) => v === undefined || v === null || v === "";
const lower = (v) => String(v).toLowerCase();

// ---- Ban ghi gioi han trong nhan-vien.json: { san_pham, kho: [{ id, ma, ten }], chi_nhanh?: [{ id, ma, ten }] } ----
export const LIMIT_PRODUCTS = ["AMISKT", "ASP"];
const text = (s) => typeof s === "string" && s.length <= 200 && !/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/.test(s);
const unique = (l) => new Set(l).size === l.length;
const places = (l, needCode) => Array.isArray(l) && l.length > 0
  && l.every((p) => isObj(p) && Object.keys(p).every((k) => ["id", "ma", "ten"].includes(k)) && typeof p.id === "string" && /^[\w-]{1,64}$/.test(p.id) && text(p.ma) && text(p.ten) && (!needCode || p.ma.trim()))
  && unique(l.map((p) => lower(p.id))) && unique(l.filter((p) => p.ma).map((p) => lower(p.ma)));
export const validLimit = (g) => isObj(g) && Object.keys(g).every((k) => ["san_pham", "kho", "chi_nhanh"].includes(k)) && LIMIT_PRODUCTS.includes(g.san_pham) && places(g.kho, true) && (!own(g, "chi_nhanh") || places(g.chi_nhanh, false));
export const LIMIT_BROKEN = "Giới hạn kho, chi nhánh của tài khoản này đang ghi sai nên tài khoản tạm bị chặn.";
export function limitOf(u) {
  if (!own(u, "gioi_han")) return null;
  if (!validLimit(u.gioi_han)) throw new PermissionError(LIMIT_BROKEN);
  return u.gioi_han;
}
const codes = (l) => l.map((p) => p.ma || p.ten || p.id).join(", ");
export const limitText = (g) => `kho ${codes(g.kho)}${g.chi_nhanh ? `; chi nhánh ${codes(g.chi_nhanh)}` : ""}`;
// Nhan ngan cho danh sach va nhat ky. Khong nem loi.
export const limitLabel = (u) => (!own(u, "gioi_han") ? "" : validLimit(u.gioi_han) ? limitText(u.gioi_han) : "GHI SAI, ĐANG BỊ CHẶN");
// `moi` co mo rong hon `cu` khong (cu hong = dang bi chan han, nen dat lai cung la mo).
// congNo: vai tro hoac quyen them dang cho xem cong no, khi do them chi nhanh cho nguoi chi gioi han kho la mo them cong no.
const grows = (a, b) => b.some((p) => !a.some((q) => lower(q.id) === lower(p.id)));
export const widens = (cu, moi, congNo = false) => !validLimit(cu) || cu.san_pham !== moi.san_pham || grows(cu.kho, moi.kho) || (cu.chi_nhanh ? !moi.chi_nhanh || grows(cu.chi_nhanh, moi.chi_nhanh) : congNo && limitAllows(moi, "xem", "cong_no"));

// ---- Viec nguoi bi gioi han con lam duoc (vai tro van phai cho phep) ----
// tai_khoan: phieu nhap, xuat bat buoc ghi tai khoan no, co; danh muc nay dung chung, khong mang so lieu cua kho nao.
const OPEN = { xem: ["hang_hoa", "kho", "ton_kho", "tai_khoan"], ghi: ["ct_kho"] };
export const limitAllows = (g, action, scope) => !g || !!OPEN[action]?.includes(scope) || (action === "xem" && scope === "cong_no" && g.san_pham === "AMISKT" && !!g.chi_nhanh);
const typeScope = (table, v) => (own(TYPE_TABLES[table], String(v)) ? TYPE_TABLES[table][String(v)] : null);
const apiOf = (g, code, path) => { const m = /^\/(amiskt|asp)\/v1\/([a-z_]+)\/*$/.exec(lower(path)); return m && code === g.san_pham && m[1] === lower(code) ? m[2] : null; };
const STOCK_APIS = ["get_list_inventory_balance", "get_list_inventory_balance_delete"];
// API co hien trong danh sach cua nguoi bi gioi han khong.
export function limitSees(g, ep) {
  const api = apiOf(g, ep.product, ep.path);
  try {
    const b = typeof ep.body_example === "string" ? JSON.parse(ep.body_example) : ep.body_example;
    if (api === "get_dictionary") return limitAllows(g, "xem", typeScope("DATA_TYPE", b.data_type));
    if (api === "save") return b.voucher.every((v) => limitAllows(g, "ghi", typeScope("VOUCHER_TYPE", v.voucher_type)));
  } catch { return false; }
  return STOCK_APIS.includes(api) || (api === "get_list_acc_obj_debt" && limitAllows(g, "xem", "cong_no"));
}

// ---- Nhan ra kho, chi nhanh trong mot doi tuong ----
// Truong kho: [tien to_]stock_id | _code | _name, moi tien to (from_, to_, ten la khac) la mot kho rieng. Chi nhanh: branch_*, va organization_* ("xuat den chi nhanh").
const KHO = /^(.*?)_?(stock)_?(id|code|name)$/;
// organization_unit_*: MISA ghi chi nhanh o day trong dong ton kho (do tren MISA that 30/12/2026: organization_unit_id = branch_id), nen cung la chi nhanh.
const CHI_NHANH = /^(.*?)_?(branch|organization(?:_?unit)?)_?(id|code|name)$/;
const PART = { id: "id", code: "ma", name: "ten" };
// MISA that ghi id toan so 0 o truong kho khong dung (vd from_stock_id trong danh muc kho): coi nhu bo trong.
const noPlace = (v) => empty(v) || /^[0-]{36}$/.test(v);
// Tra ve Map(ten nhom -> [[phan, gia tri], ...]), chi gom gia tri khac rong. Nhom chinh ten la "stock" hoac "branch".
function groups(o, re) {
  const out = new Map();
  for (const [k, v] of Object.entries(o)) {
    const f = fold(k), m = noPlace(v) || /bank/.test(f) ? null : re.exec(f);
    if (!m) continue;
    const name = `${m[1] ? m[1] + "_" : ""}${m[2]}`;
    out.set(name, [...(out.get(name) || []), [PART[m[3]], v]]);
  }
  return out;
}
const usable = (grp) => !!grp?.some(([p]) => p !== "ten"); // chi co ten thi khong du de biet la kho nao
const fits = (p, [k, v]) => (k === "id" ? lower(v) === lower(p.id) : String(v) === p.ma);
// Noi dung gui di: id va ma da ghi phai cung chi MOT noi. Ten khong dung de doi chieu vi doi duoc tren MISA.
const resolve = (grp, list) => (usable(grp) ? list.find((p) => grp.every((x) => x[0] === "ten" || fits(p, x))) : undefined);
// Dong MISA tra ve: co id thi lay id lam chuan (ma co the vua duoc doi tren MISA), khong co id moi dung ma.
const resolveRow = (grp, list) => { const id = grp.filter(([k]) => k === "id"), by = id.length ? id : grp.filter(([k]) => k === "ma"); return by.length ? list.find((p) => by.every((x) => fits(p, x))) : undefined; };

// ---- Kiem lenh goi ----
const listText = (l) => l.map((p) => `${[p.ma, p.ten].filter(Boolean).join(" ")} (id ${p.id})`).join("; ");
const scopeNote = (g) => `Phạm vi của tài khoản: kho ${listText(g.kho)}${g.chi_nhanh ? `; chi nhánh ${listText(g.chi_nhanh)}` : ""}. Cần mở rộng thì liên hệ quản trị của công ty.`;
const deny = (g, s) => new PermissionError(`${s} ${scopeNote(g)}`);
function onlyKeys(g, body, allowed) {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw deny(g, `Tài khoản bị giới hạn theo kho, chi nhánh nên lệnh này chỉ nhận các trường ${allowed.join(", ")}, viết đúng chữ thường; trường "${k.slice(0, 40)}" không được phép.`);
}
function pick(g, list, v, field, what) {
  if (empty(v)) {
    if (list.length === 1) return list[0];
    throw deny(g, `Tài khoản được dùng nhiều ${what}. Hãy gọi riêng từng ${what}, điền ${field} là id của ${what} đó.`);
  }
  const p = typeof v === "string" && list.find((x) => lower(x.id) === lower(v));
  if (!p) throw deny(g, `${field} không thuộc phạm vi ${what} được phép (phải là id, không phải mã hay tên).`);
  return p;
}

// `final` = false: lan kiem dau, truoc khi he thong tu dien branch_id cho chung tu.
// Tra ve { body, show, kho }: body se gui (da ep kho, chi nhanh); show(du lieu MISA tra ve) = { response, note, bo } da loc;
// kho = cac kho dung trong chung tu, noi goi phai doi chieu voi danh muc hien tai cua MISA truoc khi gui.
export function limitCall(g, { code, path, body, read, final = true }) {
  const api = apiOf(g, code, path);
  const no = () => deny(g, "Tài khoản bị giới hạn theo kho, chi nhánh nên không dùng được chức năng này, kể cả khi vai trò cho phép: dữ liệu của chức năng này không tách được theo kho, chi nhánh.");
  if (!api || !isObj(body)) throw no();
  if (read && api === "get_dictionary") {
    const s = typeScope("DATA_TYPE", body.data_type);
    if (!limitAllows(g, "xem", s)) throw no();
    if (s === "kho") return { body, show: (d) => rowsOnly(d, inStock(g, g.kho), { kho_duoc_phep: g.kho }, { kin: true }) };
    return { body, show: (d) => rowsOnly(d, isObj, { ghi_chu: "Danh mục dùng chung toàn công ty; các trường về kho và số lượng đã được ẩn." }, { map: hideStock }) };
  }
  if (read && STOCK_APIS.includes(api)) {
    onlyKeys(g, body, ["org_company_code", "stock_id", "branch_id", "skip", "take", "last_sync_time"]);
    const kho = pick(g, g.kho, body.stock_id, "stock_id", "kho");
    if (!g.chi_nhanh) return { body: { ...body, stock_id: kho.id }, show: (d) => rowsOnly(d, inStock(g, [kho]), { kho }) };
    // Khong ep chi nhanh thi MISA cong gop ton cua moi chi nhanh vao mot so, loc theo dong khong go ra duoc.
    const chi_nhanh = pick(g, g.chi_nhanh, body.branch_id, "branch_id", "chi nhánh");
    return { body: { ...body, stock_id: kho.id, branch_id: chi_nhanh.id }, show: (d) => rowsOnly(d, (r) => both(placed(r, KHO, ["stock"], [kho]), placed(r, CHI_NHANH, BRANCH_KEYS, [chi_nhanh])), { kho, chi_nhanh }) };
  }
  if (read && api === "get_list_acc_obj_debt") {
    if (!g.chi_nhanh) throw deny(g, "Tài khoản chỉ bị giới hạn theo kho, trong khi công nợ của MISA không tách theo kho, nên không xem được công nợ.");
    onlyKeys(g, body, ["org_company_code", "data_type", "branch_id", "skip", "take", "last_sync_time"]);
    const chi_nhanh = pick(g, g.chi_nhanh, body.branch_id, "branch_id", "chi nhánh");
    return { body: { ...body, branch_id: chi_nhanh.id }, show: (d) => rowsOnly(d, (r) => placed(r, CHI_NHANH, BRANCH_KEYS, [chi_nhanh]), { chi_nhanh }) };
  }
  if (!read && api === "save") {
    if (!empty(body.dictionary) && !(Array.isArray(body.dictionary) && !body.dictionary.length)) throw deny(g, "Tài khoản bị giới hạn theo kho, chi nhánh nên không được tạo danh mục kèm theo chứng từ (danh mục dùng chung toàn công ty). Bỏ phần dictionary.");
    if (!Array.isArray(body.voucher) || !body.voucher.length) throw no();
    // Nguoi co dung mot chi nhanh ma bo trong: dien chi nhanh do, khong de he thong dien chi nhanh mac dinh cua may chu.
    if (!final && g.chi_nhanh?.length === 1) body = { ...body, voucher: body.voucher.map((v) => (isObj(v) && empty(v.branch_id) ? { ...v, branch_id: g.chi_nhanh[0].id } : v)) };
    const kho = new Set();
    body.voucher.forEach((v, i) => checkVoucher(g, v, `voucher[${i}]`, final, kho));
    return { body, kho: [...kho], show: statusOnly };
  }
  throw no();
}

// ---- Chung tu kho ----
// Truong co chu "stock", "branch" nhung khong chi kho, chi nhanh nao (theo tai lieu MISA). Ten la khac deu bi chan.
const NOT_PLACE = new Set(["stock_account", "stock_name_en", "stock_in_address", "stock_out_address", "include_serial_not_in_stock", "is_value_decrement_from_stock", "is_branch_issued"]);
const PLACE_LIKE = /stock|warehouse|branch|(^|_)kho(_|$)/;
// Tro toi chung tu khac (phieu xuat, chung tu chuyen kho...): khong co API doc lai nen khong biet chung tu do thuoc kho nao.
const OTHER_DOC = /(ref_?(detail_?)?id|refno(_?(finance|management))?|^in_inward_no)$/;
const OWN_DOC = new Set(["org_refid", "refid", "ref_detail_id", "org_refno", "refno", "refno_finance", "refno_management"]);
function checkRow(g, row, label, used) {
  for (const [f, v] of Object.entries(row)) {
    const name = f.slice(0, 40);
    // Khoa la (chu hoa, ky tu an, chu co dau...) co the duoc MISA hieu thanh truong khac voi truong da kiem.
    if (!/^[a-z0-9_]+$/.test(f)) throw deny(g, `${label} có trường "${name}" không hợp lệ: tên trường chỉ gồm chữ thường không dấu, chữ số và dấu gạch dưới.`);
    if (empty(v)) continue;
    if (OTHER_DOC.test(f) && !OWN_DOC.has(f)) throw deny(g, `${label}.${name} trỏ tới chứng từ khác, hệ thống không kiểm được chứng từ đó thuộc kho nào. Bỏ trống trường này hoặc nhờ người không bị giới hạn lập.`);
    if (PLACE_LIKE.test(f) && !/bank/.test(f) && !KHO.test(f) && !CHI_NHANH.test(f) && !NOT_PLACE.has(f)) throw deny(g, `${label} có trường "${name}" liên quan tới kho, chi nhánh nhưng không đúng tên trong tài liệu MISA.`);
  }
  const bad = (what, name) => deny(g, `${label}: ${name}_id, ${name}_code phải cùng chỉ một ${what} thuộc phạm vi được phép; chỉ ghi ${name}_name thì không đủ.`);
  for (const [name, grp] of groups(row, KHO)) { const p = resolve(grp, g.kho); if (!p) throw bad("kho", name); used.add(p); }
  if (g.chi_nhanh) for (const [name, grp] of groups(row, CHI_NHANH)) if (!resolve(grp, g.chi_nhanh)) throw bad("chi nhánh", name);
}
function mustHave(g, row, label, names) {
  const have = groups(row, KHO);
  for (const n of names) if (!have.has(n)) throw deny(g, `${label} chưa ghi rõ ${{ stock: "kho", from_stock: "kho xuất", to_stock: "kho nhập" }[n]}. Điền ${n}_code hoặc ${n}_id cho từng dòng.`);
}
// Dong ghi chu cua MISA: chi co loi van, khong co hang hoa, so luong nen khong can kho.
const NOTE_KEYS = ["sort_order", "description", "value", "is_description"];
const isNote = (r) => r.is_description === true && Object.entries(r).every(([k, v]) => empty(v) || NOTE_KEYS.includes(k));
function checkVoucher(g, v, label, final, used) {
  const type = String(v.voucher_type);
  if (!limitAllows(g, "ghi", typeScope("VOUCHER_TYPE", type))) throw deny(g, `${label}: tài khoản bị giới hạn theo kho, chi nhánh nên chỉ lập được chứng từ nhập, xuất, chuyển, kiểm kê kho.`);
  // Kiem ke khong ghi kho o dau phieu = kiem ke tat ca kho. Phieu mau cua MISA chi ghi stock_name "Tat ca".
  if (type === "19" && !usable(groups(v, KHO).get("stock"))) throw deny(g, `${label} là phiếu kiểm kê chưa ghi rõ kho ở đầu phiếu, MISA hiểu là kiểm kê tất cả kho. Hãy thêm stock_code ở đầu phiếu (cùng cấp với voucher_type), ngoài kho ở từng dòng.`);
  checkRow(g, v, label, used);
  for (const [k, block] of Object.entries(v)) if (block && typeof block === "object") [block].flat().forEach((r, i) => checkRow(g, r, `${label}.${k}[${i}]`, used));
  if (!Array.isArray(v.detail) || v.detail.every(isNote)) throw deny(g, `${label} chưa có dòng hàng hóa nào nên không kiểm được kho.`);
  v.detail.forEach((r, i) => isNote(r) || mustHave(g, r, `${label}.detail[${i}]`, type === "9" ? ["from_stock", "to_stock"] : ["stock"]));
  if (g.chi_nhanh && final && !groups(v, CHI_NHANH).has("branch")) throw deny(g, `${label} chưa ghi branch_id.`);
}

// ---- Loc du lieu tra ve ----
// Di qua moi doi tuong long nhau, ke ca JSON nam trong chuoi. Tra ve false neu khong doc het duoc.
function eachObject(v, fn, depth = 0) {
  if (depth > 20) return false;
  if (typeof v === "string" && /^\s*["[{]/.test(v)) { try { v = JSON.parse(v); } catch { return !PLACE_LIKE.test(lower(v)); } if (typeof v === "string") return eachObject(v, fn, depth + 1); }
  if (!v || typeof v !== "object") return true;
  if (!Array.isArray(v)) fn(v);
  return Object.values(v).every((x) => eachObject(x, fn, depth + 1));
}
// true = chac chan thuoc `list`; "ngoai" = thuoc noi khac; "khong_ro" = khong biet thuoc dau.
// main: dong phai tu ghi id hoac ma o mot trong cac nhom nay; null = khong ghi thi thoi, co ghi moi kiem.
const BRANCH_KEYS = ["branch", "organization_unit"];
function placed(row, re, main, list) {
  if (!isObj(row)) return "khong_ro";
  const top = groups(row, re);
  let r = !main || main.some((k) => usable(top.get(k))) ? true : "khong_ro";
  const done = eachObject(row, (o) => { for (const grp of groups(o, re).values()) if (!usable(grp)) r = r === true ? "khong_ro" : r; else if (!resolveRow(grp, list)) r = "ngoai"; });
  return done || r === "ngoai" ? r : "khong_ro";
}
const both = (a, b) => (a === "ngoai" || b === "ngoai" ? "ngoai" : a !== true ? a : b);
// Dong cua danh muc kho: phai mang ma hoac id kho; co ghi chi nhanh thi chi nhanh do cung phai trong pham vi.
const inStock = (g, list) => (row) => both(placed(row, KHO, ["stock"], list), g.chi_nhanh ? placed(row, CHI_NHANH, null, g.chi_nhanh) : true);
// Danh muc dung chung: an truong ve kho, so luong ton neu MISA co tra kem.
const STOCK_FIELD = /stock|warehouse|quantity|balance|closing|on_?hand|(^|_)(kho|ton)(_|$)/;
function hideStock(v, depth = 0) {
  if (depth > 20) return "[đã ẩn]";
  if (Array.isArray(v)) return v.map((x) => hideStock(x, depth + 1));
  if (typeof v === "string" && /^\s*["[{]/.test(v) && STOCK_FIELD.test(lower(v))) { try { return hideStock(JSON.parse(v), depth + 1); } catch { return "[đã ẩn]"; } }
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !STOCK_FIELD.test(fold(k))).map(([k, x]) => [k, hideStock(x, depth + 1)]));
}
// Ngoai danh sach dong (Data) chi giu trang thai va loi: truong khac co the la so tong cua ca cong ty.
const META = /^_?(success|status|code|error|message|error_?(code|message|type)|system_?message)$/;
const meta = (k, v) => (META.test(fold(k)) && (v === null || typeof v !== "object") ? [[k, typeof v === "string" ? v.slice(0, 300) : v]] : null);
// Tra loi cua lenh ghi: chi trang thai, loi va cau thong bao. Du lieu kem theo (ke ca JSON nam trong chuoi) khong kiem duoc pham vi nen bo.
function statusOnly(res) {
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
function rowsOnly(res, keep, info, { map = (r) => r, kin = false } = {}) {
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
// Ten nghiep vu con dung duoc, de hien cho quan tri va cho chinh nguoi do.
export const limitedScopes = (g, action, list) => (!g ? list : (list.includes("*") ? Object.keys(SCOPES) : list).filter((s) => limitAllows(g, action, s)));
