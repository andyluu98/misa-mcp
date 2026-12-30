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

Khai báo thông tin kết nối MISA rồi khởi động lại dịch vụ:

```bash
sudo nano /etc/misa-mcp/misa.env
sudo systemctl restart misa-mcp
```

Chỉ điền các sản phẩm sẽ sử dụng. Giữ `MISA_ALLOW_WRITE=0` trong giai đoạn vận hành thử để toàn hệ thống ở chế độ chỉ xem; chuyển thành `1` khi đã sẵn sàng cho phép ghi dữ liệu.

Kiểm tra toàn bộ cấu hình an toàn:

```bash
sudo misa-kiem-tra-vps
```

Chỉ đưa vào sử dụng khi không còn dòng `CHƯA ĐẠT`.

## 5. Quản lý nhân viên

| Việc cần làm | Lệnh |
|---|---|
| Thêm nhân viên | `sudo misa-quan-ly them "Nguyễn Văn A" --vai-tro ke-toan-vien` |
| Thêm với thời hạn riêng | `sudo misa-quan-ly them "Trần Thị B" --vai-tro thu-kho --ngay 90` |
| Xem danh sách | `sudo misa-quan-ly ds` |
| Đổi vai trò | `sudo misa-quan-ly doi-vai-tro nv001 ke-toan-truong` |
| Nhân viên nghỉ việc | `sudo misa-quan-ly khoa nv001` |
| Lộ mã hoặc hết hạn | `sudo misa-quan-ly cap-lai-ma nv001` |
| Ngắt khẩn cấp toàn công ty | `sudo misa-quan-ly ngat-tat-ca` |
| Mở lại | `sudo misa-quan-ly mo-tat-ca` |

Mã cá nhân chỉ hiển thị một lần khi cấp. Gửi riêng cho đúng người, không gửi vào nhóm chat. Khóa, đổi vai trò và cấp lại mã có hiệu lực ngay ở lệnh kế tiếp, không cần khởi động lại dịch vụ.

Gửi kèm cho nhân viên [hướng dẫn kết nối](02_huong-dan-nhan-vien.md).

## 6. Vai trò và quyền

| Mã vai trò | Được xem | Được ghi | Được xóa |
|---|---|---|---|
| `giam-doc` | Tất cả | Không | Không |
| `ke-toan-truong` | Tất cả | Danh mục, chứng từ, hóa đơn nháp, phát hành hóa đơn, hóa đơn đầu vào | Đề nghị sinh chứng từ, hóa đơn nháp |
| `ke-toan-vien` | Danh mục kế toán, tồn kho, công nợ, hóa đơn | Chứng từ, hóa đơn nháp; không phát hành | Không |
| `thu-kho` | Hàng hóa, kho, tồn kho; ẩn giá mua, giá vốn | Chứng từ nhập, xuất, chuyển, kiểm kê kho | Không |
| `kinh-doanh` | Khách hàng, đơn hàng trên CRM, hàng hóa, tồn kho; ẩn giá mua, giá vốn | Khách hàng, đơn hàng trên CRM | Không |

Nguyên tắc: API chưa được xếp vào nghiệp vụ nào thì bị chặn. Ký số eSign và gửi tài liệu WeSign không thuộc vai trò mẫu nào; doanh nghiệp tự cấp khi cần.

Sửa vai trò hoặc thêm vai trò mới:

```bash
sudo misa-quan-ly xuat-vai-tro
sudo nano /var/lib/misa-mcp/vai-tro.json
sudo misa-quan-ly vai-tro
```

Tệp vai trò sai cấu trúc hoặc bị mất thì hệ thống chặn tất cả người dùng cho tới khi khôi phục. Để quay về vai trò mẫu: chuyển tệp `vai-tro.json` đi nơi khác rồi chạy `sudo misa-quan-ly dung-vai-tro-mau`.

### Giới hạn cần biết

- Quyền chia theo loại nghiệp vụ, chưa chia theo từng kho hoặc từng chi nhánh: thủ kho của kho A vẫn xem được tồn kho của kho B.
- Trong phần mềm MISA, chứng từ do hệ thống đẩy lên đi chung một kết nối. Để biết nhân viên nào thực hiện, tra cứu nhật ký ở mục 7.
- Việc ẩn giá dựa trên tên trường dữ liệu MISA trả về. Kiểm tra lại với dữ liệu thật của doanh nghiệp trước khi giao cho thủ kho và bộ phận kinh doanh.
- Nhân viên có quyền ghi chứng từ không xem được kết quả xử lý của toàn công ty nếu vai trò không có nghiệp vụ `ket_qua_ghi`.

## 7. Nhật ký

```bash
sudo misa-quan-ly nhat-ky
sudo misa-quan-ly nhat-ky --ngay 2027-01-15 --nguoi nv001
sudo misa-quan-ly nhat-ky --bi-chan
```

Nhật ký ghi người thực hiện, thời điểm, API, kết quả được phép hay bị chặn, loại, số chứng từ, tổng tiền và mã băm của nội dung đã gửi. Nhật ký không ghi mã cá nhân, mã kết nối MISA và nội dung chi tiết. Khi không ghi được nhật ký, hệ thống từ chối lệnh ghi dữ liệu.

Nhật ký nằm trong `/var/lib/misa-mcp/nhat-ky`, mỗi ngày một tệp. Hệ thống không tự xóa; doanh nghiệp quyết định thời gian lưu trữ.

## 8. Các lớp bảo vệ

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

## 9. Xử lý sự cố

| Tình huống | Cách xử lý |
|---|---|
| Nghi ngờ mã cá nhân bị lộ | `cap-lai-ma` cho người đó, sau đó xem `nhat-ky --nguoi` |
| Nghi ngờ máy chủ hoặc mã MISA bị lộ | `ngat-tat-ca`; quản trị viên đổi mã kết nối trong AMIS Kế toán; cập nhật `misa.env`; khởi động lại rồi `mo-tat-ca` |
| Dịch vụ không chạy | `sudo journalctl -u misa-mcp -n 50` |
| Không truy cập được địa chỉ | Kiểm tra bản ghi tên miền, cổng 80 và 443 tại nhà cung cấp VPS, `sudo journalctl -u caddy -n 50` |

## 10. Cập nhật và sao lưu

Cập nhật phiên bản mới (giữ nguyên cấu hình, nhân viên và nhật ký):

```bash
cd misa-mcp
git pull
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
```

Sao lưu hai thư mục `/etc/misa-mcp` và `/var/lib/misa-mcp`. Bản sao lưu chứa mã kết nối MISA, cần được mã hóa và lưu ở nơi chỉ quản trị viên truy cập được.
