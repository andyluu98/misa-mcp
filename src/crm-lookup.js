// Doc y cau tra loi "khong tim thay" cua AMIS CRM khi tra theo ma. Tai lieu khong noi dang nao: danh sach rong, null, doi tuong rong, success=false hay HTTP 404.
// Danh sach rong kem success=true thi tin ngay. Cac dang con lai trung voi dang loi, nen phai DOI CHUNG tren chinh CRM do, moi lan ghi mot lan:
//   1. tra mot ma ngau nhien chac chan khong co => day la dang "khong tim thay" cua CRM nay;
//   2. tra mot ma dang co (lay tu danh sach) => phai thay dung ban ghi, neu khong thi CRM dang loi hoac thieu quyen;
//   3. cau tra loi cua ma can kiem phai giong het dang o buoc 1.
// Loi quyen, loi mang, loi may chu, qua gioi han goi: luon la chua biet, khong bao gio doi chung.
import crypto from "node:crypto";
import { looksLikeTokenError } from "./http.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const scalar = (v) => ["string", "number"].includes(typeof v) && v !== "";
const blank = (o) => isObj(o) && Object.values(o).every((v) => v === null || v === undefined || v === "" || v === 0 || v === false || (Array.isArray(v) && !v.length));
const REFUSED = /toomanyrequests|keyblocked|keypermanentlyblocked|forbidden|denied|permission|không có quyền|khong co quyen|chưa được cấp quyền/i;

// x = { rows, trong, http, d } tu ham doc CRM. "trong" | "co" | "la" (co the la khong tim thay) | "loi"
export function lookupKind(x) {
  if (x.trong) return "trong";
  if (![200, 400, 404, 422].includes(x.http)) return "loi";
  const d = x.d;
  if (isObj(d) && (d._error || d._rate_limited)) return "loi";
  if (looksLikeTokenError(x.http, d) || REFUSED.test(JSON.stringify(d ?? "").slice(0, 4000))) return "loi";
  if (isObj(d) && "_raw" in d && x.http !== 404) return "loi"; // trang HTML, chuoi la
  if (x.rows?.length) return x.rows.every(blank) ? "la" : "co";
  return "la";
}
// Dau van tay cua cau tra loi: bo ma vua hoi, bo thoi gian va ma truy vet.
function shape(x, code) {
  const c = String(code).toLowerCase(), walk = (v) => {
    if (typeof v === "string") return v.toLowerCase().split(c).join("#");
    if (Array.isArray(v)) return v.map(walk);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => !/time|date|trace|request_?id|session/i.test(k)).map(([k, y]) => [k, walk(y)]));
    return v;
  };
  return JSON.stringify([x.http, walk(x.d)]);
}

// get(duong dan, tham so) doc CRM. Tra ve ham absent(x, ma): true khi CRM noi chac chan khong co ma do. Doi chung chi chay khi can va chay mot lan.
export function absence(get, list, field) {
  let probe;
  const pick = (r) => (isObj(r) ? Object.entries(r).find(([k, v]) => k.toLowerCase() === field && scalar(v))?.[1] : undefined);
  const learn = async () => {
    const ma = `KT${crypto.randomBytes(10).toString("hex").toUpperCase()}`, none = await get(`${list}/code`, { code: ma });
    if (lookupKind(none) !== "la") return null;
    let trong = 0;
    for (const page of [1, 0]) {
      const l = await get(list, { page, pageSize: 10 });
      if (l.trong) { trong++; continue; }
      const co = (l.rows || []).map(pick).find((v) => v !== undefined);
      if (co === undefined) {
        if (page === 1) continue;
        return trong === 1 && lookupKind(l) === "la" ? shape(none, ma) : null; // trang 1 rong, CRM khong co trang 0
      }
      const hit = await get(`${list}/code`, { code: String(co) });
      return lookupKind(hit) === "co" && hit.rows.some((r) => String(pick(r)) === String(co)) ? shape(none, ma) : null;
    }
    return trong === 2 ? shape(none, ma) : null; // CRM chua co ban ghi nao thuoc loai nay
  };
  return async (x, code) => {
    const kind = lookupKind(x);
    if (kind !== "la") return kind === "trong";
    probe ??= learn();
    const want = await probe;
    return want !== null && shape(x, code) === want;
  };
}
