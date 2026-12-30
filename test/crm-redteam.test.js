// Vong tan cong CRM: ma nhin giong het ma cua nguoi khac (Unicode), va mot nguoi co tinh gay loi de ca cong ty bi MISA khoa ma ket noi.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startAll } from "./server-helpers.js";
import { M, resetM, mockCrm, AN, BINH } from "./mock-crm.js";

let S, web;
before(async () => {
  S = await startAll();
  S.stub.full = (req, body) => (/^\/amiscrm\//.test(req.url) ? mockCrm(req, body) : undefined);
  S.store.changeRoles((r) => ({ ...r, crm: { ten: "CRM", xem: ["crm_khach_hang", "crm_don_hang"], ghi: ["crm_khach_hang", "crm_don_hang"], xoa: [] } }));
  web = await import("../src/http.js");
});
after(async () => { await S?.close(); });
beforeEach(() => { resetM(); web?.resetRateLimits(); });
const join = async (gh) => { const u = S.add("crm"); if (gh) S.store.setLimit(u.id, gh); return { ...u, ...(await S.connect(u.code)) }; };
const write = (c, id, body, more) => c.call("misa_call_endpoint", { id, body, ...more });
const go = async (c, id, body) => { const p = await write(c, id, body); return p.confirm_code ? write(c, id, body, { confirm_token: p.confirm_code }) : p; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("them khach hang: ma trong giong het ma cua nguoi khac (dau roi, dau vo hinh, chu so, chu cai he khac) khong gui duoc", async () => {
  M.data.Customers.push({ id: 24, account_number: "KHÁCH1".normalize("NFC"), account_name: "Công ty Bốn", owner_name: BINH });
  for (const m of ["KHÁCH1".normalize("NFD"), "KH2\uFE0F", "KH2\u034F", "KH\u0332" + "2", "KH٢", "KН2", "KΗ2"]) {
    const c = await join({ phu_trach: [AN] }), r = await go(c, "AMISCRM:17", [{ account_number: m, account_name: "x" }]);
    assert.equal(r.denied, true, `${JSON.stringify(m)} ${JSON.stringify(r).slice(0, 300)}`); assert.equal(M.sent.length, 0); await c.close();
  }
  // Ma tieng Viet co dau van dung duoc; go kieu dau roi thi gui dang chuan.
  const c = await join({ phu_trach: [AN] }), r = await go(c, "AMISCRM:17", [{ account_number: "ĐẠI-LÝ 7".normalize("NFD"), account_name: "x" }]);
  assert.equal(r.http_status, 200, JSON.stringify(r)); assert.equal(M.sent[0].body[0].account_number, "ĐẠI-LÝ 7".normalize("NFC")); await c.close();
});
test("ma co dau cua nguoi khac dang luu kieu dau roi tren CRM van bi nhan ra", async () => {
  M.data.Customers.push({ id: 24, account_number: "KHÁCH1".normalize("NFD"), account_name: "Công ty Bốn", owner_name: BINH });
  const c = await join({ phu_trach: [AN] }), r = await go(c, "AMISCRM:17", [{ account_number: "KHÁCH1".normalize("NFC"), account_name: "x" }]);
  assert.match(r.error || "", /không dùng được hoặc chưa kiểm được/); assert.equal(M.sent.length, 0); await c.close();
});
test("mot nguoi tra hang loat ma khong co cung luc: chua toi 30 loi trong 10 giay; dong nghiep khong phai cho", async () => {
  M.none = "404"; const a = await join({ phu_trach: [AN] }), b = await join({ phu_trach: [BINH] });
  await b.call("misa_read_endpoint", { id: "AMISCRM:16", query: { code: "KH2" } }); // lay token truoc
  const n = M.hits.length, tra = Array.from({ length: 60 }, (_, i) => a.call("misa_read_endpoint", { id: "AMISCRM:16", query: { code: `KHONG-${i}` } }));
  await wait(1500);
  const loi = M.hits.length - n; assert.ok(loi > 0 && loi <= 20, `${loi} loi`);
  const t = Date.now(), r = await b.call("misa_read_endpoint", { id: "AMISCRM:16", query: { code: "KH2" } });
  assert.equal(r.response.data.length, 1, JSON.stringify(r)); assert.ok(Date.now() - t < 3000);
  const nha = setInterval(() => web.resetRateLimits(), 50); try { await Promise.all(tra); } finally { clearInterval(nha); }
  await a.close(); await b.close();
});
test("MISA bao khoa trong luc nhieu lenh dang cho: cac lenh cho khong goi them", async () => {
  M.none = "404"; const a = await join(), n = () => M.hits.length;
  const tra = Array.from({ length: 40 }, (_, i) => a.call("misa_read_endpoint", { id: "AMISCRM:16", query: { code: `KHONG-${i}` } }));
  await wait(800);
  const block = await import("../src/misa-block.js"), i = n();
  block.afterCall("http://x/amiscrm/v1/Customers", 403, { ErrorCode: "KeyBlocked", UnblockAt: new Date(Date.now() + 6e5).toISOString() });
  const r = await Promise.all(tra);
  assert.equal(n(), i); assert.ok(r.filter((x) => /TẠM KHÓA/.test(JSON.stringify(x))).length >= 20); await a.close();
});
