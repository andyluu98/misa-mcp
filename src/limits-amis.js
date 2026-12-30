// Gioi han theo kho va chi nhanh trong AMIS Ke toan, MISA ASP: ep bo loc, loc lai tung dong, kiem moi kho trong chung tu.
import { TYPE_TABLES, bodyRequirements, fold, voucherTitle } from "./permissions.js";
import { isObj, own, empty, lower, deny, pick, eachObject, hideStock, statusOnly, rowsOnly, PLACE_LIKE } from "./limit-base.js";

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

function onlyKeys(g, body, allowed) {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw deny(g, `Tài khoản bị giới hạn theo kho, chi nhánh nên lệnh này chỉ nhận các trường ${allowed.join(", ")}, viết đúng chữ thường; trường "${k.slice(0, 40)}" không được phép.`);
}

const typeScope = (table, v) => (own(TYPE_TABLES[table], String(v)) ? TYPE_TABLES[table][String(v)] : null);
export const apiOf = (g, code, path) => { const m = /^\/(amiskt|asp)\/v1\/([a-z_]+)\/*$/.exec(lower(path)); return m && code === g.san_pham && m[1] === lower(code) ? m[2] : null; };
export const STOCK_APIS = ["get_list_inventory_balance", "get_list_inventory_balance_delete"];
const PAGE = 100, TURN = 10; // mot lenh doc toi da 10 trang, moi trang 100 dong

// Xem mo ta gia tri tra ve o limitCall (limits.js). undefined = khong co cach kiem theo kho, noi goi se chan.
export function amisCall(g, { code, path, body, read, final = true, sent }) {
  const api = apiOf(g, code, path);
  if (!api || !isObj(body)) return undefined;
  if (read && api === "get_dictionary") {
    const s = typeScope("DATA_TYPE", body.data_type);
    if (s === "kho") return { body, show: (d) => rowsOnly(d, inStock(g, g.kho), { kho_duoc_phep: g.kho }, { kin: true }) };
    if (!["hang_hoa", "tai_khoan"].includes(s)) return undefined;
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
    if (!g.chi_nhanh) throw deny(g, "Tài khoản chỉ bị giới hạn theo kho, trong khi công nợ của MISA không tách theo kho, nên không xem được công nợ. Quản trị có thể giao chi nhánh (--chi-nhanh), hoặc mở công nợ của cả công ty (--cho-xem cong_no).");
    onlyKeys(g, body, ["org_company_code", "data_type", "branch_id", "skip", "take", "last_sync_time"]);
    const chi_nhanh = pick(g, g.chi_nhanh, body.branch_id, "branch_id", "chi nhánh");
    return { body: { ...body, branch_id: chi_nhanh.id }, show: (d) => rowsOnly(d, (r) => placed(r, CHI_NHANH, BRANCH_KEYS, [chi_nhanh]), { chi_nhanh }) };
  }
  if (read && api === "get_call_back_detail_error") {
    onlyKeys(g, body, ["org_company_code", "from_date", "to_date", "skip", "take"]);
    const skip = empty(body.skip) ? 0 : Number(body.skip);
    if (!Number.isInteger(skip) || skip < 0) throw deny(g, "skip phải là số nguyên không âm.");
    return {
      body,
      pages: { count: TURN, make: (_i, read) => ({ body: { ...body, skip: String(skip + read), take: String(PAGE) } }) },
      show: (d, { het, loi, read = 0 } = {}) => {
        const all = sent?.() || [], r = results(d, new Set(all.map((x) => x.id)));
        const none = het && !loi && !Object.entries(r.response || {}).some(([k, v]) => fold(k) === "data" && v?.length);
        return { ...r, note: {
          // MISA that (30/12/2026): API nay van rong ca khi ke toan da lap xong chung tu tu de nghi.
          ghi_chu: `Chỉ gồm kết quả của các chứng từ do chính tài khoản này gửi qua hệ thống.${none ? " MISA chưa trả kết quả nào; không có nghĩa là chứng từ bị lỗi. Hãy hỏi kế toán ở màn hình Đề nghị lập chứng từ kế toán trên AMIS." : ""}`,
          con_nua: !het, skip_tiep: het ? undefined : skip + read, loi: loi ? "Đọc dở dang vì MISA báo lỗi hoặc trả dữ liệu không đúng dạng." : undefined,
          chung_tu_da_gui: sentIn(all, body),
        } };
      },
    };
  }
  if (!read && api === "save") {
    if (!empty(body.dictionary) && !(Array.isArray(body.dictionary) && !body.dictionary.length)) throw deny(g, "Tài khoản bị giới hạn theo kho, chi nhánh nên không được tạo danh mục kèm theo chứng từ (danh mục dùng chung toàn công ty). Bỏ phần dictionary.");
    if (!Array.isArray(body.voucher) || !body.voucher.length) return undefined;
    if (bodyRequirements(path, body).some(([, s]) => s === "hoa_don_phat_hanh")) throw deny(g, "Tài khoản bị giới hạn theo kho, chi nhánh nên không được ghi trạng thái phát hành, gửi, hủy hóa đơn trong chứng từ.");
    // Nguoi co dung mot chi nhanh ma bo trong: dien chi nhanh do, khong de he thong dien chi nhanh mac dinh cua may chu.
    if (!final && g.chi_nhanh?.length === 1) body = { ...body, voucher: body.voucher.map((v) => (empty(v.branch_id) ? { ...v, branch_id: g.chi_nhanh[0].id } : v)) };
    // Phieu con (phieu xuat, hoa don kem theo) khong ghi chi nhanh thi theo chung tu chinh, khong de MISA tu chon.
    if (g.chi_nhanh) body = { ...body, voucher: body.voucher.map((v) => (empty(v.branch_id) ? v : { ...v, ...Object.fromEntries(SUB_DOCS.filter((k) => own(v, k) && v[k]).map((k) => [k, Array.isArray(v[k]) ? v[k].map((x) => subBranch(x, v)) : subBranch(v[k], v)])) })) };
    const kho = new Set();
    body.voucher.forEach((v, i) => checkVoucher(g, v, `voucher[${i}]`, final, kho));
    return { body, kho: [...kho], refs: true, show: statusOnly };
  }
  return undefined;
}
const SUB_DOCS = ["in_outward", "in_inward", "sa_invoice", "pu_invoice"];
const subBranch = (x, v) => (isObj(x) && empty(x.branch_id) ? { ...x, branch_id: v.branch_id } : x);

// Chung tu nguoi nay da gui trong khoang ngay dang hoi (gio Viet Nam), moi nhat truoc, toi da 50, de doi chieu khi MISA khong tra ket qua.
function sentIn(all, body) {
  const vn = (t) => new Date(t + 7 * 3600e3).toISOString(), day = (v) => /^\d{4}-\d{2}-\d{2}/.exec(String(v ?? ""))?.[0];
  const from = day(body.from_date) || "", to = day(body.to_date) || "9999";
  return all.filter((x) => vn(x.luc).slice(0, 10) >= from && vn(x.luc).slice(0, 10) <= to).slice(-50).reverse()
    .map((x) => ({ org_refid: x.id, loai: voucherTitle(x.loai) || x.loai, so_chung_tu: x.so || undefined, gui_luc: vn(x.luc).slice(0, 16).replace("T", " ") }));
}
// Ket qua xu ly (callback): chi giu dong mang dung org_refid nguoi nay da gui, va chi cac truong ket qua da biet. Dang tra ve chua do duoc tren MISA that:
// tai lieu webhook ghi danh sach nam trong chuoi `data`, nen mo ca lop boc do.
const RESULT = new Set(["org_refid", "org_order_refid", "success", "error_code", "error_message", "error_call_back_message", "error_callback_message", "voucher_type", "data_type", "session_id", "created_date", "modified_date"]);
function results(d, mine) {
  const flat = (l) => l.flatMap((r) => { const inner = isObj(r) && Object.entries(r).find(([k, v]) => fold(k) === "data" && Array.isArray(v)); return inner ? inner[1] : [r]; });
  const src = isObj(d) ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, fold(k) === "data" && Array.isArray(v) ? flat(v) : v])) : d;
  return rowsOnly(src, (r) => {
    if (!isObj(r)) return "khong_ro";
    const ids = [];
    const done = eachObject(r, (o) => { for (const [k, v] of Object.entries(o)) if (/^org_?(order_?)?refid$/.test(fold(k)) && !empty(v)) ids.push(lower(v)); }, /refid/);
    return !ids.length || !done ? "khong_ro" : ids.every((x) => mine.has(x)) ? true : "ngoai";
  }, {}, { kin: true, map: (r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => RESULT.has(k) && (v === null || typeof v !== "object")).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 500) : v])) });
}

// ---- Chung tu kho ----
// Truong co chu "stock", "branch" nhung khong chi kho, chi nhanh nao (theo tai lieu MISA). Ten la khac deu bi chan.
const NOT_PLACE = new Set(["stock_account", "stock_name_en", "stock_in_address", "stock_out_address", "include_serial_not_in_stock", "is_value_decrement_from_stock", "is_branch_issued"]);
// Tro toi chung tu khac (phieu xuat, chung tu chuyen kho...): khong co API doc lai nen khong biet chung tu do thuoc kho nao.
const OTHER_DOC = /(ref_?(detail_?)?id|refno(_?(finance|management))?|^in_inward_no)$|^(order|debt_agreement|production|assembly_disassembly_detail|allocation|inv|crm)_id$/;
// So va ma cua chinh chung tu nay, hoac cua phieu MISA sinh kem no (phieu thu, phieu xuat).
const OWN_DOC = new Set(["org_refid", "refid", "ref_detail_id", "org_refno", "refno", "refno_finance", "refno_management", "ca_refno_finance", "ca_refno_management", "caba_refno", "caba_refno_finance", "caba_refno_management", "in_outward_refno"]);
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
// Dong co hang hoa: chung tu mua, ban phai ghi ro kho o tung dong nhu vay.
const hasGoods = (r) => Object.entries(r).some(([k, v]) => !empty(v) && v !== 0 && /^inventory_item_|quantity|^unit_(id|name)$/.test(k));
const CT_KHO = ["7", "8", "9", "19"];
function checkVoucher(g, v, label, final, used) {
  const type = String(v.voucher_type), kho = CT_KHO.includes(type);
  if (!kho && !g.chi_nhanh) throw deny(g, `${label}: tài khoản chỉ bị giới hạn theo kho nên chỉ lập được chứng từ nhập, xuất, chuyển, kiểm kê kho. Quản trị giao thêm chi nhánh (--chi-nhanh) thì lập được các chứng từ khác của chi nhánh đó.`);
  if (type === "10") throw deny(g, `${label}: chứng từ giảm giá hàng bán của MISA không có trường kho trên dòng hàng hóa nên không kiểm được phạm vi. Nhờ người không bị giới hạn lập.`);
  // Kiem ke khong ghi kho o dau phieu = kiem ke tat ca kho. Phieu mau cua MISA chi ghi stock_name "Tat ca".
  if (type === "19" && !usable(groups(v, KHO).get("stock"))) throw deny(g, `${label} là phiếu kiểm kê chưa ghi rõ kho ở đầu phiếu, MISA hiểu là kiểm kê tất cả kho. Hãy thêm stock_code ở đầu phiếu (cùng cấp với voucher_type), ngoài kho ở từng dòng.`);
  checkRow(g, v, label, used);
  for (const [k, block] of Object.entries(v)) if (block && typeof block === "object") [block].flat().forEach((r, i) => checkRow(g, r, `${label}.${k}[${i}]`, used));
  if (!Array.isArray(v.detail) || v.detail.every(isNote)) throw deny(g, `${label} chưa có dòng chi tiết nào nên không kiểm được phạm vi.`);
  // Mua dich vu (17) khong qua kho va tai lieu MISA khong co truong kho.
  v.detail.forEach((r, i) => { if (!isNote(r) && (kho || (type !== "17" && hasGoods(r)))) mustHave(g, r, `${label}.detail[${i}]`, type === "9" ? ["from_stock", "to_stock"] : ["stock"]); });
  if (g.chi_nhanh && final && !groups(v, CHI_NHANH).has("branch")) throw deny(g, `${label} chưa ghi branch_id.`);
}

// ---- Loc du lieu tra ve ----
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
