// Hai cong ty tren mot may: hai may chu, hai thu muc du lieu, cung ma nhan vien nv001. Ma ca nhan, token, phien, khoa nguoi
// cua cong ty nay khong co gia tri o cong ty kia.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { startAll, raw, pkce } from "./server-helpers.js";

const CB = "https://claude.ai/api/mcp/auth_callback";
const J = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const goi = (method, params) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
const init = goi("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
const mcp = (S, token, body = init, h = {}) => raw(`${S.url}/mcp`, { method: "POST", headers: { ...J, Authorization: `Bearer ${token}`, ...h }, body });
const form = (S, p, o) => fetch(S.url + p, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o) });

// Di tron luong dang nhap cua Claude toi trang nhap ma.
async function moTrang(S) {
  const client = await (await fetch(`${S.url}/register`, { method: "POST", headers: J, body: JSON.stringify({ client_name: "Claude", redirect_uris: [CB], token_endpoint_auth_method: "none" }) })).json();
  const k = pkce();
  const q = new URLSearchParams({ client_id: client.client_id, redirect_uri: CB, response_type: "code", code_challenge: k.challenge, code_challenge_method: "S256", state: "s", resource: `${S.url}/mcp` });
  const phien = /name="phien" value="([^"]+)"/.exec(await (await fetch(`${S.url}/authorize?${q}`, { redirect: "manual" })).text())[1];
  return { client, k, phien };
}
async function dangNhap(S, ma) {
  const t = await moTrang(S);
  const html = await (await form(S, "/dang-nhap", { phien: t.phien, ma })).text();
  const code = new URL(/content="0;url=([^"]+)"/.exec(html)[1].replace(/&amp;/g, "&")).searchParams.get("code");
  const doiMa = (X) => form(X, "/token", { grant_type: "authorization_code", client_id: t.client.client_id, code, code_verifier: t.k.verifier, redirect_uri: CB });
  return { ...t, doiMa };
}

let A, B, a, b;
before(async () => { A = await startAll({ write: false }); B = await startAll({ write: false }); a = A.add("ke-toan-vien", "Nguoi A"); b = B.add("thu-kho", "Nguoi B"); });
after(async () => { await A?.close(); await B?.close(); });

test("hai cong ty deu co nv001, ma ca nhan chi dung o dung cong ty", async () => {
  assert.equal(a.id, "nv001"); assert.equal(b.id, "nv001");
  assert.notEqual(A.dir, B.dir); assert.notEqual(a.code, b.code);
  assert.equal((await mcp(A, a.code)).status, 200);
  assert.equal((await mcp(B, b.code)).status, 200);
  const r = await mcp(B, a.code);
  assert.equal(r.status, 401);
  assert.match(r.headers["www-authenticate"], new RegExp(`resource_metadata="${B.url}/`)); // dan ve trang dang nhap cua chinh cong ty B
  assert.equal((await mcp(A, b.code)).status, 401);
});

test("trang dang nhap cua cong ty B khong nhan ma cua cong ty A", async () => {
  const { phien } = await moTrang(B);
  const r = await form(B, "/dang-nhap", { phien, ma: a.code });
  assert.equal(r.status, 401);
  assert.doesNotMatch(await r.text(), /http-equiv="refresh"/);
});

test("token dang nhap, token gia han, ma uy quyen cua cong ty A khong dung duoc o cong ty B", async () => {
  const L = await dangNhap(A, a.code);
  assert.equal((await L.doiMa(B)).status, 400); // ma uy quyen mang sang may chu khac
  const t = await (await L.doiMa(A)).json();
  assert.equal((await mcp(A, t.access_token)).status, 200);
  assert.equal((await mcp(B, t.access_token)).status, 401);
  const giaHan = (S) => form(S, "/token", { grant_type: "refresh_token", client_id: L.client.client_id, refresh_token: t.refresh_token });
  assert.equal((await giaHan(B)).status, 400);
  assert.equal((await giaHan(A)).status, 200);
});

test("phien MCP cua cong ty A khong ton tai o cong ty B, ke ca voi nguoi cung ma nv001", async () => {
  const sid = (await mcp(A, a.code)).headers["mcp-session-id"];
  assert.ok(sid);
  const ds = goi("tools/list", {});
  assert.equal((await mcp(A, a.code, ds, { "mcp-session-id": sid })).status, 200);
  assert.equal((await mcp(B, b.code, ds, { "mcp-session-id": sid })).status, 404);
  assert.equal((await mcp(B, a.code, ds, { "mcp-session-id": sid })).status, 401);
});

test("yeu cau toi nham may chu (Caddy tro nham cong) bi tu choi truoc khi xet ma", async () => {
  assert.equal((await mcp(B, b.code, init, { Host: new URL(A.url).host })).status, 421);
});

test("khoa nv001, ngat toan bo o cong ty A khong anh huong cong ty B; nhat ky tach rieng", async () => {
  A.store.setLocked("nv001", true);
  assert.equal((await mcp(A, a.code)).status, 401);
  assert.equal((await mcp(B, b.code)).status, 200);
  A.store.setAllOff(true);
  assert.equal((await mcp(B, b.code)).status, 200);
  await form(B, "/dang-nhap", { phien: (await moTrang(B)).phien, ma: b.code });
  assert.ok(B.logs().some((r) => r.su_kien === "dang_nhap" && r.nguoi === "nv001"));
  assert.equal(A.logs().filter((r) => r.su_kien === "dang_nhap").length, 1); // chi lan dang nhap cua nguoi A o tren
  assert.equal(A.misaCalls().length + B.misaCalls().length, 0);
});
