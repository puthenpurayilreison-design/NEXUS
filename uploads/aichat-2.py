"""Sezione AI: chat con un modello che gira sul PC (Gemma 4 via llama.cpp). Legge anche foto e screenshot.

- Scrivi in italiano o in inglese: risponde nella stessa lingua, a pezzi mentre "pensa" (streaming).
- Foto: pulsante immagine, trascina un file, oppure Ctrl+V di uno screenshot.
- Le chat restano salvate (a sinistra), con le foto.
- Il modello si accende alla prima domanda e si spegne da solo dopo qualche minuto (GPU libera per i film).
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from pathlib import Path

from PySide6.QtCore import (Qt, QTimer, Signal, QVariantAnimation, QObject, QAbstractAnimation, QRectF,
                            QPropertyAnimation, QEasingCurve)
from PySide6.QtGui import (QImage, QPixmap, QPainter, QColor, QPainterPath, QKeyEvent, QFont,
                           QSyntaxHighlighter, QTextCharFormat)
from PySide6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QScrollArea, QFrame, QLabel, QPlainTextEdit,
                               QListWidget, QListWidgetItem, QFileDialog, QApplication, QSizePolicy, QMenu,
                               QTextBrowser, QPushButton, QLineEdit, QDialog)

from . import icons, llm
from .config import DATA, settings, atomic_write
from .theme import theme
from .widgets import label, button, IconButton, alive, Segmented, Toggle

ADIR = DATA / "ai"
IMG_DIR = ADIR / "img"
CHATS = ADIR / "chats.json"
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
SUGGEST = [("🧩", "Analizza il mio codice e dimmi come migliorarlo: "),
           ("🐛", "Ho un errore, aiutami a risolverlo: "),
           ("📄", "Riassumi un documento (allega un file)"),
           ("🌐", "Cerca sul web: ")]


def _load() -> list[dict]:
    try:
        d = json.loads(CHATS.read_text("utf-8"))
        return d if isinstance(d, list) else []      # un oggetto/lista corrotta non è una cronologia
    except Exception:
        return []


def _save(chats):
    try:
        if not isinstance(chats, list):
            chats = []
        chats = [c for c in chats if isinstance(c, dict)][:200]
        ADIR.mkdir(parents=True, exist_ok=True)
        atomic_write(CHATS, json.dumps(chats, ensure_ascii=False))
    except Exception as e:
        print(f"[chat] salvataggio chat fallito: {e}")  # il disco pieno non deve far crashare la chat


def _slug(s: str) -> str:
    import re
    s = re.sub(r"[^\w\s-]", "", (s or "chat")).strip().lower()
    return re.sub(r"[\s]+", "-", s)[:40] or "chat"


def _chat_to_md(c: dict) -> str:
    """Esporta una conversazione in Markdown (pulito, incollabile ovunque)."""
    title = c.get("title") or "Conversazione"
    out = [f"# {title}\n"]
    for m in c.get("messages", []):
        who = "**Tu:**" if m.get("role") == "user" else "**AI:**"
        out.append(f"{who}\n\n{(m.get('text') or '').strip()}\n")
    out.append("\n---\n*Esportata da NOVA · Designed by Reison*")
    return "\n".join(out)


def _chat_to_html(c: dict) -> str:
    """Esporta una conversazione in una pagina HTML scura e leggibile (offline, self-contained)."""
    import html as _h
    title = _h.escape(c.get("title") or "Conversazione")
    rows = []
    for m in c.get("messages", []):
        role = m.get("role")
        who = "Tu" if role == "user" else "AI"
        cls = "u" if role == "user" else "a"
        body = _h.escape(m.get("text", "") or "")
        # blocchi di codice ```...``` → <pre>
        import re
        def _code(mt):
            return "<pre><code>" + mt.group(2) + "</code></pre>"
        body = re.sub(r"```([^\n`]*)\n?(.*?)```", _code, body, flags=re.DOTALL)
        body = body.replace("\n", "<br>")
        rows.append(f"<div class='msg {cls}'><div class='who'>{who}</div><div class='bub'>{body}</div></div>")
    body = "\n".join(rows)
    return (
        "<!doctype html><html lang='it'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{title} · NOVA</title><style>"
        "body{background:#0e0e12;color:#e8e8ea;font-family:'Segoe UI',-apple-system,Roboto,sans-serif;"
        "margin:0;padding:34px 18px;line-height:1.6}.wrap{max-width:780px;margin:0 auto}"
        "h1{font-size:20px;color:#fff;margin:0 0 22px}.msg{margin:14px 0;display:flex;flex-direction:column}"
        ".msg.u{align-items:flex-end}.who{font-size:11px;color:#8a8a92;margin:0 6px 4px}"
        ".bub{max-width:88%;padding:11px 15px;border-radius:16px;white-space:normal}"
        ".a .bub{background:#1a1a22}.u .bub{background:#6366F1;color:#fff}"
        "pre{background:#0b0b0f;padding:12px;border-radius:10px;overflow:auto;margin:8px 0}"
        "code{font-family:'JetBrains Mono',Consolas,monospace;font-size:13px}"
        ".sig{margin-top:28px;text-align:center;color:#55555c;font-size:12px}</style></head>"
        f"<body><div class='wrap'><h1>{title}</h1>{body}"
        "<div class='sig'>Esportata da NOVA · Designed by Reison</div></div></body></html>")


def _model_info() -> dict:
    """Scheda del modello locale scelto; se il modello non esiste più nelle impostazioni
    usa il primo disponibile invece di lanciare KeyError a ogni aggiornamento di stato."""
    try:
        return llm.MODELS[llm.model_key()]
    except Exception:
        try:
            return next(iter(llm.MODELS.values()))
        except Exception:
            return {"name": "AI locale", "desc": "sul tuo PC"}


def _safe_ctx_tokens(val) -> int:
    """Converte la context window salvata in int, senza ValueError se è testo non valido."""
    try:
        n = int(val)
    except (TypeError, ValueError):
        n = 16384
    return max(512, min(131072, n))


def _store_image(img: QImage) -> str | None:
    """Copia la foto nella cartella della chat (JPEG, max 1600 px) e restituisce il percorso."""
    if img.isNull():
        return None
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    if max(img.width(), img.height()) > 1600:
        img = img.scaled(1600, 1600, Qt.KeepAspectRatio, Qt.SmoothTransformation)
    name = hashlib.sha1(f"{time.time_ns()}{img.width()}x{img.height()}".encode()).hexdigest()[:20] + ".jpg"
    path = IMG_DIR / name
    if not path.exists():
        img.convertToFormat(QImage.Format_RGB32).save(str(path), "JPG", 90)
    return str(path)


def _rounded(pm: QPixmap, r=10) -> QPixmap:
    out = QPixmap(pm.size())
    out.fill(Qt.transparent)
    p = QPainter(out)
    p.setRenderHint(QPainter.Antialiasing)
    path = QPainterPath()
    path.addRoundedRect(0, 0, pm.width(), pm.height(), r, r)
    p.setClipPath(path)
    p.drawPixmap(0, 0, pm)
    p.end()
    return out


class ClickableThumb(QLabel):
    """Miniatura di un allegato (foto): ci clicchi sopra e si apre a tutto schermo. Emette il percorso."""
    clicked = Signal(str)

    def __init__(self, path: str):
        super().__init__()
        self._path = path
        self.setCursor(Qt.PointingHandCursor)
        self.setToolTip("Clicca per vederla grande")

    def mousePressEvent(self, e):
        if e.button() == Qt.LeftButton:
            self.clicked.emit(self._path)
        super().mousePressEvent(e)


class ImageViewer(QDialog):
    """Visualizzatore a tutto schermo per un allegato immagine: sfondo scuro, foto al centro,
    una ✕ in alto a destra (o Esc, o un clic sullo sfondo) per tornare alla chat."""

    def __init__(self, path: str, parent=None):
        super().__init__(parent)
        self._pm = QPixmap(path)
        self.setWindowFlags(Qt.FramelessWindowHint | Qt.Dialog)
        self.setModal(True)
        self.setStyleSheet("QDialog{background:rgba(6,7,10,0.97);}")
        win = parent.window() if parent is not None else None
        if win is not None:
            g = win.geometry()
            w, h = int(g.width() * 0.94), int(g.height() * 0.94)
            self.resize(w, h)
            self.move(g.center().x() - w // 2, g.center().y() - h // 2)
        else:
            self.resize(960, 720)
        self._img = QLabel(self)
        self._img.setAlignment(Qt.AlignCenter)
        self._img.setStyleSheet("background:transparent;")
        self._name = QLabel(Path(path).name, self)
        self._name.setStyleSheet("color:rgba(255,255,255,0.72);font-size:12px;background:transparent;")
        self._x = QPushButton("✕", self)
        self._x.setCursor(Qt.PointingHandCursor)
        self._x.setFixedSize(42, 42)
        self._x.setToolTip("Chiudi e torna alla chat (anche Esc)")
        self._x.setStyleSheet(
            "QPushButton{background:rgba(255,255,255,0.10);color:#fff;border:none;border-radius:21px;"
            "font-size:19px;font-weight:600;}"
            "QPushButton:hover{background:rgba(255,255,255,0.24);}"
            "QPushButton:pressed{background:rgba(255,255,255,0.32);}")
        self._x.clicked.connect(self.accept)
        self._relayout()

    def _relayout(self):
        m = 56
        aw, ah = max(40, self.width() - 2 * m), max(40, self.height() - 2 * m)
        self._img.setGeometry(m, m, aw, ah)
        if not self._pm.isNull():
            bw = min(aw, self._pm.width())
            bh = min(ah, self._pm.height())
            self._img.setPixmap(self._pm.scaled(bw, bh, Qt.KeepAspectRatio, Qt.SmoothTransformation))
        self._x.move(self.width() - 56, 16)
        self._name.move(22, 26)
        self._name.adjustSize()

    def resizeEvent(self, e):
        super().resizeEvent(e)
        self._relayout()

    def mousePressEvent(self, e):
        # un clic sullo sfondo scuro (fuori dalla foto) chiude; sulla foto no
        if not self._img.geometry().contains(e.position().toPoint()):
            self.accept()
        super().mousePressEvent(e)


def show_image(path: str, parent=None):
    """Apre l'allegato immagine a tutto schermo."""
    try:
        if QPixmap(path).isNull():
            return
        ImageViewer(path, parent).exec()
    except Exception:
        pass


# ---------------------------------------------------------------- bolle
class Typing(QWidget):
    """Indicatore 'sta scrivendo' stile iMessage: tre puntini in una bollina, che salgono e si illuminano
    a onda, in sequenza. Tinta accento per restare in tema Vice City."""

    def __init__(self):
        super().__init__()
        self.setFixedSize(62, 30)
        self.t = 0.0
        self.a = QVariantAnimation(self, startValue=0.0, endValue=1.0, duration=1300, loopCount=-1)
        self.a.valueChanged.connect(self._tick)
        if theme.motion:
            self.a.start()
        # senza animazioni i puntini restano fermi ma ben visibili (onda "congelata" a metà)
        if not theme.motion:
            self.t = 0.25

    def _tick(self, v):
        self.t = v
        if self.isVisible():
            self.update()

    def showEvent(self, e):
        super().showEvent(e)
        if theme.motion and self.a.state() != QAbstractAnimation.State.Running:
            self.a.start()            # riavvia solo quando è davvero a schermo: zero CPU da nascosto

    def hideEvent(self, e):
        super().hideEvent(e)
        self.a.stop()

    def paintEvent(self, e):
        import math
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        p.setPen(Qt.NoPen)
        r = QRectF(self.rect())
        # bollina (come la bolla iMessage)
        rad = (r.height() - 6) / 2
        p.setBrush(QColor(theme.surface3))
        p.drawRoundedRect(r.adjusted(0, 3, 0, -3), rad, rad)
        cy = r.height() / 2
        for i in range(3):
            # onda morbida: ogni puntino sfasato, sale e brilla in sequenza
            k = (math.sin((self.t - i * 0.16) * 6.283) + 1) / 2
            cx = 17 + i * 14
            lift = 2.6 * k
            c = QColor(theme.accent)
            c.setAlphaF(0.40 + 0.60 * k)
            p.setBrush(c)
            rr = 3.0 + 0.7 * k
            p.drawEllipse(QRectF(cx - rr, cy - lift - rr, 2 * rr, 2 * rr))


class MdView(QTextBrowser):
    """Testo del messaggio: markdown vero (grassetto, elenchi, codice, link), selezionabile, e soprattutto
    alto quanto serve — niente frasi tagliate. Si restringe per i messaggi corti."""

    def __init__(self, markdown=True):
        super().__init__()
        self.md = markdown
        self.setOpenExternalLinks(True)
        self.setReadOnly(True)
        self.setFrameShape(QFrame.NoFrame)
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.setVerticalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.setSizePolicy(QSizePolicy.Fixed, QSizePolicy.Fixed)
        self.viewport().setAutoFillBackground(False)
        # Font impostato VIA CODICE, mai font-size nel QSS di un QTextBrowser: il font del foglio di
        # stile arriva al documento DOPO la prima misura di fit() → il testo andava a capo fuori
        # dall'area visibile e le bolle restavano VUOTE (domanda utente e testo in streaming invisibili).
        self.setStyleSheet(f"QTextBrowser{{background:transparent;border:none;color:{theme.text};padding:0;}}")
        # padding QSS reale (lo usa fit() per misurare giusto): 0 di default
        self.hpad = 0
        self.vpad = 0
        self.vpad_top = 0
        self.set_font_pt(10.5)
        self.document().setDocumentMargin(0)
        self.document().setDefaultStyleSheet(
            f"a{{color:{theme.accent};}} code{{background:{theme.surface3};}} "
            f"pre{{background:{theme.surface2};}}")
        self._maxw = 600
        self._text = None
        self._pending = None
        # così puoi SELEZIONARE il testo mentre l'AI genera: se hai una selezione attiva, non ridisegno
        self.selectionChanged.connect(self._on_sel)

    def _on_sel(self):
        if self._pending is not None and not (self.hasFocus() and self.textCursor().hasSelection()):
            t, self._pending = self._pending, None
            self.set_content(t)

    def set_content(self, text: str):
        if text == self._text:
            return
        # rimanda il refresh SOLO se stai davvero selezionando qui (focus + selezione): evita blocchi di render
        if self.hasFocus() and self.textCursor().hasSelection():
            self._pending = text
            return
        self._pending = None
        self._text = text
        if self.md:
            self.setMarkdown(text)
        else:
            self.setPlainText(text)
        self.fit(self._maxw)

    def set_font_pt(self, pt: float):
        """Cambia la dimensione del font in modo COERENTE tra widget e documento (vedi nota in __init__).
        Chiamare SEMPRE questo invece di aggiungere font-size al foglio di stile."""
        f = QFont(self.font())
        f.setPointSizeF(max(7.0, float(theme.fs(pt))))
        self.setFont(f)
        self.document().setDefaultFont(f)
        self.fit(getattr(self, "_maxw", 600))

    def fit(self, maxw: int):
        self._maxw = max(120, int(maxw))
        doc = self.document()
        doc.setDefaultFont(self.font())        # misura col font che verrà davvero disegnato
        pw = 2 * self.hpad                     # padding orizzontale/verticale REALI (da QSS)
        ph = self.vpad + self.vpad_top
        eff = max(80, self._maxw - pw)
        doc.setTextWidth(eff)
        w = min(self._maxw, int(doc.idealWidth()) + 4 + pw)
        doc.setTextWidth(eff)
        # altezza minima = una riga + padding: mai una bolla che taglia il testo
        h = max(int(doc.size().height()) + 2 + ph, self.fontMetrics().height() + 2 + ph)
        if (self.width(), self.height()) != (w, h):
            self.setFixedSize(w, h)

    def wheelEvent(self, e):
        e.ignore()                      # la rotella fa scorrere la chat, non il messaggio


