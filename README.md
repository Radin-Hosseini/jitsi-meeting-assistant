# Meeting Assistant: Starter Kit für KI-Agenten in Jitsi

Ein kleines, leicht anpassbares Starter Kit, um KI-Agenten zu bauen, die an Jitsi-Meetings
teilnehmen.

Das Kit übernimmt alles rund um den Agenten: Beitritt zum Meeting, Transkription des
Gesprochenen, Anfrage an ein Sprachmodell, Posten im Chat, Protokollierung für die
Auswertung. **Die Aufgabe eines Teams ist nur das Verhalten des Agenten.** Im einfachsten
Fall ist das eine Textdatei.

```
Sprechen  →  Bot (Browser)  →  Agenten-Server  →  Whisper  →  LLM
                                                               ↓
   Chatnachricht im Meeting  ←  Bot  ←  geprüfte Aktion  ←  Entscheidung
```

### Drei Versionen

Das Projekt ist in drei Schritten entstanden. Jede Version liegt in einem eigenen Branch:

| Branch | Wie der Bot das Gesprochene bekommt |
|---|---|
| `1-jitsi-untertitel` | liest die eingebauten Untertitel von Jitsi mit |
| `2-tab-ton` | nimmt den Ton des Browser-Tabs auf und lässt ihn mit Whisper transkribieren |
| `3-tonspuren` (= `main`) | bekommt von Jitsi eine eigene Tonspur pro Teilnehmer, dadurch ist bei jedem Satz klar, wer ihn gesagt hat |

---

## 1. Schnellstart

### Voraussetzungen

- Python 3.10 oder neuer (entwickelt mit 3.13)
- Ein **API-Schlüssel** eines OpenAI-kompatiblen Anbieters (Chat-Modell und Whisper), z. B. OpenAI.
  Andere Anbieter stellt man über `LLM_BASIS_URL` in der `.env` ein
- Eine Jitsi-Instanz (Standard: `meet.ffmuc.net`, ein freier Jitsi-Server ohne Anmeldung; einstellbar über
  `jitsi_domain` in `konfig.json`). Auf `meet.jit.si` kommt der Bot nur in einen Raum, den vorher ein
  angemeldeter Moderator eröffnet hat
- Ein Terminal und ein aktueller Chrome (damit ist der Bot erprobt)

Die Befehle gelten für macOS und Linux. Unter Windows heißt es `.venv\Scripts\` statt
`./.venv/bin/` und `python` statt `python3`.

### Einrichten

Alle Befehle im Projektordner ausführen.

```bash
# 1. Python-Umgebung
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt

# 2. Dein API-Schlüssel (diese Datei nie committen)
cp .env.example .env
#    → .env öffnen und DEIN-SCHLUESSEL-HIER durch den Schlüssel ersetzen
```

In `konfig.json` unter `"raum"` einen eigenen Raumnamen eintragen: nur Buchstaben, Ziffern,
Bindestrich und Unterstrich. Der Raum entsteht, sobald jemand beitritt. Das ist nur der
Startwert, auf der Bot-Seite lässt er sich ändern.

### Starten

```bash
./.venv/bin/uvicorn server:anwendung --port 8000 --reload
```

Warten auf `API-Schlüssel: gefunden ✓` und `Uvicorn running`.

**Browser:** <http://localhost:8000> öffnen. Oben stehen drei Felder: der **Raum**, der
**Name des Bots** und sein **Verhalten** (welcher Prompt gilt). Dann auf **Beitreten**
klicken. Die Bot-Seite zeigt kein Meeting, sondern was der Bot tut: wen er hört, was
gesagt wird und was er antwortet.

**Jetzt selbst beitreten** (zweites Gerät oder zweiter Tab): Der Link „Meeting öffnen“
über dem Raum-Feld führt ins Meeting, also zu `https://meet.ffmuc.net/<dein Raumname>`.

Sobald du mit Mikrofon im Raum bist, erscheint links unter „Im Raum“ dein Name mit einem
Pegelbalken. Daran siehst du, ob der Bot dich hört. Was du sagst, steht kurz darauf unter
„Gespräch“ und im Terminal.

