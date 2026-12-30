// Vong tan cong ky so o che do may chu: can bo nho, dung sau khi bi thu quyen, pha phien cua nguoi khac, noi dung khong hien het cho nguoi duyet, qua han duyet.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { startAll, raw } from "./server-helpers.js";
import { startSignStub } from "./sign-stub.js";

let S, A, M, sessions, E, an, binh, cAn, cBinh;
const PDF = (t = "") => Buffer.from(`%PDF-1.4\n(###Signature1###)${t}`);
const form = (o) => new URLSearchParams(o).toString();
function browser() {
  let cookie = "";
  const go = async (url, { method = "GET", body, headers = {} } = {}) => {
    const r = await raw(new URL(url, A.url).href, { method, body, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded", Origin: A.url } : {}), ...headers } });
    if (r.headers["set-cookie"]) cookie = r.headers["set-cookie"][0].split(";")[0];
    r.csrf = /name="csrf" value="([^"]+)"/.exec(r.text)?.[1] || /"X-Csrf":"([^"]+)"/.exec(r.text)?.[1];
    return r;
  };
  const enter = async (link, code) => { const r = await go(`${link}/ma`, { method: "POST", body: form({ ma: code }) }); return r.status === 303 ? go(r.headers.location) : r; };
  return { go, enter };
}
async function login(c, code, tk) {
  const link = (await c.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, code);
  let r = await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: tk, mat_khau: S.users[tk].pw }) });
  if (S.users[tk].otp) r = await b.go(`${link}/otp`, { method: "POST", body: form({ csrf: r.csrf, ma: S.users[tk].otp, loai: "0" }) });
  assert.match(r.text, /Đã đăng nhập eSign/);
}
async function open(c, code, tool = "ky_so_tep", args = { viec: "them" }) { const link = (await c.call(tool, args)).duong_dan, b = browser(); return { link, b, p: await b.enter(link, code) }; }
const put = ({ link, b, p }, ten, buf) => b.go(`${link}/tep`, { method: "POST", body: buf, headers: { "Content-Type": "application/octet-stream", "X-Csrf": p.csrf, "X-Vi-Tri": "0", "X-Kich-Thuoc": String(buf.length), "X-Ten-Tep": encodeURIComponent(ten) } });
const upload = async (c, code, ten, buf) => { const r = await put(await open(c, code), ten, buf); assert.equal(r.status, 200, r.text); return JSON.parse(r.text).tep; };
const as = (u, fn) => sessions.asOwner(sessions.ownerFor(A.store, u.id), fn);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  S = await startSignStub();
  A = await startAll({ env: S.env });
  sessions = await import("../src/sessions.js"); M = await import("../src/http.js"); E = await import("../src/esign-flow.js");
  assert.equal((await import("../src/config.js")).BASE, S.url);
  A.store.changeRoles((r) => ({ ...r, "nguoi-ky": { ten: "Người ký", xem: ["ky_so", "tai_lieu_ky"], ghi: ["ky_so", "tai_lieu_ky"], xoa: ["tai_lieu_ky"] } }));
  [an, binh] = [A.add("nguoi-ky", "Nguyễn An"), A.add("nguoi-ky", "Trần Bình")];
  [cAn, cBinh] = [await A.connect(an.code), await A.connect(binh.code)];
  await login(cAn, an.code, "an@thu.vn");
});
beforeEach(() => { M?.resetRateLimits(); if (S) { S.override = null; S.phone = () => "PENDING"; } });
after(async () => { for (const c of [cAn, cBinh]) await c?.close(); await A?.close(); await S?.close(); });

