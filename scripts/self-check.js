// Tu kiem tra MCP: khoi dong server, liet ke cong cu, goi vai API chi doc (KHONG BAO GIO goi API ghi).
// Chay: MISA_ENV_FILE=duong-dan-file-env npm run check
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "self-check", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/index.js"], env: { ...process.env } }));

const show = (name, r) => console.log(`\n### ${name}\n` + r.content[0].text.slice(0, 1500));
const tools = await client.listTools();
console.log("Công cụ:", tools.tools.map((t) => t.name).join(", "));

const call = async (name, args = {}) => show(`${name} ${JSON.stringify(args)}`, await client.callTool({ name, arguments: args }));
await call("misa_status");
await call("misa_list_endpoints", { query: "kho", limit: 5 });
const ready = JSON.parse((await client.callTool({ name: "misa_status", arguments: {} })).content[0].text).products;
if (ready.AMISKT.ready) {
  await call("amiskt_get_dictionary", { data_type: 3, take: 5 });
}
if (ready.MEINVOICE.ready) await call("misa_call", { product: "MEINVOICE", method: "GET", path: "/invoice/templates", query: { invoiceWithCode: true, ticket: false, year: new Date().getFullYear() } });
if (ready.MEINVOICEBOT.ready) await call("misa_list_endpoints", { product: "MEINVOICEBOT", query: "nha cung cap" });
await client.close();
