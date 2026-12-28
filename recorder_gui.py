"""Bilingual desktop front end for the local HOI4 recorder."""
import ctypes
import locale
import os
import queue
import subprocess
import sys
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, font, messagebox, ttk

REPOSITORY = 'https://github.com/nickadminroot/hoi4-timelapse'
LANGUAGES = ('Русский', 'English')
TEXT = {
    'title': ('Хронос · Запись партии HOI4', 'Chronos · HOI4 recorder'),
    'starting': ('Запуск записи…', 'Starting recorder…'),
    'waiting': ('Жду автосохранения', 'Waiting for an autosave'),
    'active': ('Запись идёт', 'Recording'),
    'stopping': ('Завершаю запись…', 'Finishing recording…'),
    'finished': ('Запись завершена', 'Recording complete'),
    'empty': ('Нет новых автосохранений', 'No new autosaves'),
    'failed': ('Ошибка записи', 'Recording error'),
    'waiting_hint': ('Запись начнётся со следующего автосохранения. Окно можно свернуть.',
                     'Recording starts with the next autosave. You can minimise this window.'),
    'active_hint': ('Оставьте приложение открытым до конца партии.',
                    'Keep the recorder open until the end of the game.'),
    'stopping_hint': ('Дождитесь закрытия архива.', 'Please wait while Chronos closes the archive.'),
    'finished_hint': ('Для импорта в Хронос выберите папку записи.',
                      'Select the recording folder to import this game into Chronos.'),
    'empty_hint': ('Архив не создан. Проверьте настройки HOI4 и путь к файлу.',
                   'No archive created. Check the HOI4 settings and the file path.'),
    'count': ('Сохранений', 'Saves'),
    'last': ('Последнее', 'Last save'),
    'size': ('Размер архива', 'Archive size'),
    'mb': ('МБ', 'MB'),
    'manual': ('Хронос не управляет автосохранениями.', 'Chronos does not control autosaves.'),
    'host': ('В сетевой игре запустите Хронос только на компьютере хоста.',
             'In multiplayer, run Chronos only on the host’s computer.'),
    'interval': ('Хост должен вручную включить локальные автосохранения и менять их частоту в настройках HOI4.',
                 'In HOI4 settings, the host must manually enable local autosaves and change the interval.'),
    'recommended': ('Рекомендуемая частота', 'Recommended interval'),
    'weekly': ('До войны', 'Before the war'),
    'daily': ('С начала боевых действий', 'Once fighting starts'),
    'week': ('Каждую неделю', 'Every week'),
    'day': ('Каждый день', 'Every day'),
    'share': ('Чтобы передать запись, отправьте оба файла из её папки.',
              'To share the recording, send both files from the recording folder.'),
    'files': ('saves.tar.zst  и  SHA256SUMS', 'saves.tar.zst  and  SHA256SUMS'),
    'scope': ('Приложение только создаёт архив сохранений. Оно не анализирует партию.',
              'This recorder only archives saves. It does not analyse the game.'),
    'github': ('Скачать Хронос для анализа партии с GitHub', 'Get Chronos on GitHub to analyse your game'),
    'github_tip': ('Открыть репозиторий Хроноса и инструкцию по импорту в браузере.',
                   'Open the Chronos repository and import instructions in your browser.'),
    'copy_link': ('Копировать ссылку', 'Copy link'),
    'source': ('Автосохранение HOI4', 'HOI4 autosave'),
    'browse': ('Выбрать…', 'Browse…'),
    'open': ('Открыть папку', 'Open folder'),
    'stop': ('Завершить запись', 'Finish recording'),
    'start': ('Новая запись', 'New recording'),
    'retry': ('Повторить', 'Retry'),
    'copy': ('Копировать путь', 'Copy path'),
    'show': ('Открыть папку сохранений', 'Open save folder'),
    'select': ('Выберите локальное автосохранение HOI4', 'Choose the local HOI4 autosave'),
    'change': ('Завершить текущую запись и начать новую с выбранным файлом?',
               'Finish this recording and start a new one with the selected file?'),
    'locate': ('Не удалось найти папку «Документы». Выберите файл автосохранения.',
               'Could not locate Documents. Select the autosave file.'),
    'language_tip': ('Сменить язык окна без остановки записи. Выбор сохранится на этом компьютере.',
                     'Change language without interrupting recording. This computer remembers your choice.'),
    'source_tip': ('Хронос только читает этот файл. Правой кнопкой мыши можно скопировать путь.',
                   'Chronos only reads this file. Right-click to copy the path.'),
    'browse_tip': ('Если HOI4 сохраняет игру в другом месте, выберите там autosave.hoi4.',
                   'If HOI4 saves elsewhere, select autosave.hoi4 in that folder.'),
    'open_tip': ('Открыть папку записи. Правой кнопкой мыши можно скопировать путь.',
                 'Open the recording folder. Right-click to copy its path.'),
    'stop_tip': ('Закрыть архив и оставить окно открытым. Крестик также завершает запись.',
                 'Finish the archive and keep this window open. Closing the window also finishes the archive.'),
    'start_tip': ('Ждать следующего автосохранения. Новая запись попадёт в отдельную папку.',
                  'Wait for the next autosave. The new recording goes into a separate folder.'),
    'count_tip': ('Число сохранений, записанных на диск. Одинаковые автосейвы подряд пропускаются.',
                  'Number of saves written to disk. Consecutive identical saves are skipped.'),
    'last_tip': ('Местное время последнего автосохранения, попавшего в архив.',
                 'Local time of the last autosave added to the archive.'),
    'size_tip': ('Размер сжатого архива на диске.', 'Size of the compressed archive on disk.'),
}


