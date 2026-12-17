"use client";
/**
 * Pedane P3b (17/12/2026): Fogli pedana stampati dal reparto, sulla pagina della linea dopo la chiusura (Teo, 15/12 ore
 * 14:55). Un tasto grande «Stampa i fogli pedana (N)» → stampa del browser (A4 in due metà A5, codice a barre) sulla
 * stampante normale del reparto → «I fogli sono usciti bene?» → Sì (pallet.printed) e «Dopo: attacca i fogli alle pedane»,
 * oppure No (restano da stampare). Niente Zebra, niente ponte. Interruttore spento o niente da stampare: non disegna
 * niente, la pagina della linea resta com'era. Tutto in questo file, così line-app.tsx cambia di una riga.
 * Logica in lib/pallets-linea.ts; parole in lib/pedane-parole.ts (LINEA). Prove: tests/pallets-linea.test.ts,
 * tests/ui/linea-fogli.mjs.
 */
import { useCallback, useState } from 'react';
import { Check, Printer, RefreshCw } from 'lucide-react';
import type { Action, State } from '../lib/domain';
import { LINEA_START, lineaAnswer, lineaPrint, lineaSheets, lineaView } from '../lib/pallets-linea';
import { LINEA, PEDANE } from '../lib/pedane-parole';
import PedaneFoglioPrint, { type FoglioJob } from './pedane-foglio';

type Props = { state: State; today: string; busy: boolean; can: (t: Action['type']) => boolean; send: (a: Action, m: string) => Promise<boolean> };

export default function LineaFogli({ state, today, busy, can, send }: Props) {
  const [flow, setFlow] = useState(LINEA_START);
  const [job, setJob] = useState<FoglioJob | null>(null);
  const done = useCallback(() => setJob(null), []);
  const sheets = lineaSheets(state, today);
  const view = lineaView(sheets, flow);
  if (view.kind === 'nulla' || !can('pallet.printed')) return null;

  function print(codes: string[]) {
    setFlow(f => lineaPrint(f, state, codes));
    setJob({ kind: 'sheets', codes, at: new Date().toISOString(), trial: false });
  }
  async function yes() {
    const saved = await send({ type: 'pallet.printed', codes: flow.codes, keys: flow.keys } as unknown as Action, LINEA.saved(flow.codes.length));
    setFlow(f => lineaAnswer(f, true, saved));
  }
  const off = busy || Boolean(job);

  return <section className="ipad-card linea-fogli" aria-labelledby="linea-fogli-title">
    <h2 id="linea-fogli-title">{LINEA.title}</h2>
    {sheets && sheets.born.length > 0 && <p className="ipad-help">{PEDANE.bornToday(sheets.born.length)}</p>}
    {view.kind === 'stampa' && <>
      {view.no && <p className="ipad-alert amber" role="status"><span>{LINEA.stillToPrint}</span></p>}
      <button className="ipad-btn primary wide" type="button" disabled={off} onClick={() => print(sheets!.codes)}><Printer size={22}/>{LINEA.printSheets(view.n)}</button>
      <p className="ipad-help">{LINEA.help}</p>
    </>}
    {view.kind === 'domanda' && <div className="linea-fogli-ask" role="status">
      <p className="linea-fogli-q">{LINEA.sheetsOk}</p>
      <div className="ipad-row">
        <button className="ipad-btn" type="button" disabled={off} onClick={() => setFlow(f => lineaAnswer(f, false))}>{LINEA.no}</button>
        <button className="ipad-btn primary" type="button" disabled={off} onClick={() => void yes()}><Check size={22}/>{LINEA.yes}</button>
      </div>
    </div>}
    {view.kind === 'fatto' && <>
      <p className="line-load linea-fogli-next" role="status"><Check size={24}/><span>{LINEA.next}</span></p>
      <button className="ipad-btn" type="button" disabled={off} onClick={() => print(flow.last)}><RefreshCw size={20}/>{LINEA.reprint}</button>
    </>}
    <PedaneFoglioPrint state={state} job={job} onDone={done} host=".ipad-app"/>
  </section>;
}
