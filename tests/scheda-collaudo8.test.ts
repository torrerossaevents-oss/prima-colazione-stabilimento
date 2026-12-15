/**
 * Collaudo 8 sulla PR #69 (14/12/2026, testa 917b480). Ogni prova è stata prima rossa su 917b480.
 * - Documento unico di due ordini (A+B): il numero della seconda uscita di B non passa su A (doppione vero); le uscite già
 *   partite con il documento valgono solo per il numero che il documento ha adesso.
 * - «Correggi documento» su un documento unico corregge tutte le uscite e gli ordini che lo usano.
 * - Numeri scambiati fra due uscite partite: il rifiuto dice come fare (numero di appoggio con la casella), e la strada
 *   scritta nella guida funziona.
 * - Una voce «annullato» per documento anche fra «Annulla pronto», «Annulla il passaggio» e «Annulla tutto»; alla partenza
 *   con lo stesso documento la voce non dice più di annullarlo.
 * - Testi veri per il numero di prima ancora usato da un'altra uscita e per il numero di un ordine annullato.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, prepare, rejects, TODAY } from './helpers/carichi-prova.ts';

/**
 * Unione del flusso: con lo scarico automatico (F6) il numero salvato con il carico confermato fa partire subito l'ordine.
 * Le prove che annullano dopo l'emissione o registrano la partenza a mano partono con lo scarico a mano, come in scheda-collaudo7.
 */
const manualBase = () => act(base(), { type: 'carichi.update', settings: { manualUnload: true } });

const docFix = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA', ...extra });
const issueRef = (s: State, ref: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ ref, number, date: TODAY, ...extra }], source: 'mano' });
const issueIds = (s: State, ids: string[], number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ orderIds: ids, number, date: TODAY, ...extra }], source: 'mano' });
const exits = (s: State, id: string) => order(s, id).documents.map(d => `${d.n}:${d.doc?.number}`).join(' ');
const annulled = (s: State) => (s.tsFixes ?? []).filter(f => f.kind === 'annullato');
/** Ordine nei testi: le prime 8 lettere, maiuscole. */
const S = (id: string) => id.slice(0, 8).toUpperCase();

/** A e B (stesso cliente) con il documento unico DDT 10; B parte prima con una parte, A resta pronto. */
function sharedPartial(start: () => State = base): { s: State; a: string; b: string; ref: string } {
  let s = start();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a });
  s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(s, '261205'), quantity: 1, reason: 'dopo' }], confirmPartial: true });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  const ref = order(s, a).ts!.ref;
  s = issueRef(s, ref, '10');
  s = dispatch(s, b);
  return { s, a, b, ref };
}

test('documento unico: A non prende il DDT 11 della seconda uscita di B (doppione vero)', () => {
  let { s, a, b, ref } = sharedPartial(manualBase);
  s = act(s, { type: 'order.prepare', orderId: b });
  s = issueIds(s, [b], '11');
  s = dispatch(s, b);
  assert.equal(exits(s, b), '1:10 2:11');
  rejects(() => issueRef(s, ref, '11', { wrongPrevious: true }), /^Il DDT 11 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  rejects(() => issueRef(s, ref, '11'), /^Il DDT 11 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  // Il suo numero si conferma ancora (l'uscita di B con il DDT 10 è lo stesso documento).
  s = issueRef(s, ref, '10');
  s = dispatch(s, a);
  assert.equal(exits(s, a), '1:10');
  check(s);
});

test('documento unico: A corretto dopo la partenza di B e poi riportato al suo numero passa come prima', () => {
  let { s, ref } = sharedPartial();
  s = issueRef(s, ref, '12');
  s = issueRef(s, ref, '10');
  assert.match(s.audit.at(-1)!.detail, /DDT 10 del 11\/12\/2026 per Market PROVA Bianchi/);
  check(s);
});

/** A e B partiti con il documento unico DDT 128. */
function sharedDeparted(): { s: State; a: string; b: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 3]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  s = issueRef(s, order(s, a).ts!.ref, '128');
  s = dispatch(s, a); s = dispatch(s, b);
  return { s, a, b };
}

test('Correggi documento su un documento unico: si corregge su tutti e due gli ordini', () => {
  let { s, a, b } = sharedDeparted();
  s = docFix(s, a, '127', { wrongPrevious: true });
  assert.equal(exits(s, a), '1:127');
  assert.equal(exits(s, b), '1:127');
  assert.equal(order(s, b).documents[0].reference, 'DDT 127 del 11/12/2026');
  assert.equal(order(s, b).documents[0].doc!.shared, true, 'B resta registrato come documento condiviso');
  assert.deepEqual(s.docIndex!['D|2026'], ['127']);
  assert.match(s.audit.at(-1)!.detail, /«DDT 128 del 11\/12\/2026» non è di questa uscita: torna libero; stesso documento corretto anche per Market PROVA Bianchi \(ordine [0-9A-F]{8}, uscita 1\)\./);
  rejects(() => docFix(s, b, '127'), 'Il documento è già questo: niente da correggere.');
  check(s);
});

test('Correggi documento su un documento unico senza casella: il numero di prima resta usato e sa dov’era', () => {
  let { s, a, b } = sharedDeparted();
  s = docFix(s, b, '127');
  assert.equal(exits(s, a), '1:127');
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['127', '128']);
  assert.match(s.docWhere?.['D|2026|128'] ?? '', /^era sull’uscita 1 di Market PROVA Bianchi/);
  check(s);
});

