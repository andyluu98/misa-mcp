"""Sinh src/asp-schema.json tu ASP.json (tai lieu MISA). Cach dung: python build-asp-schema.py <ASP.json> <out.json>
Moi loai chung tu: cac bang trong "Cau truc voucher" (header, detail, phieu con) va cac muc rieng ("Cau truc sa_invoice", "Cau truc in_outward").
Khac AMISKT.json: mot muc chua nhieu bang; khong co bang mo rong "Thong tin khac"."""
import json, re, html, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from _anonymize import anonymize, check_clean  # noqa: E402

src, out = sys.argv[1], sys.argv[2]
D = json.load(open(src, encoding="utf-8"))["Data"]
SUBS = ("pu_invoice", "sa_invoice", "in_inward", "in_outward")


def txt(c):
    c = html.unescape(re.sub("<[^>]+>", "", re.sub(r"<br\s*/?>|</p>|</li>", "\n", c))).replace("\xa0", " ")
    return re.sub(r"[ \t\r]+", " ", c.replace("\u2014", "-").replace("\u2013", "-")).strip()


def enum_of(name, desc):
    if name == "reftype":  # "3570-3572: ban dich vu", "302/307-310", "3550-3555 = ..."
        vals = set()
        for x, y in re.findall(r"(?<!\d)(\d{3,4})(?:\s*-\s*(\d{3,4}))?(?!\d)", desc):
            vals |= set(range(int(x), int(y or x) + 1))
        return sorted(vals)
    desc = re.sub(r"\((mặc định|default)[^)]*\)", "", desc, flags=re.I)
    vals = [int(m.group(1)) for seg in re.split(r"[\n;]", desc) for m in [re.match(r"^\s*(?:[^:;\d]{0,90}:\s*)?(-?\d+)\s*(?::\s*\S|-\s*\S|=\s*\S|\.\s*[^\s\d])", seg)] if m]
    return vals if len(vals) >= 2 else None


CONTAINER = {"detail", *SUBS}  # kiem rieng, khong phai truong gia tri


def fields(tb, example):
    """example: cac dong trong vi du chinh thuc. in_example = moi dong deu co gia tri (vi du bo trong thi thieu khong coi la loi)."""
    out = []
    filled = set.intersection(*[{k for k, v in x.items() if v not in (None, "")} for x in example]) if example else set()
    for tr in re.findall(r"<tr.*?</tr>", tb, flags=re.S)[1:]:
        r = [txt(x) for x in re.findall(r"<t[dh].*?>(.*?)</t[dh]>", tr, flags=re.S)]
        if len(r) < 4 or r[0] in CONTAINER or not re.match(r"^[a-z0-9_]+$", r[0]):
            if r and r[0] and r[0] not in CONTAINER:
                print("  bo dong:", r, file=sys.stderr)
            continue
        f = {"name": r[0], "type": r[1].rstrip("?"), "desc": r[3][:300]}
        e = enum_of(r[0], r[3])
        if e:
            f["enum"] = e
            if f["type"].lower() == "bool":  # is_return_with_inward: bang ghi Bool nhung dien giai 1, 2, 3
                f["type"] = "Int"
        if f["name"] == "org_refid":  # noi ghi Guid, noi ghi String; vi du cua MISA gui "0000000090"
            f["type"] = "String"
        if r[2].lower() == "x":
            f["required"] = True
            if re.search(r"bắt buộc (đối với|khi|nếu|truyền khi)|(nếu|khi).{0,40}bắt buộc", r[3], re.I):
                f["conditional"] = True
        if r[0] in filled:
            f["in_example"] = True
        if f["type"].lower() == "bool" and any(type(x.get(r[0])) is int for x in example):
            f["type"] = ""  # bang ghi Bool, vi du gui 0/1
        out.append(f)
    have = {f["name"] for f in out} | CONTAINER
    # Vi du chinh thuc co truong ma bang mo ta khong liet ke: ghi lai de khong bao nham la ten truong sai.
    return out + [{"name": k, "type": "", "desc": "", "in_example": True} for k in sorted({k for x in example for k in x} - have)]


def rows(v):
    """Khoi con trong vi du -> danh sach dong."""
    return [x for x in (v if isinstance(v, list) else [v]) if isinstance(x, dict)]


def endpoints(o):
    if isinstance(o, dict):
        if "Path" in o and "Method" in o:
            yield o
        for v in o.values():
            yield from endpoints(v)
    elif isinstance(o, list):
        for v in o:
            yield from endpoints(v)


schema = {"source": "ASP.json (tai lieu Open API MISA ASP)", "vouchers": {}}
for ep in endpoints(D):
    secs = ep.get("CustomSections") or []
    if not ep["Path"].endswith("/save") or not secs:
        continue
    vt = int(re.search(r"voucher_type\s*=\s*(\d+)", txt(ep["Description"])).group(1))
    ex = json.loads(re.sub(r":\s*(\{\{\w+\}\})", r': "\1"', ep["BodyExample"]))["voucher"][0]
    v = {"title": re.sub(r"\s+", " ", re.sub(r"^Đẩy yêu\s+cầu sinh chứng từ", "", txt(ep["Summary"]))).strip(), "voucher_type": vt, "header": [], "detail": [], "sub": {}}
    for s in secs:
        t, c = txt(s["Title"]), s["Content"]
        tables = re.findall(r"<table.*?</table>", c, flags=re.S)
        if t.startswith("Cấu trúc voucher"):
            v["key"] = re.search(r"\(object\[\]\) - ([a-z_]+)", txt(c)).group(1)
            v["header"], v["detail"] = fields(tables[0], [ex]), fields(tables[1], rows(ex.get("detail")))
            names = re.findall(r"Chi tiết \((\w+)\)", txt(c))
            assert names[0] == "detail" and len(names) == len(tables) - 1, (t, names)
            for n, tb in zip(names[1:], tables[2:]):
                v["sub"][n] = fields(tb, rows(ex.get(n)))
        else:
            n = next(x for x in SUBS if x in t)
            v["sub"][n] = fields(tables[0], rows(ex.get(n)))
    # Bang cua loai 18 ghi ten in_inward (trung loai 7): dung ten nhu AMIS Ke toan.
    key = v.pop("key")
    schema["vouchers"]["pu_voucher" if vt == 18 else key] = v
clean = anonymize(schema)
bad = check_clean(clean)
if bad:
    sys.exit("LOI: con PII sau khi an danh (khong ghi file): " + ", ".join(sorted(set(bad))[:10]))
# Moi truong mot dong: de xem khac biet khi tai lieu doi.
text = json.dumps(clean, ensure_ascii=False)
text = re.sub(r'(?=\{"name": |"\d+": \{"title")', "\n", text) + "\n"
assert json.loads(text) == clean
open(out, "w", encoding="utf-8", newline="\n").write(text)
for k, v in schema["vouchers"].items():
    print(v["voucher_type"], k, v["title"], len(v["header"]), len(v["detail"]), {n: len(x) for n, x in v["sub"].items()})
