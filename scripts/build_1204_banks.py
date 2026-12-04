#!/usr/bin/env python3
"""
Parse 1204 question banks from @MCP markdown files into UMD JS modules:
- js/bank_4cd_1204.js (116 questions: L1=32, L2=24, L3=28, L4=19, L5=13)
- js/bank_5bc_1204.js (125 questions: L1=28, L2=28, L3=28, L4=24, L5=17)
"""

import json
import os
import re
from collections import Counter

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MCP_DIR = os.path.abspath(os.path.join(BASE_DIR, "..", "..", "@MCP"))

LEVEL_META = {
    1: {"estTimeSec": 20, "minReadSec": 3, "basePoints": 2, "difficultyLevel": 1},
    2: {"estTimeSec": 30, "minReadSec": 4, "basePoints": 4, "difficultyLevel": 1},
    3: {"estTimeSec": 45, "minReadSec": 5, "basePoints": 7, "difficultyLevel": 2},
    4: {"estTimeSec": 65, "minReadSec": 6, "basePoints": 12, "difficultyLevel": 3},
    5: {"estTimeSec": 85, "minReadSec": 8, "basePoints": 18, "difficultyLevel": 3},
}


def infer_4cd_tags(stem: str, explanation: str, level: int):
    text = f"{stem} {explanation}"
    if any(k in text for k in ["換底", "lg", "ln", "log", "對數", "真數", "反函數"]):
        if any(k in text for k in ["單調", "定義域", "圖象", "值域", "奇偶", "反函數", "方程", "不等式"]):
            module = "對數函數與綜合"
        else:
            module = "對數運算"
    elif any(k in text for k in ["指數函數", "圖象", "單調", "定義域", "值域", "恆過", "過定點"]) and ("a^x" in text or "指數" in text or "^x" in text):
        module = "指數函數"
    elif any(k in text for k in ["指數", "次方", "根式", "冪", "\\sqrt", "^0", "a^", "2^", "3^", "5^", "0^"]):
        module = "指數冪與根式"
    else:
        module = "對數函數與綜合" if level >= 4 else "指數與對數基礎"

    # Topic & prereqTag for prerequisite remediation
    if "換底" in text:
        topic, prereq = "對數換底公式", "常用對數定義"
    elif "對數" in text and any(k in text for k in ["log_a M", "log_a(MN)", "相加", "相減", "降冪", "指對互化"]):
        topic, prereq = "對數運算法則", "對數基礎定義"
    elif "對數" in text or "\\log" in text or "\\ln" in text or "\\lg" in text:
        topic, prereq = "對數概念與性質", "對數基礎定義"
    elif "根式" in text or "\\sqrt" in text or "分數指數" in text or "負指數" in text:
        topic, prereq = "分數指數冪與根式", "指數冪定義"
    elif "反函數" in text or "單調" in text or "定義域" in text or "恆過" in text:
        topic, prereq = "指對數函數性質", "函數單調性與定義域"
    else:
        topic, prereq = "指數冪基礎運算", "指數冪定義"
    return module, topic, prereq


def infer_5bc_tags(stem: str, explanation: str, level: int):
    text = f"{stem} {explanation}"
    if any(k in text for k in ["數學歸納法", "歸納奠基", "歸納假設", "n=k+1", "n=k", "n=1"]):
        module = "數學歸納法"
        topic = "數學歸納法證明步驟"
        prereq = "歸納奠基驗證"
    elif any(k in text for k in ["排列", "階乘", "A_", "捆綁", "插空", "計數原理", "乘法", "加法", "樹狀圖", "取法", "選法", "走法", "出入口", "偶數", "幾位數", "明信片", "郵筒", "抽屜", "筆", "括號", "項數", "全排列", "相鄰", "不相鄰", "站成一排", "排隊", "數位"]):
        module = "計數原理與排列"
        if "捆綁" in text or "相鄰" in text or "插空" in text or "不相鄰" in text:
            topic, prereq = "捆綁法與插空法", "分步乘法與全排列"
        elif "A_" in text or "排列數" in text or "階乘" in text or "!" in text:
            topic, prereq = "排列數計算與方程", "排列數展開與階乘約分"
        else:
            topic, prereq = "分類加法與分步乘法", "計數原理基礎"
    else:
        module = "數列"
        if "等比" in text:
            topic, prereq = "等比數列通項與求和", "等比中項與通項公式"
        elif "等差" in text:
            topic, prereq = "等差數列通項與求和", "等差下標性質與公式"
        else:
            topic, prereq = "數列基礎運算", "數列下標與基本計算"
    return module, topic, prereq


