// Kiem noi dung hoa don, bien lai TRUOC khi gui meInvoice. Quy tac lay tu tai lieu API cua MISA (bang mo ta InvoiceData, cong thuc tinh);
// cho tai lieu ghi ro thi la loi (chan), cho khong ro hoac nghiep vu dac thu thi chi canh bao.
// Ly do phai kiem o day (do tren moi truong thu 31/12/2026): /invoiceweb/insert nhan ca hoa don sai tong tien, sai ky hieu
// (lang le doi sang ky hieu cua mau) va van tra Success = true.

import crypto from "node:crypto";

export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const blank = (v) => v === undefined || v === null || v === "";
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g;
export const tidy = (v, n = 80) => { const t = String(v ?? "").replace(INVISIBLE, " ").replace(/ {2,}/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
export const vnd = (n) => (typeof n === "number" ? n.toLocaleString("vi-VN", { maximumFractionDigits: 6 }) : tidy(n, 30));
export const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const MAX_BATCH = 30, MAX_LINES = 400;

// ---- Ten truong ----
// MISA (.NET) doc khoa khong phan biet hoa thuong: dua ve dung mot cach viet de lop kiem va MISA hieu nhu nhau.
const NAMES = `SignType InvoiceData PublishInvoiceData RefID TransactionID InvSeries InvDate InvTemplateNo CurrencyCode ExchangeRate PaymentMethodName PaymentMethod IsInvoiceSummary IsSendEmail ReceiverName ReceiverEmail
 BuyerCode BuyerLegalName BuyerTaxCode BuyerAddress BuyerFullName BuyerPhoneNumber BuyerEmail BuyerIDNumber BuyerPassport BuyerBudgetCode BuyerDisplayName
 AccountObjectTaxCode AccountObjectName AccountObjectAddress ContactName CitizenIDNumber PassportNumber RelatedUnitCode InvoiceTemplateID CreatedDate ModifiedDate DiscountRate EInvoiceStatus IsTradeDiscountInvoice ListNo ListDate ChangeReason
 TotalSaleAmountOC TotalSaleAmount TotalDiscountAmountOC TotalDiscountAmount TotalAmountWithoutVATOC TotalAmountWithoutVAT TotalVATAmountOC TotalVATAmount TotalAmountOC TotalAmount TotalAmountInWords TotalAmountWithVAT
 ServiceAmountOC ServiceAmount ExciseTaxAmountOC ExciseTaxAmount
 ReferenceType OrgInvoiceType OrgInvTemplateNo OrgInvSeries OrgInvNo OrgInvDate AdjustReplaceReasonCode OriginalInvoiceDetail TaxRateInfo OptionUserDefined FeeInfo InvoiceDetails IsInvoiceCalculatingMachine
 ItemType InventoryItemType SortOrder SortOrderView LineNumber ItemName Description UnitName Quantity UnitPrice AmountOC Amount DiscountAmountOC DiscountAmount AmountWithoutVATOC AmountWithoutVAT VATRateName VATRate VATAmountOC VATAmount
 MainCurrency QuantityDecimalDigits UnitPriceOCDecimalDigits UnitPriceDecimalDigits AmountOCDecimalDigits AmountDecimalDigits CoefficientDecimalDigits ExchangRateDecimalDigits
 SendEmailDatas CCEmail ReplyEmail IsInvoiceCode TypeInvoice ReceiptCode ReceiptName
 InvoiceId InvoiceIds Accountant PaymentPair AccountingDate RefNo PaymentDate TotalAmountPayment TotalAmountNotPayment AmountPayment FileType LstInvID IsInbot`.split(/\s+/);
const CANON = new Map(NAMES.map((n) => [n.toLowerCase(), n]));
export function canonKeys(v, depth = 0) {
  if (depth > 20) throw new Error("Nội dung lồng quá sâu.");
  if (Array.isArray(v)) return v.map((x) => canonKeys(x, depth + 1));
  if (!isObj(v)) return v;
  const out = {}, seen = new Set();
  for (const [k, x] of Object.entries(v)) {
    const lk = k.normalize("NFKC").trim().toLowerCase();
    if (seen.has(lk)) throw new Error(`Nội dung có hai trường trùng tên khi bỏ phân biệt hoa thường: "${tidy(k, 40)}".`);
    seen.add(lk);
    out[CANON.get(lk) || k] = canonKeys(x, depth + 1);
  }
  return out;
}

// ---- So ----
const num = (v) => typeof v === "number" && Number.isFinite(v);
const round = (n, d) => { const r = Number(`${Math.round(Number(`${Math.abs(n)}e${d}`))}e-${d}`); return Number.isFinite(r) ? (n < 0 ? -r : r) : n; };
function decimals(n) {
  const [m, e = "0"] = String(n).toLowerCase().split("e");
  return Math.max(0, (m.split(".")[1]?.length || 0) - Number(e));
}
const close = (a, b, tol) => Math.abs(a - b) <= tol + 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

// ---- Ngay ----
const realDate = (s) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
export const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && realDate(s);
const isDayTime = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(s) && realDate(s.slice(0, 10));
export const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // gio Viet Nam

const EMAIL = /^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]+$/;
export const emails = (v) => String(v ?? "").split(";").map((x) => x.trim()).filter(Boolean);
export const badEmail = (v) => emails(v).find((x) => !EMAIL.test(x));

// ---- Ky hieu hoa don: 1C26TYY ----
// Ky tu 1 = loai (1 GTGT, 2 ban hang, 5 ve, 6 phieu xuat kho), ky tu 2 = co ma (C) hay khong ma (K), 3 va 4 = nam, ky tu 5 = M la may tinh tien.
export function series(s) {
  const m = /^(\d)([CK])(\d{2})([A-Z])([A-Z0-9]{2})$/.exec(String(s ?? ""));
  return m && { loai: m[1], coMa: m[2] === "C", nam: `20${m[3]}`, may: m[4] === "M" };
}

// ---- Hoa don ----
// Hai API dat ten truong khac nhau cho cung mot thu. PHAT_HANH: /invoice/publishing, publishing/token, unpublishview. NHAP: /invoiceweb/insert, preview.
export const PHAT_HANH = {
  lines: "OriginalInvoiceDetail", type: "ItemType", types: [1, 2, 3, 4, 5], hang: [1, 5], ck: 3, ghiChu: 4, dacThu: 5, name: "ItemName", pay: "PaymentMethodName", withoutVat: true, order: ["LineNumber", "SortOrder"],
  buyer: { tax: "BuyerTaxCode", name: "BuyerLegalName", addr: "BuyerAddress", person: "BuyerFullName", id: "BuyerIDNumber", passport: "BuyerPassport", budget: "BuyerBudgetCode" },
};
export const NHAP = {
  lines: "InvoiceDetails", type: "InventoryItemType", types: [0, 2, 3, 4, 6], hang: [0, 6], ck: 4, ghiChu: 3, dacThu: 6, name: "Description", pay: "PaymentMethod", withoutVat: false, order: ["SortOrder", "SortOrderView"],
  buyer: { tax: "AccountObjectTaxCode", name: "AccountObjectName", addr: "AccountObjectAddress", person: "ContactName", id: "CitizenIDNumber", passport: "PassportNumber", budget: "RelatedUnitCode" },
};
const RATE = /^(KCT|KKKNT|KTPVDC|KTGTT|0%|5%|8%|10%|KHAC:\d{1,3}(\.\d+)?%)$/;
const percentOf = (r) => { const m = /^(?:KHAC:)?([\d.]+)%$/.exec(r); return m ? Number(m[1]) : 0; };
const RATE_CODES = [-1, -3, -4, -5, 0, 5, 8, 10];
// Truong cua nghiep vu dac thu (khach san, tieu thu dac biet, tien cong, giam thue): cong thuc chung khong du, sai lech chi canh bao.
const SPECIAL = /^(Service(Amount|FeeRate)|ExciseTax|Wage|TaxReduction|Environmment)/i;
const hasSpecial = (o) => Object.entries(o).some(([k, v]) => SPECIAL.test(k) && ![0, "0", null, undefined, "", false].includes(v));
export const buyerOf = (inv) => inv.BuyerLegalName || inv.AccountObjectName || inv.BuyerFullName || inv.ContactName || inv.BuyerDisplayName || "";

// Kiem va dien cac truong suy ra duoc bang dung cong thuc trong tai lieu (tien quy doi, chiet khau 0, bang tong hop thue suat).
// Tra ve { inv, loi, canhBao, daDien }. Khong doi hoa don dau vao.
export function checkInvoice(input, P) {
  const inv = structuredClone(input), loi = [], canhBao = [], daDien = new Set();
  const err = (s) => loi.push(s), warn = (s) => canhBao.push(s);
  const fill = (o, k, v, ten = k) => { if (blank(o[k])) { o[k] = v; daDien.add(ten); } };
  const nhap = P === NHAP;
  const done = () => ({ inv, loi, canhBao, daDien: [...daDien] });

  // Dinh danh, ky hieu, ngay
  if (blank(inv.RefID)) err(`thiếu RefID (mã chống trùng: MISA từ chối hóa đơn thứ hai cùng mã). Dùng một mã cố định cho mỗi đơn hàng, ví dụ GUID mới này: ${crypto.randomUUID()}`);
  else if (typeof inv.RefID !== "string") err("RefID phải là chuỗi");
  else if (nhap && !GUID.test(inv.RefID)) err(`RefID "${tidy(inv.RefID, 40)}" phải là GUID (MISA trả lỗi Invalid_RefID)`);
  const s = series(inv.InvSeries);
  if (blank(inv.InvSeries)) err("thiếu InvSeries (ký hiệu hóa đơn, lấy từ danh sách mẫu)");
  else if (!s) err(`InvSeries "${tidy(inv.InvSeries, 20)}" không đúng dạng ký hiệu, ví dụ 1C26TYY`);
  const okDate = nhap ? isDayTime(inv.InvDate) : isDay(inv.InvDate);
  if (!okDate) err(`InvDate (ngày hóa đơn) ${blank(inv.InvDate) ? "bị thiếu" : `"${tidy(inv.InvDate, 40)}" không hợp lệ`}: cần dạng ${nhap ? "yyyy-MM-dd hoặc yyyy-MM-ddTHH:mm:ss+07:00" : "yyyy-MM-dd"}`);
  else {
    const d = inv.InvDate.slice(0, 10);
    if (s && d.slice(0, 4) !== s.nam) warn(`ngày hóa đơn ${d} khác năm của ký hiệu ${inv.InvSeries}; MISA tự đổi ký hiệu theo năm của InvDate`);
    if (!nhap && d !== today()) warn(`ngày hóa đơn ${d} không phải hôm nay (${today()})`);
  }
  if (typeof inv[P.pay] !== "string" || !inv[P.pay].trim()) err(`thiếu ${P.pay} (hình thức thanh toán, ví dụ TM/CK)`);
  for (const k of ["IsSendEmail", "IsInvoiceSummary", "IsTradeDiscountInvoice"]) if (!blank(inv[k]) && typeof inv[k] !== "boolean") err(`${k} phải là true hoặc false`);
  if (!nhap) fill(inv, "IsInvoiceSummary", false);

  // Tien te
  fill(inv, "CurrencyCode", "VND");
  const ngoaiTe = String(inv.CurrencyCode).toUpperCase() !== "VND";
  if (blank(inv.ExchangeRate) && ngoaiTe) err(`tiền tệ ${tidy(inv.CurrencyCode, 10)} cần ExchangeRate (tỷ giá)`);
  else fill(inv, "ExchangeRate", 1);
  const rate = inv.ExchangeRate;
  if (!blank(rate) && !(num(rate) && rate > 0)) err("ExchangeRate phải là số lớn hơn 0");
  if (!ngoaiTe && num(rate) && rate !== 1) err(`tiền tệ VND nhưng ExchangeRate = ${rate} (phải là 1)`);

  // Nguoi mua
  const B = P.buyer;
  if (!blank(inv[B.tax])) for (const [k, t] of [[B.name, "tên đơn vị"], [B.addr, "địa chỉ"]]) if (blank(inv[k])) (nhap ? warn : err)(`có mã số thuế người mua thì phải có ${k} (${t})`);
  if (!blank(inv[B.id]) && !/^\d{12}$/.test(String(inv[B.id]))) err(`${B.id} (số định danh cá nhân) phải gồm 12 chữ số`);
  if (!blank(inv[B.passport]) && String(inv[B.passport]).length > 20) err(`${B.passport} (hộ chiếu) tối đa 20 ký tự`);
  if (!blank(inv[B.budget])) {
    if (String(inv[B.budget]).length !== 7) err(`${B.budget} (mã đơn vị có quan hệ ngân sách) phải gồm 7 ký tự`);
    if (blank(inv[B.name]) || blank(inv[B.addr])) err(`có ${B.budget} thì phải có ${B.name} và ${B.addr}`);
  }
  if (!buyerOf(inv)) warn("chưa có tên người mua (đơn vị hoặc cá nhân)");
  if (!nhap && emails(inv.BuyerEmail).length > 1) err("BuyerEmail chỉ được một địa chỉ");
  for (const k of ["BuyerEmail", "ReceiverEmail"]) { const b = badEmail(inv[k]); if (b) err(`${k} có địa chỉ không hợp lệ: ${tidy(b, 60)}`); }
  if (nhap && emails(inv.ReceiverEmail).length > 1) err("ReceiverEmail của hóa đơn nháp chỉ được một địa chỉ: nhiều địa chỉ thì cơ quan thuế từ chối cấp mã");
  if (String(inv.ReceiverEmail ?? "").length > (nhap ? 50 : 255)) err(`ReceiverEmail dài quá ${nhap ? 50 : 255} ký tự`);
  if (inv.IsSendEmail === true && !emails(inv.ReceiverEmail).length) warn("IsSendEmail = true nhưng không có ReceiverEmail");

  // Thay the, dieu chinh
  const need = (ks, vi) => { const m = ks.filter((k) => blank(inv[k])); if (m.length) err(`${vi} thiếu ${m.join(", ")}`); };
  if (nhap) {
    if (!blank(inv.EInvoiceStatus) && ![1, 3, 4].includes(inv.EInvoiceStatus)) err("EInvoiceStatus chỉ nhận 1 (gốc), 3 (thay thế), 4 (điều chỉnh)");
    if (inv.IsTradeDiscountInvoice === true) { if (inv.EInvoiceStatus !== 4) err("hóa đơn chiết khấu thương mại cần EInvoiceStatus = 4"); need(["ListNo", "ListDate", "ChangeReason"], "hóa đơn chiết khấu thương mại"); }
    else if ([3, 4].includes(inv.EInvoiceStatus)) need(["OrgInvNo", "OrgInvTemplateNo", "OrgInvSeries", "OrgInvDate"], "hóa đơn thay thế, điều chỉnh");
  } else if (!blank(inv.ReferenceType) && inv.ReferenceType !== 0) {
    if (![1, 2].includes(inv.ReferenceType)) err("ReferenceType chỉ nhận 1 (thay thế), 2 (điều chỉnh)");
    need(["OrgInvoiceType", "OrgInvTemplateNo", "OrgInvSeries", "OrgInvNo", "OrgInvDate", "AdjustReplaceReasonCode"], "hóa đơn thay thế, điều chỉnh");
    if (!blank(inv.AdjustReplaceReasonCode) && !(Number.isInteger(inv.AdjustReplaceReasonCode) && inv.AdjustReplaceReasonCode >= 1 && inv.AdjustReplaceReasonCode <= 14)) err("AdjustReplaceReasonCode phải từ 1 đến 14 (danh mục lý do trong tài liệu MISA)");
  }

  // Dong hang
  const lines = inv[P.lines];
  if (!Array.isArray(lines) || !lines.length) { err(`thiếu ${P.lines} (danh sách hàng hóa, dịch vụ)`); return done(); }
  if (!nhap && lines.length > MAX_LINES) err(`có ${lines.length} dòng hàng, MISA nhận tối đa ${MAX_LINES} dòng mỗi hóa đơn`);
  const opt = isObj(inv.OptionUserDefined) ? inv.OptionUserDefined : {};
  const digits = (k) => { const n = Number(opt[k]); return blank(opt[k]) || !Number.isInteger(n) || n < 0 ? 0 : n; };
  const dOC = nhap ? (ngoaiTe ? 2 : 0) : digits("AmountOCDecimalDigits"), dQD = nhap ? 0 : digits("AmountDecimalDigits");
  const unit = 10 ** -dOC;
  const gtgt = !s || s.loai === "1"; // khong ro loai thi kiem nhu hoa don GTGT
  const tooFine = new Map();
  const fine = (v, k) => { if (!nhap && num(v) && decimals(v) > digits(k)) tooFine.set(k, Math.max(tooFine.get(k) || 0, decimals(v))); };
  const quyDoi = (o, a, b) => { if (num(o[a]) && num(rate)) { fill(o, b, round(o[a] * rate, dQD), "tiền quy đổi"); if (num(o[b]) && !close(o[b], o[a] * rate, Math.max(1, 10 ** -dQD))) err(`${b} = ${vnd(o[b])} khác ${a} nhân tỷ giá (${vnd(o[a] * rate)})`); } };
  const soft = lines.some((l) => isObj(l) && (l[P.type] === P.dacThu || hasSpecial(l))) || hasSpecial(inv) || (Array.isArray(inv.FeeInfo) && inv.FeeInfo.length > 0);
  const bad = soft ? warn : err;
  if (soft) warn("hóa đơn có trường nghiệp vụ đặc thù (phí dịch vụ, tiêu thụ đặc biệt, tiền công, giảm thuế, vận tải, xe...): công thức chung không đủ nên sai lệch tiền chỉ cảnh báo, cần kiểm bằng bản xem trước");
  const sum = { sale: 0, saleCK: 0, disc: 0, wo: 0, vat: 0 }, byRate = new Map();
  let ok = true, tt = 0, coCK = false;
  lines.forEach((l, i) => {
    const at = `dòng ${i + 1}`;
    if (!isObj(l)) { ok = false; return err(`${at} phải là đối tượng JSON`); }
    const t = l[P.type];
    if (!P.types.includes(t)) { ok = false; return err(`${at}: ${P.type} ${blank(t) ? "bị thiếu" : `= ${tidy(t, 10)} không hợp lệ`} (nhận ${P.types.join(", ")})`); }
    if (typeof l[P.name] !== "string" || !l[P.name].trim()) err(`${at} thiếu ${P.name} (tên hàng hóa, dịch vụ)`);
    fill(l, P.order[0], i + 1, "số thứ tự dòng");
    const ck = t === P.ck;
    if (t !== P.ghiChu && !ck) fill(l, P.order[1], ++tt, "số thứ tự dòng");
    if (t === P.ghiChu) return;
    const nums = ["Quantity", "UnitPrice", "AmountOC", "Amount", "DiscountRate", "DiscountAmountOC", "DiscountAmount", "AmountWithoutVATOC", "AmountWithoutVAT", "VATAmountOC", "VATAmount"];
    const notNum = nums.filter((k) => !blank(l[k]) && !num(l[k]));
    if (notNum.length) { ok = false; return err(`${at}: ${notNum.join(", ")} phải là số (không để trong dấu nháy)`); }
    const miss = (ck ? ["AmountOC"] : ["Quantity", "UnitPrice", "AmountOC"]).filter((k) => blank(l[k]));
    if (miss.length) { ok = false; return err(`${at} thiếu ${miss.join(", ")}`); }
    if (!ck && blank(l.UnitName)) warn(`${at} không có đơn vị tính (UnitName)`);
    fill(l, "DiscountRate", 0, "chiết khấu 0"); fill(l, "DiscountAmountOC", 0, "chiết khấu 0");
    if (l.DiscountRate && !l.DiscountAmountOC) { ok = false; return err(`${at}: DiscountRate = ${l.DiscountRate} nhưng DiscountAmountOC = 0`); }
    if (P.withoutVat) fill(l, "AmountWithoutVATOC", round(l.AmountOC - l.DiscountAmountOC, dOC), "thành tiền sau chiết khấu");
    fine(l.Quantity, "QuantityDecimalDigits"); fine(l.UnitPrice, "UnitPriceOCDecimalDigits");
    for (const k of ["AmountOC", "DiscountAmountOC", "AmountWithoutVATOC", "VATAmountOC"]) fine(l[k], "AmountOCDecimalDigits");
    // Thanh tien = so luong x don gia. Don gia da lam tron thi duoc lech toi da nua don vi cuoi cua don gia nhan so luong.
    if (!blank(l.Quantity) && !blank(l.UnitPrice)) {
      const p = 10 ** -decimals(l.UnitPrice), want = l.Quantity * l.UnitPrice;
      if (!close(l.AmountOC, want, Math.max(unit, Math.abs(l.Quantity) * p * 0.5 + unit / 2))) bad(`${at}: AmountOC = ${vnd(l.AmountOC)} khác số lượng nhân đơn giá (${vnd(want)})`);
    }
    if (l.DiscountRate && !close(l.DiscountAmountOC, (l.AmountOC * l.DiscountRate) / 100, Math.max(unit, Math.abs(l.AmountOC) * 10 ** -decimals(l.DiscountRate) / 200))) bad(`${at}: DiscountAmountOC = ${vnd(l.DiscountAmountOC)} khác AmountOC nhân ${l.DiscountRate}% (${vnd((l.AmountOC * l.DiscountRate) / 100)})`);
    const net = l.AmountOC - l.DiscountAmountOC;
    if (P.withoutVat && !close(l.AmountWithoutVATOC, net, unit / 2)) bad(`${at}: AmountWithoutVATOC = ${vnd(l.AmountWithoutVATOC)} khác AmountOC trừ chiết khấu (${vnd(net)})`);
    // Thue
    let pct = null, name = null;
    if (nhap) {
      if (!blank(l.VATRate)) { if (RATE_CODES.includes(l.VATRate)) pct = Math.max(0, l.VATRate); else err(`${at}: VATRate = ${tidy(l.VATRate, 20)} không hợp lệ (nhận ${RATE_CODES.join(", ")}; thuế suất khác thì để null và ghi VATAmountOC)`); }
    } else if (!blank(l.VATRateName)) {
      if (RATE.test(l.VATRateName)) { name = l.VATRateName; pct = percentOf(name); } else err(`${at}: VATRateName = "${tidy(l.VATRateName, 20)}" không hợp lệ (nhận KCT, KKKNT, KTPVDC, KTGTT, 0%, 5%, 8%, 10%, KHAC:x%)`);
    } else if (gtgt) err(`${at} thiếu VATRateName (thuế suất, ví dụ "8%")`);
    if (blank(l.VATAmountOC)) {
      if (gtgt && (pct || (nhap && pct === null))) { ok = false; return err(`${at} thiếu VATAmountOC (tiền thuế)`); }
      l.VATAmountOC = 0; daDien.add("tiền thuế 0");
    }
    if (pct !== null && !close(l.VATAmountOC, (net * pct) / 100, unit)) bad(`${at}: VATAmountOC = ${vnd(l.VATAmountOC)} khác tiền trước thuế nhân ${pct}% (${vnd((net * pct) / 100)})`);
    for (const [a, b] of [["AmountOC", "Amount"], ["DiscountAmountOC", "DiscountAmount"], ["AmountWithoutVATOC", "AmountWithoutVAT"], ["VATAmountOC", "VATAmount"]]) quyDoi(l, a, b);
    // Cong don: hang hoa cong vao, dong chiet khau thuong mai tru ra, khuyen mai khong tinh.
    const sign = P.hang.includes(t) ? 1 : ck ? -1 : 0;
    if (ck) { coCK = true; sum.saleCK += l.AmountOC; } else if (sign) { sum.sale += l.AmountOC; sum.disc += l.DiscountAmountOC; }
    sum.wo += sign * net; sum.vat += sign * l.VATAmountOC;
    if (sign && name) { const g = byRate.get(name) || { VATRateName: name, AmountWithoutVATOC: 0, VATAmountOC: 0 }; g.AmountWithoutVATOC += sign * net; g.VATAmountOC += sign * l.VATAmountOC; byRate.set(name, g); }
  });
  if (!ok) return done(); // dong hang chua doc duoc thi tong khong co nghia

  // Tong tien
  fill(inv, "TotalDiscountAmountOC", round(nhap ? sum.disc : sum.disc + sum.saleCK, dOC), "tổng chiết khấu");
  if (!gtgt) fill(inv, "TotalVATAmountOC", 0, "tiền thuế 0");
  const totals = ["TotalSaleAmountOC", "TotalVATAmountOC", "TotalAmountOC", ...(P.withoutVat ? ["TotalAmountWithoutVATOC"] : [])];
  const missT = totals.filter((k) => blank(inv[k]));
  if (missT.length) err(`thiếu ${missT.join(", ")}`);
  const badT = [...totals, "TotalDiscountAmountOC", ...["TotalSaleAmount", "TotalVATAmount", "TotalAmount", "TotalDiscountAmount", "TotalAmountWithoutVAT"]].filter((k) => !blank(inv[k]) && !num(inv[k]));
  if (badT.length) err(`${badT.join(", ")} phải là số (không để trong dấu nháy)`);
  if (missT.length || badT.length) return done();
  for (const k of [...totals, "TotalDiscountAmountOC"]) fine(inv[k], "AmountOCDecimalDigits");
  const total = (k, want, vi, hard = true) => {
    if (close(inv[k], want, unit / 2)) return;
    const say = `${k} = ${vnd(inv[k])} khác ${vi} (${vnd(round(want, 6))})`;
    if (close(inv[k], want, unit * lines.length) || !hard) warn(`${say}${hard ? ": lệch trong mức làm tròn" : ""}`); else bad(say);
  };
  // Co dong chiet khau thuong mai: tai lieu mo ta TotalSaleAmountOC "chua chiet khau" nhung cong thuc lai tru chiet khau, nen chi canh bao.
  total("TotalSaleAmountOC", sum.sale - sum.saleCK, "tổng AmountOC các dòng hàng", !coCK);
  total("TotalDiscountAmountOC", nhap ? sum.disc : sum.disc + sum.saleCK, "tổng chiết khấu các dòng", !coCK);
  total("TotalVATAmountOC", sum.vat, "tổng VATAmountOC các dòng hàng");
  if (P.withoutVat) total("TotalAmountWithoutVATOC", sum.wo, "tổng AmountWithoutVATOC các dòng hàng");
  const pay = P.withoutVat ? inv.TotalAmountWithoutVATOC + inv.TotalVATAmountOC : inv.TotalSaleAmountOC - inv.TotalDiscountAmountOC + inv.TotalVATAmountOC + (num(inv.ServiceAmountOC) ? inv.ServiceAmountOC : 0) + (num(inv.ExciseTaxAmountOC) ? inv.ExciseTaxAmountOC : 0);
  if (!close(inv.TotalAmountOC, pay, unit / 2)) bad(`TotalAmountOC = ${vnd(inv.TotalAmountOC)} khác tiền trước thuế cộng thuế (${vnd(round(pay, 6))})`);
  for (const k of ["Sale", "Discount", "VAT", "", ...(P.withoutVat ? ["WithoutVAT"] : [])]) { const [a, b] = k === "WithoutVAT" ? ["TotalAmountWithoutVATOC", "TotalAmountWithoutVAT"] : [`Total${k}AmountOC`, `Total${k}Amount`]; quyDoi(inv, a, b); }

  if (nhap) { fill(inv, "DiscountRate", 0, "chiết khấu 0"); return done(); }
  // Bang tong hop thue suat
  if (gtgt && byRate.size) {
    const want = [...byRate.values()].map((g) => ({ ...g, AmountWithoutVATOC: round(g.AmountWithoutVATOC, dOC), VATAmountOC: round(g.VATAmountOC, dOC) }));
    if (blank(inv.TaxRateInfo) || (Array.isArray(inv.TaxRateInfo) && !inv.TaxRateInfo.length)) { inv.TaxRateInfo = want; daDien.add("bảng tổng hợp thuế suất (TaxRateInfo)"); }
    else if (!Array.isArray(inv.TaxRateInfo) || !inv.TaxRateInfo.every(isObj)) err("TaxRateInfo phải là danh sách");
    else {
      const got = inv.TaxRateInfo.map((g) => g.VATRateName);
      if (new Set(got).size !== got.length) bad("TaxRateInfo có thuế suất bị lặp");
      for (const w of want) {
        const g = inv.TaxRateInfo.find((x) => x.VATRateName === w.VATRateName);
        if (!g) bad(`TaxRateInfo thiếu thuế suất ${w.VATRateName}`);
        else for (const k of ["AmountWithoutVATOC", "VATAmountOC"]) if (!num(g[k]) || !close(g[k], w[k], unit * lines.length)) bad(`TaxRateInfo ${w.VATRateName}: ${k} = ${vnd(g[k])} khác tổng các dòng hàng (${vnd(w[k])})`);
      }
      for (const n of got) if (!byRate.has(n)) bad(`TaxRateInfo có thuế suất ${tidy(n, 20)} mà không dòng hàng nào dùng`);
    }
  }
  if (tooFine.size) err(`có số lẻ thập phân nhiều hơn mức khai báo; thêm OptionUserDefined với ${[...tooFine].map(([k, n]) => `${k}: "${n}"`).join(", ")} hoặc làm tròn số`);
  return done();
}

// ---- Bien lai ----
// Tai lieu bien lai khong danh dau truong bat buoc va vi du dung ten truong khac bang mo ta, nen chi chan cho chac chan sai.
export function checkReceipt(input) {
  const inv = structuredClone(input), loi = [], canhBao = ["tài liệu biên lai của MISA không ghi trường nào bắt buộc; cần đối chiếu bản xem trước với mẫu biên lai"];
  if (blank(inv.RefID)) loi.push(`thiếu RefID (mã chống trùng), ví dụ GUID mới này: ${crypto.randomUUID()}`);
  else if (!GUID.test(String(inv.RefID))) loi.push("RefID phải là GUID");
  if (blank(inv.InvSeries)) loi.push("thiếu InvSeries (ký hiệu biên lai)");
  if (!isDay(inv.InvDate)) loi.push("InvDate phải có dạng yyyy-MM-dd");
  for (const k of ["ReceiptCode", "ReceiptName"]) if (blank(inv[k])) canhBao.push(`chưa có ${k}`);
  const lines = inv.OriginalInvoiceDetail;
  if (!Array.isArray(lines) || !lines.length || !lines.every(isObj)) { loi.push("thiếu OriginalInvoiceDetail (danh sách khoản thu)"); return { inv, loi, canhBao, daDien: [] }; }
  let sum = 0;
  lines.forEach((l, i) => {
    const a = l.AmountOC ?? l.Amount;
    if (blank(l.ItemName)) loi.push(`dòng ${i + 1} thiếu ItemName`);
    if (![l.Quantity, l.UnitPrice, a].every(num)) return loi.push(`dòng ${i + 1}: Quantity, UnitPrice và Amount (hoặc AmountOC) phải là số`);
    if (!close(a, l.Quantity * l.UnitPrice, 1)) loi.push(`dòng ${i + 1}: thành tiền ${vnd(a)} khác số lượng nhân đơn giá (${vnd(l.Quantity * l.UnitPrice)})`);
    sum += a - (num(l.DiscountAmountOC) ? l.DiscountAmountOC : 0);
  });
  const pre = inv.TotalAmountWithoutVATOC ?? inv.TotalAmountWithoutVAT, all = inv.TotalAmountOC ?? inv.TotalAmountWithVAT ?? inv.TotalAmount, vat = inv.TotalVATAmountOC ?? inv.TotalVATAmount ?? 0;
  if (!num(all)) loi.push("thiếu tổng tiền (TotalAmountOC hoặc TotalAmountWithVAT)");
  if (num(pre) && !close(pre, sum, lines.length)) loi.push(`tổng trước thuế ${vnd(pre)} khác tổng các dòng (${vnd(sum)})`);
  if (num(all) && num(vat) && !close(all, (num(pre) ? pre : sum) + vat, lines.length)) loi.push(`tổng thanh toán ${vnd(all)} khác tổng các dòng cộng thuế (${vnd((num(pre) ? pre : sum) + vat)})`);
  const b = badEmail(inv.ReceiverEmail) || badEmail(inv.BuyerEmail);
  if (b) loi.push(`địa chỉ email không hợp lệ: ${tidy(b, 60)}`);
  return { inv, loi, canhBao, daDien: [] };
}
