"""Convert the review workbook to the browser question bank."""

import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path
import re
import unicodedata
from xml.etree import ElementTree as ET
from zipfile import ZipFile


NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "public/assets/js/data/questions.js"
VERIFIED_OPTIONS = Path(__file__).with_name("verified-options.json")
ANSWER_REVIEW = Path(__file__).with_name("answer-review.json")
REVIEW_QUESTIONS = Path(__file__).with_name("review-questions.json")
BANK_SIZE = 456
LETTERS = "ABCDE"


def read_rows(workbook):
    with ZipFile(workbook) as archive:
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            strings = [read_text(entry) for entry in shared]
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))

    for row in sheet.findall("s:sheetData/s:row", NS):
        cells = {}
        for cell in row.findall("s:c", NS):
            value = cell.findtext("s:v", namespaces=NS)
            if cell.get("t") == "s" and value is not None:
                value = strings[int(value)]
            elif cell.get("t") == "inlineStr":
                value = read_text(cell)
            if value and value.strip():
                column = re.sub(r"\d+$", "", cell.attrib["r"])
                cells[column] = value.strip()
        if cells:
            yield int(row.attrib["r"]), cells


def read_text(element):
    return "".join(node.text or "" for node in element.findall(".//s:t", NS))


def match_key(stem, options):
    return tuple(re.sub(r"\s+", "", unicodedata.normalize("NFKC", text)) for text in [stem, *options])


def load_supplement(paths):
    by_question = defaultdict(dict)
    for path in paths:
        questions = json.loads(path.read_text(encoding="utf-8-sig"))["questions"]
        for question in questions:
            options = {option["label"]: option["text"].strip() for option in question["options"]}
            if not all(options.get(letter) for letter in LETTERS):
                continue
            key = match_key(question["question"], [options[letter] for letter in "ABCD"])
            by_question[key][match_key(options["E"], [])] = options["E"]
    return by_question


def convert(workbook, supplements, expected_count):
    rows = list(read_rows(workbook))
    if len(rows) < 2 or [rows[1][1].get(column) for column in "ABCDE"] != [
        "标题", "选项A", "选项B", "选项C", "选项D"
    ]:
        raise ValueError("工作表的第二行应依次包含标题、选项 A–D。")

    questions_by_row = {}
    repaired = []
    incomplete = []
    for row_number, cells in rows[2:]:
        if set(cells) != set("ABCDEF"):
            raise ValueError(f"Excel 第 {row_number} 行应有题干、四个选项和答案。")
        stem = cells["A"]
        options = [cells[column] for column in "BCDE"]
        answer = "".join(sorted(cells["F"].upper()))
        if not re.fullmatch(r"[A-E]+", answer) or len(answer) != len(set(answer)):
            raise ValueError(f"Excel 第 {row_number} 行的答案无效。")

        question_id = len(questions_by_row) + 1
        if "E" in answer:
            candidates = supplements.get(match_key(stem, options), {})
            if len(candidates) == 1:
                options.append(next(iter(candidates.values())))
                repaired.append(question_id)
            else:
                incomplete.append(question_id)
        questions_by_row[row_number] = {
            "id": question_id, "stem": stem, "options": options, "answer": answer,
            "type": "单选" if len(answer) == 1 else "多选",
        }

    if len(questions_by_row) != expected_count:
        raise ValueError(f"题库有 {len(questions_by_row)} 题，预期 {expected_count} 题。")
    return questions_by_row, repaired, incomplete


def bank_version(questions):
    source_data = json.dumps(list(questions), ensure_ascii=False, indent=2)
    return hashlib.sha256(source_data.encode("utf-8")).hexdigest()[:16]


def apply_answer_review(questions_by_row):
    review = json.loads(ANSWER_REVIEW.read_text(encoding="utf-8"))
    previous_questions = questions_by_row.copy()
    corrections = review["answerCorrections"]
    for row, (old_answer, new_answer) in (review["changes"] | corrections).items():
        row_number = int(row)
        question = questions_by_row[row_number]
        before = "".join(sorted(old_answer))
        after = "".join(sorted(new_answer))
        if question["answer"] not in (before, after) or (len(before) == 1) != (len(after) == 1):
            raise ValueError(f"Excel 第 {row} 行的答案或题型与复核清单不符。")
        previous_questions[row_number] = {**question, "answer": before}
        # Follow-up corrections keep the storage key of the reviewed bank.
        question["answer"] = before if row in corrections else after

    previous_version = bank_version(previous_questions.values())
    version = bank_version(questions_by_row.values())
    for row, (old_answer, _) in review["changes"].items():
        questions_by_row[int(row)].update(reviewStatus="updated", previousAnswer="".join(sorted(old_answer)))
    for row, (old_answer, new_answer) in corrections.items():
        questions_by_row[int(row)].update(
            answer="".join(sorted(new_answer)), answerBeforeCorrection="".join(sorted(old_answer))
        )
    for row in review["disputed"]:
        questions_by_row[row]["reviewStatus"] = "disputed"
    for row in review["examKeyMayDiffer"]:
        questions_by_row[row]["examKeyMayDiffer"] = True
    return previous_version, version


