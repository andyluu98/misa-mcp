# Hướng dẫn cài đặt và quản trị MISA MCP trên VPS

Tài liệu dành cho người phụ trách công nghệ thông tin của doanh nghiệp. Sau khi hoàn thành, mỗi nhân viên có một mã cá nhân, chỉ xem và ghi được phần nghiệp vụ được giao, trong khi mã kết nối MISA của công ty chỉ nằm trên máy chủ.

## 1. Mô hình vận hành

```mermaid
flowchart LR
  A[Nhân viên dùng Claude] -->|HTTPS, đăng nhập bằng mã cá nhân| B[Máy chủ của doanh nghiệp]
  subgraph B[Máy chủ của doanh nghiệp]
    C[Caddy: HTTPS] --> D[MISA MCP: kiểm tra vai trò, ghi nhật ký]
    E[(Mã kết nối MISA)] -.-> D
  end
  D -->|Lệnh hợp lệ| F[Open API của MISA]
```

Lệnh ngoài quyền bị chặn ngay tại máy chủ của doanh nghiệp, không được gửi tới MISA.

## 2. Chuẩn bị

| Hạng mục | Yêu cầu |
|---|---|
| VPS | Ubuntu 22.04 hoặc 24.04, từ 1 vCPU, 1 GB RAM, 20 GB ổ đĩa; máy dành riêng, không chạy trang web khác |
| Tên miền | Một tên miền phụ, ví dụ `misa.congty.vn`, có bản ghi A trỏ về địa chỉ IP của VPS |
| Cổng mạng | Mở cổng 80 và 443 tại trang quản lý của nhà cung cấp VPS |
| Khóa SSH | Đăng nhập VPS bằng khóa SSH (mục 3) |
| MISA | Ứng dụng tích hợp đã được phê duyệt trên developer.misa.vn và mã kết nối của doanh nghiệp (mục 5 của [README](../README.md)) |

Một máy chủ phục vụ một doanh nghiệp. Khi triển khai cho nhiều doanh nghiệp, sử dụng VPS riêng cho từng doanh nghiệp để dữ liệu kế toán không nằm chung một nơi.

## 3. Khóa SSH

Đăng nhập bằng mật khẩu là đường tấn công phổ biến nhất vào VPS. Tạo khóa trên máy tính của quản trị viên, sau đó đưa khóa công khai lên VPS:

```bash
ssh-keygen -t ed25519
ssh-copy-id ten-dang-nhap@dia-chi-ip
```

Trên Windows không có lệnh `ssh-copy-id`: chép nội dung tệp `.ssh\id_ed25519.pub` vào tệp `~/.ssh/authorized_keys` trên VPS.

Mở một cửa sổ dòng lệnh mới và đăng nhập thử bằng khóa trước khi sang bước kế tiếp. Script cài đặt chỉ tắt đăng nhập bằng mật khẩu khi nhật ký hệ thống cho thấy tài khoản này đã đăng nhập thành công bằng khóa trong 30 ngày gần nhất.

## 4. Cài đặt

```bash
git clone https://github.com/andyluu98/misa-mcp.git
cd misa-mcp
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
```

Script thực hiện: cài Node.js và Caddy từ kho chính thức, tạo tài khoản hệ thống riêng cho dịch vụ, cấp chứng chỉ HTTPS tự động, bật tường lửa, chống dò mật khẩu SSH, tự cài bản vá bảo mật và khởi động dịch vụ. Trong tệp cấu hình Caddy, script chỉ ghi đè tệp do chính nó tạo ra; nếu máy đã có trang web khác, script dừng lại.

Khai báo thông tin kết nối MISA, khởi động lại dịch vụ và thử kết nối:

```bash
sudo nano /etc/misa-mcp/misa.env
sudo systemctl restart misa-mcp
sudo misa-quan-ly thu-ket-noi
```

Chỉ điền các sản phẩm sẽ sử dụng:

