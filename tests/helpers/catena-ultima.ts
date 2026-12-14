/**
 * Catena intera di «Ultima etichetta» (G4-4), SOLO per prove e per lo script del rapporto. Solo dati PROVA.
 *
 * Montaggio (brief, parte 3, «Catena intera: come si monta»):
 * 1. server HTTP solo su 127.0.0.1 (porta scelta dal sistema) con la route vera del ponte (/api/devices/production) e il
 *    dominio vero su un archivio SQLite di prova con le migrazioni vere; le route del gestionale (workspace, live, devices)
 *    si chiamano direttamente, come in tests/bridge-e2e.test.ts;
 * 2. createSimulation (bridge/core/sim-harness.mjs, opzioni di G4-3) con serverUrl, fetchImpl (involucro di fetch che si
 *    può far cadere: rete.giu), token e linea del dispositivo creato con POST /api/devices, labelSender = sender della
 *    Zebra finta, stampa automatica con la chiave printer.lastLabelStop accesa (patch, mai un file);
 * 3. BridgeService vero, PLC simulato con passCarton (avvolto dall'applicatore finto), restart(), route vere, Zebra finta e
 *    applicatore finto: tutto sullo stesso orologio simulato del ponte (sim.clock).
 *
 * Orologio: le route e il dominio usano l'orologio vero (new Date() nella route del ponte, in commit e in recordHeartbeat) e
 * non accettano un orologio finto; il ponte sì (sim.clock). Scadenze (notAfter) ed età del heartbeat corrono quindi in tempo
 * vero, tramite lo scarto serverTime − ora del ponte; il tempo simulato muove solo il ponte (letture, heartbeat, i 60 s della
 * ripresa), i cartoni, l'applicatore e la Zebra finta. Decisione 12: recordHeartbeat salva al massimo un heartbeat ogni 5 s
 * veri, quindi fetchImpl porta indietro device_status.last_seen_at di 6 s prima di ogni POST heartbeat.
 *
 * Registri per il rapporto: catena.registro (righe in ora simulata), catena.zebra (ricevuto, vietati, nonArrivato, eventi),
 * catena.applicatore (cartoni e totali), catena.passi (stati della pagina Linea calcolati da lib/last-label.ts).
 */
