/**
 * Pedane con codice, base (pezzo P1, 15/12/2026; architetto.md v3.1, «Modello»). Tutto dietro l'interruttore
 * `palletCfg.on`: a interruttore spento (o mai acceso) lo stato non ha `pallets` né `palletCfg` e il gestionale lavora
 * esattamente come prima (prova di confronto in tests/pallets-base.test.ts).
 *
 * Regole fisse:
 * - il lotto è l'unica verità: nessuna azione delle pedane cambia Lot.quantity;
 * - una pedana ha righe [lotId, cartoni] come LoadPallet; intera / resto / mista le calcola il gestionale;
 * - le letture vanno nello storico (riga `pallet.read` di workspace_audit, ognuna subito), mai nello stato: nello stato
 *   resta solo `u` (ora dell'ultima lettura) della pedana;
 * - il testo `detail` di una lettura ha un formato fisso con « · », scritto e letto solo da readDetail / parseReadDetail.
 */

/** Stato della pedana: b = PEDANA NUOVA bianca, n = senza posto, c = in cella, k = in uscita, x = partita, z = chiusa. */
export type PalletStatus = 'b' | 'n' | 'c' | 'k' | 'x' | 'z';
export const PALLET_STATUSES: readonly PalletStatus[] = ['b', 'n', 'c', 'k', 'x', 'z'];

/** Una pedana (chiavi corte: lo stato ha un limite di 2 MB e la parte pedane ≤ 150 kB, criterio C7). */
export type CellPallet = {
  /** Codice P + aammgg + 4 cifre, mai riusato. */
  c: string;
  s: PalletStatus;
  /** Righe [lotId, cartoni]. */
  r: [string, number][];
  /** Posto (cartello L, es. LA03). */
  l?: string;
  /** Ordine a cui è destinata (pedana in uscita). */
  o?: string;
  /** Lavorazione da cui è nata. */
  src?: string;
  /** Fogli stampati (contatore). */
  f?: number;
  /** Ora dell'ultima stampa del foglio (ISO). */
  fs?: string;
  /** Ultima lettura (ISO): l'unico segno delle letture nello stato. */
  u?: string;
  /** Giorno dell'ultimo cambio di stato (AAAA-MM-GG): partite e chiuse restano 7 giorni, poi archivio. */
  d?: string;
  /** Motivo (chiusura, annullamento). */
  why?: string;
  /** Falso se il gesto è ancora da confermare. */
  ok?: false;
  /** Numero dell'uscita con cui è partita (revisione PR #89, A1): solo pedane partite con la regola nuova. */
  e?: number;
  /** Ora del server (ISO) dell'ultimo gesto sulla pedana: «Annulla l'ultima» misura i 2 minuti da qui, non dall'ora dell'iPad. */
  t?: string;
  /**
   * Revisione PR #89, secondo giro (A1): pedana in uscita «forse partita» con l'uscita q. Più combinazioni di pedane
   * coprivano i cartoni partiti: nessuna è segnata partita a caso, il magazziniere legge in cella quelle rimaste.
   */
  q?: number;
  /** Revisione PR #89, secondo giro (D1): merce tornata da «Non parte più» dell'uscita st. FERMO finché il lotto è bloccato. */
  st?: number;
  /**
   * Revisione PR #89, terzo giro (D1): cartoni stornati per lotto su questa pedana [lotId, cartoni]. Con st e senza sc
   * (stati di prova di prima) = tutte le righe. Si toglie con lo sblocco del lotto; Sposta porta solo i cartoni spostati.
   */
  sc?: [string, number][];
  /**
   * Revisione PR #89, ricontrollo 89c (difetto 1 dei dati): pedana partita con una divisione «per codice» fra queste
   * uscite (nota «partite insieme»): la sua uscita e non è sicura. «Non parte più» di una di queste uscite non sceglie a
   * caso le pedane tornate: tornano tutte «da confermare» (palletsNotLeft).
   * Su una pedana caricata (k), anche un'uscita sola (correzione 2 della chiusura 89c): le uscite con cui è partita al suo
   * posto una pedana uguale (scelta per codice). Se parte con un'altra uscita, le uscite delle due pedane sono incerte (eu
   * su tutte e due). Si toglie quando torna in cella. Prove A1-3b-10…13 (tests/rev89c-t1-chiusura.test.ts).
   */
  eu?: number[];
};

