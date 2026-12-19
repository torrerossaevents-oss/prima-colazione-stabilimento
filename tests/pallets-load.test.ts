/**
 * Pedane P6 (15/12/2026): carico guidato. Criterio C9b (architetto.md v3.1): G1-G21 come prove; proprietà 1 su 300
 * sequenze a caso a seme fisso 20261215 («finché non leggo la pedana giusta, nessun cartone di quell'ordine entra nel
 * carico»); proprietà 5 (lettura al contrario: niente si muove). Ordine 125, cliente Rossi PROVA (minimo 70%), riga
 * articolo X 54 cartoni, lotto del foglio L1. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import type { CellPallet, PalletRead } from '../lib/pallets.ts';
import { nextStep, type Step } from '../lib/pallets-read.ts';
import { applyLoad, CARICO, checkLoad, confirmPrefill, guide, GUIDE_RULES, guideText, notFoundStep, planLoad, prefillDraft, SEARCH_WHY, type LoadAction } from '../lib/pallets-load.ts';
import type { ConfirmDraft } from '../lib/load-confirm.ts';
import { PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import { applyMove, type MoveAction } from '../lib/pallets-move.ts';
import { applyPlace, type PlaceAction } from '../lib/pallets-places.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const TODAY = '2026-12-15';
const P31 = 'P2612150031', P07 = 'P2612150007', P40 = 'P2612150040', P50 = 'P2612150050', P60 = 'P2612150060', P70 = 'P2612150070', N91 = 'P2612150091', N92 = 'P2612150092', K30 = 'P2612150030';
const L1 = 'lot-l1', L2 = 'lot-l2', L3 = 'lot-l3', L4 = 'lot-l4', LY = 'lot-y';

/** La cella dei casi G (architetto.md, «Casi del carico guidato»). */
export function cellaG(opts: { qty?: number; lines?: [string, number][]; blocked?: string[]; extra?: CellPallet[] } = {}): State {
  const s = initialState();
  s.products.push(
    { id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  const bl = opts.blocked ?? [L3];
  const lot = (id: string, productId: string, code: string, expiry: string) => ({ id, productId, code, expiry, area: 'cella', quantity: 500, blocked: bl.includes(id) ? 500 : 0 });
  s.lots.push(lot(L1, 'px', '261201', '2027-12-01'), lot(L2, 'px', '261210', '2027-12-10'), lot(L3, 'px', '261203', '2027-12-03'), lot(L4, 'px', '261101', '2026-12-20'), lot(LY, 'py', '261205', '2027-12-05'));
  s.customers = [{ id: 'c-rossi', code: '9101', name: 'Rossi PROVA', minResidualPercent: 70 } as never];
  const lines = (opts.lines ?? [[L1, opts.qty ?? 54]]).map(([lotId, quantity]) => ({ lotId, quantity, shipped: 0 }));
  s.orders.push({ id: '125', customer: 'Rossi PROVA', customerId: 'c-rossi', destination: 'Via Prova 1', status: 'reserved', lines, documents: [] } as never);
  s.orders.push({ id: '130', customer: 'Bianchi PROVA', destination: 'Via Prova 2', status: 'reserved', lines: [{ lotId: L1, quantity: 54, shipped: 0 }], documents: [] } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  const P = (c: string, r: [string, number][], l: string): CellPallet => ({ c, s: 'c', r, l, d: '2026-12-14' });
  s.pallets = [
    P(P31, [[L1, 54]], 'LA03'), P(P07, [[L1, 24]], 'LB01'), P(P40, [[L2, 54]], 'LA05'), P(P50, [[L3, 54]], 'LC02'),
    P(P60, [[LY, 54]], 'LD01'), P(P70, [[L4, 54]], 'LE01'), { c: N91, s: 'b', r: [] }, { c: N92, s: 'b', r: [] },
    ...(opts.extra ?? []),
  ];
  return s;
}
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;
const read = (code: string, at = NOW): PalletRead => ({ at, code, esito: 'ok' });
const lotQty = (s: State) => s.lots.map(l => `${l.id}=${l.quantity}`).join();
/** Cartoni per lotto su tutte le pedane non partite (proprietà 3: caricare non cambia i cartoni di un lotto). */
function sums(s: State) {
  const out: Record<string, number> = {};
  for (const p of s.pallets ?? []) if (p.s !== 'x') for (const [id, n] of p.r) out[id] = (out[id] ?? 0) + n;
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return out;
}
/** Il server: applica l'azione dello Step come farebbe il blocco // PEDANE (stesso applyLoad). */
function server(s: State, step: Step, strict = true): void {
  assert.ok(step.action, `nessuna azione: ${step.card.title}`);
  const before = lotQty(s); const sb = sums(s);
  const a = step.action as unknown as { type: string };
  const done = a.type === 'pallet.load' ? applyLoad(s, a as LoadAction, NOW) : a.type === 'pallet.move' ? applyMove(s, a as MoveAction, NOW) : a.type === 'pallet.place' ? applyPlace(s, a as PlaceAction, NOW) : { error: a.type };
  if (strict) assert.ok(!('error' in done), 'error' in done ? done.error : '');
  assert.equal(lotQty(s), before, 'Lot.quantity non cambia mai');
  assert.deepEqual(sums(s), sb, 'cartoni per lotto uguali');
}
/** Lettori della Cella: la sequenza di letture passa sempre da nextStep (P4), unico punto dell'ordine. */
function reader(s: State, strict = true) {
  let reads: PalletRead[] = []; let order: string | undefined; const log: Step[] = [];
  return {
    scan(code: string, apply = true): Step {
      const step = nextStep(s, [...reads, read(code)], { now: NOW, ...(order ? { orderId: order } : {}), plan: { load: (st, sh, f, t, n) => planLoad(st, sh, f, t, n, TODAY) } });
      reads = step.reads; order = step.order ?? order; log.push(step);
      if (apply && step.action) server(s, step, strict);
      return step;
    },
    log,
  };
}
const sheet = (s: State, id = '125') => orderSheetCode(s.orders.find(o => o.id === id)!);
const loadedOf = (s: State, id = '125') => (s.pallets ?? []).filter(p => p.s === 'k' && p.o === id).flatMap(p => p.r);

test('G1: Foglio di carico 125 → 1 bip e «Vai al posto LA03, pedana …0031 · 261201 · 54 cartoni»', () => {
  const s = cellaG();
  const st = reader(s).scan(sheet(s));
  assert.equal(st.bip, 1);
  assert.equal(st.order, '125');
  assert.equal(st.card.code, P31);
  assert.equal(guideText(s, guide(s, '125', TODAY)), 'Vai al posto LA03, pedana …0031 · 261201 · 54 cartoni');
  assert.ok(st.read, 'la lettura del foglio va subito in coda (Magazzino dal vivo)');
});

test('G2 e caso 7: poi …0031 → 1 bip, Carica, «Porta …0031 al camion», ordine completo', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s));
  const st = r.scan(P31);
  assert.equal(st.bip, 1);
  assert.equal(st.card.title, PEDANE.load);
  assert.equal((st.action as unknown as LoadAction).type, 'pallet.load');
  assert.equal(get(s, P31).s, 'k'); assert.equal(get(s, P31).o, '125');
  assert.match(st.dopo, /Porta …0031 al camion/);
  assert.match(st.dopo, /Ordine completo · Dopo: leggi il prossimo Foglio di carico, oppure Riepilogo/);
  assert.deepEqual(confirmPrefill(s, '125'), { [L1]: 54 });
});

