"""Logbuch für die Forschung: eine JSON-Zeile pro Ereignis in protokolle/<sitzung>.jsonl.
Nutzung: protokolliere("llm_antwort", dauer_ms=4672, roh=text)"""

import json
from datetime import datetime, timezone
from pathlib import Path

from konfig import konfig

SITZUNGS_ID = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H-%M-%S")

PROTOKOLL_ORDNER = Path("protokolle")
PROTOKOLL_ORDNER.mkdir(exist_ok=True)

PROTOKOLL_DATEI = PROTOKOLL_ORDNER / f"{SITZUNGS_ID}.jsonl"

raum = konfig["raum"]   # Startwert; die Bot-Seite kann einen anderen Raum wählen


def setze_raum(neuer_raum: str) -> None:
    global raum
    raum = neuer_raum


def protokolliere(ereignis: str, **felder) -> None:
    """Hängt ein Ereignis an die Protokolldatei an; Schreibfehler stoppen den Agenten nie."""
    eintrag = {
        "zeit": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "sitzung": SITZUNGS_ID,
        "raum": raum,
        "ereignis": ereignis,
        **felder,
    }

    try:
        with open(PROTOKOLL_DATEI, "a", encoding="utf-8") as datei:
            datei.write(json.dumps(eintrag, ensure_ascii=False) + "\n")
    except Exception as fehler:
        print(f"LOGBUCH-FEHLER (Agent läuft weiter): {fehler}")


print(f"Logbuch: {PROTOKOLL_DATEI}")
