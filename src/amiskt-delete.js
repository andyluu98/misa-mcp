// Lenh xoa de nghi lap chung tu (DELETE /amiskt/v1/delete): kiem noi dung truoc khi gui va noi ro ket qua.
// Tai lieu MISA: chi xoa duoc de nghi CHUA lap thanh chung tu; moi phan tu gom voucher_type va org_refid (ma da dat khi gui).
// Do that 31/12/2026: lenh chay bat dong bo, Success chi la MISA da nhan. De nghi chua lap bien mat khoi man hinh sau vai giay.
// De nghi DA LAP va ma khong con ton tai cung tra Success, khong bao loi: chung tu, so du va dong de nghi giu nguyen. Ly do that chi co o callback.
import { voucherSpec } from "./amiskt-validate.js";

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const isAmisktDelete = (code, method, path) => code === "AMISKT" && method === "DELETE" && /^\/amiskt\/v1\/delete\/*$/i.test(path);
const name = (t) => voucherSpec(t)?.title || `loại ${String(t).slice(0, 10)}`;

function problems(body) {
  const list = body?.voucher;
  if (!Array.isArray(list) || !list.length) return ['Thiếu mảng "voucher": mỗi phần tử gồm voucher_type và org_refid của đề nghị cần xóa.'];
  const seen = new Set(), out = [];
  list.forEach((v, i) => {
    const at = `Đề nghị #${i + 1}`;
    if (!isObj(v)) return out.push(`${at}: phải là đối tượng { voucher_type, org_refid }.`);
    if (!voucherSpec(v.voucher_type)) out.push(`${at}: voucher_type ${JSON.stringify(v.voucher_type ?? null)} không phải loại chứng từ của AMIS Kế toán.`);
    if (!GUID.test(String(v.org_refid ?? "").trim())) out.push(`${at}: org_refid phải là mã UUID đã dùng khi gửi chứng từ, không phải số chứng từ.`);
    const more = Object.keys(v).filter((k) => !["voucher_type", "org_refid"].includes(k));
    if (more.length) out.push(`${at}: trường ${more.slice(0, 3).join(", ")} không dùng cho lệnh xóa. MISA chỉ xóa theo voucher_type và org_refid.`);
    const key = String(v.org_refid).toLowerCase();
    if (seen.has(key)) out.push(`${at}: org_refid lặp lại trong cùng lệnh.`);
    seen.add(key);
  });
  return out;
}
// Co danh sach voucher ma phan tu sai thi chan (MISA co the bao thanh cong ma khong xoa gi). Tra ve { validation, notes }.
export function checkDelete(body) {
  const errors = problems(body);
  if (errors.length && Array.isArray(body?.voucher) && body.voucher.length) throw new Error(`Lệnh xóa KHÔNG được gửi:\n- ${errors.slice(0, 10).join("\n- ")}`);
  if (errors.length) return { validation: { ok: false, errors, warnings: [] }, notes: [] };
  const count = new Map();
  for (const v of body.voucher) count.set(name(v.voucher_type), (count.get(name(v.voucher_type)) || 0) + 1);
  return { validation: { ok: true }, notes: [`XÓA ${body.voucher.length} đề nghị lập chứng từ: ${[...count].map(([t, n]) => `${n} ${t}`).join(", ")}.`, "Không khôi phục được. Chỉ xóa đề nghị chưa lập thành chứng từ; chứng từ đã lập vẫn còn trong sổ."] };
}
const CODES = {
  VoucherNotFound: "Không tìm thấy đề nghị: đã bị xóa trước đó, hoặc sai org_refid, voucher_type. Không có gì thay đổi.",
  IsCreatedVoucher: "Kế toán đã lập đề nghị này thành chứng từ nên không xóa qua API được. Xử lý chứng từ trực tiếp trên AMIS Kế toán.",
};
export function deleteReceipt(body, status, data) {
  const code = data?.ErrorCode, ok = status === 200 && [true, "true"].includes(data?.Success), ids = (Array.isArray(body?.voucher) ? body.voucher : []).map((v) => v?.org_refid);
  if (!ok) return { da_xoa: false, note: Object.hasOwn(CODES, code ?? "") ? CODES[code] : "MISA không nhận lệnh xóa. Đề nghị có thể vẫn còn, kiểm tra trên AMIS Kế toán." };
  return {
    da_xoa: "misa_da_nhan_lenh", org_refid: ids,
    note: `MISA đã nhận lệnh xóa ${ids.length} đề nghị. Không có API đọc lại đề nghị nên hệ thống không tự xác nhận được: mở "Sinh chứng từ từ đề nghị lập CT kế toán" (nút ba chấm cạnh nút Thêm ở danh sách chứng từ), lấy dữ liệu đúng khoảng ngày để chắc đề nghị không còn. MISA cũng trả thành công khi đề nghị đã lập thành chứng từ hoặc mã không tồn tại, và khi đó không xóa gì: chứng từ đã lập vẫn còn trong sổ.`,
  };
}
