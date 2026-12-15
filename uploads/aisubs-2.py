"""Sottotitoli AI: Whisper (whisper.cpp) ascolta il film e scrive i sottotitoli, tutto sul PC.

- Motore: whisper-cli.exe ufficiale di whisper.cpp (versione CUDA per le GPU NVIDIA: veloce; altrimenti CPU).
- Modelli (scaricati una volta sola, alla prima richiesta):
    · large-v3-turbo (q5_0, ~550 MB): trascrive nella lingua originale, la qualità migliore;
    · medium (q5_0, ~515 MB): serve solo per "traduci in inglese" (turbo non sa tradurre).
  + Silero VAD (~1 MB): ascolta solo dove si parla → niente frasi inventate su musica e silenzi.
- Il film viene diviso in pezzi da 5 minuti: dopo il primo pezzo i sottotitoli compaiono già nel player e
  si allungano mentre l'AI va avanti. Priorità bassa: il film non scatta.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

from PySide6.QtCore import QObject, Signal

from .config import DATA, tool

WDIR = DATA / "whisper"
HF = "https://huggingface.co/"
MODELS = {
    "turbo": ("ggml-large-v3-turbo-q5_0.bin", HF + "ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
              574_041_195),
    "medium": ("ggml-medium-q5_0.bin", HF + "ggerganov/whisper.cpp/resolve/main/ggml-medium-q5_0.bin", 539_212_467),
    "vad": ("ggml-silero-v5.1.2.bin", HF + "ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin", 885_098),
}
REPO = "ggml-org/whisper.cpp"
CHUNK = 300.0                    # secondi per pezzo
NOWIN = 0x08000000 if sys.platform == "win32" else 0
LOWPRIO = 0x00004000 if sys.platform == "win32" else 0

LANG_NAMES = {"en": "Inglese", "it": "Italiano", "ml": "Malayalam", "hi": "Hindi", "ta": "Tamil", "te": "Telugu",
              "es": "Spagnolo", "fr": "Francese", "de": "Tedesco", "ja": "Giapponese", "ko": "Coreano",
              "pt": "Portoghese", "ru": "Russo", "zh": "Cinese", "ar": "Arabo"}


class Cancelled(Exception):
    pass


def cli_path() -> Path | None:
    if not WDIR.is_dir():
        return None
    for name in ("whisper-cli.exe", "whisper-cli", "main.exe"):
        try:
            for p in WDIR.rglob(name):
                return p
        except OSError:
            continue
    return None


def model_path(kind: str) -> Path:
    return WDIR / MODELS[kind][0]


def ready(kind: str) -> bool:
    info = MODELS.get(kind)
    if info is None or cli_path() is None:
        return False
    try:
        mp = model_path(kind)
        return mp.exists() and mp.stat().st_size >= info[2] * 0.98 and model_path("vad").exists()
    except OSError:
        return False


def download_size(kind: str, gpu: bool) -> int:
    """MB ancora da scaricare (motore + modello), per avvisare prima."""
    info = MODELS.get(kind)
    if info is None:
        return 0
    mb = 0
    if cli_path() is None:
        mb += 750 if gpu else 10
    try:
        mp = model_path(kind)
        if not mp.exists() or mp.stat().st_size < info[2] * 0.98:
            mb += info[2] // 1_000_000
    except OSError:
        mb += info[2] // 1_000_000
    return mb


def _download(url: str, dest: Path, progress, cancel):
    """Scarica su disco a pezzi (niente file da 500 MB in memoria), riprende se interrotto."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    have = part.stat().st_size if part.exists() else 0
    headers = {"User-Agent": "NOVA"}
    if have:
        headers["Range"] = f"bytes={have}-"
    req = urllib.request.Request(url, headers=headers)
    try:
        r = urllib.request.urlopen(req, timeout=60)
    except urllib.error.HTTPError as e:
        if e.code == 416 and have:            # ripresa oltre la fine: il file .part è già completo
            os.replace(part, dest)
            return
        raise RuntimeError(f"scaricamento non riuscito (HTTP {e.code}): {url.rsplit('/', 1)[-1]}") from e
    except (urllib.error.URLError, OSError) as e:
        raise RuntimeError(f"scaricamento non riuscito: {e}") from e
    with r:
        if have and r.status != 206:          # il server non riprende: si ricomincia
            have = 0
        total = int(r.headers.get("Content-Length") or 0) + have
        with open(part, "ab" if have else "wb") as f:
            done = have
            last = 0.0
            while True:
                if cancel():
                    raise Cancelled()
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total and time.time() - last > 0.25:
                    last = time.time()
                    progress(done / total)
    os.replace(part, dest)


