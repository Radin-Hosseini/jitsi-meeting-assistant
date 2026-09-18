"""Lädt konfig.json einmal; alle Module importieren `konfig` von hier.
Änderungen an konfig.json brauchen einen Server-Neustart (--reload sieht nur .py)."""

import json

PFLICHTFELDER = (
    "raum", "jitsi_domain", "bot_name", "agenten_server_adresse", "untertitel_automatisch",
    "transkription", "ton_server_adresse", "whisper_modell", "sprache", "sprechpause_ms",
    "modell", "llm_zeitlimit_sekunden", "prompt_datei",
    "kontext_fenster", "sperrzeit_sekunden", "max_text_laenge",
)

with open("konfig.json", encoding="utf-8") as datei:
    konfig = json.load(datei)

_fehlend = [feld for feld in PFLICHTFELDER if feld not in konfig]
if _fehlend:
    raise SystemExit(f"konfig.json: Pflichtfelder fehlen: {', '.join(_fehlend)}")
