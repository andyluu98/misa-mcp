// Ky so o che do may chu nhieu nguoi: moi nguoi mot phien rieng, dang nhap tren trang rieng, va cac cach tan cong phien.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startAll, raw } from "./server-helpers.js";
import { startSignStub } from "./sign-stub.js";

let S, A, M, sessions, an, binh, gd, cAn, cBinh, cGd;
const PDF = Buffer.from("%PDF-1.4\n(###Signature1###)");
const form = (o) => new URLSearchParams(o).toString();
const idOf = (u) => u.split("/").pop();
// Trinh duyet gia: giu cookie, gui Origin nhu trinh duyet that.
function browser() {
  let cookie = "";
  const go = async (url, { method = "GET", body, headers = {}, origin = A.url } = {}) => {
    const r = await raw(new URL(url, A.url).href, { method, body, headers: { Host: new URL(A.url).host, ...(cookie ? { Cookie: cookie } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) } : {}), ...headers } });
    if (r.headers["set-cookie"]) cookie = r.headers["set-cookie"][0].split(";")[0];
    r.csrf = /name="csrf" value="([^"]+)"/.exec(r.text)?.[1] || /"X-Csrf":"([^"]+)"/.exec(r.text)?.[1];
    return r;
  };
  const enter = async (link, code) => { const r = await go(`${link}/ma`, { method: "POST", body: form({ ma: code }) }); return r.status === 303 ? go(r.headers.location) : r; };
  return { go, enter, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}
async function loginEsign(c, code, tk, otp) {
  const link = (await c.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, code);
  let r = await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: tk, mat_khau: S.users[tk].pw }) });
  if (otp) r = await b.go(`${link}/otp`, { method: "POST", body: form({ csrf: r.csrf, ma: otp, loai: "0" }) });
  return { r, link, b };
}
async function upload(c, code, ten = "hop dong.pdf", buf = PDF) {
  const link = (await c.call("ky_so_tep", { viec: "them" })).duong_dan, b = browser(), p = await b.enter(link, code);
  const send = (at, part) => b.go(`${link}/tep`, { method: "POST", body: part, headers: { "Content-Type": "application/octet-stream", "X-Csrf": p.csrf, "X-Vi-Tri": String(at), "X-Kich-Thuoc": String(buf.length), "X-Ten-Tep": encodeURIComponent(ten) } });
  const cut = Math.floor(buf.length / 2);
  await send(0, buf.subarray(0, cut));
  return { r: await send(cut, buf.subarray(cut)), link, b, p };
}
before(async () => {
  S = await startSignStub();
  A = await startAll({ env: S.env });
  sessions = await import("../src/sessions.js");
  const cfg = await import("../src/config.js");
  assert.equal(cfg.BASE, S.url); // moi loi goi MISA di toi may gia lap ky so
  M = await import("../src/http.js");
  const roles = structuredClone((await import("../src/permissions.js")).DEFAULT_ROLES);
  roles["nguoi-ky"] = { ten: "Người ký", xem: ["ky_so", "tai_lieu_ky"], ghi: ["ky_so", "tai_lieu_ky"], xoa: ["tai_lieu_ky"] };
  A.store.changeRoles(() => roles);
  [an, binh, gd] = [A.add("nguoi-ky", "Nguyễn An"), A.add("nguoi-ky", "Trần Bình"), A.add("giam-doc")];
  [cAn, cBinh, cGd] = [await A.connect(an.code), await A.connect(binh.code), await A.connect(gd.code)];
});
after(async () => { for (const c of [cAn, cBinh, cGd]) await c?.close(); await A?.close(); await S?.close(); });

