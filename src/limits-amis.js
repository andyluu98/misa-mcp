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
const ZERO = /^0{8}-(0{4}-){3}0{12}$/;
const noPlace = (v) => empty(v) || ZERO.test(v);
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
    body = { ...body, voucher: body.voucher.map((v) => fillBranch(g, dropZero(v), final)) };
    const tra = { kho: new Set(), phong: [], ngan_hang: [] }; // nhung thu phai tra danh muc MISA moi kiem duoc
    body.voucher.forEach((v, i) => checkVoucher(g, v, `voucher[${i}]`, final, tra));
    return { body, refs: true, show: statusOnly, check: ({ rows }) => checkLists(g, tra, rows) };
  }
  // Xoa de nghi: MISA khong cho biet de nghi thuoc kho nao, nen chi xoa duoc cai chinh nguoi nay da gui (so chung tu da gui, sent.js).
  if (!read && api === "delete") {
    onlyKeys(g, body, ["org_company_code", "voucher"]);
    if (!Array.isArray(body.voucher) || !body.voucher.length) throw deny(g, "Lệnh xóa đề nghị cần danh sách voucher, mỗi phần tử gồm voucher_type và org_refid.");
    const mine = new Map((sent?.() || []).map((x) => [x.id, String(x.loai)]));
    body.voucher.forEach((v, i) => {
      if (!isObj(v)) throw deny(g, `voucher[${i}] phải là đối tượng.`);
      onlyKeys(g, v, ["voucher_type", "org_refid"]);
      if (typeof v.org_refid !== "string" || mine.get(lower(v.org_refid)) !== String(v.voucher_type)) throw deny(g, `Tài khoản bị giới hạn theo kho, chi nhánh nên chỉ xóa được đề nghị do chính tài khoản này gửi qua hệ thống; voucher[${i}] không nằm trong số đó. Lệnh KHÔNG được gửi.`);
    });
    return { body, show: statusOnly };
  }
  return undefined;
}
const SUB_DOCS = ["in_outward", "in_inward", "sa_invoice", "pu_invoice"];
// Id kho, chi nhanh, tai khoan ngan hang chi gom so 0, dau gach = khong ghi: bo han, khong gui nguyen van cho MISA tu hieu.
const dropZero = (v) => (Array.isArray(v) ? v.map(dropZero) : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => !(typeof x === "string" && /^[0-]{36}$/.test(x) && (KHO.test(k) || CHI_NHANH.test(k) || /bank_account_id$/.test(k)))).map(([k, x]) => [k, dropZero(x)])) : v);
// Chi nhanh cua chung tu: chi ghi ma thi suy ra id trong pham vi; bo trong ma nguoi do co dung mot chi nhanh thi dien chi nhanh do.
// Khong de he thong dien chi nhanh mac dinh cua may chu khi nguoi goi da neu chi nhanh khac.
function fillBranch(g, v, final) {
  if (!g.chi_nhanh) return v;
  if (!final && empty(v.branch_id)) {
    const p = empty(v.branch_code) ? g.chi_nhanh.length === 1 && g.chi_nhanh[0] : g.chi_nhanh.find((x) => x.ma === v.branch_code);
    if (p) v = { ...v, branch_id: p.id };
    else if (!empty(v.branch_code) || !empty(v.branch_name)) throw deny(g, "Chứng từ ghi chi nhánh bằng mã hoặc tên không thuộc phạm vi được phép. Điền branch_id.");
  }
  if (empty(v.branch_id)) return v;
  // Phieu con (phieu xuat, hoa don kem theo) khong ghi chi nhanh thi theo chung tu chinh, khong de MISA tu chon.
  const sub = (x) => (isObj(x) && empty(x.branch_id) ? { ...x, branch_id: v.branch_id } : x);
  return { ...v, ...Object.fromEntries(SUB_DOCS.filter((k) => own(v, k) && v[k]).map((k) => [k, Array.isArray(v[k]) ? v[k].map(sub) : sub(v[k])])) };
}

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
// Hop dong, don hang, khe uoc, hoa don goc cung vay. Ten truong la co dang tham chieu cung bi chan; ngoai le liet ke o OWN_DOC.
const OTHER_DOC = /ref_?(detail_?)?(id|no)|(^|_)refs?(_|$)|contract|agreement|quote|voucher|transfer|production|assembly|allocation_?(id|ref)|request|transaction|crm|(^|_)order_?(id|no|code|number|ref)|^adjust_|^in_inward_no$|^inv(oice)?_?(id|refid)$/;
// So va ma cua chinh chung tu nay, hoac cua phieu MISA sinh kem no (phieu thu, phieu xuat).
const OWN_DOC = new Set(["org_refid", "refid", "ref_detail_id", "org_refno", "refno", "refno_finance", "refno_management", "ca_refno_finance", "ca_refno_management", "caba_refno", "caba_refno_finance", "caba_refno_management", "in_outward_refno",
  "voucher_type", "gl_voucher_type", "discount_rate_voucher", "is_created_pu_contract", "is_created_savoucher", "is_pu_lot_voucher", "ref_time", "contract_date", "contract_owner", "transport_contract_code", "contract_sign_date", "contract_subject", "pu_contract_subject"]);
