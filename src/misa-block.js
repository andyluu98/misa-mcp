// MISA chan theo ClientID (tai lieu "Block ket noi API", chung cho moi san pham): 30 yeu cau loi (HTTP >= 400) trong 10 giay => khoa 10, 30, 120 phut,
// lan vi pham thu 11 khoa VINH VIEN. Tra ma khong ton tai tren CRM co the la HTTP 404, nen viec kiem tung ban ghi cua mot lo co the tu lam khoa chinh minh.
// => 1) gan muc nguong thi cho; 2) MISA da bao bi khoa hoac qua luot goi thi khong goi nua toi gio MISA cho phep.
const WINDOW_MS = 10500, MAX_BAD = 20; // chua mot phan ba nguong cho phan mem khac dung chung ClientID
const PACED = /\/(amiscrm|asp)\/v1\//i; // san pham chua do duoc kieu bao loi that; mo rong cho san pham khac bang cach them ten o day
const PRODUCT = /\/(amiskt|asp|amiscrm|esign|wesign|meinvoicebot|itg\/meinvoice)\//i;
const keyOf = (url) => PRODUCT.exec(String(url))?.[1].toLowerCase() || "";
const errors = new Map(); // san pham -> [thoi diem loi]
const stops = new Map(); // san pham hoac duong dan -> { until, message }

const pathOf = (url) => { try { return new URL(url).pathname.toLowerCase(); } catch { return String(url); } };
const field = (d, k) => (d && typeof d === "object" ? Object.entries(d).find(([x]) => x.toLowerCase() === k)?.[1] : undefined);
export function resetBlocks() { errors.clear(); stops.clear(); }

// null = goi duoc. Nguoc lai: du lieu loi, KHONG goi mang. Co the cho toi khi so loi trong 10 giay giam.
export async function beforeCall(url, sleep) {
  const key = keyOf(url), now = Date.now();
  for (const k of [key, pathOf(url)]) {
    const s = stops.get(k);
    if (s && s.until > now) return { _error: `${s.message} Thử lại sau ${Math.ceil((s.until - now) / 1000)} giây. Lệnh KHÔNG được gửi.`, _rate_limited: true, retry_after: Math.ceil((s.until - now) / 1000) };
    if (s) stops.delete(k);
  }
  if (!PACED.test(url)) return null;
  for (;;) {
    const l = (errors.get(key) || []).filter((t) => Date.now() - t < WINDOW_MS);
    errors.set(key, l);
    if (l.length < MAX_BAD) return null;
    await sleep(l[0] + WINDOW_MS - Date.now() + 20);
  }
}
// Ghi nhan ket qua. Tra ve true neu MISA bao dung lai (khong duoc tu thu lai).
export function afterCall(url, status, data) {
  const key = keyOf(url);
  if (!key) return false;
  if (status >= 400 && PACED.test(url)) errors.set(key, [...(errors.get(key) || []), Date.now()]);
  const code = String(field(data, "errorcode") ?? "").toLowerCase();
  if (!["toomanyrequests", "keyblocked", "keypermanentlyblocked"].includes(code)) return false;
  const at = Date.parse(field(data, code === "toomanyrequests" ? "retryat" : "unblockat")), soon = Date.now() + 1000;
  const until = Math.max(soon, Number.isFinite(at) ? at : Date.now() + 60000);
  if (code === "toomanyrequests") stops.set(pathOf(url), { until: Math.min(until, Date.now() + 120000), message: "MISA báo quá giới hạn lượt gọi trong 60 giây." });
  else stops.set(key, { until: Math.min(until, Date.now() + 130 * 60000), message: code === "keyblocked" ? "MISA đang TẠM KHÓA mã kết nối của ứng dụng vì có quá nhiều yêu cầu lỗi." : "MISA báo mã kết nối của ứng dụng đã bị KHÓA VĨNH VIỄN. Quản trị liên hệ MISA để mở." });
  return true;
}
