// Don vi: mask, deepUnwrap, unwrap.
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
process.env.AMISKT_CLIENT_ID = "client-id-visible-9999"; // client id KHONG phai bi mat
process.env.AMISKT_ACCESS_CODE = "access-code-secret-8888";
process.env.WESIGN_CLIENT_SECRET = "abc"; // qua ngan (<=5), khong che
const { mask, deepUnwrap, unwrap } = await import("../src/http.js");

test("mask che gia tri bi mat da cau hinh (khong che ClientID)", () => {
  const out = mask(`id=client-id-visible-9999 code=access-code-secret-8888`);
  assert.ok(out.includes("client-id-visible-9999"));
  assert.ok(!out.includes("access-code-secret-8888"));
  assert.match(out, /\*\*\*/);
});

test("mask che JWT", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop";
  const out = mask(`Bearer ${jwt}`);
  assert.ok(!out.includes(jwt));
  assert.match(out, /<JWT>/);
});

test("mask che cac truong token trong JSON", () => {
  for (const k of ["access_token", "accessToken", "remoteSigningAccessToken", "refreshToken", "AccessToken", "securetoken", "access-token".replace("-", "_")]) {
    const out = mask(JSON.stringify({ [k]: "VALUE-SECRET-xyz" }, null, 2));
    assert.ok(!out.includes("VALUE-SECRET-xyz"), `truong ${k} lo token`);
    assert.match(out, /<TOKEN>/);
  }
});

test("mask khong lam hong du lieu thuong", () => {
  const s = JSON.stringify({ name: "Công ty ABC", amount: 123 });
  assert.equal(mask(s), s);
});

test("mask khong che gia tri qua ngan (<=5 ky tu)", () => {
  assert.equal(mask("abc and abc"), "abc and abc");
});

test("mask che moi lan xuat hien", () => {
  const out = mask("access-code-secret-8888 / access-code-secret-8888");
  assert.ok(!out.includes("access-code-secret-8888"));
});

test("deepUnwrap parse Data/data/CustomData dang chuoi JSON", () => {
  const r = deepUnwrap({
    Success: true,
    Data: '[{"id":1},{"id":2}]',
    other: '{"keep":"string"}',
  });
  assert.deepEqual(r.Data, [{ id: 1 }, { id: 2 }]);
  assert.equal(r.other, '{"keep":"string"}', "khong dung vao truong khac");
});

test("deepUnwrap parse CustomData o cap cao nhat", () => {
  assert.deepEqual(deepUnwrap({ CustomData: '{"x":"y"}' }).CustomData, { x: "y" });
});

test("deepUnwrap parse Data nam sau mot khoa khac (vd {result:{Data:'...'}})", () => {
  assert.deepEqual(deepUnwrap({ result: { Data: '{"a":1}' } }).result.Data, { a: 1 });
});

test("deepUnwrap giu nguyen chuoi khong phai JSON / JSON hong", () => {
  assert.equal(deepUnwrap({ Data: "hello" }).Data, "hello");
  assert.equal(deepUnwrap({ Data: "{broken" }).Data, "{broken");
  assert.equal(deepUnwrap({ Data: null }).Data, null);
});

test("deepUnwrap giai ma long nhau va mang", () => {
  const r = deepUnwrap([{ Data: JSON.stringify({ Data: JSON.stringify({ z: 1 }) }) }]);
  assert.deepEqual(r[0].Data.Data, { z: 1 });
});

test("unwrap chi dong vao chuoi bat dau { hoac [", () => {
  assert.equal(unwrap("123"), "123");
  assert.deepEqual(unwrap(" {\"a\":1} "), { a: 1 });
  assert.equal(unwrap(5), 5);
});
