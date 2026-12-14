"use client";
/**
 * EPAL dei clienti (Carichi 7/9, decisione D9 del 10/12/2026: EPAL a rendere). Un saldo per cliente, fuori dalla scheda
 * del cliente: positivo = il cliente ha EPAL nostre. «Da avviare» finché non c'è il saldo iniziale firmato (mai uno 0
 * finto). Per riga «EPAL rese» (anche il laboratorio) e «Rettifica» (amministrazione); «Scarica i saldi (CSV)».
 * La schermata «Carichi» (pezzo 9) lo monta nella scheda «EPAL dei clienti»; le finestre le apre chi lo monta (onOpen).
 */
import { useState } from 'react';
import { Download } from 'lucide-react';
import type { Action, State } from '../lib/domain';
import { trialFileName } from '../lib/trial';
import { excelText } from '../lib/teamsystem-export';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const signed = (v: number) => v < 0 ? `−${n(-v)}` : n(v);
const euro = (cents: number) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100);
const dmy = (d: string) => d.split('-').reverse().join('/');

export type EpalRow = { customerId: string; code: string; name: string; balance: number; started: boolean; lastAt?: string; cents?: number };

/** Righe dei saldi: clienti attivi e clienti con un saldo, per codice. Il valore in euro solo se impostato. */
export function epalRows(state: State): EpalRow[] {
  const value = state.carichi?.epalValueCents;
  return (state.customers ?? []).filter(c => c.active || state.epal?.[c.id]).map(c => {
    const e = state.epal?.[c.id];
    return { customerId: c.id, code: c.code, name: c.name, balance: e?.balance ?? 0, started: Boolean(e?.started), ...(e ? { lastAt: e.lastAt } : {}), ...(e && value !== undefined ? { cents: e.balance * value } : {}) };
  }).sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));
}

/** CSV con il punto e virgola (Excel italiano). Codice e nome con «=», «+», «-» o «@» in testa: apostrofo davanti (excelText). */
export function epalCsv(rows: EpalRow[]): string {
  const cell = (v: string) => /[;"\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
  return ['Codice;Cliente;EPAL nostre dal cliente;Saldo iniziale firmato;Ultimo movimento;Valore (euro)', ...rows.map(r => [excelText(r.code), excelText(r.name), String(r.balance), r.started ? 'sì' : 'da avviare', r.lastAt ? dmy(r.lastAt) : '', r.cents !== undefined ? (r.cents / 100).toFixed(2).replace('.', ',') : ''].map(cell).join(';'))].join('\r\n') + '\r\n';
}

export default function EpalPanel({ state, today, can, disabled, onOpen }: { state: State; today: string; can: (type: Action['type']) => boolean; disabled: boolean; onOpen: (kind: 'epalrese' | 'epaladjust', customerId: string) => void }) {
  const [onlyOpen, setOnlyOpen] = useState(false);
  const all = epalRows(state);
  const rows = onlyOpen ? all.filter(r => r.balance > 0) : all;
  const total = all.reduce((t, r) => t + Math.max(0, r.balance), 0);
  function download() {
    const url = URL.createObjectURL(new Blob(['﻿' + epalCsv(all)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = trialFileName(`prima-colazione-epal-${today}.csv`); a.click(); URL.revokeObjectURL(url);
  }
  return <section className="panel epal-panel" aria-labelledby="epal-title">
    <div className="panel-head"><div><h2 id="epal-title">EPAL dei clienti</h2><p>{n(total)} EPAL nostre presso i clienti · {all.filter(r => !r.started).length} saldi da avviare</p></div>
      <div className="page-actions"><label className="check-label epal-filter"><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)}/>Solo con EPAL da ritirare</label><button type="button" className="button secondary small" onClick={download}><Download size={15}/>Scarica i saldi (CSV)</button></div></div>
    {rows.length ? <div className="table-scroll"><table className="data-table epal-table">
      <thead><tr><th>Cliente</th><th className="num">EPAL nostre dal cliente</th>{state.carichi?.epalValueCents !== undefined && <th className="num">In euro</th>}<th>Ultimo movimento</th><th><span className="sr-only">Operazioni</span></th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.customerId}>
        <td>{r.code} · {r.name}</td>
        <td className="num">{signed(r.balance)}{!r.started && <span className="chip amber epal-chip">da avviare</span>}</td>
        {state.carichi?.epalValueCents !== undefined && <td className="num">{r.cents !== undefined ? euro(r.cents) : '—'}</td>}
        <td>{r.lastAt ? dmy(r.lastAt) : '—'}</td>
        <td className="epal-actions">{can('epal.return') && <button type="button" className="button secondary small" disabled={disabled} onClick={() => onOpen('epalrese', r.customerId)}>EPAL rese</button>}{can('epal.adjust') && <button type="button" className="button ghost small" disabled={disabled} onClick={() => onOpen('epaladjust', r.customerId)}>Rettifica</button>}</td>
      </tr>)}</tbody>
    </table></div> : <p className="panel-body">{all.length ? 'Nessun cliente con EPAL da ritirare.' : 'Nessun cliente in anagrafica.'}</p>}
    <p className="footer-note epal-note">Positivo = il cliente ha EPAL nostre; sotto zero = le dobbiamo noi. Il saldo cambia con le partenze (consegnate − rese), con «EPAL rese» al rientro e con le rettifiche motivate.</p>
  </section>;
}
