// Ky so tu xa eSign: chung thu -> bam -> (nguoi dung dong y) -> gui ky -> cho duyet tren dien thoai -> gan chu ky -> tra tep.
// Nguyen tac: MOT lan dong y = MOT lan gui yeu cau ky. Loi mang, qua han, tu choi deu dung lai, khong bao gio tu gui ky lan hai.
import crypto from "node:crypto";
import path from "node:path";
import { PRODUCTS } from "./config.js";
import { request, unwrap } from "./http.js";
import { authHeaders, misaMsg } from "./auth.js";
import { box, getSession, getFile, addFile, assertRoom, checkFile, heavy, sha256 } from "./sessions.js";

const PREP_MS = 10 * 60e3; // bang han cua ma xac nhan
const SIGN_MS = 120e3; // tai lieu: mot phien ky co hieu luc 120 giay
const JOB_MS = 60 * 60e3, DONE_MS = 12 * 3600e3;
let pollMs = 3000;
export const setPollMs = (n) => { pollMs = n; }; // cho kiem thu
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = /^[0-9a-f-]{8,64}$/i;

// Ten truong trong tai lieu viet khi hoa khi thuong (XmlDocs, xmlDocs): doc khong phan biet.
export const pick = (o, ...names) => {
  if (!o || typeof o !== "object") return undefined;
  for (const n of names) for (const [k, v] of Object.entries(o)) if (k.toLowerCase() === n.toLowerCase() && v !== undefined && v !== null) return v;
};
// Du lieu nghiep vu nam o goc hoac trong data/Data (co khi la chuoi JSON).
export function payload(res) {
  const d = res?.data;
  if (!d || typeof d !== "object" || Array.isArray(d)) return d;
  const inner = pick(d, "data");
  return inner === undefined ? d : unwrap(inner);
}
export const failed = (res) => {
  const d = res?.data;
  return !(res?.status >= 200 && res.status < 300) || d?._error || d?._raw !== undefined || [false, "false"].includes(pick(d, "success")) || d?.status?.error === true || String(d?.status?.type || "").toLowerCase() === "fail";
};
export async function api(code, method, p, body, opts = {}) {
  const headers = await authHeaders(code, p);
  return request(method, `${PRODUCTS[code].base}${p}`, { headers, body, timeoutMs: 120000, ...opts });
}
const esign = (method, p, body, opts) => api("ESIGN", method, `/esign/v1${p}`, body, opts);
const bad = (what, res) => new Error(what + misaMsg(res));

