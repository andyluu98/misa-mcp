#!/usr/bin/env bash
# Cài MISA MCP lên VPS Ubuntu 22.04 hoặc 24.04 (máy mới, dành riêng cho việc này).
# Chạy từ thư mục mã nguồn:  sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
# Chạy lại được nhiều lần: giữ nguyên tệp cấu hình, danh sách nhân viên và nhật ký đang có.
set -euo pipefail
umask 022

DOMAIN="${1:-}"
APP=/opt/misa-mcp
ETC=/etc/misa-mcp
DATA=/var/lib/misa-mcp
USR=misa-mcp
PORT=8790
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say() { printf '\n== %s\n' "$*"; }
die() { printf 'LỖI: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo."
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$ ]] || die "Thiếu hoặc sai tên miền. Ví dụ: sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn"
. /etc/os-release
[ "${ID:-}" = ubuntu ] && [[ "${VERSION_ID:-}" =~ ^(22|24)\.04$ ]] || die "Script này chỉ hỗ trợ Ubuntu 22.04 và 24.04 (máy đang là ${PRETTY_NAME:-không rõ})."
[ -f "$SRC/src/http-server.js" ] || die "Không thấy mã nguồn. Chạy script từ thư mục misa-mcp đã tải về."
[ "$SRC" != "$APP" ] || die "Đặt mã nguồn ở thư mục khác $APP rồi chạy lại."

# Không đụng vào máy đang có trang web khác.
# Dòng đầu tệp Caddyfile do script này tạo. Tệp khác dòng này là của người dùng: không bao giờ ghi đè.
MARK="# Tep nay do cai-dat-vps.sh cua misa-mcp tao, chay lai script se ghi de."
# Tệp mẫu nguyên vẹn đi kèm gói Caddy (so bằng mã băm của gói) thì được thay.
caddyfile_goc() {
  local m
  m="$(dpkg-query -W -f='${Conffiles}\n' caddy 2>/dev/null | awk '$1=="/etc/caddy/Caddyfile"{print $2}')"
  [ -n "$m" ] && [ "$(md5sum < /etc/caddy/Caddyfile | cut -d' ' -f1)" = "$m" ]
}
if [ -s /etc/caddy/Caddyfile ] && [ "$(head -1 /etc/caddy/Caddyfile)" != "$MARK" ] && ! caddyfile_goc; then
  die "Máy này đã có trang web khác chạy bằng Caddy. Hãy dùng VPS riêng, hoặc tự thêm phần cấu hình trong trien-khai/Caddyfile.mau."
fi
for p in 80 443; do
  if [ -n "$(ss -ltnHp "sport = :$p" | grep -v caddy || true)" ]; then die "Cổng $p đang được chương trình khác dùng. Hãy dùng VPS riêng cho MISA MCP."; fi
done

say "1/7 Cập nhật hệ thống và cài gói nền"
export DEBIAN_FRONTEND=noninteractive
# Ubuntu mới cài thường đang tự cập nhật và giữ khóa: chờ tối đa 5 phút thay vì báo lỗi.
apt_cho() { apt-get -o DPkg::Lock::Timeout=300 "$@"; }
apt_cho update -q
apt_cho install -yq ca-certificates curl gnupg ufw fail2ban python3-systemd unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https

