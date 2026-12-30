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
| VPS | Ubuntu 22.04 hoặc 24.04, từ 1 vCPU, 1 GB RAM, 20 GB ổ đĩa; máy dành riêng, không chạy trang web khác. Khi phục vụ nhiều công ty, xem dung lượng RAM tại mục 12 |
| Tên miền | Một tên miền phụ, ví dụ `misa.congty.vn`, có bản ghi A trỏ về địa chỉ IP của VPS |
| Cổng mạng | Mở cổng 80 và 443 tại trang quản lý của nhà cung cấp VPS |
| Khóa SSH | Đăng nhập VPS bằng khóa SSH (mục 3) |
| MISA | Ứng dụng tích hợp đã được phê duyệt trên developer.misa.vn và mã kết nối của doanh nghiệp (mục 5 của [README](../README.md)) |

Một máy chủ phục vụ được một hoặc nhiều công ty (nhiều mã số thuế) dưới cùng một đơn vị quản trị; mỗi công ty có tên miền, tài khoản hệ thống, cấu hình và dữ liệu tách riêng (mục 12). Người có quyền `sudo` trên máy chủ đọc được dữ liệu của mọi công ty trên máy đó. Vì vậy, các doanh nghiệp không cùng đơn vị quản trị cần sử dụng VPS riêng.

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
| MISA ASP | `ASP_CLIENT_ID`, `ASP_ACCESS_CODE`, `ASP_BRANCH_ID` | MISA Developer; mã kết nối trong asp.misa.vn (tài khoản quản trị); `ASP_BRANCH_ID` chọn từ danh sách lệnh `thu-ket-noi` in ra |
| eSign | `ESIGN_CLIENT_ID`, `ESIGN_CLIENT_SECRET`; bỏ trống `ESIGN_USERNAME`, `ESIGN_PASSWORD` | MISA Developer; mỗi nhân viên tự đăng nhập tài khoản eSign của mình |
| WeSign | `WESIGN_CLIENT_ID`, `WESIGN_CLIENT_SECRET` | MISA Developer; mỗi nhân viên tự đăng nhập tài khoản WeSign của mình |

Lệnh `thu-ket-noi` đăng nhập thật và gọi một API chỉ đọc của từng sản phẩm, in nguyên văn lỗi MISA trả về nếu có. Với AMIS Kế toán, lệnh in thêm tên công ty và `branch_id` của từng đơn vị. Tài khoản meInvoice bật xác thực hai lớp cần đặt thêm `MEINVOICE_DEVICE_ID=misa-mcp` để hệ thống nhớ thiết bị sau lần nhập OTP đầu tiên.

Lần đầu cấu hình CRM hoặc ASP, chạy `misa-quan-ly thu-ket-noi` trước khi bật quyền ghi. Lệnh đối chiếu cách MCP hiểu dữ liệu với dữ liệu thật và ghi ĐÚNG, SAI hoặc CHƯA RÕ cho từng mục. Có dòng SAI thì chưa bật ghi, gửi nguyên các dòng đó cho người phát triển. Dòng CHƯA RÕ thường do chưa có dữ liệu: thêm một bản ghi thử rồi chạy lại.

Giữ `MISA_ALLOW_WRITE=0` trong giai đoạn vận hành thử để toàn hệ thống ở chế độ chỉ xem. Khi cần ghi dữ liệu, thực hiện theo mục 7.

Kiểm tra toàn bộ cấu hình an toàn:

```bash
sudo misa-kiem-tra-vps
```

Chỉ đưa vào sử dụng khi không còn dòng `CHƯA ĐẠT`.

Các lệnh trong mục 4 đến mục 11 viết cho máy chủ có một công ty. Khi máy chủ có từ hai công ty, thêm `--cong-ty <mã công ty>` ngay sau `misa-quan-ly` và thay tên dịch vụ, đường dẫn theo bảng tại mục 12.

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

### Giới hạn theo kho, chi nhánh và người phụ trách

