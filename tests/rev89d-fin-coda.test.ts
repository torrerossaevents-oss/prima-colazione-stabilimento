/**
 * Correzione finale 89d (avversario finale, difetto 4; simulatore del collaudo u2, seme 50001 sequenza 56): la scheda
 * ricaricata rimanda il pacchetto di letture della scheda morta con lo stesso requestId e riceve 409 con lo stato,
 * mentre il server salva la richiesta della scheda morta arrivata dopo. Prima la scheda rimandava le stesse letture con
 * un requestId nuovo: effetto doppio. Ora dopo un 409 con lo stato il pacchetto riparte uguale, con lo stesso requestId:
 * il server lo riconosce (ricevuta scritta solo quando salva, lib/server/workspace.ts, commit) e non lo applica due volte.
 * Server finto con le ricevute come quello vero (stessa azione e stesso requestId = già fatto). Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { SaveQueue, type SendResult } from '../lib/pallets-read.ts';

const T0 = Date.parse('2026-12-18T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 10) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
let ids = 0; const newId = () => `rq-${++ids}`;

/** Server con le ricevute: la prima richiesta della scheda nuova riceve 409 con lo stato, poi arriva quella della scheda morta. */
function server(late: { action: PalletAction; id: string }) {
  const receipts = new Map<string, string>(); const applied: string[] = []; let call = 0;
  const apply = (action: PalletAction, id: string): SendResult => {
    const d = JSON.stringify(action);
    if (receipts.has(id)) return receipts.get(id) === d ? { ok: true } : { ok: false, status: 409, code: 'event-id-reused' } as SendResult;
    receipts.set(id, d);
    if (action.type === 'pallet.read') for (const x of [...(action.earlier ?? []), action.read]) applied.push(x.code);
    return { ok: true };
  };
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    if (call++ === 0) { const res = { ok: false, status: 409, state: {} } as unknown as SendResult; apply(late.action, late.id); return res; }
    return apply(action, id);
  };
  return { send, applied };
}

for (const how of ['pacchetto della scheda', 'pacchetto preso da un’altra scheda']) {
  test(`coda: 409 con stato e richiesta della scheda morta salvata dopo (${how}) → ogni lettura salvata una volta`, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
    try {
      const reads = [r('P2612180001', 1), r('P2612180002', 2)];
      const action = { type: 'pallet.read', read: reads[1], earlier: [reads[0]] } as PalletAction;
      const srv = server({ action, id: 'pacchetto-morto' });
      const q = new SaveQueue(srv.send, newId);
      if (how === 'pacchetto della scheda') q.restore({ items: reads.map(read => ({ kind: 'read', read })), batch: { id: 'pacchetto-morto', count: 2 } });
      else q.adopt([{ kind: 'action', action, requestId: 'pacchetto-morto' }]);
      await advance(3_000, 10); q.stop();
      assert.deepEqual(srv.applied, ['P2612180001', 'P2612180002']);
      assert.equal(q.waiting, 0);
    } finally { mock.timers.reset(); }
  });
}
