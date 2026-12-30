// Lop bao ve AMIS Ke toan: prepareBody, verifyWrite (khong goi mang, readDict gia).
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
delete process.env.AMISKT_BRANCH_ID;
delete process.env.AMISKT_ORG_CODE;
const { prepareBody, verifyWrite, isAmisktWrite, snapshotBefore } = await import("../src/amiskt-guard.js");

const DICT = "/amiskt/v1/save_dictionary";
const VOUCHER = "/amiskt/v1/save";
// Luu y: resolveBranch cache ket qua trong module, nen thu tu cac test o duoi co y nghia.

test("isAmisktWrite nhan dung duong dan", () => {
  assert.ok(isAmisktWrite("AMISKT", DICT));
  assert.ok(isAmisktWrite("AMISKT", VOUCHER));
  assert.ok(!isAmisktWrite("AMISKT", "/amiskt/v1/get_dictionary"));
  assert.ok(!isAmisktWrite("ASP", VOUCHER));
});

test("prepareBody: khong tim duoc branch_id -> canh bao, khong dien", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }] };
  const { body: b, notes } = await prepareBody(DICT, body, async () => []);
  assert.equal(b.dictionary[0].branch_id, undefined);
  assert.match(notes.join(" "), /CẢNH BÁO/);
});

test("prepareBody: lay branch_id tu goc co cau to chuc (data_type 6) va dien cho ban ghi thieu", async () => {
  const body = { dictionary: [{ dictionary_type: 6 }, { dictionary_type: 6, branch_id: "KEEP" }] };
  const readDict = async (t) => (t === 6 ? [{ organization_unit_id: "CHILD", parent_id: "R" }, { organization_unit_id: "ROOT-ID" }] : []);
  const { body: b, notes } = await prepareBody(DICT, body, readDict);
  assert.equal(b.dictionary[0].branch_id, "ROOT-ID");
  assert.equal(b.dictionary[1].branch_id, "KEEP", "khong ghi de branch_id co san");
  assert.equal(body.dictionary[0].branch_id, undefined, "khong sua body goc");
  assert.match(notes.join(" "), /1 bản ghi/);
});

test("prepareBody: dictionary dung branch cache o lan sau va ghi ro branch nao", async () => {
  let calls = 0;
  const { body: b, notes } = await prepareBody(DICT, { dictionary: [{ unit_name: "A" }] }, async () => { calls++; return []; });
  assert.equal(b.dictionary[0].branch_id, "ROOT-ID");
  assert.equal(calls, 0);
  assert.match(notes.join(" "), /branch_id=ROOT-ID/);
});

test("prepareBody (I13): chung tu thieu branch_id va khong co AMISKT_BRANCH_ID -> TU CHOI, khong doan", async () => {
  await assert.rejects(() => prepareBody(VOUCHER, { voucher: [{ refno: "A" }] }, async () => assert.fail("khong duoc doc de doan")), /thiếu branch_id/);
  await assert.rejects(() => prepareBody("/asp/v1/save", { voucher: [{ refno: "A" }] }, async () => assert.fail("khong duoc doc")), /ASP_BRANCH_ID/);
});

test("prepareBody: chung tu co branch_id san thi giu nguyen; co cau hinh thi dien", async () => {
  const keep = await prepareBody(VOUCHER, { voucher: [{ branch_id: "MINE" }] }, async () => assert.fail("khong doc"));
  assert.equal(keep.body.voucher[0].branch_id, "MINE");
  process.env.ASP_BRANCH_ID = "ASP-BR";
  try {
    const r = await prepareBody("/asp/v1/save", { voucher: [{ a: 1 }, { branch_id: "X" }] }, async () => assert.fail("khong doc"));
    assert.equal(r.body.voucher[0].branch_id, "ASP-BR");
    assert.equal(r.body.voucher[1].branch_id, "X");
    assert.match(r.notes.join(" "), /ASP-BR/);
  } finally { delete process.env.ASP_BRANCH_ID; }
});

test("isAmisktWrite: khong phan biet hoa thuong, dau / cuoi, co ASP save", () => {
  assert.ok(isAmisktWrite("AMISKT", "/AMISKT/V1/SAVE"));
  assert.ok(isAmisktWrite("AMISKT", "/amiskt/v1/save/"));
  assert.ok(isAmisktWrite("AMISKT", "/amiskt/v1/Save_Dictionary/"));
  assert.ok(isAmisktWrite("ASP", "/asp/v1/save"));
  assert.ok(!isAmisktWrite("ASP", "/asp/v1/get_dictionary"));
});

test("prepareBody: dien org_company_code tu AMISKT_ORG_CODE va branch_id tu AMISKT_BRANCH_ID", async () => {
  process.env.AMISKT_ORG_CODE = "ORG1";
  process.env.AMISKT_BRANCH_ID = "BR-ENV";
  try {
    const { body: b, notes } = await prepareBody(DICT, { dictionary: [{ a: 1 }] }, async () => assert.fail("khong can doc"));
    assert.equal(b.org_company_code, "ORG1");
    assert.equal(b.dictionary[0].branch_id, "BR-ENV");
    assert.ok(notes.length >= 2);
    const keep = await prepareBody(DICT, { org_company_code: "MINE", dictionary: [] }, async () => []);
    assert.equal(keep.body.org_company_code, "MINE");
  } finally {
    delete process.env.AMISKT_ORG_CODE;
    delete process.env.AMISKT_BRANCH_ID;
  }
});