```bash
sudo misa-quan-ly kho
sudo misa-quan-ly gioi-han nv001 --kho KHO_A,KHO_B --chi-nhanh CN1
sudo misa-quan-ly gioi-han nv005 --phu-trach "Nguyễn Văn An"
sudo misa-quan-ly gioi-han nv001 --cho-xem doi_tuong --xac-nhan
sudo misa-quan-ly bo-gioi-han nv001 --xac-nhan
```

| Tùy chọn | Phạm vi |
|---|---|
| `--kho` | Kho trên AMIS Kế toán được xem và lập phiếu |
| `--chi-nhanh` | Chi nhánh được xem công nợ, tồn kho và lập chứng từ |
| `--phu-trach` | Người phụ trách trên CRM; nhiều tên cách nhau bằng dấu phẩy, dùng cho trưởng nhóm |
| `--kho-crm` | Kho trên CRM (CRM có danh sách kho riêng) |
| `--cho-xem` | Nghiệp vụ được xem số liệu của toàn công ty |

Nội dung không nêu trong lệnh được giữ nguyên; ghi `khong` để bỏ một nội dung, ví dụ `--chi-nhanh khong`.

`kho` liệt kê mã kho và mã chi nhánh lấy từ MISA. Giới hạn được đặt cho từng nhân viên và chỉ thu hẹp quyền của vai trò. Người bị giới hạn chỉ được:

- Tra cứu hàng hóa, đơn vị tính, tài khoản kế toán, tồn kho của các kho được giao.
- Lập phiếu nhập, xuất, chuyển, kiểm kê trong các kho được giao; mọi dòng phải ghi rõ kho, phiếu chuyển phải có cả kho xuất và kho nhập thuộc phạm vi.
- Tra cứu công nợ và lập chứng từ mua, bán, thu, chi của chi nhánh được giao, khi đã đặt `--chi-nhanh` và vai trò cho phép.
- Xem kết quả xử lý của các chứng từ do chính mình gửi, khi vai trò có quyền `ket_qua_ghi`.

Các chức năng khác bị chặn vì dữ liệu của MISA không tách được theo kho. Khi công việc yêu cầu, quản trị mở từng nghiệp vụ bằng `--cho-xem`: nhân viên xem được số liệu của **toàn công ty** đối với nghiệp vụ đó. Ví dụ, thủ kho lập phiếu nhập cần `doi_tuong` để tra mã nhà cung cấp. Máy chủ ép kho vào lệnh gửi tới MISA, sau đó kiểm tra lại từng dòng trả về; dòng không xác định được kho thì không hiển thị.

**Giới hạn trên CRM.** Nhân viên chỉ xem, sửa, xóa được khách hàng, liên hệ, đơn hàng do người trong `--phu-trach` phụ trách; bản ghi mới được tự gán người phụ trách. Tên phải trùng khớp với tên trên CRM; lệnh `thu-ket-noi` liệt kê các tên hiện có. CRM chỉ ghi nhận người phụ trách bằng tên, vì vậy hai người dùng không được trùng tên và phải chạy lại lệnh khi đổi tên. Khách hàng và liên hệ trong đơn hàng phải ghi bằng mã, không ghi bằng tên. Nhân viên kinh doanh chưa đặt `--phu-trach` xem được toàn bộ khách hàng.

Đối với nhân viên mới, đặt giới hạn trước khi bàn giao mã cá nhân. Người bị giới hạn chi nhánh bỏ trống tài khoản ngân hàng, hợp đồng và đơn hàng tham chiếu; kế toán chọn khi lập chứng từ trên AMIS. Mở rộng hoặc bỏ giới hạn cần `--xac-nhan`. Khi đổi vai trò, giới hạn được giữ nguyên. Khi đổi mã kho trên MISA, chạy lại lệnh `gioi-han` cho những người được giao kho đó; trong lúc chưa cập nhật, hệ thống không cho người đó lập phiếu. Trước khi quay về phiên bản phần mềm chưa có chức năng này, phải khóa các tài khoản đang bị giới hạn vì phiên bản cũ không đọc được giới hạn.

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

