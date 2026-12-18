/**
 * «Ultima etichetta» (G4-4): simulazione della catena intera. Solo dati PROVA, mai la Zebra vera.
 *
 * OROLOGIO (brief, parte 3, «Catena intera», punto 4; decisione 11). Verificato all'inizio: le route del gestionale e il
 * dominio NON accettano un orologio finto (new Date() nella route del ponte /api/devices/production, in commit di
 * lib/server/workspace.ts e in recordHeartbeat di lib/server/devices.ts); il ponte sì (sim.clock di createSimulation, usato
 * anche come orologio monotono dei 60 s della ripresa). Scelta: nessun orologio finto globale e nessuna modifica alle route.
 * - Le scadenze (notAfter dello stop e degli invii) e l'età del heartbeat corrono in tempo vero; il ponte le confronta con
 *   l'ora del server stimata (serverTime − ora simulata), come sul PC del reparto.
 * - Il tempo simulato muove il ponte (letture, heartbeat, tentativi), i cartoni, l'applicatore finto e la Zebra finta: le
 *   ore del registro e del rapporto sono ore simulate, riproducibili.
 * - Il caso «scaduto» nella catena intera si prova con notAfter già passato scritto nei dati PROVA; i tempi esatti restano
 *   a livello di dominio (tests/label-last.test.ts) e di ponte (npm run test:bridge).
 * - Decisione 12: recordHeartbeat salva al massimo un heartbeat ogni 5 s veri; il fetchImpl della catena porta indietro
 *   device_status.last_seen_at di 6 s prima di ogni heartbeat (tests/helpers/catena-ultima.ts).
 *
 * Mai i sistemi veri (C11): la guardia (bridge/tests/helpers/guardia.mjs) ferma e segna ogni avvio di powershell.exe e ogni
 * collegamento a una porta 9100; l'ultima prova del file fallisce se ce n'è stato anche uno solo.
 */
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { installaGuardia } from '../bridge/tests/helpers/guardia.mjs';
import { montaCatena, scenarioCompleto, testoSenzaOre, raccoltaRapporto, VUOTO, LOTTO_PROVA, SCADENZA_PROVA, OPERATORE_PROVA, type Catena } from './helpers/catena-ultima.ts';
import { RISPOSTE } from '../bridge/tests/helpers/zebra-finta.mjs';
import type { Action, Session } from '../lib/domain.ts';
import { LAST_LABEL_TEXTS } from '../lib/last-label.ts';
import { righe, eseguiRiga, nomeRiga, LATENZE_MS } from './helpers/varianti-ultima.ts';

const guardia = installaGuardia();
// Nome della prova in corso per la raccolta del rapporto (npm run sim:ultima-etichetta); in npm test la raccolta è spenta.
beforeEach(t => { raccoltaRapporto.nome = (t as unknown as { fullName?: string }).fullName ?? t.name; });
after(() => {
  assert.deepEqual(guardia.violazioni.map(v => v.cosa), [], 'C11: nessun powershell.exe e nessun collegamento a una porta 9100');
  guardia.rimuovi();
});