test('Correggi documento su un documento unico con un ordine ancora pronto: anche il suo numero cambia', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 3]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  s = issueRef(s, order(s, a).ts!.ref, '128');
  s = dispatch(s, a);
  s = docFix(s, a, '127', { wrongPrevious: true });
  assert.equal(order(s, b).ts!.number, '127');
  assert.match(s.audit.at(-1)!.detail, /stesso documento corretto anche per Market PROVA Bianchi \(ordine [0-9A-F]{8}, non ancora partito\)/);
  s = dispatch(s, b);
  assert.equal(exits(s, b), '1:127');
  assert.equal(order(s, b).documents[0].doc!.shared, true);
  assert.deepEqual(s.docIndex!['D|2026'], ['127']);
  check(s);
});

/** P partita con il DDT 160, Q con il DDT 161 (clienti diversi). */
function swapped(): { s: State; p: string; q: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const p = lastOrder(s); s = emitted(s, [p], '160'); s = dispatch(s, p);
  s = newOrder(s, '8102', [['261205', 5]]); const q = lastOrder(s); s = emitted(s, [q], '161'); s = dispatch(s, q);
  return { s, p, q };
}

test('numeri scambiati fra due uscite partite: il rifiuto dice come fare', () => {
  const { s, p } = swapped();
  const hint = /^Il DDT 161 del 2026 è già registrato: Bar PROVA Rossi, ordine [0-9A-F]{8}, 11\/12\/2026\. Controlla il numero su TeamSystem\. Se i numeri di due uscite sono scambiati, metti prima qui un numero di appoggio che in TeamSystem non c’è, spuntando «Il numero di prima non è di questa uscita»; poi correggi l’altra uscita e infine torna qui con il numero giusto, spuntando di nuovo la casella: così il numero di appoggio torna libero\.$/;
  rejects(() => docFix(s, p, '161'), hint);
  rejects(() => docFix(s, p, '161', { reuse: true }), hint);
  rejects(() => docFix(s, p, '161', { wrongPrevious: true }), hint);
});

test('numeri scambiati fra due uscite partite: la strada della guida funziona e non lascia numeri usati', () => {
  let { s, p, q } = swapped();
  s = docFix(s, p, '999160', { wrongPrevious: true });
  s = docFix(s, q, '160', { wrongPrevious: true });
  s = docFix(s, p, '161', { wrongPrevious: true });
  assert.equal(exits(s, p), '1:161');
  assert.equal(exits(s, q), '1:160');
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['160', '161']);
  assert.equal(s.docWhere, undefined);
  check(s);
});

test('ts.issue con la casella: se il numero di prima lo usa ancora un’uscita partita, lo storico non dice «torna libero»', () => {
  let { s, ref } = sharedPartial();
  s = issueRef(s, ref, '12', { wrongPrevious: true });
  assert.match(s.audit.at(-1)!.detail, /sostituisce DDT 10 del 11\/12\/2026, ancora su un’altra uscita già partita: resta fra i numeri usati\./);
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['10', '12']);
  check(s);
});

