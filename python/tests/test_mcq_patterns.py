"""Regression tests for MCQ stem/option parsing."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from mcq_worker.dedupe import dedupe_questions
from mcq_worker.from_text import run_from_text_bundle
from mcq_worker.patterns import OPTION_LINE, lines_from_ocr_text, parse_mcq_blocks


def _parse(text: str) -> list[dict]:
    return parse_mcq_blocks(lines_from_ocr_text(text), "frame_000001.png", 0.92)


class OptionLineRegexTests(unittest.TestCase):
    def test_parenthesized_option_without_extra_punctuation(self) -> None:
        match = OPTION_LINE.match("(A) Paris")
        self.assertIsNotNone(match)
        assert match is not None
        self.assertEqual((match.group(1) or "").upper(), "A")
        self.assertEqual((match.group(2) or "").strip(), "Paris")

    def test_lowercase_parenthesized_option(self) -> None:
        match = OPTION_LINE.match("(a) Paris")
        self.assertIsNotNone(match)

    def test_ocr_junk_letter_dot_is_not_an_option(self) -> None:
        self.assertIsNone(OPTION_LINE.match("m. Quorum"))


class ParseMcqBlocksTests(unittest.TestCase):
    def test_numbered_stem_with_parenthesized_options(self) -> None:
        blocks = _parse(
            "1. What is the capital of France?\n"
            "(A) Paris\n"
            "(B) Lyon\n"
            "(C) Nice\n"
            "(D) Lille\n"
        )
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["stem"], "1. What is the capital of France?")
        self.assertEqual(
            blocks[0]["options"],
            {"A": "Paris", "B": "Lyon", "C": "Nice", "D": "Lille"},
        )

    def test_two_standard_questions_are_both_kept(self) -> None:
        blocks = _parse(
            "1. What is the capital of France?\n"
            "(A) Paris\n"
            "(B) Lyon\n"
            "(C) Nice\n"
            "(D) Lille\n"
            "\n"
            "2. What is 2+2?\n"
            "(A) 3\n"
            "(B) 4\n"
            "(C) 5\n"
            "(D) 6\n"
        )
        self.assertEqual(len(blocks), 2)
        self.assertEqual(blocks[0]["options"]["A"], "Paris")
        self.assertEqual(blocks[1]["stem"], "2. What is 2+2?")
        self.assertEqual(blocks[1]["options"]["B"], "4")

    def test_letter_dot_options_still_parse(self) -> None:
        blocks = _parse(
            "1. What is the capital of France?\n"
            "A. Paris\n"
            "B. Lyon\n"
            "C. Nice\n"
            "D. Lille\n"
        )
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["options"]["C"], "Nice")

    def test_inline_options_keep_stem_and_do_not_steal_later_answers(self) -> None:
        blocks = _parse(
            "1. What is the capital of France? (A) Paris (B) Lyon (C) Nice (D) Lille\n"
            "2. What is 2+2? (A) 3 (B) 4 (C) 5 (D) 6\n"
        )
        self.assertEqual(len(blocks), 2)
        self.assertIn("capital of France", blocks[0]["stem"])
        self.assertEqual(blocks[0]["options"]["A"], "Paris")
        self.assertIn("2+2", blocks[1]["stem"])
        self.assertEqual(blocks[1]["options"]["B"], "4")

    def test_numbered_stem_then_split_inline_option_lines(self) -> None:
        blocks = _parse(
            "1. What is the capital of France?\n"
            "(A) Paris (B) Lyon\n"
            "(C) Nice (D) Lille\n"
        )
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["stem"], "1. What is the capital of France?")
        self.assertEqual(
            blocks[0]["options"],
            {"A": "Paris", "B": "Lyon", "C": "Nice", "D": "Lille"},
        )

    def test_stem_then_inline_option_line(self) -> None:
        blocks = _parse(
            "What is the capital of France?\n"
            "(A) Paris (B) Lyon (C) Nice (D) Lille\n"
        )
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["stem"], "What is the capital of France?")
        self.assertEqual(blocks[0]["options"]["D"], "Lille")

    def test_inline_questions_are_not_deduped_as_placeholder_stems(self) -> None:
        blocks = _parse(
            "(A) Paris (B) Lyon (C) Nice (D) Lille\n"
            "\n"
            "(A) 3 (B) 4 (C) 5 (D) 6\n"
        )
        drafts = [
            {
                "stem": b.get("stem", ""),
                "options": dict(b.get("options") or {}),
                "source_frames": list(b.get("source_frames") or []),
                "confidence": float(b.get("confidence") or 0.0),
            }
            for b in blocks
        ]
        self.assertEqual(len(blocks), 2)
        self.assertEqual(blocks[0]["options"]["A"], "Paris")
        self.assertEqual(blocks[1]["options"]["A"], "3")
        self.assertNotEqual(blocks[0]["options"], blocks[1]["options"])
        self.assertEqual(len(dedupe_questions(drafts)), 2)


class TextBundlePipelineTests(unittest.TestCase):
    def test_from_text_bundle_emits_options_for_standard_mcqs(self) -> None:
        bundle = [
            {
                "name": "frame_000001.png",
                "meanConfidence": 92,
                "text": (
                    "1. What is the capital of France?\n"
                    "(A) Paris\n"
                    "(B) Lyon\n"
                    "(C) Nice\n"
                    "(D) Lille\n"
                    "\n"
                    "2. What is 2+2?\n"
                    "(A) 3\n"
                    "(B) 4\n"
                    "(C) 5\n"
                    "(D) 6\n"
                ),
            }
        ]
        with tempfile.TemporaryDirectory() as tmp:
            bundle_path = os.path.join(tmp, "bundle.json")
            out_dir = os.path.join(tmp, "out")
            with open(bundle_path, "w", encoding="utf-8") as fh:
                json.dump(bundle, fh)
            rc = run_from_text_bundle(bundle_path, out_dir, tmp)
            self.assertEqual(rc, 0)
            with open(os.path.join(out_dir, "mcq_questions.json"), encoding="utf-8") as fh:
                payload = json.load(fh)
        questions = payload["questions"]
        self.assertEqual(len(questions), 2)
        self.assertEqual(questions[0]["options"]["A"], "Paris")
        self.assertEqual(questions[1]["options"]["B"], "4")
        self.assertNotEqual(questions[0]["stem"], questions[1]["stem"])


if __name__ == "__main__":
    unittest.main()