test('guardia (C11): powershellSender del ponte e un collegamento alla porta 9100 vengono fermati e segnati', async () => {
  const { powershellSender } = await import('../bridge/core/printer.mjs');
  const before = guardia.violazioni.length;
  await assert.rejects(powershellSender({ action: 'Stato', queue: 'TERMICO PROVA', file: undefined, waitMs: undefined, timeoutMs: 1_000, readOnly: true, command: undefined, onChild: undefined }), /GUARDIA G4-4: execFile\('powershell\.exe'\)/);
  assert.throws(() => connect(9100, '127.0.0.1'), /GUARDIA G4-4: collegamento alla porta 9100/);
  await assert.rejects(fetch('http://127.0.0.1:9100/'));
  // PowerShell avviato da una shell o da un altro programma: la guardia guarda la riga intera, non solo il programma.
  assert.throws(() => spawn('powershell.exe -NoProfile -Command 1', { shell: true }), /GUARDIA G4-4: spawn\('powershell\.exe -NoProfile -Command 1'\)/);
  assert.throws(() => execFile('cmd.exe', ['/c', 'powershell.exe', '-Command', '1']), /GUARDIA G4-4: execFile\('cmd\.exe \/c powershell\.exe -Command 1'\)/);
  assert.throws(() => execFileSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\PowerShell.EXE', ['-Command', '1']), /GUARDIA G4-4: execFileSync/);
  assert.throws(() => spawn('Get-Date', { shell: 'pwsh' }), /GUARDIA G4-4: spawn\('pwsh Get-Date'\)/, 'shell scelta per nome nelle opzioni');
  assert.equal(guardia.violazioni.length - before, 7, 'tutti e sette segnati');
  // Una sola guardia per processo: chi la installa di nuovo (lo script del rapporto, poi questo file) riceve la stessa.
  const altra = installaGuardia();
  assert.equal(altra, guardia, 'stessa guardia, stesso elenco di violazioni');
  altra.rimuovi();
  assert.throws(() => connect(9100, '127.0.0.1'), /GUARDIA G4-4/, 'dopo il rimuovi() di un secondo utente la guardia resta accesa');
  assert.equal(guardia.violazioni.length - before, 8);
  guardia.dimentica(8);
});

test('i file della simulazione (Zebra finta, applicatore finto, guardia, registro, catena) NON sono nel pacchetto del ponte', async () => {
  const source = await readFile(new URL('../scripts/package-logo.py', import.meta.url), 'utf8');
  const block = /^FILES = \[([\s\S]*?)^\]/m.exec(source);
  assert.ok(block, 'elenco FILES trovato');
  const files = [...block[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.ok(files.length > 40 && files.includes('bridge/core/sim-harness.mjs') && files.includes('bridge/core/halt.mjs'), 'elenco letto davvero');
  const mine = ['bridge/tests/helpers/zebra-finta.mjs', 'bridge/tests/helpers/applicatore-finto.mjs', 'bridge/tests/helpers/guardia.mjs', 'bridge/tests/helpers/registro-sim.mjs', 'bridge/tests/zebra-finta.test.mjs', 'tests/helpers/catena-ultima.ts', 'tests/helpers/varianti-ultima.ts', 'tests/ultima-etichetta-sim.test.ts', 'scripts/sim-ultima-etichetta.ts'];
  for (const f of mine) {
    await readFile(new URL(`../${f}`, import.meta.url)); // il file esiste
    assert.equal(files.includes(f), false, `${f} fuori da FILES`);
  }
  assert.equal(files.some(f => f.includes('/helpers/')), false, 'nessuna cartella helpers nel pacchetto');
  // Nessun file del pacchetto carica o cita i file della simulazione: il servizio vero non li può caricare.
  for (const f of files) {
    const text = await readFile(new URL(`../${f}`, import.meta.url), 'latin1');
    assert.doesNotMatch(text, /zebra-finta|applicatore-finto|guardia\.mjs|registro-sim|catena-ultima|varianti-ultima|sim-ultima-etichetta|tests\/helpers/, `${f} non cita i file della simulazione`);
  }
});

test('scenario completo, passo per passo, sulla catena intera (route vere, ponte vero, PLC simulato, Zebra e applicatore finti): C1-C4', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const { a, b, toccata, fasi } = await scenarioCompleto(c);

  // 1. Ponte nuovo: capability nel heartbeat, nessun avviso, nessuna lavorazione.
  const lv = (await c.live()).live!;
  assert.deepEqual(lv.capabilities, ['labelStop']);
  assert.equal(fasi.pronto.pagina.kind, null);
  assert.deepEqual(fasi.pronto.sequenza, []);

  // 2. Avvio di A: una sola etichetta di A, con lotto e IDENT. giusti; 10 cartoni di A, ognuno con l'etichetta di A.
  assert.deepEqual(fasi.A.sequenza, ['etichetta PROVA-A']);
  const etichettaA = c.zebra.ricevuto[0];
  assert.deepEqual([etichettaA.prodotto, etichettaA.lotto, etichettaA.ident], ['PROVA-A', LOTTO_PROVA, '1/A']);
  assert.equal(fasi.A.pagina.pulsante, true, 'pulsante «Ultima etichetta» visibile sulla lavorazione di A');
  assert.equal(fasi.A.inPausa, false);

  // 3. Tocco confermato: S1 sulla pagina, prima della lettura del ponte.
  assert.equal(toccata.status, 200);
  assert.equal(fasi.S1.pagina.kind, 'S1');
  assert.equal(fasi.S1.pagina.testo, LAST_LABEL_TEXTS.S1);
  assert.deepEqual(fasi.S1.sequenza, ['etichetta PROVA-A'], 'nessun comando prima della lettura del ponte');

  // 4. Il ponte legge e manda ~PP: in pausa, S2 con «Ora puoi premere CHIUDI».
  assert.deepEqual(fasi.S2.sequenza, ['etichetta PROVA-A', '~PP']);
  assert.equal(fasi.S2.inPausa, true);
  assert.equal(fasi.S2.halt, 'in-pausa');
  assert.equal(fasi.S2.pagina.kind, 'S2');
  assert.match(fasi.S2.pagina.testo!, /Ora puoi premere CHIUDI\.$/);

  // 5. Tre cartoni «vuoti»: nessuno riceve l'etichetta di A (ristampa bloccata in pausa).
  assert.equal(fasi.vuoti.inPausa, true);
  assert.deepEqual(fasi.vuoti.sequenza, ['etichetta PROVA-A', '~PP'], 'niente in più alla Zebra durante la pausa');

  // 6. CHIUDI: la lavorazione si chiude con il conteggio di sempre (le fotocellule contano anche i cartoni vuoti).
  const after6 = await c.stato();
  const closedA = after6.sessions.find(s => s.id === a.id)!;
  assert.equal(closedA.status, 'closed');
  assert.equal(closedA.cartons, 13, '10 di A + 3 vuoti, contati dalle fotocellule come sempre');
  assert.equal(c.sim.service.store.session(a.id).cartons, closedA.cartons, 'stesso numero nel ponte e nel gestionale');

  // 7. Schermata di avvio: S3 «Zebra in pausa da …».
  assert.equal(fasi.S3.pagina.kind, 'S3');
  assert.match(fasi.S3.pagina.testo!, /^Zebra in pausa da "Ultima etichetta" di PROVA-A del gg\/mm alle hh:mm\./);
  assert.equal(fasi.S3.inPausa, true);

  // 8. Avvio di B: la Zebra finta riceve l'etichetta di B (tenuta in pausa), poi ~PS; S4 senza «ripartita».
  assert.deepEqual(fasi.S4.sequenza, ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.equal(fasi.S4.inPausa, false);
  assert.equal(fasi.S4.halt, 'ripresa');
  assert.equal(fasi.S4.pagina.kind, 'S4');
  assert.match(fasi.S4.pagina.testo!, /^Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta\.$/);
  assert.doesNotMatch(fasi.S4.pagina.testo!, /ripartit/i);
  const tenuta = c.zebra.eventi.find(e => /etichetta PROVA-B tenuta \(in pausa, spia DATA\)/.test(e.cosa));
  assert.ok(tenuta, 'l\'etichetta di B è arrivata con la Zebra in pausa ed è stata tenuta');
  // C3: il ~PS parte solo dopo che l'etichetta di B è «inviata».
  const calls = c.zebra.chiamate.filter(x => x.action !== 'Stato').map(x => `${x.action}${x.command ? ` ${x.command}` : ''} → ${x.esito?.split(' ')[0]}`);
  assert.deepEqual(calls, ['Invia → INVIATA', 'Comando Pausa → INVIATA', 'Invia → INVIATA', 'Comando Ripresa → INVIATA']);

  // 9. Cinque cartoni di B, ognuno con l'etichetta di B.
  assert.equal(fasi.B.cartoni, 18);
  const cart = c.applicatore.cartoni;
  assert.deepEqual(cart.map(x => x.n), Array.from({ length: 18 }, (_, i) => i + 1));
  // C1: 0 cartoni oltre l'ultimo di A con l'etichetta di A.
  assert.deepEqual(cart.filter(x => x.n > 10).filter(x => x.etichetta?.prodotto === 'PROVA-A').map(x => x.n), []);
  // C2: l'ultimo cartone di A ha l'etichetta di A, lotto e IDENT. giusti.
  assert.deepEqual(cart[9].etichetta && [cart[9].etichetta.prodotto, cart[9].etichetta.lotto, cart[9].etichetta.ident], ['PROVA-A', LOTTO_PROVA, '1/A']);
  // C3: il primo cartone di B ha l'etichetta di B.
  assert.deepEqual(cart[13].etichetta && [cart[13].prodotto, cart[13].etichetta.prodotto, cart[13].etichetta.ident], ['PROVA-B', 'PROVA-B', '2/B']);
  // Totali per prodotto (rapporto): A 10/10, vuoti 3 senza etichetta, B 5/5.
  assert.deepEqual(c.applicatore.totali(), {
    'PROVA-A': { cartoni: 10, nessuna: 0, conEtichetta: { 'PROVA-A': 10 } },
    [VUOTO]: { cartoni: 3, nessuna: 3, conEtichetta: {} },
    'PROVA-B': { cartoni: 5, nessuna: 0, conEtichetta: { 'PROVA-B': 5 } },
  });
  // C4: esattamente etichetta A, ~PP, etichetta B, ~PS; nessun comando vietato; il blocco con ^JUS mai mandato.
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.deepEqual(c.zebra.vietati, []);
  assert.deepEqual(c.zebra.nonArrivato, []);
  assert.equal(c.zebra.ricevuto.some(r => /\^JU|~JA|\^JJ|\^PP/i.test(r.testo)), false);
  // Ristampe: 9 per A (il primo cartone prende l'etichetta stampata all'arrivo), 3 bloccate in pausa, 4 per B.
  assert.deepEqual(c.zebra.ristampe, { eseguite: 13, bloccate: 3, ricordate: 0, senzaMemoria: 0 });
  assert.equal(c.sim.service.store.openSession()?.id, b.id, 'il ponte segue B');

  // Registro per il rapporto: ora simulata, cosa, Zebra, pausa, cartone → etichetta.
  const r = c.riassunto();
  assert.ok(r.righe.length > 30);
  assert.ok(r.righe.every(row => /^\d\d:\d\d:\d\d(\.\d)?$/.test(row[0])), 'ore simulate');
  assert.ok(r.righe.some(row => row[4] === `11 (${VUOTO}) → nessuna`));
  assert.ok(r.righe.some(row => row[2] === '~PP' && row[3] === 'sì'));
});

test('catena con ritardo fotocellule → applicatore di 1,5 s (N11), tocco dopo l\'ultimo cartone: stesso esito, registro in ordine di ora', async t => {
  const c = await montaCatena({ ritardoMs: 1_500 });
  t.after(() => c.close());
  const { fasi } = await scenarioCompleto(c);
  assert.equal(fasi.B.cartoni, 18, 'tutti i cartoni arrivati all\'applicatore');
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.deepEqual(c.applicatore.totali(), {
    'PROVA-A': { cartoni: 10, nessuna: 0, conEtichetta: { 'PROVA-A': 10 } },
    [VUOTO]: { cartoni: 3, nessuna: 3, conEtichetta: {} },
    'PROVA-B': { cartoni: 5, nessuna: 0, conEtichetta: { 'PROVA-B': 5 } },
  });
  assert.ok(c.applicatore.cartoni.every(x => x.t - x.tFotocellule === 1_500));
  const times = c.registro.righe.map(r => r.t);
  assert.deepEqual(times, [...times].sort((x, y) => x - y), 'righe scritte in ordine di ora simulata, anche con il ritardo');
  const bloccate = c.zebra.eventi.filter(e => /ristampa chiesta in pausa: bloccata/.test(e.cosa)).map(e => e.t);
  assert.deepEqual(bloccate, c.applicatore.cartoni.filter(x => x.prodotto === VUOTO).map(x => x.t), 'la ristampa bloccata ha l\'ora dell\'arrivo del cartone');
});

// ---------------------------------------------------------------------------------------------------------------------
// CASI DIFFICILI (brief, parte 3, «Casi difficili»): ognuno una prova a sé, sulla catena intera.
//
// Restano fuori dalla catena intera, con la loro prova altrove:
// - `superata` (etichetta di B già nei fatti senza che il ponte abbia visto lo stop: chiave accesa dopo l'invio di B,
//   ponte nuovo installato dopo, memoria degli stop visti persa): nella catena intera non può succedere, perché il ponte
//   tratta lo stop PRIMA dell'invio offerto nella stessa lettura. Si prova solo in test:bridge costruendo lo stato del ponte
//   (bridge/tests/halt.test.mjs, «etichetta di B già «inviata» (stato del ponte costruito): superata…» e «ricontrollo prima
//   del ~PP: etichetta di B già uscita prima del suo turno = superata»).
// - Ponte 1.4.6 vero (trasmettitore che ignora labelStop, ramo G4-2): tests/bridge-e2e.test.ts contro le route vere. Qui
//   «ponte senza la funzione» = chiave printer.lastLabelStop spenta (heartbeat senza la capability, come la 1.4.6).
// - Tempi esatti (notAfter a 2 minuti, età del heartbeat 31/45/76 s, 60 s di tentativi al millisecondo): tests/label-last.test.ts
//   e test:bridge. Qui lo «scaduto» è un notAfter già passato scritto nei dati PROVA (decisione 11).
// - «Rimanda etichetta» (G3-3) non è su questo ramo (decisione 10): test.todo qui sotto.
// La Zebra finta non ha il tasto PAUSE a mano: nei casi E1/E2/E3 le prove guardano i comandi e la pagina, non i cartoni
// dopo l'intervento di una persona.
// ---------------------------------------------------------------------------------------------------------------------

const tap = (sessionId: string) => ({ type: 'production.labelLast', sessionId, operator: OPERATORE_PROVA }) as Action;
const annulla = (sessionId: string) => ({ type: 'production.labelLastCancel', sessionId, operator: OPERATORE_PROVA }) as Action;
const fatto = (sessionId: string, stopId: string) => ({ type: 'production.labelLastDone', sessionId, stopId, operator: OPERATORE_PROVA }) as Action;
const nuovoIdent = (sessionId: string, ident: string) => ({ type: 'production.ident', sessionId, ident }) as Action;
const stampa = (labelPrint: 'automatica' | 'spenta') => ({ type: 'settings.update', settings: { labelPrint } }) as Action;
const sessione = async (c: Catena, id: string) => (await c.stato()).sessions.find(s => s.id === id)!;
const stopDi = async (c: Catena, id: string) => (await sessione(c, id)).label!.stop!;
const avviso = async (c: Catena, opzioni: { noRead?: boolean; dopoMs?: number } = {}) => {
  const a = (await c.pagina(opzioni)).alert;
  return a ? { kind: a.kind, tone: a.tone, testo: testoSenzaOre(a.text), canCancel: a.canCancel, done: a.done } : null;
};
/** Invio trattenuto dalla Zebra finta (funzione: TypeScript non restringe il tipo fra due letture). */
const inInvio = (c: Catena) => c.zebra.trattenuta;
const comandi = (c: Catena) => c.zebra.sequenza().filter(s => s.startsWith('~'));
const hhmmRoma = (iso: string) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
const ddmmRoma = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
const GIORNO = 24 * 60 * 60_000;

/** Ponte acceso, lavorazione di A avviata (IDENT. 1/A), etichetta di A inviata, n cartoni di A etichettati. */
async function conA(c: Catena, n = 3) {
  await c.cicli(2);
  const a = await c.avvia('PROVA-A', '1/A');
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A']);
  c.cartoni(n, 'PROVA-A');
  await c.tick(1_000 + c.applicatore.ritardoMs);
  return a;
}
/** «Ultima etichetta» confermata e letta dal ponte: ~PP INVIATA, in-pausa, S2 sulla pagina. */
async function inPausa(c: Catena, a: Session) {
  const r = await c.tocco(a.id);
  assert.equal(r.status, 200, r.body.error);
  await c.tick(); await c.tick();
  assert.equal(c.halt()?.state, 'in-pausa');
  assert.equal(c.zebra.inPausa, true);
  assert.equal((await avviso(c))?.kind, 'S2');
}
/** Come conA con la lettura del ponte ogni 10 s (montaCatena({ letturaMs: 10_000 })): ogni tick(10_000) è una lettura. */
async function conALenta(c: Catena, n = 3) {
  await c.tick(10_000);
  const a = await c.avvia('PROVA-A', '1/A');
  await c.tick(10_000);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A']);
  c.cartoni(n, 'PROVA-A');
  await c.tick(1_000);
  return a;
}
/** Rete del ponte di nuovo su: cicli finché la chiusura di A in coda arriva al gestionale (ritentativi fino a 30 s simulati). */
async function finoAChiusa(c: Catena, id: string) {
  for (let i = 0; i < 30 && (await sessione(c, id)).status !== 'closed'; i++) await c.tick(2_000);
  assert.equal((await sessione(c, id)).status, 'closed', 'chiusura arrivata al gestionale');
}

test('C5: doppio tocco veloce (stessa richiesta due volte) e pulsante premuto due volte: una sola richiesta, un solo ~PP', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  // Doppio tocco veloce: la stessa richiesta (stesso requestId e stessa versione) parte due volte insieme, poi un nuovo
  // tentativo della pagina. Il gestionale la registra una volta sola.
  const body = { action: tap(a.id), expectedVersion: (await c.read()).version, requestId: 'req-doppio-tocco-PROVA' };
  const [r1, r2] = await Promise.all([c.postRaw(body), c.postRaw(body)]);
  const r3 = await c.postRaw(body);
  assert.deepEqual([r1.status, r2.status, r3.status], [200, 200, 200], JSON.stringify([r1.body.error, r2.body.error, r3.body.error]));
  assert.equal([r1, r2, r3].filter(r => r.body.duplicate).length, 2, 'due risposte su tre sono la stessa richiesta già salvata');
  // Pulsante premuto una seconda volta (richiesta nuova): rifiutato, «già richiesta».
  const r4 = await c.post(tap(a.id));
  assert.notEqual(r4.status, 200);
  assert.match(r4.body.error ?? '', /"Ultima etichetta" già richiesta/);
  const s = await sessione(c, a.id);
  assert.equal(s.label!.stopSeq, 1);
  assert.equal(s.label!.stop!.id, `${a.id}:u1`);
  const audit = ((await c.read()) as unknown as { recentAudit: { detail: string }[] }).recentAudit.filter(x => /"Ultima etichetta" richiesta/.test(x.detail));
  assert.equal(audit.length, 1, 'una sola riga «richiesta» nello storico');
  await c.cicli(4);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP'], 'un solo ~PP');
  assert.equal(c.halt()?.state, 'in-pausa');
});

test('C6: ponte riavviato durante la pausa (sim.restart()): pausa ricordata, ALLARME all\'avvio, B la toglie, nessun secondo ~PP', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  c.cartoni(2, VUOTO);
  await c.tick();
  c.registro.passo('Ponte riavviato durante la pausa (PC del reparto)');
  c.sim.restart();
  assert.equal(c.halt()?.state, 'in-pausa', 'la pausa si ricorda');
  const pausedSince = c.halt()!.pausedSince!;
  const allarmi = (await c.logPonte()).filter(l => l.includes('[ALLARME] Zebra in pausa dal'));
  assert.equal(allarmi.length, 1, 'un ALLARME all\'avvio del ponte');
  assert.match(allarmi[0], /\[ALLARME\] Zebra in pausa dal \d\d\/\d\d\/\d{4} \d\d:\d\d per "Ultima etichetta": riparte al primo invio di un altro prodotto\.$/);
  assert.ok(allarmi[0].includes(`${ddmmRoma(pausedSince)}/`) && allarmi[0].includes(` ${hhmmRoma(pausedSince)} per`), 'data e ora della pausa (ora del server)');
  const blocco = (c.sim.service.status() as { etichettatrice: { pausaUltimaEtichetta: { state: string } | null } }).etichettatrice.pausaUltimaEtichetta;
  assert.equal(blocco?.state, 'in-pausa', 'riga nel blocco «etichettatrice» dello stato');
  await c.cicli(3);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP'], 'nessun secondo ~PP dopo il riavvio');
  assert.equal((await avviso(c))?.kind, 'S2');
  await c.chiudi();
  await c.tick();
  assert.equal((await avviso(c))?.kind, 'S3');
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.equal(c.halt()?.state, 'ripresa');
  assert.equal((await avviso(c))?.kind, 'S4');
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  assert.deepEqual(c.applicatore.totali()[VUOTO], { cartoni: 2, nessuna: 2, conEtichetta: {} });
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-B': 3 } });
});

test('riavvio a metà del comando di pausa: incerta (segno messo), E1 su A, sulla schermata di avvio e su B finché B non è inviata', async t => {
  for (const consegna of [true, false]) {
    await t.test(consegna ? '~PP arrivato alla Zebra prima dello spegnimento' : '~PP mai arrivato alla Zebra', async () => {
      const c = await montaCatena();
      try {
        const a = await conA(c);
        c.zebra.prossima('Comando', { trattieni: true });
        assert.equal((await c.tocco(a.id)).status, 200);
        await c.tick();
        assert.equal(inInvio(c)?.command, 'Pausa', '~PP in invio');
        assert.equal(c.halt()?.state, 'in-corso');
        c.registro.passo('Ponte riavviato con il comando di pausa in invio');
        c.sim.restart();
        // Il processo di prima non c'è più: il suo invio finisce comunque (arrivato o no), il ponte nuovo non lo sa.
        inInvio(c)!.rilascia({ consegna });
        assert.ok(inInvio(c) === null, 'invio del processo di prima finito');
        assert.deepEqual([c.halt()?.state, c.sim.service.store.getState('labelHalt').mark], ['incerta', true]);
        assert.ok((await c.logPonte()).some(l => /\[ALLARME\] .*comando di pausa interrotto dalla chiusura del ponte/.test(l)));
        await c.cicli(2);
        assert.equal(c.zebra.inPausa, consegna);
        assert.deepEqual(await avviso(c), { kind: 'E1', tone: 'red', testo: LAST_LABEL_TEXTS.E1, canCancel: true, done: null }, 'E1 sulla lavorazione di A');
        await c.chiudi();
        await c.tick();
        assert.equal((await avviso(c))?.kind, 'E1', 'E1 sulla schermata di avvio');
        c.zebra.prossima('Invia', { trattieni: true });
        await c.avvia('PROVA-B', '2/B');
        await c.cicli(2);
        assert.equal(inInvio(c)?.action, 'Invia', 'etichetta di B in invio');
        assert.equal((await avviso(c))?.kind, 'E1', 'E1 sulla lavorazione di B finché l\'etichetta di B non è inviata');
        inInvio(c)!.rilascia();
        await c.cicli(2);
        // incerta tiene il segno (tabella degli stati): ~PS dopo l'etichetta di B, nessun secondo ~PP.
        assert.deepEqual(c.zebra.sequenza(), consegna ? ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS'] : ['etichetta PROVA-A', 'etichetta PROVA-B', '~PS']);
        assert.equal(c.halt()?.state, 'ripresa');
        assert.equal((await avviso(c))?.kind, 'S4');
        assert.equal(c.zebra.inPausa, false, consegna ? 'ripresa con ~PS' : '~PS senza pausa: nessun effetto (psSenzaPausa di base)');
      } finally { await c.close(); }
    });
  }
});

test('C7: CHIUDI prima della lettura del ponte (lettura ogni 10 s): (a) lettura entro notAfter = ~PP; (b) dopo notAfter = niente, non-eseguita, E1 sull\'avvio', async t => {
  for (const scaduta of [false, true]) {
    await t.test(scaduta ? '(b) lettura dopo notAfter' : '(a) lettura entro notAfter', async () => {
      const c = await montaCatena({ letturaMs: 10_000 });
      try {
        const a = await conALenta(c);
        const lettura = c.sim.service.lastSyncAt;
        assert.equal((await c.tocco(a.id)).status, 200);
        const chiusa = await c.chiudi();
        assert.equal(chiusa?.status, 'closed');
        assert.equal(c.sim.service.lastSyncAt, lettura, 'nessuna lettura del ponte tra il tocco e CHIUDI');
        assert.equal(c.halt(), null, 'il ponte non ha ancora visto lo stop');
        assert.equal((await avviso(c))?.kind, 'S1', 'S1 sulla schermata di avvio');
        if (scaduta) {
          await c.scadi(a.id);
          assert.equal((await avviso(c))?.kind, 'E1', 'E1 dall\'ora, prima della risposta del ponte');
        }
        await c.tick(10_000);
        assert.notEqual(c.sim.service.lastSyncAt, lettura, 'lettura del ponte');
        await c.tick();
        if (!scaduta) {
          assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP']);
          assert.equal(c.halt()?.state, 'in-pausa');
          assert.equal((await avviso(c))?.kind, 'S3', 'S3 sulla schermata di avvio');
        } else {
          assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A'], 'nessun comando');
          assert.equal(c.halt()?.state, 'non-eseguita');
          assert.ok((await c.logPonte()).some(l => /\[ALLARME\] «Ultima etichetta» .* non eseguita: richiesta letta dopo la scadenza/.test(l)));
          assert.deepEqual(await avviso(c), { kind: 'E1', tone: 'red', testo: LAST_LABEL_TEXTS.E1, canCancel: false, done: null }, 'E1 sulla schermata di avvio');
        }
      } finally { await c.close(); }
    });
  }
});

test('C7: CHIUDI e «Avvia» di B entro 10 s, prima della lettura: la GET porta lo stop di A e B attiva; ~PP, etichetta di B, ~PS', async t => {
  const c = await montaCatena({ letturaMs: 10_000 });
  t.after(() => c.close());
  const a = await conALenta(c);
  const lettura = c.sim.service.lastSyncAt;
  assert.equal((await c.tocco(a.id)).status, 200);
  await c.chiudi();
  const b = await c.avvia('PROVA-B', '2/B');
  assert.equal(c.sim.service.lastSyncAt, lettura, 'tocco, CHIUDI e «Avvia» di B tra due letture');
  assert.equal(c.halt(), null);
  await c.tick(10_000);
  const letta = (c.sim.service.printer as unknown as { halt: { lastRead: { session: { id: string } | null; labelStop: { sessionId: string; cancelled: boolean } | null } } }).halt.lastRead;
  assert.deepEqual([letta.session?.id, letta.labelStop?.sessionId, letta.labelStop?.cancelled], [b.id, a.id, false], 'nella stessa lettura: B attiva e lo stop di A');
  await c.tick();
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS'], 'in quest\'ordine');
  assert.ok(c.zebra.eventi.some(e => /etichetta PROVA-B tenuta \(in pausa, spia DATA\)/.test(e.cosa)));
  assert.equal(c.halt()?.state, 'ripresa');
  assert.match((await avviso(c))?.testo ?? '', /^Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B:/);
  c.cartoni(3, 'PROVA-B');
  await c.tick(1_000);
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-B': 3 } }, 'nessun cartone di B con l\'etichetta di A');
});