for (const [g, code, bip, why] of [
  ['G3 (caso 22)', P50, 3, PEDANE.lotBlocked],
  ['G4', P60, 3, PEDANE.notInOrder],
  ['G5', P70, 3, PEDANE.expiryTooClose],
  ['G6 (caso 29)', P40, 2, PEDANE.otherLot],
] as const) {
  test(`${g}: legge ${code} → ${bip} bip «${why}» + Vai al posto LA03; niente entra`, () => {
    const s = cellaG(); const r = reader(s);
    r.scan(sheet(s));
    const before = JSON.stringify(s.pallets);
    const st = r.scan(code);
    assert.equal(st.bip, bip);
    assert.equal(st.card.why, why);
    assert.equal(st.action, undefined);
    assert.equal(st.card.code, P31, 'la scheda ripete la pedana giusta');
    assert.equal(st.read?.dopo, 'Vai al posto LA03, pedana …0031');
    assert.equal(st.read?.esito, bip === 3 ? 'fermo' : 'att');
    assert.equal(JSON.stringify(s.pallets), before, 'nessun cartone si muove');
  });
}

test('G7: dopo il FERMO di G3 legge …0031 → 1 bip, Carica', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s)); assert.equal(r.scan(P50).bip, 3);
  const st = r.scan(P31);
  assert.equal(st.bip, 1); assert.equal(get(s, P31).s, 'k');
});

