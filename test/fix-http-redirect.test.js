// request(): KHONG theo chuyen huong (3xx) de khong ro ri header xac thuc / phat lai lenh ghi.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { NO_ENV_FILE } from "./helpers.js";

process.env.MISA_ENV_FILE = NO_ENV_FILE;
const { request } = await import("../src/http.js");

function listen(handler) {
  return new Promise((resolve) => {
    const hits = [];
    const srv = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => { hits.push({ method: req.method, url: req.url, headers: req.headers, body: b }); handler(req, res); });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) }));
  });
}

for (const code of [301, 302, 303, 307, 308]) {
  test(`${code}: tra loi loi co host dich, khong goi host dich, khong lap lai`, async () => {
    const sink = await listen((q, r) => { r.statusCode = 200; r.end("{}"); });
    const src = await listen((q, r) => { r.statusCode = code; r.setHeader("Location", `${sink.url}/leak?tok=abc`); r.end(); });
    try {
      for (const method of ["GET", "POST"]) {
        const r = await request(method, `${src.url}/x`, { headers: { "X-MISA-AccessToken": "tok-abcdefgh", ClientID: "cid" }, body: method === "POST" ? { a: 1 } : undefined, retry: true });
        assert.equal(r.status, code);
        assert.match(r.data._error, /chuyển hướng/);
        assert.ok(r.data._error.includes(new URL(sink.url).host), r.data._error);
        assert.ok(!r.data._error.includes("tok=abc"), "khong lo query cua Location");
      }
      assert.equal(sink.hits.length, 0, "host dich khong duoc nhan request");
      assert.equal(src.hits.length, 2, "khong tu lap lai khi gap 3xx");
    } finally { await src.close(); await sink.close(); }
  });
}

test("3xx khong co Location: van la loi, khong crash", async () => {
  const src = await listen((q, r) => { r.statusCode = 302; r.end(); });
  try {
    const r = await request("GET", `${src.url}/x`);
    assert.equal(r.status, 302);
    assert.match(r.data._error, /không rõ/);
  } finally { await src.close(); }
});
