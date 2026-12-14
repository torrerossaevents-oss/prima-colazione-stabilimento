/**
 * Scheda per TeamSystem a sezioni, costruita al momento dall'elenco unico TS_SCHEDA (lib/ts-scheda-ordine.ts) e dalla
 * bozza della bolla (lib/bolla.ts). Niente si salva: la scheda si ricalcola ogni volta.
 * Regola fissa: i campi che propone TeamSystem (fonte 'teamsystem') e quelli da lasciare (fonte 'lascia') non hanno mai
 * un valore del gestionale; quelli 'fisso' hanno solo il valore scritto nella tabella (Sez. 0, C.t. 1). Calcolo puro.
 */
import type { BollaDraft } from './bolla.ts';
import { rowValue, schedaVoci } from './teamsystem-export.ts';
import { TS_SCHEDA, TS_SEZIONI_TITOLI, type TsCampo, type TsFonte, type TsSezione } from './ts-scheda-ordine.ts';

export type SchedaCampo = { voce: string; campo: string; parola: string; fonte: TsFonte; posto: 'foto' | 'ipotesi'; aiuto?: string; destra?: true; valore: string };
export type SchedaRiga = { lotId: string; valori: string[] };
export type SchedaSezione = {
  sezione: TsSezione; titolo: string;
  /** Sezione non ancora vista nelle foto della maschera (tutti i campi con posto 'ipotesi'): «Ordine da confermare». */
  daConfermare: boolean;
  campi: SchedaCampo[];
  /** Solo nella sezione 'righe': una riga per lotto, valori nell'ordine di campi. */
  righe?: SchedaRiga[];
};

/** Valori della testata e del piede di una bozza, per voce. */
function headValues(d: BollaDraft): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(schedaVoci(d).map(v => [v.key, v.value]));
  out.nsOrdine = d.ref;
  // Pedane EPAL: nella casella di TeamSystem va solo il numero; la spiegazione sta nell'aiuto (direttore artistico, 14/12).
  out.epal = String(d.epalOut ?? d.pallets);
  return out;
}

/** Aiuti che dipendono dalla bozza. */
function aiutoDi(c: TsCampo, d: BollaDraft): string | undefined {
  if (c.voce === 'epal') return d.epalOut !== undefined ? 'Pedane EPAL consegnate alla partenza' : 'Pedane EPAL da consegnare. Le rese si contano alla consegna';
  return c.aiuto;
}

/**
 * Le sezioni della scheda nell'ordine in cui compaiono in `tabella` (di base TS_SCHEDA): una sezione nasce alla sua
 * prima riga. `tabella` si passa solo nelle prove, per dimostrare che l'ordine a schermo segue l'elenco.
 */
export function schedaSezioni(d: BollaDraft, tabella: readonly TsCampo[] = TS_SCHEDA): SchedaSezione[] {
  const values = headValues(d);
  const byKey = new Map<TsSezione, SchedaSezione>();
  for (const c of tabella) {
    let s = byKey.get(c.sezione);
    if (!s) { s = { sezione: c.sezione, titolo: TS_SEZIONI_TITOLI[c.sezione], daConfermare: false, campi: [] }; byKey.set(c.sezione, s); }
    const valore = c.fonte === 'copia' || c.fonte === 'controlla' ? (c.sezione === 'righe' ? '' : values[c.voce] ?? '') : c.fonte === 'fisso' ? c.fisso ?? '' : '';
    const aiuto = aiutoDi(c, d);
    s.campi.push({ voce: c.voce, campo: c.campo, parola: c.parola, fonte: c.fonte, posto: c.posto, ...(aiuto ? { aiuto } : {}), ...(c.destra ? { destra: true as const } : {}), valore });
  }
  const sezioni = [...byKey.values()];
  for (const s of sezioni) {
    s.daConfermare = s.campi.every(c => c.posto === 'ipotesi');
    if (s.sezione === 'righe') s.righe = d.rows.map(r => ({ lotId: r.lotId, valori: s.campi.map(c => c.fonte === 'copia' ? rowValue(r, c.voce) : '') }));
  }
  return sezioni;
}

/**
 * «Copia la sezione»: i campi da copiare con un valore, «Campo: valore», uno per riga. Per le righe una riga per lotto,
 * con le colonne da copiare («1. Codice articolo 00123 · Descrizione … · TMC 04/12/2027»).
 */
export function copiaSezione(s: SchedaSezione): string {
  if (s.sezione === 'righe') {
    const cols = s.campi.map((c, i) => [c, i] as const).filter(([c]) => c.fonte === 'copia');
    return (s.righe ?? []).map((r, n) => `${n + 1}. ${cols.map(([c, i]) => `${c.campo} ${r.valori[i] || '—'}`).join(' · ')}`).join('\n');
  }
  return s.campi.filter(c => c.fonte === 'copia' && c.valore).map(c => `${c.campo}: ${c.valore}`).join('\n');
}
