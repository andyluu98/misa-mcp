// Ngan rieng cua tung nguoi cho ky so: phien eSign, WeSign, tep tam, giao dich ky. CHI nam trong bo nho.
// Chu ngan duoc xac dinh bang ngu canh cua lenh dang chay (asPerson), khong bao gio bang tham so nguoi goi gui len.
// Moi lan mo ngan deu doi chieu voi kho nhan vien: khoa nguoi, cap lai ma, het han => ngan bi xoa ngay.
import path from "node:path";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const als = new AsyncLocalStorage();
const boxes = new Map(); // khoa chu -> { owner, ESIGN, WESIGN, files, jobs, preps }
const SERVER_SESSION_MS = 12 * 3600e3; // may chu: toi da mot ngay lam viec roi dang nhap lai, du token MISA con han
export const MAX_FILE = 15 * 1024 * 1024;
const MAX_USER_BYTES = 60 * 1024 * 1024, MAX_ALL_BYTES = 400 * 1024 * 1024, MAX_USER_FILES = 100;
const FILE_MS = { goc: 60 * 60e3, ket_qua: 12 * 3600e3 };

const PERSONAL = { key: "", personal: true, alive: () => true };
// store + id: nhan vien o che do may chu. Phien ban ma duoc chup luc bat dau lenh: ma doi giua chung thi ket qua dang nhap bi bo.
export function ownerFor(store, id) {
  const ver = store.get(id)?.phien_ban;
  return { key: `${store.dir}|${id}`, id, ver, personal: false, alive: () => { try { const u = store.get(id); return !!u && ver !== undefined && u.phien_ban === ver && !store.why(u); } catch { return false; } } };
}
export const asPerson = (principal, fn) => als.run(principal ? ownerFor(principal.store, principal.id) : PERSONAL, fn);
export const asOwner = (owner, fn) => als.run(owner, fn);
export const owner = () => als.getStore() || PERSONAL;

export function box() {
  const o = owner();
  // Kiem nguoi goi TRUOC khi dong vao ngan: lenh con chay cua ma cu khong duoc xoa ngan cua ma moi.
  if (!o.alive()) throw new Error("Tài khoản đã bị khóa hoặc mã cá nhân đã đổi. Phiên ký số đã bị hủy.");
  let b = boxes.get(o.key);
  if (b && (b.owner.ver !== o.ver || !b.owner.alive())) { boxes.delete(o.key); b = null; }
  if (!b) boxes.set(o.key, (b = { owner: o, files: new Map(), jobs: new Map(), preps: new Map() }));
  return b;
}
// Xem ngan ma khong tao va khong nem loi (dung cho misa_status).
export const peek = () => { try { return box(); } catch { return null; } };

export function saveSession(code, { headers, exp, refresh, user }, { renew } = {}) {
  const o = owner(), b = box();
  if (renew && b[code] !== renew) return b[code]; // trong luc lam moi token, nguoi dung da dang nhap lai: giu phien moi hon
  const cap = o.personal ? Infinity : (renew ? renew.cap : Date.now() + SERVER_SESSION_MS);
  b[code] = { headers, refresh, user: user ?? renew?.user, cap, exp: Math.min(exp, cap), at: Date.now() };
  // Doi tai khoan ky: ban xem truoc lam bang tai khoan cu khong con dung duoc.
  if (!renew) for (const [k, p] of b.preps) if (p.code === code) b.preps.delete(k);
  return b[code];
}
export const getSession = (code) => peek()?.[code] || null;
export function dropSession(code) { const b = peek(); if (b) delete b[code]; }

