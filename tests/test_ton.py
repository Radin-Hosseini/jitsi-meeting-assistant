"""Prüft /ton (Ton → Text) und den Vergleichsmodus von /transkript. Kein Netz nötig.
Ausführen: ./.venv/bin/python tests/test_ton.py"""

import base64
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import server

server.protokolliere = lambda *args, **felder: None

STILL = {"aktion": "nichts"}


def ton_paket() -> server.TonPaket:
    return server.TonPaket(ton_base64=base64.b64encode(b"RIFF-Attrappe").decode(),
                           nachricht_id="test-1")


def satz_paket(text: str, **felder) -> server.TranskriptPaket:
    return server.TranskriptPaket(text=text, sprecher="Radin", nachricht_id="test-2",
                                  zeitstempel="2026-01-01T00:00:00Z", **felder)


def whisper_kaputt(wav: bytes) -> str:
    raise RuntimeError("Whisper nicht erreichbar")


gesehen = []


def agent_attrappe(satz, kontext) -> dict:
    gesehen.append((satz.sprecher, satz.text, satz.quelle))
    return {"aktion": "chat", "text": "Verstanden"}


server.AGENT = agent_attrappe

ton_faelle = [
    ("Text erkannt", lambda wav: "Hallo zusammen", {"transkript": "Hallo zusammen"}),
    ("Leerer Text", lambda wav: "", {"transkript": ""}),
    ("Whisper-Fehler: leerer Text statt Absturz", whisper_kaputt, {"transkript": ""}),
]

fehler = 0

for name, whisper_attrappe, erwartet in ton_faelle:
    server.transkribiere = whisper_attrappe
    ergebnis = server.ton_empfangen(ton_paket())
    ok = ergebnis == erwartet
    fehler += not ok
    print(("✓" if ok else "✗"), "/ton:", name, "" if ok else f"→ {ergebnis!r}")

von_whisper = server.transkript_empfangen(satz_paket("Hallo zusammen", quelle="whisper"))
nur_vergleich = server.transkript_empfangen(satz_paket("Nur zum Vergleich", nur_vergleich=True))

pruefungen = [
    ("/ton fragt den Agenten nie selbst", len(gesehen) == 1),
    ("Whisper-Satz läuft durch die normale Kette", von_whisper == {"aktion": "chat", "text": "Verstanden"}),
    ("Agent sieht Sprecher und Quelle", gesehen == [("Radin", "Hallo zusammen", "whisper")]),
    ("Satz steht mit Namen im Gedächtnis", "Radin: Hallo zusammen" in server.gedaechtnis),
    ("Vergleichssatz: schweigen, Agent und Gedächtnis sehen ihn nicht",
     nur_vergleich == STILL and "Radin: Nur zum Vergleich" not in server.gedaechtnis),
]

for name, ok in pruefungen:
    fehler += not ok
    print(("✓" if ok else "✗"), name)

print("\nAlle Tests bestanden." if fehler == 0 else f"\n{fehler} Test(s) fehlgeschlagen.")
sys.exit(1 if fehler else 0)
