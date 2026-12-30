// Lenh quan ly thu-ket-noi: mot lan chay cho biet moi gia dinh ve AMIS CRM va MISA ASP dung hay sai voi du lieu that.
// CHI goi API doc. KHONG in du lieu khach hang: chi in ten truong, so dong, ma HTTP, dang tra loi. Moi san pham khoang 30 lan goi.
// `read(id, tham so)` = readEndpoint cua index.js. Tra ve { dong: [cau de in], sai: so gia dinh sai }.
import crypto from "node:crypto";
import { rowsOf, crmStockId } from "./limits-crm.js";
import { lookupKind, absence } from "./crm-lookup.js";
import { CRM_SCHEMA } from "./crm-validate.js";
import { env } from "./config.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const scalar = (v) => ["string", "number"].includes(typeof v) && v !== "";
const low = (v) => String(v ?? "").toLowerCase();
const names = (l, n = 12) => { const t = [...l].map((k) => String(k).replace(/[^\w.-]/g, "?").slice(0, 40)); return t.slice(0, n).join(", ") + (t.length > n ? `, ... (${t.length} trường)` : ""); };
const kind = (v) => (v === undefined ? "không có" : v === null ? "null" : Array.isArray(v) ? `mảng ${v.length} phần tử` : typeof v === "object" ? (Object.keys(v).length ? "đối tượng" : "đối tượng rỗng") : v === "" ? "chuỗi rỗng" : typeof v === "string" ? "chuỗi" : String(v));
const keysOf = (rows) => new Set(rows.filter(isObj).flatMap((r) => Object.keys(r)));

function report() {
  const dong = [], dem = { DUNG: 0, SAI: 0, "CHUA RO": 0 }, LABEL = { DUNG: "ĐÚNG    ", SAI: "SAI     ", "CHUA RO": "CHƯA RÕ " };
  const say = (k, cau, them) => { dem[k]++; dong.push(`${LABEL[k]} ${cau}${them ? `: ${them}` : ""}`); };
  return { dem, dong, say, is: (ok, cau, dung, sai) => say(ok === null ? "CHUA RO" : ok ? "DUNG" : "SAI", cau, ok ? dung : sai) };
}
const done = (r) => { r.dong.push(`Tổng: ${r.dem.DUNG} đúng, ${r.dem.SAI} sai, ${r.dem["CHUA RO"]} chưa rõ (thường vì chưa có dữ liệu).${r.dem.SAI ? " Gửi nguyên các dòng SAI cho người phát triển MCP trước khi bật quyền ghi." : ""}`); return { dong: r.dong, sai: r.dem.SAI }; };

// Loi giua chung (het gio, mat ket qua dang nhap) khong lam mat cac dong da kiem duoc.
async function guard(fn, read) {
  const R = report();
  try { await fn(read, R); } catch (e) { R.say("CHUA RO", "Các mục còn lại", `dừng giữa chừng: ${String(e?.message || e).slice(0, 200)}`); }
  return done(R);
}

