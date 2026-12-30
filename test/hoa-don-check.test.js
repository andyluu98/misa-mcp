// Kiem noi dung hoa don truoc khi gui (src/meinvoice-check.js, meinvoice-guard.js), ngoai tuyen.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NO_ENV_FILE } from "./helpers.js";
process.env.MISA_ENV_FILE = NO_ENV_FILE;
process.env.MISA_HOA_DON_CHO_MS = "1";
const C = await import("../src/meinvoice-check.js");
const G = await import("../src/meinvoice-guard.js");
const L = await import("../src/invoice-lists.js");

const REF = "11111111-1111-4111-8111-111111111111", REF2 = "22222222-2222-4222-8222-222222222222";
const YY = C.today().slice(2, 4), KH = `1C${YY}TYY`;
const pub = (o = {}, dong = {}) => ({
  RefID: REF, InvSeries: KH, InvDate: C.today(), PaymentMethodName: "TM/CK", BuyerFullName: "KHACH THU",
  TotalSaleAmountOC: 20000, TotalAmountWithoutVATOC: 20000, TotalVATAmountOC: 1600, TotalAmountOC: 21600,
  OriginalInvoiceDetail: [{ ItemType: 1, ItemName: "Hang", UnitName: "Cai", Quantity: 2, UnitPrice: 10000, AmountOC: 20000, VATRateName: "8%", VATAmountOC: 1600, ...dong }], ...o,
});
const nhap = (o = {}, dong = {}) => ({
  RefID: REF, InvSeries: KH, InvDate: C.today(), PaymentMethod: "TM/CK", AccountObjectName: "KHACH THU", TotalSaleAmountOC: 20000, TotalVATAmountOC: 1600, TotalAmountOC: 21600,
  InvoiceDetails: [{ InventoryItemType: 0, Description: "Hang", UnitName: "Cai", Quantity: 2, UnitPrice: 10000, AmountOC: 20000, VATRate: 8, VATAmountOC: 1600, ...dong }], ...o,
});
const loi = (x, P = C.PHAT_HANH) => C.checkInvoice(x, P).loi;
const has = (l, re) => assert.ok(l.some((s) => re.test(s)), `${re} khong co trong ${JSON.stringify(l)}`);

test("hoa don dung: khong loi, dien tien quy doi va bang thue suat, khong sua dau vao", () => {
  const x = pub(), truoc = JSON.stringify(x), c = C.checkInvoice(x, C.PHAT_HANH);
  assert.deepEqual(c.loi, []);
  assert.equal(JSON.stringify(x), truoc);
  assert.equal(c.inv.TotalAmount, 21600);
  assert.deepEqual(c.inv.TaxRateInfo, [{ VATRateName: "8%", AmountWithoutVATOC: 20000, VATAmountOC: 1600 }]);
  const n = C.checkInvoice(nhap(), C.NHAP);
  assert.deepEqual(n.loi, []);
  assert.equal(n.inv.InvoiceDetails[0].Amount, 20000);
});

test("thieu truong bat buoc: noi dung ten truong", () => {
  for (const [k, re] of [["RefID", /thiếu RefID/], ["InvSeries", /thiếu InvSeries/], ["InvDate", /InvDate/], ["PaymentMethodName", /PaymentMethodName/], ["TotalAmountOC", /thiếu TotalAmountOC/], ["OriginalInvoiceDetail", /thiếu OriginalInvoiceDetail/]]) has(loi(pub({ [k]: undefined })), re);
  for (const k of ["ItemName", "Quantity", "UnitPrice", "AmountOC", "VATRateName", "VATAmountOC"]) has(loi(pub({}, { [k]: undefined })), new RegExp(`dòng 1.*${k}`));
  has(loi(nhap({ RefID: "DON-1" }), C.NHAP), /GUID/);
  assert.deepEqual(loi(pub({ RefID: "DON-1" })), [], "phat hanh: MISA nhan ma don hang bat ky");
});

