/**
 * Conteggio dal vivo del ponte (ultimo heartbeat). È un conteggio in corso, non un carico di magazzino:
 * i cartoni entrano in magazzino solo alla chiusura della lavorazione.
 */
/** Stato dell'etichettatrice dal ponte (dal ponte 1.4.0). */
export type LivePrinter = { mode: string | null; state: string | null; message: string | null; templates: number | null; lastSentAt?: string | null; queueSuspect?: { at: string | null } | null; lateWarning?: { at: string | null } | null; lastJob: { id: string | null; at: string | null; result: string | null; message: string | null; lotText: string | null; ident: string | null } | null };
/** Contratto 1.2 (docs/CONTRATTO-PONTE-SERVER.md, G1-2): campi facoltativi del ponte nuovo; assente = non noto. */
export type LiveClosePending = { requestValue: number | null; since: string | null; sessionId: string | null; sensors: { a: boolean | null; b: boolean | null } | null };
export type LiveSensors = { a: { covered: boolean | null; since: string | null } | null; b: { covered: boolean | null; since: string | null } | null };
export type LiveUnattributed = { count: number | null; firstAt: string | null; lastAt: string | null };
export type LiveAnom = { total: number | null; atFollow: number | null };
export type LiveLastClose = { sessionId: string | null; anomDelta: number | null; waitedMs: number | null };
export type LiveBridgeFields = {
  /** Ora del server del primo heartbeat salvato con la lavorazione attuale (anche con il ponte 1.4.6). */
  hookedAt?: string | null;
  /** Ora del server dell'ultimo cambio del numero o della lavorazione (anche con il ponte 1.4.6). */
  cartonsChangedAt?: string | null;
  capabilities?: string[] | null; closePending?: LiveClosePending | null; sensors?: LiveSensors | null; total?: number | null;
  unattributed?: LiveUnattributed | null; anom?: LiveAnom | null; lastClose?: LiveLastClose | null; clockSkewMs?: number | null; bridgeStartedAt?: string | null;
};
export type Live = { lastSeenAt: string; at: string | null; plcReachable: boolean; sessionId: string | null; cartons: number | null; queueLength?: number | null; bridgeVersion?: string | null; printer?: LivePrinter | null } & LiveBridgeFields;
/** Intervallo di lettura dal gestionale; il ponte invia un heartbeat ogni ~6 s se configurato così. */
export const LIVE_POLL_MS = 6_000;
/**
 * Pagina Linea (27/11/2026): con una lavorazione da fotocellule aperta si legge ogni 3 s (ritardo massimo
 * ≈ 6 s dell'heartbeat + 3 s, invece di 12 s); senza lavorazione ogni 10 s, solo per lo stato del ponte.
 */
export const LINE_LIVE_POLL_MS = 3_000;
export const LINE_IDLE_POLL_MS = 10_000;
/**
 * Con il ponte agganciato alla lavorazione aperta (live.sessionId uguale e ultimo segnale con meno di LIVE_STALE_MS) la
 * pagina legge sempre ogni secondo (fino al 18/12 ogni 2 s; prima ancora 3), anche con un avviso acceso e dopo ore senza cambi
 * (Teo, 17/12: «il conteggio dei cartoni più immediato», consegna del PC reparto, A1; Teo, 18/12: «lo deve fare appena
 * esce... o lo fai aggiornare ogni secondo»). Non agganciata o con il segnale vecchio: 3 s come prima.
 */
export const LINE_COUNT_POLL_MS = 1_000;
/** Oltre questo ritardo il dato è fermo e la pagina Linea scrive «Ponte non risponde» (ponte chiuso, PC in pausa, finestra bloccata). */
export const LIVE_STALE_MS = 30_000;
/**
 * Pagina Linea, G2-2 (Teo: «in tempo reale è meglio», «rendi tutto il piu immediato possibile»): dopo «Avvia produzione»
 * una lettura al secondo finché il ponte non aggancia, al massimo per 60 s; 10 s dopo 5 minuti senza cambi dei dati del
 * ponte (lavorazione seguita e cartoni) e senza avvisi accesi, solo con un dato fresco del ponte su un'altra lavorazione o
 * su nessuna (con un dato vecchio, oltre LIVE_STALE_MS, mai: 3 s). Con il ponte agganciato (live.sessionId uguale alla lavorazione aperta e ultimo segnale con meno di LIVE_STALE_MS) nessun
 * rallentamento, per quanto tempo sia passato (Teo, 17/12: «anche se sta aperta la lavorazione ma sono ore che non passa
 * niente, il conteggio deve avviarsi subito senza blocchi»; consegna del PC reparto, A1): il primo cartone dopo ore ferme si
 * vede come uno qualunque.
 */