export const checkCrm = (read) => guard(runCrm, read);
async function runCrm(read, R) {
  const { say, is } = R;
  const IDS = { "/amiscrm/v1/Products": 2, "/amiscrm/v1/Contacts": 8, "/amiscrm/v1/Customers": 14, "/amiscrm/v1/SaleOrders": 20, "/amiscrm/v1/Stocks": 26 };
  // Cung dang voi ham doc CRM cua index.js, de thu dung doan ma se chay that.
  const call = async (id, query) => {
    const r = await read(`AMISCRM:${id}`, { query }), d = r.response, rows = r.http_status === 200 ? rowsOf(d) : null;
    return { http: r.http_status, d, rows, trong: rows?.length === 0 && Array.isArray(d.data ?? d.Data) && [true, "true"].includes(d.success ?? d.Success) };
  };
  const get = (path, query) => { const m = /^(.*?)(?:\/(id|code))?$/.exec(path); return call(IDS[m[1]] + (m[2] === "id" ? 1 : m[2] === "code" ? 2 : 0), query); };
  const text = (x) => { const s = isObj(x.d) ? Object.entries(x.d).find(([k]) => low(k) === "success")?.[1] : undefined, dk = isObj(x.d) ? Object.keys(x.d).find((k) => low(k) === "data") : undefined; return `HTTP ${x.http}, success=${kind(s)}, data=${dk ? kind(x.d[dk]) : "không có"}`; };

  const data = {}; let stop = false;
  for (const [ten, res, code] of [["Khách hàng", "Customers", "account_number"], ["Liên hệ", "Contacts", "contact_code"], ["Đơn hàng", "SaleOrders", "sale_order_no"], ["Hàng hóa", "Products", "product_code"], ["Kho", "Stocks", "stock_code"]]) {
    const path = `/amiscrm/v1/${res}`, p1 = await get(path, { page: 1, pageSize: 100, orderBy: "modified_date", isDescending: true });
    if (!p1.rows) { say("SAI", `${ten}: danh sách trả dạng { success, data: [...] }`, text(p1)); if ([0, 401, 403].includes(p1.http)) { say("CHUA RO", `${ten}: các mục còn lại`, "không đọc được danh sách, có thể thiếu quyền"); } continue; }
    const p0 = await get(path, { page: 0, pageSize: 100, orderBy: "modified_date", isDescending: true });
    const id = (r) => String(r?.id ?? r?.async_id), a = (p0.rows || []).map(id), b = p1.rows.map(id);
    if (res === "Customers") {
      if (!p0.rows?.length) say(b.length ? "DUNG" : "CHUA RO", "Trang đầu tiên đánh số 1", `trang 0 trả ${text(p0)}`);
      else if (a.length === b.length && a.every((x, i) => x === b[i])) say("DUNG", "Trang 0 và trang 1 cùng là trang đầu", "MCP đọc cả hai rồi bỏ dòng trùng");
      else say("DUNG", "Trang đầu tiên đánh số 0", "MCP đọc từ trang 0 nên không sót; khi tự gọi danh sách phải bắt đầu từ page=0");
      const n = b.length || a.length, p2 = n && n < 100 && b.length ? await get(path, { page: 2, pageSize: 100, orderBy: "modified_date", isDescending: true }) : null;
      is(n <= 100 && !p2?.rows?.some((r) => !b.includes(id(r)) && !a.includes(id(r))), "pageSize=100 được tôn trọng", `trang đầu ${n} dòng`, `trang đầu chỉ ${n} dòng dù còn dữ liệu ở trang sau; MCP vẫn đọc đủ nhưng chậm hơn`);
    }
    const rows = [...(p0.rows || []), ...p1.rows].filter(isObj);
    data[res] = rows;
    if (!rows.length) { say("CHUA RO", `${ten}: tên trường, tra theo ID, theo mã`, "danh sách rỗng, thêm một bản ghi thử rồi chạy lại"); continue; }
    const K = keysOf(rows), has = (k) => rows.filter((r) => scalar(r[k])).length;
    if (res === "Stocks") is(rows.every((r) => crmStockId(r) !== undefined), `${ten}: có id hoặc async_id`, `id ${has("id")}/${rows.length} dòng, async_id ${has("async_id")}/${rows.length} dòng`, `các trường: ${names(K)}`);
    else is(has("id") === rows.length, `${ten}: mọi dòng có trường id`, "", `${has("id")}/${rows.length} dòng; các trường: ${names(K)}`);
    is(has(code) > 0, `${ten}: trường mã là ${code}`, `${has(code)}/${rows.length} dòng có mã`, `không dòng nào có; các trường: ${names(K)}`);
    if (["Customers", "Contacts", "SaleOrders"].includes(res)) {
      is(has("owner_name") > 0, `${ten}: người phụ trách nằm ở owner_name`, `${has("owner_name")}/${rows.length} dòng; dòng thiếu sẽ không hiện với người bị giới hạn --phu-trach`, "không dòng nào có, giới hạn --phu-trach sẽ hiện rỗng");
      const own = [...K].filter((k) => /owner|user|assign|nguoi/i.test(k) && k !== "owner_name");
      if (own.length) R.dong.push(`          Trường khác có vẻ chỉ người: ${names(own)}`);
    }
    const doc = new Set(CRM_SCHEMA[res].map((f) => f.name)), la = [...K].filter((k) => !doc.has(k) && !/^custom_field\d+$/.test(k) && !["id", code].includes(k));
    if (la.length) R.dong.push(`          ${ten}: trường CRM trả về mà tài liệu không ghi: ${names(la)}`);

    // Tra theo ID, theo ma: dung ban ghi, dang tra loi.
    const one = rows.find((r) => scalar(r.id) && scalar(r[code])) || rows.find((r) => scalar(r[code]));
    if (one && scalar(one.id)) {
      const x = await get(`${path}/id`, { ids: String(one.id) });
      is(!!x.rows?.length && x.rows.every((r) => String(r?.id) === String(one.id)), `${ten}: tra theo ID trả đúng bản ghi`, `data là ${kind(x.d?.data ?? x.d?.Data)}`, text(x));
    }
    if (one) {
      const same = (x, v) => !!x.rows?.length && x.rows.every((r) => low(r?.[code]) === low(v));
      const x = await get(`${path}/code`, { code: String(one[code]) });
      is(same(x, one[code]), `${ten}: tra theo mã trả đúng bản ghi`, `data là ${kind(x.d?.data ?? x.d?.Data)}`, text(x));
      const other = String(one[code]) === low(one[code]) ? String(one[code]).toUpperCase() : low(one[code]);
      if (res === "Customers" && other !== String(one[code])) { const y = await get(`${path}/code`, { code: other }); say("DUNG", same(y, other) ? "Tra mã KHÔNG phân biệt hoa thường" : "Tra mã CÓ phân biệt hoa thường", "MCP kiểm cả hai cách viết"); }
      const dac = rows.find((r) => typeof r[code] === "string" && /[^\w.-]/.test(r[code]));
      if (dac) { const y = await get(`${path}/code`, { code: dac[code] }); is(same(y, dac[code]), `${ten}: mã có khoảng trắng hoặc ký tự đặc biệt tra được`, "", text(y)); }
      const ma = `KT${crypto.randomBytes(8).toString("hex").toUpperCase()}`, none = await get(`${path}/code`, { code: ma }), k = lookupKind(none);
      const ok = k === "trong" || (k === "la" && (await absence(get, path, code)(none, ma)));
      is(ok, `${ten}: nhận ra được trả lời "không tìm thấy"`, `${text(none)}${none.http >= 400 ? ". Mỗi lần tra mã không tồn tại tính là một yêu cầu lỗi với MISA" : ""}`, `${text(none)}. Người bị giới hạn --phu-trach sẽ không ghi được bản ghi có mã`);
    }
  }

  // Lien ket giua cac ban ghi: truong ..._name chua MA hay TEN.
  for (const [res, ten] of [["SaleOrders", "Đơn hàng"], ["Contacts", "Liên hệ"]]) {
    const v = [...new Set((data[res] || []).map((r) => r.account_name).filter(scalar).map(String))].slice(0, 3);
    if (!v.length) { say("CHUA RO", `${ten}: account_name là MÃ khách hàng`, "chưa có dòng nào ghi account_name"); continue; }
    let hit = 0;
    for (const x of v) if ((await get("/amiscrm/v1/Customers/code", { code: x })).rows?.some((r) => low(r?.account_number) === low(x))) hit++;
    is(hit === v.length, `${ten}: account_name là MÃ khách hàng (account_number)`, `${hit}/${v.length} giá trị thử tra được theo mã`, `chỉ ${hit}/${v.length} giá trị tra được theo mã; CRM có thể trả TÊN khi đọc. Người bị giới hạn sẽ khó ghi trường này`);
  }
  const lines = (data.SaleOrders || []).flatMap((o) => (Array.isArray(o.sale_order_product_mappings) ? o.sale_order_product_mappings : [])).filter(isObj), S = data.Stocks || [];
  if (data.SaleOrders?.length) is(lines.length ? true : null, "Đơn hàng: dòng hàng ở sale_order_product_mappings", `${lines.length} dòng`, "danh sách không trả kèm dòng hàng, có thể chỉ có khi tra theo ID");
  const used = [...new Set(lines.map((l) => l.stock_name).filter(scalar).map(String))];
  if (used.length && S.length) { const ma = used.filter((x) => S.some((s) => s.stock_code === x)).length, tn = used.filter((x) => S.some((s) => s.stock_name === x)).length; is(used.every((x) => S.some((s) => [s.stock_code, s.stock_name].includes(x))), "Đơn hàng: stock_name khớp danh mục kho", `${ma}/${used.length} khớp mã, ${tn}/${used.length} khớp tên`, `${ma}/${used.length} khớp mã, ${tn}/${used.length} khớp tên`); }
  else say("CHUA RO", "Đơn hàng: stock_name khớp mã hay tên kho", "chưa có đơn hàng ghi kho");

  // Ton kho: loc theo stockID.
  const led = (stockID, page = 1) => call(32, { page, pageSize: 20, ...(stockID === undefined ? {} : { stockID }) });
  const all = await led(), L = all.rows?.length ? all : await led(undefined, 0);
  if (!L.rows) say("SAI", "Tồn kho: trả danh sách ở data", text(L));
  else if (!L.rows.length) say("CHUA RO", "Tồn kho: tên trường và bộ lọc stockID", "chưa có dòng tồn nào");
  else {
    const K = keysOf(L.rows);
    is(K.has("product_code") && K.has("main_stock_quantity"), "Tồn kho: có product_code, main_stock_quantity", "", `các trường: ${names(K)}`);
    is(![...K].some((k) => /stock_?(id|code|name)/i.test(k)) ? true : null, "Tồn kho: dòng không ghi thuộc kho nào (theo tài liệu)", "", `CRM có trả trường kho: ${names([...K].filter((k) => /stock/i.test(k)))}`);
    const la = await led(crypto.randomUUID()), la0 = await led(crypto.randomUUID(), 0);
    is(la.rows ? !la.rows.length && !la0.rows?.length : false, "Tồn kho: stockID không tồn tại trả rỗng (bộ lọc có tác dụng)", "", `${text(la)}. Người bị giới hạn --kho-crm sẽ không xem được tồn kho`);
    for (const f of ["async_id", "id"]) {
      let co = 0; const l = S.filter((s) => scalar(s[f])).slice(0, 5);
      for (const s of l) if ((await led(String(s[f]))).rows?.length) co++;
      if (l.length) R.dong.push(`          Tồn kho lọc bằng ${f} của kho: ${co}/${l.length} kho có dòng tồn${f === "async_id" ? " (MCP ưu tiên async_id)" : ""}`);
    }
  }
}

const GUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const checkAsp = (read) => guard(runAsp, read);
async function runAsp(read, R) {
  const { say, is } = R;
  const call = async (id, body) => { const r = await read(`ASP:${id}`, { body }), d = r.response; return { http: r.http_status, d, rows: r.http_status === 200 && ![false, "false"].includes(d?.Success) && Array.isArray(d?.Data) ? d.Data.filter(isObj) : null }; };
  const text = (x) => `HTTP ${x.http}, Success=${kind(x.d?.Success)}, Data=${kind(x.d?.Data)}${/^\w{1,60}$/.test(x.d?.ErrorCode || "") ? `, ErrorCode=${x.d.ErrorCode}` : ""}`;
  const dict = (id, data_type, skip = 0, take = 200) => call(id, { data_type, skip, take, last_sync_time: null });
  const data = {};
  for (const [ten, id, t, need] of [["Cơ cấu tổ chức", 6, 6, ["organization_unit_id", "organization_unit_code", "organization_unit_name", "branch_id"]], ["Kho", 4, 3, ["stock_id", "stock_code", "stock_name", "branch_id"]], ["Vật tư hàng hóa", 2, 2, ["inventory_item_id", "inventory_item_code", "unit_id", "unit_name", "inventory_item_type"]], ["Đơn vị tính", 7, 4, ["unit_id", "unit_name"]], ["Đối tượng", 3, 1, ["account_object_id", "account_object_code", "account_object_name"]], ["Hệ thống tài khoản", 5, 5, ["account_id", "account_number"]]]) {
    const x = await dict(id, t);
    if (!x.rows) { say("SAI", `${ten} (data_type ${t}): trả danh sách ở Data`, text(x)); continue; }
    data[t] = x.rows;
    if (!x.rows.length) { say("CHUA RO", `${ten} (data_type ${t}): tên trường`, "danh mục rỗng"); continue; }
    const K = keysOf(x.rows), thieu = need.filter((k) => !K.has(k));
    is(!thieu.length, `${ten} (data_type ${t}): đủ trường MCP cần`, `${x.rows.length} dòng`, `thiếu ${thieu.join(", ")}; đang có: ${names(K, 25)}`);
  }
  if (data[2]?.length > 1) {
    const a = await dict(2, 2, 0, 1), b = await dict(2, 2, 1, 1), id = (x) => x.rows?.[0]?.inventory_item_id;
    is(a.rows?.length === 1 && b.rows?.length === 1 && id(a) !== id(b), "Phân trang: skip, take có tác dụng", "", `take=1 trả ${a.rows?.length ?? "lỗi"} dòng, skip=1 trả ${id(a) === id(b) ? "lại dòng cũ" : "dòng khác"}`);
  } else say("CHUA RO", "Phân trang: skip, take có tác dụng", "cần ít nhất hai mặt hàng");

  const org = data[6] || [], isBranch = (id) => org.some((o) => low(o.branch_id) === low(id) || low(o.organization_unit_id) === low(id));
  const units = org.filter((o) => low(o.organization_unit_id) === low(o.branch_id));
  if (org.length) {
    is(units.length > 0, "Chi nhánh là dòng có organization_unit_id = branch_id", `${units.length} chi nhánh`, "không dòng nào khớp, việc kiểm phạm vi chi nhánh sẽ chặn nhầm");
    for (const o of units.slice(0, 30)) R.dong.push(`          Đơn vị: ${String(o.organization_unit_name || o.organization_unit_code).replace(/[\x00-\x1F\x7F]/g, " ").slice(0, 100)}  branch_id=${low(o.branch_id)}`);
    const br = env("ASP_BRANCH_ID");
    is(br ? isBranch(br) : null, "ASP_BRANCH_ID đúng một chi nhánh của dữ liệu này", "", br ? "không có trong cơ cấu tổ chức; chứng từ sẽ sai chi nhánh hoặc bị bỏ qua" : "chưa đặt; cần có trước khi bật quyền ghi, chọn một branch_id ở trên");
  }
  if (data[3]?.length && org.length) is(data[3].every((s) => isBranch(s.branch_id)), "Kho: branch_id nằm trong cơ cấu tổ chức", "", `${data[3].filter((s) => !isBranch(s.branch_id)).length}/${data[3].length} kho ghi chi nhánh lạ hoặc bỏ trống`);
  if (data[2]?.length) {
    const hang = data[2].filter((x) => Number(x.inventory_item_type) !== 2), co = hang.filter((x) => scalar(x.unit_id) || scalar(x.unit_name)).length;
    is(hang.length ? co === hang.length : null, "Hàng hóa: có đơn vị tính chính (unit_id, unit_name)", `${co}/${hang.length} mặt hàng`, hang.length ? `${hang.length - co}/${hang.length} mặt hàng thiếu; chứng từ dùng các mặt hàng đó sẽ bị chặn` : "chưa có mặt hàng nào ngoài dịch vụ");
    const list = data[2].filter((x) => !["", undefined, null].includes(x.unit_list));
    const parsed = list.map((x) => { try { const l = typeof x.unit_list === "string" ? JSON.parse(x.unit_list) : x.unit_list; return Array.isArray(l) ? l.filter(isObj) : null; } catch { return null; } });
    const con = parsed.filter(Boolean).flat();
    if (!keysOf(data[2]).has("unit_list")) say("CHUA RO", "Hàng hóa: đơn vị chuyển đổi nằm ở unit_list (như AMIS Kế toán)", "ASP không trả trường này; chỉ lập được chứng từ theo đơn vị tính chính");
    else is(parsed.includes(null) ? false : con.length ? con.every((u) => ["*", "/"].includes(u.exchange_rate_operator) && Number(u.convert_rate) > 0) : null, "Hàng hóa: đơn vị chuyển đổi có convert_rate, exchange_rate_operator", `${con.length} đơn vị`, con.length ? `các trường: ${names(keysOf(con))}` : "chưa có mặt hàng nào khai đơn vị chuyển đổi");
  }

  const bal = (o = {}) => call(28, { stock_id: null, branch_id: null, skip: 0, take: 100, ...o }), all = await bal();
  if (!all.rows) say("SAI", "Tồn kho: trả danh sách ở Data", text(all));
  else if (!all.rows.length) say("CHUA RO", "Tồn kho: bộ lọc kho, chi nhánh", "chưa có tồn kho");
  else {
    const K = keysOf(all.rows), r = all.rows.find((x) => GUID.test(x.stock_id));
    is(["stock_id", "stock_code", "organization_unit_id", "quantity_balance"].every((k) => K.has(k)), "Tồn kho: đủ trường kho, chi nhánh, số lượng", "", `các trường: ${names(K, 25)}`);
    if (org.length) is(all.rows.every((x) => isBranch(x.organization_unit_id)), "Tồn kho: organization_unit_id là chi nhánh", "", "có dòng ghi đơn vị lạ; người bị giới hạn chi nhánh sẽ không thấy các dòng đó");
    if (r) {
      const s = await bal({ stock_id: r.stock_id }), b = await bal({ branch_id: r.organization_unit_id }), la = await bal({ stock_id: crypto.randomUUID() });
      is(!!s.rows?.length && s.rows.every((x) => low(x.stock_id) === low(r.stock_id)), "Tồn kho: lọc theo stock_id đúng kho", "", text(s));
      is(!!b.rows?.length && b.rows.every((x) => low(x.organization_unit_id) === low(r.organization_unit_id)), "Tồn kho: lọc theo branch_id đúng chi nhánh", "", text(b));
      is(!la.rows?.length, "Tồn kho: stock_id không tồn tại không trả dòng nào", "", "vẫn trả dòng: MISA bỏ qua bộ lọc (MCP vẫn lọc lại từng dòng)");
    }
  }
  // Tai lieu ASP khong co danh muc tai khoan ngan hang; AMIS Ke toan la data_type 8. Thu xem ASP co tra khong.
  const nh = await dict(4, 8), K = nh.rows ? keysOf(nh.rows) : new Set();
  if (nh.rows && K.has("bank_account_number")) say("SAI", "ASP không có danh mục tài khoản ngân hàng (theo tài liệu)", "thực tế data_type 8 CÓ trả; có thể mở kiểm tài khoản ngân hàng cho người bị giới hạn chi nhánh");
  else say(nh.rows ? "CHUA RO" : "DUNG", "ASP không có danh mục tài khoản ngân hàng (theo tài liệu)", nh.rows ? "data_type 8 trả rỗng hoặc dạng khác" : "người bị giới hạn chi nhánh phải bỏ trống các trường bank_*");
}
