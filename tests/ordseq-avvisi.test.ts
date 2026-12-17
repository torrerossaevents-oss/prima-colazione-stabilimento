/**
 * Avvisi del file ORDSEQ a video (revisione del reparto, 17/12/2026, PR #85). Solo dati PROVA.
 * Difetto: gli avvisi di ordseqDocumenti (prezzi a 0, testi tagliati, codice fiscale lasciato vuoto…) non li mostrava
 * nessuno, e una riga confermata con il lotto o l'articolo che non c'è più spariva dal file senza avviso.
 * Ogni tabella ha i casi che cambiano e quelli che NON devono cambiare.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORDSEQ_FORMATO, ordseqAvvisiScheda, ordseqBozze, ordseqDocumenti, ordseqFile, ordseqSegnaposto, type OrdseqDocumenti } from '../lib/teamsystem-ordseq.ts';
import { bollaDrafts } from '../lib/bolla.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, lastOrder, newOrder, prepare, TODAY } from './helpers/carichi-prova.ts';
import type { State } from '../lib/domain.ts';

const VAT = trialVat('9000000077');
/** Numero breve dell'ordine come nella scheda del documento («Ordine …»). */
const breve = (id: string) => id.slice(0, 8).toUpperCase();
function pronto(): { s: State; id: string } {
  let s = base();
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'ritira', vatNumber: VAT, addresses: [] } });
  s = act(s, { type: 'carichi.update', settings: { tsCustomerCode: true, ordseqEnabled: true } });
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]], { delivery: 'ritira' }); const id = lastOrder(s);
  s = prepare(s, id, 2);
  const next = structuredClone(s); const o = next.orders.find(x => x.id === id)!;
  (o.prepared as unknown as { confirm: { at: string } }).confirm = { at: '2026-12-11T09:30:00.000Z' };
  // Codice fiscale non valido salvato prima dei controlli di oggi (il server non lo accetta più): solo nello stato.
  next.customers!.find(x => x.code === '8101')!.taxCode = 'cf-non-valido';
  return { s: next, id };
}

test('tabella entrata → uscita: quali avvisi ORDSEQ vanno nella scheda del documento', () => {
  const ordseq: Pick<OrdseqDocumenti, 'inclusi' | 'avvisi' | 'rifiuti'> = {
    inclusi: ['A', 'B'],
    avvisi: { A: ['Descrizione tagliata a 32 caratteri nella riga 1: «X».', 'Nota tagliata.', 'Nota tagliata.'], C: ['Nota tagliata.'] },
    rifiuti: { C: ['Manca il codice TeamSystem di Bar PROVA.'] },
  };
  const casi: { entrata: [typeof ordseq | null, string, string[]]; uscita: string[]; perche: string }[] = [
    { entrata: [ordseq, 'A', []], uscita: ['Descrizione tagliata a 32 caratteri nella riga 1: «X».', 'Nota tagliata.'], perche: 'nel file con avvisi: si vedono, una volta sola' },
    { entrata: [ordseq, 'A', ['Nota tagliata.']], uscita: ['Descrizione tagliata a 32 caratteri nella riga 1: «X».'], perche: 'già detto dal BOLSEQ nella stessa scheda: non si ripete' },
    // Casi che NON cambiano rispetto a prima (nessun avviso a video):
    { entrata: [ordseq, 'B', []], uscita: [], perche: 'nel file senza avvisi' },
    { entrata: [ordseq, 'C', []], uscita: [], perche: 'fuori dal file: il motivo è già in «Fuori dal file degli ordini»' },
    { entrata: [ordseq, 'Z', []], uscita: [], perche: 'documento non scelto' },
    { entrata: [null, 'A', []], uscita: [], perche: 'interruttore spento o non amministrazione: niente, come main' },
  ];
  for (const c of casi) assert.deepEqual(ordseqAvvisiScheda(...c.entrata), c.uscita, c.perche);
});

test('ordseqDocumenti acceso: il codice fiscale non valido diventa un avviso del documento nel file (si vede nella scheda)', () => {
  const { s, id } = pronto();
  const drafts = bollaDrafts(s, [id], TODAY);
  const out = ordseqDocumenti(s, drafts, TODAY, { trial: false });
  assert.deepEqual(out.inclusi, [drafts[0].id], JSON.stringify(out.rifiuti));
  const scheda = ordseqAvvisiScheda(out, drafts[0].id);
  assert.ok(scheda.some(a => /Codice fiscale «cf-non-valido».*lasciato vuoto/.test(a)), scheda.join(' | '));
  // Spento: nessun avviso, nessun file (come main).
  const spento = structuredClone(s); delete spento.carichi!.ordseqEnabled;
  const off = ordseqDocumenti(spento, drafts, TODAY, { trial: false });
  assert.equal(off.testo, ''); assert.deepEqual(ordseqAvvisiScheda(off, drafts[0].id), []);
});

