// So luong theo don vi chinh (main_quantity): tu dien, bao mau thuan, chan khi khong chac. Khong goi MISA that.
import "./no-network.js";
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const { fillMainQuantity, isConversion } = await import("../src/amiskt-units.js");
const { prepareBody, verifyWrite, voucherReceipt, whereToLook } = await import("../src/amiskt-guard.js");
const { startStub, startMcp } = await import("./helpers.js");

const HOP = "11111111-0000-4000-8000-000000000001", THUNG = "11111111-0000-4000-8000-000000000002", VIEN = "11111111-0000-4000-8000-000000000003";
const unit = (unit_id, unit_name, exchange_rate_operator, convert_rate, sort_order = 0) => ({ unit_id, unit_name, exchange_rate_operator, convert_rate, sort_order });
const LIST = [unit(HOP, "Hộp", "*", 1.0), unit(THUNG, "Thùng", "*", 12.0, 1), unit(VIEN, "Viên", "/", 10.0, 2)];
const item = (code, x = {}) => ({ inventory_item_id: `id-${code}`, inventory_item_code: code, inventory_item_type: 0, unit_id: HOP, unit_name: "Hộp", unit_list: JSON.stringify(LIST), ...x });
// Danh muc gia: tra theo trang, dem so lan doc.
const dict = (rows, cap = 1000) => { const f = async (dt, take, skip) => { assert.equal(dt, 2); f.calls++; return f.rows.slice(skip, skip + Math.min(take, cap)); }; f.rows = rows; f.calls = 0; return f; };
const line = (x = {}) => ({ inventory_item_code: "SP1", unit_name: "Thùng", quantity: 5, ...x });
const doc = (detail, x = {}) => ({ voucher: [{ voucher_type: 7, branch_id: "B", detail: [detail].flat(), ...x }] });
const run = async (body, rd = dict([item("SP1")])) => { const notes = await fillMainQuantity(body, rd); return { notes, d: body.voucher[0].detail, rd }; };
const no = (body, re, rd = dict([item("SP1")])) => assert.rejects(fillMainQuantity(body, rd), (e) => { assert.match(e.message, /KHÔNG được gửi/); assert.match(e.message, re); return true; });

