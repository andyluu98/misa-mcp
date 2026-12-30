// Tep hoa don (PDF, XML, ZIP) MISA tra ve dang chuoi base64 hoac byte: de nguyen trong ket qua thi vua dai qua muc cat vua khong ai mo duoc.
//  - Chay tren may ca nhan: luu vao thu muc tren chinh may do, tra duong dan.
//  - May chu nhieu nguoi: KHONG ghi ra dia. Giu trong bo nho, tra duong lien ket ngau nhien het han sau 15 phut.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { env } from "./config.js";

const TTL_MS = 15 * 60e3, MAX_USER = 40e6, MAX_ALL = 200e6, MAX_OPENS = 10;
export const TYPES = { pdf: "application/pdf", xml: "application/xml", zip: "application/zip", html: "text/html" };

export function sniff(buf) {
  if (buf.length < 5) return null;
  const h = buf.subarray(0, 300).toString("latin1");
  if (h.startsWith("%PDF-")) return "pdf";
  if (h.startsWith("PK\u0003\u0004")) return "zip";
  const t = h.replace(/^\u00EF\u00BB\u00BF/, "").trimStart();
  if (/^<(\?xml|HDon|TDiep|BLai)/i.test(t)) return "xml";
  if (/^<(!doctype html|html)/i.test(t)) return "html";
  return null;
}
// Chuoi trong JSON: noi dung XML, HTML de tho, hoac base64 cua PDF, ZIP, XML.
export function fileOf(s) {
  if (typeof s !== "string" || s.length < 40) return null;
  const raw = sniff(Buffer.from(s.slice(0, 400)));
  if (raw) return { buf: Buffer.from(s, "utf8"), kieu: raw };
  if (!/^(JVBERi|UEsDB|PD94bWw|77u\/|PEhEb2)/.test(s) || !/^[A-Za-z0-9+/\s]+={0,2}\s*$/.test(s)) return null;
  const buf = Buffer.from(s, "base64"), kieu = sniff(buf);
  return kieu && { buf, kieu };
}
const safeName = (v) => String(v ?? "").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80);
const size = (n) => (n < 1024 ? `${n} byte` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// ---- May ca nhan ----
export const localDir = () => path.resolve(env("MISA_DOWNLOAD_DIR", path.join(os.homedir(), "Downloads", "misa-mcp")));
function saveLocal(ten, kieu, buf) {
  const dir = localDir();
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 1000; i++) {
    const f = path.join(dir, `${ten}${i ? `_${i + 1}` : ""}.${kieu}`);
    try { fs.writeFileSync(f, buf, { flag: "wx", mode: 0o600 }); return { ten: path.basename(f), duong_dan: f }; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (fs.statSync(f).size === buf.length && fs.readFileSync(f).equals(buf)) return { ten: path.basename(f), duong_dan: f }; // tai lai dung tep cu: khong nhan ban
    }
  }
  throw new Error("thư mục tải về có quá nhiều tệp trùng tên");
}

