// Vong 2: botPathVars tach SubscribersId / OrganizationId / tax, cache doc lap; chi hoi don vi khi duong dan can.
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import os from "node:os";

const hits = [];
const server = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    hits.push(req.url);
    res.setHeader("Content-Type", "application/json");
    const J = (d) => res.end(JSON.stringify({ Success: true, Data: JSON.stringify(d) }));
    if (req.url.endsWith("/validateuser")) return res.end(JSON.stringify({ Success: true, Data: "x;secure-token-abcdefghijklmnop" }));
    if (req.url.endsWith("/auth/jwttoken")) return J({ AccessToken: "jwt-access-token-abcdefghijklmnop" });
    if (/subscribers\/code\//.test(req.url)) return J({ Id: "SUB-1" });
    if (/\/SUB-1\/organizations$/.test(req.url)) return J([{ Id: "ORG-A", Name: "Chi nhanh A" }, { Id: "ORG-B", Name: "Chi nhanh B" }]);
    res.end("{}");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.MISA_BASE_URL = `http://127.0.0.1:${server.address().port}`;
process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
Object.assign(process.env, { XLHD_CLIENT_ID: "cid-x", XLHD_TAXCODE: "0109999999", XLHD_USERNAME: "u-x", XLHD_PASSWORD: "xlhd-pass-12345" });
delete process.env.XLHD_ORGANIZATION_ID;
const auth = await import("../src/auth.js");
test.after(() => server.close());
const count = (re) => hits.filter((u) => re.test(u)).length;

test("nhieu don vi, KHONG dat XLHD_ORGANIZATION_ID: duong dan chi can {SubscribersId} van chay", async () => {
  auth.resetBotVars();
  const v = await auth.botPathVars("/meinvoicebot/v1/{SubscribersId}/organizations");
  assert.deepEqual(v, { subscriber: "SUB-1", organization: undefined, tax: "0109999999" });
  assert.equal(count(/\/organizations$/), 0, "khong hoi danh sach don vi khi khong can");
});

test("chi can CompanyTaxCode: khong goi them API nao ngoai dang nhap", async () => {
  auth.resetBotVars();
  const n = count(/subscribers\/code\//);
  const v = await auth.botPathVars("/meinvoicebot/v1/x/{CompanyTaxCode}");
  assert.equal(v.tax, "0109999999");
  assert.equal(v.subscriber, undefined);
  assert.equal(count(/subscribers\/code\//), n);
});

test("duong dan co {OrganizationId}: bao loi kem danh sach (nhieu don vi), subscriber van duoc cache", async () => {
  auth.resetBotVars();
  const s0 = count(/subscribers\/code\//);
  await assert.rejects(() => auth.botPathVars("/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices"), (e) => /ORG-A/.test(e.message) && /ORG-B/.test(e.message) && /XLHD_ORGANIZATION_ID/.test(e.message));
  await assert.rejects(() => auth.botPathVars("/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices"), /ORG-A/);
  assert.equal(count(/subscribers\/code\//), s0 + 1, "SubscribersId chi lay 1 lan (cache doc lap)");
  assert.ok(count(/\/organizations$/) >= 2, "loi don vi khong bi cache");
});

test("dat XLHD_ORGANIZATION_ID: khong can goi organizations; chi {OrganizationId} thi khong can SubscribersId", async () => {
  auth.resetBotVars();
  process.env.XLHD_ORGANIZATION_ID = "ORG-B";
  try {
    const o0 = count(/\/organizations$/), s0 = count(/subscribers\/code\//);
    const v = await auth.botPathVars("/meinvoicebot/v1/x/{OrganizationId}/y");
    assert.equal(v.organization, "ORG-B");
    assert.equal(count(/\/organizations$/), o0);
    assert.equal(count(/subscribers\/code\//), s0);
    const all = await auth.botPathVars();
    assert.deepEqual(all, { subscriber: "SUB-1", organization: "ORG-B", tax: "0109999999" });
  } finally { delete process.env.XLHD_ORGANIZATION_ID; }
});