test("nhan: 5 Thung = 60 Hop, dien du 5 truong va noi trong ghi chu", async () => {
  const { d, notes } = await run(doc(line()));
  assert.deepEqual(d[0], { ...line(), main_quantity: 60, main_convert_rate: 12, exchange_rate_operator: "*", main_unit_id: HOP, main_unit_name: "Hộp" });
  assert.match(notes.join("\n"), /#1 › dòng 1 \(SP1\): 5 Thùng = 60 Hộp/);
  assert.equal(notes.filter(isConversion).length, 1);
});
test("chia: 25 Vien, 10 Vien mot Hop = 2.5 Hop (khong phai 250)", async () => {
  const { d } = await run(doc(line({ unit_name: "Viên", quantity: 25 })));
  assert.equal(d[0].main_quantity, 2.5); assert.equal(d[0].exchange_rate_operator, "/"); assert.equal(d[0].main_convert_rate, 10);
});
test("don vi chinh: giu nguyen so luong, ty le 1; unit_id thay cho ten; ten go khac hoa thuong, NFD", async () => {
  for (const u of [{ unit_name: "Hộp" }, { unit_name: " hộp " }, { unit_name: "Hộp".normalize("NFD") }, { unit_name: undefined, unit_id: HOP.toUpperCase() }]) {
    const { d, notes } = await run(doc(line(u)));
    assert.equal(d[0].main_quantity, 5); assert.equal(d[0].main_convert_rate, 1); assert.equal(d[0].exchange_rate_operator, "*");
    assert.ok(!notes.some(isConversion)); assert.match(notes.join(), /1 dòng dùng đúng đơn vị chính/);
  }
});
test("id toan so 0 cua MISA la bo trong", async () => {
  const O = "00000000-0000-0000-0000-000000000000";
  const { d } = await run(doc(line({ inventory_item_id: O, unit_id: O, main_unit_id: O })));
  assert.equal(d[0].main_quantity, 60); assert.equal(d[0].main_unit_id, HOP);
  await no(doc(line({ unit_id: O, unit_name: "" })), /thiếu đơn vị tính/);
  await no(doc(line()), /chưa có đơn vị tính chính/, dict([item("SP1", { unit_id: O, unit_name: null })]));
});
test("so thap phan va quantity dang chuoi: khong sai so nhi phan; chuoi khong ro thi chan", async () => {
  const rows = () => dict([item("SP1", { unit_list: JSON.stringify([unit(THUNG, "Thùng", "*", "0.1"), unit(VIEN, "Viên", "/", 3)]) })]);
  assert.equal((await run(doc(line({ quantity: 3 })), rows())).d[0].main_quantity, 0.3);
  assert.equal((await run(doc(line({ quantity: "2.50" })), rows())).d[0].main_quantity, 0.25);
  assert.equal((await run(doc(line({ quantity: 10, unit_name: "Viên" })), rows())).d[0].main_quantity, 3.3333333333);
  assert.equal((await run(doc(line({ quantity: "-2" })))).d[0].main_quantity, -24);
  for (const quantity of ["5,5", "abc", "1e3", "0x10", true, [5], {}]) await no(doc(line({ quantity })), /không phải là số/);
});
test("main_quantity da ghi: bang 0, mau thuan, khong phai so -> chan; dung hoac lam tron hop ly -> giu nguyen", async () => {
  for (const q of [0, "0", ".0000"]) await no(doc(line({ main_quantity: q })), /main_quantity = 0 trong khi quantity = 5/);
  await no(doc(line({ main_quantity: 5 })), /main_quantity = 5 mâu thuẫn.*phải là 60 Hộp/);
  await no(doc(line({ main_quantity: "60 hộp" })), /không phải là số/);
  await no(doc(line({ quantity: 0, main_quantity: 5 })), /bằng 0/);
  await no(doc(line({ quantity: undefined, main_quantity: 5 })), /bỏ trống/);
  assert.equal((await run(doc(line({ main_quantity: "60.0" })))).d[0].main_quantity, "60.0");
  const r3 = () => dict([item("SP1", { unit_list: [unit(VIEN, "Viên", "/", 24)] })]);
  assert.equal((await run(doc(line({ unit_name: "Viên", quantity: 10, main_quantity: 0.42 })), r3())).d[0].main_quantity, 0.42);
  await no(doc(line({ unit_name: "Viên", quantity: 10, main_quantity: 0.4 })), /mâu thuẫn/, r3());
});
test("ghi du truong nhung sai ty le, phep tinh, don vi chinh -> chan (AI tu dien bang quantity)", async () => {
  const full = { main_quantity: 5, main_convert_rate: 1, exchange_rate_operator: "*", main_unit_name: "Thùng" };
  await no(doc(line(full)), /main_unit_name "Thùng" không phải đơn vị chính/);
  await no(doc(line({ ...full, main_unit_name: "Hộp" })), /tỷ lệ quy đổi đã ghi.*1 Thùng = 12 Hộp/);
  await no(doc(line({ exchange_rate_operator: "/" })), /tỷ lệ quy đổi/);
  await no(doc(line({ exchange_rate_operator: "x" })), /tỷ lệ quy đổi/);
  await no(doc(line({ main_convert_rate: 0 })), /tỷ lệ quy đổi/);
  await no(doc(line({ main_unit_id: THUNG })), /main_unit_id không phải/);
  const ok = await run(doc(line({ main_quantity: 60, main_convert_rate: "12.0", exchange_rate_operator: "*", main_unit_name: "hộp", main_unit_id: HOP })));
  assert.equal(ok.d[0].main_convert_rate, "12.0");
});
test("unit_list hong, rong, ty le 0, thieu phep tinh: don vi chinh van dien duoc, don vi khac thi chan", async () => {
  for (const [unit_list, re] of [
    ["[{hong", /không đọc được/], ['"abc"', /không đọc được/], [null, /không có trong danh mục/], ["[]", /không có trong danh mục/], [{ a: 1 }, /không đọc được/],
    [JSON.stringify([unit(THUNG, "Thùng", "*", 0)]), /tỷ lệ chuyển đổi không hợp lệ/], [[unit(THUNG, "Thùng", "*", -2)], /không hợp lệ/], [[unit(THUNG, "Thùng", "*", null)], /không hợp lệ/],
    [[unit(THUNG, "Thùng", null, 12)], /nhân hay chia/], [[unit(THUNG, "Thùng", "×", 12)], /nhân hay chia/],
    [[unit(THUNG, "Thùng", "*", 12), unit(VIEN, "Thùng", "*", 24)], /nhiều tỷ lệ/],
  ]) {
    await no(doc(line()), re, dict([item("SP1", { unit_list })]));
    assert.equal((await run(doc(line({ unit_name: "Hộp" })), dict([item("SP1", { unit_list })]))).d[0].main_quantity, 5);
  }
  await no(doc(line({ unit_name: "Hộp" })), /nhiều tỷ lệ/, dict([item("SP1", { unit_list: [unit(HOP, "Hộp", "*", 6)] })])); // don vi chinh ma ty le khac 1
  assert.equal((await run(doc(line({ unit_name: "Hộp" })), dict([item("SP1", { unit_list: [unit(HOP, "Hộp", null, null)] })]))).d[0].main_quantity, 5);
});
test("khong tra duoc mat hang, don vi, danh muc -> chan, noi can dien gi", async () => {
  await no(doc(line({ inventory_item_code: "LA" })), /mã hàng LA không có/);
  await no(doc(line({ inventory_item_code: undefined })), /thiếu cả inventory_item_code/);
  await no(doc(line({ inventory_item_code: undefined, inventory_item_id: "id-LA" })), /inventory_item_id id-LA không có/);
  await no(doc(line({ inventory_item_id: "id-SP2" })), /là của mặt hàng SP2, khác/, dict([item("SP1"), item("SP2")]));
  await no(doc(line()), /trùng ở 2 mặt hàng/, dict([item("SP1"), item("SP1", { inventory_item_id: "khac" })]));
  await no(doc(line({ unit_name: "Kg" })), /"Kg" không có trong danh mục.*Hộp, Thùng, Viên/);
  await no(doc(line({ unit_name: undefined })), /Điền unit_name/);
  await no(doc(line({ unit_id: HOP })), /cùng chỉ một đơn vị/);
  await no(doc(line()), /chưa có đơn vị tính chính/, dict([item("SP1", { unit_id: null, unit_name: "" })]));
  await no(doc(line()), /Không đọc được danh mục hàng hóa.*bận/s, async () => { throw new Error("MISA bận"); });
  await no(doc(line({ Main_Quantity: 5 })), /"main_quantity"/);
  await no(doc([], { Detail: [line()] }), /"detail"/);
  await no({ Voucher: [{ voucher_type: 7, detail: [line()] }] }, /"voucher"/);
});
test("dich vu: khong chan, dien khi dien duoc; hang hoa tu khai la dich vu thi van chan theo danh muc", async () => {
  const dv = () => dict([item("DV", { inventory_item_type: 2, unit_list: null }), item("SP1")]);
  const s = (x) => line({ inventory_item_code: "DV", unit_name: "Hộp", inventory_item_type: 2, ...x });
  assert.equal((await run(doc(s()), dv())).d[0].main_quantity, 5);
  for (const x of [{ unit_name: "Gói" }, { inventory_item_code: "DV-LA" }, { main_quantity: 0 }, { inventory_item_code: undefined }]) {
    const { d, notes } = await run(doc(s(x)), dv());
    assert.ok(!d[0].main_quantity); assert.match(notes.join(), /1 dòng dịch vụ chưa điền được/);
  }
  assert.match((await run(doc(s()), async () => { throw new Error("x"); })).notes.join(), /dịch vụ/);
  for (const x of [{ unit_name: "Kg" }, { main_quantity: 0 }, { quantity: "5,5" }]) await no(doc(line({ inventory_item_type: 2, ...x })), /SP1/, dv());
  assert.equal((await run(doc(s({ inventory_item_type: undefined, unit_name: "Gói" })), dv())).notes.length, 1); // danh muc noi la dich vu
});
test("dong ghi chu, quantity 0, loai chung tu khong co main_quantity: khong doc danh muc", async () => {
  const never = async () => assert.fail("khong duoc doc");
  await run(doc([{ is_description: true, description: "x" }, line({ quantity: 0 }), line({ quantity: ".0000" })]), never);
  assert.match((await run(doc(line({ is_description: true })), never)).notes.join(), /is_description = true/);
  for (const voucher_type of [17, "19", 4]) assert.equal((await run(doc(line(), { voucher_type }), never)).d[0].main_quantity, undefined);
  await run({ voucher: [null, 5, { voucher_type: 7 }].reverse().concat([[]]), a: 1 }, never).catch((e) => assert.ok(e instanceof TypeError)); // body la: khong chan nham
});
test("nhieu dong cung hang, nhieu chung tu, khoi con: moi dong tinh rieng, danh muc doc mot lan", async () => {
  const body = { voucher: [
    { voucher_type: 13, is_sale_with_outward: true, detail: [line(), line({ quantity: 2, unit_name: "Viên" })], in_outward: { detail: [line(), line({ quantity: 1 })] } },
    { voucher_type: 7, detail: [line({ quantity: 3 })] },
  ] };
  const rd = dict([item("SP1")]), notes = await fillMainQuantity(body, rd);
  assert.deepEqual(body.voucher[0].detail.map((x) => x.main_quantity), [60, 0.2]);
  assert.deepEqual(body.voucher[0].in_outward.detail.map((x) => x.main_quantity), [60, 12]);
  assert.equal(body.voucher[1].detail[0].main_quantity, 36);
  assert.equal(rd.calls, 1); assert.match(notes.join("\n"), /in_outward › dòng 2 \(SP1\): 1 Thùng = 12 Hộp/);
  await no({ voucher: [{ voucher_type: 13, detail: [line()], in_outward: { detail: [line({ main_quantity: 0 })] } }] }, /in_outward › dòng 1/);
  const many = await run(doc(Array.from({ length: 30 }, () => line())));
  assert.equal(many.notes.filter(isConversion).length, 11); assert.match(many.notes.join(), /còn 20 dòng nữa/);
});
test("danh muc lon: doc theo trang, dung khi du; MISA tra it dong hon yeu cau; nho dem dung chung", async () => {
  const rows = Array.from({ length: 5000 }, (_, i) => item(`H${i}`));
  const rd = dict(rows, 700), t = Date.now();
  const r = await run(doc([line({ inventory_item_code: "h1500" }), line({ inventory_item_id: "ID-H3", inventory_item_code: undefined })]), rd);
  assert.deepEqual(r.d.map((x) => x.main_quantity), [60, 60]); assert.equal(rd.calls, 3);
  await run(doc(line({ inventory_item_code: "H10" })), rd); assert.equal(rd.calls, 3, "lay tu nho dem");
  await Promise.all([1, 2, 3].map(() => run(doc(line({ inventory_item_code: "H4999" })), rd))); assert.equal(rd.calls, 8, "lenh cung luc dung chung mot lan doc");
  await no(doc(line({ inventory_item_code: "KHONG" })), /KHONG không có/, rd); assert.equal(rd.calls, 9);
  assert.ok(Date.now() - t < 3000);
});
test("nho dem cu: vua sua danh muc thi doc lai truoc khi bao loi; het han thi doc lai", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1e12 });
  try {
    const rd = dict([item("SP1", { unit_list: null })]);
    await no(doc(line()), /không có trong danh mục/, rd); const n = rd.calls;
    rd.rows = [item("SP1")];
    await no(doc(line()), /không có trong danh mục/, rd); assert.equal(rd.calls, n, "loi lap lai ngay: khong doc don dap");
    mock.timers.tick(11000);
    assert.equal((await run(doc(line()), rd)).d[0].main_quantity, 60);
    rd.rows = [item("SP1", { unit_list: [unit(THUNG, "Thùng", "*", 24)] })];
    mock.timers.tick(121000);
    assert.equal((await run(doc(line()), rd)).d[0].main_quantity, 120);
  } finally { mock.timers.reset(); }
});
test("don gia theo don vi chinh: chia he so quy doi, dung truong co trong tai lieu cua tung loai", async () => {
  const one = async (voucher_type, x) => (await run(doc(line(x), { voucher_type }))).d[0];
  const a = await one(7, { unit_price_finance: 120000, unit_price_management: "60000.0", unit_price: 9 });
  assert.equal(a.main_unit_price_finance, 10000); assert.equal(a.main_unit_price_management, 5000); assert.ok(!("main_unit_price" in a), "loai 7 khong co main_unit_price");
  assert.equal((await one(7, { unit_name: "Viên", unit_price_finance: 1000 })).main_unit_price_finance, 10000); // phep chia: 1 Hop = 10 Vien
  assert.equal((await one(7, { unit_name: "Hộp", unit_price_finance: 777.5 })).main_unit_price_finance, 777.5);
  assert.equal((await one(13, { unit_price: 100000 })).main_unit_price, 8333.3333333333);
  assert.equal((await one("18", { unit_price: 24 })).main_unit_price, 2); // truong nam o bang "Thong tin khac"
  const b = await one(8, { unit_price_finance: 12, unit_price_management: 12 });
  assert.equal(b.main_unit_price_finance, 1); assert.ok(!("main_unit_price_management" in b));
  assert.ok(!("main_unit_price" in (await one(99, { unit_price: 12 }))), "loai la: khong dien");
});
test("don gia da ghi: bang 0 thi dien, lam tron thi giu, mau thuan chi canh bao va khong neu gia; khong bao gio chan", async () => {
  const go = async (x, rd) => { const r = await run(doc(line(x), { voucher_type: 13 }), rd); return { v: r.d[0].main_unit_price, n: r.notes.join("\n") }; };
  for (const main_unit_price of [0, "0.0", "", null]) assert.equal((await go({ unit_price: 120, main_unit_price })).v, 10);
  for (const main_unit_price of [8333, 8333.33, "8333.3"]) { const r = await go({ unit_price: 100000, main_unit_price }); assert.equal(r.v, main_unit_price); assert.ok(!/CẢNH BÁO/.test(r.n)); }
  for (const main_unit_price of [100000, 8334, 8000]) { const r = await go({ unit_price: 100000, main_unit_price }); assert.equal(r.v, main_unit_price); assert.match(r.n, /CẢNH BÁO: 1 dòng.*#1 › dòng 1/); assert.ok(!/8333|8334|100000|8000/.test(r.n), r.n); }
  assert.match((await go({ unit_price: 16.8, main_unit_price: 1 })).n, /CẢNH BÁO/); // 1.4 lam tron thanh 1: lech qua nhieu
  for (const x of [{ unit_price: 0 }, { unit_price: "abc" }, { unit_price: "1.000,5" }, { unit_price: 1e-12 }, {}]) assert.equal((await go(x)).v, undefined);
  assert.equal((await go({ unit_price: 12, main_unit_price: "abc" })).v, "abc");
  const dv = await go({ unit_price: 12, unit_name: "Gói" }, dict([item("SP1", { inventory_item_type: 2 })])); // dich vu khong quy doi duoc
  assert.equal(dv.v, undefined);
  const an = await go({ quantity: 5 }, dict([item("SP1", { unit_price: 987654, sale_price1: 987654 })])); // gia trong danh muc khong lo ra
  assert.equal(an.v, undefined); assert.ok(!/987654|đơn giá/.test(an.n));
});
test("prepareBody: quy doi dung dau ghi chu, khong sua body goc, ap dung ca ASP, nhac is_posted_finance", async () => {
  for (const p of ["/amiskt/v1/save", "/asp/v1/save"]) {
    const body = { org_company_code: "x", ...doc(line(), { is_posted_finance: true }) };
    const r = await prepareBody(p, body, dict([item("SP1")]));
    assert.equal(r.body.voucher[0].detail[0].main_quantity, 60); assert.equal(body.voucher[0].detail[0].main_quantity, undefined);
    assert.match(r.notes[0], /5 Thùng = 60 Hộp/); assert.match(r.notes.at(-1), /is_posted_finance = true không làm/);
  }
});
test("cau tra loi sau khi gui: de nghi, chua vao so, cac buoc, khong gui lai; loai chua do noi 'tuong tu'", async () => {
  const say = (t, p = "/amiskt/v1/save") => voucherReceipt(p, { voucher: [].concat(t).map((voucher_type) => ({ voucher_type })) });
  for (const t of [7, "7", 13]) {
    const s = JSON.stringify(say(t));
    for (const re of [/ĐỀ NGHỊ/, /CHƯA vào sổ/, /ba chấm cạnh nút Thêm/, /Sinh chứng từ từ đề nghị lập CT kế toán/, /Lấy dữ liệu/, /Lập CT kế toán/, /Ghi sổ/, /hai đề nghị trùng/, /không có nghĩa là hỏng/]) assert.match(s, re);
    assert.equal(/tương tự/.test(s), t === 13); assert.ok(!/chưa kiểm chứng/.test(s), s);
  }
  assert.match(say(7).viec_ke_toan_can_lam[0], /Nhập kho.*Kho > Nhập kho/); assert.match(say(13).viec_ke_toan_can_lam[0], /Bán hàng > Bán hàng/);
  for (const r of [say(8), say([7, 8]), say(99), say(undefined), say(7, "/asp/v1/save"), voucherReceipt("/amiskt/v1/save", null)]) assert.match(r.note, /chưa kiểm chứng/);
  assert.match(say(8).viec_ke_toan_can_lam[0], /Xuất kho: .*tương tự/); assert.match(say(7, "/asp/v1/save").note, /MISA ASP/);
  assert.equal((await verifyWrite("/amiskt/v1/save", doc(line()), async () => assert.fail("khong doc"))).trang_thai, "da_nhan_de_nghi_chua_vao_so");
  assert.match(whereToLook("/amiskt/v1/save", doc(line())), /Kho > Nhập kho/); assert.equal(whereToLook("/amiskt/v1/save_dictionary", {}), "");
});

// ---- Qua may chu MCP that, MISA gia lap ----
let S, w, rows;
before(async () => {
  S = await startStub(); rows = [item("SP1")];
  S.reply = (url, body) => (/get_dictionary$/.test(url) ? { Success: true, Data: JSON.stringify(rows.slice(JSON.parse(body).skip)) } : undefined);
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: S.url, AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISKT_BRANCH_ID: "BR-1", ASP_CLIENT_ID: "cid-asp-123456", ASP_ACCESS_CODE: "code-asp-123456", ASP_BRANCH_ID: "BR-2" });
});
after(async () => { await w?.close(); await S?.close(); });
const hits = (re) => S.hits.filter((h) => re.test(h.url));
test("qua MCP: ban gui dung ban da xem truoc, danh muc doc mot lan; ASP doc danh muc cua ASP", async () => {
  for (const [product, p] of [["AMISKT", "/amiskt/v1/save"], ["ASP", "/asp/v1/save"]]) {
    const args = { product, method: "POST", path: p, body: doc([line(), line({ unit_name: "Hộp" })], { branch_id: undefined }) };
    const pv = await w.call("misa_call", args);
    assert.equal(pv.needs_confirmation, true, JSON.stringify(pv)); assert.match(pv.guard_notes[0], /5 Thùng = 60 Hộp/);
    const r = await w.call("misa_call", { ...args, confirm_token: pv.confirm_code });
    assert.equal(r.verification.trang_thai, "da_nhan_de_nghi_chua_vao_so", JSON.stringify(r));
    const sent = hits(new RegExp(`${p}$`)); assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0].body), pv.preview.body); assert.deepEqual(pv.preview.body.voucher[0].detail.map((x) => x.main_quantity), [60, 5]);
    assert.equal(hits(new RegExp(`/${product.toLowerCase()}/v1/get_dictionary$`)).length, 1);
  }
});
test("qua MCP: thieu, mau thuan hoac danh muc hong thi khong cap ma xac nhan, khong gui /save", async () => {
  const n = hits(/\/save$/).length;
  for (const x of [{ inventory_item_code: "LA" }, { main_quantity: 0 }, { unit_name: "Kg" }]) {
    const r = await w.call("misa_call", { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body: doc(line(x)) });
    assert.match(r.error, /KHÔNG được gửi/); assert.equal(r.confirm_code, undefined);
  }
  assert.equal(hits(/\/save$/).length, n);
});
