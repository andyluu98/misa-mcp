// Chat luong danh muc: an danh du lieu mau, summary 1 dong, body_example day du, path param, WESIGN:1 khong goi duoc.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ROOT } from "./helpers.js";
import { findHashed } from "./pii-hash.js";

const catalog = JSON.parse(fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8"));
const schemaText = fs.readFileSync(`${ROOT}/src/amiskt-schema.json`, "utf8");
const catText = fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8");
const all = Object.entries(catalog.products).flatMap(([code, p]) => p.endpoints.map((e) => ({ code, ...e })));
const byId = (id) => all.find((e) => e.id === id);

test("summary 1 dong, khong khoang trang thua", () => {
  for (const e of all) assert.equal(e.summary, e.summary.replace(/\s+/g, " ").trim(), e.id);
  assert.match(byId("AMISKT:23").summary, /^Đẩy yêu cầu sinh chứng từ/);
});

test("body_example AMISKT:28 va ASP:24 day du (JSON hop le) hoac danh dau body_truncated", () => {
  for (const id of ["AMISKT:28", "ASP:24"]) {
    const e = byId(id);
    if (e.body_truncated) continue;
    assert.doesNotThrow(() => JSON.parse(e.body_example), id);
  }
  assert.ok(!byId("AMISKT:28").body_truncated && !byId("ASP:24").body_truncated);
});

test("moi {tham_so} trong path co 1 params in=path", () => {
  for (const e of all) {
    for (const name of e.path.match(/\{(\w+)\}/g)?.map((x) => x.slice(1, -1)) || []) {
      assert.ok(e.params.some((p) => p.in === "path" && p.name.toLowerCase() === name.toLowerCase()), `${e.id} thieu path param ${name}`);
    }
  }
});

test("WESIGN:1 (/get-sid) la URL dang nhap trinh duyet: callable=false", () => {
  const e = byId("WESIGN:1");
  assert.equal(e.path, "/get-sid");
  assert.equal(e.callable, false);
  assert.match(e.note, /wesign_login_url/);
});

test("luoi an toan: path co /publish /sign /upload /save /delete /cancel hoac /publishing/token la GHI, tru API doc da xac nhan", () => {
  const READ_OK = new Set(["MEINVOICE:13", "ESIGN:9"]);
  for (const e of all) {
    if (/\/publishing\/token$|\/(publish|sign|upload|save|delete|cancel)/i.test(e.path) && !READ_OK.has(e.id)) assert.equal(e.read, false, `${e.id} ${e.path}`);
  }
  assert.equal(byId("MEINVOICE:8").read, false);
  assert.equal(byId("MEINVOICE:10").read, false);
});

test("an danh: khong con email that, SDT, mat khau/OTP mau, ten ben thu ba trong catalog va schema", () => {
  for (const [name, t] of [["catalog", catText], ["schema", schemaText]]) {
    for (const m of t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g) || []) assert.ok(/@example\.com/.test(m), `${name}: email ${m}`);
    assert.ok(!/(?<!\d)(?:\+84|0)(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9[1-9]|90[1-9])\d{6,7}(?!\d)/.test(t.replace(/0900000000/g, "")), `${name}: con so dien thoai`);
    for (const w of ["12345678@Abc", "995453", "yopmail", "gmail.com", "yahoo", "7f3f773d-2f73"]) {
      assert.ok(!t.includes(w), `${name}: con ${w}`);
    }
    // Ten nguoi, cong ty, dia chi ben thu ba tung co trong tai lieu mau: do bang ma bam de file test khong chua lai.
    const THIRD = ["41791200e62d38fa", "68bd7b87508a0974", "9469b583fa9b058d", "fa045de2ae01c4c6", "8cc1ebaea28da7f3", "3bf128f6752ce932", "88f005091930b160", "6667d4ec7e4e8eb1", "c54255f7112b9037"];
    assert.deepEqual(findHashed(t, THIRD), [], `${name}: con ten/dia chi ben thu ba`);
  }
  assert.ok(catText.includes("0101243150"), "giu MST mau cua MISA");
});

test("amiskt-schema: enum dang 'N - xxx' duoc nhan (reason_type_id, business_type)", () => {
  const s = JSON.parse(schemaText);
  const f = (arr, n) => arr.find((x) => x.name === n);
  assert.deepEqual([...f(s.vouchers.ca_payment.header, "reason_type_id").enum].sort(), [21, 22, 23, 24, 25]);
  assert.deepEqual(f(s.vouchers.ca_receipt.detail, "business_type").enum, [0, 1, 2]);
});
