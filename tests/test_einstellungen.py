"""Prüft /einstellungen (Raum, Bot-Name, Prompt zur Laufzeit) und die Auslieferung der Bot-Seite.
Kein Netz nötig. Ausführen: ./.venv/bin/python tests/test_einstellungen.py"""

import sys
from collections import deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi import HTTPException

import logbuch
import server

server.protokolliere = lambda *args, **felder: None
server.SPERRZEIT_SEKUNDEN = 30
server.gedaechtnis = deque()


def aendere(**felder) -> dict:
    return server.einstellungen_aendern(server.EinstellungsPaket(**felder))


def abgelehnt(aufruf, status: int) -> bool:
    """True, wenn der Aufruf mit diesem Status scheitert und die Einstellungen unverändert bleiben."""
    vorher = dict(server.einstellungen)

    try:
        aufruf()
    except HTTPException as fehler:
        return fehler.status_code == status and server.einstellungen == vorher
    return False


prompts = server.verfuegbare_prompts()
anderer_prompt = next(datei for datei in prompts if datei != server.einstellungen["prompt_datei"])
alter_raum = server.einstellungen["raum"]

pruefungen = []


def pruefe(name: str, ok: bool) -> None:
    pruefungen.append((name, ok))


pruefe("Auskunft nennt die Prompts aus dem Ordner prompts/",
       server.einstellungen_lesen()["prompts"] == prompts and len(prompts) >= 2)

aendere(prompt_datei=anderer_prompt)
pruefe("Prompt umschalten wirkt sofort",
       server.einstellungen["prompt_datei"] == anderer_prompt
       and server.system_prompt() == Path(anderer_prompt).read_text(encoding="utf-8")
           .replace("{bot_name}", server.einstellungen["bot_name"]))

pruefe("Unbekannter Prompt wird abgelehnt",
       abgelehnt(lambda: aendere(prompt_datei="prompts/gibt_es_nicht.txt"), 400))
pruefe("Pfad außerhalb von prompts/ wird abgelehnt", abgelehnt(lambda: aendere(prompt_datei="../.env"), 400))

aendere(bot_name="  Faktenfuchs  ")
pruefe("Bot-Name wird gesäubert und in den Prompt eingesetzt",
       server.einstellungen["bot_name"] == "Faktenfuchs"
       and '"Faktenfuchs"' in server.system_prompt()
       and "{bot_name}" not in server.system_prompt())

pruefe("Leerer Name wird abgelehnt", abgelehnt(lambda: aendere(bot_name="   "), 400))
pruefe("Zu langer Raumname wird abgelehnt",
       abgelehnt(lambda: aendere(raum="x" * (server.MAX_NAME_LAENGE + 1)), 400))
pruefe("Ein ungültiges Feld: auch das gültige daneben ändert sich nicht",
       abgelehnt(lambda: aendere(bot_name="Neuer Name", raum="   "), 400))

aendere(raum="x" * server.MAX_NAME_LAENGE)
pruefe("Raumname genau an der Grenze ist erlaubt", server.einstellungen["raum"] == "x" * server.MAX_NAME_LAENGE)
aendere(raum=alter_raum)

server.gedaechtnis.append("Anna: Hallo")
server.sperrzeit_beanspruchen()
aendere(raum=alter_raum)
pruefe("Gleicher Raum: Gedächtnis und Sperrzeit bleiben",
       list(server.gedaechtnis) == ["Anna: Hallo"] and server.sperrzeit_aktiv())

aendere(raum="anderer-raum")
pruefe("Anderer Raum: Gedächtnis leer, Sperrzeit aus, Protokoll kennt den Raum",
       len(server.gedaechtnis) == 0 and not server.sperrzeit_aktiv()
       and logbuch.raum == "anderer-raum")

# ─── Bot-Seite ───────────────────────────────────────────────

pruefe("Startseite ist index.html", Path(server.startseite().path).name == "index.html")
pruefe("Jede Datei der Bot-Seite liegt im Projektordner",
       all(Path(datei).is_file() for datei in server.SEITEN_DATEIEN))
pruefe("JavaScript geht mit dem richtigen Dateityp raus",
       server.seiten_datei("bot.js").media_type == "text/javascript")

for fremd in (".env", "server.py", "llm.py", "protokolle", "README.md", "requirements.txt"):
    pruefe(f"{fremd} wird nicht ausgeliefert", abgelehnt(lambda: server.seiten_datei(fremd), 404))

bestanden = 0

for name, ok in pruefungen:
    bestanden += ok
    print(f"{'✓' if ok else '✗'} {name}")

print(f"\n{bestanden}/{len(pruefungen)} bestanden")
raise SystemExit(0 if bestanden == len(pruefungen) else 1)