test("sai kieu: tien dang chu, ngay khong co that, co khong phai true/false", () => {
  has(loi(pub({ TotalAmountOC: "21600" })), /phải là số/);
  has(loi(pub({}, { Quantity: "2" })), /phải là số/);
  has(loi(pub({ InvDate: `${C.today().slice(0, 4)}-02-30` })), /InvDate/);
  has(loi(pub({ InvDate: "31/12/2026" })), /yyyy-MM-dd/);
  has(loi(pub({ IsSendEmail: "true" })), /IsSendEmail/);
  has(loi(pub({ InvSeries: "ABC" })), /ký hiệu/);
});

test("tien khong khop bi chan o tung cho", () => {
  has(loi(pub({}, { AmountOC: 30000 })), /số lượng nhân đơn giá/);
  has(loi(pub({}, { VATAmountOC: 2000 })), /nhân 8%/);
  has(loi(pub({ TotalSaleAmountOC: 1 })), /TotalSaleAmountOC/);
  has(loi(pub({ TotalVATAmountOC: 1 })), /TotalVATAmountOC/);
  has(loi(pub({ TotalAmountWithoutVATOC: 1 })), /TotalAmountWithoutVATOC/);
  has(loi(pub({ TotalAmountOC: 21601 })), /TotalAmountOC/);
  has(loi(pub({ TotalAmount: 5 })), /tỷ giá/);
  has(loi(pub({ TaxRateInfo: [{ VATRateName: "10%", AmountWithoutVATOC: 20000, VATAmountOC: 1600 }] })), /TaxRateInfo thiếu thuế suất 8%/);
  has(loi(nhap({ TotalAmountOC: 99999 }), C.NHAP), /TotalAmountOC/);
  has(loi(nhap({}, { VATRate: 7 }), C.NHAP), /VATRate = 7/);
  has(loi(pub({}, { VATRateName: "8" })), /VATRateName/);
  has(loi(pub({}, { DiscountRate: 10 })), /DiscountRate = 10/);
});

test("lam tron hop le khong bi chan: don gia le, thue lam tron, nhieu dong", () => {
  // 3 cai gia 33.333,33: thanh tien 100.000
  const d = { ItemType: 1, ItemName: "A", UnitName: "Cai", Quantity: 3, UnitPrice: 33333.33, AmountOC: 100000, VATRateName: "8%", VATAmountOC: 8000 };
  assert.deepEqual(loi(pub({ OriginalInvoiceDetail: [d], OptionUserDefined: { UnitPriceOCDecimalDigits: "2" }, TotalSaleAmountOC: 100000, TotalAmountWithoutVATOC: 100000, TotalVATAmountOC: 8000, TotalAmountOC: 108000 })), []);
  has(loi(pub({ OriginalInvoiceDetail: [d], TotalSaleAmountOC: 100000, TotalAmountWithoutVATOC: 100000, TotalVATAmountOC: 8000, TotalAmountOC: 108000 })), /UnitPriceOCDecimalDigits: "2"/);
  // thue 8% cua 12.345 = 987,6 lam tron 988
  assert.deepEqual(loi(pub({ TotalSaleAmountOC: 12345, TotalAmountWithoutVATOC: 12345, TotalVATAmountOC: 988, TotalAmountOC: 13333 }, { Quantity: 1, UnitPrice: 12345, AmountOC: 12345, VATAmountOC: 988 })), []);
});

