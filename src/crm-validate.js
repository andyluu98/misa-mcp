// Kiem noi dung truoc khi ghi AMIS CRM va doc ket qua tung dong sau khi ghi. Bang truong: src/crm-schema.json, sinh boi scripts/build-crm-schema.py tu AMISCRM.json.
// Chi bao trong ban xem truoc, khong chan: tai lieu CRM khong danh dau truong nao bat buoc khi them moi va chua doi chieu voi CRM that.
import { readFileSync } from "node:fs";

export const CRM_SCHEMA = JSON.parse(readFileSync(new URL("./crm-schema.json", import.meta.url), "utf8"));
const LISTS = { products: "Products", contacts: "Contacts", customers: "Customers", saleorders: "SaleOrders", stocks: "Stocks" };
const NAME = { Products: ["product_code", "product_name"], Contacts: ["contact_code", "contact_name"], Customers: ["account_number", "account_name"], SaleOrders: ["sale_order_no", "account_name"], Stocks: ["stock_code", "stock_name"] };
const ITEMS = "sale_order_product_mappings";
const MAX_MSGS = 60, MAX_BATCH = 100, TOL = 1;

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v) => v === undefined || v === null || (typeof v === "string" && !v.trim());
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
const show = (v, n = 40) => { const t = String(typeof v === "string" ? v : JSON.stringify(v)).replace(/[\x00-\x1F\x7F]/g, " "); return t.length > n ? t.slice(0, n) + "…" : t; };
const near = (a, b) => Math.abs(a - b) <= TOL;

