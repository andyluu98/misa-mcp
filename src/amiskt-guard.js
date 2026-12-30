// Lop bao ve cho lenh ghi AMIS Ke toan (rut ra tu van hanh thu tren du lieu dung thu, 12/2026):
// 1. AMIS bo qua KHONG BAO LOI cac ban ghi thieu branch_id: API van tra "da ghi nhan vao hang doi".
//    -> Tu dien branch_id (va org_company_code) neu thieu.
// 2. "Success: true" chi co nghia la MISA da nhan, khong co nghia du lieu da vao so.
//    -> Voi danh muc: tu doc lai de xac nhan. Voi chung tu: MISA dua vao man hinh "De nghi lap chung tu ke toan",
//       ke toan phai lap chung tu va ghi so (voucherReceipt). Khong co API doc lai.
// 3. Dong hang hoa thieu main_quantity: ghi so duoc nhung so luong ton khong doi -> amiskt-units.js.
// 4. Cac cho khac ma MISA nhan nhung vao so sai (dinh khoan nguoc, tien, ty gia, thue, kho, cong no) -> amiskt-rules.js.
import { env, amisktOrgCode, DEFAULT_ORG_CODE } from "./config.js";
import { voucherSpec } from "./amiskt-validate.js";
import { fillMainQuantity } from "./amiskt-units.js";
import { fillVouchers, checkVouchers, reviewOnly, checkDictionaries, isForeign, FX_OPTION } from "./amiskt-rules.js";

