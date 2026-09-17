"""Verbindungstest zum LLM-Anbieter: Modell-Liste (Stufe A) und eine Testfrage (Stufe B).
Ausführen: ./.venv/bin/python tests/test_llm.py"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from llm import MODELL, klient

print("Stufe A — verfügbare Modelle:")

for modell in klient.models.list():
    print("   ", modell.id)

print()
print(f"Stufe B — Testfrage an {MODELL}:")

antwort = klient.chat.completions.create(
    model=MODELL,
    messages=[
        {"role": "user", "content": "Antworte mit genau einem Satz: Was ist ein Meeting-Assistent?"},
    ],
)

print("   ", antwort.choices[0].message.content.strip())
