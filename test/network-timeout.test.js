import "./no-network.js";
import test from "node:test";
import assert from "node:assert/strict";
import { getDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import "../src/http.js";

test("cho du lau cho moi dia chi khi noi toi MISA (may chu khong co IPv6)", () => {
  assert.ok(getDefaultAutoSelectFamilyAttemptTimeout() >= 5000);
});
