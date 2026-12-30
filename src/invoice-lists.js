// Danh sach hoa don: mot dong cua MISA dai toi 20 KB, ket qua lenh toi da khoang 90 KB, nen de nguyen thi chi hien duoc bon hoa don roi bi cat ngang.
// Rut gon tung dong va xep vua khung, kem so de doc trang sau. Chi tiet du thi goi API xem mot hoa don.
// Ma ket qua kiem tra hoa don (bang InvoiceInfoStatusFlags trong tai lieu MISA).
const STATUS = { 1: "đang chờ kiểm tra", 2: "hợp lệ", 8: "nháp", 16: "KHÔNG hợp lệ", 24: "chưa kiểm tra xong", 29: "không rủi ro", 30: "RỦI RO", 31: "không kiểm tra" };
const invoiceStatusText = (x) => ({ kiem_tra: STATUS[x?.Status] });

const FIT = 70000;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
export const dropEmpty = (v) => (Array.isArray(v) ? v.map(dropEmpty) : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => !empty(x)).map(([k, x]) => [k, dropEmpty(x)])) : v);

const BOT_FIELDS = ["Id", "InvoiceName", "TemplateNo", "Series", "InvoiceNo", "InvoiceDate", "SellerTaxCode", "SellerName", "BuyerTaxCode", "BuyerName", "PaymentMethod", "CcyCode", "ExchangeRate",
  "TotalAmountWithoutVat", "TotalVATAmount", "TotalDiscountAmount", "TotalAmount", "TotalAmountCC", "MCCQT", "Status", "InfoChangeInvoice", "SellerRiskStatus", "AccountingDate", "Accountant", "RefNo",
  "AmountPayment", "TotalAmountPayment", "TotalAmountNotPayment", "PaymentDueDate", "IsHasXml", "IsHasPdf", "IsDeleted", "ModifiedDate"];
const ORG_FIELDS = ["Id", "TaxCode", "Name", "Type", "ParentId", "InvoiceCount"];
const SUP_FIELDS = ["Id", "SupplierCode", "TaxCode", "Name", "Address", "TotalInvoice", "TotalOutInvoice", "ActiveStatus", "ActiveStatusText", "NameContact", "Email", "PhoneNumber", "NumberAccount", "NameBank", "PaymentDueDateNumber", "RegulatoryDocument"];
const pick = (fields) => (x) => (isObj(x) ? Object.fromEntries(fields.filter((k) => !empty(x[k]) && x[k] !== false).map((k) => [k, x[k]])) : x);
const flat = (l) => l.flatMap((o) => [o, ...flat(Array.isArray(o?.Childrens) ? o.Childrens : [])]);

const q = (o, k, d) => { const v = Object.entries(o || {}).find(([x]) => x.toLowerCase() === k)?.[1]; const n = Number(v); return Number.isInteger(n) && n >= 0 && v !== "" && v !== null ? n : d; };
const LISTS = [
  { ids: ["MEINVOICEBOT:6"], row: pick(BOT_FIELDS), more: invoiceStatusText, skip: (c) => q(c.query, "skip", 0), key: "Skip", at: "query", chiTiet: "MEINVOICEBOT:7 (path_params InvoiceId = Id)" },
  { ids: ["MEINVOICEBOT:8"], row: pick(BOT_FIELDS), more: invoiceStatusText, skip: (c) => q(c.query, "skip", 0), key: "skip", at: "query", chiTiet: "MEINVOICEBOT:9 (path_params invoiceID = Id)" },
  { ids: ["MEINVOICEBOT:5"], row: pick(SUP_FIELDS), skip: (c) => q(c.query, "skip", 0), key: "skip", at: "query" },
  { ids: ["MEINVOICEBOT:4"], row: pick(ORG_FIELDS), all: flat },
  { ids: ["MEINVOICE:16"], row: dropEmpty, skip: (c) => q(c.body, "skip", 0), key: "Skip", at: "body" },
  { ids: ["MEINVOICE:28"], row: dropEmpty },
  { ids: ["MEINVOICE:29", "MEINVOICE:30"], row: dropEmpty, skip: (c) => q(c.body, "start", 0), key: "Start", at: "body" },
  { ids: ["MEINVOICE:5", "MEINVOICE:23", "MEINVOICE:24"], row: dropEmpty },
];
export const listFor = (id) => LISTS.find((l) => l.ids.includes(id));

// d = tra loi da mo JSON. Tra ve { response, trang } hoac null neu khong phai danh sach doc duoc.
export function shapeList(id, d, call) {
  const L = listFor(id);
  if (!L || !isObj(d) || [false, "false"].includes(d.Success ?? d.success)) return null;
  let box = d.Data ?? d.data, total;
  if (isObj(box)) {
    total = box.Total ?? box.TotalCount;
    box = box.Data ?? box.PageData;
    if (typeof box === "string") { try { box = JSON.parse(box); } catch { return null; } }
  }
  if (!Array.isArray(box)) return null;
  const all = L.all ? L.all(box) : box, rows = [];
  let len = 0;
  for (const x of all) {
    const r = L.row(x), y = L.more && isObj(r) ? { ...r, ...L.more(x) } : r, n = JSON.stringify(y).length + 1;
    if (rows.length && len + n > FIT) break;
    rows.push(y); len += n;
  }
  const from = L.skip ? L.skip(call) : 0, next = from + rows.length, cut = rows.length < all.length;
  const tong = Number.isInteger(total) && total >= next ? total : undefined; // Total cua danh sach nha cung cap luon la 0 (do that)
  const con = cut || (tong !== undefined && next < tong);
  const trang = {
    so_dong: rows.length, tong, bat_dau: L.skip ? from : undefined,
    doc_tiep: con && L.skip ? { [L.at]: { [L.key]: next } } : undefined,
    da_cat: cut ? `MISA trả ${all.length} dòng, chỉ hiện ${rows.length} dòng đầu vì quá dài.${L.skip ? " Đọc tiếp theo doc_tiep." : ""}` : undefined,
    rut_gon: `Đã bỏ trường rỗng${L.chiTiet ? ` và trường phụ; xem đủ một hóa đơn (gồm dòng hàng) bằng ${L.chiTiet}` : ""}.`,
  };
  const rest = Object.fromEntries(Object.entries(d).filter(([k, v]) => !["Data", "data"].includes(k) && !empty(v)).map(([k, v]) => [k, k === "Other" && isObj(v) ? { NumberInvStill: v.NumberInvStill, ExpiredDate: v.ExpiredDate } : v])); // Other = goi dich vu: giu so hoa don con lai va ngay het han
  return { response: { ...rest, Data: rows }, trang };
}
