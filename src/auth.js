// Xac thuc tu dong cho tung san pham MISA. Token giu trong bo nho, tu lay lai khi het han.
import { env, PRODUCTS, configured, amisktOrgCode, DEFAULT_ORG_CODE } from "./config.js";
import { owner, saveSession, getSession, dropSession } from "./sessions.js";
import { request, unwrap, setReauthHandler, mask, registerSecret, normHeaders } from "./http.js";

// Dang ky moi gia tri token trong header vua cache vao kho "che theo gia tri" cua http.js (mask()).
function registerHeaderSecrets(headers) {
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^(clientid|content-type)$/i.test(k)) continue;
    registerSecret(String(v).replace(/^(Bearer|Basic)\s+/i, ""));
    registerSecret(String(v));
  }
}

const cache = new Proxy({}, {
  set(t, k, v) {
    const isEntry = v && typeof v === "object" && v.exp;
    t[k] = isEntry ? { ...v, at: Date.now() } : v;
    if (isEntry) registerHeaderSecrets(v.headers);
    return true;
  },
}); // key -> { headers, exp, at }
const MIN = 60 * 1000;
const MARGIN = 2 * MIN; // het han som 2 phut de khong gui token sap chet

function fresh(key) {
  const c = cache[key];
  return c && c.exp > Date.now() + MARGIN ? c : null;
}

// Single-flight: nhieu loi goi dong thoi cung can token thi chi dang nhap 1 lan.
const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      return await fn();
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

// Han dung: lay tu MISA neu hop le va o tuong lai, nguoc lai dung gia tri mac dinh.
function expiry(value, fallbackMs) {
  const t = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(t) && t > Date.now() + MARGIN ? t : Date.now() + fallbackMs; // NaN/qua khu -> mac dinh
}
// Han dung theo so giay (expiresIn): khong hop le (NaN, <=0) thi dung mac dinh.
function expiryFromSeconds(sec, fallbackMs) {
  const n = Number(sec);
  return Date.now() + (Number.isFinite(n) && n > 0 ? n * 1000 : fallbackMs);
}

// Trich thong bao loi tu MISA (da che bi mat) de nguoi dung biet vi sao.
export function misaMsg(res) {
  const d = res?.data;
  const dataStr = d && d.Success === false && typeof d.Data === "string" ? d.Data : null; // vd "Tài khoản bị khóa"
  const m = d?.status?.userMsg || d?.status?.message || d?.UserMsg || d?.DescriptionErrorCode || d?.ErrorMessage || d?.errorMessage || d?.Message || d?.message || d?.error_description || d?.error || d?.Error || d?._error || dataStr || d?._raw;
  const code = res?.status ? `HTTP ${res.status}` : "không kết nối được";
  return ` [${code}${m ? ": " + mask(typeof m === "string" ? m : JSON.stringify(m)).slice(0, 300) : ""}]`;
}

function fail(msg, res) {
  const e = new Error(res ? msg + misaMsg(res) : msg);
  e.misa = res;
  throw e;
}

// Chi nhan token khi: HTTP 200, Success khong phai false, va chuoi giong token that.
// (Tranh luu cache thong bao loi kieu "Tài khoản bị khóa" thanh token.)
export const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{16,}$/;
const isFailFlag = (v) => v === false || (typeof v === "string" && v.toLowerCase() === "false");
export function pickToken(res, ...names) {
  const data = res?.data;
  const ok = res?.status === 200 && !isFailFlag(data?.Success) && !isFailFlag(data?.success);
  const d = unwrap(data?.Data ?? data?.data ?? data);
  if (!ok) return { token: null, d };
  let cand = null;
  if (typeof d === "string") cand = d;
  else for (const n of names) if (d && typeof d[n] === "string" && d[n]) { cand = d[n]; break; }
  return { token: typeof cand === "string" && TOKEN_RE.test(cand) ? cand : null, d };
}