test('G8 e caso 6: ordine 20 → …0007 (svuota i resti), PEDANA NUOVA …0091, Sposta 20; …0007 resta 4 al suo posto', () => {
  const s = cellaG({ qty: 20 }); const r = reader(s);
  const g = r.scan(sheet(s));
  assert.equal(g.card.code, P07);
  const a = r.scan(P07);
  assert.equal(a.bip, 1); assert.equal(a.action, undefined); assert.equal(a.dopo, CARICO.readNew);
  const b = r.scan(N91);
  assert.equal(b.bip, 1); assert.equal(b.card.title, '20');
  assert.deepEqual(get(s, N91).r, [[L1, 20]]); assert.equal(get(s, N91).s, 'k'); assert.equal(get(s, N91).ok, false, 'il numero lo conferma OK');
  assert.deepEqual(get(s, P07).r, [[L1, 4]]); assert.equal(get(s, P07).l, 'LB01');
  assert.equal(s.palletCfg!.blank, 19);
});

test('G9: ordine 78 → prima …0031, poi «Vai al posto LB01, pedana …0007»', () => {
  const s = cellaG({ qty: 78 }); const r = reader(s);
  assert.equal(r.scan(sheet(s)).card.code, P31);
  const st = r.scan(P31);
  assert.match(st.dopo, /Vai al posto LB01, pedana …0007/);
  const st2 = r.scan(P07);
  assert.equal(st2.card.title, PEDANE.load);
  assert.equal(guide(s, '125', TODAY).done, true);
});

test('G10: «Non la trovo» su …0031 → «da cercare», proposta …0007', () => {
  const s = cellaG({ qty: 24 + 54 });
  const st = notFoundStep(s, '125', P31, TODAY);
  assert.equal(st.card.code, P07);
  const done = applyLoad(s, st.action as unknown as LoadAction, NOW);
  assert.ok(!('error' in done));
  assert.equal(get(s, P31).why, SEARCH_WHY); assert.equal(get(s, P31).s, 'c');
  assert.equal(guide(s, '125', TODAY).rows[0].pallet, P07);
});

test('G11: tutto L1 bloccato → FERMO «Nessuna pedana giusta in cella: chiama l’ufficio»', () => {
  const s = cellaG({ blocked: [L1, L3] });
  const g = guide(s, '125', TODAY);
  assert.equal(g.fermo, PEDANE.noneInCell);
  assert.equal(guideText(s, g), PEDANE.noneInCell);
  const v = checkLoad(s, '125', P40, TODAY);
  assert.equal(v.dopo, PEDANE.noneInCell);
  const nf = notFoundStep(cellaG({ qty: 54 }), '125', P31, TODAY);
  assert.equal(nf.card.code, P07, 'con un altro resto si propone quello');
});