class StepsPanel(QFrame):
    """Elenco live delle azioni dell'agente (crea cartelle/file…), con spunta ✓/✗."""

    def __init__(self):
        super().__init__()
        self.setObjectName("steps")
        self.setStyleSheet(f"#steps{{background:{theme.surface2};border:1px solid {theme.border};"
                           f"border-radius:12px;}}")
        self._v = QVBoxLayout(self)
        self._v.setContentsMargins(12, 8, 12, 10)
        self._v.setSpacing(3)
        h = QLabel("🛠  Azioni")
        h.setStyleSheet(f"color:{theme.text2};font-weight:600;")
        self._v.addWidget(h)

    def add(self, text: str, status: str, path: str = ""):
        col = "#6BCB77" if status == "ok" else "#E2605F"
        ic = "✓" if status == "ok" else "✗"
        row = QHBoxLayout()
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(8)
        lab = QLabel(f"{text}   {ic}")
        lab.setStyleSheet(f"color:{col};font-size:{theme.fs(9.5)}pt;")
        row.addWidget(lab)
        from pathlib import Path as _P
        if status == "ok" and path and _P(path).suffix.lower() in {".html", ".htm", ".svg", ".md", ".markdown"}:
            btn = QPushButton("▶  Apri")
            btn.setObjectName("prevbtn")
            btn.setCursor(Qt.PointingHandCursor)
            btn.setStyleSheet(
                f"QPushButton#prevbtn{{background:{theme.accent};color:{theme.on_accent};border:none;"
                f"border-radius:10px;padding:2px 12px;font-weight:600;font-size:{theme.fs(9)}pt;}}"
                f"QPushButton#prevbtn:hover{{background:{theme.accent_soft};color:{theme.text};}}"
                f"QPushButton#prevbtn:pressed{{padding-top:3px;padding-bottom:1px;}}")
            btn.setToolTip("Apri e fai girare questo file nel browser integrato di NOVA, senza scaricarlo.")
            btn.clicked.connect(lambda _=False, pth=path: self._open(pth))
            row.addWidget(btn)
            ext = QPushButton("🦊")
            ext.setObjectName("extbtn")
            ext.setCursor(Qt.PointingHandCursor)
            ext.setStyleSheet(
                f"QPushButton#extbtn{{background:transparent;color:{theme.text2};border:1px solid {theme.border};"
                f"border-radius:10px;padding:2px 8px;font-size:{theme.fs(9)}pt;}}"
                f"QPushButton#extbtn:hover{{border-color:{theme.accent};color:{theme.text};}}")
            ext.setToolTip("Apri nel tuo browser esterno (Firefox) invece che qui dentro.")
            ext.clicked.connect(lambda _=False, pth=path: self._open_ext(pth))
            row.addWidget(ext)
        # link cliccabile alla cartella: per QUALSIASI azione con un percorso → un clic e ci arrivi
        if status == "ok" and path:
            folder = QPushButton("📂  Cartella")
            folder.setObjectName("foldbtn")
            folder.setCursor(Qt.PointingHandCursor)
            folder.setStyleSheet(
                f"QPushButton#foldbtn{{background:transparent;color:{theme.text2};border:1px solid {theme.border};"
                f"border-radius:10px;padding:2px 10px;font-size:{theme.fs(9)}pt;}}"
                f"QPushButton#foldbtn:hover{{border-color:{theme.accent};color:{theme.text};}}")
            folder.setToolTip("Apri la cartella nell'Esplora file")
            folder.clicked.connect(lambda _=False, pth=path: self._open_folder(pth))
            row.addWidget(folder)
        row.addStretch(1)
        w = QWidget()
        w.setLayout(row)
        self._v.addWidget(w)

    def _open(self, path: str):
        from . import runner
        runner.preview_file(path, self.window())

    def _open_folder(self, path: str):
        from pathlib import Path as _P
        from . import agent
        p = _P(path)
        agent._open_in_explorer(p if p.is_dir() else p.parent)

    def _open_ext(self, path: str):
        from . import runner
        runner.open_external(path, is_file=True, parent=self.window())


def _split_code(text: str):
    """Spezza il testo markdown in segmenti ('text', contenuto, '') e ('code', codice, linguaggio).
    Gestisce anche i blocchi APERTI ma NON chiusi (il modello a volte scrive ``` e dimentica la chiusura):
    in quel caso il codice va fino alla fine → esce comunque nel riquadro, non come testo normale."""
    import re
    segs, pos = [], 0
    for m in re.finditer(r"```([^\n`]*)\n?(.*?)```", text, re.DOTALL):
        if m.start() > pos:
            segs.append(("text", text[pos:m.start()], ""))
        segs.append(("code", m.group(2).rstrip("\n"), (m.group(1) or "").strip()))
        pos = m.end()
    rest = text[pos:]
    # blocco di codice aperto e mai chiuso nel testo rimanente → trattalo come codice fino alla fine
    m2 = re.search(r"```([^\n`]*)\n?(.*)$", rest, re.DOTALL)
    if m2 and (m2.group(2).strip() or (m2.group(1) or "").strip()):
        before = rest[:m2.start()]
        if before.strip():
            segs.append(("text", before, ""))
        segs.append(("code", m2.group(2).rstrip("\n"), (m2.group(1) or "").strip()))
    elif rest:
        segs.append(("text", rest, ""))
    return segs


class CodeHighlighter(QSyntaxHighlighter):
    """Colora il codice (keyword, stringhe, numeri, commenti, funzioni) senza dipendenze esterne.
    Set di keyword multi-linguaggio: copre bene Python, JS/TS, C/C++, Java, Go, Rust, ecc."""
    KEYWORDS = {
        "def", "class", "return", "if", "elif", "else", "for", "while", "in", "not", "and", "or", "is",
        "import", "from", "as", "with", "try", "except", "finally", "raise", "pass", "break", "continue",
        "lambda", "yield", "global", "nonlocal", "del", "assert", "async", "await", "True", "False", "None",
        "self", "function", "const", "let", "var", "new", "this", "typeof", "instanceof", "null", "undefined",
        "true", "false", "void", "int", "float", "double", "char", "bool", "string", "public", "private",
        "protected", "static", "final", "const", "struct", "enum", "interface", "extends", "implements",
        "package", "func", "fn", "let", "mut", "impl", "trait", "use", "pub", "match", "switch", "case",
        "default", "throw", "catch", "export", "require", "module", "type", "namespace", "using", "echo",
    }

    def __init__(self, doc, lang: str = ""):
        super().__init__(doc)
        import re
        d = theme.dark

        def fmt(color, bold=False, italic=False):
            f = QTextCharFormat()
            f.setForeground(QColor(color))
            if bold:
                f.setFontWeight(QFont.Bold)
            if italic:
                f.setFontItalic(True)
            return f

        # palette "Vice City sunset": keyword rosa neon, funzioni ciano Miami, stringhe oro-tramonto
        self.f_kw = fmt("#FF6AD5" if d else "#C026A3", bold=True)
        self.f_str = fmt("#FFC25C" if d else "#B45309")
        self.f_num = fmt("#FF8C6B" if d else "#C2410C")
        self.f_com = fmt("#8B7AA8" if d else "#9AA0A6", italic=True)
        self.f_fun = fmt("#5EE6D0" if d else "#0E7490")
        self.f_dec = fmt("#FFD166" if d else "#B8860B")
        kw = "|".join(sorted(self.KEYWORDS, key=len, reverse=True))
        self._rx_kw = re.compile(r"\b(" + kw + r")\b")
        self._rx_num = re.compile(r"\b\d[\d_.]*\b")
        self._rx_fun = re.compile(r"\b([A-Za-z_]\w*)\s*(?=\()")
        self._rx_dec = re.compile(r"(@\w+)")
        self._rx_str = re.compile(r"(\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)")
        self._rx_com = re.compile(r"(#.*|//.*)")

    def highlightBlock(self, text):
        for m in self._rx_num.finditer(text):
            self.setFormat(m.start(), len(m.group()), self.f_num)
        for m in self._rx_kw.finditer(text):
            self.setFormat(m.start(1), len(m.group(1)), self.f_kw)
        for m in self._rx_fun.finditer(text):
            self.setFormat(m.start(1), len(m.group(1)), self.f_fun)
        for m in self._rx_dec.finditer(text):
            self.setFormat(m.start(1), len(m.group(1)), self.f_dec)
        for m in self._rx_com.finditer(text):           # i commenti coprono keyword/numeri
            self.setFormat(m.start(), len(m.group()), self.f_com)
        for m in self._rx_str.finditer(text):           # le stringhe vincono su tutto (anche // dentro)
            self.setFormat(m.start(), len(m.group()), self.f_str)


class CodeBlock(QFrame):
    """Blocco di codice in cornice: intestazione con linguaggio + pulsante «Copia codice», corpo monospace.
    Il pulsante copia SOLO il codice (niente testo intorno)."""
    copy_code = Signal(str)

    def __init__(self, code: str, lang: str = "", maxw: int = 640):
        super().__init__()
        self.code = code
        self.setObjectName("codeblk")
        self.setStyleSheet(f"#codeblk{{background:{theme.surface2};border:1px solid {theme.border};"
                           f"border-radius:12px;}}")
        self.setMaximumWidth(maxw)
        v = QVBoxLayout(self)
        v.setContentsMargins(0, 0, 0, 0)
        v.setSpacing(0)
        head = QWidget()
        head.setObjectName("codehdr")
        head.setStyleSheet(f"#codehdr{{background:{theme.surface3};border-top-left-radius:12px;"
                           f"border-top-right-radius:12px;}}")
        hh = QHBoxLayout(head)
        hh.setContentsMargins(12, 4, 6, 4)
        self.lang = (lang or "").lower()
        hh.addWidget(label(self.lang or "codice", "faint"))
        hh.addStretch(1)
        from . import runner
        if self.lang in runner.PREVIEWABLE or code.strip().startswith("<"):
            self._prev = QPushButton("▶  Anteprima")
            self._prev.setObjectName("prevbtn")
            self._prev.setCursor(Qt.PointingHandCursor)
            self._prev.setStyleSheet(
                f"QPushButton#prevbtn{{background:{theme.accent};color:{theme.on_accent};border:none;"
                f"border-radius:11px;padding:4px 14px;font-weight:600;}}"
                f"QPushButton#prevbtn:hover{{background:{theme.accent_soft};color:{theme.text};}}"
                f"QPushButton#prevbtn:pressed{{padding-top:5px;padding-bottom:3px;}}")
            self._prev.clicked.connect(self._do_preview)
            hh.addWidget(self._prev)
            self._ext = QPushButton("🦊")
            self._ext.setObjectName("extbtn")
            self._ext.setCursor(Qt.PointingHandCursor)
            self._ext.setStyleSheet(
                f"QPushButton#extbtn{{background:transparent;color:{theme.text2};border:1px solid {theme.border};"
                f"border-radius:11px;padding:3px 9px;}}"
                f"QPushButton#extbtn:hover{{border-color:{theme.accent};color:{theme.text};}}")
            self._ext.setToolTip("Apri nel tuo browser esterno (Firefox) invece che qui dentro.")
            self._ext.clicked.connect(self._do_ext)
            hh.addWidget(self._ext)
        self._save = IconButton("download", "Salva come file", 24, 13)
        self._save.clicked.connect(self._do_save)
        hh.addWidget(self._save)
        self._btn = IconButton("copy", "Copia il codice", 24, 13)
        self._btn.clicked.connect(self._do_copy)
        hh.addWidget(self._btn)
        v.addWidget(head)
        body = QPlainTextEdit()
        body.setReadOnly(True)
        body.setPlainText(code)
        body.setFrameShape(QFrame.NoFrame)
        fnt = QFont("Consolas")
        fnt.setStyleHint(QFont.Monospace)
        fnt.setPointSizeF(theme.fs(10))
        body.setFont(fnt)
        body.setStyleSheet(f"QPlainTextEdit{{background:transparent;color:{theme.text};"
                           f"padding:10px 12px;border:none;}}")
        body.setVerticalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        body.setHorizontalScrollBarPolicy(Qt.ScrollBarAsNeeded)
        body.setLineWrapMode(QPlainTextEdit.NoWrap)
        body.document().setDocumentMargin(0)
        # altezza dal numero di righe (affidabile anche prima del layout, con NoWrap)
        # margine generoso: padding 20px + una riga di sicurezza, così l'ultima riga NON viene tagliata/flotta
        lines = code.count("\n") + 1
        line_h = body.fontMetrics().lineSpacing()
        # righe + 1 riga di sicurezza + padding (20) + spazio per l'eventuale barra orizzontale (18):
        # così l'ULTIMA riga non viene mai tagliata né "galleggia" fuori dalla cornice.
        doc_h = line_h * lines + line_h + 20 + 18
        body.setFixedHeight(max(doc_h, 44))              # niente tetto: il codice si vede TUTTO, scorre la chat
        self._hl = CodeHighlighter(body.document(), lang)     # colori (syntax highlighting)
        self.body = body
        v.addWidget(body)

    def _do_copy(self):
        QApplication.clipboard().setText(self.code)
        self.copy_code.emit(self.code)
        self._btn.setToolTip("Copiato!")

    def _do_preview(self):
        from . import runner
        runner.preview(self.code, self.lang, self.window())

    def _do_ext(self):
        from . import runner
        runner.open_external(self.code, self.lang, self.window())

    _EXT = {"python": ".py", "py": ".py", "javascript": ".js", "js": ".js", "html": ".html", "htm": ".html",
            "css": ".css", "json": ".json", "xml": ".xml", "svg": ".svg", "markdown": ".md", "md": ".md",
            "bash": ".sh", "sh": ".sh", "sql": ".sql", "java": ".java", "c": ".c", "cpp": ".cpp", "cs": ".cs",
            "go": ".go", "rust": ".rs", "rs": ".rs", "yaml": ".yaml", "yml": ".yml", "typescript": ".ts", "ts": ".ts"}

    def _do_save(self):
        from PySide6.QtWidgets import QFileDialog
        from . import agent
        ext = self._EXT.get(self.lang, ".txt")
        start = str(agent.work_dir() / ("codice" + ext))
        path, _ = QFileDialog.getSaveFileName(self.window(), "Salva il codice", start, f"*{ext};;Tutti (*)")
        if path:
            try:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(self.code)
                self._save.setToolTip("Salvato!")
            except Exception as e:
                self._save.setToolTip(f"Errore: {e}")


