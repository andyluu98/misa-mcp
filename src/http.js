// Goi HTTP toi MISA: timeout, retry an toan cho lenh doc, gioi han toc do, che du lieu nhay cam.
// Luu y: stdout la kenh MCP stdio, khong bao gio console.log o day (chi dung stderr neu can).
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { secretValues } from "./config.js";
import { owner } from "./sessions.js";
import { beforeCall, afterCall, cancelCall, resetBlocks } from "./misa-block.js";

// Node mac dinh chi cho 250 ms cho moi dia chi khi ten mien co ca IPv4 va IPv6. May chu khong co IPv6 ma rot mot goi tin
// la bao ETIMEDOUT ngay (do that 30/12/2026: 7/190 lan hong; cho 5 giay: 0/188).
setDefaultAutoSelectFamilyAttemptTimeout(5000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const MAX_ATTEMPTS = 3;

// ---- Gioi han toc do phia client (trong bo nho) ----
// MISA ghi "10 luot goi/60s" cho cac API token/templates cua meInvoice va WeSign auth.
// Nhom `strict` = API co the GUI OTP (SMS/email) toi nguoi dung: gioi han cung (3 lan/10 phut moi san pham/luong),
// KHONG BAO GIO cho roi gui, KHONG BAO GIO tu lap lai (xem request()).
const OTP_WINDOW_MS = 10 * 60 * 1000;
const OTP_MAX = 3;
const LIMITS = [
  { name: "meinvoice-10/60s", re: /\/itg\/meinvoice\/(invoice|invoiceweb|receipt123)\/(token|templates)/i, max: 10, windowMs: 60000 },
  { name: "wesign-auth-10/60s", re: /\/wesign\/v1\/auth\//i, max: 10, windowMs: 60000 },
  { name: "wesign-auth-moi-nguoi", perOwner: true, serverOnly: true, re: /\/wesign\/v1\/auth\//i, max: 4, windowMs: 60000 }, // luot tren la cua ca cong ty: khong de mot nguoi dung het
  { name: "otp-esign", perOwner: true, strict: true, re: /\/esign\/v1\/auth\/(?:login-api|resend-otp-auth)\/?(?:[?#]|$)/i, max: OTP_MAX, windowMs: OTP_WINDOW_MS },
  { name: "otp-meinvoice-invoice", strict: true, re: /\/itg\/meinvoice\/invoice\/token\/?(?:[?#]|$)/i, max: OTP_MAX, windowMs: OTP_WINDOW_MS },
  { name: "otp-meinvoice-invoiceweb", strict: true, re: /\/itg\/meinvoice\/invoiceweb\/token\/?(?:[?#]|$)/i, max: OTP_MAX, windowMs: OTP_WINDOW_MS },
  { name: "otp-meinvoice-receipt123", strict: true, re: /\/itg\/meinvoice\/receipt123\/token\/?(?:[?#]|$)/i, max: OTP_MAX, windowMs: OTP_WINDOW_MS },
];
const MAX_WAIT_MS = 5000; // khong ngu qua ~5s trong mot tool call
const hits = new Map(); // name -> [timestamps]

export function isOtpUrl(url) {
  return LIMITS.some((l) => l.strict && l.re.test(String(url)));
}
export function resetRateLimits() {
  hits.clear();
  resetBlocks();
}

function rateLimited(wait, strict) {
  const n = Math.max(1, Math.ceil(wait / 1000));
  return {
    _error: `Đang giới hạn tốc độ, thử lại sau ${n} giây${strict ? " (API có thể gửi mã OTP: tối đa 3 lần/10 phút để tránh gửi tin nhắn liên tục tới người dùng; không tự gọi lại)" : ""}.`,
    _rate_limited: true,
    retry_after: n,
  };
}

// Tra ve null neu duoc gui; nguoc lai tra ve du lieu loi (KHONG gui request).
async function throttle(url) {
  const lims = LIMITS.filter((l) => l.re.test(url) && !(l.serverOnly && owner().personal));
  if (!lims.length) return null;
  for (;;) {
    const now = Date.now();
    let wait = 0, strict = false;
    const arrs = lims.map((l) => {
      const name = l.perOwner ? `${l.name}|${owner().key}` : l.name; // eSign: moi nguoi mot tai khoan, khong de nguoi nay lam het luot cua nguoi kia
      const arr = (hits.get(name) || []).filter((t) => now - t < l.windowMs);
      hits.set(name, arr);
      if (arr.length >= l.max) {
        wait = Math.max(wait, arr[0] + l.windowMs - now + 50);
        if (l.strict) strict = true;
      }
      return arr;
    });
    if (wait === 0) {
      for (const arr of arrs) arr.push(now);
      return null;
    }
    if (strict || wait > MAX_WAIT_MS) return rateLimited(wait, strict);
    process.stderr.write(`[misa-mcp] cho ${Math.ceil(wait / 1000)}s de tranh vuot gioi han toc do\n`);
    await sleep(wait);
  }
}

// Chuan hoa khoa header ve chu thuong (khoa trung: khoa xuat hien sau thang), bo gia tri undefined/null.
export function normHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h || {})) if (v !== undefined && v !== null) out[String(k).toLowerCase()] = v;
  return out;
}

// ---- Cau noi voi auth.js: lam moi token khi 401 (auth.js tu dang ky) ----
let reauthHandler = null;
export function setReauthHandler(fn) {
  reauthHandler = fn;
}

const TOKEN_ERR = /(invalid\s*(?:access\s*)?token|token\s*(is\s*)?(expired|invalid|het\s*han)|expired\s*token|unauthori[sz]ed|InvalidToken|InvalidAccessToken|TokenExpired|het han token)/i;
export function looksLikeTokenError(status, data) {
  if (status === 401) return true;
  if (status === 500 && /^MS: Invalid request/i.test(String(data?._raw || ""))) return true; // AMIS Ke toan tra the nay khi token sai
  if (status === 403 || status === 200 || status === 400) {
    const s = JSON.stringify(data ?? "").slice(0, 2000);
    return TOKEN_ERR.test(s) && !/success"\s*:\s*true/i.test(s);
  }
  return false;
}

function retryAfterMs(res) {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.min(n * 1000, 30000);
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.min(Math.max(d - Date.now(), 0), 30000) : null;
}
const backoff = (attempt) => Math.min(500 * 2 ** (attempt - 1), 8000) * (0.5 + Math.random() * 0.5);

// Chi lay host cua Location (khong tra ca URL vi co the chua tham so nhay cam).
function redirectMessage(status, location, base) {
  let host = "không rõ";
  try {
    if (location) host = new URL(location, base).host || host;
  } catch { /* Location khong hop le */ }
  return `MISA trả về chuyển hướng HTTP ${status} tới máy chủ "${host}". MCP không đi theo chuyển hướng để tránh gửi token hoặc lệnh ghi sang máy chủ khác; hãy kiểm tra MISA_BASE_URL hoặc đường dẫn.`;
}

async function once(method, url, headers, body, timeoutMs, binary) {
  const form = body instanceof FormData;
  if (form) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== "content-type")); // fetch tu dat boundary
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined || body === null ? undefined : typeof body === "string" || form ? body : JSON.stringify(body),
      signal: ctrl.signal,
      redirect: "manual", // KHONG tu theo chuyen huong: tranh gui X-MISA-AccessToken/ClientID toi host khac hoac phat lai lenh ghi (307/308)
    });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel(); } catch { /* bo qua */ }
      return { status: res.status, data: { _error: redirectMessage(res.status, res.headers.get("location"), url), _redirect: true }, res };
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    // API tai tep ky so: MISA co the tra JSON (noi dung base64) hoac tra thang tep nhi phan.
    if (binary && !/^\s*["[{]/.test(bytes.subarray(0, 64).toString("latin1"))) return { status: res.status, data: { _file: bytes, contentType: res.headers.get("content-type") || "" }, res };
    const text = new TextDecoder().decode(bytes);
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { _raw: mask(text.length > 4e6 ? text.slice(0, 4e6) : text).slice(0, 20000) }; // che TRUOC khi cat: bi mat nam vat qua moc cat khong con nua dau
      // Tep nhi phan (PDF, ZIP): giu byte goc, doc nhu chu la hong. Khong liet ke duoc nen khong lot vao JSON tra ra.
      if (/^(%PDF-|PK\u0003\u0004)/.test(bytes.subarray(0, 8).toString("latin1"))) Object.defineProperty(data, "_bytes", { value: bytes, enumerable: false });
    }
    return { status: res.status, data, res };
  } catch (e) {
    const timeout = e?.name === "AbortError";
    return { status: 0, data: { _error: timeout ? `Hết thời gian chờ (${Math.round(timeoutMs / 1000)}s) khi gọi MISA.` : `Lỗi mạng khi gọi MISA: ${String(e?.cause?.code || e?.message || e)}` }, networkError: true };
  } finally {
    clearTimeout(t);
  }
}

// options: headers, body, timeoutMs,
//   retry: true/false. Mac dinh true chi voi GET (an toan); POST doc phai truyen retry:true, lenh ghi KHONG BAO GIO tu lap lai.
//   reauth: true/false (mac dinh true): khi gap 401/token het han thi lam moi token 1 lan (neu auth.js da dang ky).
export async function request(method, url, { headers = {}, body, timeoutMs = 60000, retry, reauth = true, binary = false } = {}) {
  const m = String(method).toUpperCase();
  const otp = isOtpUrl(url); // API co the gui OTP: khong bao gio tu lap lai / lam moi token
  const canRetry = otp ? false : retry === undefined ? m === "GET" : !!retry;
  if (otp) reauth = false;
  // Mot Content-Type duy nhat: ha chu thuong moi khoa roi moi tron (khoa cua nguoi goi de len mac dinh).
  let h = { "content-type": "application/json", ...normHeaders(headers) };
  let reauthed = false;
  let out;
  for (let attempt = 1; ; attempt++) {
    let limited = await beforeCall(url, sleep, owner().key);
    if (!limited && (limited = await throttle(url))) cancelCall(url, owner().key);
    if (limited) {
      if (!out) return { status: 0, data: limited };
      break; // dang lap lai / lam moi token thi tra ket qua lan truoc
    }
    const r = await once(m, url, h, body, timeoutMs, binary);
    out = { status: r.status, data: r.data };
    if (afterCall(url, r.status, r.data, owner().key)) break; // MISA bao qua luot goi hoac bi khoa: thu lai chi lam nang them

    // Het han token: lam moi 1 lan. 401 = MISA tu choi truoc khi xu ly nen an toan cho ca lenh ghi;
    // loi token trong than 200/400/403 chi thu lai voi lenh doc.
    if (reauth && !reauthed && reauthHandler && looksLikeTokenError(r.status, r.data) && (r.status === 401 || canRetry)) {
      reauthed = true;
      let nh = null;
      try {
        nh = await reauthHandler(url, h);
      } catch {
        nh = null;
      }
      if (nh) {
        h = { "content-type": "application/json", ...normHeaders(nh) };
        attempt--;
        continue;
      }
    }

    if (!canRetry || attempt >= MAX_ATTEMPTS) break;
    if (r.networkError || RETRY_STATUS.has(r.status)) {
      const wait = (r.res && retryAfterMs(r.res)) ?? backoff(attempt);
      await sleep(wait);
      continue;
    }
    break;
  }
  return out;
}

// MISA hay tra Data la chuoi JSON: giai ma de de doc.
export function unwrap(v) {
  if (typeof v === "string") {
    const s = v.trim();
    if (s.startsWith("{") || s.startsWith("[")) {
      try {
        return JSON.parse(s);
      } catch {
        return v;
      }
    }
  }
  return v;
}

export function deepUnwrap(obj) {
  if (Array.isArray(obj)) return obj.map(deepUnwrap);
  if (obj && typeof obj === "object") {
    const o = {};
    // Giai ma chuoi JSON o Data/data/CustomData; de quy qua MOI khoa de bat ca Data nam long sau khoa khac.
    for (const [k, v] of Object.entries(obj)) o[k] = deepUnwrap(["Data", "data", "CustomData"].includes(k) ? unwrap(v) : v);
    return o;
  }
  return obj;
}

// ---- Che du lieu bi mat ----
// Dang ky gia tri bi mat dong (token vua cap...) de che theo gia tri o moi noi. Giu toi da 200 gia tri gan nhat.
const dynamicSecrets = new Set();
export function registerSecret(v) {
  if (typeof v !== "string" || v.length < 8) return;
  dynamicSecrets.delete(v);
  dynamicSecrets.add(v);
  if (dynamicSecrets.size > 200) dynamicSecrets.delete(dynamicSecrets.values().next().value);
}
export function unregisterSecret(v) {
  dynamicSecrets.delete(v);
}

// Ten truong nhay cam: ket thuc bang token, hoac secret/password/sid/access_code/api_key/connect_code/private_key/authorization... (khong phan biet hoa thuong, _ hoac -).
// Khong che: ma so thue, username, clientid (la du lieu nghiep vu).
const KEY = "(?:[\\w-]*token|[\\w-]*secret|[\\w-]*pass(?:word|wd)|(?:x-amis-)?sid|access[_-]?code|[\\w-]*api[_-]?key|[\\w-]*(?:secret|auth|access|private|signing|session|license|subscription)[_-]?key|connect[_-]?code|(?:proxy-)?authorization)";
// Header/khoa dang `Key: value` khong dau nhay hoac co nhay: chi ap cho tap hep (tranh che nham van ban loi nhu "invalid token: expired").
const KEY_HDR = "(?:[\\w-]*api[_-]?key|[\\w-]*(?:secret|auth|access|private|signing|session|license|subscription)[_-]?key|[\\w-]*secret|[\\w-]*pass(?:word|wd)|connect[_-]?code|access[_-]?code|(?:proxy-)?authorization|x-misa-accesstoken)";
// Cac so lan `\\` truoc dau nhay gioi han (JSON long nhieu tang: 2^n-1 dau \) de regex tuyen tinh, khong ReDoS.
const BS = "\\\\{0,32}";
// "key":"value", \"key\":\"value\" (JSON long trong chuoi), key: "value"
const QUOTED = new RegExp(`((?<![\\w-])${BS}["']?${KEY}${BS}["']?\\s{0,8}[:=]\\s{0,8}${BS}["'])[^"'\\\\]+`, "gi");
// key=value trong query/log
const PLAIN = new RegExp(`((?<![\\w-])${KEY}=)[^&\\s"'\\\\]+`, "gi");
// Key: value (header-style, khong dau =)
// "key": 123456789 (gia tri so khong dau nhay) cua khoa nhay cam
const NUMKEY = new RegExp(`((?<![\\w-])${BS}["']?${KEY}${BS}["']?\\s{0,8}:\\s{0,8})\\d{6,}(?![\\w.])`, "gi");
const HDR = new RegExp(`((?<![\\w-])${KEY_HDR}\\s{0,8}:\\s{0,8}["']?(?:(?:Bearer|Basic|Token|Digest|Bot)\\s+)?)[^\\s,;"'\\\\&]+`, "gi");

const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const jsonEsc = (v, n) => {
  let r = v;
  for (let i = 0; i < n; i++) r = JSON.stringify(r).slice(1, -1);
  return r;
};
const hex4 = (c, upper) => {
  const h = c.charCodeAt(0).toString(16).padStart(4, "0");
  return "\\u" + (upper ? h.toUpperCase() : h);
};
const uEsc = (x, upper) => x.replace(/[^\x00-\x7f]/g, (c) => hex4(c, upper)); // \uXXXX cho ky tu khong ASCII (.NET)
const netEsc = (x, upper) => x.replace(/[^\x20-\x7e]|[<>&'+"`]/g, (c) => hex4(c, upper)); // System.Text.Json: <>&'+" cung bi \u-escape
const pctAll = (v, upper) =>
  [...Buffer.from(v, "utf8")].map((b) => (/[A-Za-z0-9]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : "%" + b.toString(16).padStart(2, upper ? 2 : 2, "0")[upper ? "toUpperCase" : "toLowerCase"]())).join("");
const lowerPct = (x) => x.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());

// Cac dang CHU/URL cua mot bi mat: tho, JSON-escape toi 4 tang, \uXXXX (hoa/thuong), kieu .NET, \/ , percent-encoding (hoa/thuong, +, ma hoa 2 lan).
function textForms(v) {
  const f = new Set([v]);
  for (let n = 0; n <= 4; n++) {
    const s = jsonEsc(v, n);
    f.add(s);
    f.add(uEsc(s, false));
    f.add(uEsc(s, true));
  }
  f.add(jsonEsc(v, 1).replace(/\//g, "\\/"));
  for (const up of [false, true]) {
    const nv = netEsc(v, up);
    for (let n = 0; n <= 3; n++) f.add(jsonEsc(nv, n));
  }
  try {
    const u = encodeURIComponent(v);
    for (const x of [u, u.replace(/%20/g, "+"), pctAll(v, true), pctAll(v, false), encodeURIComponent(u)]) {
      f.add(x);
      f.add(lowerPct(x));
    }
  } catch { /* chuoi co surrogate le */ }
  return f;
}
// Phan "loi" cua base64 khi bi mat nam GIUA mot chuoi dai hon (vd base64("clientid:" + bi mat), base64("user:pass")):
// thu 3 do lech 0/1/2 byte, bo cac ky tu dau/cuoi phu thuoc vao byte lan can. Loi nam trong moi dang nhung (co/khong "=").
function b64Cores(v) {
  const out = new Set();
  for (const k of [0, 1, 2]) {
    const bytes = Buffer.concat([Buffer.alloc(k), Buffer.from(v, "utf8")]);
    const e = bytes.toString("base64").replace(/=+$/, "");
    const core = e.slice([0, 2, 3][k], e.length - (bytes.length % 3 ? 1 : 0));
    if (core.length >= 8) {
      out.add(core);
      out.add(core.replace(/\+/g, "-").replace(/\//g, "_"));
    }
  }
  return out;
}

const NUMERIC = /^\d+$/;
const MIN_BARE_NUMERIC = 13; // bi mat toan chu so < 13 chu so chi che theo KHOA nhay cam (tranh pha ma so thue / so tien)
// Mat khau ngan (4-7 ky tu) chi che theo gia tri khi co dang dac trung (chu + so, hoac ky tu dac biet), tren ranh gioi chu.
const distinctiveShort = (v) => v.length >= 5 && v.length < 8 && !NUMERIC.test(v) && ((/\d/.test(v) && /[A-Za-z]/.test(v)) || /[^A-Za-z0-9\s]/.test(v));

const planCache = new Map(); // bi mat -> { subs: [...], bounded: [...RegExp] }
function plan(v) {
  let p = planCache.get(v);
  if (p) return p;
  const subs = [];
  const bounded = [];
  if (NUMERIC.test(v)) {
    if (v.length >= MIN_BARE_NUMERIC) bounded.push(new RegExp(`(?<!\\d)${escRe(v)}(?!\\d)`, "g"));
    for (const c of b64Cores(v)) subs.push(c);
  } else if (v.length >= 8) {
    for (const x of textForms(v)) if (x.length >= 8) subs.push(x);
    for (const c of b64Cores(v)) subs.push(c);
  } else if (distinctiveShort(v)) {
    for (const x of textForms(v)) if (x.length >= 5) bounded.push(new RegExp(`(?<![A-Za-z0-9])${escRe(x)}(?![A-Za-z0-9])`, "g"));
  }
  p = { subs: [...new Set(subs)], bounded };
  if (planCache.size > 600) planCache.delete(planCache.keys().next().value);
  planCache.set(v, p);
  return p;
}

export function mask(text) {
  let s = String(text);
  const base = [...new Set([...secretValues(4), ...dynamicSecrets])];
  const plans = base.map(plan);
  const subs = [...new Set(plans.flatMap((p) => p.subs))].sort((a, b) => b.length - a.length);
  for (const v of subs) if (s.includes(v)) s = s.split(v).join("***");
  for (const p of plans) for (const re of p.bounded) s = s.replace(re, "***");
  s = s.replace(/(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g, "<JWT>");
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/g, "$1 <TOKEN>");
  s = s.replace(QUOTED, "$1<TOKEN>");
  s = s.replace(PLAIN, "$1<TOKEN>");
  s = s.replace(HDR, "$1<TOKEN>");
  s = s.replace(NUMKEY, '$1"<TOKEN>"');
  return s;
}