test('G12: pedana già in uscita per l’ordine 130 → 2 bip «È dell’ordine Bianchi PROVA» (il cliente, mai il codice interno: correzione 1, D7)', () => {
  const s = cellaG({ extra: [{ c: K30, s: 'k', o: '130', r: [[L1, 54]], l: 'LA09' }] }); const r = reader(s);
  r.scan(sheet(s));
  const st = r.scan(K30);
  assert.equal(st.bip, 2); assert.equal(st.action, undefined);
  // Correzione 2 (difetto 13): il cliente dell'ordine, mai l'identificativo interno.
  assert.equal(checkLoad(s, '125', K30, TODAY).why, 'È dell’ordine Bianchi PROVA');
});

test('G13 (caso 11): …0007 chiusa «unita in …0003» → 2 bip', () => {
  const s = cellaG({ extra: [{ c: 'P2612150003', s: 'c', r: [[L1, 10]], l: 'LA01' }] });
  Object.assign(get(s, P07), { s: 'z', why: 'P2612150003', r: [] });
  const r = reader(s); r.scan(sheet(s));
  const st = r.scan(P07);
  assert.equal(st.bip, 2); assert.match(st.card.why ?? st.card.title, /…0007 è chiusa: unita in …0003/);
});

test('G14 (caso 9): …0031 già caricata letta di nuovo → 1 bip «già caricata», nessuna seconda azione', () => {
  const s = cellaG({ qty: 78 }); const r = reader(s);
  r.scan(sheet(s)); r.scan(P31);
  const before = JSON.stringify(s.pallets);
  const st = r.scan(P31);
  assert.equal(st.bip, 1); assert.equal(st.action, undefined);
  assert.equal(st.card.title, CARICO.loaded(P31));
  assert.equal(JSON.stringify(s.pallets), before);
});

test('G15: ordine completo, un’altra pedana L1 → 2 bip «Ordine completo»', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s)); r.scan(P31);
  const st = r.scan(P07);
  assert.equal(st.bip, 2); assert.equal(st.card.why, PEDANE.orderDone); assert.equal(st.action, undefined);
});

test('G16 (caso 31): pedana intera con meno cartoni di quelli che servono → Carica e «Da dove vengono gli altri 6?»', () => {
  const s = cellaG({ qty: 60 });
  const st = planLoad(s, '125', P31, undefined, undefined, TODAY);
  assert.equal(st.card.title, PEDANE.load);
  assert.equal(st.ask, CARICO.otherFrom(6));
});

test('G17: l’ufficio cambia il lotto a L2 → …0040 ora 1 bip, Carica', () => {
  const s = cellaG();
  s.orders[0].lines = [{ lotId: L2, quantity: 54, shipped: 0 }];
  assert.equal(guide(s, '125', TODAY).rows[0].pallet, P40);
  const st = planLoad(s, '125', P40, undefined, undefined, TODAY);
  assert.equal(st.bip, 1); assert.equal(st.card.title, PEDANE.load);
});

test('G18: L1 bloccato dopo il carico → la pedana caricata è in uscita con un lotto bloccato (FERMO in corso per P11)', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s)); r.scan(P31);
  s.lots.find(l => l.id === L1)!.blocked = 500;
  const k = s.pallets!.filter(p => p.s === 'k' && p.r.some(([id]) => s.lots.find(l => l.id === id)!.blocked > 0));
  assert.deepEqual(k.map(p => p.c), [P31]);
});

test('G19: iPad indietro, il server trova L1 bloccato → rifiuta con il FERMO e la proposta', () => {
  const s = cellaG();
  const st = planLoad(s, '125', P31, undefined, undefined, TODAY);
  s.lots.find(l => l.id === L1)!.blocked = 500;
  const done = applyLoad(s, st.action as unknown as LoadAction, NOW);
  assert.ok('error' in done);
  assert.match(done.error, /^FERMO: Lotto bloccato/);
  assert.equal(get(s, P31).s, 'c');
  // Stesso rifiuto passando dal dominio (DomainError).
  const s2 = cellaG();
  s2.lots.find(l => l.id === L1)!.blocked = 500;
  assert.throws(() => applyAction(s2, { type: 'pallet.load', o: '125', code: P31 } as never, { now: NOW } as never), /FERMO: Lotto bloccato/);
});

