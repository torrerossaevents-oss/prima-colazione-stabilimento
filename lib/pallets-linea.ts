/**
 * Pedane P3b (17/12/2026): il Foglio pedana lo stampa chi segue la produzione dal gestionale, nella pagina «Produzione»
 * (PC del reparto, ruolo laboratorio), non gli operatori dall'iPad della Linea. Teo, 15/12 ore 14:55: «il stampa tutti
 * che deve mettere il foglio sulla pedana lo clicca sempre chi sta alla produzione che la manderà a una stampante, meno
 * procedimenti ci sono meglio è». Teo, 17/12: sull'iPad della Linea niente pulsanti in più. Il nome del file resta
 * «linea» (le pedane nate dalla linea). Prove: tests/pallets-linea.test.ts (tabella dei casi), tests/ui/produzione-fogli.mjs.
 *
 * Regole:
 * - interruttore spento = null: la pagina Produzione è quella di prima (e la pagina della linea non cambia mai);
 * - si guardano le pedane nate oggi a fine produzione (src = lavorazione, codice del giorno: le stesse di bornOn in
 *   lib/pallets-birth.ts); fra queste, da stampare sono quelle che la coda dell'ufficio stamperebbe (needsSheet di
 *   lib/pallets-sheets.ts: mai stampate, oppure AGGIORNATO). Le nate in giorni passati restano alla coda dell'ufficio;
 * - due lavorazioni chiuse di fila senza stampare: il tasto conta le pedane di tutte e due;
 * - «I fogli sono usciti bene?»: Sì = `pallet.printed` (anche del laboratorio, nessun permesso nuovo), No = restano da
 *   stampare. Dopo il Sì: «Dopo: attacca i fogli alle pedane» e «Stampa di nuovo» (COPIA) per gli stessi fogli;
 * - niente Zebra e niente ponte: la stampa è quella del browser, A4 in due metà A5 (components/pedane-foglio.tsx).
 */
import type { State } from './domain.ts';
import { palletsOn } from './pallets.ts';
import { needsSheet, printedKeys, type SheetPallet } from './pallets-sheets.ts';

export type LineaSheets = { born: string[]; codes: string[] };

/** Pedane nate oggi a fine produzione e quelle fra loro con il foglio da stampare. Null a interruttore spento. */
export function lineaSheets(state: State, today: string): LineaSheets | null {
  if (!palletsOn(state)) return null;
  const prefix = `P${today.slice(2).replace(/-/g, '')}`;
  const born = ((state.pallets ?? []) as SheetPallet[]).filter(p => p.src && p.c.startsWith(prefix));
  return { born: born.map(p => p.c).sort(), codes: born.filter(needsSheet).map(p => p.c).sort() };
}

/** Passi del riquadro: pronto (niente chiesto), domanda dopo la stampa, fatto (Sì salvato), no (restano da stampare). */
export type LineaFlow = { step: 'pronto' | 'domanda' | 'fatto' | 'no'; codes: string[]; keys: string[]; last: string[] };
export const LINEA_START: LineaFlow = { step: 'pronto', codes: [], keys: [], last: [] };

/** Manda in stampa: l'impronta della carta si prende adesso (printedKeys), come in Magazzino (collaudo P3, difetto 1). */
export function lineaPrint(flow: LineaFlow, state: State, codes: readonly string[]): LineaFlow {
  if (!codes.length) return flow;
  return { step: 'domanda', codes: [...codes], keys: printedKeys(state, codes), last: flow.last };
}
/** Risposta a «I fogli sono usciti bene?». `saved` = il server ha registrato il Sì; se no si resta alla domanda. */
export function lineaAnswer(flow: LineaFlow, ok: boolean, saved = true): LineaFlow {
  if (flow.step !== 'domanda') return flow;
  if (!ok) return { ...LINEA_START, step: 'no', last: flow.last };
  return saved ? { ...LINEA_START, step: 'fatto', last: flow.codes } : flow;
}

export type LineaView =
  | { kind: 'nulla' }
  | { kind: 'stampa'; n: number; no: boolean }
  | { kind: 'domanda'; n: number }
  | { kind: 'fatto'; n: number };

/** Cosa mostra il riquadro: nulla se non c'è niente da fare (meno passi), se no un solo tasto o una sola domanda. */
export function lineaView(sheets: LineaSheets | null, flow: LineaFlow): LineaView {
  if (!sheets) return { kind: 'nulla' };
  if (flow.step === 'domanda') return { kind: 'domanda', n: flow.codes.length };
  if (sheets.codes.length) return { kind: 'stampa', n: sheets.codes.length, no: flow.step === 'no' };
  if (flow.step === 'fatto' && flow.last.length) return { kind: 'fatto', n: flow.last.length };
  return { kind: 'nulla' };
}
