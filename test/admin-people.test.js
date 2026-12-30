// Quan ly nhan su va vai tro: quyen them co han, sua vai tro an toan, tra cuu, thao tac hang loat.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, NO_ENV_FILE } from "./helpers.js";
process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { run, parseCsv } = await import("../src/admin.js");
const { UserStore, Principal } = await import("../src/users.js");
const { DEFAULT_ROLES, effectiveRole, roleWarnings, parseRoles, duplicateKey, hasApi, SCOPES } = await import("../src/permissions.js");

const dirs = [];
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "misa-mcp-ns-")); dirs.push(d); return new UserStore(d); };
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
// Chay lenh trong tien trinh, hung man hinh.
function cmd(store, ...argv) {
  const keep = process.stdout.write;
  let text = "";
  process.stdout.write = (s) => { text += s; return true; };
  try { return { code: run(argv, store), text }; } catch (e) { return { code: 1, text, error: e.message }; } finally { process.stdout.write = keep; }
}
const year = () => new Date(Date.now() + 86400e3).toISOString();
const can = (s, id, h, n) => { const r = new Principal(s, id).role(); return r[h].includes(n) || (h === "xem" && r.xem.includes("*")); };

test("cap quyen rieng mot nguoi: chi nguoi do co, dong nghiep cung vai tro khong co, het han thi mat", () => {
  const s = fresh();
  const [a, b] = s.addMany([{ ten: "A", vai_tro: "ke-toan-vien", het_han: year() }, { ten: "B", vai_tro: "ke-toan-vien", het_han: year() }]);
  assert.equal(cmd(s, "cap-quyen", a.id, "ghi", "hoa_don_phat_hanh", "--ngay", "7").code, 2); // quyen quan trong: phai xac nhan
  assert.equal(can(s, a.id, "ghi", "hoa_don_phat_hanh"), false);
  assert.equal(cmd(s, "cap-quyen", a.id, "ghi", "hoa_don_phat_hanh", "--ngay", "7", "--xac-nhan").code, 0);
  assert.equal(can(s, a.id, "ghi", "hoa_don_phat_hanh"), true);
  assert.equal(can(s, b.id, "ghi", "hoa_don_phat_hanh"), false);
  assert.match(cmd(s, "ai-duoc", "ghi", "hoa_don_phat_hanh").text, /nv001 A: quyền thêm đến hết/);
  assert.ok(!cmd(s, "ai-duoc", "ghi", "hoa_don_phat_hanh").text.includes("nv002"));
  const u = s.get(a.id);
  assert.ok(!effectiveRole(u, s.roles(), Date.now() + 9 * 86400e3).ghi.includes("hoa_don_phat_hanh"));
  assert.ok(new Principal(s, a.id).describe().quyen_them_tam_thoi[0].includes("Phát hành"));
  assert.equal(cmd(s, "thu-quyen", a.id, "ghi", "hoa_don_phat_hanh").code, 0);
  assert.equal(can(s, a.id, "ghi", "hoa_don_phat_hanh"), false);
});
test("quyen them: bat buoc co han, khong nhan '*', khong nhan quyen vo tac dung, khong cap cai da co", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "thu-kho", het_han: year() });
  for (const a of [["nv001", "ghi", "ct_khac"], ["nv001", "xem", "*", "--ngay", "3"], ["nv001", "xem", "ct_kho", "--ngay", "3"], ["nv001", "ghi", "ct_kho", "--ngay", "3"], ["nv001", "ghi", "ct_khac", "--ngay", "367"], ["nv001", "ghi", "ct_khac", "--ngay", "0"], ["nv009", "ghi", "ct_khac", "--ngay", "3"], ["nv001,nv009", "ghi", "ct_khac", "--ngay", "3"], ["nv001", "sua", "ct_khac", "--ngay", "3"]]) {
    const r = cmd(s, "cap-quyen", ...a);
    assert.equal(r.code, 1, a.join(" ")); assert.ok(r.error);
  }
  assert.equal(s.get("nv001").quyen_them, undefined);
});
test("doi vai tro thi quyen them mat, ke ca khi doi nguoc lai; quyen them khong tat an gia", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "thu-kho", het_han: year() });
  cmd(s, "cap-quyen", "nv001", "xem", "hoa_don_dau_vao", "--ngay", "9");
  assert.equal(new Principal(s, "nv001").role().an_gia, true);
  assert.equal(new Principal(s, "nv001").filters("MEINVOICEBOT").gia, true);
  cmd(s, "doi-vai-tro", "nv001", "kinh-doanh"); cmd(s, "doi-vai-tro", "nv001", "thu-kho");
  assert.equal(can(s, "nv001", "xem", "hoa_don_dau_vao"), false);
});
test("ban ghi quyen them hong hoac bi sua tay: chi hep lai, khong mo rong, khong lam sap ca cong ty", () => {
  const roles = DEFAULT_ROLES, base = { id: "a", vai_tro: "thu-kho" }, h = year();
  const same = effectiveRole(base, roles);
  assert.deepEqual({ ...same }, { ...roles["thu-kho"] });
  for (const q of ["x", 5, {}, [null], [{ hanh_dong: "xem", nghiep_vu: "*", cho_vai_tro: "thu-kho", het_han: h }], [{ hanh_dong: "an_gia", nghiep_vu: "cong_no", cho_vai_tro: "thu-kho", het_han: h }], [{ hanh_dong: "constructor", nghiep_vu: "cong_no", cho_vai_tro: "thu-kho", het_han: h }],
    [{ hanh_dong: "xem", nghiep_vu: "cong_no", cho_vai_tro: "ke-toan-vien", het_han: h }], [{ hanh_dong: "xem", nghiep_vu: "cong_no", cho_vai_tro: "thu-kho" }], [{ hanh_dong: "xem", nghiep_vu: "cong_no", cho_vai_tro: "thu-kho", het_han: "mai" }], [{ hanh_dong: "xem", nghiep_vu: "__proto__", cho_vai_tro: "thu-kho", het_han: h }]]) assert.deepEqual(effectiveRole({ ...base, quyen_them: q }, roles), same, JSON.stringify(q));
  effectiveRole({ ...base, quyen_them: [{ hanh_dong: "xem", nghiep_vu: "cong_no", cho_vai_tro: "thu-kho", het_han: h }] }, roles);
  assert.ok(!roles["thu-kho"].xem.includes("cong_no"), "vai tro goc khong duoc doi");
  assert.equal(effectiveRole({ vai_tro: "constructor" }, roles), null);
});
test("them vai tro bang lenh: xem truoc roi moi ap dung, chep ca an gia, ma trung thi tu choi", () => {
  const s = fresh();
  assert.equal(cmd(s, "them-vai-tro", "truong-kho", "Trưởng kho", "--giong", "thu-kho", "--them-xem", "doi_tuong").code, 2);
  assert.equal(s.roles()["truong-kho"], undefined);
  const r = cmd(s, "them-vai-tro", "truong-kho", "Trưởng kho", "--giong", "thu-kho", "--them-xem", "doi_tuong", "--xac-nhan");
  assert.equal(r.code, 0, r.error);
  assert.equal(s.roles()["truong-kho"].an_gia, true);
  assert.ok(s.roles()["truong-kho"].xem.includes("doi_tuong"));
  for (const a of [["them-vai-tro", "thu-kho", "X", "--giong", "thu-kho"], ["them-vai-tro", "Trưởng", "X", "--giong", "thu-kho"], ["them-vai-tro", "x", "X", "--giong", "khong-co"], ["them-vai-tro", "x", "X", "--giong", "thu-kho", "--them-xem", "cong_n"], ["sua-vai-tro", "thu-kho"], ["sua-vai-tro", "thu-kho", "--them-ghi", "*"], ["sua-vai-tro", "thu-kho", "--bot-ghi", "ct_khac"], ["sua-vai-tro", "__proto__", "--them-xem", "kho"]]) assert.equal(cmd(s, ...a, "--xac-nhan").code, 1, a.join(" "));
});
test("sua vai tro cua nhom: ca nhom doi ngay; vai tro con nguoi giu thi khong xoa duoc, ke ca nguoi da khoa", () => {
  const s = fresh(); s.addMany([1, 2].map((i) => ({ ten: `K${i}`, vai_tro: "ke-toan-vien", het_han: year() })));
  const x = cmd(s, "sua-vai-tro", "ke-toan-vien", "--them-ghi", "doi_tuong", "--bot-ghi", "ct_kho");
  assert.match(x.text, /Ảnh hưởng 2 người/); assert.equal(can(s, "nv001", "ghi", "doi_tuong"), false);
  assert.equal(cmd(s, "sua-vai-tro", "ke-toan-vien", "--them-ghi", "doi_tuong", "--bot-ghi", "ct_kho", "--xac-nhan").code, 0);
  for (const id of ["nv001", "nv002"]) { assert.equal(can(s, id, "ghi", "doi_tuong"), true); assert.equal(can(s, id, "ghi", "ct_kho"), false); }
  cmd(s, "khoa", "nv001"); cmd(s, "doi-vai-tro", "nv002", "thu-kho");
  const d = cmd(s, "xoa-vai-tro", "ke-toan-vien", "--xac-nhan");
  assert.equal(d.code, 1); assert.match(d.error, /nv001/);
  cmd(s, "doi-vai-tro", "nv001", "thu-kho");
  assert.equal(cmd(s, "xoa-vai-tro", "ke-toan-vien", "--xac-nhan").code, 0);
  assert.equal(s.roles()["ke-toan-vien"], undefined);
});
test("nhieu nguoi: mot nguoi khong lam duoc thi nhung nguoi sau van xong va bao ro ai chua", () => {
  const s = fresh(); s.addMany([1, 2, 3].map((i) => ({ ten: `K${i}`, vai_tro: "ke-toan-vien", het_han: year() })));
  cmd(s, "cap-quyen", "nv002,nv003", "ghi", "hoa_don_phat_hanh", "--ngay", "5", "--xac-nhan");
  const r = cmd(s, "thu-quyen", "nv001,nv002,nv003", "ghi", "hoa_don_phat_hanh");
  assert.equal(r.code, 1); assert.match(r.error, /1\/3/); assert.match(r.error, /nv001/);
  for (const id of ["nv002", "nv003"]) assert.equal(can(s, id, "ghi", "hoa_don_phat_hanh"), false);
});
test("nhat ky khong ghi duoc: thay doi van co hieu luc cho ca danh sach va bao ro", () => {
  const s = fresh(); s.addMany([1, 2].map((i) => ({ ten: `K${i}`, vai_tro: "thu-kho", het_han: year() })));
  fs.rmSync(path.join(s.dir, "nhat-ky"), { recursive: true, force: true }); fs.writeFileSync(path.join(s.dir, "nhat-ky"), "x");
  const keep = process.stderr.write; let err = ""; process.stderr.write = (t) => { err += t; return true; };
  let r; try { r = cmd(s, "khoa", "nv001,nv002"); } finally { process.stderr.write = keep; }
  assert.equal(r.code, 1); assert.match(err, /ĐÃ có hiệu lực/); assert.ok(s.get("nv001").khoa && s.get("nv002").khoa);
});
test("quay ve vai tro mau: in khac biet, nguoi bi anh huong; lich su theo nguoi thay duoc", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "ke-toan-vien", het_han: year() });
  cmd(s, "sua-vai-tro", "ke-toan-vien", "--bot-xem", "cong_no", "--xac-nhan");
  const x = cmd(s, "dung-vai-tro-mau");
  assert.equal(x.code, 2); assert.match(x.text, /thêm xem: cong_no/); assert.match(x.text, /nv001/); assert.equal(can(s, "nv001", "xem", "cong_no"), false);
  assert.equal(cmd(s, "dung-vai-tro-mau", "--xac-nhan").code, 0); assert.equal(can(s, "nv001", "xem", "cong_no"), true);
  const t = cmd(s, "lich-su-quyen", "nv001").text;
  assert.match(t, /bớt xem: cong_no/); assert.match(t, /thêm xem: cong_no/);
});
test("bot quyen cua vai tro ma co nguoi giu quyen them trung: noi ro", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "ke-toan-vien", het_han: year() });
  cmd(s, "cap-quyen", "nv001", "ghi", "doi_tuong", "--ngay", "300"); cmd(s, "sua-vai-tro", "ke-toan-vien", "--them-ghi", "doi_tuong", "--xac-nhan");
  assert.match(cmd(s, "sua-vai-tro", "ke-toan-vien", "--bot-ghi", "doi_tuong").text, /vẫn giữ quyền vừa bớt.*nv001/);
});
test("ten vai tro co ky tu dieu khien bi tu choi; phien ban nhan vien moi khong doan duoc", () => {
  assert.throws(() => parseRoles(JSON.stringify({ a: { ten: "Kho\u001b[8m", xem: [] } })), /ký tự điều khiển/);
  const s = fresh(); s.addMany([1, 2, 3].map((i) => ({ ten: `K${i}`, vai_tro: "thu-kho", het_han: year() })));
  assert.equal(new Set(s.data().nhan_vien.map((u) => u.phien_ban)).size, 3);
});
test("bot truoc, them sau: bo het quyen ghi roi them mot quyen", () => {
  const s = fresh();
  assert.equal(cmd(s, "them-vai-tro", "thu-quy", "Thủ quỹ", "--giong", "ke-toan-vien", "--bot-ghi", "tat-ca", "--them-ghi", "ct_thu_chi", "--xac-nhan").code, 0);
  assert.deepEqual(s.roles()["thu-quy"].ghi, ["ct_thu_chi"]);
});
test("bot mot phan cua 'xem tat ca': liet ke ro phan con lai, khong con '*'", () => {
  const s = fresh();
  assert.equal(cmd(s, "sua-vai-tro", "giam-doc", "--bot-xem", "ky_so", "--xac-nhan").code, 0);
  const x = s.roles()["giam-doc"].xem;
  assert.ok(!x.includes("*") && !x.includes("ky_so") && x.includes("cong_no"));
});
test("lenh khong lang le bo qua tuy chon: doi-vai-tro --ngay bi tu choi va khong doi gi", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "thu-kho", het_han: year() });
  const r = cmd(s, "doi-vai-tro", "nv001", "ke-toan-truong", "--ngay", "7");
  assert.equal(r.code, 1); assert.match(r.error, /không nhận --ngay/); assert.equal(s.get("nv001").vai_tro, "thu-kho");
  assert.match(cmd(s, "them", "B", "--vaitro", "thu-kho").error, /Không có tùy chọn "--vaitro"/);
  assert.equal(cmd(s, "doi-vai-tro", "nv001", "nv002", "kinh-doanh").code, 1);
});
test("nhieu nguoi mot luc: sai mot ma thi khong doi ai", () => {
  const s = fresh(); s.addMany([1, 2].map((i) => ({ ten: `K${i}`, vai_tro: "thu-kho", het_han: year() })));
  assert.equal(cmd(s, "doi-vai-tro", "nv001,nv009", "kinh-doanh").code, 1);
  assert.equal(s.get("nv001").vai_tro, "thu-kho");
  assert.equal(cmd(s, "doi-vai-tro", "nv001,nv002", "kinh-doanh").code, 0);
  assert.equal(s.get("nv002").vai_tro, "kinh-doanh");
});
test("gia han giu ma cu; cap lai ma khong tu keo dai han; mo khoa kem ma moi; doi ten", () => {
  const s = fresh(); const { code } = s.add({ ten: "A", vai_tro: "thu-kho", het_han: new Date(Date.now() + 90 * 86400e3).toISOString() });
  const h = s.get("nv001").het_han;
  cmd(s, "cap-lai-ma", "nv001"); assert.equal(s.get("nv001").het_han, h); assert.equal(s.verifyCode(code), null);
  const c2 = s.reissue("nv001", h);
  cmd(s, "gia-han", "nv001", "--ngay", "300"); assert.ok(Date.parse(s.get("nv001").het_han) > Date.parse(h)); assert.ok(s.verifyCode(c2));
  cmd(s, "khoa", "nv001"); cmd(s, "mo-khoa", "nv001", "--ma-moi"); assert.equal(s.verifyCode(c2), null); assert.equal(s.get("nv001").khoa, false);
  cmd(s, "doi-ten", "nv001", "Trần B"); assert.equal(s.get("nv001").ten, "Trần B");
});
test("lich su quyen: ai doi, cu va moi, ly do; loc theo nguoi hoac vai tro", () => {
  const s = fresh(); s.addMany(["A", "B"].map((ten) => ({ ten, vai_tro: "thu-kho", het_han: year() })));
  cmd(s, "doi-vai-tro", "nv001", "kinh-doanh"); cmd(s, "cap-quyen", "nv001", "ghi", "ct_kho", "--ngay", "2", "--ly-do", "thay chị Hà"); cmd(s, "sua-vai-tro", "thu-kho", "--them-xem", "cong_no", "--xac-nhan");
  const t = cmd(s, "lich-su-quyen", "nv001").text;
  assert.match(t, /thu-kho thành kinh-doanh/); assert.match(t, /thay chị Hà/); assert.match(t, /người làm: \S/); assert.ok(!t.includes("sua_vai_tro"));
  assert.match(cmd(s, "lich-su-quyen", "thu-kho").text, /thêm xem: cong_no/);
});
test("tep vai tro: khoa trung bi bao loi; bo vai tro con nguoi giu bi tu choi; ban dang chay giu nguyen", () => {
  assert.equal(duplicateKey('{"a":{"x":1},"b":{"x":2,"y":["x","x"]}}'), null);
  assert.equal(duplicateKey('{"a":1,"b":{"c":1,"\\u0063":2}}'), "c");
  assert.throws(() => parseRoles('{"thu-kho":{"ten":"A","xem":[]},"thu-kho":{"ten":"B","xem":["*"]}}'), /lặp lại/);
  const s = fresh(); s.add({ ten: "A", vai_tro: "thu-kho", het_han: year() });
  const env = { ...process.env, MISA_DATA_DIR: s.dir };
  const apply = (input, ...more) => spawnSync(process.execPath, ["src/admin.js", "ap-dung-vai-tro", ...more], { cwd: ROOT, env, input, encoding: "utf8" });
  const { "thu-kho": _b, ...bo } = DEFAULT_ROLES;
  assert.equal(apply(JSON.stringify(bo), "--xac-nhan").status, 1);
  assert.equal(apply("{hong", "--xac-nhan").status, 1);
  assert.equal(fs.existsSync(s.rolesFile), false);
  const moi = structuredClone(DEFAULT_ROLES); moi["thu-kho"].xem.push("cong_no");
  assert.equal(apply(JSON.stringify(moi)).status, 2); assert.equal(fs.existsSync(s.rolesFile), false);
  fs.writeFileSync(s.rolesFile, "{hong"); // da co nguoi sua tay lam hong: ap-dung-vai-tro van cuu duoc
  const r = apply(JSON.stringify(moi), "--xac-nhan");
  assert.equal(r.status, 0, r.stderr); assert.ok(s.roles()["thu-kho"].xem.includes("cong_no"));
});
test("them ca danh sach: dung thi cap ma tung nguoi, sai mot dong thi khong them ai", () => {
  assert.deepEqual(parseCsv('\uFEFFA;thu-kho;30\r\n"Lê ""B"", C",kinh-doanh\n\n').map((r) => r.o), [["A", "thu-kho", "30"], ['Lê "B", C', "kinh-doanh"]]);
  const s = fresh(), env = { ...process.env, MISA_DATA_DIR: s.dir };
  const go = (input) => spawnSync(process.execPath, ["src/admin.js", "them-tu-tep"], { cwd: ROOT, env, input, encoding: "utf8" });
  const bad = go("Họ tên,Vai trò\nA,thu-kho\nB,khong-co\nA,thu-kho\n");
  assert.equal(bad.status, 1); assert.match(bad.stderr, /Dòng 3/); assert.match(bad.stderr, /Dòng 4/); assert.equal(s.data().nhan_vien.length, 0);
  const ok = go("Họ tên,Vai trò\nA,thu-kho\n=B,ke-toan-vien,30\n");
  assert.equal(ok.status, 0, ok.stderr);
  const codes = [...ok.stdout.matchAll(/misa_nv\d+_[\w-]{43}/g)].map((m) => m[0]);
  assert.equal(codes.length, 2); assert.equal(s.verifyCode(codes[1]).vai_tro, "ke-toan-vien"); assert.match(ok.stdout, /"'=B"/);
  assert.ok(!fs.readFileSync(path.join(s.dir, "nhat-ky", fs.readdirSync(path.join(s.dir, "nhat-ky"))[0]), "utf8").includes(codes[0]));
});
test("kho nhan vien cua ban cu doc duoc ngay, quyen khong doi", () => {
  const s = fresh(); s.add({ ten: "A", vai_tro: "ke-toan-vien", het_han: year() });
  assert.ok(!("quyen_them" in JSON.parse(fs.readFileSync(s.file, "utf8")).nhan_vien[0]));
  assert.deepEqual(new Principal(s, "nv001").role(), DEFAULT_ROLES["ke-toan-vien"]);
});
test("canh bao: kiem nhiem, quyen vo tac dung; danh sach rong khong bao loi", () => {
  assert.ok(roleWarnings(DEFAULT_ROLES["ke-toan-truong"]).length); assert.deepEqual(roleWarnings(DEFAULT_ROLES["thu-kho"]), []); assert.deepEqual(roleWarnings(DEFAULT_ROLES["giam-doc"]), []);
  assert.match(roleWarnings({ xem: ["ct_thu_chi"] })[0], /không có tác dụng/);
  for (const s of Object.keys(SCOPES)) assert.ok(["xem", "ghi", "xoa"].some((h) => hasApi(h, s)), s);
  for (const [id, r] of Object.entries(DEFAULT_ROLES)) for (const h of ["xem", "ghi", "xoa"]) for (const x of r[h]) if (x !== "*") assert.ok(hasApi(h, x), `${id} ${h} ${x}`);
  const s = fresh(); assert.equal(cmd(s, "ds").code, 0); assert.equal(cmd(s, "nhat-ky").code, 0); assert.equal(cmd(s, "quyen-them").code, 0); assert.equal(cmd(s, "lich-su-quyen").code, 0);
});
