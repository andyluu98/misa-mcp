// Tai lieu dien tu WeSign: tai tep len, tao luong ky, theo doi, huy, tai ban da ky, tao lo tu mau.
// Gui luong ky la GUI RA NGOAI cong ty (MISA gui email cho tung nguoi nhan): ban xem truoc phai liet ke du moi nguoi nhan.
import crypto from "node:crypto";
import { misaMsg } from "./auth.js";
import { api, payload, pick, failed } from "./esign-flow.js";
import { getFile, addFile, heavy } from "./sessions.js";

const wesign = (method, p, body, opts) => api("WESIGN", method, `/wesign/v1${p}`, body, opts);
const bad = (what, res) => new Error(what + misaMsg(res));
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
export const ROLES = { ky: 0, nhan_ban_sao: 1, dieu_phoi: 2, phe_duyet: 3 };
const ROLE_NAME = ["người ký", "người nhận bản sao", "người điều phối", "người phê duyệt"];
const ACTION = ["chưa tới lượt", "đang chờ ký", "đã ký", "đã từ chối", "đang chờ điều phối", "đã điều phối", "đang chờ phê duyệt", "đã phê duyệt", "đã ủy quyền", "đã bị hủy ủy quyền"];
const STATUS = { 0: "chưa hoàn thành", 1: "đã hoàn thành", 3: "bị từ chối", 5: "đã hủy" };
const checkEmail = (e, who) => { if (!EMAIL.test(e)) throw new Error(`Email của ${who} không hợp lệ: "${String(e).slice(0, 80)}".`); };
// Chi noi dung email duoc xuong dong: ten hay tieu de co xuong dong co the gia dong khac trong ban xem truoc.
const checkText = (v, what, lines) => { if (v !== undefined && (HIDDEN.test(v) || (!lines && /\n/.test(v)))) throw new Error(`${what} có ký tự ẩn hoặc ký tự điều khiển nên bị từ chối.`); };

