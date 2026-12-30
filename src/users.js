// Kho nhan vien cho che do may chu: moi nguoi mot ma ca nhan, mot vai tro, co han dung, khoa duoc ngay.
// Chi luu BAN BAM cua ma ca nhan. Tep hong hoac khong doc duoc => khong ai vao duoc (dong lai, khong mo ra).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { env, REPO_ROOT } from "./config.js";
import { readRolesFile, authorizeCall, endpointAllowed, roleAllows, roleHidesPrices, PermissionError, SCOPES } from "./permissions.js";

export const dataDir = () => path.resolve(env("MISA_DATA_DIR", path.join(REPO_ROOT, "du-lieu")));
export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const sameHash = (a, b) => {
  const x = Buffer.from(String(a), "hex"), y = Buffer.from(String(b), "hex");
  return x.length === 32 && y.length === 32 && crypto.timingSafeEqual(x, y);
};

// Ghi tron ven: ghi tep tam cung thu muc, day xuong dia, doi ten. Quyen 0600.
export function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, file); } catch (e) {
      // Windows: tep dich dang duoc tien trinh khac doc => thu lai trong chop mat.
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

// Doc tep co nho theo dau van tay (inode, kich thuoc, thoi gian sua): khoa nhan vien co hieu luc ngay o lenh ke tiep.
function cachedReader(parse) {
  let key = null, val = null;
  return (file) => {
    let st = null;
    try { st = fs.statSync(file, { bigint: true }); } catch (e) { if (e.code !== "ENOENT") throw e; }
    const k = st ? `${file}|${st.ino}|${st.size}|${st.mtimeNs}` : `${file}|none`;
    if (k !== key) { val = parse(file, !!st); key = k; }
    return val;
  };
}

const ID_RE = /^[a-z0-9]{2,20}$/;
export const CODE_RE = /^misa_([a-z0-9]{2,20})_([A-Za-z0-9_-]{43})$/;
const EMPTY = () => ({ ngat_toan_bo: false, vai_tro_rieng: false, nhan_vien: [] });
function parseUsers(file, exists) {
  if (!exists) return EMPTY();
  const v = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!v || typeof v !== "object" || !Array.isArray(v.nhan_vien) || typeof v.ngat_toan_bo !== "boolean") throw new Error("Tệp nhân viên sai cấu trúc.");
  const seen = new Set();
  for (const u of v.nhan_vien) {
    if (!u || !ID_RE.test(u.id) || seen.has(u.id) || !/^[0-9a-f]{64}$/.test(u.ma_bam) || typeof u.vai_tro !== "string" || typeof u.khoa !== "boolean" || !Number.isInteger(u.phien_ban) || !Number.isFinite(Date.parse(u.het_han))) {
      throw new Error("Tệp nhân viên có bản ghi không hợp lệ.");
    }
    seen.add(u.id);
  }
  return v;
}

export class UserStore {
  constructor(dir = dataDir()) {
    this.dir = dir;
    this.file = path.join(dir, "nhan-vien.json");
    this.rolesFile = path.join(dir, "vai-tro.json");
    this.readUsers = cachedReader(parseUsers);
    this.readRoles = cachedReader((f) => readRolesFile(f));
  }
  data() { return this.readUsers(this.file); }
  // Cong ty da dung vai tro rieng ma tep bien mat: chan tat ca, khong am tham quay ve vai tro mau (co the rong hon).
  roles() {
    const custom = this.data().vai_tro_rieng;
    if (fs.existsSync(this.rolesFile)) { if (!custom) this.update(() => {}); } // ghi nho xuong dia ngay lan dau thay tep
    else if (custom) throw new Error(`Không thấy tệp vai trò riêng của công ty (${this.rolesFile}). Khôi phục tệp từ bản sao lưu, hoặc chạy lệnh dung-vai-tro-mau.`);
    return this.readRoles(this.rolesFile);
  }
  useDefaultRoles() {
    if (fs.existsSync(this.rolesFile)) throw new Error(`Tệp ${this.rolesFile} vẫn còn. Chuyển tệp đi nơi khác trước.`);
    this.update((d) => { d.vai_tro_rieng = false; });
  }
  get(id) { return this.data().nhan_vien.find((u) => u.id === id) || null; }

  // Ly do khong duoc dung he thong, hoac null neu dang hoat dong.
  why(u) {
    if (this.data().ngat_toan_bo) return "Hệ thống đang được quản trị tạm ngắt.";
    if (!u) return "Tài khoản không tồn tại.";
    if (u.khoa) return "Tài khoản đã bị khóa.";
    if (!(Date.parse(u.het_han) > Date.now())) return "Mã cá nhân đã hết hạn.";
    if (!Object.prototype.hasOwnProperty.call(this.roles(), u.vai_tro)) return "Vai trò của tài khoản không còn tồn tại.";
    return null;
  }

  // Kiem ma ca nhan. Tra ve ban ghi nhan vien hoac null (khong noi ro sai o dau).
  verifyCode(code) {
    const m = typeof code === "string" ? CODE_RE.exec(code.trim()) : null;
    if (!m) return null;
    const u = this.get(m[1]);
    const ok = sameHash(sha256(code.trim()), u ? u.ma_bam : sha256("khong-co-nguoi-nay"));
    return ok && u && !this.why(u) ? u : null;
  }