export const LINE_ATTACH_POLL_MS = 1_000;
export const LINE_ATTACH_WINDOW_MS = 60_000;
export const LINE_QUIET_MS = 300_000;
/** Con la versione dell'archivio in /live la pagina Linea rilegge tutto ogni 2 minuti, più a ogni cambio di versione. */
export const LINE_FULL_RELOAD_MS = 120_000;
/** Fra due ricariche per un cambio di versione: al massimo una ogni 15 s, con una ricarica finale per i cambi visti nel frattempo. */
export const LINE_RELOAD_GAP_MS = 15_000;

/**
 * C'è una lettura completa in volo partita da meno di LINE_RELOAD_GAP_MS (G2-2, D2 e D5). Una in volo da più tempo si
 * considera ferma (corpo fermo a metà): non si aspetta e non fa saltare le altre letture. startedAt: performance.now()
 * della partenza di ogni lettura completa ancora in volo.
 */
export function freshLoadInFlight(startedAt: Iterable<number>, now: number): boolean {
  for (const at of startedAt) if (now - at < LINE_RELOAD_GAP_MS) return true;
  return false;
}

/**
 * Ora (performance.now()) della lettura dei 2 minuti (G2-2, D3): 2 minuti dopo l'ultima lettura completa riuscita o, se
 * è più tardi, dopo l'ultima volta che il timer è scattato. Così, se la lettura partita allo scatto resta ferma a metà (o
 * se è saltata o rimandata), la successiva parte comunque 2 minuti dopo.
 */
export function fullReloadAt(lastOkLoad: number, lastFiredAt: number | null): number {
  return Math.max(lastOkLoad, lastFiredAt ?? -Infinity) + LINE_FULL_RELOAD_MS;
}

/** Ora del server in ms, o null se il testo non è un'ora valida. */
const serverMs = (value: string | null | undefined) => { const t = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(t) ? t : null; };

export type LinePollInput = {
  /** Lavorazione aperta qui contata dalle fotocellule (startedAt in ora del server); null se non c'è o se è manuale. */
  run: { id: string; startedAt: string } | null;
  /** C'è un avviso della Linea che può cambiare presto (fastPoll di lineAlerts, G1-3). */
  alertsFast: boolean;
  /**
   * Ora del server adesso in ms (serverNowOf: ora del server dell'ultima lettura /live riuscita più il tempo passato
   * qui, misurato con performance.now()). null = nessuna lettura riuscita: niente regole 2 e 4.
   */
  serverNow?: number | null;
  /**
   * Dato del ponte dell'ultima lettura: lavorazione seguita, ora del server dell'ultimo cambio (contratto 1.2, #59) e
   * dell'ultimo segnale (lastSeenAt: oltre LIVE_STALE_MS il ponte non conta come agganciato, 3 s, e nemmeno la quiete conta).
   */
  live?: { sessionId: string | null; cartonsChangedAt?: string | null; lastSeenAt?: string | null } | null;
  /** Ripiego senza cartonsChangedAt: ora del server in cui la pagina ha visto cambiare lavorazione seguita o cartoni (liveChangeMark). */
  seenChangeAt?: number | null;
  /**
   * Ritorno sulla pagina senza ancora una lettura nuova (absent di LineApp) e prima di «Il ponte non risponde»
   * (START_WARNING_GRACE_MS, noRead): al massimo 3 s fra un tentativo e l'altro. Con l'avviso acceso torna la regola.
   */
  returning?: boolean;
};

