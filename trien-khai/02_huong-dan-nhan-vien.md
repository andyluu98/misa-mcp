# Hướng dẫn nhân viên kết nối Claude với dữ liệu MISA

Quản trị công ty cung cấp hai thông tin:

- **Địa chỉ kết nối**, ví dụ `https://misa.congty.vn/mcp`
- **Mã cá nhân**, bắt đầu bằng `misa_nv`

Mã cá nhân tương đương mật khẩu. Không gửi cho người khác, không dán vào khung chat với Claude.

## 1. Kết nối trên claude.ai

Dùng tài khoản cá nhân:

1. Mở https://claude.ai/customize/connectors
2. Chọn **Add**, sau đó chọn **Add custom connector**.
3. Dán địa chỉ kết nối, chọn **Continue**, giữ nguyên cách đăng nhập được đánh dấu **Detected**, chọn **Add**.
4. Chọn **Connect**. Trang đăng nhập của công ty mở ra: kiểm tra tên miền trên thanh địa chỉ đúng là của công ty, dán mã cá nhân, chọn **Đồng ý kết nối**.

Dùng tài khoản Team hoặc Enterprise của công ty: người sở hữu tổ chức thêm địa chỉ kết nối một lần tại https://claude.ai/admin-settings/connectors. Sau đó mỗi nhân viên mở danh sách connector, chọn **Connect** và đăng nhập bằng mã của riêng mình.

> **Không dán mã cá nhân vào ô Bearer (hoặc request header) khi thêm connector cho cả tổ chức.** Claude sẽ dùng một mã đó cho mọi thành viên: mọi thành viên đều có quyền của chủ mã và nhật ký chỉ ghi một tên. Ô này chỉ phù hợp khi từng người tự thêm connector vào tài khoản cá nhân của mình. Muốn đổi cách đăng nhập, gỡ connector rồi thêm lại.

Tên nút có thể thay đổi theo phiên bản Claude (đối chiếu tài liệu Claude ngày 30/12/2026).

Connector đã thêm trên claude.ai sử dụng được ngay trong Claude Desktop khi đăng nhập cùng tài khoản.

## 2. Kết nối trên Claude Code

```bash
claude mcp add --transport http misa https://misa.congty.vn/mcp
```

Mở Claude Code, gõ `/mcp`, chọn `misa` và đăng nhập trên trình duyệt.

## 3. Sử dụng

Bắt đầu bằng câu: "Kiểm tra trạng thái kết nối MISA, tôi được làm những gì?"

Một số yêu cầu thường dùng:

- "Liệt kê các mặt hàng có tồn kho dưới 10 tại kho Hà Nội."
- "Lập phiếu xuất kho theo bảng dưới đây, cho tôi xem trước khi gửi."
- "Danh sách khách hàng còn nợ, sắp xếp từ cao đến thấp."

Khi Claude hỏi quyền dùng công cụ, chỉ chọn "luôn cho phép" với các công cụ đọc (`misa_read_endpoint`, `amiskt_get_dictionary`). Không chọn "luôn cho phép" với `misa_call` và `misa_call_endpoint` vì hai công cụ này ghi được dữ liệu.

Khi yêu cầu thay đổi dữ liệu, Claude hiển thị nội dung sẽ gửi. Đọc kỹ loại chứng từ, số lượng, số tiền rồi mới đồng ý. Mỗi thao tác được ghi nhật ký theo tên người thực hiện.

Chứng từ đã gửi được chuyển thành đề nghị trên AMIS Kế toán và chỉ vào sổ khi kế toán lập chứng từ, ghi sổ. Tồn kho và công nợ chưa thay đổi ngay sau khi gửi. Không gửi lại; cần kiểm tra thì hỏi kế toán.

### Ký số

Để ký số, yêu cầu Claude đăng nhập eSign, mở đường dẫn nhận được, nhập mã cá nhân rồi nhập tài khoản eSign trên trang đó.

- Không nhập mật khẩu hoặc OTP vào khung chat.
- Không mở đường dẫn ký số do người khác gửi.
- Trước khi duyệt trên điện thoại, đối chiếu tên tệp và 8 ký tự đầu của SHA-256 (nằm trong ngoặc vuông) với bản xem trước.
- Tải tệp đã ký về ngay sau khi ký.

## 4. Khi gặp lỗi

| Thông báo | Ý nghĩa và cách xử lý |
|---|---|
| Vai trò không có quyền | Yêu cầu nằm ngoài phần việc được giao. Liên hệ quản trị nếu cần cấp thêm |
| Mã không đúng, đã hết hạn hoặc đã bị khóa | Kiểm tra đã chép đủ mã; nếu vẫn lỗi, đề nghị quản trị cấp lại |
| Nhập sai quá nhiều lần | Kiểm tra lại mã với quản trị; mã đúng vẫn đăng nhập được ngay |
| Phiên đăng nhập đã hết hạn | Quay lại Claude và chọn **Connect** từ đầu |
| Tài khoản bị giới hạn theo kho, chi nhánh | Dữ liệu nằm ngoài kho, chi nhánh hoặc khách hàng được giao. Liên hệ quản trị nếu công việc yêu cầu |
| MCP đang ở chế độ chỉ đọc | Công ty chưa bật quyền ghi dữ liệu |

Nếu trang đăng nhập mở ra từ đường dẫn do người khác gửi, không nhập mã và báo ngay cho quản trị. Khi nghi ngờ mã bị lộ, đề nghị quản trị cấp lại mã mới.
