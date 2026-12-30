// Tra danh muc AMIS Ke toan (tai khoan, doi tuong, kho, tai khoan ngan hang) truoc khi gui chung tu, co nho dem ngan.
// Danh muc hang hoa co bo doc rieng (amiskt-units.js) vi can don vi quy doi.
const KEYS = { 1: ["account_object_id", "account_object_code"], 3: ["stock_id", "stock_code"], 5: ["account_id", "account_number"], 8: ["bank_account_id", "bank_account_number"] };
const PAGE = 1000, MAX_PAGES = 100, CACHE_MS = 120000, READ_MS = 30000;

export const norm = (v) => String(v ?? "").normalize("NFC").trim().toLowerCase();
export const blank = (v) => v === undefined || v === null || (typeof v === "string" && /^\s*(0{8}(-0{4}){3}-0{12})?\s*$/.test(v));

const caches = new WeakMap(); // ham doc -> Map(data_type -> ban nho dem)
function fresh(readDict, dt) {
  const c = { at: Date.now(), byId: new Map(), byCode: new Map(), rows: [], seen: new Set(), skip: 0, pages: 0, done: false, tail: Promise.resolve() };
  if (!caches.has(readDict)) caches.set(readDict, new Map());
  caches.get(readDict).set(dt, c);
  return c;
}
async function more(c, readDict, dt, deadline) {
  const left = deadline - Date.now();
  if (left <= 0 || c.pages >= MAX_PAGES) throw new Error("danh mục quá dài, chưa đọc hết trong thời gian cho phép");
  let timer;
  const rows = await Promise.race([
    readDict(dt, PAGE, c.skip),
    new Promise((_, no) => { timer = setTimeout(() => no(new Error("MISA trả danh mục quá chậm")), left); }),
  ]).finally(() => clearTimeout(timer));
  const [id, code] = KEYS[dt], before = c.seen.size;
  for (const x of rows || []) {
    const k = norm(x?.[id]) || norm(x?.[code]);
    if (!k || c.seen.has(k)) continue;
    c.seen.add(k);
    c.rows.push(x);
    if (!blank(x[id])) c.byId.set(norm(x[id]), x);
    if (!blank(x[code])) c.byCode.set(norm(x[code]), [...(c.byCode.get(norm(x[code])) || []), x]);
  }
  c.pages++;
  c.skip += rows?.length || 0;
  if (c.seen.size === before) c.done = true;
}
// wants = [{ id, code }]. Tra ve { find(want) -> { row } | { missing } | { clash }, rows, empty }. all = true: doc het danh muc.
// Nem loi khi khong doc duoc: noi goi phai noi ro la CHUA doi chieu, khong ket luan la ma sai.
export async function lookup(readDict, dt, wants, all = false) {
  const has = (c) => wants.every((w) => (blank(w.id) || c.byId.has(norm(w.id))) && (blank(w.code) || c.byCode.has(norm(w.code))));
  const read = async (c) => {
    const run = c.tail.then(async () => {
      const deadline = Date.now() + READ_MS;
      while (!c.done && (all || !has(c))) await more(c, readDict, dt, deadline);
    });
    c.tail = run.catch(() => {});
    await run;
    return c;
  };
  let c = caches.get(readDict)?.get(dt);
  const old = c && Date.now() - c.at < CACHE_MS;
  if (!old) c = fresh(readDict, dt);
  await read(c);
  if (!has(c) && old) c = await read(fresh(readDict, dt)); // nguoi dung co the vua tao ma nay tren MISA: khong ket luan tu ban nho dem
  const find = ({ id, code }) => {
    const a = blank(id) ? null : c.byId.get(norm(id)), l = blank(code) ? null : c.byCode.get(norm(code)) || [];
    if ((!blank(id) && !a) || (l && !l.length)) return { missing: true };
    if (a && l && !l.includes(a)) return { clash: a };
    if (!a && l.length > 1) return { missing: true, many: l.length };
    return { row: a || l[0] };
  };
  return { find, rows: c.rows, empty: c.done && !c.rows.length };
}
