/**
 * Pedane P2 (15/12/2026): nascita automatica a fine produzione (architetto.md v3.1, passo 1; giudice.md:77 e :85).
 * Prove: tests/pallets-birth.test.ts (C2, nessun doppione, correzioni, R1 chiusa a spento, proprietà 3 su 300 chiusure a caso).
 *
 * Regole:
 * - interruttore spento (o mai acceso) = niente: lo stato non cambia;
 * - nascono solo dalla merce caricata dalla lavorazione (session.loadedLotId / loadedQuantity): con il carico
 *   automatico spento o senza area non nasce niente. La pedana ha una sola riga [lotto della lavorazione, cartoni];
 * - regola dell'articolo (palletRule: 54/63/72, base 9 × 6): prima le intere, l'ultima è il resto;
 * - production.close e production.deviceClose: nascono una volta sola. Se la lavorazione ha già pedane
 *   (src = id della lavorazione) non succede niente: niente doppioni anche se birthSync gira due volte;
 * - production.adjust: si guarda solo la correzione appena scritta (stesso `now`, cartoni = stockDelta / unitsPerBox).
 *   In più: si riempie l'ultima pedana resto se è ancora senza posto o in cella, poi nascono pedane nuove. In meno: si
 *   toglie dalle pedane della lavorazione senza posto o in cella, dalla più nuova; una pedana che arriva a 0 si chiude
 *   (z). Le pedane in uscita, partite o chiuse non si toccano; se non basta, la differenza resta per «Pedane da
 *   sistemare» (P7). Una lavorazione che aveva già merce caricata ma nessuna pedana (chiusa a interruttore spento)
 *   non fa nascere niente, né in più né in meno: i cartoni vanno sulla pedana senza codice che c'è già. Se invece
 *   prima della correzione non aveva merce (chiusa a 0 cartoni), la merce entra adesso e le pedane nascono;
 * - mai Lot.quantity: la giacenza la cambia solo l'azione di produzione (loadInto in domain.ts), qui mai;
 * - mai un blocco: birthSync non fallisce, l'azione di produzione resta com'è.
 */
import { ORDER_LOG_CAUSES, todayRome, type Action, type Context, type State } from './domain.ts';
import { palletRule } from './pallet-plan.ts';
import type { CellPallet } from './pallets.ts';

const BIRTH_ACTIONS: ReadonlySet<string> = new Set(['production.close', 'production.deviceClose', 'production.adjust']);
/** Stati in cui una pedana nata si può ancora correggere: senza posto o in cella. */
const FIXABLE: ReadonlySet<CellPallet['s']> = new Set(['n', 'c']);

/** Cartoni per pedana: prima le intere da `perPallet`, poi il resto. 0 cartoni = nessuna pedana. */
export function birthSplit(cartons: number, perPallet: number): number[] {
  if (!Number.isSafeInteger(cartons) || cartons <= 0 || !Number.isSafeInteger(perPallet) || perPallet <= 0) return [];
  const out = Array<number>(Math.floor(cartons / perPallet)).fill(perPallet);
  if (cartons % perPallet) out.push(cartons % perPallet);
  return out;
}

/**
 * Codice nuovo: P + aammgg del giorno + 4 cifre dal contatore palletCfg.seq (che non torna mai indietro).
 * Dopo 9999 le 4 cifre ricominciano, saltando i codici ancora presenti nello stato.
 */
export function newPalletCode(state: State, today: string): string {
  const cfg = state.palletCfg!;
  const day = today.slice(2).replace(/-/g, '');
  const used = new Set((state.pallets ?? []).map(p => p.c));
  for (let tries = 0; tries < 10_000; tries++) {
    cfg.seq += 1;
    const code = `P${day}${String(cfg.seq % 10_000).padStart(4, '0')}`;
    if (!used.has(code)) return code;
  }
  throw new Error('Codici delle pedane finiti per oggi.');
}

