// Lop bao ve cho meInvoice va Xu ly hoa don: kiem truoc khi gui, doc loi that trong tra loi, tra lai trang thai sau khi phat hanh.
// Phat hanh KHONG HOAN LAI: chan khi thieu, sai, trung RefID; khong bao gio tu gui lai; khong ro ket qua thi khoa RefID do lai.
//
// Do that tren moi truong thu cua MISA (31/12/2026), khac voi tai lieu:
//  - Loi tung hoa don cua /invoiceweb/insert nam trong truong Error (chuoi JSON [{RefID, ErrorMessage}]), Success van la true.
//  - /invoiceweb/delete tra Success = true ca khi khong xoa gi; ket qua that nam o Data.Success.
//  - /invoice/status sai co invoiceWithCode, invoiceCalcu thi tra [null] hoac [], khong bao loi.
import { env } from "./config.js";
import { unwrap } from "./http.js";
import { checkInvoice, checkReceipt, canonKeys, series, buyerOf, blank, isObj, isDay, tidy, vnd, emails, badEmail, GUID, MAX_BATCH, PHAT_HANH, NHAP } from "./meinvoice-check.js";

const KINDS = [
  ["POST", /^\/invoice\/publishing$/, "phat_hanh"], ["POST", /^\/invoice\/publishing\/token$/, "usb"], ["POST", /^\/invoice\/unpublishview$/, "xem_truoc"],
  ["POST", /^\/invoice\/sendemail$/, "gui_email"], ["POST", /^\/invoice\/voucher-paper$/, "chuyen_giay"], ["POST", /^\/invoice\/status$/, "trang_thai"],
  ["POST", /^\/receipt123$/, "bien_lai"],
  ["POST", /^\/invoiceweb\/insert$/, "tao_nhap"], ["POST", /^\/invoiceweb\/preview$/, "xem_truoc_nhap"], ["DELETE", /^\/invoiceweb\/delete$/, "xoa_nhap"], ["POST", /^\/invoiceweb\/templates$/, "mau_nhap"],
];
const BOT_KINDS = [["POST", /\/invoices\/invoiceaccountingdatev2$/, "hach_toan"], ["POST", /\/invoices\/invoiceaccountingdatemultiv2$/, "hach_toan_nhieu"], ["POST", /\/invoices\/invoicepayment$/, "thanh_toan"], ["POST", /\/download\/zip$/, "tao_khoa_zip"], ["GET", /\/download\/[^/]+\/download$/, "tai_zip"]];
export function invoiceKind(code, method, path) {
  const list = code === "MEINVOICE" ? KINDS : code === "MEINVOICEBOT" ? BOT_KINDS : [], p = String(path).toLowerCase().replace(/\/+$/, "");
  return list.find(([m, re]) => m === method && re.test(p))?.[2] || null;
}
const PUBLISHING = new Set(["phat_hanh", "phat_hanh_xml", "bien_lai"]);
export const isPublishing = (k) => PUBLISHING.has(k);
export const NO_UNDO = "PHÁT HÀNH LÀ KHÔNG HOÀN LẠI: hóa đơn được cấp số và gửi cơ quan thuế ngay; sai thì chỉ còn cách lập hóa đơn thay thế hoặc điều chỉnh. Đọc kỹ từng dòng dưới đây trước khi đồng ý.";

const NO_UNDO_RECEIPT = "PHÁT HÀNH LÀ KHÔNG HOÀN LẠI: biên lai được cấp số ngay khi gửi. Đọc kỹ từng dòng dưới đây trước khi đồng ý.";

// ---- Ma loi ----
const CODES = {
  invoiceduplicated: "trùng hóa đơn (RefID hoặc số đã dùng)", duplicaterefid: "RefID đã dùng cho một hóa đơn khác", invalid_refid: "RefID không hợp lệ (phải là GUID)",
  invoicenumbernotcotinuous: "số hóa đơn không liên tục, thường do có người đang phát hành cùng ký hiệu", existsinvoicenextyear: "ký hiệu này đã phát sinh hóa đơn của năm sau",
  apinotsupporttypeinvoice: "API không hỗ trợ cách ký số này", invalidtransactionid: "không có hóa đơn nào mang mã tra cứu này", invoicenotexist: "không tìm thấy hóa đơn, biên lai",
  toomanyrequests: "gọi quá số lần MISA cho phép trong 60 giây", keyblocked: "MISA tạm khóa kết nối do gửi lỗi liên tục", keypermanentlyblocked: "MISA khóa vĩnh viễn kết nối", invalidtokencode: "phiên đăng nhập meInvoice không hợp lệ",
  exception: "MISA gặp lỗi khi xử lý, thường do thiếu trường dữ liệu",
};
const cut = (v, n = 300) => tidy(typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v), n);
function reason(code, desc) {
  const c = cut(code, 160), d = cut(desc), known = CODES[c.toLowerCase()];
  return d || known || (c ? `MISA chỉ trả mã lỗi ${c}, không kèm diễn giải` : "MISA báo lỗi nhưng không nêu lý do");
}
const get = (o, k) => { if (!isObj(o)) return undefined; const e = Object.entries(o).find(([x]) => x.toLowerCase() === k.toLowerCase()); return e?.[1]; };
const no = (v) => v === false || String(v).toLowerCase() === "false";
const asList = (v) => { const x = unwrap(v); return Array.isArray(x) ? x : isObj(x) ? [x] : []; };
const itemErr = (x) => { const c = get(x, "ErrorCode") || get(x, "ErrorMessage"); return blank(c) ? null : { ma_loi: cut(c, 160), vi_sao: reason(c, get(x, "DescriptionErrorCode") || (blank(get(x, "ErrorCode")) ? "" : get(x, "ErrorMessage"))) }; };
// Loi chung cua ca lenh (khong gan voi hoa don nao). null = khong co.
export function overallError(d, http) {
  if (!isObj(d)) return null;
  if (!no(get(d, "Success")) && !(http >= 400)) return null;
  const pick = ["ErrorCode", "Error"].map((k) => get(d, k)).find((v) => typeof v === "string" && v && !/^\s*[[{]/.test(v)) || "";
  const list = (v) => (Array.isArray(v) && v.length ? v.map((x) => cut(x, 200)).join("; ") : "");
  const desc = get(d, "DescriptionErrorCode") || get(d, "ErrorDescription") || get(d, "Message") || get(d, "_error") || list(get(d, "Errors")) || list(get(d, "ErrorCode")) || (typeof get(d, "Data") === "string" ? get(d, "Data") : "");
  const at = get(d, "RetryAt") || get(d, "UnblockAt");
  return { ma_loi: cut(pick, 160) || undefined, vi_sao: http >= 400 && !pick && !desc ? `MISA trả HTTP ${http}, không nêu lý do` : reason(pick, desc), goi_lai_sau: at ? cut(at, 40) : undefined };
}

// Ket qua phat hanh, tao XML va loi hoa don nhap duoc MISA goi trong chuoi JSON: mo ra de doc duoc va de tach tep XML.
const NESTED = ["PublishInvoiceResult", "CreateInvoiceResult", "Error"];
export const openNested = (d) => (isObj(d) ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, NESTED.includes(k) ? unwrap(v) : v])) : d);

// ---- Khoa RefID trong tien trinh ----
// Hoa don dang gui, hoac vua gui ma khong ro ket qua: khong cho gui lai cung RefID (MISA co the dang xu ly).
const HOLD_MS = 10 * 60e3;
const held = new Map(); // refid -> { until, vi }
const heldRef = (r) => { const h = held.get(String(r).toLowerCase()); if (h && h.until > Date.now()) return h; held.delete(String(r).toLowerCase()); return null; };
export const resetHeld = () => held.clear();
// Tai lieu MISA: phai gui tuan tu theo tung ky hieu. Mot tien trinh phuc vu ca cong ty nen xep hang moi lenh phat hanh.
let queue = Promise.resolve();
export const inTurn = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

