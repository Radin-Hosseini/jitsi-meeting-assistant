// Meeting-Zugang: tritt mit lib-jitsi-meet bei, ohne sichtbares Jitsi-Fenster.
// Jitsi liefert die Tonspur jedes Teilnehmers einzeln. Jede Spur wird für sich in Sätze
// geschnitten (ton.js), dadurch steht der Sprecher fest, auch wenn mehrere gleichzeitig reden.

const BEITRITT_ZEITLIMIT_MS = 30000;

function ladeSkript(adresse) {
    return new Promise((geladen, gescheitert) => {
        const skript = document.createElement("script");
        skript.src = adresse;
        skript.onload = geladen;
        skript.onerror = () => gescheitert(new Error("Nicht ladbar: " + adresse));
        document.head.append(skript);
    });
}

// optionen: { konfig, tonKontext, beiMeldung(text, istFehler), beiStueck(wav, sprecher),
//             beiPegel(spurId, sprecher, wert, istSprache), beiSpurWeg(spurId), beiAbbruch(grund) }
// Ergebnis nach dem Beitritt: { sendeChat(text), verlasse() }
async function starteSpuren(optionen) {
    const { konfig, tonKontext, beiMeldung } = optionen;
    const instanz = "https://" + konfig.jitsi_domain;
    const raum = konfig.raum.toLowerCase();

    // Bibliothek und Verbindungsdaten kommen von der Jitsi-Instanz selbst.
    if (!window.JitsiMeetJS) {
        await ladeSkript(instanz + "/libs/lib-jitsi-meet.min.js");
        JitsiMeetJS.init();
        JitsiMeetJS.setLogLevel(JitsiMeetJS.logLevels.ERROR);
    }

    // config.js legt die globale Variable "config" an.
    if (!window.config) await ladeSkript(instanz + "/config.js");

    const verbindungsEreignis = JitsiMeetJS.events.connection;
    const konferenzEreignis = JitsiMeetJS.events.conference;

    const verbindung = new JitsiMeetJS.JitsiConnection(null, null, {
        hosts: config.hosts,
        serviceUrl: (config.websocket || config.bosh) + "?room=" + raum
    });

    const spuren = new Map();    // Spur-ID → { teilnehmerId, name, hoerer, trenne }
    let konferenz = null;
    let zustand = "verbindet";   // danach "drin", am Ende "beendet"

    const nameDer = (person) => (person && person.getDisplayName()) || "Unbekannt";
    const nameVon = (id) => nameDer(konferenz.getParticipantById(id));

    // ─── Eine Tonspur: mitschneiden und wieder lösen ──────────

    async function schneideMit(spur) {
        const spurId = spur.getId();
        const tonStrom = spur.getOriginalStream();

        // Chrome liefert den Ton einer fremden Spur erst, wenn sie an einem Audio-Element hängt.
        const hoerer = new Audio();
        hoerer.srcObject = tonStrom;
        hoerer.muted = true;
        hoerer.play().catch(() => {});

        const teilnehmerId = spur.getParticipantId();
        const eintrag = { teilnehmerId, name: nameVon(teilnehmerId), hoerer, trenne: null };
        spuren.set(spurId, eintrag);

        const trenne = await verbindeTonStrom(tonKontext, tonStrom, {
            pauseMs: konfig.sprechpause_ms,
            beiStueck: (wav) => optionen.beiStueck(wav, eintrag.name),
            beiPegel: (wert, istSprache) => optionen.beiPegel(spurId, eintrag.name, wert, istSprache)
        });

        // Während des Wartens kann die Spur schon wieder entfernt worden sein.
        if (spuren.get(spurId) === eintrag) eintrag.trenne = trenne; else trenne();
    }

    function entferne(spurId) {
        const eintrag = spuren.get(spurId);
        if (!eintrag) return;

        if (eintrag.trenne) eintrag.trenne();
        eintrag.hoerer.srcObject = null;
        spuren.delete(spurId);
        optionen.beiSpurWeg(spurId);
    }

    function trenneAlles() {
        for (const spurId of [...spuren.keys()]) entferne(spurId);
        Promise.resolve().then(() => verbindung.disconnect()).catch(() => {});
    }

    // ─── Beitritt ─────────────────────────────────────────────

    return new Promise((beigetreten, gescheitert) => {

        // Ein Ende für alle Fehler: vor dem Beitritt scheitert das Versprechen, danach meldet beiAbbruch.
        function beende(grund) {
            if (zustand === "beendet") return;

            const warDrin = zustand === "drin";
            zustand = "beendet";
            clearTimeout(zeitlimit);
            trenneAlles();

            if (warDrin) optionen.beiAbbruch(grund); else gescheitert(new Error(grund));
        }

        const zeitlimit = setTimeout(() => beende("keine Antwort von Jitsi"), BEITRITT_ZEITLIMIT_MS);

        function betrittKonferenz() {
            // Ohne Direktverbindung: der Ton kommt immer über den Server, auch zu zweit.
            konferenz = verbindung.initJitsiConference(raum, { p2p: { enabled: false } });

            konferenz.on(konferenzEreignis.CONFERENCE_FAILED, (grund) => beende("Jitsi lehnt ab (" + grund + ")"));
            konferenz.on(konferenzEreignis.KICKED, () => beende("aus dem Meeting entfernt"));

            konferenz.on(konferenzEreignis.CONFERENCE_JOINED, () => {
                if (zustand !== "verbindet") return;

                zustand = "drin";
                clearTimeout(zeitlimit);
                beiMeldung("Beigetreten als " + konfig.bot_name);

                beigetreten({
                    sendeChat: (text) => konferenz.sendTextMessage(text),
                    verlasse: () => {
                        if (zustand !== "drin") return;

                        zustand = "beendet";
                        Promise.resolve().then(() => konferenz.leave()).catch(() => {}).finally(trenneAlles);
                    }
                });
            });

            // Beim eigenen Abgang meldet Jitsi alle anderen als gegangen, das gehört nicht in den Ablauf.
            konferenz.on(konferenzEreignis.USER_JOINED, (id) => beiMeldung("Teilnehmer da: " + nameVon(id)));
            konferenz.on(konferenzEreignis.USER_LEFT, (id, person) => {
                if (zustand === "drin") beiMeldung("Teilnehmer weg: " + nameDer(person));
            });

            konferenz.on(konferenzEreignis.DISPLAY_NAME_CHANGED, (id, name) => {
                for (const spur of spuren.values()) {
                    if (spur.teilnehmerId === id) spur.name = name;
                }
            });

            konferenz.on(konferenzEreignis.TRACK_ADDED, (spur) => {
                if (spur.isLocal() || spur.getType() !== "audio") return;

                schneideMit(spur).catch(fehler => beiMeldung("Tonspur nicht lesbar: " + fehler.message, true));
            });

            konferenz.on(konferenzEreignis.TRACK_REMOVED, (spur) => entferne(spur.getId()));

            konferenz.setDisplayName(konfig.bot_name);
            konferenz.join();
        }

        verbindung.addEventListener(verbindungsEreignis.CONNECTION_FAILED, (grund) => {
            beende("keine Verbindung zu Jitsi (" + grund + ")");
        });

        verbindung.addEventListener(verbindungsEreignis.CONNECTION_DISCONNECTED, () => {
            beende("Verbindung zu Jitsi getrennt");
        });

        verbindung.addEventListener(verbindungsEreignis.CONNECTION_ESTABLISHED, () => {
            try {
                betrittKonferenz();
            } catch (fehler) {
                beende(fehler.message);
            }
        });

        verbindung.connect();
    });
}