def apply_temporary_single_choice(questions, incomplete_ids):
    original_options = [
        "一定时期一定程度上对社会生产力的发展具有推动作用",
        "引起社会经济严重倒退",
        "产生了国家垄断资本主义",
        "不断地促进生产力和社会经济向前发展",
    ]
    for question_id in incomplete_ids:
        question = questions[question_id - 1]
        if (question["stem"], question["answer"], question["options"]) == (
            "垄断资本主义的历史作用是", "AE", original_options
        ):
            question.update(answer="A", type="单选")
            return question_id
    return None


def correct_option_typos(questions):
    corrections = {
        "法国科学家路易 · 巴斯德说：“在观察事物之际，机遇偏爱有准备的头脑。”这句话强调了": (
            3,
            "人们在认识事物是要有理性的指导",
            "人们在认识事物时要有理性的指导",
        ),
        "真理和价值的对立统一关系表现在": (
            1,
            "实践与价值在实践和认识活动中是相互制约、相互引导、相互促进的",
            "真理与价值在实践和认识活动中是相互制约、相互引导、相互促进的",
        ),
        "社会主义发展史的两次飞跃": (
            3,
            "社会主义由理论到实践",
            "社会主义由理论到实践的发展",
        ),
    }
    for question in questions:
        correction = corrections.get(question["stem"])
        if correction is None:
            continue
        index, original, corrected = correction
        if question["options"][index] == original:
            question["options"][index] = corrected


def deduplicate_questions(questions):
    first_ids = {}
    unique = []
    aliases = {}
    for question in questions:
        key = (
            match_key(question["stem"], question["options"]),
            question["answer"],
            question["type"],
        )
        first_id = first_ids.get(key)
        if first_id is not None:
            aliases[question["id"]] = first_id
        else:
            first_ids[key] = question["id"]
            unique.append(question)
    return unique, aliases


def merge_reviewed_duplicates(questions, aliases):
    retained_ids = {156: 357, 246: 345, 316: 167, 368: 152}
    questions_by_id = {question["id"]: question for question in questions}
    option_letter_maps = {}
    for removed_id, retained_id in retained_ids.items():
        removed = questions_by_id.get(removed_id)
        retained = questions_by_id.get(retained_id)
        pair = f"第 {removed_id}、{retained_id} 题"
        if removed is None or retained is None or removed["type"] != retained["type"]:
            raise ValueError(f"{pair}的题号或题型与确认过的合并版本不符。")

        removed_options = removed["options"]
        if removed_id == 246:
            if (
                removed["stem"] != retained["stem"]
                or removed_options[1] != "商品的使用价值是对它的购买消费者而言的"
            ):
                raise ValueError(f"{pair}与确认过的 B 项语序差异不符。")
            removed_options = [removed_options[0], "商品的使用价值是对购买它的消费者而言的", *removed_options[2:]]
        if (
            len(set(removed_options)) != len(removed_options)
            or sorted(removed_options) != sorted(retained["options"])
        ):
            raise ValueError(f"{pair}的选项无法逐一对应。")

        retained_letters = dict(zip(retained["options"], LETTERS))
        mapped_letters = "".join(retained_letters[option] for option in removed_options)
        original_letters = LETTERS[:len(removed_options)]
        translated_answer = removed["answer"].translate(str.maketrans(original_letters, mapped_letters))
        if (
            set(removed["answer"]) - set(original_letters)
            or "".join(sorted(translated_answer)) != retained["answer"]
        ):
            raise ValueError(f"{pair}的正确选项无法对应。")
        if mapped_letters != original_letters:
            option_letter_maps[removed_id] = mapped_letters

    # An exact duplicate of a removed question has the same original option order.
    option_letter_maps.update({
        old_id: option_letter_maps[current_id]
        for old_id, current_id in aliases.items()
        if current_id in option_letter_maps
    })
    aliases = {old_id: retained_ids.get(current_id, current_id) for old_id, current_id in aliases.items()}
    kept = [question for question in questions if question["id"] not in retained_ids]
    return kept, aliases | retained_ids, option_letter_maps


