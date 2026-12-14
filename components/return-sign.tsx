"use client";
/**
 * Cartello «RESO – NON USARE» (collaudo giro 4, punto 3): un foglio A4 da attaccare alla pedana del reso. Il reso sta nello
 * stesso lotto e spesso nella stessa area della merce buona: sullo scaffale lo distingue solo il cartello. Stampa dalla
 * finestra Reso o dalla riga del reso (niente Zebra). Solo lettura: niente cambia nel gestionale. Testo #000 peso 400.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Lot, Product } from '../lib/domain';

export type ReturnSignJob = {
  code: string; name: string; lot: string; quantity: number; unit: string; reference: string; area: string;
  /** Giorno del reso (gg/mm/aaaa) e ora di stampa. */
  day: string; printedAt: string; trial: boolean;
};

const stamp = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

function ReturnSignPage({ job }: { job: ReturnSignJob }) {
  return <div className="pick-print" data-kind="return-sign">
    <section className="pick-page return-sign" aria-label={`Cartello reso lotto ${job.lot}`}>
      {job.trial && <p className="return-sign-trial">MODALITÀ PROVA – NON È UN CARTELLO VERO</p>}
      <p className="return-sign-title rev">RESO – NON USARE</p>
      <p className="return-sign-sub">Merce in quarantena: non caricare, non vendere, non spostare con la merce buona.</p>
      <dl className="return-sign-data">
        <div><dt>Articolo</dt><dd>{job.code}{job.name ? ` · ${job.name}` : ''}</dd></div>
        <div><dt>Lotto</dt><dd className="big">{job.lot}</dd></div>
        <div><dt>Quantità</dt><dd className="big">{job.quantity} {job.unit}</dd></div>
        <div><dt>Documento o riferimento</dt><dd>{job.reference}</dd></div>
        <div><dt>Area</dt><dd>{job.area}</dd></div>
        <div><dt>Reso del</dt><dd>{job.day}</dd></div>
      </dl>
      <p className="return-sign-foot">Lo toglie solo l’amministrazione, dopo «Esito del reso» nel gestionale (torna merce buona oppure scarto).</p>
      <p className="return-sign-check">Controllato da <span className="recall-p-line long"/> il <span className="recall-p-line"/></p>
      <p className="return-sign-stamp">Stampato il {stamp(job.printedAt)}</p>
    </section>
  </div>;
}

/** Manda in stampa il cartello e lo toglie dopo la stampa (stesso blocco .pick-print delle altre stampe). */
export default function ReturnSignPrint({ job, onDone }: { job: ReturnSignJob | null; onDone: () => void }) {
  useEffect(() => {
    if (!job) return;
    const body = document.body; body.classList.add('printing-pick');
    const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); onDone(); };
    window.addEventListener('afterprint', finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
  }, [job, onDone]);
  const shell = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null;
  return job && shell ? createPortal(<ReturnSignPage job={job}/>, shell) : null;
}

function Field({ label, children, hint, wide = false }: { label: string; children: ReactNode; hint?: string; wide?: boolean }) {
  return <label className={'field ' + (wide ? 'span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);

/**
 * Riga di un reso in quarantena (giro 4, punti 2 e 3): «Torna merce buona» solo per l'amministrazione (lot.returnRelease);
 * «Metti da parte» porta il reso in un'altra area e lo lascia in quarantena (lot.transfer con keepReturn). Più il cartello.
 */
export function ReturnLotFields({ lot, product, areas, canRelease, onSign }: { lot: Lot; product?: Product; areas: string[]; canRelease: boolean; onSign: () => void }) {
  const others = areas.filter(a => a !== lot.area);
  const [mode, setMode] = useState<'release' | 'aside'>(canRelease ? 'release' : 'aside');
  return <div className="form-grid">
    <p className="span-2">{product?.code} · Lotto {lot.code} · {nf(lot.blocked)} {product?.unit} in quarantena in {lot.area} ({lot.returnRef})</p>
    <fieldset className="field span-2 return-move"><span>Cosa fai</span>
      <label className="check-label"><input type="radio" name="returnMove" value="release" checked={mode === 'release'} disabled={!canRelease} onChange={() => setMode('release')}/>Torna merce buona (esito del reso){canRelease ? '' : ': solo l’amministrazione'}</label>
      <label className="check-label"><input type="radio" name="returnMove" value="aside" checked={mode === 'aside'} disabled={!others.length} onChange={() => setMode('aside')}/>Metti da parte in un’altra area: resta in quarantena{others.length ? '' : ' (c’è una sola area)'}</label>
    </fieldset>
    <Field label={mode === 'release' ? 'Quantità buona' : 'Quantità da mettere da parte'}><input key={mode} name="quantity" type="number" min="1" max={lot.blocked} step="1" required defaultValue={mode === 'aside' ? lot.blocked : undefined} autoFocus/></Field>
    {mode === 'release'
      ? <Field label="Area della merce buona" hint="Anche la stessa area del reso."><select name="area" required defaultValue={lot.area}>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select></Field>
      : <Field label="Area dove lo metti"><select name="area" required defaultValue={others[0]}>{others.map(a => <option key={a} value={a}>{a}</option>)}</select></Field>}
    {mode === 'release' && <><Field label="Responsabile del controllo"><input name="responsible" required/></Field><Field label="Motivo (cosa hai controllato)" wide><textarea name="reason" required/></Field></>}
    <p className="form-help span-2">{mode === 'release' ? 'La merce torna libera con la merce buona dello stesso lotto, separata dal reso. Quella non buona si toglie con «Scarto».' : 'Il reso cambia area e resta bloccato con il suo riferimento: non si ordina e non si carica. Attacca il cartello RESO alla pedana.'}</p>
    <p className="span-2"><button type="button" className="button secondary small" onClick={onSign}>Stampa il cartello RESO</button></p>
  </div>;
}

/** Esito di tutti i resi dello stesso documento (giro 4, punto 8): una scelta, merce buona o scarto. */
export function ReturnDocFields({ lots, product, areas }: { lots: Lot[]; product: (id: string) => Product | undefined; areas: string[] }) {
  const [outcome, setOutcome] = useState<'release' | 'scrap'>('release');
  return <div className="form-grid">
    <ul className="span-2 return-doc-rows">{lots.map(l => <li key={l.id}>{product(l.productId)?.code} · lotto {l.code} · {nf(l.blocked)} {product(l.productId)?.unit} in {l.area} ({l.returnRef})</li>)}</ul>
    <fieldset className="field span-2 return-move"><span>Esito per tutte le righe</span>
      <label className="check-label"><input type="radio" name="outcome" value="release" checked={outcome === 'release'} onChange={() => setOutcome('release')}/>Torna merce buona</label>
      <label className="check-label"><input type="radio" name="outcome" value="scrap" checked={outcome === 'scrap'} onChange={() => setOutcome('scrap')}/>Scarto</label>
    </fieldset>
    {outcome === 'release' && <Field label="Area della merce buona" hint="Vuoto: ogni riga resta nella sua area."><select name="area" defaultValue=""><option value="">La stessa di ogni riga</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select></Field>}
    <Field label="Responsabile"><input name="responsible" required/></Field>
    <Field label={outcome === 'release' ? 'Motivo (cosa hai controllato)' : 'Motivo dello scarto'} wide><textarea name="reason" required/></Field>
    <p className="form-help span-2">Vale per tutte le righe qui sopra. Se una parte è buona e una no, chiudi le righe una per una dal magazzino.</p>
  </div>;
}
