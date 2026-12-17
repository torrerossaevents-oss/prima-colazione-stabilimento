/**
 * Cerca il lotto con le pedane (pezzo P8): casi 19, 20 e 32 di architetto.md v3.1, tabella entrata → uscita, interruttore
 * spento uguale a P0 e prova a caso con seme fisso 20261215 su 300 giri. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { recallLot, type RecallItem } from '../lib/lot-recall.ts';
import type { CellPallet } from '../lib/pallets.ts';
import { parolaVietata, PEDANE } from '../lib/pedane-parole.ts';
import { checkTitle, lotPallets, palletLotsWithoutCode, palletOutText, palletRowText, recallOrderIds, recallPalletData, TIMELINE_WORDS } from '../lib/lot-timeline.ts';

let seq = 0;
const act = (s: State, action: Action, at: string) => applyAction(s, action, { now: at, id: () => `id-${++seq}`, actor: 'Ufficio PROVA', legacyDispatch: true });
const T0 = '2026-12-01T08:00:00.000Z';

/**
 * Tre lotti dello stesso articolo (L1 261201, L2 261202, L3 261203), 200 cartoni ciascuno. Un ordine del Cliente A
 * PROVA parte il 15/12 con 30 di L1, 24 di L2 e 20 di L3 (DDT PROVA 7) su 3 pedane: la seconda è mista L1+L2+L3.
 */
function fixture(opts: { on?: boolean } = {}) {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: '00777', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, T0);
  const [p] = s.products;
  s = act(s, { type: 'customer.add', customer: { code: 'CA', name: 'Cliente A PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } }, T0);
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } }, T0);
  for (const code of ['261201', '261202', '261203']) s = act(s, { type: 'lot.receive', lot: { productId: p.id, code, expiry: '2027-12-01', area: 'Cella PROVA', quantity: 200 } }, T0);
  const [l1, l2, l3] = s.lots;
  const c = s.customers![0];
  const at = '2026-12-15T07:00:00.000Z';
  s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: l1.id, quantity: 30 }, { lotId: l2.id, quantity: 24 }, { lotId: l3.id, quantity: 20 }] } }, at);
  const order = s.orders.at(-1)!;
  s = act(s, { type: 'order.prepare', orderId: order.id }, at);
  s = act(s, { type: 'order.dispatch', orderId: order.id, documentRef: 'DDT PROVA 7', load: { pallets: 3, epalOut: 0, vehicleId: s.vehicles![0].id } } as Action, at);
  if (opts.on !== false) s = { ...s, palletCfg: { on: true, seq: 40, blank: 20 }, pallets: [] };
  return { s, l1, l2, l3, order };
}
const itemOf = (s: State, lot: string): RecallItem => {
  const r = recallLot({ state: s, lot, archiveIncluded: false, today: '2026-12-15', now: '2026-12-15T12:00:00.000Z' });
  assert.equal(r.items.length, 1);
  return r.items[0];
};
const pallet = (c: string, s: CellPallet['s'], r: [string, number][], extra: Partial<CellPallet> = {}): CellPallet => ({ c, s, r, ...extra });

