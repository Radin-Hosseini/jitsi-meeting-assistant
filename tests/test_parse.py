"""Prüft parse_aktion() mit sauberen, verpackten und kaputten Antworten. Kein LLM nötig.
Ausführen: ./.venv/bin/python tests/test_parse.py"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import server

server.protokolliere = lambda *args, **felder: None

faelle = [
    ("Sauberes JSON",
     '{"aktion": "nichts"}',
     {"aktion": "nichts"}),

    ("JSON mit Chat-Aktion",
     '{"aktion": "chat", "text": "Hallo zusammen!"}',
     {"aktion": "chat", "text": "Hallo zusammen!"}),

    ("Markdown-Zaun drumherum",
     '```json\n{"aktion": "nichts"}\n```',
     {"aktion": "nichts"}),

    ("Geplauder drumherum",
     'Gerne! Hier meine Entscheidung: {"aktion": "chat", "text": "Hi"} Ich hoffe, das hilft!',
     {"aktion": "chat", "text": "Hi"}),

    ("Leerzeilen davor",
     '\n\n\n{"aktion": "nichts"}',
     {"aktion": "nichts"}),

    ("Kaputtes JSON (Anführungszeichen fehlt)",
     '{"aktion": "chat, "text": "Hi"}',
     None),

    ("Gar kein JSON",
     'Ich bin ein Sprachmodell und kann dir gerne helfen!',
     None),

    ("Leere Antwort",
     '',
     None),
]

bestanden = 0

for name, roher_text, erwartet in faelle:
    ergebnis = server.parse_aktion(roher_text)
    ok = ergebnis == erwartet
    bestanden += ok
    print(f"{'✓' if ok else '✗'} {name}: {ergebnis!r}")

print(f"\n{bestanden}/{len(faelle)} bestanden")
raise SystemExit(0 if bestanden == len(faelle) else 1)
