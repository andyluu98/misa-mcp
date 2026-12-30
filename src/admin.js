#!/usr/bin/env node
// Lenh quan ly cho quan tri cong ty: nhan vien, vai tro, quyen them, nhat ky, tu kiem tra.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { env, allowWrite, PRODUCTS, configured, REPO_ROOT } from "./config.js";
import { UserStore, dataDir, vnDay, strangeKeys } from "./users.js";
import { DEFAULT_ROLES, SCOPES, ACTION_IDS, ACTION_NAMES, isScope, isSensitive, hasApi, roleAllows, roleWarnings, activeGrants, effectiveRole, parseRoles } from "./permissions.js";
import { LIMIT_PRODUCTS, OPENABLE, validLimit, limitLabel, limitText, limitAllows, limitedScopes, widens } from "./limits.js";
import { crmStockId, sameName } from "./limits-crm.js";
import { checkCrm, checkAsp } from "./connect-check.js";
import { AuditLog } from "./audit.js";
import { serverConfig } from "./http-server.js";

const HELP = `Quản lý nhân viên dùng MISA MCP. Nhiều nhân viên cùng lúc: nv001,nv004 (dấu phẩy, không dấu cách).

NHÂN VIÊN
  them "<họ tên>" --vai-tro <mã vai trò> [--ngay 365]   Thêm nhân viên, in mã cá nhân (chỉ hiện một lần)
  them-tu-tep < ds.csv > ma.csv                        Thêm cả danh sách. Mỗi dòng: họ tên,mã vai trò[,số ngày]
  ds                                                   Danh sách nhân viên
  xem <mã nhân viên>                                   Người này được làm gì, quyền từ đâu, đến ngày nào
  doi-vai-tro <mã nhân viên> <mã vai trò> [--xac-nhan] Đổi vai trò, có hiệu lực ngay (bỏ quyền thêm cũ, giữ giới hạn kho)
  doi-ten <mã nhân viên> "<họ tên mới>"
  gia-han <mã nhân viên> --ngay 365                    Gia hạn tính từ hôm nay, giữ nguyên mã cá nhân
  khoa <mã nhân viên>                                  Khóa ngay, ngắt mọi kết nối đang mở
  mo-khoa <mã nhân viên> [--ma-moi]                    Mở khóa; --ma-moi: cấp mã mới, mã cũ bỏ
  cap-lai-ma <mã nhân viên> [--ngay 365]               Cấp mã mới, mã cũ mất hiệu lực ngay

QUYỀN THÊM CHO RIÊNG MỘT NGƯỜI (luôn có hạn, tự hết)
  cap-quyen <mã nhân viên> <xem|ghi|xoa> <nghiệp vụ> --ngay 7 [--ly-do "..."] [--xac-nhan]
  thu-quyen <mã nhân viên> [<xem|ghi|xoa> <nghiệp vụ>] Thu một quyền thêm, hoặc tất cả
  quyen-them                                           Ai đang có quyền thêm

GIỚI HẠN CHO TỪNG NGƯỜI (tra kho, chi nhánh thật từ MISA). Nêu phần nào thì đổi phần đó, phần còn lại giữ nguyên
  kho                                                  Danh sách kho, chi nhánh trên MISA và kho trên CRM
  gioi-han <mã nhân viên> [phần cần đặt] [--xac-nhan]
      --kho KHO_A,KHO_B        Chỉ xem hàng hóa, tồn kho và lập phiếu kho trong các kho này; chức năng khác bị chặn
      --chi-nhanh <mã, id>     Thêm chi nhánh: xem công nợ, lập chứng từ mua, bán, thu, chi của chi nhánh đó (nếu vai trò cho phép)
      --phu-trach "Tên A,Tên B"  Trên CRM chỉ thấy khách hàng, liên hệ, đơn hàng do những người này phụ trách (tên đúng như trên CRM)
      --kho-crm <mã, id>       Trên CRM chỉ thấy và cập nhật tồn của các kho này
      --cho-xem doi_tuong,...  Mở xem số liệu CẢ CÔNG TY cho nghiệp vụ không tách được theo kho: ${OPENABLE.join(", ")}
      Ghi "khong" để bỏ một phần, ví dụ --cho-xem khong. Mở rộng phạm vi thì cần --xac-nhan.
      Đổi mã kho trên MISA thì chạy lại lệnh này, nếu không người đó không lập được phiếu
  bo-gioi-han <mã nhân viên> --xac-nhan                Bỏ mọi giới hạn, quay về đủ quyền của vai trò

VAI TRÒ (nhóm nhân sự). Không có --xac-nhan thì chỉ xem trước, chưa đổi gì
  vai-tro [<mã vai trò>]                               Xem các vai trò và quyền
  nghiep-vu                                            Danh sách mã nghiệp vụ dùng để phân quyền
  them-vai-tro <mã> "<tên>" --giong <mã vai trò có sẵn> [thay đổi] --xac-nhan
  sua-vai-tro <mã> [thay đổi] --xac-nhan
      thay đổi: --them-xem a,b  --bot-xem a,b  --them-ghi a,b  --bot-ghi a,b  --them-xoa a,b  --bot-xoa a,b
                --an-gia co|khong  --ten "<tên mới>"      (bớt trước, thêm sau; --bot-ghi tat-ca: bỏ hết quyền ghi)
  xoa-vai-tro <mã> --xac-nhan                          Chỉ xóa được khi không còn ai giữ
  xuat-vai-tro > ban-nhap.json                         Lấy toàn bộ vai trò ra tệp để sửa nhiều chỗ
  ap-dung-vai-tro [--xac-nhan] < ban-nhap.json         Kiểm tra, so sánh rồi mới áp dụng
  dung-vai-tro-mau --xac-nhan                          Bỏ vai trò riêng, quay về vai trò mẫu

TRA CỨU VÀ VẬN HÀNH
  ai-duoc <xem|ghi|xoa> <nghiệp vụ>                    Ai đang được làm việc này
  lich-su-quyen [<mã nhân viên hoặc vai trò>]          Ai đổi quyền gì, lúc nào
  nhat-ky [--ngay 2027-01-15] [--nguoi nv001] [--bi-chan] [--so 50]   Xem nhật ký
  thu-ket-noi                                          Gọi thử MISA bằng cấu hình hiện tại (chỉ đọc)
  kiem-tra                                             Tự kiểm tra cấu hình an toàn
  ngat-tat-ca | mo-tat-ca                              Ngắt khẩn cấp hoặc mở lại cho toàn công ty
`;
const out = (s = "") => { process.stdout.write(s + "\n"); };
const note = (s) => { process.stderr.write(s + "\n"); };
const vnDate = (iso) => vnDay(iso).split("-").reverse().join("/");
// Bo ky tu dieu khien: noi dung nhat ky co phan do nguoi goi gui len, khong cho dieu khien man hinh cua quan tri.
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F]/g, " ");
const table = (rows) => { const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length))); for (const r of rows) out(r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd()); };
function days(v, max, dflt) {
  if (v === undefined && dflt === undefined) throw new Error(`Thiếu --ngay (số ngày, từ 1 đến ${max}).`);
  const n = v === undefined ? dflt : Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--ngay phải là số ngày từ 1 đến ${max}.`);
  return n;
}
const expiry = (v, dflt) => new Date(Date.now() + days(v, 730, dflt) * 86400e3).toISOString();
// Quyen them het vao cuoi ngay (gio Viet Nam): "--ngay 1" = dung duoc toi het ngay mai.
const endOfDay = (n) => new Date(Date.parse(`${vnDay(new Date(Date.now() + n * 86400e3).toISOString())}T23:59:59+07:00`)).toISOString();
const need = (v, what) => { if (!v) throw new Error(`Thiếu ${what}. Chạy lệnh "tro-giup" để xem cách dùng.`); return v; };
const ids = (v) => [...new Set(need(v, "mã nhân viên").split(",").map((x) => x.trim()).filter(Boolean))];
function action(v) { if (!ACTION_IDS.includes(need(v, "hành động (xem, ghi hoặc xoa)"))) throw new Error(`Hành động phải là một trong: ${ACTION_IDS.join(", ")}.`); return v; }
function scope(v) { if (!isScope(need(v, "mã nghiệp vụ"))) throw new Error(`Không có nghiệp vụ "${v}". Xem danh sách bằng lệnh: nghiep-vu.`); return v; }
function showCode(id, code, het_han) {
  out(`Mã nhân viên: ${id}`);
  out("Mã cá nhân (chỉ hiện một lần, gửi riêng cho đúng người, không gửi vào nhóm chat):");
  out(`\n  ${code}\n`);
  if (het_han) out(`Hạn dùng: đến ${vnDate(het_han)}`);
  try { out(`Địa chỉ kết nối: ${new URL("/mcp", serverConfig().publicUrl)}`); } catch { /* chua dat MISA_PUBLIC_URL */ }
}
const status = (u) => (u.khoa ? "đã khóa" : strangeKeys(u).length ? "bị chặn, bản ghi có trường lạ" : Date.parse(u.het_han) <= Date.now() ? "hết hạn" : "đang mở");
const working = (u) => status(u) === "đang mở";
const grantText = (g) => `${ACTION_NAMES[g.hanh_dong]} ${g.nghiep_vu} (${SCOPES[g.nghiep_vu]}), đến hết ${vnDate(g.het_han)}${g.ly_do ? `, lý do: ${clean(g.ly_do)}` : ""}`;
const names = (l) => (l?.includes("*") ? "tất cả" : l?.length ? l.map((s) => `${s} (${SCOPES[s]})`).join("; ") : "không");
function showRole(id, r) {
  out(`${id} (${r.ten})\n  Xem: ${names(r.xem)}\n  Ghi: ${names(r.ghi)}\n  Xóa: ${names(r.xoa)}${r.an_gia ? "\n  Ẩn giá mua, giá vốn theo tên trường MISA trả về (cần đối chiếu với dữ liệu thật)" : ""}`);
}

// Khac nhau giua hai bo vai tro: [{ id, dong: [...], nhay_cam }]
export function diffRoles(a, b) {
  const res = [];
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = own(a, id), y = own(b, id), dong = [];
    let nhay_cam = false;
    if (!y) { res.push({ id, dong: ["xóa vai trò"], nhay_cam }); continue; }
    if (!x) dong.push(`vai trò mới "${y.ten}"`);
    else if (x.ten !== y.ten) dong.push(`đổi tên "${x.ten}" thành "${y.ten}"`);
    for (const h of ACTION_IDS) {
      const p = x?.[h] || [], q = y[h] || [];
      const them = q.filter((s) => !p.includes(s)), bot = p.filter((s) => !q.includes(s));
      if (them.length) dong.push(`thêm ${ACTION_NAMES[h]}: ${them.map((s) => (s === "*" ? "TẤT CẢ" : s)).join(", ")}`);
      if (bot.length) dong.push(`bớt ${ACTION_NAMES[h]}: ${bot.map((s) => (s === "*" ? "tất cả" : s)).join(", ")}`);
      nhay_cam ||= them.some((s) => isSensitive(h, s));
    }
    if (!!x?.an_gia !== !!y.an_gia) dong.push(y.an_gia ? "bật ẩn giá mua, giá vốn" : "TẮT ẩn giá mua, giá vốn");
    if (dong.length) res.push({ id, dong, nhay_cam });
  }
  return res;
}
// Ap thay doi cua dong lenh len mot vai tro.
function patchRole(r, o) {
  for (const h of ACTION_IDS) {
    let l = [...(r[h] || [])];
    const list = (k) => (o[k] === undefined ? [] : need(o[k], `giá trị của --${k}`).split(",").map((s) => s.trim()).filter(Boolean));
    for (const s of list(`bot-${h}`)) {
      if (s === "*" || s === "tat-ca") { l = []; continue; }
      scope(s);
      if (l.includes("*")) l = Object.keys(SCOPES).filter((x) => hasApi("xem", x)); // dang xem tat ca ma bot mot phan: liet ke ro phan con lai
      if (!l.includes(s)) throw new Error(`Vai trò không có quyền ${ACTION_NAMES[h]} "${s}" để bớt.`);
      l = l.filter((x) => x !== s);
    }
    // Bot truoc, them sau: "--bot-ghi tat-ca --them-ghi ct_thu_chi" = chi con phieu thu chi.
    for (const s of list(`them-${h}`)) {
      if (s === "*" || s === "tat-ca") { if (h !== "xem") throw new Error('Chỉ quyền "xem" được dùng "tat-ca"; quyền ghi, xóa phải liệt kê từng nghiệp vụ.'); l = ["*"]; } else if (!l.includes("*") && !l.includes(scope(s))) l.push(s);
    }
    r[h] = l;
  }
  if (o["an-gia"] !== undefined) { if (!["co", "khong"].includes(o["an-gia"])) throw new Error("--an-gia phải là co hoặc khong."); if (o["an-gia"] === "co") r.an_gia = true; else delete r.an_gia; }
  if (o.ten !== undefined) r.ten = UserStore.cleanName(o.ten);
  return r;
}
// Dong CSV: ho ten, vai tro, so ngay. Nhan dau phay hoac cham phay, o trong ngoac kep, tep Excel co BOM.
export function parseCsv(text) {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l, i) => ({ dong: i + 1, l })).filter(({ l }) => l.trim()).map(({ dong, l }) => {
    const sep = l.includes(";") ? ";" : ",";
    return { dong, o: [...l.matchAll(new RegExp(`(?:^|${sep})\\s*(?:"((?:[^"]|"")*)"|([^${sep}]*))`, "g"))].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).trim()) };
  });
}
const readStdin = (what) => { if (process.stdin.isTTY) throw new Error(`Cần đưa ${what} vào bằng dấu <, ví dụ: lệnh < tệp.`); const b = fs.readFileSync(0); const t = b.toString("utf8"); if (t.includes("\uFFFD")) throw new Error("Tệp không phải UTF-8. Trong Excel chọn lưu dạng CSV UTF-8."); return t; };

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
    const grants = active.flatMap((u) => activeGrants(u, now).map((g) => ({ u, g })));
    if (grants.length) r.push(["dat", `${grants.length} quyền thêm tạm thời đang có hiệu lực (xem: quyen-them)`]);
    const ending = grants.filter(({ g }) => Date.parse(g.het_han) - now < 7 * 86400e3);
    if (ending.length) r.push(["canh_bao", `Quyền thêm hết hạn trong 7 ngày: ${ending.map(({ u, g }) => `${u.id} ${g.hanh_dong} ${g.nghiep_vu}`).join("; ")}`]);
    const broken = active.filter((u) => u.quyen_them !== undefined && (!Array.isArray(u.quyen_them) || u.quyen_them.some((g) => !g || !Number.isFinite(Date.parse(g.het_han)) || !ACTION_IDS.includes(g.hanh_dong) || !isScope(g.nghiep_vu))));
    if (broken.length) r.push(["loi", `Quyền thêm ghi sai nên không có hiệu lực: ${broken.map((u) => u.id).join(", ")}. Chạy thu-quyen rồi cấp lại.`]);
    const limited = active.filter((u) => limitLabel(u)), hong = limited.filter((u) => !validLimit(u.gioi_han));
    if (limited.length > hong.length) r.push(["dat", `${limited.length - hong.length} người đang bị giới hạn phạm vi (xem: ds)`]);
    const rong = limited.filter((u) => validLimit(u.gioi_han) && u.gioi_han.cho_xem);
    if (rong.length) r.push(["canh_bao", `Bị giới hạn kho nhưng được mở xem số liệu CẢ CÔNG TY: ${rong.map((u) => `${u.id} (${u.gioi_han.cho_xem.join(", ")})`).join("; ")}`]);
    for (const u of d.nhan_vien) if (strangeKeys(u).length) r.push(["loi", `${u.id} đang bị chặn vì bản ghi có trường phần mềm không hiểu: ${clean(strangeKeys(u).join(", ")).slice(0, 200)}. Trường gõ nhầm thì sửa trong tệp ${store.file}; trường của phiên bản mới hơn thì cập nhật phần mềm.`]);
    if (hong.length) r.push(["loi", `Giới hạn ghi sai nên người này đang bị chặn: ${hong.map((u) => u.id).join(", ")}. Đặt lại bằng lệnh gioi-han.`]);
    for (const [id, x] of Object.entries(store.roles())) if (active.some((u) => u.vai_tro === id)) for (const w of roleWarnings(x)) r.push(["canh_bao", `Vai trò ${id}: ${w}`]);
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