test("chiet khau theo dong, dong ghi chu, khuyen mai, dong chiet khau thuong mai", () => {
  const h = { ItemType: 1, ItemName: "A", UnitName: "Cai", Quantity: 1, UnitPrice: 100000, AmountOC: 100000, DiscountRate: 10, DiscountAmountOC: 10000, VATRateName: "10%", VATAmountOC: 9000 };
  const c = C.checkInvoice(pub({ OriginalInvoiceDetail: [h, { ItemType: 4, ItemName: "ghi chu" }, { ...h, ItemType: 2, ItemName: "tang" }, { ItemType: 3, ItemName: "CKTM", AmountOC: 20000, VATRateName: "10%", VATAmountOC: 2000 }],
    TotalSaleAmountOC: 80000, TotalDiscountAmountOC: 30000, TotalAmountWithoutVATOC: 70000, TotalVATAmountOC: 7000, TotalAmountOC: 77000 }), C.PHAT_HANH);
  assert.deepEqual(c.loi, []);
  assert.deepEqual(c.inv.TaxRateInfo, [{ VATRateName: "10%", AmountWithoutVATOC: 70000, VATAmountOC: 7000 }]);
  assert.equal(c.inv.OriginalInvoiceDetail[3].SortOrder, undefined, "dong chiet khau khong co so thu tu");
});

test("nghiep vu dac thu: sai lech tien chi canh bao", () => {
  const c = C.checkInvoice(nhap({ ServiceAmountOC: 1000, TotalAmountOC: 22680, TotalVATAmountOC: 1680 }, { ServiceFeeRate: 5, ServiceAmountOC: 1000, VATAmountOC: 1680 }), C.NHAP);
  assert.deepEqual(c.loi, []);
  has(c.canhBao, /đặc thù/);
});

test("ngoai te can ty gia; VND thi ty gia phai la 1", () => {
  has(loi(pub({ CurrencyCode: "USD" })), /cần ExchangeRate/);
  has(loi(pub({ ExchangeRate: 25000 })), /phải là 1/);
  const c = C.checkInvoice(pub({ CurrencyCode: "USD", ExchangeRate: 25000 }), C.PHAT_HANH);
  assert.deepEqual(c.loi, []); assert.equal(c.inv.TotalAmount, 540000000);
});

test("nguoi mua, email, hoa don dieu chinh", () => {
  has(loi(pub({ BuyerTaxCode: "0100000000" })), /BuyerLegalName/);
  has(loi(pub({ BuyerIDNumber: "123" })), /12 chữ số/);
  has(loi(pub({ BuyerEmail: "a@b.vn;c@d.vn" })), /một địa chỉ/);
  has(loi(pub({ ReceiverEmail: "khong-phai-email" })), /không hợp lệ/);
  has(loi(nhap({ ReceiverEmail: "a@b.vn;c@d.vn" }), C.NHAP), /từ chối cấp mã/);
  has(loi(pub({ ReferenceType: 1 })), /OrgInvoiceType.*AdjustReplaceReasonCode/);
  has(loi(pub({ ReferenceType: 2, OrgInvoiceType: 1, OrgInvTemplateNo: "1", OrgInvSeries: "C26TYY", OrgInvNo: "1", OrgInvDate: "2026-01-01", AdjustReplaceReasonCode: 15 })), /1 đến 14/);
  has(loi(nhap({ EInvoiceStatus: 3 }), C.NHAP), /OrgInvNo/);
});

test("khoa viet khac hoa thuong duoc dua ve mot cach viet; trung ten thi tu choi", () => {
  assert.deepEqual(C.canonKeys({ signtype: 2, INVOICEDATA: [{ refid: "a" }] }), { SignType: 2, InvoiceData: [{ RefID: "a" }] });
  assert.throws(() => C.canonKeys({ InvoiceData: [], invoicedata: [] }), /trùng tên/);
});