test('C7: CHIUDI e «Avvia» di B entro 10 s con lo stop già scaduto: niente comando, E1 su B finché l\'etichetta di B non è inviata, poi E3 (secondo testo)', async t => {
  const c = await montaCatena({ letturaMs: 10_000 });
  t.after(() => c.close());
  const a = await conALenta(c);
  const lettura = c.sim.service.lastSyncAt;
  assert.equal((await c.tocco(a.id)).status, 200);
  await c.chiudi();
  const b = await c.avvia('PROVA-B', '2/B');
  await c.scadi(a.id);
  assert.equal(c.sim.service.lastSyncAt, lettura);
  c.zebra.prossima('Invia', { trattieni: true });
  await c.tick(10_000);
  await c.tick();
  assert.equal(c.halt()?.state, 'non-eseguita');
  assert.equal(inInvio(c)?.action, 'Invia', 'etichetta di B in invio');
  assert.equal((await sessione(c, b.id)).status, 'active');
  assert.deepEqual(await avviso(c), { kind: 'E1', tone: 'red', testo: LAST_LABEL_TEXTS.E1, canCancel: false, done: null }, 'E1 sulla lavorazione di B');
  inInvio(c)!.rilascia();
  await c.cicli(2);
  assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ferma-a-mano', 'etichetta-partita']);
  const e3 = await avviso(c);
  assert.deepEqual([e3?.kind, e3?.tone, e3?.testo], ['E3', 'amber', LAST_LABEL_TEXTS.E3labelSent('PROVA-B')]);
  assert.deepEqual(e3?.done, { sessionId: a.id, stopId: (await stopDi(c, a.id)).id }, '«Fatto» sotto E3');
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', 'etichetta PROVA-B'], 'nessun comando');
});

