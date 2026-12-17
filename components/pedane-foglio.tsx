/**
 * Pedane P3 (15/12/2026): stampa in ufficio dei Fogli pedana, dei fogli PEDANA NUOVA e dei cartelli (architetto.md v3.1,
 * «Stampa in ufficio (P3)»). Ogni foglio A4 ha due metà A5 uguali (una per lato della pedana), da tagliare sulla linea.
 * Codice a barre Code128 in SVG (lib/barcode128.ts, P3a): solo il codice, scala 100 % in stampa. Ogni scritta viene da
 * lib/pedane-parole.ts. Stessa stampa delle altre (blocco .pick-print, body.printing-pick, pagina «pick» A4 di globals.css).
 * Prove: tests/ui/pedane-foglio.mjs (due metà uguali, codice decodificato, COPIA, AGGIORNATO, cartello).
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { code128Svg } from '../lib/barcode128';
import { sheetData, type SheetData } from '../lib/pallets-sheets';
import { FOGLI, PEDANE } from '../lib/pedane-parole';
import type { State } from '../lib/domain';

export type Sign = { kind: 'entry' } | { kind: 'place'; code: string } | { kind: 'blocked' } | { kind: 'box' };
export type FoglioJob =
  | { kind: 'sheets'; codes: string[]; at: string; trial: boolean }
  | { kind: 'signs'; signs: Sign[]; at: string; trial: boolean };

const stamp = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** Code128 del codice (solo lettere e cifre): l'SVG ha solo rettangoli, il testo non entra. */
function Barcode({ code, heightMm = 22 }: { code: string; heightMm?: number }) {
  return <div className="pf-code">
    <div className="pf-bars" dangerouslySetInnerHTML={{ __html: code128Svg(code, { heightMm }) }}/>
    <p className="pf-code-text">{code}</p>
  </div>;
}

function Trial({ on }: { on: boolean }) { return on ? <p className="pf-trial">{FOGLI.trial}</p> : null; }

/** Metà A5 di un Foglio pedana. */
function PalletHalf({ d, at, trial }: { d: SheetData; at: string; trial: boolean }) {
  const one = d.rows.length === 1 ? d.rows[0] : undefined;
  return <div className="pf-half" data-code={d.code}>
    <Trial on={trial}/>
    <div className="pf-top">
      <p className="pf-kind">{d.mixed ? FOGLI.mixedSheet : PEDANE.palletSheet}</p>
      {d.mark && <p className="pf-mark">{d.mark === 'COPIA' ? PEDANE.copy : PEDANE.updated}</p>}
    </div>
    {one ? <>
      <p className="pf-product">{one.product} <span>{one.productCode}</span></p>
      <div className="pf-main">
        <div><p className="pf-label">{FOGLI.lot}</p><p className="pf-lot">{one.lot}</p></div>
        <div><p className="pf-label">{FOGLI.cartons}</p><p className="pf-lot">{one.cartons}</p></div>
      </div>
      <p className="pf-line">{FOGLI.expiry} {one.expiry}{one.produced ? ` · ${FOGLI.produced} ${one.produced}` : ''}</p>
    </> : <>
      <table className="pf-rows"><thead><tr><th>{FOGLI.lot}</th><th>{FOGLI.article}</th><th>{FOGLI.expiry}</th><th>{FOGLI.cartons}</th></tr></thead>
        <tbody>{d.rows.map(r => <tr key={r.lotId}><td className="pf-rows-lot">{r.lot}</td><td>{r.product} {r.productCode}</td><td>{r.expiry}</td><td className="pf-rows-n">{r.cartons}</td></tr>)}</tbody></table>
      <p className="pf-line">{FOGLI.wholeLine(d.total)}</p>
    </>}
    <Barcode code={d.code}/>
    <p className="pf-line small">{FOGLI.writeHere} <span className="pf-write"/></p>
    <p className="pf-stamp">{FOGLI.printedAt(stamp(at))}</p>
  </div>;
}

/** Metà A5 di un foglio PEDANA NUOVA (blocchetto): righe vuote da scrivere a mano. */
function BlankHalf({ code, mark, at, trial }: { code: string; mark: string; at: string; trial: boolean }) {
  return <div className="pf-half" data-code={code}>
    <Trial on={trial}/>
    <div className="pf-top"><p className="pf-blank-title">{FOGLI.blankTitle}</p>{mark && <p className="pf-mark">{PEDANE.copy}</p>}</div>
    <Barcode code={code} heightMm={20}/>
    <p className="pf-line small">{FOGLI.blankFirst}</p>
    <p className="pf-line small">{FOGLI.blankHelp}</p>
    <table className="pf-rows pf-hand"><thead><tr><th>{FOGLI.lot}</th><th>{FOGLI.article}</th><th>{FOGLI.cartons}</th></tr></thead>
      <tbody>{[0, 1, 2, 3].map(i => <tr key={i}><td/><td/><td/></tr>)}</tbody></table>
    <p className="pf-stamp">{FOGLI.printedAt(stamp(at))}</p>
  </div>;
}

/** Metà A5 di un cartello. */
function SignHalf({ sign, trial }: { sign: Sign; trial: boolean }) {
  return <div className={'pf-half pf-sign ' + sign.kind} data-sign={sign.kind === 'place' ? sign.code : sign.kind}>
    <Trial on={trial}/>
    {sign.kind === 'entry' && <><p className="pf-sign-title small">{FOGLI.entrySignTitle}</p><ol className="pf-entry">{FOGLI.entrySign.map(line => <li key={line}>{line}</li>)}</ol></>}
    {sign.kind === 'place' && <><p className="pf-sign-title">{FOGLI.placeTitle(sign.code)}</p><Barcode code={sign.code} heightMm={30}/></>}
    {sign.kind === 'blocked' && <><p className="pf-sign-title">{PEDANE.blocked}</p><p className="pf-sign-help">{FOGLI.blockedHelp}</p></>}
    {sign.kind === 'box' && <><p className="pf-sign-title">{FOGLI.boxTitle}</p><p className="pf-sign-help">{FOGLI.boxHelp}</p></>}
  </div>;
}