// ---- Doc du lieu doi chieu tu MISA ----
const LIST_MS = 5 * 60e3;
const lists = new Map();
export const resetLists = () => lists.clear();
async function rowsOf(read, id, args, { fresh = false } = {}) {
  const key = JSON.stringify([id, args]), c = lists.get(key);
  if (c && c.exp > Date.now() && !(fresh && Date.now() - c.at > 5000)) return c.rows;
  const r = await read(id, args), d = r?.response, e = overallError(d, r?.http_status);
  if (r?.http_status !== 200 || e) throw new Error(e?.vi_sao || `HTTP ${r?.http_status}`);
  const rows = asList(get(d, "Data"));
  lists.set(key, { rows, at: Date.now(), exp: Date.now() + LIST_MS });
  return rows;
}
// Mau hoa don theo ky hieu. nhap: danh sach cua luong hoa don nhap (co ma mau de gan vao hoa don).
async function findTemplate(read, inv, nhap) {
  const s = series(inv.InvSeries), ve = s.loai === "5";
  const [id, args] = !nhap ? ["MEINVOICE:5", { query: { invoiceWithCode: s.coMa, ticket: ve, year: s.nam } }]
    : ve ? ["MEINVOICE:24", { query: { invoiceWithCode: s.coMa, invoiceCalcu: s.may, start: 0, length: 100 } }] : ["MEINVOICE:23", { query: { invoiceWithCode: s.coMa }, body: { TypeInvoice: 0 } }];
  const look = (rows) => rows.filter((t) => String(get(t, "InvSeries")).toUpperCase() === inv.InvSeries);
  let rows = await rowsOf(read, id, args), hit = look(rows);
  if (!hit.length) { rows = await rowsOf(read, id, args, { fresh: true }); hit = look(rows); }
  return { hit, co: [...new Set(rows.filter((t) => get(t, "Inactive") !== true).map((t) => get(t, "InvSeries")))].filter(Boolean) };
}
async function checkTemplate(read, inv, nhap, loi, canhBao, daDien) {
  if (!series(inv.InvSeries)) return;
  let t;
  try { t = await findTemplate(read, inv, nhap); } catch (e) {
    const say = `không đọc được danh sách mẫu hóa đơn từ MISA để kiểm ký hiệu (${cut(e.message, 200)})`;
    return void (nhap && !blank(inv.InvoiceTemplateID) ? canhBao : loi).push(`${say}${nhap ? "" : "; thử lại sau ít phút"}`);
  }
  if (!t.hit.length) return void loi.push(`ký hiệu ${inv.InvSeries} không có trong danh sách mẫu của doanh nghiệp. Ký hiệu đang có: ${t.co.slice(0, 40).join(", ") || "không có mẫu nào"}`);
  const live = t.hit.filter((x) => get(x, "Inactive") !== true);
  if (!live.length) return void loi.push(`mẫu của ký hiệu ${inv.InvSeries} đã ngừng sử dụng`);
  if (!nhap) return;
  const ids = live.map((x) => get(x, "IPTemplateID") || get(x, "TicketTemplateID")).filter(Boolean);
  if (blank(inv.InvoiceTemplateID)) {
    if (ids.length !== 1) return void loi.push(`thiếu InvoiceTemplateID (mã mẫu); ký hiệu ${inv.InvSeries} có các mã: ${ids.join(", ") || "không rõ"}`);
    inv.InvoiceTemplateID = ids[0]; daDien.push(`mã mẫu của ${inv.InvSeries}`);
  } else if (ids.length && !ids.some((x) => x.toLowerCase() === String(inv.InvoiceTemplateID).toLowerCase())) loi.push(`InvoiceTemplateID không phải mẫu của ký hiệu ${inv.InvSeries} (mã đúng: ${ids.join(", ")}). MISA không báo lỗi mà tự đổi ký hiệu theo mẫu`);
}
// HSM hoac eSign nang cao: khong co chung thu thi khong ky duoc tu xa.
const USB = "Doanh nghiệp chỉ có USB token: cách nên dùng là tạo hóa đơn NHÁP (MEINVOICE:25), kế toán mở app3.meinvoice.vn, mục Hóa đơn, cắm USB token để ký và phát hành, sau đó tra số hóa đơn bằng RefID (MEINVOICE:28).";
async function checkCert(read, loi, canhBao) {
  let rows;
  try { rows = await rowsOf(read, "MEINVOICE:4", {}); } catch (e) { return void canhBao.push(`không đọc được danh sách chứng thư số (${cut(e.message, 150)})`); }
  const now = Date.now(), live = rows.filter((c) => !(Date.parse(get(c, "ExpirationTime")) < now) && !(Date.parse(get(c, "EffectiveTime")) > now));
  if (!rows.length) loi.push(`doanh nghiệp chưa kết nối chữ ký số từ xa (HSM hoặc MISA eSign nâng cao) nên không phát hành được với SignType = 2. ${USB}`);
  else if (!live.length) loi.push("mọi chứng thư số đã hết hạn hoặc chưa có hiệu lực");
}
const flagsOf = (inv) => { const s = series(inv.InvSeries); return { invoiceWithCode: s ? s.coMa : true, invoiceCalcu: s ? s.may : false }; };
const groupBy = (l, key) => { const m = new Map(); for (const x of l) { const k = JSON.stringify(key(x)); m.set(k, [...(m.get(k) || []), x]); } return [...m].map(([k, v]) => [JSON.parse(k), v]); };
// Trang thai theo RefID, gom theo loai co ma, may tinh tien (hoi sai loai thi MISA tra rong).
async function statusByRef(read, invs) {
  const out = new Map();
  for (const [flags, l] of groupBy(invs, flagsOf)) {
    for (let i = 0; i < l.length; i += MAX_BATCH) {
      const r = await read("MEINVOICE:12", { query: { inputType: 2, ...flags }, body: l.slice(i, i + MAX_BATCH).map((x) => x.RefID) }), e = overallError(r?.response, r?.http_status);
      if (r?.http_status !== 200 || e) throw new Error(e?.vi_sao || `HTTP ${r?.http_status}`);
      for (const x of asList(get(r.response, "Data"))) if (isObj(x) && get(x, "RefID")) out.set(String(get(x, "RefID")).toLowerCase(), x);
    }
  }
  return out;
}
const TAX = { 0: "chưa gửi cơ quan thuế", 1: "đã gửi cơ quan thuế, chờ kết quả", 2: "hợp lệ, cơ quan thuế chấp nhận", 3: "KHÔNG hợp lệ, cơ quan thuế từ chối", 4: "thông điệp gửi cơ quan thuế không hợp lệ" };
const EINV = { 1: "hóa đơn gốc", 2: "đã bị hủy", 3: "hóa đơn thay thế", 5: "hóa đơn điều chỉnh" };
const MAIL = { 0: "chưa gửi", 1: "đang gửi", 2: "gửi lỗi", 3: "đã gửi", 4: "đã yêu cầu gửi" };
const mails = (x) => [get(x, "notificationInfos") ?? []].flat().filter((m) => isObj(m) && get(m, "ReceiverEmail"));
const mailTo = (x, to) => { const l = emails(to).map((e) => e.toLowerCase()); return mails(x).filter((m) => emails(get(m, "ReceiverEmail")).some((e) => l.includes(e.toLowerCase()))); };
// Hoi theo ma tra cuu (inputType = 1) thi ten truong khac khi hoi theo RefID: InvoiceSeries, InvTemplate thay cho InvSeries, InvTempl.
export function statusRow(x) {
  const lq = get(x, "RefInvoiceStatus"), tt = get(x, "EInvoiceStatus"), st = get(x, "SendTaxStatus");
  return {
    RefID: get(x, "RefID"), ky_hieu: `${get(x, "InvTempl") ?? get(x, "InvTemplate") ?? ""}${get(x, "InvSeries") ?? get(x, "InvoiceSeries") ?? ""}` || undefined, so_hoa_don: get(x, "InvNo") || undefined, ngay: String(get(x, "InvDate") ?? "").slice(0, 10) || undefined,
    ma_tra_cuu: get(x, "TransactionID") || undefined, ma_co_quan_thue: get(x, "InvoiceCode") || undefined,
    phat_hanh: get(x, "PublishStatus") === 1 ? "đã phát hành" : `chưa phát hành xong (PublishStatus = ${cut(get(x, "PublishStatus"), 10)})`, thue: TAX[st] || `SendTaxStatus = ${cut(st, 10)}`,
    tinh_trang: tt === 1 && lq === 3 ? "đã bị thay thế" : tt === 1 && lq === 5 ? "đã bị điều chỉnh" : EINV[tt] || undefined, da_xoa: get(x, "IsDelete") === true || undefined,
    email: mails(x).length ? mails(x).map((m) => `${tidy(get(m, "ReceiverEmail"), 100)}: ${MAIL[get(m, "SendEmailStatus")] || "không rõ"}`) : undefined,
  };
}

