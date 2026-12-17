/**
 * Pedane, correzione 2 (17/12/2026, difetti 3 e 11): le quattro azioni che il server rifiutava con «non è ancora
 * disponibile». Cambiano solo lo stato della pedana, mai Lot.quantity. Prove: tests/pallets-corr2.test.ts.
 * - pallet.unload (laboratorio): una pedana in uscita torna in cella così com'è (tolta dal camion prima della partenza);
 * - pallet.close (amministrazione, con motivo): una pedana in cella o senza posto si chiude (z); dopo 7 giorni va in archivio;
 * - pallet.cancel (amministrazione, con motivo): un foglio PEDANA NUOVA o una pedana senza cartoni si annulla (z);
 * - pallet.revive (amministrazione): una pedana chiusa o annullata torna in cella (o senza posto) con le sue righe.
 */
import type { State } from './domain.ts';
import { PALLET_CODE, type CellPallet } from './pallets.ts';
import { PEDANE, shortCode } from './pedane-parole.ts';

export type AdminAction =
  | { type: 'pallet.unload'; code: string }
  | { type: 'pallet.close'; code: string; why: string }
  | { type: 'pallet.cancel'; code: string; why: string }
  | { type: 'pallet.revive'; code: string };

export const GESTIONE = {
  why: 'Scrivi il motivo (almeno 3 lettere).',
  notOut: (c: string) => `${shortCode(c)} non è in uscita: niente da togliere dal camion`,
  notLive: (c: string) => `${shortCode(c)} non è in cella: si chiude solo una pedana in cella o senza posto`,
  notEmpty: (c: string) => `${shortCode(c)} ha ancora cartoni: chiudila con il motivo, non annullarla`,
  notClosed: (c: string) => `${shortCode(c)} non è chiusa: niente da riaprire`,
  unloaded: (c: string, o: string) => `${c} tolta dal camion (ordine ${o}): torna in cella così com’è`,
  closed: (c: string, why: string) => `${c} chiusa. Motivo: ${why}`,
  cancelled: (c: string, why: string) => `${c} annullata. Motivo: ${why}`,
  revived: (c: string, where: string) => `${c} riaperta: torna ${where}`,
} as const;

type Done = { detail: string } | { error: string };
const total = (p: Pick<CellPallet, 'r'>) => p.r.reduce((s, [, n]) => s + n, 0);

function reason(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return;
  const t = raw.replace(/\s+/g, ' ').trim();
  return t.length >= 3 && t.length <= 200 ? t : undefined;
}

export function applyAdmin(state: State, action: AdminAction, now: string): Done {
  const code = (action as { code?: unknown }).code;
  if (typeof code !== 'string' || !PALLET_CODE.test(code)) return { error: PEDANE.errCode };
  const p = state.pallets?.find(x => x.c === code);
  if (!p) return { error: PEDANE.errPallet };
  const day = now.slice(0, 10);
  switch (action.type) {
    case 'pallet.unload': {
      if (p.s !== 'k') return { error: GESTIONE.notOut(p.c) };
      const o = p.o ?? '?';
      p.s = p.l ? 'c' : 'n'; delete p.o; p.d = day;
      return { detail: GESTIONE.unloaded(p.c, o) };
    }
    case 'pallet.close': {
      const why = reason(action.why);
      if (!why) return { error: GESTIONE.why };
      if (p.s !== 'c' && p.s !== 'n') return { error: GESTIONE.notLive(p.c) };
      p.s = 'z'; p.why = why; p.d = day; delete p.ok;
      return { detail: GESTIONE.closed(p.c, why) };
    }
    case 'pallet.cancel': {
      const why = reason(action.why);
      if (!why) return { error: GESTIONE.why };
      if (p.s !== 'b' && p.s !== 'c' && p.s !== 'n') return { error: GESTIONE.notLive(p.c) };
      if (total(p) > 0) return { error: GESTIONE.notEmpty(p.c) };
      p.s = 'z'; p.why = why; p.d = day; delete p.ok; delete p.l;
      return { detail: GESTIONE.cancelled(p.c, why) };
    }
    case 'pallet.revive': {
      if (p.s !== 'z') return { error: GESTIONE.notClosed(p.c) };
      p.s = p.l ? 'c' : 'n'; delete p.why; p.d = day;
      return { detail: GESTIONE.revived(p.c, p.l ? `al posto ${p.l}` : 'senza posto') };
    }
  }
  return { error: PEDANE.errRead };
}