test('G20 (caso 28): interruttore spento → nessuna guida, il server rifiuta', () => {
  const s = cellaG(); s.palletCfg!.on = false;
  assert.deepEqual(guide(s, '125', TODAY).rows, []);
  assert.equal(confirmPrefill(s, '125'), undefined);
  assert.throws(() => applyAction(s, { type: 'pallet.load', o: '125', code: P31 } as never, { now: NOW } as never), new RegExp(PEDANE.errOff.slice(0, 12)));
});

test('G21: …0091 PEDANA NUOVA prima della pedana → 2 bip «Prima leggi la pedana» + Vai al posto LA03; resta bianca', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s));
  const st = r.scan(N91);
  assert.equal(st.bip, 2); assert.equal(st.card.why, PEDANE.firstPallet);
  assert.equal(st.card.code, P31);
  assert.equal(get(s, N91).s, 'b'); assert.deepEqual(get(s, N91).r, []);
});

test('GUIDE_RULES: lotto diverso «fermo» e vita residua «att» si cambiano in un solo punto', () => {
  const s = cellaG();
  const was = { ...GUIDE_RULES };
  try {
    GUIDE_RULES.otherLot = 'fermo'; GUIDE_RULES.residual = 'att';
    assert.equal(checkLoad(s, '125', P40, TODAY).esito, 'fermo');
    assert.equal(checkLoad(s, '125', P70, TODAY).esito, 'att');
  } finally { Object.assign(GUIDE_RULES, was); }
});

test('Scritte di P6: nessuna parola vietata, «posto» mai accanto a «camion»', () => {
  const texts = [CARICO.title, CARICO.ofOrder('130'), CARICO.loaded(P31), CARICO.readNew, CARICO.onlyNew, CARICO.goWith('LA03', P31, '261201', 54), CARICO.toTruckNoN(P31),
    CARICO.otherFrom(4), CARICO.tooMany(3), CARICO.zero, CARICO.notFoundDetail(P31, '125'), CARICO.loadDetail(P31, '125', 54), CARICO.moveDetail(20, P07, N91, '125', '261201'),
    CARICO.closedDetail(P07, N91), CARICO.backToCell(2), CARICO.gone(2), CARICO.sheetRow, CARICO.sheetPallet(1), CARICO.sheetNote, CARICO.prefilled];
  for (const t of texts) { assert.equal(parolaVietata(t), undefined, t); assert.doesNotMatch(t, /camion[^.]*posto|posto[^.]*camion/i, t); }
});

test('Proprietà 5: ogni coppia letta al contrario (dove metti, poi pedana) → 2 bip, niente si muove (300 giri, seme 20261215)', () => {
  const rnd = seeded(20261215);
  const wheres = [N91, N92, 'LA03', 'LB01'];
  const pallets = [P31, P07, P40, P50, P60, P70];
  for (let i = 0; i < 300; i++) {
    const s = cellaG({ qty: 1 + Math.floor(rnd() * 100) }); const r = reader(s);
    r.scan(sheet(s));
    const before = JSON.stringify(s.pallets);
    const first = r.scan(wheres[Math.floor(rnd() * wheres.length)]);
    assert.equal(first.bip, 2, `giro ${i}`); assert.equal(first.action, undefined);
    assert.equal(JSON.stringify(s.pallets), before, `giro ${i}: niente si muove`);
    r.scan(pallets[Math.floor(rnd() * pallets.length)], false);
  }
});

