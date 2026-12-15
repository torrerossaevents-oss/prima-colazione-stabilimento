/**
 * G3-3 «Rimanda etichetta» (Teo, 11/12/2026: sì, anche per i ragazzi in linea; si pubblica spento). Solo dominio e permessi:
 * un invio nuovo con id nuovo, notAfter da adesso e i dati fissati nella lavorazione; rifiutato con l'interruttore spento,
 * senza stampa automatica, a lavorazione chiusa e con un invio diverso da quello visto dalla pagina (doppio tocco).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, applyAction, initialState, labelJobDue, LABEL_JOB_TTL_MS, type Action, type LabelTemplate, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';

let seq = 0;
const NOW = '2026-11-28T08:00:00.000Z';
const LATER = '2026-11-28T08:04:00.000Z';
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, { now, id: () => 'id-' + (++seq), devicesEnabled: true });
const catalog: LabelTemplate[] = [{ id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64), nlblSha256: 'b'.repeat(64) }];
function running({ resend = true, counting = 'device' as 'device' | 'manual' } = {}) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'labels.import', labels: catalog });
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica', ...(resend ? { labelResend: true } : {}) } });
  s = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '63/1', counting });
  return s;
}
const lastId = (s: State) => activeSession(s)!.label!.jobs.at(-1)?.id ?? null;
const resend = (s: State, now = LATER, last: string | null = lastId(s)) => act(s, { type: 'production.labelResend', sessionId: activeSession(s)!.id, lastJobId: last }, now);
const lastDetail = (s: State) => s.audit.at(-1)!.detail;

test('interruttore spento per impostazione predefinita: il server rifiuta «Rimanda etichetta»', () => {
  const s = running({ resend: false });
  assert.equal(s.settings?.labelResend, undefined);
  assert.throws(() => resend(s), /«Rimanda etichetta» è spento in Configurazione/);
});

test('rimanda: invio nuovo con id nuovo, notAfter da adesso, stessi lotto e IDENT.; il ponte riceve quello nuovo', () => {
  const s = running(); const run = activeSession(s)!; const first = labelJobDue(s, run.label)!;
  const r = resend(s); const rr = activeSession(r)!; const job = rr.label!.jobs.at(-1)!;
  assert.equal(rr.label!.jobs.length, 2);
  assert.equal(job.kind, 'rimanda');
  assert.notEqual(job.id, first.id);
  assert.equal(job.at, LATER);
  assert.equal(Date.parse(job.notAfter), Date.parse(LATER) + LABEL_JOB_TTL_MS);
  assert.equal(job.ident, '63/1');
  assert.deepEqual(labelJobDue(r, rr.label), job, 'l’ultimo invio dovuto è quello rimandato');
  assert.equal(rr.label!.lotText, run.label!.lotText); assert.equal(rr.label!.expiryText, run.label!.expiryText);
  assert.equal(lastDetail(r), `Etichetta rimandata al ponte: C1 · lotto ${run.label!.lotText} · scadenza ${run.label!.expiryText} · IDENT. 63/1.`);
  // Conteggio, lotto e magazzino invariati: rimandare non è un movimento.
  assert.equal(rr.lotCode, run.lotCode); assert.deepEqual(r.lots, s.lots);
  assert.equal(r.audit.at(-1)!.moves, undefined);
});

test('doppio tocco o due postazioni: si rimanda solo l’ultimo invio visto dalla pagina', () => {
  const s = running(); const seen = lastId(s);
  const once = resend(s, LATER, seen);
  assert.throws(() => resend(once, LATER, seen), /già stata rimandata/);
  assert.throws(() => resend(s, LATER, null), /già stata rimandata/, 'la pagina non aveva visto nessun invio');
  // Dopo un cambio di IDENT. si rimanda l'invio nuovo, con l'IDENT. nuovo.
  const changed = act(s, { type: 'production.ident', sessionId: activeSession(s)!.id, ident: '64/1' }, '2026-11-28T08:02:00.000Z');
  assert.throws(() => resend(changed, LATER, seen), /già stata rimandata/);
  const r = resend(changed); assert.equal(activeSession(r)!.label!.jobs.at(-1)!.ident, '64/1');
});

test('senza stampa automatica o a lavorazione chiusa: rifiutato, con il rimedio del PC del reparto', () => {
  const s = running();
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  assert.throws(() => resend(off), /stampala dal PC del reparto/);
  const manual = running({ counting: 'manual' });
  assert.throws(() => resend(manual), /stampala dal PC del reparto/);
  const run = activeSession(s)!;
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  assert.throws(() => act(closed, { type: 'production.labelResend', sessionId: run.id, lastJobId: run.label!.jobs.at(-1)!.id }, LATER), /lavorazione è chiusa/);
  assert.throws(() => act(s, { type: 'production.labelResend', sessionId: 'nessuna', lastJobId: null }, LATER), /Lavorazione non trovata/);
});

test('interruttore in Configurazione: storico uguale a prima finché resta spento, valori non validi rifiutati', () => {
  const s = running({ resend: false });
  const same = act(s, { type: 'settings.update', settings: { autoLoad: true } });
  assert.doesNotMatch(lastDetail(same), /Rimanda/, 'pulsante spento e non cambiato: riga di prima');
  const offAgain = act(s, { type: 'settings.update', settings: { labelResend: false } });
  assert.doesNotMatch(lastDetail(offAgain), /Rimanda/);
  const on = act(s, { type: 'settings.update', settings: { labelResend: true } });
  assert.equal(on.settings?.labelResend, true);
  assert.match(lastDetail(on), / Pulsante «Rimanda etichetta» sulla Linea acceso\.$/);
  const off = act(on, { type: 'settings.update', settings: { labelResend: false } });
  assert.equal(off.settings?.labelResend, undefined);
  assert.match(lastDetail(off), / Pulsante «Rimanda etichetta» sulla Linea spento\.$/);
  for (const bad of ['sì', 1, null]) assert.throws(() => act(s, { type: 'settings.update', settings: { labelResend: bad as unknown as boolean } }), /Rimanda etichetta.*valore non valido/);
});

test('permessi: il laboratorio può rimandare (Teo: anche i ragazzi in linea), non cambiare l’interruttore', () => {
  assert.equal(canRecord('laboratorio', 'production.labelResend'), true);
  assert.equal(canRecord('amministrazione', 'production.labelResend'), true);
  assert.equal(canRecord('laboratorio', 'settings.update'), false);
});
