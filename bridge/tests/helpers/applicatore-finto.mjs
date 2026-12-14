/**
 * Applicatore FINTO per la simulazione di «Ultima etichetta» (G4-4), SOLO per prove. Fuori dall'elenco FILES di
 * scripts/package-logo.py.
 *
 * Collegato a passCarton del PLC simulato (collega(plc) avvolge il metodo dell'istanza, core/sim-plc.mjs resta com'è): ogni
 * cartone passa dalle fotocellule (conteggio vero del ponte) e, dopo `ritardoMs` di tempo simulato, dall'applicatore. Il
 * ritardo è un parametro perché la posizione vera dell'applicatore è sconosciuta (N11).
 *
 * Su ogni cartone segna: numero, prodotto che sta passando davvero (`prodotto`, deciso dalla prova), etichetta messa
 * (prodotto, lotto, IDENT. letti dai byte ricevuti dalla Zebra finta) oppure «nessuna».
 * - su-richiesta: quando arriva il cartone, se non c'è un'etichetta presentata chiede la RISTAMPA, poi prende l'etichetta;
 * - pre-stampa: prende l'etichetta presentata e chiede subito la RISTAMPA, che resta sul tampone per il cartone dopo (N3).
 */

export class ApplicatoreFinto {
  /**
   * zebra = ZebraFinta; clock = { t } simulato; modo = su-richiesta | pre-stampa (di base l'interruttore della Zebra).
   * @param {{ zebra: import('./zebra-finta.mjs').ZebraFinta, clock: { t: number }, registro?: import('./registro-sim.mjs').RegistroSimulazione | null, ritardoMs?: number, modo?: string }} options
   */
  constructor({ zebra, clock, registro = null, ritardoMs = 0, modo = zebra.sw.applicatore }) {
    if (!['su-richiesta', 'pre-stampa'].includes(modo)) throw new Error(`Applicatore finto: modo ${modo} non previsto`);
    if (!(Number.isFinite(ritardoMs) && ritardoMs >= 0)) throw new Error('Applicatore finto: ritardo non valido');
    this.zebra = zebra; this.clock = clock; this.registro = registro; this.ritardoMs = ritardoMs; this.modo = modo;
    /** @type {string | null} */
    this.prodotto = null;   // prodotto che passa davvero adesso (lo decide la prova)
    this.n = 0;
    /** @type {{ n: number, prodotto: string, tFotocellule: number, at: number }[]} */
    this.inArrivo = [];     // cartoni passati dalle fotocellule e non ancora all'applicatore, in ordine
    /** @type {{ n: number, prodotto: string, tFotocellule: number, t: number, etichetta: { prodotto: string|null, lotto: string|null, ident: string|null, scadenza: string|null, copia: boolean }|null }[]} */
    this.cartoni = [];
  }

  /** Avvolge plc.passCarton dell'istanza: il cartone conta per il ponte (fotocellule) e poi va all'applicatore. @param {{ passCarton: Function }} plc */
  collega(plc) {
    const passa = plc.passCarton.bind(plc);
    plc.passCarton = (...args) => { this.avanza(); passa(...args); this.#fotocellule(); };
    return this;
  }

  #fotocellule() {
    const t = this.clock.t;
    this.inArrivo.push({ n: ++this.n, prodotto: this.prodotto ?? 'non indicato', tFotocellule: t, at: t + this.ritardoMs });
    this.avanza();
  }

  /** Fa arrivare all'applicatore i cartoni già dovuti all'ora simulata `adesso`, in ordine. */
  avanza(adesso = this.clock.t) {
    while (this.inArrivo.length && this.inArrivo[0].at <= adesso) this.#arriva(this.inArrivo.shift());
  }

  #arriva(c) {
    let etichetta;
    // Quello che il cartone fa fare alla Zebra (ristampa, ristampa bloccata) succede all'ora del suo arrivo.
    this.zebra.oraEvento = c.at;
    try {
      if (this.modo === 'su-richiesta') {
        if (!this.zebra.etichettaPresentata) this.zebra.richiestaRistampa();
        etichetta = this.zebra.prendiEtichetta();
      } else {
        etichetta = this.zebra.prendiEtichetta();
        this.zebra.richiestaRistampa();
      }
    } finally { this.zebra.oraEvento = null; }
    const row = { n: c.n, prodotto: c.prodotto, tFotocellule: c.tFotocellule, t: c.at, etichetta };
    this.cartoni.push(row);
    this.registro?.riga({ t: c.at, cartone: { n: c.n, prodotto: c.prodotto, etichetta } });
  }

  /**
   * Totali per prodotto che passa: { [prodotto]: { cartoni, nessuna, conEtichetta: { [prodotto dell'etichetta]: n } } }.
   * Per il rapporto: «cartoni di A: 10, con l'etichetta di A: 10…».
   * @returns {Record<string, { cartoni: number, nessuna: number, conEtichetta: Record<string, number> }>}
   */
  totali() {
    /** @type {Record<string, { cartoni: number, nessuna: number, conEtichetta: Record<string, number> }>} */
    const out = {};
    for (const c of this.cartoni) {
      const r = out[c.prodotto] ??= { cartoni: 0, nessuna: 0, conEtichetta: {} };
      r.cartoni++;
      if (!c.etichetta) r.nessuna++;
      else r.conEtichetta[c.etichetta.prodotto ?? '?'] = (r.conEtichetta[c.etichetta.prodotto ?? '?'] ?? 0) + 1;
    }
    return out;
  }
}