Ob und wann der Bot im Meeting-Chat antwortet, bestimmt das gewählte Verhalten (siehe
Abschnitt 4). Der „Assistent“ meldet sich, wenn man ihn mit „Assistent“ anspricht oder ihm
eine Frage stellt.

---

## 2. Was drin ist

| Datei | Aufgabe | Anfassen, wenn … |
|---|---|---|
| `konfig.json` | **Die Einstellungen**: Raum, Modell, Prompt-Datei, Gedächtnis, Sperrzeit … | immer, das ist der Hauptregler |
| `konfig.py` | Lädt `konfig.json` einmal und prüft die Pflichtfelder | nie |
| `prompts/*.txt` | Die Persönlichkeit des Agenten als Klartext | du das Verhalten gestaltest |
| `server.py` | Der Agenten-Server: Gedächtnis, Entscheidung, Validierung, Protokoll | du Logik jenseits des Prompts brauchst |
| `llm.py` | Der LLM-Adapter, die einzige Datei, die mit dem LLM-Anbieter spricht | du den Anbieter wechselst |
| `logbuch.py` | Protokollierung für die Forschung (JSONL) | du zusätzliche Felder brauchst |
| `bot.js` | Der Bot im Browser: schickt Sätze an den Server und führt Aktionen aus | du neue Aktionstypen brauchst |
| `index.html` + `anzeige.js` | Die Bot-Seite: wen der Bot hört, das Gespräch, der Ablauf | du die Seite umgestalten willst |
| `spuren.js` | Der Zugang zum Meeting (lib-jitsi-meet): Beitritt, Tonspur jedes Teilnehmers, Chat | fast nie |
| `ton.js` + `pcm-wandler.js` | Teilen eine Tonspur an Sprechpausen in Sätze | Sätze zerhackt oder zu spät ankommen |
| `protokolle/` | Eine Protokolldatei pro Server-Lauf | du dein Experiment auswertest |
| `tests/` | Kleine Einzelprüfungen (Verbindung, Parser, Validierung, Agent, Ton-Eingang, Einstellungen) | etwas nicht funktioniert oder nach Änderungen an `server.py` |

---

## 3. Wie es funktioniert

1. **spuren.js** tritt dem Meeting bei. Jitsi liefert dem Bot die Tonspur jedes Teilnehmers
   einzeln, deshalb steht bei jedem Satz fest, wer ihn gesagt hat.
2. **ton.js** teilt jede Spur an Sprechpausen in Sätze. **bot.js** schickt jeden Satz als
   Tonstück an `/ton`, der Server lässt ihn von Whisper beim Anbieter transkribieren.
   Den Text schickt der Bot dann an `/transkript`:
   `{text, sprecher, nachricht_id, zeitstempel}`.
3. **server.py** hängt den Satz ans **Gedächtnis** und fragt den aktiven Agenten nach einer
   **Aktion**.
4. Der **LLM-Agent** (`entscheide_llm`) legt dem Modell den System-Prompt und das Gespräch
   vor und erwartet eine JSON-Antwort.
5. Die Antwort passiert drei Sicherheitsschichten: **Parsen** (übersteht Markdown-Zäune und
   Geplauder, verwirft Schrott), **Validierung** (nur bekannte Aktionen, Längenlimit) und die
   **Sperrzeit** (keine zwei Antworten innerhalb von N Sekunden).
6. Die Aktion geht zurück an **bot.js**, der sie ausführt: `{"aktion": "chat", "text": "…"}`
   wird eine Chatnachricht, `{"aktion": "nichts"}` tut nichts.
7. Alles landet in `protokolle/<startzeit>.jsonl`.

Die eigenen Nachrichten des Bots wandern zurück ins Gedächtnis. So weiß das Modell, was
es schon gesagt hat.

Der Agenten-Server liefert auch die Bot-Seite aus, und zwar nur deren Dateien. Er ist nur
vom eigenen Rechner aus erreichbar. Die `.env` mit dem Schlüssel und die Protokolle gelangen
so nie ins Netz.

### Das Aktionsformat: der Vertrag zwischen Agent und Bot

```json
{"aktion": "nichts"}
{"aktion": "chat", "text": "Deine Nachricht für den Meeting-Chat"}
```

