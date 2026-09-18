"""Agenten-Server: Transkript (oder Ton) rein → Gedächtnis → AGENT → validiere → Aktion raus.
Starten: ./.venv/bin/uvicorn server:anwendung --port 8000 --reload
Ein Agent ist eine Funktion (paket, kontext) -> {"aktion": "chat", "text": ...} | {"aktion": "nichts"}."""

import base64
import json
import time
from collections import deque

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from konfig import konfig
from llm import MODELL, WHISPER_MODELL, frage_llm, transkribiere
from logbuch import protokolliere

# ─── Einstellungen ───────────────────────────────────────────

BOT_NAME = konfig["bot_name"]
KONTEXT_FENSTER = konfig["kontext_fenster"]      # None = unbegrenzt
SPERRZEIT_SEKUNDEN = konfig["sperrzeit_sekunden"]
MAX_TEXT_LAENGE = konfig["max_text_laenge"]

SCHLUESSELWORT = "assistent"
VORSCHAU_ZEICHEN = 80
VERWORFEN_ZEICHEN = 200

with open(konfig["prompt_datei"], encoding="utf-8") as datei:
    SYSTEM_PROMPT = datei.read()

# ─── Server + Zustand ────────────────────────────────────────

anwendung = FastAPI()

# Bot-Seite läuft auf anderem Port → CORS nötig; lokal alles erlauben.
anwendung.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# "Sprecher: Satz"-Zeilen, neueste zuletzt; nur im RAM, ein Speicher für alle Räume.
gedaechtnis = deque(maxlen=KONTEXT_FENSTER)

letzte_antwort_zeit = 0.0   # time.monotonic() der letzten Bot-Nachricht


class TranskriptPaket(BaseModel):
    """Paket von bot.js — Feldnamen nur zusammen mit bot.js ändern."""
    text: str
    sprecher: str
    nachricht_id: str
    zeitstempel: str   # Empfangszeit im Browser
    quelle: str = "jitsi"         # "jitsi" oder "whisper"
    nur_vergleich: bool = False   # Modus "beide": nur protokollieren, der Agent sieht den Satz nicht


class TonPaket(BaseModel):
    """Tonstück von bot.js: ein Satz als WAV (Base64)."""
    ton_base64: str
    nachricht_id: str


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


def sperrzeit_starten() -> None:
    global letzte_antwort_zeit
    letzte_antwort_zeit = time.monotonic()


def vergangene_ms(start: float) -> int:
    return round((time.monotonic() - start) * 1000)


def baue_nutzer_text(kontext: deque) -> str:
    """Gedächtnis als Text; der neueste Satz steht getrennt, nur auf ihn soll das Modell reagieren."""
    saetze = list(kontext)

    if not saetze:
        return "NEUESTER SATZ:\n(nichts)"

    bisher = "\n".join(saetze[:-1]) or "(noch nichts)"

    return f"GESPRÄCH BISHER:\n{bisher}\n\nNEUESTER SATZ:\n{saetze[-1]}"


def parse_aktion(text: str) -> dict | None:
    """Modellantwort → Dictionary; entfernt Markdown-Zäune und Geplauder. None, wenn kein JSON."""
    try:
        text = text.strip()

        if text.startswith("```"):
            zeilen = [z for z in text.splitlines() if not z.strip().startswith("```")]
            text = "\n".join(zeilen)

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

def entscheide_schluesselwort(paket: TranskriptPaket, kontext: deque) -> dict:
    """Ohne LLM: antwortet fest, wenn das Schlüsselwort fällt. Gut zum Debuggen."""
    if SCHLUESSELWORT not in paket.text.lower():
        return schweigen()

    if sperrzeit_aktiv():
        melde("sperrzeit", "aktiv — schweige", stelle="schluesselwort")
        return schweigen()

    sperrzeit_starten()
    return {"aktion": "chat", "text": "Ich habe das Schlüsselwort gehört!"}


def entscheide_llm(paket: TranskriptPaket, kontext: deque) -> dict:
    """Lässt das Modell entscheiden; jeder Fehler endet in schweigen()."""
    if sperrzeit_aktiv():
        melde("sperrzeit", "aktiv — schweige", stelle="vor_llm")
        return schweigen()

    nutzer_text = baue_nutzer_text(kontext)
    protokolliere("llm_anfrage", modell=MODELL,
                  prompt_zeichen=len(SYSTEM_PROMPT) + len(nutzer_text))
    start = time.monotonic()

    try:
        roh = frage_llm(SYSTEM_PROMPT, nutzer_text)
    except Exception as fehler:
        melde("llm_fehler", str(fehler), fehler=str(fehler), dauer_ms=vergangene_ms(start))
        return schweigen()

    dauer_ms = vergangene_ms(start)
    melde("llm_antwort", f"({dauer_ms} ms) {roh!r}", dauer_ms=dauer_ms, roh=roh)

    aktion = parse_aktion(roh)

    if aktion is None:
        return schweigen()

    # Zweite Prüfung: eine parallele Anfrage kann inzwischen geantwortet haben.
    if aktion.get("aktion") == "chat":
        if sperrzeit_aktiv():
            melde("sperrzeit", "nach LLM — verwerfe doppelte Antwort", stelle="nach_llm")
            return schweigen()

        sperrzeit_starten()

    return aktion


# ─── Agentenwechsel: nur diese Zeile ─────────────────────────

AGENT = entscheide_llm


# ─── Validierung ─────────────────────────────────────────────

ERLAUBTE_AKTIONEN = {"chat", "nichts"}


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


# ─── Gemeinsame Kette ────────────────────────────────────────

def verarbeite(paket: TranskriptPaket) -> dict:
    """Ein Satz rein, eine Aktion raus; egal ob er von Jitsi oder von Whisper kommt."""
    melde("transkript_empfangen", f"[{paket.zeitstempel}] {paket.sprecher}: {paket.text}",
          sprecher=paket.sprecher, text=paket.text, quelle=paket.quelle,
          nachricht_id=paket.nachricht_id, bot_zeit=paket.zeitstempel)

    gedaechtnis.append(f"{paket.sprecher}: {paket.text}")

    print(f"--- Kontext ({len(gedaechtnis)}/{gedaechtnis.maxlen or '∞'}) ---")
    for satz in gedaechtnis:
        print("   ", satz)

    aktion = validiere(AGENT(paket, gedaechtnis))
    protokolliere("aktion", aktion=aktion["aktion"], text=aktion.get("text"),
                  agent=AGENT.__name__)

    # Eigene Antwort merken, sonst beantwortet das Modell die Bitte erneut.
    if aktion["aktion"] == "chat":
        gedaechtnis.append(f"{BOT_NAME}: {aktion['text']}")

    return aktion


# ─── Endpunkte ───────────────────────────────────────────────

@anwendung.post("/transkript")
def transkript_empfangen(paket: TranskriptPaket) -> dict:
    """Ein fertiger Satz, von Jitsi oder von Whisper (siehe /ton)."""
    if paket.nur_vergleich:
        melde("vergleich_jitsi", f"[{paket.zeitstempel}] {paket.sprecher}: {paket.text}",
              sprecher=paket.sprecher, text=paket.text,
              nachricht_id=paket.nachricht_id, bot_zeit=paket.zeitstempel)
        return schweigen()

    return verarbeite(paket)


@anwendung.post("/ton")
def ton_empfangen(paket: TonPaket) -> dict:
    """Tonstück rein, erkannter Text raus. Den Satz schickt bot.js danach selbst an /transkript."""
    start = time.monotonic()

    try:
        wav = base64.b64decode(paket.ton_base64)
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