test('B parte con il ~PP ancora in coda (il ponte sta mandando un\'etichetta di A): al suo turno il ricontrollo vede B; ~PP, etichetta di B, ~PS (OSSERVAZIONE: l\'etichetta di A in invio finisce sul primo cartone di B)', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  // IDENT. cambiato su A: l'etichetta nuova di A è in invio (trattenuta) quando arriva il tocco.
  await c.postOk(nuovoIdent(a.id, '3/A'));
  c.zebra.prossima('Invia', { trattieni: true });
  await c.tick();
  assert.equal(inInvio(c)?.action, 'Invia');
  assert.equal((await c.tocco(a.id)).status, 200);
  await c.tick();
  const coda = () => (c.sim.service.printer as unknown as { queue: { command?: string; job?: { id: string } }[] }).queue.map(q => q.command ?? q.job?.id);
  assert.deepEqual(coda(), ['Pausa'], '~PP in coda dietro l\'invio in corso');
  await c.chiudi();
  const b = await c.avvia('PROVA-B', '2/B');
  await c.tick();
  assert.deepEqual(coda(), ['Pausa', `${b.id}:1`], 'etichetta di B in coda DOPO il ~PP');
  inInvio(c)!.rilascia();
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', 'etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.deepEqual(c.zebra.ricevuto.filter(r => r.tipo === 'etichetta').map(r => r.ident), ['1/A', '3/A', '2/B']);
  assert.equal(c.halt()?.state, 'ripresa');
  // OSSERVAZIONE (il ponte segue il brief, ma l'esito va contro l'obiettivo della sezione 1): l'etichetta di A con l'IDENT. 3/A
  // era già in invio prima del tocco, quindi è uscita (modo Strappo) ed è rimasta sul tampone: la prende il primo cartone che
  // arriva, qui il primo di B. Il ponte non può richiamare un'etichetta già partita; il brief scarta solo le etichette di A
  // ancora in attesa (regola 4). Succede anche senza la coda: vedi la prova «OSSERVAZIONE: etichetta di A stampata…» sotto.
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  const dopo = c.applicatore.cartoni.filter(x => x.prodotto === 'PROVA-B').map(x => `${x.etichetta?.prodotto} ${x.etichetta?.ident}`);
  assert.deepEqual(dopo, ['PROVA-A 3/A', 'PROVA-B 2/B', 'PROVA-B 2/B']);
});

