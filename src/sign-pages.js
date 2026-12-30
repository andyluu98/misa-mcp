// Trang rieng tren may chu cong ty de nhan vien dang nhap eSign, WeSign va dua tep vao, lay tep ra.
// Mat khau, OTP, SID di thang tu trinh duyet toi may chu nay, khong qua khung chat va khong qua Claude.
//
// Hai lop khoa: (1) duong dan ngau nhien, song 10 phut, cap cho dung mot nguoi; (2) ma ca nhan cua CHINH nguoi do nhap tren trinh duyet nay.
// Thieu lop (2), ke xau gui duong dan cua minh cho dong nghiep, dong nghiep dang nhap vao va phien ky roi vao tay ke xau.
import crypto from "node:crypto";
import express from "express";
import { asOwner, ownerFor, addFile, assertRoom, cleanFileName, FILE_EXT, MAX_FILE, fileView, getSession, box } from "./sessions.js";
import * as auth from "./auth.js";
import { mask } from "./http.js";

const TICKET_MS = 10 * 60e3, FILE_TICKET_MS = 30 * 60e3, WEB_MS = 30 * 60e3;
const CHUNK = 700 * 1024; // Caddy mau chan than yeu cau tren 1 MB nen trang gui tep theo tung khuc
const random = () => crypto.randomBytes(32).toString("base64url");
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const MAX_WEBS = 5; // phien trinh duyet cung luc cua mot nguoi
const tickets = new Map(); // bam(duong dan) -> { owner, viec, exp, duoc, ... }
const webs = new Map(); // bam(cookie) -> { owner, csrf, exp }
let origin = null;

// Con han, ma ca nhan chua doi, va nguoi do VAN con quyen da dung de xin duong dan.
const live = (t) => !!t && t.exp > Date.now() && t.owner.alive() && t.duoc();
let pruned = 0;
// Moi muc phai doc kho nhan vien nen chi don moi giay mot lan: nguoi ngoai goi lien tuc khong lam nghen may chu. Quyen van kiem lai o tung lan dung.
const prune = () => { const now = Date.now(); if (Math.abs(now - pruned) < 1000) return; pruned = now; for (const m of [tickets, webs]) for (const [k, v] of m) if (v.exp <= now || !v.owner.alive()) m.delete(k); };
// viec: "esign" | "wesign" | "tai-len" | "tai-xuong"
// duoc() = nguoi nay con quyen khong, hoi lai moi lan dung duong dan.
export function makeLink(owner, viec, duoc, extra = {}) {
  if (!origin || owner.personal) throw new Error("Chức năng này chỉ có ở chế độ máy chủ.");
  prune();
  const mine = [...tickets].filter(([, t]) => t.owner.key === owner.key);
  if (mine.length >= 20) tickets.delete(mine[0][0]);
  const id = random();
  tickets.set(hash(id), { owner, viec, duoc, exp: Date.now() + (viec === "tai-xuong" ? FILE_TICKET_MS : TICKET_MS), ...extra });
  return `${origin}/ky-so/${id}`;
}