say "2/7 Cài Node.js 22 và Caddy từ kho chính thức"
if [ ! -x /usr/bin/node ] || [ "$(/usr/bin/node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt_cho update -q
  apt_cho install -yq nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt_cho update -q
  apt_cho install -yq caddy
fi

say "3/7 Tạo tài khoản riêng và chép chương trình"
id "$USR" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$USR"
install -d -m 0750 -o root -g "$USR" "$ETC"
install -d -m 0700 -o "$USR" -g "$USR" "$DATA"
# Dựng trọn bộ bản mới (mã nguồn và thư viện) ở thư mục riêng, thử xong mới thay: hỏng giữa chừng thì bản đang chạy còn nguyên.
# Chương trình thuộc root: dịch vụ bị chiếm cũng không tự sửa được mã của mình.
MOI="$APP.moi"; CU="$APP.cu"
rm -rf "$MOI"
install -d -m 0755 -o root -g root "$MOI"
cp -r "$SRC/src" "$MOI/src"
install -m 0644 "$SRC/package.json" "$SRC/package-lock.json" "$SRC/LICENSE" "$MOI/"
( cd "$MOI" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund ) || die "Không tải được thư viện. Kiểm tra kết nối mạng rồi chạy lại; bản đang chạy (nếu có) không bị ảnh hưởng."
chown -R root:root "$MOI" && chmod -R u=rwX,go=rX "$MOI"
if [ -f "$ETC/misa.env" ] && [ -f "$DATA/nhan-vien.json" ]; then
  ( cd / && runuser -u "$USR" -- env MISA_ENV_FILE="$ETC/misa.env" /usr/bin/node "$MOI/src/admin.js" vai-tro >/dev/null ) \
    || die "Bản mới không đọc được danh sách nhân viên hoặc vai trò hiện có (lý do ở dòng trên). Bản đang chạy không bị thay."
fi
if [ -d "$APP" ]; then
  # Chỉ giữ làm bản lùi khi bản đang chạy còn tốt; bản hỏng không được đè lên bản lùi tốt.
  if curl -fsS -m 5 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then rm -rf "$CU"; mv "$APP" "$CU"; else rm -rf "$APP.hong"; mv "$APP" "$APP.hong"; fi
fi
mv "$MOI" "$APP"

say "4/7 Tạo tệp cấu hình"
if [ ! -f "$ETC/misa.env" ]; then
  { cat "$SRC/.env.example"
    printf '\n# Chế độ máy chủ\nMISA_PUBLIC_URL=https://%s\nMISA_HOST=127.0.0.1\nMISA_PORT=%s\nMISA_DATA_DIR=%s\n' "$DOMAIN" "$PORT" "$DATA"
  } > "$ETC/misa.env"
else
  if ! grep -q "^MISA_PUBLIC_URL=https://$DOMAIN\$" "$ETC/misa.env"; then
    ( umask 077; cp "$ETC/misa.env" "$ETC/misa.env.cu-$(date +%y%m%d-%H%M%S)" )
    if grep -q '^MISA_PUBLIC_URL=' "$ETC/misa.env"; then sed -i "s|^MISA_PUBLIC_URL=.*|MISA_PUBLIC_URL=https://$DOMAIN|" "$ETC/misa.env"; else printf '\nMISA_PUBLIC_URL=https://%s\n' "$DOMAIN" >> "$ETC/misa.env"; fi
    echo "Đã đổi địa chỉ công khai sang https://$DOMAIN. Nhân viên phải gỡ connector cũ và thêm lại bằng địa chỉ mới."
  fi
fi
chown root:"$USR" "$ETC/misa.env" && chmod 0640 "$ETC/misa.env"

cat > /usr/local/bin/misa-quan-ly <<SH
#!/bin/sh
# Lệnh quản lý chạy bằng tài khoản của dịch vụ, để tệp dữ liệu luôn đúng chủ.
[ "\$(id -u)" = 0 ] || { echo "Cần chạy bằng sudo: sudo misa-quan-ly ..." >&2; exit 1; }
cd / && exec runuser -u $USR -- env MISA_ENV_FILE=$ETC/misa.env MISA_NGUOI_LAM="\${SUDO_USER:-root}" /usr/bin/node $APP/src/admin.js "\$@"
SH
chmod 0755 /usr/local/bin/misa-quan-ly
install -m 0755 "$SRC/trien-khai/kiem-tra-vps.sh" /usr/local/bin/misa-kiem-tra-vps

cat > /etc/systemd/system/misa-mcp.service <<UNIT
[Unit]
Description=MISA MCP (nhieu nguoi dung, phan quyen)
After=network-online.target
Wants=network-online.target

[Service]
User=$USR
Group=$USR
Environment=NODE_ENV=production
Environment=MISA_ENV_FILE=$ETC/misa.env
ExecStart=/usr/bin/node $APP/src/http-server.js
Restart=on-failure
RestartSec=5
UMask=0077
MemoryMax=768M
TasksMax=128
LimitNOFILE=8192
# Nhốt dịch vụ: chỉ ghi được vào thư mục dữ liệu, không nâng quyền, không thấy thư mục nhà của người khác.
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$DATA
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
CapabilityBoundingSet=
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged @resources
SystemCallErrorNumber=EPERM

[Install]
WantedBy=multi-user.target
UNIT

# Node.js được tự vá, nhưng tiến trình đang chạy vẫn dùng bản cũ: khởi động lại mỗi tuần vào sáng Chủ nhật.
cat > /etc/systemd/system/misa-mcp-khoi-dong-lai.service <<'UNIT'
[Unit]
Description=Khoi dong lai MISA MCP de dung ban va moi

[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl try-restart misa-mcp.service
UNIT
cat > /etc/systemd/system/misa-mcp-khoi-dong-lai.timer <<'UNIT'
[Unit]
Description=Khoi dong lai MISA MCP hang tuan

[Timer]
OnCalendar=Sun *-*-* 04:00:00 Asia/Ho_Chi_Minh
Persistent=true

[Install]
WantedBy=timers.target
UNIT

say "5/7 Cấu hình HTTPS tự động (Caddy)"
[ -f /etc/caddy/Caddyfile ] && cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.cu-$(date +%y%m%d-%H%M%S)"
{ echo "$MARK"; sed "s/misa\.congty\.vn/$DOMAIN/; s/127\.0\.0\.1:8790/127.0.0.1:$PORT/" "$SRC/trien-khai/Caddyfile.mau"; } > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || die "Tệp Caddyfile không hợp lệ."

say "6/7 Bảo vệ máy: tường lửa, chống dò mật khẩu, tự vá lỗi"
# Gom mọi cổng SSH đang dùng: trong cấu hình, trong ssh.socket (Ubuntu 24.04) và của chính kết nối hiện tại.
SSH_PORTS="$( {
  sshd -T 2>/dev/null | awk '$1=="port"{print $2}'
  systemctl show ssh.socket -p Listen 2>/dev/null | grep -oE ':[0-9]+ ' | tr -d ': '
  ss -tnHp state established 2>/dev/null | awk '/"sshd/{print $3}' | sed 's/.*://'
  echo 22
} | grep -E '^[0-9]+$' | sort -un || true)"
[ -n "$SSH_PORTS" ] || die "Không xác định được cổng SSH, dừng lại để không tự khóa mình ở ngoài."
for p in $SSH_PORTS; do ufw limit "$p/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null && ufw allow 443 >/dev/null
ufw default deny incoming >/dev/null && ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
cat > /etc/fail2ban/jail.d/misa-mcp.conf <<JAIL
[sshd]
enabled = true
backend = systemd
port = $(echo $SSH_PORTS | tr ' ' ',')
maxretry = 5
findtime = 10m
bantime = 1h
JAIL
systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
# Mặc định Ubuntu chỉ tự vá kho của mình; thêm kho Node.js và Caddy vì đây là hai phần tiếp xúc với Internet.
cat > /etc/apt/apt.conf.d/52misa-mcp <<'APT'
Unattended-Upgrade::Origins-Pattern {
  "site=deb.nodesource.com";
  "site=dl.cloudsmith.io";
};
APT

