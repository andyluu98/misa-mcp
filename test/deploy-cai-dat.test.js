// Chay THAT cai-dat-vps.sh, misa-quan-ly, misa-kiem-tra-vps tren mot "may" gia: duong dan he thong doi sang thu muc tam,
// lenh he thong (systemctl, runuser, ss, caddy, apt...) la ban gia. Dich vu la http-server.js that, nghe cong that tren 127.0.0.1.
// Khong kiem duoc: quyen tep, systemd, Caddy, ufw that (can may Ubuntu).
// Mat 1 den 2 phut tren Windows. Chay tung may: node --test --test-name-pattern "ban moi hong" test/deploy-cai-dat.test.js
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { spawn } from "node:child_process";
import { ROOT } from "./helpers.js";

const WIN = process.platform === "win32";
const BASH = WIN ? ["C:/Program Files/Git/bin/bash.exe", `${process.env.LOCALAPPDATA}/Programs/Git/bin/bash.exe`].find((f) => fs.existsSync(f)) : "/bin/bash";
const skip = !BASH || !fs.existsSync(BASH) ? "khong co bash" : process.getuid?.() === 0 ? "http-server.js khong chay bang root" : false;
const fwd = (p) => p.replace(/\\/g, "/");

const GIA = {
  id: `if [ "$1" = -u ]; then shift; [ $# -gt 0 ] || { echo 0; exit; }; n="$(grep -nxF "$1" "$GOC/tt/nguoi" | cut -d: -f1)"; [ -n "$n" ] && echo $((900+n)); else grep -qxF "$1" "$GOC/tt/nguoi"; fi`,
  useradd: `echo "\${@: -1}" >> "$GOC/tt/nguoi"`,
  // Khong doi duoc chu va quyen tep tren may thu: chi tao thu muc, chep tep; quyen yeu cau duoc ghi lai de kiem.
  install: `echo "install $*" >> "$GOC/tt/quyen"; D=0; a=(); while [ $# -gt 0 ]; do case "$1" in -o|-g|-m) shift 2;; -d) D=1; shift;; *) a+=("$1"); shift;; esac; done; if [ $D = 1 ]; then mkdir -p "\${a[@]}"; else cp "\${a[@]}"; fi`,
  chmod: `echo "chmod $*" >> "$GOC/tt/quyen"`,
  chown: `echo "chown $*" >> "$GOC/tt/quyen"`,
  runuser: `u="$2"; shift 3; grep -qxF "$u" "$GOC/tt/nguoi" || { echo "runuser: user $u does not exist" >&2; exit 1; }
if [ "$1" = test ]; then case "$3" in "$GOC/etc/$u/"*|"$GOC/var/lib/$u"|"$GOC/var/lib/$u/"*) exit 0;; esac; grep -qsxF "$u $3" "$GOC/tt/ho"; exit; fi
echo "$u $*" >> "$GOC/tt/runuser"; [ "$1 $2" = "env -i" ] || exit 99; shift 2; exec env -i SYSTEMROOT="$SYSTEMROOT" "$@"`,
  systemctl: `echo "$*" >> "$GOC/tt/systemctl"
T="$GOC/tt"; NOW=0; a=()
if [ "$1" = show ]; then [ "$2" = -p ] && cat "$T/\${@: -1}.pid" 2>/dev/null; exit 0; fi
for x in "$@"; do case "$x" in --now) NOW=1;; -*) ;; *) a+=("$x");; esac; done
chay() { if [ "$1" = misa-mcp ] || [[ "$1" = misa-mcp-* && "$1" != *khoi-dong-lai* ]]; then [ -f "$T/$1.pid" ] && kill -0 "$(cat "$T/$1.pid")" 2>/dev/null; else [ -f "$T/$1.chay" ]; fi; }
tat() { if [ -f "$T/$1.pid" ]; then kill "$(cat "$T/$1.pid")" 2>/dev/null; for _ in $(/usr/bin/seq 50); do chay "$1" || break; /usr/bin/sleep 0.1; done; rm -f "$T/$1.pid"; fi; rm -f "$T/$1.chay"; }
bat() {
  if [ "$1" = caddy ]; then [ ! -f "$T/caddy-hong" ] || return 1; cp "$GOC/etc/caddy/Caddyfile" "$T/caddy.dang-chay"; touch "$T/caddy.chay"; return; fi
  if [[ "$1" = misa-mcp* && "$1" != *khoi-dong-lai* ]]; then
    f="$GOC/etc/systemd/system/$1.service"; [ -f "$f" ] || return 5
    mapfile -t e < <(sed -n 's/^Environment=//p' "$f"); x="$(sed -n 's/^ExecStart=//p' "$f")"
    grep -qxF "$(sed -n 's/^User=//p' "$f")" "$T/nguoi" || return 1
    cd "$GOC"; env -i SYSTEMROOT="$SYSTEMROOT" PATH=/usr/bin:/bin MISA_BASE_URL=http://127.0.0.1:1 "\${e[@]}" "$NODE_THAT" "\${x#* }" >> "$T/$1.log" 2>&1 < /dev/null &
    echo $! > "$T/$1.pid"
  else touch "$T/$1.chay"; fi
}
l="\${a[0]}"; r=0
for u in "\${a[@]:1}"; do u="\${u%.service}"; case "$l" in
  is-active) chay "$u" || r=3;; is-enabled) [ -f "$T/$u.bat" ] || r=1;;
  enable) touch "$T/$u.bat"; [ $NOW = 0 ] || bat "$u";; disable) rm -f "$T/$u.bat"; [ $NOW = 0 ] || tat "$u";;
  restart) if [ "$u" = caddy ]; then rm -f "$T/caddy.chay"; else tat "$u"; fi; bat "$u" || r=1;; start) bat "$u" || r=1;; stop) tat "$u";;
  reload|reload-or-restart) bat "$u" || r=1;; try-restart) if chay "$u"; then tat "$u"; bat "$u" || r=1; fi;;
esac; done; exit $r`,
  ss: `for f in "$GOC"/tt/misa-mcp*.pid; do [ -f "$f" ] && kill -0 "$(cat "$f")" 2>/dev/null || continue; u="$(basename "$f" .pid)"; p="$(sed -n 's/^MISA_PORT=//p' "$GOC/etc/$u/misa.env" | tail -1)"; case "$* " in *"sport = :$p "*|"-ltnH ") echo "LISTEN 0 511 127.0.0.1:$p 0.0.0.0:*";; esac; done
while read -r p; do case "$* " in *"sport = :$p "*) echo "LISTEN 0 1 0.0.0.0:$p 0.0.0.0:*";; esac; done < "$GOC/tt/cong-ban"`,
  // Dong vai Caddy: chuyen yeu cau https toi cong ghi trong cau hinh Caddy DANG CHAY, giu tieu de Host.
  curl: `u="\${@: -1}"; case "$u" in http://127.0.0.1:*) exec "$CURL_THAT" --noproxy '*' "$@";; https://*/mcp) ;; *) exit 7;; esac
d="\${u#https://}"; d="\${d%/mcp}"; p="$(awk -v d="$d {" '$0==d{t=1} t&&/reverse_proxy/{sub(/.*:/,"",$2); print $2; exit}' "$GOC/tt/caddy.dang-chay")"
[ -n "$p" ] || { printf 000; exit 6; }; exec "$CURL_THAT" --noproxy '*' -s -o /dev/null -w '%{http_code}' -X POST -H "Host: $d" "http://127.0.0.1:$p/mcp"`,
  caddy: `[ ! -f "$GOC/tt/caddy-sai" ]`,
  ps: `u="$(basename "$(grep -lx "\${@: -1}" "$GOC"/tt/misa-mcp*.pid)" .pid)"; id -u "$u"`,
  sleep: `[ "$1" = 10 ] && echo "ngu 10" >> "$GOC/tt/systemctl" || exec /usr/bin/sleep 0.2`,
  getent: `echo "root:x:0:0:root:$GOC/root:/bin/bash"`,
  sshd: `[ "$1" = -T ] && printf 'port 22\\npasswordauthentication no\\n'; exit 0`,
  ufw: `[ "$1" = status ] && echo "Status: active"; exit 0`,
  df: `printf 'Use%%\\n 20%%\\n'`,
  ...Object.fromEntries(["apt-get", "npm", "find", "journalctl", "fail2ban-client", "gpg"].map((x) => [x, "exit 0"])),
  "dpkg-query": "exit 1",
};
const A = "misa.congty.vn", B = "misa-b.congty.vn", C = "misa-c.congty.vn";
const dat = (r) => { assert.equal(r.ma, 0, r.all); return r; };
const hong = (r, re) => { assert.notEqual(r.ma, 0, r.all); assert.match(r.err, re); return r; };

