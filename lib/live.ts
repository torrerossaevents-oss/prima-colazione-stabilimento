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
/** Oltre questo ritardo il dato è fermo e la pagina Linea scrive «Ponte non risponde» (ponte chiuso, PC in pausa, finestra bloccata). */
export const LIVE_STALE_MS = 30_000;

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
