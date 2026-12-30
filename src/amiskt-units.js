// So luong theo don vi chinh (main_quantity) cho cac dong hang hoa cua chung tu AMIS Ke toan / MISA ASP.
// Ly do (do tren MISA that 30/12/2026, phieu nhap kho): thieu main_quantity thi MISA mac dinh 0. Chung tu van hien
// du so luong, van ghi so duoc, gia tri ton tang nhung SO LUONG ton khong tang, va khong co loi nao.
// Vi vay truoc khi gui: tra danh muc vat tu hang hoa, tu dien 5 truong MAIN; khong chac thi chan, khong doan.
//
// Chieu quy doi (tai lieu AMISKT.json, bang <ma>_detail): exchange_rate_operator "*" = nhan, "/" = chia (mac dinh nhan);
// main_convert_rate = "Ty le chuyen doi ra don vi chinh"; main_quantity = "So luong theo don vi chinh".
// Trang tro giup MISA noi ro cong thuc (helpact.misa.vn/kb/quan_ly_hang_hoa_theo_nhieu_don_vi_tinh_vlxd1, xem 30/12/2026):
//   Phep nhan: 1 don vi chuyen doi = (ty le) don vi chinh;  Phep chia: 1 don vi chuyen doi = (1 / ty le) don vi chinh.
//   => "*": main_quantity = quantity * ty le;  "/": main_quantity = quantity / ty le.
// Da do tren MISA that 30/12/2026 (phieu nhap kho): 1 Thung (nhan 12) va 30 Vien (chia 10) -> ton tang dung 12 + 3 Goi.
// MISA ASP cung cau truc chung tu nhung CHUA do.
// Don gia theo don vi chinh (main_unit_price...) thieu thi AMIS hien 0,00: dien = don gia / he so quy doi. Chi la thong tin
// kem theo nen khong bao gio chan vi don gia, va ghi chu khong neu gia (vai tro an gia cung doc ghi chu nay).
import { readFileSync } from "node:fs";
import { voucherSpec } from "./amiskt-validate.js";

const MAIN = ["main_quantity", "main_convert_rate", "exchange_rate_operator", "main_unit_id", "main_unit_name"];
const LINE_KEYS = new Set([...MAIN, "quantity", "unit_id", "unit_name", "inventory_item_id", "inventory_item_code", "inventory_item_type", "is_description", "detail"]);
// Moi loai chung tu co truong don gia theo don vi chinh nao (dong chi tiet, ke ca bang "Thong tin khac" cua dong chi tiet).
const PRICES = ["unit_price", "unit_price_finance", "unit_price_management"];
const PRICE_KEYS = new Map(Object.values(JSON.parse(readFileSync(new URL("./amiskt-schema.json", import.meta.url), "utf8")).vouchers).map((v) => {
  const names = new Set([...v.detail, ...Object.entries(v.sub || {}).filter(([k]) => /_detail$/.test(k)).flatMap(([, f]) => f)].map((f) => f.name));
  return [String(v.voucher_type), PRICES.filter((k) => names.has(`main_${k}`))];
}));
const ITEMS = 2; // data_type cua danh muc Vat tu hang hoa
const PAGE = 1000;
const MAX_PAGES = 300;
const CACHE_MS = 120000; // du cho xem truoc roi xac nhan, khong giu lau vi nguoi dung co the vua sua danh muc
const RECHECK_MS = 10000; // co loi ma ban nho dem cu hon muc nay thi doc lai mot lan roi moi bao loi
const READ_MS = 45000;
const MAX_ERRORS = 10;
const MAX_NOTES = 10; // hop hoi xac nhan chi chua duoc 3000 ky tu

