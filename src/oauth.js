// Dang nhap OAuth 2.1 (PKCE S256, dang ky client dong) cho connector tu xa cua Claude.
// Nhan vien nhap MA CA NHAN tren trang dang nhap cua chinh may chu cong ty; Claude chi nhan token co han, khong thay ma.
// Token luu dang ban bam; doi ma, khoa nguoi => moi token cu mat hieu luc ngay (so phien_ban).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { InvalidGrantError, InvalidTokenError, InvalidClientMetadataError, InvalidTargetError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { sha256, writePrivate, CODE_RE } from "./users.js";

const ACCESS_MS = 60 * 60 * 1000;
const REFRESH_MS = 30 * 24 * 3600 * 1000;
const CODE_MS = 2 * 60 * 1000;
const LOGIN_MS = 10 * 60 * 1000;
const REUSE_GRACE_MS = 60 * 1000; // Claude gui lai yeu cau lam moi khi mat mang: chap nhan trong 60 giay
const MAX_CLIENTS = 500; // ung dung dang ky ma CHUA ai dang nhap; ung dung da co nguoi dang nhap khong tinh va khong bi day ra
const MAX_PENDING = 20000;
const MAX_PENDING_CLIENT = 500;
const MAX_REUSE = 5;
const MAX_TOKENS_USER = 40;
const random = () => crypto.randomBytes(32).toString("base64url");

const CLAUDE_REDIRECTS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];
// Chi tra ma dang nhap ve Claude, ve chinh may cua nguoi dung (Claude Code), hoac dia chi quan tri khai bao them.
export function redirectAllowed(uri, extra = []) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  if (CLAUDE_REDIRECTS.includes(uri) || extra.includes(uri)) return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

export class OAuthProvider {
  constructor({ store, resource, extraRedirects = [], showLogin }) {
    this.store = store;
    this.resource = new URL(resource).href;
    this.extraRedirects = extraRedirects;
    this.showLogin = showLogin;
    this.file = path.join(store.dir, "phien-dang-nhap.json");
    this.pending = new Map(); // phien dang nhap dang mo: id -> { client, params, exp }
    this.codes = new Map(); // ma uy quyen dung 1 lan (ban bam) -> { ... }
    this.db = { clients: {}, tokens: {} };
    if (fs.existsSync(this.file)) {
      try {
        const v = JSON.parse(fs.readFileSync(this.file, "utf8"));
        if (v?.clients && v?.tokens) this.db = v;
      } catch { process.stderr.write("[misa-mcp] Tệp phiên đăng nhập hỏng: bỏ qua, mọi người cần đăng nhập lại.\n"); }
    }
    this.clientsStore = {
      getClient: (id) => (Object.prototype.hasOwnProperty.call(this.db.clients, id) ? this.db.clients[id] : undefined),
      registerClient: (c) => this.register(c),
    };
  }

  save() { writePrivate(this.file, JSON.stringify(this.db)); }
  prune() {
    const now = Date.now();
    for (const m of [this.pending, this.codes]) for (const [k, v] of m) if (v.exp <= now) m.delete(k);
    for (const [k, t] of Object.entries(this.db.tokens)) if (t.exp <= now) delete this.db.tokens[k];
  }

  register(c) {
    const uris = (c.redirect_uris || []).map(String);
    if (!uris.length || uris.length > 10 || !uris.every((u) => u.length <= 500 && redirectAllowed(u, this.extraRedirects))) {
      throw new InvalidClientMetadataError("redirect_uri is not allowed by this server");
    }
    this.prune();
    const idle = Object.values(this.db.clients).filter((x) => !x.da_dung).sort((a, b) => a.client_id_issued_at - b.client_id_issued_at);
    for (const x of idle.slice(0, Math.max(0, idle.length - MAX_CLIENTS + 1))) delete this.db.clients[x.client_id];
    // Chi giu truong can dung; khong luu nguyen van du lieu la gui len.
    const client = {
      client_id: c.client_id, client_id_issued_at: c.client_id_issued_at, client_secret: c.client_secret, client_secret_expires_at: c.client_secret_expires_at,
      client_name: String(c.client_name || "Ứng dụng MCP").slice(0, 80), redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: c.token_endpoint_auth_method === "none" ? "none" : "client_secret_post",
    };
    this.db.clients[client.client_id] = client;
    this.save();
    return client;
  }

  checkResource(r) {
    if (!r) return;
    const strip = (x) => String(x).replace(/\/+$/, "");
    if (strip(r.href ?? r) !== strip(this.resource)) throw new InvalidTargetError("Unknown resource");
  }

