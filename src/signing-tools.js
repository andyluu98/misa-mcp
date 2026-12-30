// Cong cu MCP cho ky so eSign va tai lieu WeSign. index.js dua vao: kiem quyen, hoi nguoi dung, nhat ky.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { env, allowWrite, configured, PRODUCTS } from "./config.js";
import * as auth from "./auth.js";
import * as S from "./sessions.js";
import * as E from "./esign-flow.js";
import * as W from "./wesign-flow.js";
import { makeLink } from "./sign-pages.js";

// Goi chung (misa_call, misa_call_endpoint) khong duoc ghi vao eSign, WeSign: ban xem truoc chung khong cho thay ten tep that, chu chung thu
// hay du nguoi nhan, va cac API tep can dang gui rieng. Khop theo duong dan vi moi san pham dung chung mot may chu MISA.
export function genericBlocked(p, read) {
  const m = /(?:^|\/)(esign|wesign)\//i.exec((p = String(p).split("?")[0].replace(/%2f/gi, "/"))); // tham so duong dan bi ma hoa dau gach cheo
  if (!m || (read && !/\/file\/download/i.test(p))) return null;
  return m[1].toLowerCase() === "esign"
    ? "Ký số eSign chỉ thực hiện qua ky_so_tep (đưa tệp vào), esign_ky_tep và esign_ket_qua để người dùng thấy rõ tệp, mã băm và chủ chứng thư trước khi ký. Lệnh KHÔNG được gửi."
    : "Tài liệu WeSign chỉ gửi, hủy, tải qua wesign_gui_ky, wesign_tao_lo, wesign_huy, wesign_tai_ban_ky để người dùng thấy đủ người nhận trước khi gửi. Lệnh KHÔNG được gửi.";
}

