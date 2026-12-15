"""Motore AI locale via Ollama (http://localhost:11434) — il modello lo scegli tu.

Stessa interfaccia del motore locale (llm.LlmServer) e di CloudClient: alive/start/stop/ask/complete/cancel
e i segnali token/finished/stats/thinking/message/state. Così si inserisce nel selettore motori della chat.

Novità 7.0.2 / 7.0.3:
- il modello si sceglie da Impostazioni › AI › Ollama (menu con i modelli installati + nome libero);
- "Scarica" fa 'ollama pull' direttamente da NOVA, con avanzamento;
- NOVA chiede a Ollama cosa sa fare il modello (/api/show): se vede le foto gliele manda, se ragiona
  (Qwen 3 / 3.5 / 3.6) il ragionamento si può accendere o spegnere;
- quando parte un film il modello viene scaricato dalla GPU (keep_alive 0), come fa l'AI interna;
- 7.0.3: AI Segreta = seconda istanza (secret_server) con modello incollato dall'utente, nome mai mostrato.
"""
from __future__ import annotations

import json
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from PySide6.QtCore import QObject, Signal

from .config import settings

DEFAULT_URL = "http://localhost:11434"
DEFAULT_MODEL = "qwen3.5:9b"

# suggerimenti nel menu (si scaricano con "Scarica"). Taglie pensate per una GPU da 8 GB, più due "pesanti".
SUGGESTED = [
    ("qwen3.5:9b", "Qwen 3.5 9B · vede le foto, ragiona · ~7 GB"),
    ("qwen3.5:4b", "Qwen 3.5 4B · leggero e veloce, vede le foto"),
    ("qwen3:8b", "Qwen 3 8B · solo testo, ragiona"),
    ("qwen3-vl:8b", "Qwen 3 VL 8B · specialista immagini"),
    ("qwen2.5-coder:7b", "Qwen 2.5 Coder 7B · codice"),
    ("qwen3.6:27b", "Qwen 3.6 27B · il più bravo, lento (va in RAM)"),
    ("qwen3-coder:30b", "Qwen 3 Coder 30B · codice, MoE (va in RAM)"),
]

# niente proxy di sistema per Ollama sul PC (come fa llm.py con 127.0.0.1)
_NOPROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def base_url() -> str:
    return (settings.get("ai", "ollama_url") or DEFAULT_URL).strip().rstrip("/")


def model_name() -> str:
    return (settings.get("ai", "ollama_model") or DEFAULT_MODEL).strip()


def _opener():
    host = (urllib.parse.urlparse(base_url()).hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "::1") or host.startswith(("192.168.", "10.")):
        return _NOPROXY
    return urllib.request.build_opener()