- Giới hạn theo người phụ trách trên CRM mới kiểm thử với dữ liệu mô phỏng. Trước khi giao cho bộ phận kinh doanh, đăng nhập bằng mã của một nhân viên và đối chiếu danh sách khách hàng với CRM.
- MISA không có API đọc lại chứng từ đã ghi, nên không thể cấp quyền "xem chứng từ".
- Trong phần mềm MISA, chứng từ do hệ thống đẩy lên đi chung một kết nối. Để biết nhân viên nào thực hiện, tra cứu nhật ký ở mục 8.
- Việc ẩn giá dựa trên tên trường dữ liệu MISA trả về. Kiểm tra lại với dữ liệu thật của doanh nghiệp trước khi giao cho thủ kho và bộ phận kinh doanh. Hóa đơn điện tử meInvoice không thuộc phạm vi ẩn giá; tệp hóa đơn đầu vào (PDF, ZIP) bị chặn tải với vai trò ẩn giá.
- Danh sách nhân viên, vai trò và nhật ký tách riêng theo từng công ty. Người làm việc cho hai công ty có hai mã cá nhân; khóa ở một công ty không khóa ở công ty còn lại (mục 12).
- Ký số eSign và WeSign dùng phiên riêng của từng người, mới kiểm thử với MISA giả lập, chưa chạy với tài khoản ký số thật.

### Ký số eSign và WeSign

Không vai trò mẫu nào có quyền ký. Cấp `ghi ky_so` (ký số), `ghi tai_lieu_ky` (gửi mời ký), `xoa tai_lieu_ky` (hủy tài liệu) cho đúng người cần dùng.

- Mỗi người tự đăng nhập tài khoản ký số của mình trên trang của máy chủ, qua đường dẫn dùng một lần, hiệu lực 10 phút. Quản trị không giữ mật khẩu ký số của nhân viên.
- Phiên chỉ nằm trong bộ nhớ, tối đa 12 giờ, mất khi khóa người, đổi mã hoặc khởi động lại dịch vụ. Tệp đã ký cũng chỉ nằm trong bộ nhớ: tải về ngay sau khi ký.
- Nhật ký ghi người ký, tài khoản eSign, chứng thư, tên tệp, SHA-256 và người nhận; không ghi mật khẩu, OTP, token.
- Sự kiện `ky_so_sai_nguoi` trong nhật ký nghĩa là có người mở đường dẫn cấp cho người khác: cần xác minh với cả hai bên.

## 7. Bật quyền ghi dữ liệu

Công tắc ghi áp dụng cho toàn công ty. Thực hiện lần lượt, ngoài giờ cao điểm:

1. Chạy `sudo misa-quan-ly thu-ket-noi`, chép `branch_id` của đơn vị hạch toán vào `AMISKT_BRANCH_ID` trong `/etc/misa-mcp/misa.env`. Thiếu giá trị này, chứng từ không ghi chi nhánh sẽ bị từ chối.
2. Chạy `sudo misa-quan-ly ds`. Người chưa được phép ghi thì chuyển sang một vai trò chỉ xem trước khi bật, ví dụ tạo bằng `them-vai-tro ke-toan-chi-xem "Kế toán chỉ xem" --giong ke-toan-vien --bot-ghi tat-ca --xac-nhan`.
3. Đặt `MISA_ALLOW_WRITE=1`, khởi động lại dịch vụ.
4. Kế toán trưởng tạo thử một đơn vị tính, sau đó một chứng từ giá trị nhỏ, rồi đưa chứng từ vào sổ theo hướng dẫn bên dưới và đối chiếu số lượng, giá trị tồn kho.
5. Triển khai lần lượt cho từng bộ phận. Thủ kho lập phiếu cần mã đối tượng, tài khoản và kết quả xử lý:
   `sudo misa-quan-ly sua-vai-tro thu-kho --them-xem doi_tuong,tai_khoan,ket_qua_ghi --xac-nhan`.
   Phiếu kiểm kê yêu cầu giá trị sổ sách nên giao cho kế toán.