// ---- Kiem truoc khi gui ----
const head = (inv, i, n) => (n > 1 ? `Hóa đơn ${i + 1} (${tidy(inv?.RefID ?? "chưa có RefID", 40)}): ` : "");
const money = (inv) => {
  const wo = inv.TotalAmountWithoutVATOC ?? inv.TotalSaleAmountOC, all = inv.TotalAmountOC ?? inv.TotalAmountWithVAT;
  return `${wo !== undefined ? `trước thuế ${vnd(wo)}, ` : ""}thuế ${vnd(inv.TotalVATAmountOC ?? inv.TotalVATAmount ?? 0)}, TỔNG ${vnd(all)} ${tidy(inv.CurrencyCode || "VND", 5)}`;
};
const line = (inv, i) => `${i + 1}. ${tidy(inv.InvSeries, 12)} ngày ${String(inv.InvDate ?? "").slice(0, 10)}; mua: ${tidy(buyerOf(inv), 50) || "không tên"}${inv.BuyerTaxCode || inv.AccountObjectTaxCode ? ` (MST ${tidy(inv.BuyerTaxCode || inv.AccountObjectTaxCode, 20)})` : ""}; ${money(inv)}; RefID ${tidy(inv.RefID, 40)}${inv.ReferenceType ? `; ${inv.ReferenceType === 1 ? "THAY THẾ" : "ĐIỀU CHỈNH"} hóa đơn số ${tidy(inv.OrgInvNo, 12)}` : ""}${inv.IsSendEmail === true ? `; GỬI EMAIL tới ${tidy(inv.ReceiverEmail, 80) || "không rõ"}` : ""}`;
const listErr = (l, ten, max) => (!Array.isArray(l) || !l.length ? `thiếu ${ten} (danh sách)` : l.length > max ? `${ten} có ${l.length} mục, tối đa ${max} mục mỗi lần gửi; hãy chia thành nhiều lô` : !l.every(isObj) ? `${ten} phải gồm các đối tượng JSON` : null);
function dupRefs(l) {
  const seen = new Set(), out = [];
  for (const x of l) { const r = String(x.RefID ?? "").toLowerCase(); if (!r) continue; if (seen.has(r)) out.push(`RefID ${tidy(x.RefID, 40)} bị lặp trong cùng lô`); seen.add(r); const h = heldRef(r); if (h) out.push(`RefID ${tidy(x.RefID, 40)} ${h.vi}; không gửi lại`); }
  return out;
}
// Kiem ca lo hoa don. Tra ve danh sach da dien them.
async function checkBatch(read, list, P, R) {
  const nhap = P === NHAP;
  const out = [];
  for (const [i, x] of list.entries()) {
    const c = checkInvoice(x, P), t = head(x, i, list.length);
    await checkTemplate(read, c.inv, nhap, c.loi, c.canhBao, c.daDien);
    R.loi.push(...c.loi.map((s) => t + s)); R.canhBao.push(...c.canhBao.map((s) => t + s));
    c.daDien.forEach((s) => R.daDien.add(s));
    out.push(c.inv);
  }
  R.loi.push(...dupRefs(out));
  return out;
}
async function checkPublished(read, invs, R) {
  const l = invs.filter((x) => typeof x.RefID === "string" && x.RefID && series(x.InvSeries));
  if (!l.length) return;
  try {
    const st = await statusByRef(read, l);
    for (const x of l) { const s = st.get(x.RefID.toLowerCase()); if (s) { const r = statusRow(s); R.loi.push(`RefID ${tidy(x.RefID, 40)} đã được phát hành trước đó: hóa đơn số ${r.so_hoa_don ?? "?"}, mã tra cứu ${r.ma_tra_cuu ?? "?"}. Không phát hành lần nữa`); } }
  } catch (e) { R.canhBao.push(`không tra được RefID đã phát hành hay chưa (${cut(e.message, 150)}); MISA vẫn tự từ chối RefID trùng`); }
}
const XML_OF = (x, tag) => new RegExp(`<${tag}>([^<]{0,300})</${tag}>`).exec(x)?.[1];
const queryGet = (q, k) => Object.entries(q || {}).find(([x]) => x.toLowerCase() === k.toLowerCase())?.[1];
const queryDrop = (q, k) => Object.fromEntries(Object.entries(q || {}).filter(([x]) => x.toLowerCase() !== k.toLowerCase()));
const boolish = (v) => (v === true || v === "true" ? true : v === false || v === "false" ? false : undefined);

