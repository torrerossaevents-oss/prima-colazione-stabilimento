/**
 * Registro della simulazione di «Ultima etichetta» (G4-4), SOLO per prove: una riga per ogni cosa che succede, in ora
 * simulata (l'orologio del ponte simulato, mai l'ora vera), così il rapporto è riproducibile.
 * Colonne del rapporto (brief, parte 3): ora simulata | cosa è successo | cosa ha ricevuto la Zebra finta | in pausa sì/no |
 * cartone n. → etichetta messa. Nessun identificativo del gestionale: solo codici PROVA.
 * Fuori dall'elenco FILES di scripts/package-logo.py: il servizio vero non lo carica mai.
 */

/** Ora simulata in ora italiana, «08:00:12.5» (il secondo decimale solo se serve). */
export function oraSimulata(t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  const tenths = Math.floor((t % 1000) / 100);
  return `${p.hour}:${p.minute}:${p.second}${tenths ? `.${tenths}` : ''}`;
}

/** Giorno simulato «13/11/2026», per le righe che cambiano giorno (notte, mattino). */
export function giornoSimulato(t) {
  return new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(t));
}

/** Etichetta in breve: «PROVA-A lotto 261214 IDENT. 1/A», oppure «nessuna». */
export function etichettaInBreve(e) {
  if (!e) return 'nessuna';
  return `${e.prodotto ?? '?'} lotto ${e.lotto ?? '?'} IDENT. ${e.ident ?? '?'}${e.copia ? ' (ristampa)' : ''}`;
}

export class RegistroSimulazione {
  /**
   * clock = { t } dell'orologio simulato (sim.clock); inPausa = funzione che dice se la Zebra finta è in pausa adesso.
   * @param {{ clock: { t: number }, inPausa?: () => boolean | null }} options
   */
  constructor({ clock, inPausa = () => null }) {
    this.clock = clock;
    this.inPausa = inPausa;
    this.t0 = clock.t;
    /** @type {{ t: number, ms: number, cosa: string|null, zebra: string|null, inPausa: boolean|null, cartone: { n: number, prodotto: string, etichetta: object|null }|null }[]} */
    this.righe = [];
  }

  /** Riparte da adesso (le righe restano). */
  inizio() { this.t0 = this.clock.t; }

  /**
   * Una riga: cosa (passo o stato), zebra (cosa ha ricevuto), cartone ({ n, prodotto, etichetta }); t = ora simulata (adesso).
   * @param {{ cosa?: string|null, zebra?: string|null, cartone?: { n: number, prodotto: string, etichetta: object|null }|null, t?: number }} [r]
   */
  riga({ cosa = null, zebra = null, cartone = null, t = this.clock.t } = {}) {
    const row = { t, ms: t - this.t0, cosa, zebra, inPausa: this.inPausa(), cartone };
    this.righe.push(row);
    return row;
  }

  /** Passo della prova (avvio, tocco, CHIUDI, stato della pagina…). @param {string} cosa */
  passo(cosa) { return this.riga({ cosa }); }

  /** Righe in ordine di ora simulata (a parità di ora, nell'ordine in cui sono state scritte). */
  ordinate() { return this.righe.map((r, i) => ({ r, i })).sort((x, y) => x.r.t - y.r.t || x.i - y.i).map(x => x.r); }

  /** Righe pronte per la tabella del rapporto: [ora, cosa, zebra, pausa, cartone]. @returns {string[][]} */
  tabella() {
    return this.ordinate().map(r => [
      oraSimulata(r.t),
      r.cosa ?? '',
      r.zebra ?? '',
      r.inPausa === null ? '' : r.inPausa ? 'sì' : 'no',
      r.cartone ? `${r.cartone.n} (${r.cartone.prodotto}) → ${etichettaInBreve(r.cartone.etichetta)}` : '',
    ]);
  }
}
