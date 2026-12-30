// Ky so tron duong o che do may ca nhan (stdio), voi MISA gia lap bam tai lieu.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMcp } from "./helpers.js";
import { startSignStub } from "./sign-stub.js";

let S, m, dir;
const file = (n, t) => { const f = path.join(dir, n); fs.writeFileSync(f, t); return f; };
const PDF = "%PDF-1.4\nnoi dung (###Signature1###) (###Signature2###)";
const put = async (n, t = PDF, c = m) => (await c.call("ky_so_tep", { viec: "them", duong_dan: file(n, t) })).tep;
const twice = async (name, args) => { const p = await m.call(name, args); assert.equal(p.needs_confirmation, true, JSON.stringify(p)); return [p, await m.call(name, { ...args, confirm_token: p.confirm_code })]; };
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "misa-ky-so-"));
  S = await startSignStub();
  m = await startMcp({ ...S.env, MISA_ALLOW_WRITE: "1", ESIGN_USERNAME: "an@thu.vn", ESIGN_PASSWORD: S.users["an@thu.vn"].pw, MISA_THU_MUC_TEP: path.join(dir, "ra") });
});
after(async () => { await m?.close(); await S?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("chua dang nhap: bao can dang nhap; dang nhap, OTP sai, gui lai, OTP dung; khong lo token hay mat khau", async () => {
  assert.match((await m.call("esign_chung_thu")).error, /esign_login/);
  const a = await m.call("esign_login");
  assert.equal(a.can_otp, true);
  assert.match((await m.call("esign_verify_otp", { code: "000000" })).error, /chưa được chấp nhận/);
  assert.equal((await m.call("esign_gui_lai_otp")).da_yeu_cau, true);
  const b = await m.call("esign_verify_otp", { code: "482913" });
  assert.equal(b.dang_nhap, true);
  assert.equal(b.tai_khoan, "an@thu.vn");
  assert.doesNotMatch(JSON.stringify([a, b]), /eyJ|MatKhau/);
});
test("ky PDF, XML, Word tron duong: xem truoc du thong tin, mot lan gui ky, tep ra nam canh tep goc, khong ghi de", async () => {
  S.phone = (n) => (n > 1 ? "SUCCESS" : "PENDING");
  file("hop dong_da-ky.pdf", "co san");
  const tep = [await put("hop dong.pdf"), await put("hd.xml", '<?xml version="1.0"?><a>Tiếng Việt</a>'), await put("w.docx", "PK\u0003\u0004abc")];
  const n = S.count(/signing\/hash/);
  const [p, r] = await twice("esign_ky_tep", { tep, ly_do: "Ký thử" });
  assert.equal(p.preview.chu_chung_thu, "NGUYỄN VĂN THỬ");
  assert.equal(p.preview.tai_khoan_esign, "an@thu.vn");
  assert.deepEqual(p.preview.tep.map((t) => [t.ten, t.doi_chieu_ma_bam, !!t.ma_bam_se_ky, t.sha256_tep_goc.length]), [["hop dong.pdf", "khớp", true, 64], ["hd.xml", "khớp", true, 64], ["w.docx", "khớp", true, 64]]);
  assert.equal(r.trang_thai, "xong", JSON.stringify(r));
  assert.equal(S.count(/signing\/hash/) - n, 1);
  assert.equal(r.tep_da_ky[0].da_luu_tai, path.join(fs.realpathSync(dir), "hop dong_da-ky_2.pdf"));
  assert.equal(fs.readFileSync(path.join(dir, "hop dong_da-ky.pdf"), "utf8"), "co san");
  assert.match(fs.readFileSync(r.tep_da_ky[0].da_luu_tai, "utf8"), /Signature$/);
  assert.match(fs.readFileSync(r.tep_da_ky[1].da_luu_tai, "utf8"), /Tiếng Việt<\/a><!--Signature-->/);
  const sent = JSON.parse(S.hits.find((h) => /documents\/hash/.test(h.url)).body);
  assert.equal(sent.XmlDocs[0].FileToSign, '<?xml version="1.0"?><a>Tiếng Việt</a>', "XML gui noi dung, khong base64");
});
test("ma xac nhan dung mot lan, dung noi dung; doi tep hay ly do thi khong ky", async () => {
  S.phone = () => "SUCCESS";
  const tep = [await put("mot.pdf", PDF + "1")];
  const n = S.count(/signing\/hash/);
  const p = await m.call("esign_ky_tep", { tep });
  assert.match((await m.call("esign_ky_tep", { tep, ly_do: "khac", confirm_token: p.confirm_code })).error, /xem trước/);
  assert.ok((await m.call("esign_ky_tep", { tep, confirm_token: "f".repeat(64) })).needs_confirmation);
  assert.equal(S.count(/signing\/hash/), n);
  assert.equal((await m.call("esign_ky_tep", { tep, confirm_token: p.confirm_code })).trang_thai, "xong");
  assert.equal((await m.call("esign_ky_tep", { tep, confirm_token: p.confirm_code })).executed, false);
  assert.equal(S.count(/signing\/hash/) - n, 1);
});
test("cho duyet: tra ngay ma giao dich, khong mo giao dich thu hai; hoi lai thi xong", async () => {
  S.phone = () => "PENDING";
  const tep = [await put("cho.pdf", PDF + "2")];
  const [, r] = await twice("esign_ky_tep", { tep, cho_giay: 0 });
  assert.equal(r.trang_thai, "cho_duyet");
  assert.match((await m.call("esign_ky_tep", { tep })).error, /chờ duyệt/);
  S.phone = () => "SUCCESS";
  assert.equal((await m.call("esign_ket_qua", { giao_dich: r.giao_dich })).trang_thai, "xong");
});
test("tu choi: noi ro, khong tu ky lai", async () => {
  S.phone = () => "FAILED";
  const n = S.count(/signing\/hash/);
  const [, r] = await twice("esign_ky_tep", { tep: [await put("tc.pdf", PDF + "3")] });
  assert.equal(r.trang_thai, "that_bai");
  assert.match(r.loi, /từ chối ký/);
  assert.equal(S.count(/signing\/hash/) - n, 1);
});
test("mat mang luc gui ky: UNKNOWN, khong gui lai, khong cho ky lai ngay", async () => {
  const n = S.count(/signing\/hash/);
  S.override = (u) => (/signing\/hash/.test(u) ? "CAT" : null);
  const tep = [await put("mm.pdf", PDF + "4")];
  const [, r] = await twice("esign_ky_tep", { tep });
  S.override = null;
  assert.equal(r.outcome, "UNKNOWN");
  assert.match(r.ghi_chu, /KHÔNG gửi ký lại/);
  assert.equal(S.count(/signing\/hash/) - n, 1);
  assert.match((await m.call("esign_ky_tep", { tep })).error, /chưa rõ kết quả/);
});
test("da duyet nhung gan chu ky hong: giu lai, gan lai duoc ma khong ky lan hai", async () => {
  S.phone = () => "SUCCESS";
  S.override = (u) => (/attachment/.test(u) ? { _s: 500 } : null);
  const n = S.count(/signing\/hash/);
  const [, r] = await twice("esign_ky_tep", { tep: [await put("gan.pdf", PDF + "5")] });
  S.override = null;
  assert.equal(r.trang_thai, "da_ky_chua_gan");
  assert.equal((await m.call("esign_ket_qua", { giao_dich: r.giao_dich })).trang_thai, "xong");
  assert.equal(S.count(/signing\/hash/) - n, 1);
});
test("ma bam MISA tra ve khong khop du lieu ky: dung truoc khi hoi nguoi dung", async () => {
  S.override = (u, h) => { if (!/documents\/hash/.test(u)) return null; const d = JSON.parse(h.body).pdfDocs[0]; return { data: { pdfDocs: [{ documentId: d.documentId, sh: "YWJj", documentHash: "", digest: Buffer.concat([Buffer.from("3031300d060960864801650304020105000420", "hex"), Buffer.alloc(32)]).toString("base64") }] } }; };
  const r = await m.call("esign_ky_tep", { tep: [await put("bam.pdf", PDF + "6")] });
  S.override = null;
  assert.match(r.error, /không khớp/);
});
test("tep: chan duong dan mang, duong dan tuong doi, sai loai, doi duoi, XML co DOCTYPE, XML khong phai UTF-8", async () => {
  for (const [p, re] of [["\\\\may\\chia\\a.pdf", /tuyệt đối/], ["//may/a.pdf", /tuyệt đối/], ["a.pdf", /tuyệt đối/], [file("x.env", "A=1"), /Chỉ nhận/], [file("gia.pdf", "MZ..."), /định dạng/], [file("x.xml", "<!DOCTYPE a><a/>"), /DOCTYPE/], [file("y.xml", Buffer.from([0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e])), /UTF-8/], [path.join(dir, "khong-co.pdf"), /Không tìm thấy/]]) assert.match((await m.call("ky_so_tep", { viec: "them", duong_dan: p })).error, re, String(p));
});
test("goi chung khong ky, khong gui tai lieu duoc, ke ca muon san pham khac hay tham so duong dan", async () => {
  const n = S.hits.length;
  for (const a of [{ product: "ESIGN", path: "/esign/v1/signing/hash" }, { product: "AMISKT", path: "/ESIGN/v1//signing/hash" }, { product: "AMISCRM", path: "/{x}/v1/Documents/signflow", path_params: { x: "wesign" } }, { product: "ESIGN", path: "/esign/v1/signing/hash/session" }, { product: "WESIGN", path: "/wesign/v1/api/File/downloadFileInfos" }]) {
    const r = await m.call("misa_call", { method: "POST", body: {}, ...a });
    assert.equal(r.executed, false, JSON.stringify([a, r]));
    assert.match(r.error, /chỉ/);
  }
  assert.equal(S.hits.length, n);
});

const people = [{ ten: "Người Một", email: "mot@thu.vn", khoa: "###Signature1###" }, { ten: "Người Hai", email: "hai@thu.vn", khoa: "###Signature2###", bat_buoc_ky_so: true }, { ten: "Người Ba", email: "ba@thu.vn", vai_tro: "nhan_ban_sao" }];
const flow = async (n, more = {}) => ({ tep: await put(n), ten_tai_lieu: "Hợp đồng thử", email_nguoi_gui: "gui@thu.vn", tieu_de: "Mời ký", noi_dung: "Kính gửi\nxin mời ký", nguoi_nhan: people, ky_theo_thu_tu: true, ...more });
test("WeSign tron duong: dang nhap, gui, theo doi, huy, tai ban da ky", async () => {
  assert.match((await m.call("wesign_gui_ky", await flow("w1.pdf"))).error, /wesign_login_url/);
  S.sids.set("SID-AAAA", "an");
  assert.equal((await m.call("wesign_set_sid", { sid: "SID-AAAA" })).dang_nhap, true);
  const [p, r] = await twice("wesign_gui_ky", await flow("w2.pdf", { han_ky: "2099-01-31" }));
  assert.deepEqual(p.preview.nguoi_nhan.map((x) => x.email), ["mot@thu.vn", "hai@thu.vn", "ba@thu.vn"]);
  assert.equal(r.da_gui, true, JSON.stringify(r));
  assert.doesNotMatch(JSON.stringify(r), /bi-mat-link/);
  const sent = JSON.parse(S.hits.find((h) => /signflow/.test(h.url)).body)[0];
  assert.deepEqual(sent.listFile[0].listPositionSignature.map((x) => [x.priority, x.level, x.isRequiredDigitalSignature]), [[1, 1, false], [2, 2, true]]);
  assert.equal(sent.signingDuration, "31/01/2099, 23:59");
  const st = await m.call("wesign_trang_thai", { tai_lieu: [r.tai_lieu] });
  assert.equal(st.tai_lieu[0].nguoi_tham_gia[0].trang_thai, "đang chờ ký");
  assert.doesNotMatch(JSON.stringify(st), /mat-khau-tai-lieu/);
  assert.match((await m.call("wesign_tai_ban_ky", { tai_lieu: r.tai_lieu })).error, /chưa hoàn thành/);
  S.docs.get(r.tai_lieu).document.status = 1;
  assert.match((await m.call("wesign_huy", { tai_lieu: [r.tai_lieu], ly_do: "x" })).error, /không hủy được/);
  for (const raw of [false, true]) { S.rawZip = raw; const d = await m.call("wesign_tai_ban_ky", { tai_lieu: r.tai_lieu }); assert.equal(fs.readFileSync(d.da_luu_tai, "latin1").slice(0, 2), "PK"); assert.equal(path.dirname(d.da_luu_tai), path.join(dir, "ra")); }
  const [, r2] = await twice("wesign_gui_ky", await flow("w3.pdf"));
  const [, h] = await twice("wesign_huy", { tai_lieu: [r2.tai_lieu], ly_do: "Sai nội dung" });
  assert.equal(h.da_huy[0].ten, "Hợp đồng thử");
});
test("WeSign: khong doan vi tri ky, khong gui khi thieu khoa; dau vao gia mao bi tu choi; mat mang khong gui lai", async () => {
  const n = S.count(/signflow/);
  S.positions = "none";
  assert.match((await twice("wesign_gui_ky", await flow("w4.pdf")))[1].error, /không cho biết vị trí nào/);
  S.positions = "key";
  assert.match((await twice("wesign_gui_ky", await flow("w5.pdf", { nguoi_nhan: [{ ten: "A", email: "a@thu.vn", khoa: "###KhongCo###" }] })))[1].error, /Không tìm thấy khóa/);
  for (const x of [{ ten: "A\nB", email: "a@thu.vn" }, { ten: "A\u202E", email: "a@thu.vn" }, { ten: "A", email: "a@thu.vn, b@x.vn" }, { ten: "A", email: "а@thu.vn" }]) assert.match((await m.call("wesign_gui_ky", await flow("w6.pdf", { nguoi_nhan: [{ ...x, khoa: "###Signature1###" }] }))).error, /ẩn|không hợp lệ/);
  assert.equal(S.count(/signflow/), n);
  S.override = (u) => (/signflow/.test(u) ? "CAT" : null);
  const [, r] = await twice("wesign_gui_ky", await flow("w7.pdf"));
  S.override = null;
  assert.equal(r.outcome, "UNKNOWN");
  assert.equal(S.count(/signflow/) - n, 1);
});
test("WeSign tao lo tu mau: xem truoc du nguoi nhan (ca nguoi co san trong mau), AsyncID tu dat, tra cuu duoc", async () => {
  const dong = [{ "Họ và tên (khách hàng)": "A", "Email (khách hàng)": "a@thu.vn", "#diadiem#": "Hà Nội" }, { "Họ và tên (khách hàng)": "B", "Email (khách hàng)": "b@thu.vn", "#diadiem#": "Huế" }];
  assert.match((await m.call("wesign_tao_lo", { mau: "mau-0001", ten_lo: "Lô", dong: [{ "#diadiem#": "x" }] })).error, /chưa có email/);
  const [p, r] = await twice("wesign_tao_lo", { mau: "mau-0001", ten_lo: "Lô", dong });
  assert.equal(p.preview.nguoi_co_san_trong_mau[0].email, "gd@thu.vn");
  assert.equal(p.preview.dong.length, 2);
  assert.deepEqual(JSON.parse(S.hits.find((h) => /merge-batch/.test(h.url)).body).mergeDatas[0].map((x) => x.typeMappingField), [1, 1, 2, 0]);
  assert.equal((await m.call("wesign_trang_thai", { ma_dong_bo: r.ma_dong_bo })).tai_lieu.length, 2);
});
test("che do chi doc: khong bam, khong ky, khong gui", async () => {
  const ro = await startMcp({ ...S.env, ESIGN_USERNAME: "binh@thu.vn", ESIGN_PASSWORD: S.users["binh@thu.vn"].pw });
  try {
    assert.equal((await ro.call("esign_login")).dang_nhap, true);
    const c = await ro.call("esign_chung_thu");
    assert.deepEqual(c.chung_thu.map((x) => x.dung_duoc), [true, true, false, false]);
    const n = S.hits.length;
    assert.match((await ro.call("esign_ky_tep", { tep: [await put("ro.pdf", PDF, ro)] })).error, /chỉ đọc/);
    assert.equal(S.hits.length, n);
  } finally { await ro.close(); }
});