// read(id, args) = goi API doc bang quyen he thong, tra { http_status, response }.
// Tra ve { kind, body, query, loi, canhBao, ghiChu, tomTat, items }. loi khac rong = khong gui.
const PAID = { 0: "không thiết lập", 1: "chưa thanh toán", 2: "thanh toán toàn phần", 3: "quá hạn", 4: "đến hạn", 5: "thanh toán một phần" };
// Hoa don dau vao sap ghi: doc de nguoi duyet thay dung hoa don nao. Khong ghi so tien vi vai tro co the dang an gia.
async function inputInvoice(read, id, path_params, R) {
  const r = await read("MEINVOICEBOT:7", { path_params: { ...path_params, invoiceid: id } }), d = get(r?.response, "Data");
  if (isObj(d)) return d;
  if (r?.http_status === 200) R.loi.push(`không tìm thấy hóa đơn đầu vào có Id ${tidy(id, 40)}`); else R.canhBao.push(`không đọc được hóa đơn ${tidy(id, 40)} để đối chiếu (${overallError(r?.response, r?.http_status)?.vi_sao ?? "không rõ"})`);
  return null;
}
const inputName = (d) => `Hóa đơn ${tidy(get(d, "TemplateNo"), 5)}${tidy(get(d, "Series"), 12)} số ${tidy(get(d, "InvoiceNo"), 15)} ngày ${cut(get(d, "InvoiceDate"), 10).slice(0, 10)}, bên bán ${tidy(get(d, "SellerName"), 60)}`;
export async function prepareInvoice(kind0, { body, query, path_params }, read) {
  const R = { kind: kind0, body, query, loi: [], canhBao: [], daDien: new Set(), tomTat: [], items: [] };
  const err = (s) => s && R.loi.push(s);
  const fin = () => ({ ...R, daDien: undefined, ghiChu: R.daDien.size ? [`Đã tự điền theo công thức hoặc giá trị mặc định trong tài liệu MISA: ${[...R.daDien].join(", ")}.`] : [] });
  try { R.body = body = canonKeys(body); } catch (e) { err(e.message); return fin(); }
  if (kind0 === "usb") {
    const taoXml = Array.isArray(body?.InvoiceData) && body.InvoiceData.length > 0, phat = Array.isArray(body?.PublishInvoiceData) && body.PublishInvoiceData.length > 0;
    R.kind = phat ? "phat_hanh_xml" : "tao_xml";
    if (taoXml && phat) err("chỉ được có một trong hai: InvoiceData (tạo XML để ký) hoặc PublishInvoiceData (phát hành XML đã ký)");
    if (body?.SignType !== 1) err("luồng USB token cần SignType = 1");
  }
  switch (R.kind) {
    case "phat_hanh": case "tao_xml": {
      const l = body?.InvoiceData, bad = listErr(l, "InvoiceData", MAX_BATCH);
      if (bad) { err(bad); break; }
      if (R.kind === "phat_hanh") {
        if (body.SignType === 1) err(`SignType = 1 (USB token) không phát hành được bằng API này. ${USB}`);
        else if (![2, 5].includes(body.SignType)) err("SignType phải là 2 (ký số từ xa HSM, eSign) hoặc 5 (hóa đơn máy tính tiền, không hiển thị chữ ký số)");
        if (Array.isArray(body.PublishInvoiceData) && body.PublishInvoiceData.length) err("PublishInvoiceData chỉ dùng cho luồng USB token");
        for (const x of l) { const s = series(x.InvSeries); if (s && body.SignType === 5 && !s.may) err(`SignType = 5 chỉ dùng cho hóa đơn máy tính tiền, ký hiệu ${x.InvSeries} là hóa đơn thường`); if (s?.may && body.SignType === 2) R.canhBao.push(`ký hiệu ${x.InvSeries} là hóa đơn máy tính tiền; tài liệu MISA hướng dẫn SignType = 5`); }
        if (body.SignType === 2) await checkCert(read, R.loi, R.canhBao);
      }
      const invs = await checkBatch(read, l, PHAT_HANH, R);
      if (!R.loi.length) await checkPublished(read, invs, R);
      R.body = { ...body, InvoiceData: invs, PublishInvoiceData: body.PublishInvoiceData ?? null };
      R.items = invs;
      R.tomTat = R.kind === "phat_hanh" ? [NO_UNDO, ...invs.map(line)] : ["Tạo XML để ký bằng USB token. Bước này CHƯA phát hành, hóa đơn chưa có giá trị pháp lý.", ...invs.map(line)];
      break;
    }
    case "phat_hanh_xml": {
      const l = body.PublishInvoiceData, bad = listErr(l, "PublishInvoiceData", MAX_BATCH);
      if (bad) { err(bad); break; }
      for (const [i, x] of l.entries()) {
        const t = head(x, i, l.length), xml = x.InvoiceData;
        const miss = ["RefID", "TransactionID", "InvSeries", "InvoiceData"].filter((k) => typeof x[k] !== "string" || !x[k].trim());
        if (miss.length) { err(`${t}thiếu ${miss.join(", ")} (RefID, TransactionID, InvSeries lấy từ bước tạo XML)`); continue; }
        if (!/^\uFEFF?\s*<(\?xml|HDon)/.test(xml)) { err(`${t}InvoiceData phải là nội dung XML đã ký`); continue; }
        if (!/<(\w+:)?Signature[\s>/]/.test(xml)) err(`${t}XML chưa có chữ ký số. Ký bằng công cụ ký số MISA trên máy có cắm USB token trước`);
        const id = /<DLHDon[^>]*\bId="([^"]*)"/.exec(xml)?.[1], kh = `${XML_OF(xml, "KHMSHDon") ?? ""}${XML_OF(xml, "KHHDon") ?? ""}`;
        if (id && id !== x.TransactionID) err(`${t}TransactionID ${tidy(x.TransactionID, 30)} khác mã trong XML (${tidy(id, 30)})`);
        if (kh && kh !== x.InvSeries) err(`${t}InvSeries ${tidy(x.InvSeries, 12)} khác ký hiệu trong XML (${tidy(kh, 12)})`);
        const b = badEmail(x.ReceiverEmail); if (b) err(`${t}ReceiverEmail không hợp lệ: ${tidy(b, 60)}`);
        const mua = /<NMua>[\s\S]*?<\/NMua>/.exec(xml)?.[0] ?? "";
        R.tomTat.push(`${i + 1}. ${tidy(x.InvSeries, 12)} số ${tidy(XML_OF(xml, "SHDon"), 12) || "?"} ngày ${tidy(XML_OF(xml, "NLap"), 12) || "?"}; mua: ${tidy(XML_OF(mua, "Ten") || XML_OF(mua, "HVTNMHang"), 50) || "không tên"}; TỔNG ${XML_OF(xml, "TgTTTBSo") ? vnd(Number(XML_OF(xml, "TgTTTBSo"))) : "không đọc được"}; RefID ${tidy(x.RefID, 40)}${x.IsSendEmail === true ? `; GỬI EMAIL tới ${tidy(x.ReceiverEmail, 80) || "không rõ"}` : ""}`);
      }
      R.loi.push(...dupRefs(l));
      if (!R.loi.length) await checkPublished(read, l, R);
      R.items = l; R.tomTat.unshift(NO_UNDO);
      break;
    }
    case "tao_nhap": {
      const l = Array.isArray(body) ? body : isObj(body) && Array.isArray(body.InvoiceDetails) ? [body] : body, bad = listErr(l, "Danh sách hóa đơn nháp", MAX_BATCH);
      if (bad) { err(`${bad}. Body là mảng hóa đơn [ {...}, {...} ]`); break; }
      const invs = await checkBatch(read, l, NHAP, R);
      const co = [...new Set(invs.map((x) => series(x.InvSeries)?.coMa).filter((x) => x !== undefined))];
      if (co.length > 1) err("lô có cả hóa đơn có mã (C) và không mã (K); tách thành hai lô vì invoiceWithCode đi theo cả lô");
      fixWithCode(R, co[0]);
      const ngay = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10) + "T00:00:00+07:00"; // theo ngay, de lan xem truoc va lan xac nhan ra cung noi dung
      for (const x of invs) for (const k of ["CreatedDate", "ModifiedDate"]) if (blank(x[k])) { x[k] = ngay; R.daDien.add("ngày tạo, ngày sửa"); }
      if (!R.loi.length) {
        try { for (const d of await drafts(read, invs.map((x) => x.RefID), co[0])) err(`RefID ${tidy(get(d, "RefID"), 40)} đã có trên meInvoice (${draftState(d)}); dùng RefID khác hoặc xóa bản nháp cũ trước`); } catch (e) { R.canhBao.push(`không tra được RefID trùng (${cut(e.message, 150)}); MISA vẫn tự từ chối RefID trùng`); }
      }
      R.body = invs; R.items = invs;
      R.tomTat = [`Tạo ${invs.length} hóa đơn NHÁP trên meInvoice, chưa phát hành, xóa được khi chưa phát hành.`, ...invs.map(line)];
      break;
    }
    case "xem_truoc": case "xem_truoc_nhap": {
      if (Array.isArray(body) && body.length === 1) body = body[0];
      if (!isObj(body)) { err("xem trước nhận đúng một hóa đơn (đối tượng JSON)"); break; }
      const nhap = R.kind === "xem_truoc_nhap", c = checkInvoice(body, nhap ? NHAP : PHAT_HANH);
      await checkTemplate(read, c.inv, nhap, c.loi, c.canhBao, c.daDien);
      // Xem truoc khong ghi gi: sai van cho xem, chi kem danh sach loi.
      R.body = c.inv; R.canhBao = c.loi.map((s) => `PHẢI SỬA: ${s}`).concat(c.canhBao); c.daDien.forEach((s) => R.daDien.add(s));
      if (nhap) fixWithCode(R, series(c.inv.InvSeries)?.coMa);
      break;
    }
    case "bien_lai": {
      const l = body?.InvoiceData, bad = listErr(l, "InvoiceData", MAX_BATCH);
      if (body?.SignType !== 2) err("phát hành biên lai cần SignType = 2 (ký số từ xa HSM)");
      if (bad) { err(bad); break; }
      const invs = l.map((x, i) => { const c = checkReceipt(x), t = head(x, i, l.length); R.loi.push(...c.loi.map((s) => t + s)); R.canhBao.push(...c.canhBao.map((s) => t + s)); return c.inv; });
      R.loi.push(...dupRefs(invs));
      try {
        const rows = await rowsOf(read, "MEINVOICE:18", {}), has = (x) => rows.some((t) => { const v = Object.values(isObj(t) ? t : {}).map((y) => String(y).toUpperCase()); return v.includes(String(x.InvSeries).toUpperCase()) || v.includes(String(x.TemplateCode ?? "").toUpperCase()); });
        if (!rows.length) err("doanh nghiệp chưa có mẫu biên lai điện tử nào trên meInvoice");
        else for (const x of invs) if (!has(x)) err(`ký hiệu biên lai ${tidy(x.InvSeries, 20)} không có trong danh sách mẫu biên lai`);
      } catch (e) { err(`không đọc được danh sách mẫu biên lai để kiểm ký hiệu (${cut(e.message, 150)}); thử lại sau ít phút`); }
      R.body = { ...body, InvoiceData: invs }; R.items = invs; R.tomTat = [NO_UNDO_RECEIPT, ...invs.map(line)];
      break;
    }
    case "gui_email": {
      const l = body?.SendEmailDatas, bad = listErr(l, "SendEmailDatas", 50);
      for (const k of ["IsInvoiceCode", "IsInvoiceCalculatingMachine"]) if (typeof body?.[k] !== "boolean") err(`thiếu ${k} (true hoặc false)`);
      if (bad) { err(bad); break; }
      l.forEach((x, i) => {
        if (blank(x.TransactionID)) err(`mục ${i + 1} thiếu TransactionID (mã tra cứu)`);
        if (!emails(x.ReceiverEmail).length) err(`mục ${i + 1} thiếu ReceiverEmail`);
        for (const k of ["ReceiverEmail", "CCEmail", "ReplyEmail"]) { const b = badEmail(x[k]); if (b) err(`mục ${i + 1}: ${k} không hợp lệ: ${tidy(b, 60)}`); }
      });
      if (R.loi.length) break;
      const st = await read("MEINVOICE:12", { query: { inputType: 1, invoiceWithCode: body.IsInvoiceCode, invoiceCalcu: body.IsInvoiceCalculatingMachine }, body: l.map((x) => x.TransactionID) });
      const rows = new Map(asList(get(st?.response, "Data")).filter(isObj).map((x) => [String(get(x, "TransactionID")), x]));
      l.forEach((x, i) => {
        const s = rows.get(String(x.TransactionID)), r = s && statusRow(s);
        if (!s) return err(`không tìm thấy hóa đơn mã tra cứu ${tidy(x.TransactionID, 30)}; kiểm lại mã và hai cờ IsInvoiceCode, IsInvoiceCalculatingMachine`);
        if ([3, 4].includes(get(s, "SendTaxStatus")) || (body.IsInvoiceCode && get(s, "SendTaxStatus") !== 2)) return err(`hóa đơn số ${r.so_hoa_don}: ${r.thue}. MISA chỉ cho gửi hóa đơn hợp lệ, đã được cấp mã`);
        if (mailTo(s, x.ReceiverEmail).some((m) => get(m, "SendEmailStatus") === 3)) R.canhBao.push(`hóa đơn số ${r.so_hoa_don} đã từng gửi tới ${tidy(x.ReceiverEmail, 100)}; gửi nữa là khách nhận hai thư`);
        const mua = tidy(get(s, "BuyerName") || get(s, "BuyerFullName") || x.ReceiverName, 50);
        R.tomTat.push(`${i + 1}. Hóa đơn ${r.ky_hieu ?? ""} số ${r.so_hoa_don}${mua ? `, ${mua}` : ""} -> gửi tới ${tidy(x.ReceiverEmail, 100)}${x.CCEmail ? `, đồng gửi ${tidy(x.CCEmail, 80)}` : ""}`);
      });
      R.items = l; R.tomTat.unshift("GỬI EMAIL HÓA ĐƠN RA NGOÀI CÔNG TY. Email đã gửi không thu hồi được. Kiểm đúng địa chỉ người nhận.");
      break;
    }
    case "chuyen_giay": {
      if (!Array.isArray(body) || !body.length || !body.every((x) => typeof x === "string" && x)) err("body là mảng mã tra cứu (TransactionID)");
      else if (body.length > 50) err("tối đa 50 hóa đơn mỗi lần chuyển đổi");
      if (blank(queryGet(query, "converter"))) err("thiếu query converter (họ tên người chuyển đổi)");
      if (!isDay(queryGet(query, "convertDate"))) err("query convertDate phải có dạng yyyy-MM-dd");
      R.tomTat = [`Chuyển đổi ${Array.isArray(body) ? body.length : 0} hóa đơn điện tử sang bản giấy, người chuyển đổi: ${tidy(queryGet(query, "converter"), 60)}.`];
      break;
    }
    case "xoa_nhap": {
      const ref = queryGet(query, "refid");
      if (!GUID.test(String(ref ?? ""))) { err("thiếu query refid (RefID của hóa đơn nháp, dạng GUID)"); break; }
      const asked = boolish(queryGet(query, "invoiceWithCode"));
      let d, co;
      for (const c of asked === undefined ? [true, false] : [asked, !asked]) if (!d) { d = (await drafts(read, [ref], c))[0]; co = c; }
      if (!d) { err(`không tìm thấy hóa đơn nháp có RefID ${ref}: có thể đã xóa rồi`); break; }
      if (get(d, "PublishStatus") !== 0) { err(`hóa đơn này ${draftState(d)}, chỉ xóa được hóa đơn chưa phát hành`); break; }
      const coMa = series(get(d, "InvSeries"))?.coMa ?? co;
      R.query = { ...queryDrop(query, "invoiceWithCode"), invoiceWithCode: coMa };
      R.tomTat = [`XÓA hóa đơn nháp, không khôi phục được: ${tidy(get(d, "InvSeries"), 12)} ngày ${String(get(d, "InvDate") ?? "").slice(0, 10)}; mua: ${tidy(get(d, "AccountObjectName") || get(d, "ContactName"), 60) || "không tên"}; tổng ${vnd(get(d, "TotalAmountOC"))} ${tidy(get(d, "CurrencyCode"), 5)}; RefID ${ref}.`];
      break;
    }
    case "hach_toan": case "hach_toan_nhieu": {
      const nhieu = R.kind === "hach_toan_nhieu", v = nhieu ? body?.InvoiceIds ?? body?.InvoiceId : body?.InvoiceId, ids = nhieu ? [v ?? []].flat() : [v];
      if (!ids.length || !ids.every((x) => typeof x === "string" && x)) err(nhieu ? "thiếu InvoiceIds (mảng Id hóa đơn đầu vào)" : "thiếu InvoiceId (Id một hóa đơn đầu vào; nhiều hóa đơn thì dùng MEINVOICEBOT:11)");
      if (new Set(ids).size !== ids.length) err("InvoiceIds có hóa đơn bị lặp");
      if (ids.length > 50) err("tối đa 50 hóa đơn mỗi lần để người duyệt đọc hết được"); // tai lieu khong neu gioi han
      if (blank(body?.Accountant)) err("thiếu Accountant (tên kế toán)");
      if (!isDay(body?.AccountingDate)) err("AccountingDate phải có dạng yyyy-MM-dd");
      if (R.loi.length) break;
      const { InvoiceId: _bo, InvoiceIds: _bo2, ...con } = body;
      R.body = nhieu ? { ...con, InvoiceIds: ids } : body;
      R.items = ids;
      R.tomTat = [`Đặt ngày hạch toán ${body.AccountingDate}, kế toán ${tidy(body.Accountant, 60)}${blank(body.RefNo) ? "" : `, số chứng từ ${tidy(body.RefNo, 40)}`} cho ${ids.length} hóa đơn trên Xử lý hóa đơn:`];
      for (const [k, id] of ids.entries()) { const d = await inputInvoice(read, id, path_params, R); if (d) R.tomTat.push(`${k + 1}. ${inputName(d)}${get(d, "AccountingDate") ? `; GHI ĐÈ ngày hạch toán cũ ${cut(get(d, "AccountingDate"), 10).slice(0, 10)}, chứng từ ${tidy(get(d, "RefNo"), 40) || "không có"}` : ""}`); }
      break;
    }
    case "thanh_toan": {
      if (typeof body?.InvoiceId !== "string" || !body.InvoiceId) err("thiếu InvoiceId");
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(String(body?.PaymentDate)) || !isDay(String(body?.PaymentDate).replace(/\//g, "-"))) err("PaymentDate phải có dạng yyyy/MM/dd");
      for (const k of ["TotalAmountPayment", "TotalAmountNotPayment"]) if (typeof body?.[k] !== "number") err(`${k} phải là số`);
      if (![0, 1, 2, 3, 4, 5].includes(body?.AmountPayment)) err("AmountPayment (trạng thái thanh toán) phải từ 0 đến 5");
      if (R.loi.length) break;
      const d = await inputInvoice(read, body.InvoiceId, path_params, R);
      if (d) {
        const tong = get(d, "TotalAmount"), truoc = [get(d, "PaymentDetails") ?? []].flat().length;
        if (typeof tong === "number" && Math.abs(body.TotalAmountPayment + body.TotalAmountNotPayment - tong) > 1) R.canhBao.push("số đã trả cộng số còn lại không bằng tổng tiền của hóa đơn");
        if (truoc) R.canhBao.push(`hóa đơn đã có ${truoc} dòng lịch sử thanh toán; lần ghi này thêm một dòng nữa`);
      }
      R.items = [body.InvoiceId];
      R.tomTat = [`Ghi thanh toán: đã trả ${vnd(body.TotalAmountPayment)}, còn lại ${vnd(body.TotalAmountNotPayment)}, ngày ${body.PaymentDate}, trạng thái "${PAID[body.AmountPayment]}", người trả ${tidy(body.PaymentPair, 60) || "không ghi"}.`, ...(d ? [`1. ${inputName(d)}`] : []),
        "KHÔNG xóa lại được qua API: mỗi lần ghi thêm một dòng vào lịch sử thanh toán, kể cả khi số tiền là 0.", ...(body.AmountPayment === 4 ? [`Với trạng thái "đến hạn", MISA lấy ngày ${body.PaymentDate} làm HẠN thanh toán mới.`] : [])];
      break;
    }
    case "tao_khoa_zip": {
      if (![1, 2, 3].includes(Number(body?.FileType))) err("FileType phải là 1 (XML và PDF), 2 (PDF) hoặc 3 (XML)");
      if (!Array.isArray(body?.LstInvID) || !body.LstInvID.length || !body.LstInvID.every((x) => typeof x === "string" && x)) err("LstInvID phải là mảng id hóa đơn (trường Id trong danh sách hóa đơn)");
      R.items = Array.isArray(body?.LstInvID) ? body.LstInvID : [];
      break;
    }
  }
  return fin();
}
function fixWithCode(R, coMa) {
  if (coMa === undefined) return;
  const q = queryGet(R.query, "invoiceWithCode");
  if (q === undefined) R.daDien.add("invoiceWithCode theo ký hiệu");
  else if (boolish(q) !== coMa) R.loi.push(`query invoiceWithCode = ${tidy(q, 10)} không khớp ký hiệu (${coMa ? "C là hóa đơn có mã, cần true" : "K là hóa đơn không mã, cần false"})`);
  R.query = { ...queryDrop(R.query, "invoiceWithCode"), invoiceWithCode: coMa };
}
async function drafts(read, refs, withCode = true) {
  const ids = refs.filter((x) => GUID.test(String(x)));
  if (!ids.length) return [];
  const r = await read("MEINVOICE:28", { query: { invoiceWithCode: withCode }, body: ids }), e = overallError(r?.response, r?.http_status);
  if (r?.http_status !== 200 || e) throw new Error(e?.vi_sao || `HTTP ${r?.http_status}`);
  return asList(get(r.response, "Data")).filter((x) => isObj(x) && get(x, "RefID"));
}
const PUB = { 0: "chưa phát hành", 1: "đang phát hành", 2: "phát hành lỗi", 3: "đã phát hành", 4: "chờ cấp mã", 5: "thông điệp không hợp lệ", 6: "đã cấp mã", 7: "bị từ chối cấp mã" };
export const draftState = (d) => { const p = get(d, "PublishStatus"), n = get(d, "InvNo"); return `${PUB[p] || `PublishStatus = ${cut(p, 10)}`}${/^\d+$/.test(String(n ?? "")) ? `, số ${n}` : ""}`; };