# Chỉ tắt đăng nhập SSH bằng mật khẩu khi nhật ký cho thấy chính tài khoản này ĐÃ vào được bằng khóa trong 30 ngày qua.
# Có tệp authorized_keys chưa đủ: khóa trong đó có thể là khóa cũ, và quản trị viên sẽ bị nhốt ở ngoài.
LOGIN_USER="${SUDO_USER:-root}"
LOGIN_HOME="$(getent passwd "$LOGIN_USER" | cut -d: -f6)"
KEY_OK=0
if [ -s "$LOGIN_HOME/.ssh/authorized_keys" ]; then
  { journalctl -t sshd -t sshd-session --since "-30 days" --no-pager 2>/dev/null || true; cat /var/log/auth.log 2>/dev/null || true; } > /run/misa-mcp-ssh.log
  grep -qE "sshd(-session)?\\[[0-9]+\\]: Accepted publickey for $LOGIN_USER from " /run/misa-mcp-ssh.log && KEY_OK=1
  rm -f /run/misa-mcp-ssh.log
fi
if [ "$KEY_OK" = 1 ]; then
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/00-misa-mcp.conf
  if sshd -t; then systemctl try-reload-or-restart ssh || true; else rm -f /etc/ssh/sshd_config.d/00-misa-mcp.conf; echo "LƯU Ý: không tắt được đăng nhập SSH bằng mật khẩu, giữ nguyên như cũ."; fi
else
  echo "LƯU Ý: chưa thấy tài khoản $LOGIN_USER đăng nhập bằng khóa SSH lần nào nên script CHƯA tắt đăng nhập bằng mật khẩu. Xem mục 'Khóa SSH' trong hướng dẫn, đăng nhập lại bằng khóa rồi chạy lại script này."
fi

say "7/7 Khởi động dịch vụ"
systemctl daemon-reload
systemctl enable -q misa-mcp
systemctl enable -q --now misa-mcp-khoi-dong-lai.timer
systemctl restart misa-mcp
systemctl enable -q caddy; systemctl restart caddy
CHAY=0
for _ in $(seq 20); do curl -fsS -m 3 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && { CHAY=1; break; }; sleep 1; done
[ "$CHAY" = 1 ] || { journalctl -u misa-mcp -n 20 --no-pager; [ -d "$CU" ] && echo "Quay về bản trước: sudo mv $APP $APP.loi && sudo mv $CU $APP && sudo systemctl restart misa-mcp"; die "Dịch vụ không khởi động được, xem thông báo ở trên."; }

cat <<DONE

Đã cài xong. Việc cần làm tiếp:
  1. Điền mã kết nối MISA:        sudo nano $ETC/misa.env
     rồi khởi động lại:           sudo systemctl restart misa-mcp
     và thử kết nối MISA:         sudo misa-quan-ly thu-ket-noi
  2. Thêm nhân viên:              sudo misa-quan-ly them "Nguyễn Văn A" --vai-tro ke-toan-vien
  3. Tự kiểm tra an toàn:         sudo misa-kiem-tra-vps
Địa chỉ nhân viên dán vào Claude:  https://$DOMAIN/mcp
DONE
