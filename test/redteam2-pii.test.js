// RED TEAM vong 2 (PII): cay lam viec, lich su git, va scripts/_anonymize.py. Offline (chi doc repo + chay python cuc bo).
// Test PASS = an toan (hoi quy). Test `todo` = LO HONG/ro ri that su da tai hien.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ROOT } from "./helpers.js";
import { findHashed } from "./pii-hash.js";

const git = (...a) => { try { return execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
const hasGit = git("rev-parse", "--is-inside-work-tree")?.trim() === "true";
const tracked = hasGit ? git("ls-files").split(/\r?\n/).filter(Boolean) : [];
const TEXT = tracked.filter((f) => !/\.(png|jpg|ico|lock)$/.test(f) && f !== "package-lock.json");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const PERSONAL_MAIL = /[A-Za-z0-9._%+-]+@(?:gmail|yahoo|yopmail|outlook|hotmail|icloud|live)\.[a-z.]+/gi;
const ANY_MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const VN_MOBILE = /(?<![\dA-Za-z])(?:\+84|0)(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)\d{7}(?!\d)/g;
const KNOWN_FAKE_PHONE = new Set(["0900000000"]);

test("RP2-1 cay lam viec: khong con email ca nhan (gmail/yahoo/yopmail...) trong file duoc git theo doi", { skip: !hasGit }, () => {
  const bad = [];
  // Thu muc test/ chua du lieu GIA co chu dich (mau thu bo an danh), khong tinh.
  for (const f of TEXT.filter((x) => !x.startsWith("test/"))) for (const m of read(f).match(PERSONAL_MAIL) || []) bad.push(`${f}: ${m}`);
  assert.deepEqual(bad, []);
});

test("RP2-2 cay lam viec: moi email con lai la example.com (hoac ten mien MISA da duyet)", { skip: !hasGit }, () => {
  const ok = /^user@example\.com|@example\.com$|@misa\.com\.vn$/i; // 'user@example.comNguy...' la an danh dinh dang XML dinh lien ten
  const bad = [];
  for (const f of TEXT.filter((x) => !x.startsWith("test/"))) for (const m of read(f).match(ANY_MAIL) || []) if (!ok.test(m) && !/^CK0101243150/.test(m) && !/@(?:modelcontextprotocol|types)\b/.test(m)) bad.push(`${f}: ${m}`);
  assert.deepEqual([...new Set(bad)], []);
});

test("RP2-3 cay lam viec: khong con SDT di dong VN that (chi 0900000000 gia)", { skip: !hasGit }, () => {
  const bad = [];
  for (const f of TEXT) { if (f === "scripts/_anonymize.py" || f.startsWith("test/")) continue; for (const m of read(f).match(VN_MOBILE) || []) if (!KNOWN_FAKE_PHONE.has(m)) bad.push(`${f}: ${m}`); }
  // loai bo ma so thue/ma hang tinh co (ma so thue 10 chu so bat dau 0101... khong phai SDT): chi tinh khi khong nam trong chuoi so dai hon
  assert.deepEqual([...new Set(bad)], []);
});

test("RP2-4 cay lam viec: khong con ten nguoi that trong du lieu mau (receiver/signedBy/nguoi ban)", { skip: !hasGit }, () => {
  // 3 ten nguoi that tung co trong du lieu mau; luu bang ma bam de file test khong chua lai ten.
  const NAME_HASHES = ["c647e24c2dc04c19", "d759fea6a87952d8", "c547e8538af69ae9"];
  const bad = [];
  for (const f of TEXT) for (const h of findHashed(read(f), NAME_HASHES)) bad.push(`${f}: ${h}`);
  assert.deepEqual(bad, []);
});

// Lich su da duoc viet lai (12/2026): chi kiem nhanh main (nhanh duoc day len repo cong khai).
// Nhanh sao luu lich su cu chi nam tren may, khong day len.
test("RP2-5 LICH SU git cua ban dang dung (repo PUBLIC): khong commit nao chua email ca nhan that", { skip: !hasGit }, () => {
  const commits = git("rev-list", "HEAD").split(/\s+/).filter(Boolean);
  const bad = new Set();
  for (const c of commits) {
    // Bo qua test/ (du lieu gia co chu dich de thu bo an danh).
    const out = git("grep", "-I", "-h", "-o", "-E", "[A-Za-z0-9._%+-]+@(gmail|yahoo|yopmail|outlook|hotmail)\\.com", c, "--", ".", ":!test") || "";
    for (const l of out.split(/\r?\n/).filter(Boolean)) bad.add(`${c.slice(0, 7)}: ${l}`);
  }
  assert.deepEqual([...bad], []);
});

test("RP2-6 .gitignore chan .env, khoa, chung chi; .env.example khong co gia tri that", { skip: !hasGit }, () => {
  const gi = read(".gitignore");
  for (const p of [".env", "*.pem", "*.key", "node_modules/"]) assert.ok(gi.split(/\r?\n/).includes(p), p);
  const ex = read(".env.example").split(/\r?\n/).filter((l) => /^[A-Z_]+=./.test(l) && !l.startsWith("#"));
  for (const l of ex) assert.ok(/^(MISA_ALLOW_WRITE=0|CRM_AUTH_SCHEME=Bearer)$/.test(l), `gia tri trong .env.example: ${l}`);
  assert.ok(!tracked.some((f) => /(^|\/)\.env$|\.pem$|\.key$/.test(f)));
});

// ------------------------------------------------------------------ _anonymize.py
const py = (() => { for (const c of ["python", "python3", "py"]) { const r = spawnSync(c, ["-V"], { encoding: "utf8" }); if (r.status === 0) return c; } return null; })();
function anonymize(inputs) {
  const code = "import sys,json; sys.path.insert(0, sys.argv[1]); from _anonymize import anonymize_text as a; print(json.dumps([a(x) for x in json.load(sys.stdin)], ensure_ascii=False))";
  const r = spawnSync(py, ["-X", "utf8", "-c", code, path.join(ROOT, "scripts")], { input: JSON.stringify(inputs), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const skipPy = { skip: !py && "khong co python" };

test("RP2-7 anonymize: dinh dang SDT/email/GUID thong thuong duoc an danh (hoi quy)", skipPy, () => {
  const cases = [["LH +84912345678", "0900000000"], ["+84 0912345678", "0900000000"], ['"phone":"0912345678"', "0900000000"], ["a.b@mail.com", "user@example.com"], ["x@hust.edu.vn", "user@example.com"], ["3f2504e0-4f89-11d3-9a0c-0305e82c3301", "00000000-0000-4000-8000-"], ['"Password":"abc123"', "<password>"]];
  const out = anonymize(cases.map((c) => c[0]));
  cases.forEach((c, i) => assert.ok(out[i].includes(c[1]), `${c[0]} => ${out[i]}`));
});

// Moi mau: [ten, dau vao, chuoi PII khong duoc con trong dau ra]
const MISSES = [
  ["SDT +84 co dau cach", "LH +84 912 345 678", "912 345 678"],
  ["SDT 84 khong dau +", "LH 84912345678", "84912345678"],
  ["SDT (+84)", "(+84) 912345678", "912345678"],
  ["SDT cham 0912.345.678", "SDT 0912.345.678", "0912.345.678"],
  ["SDT gach 0912-345-678", "SDT 0912-345-678", "0912-345-678"],
  ["SDT cach 0912 345 678", "SDT 0912 345 678", "0912 345 678"],
  ["SDT ban 024 3862 1234", "DT 024 3862 1234", "3862 1234"],
  ["email .io", "huy@startup.io", "huy@startup.io"],
  ["email .info", "a@x.info", "a@x.info"],
  ["email hoa", "NGUYEN.VAN@GMAIL.COM", "NGUYEN.VAN@GMAIL.COM"],
  ["email local-part dai > 30", "nguyen.van.an.hoang.minh.quang.2024@gmail.com", "nguye"],
  ["email mien bat dau bang TLD (company.com.vn)", "a.b@mail.sub.company.com.vn", "pany.com.vn"],
  ["CCCD 12 so", '"identity_number":"001201012345"', "001201012345"],
  ["CCCD ghi chu", "CCCD: 079201012345", "079201012345"],
  ["CMND 9 so", "CMND 025123456", "025123456"],
  ["so tai khoan ngan hang", '"bank_account_number":"19036789012345"', "19036789012345"],
  ["STK 13 so", "STK 0451000123456 Vietcombank", "0451000123456"],
  ["MST ben thu ba", '"account_object_tax_code":"0312345678"', "0312345678"],
  ["MST chi nhanh", "MST 0312345678-001", "0312345678-001"],
  ["ten nguoi (contact_name)", '"contact_name":"Lê Hoàng Nam"', "Lê Hoàng Nam"],
  ["ten nguoi (receiver)", '"receiver":"Phạm Thị Hồng"', "Phạm Thị Hồng"],
  ["dia chi khoa khac ('address')", '"address":"số 1 Trần Phú, Ba Đình"', "Trần Phú"],
  ["access_code that", '"access_code":"XYZ-REAL-CODE-77"', "XYZ-REAL-CODE-77"],
  ["access_token that", '"access_token":"abcdefghijklmnopqrstuvwxyz0123456789"', "abcdefghijklmnopqrstuvwxyz0123456789"],
  ["JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk", "eyJhbGciOiJIUzI1NiJ9"],
];
for (const [name, input, pii] of MISSES) {
  test(`RP2-8 anonymize bo sot: ${name}`, skipPy, () => {
    const [out] = anonymize([input]);
    assert.ok(!out.includes(pii), `${input} => ${out}`);
  });
}

test("RP2-9 anonymize idempotent: chay lai tren du lieu da an danh khong doi gi", skipPy, () => {
  const samples = ['"phone":"0912345678"', "a.b@mail.com", '"account_object_address":"12 Ngõ 5"'];
  const once = anonymize(samples);
  assert.deepEqual(anonymize(once), once);
});