test("qua han duyet tren dien thoai: bao qua han mot lan, khong tu gui lai; duyet o giay cuoi van lay duoc tep; ky lai phai xem truoc moi", async () => {
  const tep = [await upload(cAn, an.code, "han.pdf", PDF("han"))], n = S.count(/signing\/hash/), now = Date.now;
  const p = await cAn.call("esign_ky_tep", { tep }), r = await cAn.call("esign_ky_tep", { tep, cho_giay: 0, confirm_token: p.confirm_code });
  assert.equal(r.trang_thai, "cho_duyet");
  try {
    Date.now = () => now() + 125e3; // qua 120 giay nhung con trong khoang cho dong ho lech
    const a = await cAn.call("esign_ket_qua", { giao_dich: r.giao_dich, cho_giay: 0 });
    assert.deepEqual([a.trang_thai, a.con_lai_giay], ["cho_duyet", 0]);
    Date.now = () => now() + 131e3;
    for (let i = 0; i < 2; i++) {
      const q = await cAn.call("esign_ket_qua", { giao_dich: r.giao_dich });
      assert.equal(q.trang_thai, "qua_han"); assert.match(q.ghi_chu, /Tệp chưa được ký/); assert.equal(q.tep_da_ky, undefined);
    }
    assert.equal(A.logs().filter((x) => x.su_kien === "ket_qua_ky" && x.giao_dich === r.giao_dich).length, 1);
    assert.equal((await cAn.call("esign_ky_tep", { tep, confirm_token: p.confirm_code })).executed, false, "ma xac nhan cu khong ky lai duoc");
    assert.equal(S.count(/signing\/hash/) - n, 1);
    assert.equal((await cAn.call("esign_ky_tep", { tep })).needs_confirmation, true, "het han roi thi xem truoc lai duoc");
    S.phone = () => "SUCCESS";
    const xong = await cAn.call("esign_ket_qua", { giao_dich: r.giao_dich });
    assert.equal(xong.trang_thai, "xong"); assert.ok(xong.tep_da_ky[0].tai_ve);
    assert.equal(S.count(/signing\/hash/) - n, 1);
  } finally { Date.now = now; }
});

test("can bo nho: mot nguoi goi xem truoc hang loat thi cac lan bam chay lan luot, khong chong len nhau", async () => {
  const tep = [await upload(cAn, an.code, "to.pdf", PDF("to"))];
  let dang = 0, nhieu = 0; const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (!/documents\/hash/.test(u)) return f(u, o); nhieu = Math.max(nhieu, ++dang); await wait(30); try { return await f(u, o); } finally { dang--; } };
  try {
    const r = await Promise.all(Array.from({ length: 8 }, (_, i) => cAn.call("esign_ky_tep", { tep, ly_do: `lan ${i}` })));
    assert.equal(r.filter((x) => x.needs_confirmation).length, 8, JSON.stringify(r[7]));
  } finally { globalThis.fetch = f; }
  assert.equal(nhieu, 1);
});
test("can bo nho: tep qua lon so voi kho con lai thi dung truoc khi gui di bam", async () => {
  const to = PDF("x".repeat(800e3)), own = sessions.ownerFor(A.store, an.id), ids = [];
  sessions.asOwner(own, () => { for (let i = 0; i < 3; i++) ids.push(sessions.addFile({ ten: `l${i}.pdf`, buf: Buffer.concat([to, Buffer.alloc(13e6, i)]) }).id); });
  const n = S.count(/documents\/hash/);
  try { assert.match((await cAn.call("esign_ky_tep", { tep: ids })).error, /đầy/); assert.equal(S.count(/documents\/hash/), n); } finally { for (const tep of ids) await cAn.call("ky_so_tep", { viec: "xoa", tep }); }
});
test("nguoi ngoai gui than tep lon vao duong dan bia: bi tu choi ngay, may chu khong nhan than", async () => {
  const u = new URL(A.url), s = net.connect(Number(u.port), "127.0.0.1");
  s.write(`POST /ky-so/${"A".repeat(43)}/tep HTTP/1.1\r\nHost: ${u.host}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000000\r\n\r\nabc`);
  const t = await Promise.race([new Promise((r) => s.once("data", (d) => r(String(d)))), wait(1500).then(() => "khong tra loi")]);
  s.destroy();
  assert.match(t, /^HTTP\/1\.1 404/);
});
test("tep dang tai do tinh vao kho; tai do o duong dan khac thi bo lan truoc", async () => {
  const a = await open(cAn, an.code), b = await open(cAn, an.code), dau = (x, size) => x.b.go(`${x.link}/tep`, { method: "POST", body: PDF(), headers: { "Content-Type": "application/octet-stream", "X-Csrf": x.p.csrf, "X-Vi-Tri": "0", "X-Kich-Thuoc": String(size), "X-Ten-Tep": "a.pdf" } });
  assert.equal((await dau(a, 15e6)).status, 200); assert.equal((await dau(b, 15e6)).status, 200);
  as(an, () => { assert.throws(() => sessions.assertRoom(50e6), /đầy/); });
  const tiep = await a.b.go(`${a.link}/tep`, { method: "POST", body: "x", headers: { "Content-Type": "application/octet-stream", "X-Csrf": a.p.csrf, "X-Vi-Tri": String(PDF().length), "X-Kich-Thuoc": "15000000", "X-Ten-Tep": "a.pdf" } });
  assert.equal(tiep.status, 400);
  const now = Date.now; Date.now = () => now() + 11 * 60e3;
  try { as(an, () => { sessions.prune(); assert.doesNotThrow(() => sessions.assertRoom(50e6)); }); } finally { Date.now = now; }
});
test("mot nguoi nhap ma lien tuc khong chiem het cho phien trinh duyet cua dong nghiep", async () => {
  const { link, b } = await open(cBinh, binh.code);
  for (let i = 0; i < 12; i++) assert.match((await browser().enter(link, binh.code)).text, /Đưa tệp vào/);
  assert.match((await b.go(link)).text, /Mã cá nhân/, "moi nguoi chi giu mot so phien gan nhat");
});