  // Buoc 1: Claude mo trang dang nhap.
  async authorize(client, params, res) {
    this.checkResource(params.resource);
    this.prune();
    const same = [...this.pending].filter(([, p]) => p.client.client_id === client.client_id);
    if (same.length >= MAX_PENDING_CLIENT) this.pending.delete(same[0][0]);
    if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value);
    const id = random();
    this.pending.set(id, { client, params, exp: Date.now() + LOGIN_MS });
    this.showLogin(res, { id, client, redirectUri: params.redirectUri });
  }
  getPending(id) {
    const p = typeof id === "string" ? this.pending.get(id) : null;
    return p && p.exp > Date.now() ? p : null;
  }
  // Buoc 2: nhap dung ma ca nhan => phat ma uy quyen, tra ve dia chi quay lai Claude.
  finishLogin(id, user) {
    const p = this.getPending(id);
    if (!p) return null;
    this.pending.delete(id);
    const c = this.db.clients[p.client.client_id];
    if (c) c.da_dung = true; // da co nhan vien dang nhap: khong bi dang ky rac day ra
    const code = random();
    this.codes.set(sha256(code), { client: p.client.client_id, params: p.params, user: user.id, ver: user.phien_ban, exp: Date.now() + CODE_MS });
    const u = new URL(p.params.redirectUri);
    u.searchParams.set("code", code);
    if (p.params.state !== undefined) u.searchParams.set("state", p.params.state);
    return u.href;
  }

  async challengeForAuthorizationCode(client, code) {
    const c = this.codes.get(sha256(code));
    if (!c || c.client !== client.client_id || c.exp <= Date.now()) throw new InvalidGrantError("Invalid authorization code");
    return c.params.codeChallenge;
  }
  async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
    const k = sha256(code);
    const c = this.codes.get(k);
    if (!c || c.client !== client.client_id || c.exp <= Date.now()) throw new InvalidGrantError("Invalid authorization code");
    this.codes.delete(k); // dung mot lan
    if (redirectUri !== undefined && redirectUri !== c.params.redirectUri) throw new InvalidGrantError("redirect_uri mismatch");
    this.checkResource(resource);
    this.liveUser(c.user, c.ver, InvalidGrantError);
    return this.issue(client.client_id, c.user, c.ver, random());
  }

  // Nguoi dung con hoat dong va token thuoc dung phien ban ma hien tai.
  liveUser(id, ver, Err) {
    const u = this.store.get(id);
    if (this.store.why(u) || u.phien_ban !== ver) throw new Err("Access has been revoked or expired");
    return u;
  }
  issue(client, user, ver, family) {
    this.prune();
    const now = Date.now();
    const end = Date.parse(this.store.get(user).het_han);
    const access = random(), refresh = random();
    // Qua gioi han: bo token lam moi DA DUNG truoc, roi token truy cap da co ban moi hon cua cung thiet bi, cuoi cung moi toi thiet bi cu nhat.
    const mine = Object.entries(this.db.tokens).filter(([, t]) => t.user === user);
    const newest = new Map();
    for (const [, t] of mine) if (t.kind === "a") newest.set(t.family, Math.max(newest.get(t.family) || 0, t.exp));
    const rank = (t) => (t.used ? 0 : t.kind === "a" && (t.family === family || t.exp < newest.get(t.family)) ? 1 : t.family === family ? 3 : 2);
    const order = mine.sort(([, a], [, b]) => rank(a) - rank(b) || a.at - b.at);
    for (const [k] of order.slice(0, Math.max(0, mine.length - MAX_TOKENS_USER + 2))) delete this.db.tokens[k];
    const exp = Math.min(now + ACCESS_MS, end);
    this.db.tokens[sha256(access)] = { kind: "a", client, user, ver, family, exp, at: now };
    this.db.tokens[sha256(refresh)] = { kind: "r", client, user, ver, family, exp: Math.min(now + REFRESH_MS, end), at: now };
    this.save();
    return { access_token: access, token_type: "bearer", expires_in: Math.max(1, Math.floor((exp - now) / 1000)), refresh_token: refresh };
  }
  revokeFamily(f) { for (const [k, t] of Object.entries(this.db.tokens)) if (t.family === f) delete this.db.tokens[k]; }

  async exchangeRefreshToken(client, token, _scopes, resource) {
    const t = this.db.tokens[sha256(token)];
    if (!t || t.kind !== "r" || t.client !== client.client_id || t.exp <= Date.now()) throw new InvalidGrantError("Invalid refresh token");
    if (t.used && Date.now() - t.used > REUSE_GRACE_MS) {
      // Token lam moi cu bi dung lai: dau hieu bi danh cap => huy ca chuoi dang nhap nay.
      this.revokeFamily(t.family);
      this.save();
      throw new InvalidGrantError("Refresh token was already used");
    }
    this.checkResource(resource);
    this.liveUser(t.user, t.ver, InvalidGrantError);
    if ((t.uses = (t.uses || 0) + 1) > MAX_REUSE) throw new InvalidGrantError("Refresh token was already used");
    t.used ??= Date.now();
    return this.issue(t.client, t.user, t.ver, t.family);
  }

  // Chap nhan 2 loai: token OAuth (Claude web, Desktop) va ma ca nhan gui thang (Claude Code dung --header).
  async verifyAccessToken(token) {
    if (CODE_RE.test(token)) {
      const u = this.store.verifyCode(token);
      if (!u) throw new InvalidTokenError("Invalid or expired token");
      return { token, clientId: "ma-ca-nhan", scopes: [], expiresAt: Math.floor(Date.parse(u.het_han) / 1000), extra: { user: u.id } };
    }
    const t = this.db.tokens[sha256(token)];
    if (!t || t.kind !== "a" || t.exp <= Date.now()) throw new InvalidTokenError("Invalid or expired token");
    this.liveUser(t.user, t.ver, InvalidTokenError);
    return { token, clientId: t.client, scopes: [], expiresAt: Math.floor(t.exp / 1000), extra: { user: t.user } };
  }
  async revokeToken(client, { token }) {
    const t = this.db.tokens[sha256(token)];
    if (!t || t.client !== client.client_id) return;
    this.revokeFamily(t.family);
    this.save();
  }
}
