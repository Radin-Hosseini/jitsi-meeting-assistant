// Die Bot-Seite: alles, was man sieht. Keine Logik, nur Anzeige.
// Drei Bereiche: „Im Raum“ (wen der Bot hört), „Gespräch“ (Sätze und Antworten), „Ablauf“ (Meldungen).

const PEGEL_VOLL = 6000;   // ab diesem Tonpegel ist der Balken ganz gefüllt

const gespraech = document.querySelector("#gespraech");
const ablauf = document.querySelector("#ablauf");
const raumListe = document.querySelector("#im-raum");
const zustandAnzeige = document.querySelector("#zustand");

const raumFeld = document.querySelector("#raum");
const nameFeld = document.querySelector("#bot-name");
const verhaltenFeld = document.querySelector("#verhalten");

const pegelZeilen = new Map();   // Spur-ID → { zeile, namensfeld, status, balken }

function uhrzeit() {
    return new Date().toLocaleTimeString("de-DE");
}

// ─── Kopf ─────────────────────────────────────────────────

// Raum und Name: vorbelegt aus konfig.json, vor dem Beitritt änderbar.
function fuelleFormular(konfig) {
    const verweis = document.querySelector("#meeting-link");
    const zeigeVerweis = () => { verweis.href = "https://" + konfig.jitsi_domain + "/" + raumFeld.value.trim(); };

    raumFeld.value = konfig.raum;
    nameFeld.value = konfig.bot_name;
    raumFeld.oninput = zeigeVerweis;
    zeigeVerweis();
}

function liesFormular() {
    return { raum: raumFeld.value.trim(), botName: nameFeld.value.trim() };
}

function sperreFormular(gesperrt) {
    raumFeld.disabled = gesperrt;
    nameFeld.disabled = gesperrt;
}

// "prompts/faktenchecker.txt" → "Faktenchecker"
function verhaltensName(promptDatei) {
    const name = promptDatei.split("/").pop().replace(/\.txt$/, "").replaceAll("_", " ");
    return name.charAt(0).toUpperCase() + name.slice(1);
}

// Verhalten = Prompt-Datei. Die Auswahl kommt vom Server und lässt sich auch im Meeting umstellen.
function zeigeVerhalten(prompts, aktiv, beiWechsel) {
    verhaltenFeld.replaceChildren();

    for (const datei of prompts.includes(aktiv) ? prompts : [aktiv, ...prompts]) {
        verhaltenFeld.add(new Option(verhaltensName(datei), datei, false, datei === aktiv));
    }

    verhaltenFeld.disabled = false;
    verhaltenFeld.onchange = () => beiWechsel(verhaltenFeld.value);
}

// zustand: "draussen", "verbindet" oder "drin"
function zeigeZustand(zustand) {
    const texte = { draussen: "Nicht im Meeting", verbindet: "Verbindet", drin: "Im Meeting" };

    document.body.dataset.zustand = zustand;
    zustandAnzeige.textContent = texte[zustand];
}

// ─── Ablauf: Meldungen des Bots, neueste oben ─────────────

function melde(text, istFehler = false) {
    const zeile = document.createElement("div");
    zeile.className = istFehler ? "meldung fehler" : "meldung";

    const zeit = document.createElement("time");
    zeit.textContent = uhrzeit();

    zeile.append(zeit, " " + text);
    ablauf.prepend(zeile);
}

// ─── Gespräch: neueste Zeile unten ────────────────────────

function haengeAn(eintrag) {
    // Nur mitscrollen, wenn man ohnehin am Ende liest.
    const amEnde = gespraech.scrollHeight - gespraech.scrollTop - gespraech.clientHeight < 80;

    gespraech.append(eintrag);
    if (amEnde) gespraech.scrollTop = gespraech.scrollHeight;
}

function baueEintrag(name, klasse) {
    const eintrag = document.createElement("article");
    eintrag.className = klasse;

    const zeit = document.createElement("time");
    zeit.textContent = uhrzeit();

    const sprecher = document.createElement("div");
    sprecher.className = "name";
    sprecher.textContent = name;

    const text = document.createElement("p");
    text.className = "text";

    const inhalt = document.createElement("div");
    inhalt.append(sprecher, text);

    eintrag.append(zeit, inhalt);
    return { eintrag, text, inhalt };
}

// Ein Satz erscheint sofort mit Namen und füllt sich, sobald der Text da ist.
function neuerSatz(sprecher) {
    const { eintrag, text, inhalt } = baueEintrag(sprecher, "satz wartet");
    text.textContent = "wird transkribiert";

    const hinweis = document.createElement("div");
    hinweis.className = "hinweis";
    hinweis.textContent = "wird geprüft";
    hinweis.hidden = true;
    inhalt.append(hinweis);

    haengeAn(eintrag);

    return {
        setzeText: (satz) => {
            text.textContent = satz;
            eintrag.classList.remove("wartet");
        },
        // Solange das Sprachmodell über den Satz nachdenkt.
        wirdGeprueft: (laeuft) => { hinweis.hidden = !laeuft; },
        // Am Ende: Hinweis weg. Ein Eintrag, der nie einen Text bekam, verschwindet ganz.
        schliesseAb: () => {
            hinweis.hidden = true;
            if (eintrag.classList.contains("wartet")) eintrag.remove();
        }
    };
}

function zeigeAntwort(name, text) {
    const antwort = baueEintrag(name, "satz antwort");
    antwort.text.textContent = text;
    haengeAn(antwort.eintrag);
}

// ─── Im Raum: ein Pegelbalken pro Tonspur ─────────────────

function zeigePegel(spurId, name, wert, istSprache) {
    let eintrag = pegelZeilen.get(spurId);

    if (!eintrag) {
        const zeile = document.createElement("div");
        zeile.className = "person";

        const kopf = document.createElement("div");
        kopf.className = "person-kopf";

        const namensfeld = document.createElement("span");
        namensfeld.className = "person-name";

        const status = document.createElement("span");
        status.className = "person-status";

        const balken = document.createElement("div");
        balken.className = "pegel";
        balken.append(document.createElement("i"));

        kopf.append(namensfeld, status);
        zeile.append(kopf, balken);
        raumListe.append(zeile);

        eintrag = { zeile, namensfeld, status, balken };
        pegelZeilen.set(spurId, eintrag);
    }

    // Wurzel: leise Stimmen bleiben sichtbar, laute sprengen den Balken nicht.
    const anteil = Math.min(1, Math.sqrt(wert / PEGEL_VOLL));

    eintrag.namensfeld.textContent = name;
    eintrag.status.textContent = istSprache ? "spricht" : "still";
    eintrag.balken.style.setProperty("--anteil", Math.round(anteil * 100) + "%");
    eintrag.zeile.classList.toggle("spricht", istSprache);
}

function entfernePegel(spurId) {
    const eintrag = pegelZeilen.get(spurId);
    if (!eintrag) return;

    eintrag.zeile.remove();
    pegelZeilen.delete(spurId);
}

function leerePegel() {
    for (const spurId of [...pegelZeilen.keys()]) entfernePegel(spurId);
}