// Goi that tung san pham da cau hinh bang mot API doc.
async function tryConnections() {
  const { readEndpoint } = await import("./index.js");
  const year = new Date().getFullYear();
  const plan = {
    AMISKT: ["AMISKT:48", { body: {} }], ASP: ["ASP:28", { body: { stock_id: null, branch_id: null, skip: 0, take: 1 } }], AMISCRM: ["AMISCRM:2", { query: { page: 1, pageSize: 1 } }],
    MEINVOICE: ["MEINVOICE:5", { query: { invoiceWithCode: true, ticket: false, year } }], MEINVOICEBOT: ["MEINVOICEBOT:4", {}],
  };
  let bad = 0, any = false;
  for (const [code, p] of Object.entries(PRODUCTS)) {
    const c = configured(code);
    if (!c.ok) { out(`CHƯA CẤU HÌNH  ${p.name}`); continue; }
    if (!plan[code]) { out(`BỎ QUA         ${p.name}: đăng nhập cần OTP hoặc trình duyệt, không thử tự động được`); continue; }
    any = true;
    try {
      const r = await readEndpoint(...plan[code]);
      const d = r.response, fail = !(r.http_status >= 200 && r.http_status < 300) || [false, "false"].includes(d?.Success ?? d?.success);
      if (fail) { bad++; out(`HỎNG           ${p.name}: HTTP ${r.http_status} ${clean(d?.ErrorMessage || d?.Error || d?._error || d?.message || JSON.stringify(d ?? "")).slice(0, 300)}`); continue; }
      out(`KẾT NỐI ĐƯỢC   ${p.name}${code === "AMISKT" && d?.Data?.company_name ? `: ${clean(d.Data.company_name)}, mã số thuế ${clean(d.Data.company_tax_code)}` : ""}`);
      if (code === "AMISKT") {
        const b = await readEndpoint("AMISKT:11", { body: { data_type: 6, skip: 0, take: 200 } }).catch(() => null);
        const rows = Array.isArray(b?.response?.Data) ? b.response.Data : [];
        for (const x of rows) if (x.branch_id) out(`               Đơn vị: ${clean(x.organization_unit_name || x.organization_unit_code)}  branch_id=${clean(x.branch_id)}`);
        if (!env("AMISKT_BRANCH_ID")) out("               Chưa đặt AMISKT_BRANCH_ID: cần có trước khi bật quyền ghi.");
      }
      if (code === "AMISCRM") for (const x of await crmOwners()) {
        out(`               ${x.ten}: ${x.loi || (!x.dong ? "chưa có dòng nào để kiểm" : `${x.co}/${x.dong} dòng đầu có owner_name (người phụ trách)${x.co < x.dong ? "; dòng thiếu sẽ không hiện với người bị giới hạn --phu-trach" : ""}`)}`);
        if (x.chu.length) out(`                 Tên thấy được, dùng đúng từng chữ cho --phu-trach: ${x.chu.slice(0, 50).map((y) => `"${clean(y)}"`).join(", ")}${x.chu.length > 50 ? ", ..." : ""}`);
      }
      const check = { AMISCRM: checkCrm, ASP: checkAsp }[code];
      if (check) { out(`               Đối chiếu tài liệu với dữ liệu thật (chỉ đọc, không in dữ liệu khách hàng):`); for (const l of (await check(readEndpoint)).dong) out(`               ${clean(l)}`); }
    } catch (e) { bad++; out(`HỎNG           ${p.name}: ${clean(e.message).slice(0, 400)}`); }
  }
  if (!any) out("\nChưa có sản phẩm nào để thử. Điền thông tin kết nối vào tệp cấu hình trước.");
  return bad || !any ? 1 : 0;
}