def parse_markdown_bank(md_path: str, prefix: str, bank_type: str):
    with open(md_path, "r", encoding="utf-8") as f:
        lines = f.read().splitlines()

    questions = []
    current_level = None
    cur_q = None

    level_re = re.compile(r"^##\s+Level\s+(\d)")
    q_re = re.compile(r"^\s*(\d+)\.\s+(.*)$")
    opt_re = re.compile(r"^\s*[-*]\s+([A-D])\.\s+(.*)$")
    ans_re = re.compile(r"^\s*[-*]\s+\*\*答案\*\*\s*[:：]\s*\*\*([A-D])\*\*\s*(.*)$")

    def finalize_q():
        nonlocal cur_q
        if not cur_q:
            return
        if len(cur_q["options"]) != 4 or not cur_q["answer"]:
            raise ValueError(f"Malformed question {cur_q.get('num')}: opts={len(cur_q['options'])}, ans={cur_q['answer']}")
        lvl = cur_q["level"]
        meta = LEVEL_META[lvl]
        if bank_type == "4cd":
            module, topic, prereq = infer_4cd_tags(cur_q["stem"], cur_q["explanation"], lvl)
        else:
            module, topic, prereq = infer_5bc_tags(cur_q["stem"], cur_q["explanation"], lvl)

        qid = f"{prefix}_Q{cur_q['num']:03d}"
        questions.append({
            "id": qid,
            "num": cur_q["num"],
            "type": "single_choice",
            "level": lvl,
            "difficulty": f"L{lvl}",
            "difficultyLevel": meta["difficultyLevel"],
            "estTimeSec": meta["estTimeSec"],
            "minReadSec": meta["minReadSec"],
            "basePoints": meta["basePoints"],
            "module": module,
            "category": module,
            "topic": topic,
            "prereqTag": prereq,
            "stem": cur_q["stem"].strip(),
            "options": cur_q["options"],
            "answer": cur_q["answer"],
            "correctKeys": [cur_q["answer"]],
            "explanation": cur_q["explanation"],
            "hints": [cur_q["explanation"]] if cur_q["explanation"] else ["仔細審題並檢驗定義域或公式條件。"],
        })
        cur_q = None

    for raw_line in lines:
        line = raw_line.rstrip()
        m_lvl = level_re.match(line)
        if m_lvl:
            finalize_q()
            current_level = int(m_lvl.group(1))
            continue

        m_q = q_re.match(line)
        if m_q and current_level is not None:
            finalize_q()
            cur_q = {
                "num": int(m_q.group(1)),
                "level": current_level,
                "stem": m_q.group(2).strip(),
                "options": [],
                "answer": "",
                "explanation": "",
            }
            continue

        if cur_q is None:
            continue

        m_opt = opt_re.match(line)
        if m_opt:
            cur_q["options"].append({"key": m_opt.group(1), "text": m_opt.group(2).strip()})
            continue

        m_ans = ans_re.match(line)
        if m_ans:
            cur_q["answer"] = m_ans.group(1).strip()
            exp = m_ans.group(2).strip()
            # Clean leading/trailing parentheses around （解析：...）
            if exp.startswith("（") and exp.endswith("）"):
                exp = exp[1:-1]
            elif exp.startswith("(") and exp.endswith(")"):
                exp = exp[1:-1]
            if exp.startswith("解析：") or exp.startswith("解析:"):
                exp = exp[3:].strip()
            cur_q["explanation"] = exp
            continue

        # Multi-line stem continuation if before options
        stripped = line.strip()
        if stripped and not cur_q["options"] and not cur_q["answer"] and not stripped.startswith("---"):
            cur_q["stem"] += " " + stripped

    finalize_q()
    return questions


def write_umd_bank(out_path: str, global_var: str, title: str, questions: list):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    json_str = json.dumps(questions, ensure_ascii=False, indent=2)
    content = f"""/**
 * {os.path.basename(out_path)} - {title}
 * Auto-generated by scripts/build_1204_banks.py ({len(questions)} questions)
 * UMD module supporting Browser globals and Node.js CommonJS.
 */
(function (root, factory) {{
  if (typeof module === 'object' && module.exports) {{
    module.exports = factory();
  }} else {{
    root.{global_var} = factory();
  }}
}})(typeof globalThis !== 'undefined' ? globalThis : window, function () {{
  'use strict';
  return {json_str};
}});
"""
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(content)


def main():
    q_4cd = parse_markdown_bank(
        os.path.join(MCP_DIR, "4cd原子題選擇題.md"),
        "4CD1204",
        "4cd",
    )
    q_5bc = parse_markdown_bank(
        os.path.join(MCP_DIR, "5B原子題選擇題.md"),
        "5BC1204",
        "5bc",
    )

    assert len(q_4cd) == 116, f"Expected 116 4CD questions, got {len(q_4cd)}"
    assert len(q_5bc) == 125, f"Expected 125 5BC questions, got {len(q_5bc)}"

    c4 = Counter(q["level"] for q in q_4cd)
    c5 = Counter(q["level"] for q in q_5bc)
    assert dict(c4) == {1: 32, 2: 24, 3: 28, 4: 19, 5: 13}, f"Unexpected 4CD counts: {dict(c4)}"
    assert dict(c5) == {1: 28, 2: 28, 3: 28, 4: 24, 5: 17}, f"Unexpected 5BC counts: {dict(c5)}"

    write_umd_bank(
        os.path.join(BASE_DIR, "js", "bank_4cd_1204.js"),
        "BANK_4CD_1204",
        "高一 1204 大測三強化訓練題庫（指數與對數 116 題）",
        q_4cd,
    )
    write_umd_bank(
        os.path.join(BASE_DIR, "js", "bank_5bc_1204.js"),
        "BANK_5BC_1204",
        "高二文 1204 大測三強化訓練題庫（數列、計數排列與數學歸納法 125 題）",
        q_5bc,
    )

    print("4CD 1204:", len(q_4cd), dict(sorted(c4.items())), dict(Counter(q["module"] for q in q_4cd)))
    print("5BC 1204:", len(q_5bc), dict(sorted(c5.items())), dict(Counter(q["module"] for q in q_5bc)))


if __name__ == "__main__":
    main()