/**
 * Ogni quanto la pagina Linea legge /api/workspace/live (G2-2), con le regole in quest'ordine:
 * 1. nessuna lavorazione da fotocellule: 3 s con un avviso acceso, altrimenti 10 s (regola di G1-3);
 * 2. lavorazione non ancora agganciata e avviata da meno di 60 s (ora del server): 1 s;
 * 3. ponte agganciato a questa lavorazione: sempre 1 s (Teo, 18/12; era 2 s), con o senza avvisi e per quanto tempo il numero sia fermo (A1,
 *    17/12: nessun rallentamento per quiete, il primo cartone dopo ore ferme si vede come uno qualunque);
 * 4. avviso acceso: 3 s, anche dopo 5 minuti senza cambi;
 * 5. 5 minuti senza cambi dall'avvio o dall'ultimo cambio (lavorazione seguita o cartoni, mai le altre ore): 10 s, ma solo
 *    con un dato FRESCO del ponte che lo dice su un'altra lavorazione o su nessuna (live.sessionId diverso, ultimo segnale
 *    entro LIVE_STALE_MS). Con un dato vecchio (ponte muto, o letture della pagina che falliscono e il dato invecchia) o
 *    senza dato (/live senza ponte) 3 s: il primo cartone dopo ore ferme non aspetta mai una lettura ogni 10 s (verifica
 *    del 17/12 sul percorso di A1). Con una lavorazione aperta e un dato fresco non agganciato l'avviso d'aggancio è acceso
 *    (regola 4, 3 s): i 10 s restano in pratica per gli avvisi che non chiedono letture veloci;
 * 6. altrimenti 3 s.
 * Agganciato = live.sessionId uguale alla lavorazione e ultimo segnale non più vecchio di LIVE_STALE_MS (ora del server);
 * un lastSeenAt presente ma non valido conta come vecchio, come per «Ponte non risponde». Senza ora del server, o senza
 * lastSeenAt nel dato (solo nelle prove), l'età non si giudica. Stessa lavorazione con il segnale vecchio: 3 s (regola 6).
 * Dopo un ritorno sulla pagina, finché non arriva una lettura nuova e solo nei 10 s prima di «Il ponte non risponde», mai
 * più di 3 s (anche a riposo): se la prima lettura dopo lo standby fallisce, la successiva parte 3 s dopo la fine di quella
 * (una lettura appesa scade a 8 s) e non 10 (richiesta del PC reparto del 14/12). Con l'avviso acceso torna la regola.
 * Solo ore del server: l'orologio del dispositivo non conta.
 */
export function linePollMs(input: LinePollInput): number {
  const ms = linePollRule(input);
  return input.returning ? Math.min(ms, LINE_LIVE_POLL_MS) : ms;
}
function linePollRule(input: LinePollInput): number {
  const run = input.run;
  if (!run) return input.alertsFast ? LINE_LIVE_POLL_MS : LINE_IDLE_POLL_MS;
  const now = typeof input.serverNow === 'number' && Number.isFinite(input.serverNow) ? input.serverNow : null;
  const started = serverMs(run.startedAt);
  if (now !== null && started !== null && input.live?.sessionId !== run.id && now - started < LINE_ATTACH_WINDOW_MS) return LINE_ATTACH_POLL_MS;
  // Agganciato (A1): il ponte segue questa lavorazione e il suo ultimo segnale non è vecchio (come «Ponte non risponde»).
  const seen = serverMs(input.live?.lastSeenAt);
  const known = input.live?.lastSeenAt !== undefined;
  const sameRun = input.live?.sessionId === run.id;
  const stale = now !== null && known && (seen === null || now - seen > LIVE_STALE_MS);
  const hooked = sameRun && !stale;
  if (hooked) return LINE_COUNT_POLL_MS;
  if (input.alertsFast) return LINE_LIVE_POLL_MS;
  // Rallentamento per quiete solo con un dato fresco del ponte su un'altra lavorazione o su nessuna (regola 5).
  if (input.live && !sameRun && !stale && now !== null && started !== null) {
    const changed = serverMs(input.live?.cartonsChangedAt) ?? (typeof input.seenChangeAt === 'number' && Number.isFinite(input.seenChangeAt) ? input.seenChangeAt : null);
    if (now - Math.max(started, changed ?? -Infinity) >= LINE_QUIET_MS) return LINE_IDLE_POLL_MS;
  }
  return LINE_LIVE_POLL_MS;
}

/** Ultimo cambio visto dalla pagina della coppia {lavorazione seguita, cartoni}, in ora del server. */
export type LiveChangeMark = { key: string; at: number };
/**
 * Ripiego di linePollMs se /live non ha cartonsChangedAt: la pagina tiene la coppia {sessionId, cartons} dell'ultima
 * lettura e segna quando cambia, con l'ora del server di quella lettura. Contano solo questi due dati: mai lastSeenAt,
 * plcReachable, coda, stampante o altre ore.
 */
export function liveChangeMark(prev: LiveChangeMark | null, live: { sessionId: string | null; cartons: number | null } | null | undefined, serverTime: string | null | undefined): LiveChangeMark | null {
  const at = serverMs(serverTime);
  if (at === null) return prev;
  const key = JSON.stringify([live?.sessionId ?? null, live?.cartons ?? null]);
  return prev && prev.key === key ? prev : { key, at };
}

