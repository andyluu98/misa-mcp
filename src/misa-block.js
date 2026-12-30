// MISA chan theo ClientID (tai lieu "Block ket noi API", chung cho moi san pham): 30 yeu cau loi (HTTP >= 400) trong 10 giay => khoa 10, 30, 120 phut,
// lan vi pham thu 11 khoa VINH VIEN. Tra ma khong ton tai tren CRM co the la HTTP 404, nen viec kiem tung ban ghi cua mot lo co the tu lam khoa chinh minh.
// => 1) gan muc nguong thi cho; 2) MISA da bao bi khoa hoac qua luot goi thi khong goi nua toi gio MISA cho phep.
const WINDOW_MS = 10500, MAX_BAD = 20; // chua mot phan ba nguong cho phan mem khac dung chung ClientID
const MAX_MINE = 15; // may chu nhieu nguoi: mot nguoi goi loi lien tuc thi tu cho, dong nghiep van con luot
const MAX_WAIT_MS = 60000;
const PACED = /\/(amiscrm|asp|esign|wesign)\/v1\//i; // san pham chua do duoc kieu bao loi that; mo rong cho san pham khac bang cach them ten o day
const PRODUCT = /\/(amiskt|asp|amiscrm|esign|wesign|meinvoicebot|itg\/meinvoice)\//i;
const keyOf = (url) => PRODUCT.exec(String(url))?.[1].toLowerCase() || "";
const errors = new Map(); // san pham -> [{ t: thoi diem loi, ai }]
const flying = new Map(); // san pham -> [ai]: lenh dang chay, co the se loi nen tinh nhu loi. Khong tinh thi goi cung luc 30 lenh la vuot nguong
const stops = new Map(); // san pham hoac duong dan -> { until, message }

const pathOf = (url) => { try { return new URL(url).pathname.toLowerCase(); } catch { return String(url); } };
const field = (d, k) => (d && typeof d === "object" ? Object.entries(d).find(([x]) => x.toLowerCase() === k)?.[1] : undefined);
export function resetBlocks() { errors.clear(); flying.clear(); stops.clear(); }

// null = goi duoc. Nguoc lai: du lieu loi, KHONG goi mang. Co the cho toi khi so loi trong 10 giay giam.
// ai = khoa cua nguoi goi ("" = may ca nhan). Goi duoc thi sau do PHAI goi afterCall (da gui) hoac cancelCall (khong gui nua).
export async function beforeCall(url, sleep, ai = "") {
  const key = keyOf(url), until = Date.now() + MAX_WAIT_MS;
  for (;;) {
    const now = Date.now();
    for (const k of [key, pathOf(url)]) { // kiem lai sau moi lan cho: lenh khac co the vua bi MISA bao dung
      const s = stops.get(k);
      if (s && s.until > now) return { _error: `${s.message} Thử lại sau ${Math.ceil((s.until - now) / 1000)} giây. Lệnh KHÔNG được gửi.`, _rate_limited: true, retry_after: Math.ceil((s.until - now) / 1000) };
      if (s) stops.delete(k);
    }
    if (!PACED.test(url)) return null;
    const l = (errors.get(key) || []).filter((x) => now - x.t < WINDOW_MS), f = flying.get(key) || [];
    errors.set(key, l);
    const full = (a, b, max) => a.length + b.length >= max && (a.length >= max ? a[a.length - max].t + WINDOW_MS - now + 20 : 50); // con lenh dang chay thi hoi lai ngay khi xong
    const wait = full(l, f, MAX_BAD) || (ai && full(l.filter((x) => x.ai === ai), f.filter((x) => x === ai), MAX_MINE));
    if (!wait) { flying.set(key, [...f, ai]); return null; }
    if (now > until) return { _error: "Có quá nhiều yêu cầu lỗi gần đây nên phải chờ để MISA không khóa mã kết nối của công ty. Thử lại sau 15 giây. Lệnh KHÔNG được gửi.", _rate_limited: true, retry_after: 15 };
    await sleep(wait);
  }
}
export function cancelCall(url, ai = "") {
  const f = flying.get(keyOf(url)), i = f ? f.indexOf(ai) : -1;
  if (i >= 0) f.splice(i, 1);
}
// Ghi nhan ket qua. Tra ve true neu MISA bao dung lai (khong duoc tu thu lai).
export function afterCall(url, status, data, ai = "") {
  const key = keyOf(url);
  cancelCall(url, ai);
  if (!key) return false;
  if (status >= 400 && PACED.test(url)) errors.set(key, [...(errors.get(key) || []), { t: Date.now(), ai }]);
  const code = String(field(data, "errorcode") ?? "").toLowerCase();
  if (!["toomanyrequests", "keyblocked", "keypermanentlyblocked"].includes(code)) return false;
  const at = Date.parse(field(data, code === "toomanyrequests" ? "retryat" : "unblockat")), soon = Date.now() + 1000;
  const until = Math.max(soon, Number.isFinite(at) ? at : Date.now() + 60000);
  if (code === "toomanyrequests") stops.set(pathOf(url), { until: Math.min(until, Date.now() + 120000), message: "MISA báo quá giới hạn lượt gọi trong 60 giây." });
  else stops.set(key, { until: Math.min(until, Date.now() + 130 * 60000), message: code === "keyblocked" ? "MISA đang TẠM KHÓA mã kết nối của ứng dụng vì có quá nhiều yêu cầu lỗi." : "MISA báo mã kết nối của ứng dụng đã bị KHÓA VĨNH VIỄN. Quản trị liên hệ MISA để mở." });
  return true;
}
