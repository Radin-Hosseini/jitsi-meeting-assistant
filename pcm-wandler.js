// Wandelt den Ton in 16-Bit-Rohdaten um und gibt ihn häppchenweise an die Seite weiter.
// Läuft als AudioWorklet in einem eigenen Thread.

class PcmWandler extends AudioWorkletProcessor {
    constructor(optionen) {
        super();

        const abtastrate = optionen.processorOptions.abtastrate;
        const haeppchenSekunden = optionen.processorOptions.haeppchenSekunden;

        this.haeppchenGroesse = abtastrate * haeppchenSekunden;
        this.puffer = new Int16Array(this.haeppchenGroesse);
        this.position = 0;
        this.laeuft = true;

        this.port.onmessage = (ereignis) => {
            if (ereignis.data === "stopp") {
                this.laeuft = false;
            }
        };
    }

    process(eingaben) {
        if (!this.laeuft) return false;

        const kanal = eingaben[0][0];   // erster Kanal, Mono
        if (!kanal) return true;

        for (let i = 0; i < kanal.length; i++) {
            const wert = Math.max(-1, Math.min(1, kanal[i]));
            this.puffer[this.position++] = wert < 0 ? wert * 0x8000 : wert * 0x7fff;

            if (this.position === this.haeppchenGroesse) {
                this.port.postMessage(this.puffer.slice());
                this.position = 0;
            }
        }
        return true;
    }
}

registerProcessor("pcm-wandler", PcmWandler);
