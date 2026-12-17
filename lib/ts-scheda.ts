/**
 * Scheda per TeamSystem a sezioni, costruita al momento dall'elenco unico TS_SCHEDA (lib/ts-scheda-ordine.ts) e dalla
 * bozza della bolla (lib/bolla.ts). Niente si salva: la scheda si ricalcola ogni volta.
 * Regola fissa: i campi che propone TeamSystem (fonte 'teamsystem') e quelli da lasciare (fonte 'lascia') non hanno mai
 * un valore del gestionale; quelli 'fisso' hanno solo il valore scritto nella tabella (Sez. 0, C.t. 1). Nelle righe il
 * Prezzo (fonte 'controlla', PR H, G4) mostra il prezzo atteso del gestionale, da leggere: non entra in nessun «Copia».
 * Calcolo puro.
 */
import type { BollaDraft } from './bolla.ts';
import { rowPriceParts, rowPriceText, rowQuantityNumber, rowValue, schedaVoci, type PrezzoParte } from './teamsystem-export.ts';
import { TS_PREZZO_AIUTO_SENZA, TS_SCHEDA, TS_SEZIONI_TITOLI, type TsCampo, type TsFonte, type TsSezione } from './ts-scheda-ordine.ts';

export type SchedaCampo = { voce: string; campo: string; parola: string; fonte: TsFonte; posto: 'foto' | 'ipotesi'; aiuto?: string; destra?: true; valore: string };
/**
 * Una riga per lotto: `valori` da leggere (la quantità con l'unità, «120 pz (2 CRT)»), `copie` da incollare in TeamSystem
 * (la quantità solo come numero, nell'unità dell'articolo: osservatore, 14/12). '' per le colonne che non si copiano.
 */
/** prezzo: le parti della cella «Prezzo» (rowPriceParts), solo se la riga ha un prezzo atteso. */
export type SchedaRiga = { lotId: string; valori: string[]; copie: string[]; prezzo?: { testo: string; segno?: string }[] };
export type SchedaSezione = {
  sezione: TsSezione; titolo: string;
  /** Sezione non ancora vista nelle foto della maschera (tutti i campi con posto 'ipotesi'): «Ordine da confermare». */
  daConfermare: boolean;
  campi: SchedaCampo[];
  /** Solo nella sezione 'righe': una riga per lotto, valori nell'ordine di campi. */
  righe?: SchedaRiga[];
};

const dmy = (day: string) => day.split('-').reverse().join('/');

/** La frase «Vs. ordine n. …» che la bozza aggiunge alle note: nella scheda c'è già «Vs. ordine», non si ripete. */
function refNote(d: BollaDraft): string {
  return d.customerRef ? ` Vs. ordine n. ${d.customerRef.number}${d.customerRef.date ? ` del ${dmy(d.customerRef.date)}` : ''}.` : '';
}

/** Valori della testata e del piede di una bozza, per voce. */
function headValues(d: BollaDraft): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(schedaVoci(d).map(v => [v.key, v.value]));
  out.nsOrdine = d.ref;
  // Pedane EPAL: nella casella di TeamSystem va solo il numero; la spiegazione sta nell'aiuto (direttore artistico, 14/12).
  out.epal = String(d.epalOut ?? d.pallets);
  // Parole della guida di TeamSystem (piede, «Spedizione»): mezzo mittente o mezzo destinatario.
  out.trasporto = d.carrier === 'Mittente' ? 'Mezzo mittente' : 'Mezzo destinatario';
  const ref = refNote(d);
  out.annotazioni = (ref ? d.footNotes.replace(ref, '') : d.footNotes).trim();
  return out;
}

