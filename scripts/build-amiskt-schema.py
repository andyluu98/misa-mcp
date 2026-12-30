"""Build src/amiskt-schema.json from AMISKT.json (raw MISA docs). Usage: python build-amiskt-schema.py <AMISKT.json> <out.json>"""
import json, re, html, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from _anonymize import anonymize, check_clean  # noqa: E402

src, out = sys.argv[1], sys.argv[2]
D = json.load(open(src, encoding="utf-8"))["Data"]


def txt(c):
    c = re.sub(r"<br\s*/?>|</p>|</li>", "\n", c)
    c = re.sub("<[^>]+>", "", c)
    c = html.unescape(c).replace("\xa0", " ")
    return re.sub(r"[ \t]+", " ", c).strip()


def table(c):
    rows = []
    for tr in re.findall(r"<tr.*?</tr>", c, flags=re.S):
        cells = [txt(x) for x in re.findall(r"<t[dh].*?>(.*?)</t[dh]>", tr, flags=re.S)]
        if cells:
            rows.append(cells)
    if not rows:
        return []
    hdr = rows[0]
    if not (hdr and re.search(r"Tên trường|Tên|trường", hdr[0], re.I)):
        return []
    fields = []
    for r in rows[1:]:
        if len(r) < 2 or not r[0]:
            continue
        r = (r + ["", "", "", ""])[:4]
        fields.append({"name": r[0].strip(), "type": r[1].strip(), "required": r[2].strip().lower() == "x", "desc": r[3].strip()})
    return fields


def enum_of(desc):
    """Parse 'N: text', 'N. text', 'N - text' lines (split on newline or ;) out of a description."""
    vals = []
    for seg in re.split(r"[\n;]", desc):
        # ':' cho phep sau la bat ky ky tu; '.' hoac '-' phai theo sau boi chu (tranh nham so thap phan / khoang '1-5')
        m = re.match(r"^\s*(-?\d+)\s*(?::\s*\S|-\s*\S|\.\s*[^\s\d])", seg)
        if m:
            vals.append(int(m.group(1)))
    return vals


def example_keys(body_example):
    """(header keys, detail keys, in_outward keys) used by the doc's own body example."""
    try:
        ex = json.loads(body_example)["voucher"][0]
    except Exception:
        return set(), set()
    det = set()
    for d in ex.get("detail", []) or []:
        det |= set(d)
    return set(ex), det


def enrich(fields, example):
    for f in fields:
        e = enum_of(f["desc"])
        if len(e) >= 2:
            f["enum"] = e
        f["in_example"] = f["name"] in example
        # required only in some situations ("bat buoc doi voi / khi / neu ...")
        f["conditional"] = bool(f["required"] and re.search(r"bắt buộc (đối với|khi|nếu)|(nếu|khi).{0,40}bắt buộc", f["desc"], re.I))
    return fields


def endpoints(o):
    if isinstance(o, dict):
        if "Path" in o and "Method" in o:
            yield o
        for v in o.values():
            yield from endpoints(v)
    elif isinstance(o, list):
        for v in o:
            yield from endpoints(v)