// MISA ghi id toan so 0 o truong khong dung: coi nhu bo trong.
const empty = (v) => v === undefined || v === null || (typeof v === "string" && /^\s*(0{8}(-0{4}){3}-0{12})?\s*$/.test(v));
const norm = (v) => String(v ?? "").normalize("NFC").trim().toLowerCase(); // NFC: chu co dau go tu may Mac
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v, n = 40) => { const t = String(typeof v === "object" ? JSON.stringify(v) : v).replace(/[\x00-\x1F\x7F]/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
// So nhu tai lieu MISA: so JSON hoac chuoi "12.5", ".0000". "5,5", "1e3", "0x10" => NaN (khong doan).
const toNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(v) ? Number(v) : NaN);
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));
const factorOf = (op, rate) => (op === "/" ? 1 / rate : rate);
// Bo sai so nhi phan (0.1 * 3) va giu toi da 10 so le, bang muc MISA cho khai bao ty le.
const convert = (q, op, rate) => Number(Number((op === "/" ? q / rate : q * rate).toPrecision(15)).toFixed(10));
// So nguoi goi ghi co the da lam tron: chap nhan neu dung bang ket qua lam tron toi so le ho ghi (it nhat 2 so le).
function sameQuantity(given, exact) {
  if (near(given, exact, 1e-9)) return true;
  const places = Math.max(2, (String(given).split(".")[1] || "").length);
  return places <= 10 && near(given, Number(exact.toFixed(places)), 1e-9);
}

// Gia nguoi goi ghi thuong lam tron toi dong: chap nhan lech nua don vi o so le cuoi ho ghi, nhung khong qua 1%.
function samePrice(given, exact) {
  const places = (String(given).split(".")[1] || "").length;
  return near(given, exact, 1e-9) || (Math.abs(given - exact) <= 0.5 * 10 ** -places + 1e-9 && near(given, exact, 0.01));
}
// Dien don gia theo don vi chinh con trong hoac bang 0. Tra ve true neu so nguoi goi ghi mau thuan (chi de canh bao).
function fillPrices(d, keys, { op, rate }) {
  let odd = false;
  for (const k of keys) {
    const price = toNum(d[k]), own = empty(d[`main_${k}`]) ? 0 : toNum(d[`main_${k}`]);
    if (d.is_promotion === true && price === 0 && !empty(d[k]) && empty(d[`main_${k}`])) { d[`main_${k}`] = 0; continue; } // hang khuyen mai, hang tang
    if (!price || Number.isNaN(own)) continue; // khong co don gia, hoac khong doc duoc: de nguyen
    const main = convert(price, op === "/" ? "*" : "/", rate);
    if (!Number.isFinite(main) || main === 0) continue;
    if (own === 0) d[`main_${k}`] = main;
    else if (!samePrice(own, main)) odd = true;
  }
  return odd;
}

// ---- Danh muc hang hoa: doc tung trang, dung ngay khi da thay du mat hang can tim ----
const caches = new WeakMap(); // readDict -> ban nho dem (moi san pham MISA mot ham doc rieng)
function newCache(readDict) {
  const c = { at: Date.now(), byId: new Map(), byCode: new Map(), seen: new Set(), skip: 0, pages: 0, done: false, tail: Promise.resolve() };
  caches.set(readDict, c);
  return c;
}
async function nextPage(c, readDict, deadline) {
  const left = deadline - Date.now();
  if (left <= 0 || c.pages >= MAX_PAGES) throw new Error("danh mục hàng hóa quá dài, chưa đọc hết trong thời gian cho phép");
  let timer;
  const rows = await Promise.race([
    readDict(ITEMS, PAGE, c.skip),
    new Promise((_, no) => { timer = setTimeout(() => no(new Error("MISA trả danh mục hàng hóa quá chậm")), left); }),
  ]).finally(() => clearTimeout(timer));
  const before = c.seen.size;
  for (const x of rows || []) {
    const key = norm(x?.inventory_item_id) || norm(x?.inventory_item_code);
    if (!key || c.seen.has(key)) continue;
    c.seen.add(key);
    const rec = { id: x.inventory_item_id, code: x.inventory_item_code, name: x.inventory_item_name, type: toNum(x.inventory_item_type), unit_id: x.unit_id, unit_name: x.unit_name, unit_list: x.unit_list };
    if (!empty(rec.id)) c.byId.set(norm(rec.id), rec);
    if (!empty(rec.code)) c.byCode.set(norm(rec.code), [...(c.byCode.get(norm(rec.code)) || []), rec]);
  }
  c.pages++;
  c.skip += rows?.length || 0; // MISA co the tra it dong hon so yeu cau
  if (c.seen.size === before) c.done = true;
}
// Nhieu lenh cung luc dung chung mot lan doc.
function readUntil(c, readDict, enough) {
  const run = c.tail.then(async () => {
    const deadline = Date.now() + READ_MS;
    while (!c.done && !enough()) await nextPage(c, readDict, deadline);
  });
  c.tail = run.catch(() => {});
  return run;
}