Was immer ein Agent intern tut: Er muss eines davon zurückgeben. Die Validierung verwirft
alles andere und protokolliert den Grund.

---

## 4. Einen eigenen Agenten bauen

### Stufe 1: Prompt ändern (kein Code)

1. `prompts/assistent.txt` nach `prompts/mein_agent.txt` kopieren.
2. Die Regeln anpassen. Den Block `ANTWORTFORMAT` am Ende beibehalten, denn er sagt dem
   Modell, im Aktionsformat zu antworten.
3. Die Bot-Seite neu laden und unter **Verhalten** „Mein agent“ wählen. Das geht auch
   mitten im Meeting und gilt ab dem nächsten Satz.

Jede `.txt`-Datei in `prompts/` erscheint in dieser Auswahl. Der Prompt wird bei jedem Satz
frisch gelesen: Wer die Datei bearbeitet und speichert, sieht die Wirkung sofort, ohne
Neustart. Welcher Prompt beim Start gilt, legt `"prompt_datei"` in `konfig.json` fest.

Ausprobieren: `prompts/faktenchecker.txt` macht aus dem Assistenten einen Faktenprüfer. Sag
*„Wasser kocht auf Meereshöhe bei 50 Grad“*, und er widerspricht.

In den Prompts steht `{bot_name}` überall dort, wo der Name des Bots hingehört. Der Server
setzt den Namen ein, den du auf der Bot-Seite gewählt hast.

### Stufe 2: Einstellungen anpassen (konfig.json)

| Schlüssel | Bedeutung |
|---|---|
| `kontext_fenster` | Gedächtnisgröße in Sätzen. `null` = das ganze Meeting, eine Zahl = gleitendes Fenster der letzten N Sätze |
| `sperrzeit_sekunden` | Mindestabstand zwischen zwei Bot-Nachrichten |
| `max_text_laenge` | Längste Chatnachricht, die die Validierung durchlässt |
| `modell` | Name des Chat-Modells beim Anbieter, z. B. `gpt-4o-mini` |
| `llm_zeitlimit_sekunden` | Nach so vielen Sekunden wird eine Anfrage an den LLM-Anbieter aufgegeben (LLM und Whisper). Der Bot schweigt dann |
| `raum`, `bot_name`, `prompt_datei` | Startwerte für die drei Felder auf der Bot-Seite. Dort geändert, gelten sie, bis der Server neu startet; die Datei bleibt unberührt |
| `jitsi_domain` | Auf welcher Jitsi-Instanz der Bot beitritt |
| `whisper_modell`, `sprache` | Welches Whisper-Modell transkribiert und in welcher Sprache |
| `sprechpause_ms` | So lange Stille beendet einen Satz. Kleiner = schneller, aber Sätze werden beim Luftholen zerschnitten |

Nach einer Änderung an `konfig.json` den Server neu starten und die Bot-Seite neu laden.

### Stufe 3: Entscheidungslogik schreiben (Python)

`server.py`, Abschnitt **„Agenten“**. Ein Agent ist eine Funktion:

```python
def entscheide_mein_agent(paket, kontext):
    # paket: der neueste Satz (paket.text, paket.sprecher, paket.nachricht_id, paket.zeitstempel)
    # kontext: das Gedächtnis als Liste von "Sprecher: Satz"-Zeilen, neueste zuletzt
    ...
    return {"aktion": "chat", "text": "…"}   # oder schweigen()
```

Zwei Beispiele sind da: `entscheide_schluesselwort` (deterministisch, ohne LLM, gut zum
Debuggen) und `entscheide_llm` (prompt-gesteuert). Eins kopieren, ändern, dann die
**eine Zeile** im Abschnitt „Agentenwechsel“ umstellen:

```python
AGENT = entscheide_mein_agent
```

`schweigen()` liefert die nichts-Aktion, `melde(ereignis, nachricht, …)` schreibt ins Terminal
und ins Logbuch zugleich. Für Modellanfragen `frage_llm(system_anweisung, nutzer_text)` aus
`llm.py` nutzen und `parse_aktion(text)`, um die Antwort in ein Dictionary zu wandeln.

