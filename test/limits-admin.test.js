// Lenh quan tri dat, bo gioi han kho, chi nhanh: tra ten va id that tu MISA (gia lap).
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startAll } from "./server-helpers.js";
import { crm, crmReply, resetCrm, AN, BINH, K1, K2 } from "./crm-fixture.js";
import { misa, reply, A, B, C, CN1, CN2, g } from "./limits-fixture.js";

let S, run;
const WRAP = misa.wrap;
before(async () => { S = await startAll(); S.stub.reply = (u, b, m) => crmReply(u, b, m) ?? reply(u, b); ({ run } = await import("../src/admin.js")); });
after(async () => { await S?.close(); });
beforeEach(() => { resetCrm(); misa.mode = "dung"; misa.wrap = WRAP; });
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
  assert.match((await cmd("ai-duoc", "ghi", "ct_thu_chi")).text, new RegExp(`${v.id} .*chỉ trong kho KHO_A`)); assert.ok(!(await cmd("ai-duoc", "ghi", "hoa_don")).text.includes(v.id)); // vai tro cho phep nhung gioi han chan
  assert.match((await cmd("lich-su-quyen", u.id)).text, /gioi_han .*thành kho KHO_A/);
  assert.match((await cmd("nhat-ky", "--nguoi", u.id)).text, /giới hạn: kho KHO_A/);
  await c.close();
});
test("gioi-han: ma khong ton tai, thieu --kho, kho lech chi nhanh, ma trung, MISA loi thi khong doi gi", async () => {
  const u = S.add("thu-kho");
  for (const [re, ...a] of [[/không có kho "KHO_Z"/, "--kho", "KHO_A,KHO_Z"], [/--kho/], [/chỉ dùng kèm --kho/, "--chi-nhanh", "CN1"], [/chỉ dùng kèm --kho/, "--cho-xem", "cong_no", "--xac-nhan"], [/không nhận "ton_kho"/, "--kho", "KHO_A", "--cho-xem", "ton_kho"], [/không nhận "ct_kho"/, "--kho", "KHO_A", "--cho-xem", "ct_kho"], [/--phu-trach/, "--phu-trach", "  "], [/không còn giới hạn nào/, "--kho", "khong"], [/không có kho CRM/, "--kho-crm", "X"], [/kho/, "--kho", ","], [/thuộc chi nhánh khác/, "--kho", "KHO_C", "--chi-nhanh", "CN1"], [/không có chi nhánh "PKD"/, "--kho", "KHO_A", "--chi-nhanh", "PKD"], [/--chi-nhanh/, "--kho", "KHO_A", "--chi-nhanh", ""]]) {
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
  for (const a of [["--kho", "KHO_A,KHO_B", "--chi-nhanh", "CN1"], ["--chi-nhanh", "khong"], ["--kho", "KHO_A", "--chi-nhanh", "CN1,CN2"]]) {
    const r = await cmd("gioi-han", u.id, ...a); assert.equal(r.code, 2, a.join(" ")); assert.match(r.text, /RỘNG hơn[^]*CHƯA đổi gì/); assert.deepEqual(gh(u.id).kho, [A]);
  }
  assert.equal((await cmd("gioi-han", u.id, "--kho", B.id, "--xac-nhan")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [B], chi_nhanh: [CN1] }); // phan khong neu thi giu nguyen
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_C", "--xac-nhan")).code, 1); // lech voi chi nhanh dang giu
  assert.equal((await cmd("gioi-han", u.id, "--chi-nhanh", "khong", "--xac-nhan")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [B] });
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
  for (const u of [a, c]) { const r = await cmd("gioi-han", u.id, "--kho", "KHO_A", "--chi-nhanh", "CN1"); assert.equal(r.code, 2); assert.match(r.text, /Sẽ dùng thêm được: xem cong_no/); assert.equal(gh(u.id).chi_nhanh, undefined); }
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

test("--phu-trach: lay dung cach viet tren CRM, canh bao trung ten va ten la; them ten, bo phan phu trach la mo rong; giu nguyen phan kho", async () => {
  const u = S.add("kinh-doanh");
  const ten = ["--phu-trach", " nguyễn  văn AN , Tên Lạ"], la = await cmd("gioi-han", u.id, ...ten); assert.equal(la.code, 2); assert.match(la.text, /chưa đối chiếu được với CRM/); assert.equal(gh(u.id), undefined);
  const r = await cmd("gioi-han", u.id, ...ten, "--xac-nhan");
  assert.equal(r.code, 0, r.error); assert.deepEqual(gh(u.id), { phu_trach: [AN, "Tên Lạ"] }); assert.match(r.text, /chưa thấy tên này[^\n]*: Tên Lạ\./); assert.match(r.text, /trùng tên thì thấy dữ liệu của nhau/);
  assert.match((await cmd("ds")).text, new RegExp(`CRM do ${AN}, Tên Lạ phụ trách`)); assert.match((await cmd("xem", u.id)).text, /chỉ dùng được: .*crm_khach_hang/);
  assert.equal((await cmd("gioi-han", u.id, "--phu-trach", AN)).code, 0); // bot ten
  for (const a of [`${AN},${BINH}`, BINH]) { assert.equal((await cmd("gioi-han", u.id, "--phu-trach", a)).code, 2, a); assert.deepEqual(gh(u.id).phu_trach, [AN]); }
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [A], phu_trach: [AN] });
  assert.equal((await cmd("gioi-han", u.id, "--kho", "khong")).code, 2); // bo gioi han kho
  assert.equal((await cmd("gioi-han", u.id, "--phu-trach", "khong")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [A] }); // con kho nen CRM bi chan han
  assert.equal((await cmd("gioi-han", u.id, "--phu-trach", AN)).code, 2); // mo lai CRM cho nguoi dang gioi han kho
  for (const a of [`${AN}\u200b`, ","]) assert.equal((await cmd("gioi-han", u.id, "--phu-trach", a, "--xac-nhan")).code, 1);
  const v = S.add("kinh-doanh"), w = await cmd("gioi-han", `${u.id},${v.id}`, "--phu-trach", BINH, "--xac-nhan"); assert.equal(w.code, 0, w.error);
  assert.deepEqual([gh(u.id), gh(v.id)], [{ san_pham: "AMISKT", kho: [A], phu_trach: [BINH] }, { phu_trach: [BINH] }]); assert.ok(JSON.stringify(last().moi).includes(BINH));
  assert.match((await cmd("bo-gioi-han", v.id)).text, /khách hàng/);
});
test("--cho-xem: luon can xac nhan ke ca lan dat dau; noi ro ca cong ty; hien o ds, xem, kiem-tra", async () => {
  const u = S.add("ke-toan-vien"), t = S.add("thu-kho"), a = ["--kho", "KHO_A", "--cho-xem", "doi_tuong,cong_no"];
  const r = await cmd("gioi-han", u.id, ...a); assert.equal(r.code, 2); assert.match(r.text, /sẽ thấy số liệu của CẢ CÔNG TY về: Đối tượng AMIS.*Công nợ/); assert.equal(gh(u.id), undefined);
  assert.equal((await cmd("gioi-han", u.id, ...a, "--xac-nhan")).code, 0); assert.deepEqual(gh(u.id).cho_xem, ["doi_tuong", "cong_no"]);
  assert.match((await cmd("ds")).text, /xem CẢ CÔNG TY: doi_tuong, cong_no/); assert.match((await cmd("kiem-tra")).text, new RegExp(`CẢ CÔNG TY: .*${u.id} \\(doi_tuong, cong_no\\)`));
  assert.match((await cmd("gioi-han", t.id, ...a)).text, /vai trò của .* chưa có quyền xem doi_tuong, cong_no/);
  assert.equal((await cmd("gioi-han", u.id, "--cho-xem", "cong_no")).code, 0); assert.equal((await cmd("gioi-han", u.id, "--cho-xem", "khong")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [A] });
});
test("--kho-crm: ma, id tra tu CRM; lenh kho liet ke ca kho CRM; CRM khong doc duoc thi khong doi gi", async () => {
  const u = S.add("thu-kho");
  const k = await cmd("kho"); assert.equal(k.code, 0, k.error); for (const x of [K1, K2, A]) assert.ok(k.text.includes(x.id));
  assert.equal((await cmd("gioi-han", u.id, "--kho", "KHO_A", "--kho-crm", "crm_1")).code, 0); assert.deepEqual(gh(u.id), { san_pham: "AMISKT", kho: [A], kho_crm: [K1] });
  assert.equal((await cmd("gioi-han", u.id, "--kho-crm", K2.id)).code, 2);
  crm.wrap = () => ({ success: false }); const r = await cmd("gioi-han", u.id, "--kho-crm", "CRM_2", "--xac-nhan"); assert.equal(r.code, 1); assert.match(r.error, /Không đọc hết được/); assert.deepEqual(gh(u.id).kho_crm, [K1]);
  assert.match((await cmd("kho")).text, /KHO_A[^]*Không đọc hết được/);
});
test("thu-ket-noi: noi CRM co tra owner_name khong va liet ke ten", async () => {
  crm.rows.Contacts = [{ id: 1, x: 1 }]; crm.rows.SaleOrders = [];
  const { text } = await cmd("thu-ket-noi");
  assert.match(text, new RegExp(`Khách hàng: 100/100 dòng đầu có owner_name[^]*"${BINH}", "${AN}"|Khách hàng: 200/200 dòng đầu có owner_name[^]*"${BINH}", "${AN}"`)); assert.match(text, /Liên hệ: 0\/1 dòng đầu.*không hiện/); assert.match(text, /Đơn hàng: chưa có dòng nào/);
});