const total = (p: CellPallet) => p.r.reduce((sum, [, n]) => sum + n, 0);
/**
 * Correzione 2 (difetti 1 e 16): senza area di carico o con il carico automatico spento a fine produzione non nasce
 * nessuna pedana. Lo si dice accendendo l'interruttore (storico) e in Configurazione, invece di tacere.
 * Prova: tests/pallets-corr2.test.ts («difetti 1 e 16»).
 */
export const BIRTH_OFF = 'Attenzione: senza l’area di carico della produzione (o con il carico automatico spento) a fine produzione non nasce nessuna pedana. Imposta l’area in Configurazione, Produzione. Le pedane con codice nascono solo dalle lavorazioni chiuse dopo l’accensione: la merce già in cella resta senza pedana.';
export function birthBlocked(state: Pick<State, 'settings' | 'palletCfg'>): string | undefined {
  if (state.palletCfg?.on !== true) return;
  if (!state.settings?.productionArea || state.settings.autoLoad === false) return BIRTH_OFF;
}

/** Pedane nate a fine produzione nel giorno (AAAA-MM-GG): hanno la lavorazione (src) e il codice di quel giorno. */
export function bornOn(state: Pick<State, 'pallets'>, day: string): number {
  const prefix = `P${day.slice(2).replace(/-/g, '')}`;
  return (state.pallets ?? []).filter(p => p.src && p.c.startsWith(prefix)).length;
}

function bear(state: State, sessionId: string, lotId: string, cartons: number, today: string): void {
  state.pallets!.push({ c: newPalletCode(state, today), s: 'n', r: [[lotId, cartons]], src: sessionId, d: today });
}

export function birthSync(state: State, action: Action, ctx: Context): void {
  if (state.palletCfg?.on !== true || !BIRTH_ACTIONS.has(action.type)) return;
  const sessionId = (action as { sessionId?: unknown }).sessionId;
  const session = state.sessions.find(s => s.id === sessionId);
  if (!session || session.status !== 'closed' || !session.loadedLotId || !(session.unitsPerBox > 0)) return;
  const product = state.products.find(p => p.id === session.productId);
  if (!product) return;
  const now = ctx.now ?? new Date().toISOString();
  const today = todayRome(now);
  const lotId = session.loadedLotId;
  const perPallet = palletRule(product).perPallet;
  state.pallets ??= [];
  const mine = state.pallets.filter(p => p.src === session.id).sort((a, b) => a.c.localeCompare(b.c));

  if (action.type !== 'production.adjust') {
    if (mine.length) return; // già nate: nessun doppione
    for (const n of birthSplit(Math.floor((session.loadedQuantity ?? 0) / session.unitsPerBox), perPallet)) bear(state, session.id, lotId, n, today);
    return;
  }

  // Correzione: solo quella appena scritta da questa azione, e solo la parte entrata o uscita dal lotto.
  const fix = session.corrections?.[session.corrections.length - 1];
  if (!fix || fix.at !== now || !fix.stockDelta) return;
  // Chiusa con merce ma senza pedane = chiusa a interruttore spento: le sue correzioni restano come oggi (collaudo P2, R1).
  if (!mine.length && (session.loadedQuantity ?? 0) - fix.stockDelta >= session.unitsPerBox) return;
  let delta = Math.trunc(fix.stockDelta / session.unitsPerBox);
  const fixable = mine.filter(p => FIXABLE.has(p.s) && p.r.length === 1 && p.r[0][0] === lotId);
  if (delta > 0) {
    const last = mine[mine.length - 1];
    if (last && fixable.includes(last) && total(last) < perPallet) {
      const add = Math.min(delta, perPallet - total(last));
      last.r[0][1] += add; delta -= add;
    }
    for (const n of birthSplit(delta, perPallet)) bear(state, session.id, lotId, n, today);
    return;
  }
  for (let i = fixable.length - 1; i >= 0 && delta < 0; i--) {
    const p = fixable[i];
    const take = Math.min(p.r[0][1], -delta);
    p.r[0][1] -= take; delta += take;
    if (p.r[0][1] === 0) { p.s = 'z'; p.why = ORDER_LOG_CAUSES['production.adjust']; p.d = today; }
  }
}