export type VersionReloadInput = {
  /** version dell'ultima lettura /live riuscita: conta solo un numero. */
  liveVersion: unknown;
  /** performance.now() alla partenza di quella lettura. */
  sentAt: number | null;
  /** Versione della pagina (ultimo apply()); null = nessuno stato. */
  pageVersion: number | null;
  /** performance.now() dell'ultimo apply() (lettura completa o risposta di un invio). */
  appliedAt: number | null;
  /** performance.now() della partenza dell'ultima lettura completa (load()). */
  loadStartedAt: number | null;
  /** Una lettura completa partita da meno di 15 s è in volo (freshLoadInFlight); una più vecchia è ferma e non conta. */
  loading: boolean;
  /** performance.now() dell'ultima ricarica partita per un cambio di versione; null = nessuna. */
  lastReloadAt: number | null;
  /** Invio in corso. */
  busy: boolean;
  /** L'avviso d'aggancio aspetta la rilettura delle lavorazioni (D4): la ricarica non aspetta i 15 s. */
  rereading: boolean;
  /** performance.now() adesso. */
  now: number;
};
/**
 * Ricarica completa quando cambia la versione dell'archivio (G2-2, D2). Risposte:
 * - 'no': niente da ricaricare (versione uguale o non numerica, nessuno stato, oppure lettura /live partita prima
 *   dell'ultimo apply() o della partenza dell'ultima lettura completa, che la copre; se quella è fallita, la ricarica
 *   riparte con la lettura /live successiva, senza un giro stretto di ricariche);
 * - 'wait': c'è già una lettura completa in volo, partita prima e da meno di 15 s: si ricontrolla alla sua fine (mai due
 *   insieme). Una lettura in volo da 15 s o più si considera ferma (corpo fermo a metà) e non si aspetta più, come non la
 *   aspettava il giro dei 15 s;
 * - 'send': invio in corso, la ricarica è rimandata ma non persa;
 * - 'now': subito (la prima, dopo 15 s dalla precedente, o mentre l'avviso d'aggancio aspetta: D4, regola 5);
 * - un numero: fra quei ms, quando sono passati 15 s dalla ricarica precedente (ricarica finale per i cambi visti).
 * Confronto con !==, mai con >: un ripristino del backup può abbassare la versione. Tempi di performance.now().
 */
export function versionReloadDue(input: VersionReloadInput): 'no' | 'wait' | 'send' | 'now' | number {
  const v = input.liveVersion;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || input.pageVersion === null || v === input.pageVersion) return 'no';
  if (input.sentAt === null) return 'no';
  const covered = Math.max(input.appliedAt ?? -Infinity, input.loadStartedAt ?? -Infinity);
  if (input.sentAt <= covered) return 'no';
  if (input.loading && (input.loadStartedAt === null || input.now - input.loadStartedAt < LINE_RELOAD_GAP_MS)) return 'wait';
  if (input.busy) return 'send';
  if (input.lastReloadAt === null || input.rereading) return 'now';
  const left = input.lastReloadAt + LINE_RELOAD_GAP_MS - input.now;
  return left <= 0 ? 'now' : left;
}

/** Avviso all'avvio di una lavorazione da fotocellule con il ponte che non risponde (osservazione dal campo del 30/11/2026). */
export const START_SILENT_TEXT = 'Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.';

/**
 * Avviso (non blocca) prima di avviare una lavorazione contata dalle fotocellule: il ponte non risponde se non c'è
 * nessun segnale, o se l'ultimo è più vecchio di LIVE_STALE_MS (lo stesso criterio di «Ponte non risponde»).
 * Età sull'ora del server dell'ultima lettura (serverTime), più il tempo passato qui da quella lettura (now - receivedAt),
 * così l'avviso compare anche quando è questa pagina a non leggere più. Senza nessuna lettura dal server non si sa:
 * avviso. In modalità prova mai (non si legge il server).
 */
export function startBridgeWarning(input: { lastSeenAt: string | null | undefined; serverTime: string | null | undefined; receivedAt?: number | null; now: number; trial?: boolean }): string {
  if (input.trial) return '';
  const server = input.serverTime ? Date.parse(input.serverTime) : NaN;
  const seen = input.lastSeenAt ? Date.parse(input.lastSeenAt) : NaN;
  if (!Number.isFinite(server) || !Number.isFinite(seen)) return START_SILENT_TEXT;
  const sinceRead = input.receivedAt != null && Number.isFinite(input.receivedAt) ? Math.max(0, input.now - input.receivedAt) : 0;
  return server + sinceRead - seen > LIVE_STALE_MS ? START_SILENT_TEXT : '';
}

/** Oltre il timeout di una lettura (8 s): senza una lettura fresca dall'apertura della finestra di avvio, l'avviso compare lo stesso. */
export const START_WARNING_GRACE_MS = 10_000;

