/**
 * «Ultima etichetta» sulla pagina Linea (G4-2, Teo 10/12 e 14/12/2026; contratto in docs/CONTRATTO-PONTE-SERVER.md,
 * «G4: labelStop e printer.halt»). Modulo puro: nessuna lettura e nessun orologio qui, l'ora del server arriva dalla
 * pagina (serverNow, in ms, la stessa degli avvisi di lib/line-alerts.ts). Ore {hh:mm} e giorni {gg/mm} in ora italiana.
 *
 * - lastLabelButtonVisible: il pulsante c'è solo con tutte le condizioni del server (lavorazione da contapezzi con la stampa
 *   automatica possibile adesso, impostazione accesa, ponte nuovo con la capability labelStop, dato fresco, nessuno stop
 *   aperto). Altrimenti non c'è proprio, senza scritte. Il controllo vero resta nel dominio (production.labelLast).
 * - lastLabelAlert: un solo avviso (S1-S4, E1-E3, testo dopo Annulla, «Ultimo stato noto») dall'ultimo stop della linea
 *   (lineLabelStop, sullo stato del gestionale) e da printer.halt del dato dal vivo. Non dipende dalla lavorazione aperta:
 *   compare sulla schermata di avvio, sulla lavorazione di A e su quella di B.
 *
 * Il ponte non legge la Zebra: «in pausa» vuol dire solo «il comando di pausa è uscito dalla coda di Windows». Ogni frase
 * sul tasto PAUSE dice cosa fare in base alla spia (il tasto commuta): nessun «premi PAUSE» senza la condizione.
 */
import { labelStopOpen, labelTemplateCurrent, lineLabelStop, PRODUCTION_LINE, todayRome, type LabelHalt, type LineLabelStop, type Session, type State } from './domain.ts';
import { LIVE_STALE_MS, type Live } from './live.ts';

/** Testi della pagina, esatti come nel brief (parte 2, «Testi esatti»). */
export const LAST_LABEL_BUTTON = 'Ultima etichetta';
export const LAST_LABEL_CONFIRM_TEXT = "L'etichettatrice si ferma dopo l'etichetta dell'ultimo cartone e riparte da sola quando avvii il prossimo prodotto.";
/**
 * Regola d'uso nella conferma. La risposta di Teo alla domanda 2 e la prova vera possono cambiarla in
 * «Premi quando l'ultimo cartone sta arrivando all'etichettatrice.»
 */
export const LAST_LABEL_RULE_TEXT = "Premi quando l'ultimo cartone di questo prodotto ha già l'etichetta.";
export const LAST_LABEL_BACK = 'Indietro';
export const LAST_LABEL_YES = "Sì, è l'ultima";
export const LAST_LABEL_CANCEL = "Annulla: non era l'ultima";
export const LAST_LABEL_DONE = 'Fatto';
export const lastLabelConfirmTitle = (code: string) => `Ultima etichetta di ${code}?`;
/** Conferma di «Annulla: non era l'ultima» (il brief chiede la conferma, non il testo): niente promesse sulla Zebra. */
export const lastLabelCancelTitle = (code: string) => `Annullare "Ultima etichetta" di ${code}?`;
export const LAST_LABEL_CANCEL_TEXT = 'Il PC del reparto toglie la pausa che ha messo lui, se l’ha messa. Annulla solo se questo prodotto continua.';
export const LAST_LABEL_CANCEL_YES = 'Sì, annulla';

export const LAST_LABEL_TEXTS = {
  S1: 'Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.',
  S2: (hhmm: string) => `Comando di pausa mandato alla Zebra alle ${hhmm}. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.`,
  E1: "L'etichettatrice potrebbe non essere ferma. Guarda la spia PAUSE della Zebra: se NON è gialla premi PAUSE, se è gialla non toccarla. Fallo prima che arrivi un altro cartone.",
  /** S3: codice della lavorazione dello stop; senza codice la frase resta senza «di {codice}». */
  S3: (code: string | null, ddmm: string, hhmm: string) => `Zebra in pausa da "Ultima etichetta"${code ? ` di ${code}` : ''} del ${ddmm} alle ${hhmm}. Riparte da sola con l'etichetta del prossimo prodotto con la stampa automatica.`,
  S4: (hhmm: string, code: string | null) => `Comando di ripresa mandato alla Zebra alle ${hhmm}, dopo l'etichetta ${code ? `di ${code}` : 'del prossimo prodotto'}: controlla che la spia PAUSE sia spenta.`,
  cancelResumed: (hhmm: string) => `Comando di ripresa mandato alla Zebra alle ${hhmm}: controlla che la spia PAUSE sia spenta.`,
  cancelNoCommand: 'Annullato. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.',
  E2labelNotSent: (code: string | null) => `Etichettatrice ancora ferma: l'etichetta ${code ? `di ${code}` : 'del prossimo prodotto'} non è partita. Stampala da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.`,
  E2resumeFailed: (hhmm: string) => `Comando di ripresa non riuscito alle ${hhmm}. Guarda la spia PAUSE della Zebra: se è gialla premi PAUSE, se è spenta non toccarla.`,
  E3noSend: "Etichettatrice ferma dal cambio prodotto. Questa lavorazione non ha la stampa automatica: stampa l'etichetta da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.",
  E3labelSent: (code: string | null) => `L'etichetta ${code ? `di ${code}` : 'del prossimo prodotto'} è partita. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.`,
  /** E3 dal giorno dopo: rosso, con data e ora. */
  since: (ddmm: string, hhmm: string) => ` Avviso aperto dal ${ddmm} alle ${hhmm}.`,
  lastKnown: (hhmm: string, ddmm: string) => `Ultimo stato noto: Zebra in pausa dalle ${hhmm} del ${ddmm}. Il PC del reparto non risponde.`,
} as const;