function findItem(c, d) {
  const byId = empty(d.inventory_item_id) ? null : c.byId.get(norm(d.inventory_item_id));
  const same = empty(d.inventory_item_code) ? [] : c.byCode.get(norm(d.inventory_item_code)) || [];
  if (!empty(d.inventory_item_id)) {
    if (!byId) return { error: `inventory_item_id ${show(d.inventory_item_id)} không có trong danh mục hàng hóa của MISA. Lấy lại id từ danh mục (data_type = 2), hoặc bỏ trống id và chỉ ghi inventory_item_code.` };
    if (!empty(d.inventory_item_code) && norm(byId.code) !== norm(d.inventory_item_code)) return { error: `inventory_item_id là của mặt hàng ${show(byId.code)}, khác inventory_item_code ${show(d.inventory_item_code)}. Chỉ ghi một trong hai hoặc sửa cho khớp.` };
    return { item: byId };
  }
  if (!same.length) return { error: `mã hàng ${show(d.inventory_item_code)} không có trong danh mục hàng hóa của MISA. Kiểm tra lại mã, hoặc tạo mặt hàng trên MISA trước.` };
  if (same.length > 1) return { error: `mã hàng ${show(d.inventory_item_code)} trùng ở ${same.length} mặt hàng. Điền inventory_item_id để chọn đúng mặt hàng.` };
  return { item: same[0] };
}

// Tra mat hang cho cac dong chung tu (dung chung ban nho dem). Dong khong tra duoc -> null. Nem loi neu khong doc duoc danh muc.
export async function lookupItems(readDict, lines) {
  let c = caches.get(readDict);
  if (!c || Date.now() - c.at >= CACHE_MS) c = newCache(readDict);
  await readUntil(c, readDict, () => lines.every((d) => (empty(d.inventory_item_id) ? c.byCode.has(norm(d.inventory_item_code)) : c.byId.has(norm(d.inventory_item_id)))));
  return lines.map((d) => findItem(c, d).item || null);
}

// Cac don vi cua mat hang: don vi chinh (ty le 1) va unit_list (chuoi JSON hoac mang da giai ma).
function unitsOf(item) {
  const main = { id: item.unit_id, name: item.unit_name, op: "*", rate: 1 };
  let list = item.unit_list, broken = false;
  if (typeof list === "string" && list.trim()) { try { list = JSON.parse(list); } catch { broken = true; } }
  if (empty(list) || broken) list = [];
  if (!Array.isArray(list)) { list = []; broken = true; }
  return { main, broken, all: [main, ...list.filter(isObj).map((u) => ({ id: u.unit_id, name: u.unit_name, op: u.exchange_rate_operator, rate: toNum(u.convert_rate) }))] };
}
const unitNames = (us) => [...new Set(us.map((u) => show(u.name)).filter(Boolean))].slice(0, 8).join(", ");

function findUnit(d, u) {
  const has = !empty(d.unit_id) || !empty(d.unit_name);
  if (!has) return { error: `thiếu đơn vị tính của dòng. Điền unit_name (các đơn vị của mặt hàng: ${unitNames(u.all)}).` };
  let hit = u.all.filter((x) => (empty(d.unit_id) || norm(x.id) === norm(d.unit_id)) && (empty(d.unit_name) || norm(x.name) === norm(d.unit_name)));
  const ten = show(empty(d.unit_name) ? d.unit_id : d.unit_name);
  if (!hit.length) {
    if (u.broken) return { error: `đơn vị "${ten}" khác đơn vị chính "${show(u.main.name)}" mà danh sách đơn vị chuyển đổi của mặt hàng trên MISA không đọc được. Lập dòng theo đơn vị chính "${show(u.main.name)}".` };
    return { error: `đơn vị "${ten}"${!empty(d.unit_id) && !empty(d.unit_name) ? " (unit_id và unit_name phải cùng chỉ một đơn vị)" : ""} không có trong danh mục của mặt hàng (đang có: ${unitNames(u.all)}). Dùng một trong các đơn vị đó, hoặc khai báo đơn vị chuyển đổi trên MISA trước.` };
  }
  // unit_list thuong nhac lai chinh don vi chinh: chi xet khi no ghi ty le hop le (khac 1 la mau thuan).
  if (hit[0] === u.main) hit = hit.filter((x) => ["*", "/"].includes(x.op) && x.rate > 0);
  for (const x of hit) {
    if (!["*", "/"].includes(x.op)) return { error: `đơn vị "${ten}" trên MISA không ghi rõ phép tính quy đổi là nhân hay chia (đang là ${show(JSON.stringify(x.op ?? null))}). Sửa đơn vị chuyển đổi của mặt hàng trên MISA, hoặc lập dòng theo đơn vị chính "${show(u.main.name)}".` };
    if (!(x.rate > 0)) return { error: `đơn vị "${ten}" trên MISA có tỷ lệ chuyển đổi không hợp lệ (${show(x.rate)}). Sửa đơn vị chuyển đổi của mặt hàng trên MISA, hoặc lập dòng theo đơn vị chính "${show(u.main.name)}".` };
  }
  if (hit.some((x) => !near(factorOf(x.op, x.rate), factorOf(hit[0].op, hit[0].rate), 1e-6))) return { error: `đơn vị "${ten}" có nhiều tỷ lệ chuyển đổi khác nhau trên MISA. Sửa danh mục, hoặc điền unit_id để chọn đúng đơn vị.` };
  return { unit: hit[0] };
}

