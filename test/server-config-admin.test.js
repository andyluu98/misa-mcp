// Cau hinh may chu, gioi han lenh theo nguoi, lenh quan ly.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { startAll, freePort } from "./server-helpers.js";
import { ROOT, NO_ENV_FILE } from "./helpers.js";

let S, dir;
before(async () => { S = await startAll({ cfg: { perMinute: 5 } }); dir = fs.mkdtempSync(path.join(os.tmpdir(), "misa-mcp-ql-")); });
after(async () => { await S?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const base = () => ({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, MISA_ENV_FILE: NO_ENV_FILE, MISA_DATA_DIR: dir });
const cli = (...a) => spawnSync(process.execPath, ["src/admin.js", ...a], { cwd: ROOT, env: { ...base(), MISA_PUBLIC_URL: "https://misa.congty.vn" }, encoding: "utf8" });

test("cau hinh sai thi khong khoi dong", () => {
  for (const [k, v] of [["MISA_PUBLIC_URL", ""], ["MISA_PUBLIC_URL", "http://misa.congty.vn"], ["MISA_PUBLIC_URL", "https://misa.congty.vn/abc"], ["MISA_HOST", "0.0.0.0"], ["MISA_PORT", "abc"], ["MISA_OAUTH_REDIRECTS", "http://evil.example/cb"], ["MISA_CALLS_PER_MINUTE", "0"]]) {
    const r = spawnSync(process.execPath, ["src/http-server.js"], { cwd: ROOT, env: { ...base(), MISA_PUBLIC_URL: "https://misa.congty.vn", [k]: v }, encoding: "utf8", timeout: 10000 });
    assert.equal(r.status, 1, `${k}=${v}: ${r.stderr}`);
    assert.match(r.stderr, /LỖI/);
  }
});
test("chay that nhu dich vu: khoi dong duoc, /healthz tra loi", async () => {
  const port = await freePort();
  const p = spawn(process.execPath, ["src/http-server.js"], { cwd: ROOT, env: { ...base(), MISA_PUBLIC_URL: "https://misa.congty.vn", MISA_PORT: String(port) } });
  try {
    await new Promise((ok, bad) => { p.stderr.on("data", (d) => /Máy chủ chạy tại/.test(d) && ok()); p.on("exit", (c) => bad(new Error(`thoat ${c}`))); });
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/healthz`)).json(), { ok: true });
  } finally { p.kill(); }
});
test("qua so lenh moi phut: nguoi do bi cham lai, nguoi khac khong anh huong", async () => {
  const a = S.add("thu-kho"), b = S.add("thu-kho");
  const c = await S.connect(a.code).catch(() => null);
  const st = [];
  for (let i = 0; i < 8; i++) st.push((await fetch(`${S.url}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${a.code}`, "Content-Type": "application/json" }, body: "{}" })).status);
  assert.equal(st.at(-1), 429);
  assert.notEqual((await fetch(`${S.url}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${b.code}`, "Content-Type": "application/json" }, body: "{}" })).status, 429);
  await c?.close().catch(() => {});
});
test("quan ly: them, danh sach, doi vai tro, khoa, cap lai ma, nhat ky", () => {
  const r = cli("them", "Nguyễn Văn A", "--vai-tro", "thu-kho");
  assert.equal(r.status, 0, r.stderr);
  const code = /misa_nv001_[\w-]{43}/.exec(r.stdout)[0];
  assert.match(r.stdout, /https:\/\/misa\.congty\.vn\/mcp/);
  assert.match(cli("ds").stdout, /nv001\s+Nguyễn Văn A\s+thu-kho/);
  assert.ok(!cli("ds").stdout.includes(code));
  assert.equal(cli("doi-vai-tro", "nv001", "ke-toan-vien").status, 0);
  assert.equal(cli("khoa", "nv001").status, 0);
  assert.match(cli("ds").stdout, /đã khóa/);
  assert.equal(cli("mo-khoa", "nv001").status, 0);
  assert.notEqual(/misa_nv001_[\w-]{43}/.exec(cli("cap-lai-ma", "nv001").stdout)[0], code);
  const l = cli("nhat-ky").stdout;
  for (const v of ["them", "doi_vai_tro", "khoa", "mo_khoa", "cap_lai_ma"]) assert.ok(l.includes(v), v);
  assert.equal(cli("ngat-tat-ca").status, 0);
  assert.match(cli("ds").stdout, /NGẮT TOÀN BỘ/);
  assert.equal(cli("mo-tat-ca").status, 0);
});
test("quan ly: tham so sai thi bao loi, khong doi gi", () => {
  const f = path.join(dir, "nhan-vien.json"), truoc = fs.readFileSync(f, "utf8");
  for (const a of [["them", "B", "--vai-tro", "khong-co"], ["them", "B"], ["them", "Nguyễn", "Văn", "B", "--vai-tro", "thu-kho"], ["khoa", "nv999"], ["khoa"], ["doi-vai-tro", "nv001", "constructor"], ["cap-lai-ma", "nv001", "--ngay", "9999"], ["xyz"], ["nhat-ky", "--ngay", "../../x"]]) {
    const r = cli(...a);
    assert.equal(r.status, 1, a.join(" "));
    assert.match(r.stderr, /LỖI/);
  }
  assert.equal(fs.readFileSync(f, "utf8"), truoc);
});
test("sua vai tro: xuat mau, tep sai thi kiem-tra bao chua dat, tep dung thi dung ngay", () => {
  const f = path.join(dir, "vai-tro.json"), v = JSON.parse(cli("xuat-vai-tro").stdout);
  fs.writeFileSync(f, "{hong");
  assert.equal(cli("kiem-tra").status, 1);
  v["truong-phong-kho"] = { ten: "Trưởng phòng kho", xem: ["kho", "ton_kho", "cong_no"], ghi: ["ct_kho"], xoa: [] };
  fs.writeFileSync(f, JSON.stringify(v));
  assert.equal(cli("doi-vai-tro", "nv001", "truong-phong-kho").status, 0);
  assert.equal(cli("kiem-tra").status, 0, cli("kiem-tra").stdout);
  // Tep vai tro rieng bien mat: chan tat ca, khong tu quay ve vai tro mau
  fs.renameSync(f, f + ".giu");
  assert.match(cli("kiem-tra").stdout, /CHƯA ĐẠT .*Không thấy tệp vai trò riêng/);
  assert.equal(cli("dung-vai-tro-mau", "--xac-nhan").status, 1); // nv001 dang giu vai tro rieng: phai chuyen truoc
  fs.renameSync(f + ".giu", f);
  assert.equal(cli("doi-vai-tro", "nv001", "thu-kho").status, 0);
  assert.equal(cli("dung-vai-tro-mau").status, 2); // chua xac nhan thi chua lam
  assert.equal(cli("dung-vai-tro-mau", "--xac-nhan").status, 0);
  assert.equal(cli("vai-tro").status, 0);
  assert.equal(fs.existsSync(f), false);
  assert.ok(fs.readdirSync(path.join(dir, "vai-tro-cu")).length >= 1);
});
test("khoa ghi bi bo lai khong chan lenh khoa khan cap", () => {
  const k = path.join(dir, ".khoa-ghi");
  fs.writeFileSync(k, "");
  fs.utimesSync(k, new Date(Date.now() - 60e3), new Date(Date.now() - 60e3));
  assert.equal(cli("khoa", "nv001").status, 0);
  assert.equal(cli("mo-khoa", "nv001").status, 0);
});
test("dong nhat ky hong van hien ra, khong lam sap lenh xem", () => {
  const f = fs.readdirSync(path.join(dir, "nhat-ky")).map((x) => path.join(dir, "nhat-ky", x)).at(-1);
  fs.appendFileSync(f, '{hong\n{"luc":"x"}\n');
  const r = cli("nhat-ky", "--nguoi", "nv001", "--ngay", path.basename(f, ".jsonl"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/DÒNG HỎNG/g).length, 2);
});
test("hai lenh quan ly chay cung luc khong mat ban ghi", async () => {
  const n = 6;
  await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, bad) => spawn(process.execPath, ["src/admin.js", "them", `Song song ${i}`, "--vai-tro", "thu-kho"], { cwd: ROOT, env: base() }).on("exit", (c) => (c === 0 ? ok() : bad(new Error("loi")))))));
  const d = JSON.parse(fs.readFileSync(path.join(dir, "nhan-vien.json"), "utf8")).nhan_vien;
  assert.equal(d.filter((u) => u.ten.startsWith("Song song")).length, n);
  assert.equal(new Set(d.map((u) => u.id)).size, d.length);
});
