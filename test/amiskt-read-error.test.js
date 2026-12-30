// Loi khi doc danh muc AMIS khong duoc hieu la "danh muc trong" (truoc day dan toi bao nham "da ghi thanh cong").
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startMcp } from "./helpers.js";
import { prepareBody, verifyWrite } from "../src/amiskt-guard.js";

const DICT = "/amiskt/v1/save_dictionary";
let reads = [];
let n = 0;
const server = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    let r = { Success: true, Data: "queued" };
    if (/token$/.test(req.url)) r = { Success: true, Data: JSON.stringify({ access_token: "stub-token-value-1234567890" }) };
    if (/get_dictionary$/.test(req.url)) r = reads[Math.min(n++, reads.length - 1)];
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(r));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
let w;
before(async () => {
  w = await startMcp({ MISA_ALLOW_WRITE: "1", MISA_BASE_URL: `http://127.0.0.1:${server.address().port}`, AMISKT_CLIENT_ID: "cid-test-123456", AMISKT_ACCESS_CODE: "code-test-123456", AMISKT_BRANCH_ID: "BR-1" });
});
after(async () => { await w?.close(); server.close(); });

const LOI = { Success: false, ErrorMessage: "Hệ thống đang bận", Data: null };
const CO = { Success: true, Data: JSON.stringify([{ unit_name: "Cái", unit_id: "CU" }]) };
const RONG = { Success: true, Data: null };
async function ghi(seq) {
  reads = seq;
  n = 0;
  const args = { product: "AMISKT", method: "POST", path: DICT, body: { dictionary: [{ dictionary_type: 6, unit_name: "Cái", inactive: false, state: 1 }] } };
  const pv = await w.call("misa_call", args);
  assert.equal(pv.needs_confirmation, true, JSON.stringify(pv).slice(0, 300));
  return (await w.call("misa_call", { ...args, confirm_token: pv.confirm_code })).verification;
}

test("doc truoc khi ghi bi MISA bao loi, ban ghi von da co san -> KHONG duoc bao da ghi thanh cong", async () => {
  const v = await ghi([LOI, CO]);
  assert.notEqual(v.verified, true, JSON.stringify(v));
  assert.equal(v.verified, "khong_tu_kiem_duoc");
});

test("danh muc trong that su (Success true, Data null) roi ban ghi xuat hien -> verified true", async () => {
  assert.equal((await ghi([RONG, CO])).verified, true);
});

const body = { dictionary: [{ dictionary_type: 6, unit_name: "Cái" }] };
const W = { tries: 3, waitMs: 5, earlyMs: [], before: { present: [false] } };

test("doc lai loi nhat thoi roi thay ban ghi -> verified true", async () => {
  let k = 0;
  const r = await verifyWrite(DICT, body, async () => { if (++k < 3) throw new Error("ban"); return [{ unit_name: "cái" }]; }, W);
  assert.equal(r.verified, true);
});

test("lan doc cuoi van loi -> bao loi, khong ket luan 'khong thay ban ghi'", async () => {
  await assert.rejects(() => verifyWrite(DICT, body, async () => { throw new Error("MISA loi"); }, W), /MISA loi/);
});

test("doan branch_id gap loi doc -> van cho xem truoc, kem canh bao neu ly do", async () => {
  const cu = process.env.AMISKT_BRANCH_ID;
  delete process.env.AMISKT_BRANCH_ID;
  try {
    const { notes } = await prepareBody(DICT, body, async () => { throw new Error("MISA loi"); });
    assert.ok(notes.some((x) => /CẢNH BÁO: không tìm được branch_id \(MISA loi\)/.test(x)), notes.join("|"));
  } finally { if (cu !== undefined) process.env.AMISKT_BRANCH_ID = cu; }
});
