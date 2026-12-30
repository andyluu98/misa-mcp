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
    if (blank(v)) continue;
    const t = k === "exchange_rate" ? "decimal" : String(fields?.get(k)?.type || "").toLowerCase(); // tai lieu ghi nham ty gia cua tra lai hang mua la Int
    if (typeof v === "object") { if (/^(decimal|int|long|date)/.test(t)) errors.push(`${label}: ${k} phải là một giá trị, đang là ${Array.isArray(v) ? "danh sách" : "đối tượng"}.`); continue; }
    const why = /^decimal/.test(t) ? badNumber(v) : /^date/.test(t) ? badDate(v) : null;
    if (why) errors.push(`${label}: ${k} = ${show(JSON.stringify(v))} ${why}.`);
  }
}

// ---- Tung chung tu: dien va kiem phan khong can doc MISA ----
function round(n, decimals = 0) { const p = 10 ** decimals; return Math.round((n + Math.sign(n) * Number.EPSILON * Math.abs(n)) * p) / p; }
const vn = (n) => (Number.isFinite(n) ? Number(n.toFixed(6)).toLocaleString("vi-VN", { maximumFractionDigits: 6 }) : String(n));
const decimals = (x) => (/\.(\d+)$/.exec(String(x).trim())?.[1].length ?? 0);
// Chia `total` theo trong so. Moi phan lam tron, phan le don vao dong cuoi (dung nut phan bo cua AMIS, do 31/12/2026).
// Nhieu dong nho thi cach do co the ra so am hoac vuot tran o dong cuoi: khi do lam tron theo luy ke.
function share(total, weights, r0, caps) {
  const sum = weights.reduce((a, w) => a + w, 0);
  const plain = weights.map((w) => r0((total * w) / sum)), n = plain.length - 1;
  plain[n] = round(total - plain.slice(0, n).reduce((a, x) => a + x, 0), 2);
  if (Math.sign(plain[n]) * Math.sign(total) >= 0 && (!caps || Math.abs(plain[n]) <= Math.abs(caps[n]) + 1e-9)) return plain;
  let run = 0, done = 0;
  return weights.map((w, i) => { run += w; const upto = i === n ? total : r0((total * run) / sum), x = round(upto - done, 2); done = upto; return x; });
}