// ---- Tao luong ky ----
export function flowPlan(a) {
  const f = getFile(a.tep);
  if (!["pdf", "word"].includes(f.loai)) throw new Error("WeSign chỉ nhận tệp PDF hoặc Word (.docx).");
  checkEmail(a.email_nguoi_gui, "người gửi");
  for (const [k, v] of [["Tên tài liệu", a.ten_tai_lieu], ["Tiêu đề email", a.tieu_de], ["Nội dung email", a.noi_dung]]) checkText(v, k, k === "Nội dung email");
  const seen = new Set(), keys = new Set();
  const people = a.nguoi_nhan.map((p, i) => {
    const who = `người nhận thứ ${i + 1}`;
    checkEmail(p.email, who);
    for (const v of [p.ten, p.chuc_vu]) checkText(v, `Thông tin của ${who}`);
    if (seen.has(p.email.toLowerCase())) throw new Error(`Email ${p.email} xuất hiện hai lần trong danh sách người nhận.`);
    seen.add(p.email.toLowerCase());
    const role = ROLES[p.vai_tro ?? "ky"];
    if (role === 0 && !p.vi_tri?.length && !p.khoa) throw new Error(`Chưa có vị trí ký cho ${p.ten}: ghi vi_tri (trang, x, y) hoặc khoa (chuỗi đánh dấu có sẵn trong tệp, ví dụ ###Signature1###).`);
    if (role !== 0 && (p.vi_tri?.length || p.khoa)) throw new Error(`${p.ten} là ${ROLE_NAME[role]} nên không có vị trí ký.`);
    if (p.khoa) { if (keys.has(p.khoa)) throw new Error(`Khóa ${p.khoa} dùng cho hai người.`); keys.add(p.khoa); }
    // Tai lieu: vi tri ky noi voi nguoi ky qua cap (priority, level) nen priority phai khac nhau; level la luot ky.
    return { ...p, id: crypto.randomUUID(), role, priority: i + 1, level: a.ky_theo_thu_tu ? p.thu_tu ?? i + 1 : 1 };
  });
  if (!people.some((p) => p.role === 0)) throw new Error("Phải có ít nhất một người ký.");
  if (a.han_ky && !(Date.parse(`${a.han_ky}T23:59:00+07:00`) > Date.now())) throw new Error("Hạn ký phải là ngày hợp lệ và chưa qua.");
  return { f, a, people };
}
export const flowSpec = ({ f, a }) => ({ viec: "wesign_gui", sha: f.sha, a });
export const flowPreview = ({ f, a, people }) => ({
  hanh_dong: "GỬI RA NGOÀI: MISA gửi email mời ký kèm đường dẫn tới mọi người dưới đây.",
  tep: f.ten, sha256: f.sha, kich_thuoc: f.buf.length, ten_tai_lieu: a.ten_tai_lieu, email_nguoi_gui: a.email_nguoi_gui, tieu_de_email: a.tieu_de, noi_dung_email: a.noi_dung,
  thu_tu: a.ky_theo_thu_tu ? "ký lần lượt" : "ký đồng thời", han_ky: a.han_ky || "không đặt hạn",
  nguoi_nhan: people.map((p) => ({ luot: a.ky_theo_thu_tu ? p.level : undefined, ten: p.ten, email: p.email, dien_thoai: p.dien_thoai, vai_tro: ROLE_NAME[p.role], chuc_vu: p.chuc_vu, ma_so_thue: p.ma_so_thue, vi_tri_ky: p.vi_tri || p.khoa, bat_buoc_ky_so: p.role === 0 ? !!p.bat_buoc_ky_so : undefined })),
});
export const flowMessage = (plan) => {
  const v = flowPreview(plan);
  return ["GỬI TÀI LIỆU RA NGOÀI để mời ký qua WeSign?", `Tệp: ${v.tep} (${v.kich_thuoc} byte)`, `SHA-256: ${v.sha256}`, `Tên tài liệu: ${v.ten_tai_lieu}`, `Người gửi: ${v.email_nguoi_gui}`, `Hạn ký: ${v.han_ky}; ${v.thu_tu}`,
    `Người nhận (${v.nguoi_nhan.length}):`, ...v.nguoi_nhan.map((p, i) => `  ${i + 1}. ${p.luot ? `[lượt ${p.luot}] ` : ""}${p.ten} <${p.email}>${p.dien_thoai ? `, ${p.dien_thoai}` : ""}, ${[p.vai_tro, p.chuc_vu, p.ma_so_thue && `mã số thuế ${p.ma_so_thue}`, p.bat_buoc_ky_so && "bắt buộc ký số", p.vi_tri_ky && `ký tại ${Array.isArray(p.vi_tri_ky) ? p.vi_tri_ky.map((x) => `trang ${x.trang} (${x.x}, ${x.y})`).join(", ") : p.vi_tri_ky}`].filter(Boolean).join(", ")}`), `Tiêu đề email: ${v.tieu_de_email}`, `Nội dung email: ${v.noi_dung_email}`].join("\n");
};
const area = (v, p, req) => ({ positionX: v.x, positionY: v.y, width: v.rong ?? 200, height: v.cao ?? 100, page: v.trang, priority: p.priority, level: p.level, isRequiredDigitalSignature: !!req });