test('caso 19: richiamo di L2 partito su una mista: cliente, DDT, data, «pedana mista 2 di 3», cartoni e gli altri lotti', () => {
  const { s, l1, l2, l3, order } = fixture();
  s.pallets = [
    pallet('P2612150031', 'x', [[l1.id, 30]], { o: order.id, d: '2026-12-15' }),
    pallet('P2612150032', 'x', [[l1.id, 4], [l2.id, 24], [l3.id, 10]], { o: order.id, d: '2026-12-15' }),
    pallet('P2612150033', 'x', [[l3.id, 10]], { o: order.id, d: '2026-12-15' }),
  ];
  const item = itemOf(s, '261202');
  const data = recallPalletData(s, item.ids, recallOrderIds([item]))!;
  assert.deepEqual(data.pallets.map(p => p.c), ['P2612150031', 'P2612150032', 'P2612150033'], 'anche le altre pedane dello stesso ordine, per «2 di 3»');
  const v = lotPallets(item, data)!;
  assert.equal(v.departed.length, 1);
  assert.equal(palletOutText(v.departed[0]), 'Cliente A PROVA (CA), DDT PROVA 7, 15/12/2026, pedana mista 2 di 3 (…0032), 24 cartoni; sulla stessa pedana 261201, 261203');
  assert.equal(v.inCell.length, 0);
  assert.equal(v.check, null, 'partito e scritto sulla pedana: niente da controllare');
  // Il documento con la data dentro: la data non si ripete.
  assert.equal(palletOutText({ ...v.departed[0], document: 'DDT 101 del 15/12/2026' }), 'Cliente A PROVA (CA), DDT 101 del 15/12/2026, pedana mista 2 di 3 (…0032), 24 cartoni; sulla stessa pedana 261201, 261203');
});

test('caso 20: richiamo di L2 in cella: pedane con L2, posto e ultima lettura', () => {
  const { s, l1, l2 } = fixture();
  s.pallets = [
    pallet('P2612150041', 'c', [[l2.id, 54]], { l: 'LA03', u: '2026-12-15T09:30:00.000Z' }),
    pallet('P2612150042', 'c', [[l2.id, 20], [l1.id, 10]], { l: 'LB01', u: '2026-12-14T16:05:00.000Z' }),
    pallet('P2612150043', 'n', [[l2.id, 30]]),
    pallet('P2612150044', 'c', [[l1.id, 54]], { l: 'LA04' }),
  ];
  const item = itemOf(s, '261202');
  const v = lotPallets(item, recallPalletData(s, item.ids, recallOrderIds([item])))!;
  assert.deepEqual(v.inCell.map(palletRowText), [
    'Pedana …0041, posto LA03, 54 cartoni, ultima lettura 15/12 alle 10:30',
    'Pedana mista …0042, posto LB01, 20 cartoni, ultima lettura 14/12 alle 17:05; sulla stessa pedana 261201',
    'Pedana …0043, senza posto, 30 cartoni, mai letta',
  ]);
  assert.equal(v.check, null);
  assert.equal(v.withoutPallet, 176 - 104, 'L2: 200 − 24 partiti = 176 in magazzino, 104 sulle pedane');
});

test('caso 32: mista partita con unione non letta: «L2: Da controllare: pedane non lette», mai «in cella»', () => {
  const { s, l1, l2, order } = fixture();
  // In cella c'erano A (L1 30) e B (L2 24). Il magazziniere mette B su A senza leggere; A parte. Il DDT (vince la carta)
  // scarica anche L2; nel gestionale B resta «in cella» con L2.
  s.pallets = [
    pallet('P2612150003', 'x', [[l1.id, 30]], { o: order.id, d: '2026-12-15' }),
    pallet('P2612150007', 'c', [[l2.id, 24]], { l: 'LA05', u: '2026-12-10T08:00:00.000Z' }),
  ];
  // Tutto il resto di L2 è già uscito: in magazzino ne restano 0.
  s.lots = s.lots.map(l => l.id === l2.id ? { ...l, quantity: 0 } : l);
  const item = itemOf(s, '261202');
  const v = lotPallets(item, recallPalletData(s, item.ids, recallOrderIds([item])))!;
  assert.equal(checkTitle(item.lot), '261202: Da controllare: pedane non lette');
  assert.deepEqual(v.inCell, [], 'mai «in cella»');
  assert.deepEqual(v.check!.rows.map(r => r.code), ['P2612150007']);
  assert.deepEqual(v.check!.departures.map(d => d.document), ['DDT PROVA 7'], 'partito con un ordine che ha pedane, ma nessuna con L2');
  assert.equal(v.check!.onPallets, 24);
  assert.equal(v.check!.stock, 0);
  assert.equal(TIMELINE_WORDS.checkNumbers(24, 0).includes('Sulle pedane 24 cartoni, in magazzino 0'), true);
});

