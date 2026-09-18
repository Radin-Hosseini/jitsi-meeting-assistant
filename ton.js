// Tab-Ton mitschneiden und an Sprechpausen in Sätze schneiden.
// Jeder fertige Satz geht als WAV (16 kHz, Mono) an die Funktion beiStueck. Nur Chrome, Edge, Opera.

const ABTASTRATE = 16000;
const HAEPPCHEN_SEKUNDEN = 0.1;
const HAEPPCHEN_MS = HAEPPCHEN_SEKUNDEN * 1000;

const PEGEL_SCHWELLE = 250;     // darüber gilt ein Häppchen als Sprache (16-Bit-Skala)
const VORLAUF_HAEPPCHEN = 3;    // Ton vor dem ersten lauten Häppchen mitnehmen
const MIN_SPRACHE_MS = 400;     // kürzere Stücke sind Klicks oder Räuspern
const MAX_STUECK_MS = 15000;    // spätestens dann wird geschnitten

let tonStrom = null;
let tonKontext = null;
let wandler = null;
let rueckrufe = null;

let vorlauf = [];
let stueck = [];
let spricht = false;
let stilleMs = 0;
let spracheMs = 0;

let hoechsterPegel = 0;
let haeppchenSeitAnzeige = 0;

// ─── Mitschnitt ───────────────────────────────────────────

// einstellungen: { pauseMs, beiSprache(), beiStueck(wav), beiPegel(wert, istSprache), beiEnde() }
async function starteMitschnitt(einstellungen) {
    // Der Browser fragt, was geteilt werden soll: diesen Tab wählen und „Tab-Audio teilen" anlassen.
    tonStrom = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { channelCount: 1, sampleRate: ABTASTRATE },
        preferCurrentTab: true,
        selfBrowserSurface: "include"
    });

    rueckrufe = einstellungen;

    if (tonStrom.getAudioTracks().length === 0) {
        throw new Error("Keine Tonspur geteilt. Im Dialog „Tab-Audio teilen“ aktivieren.");
    }

    tonKontext = new AudioContext({ sampleRate: ABTASTRATE });
    await tonKontext.audioWorklet.addModule("pcm-wandler.js");

    wandler = new AudioWorkletNode(tonKontext, "pcm-wandler", {
        processorOptions: { abtastrate: tonKontext.sampleRate, haeppchenSekunden: HAEPPCHEN_SEKUNDEN }
    });

    wandler.port.onmessage = (ereignis) => pruefeHaeppchen(ereignis.data);

    tonKontext.createMediaStreamSource(tonStrom).connect(wandler);
    wandler.connect(tonKontext.destination);

    // Feuert, wenn jemand in der Browser-Leiste auf „Teilen beenden" klickt.
    tonStrom.getAudioTracks()[0].addEventListener("ended", stoppeMitschnitt);
}

function stoppeMitschnitt() {
    if (wandler) { wandler.port.postMessage("stopp"); wandler.disconnect(); wandler = null; }
    if (tonStrom) { tonStrom.getTracks().forEach(spur => spur.stop()); tonStrom = null; }
    if (tonKontext) { tonKontext.close(); tonKontext = null; }

    vorlauf = [];
    stueck = [];
    spricht = false;

    if (rueckrufe) { rueckrufe.beiEnde(); rueckrufe = null; }
}

// ─── Sätze schneiden ──────────────────────────────────────

function pegel(haeppchen) {
    let summe = 0;
    for (let i = 0; i < haeppchen.length; i++) summe += haeppchen[i] * haeppchen[i];
    return Math.sqrt(summe / haeppchen.length);
}

function pruefeHaeppchen(haeppchen) {
    if (!rueckrufe) return;   // Nachzügler nach dem Stoppen

    const wert = pegel(haeppchen);
    const laut = wert > PEGEL_SCHWELLE;

    // Einmal pro Sekunde den lautesten Wert melden: zeigt, ob überhaupt Ton ankommt.
    hoechsterPegel = Math.max(hoechsterPegel, wert);
    if (++haeppchenSeitAnzeige * HAEPPCHEN_MS >= 1000) {
        rueckrufe.beiPegel(Math.round(hoechsterPegel), hoechsterPegel > PEGEL_SCHWELLE);
        hoechsterPegel = 0;
        haeppchenSeitAnzeige = 0;
    }

    if (laut) rueckrufe.beiSprache();

    if (!spricht) {
        vorlauf.push(haeppchen);
        if (vorlauf.length > VORLAUF_HAEPPCHEN) vorlauf.shift();

        if (laut) {
            spricht = true;
            stueck = vorlauf;
            vorlauf = [];
            stilleMs = 0;
            spracheMs = HAEPPCHEN_MS;
        }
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
        if (spracheMs >= MIN_SPRACHE_MS) {
            rueckrufe.beiStueck(baueWav(stueck));
        }
        spricht = false;
        stueck = [];
    }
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
