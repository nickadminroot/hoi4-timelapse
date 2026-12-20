import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.library import _dictionary


class Dictionary(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.game = self.root / "game"
        self.game.mkdir()
        self.local = self.root / "parser" / "tokens.tsv"
        self.local.parent.mkdir()
        root = patch("replay.library.ROOT", self.root)
        root.start()
        self.addCleanup(root.stop)

    def test_import_uses_its_own_installation_and_cleans_up_on_error(self):
        binary = self.game / "hoi4"
        binary.touch()
        self.local.write_text("1\tother\n")
        with (
            patch("replay.library.write_tokens") as write,
            self.assertRaisesRegex(RuntimeError, "parse failed"),
            _dictionary(self.game) as path,
        ):
            write.assert_called_once_with(binary, path)
            path.write_text("1\tcurrent\n")
            raise RuntimeError("parse failed")
        self.assertFalse(path.exists())
        self.assertEqual(self.local.read_text(), "1\tother\n")

    def test_no_binary_requires_local_dictionary(self):
        with self.assertRaisesRegex(ValueError, "tokens.tsv"), _dictionary(self.game):
            self.fail("Missing dictionary accepted")
        self.local.write_text("1\tcustom\n")
        with _dictionary(self.game) as path:
            self.assertEqual(path, self.local)
        self.assertTrue(self.local.is_file())

    def test_unrecognized_binary_does_not_silently_use_another_version(self):
        (self.game / "hoi4").write_bytes(b"not a game")
        self.local.write_text("1\tother\n")
        with self.assertRaisesRegex(ValueError, "ELF"), _dictionary(self.game):
            self.fail("Unrecognized binary accepted")