// ---- Giu cho RefID luc gui ----
// Tra ve cau tu choi neu RefID dang duoc gui boi lenh khac, null neu duoc gui.
export function claimRefs(kind, items) {
  if (!isPublishing(kind) && kind !== "tao_nhap") return null;
  const refs = items.map((x) => String(x.RefID).toLowerCase());
  const busy = refs.find(heldRef);
  if (busy) return `RefID ${tidy(busy, 40)} ${heldRef(busy).vi}. Lệnh KHÔNG được gửi.`;
  for (const r of refs) held.set(r, { until: Date.now() + HOLD_MS, vi: "đang được gửi bởi một lệnh khác" });
  return null;
}
export function releaseRefs(items, unclear = false) {
  for (const x of items || []) { const r = String(x?.RefID ?? "").toLowerCase(); if (!r) continue; if (unclear) held.set(r, { until: Date.now() + HOLD_MS, vi: "vừa gửi nhưng chưa rõ kết quả, hãy tra trạng thái trước" }); else held.delete(r); }
}
// Cach tra khi khong ro ket qua: viet san dung lenh doc can goi.
export function howToLook(kind, items) {
  if (kind === "gui_email") return { huong_dan: "Không gửi lại. Mở meInvoice, xem lịch sử gửi email của hóa đơn, hoặc hỏi người nhận." };
  if (["hach_toan", "hach_toan_nhieu", "thanh_toan"].includes(kind) && items?.length) return { tra_lai: items.slice(0, 5).map((id) => ({ cong_cu: "misa_read_endpoint", id: "MEINVOICEBOT:7", path_params: { InvoiceId: id } })), cach_doc: kind === "thanh_toan" ? "Xem PaymentDetails: đã có dòng vừa ghi thì KHÔNG gửi lại, vì mỗi lần gửi thêm một dòng." : "Xem AccountingDate, Accountant, RefNo đã đúng chưa." };
  if (!items?.length || !items[0]?.RefID) return undefined;
  const calls = kind === "bien_lai" ? [{ cong_cu: "misa_read_endpoint", id: "MEINVOICE:20", body: items.map((x) => x.RefID) }]
    : kind === "tao_nhap" ? [{ cong_cu: "misa_read_endpoint", id: "MEINVOICE:28", query: { invoiceWithCode: flagsOf(items[0]).invoiceWithCode }, body: items.map((x) => x.RefID) }]
      : groupBy(items, flagsOf).map(([f, l]) => ({ cong_cu: "misa_read_endpoint", id: "MEINVOICE:12", query: { inputType: 2, ...f }, body: l.map((x) => x.RefID) }));
  return { tra_bang_RefID: calls, cach_doc: "Đợi khoảng một phút rồi gọi lệnh tra ở trên. Có dữ liệu: MISA đã nhận, KHÔNG gửi lại. Rỗng: tra thêm lần nữa sau vài phút; vẫn rỗng thì mới gửi lại với ĐÚNG RefID cũ (MISA tự chặn trùng theo RefID, đổi RefID mới là có thể ra hai hóa đơn)." };
}