  // Sua kho duoi khoa tep: hai lenh quan ly chay cung luc khong ghi de len nhau.
  update(fn) {
    for (let i = 0; ; i++) {
      try { return this.updateOnce(fn); } catch (e) { if (!e.lostLock || i >= 5) throw e; }
    }
  }
  updateOnce(fn) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const lock = path.join(this.dir, ".khoa-ghi");
    const nonce = crypto.randomBytes(16).toString("hex");
    const mine = () => { try { return fs.readFileSync(lock, "utf8") === nonce; } catch { return false; } };
    let fd;
    for (let i = 0; ; i++) {
      try { fd = fs.openSync(lock, "wx", 0o600); fs.writeSync(fd, nonce); break; } catch (e) {
        if (!["EEXIST", "EPERM", "EACCES"].includes(e.code)) throw e;
        // Khoa bi bo lai (lenh truoc bi tat ngang): moi lan ghi chi mat vai phan nghin giay, nen qua 5 giay la khoa chet.
        let old = 0;
        try { old = Date.now() - fs.statSync(lock).mtimeMs; } catch { /* vua duoc go */ }
        if (old > 5000) { try { fs.renameSync(lock, `${lock}.${crypto.randomBytes(4).toString("hex")}.cu`); } catch { /* lenh khac da go */ } continue; }
        if (i > 200) throw new Error(`Không khóa được kho nhân viên (${lock}). Thử lại sau vài giây.`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
    try {
      const d = structuredClone(parseUsers(this.file, fs.existsSync(this.file)));
      d.vai_tro_rieng = !!d.vai_tro_rieng || fs.existsSync(this.rolesFile);
      const out = fn(d);
      // Khoa cua minh bi lenh khac go nham (tuong la khoa chet) => bo ket qua, lam lai tu dau tren du lieu moi nhat.
      if (!mine()) throw Object.assign(new Error("Mất khóa ghi, đang thử lại."), { lostLock: true });
      writePrivate(this.file, JSON.stringify(d, null, 2) + "\n");
      return out;
    } finally {
      fs.closeSync(fd);
      if (mine()) fs.rmSync(lock, { force: true });
    }
  }

  static newCode(id) { return `misa_${id}_${crypto.randomBytes(32).toString("base64url")}`; }

  add({ ten, vai_tro, het_han }) {
    ten = String(ten || "").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ").trim();
    if (!ten || ten.length > 80) throw new Error("Tên nhân viên phải có từ 1 đến 80 ký tự.");
    this.checkRole(vai_tro);
    return this.update((d) => {
      const n = d.nhan_vien.reduce((a, u) => Math.max(a, Number(/^nv(\d+)$/.exec(u.id)?.[1] || 0)), 0) + 1;
      const id = `nv${String(n).padStart(3, "0")}`;
      const code = UserStore.newCode(id);
      d.nhan_vien.push({ id, ten, vai_tro, ma_bam: sha256(code), het_han, khoa: false, phien_ban: 1, tao_luc: new Date().toISOString() });
      return { id, code };
    });
  }
  edit(id, fn) {
    return this.update((d) => {
      const u = d.nhan_vien.find((x) => x.id === id);
      if (!u) throw new Error(`Không có nhân viên "${id}".`);
      return fn(u);
    });
  }
  checkRole(r) { if (!Object.prototype.hasOwnProperty.call(this.roles(), r)) throw new Error(`Không có vai trò "${r}". Chọn một trong: ${Object.keys(this.roles()).join(", ")}.`); }
  setRole(id, r) { this.checkRole(r); return this.edit(id, (u) => { u.vai_tro = r; }); }
  // Khoa, cap lai ma: tang phien_ban de moi token da cap truoc do mat hieu luc.
  setLocked(id, v) { return this.edit(id, (u) => { u.khoa = v; u.phien_ban++; }); }
  reissue(id, het_han) {
    return this.edit(id, (u) => {
      const code = UserStore.newCode(id);
      u.ma_bam = sha256(code); u.phien_ban++; u.het_han = het_han;
      return code;
    });
  }
  setAllOff(v) { return this.update((d) => { d.ngat_toan_bo = v; }); }
}

// Nguoi dang goi. Moi lan kiem deu doc lai kho, nen khoa hoac doi vai tro co hieu luc giua phien.
export class Principal {
  constructor(store, id) { this.store = store; this.id = id; }
  user() {
    const u = this.store.get(this.id);
    const why = this.store.why(u);
    if (why) throw new PermissionError(why + " Liên hệ quản trị của công ty.");
    return u;
  }
  role() { return this.store.roles()[this.user().vai_tro]; }
  describe() { const u = this.user(), r = this.role(); return { ten: u.ten, vai_tro: r.ten, duoc_xem: list(r, "xem"), duoc_ghi: list(r, "ghi"), duoc_xoa: list(r, "xoa"), ma_het_han: u.het_han.slice(0, 10) }; }
  authorize(call) { return authorizeCall(this.role(), call); }
  canSee(ep) { return endpointAllowed(this.role(), ep); }
  need(action, scope) { if (!roleAllows(this.role(), action, scope)) throw new PermissionError(`Vai trò "${this.role().ten}" không được dùng công cụ này: ${SCOPES[scope]}.`); }
  hidesPrices(code) { return roleHidesPrices(this.role(), code); }
}
const list = (r, a) => (r[a]?.includes("*") ? ["Tất cả"] : (r[a] || []).map((s) => SCOPES[s]));