test('OSSERVAZIONE: etichetta di A stampata e non ancora presa da un cartone al tocco (IDENT. cambiato subito prima) = sul primo cartone di B', async t => {
  // Il ponte fa quello che chiede il brief (~PP, etichetta di B, ~PS) ma il primo cartone di B riceve l'etichetta di A con
  // il nuovo IDENT.: in modo Strappo l'etichetta del cambio di IDENT. esce subito e resta sul tampone finché un cartone non
  // la prende. La regola della conferma («Premi quando l'ultimo cartone di questo prodotto ha già l'etichetta») non la copre.
  // Va nella tabella delle varianti (passo 3) e la decide chi coordina con Teo: qui l'esito è scritto com'è.
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await c.postOk(nuovoIdent(a.id, '3/A'));
  await c.cicli(2);
  assert.deepEqual(c.zebra.ricevuto.map(r => r.ident), ['1/A', '3/A'], 'etichetta col nuovo IDENT. INVIATA e stampata');
  assert.equal(c.zebra.etichettaPresentata?.ident, '3/A', 'sul tampone, nessun cartone di A l\'ha ancora presa');
  await inPausa(c, a);
  await c.chiudi();
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', 'etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS'], 'comandi come nel brief');
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-A': 1, 'PROVA-B': 2 } }, 'ETICHETTA SBAGLIATA sul primo cartone di B');
});

test('C8: lavorazione dopo senza stampa automatica, e lavorazione dopo manuale: nessun ~PS, ferma-a-mano, E3; «Fatto» toglie l\'avviso; nessun ~PS più tardi', async t => {
  for (const dopo of ['senza stampa automatica', 'manuale'] as const) {
    await t.test(dopo, async () => {
      const c = await montaCatena();
      try {
        const a = await conA(c);
        await inPausa(c, a);
        await c.chiudi();
        let b: Session;
        if (dopo === 'manuale') {
          const st = await c.postOk({ type: 'production.start', ident: '2/B', code: 'PROVA-B', operator: OPERATORE_PROVA, lotCode: LOTTO_PROVA, expiry: SCADENZA_PROVA, counting: 'manual' } as Action);
          b = st.sessions.find(s => s.status === 'active')!;
          assert.equal(b.source, 'manual');
        } else {
          await c.postOk(stampa('spenta'));
          b = await c.avvia('PROVA-B', '2/B');
          assert.equal(b.label?.auto ?? false, false);
        }
        await c.cicli(2);
        assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ferma-a-mano', 'senza-invio']);
        const e3 = await avviso(c);
        assert.deepEqual([e3?.kind, e3?.tone, e3?.testo], ['E3', 'amber', LAST_LABEL_TEXTS.E3noSend]);
        const stop = await stopDi(c, a.id);
        assert.deepEqual(e3?.done, { sessionId: a.id, stopId: stop.id });
        assert.deepEqual(comandi(c), ['~PP'], 'nessun ~PS');
        await c.postOk(fatto(a.id, stop.id));
        assert.equal(await avviso(c), null, '«Fatto» toglie l\'avviso');
        // Più tardi una lavorazione con la stampa automatica manda la sua etichetta: nessun ~PS (segno cancellato).
        if (dopo === 'manuale') await c.postOk({ type: 'production.close', sessionId: b.id } as Action);
        else { await c.chiudi(); await c.postOk(stampa('automatica')); }
        await c.avvia('PROVA-C', '3/C');
        await c.cicli(3);
        assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-C'], 'nessun ~PS');
        assert.equal(c.halt()?.state, 'ferma-a-mano');
        assert.equal(await avviso(c), null);
      } finally { await c.close(); }
    });
  }
});

test('E3 ignorato: nessuno tocca «Fatto», CHIUDI, «Avvia» di C con stampa automatica: E3 ancora su C (rosso dal giorno dopo), nessun ~PS, «Ultima etichetta» su C rifiutata fino a «Fatto»', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  await c.postOk(stampa('spenta'));
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.equal((await avviso(c))?.kind, 'E3');
  await c.chiudi();
  assert.equal((await avviso(c))?.kind, 'E3', 'la chiusura non toglie E3');
  await c.postOk(stampa('automatica'));
  const cc = await c.avvia('PROVA-C', '3/C');
  await c.cicli(3);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-C'], 'nessun ~PS');
  const p = await c.pagina();
  assert.deepEqual([p.alert?.kind, p.alert?.tone, p.alert?.text], ['E3', 'amber', LAST_LABEL_TEXTS.E3noSend], 'E3 ancora visibile sulla lavorazione di C');
  assert.equal(p.pulsante, false, 'niente pulsante su C con E3 aperto');
  const domani = await avviso(c, { dopoMs: GIORNO });
  assert.deepEqual([domani?.kind, domani?.tone], ['E3', 'red'], 'rosso dal giorno dopo');
  assert.match(domani!.testo, /^Etichettatrice ferma dal cambio prodotto\..* Avviso aperto dal gg\/mm alle hh:mm\.$/);
  const rifiuto = await c.post(tap(cc.id));
  assert.deepEqual([rifiuto.status !== 200, rifiuto.body.code], [true, 'label-stop-open']);
  assert.match(rifiuto.body.error ?? '', /C'è ancora un fermo dell'etichettatrice da chiudere/);
  await c.postOk(fatto(a.id, (await stopDi(c, a.id)).id));
  const dopo = await c.pagina();
  assert.deepEqual([dopo.alert, dopo.pulsante], [null, true]);
  assert.equal((await c.post(tap(cc.id))).status, 200, 'dopo «Fatto» «Ultima etichetta» su C è accettata');
});