/** Cartoni partiti con l'uscita e dell'ordine o non ancora attribuiti a una pedana (A1, secondo giro): righe [lotId, cartoni]. */
export type PalletOpen = { o: string; e: number; r: [string, number][] };
/** Interruttore e contatori. blank = fogli PEDANA NUOVA bianchi rimasti. open = uscite con pedane «da confermare». */
/**
 * Revisione 89d, gruppo u1: storno non localizzato. «Non parte più» dell'uscita e dell'ordine o con merce del lotto l
 * (n cartoni, per eccesso) che il gestionale non sa su quale pedana fisica stia: FERMO su tutte le candidate c (w = su
 * tutte le pedane del lotto) finché il lotto è bloccato (reteFermo in pallets-move.ts). d = giorno. t (correzione 4 89f) =
 * ora del server della partenza stornata; cw = codici entrati in c solo per w (non candidate vere). Una pedana di cw caricata
 * per un altro ordine prima di t e mai toccata dopo è pulita (cleanBefore in pallets-move.ts).
 */
export type PalletStorno = { o: string; e: number; l: string; n: number; c: string[]; w?: true; d: string; t?: string; cw?: string[] };
/** Revisione 89d, gruppo u1: registro delle scelte per codice dell'ordine o (settleOrder): uscite e e pedane c. */
export type PalletChoice = { o: string; d: string; e: number[]; c: string[] };
/**
 * Sesto giro 89f (rilievo A1 del reparto, 18/12/2026): registro dei ritorni dell'ordine o. Pedane c tornate in cella
 * («È qui», «Scarica», «Annulla pronto») quando potevano essere sul camion con le uscite e; w = una era partita a carta.
 * «Non parte più» le tiene fra le candidate della rete del lotto (stornoNet in pallets-load.ts). d = giorno.
 */
export type PalletBack = { o: string; d: string; e: number[]; c: string[]; w?: true };
export type PalletCfg = { on: boolean; seq: number; err?: string; blank: number; open?: PalletOpen[]; sv?: PalletStorno[]; tw?: PalletChoice[]; rb?: PalletBack[] };

export type PalletOutcome = 'ok' | 'att' | 'fermo';
export const PALLET_OUTCOMES: readonly PalletOutcome[] = ['ok', 'att', 'fermo'];

/** Una lettura (una scansione della pistola), giusta o sbagliata, anche a metà gesto. */
export type PalletRead = {
  at: string;
  /** Codice letto (pedana, posto, Foglio di carico o PEDANA NUOVA). */
  code: string;
  /** Posto. */
  l?: string;
  /** Codice del lotto. */
  lot?: string;
  /** Cartoni. */
  n?: number;
  /** Ordine. */
  o?: string;
  esito: PalletOutcome;
  /** Motivo (una frase di pedane-parole.ts). */
  why?: string;
  /** Pedana e posto proposti dopo. */
  dopo?: string;
};

/** Tutte le azioni delle pedane (architetto.md v3.1, «Azioni»). */
export const PALLET_ACTION_TYPES = ['pallet.config', 'pallet.read', 'pallet.place', 'pallet.move', 'pallet.load', 'pallet.unload', 'pallet.fix', 'pallet.confirm', 'pallet.undo', 'pallet.printed', 'pallet.blank', 'pallet.close', 'pallet.cancel', 'pallet.revive'] as const;
export type PalletActionType = typeof PALLET_ACTION_TYPES[number];
/** Permessi (architetto.md v3.1 e progetto-pezzi.json, «permessi»): il resto è solo dell'amministrazione. */
export const PALLET_LAB_ACTIONS = ['pallet.read', 'pallet.place', 'pallet.move', 'pallet.load', 'pallet.unload', 'pallet.fix', 'pallet.confirm', 'pallet.undo', 'pallet.printed'] as const;
export const PALLET_ADMIN_ACTIONS = ['pallet.config', 'pallet.blank', 'pallet.close', 'pallet.cancel', 'pallet.revive'] as const;