| Sản phẩm | Thông tin cần có | Nơi lấy |
|---|---|---|
| AMIS Kế toán | `AMISKT_CLIENT_ID`, `AMISKT_ACCESS_CODE` | ClientID trên MISA Developer; mã kết nối do quản trị tạo trong AMIS Kế toán |
| meInvoice | `MEINVOICE_CLIENT_ID`, `MEINVOICE_CLIENT_SECRET`, mã số thuế, tài khoản, mật khẩu | MISA Developer; tài khoản meInvoice của công ty |
| Xử lý hóa đơn | `XLHD_CLIENT_ID`, mã số thuế, tài khoản, mật khẩu | MISA Developer; tài khoản Xử lý hóa đơn |
| AMIS CRM | `CRM_API_KEY`, `CRM_APP_ID`, `CRM_CONNECT_CODE` | Khóa API trên MISA Developer; AppID và mã kết nối trong AMIS CRM |
| MISA ASP | `ASP_CLIENT_ID`, `ASP_ACCESS_CODE` | MISA Developer; mã kết nối trong ASP |

Lệnh `thu-ket-noi` đăng nhập thật và gọi một API chỉ đọc của từng sản phẩm, in nguyên văn lỗi MISA trả về nếu có. Với AMIS Kế toán, lệnh in thêm tên công ty và `branch_id` của từng đơn vị. Tài khoản meInvoice bật xác thực hai lớp cần đặt thêm `MEINVOICE_DEVICE_ID=misa-mcp` để hệ thống nhớ thiết bị sau lần nhập OTP đầu tiên.

Giữ `MISA_ALLOW_WRITE=0` trong giai đoạn vận hành thử để toàn hệ thống ở chế độ chỉ xem. Khi cần ghi dữ liệu, thực hiện theo mục 7.

Kiểm tra toàn bộ cấu hình an toàn:

```bash
sudo misa-kiem-tra-vps
```

Chỉ đưa vào sử dụng khi không còn dòng `CHƯA ĐẠT`.

## 5. Quản lý nhân viên

| Việc cần làm | Lệnh |
|---|---|
| Thêm một nhân viên | `sudo misa-quan-ly them "Nguyễn Văn A" --vai-tro ke-toan-vien` |
| Thêm với thời hạn riêng (kiểm toán ngoài, thời vụ) | `sudo misa-quan-ly them "Trần Thị B" --vai-tro thu-kho --ngay 90` |
| Thêm nhiều nhân viên từ tệp | `sudo misa-quan-ly them-tu-tep < nhan-vien.csv > ma-ca-nhan.csv` |
| Xem danh sách | `sudo misa-quan-ly ds` |
| Xem một người được làm gì | `sudo misa-quan-ly xem nv001` |
| Chuyển bộ phận | `sudo misa-quan-ly doi-vai-tro nv001 kinh-doanh` |
| Chuyển nhiều người cùng lúc | `sudo misa-quan-ly doi-vai-tro nv001,nv004,nv007 kinh-doanh` |
| Nhân viên nghỉ việc | `sudo misa-quan-ly khoa nv001` |
| Nhân viên quay lại làm việc | `sudo misa-quan-ly mo-khoa nv001 --ma-moi --ngay 365` |
| Lộ mã | `sudo misa-quan-ly cap-lai-ma nv001` |
| Gia hạn, giữ nguyên mã | `sudo misa-quan-ly gia-han nv001 --ngay 365` |
| Đổi tên | `sudo misa-quan-ly doi-ten nv001 "Nguyễn Văn An"` |
| Ngắt khẩn cấp, mở lại toàn công ty | `sudo misa-quan-ly ngat-tat-ca`, `sudo misa-quan-ly mo-tat-ca` |

Tệp danh sách là CSV UTF-8, mỗi dòng gồm họ tên, mã vai trò và số ngày hiệu lực (có thể bỏ trống):

```
Họ tên,Vai trò,Số ngày
Lê Văn C,ke-toan-vien,
Phạm Thị D,thu-kho,90
```

Nếu có dòng không hợp lệ hoặc trùng tên người đã có, hệ thống báo số dòng và không thêm nhân viên nào. Chạy `umask 077` trước khi thêm từ tệp để chỉ người quản trị đọc được tệp kết quả; xóa tệp sau khi đã gửi mã.

