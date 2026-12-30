#!/usr/bin/env bash
# Tự kiểm tra an toàn cho VPS chạy MISA MCP. Chỉ đọc, không sửa gì.  Chạy: sudo misa-kiem-tra-vps
# Không dùng pipefail: "lệnh | grep -q" dừng sớm khi tìm thấy, pipefail sẽ báo nhầm là không tìm thấy.
set -u
[ "$(id -u)" = 0 ] || { echo "Cần chạy bằng sudo."; exit 1; }
BAD=0
ok()   { printf 'ĐẠT       %s\n' "$*"; }
bad()  { printf 'CHƯA ĐẠT  %s\n' "$*"; BAD=$((BAD + 1)); }
note() { printf 'LƯU Ý     %s\n' "$*"; }

echo "-- Máy chủ"
if ufw status | grep -q '^Status: active'; then ok "Tường lửa đang bật"; else bad "Tường lửa đang tắt. Chạy: sudo ufw enable"; fi
OPEN="$(ss -ltnH | awk '{print $4}' | grep -Ev '^(127\.|\[::1\]|\[::ffff:127\.)' | grep -Ev '%(lo|tailscale0):' | sed 's/.*://' | sort -un | tr '\n' ' ')"
SSHP="$(sshd -T 2>/dev/null | awk '$1=="port"{print $2}' | tr '\n' ' ')"
for p in $OPEN; do case " 80 443 $SSHP" in *" $p "*) ;; *) note "Cổng $p đang nghe ra ngoài (tường lửa đang chặn nếu bật). Kiểm lại có cần không." ;; esac; done
if ss -ltnH 'sport = :8790' | awk '{print $4}' | grep -qv '^127\.0\.0\.1:'; then bad "Cổng nội bộ 8790 đang mở ra ngoài"; else ok "Cổng nội bộ chỉ nghe trong máy"; fi
if sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'; then ok "SSH chỉ cho vào bằng khóa"; else bad "SSH còn cho đăng nhập bằng mật khẩu. Thêm khóa SSH rồi chạy lại script cài đặt"; fi
if fail2ban-client status sshd >/dev/null 2>&1; then ok "Chống dò mật khẩu SSH đang chạy"; else bad "fail2ban chưa chạy"; fi
if grep -qs 'Unattended-Upgrade "1"' /etc/apt/apt.conf.d/20auto-upgrades && [ -f /etc/apt/apt.conf.d/52misa-mcp ]; then ok "Tự cài bản vá bảo mật (Ubuntu, Node.js, Caddy)"; else bad "Chưa bật tự cài bản vá"; fi
[ -f /var/run/reboot-required ] && note "Có bản vá cần khởi động lại máy: sudo reboot"
USED="$(df --output=pcent / | tail -1 | tr -dc 0-9)"; [ "$USED" -lt 85 ] && ok "Ổ đĩa đã dùng $USED%" || bad "Ổ đĩa sắp đầy ($USED%): hết chỗ ghi nhật ký thì lệnh ghi bị dừng"

echo "-- Dịch vụ"
systemctl is-active --quiet misa-mcp && ok "misa-mcp đang chạy" || bad "misa-mcp không chạy. Xem: journalctl -u misa-mcp -n 50"
systemctl is-active --quiet caddy && ok "Caddy (HTTPS) đang chạy" || bad "Caddy không chạy"
PID="$(systemctl show -p MainPID --value misa-mcp)"
if [ "${PID:-0}" -gt 0 ]; then [ "$(ps -o user= -p "$PID" | tr -d ' ')" = root ] && bad "Dịch vụ đang chạy bằng root" || ok "Dịch vụ không chạy bằng root"; fi
if find /opt/misa-mcp ! -user root -print -quit 2>/dev/null | grep -q .; then bad "Có tệp chương trình không thuộc root"; else ok "Tệp chương trình chỉ root sửa được"; fi
URL="$(sed -n 's/^MISA_PUBLIC_URL=//p' /etc/misa-mcp/misa.env | tail -1)"
CODE="$(curl -s -o /dev/null -m 15 -w '%{http_code}' -X POST "$URL/mcp" || true)"
[ "$CODE" = 401 ] && ok "$URL/mcp chạy HTTPS và từ chối người chưa đăng nhập" || bad "$URL/mcp trả về mã $CODE (cần 401). Kiểm tên miền đã trỏ về máy này và cổng 80, 443 đã mở ở nhà cung cấp VPS"

echo "-- MISA MCP"
misa-quan-ly kiem-tra || BAD=$((BAD + 1))

echo
[ "$BAD" = 0 ] && echo "Kết luận: không có mục nào chưa đạt." || echo "Kết luận: còn mục chưa đạt, xem các dòng CHƯA ĐẠT ở trên."
[ "$BAD" = 0 ]