test("bi thu quyen (doi vai tro) thi duong dan da cap mat tac dung ngay: dang nhap, tai len, tai ve", async () => {
  const x = A.add("nguoi-ky", "X"), c = await A.connect(x.code);
  const tep = await upload(c, x.code, "rieng.pdf", PDF("rieng")), tai = (await c.call("ky_so_tep", { viec: "lay", tep })).tai_ve, b = browser();
  await b.enter(tai, x.code);
  assert.equal((await b.go(`${tai}/tep`)).status, 200);
  const vao = await open(c, x.code, "esign_login", {}), len = await open(c, x.code);
  A.store.setRole(x.id, "thu-kho");
  const n = S.count(/login-api/);
  assert.equal((await b.go(`${tai}/tep`)).status, 404);
  assert.equal((await put(len, "b.pdf", PDF())).status, 404);
  assert.equal((await vao.b.go(`${vao.link}/esign`, { method: "POST", body: form({ csrf: vao.p.csrf, tai_khoan: "binh@thu.vn", mat_khau: S.users["binh@thu.vn"].pw }) })).status, 404);
  assert.equal(S.count(/login-api/), n);
  await c.close();
});
test("lenh cu cua ma da bi thay (ma lo) khong xoa duoc phien moi cua chinh chu", async () => {
  const x = A.add("nguoi-ky", "Z"), cu = sessions.ownerFor(A.store, x.id);
  const ma = A.store.reissue(x.id, new Date(Date.now() + 864e5).toISOString()), c = await A.connect(ma);
  await login(c, ma, "binh@thu.vn");
  sessions.asOwner(cu, () => { assert.equal(sessions.getSession("ESIGN"), null); assert.throws(() => sessions.box(), /bị khóa|đã đổi/); });
  assert.ok((await c.call("misa_status")).session.ESIGN);
  await c.close();
});
test("lam moi token cham hon lan dang nhap moi: khong ghi de tai khoan vua dang nhap", async () => {
  await login(cBinh, binh.code, "binh@thu.vn");
  as(binh, () => { sessions.getSession("ESIGN").exp = Date.now() + 1000; });
  S.override = (u) => { if (/refreshtoken/.test(u)) as(binh, () => sessions.saveSession("ESIGN", { headers: { moi: "1" }, exp: Date.now() + 9e6, user: { id: "moi", tai_khoan: "moi@thu.vn" } })); return null; };
  await cBinh.call("esign_chung_thu");
  assert.equal(as(binh, () => sessions.getSession("ESIGN")?.user.tai_khoan), "moi@thu.vn");
});
test("mot nguoi nhap SID bay lien tuc khong lam ca cong ty het luot dang nhap WeSign", async () => {
  const x = await open(cBinh, binh.code, "wesign_login_url", {}); let r;
  for (let i = 0; i < 12; i++) r = await x.b.go(`${x.link}/wesign`, { method: "POST", body: form({ csrf: x.p.csrf, sid: `SID-BAY-${i}` }) });
  assert.match(r.text, /giới hạn tốc độ/);
  const y = await open(cAn, an.code, "wesign_login_url", {});
  S.sids.set("SID-THAT", "an");
  assert.equal((await y.b.go(`${y.link}/wesign`, { method: "POST", body: form({ csrf: y.p.csrf, sid: "SID-THAT" }) })).status, 303);
});
test("mot nguoi goi loi hang loat cung luc: chua toi 30 loi trong 10 giay nen MISA khong khoa ma ket noi; dong nghiep van goi duoc", async () => {
  as(binh, () => sessions.saveSession("WESIGN", { headers: { ClientID: "cid-we", Authorization: "Bearer khong-dung-duoc" }, exp: Date.now() + 9e6 }));
  const n = S.hits.length, tra = [];
  for (let i = 0; i < 45; i++) tra.push(cBinh.call("misa_read_endpoint", { id: "WESIGN:7", path_params: { id: `khong-co-${i}` } }));
  await wait(1500);
  const loi = S.hits.length - n;
  assert.ok(loi > 0 && loi <= 20, `${loi} loi`);
  const t = Date.now(); as(an, () => sessions.saveSession("WESIGN", { headers: { ClientID: "cid-we", Authorization: "Bearer cua-an" }, exp: Date.now() + 9e6 })); S.we.set("cua-an", "an");
  assert.equal((await cAn.call("misa_read_endpoint", { id: "WESIGN:7", path_params: { id: "mau-0001" } })).http_status, 200);
  assert.ok(Date.now() - t < 3000, "dong nghiep khong phai cho");
  for (let i = 0; i < 6; i++) { M.resetRateLimits(); await wait(200); }
  const nha = setInterval(() => M.resetRateLimits(), 100); try { await Promise.all(tra); } finally { clearInterval(nha); }
});