/** Azioni costruite in P1. Le altre (P2-P7) hanno qui solo il tipo: finché non ci sono, il server le rifiuta. */
export type PalletAction =
  | { type: 'pallet.config'; on: boolean }
  /**
   * Una o più scansioni nello stesso salvataggio (coda dell'iPad): `earlier` = quelle arrivate mentre il salvataggio di
   * prima era in viaggio, in ordine; `read` = l'ultima. Ognuna diventa una riga `pallet.read` dello storico.
   */
  | { type: 'pallet.read'; read: PalletRead; earlier?: PalletRead[] }
  /** I gesti (P2-P7 li riempiono): `read` = la scansione che chiude il gesto, salvata come riga `pallet.read` insieme all'azione. */
  | { type: Exclude<PalletActionType, 'pallet.config' | 'pallet.read'>; read?: PalletRead };

/** Scansioni al massimo in un salvataggio: con la rete persa la coda dell'iPad le manda a pacchetti. */
export const PALLET_READS_MAX = 50;

/** Normalizza le scansioni di un salvataggio (in ordine) o dice cosa non va. */
export function normalizeReads(list: unknown[]): PalletRead[] | string {
  if (!list.length || list.length > PALLET_READS_MAX) return 'letture';
  const out: PalletRead[] = [];
  for (const raw of list) { const r = normalizeRead(raw); if (typeof r === 'string') return r; out.push(r); }
  return out;
}

/** L'unico effetto di una lettura sullo stato: `u` della pedana letta, se il codice è di una pedana nota e l'ora è più nuova. */
export function touchRead(state: PalletState, r: PalletRead): void {
  if (!PALLET_CODE.test(r.code)) return;
  const pallet = state.pallets?.find(p => p.c === r.code);
  if (pallet && (!pallet.u || pallet.u < r.at)) pallet.u = r.at;
}

/** Parte dello stato con le pedane (campi tutti facoltativi in State). */
export type PalletState = { pallets?: CellPallet[]; palletCfg?: PalletCfg };

export const palletsOn = (state: PalletState) => state.palletCfg?.on === true;

/**
 * Riquadro «Pedane con codice» in Configurazione (correzione finale della revisione 89, 18/12/2026, M8): a spento
 * Configurazione è uguale a f585c06, quindi il riquadro si vede solo ad acceso (per spegnerle) oppure
 * all'amministrazione che apre l'indirizzo con #pedane alla fine. Prova: tests/rev89-corr-interruttore.test.ts.
 */
export const PALLET_SWITCH_HASH = 'pedane';
export const palletSwitchVisible = (state: PalletState, { asked, canPallets }: { asked: boolean; canPallets: boolean }) =>
  palletsOn(state) || (asked && canPallets);

/** Codice pedana: P + aammgg + 4 cifre. */
export const PALLET_CODE = /^P\d{10}$/;
/** Testo libero dentro una lettura: niente « · », niente a capo, niente «=». Lunghezze massime per campo. */
const FIELD_MAX = { code: 40, l: 20, lot: 40, o: 80, why: 160, dopo: 160 } as const;
const SEP = ' · ';
const clean = (value: string, max: number) => value.replace(/[\r\n\t]+/g, ' ').replace(/·/g, '-').replace(/=/g, '-').replace(/\s+/g, ' ').trim().slice(0, max);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * Normalizza una lettura che arriva da fuori (JSON dell'iPad): la pistola scrive come una tastiera, quindi ogni campo è
 * testo esterno. Ritorna la lettura pulita o un messaggio d'errore.
 */
export function normalizeRead(raw: unknown): PalletRead | string {
  if (!raw || typeof raw !== 'object') return 'lettura';
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== 'string' || !ISO.test(r.at) || Number.isNaN(Date.parse(r.at))) return 'ora';
  if (typeof r.code !== 'string') return 'codice';
  const code = clean(r.code, FIELD_MAX.code);
  if (!code || !/^[\p{L}\p{N}\-/ ]+$/u.test(code)) return 'codice';
  if (!PALLET_OUTCOMES.includes(r.esito as PalletOutcome)) return 'esito';
  const out: PalletRead = { at: r.at, code, esito: r.esito as PalletOutcome };
  for (const key of ['l', 'lot', 'o', 'why', 'dopo'] as const) {
    if (r[key] === undefined || r[key] === null || r[key] === '') continue;
    if (typeof r[key] !== 'string') return key;
    const v = clean(r[key] as string, FIELD_MAX[key]);
    if (v) out[key] = v;
  }
  if (r.n !== undefined && r.n !== null) {
    if (typeof r.n !== 'number' || !Number.isSafeInteger(r.n) || r.n < 0 || r.n > 10_000) return 'cartoni';
    out.n = r.n;
  }
  return out;
}