### Đưa chứng từ vào sổ

Chứng từ do nhân viên gửi chưa vào sổ ngay. AMIS Kế toán lưu thành đề nghị, kế toán kiểm tra và quyết định:

1. Mở danh sách chứng từ của phân hệ, ví dụ **Kho > Nhập kho** hoặc **Bán hàng > Bán hàng**.
2. Bấm nút ba chấm cạnh nút **Thêm**, chọn **Sinh chứng từ từ đề nghị lập CT kế toán**. Phân hệ chưa có chứng từ nào thì bấm **Xem danh sách chứng từ** trước; không thấy nút thì cuộn ngang sang phải.
3. Chọn khoảng ngày, bấm **Lấy dữ liệu**.
4. Kiểm tra từng đề nghị, bấm **Lập CT kế toán**. Có thể chọn nhiều đề nghị để lập cùng lúc.
5. Trong danh sách chứng từ, chọn một hoặc nhiều chứng từ vừa lập, bấm **Ghi sổ**. Tồn kho và công nợ chỉ thay đổi sau bước này. Đơn đặt hàng, đơn mua hàng, hóa đơn bán hàng và phiếu kiểm kê không có bước này.

Khi AMIS báo "Không thành công", bấm **Xem danh sách lỗi** để đọc nguyên nhân. Trong cùng một ngày, lập chứng từ nhập, mua trước chứng từ xuất, bán: AMIS tính tồn theo thứ tự lập, lập ngược thứ tự thì báo xuất vượt tồn dù cuối ngày đủ hàng.

| Phân hệ | Danh sách | Loại chứng từ xử lý tại màn hình đề nghị |
|---|---|---|
| Kho | Nhập kho, Xuất kho, Chuyển kho, Kiểm kê | Mỗi danh sách một loại |
| Bán hàng | Bán hàng | Bán hàng, Đơn hàng, Hóa đơn bán hàng, Bán trả lại, Bán giảm giá |
| Mua hàng | Mua hàng | Mua hàng, Mua dịch vụ, Mua trả lại, Mua giảm giá, Đơn mua hàng |
| Tiền mặt | Thu, chi tiền | Phiếu thu, Phiếu chi |
| Tiền gửi | Thu, chi tiền | Thu tiền gửi, chi tiền gửi |
| Tổng hợp | Chứng từ nghiệp vụ khác | Chứng từ khác |

Không gửi lại chứng từ khi chưa thấy trong danh sách chứng từ: gửi lại tạo ra hai đề nghị trùng nhau. Danh mục (kho, hàng hóa, khách hàng) vào phần mềm sau khoảng một phút, không cần thao tác này.

Đề nghị gửi nhầm và chưa lập thành chứng từ có thể xóa qua Claude nếu vai trò có quyền xóa loại chứng từ đó. Tài khoản bị giới hạn theo kho chỉ xóa được đề nghị do chính mình gửi. MISA không có API đọc lại đề nghị, vì vậy cần mở màn hình đề nghị để xác nhận. Đề nghị đã lập thành chứng từ phải xử lý trực tiếp trên AMIS Kế toán. MISA vẫn báo thành công khi đề nghị đã lập hoặc mã không tồn tại, dù không xóa gì.

Lưu ý theo loại nghiệp vụ:

