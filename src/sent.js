// So chung tu tung nguoi da gui (org_refid do he thong dat), de nguoi bi gioi han xem duoc ket qua xu ly cua dung chung tu cua minh.
// Ghi xuong dia TRUOC khi gui, ben qua khoi dong lai. Moi nguoi giu toi da 2000 chung tu trong 180 ngay gan nhat.
import fs from "node:fs";
import path from "node:path";
import { writePrivate } from "./users.js";

const MAX = 2000, KEEP_MS = 180 * 86400e3;
export class SentLog {
  constructor(dir) { this.file = path.join(dir, "chung-tu-da-gui.json"); this.db = null; }
  // Tep hong: cat sang ben va bat dau lai (nguoi bi gioi han tam khong thay ket qua cu, khong thay cua nguoi khac).
  load() {
    if (this.db) return this.db;
    let v = {};
    try { v = JSON.parse(fs.readFileSync(this.file, "utf8")); } catch (e) { if (e.code !== "ENOENT") { if (!(e instanceof SyntaxError)) throw e; fs.renameSync(this.file, `${this.file}.${Date.now()}.hong`); } }
    const ok = (l) => Array.isArray(l) && l.every((x) => Array.isArray(x) && typeof x[0] === "string" && Number.isFinite(x[1]));
    return (this.db = new Map(Object.entries(v && typeof v === "object" ? v : {}).filter(([, l]) => ok(l))));
  }
  live(l = []) { const old = Date.now() - KEEP_MS; return l.filter(([, t]) => t > old).slice(-MAX); }
  // Khoa gom ca thoi diem tao tai khoan: ma nhan vien dung lai cho nguoi moi thi khong thua huong cua nguoi cu.
  static key(u) { return `${u.id}|${u.tao_luc || ""}`; }
  // list = [{ id, loai: voucher_type, so: so chung tu }]
  add(u, list) {
    const db = new Map(this.load()), now = Date.now(), k = SentLog.key(u);
    db.set(k, [...(db.get(k) || []), ...list.map((x) => [String(x.id).toLowerCase(), now, x.loai, x.so && String(x.so).slice(0, 60)])]);
    for (const [q, l] of db) { const x = this.live(l); if (x.length) db.set(q, x); else db.delete(q); }
    writePrivate(this.file, JSON.stringify(Object.fromEntries(db)));
    this.db = db;
  }
  list(u) { return this.live(this.load().get(SentLog.key(u))).map(([id, luc, loai, so]) => ({ id, luc, loai, so })); }
}