// ---- Kho va chi nhanh that tren MISA, de dat gioi han ----
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
async function misaPlaces() {
  const san_pham = LIMIT_PRODUCTS.find((c) => configured(c).ok);
  if (!san_pham) throw new Error("Chưa cấu hình AMIS Kế toán hoặc MISA ASP nên không tra được kho, chi nhánh.");
  const { readAllRows, PLACE_LISTS } = await import("./index.js");
  const { 3: K, 6: T } = PLACE_LISTS[san_pham];
  const kho = (await readAllRows(K, 3, "kho", (x) => x?.stock_id)).map((x) => ({ id: String(x.stock_id), ma: String(x.stock_code ?? ""), ten: clean(x.stock_name).trim().slice(0, 200), chi_nhanh: x.branch_id ? String(x.branch_id) : "" }));
  const org = (await readAllRows(T, 6, "cơ cấu tổ chức", (x) => x?.organization_unit_id || x?.branch_id)).filter((x) => x.branch_id);
  // Phong ban cung mang branch_id cua chi nhanh chua no: lay dong cua chinh chi nhanh lam ten.
  const chi_nhanh = [...new Set(org.map((x) => String(x.branch_id).toLowerCase()))].map((id) => {
    const l = org.filter((x) => same(x.branch_id, id)), x = l.find((y) => same(y.organization_unit_id, id)) || l[0];
    return { id: String(x.branch_id), ma: String(x.organization_unit_code ?? ""), ten: clean(x.organization_unit_name).trim().slice(0, 200) };
  });
  return { san_pham, kho, chi_nhanh };
}
// Kho tren CRM: ma va id rieng, khac AMIS Ke toan.
async function crmStocks() {
  if (!configured("AMISCRM").ok) throw new Error("Chưa cấu hình AMIS CRM nên không tra được kho CRM.");
  const r = await crmRows("AMISCRM:26", 50);
  if (!r.het) throw new Error(`Không đọc hết được danh sách kho trên CRM${r.status === 200 ? "" : ` (HTTP ${r.status})`}.`);
  return r.data.data.filter((x) => x && typeof x === "object" && crmStockId(x) !== undefined && x.stock_code).map((x) => ({ id: String(crmStockId(x)), ma: String(x.stock_code), ten: clean(x.stock_name).trim().slice(0, 200) }));
}
async function crmRows(id, count) {
  const { readEndpoint, readPages } = await import("./index.js");
  return readPages({ count, fromZero: true, make: (i) => ({ query: { page: i, pageSize: 100 } }) }, async (x) => { const r = await readEndpoint(id, x); return { status: r.http_status, data: r.response }; });
}
// Doc thu trang dau tung danh sach CRM: du lieu tra ve co owner_name khong, va viet the nao.
async function crmOwners(count = 2) {
  const res = [];
  for (const [id, ten] of [["AMISCRM:14", "Khách hàng"], ["AMISCRM:8", "Liên hệ"], ["AMISCRM:20", "Đơn hàng"]]) {
    const r = await crmRows(id, count), rows = r.data?.data;
    if (r.status !== 200 || !Array.isArray(rows)) { res.push({ ten, loi: `không đọc được (HTTP ${r.status})`, dong: 0, co: 0, chu: [] }); continue; }
    const chu = rows.map((x) => x?.owner_name).filter((x) => typeof x === "string" && x.trim());
    res.push({ ten, dong: rows.length, co: chu.length, chu: [...new Set(chu)] });
  }
  return res;
}
// Tim theo id, ma viet dung, roi ma khong phan biet hoa thuong. Khong thay hoac khong chac thi tu choi, khong doan.
function findPlaces(all, v, what) {
  const errs = [], res = [];
  for (const t of need(v, `giá trị của --${{ kho: "kho", "chi nhánh": "chi-nhanh", "kho CRM": "kho-crm" }[what]}`).split(",").map((x) => x.trim()).filter(Boolean)) {
    const hit = [all.filter((p) => same(p.id, t)), all.filter((p) => p.ma === t), all.filter((p) => p.ma && same(p.ma, t))].find((l) => l.length) || [];
    if (!hit.length) errs.push(`không có ${what} "${t}"`);
    else if (hit.length > 1 || (hit[0].ma && all.filter((p) => same(p.ma, hit[0].ma)).length > 1)) errs.push(`mã "${hit[0].ma}" đang dùng cho nhiều ${what} trên MISA nên không phân biệt được`);
    else if (!res.includes(hit[0])) res.push(hit[0]);
  }
  if (!errs.length && !res.length) errs.push(`chưa nêu ${what} nào`);
  if (errs.length) throw new Error(`Chưa thay đổi gì: ${errs.join("; ")}. Xem danh sách bằng lệnh: kho.`);
  return res;
}