def preferred_language(path):
    try:
        return LANGUAGES.index(path.read_text(encoding='utf-8').strip())
    except (OSError, ValueError):
        if os.name == 'nt':
            return 0 if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3ff == 0x19 else 1
        return 0 if (locale.getlocale()[0] or '').startswith('ru') else 1


class RecorderWindow:
    def __init__(self, window, source, root, default_source, run_session):
        self.window = window
        self.root = root.absolute()
        self.default_source = default_source
        self.source = source.absolute() if source else None
        self.run_session = run_session
        self.settings = Path(os.environ.get('LOCALAPPDATA', Path.home() / '.config')) / 'Chronos/recorder-language'
        self.lang = preferred_language(self.settings)
        self.events = queue.SimpleQueue()
        self.cancel = None
        self.closing = False
        self.next_source = None
        self.tooltip = self.timer = None
        self.build()
        window.protocol('WM_DELETE_WINDOW', self.close)
        self.start()
        window.after(75, self.poll)

    def tr(self, key):
        return TEXT[key][self.lang]

    def build(self):
        w = self.window
        w.resizable(True, False)
        if os.name == 'nt':
            icon = sys.executable if getattr(sys, 'frozen', False) else Path(__file__).with_name('hoi4-watch.ico')
            if Path(icon).is_file():
                w.iconbitmap(default=str(icon))
        family = 'Segoe UI' if os.name == 'nt' else 'DejaVu Sans'
        self.scale = w.winfo_fpixels('1i') / 96
        px = self.px
        self.labels = {}
        body = tk.Frame(w, background='white', padx=px(24), pady=px(20))
        body.pack(fill='x')
        body.columnconfigure(0, weight=1)

        def label(parent, key, size=10, *, bold=False, muted=False, **layout):
            widget = tk.Label(parent, background='white', foreground='#526473' if muted else '#182938',
                              font=(family, size, 'bold' if bold else 'normal'), anchor='w',
                              justify='left', padx=0, pady=0)
            widget.grid(sticky='w', **layout)
            self.labels[key] = widget
            return widget

        top = tk.Frame(body, background='white')
        top.grid(row=0, column=0, sticky='ew')
        top.columnconfigure(1, weight=1)
        self.light = tk.Canvas(top, width=px(16), height=px(16), background='white', highlightthickness=0)
        self.light.grid(row=0, column=0, padx=(0, px(9)))
        label(top, 'status', 16, bold=True, row=0, column=1)
        self.language = ttk.Combobox(top, values=LANGUAGES, width=10, state='readonly')
        self.language.current(self.lang)
        self.language.grid(row=0, column=2, padx=(px(24), 0), ipady=px(2))
        self.language.bind('<<ComboboxSelected>>', self.switch)
        self.tip(self.language, 'language_tip')
        label(body, 'hint', muted=True, row=1, column=0, pady=(px(5), px(18))).configure(wraplength=px(520))

        stats = tk.Frame(body, background='white')
        stats.grid(row=2, column=0, sticky='ew')
        for column, key in enumerate(('count', 'last', 'size')):
            stats.columnconfigure(column, weight=1, uniform='metric')
            self.tip(label(stats, key, 9, muted=True, row=0, column=column), key + '_tip')
            self.tip(label(stats, key + '_value', 14, bold=True, row=1, column=column), key + '_tip')
        ttk.Separator(body).grid(row=3, column=0, sticky='ew', pady=px(16))
        self.guide = tk.Frame(body, background='white')
        self.guide.grid(row=4, column=0, sticky='ew')
        label(self.guide, 'manual', bold=True, row=0, column=0, columnspan=2)
        label(self.guide, 'host', row=1, column=0, columnspan=2, pady=(px(5), px(2)))
        label(self.guide, 'interval', row=2, column=0, columnspan=2).configure(wraplength=px(514))
        label(self.guide, 'recommended', bold=True, row=3, column=0, columnspan=2, pady=(px(13), px(5)))
        for i, (stage, cadence) in enumerate((('weekly', 'week'), ('daily', 'day'))):
            self.guide.columnconfigure(i, weight=1, uniform='phase')
            label(self.guide, stage, 9, muted=True, row=4, column=i)
            label(self.guide, cadence, bold=True, row=5, column=i)
        self.result = tk.Frame(body, background='white')
        self.result.grid(row=4, column=0, sticky='ew')
        label(self.result, 'share', row=0, column=0)
        label(self.result, 'files', bold=True, row=1, column=0, pady=px(6))
        label(body, 'source', 9, muted=True, row=5, column=0, pady=(px(18), px(4)))
        source_row = tk.Frame(body, background='white')
        source_row.grid(row=6, column=0, sticky='ew')
        source_row.columnconfigure(0, weight=1)
        self.path = ttk.Entry(source_row, state='readonly', width=46)
        self.path.grid(row=0, column=0, sticky='ew', ipady=px(4))
        self.path_font = font.nametofont('TkTextFont', root=w)
        for event in ('<Configure>', '<FocusIn>', '<FocusOut>'):
            self.path.bind(event, self.display_path)
        self.browse = ttk.Button(source_row, command=self.choose, width=12)
        self.browse.grid(row=0, column=1, sticky='ns', padx=(px(8), 0))
        self.tip(self.path, 'source_tip', lambda: self.source)
        self.tip(self.browse, 'browse_tip')
        label(body, 'scope', row=7, column=0, pady=(px(15), 0)).configure(wraplength=px(520))
        self.github = tk.Button(body, command=lambda: self.reveal(REPOSITORY), relief='flat',
                                foreground='#065fa9', activeforeground='#034278', background='white',
                                activebackground='white', font=(family, 10, 'underline'), cursor='hand2',
                                borderwidth=0, padx=0, pady=0, highlightthickness=1, highlightbackground='white')
        self.github.grid(row=8, column=0, sticky='w', pady=(px(2), 0))
        self.labels['github'] = self.github
        self.tip(self.github, 'github_tip', lambda: REPOSITORY)
        ttk.Separator(w).pack(fill='x')
        buttons = ttk.Frame(w, padding=(px(24), px(14)))
        buttons.pack(fill='x')
        self.open = ttk.Button(buttons, width=19, command=lambda: self.reveal(self.folder))
        self.open.pack(side='left', ipady=px(4))
        self.action = ttk.Button(buttons, width=22, command=self.toggle, default='active')
        self.action.pack(side='right', ipady=px(4))
        self.tip(self.open, 'open_tip', lambda: self.folder)
        self.tip(self.action, lambda: 'stop_tip' if self.cancel else 'start_tip')
        self.popup = tk.Menu(w, tearoff=False)
        for widget in (self.open, self.path, self.github):
            widget.bind('<Button-3>', self.menu)
            widget.bind('<Shift-F10>', self.menu)
            widget.bind('<Key-Menu>', self.menu)
        for button in (self.action, self.open, self.browse, self.github):
            button.bind('<Return>', lambda e: e.widget.invoke())
        w.bind('<Control-o>', lambda _: self.browse.invoke())
        w.bind('<Control-l>', lambda _: self.language.focus_set())
        w.bind('<Control-f>', lambda _: self.open.invoke())
        w.bind('<Unmap>', self.hide_tip)
        w.minsize(px(568), 1)

    def px(self, n):
        return round(n * self.scale)

    def tip(self, widget, key, path=None):
        def show():
            self.timer = None
            self.tooltip = tip = tk.Toplevel(self.window)
            tip.withdraw()
            tip.overrideredirect(True)
            text = self.tr(key() if callable(key) else key)
            if path and path():
                text += '\n' + str(path())
            tk.Label(tip, text=text, justify='left', relief='solid', borderwidth=1,
                     padx=6, pady=4, wraplength=self.px(430), background='#fffce8').pack()
            tip.update_idletasks()
            x = min(widget.winfo_pointerx(), widget.winfo_screenwidth() - tip.winfo_reqwidth())
            y = widget.winfo_pointery() + self.px(20)
            if y + tip.winfo_reqheight() > widget.winfo_screenheight():
                y = widget.winfo_rooty() - tip.winfo_reqheight()
            tip.geometry(f'+{x}+{y}')
            tip.deiconify()

        def schedule(_):
            self.hide_tip()
            self.timer = self.window.after(600, show)

        widget.bind('<Enter>', schedule)
        widget.bind('<Leave>', self.hide_tip)
        widget.bind('<ButtonPress>', self.hide_tip)

    def hide_tip(self, *_):
        if self.timer:
            self.window.after_cancel(self.timer)
            self.timer = None
        if self.tooltip:
            tip, self.tooltip = self.tooltip, None
            tip.destroy()

    def menu(self, event):
        self.hide_tip()
        source = event.widget is self.path
        link = event.widget is self.github
        path = REPOSITORY if link else (self.source if source else self.folder)
        if not path:
            return

        def copy():
            self.window.clipboard_clear()
            self.window.clipboard_append(str(path))

        menu = self.popup
        menu.delete(0, 'end')
        menu.add_command(label=self.tr('github' if link else ('show' if source else 'open')),
                         command=lambda: self.reveal(path.parent if source else path))
        menu.add_command(label=self.tr('copy_link' if link else 'copy'), command=copy)
        if source:
            menu.add_command(label=self.tr('browse'), command=self.browse.invoke, accelerator='Ctrl+O')
        x, y = event.x_root, event.y_root
        if event.type == tk.EventType.KeyPress:
            x, y = event.widget.winfo_rootx(), event.widget.winfo_rooty() + event.widget.winfo_height()
        menu.tk_popup(x, y)
        return 'break'

    def reveal(self, target):
        try:
            if os.name == 'nt':
                os.startfile(target)
            else:
                subprocess.Popen(['xdg-open', target])
        except OSError as error:
            messagebox.showerror(self.tr('title'), str(error), parent=self.window)

    def switch(self, _):
        self.lang = self.language.current()
        self.language.selection_clear()
        self.render()
        try:
            self.settings.parent.mkdir(parents=True, exist_ok=True)
            self.settings.write_text(LANGUAGES[self.lang], encoding='utf-8')
        except OSError:
            pass  # A read-only profile should not interrupt recording.

    def display_path(self, event=None):
        if not self.source:
            return
        text = str(self.source)
        # Keep the file name visible. Focusing the field restores the full path.
        if self.window.focus_get() != self.path:
            parts = self.source.parts
            available = self.path.winfo_width() - self.px(10)
            while len(parts) > 1 and self.path_font.measure(text) > available:
                parts = parts[1:]
                text = str(Path('…', *parts))
        self.path.configure(state='normal')
        self.path.delete(0, 'end')
        self.path.insert(0, text)
        self.path.configure(state='readonly')
        self.path.xview_moveto(1.0)

    def choose(self):
        path = filedialog.askopenfilename(parent=self.window, title=self.tr('select'),
                                          initialdir=self.source.parent if self.source else None,
                                          filetypes=[('Hearts of Iron IV', '*.hoi4')])
        if not path or Path(path) == self.source:
            return
        if self.cancel:
            if self.count and not messagebox.askyesno(self.tr('title'), self.tr('change'), parent=self.window):
                return
            self.next_source = Path(path)
            self.stop()
        else:
            self.source = Path(path)
            self.start()

    def render(self):
        self.window.title(self.tr('title'))
        for key, label in self.labels.items():
            if key in TEXT:
                label.configure(text=self.tr(key))
        self.labels['status'].configure(text=self.tr(self.status))
        hint = self.error or (self.tr('locate') if not self.source else '')
        if not hint and self.status + '_hint' in TEXT:
            hint = self.tr(self.status + '_hint')
        self.labels['hint'].configure(text=hint)
        colour = {'failed': '#bf3030', 'active': '#128254', 'finished': '#128254',
                  'stopping': '#987000'}.get(self.status, '#236abd')
        self.light.delete('all')
        self.light.create_oval(self.px(1), self.px(1), self.px(15), self.px(15), fill=colour, outline='')
        if self.status == 'finished':
            self.guide.grid_remove()
            self.result.grid()
        else:
            self.result.grid_remove()
            self.guide.grid()
        self.open.configure(text=self.tr('open'), state='normal' if self.folder else 'disabled')
        self.browse.configure(text=self.tr('browse'), state='disabled' if self.status == 'stopping' else 'normal')
        action = 'stop' if self.cancel else ('retry' if self.status == 'failed' else 'start')
        self.action.configure(text=self.tr(action), state='disabled' if self.status == 'stopping' else 'normal')
        self.labels['count_value'].configure(text=str(self.count))
        self.labels['last_value'].configure(text=self.when.astimezone().strftime('%H:%M:%S') if self.when else '—')
        size = f'{self.size / 1_000_000:.1f}'
        self.labels['size_value'].configure(text=(size if self.lang else size.replace('.', ',')) + ' ' + self.tr('mb'))

    def start(self):
        self.status = 'starting'
        self.error = ''
        self.count = self.size = 0
        self.when = self.folder = None
        if not self.source:
            try:
                self.source = self.default_source()
            except OSError:
                self.status = 'failed'
                self.render()
                return
        self.display_path()
        self.cancel = threading.Event()
        self.render()
        threading.Thread(target=self.worker, args=(self.source, self.cancel)).start()

    def worker(self, source, cancel):
        # Only the Tk thread touches widgets, even on a write error or a slow disk.
        try:
            size = self.run_session(source, self.root, cancel=cancel,
                                    started=lambda folder: self.events.put(('started', folder)),
                                    saved=lambda count, when, size: self.events.put(('saved', count, when, size)))
            self.events.put(('done', size))
        except (Exception, SystemExit) as error:  # noqa: BLE001 - relay worker failures to Tk
            self.events.put(('error', str(error)))

    def poll(self):
        while not self.events.empty():
            event, *data = self.events.get()
            if event == 'started':
                self.folder, = data
                if not self.cancel.is_set():
                    self.status = 'waiting'
            elif event == 'saved':
                self.count, self.when, self.size = data
                if not self.cancel.is_set():
                    self.status = 'active'
            else:
                self.cancel = None
                if event == 'error':
                    self.error, = data
                    self.status = 'failed'
                    self.closing = False
                    self.next_source = None
                elif self.closing:
                    self.window.destroy()
                    return
                elif self.next_source:
                    self.source, self.next_source = self.next_source, None
                    self.start()
                else:
                    self.size, = data
                    self.status = 'finished' if self.count else 'empty'
                    if not self.count:
                        self.folder = None
            self.render()
        self.window.after(75, self.poll)

    def stop(self):
        self.cancel.set()
        self.status = 'stopping'
        self.render()

    def toggle(self):
        if self.cancel:
            self.stop()
        else:
            self.start()

    def close(self):
        self.hide_tip()
        if self.cancel:
            self.closing = True
            self.stop()
        else:
            self.window.destroy()


def run_gui(source, root, default_source, run_session):
    if os.name == 'nt':
        ctypes.windll.user32.SetProcessDPIAware()
    window = tk.Tk()
    RecorderWindow(window, source, root, default_source, run_session)
    window.mainloop()