// ---- Doc ket qua ----
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
export const POLL = { lan: 3, ms: Number(env("MISA_HOA_DON_CHO_MS", "4000")) || 0 }; // tai lieu MISA: cach 3 toi 5 giay, toi da 3 lan
// response = tra loi da mo JSON. Tra ve ket_qua de nguoi dung doc, hoac undefined neu khong co gi them.
export async function explainInvoice(kind, { http, response: d, items = [], query, path_params, body, read, sleep = sleepMs }) {
  const chung = overallError(d, http), ref = (x) => String(get(x, "RefID") ?? "").toLowerCase();
  const nguoi = (x) => ({ RefID: x.RefID, nguoi_mua: tidy(buyerOf(x), 60) || undefined });
  const failAll = (cau) => ({ thanh_cong: 0, that_bai: items.length || undefined, tom_tat: `${cau}: ${chung.vi_sao}`, loi_chung: chung });
  if (["phat_hanh", "phat_hanh_xml", "bien_lai", "tao_xml"].includes(kind)) {
    const doiTuong = kind === "bien_lai" ? "biên lai" : "hóa đơn", rows = asList(get(d, kind === "tao_xml" ? "CreateInvoiceResult" : "PublishInvoiceResult") ?? get(d, "Data")).filter((x) => isObj(x) && (get(x, "RefID") || get(x, "TransactionID") || get(x, "ErrorCode")));
    if (!rows.length && chung) return failAll(`Không ${doiTuong} nào được ${kind === "tao_xml" ? "tạo XML" : "phát hành"}`);
    const by = new Map(rows.map((x) => [ref(x), x])), ok = [], loi = [], khongRo = [];
    items.forEach((x, i) => {
      const r = by.get(String(x.RefID).toLowerCase()) || (rows.length === items.length && !ref(rows[i]) ? rows[i] : null), e = r && itemErr(r);
      if (!r) khongRo.push({ thu_tu: i + 1, ...nguoi(x) }); else if (e) loi.push({ thu_tu: i + 1, ...nguoi(x), ...e }); else ok.push([x, r]);
    });
    const usb = loi.length && ["tao_xml", "phat_hanh_xml"].includes(kind);
    if (kind === "tao_xml") return { thanh_cong: ok.length, that_bai: loi.length, tom_tat: `Đã tạo XML cho ${ok.length}/${items.length} hóa đơn. CHƯA phát hành: còn phải ký số rồi gửi XML đã ký.`, luu_y: "Số hóa đơn trong XML chỉ là số dự kiến, MISA không giữ chỗ: ký và phát hành ngay, lần lượt từng lô. Nếu có hóa đơn khác cùng ký hiệu phát hành trước, hoặc sửa nội dung, thì tạo lại XML; mỗi lần tạo có mã tra cứu mới, chỉ dùng XML mới nhất.", xml: ok.map(([x, r]) => ({ RefID: x.RefID, TransactionID: get(r, "TransactionID"), InvSeries: get(r, "InvSeries"), so_hoa_don: get(r, "InvNo") })), loi: loi.length ? loi : undefined, khong_ro: khongRo.length ? khongRo : undefined,
      buoc_tiep: ["Trên máy có cắm USB token và đã cài công cụ ký số MISA: gửi từng XML tới http://TÊN-MÁY:12019/api/SignXML (cổng 12019 đến 12023) với PinCode và XmlContent. Mã PIN chỉ nhập tại máy đó, không đưa vào Claude.", "Lấy chuỗi PayLoad (XML đã ký), gọi MEINVOICE:10 với SignType = 1 và PublishInvoiceData gồm RefID, TransactionID, InvSeries ở trên, InvoiceData = XML đã ký, giữ nguyên từng ký tự."] };
    const done = ok.map(([x, r]) => ({ RefID: x.RefID, nguoi_mua: tidy(buyerOf(x), 60) || undefined, ky_hieu: get(r, "InvSeries") || x.InvSeries, so_hoa_don: get(r, "InvNo") || undefined, ma_tra_cuu: get(r, "TransactionID") || undefined, ma_co_quan_thue: get(r, "InvCode") || undefined }));
    let tra; // ly do khong tra duoc trang thai
    if (kind !== "bien_lai" && done.length) {
      const src = ok.map(([x]) => x);
      for (let i = 0; i < POLL.lan; i++) {
        await sleep(POLL.ms);
        try {
          const st = await statusByRef(read, src);
          for (const x of done) { const s = st.get(String(x.RefID).toLowerCase()); if (s) { const r = statusRow(s); Object.assign(x, Object.fromEntries(Object.entries({ so_hoa_don: r.so_hoa_don, ma_tra_cuu: r.ma_tra_cuu, ma_co_quan_thue: r.ma_co_quan_thue }).filter(([, v]) => v)), { trang_thai: r.phat_hanh, thue: r.thue }); x._xong = get(s, "SendTaxStatus") >= 2; } }
          tra = undefined;
          if (done.every((x) => x._xong)) break;
        } catch (e) { tra = cut(e.message, 200); }
      }
      for (const x of done) { delete x._xong; x.thue ??= "chưa tra được, MISA đang xử lý"; }
    }
    const tuChoi = done.filter((x) => /KHÔNG hợp lệ|không hợp lệ/.test(x.thue || "")).length;
    return {
      thanh_cong: done.length, that_bai: loi.length,
      tom_tat: `${!done.length && !khongRo.length ? `KHÔNG ${doiTuong} nào được phát hành` : `Đã phát hành ${done.length}/${items.length} ${doiTuong}`}${loi.length ? `, ${loi.length} bị từ chối` : ""}${khongRo.length ? `, ${khongRo.length} chưa rõ` : ""}.${done.length === 1 && done[0].so_hoa_don ? ` Số ${done[0].so_hoa_don}, mã tra cứu ${done[0].ma_tra_cuu ?? "chưa có"}.` : ""}${tuChoi ? ` CHÚ Ý: ${tuChoi} hóa đơn bị cơ quan thuế từ chối.` : ""}`,
      da_phat_hanh: done.length ? done : undefined, loi: loi.length ? loi : undefined,
      khong_ro: khongRo.length ? { hoa_don: khongRo, ...howToLook(kind, items.filter((x) => khongRo.some((k) => k.RefID === x.RefID))) } : undefined,
      loi_tra_trang_thai: tra, loi_chung: chung || undefined,
      buoc_tiep: done.length && kind !== "bien_lai" ? "Tải bản PDF hoặc XML: MEINVOICE:14 với mã tra cứu. Gửi email cho khách: MEINVOICE:11 sau khi cơ quan thuế chấp nhận." : undefined,
      cach_xu_ly: usb ? "Sửa nguyên nhân, tạo lại XML (MEINVOICE:8) với RefID cũ, ký lại rồi phát hành RIÊNG các hóa đơn lỗi. Chứng thư số trong USB token phải nằm trong tờ khai đăng ký sử dụng hóa đơn điện tử đã được cơ quan thuế chấp nhận." : loi.length ? "Sửa đúng hóa đơn lỗi rồi gửi lại RIÊNG các hóa đơn đó với RefID cũ. Không gửi lại hóa đơn đã phát hành." : undefined,
    };
  }
  if (kind === "tao_nhap") {
    const errs = asList(get(d, "Error")).filter(isObj), okRows = new Map(asList(get(d, "Data")).filter(isObj).map((x) => [ref(x), x]));
    if (!errs.length && !okRows.size && chung) return failAll("Không tạo được hóa đơn nháp nào");
    const by = new Map(errs.map((x) => [ref(x), x])), ok = [], loi = [];
    items.forEach((x, i) => { const k = String(x.RefID).toLowerCase(), e = by.get(k); if (e) loi.push({ thu_tu: i + 1, ...nguoi(x), ...(itemErr(e) || { vi_sao: reason() }) }); else if (okRows.has(k)) ok.push(x); else loi.push({ thu_tu: i + 1, ...nguoi(x), vi_sao: "MISA không nhắc tới hóa đơn này trong trả lời; tra bằng RefID trước khi gửi lại" }); });
    // Doc lai: MISA nhan ca hoa don sai va co the tu doi ky hieu.
    const lech = []; let docLai;
    if (ok.length) {
      try {
        const got = new Map((await drafts(read, ok.map((x) => x.RefID), flagsOf(ok[0]).invoiceWithCode)).map((x) => [ref(x), x]));
        for (const x of ok) { const g = got.get(x.RefID.toLowerCase()); if (!g) lech.push(`${x.RefID}: chưa đọc lại được trên meInvoice`); else { if (get(g, "InvSeries") !== x.InvSeries) lech.push(`${x.RefID}: MISA ghi ký hiệu ${get(g, "InvSeries")} thay vì ${x.InvSeries}`); if (Number(get(g, "TotalAmountOC")) !== x.TotalAmountOC) lech.push(`${x.RefID}: MISA ghi tổng ${vnd(get(g, "TotalAmountOC"))} thay vì ${vnd(x.TotalAmountOC)}`); } }
        docLai = lech.length ? "Có khác biệt sau khi đọc lại" : `Đã đọc lại thấy đủ ${ok.length} hóa đơn nháp, đúng ký hiệu và tổng tiền`;
      } catch (e) { docLai = `Không đọc lại được để đối chiếu (${cut(e.message, 150)})`; }
    }
    return { thanh_cong: ok.length, that_bai: loi.length, tom_tat: `Đã tạo ${ok.length}/${items.length} hóa đơn nháp.${docLai ? ` ${docLai}.` : ""}`, da_tao: ok.length ? ok.map((x) => ({ ...nguoi(x), ky_hieu: x.InvSeries, tong_tien: x.TotalAmountOC })) : undefined, loi: loi.length ? loi : undefined, khac_biet: lech.length ? lech : undefined,
      buoc_tiep: ok.length ? "Xem bản thể hiện: MEINVOICE:27 với RefID. Kế toán phát hành trên app3.meinvoice.vn (mục Hóa đơn hoặc Hóa đơn từ máy tính tiền); sau đó tra số hóa đơn bằng MEINVOICE:28." : undefined };
  }
  if (kind === "xoa_nhap") {
    const bad = chung || (no(get(get(d, "Data"), "Success")) ? { vi_sao: reason("", get(get(d, "Data"), "ErrorMessage") || "MISA không xóa bản ghi nào: RefID không tồn tại hoặc hóa đơn đã phát hành") } : null);
    return bad ? { thanh_cong: 0, that_bai: 1, tom_tat: `KHÔNG xóa được hóa đơn nháp: ${bad.vi_sao}`, loi_chung: bad } : { thanh_cong: 1, that_bai: 0, tom_tat: "Đã xóa hóa đơn nháp." };
  }
  if (kind === "gui_email") {
    const rows = asList(get(d, "Data")).filter(isObj), T = MAIL;
    if (!rows.length && chung) return failAll("Không gửi được email");
    // MISA tra "dang gui"; ket qua that nam o trang thai hoa don vai giay sau.
    const cho = rows.filter((x) => !itemErr(x) && get(x, "SendEmailStatus") !== 3), cuoi = new Map();
    for (let i = 0; i < POLL.lan && cho.length > cuoi.size; i++) {
      await sleep(POLL.ms);
      try {
        const st = await read("MEINVOICE:12", { query: { inputType: 1, invoiceWithCode: body?.IsInvoiceCode, invoiceCalcu: body?.IsInvoiceCalculatingMachine }, body: cho.map((x) => get(x, "TransactionID")) });
        for (const s of asList(get(st?.response, "Data")).filter(isObj)) { const id = String(get(s, "TransactionID")), to = items.find((x) => String(x.TransactionID) === id)?.ReceiverEmail, m = mailTo(s, to).at(-1); if ([2, 3].includes(get(m, "SendEmailStatus"))) cuoi.set(id, get(m, "SendEmailStatus")); }
      } catch { /* tra trang thai chi de bao ket qua som, khong anh huong lenh da gui */ }
    }
    const kq = rows.map((x) => { const e = itemErr(x), s = cuoi.get(String(get(x, "TransactionID"))) ?? get(x, "SendEmailStatus"); return { ma_tra_cuu: get(x, "TransactionID"), trang_thai: T[s] || cut(s, 20), ...(e || {}), _hong: !!e || s === 2 }; }), hong = kq.filter((x) => x._hong).length;
    kq.forEach((x) => delete x._hong);
    const xong = kq.filter((x) => x.trang_thai === MAIL[3]).length;
    return { thanh_cong: kq.length - hong, that_bai: hong, tom_tat: `Đã gửi ${xong}/${items.length} email${hong ? `, ${hong} lỗi` : ""}${kq.length - hong - xong ? `, ${kq.length - hong - xong} đang gửi (tra lại bằng MEINVOICE:12, mục email)` : ""}.`, chi_tiet: kq, loi_chung: chung || undefined };
  }
  if (kind === "trang_thai") {
    if (chung) return { tom_tat: `Không tra được: ${chung.vi_sao}`, loi_chung: chung };
    const rows = asList(get(d, "Data")).filter(isObj);
    if (!rows.length) return { tom_tat: "Không thấy hóa đơn nào. MISA trả rỗng cả khi hỏi sai loại: thử lại với invoiceWithCode (true = có mã, ký hiệu có chữ C ở vị trí 2), invoiceCalcu (true = máy tính tiền, chữ M ở vị trí 5) và inputType (1 = mã tra cứu, 2 = RefID) cho đúng.", da_hoi: query };
    return { hoa_don: rows.map(statusRow) };
  }
  if (kind === "chuyen_giay") {
    const rows = asList(get(d, "Data")).filter(isObj), loi = rows.flatMap((x) => { const e = itemErr(x); return e ? [{ ma_tra_cuu: get(x, "TransactionID"), ...e }] : []; });
    if (!rows.length) return failAll2(chung, "Không chuyển đổi được hóa đơn nào");
    return { thanh_cong: rows.length - loi.length, that_bai: loi.length, tom_tat: `Đã tạo bản chuyển đổi cho ${rows.length - loi.length}/${rows.length} hóa đơn. In tệp PDF, người chuyển đổi ký tên.`, loi: loi.length ? loi : undefined };
  }
  if (["hach_toan", "hach_toan_nhieu", "thanh_toan"].includes(kind)) {
    const bad = chung || (no(get(d, "Data")) ? { vi_sao: reason("", get(d, "Message") || "MISA trả kết quả false") } : null);
    if (bad) return { thanh_cong: 0, tom_tat: `KHÔNG cập nhật được: ${bad.vi_sao}`, loi_chung: bad };
    if (kind === "thanh_toan") { const k = get(d, "Data"); return { thanh_cong: 1, tom_tat: "MISA đã ghi thanh toán.", so_dong_lich_su: get(k, "PaymentNumber"), han_thanh_toan: get(k, "PaymentDueDate") ? cut(get(k, "PaymentDueDate"), 10).slice(0, 10) : undefined }; }
    // Doc lai: tra loi cua MISA chi la true, khong noi hoa don nao da ghi.
    const lech = []; let docLai = 0;
    for (const id of items) {
      try { const x = get((await read("MEINVOICEBOT:7", { path_params: { ...path_params, invoiceid: id } }))?.response, "Data"); if (!isObj(x)) continue; docLai++; if (String(get(x, "AccountingDate") ?? "").slice(0, 10) !== body?.AccountingDate) lech.push(`${id}: ngày hạch toán đang là ${String(get(x, "AccountingDate") ?? "").slice(0, 10) || "trống"}`); } catch { /* khong doc lai duoc: noi ro o duoi */ }
    }
    return { thanh_cong: items.length - lech.length, that_bai: lech.length || undefined, tom_tat: lech.length ? `MISA báo thành công nhưng đọc lại thấy ${lech.length} hóa đơn CHƯA đổi.` : `Đã đặt ngày hạch toán cho ${items.length} hóa đơn${docLai === items.length ? ", đọc lại thấy đúng" : `; mới đọc lại được ${docLai}`}.`, khac_biet: lech.length ? lech : undefined };
  }
  if (kind === "tao_khoa_zip") {
    if (chung) return { tom_tat: `Không tạo được khóa tải: ${chung.vi_sao}`, loi_chung: chung };
    const k = get(d, "Data"), key = typeof k === "string" ? k : get(k, "Key");
    return key ? { khoa_tai: key, tom_tat: `Đã tạo khóa tải cho ${items.length} hóa đơn. MISA cần khoảng 10 giây mỗi hóa đơn để nén tệp.`, buoc_tiep: { sau_giay: Math.min(600, 10 * items.length), cong_cu: "misa_read_endpoint", id: "MEINVOICEBOT:14", path_params: { ...path_params, Key: key } }, luu_y: "Khóa hết hạn lúc 24 giờ cùng ngày và chỉ tải được một lần (đo trên môi trường thử)." } : undefined;
  }
  if (kind === "tai_zip" && http !== 200) return { tom_tat: "Chưa tải được: tệp chưa nén xong, hoặc khóa sai, đã tải rồi hay đã hết hạn. Nếu vừa tạo khóa thì đợi khoảng 10 giây mỗi hóa đơn rồi gọi lại; không được thì tạo khóa mới bằng MEINVOICEBOT:13." };
  return chung ? { tom_tat: `MISA báo lỗi: ${chung.vi_sao}`, loi_chung: chung } : undefined;
}

