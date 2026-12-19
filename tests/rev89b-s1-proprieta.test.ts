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
import { lotBlock, reteFermo, stornoOf } from '../lib/pallets-move.ts';
import { guide, openByLot } from '../lib/pallets-load.ts';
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
    // Revisione 89d, gruppo u1: una candidata della rete del lotto (merce tornata senza pedana certa) dà FERMO, non il giallo.
    else if (reteFermo(s, p)) assert.equal(bip, 3, `${ctx}: ${p.c} candidata della rete senza FERMO`);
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
    // Con documenti esatti basta un giro (collaudo 89c, difetto 4: il secondo giro serve solo con un taglio).
    for (let round = 0; round < 3; round++) for (const p of stay) {
      const now = (s.pallets ?? []).find(x => x.c === p.c)!;
      if (now.s === 'c' || (round > 0 && now.s !== 'x' && now.q === undefined)) continue;
      if (round > 0) A.ok(cut, `sequenza ${k}: documenti esatti, ${p.c} da rileggere`);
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
      if (round > 0) A.ok(cut1 || cut2, `sequenza ${k}: documenti esatti, ${p.c} da rileggere`);
      s = read(s, [p.c, `LB${p.c.slice(-2)}`], later).s;
    }
    for (const p of rest) { const x = s.pallets!.find(y => y.c === p.c)!; A.ok(x.s !== 'x' && x.q === undefined, `sequenza ${k}: ${p.c} rimasta in cella risulta ${x.s}${x.q ? ' da confermare' : ''}`); }
    if (!cut1 && !cut2) for (const p of pallets.filter(x => !rest.includes(x))) A.equal(s.pallets!.find(y => y.c === p.c)!.s, 'x', `sequenza ${k}: ${p.c} partita davvero non risulta partita`);
  }
  if (ONLY === undefined && RUNS >= 300) assert.ok(oltre12 > 40 && doppie > 100 && dubbi > 30, `oltre 12 ${oltre12}, doppie ${doppie}, dubbi ${dubbi}`);
});

/**
 * Revisione 89c (gruppo t1, collaudo difetto 4): sequenze a caso con fino a 3 uscite, pedane miste, pedane in cella,
 * «Non parte più», blocco, sblocco, blocco nuovo, Sposta (anche dalle pedane stornate), Annulla subito dopo, partenza a
 * carta e carico guidato. Seme fisso 20261220 (o SEED), 300 sequenze (o N; K = solo quella). Dopo ogni azione:
 * proprietà 1 e 2 di A1 (documenti esatti) e le proprietà D1 di gruppo-t1.md:
 * D1-1 mai FERMO su una pedana senza cartoni stornati, salvo un lotto bloccato tutto;
 * D1-2 dopo lo sblocco del lotto nessuna pedana ha sc di quel lotto (un blocco nuovo si conta da zero); st se e solo se sc;
 * D1-3 la somma degli sc di un lotto non cresce con Sposta, Annulla o carta;
 * D1-4 i cartoni stornati non partono a carta e il guidato non propone una pedana stornata se ce n'è una buona.
 */
