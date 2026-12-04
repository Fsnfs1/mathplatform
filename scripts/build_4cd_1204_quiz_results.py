#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build encrypted Class 4C & 4D 1204 quiz results & graded paper trace assets,
and merge them with existing 5B entries in quiz_results_5b_1204/index.json.

Inputs:
  - CSV: C:\D\2627\@MCP\4CD@1204小测_成绩与答题情况.csv
  - PDF: C:\D\2627\@MCP\4CD1204小测已批改按班级学号排序.pdf (116 pages = 58 students x 2 pages)
  - Roster: C:\D\2627\WEB+\math_platform\js\roster.js

Outputs:
  - C:\D\2627\WEB+\math_platform\quiz_results_5b_1204\4C_{sid}_p1.enc & p2.enc
  - C:\D\2627\WEB+\math_platform\quiz_results_5b_1204\4D_{sid}_p1.enc & p2.enc
  - C:\D\2627\WEB+\math_platform\quiz_results_5b_1204\index.json (merged 4C + 4D + 5B)
"""

import base64
import csv
import hashlib
import json
import os
import re
from pathlib import Path

import pymupdf
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

CSV_PATH = Path(r"C:\D\2627\@MCP\4CD@1204小测_成绩与答题情况.csv")
PDF_PATH = Path(r"C:\D\2627\@MCP\4CD1204小测已批改按班级学号排序.pdf")
ROSTER_PATH = Path(r"C:\D\2627\WEB+\math_platform\js\roster.js")
OUTPUT_DIR = Path(r"C:\D\2627\WEB+\math_platform\quiz_results_5b_1204")
INDEX_PATH = OUTPUT_DIR / "index.json"

SALT_PREFIX = "F4CD_1030_SECRET_"
TIMESTAMP = "2026-12-04 16:45:00"
CLASS_ORDER = {"4C": 1, "4D": 2, "5B": 3}


def load_4cd_roster_names() -> dict[str, dict[int, str]]:
    text = ROSTER_PATH.read_text(encoding="utf-8")
    result: dict[str, dict[int, str]] = {}
    for cls, expected_count in (("4C", 29), ("4D", 31)):
        m = re.search(rf'"{cls}"\s*:\s*\[(.*?)\]', text, re.S)
        if not m:
            raise RuntimeError(f"Could not locate {cls} roster array in js/roster.js")
        names: dict[int, str] = {}
        for entry in re.finditer(r'\{\s*id:\s*(\d+)\s*,\s*name:\s*"([^"]+)"([^}]*)\}', m.group(1)):
            sid = int(entry.group(1))
            name = entry.group(2).strip()
            extra = entry.group(3)
            if "isTestUser" in extra or sid == 98:
                continue
            names[sid] = name
        if len(names) != expected_count:
            raise RuntimeError(f"Expected {expected_count} {cls} students in roster.js, found {len(names)}")
        result[cls] = names
    return result


def derive_aes_key(class_id: str, student_id: str, passcode: str) -> bytes:
    salt_str = f"{SALT_PREFIX}{class_id}_{student_id}_{passcode}"
    return hashlib.sha256(salt_str.encode("utf-8")).digest()


def encrypt_bytes(plain_bytes: bytes, aes_key: bytes) -> tuple[bytes, str, str]:
    iv = os.urandom(12)
    ciphertext = AESGCM(aes_key).encrypt(iv, plain_bytes, None)
    payload = iv + ciphertext
    iv_b64 = base64.b64encode(iv).decode("utf-8")
    tag_b64 = base64.b64encode(ciphertext[-16:]).decode("utf-8")
    return payload, iv_b64, tag_b64


def extract_teacher_comment(page_text: str, expected_tag: str) -> str:
    lines = [ln.strip() for ln in page_text.splitlines() if ln.strip()]
    prefix = f"總評（{expected_tag}）："
    start_idx = None
    for i, ln in enumerate(lines):
        if prefix in ln:
            start_idx = i
            break
    if start_idx is None:
        alt_prefix = f"總評（{expected_tag}）:"
        for i, ln in enumerate(lines):
            if alt_prefix in ln:
                start_idx = i
                prefix = alt_prefix
                break
    if start_idx is None:
        raise RuntimeError(f"Page text missing '{prefix}'")

    comment_parts = []
    for ln in lines[start_idx:]:
        if re.match(r"^\d+\s*分$", ln):
            break
        comment_parts.append(ln)

    joined = "".join(comment_parts).strip()
    if joined.startswith(prefix):
        joined = joined[len(prefix):].strip()
    return joined


def main() -> None:
    if not CSV_PATH.exists():
        raise FileNotFoundError(f"CSV not found: {CSV_PATH}")
    if not PDF_PATH.exists():
        raise FileNotFoundError(f"PDF not found: {PDF_PATH}")

    roster_names = load_4cd_roster_names()

    with CSV_PATH.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)

    if len(rows) != 58:
        raise RuntimeError(f"Expected 58 CSV rows, got {len(rows)}")

    q_cols = [c for c in fieldnames if c not in ("班级", "学号", "姓名", "成绩")]
    if len(q_cols) != 24:
        raise RuntimeError(f"Expected 24 question columns, got {len(q_cols)}: {q_cols}")

    doc = pymupdf.open(str(PDF_PATH))
    if len(doc) != 116:
        raise RuntimeError(f"Expected 116 PDF pages, got {len(doc)}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # Preserve existing non-4C/non-4D records (i.e. all 5B entries)
    preserved_entries: list[dict] = []
    if INDEX_PATH.exists():
        existing = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
        preserved_entries = [
            item for item in existing
            if str(item.get("classID", "")).strip().upper() not in ("4C", "4D")
        ]

    entries_4cd: dict[tuple[str, int], dict] = {}

    for idx, row in enumerate(rows):
        raw_cls = row["班级"].strip()
        class_id = "4C" if "C" in raw_cls.upper() else "4D"
        sid = int(row["学号"].strip())
        sid_str = str(sid)
        score = int(float(row["成绩"].strip()))
        official_name = roster_names[class_id].get(sid) or row["姓名"].strip()
        expected_tag = f"{'高一文C班' if class_id == '4C' else '高一文D班'} {sid}號"

        p1_idx = 2 * idx
        p2_idx = 2 * idx + 1
        page1 = doc[p1_idx]
        page2 = doc[p2_idx]

        p1_text = page1.get_text()
        if expected_tag not in p1_text:
            raise RuntimeError(
                f"Page alignment mismatch at PDF page {p1_idx + 1}: expected '{expected_tag}', got: {p1_text[:120]!r}"
            )

        comment = extract_teacher_comment(p1_text, expected_tag)
        question_results = [{"q": col, "status": (row.get(col) or "").strip()} for col in q_cols]

        passcode = f"{class_id}{sid:02d}-KEY"
        aes_key = derive_aes_key(class_id, sid_str, passcode)

        p1_pix = page1.get_pixmap(dpi=150)
        p1_jpg = p1_pix.tobytes("jpeg", jpg_quality=85)
        if len(p1_jpg) < 1024 or not p1_jpg.startswith(b"\xff\xd8"):
            raise RuntimeError(f"Invalid JPEG rendered for {class_id} #{sid} p1")

        p2_pix = page2.get_pixmap(dpi=150)
        p2_jpg = p2_pix.tobytes("jpeg", jpg_quality=85)
        if len(p2_jpg) < 1024 or not p2_jpg.startswith(b"\xff\xd8"):
            raise RuntimeError(f"Invalid JPEG rendered for {class_id} #{sid} p2")

        p1_payload, p1_iv, p1_tag = encrypt_bytes(p1_jpg, aes_key)
        p2_payload, _, _ = encrypt_bytes(p2_jpg, aes_key)

        p1_fname = f"{class_id}_{sid_str}_p1.enc"
        p2_fname = f"{class_id}_{sid_str}_p2.enc"
        (OUTPUT_DIR / p1_fname).write_bytes(p1_payload)
        (OUTPUT_DIR / p2_fname).write_bytes(p2_payload)

        entries_4cd[(class_id, sid)] = {
            "classID": class_id,
            "studentID": sid_str,
            "name": official_name,
            "score": score,
            "absent": False,
            "comment": comment,
            "questionResults": question_results,
            "timestamp": TIMESTAMP,
            "file": p1_fname,
            "files": [p1_fname, p2_fname],
            "iv": p1_iv,
            "tag": p1_tag,
            "cipherLength": len(p1_payload),
        }
        print(f"  [OK] {class_id} #{sid:02d} {official_name}: score={score}, p1={len(p1_payload)}B, p2={len(p2_payload)}B")

    # Add absent entries for any roster student not in CSV (e.g. 4C #5, 4C #28)
    for class_id in ("4C", "4D"):
        for sid, official_name in sorted(roster_names[class_id].items()):
            if (class_id, sid) not in entries_4cd:
                entries_4cd[(class_id, sid)] = {
                    "classID": class_id,
                    "studentID": str(sid),
                    "name": official_name,
                    "score": 0,
                    "absent": True,
                    "comment": "本次小測缺考",
                    "questionResults": [],
                    "timestamp": TIMESTAMP,
                    "file": "",
                    "files": [],
                }
                print(f"  [ABSENT] {class_id} #{sid:02d} {official_name}")

    merged = preserved_entries + list(entries_4cd.values())
    merged.sort(
        key=lambda x: (
            CLASS_ORDER.get(str(x.get("classID", "")).strip().upper(), 99),
            int(x["studentID"]) if str(x.get("studentID", "")).isdigit() else 999,
        )
    )
    INDEX_PATH.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved {len(merged)} total entries (4CD={len(entries_4cd)}, preserved={len(preserved_entries)}) to {INDEX_PATH}")


if __name__ == "__main__":
    main()