// ---- Tep tren may ca nhan ----
function readLocal(p) {
  // Duong dan mang (\\may\...) lam Windows tu gui thong tin dang nhap sang may khac.
  if (/^[\\/]{2}/.test(p) || !path.isAbsolute(p)) throw new Error("Cần đường dẫn tuyệt đối của tệp trên máy này.");
  if (!S.FILE_EXT.includes(path.extname(p).toLowerCase())) throw new Error(`Chỉ nhận tệp ${S.FILE_EXT.join(", ")}.`);
  let real;
  try { real = fs.realpathSync(p); } catch { throw new Error("Không tìm thấy tệp."); }
  if (path.extname(real).toLowerCase() !== path.extname(p).toLowerCase()) throw new Error("Đường dẫn trỏ tới một tệp khác loại.");
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error("Đường dẫn không phải tệp.");
  if (st.size > S.MAX_FILE) throw new Error(`Tệp vượt quá ${S.MAX_FILE / 1048576} MB.`);
  return S.addFile({ ten: path.basename(p), buf: fs.readFileSync(real), thu_muc: path.dirname(real) });
}
// Khong bao gio ghi de tep co san: trung ten thi them so.
export function writeLocal(f, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(f.ten), stem = path.basename(f.ten, ext);
  for (let i = 1; i < 1000; i++) {
    const out = path.join(dir, `${stem}${i > 1 ? `_${i}` : ""}${ext}`);
    try { fs.writeFileSync(out, f.buf, { flag: "wx" }); return out; } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  throw new Error("Thư mục có quá nhiều tệp trùng tên.");
}
const outDir = (f) => f.thu_muc || env("MISA_THU_MUC_TEP", path.join(os.homedir(), "Downloads"));
// Giao tep: may ca nhan ghi ra dia, may chu cap duong dan tai rieng cho nguoi nay.
function deliver(f, link) {
  if (S.owner().personal) {
    // Thu muc cua tep goc khong ghi duoc (o dia chi doc, tep dinh kem...): luu vao thu muc tai ve, khong de mat tep da ky.
    if (!f.da_luu) try { f.da_luu = writeLocal(f, outDir(f)); } catch (e) { if (!f.thu_muc) throw e; f.da_luu = writeLocal(f, outDir({})); }
    return { ten: f.ten, sha256: f.sha, da_luu_tai: f.da_luu };
  }
  return { ten: f.ten, sha256: f.sha, tai_ve: link("tai-xuong", { tep: f.id }), ghi_chu: "Gửi đường dẫn cho người dùng mở trên trình duyệt (30 phút, cần mã cá nhân của họ). Tệp được giữ tối đa 12 giờ và mất khi máy chủ khởi động lại." };
}

// ctx: { principal, safe, confirm({ spec, message, preview, confirm_token }) -> null | ket qua tra thang, audit() , log(them) }
export function registerSigning(server, ctx) {
  const { principal, safe } = ctx;
  const need = (a, s) => principal?.need(a, s);
  const note = (o) => Object.assign(ctx.audit(), o);
  const ready = (code) => { const c = configured(code); if (!c.ok) throw new Error(`Chưa cấu hình ${PRODUCTS[code].name}: thiếu ${c.missing.join(", ")}.`); };
  const writable = () => { if (!allowWrite()) throw new Error("MCP đang ở chế độ chỉ đọc. Đặt MISA_ALLOW_WRITE=1 trong cấu hình rồi khởi động lại để ký hoặc gửi tài liệu."); };
  // Ngay truoc khi gui: quan tri co the vua thu quyen trong luc cho dong y; khong ghi duoc nhat ky thi khong gui.
  const gate = (a, s, more) => { need(a, s); S.box(); note(more); ctx.log({ su_kien: "gui_lenh_ghi" }); };
  const tool = (name, desc, schema, code, right, fn) => server.tool(name, desc, schema, (args) => safe(async () => {
    need(...right);
    if (code) { note({ san_pham: code }); ready(code); }
    return fn(args);
  }));
  const Token = z.string().max(200).optional().describe("Mã xác nhận nhận được ở bản xem trước; chỉ gửi sau khi người dùng đồng ý rõ ràng");
  const FLOW = " Lần đầu gọi không kèm confirm_token để nhận bản xem trước; trình bày cho người dùng, chờ họ đồng ý rồi gọi lại đúng nội dung kèm confirm_token.";
  const Id = z.string().regex(/^[0-9A-Za-z-]{8,64}$/, "Mã không hợp lệ");
  const personal = !principal;
  // Duong dan chi song khi nguoi xin con dung quyen da dung de xin no.
  const linker = (check) => (viec, extra) => makeLink(S.owner(), viec, () => { try { check(); return true; } catch { return false; } }, extra);

  // ---- Tep ----
  const fileScope = () => { if (!principal) return; try { need("ghi", "ky_so"); } catch { need("ghi", "tai_lieu_ky"); } };
  server.tool("ky_so_tep", personal
    ? "Đưa tệp PDF, XML, Word, Excel trên máy này vào để ký số hoặc gửi mời ký (viec: them, kèm duong_dan tuyệt đối), xem danh sách tệp đang giữ (ds), lưu lại tệp kết quả (lay), bỏ tệp (xoa)."
    : "Đưa tệp vào để ký số hoặc gửi mời ký. viec: them = nhận đường dẫn trang tải tệp lên cho người dùng mở; ds = danh sách tệp đang giữ (gọi sau khi người dùng tải xong); lay = nhận đường dẫn tải tệp về; xoa = bỏ tệp.", {
    viec: z.enum(["them", "ds", "lay", "xoa"]),
    ...(personal ? { duong_dan: z.string().max(1000).optional().describe("Đường dẫn tuyệt đối của tệp (chỉ khi viec = them)") } : {}),
    tep: z.string().max(60).optional().describe("Mã tệp (khi viec = lay, xoa)"),
  }, ({ viec, duong_dan, tep }) => safe(async () => {
    fileScope();
    if (viec === "them") {
      if (!personal) return { duong_dan: linker(fileScope)("tai-len"), huong_dan: "Đưa đường dẫn cho người dùng mở trên trình duyệt, nhập mã cá nhân và chọn tệp (hiệu lực 10 phút). Xong thì gọi ky_so_tep với viec = ds để lấy mã tệp." };
      if (!duong_dan) throw new Error("Thiếu duong_dan.");
      return S.fileView(readLocal(duong_dan));
    }
    if (viec === "ds") { S.prune(); return { tep: [...S.box().files.values()].map(S.fileView) }; }
    if (!tep) throw new Error("Thiếu mã tệp.");
    const f = S.getFile(tep);
    if (viec === "lay") return deliver(f, linker(fileScope));
    S.box().files.delete(f.id);
    return { da_bo: f.ten };
  }));

  // ---- eSign ----
  const K = ["ghi", "ky_so"];
  const account = () => ({ dang_nhap: true, tai_khoan: S.getSession("ESIGN")?.user?.tai_khoan, het_phien: new Date(S.getSession("ESIGN").exp).toISOString() });
  tool("esign_login", personal
    ? "eSign: đăng nhập bằng tài khoản trong cấu hình. Nếu MISA gửi OTP, gọi tiếp esign_verify_otp."
    : "eSign: tạo đường dẫn trang đăng nhập riêng của người dùng. Người dùng tự nhập tài khoản, mật khẩu, OTP trên trang đó; TUYỆT ĐỐI không hỏi hay nhận mật khẩu, OTP trong khung chat.", {}, "ESIGN", K, async () => {
    if (!personal) return { duong_dan: linker(() => need(...K))("esign"), dang_dang_nhap: S.getSession("ESIGN")?.user?.tai_khoan, huong_dan: "Đưa đường dẫn cho người dùng mở trên trình duyệt (10 phút, dùng một lần). Không nhận mật khẩu hay OTP trong chat." };
    const old = S.getSession("ESIGN"), r = await auth.esignLogin();
    if (S.getSession("ESIGN") && S.getSession("ESIGN") !== old) return account();
    if (auth.esignNeedsOtp(r)) return { can_otp: true, huong_dan: "MISA yêu cầu mã xác thực 2 lớp. Hỏi người dùng mã rồi gọi esign_verify_otp (otp_type 0 = mã qua tin nhắn hoặc email, 1 = mã trong ứng dụng)." };
    throw new Error(`Đăng nhập eSign không thành công.${auth.misaMsg(r)}`);
  });
  tool("esign_verify_otp", "eSign: xác thực 2 lớp bằng mã OTP (otp_type 0 = SMS/email, 1 = ứng dụng). Chỉ dùng khi chạy trên máy cá nhân.", {
    code: z.string().min(1).max(20), otp_type: z.union([z.literal(0), z.literal(1)]).optional(),
  }, "ESIGN", K, async (a) => {
    if (!personal) throw new Error("Ở chế độ máy chủ, mã OTP chỉ nhập trên trang đăng nhập (gọi esign_login để lấy đường dẫn). Không gửi OTP trong khung chat.");
    const old = S.getSession("ESIGN"), r = await auth.esignVerifyOtp(a);
    if (S.getSession("ESIGN") && S.getSession("ESIGN") !== old) return account();
    throw new Error(`Mã OTP chưa được chấp nhận.${auth.misaMsg(r)}`);
  });
  if (personal) tool("esign_gui_lai_otp", "eSign: yêu cầu MISA gửi lại mã OTP khi mã hết hạn hoặc không nhận được. Tối đa 3 lần trong 10 phút, tính chung với esign_login.", {}, "ESIGN", K, async () => {
    const r = await auth.esignResendOtp();
    if (!auth.esignOk(r)) throw new Error(`Không gửi lại được mã.${auth.misaMsg(r)}`);
    return { da_yeu_cau: true };
  });
  tool("esign_chung_thu", "eSign: danh sách chứng thư số của tài khoản eSign đang đăng nhập: chủ chứng thư, nhà cấp, hạn dùng, trạng thái.", {}, "ESIGN", K, () => E.certificates());

  const wait = z.number().int().min(0).max(50).optional().describe("Số giây chờ người dùng duyệt trên điện thoại (mặc định 40, tối đa 50)");
  const jobOut = (j) => {
    if (j.trang_thai === "xong") j.ket_qua = j.files.map((f) => deliver(f, linker(() => need(...K))));
    note({ giao_dich: j.id, trang_thai_ky: j.trang_thai });
    return E.jobView(j);
  };
  const onDone = (j) => { try { ctx.log({ su_kien: "ket_qua_ky", giao_dich: j.id, trang_thai_ky: j.trang_thai, ly_do: j.loi, tep_da_ky: j.files?.map((f) => ({ ten: f.ten, sha256: f.sha })) }); } catch (e) { process.stderr.write(`[misa-mcp] KHÔNG ghi được nhật ký ký số: ${e.message}\n`); } };
  tool("esign_ky_tep", "eSign: ký số một hoặc nhiều tệp (tối đa 10) bằng chứng thư của người dùng. Tệp đưa vào trước bằng ky_so_tep. Sau khi đồng ý, người dùng phải duyệt trong ứng dụng MISA eSign trên điện thoại trong 120 giây; chưa xong thì gọi esign_ket_qua, KHÔNG gọi lại công cụ này." + FLOW, {
    tep: z.array(z.string().max(60)).min(1).max(10).describe("Mã các tệp cần ký"),
    chung_thu: z.string().max(100).optional().describe("Mã chứng thư (esign_chung_thu). Bỏ trống nếu chỉ có một chứng thư dùng được"),
    vi_tri: z.object({ trang: z.number().int().min(1).max(5000).optional(), x: z.number().int().min(0).max(5000).optional(), y: z.number().int().min(0).max(5000).optional(), rong: z.number().int().min(10).max(2000).optional(), cao: z.number().int().min(10).max(2000).optional() }).strict().optional().describe("Vị trí hiển thị chữ ký (mặc định trang 1, x 50, y 100, rộng 200, cao 60)"),
    ly_do: z.string().max(200).optional(), noi_ky: z.string().max(100).optional(), lien_he: z.string().max(100).optional(),
    cho_giay: wait, confirm_token: Token,
  }, "ESIGN", K, async ({ confirm_token, cho_giay = 40, ...args }) => {
    writable();
    const prep = confirm_token ? E.findPrep(args) : await E.prepare(args);
    if (!prep) return { executed: false, error: "Bản xem trước không còn (đã dùng, quá 10 phút, đổi nội dung hoặc đăng nhập lại eSign). CHƯA ký gì. Gọi lại không kèm confirm_token để xem trước mới." };
    if (prep.can_chon_chung_thu) return prep;
    const stop = await ctx.confirm({ spec: E.signSpec(prep), lock: { viec: "esign_ky", chung_thu: prep.cert.chung_thu, tep: prep.docs.map((d) => d.sha).sort() }, message: E.signMessage(prep), preview: E.signPreview(prep), confirm_token });
    if (stop) { if (stop.declined) E.dropPrep(args); return stop; }
    const j = await E.sign(args, prep, (job) => gate(...K, { giao_dich: job.id, ky_so: { tai_khoan: prep.user.tai_khoan, chung_thu: prep.cert.chung_thu, chu_chung_thu: prep.cert.chu, tep: prep.docs.map((d) => ({ ten: d.ten, sha256: d.sha, ma_bam: d.hash.digest })) } }));
    if (j.trang_thai === "that_bai") onDone(j);
    return jobOut(await E.follow(j, cho_giay, { onDone }));
  });
  tool("esign_ket_qua", "eSign: hỏi kết quả một giao dịch ký và nhận tệp đã ký. Không gửi yêu cầu ký mới. Bỏ trống giao_dich để xem các giao dịch gần đây.", { giao_dich: z.string().max(60).optional(), cho_giay: wait }, "ESIGN", K, async ({ giao_dich, cho_giay = 40 }) => {
    if (!giao_dich) return { giao_dich: [...S.box().jobs.values()].map(E.jobView) };
    return jobOut(await E.follow(E.getJob(giao_dich), cho_giay, { onDone }));
  });

  // ---- WeSign ----
  const T = ["ghi", "tai_lieu_ky"];
  tool("wesign_login_url", personal
    ? "WeSign: tạo link đăng nhập. Người dùng mở link, đăng nhập, lấy giá trị sid trên thanh địa chỉ sau khi chuyển hướng, rồi gọi wesign_set_sid trong vòng 1 phút."
    : "WeSign: tạo đường dẫn trang đăng nhập riêng của người dùng. Người dùng đăng nhập trên trình duyệt; không nhận mật khẩu hay sid trong khung chat.", {
    redirect_uri: z.string().url().refine((u) => u.startsWith("https://"), "redirect_uri phải là URL https").optional(),
  }, null, T, async ({ redirect_uri = "https://www.misa.vn" }) => {
    if (!personal) { ready("WESIGN"); return { duong_dan: linker(() => need(...T))("wesign"), huong_dan: "Đưa đường dẫn cho người dùng mở trên trình duyệt (10 phút, dùng một lần)." }; }
    const allowed = new Set(["www.misa.vn", "misa.vn", "amisapp.misa.vn", ...String(env("WESIGN_REDIRECT_HOSTS", "")).split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)]);
    const u = new URL(redirect_uri);
    if (u.protocol !== "https:" || u.username || u.password || !allowed.has(u.hostname.toLowerCase())) {
      throw new Error(`redirect_uri không nằm trong danh sách host cho phép (${[...allowed].join(", ")}). Thêm host tin cậy qua biến WESIGN_REDIRECT_HOSTS (danh sách cách nhau bởi dấu phẩy).`);
    }
    return { url: auth.wesignLoginUrl(redirect_uri) };
  });
  tool("wesign_set_sid", "WeSign: đổi SID (sống 1 phút) lấy phiên làm việc. Chỉ dùng khi chạy trên máy cá nhân.", { sid: z.string().min(1).max(500) }, null, T, async ({ sid }) => {
    if (!personal) throw new Error("Ở chế độ máy chủ, đăng nhập WeSign trên trang riêng (gọi wesign_login_url để lấy đường dẫn). Không gửi sid trong khung chat.");
    ready("WESIGN");
    const old = S.getSession("WESIGN"), r = await auth.wesignExchangeSid(sid);
    if (!S.getSession("WESIGN") || S.getSession("WESIGN") === old) throw new Error(`Không đăng nhập được WeSign; sid chỉ có hiệu lực 1 phút.${auth.misaMsg(r)}`);
    return { dang_nhap: true, het_phien: new Date(S.getSession("WESIGN").exp).toISOString() };
  });

  const Pos = z.object({ trang: z.number().int().min(1).max(5000), x: z.number().int().min(0).max(5000), y: z.number().int().min(0).max(5000), rong: z.number().int().min(10).max(2000).optional(), cao: z.number().int().min(10).max(2000).optional() }).strict();
  const line = (n) => z.string().trim().min(1).max(n);
  tool("wesign_gui_ky", "WeSign: gửi một tệp PDF hoặc Word cho nhiều người ký qua email. Đây là GỬI RA NGOÀI công ty. Tệp đưa vào trước bằng ky_so_tep. Địa chỉ email phải do người dùng cung cấp, không tự suy đoán." + FLOW, {
    tep: z.string().max(60), ten_tai_lieu: line(200), email_nguoi_gui: line(120), tieu_de: line(200), noi_dung: z.string().trim().min(1).max(1500),
    nguoi_nhan: z.array(z.object({
      ten: line(100), email: line(120), dien_thoai: z.string().regex(/^\+?\d{8,15}$/).optional(), vai_tro: z.enum(Object.keys(W.ROLES)).optional().describe("Mặc định ky"), thu_tu: z.number().int().min(1).max(10).optional().describe("Lượt ký khi ký lần lượt"),
      chuc_vu: z.string().max(100).optional(), ma_so_thue: z.string().regex(/^[\d-]{10,14}$/).optional(), vi_tri: z.array(Pos).max(20).optional(), khoa: z.string().regex(/^#{3}\w{1,40}#{3}$/).optional().describe("Chuỗi đánh dấu chỗ ký có sẵn trong tệp, ví dụ ###Signature1###"), bat_buoc_ky_so: z.boolean().optional().describe("true = phải ký bằng chữ ký số"),
    }).strict()).min(1).max(10),
    ky_theo_thu_tu: z.boolean().optional(), han_ky: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, hết ngày giờ Việt Nam"), confirm_token: Token,
  }, "WESIGN", T, async ({ confirm_token, ...a }) => {
    writable();
    const plan = W.flowPlan(a);
    await auth.authHeaders("WESIGN", "/wesign/v1/Documents/signflow"); // chua dang nhap thi bao ngay, khong hoi nguoi dung
    const stop = await ctx.confirm({ spec: W.flowSpec(plan), message: W.flowMessage(plan), preview: W.flowPreview(plan), confirm_token });
    if (stop) return stop;
    need(...T);
    return W.sendFlow(plan, () => gate(...T, { wesign: { tep: plan.f.ten, sha256: plan.f.sha, ten_tai_lieu: a.ten_tai_lieu, nguoi_nhan: plan.people.map((p) => p.email) } }));
  });
  tool("wesign_tao_lo", "WeSign: tạo nhiều tài liệu từ một mẫu có sẵn và gửi mời ký hàng loạt. Đây là GỬI RA NGOÀI công ty. Lấy mã mẫu bằng API WESIGN:6, tên trường bằng WESIGN:7. Dữ liệu ở tệp Excel thì đọc ra rồi truyền vào `dong`, mỗi dòng một tài liệu." + FLOW, {
    mau: Id, ten_lo: line(200), dong: z.array(z.record(z.string(), z.string().max(500))).min(1).max(50).describe('Mỗi dòng: { "Họ và tên (khách hàng)": "...", "Email (khách hàng)": "...", "#diadiem#": "..." }'), confirm_token: Token,
  }, "WESIGN", T, async ({ confirm_token, ...a }) => {
    writable();
    const plan = await W.batchPlan(a);
    const stop = await ctx.confirm({ spec: W.batchSpec(plan), message: W.batchMessage(plan), preview: W.batchPreview(plan), confirm_token });
    if (stop) return stop;
    return W.sendBatch(plan, (ids) => gate(...T, { wesign: { mau: a.mau, ten_lo: a.ten_lo, ma_dong_bo: ids, noi_dung: a.dong.map((r) => Object.entries(r).filter(([k]) => /e-?mail/i.test(k)).map(([, v]) => v).join(", ")) } }));
  });
  tool("wesign_trang_thai", "WeSign: xem tài liệu đã ký tới đâu, ai đã ký, ai từ chối. Dùng tai_lieu (mã tài liệu) hoặc ma_dong_bo (mã trả về từ wesign_tao_lo).", {
    tai_lieu: z.array(Id).min(1).max(50).optional(), ma_dong_bo: z.array(Id).min(1).max(50).optional(),
  }, "WESIGN", T, async (a) => {
    if (!a.tai_lieu === !a.ma_dong_bo) throw new Error("Truyền một trong hai: tai_lieu hoặc ma_dong_bo.");
    return { tai_lieu: await W.status(a) };
  });
  tool("wesign_huy", "WeSign: hủy tài liệu đang chờ ký. Không hủy được tài liệu đã ký xong." + FLOW, { tai_lieu: z.array(Id).min(1).max(20), ly_do: line(300), confirm_token: Token }, "WESIGN", ["xoa", "tai_lieu_ky"], async ({ confirm_token, ...a }) => {
    writable();
    const plan = await W.cancelPlan(a);
    const stop = await ctx.confirm({
      spec: { viec: "wesign_huy", a }, confirm_token,
      message: ["HỦY các tài liệu WeSign sau? Người tham gia sẽ không ký được nữa.", `Lý do: ${a.ly_do}`, ...plan.docs.map((d) => `- ${d.ten} (${d.nguoi_tham_gia.map((p) => p.email).join(", ")})`)].join("\n"),
      preview: { hanh_dong: "HỦY tài liệu đang chờ ký", ly_do: a.ly_do, tai_lieu: plan.docs },
    });
    if (stop) return stop;
    return W.cancel(plan, () => gate("xoa", "tai_lieu_ky", { wesign: { huy: a.tai_lieu, ly_do: a.ly_do } }));
  });
  tool("wesign_tai_ban_ky", "WeSign: tải bản đã ký của một tài liệu đã hoàn thành (tai_lieu), hoặc một tệp theo mã tệp trong luồng ký (ma_tep).", { tai_lieu: Id.optional(), ma_tep: Id.optional() }, "WESIGN", T, async (a) => {
    if (!a.tai_lieu === !a.ma_tep) throw new Error("Truyền một trong hai: tai_lieu hoặc ma_tep.");
    return deliver(await W.download(a), linker(() => need(...T)));
  });
}