// ---- May chu ----
export class FileStore {
  constructor(publicUrl) { this.base = new URL("/tep/", publicUrl).href; this.m = new Map(); }
  sweep(now = Date.now()) { for (const [k, f] of this.m) if (f.exp <= now) this.m.delete(k); }
  total(user) { let n = 0; for (const f of this.m.values()) if (!user || f.user === user) n += f.buf.length; return n; }
  put(user, ten, kieu, buf) {
    this.sweep();
    // Day thi bo tep cu nhat cua chinh nguoi do, khong dung toi tep cua nguoi khac.
    for (const [k, f] of this.m) { if (this.total(user) + buf.length <= MAX_USER) break; if (f.user === user) this.m.delete(k); }
    if (buf.length > MAX_USER || this.total() + buf.length > MAX_ALL) throw new Error("tệp quá lớn hoặc máy chủ đang giữ nhiều tệp; tải ít hóa đơn hơn hoặc thử lại sau 15 phút");
    const ma = crypto.randomBytes(32).toString("base64url"), exp = Date.now() + TTL_MS;
    this.m.set(ma, { user, ten: `${ten}.${kieu}`, kieu, buf, exp, mo: 0 });
    return { lien_ket: this.base + ma, het_han: new Date(exp + 7 * 3600e3).toISOString().slice(11, 16) + " giờ Việt Nam" };
  }
  for(user) { return (ten, kieu, buf) => this.put(user, ten, kieu, buf); }
  // active(user) = nguoi do con duoc dung he thong khong: khoa nhan vien thi lien ket da phat cung chet.
  handler(active, log = () => {}) {
    return (req, res) => {
      this.sweep();
      const f = /^[\w-]{43}$/.test(req.params.ma) ? this.m.get(req.params.ma) : null;
      let ok = false;
      try { ok = !!f && active(f.user); } catch { /* kho nhan vien hong: khong cho tai */ }
      if (!ok) return res.status(404).type("text/plain; charset=utf-8").set("Cache-Control", "no-store").send("Liên kết không tồn tại hoặc đã hết hạn. Quay lại Claude và tải lại hóa đơn.");
      if (req.method !== "HEAD") { if (++f.mo >= MAX_OPENS) this.m.delete(req.params.ma); log({ su_kien: "tai_tep", nguoi: f.user, tep: f.ten }); }
      // Luon tai ve, khong mo ngay trong ten mien nay (tep XML, HTML do ben ngoai soan).
      res.set({ "Content-Type": f.kieu === "html" ? "application/octet-stream" : TYPES[f.kieu], "Content-Disposition": `attachment; filename="${f.ten}"`, "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" });
      res.end(f.buf);
    };
  }
}

// ---- Thay noi dung tep trong ket qua ----
const NAME_KEYS = ["transactionid", "invoiceid", "refid", "id"];
const XML_INLINE = 30000, XML_TOTAL = 60000;
// put(ten, kieu, buf) = noi cat tep; bo trong = may ca nhan. Tra ve { data, tep: [...] }.
export function extractFiles(data, { put = saveLocal, ten = "hoa-don" } = {}) {
  const tep = [];
  let inline = 0;
  const save = (f, name) => {
    const out = { ten: `${name}.${f.kieu}`, kich_thuoc: size(f.buf.length) };
    try { Object.assign(out, put(name, f.kieu, f.buf)); } catch (e) { out.loi = `Không giao được tệp: ${e.message}`; }
    tep.push(out);
    // XML ngan thi kem noi dung de Claude doc duoc; ban goc nguyen ven la tep.
    if (f.kieu === "xml" && f.buf.length <= XML_INLINE && inline + f.buf.length <= XML_TOTAL) { inline += f.buf.length; return { ...out, noi_dung: f.buf.toString("utf8") }; }
    return out;
  };
  const walk = (v, name, depth) => {
    if (depth > 12) return v;
    if (typeof v === "string") { const f = fileOf(v); return f ? save(f, name) : v; }
    if (Array.isArray(v)) return v.map((x) => walk(x, name, depth + 1));
    if (!v || typeof v !== "object") return v;
    const own = Object.entries(v).find(([k, x]) => NAME_KEYS.includes(k.toLowerCase()) && typeof x === "string" && x);
    const n = own ? `${ten}_${safeName(own[1])}` : name;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, n, depth + 1)]));
  };
  return { data: walk(data, ten, 0), tep };
}
export function bytesFile(buf, { put = saveLocal, ten = "hoa-don" } = {}) {
  const kieu = sniff(buf);
  if (!kieu) return null;
  return extractFiles({ d: buf.toString("base64") }, { put, ten }).tep[0];
}
export const FILE_NOTE = (server) => (server ? "Bấm liên kết để tải tệp (giữ trong bộ nhớ máy chủ 15 phút, tối đa 10 lần mở). Ai có liên kết đều tải được, chỉ gửi cho người cần." : "Tệp đã lưu trên máy này theo duong_dan.");
export { safeName };
