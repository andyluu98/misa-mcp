#!/usr/bin/env bash
# Cài MISA MCP lên VPS Ubuntu 22.04 hoặc 24.04 (máy mới, dành riêng cho việc này).
# Chạy từ thư mục mã nguồn:  sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
# Thêm công ty trên cùng máy: sudo bash trien-khai/cai-dat-vps.sh misa-b.congty.vn --cong-ty congtyb
# Chạy lại được nhiều lần: giữ nguyên tệp cấu hình, danh sách nhân viên và nhật ký đang có.
set -euo pipefail
umask 022

APP=/opt/misa-mcp
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say() { printf '\n== %s\n' "$*"; }
die() { printf 'LỖI: %s\n' "$*" >&2; exit 1; }

# ---- Ngăn công ty: mỗi công ty một tài khoản, tệp cấu hình, thư mục dữ liệu, cổng, dịch vụ và tên miền riêng ----
# Ngăn đầu tiên tên "mac-dinh", không có hậu tố. Mã công ty không được chứa dấu "-" nên không bao giờ trùng tên này.
# Không có tệp danh mục riêng: tên miền và cổng đọc từ chính misa.env mà dịch vụ dùng, nên không thể lệch nhau.
# Bốn hàm ngan_dat, ngan_ds, env_doc, ngan_mien được chép nguyên vào lệnh misa-quan-ly.
ngan_dat() {
  local h=""
  [ "$1" = mac-dinh ] || h="-$1"
  N_ETC="/etc/misa-mcp$h" N_DATA="/var/lib/misa-mcp$h" N_USR="misa-mcp$h" # N_USR vừa là tài khoản vừa là tên dịch vụ
}
ngan_ds() {
  local LC_ALL=C d m
  [ ! -f /etc/misa-mcp/misa.env ] || echo mac-dinh
  for d in /etc/misa-mcp-*/; do
    d="${d%/}"; m="${d##*/misa-mcp-}"
    if [ -f "$d/misa.env" ] && [[ "$m" =~ ^[a-z0-9]{2,20}$ ]]; then echo "$m"; fi
  done
}
# Đọc một khóa trong misa.env đúng cách src/config.js đọc: dòng sau thắng, bỏ dấu nháy và chú thích cuối dòng.
env_doc() {
  local v
  v="$(sed -nE "s/\r\$//; s/^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -n 1)"
  case "$v" in
    \"*\"*) v="${v#\"}"; v="${v%%\"*}" ;;
    \'*\'*) v="${v#\'}"; v="${v%%\'*}" ;;
    *) v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$v"
}
ngan_mien() { local u; u="$(env_doc "$1" MISA_PUBLIC_URL)"; u="${u#https://}"; printf '%s' "${u%/}"; }

