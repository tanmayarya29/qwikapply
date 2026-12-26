#!/usr/bin/env python3
"""Rebuilds src/modules/sponsors/data/{us,ca}.json: employers that recently applied to hire software people from abroad.

    pip install python-calamine
    python3 apps/api/scripts/build-sponsor-data.py /tmp/sponsor-files

Run it when a new quarter is out (the US and Canada publish about 6 weeks after a quarter ends), after updating the
file lists and periods below. The UK and Dutch registers are small enough for the app to read by itself every day.

Only employer names are kept. The US file also holds the names of contact people; they are never written out.
"""
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

from python_calamine import load_workbook

US_PERIOD = "October 2025 to September 2026"
US_FILES = [f"https://www.dol.gov/media/LCA_Disclosure_Data_FY2026_Q{q}.xlsx" for q in (1, 2, 3, 4)]
US_PAGE = "https://www.dol.gov/agencies/eta/foreign-labor/performance"

CA_PERIOD = "July 2025 to June 2026"
CA_QUARTERS = ("2025q3", "2025q4", "2026q1", "2026q2")
CA_DATASET = "90fed587-1364-4f33-a9ee-208181dc0b97"
CA_PAGE = f"https://open.canada.ca/data/en/dataset/{CA_DATASET}"

OUT = pathlib.Path(__file__).resolve().parent.parent / "src/modules/sponsors/data"


def get(url: str) -> bytes:
    for wait in (0, 30, 90):  # open.canada.ca answers 429 when asked too often
        time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "QwikApplyBot/1.0 (+job-discovery)"})
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
    raise SystemExit(f"Still asked to slow down: {url}")


def fetch(url: str, folder: pathlib.Path) -> pathlib.Path:
    path = folder / url.rsplit("/", 1)[1]
    if not path.exists():
        path.write_bytes(get(url))
    return path


def rows(path: pathlib.Path, needed: str):
    header = None
    for row in load_workbook(str(path)).get_sheet_by_index(0).iter_rows():
        if header is None:
            if needed in row:
                header = [str(c).strip() for c in row]
            continue
        yield dict(zip(header, row))


def write(name: str, page: str, period: str, employers: set[str]) -> None:
    # Some filings have a contact person's email address where the name belongs.
    names = sorted({re.sub(r"\s+", " ", n).strip() for n in employers if n and n.strip() and not re.search(r"\S@\S", n)}, key=str.casefold)
    unique = list({n.casefold(): n for n in names}.values())
    (OUT / name).write_text(json.dumps({"page": page, "period": period, "employers": unique}, ensure_ascii=False, indent=0) + "\n")
    print(name, len(unique))


def main() -> None:
    folder = pathlib.Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    us: set[str] = set()
    for url in US_FILES:
        for r in rows(fetch(url, folder), "EMPLOYER_NAME"):
            # SOC 15 is computer and mathematical work. "Certified" is the Labor Department step before the H-1B petition.
            if r["CASE_STATUS"] == "Certified" and str(r["VISA_CLASS"]).startswith("H-1B") and str(r["SOC_CODE"]).startswith("15-"):
                us.update(str(n) for n in (r["EMPLOYER_NAME"], r["TRADE_NAME_DBA"]) if n)
    write("us.json", US_PAGE, US_PERIOD, us)

    listing = json.loads(get(f"https://open.canada.ca/data/api/action/package_show?id={CA_DATASET}"))
    urls = [x["url"] for x in listing["result"]["resources"]]
    ca: set[str] = set()
    for quarter in CA_QUARTERS:
        url = next(u for u in urls if u.lower().endswith(f"tfwp_{quarter}_pos_en.xlsx"))
        for r in rows(fetch(url, folder), "Employer"):
            # NOC 2121 to 2123: data, systems, security and software jobs.
            if re.match(r"212[123]", str(r["Occupation"])):
                ca.add(str(r["Employer"]))
    write("ca.json", CA_PAGE, CA_PERIOD, ca)


if __name__ == "__main__":
    main()
