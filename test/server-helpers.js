// Dung may chu that (HTTP) trong tien trinh test, voi MISA gia lap. PHAI goi truoc khi import bat ky tep nao trong src/.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import crypto from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startStub, mustBeLocal, NO_ENV_FILE } from "./helpers.js";

export const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
export const BRANCH = "00000000-0000-4000-8000-000000000001";

export async function startAll({ write = true, env = {}, cfg = {} } = {}) {
  const stub = await startStub();
  Object.assign(process.env, {
    MISA_ENV_FILE: NO_ENV_FILE, MISA_BASE_URL: stub.url, MISA_ALLOW_WRITE: write ? "1" : "0",
    AMISKT_CLIENT_ID: "cid-kt-123456", AMISKT_ACCESS_CODE: "BI-MAT-access-code-987654", AMISKT_BRANCH_ID: BRANCH,
    ASP_CLIENT_ID: "cid-asp-123456", ASP_ACCESS_CODE: "BI-MAT-asp-987654",
    CRM_API_KEY: "BI-MAT-crm-key-123", CRM_APP_ID: "crmapp", CRM_CONNECT_CODE: "BI-MAT-crm-code-123",
    MEINVOICE_CLIENT_ID: "cid-hd", MEINVOICE_CLIENT_SECRET: "BI-MAT-hd-secret-1", MEINVOICE_TAXCODE: "0100000000", MEINVOICE_USERNAME: "u", MEINVOICE_PASSWORD: "BI-MAT-mat-khau-1",
    ...env,
  });
  mustBeLocal((await import("../src/config.js")).BASE); // src da bi nap truoc do thi BASE van la MISA that
  const { startServer } = await import("../src/http-server.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "misa-mcp-test-"));
  const port = await freePort();
  const publicUrl = new URL(`http://127.0.0.1:${port}`);
  const s = await startServer({ publicUrl, host: "127.0.0.1", port, extraRedirects: [], perMinute: 1000, ...cfg }, { dir });
  const url = publicUrl.origin;
  const add = (vai_tro, ten = vai_tro) => s.store.add({ ten, vai_tro, het_han: new Date(Date.now() + 86400e3).toISOString() });
  // Ket noi nhu Claude Code: ma ca nhan trong header. `elicit` = ham tra loi hop hoi xac nhan (khong co = client khong ho tro).
  const connect = async (token, { elicit } = {}) => {
    const client = new Client({ name: "test", version: "1" }, elicit ? { capabilities: { elicitation: {} } } : undefined);
    if (elicit) client.setRequestHandler(ElicitRequestSchema, elicit);
    const transport = new StreamableHTTPClientTransport(new URL("/mcp", url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
    await client.connect(transport);
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const t = r.content[0].text;
      try { return JSON.parse(t); } catch { return t; }
    };
    return { client, transport, call, close: () => client.close() };
  };
  const logs = () => { const f = s.audit.fileFor(); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []; };
  // Thu muc tam cua chinh bai test nay.
  const close = async () => { await s.close(); await stub.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { ...s, stub, dir, url, add, connect, logs, close, misaCalls: () => stub.hits.filter((h) => !/\/(token|Account)$/.test(h.url)) };
}

// fetch cho phep dat header Host tuy y.
export const raw = (url, { method = "GET", headers = {}, body } = {}) => new Promise((ok, bad) => {
  const r = http.request(url, { method, headers }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => ok({ status: res.statusCode, headers: res.headers, text: t })); });
  r.on("error", bad);
  r.end(body);
});
export const pkce = () => { const verifier = crypto.randomBytes(32).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };
