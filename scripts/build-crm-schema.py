"""Sinh src/crm-schema.json tu AMISCRM.json (tai lieu MISA). Cach dung: python build-crm-schema.py <AMISCRM.json> <out.json>
Moi doi tuong (Products, Contacts, Customers, SaleOrders, Stocks, Item = dong hang hoa cua don hang) lay tu bang mo ta o API them moi.
Truong chi co trong vi du chinh thuc cua MISA ma khong co trong bang thi ghi kieu rong. Tai lieu khong danh dau truong nao bat buoc khi them."""
import json, re, html, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from _anonymize import anonymize, check_clean  # noqa: E402

src, out = sys.argv[1], sys.argv[2]
D = json.load(open(src, encoding="utf-8"))["Data"]


def txt(c):
    c = html.unescape(re.sub("<[^>]+>", "", re.sub(r"<br\s*/?>|</p>|</li>", "\n", c))).replace("\xa0", " ").replace("\u2014", "-").replace("\u2013", "-")
    return re.sub(r"\s*\n\s*", "\n", re.sub(r"[ \t\r]+", " ", c)).strip()


def fields(tb, example):
    res = {}
    for tr in re.findall(r"<tr.*?</tr>", tb, flags=re.S)[1:]:
        r = [txt(x) for x in re.findall(r"<t[dh].*?>(.*?)</t[dh]>", tr, flags=re.S)]
        if len(r) < 4 or not re.match(r"^[a-z][a-z0-9_]*$", r[0]) or r[0] == "custom_fieldx":
            continue
        f = {"name": r[0], "type": r[1].split("<")[0], "desc": r[3][:300]}
        vals = [x[2:].strip() for x in r[3].split("\n") if x.startswith("- ")]
        if len(vals) >= 2 and f["type"] == "String":
            f["enum"] = vals
        old = res.get(r[0])
        if old and old["type"] != f["type"]:
            old["type"] = ""  # tai lieu ghi hai lan voi hai kieu khac nhau: khong kiem kieu
        elif not old:
            res[r[0]] = f
    for k in example:
        if k not in res and not k.startswith("custom_field"):
            res[k] = {"name": k, "type": "", "desc": "Chỉ thấy trong ví dụ của tài liệu"}
    return list(res.values())


schema = {}
for g in D["Groups"]:
    for ep in g["Endpoints"]:
        name = ep["Path"].rsplit("/", 1)[-1]
        if ep["Method"] != "POST" or name in ("Account", "product_ledger"):
            continue
        ex = json.loads(ep["BodyExample"])[0]
        for s in ep["CustomSections"]:
            m = re.match(r"Mô tả thông tin (\w+)", txt(s["Title"]))
            if m and m.group(1) not in ("Result", "ValidateInfo"):
                item = m.group(1) == "Item"
                schema["Item" if item else name] = fields(s["Content"], ex["sale_order_product_mappings"][0] if item else ex)
clean = anonymize(schema)
bad = check_clean(clean)
if bad:
    sys.exit("LOI: con PII sau khi an danh (khong ghi file): " + ", ".join(sorted(set(bad))[:10]))
text = re.sub(r'(?=\{"name": )', "\n", json.dumps(clean, ensure_ascii=False)) + "\n"
assert json.loads(text) == clean
open(out, "w", encoding="utf-8", newline="\n").write(text)
print({k: len(v) for k, v in schema.items()})