Um Validierung und Sperrzeit muss sich ein Agent nicht kümmern: Der Server prüft jede
Aktion mit `validiere()` und lässt innerhalb der Sperrzeit nur eine Antwort durch. Wer eine
teure Anfrage sparen will, fragt vorher `sperrzeit_aktiv()` ab, so wie `entscheide_llm`.

### Stufe 4: neue Aktionstypen (fortgeschritten)

Soll der Bot mehr können als chatten (z. B. eine private Nachricht schicken)?

1. Aktionsnamen in `ERLAUBTE_AKTIONEN` in `server.py` eintragen und `validiere()` erweitern.
2. In `bot.js` in `fuehreAus()` ausführen. Was der Bot im Meeting kann, steht in `spuren.js`:
   Dort gibt es `sendeChat`, und weitere Fähigkeiten kommen aus lib-jitsi-meet dazu
   (`konferenz.sendPrivateTextMessage(id, text)` schickt z. B. eine private Nachricht).
3. Dem Modell die neue Aktion im Prompt erklären.

---

## 5. Protokolle: deine Experimentdaten

Jeder Server-Lauf schreibt `protokolle/<JJJJ-MM-TT_HH-MM-SS>.jsonl` (Startzeit in UTC): ein
JSON-Objekt pro Zeile.

| `ereignis` | Felder | Bedeutung |
|---|---|---|
| `whisper_antwort` | `modell`, `dauer_ms`, `ton_bytes`, `text`, `nachricht_id` | Whisper hat ein Tonstück transkribiert (dieselbe `nachricht_id` wie der Satz danach) |
| `transkript_empfangen` | `sprecher`, `text`, `nachricht_id`, `bot_zeit` | ein Satz kam an (`bot_zeit` = Sendezeit im Browser) |
| `llm_anfrage` | `modell`, `prompt_datei`, `prompt_zeichen` | das Modell wurde gefragt, mit welchem Prompt |
| `llm_antwort` | `dauer_ms`, `roh` | die rohe Antwort und ihre Dauer |
| `aktion` | `aktion`, `text`, `agent` | was der Server an den Bot zurückgab |
| `einstellung` | `raum` / `bot_name` / `prompt_datei` | auf der Bot-Seite wurde etwas umgestellt; nur die geänderten Felder |
| `sperrzeit` | `stelle` (`vor_llm` / `nach_agent`) | die Sperrzeit lief noch: das Modell wurde gar nicht erst gefragt, oder eine fertige Antwort wurde verworfen |
| `llm_fehler`, `whisper_fehler`, `parse_fehler`, `validierung` | `fehler` / `grund`, … | eine Sicherheitsschicht hat eingegriffen |

Jede Zeile trägt außerdem `zeit` (UTC), `sitzung` (Startzeit des Servers) und `raum`
(den Raum, in dem der Bot gerade ist).

Laden in Python (pandas einmalig nachinstallieren: `./.venv/bin/pip install pandas`):

```python
import pandas as pd
protokoll = pd.read_json("protokolle/<startzeit>.jsonl", lines=True)
protokoll[protokoll.ereignis == "llm_antwort"].dauer_ms.describe()
```

`protokolle/` steht in der `.gitignore`: Transkripte echter Teilnehmer gehören nie in ein
Repository.

---

## 6. Fehlersuche

Was der Bot meldet, steht auf der Bot-Seite unter „Ablauf“, Fehler in Rot. Was der Server
meldet, steht im Terminal.