env_ghi() {
  if [ -n "$(sed -nE "/^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=/p" "$1")" ]; then
    sed -i -E "s|^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=.*|$2=$3|" "$1"
  else printf '\n%s=%s\n' "$2" "$3" >> "$1"; fi
}
la_mien() { local LC_ALL=C; [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$ ]]; }
la_cong() { [[ "$1" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$1" -le 65535 ]; }
goi_ten() { if [ "$1" = mac-dinh ]; then echo "công ty mặc định (mac-dinh)"; else echo "công ty $1"; fi; }

CACH_DUNG="Ví dụ: sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
     Thêm công ty: sudo bash trien-khai/cai-dat-vps.sh misa-b.congty.vn --cong-ty congtyb"
DOMAIN="" MA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --cong-ty) [ $# -ge 2 ] || die "--cong-ty thiếu mã công ty. $CACH_DUNG"; [ -z "$MA" ] || die "Chỉ được ghi --cong-ty một lần."; MA="$2"; [ -n "$MA" ] || die "--cong-ty thiếu mã công ty. $CACH_DUNG"; shift 2 ;;
    -*) die "Không có tùy chọn $1. $CACH_DUNG" ;;
    *) [ -z "$DOMAIN" ] || die "Thừa tham số: $1. $CACH_DUNG"; DOMAIN="$1"; shift ;;
  esac
done
ma_dung() { local LC_ALL=C; [ "$1" = mac-dinh ] || [[ "$1" =~ ^[a-z0-9]{2,20}$ ]]; }

[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo."
la_mien "$DOMAIN" || die "Thiếu hoặc sai tên miền. $CACH_DUNG"
[ -z "$MA" ] || ma_dung "$MA" || die "Mã công ty chỉ gồm chữ thường không dấu và số, từ 2 đến 20 ký tự, ví dụ congtyb."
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

# Đọc các công ty đang có. Mọi mâu thuẫn được báo tại đây, trước khi thay đổi bất cứ điều gì trên máy.
declare -A TM=() CG=() BAT=() KHOE=()
mapfile -t DS < <(ngan_ds)
liet_ke() { local m; for m in "${DS[@]}"; do printf '  --cong-ty %-22s %s\n' "$m" "${TM[$m]:-chưa có tên miền}"; done; }
for m in "${DS[@]}"; do
  ngan_dat "$m"
  TM[$m]="$(ngan_mien "$N_ETC/misa.env")"
  CG[$m]="$(env_doc "$N_ETC/misa.env" MISA_PORT)"
  [ -n "${CG[$m]}" ] || CG[$m]=8790 # mặc định của src/http-server.js
  if systemctl is-enabled -q "$N_USR" 2>/dev/null; then BAT[$m]=1; else BAT[$m]=0; fi
done
# Quên --cong-ty không được làm đổi tên miền của một công ty khác.
if [ -z "$MA" ]; then
  for m in "${DS[@]}"; do [ "$m" = mac-dinh ] || [ "${TM[$m]}" != "$DOMAIN" ] || die "Tên miền $DOMAIN thuộc công ty $m. Chạy lại kèm: --cong-ty $m"; done
  if [ "${#DS[@]}" -gt 0 ] && [ "${DS[*]}" != mac-dinh ] && [ "${TM[mac-dinh]:-}" != "$DOMAIN" ]; then
    die "Máy này đang phục vụ nhiều công ty, cần ghi rõ --cong-ty. Các công ty hiện có:
$(liet_ke)
Thêm công ty mới: --cong-ty <mã mới>. Đổi tên miền của một công ty đang có: --cong-ty <mã của công ty đó>."
  fi
  MA=mac-dinh
fi
MOI_TAO=1; CU_MIEN=""
if [ -n "${TM[$MA]+co}" ]; then MOI_TAO=0; CU_MIEN="${TM[$MA]}"; else DS+=("$MA"); BAT[$MA]=0; CG[$MA]=""; fi
TM[$MA]="$DOMAIN"
cong_trung() { local m; for m in "${DS[@]}"; do if [ "$m" != "$1" ] && [ "${CG[$m]}" = "$2" ]; then return 0; fi; done; return 1; }
for m in "${DS[@]}"; do
  if [ "$m" != "$MA" ]; then
    [ "${TM[$m]}" != "$DOMAIN" ] || die "Tên miền $DOMAIN đang thuộc $(goi_ten "$m"). Mỗi công ty cần một tên miền riêng."
    [ "${BAT[$m]}" = 1 ] || continue
    ngan_dat "$m"
    la_mien "${TM[$m]}" && la_cong "${CG[$m]}" || die "Tệp $N_ETC/misa.env của $(goi_ten "$m") có MISA_PUBLIC_URL hoặc MISA_PORT không hợp lệ. Sửa tệp rồi chạy lại; chưa có gì thay đổi."
    for x in "${DS[@]}"; do
      if [ "$x" != "$m" ] && [ "$x" != "$MA" ] && [ "${BAT[$x]}" = 1 ] && { [ "${TM[$x]}" = "${TM[$m]}" ] || [ "${CG[$x]}" = "${CG[$m]}" ]; }; then
        die "$(goi_ten "$m") và $(goi_ten "$x") đang trùng tên miền hoặc cổng nội bộ. Chạy lại script này cho một trong hai công ty đó kèm --cong-ty và tên miền đúng; chưa có gì thay đổi."
      fi
    done
  fi
done
# Cổng nội bộ: giữ cổng đã ghi trong misa.env. Chỉ chọn cổng mới khi công ty chưa có cổng hoặc cổng trùng công ty khác (vừa khôi phục từ máy khác).
ngan_dat "$MA"
if [ "$MOI_TAO" = 1 ] || [ -z "$(env_doc "$N_ETC/misa.env" MISA_PORT)" ]; then
  if [ "$MA" = mac-dinh ]; then CG[$MA]=8790; else CG[$MA]=""; fi
fi
if ! la_cong "${CG[$MA]}" || cong_trung "$MA" "${CG[$MA]}"; then
  CG[$MA]=""
  for p in $(seq 8791 8890); do
    if ! cong_trung "$MA" "$p" && [ -z "$(ss -ltnH "sport = :$p")" ]; then CG[$MA]=$p; break; fi
  done
  [ -n "${CG[$MA]}" ] || die "Không còn cổng nội bộ trống trong khoảng 8791 đến 8890."
fi
ETC="$N_ETC" DATA="$N_DATA" USR="$N_USR" PORT="${CG[$MA]}"
echo "Công ty: $MA, tên miền $DOMAIN, dịch vụ $USR, cổng nội bộ $PORT."
if [ "$MOI_TAO" = 0 ] && [ "$CU_MIEN" != "$DOMAIN" ]; then
  echo "LƯU Ý: SẼ ĐỔI tên miền của $(goi_ten "$MA") từ ${CU_MIEN:-(trống)} sang $DOMAIN, địa chỉ cũ ngừng hoạt động."
  echo "Nếu muốn THÊM một công ty khác, bấm Ctrl+C trong 10 giây rồi chạy lại kèm --cong-ty <mã công ty mới>."
  sleep 10
fi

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
# Mã chương trình dùng chung: bản mới phải đọc được dữ liệu của MỌI công ty, không chỉ công ty đang cài.
# env -i: biến MISA_* còn sót trong phiên làm việc không được trỏ lệnh sang dữ liệu của công ty khác.
for m in "${DS[@]}"; do
  ngan_dat "$m"
  if [ ! -f "$N_ETC/misa.env" ] || [ ! -f "$N_DATA/nhan-vien.json" ]; then continue; fi
  # Phải in ra được vai trò: chương trình chết lúc nạp có thể vẫn trả mã thoát 0.
  RA="$(cd / && runuser -u "$N_USR" -- env -i PATH=/usr/bin:/bin MISA_ENV_FILE="$N_ETC/misa.env" MISA_DATA_DIR="$N_DATA" /usr/bin/node "$MOI/src/admin.js" vai-tro)" && [ -n "$RA" ] && continue
  [ "$m" = "$MA" ] || [ "${BAT[$m]}" = 1 ] || { echo "LƯU Ý: bản mới không đọc được dữ liệu của $(goi_ten "$m"); công ty này đã ngừng phục vụ nên script tiếp tục."; continue; }
  die "Bản mới không đọc được danh sách nhân viên hoặc vai trò hiện có của $(goi_ten "$m") (lý do ở dòng trên). Bản đang chạy của mọi công ty không bị thay."
done

# Công ty được phục vụ: đang bật, và công ty đang cài. Công ty đã ngừng giữ nguyên dữ liệu, không bật lại, không có trong Caddy.
PHUC_VU=()
for m in "${DS[@]}"; do if [ "$m" = "$MA" ] || [ "${BAT[$m]}" = 1 ]; then PHUC_VU+=("$m"); fi; done
# Dựng và kiểm tệp Caddy đầy đủ mọi công ty trước khi sửa cấu hình nào; chỉ thay ở bước cuối.
MAU="$SRC/trien-khai/Caddyfile.mau"
{
  echo "$MARK"
  sed '/^misa\.congty\.vn {/,$d' "$MAU"
  for m in "${PHUC_VU[@]}"; do
    [ "$m" = "${PHUC_VU[0]}" ] || echo
    sed -n '/^misa\.congty\.vn {/,$p' "$MAU" | sed "s/^misa\.congty\.vn/${TM[$m]}/; s/127\.0\.0\.1:8790/127.0.0.1:${CG[$m]}/"
  done
} > /etc/caddy/Caddyfile.moi
for m in "${PHUC_VU[@]}"; do
  grep -qxF "${TM[$m]} {" /etc/caddy/Caddyfile.moi && grep -qF "127.0.0.1:${CG[$m]} {" /etc/caddy/Caddyfile.moi || die "Tệp mẫu Caddyfile.mau không đúng cấu trúc."
done
caddy validate --config /etc/caddy/Caddyfile.moi --adapter caddyfile >/dev/null 2>&1 || die "Tệp Caddy mới (/etc/caddy/Caddyfile.moi) không hợp lệ. Cấu hình đang chạy được giữ nguyên."

say "4/7 Tạo tệp cấu hình"
if [ ! -f "$ETC/misa.env" ]; then
  { cat "$SRC/.env.example"
    printf '\n# Chế độ máy chủ\nMISA_PUBLIC_URL=https://%s\nMISA_HOST=127.0.0.1\nMISA_PORT=%s\nMISA_DATA_DIR=%s\n' "$DOMAIN" "$PORT" "$DATA"
  } > "$ETC/misa.env"
elif [ "$CU_MIEN" != "$DOMAIN" ] || [ "$(env_doc "$ETC/misa.env" MISA_PORT)" != "$PORT" ] || [ "$(env_doc "$ETC/misa.env" MISA_DATA_DIR)" != "$DATA" ]; then
  ( umask 077; cp "$ETC/misa.env" "$ETC/misa.env.cu-$(date +%y%m%d-%H%M%S)" )
  env_ghi "$ETC/misa.env" MISA_PORT "$PORT"
  env_ghi "$ETC/misa.env" MISA_DATA_DIR "$DATA"
  if [ "$CU_MIEN" != "$DOMAIN" ]; then
    env_ghi "$ETC/misa.env" MISA_PUBLIC_URL "https://$DOMAIN"
    echo "Đã đổi địa chỉ công khai sang https://$DOMAIN. Nhân viên phải gỡ connector cũ và thêm lại bằng địa chỉ mới."
  fi
fi
chown root:"$USR" "$ETC/misa.env" && chmod 0640 "$ETC/misa.env"

{ echo '#!/bin/bash'
  echo '# Tệp này do cai-dat-vps.sh tạo. Lệnh quản lý chạy bằng tài khoản dịch vụ của đúng công ty, để tệp dữ liệu luôn đúng chủ.'
  echo "APP=$APP"
  declare -f ngan_dat ngan_ds env_doc ngan_mien
  cat <<'SH'
loi() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || loi "Cần chạy bằng sudo: sudo misa-quan-ly ..."
MA=""
case "${1:-}" in
  --cong-ty) MA="${2:-}"; [ -n "$MA" ] || loi "LỖI: --cong-ty thiếu mã công ty. Xem danh sách: sudo misa-quan-ly cong-ty"; shift 2 ;;
  --cong-ty=*) MA="${1#*=}"; [ -n "$MA" ] || loi "LỖI: --cong-ty thiếu mã công ty. Xem danh sách: sudo misa-quan-ly cong-ty"; shift ;;
esac
for x in "$@"; do
  case "$x" in --cong-ty|--cong-ty=*) loi "LỖI: đặt --cong-ty một lần, ngay sau misa-quan-ly, ví dụ: sudo misa-quan-ly --cong-ty congtyb ds. Chưa thay đổi gì." ;; esac
