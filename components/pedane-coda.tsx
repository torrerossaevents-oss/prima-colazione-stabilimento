"use client";
/**
 * Pedane P3 (15/12/2026): in Magazzino, «Fogli pedana da stampare (N)» → «Stampa tutti» → «I fogli sono usciti bene?»
 * → «Dopo: Porta i fogli in reparto» (architetto.md v3.1, «Il percorso» passo 2). Più il blocchetto PEDANA NUOVA da 20
 * (a 5 rimasti «Stampa il blocchetto»), la ristampa a mano (COPIA o AGGIORNATO) e i cartelli. Si vede solo a interruttore
 * acceso. Ogni scritta viene da lib/pedane-parole.ts. Prove: tests/pallets-sheets.test.ts, tests/ui/pedane-foglio.mjs.
 */
import { useCallback, useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import type { Action, State } from '../lib/domain';
import { palletsOn } from '../lib/pallets';
import { blankWarning, blanksToPrint, findForReprint, placesFromText, printedKeys, sheetData, sheetQueue } from '../lib/pallets-sheets';
import { FOGLI, PEDANE, shortCode } from '../lib/pedane-parole';
import PedaneFoglioPrint, { type FoglioJob, type Sign } from './pedane-foglio';

type Props = {
  state: State;
  canPrint: boolean;
  canBlank: boolean;
  disabled: boolean;
  trial: boolean;
  onAction: (action: Action, message: string) => Promise<boolean>;
};

export default function PedaneCoda({ state, canPrint, canBlank, disabled, trial, onAction }: Props) {
  const [job, setJob] = useState<FoglioJob | null>(null);
  /** Fogli appena mandati in stampa con l'impronta della carta uscita (printedKeys), in attesa di «I fogli sono usciti bene?». */
  const [asked, setAsked] = useState<{ codes: string[]; keys: string[] } | null>(null);
  const [sent, setSent] = useState(false);
  const [wantBlank, setWantBlank] = useState(false);
  const [typed, setTyped] = useState('');
  const [reprintError, setReprintError] = useState('');
  const [places, setPlaces] = useState('');
  const [placesError, setPlacesError] = useState('');
  const on = palletsOn(state);
  const queue = on ? sheetQueue(state) : { codes: [], blankLeft: 0 };
  const blanks = on ? blanksToPrint(state) : [];

  const printSheets = useCallback((codes: string[]) => {
    if (!codes.length) return;
    setSent(false);
    setJob({ kind: 'sheets', codes, at: new Date().toISOString(), trial });
    // Impronta presa adesso, dallo stesso stato che va sulla carta: se la pedana cambia prima del «Sì», torna AGGIORNATO.
    setAsked({ codes, keys: printedKeys(state, codes) });
  }, [trial, state]);
  const printSigns = (signs: Sign[]) => setJob({ kind: 'signs', signs, at: new Date().toISOString(), trial });
  const done = useCallback(() => setJob(null), []);

  // Blocchetto appena riservato: si stampa da solo quando i 20 codici arrivano nello stato.
  useEffect(() => {
    if (wantBlank && blanks.length) { setWantBlank(false); printSheets(blanks); }
  }, [wantBlank, blanks, printSheets]);

  if (!on) return null;

  async function confirmPrinted() {
    if (!asked) return;
    if (await onAction({ type: 'pallet.printed', codes: asked.codes, keys: asked.keys } as unknown as Action, FOGLI.saved(asked.codes.length))) { setAsked(null); setSent(true); }
  }
  async function printBlock() {
    if (blanks.length) { printSheets(blanks); return; }
    if (await onAction({ type: 'pallet.blank' } as Action, FOGLI.blankSaved)) setWantBlank(true);
  }
  function reprint() {
    const code = findForReprint(state, typed);
    if (!code) { setReprintError(FOGLI.reprintNone); return; }
    setReprintError(''); setTyped('');
    printSheets([code]);
  }
  function printPlaces() {
    const { places: list, bad } = placesFromText(places);
    setPlacesError(bad.length ? FOGLI.placesBad(bad) : '');
    if (list.length && !bad.length) printSigns(list.map(code => ({ kind: 'place', code })));
  }

  const busy = disabled || Boolean(job);
  return <section className="panel pedane-coda" style={{ margin: '0 0 16px' }} aria-labelledby="pedane-coda-title">
    <div className="panel-head"><div>
      <h2 id="pedane-coda-title">{PEDANE.sheetsToPrint(queue.codes.length)}</h2>
      <p>{FOGLI.blankLeft(queue.blankLeft)}</p>
    </div>
    <div className="page-actions"><button className="button primary small" type="button" disabled={busy || !canPrint || !queue.codes.length} onClick={() => printSheets(queue.codes)}><Printer size={15}/>{PEDANE.printAll}</button></div></div>
    <div className="panel-body">
      {queue.codes.length ? <div className="table-wrap"><table className="data-table pedane-coda-table"><thead><tr><th>{PEDANE.pallet}</th><th>{FOGLI.lot}</th><th>{FOGLI.article}</th><th>{FOGLI.cartons}</th><th/></tr></thead>
        <tbody>{queue.codes.map(code => { const d = sheetData(state, code)!; return <tr key={code} data-code={code}>
          <td>{shortCode(code)}</td><td>{d.rows.map(r => r.lot).join(', ')}</td><td>{[...new Set(d.rows.map(r => r.product))].join(', ')}</td><td>{d.total}</td><td>{d.mark === 'AGGIORNATO' ? PEDANE.updated : ''}</td>
        </tr>; })}</tbody></table></div> : <p className="form-help">{FOGLI.queueEmpty}</p>}

      {asked && <div className="notice amber pedane-coda-ask" role="status" style={{ marginTop: 12 }}><div>
        <b>{PEDANE.sheetsOk}</b>
        <div className="page-actions"><button className="button primary small" type="button" disabled={busy} onClick={confirmPrinted}>{FOGLI.yes}</button><button className="button secondary small" type="button" disabled={busy} onClick={() => printSheets(asked.codes)}>{FOGLI.no}</button></div>
      </div></div>}
      {sent && !asked && <p className="pedane-coda-next" role="status" style={{ marginTop: 12 }}>{PEDANE.nextText(PEDANE.bringSheets)}</p>}

      {(blankWarning(state) || blanks.length > 0) && <div className="notice amber pedane-coda-blank" style={{ marginTop: 12 }}><div>
        <p>{blanks.length ? FOGLI.blankToPrint(blanks.length) : FOGLI.blankWarn(queue.blankLeft)}</p>
        {canBlank || blanks.length ? <div className="page-actions"><button className="button secondary small" type="button" disabled={busy || (!blanks.length && !canBlank) || !canPrint} onClick={printBlock}><Printer size={15}/>{PEDANE.printBlock}</button></div> : <p className="form-help">{FOGLI.blankOnlyAdmin}</p>}
      </div></div>}

      <form className="pedane-coda-reprint" style={{ marginTop: 16 }} onSubmit={e => { e.preventDefault(); reprint(); }}>
        <label className="field"><span>{FOGLI.reprint}</span>
          <input value={typed} onChange={e => setTyped(e.target.value)} maxLength={20} autoComplete="off" inputMode="text" aria-describedby="pedane-reprint-help"/>
          <small id="pedane-reprint-help">{reprintError || FOGLI.reprintHelp}</small></label>
        <div className="page-actions"><button className="button secondary small" type="submit" disabled={busy || !canPrint || !typed.trim()}>{FOGLI.reprintButton}</button></div>
      </form>

      <div className="pedane-coda-signs" style={{ marginTop: 16 }}>
        <h3>{FOGLI.signs}</h3>
        <p className="form-help">{FOGLI.signsHelp}</p>
        <div className="page-actions">
          <button className="button secondary small" type="button" disabled={busy} onClick={() => printSigns([{ kind: 'entry' }])}>{FOGLI.entrySignButton}</button>
          <button className="button secondary small" type="button" disabled={busy} onClick={() => printSigns([{ kind: 'blocked' }])}>{FOGLI.blockedButton}</button>
          <button className="button secondary small" type="button" disabled={busy} onClick={() => printSigns([{ kind: 'box' }])}>{FOGLI.boxButton}</button>
        </div>
        <form onSubmit={e => { e.preventDefault(); printPlaces(); }} style={{ marginTop: 8 }}>
          <label className="field"><span>{FOGLI.placesLabel}</span>
            <input value={places} onChange={e => setPlaces(e.target.value)} maxLength={400} autoComplete="off" aria-describedby="pedane-places-help"/>
            <small id="pedane-places-help">{placesError || FOGLI.placesHelp}</small></label>
          <div className="page-actions"><button className="button secondary small" type="submit" disabled={busy || !places.trim()}>{FOGLI.placesButton}</button></div>
        </form>
      </div>
    </div>
    <PedaneFoglioPrint state={state} job={job} onDone={done}/>
  </section>;
}