export async function sendFlow({ f, a, people }, beforeSend) {
  // Buoc 1: tai tep len kho WeSign (chua gui cho ai).
  const form = new FormData();
  form.append("Data", JSON.stringify([{ listSign: people.filter((p) => p.khoa).map((p) => ({ KEY: p.khoa, WIDTH: 200, HEIGHT: 100, PARTICIPANTID: p.id })) }]));
  form.append("Files", new Blob([f.buf], { type: f.loai === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), f.ten);
  const up = await heavy(() => wesign("POST", "/File/upload", form, { retry: false }));
  const u0 = payload(up), u = Array.isArray(u0) ? u0[0] : u0;
  const objectId = pick(u, "objectId");
  if (failed(up) || pick(u, "isSuccess") === false || typeof objectId !== "string" || !objectId) throw bad("Không tải được tệp lên WeSign. Chưa gửi cho ai.", up);
  const found = (Array.isArray(pick(u, "positionSignatures")) ? pick(u, "positionSignatures") : []).map((x) => ({ trang: pick(x, "page"), x: pick(x, "positionX"), y: pick(x, "positionY"), rong: pick(x, "width") || 200, cao: pick(x, "height") || 100, id: pick(x, "participantId"), key: pick(x, "key") }));
  const keyed = people.filter((p) => p.khoa);
  const where = (p) => {
    if (p.vi_tri) return p.vi_tri;
    const l = found.filter((x) => (x.id ? String(x.id).toLowerCase() === p.id : x.key ? x.key === p.khoa : keyed.length === 1));
    if (l.length) return l;
    // Khong doan vi tri nao cua ai: dat nham o ky la gui sai tai lieu.
    throw new Error(`${found.length ? `MISA tìm thấy ${found.length} vị trí nhưng không cho biết vị trí nào của ${p.ten}` : `Không tìm thấy khóa ${p.khoa} trong tệp`}. Chưa gửi cho ai. Gọi lại với vi_tri ghi rõ cho từng người${found.length ? `; các vị trí tìm thấy: ${JSON.stringify(found.map(({ id, key, ...x }) => x))}` : ""}.`);
  };
  const listPositionSignature = people.filter((p) => p.role === 0).flatMap((p) => where(p).map((v) => area(v, p, p.bat_buoc_ky_so)));
  const [y, m, d] = (a.han_ky || "").split("-");
  const body = [{
    document: { name: a.ten_tai_lieu, isOrderSign: !!a.ky_theo_thu_tu, isSendViaEmailAvailable: false, appCode: "ITG", appName: "MISA MCP", appSubSystem: "", optionReSignTime: null },
    listFile: [{ objectId, fileName: pick(u, "fileName") || f.ten, listPositionSignature }],
    listDocumentParticipant: people.map((p) => ({ participantName: p.ten, participantEmail: p.email, participantMobile: p.dien_thoai || undefined, participantId: p.id, role: p.role, priority: p.priority, password: null, jobPosition: p.chuc_vu || "", level: p.level, infoIdentifyEkyc: null, taxCode: p.ma_so_thue || "", isAllowRecipientCopyForward: false })),
    infoEnvelope: { title: a.tieu_de, content: a.noi_dung, expiredDate: a.han_ky ? `${a.han_ky}T23:59:00+07:00` : null, listMessage: [] },
    typeSaveSign: 1, device: { deviceName: null, deviceOS: null, location: null, ipAddress: null },
    isCheckHour: !!a.han_ky, signingDuration: a.han_ky ? `${d}/${m}/${y}, 23:59` : undefined, folderID: 0, emailConfig: { senderAddress: a.email_nguoi_gui }, includeSignLink: true, disableNotification: false,
  }];
  beforeSend();
  const res = await wesign("POST", "/Documents/signflow", body, { retry: false, reauth: false });
  const r0 = payload(res), r = Array.isArray(r0) ? r0[0] : r0;
  const id = pick(r, "documentId");
  if (!failed(res) && pick(r, "isSuccess") !== false && id) return { da_gui: true, tai_lieu: id, ten: a.ten_tai_lieu, nguoi_nhan: people.map((p) => p.email), ghi_chu: "MISA gửi email mời ký cho từng người. Theo dõi bằng wesign_trang_thai. Đường dẫn ký riêng của từng người không hiện ở đây vì ai có đường dẫn đều mở được trang ký." };
  if (unclear(res)) return unknown("luồng ký");
  throw bad("WeSign không tạo được luồng ký. Chưa gửi cho ai.", res);
}
// Khong biet MISA da nhan hay chua: mat mang, het gio cho, loi 5xx, hoac tra loi khong co ma tai lieu.
const unclear = (res) => (res.status === 0 && !res.data?._rate_limited) || res.status >= 500 || (res.status === 200 && !failed(res));
const unknown = (what) => ({ outcome: "UNKNOWN", canh_bao: `KHÔNG gửi lại. Không rõ MISA đã nhận ${what} hay chưa; mở WeSign trên trình duyệt để kiểm tra, gửi lại có thể khiến người nhận nhận hai lần.` });

// ---- Theo doi ----
const person = (p) => ({ ten: pick(p, "participantName"), email: pick(p, "participantEmail"), vai_tro: ROLE_NAME[pick(p, "role")] ?? pick(p, "role"), trang_thai: ACTION[pick(p, "action")] ?? pick(p, "action"), luot: pick(p, "level"), ly_do_tu_choi: pick(p, "reasonReject") });
const docView = (x) => { const d = pick(x, "document") || {}, s = pick(d, "status"); return { tai_lieu: pick(d, "id", "documentId"), ten: pick(d, "name"), ma_trang_thai: s, trang_thai: STATUS[s] ?? `mã ${s ?? "không rõ"}`, nguoi_tham_gia: (pick(x, "listDocumentParticipant") || []).map(person) }; };
export async function status({ tai_lieu, ma_dong_bo }) {
  const res = await wesign("POST", tai_lieu ? "/Documents/detail" : "/Documents/sync-status", tai_lieu || ma_dong_bo, { retry: true });
  if (failed(res)) throw bad("Không lấy được trạng thái tài liệu.", res);
  const l = payload(res);
  const docs = (Array.isArray(l) ? l : l ? [l] : []).map(docView);
  if (tai_lieu?.length === 1 && docs.length === 1) docs[0].tai_lieu ??= tai_lieu[0];
  return docs;
}

// ---- Huy ----
export async function cancelPlan({ tai_lieu, ly_do }) {
  checkText(ly_do, "Lý do hủy");
  const docs = await status({ tai_lieu });
  for (const id of tai_lieu) {
    const d = docs.find((x) => String(x.tai_lieu).toLowerCase() === id.toLowerCase());
    if (!d) throw new Error(`Không tìm thấy tài liệu ${id} trong tài khoản WeSign đang đăng nhập.`);
    if (d.ma_trang_thai !== 0) throw new Error(`Tài liệu "${d.ten}" ${d.trang_thai} nên không hủy được.`);
  }
  return { docs, tai_lieu, ly_do };
}
export async function cancel(p, beforeSend) {
  beforeSend();
  const res = await wesign("POST", "/Documents/cancel", { reason: p.ly_do, docIds: p.tai_lieu, device: { deviceName: "MISA MCP", deviceOS: "", location: "", ipAddress: "" }, emailTemplateId: null }, { retry: false, reauth: false });
  if (res.status === 0 || res.status >= 500) return { ...unknown("lệnh hủy"), canh_bao: "Không rõ MISA đã hủy hay chưa. Xem lại bằng wesign_trang_thai trước khi làm tiếp." };
  if (failed(res) || pick(res.data, "ErrorCode")) throw bad(`WeSign không hủy được${pick(res.data, "ErrorCode") === "CancelDocument:001" ? " vì tài liệu đã hoàn thành ký" : ""}.`, res);
  return { da_huy: p.docs.map((d) => ({ tai_lieu: d.tai_lieu, ten: d.ten })) };
}

// ---- Tai ban da ky ----
const EXT = [["PK\u0003\u0004", ".zip"], ["%PDF", ".pdf"]];
export const download = (a) => heavy(() => downloadNow(a));
async function downloadNow({ tai_lieu, ma_tep }) {
  let ten = "tai-lieu";
  if (tai_lieu) {
    const [d] = await status({ tai_lieu: [tai_lieu] });
    if (!d) throw new Error("Không tìm thấy tài liệu này trong tài khoản WeSign đang đăng nhập.");
    if (d.ma_trang_thai !== 1) throw new Error(`Tài liệu ${d.trang_thai}; chỉ tải được bản đã ký khi mọi người ký xong.`);
    ten = `${d.ten || ten}_da-ky`;
  }
  const res = await wesign("POST", tai_lieu ? "/api/File/downloadFileInfosByDocumentID" : "/api/File/downloadFileInfos", [tai_lieu || ma_tep], { retry: true, binary: true });
  if (failed(res)) throw bad("Không tải được tệp từ WeSign.", res);
  const p = payload(res), raw = res.data?._file ?? (typeof p === "string" ? p : pick(p, "fileContents"));
  const buf = Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.from(raw) : Buffer.from(String(raw ?? ""), "base64");
  const ext = EXT.find(([h]) => buf.subarray(0, 4).toString("latin1") === h)?.[1];
  if (!ext) throw new Error("WeSign trả về dữ liệu không phải tệp ZIP hoặc PDF.");
  return addFile({ ten: ten + ext, buf, nguon: "ket_qua", loai: ext.slice(1) });
}

// ---- Tao lo tu mau ----
const kindOfField = (name) => (name === "AsyncID" ? 0 : /^#.*#$/.test(name) ? 2 : 1); // theo body mau cua MISA: #truong# la truong tron, con lai la thong tin nguoi ky
export async function batchPlan(a) {
  const res = await wesign("GET", `/Documents/template/${encodeURIComponent(a.mau)}`);
  if (failed(res)) throw bad("Không đọc được tài liệu mẫu.", res);
  const people = [], walk = (v, n = 0) => { if (!v || typeof v !== "object" || n > 8) return; if (!Array.isArray(v) && (pick(v, "participantEmail") || pick(v, "participantName"))) people.push(person(v)); for (const x of Object.values(v)) walk(x, n + 1); };
  walk(payload(res));
  checkText(a.ten_lo, "Tên lô");
  const rows = a.dong.map((r, i) => {
    const es = Object.entries(r);
    if (es.some(([k]) => k.trim().toLowerCase() === "asyncid")) throw new Error("AsyncID do hệ thống tự đặt, không điền tay.");
    for (const [k, v] of es) {
      checkText(k, `Tên trường ở dòng ${i + 1}`); checkText(v, `Giá trị "${k}" ở dòng ${i + 1}`);
      if (kindOfField(k) === 1 && /e-?mail/i.test(k)) checkEmail(v, `dòng ${i + 1}, trường "${k}"`);
    }
    if (!es.some(([k]) => kindOfField(k) === 1 && /e-?mail/i.test(k))) throw new Error(`Dòng ${i + 1} chưa có email người ký (tên trường lấy từ chi tiết mẫu, ví dụ "Email (khách hàng)").`);
    return r;
  });
  return { a, rows, people };
}
export const batchSpec = ({ a, people }) => ({ viec: "wesign_lo", a, people }); // nguoi co san trong mau doi sau khi xem truoc thi phai xem lai
export const batchPreview = ({ a, rows, people }) => ({ hanh_dong: `GỬI RA NGOÀI: tạo ${rows.length} tài liệu từ mẫu và MISA tự gửi email mời ký cho người nhận.`, mau: a.mau, ten_lo: a.ten_lo, nguoi_co_san_trong_mau: people, dong: rows });
export const batchMessage = ({ a, rows, people }) => [`GỬI RA NGOÀI ${rows.length} tài liệu tạo từ mẫu qua WeSign?`, `Tên lô: ${a.ten_lo}`, `Mẫu: ${a.mau}`, `Người có sẵn trong mẫu: ${people.map((p) => `${p.ten || ""} <${p.email || "điền theo dòng"}>`).join("; ") || "không có"}`, ...rows.map((r, i) => `${i + 1}. ${Object.entries(r).map(([k, v]) => `${k}=${v}`).join("; ")}`)].join("\n");
export async function sendBatch({ a, rows }, beforeSend) {
  const ids = rows.map(() => crypto.randomUUID());
  beforeSend(ids);
  const res = await wesign("POST", "/Documents/merge-batch", {
    documentID: a.mau, batchName: a.ten_lo,
    mergeDatas: rows.map((r, i) => [...Object.entries(r).map(([k, value]) => ({ mappingField: k, typeMappingField: kindOfField(k), value })), { mappingField: "AsyncID", typeMappingField: 0, value: ids[i] }]),
  }, { retry: false, reauth: false });
  if (!failed(res) && pick(res.data, "success") !== undefined) return { da_gui: true, so_tai_lieu: rows.length, ma_dong_bo: ids, ghi_chu: "MISA tạo tài liệu và gửi email ở phía sau. Xem kết quả bằng wesign_trang_thai với ma_dong_bo." };
  if (unclear(res)) return { ...unknown("lô tài liệu"), ma_dong_bo: ids, kiem_tra: "Gọi wesign_trang_thai với ma_dong_bo để biết MISA đã tạo hay chưa." };
  throw bad("WeSign không tạo được lô.", res);
}