// Do that 31/12/2026: tien hang 10.000, thue suat 10%, gui tien thue 600 (va hang 0 dong, thue 100): AMIS lap, ghi so, ghi cong no dung so da gui.
const VAT_KEEP = "AMIS ghi sổ đúng số thuế đã gửi, không tính lại. Chỉ giữ khi hóa đơn ghi đúng số thuế này (giá tính thuế trừ giá đất, hàng biếu tặng, điều chỉnh thuế, tính trên chênh lệch); sai thì bỏ vat_amount_oc, vat_amount để hệ thống tự tính.";
// Canh bao ve tien: moi loai mot cau du co nhieu dong; lech nhieu nhat len truoc (bang nhau thi tong dau phieu truoc) de khong bi cat mat.
function renderMoney(list) {
  const rank = (x) => (x.off ? x.off : Infinity); // khong co so chenh (vi du ty gia hai quan): xep dau
  const groups = new Map();
  for (const x of list) { const k = `${x.label}|${x.at === x.label ? "" : "dong"}|${x.key}`; groups.set(k, [...(groups.get(k) || []), x]); }
  const one = (g) => {
    if (g.length === 1 || g[0].at === g[0].label) return g.map((x) => `${x.at}: ${x.msg}`).join(" ");
    g.sort((a, b) => rank(b) - rank(a) || 0); // dong lech nhieu nhat lam vi du
    const no = g.map((x) => x.at.slice(x.label.length).replace(/^ › dòng /, "")), off = g.reduce((a, x) => a + x.off, 0);
    return `${g[0].label}: ${g[0].key} cần kiểm tra ở ${g.length} dòng (dòng ${no.slice(0, 8).join(", ")}${no.length > 8 ? "..." : ""})${off ? `, tổng chênh ${vn(round(off, 2))}` : ""}. Dòng ${no[0]}: ${g[0].msg}`;
  };
  const top = (g) => (/^total_/.test(g[0].key) ? 0 : 1), most = (g) => Math.max(...g.map(rank));
  const order = (a, b) => { const x = most(a), y = most(b); return x === y ? top(a) - top(b) : y - x; };
  return [...groups.values()].sort(order).map(one);
}
// Cung mot cau o nhieu dong thi gop so dong.
function mergeLines(warns) {
  const seen = new Map();
  for (const w of new Set(warns)) { const m = /^(Chứng từ #\d+ › dòng )(\d+)(: [\s\S]*)$/.exec(w), k = m ? m[1] + m[3] : w; if (seen.has(k)) seen.get(k).no.push(m[2]); else seen.set(k, { m, w, no: m ? [m[2]] : [] }); }
  return [...seen.values()].map(({ m, w, no }) => (no.length > 1 ? `${m[1]}${no.slice(0, 8).join(", ")}${no.length > 8 ? `... (${no.length} dòng)` : ""}${m[3]}` : w));
}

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
  const tien = (n) => round(n, vnd ? 0 : 2);
  // Doi chieu: so nguoi dung ghi (hoac con lai tu lan xem truoc) voi so tinh lai tu dau vao. Trong muc lam tron thi giu so da ghi;
  // lech toi `hard` thi canh bao, qua thi chan. Khong bao gio im lang ghi de hay cho qua.
  const unit = vnd ? 1 : 0.01, slack = 1 + (rate === 1 || !rate ? 0 : 0.005 * rate); // quy doi tu so nguyen te da lam tron 2 so le
  const alarm = (at, key, msg, off = 0) => out.money.push({ label, at, key, msg, off }); // renderMoney gop cac dong cung loai
  const cmp = (o, k, want, at, from, { tol = 1, hard = 0, keep = "Đúng theo hóa đơn thì giữ.", fix = "" } = {}) => {
    if (blank(o[k]) || !Number.isFinite(want)) return;
    const got = num(o[k]), off = Math.abs(got - want);
    if (off <= tol + 1e-6 * Math.max(1, tol) + 1e-12 * Math.abs(want)) return;
    const msg = `${k} đang ghi ${vn(got)}, tính lại từ ${from} là ${vn(round(want, 2))}, chênh ${vn(round(off, 2))}.`;
    if (off > hard) errors.push(`${at}: ${msg} Sửa lại, hoặc bỏ ${k} để hệ thống tự tính.${fix && ` ${fix}`}`);
    else alarm(at, k, `${msg} ${keep}`, off);
  };

  // Chiet khau theo % hoa don (2) va theo so tien tren tong (3): AMIS lay dung tien chiet khau o TUNG DONG, khong tu tinh tu so o dau phieu.
  // Do that 31/12/2026: gui discount_type = 2 ma dong khong co tien chiet khau thi AMIS lap chung tu khong giam dong nao, khong bao gi.
  // Cach chia khop nut "Phan bo chiet khau" theo gia tri cua AMIS; phan le don vao dong cuoi.
  // Dong da co so thi doi chieu voi dau phieu, khong ghi de va khong bo qua.
  const discounts = () => {
    const rows = real.filter(({ d }) => val(d.amount_oc) && !yes(d.is_promotion)), typed = T.header.has("discount_type");
    const headRate = val(v.discount_rate_voucher) || val(v.discount_by_invoice_rate), names = "0 không, 1 theo mặt hàng, 2 theo % hóa đơn, 3 theo số tiền trên tổng";
    const pctSlip = (x) => (decimals(x) === 1 ? 5e-4 : 5e-5); // ty le in tren hoa don thuong da lam tron: 33,3 la 33,333
    for (const { d, at } of real) {
      const oc = val(d.amount_oc), pc = val(d.discount_rate);
      if (pc < 0 || pc > 100) errors.push(`${at}: discount_rate = ${show(d.discount_rate)} phải từ 0 tới 100.`);
      if (pc > 0 && pc < 1) alarm(at, "tỷ lệ chiết khấu dưới 1%", `discount_rate = ${show(d.discount_rate)} được hiểu là ${vn(pc)}%, không phải ${vn(pc * 100)}%.`);
      if (blank(d.discount_amount_oc)) {
        if (pc) put(d, "discount_amount_oc", tien((oc * pc) / 100), "tiền chiết khấu");
        else if (Number(v.discount_type) === 2 && headRate && val(d.discount_amount)) put(d, "discount_amount_oc", tien((oc * headRate) / 100), "tiền chiết khấu"); // so quy doi da ghi se duoc doi chieu o duoi
        else if (val(d.discount_amount)) { if (rate === 1) put(d, "discount_amount_oc", num(d.discount_amount), "tiền chiết khấu"); else errors.push(`${at}: có discount_amount nhưng thiếu discount_amount_oc (tiền chiết khấu nguyên tệ).`); }
      } else if (pc) cmp(d, "discount_amount_oc", (oc * pc) / 100, at, "discount_rate", { tol: unit + Math.abs(oc) * 5e-5, hard: unit + Math.abs(oc) * pctSlip(d.discount_rate), keep: "Tỷ lệ in trên hóa đơn đã làm tròn thì giữ." });
      const cut = val(d.discount_amount_oc);
      if (cut && (cut * oc < 0 || Math.abs(cut) > Math.abs(oc) + 1e-9)) errors.push(`${at}: tiền chiết khấu ${vn(cut)} trái dấu hoặc lớn hơn tiền hàng ${vn(oc)}.`);
    }
    const any = real.some(({ d }) => val(d.discount_amount_oc)), key = T.header.has("discount_by_invoice_rate") || (netted && val(v.discount_by_invoice_rate)) ? "discount_by_invoice_rate" : "discount_rate_voucher";
    if (rate === 1 && val(v.total_discount_amount)) put(v, "total_discount_amount_oc", num(v.total_discount_amount), "tiền chiết khấu");
    const headTotal = val(v.total_discount_amount_oc) || val(v.total_discount_amount);
    if (typed && blank(v.discount_type) && any && !headRate) put(v, "discount_type", 1);
    const kind = val(v.discount_type);
    if (![2, 3].includes(kind)) {
      if (headRate && (kind !== 1 || !any)) errors.push(`${label}: đầu phiếu có tỷ lệ chiết khấu nhưng discount_type ${blank(v.discount_type) ? "chưa ghi" : `= ${show(v.discount_type)}`}, AMIS sẽ không giảm đồng nào. Ghi discount_type (${names})${kind === 1 ? " và discount_rate ở từng dòng" : ""}.`);
      else if (headTotal && !any) errors.push(`${label}: đầu phiếu có tổng chiết khấu nhưng discount_type ${blank(v.discount_type) ? "chưa ghi" : `= ${show(v.discount_type)}`} và không dòng nào có chiết khấu, AMIS sẽ không giảm đồng nào. Ghi discount_type (${names}).`);
      else if (typed && any && !kind) alarm(label, "discount_type", `có tiền chiết khấu ở dòng nhưng discount_type ở đầu phiếu đang là không chiết khấu. Ghi 1 nếu chiết khấu theo mặt hàng.`);
      else if (kind === 1 && headRate) for (const { d, at } of rows) cmp(d, "discount_amount_oc", (num(d.amount_oc) * headRate) / 100, at, `tỷ lệ ${vn(headRate)}% ở đầu phiếu`, { tol: unit + Math.abs(num(d.amount_oc)) * pctSlip(headRate), hard: Infinity, keep: "discount_type = 1 nên AMIS lấy theo dòng, bỏ qua tỷ lệ ở đầu phiếu." });
      return;
    }
    if (!rows.length) return;
    const goods = rows.map(({ d }) => num(d.amount_oc)), sum = goods.reduce((a, x) => a + x, 0);
    if (kind === 2) {
      const pc = val(v[key]);
      if (!(pc > 0 && pc <= 100)) return void errors.push(`${label}: discount_type = 2 nhưng chưa ghi tỷ lệ chiết khấu (${key}, từ 0 tới 100). AMIS sẽ lập chứng từ không có chiết khấu.`);
      // AMIS lay so o dong. Dong bo trong thi dien theo ty le. Body mau cua MISA co phieu ghi 9% o dau ma dong 2%, nen khi moi dong deu co so rieng
      // thi chi canh bao; vua lech vua thieu dong thi khong biet y nguoi dung: chan.
      const want = (d) => (num(d.amount_oc) * pc) / 100, off = ({ d }) => Math.abs(val(d.discount_amount_oc) - want(d)) > unit + 1e-6;
      const empty = rows.filter(({ d }) => blank(d.discount_amount_oc) || (!any && !val(d.discount_amount_oc))), given = rows.filter((x) => !empty.includes(x));
      const zero = given.filter((x) => !val(x.d.discount_amount_oc) && off(x));
      if (zero.length || (empty.length && given.some(off))) return void errors.push(`${label}: discount_type = 2 (${vn(pc)}% cả hóa đơn) nhưng chiết khấu các dòng không đều nhau: ${[...zero, ...empty].length} dòng không có, dòng khác không đúng ${vn(pc)}%. Bỏ chiết khấu ở mọi dòng để hệ thống tự chia, hoặc đổi discount_type = 1.`);
      for (const { d, at } of given) cmp(d, "discount_amount_oc", want(d), at, `${key} = ${vn(pc)}% ở đầu phiếu`, { tol: unit, hard: Infinity });
      for (const { d } of empty) { d.discount_rate = pc; d.discount_amount_oc = tien(want(d)); if (!any) delete d.discount_amount; filled.add("chiết khấu từng dòng"); }
      return;
    }
    // Kieu 3. Chi don dat hang, don mua hang (20, 21) duoc ghi so tien o discount_rate_voucher ("Ty le / Tien chiet khau" theo tai lieu).
    const asMoney = ["20", "21"].includes(type);
    const fits = (t) => t > 0 && (Math.abs(headRate - t) <= unit || Math.abs((sum * headRate) / 100 - t) <= unit * rows.length + sum * pctSlip(headRate));
    if (headRate && !asMoney && !fits(headTotal)) return void errors.push(`${label}: discount_type = 3 là số tiền trên tổng, ghi ở total_discount_amount_oc; ${val(v.discount_rate_voucher) ? "discount_rate_voucher" : "discount_by_invoice_rate"} = ${vn(headRate)} là tỷ lệ${headTotal ? " và không khớp tổng đã ghi" : ""}. Bỏ trường đó, hoặc đổi discount_type = 2 nếu ý là ${vn(headRate)}%.`);
    if (rate !== 1 && blank(v.total_discount_amount_oc) && val(v.total_discount_amount)) return void errors.push(`${label}: có total_discount_amount nhưng thiếu total_discount_amount_oc (chiết khấu nguyên tệ).`);
    const total = val(v.total_discount_amount_oc) || (asMoney ? headRate : 0);
    if (asMoney && headRate && !fits(total)) errors.push(`${label}: discount_rate_voucher = ${vn(headRate)} khác total_discount_amount_oc = ${vn(total)}. Chỉ ghi một trong hai.`);
    if (any) {
      const lines = rows.reduce((a, { d }) => a + val(d.discount_amount_oc), 0);
      if (total && Math.abs(lines - total) > unit * (rows.some(({ d }) => blank(d.discount_amount_oc)) ? 1 : rows.length) + 1e-6) errors.push(`${label}: tổng chiết khấu ở đầu phiếu ${vn(total)} khác tổng chiết khấu các dòng ${vn(lines)}. Sửa lại, hoặc bỏ chiết khấu ở mọi dòng để hệ thống tự chia.`);
      return;
    }
    if (!(total > 0)) return void errors.push(`${label}: discount_type = 3 nhưng chưa ghi số tiền chiết khấu (total_discount_amount_oc). AMIS sẽ lập chứng từ không có chiết khấu.`);
    if (total > sum) return void errors.push(`${label}: tiền chiết khấu lớn hơn tiền hàng.`);
    share(total, goods, tien, goods).forEach((x, i) => { const { d } = rows[i]; d.discount_amount_oc = x; d.discount_rate = round((x / goods[i]) * 100, 2); delete d.discount_amount; });
    filled.add("chiết khấu từng dòng");
  };
  // Do that 31/12/2026: tra lai (16), giam gia (14) hang mua co truong chiet khau trong tai lieu nhung man hinh AMIS khong co cot nao: AMIS ghi so
  // du tien hang, chi lay tien thue da giam (cong no 8.637 thay vi 8.237), khong bao gi. Nen tru chiet khau vao don gia, thanh tien truoc khi gui.
  const netDiscount = (d) => {
    const cut = val(d.discount_amount_oc);
    if (cut) {
      d.amount_oc = round(num(d.amount_oc) - cut, 2); if (!blank(d.amount)) d.amount = round(num(d.amount) - val(d.discount_amount), 2);
      if (val(d.quantity)) d.unit_price = Number((d.amount_oc / num(d.quantity)).toFixed(6));
      for (const k of ["main_unit_price", "unit_price_after_tax"]) delete d[k];
      if (decimals(d.unit_price) > 2) oddPrice = true;
      cutLines++;
    }
    for (const k of ["discount_rate", "discount_amount_oc", "discount_amount"]) delete d[k];
  };
  // Phi ghi o dau phieu: AMIS chi doc phi o TUNG DONG (do that 31/12/2026: gui total_freight_amount khong kem dong thi chi phi mua hang = 0, khong bao gi).
  // Chia theo gia tri, phan le don vao dong cuoi nhu nut "Phan bo CP mua hang".
  const spreadFee = (head, line, others = []) => {
    const total = val(v[head]);
    if (!total) return;
    if (real.some(({ d }) => [line, ...others].some((k) => val(d[k])))) return;
    let rows = real.map((x) => x.d).filter((d) => val(d.amount)), by = "amount";
    if (!rows.length) { rows = real.map((x) => x.d).filter((d) => val(d.quantity)); by = "quantity"; } // hang 0 dong: chia theo so luong
    if (!rows.length) return;
    share(total, rows.map((d) => num(d[by])), round).forEach((x, i) => { rows[i][line] = x; });
    filled.add("phí mua hàng từng dòng");
  };
  // Do that 31/12/2026: nut "Phan bo" phi truoc hai quan cua AMIS ghi cung mot khoan vao HAI cho: gia tinh thue nhap khau (phi truoc HQ bang ngoai te,
  // bang tien hach toan) va gia tri nhap kho (import_charge_amount). Phi hang ve kho (freight_amount) la cot khac, khong chiu thue.
  const early = "import_charge_before_custom_amount";
  const customsFee = (d, at) => {
    const parts = [`${early}_oc`, `${early}_main_currency`], given = parts.some((k) => !blank(d[k]));
    if (given) {
      const oc = val(d[parts[0]]), main = val(d[parts[1]]), both = [rate || 0, val(d.import_charge_exchange_rate) || rate || 0].map((x) => oc * x);
      // AMIS cong hai o nay lai (do 31/12/2026). Ban MCP truoc 31/12/2026 tu dien o quy doi tu o nguyen te, chep lai ban xem truoc do la tinh hai lan.
      if (oc > 0 && main > 0 && both.some((x) => Math.abs(main - x) <= x / 100 + 1)) errors.push(`${at}: phí trước hải quan ghi ở cả ${parts[0]} (${vn(oc)}) và ${parts[1]} (${vn(main)}), quy đổi gần bằng nhau. AMIS cộng hai ô lại nên phí và thuế sẽ tính hai lần. Có phải cùng một khoản không: đúng thì bỏ ${parts[1]} và import_charge_amount; là hai khoản khác nhau thì cộng lại, ghi chung vào ${parts[1]}.`);
      else if (oc > 0 && main > 0) alarm(at, "phí trước hải quan ghi hai ô", `phí trước hải quan ghi ở cả ${parts[0]} (${vn(oc)}) và ${parts[1]} (${vn(main)}). AMIS cộng hai ô lại; cùng một khoản thì bỏ một ô.`);
      const all = round(val(d[parts[0]]) * (rate || 0)) + val(d[parts[1]]);
      if (blank(d.import_charge_amount)) { if (all) put(d, "import_charge_amount", all, "phí trước hải quan"); }
      else cmp(d, "import_charge_amount", all, at, "phí trước hải quan tính thuế; phí không chịu thuế nhập khẩu thì ghi ở freight_amount", { tol: slack, hard: Infinity, keep: "Hai khoản khác nhau thì giữ." });
    } else if (val(d.import_charge_amount)) put(d, parts[1], num(d.import_charge_amount), "phí trước hải quan");
  };
  // Hang nhap khau: dien FOB, gia tinh thue, thue nhap khau, thue tieu thu dac biet, tra ve gia tinh thue GTGT (tien hach toan).
  // Cong thuc va tai khoan doc tu man hinh AMIS 31/12/2026: gia tinh thue NK = (FOB + phi truoc hai quan nguyen te) x TY GIA HAI QUAN + phi bang tien
  // hach toan; GTGT tinh tren (gia tinh thue + thue NK + TTDB). Tien hang, gia tri nhap kho van theo ty gia hach toan.
  // To khai hai quan co the khac cong thuc (tri gia hai quan ap, lam tron): lech vua thi canh bao, lech qua lon thi chan.
  const importTax = (d, at) => {
    const net = val(d.amount) - val(d.discount_amount), netOc = val(d.amount_oc) - val(d.discount_amount_oc);
    put(d, "import_charge_exchange_rate", v.exchange_rate);
    const hq = val(d.import_charge_exchange_rate) || rate || 0, same = hq === rate;
    const gap = rate ? Math.abs(hq / rate - 1) : 0;
    if (gap > 0.5) errors.push(`${at}: tỷ giá hải quan (import_charge_exchange_rate) đang ghi ${vn(hq)}, lệch quá 50% so với tỷ giá hạch toán ${vn(rate)}. Thuế nhập khẩu, thuế GTGT sẽ sai theo. Sửa lại, hoặc bỏ trống để dùng tỷ giá hạch toán.`);
    else if (gap > 0.1) alarm(at, "import_charge_exchange_rate", `tỷ giá hải quan (import_charge_exchange_rate) đang ghi ${vn(hq)}, lệch ${vn(round(gap * 100, 1))}% so với tỷ giá hạch toán ${vn(rate)}. Thuế nhập khẩu, thuế GTGT đang tính theo tỷ giá hải quan này, kiểm tra lại với tờ khai.`);
    const byThis = "Thuế nhập khẩu, thuế GTGT đang tính theo số này; chỉ giữ khi đúng tờ khai hải quan.", wide = (x, k) => ({ hard: num(d[k]) > x ? Infinity : Math.abs(x) / 5, keep: byThis }); // hai quan co the ap tri gia cao hon gia mua, hang mau 0 dong van chiu thue
    put(d, "fob_amount_oc", tien(netOc), "giá FOB");
    const fob = same && Math.abs(num(d.fob_amount_oc) - netOc) < 1e-9 ? net : round(num(d.fob_amount_oc) * hq);
    cmp(d, "fob_amount_oc", netOc, at, "tiền hàng trừ chiết khấu", { tol: unit, ...wide(netOc, "fob_amount_oc") });
    put(d, "fob_amount", fob, "giá FOB"); cmp(d, "fob_amount", fob, at, "giá FOB nguyên tệ và tỷ giá hải quan", { tol: slack, ...wide(fob, "fob_amount") });
    const price0 = num(d.fob_amount) + round(val(d[`${early}_oc`]) * hq) + val(d[`${early}_main_currency`]);
    put(d, "import_tax_rate_price", price0, "giá tính thuế nhập khẩu"); cmp(d, "import_tax_rate_price", price0, at, "giá FOB cộng phí trước hải quan", { tol: slack, ...wide(price0, "import_tax_rate_price") });
    const price = num(d.import_tax_rate_price);
    if (net >= 0) for (const k of ["import_tax_amount", "special_consume_tax_amount", "environmental_tax_amount", "import_tax_amount_oc", "special_consume_tax_amount_oc", "environmental_tax_amount_oc"]) if (val(d[k]) < 0) errors.push(`${at}: ${k} = ${vn(num(d[k]))}, thuế không được âm.`);
    for (const k of ["import_tax", "special_consume_tax", "environmental_tax"]) if (blank(d[`${k}_amount`]) && val(d[`${k}_amount_oc`]) && rate) put(d, `${k}_amount`, round(num(d[`${k}_amount_oc`]) * rate), "thuế nhập khẩu");
    if (blank(d.import_tax_rate) && blank(d.import_tax_amount)) warns.push(`${at}: hàng nhập khẩu chưa ghi thuế suất thuế nhập khẩu (import_tax_rate). Miễn thuế thì ghi 0.`);
    for (const [k, base] of [["import_tax", () => price], ["special_consume_tax", () => price + val(d.import_tax_amount)], ["environmental_tax", null]]) {
      const pc = val(d[`${k}_rate`]);
      if (pc > 0 && pc < 1) { errors.push(`${at}: ${k}_rate = ${show(d[`${k}_rate`])}: ghi theo phần trăm, ví dụ 5 hoặc 10, không ghi 0.05.`); continue; }
      if (pc < 0) errors.push(`${at}: ${k}_rate không được âm.`);
      if (blank(d[`${k}_rate`]) && blank(d[`${k}_amount`])) continue;
      if (base && !blank(d[`${k}_rate`])) {
        const want = round((base() * pc) / 100);
        put(d, `${k}_amount`, want, "thuế nhập khẩu"); cmp(d, `${k}_amount`, want, at, `${k}_rate = ${vn(pc)}% trên giá tính thuế`, {
          hard: num(d[`${k}_amount`]) > want ? Math.max(10, want / 10, price - want) : Math.max(10, want / 10), // cao hon: co the co thue bo sung, thue tuyet doi
          keep: "Chỉ giữ khi đúng tờ khai hải quan, ví dụ có thuế bổ sung, thuế tuyệt đối.", fix: `Thuế tuyệt đối thì giữ ${k}_amount, bỏ ${k}_rate. Hải quan áp giá tính thuế khác thì ghi giá đó vào import_tax_rate_price.` });
      }
      if (rate && T.detail.has(`${k}_amount_oc`)) { const oc = val(d[`${k}_amount`]) / rate; if (base) put(d, `${k}_amount_oc`, tien(oc), "thuế nhập khẩu"); cmp(d, `${k}_amount_oc`, oc, at, `${k}_amount và tỷ giá`, { tol: unit }); }
      if (base && val(d[`${k}_amount`])) put(d, `${k}_account`, k === "import_tax" ? "3333" : "3332", "tài khoản thuế nhập khẩu");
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
  let cutLines = 0, oddPrice = false;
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
      if (blank(d[OC])) put(d, OC, goodsType && q && p >= 0 ? tien(q * p) : !blank(d[A]) && rate === 1 ? num(d[A]) : undefined, "thành tiền");
      if (blank(d[A]) && !blank(d[OC]) && rate) put(d, A, round(num(d[OC]) * rate), "thành tiền");
      if (blank(d[OC]) && blank(d[A]) && (!goodsType || (trade && coded))) (goodsType ? warns : errors).push(`${at}: chưa ghi số tiền (${goodsType ? `${P} hoặc ${OC}` : OC}). MISA hiểu là 0 đồng.`);
      else if (blank(d[OC]) && !blank(d[A])) errors.push(`${at}: có ${A} nhưng thiếu ${OC} (số tiền nguyên tệ). MISA hiểu là 0.`);
      else if (rate && num(d[OC]) !== 0 && !blank(d[A]) && type !== "6" && Math.abs(num(d[OC]) * rate - num(d[A])) > slack + 1e-6) errors.push(`${at}: ${A} không bằng ${OC} nhân tỷ giá ${show(v.exchange_rate, 20)}: đang ghi ${vn(num(d[A]))}, tính lại là ${vn(round(num(d[OC]) * rate))}. Sửa lại, hoặc bỏ trống ${A} để hệ thống tự tính.`);
    } else if (blank(d[A]) && q && p > 0) put(d, A, round(q * p), "thành tiền");
    const own = OC && !blank(d[OC]) ? num(d[OC]) : num(d[A]);
    if (goodsType && q && blank(d[P]) && own > 0 && T.detail.has(P)) put(d, P, Number((own / q).toFixed(6)), "đơn giá");
    if (goodsType && q && p > 0 && own >= 0 && !yes(d.is_promotion) && !Object.keys(d).some((k) => /^panel_/.test(k) && val(d[k]))) {
      // Don gia tinh nguoc tu thanh tien da lam tron thi cho lech theo so le cua don gia.
      const off = Math.abs(q * p - own), k = decimals(d[P]), tol = (OC ? unit : 1) + (k ? q * 0.5 * 10 ** -k : 0);
      if (off > tol + 1e-6 * Math.max(1, tol)) {
        const msg = `thành tiền không bằng số lượng nhân đơn giá, MISA ghi sổ theo thành tiền: đang ghi ${vn(own)}, tính lại là ${vn(round(q * p, 2))}, chênh ${vn(round(off, 2))}. Sai thì bỏ ${OC ? `${OC}, ` : ""}${A} để hệ thống tự tính.`;
        if (trade && off > Math.max(0.01 * Math.max(q * p, own), q * 0.5 * 10 ** -k)) errors.push(`${at}: ${msg}`); // don gia in tren hoa don co the da lam tron ve dong
        else alarm(at, "thành tiền", msg, off);
      }
    }
    // Do that 31/12/2026: dong khuyen mai co thanh tien thi chung tu AMIS hien tong KHONG gom dong do, nhung cong no van tang du ca dong.
    const gift = own || val(d.vat_amount_oc) || val(d.vat_amount);
    if (yes(d.is_promotion) && trade && gift) {
      const msg = `hàng khuyến mại (is_promotion) nhưng có ${own ? "thành tiền" : "tiền thuế"} ${vn(gift)}: AMIS không tính dòng này vào tổng thanh toán${trade.pay ? " nhưng vẫn ghi vào công nợ" : ""}. Hàng cho không thì ghi unit_price, amount_oc, amount, tiền thuế bằng 0; có thu tiền hoặc có thuế thì bỏ is_promotion, khi đó tiền thuế ghi vào công nợ khách hàng; công ty tự chịu thuế thì để kế toán hạch toán riêng.`;
      if (trade.pay) errors.push(`${at}: ${msg}`); else alarm(at, "is_promotion", msg);
    }
    if (["7", "10", "12", "13", "16", "17", "18"].includes(type) && coded && q && !own && !yes(d.is_promotion)) free.push(i + 1);

    // Chung tu lam thay doi so luong ton ma khong co so luong: tien vao so, so luong thi khong.
    const valueOnly = Number(d.inventory_item_type) === 2 || yes(v.is_adjust_value) || ["2016", "2027"].includes(String(v.reftype));
    if (coded && !q && !valueOnly && ["7", "8", "9", "12", "13", "16", "18", "20", "21"].includes(type)) out.needQty.push({ d, at }); // dich vu thi khong can: tinh chat hang doc o buoc 2
    if (q < 0 && ["7", "8", "9", "13", "18"].includes(type)) warns.push(`${at}: số lượng âm, tồn kho sẽ thay đổi ngược chiều.`);

  }
  if (trade) discounts();
  if (netted && val(v.total_discount_amount_oc)) { // doi chieu truoc khi tru vao don gia, sau do khong con dau vet
    const lines = real.reduce((a, { d }) => a + val(d.discount_amount_oc), 0);
    if (lines && val(v.total_discount_amount) && Math.abs(lines * rate - num(v.total_discount_amount)) > slack * Math.max(1, real.length) + 1e-6) errors.push(`${label}: total_discount_amount đang ghi ${vn(num(v.total_discount_amount))}, chiết khấu các dòng quy đổi là ${vn(round(lines * rate))}. Sửa lại, hoặc bỏ tổng để hệ thống tự tính.`);
    if (lines && Math.abs(lines - num(v.total_discount_amount_oc)) > unit * Math.max(1, real.length) + 1e-6) errors.push(`${label}: tổng chiết khấu ở đầu phiếu ${vn(num(v.total_discount_amount_oc))} khác tổng chiết khấu các dòng ${vn(round(lines, 2))}. Sửa lại, hoặc bỏ tổng để hệ thống tự tính.`);
  }
  if (type === "18") {
    for (const k of ["total_freight_amount", "total_custom_before_amount"]) if (val(v[k]) < 0) errors.push(`${label}: ${k} = ${vn(num(v[k]))}, phí không được âm.`);
    for (const { d, at } of real) for (const k of ["freight_amount", "import_charge_amount", `${early}_oc`, `${early}_main_currency`]) if (val(d[k]) < 0 && val(d.amount) >= 0) errors.push(`${at}: ${k} = ${vn(num(d[k]))}, phí không được âm vì sẽ làm giảm giá trị nhập kho.`);
    spreadFee("total_freight_amount", "freight_amount");
    if (importing) { spreadFee("total_custom_before_amount", "import_charge_amount", [`${early}_oc`, `${early}_main_currency`]); for (const { d, at } of real) customsFee(d, at); }
    else if (val(v.total_custom_before_amount)) errors.push(`${label}: total_custom_before_amount là phí trước hải quan, chỉ dùng cho hàng nhập khẩu (reftype 318 tới 328). Mua trong nước thì ghi total_freight_amount.`);
  }
  for (const { d, at } of real) {
    if (type === "19") continue;
    if (trade) {
      // Chiet khau quy doi
      if (!blank(d.discount_amount_oc) && rate) { const want = round(val(d.discount_amount_oc) * rate); put(d, "discount_amount", want, "tiền chiết khấu"); cmp(d, "discount_amount", want, at, "discount_amount_oc và tỷ giá", { tol: slack }); }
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
        const want = tax === null ? ((val(d.amount_oc) - val(d.discount_amount_oc)) * r) / 100 : rate ? (base * r) / 100 / rate : 0, vnWant = (base * r) / 100;
        // Hoa don co the ghi thue khac thue suat nhan tien hang (tru gia dat, bieu tang, dieu chinh thue): chi co mot trong hai so thi so kia tinh tu so da ghi.
        if (trade && rate && blank(d.vat_amount_oc) && !blank(d.vat_amount) && Math.abs(num(d.vat_amount) - vnWant) > slack) put(d, "vat_amount_oc", tien(num(d.vat_amount) / rate), "tiền thuế");
        put(d, "vat_amount_oc", tien(want), "tiền thuế");
        const own = trade && Math.abs(num(d.vat_amount_oc) - want) > unit;
        if (rate && own) put(d, "vat_amount", round(num(d.vat_amount_oc) * rate), "tiền thuế");
        if (rate) put(d, "vat_amount", rate === 1 || !trade ? round(val(d.vat_amount_oc) * rate) : round((base * r) / 100), "tiền thuế");
        if (trade) {
          const from = `thuế suất ${show(vr === -3 ? d.other_vat_rate : d.vat_rate)}%`, goods = val(d.amount_oc) - val(d.discount_amount_oc), oc = val(d.vat_amount_oc), was = errors.length;
          cmp(d, "vat_amount", oc * rate, at, "vat_amount_oc và tỷ giá", { tol: rate === 1 ? 1 : slack * Math.max(1.2, real.length) });
          if (importing) {
            const loose = (w, u) => ({ hard: Math.max(10 * u, Math.abs(w) / 10), keep: "Chỉ giữ khi đúng tờ khai hải quan.", fix: "Hải quan áp giá tính thuế khác thì ghi giá đó vào import_tax_rate_price." });
            cmp(d, "vat_amount_oc", want, at, from, { tol: unit, ...loose(want, unit) });
            if (rate !== 1) cmp(d, "vat_amount", vnWant, at, from, { tol: slack, ...loose(vnWant, 1) });
          } else if (!r) cmp(d, "vat_amount_oc", 0, at, vr === 0 ? "thuế suất 0%" : "dòng không chịu thuế", { tol: 1e-9, fix: "Có thuế thì ghi đúng vat_rate." });
          else if (goods && oc * goods < 0) errors.push(`${at}: vat_amount_oc đang ghi ${vn(oc)}, trái dấu với tiền hàng ${vn(goods)}. Sửa lại, hoặc bỏ vat_amount_oc, vat_amount để hệ thống tự tính.`);
          else if (goods && Math.abs(oc) > Math.abs(goods) + unit) errors.push(`${at}: vat_amount_oc đang ghi ${vn(oc)}, lớn hơn tiền hàng ${vn(goods)}. Sửa lại, hoặc bỏ vat_amount_oc, vat_amount để hệ thống tự tính.`);
          else {
            const keep = VAT_KEEP;
            cmp(d, "vat_amount_oc", want, at, `${from} nhân tiền hàng`, { tol: unit, hard: Infinity, keep });
            if (rate !== 1 && errors.length === was && !own) cmp(d, "vat_amount", vnWant, at, `${from} nhân tiền hàng`, { tol: slack * 1.2, hard: Infinity, keep });
          }
        }
      }
    } else if (importing) importTax(d, at);
    else if (val(d.vat_amount) > 0) warns.push(`${at}: có tiền thuế nhưng chưa ghi vat_rate, bảng kê thuế sẽ thiếu thuế suất.`);
    if (trade && blank(d.vat_rate) && rate && val(d.vat_amount_oc)) { put(d, "vat_amount", round(num(d.vat_amount_oc) * rate), "tiền thuế"); cmp(d, "vat_amount", num(d.vat_amount_oc) * rate, at, "vat_amount_oc và tỷ giá", { tol: slack }); }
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
    if (cutLines) { warns.push(`${label}: AMIS không có cột chiết khấu trên chứng từ ${T.title.toLowerCase()} và sẽ bỏ qua chiết khấu, nên hệ thống đã trừ chiết khấu thẳng vào đơn giá, thành tiền của ${cutLines} dòng.${oddPrice ? " AMIS hiện đơn giá 2 số lẻ và giữ nguyên thành tiền; đừng sửa ô số lượng, đơn giá trên chứng từ vì AMIS sẽ tính lại từ đơn giá đã làm tròn." : ""}`); for (const k of ["total_sale_amount", "total_discount_amount"]) for (const x of ["", "_oc"]) delete v[k + x]; }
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
    if (ref) for (const { d, at } of real) {
      const want = val(d.amount) - val(d.discount_amount) + ["import_tax_amount", "special_consume_tax_amount", "environmental_tax_amount", "import_charge_amount", "freight_amount"].reduce((a, k) => a + val(d[k]), 0);
      if (want) put(d, "inward_amount", want, "giá trị nhập kho");
      cmp(d, "inward_amount", want, at, "tiền hàng, chiết khấu, thuế và phí của dòng", {});
    }
    // Do that 31/12/2026: phieu trong nuoc khong co cot thue TTDB; gui kem thi gia tri nhap kho tang ma khong co but toan thue.
    const foreign = ["special_consume_tax_rate", "special_consume_tax_amount", "special_consume_tax_amount_oc", "environmental_tax_amount", "environmental_tax_amount_oc", "import_charge_amount", `${early}_oc`, `${early}_main_currency`];
    if (ref && !importing) for (const { d, at } of real) { const k = foreign.find((x) => val(d[x])); if (k) errors.push(`${at}: ${k} chỉ dùng cho hàng nhập khẩu (reftype 318 tới 328). Phiếu mua trong nước không có cột này: AMIS tăng giá trị nhập kho mà không ghi sổ khoản đó. Thuế nằm trong giá mua thì cộng vào đơn giá; phí thì ghi freight_amount.`); }
    if (!importing && real.some(({ d }) => val(d.import_tax_rate) || val(d.import_tax_amount))) errors.push(at0(`có thuế nhập khẩu nhưng reftype ${show(v.reftype, 10)} là "${ref}". Dùng mã mua hàng nhập khẩu (318 tới 322, 324 tới 328).`));
  }
  if (type === "18") {
    // Do that 31/12/2026: so nhat ky chung khong co but toan nao cho freight_amount, import_charge_amount; chi gia tri ton kho tang.
    if (real.some(({ d }) => val(d.freight_amount) || val(d.import_charge_amount))) warns.push(at0(`phí mua hàng ở đây chỉ cộng vào giá trị ${moves ? "nhập kho" : "hàng"}${importing ? " (phí trước hải quan vào cả giá tính thuế)" : ""}, AMIS không ghi sổ khoản phí và không ghi nợ bên thu phí. Phải có chứng từ Mua dịch vụ (loại 17, is_freight_service = true, Nợ ${moves ? "15x" : "tài khoản chi phí"}, đúng nhà cung cấp thu phí) cho cùng số tiền, chưa có thì gửi thêm.`));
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
    // Tong tien: AMIS tinh lai tu cac dong nen chi canh bao. Chiet khau, phi: dau phieu va dong mau thuan thi khong biet so nao dung.
    // So quy doi: ke toan hay lay tong nguyen te nhan ty gia, moi dong lech toi nua xu nhan ty gia. Tong thanh toan gom ba khoan nen cho gap doi.
    const tight = /discount|freight|custom_before/.test(k), money3 = /^total_amount/.test(k) ? 2 : 1, step = (/_oc$/.test(k) ? unit : /^total_(amount|sale|vat|discount)/.test(k) ? slack : 1) * money3 * Math.max(1, real.length) + 1e-6;
    const name = names[k.replace(/_oc$/, "")] || "tổng giá trị", off = blank(v[k]) ? 0 : Math.abs(num(v[k]) - x);
    const msg = () => `${k} (${name}) ở đầu phiếu không bằng tổng các dòng: đang ghi ${vn(num(v[k]))}, các dòng cộng lại ${vn(round(x, 2))}, chênh ${vn(round(off, 2))}.`;
    if (off > step) { if (tight) errors.push(`${label}: ${msg()}`); else alarm(label, k, msg(), off); }
    for (const sk of ["sa_invoice", "pu_invoice"]) if (isObj(v[sk]) && !blank(v[sk][k]) && Math.abs(num(v[sk][k]) - x) > step) alarm(label, `${k} ${sk}`, `${sk}: ${k} đang ghi ${vn(num(v[sk][k]))}, các dòng cộng lại ${vn(round(x, 2))}.`);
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
  for (const { d, at } of out.needQty) if (!service.get(d)) errors.push(noQty(d, at));
  for (const { d, at } of out.needStock) if (!service.get(d) && [d.stock_id, d.stock_code].every(blank) && (!blank(d.inventory_item_code) || !blank(d.inventory_item_id))) warns.push(`${at} (${show(d.inventory_item_code || d.inventory_item_id)}): chưa ghi kho (stock_code) nên không biết tồn kho nào thay đổi.`);
  for (const { lines, label, why } of out.noStock) if (lines.some(({ d }) => service.get(d) === false)) warns.push(`${label}: ${why} nên tồn kho KHÔNG thay đổi. Cần đổi tồn thì sửa lại, hoặc lập phiếu kho riêng.`);
}

const noQty = (d, at) => `${at} (${show(d.inventory_item_code || d.inventory_item_id)}): chưa ghi số lượng (quantity). MISA hiểu là 0.`;
const MAX = 10, MAX_VOUCHERS = 1000;
const cap = (l, n = MAX) => [...l.slice(0, n), ...(l.length > n ? [`... và ${l.length - n} mục khác`] : [])];
const newOut = () => ({ errors: [], money: [], warns: [], filled: new Set(), accounts: [], people: [], stocks: [], banks: [], items: [], needStock: [], needQty: [], noStock: [] });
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
  return [...cap([...renderMoney(out.money), ...mergeLines(out.warns)]).map((x) => `CẢNH BÁO: ${x}`), ...(out.filled.size ? [`Đã tự điền từ nội dung chứng từ và danh mục MISA: ${[...out.filled].join(", ")}. Xem giá trị trong nội dung gửi.`] : [])];
}
// MISA ASP dung chung cau truc nhung chua do: khong sua, khong chan, chi neu cho kha nghi.
export function reviewOnly(body) {
  const out = newOut();
  try { (Array.isArray(body.voucher) ? body.voucher : []).slice(0, MAX_VOUCHERS).forEach((v, i) => { if (isObj(v)) checkOne(structuredClone(v), `Chứng từ #${i + 1}`, out); }); } catch { return []; }
  out.errors.push(...out.needQty.map(({ d, at }) => noQty(d, at)));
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