def _gpu_nvidia() -> bool:
    try:
        from . import winutil
        return "NVIDIA" in (winutil.discrete_gpu_name() or "").upper()
    except Exception:
        return False


def ensure(kind: str, progress, cancel):
    """Motore + modello + VAD. progress(testo, frazione 0-1)."""
    WDIR.mkdir(parents=True, exist_ok=True)
    if cli_path() is None:
        from .deps import release_assets
        gpu = _gpu_nvidia()
        assets = release_assets(REPO)
        names = {a["name"]: a for a in assets}
        pick = None
        if gpu:
            cu = sorted((n for n in names if re.match(r"whisper-cublas-12[\d.]*-bin-x64\.zip$", n)), reverse=True)
            pick = names[cu[0]] if cu else None
        pick = pick or names.get("whisper-bin-x64.zip")
        if not pick:
            raise RuntimeError("pacchetto whisper.cpp per Windows non trovato")
        z = WDIR / pick["name"]
        _download(pick["browser_download_url"], z, lambda f: progress("Scarico il motore AI (una volta sola)", f),
                  cancel)
        progress("Preparo il motore AI", 1.0)
        dest = WDIR / "bin"
        shutil.rmtree(dest, ignore_errors=True)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(dest)
        z.unlink(missing_ok=True)
        if cli_path() is None:
            raise RuntimeError("whisper-cli non trovato nel pacchetto")
    for k in (kind, "vad"):
        name, url, size = MODELS[k]
        mp = WDIR / name
        if not mp.exists() or mp.stat().st_size < size * 0.98:
            label = "Scarico il modello AI (una volta sola)" if k != "vad" else "Scarico il rilevatore di voce"
            _download(url, mp, lambda f, label=label: progress(label, f), cancel)


# ---------------------------------------------------------------- SRT
_T = re.compile(r"(\d+):(\d{2}):(\d{2})[,.](\d{3})")


def _sec(m) -> float:
    h, mi, s, ms = (int(x) for x in m.groups())
    return h * 3600 + mi * 60 + s + ms / 1000


