"""An danh du lieu mau (ten, dia chi, email, so dien thoai, mat khau, GUID) lay tu tai lieu MISA truoc khi dua len repo cong khai.
Dung chung cho build_catalog.py va build-amiskt-schema.py. Idempotent: chay lai tren du lieu da an danh khong doi gi.
Giu nguyen: ma so thue mau cua MISA 0101243150 (va chi nhanh -198/-200), cac placeholder ro rang.
Vong 2 (12/2026): SDT co dau cach/cham/gach/84/(+84)/ban, email moi TLD khong phan biet hoa thuong, CCCD/CMND/STK/MST ben thu ba theo khoa,
ten nguoi theo khoa (receiver, signedBy, contact_name, buyer_name...), access_code/access_token/JWT/Bearer. check_clean() quet lai ket qua."""
import hashlib
import json
import re

EMAIL = "user@example.com"
PHONE = "0900000000"
ZERO_GUID = "00000000-0000-0000-0000-000000000000"

# Cac chuoi can an danh (ten nguoi, ten cong ty, dia chi, mat khau/OTP mau, MST ben thu ba) duoc luu o dang BAM sha256 cua chuoi
# (da casefold) de chinh file nay khong chua lai du lieu ca nhan. Khop theo cua so cac "token" lien tiep.
# Them muc moi: in sha256(chuoi.casefold()), kem so token (TOKEN_RE) va chuoi thay the.
TOKEN_RE = re.compile(r'[^\s"\\,;:{}\[\]_<>=-]+')
HASHED = {
    "c89eff41652899a084c7ee4e3a02d13f9ec44e16d619a49c7d31511ce29c7fdf": (10, "CÔNG TY TNHH ABC"),
    "bc07a5b55de1dd681094433f9446ca634e818c74b4a124a7edad08be314379e1": (6, "CÔNG TY CỔ PHẦN XYZ"),
    "5e3c90997a454055eebf75a54becac54c0c3cdc0ac9379610fb9cd33101530ea": (9, "Công ty TNHH DEF"),
    "bd9126f3dd4be8ce44b08b30ef7edf41f09f2228c6c743c0d3d75bfd657dce26": (4, "Trần Văn C (AM0001)"),
    "3cb8f095cda2f4f005729b0158bb744c89c6a6fc7916b59feef3bcfbe056e1b2": (3, "Nguyễn Thị B"),
    "c7ecaa69f0078b278078faf9d812fb82c089f48c4a7f8518eab7dede406a4c63": (3, "Nguyễn Văn A"),
    "c547e8538af69ae996e2937c9bb063a2c9621eb5afd3bfe7e9890abf0ed1f05e": (3, "Nguyễn Văn E"),
    "8a3f47d61de1996a015bf23ce20108271bc2a7463d0ee9ed4339a743759d4336": (2, "Nguyễn Văn D"),
    "a2eb1727fe45ffe6c8966bf0090fa267da66b12d1d6b9dc679b9b000c18f1a24": (7, "Địa chỉ mẫu"),
    "4bcc245b9fc796309f82ac1b0bf7f4df68ee6136dcf50c1cbfbed1a177b3faf2": (11, "Địa chỉ mẫu"),
    "400c59fcf74388f1f8d1b23bc59bcbdf5be56d5e5d3cab4b3c1e55bbdfcb0345": (11, "Địa chỉ mẫu"),
    "96716f1fbf8f57f8975759351bd6a2684674bebcd4e160fbfb6755b4d5964659": (12, "Địa chỉ mẫu"),
    "aaccf3d5a3d1d99e1bd34325afc810862aa8ca392531152a20d27e55af0f5ea2": (4, "Địa chỉ mẫu"),
    "026ac8305fd0db14ae9e1830b978a970801e04bc3ba2a81c902f4c2a18d8479b": (1, "0101234567"),
    "a935e42ee333402839d27a4155f2d557ed39566a7f5881c7212e0388f2300a31": (1, "<password>"),
    "4f0e321403277af473692899bfc6b93950064f0990c44f53701175d61480abbe": (1, "<otp>"),
    "8cc1ebaea28da7f3b38c0b08587fb5c77e12ffa374a5527dc2505d3cb289a721": (1, "demo"),
}
# Ten nguoi that: tach theo day CHU CAI lien tiep (chiu duoc ten dinh lien chu so/chu khac trong XML mau).
HASHED_L = {
    "c647e24c2dc04c1948969342dfa078a3e182ed1aa313be83d5b45cbd885f5b3f": (3, "Nguyễn Văn A"),
    "d759fea6a87952d8060b9e35d155d8cdcb327656fcce29a9bedc95517fb8cea9": (3, "Nguyễn Văn A"),
    "c547e8538af69ae996e2937c9bb063a2c9621eb5afd3bfe7e9890abf0ed1f05e": (3, "Nguyễn Văn A"),
}
LETTER_RE = re.compile(r"[^\W\d_]+")
LENS = sorted({n for n, _ in HASHED.values()}, reverse=True)
LENS_L = sorted({n for n, _ in HASHED_L.values()}, reverse=True)
_TLDS = "com.vn|net.vn|edu.vn|gov.vn|org.vn|com|net|org|edu|gov|vn|io|info|biz|co|me|app|dev|xyz|asia|tech|online|site|store|cloud|ai|us|uk|jp|kr|de|fr|cn|sg|tv|top|club|shop|pro|name|mobi|ru|in|au|ca|nl|eu|ch|se|no|fi|dk|es|it|pl|tw|hk|th|my|id|ph"
_TLD_ALT = "|".join(f"{t}(?![a-z])|{t.upper()}(?![A-Z])" for t in sorted(_TLDS.split("|"), key=len, reverse=True)).replace(".", r"\.")
# Moi TLD, khong phan biet hoa thuong, local-part dai, ten mien nhieu cap. TLD liet ke khong nuot chu viet dinh lien (XML: ten dinh lien ngay sau TLD).
EMAIL_RE = re.compile(r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+(?:" + _TLD_ALT + r"|[A-Za-z]{2,}(?![A-Za-z0-9-]))")
_SEP = r"[\s.\-]?"
_MOB = r"(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)(?:" + _SEP + r"\d){7}"
# 0912345678, 0912 345 678, 0912.345.678, 0912-345-678, +84912345678, +84 0912..., (+84) 912..., 84912345678
PHONE_RE = re.compile(r"(?<![\d+])(?:(?:\(\+84\)|\+84|84)" + _SEP + r"0?|0)" + _MOB + r"(?!\d)|(?<!\d)\+84" + _SEP + r"0?" + _MOB + r"(?!\d)")
LANDLINE_RE = re.compile(r"(?<!\d)02\d{8,9}(?!\d)|(?<!\d)(?:\+84[\s.\-]?|0)2\d{1,2}[\s.\-]\d{3,4}[\s.\-]?\d{3,4}(?!\d)")
GUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
CLIENT_URL_RE = re.compile(r"(clientID=)[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", re.I)
SID_RE = re.compile(r"(\bsid=)(?!<)[A-Za-z0-9_-]{6,}")
PASS_RE = re.compile(r'("(?:password|passWord|PassWord|Password)"\s*:\s*")(?![<{])[^"\s]{6,}(")')
OTP_RE = re.compile(r'("code"\s*:\s*")\d{4,8}(")')


# ---- Quy tac theo KHOA (du lieu nhay cam cua ben thu ba) ----
Q = r'\\*"'  # dau nhay co the bi escape (JSON long trong chuoi)
def _kv(keys, value):
    return re.compile(r"(" + Q + r"(?:" + keys + r")" + Q + r"\s*:\s*" + Q + r")(" + value + r")(" + Q + r")", re.I)

KEEP_TAX = {"0101243150", "0101243143", "0101234567", "0100000000", "0123456789", "0000000000"}
FAKE_TAX = "0100000000"
TAX_KEYS = r"[\w]*(?:tax_?code|tax_?no|tax_?number|tax_?id|masothue|mst)"
TAX_VAL = r"\d{10}(?:-\d{3})?|\d{13}"
TAX_KEY_RE = _kv(TAX_KEYS, TAX_VAL)
TAX_TXT_RE = re.compile(r"(\b(?:MST|mã số thuế|ma so thue|tax\s*code)\b[^\d\n]{0,12}?)(" + TAX_VAL + r")(?!\d)", re.I)
ID_KEYS = r"[\w]*(?:identity_?(?:number|card|no)|identification_?(?:number|no)|id_?(?:number|card)|citizen_?id|cccd|cmnd|cmtnd|passport(?:_?no)?)"
ID_KEY_RE = _kv(ID_KEYS, r"\d{9}|\d{12}")
ID_TXT_RE = re.compile(r"(\b(?:CCCD|CMND|CMTND|CMT|căn cước(?: công dân)?|chứng minh(?: nhân dân)?(?: thư)?)\b[^\d\n]{0,25}?)(\d{9}|\d{12})(?!\d)", re.I)
BANK_KEYS = r"[\w]*(?:bank_?acc(?:ount)?(?:_?(?:number|no|num))?|account_?number|acc_?no|so_?tai_?khoan)"
BANK_VAL = r"\d[\d .\-]{5,24}\d"
BANK_KEY_RE = _kv(BANK_KEYS, BANK_VAL)
BANK_TXT_RE = re.compile(r"(\b(?:STK|số tài khoản|so tai khoan|số TK|TKNH)\b[^\d\n]{0,20}?)(" + BANK_VAL + r")", re.I)
NAME_KEYS = r"(?![\w]*(?:address|email|phone|code|tax|date|type|bank|id\b|number))[\w]*(?:receiver|signed_?by|contact_?name|contactname|contact_?person|buyer_?(?:legal_?)?name|full_?name|recipient|payer_?name|holder_?name|sender_?name|owner_?name)"
NAME_KEY_RE = _kv(NAME_KEYS, r"[^\"\\]{3,60}")
COMPANY_RE = re.compile(r"công ty|cty|tnhh|cổ phần|\bjsc\b|\bltd\b|\bcorp|\bco\.|company|doanh nghiệp|hợp tác xã|ngân hàng|\babc\b|\bxyz\b|\bdef\b", re.I)
PLACEHOLDER_NAME = re.compile(r"^(Nguyễn Văn [A-E]\b|Nguyễn Thị [A-E]\b|Trần Văn [A-E]\b|Lê Văn [A-E]\b)")
ACCESS_KEYS = r"access_?code|access_?token|refresh_?token|id_?token|secure_?token|securetoken|connect_?code|client_?secret|api_?key|app_?secret|x-misa-accesstoken"
ACCESS_KEY_RE = _kv(ACCESS_KEYS, r"[^\"\\\s<{]{8,}")
JWT_RE = re.compile(r"(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}")
BEARER_RE = re.compile(r"(\bBearer\s+)(?![<{])[A-Za-z0-9._~+/=-]{20,}")
ADDR_RE = re.compile(r"(" + Q + r"(?:[\w]*address[\w]*|[\w]*dia_?chi[\w]*)" + Q + r"\s*:\s*" + Q + r")([^\"\\]*)(" + Q + r")", re.I)
SKIP_ADDR = re.compile(r"^(địa chỉ|Địa chỉ|\s*$|string$|text$|<|\{)|Technosoft|Nguyễn Huệ|Trần Hưng Đạo", re.I)


def _is_person(v):
    words = v.split()
    if not 2 <= len(words) <= 6 or COMPANY_RE.search(v) or PLACEHOLDER_NAME.search(v):
        return False
    return all(w.isalpha() and w[0].isupper() for w in words)


def _name(m):
    return m.group(1) + "Nguyễn Văn A" + m.group(3) if _is_person(m.group(2)) else m.group(0)


def _tax(m, g=2):
    return m.group(0) if m.group(g)[:10] in KEEP_TAX else m.group(0).replace(m.group(g), FAKE_TAX)


def _zeros(m):
    return m.group(1) + re.sub(r"\d", "0", m.group(2)) + (m.group(3) if m.lastindex >= 3 else "")


def _access(m):
    key = re.search(r"(" + ACCESS_KEYS + r")", m.group(1), re.I).group(1).lower().replace("-", "_")
    return m.group(1) + "<" + key + ">" + m.group(3)


def check_clean(o):
    """Quet lai du lieu da an danh, tra ve danh sach chuoi PII con sot (rong = sach). Dung o cuoi build_*.py."""
    text = json.dumps(o, ensure_ascii=False) if not isinstance(o, str) else o
    bad = []
    bad += [m for m in re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", text) if m.lower() != EMAIL and not m.startswith("user@example.com")]
    bad += [m.group(0) for m in PHONE_RE.finditer(text) if m.group(0) != PHONE]
    bad += JWT_RE.findall(text)
    bad += [m.group(2) for m in ACCESS_KEY_RE.finditer(text)]
    bad += [m.group(2) for m in ID_KEY_RE.finditer(text)]
    return bad


def _guid(m):
    g = m.group(0)
    low = g.lower()
    if low.startswith("00000000-0000-") or "d6c806-b3dd" in low:  # da an danh / placeholder cua tai lieu
        return g
    return "00000000-0000-4000-8000-" + hashlib.sha1(low.encode()).hexdigest()[:12]


def _addr(m):
    v = m.group(2)
    # giu nguyen mo ta/placeholder: chuoi chu thuong khong co so ('dia diem giao hang'), so ngan ('123')
    if SKIP_ADDR.search(v) or (v == v.lower() and not re.search(r"\d", v)) or re.fullmatch(r"\d{1,6}", v):
        return m.group(0)
    return m.group(1) + "Địa chỉ mẫu" + m.group(3)


def _hashed(s, tok_re=TOKEN_RE, table=None, lens=None):
    table = HASHED if table is None else table
    lens = LENS if lens is None else lens
    toks = [(m.start(), m.end()) for m in tok_re.finditer(s)]
    out, pos, i = [], 0, 0
    while i < len(toks):
        for n in lens:
            if i + n > len(toks):
                continue
            h = hashlib.sha256(s[toks[i][0]:toks[i + n - 1][1]].casefold().encode()).hexdigest()
            if h in table and table[h][0] == n:
                out.append(s[pos:toks[i][0]])
                out.append(table[h][1])
                pos = toks[i + n - 1][1]
                i += n
                break
        else:
            i += 1
    out.append(s[pos:])
    return "".join(out)


def _email(m):
    nxt = m.string[m.end():m.end() + 1]
    return EMAIL + (" " if nxt and nxt.isalpha() else "")  # tach ten dinh lien (XML) de buoc ten that bam duoc


def anonymize_text(s):
    if not isinstance(s, str) or not s:
        return s
    s = CLIENT_URL_RE.sub(lambda m: m.group(1) + ZERO_GUID, s)
    s = JWT_RE.sub("<jwt>", s)
    s = BEARER_RE.sub(r"\1<token>", s)
    s = ACCESS_KEY_RE.sub(_access, s)
    s = EMAIL_RE.sub(_email, s)
    s = _hashed(s)
    s = _hashed(s, LETTER_RE, HASHED_L, LENS_L)
    s = NAME_KEY_RE.sub(_name, s)
    s = TAX_KEY_RE.sub(_tax, s)
    s = TAX_TXT_RE.sub(_tax, s)
    s = ID_KEY_RE.sub(_zeros, s)
    s = ID_TXT_RE.sub(_zeros, s)
    s = BANK_KEY_RE.sub(_zeros, s)
    s = BANK_TXT_RE.sub(_zeros, s)
    s = PHONE_RE.sub(PHONE, s)
    s = LANDLINE_RE.sub(PHONE, s)
    s = PASS_RE.sub(r"\1<password>\2", s)
    s = OTP_RE.sub(r"\1<otp>\2", s)
    s = SID_RE.sub(r"\1<sid>", s)
    s = ADDR_RE.sub(_addr, s)
    s = GUID_RE.sub(_guid, s)
    return s


def anonymize(o):
    if isinstance(o, str):
        return anonymize_text(o)
    if isinstance(o, list):
        return [anonymize(x) for x in o]
    if isinstance(o, dict):
        return {k: anonymize(v) for k, v in o.items()}
    return o