// Mot "may" gia. Goi trong describe: tu dung truoc, don sau.
function may(chuanBi) {
  let GOC, NEN; // thu muc goc gia; cong goc thay cho 8790
  const g = (...p) => path.join(GOC, ...p);
  const doc = (...p) => fs.readFileSync(g(...p), "utf8");
  const co = (...p) => fs.existsSync(g(...p));
  const ghi = (p, t, mode) => { fs.mkdirSync(path.dirname(g(p)), { recursive: true }); fs.writeFileSync(g(p), t, { mode }); };
  // Chi doi duong dan he thong va dai cong; phan con lai cua script giu nguyen.
  const doi = (t) => t.replace(/(?<![\w./}])\/(etc|opt|var|run|usr\/local|usr\/share|usr\/bin\/node)(?=[/\s"'}]|$)/gm, (_, x) => `${GOC}/${x}`)
    .replace(/\b(8790|8791|8890)\b/g, (x) => String(NEN + Number(x) - 8790));

  // Ban ma nguon "vua tai ve". sua: { ten tep trong src: ham sua noi dung }
  function nguon(ten, sua = {}) {
    fs.cpSync(path.join(ROOT, "src"), g(ten, "src"), { recursive: true });
    for (const f of ["package.json", "package-lock.json", "LICENSE", ".env.example"]) fs.copyFileSync(path.join(ROOT, f), g(ten, f));
    for (const f of ["cai-dat-vps.sh", "kiem-tra-vps.sh", "Caddyfile.mau"]) ghi(`${ten}/trien-khai/${f}`, doi(fs.readFileSync(path.join(ROOT, "trien-khai", f), "utf8").replace(/\r/g, "")));
    ghi(`${ten}/src/ban.txt`, ten);
    for (const [f, fn] of Object.entries(sua)) ghi(`${ten}/src/${f}`, fn(doc(ten, "src", f)));
  }
  const sh = (cmd, { input = "", env = {} } = {}) => new Promise((ok, bad) => {
    const p = spawn(BASH, ["-c", `export PATH="$(cd "$GOC/gia" && pwd):$PATH"; ${cmd}`], { cwd: GOC, timeout: 120e3, env: { ...process.env, GOC, NODE_THAT: fwd(process.execPath), CURL_THAT: WIN ? "/mingw64/bin/curl" : "/usr/bin/curl", SUDO_USER: "quantri", ...env } });
    let out = "", err = "";
    p.stdout.setEncoding("utf8").on("data", (t) => (out += t)); p.stderr.setEncoding("utf8").on("data", (t) => (err += t));
    p.on("error", bad).on("close", (ma) => ok({ ma, out, err, all: out + err }));
    p.stdin.on("error", () => {}).end(input);
  });
  const cai = (thamSo, ten = "moi1") => sh(`bash "$GOC/${ten}/trien-khai/cai-dat-vps.sh" ${thamSo}`);
  const ql = (thamSo, o) => sh(`misa-quan-ly ${thamSo}`, o);
  const pid = (dv) => (co("tt", `${dv}.pid`) ? doc("tt", `${dv}.pid`).trim() : null);
  const cong = (dv) => Number(/^MISA_PORT=(\d+)$/m.exec(doc("etc", dv, "misa.env"))[1]);
  const ban = () => doc("opt/misa-mcp/src/ban.txt");
  const khoe = (dv) => new Promise((ok) => http.get(`http://127.0.0.1:${cong(dv)}/healthz`, { agent: false }, (r) => { r.resume(); ok(r.statusCode); }).on("error", () => ok(0)));
  // Goi /mcp nhu di qua Caddy: tieu de Host la ten mien.
  const mcp = (dv, host, ma) => new Promise((ok, bad) => {
    const r = http.request({ host: "127.0.0.1", port: cong(dv), path: "/mcp", method: "POST", agent: false, headers: { Host: host, "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${ma}` } }, (x) => { x.resume(); ok(x.statusCode); });
    r.on("error", bad); r.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
  });
  const chup = () => JSON.stringify(["etc", "opt", "usr/local/bin"].flatMap((d) => fs.readdirSync(g(d), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => { const p = path.join(f.parentPath ?? f.path, f.name); return [path.relative(GOC, p), fs.statSync(p).mtimeMs, fs.readFileSync(p, "utf8")]; })));
  // Them mot nguoi, tra ma ca nhan.
  const them = async (congTy, vaiTro = "thu-kho") => /misa_nv\d+_\S+/.exec(dat(await ql(`${congTy ? `--cong-ty ${congTy} ` : ""}them "Tran Thi ${congTy || "A"}" --vai-tro ${vaiTro}`)).out)[0];
  const m = { g, doc, co, ghi, nguon, sh, cai, ql, pid, cong, ban, khoe, mcp, chup, them, get GOC() { return GOC; }, get NEN() { return NEN; } };
  before(async () => {
    fs.mkdirSync(path.join(ROOT, "tmp"), { recursive: true }); // trong kho ma de tim duoc node_modules; tmp/ khong vao git
    GOC = fwd(fs.mkdtempSync(path.join(ROOT, "tmp", "deploy-")));
    const trong = (p) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(false)).listen(p, "127.0.0.1", () => s.close(() => ok(true))); });
    for (NEN = 20000 + Math.floor(Math.random() * 20000); ; NEN += 7) if ((await Promise.all([0, 1, 2, 3, 4].map((i) => trong(NEN + i)))).every(Boolean)) break;
    for (const [k, v] of Object.entries(GIA)) ghi(`gia/${k}`, `#!/bin/bash\n${v}\n`, 0o755);
    // misa-quan-ly va misa-kiem-tra-vps goi theo ten.
    for (const x of ["misa-quan-ly", "misa-kiem-tra-vps"]) ghi(`gia/${x}`, `#!/bin/bash\nexec bash "$GOC/usr/local/bin/${x}" "$@"\n`, 0o755);
    ghi("usr/bin/node", `#!/bin/bash\nexec "${fwd(process.execPath)}" "$@"\n`, 0o755);
    for (const d of ["root", "opt", "run", "usr/local/bin", "usr/share/keyrings", "var/lib", "var/log", "etc/caddy", "etc/systemd/system", "etc/fail2ban/jail.d", "etc/apt/apt.conf.d", "etc/apt/sources.list.d", "etc/ssh/sshd_config.d"]) fs.mkdirSync(g(d), { recursive: true });
    ghi("tt/nguoi", "root\n"); ghi("tt/cong-ban", ""); ghi("tt/runuser", ""); ghi("tt/systemctl", "");
    ghi("etc/os-release", 'ID=ubuntu\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04"\n');
    nguon("moi1"); nguon("moi2");
    await chuanBi?.(m);
  });
  after(async () => {
    if (!GOC) return;
    await sh('for f in "$GOC"/tt/misa-mcp*.pid; do [ -f "$f" ] && systemctl stop "$(basename "$f" .pid)"; done; true');
    fs.rmSync(GOC, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // thu muc tam cua chinh bai test nay
  });
  return m;
}
const haiCongTy = async (m) => { dat(await m.cai(A)); m.maA = await m.them(); dat(await m.cai(`${B} --cong-ty congtyb`)); m.maB = await m.them("congtyb"); };

// Bon "may" chay song song cho nhanh; trong mot may cac buoc noi tiep nhau.
describe("cai dat nhieu cong ty tren mot may", { concurrency: true, skip }, () => {
  describe("cai, nang cap, them cong ty, chon cong ty", { concurrency: 1 }, () => {
    const M = may(), { g, doc, co, ghi, cai, ql, cong, ban, khoe, mcp, chup } = M;
    test("tham so sai: bao loi, khong dung gi toi may", async () => {
      const truoc = chup();
      for (const [t, re] of [["", /tên miền/], ["MISA.congty.vn", /tên miền/], [`${A} ${B}`, /Thừa tham số/], [`${A} --cong-ty`, /thiếu mã/], [`${A} --cong-ty ""`, /thiếu mã/], [`${A} --cong-ty CongTyB`, /chữ thường/], [`${A} --cong-ty ../x`, /chữ thường/],
        [`${A} --cong-ty a-b`, /chữ thường/], [`${A} --cong-ty "a b"`, /chữ thường/], [`${A} --cong-ty côngty`, /chữ thường/], [`${A} --cong-ty a`, /chữ thường/], [`${A} --cong-ty ${"x".repeat(21)}`, /chữ thường/], [`${A} --cong-ty bb --cong-ty cc`, /một lần/], [`${A} --congty b`, /Không có tùy chọn/]]) hong(await cai(t), re);
      assert.equal(chup(), truoc);
      assert.equal(doc("tt/nguoi"), "root\n");
    });

    test("cai lan dau: ngan mac dinh giu nguyen ten, cong, duong dan cu", async () => {
      const r = dat(await cai(A));
      assert.match(r.out, /sudo misa-quan-ly them/);
      const env = doc("etc/misa-mcp/misa.env");
      assert.match(env, new RegExp(`^MISA_PUBLIC_URL=https://${A}$`, "m"));
      assert.equal(cong("misa-mcp"), M.NEN);
      assert.equal(await khoe("misa-mcp"), 200);
      // Caddyfile cho mot cong ty khong doi so voi ban truoc: dong danh dau + tep mau thay ten mien.
      assert.equal(doc("etc/caddy/Caddyfile"), "# Tep nay do cai-dat-vps.sh cua misa-mcp tao, chay lai script se ghi de.\n" + doc("moi1/trien-khai/Caddyfile.mau").replace(/^misa\.congty\.vn/m, A));
      const nv = dat(await ql('them "Nguyen Van A" --vai-tro ke-toan-vien'));
      assert.equal(nv.err, ""); // mot cong ty: chay nhu cu, khong them dong nao
      M.maA = /misa_nv001_\S+/.exec(nv.out)[0];
      assert.match(nv.out, new RegExp(`https://${A}/mcp`));
      assert.equal(await mcp("misa-mcp", A, M.maA), 200);
      assert.match(dat(await ql("lich-su-quyen")).out, /người làm: quantri/);
      assert.match((await ql("tro-giup | head -3")).out, /CHỌN CÔNG TY/);
    });

    test("nang cap may cai bang ban truoc (tep cau hinh do nguoi quan tri sua tay): giu cau hinh, nhan vien, khong hoi gi them", async () => {
      // Don vi dich vu cua ban truoc khong co MISA_DATA_DIR; misa.env duoc sua bang nano, co chu thich cuoi dong.
      ghi("etc/systemd/system/misa-mcp.service", doc("etc/systemd/system/misa-mcp.service").replace(/^Environment=MISA_DATA_DIR.*\n/m, ""));
      ghi("etc/misa-mcp/misa.env", doc("etc/misa-mcp/misa.env").replace("AMISKT_CLIENT_ID=", 'AMISKT_CLIENT_ID="cid # a"').replace(/^(MISA_PUBLIC_URL=.*)$/m, "$1   # dia chi"));
      ghi("opt/misa-mcp/src/ban.txt", "cu");
      const env = doc("etc/misa-mcp/misa.env"), nv = doc("var/lib/misa-mcp/nhan-vien.json"), cd = doc("etc/caddy/Caddyfile");
      ghi("tt/systemctl", "");
      dat(await cai(A));
      assert.equal(doc("etc/misa-mcp/misa.env"), env);
      assert.equal(doc("var/lib/misa-mcp/nhan-vien.json"), nv);
      assert.equal(doc("etc/caddy/Caddyfile"), cd);
      assert.doesNotMatch(doc("tt/systemctl"), /caddy$(?<!is-active.*)(?<!enable.*)|ngu 10/m); // khong doi gi thi khong dung toi Caddy
      assert.equal(ban(), "moi1");
      assert.equal(doc("opt/misa-mcp.cu/src/ban.txt"), "cu");
      assert.ok(!co("opt/misa-mcp.moi"));
      assert.equal(await mcp("misa-mcp", A, M.maA), 200);
    });

    test("them cong ty thu hai: ngan rieng, tu chon cong trong, cong ty dau khong doi", async () => {
      ghi("tt/cong-ban", `${M.NEN + 1}\n`); // cong ke tiep dang co chuong trinh khac dung
      const envA = doc("etc/misa-mcp/misa.env");
      hong(await cai(`${A} --cong-ty congtyb`), /đang thuộc công ty mặc định/);
      const r = dat(await cai(`${B} --cong-ty congtyb`));
      assert.match(r.out, /misa-quan-ly --cong-ty congtyb them/);
      assert.equal(doc("etc/misa-mcp/misa.env"), envA);
      assert.equal(cong("misa-mcp-congtyb"), M.NEN + 2);
      assert.match(doc("etc/misa-mcp-congtyb/misa.env"), /^MISA_DATA_DIR=.*\/var\/lib\/misa-mcp-congtyb$/m);
      const u = doc("etc/systemd/system/misa-mcp-congtyb.service");
      for (const re of [/^User=misa-mcp-congtyb$/m, /^Group=misa-mcp-congtyb$/m, /^ReadWritePaths=\S+\/misa-mcp-congtyb$/m, /^MemoryMax=768M$/m, /^MISA_ENV_FILE|^Environment=MISA_ENV_FILE=\S+misa-mcp-congtyb\/misa\.env$/m]) assert.match(u, re);
      assert.match(doc("etc/systemd/system/misa-mcp-khoi-dong-lai.service"), /try-restart misa-mcp\.service misa-mcp-congtyb\.service$/m);
      const c = doc("etc/caddy/Caddyfile");
      assert.equal(c.match(/reverse_proxy/g).length, 2);
      assert.equal(c.match(/^\{$/gm).length, 1); // khoi cau hinh chung chi mot lan
      assert.equal(doc("tt/caddy.dang-chay"), c);
      assert.equal(await khoe("misa-mcp"), 200);
      M.maB = /misa_nv001_\S+/.exec(dat(await ql('--cong-ty congtyb them "Tran Thi B" --vai-tro thu-kho')).out)[0];
      const q = doc("tt/quyen");
      for (const d of ["misa-mcp", "misa-mcp-congtyb"]) for (const x of [`install -d -m 0750 -o root -g ${d} ${M.GOC}/etc/${d}`, `install -d -m 0700 -o ${d} -g ${d} ${M.GOC}/var/lib/${d}`, `chown root:${d} ${M.GOC}/etc/${d}/misa.env`, `chmod 0640 ${M.GOC}/etc/${d}/misa.env`]) assert.ok(q.includes(`${x}\n`), x);
      // Hai cong ty deu co nv001: ma cua cong ty nay khong dung duoc o cong ty kia.
      assert.equal(await mcp("misa-mcp-congtyb", B, M.maB), 200);
      assert.equal(await mcp("misa-mcp-congtyb", B, M.maA), 401);
      assert.equal(await mcp("misa-mcp", A, M.maB), 401);
      assert.equal(await mcp("misa-mcp", B, M.maB), 421); // Caddy co tro nham cong thi dich vu cung tu choi
    });

    test("misa-quan-ly khi co hai cong ty: khong ghi ro cong ty thi tu choi, khong lam gi", async () => {
      const nvA = doc("var/lib/misa-mcp/nhan-vien.json"), nvB = doc("var/lib/misa-mcp-congtyb/nhan-vien.json");
      for (const t of ["khoa nv001", "ds", "ngat-tat-ca", "kiem-tra"]) { const r = hong(await ql(t), /cần ghi rõ công ty/); assert.equal(r.out, ""); assert.match(r.err, new RegExp(`mac-dinh +${A}[^]*congtyb +${B}`)); }
      hong(await ql("khoa nv001 --cong-ty congtyb"), /ngay sau misa-quan-ly/);
      hong(await ql("--cong-ty congtyb --cong-ty mac-dinh khoa nv001"), /một lần/);
      hong(await ql("--cong-ty congtyc khoa nv001"), /không có công ty "congtyc"/);
      hong(await ql("--cong-ty"), /thiếu mã/); hong(await ql('--cong-ty "" khoa nv001'), /thiếu mã/); hong(await ql("--cong-ty=../x khoa nv001"), /không có công ty/);
      assert.equal(doc("var/lib/misa-mcp/nhan-vien.json"), nvA);
      assert.equal(doc("var/lib/misa-mcp-congtyb/nhan-vien.json"), nvB);
      assert.match(dat(await ql("cong-ty")).out, new RegExp(`mac-dinh +${A} +đang phục vụ[^]*congtyb +${B} +đang phục vụ`));
      dat(await ql("tro-giup"));
      // Bien con sot trong phien lam viec khong chuyen lenh sang cong ty khac.
      const r = dat(await ql("--cong-ty congtyb khoa nv001", { env: { MISA_DATA_DIR: g("var/lib/misa-mcp"), MISA_ENV_FILE: g("etc/misa-mcp/misa.env") } }));
      assert.match(r.err, /\[Công ty: congtyb, misa-b\.congty\.vn\]/);
      assert.equal(doc("var/lib/misa-mcp/nhan-vien.json"), nvA);
      dat(await ql("--cong-ty congtyb mo-khoa nv001"));
      assert.match(doc("tt/runuser").trim().split("\n").at(-1), /^misa-mcp-congtyb /);
    });

    test("lenh xuat ra tep: stdout sach, ten cong ty o stderr", async () => {
      const v = dat(await ql("--cong-ty congtyb xuat-vai-tro"));
      assert.ok(JSON.parse(v.out)["ke-toan-vien"]);
      assert.match(v.err, /congtyb/);
      const t = dat(await ql("--cong-ty=congtyb them-tu-tep", { input: "Le Van C,thu-kho,\n" }));
      assert.match(t.out, /^ma_nhan_vien,ho_ten/);
      assert.equal(t.out.trim().split(/\r?\n/).length, 2);
      assert.doesNotMatch(doc("var/lib/misa-mcp/nhan-vien.json"), /Le Van C/);
    });

    test("quen --cong-ty hoac ghi ten mien cua cong ty khac: tu choi truoc khi thay doi", async () => {
      const truoc = chup();
      hong(await cai(C), /nhiều công ty, cần ghi rõ --cong-ty/);
      hong(await cai(B), /thuộc công ty congtyb. Chạy lại kèm: --cong-ty congtyb/);
      hong(await cai(`${B} --cong-ty congtyc`), /đang thuộc công ty congtyb/);
      hong(await cai(`${B} --cong-ty mac-dinh`), /đang thuộc công ty congtyb/);
      assert.equal(chup(), truoc);
    });

    test("chay lai cho tung cong ty: khong doi cong, cau hinh, Caddy", async () => {
      const cu = ["etc/misa-mcp/misa.env", "etc/misa-mcp-congtyb/misa.env", "etc/caddy/Caddyfile"].map((f) => doc(f));
      ghi("tt/cong-ban", "");
      dat(await cai(A)); dat(await cai(`--cong-ty congtyb ${B}`));
      assert.deepEqual(["etc/misa-mcp/misa.env", "etc/misa-mcp-congtyb/misa.env", "etc/caddy/Caddyfile"].map((f) => doc(f)), cu);
      assert.deepEqual([await khoe("misa-mcp"), await khoe("misa-mcp-congtyb")], [200, 200]);
    });
  });
  describe("ban moi hong, Caddy hong", { concurrency: 1 }, () => {
    const M = may(haiCongTy), { g, doc, co, ghi, nguon, cai, pid, ban, khoe, mcp } = M;
    test("ban moi khong doc duoc du lieu cua mot cong ty: khong thay gi, khong ai bi khoi dong lai", async () => {
      const truoc = [pid("misa-mcp"), pid("misa-mcp-congtyb"), doc("etc/caddy/Caddyfile"), doc("etc/misa-mcp-congtyb/misa.env")];
      // Du lieu cua cong ty A (khong phai cong ty dang cai) khong hop voi ban moi: (1) loi khi doc, (2) chet ngay luc nap ma van thoat ma 0.
      const loi = 'if (!/congtyb/.test(dataDir())) throw new Error("ban moi khong doc duoc");';
      nguon("moi3", { "admin.js": (t) => t.replace("const { o, cmd, a } = parse(argv);", `${loi}\n  $&`) });
      nguon("moi4", { "admin.js": (t) => t.replace("export function run(argv", `${loi}\n$&`) });
      for (const b of ["moi3", "moi4"]) {
        assert.match(doc(b, "src/admin.js"), /ban moi khong doc duoc/);
        hong(await cai(`misa-b2.congty.vn --cong-ty congtyb`, b), /của công ty mặc định[^]*không bị thay/);
        assert.equal(ban(), "moi1");
        assert.deepEqual([pid("misa-mcp"), pid("misa-mcp-congtyb"), doc("etc/caddy/Caddyfile"), doc("etc/misa-mcp-congtyb/misa.env")], truoc);
      }
      assert.deepEqual([await khoe("misa-mcp"), await khoe("misa-mcp-congtyb")], [200, 200]);
    });

    test("ban moi khong khoi dong duoc: tu quay ve ban truoc, cong ty khac khong bi dung toi", async () => {
      const chet = (dk) => ({ "http-server.js": (t) => t.replace("export function serverConfig() {", `export function serverConfig() {\n  if (${dk}) throw new Error("ban moi hong");`) });
      // Hong ngay o cong ty dang cai: cong ty A giu nguyen tien trinh.
      nguon("moi5", chet('process.env.NODE_ENV === "production" && /congtyb/.test(process.env.MISA_DATA_DIR)'));
      const pA = pid("misa-mcp");
      hong(await cai(`${B} --cong-ty congtyb`, "moi5"), /tự quay về bản trước/);
      assert.equal(pid("misa-mcp"), pA);
      assert.equal(ban(), "moi1"); assert.equal(doc("opt/misa-mcp.hong/src/ban.txt"), "moi5");
      assert.deepEqual([await khoe("misa-mcp"), await khoe("misa-mcp-congtyb")], [200, 200]);
      // Hong o cong ty A khi dang cai cho B: ca hai quay ve ban truoc va chay lai.
      nguon("moi6", chet('process.env.NODE_ENV === "production" && !/congtyb/.test(process.env.MISA_DATA_DIR)'));
      hong(await cai(`${B} --cong-ty congtyb`, "moi6"), /của công ty mặc định \(mac-dinh\) không khởi động được với bản mới/);
      assert.equal(ban(), "moi1");
      assert.deepEqual([await khoe("misa-mcp"), await khoe("misa-mcp-congtyb")], [200, 200]);
      // Them cong ty moi bang ban hong: cong ty moi bi dung han, hai cong ty cu khong bi dung toi.
      nguon("moi7", chet('process.env.NODE_ENV === "production" && /congtyc/.test(process.env.MISA_DATA_DIR)'));
      const p2 = [pid("misa-mcp"), pid("misa-mcp-congtyb")], cd = doc("etc/caddy/Caddyfile");
      hong(await cai(`${C} --cong-ty congtyc`, "moi7"), /tự quay về bản trước/);
      assert.deepEqual([pid("misa-mcp"), pid("misa-mcp-congtyb"), pid("misa-mcp-congtyc")], [...p2, null]);
      assert.equal(doc("etc/caddy/Caddyfile"), cd);
    });

    test("Caddy: cau hinh sai thi giu cau hinh cu; khong nhan luc nap thi tra lai", async () => {
      const cd = doc("etc/caddy/Caddyfile"), pA = pid("misa-mcp"), envB = doc("etc/misa-mcp-congtyb/misa.env");
      ghi("tt/caddy-sai", "");
      hong(await cai("misa-b2.congty.vn --cong-ty congtyb"), /không hợp lệ\. Cấu hình đang chạy được giữ nguyên/);
      assert.equal(doc("etc/caddy/Caddyfile"), cd); assert.equal(doc("etc/misa-mcp-congtyb/misa.env"), envB); assert.equal(pid("misa-mcp"), pA);
      fs.rmSync(g("tt/caddy-sai"));
      ghi("tt/caddy-hong", "");
      hong(await cai(`${C} --cong-ty congtyc`), /đã trả lại cấu hình cũ/);
      assert.equal(doc("etc/caddy/Caddyfile"), cd); assert.equal(doc("tt/caddy.dang-chay"), cd);
      fs.rmSync(g("tt/caddy-hong"));
      assert.equal(await khoe("misa-mcp"), 200);
      // Trang web cua nguoi khac: dung lai.
      ghi("etc/caddy/Caddyfile", "trang-khac.vn {\n}\n");
      hong(await cai(A), /trang web khác/);
      assert.equal(doc("etc/caddy/Caddyfile"), "trang-khac.vn {\n}\n");
      ghi("etc/caddy/Caddyfile", cd);
      // Doi ten mien cua mot cong ty: chi khoi cua cong ty do doi; co 10 giay de dung lai.
      ghi("tt/systemctl", "");
      assert.match(dat(await cai("misa-b2.congty.vn --cong-ty congtyb")).out, /SẼ ĐỔI tên miền của công ty congtyb từ misa-b\.congty\.vn sang misa-b2/);
      assert.match(doc("tt/systemctl"), /^ngu 10$/m);
      assert.equal(await mcp("misa-mcp-congtyb", "misa-b2.congty.vn", M.maB), 200);
      assert.match(doc("etc/caddy/Caddyfile"), /^misa\.congty\.vn \{[^]*^misa-b2\.congty\.vn \{/m);
    });
  });
  describe("ngung phuc vu, khoi phuc, tu kiem tra", { concurrency: 1 }, () => {
    const M = may(async (m) => { await haiCongTy(m); dat(await m.cai(`${C} --cong-ty congtyc`)); }), { doc, co, ghi, sh, cai, ql, pid, cong, ban, khoe, mcp } = M;
    test("ngung phuc vu mot cong ty: giu du lieu, khong tu bat lai khi cap nhat cong ty khac; bat lai bang script", async () => {
      await sh("systemctl disable --now misa-mcp-congtyc");
      dat(await cai(A, "moi2"));
      assert.equal(ban(), "moi2");
      assert.equal(pid("misa-mcp-congtyc"), null);
      assert.doesNotMatch(doc("etc/caddy/Caddyfile"), /misa-c\.congty\.vn/);
      assert.ok(co("etc/misa-mcp-congtyc/misa.env") && co("var/lib/misa-mcp-congtyc"));
      assert.match((await ql("cong-ty")).out, /congtyc +misa-c\.congty\.vn +đã ngừng/);
      assert.equal(await khoe("misa-mcp-congtyb"), 200);
      const p = cong("misa-mcp-congtyc");
      dat(await cai(`${C} --cong-ty congtyc`, "moi2"));
      assert.equal(cong("misa-mcp-congtyc"), p);
      assert.match(doc("etc/caddy/Caddyfile"), /^misa-c\.congty\.vn \{$/m);
      await sh("systemctl disable --now misa-mcp-congtyc"); dat(await cai(A, "moi2"));
    });

    test("khoi phuc tu may khac: cong trung va duong dan sai duoc sua, khong cham cong ty kia", async () => {
      const envA = doc("etc/misa-mcp/misa.env");
      ghi("etc/misa-mcp-congtyb/misa.env", doc("etc/misa-mcp-congtyb/misa.env").replace(/^MISA_PORT=.*/m, `MISA_PORT=${M.NEN}`).replace(/^MISA_DATA_DIR=.*/m, `MISA_DATA_DIR=${M.GOC}/var/lib/misa-mcp`));
      assert.match((await sh("misa-kiem-tra-vps")).out, /CHƯA ĐẠT +Cổng nội bộ \d+ bị dùng cho hai công ty/);
      dat(await cai(`${B} --cong-ty congtyb`, "moi2"));
      assert.notEqual(cong("misa-mcp-congtyb"), M.NEN);
      assert.match(doc("etc/misa-mcp-congtyb/misa.env"), /^MISA_DATA_DIR=.*misa-mcp-congtyb$/m);
      assert.equal(doc("etc/misa-mcp/misa.env"), envA);
      assert.deepEqual([await mcp("misa-mcp", A, M.maA), await mcp("misa-mcp-congtyb", B, M.maB), await mcp("misa-mcp-congtyb", B, M.maA)], [200, 200, 401]);
    });

    test("misa-kiem-tra-vps: kiem moi cong ty, bao tep ho, ma MISA dung chung, ten mien trung", async () => {
      const r = await sh("misa-kiem-tra-vps");
      const o = r.out;
      assert.match(o, /-- Công ty mac-dinh \(misa\.congty\.vn\)/); assert.match(o, /-- Công ty congtyb \(misa-b\.congty\.vn\)/);
      for (const re of [/ĐẠT +Không truy cập được tệp của công ty khác/g, /ĐẠT +Cổng nội bộ \d+ chỉ nghe trong máy/g, /ĐẠT +https:\/\/\S+\/mcp chạy HTTPS/g, /ĐẠT +Dịch vụ chạy bằng tài khoản riêng/g]) assert.ok(o.match(re)?.length >= 2, `${re}\n${r.all}`);
      assert.match(o, /LƯU Ý +Công ty đã ngừng phục vụ/);
      assert.doesNotMatch(o, /CHƯA ĐẠT/);
      // Dich vu cua cong ty B doc duoc tep cau hinh cua A.
      ghi("tt/ho", `misa-mcp-congtyb ${M.GOC}/etc/misa-mcp/misa.env\n`);
      const sao = doc("etc/misa-mcp-congtyb/misa.env"), a = doc("etc/misa-mcp/misa.env");
      ghi("etc/misa-mcp/misa.env", a.replace(/^AMISKT_ACCESS_CODE=.*/m, "AMISKT_ACCESS_CODE=bi-mat-dung-chung"));
      ghi("etc/misa-mcp-congtyb/misa.env", sao.replace(/^AMISKT_ACCESS_CODE=.*/m, "AMISKT_ACCESS_CODE=bi-mat-dung-chung").replace(B, A));
      const x = await sh("misa-kiem-tra-vps");
      assert.notEqual(x.ma, 0);
      assert.match(x.out, /CHƯA ĐẠT +Tài khoản của công ty congtyb truy cập được \S+misa\.env của công ty mac-dinh/);
      assert.match(x.out, /CHƯA ĐẠT +AMISKT_ACCESS_CODE của công ty congtyb trùng/);
      assert.match(x.out, /CHƯA ĐẠT +Tên miền misa\.congty\.vn bị dùng cho hai công ty/);
      assert.doesNotMatch(x.all, /bi-mat-dung-chung/);
      ghi("tt/ho", ""); ghi("etc/misa-mcp/misa.env", a); ghi("etc/misa-mcp-congtyb/misa.env", sao);
    });

    test("khoi dong lai hang tuan: ap dung moi cong ty dang phuc vu, bo qua cong ty da ngung", async () => {
      const p = [pid("misa-mcp"), pid("misa-mcp-congtyb")];
      dat(await sh(`systemctl ${/systemctl (try-restart .*)/.exec(doc("etc/systemd/system/misa-mcp-khoi-dong-lai.service"))[1]}`));
      assert.notEqual(pid("misa-mcp"), p[0]); assert.notEqual(pid("misa-mcp-congtyb"), p[1]); assert.equal(pid("misa-mcp-congtyc"), null);
    });
  });
  describe("may moi, cong ty dau tien da co ma rieng", { concurrency: 1 }, () => {
    const M = may(), { co, cai, ql } = M;
    test("mot cong ty duy nhat: khong can --cong-ty du co ma rieng; ten mien khac thi phai ghi ro", async () => {
      dat(await cai(`${B} --cong-ty 0101234567`));
      assert.ok(!co("etc/misa-mcp"));
      assert.equal(dat(await ql("ds")).err, "");
      hong(await cai(A), /cần ghi rõ --cong-ty/);
    });
  });
});