test("hop hoi ky so noi du: noi ky, lien he, vi tri, ma bam chua doi chieu duoc; ky tu an trong ly do khong duoc ky", async () => {
  let hoi = ""; const c = await A.connect(an.code, { elicit: async (q) => { hoi = q.params.message; return { action: "decline" }; } });
  const tep = [await upload(c, an.code, "du.pdf", PDF("du"))];
  S.override = (u, h) => { if (!/documents\/hash/.test(u)) return null; return { data: { pdfDocs: JSON.parse(h.body).pdfDocs.map((d) => ({ documentId: d.documentId, digest: "YWJjZA==" })) } }; };
  await c.call("esign_ky_tep", { tep, ly_do: "Duyệt\u202Echi\u200B", noi_ky: "Hà Nội 9", lien_he: "0900", vi_tri: { trang: 7 } });
  for (const re of [/Hà Nội 9/, /0900/, /trang 7/, /không trả đủ dữ liệu để đối chiếu/]) assert.match(hoi, re);
  const gui = JSON.parse(S.hits.filter((h) => /documents\/hash/.test(h.url)).at(-1).body).pdfDocs[0].signatureInfo.signatureDescription;
  assert.doesNotMatch(JSON.stringify(gui), /[\u200B\u202E]/);
  await c.close();
});
test("tu choi roi dao thu tu tep: van la noi dung vua bi tu choi, khong hoi lai", async () => {
  let lan = 0; const c = await A.connect(an.code, { elicit: async () => { lan++; return { action: "decline" }; } });
  const [a, b] = [await upload(c, an.code, "t1.pdf", PDF("t1")), await upload(c, an.code, "t2.pdf", PDF("t2"))];
  await c.call("esign_ky_tep", { tep: [a, b] });
  assert.equal((await c.call("esign_ky_tep", { tep: [b, a] })).repeated, true); assert.equal(lan, 1);
  await c.close();
});
test("WeSign tao lo: nguoi co san trong mau doi sau khi xem truoc thi ma xac nhan khong con dung", async () => {
  as(an, () => sessions.saveSession("WESIGN", { headers: { ClientID: "cid-we", Authorization: "Bearer cua-an" }, exp: Date.now() + 9e6 })); S.we.set("cua-an", "an");
  const a = { mau: "mau-0001", ten_lo: "Lô", dong: [{ "Email (khách hàng)": "a@thu.vn" }] }, p = await cAn.call("wesign_tao_lo", a), n = S.count(/merge-batch/);
  assert.equal(p.needs_confirmation, true, JSON.stringify(p));
  S.override = (u) => (/template\//.test(u) ? { listDocumentParticipant: [{ participantName: "Người lạ", participantEmail: "la@ngoai.vn", role: 0 }] } : null);
  const r = await cAn.call("wesign_tao_lo", { ...a, confirm_token: p.confirm_code });
  assert.equal(r.needs_confirmation, true, JSON.stringify(r)); assert.equal(r.preview.nguoi_co_san_trong_mau[0].email, "la@ngoai.vn");
  assert.equal(S.count(/merge-batch/), n);
});
test("hop hoi WeSign noi du vi tri ky, chuc vu, ma so thue, yeu cau ky so cua tung nguoi", async () => {
  let hoi = ""; const c = await A.connect(an.code, { elicit: async (q) => { hoi = q.params.message; return { action: "decline" }; } });
  as(an, () => sessions.saveSession("WESIGN", { headers: { ClientID: "cid-we", Authorization: "Bearer cua-an" }, exp: Date.now() + 9e6 }));
  const tep = await upload(c, an.code, "ws.pdf", PDF("ws"));
  await c.call("wesign_gui_ky", { tep, ten_tai_lieu: "HĐ", email_nguoi_gui: "g@thu.vn", tieu_de: "Mời", noi_dung: "x", nguoi_nhan: [{ ten: "A", email: "a@thu.vn", chuc_vu: "Kế toán", ma_so_thue: "0100000000", bat_buoc_ky_so: true, vi_tri: [{ trang: 3, x: 11, y: 22 }] }] });
  for (const re of [/Kế toán/, /0100000000/, /bắt buộc ký số/, /trang 3 \(11, 22\)/]) assert.match(hoi, re);
  await c.close();
});
test("ten tep co ky tu ghep bi cat giua chung van tai ve duoc", async () => {
  const tep = await upload(cAn, an.code, `${"a".repeat(79)}😀.pdf`, PDF("ten")), link = (await cAn.call("ky_so_tep", { viec: "lay", tep })).tai_ve, b = browser();
  await b.enter(link, an.code);
  assert.equal((await b.go(`${link}/tep`)).status, 200);
});
test("mot ma xac nhan gui 6 lenh cung luc: chi ky mot lan", async () => {
  const tep = [await upload(cAn, an.code, "dua.pdf", PDF("dua"))], p = await cAn.call("esign_ky_tep", { tep }), n = S.count(/signing\/hash/);
  const r = await Promise.all(Array.from({ length: 6 }, () => cAn.call("esign_ky_tep", { tep, cho_giay: 0, confirm_token: p.confirm_code })));
  assert.equal(S.count(/signing\/hash/) - n, 1); assert.equal(r.filter((x) => x.trang_thai === "cho_duyet").length, 1);
});
test("hai nguoi goi xen ke cung luc: moi lenh dung dung phien cua nguoi goi", async () => {
  await login(cBinh, binh.code, "binh@thu.vn");
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? cAn : cBinh).call("esign_chung_thu")));
  r.forEach((x, i) => assert.equal(x.tai_khoan_esign, i % 2 ? "an@thu.vn" : "binh@thu.vn"));
});
test("goi chung khong lach duoc bang dau gach cheo ma hoa trong tham so duong dan", async () => {
  const { genericBlocked } = await import("../src/signing-tools.js");
  for (const [p, doc] of [["/esign%2Fv1%2Fsigning%2Fhash", false], ["/x%2Fwesign/v1/Documents/signflow", false], ["/wesign/v1/api%2FFile%2FdownloadFileInfos", true]]) assert.match(genericBlocked(p, doc) || "", /KHÔNG được gửi/, p);
  assert.equal(genericBlocked("/esign/v1/certificates/by-userId", true), null);
});
