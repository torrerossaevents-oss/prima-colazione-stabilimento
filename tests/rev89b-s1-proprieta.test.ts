/**
 * Revisione PR #89, secondo giro (gruppo s1): prova a proprietà a seme fisso 20261218, 300 sequenze, tutto da applyAction
 * e nextStep come l'iPad e l'ufficio. Proprietà dette da chi usa il gestionale (gruppo-s1.md, «Proprietà»):
 * 1. i cartoni sulle pedane partite con un'uscita non superano mai quelli del documento, lotto per lotto;
 * 2. il conto del lotto torna, oppure c'è un avviso in Pedane da sistemare: mai una differenza in silenzio;
 * 3. dopo che il magazziniere ha letto in cella (pedana + posto) ogni pedana che ha davvero, nessuna risulta partita o «da confermare»;
 * 4. quando restano solo le pedane davvero partite, sono partite con l'uscita 1 (sequenze senza taglio);
 * 5. una pedana tornata da «Non parte più» dà FERMO finché il lotto è bloccato;
 * 6. una pedana di un lotto bloccato in parte, letta da sola: avviso giallo e 2 bip (salvo FERMO).
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeOrder, applyAction, initialState, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { lotBlock } from '../lib/pallets-move.ts';
import { openByLot } from '../lib/pallets-load.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

function seeded(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }
const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
const SIZES = [54, 54, 30, 24, 40, 18, 60];
// Revisione 89c (t1): seme, numero di sequenze e sequenza da controllare si leggono dall'ambiente (SEED, N, K), per
// riprodurre i casi del reparto (seme 424243 sequenza 1378, seme 778 sequenza 147). Senza: i valori fissi di sempre.
// Con K si generano tutte le sequenze fino a K (il generatore non cambia), ma si controlla solo la K.
const envInt = (name: string) => { const v = process.env[name]; return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined; };
const SEED = envInt('SEED'); const ONLY = envInt('K'); const RUNS = envInt('N') ?? (ONLY !== undefined ? ONLY + 1 : 300);
const skip = (k: number) => ONLY !== undefined && k !== ONLY;
const NO_ASSERT = { ok: () => {}, equal: () => {} } as unknown as typeof assert;
const noCheck = (..._a: unknown[]) => {};

function read(s: State, codes: string[], at = AFTER): { s: State; bips: number[] } {
  let reads: PalletRead[] = []; const bips: number[] = [];
  for (const code of codes) {
    const st = nextStep(s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at });
    reads = st.reads; bips.push(st.bip);
    if (st.action) s = act(s, st.action, at); else if (st.read) s = act(s, { type: 'pallet.read', read: st.read }, at);
  }
  return { s, bips };
}

function check(s: State, sent: Map<string, number>, k: number, where: string) {
  const ctx = `sequenza ${k}, ${where}`;
  assert.equal(checkPalletShape(s), undefined, ctx);
  for (const p of s.pallets ?? []) for (const [, n] of p.r) assert.ok(n >= 0, `${ctx}: cartoni negativi su ${p.c}`);
  // 1.
  const gone = new Map<string, number>();
  for (const p of s.pallets ?? []) if (p.s === 'x' && p.e === 1) for (const [id, n] of p.r) gone.set(id, (gone.get(id) ?? 0) + n);
  for (const [id, n] of gone) assert.ok(n <= (sent.get(id) ?? 0), `${ctx}: ${n} cartoni partiti sulle pedane, documento ${sent.get(id) ?? 0}`);
  // 2.
  const issues = palletIssues(s, DAY);
  const open = openByLot(s);
  for (const lot of s.lots) {
    const on = (s.pallets ?? []).filter(p => p.s === 'c' || p.s === 'n' || p.s === 'k').reduce((t, p) => t + p.r.filter(([id]) => id === lot.id).reduce((a, [, n]) => a + n, 0), 0) - (open.get(lot.id) ?? 0);
    if (on !== lot.quantity) assert.ok(issues.some(i => i.kind === 'conto' || i.kind === 'fermo'), `${ctx}: lotto ${lot.code} ${lot.quantity}, pedane ${on}, nessun avviso`);
  }
  // 5. e 6.
  for (const p of (s.pallets ?? []).filter(x => x.s === 'c' && x.r.length)) {
    const bip = read(s, [p.c]).bips[0];
    const blockedLot = p.r.some(([id]) => (s.lots.find(l => l.id === id)?.blocked ?? 0) > 0);
    if (p.st !== undefined && blockedLot) assert.equal(bip, 3, `${ctx}: ${p.c} stornata senza FERMO`);
    else if (p.r.some(([id, n]) => n > 0 && lotBlock(s, id) === 'parziale') && !p.r.some(([id]) => lotBlock(s, id) === 'tutto')) assert.equal(bip, 2, `${ctx}: ${p.c} lotto in parte bloccato senza avviso`);
  }
}

test(`A1/D1/M4 a proprietà: seme ${SEED ?? 20261218}, ${RUNS} sequenze da applyAction`, () => {
  const rnd = seeded(SEED ?? 20261218); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let ambigue = 0, recuperate = 0, stornate = 0;
  for (let k = 0; k < RUNS; k++) {
    const A: typeof assert = skip(k) ? NO_ASSERT : assert;
    seq = 0;
    let s = initialState();
    s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
    s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
    const n = int(1, 6);
    const pallets: CellPallet[] = [];
    for (let i = 0; i < n; i++) {
      const r: [string, number][] = rnd() < 0.25 ? [['L1', SIZES[int(0, 6)]], ['L2', SIZES[int(0, 6)]]] : [[rnd() < 0.7 ? 'L1' : 'L2', SIZES[int(0, 6)]]];
      pallets.push({ c: P(10 + i), s: 'k', r, d: DAY, t: NOW, l: `LA${10 + i}` });
    }
    const sum = (id: string) => pallets.reduce((t, p) => t + p.r.filter(([x]) => x === id).reduce((a, [, c]) => a + c, 0), 0);
    const ids: Record<string, string> = {};
    for (const [name, code] of [['L1', '261201'], ['L2', '261202']]) {
      const q = sum(name);
      if (!q) continue;
      s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code, expiry: '2027-12-01', area: 'Cella PROVA', quantity: q } });
      ids[name] = s.lots.at(-1)!.id;
    }
    for (const p of pallets) p.r = p.r.map(([id, c]) => [ids[id], c]);
    const c = s.customers![0] as { id: string; addresses: { id: string }[] };
    s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: Object.values(ids).map(lotId => ({ lotId, quantity: s.lots.find(l => l.id === lotId)!.quantity })) } });
    const o = s.orders.at(-1)!;
    s = act(s, { type: 'order.prepare', orderId: o.id });
    s = act(s, { type: 'pallet.config', on: true });
    s = { ...s, pallets: pallets.map(p => ({ ...p, o: o.id })) };
    // La verità: quali pedane salgono davvero (almeno una); 30% con un taglio (qualche cartone in più o in meno).
    const truth = pallets.filter(() => rnd() < 0.5); if (!truth.length) truth.push(pallets[0]);
    const sent = new Map<string, number>();
    for (const p of truth) for (const [id, n2] of p.r) sent.set(id, (sent.get(id) ?? 0) + n2);
    const cut = rnd() < 0.3;
    if (cut) { const id = [...sent.keys()][0]; const max = s.lots.find(l => l.id === id)!.quantity; sent.set(id, Math.min(max, Math.max(1, sent.get(id)! + int(-10, 10)))); }
    s = act(s, { type: 'order.dispatch', orderId: o.id, documentRef: `DDT PROVA ${k}`, quantities: [...sent].map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: truth.length, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' }, LATER);
    if ((s.pallets ?? []).some(p => p.q !== undefined)) ambigue++;
    (skip(k) ? noCheck : check)(s, sent, k, 'dopo la partenza');
    const stay = pallets.filter(p => !truth.includes(p));
    const twist = rnd();
    if (twist < 0.1 && stay.length) {
      // Pronto annullato (ordine pronto di nuovo, poi annullato): tutte le pedane in uscita tornano in cella.
      s = act(s, { type: 'order.prepare', orderId: o.id }, AFTER);
      s = act(s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER);
      (skip(k) ? noCheck : check)(s, sent, k, 'dopo il pronto annullato');
      continue;
    }
    // Il magazziniere legge in cella pedana + posto, solo per le pedane davvero rimaste.
    // Terzo giro (A1, gruppo t1): settleOrder guarda tutte le pedane in uscita dell'ordine, quindi una pedana «non partita»
    // può tornare «da confermare» dopo il recupero di un'altra: si legge di nuovo, come nella seconda prova (seq. 226).
    for (let round = 0; round < 3; round++) for (const p of stay) {
      const now = (s.pallets ?? []).find(x => x.c === p.c)!;
      if (now.s === 'c' || (round > 0 && now.s !== 'x' && now.q === undefined)) continue;
      const r = read(s, [p.c, `LB${p.c.slice(-2)}`]); s = r.s;
      if (now.s === 'x' || now.q !== undefined) recuperate++;
      (skip(k) ? noCheck : check)(s, sent, k, `dopo la lettura di ${p.c}`);
    }
    // 3.
    for (const p of stay) { const x = s.pallets!.find(y => y.c === p.c)!; A.ok(x.s !== 'x' && x.q === undefined, `sequenza ${k}: ${p.c} rimasta in cella risulta ${x.s}${x.q ? ' da confermare' : ''}`); }
    // 4.
    if (!cut) for (const p of truth) { const x = s.pallets!.find(y => y.c === p.c)!; A.equal(x.s, 'x', `sequenza ${k}: ${p.c} partita davvero risulta ${x.s}`); A.equal(x.e, 1); }
    if (twist > 0.8) {
      // «Non parte più» dell'uscita 1, poi a volte sblocco del lotto.
      if (activeOrder(s.orders.find(x => x.id === o.id)!)) s = act(s, { type: 'order.cancel', orderId: o.id, reason: 'PROVA' }, AFTER);
      s = act(s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER);
      if ((s.pallets ?? []).some(p => p.st !== undefined)) stornate++;
      (skip(k) ? noCheck : check)(s, sent, k, 'dopo «Non parte più»');
      if (rnd() < 0.5) { for (const id of Object.values(ids)) s = act(s, { type: 'lot.block', lotId: id, blocked: 0 }, AFTER); (skip(k) ? noCheck : check)(s, sent, k, 'dopo lo sblocco'); }
    } else if (twist > 0.6) {
      const id = Object.values(ids)[0]; const q = s.lots.find(l => l.id === id)!.quantity;
      if (q > 1) { s = act(s, { type: 'lot.block', lotId: id, blocked: int(1, q - 1) }, AFTER); (skip(k) ? noCheck : check)(s, sent, k, 'dopo il blocco in parte'); }
    }
  }
  // La prova deve passare davvero dai rami nuovi.
  if (ONLY === undefined && RUNS >= 300) assert.ok(ambigue > 10 && recuperate > 10 && stornate > 5, `ambigue ${ambigue}, recuperate ${recuperate}, stornate ${stornate}`);
});

/**
 * Correzione dopo il collaudo s1: sequenze con fino a 16 pedane (oltre il limite di 12 delle combinazioni) e con una
 * seconda uscita dello stesso ordine. Seme fisso 20261219, 300 sequenze. Dopo ogni partenza: proprietà 1 per ogni uscita
 * (pedane partite con l'uscita e ≤ documento e) e 2; alla fine, letta in cella ogni pedana davvero rimasta, proprietà 3 e,
 * senza taglio, tutte le pedane davvero partite risultano partite (proprietà 4, il numero dell'uscita può essere l'altra
 * quando due uscite hanno pedane uguali).
 */