export function crmRoute(path) {
  const m = /^\/amiscrm\/v1\/([a-z]+)(\/product_ledger)?\/*$/i.exec(String(path)), res = m && LISTS[m[1].toLowerCase()];
  return res ? { res, ledger: !!m[2] } : null;
}

// Ngay ISO, co the kem gio. "30/12/2026" doc sai duoc thanh ngay khac nen bao loi.
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}([T ]|$)/.test(v.trim()) && !Number.isNaN(Date.parse(v.trim().replace(" ", "T")));
function typeProblem(f, v) {
  switch (f.type) {
    case "Integer": return Number.isInteger(num(v)) ? null : `phải là số nguyên (đang là ${show(v)})`;
    case "Decimal": return Number.isNaN(num(v)) ? `phải là số, không dấu phân cách hàng nghìn, phần lẻ dùng dấu chấm (đang là ${show(v)})` : null;
    case "Boolean": return typeof v === "boolean" ? null : `phải là true hoặc false (đang là ${show(v)})`;
    case "DateTime": return isDate(v) ? null : `phải là ngày dạng 2026-12-30T00:00:00 (đang là ${show(v)})`;
    case "String": return typeof v === "object" ? "phải là chuỗi, không phải đối tượng hay danh sách" : null;
    default: return null;
  }
}
function checkFields(o, fields, L, out) {
  const la = [];
  for (const [k, v] of Object.entries(o)) {
    const f = fields.find((x) => x.name === k);
    if (!f) { if (!/^custom_field\d+$/.test(k) && k !== "id") la.push(show(k)); continue; }
    if (empty(v) || k === ITEMS) continue;
    const p = typeProblem(f, v);
    if (p) out.errors.push(`${L}: ${k} ${p}.`);
    else if (f.enum && !f.enum.includes(String(v).normalize("NFC").trim())) out.warnings.push(`${L}: ${k} = "${show(v)}" không có trong danh sách của tài liệu (${f.enum.join(", ")}).`);
  }
  if (la.length) out.warnings.push(`${L}: trường không có trong tài liệu CRM: ${la.slice(0, 10).join(", ")}. CRM có thể bỏ qua mà không báo; kiểm tra lại cách viết.`);
}

// Tai lieu tu mau thuan: cong thuc ghi "Tong tien = Thanh tien - Chiet khau + Thue", con vi du chinh thuc thi Thanh tien DA tru chiet khau. Khop mot trong hai la duoc.
function checkMoney(o, L, out) {
  const l = o[ITEMS], T = (k) => num(o[k]);
  if (!Array.isArray(l)) { if (l !== undefined && l !== null) out.errors.push(`${L}: ${ITEMS} phải là danh sách dòng hàng.`); return; }
  const sum = { total: 0, tax: 0, discount: 0, to_currency: 0 }, du = { total: true, tax: true, discount: true, to_currency: true };
  l.forEach((d, i) => {
    const D = `${L}, dòng hàng ${i + 1}`;
    if (!isObj(d)) return void out.errors.push(`${D}: không phải đối tượng JSON.`);
    checkFields(d, CRM_SCHEMA.Item, D, out);
    if (empty(d.product_code)) out.warnings.push(`${D}: chưa có product_code (mã hàng hóa).`);
    if (empty(d.amount)) out.warnings.push(`${D}: chưa có amount. Trên CRM, amount là SỐ LƯỢNG, không phải thành tiền.`);
    const [price, amount, money, total, tax, discount] = [d.price, d.amount, d.to_currency, d.total, d.tax ?? 0, d.discount ?? 0].map(num);
    if (![price, amount, money].some(Number.isNaN) && empty(d.price_after_tax) && !near(money, price * amount) && !near(money, price * amount - discount)) out.warnings.push(`${D}: to_currency ${money} khác price x amount = ${price * amount}${discount ? ` (kể cả khi trừ chiết khấu ${discount})` : ""}.`);
    if (![money, total, tax, discount].some(Number.isNaN) && !near(total, money - discount + tax) && !near(total, money + tax)) out.warnings.push(`${D}: total ${total} không khớp thành tiền ${money}, chiết khấu ${discount}, thuế ${tax}.`);
    for (const k of Object.keys(sum)) { const n = num(d[k]); if (Number.isNaN(n)) { if (!["tax", "discount"].includes(k) || !empty(d[k])) du[k] = false; } else sum[k] += n; }
    return undefined;
  });
  if (!l.length) return;
  for (const [k, from] of [["total_summary", "total"], ["sale_order_amount", "total"], ["tax_summary", "tax"], ["discount_summary", "discount"], ["to_currency_summary", "to_currency"]]) {
    if (du[from] && !Number.isNaN(T(k)) && Math.abs(T(k) - sum[from]) > Math.max(TOL, l.length)) out.errors.push(`${L}: ${k} = ${T(k)} khác tổng ${from} của các dòng hàng = ${sum[from]}.`);
  }
  if (empty(o.sale_order_amount)) out.warnings.push(`${L}: chưa có sale_order_amount (giá trị đơn hàng). Tài liệu không nói CRM tự tính từ dòng hàng${du.total ? `; tổng các dòng là ${sum.total}` : ""}.`);
}

const cap = (out) => {
  for (const k of ["errors", "warnings"]) if (out[k].length > MAX_MSGS) out[k] = [...out[k].slice(0, MAX_MSGS), `... và ${out[k].length - MAX_MSGS} mục khác`];
  return { ok: !out.errors.length, ...out };
};
// undefined = khong phai lenh ghi CRM trong tai lieu.
export function validateCrmWrite(method, path, body) {
  const r = crmRoute(path), out = { errors: [], warnings: [] };
  if (!r || !["POST", "PUT", "DELETE"].includes(method)) return undefined;
  if (!Array.isArray(body) || !body.length) { out.errors.push(`Body phải là mảng ${method === "DELETE" ? "ID, ví dụ [123, 456]" : "các bản ghi, kể cả khi chỉ có một bản ghi"}.`); return cap(out); }
  if (body.length > MAX_BATCH) out.warnings.push(`${body.length} bản ghi trong một lệnh: tài liệu CRM không nêu giới hạn lô ghi. Nên chia tối đa ${MAX_BATCH} bản ghi mỗi lệnh.`);
  const seen = new Set(), dup = (v, L, what) => { const k = `${what} ${String(v).trim().toLowerCase()}`; if (seen.has(k)) out.errors.push(`${L}: ${what} trùng với bản ghi khác trong cùng lệnh.`); seen.add(k); };
  if (method === "DELETE") {
    body.forEach((v, i) => { if (!["string", "number"].includes(typeof v) || !/^[\w-]+$/.test(String(v))) out.errors.push(`Mục ${i + 1}: phải là ID bản ghi (đang là ${show(v)}).`); else dup(v, `Mục ${i + 1}`, "ID"); });
    out.warnings.push("Xóa trên CRM: tài liệu không nói có khôi phục được hay không, và chỉ trả một kết quả chung cho cả lô.");
    return cap(out);
  }
  const [code, name] = NAME[r.res];
  body.forEach((o, i) => {
    const L = `Bản ghi ${i + 1}`;
    if (!isObj(o)) return void out.errors.push(`${L}: phải là đối tượng JSON.`);
    if (r.ledger) {
      for (const k of ["product_code", "stock_code"]) if (typeof o[k] !== "string" || !o[k].trim()) out.errors.push(`${L}: thiếu ${k} (bắt buộc, dạng chuỗi).`);
      if (Number.isNaN(num(o.quantity))) out.errors.push(`${L}: quantity bắt buộc và phải là số (đang là ${show(o.quantity ?? null)}).`);
      else if (num(o.quantity) < 0) out.warnings.push(`${L}: quantity âm.`);
      const la = Object.keys(o).filter((k) => !["product_code", "stock_code", "quantity"].includes(k));
      if (la.length) out.warnings.push(`${L}: trường không có trong tài liệu: ${la.slice(0, 10).map((k) => show(k)).join(", ")}.`);
      dup(`${o.product_code}|${o.stock_code}`, L, "mã hàng và mã kho");
      return undefined;
    }
    if (method === "PUT") {
      if (empty(o.id)) out.errors.push(`${L}: thiếu id. Sửa bản ghi phải ghi đúng ID trên CRM.`); else dup(o.id, L, "id");
      const trong = Object.keys(o).filter((k) => empty(o[k]) || (Array.isArray(o[k]) && !o[k].length));
      if (trong.length) out.warnings.push(`${L}: ${trong.slice(0, 10).map((k) => show(k)).join(", ")} gửi rỗng, CRM có thể xóa trắng dữ liệu đang có. Không định xóa thì bỏ hẳn trường đó.`);
      if (o[ITEMS] !== undefined) out.warnings.push(`${L}: tài liệu không nói ${ITEMS} được ghép thêm hay THAY TOÀN BỘ dòng hàng cũ. Gửi đủ mọi dòng cần giữ, rồi đọc lại đơn hàng sau khi ghi.`);
      if (Object.keys(o).length === 1 && !empty(o.id)) out.warnings.push(`${L}: chỉ có id, không có trường nào để sửa.`);
    } else {
      if (!empty(o.id)) out.warnings.push(`${L}: thêm mới không cần id. Muốn sửa bản ghi có sẵn thì dùng PUT.`);
      if (r.res === "SaleOrders" ? empty(o.account_name) : empty(o[name])) out.warnings.push(`${L}: chưa có ${name}${r.res === "SaleOrders" ? " (MÃ khách hàng, không phải tên)" : ""}. Tài liệu không ghi trường này bắt buộc nhưng bản ghi sẽ khó dùng nếu thiếu.`);
      if (!empty(o[code])) out.warnings.push(`${L}: tài liệu không nói CRM làm gì khi ${code} đã có (báo lỗi, ghi đè hay tạo trùng). Tra mã này trước khi gửi.`);
    }
    if (!empty(o[code])) dup(o[code], L, code);
    checkFields(o, CRM_SCHEMA[r.res], L, out);
    if (r.res === "SaleOrders") checkMoney(o, L, out);
    return undefined;
  });
  if (method === "PUT") return { ...cap(out), ghi_chu: "Tài liệu CRM: chỉ truyền id và các trường cần sửa. Trường không gửi được hiểu là giữ nguyên." };
  if (r.ledger) return { ...cap(out), ghi_chu: "quantity là số tồn theo đơn vị tính chính. Tài liệu không nói rõ số này THAY số tồn đang có hay CỘNG thêm: thử với một mặt hàng rồi đọc lại tồn kho trước khi gửi nhiều dòng." };
  return cap(out);
}

// ---- Ket qua tung dong ----
// Tai lieu: them moi tra `results`, sua tra `data` (danh sach { success, data: ID, validate_infos }), xoa tra `data` true/false cho ca lo.
const bad = (v) => v === false || (typeof v === "string" && v.toLowerCase() === "false");
const good = (v) => v === true || (typeof v === "string" && v.toLowerCase() === "true");
const field = (o, k) => (isObj(o) ? Object.entries(o).find(([x]) => x.toLowerCase() === k)?.[1] : undefined);
export function crmOutcome(method, path, body, res) {
  const r = crmRoute(path);
  if (!r || !Array.isArray(body)) return undefined;
  const all = field(res, "success"), l = [field(res, "results"), field(res, "data")].find((x) => Array.isArray(x) && x.some(isObj)), n = body.length;
  if (!l) {
    const data = field(res, "data"), okAll = good(all) && !bad(data);
    if (method === "DELETE" || r.ledger) return okAll && (r.ledger || good(data)) ? { ket_luan: `CRM báo thành công cho cả lô ${n} mục.` } : { ket_luan: `CRM KHÔNG báo thành công cho lô ${n} mục và không nói mục nào lỗi. Đọc lại từng bản ghi trước khi gửi lại.` };
    return { ket_luan: bad(all) ? "CRM báo thất bại và không nêu lỗi từng dòng. Đọc lại trước khi gửi lại." : `CRM không trả kết quả từng dòng nên CHƯA biết ${n} bản ghi đã vào hay chưa. Đọc lại theo mã trước khi gửi lại.` };
  }
  const { res: ten } = r, code = NAME[ten][0], loi = [], chua_ro = [];
  l.forEach((x, i) => {
    const s = field(x, "success"), infos = field(x, "validate_infos"), src = body[i];
    const at = { dong: i + 1, ...(l.length === n && isObj(src) ? { id: src.id ?? undefined, ma: src[code] ?? src.product_code ?? undefined } : {}) };
    if (good(s)) return;
    if (!bad(s)) return void chua_ro.push(at.dong);
    loi.push({ ...at, ly_do: (Array.isArray(infos) ? infos : []).filter(isObj).slice(0, 10).map((v) => [field(v, "field_name"), field(v, "error_message")].filter((t) => !empty(t)).map((t) => show(t, 300)).join(": ")).filter(Boolean) });
  });
  const lech = l.length !== n;
  if (!loi.length && !chua_ro.length && !lech) return { ket_luan: bad(all) ? `CRM báo thất bại chung dù cả ${n} dòng đều ghi thành công. Đọc lại để kiểm.` : `Cả ${n} dòng thành công.` };
  return {
    ket_luan: `${loi.length ? `${loi.length}/${l.length} dòng LỖI, ${l.length - loi.length - chua_ro.length} dòng đã ghi. Chỉ sửa và gửi lại các dòng lỗi, KHÔNG gửi lại cả lô.` : "Không có dòng nào báo lỗi."}${chua_ro.length ? ` ${chua_ro.length} dòng không rõ kết quả.` : ""}${lech ? ` CRM trả ${l.length} kết quả cho ${n} bản ghi đã gửi nên số thứ tự dòng có thể lệch; đối chiếu bằng cách đọc lại theo mã.` : ""}`,
    dong_loi: loi.length ? loi.slice(0, 100) : undefined, dong_chua_ro: chua_ro.length ? chua_ro.slice(0, 100) : undefined,
  };
}

// Bang truong de xem truoc khi soan noi dung (misa_describe_endpoint).
export function crmFields(ep) {
  const r = crmRoute(ep.path);
  if (!r || r.ledger || !["POST", "PUT"].includes(String(ep.method).toUpperCase())) return undefined;
  const brief = (l) => l.map((f) => `${f.name}${f.type ? ` (${f.type})` : ""}: ${f.enum ? f.desc.replace(/\n- /g, "; ").replace(/\n/g, " ") : f.desc}`);
  return { truong: [...(String(ep.method).toUpperCase() === "PUT" ? ["id: ID bản ghi trên CRM, bắt buộc khi sửa"] : []), ...brief(CRM_SCHEMA[r.res]), "custom_field<số>: trường tùy chỉnh"], ...(r.res === "SaleOrders" ? { truong_dong_hang: brief(CRM_SCHEMA.Item) } : {}) };
}
