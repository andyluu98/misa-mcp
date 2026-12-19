// RED TEAM vong 2 (che bi mat, mask()/variants()). Offline. Test PASS = hanh vi an toan (hoi quy).
// Test `todo` = LO HONG that su da tai hien bang thuc nghiem (npm test van exit 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { mask, request } = await import("../src/http.js");

// Dat bien moi truong (secretValues() doc env moi lan goi), chay fn, roi tra ve nguyen trang.
async function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
}
const esc = (s, n) => { let v = s; for (let i = 0; i < n; i++) v = JSON.stringify(v).slice(1, -1); return v; };

test("RM2-1 bi mat dang SO (mat khau '12345678') khong duoc che nham ma so thue / so tien trong du lieu nghiep vu", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "12345678" }, () => {
    const out = mask('{"MaSoThue":"0312345678","ThanhTien":12345678}');
    assert.ok(out.includes('"0312345678"'), `ma so thue bi che: ${out}`);
    assert.ok(out.includes('"ThanhTien":12345678'), `so tien bi che: ${out}`);
  });
});

test("RM2-2 bi mat chua dau nhay/backslash o JSON long 3 tang van bi che", async () => {
  const secret = 'ab"cdefgh\\ij';
  await withEnv({ CRM_API_KEY: secret }, () => {
    for (const n of [1, 2, 3, 4]) {
      const out = mask("echo:" + esc(secret, n));
      assert.ok(!out.includes(esc(secret, n)), `tang ${n} lo bi mat: ${out}`);
    }
  });
});

test("RM2-3 bi mat dang URL-encode CHU THUONG (%2f %2b %3d) bi che", async () => {
  const secret = "abc/def+ghi=jkl";
  await withEnv({ CRM_API_KEY: secret }, () => {
    const lower = encodeURIComponent(secret).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    assert.ok(!mask("GET /x?k=" + lower).includes(lower));
  });
  // doi chung: viet hoa thi da che
  await withEnv({ CRM_API_KEY: secret }, () => assert.ok(!mask("GET /x?k=" + encodeURIComponent(secret)).includes("%2F")));
});

test("RM2-4 bi mat nam trong base64 cua chuoi dai hon (vd 'clientid:<bi mat>') bi che", async () => {
  const secret = "abc/def+ghi=jkl";
  await withEnv({ CRM_API_KEY: secret }, () => {
    for (const pre of ["x", "xx", "clientid:"]) {
      const b = Buffer.from(pre + secret).toString("base64");
      assert.ok(!mask("blob " + b).includes(b), `base64 voi tien to ${JSON.stringify(pre)} lo`);
    }
  });
});

test("RM2-5 bi mat co ky tu khong ASCII bi \\uXXXX-escape (kieu .NET) trong chuoi JSON long bi che", async () => {
  const secret = "Mật-khẩu-bí-mật-1";
  await withEnv({ CRM_API_KEY: secret }, () => {
    const u = JSON.stringify(secret).slice(1, -1).replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    assert.ok(!mask("Message:" + u).includes(u));
  });
});

test("RM2-6 bi mat ngan hon 8 ky tu (vd mat khau 7 ky tu) khong bao gio duoc che theo gia tri", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "Abc@123" }, () => {
    assert.ok(!mask("Sai mat khau Abc@123 cho tai khoan").includes("Abc@123"));
  });
});

async function rawServer(bodyText) {
  const srv = http.createServer((q, r) => { r.setHeader("Content-Type", "text/plain"); r.end(bodyText); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) };
}

test("RM2-7 phan hoi khong-JSON bi cat o 20000 ky tu NGAY GIUA bi mat: phan dau bi mat khong duoc lo", async () => {
  const secret = "SECRETPREFIX-0123456789-tail";
  const body = "x".repeat(19990) + secret + "y".repeat(100);
  const s = await rawServer(body);
  try {
    await withEnv({ CRM_API_KEY: secret }, async () => {
      const r = await request("GET", s.url + "/x", { retry: false });
      const out = mask(JSON.stringify(r.data));
      assert.ok(!out.includes("SECRETPREF"), `lo prefix: ...${out.slice(19970, 20030)}`);
    });
  } finally { await s.close(); }
});

test("RM2-8 hoi quy: bi mat chu-so dang chuoi (khong phai thuan so) khong che nham so tien/ngay/ma thue", async () => {
  await withEnv({ MEINVOICE_PASSWORD: "Zx9!kLm2#Qw", AMISKT_ACCESS_CODE: "AC-9f3a7c21b8e4d" }, () => {
    const biz = '{"MST":"0101243150-198","Amount":1234567890,"Date":"2026-12-19","Inv":"1C26TAA00000123"}';
    assert.equal(mask(biz), biz);
  });
});

test("RM2-9 hoi quy: bien the thuong gap cua bi mat (tho, JSON 1-2 tang, URL, +, base64, base64url) van bi che", async () => {
  const secret = 'pa ss"wor\\d/+=9xZ';
  await withEnv({ CRM_API_KEY: secret }, () => {
    const forms = [secret, esc(secret, 1), esc(secret, 2), encodeURIComponent(secret), encodeURIComponent(secret).replace(/%20/g, "+"), Buffer.from(secret).toString("base64"), Buffer.from(secret).toString("base64url")];
    for (const f of forms) assert.ok(!mask("v=" + f + ";").includes(f), `lo dang ${f}`);
  });
});

test("RM2-10 mask() voi 200 bi mat dong + dau vao 3MB chay < 2s (khong tang theo so bien the)", async () => {
  const { registerSecret, unregisterSecret } = await import("../src/http.js");
  const regs = [];
  for (let i = 0; i < 200; i++) { const v = `dyn-secret-${String(i).padStart(4, "0")}-abcdefghij`; regs.push(v); registerSecret(v); }
  try {
    const big = "A".repeat(3 * 1024 * 1024);
    const t0 = Date.now();
    mask(big);
    const dt = Date.now() - t0;
    assert.ok(dt < 2000, `mask 3MB mat ${dt}ms`);
  } finally { for (const v of regs) unregisterSecret(v); }
});
