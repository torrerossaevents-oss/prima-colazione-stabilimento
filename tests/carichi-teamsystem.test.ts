/**
 * Carichi 2/9 · flusso TeamSystem (decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a teamsystem…
 * l'amministratore fa come revisore e la manda. da li si scarica il magazzino e segna la partenza»): ts.send, ts.issue,
 * ts.cancel, doppioni senza leggere l'archivio. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, orderTsSig, todayRome, validateState, type Action, type State } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, emitted, issue, lastOrder, newOrder, order, prepare, rejects, send, TODAY } from './helpers/carichi-prova.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

test('ts.send: serve il pronto; un documento per cliente, indirizzo e OdA; riferimento stabile', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const c = lastOrder(s);
  rejects(() => send(s, [a]), 'L’ordine di Market PROVA Bianchi non è pronto: prima «Conferma il carico».');
  s = prepare(s, a); s = prepare(s, b); s = prepare(s, c);
  rejects(() => send(s, [a, c]), 'Un documento è per un solo cliente, un solo indirizzo e un solo rif. ordine del cliente.');
  rejects(() => send(s, ['non-esiste']), 'Ordine non trovato.');
  rejects(() => act(s, { type: 'ts.send', groups: [] }), 'Passaggio a TeamSystem non valido.');
  rejects(() => act(s, { type: 'ts.send', groups: [{ orderIds: Array.from({ length: 21 }, (_, i) => `o${i}`), kind: 'DDT' }] }), 'Passaggio a TeamSystem non valido.');
  // Correzione giro 1 (simulazione lunga, riga 63): oltre 50 documenti il messaggio dice il limite.
  rejects(() => act(s, { type: 'ts.send', groups: Array.from({ length: 51 }, (_, i) => ({ orderIds: [`o${i}`], kind: 'DDT' as const })) }), 'Al massimo 50 documenti per volta nel file per TeamSystem: togli la spunta da una parte delle bozze e passa il resto con un secondo file.');
  rejects(() => act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'BOLLA' as 'DDT' }] }), 'Tipo di documento: DDT oppure fattura accompagnatoria.');
  s = send(s, [b, a]);
  const ref = order(s, a).ts!.ref;
  assert.equal(ref, `PC ${a.slice(0, 8).toUpperCase()}-1+1`, 'riferimento dal primo ordine nato, con gli altri contati');
  assert.equal(order(s, b).ts!.ref, ref);
  assert.deepEqual(order(s, a).ts!.orders, [b]); assert.deepEqual(order(s, b).ts!.orders, [a]);
  assert.equal(order(s, a).ts!.sig, orderTsSig(order(s, a)));
  assert.equal(s.audit.at(-1)!.detail, `Passato a TeamSystem: DDT per Market PROVA Bianchi (ordini ${a.slice(0, 8).toUpperCase()}, ${b.slice(0, 8).toUpperCase()}), rif. ${ref} · file per TeamSystem.`);
  // Indirizzo diverso: documento diverso.
  s = newOrder(s, '8101', [['261205', 5]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const d = lastOrder(s); s = prepare(s, d);
  rejects(() => send(s, [a, d]), 'Un documento è per un solo cliente, un solo indirizzo e un solo rif. ordine del cliente.');
  // OdA diverso: documento diverso.
  s = newOrder(s, '8101', [['261205', 5]], { customerRef: { number: '4500000999' } }); const e = lastOrder(s); s = prepare(s, e);
  rejects(() => send(s, [a, e]), 'Un documento è per un solo cliente, un solo indirizzo e un solo rif. ordine del cliente.');
  check(s);
});

test('ts.send: un nuovo passaggio prima dell’emissione aggiorna sentAt e impronta; dopo l’emissione è rifiutato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a); s = send(s, [a]);
  const first = order(s, a).ts!;
  const later = '2026-12-11T10:30:00.000Z';
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'DDT' }], manual: true }, later);
  assert.equal(order(s, a).ts!.ref, first.ref, 'stesso riferimento');
  assert.equal(order(s, a).ts!.sentAt, later);
  assert.match(s.audit.at(-1)!.detail, / · copiato a mano\.$/);
  s = issue(s, a, '128', TODAY, later);
  rejects(() => send(s, [a]), 'Per l’ordine di Market PROVA Bianchi il DDT 128 del 11/12/2026 è già emesso: per rifarlo usa prima «Annulla il passaggio».');
  check(s);
});

test('ts.issue: per riferimento e per ordini; «0128» = «128»; date fuori misura rifiutate', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b); s = send(s, [a]);
  const ref = order(s, a).ts!.ref;
  const number = 'Numero del documento: scrivi il numero di TeamSystem, per esempio 128 oppure 128/A.';
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: '', date: TODAY }], source: 'mano' }), number);
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: '0128', date: addDays(TODAY, 1) }], source: 'mano' }), 'La data del documento non può essere dopo oggi.');
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: '0128', date: addDays(TODAY, -32) }], source: 'mano' }), 'La data del documento è di più di 31 giorni fa: controlla la data su TeamSystem.');
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref: 'PC 00000000-1', number: '1', date: TODAY }], source: 'mano' }), 'Riferimento PC 00000000-1 non trovato: forse l’ordine è già partito o annullato.');
  rejects(() => act(s, { type: 'ts.issue', entries: [], source: 'mano' }), 'Documenti emessi non validi.');
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: '1', date: TODAY }], source: 'fax' as 'mano' }), 'Documenti emessi non validi.');
  s = act(s, { type: 'ts.issue', entries: [{ ref, number: '0128', date: TODAY }], source: 'xml' });
  assert.equal(order(s, a).ts!.number, '128', '«0128» = «128»');
  assert.equal(order(s, a).ts!.source, 'xml');
  // F6: senza pedane confermate (niente mezzo) il numero si registra e lo scarico no; il dettaglio lo dice.
  assert.equal(s.audit.at(-1)!.detail, `Documento emesso in TeamSystem: DDT 128 del 11/12/2026 per Market PROVA Bianchi (ordini ${a.slice(0, 8).toUpperCase()}) · dal file di TeamSystem. Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo.`);
  assert.deepEqual(s.docIndex, { 'D|2026': ['128'] });
  // Per ordini, senza passaggio: il passaggio si crea adesso, senza sentAt.
  s = act(s, { type: 'ts.issue', entries: [{ orderIds: [b], kind: 'FA', number: '45', date: addDays(TODAY, -31) }], source: 'mano' });
  assert.equal(order(s, b).ts!.kind, 'FA'); assert.equal(order(s, b).ts!.sentAt, undefined); assert.equal(order(s, b).ts!.number, '45');
  assert.match(s.audit.at(-1)!.detail, /^Documento emesso in TeamSystem: Fattura accompagnatoria 45 del 10\/11\/2026 per Bar PROVA Rossi .* · scritto a mano\. Scarico non fatto per Bar PROVA Rossi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  check(s);
});

test('ts.issue: doppioni su altri clienti, nel file e solo nell’indice (ordine archiviato)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 5]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const c = lastOrder(s);
  s = emitted(s, [a], '128');
  s = prepare(s, b); s = send(s, [b]); s = prepare(s, c); s = send(s, [c]);
  const short = a.slice(0, 8).toUpperCase();
  rejects(() => issue(s, b, '128'), `Il DDT 128 del 2026 è già registrato: Market PROVA Bianchi, ordine ${short}, 11/12/2026. Controlla il numero su TeamSystem.`);
  rejects(() => issue(s, b, '128', '2026-12-01'), /^Il DDT 128 del 2026 è già registrato: Market PROVA Bianchi/, );
  // Serie diversa: la fattura accompagnatoria 128 non è un doppione del DDT 128.
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, b).ts!.ref, kind: 'FA', number: '128', date: TODAY }], source: 'mano' });
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref: order(s, c).ts!.ref, kind: 'FA', number: '128', date: TODAY }], source: 'mano' }),
    `La fattura accompagnatoria 128 del 2026 è già registrata: Bar PROVA Rossi, ordine ${b.slice(0, 8).toUpperCase()}, 11/12/2026. Controlla il numero su TeamSystem.`);
  // Due voci dello stesso file con lo stesso numero.
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref: order(s, c).ts!.ref, number: '200', date: TODAY }, { ref: order(s, b).ts!.ref, kind: 'DDT', number: '0200', date: TODAY }], source: 'xml' }), 'Il file ha due documenti con il DDT 200 del 2026.');
  // Il primo ordine parte e va in archivio: resta solo l'indice dei numeri.
  s = dispatch(s, a);
  const archived: State = { ...s, orders: s.orders.filter(o => o.id !== a) };
  validateState(archived);
  rejects(() => issue(archived, c, '128'), 'Il DDT 128 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.');
  rejects(() => issue(archived, c, '128', '2026-11-20'), 'Il DDT 128 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.');
  check(s);
});

test('ts.issue: stesso numero sullo stesso riferimento = conferma con l’impronta nuova; numero diverso = sostituisce', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  const sig = order(s, a).ts!.sig;
  // Il pronto cambia dopo l'emissione: l'impronta non torna più.
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Manca un cartone (prova)' });
  assert.match(s.audit.at(-1)!.detail, / Il DDT 128 del 11\/12\/2026 resta emesso in TeamSystem: se la merce non parte, annullalo lì\.$/);
  assert.equal(order(s, a).ts!.number, '128', 'order.ts resta');
  assert.match(s.tsFixes!.at(-1)!.text, /^Pronto annullato dopo l’emissione: il DDT 128 del 11\/12\/2026 è in TeamSystem per merce non partita\./);
  assert.equal(s.tsFixes!.at(-1)!.orderId, a);
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: s.lots.find(l => l.code === '261204')!.id, quantity: 20 }, { lotId: s.lots.find(l => l.code === '261206')!.id, quantity: 8, reason: 'mancano' }] });
  assert.match(s.audit.at(-1)!.detail, / Il pronto è cambiato dopo il passaggio a TeamSystem: l’amministrazione deve rifare o confermare il documento\.$/);
  assert.notEqual(orderTsSig(order(s, a)), sig);
  s = issue(s, a, '128');
  assert.equal(order(s, a).ts!.sig, orderTsSig(order(s, a)), 'impronta aggiornata');
  assert.match(s.audit.at(-1)!.detail, / · scritto a mano · confermato dopo la correzione\. Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  assert.deepEqual(s.docIndex!['D|2026'], ['128']);
  s = issue(s, a, '131');
  assert.equal(order(s, a).ts!.number, '131');
  assert.match(s.audit.at(-1)!.detail, / · sostituisce DDT 128 del 11\/12\/2026, che resta fra i numeri usati\. Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  assert.deepEqual(s.docIndex!['D|2026'], ['128', '131'], 'senza la casella «il numero di prima non è di questo ordine» il 128 resta fra i numeri usati');
  // Il 128 resta usato: su un altro ordine è un doppione (collaudo finale, 14/12). Il caso «scritto sbagliato» che torna
  // libero è in tests/ts-numero-sostituito.test.ts.
  s = newOrder(s, '8101', [['261204', 2]]); const b = lastOrder(s);
  // Revisione del reparto (S1): il 128 sostituito senza casella dice dove era, sempre rifiutato senza la conferma.
  rejects(() => emitted(s, [b], '128'), /^Il DDT 128 del 2026 è fra i numeri già usati: era di Market PROVA Bianchi \(ordine [0-9A-F]{8}\), sostituito /);
  check(s);
});

test('ts.cancel: prima dell’emissione libero; dopo l’emissione con il motivo; tutti gli ordini dello stesso riferimento', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  rejects(() => act(s, { type: 'ts.cancel', orderIds: [a] }), 'L’ordine di Market PROVA Bianchi non è passato a TeamSystem.');
  rejects(() => act(s, { type: 'ts.cancel', orderIds: ['non-esiste'] }), 'Ordine non trovato.');
  s = prepare(s, a); s = prepare(s, b); s = send(s, [a, b]);
  const ref = order(s, a).ts!.ref;
  s = act(s, { type: 'ts.cancel', orderIds: [a] });
  assert.equal(order(s, a).ts, undefined); assert.equal(order(s, b).ts, undefined, 'tutto il documento');
  assert.equal(s.audit.at(-1)!.detail, `Passaggio a TeamSystem annullato per Market PROVA Bianchi (rif. ${ref}).`);
  s = send(s, [a, b]); s = issue(s, a, '128');
  rejects(() => act(s, { type: 'ts.cancel', orderIds: [b] }), /^Motivo/);
  s = act(s, { type: 'ts.cancel', orderIds: [b], reason: 'Cliente ha cambiato le quantità (prova)' });
  assert.equal(s.audit.at(-1)!.detail, `Passaggio a TeamSystem annullato per Market PROVA Bianchi (rif. ${ref}). Il DDT 128 del 11/12/2026 resta in TeamSystem: annullalo lì. Motivo: Cliente ha cambiato le quantità (prova).`);
  assert.equal(order(s, a).ts, undefined);
  check(s);
});

test('ts.cancel dopo l’emissione: lo stesso numero si può registrare di nuovo sullo stesso ordine', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = emitted(s, [a], '130'); s = emitted(s, [b], '131');
  assert.deepEqual(s.docIndex, { 'D|2026': ['130', '131'] });
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato per sbaglio (prova)' });
  assert.deepEqual(s.docIndex, { 'D|2026': ['131'] }, 'il numero annullato esce dall’indice, gli altri restano');
  s = send(s, [a]); s = issue(s, a, '130');
  assert.equal(order(s, a).ts!.number, '130');
  assert.deepEqual(s.docIndex, { 'D|2026': ['131', '130'] });
  // Un numero ancora usato da un altro ordine caldo resta un doppione.
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Di nuovo (prova)' });
  s = send(s, [a]);
  rejects(() => issue(s, a, '131'), /^Il DDT 131 del 2026 è già registrato: Bar PROVA Rossi, ordine /);
  check(s);
});

test('order.cancel e order.swapLot con il documento emesso: frasi per l’amministrazione', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  // Pronto «vecchio», senza la conferma del carico (F4b, caso 5): solo lì si registra ancora il lotto preso diverso.
  delete order(s, a).prepared!.confirm;
  const swapped = act(s, { type: 'order.swapLot', orderId: a, fromLotId: s.lots.find(l => l.code === '261204')!.id, toLotId: s.lots.find(l => l.code === '261205')!.id, quantity: 5, reason: 'Preso dalla pila davanti (prova)' });
  assert.match(swapped.audit.at(-1)!.detail, / Il documento in TeamSystem va corretto: avvisa l’amministrazione\.$/);
  s = act(s, { type: 'order.cancel', orderId: a });
  assert.match(s.audit.at(-1)!.detail, / Annulla il DDT 128 del 11\/12\/2026 anche in TeamSystem\.$/);
  assert.equal(order(s, a).ts, undefined);
  check(s);
});

test('ts.issue via API: doppione con il primo ordine in archivio rifiutato senza nessuna lettura dell’archivio', async () => {
  const t = await sqliteDb();
  let reads = 0;
  const counted = { prepare: (q: string) => { if (/FROM workspace_archive WHERE workspace_id = \? AND kind = \?/.test(q)) reads++; return t.db.prepare(q); }, batch: (list: D1PreparedStatement[]) => t.db.batch(list) } as unknown as D1Database;
  setEnv(counted);
  const workspace = await loadRoute<{ POST: (r: Request) => Promise<Response> }>('app/api/workspace/route.ts');
  const origin = 'https://stabilimento.example';
  const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  let version = 1;
  const post = async (action: Action) => {
    const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
    const body = await res.json() as { version?: number; error?: string; state?: State };
    if (res.ok && body.version !== undefined) version = body.version;
    return { status: res.status, error: body.error, state: body.state };
  };
  try {
    // Il primo ordine (Bar PROVA Rossi) è partito 10 giorni fa con il DDT 77; ordini caldi per 7 giorni.
    const old = addDays(todayRome(), -10); const oldNow = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const go = (s: State, a: Action, now = oldNow) => applyAction(s, a, { now, id: () => 'prova-' + crypto.randomUUID().slice(0, 12), legacyDispatch: true });
    let s = go(initialState(), { type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = go(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 100 } });
    s = go(s, { type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
    s = go(s, { type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
    s = go(s, { type: 'carichi.update', settings: { hotOrderDays: 7 } });
    const [bar, market] = s.customers!;
    s = go(s, { type: 'order.create', order: { customerId: bar.id, delivery: 'noi', deliveryAddressId: bar.addresses[0].id, lines: [{ lotId: s.lots[0].id, quantity: 10 }] } });
    const first = s.orders[0].id;
    s = go(s, { type: 'order.prepare', orderId: first });
    s = go(s, { type: 'ts.send', groups: [{ orderIds: [first], kind: 'DDT' }] });
    s = go(s, { type: 'ts.issue', entries: [{ ref: s.orders[0].ts!.ref, number: '77', date: old }], source: 'mano' });
    s = go(s, { type: 'order.dispatch', orderId: first });
    const recent = new Date(Date.now() - 60_000).toISOString();
    s = go(s, { type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: s.lots[0].id, quantity: 5 }] } }, recent);
    const second = s.orders[1].id;
    s = go(s, { type: 'order.prepare', orderId: second }, recent);
    s = go(s, { type: 'ts.send', groups: [{ orderIds: [second], kind: 'DDT' }] }, recent);
    validateState(s);
    await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify({ ...s, audit: [] }), 1, '[]', '2026-01-01T00:00:00.000Z').run();
    // Un salvataggio qualsiasi porta il primo ordine in archivio.
    assert.equal((await post({ type: 'epal.return', customerId: market.id, quantity: 1 })).status, 200);
    assert.equal((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n, 1, 'il primo ordine è in archivio');
    const ref = s.orders[1].ts!.ref;
    reads = 0;
    const res = await post({ type: 'ts.issue', entries: [{ ref, number: '077', date: old }], source: 'xml' });
    assert.equal(res.status, 422);
    assert.equal(res.error, 'Il DDT 77 del ' + old.slice(0, 4) + ' è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.');
    assert.equal(reads, 0, 'nessuna lettura dell’archivio');
    const ok = await post({ type: 'ts.issue', entries: [{ ref, number: '78', date: todayRome() }], source: 'xml' });
    assert.equal(ok.status, 200, ok.error);
    assert.equal(reads, 0, 'nessuna lettura dell’archivio neanche quando va bene');
    // Il contatore funziona: una correzione dell'ordine archiviato lo legge per id.
    const fix = await post({ type: 'order.docFix', orderId: first, n: 1, doc: { kind: 'DDT', number: '76', date: old }, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA' });
    assert.equal(fix.status, 200, fix.error);
    assert.ok(reads > 0, 'docFix legge l’archivio per id');
  } finally { await t.close(); }
});

test('ts.send: ordini con le stesse prime 8 lettere dell’id hanno riferimenti diversi (prova con id «prova-…»)', () => {
  let s = base(); let n = 0;
  const same = (st: State, a: Action) => applyAction(st, a, { now: '2026-12-11T09:00:00.000Z', id: () => `prova-ab12cd-${String(++n).padStart(5, '0')}` });
  const c = customer(s, '8101'); const d = customer(s, '8102');
  s = same(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: s.lots[0].id, quantity: 5 }] } });
  s = same(s, { type: 'order.create', order: { customerId: d.id, delivery: 'noi', deliveryAddressId: d.addresses[0].id, lines: [{ lotId: s.lots[0].id, quantity: 5 }] } });
  const [a, b] = s.orders.map(o => o.id);
  s = prepare(s, a); s = prepare(s, b); s = send(s, [a]); s = send(s, [b]);
  assert.equal(order(s, a).ts!.ref, 'PC PROVA-AB-1'); assert.equal(order(s, b).ts!.ref, 'PC PROVA-AB-1 (2)');
  s = issue(s, b, '5');
  assert.equal(order(s, a).ts!.number, undefined, 'il numero va solo al suo documento');
  check(s);
});

test('ts.issue per riferimento: tutti gli ordini del documento devono essere ancora pronti (revisione di regole-carichi)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b); s = send(s, [a, b]);
  const ref = order(s, a).ts!.ref;
  // Il laboratorio annulla il pronto di uno dei due ordini dopo il passaggio: il documento non si registra.
  s = act(s, { type: 'order.unprepare', orderId: b, reason: 'Pedana da rifare (prova)' });
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: '128', date: TODAY }], source: 'mano' }), 'L’ordine di Market PROVA Bianchi non è pronto: prima «Conferma il carico».');
  // Di nuovo pronto: si registra.
  s = prepare(s, b);
  s = act(s, { type: 'ts.issue', entries: [{ ref, number: '128', date: TODAY }], source: 'mano' });
  assert.equal(order(s, a).ts!.number, '128'); assert.equal(order(s, b).ts!.number, '128');
  check(s);
});