// ---- prepareInvoice voi MISA gia ----
const T = (s, id = "MAU-1", o = {}) => ({ IPTemplateID: id, InvSeries: s, Inactive: false, ...o });
const fake = (o = {}) => { const seen = []; const read = async (id, a) => { seen.push([id, a]); const v = { "MEINVOICE:5": [T(KH)], "MEINVOICE:23": [T(KH)], "MEINVOICE:24": [], "MEINVOICE:4": [{ CertificateSN: "x", ExpirationTime: "2099-01-01" }], "MEINVOICE:12": [], "MEINVOICE:18": [], "MEINVOICE:28": [], ...o }[id]; if (v instanceof Error) throw v; return typeof v === "function" ? v(a) : { http_status: 200, response: { Success: true, Data: v } }; }; read.seen = seen; return read; };
beforeEach(() => { G.resetHeld(); G.resetLists(); });
const phat = (list, o = {}, r) => G.prepareInvoice("phat_hanh", { body: { SignType: 2, InvoiceData: list, ...o } }, r || fake());

test("phat hanh: hop le thi co ban tom tat noi ro khong hoan lai", async () => {
  const g = await phat([pub()]);
  assert.deepEqual(g.loi, []);
  assert.match(g.tomTat[0], /KHÔNG HOÀN LẠI/);
  assert.match(g.tomTat[1], /KHACH THU.*TỔNG 21\.600 VND/);
  assert.match((await phat([pub({ IsSendEmail: true, ReceiverEmail: "a@b.vn" })])).tomTat[1], /GỬI EMAIL tới a@b\.vn/);
});

test("phat hanh: lo qua 30, trung RefID trong lo, ky hieu la, mau ngung dung", async () => {
  has((await phat(Array.from({ length: 31 }, () => pub()))).loi, /tối đa 30/);
  has((await phat([])).loi, /thiếu InvoiceData/);
  has((await phat([pub(), pub()])).loi, /bị lặp trong cùng lô/);
  has((await phat([pub({ InvSeries: `1C${YY}TQQ` })])).loi, new RegExp(`không có trong danh sách mẫu.*${KH}`));
  G.resetLists();
  has((await phat([pub()], {}, fake({ "MEINVOICE:5": [T(KH, "x", { Inactive: true })] }))).loi, /ngừng sử dụng/);
  G.resetLists();
  has((await phat([pub()], {}, fake({ "MEINVOICE:5": new Error("mat mang") }))).loi, /không đọc được danh sách mẫu/);
});

test("phat hanh: SignType, chung thu so, RefID da phat hanh", async () => {
  has((await phat([pub()], { SignType: 1 })).loi, /USB token/);
  has((await phat([pub()], { SignType: 3 })).loi, /SignType phải là 2/);
  has((await phat([pub()], { SignType: 5 })).loi, /máy tính tiền/);
  has((await phat([pub()], {}, fake({ "MEINVOICE:4": [] }))).loi, /chưa kết nối chữ ký số từ xa.*NHÁP/);
  G.resetLists();
  has((await phat([pub()], {}, fake({ "MEINVOICE:4": [{ ExpirationTime: "2020-01-01" }] }))).loi, /hết hạn/);
  G.resetLists();
  const r = fake({ "MEINVOICE:12": [null, { RefID: REF.toUpperCase(), InvNo: "00000007", TransactionID: "TRA1", PublishStatus: 1 }] });
  has((await phat([pub()], {}, r)).loi, /đã được phát hành trước đó: hóa đơn số 00000007/);
  assert.deepEqual(r.seen.find(([id]) => id === "MEINVOICE:12")[1].query, { inputType: 2, invoiceWithCode: true, invoiceCalcu: false });
});

test("RefID dang gui hoac vua gui ma khong ro ket qua: khong cho gui lai", async () => {
  assert.equal(G.claimRefs("phat_hanh", [{ RefID: REF }]), null);
  assert.match(G.claimRefs("phat_hanh", [{ RefID: REF.toUpperCase() }]), /đang được gửi/);
  G.releaseRefs([{ RefID: REF }], true);
  has((await phat([pub()])).loi, /chưa rõ kết quả/);
  G.releaseRefs([{ RefID: REF }]);
  assert.deepEqual((await phat([pub()])).loi, []);
});