// Duong dan duoc chuan hoa (bo dau / cuoi, khong phan biet hoa thuong) truoc khi so khop.
const SAVE_DICT = /^\/amiskt\/v1\/save_dictionary\/*$/i;
const SAVE_VOUCHER = /^\/(amiskt|asp)\/v1\/save\/*$/i;

// dictionary_type khi ghi -> [data_type khi doc, cac truong dung de doi chieu].
// Luu y: AMIS co the tu cap id moi (kiem thu 12/2026: don vi tinh khong giu unit_id gui len),
// nen doi chieu ca theo ma / ten nghiep vu, khong chi theo id.
const DICT_VERIFY = {
  1: [1, ["account_object_code", "account_object_id"]],
  3: [2, ["inventory_item_code", "inventory_item_id"]],
  4: [14, ["inventory_category_code", "inventory_category_id"]],
  5: [3, ["stock_code", "stock_id"]],
  6: [4, ["unit_name", "unit_id"]],
  7: [8, ["bank_account_number", "bank_account_id"]],
  9: [9, ["expense_item_code", "expense_item_id"]],
  13: [10, ["project_work_code", "project_work_id"]],
};
const norm = (v) => String(v ?? "").trim().toLowerCase();

// AMIS Ke toan: save_dictionary + save. MISA ASP: save (cung cau truc voucher, cung co branch_id).
export const isAmisktWrite = (code, pathname) => {
  const p = pathname;
  if (code === "AMISKT") return SAVE_DICT.test(p) || /^\/amiskt\/v1\/save\/*$/i.test(p);
  if (code === "ASP") return /^\/asp\/v1\/save\/*$/i.test(p);
  return false;
};
const isAsp = (pathname) => /^\/asp\//i.test(pathname);

let branchCache = null;

// readDict(data_type) -> mang ban ghi (da giai ma)
// Chi dung cho DANH MUC (doan tu co cau to chuc). Chung tu KHONG BAO GIO doan branch_id.
async function guessBranch(readDict) {
  if (env("AMISKT_BRANCH_ID")) return { id: env("AMISKT_BRANCH_ID"), source: "cấu hình AMISKT_BRANCH_ID" };
  if (branchCache) return branchCache;
  const org = (await readDict(6)) || [];
  const root = org.find((o) => !o.parent_id) || org[0];
  if (root?.organization_unit_id) return (branchCache = { id: root.organization_unit_id, source: "đoán từ đơn vị gốc trong cơ cấu tổ chức" });
  const objs = (await readDict(1)) || [];
  const withBranch = objs.find((o) => o.branch_id);
  if (withBranch) return (branchCache = { id: withBranch.branch_id, source: "đoán từ branch_id của một đối tượng có sẵn" });
  return null;
}

// Tra ve { body, notes }: body da dien branch_id, org_company_code neu thieu; chung tu thi dien them so luong theo don vi chinh.
//  - Danh muc: thieu branch_id thi doan (cho phep), ghi ro branch nao trong notes.
//  - Chung tu: KHONG doan. Phai co AMISKT_BRANCH_ID / ASP_BRANCH_ID hoac branch_id trong tung chung tu, neu khong thi tu choi (nem loi).
// who = { can, scoped }: quyen cua nguoi goi, xem amiskt-rules.js (bo trong = khong gioi han).
export async function prepareBody(pathname, body, readDict, who) {
  const notes = [];
  if (Array.isArray(body)) throw new Error("Body của /save và /save_dictionary phải là đối tượng JSON dạng { org_company_code, voucher: [...] } hoặc { org_company_code, dictionary: [...] }, không phải mảng ở cấp ngoài cùng.");
  if (!body || typeof body !== "object") return { body, notes };
  const b = structuredClone(body);
  const asp = isAsp(pathname);
  const P = asp ? "ASP" : "AMISKT";
  if (!b.org_company_code) {
    b.org_company_code = asp ? env("ASP_ORG_CODE", DEFAULT_ORG_CODE) : amisktOrgCode();
    notes.push("Đã tự điền org_company_code từ cấu hình.");
  }
  const isDict = SAVE_DICT.test(pathname);
  const items = isDict ? b.dictionary : b.voucher;
  if (!isDict && !Array.isArray(items)) notes.push("CẢNH BÁO: body không có mảng voucher.");
  if (Array.isArray(items) && items.some((x) => x && !x.branch_id)) {
    const missing = items.filter((x) => x && !x.branch_id).length;
    if (isDict) {
      let br = null;
      let readErr = null;
      try { br = await guessBranch(readDict); } catch (e) { readErr = e; }
      if (br) {
        for (const x of items) if (x && !x.branch_id) x.branch_id = br.id;
        notes.push(`Đã tự điền branch_id=${br.id} (${br.source}) cho ${missing} bản ghi (AMIS bỏ qua không báo lỗi nếu thiếu trường này). Kiểm tra đúng chi nhánh trước khi xác nhận.`);
      } else {
        notes.push(`CẢNH BÁO: không tìm được branch_id${readErr ? ` (${readErr.message})` : ""}. Bản ghi thiếu branch_id sẽ bị AMIS bỏ qua mà không báo lỗi. Đặt AMISKT_BRANCH_ID trong cấu hình.`);
      }
    } else if (env(`${P}_BRANCH_ID`)) {
      for (const x of items) if (x && !x.branch_id) x.branch_id = env(`${P}_BRANCH_ID`);
      notes.push(`Đã điền branch_id=${env(`${P}_BRANCH_ID`)} (từ cấu hình ${P}_BRANCH_ID) cho ${missing} chứng từ.`);
    } else {
      throw new Error(`${missing} chứng từ thiếu branch_id. Với chứng từ, MCP KHÔNG tự đoán chi nhánh (đoán sai sẽ ghi nhầm hoặc bị bỏ qua không báo lỗi). Đặt ${P}_BRANCH_ID trong cấu hình MCP, hoặc điền branch_id vào từng chứng từ.`);
    }
  }
  if (!isDict) {
    // Quy doi dung dau: nguoi duyet can thay truoc cac ghi chu ky thuat.
    const state = asp ? null : fillVouchers(b);
    const units = await fillMainQuantity(b, readDict);
    notes.unshift(...units, ...(asp ? reviewOnly(b) : await checkVouchers(b, state, readDict, who)));
    if (Array.isArray(items) && items.some((x) => [true, "true"].includes(x?.is_posted_finance))) notes.push("is_posted_finance = true không làm chứng từ tự ghi sổ: MISA vẫn để ở dạng đề nghị, kế toán phải lập chứng từ và ghi sổ trên AMIS.");
  }
  if (isDict) notes.unshift(...(await checkDictionaries(b, readDict, who)));
  return { body: b, notes };
}

// ---- Chung tu da gui nam o dau ----
// Do tren AMIS Ke toan that 30 va 31/12/2026: ca 19 loai da lap chung tu tu man hinh de nghi; loai co ghi so thi da ghi so va doi chieu ton kho, cong no.
const MEASURED = {
  7: "Kho > Nhập kho", 8: "Kho > Xuất kho", 9: "Kho > Chuyển kho", 19: "Kho > Kiểm kê (có thể nằm trong mục Khác)",
  13: "Bán hàng > Bán hàng", 20: "Bán hàng > Đơn đặt hàng, loại chứng từ \"Đơn hàng\"", 11: "Bán hàng > Bán hàng, đổi loại chứng từ thành \"Hóa đơn bán hàng\"", 12: "Bán hàng > Bán hàng, đổi loại chứng từ thành \"Bán trả lại\"", 10: "Bán hàng > Bán hàng, đổi loại chứng từ thành \"Bán giảm giá\"",
  18: "Mua hàng > Mua hàng", 17: "Mua hàng > Mua hàng, đổi loại chứng từ thành \"Mua dịch vụ\"", 16: "Mua hàng > Trả lại hàng mua", 14: "Mua hàng > Mua hàng, đổi loại chứng từ thành \"Mua giảm giá\"", 21: "Mua hàng > Mua hàng, đổi loại chứng từ thành \"Đơn mua hàng\"",
  5: "Tiền mặt > Thu, chi tiền", 4: "Tiền mặt > Thu, chi tiền", 1: "Tiền gửi > Thu, chi tiền", 3: "Tiền gửi > Thu, chi tiền", 6: "Tổng hợp > Chứng từ nghiệp vụ khác",
};
// Khong co buoc ghi so.
const NO_POST = new Set(["11", "19", "20", "21"]);
// Phan he theo nghiep vu; ten muc tren man hinh that CHUA do nen luon noi ro la chua kiem chung.
const MODULE = { 8: "Kho", 9: "Kho", 19: "Kho", 10: "Bán hàng", 11: "Bán hàng", 12: "Bán hàng", 20: "Bán hàng", 14: "Mua hàng", 16: "Mua hàng", 17: "Mua hàng", 18: "Mua hàng", 21: "Mua hàng", 4: "Tiền mặt (Quỹ)", 5: "Tiền mặt (Quỹ)", 1: "Tiền gửi (Ngân hàng)", 3: "Tiền gửi (Ngân hàng)", 6: "Tổng hợp" };
const SCREEN = '"Sinh chứng từ từ đề nghị lập CT kế toán"';
// { rows: [cau chi duong theo tung loai], all: moi loai deu da do }
function voucherPlaces(pathname, body) {
  const types = [...new Set((Array.isArray(body?.voucher) ? body.voucher : []).map((v) => String(v?.voucher_type ?? "").trim()))].slice(0, 10);
  const asp = isAsp(pathname);
  const measured = (t) => !asp && Object.hasOwn(MEASURED, t);
  const rows = types.map((t) => {
    const ten = voucherSpec(t)?.title || (t ? `Loại chứng từ ${t.replace(/[^\w-]/g, "").slice(0, 10)}` : "Chứng từ");
    return measured(t) ? `${ten}: ${MEASURED[t]}` : `${ten}: danh sách chứng từ này trong phân hệ ${MODULE[t] || "tương ứng"} (tương tự phiếu nhập kho, chưa kiểm chứng trên MISA thật)`;
  });
  return { rows, all: types.length > 0 && types.every(measured), post: !types.length || types.some((t) => !NO_POST.has(t)) };
}
// Cau tra loi sau khi MISA nhan chung tu: noi dung su that, kem viec ke toan phai lam.
export function voucherReceipt(pathname, body) {
  const { rows, all, post } = voucherPlaces(pathname, body);
  const app = isAsp(pathname) ? "MISA ASP" : "AMIS Kế toán";
  return {
    verified: "khong_tu_kiem_duoc",
    trang_thai: "da_nhan_de_nghi_chua_vao_so",
    note: `MISA đã nhận chứng từ dưới dạng ĐỀ NGHỊ lập chứng từ kế toán. Chứng từ CHƯA vào sổ, tồn kho và công nợ CHƯA thay đổi cho tới khi kế toán lập chứng từ và ghi sổ trên ${app}.${all ? "" : ` Các bước dưới đây đã kiểm chứng với phiếu nhập kho trên AMIS Kế toán; ${isAsp(pathname) ? "MISA ASP" : "loại chứng từ ghi \"tương tự\""} chưa kiểm chứng, tên màn hình có thể khác.`}`,
    viec_ke_toan_can_lam: [
      `Mở ${app}, vào danh sách chứng từ. ${rows.join("; ")}.`,
      `Bấm nút ba chấm cạnh nút Thêm, chọn ${SCREEN}. Phân hệ chưa có chứng từ nào thì bấm "Xem danh sách chứng từ" trước; không thấy nút thì cuộn ngang sang phải.`,
      'Chọn khoảng ngày có chứng từ, bấm "Lấy dữ liệu".',
      ...(!isAsp(pathname) && Array.isArray(body?.voucher) && body.voucher.some((v) => String(v?.voucher_type) === "18" && Number(v.total_discount_amount) > 0) ? ['Mua hàng có chiết khấu: cột "Tổng tiền TT" trên màn hình đề nghị hiện thấp hơn đúng bằng tiền chiết khấu (AMIS trừ hai lần khi hiển thị). Chứng từ lập ra vẫn đúng, đối chiếu số trên chứng từ.'] : []),
      'Chọn đúng đề nghị, bấm "Lập CT kế toán". Chứng từ được tạo ở trạng thái chưa ghi sổ, kể cả khi đã gửi is_posted_finance = true. Báo "Không thành công" thì bấm "Xem danh sách lỗi" để đọc nguyên nhân.',
      ...(!isAsp(pathname) && Array.isArray(body?.voucher) && body.voucher.some(isForeign) ? [`Chứng từ ngoại tệ báo lỗi "Loại tiền ... không có trong danh mục Loại tiền" dù danh mục đã có loại tiền đó: bật mục ${FX_OPTION}, rồi lập lại đúng đề nghị này, không cần gửi lại.`] : []),
      ...(post ? ['Kiểm tra số lượng, số tiền của chứng từ vừa lập rồi bấm "Ghi sổ" (chọn được nhiều chứng từ trong danh sách). Sau bước này tồn kho, công nợ mới thay đổi. Trong cùng một ngày, lập chứng từ nhập trước chứng từ xuất, nếu không AMIS báo xuất vượt tồn.'] : []),
    ],
    khong_gui_lai: "KHÔNG gửi lại chứng từ này khi chưa thấy trong danh sách chứng từ: gửi lại sẽ tạo hai đề nghị trùng nhau. Tìm trong màn hình đề nghị trước.",
    callback: isAsp(pathname) ? "MISA ASP không có API đọc kết quả xử lý: MISA chỉ gửi kết quả về địa chỉ callback đã đăng ký. Kiểm tra trên màn hình đề nghị." : "amiskt_callback_results trả rỗng không có nghĩa là hỏng: kết quả này vẫn rỗng cả khi chứng từ đã được lập xong.",
  };
}
// Lenh ghi chung tu khong ro ket qua (loi mang): chi cho tim truoc khi nghi toi gui lai.
export const whereToLook = (pathname, body) => (SAVE_VOUCHER.test(pathname) ? ` Tìm trong màn hình ${SCREEN} (nút ba chấm cạnh nút Thêm ở danh sách chứng từ). ${voucherPlaces(pathname, body).rows.join("; ")}.` : "");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_VERIFY_MS = 30000; // tong thoi gian cho toi da
// Moc kiem tra som (ms ke tu luc ghi), nam TRONG lan cho dau tien (waitMs). Moc nao >= waitMs thi bo qua.
const EARLY_CHECKS_MS = [500, 1500, 3000];
const PAGE = 1000;

const TIMEOUT = Symbol("timeout");
// Cho readDict toi da toi han chot; qua han thi bo cuoc (tra TIMEOUT), khong de treo.
const withDeadline = (p, deadline) => {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.resolve(TIMEOUT);
  let t;
  return Promise.race([Promise.resolve(p), new Promise((r) => { t = setTimeout(() => r(TIMEOUT), left); })]).finally(() => clearTimeout(t));
};

// Doc het mot danh muc theo trang (skip/take), toi da 10 trang, dung khi het han chot.
// Tra ve { rows, complete }: complete=false neu bi cat (het gio hoac cham tran 10 trang).
async function readAll(readDict, dt, deadline) {
  const all = [];
  let prevFirst = null;
  for (let page = 0; page < 10; page++) {
    if (Date.now() >= deadline) return { rows: all, complete: false }; // het gio: khong goi them
    const rows = await withDeadline(readDict(dt, PAGE, page * PAGE), deadline);
    if (rows === TIMEOUT) return { rows: all, complete: false };
    const list = rows || [];
    if (!list.length) return { rows: all, complete: true };
    const first = JSON.stringify(list[0]);
    if (first === prevFirst) return { rows: all, complete: true }; // nguon khong ho tro skip -> tranh lap vo han
    prevFirst = first;
    all.push(...list);
    if (list.length < PAGE) return { rows: all, complete: true };
  }
  return { rows: all, complete: false };
}

// Cac truong doi chieu: ma (hoac ten voi don vi tinh), ten (neu co) va id.
const NAME_FIELD = { 1: "account_object_name", 3: "inventory_item_name", 4: "inventory_category_name", 5: "stock_name" };

function buildWants(body) {
  const items = Array.isArray(body?.dictionary) ? body.dictionary : [];
  const wants = []; // { dt, key, fields, name }
  const skipped = [];
  for (const x of items) {
    const type = Number(x?.dictionary_type);
    const m = DICT_VERIFY[type];
    const fields = m ? m[1].filter((f) => x?.[f]) : [];
    if (!fields.length) { skipped.push(x?.dictionary_type); continue; }
    const nf = NAME_FIELD[type];
    wants.push({ dt: m[0], codeField: fields[0], fields: Object.fromEntries(fields.map((f) => [f, norm(x[f])])), nameField: nf && x?.[nf] ? nf : null, name: nf && x?.[nf] ? norm(x[nf]) : null });
  }
  return { wants, skipped };
}

// Khop 1 ban ghi doc ve voi 1 ban ghi can kiem tra:
// co ma (truong dau) thi phai khop ma VA ten (neu ca hai co) ; chi co id thi khop id.
function rowMatches(row, w) {
  const f = Object.entries(w.fields);
  const code = f.find(([k]) => k === w.codeField);
  if (code && !/_id$/.test(code[0])) {
    if (norm(row?.[code[0]]) !== code[1]) return false;
    if (w.nameField && w.name && row?.[w.nameField] !== undefined && norm(row[w.nameField]) !== w.name) return false;
    return true;
  }
  return f.some(([k, v]) => norm(row?.[k]) === v);
}

const rowsFor = async (readDict, wants, deadline) => {
  const rows = {};
  let complete = true;
  for (const dt of new Set(wants.map((w) => w.dt))) {
    const r = await readAll(readDict, dt, deadline);
    rows[dt] = r.rows;
    if (!r.complete) complete = false;
  }
  return { rows, complete };
};

// Chup TRUOC khi ghi: ban ghi nao da co san (de khong tinh la "vua ghi thanh cong").
// Tra ve null neu khong chup duoc (khi do verifyWrite se khong ket luan).
export async function snapshotBefore(pathname, body, readDict) {
  if (!SAVE_DICT.test(pathname)) return { present: [] };
  const { wants } = buildWants(body);
  if (!wants.length) return { present: [] };
  const { rows, complete } = await rowsFor(readDict, wants, Date.now() + MAX_VERIFY_MS);
  if (!complete) return null; // doc chua het danh muc: khong the noi ban ghi nao da co san
  return { present: wants.map((w) => rows[w.dt].some((r) => rowMatches(r, w))) };
}

// Sau khi MISA nhan lenh ghi: danh muc thi doc lai de xac nhan; chung tu thi noi ro moi la de nghi (voucherReceipt).
// Lich doc: cac moc som (earlyMs), roi dung lich co ban: waitMs, sau do cu waitMs mot lan, du `tries` lan.
// Lan doc som chi de xac nhan SOM HON: loi, do dang hay chua thay deu khong ket luan gi, va khong lan sang moc waitMs,
// nen tong thoi gian kien nhan khong ngan hon khi khong co moc som.
// `before` (tu snapshotBefore): chi dem ban ghi KHONG co san truoc khi ghi. before === undefined: coi nhu rong (kiem thu).
export async function verifyWrite(pathname, body, readDict, { tries = 5, waitMs = 5000, before, maxMs = MAX_VERIFY_MS, earlyMs = EARLY_CHECKS_MS } = {}) {
  if (SAVE_VOUCHER.test(pathname)) return voucherReceipt(pathname, body);
  const { wants, skipped } = buildWants(body);
  const sk = skipped.length ? skipped : undefined;
  if (!wants.length) return { verified: "khong_tu_kiem_duoc", note: "Loại danh mục này chưa có cách đọc lại tự động; kiểm tra trên AMIS.", skipped_dictionary_types: skipped };
  if (before === null) return { verified: "khong_tu_kiem_duoc", note: "Không chụp được dữ liệu trước khi ghi nên không thể phân biệt bản ghi mới với bản đã có sẵn; kiểm tra trên AMIS.", skipped_dictionary_types: sk };
  const pre = before?.present || [];
  const todo = wants.map((w, i) => i).filter((i) => !pre[i]);
  const already = wants.length - todo.length;
  if (!todo.length) return { verified: "khong_tu_kiem_duoc", note: `Cả ${wants.length} bản ghi đã tồn tại trước khi ghi nên không thể xác nhận bản ghi mới; kiểm tra trên AMIS.`, skipped_dictionary_types: sk };
  const start = Date.now();
  const deadline = start + maxMs;
  const found = new Set();
  let timedOut = false;
  let readErr = null;
  const check = async (until) => {
    const { rows, complete } = await rowsFor(readDict, todo.map((k) => wants[k]), until);
    for (const k of todo) if (rows[wants[k].dt].some((r) => rowMatches(r, wants[k]))) found.add(k);
    return complete;
  };
  const firstAt = start + waitMs;
  if (tries > 0 && firstAt < deadline) {
    for (const at of earlyMs) {
      if (at >= waitMs || found.size === todo.length) break;
      const wait = start + at - Date.now();
      if (wait < 0) continue; // lan doc truoc cham, da qua moc nay
      await sleep(wait);
      try {
        if (!(await check(firstAt))) break;
      } catch {
        break; // de lich co ban doc lai va bao loi neu van loi
      }
    }
  }
  for (let i = 0; i < tries && found.size < todo.length; i++) {
    const wait = i ? waitMs : Math.max(0, firstAt - Date.now());
    if (Date.now() + wait >= deadline) { timedOut = true; break; }
    await sleep(wait);
    let complete;
    try {
      complete = await check(deadline);
      readErr = null;
    } catch (e) {
      readErr = e; // MISA loi nhat thoi: thu lai o moc sau
      continue;
    }
    if (!complete && found.size < todo.length) { timedOut = true; break; }
  }
  // Lan doc cuoi van loi: khong biet ban ghi da vao hay chua, bao loi thay vi ket luan "khong thay".
  if (readErr && found.size < todo.length) throw readErr;
  const waited = Date.now() - start; // thoi gian that, gom ca thoi gian doc
  const extra = already ? ` (${already} bản ghi đã có sẵn trước khi ghi, không tính)` : "";
  return found.size === todo.length
    ? { verified: true, note: `Đã đọc lại thấy đủ ${todo.length}/${todo.length} bản ghi mới trong AMIS${extra}.` }
    : {
        verified: false,
        found: found.size,
        expected: todo.length,
        note: timedOut
          ? `chưa kiểm xong trong thời gian cho phép (thấy ${found.size}/${todo.length} bản ghi mới${extra}); kiểm tra trên AMIS.`
          : `Sau ${Math.round(waited / 1000)} giây mới thấy ${found.size}/${todo.length} bản ghi mới${extra}. AMIS có thể đã bỏ qua bản ghi lỗi mà không báo; kiểm tra trên AMIS (amiskt_callback_results có thể trả rỗng cả khi có lỗi).`,
        skipped_dictionary_types: sk,
      };
}