import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Action, Session, State } from '../../lib/domain.ts';
import type { Live } from '../../lib/live.ts';
import { lastLabelAlert, lastLabelButtonVisible, type LastLabelAlert } from '../../lib/last-label.ts';
import { loadRoute, setEnv, sqliteDb, type TestDb } from './d1.ts';
import { createSimulation } from '../../bridge/core/sim-harness.mjs';
import { ZebraFinta, creaSenderFinto } from '../../bridge/tests/helpers/zebra-finta.mjs';
import { ApplicatoreFinto } from '../../bridge/tests/helpers/applicatore-finto.mjs';
import { RegistroSimulazione } from '../../bridge/tests/helpers/registro-sim.mjs';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const owner = { 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

/** Lotto e scadenza espliciti: le etichette e il rapporto non dipendono dal giorno vero. */
export const LOTTO_PROVA = '261214';
export const SCADENZA_PROVA = '2099-12-31';
export const OPERATORE_PROVA = 'Operatore PROVA';

/**
 * Modello ZPL PROVA come quelli di ZebraDesigner: un blocco di impostazioni con ^JUS (che il ponte non deve mai mandare) e
 * il blocco dell'etichetta con nome, scadenza a orologio, lotto di 6 cifre e IDENT.
 */
export const modelloProva = (code: string) => [
  '^XA~TA000~JSN^LT0^MNW^MTT^PON^PMN^LH0,0^JMA^PR4,4~SD15^JUS^LRN^CI27^PA0,1,1,0^XZ',
  '^XA', '^PW1181', '^LL945',
  `^FT1100,900^A0I,60,60^FH\\^CI28^FDCROSTATINA ${code}^FS^CI27`,
  '^SLS,5^SO2,0,0,1,0,0,0',
  '^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27',
  '^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27',
  '^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27',
  '^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27',
  '^PQ1,0,1,Y^XZ', '',
].join('\r\n');

export type OpzioniCatena = {
  /** Interruttori della Zebra finta (bridge/tests/helpers/zebra-finta.mjs). */
  valori?: Record<string, string>;
  /** Ritardo fotocellule → applicatore, in ms simulati (N11). */
  ritardoMs?: number;
  /** Chiave printer.lastLabelStop del ponte (accesa di base). */
  chiave?: boolean;
  /** Heartbeat del ponte in ms simulati (1 s: lo stato del ponte arriva alla pagina al ciclo dopo). */
  heartbeatMs?: number;
  /** Prodotti PROVA da creare, con il loro modello. */
  prodotti?: string[];
  /**
   * Lettura del gestionale del ponte in ms simulati (intervals.syncMs; 1 s di base). Con 10 s (come sul PC del reparto) si
   * prova «prima della lettura del ponte»: tocco, CHIUDI e «Avvia» di B tra due letture.
   */
  letturaMs?: number;
};

export type StatoPagina = { alert: LastLabelAlert | null; pulsante: boolean; state: State; live: Live | null; serverNow: number };

/** Testo della pagina senza le ore vere (S2, S3, S4 le contengono): il rapporto resta riproducibile. */
export const testoSenzaOre = (text: string) => text.replace(/\b\d{2}:\d{2}\b/g, 'hh:mm').replace(/\b\d{2}\/\d{2}\b/g, 'gg/mm');

/**
 * Raccolta per il rapporto (npm run sim:ultima-etichetta): lo script la accende e fa girare il file di prova nello stesso
 * processo; ogni catena montata resta qui con il nome della prova che la monta (registro, Zebra finta, applicatore), così il
 * rapporto mostra la tabella di ogni caso difficile senza rifarlo. Spenta in npm test.
 */
export const raccoltaRapporto: { attiva: boolean; nome: string; catene: { nome: string; catena: Catena }[] } = { attiva: false, nome: '', catene: [] };

export async function montaCatena(opzioni: OpzioniCatena = {}) {
  const { valori = {}, ritardoMs = 0, chiave = true, heartbeatMs = 1000, prodotti = ['PROVA-A', 'PROVA-B', 'PROVA-C'], letturaMs = 1000 } = opzioni;
  const t: TestDb = await sqliteDb(); setEnv(t.db);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const liveRoute = await loadRoute<{ GET: Route['GET'] }>('app/api/workspace/live/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const response = req.url === '/api/devices/production' ? await (req.method === 'GET' ? production.GET : production.POST)(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ultima-etichetta-sim-'));
  const templatesDir = join(dir, 'modelli PROVA');
  await mkdir(templatesDir, { recursive: true });

  const read = async () => (await (await workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json()) as { state: State; version: number };
  /** Richiesta già pronta (stessa versione e stesso requestId: un doppio tocco o un nuovo tentativo della pagina). */
  const postRaw = async (body: { action: Action; expectedVersion: number; requestId: string }) => {
    const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() as { state?: State; error?: string; code?: string; duplicate?: boolean } };
  };
  /** Azione del gestionale come la manda la pagina (versione letta subito prima). */
  const post = async (action: Action) => postRaw({ action, expectedVersion: (await read()).version, requestId: 'req-' + randomUUID() });
  const postOk = async (action: Action) => {
    const r = await post(action);
    if (r.status !== 200 || !r.body.state) throw new Error(`${action.type} rifiutata: ${r.status} ${r.body.error ?? ''}`);
    return r.body.state;
  };

  for (const code of prodotti) {
    const zpl = modelloProva(code);
    await writeFile(join(templatesDir, `PROVA__${code}.zpl`), zpl, 'utf8');
    await postOk({ type: 'product.add', product: { code, name: `Crostatina ${code}`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action);
  }
  await postOk({ type: 'labels.import', labels: prodotti.map(code => ({ id: `prova-${code}`, folder: 'PROVA', name: `${code}.nlbl`, codes: [code], status: 'ok', zplFile: `PROVA__${code}.zpl`, zplSha256: createHash('sha256').update(Buffer.from(modelloProva(code), 'utf8')).digest('hex') })) } as Action);
  await postOk({ type: 'settings.update', settings: { productionArea: 'Cella PROVA', labelPrint: 'automatica', lastLabelButton: true } } as Action);
  const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string; device: { id: string; line: string } };

  // Rete che cade (C10) e heartbeat sempre salvati (decisione 12).
  const rete = { giu: false, richieste: 0, heartbeat: 0 };
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    rete.richieste++;
    if (rete.giu) throw new TypeError('fetch failed (rete PROVA giù)');
    if (init.method === 'POST' && typeof init.body === 'string' && init.body.includes('"type":"heartbeat"')) {
      rete.heartbeat++;
      const back = new Date(Date.now() - 6_000).toISOString();
      await t.db.prepare('UPDATE device_status SET last_seen_at = ? WHERE last_seen_at > ?').bind(back, back).run();
    }
    return fetch(url, init);
  };

  // Orologio simulato condiviso: lo crea createSimulation; Zebra, applicatore e registro lo leggono da lì.
  const clockRef: { t: number } = { t: 0 };
  const registro: RegistroSimulazione = new RegistroSimulazione({ clock: clockRef, inPausa: () => zebra.inPausa });
  const zebra: ZebraFinta = new ZebraFinta({ clock: clockRef, registro, valori });
  let applicatore: ApplicatoreFinto | null = null;
  // Prima di ogni invio e di ogni cambio della Zebra (spegnimento, interruttori) arrivano i cartoni già dovuti.
  zebra.prima = () => applicatore?.avanza();
  const sender = creaSenderFinto(zebra);
  const sim = await createSimulation({
    dataDir: join(dir, 'ponte'), labelSender: sender, serverUrl: origin, fetchImpl, token: created.token, line: created.device.line,
    patch: (c: { intervals: Record<string, number> }) => ({ ...c, intervals: { ...c.intervals, heartbeatMs, syncMs: letturaMs }, printer: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA', lastLabelStop: chiave } }),
  });
  // Lo stesso oggetto orologio del ponte (sim.clock) per tutti.
  Object.defineProperty(clockRef, 't', { get: () => sim.clock.t, set: v => { sim.clock.t = v; } });
  registro.inizio();
  applicatore = new ApplicatoreFinto({ zebra, clock: sim.clock, registro, ritardoMs }).collega(sim.plc);
  const app = applicatore;
  sim.start();

  /** Aspetta (tempo vero, al massimo 3 s) che la coda dell'etichettatrice sia ferma o in attesa di un invio trattenuto. */
  const settle = async () => {
    const end = Date.now() + 3_000;
    for (;;) {
      const p = sim.service.printer;
      if (zebra.trattenuta) return;
      if (!p.busy && !p.checking && !p.queue.length) {
        await new Promise(r => setImmediate(r));
        if (!p.busy && !p.checking && !p.queue.length && !zebra.trattenuta) return;
      }
      if (Date.now() > end) throw new Error('catena: la coda dell\'etichettatrice non si ferma');
      await new Promise(r => setTimeout(r, 2));
    }
  };
  /** Stato di «Ultima etichetta» nel ponte: ogni cambio diventa una riga del registro. */
  let haltVisto = '';
  const segnaPonte = () => {
    const h = sim.service?.printer?.status().halt as { state: string; cause: string | null } | null | undefined;
    const now = h ? `${h.state}${h.cause ? ` (${h.cause})` : ''}` : '';
    if (now !== haltVisto) { haltVisto = now; if (now) registro.passo(`Ponte: «Ultima etichetta» ${now}`); }
  };
  /** Un ciclo del ponte dopo `ms` simulati, poi la coda dell'etichettatrice ferma. */
  const tick = async (ms = 1_000) => { sim.advance(ms); app.avanza(); await sim.service.cycle(); await settle(); app.avanza(); segnaPonte(); };
  const cicli = async (n: number, ms = 1_000) => { for (let i = 0; i < n; i++) await tick(ms); };
  /** Cartoni che passano dalle fotocellule (e poi dall'applicatore): prodotto = quello che passa davvero. */
  const cartoni = (n: number, prodotto: string) => { app.prodotto = prodotto; sim.cartons(n); };
  const stato = async () => (await read()).state;
  const live = async () => (await (await liveRoute.GET(new Request(origin + '/api/workspace/live', { headers: owner }))).json()) as { serverTime: string; live: Live | null };
  const attiva = (st: State): Session | undefined => st.sessions.find(s => s.status === 'active');
  /**
   * Pagina Linea come la calcola la pagina: avviso di «Ultima etichetta» e pulsante sulla lavorazione aperta.
   * noRead = la rete della pagina è giù (nessuna lettura nuova dopo un ritorno: dato del ponte non aggiornato);
   * dopoMs = la stessa pagina guardata più tardi (per esempio il giorno dopo), con lo stesso dato.
   */
  const pagina = async ({ noRead = false, dopoMs = 0 }: { noRead?: boolean; dopoMs?: number } = {}): Promise<StatoPagina> => {
    const st = await stato(); const lv = await live();
    const serverNow = Date.parse(lv.serverTime) + dopoMs;
    const session = attiva(st);
    return { alert: lastLabelAlert({ state: st, live: lv.live, serverNow, noRead }), pulsante: session ? lastLabelButtonVisible({ state: st, session, live: lv.live, serverNow, noRead }) : false, state: st, live: lv.live, serverNow };
  };
  /** Pagina segnata nel registro: «Pagina Linea: S2 · …» (ore vere tolte). */
  const passi: { t: number; kind: string | null; testo: string | null; pulsante: boolean }[] = [];
  const guardaPagina = async (dove: string, opzioniPagina: { noRead?: boolean; dopoMs?: number } = {}) => {
    const p = await pagina(opzioniPagina);
    passi.push({ t: sim.clock.t, kind: p.alert?.kind ?? null, testo: p.alert ? testoSenzaOre(p.alert.text) : null, pulsante: p.pulsante });
    registro.passo(`Pagina Linea (${dove}): ${p.alert ? `${p.alert.kind} «${testoSenzaOre(p.alert.text)}»` : 'nessun avviso'}${p.pulsante ? ', pulsante «Ultima etichetta» visibile' : ''}`);
    return p;
  };
  /** Avvio di una lavorazione da contapezzi (come la schermata di avvio), poi un ciclo del ponte. */
  const avvia = async (code: string, ident: string) => {
    const st = await postOk({ type: 'production.start', ident, code, operator: OPERATORE_PROVA, lotCode: LOTTO_PROVA, expiry: SCADENZA_PROVA, counting: 'device' } as Action);
    const session = attiva(st)!;
    registro.passo(`Avvio di ${code} (IDENT. ${ident}, stampa automatica)`);
    return session;
  };
  /** «Ultima etichetta» con conferma (come la pagina): risposta del gestionale. */
  const tocco = async (sessionId: string) => {
    const r = await post({ type: 'production.labelLast', sessionId, operator: OPERATORE_PROVA } as Action);
    registro.passo(r.status === 200 ? '«Ultima etichetta» toccata e confermata: richiesta registrata' : `«Ultima etichetta» rifiutata dal gestionale (${r.body.code ?? r.status})`);
    return r;
  };
  /** CHIUDI dal pulsante del LOGO! simulato: richiesta, sensori liberi e stabili, chiusura trasmessa. */
  const chiudi = async () => {
    const open = attiva(await stato());
    registro.passo('CHIUDI premuto (pulsante del LOGO! simulato)');
    sim.plc.pressClose();
    await tick(100); await tick(600); await tick(1_000);
    const closed = open ? (await stato()).sessions.find(s => s.id === open.id) : undefined;
    registro.passo(closed?.status === 'closed' ? `Lavorazione di ${closed.productCode} chiusa dal ponte: ${closed.cartons} cartoni contati dalle fotocellule` : 'CHIUDI: nessuna lavorazione chiusa');
    return closed;
  };
  const close = async () => {
    try { await sim.close(); } catch { /* già chiusa */ }
    await new Promise<void>(resolve => server.close(() => resolve()));
    await t.close();
    await rm(dir, { recursive: true, force: true });
  };
  /**
   * Decisione 11: le route non accettano un orologio finto, quindi «scaduto» si prova scrivendo nei dati PROVA un notAfter già
   * passato per lo stop di questa lavorazione (la riga dell'archivio di prova, come la leggono la GET del ponte e la pagina).
   */
  const scadi = async (sessionId: string) => {
    const row = await t.db.prepare('SELECT payload FROM workspaces WHERE id = ?').bind('prima-colazione').first<{ payload: string }>();
    const st = JSON.parse(row!.payload) as State;
    const session = st.sessions.find(s => s.id === sessionId);
    if (!session?.label?.stop) throw new Error('scadi: nessuna «Ultima etichetta» in questa lavorazione');
    session.label.stop.notAfter = new Date(Date.now() - 1_000).toISOString();
    await t.db.prepare('UPDATE workspaces SET payload = ? WHERE id = ?').bind(JSON.stringify(st), 'prima-colazione').run();
    registro.passo(`Richiesta di ${session.productCode} scaduta (notAfter già passato nei dati PROVA)`);
  };
  /** Righe di ponte.log del ponte simulato (cartella dei dati della simulazione). */
  const logPonte = async () => (await readFile(join(dir, 'ponte', 'log', 'ponte.log'), 'utf8')).split('\n').filter(Boolean);
  /** Stato di «Ultima etichetta» nel ponte (printer.halt), o null. */
  const halt = () => sim.service.printer.status().halt as { state: string; cause: string | null; stopId: string; at: string; pausedSince: string | null } | null;
  /** Tutto quello che serve al rapporto, in ora simulata e senza identificativi del gestionale. */
  const riassunto = () => ({
    righe: registro.tabella(), sequenza: zebra.sequenza(), vietati: zebra.vietati.map(v => `${v.testo} (${v.motivo})`),
    nonArrivato: zebra.nonArrivato.map(n => `${n.cosa}: ${n.perche}`), ristampe: { ...zebra.ristampe },
    serviceRequired: zebra.serviceRequired.length, totali: app.totali(), passi: [...passi],
  });
  const catena = { t, sim, zebra, applicatore: app, registro, rete, origin, token: created.token, line: created.device.line, passi, post, postRaw, postOk, read, scadi, logPonte, stato, live, pagina, guardaPagina, avvia, tocco, chiudi, tick, cicli, cartoni, settle, halt, riassunto, close };
  if (raccoltaRapporto.attiva) raccoltaRapporto.catene.push({ nome: raccoltaRapporto.nome, catena });
  return catena;
}
export type Catena = Awaited<ReturnType<typeof montaCatena>>;

/** Prodotto che passa davvero dopo l'ultimo cartone di A: i cartoni «vuoti» dello scenario. */
export const VUOTO = 'vuoto dopo l\'ultima di PROVA-A';

/** Fotografia dopo un passo: cosa ha ricevuto la Zebra finta, pausa, pagina Linea, stato del ponte, cartoni passati. */
export type Fase = { nome: string; t: number; sequenza: string[]; inPausa: boolean; pagina: { kind: string | null; testo: string | null; pulsante: boolean }; halt: string | null; cartoni: number };

export type OpzioniScenario = {
  cartoniA?: number; vuoti?: number; cartoniB?: number;
  /** Tempo simulato tra il tocco e la lettura del ponte che manda il ~PP (N10: lettura, PowerShell, coda). Almeno 1 s. */
  latenzaMs?: number;
  /** Quanti dei cartoni «vuoti» passano dalle fotocellule durante la latenza (gli altri dopo S2), uno ogni intervalloMs. */
  vuotiDuranteLatenza?: number; intervalloMs?: number;
  /**
   * Momento del tocco: «dopo» = l'ultimo cartone di A ha già l'etichetta (regola della conferma); «mentre-arriva» = l'ultimo
   * cartone di A è passato dalle fotocellule ma non è ancora all'applicatore (serve ritardoMs > 0 nella catena).
   */
  tocco?: 'dopo' | 'mentre-arriva';
  /**
   * Cartoni «vuoti» a orario fisso dopo il tocco (tabella delle varianti): passano dalle fotocellule a tocco + k × vuotiOgniMs
   * (k = 1…vuoti), qualunque sia la latenza; il ponte legge a tocco + latenzaMs. Così è la latenza a decidere quanti cartoni
   * arrivano all'applicatore prima del ~PP. Senza questa opzione: vuotiDuranteLatenza, poi gli altri dopo S2 (scenario di base).
   */
  vuotiOgniMs?: number;
  /** Momenti in cui una riga della tabella delle varianti cambia qualcosa (Zebra, ponte, coda), sulla stessa catena. */
  primaDelTocco?: (c: Catena, a: Session) => Promise<void> | void;
  /** Subito dopo la lettura del ponte che porta lo stop (prima del ciclo dopo): per esempio il riavvio a metà del ~PP. */
  allaLettura?: (c: Catena) => Promise<void> | void;
  /** Dopo S2 (Zebra in pausa): per esempio lo spegnimento della Zebra (N8). */
  inPausa?: (c: Catena) => Promise<void> | void;
  /** Prima dell'avvio di B (per esempio una risposta preparata della Zebra finta per l'etichetta di B). */
  primaDiB?: (c: Catena) => Promise<void> | void;
  /** Subito dopo l'avvio di B, prima dei cicli del ponte. */
  dopoAvvioB?: (c: Catena, b: Session) => Promise<void> | void;
  /**
   * Dopo l'avvio di B il ponte gira finché «Ultima etichetta» non ha un esito (ripresa, ripresa-mancata…), al massimo
   * questo tempo simulato: serve alle righe con i 60 s di tentativi della ripresa (N13).
   */
  attesaRipresaMaxMs?: number;
};

/**
 * Scenario completo (brief, parte 3), passo per passo, sulla catena intera:
 * 1. stampa automatica accesa, pulsante acceso, ponte nuovo con la capability; 2. avvio di PROVA-A (IDENT. 1/A), 10 cartoni;
 * 3. «Ultima etichetta» sul cartone 10, con conferma (S1); 4. il ponte legge e manda ~PP (S2); 5. 3 cartoni «vuoti»;
 * 6. CHIUDI dal LOGO! simulato; 7. schermata di avvio (S3); 8. avvio di PROVA-B (IDENT. 2/B): etichetta di B tenuta, ~PS (S4);
 * 9. 5 cartoni di B. Restituisce una fotografia per passo; le verifiche le fa chi chiama (prova o rapporto).
 */
export async function scenarioCompleto(c: Catena, o: OpzioniScenario = {}) {
  const { cartoniA = 10, vuoti = 3, cartoniB = 5, latenzaMs = 1_000, vuotiDuranteLatenza = 0, intervalloMs = 2_000, tocco = 'dopo', vuotiOgniMs, attesaRipresaMaxMs = 75_000 } = o;
  if (latenzaMs < 1_000) throw new Error('scenario: latenza almeno 1 s (una lettura del ponte simulato)');
  if (!(vuotiDuranteLatenza >= 0 && vuotiDuranteLatenza <= vuoti)) throw new Error('scenario: vuotiDuranteLatenza fra 0 e vuoti');
  if (vuotiOgniMs === undefined && vuotiDuranteLatenza * intervalloMs >= latenzaMs) throw new Error('scenario: i cartoni durante la latenza devono passare prima della lettura del ponte');
  if (vuotiOgniMs !== undefined && !(vuotiOgniMs > 0)) throw new Error('scenario: vuotiOgniMs maggiore di zero');
  // Dopo un gruppo di cartoni si aspetta che arrivino tutti all'applicatore (ritardo fotocellule → applicatore).
  const pausa = 1_000 + c.applicatore.ritardoMs;
  const fasi: Record<string, Fase> = {};
  const fase = async (nome: string, dove: string) => {
    const p = await c.guardaPagina(dove);
    fasi[nome] = { nome, t: c.sim.clock.t, sequenza: c.zebra.sequenza(), inPausa: c.zebra.inPausa, pagina: { kind: p.alert?.kind ?? null, testo: p.alert ? testoSenzaOre(p.alert.text) : null, pulsante: p.pulsante }, halt: c.halt()?.state ?? null, cartoni: c.applicatore.cartoni.length };
    return p;
  };
  // 1. Ponte nuovo acceso: prima lettura del PLC e primo heartbeat con la capability.
  c.registro.passo(`Ponte nuovo acceso: stampa automatica, chiave printer.lastLabelStop accesa, pulsante acceso in Configurazione; ritardo fotocellule → applicatore ${String(c.applicatore.ritardoMs / 1000).replace('.', ',')} s, tocco «${tocco}», latenza ${latenzaMs / 1000} s`);
  await c.cicli(2);
  await fase('pronto', 'nessuna lavorazione aperta');
  // 2. Avvio di A: l'etichetta di A va alla Zebra finta, poi 10 cartoni.
  const a = await c.avvia('PROVA-A', '1/A');
  await c.cicli(2);
  if (tocco === 'dopo') {
    c.cartoni(cartoniA, 'PROVA-A');
    await c.tick(pausa);
    await o.primaDelTocco?.(c, a);
    await fase('A', 'lavorazione di PROVA-A, ultimo cartone etichettato');
  } else {
    // L'ultimo cartone di A passa dalle fotocellule e il tocco arriva subito, prima che il cartone sia all'applicatore.
    if (!(c.applicatore.ritardoMs > 0)) throw new Error('scenario: «mentre-arriva» vuole un ritardo fotocellule → applicatore');
    c.cartoni(cartoniA - 1, 'PROVA-A');
    await c.tick(pausa);
    await o.primaDelTocco?.(c, a);
    c.cartoni(1, 'PROVA-A');
    await fase('A', 'lavorazione di PROVA-A, ultimo cartone tra fotocellule e applicatore');
  }
  // 3. «Ultima etichetta» dopo l'ultimo cartone, con conferma.
  const toccata = await c.tocco(a.id);
  await fase('S1', 'subito dopo il tocco');
  const start = c.sim.clock.t;
  if (vuotiOgniMs === undefined) {
    // 4. Latenza, poi la lettura del ponte: ~PP.
    for (let i = 0; i < vuotiDuranteLatenza; i++) { c.sim.advance(intervalloMs); c.cartoni(1, VUOTO); }
    await c.tick(Math.max(0, start + latenzaMs - c.sim.clock.t));
    await o.allaLettura?.(c);
    await c.tick();
    await fase('S2', 'lavorazione di PROVA-A dopo la lettura del ponte');
    await o.inPausa?.(c);
    // 5. Cartoni «vuoti» (ritardo o cartone dimenticato): nessuno deve ricevere l'etichetta di A.
    c.cartoni(vuoti - vuotiDuranteLatenza, VUOTO);
  } else {
    // 4-5. Cartoni vuoti a orario fisso dopo il tocco e lettura del ponte a tocco + latenza: prima della lettura il ponte non
    // gira (è la latenza: lettura ogni 10 s, PowerShell, coda), dopo gira come sempre. A parità di ora passa prima il cartone.
    const eventi = [
      ...Array.from({ length: vuoti }, (_, k) => ({ at: start + (k + 1) * vuotiOgniMs, lettura: false })),
      { at: start + latenzaMs, lettura: true },
    ].sort((x, y) => x.at - y.at || Number(x.lettura) - Number(y.lettura));
    let letto = false;
    for (const e of eventi) {
      const dt = Math.max(0, e.at - c.sim.clock.t);
      if (!e.lettura) {
        if (letto) await c.tick(dt); else c.sim.advance(dt);
        c.cartoni(1, VUOTO);
        continue;
      }
      await c.tick(dt);
      letto = true;
      await o.allaLettura?.(c);
      await c.tick();
      await fase('S2', 'lavorazione di PROVA-A dopo la lettura del ponte');
      await o.inPausa?.(c);
    }
  }
  await c.tick(pausa);
  await fase('vuoti', 'dopo i cartoni vuoti');
  // 6. CHIUDI dal pulsante del LOGO! simulato.
  await c.chiudi();
  // 7. Schermata di avvio.
  await c.tick();
  await fase('S3', 'schermata di avvio');
  // 8. Avvio di B: etichetta di B alla Zebra in pausa, poi ~PS.
  await o.primaDiB?.(c);
  const b = await c.avvia('PROVA-B', '2/B');
  await o.dopoAvvioB?.(c, b);
  await c.tick();
  await c.tick();
  // Ripresa con i tentativi (fino a 60 s di RIFIUTATA): il ponte gira finché lo stop non ha un esito.
  for (let atteso = 0; atteso < attesaRipresaMaxMs && ['in-corso', 'in-pausa', 'incerta'].includes(c.halt()?.state ?? '') && !c.zebra.trattenuta; atteso += 1_000) await c.tick();
  await fase('S4', 'lavorazione di PROVA-B');
  // 9. Cartoni di B.
  c.cartoni(cartoniB, 'PROVA-B');
  await c.tick(pausa);
  await fase('B', 'lavorazione di PROVA-B dopo i suoi cartoni');
  return { a, b, toccata, fasi };
}