schema = {"source": "AMISKT.json (MISA AMIS Ke toan Open API docs)", "vouchers": {}, "dictionaries": {}, "enums": {}, "notes": {}}
for ep in endpoints(D):
    path = ep["Path"]
    secs = ep.get("CustomSections") or []
    if path.endswith("/amiskt/v1/save") and secs:
        first = secs[0]["Title"]
        m = re.search(r"\((\w+)\)", first)
        name_vn = re.sub(r"^Cấu trúc voucher — ", "", first)
        key = None
        for s2 in secs:
            m2 = re.match(r"Mô tả thông tin (\w+)_detail", s2["Title"])
            if m2:
                key = m2.group(1)
        desc = txt(ep.get("Description", ""))
        vt = re.search(r"voucher_type\s*=\s*(\d+)", desc)
        v = {"title": name_vn, "voucher_type": int(vt.group(1)) if vt else None, "description": desc, "header": [], "detail": [], "sub": {}, "raw_sections": []}
        for s in secs:
            t = s["Title"]
            f = table(s.get("Content", ""))
            v["raw_sections"].append(t)
            if t.startswith("Cấu trúc voucher"):
                v["header"] = f
                if not key:
                    key = re.sub(r"\W+", "_", name_vn)
            elif re.match(r"Mô tả thông tin \w+_detail", t):
                v["detail"] = f
            elif re.match(r"Mô tả thông tin (\w+)$", t):
                v["sub"][re.match(r"Mô tả thông tin (\w+)$", t).group(1)] = f
            elif t.startswith("Thông tin khác") or t.startswith("Thông tin thêm"):
                v["sub"][t] = f
        v["body_example"] = ep.get("BodyExample")
        hk, dk = example_keys(v["body_example"])
        enrich(v["header"], hk)
        enrich(v["detail"], dk)
        for sk in v["sub"]:
            enrich(v["sub"][sk], set())
        # Giam gia hang mua: MISA viet lan cac truong cua khoi pu_invoice vao bang dong hang (xem mau body).
        if v["voucher_type"] == 14 and "pu_invoice" not in v["sub"]:
            names = [f["name"] for f in v["detail"]]
            inv = v["detail"][names.index("branch_id"):]
            for f in inv:
                f["required"] = f["name"] in ("branch_id", "reftype", "refdate", "inv_date")
            v["detail"], v["sub"]["pu_invoice"] = v["detail"][:names.index("branch_id")], inv
        schema["vouchers"][key or v["title"]] = v
    elif path.endswith("/save_dictionary") and secs:
        for s in secs:
            t = s["Title"]
            f = table(s.get("Content", ""))
            if t.startswith("Mô tả thông tin"):
                nm = t.replace("Mô tả thông tin ", "").strip()
                schema["dictionaries"].setdefault(nm.lower(), {"title": nm, "fields": f, "save_description": txt(ep.get("Description", "")), "body_example": ep.get("BodyExample")})
            elif t.startswith("Thông tin khác"):
                schema["dictionaries"].setdefault("_other_" + str(len(schema["dictionaries"])), {"title": t, "fields": f})
        schema["notes"].setdefault("save_dictionary", txt(ep.get("Description", "")))
    # enums / misc sections anywhere
    for s in secs:
        t = s["Title"]
        if re.search(r"enum|Enum|Danh sách|mã lỗi", t):
            schema["enums"][t] = {"fields": table(s.get("Content", "")), "text": txt(s.get("Content", ""))[:6000]}
# dictionaries: attach dictionary_type code, drop the generic "Thong tin khac" blocks
DT = {"account_object": 1, "account_object_group": 2, "inventory_item": 3, "inventory_item_group": 4, "stock": 5, "unit": 6, "bank_account": 7, "expense_item": 9, "projectwork": 13}
schema["dictionaries"] = {k: dict(v, dictionary_type=DT.get(k)) for k, v in schema["dictionaries"].items() if not k.startswith("_other_")}
for v in schema["dictionaries"].values():
    enrich(v["fields"], set())
schema["dictionary_type_codes"] = DT
_vt = schema["enums"]["Enum Danh sách loại chứng từ (voucher_type)"]["text"].split("\n")[2:]
schema["enums"]["voucher_type"] = {_vt[k]: _vt[k + 1] for k in range(0, len(_vt) - 1, 2)}
clean = anonymize(schema)
_bad = check_clean(clean)
if _bad:
    sys.exit("LOI: con PII sau khi an danh (khong ghi file): " + ", ".join(sorted(set(_bad))[:10]))
json.dump(clean, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(schema["vouchers"]), "vouchers;", len(schema["dictionaries"]), "dict sections;", list(schema["enums"]))