/** S4 e il testo dopo Annulla restano 3 minuti dall'ultimo cambio di stato del ponte (halt.at, ora del server). */
export const LAST_LABEL_SHORT_MS = 3 * 60_000;

export type LastLabelKind = 'S1' | 'S2' | 'S3' | 'S4' | 'E1' | 'E2' | 'E3' | 'annullata' | 'ultimo-noto';
export type LastLabelTone = 'amber' | 'blue' | 'red' | 'green';
export type LastLabelAlert = {
  kind: LastLabelKind; tone: LastLabelTone; text: string;
  /** «Annulla: non era l'ultima»: solo in S1, S2 ed E1, con la lavorazione dello stop ancora attiva e lo stop non annullato. */
  canCancel: boolean;
  /** «Fatto»: solo in E2 ed E3. */
  done: { sessionId: string; stopId: string } | null;
  /** Lavorazione dello stop (per Annulla e per la conferma). */
  sessionId: string | null; code: string | null;
  key: string;
};
export type LastLabelInput = {
  state: State;
  live: Live | null | undefined;
  /** Ora del server adesso, in ms (serverNowOf / serverNowAfterAbsence della pagina). null = nessuna lettura valida. */
  serverNow: number | null;
  /** Dopo un ritorno sulla pagina nessuna lettura nuova: il dato del ponte non è aggiornato (lo calcola la pagina). */
  noRead?: boolean;
  line?: string;
};

const hhmm = (ms: number) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const ddmm = (ms: number) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const ms = (v: unknown) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
/** Dal giorno di calendario dopo (ora italiana, sull'ora del server). */
const laterDay = (at: number, now: number) => todayRome(new Date(now)) > todayRome(new Date(at));

/**
 * Lettura dal vivo ogni 3 s solo per gli avvisi che cambiano presto (S1, E1, S4, testo dopo Annulla). E2, E3, S3 e
 * «Ultimo stato noto» possono restare per ore: lì vale il ritmo di sempre (S2 è su una lavorazione aperta, già a 3 s).
 */
export const lastLabelFast = (alert: LastLabelAlert | null): boolean => alert !== null && ['S1', 'E1', 'S4', 'annullata'].includes(alert.kind);
/** Dato del ponte aggiornato: letto adesso (non noRead) e ultimo segnale entro LIVE_STALE_MS (stesso criterio di bridgeStatus). */
export function bridgeFresh(live: Live | null | undefined, serverNow: number | null, noRead = false): boolean {
  const seen = ms(live?.lastSeenAt);
  return !noRead && live != null && serverNow != null && seen !== null && serverNow - seen <= LIVE_STALE_MS;
}
/** printer.halt del dato dal vivo, se è un oggetto (ponte 1.4.6: assente). */
export function liveHalt(live: Live | null | undefined): LabelHalt | null {
  const h = live?.printer?.halt;
  return h && typeof h === 'object' ? h : null;
}
const capable = (live: Live | null | undefined) => Array.isArray(live?.capabilities) && live.capabilities.includes('labelStop');

/**
 * Il pulsante «Ultima etichetta» per questa lavorazione: stesse condizioni di production.labelLast, viste dalla pagina.
 * La stampa possibile adesso è la condizione di labelCanSend del dominio (stampa automatica accesa, label.auto, modello
 * ancora stampabile e abbinato).
 */