test('una voce «annullato» per documento: Annulla pronto e poi Annulla il passaggio', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261207', 2]]); const id = lastOrder(s);
  s = prepare(s, id); s = issueIds(s, [id], '5');
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto (prova)' });
  s = act(s, { type: 'ts.cancel', orderIds: [id], reason: 'Annullato (prova)' });
  // Collaudo 8, giro 3: il testo nomina cliente e ordine (annulledText).
  assert.deepEqual(annulled(s).map(f => f.text), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem la fattura accompagnatoria 5 del 11/12/2026 di Forno PROVA Verdi (ordine ${S(id)}).`]);
  check(s);
});

test('una voce «annullato» per documento: lo stesso numero annullato due volte', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261207', 2]]); const id = lastOrder(s);
  s = prepare(s, id);
  for (let k = 0; k < 2; k++) { s = issueIds(s, [id], '5'); s = act(s, { type: 'ts.cancel', orderIds: [id], reason: 'Annullato (prova)' }); }
  assert.equal(annulled(s).length, 1);
  // Un numero diverso ha la sua voce.
  s = issueIds(s, [id], '6'); s = act(s, { type: 'order.cancel', orderId: id, reason: 'Disdetto (prova)' });
  assert.deepEqual(annulled(s).map(f => f.text.match(/fattura accompagnatoria (\d+)/)![1]).sort(), ['5', '6']);
  check(s);
});

test('voce «annullato» del pronto: se la merce parte con lo stesso documento non dice più di annullarlo', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 5]]); const id = lastOrder(s);
  s = emitted(s, [id], '140');
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto (prova)' });
  s = prepare(s, id);
  s = dispatch(s, id);
  // Collaudo 8, giro 3: testo calcolato da annulledText (il documento vale ancora per l'ordine, già partito).
  assert.deepEqual(annulled(s).map(f => f.text), [`Pronto annullato dopo l’emissione: il DDT 140 del 11/12/2026 vale ancora per l’ordine ${S(id)} di Market PROVA Bianchi (già partito): non annullarlo in TeamSystem. Controlla che corrisponda alla merce partita, poi chiudi questa voce.`]);
  check(s);
});

test('Annulla il passaggio di un documento unico già partito con l’altro ordine: non dice di annullarlo', () => {
  let { s, a, b } = sharedPartial();
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Rifatto (prova)' });
  // Collaudo 8, giro 3: testo calcolato da annulledText; nomina l'ordine che resta sul documento e quello da togliere.
  const body = `il DDT 10 del 11/12/2026 vale ancora per l’ordine ${S(b)} di Market PROVA Bianchi (già partito): non annullarlo in TeamSystem. In TeamSystem togli da quel documento la merce dell’ordine ${S(a)} di Market PROVA Bianchi. Poi chiudi questa voce.`;
  assert.deepEqual(annulled(s).map(f => f.text), [`Passaggio a TeamSystem annullato dopo l’emissione: ${body}`]);
  assert.ok(s.audit.at(-1)!.detail.endsWith(`. Voce in «Da correggere in TeamSystem»: ${body} Motivo: Rifatto (prova).`));
  check(s);
});

test('numero di un ordine annullato dopo l’emissione: il rifiuto e il reso dicono il vero', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 2]]); const id = lastOrder(s);
  s = prepare(s, id); s = issueIds(s, [id], '7');
  s = act(s, { type: 'order.cancel', orderId: id, reason: 'Disdetto (prova)' });
  s = newOrder(s, '8102', [['261206', 2]]); const b = lastOrder(s); s = prepare(s, b);
  rejects(() => issueIds(s, [b], '7', { reuse: true }), 'Il DDT 7 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.');
  const productId = s.products.find(p => p.code === '00123')!.id;
  rejects(() => act(s, { type: 'lot.return', lot: { productId, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 1 }, reason: 'Reso (prova)', reference: 'DDT 7' } as never), 'Il DDT 7 è di un ordine archiviato che non si è potuto ricaricare, oppure di un ordine annullato (merce mai partita): controlla il numero e riprova; se si ripete avvisa chi segue il gestionale.');
});

/** Generatore con seme fisso (mulberry32), uno per sequenza: una differenza resta nella sua sequenza. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/**
 * 300 sequenze a caso (seme 20261218, 30 passi) sui numeri dei documenti, dalla prova a caso del collaudo 8: pronto anche
 * parziale, passaggio anche come documento unico di due ordini dello stesso cliente, ts.issue (casella e conferma a caso),
 * Annulla pronto, Annulla il passaggio, partenza, Correggi documento. Dopo ogni passo accettato:
 * - un numero mai su due documenti diversi (un documento = il riferimento con cui è partito o la sua correzione);
 * - un numero tenuto sta nell'indice; una traccia docWhere solo per un numero nell'indice e non tenuto;
 * - una voce «annullato» per ordine e documento;
 * - lo storico non dice «torna libero» per un numero che resta fra i numeri usati.
 */
test('300 sequenze a caso sui numeri dei documenti (seme 20261218): nessun doppione, indice e voci giusti', () => {
  const SEED = 20261218; const KEY = 'D|2026';
  let s0 = base(); const ids: string[] = []; const lot: Record<string, string> = {};
  for (const [c, l] of [['8101', '261204'], ['8101', '261205'], ['8102', '261206'], ['8103', '261207']] as const) {
    s0 = newOrder(s0, c, [[l, 6]]); const id = lastOrder(s0); ids.push(id); lot[id] = lotId(s0, l);
  }
  // Metà delle sequenze parte da un documento unico già emesso (DDT 1 per i due ordini dello stesso cliente, pronti con una parte).
  let s1 = s0;
  for (const id of ids.slice(0, 2)) s1 = act(s1, { type: 'order.prepare', orderId: id, lines: [{ lotId: lot[id], quantity: 2, reason: 'dopo' }], confirmPartial: true });
  s1 = act(s1, { type: 'ts.send', groups: [{ orderIds: ids.slice(0, 2), kind: 'DDT' }] });
  s1 = act(s1, { type: 'ts.issue', entries: [{ ref: order(s1, ids[0]).ts!.ref, number: '1', date: TODAY }], source: 'mano' });
  const problems: string[] = []; const kinds: Record<string, number> = {}; let accepted = 0; let fixes = 0; let sharedFixes = 0;
  for (let run = 0; run < 300; run++) {
    const r = rng(SEED + run); const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    let s = run % 2 ? s1 : s0; const ident = new Map<string, string>(); const history: string[] = [];
    const bad = (text: string) => { const kind = text.replace(/\d+/g, '#').slice(0, 40); kinds[kind] = (kinds[kind] ?? 0) + 1; if (problems.length < 5) problems.push(`sequenza ${run}: ${text}\n  ${history.slice(-8).join('\n  ')}`); };
    for (let step = 0; step < 30; step++) {
      const o = order(s, r() < 0.6 ? ids[Math.floor(r() * 2)] : pick(ids)); let num = String(1 + Math.floor(r() * 6));
      // Un terzo delle volte un numero già su un'uscita partita: cerca i doppioni fra uscite e documenti unici.
      const onExits = s.orders.flatMap(x => x.documents.map(d => d.doc?.number ?? '')).filter(Boolean);
      if (r() < 0.35 && onExits.length) num = pick(onExits);
      const wp = r() < 0.4 ? true : r() < 0.5 ? undefined : false; const reuse = r() < 0.5; const roll = r(); const extra = r(); const other = pick(ids);
      const flags = { ...(wp !== undefined ? { wrongPrevious: wp } : {}), ...(reuse ? { reuse: true } : {}) };
      const exitsOf = [...new Set(o.documents.map(d => d.n!))];
      let label = ''; let run1: () => State;
      if (roll < 0.16) { label = 'pronto'; run1 = () => act(s, extra < 0.5 ? { type: 'order.prepare', orderId: o.id } : { type: 'order.prepare', orderId: o.id, lines: [{ lotId: lot[o.id], quantity: 1, reason: 'dopo' }], confirmPartial: true }); }
      else if (roll < 0.28) { label = 'passaggio'; const pair = ids.slice(0, 2).includes(o.id) && extra < 0.85 && ids.slice(0, 2).every(id => order(s, id).status === 'prepared'); run1 = () => act(s, { type: 'ts.send', groups: [{ orderIds: pair ? ids.slice(0, 2) : [o.id], kind: 'DDT' }] }); }
      else if (roll < 0.48) {
        label = 'emesso';
        const one = (x: typeof o, n: string) => ({ ...(x.ts ? { ref: x.ts.ref } : { orderIds: [x.id] }), kind: 'DDT' as const, number: n, date: TODAY, ...flags });
        const entries = [one(o, num)]; const x = order(s, other);
        if (extra < 0.25 && x.id !== o.id && x.ts && x.ts.ref !== o.ts?.ref) entries.push(one(x, String(1 + Math.floor(extra * 24))));
        run1 = () => act(s, { type: 'ts.issue', entries, source: entries.length > 1 ? 'xml' : 'mano' });
      }
      else if (roll < 0.56) { label = 'annulla pronto'; run1 = () => act(s, { type: 'order.unprepare', orderId: o.id, reason: 'Rifatto (prova)' }); }
      else if (roll < 0.62) { label = 'annulla passaggio'; run1 = () => act(s, { type: 'ts.cancel', orderIds: [o.id], reason: 'Annullato (prova)' }); }
      else if (roll < 0.78) { label = 'partenza'; const ready = ids.filter(id => order(s, id).status === 'prepared' && order(s, id).ts?.number); const who = ready.length && extra < 0.8 ? ready[Math.floor(extra / 0.8 * ready.length)] : o.id; run1 = () => dispatch(s, who); }
      else { if (!exitsOf.length) continue; label = 'correggi'; const n = exitsOf[Math.floor(extra * exitsOf.length)]; run1 = () => act(s, { type: 'order.docFix', orderId: o.id, n, doc: { kind: 'DDT', number: num, date: TODAY }, reason: 'Correzione (prova)', responsible: 'Ufficio PROVA', ...flags }); }
      const before = s; let next: State | undefined; let err = '';
      try { next = run1(); } catch (e) { err = (e as Error).message; }
      history.push(`${label} ${o.id.slice(0, 8)} n.${num} ${JSON.stringify(flags)} → ${next ? 'ok' : err.slice(0, 120)}`);
      if (!next) continue;
      accepted++; s = next;
      // Identità dei documenti: uscita nuova = riferimento con cui parte; uscite cambiate da una correzione = una identità sola.
      const changed: string[] = [];
      for (const x of s.orders) for (const d of x.documents) {
        const k = `${x.id}|${d.n}`; const was = before.orders.find(y => y.id === x.id)?.documents.find(y => y.n === d.n);
        if (!was) ident.set(k, before.orders.find(y => y.id === x.id)?.ts?.ref ?? `libero:${k}`);
        else if (was.doc?.number !== d.doc?.number) changed.push(k);
      }
      if (label === 'correggi') {
        fixes++; if (changed.length > 1) sharedFixes++;
        // Un documento corretto cambia numero dappertutto: nessuna uscita e nessun passaggio dello stesso documento resta col numero di prima.
        const oldIdent = ident.get(changed[0]); const [cid, cn] = changed[0].split('|');
        const oldNumber = before.orders.find(y => y.id === cid)!.documents.find(d => String(d.n) === cn)!.doc?.number;
        const pending = s.orders.find(x => x.ts && before.orders.find(y => y.id === x.id)?.ts?.number !== x.ts?.number);
        for (const k of changed) ident.set(k, pending?.ts?.ref ?? `fix:${changed[0]}`);
        for (const x of s.orders) {
          for (const d of x.documents) if (oldNumber && d.doc?.number === oldNumber && ident.get(`${x.id}|${d.n}`) === oldIdent) bad(`documento corretto rimasto anche col DDT ${oldNumber} (${x.id.slice(0, 8)} uscita ${d.n})`);
          if (oldNumber && x.ts?.ref === oldIdent && x.ts?.number === oldNumber) bad(`documento corretto rimasto col DDT ${oldNumber} sul passaggio di ${x.id.slice(0, 8)}`);
        }
      }
      const held = new Map<string, Set<string>>();
      const hold = (n: string, who: string) => { if (!held.has(n)) held.set(n, new Set()); held.get(n)!.add(who); };
      for (const x of s.orders) {
        for (const d of x.documents) if (d.doc?.number) hold(d.doc.number, ident.get(`${x.id}|${d.n}`)!);
        if (x.ts?.number && x.ts.date) hold(x.ts.number, x.ts.ref);
      }
      const index = new Set(s.docIndex?.[KEY] ?? []); const where = s.docWhere ?? {};
      for (const [n, who] of held) {
        if (who.size > 1) bad(`DDT ${n} su due documenti diversi: ${[...who].join(' + ')}`);
        if (!index.has(n)) bad(`DDT ${n} tenuto ma fuori dall’indice`);
      }
      for (const k of Object.keys(where)) { const n = k.split('|')[2]; if (!index.has(n) || held.has(n)) bad(`traccia ${k} fuori posto`); }
      const voci = (s.tsFixes ?? []).filter(f => f.kind === 'annullato').map(f => `${f.orderId}|${f.text.match(/DDT \d+/)?.[0]}`);
      if (new Set(voci).size !== voci.length) bad(`due voci «annullato» per lo stesso documento: ${(s.tsFixes ?? []).filter(f => f.kind === 'annullato').map(f => `${f.orderId?.slice(0, 8)} ${f.text.slice(0, 90)}`).join(' / ')}`);
      for (const m of s.audit.at(-1)!.detail.matchAll(/DDT (\d+) del [0-9/]+»?,? non è di quest[oa] (?:ordine|uscita): torna libero/g)) if (index.has(m[1])) bad(`«torna libero» ma il DDT ${m[1]} resta fra i numeri usati`);
      if (step % 10 === 9) { try { check(s); } catch (e) { bad((e as Error).message); } }
    }
  }
  assert.deepEqual({ kinds, problems }, { kinds: {}, problems: [] });
  assert.ok(accepted > 2000 && fixes > 50 && sharedFixes > 5, `casi vari: ${accepted} passi accettati, ${fixes} correzioni, ${sharedFixes} su un documento unico`);
});