- **Đối chiếu số tiền:** hệ thống tính lại mọi số tiền từ số lượng, đơn giá, tỷ giá, thuế suất, chiết khấu và phí. Lệch quá mức làm tròn thì lệnh bị chặn hoặc có cảnh báo, nêu số đang ghi và số tính lại. Khi sửa số lượng, tỷ lệ sau khi xem trước, bỏ các số tiền cũ để hệ thống tính lại.
- **Tiền thuế GTGT:** AMIS ghi sổ đúng số thuế được gửi, không tính lại. Số thuế khác thuế suất nhân tiền hàng (bán bất động sản trừ giá đất, hàng biếu tặng, điều chỉnh thuế, tính trên chênh lệch) vẫn gửi được, kèm cảnh báo nêu số chênh; người duyệt cần đối chiếu hóa đơn. Lệnh bị chặn khi thuế suất 0% hoặc không chịu thuế mà có tiền thuế, hoặc tiền thuế lớn hơn tiền hàng.
- **Ngoại tệ:** bật "Có phát sinh nghiệp vụ liên quan đến ngoại tệ" tại Tùy chọn chung > Tiền tệ trước khi lập chứng từ. Nếu chưa bật, AMIS báo "Loại tiền ... không có trong danh mục Loại tiền"; sau khi bật, lập lại đúng đề nghị đó, không cần gửi lại.
- **Chiết khấu:** phải chọn kiểu chiết khấu (`discount_type`); có tỷ lệ hoặc số tiền mà thiếu trường này thì lệnh bị chặn. Ghi tỷ lệ hoặc số tiền ở đầu phiếu, hệ thống tự chia xuống từng dòng. Trả lại và giảm giá hàng mua không có cột chiết khấu trên AMIS, hệ thống trừ chiết khấu thẳng vào đơn giá và nêu rõ trong bản xem trước. Trả lại, giảm giá hàng mua có đơn giá lẻ: không sửa ô số lượng, đơn giá trên chứng từ vì AMIS tính lại theo đơn giá đã làm tròn.
- **Hàng khuyến mại:** ghi đơn giá 0. AMIS vẫn cộng vào công nợ nếu dòng khuyến mại có đơn giá, nên lệnh bị chặn. Dòng khuyến mại có tiền thuế cũng bị chặn ở chứng từ có công nợ.
- **Mua hàng có chiết khấu:** cột "Tổng tiền TT" trên màn hình đề nghị hiển thị thấp hơn đúng bằng tiền chiết khấu; chứng từ lập ra vẫn đúng, đối chiếu số trên chứng từ.
- **Phí mua hàng:** ghi tổng phí ở đầu phiếu (chia theo giá trị) hoặc ghi ở từng dòng. Khoản này chỉ tăng giá trị nhập kho, không sinh bút toán. Phải lập thêm chứng từ Mua dịch vụ đánh dấu "Là chi phí mua hàng" cho đúng bên thu phí.
- **Hàng nhập khẩu:** dùng mã nghiệp vụ 318 tới 322 (qua kho) hoặc 324 tới 328 (không qua kho), ghi thuế suất nhập khẩu, thuế suất GTGT và thuế suất tiêu thụ đặc biệt nếu có; hệ thống tự tính tiền thuế và giá trị nhập kho. Hàng không qua kho ghi Nợ tài khoản chi phí (thường là 632), không ghi 15x. Phí trước hải quan tính vào cả giá tính thuế và giá trị nhập kho; phí hàng về kho chỉ vào giá trị nhập kho. Số thuế theo tờ khai lệch ít so với công thức thì được giữ, kèm cảnh báo. Phí trước hải quan chỉ ghi ở một ô, nguyên tệ hoặc tiền hạch toán; ghi cả hai là tính hai lần. Tỷ giá hải quan lệch tỷ giá hạch toán quá 10% có cảnh báo, quá 50% bị chặn. Thuế bổ sung, thuế tuyệt đối: ghi số tiền thuế theo tờ khai, bỏ thuế suất. Hải quan áp giá tính thuế khác giá mua, hoặc hàng mẫu nhập khẩu 0 đồng: ghi giá tính thuế theo tờ khai (`import_tax_rate_price`), hệ thống tính thuế theo giá này.
- **Mua hàng trong nước:** không ghi riêng thuế tiêu thụ đặc biệt; khoản này nằm trong đơn giá.

