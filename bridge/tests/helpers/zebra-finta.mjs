/**
 * Zebra FINTA per la simulazione di «Ultima etichetta» (G4-4), SOLO per prove: nessuna stampante, nessuna porta 9100,
 * nessuna coda di Windows, nessun PowerShell. Fuori dall'elenco FILES di scripts/package-logo.py: il servizio vero non la
 * carica mai (una prova lo controlla).
 *
 * Riceve i byte dal sender finto (creaSenderFinto, al posto di powershellSender: parametro `labelSender` di createSimulation
 * o `sender` di LabelPrinter): azione Invia (legge il file composto dal ponte) e azione Comando (Pausa → ~PP, Ripresa → ~PS,
 * gli stessi byte che costruisce stampa-raw.ps1). Divide i formati ^XA…^XZ e i comandi «~» con un lettore PROPRIO (non usa
 * core/zpl.mjs: è il controllo indipendente del criterio C4). Segna tutto in ora simulata.
 *
 * Modello (brief, parte 3, «Zebra finta»; N1-N13 nella parte 1):
 * - modo Strappo: un formato ricevuto si stampa subito se la Zebra non è in pausa, altrimenti resta tenuto (spia DATA);
 * - memoria della ristampa = l'ultimo formato stampato; la ristampa la chiede l'applicatore finto;
 * - un'etichetta stampata resta «presentata» (sul tampone) finché l'applicatore non la prende; le altre stampate aspettano
 *   dietro di lei, in ordine;
 * - ~PP: pausa dopo l'etichetta in corso (qui subito: nessuna etichetta è «in corso» tra due eventi); ~PS: esce dalla pausa
 *   e stampa i formati tenuti, in ordine;
 * - qualunque comando fuori da ~PP e ~PS è «comando vietato ricevuto» (C4 fallisce), come ^PP, ^JUS, ^JJ, setvar, do, ~JA,
 *   ^PR, ^LT, ^LH dentro un'etichetta;
 * - azione Stato: risponde come una coda pronta (PRONTA).
 */
import { readFileSync } from 'node:fs';

