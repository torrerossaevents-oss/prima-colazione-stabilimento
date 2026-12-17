/**
 * Percorso di un ordine in 6 passi, con il prossimo passo e il suo pulsante (richiesta di Teo del 14/12/2026: «un flusso
 * sensato… tutto collegato e bene dirigibile e intuitivo»). Ordine del percorso: carico confermato → scheda TeamSystem →
 * numero del documento → partenza (niente partenza senza documento, docs/CARICHI.md:55).
 * Flusso completo (F8a): il terzo passo è «Carico confermato» (ogni pronto è la conferma del magazzino riportata). Con il
 * carico confermato la partenza si fa da sola al numero del documento (F6): se dopo il numero l'ordine è ancora pronto,
 * lo scarico si è fermato e il passo «Partito» è 'stopped', con il motivo di unloadBlock in `stopped`.
 * Lo stato del documento viene solo da tsState (lib/ts-flow.ts): nessuno stato nuovo, niente di salvato. Calcolo puro.
 */
import { activeOrder, openOrderLines, orderWaitsProduction, todayRome, unloadBlock, type Order, type State } from './domain.ts';
import { orderPalletsInfo } from './pallet-config.ts';
import { tsState } from './ts-flow.ts';

export const FLOW_STEPS = ['Ordine', 'Pedane', 'Carico confermato', 'TeamSystem', 'Numero', 'Partito'] as const;

export type FlowStep = 'done' | 'current' | 'todo' | 'stopped' | 'warn';
/** Pulsante principale: segna pronto, rifai le pedane, scheda TeamSystem, salva il numero, registra la partenza; 'none' = niente da fare qui. */
export type FlowPrimary = 'prepare' | 'pallets' | 'ts' | 'tsNumber' | 'dispatch' | 'none';
export type OrderFlow = {
  steps: FlowStep[];
  /** Indice del passo attuale in FLOW_STEPS; -1 se l'ordine è chiuso (partito o annullato). */
  current: number;
  primary: FlowPrimary; label: string;
  /** Il prossimo passo tocca all'amministrazione (scheda TeamSystem o numero del documento). */
  waitsAdmin: boolean;
  /** Carico confermato e numero registrato, ma il magazzino non è sceso: il motivo (unloadBlock). Solo in quel caso. */
  stopped?: string;
};

const PRONTO = 2; const TEAMSYSTEM = 3; const NUMERO = 4; const PARTITO = 5;

/** Passi fatti fino a `current` (escluso), poi il passo attuale, poi da fare. */
function line(current: number): FlowStep[] {
  return FLOW_STEPS.map((_, i) => i < current ? 'done' : i === current ? 'current' : 'todo');
}

/** Testo dello scarico fermo quando unloadBlock non dice niente (la causa è sparita dopo il numero). */
export const UNLOAD_STOPPED_TEXT = 'Il magazzino non è sceso al numero del documento: registra la partenza a mano.';

export function orderFlow(state: State, o: Order, today: string = todayRome()): OrderFlow {
  if (o.status === 'dispatched') return { steps: FLOW_STEPS.map(() => 'done'), current: -1, primary: 'none', label: 'Partito', waitsAdmin: false };
  if (o.status === 'cancelled') {
    const shipped = o.lines.some(l => l.shipped > 0);
    return { steps: FLOW_STEPS.map((_, i) => i === 0 || shipped ? 'done' : 'stopped'), current: -1, primary: 'none', label: shipped ? 'Chiuso: residuo annullato' : 'Annullato', waitsAdmin: false };
  }
  const stale = activeOrder(o) && orderPalletsInfo(state, o).stale;
  const mark = (steps: FlowStep[]) => { if (stale) steps[1] = 'warn'; return steps; };

  // Prenotato, oppure residuo dopo una partenza parziale: si prepara l'uscita in corso.
  if (o.status !== 'prepared') {
    const steps = mark(line(PRONTO));
    if (orderWaitsProduction(o) || !openOrderLines(o).length) return { steps, current: PRONTO, primary: 'none', label: 'In attesa di produzione', waitsAdmin: false };
    if (stale) return { steps, current: PRONTO, primary: 'pallets', label: 'Rifai le pedane', waitsAdmin: false };
    return { steps, current: PRONTO, primary: 'prepare', label: 'Conferma il carico', waitsAdmin: false };
  }
  // Pronto: il documento in TeamSystem decide il passo.
  const ts = tsState(o);
  if (ts === 'emesso') {
    // Carico confermato (F8a): la partenza doveva farsi da sola al numero. Se l'ordine è ancora qui lo scarico si è fermato:
    // passo 'stopped' con il motivo. Resta la partenza a mano, il rimedio che il motivo stesso indica (docs/CARICHI.md,
    // «Scarico automatico al numero del documento»). Con lo scarico a mano acceso e per i pronti di prima: come prima.
    if (o.prepared?.confirm && state.carichi?.autoUnload === true) {
      const steps = mark(line(PARTITO)); steps[PARTITO] = 'stopped';
      return { steps, current: PARTITO, primary: 'dispatch', label: 'Registra la partenza', waitsAdmin: false, stopped: unloadBlock(state, o, today) ?? UNLOAD_STOPPED_TEXT };
    }
    return { steps: mark(line(PARTITO)), current: PARTITO, primary: 'dispatch', label: 'Registra la partenza', waitsAdmin: false };
  }
  if (ts === 'passato' || (ts === 'da-rifare' && o.ts?.number)) return { steps: mark(line(NUMERO)), current: NUMERO, primary: 'tsNumber', label: 'Salva il numero', waitsAdmin: true };
  return { steps: mark(line(TEAMSYSTEM)), current: TEAMSYSTEM, primary: 'ts', label: 'Apri la scheda TeamSystem', waitsAdmin: true };
}
