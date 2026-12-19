// Vong 2: cau hinh .env (khong doc ./.env cua cwd), MISA_ENV_FILE, export KEY=value, https bat buoc tru localhost, canh bao stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT } from "./helpers.js";

const CFG = pathToFileURL(path.join(ROOT, "src", "config.js")).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "misa-mcp-fix2-cfg-"));
const baseEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP };

function run(env, cwd = tmp) {
  const code = `const c = await import(${JSON.stringify(CFG)}); console.log(JSON.stringify({ write: c.allowWrite(), base: c.BASE, org: c.env("XLHD_ORGANIZATION_ID"), cid: c.env("AMISKT_CLIENT_ID") }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd, encoding: "utf8", env: { ...baseEnv, ...env }, timeout: 20000 });
  let out = null;
  try { out = JSON.parse(r.stdout.trim().split("\n").pop()); } catch { /* loi khoi dong */ }
  return { out, err: r.stderr, status: r.status };
}

test("RW2-1: ./.env o cwd KHONG duoc doc (khong bat che do ghi, khong doi MISA_BASE_URL)", () => {
  const cwd = fs.mkdtempSync(path.join(tmp, "cwd-"));
  fs.writeFileSync(path.join(cwd, ".env"), "MISA_ALLOW_WRITE=1\nMISA_BASE_URL=http://may-chu-la.example\nAMISKT_CLIENT_ID=from-cwd\n");
  const r = run({}, cwd);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.write, false);
  assert.equal(r.out.base, "https://developer.misa.vn/apis");
  assert.equal(r.out.cid, undefined);
  assert.ok(!/may-chu-la/.test(r.err));
});

test("MISA_ENV_FILE duoc doc; 'export KEY=value', dau nhay, chu thich cuoi dong; bien moi truong thang tep", () => {
  const f = path.join(tmp, "a.env");
  fs.writeFileSync(f, "# c\nexport MISA_ALLOW_WRITE=1\nexport  XLHD_ORGANIZATION_ID = \"org # 1\"\nAMISKT_CLIENT_ID=abc # ghi chu\n");
  const r = run({ MISA_ENV_FILE: f });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.write, true);
  assert.equal(r.out.org, "org # 1");
  assert.equal(r.out.cid, "abc");
  const r2 = run({ MISA_ENV_FILE: f, MISA_ALLOW_WRITE: "0" });
  assert.equal(r2.out.write, false);
});

test("MISA_ENV_FILE dat nhung khong ton tai: canh bao 1 dong tren stderr, van chay", () => {
  const r = run({ MISA_ENV_FILE: path.join(tmp, "khong-co.env") });
  assert.equal(r.status, 0);
  assert.match(r.err, /MISA_ENV_FILE.*không tìm thấy/);
  assert.equal(r.out.write, false);
});

test("MISA_BASE_URL: http chi duoc o localhost/127.0.0.1/[::1]; host khac http bi tu choi; https cho phep", () => {
  for (const ok of ["http://localhost:9/x", "http://127.0.0.1:8080", "http://[::1]:3000", "https://staging.example.com/apis"]) {
    const r = run({ MISA_BASE_URL: ok });
    assert.equal(r.status, 0, `${ok}: ${r.err}`);
    assert.equal(r.out.base, ok);
    assert.match(r.err, /MISA_BASE_URL khác mặc định/, "canh bao khi khac mac dinh");
  }
  for (const bad of ["http://may-chu-la.example/apis", "ftp://x.example", "http://127.0.0.1.evil.com", "khong-phai-url", "https://user:pw@x.example"]) {
    const r = run({ MISA_BASE_URL: bad });
    assert.notEqual(r.status, 0, bad);
    assert.match(r.err, /MISA_BASE_URL/);
  }
});

test("MISA_BASE_URL mac dinh: khong canh bao", () => {
  const r = run({});
  assert.equal(r.status, 0);
  assert.ok(!/khác mặc định/.test(r.err));
});

test("MISA_BASE_URL trong MISA_ENV_FILE tin cay cung bi kiem tra https", () => {
  const f = path.join(tmp, "b.env");
  fs.writeFileSync(f, "MISA_BASE_URL=http://khong-an-toan.example\n");
  assert.notEqual(run({ MISA_ENV_FILE: f }).status, 0);
});