Mã cá nhân chỉ hiển thị một lần khi cấp. Gửi riêng cho đúng người, không gửi vào nhóm chat. Khóa, đổi vai trò, đổi quyền và cấp lại mã có hiệu lực ngay ở lệnh kế tiếp, không cần khởi động lại dịch vụ. Gửi kèm cho nhân viên [hướng dẫn kết nối](02_huong-dan-nhan-vien.md).

## 6. Vai trò và quyền

Mỗi nhân viên có đúng một vai trò; vai trò đóng vai nhóm nhân sự. Các lệnh thêm, sửa, xóa vai trò hiển thị khác biệt và danh sách người bị ảnh hưởng, chỉ áp dụng khi chạy lại kèm `--xac-nhan`. Lệnh `doi-vai-tro` áp dụng ngay.

| Nhu cầu | Cách làm |
|---|---|
| Thêm chức năng cho cả nhóm | Sửa vai trò: `sua-vai-tro` |
| Tách một nhóm có quyền khác, hoặc một người kiêm nhiệm lâu dài | Tạo vai trò mới từ vai trò gần nhất: `them-vai-tro`, rồi `doi-vai-tro` |
| Thêm chức năng cho riêng một người trong thời gian nhất định | Cấp quyền thêm có hạn: `cap-quyen` |

### Vai trò mẫu

| Mã vai trò | Được xem | Được ghi | Được xóa |
|---|---|---|---|
| `giam-doc` | Tất cả | Không | Không |
| `ke-toan-truong` | Tất cả | Danh mục, chứng từ, hóa đơn nháp, phát hành hóa đơn, hóa đơn đầu vào | Đề nghị sinh chứng từ, hóa đơn nháp |
| `ke-toan-vien` | Danh mục kế toán, tồn kho, công nợ, hóa đơn | Chứng từ, hóa đơn nháp, hóa đơn đầu vào; không phát hành | Không |
| `thu-kho` | Hàng hóa, kho, tồn kho; ẩn giá mua, giá vốn | Chứng từ nhập, xuất, chuyển, kiểm kê kho | Không |
| `kinh-doanh` | Khách hàng, đơn hàng trên CRM, hàng hóa, tồn kho; ẩn giá mua, giá vốn | Khách hàng, đơn hàng trên CRM | Không |

Nguyên tắc: API chưa được xếp vào nghiệp vụ nào thì bị chặn. Thông tin lương trong danh mục nhân viên chỉ hiển thị cho vai trò được xem tất cả.

### Thêm và sửa vai trò

```bash
sudo misa-quan-ly nghiep-vu
sudo misa-quan-ly vai-tro
sudo misa-quan-ly them-vai-tro thu-quy "Thủ quỹ" --giong ke-toan-vien --bot-ghi tat-ca --them-ghi ct_thu_chi
sudo misa-quan-ly sua-vai-tro ke-toan-vien --them-ghi doi_tuong
sudo misa-quan-ly xoa-vai-tro thu-quy
```

`nghiep-vu` liệt kê mã nghiệp vụ dùng để phân quyền. Kiểm tra nội dung hiển thị, sau đó chạy lại đúng lệnh kèm `--xac-nhan`. Quyền được bớt trước, thêm sau. Vai trò còn người giữ, kể cả người đã khóa, thì không xóa được. Khi cần sửa nhiều vai trò cùng lúc:

```bash
sudo misa-quan-ly xuat-vai-tro > vai-tro.json
nano vai-tro.json
sudo misa-quan-ly ap-dung-vai-tro < vai-tro.json
sudo misa-quan-ly ap-dung-vai-tro --xac-nhan < vai-tro.json
```

Không sửa trực tiếp tệp `/var/lib/misa-mcp/vai-tro.json`: tệp sai cấu trúc thì hệ thống chặn tất cả người dùng. Hai lệnh trên kiểm tra trước khi áp dụng nên bản đang chạy không bị ảnh hưởng khi có lỗi; mỗi lần thay đổi, bản cũ được giữ trong `/var/lib/misa-mcp/vai-tro-cu`.

### Cấp quyền thêm cho riêng một người