def review_question_key(question):
    def normalize(text):
        return "".join(char for char in unicodedata.normalize("NFKC", text).lower() if char.isalnum())

    return normalize(question["stem"]), tuple(sorted(normalize(option) for option in question["options"]))


def load_review_questions(questions):
    additions = json.loads(REVIEW_QUESTIONS.read_text(encoding="utf-8"))
    ids = set()
    keys = {review_question_key(question) for question in questions}
    for addition in additions:
        question_id = addition["id"]
        options = addition["options"]
        answer = addition["answer"]
        key = review_question_key(addition)
        if question_id <= BANK_SIZE or question_id in ids or key in keys:
            raise ValueError(f"复习补充题 {question_id} 的题号或题面重复。")
        if (
            not key[0] or not 4 <= len(options) <= len(LETTERS)
            or any(not option for option in key[1]) or len(set(key[1])) != len(options)
            or not answer or set(answer) - set(LETTERS[:len(options)])
            or answer != "".join(sorted(set(answer)))
            or addition["type"] not in ("单选", "多选")
            or (addition["type"] == "单选" and len(answer) != 1)
        ):
            raise ValueError(f"复习补充题 {question_id} 的题面、题型或答案无效。")
        if (
            addition["reviewCoverage"] not in ("direct", "partial")
            or not 1 <= addition["reviewTopic"] <= 13
            or not addition["source"].strip() or not addition["answerSource"].strip()
        ):
            raise ValueError(f"复习补充题 {question_id} 的考点或来源无效。")
        ids.add(question_id)
        keys.add(key)
    return sorted(additions, key=lambda question: question["id"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--supplement", type=Path, action="append", default=[],
                        help="可重复传入含题干及 A–E 选项的本地 JSON 题库")
    parser.add_argument("--expected-count", type=int, default=BANK_SIZE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    questions_by_row, repaired, incomplete = convert(
        args.workbook, load_supplement([VERIFIED_OPTIONS, *args.supplement]), args.expected_count
    )
    if len(questions_by_row) == BANK_SIZE:
        previous_version, version = apply_answer_review(questions_by_row)
    else:
        previous_version = version = bank_version(questions_by_row.values())
    questions = list(questions_by_row.values())
    for question_id in repaired:
        questions[question_id - 1]["reviewStatus"] = "restored-e"
    for question_id in incomplete:
        questions[question_id - 1]["reviewStatus"] = "missing-e"
    correct_option_typos(questions)
    single_choice_id = apply_temporary_single_choice(questions, incomplete)
    if single_choice_id is not None:
        incomplete.remove(single_choice_id)
        print(f"第 {single_choice_id} 题暂按单选 A 判分。")

    aliases = {}
    option_letter_maps = {}
    if len(questions) == BANK_SIZE:
        questions, aliases = deduplicate_questions(questions)
        print(f"合并 {len(aliases)} 条完全重复的记录。")
        questions, aliases, option_letter_maps = merge_reviewed_duplicates(questions, aliases)
        print("合并已确认的题干或选项改写题。")
        review_questions = load_review_questions(questions)
        questions.extend(review_questions)
        print(f"补充 {len(review_questions)} 道复习范围相关题。")
    data = json.dumps(questions, ensure_ascii=False, indent=2)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        "// 由 scripts/import_questions.py 生成。\n"
        f'export const bankVersion = "{version}";\n'
        f'export const previousBankVersion = "{previous_version}";\n'
        f"export const questionIdAliases = {json.dumps(aliases, indent=2, sort_keys=True)};\n"
        f"export const questionOptionLetterMap = {json.dumps(option_letter_maps, indent=2, sort_keys=True)};\n"
        f"export const questionDatabase = {data};\n",
        encoding="utf-8", newline="\n",
    )
    singles = sum(question["type"] == "单选" for question in questions)
    print(f"共 {len(questions)} 题，单选 {singles}，多选 {len(questions) - singles}。")
    print(f"补全选项 E：{repaired}；仅供参考：{incomplete}。")


if __name__ == "__main__":
    main()
