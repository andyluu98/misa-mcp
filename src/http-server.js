#!/usr/bin/env node
// Che do MAY CHU: mot ban misa-mcp tren VPS cho ca cong ty, moi nhan vien mot ma ca nhan va mot vai tro.
// Chi nghe tren 127.0.0.1; HTTPS do may chu web dung truoc (Caddy) dam nhiem.
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { env, allowWrite } from "./config.js";
import { createServer, surviveErrors, siteName } from "./index.js";
import { UserStore, Principal, dataDir } from "./users.js";
import { AuditLog } from "./audit.js";
import { OAuthProvider, redirectAllowed } from "./oauth.js";
import { mountSigning } from "./sign-pages.js";
import { prune as pruneSigning } from "./sessions.js";
import { FileStore } from "./invoice-files.js";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function serverConfig() {
  const raw = env("MISA_PUBLIC_URL");
  if (!raw) throw new Error("Thiếu MISA_PUBLIC_URL (địa chỉ công khai của máy chủ, ví dụ https://misa.congty.vn).");
  const u = new URL(raw);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL.has(u.hostname))) throw new Error("MISA_PUBLIC_URL phải dùng https.");
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/") throw new Error("MISA_PUBLIC_URL chỉ gồm giao thức và tên miền, ví dụ https://misa.congty.vn.");
  const host = env("MISA_HOST", "127.0.0.1");
  if (!["127.0.0.1", "::1", "localhost"].includes(host)) throw new Error("MISA_HOST chỉ được là 127.0.0.1: máy chủ web (Caddy) đứng trước lo HTTPS, không mở thẳng cổng này ra Internet.");
  const port = Number(env("MISA_PORT", "8790"));
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("MISA_PORT không hợp lệ.");
  const extraRedirects = env("MISA_OAUTH_REDIRECTS", "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const r of extraRedirects) if (!/^https:\/\//.test(r) || !URL.canParse(r) || !redirectAllowed(r, [r])) throw new Error(`MISA_OAUTH_REDIRECTS có địa chỉ không hợp lệ: ${r}`);
  const perMinute = Number(env("MISA_CALLS_PER_MINUTE", "120"));
  if (!(perMinute >= 1)) throw new Error("MISA_CALLS_PER_MINUTE không hợp lệ.");
  return { publicUrl: u, host, port, extraRedirects, perMinute };
}

// Dem theo cua so thoi gian, gioi han so khoa de khong bi lam day bo nho.
export class Counter {
  constructor(max, windowMs, cap = 20000) { Object.assign(this, { max, windowMs, cap, m: new Map() }); }
  live(k) { const r = this.m.get(k); if (r && r.end > Date.now()) return r; this.m.delete(k); return null; }
  over(k) { return (this.live(k)?.n || 0) >= this.max; }
  hit(k) {
    let r = this.live(k);
    if (!r) {
      if (this.m.size >= this.cap) { for (const [x, v] of this.m) if (v.end <= Date.now()) this.m.delete(x); if (this.m.size >= this.cap) this.m.delete(this.m.keys().next().value); }
      this.m.set(k, (r = { n: 0, end: Date.now() + this.windowMs }));
    }
    return ++r.n > this.max;
  }
  wait(k) { return Math.max(1, Math.ceil(((this.live(k)?.end || 0) - Date.now()) / 1000)); }
}

