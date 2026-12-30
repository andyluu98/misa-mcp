// Offline: doc .env (rong, chu thich cuoi dong, dau # trong ngoac) va che du lieu bi mat (mask).
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const envFile = path.join(os.tmpdir(), "misa-mcp-auth-config-test.env");
fs.writeFileSync(
  envFile,
  [
    "# comment dong rieng",
    "AMISKT_ORG_CODE=",
    "MISA_T_PLAIN=value # ghi chu cuoi dong",
    'MISA_T_QUOTED="pa#ss word" # chu thich',
    "MISA_T_SINGLE='a # b'",
    "MISA_T_HASHNOSPACE=abc#def",
    "MISA_T_EMPTYPROC=fromfile",
    "AMISKT_CLIENT_ID=client-visible-0001",
    "AMISKT_ACCESS_CODE=access-code-aaaa1111",
    "MEINVOICE_TAXCODE=0312345678",
    "MEINVOICE_USERNAME=ketoan@congty.vn",
    "MEINVOICE_CLIENT_SECRET=meinv-client-secret-xyz",
    "MEINVOICE_PASSWORD=short",
    "CRM_API_KEY=crm-api-key-0000ffff",
  ].join("\n"),
);
process.env.MISA_ENV_FILE = envFile;
process.env.MISA_T_EMPTYPROC = ""; // bien moi truong rong -> roi ve gia tri trong file
const { env, amisktOrgCode, secretValues } = await import("../src/config.js");
const { mask } = await import("../src/http.js");

test("I3: khoa rong coi nhu chua dat -> dung mac dinh", () => {
  assert.equal(env("AMISKT_ORG_CODE", "dflt"), "dflt");
  assert.equal(env("KHONG_CO_KHOA", "d2"), "d2");
  assert.equal(amisktOrgCode(), "misa-mcp");
  assert.equal(env("MISA_T_EMPTYPROC"), "fromfile");
});

test("I3: bo chu thich cuoi dong, giu # trong ngoac", () => {
  assert.equal(env("MISA_T_PLAIN"), "value");
  assert.equal(env("MISA_T_QUOTED"), "pa#ss word");
  assert.equal(env("MISA_T_SINGLE"), "a # b");
  assert.equal(env("MISA_T_HASHNOSPACE"), "abc#def");
});

test("I3: amisktOrgCode lay gia tri dat that khi co", () => {
  process.env.AMISKT_ORG_CODE = "CongTyABC";
  try {
    assert.equal(amisktOrgCode(), "CongTyABC");
  } finally {
    delete process.env.AMISKT_ORG_CODE;
  }
});

test("I8: khong che ma so thue, username, client id", () => {
  const s = JSON.stringify({ taxcode: "0312345678", user: "ketoan@congty.vn", client: "client-visible-0001", seller: { TaxCode: "0312345678" } });
  assert.equal(mask(s), s);
});

test("I8: che theo gia tri chi voi bi mat that (SECRET/PASSWORD/ACCESS_CODE/API_KEY, >= 8 ky tu)", () => {
  const vals = secretValues();
  assert.ok(vals.includes("access-code-aaaa1111"));
  assert.ok(vals.includes("meinv-client-secret-xyz"));
  assert.ok(vals.includes("crm-api-key-0000ffff"));
  assert.ok(!vals.includes("short"), "mat khau < 8 ky tu khong che theo gia tri");
  assert.ok(!vals.includes("0312345678") && !vals.includes("ketoan@congty.vn") && !vals.includes("client-visible-0001"));
  const out = mask("x access-code-aaaa1111 y meinv-client-secret-xyz z crm-api-key-0000ffff");
  assert.ok(!/access-code-aaaa1111|meinv-client-secret-xyz|crm-api-key-0000ffff/.test(out));
});

test("I8: che theo ten truong (khong phan biet hoa thuong, _ / -)", () => {
  const keys = ["token", "Token", "TOKEN", "refresh_token", "refreshAccessToken", "refresh-token", "sid", "SID", "x-amis-sid", "password", "Password", "secret", "client_secret", "ClientSecret", "access_code", "access-code", "api_key", "api-key", "ApiKey", "connect_code", "securetoken", "remoteSigningAccessToken"];
  for (const k of keys) {
    const out = mask(JSON.stringify({ [k]: "VALUE-SECRET-xyz" }));
    assert.ok(!out.includes("VALUE-SECRET-xyz"), `truong ${k} lo gia tri`);
    const esc = mask(JSON.stringify(JSON.stringify({ [k]: "VALUE-SECRET-xyz" }))); // JSON long trong chuoi: \"k\":\"v\"
    assert.ok(!esc.includes("VALUE-SECRET-xyz"), `truong ${k} (escaped) lo gia tri`);
  }
});

test("I8: che dang key=value, Bearer, JWT; giu nguyen truong khong nhay cam", () => {
  const o1 = mask("GET /x?access_token=ABCDEF1234567890&page=2 sid=SIDVALUE123");
  assert.ok(!o1.includes("ABCDEF1234567890") && !o1.includes("SIDVALUE123") && o1.includes("page=2"));
  assert.ok(!mask("Authorization: Bearer abcdefghijklmnop1234").includes("abcdefghijklmnop1234"));
  const plain = JSON.stringify({ InvoiceNo: "00001", inside: "ok", consider: "x", tokenType: "Bearer-ish", Amount: 1000 });
  assert.equal(mask(plain), plain);
});