/** Aiuti che dipendono dalla bozza. */
function aiutoDi(c: TsCampo, d: BollaDraft, prezzi?: PrezzoParte[][]): string | undefined {
  // Senza nessun prezzo atteso nelle righe resta l'aiuto di prima: lo propone TeamSystem.
  if (c.voce === 'prezzo' && !d.rows.some((r, i) => rowPriceText(prezzi?.[i] ?? [], r.unit))) return TS_PREZZO_AIUTO_SENZA;
  if (c.voce === 'epal') return d.epalOut !== undefined ? 'Pedane EPAL consegnate alla partenza' : 'Pedane EPAL da consegnare. Le rese si contano alla consegna';
  if (c.voce === 'vettore') {
    if (d.delivery === 'ritira') return `Ritira il cliente con il suo mezzo: lascialo vuoto${d.plate ? ` (targa ${d.plate})` : ''}`;
    const mezzo = [d.vehicleName, d.plate ? `targa ${d.plate}` : ''].filter(Boolean).join(' · ');
    return `Con il nostro mezzo lascialo vuoto: basta «Spedizione» = mezzo mittente${mezzo ? `. Mezzo: ${mezzo}` : ''}`;
  }
  if (c.voce === 'destinatario') return d.delivery === 'ritira' ? 'Ritira il cliente: di solito resta vuoto'
    : `TeamSystem la riprende dalla destinazione della testata: controlla che sia ${d.destination ? `«${d.destination}»` : 'quella giusta'}`;
  return c.aiuto;
}

/**
 * Le sezioni della scheda nell'ordine in cui compaiono in `tabella` (di base TS_SCHEDA): una sezione nasce alla sua
 * prima riga. `tabella` si passa solo nelle prove, per dimostrare che l'ordine a schermo segue l'elenco.
 * `prezzi` (draftPrices, solo per l'amministrazione): il prezzo atteso di ogni riga; senza, la cella resta vuota. Un prezzo
 * da controllare o di un listino di oltre 30 giorni al giorno del trasporto lo dice nella cella (rowPriceText).
 */
export function schedaSezioni(d: BollaDraft, tabella: readonly TsCampo[] = TS_SCHEDA, prezzi?: PrezzoParte[][]): SchedaSezione[] {
  const values = headValues(d);
  const byKey = new Map<TsSezione, SchedaSezione>();
  for (const c of tabella) {
    let s = byKey.get(c.sezione);
    if (!s) { s = { sezione: c.sezione, titolo: TS_SEZIONI_TITOLI[c.sezione], daConfermare: false, campi: [] }; byKey.set(c.sezione, s); }
    const valore = c.fonte === 'copia' || c.fonte === 'controlla' ? (c.sezione === 'righe' ? '' : values[c.voce] ?? '') : c.fonte === 'fisso' ? c.fisso ?? '' : '';
    const aiuto = aiutoDi(c, d, prezzi);
    s.campi.push({ voce: c.voce, campo: c.campo, parola: c.parola, fonte: c.fonte, posto: c.posto, ...(aiuto ? { aiuto } : {}), ...(c.destra ? { destra: true as const } : {}), valore });
  }
  const sezioni = [...byKey.values()];
  for (const s of sezioni) {
    s.daConfermare = s.campi.every(c => c.posto === 'ipotesi');
    if (s.sezione === 'righe') s.righe = d.rows.map((r, i) => ({
      lotId: r.lotId,
      ...(() => { const prezzo = rowPriceParts(prezzi?.[i] ?? [], r.unit, d.transportDay); return prezzo.length ? { prezzo } : {}; })(),
      valori: s.campi.map(c => c.fonte === 'copia' ? rowValue(r, c.voce) : c.fonte === 'controlla' && c.voce === 'prezzo' ? rowPriceText(prezzi?.[i] ?? [], r.unit, d.transportDay) : ''),
      copie: s.campi.map(c => c.fonte !== 'copia' ? '' : c.voce === 'quantita' ? rowQuantityNumber(r) : rowValue(r, c.voce)),
    }));
  }
  return sezioni;
}

/**
 * «Copia la sezione»: solo i valori, senza le scritte dei campi (incollati in TeamSystem non devono portare «Cli:»), uno per
 * riga. Per le righe una riga per lotto con le colonne da copiare separate dal tasto Tab e la quantità solo come numero.
 */
export function copiaSezione(s: SchedaSezione): string {
  if (s.sezione === 'righe') {
    const cols = s.campi.map((c, i) => [c, i] as const).filter(([c]) => c.fonte === 'copia').map(([, i]) => i);
    return (s.righe ?? []).map(r => cols.map(i => r.copie[i]).join('\t')).join('\n');
  }
  return s.campi.filter(c => c.fonte === 'copia' && c.valore).map(c => c.valore).join('\n');
}