| Symptom | Ursache / Lösung |
|---|---|
| `Beitritt gescheitert: Nicht ladbar: …` oder `… keine Verbindung zu Jitsi` | `jitsi_domain` in `konfig.json` prüfen; die Instanz muss vom Rechner aus erreichbar sein |
| `Beitritt gescheitert: Server nicht erreichbar` | Der Agenten-Server läuft nicht mehr. Im Terminal neu starten |
| `Meeting verloren: …` | Die Verbindung zu Jitsi ist abgebrochen. Erneut auf Beitreten klicken |
| Dein Name erscheint nicht unter „Im Raum“ | Du bist in einem anderen Raum als der Bot (Feld „Raum“ auf der Bot-Seite), oder du bist ohne Mikrofon beigetreten. Unter „Ablauf“ steht dann trotzdem „Teilnehmer da: …“ |
| Dein Pegelbalken bleibt auf „still“, obwohl du sprichst | Dein Mikrofon ist im Meeting stumm |
| Der Balken zeigt „spricht“, aber kein Satz erscheint | Der Satz erscheint erst nach einer Sprechpause (`sprechpause_ms`). Sonst im Terminal nachsehen: `WHISPER_FEHLER`? |
| Sätze erscheinen erst nach etwa einer Minute | Die Verbindung zum LLM-Anbieter hängt. `llm.py` erzwingt deshalb IPv4; prüfen, ob diese Zeile noch drin ist |
| Der Satz steht im Gespräch, aber der Bot antwortet nicht | Im Terminal nachsehen: `SPERRZEIT`? `LLM_FEHLER`? Oder das Modell hat `nichts` entschieden, dann liegt es am Prompt |
| `konfig.json` geändert, nichts passiert | `--reload` überwacht nur `.py`. Server neu starten und die Bot-Seite neu laden. Prompt-Dateien wirken dagegen sofort |
| `LLM_FEHLER: Model not found` | Modellname existiert nicht mehr. Einen `alias.*`-Namen nehmen (siehe Stufe 2) |
| `LLM_FEHLER: … ExceededBudget` | Studierenden-Konten haben ein kleines Budget für **Cloud**-Modelle; ein `…-local`-Alias nutzen |
| `LLM_FEHLER: Request timed out` | Das Modell war langsam; nochmal versuchen oder `llm_zeitlimit_sekunden` erhöhen |
| Sätze wie „Vielen Dank.“, die niemand gesagt hat | Whisper erfindet bei Geräuschen ohne Sprache gern Sätze. Stummschalten hilft; einen Filter gibt es noch nicht |
| `Server meldet Fehler 422` | Dem JSON an `/transkript` oder `/ton` fehlt ein Feld, siehe `TranskriptPaket` und `TonPaket` in `server.py` |

Einzelprüfungen, aus dem Projektordner:

```bash
./.venv/bin/python tests/test_llm.py
```

prüft die Verbindung zum LLM-Anbieter und listet die aktuellen Modelle. Die übrigen fünf
(`test_parse.py`, `test_validiere.py`, `test_agent.py`, `test_ton.py`, `test_einstellungen.py`)
prüfen sich selbst, brauchen weder Netz noch Schlüssel und sollten nach jeder Änderung an
`server.py` laufen.

---

## 7. Bekannte Grenzen

- **Der Bot reagiert nur.** Er handelt, wenn ein Satz ankommt, nie von sich aus (z. B. „nach
  zwei Minuten Stille etwas sagen“). Agenten mit Eigeninitiative (Moderatoren, zeitgesteuerte
  Reflexionsanstöße) brauchen einen Timer oder eine WebSocket-Erweiterung in `server.py`.
- **Ein Gedächtnis, ein Meeting.** Das Gedächtnis ist eine Liste im Arbeitsspeicher; ein
  Neustart leert sie, ein Wechsel des Raums auch. Ein Server bedient einen Bot, nicht mehrere
  zugleich.
- **Das LLM wird bei jedem Satz gefragt** (außerhalb der Sperrzeit). Mit lokalen Modellen
  in Ordnung; ein billiger Vorfilter (nur bei Anrede fragen) ist die naheliegende erste
  Optimierung.
- **Whisper erfindet Sätze.** Aus Geräuschen ohne Sprache macht es gern „Vielen Dank.“;
  einen Filter gibt es noch nicht.
- **Die Bot-Seite zeigt kein Meeting.** Der Bot tritt ohne Jitsi-Oberfläche bei. Er kann
  deshalb nichts, was nur die Oberfläche kann (Hand heben, Kachelansicht umschalten).
- **Viele Teilnehmer sind ungetestet.** Je nach Einstellung leitet Jitsi in großen Meetings
  nur die Tonspuren der lautesten Sprecher weiter. Erprobt ist der Bot mit kleinen Gruppen.
