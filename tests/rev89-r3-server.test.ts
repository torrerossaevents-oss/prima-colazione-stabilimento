/**
 * Revisione del reparto alla #89, gruppo r3 (17/12/2026): il server delle pedane.
 * - A1 (parte rebase): una partenza, un pronto o una conferma fatti su una pagina vecchia non passano se in mezzo c'è un
 *   pallet.load, pallet.unload o pallet.move: 409 con lo stato nuovo.
 * - M9: a pedane spente il 409 non interroga workspace_audit; se la query del rebase fallisce resta il 409, mai un 500.
 * - M7: una lettura pura della pistola (pallet.read) non crea una versione nuova: la Linea non rilegge; i gesti sì.
 * - Basso: a pedane accese le attività recenti non mostrano le righe pallet.read (a spente la query è quella di prima).
 * - Correzione dopo il collaudo: le altre azioni sul pronto, le pedane, il giorno, il camion o il documento seguono #2-#4.
 * Ogni riga della tabella in revisione-89/gruppo-r3.md è un caso qui sotto (#n). Database sqlite in memoria. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, DomainError, initialState, type Action, type State } from '../lib/domain.ts';
import { commit, readWorkspace, type CommitResult } from '../lib/server/workspace.ts';
import { readVersionRow } from '../lib/server/version.ts';
import { readLive } from '../lib/server/pallet-live.ts';
import { sqliteDb } from './helpers/d1.ts';

const P1 = 'P2612150001';
const DAY = '2026-12-17';

function cella(on = true): State {
  const now = `${DAY}T06:00:00.000Z`;
  let s = applyAction(initialState(), { type: 'product.add', product: { code: 'A1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action, { now } as never);
  s = applyAction(s, { type: 'pallet.config', on: true } as Action, { now } as never);
  if (!on) s = applyAction(s, { type: 'pallet.config', on: false } as Action, { now } as never);
  s.pallets = [{ c: P1, s: 'n', r: [] }];
  return { ...s, audit: [] };
}

/** Database con lo stato salvato alla versione `version` e un registro delle query preparate. */
async function archivio(state: State, version = 1) {
  const t = await sqliteDb();
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at, last_request_id) VALUES (?, ?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), version, '[]', `${DAY}T06:00:00.000Z`, 'req-iniziale').run();
  const queries: string[] = [];
  let failVersionQuery = false;
  let beforeRead: (() => Promise<void>) | undefined;
  const real = t.db;
  const db = new Proxy(real, {
    get(target, key) {
      if (key === 'prepare') return (query: string) => {
        queries.push(query);
        const stmt = target.prepare(query);
        if (failVersionQuery && /version > \?/.test(query)) return { bind() { return { async all() { throw new Error('D1 occupato (prova)'); } }; } } as unknown as D1PreparedStatement;
        if (beforeRead && query.startsWith('SELECT payload, version')) {
          const hook = beforeRead; beforeRead = undefined;
          return { bind(...a: unknown[]) { const b = stmt.bind(...a); return { async first<T>() { const old = await b.first<T>(); await hook(); return old; } }; } } as unknown as D1PreparedStatement;
        }
        return stmt;
      };
      const v = Reflect.get(target, key);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as D1Database;
  return { t, db, real, queries, failNext: () => { failVersionQuery = true; }, interleave: (hook: () => Promise<void>) => { beforeRead = hook; } };
}

/** Finge `actions` salvate dopo la versione `from`, una per versione, come le scrive commit (una riga di storico ciascuna). */
async function inMezzo(t: Awaited<ReturnType<typeof sqliteDb>>, from: number, actions: string[]) {
  let v = from;
  for (const [i, action] of actions.entries()) {
    v++;
    await t.db.prepare('INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 0)').bind(`mezzo-${v}-${i}`, 'prima-colazione', `${DAY}T07:00:${String(i % 60).padStart(2, '0')}.000Z`, action, 'PROVA', v).run();
  }
  await t.db.prepare('UPDATE workspaces SET version = ? WHERE id = ?').bind(v, 'prima-colazione').run();
  return v;
}

let seq = 0;
type Esito = 'conflitto' | 'applicata';
async function prova(db: D1Database, action: unknown, expectedVersion: number | null): Promise<{ esito: Esito; res?: CommitResult }> {
  try {
    const res = await commit(db, { action: action as Action, expectedVersion, requestId: `req-r3-${++seq}-prova`, actor: 'Prova' });
    if (!res.ok && res.status === 409) return { esito: 'conflitto', res };
    return { esito: 'applicata', res };
  } catch (error) {
    // Un DomainError vuol dire che l'azione è stata applicata sullo stato nuovo (rebase) e il dominio l'ha rifiutata.
    if (error instanceof DomainError) return { esito: 'applicata' };
    throw error;
  }
}

const ORDINE = 'ordine-prova-inesistente';
const AZIONI: Record<string, unknown> = {
  'order.dispatch': { type: 'order.dispatch', orderId: ORDINE },
  'order.prepare': { type: 'order.prepare', orderId: ORDINE },
  'order.unprepare': { type: 'order.unprepare', orderId: ORDINE, reason: 'PROVA' },
  'order.palletsFix': { type: 'order.palletsFix', orderId: ORDINE },
  'ts.issue': { type: 'ts.issue', orderId: ORDINE },
  'order.notLeft': { type: 'order.notLeft', orderId: ORDINE },
  'lot.block': { type: 'lot.block', lotId: 'lotto-prova-inesistente', reason: 'PROVA' },
  'lot.receive': { type: 'lot.receive', productId: 'nessuno', quantity: 1 },
  'product.add': { type: 'product.add', product: { code: 'B2', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } },
};

test('#1 order.dispatch vecchio con in mezzo solo letture, posti, fix e conferme della cella: rebase come oggi', async () => {
  const a = await archivio(cella());
  await inMezzo(a.t, 1, ['pallet.read', 'pallet.place', 'pallet.fix', 'pallet.confirm']);
  assert.equal((await prova(a.db, AZIONI['order.dispatch'], 1)).esito, 'applicata');
});

for (const gesto of ['pallet.load', 'pallet.unload', 'pallet.move']) {
  test(`#2/#3 order.dispatch vecchio con in mezzo ${gesto}: 409 con lo stato nuovo`, async () => {
    const a = await archivio(cella());
    const v = await inMezzo(a.t, 1, ['pallet.read', gesto, 'pallet.read']);
    const r = await prova(a.db, AZIONI['order.dispatch'], 1);
    assert.equal(r.esito, 'conflitto');
    assert.ok(r.res && !r.res.ok && r.res.state && r.res.version === v);
  });
}

for (const type of ['order.prepare', 'order.unprepare', 'order.palletsFix', 'ts.issue', 'order.notLeft', 'lot.block']) {
  test(`#4 ${type} con un pallet.load in mezzo: 409`, async () => {
    const a = await archivio(cella());
    await inMezzo(a.t, 1, ['pallet.load']);
    assert.equal((await prova(a.db, AZIONI[type], 1)).esito, 'conflitto');
  });
}

test('#5 lot.receive (non legata al carico) con un pallet.load in mezzo: rebase come oggi', async () => {
  const a = await archivio(cella());
  await inMezzo(a.t, 1, ['pallet.load', 'pallet.move']);
  assert.equal((await prova(a.db, AZIONI['lot.receive'], 1)).esito, 'applicata');
});

// Correzione r3 (collaudo, difetto medio): le altre azioni dell'ufficio che cambiano il pronto, le pedane, il giorno o il camion
// di un ordine, o il documento di un'uscita, seguono la proprietà (1) come #2-#4. Azioni con forma valida su un ordine che non
// esiste: se il server le applica (rebase) il dominio risponde con un errore, che qui vale «applicata».
const AZIONI_CARICO: Record<string, unknown> = {
  'order.cancel': { type: 'order.cancel', orderId: ORDINE, reason: 'PROVA' },
  'order.swapLot': { type: 'order.swapLot', orderId: ORDINE, fromLotId: 'a', toLotId: 'b' },
  'order.keepLot': { type: 'order.keepLot', orderId: ORDINE },
  'order.pallets': { type: 'order.pallets', orderId: ORDINE, pallets: null },
  'order.reschedule': { type: 'order.reschedule', orderId: ORDINE },
  'order.fixShippedLot': { type: 'order.fixShippedLot', orderId: ORDINE, n: 1 },
  'order.docFix': { type: 'order.docFix', orderId: ORDINE, n: 1 },
  'order.failedDelivery': { type: 'order.failedDelivery', orderId: ORDINE, n: 1 },
  'load.plan': { type: 'load.plan', day: DAY },
  'ts.send': { type: 'ts.send', groups: [] },
  'ts.cancel': { type: 'ts.cancel', orderIds: [ORDINE] },
};
/** Azioni dell'ufficio che non toccano il carico: con un carico in mezzo passano come prima (difetto 15). */
const AZIONI_LIBERE: Record<string, unknown> = {
  'order.create': { type: 'order.create', customer: 'Cliente PROVA', lines: [] },
  'order.price': { type: 'order.price', orderId: ORDINE },
  'order.customerRef': { type: 'order.customerRef', orderId: ORDINE },
  'order.waitAll': { type: 'order.waitAll', orderId: ORDINE },
  'load.printed': { type: 'load.printed', plans: [], sheets: [] },
  'ts.fixDone': { type: 'ts.fixDone', reason: '' },
  'customer.add': { type: 'customer.add', customer: {} },
};
for (const [type, action] of Object.entries(AZIONI_CARICO)) {
  test(`#4 (correzione) ${type} con un pallet.load in mezzo: 409; con solo letture e posti in mezzo: rebase`, async () => {
    const a = await archivio(cella());
    await inMezzo(a.t, 1, ['pallet.read', 'pallet.load']);
    assert.equal((await prova(a.db, action, 1)).esito, 'conflitto');
    const b = await archivio(cella());
    await inMezzo(b.t, 1, ['pallet.read', 'pallet.place']);
    assert.equal((await prova(b.db, action, 1)).esito, 'applicata');
  });
}
for (const [type, action] of Object.entries(AZIONI_LIBERE)) {
  test(`#5 (correzione) ${type} con un pallet.load in mezzo: rebase come prima`, async () => {
    const a = await archivio(cella());
    await inMezzo(a.t, 1, ['pallet.load', 'pallet.move']);
    assert.equal((await prova(a.db, action, 1)).esito, 'applicata');
  });
}

test('#6 azione pallet.* con versione vecchia: 409 come oggi', async () => {
  const a = await archivio(cella());
  await inMezzo(a.t, 1, ['pallet.place']);
  assert.equal((await prova(a.db, { type: 'pallet.read', read: { at: `${DAY}T08:00:00.000Z`, code: P1, esito: 'ok' } }, 1)).esito, 'conflitto');
});

test('#7 pedane spente, versione vecchia: 409 subito, nessuna query su workspace_audit.version', async () => {
  const a = await archivio(cella(false));
  await inMezzo(a.t, 1, ['product.add']);
  a.queries.length = 0;
  assert.equal((await prova(a.db, AZIONI['product.add'], 1)).esito, 'conflitto');
  assert.deepEqual(a.queries.filter(q => /version > \?/.test(q)), []);
});

test('#8 la query del rebase fallisce: 409 normale con lo stato, mai 500', async () => {
  const a = await archivio(cella());
  await inMezzo(a.t, 1, ['pallet.read']);
  a.failNext();
  const r = await prova(a.db, AZIONI['product.add'], 1);
  assert.equal(r.esito, 'conflitto');
  assert.ok(r.res && !r.res.ok && r.res.state);
});

test('#9 ponte (expectedVersion null): nessun rebase, nessuna query del rebase', async () => {
  const a = await archivio(cella());
  await inMezzo(a.t, 1, ['pallet.load']);
  a.queries.length = 0;
  assert.equal((await prova(a.db, AZIONI['product.add'], null)).esito, 'applicata');
  assert.deepEqual(a.queries.filter(q => /version > \?/.test(q)), []);
});

test('indice (workspace_id, version): la query del rebase non scorre la tabella', async () => {
  const a = await archivio(cella());
  const plan = await a.t.raw('EXPLAIN QUERY PLAN SELECT version, action FROM workspace_audit WHERE workspace_id = ? AND version > ? AND version <= ?', 'prima-colazione', 1, 5);
  assert.match(plan.map(r => String(r.detail)).join('\n'), /USING (COVERING )?INDEX workspace_audit_version/);
});

/** Generatore a seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
const IN_MEZZO = ['pallet.read', 'pallet.place', 'pallet.fix', 'pallet.confirm', 'pallet.undo', 'pallet.printed', 'pallet.load', 'pallet.unload', 'pallet.move', 'product.add', 'order.create'];
const DAL_CARICO = new Set(['order.dispatch', 'order.prepare', 'order.unprepare', 'order.palletsFix', 'ts.issue', 'order.notLeft', 'lot.block', ...Object.keys(AZIONI_CARICO)]);
const CELLA = new Set(['pallet.read', 'pallet.place', 'pallet.move', 'pallet.load', 'pallet.unload', 'pallet.fix', 'pallet.confirm', 'pallet.undo', 'pallet.printed']);

/** Il modello (tabella dei casi): quando il rebase si applica. */
export function atteso(type: string, between: string[], on: boolean): Esito {
  if (!on || type.startsWith('pallet.') || !between.length || between.length > 200) return 'conflitto';
  if (!between.every(a => CELLA.has(a))) return 'conflitto';
  if (DAL_CARICO.has(type) && between.some(a => a === 'pallet.load' || a === 'pallet.unload' || a === 'pallet.move')) return 'conflitto';
  return 'applicata';
}

test('proprietà, seme 20261217, 300 casi: il rebase segue la tabella (mai su uno stato con carico non visto, mai 500)', async () => {
  const r = rng(20261217);
  const tipi = [...Object.keys(AZIONI), 'pallet.read'];
  for (let i = 0; i < 300; i++) {
    const on = r() > 0.15;
    const type = tipi[Math.floor(r() * tipi.length)];
    const between = Array.from({ length: Math.floor(r() * 6) }, () => IN_MEZZO[Math.floor(r() * IN_MEZZO.length)]);
    const a = await archivio(cella(on));
    await inMezzo(a.t, 1, between);
    const action = type === 'pallet.read' ? { type, read: { at: `${DAY}T08:00:00.000Z`, code: P1, esito: 'ok' } } : AZIONI[type];
    const got = await prova(a.db, action, 1);
    const want = between.length ? atteso(type, between, on) : 'applicata';
    assert.equal(got.esito, want, `caso ${i}: ${type} on=${on} in mezzo ${between.join(',')}`);
    if (!on && between.length) assert.deepEqual(a.queries.filter(q => /version > \?/.test(q)), [], `caso ${i}: query a pedane spente`);
  }
});

test('proprietà (correzione), seme 20261218, 300 casi su tutte le azioni dell\'ufficio provate: mai applicata con un carico non visto', async () => {
  const r = rng(20261218);
  const tutte: Record<string, unknown> = { ...AZIONI, ...AZIONI_CARICO, ...AZIONI_LIBERE };
  const tipi = [...Object.keys(tutte), 'pallet.read'];
  for (let i = 0; i < 300; i++) {
    const on = r() > 0.15;
    const type = tipi[Math.floor(r() * tipi.length)];
    const between = Array.from({ length: Math.floor(r() * 6) }, () => IN_MEZZO[Math.floor(r() * IN_MEZZO.length)]);
    const a = await archivio(cella(on));
    await inMezzo(a.t, 1, between);
    const action = type === 'pallet.read' ? { type, read: { at: `${DAY}T08:00:00.000Z`, code: P1, esito: 'ok' } } : tutte[type];
    const got = await prova(a.db, action, 1);
    const want = between.length ? atteso(type, between, on) : 'applicata';
    assert.equal(got.esito, want, `caso ${i}: ${type} on=${on} in mezzo ${between.join(',')}`);
    if (!on && between.length) assert.deepEqual(a.queries.filter(q => /version > \?/.test(q)), [], `caso ${i}: query a pedane spente`);
  }
});

// ——— M7: letture pure senza versione nuova ———————————————————————————————————————————————————————

const lettura = (n: number) => ({ type: 'pallet.read', read: { at: new Date(Date.parse(`${DAY}T08:00:00.000Z`) + n * 1000).toISOString(), code: P1, esito: 'ok' } });

test('#11 100 letture pure di fila: la versione di /live non cambia; ogni lettura è nello storico e nel Magazzino dal vivo', async () => {
  const a = await archivio(cella());
  for (let n = 0; n < 100; n++) {
    const r = await prova(a.db, lettura(n), 1);
    assert.equal(r.esito, 'applicata'); assert.ok(r.res?.ok); assert.equal(r.res.version, 1);
  }
  assert.equal((await readVersionRow(a.db))?.version, 1);
  const rows = await a.t.raw("SELECT count(*) AS n FROM workspace_audit WHERE action = 'pallet.read'");
  assert.equal(Number(rows[0].n), 100);
  const live = await readLive(a.db, null, new Date(`${DAY}T09:00:00.000Z`));
  assert.equal(live.letture.length, 100);
  const ws = await readWorkspace(a.db);
  assert.equal(ws.state.pallets?.[0].u, lettura(99).read.at);
  // Ricevute: ogni lettura ha la sua, con la versione dello stato su cui è stata salvata.
  const rec = await a.t.raw("SELECT count(*) AS n FROM workspace_requests WHERE version = 1");
  assert.equal(Number(rec[0].n), 100);
});

test('#12 un gesto o un salvataggio dell\'ufficio: versione +1 come oggi', async () => {
  const a = await archivio(cella());
  const r = await prova(a.db, AZIONI['product.add'], 1);
  assert.ok(r.res?.ok); assert.equal(r.res.version, 2);
  const off = await prova(a.db, { type: 'pallet.config', on: false }, 2);
  assert.ok(off.res?.ok); assert.equal(off.res.version, 3);
});

test('#13 lettura pura e salvataggio quasi insieme: nessuna scrittura persa', async () => {
  // L'ufficio legge la riga, intanto passa una lettura della pistola: il salvataggio dell'ufficio non la cancella.
  const a = await archivio(cella());
  a.interleave(async () => { const r = await prova(a.real, lettura(1), 1); assert.ok(r.res?.ok); });
  const office = await prova(a.db, AZIONI['product.add'], 1);
  assert.equal(office.esito, 'conflitto');
  const ws = await readWorkspace(a.real);
  assert.equal(ws.state.pallets?.[0].u, lettura(1).read.at);
  // Al contrario: la lettura legge la riga, intanto l'ufficio salva; la lettura non cancella il salvataggio.
  const b = await archivio(cella());
  b.interleave(async () => { const r = await prova(b.real, AZIONI['product.add'], 1); assert.ok(r.res?.ok); });
  const read = await prova(b.db, lettura(2), 1);
  assert.equal(read.esito, 'conflitto');
  assert.ok((await readWorkspace(b.real)).state.products.some(p => p.code === 'B2'));
  // Due letture quasi insieme (due iPad): la seconda non cancella la prima.
  const c = await archivio(cella());
  c.interleave(async () => { const r = await prova(c.real, lettura(3), 1); assert.ok(r.res?.ok); });
  const second = await prova(c.db, lettura(4), 1);
  assert.equal(second.esito, 'conflitto');
  assert.equal((await readWorkspace(c.real)).state.pallets?.[0].u, lettura(3).read.at);
});

test('#14 stessa lettura rimandata (stesso requestId): doppione riconosciuto', async () => {
  const a = await archivio(cella());
  const input = { action: lettura(5) as Action, expectedVersion: 1, requestId: 'req-r3-doppione-1', actor: 'Prova' };
  const first = await commit(a.db, input); assert.ok(first.ok); assert.equal(first.version, 1);
  const again = await commit(a.db, input); assert.ok(again.ok); assert.equal(again.duplicate, true);
  const rows = await a.t.raw("SELECT count(*) AS n FROM workspace_audit WHERE action = 'pallet.read'");
  assert.equal(Number(rows[0].n), 1);
});

test('#15 attività recenti senza righe pallet.read; i gesti restano', async () => {
  const a = await archivio(cella());
  await prova(a.db, AZIONI['product.add'], 1);
  for (let n = 0; n < 25; n++) await prova(a.db, lettura(n), 2);
  const ws = await readWorkspace(a.db);
  assert.ok(ws.recentAudit.every(x => x.action !== 'pallet.read'), 'nessuna lettura fra le recenti');
  assert.ok(ws.recentAudit.some(x => x.action === 'product.add'));
  const last = await prova(a.db, lettura(30), 2);
  assert.ok(last.res?.ok && last.res.recentAudit.every(x => x.action !== 'pallet.read'));
});

test('#16 (correzione) pedane spente: la query delle attività recenti è quella di prima (nessun filtro sulle letture)', async () => {
  const a = await archivio(cella(false));
  a.queries.length = 0;
  const r = await prova(a.db, AZIONI['product.add'], 1);
  assert.ok(r.res?.ok);
  await readWorkspace(a.db);
  assert.deepEqual(a.queries.filter(q => q.includes('pallet.read')), []);
});

test('#16 pedane spente: il salvataggio usa le stesse query di prima (UPDATE solo con la versione), versione +1', async () => {
  const a = await archivio(cella(false));
  a.queries.length = 0;
  const r = await prova(a.db, AZIONI['product.add'], 1);
  assert.ok(r.res?.ok); assert.equal(r.res.version, 2);
  const update = a.queries.find(q => q.startsWith('UPDATE workspaces'));
  assert.equal(update, 'UPDATE workspaces SET payload = ?, version = ?, updated_at = ?, last_request_id = ? WHERE id = ? AND version = ? AND NOT EXISTS (SELECT 1 FROM workspace_requests WHERE id = ?)');
});
