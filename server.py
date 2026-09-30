"""Agenten-Server: liefert die Bot-Seite aus, macht aus Ton Text und fragt den Agenten nach einer Aktion.
Starten: ./.venv/bin/uvicorn server:anwendung --port 8000 --reload, dann http://localhost:8000 öffnen.
Ein Agent ist eine Funktion (paket, kontext) -> {"aktion": "chat", "text": ...} | {"aktion": "nichts"}."""

import base64
import json
import threading
import time
from collections import deque
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from konfig import konfig
from llm import MODELL, WHISPER_MODELL, frage_llm, transkribiere
from logbuch import protokolliere, setze_raum

# ─── Feste Werte ─────────────────────────────────────────────

KONTEXT_FENSTER = konfig["kontext_fenster"]      # None = unbegrenzt
SPERRZEIT_SEKUNDEN = konfig["sperrzeit_sekunden"]
MAX_TEXT_LAENGE = konfig["max_text_laenge"]

SCHLUESSELWORT = "assistent"
UNBEKANNT = "Unbekannt"
VORSCHAU_ZEICHEN = 80
VERWORFEN_ZEICHEN = 200

PROMPT_ORDNER = Path("prompts")
PLATZHALTER_BOT_NAME = "{bot_name}"   # steht so in den Prompt-Dateien
MAX_NAME_LAENGE = 60
MAX_SATZ_LAENGE = 2000
MAX_TON_ZEICHEN = 2_000_000           # Base64; ein Satz von 15 Sekunden hat rund 650.000

# Nur diese Dateien liefert der Server aus, nie den ganzen Ordner: dort liegt auch die .env.
SEITEN_DATEIEN = {
    "index.html": "text/html",
    "anzeige.js": "text/javascript",
    "bot.js": "text/javascript",
    "spuren.js": "text/javascript",
    "ton.js": "text/javascript",
    "pcm-wandler.js": "text/javascript",
    "konfig.json": "application/json",
}

# ─── Server + Zustand ────────────────────────────────────────

anwendung = FastAPI()

# Anfragen laufen parallel in mehreren Threads; die Sperre schützt alles Veränderliche hier.
sperre = threading.Lock()

# Was die Bot-Seite zur Laufzeit ändern darf; Startwerte aus konfig.json.
einstellungen = {
    "raum": konfig["raum"],
    "bot_name": konfig["bot_name"],
    "prompt_datei": konfig["prompt_datei"],
}

if not Path(einstellungen["prompt_datei"]).is_file():
    raise SystemExit(f"konfig.json: prompt_datei nicht gefunden: {einstellungen['prompt_datei']}")

# "Sprecher: Satz"-Zeilen des aktuellen Raums, neueste zuletzt; nur im Arbeitsspeicher.
gedaechtnis = deque(maxlen=KONTEXT_FENSTER)

letzte_antwort_zeit = float("-inf")   # time.monotonic() der letzten Bot-Nachricht


class TranskriptPaket(BaseModel):
    """Ein fertiger Satz von bot.js. Feldnamen nur zusammen mit bot.js ändern."""
    text: str
    sprecher: str
    nachricht_id: str
    zeitstempel: str   # Sendezeit im Browser


class TonPaket(BaseModel):
    """Tonstück von bot.js: ein Satz als WAV (Base64)."""
    ton_base64: str
    nachricht_id: str


class EinstellungsPaket(BaseModel):
    """Von der Bot-Seite; nur die gesetzten Felder werden geändert."""
    raum: str | None = None
    bot_name: str | None = None
    prompt_datei: str | None = None


# ─── Helfer ──────────────────────────────────────────────────

def schweigen() -> dict:
    """Die nichts-Aktion, immer ein frisches Dictionary."""
    return {"aktion": "nichts"}


def melde(ereignis: str, nachricht: str, **felder) -> None:
    """Terminal und Logbuch in einem Schritt."""
    print(f"{ereignis.upper()}: {nachricht}")
    protokolliere(ereignis, **felder)


def sperrzeit_aktiv() -> bool:
    return time.monotonic() - letzte_antwort_zeit < SPERRZEIT_SEKUNDEN


def sperrzeit_beanspruchen() -> bool:
    """Prüft und startet die Sperrzeit in einem Schritt. False, wenn sie noch läuft."""
    global letzte_antwort_zeit

    with sperre:
        if sperrzeit_aktiv():
            return False

        letzte_antwort_zeit = time.monotonic()
        return True


def verfuegbare_prompts() -> list[str]:
    return sorted(datei.as_posix() for datei in PROMPT_ORDNER.glob("*.txt"))


def system_prompt() -> str:
    """Der aktive Prompt, jedes Mal frisch gelesen: Umschalten und Bearbeiten wirken sofort."""
    text = Path(einstellungen["prompt_datei"]).read_text(encoding="utf-8")
    return text.replace(PLATZHALTER_BOT_NAME, einstellungen["bot_name"])


def vergangene_ms(start: float) -> int:
    return round((time.monotonic() - start) * 1000)


