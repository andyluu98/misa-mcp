// Kiem tra lop bao ve ghi AMIS Ke toan tren DU LIEU DUNG THU.
// Ghi 1 don vi tinh test KHONG kem branch_id, ky vong MCP tu dien va doc lai thay.
// Chay (CHI voi tai khoan dung thu): MISA_GUARD_CHECK_SANDBOX=1 MISA_ENV_FILE=... MISA_ALLOW_WRITE=1 node scripts/guard-check.js
if (process.env.MISA_GUARD_CHECK_SANDBOX !== "1") {
  console.error("TU CHOI: script nay GHI that len MISA. Chi chay tren tai khoan DUNG THU (sandbox) va dat MISA_GUARD_CHECK_SANDBOX=1.");
  process.exit(2);
}
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { randomUUID } from "node:crypto";

const client = new Client({ name: "guard-check", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], env: { ...process.env } }));
const call = async (args) => JSON.parse((await client.callTool({ name: "misa_call", arguments: args })).content[0].text);

const name = "DVT_GUARD_" + new Date().toISOString().slice(11, 19).replace(/:/g, "");
const body = { dictionary: [{ dictionary_type: 6, unit_id: randomUUID(), unit_name: name, description: "kiem tra lop bao ve MCP", inactive: false }] };

const preview = await call({ product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body });
console.log("1) Xem truoc:", JSON.stringify({ needs_confirmation: preview.needs_confirmation, branch_id: preview.preview?.body?.dictionary?.[0]?.branch_id ? "da dien" : "THIEU", guard_notes: preview.guard_notes }));

const done = await call({ product: "AMISKT", method: "POST", path: "/amiskt/v1/save_dictionary", body, confirm_token: preview.confirm_code });
console.log("2) Ghi:", JSON.stringify({ http: done.http_status, success: done.response?.Success, guard_notes: done.guard_notes, verification: done.verification }));

const v = await call({ product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: { voucher: [{ voucher_type: 13 }] } });
console.log("3) Chung tu (chi xem truoc):", JSON.stringify({ needs_confirmation: v.needs_confirmation, guard_notes: v.guard_notes }));
await client.close();