export function mountSigning(app, { store, audit, page, esc, publicUrl, fails }) {
  origin = publicUrl.origin;
  const https = publicUrl.protocol === "https:";
  const COOKIE = https ? "__Host-misa_ky_so" : "misa_ky_so";
  const form = express.urlencoded({ extended: false, limit: "8kb", inflate: false });
  const one = (v) => (typeof v === "string" ? v : "");
  const gone = (res) => page(res, 404, "Đường dẫn không còn hiệu lực", "<p>Đường dẫn đã dùng, đã hết hạn hoặc không đúng. Quay lại Claude và yêu cầu đường dẫn mới.</p>");
  const box1 = (t, err) => (err ? `<p class="loi" role="alert">${esc(err)}</p>` : "") + t;
  const done = (res, title, text) => page(res, 200, title, `<p>${esc(text)}</p><p>Đóng trang này và quay lại Claude.</p>`);
  const log = (t, su_kien, more) => audit.tryWrite({ su_kien, nguoi: t.owner.id, ...more });

  const webOf = (req) => {
    const c = String(req.headers.cookie || "").split(/;\s*/).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const w = c ? webs.get(hash(c)) : null;
    return w && w.exp > Date.now() && w.owner.alive() ? w : null;
  };
  // Chi nhan bieu mau gui tu chinh trang nay.
  const sameSite = (req) => {
    const o = req.headers.origin, s = req.headers["sec-fetch-site"];
    if (o && o !== "null" && o !== origin) return false;
    if (s && s !== "same-origin") return false;
    return o === origin || s === "same-origin";
  };

  app.use(["/ky-so", "/ky-so-ve"], (_req, res, next) => { prune(); res.set({ "Referrer-Policy": "same-origin", "Cache-Control": "no-store" }); next(); });

  // Tim duong dan va kiem dung nguoi. Tra ve null khi da tu tra loi.
  const open = (req, res, { post } = {}) => {
    const t = tickets.get(hash(req.params.ve));
    if (!live(t)) { gone(res); return null; }
    if (post && !sameSite(req)) { page(res, 403, "Yêu cầu bị từ chối", "<p>Biểu mẫu không được gửi từ trang này.</p>"); return null; }
    const w = webOf(req);
    if (!w || w.owner.key !== t.owner.key) {
      if (post) gone(res); else askCode(res, req.params.ve);
      return null;
    }
    if (post) {
      const a = Buffer.from(one(req.body?.csrf) || one(req.headers["x-csrf"])), b = Buffer.from(w.csrf);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { page(res, 403, "Yêu cầu bị từ chối", "<p>Mở lại đường dẫn từ đầu.</p>"); return null; }
    }
    return { t, w, ve: req.params.ve };
  };
  const as = (t, fn) => asOwner(t.owner, fn);

  function askCode(res, ve, error, status = 200) {
    page(res, status, "Xác nhận người sử dụng", box1(`<p>Trang này dùng để đăng nhập chữ ký số hoặc chuyển tệp cho người vừa yêu cầu trong Claude.</p>
<form method="post" action="/ky-so/${esc(ve)}/ma"><label for="ma">Mã cá nhân do quản trị công ty cấp</label>
<input id="ma" name="ma" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200" required autofocus><button type="submit">Tiếp tục</button></form>
<p class="nho">Chỉ tiếp tục nếu chính anh/chị vừa yêu cầu trong Claude. Nếu đường dẫn do người khác gửi, hãy đóng trang và báo quản trị.</p>`, error));
  }
  app.post("/ky-so/:ve/ma", form, (req, res) => {
    const t = tickets.get(hash(req.params.ve));
    if (!live(t)) return gone(res);
    if (!sameSite(req)) return page(res, 403, "Yêu cầu bị từ chối", "<p>Biểu mẫu không được gửi từ trang này.</p>");
    const u = store.verifyCode(one(req.body?.ma));
    if (!u) {
      if (fails.hit(req.ip)) { res.set("Retry-After", String(fails.wait(req.ip))); return askCode(res, req.params.ve, "Nhập sai quá nhiều lần. Kiểm tra lại mã với quản trị công ty.", 429); }
      audit.tryWrite({ su_kien: "dang_nhap_sai", ip: req.ip, trang: "ky_so" });
      return askCode(res, req.params.ve, "Mã không đúng, đã hết hạn hoặc đã bị khóa.", 401);
    }
    if (u.id !== t.owner.id) {
      audit.tryWrite({ su_kien: "ky_so_sai_nguoi", nguoi: u.id, duong_dan_cua: t.owner.id, ip: req.ip });
      tickets.delete(hash(req.params.ve));
      return page(res, 403, "Đường dẫn này không phải của anh/chị", "<p>Đường dẫn được cấp cho người khác nên đã bị hủy. Nếu có người gửi đường dẫn này cho anh/chị, hãy báo quản trị công ty.</p>");
    }
    const c = random();
    const mine = [...webs].filter(([, w]) => w.owner.key === t.owner.key);
    if (mine.length >= MAX_WEBS) webs.delete(mine[0][0]); // nhap ma nhieu lan chi day phien cua chinh minh
    webs.set(hash(c), { owner: ownerFor(store, u.id), csrf: random(), exp: Date.now() + WEB_MS });
    // Lax: WeSign chuyen trinh duyet tu trang MISA ve day nen Strict se lam mat cookie. Moi lenh gui bieu mau deu kiem nguon va ma csrf.
    res.set("Set-Cookie", `${COOKIE}=${c}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${WEB_MS / 1000}${https ? "; Secure" : ""}`);
    res.redirect(303, `/ky-so/${req.params.ve}`);
  });

  app.get("/ky-so/xong/:loai", (req, res) => (req.params.loai === "wesign" ? done(res, "Đã đăng nhập WeSign", "Phiên WeSign đã gắn với tài khoản của anh/chị.") : gone(res)));
  app.get("/ky-so/:ve", (req, res) => { const c = open(req, res); if (c) VIEW[c.t.viec](res, c); });

  // ---- eSign ----
  const field = (c) => `<input type="hidden" name="csrf" value="${esc(c.w.csrf)}">`;
  const VIEW = {
    esign(res, c, error, status = 200) {
      const u = store.get(c.t.owner.id);
      if (c.t.otp) {
        return page(res, status, "Nhập mã xác thực eSign", box1(`<p>MISA yêu cầu mã xác thực cho tài khoản <b>${esc(c.t.otp.userName)}</b>.</p>
<form method="post" action="/ky-so/${esc(c.ve)}/otp">${field(c)}<label for="ma">Mã xác thực</label><input id="ma" name="ma" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required autofocus>
<p><label><input type="radio" name="loai" value="0"${c.t.otp.app ? "" : " checked"}> Mã gửi qua tin nhắn hoặc email</label><label><input type="radio" name="loai" value="1"${c.t.otp.app ? " checked" : ""}> Mã trong ứng dụng</label></p>
<button type="submit">Xác nhận</button></form><form method="post" action="/ky-so/${esc(c.ve)}/gui-lai">${field(c)}<button type="submit">Gửi lại mã</button></form>`, error));
      }
      page(res, status, "Đăng nhập MISA eSign", box1(`<p>Phiên eSign sẽ gắn riêng với <b>${esc(u.ten)}</b>. Người khác trong công ty không dùng được phiên này.</p>
<form method="post" action="/ky-so/${esc(c.ve)}/esign">${field(c)}<label for="tk">Tài khoản eSign (email hoặc số điện thoại)</label><input id="tk" name="tai_khoan" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200" required autofocus>
<p></p><label for="mk">Mật khẩu eSign</label><input id="mk" name="mat_khau" type="password" autocomplete="off" maxlength="200" required><button type="submit">Đăng nhập</button></form>
<p class="nho">Mật khẩu chỉ dùng một lần để đăng nhập MISA, không được lưu lại và không gửi tới Claude. Mỗi lần ký vẫn phải duyệt trên điện thoại.</p>`, error));
    },
    wesign(res, c, error, status = 200) {
      c.t.state ||= random();
      const back = `${origin}/ky-so-ve/${c.t.state}`;
      page(res, status, "Đăng nhập WeSign", box1(`<p>Phiên WeSign sẽ gắn riêng với <b>${esc(store.get(c.t.owner.id).ten)}</b>.</p>
<p>1. <a href="${esc(auth.wesignLoginUrl(back))}">Mở trang đăng nhập của MISA</a>, đăng nhập bằng tài khoản được phân quyền WeSign. Trình duyệt tự quay về đây khi xong.</p>
<form method="post" action="/ky-so/${esc(c.ve)}/wesign">${field(c)}<label for="sid">2. Nếu không tự quay về, dán địa chỉ trên thanh trình duyệt vào đây trong vòng 1 phút</label><input id="sid" name="sid" autocomplete="off" maxlength="1000" required><button type="submit">Hoàn tất</button></form>`, error));
    },
    "tai-len"(res, c) {
      page(res, 200, "Đưa tệp vào để ký", `<p>Chọn tệp ${esc(FILE_EXT.join(", "))}, tối đa ${MAX_FILE / 1048576} MB. Tệp chỉ nằm trong bộ nhớ máy chủ và tự xóa sau 60 phút.</p>
<label for="tep">Tệp</label><input id="tep" type="file" accept="${esc(FILE_EXT.join(","))}"><button id="gui" type="button">Tải lên</button><p id="kq" role="status"></p>`, "", `
const $=(i)=>document.getElementById(i),say=(t)=>{$("kq").textContent=t};
$("gui").onclick=async()=>{const f=$("tep").files[0];if(!f)return say("Chưa chọn tệp.");if(f.size>${MAX_FILE})return say("Tệp quá lớn.");$("gui").disabled=true;
try{for(let i=0;i===0||i<f.size;i+=${CHUNK}){say("Đang tải lên "+Math.round(i/f.size*100)+"%");
const r=await fetch(location.pathname+"/tep",{method:"POST",headers:{"Content-Type":"application/octet-stream","X-Csrf":${JSON.stringify(c.w.csrf)},"X-Vi-Tri":String(i),"X-Kich-Thuoc":String(f.size),"X-Ten-Tep":encodeURIComponent(f.name)},body:f.slice(i,i+${CHUNK})});
const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.loi||"Không tải lên được.");if(d.tep)say("Đã nhận tệp "+d.ten+". Mã SHA-256: "+d.sha256+". Quay lại Claude để tiếp tục.")}}
catch(e){say(e.message);$("gui").disabled=false}};`);
    },
    "tai-xuong"(res, c) {
      const f = as(c.t, () => box().files.get(c.t.tep));
      if (!f) return gone(res);
      page(res, 200, "Tải tệp", `<p><b>${esc(f.ten)}</b> (${Math.ceil(f.buf.length / 1024)} KB)</p><p class="nho">SHA-256: ${esc(f.sha)}</p><p><a href="/ky-so/${esc(c.ve)}/tep">Tải về máy</a></p>`);
    },
  };

  // Loi MISA hien tren trang rieng: bo mat khau, OTP phong khi MISA nhac lai trong thong bao.
  const scrub = (res, ...secrets) => { let s = mask(auth.misaMsg(res)); for (const x of secrets) if (x) s = s.split(x).join("***"); return s.trim(); };
  const handle = (viec, fn) => [form, async (req, res, next) => {
    try {
      const c = open(req, res, { post: true });
      if (!c) return;
      if (c.t.viec !== viec) return gone(res);
      if (c.t.busy) return page(res, 409, "Đang xử lý", "<p>Yêu cầu trước đang chạy. Chờ vài giây rồi mở lại đường dẫn.</p>");
      c.t.busy = true;
      try { await as(c.t, () => fn(req, res, c)); } finally { c.t.busy = false; }
    } catch (e) { next(e); }
  }];
  const finish = (c, req, code) => { tickets.delete(hash(c.ve)); log(c.t, "dang_nhap_ky_so", { san_pham: code, tai_khoan: getSession(code)?.user?.tai_khoan, ip: req.ip }); };

  app.post("/ky-so/:ve/esign", ...handle("esign", async (req, res, c) => {
    const userName = one(req.body.tai_khoan).trim(), password = one(req.body.mat_khau);
    if (!userName || !password) return VIEW.esign(res, c, "Nhập đủ tài khoản và mật khẩu.", 400);
    const old = getSession("ESIGN"), r = await auth.esignLogin({ userName, password });
    if (r.data?._rate_limited) return VIEW.esign(res, c, `Đã đăng nhập quá 3 lần trong 10 phút. Thử lại sau ${r.data.retry_after} giây.`, 429);
    if (auth.esignNeedsOtp(r)) {
      const d = r.data?.data?.default ?? r.data?.default;
      c.t.otp = { userName, tries: 0, app: d?.appAuthenticator === true && !d?.email && !d?.phoneNumber };
      return VIEW.esign(res, c);
    }
    if (getSession("ESIGN") && getSession("ESIGN") !== old) { finish(c, req, "ESIGN"); return done(res, "Đã đăng nhập eSign", "Phiên eSign đã gắn với tài khoản của anh/chị."); }
    log(c.t, "dang_nhap_ky_so_hong", { san_pham: "ESIGN", tai_khoan: userName, ip: req.ip });
    VIEW.esign(res, c, `Không đăng nhập được eSign. ${scrub(r, password)}`, 401);
  }));
  app.post("/ky-so/:ve/otp", ...handle("esign", async (req, res, c) => {
    const code = one(req.body.ma).trim();
    if (!c.t.otp) return gone(res);
    if (!/^[A-Za-z0-9]{4,10}$/.test(code)) return VIEW.esign(res, c, "Mã xác thực không đúng dạng.", 400);
    if (++c.t.otp.tries > 5) { tickets.delete(hash(c.ve)); return gone(res); }
    const old = getSession("ESIGN"), r = await auth.esignVerifyOtp({ code, otp_type: one(req.body.loai) === "1" ? 1 : 0, remember: false, userName: c.t.otp.userName });
    if (getSession("ESIGN") && getSession("ESIGN") !== old) { finish(c, req, "ESIGN"); return done(res, "Đã đăng nhập eSign", "Phiên eSign đã gắn với tài khoản của anh/chị."); }
    log(c.t, "dang_nhap_ky_so_hong", { san_pham: "ESIGN", tai_khoan: c.t.otp.userName, ip: req.ip });
    VIEW.esign(res, c, `Mã xác thực chưa được chấp nhận. ${scrub(r, code)}`, 401);
  }));
  app.post("/ky-so/:ve/gui-lai", ...handle("esign", async (_req, res, c) => {
    if (!c.t.otp) return gone(res);
    const r = await auth.esignResendOtp({ userName: c.t.otp.userName });
    VIEW.esign(res, c, r.data?._rate_limited ? `Đã yêu cầu mã quá nhiều lần. Thử lại sau ${r.data.retry_after} giây.` : auth.esignOk(r) ? "Đã yêu cầu MISA gửi lại mã." : `Không gửi lại được mã. ${scrub(r)}`);
  }));

  // ---- WeSign ----
  const sidOf = (s) => { let v = String(s || "").trim(); if (/^https?:/i.test(v)) { try { v = [...new URL(v).searchParams].find(([k]) => k.toLowerCase() === "sid")?.[1] || ""; } catch { v = ""; } } return /^[\x21-\x7e]{4,500}$/.test(v) ? v : null; };
  const exchange = async (req, res, c, sid) => {
    if (!sid) return VIEW.wesign(res, c, "Địa chỉ không có mã đăng nhập (sid). Đăng nhập lại theo bước 1.", 400);
    const old = getSession("WESIGN"), r = await auth.wesignExchangeSid(sid);
    if (!getSession("WESIGN") || getSession("WESIGN") === old) { c.t.state = null; return VIEW.wesign(res, c, `Không đăng nhập được WeSign, mã đăng nhập chỉ có hiệu lực 1 phút. ${scrub(r, sid)}`, 401); }
    finish(c, req, "WESIGN");
    res.redirect(303, "/ky-so/xong/wesign"); // xoa SID khoi thanh dia chi
  };
  app.post("/ky-so/:ve/wesign", ...handle("wesign", (req, res, c) => exchange(req, res, c, sidOf(req.body.sid))));
  // MISA chuyen trinh duyet ve day kem ?sID=. Duong dan co ma ngau nhien rieng (chong gan nham tai khoan cua ke khac) va phai dung trinh duyet da xac nhan nguoi.
  app.get("/ky-so-ve/:state", async (req, res, next) => {
    try {
      const w = webOf(req), hit = [...tickets].find(([, t]) => t.viec === "wesign" && t.state && hash(t.state) === hash(req.params.state));
      if (!hit || !live(hit[1]) || !w || w.owner.key !== hit[1].owner.key || hit[1].busy) return gone(res);
      const t = hit[1], sid = sidOf(Object.entries(req.query).find(([k]) => k.toLowerCase() === "sid")?.[1]);
      t.busy = true; t.state = null; // mot lan
      try {
        await as(t, async () => {
          const old = getSession("WESIGN"), r = sid ? await auth.wesignExchangeSid(sid) : null;
          const s = getSession("WESIGN");
          if (!r || !s || s === old) return page(res, 401, "Chưa đăng nhập được WeSign", `<p class="loi" role="alert">${esc(r ? scrub(r, sid) : "MISA không trả mã đăng nhập.")}</p><p>Mở lại đường dẫn trong Claude để đăng nhập lại.</p>`);
          tickets.delete(hit[0]);
          log(t, "dang_nhap_ky_so", { san_pham: "WESIGN", ip: req.ip });
          res.redirect(303, "/ky-so/xong/wesign");
        });
      } finally { t.busy = false; }
    } catch (e) { next(e); }
  });

  // ---- Tep ----
  const json = (res, status, o) => res.status(status).json(o);
  // Kiem nguoi gui TRUOC khi nhan than yeu cau: nguoi ngoai khong bat may chu giu du lieu duoc.
  const mayUpload = (req, res, next) => {
    const t = tickets.get(hash(req.params.ve)), w = webOf(req), no = (status, loi) => { res.set("Connection", "close"); json(res, status, { loi }); };
    if (!live(t) || t.viec !== "tai-len" || !w || w.owner.key !== t.owner.key) return no(404, "Đường dẫn không còn hiệu lực.");
    if (!sameSite(req) || one(req.headers["x-csrf"]) !== w.csrf) return no(403, "Yêu cầu bị từ chối.");
    next();
  };
  app.post("/ky-so/:ve/tep", mayUpload, express.raw({ type: "application/octet-stream", limit: "1mb", inflate: false }), (req, res) => {
    const ve = hash(req.params.ve), t = tickets.get(ve);
    if (!live(t)) return json(res, 404, { loi: "Đường dẫn không còn hiệu lực." });
    try {
      as(t, () => {
        const at = Number(req.headers["x-vi-tri"]), size = Number(req.headers["x-kich-thuoc"]), ten = cleanFileName(decodeURIComponent(one(req.headers["x-ten-tep"])));
        if (!Number.isInteger(size) || size < 1 || size > MAX_FILE) throw new Error("Kích thước tệp không hợp lệ.");
        if (!FILE_EXT.some((e) => ten.endsWith(e))) throw new Error(`Chỉ nhận tệp ${FILE_EXT.join(", ")}.`);
        const b = box();
        if (at === 0) { delete b.up; assertRoom(size); b.up = { ve, ten, size, parts: [], n: 0, exp: Date.now() + TICKET_MS }; } // moi nguoi mot lan tai do dang
        const up = b.up;
        if (up?.ve !== ve || up.n !== at || up.size !== size || up.ten !== ten || !Buffer.isBuffer(req.body) || !req.body.length || at + req.body.length > size) { if (up?.ve === ve) delete b.up; throw new Error("Tệp tải lên bị đứt đoạn. Bấm tải lên lại."); }
        up.parts.push(req.body); up.n += req.body.length;
        if (up.n < size) return json(res, 200, { nhan: up.n });
        delete b.up;
        const buf = Buffer.concat(up.parts);
        const f = addFile({ ten, buf });
        tickets.delete(ve);
        log(t, "dua_tep_vao", { tep: f.ten, sha256: f.sha, ip: req.ip });
        const v = fileView(f);
        json(res, 200, { tep: v.tep, ten: v.ten, sha256: v.sha256 });
      });
    } catch (e) { json(res, 400, { loi: e instanceof URIError ? "Tên tệp không hợp lệ." : e.message }); }
  });
  app.get("/ky-so/:ve/tep", (req, res) => {
    const c = open(req, res);
    if (!c) return;
    const f = c.t.viec === "tai-xuong" && as(c.t, () => box().files.get(c.t.tep));
    if (!f) return gone(res);
    log(c.t, "lay_tep_ra", { tep: f.ten, sha256: f.sha, ip: req.ip });
    res.set({ "Content-Type": "application/octet-stream", "Content-Security-Policy": "default-src 'none'; sandbox", "Content-Disposition": `attachment; filename="tep"; filename*=UTF-8''${encodeURIComponent(f.ten).replace(/['()*]/g, (x) => "%" + x.charCodeAt(0).toString(16))}` }).send(f.buf);
  });
}