// AMIS Ke toan va ASP dung chung co che access_code -> access_token (12-24 gio).
function accessCodeAuth(code, prefix, cidKey, accKey, orgKey) {
  const c = fresh(code);
  if (c) return c.headers;
  return once(code, () => accessCodeLogin(code, prefix, cidKey, accKey, orgKey));
}
async function accessCodeLogin(code, prefix, cidKey, accKey, orgKey) {
  const cid = env(cidKey);
  const res = await request("POST", `${PRODUCTS[code].base}${prefix}/token`, {
    headers: { ClientID: cid },
    body: { access_code: env(accKey), org_company_code: orgKey === "AMISKT_ORG_CODE" ? amisktOrgCode() : env(orgKey, DEFAULT_ORG_CODE) },
  });
  const { token, d } = pickToken(res, "access_token");
  if (!token) fail(`Không lấy được token ${code}: kiểm tra ClientID và mã kết nối (access_code).`, res);
  const exp = expiry(d?.expired_time, 11 * 60 * MIN);
  cache[code] = { headers: { ClientID: cid, "X-MISA-AccessToken": token }, exp };
  return cache[code].headers;
}

// meInvoice co 3 luong token: phat hanh (/invoice), hoa don nhap webapp (/invoiceweb), bien lai (/receipt123).
const NEG_TTL = 60 * 1000;
const negCache = new Map(); // key -> { until, message, res }: dang nhap that bai gan day, KHONG goi lai /token trong 60s (tranh spam OTP)
const pending2fa = new Map(); // flow -> { d, tax, user }: trang thai cho OTP rieng tung luong

function meinvoiceFlow(pathname) {
  return pathname.startsWith("/invoiceweb") ? "invoiceweb" : pathname.startsWith("/receipt123") ? "receipt123" : "invoice";
}
async function meinvoiceAuth(pathname) {
  const flow = meinvoiceFlow(pathname);
  const key = `MEINVOICE:${flow}`;
  const c = fresh(key);
  if (c) return c.headers;
  const neg = negCache.get(key);
  if (neg && neg.until > Date.now()) {
    const e = new Error(neg.message + ` (Đã thử gần đây; chờ ${Math.ceil((neg.until - Date.now()) / 1000)}s rồi thử lại để tránh gửi OTP liên tục.)`);
    e.misa = neg.res;
    throw e;
  }
  return once(key, () => meinvoiceLogin(flow, key));
}
async function meinvoiceLogin(flow, key) {
  const cid = env("MEINVOICE_CLIENT_ID");
  const H = { ClientID: cid, ClientSecret: env("MEINVOICE_CLIENT_SECRET") };
  const tax = env("MEINVOICE_TAXCODE"), user = env("MEINVOICE_USERNAME"), pwd = env("MEINVOICE_PASSWORD");
  const body = flow === "invoiceweb" ? { TaxCode: tax, UserName: user, Password: pwd } : { taxcode: tax, username: user, password: pwd };
  if (flow === "invoice" && env("MEINVOICE_DEVICE_ID")) body.DeviceID = env("MEINVOICE_DEVICE_ID");
  const res = await request("POST", `${PRODUCTS.MEINVOICE.base}/${flow}/token`, { headers: H, body });
  const { token, d } = pickToken(res, "access_token", "AccessToken", "Token", "token");
  if (!token) {
    if (d && typeof d === "object" && (d.UserID || d.UserId || d.userId)) pending2fa.set(flow, { d, tax, user });
    const message = `Không lấy được token meInvoice (${flow}). Nếu tài khoản bật xác thực 2 lớp, gọi công cụ meinvoice_verify_2fa với mã OTP.${misaMsg(res)}`;
    negCache.set(key, { until: Date.now() + NEG_TTL, message, res });
    fail(message);
  }
  negCache.delete(key);
  pending2fa.delete(flow);
  cache[key] = { headers: { ClientID: cid, Authorization: `Bearer ${token}` }, exp: Date.now() + (flow === "invoice" ? 13 * 24 * 60 : 11 * 60) * MIN };
  return cache[key].headers;
}