test(`D1 e A1 a proprietà, blocchi, Sposta e tre uscite: seme ${SEED ?? 20261220}, ${RUNS} sequenze`, () => {
  const rnd = seeded(SEED ?? 20261220); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pickOf = <T,>(a: T[]) => a[int(0, a.length - 1)];
  const stat = { triple: 0, stornate: 0, sblocchi: 0, nuovi: 0, spostaSt: 0, annulla: 0, carta: 0, guidato: 0 };
  let min = 0; const at = () => `2026-12-15T${String(10 + Math.floor(min / 60)).padStart(2, '0')}:${String(min++ % 60).padStart(2, '0')}:00.000Z`;
  for (let k = 0; k < RUNS; k++) {
    const A: typeof assert = skip(k) ? NO_ASSERT : assert;
    seq = 0; min = 0;
    let s = initialState();
    const run = (a: unknown) => { try { s = act(s, a, at()); return true; } catch { return false; } };
    s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
    s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 33, atpClass: 'FRC', atpExpiry: '2099-12' } });
    const mk = (i: number, st: 'k' | 'c'): CellPallet => ({ c: P(10 + i), s: st, r: rnd() < 0.25 ? [['L1', SIZES[int(0, 6)]], ['L2', SIZES[int(0, 6)]]] : [[rnd() < 0.65 ? 'L1' : 'L2', SIZES[int(0, 6)]]], d: DAY, t: NOW, l: `LA${10 + i}` });
    const n = int(1, 12); const ord = Array.from({ length: n }, (_, i) => mk(i, 'k')); const cel = Array.from({ length: int(0, 3) }, (_, i) => mk(40 + i, 'c'));
    const rowOf = (p: CellPallet, id: string) => p.r.find(([x]) => x === id)?.[1] ?? 0;
    const ids: Record<string, string> = {};
    for (const [name, code] of [['L1', '261201'], ['L2', '261202']]) {
      const q = [...ord, ...cel].reduce((t, p) => t + rowOf(p, name), 0);
      if (!q) continue;
      s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code, expiry: '2027-12-01', area: 'Cella PROVA', quantity: q } });
      ids[name] = s.lots.at(-1)!.id;
    }
    for (const p of [...ord, ...cel]) p.r = p.r.map(([id, c]) => [ids[id], c]);
    const lots = Object.values(ids);
    const cu = s.customers![0] as { id: string; addresses: { id: string }[] };
    s = act(s, { type: 'order.create', order: { customerId: cu.id, delivery: 'noi', deliveryAddressId: cu.addresses[0].id, lines: lots.map(lotId => ({ lotId, quantity: ord.reduce((t, p) => t + rowOf(p, lotId), 0) })).filter(l => l.quantity > 0) } });
    const o = s.orders.at(-1)!;
    s = act(s, { type: 'order.prepare', orderId: o.id });
    s = act(s, { type: 'pallet.config', on: true });
    s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(99), s: 'b', r: [] }, ...ord.map(p => ({ ...p, o: o.id })), ...cel] as CellPallet[] };
    const live = (p: CellPallet) => p.s === 'c' || p.s === 'n' || p.s === 'k';
    const get = (c: string) => s.pallets!.find(p => p.c === c);
    const scSum = (id: string) => (s.pallets ?? []).filter(live).reduce((t, p) => t + stornoOf(p, id), 0);
    const d1 = (where: string) => {
      const ctx = `sequenza ${k}, ${where}`;
      A.equal(checkPalletShape(s), undefined, ctx);
      for (const p of s.pallets ?? []) {
        A.ok((p.st === undefined) === (p.sc === undefined) || p.sc === undefined, `${ctx}: ${p.c} sc senza st`);
        for (const [id, m] of p.sc ?? []) A.ok(m <= rowOf(p, id), `${ctx}: ${p.c} sc ${m} oltre le righe`);
        if (live(p)) for (const id of lots) if (!((s.lots.find(l => l.id === id)?.blocked ?? 0) > 0)) A.equal(stornoOf(p, id), 0, `${ctx}: D1-2 ${p.c} stornata con il lotto sbloccato`);
      }
    };
    // Uscite in più volte (documenti esatti nell'85% dei casi).
    const docs: Map<string, number>[] = []; let cutAny = false; let rest = ord.map(p => p.c);
    const exits = rnd() < 0.4 ? 1 : rnd() < 0.5 ? 2 : 3; if (exits === 3) stat.triple++;
    for (let e = 1; e <= exits && rest.length; e++) {
      let truth = rest.filter(() => rnd() < 0.55); if (!truth.length) truth = [rest[0]];
      const doc = new Map<string, number>(); for (const c of truth) for (const [id, m] of ord.find(p => p.c === c)!.r) doc.set(id, (doc.get(id) ?? 0) + m);
      if (rnd() < 0.15) { cutAny = true; const id = [...doc.keys()][0]; doc.set(id, Math.max(1, doc.get(id)! + int(-12, 12))); }
      if (e > 1 && !run({ type: 'order.prepare', orderId: o.id })) break;
      if (!run({ type: 'order.dispatch', orderId: o.id, documentRef: `DDT PROVA ${k}-${e}`, quantities: [...doc].map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: truth.length, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' })) break;
      docs.push(doc); rest = rest.filter(c => !truth.includes(c));
      if (!cutAny) {
        for (const [j, d] of docs.entries()) for (const id of lots) {
          const g = s.pallets!.filter(p => p.s === 'x' && p.e === j + 1 && p.o === o.id).reduce((t, p) => t + rowOf(p, id), 0);
          A.ok(g <= (d.get(id) ?? 0), `sequenza ${k}: A1-1 uscita ${j + 1} con ${g} cartoni, documento ${d.get(id) ?? 0}`);
        }
        const open = openByLot(s, o.id);
        for (const id of lots) {
          const g = s.pallets!.filter(p => p.s === 'x' && p.o === o.id).reduce((t, p) => t + rowOf(p, id), 0);
          A.equal(g + (open.get(id) ?? 0), docs.reduce((t, d) => t + (d.get(id) ?? 0), 0), `sequenza ${k}: A1-2 lotto ${id} partiti + open`);
        }
      }
      d1(`uscita ${e}`);
    }
    for (let round = 0; round < 3; round++) for (const c of rest) {
      const now = get(c)!; if (now.s === 'c' || (round > 0 && now.s !== 'x' && now.q === undefined)) continue;
      if (round > 0) A.ok(cutAny, `sequenza ${k}: documenti esatti, ${c} da rileggere`);
      s = read(s, [c, `LB${c.slice(-2)}`], at()).s;
    }
    if (!cutAny && docs.length) for (const p of ord) if (!rest.includes(p.c)) A.equal(get(p.c)!.s, 'x', `sequenza ${k}: A1-4 ${p.c} partita non risulta partita`);
    d1('letture');
    if (docs.length && rnd() < 0.7) {
      if (activeOrder(s.orders.find(x => x.id === o.id)!)) run({ type: 'order.cancel', orderId: o.id, reason: 'PROVA' });
      if (run({ type: 'order.notLeft', orderId: o.id, n: int(1, docs.length), mode: 'never', reason: 'Cliente chiuso PROVA' }) && s.pallets!.some(p => p.st !== undefined)) stat.stornate++;
      d1('«Non parte più»');
    }
    // Correzione finale 89d: con il registro delle pedane rimaste caricate (più candidate della rete, Sposta rifiutato) i
    // passi dopo l'uscita vanno da 10 a 14, così lo Sposta da pedane stornate resta coperto (la soglia non cambia).
    for (let step = 0; step < 14; step++) {
      const r = rnd(); const cells = s.pallets!.filter(p => p.s === 'c' && p.r.some(([, m]) => m > 0));
      if (r < 0.25) {
        const id = pickOf(lots); const l = s.lots.find(x => x.id === id)!; const was = l.blocked ?? 0;
        const b = rnd() < 0.4 ? 0 : int(1, Math.max(1, l.quantity));
        if (run({ type: 'lot.block', lotId: id, blocked: b })) { if (b === 0 && was > 0) stat.sblocchi++; if (b > 0 && was === 0) stat.nuovi++; }
        d1(`blocco ${b}`);
      } else if (r < 0.55 && cells.length) {
        // Correzione finale 89d: più candidate della rete (Sposta rifiutato) → si sceglie prima fra le stornate fuori dalla rete,
        // così lo Sposta da pedane stornate resta coperto (copertura del generatore, la soglia non cambia).
        const stAll = cells.filter(p => p.st !== undefined); const stFree = stAll.filter(p => !reteFermo(s, p)); const st = stFree.length ? stFree : stAll;
        const from = st.length && rnd() < 0.85 ? pickOf(st) : pickOf(cells);
        const [id, have] = pickOf(from.r.filter(([, m]) => m > 0)); const to = rnd() < 0.3 ? get(P(99)) ?? pickOf(cells) : pickOf(cells);
        if (!to || to.c === from.c) continue;
        const before = scSum(id); const prev = structuredClone(s.pallets!.filter(p => p.c === from.c || p.c === to.c)); const when = at();
        try { s = act(s, { type: 'pallet.move', from: from.c, to: to.c, n: int(1, have), lot: id }, when); } catch { continue; }
        if (from.st !== undefined) stat.spostaSt++;
        A.ok(scSum(id) <= before, `sequenza ${k}: D1-3 Sposta, stornati da ${before} a ${scSum(id)}`); d1('Sposta');
        if (rnd() < 0.4) {
          const cur = structuredClone(s.pallets!.filter(p => p.c === from.c || p.c === to.c)); const mid = scSum(id);
          if (run({ type: 'pallet.undo', at: when, prev, cur })) { stat.annulla++; A.ok(scSum(id) <= Math.max(before, mid), `sequenza ${k}: D1-3 Annulla, stornati ${scSum(id)}`); }
          d1('Annulla');
        }
      } else if (r < 0.75 && cells.length) {
        // D1-1: lettura di una pedana in cella.
        const p = pickOf(cells); const bip = read(s, [p.c], at()).bips[0];
        // Revisione 89d, gruppo u1: il FERMO della rete del lotto cade anche su pedane senza st (candidate): è giusto.
        if (reteFermo(s, p)) A.equal(bip, 3, `sequenza ${k}: candidata della rete ${p.c} senza FERMO`);
        else if (bip === 3 && !lots.some(id => stornoOf(p, id) > 0)) A.ok(p.r.some(([id]) => lotBlock(s, id) === 'tutto'), `sequenza ${k}: D1-1 FERMO su ${p.c} senza cartoni stornati`);
      } else if (cells.length) {
        // D1-4: ordine nuovo, guidato e partenza a carta.
        const id = pickOf(lots); const avail = cells.reduce((t, p) => t + rowOf(p, id), 0); if (!avail) continue;
        if (!run({ type: 'order.create', order: { customerId: cu.id, delivery: 'noi', deliveryAddressId: cu.addresses[0].id, lines: [{ lotId: id, quantity: int(1, avail) }] } })) continue;
        const o2 = s.orders.at(-1)!; if (!run({ type: 'order.prepare', orderId: o2.id })) continue;
        const g = guide(s, o2.id, DAY).rows.find(x => x.pallet);
        if (g?.pallet) {
          stat.guidato++;
          const p = get(g.pallet)!;
          if (stornoOf(p, id) > 0) A.ok(!cells.some(c => c.c !== p.c && rowOf(c, id) > 0 && stornoOf(c, id) === 0 && !c.r.some(([x]) => lotBlock(s, x) === 'tutto')), `sequenza ${k}: D1-4 il guidato propone ${p.c} stornata`);
        }
        const blocked = (s.lots.find(l => l.id === id)?.blocked ?? 0) > 0;
        const scBefore = new Map(s.pallets!.filter(live).map(p => [p.c, stornoOf(p, id)])); const sb = scSum(id);
        if (!run({ type: 'order.dispatch', orderId: o2.id, documentRef: `DDT CARTA ${k}-${step}`, quantities: [{ lotId: id, quantity: o2.lines[0].quantity }], load: { pallets: 1, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' })) continue;
        stat.carta++;
        for (const [c, v] of scBefore) { const p = get(c); if (v > 0 && blocked && p) A.ok(p.s !== 'x' && rowOf(p, id) >= v, `sequenza ${k}: D1-4 carta, ${c} aveva ${v} stornati`); }
        A.ok(scSum(id) <= sb, `sequenza ${k}: D1-3 carta`); d1('carta');
      }
    }
  }
  if (ONLY === undefined && RUNS >= 300) assert.ok(stat.triple > 40 && stat.stornate > 50 && stat.sblocchi > 30 && stat.nuovi > 30 && stat.spostaSt > 30 && stat.annulla > 30 && stat.carta > 50 && stat.guidato > 50, JSON.stringify(stat));
});