def _fmt(t: float) -> str:
    ms = int(round(max(0.0, t) * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


# frasi che Whisper "inventa" su musica o silenzio
_JUNK = re.compile(r"(?i)^\W*(\[.*\]|\(.*\)|♪+|thank(s| you) for watching.*|subtitles by.*|sottotitoli (creati|a cura).*"
                   r"|amara\.org.*|please subscribe.*)\W*$")


def read_srt(path: Path, offset: float) -> list[tuple[float, float, str]]:
    try:
        text = path.read_text("utf-8", errors="replace")
    except OSError:
        return []
    out = []
    for block in re.split(r"\r?\n\s*\r?\n", text):
        lines = block.strip().splitlines()
        for i, line in enumerate(lines):
            if "-->" in line:
                a, b = _T.search(line.split("-->")[0]), _T.search(line.split("-->")[1])
                body = " ".join(x.strip() for x in lines[i + 1:]).strip()
                if a and b and body and not _JUNK.match(body):
                    out.append((_sec(a) + offset, _sec(b) + offset, body))
                break
    return out


def write_srt(path: Path, cues):
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for i, (a, b, t) in enumerate(cues, 1):
            f.write(f"{i}\n{_fmt(a)} --> {_fmt(b)}\n{t}\n\n")
    os.replace(tmp, path)


# ---------------------------------------------------------------- lavoro
class AiSubsJob(QObject):
    """Un film alla volta. Segnali verso il player (thread → interfaccia)."""
    progress = Signal(str, float)          # testo, 0-1
    partial = Signal(str)                  # file .srt aggiornato (si può già caricare)
    done = Signal(str, str)                # file .srt, lingua rilevata
    failed = Signal(str)

    def __init__(self, src: str, audio_index: int, duration: float, out: Path, translate=False):
        super().__init__()
        self.src, self.aidx, self.dur, self.out = src, audio_index, max(1.0, duration), out
        self.translate = translate
        self.kind = "medium" if translate else "turbo"
        self._cancel = False
        self._procs: list = []

    def cancel(self):
        self._cancel = True
        for p in list(self._procs):
            try:
                p.kill()
                p.wait(timeout=2)          # niente processi zombie né handle aperti
            except Exception:
                pass

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def _check(self):
        if self._cancel:
            raise Cancelled()

    def _proc(self, cmd, **kw):
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NOWIN | LOWPRIO,
                             **kw)
        self._procs.append(p)
        return p

    def _run(self):
        try:
            ensure(self.kind, lambda t, f: self.progress.emit(t, f), lambda: self._cancel)
            self._check()
            cues: list = []
            lang = ""
            n = int((self.dur + CHUNK - 1) // CHUNK)
            tmp = Path(tempfile.mkdtemp(prefix="nova_ai_"))
            cli = str(cli_path())
            try:
                for i in range(n):
                    self._check()
                    start = i * CHUNK
                    wav = tmp / f"c{i}.wav"
                    # audio del pezzo: 16 kHz mono (quello che vuole Whisper), con 1 s di margine per le parole a cavallo
                    pad = 1.0 if i else 0.0
                    p = self._proc([tool("ffmpeg"), "-v", "error", "-nostdin", "-y", "-ss", f"{max(0, start - pad):.2f}",
                                    "-t", f"{CHUNK + pad:.2f}", "-i", self.src, "-map", f"0:a:{self.aidx}", "-ac", "1",
                                    "-ar", "16000", "-c:a", "pcm_s16le", str(wav)])
                    p.communicate()
                    self._check()
                    if not wav.exists() or wav.stat().st_size < 4000:
                        break                        # fine dell'audio
                    base = tmp / f"c{i}"
                    cmd = [cli, "-m", str(model_path(self.kind)), "-f", str(wav), "-osrt", "-of", str(base),
                           "-l", "auto", "-pp", "-ml", "64", "-sow", "-sns",
                           "--vad", "-vm", str(model_path("vad"))]
                    if self.translate:
                        cmd.append("-tr")
                    # NB: stdout va a DEVNULL — non lo leggiamo mai e se resta su PIPE il buffer
                    # da 64KB si riempie e whisper-cli si blocca per sempre sui film lunghi.
                    p = self._proc(cmd, cwd=str(Path(cli).parent), stdout=subprocess.DEVNULL)
                    err = b""
                    for line in iter(p.stderr.readline, b""):
                        err += line
                        m = re.search(rb"progress =\s*(\d+)%", line)
                        if m:
                            f = (i + int(m.group(1)) / 100) / n
                            self.progress.emit("Sottotitoli AI", f)
                        m = re.search(rb"auto-detected language:\s*(\w+)", line)
                        if m and not lang:
                            lang = m.group(1).decode()
                    p.wait()
                    self._check()
                    if p.returncode != 0 and not (base.with_suffix(".srt")).exists():
                        msg = err.decode("utf-8", "replace").strip().splitlines()
                        raise RuntimeError((msg[-1] if msg else f"errore {p.returncode}")[:160])
                    new = read_srt(base.with_suffix(".srt"), start - pad)
                    if pad:
                        new = [c for c in new if c[1] > start + 0.2]      # il margine l'aveva già il pezzo prima
                    cues += new
                    self.progress.emit("Sottotitoli AI", (i + 1) / n)
                    if cues:
                        write_srt(self.out, cues)
                        self.partial.emit(str(self.out))
                    wav.unlink(missing_ok=True)
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
            if not cues:
                self.failed.emit("non ho sentito parlare in questo film")
                return
            write_srt(self.out, cues)
            self.done.emit(str(self.out), "en" if self.translate else lang)
        except Cancelled:
            self.failed.emit("")
        except Exception as e:
            self.failed.emit(str(e)[:200])


def output_path(src: str, translate: bool) -> Path:
    from .ai import subs_dir_for
    tag = "ai.en" if translate else "ai"
    return subs_dir_for(src) / f"{Path(src).stem}.{tag}.srt"

