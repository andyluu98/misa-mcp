// Ten cong ty, ten mien hien o trang dang nhap va luc xac nhan ghi; lenh quan ly hong thi thoat ma khac 0.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { startAll, pkce, BRANCH } from "./server-helpers.js";
import { ROOT, NO_ENV_FILE, startMcp, startStub } from "./helpers.js";

let S;
before(async () => { S = await startAll({ env: { MISA_TEN_CONG_TY: "Công ty <b>Thép</b> & Co\u202e" } }); });
after(async () => { await S?.close(); });
const args = { id: "AMISKT:40", body: { voucher: [{ voucher_type: 7, refno: "X", branch_id: BRANCH, detail: [] }] } };

test("ban xem truoc va hop hoi xac nhan neu ten cong ty, ten mien", async () => {
  const host = new URL(S.url).host, name = `Công ty <b>Thép</b> & Co (${host})`;
  const a = await S.connect(S.add("thu-kho").code); let asked = "";
  const b = await S.connect(S.add("thu-kho").code, { elicit: async (r) => { asked = r.params.message; return { action: "decline" }; } });
  const p = await a.call("misa_call_endpoint", args);
  assert.equal(p.cong_ty, name); assert.match(p.instruction_for_model, /kèm tên công ty/);
  await b.call("misa_call_endpoint", args); assert.ok(asked.split("\n")[1] === `Công ty: ${name}`, asked);
  await a.close(); await b.close();
});
test("trang dang nhap neu ten cong ty (da ma hoa HTML) va ten mien", async () => {
  const redirect_uri = "https://claude.ai/api/mcp/auth_callback";
  const c = await (await fetch(`${S.url}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "T", redirect_uris: [redirect_uri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) })).json();
  const q = new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri, code_challenge: pkce().challenge, code_challenge_method: "S256", state: "s", resource: `${S.url}/mcp` });
  const html = await (await fetch(`${S.url}/authorize?${q}`)).text();
  assert.ok(html.includes(`Công ty &lt;b&gt;Thép&lt;/b&gt; &amp; Co (${new URL(S.url).host})`), html.slice(-1500));
});
test("che do may ca nhan: ban xem truoc khong co ten cong ty", async () => {
  const stub = await startStub(), m = await startMcp({ MISA_BASE_URL: stub.url, MISA_ALLOW_WRITE: "1", MISA_TEN_CONG_TY: "X", MISA_PUBLIC_URL: "https://x.vn", AMISKT_CLIENT_ID: "cid-kt-123456", AMISKT_ACCESS_CODE: "BI-MAT-access-code-987654" });
  try { const p = await m.call("misa_call_endpoint", args); assert.equal(p.needs_confirmation, true); assert.equal(p.cong_ty, undefined); assert.ok(!p.instruction_for_model.includes("công ty")); } finally { await m.close(); await stub.close(); }
});
test("loi khong ai bat: lenh quan ly thoat ma khac 0; may chu da chay thi khong sap", () => {
  const go = (code) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MISA_ENV_FILE: NO_ENV_FILE }, timeout: 30000 });
  for (const tep of ["index", "admin", "http-server"]) for (const loi of ['setTimeout(() => { throw new Error("hong"); }, 0)', 'Promise.reject(new Error("hong"))']) {
    const r = go(`await import("./src/${tep}.js"); ${loi};`); assert.notEqual(r.status, 0, `${tep} ${loi}`); assert.match(r.stderr, /hong/);
  }
  const r = go('const { surviveErrors } = await import("./src/index.js"); surviveErrors(); surviveErrors(); setTimeout(() => { throw new Error("hong"); }, 0); setTimeout(() => console.log("con song"), 50);');
  assert.equal(r.status, 0); assert.match(r.stdout, /con song/); assert.equal(r.stderr.match(/uncaughtException/g).length, 1);
});
