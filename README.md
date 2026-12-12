# Meeting Assistant: Starter Kit für KI-Agenten in Jitsi

Ein kleines, leicht anpassbares Starter Kit, um KI-Agenten zu bauen, die an Jitsi-Meetings
teilnehmen.

Das Kit übernimmt alles rund um den Agenten: Beitritt zum Meeting, Empfang der
Live-Transkripte, Anfrage an ein Sprachmodell, Posten im Chat, Protokollierung für die
Auswertung. **Die Aufgabe eines Teams ist nur das Verhalten des Agenten.** Im einfachsten
Fall ist das eine Textdatei.

```
Sprechen  →  Jitsi transkribiert  →  Bot (Browser)  →  Python-Server  →  LLM
                                                                          ↓
              Chatnachricht im Meeting  ←  Bot  ←  geprüfte Aktion  ←  Entscheidung
```

---

## 1. Schnellstart

### Voraussetzungen

- Python 3.13 oder neuer
- Ein **API-Schlüssel** eines OpenAI-kompatiblen Anbieters (Chat-Modell und Whisper), z. B. OpenAI.
  Andere Anbieter stellt man über `LLM_BASIS_URL` in der `.env` ein
- Eine Jitsi-Instanz (Standard: `meet.jit.si`, einstellbar über `jitsi_domain` in `konfig.json`
  und in `index.html`). Auf `meet.jit.si` braucht ein Raum einen angemeldeten Moderator: beim ersten
  Beitritt im Bot-Fenster auf „Ich leite die Konferenz“ klicken und anmelden. Andere Jitsi-Server müssen
  erlauben, dass sie in fremde Seiten eingebettet werden
- Zwei Terminals und ein Browser

### Einrichten

```bash
# 1. Python-Umgebung
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt

# 2. Dein API-Schlüssel (diese Datei nie committen)
cp .env.example .env
#    → .env öffnen und den Schlüssel hinter dem "=" eintragen
```

In `konfig.json` unter `"raum"` einen beliebigen Raumnamen eintragen (der Raum entsteht,
sobald der Bot beitritt).

### Starten

**Terminal 1: der Agenten-Server**

```bash
./.venv/bin/uvicorn server:anwendung --port 8000 --reload
```

Warten auf `API-Schlüssel: gefunden ✓` und `Uvicorn running`.

**Terminal 2: die Bot-Seite**

```bash
python3 -m http.server 8080
```

**Browser:** <http://localhost:8080> öffnen. Der Bot tritt als „Meeting Assistant" bei.
Erscheint eine Vorschaltseite, einmal auf *Beitreten* klicken.

> **Der Bot muss Moderator sein**, denn nur der Moderator kann Untertitel starten. Deshalb
> zuerst den Bot beitreten lassen und im Bot-Fenster als Moderator anmelden.

**Jetzt selbst beitreten** (zweiter Tab oder zweites Gerät):
`https://meet.jit.si/<dein Raumname>`
(Der Bot schaltet die Untertitel zwei Sekunden nach dem Beitritt selbst ein. Das Protokoll
auf der Bot-Seite zeigt dann `Transkription: AN`. Falls nicht: Untertitel (CC) von Hand einschalten.)

Jeder gesprochene Satz erscheint in Terminal 1. Ob und wann der Bot im Meeting-Chat
antwortet, bestimmt der aktive Prompt (siehe Abschnitt 4).

---

## 2. Was drin ist

| Datei | Aufgabe | Anfassen, wenn … |
|---|---|---|
| `konfig.json` | **Alle Einstellungen**: Raum, Modell, Prompt-Datei, Gedächtnis, Sperrzeit … | immer, das ist der Hauptregler |
| `konfig.py` | Lädt `konfig.json` einmal und prüft die Pflichtfelder | nie |
| `prompts/*.txt` | Die Persönlichkeit des Agenten als Klartext | du das Verhalten gestaltest |
| `server.py` | Der Agenten-Server: Gedächtnis, Entscheidung, Validierung, Protokoll | du Logik jenseits des Prompts brauchst |
| `llm.py` | Der LLM-Adapter, die einzige Datei, die mit dem LLM-Anbieter spricht | du den Anbieter wechselst |
| `logbuch.py` | Protokollierung für die Forschung (JSONL) | du zusätzliche Felder brauchst |
| `bot.js` + `index.html` | Der Bot im Browser (Jitsi IFrame API) | fast nie |
| `protokolle/` | Eine Protokolldatei pro Server-Lauf | du dein Experiment auswertest |
| `tests/` | Kleine Einzelprüfungen (Verbindung, Parser, Validierung) | etwas nicht funktioniert oder nach Änderungen an `server.py` |

---

## 3. Wie es funktioniert

1. **Jitsi** transkribiert das Gesprochene (läuft bereits auf der Instanz).
2. **bot.js** erhält jeden finalen Satz über das IFrame-API-Ereignis
   `transcriptionChunkReceived` und schickt ihn per POST an den Server:
   `{text, sprecher, nachricht_id, zeitstempel}`.