test("dang nhap eSign tren trang rieng, OTP tren trang; phien cua ai chi nguoi do dung va thay", async () => {
  assert.match((await cAn.call("esign_chung_thu")).error, /chưa đăng nhập eSign/);
  const { r } = await loginEsign(cAn, an.code, "an@thu.vn", "482913");
  assert.match(r.text, /Đã đăng nhập eSign/);
  assert.equal((await cAn.call("esign_chung_thu")).tai_khoan_esign, "an@thu.vn");
  assert.match((await cBinh.call("esign_chung_thu")).error, /chưa đăng nhập/);
  assert.match((await cBinh.call("misa_read_endpoint", { id: "ESIGN:5" })).error, /chưa đăng nhập/);
  assert.ok((await cAn.call("misa_status")).session.ESIGN);
  assert.equal((await cBinh.call("misa_status")).session.ESIGN, undefined);
  assert.equal((await cAn.call("misa_status")).products.ESIGN.ready, true, "may chu khong can tai khoan eSign chung trong cau hinh");
  await loginEsign(cBinh, binh.code, "binh@thu.vn");
  assert.equal((await cBinh.call("esign_chung_thu")).tai_khoan_esign, "binh@thu.vn");
  assert.equal((await cAn.call("esign_chung_thu")).tai_khoan_esign, "an@thu.vn");
});
test("mat khau, OTP, sid khong nhan trong chat; vai tro khong co quyen thi khong lay duoc duong dan", async () => {
  assert.match((await cAn.call("esign_verify_otp", { code: "482913" })).error, /trang đăng nhập/);
  assert.match((await cAn.call("wesign_set_sid", { sid: "SID-1234" })).error, /trang riêng/);
  for (const n of ["esign_login", "wesign_login_url", "esign_chung_thu"]) assert.equal((await cGd.call(n)).denied, true, n);
  assert.equal((await cGd.call("ky_so_tep", { viec: "them" })).denied, true);
  const t = (await cAn.client.listTools()).tools;
  assert.ok(!t.some((x) => /mat_khau|password/i.test(JSON.stringify(x.inputSchema))));
  assert.equal(t.find((x) => x.name === "ky_so_tep").inputSchema.properties.duong_dan, undefined, "may chu khong nhan duong dan tep");
});
test("ky tron duong: tai len theo khuc, xem truoc, ky, tai ve; nguoi khac khong dung duoc tep, giao dich, duong dan tai", async () => {
  S.phone = () => "SUCCESS";
  const up = await upload(cAn, an.code);
  assert.equal(up.r.status, 200, up.r.text);
  const { tep } = JSON.parse(up.r.text);
  assert.equal((await cAn.call("ky_so_tep", { viec: "ds" })).tep[0].tep, tep);
  assert.match((await cBinh.call("esign_ky_tep", { tep: [tep], chung_thu: "key-binh-0001" })).error, /Không có tệp/);
  const p = await cAn.call("esign_ky_tep", { tep: [tep] });
  assert.equal(p.preview.chu_chung_thu, "NGUYỄN VĂN THỬ");
  assert.equal((await cBinh.call("esign_ky_tep", { tep: [tep], confirm_token: p.confirm_code })).executed, false);
  const r = await cAn.call("esign_ky_tep", { tep: [tep], confirm_token: p.confirm_code });
  assert.equal(r.trang_thai, "xong", JSON.stringify(r));
  assert.match((await cBinh.call("esign_ket_qua", { giao_dich: r.giao_dich })).error, /Không có giao dịch/);
  const link = r.tep_da_ky[0].tai_ve;
  // Binh mo duong dan tai cua An: phai nhap ma, nhap ma cua Binh thi bi tu choi va duong dan bi huy.
  assert.doesNotMatch((await browser().go(link)).text, /hop dong/);
  const b = browser();
  await b.enter(link, an.code);
  const f = await b.go(`${link}/tep`);
  assert.match(f.headers["content-disposition"], /^attachment; filename="tep"; filename\*=UTF-8''hop%20dong_da-ky\.pdf$/);
  assert.match(f.text, /Signature$/);
  const thief = await browser().enter(link, binh.code);
  assert.equal(thief.status, 403);
  assert.equal((await b.go(`${link}/tep`)).status, 404);
  const log = A.logs();
  const sent = log.find((x) => x.su_kien === "gui_lenh_ghi" && x.ky_so);
  assert.equal(sent.nguoi, an.id);
  assert.deepEqual([sent.ky_so.tai_khoan, sent.ky_so.chung_thu, sent.ky_so.tep[0].ten, sent.ky_so.tep[0].sha256.length], ["an@thu.vn", "key-an-0001", "hop dong.pdf", 64]);
  assert.ok(log.some((x) => x.su_kien === "ket_qua_ky" && x.nguoi === an.id && x.trang_thai_ky === "xong"));
  assert.ok(log.some((x) => x.su_kien === "ky_so_sai_nguoi" && x.nguoi === binh.id));
});
test("nhieu chung thu: phai chon; chung thu het han hay khoa bi tu choi", async () => {
  const { tep } = JSON.parse((await upload(cBinh, binh.code, "b.pdf")).r.text);
  assert.equal((await cBinh.call("esign_ky_tep", { tep: [tep] })).can_chon_chung_thu, true);
  for (const c of ["key-binh-0003", "key-binh-0004"]) assert.match((await cBinh.call("esign_ky_tep", { tep: [tep], chung_thu: c })).error, /không dùng được/);
  assert.match((await cBinh.call("esign_ky_tep", { tep: [tep], chung_thu: "key-an-0001" })).error, /Không có chứng thư/);
});
test("hop hoi xac nhan: nguoi that bam; tu choi thi khong ky va khong hoi lai", async () => {
  let asked = [], act = "decline";
  const c = await A.connect(an.code, { elicit: async (q) => { asked.push(q.params.message); return { action: act, content: {} }; } });
  try {
    const { tep } = JSON.parse((await upload(c, an.code, "hoi.pdf", Buffer.concat([PDF, Buffer.from("hoi")]))).r.text);
    const n = S.count(/signing\/hash/);
    assert.equal((await c.call("esign_ky_tep", { tep: [tep] })).declined, true);
    assert.equal((await c.call("esign_ky_tep", { tep: [tep] })).repeated, true);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /NGUYỄN VĂN THỬ[\s\S]*hoi\.pdf[\s\S]*SHA-256[\s\S]*Mã băm sẽ ký/);
    assert.equal(S.count(/signing\/hash/), n);
    act = "accept";
    assert.equal((await c.call("esign_ky_tep", { tep: [tep], ly_do: "Lần hai", chung_thu: "key-an-0001" })).repeated, true, "doi ly do khong lach duoc viec tu choi");
  } finally { await c.close(); }
});