// Tinh cho mot dong. Tra { error } hoac { fill, unit, main, factor, unitName, mainName }.
function solve(d, q, item) {
  const u = unitsOf(item);
  if (empty(u.main.id) && empty(u.main.name)) return { error: "mặt hàng chưa có đơn vị tính chính trên MISA. Khai báo đơn vị tính chính cho mặt hàng trước." };
  const { unit, error } = findUnit(d, u);
  if (error) return { error };
  if (!empty(d.main_unit_id) && norm(d.main_unit_id) !== norm(u.main.id)) return { error: `main_unit_id không phải đơn vị chính của mặt hàng (đúng là "${show(u.main.name)}", id ${show(u.main.id)}). Sửa lại hoặc bỏ trống để hệ thống tự điền.` };
  if (!empty(d.main_unit_name) && norm(d.main_unit_name) !== norm(u.main.name)) return { error: `main_unit_name "${show(d.main_unit_name)}" không phải đơn vị chính của mặt hàng (đúng là "${show(u.main.name)}"). Sửa lại hoặc bỏ trống để hệ thống tự điền.` };
  const unitName = show(unit.name || d.unit_name), mainName = show(u.main.name || u.main.id);
  const factor = factorOf(unit.op, unit.rate);
  const op = empty(d.exchange_rate_operator) ? unit.op : d.exchange_rate_operator;
  const rate = empty(d.main_convert_rate) ? unit.rate : toNum(d.main_convert_rate);
  const right = `theo danh mục MISA: 1 ${unitName} = ${convert(1, unit.op, unit.rate)} ${mainName} (exchange_rate_operator "${unit.op}", main_convert_rate ${unit.rate})`;
  if (!["*", "/"].includes(op) || !(rate > 0) || !near(factorOf(op, rate), factor, 1e-6)) return { error: `tỷ lệ quy đổi đã ghi (exchange_rate_operator ${show(JSON.stringify(op))}, main_convert_rate ${show(d.main_convert_rate ?? rate)}) không khớp; ${right}. Sửa lại hoặc bỏ trống hai trường này.` };
  const main = convert(q, unit.op, unit.rate);
  if (!Number.isFinite(main) || main === 0) return { error: `không quy đổi được ${show(d.quantity)} ${unitName} ra ${mainName}; ${right}.` };
  if (!empty(d.main_quantity) && !sameQuantity(toNum(d.main_quantity), main)) return { error: `main_quantity = ${show(d.main_quantity)} mâu thuẫn với quantity = ${show(d.quantity)} ${unitName}, phải là ${main} ${mainName}; ${right}. Sửa lại hoặc bỏ trống main_quantity.` };
  const want = { main_quantity: main, main_convert_rate: rate, exchange_rate_operator: op, main_unit_id: u.main.id, main_unit_name: u.main.name };
  return { fill: Object.fromEntries(MAIN.filter((k) => empty(d[k]) && !empty(want[k])).map((k) => [k, want[k]])), unit, main, factor, unitName, mainName };
}