// ---- Tep ----
export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
// Tinh ca ban tep MISA tra ve luc bam (documentBytes) dang giu cho cac giao dich ky.
const bytesOf = (b) => [...b.files.values()].reduce((a, f) => a + f.buf.length, 0) + (b.up?.size || 0) + [...b.preps.values(), ...b.jobs.values()].reduce((a, x) => a + x.docs.reduce((n, d) => n + String(d.hash?.documentBytes ?? "").length, 0), 0);
export function prune() {
  const now = Date.now();
  for (const [k, b] of boxes) {
    if (!b.owner.alive()) { boxes.delete(k); continue; }
    for (const c of ["ESIGN", "WESIGN"]) if (b[c] && (b[c].cap <= now || (b[c].exp <= now && !b[c].refresh))) delete b[c];
    for (const [id, f] of b.files) if (f.exp <= now) b.files.delete(id);
    for (const [id, j] of b.jobs) if (j.exp <= now) b.jobs.delete(id);
    for (const [id, p] of b.preps) if (p.exp <= now) b.preps.delete(id);
    if (b.up?.exp <= now) delete b.up;
    if (!b.up && !b.ESIGN && !b.WESIGN && !b.files.size && !b.jobs.size && !b.preps.size) boxes.delete(k);
  }
}
// Ten tep an toan: chi ten, khong duong dan, khong ky tu dieu khien hay dao chieu chu (ten gia dang "...fdp.exe").
export function cleanFileName(raw) {
  let n = path.win32.basename(String(raw || "").normalize("NFC")).replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF<>:"/\\|?*]/g, "_").trim().replace(/^\.+/, "");
  const ext = path.extname(n).toLowerCase();
  n = path.basename(n, path.extname(n)).slice(0, 80).trim() || "tep";
  return (n + ext).replace(/\p{Cs}/gu, "_"); // nua ky tu ghep do cat: lam hong viec ma hoa ten luc tai ve
}
const isXml = (buf) => /^\s*<[?A-Za-z!_]/.test(buf.subarray(0, 200).toString("utf8").replace(/^\uFEFF/, ""));
const KINDS = {
  ".pdf": ["pdf", (b) => b.subarray(0, 1024).includes("%PDF-")],
  ".xml": ["xml", isXml],
  ".docx": ["word", (b) => b.subarray(0, 4).equals(Buffer.from("PK\u0003\u0004"))],
  ".xlsx": ["excel", (b) => b.subarray(0, 4).equals(Buffer.from("PK\u0003\u0004"))],
};
export const FILE_EXT = Object.keys(KINDS);
// Loai theo duoi va theo noi dung that: tep doi duoi bi tu choi.
export function checkFile(ten, buf) {
  const k = KINDS[path.extname(ten).toLowerCase()];
  if (!k) throw new Error(`Chỉ nhận tệp ${FILE_EXT.join(", ")}.`);
  if (!buf.length) throw new Error("Tệp rỗng.");
  if (buf.length > MAX_FILE) throw new Error(`Tệp vượt quá ${MAX_FILE / 1048576} MB.`);
  if (!k[1](buf)) throw new Error(`Nội dung tệp không đúng định dạng ${path.extname(ten)}.`);
  if (k[0] === "xml") {
    if (/<!(DOCTYPE|ENTITY)/i.test(buf.toString("latin1").replace(/\0/g, ""))) throw new Error("Tệp XML có khai báo DOCTYPE hoặc ENTITY nên bị từ chối.");
    // Gui len MISA duoi dang chuoi: tep khong phai UTF-8 se bi doi noi dung.
    if (!Buffer.from(buf.toString("utf8"), "utf8").equals(buf)) throw new Error("Tệp XML phải dùng bảng mã UTF-8.");
  }
  return k[0];
}
export function assertRoom(extra) {
  prune();
  const b = box();
  if (b.files.size >= MAX_USER_FILES || bytesOf(b) + extra > MAX_USER_BYTES) throw new Error("Kho tệp tạm của anh/chị đã đầy. Xóa bớt tệp bằng công cụ ky_so_tep (viec: xoa) rồi thử lại.");
  if ([...boxes.values()].reduce((a, x) => a + bytesOf(x), 0) + extra > MAX_ALL_BYTES) throw new Error("Bộ nhớ tạm của máy chủ đang đầy. Thử lại sau ít phút.");
}
// Gui tep len MISA, nhan tep ve: moi lan nhan ban tep nhieu lan trong bo nho. Moi nguoi mot viec, ca may chu hai viec; viec khac cho toi luot.
const MAX_HEAVY = 2, HEAVY_WAIT_MS = 45e3;
let heavyNow = 0;
export async function heavy(fn) {
  const b = box(), until = Date.now() + HEAVY_WAIT_MS;
  while (b.ban || heavyNow >= MAX_HEAVY) {
    if (Date.now() > until) throw new Error("Máy chủ đang xử lý các tệp khác. Thử lại sau ít phút.");
    await new Promise((r) => setTimeout(r, 50));
  }
  b.ban = true; heavyNow++;
  try { return await fn(); } finally { b.ban = false; heavyNow--; }
}
// nguon: "goc" (nguoi dung dua vao) hoac "ket_qua" (tep da ky).
export function addFile({ ten, buf, nguon = "goc", loai, thu_muc, kieu }) {
  assertRoom(buf.length);
  const f = { id: `tep_${crypto.randomBytes(9).toString("base64url")}`, ten: cleanFileName(ten), buf, sha: sha256(buf), nguon, loai, thu_muc, kieu, at: Date.now(), exp: Date.now() + FILE_MS[nguon] };
  if (nguon === "goc") f.loai = checkFile(f.ten, buf);
  box().files.set(f.id, f);
  return f;
}
export function getFile(id) {
  prune();
  const f = box().files.get(id);
  if (!f) throw new Error(`Không có tệp "${String(id).slice(0, 40)}" trong kho tạm của anh/chị (tệp chỉ giữ trong thời gian ngắn). Đưa tệp vào lại bằng ky_so_tep.`);
  return f;
}
export const fileView = (f) => ({ tep: f.id, ten: f.ten, kich_thuoc: f.buf.length, sha256: f.sha, nguon: f.nguon === "goc" ? "tệp gốc" : "tệp kết quả", giu_den: new Date(f.exp).toISOString() });

export const resetBoxes = () => boxes.clear(); // cho kiem thu
