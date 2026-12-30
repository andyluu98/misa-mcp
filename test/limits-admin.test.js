// Lenh quan tri dat, bo gioi han kho, chi nhanh: tra ten va id that tu MISA (gia lap).
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll } from "./server-helpers.js";
import { misa, reply, A, B, C, CN1, CN2, g } from "./limits-fixture.js";

let S, run;
const WRAP = misa.wrap;
before(async () => { S = await startAll(); S.stub.reply = reply; ({ run } = await import("../src/admin.js")); });
after(async () => { await S?.close(); });
beforeEach(() => { misa.mode = "dung"; misa.wrap = WRAP; });
async function cmd(...argv) {
  const keep = process.stdout.write; let text = "";
  process.stdout.write = function (s, ...x) { if (typeof s !== "string") return keep.call(this, s, ...x); text += s; return true; }; // Buffer la khung bao cao cua chinh bo chay test
  try { return { code: await run(argv, S.store), text }; } catch (e) { return { code: 1, text, error: e.message }; } finally { process.stdout.write = keep; }
}
const gh = (id) => S.store.get(id).gioi_han;
const last = () => S.logs().filter((x) => x.su_kien === "quan_ly").at(-1);

test("kho: liet ke kho va chi nhanh, phong ban khong bi tinh la chi nhanh", async () => {
  const r = await cmd("kho");
  assert.equal(r.code, 0, r.error);
  for (const x of [A, B, C, CN1, CN2]) { assert.ok(r.text.includes(x.id)); assert.ok(r.text.includes(x.ten)); }
  assert.ok(!r.text.includes("Phòng kinh doanh"));
});
test("gioi-han: luu id, ma, ten that; ghi nhat ky cu va moi; lenh ke tiep cua nguoi do bi gioi han", async () => {
  const u = S.add("thu-kho", "Kho Một"), v = S.add("ke-toan-vien", "Kế Toán"), c = await S.connect(u.code);
  const r = await cmd("gioi-han", `${u.id},${v.id}`, "--kho", "kho_a,KHO_B", "--chi-nhanh", "CN1");
  assert.equal(r.code, 0, r.error); assert.match(r.text, /Còn dùng được: .*ct_kho/);
  for (const id of [u.id, v.id]) assert.deepEqual(gh(id), { san_pham: "AMISKT", kho: [A, B], chi_nhanh: [CN1] });
  const l = last(); assert.equal(l.viec, "gioi_han"); assert.equal(l.chi_tiet, "không giới hạn thành kho KHO_A, KHO_B; chi nhánh CN1"); assert.ok(JSON.stringify(l.moi).includes(A.id)); assert.ok(l.boi);
  assert.equal((await c.call("misa_read_endpoint", { id: "AMISKT:44", body: { stock_id: C.id } })).denied, true);
  assert.match((await cmd("ds")).text, /kho KHO_A, KHO_B; chi nhánh CN1/);
  assert.match((await cmd("xem", v.id)).text, /Giới hạn: kho KHO_A[^]*chỉ dùng được: .*cong_no/);
  assert.match((await cmd("ai-duoc", "ghi", "ct_kho")).text, new RegExp(`${u.id} .*chỉ trong kho KHO_A`));
  assert.ok(!(await cmd("ai-duoc", "ghi", "ct_thu_chi")).text.includes(v.id)); // vai tro cho phep nhung gioi han chan
  assert.match((await cmd("lich-su-quyen", u.id)).text, /gioi_han .*thành kho KHO_A/);
  assert.match((await cmd("nhat-ky", "--nguoi", u.id)).text, /giới hạn: kho KHO_A/);
  await c.close();
});
test("gioi-han: ma khong ton tai, thieu --kho, kho lech chi nhanh, ma trung, MISA loi thi khong doi gi", async () => {
  const u = S.add("thu-kho");
  for (const [re, ...a] of [[/không có kho "KHO_Z"/, "--kho", "KHO_A,KHO_Z"], [/--kho/], [/--kho/, "--chi-nhanh", "CN1"], [/kho/, "--kho", ","], [/thuộc chi nhánh khác/, "--kho", "KHO_C", "--chi-nhanh", "CN1"], [/không có chi nhánh "PKD"/, "--kho", "KHO_A", "--chi-nhanh", "PKD"], [/--chi-nhanh/, "--kho", "KHO_A", "--chi-nhanh", ""]]) {
    const r = await cmd("gioi-han", u.id, ...a); assert.equal(r.code, 1, a.join(" ")); assert.match(r.error, re);
  }
  assert.equal((await cmd("gioi-han", `${u.id},nv999`, "--kho", "KHO_A")).code, 1);
  for (const w of [() => ({ Success: false, ErrorMessage: "hong" }), () => ({ Success: true, Data: { x: 1 } }), () => "khong phai json", (l) => ({ Success: true, Data: [...l, ...(l.some((x) => x.stock_id) ? [{ stock_id: g(55), stock_code: "Kho_a", stock_name: "Khác" }] : [])] })]) {
    misa.wrap = w; const r = await cmd("gioi-han", u.id, "--kho", "KHO_A"); assert.equal(r.code, 1); assert.ok(r.error);
  }
  assert.equal("gioi_han" in S.store.get(u.id), false);
});
test("thu hep thi lam ngay; mo rong va bo gioi han phai xac nhan; dat lai duoc khi ban ghi hong", async () => {
  const u = S.add("thu-kho");
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A,KHO_B", "--chi-nhanh", CN1.id)).code, 0);
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A", "--chi-nhanh", "CN1")).code, 0);
  for (const a of [["--kho", "KHO_A,KHO_B", "--chi-nhanh", "CN1"], ["--kho", "KHO_A"], ["--kho", "KHO_A", "--chi-nhanh", "CN1,CN2"]]) {
    const r = await cmd("gioi-han", u.id, ...a); assert.equal(r.code, 2, a.join(" ")); assert.match(r.text, /RỘNG hơn[^]*CHƯA đổi gì/); assert.deepEqual(gh(u.id).kho, [A]);
  }
  assert.equal((await cmd("gioi-han", u.id, "--kho", B.id, "--xac-nhan")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [B] });
  const x = await cmd("bo-gioi-han", u.id); assert.equal(x.code, 2); assert.match(x.text, /TẤT CẢ kho/); assert.ok(gh(u.id));
  assert.equal((await cmd("bo-gioi-han", u.id, "--xac-nhan")).code, 0); assert.equal("gioi_han" in S.store.get(u.id), false);
  assert.equal(last().chi_tiet, "kho KHO_B thành không giới hạn");
  assert.equal((await cmd("bo-gioi-han", u.id, "--xac-nhan")).code, 1);
  S.store.edit(u.id, (y) => { y.gioi_han = { kho: [] }; });
  assert.match((await cmd("ds")).text, /GHI SAI/); assert.match((await cmd("xem", u.id)).text, /không dùng được hệ thống/); assert.match((await cmd("kiem-tra")).text, new RegExp(`đang bị chặn: ${u.id}`));
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A")).code, 2);
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A", "--xac-nhan")).code, 0);
});
test("them chi nhanh cho nguoi chi gioi han kho: la mo rong khi vai tro hoac quyen them co cong no, khong thi lam ngay", async () => {
  const a = S.add("ke-toan-vien"), b = S.add("thu-kho"), c = S.add("thu-kho");
  S.store.grant(c.id, { hanh_dong: "xem", nghiep_vu: "cong_no", het_han: new Date(Date.now() + 864e5).toISOString() });
  for (const u of [a, b, c]) assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A")).code, 0);
  for (const u of [a, c]) { const r = await cmd("gioi-han", u.id, "--kho", "KHO_A", "--chi-nhanh", "CN1"); assert.equal(r.code, 2); assert.match(r.text, /công nợ/); assert.equal(gh(u.id).chi_nhanh, undefined); }
  assert.equal((await cmd("gioi-han", b.id, "--kho", "KHO_A", "--chi-nhanh", "CN1")).code, 0);
  assert.equal((await cmd("gioi-han", a.id, "--kho", "KHO_A", "--chi-nhanh", "CN1", "--xac-nhan")).code, 0);
});
test("ban ghi co truong la: kiem-tra bao loi va neu ten truong; ds, ai-duoc khong coi la dang mo", async () => {
  const u = S.add("thu-kho"); S.store.edit(u.id, (x) => { x.gioihan = {}; });
  const r = await cmd("kiem-tra"); assert.equal(r.code, 1); assert.match(r.text, new RegExp(`CHƯA ĐẠT ${u.id} .*gioihan`));
  assert.match((await cmd("ds")).text, new RegExp(`${u.id} .*bị chặn`)); assert.ok(!(await cmd("ai-duoc", "ghi", "ct_kho")).text.includes(`${u.id} `));
  S.store.edit(u.id, (x) => { delete x.gioihan; });
});
test("doi vai tro, khoa, cap lai ma giu nguyen gioi han va noi ro", async () => {
  const u = S.add("thu-kho"); await cmd("gioi-han", u.id, "--kho", "KHO_A");
  const r = await cmd("doi-vai-tro", u.id, "ke-toan-truong");
  assert.match(r.text, /Giữ nguyên giới hạn: kho KHO_A/); assert.match(last().chi_tiet, /giữ giới hạn kho KHO_A/);
  await cmd("khoa", u.id); await cmd("mo-khoa", u.id, "--ma-moi"); await cmd("doi-ten", u.id, "Tên Khác");
  assert.deepEqual(gh(u.id).kho, [A]);
});
test("hai quan tri cung sua: lan luu sau khong de len thay doi vua co", () => {
  const u = S.add("thu-kho"), a = { san_pham: "AMISKT", kho: [A] };
  S.store.setLimit(u.id, a);
  assert.throws(() => S.store.setLimit(u.id, { ...a, kho: [B] }, undefined), /người khác sửa/); assert.deepEqual(gh(u.id), a);
  assert.throws(() => S.store.setLimit(u.id, { ...a, kho: [] }, a), /không hợp lệ/);
  assert.ok(fs.readFileSync(S.store.file, "utf8").includes(A.id));
});