// flow: luong cho OTP (mac dinh "invoice", luong duy nhat co /token/2fa). Moi luong giu UserID rieng.
export async function meinvoiceVerify2fa({ code, user_id, device_id, remember = true, flow = "invoice" }) {
  const p = pending2fa.get(flow) || {};
  const body = {
    UserID: user_id || p.d?.UserID || p.d?.UserId || p.d?.userId,
    DeviceID: device_id || env("MEINVOICE_DEVICE_ID", "misa-mcp"),
    Remember: remember,
    Code: code,
    TaxCode: env("MEINVOICE_TAXCODE"),
    HasAuthenticator: true,
    UserName: env("MEINVOICE_USERNAME"),
  };
  const res = await request("POST", `${PRODUCTS.MEINVOICE.base}/invoice/token/2fa`, {
    headers: { ClientID: env("MEINVOICE_CLIENT_ID"), ClientSecret: env("MEINVOICE_CLIENT_SECRET") },
    body,
  });
  const { token } = pickToken(res, "access_token", "AccessToken", "Token", "token");
  if (token) {
    const key = `MEINVOICE:${flow}`;
    cache[key] = { headers: { ClientID: env("MEINVOICE_CLIENT_ID"), Authorization: `Bearer ${token}` }, exp: Date.now() + 13 * 24 * 60 * MIN };
    negCache.delete(key);
    pending2fa.delete(flow);
  }
  return res;
}

// Xu ly hoa don: validateuser -> securetoken -> jwttoken.
function botAuth() {
  const c = fresh("MEINVOICEBOT");
  if (c) return c.headers;
  return once("MEINVOICEBOT", botLogin);
}
async function botLogin() {
  const cid = env("XLHD_CLIENT_ID"), tax = env("XLHD_TAXCODE"), user = env("XLHD_USERNAME");
  const b = PRODUCTS.MEINVOICEBOT.base;
  const r1 = await request("POST", `${b}/meinvoicebot/v1/validateuser`, {
    headers: { ClientID: cid, CompanyTaxCode: tax, UserName: user },
    body: { PassWord: env("XLHD_PASSWORD") },
  });
  const secure = r1.data?.Success ? String(r1.data.Data || "").split(";").pop() : null;
  if (!secure) fail("Xử lý hóa đơn: sai tài khoản hoặc mật khẩu (validateuser).", r1);
  const r2 = await request("POST", `${b}/meinvoicebot/v1/auth/jwttoken`, {
    headers: { ClientID: cid, companytaxcode: tax, username: user, securetoken: secure },
  });
  const { token, d } = pickToken(r2, "AccessToken", "accessToken");
  if (!token) fail("Xử lý hóa đơn: không lấy được JWT.", r2);
  const exp = expiry(d?.ExpiredAt, 60 * MIN);
  cache.MEINVOICEBOT = { headers: { ClientId: cid, Authorization: `Bearer ${token}` }, exp };
  return cache.MEINVOICEBOT.headers;
}

