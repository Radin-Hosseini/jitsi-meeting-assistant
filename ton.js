// Einen Tonstrom an Sprechpausen in Sätze schneiden.
// Jeder fertige Satz geht als WAV (16 kHz, Mono) an beiStueck.

const ABTASTRATE = 16000;
const HAEPPCHEN_SEKUNDEN = 0.1;
const HAEPPCHEN_MS = HAEPPCHEN_SEKUNDEN * 1000;

const PEGEL_SCHWELLE = 250;     // darüber gilt ein Häppchen als Sprache (16-Bit-Skala)
const VORLAUF_HAEPPCHEN = 3;    // so viel Ton vor dem ersten lauten Häppchen kommt mit
const MIN_SPRACHE_MS = 400;     // kürzere Stücke sind Klicks oder Räuspern
const MAX_STUECK_MS = 15000;    // spätestens dann wird geschnitten
const PEGEL_TAKT_MS = 200;      // so oft wird der Tonpegel gemeldet

const WANDLER_ADRESSE = "pcm-wandler.js";

// ─── Sätze schneiden ──────────────────────────────────────

function pegel(haeppchen) {
    let summe = 0;
    for (let i = 0; i < haeppchen.length; i++) summe += haeppchen[i] * haeppchen[i];
    return Math.sqrt(summe / haeppchen.length);
}

// Eigener Zustand pro Tonquelle. Gibt die Funktion zurück, die jedes Häppchen prüft.
// rueckrufe: { pauseMs, beiStueck(wav), beiPegel(wert, istSprache) }
function erzeugeSatzschneider(rueckrufe) {
    let vorlauf = [];
    let stueck = [];
    let spricht = false;
    let stilleMs = 0;
    let spracheMs = 0;

    let hoechsterPegel = 0;
    let haeppchenSeitAnzeige = 0;

    return function pruefeHaeppchen(haeppchen) {
        const wert = pegel(haeppchen);
        const laut = wert > PEGEL_SCHWELLE;

        // Regelmäßig den lautesten Wert melden: zeigt, ob überhaupt Ton ankommt.
        hoechsterPegel = Math.max(hoechsterPegel, wert);
        if (++haeppchenSeitAnzeige * HAEPPCHEN_MS >= PEGEL_TAKT_MS) {
            rueckrufe.beiPegel(Math.round(hoechsterPegel), hoechsterPegel > PEGEL_SCHWELLE);
            hoechsterPegel = 0;
            haeppchenSeitAnzeige = 0;
        }

        if (!spricht && !laut) {
            vorlauf.push(haeppchen);
            if (vorlauf.length > VORLAUF_HAEPPCHEN) vorlauf.shift();
            return;
        }

        if (!spricht) {
            spricht = true;
            stueck = [...vorlauf, haeppchen];
            vorlauf = [];
            stilleMs = 0;
            spracheMs = HAEPPCHEN_MS;
            return;
        }

        stueck.push(haeppchen);

        if (laut) {
            stilleMs = 0;
            spracheMs += HAEPPCHEN_MS;
        } else {
            stilleMs += HAEPPCHEN_MS;
        }

        const satzZuEnde = stilleMs >= rueckrufe.pauseMs;
        const zuLang = stueck.length * HAEPPCHEN_MS >= MAX_STUECK_MS;

        if (satzZuEnde || zuLang) {
            if (spracheMs >= MIN_SPRACHE_MS) rueckrufe.beiStueck(baueWav(stueck));
            spricht = false;
            stueck = [];
        }
    };
}

// ─── Tonstrom anschließen ─────────────────────────────────

// Hängt einen Tonstrom an Wandler und Satzschneider. Gibt die Funktion zum Trennen zurück.
// tonKontext muss mit ABTASTRATE laufen: new AudioContext({ sampleRate: ABTASTRATE })
async function verbindeTonStrom(tonKontext, tonStrom, rueckrufe) {
    await tonKontext.audioWorklet.addModule(WANDLER_ADRESSE);

    const wandler = new AudioWorkletNode(tonKontext, "pcm-wandler", {
        processorOptions: { haeppchenSekunden: HAEPPCHEN_SEKUNDEN }
    });

    const pruefeHaeppchen = erzeugeSatzschneider(rueckrufe);
    let verbunden = true;

    wandler.port.onmessage = (ereignis) => {
        if (verbunden) pruefeHaeppchen(ereignis.data);   // Nachzügler nach dem Trennen verwerfen
    };

    const quelle = tonKontext.createMediaStreamSource(tonStrom);
    quelle.connect(wandler);

    // Ohne Anschluss ans Ziel ruft der Browser den Wandler nicht auf. Zu hören ist nichts, er gibt Stille aus.
    wandler.connect(tonKontext.destination);

    return function trenne() {
        verbunden = false;
        wandler.port.postMessage("stopp");
        quelle.disconnect();
        wandler.disconnect();
    };
}

// ─── WAV-Datei bauen ──────────────────────────────────────

function baueWav(haeppchenListe) {
    const anzahl = haeppchenListe.reduce((summe, haeppchen) => summe + haeppchen.length, 0);
    const puffer = new ArrayBuffer(44 + anzahl * 2);
    const sicht = new DataView(puffer);

    const schreibeText = (stelle, text) => {
        for (let i = 0; i < text.length; i++) sicht.setUint8(stelle + i, text.charCodeAt(i));
    };

    // Dateikopf: 16 Bit, Mono, unkomprimiert
    schreibeText(0, "RIFF");
    sicht.setUint32(4, 36 + anzahl * 2, true);
    schreibeText(8, "WAVE");
    schreibeText(12, "fmt ");
    sicht.setUint32(16, 16, true);
    sicht.setUint16(20, 1, true);
    sicht.setUint16(22, 1, true);
    sicht.setUint32(24, ABTASTRATE, true);
    sicht.setUint32(28, ABTASTRATE * 2, true);
    sicht.setUint16(32, 2, true);
    sicht.setUint16(34, 16, true);
    schreibeText(36, "data");
    sicht.setUint32(40, anzahl * 2, true);

    let stelle = 44;
    for (const haeppchen of haeppchenListe) {
        for (let i = 0; i < haeppchen.length; i++, stelle += 2) sicht.setInt16(stelle, haeppchen[i], true);
    }

    return puffer;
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
