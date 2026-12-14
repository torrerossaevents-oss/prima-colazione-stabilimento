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
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { installaGuardia } from '../bridge/tests/helpers/guardia.mjs';
import { montaCatena, scenarioCompleto, VUOTO, LOTTO_PROVA } from './helpers/catena-ultima.ts';
import { LAST_LABEL_TEXTS } from '../lib/last-label.ts';

const guardia = installaGuardia();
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
  assert.equal(guardia.violazioni.length - before, 3, 'tutti e tre segnati');
  guardia.dimentica(3);
});

test('i file della simulazione (Zebra finta, applicatore finto, guardia, registro, catena) NON sono nel pacchetto del ponte', async () => {
  const source = await readFile(new URL('../scripts/package-logo.py', import.meta.url), 'utf8');
  const block = /^FILES = \[([\s\S]*?)^\]/m.exec(source);
  assert.ok(block, 'elenco FILES trovato');
  const files = [...block[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.ok(files.length > 40 && files.includes('bridge/core/sim-harness.mjs') && files.includes('bridge/core/halt.mjs'), 'elenco letto davvero');
  const mine = ['bridge/tests/helpers/zebra-finta.mjs', 'bridge/tests/helpers/applicatore-finto.mjs', 'bridge/tests/helpers/guardia.mjs', 'bridge/tests/helpers/registro-sim.mjs', 'bridge/tests/zebra-finta.test.mjs', 'tests/helpers/catena-ultima.ts', 'tests/ultima-etichetta-sim.test.ts'];
  for (const f of mine) {
    await readFile(new URL(`../${f}`, import.meta.url)); // il file esiste
    assert.equal(files.includes(f), false, `${f} fuori da FILES`);
  }
  assert.equal(files.some(f => f.includes('/helpers/')), false, 'nessuna cartella helpers nel pacchetto');
  // Nessun file del pacchetto carica o cita i file della simulazione: il servizio vero non li può caricare.
  for (const f of files) {
    const text = await readFile(new URL(`../${f}`, import.meta.url), 'latin1');
    assert.doesNotMatch(text, /zebra-finta|applicatore-finto|guardia\.mjs|registro-sim|catena-ultima|tests\/helpers/, `${f} non cita i file della simulazione`);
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

test('guardia (C11): nessun powershell.exe e nessuna porta 9100 in tutto il file', () => {
  assert.deepEqual(guardia.violazioni.map(v => v.cosa), []);
});