// ---------------- Tan cong ----------------
test("gui duong dan cua minh cho dong nghiep (lua dang nhap ho): ma cua nguoi khac bi tu choi, duong dan bi huy", async () => {
  for (const tool of ["esign_login", "wesign_login_url"]) {
    const link = (await cBinh.call(tool)).duong_dan, victim = browser();
    const r = await victim.enter(link, an.code);
    assert.equal(r.status, 403);
    assert.equal(victim.cookie, "", "khong cap phien trinh duyet");
    assert.equal((await victim.go(link)).status, 404);
  }
});
test("nan nhan da co phien trinh duyet cua minh van khong mo duoc duong dan cua ke khac", async () => {
  const mine = (await cAn.call("esign_login")).duong_dan, victim = browser();
  await victim.enter(mine, an.code);
  const evil = (await cBinh.call("esign_login")).duong_dan;
  assert.match((await victim.go(evil)).text, /Mã cá nhân/, "van bi hoi ma, khong hien o nhap mat khau eSign");
  const p = await victim.go(mine);
  const n = S.count(/login-api/);
  assert.equal((await victim.go(`${evil}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "an@thu.vn", mat_khau: "x" }) })).status, 404);
  assert.equal(S.count(/login-api/), n);
});
test("CSRF: sai nguon, thieu nguon, Origin null, sai ma csrf, ma csrf cua nguoi khac deu bi chan truoc khi goi MISA", async () => {
  const link = (await cBinh.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, binh.code);
  const n = S.count(/login-api/), body = (csrf) => form({ csrf, tai_khoan: "binh@thu.vn", mat_khau: "x" });
  for (const o of [{ origin: "https://ke-xau.vn" }, { origin: "" }, { origin: "null" }, { headers: { "Sec-Fetch-Site": "cross-site" } }, { headers: { "Sec-Fetch-Site": "same-site" } }]) assert.equal((await b.go(`${link}/esign`, { method: "POST", body: body(p.csrf), ...o })).status, 403, JSON.stringify(o));
  assert.equal((await b.go(`${link}/esign`, { method: "POST", body: body("x") })).status, 403);
  const other = browser(), op = await other.enter((await cAn.call("esign_login")).duong_dan, an.code);
  assert.equal((await b.go(`${link}/esign`, { method: "POST", body: body(op.csrf) })).status, 403);
  assert.equal((await browser().go(`${link}/ma`, { method: "POST", body: form({ ma: binh.code }), origin: "https://ke-xau.vn" })).status, 403, "khong ep trinh duyet nan nhan nhan phien cua ke tan cong");
  assert.equal(S.count(/login-api/), n);
});
test("duong dan dung mot lan, het han, sai loai; duong dan bia dat", async () => {
  S.count(/x/); M.resetRateLimits();
  const { link, b } = await loginEsign(cBinh, binh.code, "binh@thu.vn");
  assert.equal((await b.go(link)).status, 404);
  assert.equal((await b.go(`/ky-so/${"A".repeat(43)}`)).status, 404);
  assert.equal((await b.go("/ky-so/__proto__")).status, 404);
  const up = (await cBinh.call("ky_so_tep", { viec: "them" })).duong_dan, p = await b.go(up);
  assert.equal((await b.go(`${up}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "a", mat_khau: "b" }) })).status, 404);
  const t = Date.now; Date.now = () => t() + 11 * 60e3;
  try { assert.equal((await b.go(up)).status, 404); } finally { Date.now = t; }
});
test("do ma ca nhan qua trang ky so dung chung bo dem voi trang dang nhap; do OTP toi da 5 lan", async () => {
  M.resetRateLimits();
  const link = (await cAn.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, an.code);
  let r = await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "an@thu.vn", mat_khau: S.users["an@thu.vn"].pw }) });
  const csrf = r.csrf, n = S.count(/two-factor/);
  for (let i = 0; i < 8; i++) r = await b.go(`${link}/otp`, { method: "POST", body: form({ csrf, ma: `10000${i}`, loai: "0" }) });
  assert.equal(S.count(/two-factor/) - n, 5);
  assert.equal(r.status, 404);
  const l2 = (await cAn.call("esign_login")).duong_dan;
  for (let i = 0; i < 12; i++) r = await browser().enter(l2, "sai");
  assert.equal(r.status, 429);
  assert.match((await browser().enter(l2, an.code)).text, /Mật khẩu eSign/, "nhap dung van vao duoc");
});
test("dang nhap eSign toi da 3 lan/10 phut cho MOI nguoi: nguoi nay het luot khong chan nguoi kia", async () => {
  M.resetRateLimits();
  const link = (await cAn.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, an.code), n = S.count(/login-api/);
  let r;
  for (let i = 0; i < 5; i++) r = await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "an@thu.vn", mat_khau: "MatKhauSai#77" }) });
  assert.equal(S.count(/login-api/) - n, 3);
  assert.equal(r.status, 429);
  assert.match((await loginEsign(cBinh, binh.code, "binh@thu.vn")).r.text, /Đã đăng nhập/);
});
test("mat khau, OTP, token khong co trong trang loi, nhat ky, ket qua cong cu, thu muc du lieu", async () => {
  M.resetRateLimits();
  const link = (await cAn.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, an.code);
  const r = await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "an@thu.vn", mat_khau: "MatKhauSai#77" }) });
  assert.equal(r.status, 401);
  assert.match(r.text, /Sai tài khoản hoặc mật khẩu \*\*\*/);
  const all = fs.readdirSync(A.dir, { recursive: true }).map((f) => path.join(A.dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n") + JSON.stringify(await cAn.call("misa_status"));
  for (const x of ["MatKhauSai#77", S.users["an@thu.vn"].pw, "482913", ...S.es.keys(), ...S.refresh.keys(), idOf(link), b.cookie.split("=")[1]]) assert.ok(!all.includes(x), `lo ${x.slice(0, 12)}`);
});
test("tieu de bao ve trang: khong luu dem, khong nhung khung, CSP, cookie HttpOnly", async () => {
  const link = (await cAn.call("ky_so_tep", { viec: "them" })).duong_dan, r = await browser().go(link);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.match(r.headers["content-security-policy"], /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(r.headers["referrer-policy"], "same-origin");
  const c = await raw(`${link}/ma`, { method: "POST", body: form({ ma: an.code }), headers: { Origin: A.url, "Content-Type": "application/x-www-form-urlencoded" } });
  assert.match(c.headers["set-cookie"][0], /HttpOnly; SameSite=Lax/);
});
test("tai tep len: thieu cookie, sai csrf, lech khuc, vuot kich thuoc, ten doc hai, sai loai", async () => {
  const link = (await cAn.call("ky_so_tep", { viec: "them" })).duong_dan, b = browser(), p = await b.enter(link, an.code);
  const send = (h, body = PDF, who = b) => who.go(`${link}/tep`, { method: "POST", body, headers: { "Content-Type": "application/octet-stream", "X-Csrf": p.csrf, "X-Vi-Tri": "0", "X-Kich-Thuoc": String(PDF.length), "X-Ten-Tep": "a.pdf", ...h } });
  assert.equal((await send({}, PDF, browser())).status, 404);
  assert.equal((await send({ "X-Csrf": "x" })).status, 403);
  for (const h of [{ "X-Vi-Tri": "5" }, { "X-Kich-Thuoc": "3" }, { "X-Kich-Thuoc": "999999999" }, { "X-Ten-Tep": "a.exe" }, { "X-Ten-Tep": "%zz.pdf" }, { "X-Ten-Tep": "a.xml" }]) assert.equal((await send(h)).status, 400, JSON.stringify(h));
  const ok = JSON.parse((await send({ "X-Ten-Tep": encodeURIComponent("../../etc/\u202Efdp.x\r\n.pdf") })).text);
  assert.doesNotMatch(ok.ten, /[\/\\\r\n\u202E]/);
  assert.match(ok.ten, /\.pdf$/);
});
test("WeSign: MISA chuyen trinh duyet ve, SID khong qua chat; ke khac khong gan duoc SID vao phien nguoi nay", async () => {
  const link = (await cAn.call("wesign_login_url")).duong_dan, b = browser(), p = await b.enter(link, an.code);
  const misa = new URL(/href="(https:\/\/amisapp[^"]+)"/.exec(p.text)[1].replace(/&amp;/g, "&"));
  const back = misa.searchParams.get("redirectUri");
  assert.ok(back.startsWith(`${A.url}/ky-so-ve/`));
  S.sids.set("SID-AN-1", "an"); S.sids.set("SID-XAU", "ke-xau");
  assert.equal((await browser().go(`${back}/?sID=SID-XAU`)).status, 404, "trinh duyet khac");
  assert.equal((await b.go(`/ky-so-ve/${"B".repeat(43)}/?sID=SID-XAU`)).status, 404, "ke xau khong biet ma trang thai");
  const r = await b.go(`${back}/?sID=SID-AN-1&lid=vi&env=Production`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.location, "/ky-so/xong/wesign");
  assert.equal((await b.go(`${back}/?sID=SID-XAU`)).status, 404, "dung mot lan");
  assert.ok((await cAn.call("misa_status")).session.WESIGN);
  assert.equal((await cBinh.call("misa_status")).session.WESIGN, undefined);
  // Cach du phong: dan dia chi.
  const l2 = (await cBinh.call("wesign_login_url")).duong_dan, b2 = browser(), p2 = await b2.enter(l2, binh.code);
  S.sids.set("SID-BINH", "binh");
  assert.equal((await b2.go(`${l2}/wesign`, { method: "POST", body: form({ csrf: p2.csrf, sid: "https://www.misa.vn/?sid=SID-BINH&lid=vi" }) })).status, 303);
});
test("WeSign may chu: gui luong ky, nguoi khac khong thay; nhat ky ghi nguoi nhan, khong ghi noi dung email", async () => {
  const { tep } = JSON.parse((await upload(cAn, an.code, "ws.pdf")).r.text);
  const a = { tep, ten_tai_lieu: "HĐ", email_nguoi_gui: "g@thu.vn", tieu_de: "Mời ký", noi_dung: "Noi-dung-rieng", nguoi_nhan: [{ ten: "A", email: "a@thu.vn", khoa: "###Signature1###" }] };
  const p = await cAn.call("wesign_gui_ky", a);
  const r = await cAn.call("wesign_gui_ky", { ...a, confirm_token: p.confirm_code });
  assert.equal(r.da_gui, true, JSON.stringify(r));
  const l = A.logs().find((x) => x.wesign && x.su_kien === "gui_lenh_ghi");
  assert.deepEqual(l.wesign.nguoi_nhan, ["a@thu.vn"]);
  assert.doesNotMatch(JSON.stringify(A.logs()), /Noi-dung-rieng/);
});
test("401 giua phien: lam moi mot lan bang refresh token cua chinh nguoi do; hong thi mat phien", async () => {
  const own = sessions.ownerFor(A.store, binh.id), get = () => sessions.asOwner(own, () => sessions.getSession("ESIGN"));
  get().at -= 60e3;
  for (const [t, n] of S.es) if (n === "binh@thu.vn") S.es.delete(t);
  const n = S.count(/refreshtoken/);
  assert.equal((await cBinh.call("esign_chung_thu")).tai_khoan_esign, "binh@thu.vn");
  assert.equal(S.count(/refreshtoken/) - n, 1);
  get().at -= 60e3; S.es.clear(); S.refresh.clear();
  await cBinh.call("esign_chung_thu");
  assert.match((await cBinh.call("esign_chung_thu")).error, /chưa đăng nhập/);
});
test("phien het sau 12 gio o may chu du token MISA con 30 ngay", async () => {
  M.resetRateLimits();
  await loginEsign(cBinh, binh.code, "binh@thu.vn");
  const own = sessions.ownerFor(A.store, binh.id), s = sessions.asOwner(own, () => sessions.getSession("ESIGN"));
  assert.ok(s.exp <= Date.now() + 12 * 3600e3);
});
test("thu quyen giua luc cho dong y: khong gui ky; khoa, mo khoa, doi ma deu mat phien ngay", async () => {
  M.resetRateLimits();
  S.phone = () => "PENDING";
  await loginEsign(cBinh, binh.code, "binh@thu.vn");
  const { tep } = JSON.parse((await upload(cBinh, binh.code, "k.pdf", Buffer.concat([PDF, Buffer.from("k")]))).r.text);
  const n = S.count(/signing\/hash/);
  const c = await A.connect(binh.code, { elicit: async () => { A.store.setRole(binh.id, "thu-kho"); return { action: "accept", content: {} }; } });
  const r = await c.call("esign_ky_tep", { tep: [tep], chung_thu: "key-binh-0001" });
  assert.equal(r.denied, true, JSON.stringify(r));
  A.store.setRole(binh.id, "nguoi-ky");
  // Ma xac nhan cap truoc khi bi khoa khong dung lai duoc sau khi mo khoa.
  const c1 = await A.connect(binh.code), args = { tep: [tep], chung_thu: "key-binh-0001", ly_do: "x" }, pre = await c1.call("esign_ky_tep", args);
  assert.equal(pre.needs_confirmation, true);
  A.store.setLocked(binh.id, true); A.store.setLocked(binh.id, false);
  const c1b = await A.connect(binh.code);
  assert.ok((await c1b.call("esign_ky_tep", { ...args, confirm_token: pre.confirm_code })).error);
  await c1.close().catch(() => {}); await c1b.close();
  assert.equal(S.count(/signing\/hash/), n);
  await c.close().catch(() => {});
  const c2 = await A.connect(binh.code);
  assert.match((await c2.call("esign_chung_thu")).error, /chưa đăng nhập/);
  assert.deepEqual((await c2.call("ky_so_tep", { viec: "ds" })).tep, []);
  await loginEsign(c2, binh.code, "binh@thu.vn");
  assert.ok((await c2.call("misa_status")).session.ESIGN);
  const link = (await c2.call("ky_so_tep", { viec: "them" })).duong_dan;
  const { code } = A.store.reissue ? { code: A.store.reissue(binh.id, new Date(Date.now() + 86400e3).toISOString()) } : {};
  assert.equal((await browser().go(link)).status, 404, "duong dan cap truoc khi doi ma mat hieu luc");
  const c3 = await A.connect(code);
  assert.equal((await c3.call("misa_status")).session.ESIGN, undefined);
  await c2.close().catch(() => {}); await c3.close();
});
test("bi khoa dung luc MISA dang tra token: token moi bi bo", async () => {
  M.resetRateLimits();
  const x = A.add("nguoi-ky", "X"), c = await A.connect(x.code), link = (await c.call("esign_login")).duong_dan, b = browser(), p = await b.enter(link, x.code);
  S.override = (u) => { if (/login-api/.test(u)) { A.store.setLocked(x.id, true); A.store.setLocked(x.id, false); } return null; };
  await b.go(`${link}/esign`, { method: "POST", body: form({ csrf: p.csrf, tai_khoan: "binh@thu.vn", mat_khau: S.users["binh@thu.vn"].pw }) });
  S.override = null;
  const c2 = await A.connect(x.code);
  assert.equal((await c2.call("misa_status")).session.ESIGN, undefined);
  await c.close().catch(() => {}); await c2.close();
});
test("thu quyen giua chung: khong lay duoc ket qua, khong ky", async () => {
  const x = A.add("nguoi-ky", "Y"), c = await A.connect(x.code);
  assert.ok((await c.call("esign_login")).duong_dan);
  A.store.setRole(x.id, "thu-kho");
  for (const [n, a] of [["esign_login", {}], ["esign_ket_qua", {}], ["esign_ky_tep", { tep: ["x"] }], ["ky_so_tep", { viec: "ds" }]]) assert.equal((await c.call(n, a)).denied, true, n);
  await c.close();
});
test("khong co ngu canh nguoi dung thi khong cham duoc ngan cua ai", () => {
  assert.equal(sessions.owner().personal, true);
  assert.equal(sessions.getSession("ESIGN"), null);
});