test("hoa don nhap: dien ma mau, co ma; sai mau, sai co, tron co ma va khong ma, trung RefID", async () => {
  const run = (l, r, q = {}) => G.prepareInvoice("tao_nhap", { body: l, query: q }, r || fake());
  const g = await run([nhap()]);
  assert.deepEqual(g.loi, []);
  assert.equal(g.body[0].InvoiceTemplateID, "MAU-1"); assert.equal(g.query.invoiceWithCode, true); assert.ok(g.body[0].CreatedDate);
  has((await run([nhap({ InvoiceTemplateID: "KHAC" })])).loi, /không phải mẫu của ký hiệu/);
  has((await run([nhap()], null, { invoicewithcode: false })).loi, /không khớp ký hiệu/);
  G.resetLists();
  has((await run([nhap(), nhap({ RefID: REF2, InvSeries: `1K${YY}TYY` })], fake({ "MEINVOICE:23": [T(KH), T(`1K${YY}TYY`)] }))).loi, /tách thành hai lô/);
  has((await run([nhap()], fake({ "MEINVOICE:28": [{ RefID: REF, PublishStatus: 0 }] }))).loi, /đã có trên meInvoice \(chưa phát hành\)/);
  has((await run({})).loi, /Body là mảng/);
});

test("xoa nhap: hien hoa don sap xoa, chan khi khong co hoac da phat hanh", async () => {
  const run = (rows, q = { refid: REF }) => G.prepareInvoice("xoa_nhap", { query: q }, fake({ "MEINVOICE:28": rows }));
  const g = await run([{ RefID: REF, InvSeries: KH, PublishStatus: 0, AccountObjectName: "KHACH THU", TotalAmountOC: 21600 }]);
  assert.deepEqual(g.loi, []); assert.match(g.tomTat[0], /XÓA.*KHACH THU.*21\.600/); assert.equal(g.query.invoiceWithCode, true);
  has((await run([])).loi, /không tìm thấy/);
  has((await run([{ RefID: REF, PublishStatus: 3, InvNo: "00000001" }])).loi, /đã phát hành, số 00000001/);
  has((await run([], {})).loi, /thiếu query refid/);
});

const XML = (ky = true) => `<?xml version="1.0"?><HDon><DLHDon Id="TRA1"><TTChung><KHMSHDon>1</KHMSHDon><KHHDon>${KH.slice(1)}</KHHDon><SHDon>5</SHDon></TTChung><NDHDon><NMua><Ten>KHACH THU</Ten></NMua><TToan><TgTTTBSo>21600.000000</TgTTTBSo></TToan></NDHDon></DLHDon>${ky ? "<DSCKS><Signature/></DSCKS>" : ""}</HDon>`;
test("USB token: phan biet tao XML va phat hanh XML; XML chua ky, sai ma bi chan", async () => {
  const run = (body) => G.prepareInvoice("usb", { body }, fake());
  assert.equal((await run({ SignType: 1, InvoiceData: [pub()] })).kind, "tao_xml");
  has((await run({ SignType: 2, InvoiceData: [pub()] })).loi, /SignType = 1/);
  const p = { RefID: REF, TransactionID: "TRA1", InvSeries: KH, InvoiceData: XML() };
  const g = await run({ signtype: 1, invoicedata: null, publishinvoicedata: [p] });
  assert.deepEqual(g.loi, []); assert.equal(g.kind, "phat_hanh_xml"); assert.match(g.tomTat[0], /KHÔNG HOÀN LẠI/); assert.match(g.tomTat[1], /số 5.*KHACH THU.*TỔNG 21\.600;/);
  has((await run({ SignType: 1, PublishInvoiceData: [{ ...p, InvoiceData: XML(false) }] })).loi, /chưa có chữ ký số/);
  has((await run({ SignType: 1, PublishInvoiceData: [{ ...p, TransactionID: "KHAC" }] })).loi, /khác mã trong XML/);
  has((await run({ SignType: 1, PublishInvoiceData: [{ ...p, InvSeries: `1C${YY}TAA` }] })).loi, /khác ký hiệu/);
  has((await run({ SignType: 1, PublishInvoiceData: [p], InvoiceData: [pub()] })).loi, /một trong hai/);
});

