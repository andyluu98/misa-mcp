// verifyWrite kiem tra som: dong ho gia (khong cho that), readDict gia (khong goi mang).
import "./no-network.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";

process.env.MISA_ENV_FILE = path.join(os.tmpdir(), "misa-mcp-test-no-such.env");
const { verifyWrite, snapshotBefore } = await import("../src/amiskt-guard.js");

const DICT = "/amiskt/v1/save_dictionary";
const unit = (n) => ({ dictionary_type: 6, unit_name: n });
const BODY = { dictionary: [unit("Cái")] };
const NEW = { present: [false] };

// Chay fn(clock) voi Date.now / setTimeout ao; tra ve { value, ms } theo gio ao.
async function virtual(fn) {
  const real = { now: Date.now, set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  let now = 1_000_000, id = 0, done = false;
  const q = new Map();
  Date.now = () => now;
  globalThis.setTimeout = (cb, ms = 0) => (q.set(++id, { at: now + Math.max(0, ms), cb }), id);
  globalThis.clearTimeout = (t) => q.delete(t);
  const t0 = now;
  const clock = { t: () => now - t0, sleep: (ms) => new Promise((r) => globalThis.setTimeout(r, ms)) };
  try {
    const p = Promise.resolve(fn(clock)).then((value) => ({ value, ms: now - t0 })).finally(() => { done = true; });
    p.catch(() => {});
    for (let i = 0; i < 10000 && !done; i++) {
      await new Promise((r) => setImmediate(r));
      if (done) break;
      const next = [...q].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) throw new Error("dong ho ao: khong con hen gio nao");
      q.delete(next[0]);
      now = Math.max(now, next[1].at);
      next[1].cb();
    }
    return await p;
  } finally {
    Date.now = real.now;
    globalThis.setTimeout = real.set;
    globalThis.clearTimeout = real.clear;
  }
}

// AMIS gia: moi ten xuat hien tu moc commit[ten]; moi lan doc mat readMs.
const amis = (clock, commit, { readMs = 0, base = [] } = {}) => {
  const calls = [];
  const rd = async () => {
    calls.push(clock.t());
    const rows = [...base, ...Object.entries(commit).filter(([, at]) => clock.t() >= at).map(([unit_name]) => ({ unit_name }))];
    if (readMs) await clock.sleep(readMs);
    return rows;
  };
  return { rd, calls };
};
const run = (commit, opt, body = BODY, before = NEW) => virtual(async (c) => {
  const a = amis(c, commit, opt);
  return { v: await verifyWrite(DICT, body, a.rd, { before }), calls: a.calls };
});

test("kiem tra som: ghi xong sau 0,3s -> xac nhan ngay lan doc dau (0,5s)", async () => {
  const { value, ms } = await run({ "Cái": 300 });
  assert.equal(value.v.verified, true);
  assert.equal(ms, 500);
  assert.equal(value.calls.length, 1);
});

test("kiem tra som: ghi xong sau 2s -> 3s; sau 12s -> 15s (khong cham hon lich cu)", async () => {
  const a = await run({ "Cái": 2000 });
  assert.equal(a.value.v.verified, true);
  assert.equal(a.ms, 3000);
  const b = await run({ "Cái": 12000 });
  assert.equal(b.value.v.verified, true);
  assert.equal(b.ms, 15000);
});

test("khong bao gio thay: du 25s nhu lich cu, 8 lan doc, thong bao dung so giay", async () => {
  const { value, ms } = await run({});
  assert.equal(value.v.verified, false);
  assert.equal(ms, 25000);
  assert.deepEqual(value.calls, [500, 1500, 3000, 5000, 10000, 15000, 20000, 25000]);
  assert.match(value.v.note, /^Sau 25 giây mới thấy 0\/1 /);
});

test("thong bao tinh ca thoi gian doc", async () => {
  const { value, ms } = await run({}, { readMs: 400 });
  assert.equal(ms, 27000); // 25s cho + 5 lan doc x 0,4s; lan doc som nam trong 5s dau
  assert.match(value.v.note, /^Sau 27 giây /);
});

test("thay mot phan o lan doc som: chi verified khi du tat ca", async () => {
  const body = { dictionary: [unit("Cái"), unit("Hộp")] };
  const before = { present: [false, false] };
  const part = await run({ "Cái": 100 }, {}, body, before);
  assert.equal(part.value.v.verified, false);
  assert.equal(part.value.v.found, 1);
  assert.equal(part.value.v.expected, 2);
  assert.equal(part.ms, 25000);
  const full = await run({ "Cái": 100, "Hộp": 4000 }, {}, body, before);
  assert.equal(full.value.v.verified, true);
  assert.equal(full.ms, 5000);
});

test("ban ghi co san truoc khi ghi khong duoc tinh o lan doc som", async () => {
  const body = { dictionary: [unit("Cái"), unit("Hộp")] };
  const base = [{ unit_name: "cái" }];
  const { value, ms } = await virtual(async (c) => {
    const a = amis(c, {}, { base });
    const before = await snapshotBefore(DICT, body, a.rd);
    assert.deepEqual(before, { present: [true, false] });
    return verifyWrite(DICT, body, a.rd, { before });
  });
  assert.equal(value.verified, false);
  assert.equal(value.found, 0);
  assert.equal(value.expected, 1);
  assert.match(value.note, /1 bản ghi đã có sẵn trước khi ghi, không tính/);
  assert.equal(ms, 25000);
});

test("lan doc som bi treo: bo qua o moc 5s, lich co ban van chay va xac nhan duoc", async () => {
  const { value, ms } = await virtual(async (c) => {
    let n = 0;
    const v = await verifyWrite(DICT, BODY, () => (n++ === 0 ? new Promise(() => {}) : Promise.resolve([{ unit_name: "Cái" }])), { before: NEW });
    return { v, n };
  });
  assert.equal(value.v.verified, true);
  assert.equal(ms, 5000);
  assert.equal(value.n, 2);
});

test("lan doc som bi loi: khong ket luan, doc lai o moc 5s; loi tiep thi nem loi nhu cu", async () => {
  const ok = await virtual(async () => {
    let n = 0;
    return verifyWrite(DICT, BODY, async () => { if (n++ === 0) throw new Error("mang"); return [{ unit_name: "Cái" }]; }, { before: NEW });
  });
  assert.equal(ok.value.verified, true);
  assert.equal(ok.ms, 5000);
  await assert.rejects(virtual(() => verifyWrite(DICT, BODY, async () => { throw new Error("mang"); }, { before: NEW })), /mang/);
});

test("moi lan doc deu treo: dung o 30s voi ghi chu 'chua kiem xong'", async () => {
  const { value, ms } = await virtual(() => verifyWrite(DICT, BODY, () => new Promise(() => {}), { before: NEW }));
  assert.equal(value.verified, false);
  assert.match(value.note, /chưa kiểm xong trong thời gian cho phép/);
  assert.equal(ms, 30000);
});

test("tuy chon cu tries/waitMs giu nguyen so lan doc; earlyMs: [] tat kiem tra som", async () => {
  const count = async (opt) => virtual(async () => {
    let n = 0;
    await verifyWrite(DICT, BODY, async () => { n++; return []; }, { before: NEW, ...opt });
    return n;
  });
  assert.equal((await count({ tries: 2, waitMs: 1 })).value, 2);
  assert.equal((await count({ tries: 0 })).value, 0);
  const off = await count({ earlyMs: [] });
  assert.equal(off.value, 5);
  assert.equal(off.ms, 25000);
});