3. **server.py** hängt den Satz ans **Gedächtnis** und fragt den aktiven Agenten nach einer
   **Aktion**.
4. Der **LLM-Agent** (`entscheide_llm`) legt dem Modell den System-Prompt und das Gespräch
   vor und erwartet eine JSON-Antwort.
5. Die Antwort passiert drei Sicherheitsschichten: **Parsen** (repariert Markdown-Zäune und
   Geplauder, verwirft Schrott), **Validierung** (nur bekannte Aktionen, Längenlimit) und die
   **Sperrzeit** (keine zwei Antworten innerhalb von N Sekunden).
6. Die Aktion geht zurück an **bot.js**, der sie ausführt: `{"aktion": "chat", "text": "…"}`
   wird eine Chatnachricht, `{"aktion": "nichts"}` tut nichts.
7. Alles landet in `protokolle/<startzeit>.jsonl`.

Die eigenen Nachrichten des Bots wandern zurück ins Gedächtnis. So weiß das Modell, was
es schon gesagt hat.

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
3. In `konfig.json`: `"prompt_datei": "prompts/mein_agent.txt"`.
4. Server neu starten (`Ctrl+C`, dann wieder starten). `--reload` überwacht keine `.json`/`.txt`.

Ausprobieren: `prompts/faktenchecker.txt` macht aus dem Assistenten einen Faktenprüfer. Sag
*„Wasser kocht auf Meereshöhe bei 50 Grad"*, und er widerspricht.

Die Prompts nennen die eigenen Nachrichten des Bots `Meeting Assistant:`. Wer `bot_name`
in `konfig.json` ändert, passt diese Zeile im Prompt mit an.

### Stufe 2: Verhalten einstellen (konfig.json)

| Schlüssel | Bedeutung |
|---|---|
| `kontext_fenster` | Gedächtnisgröße in Sätzen. `null` = das ganze Meeting, eine Zahl = gleitendes Fenster der letzten N Sätze |
| `sperrzeit_sekunden` | Mindestabstand zwischen zwei Bot-Nachrichten |
| `max_text_laenge` | Längste Chatnachricht, die die Validierung durchlässt |
| `modell` | Name des Chat-Modells beim Anbieter, z. B. `gpt-4o-mini` |
| `llm_zeitlimit_sekunden` | Nach so vielen Sekunden wird die LLM-Anfrage aufgegeben (der Bot schweigt dann) |
| `raum`, `bot_name`, `jitsi_domain`, `agenten_server_adresse` | Wo und als wer der Bot beitritt, und wohin er Transkripte schickt |
| `untertitel_automatisch` | `true` = der Bot schaltet die Untertitel nach dem Beitritt selbst ein (nur als Moderator, also wenn er zuerst im Raum ist) |

### Stufe 3: Entscheidungslogik schreiben (Python)

`server.py`, Abschnitt **„Agenten"**. Ein Agent ist eine Funktion:

```python
def entscheide_mein_agent(paket, kontext):
    # paket: der neueste Satz (paket.text, paket.sprecher, paket.nachricht_id, paket.zeitstempel)
    # kontext: das Gedächtnis, eine deque aus "Sprecher: Satz"-Zeilen, neueste zuletzt
    ...
    return {"aktion": "chat", "text": "…"}   # oder schweigen()
```

Zwei Beispiele sind da: `entscheide_schluesselwort` (deterministisch, ohne LLM, gut zum
Debuggen) und `entscheide_llm` (prompt-gesteuert). Eins kopieren, ändern, dann die
**eine Zeile** im Abschnitt „Agentenwechsel" umstellen:

```python
AGENT = entscheide_mein_agent
```

`schweigen()` liefert die nichts-Aktion. Die Helfer `sperrzeit_aktiv()` /
`sperrzeit_starten()` und `melde(ereignis, nachricht, …)` (Terminal + Logbuch in einem)
stehen zur Verfügung. Für Modellanfragen `frage_llm(system_prompt, nutzer_text)` aus
`llm.py` nutzen und `parse_aktion(text)`, um die Antwort in ein Dictionary zu wandeln.
`validiere()` unbedingt stehen lassen, das ist das Sicherheitsnetz.

### Stufe 4: neue Aktionstypen (fortgeschritten)

Soll der Bot mehr können als chatten (z. B. private Nachricht, Hand heben)?

1. Aktionsnamen in `ERLAUBTE_AKTIONEN` in `server.py` eintragen und `validiere()` erweitern.
2. In `bot.js` im `.then(daten => …)`-Block ausführen (siehe die Befehle der Jitsi IFrame
   API; `sendChatMessage` nimmt z. B. einen Empfänger für private Nachrichten).
3. Dem Modell die neue Aktion im Prompt erklären.

---

## 5. Protokolle: deine Experimentdaten

