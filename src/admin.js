#!/usr/bin/env node
// Lenh quan ly cho quan tri cong ty: them, khoa nhan vien, doi vai tro, cap lai ma, xem nhat ky, tu kiem tra.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { env, allowWrite, PRODUCTS, configured, REPO_ROOT } from "./config.js";
import { UserStore, dataDir, writePrivate } from "./users.js";
import { DEFAULT_ROLES, SCOPES } from "./permissions.js";
import { AuditLog } from "./audit.js";
import { serverConfig } from "./http-server.js";

const HELP = `Quản lý nhân viên dùng MISA MCP

  them "<họ tên>" --vai-tro <mã vai trò> [--ngay 365]   Thêm nhân viên, in mã cá nhân (chỉ hiện một lần)
  ds                                                   Danh sách nhân viên
  doi-vai-tro <mã nhân viên> <mã vai trò>              Đổi vai trò, có hiệu lực ngay
  khoa <mã nhân viên>                                  Khóa ngay, ngắt mọi kết nối đang mở
  mo-khoa <mã nhân viên>                               Mở khóa (nhân viên phải đăng nhập lại)
  cap-lai-ma <mã nhân viên> [--ngay 365]               Cấp mã mới, mã cũ mất hiệu lực ngay
  ngat-tat-ca | mo-tat-ca                              Ngắt khẩn cấp hoặc mở lại cho toàn công ty
  vai-tro                                              Xem các vai trò và quyền
  xuat-vai-tro                                         Tạo tệp vai-tro.json để sửa quyền theo công ty
  dung-vai-tro-mau                                     Bỏ vai trò riêng, quay về vai trò mẫu
  nhat-ky [--ngay 2027-01-15] [--nguoi nv001] [--bi-chan] [--so 50]   Xem nhật ký
  kiem-tra                                             Tự kiểm tra cấu hình an toàn
`;
const out = (s = "") => process.stdout.write(s + "\n");
const vnDate = (iso) => new Date(Date.parse(iso) + 7 * 3600e3).toISOString().slice(0, 10).split("-").reverse().join("/");
const table = (rows) => { const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length))); for (const r of rows) out(r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd()); };
function expiry(days) {
  const n = days === undefined ? 365 : Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 730) throw new Error("--ngay phải là số ngày từ 1 đến 730.");
  return new Date(Date.now() + n * 86400e3).toISOString();
}
function showCode(id, code) {
  out(`Mã nhân viên: ${id}`);
  out("Mã cá nhân (chỉ hiện một lần, gửi riêng cho đúng người, không gửi vào nhóm chat):");
  out(`\n  ${code}\n`);
  try { out(`Địa chỉ kết nối: ${new URL("/mcp", serverConfig().publicUrl)}`); } catch { /* chua dat MISA_PUBLIC_URL */ }
}

// Danh sach kiem: [dat | canh_bao | loi, noi dung]
export function selfCheck(store) {
  const r = [];
  const add = (ok, good, bad, level = "loi") => r.push([ok ? "dat" : level, ok ? good : bad]);
  try { const c = serverConfig(); r.push(["dat", `Địa chỉ công khai ${c.publicUrl.origin}, cổng nội bộ ${c.host}:${c.port}`]); add(c.publicUrl.protocol === "https:", "Dùng HTTPS", "Địa chỉ công khai chưa dùng HTTPS (chỉ chấp nhận khi chạy thử trên máy).", "canh_bao"); } catch (e) { r.push(["loi", e.message]); }
  try { const n = Object.keys(store.roles()).length; r.push(["dat", `Tệp vai trò hợp lệ (${n} vai trò${fs.existsSync(store.rolesFile) ? ", công ty tự sửa" : ", mẫu có sẵn"})`]); } catch (e) { r.push(["loi", e.message]); }
  try {
    const d = store.data(), now = Date.now();
    const active = d.nhan_vien.filter((u) => !u.khoa);
    add(d.nhan_vien.length > 0, `${d.nhan_vien.length} nhân viên, ${active.length} đang mở`, "Chưa có nhân viên nào.", "canh_bao");
    if (d.ngat_toan_bo) r.push(["canh_bao", "Hệ thống đang ở trạng thái ngắt toàn bộ."]);
    const soon = active.filter((u) => Date.parse(u.het_han) - now < 14 * 86400e3);
    if (soon.length) r.push(["canh_bao", `Mã đã hoặc sắp hết hạn trong 14 ngày: ${soon.map((u) => u.id).join(", ")}`]);
    const lost = active.filter((u) => !store.roles()[u.vai_tro]);
    if (lost.length) r.push(["loi", `Nhân viên có vai trò không tồn tại: ${lost.map((u) => u.id).join(", ")}`]);
  } catch (e) { r.push(["loi", `Kho nhân viên: ${e.message}`]); }
  if (process.platform !== "win32") {
    for (const f of [process.env.MISA_ENV_FILE || path.join(REPO_ROOT, ".env"), store.dir, store.file, path.join(store.dir, "phien-dang-nhap.json")]) {
      if (!fs.existsSync(f)) continue;
      const m = fs.statSync(f).mode & 0o777;
      add((m & 0o007) === 0 && (m & 0o020) === 0, `Quyền tệp ${f} (${m.toString(8)})`, `Tệp ${f} đang mở quá rộng (${m.toString(8)}). Chạy: chmod o-rwx,g-w "${f}"`);
    }
  } else r.push(["canh_bao", "Đang chạy trên Windows: không kiểm được quyền tệp. Máy chủ thật nên dùng Linux."]);
  r.push([allowWrite() ? "canh_bao" : "dat", allowWrite() ? "Chế độ ghi đang BẬT: nhân viên có quyền ghi có thể đẩy dữ liệu lên MISA (vẫn phải xác nhận từng lệnh)." : "Chế độ ghi đang TẮT: chỉ xem."]);
  const ready = Object.keys(PRODUCTS).filter((c) => configured(c).ok);
  add(ready.length > 0, `Sản phẩm MISA đã cấu hình: ${ready.join(", ")}`, "Chưa cấu hình sản phẩm MISA nào trong tệp .env.", "canh_bao");
  return r;
}

