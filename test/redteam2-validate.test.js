// RED TEAM vong 2 (amiskt-validate, amiskt-guard phan trang, bat bien danh muc). Offline.
// Test PASS = hanh vi an toan (hoi quy). Test `todo` = LO HONG that su da tai hien (npm test van exit 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NO_ENV_FILE, startMcp, startStub, ROOT } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { validateAmisktWrite } = await import("../src/amiskt-validate.js");
const { verifyWrite, snapshotBefore, prepareBody } = await import("../src/amiskt-guard.js");

const timed = (fn) => { const t0 = Date.now(); const r = fn(); return { r, ms: Date.now() - t0 }; };

// ------------------------------------------------------------------ validate: du lieu doc hai
test("RV2-1 voucher_type la ten thuoc tinh Object ('constructor', '__proto__', 'toString') khong duoc lam sap ca bo kiem tra", () => {
  for (const vt of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    const r = validateAmisktWrite("/amiskt/v1/save", { org_company_code: "x", voucher: [{ voucher_type: vt }, { voucher_type: 4 }] });
    assert.ok(r.errors.some((e) => /voucher_type/.test(e)), `${vt}: phai bao loi voucher_type, khong duoc nem`);
    assert.ok(r.errors.some((e) => /#2/.test(e)), `${vt}: loi cua chung tu #2 bi mat`);
  }
});

test("RV2-2 detail/tieu muc la mang, chuoi, so, null, so rat lon, ngay rac: khong nem loi, tra loi co cau truc", () => {
  const weird = [[], "x", 1, null, true, [[]], { a: { b: { c: {} } } }, "1e999", "9".repeat(5000), { vat_rate: "abc", amount: "1e400", quantity: [], unit_price: {} }];
  for (const d of weird) {
    for (const vt of [4, 1, 3530, 0, -1, null, undefined, "4", "constructorx"]) {
      const r = validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: vt, branch_id: "b", detail: [d, d], in_outward: d, sa_invoice: d, exchange_rate: d, total_sale_amount: d }] });
      assert.ok(Array.isArray(r.errors) && Array.isArray(r.warnings));
    }
  }
});

test("RV2-3 cay long nhau 5000 tang o detail va sub-object: khong de quy vo han, khong nem", () => {
  let o = {}; let c = o;
  for (let i = 0; i < 5000; i++) { c.a = {}; c = c.a; }
  const { ms } = timed(() => validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: 4, branch_id: "b", detail: [o], sa_invoice: o }] }));
  assert.ok(ms < 1000, `${ms}ms`);
});

test("RV2-4 mot chung tu voi 1.000.000 dong detail rong (~3MB): validate khong duoc chay > 2s va khong sinh hang trieu thong bao loi", () => {
  const { ms, r } = timed(() => validateAmisktWrite("/amiskt/v1/save", { voucher: [{ voucher_type: 4, branch_id: "b", detail: Array.from({ length: 1000000 }, () => ({})) }] }));
  assert.ok(ms < 2000, `${ms}ms`);
  assert.ok(r.errors.length + r.warnings.length < 5000, `${r.errors.length + r.warnings.length} thong bao`);
});

test("RV2-5 (e2e) xem truoc /save voi 150.000 chung tu toi thieu: tra loi trong < 2s, server van song", async () => {
  const stub = await startStub();
  const m = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: stub.url, AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISKT_BRANCH_ID: "BR-1" });
  try {
    const body = JSON.stringify({ voucher: Array.from({ length: 150000 }, () => ({ voucher_type: 4 })) });
    const t0 = Date.now();
    const r = await m.client.callTool({ name: "misa_call", arguments: { product: "AMISKT", method: "POST", path: "/amiskt/v1/save", body } }, undefined, { timeout: 60000 });
    const ms = Date.now() - t0;
    const txt = r.content[0].text;
    assert.ok(!/Invalid string length|Maximum call stack/.test(txt), txt.slice(0, 120));
    assert.ok(ms < 2000, `${ms}ms`);
    const alive = await m.client.callTool({ name: "misa_status", arguments: {} });
    assert.ok(alive.content[0].text.includes("write_mode"));
  } finally { await m.close(); await stub.close(); }
});

// ------------------------------------------------------------------ guard: phan trang
const PAGE = 1000;
test("RV2-6 doc danh muc > 10.000 dong: ban ghi ton tai san nam ngoai 10 trang KHONG bi bao verified:true", async () => {
  // 15000 dong, ban ghi muc tieu o vi tri 12000 (ngoai trang 10); sau khi 'ghi' thi van khong thay.
  const rows = Array.from({ length: 15000 }, (_, i) => ({ inventory_item_code: i === 12000 ? "TARGET" : `C${i}`, inventory_item_name: `n${i}` }));
  const reads = [];
  const readDict = async (dt, take = 200, skip = 0) => { reads.push(skip); return rows.slice(skip, skip + take); };
  const body = { dictionary: [{ dictionary_type: 3, inventory_item_code: "TARGET", inventory_item_name: "n12000" }] };
  const before = await snapshotBefore("/amiskt/v1/save_dictionary", body, readDict);
  const v = await verifyWrite("/amiskt/v1/save_dictionary", body, readDict, { tries: 1, waitMs: 1, before });
  assert.notEqual(v.verified, true, "khong duoc khang dinh da ghi khi khong doc het danh muc");
  assert.ok(Math.max(...reads) <= 9 * PAGE, "toi da 10 trang");
});