class ReasoningBox(QFrame):
    """Box collassabile col ragionamento del modello (i «pensieri» prima della risposta) + timer dei secondi.
    Si apre mentre ragiona e si richiude da solo quando parte la risposta. Nessun nome di modello qui."""

    def __init__(self):
        super().__init__()
        self.setObjectName("reason")
        self.setStyleSheet(f"#reason{{background:{theme.surface2};border:1px solid {theme.border};"
                           f"border-radius:12px;}}")
        self._t0 = time.time()
        self._secs = 0
        self._open = True
        self._active = True
        self._text = ""
        v = QVBoxLayout(self)
        v.setContentsMargins(0, 0, 0, 0)
        v.setSpacing(0)
        self.head = QPushButton()
        self.head.setObjectName("reasonhdr")
        self.head.setCursor(Qt.PointingHandCursor)
        self.head.setStyleSheet("QPushButton#reasonhdr{text-align:left;border:none;background:transparent;"
                                f"padding:8px 12px;color:{theme.text2};font-weight:600;}}"
                                f"QPushButton#reasonhdr:hover{{color:{theme.text};}}")
        self.head.clicked.connect(self.toggle)
        v.addWidget(self.head)
        self.body = MdView(markdown=False)
        self.body.setStyleSheet(f"QTextBrowser{{background:transparent;border:none;color:{theme.text3};"
                                f"padding:0 12px 10px 12px;}}")
        self.body.hpad, self.body.vpad, self.body.vpad_top = 12, 10, 0
        self.body.set_font_pt(9.5)             # font via codice + fit consapevole del padding
        v.addWidget(self.body)
        self._timer = QTimer(self, interval=250)
        self._timer.timeout.connect(self._tick)
        self._timer.start()
        self._update_head()

    def _tick(self):
        self._secs = int(time.time() - self._t0)
        if self.isVisible():
            self._update_head()       # testo aggiornato solo se a schermo (niente lavoro da nascosto)

    def _update_head(self):
        state = "Sta ragionando" if self._active else "Ragionamento"
        arrow = "▾" if self._open else "▸"
        self.head.setText(f"🧠  {state} · {self._secs}s   {arrow}")

    def append(self, piece: str):
        self._text += piece
        if self._open:
            self.body.set_content(self._text)
            self.body.setVisible(True)

    def stop(self):
        self._active = False
        self._timer.stop()
        self.set_open(False)            # a fine ragionamento si richiude da solo
        self._update_head()

    def toggle(self):
        self.set_open(not self._open)

    def set_open(self, o: bool):
        self._open = o
        if o and self._text:
            self.body.set_content(self._text)
        self.body.setVisible(o and bool(self._text))
        self._update_head()


class Bubble(QFrame):
    """Un messaggio. L'AI a sinistra (testo in markdown), tu a destra (con le foto)."""
    copy = Signal(str)
    regenerate = Signal()
    edit = Signal()
    cont = Signal()
    favorite = Signal(str)

    def __init__(self, role: str, text: str = "", images=(), last=False, files=()):
        super().__init__()
        self.role = role
        self.text = text
        mine = role == "user"
        self.mine = mine
        outer = QHBoxLayout(self)
        outer.setContentsMargins(0, 2, 0, 2)
        outer.setSpacing(10)
        col = QVBoxLayout()
        col.setSpacing(6)
        self._av = None
        self._centered = False
        if not mine:
            av = QLabel()
            av.setFixedSize(30, 30)
            av.setPixmap(icons.pixmap("ai", theme.accent, 22))
            av.setAlignment(Qt.AlignCenter)
            av.setStyleSheet(f"background:{theme.accent_soft};border-radius:15px;")
            outer.addWidget(av, 0, Qt.AlignTop)
            self._av = av
        else:
            outer.addStretch(1)
        if images or files:
            row = QHBoxLayout()
            row.setSpacing(6)
            if mine:
                row.addStretch(1)
            for path in images:
                pm = QPixmap(path)
                if pm.isNull():
                    continue
                pm = pm.scaled(220, 220, Qt.KeepAspectRatio, Qt.SmoothTransformation)
                il = ClickableThumb(path)
                il.setPixmap(_rounded(pm, 12))
                il.clicked.connect(lambda p=path: show_image(p, self))
                row.addWidget(il)
            for name in files:
                chip = label(f"📄 {name}", "muted")
                chip.setStyleSheet(f"background:{theme.surface2};border:1px solid {theme.border};"
                                   f"border-radius:10px;padding:6px 10px;")
                row.addWidget(chip)
            if not mine:
                row.addStretch(1)
            col.addLayout(row)
        self.box = QFrame()
        self.box.setObjectName("bub")
        bg = theme.accent_soft if mine else theme.surface
        bd = "transparent" if mine else theme.border
        self.box.setStyleSheet(f"#bub{{background:{bg};border:1px solid {bd};border-radius:16px;}}")
        bl = QVBoxLayout(self.box)
        bl.setContentsMargins(14, 10, 14, 10)
        bl.setSizeConstraint(QVBoxLayout.SetFixedSize)
        self._bl = bl                      # per inserire i blocchi di codice al momento giusto
        self._segw: list = []              # widget dei segmenti (prosa + blocchi codice) della risposta finale
        self.reason = None                 # box ragionamento (creato al volo se il modello ragiona)
        self.steps = None                  # pannello azioni dell'agente (creato al volo)
        self.typing = None
        self.view = MdView(markdown=not mine)
        bl.addWidget(self.view)
        self.extra = label("", "faint")            # "Cerco sul web…", fonti, velocità
        self.extra.setWordWrap(True)
        self.extra.setTextFormat(Qt.RichText)
        self.extra.setOpenExternalLinks(True)
        self.extra.hide()
        if text and not mine and "```" in text:
            # messaggio dell'AI con codice (anche ricaricato dalla cronologia): stesso percorso della
            # risposta dal vivo → testo e blocchi di codice IN ORDINE, ognuno nella sua cornice. Mai
            # markdown grezzo che "galleggia" fuori dalla bolla.
            self._render_segments(text, animate=False)
        elif text or mine:
            self.view.set_content(text)
        else:
            self.typing = Typing()
            bl.addWidget(self.typing)
            self.view.hide()
        if mine and not text:
            self.box.hide()
        brow = QHBoxLayout()
        brow.setContentsMargins(0, 0, 0, 0)
        if mine:
            brow.addStretch(1)
        brow.addWidget(self.box)
        if not mine:
            brow.addStretch(1)
        col.addLayout(brow)
        self._brow = brow
        tools = QWidget()
        th = QHBoxLayout(tools)
        th.setContentsMargins(0, 0, 0, 0)
        th.setSpacing(2)
        if mine:
            th.addStretch()
            self.b_edit = IconButton("edit", "Modifica la domanda", 26, 14)
            self.b_edit.clicked.connect(self.edit.emit)
            self.b_edit.setVisible(last)
            th.addWidget(self.b_edit)
        else:
            b = IconButton("copy", "Copia la risposta", 26, 14)
            b.clicked.connect(lambda: self.copy.emit(self.text))
            th.addWidget(b)
            self.b_regen = IconButton("retry", "Rispondi di nuovo", 26, 14)
            self.b_regen.clicked.connect(self.regenerate.emit)
            self.b_regen.setVisible(last)
            th.addWidget(self.b_regen)
            self.b_cont = IconButton("play", "Continua (riprendi se la risposta si è interrotta)", 26, 14)
            self.b_cont.clicked.connect(self.cont.emit)
            self.b_cont.setVisible(last)
            th.addWidget(self.b_cont)
            self.b_fav = IconButton("bookmark", "Salva nei preferiti", 26, 14)
            self.b_fav.clicked.connect(lambda: self.favorite.emit(self.text))
            th.addWidget(self.b_fav)
            th.addSpacing(6)
            th.addWidget(self.extra, 1)
        col.addWidget(tools)
        outer.addLayout(col, 1)
        if not mine:
            outer.addSpacing(40)
        if self.typing is not None:        # mentre "sta pensando": puntini centrati, non a sinistra
            self._center_typing()

    def _center_typing(self):
        """Centra i puntini «sta pensando»: nasconde l'avatar e mette i puntini al centro della chat."""
        if self._centered or self.mine:
            return
        self._brow.insertStretch(0, 1)     # stretch anche a sinistra → la bollina si centra
        if self._av is not None:
            self._av.hide()
        self._centered = True

    def _uncenter(self):
        """Tornata la risposta (testo/ragionamento/azioni): rimetti avatar e allineamento a sinistra."""
        if not self._centered:
            return
        item = self._brow.takeAt(0)        # toglie lo stretch sinistro aggiunto per il centraggio
        if item is not None:
            del item
        if self._av is not None:
            self._av.show()
        self._centered = False

    def resizeEvent(self, e):
        super().resizeEvent(e)
        # Coalescenza: durante il resize della finestra il refit gira UNA volta per ciclo di eventi,
        # non a ogni pixel → ridimensionamento fluido anche con centinaia di messaggi in chat.
        if not getattr(self, "_refit_scheduled", False):
            self._refit_scheduled = True
            QTimer.singleShot(0, self, self._do_refit)

    def _do_refit(self):
        self._refit_scheduled = False
        try:
            self._refit()
        except RuntimeError:
            pass

    def _refit(self):
        avail = self.width() - (40 if not self.mine else 0) - 40 - 30
        maxw = min(720, max(160, avail))
        if self._segw:
            # risposta a segmenti: ridimensiona prosa e blocchi di codice alla larghezza giusta
            for w in self._segw:
                if isinstance(w, MdView):
                    w.fit(maxw)
                else:
                    w.setMaximumWidth(maxw)
        if self.view.isVisible():
            self.view.fit(maxw)

    def set_text(self, text: str, final=False):
        self.text = text
        # rimuovi i puntini appena c'è testo MAIUSCOLO anche alla fine, anche se vuota (niente pillole orfane)
        if self.typing and (text.strip() or final):
            self.typing.hide()
            self.typing.deleteLater()
            self.typing = None
            self._uncenter()
            self.view.show()
        # risposta finale dell'AI con codice: la mostriamo a segmenti (prosa + blocchi codice con cornice e Copia).
        # Durante lo streaming resta il markdown semplice (veloce, niente sfarfallio).
        if final and not self.mine and "```" in text:
            try:
                self._render_segments(text)
            except Exception:
                import traceback
                traceback.print_exc()
                self._clear_segments()
                self.view.show()
                self.view.set_content(text)
        else:
            self._clear_segments()
            self.view.show()
            # cursore "sta scrivendo" che LAMPEGGIA: alterna ▍/▏ a ogni render (throttled ~6-12 Hz)
            cur = ""
            if not final:
                self._cur_i = getattr(self, "_cur_i", 0) + 1
                cur = " ▍" if self._cur_i & 1 else " ▏"
            self.view.set_content(text + cur)

    def _clear_segments(self):
        for w in self._segw:
            w.deleteLater()
        self._segw = []

    def _render_segments(self, text: str, animate: bool = True):
        """Spezza il testo in prosa e blocchi ``` e crea un widget per ciascuno."""
        self._clear_segments()
        self.view.hide()
        idx = self._bl.indexOf(self.view)        # inseriamo i segmenti dopo la view nascosta
        insert = idx + 1
        maxw = min(720, max(220, self.width() - (40 if not self.mine else 0) - 40 - 30))
        for kind, content, lang in _split_code(text):
            if kind == "text":
                if not content.strip():
                    continue
                mv = MdView(markdown=True)
                mv.set_content(content.strip())
                mv.fit(maxw)
                w = mv
            else:
                w = CodeBlock(content, lang, maxw)
                w.copy_code.connect(lambda c: self.copy.emit(c))
            self._bl.insertWidget(insert, w)
            self._segw.append(w)
            insert += 1
            if animate and theme.rich_motion:
                from .widgets import animate_in
                animate_in(w)

    def add_thought(self, piece: str):
        """Arriva un pezzo di ragionamento: crea (se serve) il box e lo riempie, sopra la risposta."""
        if self.typing:
            self.typing.hide()
            self.typing.deleteLater()
            self.typing = None
            self._uncenter()
            self.view.show()
        if self.reason is None:
            self.reason = ReasoningBox()
            self._bl.insertWidget(0, self.reason)       # in cima: il ragionamento sta sopra la risposta
            if theme.rich_motion:
                from .widgets import animate_in
                animate_in(self.reason)
        self.reason.append(piece)

    def stop_thinking(self):
        if self.reason is not None:
            self.reason.stop()

    def add_step(self, label_txt: str, status: str, path: str = ""):
        """Un'azione dell'agente (crea file/cartella) va mostrata come passo spuntato."""
        if self.typing:
            self.typing.hide()
            self.typing.deleteLater()
            self.typing = None
            self._uncenter()
            self.view.show()
        if self.steps is None:
            self.steps = StepsPanel()
            pos = 1 if self.reason is not None else 0     # sotto il ragionamento, sopra la risposta
            self._bl.insertWidget(pos, self.steps)
            if theme.rich_motion:
                from .widgets import animate_in
                animate_in(self.steps)
        self.steps.add(label_txt, status, path)

    def set_extra(self, html: str):
        self.extra.setText(html)
        self.extra.setVisible(bool(html))

    def set_error(self, msg):
        if self.typing:
            self.typing.hide()
            self.typing.deleteLater()
            self.typing = None
            self._uncenter()
        self.view.show()
        self.view.md = False
        self.view.set_content(("⚠ " + msg) if not self.text else self.text + "\n\n⚠ " + msg)


class Composer(QPlainTextEdit):
    """Casella di testo: Invio invia, Maiusc+Invio va a capo, Ctrl+V incolla anche le immagini."""
    send = Signal()
    image = Signal(QImage)
    file = Signal(str)
    paste_text = Signal(str)       # testo lungo incollato → diventa un allegato sopra la casella

    def __init__(self):
        super().__init__()
        self.setPlaceholderText("Scrivi un messaggio…")
        self.setTabChangesFocus(True)
        self.setStyleSheet("QPlainTextEdit{border:none;background:transparent;padding:6px 4px;}")
        self.textChanged.connect(self._fit)
        self._fit()

    def _fit(self):
        # QPlainTextEdit.layout → document().size().height() è il NUMERO DI RIGHE (non pixel):
        # 1 riga = casella bassa, fino a 8 righe poi scorre. (Verificato offscreen: 1.0/3.0 per 1/3 righe.)
        n = int(self.document().size().height())
        lines = max(1, min(8, n))
        self.setVerticalScrollBarPolicy(Qt.ScrollBarAsNeeded if n > 8 else Qt.ScrollBarAlwaysOff)
        self.setFixedHeight(int(self.fontMetrics().lineSpacing() * lines + 24))

    def keyPressEvent(self, e: QKeyEvent):
        if e.key() in (Qt.Key_Return, Qt.Key_Enter) and not (e.modifiers() & Qt.ShiftModifier):
            self.send.emit()
            return
        super().keyPressEvent(e)

    def canInsertFromMimeData(self, md):
        return md.hasImage() or md.hasUrls() or super().canInsertFromMimeData(md)

    def insertFromMimeData(self, md):
        if md.hasImage():
            img = QImage(md.imageData())
            if not img.isNull():
                self.image.emit(img)
                return
        if md.hasUrls():
            done = False
            for u in md.urls():
                f = u.toLocalFile()
                if f and Path(f).suffix.lower() in IMG_EXT:
                    self.image.emit(QImage(f))
                    done = True
                elif f and Path(f).suffix.lower() in TEXT_EXT:
                    self.file.emit(f)
                    done = True
            if done:
                return
        # testo lungo incollato (oltre ~200 parole, o tanto codice) → diventa una card "PASTED" sopra la casella
        if md.hasText():
            t = md.text()
            if len(t.split()) >= 200 or t.count("\n") >= 20:
                self.paste_text.emit(t)
                return
        super().insertFromMimeData(md)


