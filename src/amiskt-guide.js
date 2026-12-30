// Huong dan dung body cho 19 loai chung tu AMIS Ke toan, tra kem misa_describe_endpoint.
// Body mau cua MISA thieu truong, chep nguyen thi sai (org_refid trung, phieu chi ghi nguoc Co 131), nen thay bang mau toi thieu o day.
// Moi mau duoc kiem thu chay qua amiskt-validate.js va amiskt-rules.js khong con loi (test/amiskt-guide.test.js).
import { TYPES, REASONS, PURPOSES } from "./amiskt-rules.js";

const NGAY = "2026-12-31", HANG = { inventory_item_code: "<mã hàng>", unit_name: "<đơn vị tính>" }, KHO = { stock_code: "<mã kho>" };
const KH = { account_object_code: "<mã khách hàng>" }, NCC = { account_object_code: "<mã nhà cung cấp>" };
const THUE = { vat_rate: 10, vat_amount_oc: 10000, vat_amount: 10000 }, MUA = { ...THUE, vat_account: "1331", purchase_purpose_code: "1" };
// loai -> [dau phieu, dong chi tiet, dinh khoan, luu y]
const G = {
  4: [{ refno_finance: "PC00001", reason_type_id: 24, ...NCC }, { amount_oc: 500000, amount: 500000, debit_account: "331", credit_account: "1111" }, "Có 111x. Nợ: 331 trả nhà cung cấp, 141 tạm ứng, 1121 nộp vào ngân hàng, 642x chi phí.", ["Chi mua ngoài có hóa đơn: tách dòng thuế riêng Nợ 1331."]],
  5: [{ refno_finance: "PT00001", reason_type_id: 14, ...KH }, { amount_oc: 500000, amount: 500000, debit_account: "1111", credit_account: "131" }, "Nợ 111x. Có: 131 thu của khách, 141 hoàn ứng, 1121 rút tiền gửi, 711 thu nhập khác.", []],
  3: [{ refno_finance: "UNC00001", reftype: 1510, reason_type_id: 44, bank_account_number: "<số tài khoản của công ty>", ...NCC }, { amount_oc: 500000, amount: 500000, debit_account: "331", credit_account: "1121" }, "Có 112x. Nợ như phiếu chi.", ["bank_account_number là tài khoản của công ty (AMISKT:16); tài khoản người nhận ghi ở account_object_bank_account."]],
  1: [{ refno_finance: "NTTK00001", reason_type_id: 29, bank_account_number: "<số tài khoản của công ty>", ...KH }, { amount_oc: 500000, amount: 500000, debit_account: "1121", credit_account: "131" }, "Nợ 112x. Có như phiếu thu.", ["bank_account_number là tài khoản của công ty (AMISKT:16)."]],
  21: [{ refno: "DMH00001", discount_type: 0, status: 0, ...NCC }, { ...HANG, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, ...THUE }, null, ["Đơn mua hàng không làm thay đổi tồn kho, công nợ."]],
  17: [{ refno_finance: "MDV00001", reftype: 330, include_invoice: 1, ...NCC }, { ...HANG, inventory_item_code: "<mã dịch vụ>", inv_no: "<số hóa đơn>", inv_date: NGAY, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, debit_account: "6422", credit_account: "331", ...MUA }, "Nợ chi phí (642x, 154...), Có theo reftype: 330 thì 331, 331 thì 111x, 332 tới 334 thì 112x. Thuế: vat_account 1331.", ["Có hóa đơn: include_invoice 1, thêm inv_no, inv_series, inv_template_no, inv_date ở dòng.", "Hàng hóa về kho thì dùng Mua hàng nhập kho (loại 18).", "Phí mua hàng (vận chuyển, bốc xếp): is_freight_service = true, Nợ 15x, account_object_code là bên thu phí."]],
  18: [{ refno_finance: "NK00001", reftype: 302, include_invoice: 1, pu_invoice: { inv_no: "<số hóa đơn>", inv_series: "<ký hiệu hóa đơn>", inv_date: NGAY }, ...NCC }, { ...HANG, ...KHO, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, debit_account: "156", credit_account: "331", ...MUA }, "Nợ 15x (đúng tài khoản kho của mặt hàng), Có theo reftype: chưa thanh toán thì 331, tiền mặt thì 111x, chuyển khoản, ủy nhiệm chi, séc thì 112x. Thuế: vat_account 1331.", ["reftype 312 tới 316, 324 tới 328 là không qua kho: tồn kho không tăng.", "Hàng nhập khẩu (318 tới 322, 324 tới 328): ghi import_tax_rate, vat_rate, nếu có thì special_consume_tax_rate, phí trước hải quan (total_custom_before_amount ở đầu phiếu, hoặc import_charge_before_custom_amount_main_currency từng dòng; vào cả giá tính thuế lẫn giá trị nhập kho), freight_amount (phí hàng về kho, không chịu thuế); không qua kho thì ghi Nợ 632; bỏ vat_account để hệ thống điền Nợ 1331, Có 33312 và tính thuế. Thuế nhập khẩu, thuế GTGT không cộng vào nợ nhà cung cấp.", "Phí vận chuyển: total_freight_amount ở đầu phiếu (hệ thống chia theo giá trị) hoặc freight_amount từng dòng, chỉ tăng giá trị nhập kho; bút toán phí phải có chứng từ Mua dịch vụ (loại 17) riêng.", "Có hóa đơn: thêm pu_invoice { include_invoice: 1, inv_no, inv_series, inv_template_no, inv_date }."]],
  16: [{ refno_finance: "XTL00001", reftype: 3030, ...NCC }, { ...HANG, ...KHO, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, debit_account: "331", credit_account: "156", ...MUA }, "Nợ 331 (hoặc 111x khi reftype 3031, 3033), Có 15x.", ["3030, 3031 qua kho (tồn giảm); 3032, 3033 không qua kho.", "Chứng từ gốc: pu_voucher_refid, pu_voucher_ref_detail_id. Không có thì kế toán chọn khi lập."]],
  14: [{ refno_finance: "GGM00001", reftype: 3040, is_value_decrement_from_stock: true, ...NCC }, { ...HANG, ...KHO, quantity: 1, unit_price: 10000, amount_oc: 10000, amount: 10000, debit_account: "331", credit_account: "156", ...MUA, vat_amount_oc: 1000, vat_amount: 1000 }, "Nợ 331 (hoặc 111x khi reftype 3041, 3043), Có 15x.", ["Chỉ giảm giá trị, không đổi số lượng tồn."]],
  20: [{ refno: "DDH00001", discount_type: 0, status: 0, ...KH }, { ...HANG, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, ...THUE }, null, ["Đơn đặt hàng không làm thay đổi tồn kho, công nợ."]],
  13: [{ refno_finance: "BH00001", reftype: 3530, is_sale_with_outward: true, ...KH }, { ...HANG, ...KHO, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, debit_account: "131", credit_account: "5111", cost_account: "632", stock_account: "156", ...THUE, vat_account: "33311" }, "Nợ theo reftype: chưa thu tiền thì 131, tiền mặt thì 111x, chuyển khoản thì 112x. Có 511x. Thuế: vat_account 33311. Giá vốn: cost_account 632, stock_account 15x.", ["is_sale_with_outward = true mới giảm tồn kho; hệ thống tự thêm in_outward.", "Chỉ bán dịch vụ: reftype 3570, 3571, 3572, is_sale_with_outward = false, bỏ kho và giá vốn."]],
  11: [{ inv_date: NGAY, reftype: 3560, ...KH }, { ...HANG, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, ...THUE }, null, ["Chỉ là hóa đơn, không ghi doanh thu, công nợ, tồn kho. Ghi nhận bán hàng thì dùng loại 13.", "Không phát hành hóa đơn điện tử."]],
  12: [{ refno_finance: "BTL00001", reftype: 3540, inv_date: NGAY, inv_info_type: 2, is_return_with_inward: true, in_inward: { unit_price_method: 1 }, ...KH }, { ...HANG, ...KHO, quantity: 1, unit_price: 100000, amount_oc: 100000, amount: 100000, debit_account: "5111", credit_account: "131", cost_account: "632", stock_account: "156", cost_amount_finance: 60000, ...THUE, vat_account: "33311" }, "Nợ 511x (hoặc 5212 nếu công ty có), Có 131 (hoặc 111x khi trả tiền mặt).", ["is_return_with_inward = true mới tăng lại tồn kho; hệ thống tự thêm in_inward.", "cost_amount_finance là tiền vốn nhập lại, hỏi người dùng hoặc đặt unit_price_method = 0 để lấy theo giá xuất.", "Chứng từ gốc: sa_voucher_refid, sa_voucher_ref_detail_id. Không có thì kế toán chọn khi lập."]],
  10: [{ refno_finance: "BGG00001", reftype: 3550, inv_date: NGAY, ...KH }, { ...HANG, quantity: 1, unit_price: 10000, amount_oc: 10000, amount: 10000, debit_account: "5111", credit_account: "131", vat_rate: 10, vat_amount_oc: 1000, vat_amount: 1000, vat_account: "33311" }, "Nợ 511x (hoặc 5213 nếu công ty có), Có 131 (hoặc 111x khi reftype là tiền mặt).", ["Không đổi tồn kho."]],
  6: [{ refno_finance: "NVK00001", gl_voucher_type: 0, account_object_code: "<mã đối tượng>" }, { amount_oc: 500000, amount: 500000, debit_account: "6422", credit_account: "331" }, "Theo nghiệp vụ. Mỗi dòng một cặp Nợ, Có.", ["Bù trừ công nợ hai đối tượng (Nợ 331, Có 131): thêm credit_account_object_code cho bên Có."]],
  9: [{ refno_finance: "CK00001", reftype: 2032 }, { ...HANG, from_stock_code: "<mã kho xuất>", to_stock_code: "<mã kho nhập>", quantity: 1, debit_account: "156", credit_account: "156" }, "Nợ và Có cùng tài khoản kho 15x khi hai kho dùng chung tài khoản.", ["Giá vốn do AMIS tính khi tính giá xuất kho, không cần ghi đơn giá."]],
  19: [{ refno: "KK00001", journal_memo: "Kiểm kê", is_value_audit: false, ...KHO }, { inventory_item_code: "<mã hàng>", ...KHO, unit_price: 1000, quantity_on_book: 10, amount_on_book: 10000, quantity_audit: 9, amount_audit: 9000, good_quantity: 9, low_quantity: 0, lost_quantity: 0, execute_action: 2 }, null, ["quantity_on_book, amount_on_book lấy từ API tồn kho AMISKT:44 (quantity_balance, amount_balance), theo đơn vị chính.", "execute_action: 0 không xử lý, 1 nhập kho (thừa), 2 xuất kho (thiếu).", "Tồn kho chỉ đổi khi kế toán lập phiếu xử lý chênh lệch."]],
  8: [{ refno_finance: "XK00001", reftype: 2022, account_object_code: "<mã đối tượng>" }, { ...HANG, ...KHO, quantity: 1, debit_account: "632", credit_account: "156" }, "Có 15x. Nợ: 632 giá vốn, 154 sản xuất, 642x dùng nội bộ.", ["Giá vốn do AMIS tính khi tính giá xuất kho, không cần ghi đơn giá."]],
  7: [{ refno_finance: "PN00001", reftype: 2014, account_object_code: "<mã đối tượng>" }, { ...HANG, ...KHO, quantity: 1, unit_price_finance: 100000, amount_finance_oc: 100000, amount_finance: 100000, debit_account: "156", credit_account: "711" }, "Nợ 15x (đúng tài khoản kho của mặt hàng). Có theo nguồn: 154 thành phẩm, 632 hàng trả lại, 711 nhập khác.", ["Mua hàng của nhà cung cấp thì dùng Mua hàng nhập kho (loại 18) để có công nợ, thuế."]],
};
const NGHIA = { quantity: "số lượng theo unit_name", vat_rate: "0, 5, 8, 10; -1 không chịu thuế; -2 không kê khai; -3 khác (thêm other_vat_rate)" };
const CHUNG = [
  "org_refid: UUID mới cho mỗi chứng từ, giữ lại để xóa đề nghị khi cần. org_refno: số chứng từ do mình đặt.",
  "Số ghi dạng số JSON (500000), không ghi \"500.000\". Ngày ghi năm-tháng-ngày.",
  "Ngoại tệ: currency_id và exchange_rate ở đầu phiếu, tiền nguyên tệ ghi ở trường _oc, bỏ trống tiền quy đổi để hệ thống tính; tài khoản tiền là 1112, 1122.",
  "Tài khoản trong mẫu theo thông lệ, công ty có thể khác (Thông tư 133 không có 521, 641): tra AMISKT:18, chỉ dùng tài khoản chi tiết.",
  "Thiếu thông tin thì hỏi người dùng (đối tượng, tài khoản, kho, có thuế hay không), không tự đặt.",
];
const TU_DIEN = "branch_id, org_company_code, exchange_rate (VND), sort_order, ngày còn thiếu, thành tiền, tiền thuế, tổng tiền, tên hàng, tên kho, tính chất hàng, số lượng theo đơn vị chính (main_*), đối tượng của dòng theo đầu phiếu, purchase_purpose_id theo purchase_purpose_code";