test('Proprietà 1: 300 sequenze di letture a caso: mai nel carico un lotto bloccato, un articolo sbagliato o un lotto fuori dal foglio (seme 20261215)', () => {
  const rnd = seeded(20261215);
  const codes = [P31, P07, P40, P50, P60, P70, N91, N92, K30, 'LA03', 'LB01', 'P2612159999'];
  let loads = 0;
  for (let i = 0; i < 300; i++) {
    const s = cellaG({ qty: 1 + Math.floor(rnd() * 90), extra: [{ c: K30, s: 'k', o: '130', r: [[L1, 54]], l: 'LA09' }] });
    if (rnd() < 0.3) s.lots.find(l => l.id === L1)!.blocked = 500;
    const r = reader(s, false);
    const before = lotQty(s);
    for (let k = 0; k < 8; k++) {
      const pickSheet = rnd() < 0.15;
      try { r.scan(pickSheet ? sheet(s) : codes[Math.floor(rnd() * codes.length)]); } catch (e) { assert.fail(`giro ${i}: ${(e as Error).message}`); }
      if (rnd() < 0.05) s.lots.find(l => l.id === L1)!.blocked = 500; // blocco a metà carico: il server rifà checkLoad
    }
    assert.equal(lotQty(s), before, 'Lot.quantity mai toccata');
    for (const [lotId, n] of loadedOf(s)) {
      loads += n;
      assert.equal(lotId, L1, `giro ${i}: nel carico solo il lotto del foglio`);
    }
    const loaded = loadedOf(s).reduce((t, [, n]) => t + n, 0);
    assert.ok(loaded <= s.orders[0].lines[0].quantity, `giro ${i}: mai più cartoni dell'ordine`);
    // Un lotto bloccato entra solo se era buono quando si è caricato: mai dopo il blocco (G19 nel server).
  }
  assert.ok(loads > 0, 'qualche carico è avvenuto davvero');
});

test('G14 bis (collaudo P6, difetto 3): …0031 letta doppia e poi di nuovo → sempre «già caricata», nessun gesto aperto', () => {
  const s = cellaG(); const r = reader(s);
  r.scan(sheet(s)); r.scan(P31);
  const before = JSON.stringify(s.pallets);
  // La pistola manda due volte lo stesso codice: la seconda dice «già caricata» e chiude il gesto.
  const twice = r.scan(P31);
  assert.equal(twice.bip, 1); assert.equal(twice.action, undefined);
  assert.equal(twice.card.title, CARICO.loaded(P31));
  assert.deepEqual(twice.reads, [], 'nessun gesto aperto dopo «già caricata»');
  assert.match(twice.dopo, /Ordine completo/);
  // Rileggendo …0031 la scheda non torna quella della pedana in cella («Leggi dove metti»).
  const again = r.scan(P31);
  assert.equal(again.card.kind, 'vuota'); assert.equal(again.card.title, CARICO.loaded(P31));
  assert.deepEqual(again.reads, []); assert.equal(again.action, undefined);
  assert.match(again.dopo, /Ordine completo/);
  assert.equal(JSON.stringify(s.pallets), before);
});

test('Caso 26: conferma del carico riempita dalle letture, poi la carta vince (si cambia a mano)', () => {
  const s = cellaG({ lines: [[L1, 54], [L2, 10]] }); const r = reader(s);
  r.scan(sheet(s)); r.scan(P31);
  const order = s.orders.find(o => o.id === '125')!;
  const draft = { rows: {}, sheet: '', closeRest: false, accept: false } as unknown as ConfirmDraft;
  const filled = prefillDraft(draft, s, order);
  assert.equal(filled.prefilled, true);
  // L1: 54 letti al carico; L2: nessuna pedana letta → 0 (le letture dicono questo; la carta firmata vince).
  assert.equal(filled.draft.rows[L1].q, '54'); assert.equal(filled.draft.rows[L2].q, '0');
  // Una riga già scritta a mano non si tocca.
  const typed = prefillDraft({ ...draft, rows: { [L1]: { q: '50', reason: 'mancano', note: '' } } } as ConfirmDraft, s, order);
  assert.equal(typed.draft.rows[L1].q, '50');
  // Interruttore spento o niente letto: la bozza resta com'era (conferma come oggi, G20).
  const off = cellaG(); off.palletCfg!.on = false;
  assert.equal(prefillDraft(draft, off, off.orders[0]).prefilled, false);
  assert.equal(prefillDraft(draft, cellaG(), cellaG().orders[0]).prefilled, false);
  assert.deepEqual(prefillDraft(draft, off, off.orders[0]).draft, draft);
});