test('riga confermata con il lotto o l’articolo che non c’è più: fuori dal file CON l’avviso; righe normali invariate', () => {
  const { s, id } = pronto();
  const prima = ordseqBozze(s, [id], TODAY);
  // Caso che NON cambia: con tutti i lotti la bozza non ha il campo «saltate» (stesso oggetto di prima).
  assert.equal('saltate' in prima[0], false);
  assert.equal(prima[0].rows.length, 2);
  const tabella: { entrata: (x: State) => State; uscita: RegExp; perche: string }[] = [
    { entrata: x => ({ ...x, lots: x.lots.filter(l => l.code !== '261206') }), uscita: new RegExp(`^Ordine ${breve(id)}: una riga confermata \\(quantità 10\\) ha un lotto che non c’è più nel magazzino: non va nel file\\. Aggiungila a mano nell’ordine in TeamSystem\\.$`), perche: 'lotto sparito' },
    { entrata: x => { const lot = x.lots.find(l => l.code === '261206')!; return { ...x, products: x.products.filter(p => p.id !== lot.productId) }; }, uscita: new RegExp(`^Ordine ${breve(id)}, lotto 261206: l’articolo non c’è più nell’anagrafica, la riga \\(10\\) non va nel file\\. Aggiungila a mano nell’ordine in TeamSystem\\.$`), perche: 'articolo sparito' },
  ];
  for (const c of tabella) {
    const x = c.entrata(s);
    const bozze = ordseqBozze(x, [id], TODAY);
    assert.equal(bozze[0].rows.length, 1, c.perche);
    assert.equal(bozze[0].saltate?.length, 1, c.perche);
    assert.match(bozze[0].saltate![0], c.uscita, c.perche);
    const file = ordseqFile(bozze, { oggi: TODAY });
    assert.ok((file.avvisi[bozze[0].id] ?? []).includes(bozze[0].saltate![0]), `${c.perche}: l’avviso arriva fra gli avvisi del file`);
  }
});

test('segnaposto ditta e serie a 0: avviso chiaro finché il Test non li conferma; valori veri = nessun avviso', () => {
  const casi: { entrata: Partial<typeof ORDSEQ_FORMATO>; uscita: boolean }[] = [
    { entrata: {}, uscita: true },
    { entrata: { ditta: 1 }, uscita: true },
    { entrata: { ditta: 1, serieDdt: 2 }, uscita: true },
    { entrata: { ditta: 1, serieDdt: 2, serieFa: 3 }, uscita: false },
  ];
  for (const c of casi) {
    const testo = ordseqSegnaposto({ ...ORDSEQ_FORMATO, ...c.entrata });
    assert.equal(Boolean(testo), c.uscita, JSON.stringify(c.entrata));
    if (c.uscita) assert.match(testo, /ancora a 0.*«Test» = Sì/);
  }
});

/**
 * Collaudo del reparto (17/12, prova B2): una bozza con due ordini, a ciascuno manca una riga dello stesso lotto da 10.
 * Prima: due avvisi uguali, la scheda (Set) ne mostrava uno e il testo non diceva l'ordine. Adesso: un avviso per riga,
 * ciascuno con il suo ordine; due righe sparite nello stesso ordine e con la stessa quantità restano due («1 di 2», «2 di 2»).
 */
test('B2: righe sparite in due ordini dello stesso documento: un avviso per riga, con l’ordine', () => {
  let s = base();
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'ritira', vatNumber: VAT, addresses: [] } });
  s = act(s, { type: 'carichi.update', settings: { tsCustomerCode: true, ordseqEnabled: true } });
  const ids: string[] = [];
  for (const righe of [[['261204', 54], ['261206', 10]], [['261204', 54], ['261206', 10]], [['261204', 10], ['261206', 10], ['261207', 5]]] as [string, number][][]) {
    s = newOrder(s, '8101', righe, { delivery: 'ritira' }); const id = lastOrder(s); ids.push(id); s = prepare(s, id, 1);
  }
  const n = structuredClone(s);
  for (const id of ids) (n.orders.find(x => x.id === id)!.prepared as unknown as { confirm: { at: string } }).confirm = { at: '2026-12-11T09:30:00.000Z' };
  const tabella: { entrata: { ordini: string[]; via: string[] }; uscita: RegExp[]; perche: string }[] = [
    { entrata: { ordini: [ids[0], ids[1]], via: ['261206'] }, uscita: [new RegExp(`^Ordine ${breve(ids[0])}: una riga confermata \\(quantità 10\\) ha un lotto`), new RegExp(`^Ordine ${breve(ids[1])}: una riga confermata \\(quantità 10\\) ha un lotto`)], perche: 'due ordini, stessa riga sparita: due avvisi, ognuno con il suo ordine' },
    { entrata: { ordini: [ids[2]], via: ['261204', '261206'] }, uscita: [new RegExp(`^Ordine ${breve(ids[2])}: riga confermata 1 di 2 \\(quantità 10\\) con un lotto che non c’è più nel magazzino: non va nel file\\.`), new RegExp(`^Ordine ${breve(ids[2])}: riga confermata 2 di 2 \\(quantità 10\\) con un lotto`)], perche: 'stesso ordine, due righe sparite da 10: due avvisi distinti' },
    // Casi che NON cambiano: nessuna riga sparita = nessun avviso di righe saltate.
    { entrata: { ordini: [ids[0], ids[1]], via: [] }, uscita: [], perche: 'tutti i lotti ci sono' },
  ];
  for (const t of tabella) {
    const drafts = bollaDrafts(n, t.entrata.ordini, TODAY);
    assert.equal(drafts.length, 1, `${t.perche}: un documento solo`);
    const x = { ...n, lots: n.lots.filter(l => !t.entrata.via.includes(l.code)) };
    const out = ordseqDocumenti(x, drafts, TODAY, { trial: false });
    const scheda = ordseqAvvisiScheda(out, drafts[0].id).filter(a => /non c’è più/.test(a));
    assert.equal(scheda.length, t.uscita.length, `${t.perche}: ${scheda.join(' | ')}`);
    t.uscita.forEach((r, i) => assert.match(scheda[i], r, t.perche));
  }
});