done
mapfile -t DS < <(ngan_ds)
[ "${#DS[@]}" -gt 0 ] || loi "LỖI: máy này chưa cài công ty nào."
trang_thai() { if systemctl is-enabled -q "$1" 2>/dev/null; then echo bat; else echo tat; fi; }
liet_ke() {
  local m t
  for m in "${DS[@]}"; do
    ngan_dat "$m"
    if [ "$(trang_thai "$N_USR")" = bat ]; then t="đang phục vụ"; else t="đã ngừng"; fi
    printf '  %-20s  %-36s  %s\n' "$m" "$(ngan_mien "$N_ETC/misa.env")" "$t"
  done
}
case "${1:-}" in
  cong-ty)
    # --tho: dạng cho misa-kiem-tra-vps đọc, các cột cách nhau bằng dấu "|".
    if [ "${2:-}" = --tho ]; then
      for m in "${DS[@]}"; do
        ngan_dat "$m"; p="$(env_doc "$N_ETC/misa.env" MISA_PORT)"
        echo "$m|$(ngan_mien "$N_ETC/misa.env")|${p:-8790}|$N_USR|$(trang_thai "$N_USR")"
      done
    else echo "Công ty trên máy này (mã, tên miền, trạng thái):"; liet_ke; fi
    exit 0 ;;
  ""|tro-giup)
    cat <<'TG'