// Dau phieu xuat, chuyen kho: so hop dong kinh te, lenh dieu dong la chu ghi tren phieu, khong phai lien ket.
const HEADER_TEXT = { 8: ["contract_code", "order_no"], 9: ["contract_code"] };
function checkRow(g, row, label, tra, text = []) {
  for (const [f, v] of Object.entries(row)) {
    const name = f.slice(0, 40);
    // Khoa la (chu hoa, ky tu an, chu co dau...) co the duoc MISA hieu thanh truong khac voi truong da kiem.
    if (!/^[a-z0-9_]+$/.test(f)) throw deny(g, `${label} có trường "${name}" không hợp lệ: tên trường chỉ gồm chữ thường không dấu, chữ số và dấu gạch dưới.`);
    if (empty(v)) continue;
    if (OTHER_DOC.test(f) && !OWN_DOC.has(f) && !text.includes(f)) throw deny(g, `${label}.${name} trỏ tới chứng từ khác, hệ thống không kiểm được chứng từ, hợp đồng, đơn hàng đó thuộc kho, chi nhánh nào. Bỏ trống trường này hoặc nhờ người không bị giới hạn lập.`);
    if (PLACE_LIKE.test(f) && !/bank/.test(f) && !KHO.test(f) && !CHI_NHANH.test(f) && !NOT_PLACE.has(f)) throw deny(g, `${label} có trường "${name}" liên quan tới kho, chi nhánh nhưng không đúng tên trong tài liệu MISA.`);
  }
  const bad = (what, name) => deny(g, `${label}: ${name}_id, ${name}_code phải cùng chỉ một ${what} thuộc phạm vi được phép; chỉ ghi ${name}_name thì không đủ.`);
  for (const [name, grp] of groups(row, KHO)) { const p = resolve(grp, g.kho); if (!p) throw bad("kho", name); tra.kho.add(p); }
  if (g.chi_nhanh) for (const [name, grp] of groups(row, CHI_NHANH)) if (!resolve(grp, g.chi_nhanh)) {
    if (!/organization_unit$/.test(name) || !usable(grp)) throw bad("chi nhánh", name);
    tra.phong.push({ grp, label: `${label}.${name}` }); // co the la phong ban cua chi nhanh duoc giao
  }
  const bank = new Map();
  for (const [k, v] of Object.entries(row)) {
    const m = empty(v) || /^account_object_bank/.test(k) ? null : /^(.*?)bank(.*)$/.exec(k); // account_object_bank_*: tai khoan cua doi tac, khong phai cua cong ty
    if (m) bank.set(m[1], [...(bank.get(m[1]) || []), [/_id$/.test(m[2]) ? "id" : /(number|_no|account)$/.test(m[2]) ? "so" : "ten", v]]);
  }
  for (const grp of bank.values()) { if (!g.chi_nhanh || !usable(grp)) throw noBank(g, label); tra.ngan_hang.push({ grp, label }); }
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
function checkVoucher(g, v, label, final, tra) {
  const type = String(v.voucher_type), kho = CT_KHO.includes(type);
  if (!kho && !g.chi_nhanh) throw deny(g, `${label}: tài khoản chỉ bị giới hạn theo kho nên chỉ lập được chứng từ nhập, xuất, chuyển, kiểm kê kho. Quản trị giao thêm chi nhánh (--chi-nhanh) thì lập được các chứng từ khác của chi nhánh đó.`);
  if (type === "10") throw deny(g, `${label}: chứng từ giảm giá hàng bán của MISA không có trường kho trên dòng hàng hóa nên không kiểm được phạm vi. Nhờ người không bị giới hạn lập.`);
  // Kiem ke khong ghi kho o dau phieu = kiem ke tat ca kho. Phieu mau cua MISA chi ghi stock_name "Tat ca".
  if (type === "19" && !usable(groups(v, KHO).get("stock"))) throw deny(g, `${label} là phiếu kiểm kê chưa ghi rõ kho ở đầu phiếu, MISA hiểu là kiểm kê tất cả kho. Hãy thêm stock_code ở đầu phiếu (cùng cấp với voucher_type), ngoài kho ở từng dòng.`);
  checkRow(g, v, label, tra, HEADER_TEXT[type]);
  for (const [k, block] of Object.entries(v)) if (block && typeof block === "object") [block].flat().forEach((r, i) => checkRow(g, r, `${label}.${k}[${i}]`, tra));
  if (!Array.isArray(v.detail) || v.detail.every(isNote)) throw deny(g, `${label} chưa có dòng chi tiết nào nên không kiểm được phạm vi.`);
  // Mua dich vu (17) khong qua kho va tai lieu MISA khong co truong kho.
  v.detail.forEach((r, i) => { if (!isNote(r) && (kho || (type !== "17" && hasGoods(r)))) mustHave(g, r, `${label}.detail[${i}]`, type === "9" ? ["from_stock", "to_stock"] : ["stock"]); });
  if (g.chi_nhanh && final && !groups(v, CHI_NHANH).has("branch")) throw deny(g, `${label} chưa ghi branch_id.`);
}

// ---- Doi chieu voi danh muc hien tai cua MISA, luc xem truoc va ngay truoc khi gui ----
const noBank = (g, label) => deny(g, `${label} ghi tài khoản ngân hàng không xác nhận được là của chi nhánh được giao. Bỏ trống mọi trường bank_*, kế toán chọn tài khoản khi lập chứng từ trên ${g.san_pham === "ASP" ? "MISA ASP. Tài liệu MISA ASP không có API danh mục tài khoản ngân hàng nên không đối chiếu được" : "AMIS"}. Lệnh KHÔNG được gửi.`);
const eq = (a, b) => lower(a ?? "") === lower(b ?? "");
async function checkLists(g, { kho, phong, ngan_hang }, rows) {
  const read = async (t, what) => { try { return await rows(t); } catch { throw deny(g, `Không đọc được danh mục ${what} trên MISA nên chưa đối chiếu được chứng từ. Lệnh KHÔNG được gửi. Thử lại sau; nếu vẫn lỗi thì báo quản trị của công ty.`); } };
  // Gioi han luu id va ma kho luc quan tri dat. Ma co the da duoc MISA gan cho kho khac.
  if (kho.size) {
    const l = await read(3, "kho");
    for (const p of kho) {
      const same = l.filter((x) => eq(x.stock_id, p.id) || eq(x.stock_code, p.ma));
      if (same.length !== 1 || !eq(same[0].stock_id, p.id) || String(same[0].stock_code) !== p.ma) throw deny(g, `Kho ${p.ma} trên MISA đã đổi mã, bị xóa hoặc mã này đang dùng cho kho khác so với lúc đặt giới hạn. Lệnh KHÔNG được gửi. Nhờ quản trị của công ty kiểm tra và chạy lại lệnh gioi-han cho tài khoản này.`);
    }
  }
  // Phong ban: moi dong khop id hoac ma phai khop du ca hai va thuoc chi nhanh duoc giao.
  const unitOk = async (grp) => {
    const l = await read(6, "cơ cấu tổ chức"), is = (x, [k, v]) => (k === "id" ? eq(x.organization_unit_id, v) : String(x.organization_unit_code) === String(v)), by = grp.filter(([k]) => k !== "ten");
    const hit = l.filter((x) => by.some((q) => is(x, q)));
    return hit.length > 0 && hit.every((x) => by.every((q) => is(x, q)) && g.chi_nhanh.some((c) => eq(c.id, x.branch_id)));
  };
  for (const { grp, label } of phong) if (!(await unitOk(grp))) throw deny(g, `${label}_id, ${label.split(".").pop()}_code không phải chi nhánh được giao, cũng không phải phòng ban thuộc chi nhánh đó. Lệnh KHÔNG được gửi.`);
  if (!ngan_hang.length) return;
  let banks;
  try { banks = await rows(8); } catch { throw noBank(g, ngan_hang[0].label); }
  const mine = async (x) => { // chua do duoc MISA ghi chi nhanh cua tai khoan o branch_* hay organization_unit_*
    const all = [...groups(x, CHI_NHANH)];
    if (!all.length || all.some(([, grp]) => !usable(grp))) return false;
    for (const [name, grp] of all) if (!resolveRow(grp, g.chi_nhanh) && !(/organization_unit$/.test(name) && (await unitOk(grp)))) return false;
    return true;
  };
  for (const { grp, label } of ngan_hang) {
    const is = (x, [k, v]) => (k === "id" ? eq(x.bank_account_id, v) : String(x.bank_account_number ?? "") === String(v)), by = grp.filter(([k]) => k !== "ten");
    const hit = banks.filter((x) => by.some((q) => is(x, q)));
    if (!hit.length || !hit.every((x) => by.every((q) => is(x, q)))) throw noBank(g, label);
    for (const x of hit) if (!(await mine(x))) throw noBank(g, label);
  }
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