Quy trình đã được kiểm chứng ngày 30 và 31/12/2026 trên AMIS Kế toán dùng thử với đủ 19 loại chứng từ, gồm cả mua, bán, thu, chi bằng USD, hàng nhập khẩu qua kho và không qua kho, thuế tiêu thụ đặc biệt, phí mua hàng, chiết khấu trên các loại chứng từ có trường chiết khấu, xóa đề nghị; tồn kho và công nợ sau khi ghi sổ khớp số tính trước. Chưa chạy thử: hàng nhập khẩu không qua kho trả tiền ngay (mã 325 tới 328), thuế bảo vệ môi trường, chiết khấu bằng ngoại tệ khi trả lại hoặc giảm giá hàng mua, tổng chiết khấu trên chứng từ nghiệp vụ khác.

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
| Bản cập nhật không khởi động được | Script tự quay về bản trước cho mọi công ty và giữ bản lỗi tại `/opt/misa-mcp.hong` |
| Bản cập nhật khởi động được nhưng phát sinh lỗi khi sử dụng | `sudo mv /opt/misa-mcp /opt/misa-mcp.loi`, `sudo mv /opt/misa-mcp.cu /opt/misa-mcp`, sau đó khởi động lại dịch vụ của mọi công ty, ví dụ `sudo systemctl restart misa-mcp misa-mcp-congtyb` |
| Script cài đặt bị ngắt giữa chừng | `sudo dpkg --configure -a`, sau đó chạy lại script |
| Không truy cập được địa chỉ | Kiểm tra bản ghi tên miền, cổng 80 và 443 tại nhà cung cấp VPS, `sudo journalctl -u caddy -n 50` |

## 11. Cập nhật, sao lưu và giám sát

Cập nhật phiên bản mới (giữ nguyên cấu hình, nhân viên và nhật ký):

```bash
cd misa-mcp
git pull
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
```

Mã chương trình dùng chung cho mọi công ty trên máy: chạy script cho một công ty bất kỳ sẽ cập nhật cho tất cả. Script thử bản mới với danh sách nhân viên và vai trò của từng công ty trước khi thay; không tương thích với một công ty thì dừng lại và bản cũ tiếp tục chạy cho mọi công ty. Sau khi thay, script khởi động lại và kiểm tra lần lượt từng công ty; bản mới không khởi động được thì tự quay về bản trước. Sau khi cập nhật, chạy `vai-tro` để xem vai trò nào được xem tất cả: vai trò đó tự động xem được nghiệp vụ mới.

Đổi tên miền: trỏ bản ghi DNS của tên miền mới về máy chủ rồi chạy lại script với tên miền mới. Script thông báo việc đổi tên miền và chờ 10 giây để người quản trị có thể dừng lại; khi mục đích là thêm công ty, cần ghi kèm `--cong-ty` (mục 12). Nhân viên gỡ connector cũ và thêm lại bằng địa chỉ mới.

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

## 12. Phục vụ nhiều công ty trên một máy chủ

### Mô hình

```mermaid
flowchart LR
  A[Nhân viên công ty A] -->|misa.congty.vn| C[Caddy: HTTPS]
  B[Nhân viên công ty B] -->|misa-b.congty.vn| C
  subgraph M[Một VPS]
    C --> D[Dịch vụ misa-mcp]
    C --> E[Dịch vụ misa-mcp-congtyb]
    D --- F[(Cấu hình, nhân viên, nhật ký của công ty A)]
    E --- G[(Cấu hình, nhân viên, nhật ký của công ty B)]
  end
  D -->|Mã kết nối của A| H[Open API của MISA]
  E -->|Mã kết nối của B| H
```

Mỗi công ty chạy bằng một tài khoản hệ thống riêng, không đọc được tệp của công ty khác. Mã cá nhân, phiên đăng nhập và quyền của công ty này không có giá trị tại công ty kia, kể cả khi hai người cùng mang mã nhân viên `nv001`.