const failAll2 = (chung, cau) => ({ thanh_cong: 0, tom_tat: `${cau}: ${chung?.vi_sao ?? "MISA không trả dữ liệu"}`, loi_chung: chung || undefined });

// ---- Dang nhap kem trong body ----
// /invoiceweb/templates bat nhap tai khoan, mat khau trong body: may chu tu dien luc gui, khong nhan tu nguoi goi va khong hien ra.
export const wireBody = (kind, body) => (kind === "mau_nhap" ? { TypeInvoice: Number.isInteger(body?.TypeInvoice ?? body?.typeinvoice) ? body.TypeInvoice ?? body.typeinvoice : 0, TaxCode: env("MEINVOICE_TAXCODE"), UserName: env("MEINVOICE_USERNAME"), Password: env("MEINVOICE_PASSWORD") } : body);

// ---- Huong dan ngan kem mo ta API ----
const FLOW = {
  phat_hanh: ["Trình tự: MEINVOICE:5 (ký hiệu mẫu), MEINVOICE:7 (xem trước), MEINVOICE:6 (phát hành). MCP tự kiểm số tiền, ký hiệu, RefID trùng rồi tra trạng thái sau khi phát hành.", NO_UNDO, USB],
  usb: [USB, "Cách thứ hai, cần người biết kỹ thuật: MEINVOICE:8 (InvoiceData, SignType = 1) tạo XML; ký XML trên máy có USB token; MEINVOICE:10 (PublishInvoiceData, SignType = 1) phát hành XML đã ký. Hai bước dùng chung một đường dẫn, phân biệt bằng nội dung."],
  tao_nhap: ["Body là mảng hóa đơn, tối đa 30. Lấy ký hiệu và mã mẫu ở MEINVOICE:23. Hóa đơn nháp chưa có giá trị; kế toán phát hành trên app3.meinvoice.vn."],
  tao_khoa_zip: ["Tải hóa đơn đầu vào: MEINVOICEBOT:6 lấy Id, MEINVOICEBOT:13 tạo khóa, đợi khoảng 10 giây mỗi hóa đơn, MEINVOICEBOT:14 tải tệp zip."],
  mau_nhap: ["Chỉ cần TypeInvoice = 0. MCP tự điền tài khoản; không nhập mật khẩu."],
};
FLOW.tai_zip = FLOW.tao_khoa_zip;
export const invoiceHelp = (ep) => (ep.id === "MEINVOICE:9" ? FLOW.usb : FLOW[invoiceKind(ep.product, String(ep.method).toUpperCase(), ep.path)]);
