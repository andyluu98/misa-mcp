# MISA MCP

MCP server kết nối Claude (Claude Desktop, Claude Code) và các trợ lý AI hỗ trợ giao thức MCP với toàn bộ Open API của MISA. Người dùng làm việc với dữ liệu kế toán, hóa đơn, kho, khách hàng bằng ngôn ngữ tự nhiên; MCP tự xác thực, gọi đúng API và kiểm soát các lệnh ghi dữ liệu.

## 1. Phạm vi chức năng

MCP bao phủ 180 API của 7 sản phẩm trên cổng MISA Developer (danh mục cập nhật tháng 12/2026):

| Mã | Sản phẩm | Số API | Nghiệp vụ chính |
|---|---|---|---|
| AMISKT | AMIS Kế toán | 48 | Danh mục (đối tượng, vật tư hàng hóa, kho, đơn vị tính, tài khoản...), chứng từ bán hàng, mua hàng, thu chi, kho; kết quả xử lý |
| MEINVOICE | Hóa đơn điện tử meInvoice | 31 | Mẫu hóa đơn, hóa đơn nháp, phát hành, ký số, tra cứu, biên lai |
| MEINVOICEBOT | Xử lý hóa đơn (hóa đơn đầu vào) | 14 | Hóa đơn đầu vào, hóa đơn đầu ra, nhà cung cấp, tệp XML, PDF |
| AMISCRM | AMIS CRM | 33 | Khách hàng, liên hệ, hàng hóa, đơn hàng, kho hàng |
| ASP | MISA ASP | 28 | Danh mục và chứng từ cho đơn vị hành chính sự nghiệp |
| ESIGN | Chữ ký số từ xa eSign | 10 | Chứng thư số, ký số tệp, trạng thái giao dịch ký |
| WESIGN | Tài liệu điện tử WeSign | 16 | Tài liệu, luồng ký, trạng thái tài liệu |

Danh mục đầy đủ nằm trong `src/catalog.json`, gồm mô tả, tham số và body mẫu của từng API.

## 2. Công cụ MCP

| Công cụ | Chức năng |
|---|---|
| `misa_status` | Kiểm tra sản phẩm nào đã cấu hình đủ, chế độ ghi đang bật hay tắt |
| `misa_list_endpoints` | Tìm API theo từ khóa tiếng Việt (có dấu hoặc không dấu) và theo sản phẩm |
| `misa_describe_endpoint` | Xem chi tiết tham số, body mẫu của một API |
| `misa_read_endpoint` | Gọi một API loại đọc theo mã; không ghi được dữ liệu |
| `misa_call_endpoint` | Gọi một API theo mã (ví dụ `AMISKT:14`), tự xác thực |
| `misa_call` | Gọi API theo đường dẫn, dùng khi MISA bổ sung API mới |
| `amiskt_get_dictionary` | Đọc nhanh danh mục AMIS Kế toán |
| `amiskt_callback_results` | Xem kết quả xử lý các lệnh ghi của AMIS Kế toán |
| `meinvoice_verify_2fa` | Nhập mã OTP khi tài khoản meInvoice bật xác thực hai lớp |
| `ky_so_tep` | Đưa tệp vào để ký hoặc gửi mời ký, lấy tệp kết quả |
| `esign_login`, `esign_verify_otp`, `esign_gui_lai_otp` | Đăng nhập eSign. Ở chế độ máy chủ, mật khẩu và OTP nhập trên trang riêng, không nhập trong khung chat |
| `esign_chung_thu`, `esign_ky_tep`, `esign_ket_qua` | Xem chứng thư, ký số PDF, XML, Word, Excel, theo dõi và nhận tệp đã ký |
| `wesign_login_url`, `wesign_set_sid` | Đăng nhập WeSign |
| `wesign_gui_ky`, `wesign_tao_lo`, `wesign_trang_thai`, `wesign_huy`, `wesign_tai_ban_ky` | Gửi mời ký, tạo lô từ mẫu, theo dõi, hủy, tải bản đã ký |