/** Risposte di stampa-raw.ps1, copiate da bridge/tests/halt.test.mjs (printer.mjs e halt.mjs leggono queste frasi). */
export const RISPOSTE = Object.freeze({
  INVIATA: Object.freeze({ ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' }),
  RIFIUTATA: Object.freeze({ ok: false, message: 'RIFIUTATA: Stampante non pronta (stato Paused): etichetta non inviata.' }),
  INCERTO: Object.freeze({ ok: false, message: 'ERRORE: ESITO INCERTO: etichetta uscita dalla coda dopo stati di errore o letture non riuscite (stati: Error): controllare se e\' stampata prima di ristamparla.' }),
  NON_RAGGIUNGIBILE: Object.freeze({ ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' }),
  PRONTA: Object.freeze({ ok: true, message: 'PRONTA' }),
});

/** Byte dei due soli comandi, come li costruisce stampa-raw.ps1 (azione Comando). */
export const BYTE_COMANDI = Object.freeze({ Pausa: '~PP', Ripresa: '~PS' });

/** Interruttori della Zebra finta, uno per ogni punto non dimostrabile (brief, parte 3); il primo valore è quello di base. */
export const VALORI_INTERRUTTORI = Object.freeze({
  ristampaInPausa: Object.freeze(['bloccata', 'eseguita']),            // N1
  ristampaRicordataInPausa: Object.freeze(['no', 'sì']),              // N2: sì = esce alla ripresa, prima dei formati tenuti
  applicatore: Object.freeze(['su-richiesta', 'pre-stampa']),         // N3 (usato dall'applicatore finto)
  codaVersoZebraInPausa: Object.freeze(['esce', 'resta']),            // N6: resta = NON RAGGIUNGIBILE dopo l'attesa
  statoWindowsInPausa: Object.freeze(['Normal', 'non-Normal']),       // N13: non-Normal = RIFIUTATA verso la Zebra in pausa
  psSenzaPausa: Object.freeze(['nessun-effetto', 'commuta']),         // N7
});
export const INTERRUTTORI_BASE = Object.freeze(Object.fromEntries(Object.entries(VALORI_INTERRUTTORI).map(([k, v]) => [k, v[0]])));

export function interruttori(valori = {}) {
  const out = { ...INTERRUTTORI_BASE };
  for (const [k, v] of Object.entries(valori)) {
    if (!(k in VALORI_INTERRUTTORI)) throw new Error(`Zebra finta: interruttore sconosciuto ${k}`);
    if (!VALORI_INTERRUTTORI[k].includes(v)) throw new Error(`Zebra finta: ${k} = ${v} non previsto (${VALORI_INTERRUTTORI[k].join(' | ')})`);
    out[k] = v;
  }
  return out;
}

/** Comandi vietati DENTRO un'etichetta (fuori dai dati dei campi): token esatti, ^PQ e ^PW restano ammessi. */
const VIETATI_IN_ETICHETTA = [
  [/\^PP/gi, '^PP'], [/\^JU/gi, '^JUS'], [/\^JJ/gi, '^JJ'], [/\^PR/gi, '^PR'], [/\^LT/gi, '^LT'], [/\^LH/gi, '^LH'],
  [/\bsetvar\b/gi, 'setvar'], [/\bdo\b/gi, 'do'], [/~[A-Za-z]{2}/g, null],
];

/** Campi di testo di un formato: { x, y, data } in ordine, con la posizione dell'ultimo ^FT o ^FO. */
function campi(formato) {
  const out = []; let pos = null;
  const re = /\^F([TO])(-?\d+),(-?\d+)|\^FD([\s\S]*?)\^FS/gi;
  for (const m of formato.matchAll(re)) {
    if (m[1]) pos = { x: Number(m[2]), y: Number(m[3]) };
    else out.push({ x: pos?.x ?? null, y: pos?.y ?? null, data: m[4] });
  }
  return out;
}

/** Legge un formato ^XA…^XZ: prodotto (codice PROVA-…), lotto (6 cifre), scadenza, IDENT. e comandi vietati. */
export function leggiFormato(formato) {
  const senzaDati = formato.replace(/\^FD[\s\S]*?\^FS/gi, '^FD^FS');
  const vietati = [];
  for (const [re, nome] of VIETATI_IN_ETICHETTA) for (const m of senzaDati.matchAll(re)) vietati.push(nome ?? m[0].toUpperCase());
  // Un «~» nei dati di un campo è un comando per la Zebra (ZebraDesigner lo scrive come \7E).
  for (const f of campi(formato)) if (f.data.includes('~')) vietati.push(`~ nei dati «${f.data}»`);
  const list = campi(formato);
  const nome = list.find(f => /PROVA/i.test(f.data) && !/^IDENT/i.test(f.data.trim()));
  const prodotto = nome ? (/PROVA-[A-Z0-9]+/i.exec(nome.data)?.[0] ?? nome.data.trim()) : null;
  const lotto = list.find(f => /^\d{6}$/.test(f.data))?.data ?? null;
  const scadenza = list.find(f => /^\d{2}\/\d{2}\/\d{4}$/.test(f.data))?.data ?? null;
  const scritta = list.find(f => /^IDENT\.?:?$/i.test(f.data.trim()));
  let ident = null;
  if (scritta) ident = list.find(f => f !== scritta && f.y !== null && Math.abs(f.y - scritta.y) <= 8 && !/^\d{6}$/.test(f.data))?.data ?? null;
  else ident = /^IDENT\.?:?\s+(\S.*)$/i.exec(list.find(f => /^IDENT\.?:?\s+\S/i.test(f.data.trim()))?.data.trim() ?? '')?.[1] ?? null;
  return { tipo: 'etichetta', testo: formato, prodotto, lotto, scadenza, ident, vietati };
}

/**
 * Divide i byte ricevuti: formati ^XA…^XZ, comandi «~» (solo ~PP e ~PS ammessi), tutto il resto vietato (comandi SGD
 * «! U1 setvar/do», JSON, testo o comandi ^ fuori da un formato).
 */
export function dividiByte(text) {
  const items = []; let i = 0;
  const clean = String(text).replace(/^﻿/, '');
  const fino = from => { let j = from + 1; while (j < clean.length && !/[\^~\r\n]/.test(clean[j])) j++; return j; };
  while (i < clean.length) {
    const c = clean[i];
    if (/\s/.test(c)) { i++; continue; }
    if (clean.slice(i, i + 3).toUpperCase() === '^XA') {
      const end = clean.toUpperCase().indexOf('^XZ', i + 3);
      if (end < 0) { items.push({ tipo: 'vietato', testo: clean.slice(i), motivo: 'formato ^XA senza ^XZ' }); break; }
      items.push(leggiFormato(clean.slice(i, end + 3)));
      i = end + 3; continue;
    }
    if (c === '~') {
      const cmd = clean.slice(i, i + 3).toUpperCase();
      if (cmd === '~PP' || cmd === '~PS') { items.push({ tipo: 'comando', cmd }); i += 3; continue; }
      const j = fino(i);
      items.push({ tipo: 'vietato', testo: clean.slice(i, j), motivo: `comando ${cmd} fuori dall'elenco (~PP, ~PS)` }); i = j; continue;
    }
    if (c === '!' || c === '{') {
      let j = i; while (j < clean.length && clean[j] !== '\n') j++;
      items.push({ tipo: 'vietato', testo: clean.slice(i, j).trim(), motivo: 'comando SGD (setvar, do…)' }); i = j; continue;
    }
    const j = fino(i);
    items.push({ tipo: 'vietato', testo: clean.slice(i, j), motivo: c === '^' ? 'comando ^ fuori da un formato' : 'testo fuori da un formato' }); i = j;
  }
  return items;
}

const inBreve = e => `${e.prodotto ?? '?'} lotto ${e.lotto ?? '?'} IDENT. ${e.ident ?? '?'}`;

export class ZebraFinta {
  /**
   * clock = { t } (orologio simulato, sim.clock); registro = RegistroSimulazione (facoltativo); valori = interruttori.
   * @param {{ clock: { t: number }, registro?: import('./registro-sim.mjs').RegistroSimulazione | null, valori?: Record<string, string> }} options
   */
  constructor({ clock, registro = null, valori = {} }) {
    this.clock = clock;
    this.registro = registro;
    this.sw = interruttori(valori);
    this.inPausa = false;
    /** @type {any[]} */
    this.tenuti = [];            // formati ricevuti in pausa (spia DATA)
    /** @type {any} */
    this.memoria = null;         // ultimo formato stampato: la ristampa ne fa una copia
    this.ristampeRicordate = 0;  // N2 con ristampaRicordataInPausa = sì
    /** @type {{ prodotto: string|null, lotto: string|null, ident: string|null, scadenza: string|null, copia: boolean }[]} */
    this.uscite = [];            // etichette stampate: la prima è quella presentata sul tampone
    /** @type {{ t: number, tipo: string, cmd?: string, prodotto?: string|null, lotto?: string|null, ident?: string|null, scadenza?: string|null, testo: string }[]} */
    this.ricevuto = [];          // tutto quello che è arrivato alla Zebra
    /** @type {{ t: number, cosa: string, perche: string }[]} */
    this.nonArrivato = [];       // invii che il sender ha fermato prima della Zebra (RIFIUTATA, rimasti in coda)
    /** @type {{ t: number, testo: string, motivo: string }[]} */
    this.vietati = [];           // ognuno fa fallire C4
    /** @type {{ t: number, cosa: string }[]} */
    this.eventi = [];
    /** @type {{ t: number, etichetta: object, copia: boolean }[]} */
    this.stampate = [];
    this.ristampe = { eseguite: 0, bloccate: 0, ricordate: 0, senzaMemoria: 0 };
    /** @type {{ da: number, a: number|null }[]} */
    this.serviceRequired = [];   // N4: solo registrato, l'effetto vero non si conosce
    /** @type {{ action: string, risposta: { ok: boolean, message: string }, consegna: boolean, trattieni: boolean }[]} */
    this.preparate = [];         // risposte preparate dalla prova (prossima)
    /** @type {{ action: string, command: string|null, rilascia: (o?: { risposta?: { ok: boolean, message: string }, consegna?: boolean }) => void } | null} */
    this.trattenuta = null;      // invio trattenuto (sender in attesa)
    /** @type {{ t: number, action: string, command?: string, esito: string|null }[]} */
    this.chiamate = [];          // ogni chiamata del sender
    /** @type {number | null} */
    this.oraEvento = null;
    /** Da chiamare prima di ogni cambio fatto dalla prova o dal sender: l'applicatore finto fa arrivare i cartoni già dovuti. */
    this.prima = () => {};
  }

  /**
   * Ora simulata di quello che succede adesso: quella dell'orologio, salvo l'arrivo di un cartone all'applicatore elaborato
   * più tardi (ritardo fotocellule → applicatore), che porta la sua ora (oraEvento).
   */
  get ora() { return this.oraEvento ?? this.clock.t; }

  get etichettaPresentata() { return this.uscite[0] ?? null; }

  /** Cambia un interruttore durante la prova (la sequenza resta nel registro). */
  imposta(nome, valore) { this.prima(); this.sw = interruttori({ ...this.sw, [nome]: valore }); this.#evento(`interruttore ${nome} = ${valore}`); }

  #evento(cosa, { riga = true } = {}) {
    this.eventi.push({ t: this.ora, cosa });
    if (riga) this.registro?.riga({ cosa: `Zebra finta: ${cosa}`, t: this.ora });
  }

  #vietato(testo, motivo) {
    this.vietati.push({ t: this.ora, testo, motivo });
    this.registro?.riga({ zebra: `COMANDO VIETATO RICEVUTO: ${testo} (${motivo})`, t: this.ora });
  }

  /** Byte arrivati alla Zebra (dal sender finto). */
  ricevi(text) {
    for (const item of dividiByte(text)) {
      if (item.tipo === 'etichetta') {
        this.ricevuto.push({ t: this.ora, tipo: 'etichetta', prodotto: item.prodotto, lotto: item.lotto, ident: item.ident, scadenza: item.scadenza, testo: item.testo });
        const row = this.registro?.riga({ zebra: `etichetta ${inBreve(item)}` });
        for (const v of item.vietati) this.#vietato(v, 'dentro un\'etichetta');
        if (this.inPausa) { this.tenuti.push(item); this.#evento(`etichetta ${item.prodotto} tenuta (in pausa, spia DATA)`); }
        else this.#stampa(item, false);
        if (row) row.inPausa = this.inPausa;
      } else if (item.tipo === 'comando') {
        this.ricevuto.push({ t: this.ora, tipo: 'comando', cmd: item.cmd, testo: item.cmd });
        // La colonna «in pausa» della riga del comando dice lo stato DOPO il comando.
        const row = this.registro?.riga({ zebra: item.cmd });
        if (item.cmd === '~PP') this.#pausa('~PP');
        else if (this.inPausa) this.#ripresa();
        else if (this.sw.psSenzaPausa === 'commuta') this.#pausa('~PS con la Zebra non in pausa: commuta (N7)');
        else this.#evento('~PS con la Zebra non in pausa: nessun effetto');
        if (row) row.inPausa = this.inPausa;
      } else {
        this.ricevuto.push({ t: this.ora, tipo: 'vietato', testo: item.testo });
        this.#vietato(item.testo, item.motivo);
      }
    }
  }

  #stampa(formato, copia) {
    const etichetta = { prodotto: formato.prodotto, lotto: formato.lotto, ident: formato.ident, scadenza: formato.scadenza, copia };
    this.uscite.push(etichetta);
    this.stampate.push({ t: this.ora, etichetta, copia });
    if (!copia) { this.memoria = formato; this.#evento(`stampa ${inBreve(formato)}`); }
    else this.eventi.push({ t: this.ora, cosa: `ristampa ${inBreve(formato)}` });
  }

  #pausa(perche) {
    this.inPausa = true;
    this.serviceRequired.push({ da: this.ora, a: null });
    this.#evento(`in pausa (${perche}); SERVICE REQUIRED attivo, solo registrato (N4)`);
  }

  #ripresa() {
    this.inPausa = false;
    const sr = this.serviceRequired.at(-1); if (sr && sr.a === null) sr.a = this.ora;
    this.#evento('fuori dalla pausa (~PS)');
    // N2: le ristampe chieste in pausa e ricordate escono per prime, prima dei formati tenuti.
    for (; this.ristampeRicordate > 0; this.ristampeRicordate--) if (this.memoria) { this.#stampa(this.memoria, true); this.#evento(`ristampa ricordata in pausa uscita alla ripresa: ${inBreve(this.memoria)} (N2)`); }
    const tenuti = this.tenuti; this.tenuti = [];
    for (const f of tenuti) this.#stampa(f, false);
  }

  /** RISTAMPA chiesta dall'applicatore: copia della memoria, salvo la pausa. */
  richiestaRistampa() {
    if (this.inPausa) {
      if (this.sw.ristampaInPausa === 'eseguita') {
        if (!this.memoria) { this.ristampe.senzaMemoria++; return; }
        this.ristampe.eseguite++; this.#stampa(this.memoria, true); this.#evento(`ristampa eseguita in pausa: ${inBreve(this.memoria)} (N1)`);
      } else if (this.sw.ristampaRicordataInPausa === 'sì') { this.ristampe.ricordate++; this.ristampeRicordate++; this.#evento('ristampa chiesta in pausa: ricordata, esce alla ripresa (N2)'); }
      else { this.ristampe.bloccate++; this.#evento('ristampa chiesta in pausa: bloccata'); }
      return;
    }
    if (!this.memoria) { this.ristampe.senzaMemoria++; return; }
    this.ristampe.eseguite++;
    this.#stampa(this.memoria, true);
  }

  /** L'applicatore prende l'etichetta presentata (o niente). */
  prendiEtichetta() { return this.uscite.shift() ?? null; }

  /** Zebra spenta e riaccesa (N8): via pausa, formati tenuti e memoria della ristampa. */
  spegnimento() {
    this.prima();
    this.inPausa = false; this.tenuti = []; this.memoria = null; this.ristampeRicordate = 0;
    const sr = this.serviceRequired.at(-1); if (sr && sr.a === null) sr.a = this.ora;
    this.#evento('spenta e riaccesa: niente pausa, niente formati tenuti, niente memoria della ristampa (N8)');
  }

  /**
   * Prossima risposta del sender per un'azione ('Invia' o 'Comando'), al posto di quella normale:
   * risposta (es. RISPOSTE.INCERTO), consegna (i byte arrivano alla Zebra: sì di base), trattieni (il sender resta in attesa
   * finché la prova non chiama zebra.trattenuta.rilascia(): per il riavvio a metà di un invio).
   */
  /**
   * @param {string} action
   * @param {{ risposta?: { ok: boolean, message: string }, consegna?: boolean, trattieni?: boolean }} [opzioni]
   */
  prossima(action, { risposta = RISPOSTE.INVIATA, consegna = true, trattieni = false } = {}) { this.preparate.push({ action, risposta, consegna, trattieni }); }

  /** Un invio fermato prima della Zebra (dal sender): resta nel registro, mai in ricevuto. */
  nonArrivati(text, perche) {
    for (const item of dividiByte(text)) {
      const cosa = item.tipo === 'etichetta' ? `etichetta ${inBreve(item)}` : item.tipo === 'comando' ? item.cmd : item.testo;
      this.nonArrivato.push({ t: this.ora, cosa, perche });
      this.registro?.riga({ zebra: `(non arrivato: ${perche}) ${cosa}` });
    }
  }

  /** Sequenza ricevuta in breve: «etichetta PROVA-A», «~PP»… (per il criterio C4). */
  /** @returns {string[]} */
  sequenza() { return this.ricevuto.map(r => r.tipo === 'etichetta' ? `etichetta ${r.prodotto}` : r.tipo === 'comando' ? String(r.cmd) : `VIETATO ${r.testo}`); }
}

/**
 * Sender finto da passare al ponte (labelSender / sender): stessa forma di powershellSender, risposte di stampa-raw.ps1.
 * prima() si chiama all'inizio di ogni invio (l'applicatore finto fa arrivare i cartoni già dovuti, così l'ordine nel tempo
 * simulato resta giusto). La consegna è nello stesso istante simulato: la latenza tra il tocco e il ~PP si simula prima della
 * lettura del ponte (la prova fa passare il tempo e i cartoni senza far girare il ponte). Unica eccezione: con
 * codaVersoZebraInPausa = resta la risposta NON RAGGIUNGIBILE arriva dopo l'attesa nella coda (waitMs, 15 s se manca), che passa
 * sull'orologio simulato.
 */
/**
 * @param {ZebraFinta} zebra
 * @param {{ prima?: () => void }} [options]
 * @returns {(args: { action: string, file?: string, command?: string, queue?: string, waitMs?: number, timeoutMs?: number, readOnly?: boolean, onChild?: Function }) => Promise<{ ok: boolean, message: string }>}
 */
export function creaSenderFinto(zebra, { prima = () => {} } = {}) {
  return async function senderFinto({ action, file, command, waitMs }) {
    prima(); zebra.prima();
    const call = { t: zebra.clock.t, action, ...(command ? { command } : {}), esito: null };
    zebra.chiamate.push(call);
    const reply = r => { call.esito = r.message; return r; };
    if (action === 'Stato') return reply(RISPOSTE.PRONTA);
    let text;
    if (action === 'Invia' && file && !command) text = readFileSync(file, 'utf8');
    else if (action === 'Comando' && !file && Object.hasOwn(BYTE_COMANDI, command)) text = BYTE_COMANDI[command];
    else {
      zebra.ricevuto.push({ t: zebra.clock.t, tipo: 'vietato', testo: `${action} ${command ?? ''}`.trim() });
      zebra.vietati.push({ t: zebra.clock.t, testo: `azione ${action} ${command ?? ''}${file ? ' con un file' : ''}`.trim(), motivo: 'azione fuori dall\'elenco (Invia, Comando Pausa/Ripresa, Stato)' });
      return reply({ ok: false, message: 'RIFIUTATA: azione non ammessa dalla Zebra finta.' });
    }
    const at = zebra.preparate.findIndex(p => p.action === action);
    if (at >= 0) {
      const p = zebra.preparate.splice(at, 1)[0];
      if (p.trattieni) {
        return new Promise(resolve => {
          zebra.trattenuta = { action, command: command ?? null, rilascia: ({ risposta = p.risposta, consegna = p.consegna } = {}) => {
            zebra.trattenuta = null;
            if (consegna) zebra.ricevi(text); else zebra.nonArrivati(text, 'invio trattenuto e non consegnato');
            resolve(reply(risposta));
          } };
        });
      }
      if (p.consegna) zebra.ricevi(text); else zebra.nonArrivati(text, `risposta preparata: ${p.risposta.message.slice(0, 40)}`);
      return reply(p.risposta);
    }
    // N13: Windows dice «non Normal» per la Zebra in pausa: lo script rifiuta prima di creare il lavoro.
    if (zebra.inPausa && zebra.sw.statoWindowsInPausa === 'non-Normal') { zebra.nonArrivati(text, 'RIFIUTATA, stato di Windows non Normal (N13)'); return reply(RISPOSTE.RIFIUTATA); }
    // N6: la coda di Windows non lascia uscire il lavoro verso la Zebra in pausa: lo script aspetta waitMs (queueWaitMs del
    // ponte, -AttesaSecondi di stampa-raw.ps1; 15 s se manca), poi lo toglie e risponde NON RAGGIUNGIBILE. L'attesa passa
    // sull'orologio simulato, come su Windows: i cartoni che arrivano all'applicatore in quel tempo arrivano prima della risposta.
    if (zebra.inPausa && zebra.sw.codaVersoZebraInPausa === 'resta') {
      const attesaMs = waitMs ?? 15_000;
      zebra.clock.t += attesaMs;
      prima(); zebra.prima();
      zebra.nonArrivati(text, 'rimasto nella coda di Windows e tolto (N6)');
      const s = Math.round(attesaMs / 1000);
      return reply(s === 15 ? RISPOSTE.NON_RAGGIUNGIBILE : { ok: false, message: RISPOSTE.NON_RAGGIUNGIBILE.message.replace('per 15 s', `per ${s} s`) });
    }
    zebra.ricevi(text);
    return reply(RISPOSTE.INVIATA);
  };
}