// ---- Tim cac dong hang hoa trong chung tu, o detail va moi khoi con ----
function wrongCase(o, names) {
  for (const k of Object.keys(o)) { const l = k.trim().toLowerCase(); if (l !== k && names.has(l)) return `tên trường "${show(k)}" phải viết đúng là "${l}"`; }
  return null;
}
function collect(v, label, lines, errors, depth = 0, inDetail = false) {
  const bad = wrongCase(v, LINE_KEYS);
  if (bad) errors.push(`${label}: ${bad}.`);
  if (depth && (inDetail || !empty(v.inventory_item_id) || !empty(v.inventory_item_code))) lines.push({ d: v, label });
  if (depth > 8) return;
  for (const [k, x] of Object.entries(v)) {
    if (!x || typeof x !== "object") continue;
    const at = k === "detail" ? label : `${label} › ${show(k)}`;
    if (Array.isArray(x)) x.forEach((r, i) => { if (isObj(r)) collect(r, `${at} › dòng ${i + 1}`, lines, errors, depth + 1, k === "detail"); });
    else collect(x, at, lines, errors, depth + 1, k === "detail");
  }
}

function refuse(errors) {
  const more = errors.length > MAX_ERRORS ? `\n- ... và ${errors.length - MAX_ERRORS} lỗi khác` : "";
  throw new Error(`Lệnh KHÔNG được gửi vì chưa xác định chắc số lượng theo đơn vị chính (main_quantity). Nếu gửi thiếu, MISA hiểu là 0: chứng từ vẫn ghi sổ được nhưng số lượng tồn kho không thay đổi.\n- ${errors.slice(0, MAX_ERRORS).join("\n- ")}${more}`);
}

