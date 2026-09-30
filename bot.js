// Browser-Bot: tritt dem Jitsi-Meeting bei (spuren.js), schickt jeden gesprochenen Satz
// an server.py und führt die Antwort-Aktion aus. Startwerte: konfig.json.
//
// Weg eines Satzes: Tonspur eines Teilnehmers → Satz als WAV (ton.js) → /ton (Whisper)
//                   → /transkript (Agent) → Aktion, z. B. eine Chatnachricht.
// Was man davon auf der Seite sieht, steht in anzeige.js.

// Skriptfehler und gescheiterte Versprechen wären sonst nur in der Browser-Konsole sichtbar.
window.addEventListener("error", (ereignis) => melde("Skriptfehler: " + ereignis.message, true));
window.addEventListener("unhandledrejection", (ereignis) => melde("Skriptfehler: " + ereignis.reason, true));

fetch("konfig.json")
    .then(antwort => antwort.json())
    .then(starteBot, fehler => melde("konfig.json fehlt oder ist kaputt: " + fehler, true));

// Schickt daten als JSON an den Server und gibt seine Antwort zurück. Ohne daten wird nur gelesen.
async function frageServer(pfad, daten) {
    const antwort = await fetch(pfad, daten && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(daten)
    }).catch(() => { throw new Error("Server nicht erreichbar"); });

    const inhalt = await antwort.json().catch(() => ({}));

    if (!antwort.ok) {
        throw new Error(typeof inhalt.detail === "string" ? inhalt.detail : "Server meldet Fehler " + antwort.status);
    }
    return inhalt;
}

function starteBot(konfig) {

    const formular = document.querySelector("#einstellungen");
    const knopf = document.querySelector("#beitritt");

    let meeting = null;      // { sendeChat, verlasse }, solange der Bot im Meeting ist
    let tonKontext = null;
    let botName = konfig.bot_name;

    // ─── Einstellungen: Raum, Name, Verhalten ─────────────────

    // Die Auswahl zeigt immer, was der Server wirklich gelten lässt.
    function zeigeStand(stand) {
        zeigeVerhalten(stand.prompts, stand.prompt_datei, wechsleVerhalten);
    }

    function wechsleVerhalten(promptDatei) {
        frageServer("/einstellungen", { prompt_datei: promptDatei })
            .then(stand => {
                zeigeStand(stand);
                melde("Verhalten: " + verhaltensName(promptDatei));
            })
            .catch(fehler => {
                melde("Verhalten nicht geändert: " + fehler.message, true);
                frageServer("/einstellungen").then(zeigeStand).catch(() => {});
            });
    }

    fuelleFormular(konfig);

    frageServer("/einstellungen")
        .then(zeigeStand)
        .catch(fehler => melde(fehler.message, true));

    // ─── Satz → Server → Aktion ───────────────────────────────

    // Erst Ton → Text (/ton), dann der Satz an den Agenten (/transkript).
    async function liefereStueck(wav, sprecher) {
        const damals = meeting;   // Antworten zählen nur, solange der Bot in diesem Meeting ist
        const nachrichtId = crypto.randomUUID();
        const eintrag = neuerSatz(sprecher);   // steht sofort da, der Text folgt

        try {
            const { transkript } = await frageServer("/ton", { ton_base64: alsBase64(wav), nachricht_id: nachrichtId });

            if (!transkript || meeting !== damals) return;

            eintrag.setzeText(transkript);
            eintrag.wirdGeprueft(true);

            const aktion = await frageServer("/transkript", {
                text: transkript,
                sprecher: sprecher,
                nachricht_id: nachrichtId,
                zeitstempel: new Date().toISOString()
            });

            if (meeting && meeting === damals) fuehreAus(aktion);
        } catch (fehler) {
            melde(fehler.message, true);
        } finally {
            eintrag.schliesseAb();
        }
    }

    function fuehreAus(aktion) {
        if (aktion.aktion === "chat") {
            meeting.sendeChat(aktion.text);
            zeigeAntwort(botName, aktion.text);
        }
    }

    // ─── Beitreten und Verlassen ──────────────────────────────

    async function trittBei() {
        const eingabe = liesFormular();

        knopf.disabled = true;
        sperreFormular(true);
        zeigeZustand("verbindet");

        try {
            // Gleich beim Klick anlegen: ohne Nutzeraktion hält der Browser den Ton an.
            tonKontext = new AudioContext({ sampleRate: ABTASTRATE });

            // Der Server muss Raum und Namen kennen: fürs Protokoll, das Gedächtnis und den Prompt.
            zeigeStand(await frageServer("/einstellungen", { raum: eingabe.raum, bot_name: eingabe.botName }));
            botName = eingabe.botName;

            meeting = await starteSpuren({
                konfig: { ...konfig, raum: eingabe.raum, bot_name: eingabe.botName },
                tonKontext: tonKontext,
                beiMeldung: melde,
                beiStueck: liefereStueck,
                beiPegel: zeigePegel,
                beiSpurWeg: entfernePegel,
                beiAbbruch: (grund) => {
                    melde("Meeting verloren: " + grund, true);
                    raeumeAuf();
                }
            });

            zeigeZustand("drin");
            knopf.textContent = "Verlassen";
        } catch (fehler) {
            melde("Beitritt gescheitert: " + fehler.message, true);
            raeumeAuf();
        } finally {
            knopf.disabled = false;
        }
    }

    function verlasse() {
        meeting.verlasse();
        melde("Meeting verlassen");
        raeumeAuf();
    }

    // Zurück in den Ausgangszustand, egal ob verlassen, gescheitert oder abgebrochen.
    function raeumeAuf() {
        meeting = null;

        if (tonKontext) {
            tonKontext.close();
            tonKontext = null;
        }

        leerePegel();
        sperreFormular(false);
        zeigeZustand("draussen");
        knopf.textContent = "Beitreten";
    }

    // Der Knopf und die Eingabetaste in einem Feld lösen dasselbe aus.
    formular.onsubmit = (ereignis) => {
        ereignis.preventDefault();
        if (meeting) verlasse(); else trittBei();
    };

    knopf.disabled = false;
}
