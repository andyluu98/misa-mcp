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
if sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'; then ok "SSH chỉ cho vào bằng khóa"; else bad "SSH còn cho đăng nhập bằng mật khẩu. Thêm khóa SSH rồi chạy lại script cài đặt"; fi
if fail2ban-client status sshd >/dev/null 2>&1; then ok "Chống dò mật khẩu SSH đang chạy"; else bad "fail2ban chưa chạy"; fi
if grep -qs 'Unattended-Upgrade "1"' /etc/apt/apt.conf.d/20auto-upgrades && [ -f /etc/apt/apt.conf.d/52misa-mcp ]; then ok "Tự cài bản vá bảo mật (Ubuntu, Node.js, Caddy)"; else bad "Chưa bật tự cài bản vá"; fi
[ -f /var/run/reboot-required ] && note "Có bản vá cần khởi động lại máy: sudo reboot"
USED="$(df --output=pcent / | tail -1 | tr -dc 0-9)"; [ "$USED" -lt 85 ] && ok "Ổ đĩa đã dùng $USED%" || bad "Ổ đĩa sắp đầy ($USED%): hết chỗ ghi nhật ký thì lệnh ghi bị dừng"

echo "-- Dịch vụ dùng chung"
systemctl is-active --quiet caddy && ok "Caddy (HTTPS) đang chạy" || bad "Caddy không chạy"
if find /opt/misa-mcp ! -user root -print -quit 2>/dev/null | grep -q .; then bad "Có tệp chương trình không thuộc root"; else ok "Tệp chương trình chỉ root sửa được"; fi
systemctl is-active --quiet misa-mcp-khoi-dong-lai.timer && ok "Lịch khởi động lại hằng tuần đang bật" || bad "Lịch khởi động lại hằng tuần chưa bật. Chạy lại script cài đặt"

# Mỗi dòng: mã|tên miền|cổng|dịch vụ (cũng là tên tài khoản)|bat hoặc tat
mapfile -t DS < <(misa-quan-ly cong-ty --tho)
[ "${#DS[@]}" -gt 0 ] || bad "Không đọc được danh sách công ty. Chạy: sudo misa-quan-ly cong-ty"
MIENS=" " CONGS=" "
for d in "${DS[@]}"; do
  IFS='|' read -r MA MIEN CONG DV TT <<< "$d"
  echo; echo "-- Công ty $MA ($MIEN)"
  ENVF="/etc/$DV/misa.env" DATA="/var/lib/$DV"
  case "$MIENS" in *" $MIEN "*) bad "Tên miền $MIEN bị dùng cho hai công ty" ;; esac; MIENS="$MIENS$MIEN "
  case "$CONGS" in *" $CONG "*) bad "Cổng nội bộ $CONG bị dùng cho hai công ty. Chạy lại script cài đặt cho công ty này để cấp cổng khác" ;; esac; CONGS="$CONGS$CONG "

  # Thử đọc thật bằng tài khoản của từng công ty khác. Đọc được tệp của chính mình là phép đối chứng cho chính cách thử.
  if [ "${#DS[@]}" -gt 1 ]; then
    if runuser -u "$DV" -- test -r "$ENVF"; then
      LO=0
      for e in "${DS[@]}"; do
        IFS='|' read -r MA2 _ _ DV2 _ <<< "$e"
        [ "$MA2" != "$MA" ] || continue
        for f in "/etc/$DV2/misa.env" "/var/lib/$DV2" "/var/lib/$DV2/nhan-vien.json"; do
          if runuser -u "$DV" -- test -r "$f" || runuser -u "$DV" -- test -w "$f" || runuser -u "$DV" -- test -x "$f"; then bad "Tài khoản của công ty $MA truy cập được $f của công ty $MA2"; LO=1; fi
        done
        # Chép nguyên misa.env sang công ty khác thì nhân viên công ty này đọc được sổ sách công ty kia. Chỉ so, không in giá trị.
        for k in AMISKT_ACCESS_CODE ASP_ACCESS_CODE CRM_CONNECT_CODE MEINVOICE_TAXCODE XLHD_TAXCODE; do
          a="$(sed -nE "s/^[[:space:]]*$k=//p" "$ENVF" | tail -n 1 | tr -d "\"' \r")"; b="$(sed -nE "s/^[[:space:]]*$k=//p" "/etc/$DV2/misa.env" | tail -n 1 | tr -d "\"' \r")"
          if [ -n "$a" ] && [ "$a" = "$b" ]; then bad "$k của công ty $MA trùng với công ty $MA2: hai công ty đang nối vào cùng một dữ liệu MISA"; fi
        done
      done
      [ "$LO" = 1 ] || ok "Không truy cập được tệp của công ty khác"
    else bad "Không thử được quyền tệp bằng tài khoản $DV (tài khoản chưa có, hoặc không đọc được $ENVF)"; fi
  fi

  if [ "$TT" = tat ]; then
    systemctl is-active --quiet "$DV" && bad "$DV đã tắt tự khởi động nhưng vẫn đang chạy. Chạy: sudo systemctl stop $DV" || note "Công ty đã ngừng phục vụ, dữ liệu giữ tại $DATA"
    continue
  fi
  systemctl is-active --quiet "$DV" && ok "$DV đang chạy" || bad "$DV không chạy. Xem: journalctl -u $DV -n 50"
  PID="$(systemctl show -p MainPID --value "$DV")"
  # euser cắt hoặc đổi sang số khi tên dài: so bằng số hiệu tài khoản.
  if [ "${PID:-0}" -gt 0 ]; then [ "$(ps -o euid= -p "$PID" | tr -d ' ')" = "$(id -u "$DV")" ] && ok "Dịch vụ chạy bằng tài khoản riêng $DV" || bad "Dịch vụ không chạy bằng tài khoản riêng $DV"; fi
  NGHE="$(ss -ltnH "sport = :$CONG" | awk '{print $4}')"
  if [ -z "$NGHE" ]; then bad "Không có chương trình nào nghe ở cổng nội bộ $CONG"
  elif printf '%s\n' "$NGHE" | grep -qv '^127\.0\.0\.1:'; then bad "Cổng nội bộ $CONG đang mở ra ngoài"
  else ok "Cổng nội bộ $CONG chỉ nghe trong máy"; fi
  CODE="$(curl -s -o /dev/null -m 15 -w '%{http_code}' -X POST "https://$MIEN/mcp" || true)"
  [ "$CODE" = 401 ] && ok "https://$MIEN/mcp chạy HTTPS và từ chối người chưa đăng nhập" || bad "https://$MIEN/mcp trả về mã $CODE (cần 401). Kiểm tên miền đã trỏ về máy này và cổng 80, 443 đã mở ở nhà cung cấp VPS"
  misa-quan-ly --cong-ty "$MA" kiem-tra || BAD=$((BAD + 1))
done

echo
[ "$BAD" = 0 ] && echo "Kết luận: không có mục nào chưa đạt." || echo "Kết luận: còn mục chưa đạt, xem các dòng CHƯA ĐẠT ở trên."
[ "$BAD" = 0 ]