const EDIT = ["them-xem", "bot-xem", "them-ghi", "bot-ghi", "them-xoa", "bot-xoa", "an-gia", "ten", "xac-nhan"];
// Moi lenh khai bao so tham so toi da va tuy chon nhan duoc. Tuy chon khong thuoc lenh thi bao loi, khong lang le bo qua
// (truoc day "doi-vai-tro ... --ngay 7" bo qua --ngay, quyen tam thanh vinh vien).
const CMDS = {
  them: [1, ["vai-tro", "ngay"]], "them-tu-tep": [0, []], ds: [0, []], xem: [1, []], "doi-vai-tro": [2, ["xac-nhan"]], "doi-ten": [2, []], "gia-han": [1, ["ngay"]],
  khoa: [1, []], "mo-khoa": [1, ["ma-moi", "ngay"]], "cap-lai-ma": [1, ["ngay"]], "ngat-tat-ca": [0, []], "mo-tat-ca": [0, []],
  "cap-quyen": [3, ["ngay", "ly-do", "xac-nhan"]], "thu-quyen": [3, []], "quyen-them": [0, []],
  kho: [0, []], "gioi-han": [1, ["kho", "chi-nhanh", "phu-trach", "kho-crm", "cho-xem", "xac-nhan"]], "bo-gioi-han": [1, ["xac-nhan"]],
  "vai-tro": [1, []], "nghiep-vu": [0, []], "them-vai-tro": [2, ["giong", ...EDIT.filter((x) => x !== "ten")]], "sua-vai-tro": [1, EDIT], "xoa-vai-tro": [1, ["xac-nhan"]],
  "xuat-vai-tro": [0, []], "ap-dung-vai-tro": [0, ["xac-nhan"]], "dung-vai-tro-mau": [0, ["xac-nhan"]],
  "ai-duoc": [2, []], "lich-su-quyen": [1, []], "nhat-ky": [0, ["ngay", "nguoi", "bi-chan", "so"]], "thu-ket-noi": [0, []], "kiem-tra": [0, []], "tro-giup": [0, []],
};
const FLAGS = ["bi-chan", "xac-nhan", "ma-moi"];
const HINT = { "doi-vai-tro": " Muốn cấp quyền tạm thời thì dùng: cap-quyen ... --ngay." };
function parse(argv) {
  const all = [...new Set(Object.values(CMDS).flatMap(([, o]) => o))];
  let p;
  try { p = parseArgs({ args: argv, allowPositionals: true, options: Object.fromEntries(all.map((k) => [k, { type: FLAGS.includes(k) ? "boolean" : "string" }])) }); } catch (e) {
    const bad = /'(-[^' ]*)/.exec(e.message)?.[1] || "";
    throw new Error(e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? `Không có tùy chọn "${bad}". Chạy lệnh "tro-giup" để xem cách dùng.` : `Tùy chọn "${bad}" thiếu giá trị hoặc viết sai.`);
  }
  const { values: o, positionals: [cmd = "tro-giup", ...a] } = p;
  if (!Object.prototype.hasOwnProperty.call(CMDS, cmd)) throw new Error(`Không có lệnh "${cmd}". Chạy lệnh "tro-giup" để xem cách dùng.`);
  const [max, opts] = CMDS[cmd];
  const wrong = Object.keys(o).filter((k) => !opts.includes(k));
  if (wrong.length) throw new Error(`Lệnh ${cmd} không nhận --${wrong.join(", --")}, chưa thay đổi gì.${HINT[cmd] || ""}`);
  if (a.length > max) throw new Error(`Thừa tham số: ${a.slice(max).join(" ")}. Tên có dấu cách phải đặt trong dấu ngoặc kép; nhiều nhân viên thì ngăn bằng dấu phẩy, không dấu cách.`);
  return { o, cmd, a };
}