// Tu dien SubscribersId, OrganizationId, CompanyTaxCode cho duong dan Xu ly hoa don.
// Tach rieng tung bien: subscriber (lay tu MST) va organization (can danh sach don vi) duoc phan giai va cache DOC LAP.
// Chi hoi don vi khi duong dan that su co cho {OrganizationId}; API chi can SubscribersId/CompanyTaxCode (vd liet ke
// don vi) chay duoc khi KHONG co XLHD_ORGANIZATION_ID, ke ca tai khoan nhieu don vi.
//   botPathVars()            : (tuong thich cu) can du ca subscriber + organization.
//   botPathVars("/.../{SubscribersId}/organizations") : chi phan giai cac bien con xuat hien trong duong dan do.
//   botPathVars({ organization: false }) : chi subscriber + tax.
// Nhieu don vi ma chua dat XLHD_ORGANIZATION_ID: bao loi kem danh sach (chi khi that su can), khong doan.
export function botPathVars(spec) {
  let needSub = true, needOrg = true;
  if (typeof spec === "string") {
    needSub = /\{subscribers?id\}/i.test(spec);
    needOrg = /\{organizations?id\}/i.test(spec);
  } else if (spec && typeof spec === "object") {
    needSub = spec.subscriber !== false;
    needOrg = spec.organization !== false;
  }
  return (async () => {
    const out = { subscriber: undefined, organization: undefined, tax: env("XLHD_TAXCODE") };
    if (needSub) out.subscriber = await botSubscriber();
    if (needOrg) out.organization = await botOrganization();
    return out;
  })();
}
// Xoa cache SubscribersId/OrganizationId (dung khi doi tai khoan/MST hoac trong test).
export function resetBotVars() {
  delete cache.BOT_SUB;
  delete cache.BOT_ORG;
}
const botSubscriber = () => (cache.BOT_SUB ? Promise.resolve(cache.BOT_SUB) : once("BOT_SUB", botSubscriberLoad));
const botOrganization = () => {
  const fixed = env("XLHD_ORGANIZATION_ID");
  if (fixed) return Promise.resolve(fixed);
  return cache.BOT_ORG ? Promise.resolve(cache.BOT_ORG) : once("BOT_ORG", botOrgLoad);
};
function flattenOrgs(list) {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === "object") {
      if (x.Id) out.push(x);
      walk(x.Childrens ?? x.Children ?? x.children); // MISA that tra "Childrens"
    }
  };
  walk(list);
  return out;
}
async function botSubscriberLoad() {
  const H = await botAuth();
  const b = PRODUCTS.MEINVOICEBOT.base, tax = env("XLHD_TAXCODE");
  const s = await request("GET", `${b}/meinvoicebot/v1/subscribers/code/${tax}`, { headers: H });
  const sub = unwrap(s.data?.Data)?.Id;
  if (!sub) fail("Xử lý hóa đơn: không tìm thấy SubscribersId theo mã số thuế đã cấu hình.", s);
  cache.BOT_SUB = sub;
  return sub;
}
async function botOrgLoad() {
  const sub = await botSubscriber();
  const H = await botAuth();
  const b = PRODUCTS.MEINVOICEBOT.base;
  const o = await request("GET", `${b}/meinvoicebot/v1/${sub}/organizations`, { headers: H });
  const orgs = flattenOrgs(unwrap(o.data?.Data));
  if (orgs.length === 0) fail("Xử lý hóa đơn: không lấy được danh sách đơn vị (organizations).", o);
  if (orgs.length > 1) {
    const choices = orgs.slice(0, 20).map((x) => `${x.Id} (${x.Name || x.OrganizationName || x.Code || "không tên"})`).join("; ");
    fail(`Xử lý hóa đơn: tài khoản có ${orgs.length} đơn vị, hãy đặt XLHD_ORGANIZATION_ID trong .env (hoặc truyền path_params) bằng một trong: ${choices}${orgs.length > 20 ? `; ... và ${orgs.length - 20} đơn vị nữa (xem đủ bằng MEINVOICEBOT:4)` : ""}`);
  }
  cache.BOT_ORG = orgs[0].Id;
  return cache.BOT_ORG;
}

// Tai lieu: `data` la token, vi du o header la "Bearer eyJ...". Neu data da kem san chu Bearer thi bo di de khong lap.
// Tai lieu khong ghi han token: doc trong chinh token (JWT), khong co thi 50 phut.
export function crmTokenOf(res) {
  const o = res?.data, data = typeof o?.data === "string" ? { ...o, data: o.data.replace(/^\s*Bearer\s+/i, "") } : o;
  const { token } = pickToken({ ...res, data }, "token", "access_token");
  let exp = NaN;
  try { exp = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp * 1000; } catch { /* khong phai JWT */ }
  return { token, exp: expiry(exp, 50 * MIN) };
}
function crmAuth() {
  const c = fresh("AMISCRM");
  if (c) return c.headers;
  return once("AMISCRM", crmLogin);
}
async function crmLogin() {
  const key = env("CRM_API_KEY");
  const res = await request("POST", `${PRODUCTS.AMISCRM.base}/amiscrm/v1/Account`, {
    headers: { "api-key": key },
    body: { client_id: env("CRM_APP_ID"), client_secret: env("CRM_CONNECT_CODE") },
  });
  const { token, exp } = crmTokenOf(res);
  if (!token) fail("AMIS CRM: không lấy được token, kiểm tra AppID và mã kết nối thiết lập trong CRM.", res);
  const scheme = env("CRM_AUTH_SCHEME", "Bearer");
  // Muc Authentication cua tai lieu: AppID dung cho header Clientid tren moi API nghiep vu.
  cache.AMISCRM = { headers: { "api-key": key, Clientid: env("CRM_APP_ID"), Authorization: scheme ? `${scheme} ${token}` : token }, exp };
  return cache.AMISCRM.headers;
}