Cách xác thực từng sản phẩm được xử lý tự động: AMIS Kế toán và ASP dùng mã kết nối (access_code); meInvoice dùng tài khoản meInvoice; Xử lý hóa đơn dùng hai bước xác thực và tự điền mã đơn vị vào đường dẫn; AMIS CRM dùng api-key cùng AppID. eSign và WeSign cần người dùng nhập OTP hoặc đăng nhập trên trình duyệt theo quy định bảo mật của MISA. Các API lấy token, đăng nhập trong danh mục được đánh dấu không gọi trực tiếp (`callable: false`) vì MCP tự xác thực; đăng nhập eSign, WeSign và xác thực OTP dùng các công cụ riêng ở bảng trên.

Với Xử lý hóa đơn, `XLHD_ORGANIZATION_ID` chỉ bắt buộc khi tài khoản có nhiều đơn vị và API cần mã đơn vị; nếu thiếu, MCP trả danh sách đơn vị để chọn.

## 3. Cơ chế an toàn

- **Mặc định chỉ đọc.** Mọi lệnh tạo, sửa, xóa, phát hành, ký số, tải lên đều bị chặn cho tới khi đặt `MISA_ALLOW_WRITE=1`. Các lệnh gửi mã OTP (đăng nhập eSign, gửi lại OTP, lấy token meInvoice) bị giới hạn tối đa 3 lần mỗi 10 phút và không bao giờ tự gửi lại.
- **Người dùng xác nhận trực tiếp.** Với client hỗ trợ hộp hỏi của MCP (elicitation), mỗi lệnh ghi hiện tóm tắt nội dung và chỉ thực hiện khi người dùng bấm đồng ý; trợ lý AI không tự xác nhận thay. Với client chưa hỗ trợ, dùng mã xác nhận như mô tả dưới đây.
- **Phân loại đọc/ghi theo danh sách duyệt sẵn.** Mỗi API trong `src/catalog.json` có cờ `read` đã rà soát thủ công. Với `misa_call` (đường dẫn tự do), chỉ GET hoặc POST trùng khớp chính xác một API đọc trong danh mục mới được coi là đọc; mọi trường hợp còn lại là ghi. Đường dẫn chứa `?`, `#`, `..`, `\`, khoảng trắng bị từ chối.
- **Xác nhận từng lệnh ghi bằng mã xác nhận.** Lần gọi thứ nhất trả bản xem trước và `confirm_code`. Lệnh chỉ thực hiện khi gọi lại đúng nội dung đó kèm `confirm_token` bằng mã vừa nhận. Mã ngẫu nhiên, dùng đúng một lần (kể cả khi gửi đồng thời nhiều lệnh), hiệu lực 10 phút và chỉ khớp đúng nội dung đã xem trước; thay đổi bất kỳ chi tiết nào đều phải xem trước lại. Gửi lại mã đã dùng sẽ bị từ chối và không được cấp mã mới, tránh ghi trùng.
- **Ký số đi đường riêng.** Lệnh ký số và gửi tài liệu ký không thực hiện được qua `misa_call`, `misa_call_endpoint`. Mỗi lần đồng ý chỉ gửi đúng một yêu cầu ký; lỗi mạng hoặc quá hạn không tự ký lại.
- **Chặn các đường vòng.** Header đổi phương thức (`X-HTTP-Method-Override`...), header ghi đè xác thực, khóa trùng chỉ khác chữ hoa và lệnh GET vào đường dẫn ghi đều bị từ chối. MCP không tự đi theo chuyển hướng (3xx) để token không bị gửi sang máy chủ khác. Địa chỉ chuyển về của WeSign chỉ nhận các tên miền MISA, có thể bổ sung bằng `WESIGN_REDIRECT_HOSTS`.
- **Không tự gửi lại lệnh ghi.** Chỉ lệnh đọc được tự thử lại khi lỗi mạng hoặc máy chủ bận. Lệnh ghi gặp lỗi mạng trả `outcome: "UNKNOWN"`: cần kiểm tra trên MISA trước, không gọi lại để tránh tạo trùng chứng từ.
- **Che thông tin nhạy cảm.** Client Secret, mật khẩu, mã kết nối, API key và token không xuất hiện trong kết quả trả về, kể cả ở dạng mã hóa URL, JSON escape, base64. Mã số thuế, tên đăng nhập, ClientID, số tiền không bị che để không làm sai dữ liệu kế toán; giá trị bí mật chỉ gồm chữ số được che theo tên trường thay vì theo giá trị.
- **Không lưu token xuống đĩa.** Token chỉ nằm trong bộ nhớ, được lấy lại khi hết hạn hoặc bị từ chối; nhiều lệnh đồng thời chỉ đăng nhập một lần. Có giới hạn tốc độ phía máy khách cho các API MISA giới hạn 10 lần/phút; khi phải chờ quá 5 giây, MCP trả thông báo "thử lại sau N giây" thay vì treo.
- **Kiểm thử tự động.** `npm test` chạy 782 kiểm thử ngoại tuyến (không gọi MISA): phân loại đọc/ghi của toàn bộ 180 API, các kiểu tấn công vòng qua lớp chặn ghi, rò rỉ thông tin bí mật, và kiểm thử đột biến cho các điều kiện an toàn trọng yếu.
- **Khuyến nghị:** vận hành thử trên dữ liệu kiểm thử hoặc tài khoản dùng thử trước khi kết nối dữ liệu chính thức.

## 4. Yêu cầu

1. Node.js phiên bản 18 trở lên.
2. Claude Desktop, Claude Code hoặc trợ lý AI khác hỗ trợ MCP.
3. Tài khoản nhà phát triển tại https://developer.misa.vn và ứng dụng tích hợp đã được MISA phê duyệt.
4. Tài khoản sử dụng sản phẩm MISA tương ứng (chính thức hoặc dùng thử) của doanh nghiệp cần kết nối.

## 5. Đăng ký kết nối với MISA

1. Đăng ký tài khoản tại https://developer.misa.vn, tạo ứng dụng tích hợp, khai báo thông tin đăng ký kinh doanh của doanh nghiệp (cá nhân không đăng ký được).
2. Đăng ký các sản phẩm cần tích hợp (AMIS Kế toán, meInvoice...). Nếu được nhân viên kinh doanh MISA giới thiệu, nhập mã nhân viên phụ trách để được duyệt nhanh.
3. Sau khi MISA phê duyệt, mở từng sản phẩm trong trang ứng dụng để lấy ClientID, Client Secret hoặc API Key.
4. Lấy thông tin kết nối từ phần mềm của doanh nghiệp:
   - **AMIS Kế toán:** đăng nhập bằng tài khoản quản trị, chọn Cài đặt, Kết nối ứng dụng, API Kết nối, Open API; bật "Cho phép đẩy dữ liệu từ phần mềm khác qua kết nối API" và sao chép "Mã kết nối của công ty".
   - **MISA ASP:** đăng nhập asp.misa.vn bằng tài khoản có quyền quản trị để lấy mã kết nối của công ty (`ASP_ACCESS_CODE`).
   - **AMIS CRM:** đăng nhập bằng tài khoản quản trị, chọn biểu tượng bánh răng, Kết nối, API, thẻ Thiết lập; tự đặt AppID (`CRM_APP_ID`, chỉ gồm chữ không dấu và số) và tạo Mã bảo mật (`CRM_CONNECT_CODE`).
   - **meInvoice, Xử lý hóa đơn, eSign:** dùng tài khoản đăng nhập của sản phẩm.

Open API của MISA không tính phí; doanh nghiệp cần có gói phần mềm MISA tương ứng. MISA có gói hỗ trợ tích hợp riêng có tính phí nếu cần đội kỹ thuật MISA đồng hành (cần xác nhận lại với MISA tại thời điểm triển khai).

## 6. Cài đặt

```bash
git clone <địa chỉ kho mã này>
cd misa-mcp
npm install
cp .env.example .env
```

Mở `.env`, điền thông tin của các sản phẩm sẽ dùng; sản phẩm không dùng thì để trống. MCP chỉ đọc cấu hình từ tệp chỉ định bởi `MISA_ENV_FILE` hoặc tệp `.env` ở thư mục gốc của MCP (cạnh `src/`), không đọc `.env` trong thư mục dự án đang mở, để một dự án lạ không thể tự bật chế độ ghi. `MISA_BASE_URL` (nếu đặt) bắt buộc dùng https, trừ localhost. Kiểm tra:

```bash
npm run check
```

### Khai báo trong Claude Desktop

Mở Settings, Developer, Edit Config và thêm:

```json
{
  "mcpServers": {
    "misa": {
      "command": "node",
      "args": ["C:/duong-dan/misa-mcp/src/index.js"],
      "env": {
        "MISA_ENV_FILE": "C:/duong-dan/misa-mcp/.env"
      }
    }
  }
}
```

### Khai báo trong Claude Code

```bash
claude mcp add misa --scope user -e MISA_ENV_FILE=/duong-dan/misa-mcp/.env -- node /duong-dan/misa-mcp/src/index.js
```

### Dùng cho cả công ty: máy chủ và phân quyền

Khi nhiều nhân viên cùng sử dụng, cài MCP trên VPS của doanh nghiệp thay vì từng máy. API của MISA không phân quyền theo người dùng (MISA xác nhận ngày 29/12/2026), vì vậy MCP đảm nhiệm phần này:

- Mã kết nối MISA chỉ nằm trên máy chủ; mỗi nhân viên có mã cá nhân riêng, khóa được ngay khi nghỉ việc.
- Năm vai trò mẫu: giám đốc, kế toán trưởng, kế toán viên, thủ kho, kinh doanh. Doanh nghiệp thêm, sửa vai trò bằng lệnh có bước xem trước; cấp thêm chức năng cho riêng một người theo thời hạn, hết hạn tự thu hồi; giới hạn từng nhân viên theo kho, chi nhánh, người phụ trách trên CRM.
- Nhật ký ghi rõ người thực hiện, thời điểm, lệnh được phép hay bị chặn, và lịch sử thay đổi quyền.
- Script cài đặt kèm HTTPS, tường lửa, chống dò mật khẩu và lệnh tự kiểm tra an toàn.
- Một máy chủ phục vụ được nhiều công ty (nhiều mã số thuế): mỗi công ty một tên miền, một tài khoản hệ thống, một bộ cấu hình, nhân viên và nhật ký tách riêng.

```bash
sudo bash trien-khai/cai-dat-vps.sh misa.congty.vn
sudo misa-quan-ly thu-ket-noi
sudo misa-quan-ly them "Nguyễn Văn A" --vai-tro ke-toan-vien
```

Thêm công ty thứ hai trên cùng máy chủ và quản lý đúng công ty:

```bash
sudo bash trien-khai/cai-dat-vps.sh misa-b.congty.vn --cong-ty congtyb
sudo misa-quan-ly --cong-ty congtyb thu-ket-noi
```

Tài liệu: [cài đặt và quản trị](trien-khai/01_huong-dan-quan-tri.md), [hướng dẫn nhân viên](trien-khai/02_huong-dan-nhan-vien.md).

Phạm vi đã kiểm chứng đến ngày 30/12/2026: cài đặt trên Ubuntu 24.04; kết nối từ claude.ai bằng mã cá nhân ở ô Bearer; đọc dữ liệu AMIS Kế toán theo từng vai trò; giới hạn nhân viên theo kho với số liệu tồn kho thật; hai công ty trên một máy chủ. Đăng nhập qua trang nhập mã đã thử bằng trình duyệt, chưa thử từ claude.ai. Lệnh ghi ở chế độ nhiều người dùng mới kiểm thử với MISA giả lập. Ngày 31/12/2026, đủ 19 loại chứng từ gửi qua MCP đã được lập trên AMIS Kế toán dùng thử; các loại có bước ghi sổ đã ghi sổ, tồn kho và công nợ khớp số tính trước, kể cả khi dùng đơn vị quy đổi. Giới hạn theo người phụ trách trên CRM mới kiểm thử với dữ liệu mô phỏng.

Chế độ chạy trên máy cá nhân ở trên giữ nguyên, không áp dụng phân quyền.

### Nhiều doanh nghiệp

Trên máy cá nhân, mỗi doanh nghiệp dùng một tệp `.env` riêng và một mục khai báo riêng, ví dụ `misa-congty-a`, `misa-congty-b`. Trên máy chủ, mỗi doanh nghiệp là một ngăn riêng với tên miền riêng ([hướng dẫn, mục 12](trien-khai/01_huong-dan-quan-tri.md#12-phục-vụ-nhiều-công-ty-trên-một-máy-chủ)). Một ứng dụng tích hợp có thể dùng cho nhiều mã số thuế; mỗi doanh nghiệp cấp mã kết nối riêng.

## 7. Ví dụ yêu cầu

- "Liệt kê các kho và số lượng vật tư hàng hóa trong AMIS Kế toán."
- "Tạo kho mới mã KHO_HN, tên Kho Hà Nội." (cần bật ghi, Claude hiển thị bản xem trước để duyệt)
- "Lấy danh sách hóa đơn đầu vào 30 ngày gần nhất và tổng hợp theo nhà cung cấp."
- "Tạo hóa đơn nháp trên meInvoice cho khách hàng X." (không phát hành khi chưa được duyệt)
- "Đồng bộ đơn hàng mới trên AMIS CRM sang chứng từ bán hàng AMIS Kế toán."

## 8. Lưu ý kỹ thuật

- AMIS Kế toán xử lý lệnh ghi bất đồng bộ: API trả về "đã ghi nhận vào hàng đợi", dữ liệu vào phần mềm sau vài giây. **Phản hồi "Success" chỉ xác nhận yêu cầu đã vào hàng đợi, không xác nhận dữ liệu đã được ghi sổ.** Bản ghi sai hoặc thiếu trường bị AMIS bỏ qua và không trả lỗi qua API.
- Lớp bảo vệ khi ghi vào AMIS Kế toán (`src/amiskt-guard.js`):
  - Tự điền `org_company_code` và `branch_id` nếu thiếu. Với chứng từ, `branch_id` phải lấy từ cấu hình `AMISKT_BRANCH_ID` (hoặc `ASP_BRANCH_ID`), không tự đoán, để tránh ghi nhầm chi nhánh. Với danh mục, nếu chưa cấu hình thì lấy đơn vị gốc trong Cơ cấu tổ chức và ghi rõ trong bản xem trước. Kiểm thử thực tế cho thấy bản ghi thiếu `branch_id` bị bỏ qua và không có thông báo lỗi.
  - Bản xem trước có mục `validation`: kiểm tra trường bắt buộc, kiểu dữ liệu và khớp tổng tiền theo tài liệu MISA cho 19 loại chứng từ và 9 loại danh mục (`src/amiskt-validate.js`, sinh từ tài liệu bằng `scripts/build-amiskt-schema.py`). Trước khi gửi chứng từ, MCP tự điền tỷ giá, thành tiền, tiền thuế, tổng tiền và đối chiếu tài khoản, đối tượng, kho, tài khoản ngân hàng với danh mục của công ty. Lệnh bị chặn khi định khoản ngược chiều, mã không có trong danh mục, dùng tài khoản tổng hợp, ngoại tệ thiếu tỷ giá, thiếu số lượng hoặc số tiền thu chi, mua hàng có thuế nhưng không kèm hóa đơn. Chiết khấu ghi ở đầu phiếu được chia xuống từng dòng; hàng nhập khẩu được tính thuế nhập khẩu, thuế GTGT và giá trị nhập kho. Trường hợp thiếu tài khoản, kho, đối tượng được cảnh báo trong bản xem trước (`src/amiskt-rules.js`)
  - Sau khi ghi danh mục (đối tượng, vật tư hàng hóa, kho, đơn vị tính, tài khoản ngân hàng, công trình), MCP so sánh với dữ liệu trước khi ghi rồi đọc lại, trả `verification` cho biết bản ghi mới đã vào AMIS hay chưa. AMIS có thể tự cấp mã nội bộ mới nên việc đối chiếu dựa trên mã và tên nghiệp vụ.
  - Với chứng từ: AMIS không có API đọc lại, MCP trả cảnh báo; chứng từ nằm ở màn hình **Đề nghị lập chứng từ kế toán**, kế toán lập chứng từ và ghi sổ thì mới vào tồn kho, công nợ ([các bước](trien-khai/01_huong-dan-quan-tri.md#đưa-chứng-từ-vào-sổ)).
- Lỗi chi tiết của lệnh ghi chỉ được MISA trả về địa chỉ callback (webhook) khai báo trong trang ứng dụng trên MISA Developer, sau khi MISA phê duyệt. Khi chưa có webhook được duyệt, `amiskt_callback_results` thường trả rỗng; kết quả rỗng không đồng nghĩa thành công hay thất bại; đối chiếu tại màn hình Đề nghị lập chứng từ kế toán.
- Dòng hàng hóa phải có số lượng theo đơn vị chính (`main_quantity`). Thiếu trường này, MISA vẫn nhận và ghi sổ nhưng số lượng tồn kho không thay đổi. MCP tự tính từ danh mục hàng hóa và từ chối gửi khi không tính được.
- Một số API giới hạn 10 lần gọi mỗi phút (meInvoice, WeSign); MCP tự giãn nhịp gọi trong phạm vi một tiến trình.
- Một số mục trong danh mục không gọi được qua MCP và được đánh dấu `callable: false`: đặc tả callback phía đối tác (`/route_callback`), ký XML trên máy cục bộ (`{computerName}:12019/api/SignXML`) và trang mô tả mã lỗi WeSign.
- Token AMIS Kế toán có hiệu lực 24 giờ, ASP 12 giờ, meInvoice luồng phát hành 14 ngày; MCP tự lấy lại.
- eSign, WeSign, AMIS CRM và ASP được kiểm thử trọn đường với máy chủ giả lập dựng theo tài liệu MISA, **chưa vận hành trên tài khoản thật**: cần chạy thử khi triển khai. Với CRM và ASP, lệnh `misa-quan-ly thu-ket-noi` đối chiếu các giả định với dữ liệu thật, chỉ dùng API đọc.
- AMIS CRM, MISA ASP: bản xem trước có mục `validation` theo tài liệu MISA (chỉ cảnh báo). Sau khi ghi CRM, đọc `ket_qua_tung_dong`: chỉ gửi lại các dòng lỗi, không gửi lại cả lô.
- MISA khóa mã kết nối khi có 30 yêu cầu lỗi trong 10 giây (10, 30, 120 phút; vi phạm lần thứ 11 khóa vĩnh viễn). MCP tự chờ khi gần ngưỡng và dừng gọi khi MISA báo khóa. Không dùng chung ClientID cho phần mềm khác đang phát sinh nhiều lỗi.
- Cập nhật danh mục API khi MISA thay đổi: tải tài liệu sản phẩm từ cổng MISA Developer rồi chạy `python scripts/build_catalog.py <thu-muc-tai-lieu>`. Bảng trường của CRM và ASP: `python scripts/build-crm-schema.py <AMISCRM.json> src/crm-schema.json`, `python scripts/build-asp-schema.py <ASP.json> src/asp-schema.json`.

### Hóa đơn điện tử meInvoice

- Trình tự phát hành: lấy ký hiệu mẫu, xem trước, phát hành. MCP kiểm trường bắt buộc, tiền từng dòng, thuế, tổng tiền, ký hiệu, RefID trùng, tối đa 30 hóa đơn mỗi lô; có lỗi thì không gửi. Phát hành xong, MCP tự tra số hóa đơn, mã tra cứu và mã cơ quan thuế.
- Phát hành không hoàn lại. RefID nên là mã cố định của đơn hàng. Kết quả `UNKNOWN`: tra bằng RefID theo lệnh kèm sẵn, không gửi lại, không đổi RefID.
- Phát hành qua API cần chữ ký số từ xa. Doanh nghiệp chỉ có USB token: tạo hóa đơn nháp qua MCP, kế toán ký và phát hành trên trang meInvoice, sau đó tra số bằng RefID (cách này suy ra từ tài liệu MISA, chưa chạy thử với USB token thật).
- Luồng XML cho USB token: số hóa đơn trong XML chỉ là dự kiến, MISA không giữ chỗ. Ký và phát hành ngay, lần lượt; sửa nội dung thì tạo lại XML. Chứng thư số phải nằm trong tờ khai đăng ký đã được cơ quan thuế chấp nhận.
- Ghi thanh toán hóa đơn đầu vào không xóa lại được qua API: mỗi lần ghi thêm một dòng lịch sử. Trạng thái "đến hạn" đổi luôn hạn thanh toán.
- Tệp PDF, XML, ZIP: máy cá nhân lưu vào `Downloads/misa-mcp` (đổi bằng `MISA_DOWNLOAD_DIR`). Máy chủ trả liên kết hiệu lực 15 phút, không ghi ra đĩa; ai có liên kết đều tải được.
- Hóa đơn đầu vào dạng zip: tạo khóa, đợi khoảng 10 giây mỗi hóa đơn rồi tải; khóa chỉ tải được một lần. Công ty có nhiều đơn vị phải đặt `XLHD_ORGANIZATION_ID`.
- Đã chạy thật trên môi trường thử của MISA đến ngày 31/12/2026: tạo, xem, xóa hóa đơn nháp; phát hành một hóa đơn; tra cứu; tải PDF, XML, ZIP; gửi email; chuyển đổi sang bản giấy; tạo XML cho USB token; đọc hóa đơn đầu vào, ghi hạch toán và thanh toán. Chưa chạy thật: phát hành biên lai (môi trường thử không có mẫu biên lai), phát hành bằng USB token đã đăng ký với cơ quan thuế.

## 9. Đào tạo và triển khai cho doanh nghiệp

Dịch vụ gồm: hướng dẫn đăng ký kết nối MISA, cài đặt và cấu hình MCP, xây dựng quy trình tự động (đồng bộ đơn hàng, hóa đơn, tồn kho, báo cáo định kỳ), đào tạo đội ngũ kế toán và vận hành sử dụng AI trên dữ liệu MISA.

Để đăng ký đào tạo hoặc triển khai, vui lòng gửi yêu cầu qua mục **Issues** của kho mã này, nêu tên doanh nghiệp, sản phẩm MISA đang sử dụng và nhu cầu cần tự động hóa. Không đăng mã kết nối, mật khẩu hay thông tin bí mật trong Issues.

## 10. Miễn trừ

Đây là dự án độc lập, không phải sản phẩm chính thức của MISA. Tên MISA, AMIS, meInvoice, eSign, WeSign thuộc quyền sở hữu của Công ty Cổ phần MISA. Danh mục API được tổng hợp từ tài liệu công bố trên cổng MISA Developer. Người dùng chịu trách nhiệm về dữ liệu ghi lên phần mềm MISA của mình.