export function run(argv, store = new UserStore(dataDir())) {
  const { o, cmd, a } = parse(argv);
  const audit = new AuditLog(store.dir);
  const boi = process.env.MISA_NGUOI_LAM || process.env.SUDO_USER || (() => { try { return os.userInfo().username; } catch { return "?"; } })();
  // Thay doi da co hieu luc truoc khi ghi nhat ky: ghi hong thi noi ro la DA doi, khong de quan tri tuong la chua.
  let noLog = false;
  const log = (viec, nguoi, them) => { try { audit.write({ su_kien: "quan_ly", viec, boi, nguoi, ...them }); } catch (e) { if (!noLog) note(`CẢNH BÁO: thay đổi ĐÃ có hiệu lực nhưng KHÔNG ghi được nhật ký (${e.message}). Kiểm tra ổ đĩa.`); noLog = true; } };
  // Lam cho tung nguoi; mot nguoi hong khong lam dung nhung nguoi sau.
  const each = (list, fn) => {
    const errs = [];
    for (const u of list) try { fn(u); } catch (e) { errs.push(`${u.id}: ${e.message}`); }
    if (errs.length) throw new Error(`${errs.length}/${list.length} người CHƯA làm được, những người còn lại đã xong:\n  ${errs.join("\n  ")}`);
  };
  const user = (id) => { const u = store.get(id); if (!u) throw new Error(`Không có nhân viên "${id}".`); return u; };
  const users = (v) => ids(v).map(user); // kiem du moi nguoi truoc khi doi nguoi dau tien
  const roles = () => store.roles();
  const holders = (id) => store.data().nhan_vien.filter((u) => u.vai_tro === id);
  // Doi bo vai tro: luon in khac biet, nguoi bi anh huong, canh bao; chi ghi khi co --xac-nhan.
  const applyRoles = (viec, fn, opt) => {
    let cur = {};
    try { cur = roles(); } catch (e) { if (!opt?.allowBroken) throw e; out(`Tệp vai trò hiện tại đang hỏng: ${e.message}`); }
    const next = fn(structuredClone(cur));
    const d = diffRoles(cur, next);
    if (!d.length && !opt?.commit) { out("Không có gì thay đổi."); return 0; }
    UserStore.keepHolders(store.data().nhan_vien, next);
    for (const x of d) {
      const h = holders(x.id);
      out(`${x.id}: ${x.dong.join("; ")}`);
      if (h.length) out(`  Ảnh hưởng ${h.length} người: ${h.map((u) => `${u.id} ${u.ten}`).join(", ")}`);
      const keep = h.flatMap((u) => activeGrants(u).filter((g) => next[x.id] && !roleAllows(next[x.id], g.hanh_dong, g.nghiep_vu) && roleAllows(cur[x.id], g.hanh_dong, g.nghiep_vu)).map((g) => `${u.id} (${g.hanh_dong} ${g.nghiep_vu} đến hết ${vnDate(g.het_han)})`));
      if (keep.length) out(`  LƯU Ý: vẫn giữ quyền vừa bớt vì đang có quyền thêm riêng: ${keep.join(", ")}. Thu bằng lệnh thu-quyen.`);
      if (x.nhay_cam) out("  LƯU Ý: có quyền phát hành, ký số, gửi tài liệu ký hoặc xóa.");
      if (next[x.id]) for (const w of roleWarnings(next[x.id])) out(`  LƯU Ý: ${w}`);
    }
    if (!o["xac-nhan"]) { out("\nMới là bản xem trước, CHƯA áp dụng. Chạy lại đúng lệnh này kèm --xac-nhan để áp dụng."); return 2; }
    const seen = JSON.stringify(cur);
    if (opt?.commit) opt.commit();
    else store.changeRoles((c) => { if (Object.keys(cur).length && JSON.stringify(c) !== seen) throw new Error("Vai trò vừa bị người khác sửa. Chạy lại để xem khác biệt mới."); return next; }, opt);
    for (const x of d) {
      const h = holders(x.id).map((u) => u.id);
      log(viec, undefined, { vai_tro: x.id, chi_tiet: x.dong.join("; "), so_nguoi: h.length, anh_huong: Array.from({ length: Math.ceil(h.length / 40) }, (_, i) => h.slice(i * 40, i * 40 + 40).join(",")) });
    }
    out("\nĐã áp dụng, có hiệu lực ngay. Bản cũ được giữ trong thư mục vai-tro-cu.");
    return 0;
  };
  // Nhat ky giu du cu va moi (kem id) cua gioi han, chia nho vi moi chuoi trong nhat ky co do dai toi da.
  const logLimit = (viec, u, moi) => {
    const parts = (g) => (g === undefined ? undefined : !validLimit(g) ? "ghi sai" : [...(g.kho || []).map((p) => `kho ${p.ma} ${p.id}`), ...(g.chi_nhanh || []).map((p) => `chi nhánh ${p.ma || p.ten} ${p.id}`), ...(g.kho_crm || []).map((p) => `kho CRM ${p.ma} ${p.id}`), ...(g.phu_trach || []).map((x) => `phụ trách ${x}`), ...(g.cho_xem || []).map((x) => `xem cả công ty ${x}`)].reduce((l, x, i) => { if (i % 3) l[l.length - 1] += `; ${x}`; else l.push(x); return l; }, []));
    log(viec, u.id, { chi_tiet: `${limitLabel(u) || "không giới hạn"} thành ${moi ? limitText(moi) : "không giới hạn"}`, cu: parts(u.gioi_han), moi: parts(moi) });
  };
  // Viec con lam duoc cua mot nguoi khi ap gioi han g.
  const usable = (u, g) => { const r = effectiveRole(u, roles()); return ACTION_IDS.flatMap((h) => limitedScopes(g, h, r?.[h] || []).map((s) => `${ACTION_NAMES[h]} ${s} (${SCOPES[s]})`)); };
  const setLimits = async () => {
    const users_ = users(a[0]), FIELD = { kho: "kho", "chi-nhanh": "chi_nhanh", "phu-trach": "phu_trach", "kho-crm": "kho_crm", "cho-xem": "cho_xem" };
    const said = Object.keys(FIELD).filter((k) => o[k] !== undefined);
    if (!said.length) throw new Error("Chưa nêu giới hạn gì: cần ít nhất một trong --kho, --phu-trach, --kho-crm. Chạy lệnh \"tro-giup\" để xem cách dùng.");
    for (const k of said) need(o[k].trim(), `giá trị của --${k}`);
    const isOff = (x) => x.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === "khong", off = (k) => o[k] !== undefined && isOff(o[k]), split = (k) => [...new Set(o[k].split(",").map((x) => x.trim()).filter(Boolean))];
    const only = ({ id, ma, ten }) => ({ id, ma, ten }), set = {};
    for (const k of said) if (!off(k) && split(k).some(isOff)) throw new Error(`Chưa thay đổi gì: "khong" phải đứng một mình trong --${k}, không đi kèm giá trị khác.`);
    for (const k of ["chi-nhanh", "cho-xem"]) if (off("kho") && o[k] !== undefined && !off(k)) throw new Error(`Chưa thay đổi gì: --kho khong bỏ giới hạn kho nên không đặt được --${k} trong cùng lệnh (--${k} chỉ có nghĩa khi có giới hạn kho).`);
    let all = null;
    const la = []; // ten phu trach chua thay tren CRM
    if ((o.kho !== undefined && !off("kho")) || (o["chi-nhanh"] !== undefined && !off("chi-nhanh"))) all = await misaPlaces();
    if (o.kho !== undefined && !off("kho")) { set.san_pham = all.san_pham; set.kho = findPlaces(all.kho, o.kho, "kho").map(only); }
    if (o["chi-nhanh"] !== undefined && !off("chi-nhanh")) set.chi_nhanh = findPlaces(all.chi_nhanh, o["chi-nhanh"], "chi nhánh").map(only);
    if (o["kho-crm"] !== undefined && !off("kho-crm")) set.kho_crm = findPlaces(await crmStocks(), o["kho-crm"], "kho CRM");
    if (o["cho-xem"] !== undefined && !off("cho-xem")) {
      set.cho_xem = split("cho-xem");
      for (const x of set.cho_xem) if (!OPENABLE.includes(x)) throw new Error(`Chưa thay đổi gì: --cho-xem không nhận "${x}". Chỉ mở được nghiệp vụ xem không tách được theo kho: ${OPENABLE.join(", ")}. Tồn kho và kho phải đặt theo --kho, --kho-crm; khách hàng, đơn hàng CRM đặt theo --phu-trach.`);
    }
    if (o["phu-trach"] !== undefined && !off("phu-trach")) {
      const names = new Map(split("phu-trach").map((x) => x.normalize("NFC").replace(/\s+/g, " ")).map((x) => [sameName(x), x]));
      // Lay dung cach viet tren CRM neu thay: ten nay duoc dien vao ban ghi moi.
      let seen = null;
      try { seen = new Map((await crmOwners(10)).flatMap((x) => x.chu).map((x) => [sameName(x), x])); } catch { /* CRM chua cau hinh hoac dang loi: chi canh bao */ }
      for (const k of names.keys()) if (seen?.has(k)) names.set(k, seen.get(k).normalize("NFC").replace(/\s+/g, " ").trim());
      set.phu_trach = [...names.values()];
      la.push(...[...names].filter(([k]) => !seen?.has(k)).map(([, x]) => x));
      if (la.length) out(`LƯU Ý: chưa thấy tên này trong 1.000 dòng đầu mỗi danh sách CRM${seen?.size ? "" : " (hoặc CRM đang không đọc được)"}: ${la.join(", ")}. Kiểm tra đúng từng chữ trên CRM (lệnh thu-ket-noi liệt kê các tên thấy được); viết sai thì người dùng không thấy dòng nào, hoặc thấy dữ liệu của người khác.`);
      out("LƯU Ý: CRM chỉ ghi người phụ trách bằng TÊN. Hai người trùng tên thì thấy dữ liệu của nhau; đổi tên trên CRM thì phải chạy lại lệnh này. Nên đặt tên người dùng CRM khác nhau.");
    }
    // Phan khong neu thi giu nguyen theo tung nguoi.
    const next = new Map();
    for (const u of users_) {
      const g = { ...(validLimit(u.gioi_han) ? u.gioi_han : {}), ...set };
      const kem = off("kho") ? [g.chi_nhanh && `chi nhánh ${g.chi_nhanh.map((c) => c.ma || c.ten).join(", ")}`, g.cho_xem && `phần xem cả công ty ${g.cho_xem.join(", ")}`].filter(Boolean) : [];
      if (kem.length) out(`LƯU Ý: bỏ giới hạn kho của ${u.id} thì bỏ luôn ${kem.join(" và ")} vì chỉ có nghĩa khi có giới hạn kho.`);
      for (const k of said) if (off(k)) { delete g[FIELD[k]]; if (k === "kho") for (const x of ["san_pham", "chi_nhanh", "cho_xem"]) delete g[x]; }
      if (!g.kho && !g.phu_trach && !g.kho_crm && !g.chi_nhanh && !g.cho_xem) throw new Error(`Chưa thay đổi gì: ${u.id} sẽ không còn giới hạn nào. Dùng lệnh bo-gioi-han nếu đúng ý.`);
      if (!g.kho && (g.chi_nhanh || g.cho_xem)) throw new Error(`Chưa thay đổi gì: ${u.id} chưa có giới hạn kho, --chi-nhanh và --cho-xem chỉ dùng kèm --kho.`);
      if (all && set.chi_nhanh && !set.kho && g.san_pham !== all.san_pham) throw new Error(`Chưa thay đổi gì: kho của ${u.id} thuộc ${PRODUCTS[g.san_pham].name}, khác sản phẩm đang tra. Nêu lại cả --kho.`);
      const lech = all && g.kho && g.chi_nhanh ? g.kho.filter((k) => { const b = all.kho.find((x) => same(x.id, k.id))?.chi_nhanh; return b && !g.chi_nhanh.some((c) => same(c.id, b)); }) : [];
      if (lech.length) throw new Error(`Chưa thay đổi gì: kho ${lech.map((k) => k.ma).join(", ")} thuộc chi nhánh khác với chi nhánh của ${u.id} (${g.chi_nhanh.map((c) => c.ma || c.ten).join(", ")}). Nêu lại cả --kho và --chi-nhanh.`);
      const x = Object.fromEntries(["san_pham", "kho", "chi_nhanh", "cho_xem", "phu_trach", "kho_crm"].filter((k) => g[k]).map((k) => [k, g[k]]));
      if (!validLimit(x)) throw new Error("Chưa thay đổi gì: tên, mã hoặc id có ký tự không hợp lệ, hoặc danh sách bị trùng.");
      next.set(u.id, x);
    }
    for (const [k, what] of [["kho", "Kho"], ["chi_nhanh", "Chi nhánh"], ["kho_crm", "Kho CRM"]]) for (const p of set[k] || []) out(`${what} ${p.ma} ${p.ten} (id ${p.id})`.replace(/ {2,}/g, " "));
    if (set.phu_trach) out(`Người phụ trách trên CRM: ${set.phu_trach.join(", ")}`);
    if (users_.some((u) => next.get(u.id).kho && !next.get(u.id).chi_nhanh)) out("LƯU Ý: không giới hạn chi nhánh, nên phiếu kho được ghi vào bất kỳ chi nhánh nào, không xem được công nợ và không lập được chứng từ mua, bán, thu, chi.");
    const can = (u) => { const r = effectiveRole(u, roles()); return (h, x) => !!r && roleAllows(r, h, x); };
    const moi = (u) => (next.get(u.id).cho_xem || []).filter((x) => !(validLimit(u.gioi_han) && u.gioi_han.cho_xem?.includes(x)));
    for (const u of users_) {
      if (moi(u).length) out(`LƯU Ý: ${u.id} ${u.ten} sẽ thấy số liệu của CẢ CÔNG TY về: ${moi(u).map((x) => SCOPES[x]).join("; ")}.`);
      const thieu = (next.get(u.id).cho_xem || []).filter((x) => !can(u)("xem", x));
      if (thieu.length) out(`LƯU Ý: vai trò của ${u.id} chưa có quyền xem ${thieu.join(", ")} nên phần này chưa có tác dụng.`);
    }
    const mo = users_.filter((u) => moi(u).length || (limitLabel(u) && widens(u.gioi_han, next.get(u.id), can(u))));
    if (!mo.length && la.length && !o["xac-nhan"]) { out("\nCHƯA đổi gì vì có tên chưa đối chiếu được với CRM. Nếu chắc chắn đúng tên thì chạy lại đúng lệnh này kèm --xac-nhan."); return 2; }
    if (mo.length && !o["xac-nhan"]) {
      for (const u of mo) {
        const g = next.get(u.id), them = limitLabel(u) && validLimit(u.gioi_han) ? usable(u, g).filter((x) => !usable(u, u.gioi_han).includes(x)) : [];
        out(`${u.id} ${u.ten}: đang là ${limitLabel(u) || "không giới hạn"}${them.length ? `\n  Sẽ dùng thêm được: ${them.join("; ")}` : ""}`);
      }
      out("\nGiới hạn mới RỘNG hơn hiện nay hoặc mở số liệu của cả công ty cho những người trên. CHƯA đổi gì. Chạy lại đúng lệnh này kèm --xac-nhan để áp dụng.");
      return 2;
    }
    each(users_, (u) => {
      const g = next.get(u.id);
      store.setLimit(u.id, g, u.gioi_han);
      logLimit("gioi_han", u, g);
      const l = usable(u, g);
      out(`Đã giới hạn ${u.id} ${u.ten}: ${limitText(g)} (trước là ${limitLabel(u) || "không giới hạn"}). Có hiệu lực ngay.\n  ${l.length ? `Còn dùng được: ${l.join("; ")}.` : "LƯU Ý: vai trò hiện tại không còn chức năng nào dùng được trong giới hạn này."}`);
    });
    return noLog ? 1 : 0;
  };
  switch (cmd) {
    case "them": {
      const ten = need(a[0], "họ tên"), vai_tro = need(o["vai-tro"], "--vai-tro"), het_han = expiry(o.ngay, 365);
      const same = store.data().nhan_vien.filter((u) => u.ten.toLowerCase() === ten.trim().toLowerCase());
      const { id, code } = store.add({ ten, vai_tro, het_han });
      log("them", id, { vai_tro });
      showCode(id, code, het_han);
      if (same.length) out(`LƯU Ý: đã có người trùng tên: ${same.map((u) => `${u.id} (${u.vai_tro}, ${status(u)})`).join(", ")}.`);
      break;
    }
    case "them-tu-tep": {
      const rows = parseCsv(readStdin("danh sách nhân viên"));
      if (rows.length && /vai.?tr[oò]/i.test(rows[0].o[1] || "")) rows.shift(); // dong tieu de
      if (!rows.length) throw new Error("Danh sách trống. Mỗi dòng: họ tên,mã vai trò[,số ngày].");
      if (rows.length > 500) throw new Error("Mỗi lần tối đa 500 người.");
      const seen = new Set(store.data().nhan_vien.map((u) => u.ten.toLowerCase())), errs = [], list = [];
      for (const { dong, o: [ten, vai_tro, ngay, ...du] } of rows) {
        try {
          if (du.some(Boolean)) throw new Error("thừa cột");
          store.checkRole(vai_tro);
          const t = UserStore.cleanName(ten);
          if (seen.has(t.toLowerCase())) throw new Error(`trùng tên "${t}" (đã có trong hệ thống hoặc ở dòng trên)`);
          seen.add(t.toLowerCase());
          list.push({ ten: t, vai_tro, het_han: expiry(ngay || undefined, 365) });
        } catch (e) { errs.push(`  Dòng ${dong}: ${e.message}`); }
      }
      if (errs.length) throw new Error(`Danh sách có ${errs.length} dòng sai, chưa thêm ai:\n${errs.join("\n")}`);
      const made = store.addMany(list);
      // Phat ma truoc khi ghi nhat ky: ma chi co mot lan, khong de mat vi loi ghi nhat ky.
      const q = (s) => `"${String(s).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
      out(["ma_nhan_vien,ho_ten,vai_tro,het_han,ma_ca_nhan", ...made.map((m, i) => [m.id, q(list[i].ten), list[i].vai_tro, vnDate(list[i].het_han), m.code].join(","))].join("\r\n"));
      made.forEach((m, i) => log("them", m.id, { vai_tro: list[i].vai_tro }));
      note(`Đã thêm ${made.length} nhân viên. Tệp kết quả chứa mã cá nhân: gửi riêng từng người rồi xóa tệp.`);
      break;
    }
    case "ds": {
      const d = store.data();
      if (d.ngat_toan_bo) out("HỆ THỐNG ĐANG NGẮT TOÀN BỘ (mở lại: mo-tat-ca)\n");
      if (!d.nhan_vien.length) { out("Chưa có nhân viên nào."); break; }
      table([["MÃ", "HỌ TÊN", "VAI TRÒ", "HẾT HẠN", "TRẠNG THÁI", "QUYỀN THÊM", "GIỚI HẠN"], ...d.nhan_vien.map((u) => [u.id, u.ten, u.vai_tro, vnDate(u.het_han), status(u), activeGrants(u).length || "", limitLabel(u)])]);
      break;
    }
    case "xem": {
      const u = user(need(a[0], "mã nhân viên")), r = effectiveRole(u, roles()), g = activeGrants(u);
      out(`${u.id} ${u.ten}: ${status(u)}, mã cá nhân có hạn đến ${vnDate(u.het_han)}`);
      if (!r) { out(`Vai trò "${u.vai_tro}" không tồn tại nên người này không làm được gì.`); break; }
      showRole(u.vai_tro, r);
      out(`Quyền thêm: ${g.length ? "" : "không có"}`);
      for (const x of g) out(`  ${grantText(x)}`);
      out(`Giới hạn: ${limitLabel(u) || "không có"}`);
      if (limitLabel(u) && !validLimit(u.gioi_han)) out(`  Người này không dùng được hệ thống. Đặt lại bằng lệnh: gioi-han ${u.id} --kho ...`);
      else if (u.gioi_han) out(`  Vì có giới hạn, chỉ dùng được: ${usable(u, u.gioi_han).join("; ") || "không chức năng nào"}`);
      for (const w of roleWarnings(r)) out(`LƯU Ý: ${w}`);
      if (!allowWrite()) out("Chế độ ghi đang TẮT toàn công ty nên các quyền ghi, xóa chưa dùng được.");
      break;
    }
    case "doi-vai-tro": {
      const list = users(a[0]), r = need(a[1], "mã vai trò");
      store.checkRole(r);
      // --cho-xem dang ngu (vai tro cu khong co quyen do) se co hieu luc voi vai tro moi: la mo so lieu ca cong ty, phai xac nhan.
      const thuc = list.map((u) => ({ u, mo: (validLimit(u.gioi_han) && u.gioi_han.cho_xem || []).filter((x) => roleAllows(roles()[r], "xem", x) && !roleAllows(effectiveRole(u, roles()), "xem", x)) })).filter((x) => x.mo.length);
      if (thuc.length && !o["xac-nhan"]) {
        for (const { u, mo } of thuc) out(`${u.id} ${u.ten}: với vai trò ${r} sẽ thấy số liệu của CẢ CÔNG TY về: ${mo.map((x) => SCOPES[x]).join("; ")} (đã đặt sẵn bằng --cho-xem).`);
        out("\nCHƯA đổi ai. Chạy lại đúng lệnh này kèm --xac-nhan để đổi, hoặc bỏ trước bằng lệnh gioi-han với --cho-xem khong.");
        return 2;
      }
      each(list, (u) => {
        const g = activeGrants(u).length, cu = store.setRole(u.id, r);
        log("doi_vai_tro", u.id, { vai_tro: r, chi_tiet: `${cu} thành ${r}${g ? `, bỏ ${g} quyền thêm` : ""}${limitLabel(u) ? `, giữ giới hạn ${limitLabel(u)}` : ""}` });
        out(`Đã đổi vai trò của ${u.id} ${u.ten}: ${cu} thành ${r}.${g ? ` Đã bỏ ${g} quyền thêm của vai trò cũ.` : ""}${limitLabel(u) ? ` Giữ nguyên giới hạn: ${limitLabel(u)}. Bỏ bằng lệnh bo-gioi-han.` : ""}`);
      });
      break;
    }
    case "doi-ten": { const u = user(need(a[0], "mã nhân viên")), cu = store.rename(u.id, need(a[1], "họ tên mới")); log("doi_ten", u.id, { chi_tiet: `"${cu}" thành "${store.get(u.id).ten}"` }); out(`Đã đổi tên ${u.id}: ${cu} thành ${store.get(u.id).ten}.`); break; }
    case "gia-han": {
      const list = users(a[0]), h = expiry(o.ngay);
      each(list, (u) => { store.extend(u.id, h); log("gia_han", u.id, { chi_tiet: `${vnDate(u.het_han)} thành ${vnDate(h)}` }); out(`${u.id} ${u.ten}: hạn mới đến ${vnDate(h)} (trước là ${vnDate(u.het_han)}).${Date.parse(h) < Date.parse(u.het_han) ? " LƯU Ý: hạn mới NGẮN hơn hạn cũ." : ""}${u.khoa ? " Người này vẫn đang bị khóa." : ""}`); });
      break;
    }
    case "khoa": each(users(a[0]), (u) => { store.setLocked(u.id, true); log("khoa", u.id); out(`Đã khóa ${u.id}. Mọi kết nối của người này mất hiệu lực ngay.`); }); break;
    case "mo-khoa": {
      const list = users(a[0]);
      if (o.ngay !== undefined && !o["ma-moi"]) throw new Error("--ngay chỉ dùng cùng --ma-moi. Muốn gia hạn thì dùng lệnh gia-han.");
      const h = (u) => (o.ngay === undefined && Date.parse(u.het_han) > Date.now() ? u.het_han : expiry(o.ngay, 365));
      each(list, (u) => {
        const code = o["ma-moi"] ? store.reissue(u.id, h(u)) : null;
        store.setLocked(u.id, false);
        log("mo_khoa", u.id, code ? { chi_tiet: "cấp mã mới" } : {});
        out(code ? `Đã mở khóa ${u.id}, mã cũ đã bỏ.` : `Đã mở khóa ${u.id}. Mã cá nhân CŨ dùng lại được; nếu không chắc mã còn kín thì chạy: cap-lai-ma ${u.id}`);
        if (code) showCode(u.id, code, store.get(u.id).het_han);
        if (activeGrants(u).length) out(`LƯU Ý: ${u.id} còn ${activeGrants(u).length} quyền thêm chưa hết hạn. Thu lại nếu không cần: thu-quyen ${u.id}`);
      });
      break;
    }
    case "cap-lai-ma": {
      const u = user(need(a[0], "mã nhân viên"));
      // Khong noi --ngay thi giu han cu: nguoi co han 90 ngay khong bong dung thanh 1 nam.
      const h = o.ngay === undefined && Date.parse(u.het_han) > Date.now() ? u.het_han : expiry(o.ngay, 365);
      const code = store.reissue(u.id, h);
      showCode(u.id, code, h);
      if (u.khoa) out("LƯU Ý: người này vẫn đang bị khóa. Mở bằng lệnh mo-khoa.");
      log("cap_lai_ma", u.id);
      break;
    }
    case "ngat-tat-ca": store.setAllOff(true); log("ngat_tat_ca"); out("Đã ngắt toàn bộ. Không ai gọi được MISA qua hệ thống này cho tới khi chạy mo-tat-ca."); break;
    case "mo-tat-ca": store.setAllOff(false); log("mo_tat_ca"); out("Đã mở lại hệ thống."); break;

    case "cap-quyen": {
      const list = users(a[0]), hanh_dong = action(a[1]), nghiep_vu = scope(a[2]), n = days(o.ngay, 366), het_han = endOfDay(n);
      if (o["ly-do"] !== undefined && o["ly-do"].length > 200) throw new Error("--ly-do tối đa 200 ký tự.");
      for (const u of list) {
        const rs = roles(), g = { hanh_dong, nghiep_vu, cho_vai_tro: u.vai_tro, het_han };
        const before = effectiveRole(u, rs), after = effectiveRole({ ...u, quyen_them: [...activeGrants(u), g] }, rs);
        const warn = after ? roleWarnings(after).filter((w) => !roleWarnings(before).includes(w)) : [];
        if (after?.an_gia && hanh_dong === "xem" && nghiep_vu === "hoa_don_dau_vao") warn.push("Số tiền trên hóa đơn đầu vào vẫn bị ẩn vì vai trò đang ẩn giá.");
        if (after && hanh_dong !== "xem" && hasApi("xem", nghiep_vu) && !roleAllows(after, "xem", nghiep_vu)) warn.push(`Người này chưa được xem "${SCOPES[nghiep_vu]}" nên có thể thiếu thông tin để thực hiện. Cấp thêm: cap-quyen ${u.id} xem ${nghiep_vu} --ngay ${n}`);
        if (validLimit(u.gioi_han) && hanh_dong === "xem" && u.gioi_han.cho_xem?.includes(nghiep_vu)) warn.push(`Người này có giới hạn kho nhưng đã được đặt --cho-xem ${nghiep_vu}: sẽ thấy số liệu của CẢ CÔNG TY.`);
        else if (u.gioi_han !== undefined && !(validLimit(u.gioi_han) && limitAllows(u.gioi_han, hanh_dong, nghiep_vu))) warn.push("Người này đang bị giới hạn phạm vi nên quyền này chưa có tác dụng. Xem lệnh gioi-han.");
        for (const w of warn) out(`LƯU Ý (${u.id}): ${w}`);
      }
      if (isSensitive(hanh_dong, nghiep_vu) && !o["xac-nhan"]) { out(`\nĐây là quyền quan trọng: ${ACTION_NAMES[hanh_dong]} "${SCOPES[nghiep_vu]}" cho ${list.map((u) => `${u.id} ${u.ten}`).join(", ")}, đến hết ${vnDate(het_han)}.\nCHƯA cấp. Chạy lại đúng lệnh này kèm --xac-nhan để cấp.`); return 2; }
      each(list, (u) => {
        store.grant(u.id, { hanh_dong, nghiep_vu, het_han, ly_do: o["ly-do"] ? clean(o["ly-do"]) : undefined });
        log("cap_quyen", u.id, { chi_tiet: `${ACTION_NAMES[hanh_dong]} ${nghiep_vu} đến hết ${vnDate(het_han)}${o["ly-do"] ? `, lý do: ${o["ly-do"]}` : ""}` });
        out(`Đã cấp cho ${u.id} ${u.ten}: ${ACTION_NAMES[hanh_dong]} "${SCOPES[nghiep_vu]}", đến hết ${vnDate(het_han)} thì tự hết.`);
      });
      break;
    }
    case "thu-quyen": {
      const list = users(a[0]);
      if (a[1]) { action(a[1]); scope(a[2]); }
      each(list, (u) => { const g = store.revoke(u.id, a[1], a[2]); log("thu_quyen", u.id, { chi_tiet: g.map((x) => `${x?.hanh_dong} ${x?.nghiep_vu}`).join("; ") }); out(`Đã thu của ${u.id} ${u.ten}: ${g.map((x) => `${x?.hanh_dong} ${x?.nghiep_vu}`).join("; ")}.`); });
      break;
    }
    case "quyen-them": {
      const l = store.data().nhan_vien.flatMap((u) => activeGrants(u).map((g) => `${u.id} ${u.ten} (${u.vai_tro})${working(u) ? "" : `, ${status(u)}`}: ${grantText(g)}`));
      out(l.length ? l.join("\n") : "Không ai đang có quyền thêm.");
      break;
    }

    case "kho": return (async () => {
      const ke_toan = LIMIT_PRODUCTS.some((c) => configured(c).ok), crm = configured("AMISCRM").ok;
      if (ke_toan || !crm) {
        const { san_pham, kho, chi_nhanh } = await misaPlaces();
        const cn = (id) => { const c = chi_nhanh.find((x) => same(x.id, id)); return c ? c.ma || c.ten : id; };
        out(`Theo ${PRODUCTS[san_pham].name}\n`);
        table([["MÃ KHO", "TÊN KHO", "CHI NHÁNH", "ID"], ...kho.map((k) => [clean(k.ma), k.ten, clean(cn(k.chi_nhanh)), clean(k.id)])]);
        out();
        table([["MÃ CHI NHÁNH", "TÊN CHI NHÁNH", "ID"], ...chi_nhanh.map((c) => [clean(c.ma), c.ten, clean(c.id)])]);
      }
      if (crm) {
        out("\nTheo AMIS CRM (mã riêng, dùng cho --kho-crm)\n");
        try { table([["MÃ KHO CRM", "TÊN KHO", "ID"], ...(await crmStocks()).map((k) => [clean(k.ma), k.ten, clean(k.id)])]); } catch (e) { out(clean(e.message)); if (!ke_toan) return 1; }
      }
      return 0;
    })();
    case "gioi-han": return setLimits();
    case "bo-gioi-han": {
      const list = users(a[0]), khong = list.filter((u) => !limitLabel(u));
      if (khong.length) throw new Error(`Chưa thay đổi gì: ${khong.map((u) => u.id).join(", ")} không có giới hạn nào.`);
      if (!o["xac-nhan"]) {
        for (const u of list) out(`${u.id} ${u.ten} (${u.vai_tro}): đang là ${limitLabel(u)}`);
        out("\nBỏ giới hạn thì những người trên được làm mọi việc vai trò cho phép, trên TẤT CẢ kho, chi nhánh và khách hàng.\nCHƯA bỏ. Chạy lại đúng lệnh này kèm --xac-nhan để bỏ.");
        return 2;
      }
      each(list, (u) => { store.setLimit(u.id, null, u.gioi_han); logLimit("bo_gioi_han", u); out(`Đã bỏ giới hạn của ${u.id} ${u.ten} (trước là ${limitLabel(u)}).`); });
      break;
    }

    case "vai-tro": {
      const rs = roles();
      if (a[0]) store.checkRole(a[0]);
      for (const [id, r] of Object.entries(rs)) if (!a[0] || a[0] === id) { showRole(id, r); const h = holders(id); out(`  Đang giữ: ${h.length ? h.map((u) => `${u.id} ${u.ten}${working(u) ? "" : ` (${status(u)})`}`).join(", ") : "chưa có ai"}`); }
      break;
    }
    case "nghiep-vu":
      table([["MÃ NGHIỆP VỤ", "DÙNG ĐƯỢC VỚI", "NỘI DUNG"], ...Object.entries(SCOPES).map(([k, v]) => [k, ACTION_IDS.filter((h) => hasApi(h, k)).join(", ") || "-", v])]);
      out('\nMISA không có API đọc lại chứng từ, nên các nghiệp vụ "ct_..." chỉ có ghi và xóa.');
      break;
    case "them-vai-tro": {
      const id = need(a[0], "mã vai trò"), ten = UserStore.cleanName(need(a[1], "tên vai trò")), src = need(o.giong, "--giong <mã vai trò có sẵn để chép>");
      store.checkRole(src);
      return applyRoles("them_vai_tro", (rs) => {
        if (Object.prototype.hasOwnProperty.call(rs, id)) throw new Error(`Đã có vai trò "${id}". Muốn sửa thì dùng: sua-vai-tro ${id}`);
        const r = patchRole({ ...structuredClone(rs[src]), ten }, o);
        return Object.fromEntries([...Object.entries(rs), [id, r]]);
      });
    }
    case "sua-vai-tro": {
      const id = need(a[0], "mã vai trò");
      store.checkRole(id);
      if (!EDIT.some((k) => k !== "xac-nhan" && o[k] !== undefined)) throw new Error("Chưa nói sửa gì. Ví dụ: --them-ghi hoa_don_dau_vao");
      return applyRoles("sua_vai_tro", (rs) => { patchRole(rs[id], o); return rs; });
    }
    case "xoa-vai-tro": { const id = need(a[0], "mã vai trò"); store.checkRole(id); return applyRoles("xoa_vai_tro", (rs) => { delete rs[id]; return rs; }); }
    case "xuat-vai-tro": out(JSON.stringify(roles(), null, 2)); note('Sửa xong thì chạy: ap-dung-vai-tro < tệp. Xem mã nghiệp vụ bằng lệnh nghiep-vu.'); break;
    case "ap-dung-vai-tro": { const next = parseRoles(readStdin("tệp vai trò")); return applyRoles("ap_dung_vai_tro", () => next, { allowBroken: true }); }
    case "dung-vai-tro-mau":
      out("Bỏ mọi vai trò công ty tự đặt, quay về vai trò mẫu:");
      return applyRoles("dung_vai_tro_mau", () => structuredClone(DEFAULT_ROLES), { allowBroken: true, commit: () => store.useDefaultRoles() });

    case "ai-duoc": {
      const h = action(a[0]), s = scope(a[1]), rs = roles();
      if (!hasApi(h, s)) out(`LƯU Ý: MISA không có API để ${ACTION_NAMES[h]} "${SCOPES[s]}", quyền này không có tác dụng.`);
      const l = store.data().nhan_vien.filter(working).flatMap((u) => {
        const r = effectiveRole(u, rs);
        if (!r || !roleAllows(r, h, s) || (limitLabel(u) && !(validLimit(u.gioi_han) && limitAllows(u.gioi_han, h, s)))) return [];
        const g = activeGrants(u).find((x) => x.hanh_dong === h && x.nghiep_vu === s);
        return [`${u.id} ${u.ten}: ${roleAllows(rs[u.vai_tro], h, s) ? `theo vai trò ${u.vai_tro}` : `quyền thêm đến hết ${vnDate(g.het_han)}`}${limitLabel(u) ? `, chỉ trong ${limitLabel(u)}` : ""}`];
      });
      out(l.length ? `Được ${ACTION_NAMES[h]} "${SCOPES[s]}":\n  ${l.join("\n  ")}` : `Không ai được ${ACTION_NAMES[h]} "${SCOPES[s]}".`);
      break;
    }
    case "lich-su-quyen": {
      const files = fs.existsSync(audit.dir) ? fs.readdirSync(audit.dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort() : [];
      let n = 0;
      for (const f of files) for (const line of fs.readFileSync(path.join(audit.dir, f), "utf8").split("\n")) {
        if (!line.includes('"su_kien":"quan_ly"')) continue;
        let r; try { r = JSON.parse(line); } catch { continue; }
        if (r.su_kien !== "quan_ly" || (a[0] && r.nguoi !== a[0] && r.vai_tro !== a[0] && ![r.anh_huong].flat().some((s) => String(s).split(",").includes(a[0])))) continue;
        n++;
        out(clean([`${vnDate(r.luc)} ${new Date(Date.parse(r.luc) + 7 * 3600e3).toISOString().slice(11, 16)}`, r.viec, [r.nguoi, r.nguoi && store.get(r.nguoi)?.ten].filter(Boolean).join(" ") || r.vai_tro || "toàn công ty", r.chi_tiet || (r.nguoi && r.vai_tro) || "", `người làm: ${r.boi || "không rõ"}`].filter(Boolean).join(" | ")));
      }
      if (!n) out("Chưa có thay đổi nào được ghi lại.");
      break;
    }
    case "nhat-ky": {
      if (o.ngay && !/^\d{4}-\d{2}-\d{2}$/.test(o.ngay)) throw new Error("--ngay phải theo dạng 2027-01-15.");
      const n = Number(o.so ?? 50);
      if (!Number.isInteger(n) || n < 1) throw new Error("--so phải là số nguyên dương.");
      const f = o.ngay ? path.join(audit.dir, `${o.ngay}.jsonl`) : audit.fileFor();
      if (!fs.existsSync(f)) { out("Không có nhật ký cho ngày này."); break; }
      let rows = fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { const r = JSON.parse(l); if (r && typeof r === "object" && Number.isFinite(Date.parse(r.luc))) return r; } catch { /* dong hong */ } return { hong: true, ly_do: "DÒNG HỎNG: " + l.slice(0, 200) }; });
      if (o.nguoi) rows = rows.filter((r) => r.hong || r.nguoi === o.nguoi);
      if (o["bi-chan"]) rows = rows.filter((r) => r.hong || String(r.ket_qua).startsWith("bi_chan"));
      const ten = new Map(store.data().nhan_vien.map((u) => [u.id, u.ten]));
      for (const r of rows.slice(-n)) out(clean([r.hong ? "--:--:--" : new Date(Date.parse(r.luc) + 7 * 3600e3).toISOString().slice(11, 19), r.nguoi ? `${r.nguoi} ${ten.get(r.nguoi) || ""}`.trim() : "-", r.su_kien, r.viec || r.cong_cu, r.lenh ? `${r.san_pham} ${r.lenh}` : "", r.ket_qua, r.gioi_han && `giới hạn: ${r.gioi_han}`, r.so_dong_da_bo && `đã bỏ ${r.so_dong_da_bo} dòng ngoài phạm vi`, r.chi_tiet || (r.su_kien === "quan_ly" && r.vai_tro), r.su_kien === "quan_ly" && `người làm: ${r.boi || "không rõ"}`, r.ly_do, r.tham_so && JSON.stringify(r.tham_so), r.noi_dung && JSON.stringify(r.noi_dung)].filter(Boolean).join(" | ")));
      out(`\n${Math.min(n, rows.length)}/${rows.length} dòng.`);
      break;
    }
    case "thu-ket-noi": return tryConnections();
    case "kiem-tra": {
      const r = selfCheck(store);
      const mark = { dat: "ĐẠT      ", canh_bao: "LƯU Ý    ", loi: "CHƯA ĐẠT " };
      for (const [k, t] of r) out(mark[k] + t);
      const bad = r.filter(([k]) => k === "loi").length;
      out(bad ? `\nCòn ${bad} mục chưa đạt.` : "\nKhông có mục nào chưa đạt.");
      return bad ? 1 : 0;
    }
    default: out(HELP);
  }
  return noLog ? 1 : 0;
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  process.umask(0o077);
  process.stdout.on("error", (e) => process.exit(e.code === "EPIPE" ? 0 : 1)); // quan tri noi lenh voi head, less roi dong som
  try { process.exitCode = await run(process.argv.slice(2)); } catch (e) { process.stderr.write(`LỖI: ${e.message}\n`); process.exitCode = 1; }
}