/**
 * Testo fisso della riga `pallet.read` dello storico: «P2612150031 · esito=ok · posto=LA03 · lotto=261215 · cartoni=54 ·
 * ordine=… · motivo=… · dopo=… · ora=…». Primo il codice, poi solo i campi presenti, sempre in quest'ordine.
 * L'ora è l'ora vera della lettura (la riga dello storico ha l'ora del salvataggio, che può venire dopo con la rete persa).
 */
export function readDetail(r: PalletRead): string {
  const parts = [clean(r.code, FIELD_MAX.code), `esito=${r.esito}`];
  if (r.l) parts.push(`posto=${clean(r.l, FIELD_MAX.l)}`);
  if (r.lot) parts.push(`lotto=${clean(r.lot, FIELD_MAX.lot)}`);
  if (r.n !== undefined) parts.push(`cartoni=${r.n}`);
  if (r.o) parts.push(`ordine=${clean(r.o, FIELD_MAX.o)}`);
  if (r.why) parts.push(`motivo=${clean(r.why, FIELD_MAX.why)}`);
  if (r.dopo) parts.push(`dopo=${clean(r.dopo, FIELD_MAX.dopo)}`);
  parts.push(`ora=${r.at}`);
  return parts.join(SEP);
}

const KEYS: Record<string, 'l' | 'lot' | 'n' | 'o' | 'why' | 'dopo' | 'esito' | 'at'> = { posto: 'l', lotto: 'lot', cartoni: 'n', ordine: 'o', motivo: 'why', dopo: 'dopo', esito: 'esito', ora: 'at' };

/** Rilegge il testo di readDetail. Un testo che non ha questa forma dà un errore (mai una lettura indovinata). */
export function parseReadDetail(detail: string): PalletRead {
  const parts = detail.split(SEP);
  const code = parts.shift() ?? '';
  if (!code || code.includes('=')) throw new Error('Riga di lettura non valida: codice.');
  const out: Partial<PalletRead> & { code: string } = { code };
  for (const part of parts) {
    const eq = part.indexOf('=');
    const key = KEYS[part.slice(0, eq)];
    if (eq < 1 || !key || key in out) throw new Error(`Riga di lettura non valida: ${part.slice(0, 20)}.`);
    const value = part.slice(eq + 1);
    if (key === 'n') { if (!/^\d+$/.test(value)) throw new Error('Riga di lettura non valida: cartoni.'); out.n = Number(value); }
    else if (key === 'esito') { if (!PALLET_OUTCOMES.includes(value as PalletOutcome)) throw new Error('Riga di lettura non valida: esito.'); out.esito = value as PalletOutcome; }
    else out[key] = value;
  }
  if (!out.esito || !out.at) throw new Error('Riga di lettura non valida: esito o ora mancanti.');
  return out as PalletRead;
}

/** Cartoni di un lotto sulle pedane vive (non partite, non chiuse, non bianche). Mai confrontato con Lot.quantity qui. */
export function palletBalance(state: PalletState): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of state.pallets ?? []) {
    if (p.s === 'x' || p.s === 'z' || p.s === 'b') continue;
    for (const [lotId, n] of p.r) out.set(lotId, (out.get(lotId) ?? 0) + n);
  }
  return out;
}