CHỌN CÔNG TY (khi máy phục vụ nhiều công ty)
  misa-quan-ly cong-ty                                 Danh sách công ty, tên miền, trạng thái
  misa-quan-ly --cong-ty <mã công ty> <lệnh>           Chạy lệnh cho đúng một công ty (bắt buộc khi máy có từ hai công ty)

TG
    [ -n "$MA" ] || MA="${DS[0]}" ;;
esac
if [ -z "$MA" ]; then
  if [ "${#DS[@]}" -gt 1 ]; then
    { echo "LỖI: máy này phục vụ ${#DS[@]} công ty, cần ghi rõ công ty. Chưa thay đổi gì."; liet_ke; echo "Ví dụ: sudo misa-quan-ly --cong-ty ${DS[1]} $1"; } >&2
    exit 1
  fi
  MA="${DS[0]}"
fi
CO=0; for m in "${DS[@]}"; do [ "$m" != "$MA" ] || CO=1; done
[ "$CO" = 1 ] || { { printf 'LỖI: không có công ty "%s" trên máy này. Các công ty hiện có:\n' "$MA"; liet_ke; } >&2; exit 1; }
ngan_dat "$MA"
# Ra stderr: các lệnh xuất tệp (them-tu-tep, xuat-vai-tro) giữ stdout sạch.
[ "${#DS[@]}" -eq 1 ] || printf '[Công ty: %s, %s]\n' "$MA" "$(ngan_mien "$N_ETC/misa.env")" >&2
# env -i và MISA_DATA_DIR cố định: biến còn sót hoặc dòng chép nhầm trong misa.env không chuyển được lệnh sang công ty khác.
cd / && exec runuser -u "$N_USR" -- env -i PATH=/usr/bin:/bin LANG=C.UTF-8 MISA_ENV_FILE="$N_ETC/misa.env" MISA_DATA_DIR="$N_DATA" MISA_NGUOI_LAM="${SUDO_USER:-root}" /usr/bin/node "$APP/src/admin.js" "$@"
SH
} > /usr/local/bin/misa-quan-ly.moi
chmod 0755 /usr/local/bin/misa-quan-ly.moi && mv -f /usr/local/bin/misa-quan-ly.moi /usr/local/bin/misa-quan-ly
install -m 0755 "$SRC/trien-khai/kiem-tra-vps.sh" /usr/local/bin/misa-kiem-tra-vps

