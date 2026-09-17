// Browser-Bot: tritt per Jitsi IFrame API bei, schickt finale Transkript-Sätze
// an server.py und führt die Antwort-Aktion aus. Einstellungen: konfig.json.

const UNTERTITEL_VERZOEGERUNG_MS = 2000;   // bis Jitsi die Moderator-Rolle gesetzt hat

function melde(text) {
    const zeile = document.createElement("div");
    zeile.textContent = new Date().toLocaleTimeString() + "  " + text;
    document.querySelector("#log").prepend(zeile);
}

fetch("konfig.json")
    .then(antwort => antwort.json())
    .then(konfig => starteBot(konfig))
    .catch(fehler => melde("konfig.json fehlt oder ist kaputt: " + fehler));

function starteBot(konfig) {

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

    jitsi.addEventListener("videoConferenceJoined", (ereignis) => {
        melde("Beigetreten als " + ereignis.displayName);

        // Untertitel starten kann nur der Moderator = der erste im Raum.
        if (konfig.untertitel_automatisch) {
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

    jitsi.addEventListener("transcribingStatusChanged", (ereignis) => {
        melde("Transkription: " + (ereignis.on ? "AN" : "AUS"));
    });

    jitsi.addEventListener("transcriptionChunkReceived", (ereignis) => {
        console.log("TRANSKRIPT:", ereignis);

        const transkript = ereignis.data;   // Nutzlast liegt unter event.data

        if (!transkript.final) {             // nur Endfassungen, keine Zwischenstände
            return;
        }

        melde(transkript.participant.name + ": " + transkript.final);

        fetch(konfig.agenten_server_adresse, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                text: transkript.final,
                sprecher: transkript.participant.name,
                nachricht_id: transkript.messageID,
                zeitstempel: new Date().toISOString()
            })
        })
        .then(antwort => antwort.json())
        .then(daten => {
            console.log("SERVER SAGT:", daten);

            if (daten.aktion === "chat") {
                jitsi.executeCommand("sendChatMessage", daten.text);
            }
        })
        .catch(fehler => melde("Server nicht erreichbar: " + fehler));
    });
}
