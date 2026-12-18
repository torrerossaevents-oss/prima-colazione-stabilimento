"use client";
/**
 * Cartello «VENDUTA» (flusso completo, pezzo F8b, correzione A7 dell'osservatore v3): un A4 orizzontale da mettere sulla
 * pedana che è rimasta in cella con «Parte più tardi». La merce è già scaricata dal gestionale ma è ancora lì: senza il
 * cartello in cella sembra merce libera. Si legge da lontano: «VENDUTA», cliente, documento, «parte il gg/mm».
 * Solo testo nero, peso 400 (AGENTS.md, regola tipografica), niente fondi pieni. Si stampa e basta: nessun file salvato,
 * niente cambia nel gestionale (il cartello porta nome e numero veri). Stesso blocco .pick-print delle altre stampe.
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { SoldSignJob } from '../lib/not-left-view';

const stamp = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

/**
 * Misure in mm/pt per la pagina .pick-sign (273 × 186 mm, A4 orizzontale con 12 mm di margine): «VENDUTA» a 136 pt
 * (circa 48 mm di altezza delle lettere), «PARTE IL gg/mm» a 84 pt su una riga con il giorno della settimana sotto, il cliente a
 * 44 pt su due righe al massimo.
 */
const SOLD_CSS = `
.sold-sign { gap: 3mm; }
.pick-print .sold-sign-title { font-size: 136pt; line-height: 0.95; letter-spacing: 0.03em; text-align: center; }
.pick-print .sold-sign-customer { font-size: 44pt; line-height: 1.08; text-align: center; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pick-print .sold-sign-doc { font-size: 30pt; line-height: 1.1; text-align: center; }
.pick-print .sold-sign-when { display: flex; flex-direction: column; align-items: center; gap: 1mm; border-top: 0.8mm solid #000; border-bottom: 0.8mm solid #000; padding: 2mm 0; text-align: center; }
.pick-print .sold-sign-day { font-size: 84pt; line-height: 1; white-space: nowrap; }
.pick-print .sold-sign-weekday { font-size: 22pt; line-height: 1.1; }
.pick-print .sold-sign-foot { display: flex; justify-content: space-between; gap: 6mm; font-size: 12pt; line-height: 1.25; }
.pick-print .sold-sign-lots { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pick-print .sold-sign-trial { border: 0.6mm dashed #000; padding: 1mm 2mm; text-align: center; font-size: 14pt; }
`;

function SoldSignPage({ job }: { job: SoldSignJob }) {
  return <div className="pick-print" data-kind="sold-sign">
    <style>{SOLD_CSS}</style>
    <section className="pick-sign sold-sign" aria-label={`Cartello VENDUTA per ${job.customer}`}>
      {job.trial && <p className="sold-sign-trial">MODALITÀ PROVA – NON È UN CARTELLO VERO</p>}
      <p className="sold-sign-title">VENDUTA</p>
      <p className="sold-sign-customer">{job.customer}</p>
      <p className="sold-sign-doc">{job.doc}</p>
      <p className="sold-sign-when"><span className="sold-sign-day">PARTE IL {job.day}</span><span className="sold-sign-weekday">{job.dayLong}</span></p>
      <div className="sold-sign-foot">
        <p className="sold-sign-lots">{job.lots.join(' – ')}</p>
        <p>Ordine {job.order} · uscita {job.n} · stampato il {stamp(job.printedAt)}</p>
      </div>
    </section>
  </div>;
}

/** Manda in stampa il cartello e lo toglie dopo la stampa (come il cartello del reso, components/return-sign.tsx). */
export default function SoldSignPrint({ job, onDone }: { job: SoldSignJob | null; onDone: () => void }) {
  useEffect(() => {
    if (!job) return;
    const body = document.body; body.classList.add('printing-pick');
    const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); onDone(); };
    window.addEventListener('afterprint', finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
  }, [job, onDone]);
  const shell = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null;
  return job && shell ? createPortal(<SoldSignPage job={job}/>, shell) : null;
}