DICH_VU=""
for m in "${DS[@]}"; do
  ngan_dat "$m"
  DICH_VU="$DICH_VU $N_USR.service"
  cat > "/etc/systemd/system/$N_USR.service" <<UNIT
[Unit]
Description=MISA MCP $m (nhieu nguoi dung, phan quyen)
After=network-online.target
Wants=network-online.target

[Service]
User=$N_USR
Group=$N_USR
Environment=NODE_ENV=production
Environment=MISA_ENV_FILE=$N_ETC/misa.env
Environment=MISA_DATA_DIR=$N_DATA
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
ReadWritePaths=$N_DATA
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
done

# Node.js được tự vá, nhưng tiến trình đang chạy vẫn dùng bản cũ: khởi động lại mỗi tuần vào sáng Chủ nhật.
# try-restart bỏ qua công ty đã ngừng phục vụ.
cat > /etc/systemd/system/misa-mcp-khoi-dong-lai.service <<UNIT
[Unit]
Description=Khoi dong lai MISA MCP de dung ban va moi

[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl try-restart$DICH_VU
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

say "5/7 Bảo vệ máy: tường lửa, chống dò mật khẩu, tự vá lỗi"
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

say "6/7 Thay bản mới và khởi động dịch vụ"
khoe() { ngan_dat "$1"; systemctl is-active -q "$N_USR" && curl -fsS -m "${2:-3}" "http://127.0.0.1:${CG[$1]}/healthz" >/dev/null 2>&1; }
cho_khoe() { local i; for i in $(seq 20); do if khoe "$1"; then return 0; fi; sleep 1; done; return 1; }
khoi_dong() { ngan_dat "$1"; systemctl restart "$N_USR" || true; cho_khoe "$1"; }
CO_KHOE=0
for m in "${PHUC_VU[@]}"; do KHOE[$m]=0; if khoe "$m" 5; then KHOE[$m]=1; CO_KHOE=1; fi; done
DA_LUU=0
if [ -d "$APP" ]; then
  # Chỉ giữ làm bản lùi khi bản đang chạy còn tốt; bản hỏng không được đè lên bản lùi tốt.
  if [ "$CO_KHOE" = 1 ]; then rm -rf "$CU"; mv "$APP" "$CU"; DA_LUU=1; else rm -rf "$APP.hong"; mv "$APP" "$APP.hong"; fi
fi
mv "$MOI" "$APP"
systemctl daemon-reload

# Khởi động lại lần lượt, công ty đang cài trước: bản mới có lỗi thì các công ty khác chưa bị đụng tới.
DA_KHOI_DONG=()
that_bai() {
  local m; ngan_dat "$1"
  journalctl -u "$N_USR" -n 20 --no-pager || true
  if [ "$DA_LUU" = 0 ]; then
    if [ -d "$CU" ]; then echo "Quay về bản trước: sudo mv $APP $APP.loi && sudo mv $CU $APP && sudo systemctl restart $N_USR"; fi
    die "Dịch vụ của $(goi_ten "$1") không khởi động được, xem thông báo ở trên."
  fi
  rm -rf "$APP.hong"; mv "$APP" "$APP.hong"; mv "$CU" "$APP"
  for m in "${DA_KHOI_DONG[@]}"; do
    ngan_dat "$m"
    if [ "${KHOE[$m]}" = 1 ]; then khoi_dong "$m" || echo "CẢNH BÁO: $(goi_ten "$m") chưa chạy lại được. Xem: sudo journalctl -u $N_USR -n 50"
    elif [ "${BAT[$m]}" = 1 ]; then systemctl restart "$N_USR" || true
    else systemctl stop "$N_USR" || true; fi # công ty mới thêm chưa chạy được: không để khởi động lặp lại
  done
  die "Dịch vụ của $(goi_ten "$1") không khởi động được với bản mới, xem thông báo ở trên. Đã tự quay về bản trước cho mọi công ty; bản mới để ở $APP.hong."
}
THU_TU=("$MA"); for m in "${PHUC_VU[@]}"; do if [ "$m" != "$MA" ]; then THU_TU+=("$m"); fi; done
for m in "${THU_TU[@]}"; do
  DA_KHOI_DONG+=("$m")
  if khoi_dong "$m"; then echo "Đang chạy: $(goi_ten "$m")"; continue; fi
  if [ "$m" = "$MA" ] || [ "${KHOE[$m]}" = 1 ]; then that_bai "$m"; fi
  echo "LƯU Ý: $(goi_ten "$m") không chạy từ trước khi cập nhật và hiện vẫn chưa chạy. Xem: sudo journalctl -u $N_USR -n 50"
done
systemctl enable -q "$USR"
systemctl enable -q --now misa-mcp-khoi-dong-lai.timer

say "7/7 Cấu hình HTTPS tự động (Caddy)"
systemctl enable -q caddy
if cmp -s /etc/caddy/Caddyfile.moi /etc/caddy/Caddyfile && systemctl is-active -q caddy; then
  rm -f /etc/caddy/Caddyfile.moi # không có gì đổi: không làm ngắt kết nối của công ty nào
else
  CADDY_CU=""
  if [ -f /etc/caddy/Caddyfile ]; then CADDY_CU="/etc/caddy/Caddyfile.cu-$(date +%y%m%d-%H%M%S)"; cp /etc/caddy/Caddyfile "$CADDY_CU"; fi
  mv -f /etc/caddy/Caddyfile.moi /etc/caddy/Caddyfile
  # reload giữ nguyên kết nối đang mở của các công ty khác; cấu hình bị từ chối thì Caddy vẫn chạy cấu hình cũ.
  if ! systemctl reload-or-restart caddy; then
    if [ -n "$CADDY_CU" ]; then cp "$CADDY_CU" /etc/caddy/Caddyfile; systemctl is-active -q caddy || systemctl restart caddy || true; fi
    journalctl -u caddy -n 20 --no-pager || true
    die "Caddy không nhận cấu hình mới, đã trả lại cấu hình cũ. Tên miền $DOMAIN chưa hoạt động; các công ty khác không bị ảnh hưởng."
  fi
fi

QL="misa-quan-ly"
if [ "${#DS[@]}" -gt 1 ]; then
  QL="misa-quan-ly --cong-ty $MA"
  echo; echo "Máy đang có ${#DS[@]} công ty, mọi lệnh misa-quan-ly phải ghi rõ --cong-ty:"; liet_ke
fi
cat <<DONE

Đã cài xong $(goi_ten "$MA"). Việc cần làm tiếp:
  1. Điền mã kết nối MISA:        sudo nano $ETC/misa.env
     rồi khởi động lại:           sudo systemctl restart $USR
     và thử kết nối MISA:         sudo $QL thu-ket-noi
  2. Thêm nhân viên:              sudo $QL them "Nguyễn Văn A" --vai-tro ke-toan-vien
  3. Tự kiểm tra an toàn:         sudo misa-kiem-tra-vps
Địa chỉ nhân viên dán vào Claude:  https://$DOMAIN/mcp
DONE
