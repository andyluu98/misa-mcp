// Nhat ky: ai, luc nao, lam gi, duoc phep hay bi chan. Moi ngay mot tep JSONL, chi ghi them.
// Khong ghi ma ca nhan, token, noi dung chung tu; chi ghi loai, so chung tu va tong tien de doi chieu.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { mask } from "./http.js";

// Bo ky tu dieu khien, cat ngan truoc roi moi che bi mat (che tren tung chuoi, khong che tren dong JSON da ghep: tranh lam hong dong).
const clean = (v, n = 300) => mask(String(v ?? "").slice(0, n + 200).replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ")).slice(0, n);
function tidy(v, depth = 0) {
  if (typeof v === "string") return clean(v);
  if (v === null || ["number", "boolean", "undefined"].includes(typeof v)) return v;
  if (depth > 5) return "[...]";
  if (Array.isArray(v)) return v.slice(0, 30).map((x) => tidy(x, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [clean(k, 60), tidy(x, depth + 1)]));
}
export class AuditLog {
  constructor(dir) { this.dir = path.join(dir, "nhat-ky"); }
  fileFor(d = new Date()) {
    // Ngay theo gio Viet Nam de quan tri tra cuu dung ngay lam viec.
    return path.join(this.dir, `${new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10)}.jsonl`);
  }
  // Nem loi neu khong ghi duoc: noi goi quyet dinh (lenh GHI du lieu thi dung lai).
  write(rec) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const line = JSON.stringify({ luc: new Date().toISOString(), ...tidy(rec) });
    JSON.parse(line); // dong hong thi coi nhu khong ghi duoc
    fs.appendFileSync(this.fileFor(), line + "\n", { mode: 0o600 });
  }
  tryWrite(rec) {
    try { this.write(rec); return true; } catch (e) { process.stderr.write(`[misa-mcp] KHÔNG ghi được nhật ký: ${e.message}\n`); return false; }
  }
}

// Tom tat noi dung ghi: ma bam cua toan bo body (doi chieu khi can) va cac truong chinh cua toi da 20 ban ghi.
// Danh sach truong co thu tu co dinh, moi ten lay toi da 2 cach viet: nguoi gui khong the chen truong rac de day truong that ra ngoai.
const FIELDS = ["voucher_type", "dictionary_type", "reftype", "org_refno", "refno", "org_refid", "refid", "account_object_code", "inventory_item_code", "stock_code", "total_amount", "totalamount", "invno", "invoiceno", "id", "code"];
export function summarizeWrite(body) {
  if (!body || typeof body !== "object") return undefined;
  const rows = Array.isArray(body) ? body : [...(Array.isArray(body.voucher) ? body.voucher : []), ...(Array.isArray(body.dictionary) ? body.dictionary : [])];
  const src = rows.length ? rows : [body];
  const brief = (r) => {
    if (!r || typeof r !== "object") return clean(r, 80);
    const es = Object.entries(r).filter(([, v]) => ["string", "number"].includes(typeof v));
    return Object.fromEntries(FIELDS.flatMap((f) => es.filter(([k]) => k.toLowerCase() === f).slice(0, 2)).map(([k, v]) => [k, typeof v === "number" ? v : clean(v, 80)]));
  };
  return { ma_bam: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex"), so_ban_ghi: src.length, ban_ghi: src.slice(0, 20).map(brief) };
}
