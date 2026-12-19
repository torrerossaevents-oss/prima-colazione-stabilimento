/**
 * Terzo ricontrollo del reparto alla #89 (18/12/2026), gruppo t2, C1: prova a proprietà della coda della Cella.
 * Due o tre schede /cella sulla stessa memoria dell'iPad (finta), orologio finto, timer in ordine a caso (controllo ogni
 * 20 s con save e adopt, riprova, attesa dei 409), rete che cade e torna, risposte perse dopo il salvataggio, 409
 * page-outdated, 401, nuovo accesso, ricarica, scheda sospesa oltre 60 s. Il server finto non fa niente con un requestId
 * già visto; ogni lettura e ogni «Metti al posto» ha un codice suo, per contare gli effetti.
 * Proprietà, controllate dopo ogni passo:
 *  1) nessun codice ha effetto due volte; alla fine (rete su, code sciolte) ogni codice ha effetto una volta sola;
 *  2) una scheda dice «Tutto mandato» solo se nessun codice manca al server;
 *  3) un codice non ancora salvato è sempre nella memoria dell'iPad (sopravvive a una ricarica).
 *  4) una scheda con la coda vuota e niente in viaggio non dice «Rete assente» (correzione dopo il collaudo t2, riga 15).
 * Seme e numero dall'ambiente: SEED (base 20261220), N (base 300), K (solo la sequenza K). Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { queueLine, queueStore, QUEUE_KEY, SaveQueue, type QueueItem, type SendResult } from '../lib/pallets-read.ts';
import { CELLA } from '../lib/pedane-parole.ts';

const SEED = Number(process.env.SEED ?? 20261220);
const N = Number(process.env.N ?? 300);
const ONLY = process.env.K === undefined ? undefined : Number(process.env.K);
const T0 = Date.parse('2026-12-20T08:00:00.000Z');

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
async function settle() { for (let k = 0; k < 12; k++) await Promise.resolve(); }

function memoryStorage() {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}
const codesOfAction = (a: PalletAction): string[] => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [`posto:${(a as unknown as { code: string }).code}`];
const codesOfItem = (it: QueueItem) => it.kind === 'read' ? [it.read.code] : codesOfAction(it.action);

type Tab = { name: string; st: ReturnType<typeof queueStore>; q: SaveQueue; suspended: boolean; dead: boolean; resume: Array<() => void> };

export async function sequence(seed: number, k: number): Promise<string[]> {
  const rnd = rng((seed + Math.imul(k + 1, 0x9E3779B1)) >>> 0);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const log: string[] = [];
  const disk = memoryStorage();
  const effects = new Map<string, number>();
  const receipts = new Map<string, string>();
  const made: string[] = [];
  let netUp = true;
  const oneShot = new Map<string, 'login' | 'outdated'>();
  let ids = 0; const newId = () => `req-${k}-${++ids}`;
  const tabs: Tab[] = [];
  const fail = (why: string) => assert.fail(`SEED=${seed} K=${k}: ${why}\n${log.slice(-40).join('\n')}`);

  const makeTab = (name: string): Tab => {
    const t = { name, suspended: false, dead: false, resume: [] } as unknown as Tab;
    const send = async (action: PalletAction, id: string): Promise<SendResult> => {
      const delay = pick([0, 0, 150, 1_500, 25_000]);
      await new Promise(r => setTimeout(r, delay));
      let res: SendResult;
      const shot = oneShot.get(name);
      if (!netUp) res = { ok: false, status: 0 };
      else if (shot) { oneShot.delete(name); res = shot === 'login' ? { ok: false, status: 401 } : { ok: false, status: 409, code: 'page-outdated' }; }
      else {
        const digest = JSON.stringify(action);
        const seen = receipts.get(id);
        if (seen !== undefined) res = seen === digest ? { ok: true } : { ok: false, status: 409, code: 'event-id-reused' };
        else {
          receipts.set(id, digest);
          for (const c of codesOfAction(action)) {
            const n = (effects.get(c) ?? 0) + 1; effects.set(c, n);
            if (n > 1) fail(`effetto doppio di ${c} (requestId ${id})`);
          }
          res = rnd() < 0.15 ? { ok: false, status: 0 } : { ok: true }; // a volte la risposta si perde
        }
      }
      log.push(`  ${name} ${id} [${codesOfAction(action).join(',')}] -> ${res.ok ? 'ok' : (res as { status: number }).status}`);
      while (t.suspended && !t.dead) await new Promise<void>(r => t.resume.push(r));
      if (t.dead) return new Promise<SendResult>(() => undefined); // pagina ricaricata: questa risposta non arriva più
      return res;
    };
    t.st = queueStore(disk, name, () => Date.now());
    t.q = new SaveQueue(send, newId, { onSave: s => { if (!t.dead) t.st.save(s); }, taken: () => t.dead ? undefined : t.st.takenIds() }, 0, 1_000);
    return t;
  };
  const alive = (t: Tab) => {
    if (t.dead || t.suspended) return;
    if (t.q.waiting) t.st.save(t.q.snapshot());
    t.q.adopt(t.st.adopt());
  };
  const reload = (i: number) => {
    const old = tabs[i]; old.dead = true; old.q.stop(); old.resume.splice(0).forEach(r => r());
    const t = makeTab(old.name);
    const saved = t.st.load();
    if (saved) t.q.restore(saved);
    tabs[i] = t;
  };
  const advance = async (ms: number) => {
    let left = ms;
    while (left > 0) {
      const chunk = Math.min(left, 20_000); left -= chunk;
      for (let s = 0; s < chunk; s += 250) { mock.timers.tick(Math.min(250, chunk - s)); await settle(); }
      if (chunk === 20_000) for (const t of [...tabs].sort(() => rnd() - 0.5)) { alive(t); await settle(); }
    }
  };
  const unsaved = () => made.filter(c => !effects.get(c));
  const onDisk = () => {
    const out = new Set<string>();
    for (const [key, v] of disk.map) if (key.startsWith(QUEUE_KEY)) for (const it of (JSON.parse(v) as { items: QueueItem[] }).items) for (const c of codesOfItem(it)) out.add(c);
    return out;
  };
  const check = (step: string) => {
    const missing = unsaved();
    for (const t of tabs) {
      if (t.dead) continue;
      const line = queueLine({ ready: true, offline: t.q.isOffline, waiting: t.q.waiting, inFlight: t.q.inFlight, others: t.st.others() });
      if (line === CELLA.queueSent && missing.length) fail(`${step}: ${t.name} dice «Tutto mandato» ma mancano ${missing.join(',')}`);
      if (t.q.isOffline && !t.q.waiting && !t.q.inFlight) fail(`${step}: ${t.name} dice «${line}» con la coda vuota`);
    }
    const kept = onDisk();
    const lost = missing.filter(c => !kept.has(c));
    if (lost.length) fail(`${step}: ${lost.join(',')} non salvati e non più nella memoria dell'iPad`);
  };

  const nTabs = 2 + Math.floor(rnd() * 2);
  for (let i = 0; i < nTabs; i++) tabs.push(makeTab(String.fromCharCode(65 + i)));
  let seq = 0;
  const steps = 25 + Math.floor(rnd() * 25);
  for (let s = 0; s < steps; s++) {
    const i = Math.floor(rnd() * tabs.length); const t = tabs[i];
    const op = pick(['read', 'read', 'place', 'wait', 'wait', 'wait', 'alive', 'net', 'login', 'login', 'outdated', 'wake', 'reload', 'suspend', 'suspend', 'resume', 'resume', 'sleep', 'sleep'] as const);
    log.push(`${s} ${op} ${t.name}`);
    if (op === 'read' || op === 'place') {
      if (t.suspended) continue;
      const code = `P2612${String(k).padStart(4, '0')}${String(++seq).padStart(3, '0')}`;
      if (op === 'read') { made.push(code); t.q.push({ kind: 'read', read: { at: new Date().toISOString(), code, esito: 'ok' } as PalletRead }); }
      else { made.push(`posto:${code}`); t.q.push({ kind: 'action', action: { type: 'pallet.place', code, l: 'LA05' } as unknown as PalletAction, redo: { reads: [], now: new Date().toISOString(), type: 'pallet.place', bip: 1 } }); }
    } else if (op === 'wait') await advance(pick([300, 2_000, 21_000, 61_000, 75_000]));
    else if (op === 'alive') alive(t);
    else if (op === 'net') { netUp = !netUp; if (netUp) for (const x of tabs) if (!x.suspended && !x.dead) x.q.wake(); }
    else if (op === 'login' || op === 'outdated') oneShot.set(t.name, op);
    else if (op === 'wake') { if (!t.suspended) t.q.wake(); }
    else if (op === 'reload') { if (!t.suspended) reload(i); }
    else if (op === 'suspend') { t.suspended = true; t.q.stop(); }
    else if (op === 'sleep') { // scheda sospesa oltre 60 s, poi di nuovo davanti
      if (!t.suspended) { t.suspended = true; t.q.stop(); await advance(pick([61_000, 81_000])); t.suspended = false; t.resume.splice(0).forEach(f => f()); if (t.q.halted !== 'login') t.q.wake(); }
    }
    else if (op === 'resume') { if (t.suspended) { t.suspended = false; t.resume.splice(0).forEach(r => r()); if (t.q.halted !== 'login') t.q.wake(); } }
    await settle();
    check(`passo ${s} ${op} ${t.name}`);
  }
  // Fine: rete su, schede sveglie, code sciolte; poi si aspetta finché tutto è mandato.
  log.push('fine');
  netUp = true; oneShot.clear();
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (t.suspended) { t.suspended = false; t.resume.splice(0).forEach(r => r()); }
    if (t.q.halted === 'outdated') reload(i); else tabs[i].q.wake();
  }
  for (let round = 0; round < 12; round++) {
    await advance(20_000);
    check(`fine ${round}`);
    const busy = tabs.some(t => !t.dead && (t.q.waiting || t.q.inFlight)) || [...disk.map.keys()].some(x => x.startsWith(QUEUE_KEY));
    if (!busy) break;
    for (let i = 0; i < tabs.length; i++) if (tabs[i].q.halted === 'outdated') reload(i); else if (tabs[i].q.halted) tabs[i].q.wake();
  }
  for (const c of made) if ((effects.get(c) ?? 0) !== 1) fail(`alla fine ${c} ha effetto ${effects.get(c) ?? 0} volte`);
  for (const t of tabs) if (!t.dead && (t.q.waiting || t.q.inFlight)) fail(`alla fine ${t.name} ha ancora ${t.q.waiting} da mandare`);
  for (const t of tabs) { t.dead = true; t.q.stop(); t.resume.splice(0).forEach(r => r()); }
  return made;
}

test(`C1, proprietà della coda (SEED=${SEED}, ${ONLY === undefined ? `N=${N}` : `K=${ONLY}`}): niente perso, niente doppio, «Tutto mandato» solo a coda vuota`, { timeout: 600_000 }, async () => {
  let total = 0;
  for (let k = ONLY ?? 0; k < (ONLY === undefined ? N : ONLY + 1); k++) {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
    try { total += (await sequence(SEED, k)).length; } finally { mock.timers.reset(); }
  }
  assert.ok(total > 0, 'la prova ha fatto letture vere');
});