test('caso 32 con cartoni senza pedana (normale all\u2019accensione): una partenza da controllare toglie tutte le pedane del lotto da «Ancora qui»', () => {
  const { s, l1, l2, order } = fixture();
  // L2: 200 entrati, 24 partiti con il DDT PROVA 7 sulla …0031 che nel gestionale dice solo L1 (unione non letta).
  // In cella una pedana da 54 di L2; gli altri 122 cartoni non hanno ancora pedana: 54 < 176, i numeri non bastano a dubitare.
  s.pallets = [
    pallet('P2612150031', 'x', [[l1.id, 30]], { o: order.id, d: '2026-12-15' }),
    pallet('P2612150041', 'c', [[l2.id, 54]], { l: 'LA03', u: '2026-12-15T06:00:00.000Z' }),
  ];
  const item = itemOf(s, '261202');
  const v = lotPallets(item, recallPalletData(s, item.ids, recallOrderIds([item])))!;
  assert.equal(item.balance.stock, 176);
  assert.deepEqual(v.check!.departures.map(d => d.document), ['DDT PROVA 7']);
  assert.deepEqual(v.inCell, [], 'mai «in cella»: la pedana …0041 può essere quella unita e partita');
  assert.deepEqual(v.check!.rows.map(r => r.code), ['P2612150041'], 'la pedana va nell\u2019elenco «Da controllare»');
  assert.equal(v.check!.onPallets, 54);
  assert.equal(v.check!.stock, 176);
});

test('interruttore spento: nessuna pedana, la vista resta quella di P0', () => {
  const { s, l2 } = fixture({ on: false });
  const item = itemOf(s, '261202');
  assert.equal(recallPalletData(s, item.ids, recallOrderIds([item])), undefined);
  assert.equal(lotPallets(item, undefined), null);
  // Spento dopo essere stato acceso: le pedane restano nello stato ma la ricerca non le mostra.
  const off = { ...s, palletCfg: { on: false, seq: 3, blank: 0 }, pallets: [pallet('P2612150001', 'c', [[l2.id, 10]], { l: 'LA01' })] };
  assert.equal(recallPalletData(off, item.ids), undefined);
});

test('tabella entrata → uscita', () => {
  const { s, l1, l2, order } = fixture();
  const item0 = itemOf(s, '261202');
  type Row = { name: string; pallets: CellPallet[]; inCell: string[]; check: string[] | null; departed: string[] };
  const rows: Row[] = [
    { name: 'nessuna pedana', pallets: [], inCell: [], check: null, departed: [] },
    { name: 'bianca e chiusa non contano', pallets: [pallet('P2612150001', 'b', []), pallet('P2612150002', 'z', [[l2.id, 24]], { why: 'unita in …0003' })], inCell: [], check: null, departed: [] },
    { name: 'gesto da confermare', pallets: [pallet('P2612150004', 'c', [[l2.id, 20]], { l: 'LA01', ok: false })], inCell: [], check: ['P2612150004'], departed: [] },
    { name: 'in uscita resta qui', pallets: [pallet('P2612150005', 'k', [[l2.id, 20]], { o: 'altro' })], inCell: ['P2612150005'], check: null, departed: [] },
    { name: 'pedane oltre il magazzino', pallets: [pallet('P2612150006', 'c', [[l2.id, 100]], { l: 'LA01' }), pallet('P2612150008', 'c', [[l2.id, 100]], { l: 'LA02' })], inCell: [], check: ['P2612150006', 'P2612150008'], departed: [] },
    { name: 'partita con L2', pallets: [pallet('P2612150009', 'x', [[l2.id, 24]], { o: order.id, d: '2026-12-15' })], inCell: [], check: null, departed: ['P2612150009'] },
    { name: 'ordine con pedane ma senza L2', pallets: [pallet('P2612150010', 'x', [[l1.id, 54]], { o: order.id, d: '2026-12-15' })], inCell: [], check: [], departed: [] },
  ];
  for (const row of rows) {
    const st = { ...s, pallets: row.pallets };
    const v = lotPallets(item0, recallPalletData(st, item0.ids, recallOrderIds([item0])))!;
    assert.deepEqual(v.inCell.map(r => r.code), row.inCell, row.name);
    assert.deepEqual(v.departed.map(r => r.code), row.departed, row.name);
    assert.deepEqual(v.check ? v.check.rows.map(r => r.code) : null, row.check, row.name);
  }
});