| Thành phần | Công ty cài đầu tiên | Công ty thêm sau, ví dụ mã `congtyb` |
|---|---|---|
| Mã dùng với `--cong-ty` | `mac-dinh` | `congtyb` |
| Tệp cấu hình | `/etc/misa-mcp/misa.env` | `/etc/misa-mcp-congtyb/misa.env` |
| Nhân viên, vai trò, nhật ký | `/var/lib/misa-mcp` | `/var/lib/misa-mcp-congtyb` |
| Dịch vụ và tài khoản hệ thống | `misa-mcp` | `misa-mcp-congtyb` |
| Cổng nội bộ | 8790 | Script tự chọn từ 8791, giữ nguyên khi chạy lại |
| Chương trình | `/opt/misa-mcp` (dùng chung) | `/opt/misa-mcp` (dùng chung) |

### Dung lượng RAM

Theo số đo thực tế, mỗi công ty sử dụng 60 đến 100 MB RAM:

| Số công ty | RAM cho các dịch vụ MISA MCP |
|---|---|
| 1 | 60 đến 100 MB |
| 2 | 120 đến 200 MB |
| 3 | 180 đến 300 MB |
| 5 | 300 đến 500 MB |

Các dòng từ hai công ty trở lên được tính bằng số công ty nhân với số đo của một công ty, chưa gồm hệ điều hành, Caddy và phần bộ nhớ dùng khi cài bản cập nhật. Mức trần 768 MB áp dụng cho từng công ty là giới hạn chặn sự cố, không phải bộ nhớ giữ trước. Kiểm tra RAM còn trống bằng `free -m` trước khi thêm công ty; cột `available` cần lớn hơn 300 MB (mức khuyến nghị, chưa đo tải).

### Thêm một công ty

1. Tạo bản ghi A cho tên miền phụ mới, ví dụ `misa-b.congty.vn`, trỏ về địa chỉ IP của VPS.
2. Chọn mã công ty: chữ thường không dấu và số, từ 2 đến 20 ký tự, ví dụ `congtyb` hoặc mã số thuế.
3. Chạy script kèm mã công ty:

```bash
cd misa-mcp
sudo bash trien-khai/cai-dat-vps.sh misa-b.congty.vn --cong-ty congtyb
```

4. Khai báo thông tin kết nối MISA của công ty mới, khởi động lại và thử kết nối:

```bash
sudo nano /etc/misa-mcp-congtyb/misa.env
sudo systemctl restart misa-mcp-congtyb
sudo misa-quan-ly --cong-ty congtyb thu-ket-noi
```

Đối chiếu tên công ty và mã số thuế trong kết quả `thu-ket-noi` với công ty đang khai báo. Không chép nguyên tệp `misa.env` của công ty khác: nhân viên công ty này sẽ đọc được sổ sách của công ty kia. ClientID có thể dùng chung cho nhiều mã số thuế; mã kết nối do từng công ty cấp riêng.

5. Thêm nhân viên, sau đó kiểm tra toàn bộ máy chủ:

```bash
sudo misa-quan-ly --cong-ty congtyb them "Nguyễn Văn A" --vai-tro ke-toan-vien
sudo misa-kiem-tra-vps
```

Công ty mới bắt đầu với vai trò mẫu và ở chế độ chỉ xem. Vai trò đã sửa ở công ty khác không tự áp dụng; khi cần dùng lại, thực hiện:

```bash
sudo misa-quan-ly --cong-ty mac-dinh xuat-vai-tro > vai-tro.json
sudo misa-quan-ly --cong-ty congtyb ap-dung-vai-tro < vai-tro.json
sudo misa-quan-ly --cong-ty congtyb ap-dung-vai-tro --xac-nhan < vai-tro.json
```

### Quản lý đúng công ty

```bash
sudo misa-quan-ly cong-ty
sudo misa-quan-ly --cong-ty congtyb ds
sudo misa-quan-ly --cong-ty congtyb khoa nv001
```

Lệnh thứ nhất liệt kê các công ty, tên miền và trạng thái. Khi máy có từ hai công ty, lệnh không ghi `--cong-ty` bị từ chối và không thay đổi dữ liệu. Tên công ty đang thao tác hiển thị ở dòng đầu; các lệnh xuất ra tệp không bị ảnh hưởng bởi dòng này.

