/**
 * Richiesta di Teo del 18/12/2026: sulla Linea il lotto di base resta quello di oggi (o «Continua il lotto del …»),
 * ma chiunque avvii la lavorazione lo può scrivere a mano. Regole provate qui (tabella dei casi dell'architetto):
 * data vera AAMMGG, non futura, non più vecchia di 365 giorni, scadenza non passata; un lotto già esistente per
 * l'articolo tiene la sua scadenza; il lotto scritto vale anche se oggi l'articolo ha già un lotto (interruttore
 * MANUAL_LOT_OVER_TODAY, da confermare da Teo); il registro dice chi l'ha scritto, quando e qual era il proposto.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, addDays, applyAction, initialState, lotHeldText, MANUAL_LOT_MAX_DAYS, MANUAL_LOT_OVER_TODAY, MANUAL_LOT_WARN_DAYS, manualLotCheck, manualLotStartText, officeLotProblem, officeTodayLotHeld, continuableLot, officeStartLot, previousLotFor, productionExpiry, productionLot, proposedLot, type Action, type Context, type LabelTemplate, type State } from '../lib/domain.ts';
// Il ponte si legge soltanto: la stessa funzione che compone l'etichetta sul PC del reparto.
import { composeLabel } from '../bridge/core/zpl.mjs';

let seq = 0;
const TODAY = '2026-12-18';
const at = (day: string, hour = 8) => `${day}T${String(hour - 1).padStart(2, '0')}:00:00.000Z`; // ora di Roma in inverno = UTC+1
const act = (s: State, a: Action, now: string, extra: Context = {}) => applyAction(s, a, { now, id: () => 'id-' + (++seq), ...extra });
const product = (code: string, months?: number) => ({ type: 'product.add', product: { code, name: `Articolo PROVA ${code}`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...(months ? { shelfLifeMonths: months } : {}) } }) as Action;
// Area di carico impostata: alla chiusura i cartoni entrano nel lotto della lavorazione.
const base = () => act(act(act(initialState(), product('C1'), at('2026-11-02')), product('C6', 6), at('2026-11-02')), { type: 'settings.update', settings: { productionArea: 'Area A' } }, at('2026-11-02'));
const pid = (s: State, code = 'C1') => s.products.find(p => p.code === code)!.id;
type Start = Partial<Extract<Action, { type: 'production.start' }>>;
const start = (s: State, day = TODAY, extra: Start = {}, hour = 8, ctx: Context = {}) =>
  act(s, { type: 'production.start', code: 'C1', operator: 'Operatore PROVA', ident: 'I-PROVA', ...extra }, at(day, hour), ctx);
const close = (s: State, day = TODAY, hour = 12) => {
  const run = activeSession(s)!;
  if (run.source === 'manual' && run.cartons === 0) s = act(s, { type: 'production.count', sessionId: run.id, cartons: 3 }, at(day, hour));
  return act(s, { type: 'production.close', sessionId: run.id }, at(day, hour));
};
const lastAudit = (s: State) => s.audit.at(-1)!;

test('casi 1, 2, 9: senza lotto scritto, o con il lotto proposto, tutto come prima e nessun segno', () => {
  const s1 = start(base());
  assert.deepEqual([activeSession(s1)!.lotCode, activeSession(s1)!.expiry, activeSession(s1)!.manualLot], ['261218', '2027-12-18', undefined]);
  assert.doesNotMatch(lastAudit(s1).detail, /scritto a mano/);
  const yesterday = close(start(base(), '2026-12-17'), '2026-12-17');
  const s2 = start(yesterday);
  assert.equal(activeSession(s2)!.lotCode, '261218', 'Continua non scelto: lotto di oggi');
  const s9 = start(base(), TODAY, { lotCode: '261218' });
  assert.deepEqual([activeSession(s9)!.lotCode, activeSession(s9)!.expiry, activeSession(s9)!.manualLot], ['261218', '2027-12-18', undefined]);
  assert.equal(proposedLot(base(), pid(base()), TODAY), '261218');
});

test('caso 3: «Continua il lotto» resta uguale', () => {
  const s = start(close(start(base(), '2026-12-17'), '2026-12-17'), TODAY, { continueLot: true });
  const run = activeSession(s)!;
  assert.deepEqual([run.lotCode, run.expiry, run.continuedFrom?.day, run.manualLot], ['261217', '2027-12-17', '2026-12-17', undefined]);
});

test('caso 6: lotto scritto a mano nuovo → scadenza dalla sua data, segno nella lavorazione e registro con chi e quando', () => {
  const s = start(base(), TODAY, { lotCode: ' 261215 ' }, 9);
  const run = activeSession(s)!;
  assert.deepEqual([run.lotCode, run.expiry, run.manualLot], ['261215', '2027-12-15', { proposed: '261218' }]);
  const a = lastAudit(s);
  assert.match(a.detail, /lotto 261215 scritto a mano \(proposto 261218\), scadenza 2027-12-15/);
  assert.match(a.detail, /Operatore PROVA/, 'chi: l’operatore scritto');
  assert.equal(a.at, at(TODAY, 9), 'quando: l’ora del registro');
  assert.equal(run.startedAt, at(TODAY, 9));
});

test('caso 7: lotto scritto già esistente → sua scadenza e alla chiusura i cartoni entrano nello stesso lotto', () => {
  let s = close(start(base(), '2026-12-17'), '2026-12-17');
  const before = s.lots.find(l => l.code === '261217')!;
  s = close(start(s, TODAY, { lotCode: '261217' }));
  const lots = s.lots.filter(l => l.productId === pid(s) && l.code === '261217');
  assert.equal(lots.length, 1, 'un solo lotto 261217');
  assert.equal(lots[0].id, before.id);
  assert.equal(lots[0].quantity, before.quantity + 3);
  assert.equal(s.sessions.at(-1)!.expiry, '2027-12-17');
});

test('caso 8: lotto in magazzino con una scadenza diversa dal calcolo → si usa la sua (prima: rifiuto)', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261210', expiry: '2027-06-30', area: 'Area A', quantity: 4 } }, at(TODAY, 7));
  const check = manualLotCheck(s, pid(s), '261210', TODAY);
  assert.deepEqual(check, { lotCode: '261210', day: '2026-12-10', expiry: '2027-06-30', existing: true, ageDays: 8 });
  s = start(s, TODAY, { lotCode: '261210' });
  assert.equal(activeSession(s)!.expiry, '2027-06-30');
});

test('casi 10, 11, 13, 14, 15: data futura, non valida, troppo vecchia, scaduta', () => {
  const s = base();
  const err = (code: string, product = 'C1') => { const r = manualLotCheck(s, pid(s, product), code, TODAY); return 'error' in r ? r.error : ''; };
  assert.equal(err('261219'), 'Il lotto 261219 è una data futura (19/12/2026): il lotto non può essere dopo oggi.');
  assert.throws(() => start(s, TODAY, { lotCode: '261219' }), /data futura \(19\/12\/2026\)/);
  for (const bad of ['261232', '261302', '26121A', '2612', '2612189']) {
    assert.equal(err(bad), 'Il lotto deve essere la data di produzione, 6 cifre: AAMMGG, es. 261127.', bad);
    assert.throws(() => start(s, TODAY, { lotCode: bad }), /AAMMGG/, bad);
  }
  assert.equal(err('251217'), 'Il lotto 251217 è del 17/12/2025, più di 365 giorni fa: scrivi un lotto più recente.');
  assert.throws(() => start(s, TODAY, { lotCode: '251217' }), /più di 365 giorni fa/);
  const edge = start(s, TODAY, { lotCode: '251218' });
  assert.deepEqual([activeSession(edge)!.lotCode, activeSession(edge)!.expiry], ['251218', '2026-12-18'], '365 giorni esatti: ammesso, scade oggi');
  assert.equal(err('260617', 'C6'), 'Con il lotto 260617 la scadenza sarebbe il 17/12/2026, già passata: scrivi un lotto più recente.');
  assert.throws(() => start(s, TODAY, { code: 'C6', lotCode: '260617' }), /già passata/);
  assert.equal(err('260618', 'C6'), '', 'C6 del 18/06: scade oggi, ammesso');
});

test('lotto esistente già scaduto: messaggio suo', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '260901', expiry: '2026-12-01', area: 'Area A', quantity: 2 } }, at('2026-11-20'));
  const r = manualLotCheck(s, pid(s), '260901', TODAY);
  assert.deepEqual(r, { error: 'Il lotto 260901 di questo articolo è scaduto il 01/12/2026: scrivi un altro lotto.' });
  assert.throws(() => start(s, TODAY, { lotCode: '260901' }), /scaduto il 01\/12\/2026/);
});

test('casi 16, 17: lotto scritto anche se oggi l’articolo ha già un lotto; dopo si propone di nuovo il lotto del giorno', () => {
  assert.equal(MANUAL_LOT_OVER_TODAY, true, 'scelta proposta nella PR, da confermare da Teo');
  let s = close(start(base()));
  s = start(s, TODAY, { lotCode: '261217' }, 13);
  assert.deepEqual([activeSession(s)!.lotCode, activeSession(s)!.manualLot], ['261217', { proposed: '261218' }]);
  assert.match(lastAudit(s).detail, /scritto a mano \(proposto 261218\)/);
  s = close(s, TODAY, 14);
  assert.equal(proposedLot(s, pid(s), TODAY), '261218', 'il lotto scritto a mano non diventa la proposta (collaudo, difetto 1)');
  s = start(s, TODAY, {}, 15);
  assert.deepEqual([activeSession(s)!.lotCode, activeSession(s)!.manualLot], ['261218', undefined]);
});

// Difetti del collaudo e della simulazione breve della PR #91 (18/12/2026). Solo dati PROVA.
test('caso 23: un lotto scritto a mano non passa al turno dopo né al giorno dopo', () => {
  // G3: Luca scrive 261123 per errore (primo avvio del giorno), Sara alle 14 non tocca niente.
  let s = close(start(base(), '2026-11-23'), '2026-11-23');
  s = close(start(s, '2026-12-23', { lotCode: '261123' }, 6), '2026-12-23', 10);
  assert.equal(proposedLot(s, pid(s), '2026-12-23'), '261223');
  s = start(s, '2026-12-23', {}, 14);
  assert.deepEqual([activeSession(s)!.lotCode, activeSession(s)!.expiry, activeSession(s)!.manualLot], ['261223', '2027-12-23', undefined]);
  // Notte: dopo un lotto a mano il turno delle 07:00 del giorno dopo riceve il lotto del giorno.
  let n = close(start(base(), '2026-12-21', {}, 6), '2026-12-21', 7);
  n = close(start(n, '2026-12-21', { lotCode: '261218' }, 14), '2026-12-21', 18);
  assert.equal(proposedLot(n, pid(n), '2026-12-22'), '261222');
  n = close(start(n, '2026-12-22', { lotCode: '261221' }, 1), '2026-12-22', 2);
  assert.equal(proposedLot(n, pid(n), '2026-12-22'), '261222', 'dopo mezzanotte il lotto a mano di Paolo non è la base');
  assert.deepEqual([activeSession(start(n, '2026-12-22', {}, 7))!.lotCode], ['261222']);
});

test('caso 24: «Continua» propone l’ultimo lotto normale del giorno prima, mai un lotto scritto a mano', () => {
  let s = close(start(base(), '2026-12-21', {}, 6), '2026-12-21', 7);
  s = close(start(s, '2026-12-21', { lotCode: '261218' }, 14), '2026-12-21', 18);
  assert.deepEqual(previousLotFor(s, pid(s), '2026-12-22'), { day: '2026-12-21', lotCode: '261221', expiry: '2027-12-21', sessionId: s.sessions[0].id });
  // Se il giorno prima c'è solo un lotto a mano, «Continua» guarda il giorno normale prima ancora.
  let t = close(start(base(), '2026-12-19', {}, 6), '2026-12-19', 7);
  t = close(start(t, '2026-12-21', { lotCode: '261215' }, 6), '2026-12-21', 7);
  assert.equal(previousLotFor(t, pid(t), '2026-12-22')?.lotCode, '261219');
  assert.equal(activeSession(start(t, '2026-12-22', { continueLot: true }))!.lotCode, '261219');
});

test('caso 25: un lotto FERMO (bloccato o reso) non si scrive a mano e non si continua', () => {
  let s = close(start(base(), '2026-11-27'), '2026-11-27');
  const lot = s.lots.find(l => l.code === '261127')!;
  s = act(s, { type: 'lot.block', lotId: lot.id, blocked: 1 }, at('2026-11-30'));
  assert.deepEqual(manualLotCheck(s, pid(s), '261127', '2026-12-01'), { error: lotHeldText('261127') });
  assert.throws(() => start(s, '2026-12-01', { lotCode: '261127' }), /FERMO/);
  assert.throws(() => start(s, '2026-11-30', { continueLot: true }), /FERMO/);
  assert.equal(activeSession(start(s, '2026-11-30'))!.lotCode, '261130', 'chi non tocca niente avvia con il lotto del giorno');
  // Reso in quarantena dello stesso articolo: anche quello è FERMO.
  const b = base();
  const r = act(b, { type: 'lot.return', lot: { productId: pid(b), code: '261201', expiry: '2027-12-01', area: 'Area A', quantity: 2 }, reason: 'Reso PROVA', reference: 'DDT PROVA 1' }, at('2026-12-10'));
  assert.match((manualLotCheck(r, pid(r), '261201', TODAY) as { error: string }).error, /FERMO/);
  // Sbloccato: si può di nuovo.
  s = act(s, { type: 'lot.block', lotId: lot.id, blocked: 0 }, at('2026-12-01'));
  assert.equal((manualLotCheck(s, pid(s), '261127', '2026-12-01') as { lotCode: string }).lotCode, '261127');
});

test('caso 26: niente secondo tocco; lotto nuovo con più di 7 giorni → data a parole sul pulsante di avvio', () => {
  const s = base();
  const check = (code: string, today: string, st: State = s) => manualLotCheck(st, pid(st), code, today) as Exclude<ReturnType<typeof manualLotCheck>, { error: string }>;
  const age = (code: string, today: string) => check(code, today).ageDays;
  assert.equal(MANUAL_LOT_WARN_DAYS, 7);
  assert.equal(age('261123', '2026-12-23'), 30, '261123 invece di 261223: un mese fa');
  assert.equal(age('261216', '2026-12-23'), 7);
  assert.equal(age('260329', '2026-03-30'), 1, 'cambio dell’ora legale');
  // Pulsante di avvio: la data a parole solo per un lotto nuovo con più di 7 giorni (anno solo se diverso da oggi).
  assert.equal(manualLotStartText(check('261123', '2026-12-23'), '2026-12-23'), 'Avvia produzione con il lotto 261123 · 23 novembre');
  assert.equal(manualLotStartText(check('261215', '2026-12-23'), '2026-12-23'), 'Avvia produzione con il lotto 261215 · 15 dicembre', '8 giorni');
  assert.equal(manualLotStartText(check('261216', '2026-12-23'), '2026-12-23'), 'Avvia produzione con il lotto 261216', '7 giorni: niente data');
  assert.equal(manualLotStartText(check('251224', '2026-12-23'), '2026-12-23'), 'Avvia produzione con il lotto 251224 · 24 dicembre 2025');
  // Il server accetta un lotto nuovo vecchio senza nessuna conferma (nessun campo in più nell'avvio).
  assert.equal(activeSession(start(s, '2026-12-23', { lotCode: '261123' }))!.lotCode, '261123');
  // Lotto GIÀ ESISTENTE e valido con più di 7 giorni: si accetta e basta, niente data sul pulsante.
  let old = close(start(base(), '2026-11-20'), '2026-11-20');
  const known = check('261120', TODAY, old);
  assert.deepEqual([known.existing, known.ageDays], [true, 28]);
  assert.equal(manualLotStartText(known, TODAY), 'Avvia produzione con il lotto 261120');
  old = start(old, TODAY, { lotCode: '261120' });
  assert.deepEqual([activeSession(old)!.lotCode, activeSession(old)!.expiry], ['261120', '2027-11-20']);
  // Lotto oltre la durata dell'articolo (scadenza passata) o FERMO: rifiutato con un messaggio chiaro, come prima.
  assert.match((manualLotCheck(s, pid(s, 'C6'), '260601', TODAY) as { error: string }).error, /scadenza sarebbe il 01\/12\/2026, già passata/);
});

test('caso 8 nella finestra dell’ufficio: lotto in magazzino con un’altra scadenza → riquadro e anteprima con la sua', () => {
  let s = base();
  // Entrata: lotto 261210 già in magazzino con scadenza 10/06/2027, articolo a 12 mesi.
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261210', expiry: '2027-06-10', area: 'Area A', quantity: 4 } }, at(TODAY, 7));
  const shown = officeStartLot(s, pid(s), '261210', false, TODAY);
  assert.deepEqual(shown, { lotCode: '261210', expiry: '2027-06-10', manual: true, existing: true });
  // Uscita: è la stessa scadenza che usa il server all'avvio.
  const ran = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore PROVA', ident: 'I-PROVA', lotCode: '261210' }, at(TODAY, 8));
  assert.equal(activeSession(ran)!.expiry, shown.expiry);
  // Lotto nuovo 261210 (niente in magazzino): data del lotto + 12 mesi.
  const fresh = base();
  assert.deepEqual(officeStartLot(fresh, pid(fresh), '261210', false, TODAY), { lotCode: '261210', expiry: '2027-12-10', manual: true, existing: false });
  // Senza lotto scritto: invariato (lotto di oggi, oggi + 12 mesi; con «Continua» il lotto continuato).
  assert.deepEqual(officeStartLot(s, pid(s), '', false, TODAY), { lotCode: '261218', expiry: '2027-12-18', manual: false, existing: false });
  const yesterday = close(start(base(), '2026-12-17'), '2026-12-17');
  assert.deepEqual(officeStartLot(yesterday, pid(yesterday), '', true, TODAY), { lotCode: '261217', expiry: '2027-12-17', manual: false, existing: true });
});

test('casi 18, 19: con «Continua» non si scrive un altro lotto; a lavorazione aperta il lotto non cambia', () => {
  const prev = close(start(base(), '2026-12-17'), '2026-12-17');
  assert.throws(() => start(prev, TODAY, { continueLot: true, lotCode: '261215' }), /lotto continuato/);
  let s = start(base(), TODAY, { counting: 'manual' });
  assert.throws(() => start(s, TODAY, { lotCode: '261215' }, 9), /Chiudi e salva la lavorazione attiva/);
  const id = activeSession(s)!.id;
  s = act(s, { type: 'production.count', sessionId: id, cartons: 2 }, at(TODAY, 9));
  s = act(s, { type: 'production.ident', sessionId: id, ident: 'I-2' }, at(TODAY, 10));
  assert.equal(activeSession(s)!.lotCode, '261218');
  s = act(s, { type: 'production.close', sessionId: id }, at(TODAY, 11));
  assert.equal(s.sessions.find(x => x.id === id)!.lotCode, '261218');
});

test('casi 21, 22: finestra dell’ufficio con scadenza scritta, e stesso limite nel passato', () => {
  let s = close(start(base(), '2026-12-17'), '2026-12-17');
  assert.throws(() => start(s, TODAY, { lotCode: '261217', expiry: '2027-12-31' }), /esiste già con scadenza 2027-12-17/);
  s = start(base(), TODAY, { lotCode: '261215', expiry: '2027-12-31' });
  assert.deepEqual([activeSession(s)!.lotCode, activeSession(s)!.expiry], ['261215', '2027-12-31'], 'scadenza scritta: vale sopra il calcolo');
  assert.throws(() => start(base(), TODAY, { lotCode: '251101', expiry: '2027-12-31' }), /più di 365 giorni fa/);
  assert.throws(() => start(base(), TODAY, { lotCode: '261215', expiry: '2026-12-01' }), /non può essere passata/);
});

const ZPL = ['^XA', '^MMT', '^PW1181', '^LL945', '^LS0',
  '^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27',
  '^SLS,5^SO2,0,0,1,0,0,0',
  '^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27',
  '^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27',
  '^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27',
  '^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27',
  '^BY8,2,193^FT848,250^BEI,,Y,N^FH\\^FD8000000000017^FS',
  '^PQ1,0,1,Y^XZ'].join('\r\n');
const catalog: LabelTemplate[] = [{ id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64), nlblSha256: 'b'.repeat(64) }];

test('caso 20: etichetta automatica con il lotto scritto, fino allo ZPL composto', () => {
  let s = act(base(), { type: 'labels.import', labels: catalog }, at(TODAY, 7));
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } }, at(TODAY, 7));
  s = start(s, TODAY, { lotCode: '261217', counting: 'device', ident: '63/1' }, 8, { devicesEnabled: true });
  const run = activeSession(s)!;
  assert.equal(run.label!.auto, true);
  assert.deepEqual([run.label!.lotText, run.label!.expiryText], ['261217', '17/12/2027']);
  assert.equal(run.label!.jobs.length, 1, 'invio «avvio» preparato per il ponte');
  const zpl = composeLabel(ZPL, { lotText: run.label!.lotText, expiryText: run.label!.expiryText, ident: run.label!.ident });
  assert.match(zpl, /\^FD261217\^FS/);
  assert.match(zpl, /\^FD17\/12\/2027\^FS/);
  assert.doesNotMatch(zpl, /260414/);
});

// Proprietà con dati casuali (seme fisso, 400 casi): ogni lotto accettato è una data vera, non futura, entro 365
// giorni, con scadenza non passata; lotto della lavorazione = lotto dell'etichetta = lotto caricato; per lo stesso
// articolo un codice ha una sola scadenza; un lotto diverso dal proposto lascia il segno nella lavorazione e nel registro.
test('proprietà: 400 avvii casuali con seme fisso', () => {
  let seed = 20261218;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  let accepted = 0, refused = 0;
  for (let i = 0; i < 400; i++) {
    const today = addDays('2026-06-01', rnd(400));
    let s = base();
    // Storia casuale: una lavorazione il giorno prima o oggi stesso, oppure niente.
    const history = rnd(3);
    if (history) { const d = history === 1 ? addDays(today, -1) : today; s = close(start(s, d, {}, 8), d, 9); }
    const offset = rnd(4) === 0 ? 0 : rnd(500) - 30;
    const code = rnd(10) === 0 ? ['', '2612', '261299', 'ABCDEF'][rnd(4)] : productionLot(addDays(today, -offset));
    const product = rnd(2) ? 'C1' : 'C6';
    const proposed = proposedLot(s, pid(s, product), today);
    let after: State;
    try { after = start(s, today, { code: product, ...(code ? { lotCode: code } : {}) }, 10); } catch (e) {
      refused++;
      const check = manualLotCheck(s, pid(s, product), code, today);
      assert.ok(code && 'error' in check && (e as Error).message === check.error, `caso ${i}: rifiuto = messaggio di manualLotCheck (${code})`);
      continue;
    }
    accepted++;
    const run = activeSession(after)!;
    const day = `20${run.lotCode.slice(0, 2)}-${run.lotCode.slice(2, 4)}-${run.lotCode.slice(4, 6)}`;
    assert.ok(day <= today && day >= addDays(today, -MANUAL_LOT_MAX_DAYS), `caso ${i}: data del lotto ${run.lotCode}`);
    assert.ok(run.expiry >= today, `caso ${i}: scadenza non passata`);
    const same = after.sessions.filter(x => x.productId === run.productId && x.lotCode === run.lotCode);
    assert.equal(new Set(same.map(x => x.expiry)).size, 1, `caso ${i}: un codice, una scadenza`);
    if (code && code !== proposed) {
      assert.deepEqual(run.manualLot, { proposed }, `caso ${i}: segno del lotto scritto`);
      assert.match(lastAudit(after).detail, new RegExp(`lotto ${code} scritto a mano \\(proposto ${proposed}\\)`));
    } else {
      assert.equal(run.manualLot, undefined, `caso ${i}: nessun segno`);
      assert.equal(run.lotCode, proposed);
    }
    if (!code) assert.equal(run.expiry, history === 2 && product === 'C1' ? s.sessions[0].expiry : productionExpiry(today, product === 'C6' ? 6 : 12));
    const closed = close(after, today, 11);
    const loaded = closed.lots.find(l => l.id === closed.sessions.find(x => x.id === run.id)!.loadedLotId);
    assert.deepEqual([loaded?.code, loaded?.expiry], [run.lotCode, run.expiry], `caso ${i}: carico nel lotto della lavorazione`);
  }
  assert.ok(accepted > 150 && refused > 50, `casi misti: ${accepted} accettati, ${refused} rifiutati`);
});

// Ritocchi dopo la revisione del PC del reparto (18/12/2026), tabella dei casi in Squadra/lavori/linea-lotto-ritocchi.
const LAB: Context = { role: 'laboratorio' };
const OFFICE: Context = { role: 'amministrazione' };
const refused = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: Error) => re.test(e.message));

test('R1 casi 1-8, 15: dalla Linea la scadenza scritta vale solo se è quella calcolata o quella del lotto esistente', () => {
  const s0 = base();
  assert.equal(activeSession(start(s0, TODAY, { lotCode: '261215' }, 8, LAB))!.expiry, '2027-12-15', 'caso 1');
  assert.equal(activeSession(start(s0, TODAY, { lotCode: '261215', expiry: '2027-12-15' }, 8, LAB))!.expiry, '2027-12-15', 'caso 2');
  refused(() => start(s0, TODAY, { lotCode: '261215', expiry: '2028-06-30' }, 8, LAB), /Dalla Linea la scadenza del lotto 261215 è il 15\/12\/2027/);
  const today = close(start(s0), TODAY, 9);
  refused(() => start(today, TODAY, { lotCode: '261215', expiry: '2028-06-30' }, 10, LAB), /Dalla Linea la scadenza del lotto 261215 è il 15\/12\/2027/);
  // lotto già esistente (chiuso il 15/12 con scadenza scritta dall'ufficio)
  const old = close(start(s0, '2026-12-15', { expiry: '2027-10-01' }, 8, OFFICE), '2026-12-15');
  assert.equal(activeSession(start(old, TODAY, { lotCode: '261215', expiry: '2027-10-01' }, 8, LAB))!.expiry, '2027-10-01', 'caso 5');
  refused(() => start(old, TODAY, { lotCode: '261215', expiry: '2027-12-15' }, 8, LAB), /2027-10-01|01\/10\/2027/);
  assert.equal(activeSession(start(s0, TODAY, { expiry: '2027-12-18' }, 8, LAB))!.expiry, '2027-12-18', 'caso 8');
  refused(() => start(s0, TODAY, { lotCode: '261219', expiry: '2027-12-19' }, 8, LAB), /data futura/);
});

test('R1 casi 9-14: l’ufficio tiene la «Scadenza diversa», ma non sopra il lotto di oggi', () => {
  const s0 = base();
  assert.equal(activeSession(start(s0, TODAY, { lotCode: '261215', expiry: '2028-06-30' }, 8, OFFICE))!.expiry, '2028-06-30', 'caso 9');
  assert.equal(activeSession(start(s0, TODAY, { lotCode: '261215', expiry: '2028-06-30' }))!.expiry, '2028-06-30', 'caso 14: senza ruolo come l’ufficio');
  const today = close(start(s0), TODAY, 9);
  refused(() => start(today, TODAY, { lotCode: '261215', expiry: '2028-06-30' }, 10, OFFICE), /Oggi C1 ha già il lotto 261218.*scadenza diversa non vale/);
  assert.equal(activeSession(start(today, TODAY, { lotCode: '261215', expiry: '2027-12-15' }, 10, OFFICE))!.expiry, '2027-12-15', 'caso 10 con la scadenza calcolata');
  assert.equal(activeSession(start(today, TODAY, { lotCode: '261215' }, 10, OFFICE))!.expiry, '2027-12-15', 'caso 11');
  const old = close(start(s0, '2026-12-15', { expiry: '2027-10-01' }, 8, OFFICE), '2026-12-15');
  refused(() => start(old, TODAY, { lotCode: '261215', expiry: '2027-11-01' }, 8, OFFICE), /esiste già con scadenza 2027-10-01/);
  refused(() => start(s0, TODAY, { lotCode: '261215', expiry: '2026-12-01' }, 8, OFFICE), /non può essere passata/);
  // stesso lotto di oggi con un'altra scadenza: il messaggio di prima
  refused(() => start(today, TODAY, { lotCode: '261218', expiry: '2028-01-01' }, 10, OFFICE), /senza scriverne un altro si usa questo/);
});

test('R6: problema del «Lotto diverso» nella finestra dell’ufficio, prima di Salva', () => {
  const s0 = base(); const id = pid(s0);
  assert.equal(officeLotProblem(s0, id, '', TODAY), undefined);
  // Verificatore della PR #92: da 1 a 5 cifre «Conferma e avvia» spento con lo stesso messaggio dell'iPad.
  for (const short of ['2', '2612', '26121', ' 26121 ']) assert.equal(officeLotProblem(s0, id, short, TODAY), 'Scrivi tutte e 6 le cifre del lotto.', short);
  assert.equal(officeLotProblem(s0, id, '261218', TODAY), undefined, 'il lotto di oggi');
  assert.equal(officeLotProblem(s0, id, '261215', TODAY), undefined);
  assert.match(officeLotProblem(s0, id, '261219', TODAY)!, /data futura/);
  assert.match(officeLotProblem(s0, id, '2612AB', TODAY)!, /AAMMGG/);
  assert.match(officeLotProblem(s0, id, '1234567', TODAY)!, /AAMMGG/);
  let held = close(start(s0, '2026-12-15'), '2026-12-15');
  held = act(held, { type: 'lot.block', lotId: held.lots.find(l => l.code === '261215')!.id, blocked: 1 }, at(TODAY));
  assert.match(officeLotProblem(held, id, '261215', TODAY)!, /FERMO/);
  // «Continua» di un lotto FERMO: la finestra non lo propone (continuableLot) e il server lo rifiuta.
  assert.equal(continuableLot(held, id, TODAY), undefined);
  assert.equal(continuableLot(close(start(s0, '2026-12-15'), '2026-12-15'), id, TODAY)?.lotCode, '261215');
  assert.throws(() => start(held, TODAY, { continueLot: true }), /FERMO/);
});

test('R2 nell’ufficio (verificatore della PR #92): lotto di oggi FERMO → avviso giallo, l’avvio resta permesso', () => {
  const s0 = base(); const id = pid(s0);
  assert.equal(officeTodayLotHeld(s0, id, '', false, TODAY), undefined, 'lotto di oggi non FERMO: niente avviso');
  // Lotto di oggi in magazzino e FERMO, nessuna lavorazione oggi: automatico o scritto uguale nel «Lotto diverso».
  let held = act(s0, { type: 'lot.receive', lot: { productId: id, code: '261218', expiry: '2027-12-18', area: 'Area A', quantity: 2 } }, at(TODAY, 7));
  held = act(held, { type: 'lot.block', lotId: held.lots.find(l => l.code === '261218')!.id, blocked: 1 }, at(TODAY, 7));
  assert.match(officeTodayLotHeld(held, id, '', false, TODAY)!, /^Il lotto 261218 di oggi è FERMO \(merce bloccata o reso\): avviando, i cartoni nuovi entrano in quel lotto\./);
  assert.match(officeTodayLotHeld(held, id, ' 261218 ', false, TODAY)!, /Se non va bene, scrivi un lotto diverso/);
  assert.match(officeTodayLotHeld(held, id, '26121', false, TODAY)!, /FERMO/, 'lotto incompleto: si userebbe ancora quello di oggi');
  assert.equal(officeTodayLotHeld(held, id, '261215', false, TODAY), undefined, 'un altro lotto valido: l’avviso sparisce');
  assert.equal(officeLotProblem(held, id, '261218', TODAY), undefined, 'il lotto di oggi FERMO non blocca');
  assert.equal(activeSession(start(held))!.lotCode, '261218', 'il server avvia nel lotto di oggi, come sull’iPad');
  // Oggi l'articolo ha già il lotto (FERMO): stesso avviso; il lotto diverso si scrive dall'iPad.
  const today = close(start(s0));
  const todayHeld = act(today, { type: 'lot.block', lotId: today.lots.find(l => l.code === '261218')!.id, blocked: 1 }, at(TODAY, 13));
  assert.equal(officeTodayLotHeld(todayHeld, id, '', false, TODAY), 'Il lotto 261218 di oggi è FERMO (merce bloccata o reso): avviando, i cartoni nuovi entrano in quel lotto.', 'la riga sotto dice già che il lotto diverso si scrive dall’iPad');
  // «Continua» scelto: si usa il lotto continuato, nessun avviso sul lotto di oggi.
  let cont = close(start(s0, '2026-12-17'), '2026-12-17');
  cont = act(cont, { type: 'lot.receive', lot: { productId: id, code: '261218', expiry: '2027-12-18', area: 'Area A', quantity: 2 } }, at(TODAY, 7));
  cont = act(cont, { type: 'lot.block', lotId: cont.lots.find(l => l.code === '261218')!.id, blocked: 1 }, at(TODAY, 7));
  assert.equal(officeTodayLotHeld(cont, id, '', true, TODAY), undefined);
  assert.match(officeTodayLotHeld(cont, id, '', false, TODAY)!, /FERMO/);
});

test('R1 senza lotto (collaudo, difetto 1): dalla Linea anche la sola scadenza vale solo se è quella dovuta', () => {
  const s0 = base();
  // Linea, solo la scadenza: quella calcolata passa, un'altra no (prima passava e il lotto di oggi nasceva con il 2099).
  refused(() => start(s0, TODAY, { expiry: '2099-12-31' }, 8, LAB), /Dalla Linea la scadenza del lotto 261218 è il 18\/12\/2027/);
  refused(() => start(s0, TODAY, { expiry: '2027-12-19' }, 8, LAB), /Dalla Linea la scadenza del lotto 261218/);
  assert.equal(activeSession(start(s0, TODAY, { expiry: '2027-12-18' }, 8, LAB))!.expiry, '2027-12-18');
  // e quindi dopo non si può più scrivere il lotto di oggi con il 2099 (caso L12 del collaudo)
  refused(() => start(s0, TODAY, { lotCode: '261218', expiry: '2099-12-31' }, 8, LAB), /Dalla Linea la scadenza/);
  // «Continua» dalla Linea con la scadenza del lotto continuato: passa; con un'altra: rifiutata.
  const old = close(start(s0, '2026-12-15', { expiry: '2027-10-01' }, 8, OFFICE), '2026-12-15');
  assert.equal(activeSession(start(old, TODAY, { continueLot: true, expiry: '2027-10-01' }, 8, LAB))!.lotCode, '261215');
  refused(() => start(old, TODAY, { continueLot: true, expiry: '2099-12-31' }, 8, LAB), /2027-10-01|01\/10\/2027|lotto continuato/);
  // Linea con il lotto di oggi già fatto: la sua scadenza passa, un'altra no (come prima).
  const today = close(start(s0), TODAY, 9);
  assert.equal(activeSession(start(today, TODAY, { expiry: '2027-12-18' }, 10, LAB))!.lotCode, '261218');
  refused(() => start(today, TODAY, { expiry: '2099-12-31' }, 10, LAB), /2027-12-18|18\/12\/2027/);
  // Ufficio: la «Scadenza diversa» sul lotto nuovo di oggi resta com'era; sopra il lotto di oggi resta rifiutata.
  assert.equal(activeSession(start(s0, TODAY, { expiry: '2028-06-30' }, 8, OFFICE))!.expiry, '2028-06-30');
  refused(() => start(today, TODAY, { expiry: '2028-06-30' }, 10, OFFICE), /senza scriverne un altro si usa questo/);
});
