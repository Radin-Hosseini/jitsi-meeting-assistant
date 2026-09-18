// Browser-Bot: tritt per Jitsi IFrame API bei, liefert Gesprochenes an server.py
// und führt die Antwort-Aktion aus. Einstellungen: konfig.json.
// Zwei Wege zum Text: "jitsi" (eingebaute Untertitel) oder "whisper" (Tab-Ton, siehe ton.js).
// "beide" lässt sie zum Vergleich nebeneinander laufen; den Agenten füttert dann nur Whisper.

const UNTERTITEL_VERZOEGERUNG_MS = 2000;   // bis Jitsi die Moderator-Rolle gesetzt hat
const UNBEKANNT = "Unbekannt";

function melde(text) {
    const zeile = document.createElement("div");
    zeile.textContent = new Date().toLocaleTimeString() + "  " + text;
    document.querySelector("#log").prepend(zeile);
}

// Skriptfehler wären sonst nur in der Browser-Konsole sichtbar.
window.addEventListener("error", (ereignis) => melde("SKRIPTFEHLER: " + ereignis.message));

// ─── Stoppuhr: Leertaste am Satzende ──────────────────────
// Die nächste Zeile jeder Quelle zeigt, wie viele Sekunden nach der Marke sie ankam.

let satzendeZeit = null;
let gemessen = {};

function abstandSeitMarke(quelle) {
    if (satzendeZeit === null || gemessen[quelle]) return "";

    gemessen[quelle] = true;
    const sekunden = (performance.now() - satzendeZeit) / 1000;
    return "+" + sekunden.toFixed(1).replace(".", ",") + " s";
}

document.addEventListener("keydown", (ereignis) => {
    if (ereignis.code !== "Space" || ereignis.repeat) return;

    ereignis.preventDefault();
    document.activeElement.blur();   // sonst drückt die Leertaste den Mitschnitt-Knopf

    satzendeZeit = performance.now();
    gemessen = {};
    melde("── Satzende markiert ──");
});

document.addEventListener("keyup", (ereignis) => {
    if (ereignis.code === "Space") ereignis.preventDefault();
});

// ─── Start ────────────────────────────────────────────────

fetch("konfig.json")
    .then(antwort => antwort.json())
    .then(konfig => starteBot(konfig))
    .catch(fehler => melde("konfig.json fehlt oder ist kaputt: " + fehler));

