// Kho nhan vien cho che do may chu: moi nguoi mot ma ca nhan, mot vai tro, co han dung, khoa duoc ngay.
// Chi luu BAN BAM cua ma ca nhan. Tep hong hoac khong doc duoc => khong ai vao duoc (dong lai, khong mo ra).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { env, REPO_ROOT } from "./config.js";
import { readRolesFile, validateRoles, authorizeCall, endpointAllowed, roleAllows, roleHidesPrices, roleHidesSalary, effectiveRole, activeGrants, hasApi, isScope, ACTION_IDS, ACTION_NAMES, DEFAULT_ROLES, PermissionError, SCOPES } from "./permissions.js";
import { SentLog } from "./sent.js";
import { limitOf, limitLabel, limitCall, limitSees, limitedScopes, validLimit, LIMIT_BROKEN } from "./limits.js";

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
// Truong phan mem nay hieu. Truong la = go nham (vd "gioihan") hoac cua phien ban moi hon: co the la mot rang buoc ma ta khong thi hanh,
// nen chan dung nguoi do (xem why), khong lang le bo qua.
const KNOWN = ["id", "ten", "vai_tro", "ma_bam", "het_han", "khoa", "phien_ban", "tao_luc", "quyen_them", "gioi_han"];
export const strangeKeys = (u) => Object.keys(u).filter((k) => !KNOWN.includes(k));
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
    this.sent = new SentLog(dir);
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
  backupRoles() {
    if (!fs.existsSync(this.rolesFile)) return null;
    const f = path.join(this.dir, "vai-tro-cu", `vai-tro_${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}_${crypto.randomBytes(2).toString("hex")}.json`);
    writePrivate(f, fs.readFileSync(this.rolesFile, "utf8"));
    return f;
  }
  // Ai dang giu cac vai tro khong con trong bo moi (tinh ca nguoi da khoa: neu sau nay tao lai dung ma do, ho se vo tinh co quyen).
  static orphans(users, roles) { return users.filter((u) => !Object.prototype.hasOwnProperty.call(roles, u.vai_tro)); }
  static keepHolders(users, roles) {
    const lost = UserStore.orphans(users, roles);
    if (lost.length) throw new Error(`Vai trò còn người giữ nên chưa bỏ được: ${lost.map((u) => `${u.id} (${u.vai_tro})`).join(", ")}. Chuyển họ sang vai trò khác trước: doi-vai-tro ${lost.map((u) => u.id).join(",")} <mã vai trò>.`);
  }
  useDefaultRoles() {
    return this.update((d) => {
      UserStore.keepHolders(d.nhan_vien, DEFAULT_ROLES);
      const old = this.backupRoles();
      fs.rmSync(this.rolesFile, { force: true });
      d.vai_tro_rieng = false;
      return old;
    });
  }
  // Sua bo vai tro: kiem dung sai va nguoi dang giu TRUOC khi ghi, giu ban cu. Sai thi bo vai tro dang chay khong doi gi.
  // `fn(roles)` tra ve bo moi. `expect` = bo quan tri da xem truoc: khac di (co nguoi vua sua) thi dung lai.
  changeRoles(fn, { allowBroken = false } = {}) {
    return this.update((d) => {
      let cur = {};
      try { cur = structuredClone(d.vai_tro_rieng || fs.existsSync(this.rolesFile) ? this.rolesStrict() : DEFAULT_ROLES); } catch (e) { if (!allowBroken) throw e; }
      const next = validateRoles(fn(structuredClone(cur)));
      UserStore.keepHolders(d.nhan_vien, next);
      this.backupRoles();
      writePrivate(this.rolesFile, JSON.stringify(next, null, 2) + "\n");
      d.vai_tro_rieng = true;
      return { cu: cur, moi: next };
    });
  }
  rolesStrict() {
    if (!fs.existsSync(this.rolesFile)) throw new Error(`Không thấy tệp vai trò riêng của công ty (${this.rolesFile}).`);
    return readRolesFile(this.rolesFile);
  }
  get(id) { return this.data().nhan_vien.find((u) => u.id === id) || null; }

  // Ly do khong duoc dung he thong, hoac null neu dang hoat dong.
  why(u) {
    if (this.data().ngat_toan_bo) return "Hệ thống đang được quản trị tạm ngắt.";
    if (!u) return "Tài khoản không tồn tại.";
    if (u.khoa) return "Tài khoản đã bị khóa.";
    if (!(Date.parse(u.het_han) > Date.now())) return "Mã cá nhân đã hết hạn.";
    if (!Object.prototype.hasOwnProperty.call(this.roles(), u.vai_tro)) return "Vai trò của tài khoản không còn tồn tại.";
    if (strangeKeys(u).length) return "Bản ghi của tài khoản có trường mà phần mềm không hiểu nên tài khoản tạm bị chặn.";
    try { limitOf(u); } catch { return LIMIT_BROKEN; }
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

  static cleanName(ten) {
    ten = String(ten || "").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ").trim();
    if (!ten || ten.length > 80) throw new Error("Tên nhân viên phải có từ 1 đến 80 ký tự.");
    return ten;
  }
  add(p) { return this.addMany([p])[0]; }
  // Them ca danh sach trong mot lan ghi: sai mot dong thi khong them ai.
  addMany(list) {
    const rows = list.map(({ ten, vai_tro, het_han }) => { this.checkRole(vai_tro); return { ten: UserStore.cleanName(ten), vai_tro, het_han }; });
    return this.update((d) => rows.map(({ ten, vai_tro, het_han }) => {
      const n = d.nhan_vien.reduce((a, u) => Math.max(a, Number(/^nv(\d+)$/.exec(u.id)?.[1] || 0)), 0) + 1;
      const id = `nv${String(n).padStart(3, "0")}`;
      const code = UserStore.newCode(id);
      d.nhan_vien.push({ id, ten, vai_tro, ma_bam: sha256(code), het_han, khoa: false, phien_ban: crypto.randomInt(1, 2 ** 40), // ngau nhien: khoi phuc tep cu roi cap lai cung ma so thi phien cua nguoi cu khong khop
         tao_luc: new Date().toISOString() });
      return { id, code };
    }));
  }
  edit(id, fn) {
    return this.update((d) => {
      const u = d.nhan_vien.find((x) => x.id === id);
      if (!u) throw new Error(`Không có nhân viên "${id}".`);
      return fn(u);
    });
  }
  checkRole(r) { if (!Object.prototype.hasOwnProperty.call(this.roles(), r)) throw new Error(`Không có vai trò "${r}". Chọn một trong: ${Object.keys(this.roles()).join(", ")}.`); }
  // Doi vai tro thi bo het quyen them: quyen do cap cho cong viec cu. Gioi han kho, chi nhanh thi GIU NGUYEN (chi hep lai, khong tu mo).
  setRole(id, r) { this.checkRole(r); return this.edit(id, (u) => { const cu = u.vai_tro; u.vai_tro = r; delete u.quyen_them; return cu; }); }
  rename(id, ten) { ten = UserStore.cleanName(ten); return this.edit(id, (u) => { const cu = u.ten; u.ten = ten; return cu; }); }
  extend(id, het_han) { return this.edit(id, (u) => { const cu = u.het_han; u.het_han = het_han; return cu; }); }
  grant(id, { hanh_dong, nghiep_vu, het_han, ly_do }) {
    if (!ACTION_IDS.includes(hanh_dong)) throw new Error(`Hành động phải là một trong: ${ACTION_IDS.join(", ")}.`);
    if (!isScope(nghiep_vu)) throw new Error(`Không có nghiệp vụ "${nghiep_vu}". Xem danh sách: nghiep-vu.`);
    if (!hasApi(hanh_dong, nghiep_vu)) throw new Error(`MISA không có API để ${ACTION_NAMES[hanh_dong]} "${SCOPES[nghiep_vu]}" nên quyền này không có tác dụng.`);
    const roles = this.roles();
    return this.edit(id, (u) => {
      if (u.khoa) throw new Error(`${id} đang bị khóa. Mở khóa trước khi cấp quyền.`);
      if (!Object.prototype.hasOwnProperty.call(roles, u.vai_tro)) throw new Error(`Vai trò của ${id} không còn tồn tại.`);
      if (roleAllows(roles[u.vai_tro], hanh_dong, nghiep_vu)) throw new Error(`Vai trò "${roles[u.vai_tro].ten}" của ${id} đã có sẵn quyền này.`);
      // Don luon ban ghi het han hoac hong; cap lai cung mot quyen thi thay han.
      u.quyen_them = [...activeGrants(u).filter((g) => !(g.hanh_dong === hanh_dong && g.nghiep_vu === nghiep_vu)), { hanh_dong, nghiep_vu, cho_vai_tro: u.vai_tro, het_han, ly_do }];
    });
  }
  revoke(id, hanh_dong, nghiep_vu) {
    return this.edit(id, (u) => {
      const old = Array.isArray(u.quyen_them) ? u.quyen_them : [];
      const keep = hanh_dong ? old.filter((g) => !(g?.hanh_dong === hanh_dong && g?.nghiep_vu === nghiep_vu)) : [];
      if (keep.length === old.length) throw new Error(`${id} không có quyền thêm này. Quyền thuộc vai trò thì đổi vai trò hoặc sửa vai trò.`);
      if (keep.length) u.quyen_them = keep; else delete u.quyen_them;
      return old.filter((g) => !keep.includes(g));
    });
  }
  // Dat (g) hoac bo (null) gioi han kho, chi nhanh. `seen` = gioi han quan tri da xem truoc khi quyet: khac di (co nguoi vua sua) thi dung lai.
  setLimit(id, g, seen) {
    if (g !== null && !validLimit(g)) throw new Error("Giới hạn không hợp lệ.");
    return this.edit(id, (u) => {
      if (JSON.stringify(u.gioi_han) !== JSON.stringify(seen)) throw new Error("Giới hạn vừa bị người khác sửa. Chạy lại lệnh.");
      if (g) u.gioi_han = g; else delete u.gioi_han;
    });
  }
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
  role() { return effectiveRole(this.user(), this.store.roles()); }
  limit() { return limitOf(this.user()); }
  // Vai tro, quyen them va gioi han dang dung, de nhat ky giai thich duoc vi sao mot lenh duoc phep. Khong nem loi khi nguoi do vua bi khoa.
  tag() {
    try {
      const u = this.store.get(this.id), g = activeGrants(u);
      return { vai_tro: u.vai_tro, quyen_them: g.length ? g.map((x) => `${x.hanh_dong} ${x.nghiep_vu}`) : undefined, gioi_han: limitLabel(u) || undefined };
    } catch { return {}; }
  }
  describe() { const u = this.user(), g = limitOf(u), role = this.role(), r = g ? { ...role, ...Object.fromEntries(ACTION_IDS.map((a) => [a, limitedScopes(g, a, role[a])])) } : role; return { ten: u.ten, vai_tro: r.ten, gioi_han: g ? { ghi_chu: "Chỉ làm việc được trong phạm vi dưới đây.", kho: g.kho, chi_nhanh: g.chi_nhanh, kho_crm: g.kho_crm, nguoi_phu_trach_tren_crm: g.phu_trach, xem_ca_cong_ty: g.cho_xem?.map((s) => SCOPES[s]) } : undefined, duoc_xem: list(r, "xem"), duoc_ghi: list(r, "ghi"), duoc_xoa: list(r, "xoa"), ma_het_han: vnDay(u.het_han), quyen_them_tam_thoi: activeGrants(u).map((g) => `${ACTION_NAMES[g.hanh_dong]}: ${SCOPES[g.nghiep_vu]} (đến hết ${vnDay(g.het_han)})`) }; }
  authorize(call) { return authorizeCall(this.role(), call); }
  // null neu khong bi gioi han; nem PermissionError neu lenh ngoai pham vi (xem limitCall).
  narrow(call) { const g = this.limit(); return g && limitCall(g, { ...call, sent: () => this.store.sent.list(this.user()) }); }
  // Ghi nho chung tu vua gui (truoc khi gui). Chi goi voi ma do he thong dat.
  remember(list) { this.store.sent.add(this.user(), list); }
  canSee(ep) { const g = this.limit(); return endpointAllowed(this.role(), ep) && (!g || limitSees(g, ep)); }
  need(action, scope) { if (!roleAllows(this.role(), action, scope)) throw new PermissionError(`Vai trò "${this.role().ten}" không được dùng công cụ này: ${SCOPES[scope]}.`); if (this.limit()?.kho) throw new PermissionError("Tài khoản bị giới hạn theo kho, chi nhánh nên không dùng được công cụ này."); }
  // Cac bo loc phai ap len du lieu tra ve cho nguoi nay.
  filters(code) { const r = this.role(); return { gia: roleHidesPrices(r, code), luong: roleHidesSalary(r) }; }
}
export const vnDay = (iso) => new Date(Date.parse(iso) + 7 * 3600e3).toISOString().slice(0, 10);
const list = (r, a) => (r[a]?.includes("*") ? ["Tất cả"] : (r[a] || []).map((s) => SCOPES[s]));