```bash
sudo misa-quan-ly cap-quyen nv003 ghi hoa_don_phat_hanh --ngay 7 --ly-do "Thay kế toán trưởng nghỉ phép" --xac-nhan
sudo misa-quan-ly cap-quyen nv003 xem hoa_don_phat_hanh --ngay 7 --ly-do "Xem chứng thư số để phát hành"
sudo misa-quan-ly quyen-them
sudo misa-quan-ly thu-quyen nv003
```

Quyền thêm luôn có hạn, tối đa 366 ngày, tự hết vào cuối ngày cuối cùng và mất ngay khi đổi vai trò. Quyền phát hành hóa đơn, ký số, gửi tài liệu ký và mọi quyền xóa cần thêm `--xac-nhan`. Hệ thống chỉ có quyền thêm, không có quyền bớt cho riêng một người: khi cần bớt, tạo vai trò mới bằng `them-vai-tro ... --bot-ghi` rồi chuyển người đó sang.

### Tra cứu

```bash
sudo misa-quan-ly xem nv003
sudo misa-quan-ly ai-duoc ghi hoa_don_phat_hanh
sudo misa-quan-ly lich-su-quyen nv003
sudo misa-quan-ly lich-su-quyen ke-toan-vien
```

`ai-duoc` cho biết quyền đến từ vai trò hay từ quyền thêm. Quyền đến từ vai trò thì tra lịch sử theo mã vai trò.

Khi cấp quyền và khi chạy `kiem-tra`, hệ thống cảnh báo trường hợp một người thực hiện trọn cả hai khâu, ví dụ vừa lập chứng từ mua hàng vừa lập phiếu chi. Cảnh báo không chặn thao tác; doanh nghiệp bố trí người đối chiếu.

### Giới hạn cần biết

- Quyền chia theo loại nghiệp vụ, chưa chia theo từng kho, chi nhánh hoặc người phụ trách: thủ kho của kho A vẫn xem được tồn kho của kho B, nhân viên kinh doanh xem được toàn bộ khách hàng trên CRM.
- MISA không có API đọc lại chứng từ đã ghi, nên không thể cấp quyền "xem chứng từ".
- Trong phần mềm MISA, chứng từ do hệ thống đẩy lên đi chung một kết nối. Để biết nhân viên nào thực hiện, tra cứu nhật ký ở mục 8.
- Việc ẩn giá dựa trên tên trường dữ liệu MISA trả về. Kiểm tra lại với dữ liệu thật của doanh nghiệp trước khi giao cho thủ kho và bộ phận kinh doanh. Hóa đơn điện tử meInvoice không thuộc phạm vi ẩn giá; tệp hóa đơn đầu vào (PDF, ZIP) bị chặn tải với vai trò ẩn giá.
- Mỗi máy chủ phục vụ một pháp nhân. Nhóm công ty có nhiều mã số thuế cần mỗi pháp nhân một máy chủ và một tên miền.
- Ký số eSign và tài liệu WeSign chưa hỗ trợ ở chế độ nhiều người dùng: phiên đăng nhập dùng chung cho cả công ty nên không phân biệt được người ký.

## 7. Bật quyền ghi dữ liệu

Công tắc ghi áp dụng cho toàn công ty. Thực hiện lần lượt, ngoài giờ cao điểm:

1. Chạy `sudo misa-quan-ly thu-ket-noi`, chép `branch_id` của đơn vị hạch toán vào `AMISKT_BRANCH_ID` trong `/etc/misa-mcp/misa.env`. Thiếu giá trị này, chứng từ không ghi chi nhánh sẽ bị từ chối.
2. Chạy `sudo misa-quan-ly ds`. Người chưa được phép ghi thì chuyển sang một vai trò chỉ xem trước khi bật, ví dụ tạo bằng `them-vai-tro ke-toan-chi-xem "Kế toán chỉ xem" --giong ke-toan-vien --bot-ghi tat-ca --xac-nhan`.
3. Đặt `MISA_ALLOW_WRITE=1`, khởi động lại dịch vụ.
4. Kế toán trưởng tạo thử một đơn vị tính, sau đó một chứng từ giá trị nhỏ, rồi đối chiếu trên AMIS Kế toán. MISA xử lý chứng từ theo hàng đợi: thông báo thành công chỉ có nghĩa là đã nhận.
5. Triển khai lần lượt cho từng bộ phận. Thủ kho lập phiếu cần mã đối tượng, tài khoản và kết quả xử lý:
   `sudo misa-quan-ly sua-vai-tro thu-kho --them-xem doi_tuong,tai_khoan,ket_qua_ghi --xac-nhan`.
   Phiếu kiểm kê yêu cầu giá trị sổ sách nên giao cho kế toán.

