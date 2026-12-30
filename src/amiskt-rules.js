// Chan loi im lang cua chung tu AMIS Ke toan: MISA nhan lenh nhung so lieu vao so sai ma khong bao gi (cung kieu voi main_quantity, xem amiskt-units.js).
//
// Ba muc xu ly:
//   DIEN      khi co can cu: tai lieu ghi gia tri mac dinh hoac cong thuc, hoac danh muc MISA cho biet.
//   CHAN      khi noi dung tu mau thuan, hoac ma khong co trong danh muc, hoac thieu so luong, so tien thu chi, ty gia (tai lieu ghi "Default = 0").
//   CANH BAO  khi co the sai nhung van co truong hop dung, hoac thieu truong ma AMIS con doi ke toan chon khi lap chung tu (tai khoan, kho, doi tuong).
// Can cu: tai lieu MISA (amiskt-schema.json) va tinh chat tai khoan theo che do ke toan (111 tien mat, 112 tien gui, 131 phai thu, 331 phai tra, 15x hang ton kho).
// CHUA do tung quy tac tren MISA that; rieng he thong tai khoan, doi tuong, kho la doi chieu voi danh muc that cua cong ty.
// Ghi chu va loi khong duoc neu gia tien do he thong tinh ra: vai tro an gia cung doc cac dong nay.
import { readFileSync } from "node:fs";
import { lookup, blank, norm } from "./amiskt-lookup.js";
import { lookupItems } from "./amiskt-units.js";

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const SCHEMA = read("./amiskt-schema.json");
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const NUM = /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/;
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && NUM.test(v) ? Number(v) : NaN);
const val = (v) => (blank(v) ? 0 : num(v) || 0);
const show = (v, n = 40) => { const t = String(typeof v === "object" ? JSON.stringify(v) : v).replace(/[\x00-\x1F\x7F]/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
const yes = (v) => v === true || v === 1 || v === "1" || v === "true";

// ---- Tu dien truong theo tai lieu ----
// voucher_type -> { header, detail, sub: Map(ten truong -> mo ta), reftype: Map(ma -> ten) }
export const TYPES = new Map(Object.values(SCHEMA.vouchers).map((v) => {
  const map = (l) => new Map(l.map((f) => [f.name, f]));
  const more = (re) => Object.entries(v.sub).filter(([k]) => re.test(k)).flatMap(([, l]) => l);
  return [String(v.voucher_type), {
    title: v.title.replace(/\s*\(.*$/, ""),
    header: map([...more(/^Thông.*(?<!_detail)$/), ...v.header]), detail: map([...more(/^Thông.*_detail$/), ...v.detail]),
    sub: new Map(Object.entries(v.sub).filter(([k]) => !/^Thông/.test(k)).map(([k, l]) => [k, map(l)])),
    reftype: new Map([...(v.header.find((f) => f.name === "reftype")?.desc || "").matchAll(/^\s*(\d{3,4})\s*:\s*(.+)$/gm)].map((m) => [m[1], m[2].trim()])),
  }];
}));
// Ma ly do thu chi theo mo ta truong reason_type_id cua tung loai.
export const REASONS = {
  1: { 29: "thu tiền khách hàng", 30: "thu tiền vay", 31: "thu lãi đầu tư tài chính", 32: "thu hoàn ứng nhân viên", 33: "thu hoàn thuế GTGT", 34: "thu khác" },
  3: { 40: "trả các khoản vay", 41: "trả lương nhân viên", 42: "tạm ứng cho nhân viên", 44: "trả tiền nhà cung cấp", 45: "chi mua ngoài có hóa đơn", 43: "chi khác" },
  4: { 24: "trả tiền nhà cung cấp", 21: "tạm ứng cho nhân viên", 25: "chi mua ngoài có hóa đơn", 22: "gửi tiền vào ngân hàng", 23: "chi khác" },
  5: { 14: "thu tiền khách hàng", 10: "rút tiền gửi nhập quỹ", 12: "thu hoàn ứng nhân viên", 13: "thu khác" },
};
// Nhom hang hoa, dich vu mua vao: hang so chung cua MISA cho moi cong ty (tai lieu AMISKT.json, mo ta purchase_purpose_id, xem 30/12/2026).
// Ban tai lieu trong repo da an danh moi GUID nen id o do KHONG dung duoc: phai lay o day.
export const PURPOSES = {
  1: ["ed4bd91d-83ac-4a26-b4c1-4bce85faecb8", "dùng riêng cho sản xuất kinh doanh chịu thuế GTGT, đủ điều kiện khấu trừ"],
  2: ["d1609311-93aa-41c3-9d24-020bb6d47af5", "dùng chung cho hoạt động chịu thuế và không chịu thuế, đủ điều kiện khấu trừ"],
  3: ["dcf4c47b-dd5b-4e2b-a524-4dbf6f815339", "dùng cho dự án đầu tư, đủ điều kiện khấu trừ"],
  4: ["1145d797-1304-446a-8fe9-d8b94f4568e2", "không đủ điều kiện khấu trừ"],
  5: ["c1c27910-be49-470e-a9de-f32321b9d12e", "không phải tổng hợp trên tờ khai 01/GTGT"],
};
const SAMPLE_PURPOSE = new Map([...SCHEMA.vouchers.pu_service.detail.find((f) => f.name === "purchase_purpose_id").desc.matchAll(/code":\s*"(\d)",\s*"purchase_purpose_id":\s*"([\w-]{36})"/g)].map((m) => [m[2].toLowerCase(), m[1]]));
// Moi GUID trong body mau cua tai lieu: chep nguyen lam org_refid thi nhieu chung tu trung mot ma.
const SAMPLE_IDS = new Set(read("./catalog.json").products.AMISKT.endpoints.filter((e) => /\/save(_dictionary)?$/.test(e.path)).flatMap((e) => e.body_example.toLowerCase().match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || []));

// Mua, ban: dong co don gia, thue, chiet khau. pay = ben cua tai khoan cong no, tien; role = vai tro doi tuong phai co.
const TRADE = {
  10: { pay: "credit", role: "customer" }, 11: { role: "customer" }, 12: { pay: "credit", role: "customer" }, 13: { pay: "debit", role: "customer" }, 20: { role: "customer" },
  14: { pay: "debit", role: "vendor" }, 16: { pay: "debit", role: "vendor" }, 17: { pay: "credit", role: "vendor" }, 18: { pay: "credit", role: "vendor" }, 21: { role: "vendor" },
};
const CASH = { 1: ["112", "debit"], 3: ["112", "credit"], 4: ["111", "credit"], 5: ["111", "debit"] };
const STOCK_SIDE = { 7: "debit", 8: "credit" };
const NO_LEDGER = new Set(["11", "19", "20", "21"]); // hoa don, kiem ke, don hang: khong dinh khoan
const OUTPUT_VAT = new Set(["10", "11", "12", "13", "20"]);
const PAY = /^(111|112|131|331)/, STOCK_ACC = /^15\d/;
const SIDE_NAME = { debit: "Nợ", credit: "Có" };
const other = (s) => (s === "debit" ? "credit" : "debit");
const accOf = (d, side) => String(blank(d[`${side}_account`]) ? "" : d[`${side}_account`]).trim();
const ACC_FIELD = (k) => /_account$/.test(k) && !/bank/.test(k);

// Do that 31/12/2026: muc nay tat thi AMIS bao "Loai tien <USD> khong co trong danh muc Loai tien" du danh muc co USD; bat len, lap lai dung de nghi do thi duoc.
// Khong co API nao doc duoc thiet lap nay.
export const FX_OPTION = "Có phát sinh nghiệp vụ liên quan đến ngoại tệ (Tùy chọn chung > Tiền tệ)";
export const isForeign = (v) => isObj(v) && !blank(v.currency_id) && String(v.currency_id).trim().toUpperCase() !== "VND";

// ---- Kiem kieu so, ngay cho moi truong tai lieu ghi la so, ngay ----
// "500.000" trong JSON la 500, khong phai nam tram nghin; "05/12/2026" bi doc thanh thang 5: hai loi nay khong bao gio hien ra.
function badNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? null : "không phải là số";
  if (typeof v !== "string" || !NUM.test(v)) return "không phải là số. Ghi số JSON, dùng dấu chấm cho phần lẻ, không có dấu phân cách hàng nghìn, ví dụ 1500000";
  return /^\s*[+-]?[1-9]\d{0,2}\.\d{3}\s*$/.test(v) ? `không rõ là ${v.replace(".", "")} hay ${Number(v)}. Ghi số JSON không có dấu ngoặc kép` : null;
}
// Chi chan dang ngay/thang/nam: JavaScript va .NET doc thanh thang/ngay/nam. Dang khac khong doc duoc thi amiskt-validate.js da bao loi.
const badDate = (v) => (/^\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{4}/.test(String(v)) ? 'phải viết dạng năm-tháng-ngày, ví dụ "2026-12-31"; viết ngày trước thì ngày và tháng bị đọc đảo' : null);
function checkTypes(o, fields, label, errors) {
  for (const [k, v] of Object.entries(o)) {
    if (blank(v) || typeof v === "object") continue;
    const t = String(fields?.get(k)?.type || "").toLowerCase();
    const why = /^decimal/.test(t) ? badNumber(v) : /^date/.test(t) ? badDate(v) : null;
    if (why) errors.push(`${label}: ${k} = ${show(JSON.stringify(v))} ${why}.`);
  }
}

// ---- Tung chung tu: dien va kiem phan khong can doc MISA ----
function round(n, decimals = 0) { const p = 10 ** decimals; return Math.round((n + Math.sign(n) * Number.EPSILON * Math.abs(n)) * p) / p; }
const apart = (a, b, tol) => Math.abs(a - b) > Math.max(1, tol * Math.max(Math.abs(a), Math.abs(b)));

function checkOne(v, label, out) {
  const type = String(v.voucher_type ?? "").trim(), T = TYPES.get(type);
  if (!T) return;
  const { errors, warns, filled } = out, before = errors.length;
  const put = (o, k, x, what = k) => { if (blank(o[k]) && !blank(x)) { o[k] = x; filled.add(what); } };
  const lines = (Array.isArray(v.detail) ? v.detail : []).filter(isObj).map((d, i) => ({ d, at: `${label} › dòng ${i + 1}`, i }));
  const real = lines.filter(({ d }) => !yes(d.is_description));
  checkTypes(v, T.header, label, errors);
  for (const { d, at } of lines) checkTypes(d, T.detail, at, errors);
  for (const [k, fields] of T.sub) for (const s of [v[k]].flat()) if (isObj(s)) checkTypes(s, fields, `${label} › ${k}`, errors);
  if (SAMPLE_IDS.has(norm(v.org_refid))) warns.push(`${label}: org_refid đang là mã mẫu chép từ tài liệu MISA. Tạo UUID mới cho mỗi chứng từ, dùng lại mã cũ thì MISA có thể coi là sửa đề nghị cũ.`);
  if (errors.length > before) return; // so, ngay chua doc duoc thi khong tinh tiep

  // Loai chung tu con, ngay
  if (T.reftype.size === 1) put(v, "reftype", Number([...T.reftype.keys()][0]));
  const ref = T.reftype.get(String(v.reftype)) || "";
  if (!blank(v.reftype) && T.reftype.size && !ref) errors.push(`${label}: reftype = ${show(v.reftype)} không thuộc ${T.title}. Các mã đúng: ${[...T.reftype.keys()].join(", ")}.`);
  if (T.header.has("posted_date")) { put(v, "posted_date", v.refdate); put(v, "refdate", v.posted_date); }
  if (T.header.has("in_reforder")) put(v, "in_reforder", v.posted_date);
  if (type === "19") { put(v, "audit_date", v.refdate); put(v, "ref_time", v.refdate); }
  if (T.header.has("refdate") && blank(v.refdate) && real.length) warns.push(`${label}: chưa ghi ngày chứng từ (refdate), kế toán có thể không tìm thấy đề nghị khi lọc theo ngày.`);
  if (!blank(v.refdate) && !blank(v.posted_date) && String(v.posted_date).slice(0, 10) < String(v.refdate).slice(0, 10)) warns.push(`${label}: ngày hạch toán sớm hơn ngày chứng từ.`);
  const y = !blank(v.posted_date || v.refdate) && Math.abs(Date.parse(String(v.posted_date || v.refdate).slice(0, 10)) - Date.now()) / 86400e3;
  if (y > 400) warns.push(`${label}: ngày ${show(v.posted_date || v.refdate, 10)} cách hôm nay hơn một năm, kiểm tra lại năm.`);
  const reasons = REASONS[type];
  if (reasons && !blank(v.reason_type_id) && !Object.hasOwn(reasons, String(v.reason_type_id))) errors.push(`${label}: reason_type_id = ${show(v.reason_type_id)} là lý do của loại chứng từ khác. ${T.title} dùng: ${Object.entries(reasons).map(([k, t]) => `${k} ${t}`).join(", ")}.`);

  // Ty gia. Phieu thu ghi "Default = 0" nen bo trong la nhan voi 0.
  const cur = String(blank(v.currency_id) ? "VND" : v.currency_id).trim().toUpperCase(), vnd = cur === "VND";
  if (T.header.has("exchange_rate")) {
    if (blank(v.exchange_rate)) {
      if (vnd) put(v, "exchange_rate", 1);
      else errors.push(`${label}: chứng từ ${show(cur, 10)} chưa ghi tỷ giá (exchange_rate). MISA mặc định 1 hoặc 0, tiền quy đổi sẽ sai.`);
    } else if (!(num(v.exchange_rate) > 0)) errors.push(`${label}: exchange_rate phải lớn hơn 0.`);
    else if (vnd !== (num(v.exchange_rate) === 1)) warns.push(`${label}: loại tiền ${show(cur, 10)} nhưng tỷ giá là ${show(v.exchange_rate, 20)}. Kiểm tra lại currency_id và exchange_rate.`);
  }
  const rate = num(v.exchange_rate) > 0 ? num(v.exchange_rate) : vnd ? 1 : NaN;
  const money = (n) => round(n, vnd ? 0 : 2);

  // Chiet khau theo % hoa don (2) va theo so tien tren tong (3): AMIS lay dung tien chiet khau o TUNG DONG, khong tu tinh tu so o dau phieu.
  // Do that 31/12/2026: gui discount_type = 2 ma dong khong co tien chiet khau thi AMIS lap chung tu khong giam dong nao, khong bao gi.
  // Cach chia khop nut "Phan bo chiet khau" theo gia tri cua AMIS; phan le don vao dong cuoi.
  const spreadDiscount = () => {
    const kind = val(v.discount_type), key = T.header.has("discount_by_invoice_rate") || (netted && val(v.discount_by_invoice_rate)) ? "discount_by_invoice_rate" : "discount_rate_voucher", head = val(v[key]), total = kind === 3 ? val(v.total_discount_amount_oc) || head : 0;
    const rows = real.map((x) => x.d).filter((d) => val(d.amount_oc) && !yes(d.is_promotion)), mine = rows.some((d) => val(d.discount_amount_oc) || val(d.discount_rate));
    if (![2, 3].includes(kind)) { if (kind === 1 && head && !mine) warns.push(`${label}: chiết khấu theo mặt hàng phải ghi discount_rate hoặc discount_amount_oc ở từng dòng; số ở đầu phiếu không được AMIS áp dụng.`); return; }
    if (mine || !rows.length) return;
    if (kind === 2 ? !(head > 0 && head <= 100) : !(total > 0)) return void errors.push(`${label}: discount_type = ${kind} nhưng chưa ghi ${kind === 2 ? `tỷ lệ chiết khấu (${key}, từ 0 tới 100)` : "số tiền chiết khấu (total_discount_amount_oc)"}. AMIS sẽ lập chứng từ không có chiết khấu.`);
    const sum = rows.reduce((a, d) => a + num(d.amount_oc), 0);
    if (kind === 3 && total > sum) return void errors.push(`${label}: tiền chiết khấu lớn hơn tiền hàng.`);
    let left = total;
    rows.forEach((d, i) => {
      if (kind === 2) { d.discount_rate = head; d.discount_amount_oc = money((num(d.amount_oc) * head) / 100); } else {
        d.discount_amount_oc = i === rows.length - 1 ? round(left, 2) : money((total * num(d.amount_oc)) / sum);
        left -= d.discount_amount_oc;
        d.discount_rate = round((d.discount_amount_oc / num(d.amount_oc)) * 100, 2);
      }
      delete d.discount_amount;
    });
    filled.add("chiết khấu từng dòng");
  };
  // Do that 31/12/2026: tra lai (16), giam gia (14) hang mua co truong chiet khau trong tai lieu nhung man hinh AMIS khong co cot nao: AMIS ghi so
  // du tien hang, chi lay tien thue da giam (cong no 8.637 thay vi 8.237), khong bao gi. Nen tru chiet khau vao don gia, thanh tien truoc khi gui.
  const netDiscount = (d) => {
    const cut = val(d.discount_amount_oc);
    if (cut) {
      if (cut > val(d.amount_oc)) return void errors.push(`${label}: tiền chiết khấu lớn hơn tiền hàng.`);
      d.amount_oc = round(num(d.amount_oc) - cut, 2); if (!blank(d.amount)) d.amount = round(num(d.amount) - val(d.discount_amount), 2);
      if (val(d.quantity)) d.unit_price = Number((d.amount_oc / num(d.quantity)).toFixed(6));
      for (const k of ["main_unit_price", "unit_price_after_tax"]) delete d[k];
      cutLines++;
    }
    for (const k of ["discount_rate", "discount_amount_oc", "discount_amount"]) delete d[k];
  };
  // Phi ghi o dau phieu: AMIS chi doc phi o TUNG DONG (do that 31/12/2026: gui total_freight_amount khong kem dong thi chi phi mua hang = 0, khong bao gi).
  // Chia theo gia tri, phan le don vao dong cuoi nhu nut "Phan bo CP mua hang".
  const spreadFee = (head, line) => {
    const total = val(v[head]), rows = real.map((x) => x.d).filter((d) => val(d.amount));
    if (!total || !rows.length || real.some(({ d }) => val(d[line]))) return;
    const sum = rows.reduce((a, d) => a + num(d.amount), 0);
    let left = total;
    rows.forEach((d, i) => { d[line] = i === rows.length - 1 ? round(left, 2) : round((total * num(d.amount)) / sum); left -= d[line]; });
    filled.add("phí mua hàng từng dòng");
  };
  // Hang nhap khau: dien FOB, gia tinh thue, thue nhap khau, thue tieu thu dac biet, tra ve gia tinh thue GTGT (tien hach toan).
  // Cong thuc va tai khoan doc tu man hinh AMIS 31/12/2026: gia tinh thue NK = FOB + phi truoc hai quan; GTGT tinh tren (gia tinh thue + thue NK + TTDB).
  const importTax = (d, at) => {
    const net = val(d.amount) - val(d.discount_amount);
    put(d, "fob_amount_oc", money(val(d.amount_oc) - val(d.discount_amount_oc)), "giá FOB"); put(d, "fob_amount", net, "giá FOB");
    put(d, "import_charge_exchange_rate", v.exchange_rate);
    const early = "import_charge_before_custom_amount";
    if (val(d[`${early}_oc`]) && rate) put(d, `${early}_main_currency`, round(val(d[`${early}_oc`]) * rate), "phí trước hải quan");
    if (val(d[`${early}_main_currency`]) && blank(d.import_charge_amount)) warns.push(`${at}: phí trước hải quan mới chỉ tính vào giá tính thuế nhập khẩu. Muốn cộng vào giá trị nhập kho thì ghi thêm import_charge_amount.`);
    put(d, "import_tax_rate_price", val(d.fob_amount) + val(d.import_charge_before_custom_amount_main_currency), "giá tính thuế nhập khẩu");
    const price = val(d.import_tax_rate_price);
    if (blank(d.import_tax_rate) && blank(d.import_tax_amount)) warns.push(`${at}: hàng nhập khẩu chưa ghi thuế suất thuế nhập khẩu (import_tax_rate). Miễn thuế thì ghi 0.`);
    for (const [k, base] of [["import_tax", () => price], ["special_consume_tax", () => price + val(d.import_tax_amount)]]) {
      if (blank(d[`${k}_rate`]) && blank(d[`${k}_amount`])) continue;
      const want = round((base() * val(d[`${k}_rate`])) / 100);
      put(d, `${k}_amount`, want, "thuế nhập khẩu");
      if (rate) put(d, `${k}_amount_oc`, money(val(d[`${k}_amount`]) / rate), "thuế nhập khẩu");
      if (!blank(d[`${k}_rate`]) && apart(want, val(d[`${k}_amount`]), 0.05)) warns.push(`${at}: ${k}_amount không khớp thuế suất ${show(d[`${k}_rate`])}% trên giá tính thuế.`);
      if (val(d[`${k}_amount`])) put(d, `${k}_account`, k === "import_tax" ? "3333" : "3332", "tài khoản thuế nhập khẩu");
    }
    if (!blank(d.vat_rate)) { put(d, "vat_account", "33312", "tài khoản thuế GTGT hàng nhập khẩu"); put(d, "deduction_debit_account", "1331", "tài khoản thuế GTGT hàng nhập khẩu"); }
    if (/^133/.test(d.vat_account) || /^333/.test(d.deduction_debit_account)) errors.push(`${at}: hàng nhập khẩu ghi vat_account là thuế GTGT phải nộp (33312), deduction_debit_account là thuế được khấu trừ (1331); đang ghi ngược.`);
    return price + val(d.import_tax_amount) + val(d.special_consume_tax_amount) + val(d.environmental_tax_amount);
  };

  // Tien tung dong
  const trade = TRADE[type], goodsType = trade || STOCK_SIDE[type] || type === "9";
  const P = trade ? "unit_price" : "unit_price_finance";
  const [OC, A] = trade || !goodsType ? ["amount_oc", "amount"] : type === "7" ? ["amount_finance_oc", "amount_finance"] : [null, "amount_finance"];
  // Nhap khau (reftype 318 toi 328): thue nhap khau, thue GTGT hang nhap khau khong nam trong cong no nha cung cap.
  const importing = type === "18" && /nhập khẩu/i.test(ref), netted = ["14", "16"].includes(type);
  let cutLines = 0;
  if (!vnd) warns.push(`${label}: chứng từ ${show(cur, 10)}: công ty phải bật "${FX_OPTION}", nếu chưa bật thì AMIS không lập được chứng từ.`);
  const free = []; // cac dong co hang ma khong co tien
  for (const { d, at, i } of lines) {
    if (T.detail.has("sort_order")) put(d, "sort_order", i + 1);
    if (yes(d.is_description)) continue;
    if (T.detail.has("description")) put(d, "description", blank(v.journal_memo) ? d.inventory_item_name : v.journal_memo);
    if (T.detail.get("inventory_resale_type_id")?.required) put(d, "inventory_resale_type_id", 0); // 0: khac (khong phai hang giu ho, ky gui)
    if (type === "14") put(d, "refdate", v.refdate);
    if (type === "19") continue;
    const q = val(d.quantity), p = num(d[P]), coded = !blank(d.inventory_item_code) || !blank(d.inventory_item_id);
    if (OC) {
      if (blank(d[OC])) put(d, OC, goodsType && q && p >= 0 ? money(q * p) : !blank(d[A]) && rate === 1 ? num(d[A]) : undefined, "thành tiền");
      if (blank(d[A]) && !blank(d[OC]) && rate) put(d, A, round(num(d[OC]) * rate), "thành tiền");
      if (blank(d[OC]) && blank(d[A]) && (!goodsType || (trade && coded))) (goodsType ? warns : errors).push(`${at}: chưa ghi số tiền (${goodsType ? `${P} hoặc ${OC}` : OC}). MISA hiểu là 0 đồng.`);
      else if (blank(d[OC]) && !blank(d[A])) errors.push(`${at}: có ${A} nhưng thiếu ${OC} (số tiền nguyên tệ). MISA hiểu là 0.`);
      else if (rate && num(d[OC]) !== 0 && !blank(d[A]) && type !== "6" && apart(num(d[OC]) * rate, num(d[A]), 0.005)) errors.push(`${at}: ${A} không bằng ${OC} nhân tỷ giá ${show(v.exchange_rate, 20)}. Sửa lại, hoặc bỏ trống ${A} để hệ thống tự tính.`);
    } else if (blank(d[A]) && q && p > 0) put(d, A, round(q * p), "thành tiền");
    const own = OC && !blank(d[OC]) ? num(d[OC]) : num(d[A]);
    if (goodsType && q && blank(d[P]) && own > 0 && T.detail.has(P)) put(d, P, Number((own / q).toFixed(6)), "đơn giá");
    if (goodsType && q && p > 0 && own >= 0 && apart(q * p, own, 0.01) && !yes(d.is_promotion) && !Object.keys(d).some((k) => /^panel_/.test(k) && val(d[k]))) warns.push(`${at}: thành tiền không bằng số lượng nhân đơn giá, MISA ghi sổ theo thành tiền.`);
    if (["7", "10", "12", "13", "16", "17", "18"].includes(type) && coded && q && !own && !yes(d.is_promotion)) free.push(i + 1);

    // Chung tu lam thay doi so luong ton ma khong co so luong: tien vao so, so luong thi khong.
    const valueOnly = Number(d.inventory_item_type) === 2 || yes(v.is_adjust_value) || ["2016", "2027"].includes(String(v.reftype));
    if (coded && !q && !valueOnly && ["7", "8", "9", "12", "13", "16", "17", "18", "20", "21"].includes(type)) errors.push(`${at} (${show(d.inventory_item_code || d.inventory_item_id)}): chưa ghi số lượng (quantity). MISA hiểu là 0.`);
    if (q < 0 && ["7", "8", "9", "13", "18"].includes(type)) warns.push(`${at}: số lượng âm, tồn kho sẽ thay đổi ngược chiều.`);

  }
  if (trade) spreadDiscount();
  if (type === "18") { spreadFee("total_freight_amount", "freight_amount"); if (importing) spreadFee("total_custom_before_amount", "import_charge_amount"); }
  for (const { d, at } of real) {
    if (type === "19") continue;
    if (trade) {
      // Chiet khau, thue
      const oc = val(d.amount_oc);
      if (val(d.discount_rate) > 0 && blank(d.discount_amount_oc)) put(d, "discount_amount_oc", money((oc * val(d.discount_rate)) / 100), "tiền chiết khấu");
      if (!blank(d.discount_amount_oc) && blank(d.discount_amount) && rate) put(d, "discount_amount", round(val(d.discount_amount_oc) * rate), "tiền chiết khấu");
      if (val(d.discount_amount) > 0 && T.header.has("discount_type") && !val(v.discount_type)) warns.push(`${at}: có tiền chiết khấu nhưng discount_type ở đầu phiếu đang là không chiết khấu.`);
      if (netted) netDiscount(d);
      for (const k of ["discount_rate", "discount_amount_oc", "discount_amount"]) if (T.detail.get(k)?.required) put(d, k, 0);
    }
    if (T.detail.has("vat_rate") && !blank(d.vat_rate)) {
      const vr = num(d.vat_rate), r = vr === -3 ? num(d.other_vat_rate) : Math.max(vr, 0);
      if ((vr > 0 && vr < 1) || (r > 0 && r < 1 && vr !== -3)) errors.push(`${at}: vat_rate = ${show(d.vat_rate)}: ghi theo phần trăm, ví dụ 8 hoặc 10, không ghi 0.08.`);
      else if (r >= 0) {
        // Thue quy doi tinh tren tien quy doi, khong phai thue nguyen te nhan ty gia: do that 31/12/2026, 2,31 USD x 25.350 = 58.559,
        // thue 10% AMIS ghi 0,23 USD va 5.856 dong (khong phai 0,23 x 25.350 = 5.831).
        const tax = importing ? importTax(d, at) : null, base = tax ?? val(d.amount) - val(d.discount_amount);
        const want = tax === null ? ((val(d.amount_oc) - val(d.discount_amount_oc)) * r) / 100 : rate ? (base * r) / 100 / rate : 0;
        put(d, "vat_amount_oc", money(want), "tiền thuế");
        if (rate) put(d, "vat_amount", rate === 1 || !trade ? round(val(d.vat_amount_oc) * rate) : round((base * r) / 100), "tiền thuế");
        if (trade && apart(want, val(d.vat_amount_oc), 0.05)) warns.push(`${at}: tiền thuế không khớp thuế suất ${show(vr === -3 ? d.other_vat_rate : d.vat_rate)}%.`);
      }
    } else if (importing) importTax(d, at);
    else if (val(d.vat_amount) > 0) warns.push(`${at}: có tiền thuế nhưng chưa ghi vat_rate, bảng kê thuế sẽ thiếu thuế suất.`);
    if (val(d.vat_amount) > 0 && blank(d.vat_account) && T.detail.has("vat_account") && !NO_LEDGER.has(type) && trade) warns.push(`${at}: có tiền thuế nhưng thiếu vat_account nên tiền thuế không được định khoản, công nợ bị thiếu phần thuế. ${OUTPUT_VAT.has(type) ? "Thuế đầu ra thường là 33311" : "Thuế đầu vào thường là 1331"}, đối chiếu hệ thống tài khoản của công ty.`);

    // Nhom hang hoa, dich vu mua vao
    if (T.detail.has("purchase_purpose_id")) {
      const code = blank(d.purchase_purpose_code) ? SAMPLE_PURPOSE.get(norm(d.purchase_purpose_id)) : String(d.purchase_purpose_code).trim(), hit = Object.hasOwn(PURPOSES, code ?? "") && PURPOSES[code];
      if (hit && (blank(d.purchase_purpose_id) || SAMPLE_PURPOSE.has(norm(d.purchase_purpose_id)))) { d.purchase_purpose_id = hit[0]; put(d, "purchase_purpose_code", code); filled.add("purchase_purpose_id"); }
      else if (!blank(d.purchase_purpose_code) && !hit) errors.push(`${at}: purchase_purpose_code = ${show(d.purchase_purpose_code)} không hợp lệ (1 tới 5).`);
      else if (blank(d.purchase_purpose_id) && val(d.vat_amount) > 0 && !OUTPUT_VAT.has(type) && (type !== "6" || /^133/.test(d.vat_account))) warns.push(`${at}: chưa ghi purchase_purpose_code (nhóm hàng hóa, dịch vụ mua vào, 1 tới 5), bảng kê thuế đầu vào có thể thiếu dòng này.`);
    }
  }

  if (netted) {
    if (cutLines) { warns.push(`${label}: AMIS không có cột chiết khấu trên chứng từ ${T.title.toLowerCase()} và sẽ bỏ qua chiết khấu, nên hệ thống đã trừ chiết khấu thẳng vào đơn giá, thành tiền của ${cutLines} dòng.`); for (const k of ["total_sale_amount", "total_discount_amount"]) for (const x of ["", "_oc"]) delete v[k + x]; }
    for (const k of ["discount_type", "discount_rate_voucher", "discount_by_invoice_rate"]) delete v[k];
  }
  if (free.length) warns.push(`${label}: ${free.length} dòng có số lượng nhưng thành tiền bằng 0 (dòng ${free.slice(0, 8).join(", ")}${free.length > 8 ? "..." : ""}).${["7", "18"].includes(type) ? " Giá trị nhập kho là 0 sẽ kéo thấp giá xuất kho bình quân." : ""}`);

  // Tai khoan no, co
  const booked = real.filter(({ d }) => !blank(d.debit_account) || !blank(d.credit_account));
  if (!NO_LEDGER.has(type)) for (const { d, at } of real) {
    const miss = ["debit_account", "credit_account"].filter((k) => blank(d[k]));
    if (miss.length && (val(d.amount) || val(d.amount_oc) || val(d.amount_finance))) warns.push(`${at}: chưa ghi ${miss.map((k) => `${k} (tài khoản ${k === "debit_account" ? "Nợ" : "Có"})`).join(" và ")}, số tiền không được định khoản.`);
    if (!miss.length && type !== "9" && accOf(d, "debit") === accOf(d, "credit") && (type !== "6" || blank(d.credit_account_object_code))) warns.push(`${at}: tài khoản Nợ và Có giống nhau (${show(d.debit_account, 12)}), bút toán không làm thay đổi số dư.`);
  }
  if (CASH[type] && booked.length) {
    const [acc, side] = CASH[type];
    if (!booked.some(({ d }) => accOf(d, side).startsWith(acc))) errors.push(`${label}: ${T.title} phải ghi ${SIDE_NAME[side]} tài khoản ${acc}x, chứng từ này đang ghi Nợ ${show(accOf(booked[0].d, "debit"), 12) || "trống"}, Có ${show(accOf(booked[0].d, "credit"), 12) || "trống"}${booked.some(({ d }) => accOf(d, other(side)).startsWith(acc)) ? " (ngược chiều: tiền sẽ " + (side === "credit" ? "tăng" : "giảm") + " thay vì " + (side === "credit" ? "giảm" : "tăng") + ")" : ""}.`);
  }
  if (STOCK_SIDE[type]) for (const { d, at } of booked) {
    const side = STOCK_SIDE[type];
    if (!STOCK_ACC.test(accOf(d, side)) && accOf(d, side)) (STOCK_ACC.test(accOf(d, other(side))) ? errors : warns).push(`${at}: ${T.title} phải ghi ${SIDE_NAME[side]} tài khoản hàng tồn kho (152, 155, 156...), đang ghi ${SIDE_NAME[side]} ${show(accOf(d, side), 12)}. Sổ kho và sổ cái sẽ lệch nhau.`);
  }
  if (trade?.pay) {
    const side = trade.pay, want = /chưa (thu|thanh toán)|giảm trừ công nợ/i.test(ref) ? "131|331" : /chuyển khoản|ủy nhiệm chi|séc/i.test(ref) ? "112" : /tiền mặt/i.test(ref) ? "111" : null;
    for (const { d, at } of booked) {
      const a = accOf(d, side), b = accOf(d, other(side));
      if (!PAY.test(a) && PAY.test(b)) errors.push(`${at}: ${T.title} phải ghi ${SIDE_NAME[side]} tài khoản công nợ hoặc tiền, đang ngược chiều (Nợ ${show(accOf(d, "debit"), 12) || "trống"}, Có ${show(accOf(d, "credit"), 12) || "trống"}). Công nợ sẽ thay đổi sai chiều.`);
      else if (want && PAY.test(a) && !new RegExp(`^(${want})`).test(a)) errors.push(`${at}: reftype ${show(v.reftype, 10)} là "${ref}" nhưng lại ghi ${SIDE_NAME[side]} ${show(a, 12)}. ${want === "111" || want === "112" ? `Dùng tài khoản ${want}x` : "Dùng tài khoản công nợ (131, 331)"}, hoặc đổi reftype.`);
    }
  }

  // Doi tuong cong no: dong chua ghi thi theo dau phieu
  for (const { d, at } of real) {
    if (T.detail.has("account_object_code") && blank(d.account_object_id) && blank(d.account_object_code)) for (const k of ["account_object_id", "account_object_code", "account_object_name"]) if (T.detail.has(k)) put(d, k, v[k], "đối tượng của dòng");
    // Chung tu khac co o doi tuong rieng cho ben Co. Do that 31/12/2026: No 6422, Co 331 ma chi ghi account_object_code thi AMIS lap duoc
    // chung tu nhung khong ghi so ("Tai khoan 331 chi tiet theo Nha cung cap"). Ca hai ben deu la cong no thi khong doan, chi canh bao o duoi.
    if (type === "6" && /^(131|331)/.test(accOf(d, "credit")) && !/^(131|331)/.test(accOf(d, "debit")) && blank(d.credit_account_object_id) && blank(d.credit_account_object_code)) for (const k of ["id", "code", "name"]) put(d, `credit_account_object_${k}`, d[`account_object_${k}`], "đối tượng bên Có");
    if ([accOf(d, "debit"), accOf(d, "credit")].some((a) => /^(131|331)/.test(a)) && [v, d].every((o) => blank(o.account_object_id) && blank(o.account_object_code)) && blank(d.credit_account_object_code)) warns.push(`${at}: có tài khoản công nợ nhưng chưa ghi khách hàng, nhà cung cấp (account_object_code). Công nợ sẽ không thuộc về ai.`);
    if (type === "6" && /^(131|331)/.test(accOf(d, "debit")) && /^(131|331)/.test(accOf(d, "credit")) && blank(d.credit_account_object_code) && blank(d.credit_account_object_id)) warns.push(`${at}: cả hai bên đều là công nợ, bên Có chưa ghi credit_account_object_code nên có thể lấy theo đối tượng bên Nợ.`);
  }

  // Kho
  const at0 = (k) => `${label}: ${k}`;
  if (type === "9") for (const { d, at } of real) {
    const f = [d.from_stock_code, d.from_stock_id], t = [d.to_stock_code, d.to_stock_id];
    if ((!blank(f[0]) && norm(f[0]) === norm(t[0])) || (!blank(f[1]) && norm(f[1]) === norm(t[1]))) warns.push(`${at}: kho xuất và kho nhập là cùng một kho, tồn kho sẽ không thay đổi.`);
    if (val(d.quantity)) for (const [k, l] of [["from_stock_code (kho xuất)", f], ["to_stock_code (kho nhập)", t]]) if (l.every(blank)) errors.push(`${at}: chuyển kho chưa ghi ${k}.`);
  }
  const head = Object.fromEntries(["branch_id", "account_object_id", "account_object_code", "account_object_name", "refdate", "posted_date", "journal_memo"].map((k) => [k, v[k]]));
  const child = (k, more) => { const s = isObj(v[k]) ? v[k] : (v[k] = {}); for (const [f, x] of Object.entries({ ...head, ...more })) if (T.sub.get(k)?.has(f)) put(s, f, x, k); };
  let moves = ["7", "8"].includes(type);
  if (type === "13") {
    moves = yes(v.is_sale_with_outward);
    if (moves && !Array.isArray(v.in_outward)) child("in_outward", { reftype: 2020, in_reforder: v.posted_date });
  } else if (type === "12") {
    moves = yes(v.is_return_with_inward);
    if (moves && !Array.isArray(v.in_inward)) child("in_inward", { reftype: 2013, in_reforder: v.posted_date, is_return_with_inward: true });
    if (!Array.isArray(v.pu_invoice)) child("pu_invoice", { reftype: 3403, inv_date: v.inv_date });
    if (moves && real.some(({ d }) => !val(d.cost_amount_finance)) && blank(v.in_inward?.unit_price_method)) warns.push(at0("hàng trả lại nhập kho chưa ghi cách lấy đơn giá nhập (in_inward.unit_price_method: 0 lấy theo giá xuất bán, 1 nhập tay) và tiền vốn (cost_amount_finance); giá trị nhập lại có thể bằng 0."));
  } else if (type === "14") {
    // Bang mo ta cua MISA viet lan khoi hoa don vao dong hang, chi mau body co pu_invoice. Do that 31/12/2026: thieu khoi nay AMIS van nhan
    // lenh nhung khong lap duoc chung tu, bao "Doi tuong khong ton tai trong danh muc".
    if (!Array.isArray(v.pu_invoice)) child("pu_invoice", { reftype: 3402, inv_date: blank(v.inv_date) ? v.refdate : v.inv_date, exchange_rate: 1 });
  } else if (type === "16" || type === "18") moves = !!ref && !/không qua kho/i.test(ref);
  // Do that 31/12/2026: mua hang gui include_invoice = 2 kem tien thue thi AMIS bo het tien thue, cong no thieu phan thue, khong bao gi.
  if (["17", "18"].includes(type) && real.some(({ d }) => val(d.vat_amount) || val(d.vat_amount_oc))) {
    put(v, "include_invoice", isObj(v.pu_invoice) && !blank(v.pu_invoice.include_invoice) ? v.pu_invoice.include_invoice : 1, "nhận kèm hóa đơn");
    if (num(v.include_invoice) !== 1) errors.push(at0(`include_invoice = ${show(v.include_invoice)} (không kèm hóa đơn) nhưng dòng hàng có tiền thuế: AMIS sẽ bỏ toàn bộ tiền thuế, công nợ thiếu phần thuế. Có hóa đơn thì ghi include_invoice = 1 kèm số hóa đơn; không có thì bỏ thuế và ghi giá đã gồm thuế.`));
    else if (type === "18" && !Array.isArray(v.pu_invoice)) child("pu_invoice", { reftype: 3400, include_invoice: 1, inv_date: blank(v.inv_date) ? v.refdate : v.inv_date, inv_no: v.inv_no, inv_series: v.inv_series, inv_template_no: v.inv_template_no, exchange_rate: v.exchange_rate ?? 1 });
    if ([v, v.pu_invoice, ...real.map((x) => x.d)].every((o) => blank(o?.inv_no))) warns.push(at0("có thuế nhưng chưa ghi số hóa đơn (inv_no); bảng kê thuế đầu vào thiếu số hóa đơn, kế toán bổ sung khi lập chứng từ."));
  }
  if (type === "18") {
    // Gia tri nhap kho = tien hang tru chiet khau; co thue nhap khau, phi thi cong thuc khac: khong tinh.
    // Do that 31/12/2026: gia tri nhap kho = tien hang - chiet khau + thue nhap khau, TTDB, BVMT + phi truoc hai quan, phi hang ve kho (GTGT khong tinh vao).
    // Khong qua kho thi van la "Tong gia tri" cua dong, thieu thi AMIS hien 0.
    if (ref) for (const { d } of real) if (val(d.amount)) put(d, "inward_amount", val(d.amount) - val(d.discount_amount) + ["import_tax_amount", "special_consume_tax_amount", "environmental_tax_amount", "import_charge_amount", "freight_amount"].reduce((a, k) => a + val(d[k]), 0), "giá trị nhập kho");
    if (!importing && real.some(({ d }) => val(d.import_tax_rate) || val(d.import_tax_amount))) errors.push(at0(`có thuế nhập khẩu nhưng reftype ${show(v.reftype, 10)} là "${ref}". Dùng mã mua hàng nhập khẩu (318 tới 322, 324 tới 328).`));
  }
  if (type === "18") {
    // Do that 31/12/2026: so nhat ky chung khong co but toan nao cho freight_amount, import_charge_amount; chi gia tri ton kho tang.
    if (real.some(({ d }) => val(d.freight_amount) || val(d.import_charge_amount))) warns.push(at0(`phí mua hàng ở đây chỉ cộng vào giá trị ${moves ? "nhập kho" : "hàng"}, AMIS không ghi sổ khoản phí và không ghi nợ bên thu phí. Phải có chứng từ Mua dịch vụ (loại 17, is_freight_service = true, Nợ ${moves ? "15x" : "tài khoản chi phí"}, đúng nhà cung cấp thu phí) cho cùng số tiền, chưa có thì gửi thêm.`));
    if (ref && !moves && real.some(({ d }) => /^15[2-6]/.test(d.debit_account))) warns.push(at0("không qua kho nhưng ghi Nợ tài khoản kho 15x: sổ cái tăng kho mà tồn kho không tăng. Thường ghi Nợ 632, 154 hoặc 642x."));
  }
  if (moves) for (const { d, at } of real) if (val(d.quantity) && Number(d.inventory_item_type) !== 2) out.needStock.push({ d, at });
  if (["12", "13", "16", "18"].includes(type) && !moves && !blank(v.reftype)) out.noStock.push({ lines: real, label, why: { 12: "is_return_with_inward chưa bật", 13: "is_sale_with_outward chưa bật" }[type] || "reftype không qua kho" });
  if (type === "12" && real.every(({ d }) => blank(d.sa_voucher_refid)) || (["14", "16"].includes(type) && real.every(({ d }) => blank(d.pu_voucher_refid))) || (type === "10" && real.every(({ d }) => blank(d.sa_voucher_refid)))) warns.push(at0("không gắn với chứng từ gốc. Công nợ giảm theo đối tượng nhưng không tự đối trừ hóa đơn gốc, kế toán cần đối trừ hoặc chọn chứng từ gốc khi lập."));
  if (type === "14" && real.some(({ d }) => !blank(d.inventory_item_code)) && !yes(v.is_value_decrement_from_stock)) warns.push(at0("is_value_decrement_from_stock chưa bật: giảm công nợ nhưng không giảm giá trị hàng tồn kho."));

  // Kiem ke
  if (type === "19") {
    if ([v.stock_code, v.stock_id].every(blank)) warns.push(at0("chưa ghi kho ở đầu phiếu, MISA hiểu là kiểm kê tất cả kho."));
    for (const { d, at } of real) {
      for (const [a, b, c, t] of [["quantity_audit", "quantity_on_book", "diff_quantity", "số lượng"], ["amount_audit", "amount_on_book", "diff_amount", "giá trị"]]) {
        if ([d[a], d[b]].some(blank)) { if (c === "diff_quantity" && (!blank(d.inventory_item_code) || !blank(d.inventory_item_id))) warns.push(`${at}: chưa ghi ${blank(d[a]) ? a : b}, MISA hiểu là 0. Số trên sổ lấy từ API tồn kho (AMISKT:44).`); continue; }
        const want = Number((num(d[a]) - num(d[b])).toFixed(10));
        put(d, c, want, "chênh lệch kiểm kê");
        if (Math.abs(num(d[c]) - want) > (c === "diff_amount" ? 1 : 1e-6)) errors.push(`${at}: ${c} phải bằng ${a} trừ ${b} (chênh lệch ${t}), đang ghi sai.`);
      }
      const diff = val(d.diff_quantity), act = blank(d.execute_action) ? null : Number(d.execute_action);
      if (diff && ((act === 1 && diff < 0) || (act === 2 && diff > 0))) errors.push(`${at}: ${diff > 0 ? "thừa" : "thiếu"} so với sổ thì execute_action phải là ${diff > 0 ? "1 (nhập kho)" : "2 (xuất kho)"}, đang ghi ngược.`);
      else if (diff && !act) warns.push(`${at}: có chênh lệch nhưng execute_action chưa ghi cách xử lý (1 nhập kho, 2 xuất kho), tồn kho sẽ không đổi.`);
    }
    if (real.length) warns.push(at0("phiếu kiểm kê không tự sửa tồn kho; tồn chỉ đổi khi kế toán lập phiếu nhập, xuất xử lý chênh lệch."));
  }

  // Tong o dau phieu
  const S = (k) => real.reduce((s, { d }) => s + val(d[k]), 0);
  const sums = {};
  if (trade) for (const x of ["", "_oc"]) Object.assign(sums, { [`total_sale_amount${x}`]: S(`amount${x}`), [`total_discount_amount${x}`]: S(`discount_amount${x}`), [`total_vat_amount${x}`]: S(`vat_amount${x}`), [`total_amount${x}`]: S(`amount${x}`) + (importing ? 0 : S(`vat_amount${x}`)) - S(`discount_amount${x}`), ...(importing ? { [`total_import_tax_amount${x}`]: S(`import_tax_amount${x}`), [`total_special_consume_tax_amount${x}`]: S(`special_consume_tax_amount${x}`) } : {}) });
  else if (type === "6" || CASH[type]) { if (!S("vat_amount")) Object.assign(sums, { total_amount: S("amount"), total_amount_oc: S("amount_oc") }); }
  else if (STOCK_SIDE[type] || type === "9") sums.total_amount_finance = S("amount_finance");
  if (type === "18") for (const [k, l] of [["total_inward_amount", "inward_amount"], ["total_freight_amount", "freight_amount"], ["total_custom_before_amount", "import_charge_amount"]]) if (S(l)) sums[k] = S(l);
  const names = { total_amount: "tổng tiền", total_sale_amount: "tổng tiền hàng", total_vat_amount: "tổng tiền thuế", total_discount_amount: "tổng chiết khấu" };
  if (real.length) for (const [k, x] of Object.entries(sums)) {
    if (!T.header.has(k)) continue;
    if (real.some(({ d }) => Object.keys(d).some((f) => /amount|price/.test(f) && !blank(d[f])))) put(v, k, round(x, 2), "tổng tiền");
    if (!blank(v[k]) && Math.abs(num(v[k]) - x) > Math.max(1, real.length)) warns.push(`${label}: ${k} (${names[k.replace(/_oc$/, "")] || "tổng giá trị"}) ở đầu phiếu không bằng tổng các dòng.`);
  }
  for (const k of ["discount_type", "discount_rate_voucher", "status"]) if (T.header.get(k)?.required) put(v, k, 0);

  // De nghi doi chieu voi danh muc
  const accounts = (o, at) => { for (const [k, x] of Object.entries(o)) if (ACC_FIELD(k) && !blank(x) && typeof x !== "object") out.accounts.push({ code: String(x).trim(), at: `${at}: ${k}` }); };
  const people = (o, at, has) => {
    if (!blank(o.account_object_id) || !blank(o.account_object_code)) out.people.push({ o, id: o.account_object_id, code: o.account_object_code, at, field: "account_object", has, role: o === v ? trade?.role : null, branch: null });
    if (!blank(o.credit_account_object_id) || !blank(o.credit_account_object_code)) out.people.push({ o, id: o.credit_account_object_id, code: o.credit_account_object_code, at, field: "credit_account_object", has });
  };
  const stocks = (o, at) => { for (const p of ["stock", "from_stock", "to_stock"]) if (!blank(o[`${p}_id`]) || !blank(o[`${p}_code`])) out.stocks.push({ o, p, id: o[`${p}_id`], code: o[`${p}_code`], at, branch: v.branch_id }); };
  const banks = (o, at) => { if (!blank(o.bank_account_id) || !blank(o.bank_account_number)) out.banks.push({ id: o.bank_account_id, code: o.bank_account_number, at }); };
  for (const [o, at, has] of [[v, label, T.header], ...lines.map((x) => [x.d, x.at, T.detail]), ...[...T.sub.keys()].flatMap((k) => [v[k]].flat().filter(isObj).map((s) => [s, `${label} › ${k}`, T.sub.get(k)]))]) { accounts(o, at); people(o, at, has); stocks(o, at); banks(o, at); }
  if (["1", "3"].includes(type) && [v, ...real.map((x) => x.d)].every((o) => blank(o.bank_account_id) && blank(o.bank_account_number))) warns.push(at0("chưa ghi tài khoản ngân hàng của công ty (bank_account_number), sổ chi tiết tiền gửi theo ngân hàng sẽ thiếu; kế toán chọn khi lập chứng từ."));
  for (const x of real) if (!blank(x.d.inventory_item_code) || !blank(x.d.inventory_item_id)) out.items.push({ ...x, type, T, v });
}

// ---- Doi chieu voi danh muc MISA ----
// can(id API doc) = nguoi goi co duoc xem danh muc do khong: khong thi loi khong duoc ke noi dung danh muc.
// scoped = nguoi bi gioi han theo kho: kho va tai khoan ngan hang da duoc doi chieu rieng (limits-amis.js), khong doc lai o day.
async function checkLists(out, readDict, extra, { can = () => true, scoped = false } = {}) {
  const { errors, warns, filled } = out, unread = [], seePeople = can("AMISKT:9"), seeAccounts = can("AMISKT:18");
  const run = async (dt, wants, what, all, fn) => {
    if (!wants.length) return;
    let l;
    try { l = await lookup(readDict, dt, wants, all); } catch { return void unread.push(what); }
    if (l.empty) return void unread.push(what); // danh muc trong: khong du can cu de noi ma sai
    for (const w of wants) fn(w, l.find(w), l);
  };
  const once = new Set();
  const err = (key, m) => { if (!once.has(key)) { once.add(key); errors.push(m); } };
  await Promise.all([
    run(5, out.accounts, "hệ thống tài khoản", true, (w, r, l) => {
      const kids = (x) => l.rows.filter((y) => !blank(y.parent_id) && norm(y.parent_id) === norm(x.account_id)).map((y) => y.account_number);
      if (r.row) { const k = kids(r.row); if (k.length) err(`tk ${w.code}`, `${w.at} = ${show(w.code, 12)} là tài khoản tổng hợp, không ghi sổ trực tiếp được. Chọn tài khoản chi tiết${seeAccounts ? `: ${k.slice(0, 10).join(", ")}` : ""}.`); return; }
      const near = l.rows.map((y) => String(y.account_number)).filter((y) => y.startsWith(w.code.slice(0, 3))).slice(0, 8);
      err(`tk ${w.code}`, `${w.at} = ${show(w.code, 12)} không có trong hệ thống tài khoản của công ty. ${near.length && seeAccounts ? `Gần nhất: ${near.join(", ")}.` : "Công ty có thể dùng chế độ kế toán khác, xem danh mục tài khoản (AMISKT:18)."}`);
    }),
    run(1, out.people.filter((w) => !extra.has(`1|${norm(w.code)}`)), "đối tượng", false, (w, r) => {
      const ten = show(w.code || w.id);
      if (r.clash) return err(`dt ${ten}`, `${w.at}: ${w.field}_id và ${w.field}_code ${show(w.code)} chỉ hai đối tượng khác nhau${seePeople ? ` (id là của ${show(r.clash.account_object_code)})` : ""}. Chỉ ghi một trong hai.`);
      if (!r.row) return err(`dt ${ten}`, `${w.at}: ${w.field} ${ten} ${r.many ? `trùng ở ${r.many} đối tượng, hãy ghi id` : "không có trong danh mục đối tượng. Kiểm tra lại mã, hoặc tạo đối tượng trước"}.`);
      // Do that 31/12/2026: giam gia hang mua (14) chi co ma o dong thi AMIS nhan lenh nhung khong lap duoc chung tu ("Doi tuong khong ton tai trong danh muc").
      const key = `${w.field}_id`;
      if (blank(w.o[key]) && w.has?.has(key) && !blank(r.row.account_object_id) && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(r.row.account_object_id)) { w.o[key] = r.row.account_object_id; filled.add("id đối tượng"); }
      const name = `${w.field}_name`, real = r.row.account_object_name;
      if (blank(w.o[name])) { if (!blank(real) && seePeople) { w.o[name] = real; filled.add("tên đối tượng"); } }
      else if (!blank(real) && norm(w.o[name]).replace(/\s+/g, " ") !== norm(real).replace(/\s+/g, " ")) warns.push(`${w.at}: tên đã ghi "${show(w.o[name], 60)}" khác tên trên MISA của mã ${ten}${seePeople ? ` ("${show(real, 60)}")` : ""}. Kiểm tra đúng đối tượng chưa.`);
      if (!seePeople) return;
      if (yes(r.row.inactive)) warns.push(`${w.at}: đối tượng ${ten} đã ngừng theo dõi trên MISA.`);
      if (w.role && !yes(r.row[`is_${w.role}`])) warns.push(`${w.at}: ${ten} chưa được đánh dấu là ${w.role === "vendor" ? "nhà cung cấp" : "khách hàng"} trên MISA.`);
    }),
    run(3, scoped ? [] : out.stocks.filter((w) => !extra.has(`5|${norm(w.code)}`)), "kho", false, (w, r, l) => {
      const ten = show(w.code || w.id);
      if (r.clash) return err(`kho ${ten}`, `${w.at}: ${w.p}_id là của kho ${show(r.clash.stock_code)}, khác ${w.p}_code ${show(w.code)}. Chỉ ghi một trong hai.`);
      if (!r.row) return err(`kho ${ten}`, `${w.at}: ${w.p} ${ten} không có trong danh mục kho của MISA.`);
      if (blank(w.o[`${w.p}_name`]) && !blank(r.row.stock_name)) { w.o[`${w.p}_name`] = r.row.stock_name; filled.add("tên kho"); }
      if (yes(r.row.inactive)) warns.push(`${w.at}: kho ${ten} đã ngừng theo dõi trên MISA.`);
      if (!blank(r.row.branch_id) && !blank(w.branch) && norm(r.row.branch_id) !== norm(w.branch)) warns.push(`${w.at}: kho ${ten} thuộc chi nhánh khác với chi nhánh của chứng từ.`);
    }),
    run(8, scoped ? [] : out.banks.filter((w) => !extra.has(`7|${norm(w.code)}`)), "tài khoản ngân hàng", false, (w, r) => {
      if (!r.row) err(`nh ${w.code || w.id}`, `${w.at}: tài khoản ngân hàng ${show(w.code || w.id)} ${r.clash ? "có id và số không cùng một tài khoản" : "không có trong danh mục tài khoản ngân hàng của công ty"}.`);
    }),
  ]);
  if (unread.length) warns.push(`Chưa đối chiếu được với danh mục trên MISA (${unread.join(", ")}): không đọc được hoặc danh mục trống. Kiểm tra kỹ mã trước khi đồng ý.`);
}

async function checkItems(out, readDict) {
  const { errors, warns, filled, items } = out;
  let list = items.map(() => null);
  if (items.length) try { list = await lookupItems(readDict, items.map((x) => x.d)); } catch { /* amiskt-units.js da chan dong hang hoa khong tra duoc */ }
  const service = new Map();
  items.forEach(({ d, at, type, T }, i) => {
    const it = list[i];
    if (it && !Number.isNaN(it.type)) {
      const given = num(d.inventory_item_type);
      if (blank(d.inventory_item_type) && T.detail.has("inventory_item_type")) { d.inventory_item_type = it.type; filled.add("tính chất hàng hóa"); }
      else if (!blank(d.inventory_item_type) && (given === 2) !== (it.type === 2)) errors.push(`${at}: inventory_item_type = ${show(d.inventory_item_type)} nhưng trên MISA ${show(it.code)} là ${it.type === 2 ? "dịch vụ" : "hàng hóa có quản lý tồn"}. Bỏ trống để hệ thống tự điền.`);
    }
    if (it && T.detail.has("inventory_item_name") && blank(d.inventory_item_name) && !blank(it.name)) { d.inventory_item_name = it.name; filled.add("tên hàng"); }
    service.set(d, Number(d.inventory_item_type) === 2);
    if (type === "17" && it && it.type !== 2) warns.push(`${at}: ${show(it.code)} là hàng hóa, chứng từ mua dịch vụ không làm tăng tồn kho. Dùng mua hàng nhập kho nếu hàng về kho.`);
    if (type === "19" && it && !blank(d.unit_name) && !blank(it.unit_name) && norm(d.unit_name) !== norm(it.unit_name)) errors.push(`${at}: kiểm kê phải ghi theo đơn vị chính "${show(it.unit_name)}" vì số tồn trên sổ của MISA tính theo đơn vị này, đang ghi "${show(d.unit_name)}".`);
    if (type === "19" && it) for (const [k, x] of [["unit_name", it.unit_name], ["unit_id", it.unit_id]]) if (blank(d[k]) && !blank(x)) { d[k] = x; filled.add("đơn vị tính"); }
  });
  for (const { d, at } of out.needStock) if (!service.get(d) && [d.stock_id, d.stock_code].every(blank) && (!blank(d.inventory_item_code) || !blank(d.inventory_item_id))) warns.push(`${at} (${show(d.inventory_item_code || d.inventory_item_id)}): chưa ghi kho (stock_code) nên không biết tồn kho nào thay đổi.`);
  for (const { lines, label, why } of out.noStock) if (lines.some(({ d }) => service.get(d) === false)) warns.push(`${label}: ${why} nên tồn kho KHÔNG thay đổi. Cần đổi tồn thì sửa lại, hoặc lập phiếu kho riêng.`);
}

const MAX = 10, MAX_VOUCHERS = 1000;
const cap = (l, n = MAX) => [...l.slice(0, n), ...(l.length > n ? [`... và ${l.length - n} mục khác`] : [])];
const newOut = () => ({ errors: [], warns: [], filled: new Set(), accounts: [], people: [], stocks: [], banks: [], items: [], needStock: [], noStock: [] });
export function refuse(errors, what = "chứng từ") {
  throw new Error(`Lệnh KHÔNG được gửi: nội dung ${what} có chỗ MISA vẫn nhận nhưng ghi sổ sai mà không báo lỗi.\n- ${cap(errors).join("\n- ")}`);
}

// Buoc 1 (truoc khi quy doi don vi): dien va kiem noi dung. Sua truc tiep `body`. Tra ve trang thai cho buoc 2.
export function fillVouchers(body) {
  const out = newOut(), list = Array.isArray(body.voucher) ? body.voucher : [];
  if (list.length > MAX_VOUCHERS) out.warns.push(`Quá ${MAX_VOUCHERS} chứng từ trong một lệnh nên chưa kiểm nội dung. Chia nhỏ rồi gửi lại.`);
  else list.forEach((v, i) => { if (isObj(v)) checkOne(v, `Chứng từ #${i + 1}`, out); });
  if (out.errors.length) refuse(out.errors);
  return out;
}
// Buoc 2 (sau khi quy doi don vi): doi chieu voi danh muc MISA. Tra ve ghi chu cho nguoi duyet, canh bao dung truoc.
export async function checkVouchers(body, out, readDict, who) {
  const code = { 1: "account_object_code", 5: "stock_code", 7: "bank_account_number" };
  const extra = new Set((Array.isArray(body.dictionary) ? body.dictionary : []).filter((x) => isObj(x) && code[x.dictionary_type]).map((x) => `${x.dictionary_type}|${norm(x[code[x.dictionary_type]])}`)); // danh muc tao kem lenh nay
  await checkLists(out, readDict, extra, who);
  await checkItems(out, readDict);
  if (out.errors.length) refuse(out.errors);
  return [...cap([...new Set(out.warns)]).map((x) => `CẢNH BÁO: ${x}`), ...(out.filled.size ? [`Đã tự điền từ nội dung chứng từ và danh mục MISA: ${[...out.filled].join(", ")}. Xem giá trị trong nội dung gửi.`] : [])];
}
// MISA ASP dung chung cau truc nhung chua do: khong sua, khong chan, chi neu cho kha nghi.
export function reviewOnly(body) {
  const out = newOut();
  try { (Array.isArray(body.voucher) ? body.voucher : []).slice(0, MAX_VOUCHERS).forEach((v, i) => { if (isObj(v)) checkOne(structuredClone(v), `Chứng từ #${i + 1}`, out); }); } catch { return []; }
  return cap(out.errors, 5).map((x) => `CẢNH BÁO: ${x}`);
}

// ---- Danh muc ----
const DICT_FIELDS = new Map(Object.values(SCHEMA.dictionaries).map((d) => [String(d.dictionary_type), new Map(d.fields.map((f) => [f.name, f]))]));
export async function checkDictionaries(body, readDict, who) {
  const out = newOut(), { errors, warns } = out;
  (Array.isArray(body.dictionary) ? body.dictionary : []).forEach((x, i) => {
    if (!isObj(x)) return;
    const type = String(x.dictionary_type), at = `Danh mục #${i + 1}`, fields = DICT_FIELDS.get(type);
    if (!fields) return;
    checkTypes(x, fields, at, errors);
    if (yes(x.inactive)) warns.push(`${at}: inactive = true, bản ghi tạo ra ở trạng thái ngừng theo dõi và không chọn được khi lập chứng từ.`);
    if (type === "1") {
      if (!["is_vendor", "is_customer", "is_employee"].some((k) => yes(x[k]))) warns.push(`${at}: chưa đánh dấu là khách hàng, nhà cung cấp hay nhân viên (is_customer, is_vendor, is_employee), đối tượng sẽ không hiện trong danh sách tương ứng.`);
      if (yes(x.is_employee) && blank(x.organization_unit_id)) errors.push(`${at}: nhân viên phải có organization_unit_id (phòng ban, lấy từ cơ cấu tổ chức AMISKT:11).`);
    }
    if (type === "3") {
      const goods = num(x.inventory_item_type) !== 2;
      if (goods && blank(x.unit_id) && blank(x.unit_name)) warns.push(`${at}: hàng hóa chưa có đơn vị tính chính (unit_name), sau này không lập được chứng từ kho cho mặt hàng này.`);
      let list = x.unit_list;
      if (typeof list === "string" && list.trim()) { try { list = JSON.parse(list); } catch { list = "hong"; } }
      if (!blank(list) && !Array.isArray(list)) errors.push(`${at}: unit_list phải là danh sách đơn vị dạng JSON.`);
      else (list || []).forEach((u, j) => {
        const bad = !isObj(u) || (blank(u.unit_id) && blank(u.unit_name)) ? "chưa ghi tên đơn vị" : !["*", "/"].includes(u.exchange_rate_operator) ? 'exchange_rate_operator phải là "*" hoặc "/"' : !(num(u.convert_rate) > 0) ? "convert_rate phải lớn hơn 0" : null;
        if (bad) errors.push(`${at}: unit_list dòng ${j + 1}: ${bad}. Quy đổi sai làm sai số lượng tồn của mọi chứng từ sau này.`);
      });
    }
    if (type === "13" && num(x.project_work_type) === 1 && blank(x.parent_id)) warns.push(`${at}: hạng mục công trình chưa ghi công trình cha (parent_id).`);
    for (const [k, y] of Object.entries(x)) if (ACC_FIELD(k) && !blank(y) && typeof y !== "object") out.accounts.push({ code: String(y).trim(), at: `${at}: ${k}` });
  });
  if (errors.length) refuse(errors, "danh mục");
  await checkLists(out, readDict, new Set(), who);
  if (errors.length) refuse(errors, "danh mục");
  return cap([...new Set(warns)]).map((x) => `CẢNH BÁO: ${x}`);
}
