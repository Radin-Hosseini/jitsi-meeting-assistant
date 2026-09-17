"""LLM-Adapter: die einzige Stelle, die mit dem Sprachmodell spricht.
Anbieterwechsel = nur diese Datei. Selbsttest: ./.venv/bin/python llm.py"""

import os

from dotenv import load_dotenv
from openai import OpenAI

from konfig import konfig

load_dotenv()

API_SCHLUESSEL = os.getenv("LLM_API_SCHLUESSEL")
PLATZHALTER = "DEIN-SCHLUESSEL-HIER"   # muss zu .env.example passen

if API_SCHLUESSEL and API_SCHLUESSEL != PLATZHALTER:
    print("API-Schlüssel: gefunden ✓")
else:
    print("API-Schlüssel: FEHLT — bitte in .env eintragen!")

BASIS_URL = os.getenv("LLM_BASIS_URL", "https://api.openai.com/v1")
MODELL = konfig["modell"]

klient = OpenAI(
    api_key=API_SCHLUESSEL,
    base_url=BASIS_URL,
    timeout=konfig["llm_zeitlimit_sekunden"],   # sonst blockiert eine hängende Anfrage das Meeting
)


def frage_llm(system_anweisung: str, nutzer_text: str) -> str:
    """Eine Chat-Anfrage; gibt den Antworttext zurück. Fehler behandelt der Aufrufer."""
    antwort = klient.chat.completions.create(
        model=MODELL,
        messages=[
            {"role": "system", "content": system_anweisung},
            {"role": "user", "content": nutzer_text},
        ],
    )
    return antwort.choices[0].message.content.strip()


if __name__ == "__main__":
    text = frage_llm(
        "Du bist ein knapper Assistent. Antworte in einem Satz.",
        "Was ist ein Meeting-Assistent?",
    )
    print("ANTWORT:", text)