Kết quả xử lý (`ket_qua_ghi`) thường chỉ có khi ứng dụng đã đăng ký webhook và được MISA duyệt. Bộ cài này không kèm máy chủ nhận webhook; khi chưa có, đối chiếu trực tiếp trên AMIS Kế toán.

Nhân viên không chọn "luôn cho phép" với hai công cụ `misa_call` và `misa_call_endpoint` trong Claude: đây là hai công cụ ghi dữ liệu. Có thể chọn "luôn cho phép" với các công cụ chỉ đọc.

## 8. Nhật ký

```bash
sudo misa-quan-ly nhat-ky
sudo misa-quan-ly nhat-ky --ngay 2027-01-15 --nguoi nv001
sudo misa-quan-ly nhat-ky --bi-chan
```

Nhật ký ghi người thực hiện, thời điểm, API, kết quả được phép hay bị chặn, loại, số chứng từ, tổng tiền và mã băm của nội dung đã gửi. Nhật ký không ghi mã cá nhân, mã kết nối MISA và nội dung chi tiết. Khi không ghi được nhật ký, hệ thống từ chối lệnh ghi dữ liệu.

Nhật ký nằm trong `/var/lib/misa-mcp/nhat-ky`, mỗi ngày một tệp. Hệ thống không tự xóa; doanh nghiệp quyết định thời gian lưu trữ.

## 9. Các lớp bảo vệ

| Lớp | Biện pháp |
|---|---|
| Máy chủ | Chỉ đăng nhập SSH bằng khóa; tường lửa chỉ mở cổng SSH, 80, 443; khóa địa chỉ IP dò mật khẩu; tự cài bản vá |
| Dịch vụ | Chạy bằng tài khoản riêng không có quyền quản trị, chỉ ghi được vào thư mục dữ liệu; chỉ nghe trong nội bộ máy |
| Đăng nhập | HTTPS bắt buộc; mã cá nhân ngẫu nhiên 256 bit, có hạn dùng, chỉ lưu bản băm; nhập sai 10 lần thì các lần nhập sai tiếp theo từ mạng đó bị từ chối trong 15 phút, người nhập đúng mã không bị ảnh hưởng; giới hạn số lệnh mỗi phút |
| Dữ liệu | Mặc định chỉ xem; mỗi lệnh ghi phải được người dùng xác nhận; quyền kiểm tra trên nội dung thật sẽ gửi đi |

Không có hệ thống nào an toàn tuyệt đối. Ba điểm doanh nghiệp cần chủ động:

1. Tấn công làm nghẽn quy mô lớn vượt khả năng của một VPS; cân nhắc đặt dịch vụ bảo vệ phía trước khi có nhu cầu.
2. Nhân viên làm lộ mã cá nhân thì người khác có thể sử dụng quyền của nhân viên đó cho tới khi mã bị khóa.
3. Dữ liệu trả về cho Claude được xử lý trên hạ tầng của Anthropic. Doanh nghiệp cần thống nhất chính sách dữ liệu trước khi đưa vào sử dụng.

## 10. Xử lý sự cố

