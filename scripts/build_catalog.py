"""Sinh src/catalog.json (danh muc API rut gon) tu tai lieu MISA Developer da tai ve.

Cach dung:
  python scripts/build_catalog.py <thu-muc-chua-AMISKT.json,...>   # sinh lai tu tai lieu goc
  python scripts/build_catalog.py --annotate                      # chi ap dung read/callable/sua path len src/catalog.json hien co
Tai lieu goc tai tu https://developer.misa.vn/backend/api/products/docs/<MA_SAN_PHAM> (can dang nhap developer).
"""
import html
import json
import pathlib
import re
import sys
import unicodedata

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from _anonymize import anonymize, check_clean  # noqa: E402

PRODUCTS = ["AMISKT", "MEINVOICE", "MEINVOICEBOT", "AMISCRM", "ASP", "ESIGN", "WESIGN"]
WHERE = {1: "query", 2: "body", 3: "response", 4: "header", 5: "path"}


BODY_LIMIT = 30000  # body_example day du (AMISKT:28, ASP:24 ~14k); vuot thi cat va danh dau body_truncated
DESC_LIMIT = 3000


def one_line(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def norm_summary(s):
    return unicodedata.normalize("NFC", one_line(s)).casefold()


def key_of(code, method, path, summary):
    return (code, str(method or "").upper(), path or "", norm_summary(summary))


def strip(s, n=None):
    s = re.sub(r"<br\s*/?>|</p>|</tr>|</li>|</h\d>", "\n", str(s or ""))
    s = re.sub(r"</t[dh]>", " | ", s)
    s = html.unescape(re.sub(r"<[^>]+>", "", s))
    s = s.replace("\u2014", "-").replace("\u2013", "-")
    s = re.sub(r"[ \t\r]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s).strip()
    return s[:n] if n else s


# ---- Phan loai doc/ghi: DANH SACH CHO PHEP (allowlist) ----
# Moi endpoint co co `read` (bool). Chi `read: true` moi chay khong can MISA_ALLOW_WRITE + token xac nhan.
# Mac dinh la GHI; chi doc khi heuristic duoi day nhan ra VA khong nam trong OVERRIDE_WRITE,
# hoac nam trong OVERRIDE_READ. Da ra soat tay ca 180 API (12/2026). Khong chac -> GHI.
# Moi bang override khoa theo (san pham, method, path, summary da chuan hoa), KHONG theo so thu tu: tai lieu doi thu tu thi khong gan nham.
# Moi muc PHAI khop dung 1 endpoint, khong thi script thoat ma != 0.
READ_POST_LAST = re.compile(
    r"/(token|token/2fa|token/refresh|jwttoken|validateuser|login-api|refreshtoken|two-factor-auth|credentials|refresh-token|"
    r"get_dictionary|get_dictionary_delete|get_call_back_detail_error|get_list_\w+|get_company_info|"
    r"status|paging|paging/calculating|getlist|templates|templates/ticket|preview|unpublishview|publishview|download|"
    r"downloadfileinfos|downloadfileinfosbydocumentid|detail|sync-status|account)$",
    re.I,
)
# Luoi an toan: path co cac dau hieu ghi/phat hanh/ky/tai len/huy => GHI, tru khi co muc trong OVERRIDE_READ (xac nhan thu cong la doc).
SAFETY_NET_WRITE = re.compile(r"/publishing/token$|/(?:publish|sign|upload|save|delete|cancel)", re.I)

K = key_of
# Heuristic nhan nham la DOC nhung thuc te GHI:
OVERRIDE_WRITE = {
    K("MEINVOICE", "POST", "/invoice/publishing/token", "Tạo XML hóa đơn"): "/invoice/publishing/token: tao XML trong luong phat hanh hoa don (path co chu token nhung la phat hanh)",
    K("MEINVOICE", "POST", "/invoice/publishing/token", "Phát hành XML đã ký số"): "/invoice/publishing/token: PHAT HANH XML da ky so, hoa don co hieu luc",
}
# Heuristic bo sot (hoac luoi an toan chan nham) nhung thuc te DOC:
OVERRIDE_READ = {
    K("MEINVOICEBOT", "POST", "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/download/zip", "Tạo key tải hóa đơn"): "tao key tai hoa don ve (khong doi du lieu nghiep vu)",
    K("MEINVOICE", "POST", "/invoice/publishview", "Xem HĐ sau phát hành"): "xem hoa don da phat hanh (path co /publish nhung chi doc)",
    K("ESIGN", "GET", "/esign/v1/signing/status/{transaction_id}", "Lấy trạng thái ký"): "tra trang thai giao dich ky (path co /sign nhung chi doc)",
}
# Lenh KHONG goi duoc qua MCP (tai lieu mo ta phia doi tac / may cuc bo / trang loi / URL trinh duyet).
NOT_CALLABLE = {
    K("AMISKT", "POST", "/route_callback", "Xây dựng callback"): "Day la tai lieu huong dan xay dung ham callback (webhook) PHIA DOI TAC; AMIS Ke toan goi vao may chu cua ban, khong phai API de MCP goi.",
    K("MEINVOICE", "POST", "{computerName}:12019/api/SignXML", "Ký số dữ liệu XML"): "Đây là chương trình ký số chạy trên máy kế toán có cắm USB token (http://TÊN-MÁY:12019/api/SignXML, cổng 12019 đến 12023), không phải API trên mạng của MISA nên MCP không gọi được. Doanh nghiệp chỉ có USB token nên tạo hóa đơn nháp (MEINVOICE:25) rồi ký và phát hành trên app3.meinvoice.vn. Muốn tự nối: tạo XML bằng MEINVOICE:8, ký tại máy đó (mã PIN chỉ nhập tại máy, không đưa vào Claude), phát hành XML đã ký bằng MEINVOICE:10.",
    K("WESIGN", "GET", "/Error", "Mô tả các mã lỗi hay gặp"): "Trang mo ta ma loi, khong phai API.",
    K("WESIGN", "GET", "/get-sid", "Lấy SID (session id)"): "Là URL đăng nhập trình duyệt, dùng công cụ wesign_login_url",
    # API cap token / dang nhap: MCP tu xac thuc o auth.js, goi qua misa_call se lam sai co che cache/OTP/gioi han toc do.
    K("AMISKT", "POST", "/amiskt/v1/token", "Lấy access_token"): "MCP tự xác thực (access_code -> access_token) và tự làm mới khi hết hạn, không cần gọi API này.",
    K("ASP", "POST", "/asp/v1/token", "Lấy mã kết nối (access_token)"): "MCP tự xác thực (access_code -> access_token) và tự làm mới khi hết hạn, không cần gọi API này.",
    K("MEINVOICE", "POST", "/invoice/token", "Lấy mã xác thực"): "MCP tự lấy và làm mới token meInvoice khi gọi API nghiệp vụ, không cần gọi API này. Nếu tài khoản bật xác thực 2 lớp (MISA gửi OTP) thì dùng công cụ meinvoice_verify_2fa.",
    K("MEINVOICE", "POST", "/invoice/token/2fa", "Xác thực tài khoản bước 2"): "Dùng công cụ meinvoice_verify_2fa (nhập mã OTP); MCP tự quản lý token, không gọi API này qua lệnh gọi chung.",
    K("MEINVOICE", "POST", "/invoice/token/refresh", "Làm mới mã xác thực"): "MCP tự làm mới token meInvoice khi hết hạn, không cần gọi API này.",
    K("MEINVOICE", "POST", "/receipt123/token", "Lấy token biên lai"): "MCP tự lấy và làm mới token biên lai (receipt123) khi gọi API nghiệp vụ, không cần gọi API này.",
    K("MEINVOICE", "POST", "/invoiceweb/token", "Lấy mã xác thực"): "MCP tự lấy và làm mới token hóa đơn nháp webapp (invoiceweb) khi gọi API nghiệp vụ, không cần gọi API này.",
    K("MEINVOICEBOT", "POST", "/meinvoicebot/v1/validateuser", "Xác thực người dùng"): "MCP tự xác thực Xử lý hóa đơn (validateuser rồi jwttoken), không cần gọi API này.",
    K("MEINVOICEBOT", "POST", "/meinvoicebot/v1/auth/jwttoken", "Lấy JWT Token"): "MCP tự xác thực Xử lý hóa đơn (validateuser rồi jwttoken), không cần gọi API này.",
    K("AMISCRM", "POST", "/amiscrm/v1/Account", "Lấy token"): "MCP tự lấy và làm mới token AMIS CRM, không cần gọi API này.",
    K("ESIGN", "POST", "/esign/v1/auth/login-api", "Lấy token"): "Dùng công cụ esign_login (có thể gửi OTP về điện thoại/email, giới hạn tối đa 3 lần/10 phút); không gọi qua lệnh gọi chung.",
    K("ESIGN", "POST", "/esign/v1/auth/refreshtoken", "Làm mới access token"): "MCP tự làm mới phiên eSign của từng người khi hết hạn; làm mới không được thì gọi lại esign_login.",
    K("ESIGN", "POST", "/esign/v1/auth/two-factor-auth", "Xác thực 2 lớp (OTP)"): "Dùng công cụ esign_verify_otp (nhập mã OTP); không gọi qua lệnh gọi chung.",
    K("ESIGN", "POST", "/esign/v1/auth/resend-otp-auth", "Gửi lại mã OTP"): "API này gửi mã OTP tới người dùng nên MCP không cho gọi tự do (tránh gửi tin nhắn liên tục). Muốn nhận OTP mới: dùng công cụ esign_gui_lai_otp (máy cá nhân) hoặc nút Gửi lại mã trên trang đăng nhập (máy chủ).",
    K("WESIGN", "POST", "/wesign/v1/auth/credentials", "Lấy access token"): "Dùng công cụ wesign_login_url để tạo link đăng nhập, rồi wesign_set_sid để đổi SID lấy token; không gọi qua lệnh gọi chung.",
    K("WESIGN", "POST", "/wesign/v1/auth/refresh-token", "Làm mới access token"): "MCP tự làm mới phiên WeSign của từng người khi hết hạn; làm mới không được thì đăng nhập lại bằng wesign_login_url.",
}
# Sua path sai trong tai lieu goc (kiem chung bang mo ta/body cua chinh endpoint): khoa theo path SAI -> path dung.
PATH_FIXES = {
    K("ASP", "POST", "/amiskt/v1/save", "Đẩy yêu cầu sinh chứng từ Nhập kho"): "/asp/v1/save",  # mo ta: 'len MISA ASP'; cac API chung tu ASP khac deu /asp/v1/save
}
PATH_FIXES[K("MEINVOICEBOT", "POST", "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices/OnvoiceAccountingDateMultiV2", "Thiết lập hạch toán cho nhiều hóa đơn")] = "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices/InvoiceAccountingDateMultiV2"  # do that 31/12/2026: duong dan trong tai lieu tra 405
# Ten truong sai trong tai lieu goc: khoa theo path DUNG -> (ten sai, ten dung).
FIELD_FIXES = {
    K("MEINVOICEBOT", "POST", "/meinvoicebot/v1/{SubscribersId}/{OrganizationId}/invoices/InvoiceAccountingDateMultiV2", "Thiết lập hạch toán cho nhiều hóa đơn"): ("InvoiceId", "InvoiceIds"),  # do that 31/12/2026: InvoiceId tra Success = false, khong neu ly do
}
# Body mau cua MISA dinh khoan nguoc (phieu chi tien mat, chi tien gui ghi No tai khoan tien): doi cho hai tai khoan.
EXAMPLE_FIXES = {
    K("AMISKT", "POST", "/amiskt/v1/save", "Đẩy yêu cầu sinh chứng từ Chi tiền mặt"): ("1111", "131"),
    K("AMISKT", "POST", "/amiskt/v1/save", "Đẩy yêu cầu sinh chứng từ Chi tiền gửi"): ("1121", "1111"),
}
# Dem so lan moi muc override duoc dung: phai dung 1 lan moi muc.
_hits = {}
TABLES = {"OVERRIDE_WRITE": OVERRIDE_WRITE, "OVERRIDE_READ": OVERRIDE_READ, "NOT_CALLABLE": NOT_CALLABLE, "PATH_FIXES": PATH_FIXES, "EXAMPLE_FIXES": EXAMPLE_FIXES, "FIELD_FIXES": FIELD_FIXES}


def _use(table, key):
    _hits[(table, key)] = _hits.get((table, key), 0) + 1


def check_overrides():
    """Thoat ma != 0 neu co muc override khong khop dung 1 endpoint (tai lieu doi, sua summary/path...)."""
    bad = []
    for name, tbl in TABLES.items():
        for key in tbl:
            n = _hits.get((name, key), 0)
            if n != 1:
                bad.append(f"{name} {key}: khop {n} endpoint (can dung 1)")
    if bad:
        print("LOI: override khong khop dung 1 endpoint:\n  " + "\n  ".join(bad), file=sys.stderr)
        sys.exit(1)


def require_clean(o):
    """Quet lai PII sau khi an danh; con sot thi thoat ma != 0 va KHONG ghi file."""
    bad = check_clean(o)
    if bad:
        print("LOI: con PII sau khi an danh (khong ghi file): " + ", ".join(sorted(set(bad))[:10]), file=sys.stderr)
        sys.exit(1)


def heuristic_read(e):
    m = (e.get("method") or "").upper()
    if m in ("PUT", "DELETE", "PATCH"):
        return False
    if m == "GET":
        return True
    return bool(READ_POST_LAST.search(e.get("path") or ""))


def add_path_params(e):
    have = {str(p.get("name")).casefold() for p in e.get("params") or [] if p.get("in") == "path"}
    for name in re.findall(r"\{(\w+)\}", e.get("path") or ""):
        if name.casefold() not in have:
            e.setdefault("params", []).append({"in": "path", "name": name, "type": "string", "required": True, "desc": ""})
            have.add(name.casefold())


def annotate(code, e):
    method = (e.get("method") or "").upper()
    # sua path: khop theo path SAI (lan dau) hoac path DUNG (chay lai --annotate tren catalog da sua)
    for k, new in PATH_FIXES.items():
        if k[0] == code and k[1] == method and k[3] == norm_summary(e.get("summary")) and e.get("path") in (k[2], new):
            _use("PATH_FIXES", k)
            e["path"] = new
    key = key_of(code, method, e.get("path"), e.get("summary"))
    read = heuristic_read(e)
    if SAFETY_NET_WRITE.search(e.get("path") or ""):
        read = False
    if key in OVERRIDE_WRITE:
        _use("OVERRIDE_WRITE", key)
        read = False
    if key in OVERRIDE_READ:
        _use("OVERRIDE_READ", key)
        read = True
    if method in ("PUT", "DELETE", "PATCH"):
        read = False
    e["read"] = read
    if key in NOT_CALLABLE:
        _use("NOT_CALLABLE", key)
        e["callable"] = False
        e["note"] = NOT_CALLABLE[key]
    else:
        e.pop("callable", None)
        e.pop("note", None)
    add_path_params(e)
    if key in FIELD_FIXES:
        _use("FIELD_FIXES", key)
        a, b = FIELD_FIXES[key]
        for p in e.get("params") or []:
            if p.get("in") == "body" and p.get("name") == a:
                p["name"] = b
        e["body_example"] = (e.get("body_example") or "").replace('"%s"' % a, '"%s"' % b)
    if key in EXAMPLE_FIXES:
        _use("EXAMPLE_FIXES", key)
        a, b = EXAMPLE_FIXES[key]
        e["body_example"] = re.sub(r'("debit_account"\s*:\s*")%s("\s*,\s*"credit_account"\s*:\s*")%s"' % (a, b), r'\g<1>%s\g<2>%s"' % (b, a), e["body_example"])
    return e


def walk(groups, trail):
    for g in groups or []:
        name = trail + [g.get("GroupName") or ""]
        for e in g.get("Endpoints") or []:
            yield name, e
        yield from walk(g.get("SubGroups"), name)


def main(src):
    out = {"source": "https://developer.misa.vn", "products": {}}
    for code in PRODUCTS:
        f = pathlib.Path(src) / f"{code}.json"
        if not f.exists():
            print("thieu", f)
            continue
        data = json.loads(f.read_text(encoding="utf-8"))["Data"]
        eps = []
        for trail, e in walk(data.get("Groups"), []):
            params = e.get("Params")
            if isinstance(params, str):
                try:
                    params = json.loads(params)
                except ValueError:
                    params = []
            ps = []
            for p in params or []:
                where = WHERE.get(p.get("ParamType"), str(p.get("ParamType")))
                if where == "response":
                    continue
                ps.append({
                    "in": where,
                    "name": (p.get("FieldName") or "").strip(),
                    "type": p.get("FieldType"),
                    "required": bool(p.get("IsRequired")),
                    "desc": strip(p.get("Description"), 200),
                })
            body = strip(e.get("BodyExample"))
            desc = strip(e.get("Description"))
            ep = {
                "id": f"{code}:{len(eps) + 1}",
                "group": " / ".join(t for t in trail if t),
                "method": e.get("Method"),
                "path": e.get("Path"),
                "summary": one_line(strip(e.get("Summary")))[:200],
                "description": desc[:DESC_LIMIT],
                "params": ps,
                "body_example": body[:BODY_LIMIT],
            }
            if len(desc) > DESC_LIMIT:
                ep["description_truncated"] = True
            if len(body) > BODY_LIMIT:
                ep["body_truncated"] = True
            eps.append(ep)
            annotate(code, eps[-1])
        out["products"][code] = {"name": data.get("ProductName") or code, "endpoints": eps}
        print(code, len(eps), "endpoint")
    check_overrides()
    dst = pathlib.Path(__file__).resolve().parent.parent / "src" / "catalog.json"
    clean = anonymize(out)
    require_clean(clean)
    dst.write_text(json.dumps(clean, ensure_ascii=False, indent=1), encoding="utf-8")
    print("da ghi", dst)


def annotate_existing():
    dst = pathlib.Path(__file__).resolve().parent.parent / "src" / "catalog.json"
    data = json.loads(dst.read_text(encoding="utf-8"))
    for code, p in data["products"].items():
        for e in p["endpoints"]:
            e["summary"] = one_line(e.get("summary"))
            annotate(code, e)
        print(code, "doc:", sum(1 for e in p["endpoints"] if e["read"]), "ghi:", sum(1 for e in p["endpoints"] if not e["read"]))
    check_overrides()
    clean = anonymize(data)
    require_clean(clean)
    dst.write_text(json.dumps(clean, ensure_ascii=False, indent=1), encoding="utf-8")
    print("da ghi", dst)


if __name__ == "__main__":
    if "--annotate" in sys.argv:
        annotate_existing()
    else:
        main(sys.argv[1] if len(sys.argv) > 1 else "docs")