Lệnh `ngat-tat-ca` chỉ ngắt công ty được chọn. Khi nghi ngờ cả máy chủ bị xâm nhập, chạy lệnh này cho từng công ty và đổi mã kết nối MISA của tất cả các công ty.

### Người làm việc cho hai công ty

Cấp cho người đó một mã cá nhân tại mỗi công ty:

```bash
sudo misa-quan-ly --cong-ty mac-dinh them "Trần Thị B" --vai-tro ke-toan-vien
sudo misa-quan-ly --cong-ty congtyb them "Trần Thị B" --vai-tro ke-toan-vien
```

Trong Claude, người dùng thêm hai connector, mỗi connector một địa chỉ và một mã:

| Tên connector (ví dụ) | Địa chỉ | Mã cá nhân |
|---|---|---|
| MISA Công ty A | `https://misa.congty.vn/mcp` | Mã do công ty A cấp |
| MISA Công ty B | `https://misa-b.congty.vn/mcp` | Mã do công ty B cấp |

Đặt tên connector theo tên công ty. Trong mỗi cuộc trò chuyện chỉ bật connector của công ty đang làm việc, đặc biệt khi ghi dữ liệu, để tránh ghi nhầm chứng từ sang công ty khác. Tài khoản Claude miễn phí chỉ thêm được một connector tùy chỉnh ([tài liệu Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), tra ngày 30/12/2026); người làm hai công ty cần gói trả phí.

Với Claude Code, đặt hai tên khác nhau:

```bash
claude mcp add --transport http misa-congty-a https://misa.congty.vn/mcp
claude mcp add --transport http misa-congty-b https://misa-b.congty.vn/mcp
```

Khi người này nghỉ việc, khóa mã tại từng công ty.

### Ngừng phục vụ một công ty

```bash
sudo systemctl disable --now misa-mcp-congtyb
```

Dịch vụ dừng ngay và không tự khởi động lại; cấu hình, danh sách nhân viên và nhật ký được giữ nguyên. Các lần cập nhật sau không khởi động lại công ty đã ngừng. Để gỡ tên miền của công ty này khỏi Caddy, chạy lại script cho một công ty đang hoạt động. Để phục vụ trở lại, chạy script với tên miền và mã của công ty đó. Khi ngừng hẳn, quản trị viên thu hồi mã kết nối trong phần mềm MISA của công ty.

Việc lưu trữ hoặc hủy dữ liệu của công ty đã ngừng do doanh nghiệp quyết định theo quy định lưu trữ chứng từ; bộ cài không kèm lệnh xóa.

### Sao lưu và khôi phục từng công ty

```bash
sudo tar -czf - -C / etc/misa-mcp-congtyb var/lib/misa-mcp-congtyb | gpg --symmetric --output misa-mcp-congtyb_$(date +%y%m%d).tgz.gpg
```

Sao lưu mỗi công ty một tệp với mật khẩu riêng để có thể bàn giao dữ liệu của một công ty mà không kèm dữ liệu của công ty khác. Khôi phục trên máy đã chạy script cho công ty đó:

```bash
sudo systemctl stop misa-mcp-congtyb
sudo mv /var/lib/misa-mcp-congtyb /var/lib/misa-mcp-congtyb.truoc-khoi-phuc
gpg --decrypt misa-mcp-congtyb_270115.tgz.gpg | sudo tar -xzf - -C /
sudo chown -R misa-mcp-congtyb:misa-mcp-congtyb /var/lib/misa-mcp-congtyb
sudo bash trien-khai/cai-dat-vps.sh misa-b.congty.vn --cong-ty congtyb
sudo misa-kiem-tra-vps
```

Khi cổng nội bộ trong bản sao lưu trùng với công ty khác trên máy mới, script tự cấp cổng khác. Các lưu ý về thời điểm khôi phục tại mục 11 áp dụng cho từng công ty.

Giám sát: gắn địa chỉ `/healthz` của từng tên miền vào dịch vụ giám sát.