def einzeilig(text: str) -> str:
    """Zeilenumbrüche und doppelte Leerzeichen raus: ein Name darf im Prompt nicht wie eine neue Zeile aussehen."""
    return " ".join(text.split())


def baue_nutzer_text(kontext: list[str]) -> str:
    """Gedächtnis als Text; der neueste Satz steht getrennt, nur auf ihn soll das Modell reagieren."""
    if not kontext:
        return "NEUESTER SATZ:\n(nichts)"

    bisher = "\n".join(kontext[:-1]) or "(noch nichts)"

    return f"GESPRÄCH BISHER:\n{bisher}\n\nNEUESTER SATZ:\n{kontext[-1]}"


def parse_aktion(text: str) -> dict | None:
    """Modellantwort → Dictionary; Markdown-Zäune und Geplauder drumherum fallen weg. None, wenn kein JSON."""
    try:
        anfang, ende = text.find("{"), text.rfind("}")

        if anfang == -1 or ende == -1:
            melde("parse_fehler", f"kein JSON in: {text[:VORSCHAU_ZEICHEN]!r}",
                  grund="kein JSON", roh=text)
            return None

        return json.loads(text[anfang:ende + 1])

    except Exception as fehler:
        melde("parse_fehler", f"{fehler} bei: {text[:VORSCHAU_ZEICHEN]!r}",
              grund=str(fehler), roh=text)
        return None


# ─── Agenten ─────────────────────────────────────────────────
# paket: der neueste Satz. kontext: das Gedächtnis als Liste von "Sprecher: Satz", neueste zuletzt.

def entscheide_schluesselwort(paket: TranskriptPaket, kontext: list[str]) -> dict:
    """Ohne LLM: antwortet fest, wenn das Schlüsselwort fällt. Gut zum Debuggen."""
    if SCHLUESSELWORT not in paket.text.lower():
        return schweigen()

    return {"aktion": "chat", "text": "Ich habe das Schlüsselwort gehört!"}


def entscheide_llm(paket: TranskriptPaket, kontext: list[str]) -> dict:
    """Lässt das Modell entscheiden; jeder Fehler endet in schweigen()."""
    # Spart die Anfrage: während der Sperrzeit würde die Antwort ohnehin verworfen.
    if sperrzeit_aktiv():
        melde("sperrzeit", "aktiv, das Modell wird nicht gefragt", stelle="vor_llm")
        return schweigen()

    nutzer_text = baue_nutzer_text(kontext)
    start = time.monotonic()

    try:
        prompt = system_prompt()
        protokolliere("llm_anfrage", modell=MODELL, prompt_datei=einstellungen["prompt_datei"],
                      prompt_zeichen=len(prompt) + len(nutzer_text))
        roh = frage_llm(prompt, nutzer_text)
    except Exception as fehler:
        melde("llm_fehler", str(fehler), fehler=str(fehler), dauer_ms=vergangene_ms(start))
        return schweigen()

    dauer_ms = vergangene_ms(start)
    melde("llm_antwort", f"({dauer_ms} ms) {roh!r}", dauer_ms=dauer_ms, roh=roh)

    aktion = parse_aktion(roh)

    return schweigen() if aktion is None else aktion


# ─── Agentenwechsel: nur diese Zeile ─────────────────────────

AGENT = entscheide_llm


# ─── Validierung ─────────────────────────────────────────────

ERLAUBTE_AKTIONEN = ("chat", "nichts")


def validiere(aktion) -> dict:
    """Lässt nur erlaubte, wohlgeformte Aktionen durch; alles andere wird zu schweigen()."""
    if not isinstance(aktion, dict) or "aktion" not in aktion:
        melde("validierung", f"keine gültige Aktion: {aktion!r}",
              grund="keine gültige Aktion", verworfen=str(aktion))
        return schweigen()

    if aktion["aktion"] not in ERLAUBTE_AKTIONEN:
        melde("validierung", f"unerlaubte Aktion: {aktion!r}",
              grund="unerlaubte Aktion", verworfen=str(aktion))
        return schweigen()

    if aktion["aktion"] == "chat":
        text = aktion.get("text")

        if not isinstance(text, str) or not text.strip():
            melde("validierung", f"Chat ohne Text: {aktion!r}",
                  grund="Chat ohne Text", verworfen=str(aktion))
            return schweigen()

        if len(text) > MAX_TEXT_LAENGE:
            melde("validierung", f"Text zu lang ({len(text)} Zeichen)",
                  grund=f"Text zu lang ({len(text)})", verworfen=text[:VERWORFEN_ZEICHEN])
            return schweigen()

    return aktion


# ─── Endpunkte: Gespräch ─────────────────────────────────────