test("prepareBody: body khong phai object thi tra nguyen", async () => {
  const r = await prepareBody(DICT, null, async () => []);
  assert.equal(r.body, null);
  assert.deepEqual(r.notes, []);
});

const W = { tries: 2, waitMs: 1 };

test("verifyWrite: tim thay theo ma/ten du id khac -> verified true", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái", unit_id: "SENT-ID" }] };
  const r = await verifyWrite(DICT, body, async (dt) => (dt === 4 ? [{ unit_name: "  CÁI ", unit_id: "AMIS-NEW-ID" }] : []), W);
  assert.equal(r.verified, true);
});

test("verifyWrite: doi chieu theo ma voi danh muc doi tuong (dictionary_type 1)", async () => {
  const body = { dictionary: [{ dictionary_type: 1, account_object_code: "kh001", account_object_id: "X" }] };
  const r = await verifyWrite(DICT, body, async (dt) => (dt === 1 ? [{ account_object_code: "KH001", account_object_id: "Y" }] : []), W);
  assert.equal(r.verified, true);
});

test("verifyWrite: khong co -> verified false", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái", unit_id: "SENT-ID" }] };
  const r = await verifyWrite(DICT, body, async () => [{ unit_name: "Kg", unit_id: "OTHER" }], W);
  assert.equal(r.verified, false);
  assert.equal(r.found, 0);
  assert.equal(r.expected, 1);
});

test("verifyWrite: thieu mot trong hai ban ghi -> false 1/2", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }, { dictionary_type: 6, unit_name: "Hộp" }] };
  const r = await verifyWrite(DICT, body, async () => [{ unit_name: "cái" }], W);
  assert.equal(r.verified, false);
  assert.equal(r.found, 1);
  assert.equal(r.expected, 2);
});

test("verifyWrite: readDict tra null/undefined khong lam sap", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }] };
  const r = await verifyWrite(DICT, body, async () => null, W);
  assert.equal(r.verified, false);
});

test("verifyWrite: chung tu (save) khong tu kiem duoc, khong goi readDict", async () => {
  const r = await verifyWrite(VOUCHER, { voucher: [{}] }, async () => assert.fail("khong duoc doc"), W);
  assert.equal(r.verified, "khong_tu_kiem_duoc");
});

test("verifyWrite: loai danh muc chua ho tro -> khong_tu_kiem_duoc", async () => {
  const r = await verifyWrite(DICT, { dictionary: [{ dictionary_type: 99, foo: "x" }] }, async () => assert.fail("khong doc"), W);
  assert.equal(r.verified, "khong_tu_kiem_duoc");
  assert.deepEqual(r.skipped_dictionary_types, [99]);
});

test("verifyWrite: ban ghi da co san truoc khi ghi KHONG duoc tinh la vua ghi (snapshot)", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }] };
  const rd = async () => [{ unit_name: "Cái" }];
  const before = await snapshotBefore(DICT, body, rd);
  assert.deepEqual(before.present, [true]);
  const r = await verifyWrite(DICT, body, rd, { ...W, before });
  assert.equal(r.verified, "khong_tu_kiem_duoc");
});

test("verifyWrite: chua co truoc, co sau -> verified true; snapshot null -> khong ket luan", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }] };
  let written = false;
  const rd = async () => (written ? [{ unit_name: "Cái" }] : []);
  const before = await snapshotBefore(DICT, body, rd);
  written = true;
  assert.equal((await verifyWrite(DICT, body, rd, { ...W, before })).verified, true);
  assert.equal((await verifyWrite(DICT, body, rd, { ...W, before: null })).verified, "khong_tu_kiem_duoc");
});

test("verifyWrite: khop ma VA ten khi co ca hai (cung ma khac ten khong tinh)", async () => {
  const body = { dictionary: [{ dictionary_type: 3, inventory_item_code: "VT1", inventory_item_name: "Bút" }] };
  const bad = await verifyWrite(DICT, body, async () => [{ inventory_item_code: "VT1", inventory_item_name: "Thước" }], W);
  assert.equal(bad.verified, false);
  const ok = await verifyWrite(DICT, body, async () => [{ inventory_item_code: "vt1", inventory_item_name: "bút" }], W);
  assert.equal(ok.verified, true);
});

test("verifyWrite: doc nhieu trang (skip/take) de tim ban ghi o trang sau", async () => {
  const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cuối" }] };
  const rd = async (dt, take, skip = 0) => {
    if (skip === 0) return Array.from({ length: 1000 }, (_, i) => ({ unit_name: "U" + i }));
    if (skip === 1000) return [{ unit_name: "Cuối" }];
    return [];
  };
  assert.equal((await verifyWrite(DICT, body, rd, W)).verified, true);
});