export function lastLabelButtonVisible(input: LastLabelInput & { session: Session | null | undefined }): boolean {
  const { state, session, live, serverNow } = input;
  if (!session || session.status !== 'active' || session.source !== 'device' || !session.label?.auto) return false;
  if (state.settings?.labelPrint !== 'automatica' || !labelTemplateCurrent(state, session.label, session.productCode)) return false;
  if (state.settings?.lastLabelButton !== true || !capable(live) || !bridgeFresh(live, serverNow, input.noRead)) return false;
  if (session.label.stop && !session.label.stop.cancelledAt) return false;
  const stop = lineLabelStop(state, session.line ?? input.line ?? PRODUCTION_LINE, new Date(serverNow!).toISOString());
  const own = stop ? state.sessions.find(s => s.id === stop.sessionId)?.label?.stop : undefined;
  return !(stop && labelStopOpen({ id: stop.id, doneAt: own?.doneAt }, liveHalt(live)));
}

/**
 * Codice della lavorazione partita dopo lo stop: prima stop.next (la prima lavorazione della linea avviata dopo quella
 * dello stop, anche manuale), così un avviso ancora aperto non cambia prodotto quando ne parte un terzo. Senza next,
 * quella dell'ultimo invio del ponte se non è la lavorazione dello stop.
 */
function afterCode(state: State, live: Live | null | undefined, stop: LineLabelStop): string | null {
  if (stop.next) return state.sessions.find(s => s.id === stop.next!.sessionId)?.productCode ?? null;
  const job = live?.printer?.lastJob?.id;
  const sent = typeof job === 'string' && job.includes(':') ? state.sessions.find(s => s.id === job.slice(0, job.lastIndexOf(':'))) : undefined;
  return sent && sent.id !== stop.sessionId ? sent.productCode : null;
}