| Tình huống | Cách xử lý |
|---|---|
| Nghi ngờ mã cá nhân bị lộ | `cap-lai-ma` cho người đó, sau đó xem `nhat-ky --nguoi nv001` của hôm nay và thêm `--ngay 2027-01-15` cho từng ngày trước đó |
| Nghi ngờ máy chủ hoặc mã MISA bị lộ | `ngat-tat-ca`; quản trị viên đổi mã kết nối trong AMIS Kế toán; cập nhật `misa.env`; khởi động lại rồi `mo-tat-ca` |
| Dịch vụ không chạy | `sudo journalctl -u misa-mcp -n 50` |
| Bản cập nhật gây lỗi | `sudo mv /opt/misa-mcp /opt/misa-mcp.loi`, `sudo mv /opt/misa-mcp.cu /opt/misa-mcp`, `sudo systemctl restart misa-mcp` |
| Script cài đặt bị ngắt giữa chừng | `sudo dpkg --configure -a`, sau đó chạy lại script |
| Không truy cập được địa chỉ | Kiểm tra bản ghi tên miền, cổng 80 và 443 tại nhà cung cấp VPS, `sudo journalctl -u caddy -n 50` |

## 11. Cập nhật, sao lưu và giám sát

Cập nhật phiên bản mới (giữ nguyên cấu hình, nhân viên và nhật ký):

```bash
cd misa-mcp
git pull
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
```

Script thử bản mới với danh sách nhân viên và vai trò đang dùng trước khi thay; không tương thích thì dừng lại và bản cũ tiếp tục chạy. Sau khi cập nhật, chạy `vai-tro` để xem vai trò nào được xem tất cả: vai trò đó tự động xem được nghiệp vụ mới.

Đổi tên miền: trỏ bản ghi DNS của tên miền mới về máy chủ rồi chạy lại script với tên miền mới. Nhân viên gỡ connector cũ và thêm lại bằng địa chỉ mới.

Sao lưu và khôi phục (dùng chung cho trường hợp chuyển sang VPS khác):

```bash
# Sao lưu: tệp được mã hóa bằng mật khẩu nhập khi chạy
sudo tar -czf - -C / etc/misa-mcp var/lib/misa-mcp | gpg --symmetric --output misa-mcp_$(date +%y%m%d).tgz.gpg

# Chép tệp về máy quản trị (chạy trên máy quản trị)
scp TAI_KHOAN@DIA_CHI_IP:misa-mcp_270115.tgz.gpg .
```

Khôi phục trên máy đã chạy xong script cài đặt:

```bash
sudo systemctl stop misa-mcp
sudo mv /var/lib/misa-mcp /var/lib/misa-mcp.truoc-khoi-phuc
gpg --decrypt misa-mcp_270115.tgz.gpg | sudo tar -xzf - -C /
sudo chown -R misa-mcp:misa-mcp /var/lib/misa-mcp
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
sudo misa-kiem-tra-vps
```

Lần chạy script cuối cùng đặt lại quyền tệp và địa chỉ công khai theo tên miền của máy hiện tại. Khi chuyển sang VPS khác, tắt dịch vụ ở máy cũ bằng `sudo systemctl disable --now misa-mcp misa-mcp-khoi-dong-lai.timer`; nếu không, người đã bị khóa ở máy mới vẫn vào được máy cũ.

Bản sao lưu chứa mã kết nối MISA, chỉ lưu ở nơi quản trị viên truy cập được. Khôi phục thử ít nhất một lần trước khi vận hành chính thức.

Dữ liệu khôi phục quay về đúng thời điểm sao lưu: người bị khóa, mã đã thay, quyền đã thu sau thời điểm đó đều có hiệu lực trở lại. Trước khi cho nhân viên sử dụng, đối chiếu với lịch sử trong `/var/lib/misa-mcp.truoc-khoi-phuc/nhat-ky` (nếu còn), khóa lại người đã nghỉ và chạy `cap-lai-ma` cho người từng đổi mã.

Giám sát: gắn địa chỉ `https://misa.congty.vn/healthz` vào dịch vụ giám sát. Địa chỉ này trả về mã 200 khi hoạt động bình thường, 503 khi tệp nhân viên hoặc vai trò bị hỏng. Kiểm tra dung lượng đĩa hằng tháng bằng `misa-kiem-tra-vps`: khi ổ đĩa hết dung lượng, hệ thống ngừng nhận lệnh ghi và nhân viên không gia hạn được phiên đăng nhập.

Quản trị thứ hai: tạo tài khoản riêng trên VPS với khóa SSH riêng và quyền `sudo`, không dùng chung tài khoản. Lệnh quản lý ghi tên tài khoản thực hiện vào `lich-su-quyen`.