// ---- Chung thu ----
const oneLine = (s, n = 120) => String(s ?? "").replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ").trim().slice(0, n);
export function describeCert(raw) {
  const cert = pick(raw, "certificate"), out = { chung_thu: pick(raw, "keyAlias", "certAlias"), userId: pick(raw, "userId"), trang_thai: String(pick(raw, "keyStatus", "certStatus") ?? ""), raw: cert };
  const chain = pick(raw, "certificateChain", "certiticateChain"); // tai lieu MISA ghi "certiticateChain"
  out.chain = (Array.isArray(chain) ? chain : chain ? [chain] : []).map(String);
  try {
    const text = String(cert);
    const x = new crypto.X509Certificate(text.includes("BEGIN") ? text : Buffer.from(text, "base64"));
    const f = (s) => Object.fromEntries(String(s).split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    const s = f(x.subject);
    Object.assign(out, { chu: oneLine(s.CN), to_chuc: oneLine(s.O) || undefined, ma_dinh_danh: oneLine(s.UID) || undefined, nha_cap: oneLine(f(x.issuer).CN), so_seri: x.serialNumber, tu: new Date(x.validFrom).toISOString(), den: new Date(x.validTo).toISOString() });
  } catch { out.loi = "Không đọc được nội dung chứng thư."; }
  const now = Date.now();
  out.dung_duoc = !out.loi && !!out.chung_thu && out.trang_thai.toUpperCase() === "ACTIVE" && Date.parse(out.tu) <= now && Date.parse(out.den) > now;
  return out;
}
const viewCert = ({ raw, chain, userId, ...v }) => v;
export async function listCerts() {
  const res = await esign("GET", "/certificates/by-userId");
  if (failed(res)) throw bad("Không lấy được danh sách chứng thư số.", res);
  const d = payload(res), list = Array.isArray(d) ? d : pick(d, "certificates", "items", "list") ?? (pick(d, "keyAlias") ? [d] : []);
  return list.map(describeCert);
}
export const certificates = async () => ({ tai_khoan_esign: getSession("ESIGN")?.user?.tai_khoan, chung_thu: (await listCerts()).map(viewCert) });

// ---- Bam va xem truoc ----
const DOCS = { pdf: "pdfDocs", xml: "XmlDocs", word: "wordDocs", excel: "excelDocs" };
const SHA256_INFO = Buffer.from("3031300d060960864801650304020105000420", "hex");
// Doi chieu ma bam MISA tra ve: digest phai la SHA-256 cua sh, va sh phai chua documentHash. null = khong du du lieu de doi chieu.
export function digestMatches(doc) {
  const g = Buffer.from(String(doc.digest || ""), "base64"), sh = Buffer.from(String(doc.sh || ""), "base64");
  if (!sh.length || g.length !== 51 || !g.subarray(0, 19).equals(SHA256_INFO)) return null;
  const h = Buffer.from(String(doc.documentHash || ""), "base64");
  return crypto.createHash("sha256").update(sh).digest().equals(g.subarray(19)) && (!h.length || sh.includes(h));
}
const argKey = (a) => sha256(JSON.stringify([a.tep, a.chung_thu, a.vi_tri, a.ly_do, a.noi_ky, a.lien_he]));

export const prepare = (args) => heavy(() => prepareNow(args));
async function prepareNow(args) {
  const b = box();
  const files = [...new Set(args.tep)].map(getFile);
  assertRoom(files.reduce((n, f) => n + Math.ceil(f.buf.length / 3) * 4, 0)); // MISA tra lai tung tep dang base64: khong du cho thi dung truoc khi gui
  // Cung mot tep dang cho duyet hoac chua ro ket qua: khong mo giao dich thu hai.
  for (const j of b.jobs.values()) {
    if (Date.now() > j.at + SIGN_MS + 60e3 || !["cho_duyet", "khong_ro"].includes(j.trang_thai)) continue;
    const dup = j.docs.find((d) => files.some((f) => f.sha === d.sha));
    if (dup) throw new Error(`Tệp "${dup.ten}" đang có một yêu cầu ký ${j.trang_thai === "khong_ro" ? "chưa rõ kết quả" : "chờ duyệt"} (giao dịch ${j.id}). Xem bằng esign_ket_qua; yêu cầu hết hiệu lực sau 120 giây, khi đó mới ký lại được.`);
  }
  const certs = await listCerts(), usable = certs.filter((c) => c.dung_duoc);
  let cert;
  if (args.chung_thu) {
    cert = certs.find((c) => c.chung_thu === args.chung_thu);
    if (!cert) throw new Error("Không có chứng thư này trong tài khoản eSign đang đăng nhập.");
    if (!cert.dung_duoc) throw new Error(`Chứng thư này không dùng được (trạng thái ${cert.trang_thai || "không rõ"}, hiệu lực đến ${cert.den || "không rõ"}).`);
  } else if (usable.length === 1) cert = usable[0];
  else return { can_chon_chung_thu: true, ghi_chu: usable.length ? "Tài khoản có nhiều chứng thư. Hỏi người dùng muốn ký bằng chứng thư nào rồi gọi lại kèm chung_thu." : "Tài khoản không có chứng thư nào đang hiệu lực.", chung_thu: certs.map(viewCert) };

  const user = getSession("ESIGN")?.user || {};
  const v = args.vi_tri || {};
  const pos = { trang: v.trang ?? 1, x: v.x ?? 50, y: v.y ?? 100, rong: v.rong ?? 200, cao: v.cao ?? 60 };
  const mo_ta = { ky_boi: cert.chu, ly_do: oneLine(args.ly_do, 200) || "Ký tài liệu", noi_ky: oneLine(args.noi_ky) || "Việt Nam", lien_he: oneLine(args.lien_he) || user.tai_khoan || cert.chu };
  const docs = files.map((f) => ({ id: crypto.randomUUID(), tep: f.id, ten: f.ten, sha: f.sha, loai: f.loai, thu_muc: f.thu_muc, buf: f.buf }));
  const body = { certificate: cert.raw, certificateChain: cert.chain };
  for (const d of docs) (body[DOCS[d.loai]] ||= []).push({
    documentId: d.id,
    // Bang HashFile: rieng XML gui thang noi dung tep, cac loai khac la base64.
    FileToSign: d.loai === "xml" ? d.buf.toString("utf8") : d.buf.toString("base64"),
    signatureInfo: {
      textColor: 0, renderingMode: 0, positionX: pos.x, positionY: pos.y, width: pos.rong, height: pos.cao, fontSize: 8, signatureImage: "", logoImage: "", fontData: "", hashAlgorithm: "SHA256",
      signatureDescription: { signedBy: mo_ta.ky_boi, showSignedDate: true, location: mo_ta.noi_ky, reason: mo_ta.ly_do, contact: mo_ta.lien_he },
      page: pos.trang, signatureName: `sign_${d.id.slice(0, 8)}`,
    },
  });
  const res = await esign("POST", "/documents/hash", body);
  if (failed(res)) throw bad("MISA không băm được tệp. Chưa có gì được ký.", res);
  const out = payload(res);
  for (const d of docs) {
    const list = pick(out, DOCS[d.loai]);
    const h = (Array.isArray(list) ? list : []).find((x) => String(pick(x, "documentId")).toLowerCase() === d.id);
    const digest = pick(h, "digest");
    if (typeof digest !== "string" || !digest) throw new Error(`MISA không trả mã băm cho tệp "${d.ten}". Chưa có gì được ký.`);
    d.hash = { documentId: d.id, documentBytes: pick(h, "documentBytes"), documentHash: pick(h, "documentHash"), sh: pick(h, "sh"), signatureName: pick(h, "signatureName") ?? `sign_${d.id.slice(0, 8)}`, digest };
    if (d.loai !== "pdf") d.hash.signatureId = pick(h, "signatureId");
    if (["word", "excel"].includes(d.loai)) d.hash.mainDom = pick(h, "mainDom") ?? d.id;
    d.khop = digestMatches(d.hash);
    if (d.khop === false) throw new Error(`Mã băm MISA trả về cho tệp "${d.ten}" không khớp dữ liệu ký. Đã dừng, chưa có gì được ký.`);
    delete d.buf;
  }
  const prep = { code: "ESIGN", exp: Date.now() + PREP_MS, phien: getSession("ESIGN"), user, cert, docs, pos, mo_ta };
  b.preps.delete(argKey(args));
  while (b.preps.size >= 3) b.preps.delete(b.preps.keys().next().value);
  if (box() !== b) throw new Error("Phiên ký số đã thay đổi trong lúc xử lý. Làm lại từ đầu.");
  assertRoom(docs.reduce((n, d) => n + String(d.hash.documentBytes ?? "").length, 0));
  b.preps.set(argKey(args), prep);
  return prep;
}
export const findPrep = (args) => { const p = box().preps.get(argKey(args)); return p && p.exp > Date.now() ? p : null; };
export const dropPrep = (args) => box().preps.delete(argKey(args));
export const signSpec = (p) => ({ viec: "esign_ky", tai_khoan: p.user.tai_khoan, chung_thu: p.cert.chung_thu, tep: p.docs.map((d) => [d.ten, d.sha, d.hash.digest]), vi_tri: p.pos, mo_ta: p.mo_ta });
export function signPreview(p) {
  return {
    hanh_dong: "KÝ SỐ bằng chứng thư dưới đây. Chữ ký số có giá trị pháp lý, không thu hồi được sau khi ký.",
    tai_khoan_esign: p.user.tai_khoan, chu_chung_thu: p.cert.chu, to_chuc: p.cert.to_chuc, ma_dinh_danh: p.cert.ma_dinh_danh, nha_cap: p.cert.nha_cap, so_seri: p.cert.so_seri, chung_thu: p.cert.chung_thu, chung_thu_het_han: p.cert.den,
    tep: p.docs.map((d) => ({ ten: d.ten, sha256_tep_goc: d.sha, ma_bam_se_ky: d.hash.digest, doi_chieu_ma_bam: d.khop ? "khớp" : "MISA không trả đủ dữ liệu để đối chiếu" })),
    vi_tri_chu_ky: p.docs.some((d) => d.loai !== "xml") ? p.pos : undefined, ...p.mo_ta,
  };
}
export const signMessage = (p) => ["KÝ SỐ các tệp sau? Chữ ký số có giá trị pháp lý, không thu hồi được.", `Chủ chứng thư: ${p.cert.chu}${p.cert.to_chuc ? ` (${p.cert.to_chuc})` : ""}`, `Chứng thư: ${p.cert.so_seri}, nhà cấp ${p.cert.nha_cap}, hết hạn ${p.cert.den.slice(0, 10)}`, `Tài khoản eSign: ${oneLine(p.user.tai_khoan) || "không rõ"}`, `Lý do: ${p.mo_ta.ly_do}`, `Nơi ký: ${p.mo_ta.noi_ky}; liên hệ: ${oneLine(p.mo_ta.lien_he)}`,
  ...(p.docs.some((d) => d.loai !== "xml") ? [`Vị trí chữ ký: trang ${p.pos.trang}, x ${p.pos.x}, y ${p.pos.y}, rộng ${p.pos.rong}, cao ${p.pos.cao}`] : []),
  ...p.docs.map((d, i) => `Tệp ${i + 1}: ${d.ten}\n  SHA-256 tệp gốc: ${d.sha}\n  Mã băm sẽ ký: ${d.hash.digest}${d.khop ? "" : " (MISA không trả đủ dữ liệu để đối chiếu)"}`), "Sau khi đồng ý, mở ứng dụng MISA eSign trên điện thoại để duyệt trong 120 giây."].join("\n");

// ---- Gui ky ----
// `beforeSend()` ghi nhat ky va kiem lai quyen ngay truoc khi gui; nem loi thi khong gui.
export async function sign(args, prep, beforeSend) {
  const b = box(), key = argKey(args);
  if (b.preps.get(key) !== prep) throw new Error("Bản xem trước đã được dùng hoặc đã thay đổi. Gọi lại không kèm confirm_token để xem trước mới.");
  b.preps.delete(key); // dung mot lan, truoc moi buoc bat dong bo
  const s = getSession("ESIGN");
  if (!s || (s.user?.tai_khoan ?? null) !== (prep.user.tai_khoan ?? null)) throw new Error("Phiên eSign đã hết hoặc đã đổi tài khoản sau khi xem trước. Chưa có gì được ký.");
  const userId = prep.cert.userId || prep.user.id;
  if (!userId) throw new Error("MISA không cho biết mã người dùng eSign nên không gửi ký được.");
  await authHeaders("ESIGN", "/esign/v1/signing/hash"); // lam moi token truoc neu can: loi o day la chua gui gi
  const names = prep.docs.map((d) => `${d.ten} [${d.sha.slice(0, 8)}]`).join(", ");
  const job = { id: `ky_${crypto.randomBytes(9).toString("base64url")}`, trang_thai: "khong_ro", at: Date.now(), exp: Date.now() + JOB_MS, cert: prep.cert, docs: prep.docs, tai_khoan: prep.user.tai_khoan };
  beforeSend(job);
  b.jobs.set(job.id, job);
  const res = await esign("POST", "/signing/hash", {
    DataToBeDisplayed: `Ký ${prep.docs.length} tệp: ${names}`.slice(0, 250), UserId: userId, CertAlias: prep.cert.chung_thu,
    Documents: prep.docs.map((d) => ({ DocumentId: d.id, FileToSign: d.hash.digest, DocumentName: d.ten.slice(0, 100) })),
  }, { retry: false, reauth: false }); // khong bao gio tu gui lai
  const tx = pick(payload(res), "transactionId");
  if (typeof tx === "string" && uuid.test(tx)) { job.tx = tx; job.trang_thai = "cho_duyet"; return job; }
  if (res.status >= 400 && res.status < 500 || (res.status === 200 && failed(res)) || res.data?._rate_limited) {
    job.trang_thai = "that_bai"; job.loi = `MISA không nhận yêu cầu ký.${misaMsg(res)}`;
  } else job.loi = `Không rõ MISA đã nhận yêu cầu ký hay chưa.${misaMsg(res)}`;
  return job;
}

// ---- Theo doi, gan chu ky ----
export function jobView(j) {
  const base = { giao_dich: j.id, trang_thai: j.trang_thai, tep: j.docs.map((d) => d.ten), chu_chung_thu: j.cert.chu };
  switch (j.trang_thai) {
    case "xong": return { ...base, tep_da_ky: j.ket_qua, ghi_chu: "Đã ký xong." };
    case "cho_duyet": return { ...base, con_lai_giay: Math.max(0, Math.round((j.at + SIGN_MS - Date.now()) / 1000)), huong_dan: "Nhắc người dùng mở ứng dụng MISA eSign trên điện thoại, đối chiếu tên tệp rồi duyệt. Sau đó gọi esign_ket_qua với giao_dich này. KHÔNG gọi lại esign_ky_tep.", canh_bao: j.canh_bao };
    case "qua_han": return { ...base, ghi_chu: "Quá 120 giây mà yêu cầu chưa được duyệt trên điện thoại nên đã hết hiệu lực. Tệp chưa được ký. Chỉ ký lại khi người dùng yêu cầu." };
    case "that_bai": return { ...base, loi: j.loi, ghi_chu: "Tệp chưa được ký. Không tự ký lại; báo người dùng lý do và chờ họ quyết định." };
    case "da_ky_chua_gan": return { ...base, loi: j.loi, ghi_chu: "Người dùng ĐÃ duyệt ký nhưng chưa gắn được chữ ký vào tệp. Gọi esign_ket_qua lần nữa để gắn lại (không phải ký lại)." };
    default: return { ...base, outcome: "UNKNOWN", loi: j.loi, ghi_chu: "KHÔNG gửi ký lại. Nếu điện thoại hiện yêu cầu ký thì người dùng bấm từ chối; yêu cầu tự hết hiệu lực sau 120 giây." };
  }
}
export function getJob(id) {
  const j = box().jobs.get(id);
  if (!j) throw new Error("Không có giao dịch ký này trong phiên của anh/chị.");
  return j;
}
export async function follow(j, waitSec, { onDone } = {}) {
  const until = Date.now() + Math.min(waitSec, 50) * 1000;
  let errors = 0;
  // qua_han van hoi MISA lai: nguoi dung co the da duyet o giay cuoi.
  while (["cho_duyet", "qua_han"].includes(j.trang_thai)) {
    let res;
    // Yeu cau ky da gui roi: het phien hay loi giua chung van phai tra ve ma giao dich de hoi lai, khong duoc nem loi lam mat dau vet.
    try { res = await esign("GET", `/signing/status/${encodeURIComponent(j.tx)}`, undefined, { retry: false, timeoutMs: 10000 }); } catch (e) { j.canh_bao = e.message; break; }
    const d = payload(res);
    const st = String((typeof d === "object" && pick(d, "status")) || "").toUpperCase();
    if (!["cho_duyet", "qua_han"].includes(j.trang_thai)) break; // lenh hoi song song vua cap nhat
    if (st === "SUCCESS") {
      const sigs = pick(d, "signatures");
      j.trang_thai = "da_ky_chua_gan"; j.exp = Date.now() + DONE_MS; delete j.canh_bao;
      for (const doc of j.docs) doc.sig = pick((Array.isArray(sigs) ? sigs : []).find((x) => String(pick(x, "documentId")).toLowerCase() === doc.id), "signature");
      if (j.docs.some((x) => typeof x.sig !== "string" || !x.sig)) { j.trang_thai = "that_bai"; j.loi = "MISA báo đã ký nhưng không trả chữ ký cho đủ các tệp. Kiểm tra trong ứng dụng MISA eSign."; }
      break;
    }
    if (st === "FAILED") {
      j.trang_thai = "that_bai";
      j.loi = `Người dùng từ chối hoặc MISA báo ký không thành công: ${oneLine([pick(d, "errorCode"), pick(d, "errorDescription")].filter(Boolean).join(" "), 300) || "không có mô tả"}.`;
      break;
    }
    if (st === "PENDING") { errors = 0; delete j.canh_bao; } else { j.canh_bao = `Lần hỏi gần nhất không có kết quả rõ ràng.${misaMsg(res)}`; if (++errors >= 3) break; } // hoi loi lien tuc co the bi MISA khoa khoa ket noi
    if (st === "PENDING" && Date.now() > j.at + SIGN_MS + 10e3) { j.trang_thai = "qua_han"; break; }
    if (Date.now() + pollMs >= until) break;
    await sleep(pollMs);
  }
  if (j.trang_thai === "da_ky_chua_gan") await (j.dang_gan ||= heavy(() => attach(j)).catch((e) => { j.loi = e.message; }).finally(() => { delete j.dang_gan; }));
  if (j.trang_thai === "that_bai") for (const d of j.docs) { delete d.hash; delete d.sig; }
  if (["xong", "that_bai", "qua_han"].includes(j.trang_thai) && j.bao !== j.trang_thai) { j.bao = j.trang_thai; onDone?.(j); }
  return j;
}
async function attach(j) {
  const body = { certificate: j.cert.raw, CertificateChain: j.cert.chain };
  for (const d of j.docs) (body[DOCS[d.loai]] ||= []).push({ signature: d.sig, ...d.hash });
  let res;
  try { res = await esign("POST", "/documents/attachment", body, { retry: true }); } catch (e) { j.loi = e.message; return; } // chi ghep chu ky da co vao tep, goi lai khong ky them
  if (failed(res)) { j.loi = `MISA chưa gắn được chữ ký.${misaMsg(res)}`; return; }
  const out = payload(res), done = [];
  for (const d of j.docs) {
    const list = pick(out, DOCS[d.loai]);
    const doc = pick((Array.isArray(list) ? list : []).find((x) => String(pick(x, "documentId")).toLowerCase() === d.id), "document");
    // XML co the duoc tra thang noi dung nhu luc gui.
    const buf = typeof doc !== "string" ? null : d.loai === "xml" && /^\s*\uFEFF?</.test(doc) ? Buffer.from(doc, "utf8") : Buffer.from(doc, "base64");
    try { if (!buf || sha256(buf) === d.sha) throw new Error("tệp trả về trống hoặc giống hệt tệp gốc"); checkFile(d.ten, buf); } catch (e) { j.loi = `Tệp MISA trả về cho "${d.ten}" không dùng được: ${e.message}.`; return; }
    done.push([d, buf]);
  }
  try {
    const ext = (n) => path.extname(n);
    j.files = done.map(([d, buf]) => addFile({ ten: `${path.basename(d.ten, ext(d.ten))}_da-ky${ext(d.ten)}`, buf, nguon: "ket_qua", loai: d.loai, thu_muc: d.thu_muc }));
  } catch (e) { j.loi = e.message; return; }
  j.trang_thai = "xong"; delete j.loi;
  for (const d of j.docs) { delete d.hash; delete d.sig; }
}
