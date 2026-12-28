"""Run the recorder window against temporary files, without an installed game."""

import hashlib
import os
import runpy
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch


@unittest.skipUnless(os.name == 'nt' or os.environ.get('DISPLAY'), 'needs a desktop')
class RecorderWindowTest(unittest.TestCase):
    def setUp(self):
        try:
            import tkinter as tk
        except ImportError:
            self.skipTest('Tk is unavailable')
        from recorder_gui import RecorderWindow

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.source = base / 'сохранения' / 'autosave.hoi4'
        self.root = base / 'Записи'
        self.recorder = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'hoi4-watch.py'))
        self.window = tk.Tk()
        self.errors = []
        self.window.report_callback_exception = lambda _, error, __: self.errors.append(error)
        with patch.dict(os.environ, LOCALAPPDATA=str(base)):
            self.ui = RecorderWindow(self.window, None, self.root, lambda: self.source,
                                     self.recorder['run_session'])
        self.addCleanup(self.close)
        self.wait(lambda: self.ui.status == 'waiting')

    def wait(self, ready):
        deadline = time.monotonic() + 15
        while not ready():
            self.window.update()
            if self.errors:
                raise self.errors[0]
            if time.monotonic() > deadline:
                self.fail(f'Timed out in {self.ui.status}: {self.ui.error}')
            time.sleep(0.02)

    def close(self):
        if not self.window.children:
            return
        # A cancelled tooltip must not leave an invalid callback on its button.
        self.ui.open.event_generate('<Enter>')
        self.ui.open.event_generate('<Leave>')
        self.ui.close()
        self.wait(lambda: self.ui.cancel is None)
        self.assertFalse(self.window.children)
        self.assertEqual(self.errors, [])

    def test_record_switch_language_and_finish(self):
        from recorder_gui import REPOSITORY, preferred_language

        folder = self.ui.folder
        self.source.parent.mkdir()
        self.source.write_bytes(b'first day')
        self.wait(lambda: self.ui.count == 1)
        self.assertEqual(self.ui.status, 'active')
        for lang, text in enumerate(('Хронос не управляет', 'Chronos does not control')):
            self.ui.language.current(lang)
            self.ui.language.event_generate('<<ComboboxSelected>>')
            self.window.update()
            self.assertIn(text, self.ui.labels['manual'].cget('text'))
            self.assertEqual(preferred_language(self.ui.settings), lang)
            self.assertEqual(self.ui.folder, folder)
        with patch.object(self.ui, 'reveal') as reveal:
            self.ui.github.invoke()
            reveal.assert_called_once_with(REPOSITORY)
            self.ui.open.invoke()
            reveal.assert_called_with(folder)
        self.source.write_bytes(b'next week')
        self.ui.action.invoke()
        self.wait(lambda: self.ui.status == 'finished')
        self.assertEqual(self.ui.count, 2)
        self.assertEqual(self.ui.size, (folder / 'saves.tar.zst').stat().st_size)
        self.assertFalse((folder / 'saves.tar.zst.part').exists())
        self.assertEqual([line.split()[0] for line in (folder / 'SHA256SUMS').read_text().splitlines()],
                         [hashlib.sha256(data).hexdigest() for data in (b'first day', b'next week')])
        self.ui.action.invoke()
        self.wait(lambda: self.ui.status == 'waiting')
        self.assertNotEqual(folder, self.ui.folder)
        self.ui.action.invoke()
        self.wait(lambda: self.ui.status == 'empty')
        self.assertEqual(list(self.root.iterdir()), [folder])

    def test_close_during_save(self):
        folder = self.ui.folder
        self.source.parent.mkdir()
        self.source.write_bytes(b'last day')
        self.close()
        self.assertTrue((folder / 'saves.tar.zst').exists())
        self.assertFalse((folder / 'saves.tar.zst.part').exists())
