"""Prüft /ton: aus einem Tonstück wird Text, Fehler enden in leerem Text. Kein Netz nötig.
Ausführen: ./.venv/bin/python tests/test_ton.py"""

import base64
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import server

server.protokolliere = lambda *args, **felder: None

WAV = base64.b64encode(b"RIFF-Attrappe").decode()

whisper_aufrufe = []


def whisper_attrappe(text: str):
    def transkribiere(wav: bytes) -> str:
        whisper_aufrufe.append(wav)
        return text
    return transkribiere


def whisper_kaputt(wav: bytes) -> str:
    raise RuntimeError("Whisper nicht erreichbar")


def agent_darf_nicht_laufen(satz, kontext) -> dict:
    raise AssertionError("/ton darf den Agenten nicht fragen")


server.AGENT = agent_darf_nicht_laufen

# (Name, Whisper-Attrappe, Base64, erwartete Antwort, wie oft Whisper gefragt wird)
faelle = [
    ("Text erkannt", whisper_attrappe("Hallo zusammen"), WAV, {"transkript": "Hallo zusammen"}, 1),
    ("Nichts erkannt", whisper_attrappe(""), WAV, {"transkript": ""}, 1),
    ("Whisper-Fehler: leerer Text statt Absturz", whisper_kaputt, WAV, {"transkript": ""}, 0),
    ("Leeres Tonstück: Whisper wird nicht gefragt", whisper_attrappe("x"), "", {"transkript": ""}, 0),
    ("Kein Base64: Whisper wird nicht gefragt", whisper_attrappe("x"), "!!!!", {"transkript": ""}, 0),
    ("Zu großes Tonstück: Whisper wird nicht gefragt", whisper_attrappe("x"),
     "A" * (server.MAX_TON_ZEICHEN + 4), {"transkript": ""}, 0),
]

bestanden = 0

for name, attrappe, ton, erwartet, erwartete_aufrufe in faelle:
    whisper_aufrufe.clear()
    server.transkribiere = attrappe

    ergebnis = server.ton_empfangen(server.TonPaket(ton_base64=ton, nachricht_id="test"))

    ok = ergebnis == erwartet and len(whisper_aufrufe) == erwartete_aufrufe
    bestanden += ok
    print(f"{'✓' if ok else '✗'} {name}: {ergebnis!r}")

print(f"\n{bestanden}/{len(faelle)} bestanden")
raise SystemExit(0 if bestanden == len(faelle) else 1)