export function voucherExample(type) {
  const g = G[type];
  if (!g) return null;
  const dates = TYPES.get(String(type)).header.has("posted_date") ? { refdate: NGAY, posted_date: NGAY } : TYPES.get(String(type)).header.has("refdate") ? { refdate: NGAY } : {};
  return { voucher: [{ voucher_type: Number(type), org_refid: "<UUID mới>", org_refno: g[0].refno_finance || g[0].refno || "HD00001", ...dates, journal_memo: "<diễn giải>", currency_id: "VND", ...g[0], detail: [g[1]] }] };
}
// Phan them vao ket qua mo ta cua API /save. Tra ve null neu khong phai loai da co huong dan.
export function voucherGuide(e) {
  if (e.product !== "AMISKT" || !/\/amiskt\/v1\/save$/.test(e.path)) return null;
  const type = /voucher_type = (\d+)/.exec(e.description)?.[1] ?? String(JSON.parse(e.body_example).voucher[0].voucher_type), T = TYPES.get(type), g = G[type];
  if (!T || !g) return null;
  const header = g[0], line = g[1];
  return {
    body_example: JSON.stringify(voucherExample(type), null, 1),
    huong_dan: {
      dinh_khoan: g[2] || undefined,
      ma_reftype: T.reftype.size > 1 ? Object.fromEntries(T.reftype) : undefined,
      ma_ly_do: REASONS[type] && `reason_type_id: ${Object.entries(REASONS[type]).map(([k, t]) => `${k} ${t}`).join("; ")}`,
      thue_suat: "vat_rate" in line ? NGHIA.vat_rate : undefined,
      nhom_hang_mua_vao: "purchase_purpose_code" in line ? `purchase_purpose_code: ${Object.entries(PURPOSES).map(([k, [, t]]) => `${k} ${t}`).join("; ")}` : undefined,
      chiet_khau: "discount_type" in header || T.detail.has("discount_rate") ? `discount_type ở đầu phiếu: 0 không; 1 theo mặt hàng, ghi discount_rate ở từng dòng; 2 theo % hóa đơn, ghi ${T.header.has("discount_by_invoice_rate") ? "discount_by_invoice_rate" : "discount_rate_voucher"} ở đầu phiếu; 3 theo số tiền trên tổng, ghi total_discount_amount_oc ở đầu phiếu. Kiểu 2 và 3 hệ thống tự chia xuống từng dòng, không ghi chiết khấu ở dòng. Có tỷ lệ hoặc tổng chiết khấu mà quên discount_type thì bị chặn.${["14", "16"].includes(type) ? " AMIS không có cột chiết khấu ở loại này nên hệ thống trừ thẳng vào đơn giá." : ""}` : undefined,
      he_thong_tu_dien: TU_DIEN,
      luu_y: [...g[3], ...CHUNG],
    },
  };
}