test(`A1 a proprietà, uscite in più volte e oltre 12 pedane: seme ${SEED ?? 20261219}, ${RUNS} sequenze`, () => {
  const rnd = seeded(SEED ?? 20261219); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let oltre12 = 0, doppie = 0, dubbi = 0;
  for (let k = 0; k < RUNS; k++) {
    const A: typeof assert = skip(k) ? NO_ASSERT : assert;
    seq = 0;
    let s = initialState();
    s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
    s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
    const n = int(1, 16); if (n > 12) oltre12++;
    const pallets: CellPallet[] = [];
    for (let i = 0; i < n; i++) {
      const r: [string, number][] = rnd() < 0.2 ? [['L1', SIZES[int(0, 6)]], ['L2', SIZES[int(0, 6)]]] : [[rnd() < 0.7 ? 'L1' : 'L2', SIZES[int(0, 6)]]];
      pallets.push({ c: P(10 + i), s: 'k', r, d: DAY, t: NOW, l: `LA${10 + i}` });
    }
    const sum = (id: string) => pallets.reduce((t, p) => t + p.r.filter(([x]) => x === id).reduce((a, [, c]) => a + c, 0), 0);
    const ids: Record<string, string> = {};
    for (const [name, code] of [['L1', '261201'], ['L2', '261202']]) {
      const q = sum(name);
      if (!q) continue;
      s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code, expiry: '2027-12-01', area: 'Cella PROVA', quantity: q } });
      ids[name] = s.lots.at(-1)!.id;
    }
    for (const p of pallets) p.r = p.r.map(([id, c]) => [ids[id], c]);
    const c = s.customers![0] as { id: string; addresses: { id: string }[] };
    s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: Object.values(ids).map(lotId => ({ lotId, quantity: s.lots.find(l => l.id === lotId)!.quantity })) } });
    const o = s.orders.at(-1)!;
    s = act(s, { type: 'order.prepare', orderId: o.id });
    s = act(s, { type: 'pallet.config', on: true });
    s = { ...s, pallets: pallets.map(p => ({ ...p, o: o.id })) };
    const docs: Map<string, number>[] = []; let cutAny = false;
    const ship = (truth: CellPallet[], at: string, cut: boolean): boolean => {
      const sent = new Map<string, number>();
      for (const p of truth) for (const [id, n2] of p.r) sent.set(id, (sent.get(id) ?? 0) + n2);
      if (cut) { const id = [...sent.keys()][0]; const max = s.lots.find(l => l.id === id)!.quantity; sent.set(id, Math.min(max, Math.max(1, sent.get(id)! + int(-10, 10)))); }
      // Il documento non supera il residuo dell'ordine (dopo un taglio in meno all'uscita 1 il resto è un taglio anche qui).
      for (const [id, n2] of sent) { const max = s.lots.find(l => l.id === id)!.quantity; if (n2 > max) { sent.set(id, max); cut = true; } }
      for (const [id, n2] of sent) if (n2 <= 0) sent.delete(id);
      docs.push(sent); if (cut) cutAny = true;
      s = act(s, { type: 'order.dispatch', orderId: o.id, documentRef: `DDT PROVA ${k}-${docs.length}`, quantities: [...sent].map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: truth.length, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' }, at);
      if ((s.pallets ?? []).some(p => p.q !== undefined)) dubbi++;
      const where = `sequenza ${k}, dopo l'uscita ${docs.length}`;
      A.equal(checkPalletShape(s), undefined, where);
      // Proprietà 1 per ogni uscita. Con un taglio i documenti non corrispondono alle pedane e una divisione per uscita può
      // non esistere (sequenza 160: 186 cartoni partiti in tutto, ma nessuna somma di pedane fa i 45 dell'uscita 2):
      // allora vale sulla somma delle uscite.
      const groups = cutAny ? [docs.map((_, i) => i + 1)] : docs.map((_, i) => [i + 1]);
      for (const es of groups) {
        const gone = new Map<string, number>(); const doc = new Map<string, number>();
        for (const p of s.pallets ?? []) if (p.s === 'x' && p.e !== undefined && es.includes(p.e)) for (const [id, n2] of p.r) gone.set(id, (gone.get(id) ?? 0) + n2);
        for (const e of es) for (const [id, n2] of docs[e - 1]) doc.set(id, (doc.get(id) ?? 0) + n2);
        for (const [id, n2] of gone) A.ok(n2 <= (doc.get(id) ?? 0), `${where}: uscite ${es.join('+')} con ${n2} cartoni sulle pedane, documenti ${doc.get(id) ?? 0}`);
      }
      const issues = palletIssues(s, DAY); const open = openByLot(s);
      for (const lot of s.lots) {
        const on = (s.pallets ?? []).filter(p => p.s === 'c' || p.s === 'n' || p.s === 'k').reduce((t, p) => t + p.r.filter(([id]) => id === lot.id).reduce((a, [, n2]) => a + n2, 0), 0) - (open.get(lot.id) ?? 0);
        if (on !== lot.quantity) A.ok(issues.some(i => i.kind === 'conto' || i.kind === 'fermo'), `${where}: lotto ${lot.code} ${lot.quantity}, pedane ${on}, nessun avviso`);
      }
      return cut;
    };
    const truth1 = pallets.filter(() => rnd() < 0.5); if (!truth1.length) truth1.push(pallets[0]);
    const cut1 = ship(truth1, LATER, rnd() < 0.2);
    let rest = pallets.filter(p => !truth1.includes(p));
    let cut2 = false;
    if (rest.length && rnd() < 0.6) {
      doppie++;
      const truth2 = rest.filter(() => rnd() < 0.6); if (!truth2.length) truth2.push(rest[0]);
      s = act(s, { type: 'order.prepare', orderId: o.id }, AFTER);
      cut2 = ship(truth2, AFTER, rnd() < 0.2);
      rest = rest.filter(p => !truth2.includes(p));
    }
    const later = '2026-12-15T11:00:00.000Z';
    // Come dice il rimedio di «quali sono partite?»: si leggono le pedane rimaste finché nessuna risulta partita o da
    // confermare (una pedana in uscita letta prima può diventare «da confermare» dopo il recupero di un'altra: seq. 226).
    for (let round = 0; round < 3; round++) for (const p of rest) {
      const now = (s.pallets ?? []).find(x => x.c === p.c)!;
      if (now.s === 'c' || (round > 0 && now.s !== 'x' && now.q === undefined)) continue;
      s = read(s, [p.c, `LB${p.c.slice(-2)}`], later).s;
    }
    for (const p of rest) { const x = s.pallets!.find(y => y.c === p.c)!; A.ok(x.s !== 'x' && x.q === undefined, `sequenza ${k}: ${p.c} rimasta in cella risulta ${x.s}${x.q ? ' da confermare' : ''}`); }
    if (!cut1 && !cut2) for (const p of pallets.filter(x => !rest.includes(x))) A.equal(s.pallets!.find(y => y.c === p.c)!.s, 'x', `sequenza ${k}: ${p.c} partita davvero non risulta partita`);
  }
  if (ONLY === undefined && RUNS >= 300) assert.ok(oltre12 > 40 && doppie > 100 && dubbi > 30, `oltre 12 ${oltre12}, doppie ${doppie}, dubbi ${dubbi}`);
});