// ---- eSign, WeSign: phien RIENG cua tung nguoi (sessions.js), khong nam trong `cache` dung chung ----
const esignKeys = () => ({ ClientID: env("ESIGN_CLIENT_ID"), ClientSecret: env("ESIGN_CLIENT_SECRET") });
const esignPost = (path, body) => request("POST", `${PRODUCTS.ESIGN.base}/esign/v1/auth/${path}`, { headers: esignKeys(), body });
// eSign: dang nhap -> OTP (neu MISA bao ma 122) -> token. May ca nhan lay tai khoan tu cau hinh; may chu nhan tu trang nhap cua tung nguoi.
export async function esignLogin({ userName = env("ESIGN_USERNAME"), password = env("ESIGN_PASSWORD") } = {}) {
  const res = await esignPost("login-api", { userName, password });
  saveEsign(res, userName);
  return res;
}
export async function esignVerifyOtp({ code, otp_type = 0, remember = true, userName = env("ESIGN_USERNAME") }) {
  const res = await esignPost("two-factor-auth", { userName, code, otpType: otp_type, remember });
  saveEsign(res, userName);
  return res;
}
export const esignResendOtp = ({ userName = env("ESIGN_USERNAME") } = {}) => esignPost("resend-otp-auth", { userName });

const esignCode = (res) => Number(res?.data?.status?.errorCode ?? res?.data?.errorCode ?? res?.data?.ErrorCode ?? 0) || 0;
// Ma 122 = can xac thuc 2 lop (muc Authentication cua tai lieu eSign).
export const esignNeedsOtp = (res) => esignCode(res) === 122;
export const esignOk = (res) => {
  const d = res?.data;
  return res?.status === 200 && !isFailFlag(d?.Success) && !isFailFlag(d?.success) && d?.status?.error !== true && String(d?.status?.type || "").toLowerCase() !== "fail" && !esignCode(res);
};
function saveEsign(res, userName, renew) {
  const d = unwrap(res?.data?.data ?? res?.data?.Data ?? res?.data);
  const good = (t) => typeof t === "string" && TOKEN_RE.test(t);
  // Moi API ky deu can remoteSigningAccessToken; chi co accessToken cua MISA ID thi chua dung duoc.
  if (!esignOk(res) || !good(d?.remoteSigningAccessToken)) return false;
  const h = { ...esignKeys(), AuthorizationRM: `Bearer ${d.remoteSigningAccessToken}` };
  if (good(d.accessToken)) h.Authorization = `Bearer ${d.accessToken}`;
  registerHeaderSecrets(h);
  registerSecret(d.refreshToken);
  const u = d.user;
  saveSession("ESIGN", {
    headers: h, exp: expiryFromSeconds(d.expiresIn, 24 * 60 * MIN), refresh: good(d.refreshToken) ? d.refreshToken : renew?.refresh,
    user: renew ? undefined : { id: u?.id, tai_khoan: u?.username || u?.email || userName, ten: [u?.firstName, u?.lastName].filter(Boolean).join(" ") || undefined },
  }, { renew });
  return true;
}

