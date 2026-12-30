// Cong vao may chu: dang nhap OAuth, token, phien, khoa nguoi, gioi han toc do, tieu de an toan.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startAll, raw, pkce } from "./server-helpers.js";

let S;
const CB = "https://claude.ai/api/mcp/auth_callback";
before(async () => { S = await startAll({ write: false }); });
after(() => S?.close());
const J = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
const mcp = (token, h = {}, body = init, method = "POST") => raw(`${S.url}/mcp`, { method, headers: { ...J, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...h }, body: method === "POST" ? body : undefined });
const reg = (o = {}) => fetch(`${S.url}/register`, { method: "POST", headers: J, body: JSON.stringify({ client_name: "Claude", redirect_uris: [CB], token_endpoint_auth_method: "none", ...o }) });
const form = (p, o, ip = "10.0.0.1") => fetch(S.url + p, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-For": ip }, body: new URLSearchParams(o) });
async function openLogin(client, k, over = {}) {
  const q = new URLSearchParams({ client_id: client.client_id, redirect_uri: CB, response_type: "code", code_challenge: k.challenge, code_challenge_method: "S256", state: "s&1", resource: `${S.url}/mcp`, ...over });
  const r = await fetch(`${S.url}/authorize?${q}`, { redirect: "manual" });
  const html = await r.text();
  return { r, html, phien: /name="phien" value="([^"]+)"/.exec(html)?.[1] };
}
async function login(code, ip) {
  const client = await (await reg()).json(), k = pkce();
  const { phien } = await openLogin(client, k);
  const r = await form("/dang-nhap", { phien, ma: code }, ip);
  const html = await r.text();
  const to = /http-equiv="refresh" content="0;url=([^"]+)"/.exec(html)?.[1].replace(/&amp;/g, "&");
  const loc = to && new URL(to);
  const exchange = (o = {}) => form("/token", { grant_type: "authorization_code", client_id: client.client_id, code: loc.searchParams.get("code"), code_verifier: k.verifier, redirect_uri: CB, ...o });
  return { client, k, r, html, loc, exchange, phien };
}
const refresh = (c, t) => form("/token", { grant_type: "refresh_token", client_id: c.client_id, refresh_token: t });