test('C9: ponte senza la funzione (chiave printer.lastLabelStop spenta, heartbeat senza capability come la 1.4.6): niente pulsante, azione rifiutata, invii come oggi', async t => {
  const c = await montaCatena({ chiave: false });
  t.after(() => c.close());
  const a = await conA(c);
  const lv = (await c.live()).live!;
  assert.equal((lv.capabilities ?? []).includes('labelStop'), false, 'nessuna capability');
  assert.equal(lv.printer?.halt ?? null, null);
  const p = await c.pagina();
  assert.deepEqual([p.pulsante, p.alert], [false, null], 'il pulsante non c\'è');
  const r = await c.post(tap(a.id));
  assert.deepEqual([r.status !== 200, r.body.code], [true, 'label-stop-unavailable']);
  assert.equal((await sessione(c, a.id)).label?.stop, undefined);
  await c.chiudi();
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', 'etichetta PROVA-B'], 'alla Zebra le stesse etichette di oggi, nessun comando');
  assert.equal(c.halt(), null);
  assert.deepEqual(c.applicatore.totali(), {
    'PROVA-A': { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-A': 3 } },
    'PROVA-B': { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-B': 3 } },
  });
});

test('C10 (a): rete del ponte giù prima della lettura, oltre notAfter: E1 su A, sulla schermata di avvio e su B; nessun comando', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  c.rete.giu = true;
  c.registro.passo('Rete del ponte giù');
  assert.equal((await c.tocco(a.id)).status, 200);
  assert.equal((await avviso(c))?.kind, 'S1');
  await c.chiudi(); // chiusura salvata nel ponte, non ancora arrivata al gestionale
  assert.equal((await sessione(c, a.id)).status, 'active');
  await c.scadi(a.id);
  assert.deepEqual(await avviso(c), { kind: 'E1', tone: 'red', testo: LAST_LABEL_TEXTS.E1, canCancel: true, done: null }, 'E1 sulla lavorazione di A (dall\'ora)');
  c.rete.giu = false;
  c.registro.passo('Rete del ponte di nuovo su');
  await finoAChiusa(c, a.id);
  await c.tick();
  assert.equal(c.halt()?.state, 'non-eseguita');
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A'], 'nessun comando dopo la scadenza');
  assert.equal((await avviso(c))?.kind, 'E1', 'senza «Avvia» di B: E1 sulla schermata di avvio');
  await c.cicli(3);
  assert.equal((await avviso(c))?.kind, 'E1', 'E1 resta');
  // Con «Avvia» di B: E1 sulla lavorazione di B finché l'etichetta di B non è inviata.
  c.zebra.prossima('Invia', { trattieni: true });
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.equal((await avviso(c))?.kind, 'E1', 'E1 sulla lavorazione di B');
  inInvio(c)!.rilascia();
  await c.cicli(2);
  assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ferma-a-mano', 'etichetta-partita']);
  assert.equal((await avviso(c))?.testo, LAST_LABEL_TEXTS.E3labelSent('PROVA-B'));
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', 'etichetta PROVA-B']);
});

test('C10 (b): rete del ponte giù durante la pausa, «Avvia» di B con la rete giù: la Zebra resta ferma; la rete torna e tutto riparte da solo', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  await c.tick();
  assert.equal((await avviso(c))?.kind, 'S3');
  c.rete.giu = true;
  c.registro.passo('Rete del ponte giù');
  await c.avvia('PROVA-B', '2/B');
  c.cartoni(2, 'PROVA-B');
  await c.cicli(5, 2_000);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP'], 'niente alla Zebra con la rete giù');
  assert.equal(c.zebra.inPausa, true, 'la Zebra resta ferma');
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 2, nessuna: 2, conEtichetta: {} }, 'nessun cartone di B con l\'etichetta di A');
  c.rete.giu = false;
  c.registro.passo('Rete del ponte di nuovo su');
  await c.cicli(3);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.equal(c.halt()?.state, 'ripresa');
  assert.equal((await avviso(c))?.kind, 'S4');
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 5, nessuna: 2, conEtichetta: { 'PROVA-B': 3 } });
});

test('C10 (c): rete della pagina giù (dato non aggiornato): niente pulsante, niente S2/S3, riga «Ultimo stato noto»', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  const prima = await c.pagina({ noRead: true });
  assert.deepEqual([prima.pulsante, (await c.pagina({ dopoMs: 5 * 60_000 })).pulsante, (await c.pagina()).pulsante], [false, false, true], 'con il dato non aggiornato (rete della pagina giù o dato vecchio) il pulsante non c\'è');
  await inPausa(c, a);
  const ultimo = /^Ultimo stato noto: Zebra in pausa dalle hh:mm del gg\/mm\. Il PC del reparto non risponde\.$/;
  const suA = await avviso(c, { noRead: true });
  assert.deepEqual([suA?.kind, suA?.tone], ['ultimo-noto', 'amber'], 'sulla lavorazione di A al posto di S2');
  assert.match(suA!.testo, ultimo);
  await c.chiudi();
  await c.tick();
  const suAvvio = await avviso(c, { noRead: true });
  assert.equal(suAvvio?.kind, 'ultimo-noto', 'sulla schermata di avvio al posto di S3');
  assert.match(suAvvio!.testo, ultimo);
  assert.equal((await avviso(c))?.kind, 'S3', 'con la rete della pagina su: S3');
  // Dato vecchio anche senza noRead: la stessa pagina 5 minuti dopo l'ultimo segnale del ponte (oltre i 90 s).
  const vecchio = await c.pagina({ dopoMs: 5 * 60_000 });
  assert.equal(vecchio.alert?.kind, 'ultimo-noto');
  assert.match(testoSenzaOre(vecchio.alert!.text), ultimo);
});

test('IDENT. cambiato dopo lo stop, poi Annulla: invio \'ident\', la Zebra riceve l\'etichetta col nuovo IDENT. e solo dopo ~PS; variante con l\'invio non riuscito = E2', async t => {
  for (const riuscito of [true, false]) {
    await t.test(riuscito ? 'invio riuscito' : 'invio non riuscito (ESITO INCERTO)', async () => {
      const c = await montaCatena();
      try {
        const a = await conA(c);
        await inPausa(c, a);
        const jobs = (await sessione(c, a.id)).label!.jobs.length;
        await c.postOk(nuovoIdent(a.id, '3/A'));
        assert.equal((await sessione(c, a.id)).label!.jobs.length, jobs, 'IDENT. dopo lo stop: nessun invio');
        await c.cicli(2);
        assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP']);
        await c.postOk(annulla(a.id));
        const label = (await sessione(c, a.id)).label!;
        assert.equal(label.jobs.length, jobs + 1);
        assert.deepEqual([label.jobs.at(-1)!.kind, label.jobs.at(-1)!.ident], ['ident', '3/A'], 'Annulla crea l\'invio \'ident\'');
        if (!riuscito) c.zebra.prossima('Invia', { risposta: RISPOSTE.INCERTO, consegna: false });
        await c.cicli(2);
        if (riuscito) {
          assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-A', '~PS'], 'prima l\'etichetta, poi ~PS');
          assert.equal(c.zebra.ricevuto[2].ident, '3/A');
          assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['annullata', 'ripresa-inviata']);
          const p = await avviso(c);
          assert.deepEqual([p?.kind, p?.tone], ['annullata', 'green']);
          assert.match(p!.testo, /^Comando di ripresa mandato alla Zebra alle hh:mm: controlla che la spia PAUSE sia spenta\.$/);
          const n0 = c.applicatore.cartoni.length;
          c.cartoni(3, 'PROVA-A');
          await c.tick();
          assert.deepEqual(c.applicatore.cartoni.slice(n0).map(x => x.etichetta?.ident), ['3/A', '3/A', '3/A'], 'nessun cartone con il vecchio IDENT. dopo Annulla');
        } else {
          assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP'], 'nessun ~PS');
          assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ripresa-mancata', 'etichetta-non-partita']);
          const p = await avviso(c);
          assert.deepEqual([p?.kind, p?.tone, p?.testo], ['E2', 'red', LAST_LABEL_TEXTS.E2labelNotSent('PROVA-A')]);
          assert.ok(p?.done, '«Fatto» sotto E2');
          assert.equal(c.zebra.inPausa, true);
        }
      } finally { await c.close(); }
    });
  }
});

