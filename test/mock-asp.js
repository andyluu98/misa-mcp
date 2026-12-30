// MISA ASP gia lap bam tai lieu ASP.json: 6 danh muc, 19 loai chung tu, xoa de nghi, ton kho. Tham so ngoai tai lieu => InvalidParam.
import fs from "node:fs";
import { CN1, CN2, A, B, C, ORG, ton, g } from "./limits-fixture.js";
const S = JSON.parse(fs.readFileSync(new URL("../src/asp-schema.json", import.meta.url), "utf8"));
const TYPES = Object.values(S.vouchers).map((v) => v.voucher_type);
export const P = {};
export function resetP() {
  const kho = (k, cn) => ({ stock_id: k.id, stock_code: k.ma, stock_name: k.ten, branch_id: cn.id, inactive: false, state: 1 });
  Object.assign(P, { sent: [], deleted: [], string: false, hits: [], extra: {}, dict: {
    1: [{ account_object_id: g(80), account_object_code: "KH1", account_object_name: "Khách", account_object_type: 0, branch_id: CN1.id }],
    2: [["VT1", 0], ["VT2", 0], ["DV1", 2]].map(([ma, t], i) => ({ inventory_item_id: g(70 + i), inventory_item_code: ma, inventory_item_name: ma, inventory_item_type: t, unit_id: g(60), unit_name: "Cái", branch_id: CN1.id })),
    3: [kho(A, CN1), kho(B, CN1), kho(C, CN2)], 4: [{ unit_id: g(60), unit_name: "Cái", inactive: false, branch_id: CN1.id }],
    5: [{ account_id: g(50), account_number: "1111", account_name: "Tiền mặt", parent_id: g(49) }], 6: ORG,
  }, balance: [ton(A, CN1, "VT1", 5), ton(B, CN1, "VT1", 6), ton(C, CN2, "VT2", 777)] });
}
resetP();
const low = (v) => String(v ?? "").toLowerCase();
const ok = (d) => ({ json: { Success: true, ErrorCode: "", ErrorMessage: "", Data: P.string && Array.isArray(d) ? JSON.stringify(d) : d } });
const bad = (m, code = "InvalidParam", status = 200) => ({ status, json: { Success: false, ErrorCode: code, ErrorMessage: m, Data: null } });
export function mockAsp(req, text) {
  const p = new URL(req.url, "http://x").pathname, b = text ? JSON.parse(text) : {};
  P.hits.push({ method: req.method, path: p, body: b });
  if (!req.headers.clientid) return bad("ClientID", "InvalidClient", 401);
  if (p === "/asp/v1/token") return b.access_code === "BI-MAT-asp-987654" && b.org_company_code ? ok({ access_token: "asp-token-gia-lap-0123456789", expired_time: new Date(Date.now() + 12 * 3600e3).toISOString().slice(0, 19) }) : bad("access_code", "InvalidParam", 400);
  if (P.expire) { P.expire--; return bad("Token không hợp lệ", "InvalidAccessToken"); }
  if (req.headers["x-misa-accesstoken"] !== "asp-token-gia-lap-0123456789" || !/json/.test(req.headers["content-type"])) return bad("token", "InvalidToken", 401);
  const only = (keys) => Object.keys(b).filter((k) => !keys.includes(k)).join(), page = (l) => ok(l.slice(Number(b.skip || 0), Number(b.skip || 0) + Math.min(Number(b.take || 1000), 1000)));
  if (p === "/asp/v1/get_dictionary" && req.method === "POST") { const x = only(["data_type", "skip", "take", "last_sync_time", "org_company_code"]); return x ? bad(x) : P.dict[b.data_type] ? page(P.dict[b.data_type]) : bad("data_type"); }
  if (!b.org_company_code) return bad("org_company_code");
  if (p === "/asp/v1/get_list_inventory_balance" && req.method === "POST") return Number(b.take) > 100 ? bad("take") : page(P.balance.filter((r) => (!b.stock_id || low(r.stock_id) === low(b.stock_id)) && (!b.branch_id || low(r.organization_unit_id) === low(b.branch_id))));
  if (!Array.isArray(b.voucher) || !b.voucher.length || !b.voucher.every((v) => TYPES.includes(Number(v.voucher_type)) && v.org_refid)) return bad("voucher");
  if (p === "/asp/v1/save" && req.method === "POST") { P.sent.push(b); return ok("Hệ thống đã ghi nhận yêu cầu đồng bộ vào hàng đợi."); }
  if (p === "/asp/v1/delete" && req.method === "DELETE") { P.deleted.push(b); return { json: { Success: true, ErrorCode: "", ErrorMessage: "" } }; }
  return bad("route", "NotFound", 404);
}