const CSS = "body{font-family:system-ui,'Segoe UI',sans-serif;background:#eef2f6;color:#14243d;margin:0;display:grid;place-items:center;min-height:100vh}main{background:#fff;max-width:420px;margin:16px;padding:28px 28px 24px;border-radius:12px;box-shadow:0 2px 14px #14243d22;overflow-wrap:anywhere}h1{font-size:21px;line-height:1.35;margin:0 0 12px}p{line-height:1.55;margin:0 0 14px}label{display:block;font-weight:600;margin-bottom:6px}input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #7b8798;border-radius:8px}input[type=radio]{width:auto}button{margin-top:14px;width:100%;padding:12px;font-size:16px;font-weight:600;color:#fff;background:#0a6470;border:0;border-radius:8px;cursor:pointer}button:focus-visible,input:focus-visible{outline:3px solid #f0a92e;outline-offset:2px}.loi{background:#fdecea;color:#8c1d18;padding:10px 12px;border-radius:8px}.nho{font-size:14px;color:#47556b;margin:16px 0 0}";
function page(res, status, title, inner, head = "", script = "") {
  const nonce = crypto.randomBytes(16).toString("base64");
  res.status(status).set({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}';${script ? ` script-src 'nonce-${nonce}'; connect-src 'self';` : ""} form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  }).send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${head}<title>${esc(title)}</title><style nonce="${nonce}">${CSS}</style></head><body><main><h1>${esc(title)}</h1>${inner}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`);
}
function loginPage(res, { id, client, redirectUri, error, status = 200 }, site) {
  const to = new URL(redirectUri);
  page(res, status, "Kết nối với dữ liệu MISA", `
<p>Công ty: <b>${esc(siteName(site))}</b></p>
<p>Ứng dụng <b>${esc(client.client_name)}</b> muốn làm việc với dữ liệu MISA của công ty này theo quyền của anh/chị. Sau khi đồng ý, trình duyệt chuyển về <b>${LOCAL.has(to.hostname) ? "ứng dụng trên máy tính này" : esc(to.host)}</b>.</p>
${error ? `<p class="loi" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="/dang-nhap"><input type="hidden" name="phien" value="${esc(id)}">
<label for="ma">Mã cá nhân do quản trị công ty cấp</label>
<input id="ma" name="ma" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200" required autofocus>
<button type="submit">Đồng ý kết nối</button></form>
<p class="nho">Chỉ nhập mã nếu chính anh/chị vừa bấm kết nối trong Claude. Nếu trang này mở ra từ một đường link người khác gửi, hãy đóng lại và báo quản trị.</p>`);
}

export function buildApp(cfg = serverConfig(), { dir = dataDir() } = {}) {
  const store = new UserStore(dir);
  store.data(); store.roles(); // tep hong thi bao ngay luc khoi dong
  const audit = new AuditLog(dir);
  const mcpUrl = new URL("/mcp", cfg.publicUrl);
  const site = { ten_mien: cfg.publicUrl.host, ten: env("MISA_TEN_CONG_TY", "").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ").trim().slice(0, 100) };
  const showLogin = (res, view) => loginPage(res, view, site);
  const provider = new OAuthProvider({ store, resource: mcpUrl, extraRedirects: cfg.extraRedirects, showLogin });
  const files = new FileStore(cfg.publicUrl); // tep hoa don tai ve: chi nam trong bo nho
  const sessions = new Map(); // id phien MCP -> { user, transport, server, last, busy }
  // Nhap sai: 10 lan / 15 phut / IP. Chi chan nguoi nhap SAI; dong nghiep cung mang van phong nhap dung ma van vao duoc.
  const loginFails = new Counter(10, 15 * 60e3);
  const perUser = new Counter(cfg.perMinute, 60e3);

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback"); // chi tin X-Forwarded-For do Caddy tren cung may gui
  app.set("query parser", "simple");
  app.use((req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
    if (cfg.publicUrl.protocol === "https:") res.set("Strict-Transport-Security", "max-age=31536000");
    if (req.path === "/healthz") return next();
    // Chong DNS rebinding: chi phuc vu dung ten mien da khai bao.
    if (String(req.headers.host || "").toLowerCase() !== app.locals.expectedHost) return res.status(421).json({ error: "wrong_host" });
    next();
  });
  app.locals.expectedHost = cfg.publicUrl.host;
  // Cho dich vu giam sat ben ngoai: 503 khi kho nhan vien hoac tep vai tro hong (luc do khong ai dung duoc du tien trinh van chay).
  app.get("/healthz", (_req, res) => {
    try { store.data(); store.roles(); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
  });

  const limits = (max, minutes) => ({ rateLimit: { max, windowMs: minutes * 60e3, validate: false } });
  app.use(mcpAuthRouter({
    provider, issuerUrl: cfg.publicUrl, baseUrl: cfg.publicUrl, resourceServerUrl: mcpUrl, resourceName: "MISA MCP",
    // Claude goi /token va /register tu may chu chung cua Anthropic: nhieu nguoi chung mot IP nen de rong hon mac dinh.
    authorizationOptions: limits(100, 15), tokenOptions: limits(600, 15), revocationOptions: limits(100, 15),
    clientRegistrationOptions: { ...limits(60, 60), clientSecretExpirySeconds: 0 },
  }));

  app.post("/dang-nhap", express.urlencoded({ extended: false, limit: "4kb", inflate: false }), (req, res) => {
    const p = provider.getPending(req.body?.phien);
    if (!p) return page(res, 400, "Phiên đăng nhập đã hết hạn", "<p>Quay lại Claude và bấm kết nối lại từ đầu.</p>");
    const view = { id: req.body.phien, client: p.client, redirectUri: p.params.redirectUri };
    const user = store.verifyCode(req.body.ma);
    if (!user) {
      if (loginFails.hit(req.ip)) {
        res.set("Retry-After", String(loginFails.wait(req.ip)));
        return showLogin(res, { ...view, status: 429, error: "Nhập sai quá nhiều lần. Vui lòng kiểm tra lại mã với quản trị công ty." });
      }
      audit.tryWrite({ su_kien: "dang_nhap_sai", ip: req.ip });
      return showLogin(res, { ...view, status: 401, error: "Mã không đúng, đã hết hạn hoặc đã bị khóa." });
    }
    const to = provider.finishLogin(req.body.phien, user);
    audit.tryWrite({ su_kien: "dang_nhap", nguoi: user.id, ip: req.ip, ung_dung: p.client.client_name });
    // Quay lai Claude bang trang trung gian thay vi chuyen huong ngay sau form: chinh sach form-action cua trinh duyet
    // ap ca len cac buoc chuyen huong sau do cua Claude va co the chan mat buoc cuoi.
    page(res, 200, "Đã kết nối", `<p>Đang quay lại Claude. Nếu trang không tự chuyển, <a href="${esc(to)}">bấm vào đây</a>.</p>`, `<meta http-equiv="refresh" content="0;url=${esc(to)}">`);
  });

  mountSigning(app, { store, audit, page, esc, publicUrl: cfg.publicUrl, fails: loginFails });

  // ---- /mcp ----
  const origins = new Set([cfg.publicUrl.origin, "https://claude.ai", "https://claude.com"]);
  const metaUrl = getOAuthProtectedResourceMetadataUrl(mcpUrl);
  const auth = async (req, res, next) => {
    if (req.headers.origin && !origins.has(req.headers.origin)) return res.status(403).json({ error: "origin_not_allowed" });
    const m = /^Bearer ([^\s]{1,300})$/i.exec(req.headers.authorization || "");
    try {
      if (!m) throw Object.assign(new Error("missing"), { errorCode: "invalid_token" });
      req.auth = await provider.verifyAccessToken(m[1]);
    } catch (e) {
      if (!e.errorCode) throw e; // loi he thong (vd tep nhan vien hong): 500, khong coi la sai token
      // Luon la 401 (khong 429): Claude dua vao 401 de tu lam moi token, va nhieu nguoi dung chung IP cua Anthropic.
      return res.status(401).set("WWW-Authenticate", `Bearer ${m ? 'error="invalid_token", ' : ""}resource_metadata="${metaUrl}"`).json({ error: "invalid_token" });
    }
    const id = req.auth.extra.user;
    if (perUser.hit(id)) return res.status(429).set("Retry-After", String(perUser.wait(id))).json({ error: "too_many_requests" });
    next();
  };
  const rpcError = (res, status, message) => res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
  const close = (sid) => { const s = sessions.get(sid); if (s) { sessions.delete(sid); s.server.close().catch(() => {}); } };

  async function openSession(user) {
    const mine = [...sessions].filter(([, s]) => s.user === user).sort((a, b) => a[1].last - b[1].last);
    if (mine.length >= 10) close(mine[0][0]);
    if (sessions.size >= 500) return null;
    const server = createServer({ principal: new Principal(store, user), log: (r) => audit.write(r), site, files: files.for(user) });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (sid) => { sessions.set(sid, { user, transport, server, last: Date.now(), busy: 0 }); },
    });
    transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
    await server.connect(transport);
    return transport;
  }

  app.all("/mcp", auth, express.json({ limit: "1mb", inflate: false }), async (req, res) => {
    if (!["GET", "POST", "DELETE"].includes(req.method)) return res.status(405).set("Allow", "GET, POST, DELETE").end();
    // Moi yeu cau mot lenh: gop nhieu lenh (batch) se vuot gioi han so lenh moi phut.
    if (Array.isArray(req.body)) return rpcError(res, 400, "Batch requests are not supported");
    const user = req.auth.extra.user;
    const sid = req.headers["mcp-session-id"];
    if (sid) {
      const s = sessions.get(sid);
      // Phien cua nguoi khac bao "khong ton tai" y het phien khong co that.
      if (!s || s.user !== user) return rpcError(res, 404, "Session not found");
      s.last = Date.now(); s.busy++;
      res.on("close", () => { s.busy--; s.last = Date.now(); });
      return s.transport.handleRequest(req, res, req.body);
    }
    if (req.method !== "POST" || !isInitializeRequest(req.body)) return rpcError(res, 400, "Session required");
    const t = await openSession(user);
    if (!t) return rpcError(res, 503, "Server busy");
    await t.handleRequest(req, res, req.body);
  });

  app.get("/tep/:ma", files.handler((id) => !store.why(store.get(id)), (r) => audit.tryWrite(r)));

  app.use((_req, res) => res.status(404).json({ error: "not_found" }));
  app.use((err, _req, res, _next) => {
    const status = err?.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) process.stderr.write(`[misa-mcp] ${err?.stack || err}\n`);
    if (res.headersSent) return res.destroy();
    res.status(status).json({ error: status === 500 ? "internal_error" : "bad_request" });
  });

  // Don phien: het viec 60 phut, hoac nguoi dung vua bi khoa.
  const sweep = () => {
    pruneSigning(); // phien eSign, WeSign cua nguoi vua bi khoa hoac vua doi ma
    files.sweep();
    for (const [sid, s] of sessions) {
      let off = true;
      try { off = !!store.why(store.get(s.user)); } catch { /* tep hong: dong phien */ }
      if (off || (s.busy === 0 && Date.now() - s.last > 60 * 60e3)) close(sid);
    }
  };
  const timer = setInterval(sweep, 15e3);
  timer.unref();
  return { app, store, audit, provider, sessions, files, sweep, stop: () => { clearInterval(timer); for (const sid of [...sessions.keys()]) close(sid); } };
}

export async function startServer(cfg = serverConfig(), opts) {
  const ctx = buildApp(cfg, opts);
  const http = await new Promise((ok, bad) => { const s = ctx.app.listen(cfg.port, cfg.host, () => ok(s)); s.once("error", bad); });
  surviveErrors();
  http.headersTimeout = 15e3;
  http.requestTimeout = 60e3;
  http.maxConnections = 1000;
  return { ...ctx, http, port: http.address().port, close: () => { ctx.stop(); http.closeAllConnections(); return new Promise((r) => http.close(r)); } };
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    if (process.getuid?.() === 0) throw new Error("Không chạy bằng tài khoản root. Dùng tài khoản riêng (script cài đặt đã tạo sẵn).");
    process.umask(0o077);
    const s = await startServer();
    process.stderr.write(`[misa-mcp] Máy chủ chạy tại ${env("MISA_HOST", "127.0.0.1")}:${s.port}, địa chỉ công khai ${env("MISA_PUBLIC_URL")}/mcp, chế độ ghi ${allowWrite() ? "BẬT" : "TẮT"}, ${s.store.data().nhan_vien.length} nhân viên.\n`);
    for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { s.close().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
  } catch (e) {
    process.stderr.write(`LỖI: ${e.message}\n`);
    process.exit(1);
  }
}