test('notte, mattino, primo «Avvia»: stop e CHIUDI alle 17:00, ponte riavviato alle 6:00 con ALLARME, alle 7:00 «Zebra in pausa da …» rosso con il giorno prima; poi etichetta, ~PS, S4', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  await c.tick(9 * 60 * 60_000 - 5_000); // ora simulata 16:59:55 (il ponte simulato parte alle 08:00): il tocco alle 17:00
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  await c.tick();
  const stessoGiorno = await avviso(c);
  assert.deepEqual([stessoGiorno?.kind, stessoGiorno?.tone], ['S3', 'amber'], 'stesso giorno: avviso in ambra');
  // Notte. Le route usano l'ora vera (decisione 11): «il giorno prima» si ottiene invecchiando di 24 ore la memoria del ponte
  // (labelHalt.at e pausedSince, ora del server) prima del riavvio, come se la pausa fosse di ieri alla stessa ora.
  const h = c.sim.service.store.getState('labelHalt') as { at: string; pausedSince: string };
  const ieri = (iso: string) => new Date(Date.parse(iso) - GIORNO).toISOString();
  const pausedSince = ieri(h.pausedSince);
  c.sim.service.store.setState('labelHalt', { ...h, at: ieri(h.at), pausedSince });
  c.sim.advance(13 * 60 * 60_000);
  c.registro.passo('06:00 del giorno dopo: PC del reparto acceso, ponte riavviato');
  c.sim.restart();
  const allarme = (await c.logPonte()).filter(l => l.includes('[ALLARME] Zebra in pausa dal'));
  assert.equal(allarme.length, 1);
  assert.ok(allarme[0].includes(`Zebra in pausa dal ${ddmmRoma(pausedSince)}/`) && allarme[0].includes(` ${hhmmRoma(pausedSince)} per "Ultima etichetta"`), allarme[0]);
  const blocco = (c.sim.service.status() as { etichettatrice: { pausaUltimaEtichetta: { state: string; pausedSince: string } | null } }).etichettatrice.pausaUltimaEtichetta;
  assert.deepEqual([blocco?.state, blocco?.pausedSince], ['in-pausa', pausedSince], 'riga nel blocco «etichettatrice» dello stato');
  await c.tick(60 * 60_000); // 07:00
  await c.tick();
  const p = await c.pagina();
  assert.deepEqual([p.alert?.kind, p.alert?.tone], ['S3', 'red'], 'dal giorno dopo: rosso');
  assert.equal(p.alert?.text, LAST_LABEL_TEXTS.S3('PROVA-A', ddmmRoma(pausedSince), hhmmRoma(pausedSince)), 'data e ora del giorno prima');
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.equal(c.halt()?.state, 'ripresa');
  assert.equal((await avviso(c))?.kind, 'S4');
  const righe = c.registro.tabella();
  const riga = (re: RegExp) => righe.find(r => re.test(r[1]))?.[0].slice(0, 5);
  assert.deepEqual([riga(/toccata e confermata/), riga(/ponte riavviato/), riga(/Avvio di PROVA-B/)], ['17:00', '06:00', '07:00'], 'ore simulate nel registro');
});

test('ripresa dopo dei RIFIUTATA: due RIFIUTATA e poi «inviata» = un solo ~PS, dopo la terza; un secondo invio di B non manda un altro ~PS', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  c.zebra.prossima('Invia', { risposta: RISPOSTE.RIFIUTATA, consegna: false });
  c.zebra.prossima('Invia', { risposta: RISPOSTE.RIFIUTATA, consegna: false });
  const b = await c.avvia('PROVA-B', '2/B');
  await c.tick();
  await c.tick();
  assert.equal(c.halt()?.state, 'in-pausa', 'finché il ponte ritenta resta in-pausa');
  assert.equal((await avviso(c))?.kind, 'S3', 'e la Linea resta in S3');
  await c.cicli(2);
  const chiamate = c.zebra.chiamate.filter(x => x.action !== 'Stato').map(x => `${x.action}${x.command ? ` ${x.command}` : ''} → ${x.esito?.split(/[ :]/)[0]}`);
  assert.deepEqual(chiamate, ['Invia → INVIATA', 'Comando Pausa → INVIATA', 'Invia → RIFIUTATA', 'Invia → RIFIUTATA', 'Invia → INVIATA', 'Comando Ripresa → INVIATA']);
  assert.equal(c.halt()?.state, 'ripresa');
  await c.postOk(nuovoIdent(b.id, '4/B'));
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS', 'etichetta PROVA-B'], 'il secondo invio di B non manda un altro ~PS');
});

test('ripresa: oltre 60 s di RIFIUTATA (statoWindowsInPausa = non-Normal, N13) = ripresa-mancata, E2, nessun ~PS più tardi', async t => {
  const c = await montaCatena({ valori: { statoWindowsInPausa: 'non-Normal' } });
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  await c.avvia('PROVA-B', '2/B');
  await c.tick();
  assert.equal(c.halt()?.state, 'in-pausa');
  await c.cicli(7, 10_000);
  assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ripresa-mancata', 'etichetta-non-partita']);
  assert.ok(c.zebra.nonArrivato.length >= 6 && c.zebra.nonArrivato.every(n => /etichetta PROVA-B/.test(n.cosa) && /N13/.test(n.perche)));
  const p = await avviso(c);
  assert.deepEqual([p?.kind, p?.tone, p?.testo], ['E2', 'red', LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B')]);
  // Windows torna Normal: l'etichetta di B esce (tenuta nella Zebra in pausa) ma il ponte non manda più ~PS.
  c.zebra.imposta('statoWindowsInPausa', 'Normal');
  await c.cicli(3);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B'], 'nessun ~PS più tardi');
  assert.equal(c.halt()?.state, 'ripresa-mancata');
});

test('«Annulla: non era l\'ultima» prima e dopo il ~PP', async t => {
  await t.test('prima del ~PP (prima della lettura del ponte): annullata senza comando', async () => {
    const c = await montaCatena();
    try {
      const a = await conA(c);
      assert.equal((await c.tocco(a.id)).status, 200);
      assert.equal((await avviso(c))?.canCancel, true, '«Annulla» in S1');
      await c.postOk(annulla(a.id));
      await c.cicli(2);
      assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['annullata', 'senza-comando']);
      assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A'], 'nessun comando');
      const p = await avviso(c);
      assert.deepEqual([p?.kind, p?.tone, p?.testo], ['annullata', 'amber', LAST_LABEL_TEXTS.cancelNoCommand]);
      const n0 = c.applicatore.cartoni.length;
      c.cartoni(2, 'PROVA-A');
      await c.tick();
      assert.deepEqual(c.applicatore.cartoni.slice(n0).map(x => x.etichetta?.prodotto), ['PROVA-A', 'PROVA-A']);
    } finally { await c.close(); }
  });
  await t.test('dopo il ~PP: ~PS senza etichetta nuova, annullata (ripresa-inviata)', async () => {
    const c = await montaCatena();
    try {
      const a = await conA(c);
      await inPausa(c, a);
      assert.equal((await avviso(c))?.canCancel, true, '«Annulla» in S2');
      c.cartoni(1, 'PROVA-A');
      await c.tick();
      await c.postOk(annulla(a.id));
      await c.cicli(2);
      assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', '~PS']);
      assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['annullata', 'ripresa-inviata']);
      const p = await avviso(c);
      assert.deepEqual([p?.kind, p?.tone], ['annullata', 'green']);
      assert.doesNotMatch(p!.testo, /ripartit/i);
      const n0 = c.applicatore.cartoni.length;
      c.cartoni(2, 'PROVA-A');
      await c.tick();
      assert.deepEqual(c.applicatore.cartoni.slice(n0).map(x => x.etichetta?.prodotto), ['PROVA-A', 'PROVA-A'], 'A sui cartoni di A');
      assert.equal(c.applicatore.cartoni[n0 - 1].etichetta, null, 'il cartone passato durante la pausa: nessuna etichetta');
    } finally { await c.close(); }
  });
});

test('codaVersoZebraInPausa = resta (N6): etichetta di B non inviata = nessun ~PS, E2; secondo «Ultima etichetta» rifiutato finché lo stop di prima è aperto', async t => {
  const c = await montaCatena({ valori: { codaVersoZebraInPausa: 'resta' } });
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.chiudi();
  const b = await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ripresa-mancata', 'etichetta-non-partita']);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP'], 'nessun ~PS');
  assert.deepEqual(c.zebra.nonArrivato.map(n => n.perche), ['rimasto nella coda di Windows e tolto (N6)']);
  const p = await avviso(c);
  assert.deepEqual([p?.kind, p?.tone, p?.testo], ['E2', 'red', LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B')]);
  const stop = await stopDi(c, a.id);
  assert.deepEqual(p?.done, { sessionId: a.id, stopId: stop.id });
  assert.equal((await c.pagina()).pulsante, false);
  const rifiuto = await c.post(tap(b.id));
  assert.deepEqual([rifiuto.status !== 200, rifiuto.body.code], [true, 'label-stop-open'], 'secondo «Ultima etichetta» rifiutato');
  await c.postOk(fatto(a.id, stop.id));
  assert.equal(await avviso(c), null);
  assert.equal((await c.post(tap(b.id))).status, 200, 'dopo «Fatto» si può chiedere di nuovo');
});

