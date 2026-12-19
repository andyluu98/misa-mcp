// Sua loi mask(): tuyen tinh (khong ReDoS), che bien the ma hoa cua bi mat, che khoa mo rong.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { mask, registerSecret, unregisterSecret } = await import("../src/http.js");

test("mask tuyen tinh: 200k backslash/nhay < 2s (ban cu bac hai mat ~12s o 40k; nguong rong de khong chap chon khi chay song song)", () => {
  for (const s of ["\\".repeat(200000), '\\"'.repeat(100000), "\\\"'".repeat(70000), `token${"\\".repeat(200000)}`, "eyJ".repeat(70000), "token = ".repeat(25000)]) {
    const t = Date.now();
    mask(s);
    const ms = Date.now() - t;
    assert.ok(ms < 2000, `mask ${s.length} ky tu mat ${ms}ms`);
  }
});

test("bi mat chua \" va \\ duoc che o dang tho, JSON-escape, JSON long 2 tang", () => {
  const S = 'sp"ec\\ial-SECRET-77';
  registerSecret(S);
  try {
    const e1 = JSON.stringify(S).slice(1, -1);
    const e2 = JSON.stringify(e1).slice(1, -1);
    for (const form of [S, e1, e2, JSON.stringify({ a: S }), JSON.stringify({ x: JSON.stringify({ a: S }) })]) {
      const m = mask(`pre ${form} post`);
      assert.ok(!m.includes("ial-SECRET-77") && !m.includes("sp\\\"ec"), m);
    }
  } finally { unregisterSecret(S); }
});

test("bi mat dang URL-encode, form (+), base64, base64url (co/khong padding) bi che", () => {
  const S = "pass word&SECRET=9911+x/y?";
  registerSecret(S);
  try {
    const b64 = Buffer.from(S).toString("base64");
    const b64u = b64.replace(/\+/g, "-").replace(/\//g, "_");
    const forms = [encodeURIComponent(S), encodeURIComponent(S).replace(/%20/g, "+"), b64, b64.replace(/=+$/, ""), b64u, b64u.replace(/=+$/, "")];
    for (const f of forms) {
      const m = mask(`x ${f} y`);
      assert.ok(!m.includes(f), `lo ${f} -> ${m}`);
      assert.match(m, /\*\*\*/);
    }
  } finally { unregisterSecret(S); }
});

test("khoa mo rong: x-api-key, x_api_key, apikey, private_key, client_secret, authorization", () => {
  const V = "SECRETVALUE-1";
  const cases = [
    `X-Api-Key: ${V}`, `x-api-key: "${V}"`, `"x_api_key":"${V}"`, `"my_apikey":"${V}"`, `"APIKey": "${V}"`,
    `"private_key":"${V}"`, `private-key=${V}`, `{"client_secret":"${V}"}`, `client_secret=${V}`,
    `"signing_key":"${V}"`, `Authorization: Token ${V}`, `"Authorization":"${V}"`, `api-key: ${V}`,
    `x-misa-accesstoken: ${V}`, `password: ${V}`,
  ];
  for (const c of cases) assert.ok(!mask(c).includes(V), `lo: ${c} -> ${mask(c)}`);
});

test("khong che nham du lieu nghiep vu: ma so thue, username, ClientID, khoa ky thuat khac", () => {
  for (const s of ['{"tax_code":"0101243150"}', "username=ketoan01", '{"ClientID":"abc-123-visible"}', "MST 0101243150", '{"primary_key":"id","sort-key":"x"}', "Invalid token: expired", '{"keyboard":"vi"}']) {
    assert.equal(mask(s), s);
  }
});