@anwendung.post("/ton")
def ton_empfangen(paket: TonPaket) -> dict:
    """Tonstück rein, erkannter Text raus. Den Satz schickt bot.js danach selbst an /transkript."""
    start = time.monotonic()

    try:
        if len(paket.ton_base64) > MAX_TON_ZEICHEN:
            raise ValueError("Tonstück zu groß")

        wav = base64.b64decode(paket.ton_base64, validate=True)

        if not wav:
            raise ValueError("Tonstück leer")

        text = transkribiere(wav)
    except Exception as fehler:
        melde("whisper_fehler", str(fehler), fehler=str(fehler),
              nachricht_id=paket.nachricht_id, dauer_ms=vergangene_ms(start))
        return {"transkript": ""}

    dauer_ms = vergangene_ms(start)
    melde("whisper_antwort", f"({dauer_ms} ms, {len(wav) // 1000} kB) {text!r}",
          modell=WHISPER_MODELL, dauer_ms=dauer_ms, ton_bytes=len(wav), text=text,
          nachricht_id=paket.nachricht_id)

    return {"transkript": text}


@anwendung.post("/transkript")
def transkript_empfangen(paket: TranskriptPaket) -> dict:
    """Ein fertiger Satz rein, eine Aktion raus."""
    paket.sprecher = einzeilig(paket.sprecher)[:MAX_NAME_LAENGE] or UNBEKANNT
    paket.text = einzeilig(paket.text)[:MAX_SATZ_LAENGE]

    if not paket.text:
        return schweigen()

    melde("transkript_empfangen", f"[{paket.zeitstempel}] {paket.sprecher}: {paket.text}",
          sprecher=paket.sprecher, text=paket.text,
          nachricht_id=paket.nachricht_id, bot_zeit=paket.zeitstempel)

    # Der Agent bekommt eine Kopie: parallele Anfragen verändern das Gedächtnis währenddessen.
    with sperre:
        gedaechtnis.append(f"{paket.sprecher}: {paket.text}")
        kontext = list(gedaechtnis)

    aktion = validiere(AGENT(paket, kontext))

    # Gilt für jeden Agenten: von zwei parallelen Antworten kommt nur die erste durch.
    if aktion["aktion"] != "nichts" and not sperrzeit_beanspruchen():
        melde("sperrzeit", "aktiv, Antwort verworfen", stelle="nach_agent")
        aktion = schweigen()

    protokolliere("aktion", aktion=aktion["aktion"], text=aktion.get("text"),
                  agent=AGENT.__name__)

    # Eigene Antwort merken, sonst beantwortet das Modell die Bitte erneut.
    if aktion["aktion"] == "chat":
        with sperre:
            gedaechtnis.append(f"{einstellungen['bot_name']}: {aktion['text']}")

    return aktion


# ─── Endpunkte: Einstellungen ────────────────────────────────

def auskunft() -> dict:
    return {**einstellungen, "prompts": verfuegbare_prompts()}


@anwendung.get("/einstellungen")
def einstellungen_lesen() -> dict:
    """Was gerade gilt und welche Prompts zur Auswahl stehen."""
    return auskunft()


@anwendung.post("/einstellungen")
def einstellungen_aendern(paket: EinstellungsPaket) -> dict:
    """Ändert Raum, Bot-Name oder Prompt, bis der Server neu startet; konfig.json bleibt unberührt."""
    global letzte_antwort_zeit

    gewuenscht = {}

    if paket.prompt_datei is not None:
        if paket.prompt_datei not in verfuegbare_prompts():
            raise HTTPException(400, f"Unbekannte Prompt-Datei: {paket.prompt_datei}")
        gewuenscht["prompt_datei"] = paket.prompt_datei

    for feld in ("raum", "bot_name"):
        wert = getattr(paket, feld)
        if wert is None:
            continue

        wert = einzeilig(wert)
        if not wert or len(wert) > MAX_NAME_LAENGE:
            raise HTTPException(400, f"{feld} fehlt oder ist länger als {MAX_NAME_LAENGE} Zeichen")
        gewuenscht[feld] = wert

    with sperre:
        aenderungen = {feld: wert for feld, wert in gewuenscht.items() if einstellungen[feld] != wert}

        # Anderer Raum = anderes Gespräch: Gedächtnis und Sperrzeit beginnen von vorn.
        if "raum" in aenderungen:
            gedaechtnis.clear()
            letzte_antwort_zeit = float("-inf")
            setze_raum(aenderungen["raum"])

        einstellungen.update(aenderungen)

    if aenderungen:
        melde("einstellung", ", ".join(f"{feld} = {wert}" for feld, wert in aenderungen.items()),
              **aenderungen)

    return auskunft()


# ─── Endpunkte: Bot-Seite ────────────────────────────────────

@anwendung.get("/")
def startseite() -> FileResponse:
    return seiten_datei("index.html")


@anwendung.get("/{datei}")
def seiten_datei(datei: str) -> FileResponse:
    """Eine Datei der Bot-Seite. Ohne Zwischenspeicher, damit Änderungen sofort im Browser ankommen."""
    if datei not in SEITEN_DATEIEN:
        raise HTTPException(404, "Diese Datei gehört nicht zur Bot-Seite")

    return FileResponse(datei, media_type=SEITEN_DATEIEN[datei], headers={"Cache-Control": "no-cache"})