/**
 * La finestra di avvio mostra l'avviso del ponte muto solo con una lettura fatta dopo la sua apertura (o al più un giro
 * di lettura prima), oppure trascorsi START_WARNING_GRACE_MS dall'apertura: niente lampo con dati vecchi o non ancora
 * arrivati, che insegnerebbe a ignorare l'avviso. openedAt, receivedAt e now sono ore di questa pagina.
 */
export function startWarningReady(input: { openedAt: number | null; receivedAt: number | null | undefined; now: number }): boolean {
  if (input.openedAt == null) return true;
  if (input.receivedAt != null && input.receivedAt >= input.openedAt - LIVE_POLL_MS) return true;
  return input.now - input.openedAt >= START_WARNING_GRACE_MS;
}

export type LiveView = { state: 'loading' | 'unknown' | 'stale' | 'waiting' | 'live'; cartons: number | null; ageS: number | null; plcReachable: boolean };

/** Ponte non ancora agganciato: la stessa frase nella riga del conteggio e nell'avviso d'aggancio (lib/line-alerts.ts). */
export const HOOK_WAIT_TEXT = 'Ponte non ancora agganciato a questa lavorazione: non avviare la linea.';

/** Stato da mostrare per una lavorazione: età calcolata sull'orologio del server, nessuna stima. */
export function liveView(live: Live | null | undefined, serverTime: string | null | undefined, sessionId: string): LiveView {
  if (!serverTime) return { state: 'loading', cartons: null, ageS: null, plcReachable: false };
  if (!live) return { state: 'unknown', cartons: null, ageS: null, plcReachable: false };
  const ageMs = Math.max(0, Date.parse(serverTime) - Date.parse(live.lastSeenAt));
  const ageS = Number.isFinite(ageMs) ? Math.round(ageMs / 1000) : null;
  if (ageS === null || ageMs > LIVE_STALE_MS) return { state: 'stale', cartons: live.sessionId === sessionId ? live.cartons : null, ageS, plcReachable: live.plcReachable };
  if (live.sessionId !== sessionId) return { state: 'waiting', cartons: null, ageS, plcReachable: live.plcReachable };
  return { state: 'live', cartons: live.cartons, ageS, plcReachable: live.plcReachable };
}

/** Frase per l'operatore, in italiano semplice. */
export function liveMessage(view: LiveView): string {
  if (view.state === 'loading') return 'Lettura del conteggio dal vivo…';
  if (view.state === 'unknown') return 'Nessun dato dal ponte del contapezzi: controlla che il PC di linea sia acceso e il ponte avviato.';
  if (view.state === 'stale') return `Il ponte non si aggiorna da ${view.ageS ?? '?'} s: controlla il PC di linea (finestra del ponte aperta, nessun clic dentro).`;
  if (view.state === 'waiting') return HOOK_WAIT_TEXT;
  return `Ponte agganciato · aggiornato ${view.ageS} s fa${view.plcReachable ? '' : ' · LOGO! non raggiungibile'}. Il numero entra in magazzino alla chiusura.`;
}

/** Stato del ponte per la pagina Linea, anche senza lavorazione aperta. null = dato non disponibile. */
export type BridgeStatus = {
  known: boolean;              // almeno un segnale ricevuto
  silent: boolean;             // nessun segnale da oltre LIVE_STALE_MS: «Ponte non risponde»
  ageS: number | null;         // secondi dall'ultimo segnale, sull'orologio del server
  lastSeenAt: string | null;   // ora dell'ultimo segnale
  hooked: boolean | null;      // ponte agganciato alla lavorazione aperta; null se non c'è una lavorazione da fotocellule
  plcReachable: boolean | null;
  queueLength: number | null;  // eventi del ponte non ancora confermati dal gestionale
};

export function bridgeStatus(live: Live | null | undefined, serverTime: string | null | undefined, sessionId?: string | null): BridgeStatus {
  if (!serverTime || !live) return { known: false, silent: Boolean(serverTime), ageS: null, lastSeenAt: null, hooked: sessionId ? false : null, plcReachable: null, queueLength: null };
  const ageMs = Math.max(0, Date.parse(serverTime) - Date.parse(live.lastSeenAt));
  const ageS = Number.isFinite(ageMs) ? Math.round(ageMs / 1000) : null;
  const silent = ageS === null || ageMs > LIVE_STALE_MS;
  return {
    known: true, silent, ageS, lastSeenAt: live.lastSeenAt,
    hooked: sessionId ? !silent && live.sessionId === sessionId : null,
    plcReachable: silent ? null : live.plcReachable,
    queueLength: typeof live.queueLength === 'number' ? live.queueLength : null,
  };
}
