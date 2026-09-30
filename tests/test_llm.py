"""Verbindungstest zum LLM-Anbieter: Modell-Liste (Stufe A) und eine Testfrage (Stufe B).
Braucht Netz und den API-Schlüssel. Ausführen: ./.venv/bin/python tests/test_llm.py"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from llm import MODELL, frage_llm, klient

print("Stufe A: verfügbare Modelle")

for modell in klient.models.list():
    print("   ", modell.id)

print()
print(f"Stufe B: Testfrage an {MODELL}")
print("   ", frage_llm("Antworte mit genau einem Satz.", "Was ist ein Meeting-Assistent?"))
