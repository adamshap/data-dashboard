import json
import sys
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import chart_genie_parser as parser


class LiveParserTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.bundle = b"expected parser"
        for name in (parser.ASSET, parser.LOCK):
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
        (self.root / parser.ASSET).write_bytes(self.bundle)
        (self.root / parser.LOCK).write_text(json.dumps({
            "schema": 1, "sha256": sha256(self.bundle).hexdigest()
        }), encoding="utf-8")

    def test_recover_only_the_locked_bytes(self):
        path = self.root / parser.ASSET
        with patch.object(parser, "urlopen") as remote, patch.object(
                parser.subprocess, "check_output", return_value=b"wrong"):
            parser.restore_locked_parser(self.root)
            remote.assert_not_called()
            path.write_bytes(b"broken")
            remote.return_value = self.response(b"unexpected")
            with self.assertRaises(ValueError):
                parser.restore_locked_parser(self.root)
            self.assertEqual(path.read_bytes(), b"broken")
            remote.return_value = self.response(self.bundle)
            parser.restore_locked_parser(self.root)
            self.assertEqual(path.read_bytes(), self.bundle)

    def response(self, bundle):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = bundle
        return response

    def test_stale_edge_retries_and_checks_the_actual_bundle(self):
        with patch.object(parser, "urlopen", side_effect=[
            self.response(b"previous release"), self.response(self.bundle)
        ]) as get, patch.object(parser, "sleep") as pause:
            parser.verify_live_parser(self.root)
        self.assertEqual(get.call_count, 2)
        self.assertNotEqual(get.call_args_list[0].args[0].full_url,
                            get.call_args_list[1].args[0].full_url)
        pause.assert_called_once_with(5)

    def test_persistent_mismatch_still_fails(self):
        with patch.object(parser, "urlopen", side_effect=[
            self.response(b"wrong") for _ in range(4)
        ]) as get, patch.object(parser, "sleep"):
            with self.assertRaises(ValueError):
                parser.verify_live_parser(self.root)
        self.assertEqual(get.call_count, 4)

    def test_invalid_local_build_fails_without_network_or_retry(self):
        (self.root / parser.ASSET).write_bytes(b"wrong")
        with patch.object(parser, "urlopen") as get, patch.object(parser, "sleep") as pause:
            with self.assertRaises(ValueError):
                parser.verify_live_parser(self.root)
        get.assert_not_called()
        pause.assert_not_called()