/** Pedane da portare in archivio: partite o chiuse da più di 7 giorni (AAAA-MM-GG). */
export const PALLET_KEEP_DAYS = 7;
/** Motivo delle pedane chiuse dalla partenza con il solo Foglio di carico (correzione 2, difetto 4; pallets-load.ts). */
export const PAPER_GONE = 'partita con il documento senza lettura al carico';
export function palletsToArchive(state: PalletState, today: string): CellPallet[] {
  const limit = new Date(Date.parse(today + 'T00:00:00Z') - PALLET_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  return (state.pallets ?? []).filter(p => (p.s === 'x' || p.s === 'z') && !!p.d && p.d < limit);
}

const exitOk = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 1;
const dayOk = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const rowsOk = (r: unknown) => Array.isArray(r) && r.every(row => Array.isArray(row) && typeof row[0] === 'string' && Number.isSafeInteger(row[1]) && row[1] >= 0);
/** Controllo di sola forma (validateState): tipi e codici unici. Le regole stanno nelle azioni. */
export function checkPalletShape(state: PalletState): string | undefined {
  const cfg = state.palletCfg;
  if (cfg !== undefined && (typeof cfg !== 'object' || typeof cfg.on !== 'boolean' || !Number.isSafeInteger(cfg.seq) || cfg.seq < 0 || !Number.isSafeInteger(cfg.blank) || cfg.blank < 0)) return 'interruttore delle pedane';
  if (cfg?.open !== undefined && (!Array.isArray(cfg.open) || cfg.open.some(x => !x || typeof x.o !== 'string' || !exitOk(x.e) || !rowsOk(x.r)))) return 'uscite da confermare';
  const strs = (c: unknown) => Array.isArray(c) && c.every(x => typeof x === 'string');
  if (cfg?.sv !== undefined && (!Array.isArray(cfg.sv) || cfg.sv.some(x => !x || typeof x.o !== 'string' || !exitOk(x.e) || typeof x.l !== 'string' || !exitOk(x.n) || !strs(x.c) || (x.w !== undefined && x.w !== true) || (!x.c.length && !x.w) || (x.cw !== undefined && !strs(x.cw)) || !dayOk(x.d)))) return 'merce tornata senza pedana';
  if (cfg?.tw !== undefined && (!Array.isArray(cfg.tw) || cfg.tw.some(x => !x || typeof x.o !== 'string' || !dayOk(x.d) || !Array.isArray(x.e) || !x.e.length || !x.e.every(exitOk) || !strs(x.c) || !x.c.length))) return 'registro delle scelte';
  if (cfg?.rb !== undefined && (!Array.isArray(cfg.rb) || cfg.rb.some(x => !x || typeof x.o !== 'string' || !dayOk(x.d) || !Array.isArray(x.e) || !x.e.every(exitOk) || !strs(x.c) || !x.c.length || (x.w !== undefined && x.w !== true)))) return 'pedane tornate';
  if (state.pallets === undefined) return;
  if (!Array.isArray(state.pallets)) return 'pedane';
  const seen = new Set<string>();
  for (const p of state.pallets) {
    if (!p || typeof p.c !== 'string' || !PALLET_CODE.test(p.c) || seen.has(p.c)) return 'codice pedana';
    seen.add(p.c);
    if (!PALLET_STATUSES.includes(p.s)) return `stato della pedana ${p.c}`;
    if (!rowsOk(p.r)) return `righe della pedana ${p.c}`;
    if (p.e !== undefined && !exitOk(p.e)) return `uscita della pedana ${p.c}`;
    if (p.q !== undefined && !exitOk(p.q)) return `uscita da confermare della pedana ${p.c}`;
    if (p.st !== undefined && !exitOk(p.st)) return `uscita stornata della pedana ${p.c}`;
    if (p.sc !== undefined && (p.st === undefined || !rowsOk(p.sc) || p.sc.some(([id, n]) => n > (p.r.find(([x]) => x === id)?.[1] ?? 0)))) return `cartoni stornati della pedana ${p.c}`;
    if (p.eu !== undefined && (!Array.isArray(p.eu) || p.eu.length < (p.s === 'k' ? 1 : 2) || !p.eu.every(exitOk))) return `uscite insieme della pedana ${p.c}`;
    if (p.d !== undefined && (typeof p.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.d))) return `giorno della pedana ${p.c}`;
    if (p.t !== undefined && (typeof p.t !== 'string' || Number.isNaN(Date.parse(p.t)))) return `ora della pedana ${p.c}`;
  }
}
