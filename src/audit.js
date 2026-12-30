// Nhat ky: ai, luc nao, lam gi, duoc phep hay bi chan. Moi ngay mot tep JSONL, chi ghi them.
// Khong ghi ma ca nhan, token, noi dung chung tu; chi ghi loai, so chung tu va tong tien de doi chieu.
import fs from "node:fs";
import path from "node:path";
import { mask } from "./http.js";

const cut = (v, n = 80) => String(v ?? "").slice(0, n);
export class AuditLog {
  constructor(dir) { this.dir = path.join(dir, "nhat-ky"); }
  fileFor(d = new Date()) {
    // Ngay theo gio Viet Nam de quan tri tra cuu dung ngay lam viec.
    return path.join(this.dir, `${new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10)}.jsonl`);
  }
  // Nem loi neu khong ghi duoc: noi goi quyet dinh (lenh GHI du lieu thi dung lai).
  write(rec) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const line = mask(JSON.stringify({ luc: new Date().toISOString(), ...rec })).replace(/[\r\n]+/g, " ");
    fs.appendFileSync(this.fileFor(), line + "\n", { mode: 0o600 });
  }
  tryWrite(rec) {
    try { this.write(rec); return true; } catch (e) { process.stderr.write(`[misa-mcp] KHÔNG ghi được nhật ký: ${e.message}\n`); return false; }
  }
}

// Tom tat noi dung ghi: loai va so chung tu, toi da 20 ban ghi.
export function summarizeWrite(body) {
  if (!body || typeof body !== "object") return undefined;
  const rows = Array.isArray(body) ? body : [...(Array.isArray(body.voucher) ? body.voucher : []), ...(Array.isArray(body.dictionary) ? body.dictionary : [])];
  const src = rows.length ? rows : [body];
  const PICK = /^(voucher_type|dictionary_type|refno|org_refno|org_refid|refid|account_object_code|inventory_item_code|stock_code|total_amount|totalamount|invoiceno|id|code)$/i;
  return {
    so_ban_ghi: src.length,
    ban_ghi: src.slice(0, 20).map((r) => (r && typeof r === "object" ? Object.fromEntries(Object.entries(r).filter(([k, v]) => PICK.test(k) && ["string", "number"].includes(typeof v)).slice(0, 8).map(([k, v]) => [cut(k, 40), typeof v === "number" ? v : cut(v)])) : cut(r))),
  };
}