# ---------------------------------------------------------------- pagina
TEXT_EXT = {".txt", ".md", ".srt", ".ass", ".vtt", ".csv", ".json", ".py", ".js", ".html", ".css", ".log", ".ini",
            ".xml", ".yaml", ".yml", ".bat", ".ps1", ".java", ".c", ".cpp", ".h", ".cs", ".ts"}
DOC_EXT = {".pdf", ".docx"}                 # 9.8: letti con l'estrattore della Base di Conoscenza
MAX_FILE_CHARS = 200_000           # 9.8.5: file/documenti molto più grandi
MAX_ATTACH = 12                     # 9.8.5: più allegati per messaggio
MAX_FOLDER_FILES = 200              # 9.8.5: cartelle grandi


def _read_text_file(path: str) -> str:
    ext = Path(path).suffix.lower()
    if ext in DOC_EXT:                      # PDF / Word → testo, riusando knowledge.extract
        from . import knowledge
        txt = knowledge.extract(Path(path))
        return (txt or "")[:MAX_FILE_CHARS]
    raw = Path(path).read_bytes()[:400_000]
    for enc in ("utf-8-sig", "utf-16", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)[:MAX_FILE_CHARS]
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")[:MAX_FILE_CHARS]


class _Bridge(QObject):
    """Risultati della ricerca sul web dal thread all'interfaccia."""
    web = Signal(int, list)