test('archivio: pedane partite da più di 7 giorni, senza doppioni; codici dei lotti da leggere', () => {
  const { s, l2, order } = fixture();
  const old = pallet('P2612010001', 'x', [[l2.id, 24], ['lotto-archiviato', 6]], { o: order.id, d: '2026-12-01' });
  s.pallets = [pallet('P2612150011', 'c', [[l2.id, 10]], { l: 'LA01' })];
  const item = itemOf(s, '261202');
  const data = recallPalletData(s, item.ids, [], [old, { ...s.pallets[0] }])!;
  assert.deepEqual(data.pallets.map(p => p.c), ['P2612010001', 'P2612150011']);
  assert.deepEqual(palletLotsWithoutCode(data), ['lotto-archiviato']);
  const withCode = recallPalletData(s, item.ids, [], [old], { 'lotto-archiviato': '261120' })!;
  assert.deepEqual(palletLotsWithoutCode(withCode), []);
  assert.match(palletOutText(lotPallets(item, withCode)!.departed[0]), /sulla stessa pedana 261120$/);
});

test('scritte: nessuna parola vietata, «Da controllare» al posto di «dato incerto»', () => {
  for (const w of Object.values(TIMELINE_WORDS)) {
    const text = typeof w === 'function' ? String((w as (...a: unknown[]) => unknown)(true, 2, 3)) : w;
    assert.equal(parolaVietata(text), undefined, text);
  }
  assert.equal(PEDANE.notRead, 'Da controllare: pedane non lette');
});

