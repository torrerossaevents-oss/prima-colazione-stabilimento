/**
 * Revisione del reparto 17/12, gruppo 2 (g6): ts.issue ripetuto dopo lo scarico automatico con lo stesso numero e la stessa
 * data ma l'altro tipo (DDT invece di fattura, o il contrario). Non è lo stesso documento e la merce è già scaricata: il
 * rifiuto lo dice e rimanda a «Correggi documento» (scheda dell'ordine › Altro), per riferimento e per ordini.
 * Prima: per riferimento «Riferimento … non trovato: forse l’ordine è già partito o annullato», per ordini «non è pronto:
 * prima «Segna pronto»», due frasi che non dicono cosa fare. La tabella tiene anche i casi che NON devono cambiare.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Action, State } from '../lib/domain.ts';
import { act, base, check, lastOrder, newOrder, order, send, TODAY } from './helpers/carichi-prova.ts';

const YESTERDAY = '2026-12-10';
const KIND_TEXT = (doc: string, other: string) =>
  `${doc} già registrat${doc.startsWith('DDT') ? 'o' : 'a'} per Forno PROVA Verdi e la merce è già scaricata: con il tipo «${other}» non è lo stesso documento. Per cambiare il tipo usa «Correggi documento» (scheda dell’ordine › Altro).`;

/** Ordine di chi ritira (Forno PROVA Verdi), passato a TeamSystem col tipo dato e registrato col numero 45: scaricato da solo. */
function departed(kind: 'DDT' | 'FA'): { s: State; a: string; ref: string } {
  let s = base();
  s = newOrder(s, '8103', [['261204', 10]]); const a = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a } as Action);
  s = send(s, [a], kind);
  const ref = order(s, a).ts!.ref;
  s = act(s, { type: 'ts.issue', entries: [{ ref, number: '45', date: TODAY }], source: 'mano' });
  assert.equal(order(s, a).status, 'dispatched', 'scaricato al numero');
  return { s, a, ref };
}

type Row = { name: string; from: 'DDT' | 'FA'; by: 'ref' | 'ordini'; kind?: unknown; number?: string; date?: string; source?: 'mano' | 'xml'; out: RegExp | string | 'già registrato' };
const FA = 'Fattura accompagnatoria 45 del 11/12/2026';
const DDT = 'DDT 45 del 11/12/2026';
const rows: Row[] = [
  // Cambiano: l'altro tipo, per riferimento e per ordini, da fattura e da DDT, anche dal file.
  { name: 'FA → DDT per riferimento', from: 'FA', by: 'ref', kind: 'DDT', out: KIND_TEXT(FA, 'DDT') },
  { name: 'FA → DDT per ordini', from: 'FA', by: 'ordini', kind: 'DDT', out: KIND_TEXT(FA, 'DDT') },
  { name: 'DDT → FA per riferimento', from: 'DDT', by: 'ref', kind: 'FA', out: KIND_TEXT(DDT, 'Fattura accompagnatoria') },
  { name: 'DDT → FA per ordini', from: 'DDT', by: 'ordini', kind: 'FA', out: KIND_TEXT(DDT, 'Fattura accompagnatoria') },
  { name: 'FA → DDT dal file', from: 'FA', by: 'ref', kind: 'DDT', source: 'xml', out: KIND_TEXT(FA, 'DDT') },
  // Non cambiano.
  { name: 'stesso tipo per riferimento', from: 'FA', by: 'ref', kind: 'FA', out: 'già registrato' },
  { name: 'senza tipo per riferimento', from: 'FA', by: 'ref', out: 'già registrato' },
  { name: 'stesso tipo per ordini', from: 'DDT', by: 'ordini', kind: 'DDT', out: 'già registrato' },
  { name: 'senza tipo per ordini', from: 'DDT', by: 'ordini', out: 'già registrato' },
  { name: 'altro numero per riferimento', from: 'FA', by: 'ref', kind: 'DDT', number: '46', out: /^Riferimento PC [0-9A-F]{8}-1 non trovato: forse l’ordine è già partito o annullato\.$/ },
  { name: 'altra data per riferimento', from: 'FA', by: 'ref', kind: 'DDT', date: YESTERDAY, out: /^Riferimento PC [0-9A-F]{8}-1 non trovato/ },
  // Dal gruppo 8 il rifiuto di prima dice «Conferma il carico» (tsNotReadyText in lib/domain.ts; unione 17/12).
  { name: 'altro numero per ordini', from: 'FA', by: 'ordini', kind: 'DDT', number: '46', out: /^L’ordine di Forno PROVA Verdi non è pronto: prima «Conferma il carico»\.$/ },
  { name: 'tipo sbagliato per riferimento', from: 'FA', by: 'ref', kind: 'XX', out: /^Riferimento PC [0-9A-F]{8}-1 non trovato/ },
];

for (const r of rows) {
  test(`ts.issue ripetuto dopo lo scarico, ${r.name}: ${typeof r.out === 'string' && r.out !== 'già registrato' ? 'rimanda a «Correggi documento»' : 'come prima'}`, () => {
    const { s, a, ref } = departed(r.from);
    const entry = { ...(r.by === 'ref' ? { ref } : { orderIds: [a] }), number: r.number ?? '45', date: r.date ?? TODAY, ...(r.kind !== undefined ? { kind: r.kind } : {}) };
    const run = () => act(s, { type: 'ts.issue', entries: [entry], source: r.source ?? 'mano' } as Action);
    if (r.out === 'già registrato') {
      const t = run();
      assert.match(t.audit.at(-1)!.detail, /già registrat[oa] per Forno PROVA Verdi: la merce è già scaricata, niente di nuovo\./);
      assert.deepEqual(t.audit.at(-1)!.moves ?? [], [], 'nessun movimento');
      assert.equal(t.lots.find(l => l.code === '261204')!.quantity, s.lots.find(l => l.code === '261204')!.quantity);
      check(t);
      return;
    }
    const before = JSON.stringify(s);
    assert.throws(run, (err: Error) => {
      if (typeof r.out === 'string') assert.equal(err.message, r.out); else assert.match(err.message, r.out);
      return true;
    });
    assert.equal(JSON.stringify(s), before, 'stato invariato');
  });
}