Jeder Server-Lauf schreibt `protokolle/<JJJJ-MM-TT_HH-MM-SS>.jsonl`: ein JSON-Objekt pro Zeile.

| `ereignis` | Felder | Bedeutung |
|---|---|---|
| `transkript_empfangen` | `sprecher`, `text`, `nachricht_id`, `bot_zeit` | ein Satz kam an (`bot_zeit` = Empfang im Browser) |
| `llm_anfrage` | `modell`, `prompt_zeichen` | das Modell wurde gefragt |
| `llm_antwort` | `dauer_ms`, `roh` | die rohe Antwort und ihre Dauer |
| `aktion` | `aktion`, `text`, `agent` | was der Server an den Bot zurückgab |
| `sperrzeit` | `stelle` (`vor_llm` / `nach_llm` / `schluesselwort`) | eine Antwort wurde durch die Sperrzeit unterdrückt |
| `llm_fehler`, `parse_fehler`, `validierung` | `fehler` / `grund`, … | eine Sicherheitsschicht hat eingegriffen |

Jede Zeile trägt außerdem `zeit` (UTC), `sitzung` (Startzeit des Servers) und `raum`.

Laden in Python:

```python
import pandas as pd
protokoll = pd.read_json("protokolle/2026-09-17_15-57-56.jsonl", lines=True)
protokoll[protokoll.ereignis == "llm_antwort"].dauer_ms.describe()
```

`protokolle/` steht in der `.gitignore`: Transkripte echter Teilnehmer gehören nie in ein
Repository.

---

## 6. Fehlersuche

| Symptom | Ursache / Lösung |
|---|---|
| Bot tritt bei, aber keine `TRANSKRIPT_EMPFANGEN`-Zeilen in Terminal 1 | Untertitel (CC) nicht an, oder der Bot ist nicht Moderator (muss **zuerst** beitreten) |
| `TRANSKRIPT_EMPFANGEN` erscheint, aber nichts im Chat | Terminal 1 prüfen: Sperrzeit aktiv? `LLM_FEHLER`? Dann die Browser-Konsole des Bot-Tabs |
| Bot-Seite zeigt nach einer Codeänderung altes Verhalten | Browser-Cache. Hard-Reload im Bot-Tab (`Cmd+Shift+R`) |
| `konfig.json` oder Prompt geändert, nichts passiert | `--reload` überwacht nur `.py`. Server neu starten |
| `LLM_FEHLER: Model not found` | Modellname existiert nicht mehr. Einen `alias.*`-Namen nehmen (siehe Stufe 2) |
| `LLM_FEHLER: … ExceededBudget` | Studierenden-Konten haben ein kleines Budget für **Cloud**-Modelle; ein `…-local`-Alias nutzen |
| `LLM_FEHLER: Request timed out` | Das Modell war langsam; nochmal versuchen oder `llm_zeitlimit_sekunden` erhöhen |
| Chat-Nachricht „Transcriber is not properly configured" | Serverseitiges Problem der Transkription. Warten oder neuen Raum probieren |
| Endlose Phantom-Sätze („Hallo, hallo.") obwohl niemand spricht | Die Transkription halluziniert bei offenen, stillen Mikrofonen. Stummschalten hilft; einen Filter gibt es noch nicht |
| `422 Unprocessable Content` vom Server | Dem JSON an `/transkript` fehlt ein Feld, siehe `TranskriptPaket` in `server.py` |
| Bot-Tab: CORS-Fehler in der Konsole | Server läuft nicht auf Port 8000, oder `agenten_server_adresse` in `konfig.json` ist falsch |

Einzelprüfungen, aus dem Projektordner: `./.venv/bin/python tests/test_llm.py` (Verbindung +
aktuelle Modell-Liste), `tests/test_parse.py` und `tests/test_validiere.py` (Parser und
Validierung, selbstprüfend und ohne LLM; nach jeder Änderung an `server.py` laufen lassen).

---

## 7. Bekannte Grenzen

- **Der Bot reagiert nur.** Er handelt, wenn ein Satz ankommt, nie von sich aus (z. B. „nach
  zwei Minuten Stille etwas sagen"). Agenten mit Eigeninitiative (Moderatoren, zeitgesteuerte
  Reflexionsanstöße) brauchen einen Timer oder eine WebSocket-Erweiterung in `server.py`.
- **Ein Gedächtnis für alles.** Der Kontext ist eine Liste im Arbeitsspeicher; ein Neustart
  leert sie, zwei Räume auf einem Server würden sie teilen.
- **Das LLM wird bei jedem Satz gefragt** (außerhalb der Sperrzeit). Mit lokalen Modellen
  in Ordnung; ein billiger Vorfilter (nur bei Anrede fragen) ist die naheliegende erste
  Optimierung.
- **Die Transkription halluziniert** bei stillen, offenen Mikrofonen; einen Filter gibt es noch nicht.