function starteBot(konfig) {

    const modus = konfig.transkription;
    const mitWhisper = modus === "whisper" || modus === "beide";
    const mitJitsi = modus === "jitsi" || modus === "beide";
    const nurVergleich = modus === "beide";

    const optionen = {
        roomName: konfig.raum,
        width: "100%",
        height: 700,
        parentNode: document.querySelector("#meet"),

        userInfo: {
            displayName: konfig.bot_name
        },

        // prejoinConfig greift auf dieser Instanz nicht (serverseitig gesperrt).
        configOverwrite: {
            startWithAudioMuted: true,
            startWithVideoMuted: true,
            prejoinPageEnabled: false,
            prejoinConfig: {
                enabled: false
            }
        }
    };

    const jitsi = new JitsiMeetExternalAPI(konfig.jitsi_domain, optionen);

    let eigeneId = null;

    jitsi.addEventListener("videoConferenceJoined", (ereignis) => {
        eigeneId = ereignis.id;
        melde("Beigetreten als " + ereignis.displayName);

        if (mitWhisper) {
            melde("Transkription über Whisper: bitte den Mitschnitt starten");
        }

        // Untertitel starten kann nur der Moderator = der erste im Raum.
        if (mitJitsi && konfig.untertitel_automatisch) {
            setTimeout(() => {
                jitsi.executeCommand("toggleSubtitles");
                melde("Untertitel angefordert (automatisch)");
            }, UNTERTITEL_VERZOEGERUNG_MS);
        }
    });

    jitsi.addEventListener("errorOccurred", (ereignis) => {
        melde("FEHLER: " + ereignis.name);
        console.log("FEHLER:", ereignis);
    });

    // ─── Gemeinsamer Weg: Satz → Server → Aktion ──────────────

    // Zeilenkopf: im Vergleichsmodus die Quelle, nach einer Leertasten-Marke der Abstand.
    function kopf(quelle) {
        const teile = [];
        if (nurVergleich) teile.push(quelle);

        const abstand = abstandSeitMarke(quelle);
        if (abstand) teile.push(abstand);

        return teile.length ? "[" + teile.join(" ") + "] " : "";
    }

    function sendeSatz(satz) {
        fetch(konfig.agenten_server_adresse, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...satz, zeitstempel: new Date().toISOString() })
        })
        .then(antwort => antwort.json())
        .then(fuehreAus)
        .catch(fehler => melde("Server nicht erreichbar: " + fehler));
    }

    function fuehreAus(daten) {
        console.log("SERVER SAGT:", daten);

        if (daten.aktion === "chat") {
            jitsi.executeCommand("sendChatMessage", daten.text);
        }
    }

    // ─── Weg 1: Jitsis eigene Transkription ───────────────────

    jitsi.addEventListener("transcribingStatusChanged", (ereignis) => {
        melde("Transkription: " + (ereignis.on ? "AN" : "AUS"));
    });

    jitsi.addEventListener("transcriptionChunkReceived", (ereignis) => {
        if (!mitJitsi) return;

        console.log("TRANSKRIPT:", ereignis);

        const transkript = ereignis.data;   // Nutzlast liegt unter event.data

        if (!transkript.final) {             // nur Endfassungen, keine Zwischenstände
            return;
        }

        melde(kopf("Jitsi") + transkript.participant.name + ": " + transkript.final);

        sendeSatz({
            text: transkript.final,
            sprecher: transkript.participant.name,
            nachricht_id: transkript.messageID,
            quelle: "jitsi",
            nur_vergleich: nurVergleich   // im Vergleichsmodus füttert nur Whisper den Agenten
        });
    });

    // ─── Weg 2: Tab-Ton → Whisper ─────────────────────────────

    if (!mitWhisper) return;

    // Im Tab-Ton sind alle Stimmen gemischt. Wer spricht, weiß nur Jitsi.
    let aktiverSprecher = null;
    let satzSprecher = UNBEKANNT;

    jitsi.addEventListener("dominantSpeakerChanged", (ereignis) => {
        aktiverSprecher = jitsi.getDisplayName(ereignis.id) || null;
    });

    function werSpricht() {
        if (aktiverSprecher) return aktiverSprecher;

        // Noch keine Meldung von Jitsi: bei nur einem Gast ist der Fall trotzdem klar.
        const gaeste = jitsi.getParticipantsInfo().filter(person => person.participantId !== eigeneId);
        return gaeste.length === 1 ? gaeste[0].displayName : UNBEKANNT;
    }

    // Erst Ton → Text (/ton), dann läuft der Satz denselben Weg wie einer von Jitsi.
    function sendeStueck(wav) {
        const sprecher = satzSprecher;
        const nachrichtId = crypto.randomUUID();

        fetch(konfig.ton_server_adresse, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ton_base64: alsBase64(wav), nachricht_id: nachrichtId })
        })
        .then(antwort => antwort.json())
        .then(daten => {
            if (!daten.transkript) return;

            melde(kopf("Whisper") + sprecher + ": " + daten.transkript);

            sendeSatz({
                text: daten.transkript,
                sprecher: sprecher,
                nachricht_id: nachrichtId,
                quelle: "whisper"
            });
        })
        .catch(fehler => melde("Server nicht erreichbar: " + fehler));
    }

    // ─── Knopf und Pegelanzeige ───────────────────────────────

    const knopf = document.querySelector("#mitschnitt");
    const pegelAnzeige = document.querySelector("#pegel");
    knopf.hidden = false;

    function zeigeBereit() {
        knopf.textContent = "Mitschnitt starten";
        knopf.onclick = starte;
        pegelAnzeige.textContent = "";
    }

    function zeigePegel(wert, istSprache) {
        pegelAnzeige.textContent = "Tonpegel " + wert + (istSprache ? " (Sprache)" : " (still)");
    }

    async function starte() {
        knopf.disabled = true;

        try {
            await starteMitschnitt({
                pauseMs: konfig.sprechpause_ms,
                beiSprache: () => { satzSprecher = werSpricht(); },   // zählt: wer zuletzt im Satz sprach
                beiStueck: sendeStueck,
                beiPegel: zeigePegel,
                beiEnde: () => { melde("Mitschnitt beendet"); zeigeBereit(); }
            });

            melde("Mitschnitt läuft");
            knopf.textContent = "Mitschnitt stoppen";
            knopf.onclick = stoppeMitschnitt;
        } catch (fehler) {
            melde("FEHLER: " + fehler.message);
            stoppeMitschnitt();
            zeigeBereit();
        } finally {
            knopf.disabled = false;
        }
    }

    zeigeBereit();
}

function alsBase64(puffer) {
    const bytes = new Uint8Array(puffer);
    let binaer = "";

    // In Blöcken, sonst sprengt ein langes Stück die Argumentgrenze von fromCharCode.
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binaer += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binaer);
}