test("khong token: 401 kem dia chi dang nhap; metadata dung chuan", async () => {
  const r = await mcp();
  assert.equal(r.status, 401);
  const meta = /resource_metadata="([^"]+)"/.exec(r.headers["www-authenticate"])[1];
  const pr = await (await fetch(meta)).json();
  assert.equal(pr.resource, `${S.url}/mcp`);
  const as = await (await fetch(`${S.url}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.ok(as.registration_endpoint);
});
test("dang nhap tron luong: token dung duoc, ma uy quyen dung 1 lan, sai PKCE bi tu choi", async () => {
  const u = S.add("thu-kho");
  const L = await login(u.code);
  assert.equal(L.r.status, 200);
  assert.equal(L.r.headers.get("location"), null); // khong chuyen huong thang tu form (form-action)
  assert.equal(L.loc.origin + L.loc.pathname, CB);
  assert.equal(L.loc.searchParams.get("state"), "s&1");
  assert.equal((await L.exchange({ code_verifier: pkce().verifier })).status, 400);
  assert.equal((await L.exchange({ redirect_uri: "https://claude.com/api/mcp/auth_callback" })).status, 400);
  const L2 = await login(u.code);
  const t = await (await L2.exchange()).json();
  assert.equal(t.token_type.toLowerCase(), "bearer");
  assert.equal((await L2.exchange()).status, 400);
  assert.equal((await mcp(t.access_token)).status, 200);
  assert.equal((await mcp(t.refresh_token)).status, 401);
  assert.equal((await form("/dang-nhap", { phien: L2.phien, ma: u.code })).status, 400);
});
test("lam moi token: xoay vong; dung lai token cu sau 60 giay thi huy ca chuoi", async () => {
  const u = S.add("thu-kho");
  const L = await login(u.code), t1 = await (await L.exchange()).json();
  const t2 = await (await refresh(L.client, t1.refresh_token)).json();
  assert.equal((await mcp(t2.access_token)).status, 200);
  assert.equal((await refresh(L.client, t1.refresh_token)).status, 200); // mat mang, gui lai trong 60 giay
  for (const x of Object.values(S.provider.db.tokens)) if (x.used) x.used -= 61e3;
  assert.equal((await refresh(L.client, t1.refresh_token)).status, 400);
  assert.equal((await mcp(t2.access_token)).status, 401);
  const other = await (await reg()).json();
  const t3 = await (await (await login(u.code)).exchange()).json();
  assert.equal((await refresh(other, t3.refresh_token)).status, 400); // ung dung khac khong dung duoc
});
test("khoa, cap lai ma, het han, ngat tat ca: token va phien cu mat hieu luc ngay", async () => {
  const u = S.add("thu-kho");
  const t = await (await (await login(u.code)).exchange()).json();
  const c = await S.connect(u.code);
  S.store.setLocked(u.id, true);
  assert.equal((await mcp(t.access_token)).status, 401);
  assert.equal((await mcp(u.code)).status, 401);
  await assert.rejects(c.call("misa_status"));
  S.sweep();
  assert.ok(![...S.sessions.values()].some((s) => s.user === u.id));
  S.store.setLocked(u.id, false);
  assert.equal((await mcp(u.code)).status, 200);
  assert.equal((await mcp(t.access_token)).status, 401); // token truoc khi khoa khong song lai
  const moi = S.store.reissue(u.id, new Date(Date.now() + 86400e3).toISOString());
  assert.equal((await mcp(u.code)).status, 401);
  assert.equal((await mcp(moi)).status, 200);
  S.store.setAllOff(true);
  assert.equal((await mcp(moi)).status, 401);
  S.store.setAllOff(false);
  S.store.edit(u.id, (x) => { x.het_han = new Date(Date.now() - 1000).toISOString(); });
  assert.equal((await mcp(moi)).status, 401);
  await c.close();
});
test("phien cua nguoi nay, nguoi kia khong dung duoc", async () => {
  const a = S.add("giam-doc"), b = S.add("thu-kho");
  const sid = (await mcp(a.code)).headers["mcp-session-id"];
  const list = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal((await mcp(b.code, { "mcp-session-id": sid }, list)).status, 404);
  assert.equal((await mcp(b.code, { "mcp-session-id": sid }, undefined, "DELETE")).status, 404);
  assert.equal((await mcp(a.code, { "mcp-session-id": sid }, list)).status, 200);
});
test("chi nhan dia chi quay ve cua Claude va may nguoi dung", async () => {
  for (const u of ["https://evil.example/cb", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/../x", "https://claude.ai/khac", "http://claude.ai/api/mcp/auth_callback", "http://localhost.evil.example/cb", "http://a@localhost/cb", "https://localhost/cb"]) assert.equal((await reg({ redirect_uris: [u] })).status, 400, u);
  assert.equal((await reg({ redirect_uris: [CB, "https://evil.example/cb"] })).status, 400);
  assert.equal((await reg({ redirect_uris: ["http://localhost:1234/callback"] })).status, 201);
  const c = await (await reg()).json();
  const r = await openLogin(c, pkce(), { redirect_uri: "https://evil.example/cb" });
  assert.equal(r.r.status, 400);
  const w = await openLogin(c, pkce(), { resource: "https://khac.example/mcp" });
  assert.equal(w.phien, undefined);
});
test("trang dang nhap: khong chen duoc ma doc, co tieu de an toan, khong nhung khung", async () => {
  const c = await (await reg({ client_name: `<img src=x onerror=alert(1)>"'` })).json();
  const { r, html } = await openLogin(c, pkce());
  assert.ok(!html.includes("<img"));
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-powered-by"), null);
});
test("nhap sai qua 10 lan: chan nguoi nhap sai, dong nghiep cung mang nhap dung van vao duoc", async () => {
  const u = S.add("thu-kho");
  const wrong = u.code.slice(0, -4) + "AAAA";
  const ip = "10.9.9.9";
  for (let i = 0; i < 10; i++) assert.equal((await login(wrong, ip)).r.status, 401);
  assert.equal((await login(wrong, ip)).r.status, 429);
  assert.equal((await login(u.code, ip)).r.status, 200);
  assert.ok((await login(u.code, ip)).loc);
});
test("token sai luon la 401 kem dia chi dang nhap (Claude dua vao do de lam moi token), nguoi dung dung van chay", async () => {
  const u = S.add("thu-kho");
  const st = [];
  for (let i = 0; i < 70; i++) st.push((await mcp("sai-" + i, { "X-Forwarded-For": "10.7.7.7" })).status);
  assert.ok(st.every((x) => x === 401));
  assert.equal((await mcp(u.code, { "X-Forwarded-For": "10.7.7.7" })).status, 200);
});
test("sai ten mien (DNS rebinding), sai Origin, sai phuong thuc, body qua lon", async () => {
  const u = S.add("thu-kho");
  assert.equal((await mcp(u.code, { Host: "evil.example" })).status, 421);
  assert.equal((await mcp(u.code, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await mcp(u.code, { Origin: "https://claude.ai" })).status, 200);
  assert.equal((await mcp(u.code, {}, undefined, "PUT")).status, 405);
  assert.equal((await mcp(u.code, {}, JSON.stringify({ a: "x".repeat(5e6) }))).status, 413);
  assert.equal((await mcp(null, {}, JSON.stringify({ a: "x".repeat(1e5) }))).status, 401); // chua dang nhap thi khong doc body
  assert.equal((await mcp(u.code, {}, "{hong")).status, 400);
  assert.equal((await raw(`${S.url}/khong-co`)).status, 404);
});
test("tep nhan vien hong: dong lai (500), khong ai vao duoc; sua xong chay lai", async () => {
  const u = S.add("giam-doc");
  const f = path.join(S.dir, "nhan-vien.json"), ok = fs.readFileSync(f);
  for (const bad of ["{hong", "{}", ok.toString().replace(/"khoa": false/, '"khoa": "false"')]) {
    fs.writeFileSync(f, bad);
    const r = await mcp(u.code);
    assert.equal(r.status, 500);
    assert.ok(!/nhan-vien|at /.test(r.text), r.text);
  }
  fs.writeFileSync(f, ok);
  assert.equal((await mcp(u.code)).status, 200);
});
test("tren dia chi co ban bam: khong tep nao chua ma ca nhan hay token", async () => {
  const u = S.add("thu-kho");
  const t = await (await (await login(u.code)).exchange()).json();
  const files = fs.readdirSync(S.dir, { recursive: true }).map((f) => path.join(S.dir, f)).filter((f) => fs.statSync(f).isFile());
  assert.ok(files.length >= 3);
  for (const f of files) { const s = fs.readFileSync(f, "utf8"); for (const x of [u.code, t.access_token, t.refresh_token]) assert.ok(!s.includes(x), f); }
});
test("dang ky rac khong lam phinh kho va khong day nguoi dang dung ra", async () => {
  const u = S.add("thu-kho"), L = await login(u.code), t = await (await L.exchange()).json();
  for (let i = 0; i < 600; i++) S.provider.register({ client_id: `rac-${i}`, client_id_issued_at: 9e9, redirect_uris: [CB] });
  await new Promise((ok) => setTimeout(ok, 50)); // may ban: vong tren chan tien trinh qua 5 giay, cho ket noi cu dong han roi moi goi tiep
  assert.ok(Object.values(S.provider.db.clients).filter((c) => !c.da_dung).length <= 500);
  assert.equal((await mcp(t.access_token)).status, 200);
  assert.equal((await refresh(L.client, t.refresh_token)).status, 200);
});
test("dang nhap don dap: nguoi da tung dang nhap khong bi day ung dung ra; token moi nguoi co gioi han", async () => {
  const u = S.add("thu-kho"), L = await login(u.code), t = await (await L.exchange()).json();
  for (let i = 0; i < 6; i++) await refresh(L.client, t.refresh_token);
  assert.equal((await refresh(L.client, t.refresh_token)).status, 400); // dung lai trong 60 giay cung chi toi da vai lan
  for (let i = 0; i < 60; i++) S.provider.issue(L.client.client_id, u.id, S.store.get(u.id).phien_ban, "f");
  assert.ok(Object.values(S.provider.db.tokens).filter((x) => x.user === u.id).length <= 40);
  // Hai thiet bi thay nhau lam moi 60 lan: khong thiet bi nao bi dang xuat oan, thiet bi thu ba de yen van con
  const v = S.add("thu-kho"), ver = S.store.get(v.id).phien_ban, id = L.client.client_id;
  let a = S.provider.issue(id, v.id, ver, "A"), b = S.provider.issue(id, v.id, ver, "B");
  const c = S.provider.issue(id, v.id, ver, "C");
  for (let i = 0; i < 60; i++) {
    a = await S.provider.exchangeRefreshToken(L.client, a.refresh_token);
    assert.ok(await S.provider.verifyAccessToken(b.access_token));
    b = await S.provider.exchangeRefreshToken(L.client, b.refresh_token);
    assert.ok(await S.provider.verifyAccessToken(a.access_token));
  }
  assert.ok(await S.provider.exchangeRefreshToken(L.client, c.refresh_token));
  S.provider.db.tokens = {}; // ca ky nghi khong ai dung
  for (let i = 0; i < 600; i++) S.provider.register({ client_id: `rac2-${i}`, client_id_issued_at: 9e9, redirect_uris: [CB] });
  await new Promise((ok) => setTimeout(ok, 100)); // vong lap tren chiem may qua 5 giay: cho fetch nhan ra ket noi cu da bi may chu dong
  assert.ok((await openLogin(L.client, pkce())).phien);
});
test("gop nhieu lenh trong mot yeu cau (batch) bi tu choi", async () => {
  const u = S.add("thu-kho");
  const sid = (await mcp(u.code)).headers["mcp-session-id"];
  const one = { jsonrpc: "2.0", id: 5, method: "tools/list" };
  assert.equal((await mcp(u.code, { "mcp-session-id": sid }, JSON.stringify([one, { ...one, id: 6 }]))).status, 400);
});
test("moi nguoi toi da 10 phien", async () => {
  const u = S.add("thu-kho");
  for (let i = 0; i < 13; i++) await mcp(u.code);
  assert.ok([...S.sessions.values()].filter((s) => s.user === u.id).length <= 10);
});