// Dien so luong theo don vi chinh cho body cua lenh /save (sua truc tiep `body`, da la ban sao). Tra ve ghi chu cho ban xem truoc.
// Nem loi (khong gui gi) khi co dong hang hoa khong xac dinh chac duoc. Dich vu (khong quan ly ton) thi chi ghi chu.
export async function fillMainQuantity(body, readDict) {
  const errors = [], notes = [], todo = [], soft = [];
  let ignored = 0;
  const top = wrongCase(body, new Set(["voucher"]));
  if (top) refuse([`Body: ${top}`]);
  const vouchers = Array.isArray(body.voucher) ? body.voucher : [];
  vouchers.forEach((v, i) => {
    if (!isObj(v)) return;
    const spec = voucherSpec(v.voucher_type);
    if (spec && !spec.mainQuantity) return; // thu chi, mua dich vu, kiem ke: tai lieu khong co main_quantity
    const lines = [];
    collect(v, `Chứng từ #${i + 1}`, lines, errors);
    for (const { d, label } of lines) {
      if (d.is_description === true) { if (!empty(d.quantity) && toNum(d.quantity) !== 0 && (!empty(d.inventory_item_id) || !empty(d.inventory_item_code))) ignored++; continue; }
      const service = toNum(d.inventory_item_type) === 2;
      const coded = !empty(d.inventory_item_id) || !empty(d.inventory_item_code);
      // Dong tu ghi la dich vu ma sai: con phai tra danh muc xem co that la dich vu khong (bad), khong tin loi khai.
      const fail = (m) => (service && coded ? todo.push({ d, q: NaN, label, service, bad: m }) : (service ? soft : errors).push(`${label}: ${m}`));
      const q = empty(d.quantity) ? 0 : toNum(d.quantity);
      const given = empty(d.main_quantity) ? null : toNum(d.main_quantity);
      if (Number.isNaN(q)) { fail(`quantity = ${show(JSON.stringify(d.quantity))} không phải là số. Ghi số, dùng dấu chấm cho phần lẻ, ví dụ 5.5.`); continue; }
      if (Number.isNaN(given)) { fail(`main_quantity = ${show(JSON.stringify(d.main_quantity))} không phải là số. Ghi số, hoặc bỏ trống để hệ thống tự tính.`); continue; }
      if (q === 0) { if (given) fail(`main_quantity = ${given} nhưng quantity ${empty(d.quantity) ? "bỏ trống" : "bằng 0"}. Điền quantity cho khớp.`); continue; }
      if (given === 0) { fail(`main_quantity = 0 trong khi quantity = ${show(d.quantity)}. Bỏ trống main_quantity để hệ thống tự tính, hoặc điền đúng số.`); continue; }
      if (!coded) { fail("có quantity nhưng thiếu cả inventory_item_code lẫn inventory_item_id nên không tra được đơn vị chính. Điền mã hàng."); continue; }
      todo.push({ d, q, label, service, prices: PRICE_KEYS.get(String(v.voucher_type ?? "").trim()) || [] });
    }
  });
  if (errors.length) refuse(errors);

  let results = [];
  if (todo.length) {
    const hard = () => todo.some((t) => !t.service);
    const attempt = async (c) => {
      await readUntil(c, readDict, () => todo.every(({ d }) => (empty(d.inventory_item_id) ? c.byCode.has(norm(d.inventory_item_code)) : c.byId.has(norm(d.inventory_item_id)))));
      return todo.map(({ d, q, service, bad }) => {
        const { item, error } = findItem(c, d);
        const r = error || bad ? { error: error || bad } : solve(d, q, item);
        return { ...r, service: item && !Number.isNaN(item.type) ? item.type === 2 : service };
      });
    };
    let c = caches.get(readDict);
    if (!c || Date.now() - c.at >= CACHE_MS) c = newCache(readDict);
    try {
      results = await attempt(c);
      if (results.some((r) => r.error) && Date.now() - c.at >= RECHECK_MS) results = await attempt(newCache(readDict));
    } catch (e) {
      if (hard()) refuse([`Không đọc được danh mục hàng hóa của MISA nên chưa tra được đơn vị chính: ${show(e?.message || e, 250)}. Thử lại sau.`]);
      results = todo.map(() => ({ service: true, error: "không đọc được danh mục hàng hóa của MISA" }));
    }
  }

  const converted = [], oddPrices = [];
  let kept = 0;
  results.forEach((r, i) => {
    const { d, label, prices } = todo[i];
    if (r.error) return void (r.service ? soft : errors).push(`${label} (${show(d.inventory_item_code || d.inventory_item_id)}): ${r.error}`);
    Object.assign(d, r.fill);
    if (fillPrices(d, prices, r.unit)) oddPrices.push(label.replace(/^Chứng từ /, ""));
    if (r.factor !== 1) converted.push(`${QUY_DOI} ${label.replace(/^Chứng từ /, "")} (${show(d.inventory_item_code || d.inventory_item_id, 20)}): ${show(d.quantity, 20)} ${r.unitName} = ${show(d.main_quantity, 20)} ${r.mainName}`);
    else if (Object.keys(r.fill).length) kept++;
  });
  if (errors.length) refuse(errors);
  notes.push(...converted.slice(0, MAX_NOTES));
  if (converted.length > MAX_NOTES) notes.push(`${QUY_DOI}: còn ${converted.length - MAX_NOTES} dòng nữa, xem main_quantity từng dòng trong nội dung gửi.`);
  if (converted.length) notes.push("Quy đổi lấy theo phép tính nhân hoặc chia khai báo trong danh mục hàng hóa của MISA. Kiểm tra số lượng theo đơn vị chính trước khi đồng ý.");
  if (kept) notes.push(`Đã điền số lượng theo đơn vị chính cho ${kept} dòng dùng đúng đơn vị chính (số lượng giữ nguyên).`);
  if (oddPrices.length) notes.push(`CẢNH BÁO: ${oddPrices.length} dòng có đơn giá theo đơn vị chính (main_unit_price...) không khớp đơn giá chia cho hệ số quy đổi, vẫn gửi đúng số đã ghi. Kiểm tra lại, hoặc bỏ trống để hệ thống tự tính. Các dòng: ${oddPrices.slice(0, 5).join("; ")}${oddPrices.length > 5 ? "..." : ""}`);
  if (ignored) notes.push(`${ignored} dòng có hàng hóa và số lượng nhưng is_description = true: MISA coi là dòng ghi chú. Bỏ is_description nếu đây là dòng hàng thật.`);
  if (soft.length) notes.push(`${soft.length} dòng dịch vụ chưa điền được số lượng theo đơn vị chính, vẫn gửi vì dịch vụ không quản lý tồn kho. Ví dụ: ${soft[0]}`);
  return notes;
}
// Dau hieu nhan ra cac dong quy doi, de ban tom tat cho nguoi duyet luon hien day du.
export const QUY_DOI = "Quy đổi";
export const isConversion = (n) => /^Quy đổi( #|:)/.test(n);
