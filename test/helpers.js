// Tien ich dung chung cho bo test offline.
import "./no-network.js";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export const ROOT = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
export const NO_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");

// Server gia lap MISA: dem so request, tra loi toi thieu. Dat stub.reply(duong dan, body, phuong thuc) de tra du lieu rieng (undefined = tra loi mac dinh).
export async function startStub() {
  const hits = [], stub = { hits };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.setHeader("Content-Type", "application/json");
      const full = stub.full?.(req, body); // { status, json | text }: tu quyet ca ma HTTP, ke ca API lay token
      if (full) { res.statusCode = full.status || 200; return res.end(full.text ?? JSON.stringify(full.json)); }
      if (/\/token$/.test(req.url)) {
        res.end(JSON.stringify({ Success: true, Data: JSON.stringify({ access_token: "stub-token-value-1234567890", expired_time: new Date(Date.now() + 3600e3).toISOString() }) }));
      } else {
        const own = stub.reply?.(req.url, body, req.method);
        res.end(typeof own === "string" ? own : JSON.stringify(own ?? { Success: true, Data: JSON.stringify({ ok: true }) }));
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return Object.assign(stub, { url, close: () => new Promise((r) => server.close(r)) });
}

// Dung ngay neu dia chi MISA khong phai MISA gia lap tren chinh may nay.
export function mustBeLocal(base) { if (new URL(base).hostname !== "127.0.0.1") throw new Error(`Dung kiem thu: dia chi MISA la ${base}, khong phai 127.0.0.1. Goi startAll() truoc khi nap bat ky tep nao trong src/.`); }
// Khoi dong MCP server that qua stdio voi env sach (khong doc .env that).
export async function startMcp(extraEnv = {}) {
  if (extraEnv.MISA_BASE_URL !== undefined) mustBeLocal(extraEnv.MISA_BASE_URL);
  const base = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE };
  const client = new Client({ name: "misa-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], cwd: ROOT, env: { ...base, ...extraEnv } }));
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const t = r.content[0].text;
    try { return JSON.parse(t); } catch { return t; }
  };
  return { client, call, close: () => client.close() };
}