test("gui email: chi hoa don co that, da cap ma; hien nguoi nhan", async () => {
  const run = (st, o = {}) => G.prepareInvoice("gui_email", { body: { SendEmailDatas: [{ TransactionID: "TRA1", ReceiverEmail: "a@b.vn", ...o }], IsInvoiceCode: true, IsInvoiceCalculatingMachine: false } }, fake({ "MEINVOICE:12": st }));
  const ok = { TransactionID: "TRA1", InvNo: "00000005", SendTaxStatus: 2, BuyerFullName: "KHACH THU" };
  const g = await run([ok]); assert.deepEqual(g.loi, []); assert.match(g.tomTat.join("\n"), /không thu hồi.*\n.*00000005.*a@b\.vn/);
  has((await run([])).loi, /không tìm thấy/); has((await run([{ ...ok, SendTaxStatus: 1 }])).loi, /chờ kết quả/);
  has((await run([ok], { ReceiverEmail: "sai" })).loi, /không hợp lệ/); has((await run([ok], { ReceiverEmail: "" })).loi, /thiếu ReceiverEmail/);
});

test("bien lai: can mau, SignType 2, tien khop", async () => {
  const x = { RefID: REF, InvSeries: "26T", InvDate: C.today(), ReceiptCode: "1", ReceiptName: "Phi", BuyerDisplayName: "KHACH", TotalAmountWithoutVAT: 25000, TotalAmountWithVAT: 25000, OriginalInvoiceDetail: [{ ItemName: "Phi", Quantity: 1, UnitPrice: 25000, Amount: 25000 }] };
  const run = (inv, rows, s = 2) => { G.resetLists(); return G.prepareInvoice("bien_lai", { body: { SignType: s, InvoiceData: [inv] } }, fake({ "MEINVOICE:18": rows })); };
  assert.deepEqual((await run(x, [{ InvSeries: "26T" }])).loi, []);
  has((await run(x, "")).loi, /chưa có mẫu biên lai/); has((await run(x, [{ InvSeries: "26Z" }])).loi, /không có trong danh sách mẫu biên lai/);
  has((await run({ ...x, TotalAmountWithVAT: 1 }, [{ InvSeries: "26T" }])).loi, /tổng thanh toán/); has((await run(x, [{ InvSeries: "26T" }], 1)).loi, /SignType = 2/);
});

// ---- Doc ket qua ----
const say = (kind, response, o = {}) => G.explainInvoice(kind, { http: 200, response, items: [pub(), pub({ RefID: REF2 })], read: fake(), sleep: async () => {}, ...o });
test("phat hanh: Success = true nhung mot hoa don loi: noi dung hoa don nao, vi sao; tra trang thai", async () => {
  const read = fake({ "MEINVOICE:12": [{ RefID: REF, InvNo: "00000009", TransactionID: "TRA9", InvoiceCode: "MA-CQT", PublishStatus: 1, SendTaxStatus: 2 }] });
  const k = await say("phat_hanh", { Success: true, PublishInvoiceResult: JSON.stringify([{ RefID: REF, TransactionID: "TRA9", InvNo: "00000009", ErrorCode: "" }, { RefID: REF2, ErrorCode: "ExistsInvoiceNextYear", DescriptionErrorCode: "Đã phát sinh hóa đơn của năm tiếp theo" }]) }, { read });
  assert.equal(k.thanh_cong, 1); assert.equal(k.that_bai, 1);
  assert.equal(k.da_phat_hanh[0].so_hoa_don, "00000009"); assert.equal(k.da_phat_hanh[0].ma_tra_cuu, "TRA9"); assert.equal(k.da_phat_hanh[0].ma_co_quan_thue, "MA-CQT");
  assert.equal(k.loi[0].thu_tu, 2); assert.equal(k.loi[0].RefID, REF2); assert.match(k.loi[0].vi_sao, /năm tiếp theo/);
});
test("phat hanh: loi chung, hoa don MISA khong nhac toi, thue tu choi", async () => {
  const a = await say("phat_hanh", { Success: false, ErrorCode: "KeyBlocked", UnblockAt: "2026-12-31T10:00:00" });
  assert.equal(a.thanh_cong, 0); assert.match(a.tom_tat, /tạm khóa kết nối/); assert.equal(a.loi_chung.goi_lai_sau, "2026-12-31T10:00:00");
  const b = await say("phat_hanh", { Success: true, PublishInvoiceResult: [{ RefID: REF, InvNo: "1" }] }, { read: fake({ "MEINVOICE:12": [{ RefID: REF, PublishStatus: 1, SendTaxStatus: 3 }] }) });
  assert.equal(b.khong_ro.hoa_don[0].RefID, REF2); assert.equal(b.khong_ro.tra_bang_RefID[0].id, "MEINVOICE:12"); assert.match(b.tom_tat, /từ chối/);
});
test("nhap: loi nam trong Error du Success = true; doc lai thay MISA doi ky hieu", async () => {
  const items = [nhap(), nhap({ RefID: REF2 })];
  const k = await say("tao_nhap", { Success: true, Data: [{ RefID: REF }], Error: JSON.stringify([{ RefID: REF2, ErrorMessage: "DuplicateRefID" }]) }, { items, read: fake({ "MEINVOICE:28": [{ RefID: REF, InvSeries: `1C${YY}TAA`, TotalAmountOC: 21600 }] }) });
  assert.equal(k.thanh_cong, 1); assert.match(k.loi[0].vi_sao, /đã dùng cho một hóa đơn khác/); assert.match(k.khac_biet[0], /MISA ghi ký hiệu/);
});
test("xoa nhap: Data.Success = false la khong xoa duoc; email, hach toan, trang thai rong", async () => {
  assert.equal((await say("xoa_nhap", { Success: true, Data: { Success: false } })).that_bai, 1);
  assert.equal((await say("xoa_nhap", { Success: true, Data: { Success: true } })).thanh_cong, 1);
  assert.equal((await say("gui_email", { Success: true, Data: [{ TransactionID: "a", SendEmailStatus: 2 }] })).that_bai, 1);
  assert.equal((await say("hach_toan", { Success: true, Data: "false" })).thanh_cong, 0);
  assert.match((await say("trang_thai", { Success: true, Data: [null] })).tom_tat, /invoiceWithCode/);
});

test("danh sach dai: xep vua khung, bao dung cho doc tiep", () => {
  const Data = Array.from({ length: 100 }, (_, i) => ({ Id: `i${i}`, SellerName: "x".repeat(1500), Status: 2, Rac: "y".repeat(9000), Trong: null }));
  const r = L.shapeList("MEINVOICEBOT:6", { Success: true, Data: { Total: 500, Data } }, { query: { Take: 100, Skip: "200" } });
  assert.ok(JSON.stringify(r).length < 80000); assert.ok(r.trang.so_dong < 100);
  assert.equal(r.trang.doc_tiep.query.Skip, 200 + r.trang.so_dong); assert.equal(r.response.Data[0].Rac, undefined); assert.equal(r.response.Data[0].kiem_tra, "hợp lệ");
  const p = L.shapeList("MEINVOICE:16", { Success: true, Data: { TotalCount: 2, PageData: JSON.stringify([{ RefID: "a", B: null }, { RefID: "b" }]) } }, { body: { Skip: 0 } });
  assert.deepEqual(p.response.Data, [{ RefID: "a" }, { RefID: "b" }]); assert.equal(p.trang.doc_tiep, undefined);
  assert.equal(L.shapeList("MEINVOICEBOT:6", { Success: false }, {}), null);
});