export function run(argv, store = new UserStore(dataDir())) {
  const { values: o, positionals: [cmd, a, b, ...rest] } = parseArgs({
    args: argv, allowPositionals: true,
    options: { "vai-tro": { type: "string" }, ngay: { type: "string" }, nguoi: { type: "string" }, "bi-chan": { type: "boolean" }, so: { type: "string" } },
  });
  if (rest.length) throw new Error(`Thừa tham số: ${rest.join(" ")}. Tên có dấu cách phải đặt trong dấu ngoặc kép.`);
  const audit = new AuditLog(store.dir);
  const log = (viec, nguoi, them) => audit.write({ su_kien: "quan_ly", viec, nguoi, ...them });
  const needArg = (v, what) => { if (!v) throw new Error(`Thiếu ${what}. Chạy lệnh "tro-giup" để xem cách dùng.`); return v; };
  switch (cmd) {
    case "them": {
      if (b) throw new Error("Tên có dấu cách phải đặt trong dấu ngoặc kép.");
      const { id, code } = store.add({ ten: needArg(a, "họ tên"), vai_tro: needArg(o["vai-tro"], "--vai-tro"), het_han: expiry(o.ngay) });
      log("them", id, { vai_tro: o["vai-tro"] });
      showCode(id, code);
      break;
    }
    case "ds": {
      const d = store.data();
      if (d.ngat_toan_bo) out("HỆ THỐNG ĐANG NGẮT TOÀN BỘ (mở lại: mo-tat-ca)\n");
      if (!d.nhan_vien.length) return out("Chưa có nhân viên nào.");
      table([["MÃ", "HỌ TÊN", "VAI TRÒ", "HẾT HẠN", "TRẠNG THÁI"], ...d.nhan_vien.map((u) => [u.id, u.ten, u.vai_tro, vnDate(u.het_han), u.khoa ? "đã khóa" : Date.parse(u.het_han) <= Date.now() ? "hết hạn" : "đang mở"])]);
      break;
    }
    case "doi-vai-tro": store.setRole(needArg(a, "mã nhân viên"), needArg(b, "mã vai trò")); log("doi_vai_tro", a, { vai_tro: b }); out(`Đã đổi vai trò của ${a} thành ${b}.`); break;
    case "khoa": store.setLocked(needArg(a, "mã nhân viên"), true); log("khoa", a); out(`Đã khóa ${a}. Mọi kết nối của người này mất hiệu lực ngay.`); break;
    case "mo-khoa": store.setLocked(needArg(a, "mã nhân viên"), false); log("mo_khoa", a); out(`Đã mở khóa ${a}. Người này cần kết nối lại trong Claude.`); break;
    case "cap-lai-ma": { const code = store.reissue(needArg(a, "mã nhân viên"), expiry(o.ngay)); log("cap_lai_ma", a); showCode(a, code); break; }
    case "ngat-tat-ca": store.setAllOff(true); log("ngat_tat_ca"); out("Đã ngắt toàn bộ. Không ai gọi được MISA qua hệ thống này cho tới khi chạy mo-tat-ca."); break;
    case "mo-tat-ca": store.setAllOff(false); log("mo_tat_ca"); out("Đã mở lại hệ thống."); break;
    case "vai-tro":
      for (const [id, r] of Object.entries(store.roles())) {
        const show = (l) => (l?.includes("*") ? "tất cả" : l?.length ? l.map((s) => SCOPES[s]).join("; ") : "không");
        out(`${id} (${r.ten})\n  Xem: ${show(r.xem)}\n  Ghi: ${show(r.ghi)}\n  Xóa: ${show(r.xoa)}${r.an_gia ? "\n  Ẩn giá mua, giá vốn theo tên trường MISA trả về (cần đối chiếu với dữ liệu thật)" : ""}\n`);
      }
      break;
    case "xuat-vai-tro":
      if (fs.existsSync(store.rolesFile)) throw new Error(`Đã có tệp ${store.rolesFile}, không ghi đè. Sửa trực tiếp tệp này.`);
      writePrivate(store.rolesFile, JSON.stringify(DEFAULT_ROLES, null, 2) + "\n");
      store.update(() => {}); // danh dau cong ty dung vai tro rieng
      log("xuat_vai_tro");
      out(`Đã tạo ${store.rolesFile}. Sửa xong chạy "vai-tro" để kiểm tra; tệp sai thì hệ thống chặn mọi người cho tới khi sửa đúng.\nMã nghiệp vụ dùng được:\n${Object.entries(SCOPES).map(([k, v]) => `  ${k}: ${v}`).join("\n")}`);
      break;
    case "dung-vai-tro-mau": store.useDefaultRoles(); log("dung_vai_tro_mau"); out("Đã quay về vai trò mẫu."); break;
    case "nhat-ky": {
      if (o.ngay && !/^\d{4}-\d{2}-\d{2}$/.test(o.ngay)) throw new Error("--ngay phải theo dạng 2027-01-15.");
      const f = o.ngay ? path.join(audit.dir, `${o.ngay}.jsonl`) : audit.fileFor();
      if (!fs.existsSync(f)) return out("Không có nhật ký cho ngày này.");
      let rows = fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { const r = JSON.parse(l); if (r && typeof r === "object" && Number.isFinite(Date.parse(r.luc))) return r; } catch { /* dong hong */ } return { su_kien: "DÒNG HỎNG, KIỂM TRA TỆP NHẬT KÝ", hong: true }; });
      if (o.nguoi) rows = rows.filter((r) => r.hong || r.nguoi === o.nguoi);
      if (o["bi-chan"]) rows = rows.filter((r) => r.hong || String(r.ket_qua).startsWith("bi_chan"));
      const n = Number(o.so || 50);
      const names = new Map(store.data().nhan_vien.map((u) => [u.id, u.ten]));
      // Bo ky tu dieu khien: noi dung nhat ky co phan do nguoi goi gui len, khong cho dieu khien man hinh cua quan tri.
      const clean = (s) => String(s ?? "").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F]/g, " ");
      for (const r of rows.slice(-n)) out(clean([r.hong ? "--:--:--" : new Date(Date.parse(r.luc) + 7 * 3600e3).toISOString().slice(11, 19), r.nguoi ? `${r.nguoi} ${names.get(r.nguoi) || ""}`.trim() : "-", r.su_kien, r.viec || r.cong_cu || "", r.lenh ? `${r.san_pham} ${r.lenh}` : "", r.ket_qua || "", r.ly_do || "", r.tham_so ? JSON.stringify(r.tham_so) : "", r.noi_dung ? JSON.stringify(r.noi_dung) : ""].filter(Boolean).join(" | ")));
      out(`\n${Math.min(n, rows.length)}/${rows.length} dòng.`);
      break;
    }
    case "kiem-tra": {
      const r = selfCheck(store);
      const mark = { dat: "ĐẠT      ", canh_bao: "LƯU Ý    ", loi: "CHƯA ĐẠT " };
      for (const [k, t] of r) out(mark[k] + t);
      const bad = r.filter(([k]) => k === "loi").length;
      out(bad ? `\nCòn ${bad} mục chưa đạt.` : "\nKhông có mục nào chưa đạt.");
      return bad ? 1 : 0;
    }
    case undefined: case "tro-giup": out(HELP); break;
    default: throw new Error(`Không có lệnh "${cmd}".\n\n${HELP}`);
  }
  return 0;
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  process.umask(0o077);
  try { process.exitCode = run(process.argv.slice(2)) || 0; } catch (e) { process.stderr.write(`LỖI: ${e.message}\n`); process.exitCode = 1; }
}