class AIPage(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        from . import cloudai
        self.local = llm.server()
        self.chats = _load()
        self.cur: dict | None = None
        self.pending_imgs: list[str] = []
        self.pending_files: list[dict] = []
        self.rid = None
        self.answer = ""
        self.shown = 0
        self._ended = None              # None = sta ancora scrivendo; altrimenti errore ("" = ok)
        self.bubble: Bubble | None = None
        self._queued = False
        self._searching = 0
        self._t_send = 0.0
        self._t_first = 0.0
        self._eta = None
        self._stats = {}
        self.bridge = _Bridge()
        self.bridge.web.connect(self._web_done)
        self.setAcceptDrops(True)

        root = QHBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        # --- elenco chat
        side = QFrame()
        side.setObjectName("aiside")
        side.setFixedWidth(232)
        side.setStyleSheet(f"#aiside{{background:{theme.sidebar};border-right:1px solid {theme.border};}}")
        sv = QVBoxLayout(side)
        sv.setContentsMargins(12, 18, 12, 12)
        sv.setSpacing(10)
        toprow = QHBoxLayout()
        toprow.setContentsMargins(0, 0, 0, 0)
        toprow.setSpacing(8)
        nb = button("Nuova chat", "primary", "plus", self.new_chat)
        toprow.addWidget(nb, 1)
        b_mem = IconButton("memory", "Memoria dell'AI: cosa ricorda su di te", 36, 18)
        b_mem.clicked.connect(self.manage_memory)
        toprow.addWidget(b_mem)
        b_fav = IconButton("bookmark", "Risposte preferite", 36, 18)
        b_fav.clicked.connect(self.show_favorites)
        toprow.addWidget(b_fav)
        sv.addLayout(toprow)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Cerca nelle chat…")
        self.search.setClearButtonEnabled(True)
        self.search.textChanged.connect(self._filter_list)
        self.search.setStyleSheet(
            f"QLineEdit{{background:{theme.surface2};border:1px solid {theme.border};border-radius:9px;"
            f"padding:6px 10px;color:{theme.text};}}QLineEdit:focus{{border-color:{theme.accent};}}")
        sv.addWidget(self.search)
        self.list = QListWidget()
        self.list.setContextMenuPolicy(Qt.CustomContextMenu)
        self.list.customContextMenuRequested.connect(self._list_menu)
        self.list.itemClicked.connect(lambda it: self.open_chat(it.data(Qt.UserRole)))
        self.list.setStyleSheet(f"QListWidget::item{{padding:9px 8px;border-radius:9px;color:{theme.text2};}}"
                                f"QListWidget::item:selected{{background:{theme.accent_soft};color:{theme.text};}}")
        sv.addWidget(self.list, 1)
        self.ctx_lbl = label("", "faint")
        self.ctx_lbl.setToolTip("Quanto è piena la memoria del modello (context window). Quando si riempie, "
                                "NOVA dimentica i messaggi più vecchi o allarga la memoria da sola.")
        sv.addWidget(self.ctx_lbl)
        self.model_lbl = label("", "faint", wrap=True)
        sv.addWidget(self.model_lbl)
        root.addWidget(side)

        # --- conversazione
        main = QVBoxLayout()
        main.setContentsMargins(0, 0, 0, 0)
        main.setSpacing(0)
        head = QHBoxLayout()
        head.setContentsMargins(28, 18, 22, 8)
        tv = QVBoxLayout()
        tv.setSpacing(0)
        self.title = label("AI", "pageTitle")
        self.status = label("", "pageSub")
        tv.addWidget(self.title)
        tv.addWidget(self.status)
        head.addLayout(tv, 1)
        # badge AI Segreta (locale/crittografata) con puntino pulsante — nascosto finché non la selezioni
        from PySide6.QtWidgets import QGraphicsOpacityEffect
        self.enc_badge = QLabel("🔒 Locale")
        self.enc_badge.setObjectName("encbadge")
        self.enc_badge.hide()
        self._enc_eff = QGraphicsOpacityEffect(self.enc_badge)
        self.enc_badge.setGraphicsEffect(self._enc_eff)
        self._enc_pulse = QVariantAnimation(self, duration=1600)
        self._enc_pulse.setKeyValueAt(0.0, 1.0)
        self._enc_pulse.setKeyValueAt(0.5, 0.4)
        self._enc_pulse.setKeyValueAt(1.0, 1.0)
        self._enc_pulse.setLoopCount(-1)
        self._enc_pulse.valueChanged.connect(lambda v: self._enc_eff.setOpacity(float(v)))
        head.addWidget(self.enc_badge, 0, Qt.AlignVCenter)
        head.addSpacing(8)
        from PySide6.QtWidgets import QComboBox
        self.engine = QComboBox()
        self.engine.setToolTip("Quale AI risponde: quella sul tuo PC, Ollama (il modello lo scegli tu in "
                               "Impostazioni › AI › Ollama) o Gemini nel cloud.")
        self.engine.setMinimumWidth(190)
        self.engine.activated.connect(self._engine_picked)
        head.addWidget(self.engine, 0, Qt.AlignVCenter)
        head.addSpacing(8)
        self.dot = QLabel()
        self.dot.setFixedSize(10, 10)
        head.addWidget(self.dot, 0, Qt.AlignVCenter)
        self.b_power = button("Accendi", None, "ai", self._power)
        head.addWidget(self.b_power, 0, Qt.AlignVCenter)
        main.addLayout(head)

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QFrame.NoFrame)
        self.scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.host = QWidget()
        self.msgs = QVBoxLayout(self.host)
        self.msgs.setContentsMargins(28, 8, 28, 16)
        self.msgs.setSpacing(14)
        self.msgs.addStretch(1)
        self.scroll.setWidget(self.host)
        self.scroll.verticalScrollBar().rangeChanged.connect(self._autoscroll)
        self.scroll.verticalScrollBar().valueChanged.connect(self._user_scroll)
        # Rotella fluida: la chat scorre con un'animazione morbida invece di saltare a scatti.
        # I figli con scrollbar propria (blocchi di codice) consumano la rotella prima: restano naturali.
        if theme.motion:
            from .widgets import SmoothWheel
            self._wheel = SmoothWheel(self.scroll)
            self.scroll.viewport().installEventFilter(self._wheel)
        main.addWidget(self.scroll, 1)

        # allegati in attesa
        self.att = QHBoxLayout()
        self.att.setContentsMargins(28, 0, 28, 0)
        self.att.setSpacing(8)
        self.att.addStretch(1)
        main.addLayout(self.att)

        # casella
        box = QFrame()
        box.setObjectName("composer")
        box.setStyleSheet(f"#composer{{background:{theme.surface};border:1px solid {theme.border};"
                          f"border-radius:18px;}}")
        self._composer_box = box
        bh = QHBoxLayout(box)
        bh.setContentsMargins(10, 6, 8, 6)
        bh.setSpacing(4)
        self.b_img = IconButton("image", "Allega foto o file di testo (anche trascinandoli qui, o Ctrl+V)", 36, 20)
        self.b_img.clicked.connect(self.pick_files)
        bh.addWidget(self.b_img, 0, Qt.AlignBottom)
        self.b_folder = IconButton("folder", "Dai in pasto all'AI un'intera cartella di file di testo", 36, 20)
        self.b_folder.clicked.connect(self.pick_folder)
        bh.addWidget(self.b_folder, 0, Qt.AlignBottom)
        self.b_mic = IconButton("mic", "Dettatura vocale: parla e l'AI scrive (clic per iniziare/fermare)", 36, 20)
        self.b_mic.clicked.connect(self._toggle_dictation)
        bh.addWidget(self.b_mic, 0, Qt.AlignBottom)
        self._dict = None
        self.b_web = QPushButton("  Web")
        self.b_web.setIcon(icons.icon("globe", theme.text2, 16))
        self.b_web.setObjectName("chip")
        self.b_web.setCheckable(True)
        self.b_web.setChecked(bool(settings.get("ai", "web")))
        self.b_web.setCursor(Qt.PointingHandCursor)
        self.b_web.setToolTip("Cerca sul web prima di rispondere: notizie, risultati, prezzi, fatti recenti. "
                              "La risposta cita le fonti.")
        self.b_web.toggled.connect(self._web_toggled)
        bh.addWidget(self.b_web, 0, Qt.AlignBottom)
        self.b_kb = QPushButton("  Sapere")
        self.b_kb.setIcon(icons.icon("book", theme.text2, 16))
        self.b_kb.setObjectName("chip")
        self.b_kb.setCheckable(True)
        self.b_kb.setChecked(bool(settings.get("ai", "kb")))
        self.b_kb.setCursor(Qt.PointingHandCursor)
        self.b_kb.setToolTip("Cerca nei tuoi documenti (base di conoscenza) prima di rispondere. "
                             "Aggiungi i file da Impostazioni › AI.")
        self.b_kb.toggled.connect(self._kb_toggled)
        bh.addWidget(self.b_kb, 0, Qt.AlignBottom)
        self.b_tune = IconButton("settings", "Regola al volo creatività e personalità", 36, 18)
        self.b_tune.clicked.connect(self._open_tuner)
        bh.addWidget(self.b_tune, 0, Qt.AlignBottom)
        self.b_prompts = IconButton("star", "Prompt salvati: richiama o salva un prompt", 36, 18)
        self.b_prompts.clicked.connect(self._open_prompts)
        bh.addWidget(self.b_prompts, 0, Qt.AlignBottom)
        self.input = Composer()
        self.input.send.connect(self.send)
        self.input.image.connect(self.add_image)
        self.input.file.connect(self.add_file)
        self.input.paste_text.connect(self.add_pasted)
        bh.addWidget(self.input, 1)
        self.b_send = IconButton("send", "Invia (Invio)", 38, 20, filled=True)
        self.b_send.clicked.connect(self._send_or_stop)
        bh.addWidget(self.b_send, 0, Qt.AlignBottom)
        # selettore modalità di lavoro (⚡ Neon / 🖤 Obsidian) — pill animata e centrata sopra la casella
        self.mode_seg = Segmented([("", "Normale"), ("neon", "⚡ Neon"), ("obsidian", "🖤 Obsidian")],
                                  settings.get("ai", "mode") or "")
        self.mode_seg.setToolTip("Come deve lavorare l'AI:\n• Normale — come sempre\n"
                                 "• ⚡ Neon — risposte veloci, dritte al punto\n"
                                 "• 🖤 Obsidian — lavoro profondo: codice completo e UI curata e animata")
        self.mode_seg.changed.connect(self._mode_changed)
        mrow = QHBoxLayout()
        mrow.setContentsMargins(24, 2, 24, 0)
        mrow.addStretch(1)
        mrow.addWidget(self.mode_seg)
        mrow.addStretch(1)
        main.addLayout(mrow)
        wrap = QHBoxLayout()
        wrap.setContentsMargins(24, 8, 24, 4)
        wrap.addWidget(box)
        main.addLayout(wrap)
        self.note = label("", "faint")
        self.note.setAlignment(Qt.AlignCenter)
        self.note.setContentsMargins(0, 0, 0, 12)
        main.addWidget(self.note)
        root.addLayout(main, 1)
        self._web_toggled(self.b_web.isChecked())

        s = self.local
        s.state.connect(self._state)
        # il motore locale è condiviso e sopravvive a questa pagina: se la pagina (e la QLabel) è stata distrutta,
        # non scrivere su un oggetto morto (era un crash 'QLabel already deleted').
        s.message.connect(lambda m: self.status.setText(m)
                          if cloudai.engine() == "local" and alive(self.status) else None)
        from . import ollama_ai
        oll, sec = ollama_ai.server(), ollama_ai.secret_server()
        for eng in [s, oll, sec] + [cloudai.client(p) for p in cloudai.PROVIDERS]:
            eng.token.connect(self._token)
            eng.finished.connect(self._done)
            eng.stats.connect(self._stats_in)
        # Ollama: stato e messaggi solo quando è il motore scelto (stessa protezione per le pagine distrutte)
        for eng, name in ((oll, "ollama"), (sec, "secret")):
            eng.state.connect(lambda st, f, name=name: self._state(st, f)
                              if cloudai.engine() == name and alive(self.status) else None)
            eng.message.connect(lambda m, name=name: self.status.setText(m)
                                if cloudai.engine() == name and alive(self.status) else None)
            eng.thinking.connect(lambda rid, piece, name=name: self._think_in(rid, piece)
                                 if cloudai.engine() == name else None)
            eng.action.connect(lambda rid, lab, st, pth, name=name: self._action_in(rid, lab, st, pth)
                               if cloudai.engine() == name else None)
        settings.listeners.append(self._setting_changed)
        self._fill_engines()
        # macchina da scrivere: la risposta compare lettera per lettera, fluida, qualunque sia la velocità del modello
        self._tw = QTimer(self, interval=16, timerType=Qt.PreciseTimer)
        self._tw.timeout.connect(self._type_tick)
        self._last_render = 0.0          # throttle del re-render durante lo streaming (anti-freeze su risposte lunghe)
        self._eta_t = QTimer(self, interval=250)
        self._eta_t.timeout.connect(self._eta_tick)
        self._fill_list()
        self.new_chat()
        self._state(s.status, 0.0)
        # scorciatoie: Esc ferma la risposta, Ctrl+K va alla ricerca chat
        from PySide6.QtGui import QShortcut, QKeySequence
        sc_stop = QShortcut(QKeySequence(Qt.Key_Escape), self)
        sc_stop.activated.connect(lambda: self._stop_answer() if self._busy() else None)
        sc_find = QShortcut(QKeySequence("Ctrl+K"), self)
        sc_find.activated.connect(lambda: (self.search.setFocus(), self.search.selectAll()))

    # ---------- quale AI risponde ----------
    @property
    def srv(self):
        from . import cloudai
        return cloudai.current()

    def _fill_engines(self):
        from . import cloudai
        self.engine.blockSignals(True)
        self.engine.clear()
        self.engine.addItem(icons.icon("ai", theme.text2, 16), f"Sul PC · {_model_info()['name']}", "local")
        # Ollama: motore locale alternativo (modelli scaricati con 'ollama pull')
        from . import ollama_ai
        self.engine.addItem(icons.icon("ai", theme.text2, 16), f"Ollama · {ollama_ai.model_name()}", "ollama")
        if ollama_ai.secret_ready():        # AI Segreta: solo l'etichetta, mai il nome del modello
            self.engine.addItem(icons.icon("lock", theme.text2, 16), "AI Segreta", "secret")
        for p, info in cloudai.PROVIDERS.items():
            has = bool(cloudai.key_of(p))
            self.engine.addItem(icons.icon("cloud", theme.text2 if has else theme.text3, 16),
                                f"{info['name']} · {cloudai.model_for(p)}" if has else f"{info['name']} (aggiungi la chiave)", p)
            if not has:
                it = self.engine.model().item(self.engine.count() - 1)
                it.setEnabled(False)
        cur = cloudai.engine()
        self.engine.setCurrentIndex(max(0, self.engine.findData(cur)))
        self.engine.blockSignals(False)

    def _engine_picked(self, i):
        e = self.engine.itemData(i)
        if self._busy():
            self._fill_engines()        # mentre risponde non si cambia (si riprende quello di prima)
            self.status.setText("Aspetta che finisca la risposta, poi cambia AI")
            return
        settings.set("ai", "engine", e, notify=False)
        self._engine_changed()

    def _mode_changed(self, val):
        settings.set("ai", "mode", val)
        name = {"neon": "⚡ Neon · risposte veloci", "obsidian": "🖤 Obsidian · lavoro profondo"}.get(val, "Normale")
        if alive(self.note):
            self.note.setText(f"Modalità: {name}")

    def _setting_changed(self, sec, key):
        if sec in ("ai", "*") and key in ("mode", "*"):
            try:
                if alive(self.mode_seg) and self.mode_seg.value != (settings.get("ai", "mode") or ""):
                    self.mode_seg.set_value(settings.get("ai", "mode") or "")
            except RuntimeError:
                pass
        if sec in ("ai", "*") and (key.endswith(("_key", "_model")) or key in ("engine", "model", "ollama_url", "secret_on", "*")):
            try:
                self._fill_engines()
                self._engine_changed()
            except RuntimeError:
                pass

    def _engine_changed(self):
        from . import cloudai
        e = cloudai.engine()
        if e == "local":
            st = self.local.status
            m = _model_info()["name"]
            self.status.setText({"ready": f"{m} pronto · sul tuo PC", "loading": f"Accendo {m}…",
                                 "download": "Scarico l'AI…"}.get(st, ""))
            self._state(st, 0.0)
            if self.isVisible() and self.local.status == "off" and llm.missing_mb() <= 5 and settings.get("ai", "autostart"):
                self.local.start()
        elif e in ("ollama", "secret"):
            srv = self.srv
            self.status.setText(f"Controllo {'AI Segreta' if srv.secret else 'Ollama · ' + srv.shown()}…")
            self._state(srv.status, 0.0)
            srv.check()                         # in background: acceso? modello installato?
        elif e not in cloudai.PROVIDERS:
            self._state("ready", 1.0)          # motore salvato sconosciuto: nessun crash
        else:
            self._state("ready", 1.0)
        self._web_toggled(self.b_web.isChecked())
        self._apply_engine_style()
        self._update_warm()

    def _open_tuner(self):
        """Popover rapido: Creatività (temperature) + Personalità, senza aprire le Impostazioni."""
        from PySide6.QtWidgets import QMenu, QWidgetAction, QSlider
        menu = QMenu(self)
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setContentsMargins(14, 12, 14, 12)
        lay.setSpacing(8)
        lay.addWidget(label("Creatività", "sectionTitle"))
        row = QHBoxLayout()
        sld = QSlider(Qt.Horizontal)
        sld.setRange(0, 100)
        sld.setValue(int(float(settings.get("ai", "temperature") or 0.6) * 100))
        sld.setFixedWidth(200)
        val = label(f"{sld.value() / 100:.2f}", "muted")
        sld.valueChanged.connect(lambda v: (val.setText(f"{v / 100:.2f}"),
                                            settings.set("ai", "temperature", round(v / 100, 2), notify=False)))
        row.addWidget(sld, 1)
        row.addWidget(val)
        lay.addLayout(row)
        lay.addWidget(label("0 = preciso · 1 = creativo", "faint"))
        lay.addSpacing(4)
        lay.addWidget(label("Personalità", "sectionTitle"))
        seg = Segmented([("", "Neutro"), ("amico", "Amico"), ("preciso", "Preciso"),
                         ("sintetico", "Sintetico"), ("prof", "Prof")],
                        str(settings.get("ai", "persona") or ""))
        seg.changed.connect(lambda v: settings.set("ai", "persona", v, notify=False))
        lay.addWidget(seg)
        # interruttore "Ragiona" (vale per i modelli Ollama che ragionano, es. Qwen3.5): più lento, più preciso
        lay.addSpacing(4)
        think_row = QHBoxLayout()
        think_row.addWidget(label("Ragiona prima di rispondere", "muted"), 1)
        tog = Toggle(bool(settings.get("ai", "ollama_think")))
        tog.toggled.connect(lambda on: settings.set("ai", "ollama_think", on, notify=False))
        think_row.addWidget(tog)
        lay.addLayout(think_row)
        act = QWidgetAction(menu)
        act.setDefaultWidget(w)
        menu.addAction(act)
        menu.exec(self.b_tune.mapToGlobal(self.b_tune.rect().topLeft()))

    def _apply_engine_style(self):
        """Estetica dedicata quando è attiva l'AI Segreta: bordo input con accento + badge pulsante."""
        from . import cloudai
        secret = cloudai.engine() == "secret"
        if secret:
            self.enc_badge.setStyleSheet(
                f"#encbadge{{background:{theme.accent_soft};color:{theme.accent};border:1px solid {theme.accent};"
                f"border-radius:10px;padding:3px 10px;font-weight:600;}}")
            self.enc_badge.show()
            self._composer_box.setStyleSheet(
                f"#composer{{background:{theme.surface};border:1.6px solid {theme.accent};border-radius:18px;}}")
            if theme.motion and self._enc_pulse.state() != QAbstractAnimation.State.Running:
                self._enc_pulse.start()
        else:
            self.enc_badge.hide()
            self._enc_pulse.stop()
            self._enc_eff.setOpacity(1.0)
            self._composer_box.setStyleSheet(
                f"#composer{{background:{theme.surface};border:1px solid {theme.border};border-radius:18px;}}")

    # ---------- stato del modello ----------
    def _update_warm(self):
        """Mostra lo skeleton 'sto accendo il modello' solo durante l'attesa reale di avvio del modello."""
        w = getattr(self, "_warm_w", None)
        if w is None:
            return
        try:
            from . import cloudai
            e = cloudai.engine()
            st = getattr(self.local, "status", "") if e == "local" else getattr(self.srv, "status", "")
            loading = st in ("loading", "download", "checking", "connecting", "start", "warming")
            w.setVisible(bool(loading) and getattr(self, "_welcome_w", None) is not None)
        except Exception:
            pass

    def _state(self, st, f):
        self._update_warm()
        from . import cloudai
        e = cloudai.engine()
        if e in ("ollama", "secret"):
            from . import ollama_ai
            srv = self.srv
            st = srv.status
            col = {"ready": theme.success, "error": theme.danger}.get(st, theme.text3)
            self.dot.setStyleSheet(f"background:{col};border-radius:5px;")
            self.b_power.setVisible(st == "error")
            self.b_power.setText("Riprova")
            caps = ollama_ai._CAPS.get(srv.model_fn(), set())
            extra = ", vede le foto" if "vision" in caps else ""
            extra += ", ragiona" if "thinking" in caps else ""
            self.model_lbl.setText(f"Modello: 🔒 AI Segreta (sul tuo PC{extra})" if srv.secret
                                   else f"Modello: {srv.shown()} (Ollama, sul tuo PC{extra})")
            if st == "ready" and self._queued:
                self._queued = False
                self._ask()
            elif st == "error" and self._queued:
                self._queued = False
                self._eta_t.stop()
                if self.bubble:
                    self.bubble.deleteLater()
                    self.bubble = None
                self.b_send.set_icon("send")
                self.b_send.set_pulse(False)
                self._retry_pending = True
            return
        if e != "local":
            info = cloudai.PROVIDERS.get(e)
            if info is None:
                return                         # provider sconosciuto nelle impostazioni: ignora
            self.dot.setStyleSheet(f"background:{theme.success};border-radius:5px;")
            self.b_power.setVisible(False)
            self.model_lbl.setText(f"Modello: {info['name']} di {info['maker']} · {cloudai.model_for(e)}")
            self.status.setText(f"Nel cloud · {info['name']} · pronta")
            return
        m = _model_info()
        col = {"ready": theme.success, "loading": theme.warning, "download": theme.info,
               "error": theme.danger}.get(st, theme.text3)
        self.dot.setStyleSheet(f"background:{col};border-radius:5px;")
        self.b_power.setVisible(st in ("off", "error"))
        self.b_power.setText("Riprova" if st == "error" else "Accendi")
        self.model_lbl.setText(f"Modello: {m['name']} ({m['desc']})")
        if st == "off" and not self.status.text():
            mb = llm.missing_mb()
            self.status.setText(f"Prima volta: scarico l'AI (circa {mb / 1000:.1f} GB, una volta sola)" if mb > 5
                                else "Spenta · si accende quando scrivi")
        if st == "ready" and self._queued:
            self._queued = False
            self._ask()
        elif st in ("error", "off") and self._queued:
            # niente puntini all'infinito: la domanda resta, la rimandi con "Riprova" o scrivendo di nuovo
            self._queued = False
            self._eta_t.stop()
            if self.bubble:
                self.bubble.deleteLater()
                self.bubble = None
            self.b_send.set_icon("send")
            self.b_send.set_pulse(False)
            self._retry_pending = True

    def _power(self):
        if getattr(self, "_retry_pending", False) and self.cur["messages"] and \
                self.cur["messages"][-1]["role"] == "user":
            self._retry_pending = False
            self._ask()                 # riaccende e rimanda la domanda rimasta senza risposta
            return
        self.srv.start()

    def showEvent(self, e):
        super().showEvent(e)
        QTimer.singleShot(0, self.input.setFocus)
        from . import cloudai
        if cloudai.engine() == "local" and self.local.status == "off" and llm.missing_mb() <= 5 \
                and settings.get("ai", "autostart"):
            self.local.start()          # modello già scaricato: lo scalda mentre scrivi
        elif cloudai.engine() in ("ollama", "secret"):
            self.srv.check()

    def _web_toggled(self, on):
        settings.set("ai", "web", bool(on), notify=False)
        self.b_web.setIcon(icons.icon("globe", theme.accent if on else theme.text2, 16))
        self._update_note()

    def _kb_toggled(self, on):
        settings.set("ai", "kb", bool(on), notify=False)
        self.b_kb.setIcon(icons.icon("book", theme.accent if on else theme.text2, 16))
        if on:
            from . import knowledge
            if knowledge.kb().stats()[1] == 0:
                self.status.setText("Base di conoscenza vuota: aggiungi dei documenti in Impostazioni › AI")
        self._update_note()

    def _update_note(self):
        from . import cloudai
        web, kb = self.b_web.isChecked(), self.b_kb.isChecked()
        tags = ("🌐 web · " if web else "") + ("📚 documenti · " if kb else "")
        e = cloudai.engine()
        if e in ("ollama", "secret"):
            who = "🔒 AI Segreta" if e == "secret" else "Ollama"
            base = f"{who} sul tuo PC" if not web else f"{who} sul tuo PC · cerca anche su internet"
            self.note.setText(tags + base + " · può sbagliare: controlla le cose importanti")
        elif e != "local":
            info = cloudai.PROVIDERS.get(e)
            if info is None:
                self.note.setText(tags + "può sbagliare: controlla le cose importanti")
            else:
                self.note.setText(f"Nel cloud: le domande (e le foto) vanno a {info['maker']} · " + tags
                                  + "può sbagliare: controlla le cose importanti")
        else:
            base = "Gira sul tuo PC, senza internet" if not web else "Cerca anche su internet (DuckDuckGo/Wikipedia)"
            self.note.setText(tags + base + " · può sbagliare: controlla le cose importanti")

    # ---------- chat salvate ----------
    def _fill_list(self):
        self.list.clear()
        for c in self.chats:
            cid = c.get("id") if isinstance(c, dict) else None
            if not cid:
                continue                       # una chat corrotta non blocca le altre
            it = QListWidgetItem(icons.icon("chat", theme.text3, 16), c.get("title") or "Chat")
            it.setData(Qt.UserRole, cid)
            try:
                it.setToolTip(time.strftime("%d/%m/%Y %H:%M", time.localtime(c.get("time", 0))))
            except (OSError, ValueError, OverflowError):
                pass
            self.list.addItem(it)
            if self.cur and cid == self.cur.get("id"):
                it.setSelected(True)

    def _update_ctx(self):
        """Misuratore di contesto: stima quanto è piena la memoria del modello."""
        if not alive(self.ctx_lbl) or not self.cur:
            self._safe_ctx_clear()
            return
        from . import cloudai
        e = cloudai.engine()
        ctx = _safe_ctx_tokens(settings.get("ai", "ollama_ctx")) if e in ("ollama", "secret") \
            else (16384 if e == "local" else 24000)
        chars = sum(len(m.get("text", "") or "") for m in self.cur.get("messages", []))
        used = chars / 4.0                      # stima grezza: ~4 caratteri per token
        pct = min(100, int(used / max(1, ctx) * 100))
        if not self.cur.get("messages"):
            self.ctx_lbl.setText("")
        else:
            bar = "█" * (pct // 10) + "░" * (10 - pct // 10)
            self.ctx_lbl.setText(f"Contesto {bar} {pct}%")

    def _safe_ctx_clear(self):
        try:
            if alive(self.ctx_lbl):
                self.ctx_lbl.setText("")
        except RuntimeError:
            pass

    def _open_prompts(self):
        """Menu dei prompt salvati: richiamane uno nella casella, salva quello corrente, o gestiscili."""
        from PySide6.QtWidgets import QInputDialog
        prompts = list(settings.get("ai", "prompts") or [])
        m = QMenu(self)
        if prompts:
            for p in prompts[:20]:
                short = (p[:48] + "…") if len(p) > 48 else p
                m.addAction(short, lambda _=False, t=p: self._use_prompt(t))
            m.addSeparator()
        cur = self.input.toPlainText().strip()
        if cur:
            m.addAction("⭐ Salva il prompt scritto ora", lambda: self._save_prompt(cur))
        m.addAction("✏️ Salva un nuovo prompt…", self._new_prompt)
        if prompts:
            rm = m.addMenu("🗑 Rimuovi")
            for p in prompts[:20]:
                short = (p[:40] + "…") if len(p) > 40 else p
                rm.addAction(short, lambda _=False, t=p: self._del_prompt(t))
        m.exec(self.b_prompts.mapToGlobal(self.b_prompts.rect().topRight()))

    def _use_prompt(self, text):
        cur = self.input.toPlainText()
        self.input.setPlainText((cur + " " + text).strip() if cur else text)
        self.input.setFocus()

    def _save_prompt(self, text):
        prompts = list(settings.get("ai", "prompts") or [])
        if text and text not in prompts:
            prompts.insert(0, text)
            settings.set("ai", "prompts", prompts[:50])
            self.status.setText("Prompt salvato")

    def _new_prompt(self):
        from PySide6.QtWidgets import QInputDialog
        text, ok = QInputDialog.getMultiLineText(self, "Nuovo prompt salvato",
                                                 "Scrivi un prompt che userai spesso:", "")
        if ok and text.strip():
            self._save_prompt(text.strip())

    def _del_prompt(self, text):
        prompts = [p for p in (settings.get("ai", "prompts") or []) if p != text]
        settings.set("ai", "prompts", prompts)
        self.status.setText("Prompt rimosso")

    def toggle_favorite(self, text):
        favs = list(settings.get("ai", "favorites") or [])
        if text in favs:
            favs.remove(text)
            self.status.setText("Rimosso dai preferiti")
        else:
            favs.insert(0, text)
            self.status.setText("⭐ Salvato nei preferiti")
        settings.set("ai", "favorites", favs[:100])


    def _maybe_remember(self, text):
        """Se scrivi «ricorda che …» / «ricordati …», salvo il fatto nella memoria dell'AI."""
        import re
        m = re.match(r"^\s*ricord(?:a|ati)(?:\s+che)?[:\s]+(.{3,160})", text, re.IGNORECASE)
        if not m:
            return
        fact = m.group(1).strip().rstrip(".")
        mem = list(settings.get("ai", "memory") or [])
        if fact and fact not in mem:
            mem.insert(0, fact)
            settings.set("ai", "memory", mem[:40])
            self.status.setText(f"🧠 Memorizzato: {fact[:50]}")

    def manage_memory(self):
        from PySide6.QtWidgets import QDialog, QInputDialog, QScrollArea
        dlg = QDialog(self.window())
        dlg.setWindowTitle("🧠 Memoria dell'AI")
        dlg.resize(560, 480)
        dlg.setStyleSheet(f"QDialog{{background:{theme.bg};}}")
        v = QVBoxLayout(dlg)
        v.addWidget(label("Cose che l'AI ricorda su di te (valgono in tutte le chat). "
                          "Puoi anche scrivere «ricorda che…» in chat.", "muted", wrap=True))

        def refresh():
            # svuota TUTTO (widget, stretch e spaziature): prima restavano gli addStretch di
            # ogni refresh precedente e l'elenco scivolava sempre più in basso
            while sa_lay.count():
                it = sa_lay.takeAt(0)
                w = it.widget()
                if w:
                    w.deleteLater()
            for fact in (settings.get("ai", "memory") or []):
                row = QFrame()
                row.setStyleSheet(f"background:{theme.surface2};border-radius:9px;")
                rh = QHBoxLayout(row)
                rh.addWidget(label(fact, "muted", wrap=True), 1)
                x = IconButton("trash", "Dimentica", 24, 13)
                x.clicked.connect(lambda _=False, f=fact: (self._forget(f), refresh()))
                rh.addWidget(x)
                sa_lay.addWidget(row)
            sa_lay.addStretch(1)

        add = button("＋ Aggiungi un ricordo", "primary", None)
        def do_add():
            t, ok = QInputDialog.getText(dlg, "Nuovo ricordo", "Cosa deve ricordare l'AI su di te?")
            if ok and t.strip():
                mem = list(settings.get("ai", "memory") or [])
                if t.strip() not in mem:
                    mem.insert(0, t.strip())
                    settings.set("ai", "memory", mem[:40])
                refresh()
        add.clicked.connect(do_add)
        v.addWidget(add)
        sa = QScrollArea()
        sa.setWidgetResizable(True)
        sa.setStyleSheet("QScrollArea{border:none;}")
        inner = QWidget()
        sa_lay = QVBoxLayout(inner)
        sa_lay.setSpacing(8)
        sa.setWidget(inner)
        v.addWidget(sa, 1)
        refresh()
        dlg.exec()

    def _forget(self, fact):
        mem = [m for m in (settings.get("ai", "memory") or []) if m != fact]
        settings.set("ai", "memory", mem)

    def _toggle_dictation(self):
        if self._dict is None:
            from . import voice
            self._dict = voice.Dictation(self)
            self._dict.state.connect(self._dict_state)
            self._dict.text.connect(self._dict_text)
            self._dict.error.connect(lambda m: (self.status.setText(m), self.b_mic.set_pulse(False),
                                                self.b_mic.set_icon("mic")))
        self._dict.toggle()

    def _dict_state(self, st):
        if not alive(self.b_mic):
            return
        if st == "listening":
            self.b_mic.set_icon("stop")
            self.b_mic.set_pulse(True)
            self.status.setText("🎤 Sto ascoltando… ri-clicca per fermare")
        elif st == "working":
            self.b_mic.set_pulse(True)
            self.status.setText("🎤 Trascrivo…")
        else:
            self.b_mic.set_icon("mic")
            self.b_mic.set_pulse(False)

    def _dict_text(self, text):
        cur = self.input.toPlainText()
        self.input.setPlainText((cur + " " + text).strip() if cur else text)
        self.input.setFocus()
        self.status.setText("Dettatura inserita — controlla e invia")

    def show_favorites(self):
        from PySide6.QtWidgets import QDialog, QScrollArea
        favs = list(settings.get("ai", "favorites") or [])
        dlg = QDialog(self.window())
        dlg.setWindowTitle("⭐ Risposte preferite")
        dlg.resize(640, 560)
        dlg.setStyleSheet(f"QDialog{{background:{theme.bg};}}")
        v = QVBoxLayout(dlg)
        if not favs:
            v.addWidget(label("Non hai ancora salvato risposte. Usa il segnalibro sotto una risposta.", "muted"))
        else:
            sa = QScrollArea()
            sa.setWidgetResizable(True)
            sa.setStyleSheet("QScrollArea{border:none;}")
            inner = QWidget()
            iv = QVBoxLayout(inner)
            iv.setSpacing(10)
            for t in favs:
                card = QFrame()
                card.setStyleSheet(f"background:{theme.surface2};border:1px solid {theme.border};border-radius:12px;")
                cv = QVBoxLayout(card)
                lbl = label(t[:600] + ("…" if len(t) > 600 else ""), "muted", wrap=True)
                cv.addWidget(lbl)
                fr = QHBoxLayout()
                fr.addStretch(1)
                cp = IconButton("copy", "Copia", 26, 14)
                cp.clicked.connect(lambda _=False, x=t: (QApplication.clipboard().setText(x),
                                                         self.status.setText("Copiato")))
                fr.addWidget(cp)
                rm = IconButton("trash", "Rimuovi", 26, 14)
                rm.clicked.connect(lambda _=False, x=t: (self.toggle_favorite(x), dlg.accept(), self.show_favorites()))
                fr.addWidget(rm)
                cv.addLayout(fr)
                iv.addWidget(card)
            iv.addStretch(1)
            sa.setWidget(inner)
            v.addWidget(sa, 1)
        dlg.exec()

    def _filter_list(self, q):
        q = (q or "").strip().lower()
        for i in range(self.list.count()):
            it = self.list.item(i)
            cid = it.data(Qt.UserRole)
            c = next((x for x in self.chats if isinstance(x, dict) and x.get("id") == cid), None)
            hit = (not q) or (c is not None and (q in (c.get("title", "") or "").lower()
                   or any(q in (m.get("text", "") or "").lower() for m in (c.get("messages") or []))))
            it.setHidden(not hit)

    def _list_menu(self, pos):
        it = self.list.itemAt(pos)
        if not it:
            return
        cid = it.data(Qt.UserRole)
        m = QMenu(self)
        m.addAction("Istruzioni per questa chat…", lambda: self.set_chat_system(cid))
        m.addAction("Esporta in HTML…", lambda: self.export_chat(cid))
        m.addAction("Esporta in Markdown…", lambda: self.export_chat_md(cid))
        m.addSeparator()
        m.addAction("Elimina chat", lambda: self.delete_chat(cid))
        m.addAction("Elimina tutte le chat", self.delete_all)
        m.exec(self.list.mapToGlobal(pos))

    def export_chat(self, cid):
        c = next((x for x in self.chats if isinstance(x, dict) and x.get("id") == cid), None) or self.cur
        if not c or not c.get("messages"):
            self.status.setText("Niente da esportare in questa chat.")
            return
        from . import agent, runner
        try:
            p = agent.work_dir() / f"chat-{_slug(c.get('title') or 'conversazione')}.html"
            p.write_text(_chat_to_html(c), encoding="utf-8")
        except Exception as e:
            self.status.setText(f"Esportazione fallita: {e}")
            return
        self.status.setText(f"Esportata: {p.name} (nella cartella AI)")
        runner.preview_file(str(p), self.window())

    def set_chat_system(self, cid):
        """Istruzioni/personalità valide SOLO per questa conversazione."""
        from PySide6.QtWidgets import QInputDialog
        c = next((x for x in self.chats if isinstance(x, dict) and x.get("id") == cid), None)
        if not c:
            return
        cur = c.get("system", "")
        t, ok = QInputDialog.getMultiLineText(self, "Istruzioni per questa chat",
                                              "Come deve comportarsi l'AI in questa conversazione?\n"
                                              "(es. «rispondi sempre in inglese e in modo tecnico»)", cur)
        if ok:
            c["system"] = t.strip()
            _save(self.chats)
            self.status.setText("Istruzioni della chat aggiornate" if t.strip() else "Istruzioni della chat rimosse")

    def export_chat_md(self, cid):
        c = next((x for x in self.chats if x["id"] == cid), None) or self.cur
        if not c or not c.get("messages"):
            self.status.setText("Niente da esportare in questa chat.")
            return
        f, _ = QFileDialog.getSaveFileName(self, "Esporta in Markdown",
                                           f"{_slug(c.get('title') or 'chat')}.md", "Markdown (*.md)")
        if not f:
            return
        try:
            Path(f).write_text(_chat_to_md(c), encoding="utf-8")
            self.status.setText(f"Esportata: {Path(f).name}")
        except Exception as e:
            self.status.setText(f"Esportazione fallita: {e}")

    def delete_chat(self, cid):
        self.chats = [c for c in self.chats if isinstance(c, dict) and c.get("id") != cid]
        _save(self.chats)
        if self.cur and self.cur.get("id") == cid:
            self.new_chat()
        self._fill_list()

    def delete_all(self):
        self.chats = []                      # svuota tutto: voci corrotte comprese, il file viene riscritto pulito
        _save(self.chats)
        self.new_chat()
        self._fill_list()

    def _clear_view(self):
        while self.msgs.count() > 1:
            w = self.msgs.takeAt(0).widget()
            if w:
                w.deleteLater()
        self._welcome_w = None

    def new_chat(self):
        self._stop_answer(drop=True)
        self.cur = {"id": hashlib.sha1(str(time.time()).encode()).hexdigest()[:12], "title": "", "time": time.time(),
                    "messages": []}
        self._clear_view()
        self.list.clearSelection()
        self._welcome()
        self._update_ctx()

    def open_chat(self, cid):
        if not cid:
            return
        c = next((x for x in self.chats if isinstance(x, dict) and x.get("id") == cid), None)
        if not c or (self.cur and self.cur.get("id") == cid):
            return
        self._stop_answer(drop=True)
        self.cur = c
        self._clear_view()
        self._render_all()
        self._update_ctx()

    def _render_all(self):
        msgs = self.cur["messages"]
        last_user = max((i for i, m in enumerate(msgs) if m["role"] == "user"), default=-1)
        for i, m in enumerate(msgs):
            if not isinstance(m, dict):
                continue
            role = m.get("role") or "user"
            b = self._add_bubble(role, m.get("text", "") or "", m.get("images", []) or [],
                                 last=(i == len(msgs) - 1) if role == "assistant" else i == last_user,
                                 files=[f.get("name", "") for f in m.get("files", []) if isinstance(f, dict)],
                                 animate=False)
            if role == "assistant" and m.get("sources"):
                try:
                    b.set_extra(self._sources_html(m["sources"]))
                except Exception:
                    pass

    def _welcome(self):
        w = QWidget()
        v = QVBoxLayout(w)
        v.setContentsMargins(0, 40, 0, 0)
        v.setSpacing(10)
        ic = QLabel()
        ic.setPixmap(icons.pixmap("ai", theme.accent, 54))
        ic.setAlignment(Qt.AlignCenter)
        v.addWidget(ic)
        from .widgets import GlowTitle
        t = GlowTitle("Ciao! Come posso aiutarti?", 23)
        tw = QWidget()
        twl = QHBoxLayout(tw)
        twl.setContentsMargins(0, 0, 0, 0)
        twl.addStretch(1)
        twl.addWidget(t)
        twl.addStretch(1)
        v.addWidget(tw)
        s = label("Scrivimi in italiano o in inglese. Puoi mandarmi foto, screenshot e file di testo; "
                  "con 🌐 Web cerco anche su internet.", "muted")
        s.setAlignment(Qt.AlignCenter)
        v.addWidget(s)
        from PySide6.QtWidgets import QGridLayout
        from .widgets import Card
        gw = Card(glow=True)                     # "AI Assistant Ready": bordo a gradiente che ruota attorno ai suggerimenti
        grid = QGridLayout(gw)
        grid.setContentsMargins(14, 14, 14, 14)
        grid.setSpacing(10)
        chips = []
        for i, (emo, text) in enumerate(SUGGEST):
            short = text.split(" (")[0].rstrip(": ")
            b = button(f"{emo}  {short}", "chip")
            b.setFixedHeight(38)
            b.clicked.connect(lambda _=False, t=text: self._suggest(t))
            grid.addWidget(b, i // 2, i % 2)
            chips.append(b)
        v.addSpacing(10)
        v.addWidget(gw, 0, Qt.AlignHCenter)
        # skeleton 'perceived performance' mentre il modello si accende (attesa reale di qualche secondo)
        from .widgets import Skeleton
        warm = QWidget()
        wl = QVBoxLayout(warm)
        wl.setContentsMargins(0, 22, 0, 0)
        wl.setSpacing(8)
        wlbl = label("⏳  Sto accendo il modello…", "faint")
        wlbl.setAlignment(Qt.AlignCenter)
        wl.addWidget(wlbl)
        sk = Skeleton(3)
        sk.setMaximumWidth(380)
        skrow = QHBoxLayout()
        skrow.addStretch(1)
        skrow.addWidget(sk)
        skrow.addStretch(1)
        wl.addLayout(skrow)
        warm.setVisible(False)
        v.addWidget(warm)
        self._warm_w = warm
        self.msgs.insertWidget(self.msgs.count() - 1, w)
        self._welcome_w = w
        self._update_warm()
        # entrata viva: titolo + sottotitolo, poi le chip a cascata (stagger)
        from .widgets import animate_in
        QTimer.singleShot(0, self, lambda: (animate_in(tw, 0, 12), animate_in(s, 60, 10)))
        for i, b in enumerate(chips):
            QTimer.singleShot(0, self, lambda b=b, i=i: animate_in(b, 120 + i * 55, 12))

    def _suggest(self, text):
        if "allega un file" in text:
            self.input.setPlainText("Riassumi questo documento nei punti chiave.")
            self.pick_files()
            self.input.setFocus()
            return
        if "foto" in text:
            self.pick_files()
            return
        if "Cerca sul web" in text:
            self.b_web.setChecked(True)
        self.input.setPlainText(text)
        self.input.setFocus()
        cur = self.input.textCursor()
        cur.movePosition(cur.MoveOperation.End)
        self.input.setTextCursor(cur)
        if not text.endswith(": "):
            self.send()

    # ---------- allegati ----------
    def pick_files(self):
        exts = " ".join("*" + e for e in sorted(IMG_EXT | TEXT_EXT | DOC_EXT))
        files, _ = QFileDialog.getOpenFileNames(self, "Scegli foto, testo, PDF o Word", "",
                                                f"Foto, testo e documenti ({exts});;Tutti (*)")
        for f in files[:MAX_ATTACH]:
            self._add_path(f)

    def pick_folder(self):
        """Dai in pasto all'AI un'intera cartella: unisce i file di testo in un unico allegato."""
        folder = QFileDialog.getExistingDirectory(self, "Scegli una cartella da dare all'AI")
        if not folder:
            return
        txts = sorted(p for p in Path(folder).rglob("*") if p.is_file() and p.suffix.lower() in TEXT_EXT)
        if not txts:
            self.status.setText("Nessun file di testo in quella cartella")
            return
        parts, used, total = [], 0, 0
        for p in txts:
            if used >= MAX_FILE_CHARS or total >= MAX_FOLDER_FILES:
                break
            try:
                t = _read_text_file(str(p))
            except Exception:
                continue              # un file illeggibile salta, la cartella entra comunque
            chunk = t[: max(0, MAX_FILE_CHARS - used)]
            parts.append(f"===== {p.relative_to(folder)} =====\n{chunk}")
            used += len(chunk)
            total += 1
        if not parts:
            self.status.setText("Non sono riuscita a leggere i file")
            return
        name = Path(folder).name or "cartella"
        self.pending_files.append({"name": f"📁 {name} ({total} file)", "text": "\n\n".join(parts)})
        self._show_attachments()
        self.status.setText(f"Aggiunta la cartella «{name}»: {total} file di testo")

    def _add_path(self, f: str):
        ext = Path(f).suffix.lower()
        if ext in IMG_EXT:
            self.add_image(QImage(f))
        elif ext in TEXT_EXT or ext in DOC_EXT or ext == "":
            self.add_file(f)

    def add_image(self, img: QImage):
        if len(self.pending_imgs) >= 4:
            self.status.setText("Massimo 4 foto per messaggio")
            return
        path = _store_image(img)
        if not path:
            return
        self.pending_imgs.append(path)
        self._show_attachments()

    def add_file(self, path: str):
        if len(self.pending_files) >= MAX_ATTACH:
            self.status.setText(f"Massimo {MAX_ATTACH} allegati per messaggio")
            return
        try:
            text = _read_text_file(path)
        except Exception as e:            # PDF/docx corrotti lanciano qualsiasi cosa: solo un avviso
            self.status.setText(f"Non riesco a leggere il file: {e}")
            return
        self.pending_files.append({"name": Path(path).name, "text": text})
        self._show_attachments()

    def add_pasted(self, text: str):
        """Testo lungo incollato: lo attacco come 'Testo incollato' sopra la casella, come fa Claude."""
        if len(self.pending_files) >= MAX_ATTACH:
            self.status.setText(f"Massimo {MAX_ATTACH} allegati per messaggio")
            return
        text = (text or "")[:MAX_FILE_CHARS]
        n = len([f for f in self.pending_files if f.get("pasted")]) + 1
        name = "Testo incollato" + (f" {n}" if n > 1 else "")
        self.pending_files.append({"name": name, "text": text, "pasted": True})
        self._show_attachments()
        self.status.setText("Testo incollato aggiunto come allegato")

    def _show_attachments(self):
        while self.att.count() > 1:
            w = self.att.takeAt(0).widget()
            if w:
                w.deleteLater()
        i = 0
        for p in self.pending_imgs:
            f = QFrame()
            h = QHBoxLayout(f)
            h.setContentsMargins(0, 0, 0, 0)
            h.setSpacing(0)
            il = QLabel()
            il.setPixmap(_rounded(QPixmap(p).scaled(64, 64, Qt.KeepAspectRatioByExpanding, Qt.SmoothTransformation)
                                  .copy(0, 0, 64, 64), 10))
            h.addWidget(il)
            x = IconButton("x", "Togli", 22, 12)
            x.clicked.connect(lambda _=False, p=p: (self.pending_imgs.remove(p), self._show_attachments()))
            h.addWidget(x, 0, Qt.AlignTop)
            self.att.insertWidget(i, f)
            i += 1
        for fd in self.pending_files:
            if fd.get("pasted"):
                self.att.insertWidget(i, self._pasted_card(fd))
                i += 1
                continue
            f = QFrame()
            h = QHBoxLayout(f)
            h.setContentsMargins(0, 0, 0, 0)
            chip = label(f"📄 {fd['name']} · {len(fd['text']) // 1000 or 1}k caratteri", "muted")
            chip.setStyleSheet(f"background:{theme.surface2};border:1px solid {theme.border};border-radius:10px;"
                               f"padding:6px 10px;")
            h.addWidget(chip)
            x = IconButton("x", "Togli", 22, 12)
            x.clicked.connect(lambda _=False, fd=fd: (self.pending_files.remove(fd), self._show_attachments()))
            h.addWidget(x, 0, Qt.AlignTop)
            self.att.insertWidget(i, f)
            i += 1

    def _pasted_card(self, fd) -> QFrame:
        """Card 'PASTED' con anteprima del testo + matita (modifica) + ✕, come il blocco incollato di Claude."""
        card = QFrame()
        card.setObjectName("pastecard")
        card.setFixedWidth(196)
        card.setStyleSheet(f"#pastecard{{background:{theme.surface2};border:1px solid {theme.border};"
                           f"border-radius:12px;}}")
        cv = QVBoxLayout(card)
        cv.setContentsMargins(12, 10, 10, 8)
        cv.setSpacing(7)
        lines = fd["text"].strip().splitlines()
        preview = "\n".join(lines[:6])[:170]
        if len(fd["text"].strip()) > len(preview):
            preview = preview.rstrip() + "…"
        prev = QLabel(preview)
        prev.setWordWrap(True)
        prev.setStyleSheet(f"color:{theme.text2};font-size:{theme.fs(8.5)}pt;background:transparent;border:none;")
        prev.setMaximumHeight(92)
        cv.addWidget(prev)
        foot = QHBoxLayout()
        foot.setContentsMargins(0, 0, 0, 0)
        foot.setSpacing(4)
        badge = QLabel("PASTED")
        badge.setStyleSheet(f"background:{theme.bg};color:{theme.text2};border-radius:6px;padding:2px 8px;"
                            f"font-size:{theme.fs(7.5)}pt;font-weight:700;letter-spacing:1px;")
        foot.addWidget(badge)
        foot.addStretch(1)
        ed = IconButton("edit", "Vedi / modifica il testo", 24, 13)
        ed.clicked.connect(lambda _=False, fd=fd: self._edit_pasted(fd))
        foot.addWidget(ed)
        x = IconButton("x", "Togli", 24, 13)
        x.clicked.connect(lambda _=False, fd=fd: (self.pending_files.remove(fd), self._show_attachments()))
        foot.addWidget(x)
        cv.addLayout(foot)
        return card

    def _edit_pasted(self, fd):
        """Apre il testo incollato in un editor: puoi leggerlo tutto e modificarlo prima di inviare."""
        from PySide6.QtWidgets import QDialog, QDialogButtonBox
        dlg = QDialog(self.window())
        dlg.setWindowTitle(fd.get("name") or "Testo incollato")
        dlg.resize(620, 520)
        dlg.setStyleSheet(f"QDialog{{background:{theme.bg};}}")
        v = QVBoxLayout(dlg)
        ed = QPlainTextEdit()
        ed.setPlainText(fd["text"])
        ed.setStyleSheet(f"QPlainTextEdit{{background:{theme.surface2};color:{theme.text};border:1px solid "
                         f"{theme.border};border-radius:10px;padding:10px;}}")
        v.addWidget(ed, 1)
        bb = QDialogButtonBox(QDialogButtonBox.Save | QDialogButtonBox.Cancel)
        bb.accepted.connect(dlg.accept)
        bb.rejected.connect(dlg.reject)
        v.addWidget(bb)
        if dlg.exec() == QDialog.Accepted:
            fd["text"] = ed.toPlainText()[:MAX_FILE_CHARS]
            if not fd["text"].strip() and fd in self.pending_files:
                self.pending_files.remove(fd)
            self._show_attachments()

    def dragEnterEvent(self, e):
        md = e.mimeData()
        if md.hasImage() or any(Path(u.toLocalFile()).suffix.lower() in IMG_EXT | TEXT_EXT for u in md.urls()):
            e.acceptProposedAction()

    def dropEvent(self, e):
        md = e.mimeData()
        if md.hasImage() and not md.hasUrls():
            self.add_image(QImage(md.imageData()))
        for u in md.urls():
            if u.toLocalFile():
                self._add_path(u.toLocalFile())

    # ---------- invio ----------
    def _send_or_stop(self):
        if self.rid is not None or self._queued or self._searching:
            self._stop_answer()
        else:
            self.send()

    def _busy(self) -> bool:
        return self.rid is not None or self._queued or bool(self._searching) or self._ended is not None

    def send(self):
        text = self.input.toPlainText().strip()
        if (not text and not self.pending_imgs and not self.pending_files) or self._busy():
            return
        self._maybe_remember(text)
        if getattr(self, "_welcome_w", None):
            self._welcome_w.deleteLater()
            self._welcome_w = None
            self._warm_w = None                 # lo skeleton viveva dentro il welcome (ora rimosso)
        imgs, files = list(self.pending_imgs), list(self.pending_files)
        self.pending_imgs.clear()
        self.pending_files.clear()
        self._show_attachments()
        self.input.clear()
        c = self.cur
        msg = {"role": "user", "text": text, "images": imgs}
        if files:
            msg["files"] = files
        c["messages"].append(msg)
        if not c["title"]:
            c["title"] = (text or (files[0]["name"] if files else "Foto"))[:42] + ("…" if len(text) > 42 else "")
        c["time"] = time.time()
        if c in self.chats:
            self.chats.remove(c)
        self.chats.insert(0, c)
        _save(self.chats)
        self._fill_list()
        self._update_ctx()
        self._hide_old_tools()
        self._add_bubble("user", text, imgs, last=True, files=[f["name"] for f in files])
        self._ask()

    def _hide_old_tools(self):
        for i in range(self.msgs.count()):
            w = self.msgs.itemAt(i).widget()
            if isinstance(w, Bubble):
                if w.role == "assistant":
                    reg = getattr(w, "b_regen", None)
                    if reg is not None:
                        reg.setVisible(False)
                    cnt = getattr(w, "b_cont", None)
                    if cnt is not None:
                        cnt.setVisible(False)
                else:
                    ed = getattr(w, "b_edit", None)
                    if ed is not None:
                        ed.setVisible(False)

    def _ask(self):
        """Ricerca sul web (se attiva) → accende il modello se serve → manda la domanda."""
        if self.bubble is None:
            self.bubble = self._add_bubble("assistant", "", last=True)
        last = self.cur["messages"][-1] if self.cur["messages"] else {}
        if self.b_web.isChecked() and last.get("role") == "user" and "web" not in last and last.get("text"):
            self._searching += 1
            sid = self._searching
            self.bubble.set_extra("🔎 Cerco sul web…")
            self.b_send.set_icon("stop")
            self.b_send.set_pulse(True)
            q = last["text"]
            srv = self.srv
            if not srv.alive() and srv.status not in ("download", "loading"):
                srv.start()                       # accende il modello intanto che cerca

            def work():
                from . import websearch
                try:
                    res = websearch.search(q)
                except Exception:
                    res = []
                self.bridge.web.emit(sid, res)
            threading.Thread(target=work, daemon=True).start()
            return
        self._send_now()

    def _web_done(self, sid, res):
        if sid != self._searching or not self.cur["messages"]:
            return
        self._searching = 0
        last = self.cur["messages"][-1]
        last["web"] = [{k: r.get(k, "") for k in ("title", "url", "snippet", "text")} for r in res]
        if self.bubble:
            self.bubble.set_extra(f"🔎 {len(res)} fonti trovate" if res else "🔎 Nessun risultato: rispondo da solo")
        self._send_now()

    def _send_now(self):
        srv = self.srv
        self._asked = srv                 # per fermare la risposta sul motore giusto
        # se lo stato è già "ready" ci fidiamo (lo verifica check() in background): NON facciamo una
        # chiamata di rete alive() sul thread della UI, che bloccava l'invio per qualche secondo.
        if srv.status != "ready":
            self._queued = True
            srv.start()
            self.b_send.set_icon("stop")
            self.b_send.set_pulse(True)
            self._start_eta(loading=True)
            return
        self.answer = ""
        self.shown = 0
        self._ended = None
        self._stats = {}
        try:
            payload = self._payload()
            self._start_eta(loading=False, payload=payload)
            self.rid = srv.ask(payload, temperature=float(settings.get("ai", "temperature") or 0.6))
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._eta_t.stop()
            if self.bubble:
                self.bubble.set_error(f"Non sono riuscita a preparare la domanda: {e}")
            self.b_send.set_icon("send")
            self.b_send.set_pulse(False)
            return
        self.b_send.set_icon("stop")
        self.b_send.set_pulse(True)
        self.b_send.setToolTip("Ferma la risposta")

    # ---------- stima dei tempi ----------
    def _start_eta(self, loading: bool, payload=None):
        self._t_send = time.time()
        self._t_first = 0.0
        if loading:
            ls = getattr(self.srv, "load_s", None) or 12.0
            self._eta = (time.time() + ls, "accendo il modello")
        else:
            new_tok = 0
            for m in (payload or [])[-2:]:
                c = m.get("content")
                if isinstance(c, str):
                    new_tok += len(c) // 3
                else:
                    for part in c or []:
                        new_tok += 280 if part.get("type") == "image_url" else len(part.get("text", "")) // 3
            try:
                sec = self.srv.eta_first(new_tok)
            except Exception:
                sec = None
            self._eta = (time.time() + sec, "prima parola") if sec is not None else (None, "sto leggendo")
        self._eta_t.start()
        self._eta_tick()

    @staticmethod
    def _fmt_dur(secs: float) -> str:
        """Durata leggibile: '12 s', '1 min 5 s', '2 min'."""
        secs = max(0, int(round(secs)))
        if secs < 60:
            return f"{secs} s"
        m, s = divmod(secs, 60)
        return f"{m} min {s} s" if s else f"{m} min"

    def _eta_tick(self):
        if not self.bubble or self._eta is None:
            self._eta_t.stop()
            return
        if self._searching:
            return
        if not self.isVisible():
            return            # pagina non in primo piano: nessun lavoro grafico (il timer resta sveglio)
        when, what = self._eta
        el = self._fmt_dur(time.time() - self._t_send)       # da quanto sta lavorando
        if when is None:
            self.bubble.set_extra(f"⏳ {what} · sta lavorando da {el}")
            return
        left = when - time.time()
        if left > 0.4:
            self.bubble.set_extra(f"⏳ {what} da {el} · ancora ~{max(1, round(left))} s")
        else:
            self.bubble.set_extra(f"⏳ {what} · sta lavorando da {el}…")

    def _stats_in(self, rid, t):
        if rid == self.rid:
            self._stats = t

    def _speed_html(self) -> str:
        t = self._stats
        tps = float(t.get("predicted_per_second") or 0) if t else 0
        total = time.time() - self._t_send
        parts = [f"⏱ ci ha messo {self._fmt_dur(total)}"]
        if tps:
            parts.append(f"⚡ {tps:.0f} token/s")
        if self._t_first:
            parts.append(f"prima parola in {self._t_first - self._t_send:.1f} s")
        return " · ".join(parts)

    def _payload(self) -> list[dict]:
        from . import cloudai
        sysmsg = llm.default_system_prompt()
        if cloudai.engine() == "ollama":
            from . import ollama_ai
            sysmsg = sysmsg.replace("Giri in locale sul computer dell'utente (modello Gemma 4).",
                                    ollama_ai.system_prompt_extra())
        elif cloudai.engine() == "secret":
            sysmsg = sysmsg.replace("Giri in locale sul computer dell'utente (modello Gemma 4).",
                                    "Giri in locale sul computer dell'utente. Il tuo nome in NOVA è «AI Segreta».")
        elif cloudai.engine() != "local":
            info = cloudai.PROVIDERS.get(cloudai.engine())
            if info:
                sysmsg = sysmsg.replace("Giri in locale sul computer dell'utente (modello Gemma 4).",
                                        f"Sei {info['name']} di {info['maker']}, usato nel cloud dall'app NOVA.")
        extra = []
        p = llm.persona_text(settings.get("ai", "persona"))
        if p:
            extra.append(p)
        custom = (settings.get("ai", "system") or "").strip()
        if custom:
            extra.append(custom)
        if extra:
            sysmsg += "\n\nIstruzioni dall'utente: " + " ".join(extra)
        # Modalità di lavoro scelta in chat (⚡ Neon / 🖤 Obsidian); "" = normale.
        mode = llm.mode_text(settings.get("ai", "mode"))
        if mode:
            sysmsg += "\n\n" + mode
        # Memoria: fatti che l'AI deve ricordare su di te
        mem = [m for m in (settings.get("ai", "memory") or []) if m]
        if mem:
            sysmsg += "\n\nCose da ricordare sull'utente:\n" + "\n".join(f"- {m}" for m in mem[:40])
        # Prompt di sistema per questa singola chat (se impostato)
        chat_sys = (self.cur.get("system") or "").strip() if self.cur else ""
        if chat_sys:
            sysmsg += "\n\nIstruzioni per questa conversazione: " + chat_sys
        msgs = [{"role": "system", "content": sysmsg}]
        hist = self.cur["messages"][-24:]
        # il modello locale "smart" (Qwen) non vede le foto: in quel caso non le mandiamo
        no_vision = cloudai.engine() == "local" and not llm.has_vision()
        if cloudai.engine() in ("ollama", "secret"):
            from . import ollama_ai
            no_vision = not ollama_ai.has_vision(self.srv.model_fn())
        img_budget = 0 if no_vision else 4   # solo le foto più recenti: il resto occuperebbe la memoria
        # Finestra scorrevole: teniamo i messaggi recenti e scartiamo i più vecchi quando non ci stanno
        # nella memoria del modello (context window). Così la chat resta veloce e non si blocca mai.
        e = cloudai.engine()
        ctx = _safe_ctx_tokens(settings.get("ai", "ollama_ctx")) if e in ("ollama", "secret") \
            else (16384 if e == "local" else 24000)
        budget = max(1500, ctx - 1600)       # ~1600 token riservati alla risposta
        used = len(sysmsg) // 3
        out = []
        for idx, m in enumerate(reversed(hist)):
            est = (len(m.get("text") or "") + sum(len(f.get("text") or "") for f in m.get("files", [])[:3])) // 3
            est += 280 * len(m.get("images") or [])
            if idx > 0 and used + est > budget:
                break                        # i messaggi più vecchi di qui vengono dimenticati
            used += est
            if m["role"] != "user":
                if m.get("text"):
                    out.append({"role": "assistant", "content": m["text"]})
                continue
            text = m.get("text") or ""
            for f in m.get("files", [])[:3]:
                body = f["text"] if idx == 0 else f["text"][:4000]       # i file vecchi solo in parte
                text = f"File «{f['name']}»:\n```\n{body}\n```\n\n" + text
            if idx == 0:
                pre = []
                if settings.get("ai", "kb"):
                    try:
                        from . import knowledge
                        hits = knowledge.kb().retrieve(m.get("text", "") or "")
                        if hits:
                            pre.append(knowledge.kb().as_context(m.get("text", ""), hits))
                    except Exception:
                        pass          # base di conoscenza irraggiungibile: rispondi comunque
                if m.get("web"):
                    from .websearch import as_context
                    pre.append(as_context(m.get("text", ""), m["web"]))
                if pre:
                    text = "\n\n".join(pre) + "\n\nDomanda: " + text
            if m.get("images") and img_budget > 0:
                parts = []
                for p in m["images"][:img_budget]:
                    try:
                        parts.append({"type": "image_url", "image_url": {"url": llm.image_data_url(p)}})
                        img_budget -= 1
                    except Exception:
                        pass
                parts.append({"type": "text", "text": text or "Descrivi questa immagine."})
                out.append({"role": "user", "content": parts})
            elif text or m.get("images"):
                out.append({"role": "user", "content": text or "[foto]"})
        return msgs + list(reversed(out))

    def _add_bubble(self, role, text, images=(), last=False, files=(), animate=True) -> Bubble:
        b = Bubble(role, text, images, last, files)
        b.copy.connect(lambda t: (QApplication.clipboard().setText(t), self.status.setText("Risposta copiata")))
        b.regenerate.connect(self.regenerate)
        b.cont.connect(self.continue_reply)
        b.edit.connect(self.edit_last)
        b.favorite.connect(self.toggle_favorite)
        self.msgs.insertWidget(self.msgs.count() - 1, b)
        if animate and theme.rich_motion:
            from .widgets import animate_in
            QTimer.singleShot(0, self, lambda: animate_in(b, 0, 10))
        self._stick = True
        return b

    def _user_scroll(self, v):
        sb = self.scroll.verticalScrollBar()
        self._stick = v >= sb.maximum() - 60

    def _autoscroll(self, lo, hi):
        if getattr(self, "_stick", True):
            self._scroll_to(hi)

    def _scroll_to(self, target):
        """Raggiunge il fondo con una micro-animazione (~160 ms OutCubic): durante lo streaming la
        chat SCORTA il fondo in fluido invece di saltare a scatti a ogni riga nuova. Se il target
        si sposta ancora, l'animazione riparte dalla posizione attuale (inseguimento morbido)."""
        sb = self.scroll.verticalScrollBar()
        if not theme.motion:
            sb.setValue(target)
            return
        a = getattr(self, "_sc_anim", None)
        if a is None:
            a = QPropertyAnimation(sb, b"value", self)
            a.setDuration(theme.dur(160))
            a.setEasingCurve(QEasingCurve.OutCubic)
            self._sc_anim = a
        a.stop()
        if abs(sb.value() - target) < 1.0:
            return                    # già a posto: niente animazione per un pixel
        a.setStartValue(float(sb.value()))
        a.setEndValue(float(target))
        a.start()

    # ---------- risposta lettera per lettera ----------
    def _action_in(self, rid, label_txt, status, path=""):
        if rid != self.rid or not self.bubble:
            return
        self.bubble.stop_thinking()
        self.bubble.add_step(label_txt, status, path)

    def _think_in(self, rid, piece):
        if rid != self.rid or not self.bubble:
            return
        self.bubble.add_thought(piece)

    def _token(self, rid, piece):
        if rid != self.rid:
            return
        if not self._t_first:
            self._t_first = time.time()
            self._eta_t.stop()
            if self.bubble:
                self.bubble.stop_thinking()         # il ragionamento è finito: parte la risposta
                self.bubble.set_extra("✍ sta scrivendo…")
        self.answer += piece
        if not self._tw.isActive():
            self._tw.start()

    def _type_tick(self):
        backlog = len(self.answer) - self.shown
        if backlog > 0 and self.bubble:
            # Macchina da scrivere indipendente dal FRAMERATE: conta il tempo passato (con riporto),
            # così la velocità di scrittura è identica a 30, 60 o 144 fps e non vibra mai.
            now = time.time()
            dt = max(0.0, min(0.1, now - getattr(self, "_last_step", now)))
            self._last_step = now
            speed = 120.0 if backlog < 160 else max(160.0, backlog * 3.0)   # caratteri/secondo
            self._carry = getattr(self, "_carry", 0.0) + speed * dt
            step = min(int(self._carry), backlog)
            if step > 0:
                self._carry -= step
                self.shown += step
            # Throttle del re-render: ridisegnare TUTTO il markdown a ogni tick ingolfa il thread grafico.
            # Il PRIMO pezzo compare SUBITO (latenza percepita), poi il ritmo rallenta sui testi lunghi.
            ln = len(self.answer)
            gap = 0.08 if ln < 6000 else (0.18 if ln < 18000 else 0.32)
            first = step > 0 and self.shown == step
            if first or (now - self._last_render) >= gap:   # il render finale lo fa comunque _finish()
                self._last_render = now
                self.bubble.set_text(self.answer[:self.shown], final=False)
            return
        if self._ended is not None:
            self._finish()
        elif self.rid is None:
            self._tw.stop()

    def _done(self, rid, err):
        if rid != self.rid:
            return
        self.rid = None
        self._ended = err or ""
        if not self._tw.isActive():
            self._tw.start()            # finisce di "scrivere" quello che manca, poi chiude

    def _finish(self):
        self._tw.stop()
        self._eta_t.stop()
        err, self._ended = self._ended, None
        self.b_send.set_icon("send")
        self.b_send.set_pulse(False)
        self.b_send.setToolTip("Invia (Invio)")
        last = self.cur["messages"][-1] if self.cur["messages"] else {}
        sources = last.get("web") if last.get("role") == "user" else None
        if self.bubble:
            if err and not self.answer:
                self.bubble.set_error(f"Non sono riuscita a rispondere: {err}")
            elif not self.answer.strip():
                self.bubble.set_error("Risposta vuota dal modello: riformula la domanda o premi ↻ per riprovare.")
            else:
                self.bubble.set_text(self.answer, final=True)
                extra = self._speed_html()
                if sources:
                    extra = self._sources_html(sources) + "<br>" + extra
                self.bubble.set_extra(extra)
        if self.answer.strip():
            msg = {"role": "assistant", "text": self.answer}
            if sources:
                msg["sources"] = [{"title": s["title"], "url": s["url"]} for s in sources]
            self.cur["messages"].append(msg)
            self.cur["time"] = time.time()
            _save(self.chats)
        self.bubble = None
        self.answer = ""
        self.shown = 0
        self._update_ctx()

    @staticmethod
    def _sources_html(sources) -> str:
        import html as _h
        links = [f'<a href="{_h.escape(s["url"])}" style="color:{theme.accent};">[{i}] '
                 f'{_h.escape((s.get("title") or s["url"])[:60])}</a>' for i, s in enumerate(sources[:6], 1)]
        return "Fonti: " + " &nbsp; ".join(links)

    def _stop_answer(self, drop=False):
        self._eta_t.stop()
        if self._searching:
            self._searching = 0
        if self._queued:
            self._queued = False
        rid = self.rid
        if rid is not None:
            getattr(self, "_asked", None) and self._asked.cancel(rid)   # chiude lo stream all'istante
        self.rid = None            # da qui ignoriamo token/fine in ritardo di questa risposta
        self._tw.stop()
        if drop:
            self._ended = None
            self.answer = ""
            self.shown = 0
            self.bubble = None
            self.b_send.set_icon("send")
            self.b_send.set_pulse(False)
            return
        # stop normale: finalizza SUBITO ciò che c'è, senza aspettare lo stream né la macchina da scrivere
        if self.answer.strip():
            self.shown = len(self.answer)
            self._ended = ""
            self._finish()                     # mostra tutto il testo attuale e rimette "invia"
        elif self.bubble is not None:
            self.bubble.set_error("Fermata")
            self.bubble = None
        self.b_send.set_icon("send")
        self.b_send.set_pulse(False)

    def continue_reply(self):
        """Riprende una risposta che si è interrotta, chiedendo al modello di continuare."""
        if self._busy() or not self.cur["messages"]:
            return
        if self.cur["messages"][-1]["role"] != "assistant":
            return
        text = "Continua la risposta precedente da dove si è interrotta, senza ripetere quello che hai già scritto."
        c = self.cur
        c["messages"].append({"role": "user", "text": text, "images": []})
        c["time"] = time.time()
        _save(self.chats)
        self._update_ctx()
        self._hide_old_tools()
        self._add_bubble("user", text, last=True)
        self._ask()

    def regenerate(self):
        """Rifà l'ultima risposta."""
        if self._busy() or not self.cur["messages"]:
            return
        if self.cur["messages"][-1]["role"] == "assistant":
            self.cur["messages"].pop()
            _save(self.chats)
        for i in reversed(range(self.msgs.count())):
            w = self.msgs.itemAt(i).widget()
            if isinstance(w, Bubble):
                if w.role == "assistant":
                    w.deleteLater()
                break
        self.bubble = None
        QTimer.singleShot(0, self, self._ask)

    def edit_last(self):
        """Riporta l'ultima domanda nella casella (con foto e file) per cambiarla e rimandarla."""
        if self._busy() or not self.cur["messages"]:
            return
        msgs = self.cur["messages"]
        while msgs and msgs[-1]["role"] == "assistant":
            msgs.pop()
        if not msgs:
            return
        q = msgs.pop()
        _save(self.chats)
        self._clear_view()
        self._render_all()
        if not msgs:
            self._welcome()
        self.input.setPlainText(q.get("text", ""))
        self.pending_imgs = [p for p in q.get("images", []) if Path(p).exists()]
        self.pending_files = list(q.get("files", []))
        self._show_attachments()
        self.input.setFocus()

    def refresh(self):
        self._fill_list()