test('Annulla con codaVersoZebraInPausa = resta (N6): il ~PS di Annulla resta nella coda = ripresa-mancata, E2', async t => {
  const c = await montaCatena({ valori: { codaVersoZebraInPausa: 'resta' } });
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  await c.postOk(annulla(a.id));
  await c.cicli(2);
  assert.deepEqual([c.halt()?.state, c.halt()?.cause], ['ripresa-mancata', 'ripresa-non-riuscita']);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP']);
  assert.deepEqual(c.zebra.nonArrivato.map(n => n.cosa), ['~PS']);
  assert.equal(c.zebra.inPausa, true);
  const p = await avviso(c);
  assert.deepEqual([p?.kind, p?.tone], ['E2', 'red']);
  assert.match(p!.testo, /^Comando di ripresa non riuscito alle hh:mm\. Guarda la spia PAUSE della Zebra: se è gialla premi PAUSE, se è spenta non toccarla\.$/);
});

test('Zebra spenta e riaccesa durante la pausa (N8): niente pausa né memoria; B esce subito, ~PS senza effetto; nessun cartone sbagliato', async t => {
  const c = await montaCatena();
  t.after(() => c.close());
  const a = await conA(c);
  await inPausa(c, a);
  c.zebra.spegnimento();
  c.cartoni(2, VUOTO);
  await c.tick();
  assert.deepEqual(c.applicatore.totali()[VUOTO], { cartoni: 2, nessuna: 2, conEtichetta: {} }, 'senza memoria della ristampa: nessuna etichetta');
  await c.chiudi();
  await c.avvia('PROVA-B', '2/B');
  await c.cicli(2);
  assert.deepEqual(c.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
  assert.ok(c.zebra.eventi.some(e => /~PS con la Zebra non in pausa: nessun effetto/.test(e.cosa)));
  assert.equal(c.zebra.inPausa, false);
  assert.equal((await avviso(c))?.kind, 'S4');
  c.cartoni(3, 'PROVA-B');
  await c.tick();
  assert.deepEqual(c.applicatore.totali()['PROVA-B'], { cartoni: 3, nessuna: 0, conEtichetta: { 'PROVA-B': 3 } });
});

test('C12: conteggio identico con e senza la funzione (stessi cartoni simulati, stessi numeri nel gestionale)', async t => {
  const conteggi: Record<string, number>[] = [];
  for (const chiave of [true, false]) {
    const c = await montaCatena({ chiave });
    t.after(() => c.close());
    const { toccata } = await scenarioCompleto(c);
    assert.equal(toccata.status === 200, chiave, chiave ? 'tocco accettato' : 'tocco rifiutato senza la funzione');
    await c.chiudi();
    conteggi.push(Object.fromEntries((await c.stato()).sessions.map(s => [s.productCode, s.cartons])));
  }
  assert.deepEqual(conteggi[0], { 'PROVA-A': 13, 'PROVA-B': 5 });
  assert.deepEqual(conteggi[1], conteggi[0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// TABELLA DELLE VARIANTI (brief, parte 3): tutte le righe, in npm test (circa 6 s). Ogni riga controlla l'esito ATTESO scritto
// in tests/helpers/varianti-ultima.ts, non la riuscita: le righe che falliscono restano e si contano nel rapporto.
// ---------------------------------------------------------------------------------------------------------------------
/** Sequenza attesa alla Zebra finta: ~PP prima dell'etichetta di B, ~PS dopo; le righe in più che cambiano la sequenza. */
const SEQUENZA_BASE = ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS'];
const SEQUENZA_ATTESA: Record<string, string[]> = {
  P1: ['etichetta PROVA-A', '~PP'], // etichetta di B rimasta nella coda di Windows: nessun ~PS
  P2: ['etichetta PROVA-A', '~PP'], // etichetta di B RIFIUTATA: nessun ~PS
  P7: ['etichetta PROVA-A', 'etichetta PROVA-B', '~PS'], // ~PP perso nel riavvio
  P8: ['etichetta PROVA-A', 'etichetta PROVA-B', '~PS'],
  P9: ['etichetta PROVA-A', 'etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS'], // nuovo IDENT. di A prima del tocco
  P10: ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS', 'etichetta PROVA-C'],
};

test('tabella delle varianti: ristampaInPausa × applicatore × tocco × latenza 1/5/14 s, più le righe in più; esito = atteso', async t => {
  const tutte = righe();
  assert.equal(tutte.filter(r => r.gruppo === 'varianti').length, 2 * 2 * 2 * LATENZE_MS.length, '24 combinazioni');
  assert.ok(tutte.every(r => r.atteso && r.atteso !== '?'), 'un esito atteso per ogni riga');
  for (const r of tutte) {
    await t.test(`${r.id} · ${nomeRiga(r)}`, async () => {
      const x = await eseguiRiga(r);
      assert.equal(x.esito, r.atteso);
      assert.deepEqual(x.vietati, [], 'C4: nessun comando vietato in nessuna riga');
      const cartoniA = x.cartoni.filter(k => k.prodotto === 'PROVA-A' || k.prodotto.startsWith('vuoto')).length;
      assert.equal(x.contati['PROVA-A'], cartoniA, 'C12: il gestionale ha i cartoni passati dalle fotocellule durante A');
      // Il ~PP deve arrivare alla Zebra finta alla latenza della riga, e la sequenza intera deve essere quella del fermo: senza
      // queste due righe metà della tabella darebbe lo stesso esito anche con il ponte che non manda mai ~PP né ~PS.
      if (r.id === 'P7' || r.id === 'P8') assert.equal(x.ppDopoS, null, '~PP mai arrivato (stop «incerta»)');
      else assert.equal(x.ppDopoS, r.latenzaMs / 1000, '~PP alla latenza della riga');
      assert.deepEqual(x.sequenza, SEQUENZA_ATTESA[r.id] ?? SEQUENZA_BASE, 'C4: sequenza ricevuta dalla Zebra finta');
      assert.equal(x.halt, r.id === 'P1' || r.id === 'P2' ? 'ripresa-mancata (etichetta-non-partita)' : 'ripresa', 'stato finale di «Ultima etichetta» nel ponte');
      if (r.gruppo === 'varianti') assert.deepEqual(x.arriviVuotiS, [3.7, 5.7, 7.7], 'cartoni vuoti all\'applicatore come scritto nel rapporto e nei perché');
      if (r.id === 'P1' || r.id === 'P2') assert.match(x.esito, /^FALLISCE: Zebra ferma, E2 /);
      if (r.id === 'P2') assert.match(x.esito, / 6\d s dopo l'avvio/, 'E2 dopo 60 s di RIFIUTATA');
      if (r.id === 'P1') assert.match(x.esito, / 16 s dopo l'avvio/, 'E2 dopo i 15 s di attesa nella coda di Windows');
      if (r.id === 'P6') {
        assert.equal(x.paginaDopoB.kind, 'S4');
        assert.match(x.paginaDopoB.testo ?? '', /controlla che la spia PAUSE sia spenta/);
        assert.equal(x.testiPagina.some(testo => /ripartit/i.test(testo)), false, 'mai «ripartita»');
      }
      if (r.id === 'P7') {
        assert.equal(x.categoria === 'ETICHETTA SBAGLIATA', false, 'mai ETICHETTA SBAGLIATA');
        assert.ok(x.cartoni.some(k => k.prodotto === 'PROVA-B' && !k.etichetta), 'ETICHETTA MANCANTE sui cartoni di B');
        assert.equal(x.ppDopoS, null, '~PP mai arrivato');
      }
    });
  }
});

test.todo('«Rimanda etichetta» rifiutata durante lo stop («Prima annulla «Ultima etichetta»»): G3-3 non è su questo ramo (decisione 10), si aggiunge al ribasamento');

test('guardia (C11): nessun powershell.exe e nessuna porta 9100 in tutto il file', () => {
  assert.deepEqual(guardia.violazioni.map(v => v.cosa), []);
});