/** Le pagine A4 (ognuna con due metà A5 uguali). Esportata per le prove. */
export function FoglioPages({ state, job }: { state: State; job: FoglioJob }) {
  const pages = job.kind === 'sheets'
    ? job.codes.map(code => {
      const d = sheetData(state, code);
      if (!d) return null;
      const half = d.kind === 'blank' ? <BlankHalf code={d.code} mark={d.mark} at={job.at} trial={job.trial}/> : <PalletHalf d={d} at={job.at} trial={job.trial}/>;
      return <section className="pf-page" key={code} data-page={code}>{half}<div className="pf-cut" aria-hidden="true"/>{half}</section>;
    })
    : job.signs.map((sign, i) => <section className="pf-page" key={i} data-page={sign.kind === 'place' ? sign.code : sign.kind}><SignHalf sign={sign} trial={job.trial}/><div className="pf-cut" aria-hidden="true"/><SignHalf sign={sign} trial={job.trial}/></section>);
  return <div className="pick-print pedane-print">
    <style>{CSS}</style>
    {pages}
  </div>;
}

/** Manda in stampa e chiama onDone dopo la stampa (come le altre stampe del gestionale). */
/** `host`: dove si attacca la stampa; '.app-shell' nel gestionale, '.ipad-app' nella pagina della linea (P3b). */
export default function PedaneFoglioPrint({ state, job, onDone, host = '.app-shell' }: { state: State; job: FoglioJob | null; onDone: () => void; host?: string }) {
  useEffect(() => {
    if (!job) return;
    const body = document.body; body.classList.add('printing-pick');
    const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); onDone(); };
    window.addEventListener('afterprint', finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
  }, [job, onDone]);
  const shell = typeof document !== 'undefined' ? document.querySelector(host) : null;
  return job && shell ? createPortal(<FoglioPages state={state} job={job}/>, shell) : null;
}

/* Stile della stampa: testo #000 peso 400 (regola tipografica di AGENTS.md), linee spesse, misure in mm. */
const CSS = `
.pedane-print .pf-page { page: pick; break-after: page; width: 190mm; height: 277mm; overflow: hidden; display: flex; flex-direction: column; }
.pedane-print .pf-page:last-child { break-after: auto; }
.pedane-print .pf-half { flex: 1 1 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: 1.5mm; padding: 4mm 6mm; }
.pedane-print .pf-cut { flex: none; border-top: 0.4mm dashed #000; }
.pedane-print p { margin: 0; }
.pedane-print .pf-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; border-bottom: 0.8mm solid #000; padding-bottom: 1mm; }
.pedane-print .pf-kind { font-size: 16pt; }
.pedane-print .pf-mark { font-size: 20pt; border: 0.8mm solid #000; padding: 0 3mm; letter-spacing: 0.04em; }
.pedane-print .pf-product { font-size: 18pt; line-height: 1.15; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pedane-print .pf-product span { font-size: 13pt; }
.pedane-print .pf-main { display: grid; grid-template-columns: 1fr auto; gap: 6mm; align-items: end; }
.pedane-print .pf-label { font-size: 11pt; }
.pedane-print .pf-lot { font-size: 40pt; line-height: 1; }
.pedane-print .pf-line { font-size: 13pt; }
.pedane-print .pf-line.small { font-size: 10.5pt; }
.pedane-print .pf-write { display: inline-block; width: 30mm; border-bottom: 0.4mm solid #000; }
.pedane-print .pf-code { display: flex; flex-direction: column; align-items: center; }
.pedane-print .pf-bars svg { display: block; }
.pedane-print .pf-code-text { font-size: 16pt; letter-spacing: 0.08em; }
.pedane-print .pf-stamp { margin-top: auto; font-size: 9pt; }
.pedane-print .pf-trial { border: 0.6mm dashed #000; padding: 1mm; text-align: center; font-size: 11pt; }
.pedane-print .pf-rows { width: 100%; border-collapse: collapse; font-size: 12pt; }
.pedane-print .pf-rows th { font-size: 9.5pt; text-align: left; border-bottom: 0.6mm solid #000; padding: 0.5mm 1mm; font-weight: 400; }
.pedane-print .pf-rows td { border-bottom: 0.3mm solid #000; padding: 0.8mm 1mm; }
.pedane-print .pf-rows-lot { font-size: 16pt; }
.pedane-print .pf-rows-n { font-size: 16pt; text-align: right; }
.pedane-print .pf-hand td { height: 9mm; }
.pedane-print .pf-blank-title { font-size: 30pt; letter-spacing: 0.04em; }
.pedane-print .pf-sign { align-items: center; justify-content: center; text-align: center; gap: 4mm; }
.pedane-print .pf-sign-title { font-size: 64pt; line-height: 1; }
.pedane-print .pf-sign-title.small { font-size: 22pt; }
.pedane-print .pf-sign-help { font-size: 18pt; line-height: 1.25; }
.pedane-print .pf-entry { text-align: left; font-size: 17pt; line-height: 1.3; margin: 0; padding-left: 0; list-style: none; display: grid; gap: 2.5mm; }
`;