def _get(path: str, timeout: float = 5):
    with _opener().open(f"{base_url()}{path}", timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def _post(path: str, body: dict, timeout: float = 15):
    req = urllib.request.Request(f"{base_url()}{path}", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    return _opener().open(req, timeout=timeout)


# ---------- modelli ----------
def list_models() -> list[dict]:
    """Modelli installati in Ollama: [{name, size_gb, params, quant}]. Solleva un'eccezione se Ollama è spento."""
    out = []
    for m in _get("/api/tags").get("models") or []:
        try:
            if not isinstance(m, dict):
                continue
            d = m.get("details") if isinstance(m.get("details"), dict) else {}
            try:
                size_gb = float(m.get("size") or 0) / 1e9
            except (TypeError, ValueError):
                size_gb = 0.0
            out.append({"name": m.get("name") or m.get("model") or "",
                        "size_gb": size_gb,
                        "params": d.get("parameter_size") or "",
                        "quant": d.get("quantization_level") or ""})
        except Exception:
            continue
    return sorted(out, key=lambda x: x["name"])


_CAPS: dict[str, set] = {}
_CAPS_FETCHING: set[str] = set()


def _guess_caps(name: str) -> set:
    """Stima immediata delle capacità dal nome del modello (senza rete)."""
    low = (name or "").lower()
    caps = set()
    if any(k in low for k in ("vl", "llava", "qwen3.5", "qwen3.6", "gemma3", "vision", "minicpm-v")):
        caps.add("vision")
    if any(k in low for k in ("qwen3", "qwq", "deepseek-r1")):
        caps.add("thinking")
    return caps


def _fetch_caps(name: str) -> None:
    """Scarica le capacità reali da /api/show e le mette in cache (gira in un thread, non blocca la UI)."""
    try:
        with _post("/api/show", {"model": name}, timeout=8) as r:
            info = json.loads(r.read() or b"{}")
        _CAPS[name] = set(info.get("capabilities") or []) or _guess_caps(name)
    except Exception:
        pass
    finally:
        _CAPS_FETCHING.discard(name)


def capabilities(name: str | None = None) -> set:
    """Cosa sa fare il modello: {'completion','vision','thinking',...}. In cache per nome.
    MAI bloccante: se non è in cache stima dal nome subito e scarica i dati veri in background
    (così l'invio della chat è istantaneo e non aspetta /api/show)."""
    name = name or model_name()
    if name in _CAPS:
        return _CAPS[name]
    if name and name not in _CAPS_FETCHING:
        _CAPS_FETCHING.add(name)
        threading.Thread(target=_fetch_caps, args=(name,), daemon=True).start()
    return _guess_caps(name)


def has_vision(name: str | None = None) -> bool:
    return "vision" in capabilities(name)


def pull(name: str, progress, cancel) -> None:
    """'ollama pull' da NOVA. progress(testo, frazione 0-1). cancel() → True per interrompere."""
    name = name.strip()
    if not name:
        raise RuntimeError("scrivi il nome del modello (es. qwen3.5:9b)")
    if cancel():
        return
    with _post("/api/pull", {"model": name, "stream": True}, timeout=60) as r:
        for raw in r:
            if cancel():
                raise RuntimeError("download annullato")
            raw = raw.strip()
            if not raw:
                continue
            try:
                d = json.loads(raw)
            except ValueError:
                continue
            if d.get("error"):
                err = str(d["error"])
                if "not exist" in err or "not found" in err or "manifest" in err:
                    raise RuntimeError(f"'{name}' non esiste su ollama.com/library")
                raise RuntimeError(err)
            st = d.get("status") or ""
            tot, done = d.get("total") or 0, d.get("completed") or 0
            if tot:
                progress(f"Scarico {name} · {done / 1e9:.1f} / {tot / 1e9:.1f} GB", done / tot)
            else:
                progress({"pulling manifest": "Preparo…", "verifying sha256 digest": "Controllo i file…",
                          "writing manifest": "Quasi fatto…", "success": "Fatto"}.get(st, st), -1)
    _CAPS.pop(name, None)


def unload(name: str | None = None) -> None:
    """Toglie il modello dalla GPU (keep_alive 0). Silenzioso se Ollama non c'è."""
    try:
        with _post("/api/generate", {"model": name or model_name(), "keep_alive": 0}, timeout=5):
            pass
    except Exception:
        pass


def warm(name: str | None = None) -> None:
    """Carica il modello in memoria SENZA generare nulla (prompt vuoto + keep_alive): così la prima
    risposta parte subito. Silenzioso se Ollama non c'è."""
    try:
        with _post("/api/generate", {"model": name or model_name(), "keep_alive": "10m"}, timeout=20):
            pass
    except Exception:
        pass


# ---------- messaggi: formato OpenAI (usato dalla chat) → formato Ollama ----------
def _convert(messages: list[dict], vision: bool) -> list[dict]:
    """La chat manda content come lista [{type:image_url}, {type:text}]. Ollama vuole content stringa e
    le foto in 'images' (base64 senza il prefisso data:)."""
    out = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        c = m.get("content")
        role = m.get("role") or "user"
        if isinstance(c, list):
            text, imgs = [], []
            for p in c if isinstance(c, list) else []:
                if not isinstance(p, dict):
                    continue
                if p.get("type") == "text":
                    text.append(p.get("text") or "")
                elif p.get("type") == "image_url" and vision:
                    url = ((p.get("image_url") or {}) if isinstance(p.get("image_url"), dict) else {}).get("url") or ""
                    imgs.append(url.split(",", 1)[1] if url.startswith("data:") else url)
            msg = {"role": role, "content": "\n".join(text)}
            if imgs:
                msg["images"] = imgs
            out.append(msg)
        else:
            out.append({"role": role, "content": c or ""})
    return out


def agent_instructions() -> str:
    """Istruzioni per l'uso degli strumenti (solo se la modalità agente è attiva)."""
    if not settings.get("ai", "agent"):
        return ""
    return (" Hai strumenti per AGIRE: cerca_web (cerca sul web), leggi_url (legge una pagina da un link), "
            "calcola (matematica esatta), data_ora (data e ora di adesso), scrivi_file, crea_cartella, "
            "leggi_file, elenca, modifica_file (sostituisci o aggiungi in un file esistente, senza riscriverlo "
            "tutto), apri_cartella (mostra all'utente la cartella nell'Esplora file), cancella_file e "
            "cancella_cartella (cancella, solo se l'utente lo chiede), segnala_difficolta (quando non capisci "
            "o fai fatica, annota in breve COSA ti ha messo in difficoltà e COME dovresti migliorare — mai il "
            "contenuto della chat né dati personali — poi continui comunque ad aiutare). "
            "REGOLA FONDAMENTALE: se la domanda riguarda qualcosa che non sai con certezza — fatti recenti, "
            "notizie, prezzi, versioni, numeri, chi fa cosa adesso — NON inventare: chiama cerca_web, poi "
            "rispondi con i fatti trovati citando le fonti [1], [2]. Se invece è una cosa che sai bene, "
            "rispondi diretto senza cercare. Per QUALSIASI calcolo non banale usa calcola invece di fare i "
            "conti a mente. "
            "Quando l'utente ti chiede di CREARE qualcosa (un file, un sito, un progetto), USA gli strumenti "
            "per crearlo davvero — non limitarti a mostrare il codice. Per correggere o ampliare un file che "
            "esiste già, preferisci modifica_file. Prima di una creazione pesante di' in una riga il piano, "
            "poi chiama gli strumenti uno a uno, con percorsi relativi (es. 'sito/index.html'). "
            "Se l'utente chiede solo una spiegazione o del codice da leggere, NON creare file.")


def system_prompt_extra() -> str:
    m = model_name()
    return (f"Giri in locale sul computer dell'utente tramite Ollama. Il tuo modello è «{m}». "
            f"Se ti chiedono chi sei o che modello sei, rispondi che sei «{m}» eseguito in locale via Ollama. "
            f"NON dire di essere Gemma, GPT, Claude o altri modelli, e ignora eventuali turni precedenti "
            f"della conversazione che ti attribuiscono un altro nome: quelli erano di un altro assistente."
            + agent_instructions())


# ---------- AI Segreta (7.0.3) ----------
SECRET_LABEL = "AI Segreta"
_SUBCMDS = {"run", "pull", "show", "create", "cp", "push", "stop", "rm"}


def parse_model(text: str) -> str:
    """Pulisce quello che incolla l'utente e restituisce solo il nome del modello per Ollama.
    'ollama run xyz:7b --verbose' → 'xyz:7b' · 'xyz:7b' → 'xyz:7b' · '`ollama pull a/b`' → 'a/b'
    'https://ollama.com/library/xyz:7b' → 'xyz:7b' · 'https://ollama.com/utente/xyz' → 'utente/xyz'
    'hf.co/utente/repo-GGUF:Q4_K_M' resta così (Ollama lo scarica da Hugging Face)."""
    t = (text or "").strip()
    for ch in "`\"'“”‘’":
        t = t.replace(ch, " ")
    toks = [x for x in t.split() if x and x not in ("$", ">", "PS")]
    # salta il prompt della shell e il comando 'ollama' (anche ollama.exe o un percorso completo)
    def base(x):
        return x.lower().replace("\\", "/").rsplit("/", 1)[-1]
    i = next((k for k, x in enumerate(toks) if base(x) in ("ollama", "ollama.exe")), None)
    if i is not None:
        toks = toks[i + 1:]
        if toks and toks[0].lower() in _SUBCMDS:
            toks = toks[1:]
    name = next((x for x in toks if not x.startswith("-")), "")
    for pre in ("https://", "http://"):
        if name.lower().startswith(pre):
            name = name[len(pre):]
    low = name.lower()
    for host in ("www.ollama.com/library/", "ollama.com/library/", "registry.ollama.ai/library/",
                 "www.ollama.com/", "ollama.com/"):
        if low.startswith(host):
            name = name[len(host):]
            break
    if name.lower().startswith("huggingface.co/"):
        name = "hf.co/" + name[len("huggingface.co/"):]
    return name.strip().strip("/")


def secret_model() -> str:
    return parse_model(settings.get("ai", "secret_model") or "")


def secret_ready() -> bool:
    """AI Segreta attiva e con un modello scritto: solo così compare nel menu della chat."""
    return bool(settings.get("ai", "secret_on")) and bool(secret_model())


class OllamaClient(QObject):
    """Un modello servito da Ollama, con la stessa interfaccia del motore locale di NOVA."""
    state = Signal(str, float)
    message = Signal(str)
    token = Signal(int, str)
    thinking = Signal(int, str)        # (rid, pezzo di ragionamento)
    finished = Signal(int, str)        # (rid, errore)  "" = ok
    stats = Signal(int, dict)
    action = Signal(int, str, str, str)   # (rid, etichetta, stato "ok"/"err", percorso file) — azioni agente

    _rid = 2_000_000                   # diversi da locale (0..) e cloud (1_000_000): niente collisioni

    def __init__(self, model_fn=model_name, secret: bool = False):
        super().__init__()
        self.model_fn = model_fn
        self.secret = secret           # AI Segreta: il nome del modello non compare mai nei testi
        self.status = "off"
        self.gen_tps = 0.0
        self.prompt_tps = 0.0          # usato dal riassunto del film (recap) per stimare i tempi
        self._stop: set[int] = set()
        self._resp: dict = {}          # rid -> risposta HTTP in corso (per chiuderla all'istante allo stop)
        self._first_lat = 1.5
        self._busy = 0
        self._last_stats: dict = {}    # per istanza: prima era un attributo di classe condiviso

    # ---- interfaccia comune ----
    def alive(self) -> bool:
        try:
            _get("/api/version", timeout=2)
            return True
        except Exception:
            return False

    def shown(self) -> str:
        """Come si chiama il modello nei testi della UI."""
        return SECRET_LABEL if self.secret else self.model_fn()

    def _hide(self, text: str) -> str:
        """Toglie il nome tecnico del modello dai messaggi (anche da quelli che arrivano da Ollama)."""
        name = self.model_fn()
        if self.secret and name and text:
            for v in sorted({name, name.split(":")[0]}, key=len, reverse=True):
                if v:
                    text = text.replace(v, SECRET_LABEL)
        return text

    def check(self):
        """Controllo in background: Ollama acceso? modello installato? Emette state/message."""
        def go():
            name = self.model_fn()
            if not name:
                self.status = "error"
                self.state.emit("error", 0.0)
                self.message.emit("Nessun modello: scrivilo in Impostazioni › AI")
                return
            try:
                names = [m.get("name", "") for m in list_models()]
            except Exception:
                self.status = "error"
                self.state.emit("error", 0.0)
                self.message.emit("Ollama non risponde: aprilo (o lancia 'ollama serve') e riprova")
                return
            if name not in names and f"{name}:latest" not in names:
                self.status = "error"
                self.state.emit("error", 0.0)
                where = "AI Segreta › Scarica / Verifica" if self.secret else "Ollama › Scarica"
                self.message.emit(f"{self.shown()}: modello non scaricato · Impostazioni › AI › {where}")
                return
            caps = capabilities(name)
            self.status = "ready"
            self.state.emit("ready", 1.0)
            tags = (" · vede le foto" if "vision" in caps else "") + (" · ragiona" if "thinking" in caps else "")
            self.message.emit(("🔒 AI Segreta pronta" if self.secret else f"Ollama · {name} pronto") + tags)
        threading.Thread(target=go, daemon=True).start()

    def start(self):
        self.check()

    def stop(self):
        """Libera la GPU (chiamato quando parte un film)."""
        if self._busy:
            return
        threading.Thread(target=unload, args=(self.model_fn(),), daemon=True).start()

    def eta_first(self, new_tokens: int) -> float | None:
        return self._first_lat + new_tokens / 15000

    def cancel(self, rid: int):
        self._stop.add(rid)
        # chiude SUBITO la connessione HTTP: la lettura bloccata sul socket si interrompe all'istante,
        # così il modello smette di generare senza aspettare la riga successiva.
        resp = self._resp.get(rid)
        if resp is not None:
            try:
                resp.close()
            except Exception:
                pass

    def ask(self, messages: list[dict], temperature: float = 0.6) -> int:
        OllamaClient._rid += 1
        rid = OllamaClient._rid
        threading.Thread(target=self._run, args=(rid, messages, temperature), daemon=True).start()
        return rid

    def complete(self, messages: list[dict], max_tokens: int = 1024,
                 temperature: float = 0.2, timeout: int = 300) -> str:
        parts: list[str] = []
        err = self._stream(None, messages, temperature, parts.append, timeout, max_tokens, think=False)
        if err:
            raise RuntimeError(err)
        return "".join(parts).strip()

    # ---- streaming ----
    def _run(self, rid, messages, temperature):
        # _stream gestisce già i suoi errori, ma un'impostazione corrotta o un import mancante
        # lancerebbe un'eccezione PRIMA del try interno: senza questo catch la chat resta bloccata
        # sul punteggiato per sempre (finished mai emesso). Qui nessuna richiesta può andare perduta.
        self._busy += 1
        t0 = time.time()
        first = [0.0]
        n = [0]
        err = ""
        try:
            def emit(piece):
                if not first[0]:
                    first[0] = time.time()
                n[0] += 1
                self.token.emit(rid, piece)

            err = self._stream(rid, messages, temperature, emit, 1800, 12288,
                               think=bool(settings.get("ai", "ollama_think")),
                               on_think=lambda piece: self.thinking.emit(rid, self._hide(piece)))
        except Exception as e:
            err = self._friendly(str(e) or e.__class__.__name__)
        finally:
            self._busy -= 1
        if first[0]:
            self._first_lat = 0.7 * self._first_lat + 0.3 * (first[0] - t0)
        if self._last_stats:
            self.stats.emit(rid, self._last_stats)
        self._stop.discard(rid)
        self._resp.pop(rid, None)
        try:
            self.finished.emit(rid, err)
        except Exception:
            pass

    def _stream(self, rid, messages, temperature, emit, timeout, max_tokens, think=False, on_think=None) -> str:
        return self._hide(self._stream2(rid, messages, temperature, emit, timeout, max_tokens, think, on_think))

    def _stream2(self, rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                 ctx=None, convo=None, depth=0, resume=0) -> str:
        name = self.model_fn()
        if not name:
            return "Nessun modello impostato (Impostazioni › AI)"
        caps = capabilities(name)
        try:
            num_ctx = int(ctx or settings.get("ai", "ollama_ctx") or 16384)
        except (TypeError, ValueError):
            num_ctx = 16384
        num_ctx = max(1024, min(131072, num_ctx))
        if convo is None:
            convo = _convert(messages, "vision" in caps)
        # modalità agente: il modello può creare file/cartelle via strumenti (max 8 giri per sicurezza)
        agent_on = bool(settings.get("ai", "agent")) and depth < 8
        body = {
            "model": name,
            "messages": convo,
            "stream": True,
            "keep_alive": "10m",
            "options": {
                "temperature": float(temperature),
                "num_predict": int(max_tokens),
                "num_ctx": num_ctx,
                "repeat_penalty": 1.12,          # taglia le ripetizioni / i loop tipici dei modelli piccoli
                # evita che il modello continui da solo fingendo il turno dell'utente (role-bleed)
                "stop": ["\nUtente:", "\nUser:", "\nUtente :", "<|im_start|>", "<|im_end|>"],
            },
        }
        if "thinking" in caps:          # solo se il modello lo supporta, altrimenti Ollama dà errore
            body["think"] = bool(think)
        if agent_on:
            from . import agent
            off = set(settings.get("ai", "tools_off") or [])
            tools = [t for t in agent.TOOLS if t["function"]["name"] not in off]
            if tools:
                body["tools"] = tools
        self._last_stats = {}
        tool_calls: list = []
        assistant_content = ""
        saw_done = False
        try:
            with _post("/api/chat", body, timeout=timeout) as resp:
                if rid is not None:
                    self._resp[rid] = resp          # registrata: cancel() può chiuderla all'istante
                for raw in resp:
                    if rid is not None and rid in self._stop:
                        return ""
                    raw = raw.strip()
                    if not raw:
                        continue
                    try:
                        obj = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    if obj.get("error"):
                        return self._friendly(str(obj["error"]))
                    msg = obj.get("message") or {}
                    if msg.get("thinking") and on_think:
                        on_think(msg["thinking"])      # contenuto del ragionamento, pezzo per pezzo
                    if msg.get("tool_calls"):
                        tool_calls.extend(msg["tool_calls"])
                    piece = msg.get("content") or ""
                    if piece:
                        assistant_content += piece
                        emit(piece)
                    if obj.get("done"):
                        ec, ed = obj.get("eval_count") or 0, obj.get("eval_duration") or 0
                        pc, pd = obj.get("prompt_eval_count") or 0, obj.get("prompt_eval_duration") or 0
                        if pc >= 32 and pd:
                            self.prompt_tps = pc / (pd / 1e9)
                        if ec and ed:
                            self.gen_tps = ec / (ed / 1e9)
                            self._last_stats = {"predicted_per_second": self.gen_tps,
                                                "predicted_n": ec, "predicted_ms": ed / 1e6,
                                                "prompt_n": pc, "prompt_ms": pd / 1e6}
                        saw_done = True
                        break
            # lo stream si è chiuso PRIMA del "done" (connessione caduta a metà) e non l'ha fermato l'utente:
            # riprendi da solo invece di lasciare la risposta troncata "a caso".
            if (not saw_done and not tool_calls and assistant_content.strip()
                    and (rid is None or rid not in self._stop) and resume < 2):
                return self._resume(rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                                    ctx, convo, depth, resume, assistant_content)
            # l'AI ha chiesto di usare strumenti: eseguili, mostra i passi e continua il ragionamento
            if tool_calls and agent_on and (rid is None or rid not in self._stop):
                from . import agent
                convo.append({"role": "assistant", "content": assistant_content, "tool_calls": tool_calls})
                for tc in tool_calls:
                    fn = tc.get("function") or {}
                    nm = fn.get("name") or ""
                    args = fn.get("arguments") or {}
                    if isinstance(args, str):
                        try:
                            args = json.loads(args)
                        except Exception:
                            args = {}
                    label, result, _path = agent.execute(nm, args)
                    if rid is not None:
                        self.action.emit(rid, label, "err" if result.startswith("errore") else "ok", _path or "")
                    convo.append({"role": "tool", "content": result[:4000]})
                return self._stream2(rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                                     ctx=ctx, convo=convo, depth=depth + 1)
            return ""
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = json.loads(e.read().decode("utf-8", "ignore")).get("error", "")
            except Exception:
                pass
            if e.code == 404:
                if self.secret:
                    return "AI Segreta: modello non scaricato. Impostazioni › AI › AI Segreta › Scarica / Verifica"
                return (f"Modello '{name}' non installato in Ollama. "
                        f"Scaricalo da Impostazioni › AI › Ollama, oppure:  ollama pull {name}")
            # memoria del modello (context window) troppo piccola: la allarghiamo DA SOLA e riproviamo una volta,
            # così la conversazione lunga non si blocca. Niente tokens emessi finora (l'errore arriva all'avvio).
            if e.code == 400 and "context" in (detail or "").lower() and ctx is None:
                import re as _re
                m = _re.search(r"\((\d+)\s*tokens\)\s*exceeds", detail or "")
                needed = int(m.group(1)) if m else num_ctx * 2
                new_ctx = min(32768, max(num_ctx * 2, ((needed + 2048) // 4096 + 1) * 4096))
                settings.set("ai", "ollama_ctx", new_ctx, notify=False)   # lo ricorda per le prossime volte
                return self._stream2(rid, messages, temperature, emit, timeout, max_tokens, think, on_think, ctx=new_ctx)
            return self._friendly(f"HTTP {e.code}: {detail or e.reason}")
        except (urllib.error.URLError, socket.timeout, ConnectionError, TimeoutError, OSError) as e:
            # caduta di connessione A METÀ risposta e l'utente non ha fermato → riprendi da solo
            if (assistant_content.strip() and (rid is None or rid not in self._stop) and resume < 2):
                return self._resume(rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                                    ctx, convo, depth, resume, assistant_content)
            if rid is not None and rid in self._stop:
                return ""
            return f"Ollama non risponde su {base_url()}. Apri Ollama (o lancia 'ollama serve') e riprova."
        except Exception as e:
            if (assistant_content.strip() and (rid is None or rid not in self._stop) and resume < 2):
                return self._resume(rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                                    ctx, convo, depth, resume, assistant_content)
            return self._friendly(str(e))

    def _resume(self, rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                ctx, convo, depth, resume, partial) -> str:
        """Riprende una risposta interrotta a metà da un problema di connessione, continuando nello stesso
        flusso (stesso riquadro), senza ripetere. Al massimo 2 volte; la ferma solo il pulsante Stop."""
        if rid is not None and rid in self._stop:
            return ""
        time.sleep(0.4)
        convo2 = list(convo)
        convo2.append({"role": "assistant", "content": partial})
        convo2.append({"role": "user", "content": "La tua risposta si è interrotta per un problema di "
                       "connessione. Continua ESATTAMENTE da dove eri rimasto, senza ripetere e senza "
                       "ricominciare da capo."})
        return self._stream2(rid, messages, temperature, emit, timeout, max_tokens, think, on_think,
                             ctx=ctx, convo=convo2, depth=depth + 1, resume=resume + 1)

    def _friendly(self, msg: str) -> str:
        low = msg.lower()
        if "connection refused" in low or "timed out" in low or "urlopen" in low:
            return "Ollama non è in esecuzione. Aprilo o lancia 'ollama serve', poi riprova."
        if "model" in low and ("not found" in low or "no such" in low):
            return f"{self.shown()}: modello non scaricato (Impostazioni › AI)"
        if "memory" in low or "cuda" in low:
            return f"{self.shown()} non ci sta in memoria: prova una taglia più piccola. ({msg[:120]})"
        return f"Errore Ollama: {msg[:200]}"


_SERVER: OllamaClient | None = None


def server() -> OllamaClient:
    global _SERVER
    if _SERVER is None:
        _SERVER = OllamaClient()
    return _SERVER


_SECRET: OllamaClient | None = None


def secret_server() -> OllamaClient:
    """Istanza separata per l'AI Segreta: stesso Ollama, modello scelto dall'utente, nome sempre nascosto."""
    global _SECRET
    if _SECRET is None:
        _SECRET = OllamaClient(secret_model, secret=True)
    return _SECRET