// WeSign: nguoi dung dang nhap tren trinh duyet de lay SID (song 1 phut), roi doi SID lay token.
export function wesignLoginUrl(redirectUri) {
  return `https://amisapp.misa.vn/login?clientID=${encodeURIComponent(env("WESIGN_CLIENT_ID"))}&redirectUri=${encodeURIComponent(redirectUri)}`;
}
export async function wesignExchangeSid(sid) {
  const res = await request("POST", `${PRODUCTS.WESIGN.base}/wesign/v1/auth/credentials`, {
    headers: { ClientID: env("WESIGN_CLIENT_ID"), ClientSecret: env("WESIGN_CLIENT_SECRET"), "x-amis-sid": sid },
  });
  saveWesign(res);
  return res;
}
function saveWesign(res, renew) {
  const { token, d } = pickToken(res, "accessToken");
  if (!token) return false;
  const headers = { ClientID: env("WESIGN_CLIENT_ID"), Authorization: `Bearer ${token}` };
  registerHeaderSecrets(headers);
  const refresh = typeof d?.refreshToken === "string" && d.refreshToken.length >= 8 ? d.refreshToken : renew?.refresh;
  registerSecret(refresh);
  saveSession("WESIGN", { headers, refresh, exp: expiry(d?.acccessExpAt ?? d?.accessExpAt, 60 * MIN) }, { renew });
  return true;
}

// Lam moi bang refresh token cua CHINH nguoi do. Hong thi bo phien: nguoi dung dang nhap lai.
function renewSession(code, old) {
  return once(`${code}|${owner().key}`, async () => {
    const res = code === "ESIGN" ? await esignPost("refreshtoken", { refreshToken: old.refresh })
      : await request("POST", `${PRODUCTS.WESIGN.base}/wesign/v1/auth/refresh-token`, { headers: { ClientID: env("WESIGN_CLIENT_ID"), "x-refresh-token": old.refresh }, reauth: false });
    if (code === "ESIGN" ? saveEsign(res, undefined, old) : saveWesign(res, old)) return getSession(code)?.headers || null;
    if (res.status && getSession(code) === old) dropSession(code); // loi mang thi giu lai de thu sau
    return null;
  });
}
async function personalHeaders(code) {
  const s = getSession(code), now = Date.now();
  if (s && s.exp > now + MARGIN) return s.headers;
  if (s?.refresh && s.cap > now + MARGIN) { const h = await renewSession(code, s); if (h) return h; }
  return null;
}

// Duong dan xac thuc: DANH SACH CHINH XAC cac API cap token (lay tu catalog.json), khong gan token vao chinh chung.
// Luu y: /invoice/publishing/token (MEINVOICE:8, :10) la API nghiep vu CAN Bearer, khong nam trong danh sach.
export const AUTH_PATHS = [
  "/amiskt/v1/token",
  "/asp/v1/token",
  "/invoice/token",
  "/invoice/token/2fa",
  "/invoice/token/refresh",
  "/invoiceweb/token",
  "/receipt123/token",
  "/meinvoicebot/v1/validateuser",
  "/meinvoicebot/v1/auth/jwttoken",
  "/amiscrm/v1/account",
  "/esign/v1/auth/login-api",
  "/esign/v1/auth/refreshtoken",
  "/esign/v1/auth/two-factor-auth",
  "/esign/v1/auth/resend-otp-auth",
  "/wesign/v1/auth/credentials",
  "/wesign/v1/auth/refresh-token",
];
// pathname co the kem tien to goc (/apis, /itg/meinvoice) hoac query: so khop theo duoi, khong phan biet hoa thuong.
export function isAuthPath(pathname) {
  const p = String(pathname || "").split("?")[0].toLowerCase().replace(/\/+$/, "");
  return AUTH_PATHS.some((a) => p === a || p.endsWith(a));
}

