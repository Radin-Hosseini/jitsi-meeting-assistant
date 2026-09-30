"""Prüft validiere(): nur erlaubte Aktionen kommen durch. Kein LLM nötig.
Ausführen: ./.venv/bin/python tests/test_validiere.py"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import server

server.protokolliere = lambda *args, **felder: None

STILL = {"aktion": "nichts"}

faelle = [
    ("Erlaubt: nichts",
     {"aktion": "nichts"},
     {"aktion": "nichts"}),

    ("Erlaubt: chat mit Text",
     {"aktion": "chat", "text": "Hallo"},
     {"aktion": "chat", "text": "Hallo"}),

    ("Erfundene Aktion",
     {"aktion": "explodiere", "text": "Boom"},
     STILL),

    ("Kein Dictionary",
     "nur ein Text",
     STILL),

    ("Dictionary ohne aktion-Feld",
     {"text": "Hallo"},
     STILL),

    ("Liste statt Aktionsname",
     {"aktion": ["chat"], "text": "Hallo"},
     STILL),

    ("Dictionary statt Aktionsname",
     {"aktion": {"art": "chat"}, "text": "Hallo"},
     STILL),

    ("Chat ohne Text",
     {"aktion": "chat"},
     STILL),

    ("Chat mit leerem Text",
     {"aktion": "chat", "text": "   "},
     STILL),

    ("Chat mit Zahl statt Text",
     {"aktion": "chat", "text": 42},
     STILL),

    ("Chat zu lang",
     {"aktion": "chat", "text": "x" * (server.MAX_TEXT_LAENGE + 1)},
     STILL),

    ("Chat genau am Limit",
     {"aktion": "chat", "text": "x" * server.MAX_TEXT_LAENGE},
     {"aktion": "chat", "text": "x" * server.MAX_TEXT_LAENGE}),
]

bestanden = 0

for name, aktion, erwartet in faelle:
    ergebnis = server.validiere(aktion)
    ok = ergebnis == erwartet
    bestanden += ok
    print(f"{'✓' if ok else '✗'} {name}: {str(ergebnis)[:60]}")

print(f"\n{bestanden}/{len(faelle)} bestanden")
raise SystemExit(0 if bestanden == len(faelle) else 1)
