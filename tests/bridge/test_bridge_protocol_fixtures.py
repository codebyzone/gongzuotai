#!/usr/bin/env python3
"""Validate bridge protocol schema fixtures with a standards JSON Schema validator."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import jsonschema
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "docs" / "openmontage" / "protocol" / "bridge-protocol.v1.schema.json"
FIXTURE_DIR = ROOT / "docs" / "openmontage" / "protocol" / "fixtures"


class BridgeProtocolFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(cls.schema)
        cls.validator = Draft202012Validator(cls.schema, format_checker=FormatChecker())

    def _fixture(self, name: str) -> object:
        return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))

    def _assert_valid(self, name: str) -> None:
        errors = sorted(self.validator.iter_errors(self._fixture(name)), key=lambda e: list(e.path))
        self.assertEqual(errors, [], f"{name} should be valid: {[e.message for e in errors]}")

    def _assert_invalid(self, name: str) -> None:
        errors = list(self.validator.iter_errors(self._fixture(name)))
        self.assertTrue(errors, f"{name} should be rejected by schema")

    def test_schema_metadata_and_methods(self) -> None:
        self.assertEqual(self.schema.get("$schema"), "https://json-schema.org/draft/2020-12/schema")
        self.assertEqual(self.schema.get("x-maxMessageBytes"), 4194304)
        methods = self.schema["$defs"]["method"]["enum"]
        self.assertEqual(len(methods), 15)
        self.assertEqual(methods[0], "hello")
        self.assertEqual(methods[-1], "run.cancel")
        self.assertEqual(len(set(methods)), len(methods))

    def test_valid_request_reply_and_event_fixtures(self) -> None:
        for name in (
            "valid-request-hello.json",
            "valid-request-tool-execute.json",
            "valid-reply-result.json",
            "valid-reply-error.json",
            "valid-event.json",
        ):
            with self.subTest(fixture=name):
                self._assert_valid(name)

    def test_invalid_fixtures_are_rejected(self) -> None:
        for name in (
            "invalid-request-unknown-method.json",
            "invalid-request-bad-version.json",
            "invalid-request-extra-field.json",
            "invalid-reply-both-result-and-error.json",
            "invalid-reply-error-code.json",
            "invalid-event-bad-seq.json",
            "invalid-event-bad-timestamp.json",
        ):
            with self.subTest(fixture=name):
                self._assert_invalid(name)

    def test_validator_rejects_oversized_error_message_and_bad_request_id(self) -> None:
        valid_reply = self._fixture("valid-reply-error.json")
        assert isinstance(valid_reply, dict)
        too_long = dict(valid_reply)
        too_long["error"] = dict(valid_reply["error"], message="x" * 4001)
        self.assertTrue(list(self.validator.iter_errors(too_long)))

        bad_request = self._fixture("valid-request-hello.json")
        assert isinstance(bad_request, dict)
        bad_request = dict(bad_request, requestId="short")
        self.assertTrue(list(self.validator.iter_errors(bad_request)))

    def test_schema_file_is_valid_draft_2020_12(self) -> None:
        self.assertIsInstance(self.validator, jsonschema.protocols.Validator)


if __name__ == "__main__":
    unittest.main()
