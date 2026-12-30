// Doc cau hinh tu bien moi truong, hoac tu file .env TIN CAY: MISA_ENV_FILE (chi lay tu bien moi truong cua tien trinh)
// hoac .env nam o thu muc goc du an (canh src/). KHONG doc ./.env cua thu muc dang chay (cwd): mot kho ma nguon la
// co the dat san MISA_ALLOW_WRITE=1 / MISA_BASE_URL=... de bat ghi hoac chuyen token sang may chu khac.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { owner } from "./sessions.js";

const warn = (m) => process.stderr.write(`[misa-mcp] ${m}\n`); // stdout la kenh MCP, chi ghi stderr

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function loadEnvFile(file) {
  const out = {};
  if (!file || !fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    line = line.replace(/^export\s+/, ""); // ho tro `export KEY=value`
    const i = line.indexOf("=");
    let v = line.slice(i + 1).trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) {
      v = v.slice(1, v.indexOf(q, 1)); // gia tri co ngoac: giu nguyen # ben trong, bo phan sau ngoac dong
    } else {
      v = v.replace(/\s+#.*$/, "").trim(); // chu thich cuoi dong: "KEY=value # ghi chu"
    }
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

function pickEnvFile() {
  const explicit = process.env.MISA_ENV_FILE;
  if (explicit) {
    if (!fs.existsSync(explicit)) warn(`MISA_ENV_FILE đã đặt nhưng không tìm thấy tệp: ${explicit} (bỏ qua, chỉ dùng biến môi trường).`);
    return explicit;
  }
  return path.join(REPO_ROOT, ".env");
}
const fileEnv = loadEnvFile(pickEnvFile());
// Chuoi rong (KEY= trong .env.example sao chep ra) coi nhu chua dat.
export const env = (k, d = undefined) => {
  const a = process.env[k];
  if (a !== undefined && a !== "") return a;
  const b = fileEnv[k];
  if (b !== undefined && b !== "") return b;
  return d;
};
export const DEFAULT_ORG_CODE = "misa-mcp";
// Ma cong ty AMIS Ke toan: DUNG CHUNG cho token (org_company_code) va than lenh ghi.
export const amisktOrgCode = () => env("AMISKT_ORG_CODE", DEFAULT_ORG_CODE);

export const DEFAULT_BASE = "https://developer.misa.vn/apis";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
// Chi cho phep https (tru localhost/127.0.0.1/::1 de thu nghiem): token va lenh ghi khong duoc di qua http thuong.
export function checkBaseUrl(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    throw new Error(`MISA_BASE_URL không hợp lệ: "${String(raw).slice(0, 80)}". Cần dạng https://...`);
  }
  const local = LOCAL_HOSTS.has(u.hostname.toLowerCase());
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
    throw new Error(`MISA_BASE_URL phải dùng https (chỉ localhost/127.0.0.1/::1 được dùng http), nhận được ${u.protocol}//${u.host}. Từ chối để không gửi token qua kết nối không mã hóa.`);
  }
  if (u.username || u.password) throw new Error("MISA_BASE_URL không được chứa tên người dùng/mật khẩu.");
  return u.href.replace(/\/+$/, "");
}
function loadBase() {
  try {
    return checkBaseUrl(env("MISA_BASE_URL", DEFAULT_BASE));
  } catch (e) {
    process.stderr.write(`LỖI cấu hình: ${e.message}\n`);
    process.exit(1);
  }
}
export const BASE = loadBase();
if (BASE !== DEFAULT_BASE) warn(`CẢNH BÁO: MISA_BASE_URL khác mặc định, mọi lệnh gọi (kể cả token) sẽ gửi tới ${new URL(BASE).host}.`);

// Tung san pham: bien moi truong can co de MCP tu xac thuc.
export const PRODUCTS = {
  AMISKT: { name: "AMIS Kế toán", base: BASE, need: ["AMISKT_CLIENT_ID", "AMISKT_ACCESS_CODE"] },
  MEINVOICE: { name: "Hóa đơn điện tử meInvoice", base: `${BASE}/itg/meinvoice`, need: ["MEINVOICE_CLIENT_ID", "MEINVOICE_CLIENT_SECRET", "MEINVOICE_TAXCODE", "MEINVOICE_USERNAME", "MEINVOICE_PASSWORD"] },
  MEINVOICEBOT: { name: "Xử lý hóa đơn (hóa đơn đầu vào)", base: BASE, need: ["XLHD_CLIENT_ID", "XLHD_TAXCODE", "XLHD_USERNAME", "XLHD_PASSWORD"] },
  AMISCRM: { name: "AMIS CRM", base: BASE, need: ["CRM_API_KEY", "CRM_APP_ID", "CRM_CONNECT_CODE"] },
  ASP: { name: "MISA ASP", base: BASE, need: ["ASP_CLIENT_ID", "ASP_ACCESS_CODE"] },
  ESIGN: { name: "Chữ ký số từ xa eSign", base: BASE, need: ["ESIGN_CLIENT_ID", "ESIGN_CLIENT_SECRET", "ESIGN_USERNAME", "ESIGN_PASSWORD"], needServer: ["ESIGN_CLIENT_ID", "ESIGN_CLIENT_SECRET"] }, // may chu: tung nguoi tu nhap tai khoan cua minh
  WESIGN: { name: "Tài liệu điện tử WeSign", base: BASE, need: ["WESIGN_CLIENT_ID", "WESIGN_CLIENT_SECRET"] },
};

export const allowWrite = () => env("MISA_ALLOW_WRITE", "0") === "1";

export function configured(code) {
  const p = PRODUCTS[code];
  const missing = ((!owner().personal && p.needServer) || p.need).filter((k) => !env(k));
  return { ok: missing.length === 0, missing };
}

// Gia tri bi mat that su (de che theo gia tri). KHONG gom TAXCODE, USERNAME, CLIENT_ID vi la du lieu nghiep vu.
const SECRET_KEY = /(SECRET|PASSWORD|ACCESS_CODE|API_KEY|CONNECT_CODE)/i;
// minLen mac dinh 8 (tuong thich cu); http.js goi secretValues(4) de che them mat khau ngan co dang dac trung.
export function secretValues(minLen = 8) {
  const keys = Object.values(PRODUCTS).flatMap((p) => p.need).filter((k) => SECRET_KEY.test(k));
  return keys.map((k) => env(k)).filter((v) => v && v.length >= minLen);
}