/** Generatore a seme fisso (mulberry32), senza librerie nuove. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('prova a caso, seme 20261215, 300 giri: ogni pedana una volta sola, mai «in cella» se le pedane superano il magazzino o se una partenza è da controllare, cartoni che tornano', () => {
  const { s, l1, l2, l3, order } = fixture();
  const rand = rng(20261215);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const statuses = ['b', 'n', 'c', 'k', 'x', 'z'] as const;
  for (let giro = 0; giro < 300; giro++) {
    const count = Math.floor(rand() * 8);
    const pallets: CellPallet[] = [];
    for (let i = 0; i < count; i++) {
      const st = pick(statuses);
      const r: [string, number][] = st === 'b' ? [] : [...new Set([pick([l1.id, l2.id, l3.id]), pick([l1.id, l2.id, l3.id])])].map(id => [id, Math.floor(rand() * 60)]);
      pallets.push(pallet(`P26121500${String(i).padStart(2, '0')}`, st, r, {
        ...(st === 'c' ? { l: pick(['LA01', 'LA02', 'LB03']) } : {}), ...(st === 'x' || st === 'k' ? { o: rand() < 0.7 ? order.id : 'altro-ordine' } : {}),
        ...(rand() < 0.5 ? { u: '2026-12-15T08:00:00.000Z' } : {}), ...(rand() < 0.1 ? { ok: false as const } : {}),
      }));
    }
    const stock = Math.floor(rand() * 200);
    const st = { ...s, lots: s.lots.map(l => l.id === l2.id ? { ...l, quantity: stock } : l), pallets };
    const item = itemOf(st, '261202');
    const v = lotPallets(item, recallPalletData(st, item.ids, recallOrderIds([item])))!;
    const shown = [...v.departed, ...v.inCell, ...(v.check?.rows ?? [])].map(r => r.code);
    const expected = pallets.filter(p => !['b', 'z'].includes(p.s) && p.r.some(([id, n]) => id === l2.id && n > 0)).map(p => p.c).sort();
    assert.deepEqual([...shown].sort(), expected, `giro ${giro}: ogni pedana con L2 una volta sola`);
    const live = pallets.filter(p => ['n', 'c', 'k'].includes(p.s)).reduce((t, p) => t + p.r.filter(([id]) => id === l2.id).reduce((a, [, n]) => a + n, 0), 0);
    if (live > stock) assert.deepEqual(v.inCell, [], `giro ${giro}: mai «in cella» con ${live} sulle pedane e ${stock} in magazzino`);
    else assert.equal(v.withoutPallet, stock - live, `giro ${giro}: cartoni senza pedana`);
    if (v.check?.departures.length) assert.deepEqual(v.inCell, [], `giro ${giro}: caso 32, partenza da controllare e pedane «in cella»`);
    for (const r of v.inCell) assert.equal(r.pending, false, `giro ${giro}: un gesto da confermare non è «in cella»`);
    for (const x of v.departed) assert.ok(x.index >= 1 && x.index <= x.of, `giro ${giro}: «n di m»`);
  }
});

test('server: GET del richiamo con le pedane (stato e archivio) solo a interruttore acceso; spento come prima', async () => {
  const { loadRoute, setEnv, sqliteDb } = await import('./helpers/d1.ts');
  const origin = 'https://stabilimento.example';
  const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  for (const on of [true, false]) {
    const t = await sqliteDb(); setEnv(t.db);
    try {
      const { s, l1, l2, order } = fixture({ on });
      if (on) s.pallets = [pallet('P2612150051', 'c', [[l2.id, 20]], { l: 'LA03', u: '2026-12-15T09:30:00.000Z' })];
      await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(s), 3, '[]', '2026-12-15T00:00:00.000Z').run();
      const old = pallet('P2612010002', 'x', [[l2.id, 24], ['lotto-vecchio-PROVA', 6]], { o: order.id, d: '2026-12-01' });
      const other = pallet('P2612010003', 'x', [[l1.id, 30]], { o: order.id, d: '2026-12-01' });
      const insert = 'INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) VALUES (?, ?, ?, ?, ?, ?, ?, 1)';
      for (const p of [old, other]) await t.db.prepare(insert).bind('prima-colazione', 'pallet', p.c, '2026-12-01', order.id, '', JSON.stringify(p)).run();
      await t.db.prepare(insert).bind('prima-colazione', 'lot', 'lotto-vecchio-PROVA', '2026-11-20', 'x|261120', '', JSON.stringify({ id: 'lotto-vecchio-PROVA', code: '261120', productId: 'x' })).run();
      const recall = await loadRoute<{ GET: (r: Request) => Promise<Response> }>('app/api/workspace/recall/route.ts');
      const res = await recall.GET(new Request(`${origin}/api/workspace/recall?lot=261202`, { headers: owner }));
      assert.equal(res.status, 200);
      const body = await res.json() as { pallets?: { pallets: CellPallet[]; lotCodes: Record<string, string> }; items: RecallItem[] };
      if (!on) { assert.equal(body.pallets, undefined, 'spento: niente pedane nella risposta'); continue; }
      assert.deepEqual(body.pallets!.pallets.map(p => p.c), ['P2612010002', 'P2612010003', 'P2612150051']);
      assert.equal(body.pallets!.lotCodes['lotto-vecchio-PROVA'], '261120');
      const v = lotPallets(body.items[0], body.pallets)!;
      assert.equal(palletOutText(v.departed[0]), 'Cliente A PROVA (CA), DDT PROVA 7, 15/12/2026, pedana mista 1 di 2 (…0002), 24 cartoni; sulla stessa pedana 261120');
      assert.deepEqual(v.inCell.map(r => r.code), ['P2612150051']);
    } finally { await t.close?.(); }
  }
});