/** L'avviso di «Ultima etichetta» da mostrare adesso, oppure null. */
export function lastLabelAlert(input: LastLabelInput): LastLabelAlert | null {
  const { state, live, serverNow: now } = input;
  if (now == null || !Number.isFinite(now)) return null;
  const line = input.line ?? PRODUCTION_LINE;
  const fresh = bridgeFresh(live, now, input.noRead);
  const halt = liveHalt(live);
  const stop = lineLabelStop(state, line, new Date(now).toISOString());
  const codeOf = (id: string | null | undefined) => (id ? state.sessions.find(s => s.id === id)?.productCode : undefined) ?? null;
  const make = (kind: LastLabelKind, tone: LastLabelTone, text: string, extra: Partial<LastLabelAlert> = {}): LastLabelAlert =>
    ({ kind, tone, text, canCancel: false, done: null, sessionId: stop?.sessionId ?? halt?.sessionId ?? null, code: codeOf(stop?.sessionId ?? halt?.sessionId), key: `${kind}:${stop?.id ?? halt?.stopId ?? ''}:${tone}:${halt?.cause ?? ''}`, ...extra });

  const fromStop = (): LastLabelAlert | null => {
    if (!stop) return null;
    const own = state.sessions.find(s => s.id === stop.sessionId);
    if (own?.label?.stop?.doneAt) return null;
    const activeHere = own?.status === 'active';
    const cancellable = activeHere && !stop.cancelled;
    const h = halt && halt.stopId === stop.id ? halt : null;
    const at = ms(h?.at);
    // E1 sulla lavorazione di B (un'altra lavorazione aperta sulla linea): solo finché l'etichetta di B non risulta inviata.
    // Dall'ora, senza printer.halt per questo stop (ponte muto o tornato a 1.4.6): mai più E1 quando la lavorazione dopo
    // quella dello stop (stop.next) è già chiusa, altrimenti l'avviso resterebbe 7 giorni su ogni schermata senza «Fatto».
    const e1 = (fromTime = false): LastLabelAlert | null => {
      const open = state.sessions.find(s => s.status === 'active' && (s.line ?? PRODUCTION_LINE) === line);
      const job = live?.printer?.lastJob;
      if (open && open.id !== stop.sessionId && typeof job?.id === 'string' && job.id.startsWith(`${open.id}:`) && job.result === 'inviata') return null;
      if (fromTime && stop.next && state.sessions.find(s => s.id === stop.next!.sessionId)?.status !== 'active') return null;
      return make('E1', 'red', LAST_LABEL_TEXTS.E1, { canCancel: cancellable });
    };
    const byTime = () => stop.cancelled ? null : now < (ms(stop.notAfter) ?? 0) ? make('S1', 'amber', LAST_LABEL_TEXTS.S1, { canCancel: cancellable }) : e1(true);
    const state_ = h?.state ?? null;
    // Nessuna risposta del ponte per questo stop (o comando ancora in coda): dal gestionale, S1 fino a notAfter, poi E1.
    if (!h || state_ === null) return byTime();
    if (state_ === 'in-corso') return fresh ? (stop.cancelled ? null : make('S1', 'amber', LAST_LABEL_TEXTS.S1, { canCancel: cancellable })) : byTime();
    // E2 ed E3 restano anche con il dato non aggiornato (nota N2): vengono dall'ultimo printer.halt noto e da doneAt.
    const done = { sessionId: stop.sessionId, stopId: stop.id };
    if (state_ === 'ripresa-mancata') return make('E2', 'red', h.cause === 'etichetta-non-partita' ? LAST_LABEL_TEXTS.E2labelNotSent(afterCode(state, live, stop) ?? codeOf(stop.sessionId)) : LAST_LABEL_TEXTS.E2resumeFailed(at !== null ? hhmm(at) : '--:--'), { done });
    if (state_ === 'ferma-a-mano') {
      const red = at !== null && laterDay(at, now);
      const text = (h.cause === 'senza-invio' ? LAST_LABEL_TEXTS.E3noSend : LAST_LABEL_TEXTS.E3labelSent(afterCode(state, live, stop))) + (red ? LAST_LABEL_TEXTS.since(ddmm(at), hhmm(at)) : '');
      return make('E3', red ? 'red' : 'amber', text, { done });
    }
    // Dopo «Annulla», con A ancora aperta, contano solo gli stati che il ponte raggiunge dopo l'annullamento (annullata,
    // ripresa-mancata, e ferma-a-mano già sopra): niente E1 né S2 da un printer.halt di prima, come dall'ora (byTime).
    // Con A già chiusa il ponte che legge l'Annulla in ritardo segue la ripresa normale (G4-3): E1, S3 e S4 come sempre.
    if (stop.cancelled && activeHere && state_ !== 'annullata') return null;
    // E1 dal ponte: solo E1, mai S3 (nota N4). Anche con il dato non aggiornato: è l'ultimo stato noto e chiede di guardare.
    if (state_ === 'incerta' || state_ === 'non-eseguita') return e1();
    // Con il dato non aggiornato niente S2, S3, S4 né testo dopo Annulla: la pagina non sa cosa fa il ponte adesso.
    if (!fresh) return null;
    if (state_ === 'in-pausa') {
      const paused = ms(h.pausedSince) ?? at;
      if (activeHere) return make('S2', 'blue', LAST_LABEL_TEXTS.S2(paused !== null ? hhmm(paused) : '--:--'), { canCancel: cancellable });
      return null; // S3 qui sotto, solo da printer.halt
    }
    if (state_ === 'ripresa') return at !== null && now - at < LAST_LABEL_SHORT_MS ? make('S4', 'green', LAST_LABEL_TEXTS.S4(hhmm(at), afterCode(state, live, stop))) : null;
    if (state_ === 'annullata') return at !== null && now - at < LAST_LABEL_SHORT_MS
      ? (h.cause === 'ripresa-inviata' ? make('annullata', 'green', LAST_LABEL_TEXTS.cancelResumed(hhmm(at))) : make('annullata', 'amber', LAST_LABEL_TEXTS.cancelNoCommand)) : null;
    // superata: niente sulla pagina. La riga di storico chiesta dal brief non la scrive G4-2 (il heartbeat non tocca lo
    // stato operativo): limite scritto nel contratto, da decidere con G4-3.
    return null;
  };
  const first = fromStop();
  if (first) return first;
  // S3: dipende solo da printer.halt (in-pausa), anche senza stop o oltre i 7 giorni. Ambra lo stesso giorno, rosso dal dopo.
  // Una pausa di uno stop già annullato, con il ponte che risponde, aspetta solo la sua risposta all'annullamento: niente
  // S3 nel frattempo. Con il dato non aggiornato resta «Ultimo stato noto»: la Zebra può essere ancora in pausa.
  const ownOpen = stop ? state.sessions.find(s => s.id === stop.sessionId)?.status === 'active' : false;
  const paused = halt?.state === 'in-pausa' && !(fresh && stop?.cancelled && ownOpen && halt.stopId === stop.id) ? ms(halt.pausedSince) : null;
  if (paused === null) return null;
  const red = laterDay(paused, now);
  if (fresh) return make('S3', red ? 'red' : 'amber', LAST_LABEL_TEXTS.S3(codeOf(halt!.sessionId), ddmm(paused), hhmm(paused)), { sessionId: halt!.sessionId, code: codeOf(halt!.sessionId), key: `S3:${halt!.stopId}:${red ? 'red' : 'amber'}` });
  // Dato non aggiornato: l'ultima pausa nota, con il PC del reparto che non risponde. Rossa dal giorno dopo, come S3.
  return make('ultimo-noto', red ? 'red' : 'amber', LAST_LABEL_TEXTS.lastKnown(hhmm(paused), ddmm(paused)), { sessionId: halt!.sessionId, code: codeOf(halt!.sessionId), key: `ultimo-noto:${halt!.stopId}:${red ? 'red' : 'amber'}` });
}
