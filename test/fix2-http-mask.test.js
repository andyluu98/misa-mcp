// Vong 2: che bi mat (ranh gioi chu so, base64 boc ngoai, \uXXXX, % thuong, JSON long nhieu tang, mat khau ngan theo khoa).
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const { mask, registerSecret, unregisterSecret } = await import("../src/http.js");

async function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
}
const b64 = (s) => Buffer.from(s).toString("base64");

test("bi mat toan chu so (8 chu so): khong che theo gia tri, khong pha ma so thue/so tien/so dai hon", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "12345678" }, () => {
    const biz = '{"MaSoThue":"0312345678","ThanhTien":12345678,"So":9912345678123,"mst":"12345678-001"}';
    assert.equal(mask(biz), biz);
  });
});

test("bi mat toan chu so: van che khi la gia tri cua KHOA nhay cam (dang chuoi hoac so)", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "12345678" }, () => {
    assert.ok(!mask('{"password":"12345678"}').includes("12345678"));
    assert.ok(!mask('{"Password": 12345678}').includes("12345678"));
    assert.ok(!mask("password=12345678&x=1").includes("12345678"));
    assert.equal(JSON.parse(mask('{"password": 12345678, "ThanhTien": 12345678}')).ThanhTien, 12345678);
  });
});

test("bi mat toan chu so DAI (>= 13): che tren ranh gioi chu so, khong cat giua mot so dai hon", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "1234567890123" }, () => {
    assert.ok(!mask("code 1234567890123 end").includes("1234567890123"));
    const longer = "so 91234567890123 va 12345678901239";
    assert.equal(mask(longer), longer);
  });
});

test("mat khau ngan 4-7 ky tu: che theo KHOA va che theo gia tri khi co dang dac trung (chu+so/ky tu dac biet), khong che chu thong thuong", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "Ab@12", CRM_API_KEY: "test" }, () => {
    assert.ok(!mask('{"password":"Zz9"}').includes("Zz9"));
    assert.ok(!mask("Sai mat khau Ab@12 roi").includes("Ab@12"));
    assert.equal(mask("this is a test run"), "this is a test run", "'test' khong dac trung nen khong che theo gia tri");
    assert.ok(!mask('{"api_key":"test"}').includes('"test"'), "theo khoa van che");
  });
});

test("base64 cua chuoi boc ngoai: user:password, clientid:secret, tien to bat ky (3 do lech), url-safe, co/khong '='", async () => {
  const secret = "S3cr3t/Pass+word=Xyz9";
  await withEnv({ MEINVOICE_PASSWORD: secret }, () => {
    const wrappers = ["user:", "clientid:", "a", "ab", "abc", "ketoan@congty.vn:", ""];
    for (const w of wrappers) {
      for (const suffix of ["", ":tail", ";x"]) {
        const full = b64(w + secret + suffix);
        const forms = [full, full.replace(/=+$/, ""), full.replace(/\+/g, "-").replace(/\//g, "_")];
        for (const f of forms) assert.ok(!mask("v=" + f + ";").includes(f), `lo base64 w=${JSON.stringify(w)} suffix=${JSON.stringify(suffix)}`);
      }
    }
    // khong che nham base64 cua chuoi khac
    const other = b64("user:another-password-123");
    assert.equal(mask(other), other);
  });
});

test("dang \\uXXXX (hoa/thuong) o nhieu tang JSON, ca kieu .NET (<>&'+ cung bi escape)", async () => {
  const secret = "Mật<khẩu>&'bí+mật-9";
  await withEnv({ CRM_API_KEY: secret }, () => {
    const lower = secret.replace(/[^\x20-\x7e]|[<>&'+]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    const upper = secret.replace(/[^\x20-\x7e]|[<>&'+]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase());
    for (const f of [lower, upper, lower.replace(/\\/g, "\\\\"), upper.replace(/\\/g, "\\\\\\\\")]) assert.ok(!mask("m:" + f).includes(f), f);
  });
});

test("percent-encoding chu thuong / hoa / ma hoa 2 lan cua bi mat co ky tu dac biet", async () => {
  const secret = "abc/def+ghi=jkl&mno";
  await withEnv({ CRM_API_KEY: secret }, () => {
    const up = encodeURIComponent(secret);
    const low = up.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    for (const f of [up, low, encodeURIComponent(up)]) assert.ok(!mask("GET /x?k=" + f).includes(f), f);
  });
});

test("JSON long 5 tang van bi che; bi mat dong (token) co dang base64 boc ngoai cung bi che", async () => {
  const secret = 'ab"cdefgh\\ij!k';
  await withEnv({ CRM_API_KEY: secret }, () => {
    let v = secret;
    for (let i = 1; i <= 4; i++) { v = JSON.stringify(v).slice(1, -1); assert.ok(!mask("e:" + v).includes(v), `tang ${i}`); }
  });
  const tok = "dyn-token-ABCDEFGH-12345678";
  registerSecret(tok);
  try {
    const f = b64("Bearer-ish:" + tok);
    assert.ok(!mask("x " + f).includes(f));
  } finally { unregisterSecret(tok); }
});

test("hoi quy: van ban thuong va so lieu nghiep vu khong bi doi khi co bi mat cau hinh", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "Zx9!kLm2#Qw", AMISKT_ACCESS_CODE: "AC-9f3a7c21b8e4d", CRM_API_KEY: "Ab@12" }, () => {
    const biz = '{"MST":"0101243150-198","Amount":1234567890,"Date":"2026-12-19","Inv":"1C26TAA00000123","note":"Chuyen khoan thang 12"}';
    assert.equal(mask(biz), biz);
  });
});