export async function authHeaders(code, pathname) {
  if (isAuthPath(pathname)) return {};
  const cfg = PRODUCTS[code] ? configured(code) : { ok: true };
  if (!cfg.ok) fail(`Chưa cấu hình ${PRODUCTS[code].name}: thiếu ${cfg.missing.join(", ")}. Bổ sung vào file .env hoặc biến môi trường của MCP rồi khởi động lại.`);
  switch (code) {
    case "AMISKT":
      return accessCodeAuth("AMISKT", "/amiskt/v1", "AMISKT_CLIENT_ID", "AMISKT_ACCESS_CODE", "AMISKT_ORG_CODE");
    case "ASP":
      return accessCodeAuth("ASP", "/asp/v1", "ASP_CLIENT_ID", "ASP_ACCESS_CODE", "ASP_ORG_CODE");
    case "MEINVOICE":
      return meinvoiceAuth(pathname);
    case "MEINVOICEBOT":
      return botAuth();
    case "AMISCRM":
      return crmAuth();
    case "ESIGN": {
      const h = await personalHeaders("ESIGN");
      if (!h) fail(owner().personal ? "eSign chưa đăng nhập: gọi esign_login, rồi esign_verify_otp nếu MISA gửi mã OTP." : "Anh/chị chưa đăng nhập eSign: gọi esign_login để nhận đường dẫn trang đăng nhập.");
      return h;
    }
    case "WESIGN": {
      const h = await personalHeaders("WESIGN");
      if (!h) fail(owner().personal ? "WeSign chưa đăng nhập: gọi wesign_login_url, đăng nhập trên trình duyệt, rồi gọi wesign_set_sid trong vòng 1 phút." : "Anh/chị chưa đăng nhập WeSign: gọi wesign_login_url để nhận đường dẫn trang đăng nhập.");
      return h;
    }
    default:
      return {};
  }
}

export function sessionState() {
  const now = Date.now();
  return Object.fromEntries(
    [...Object.entries(cache), ...["ESIGN", "WESIGN"].map((k) => [k, getSession(k)])] // eSign, WeSign: chi phien cua chinh nguoi dang hoi
      .filter(([k, v]) => v && v.exp && v.headers)
      .map(([k, v]) => [k, `có token, còn ${Math.max(0, Math.round((v.exp - now) / MIN))} phút`]),
  );
}

// ---- Tu lam moi token khi MISA bao het han (http.js goi khi gap 401 / "InvalidToken") ----
function keyFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const p = u.pathname;
  if (/\/itg\/meinvoice\/invoiceweb/i.test(p)) return { code: "MEINVOICE", key: "MEINVOICE:invoiceweb" };
  if (/\/itg\/meinvoice\/receipt123/i.test(p)) return { code: "MEINVOICE", key: "MEINVOICE:receipt123" };
  if (/\/itg\/meinvoice\//i.test(p)) return { code: "MEINVOICE", key: "MEINVOICE:invoice" };
  if (/\/amiskt\//i.test(p)) return { code: "AMISKT", key: "AMISKT" };
  if (/\/asp\//i.test(p)) return { code: "ASP", key: "ASP" };
  if (/\/meinvoicebot\//i.test(p)) return { code: "MEINVOICEBOT", key: "MEINVOICEBOT" };
  if (/\/amiscrm\//i.test(p)) return { code: "AMISCRM", key: "AMISCRM" };
  if (/\/esign\//i.test(p)) return { code: "ESIGN", key: "ESIGN" };
  if (/\/wesign\//i.test(p)) return { code: "WESIGN", key: "WESIGN" };
  return null;
}

setReauthHandler(async (url, oldHeaders) => {
  const k = keyFromUrl(url);
  if (!k) return null;
  const path = new URL(url).pathname;
  if (isAuthPath(path)) return null; // chinh API lay token thi khong lam moi
  if (k.code === "ESIGN" || k.code === "WESIGN") {
    const s = getSession(k.code), sent = normHeaders(oldHeaders);
    if (!s) return null;
    const used = normHeaders(s.headers);
    if (!["authorizationrm", "authorization"].some((x) => used[x] && used[x] === sent[x])) return { ...sent, ...used }; // lenh khac vua lam moi xong
    if (Date.now() - s.at < 15000) return null;
    if (!s.refresh) { dropSession(k.code); return null; } // can nguoi dung dang nhap lai (OTP / trinh duyet)
    const h = await renewSession(k.code, s);
    return h && { ...sent, ...normHeaders(h) };
  }
  const cur = cache[k.key];
  if (cur && cur.at && Date.now() - cur.at < 15000) return null; // token vua cap, loi khong phai do het han
  delete cache[k.key];
  const fresh2 = await authHeaders(k.code, path.replace(/^.*?\/(itg\/meinvoice)/, "") || path);
  if (!fresh2 || !Object.keys(fresh2).length) return null;
  return { ...normHeaders(oldHeaders), ...normHeaders(fresh2) };
});