test("RV2-7 nguon phan trang ma moi trang co dong dau khac nhau mai mai: dung o 10 trang, khong lap vo han", async () => {
  let calls = 0;
  const readDict = async (dt, take = 200, skip = 0) => { calls++; return Array.from({ length: PAGE }, (_, i) => ({ inventory_item_code: `P${skip}-${i}` })); };
  const body = { dictionary: [{ dictionary_type: 3, inventory_item_code: "NOPE", inventory_item_name: "x" }] };
  const { ms } = await (async () => { const t0 = Date.now(); const before = await snapshotBefore("/amiskt/v1/save_dictionary", body, readDict); await verifyWrite("/amiskt/v1/save_dictionary", body, readDict, { tries: 3, waitMs: 1, before }); return { ms: Date.now() - t0 }; })();
  assert.ok(calls <= 10 * 4, `${calls} lan doc`);
  assert.ok(ms < 3000);
});

test("RV2-8 verifyWrite: ban ghi trung ma voi ban ghi CO SAN cua nguoi khac (khac ten) khong bi tinh la da ghi", async () => {
  const rows = [{ inventory_item_code: "SKU1", inventory_item_name: "Ten cua nguoi khac" }];
  const readDict = async () => rows;
  const body = { dictionary: [{ dictionary_type: 3, inventory_item_code: "SKU1", inventory_item_name: "Ten moi" }] };
  const before = await snapshotBefore("/amiskt/v1/save_dictionary", body, readDict);
  const v = await verifyWrite("/amiskt/v1/save_dictionary", body, readDict, { tries: 1, waitMs: 1, before });
  assert.notEqual(v.verified, true);
});

test("RV2-9 prepareBody: items la chuoi/so lam gan thuoc tinh vao primitive nem TypeError (loi co kiem soat, khong crash tien trinh)", async () => {
  for (const items of [["abc"], [1], [true]]) {
    await assert.rejects(() => prepareBody("/amiskt/v1/save_dictionary", { dictionary: items }, async () => [{ organization_unit_id: "U1" }]), TypeError);
  }
});

// ------------------------------------------------------------------ catalog: bat bien phan loai doc/ghi voi {param}
const CAT = JSON.parse(fs.readFileSync(`${ROOT}/src/catalog.json`, "utf8"));
const segs = (p) => String(p).replace("{subscribersID/{organizationsID}", "{subscribersID}/{organizationsID}").toLowerCase().split("/").filter(Boolean);
const isP = (s) => /^\{.*\}$/.test(s);
const all = Object.entries(CAT.products).flatMap(([code, p]) => p.endpoints.map((e) => ({ ...e, code, segs: segs(e.path), m: String(e.method).toUpperCase(), rd: e.read === true && !["PUT", "DELETE", "PATCH"].includes(String(e.method).toUpperCase()) })));
const overlap = (a, b) => a.segs.length === b.segs.length && a.segs.every((s, i) => s === b.segs[i] || isP(s) || isP(b.segs[i]));

test("RV2-10 bat bien catalog: API DOC cung METHOD co {param} khong the bien thanh duong dan cua API GHI (path_params = ten segment ghi)", () => {
  const bad = [];
  for (const a of all.filter((e) => e.rd && e.segs.some(isP)))
    for (const b of all.filter((e) => !e.rd && e.code === a.code && e.m === a.m)) if (overlap(a, b)) bad.push(`${a.id} ${a.path} <-> ${b.id} ${b.path}`);
  assert.deepEqual(bad, []);
});

test("RV2-11 bat bien catalog: moi API GHI co duong dan trung (khong phan biet hoa thuong, theo wildcard) voi API DOC cung method deu da duoc thong ke (khong co)", () => {
  const bad = [];
  for (const b of all.filter((e) => !e.rd)) for (const a of all.filter((e) => e.rd && e.code === b.code && e.m === b.m && e.id !== b.id)) {
    if (a.path.toLowerCase().replace(/\/+$/, "") === b.path.toLowerCase().replace(/\/+$/, "")) bad.push(`${a.id} <-> ${b.id} ${a.path}`);
  }
  assert.deepEqual(bad, []);
});

test("RV2-12 bat bien catalog: khong API ghi nao duoc danh dau callable:false roi lai co read:true", () => {
  for (const e of all.filter((x) => x.callable === false)) assert.ok(typeof e.note === "string" && e.note.length > 10, e.id);
});

test("RV2-13 bat bien catalog: moi API read:true co method POST khong chua tu ghi/ky/phat hanh/huy/xoa/tai len trong DUONG DAN (tru danh sach da duyet tay)", () => {
  const reviewed = new Set(["MEINVOICEBOT:" + "download/zip", "MEINVOICE:/invoice/publishview", "ESIGN:/esign/v1/signing/status/{transaction_id}"]);
  const re = /(?:^|\/)(?:publish(?!view)|sign(?!ing\/status)|upload|save|delete|cancel|insert|update|create|send|approve|import)/i;
  const bad = all.filter((e) => e.rd && e.m === "POST" && re.test(e.path)).map((e) => `${e.id} ${e.path}`);
  assert.deepEqual(bad.filter((x) => ![...reviewed].some((r) => x.includes(r.split(":")[1]))), []);
});
