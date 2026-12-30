// Muc `validation` trong ban xem truoc cua lenh ghi AMIS CRM va MISA ASP. undefined = san pham hoac duong dan khong co bo kiem tra.
import { validateCrmWrite } from "./crm-validate.js";
import { validateAspSave, validateAspDelete } from "./asp-validate.js";

const NOTE = "Kiểm theo tài liệu MISA, chưa đối chiếu với dữ liệu thật; chỉ cảnh báo, không chặn. Sửa các mục errors trước khi gửi.";
export function checkCrmAsp(code, method, path, body) {
  try {
    const r = code === "AMISCRM" ? validateCrmWrite(method, path, body)
      : code !== "ASP" ? undefined
        : /^\/asp\/v1\/save\/*$/i.test(path) ? validateAspSave(body)
          : method === "DELETE" && /^\/asp\/v1\/delete\/*$/i.test(path) ? validateAspDelete(body) : undefined;
    return r && (r.errors.length || r.warnings.length || r.ghi_chu ? { ...r, note: NOTE } : { ok: true });
  } catch (e) {
    return { error: `Không kiểm tra được: ${e.message}` };
  }
}
