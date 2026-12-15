/**
 * Riquadro «Guarda l'applicatore» della pagina Linea (G3-2). Teo: «…appena l'acceondono non parte l'etichettatrice». Il PC
 * manda la prima etichetta in pochi secondi ma non sa se è uscita: nel momento giusto la pagina chiede alla linea di
 * guardare l'applicatore e mostra in grande i dati da confrontare. È solo un'informazione: tono info, nessun tocco, niente
 * rosso, niente suono, nessuna regola nuova.
 *
 * Tre casi, un solo riquadro alla volta (la prima etichetta ha la precedenza sul ritorno):
 * 1. prima etichetta partita: la prima «inviata» della lavorazione, di qualsiasi tipo;
 * 2. prima etichetta non partita, o articolo senza etichetta automatica, finché la pagina non ha visto un'«inviata»;
 * 3. ritorno del ponte dopo almeno 40 s senza risposta.
 *
 * Modulo puro: l'ora arriva da fuori, qui dentro non si legge mai l'orologio. La memoria (una per lavorazione, in RunView)
 * si aggiorna con applicatorStep a ogni lettura riuscita nuova, con i dati grezzi della lettura (mai con il dato
 * «invecchiato» che la pagina costruisce quando le letture falliscono); applicatorBox dice cosa mostrare adesso, con l'ora
 * del server di adesso (serverNowOf, null al ritorno visibile finché non arriva una lettura nuova). Soglie e frasi del
 * riquadro stanno solo qui; quelle degli avvisi del ponte restano in lib/line-alerts.ts.
 *
 * Orologio (contratto 1.2, «Orologio»): tutte le ore sono del server. Le ore degli invii passano da bridgeTimeToServer
 * (lib/label-line.ts); lastSeenAt e serverTime sono già del server; clockSkewMs non si usa mai.
 */
import { LABEL_PRINTABLE, labelExpiryText, labelJobDue, productionLotDay, type Session, type State } from './domain.ts';
import { bridgeTimeToServer, hhmm, sentClock, type LabelLine } from './label-line.ts';
import type { Live } from './live.ts';
import { resentJob } from './label-resend.ts';

// Soglie del riquadro, tutte qui.
/** Il riquadro resta 3 minuti, sull'ora del server, dall'invio, dall'avvio o dal ritorno del ponte. */
export const APPLICATOR_SHOW_MS = 180_000;
/** Ritorno del ponte: almeno 40 s senza segnale. Vale con un heartbeat ogni pochi secondi (misurato l'11/12: ogni 6 s circa). */
export const APPLICATOR_SILENCE_MS = 40_000;
/** Letture continue: due letture riuscite di fila con serverTime a meno di 15 s (1,5 volte la lettura più lenta, 10 s). */
export const APPLICATOR_CONTINUOUS_MS = 15_000;
/** Al massimo un riquadro del ritorno ogni 15 minuti per lavorazione. */
export const APPLICATOR_RETURN_EVERY_MS = 900_000;
/** Testo del ritorno: sotto i 2 minuti in secondi, arrotondati per difetto ai 5 s; da 2 minuti in su in minuti. */
const RETURN_SECONDS_UNDER_MS = 120_000;
const RETURN_SECONDS_STEP = 5;

/**
 * Rimedio dell'etichetta, decisione di Teo del 15/12 (al PC reparto): «per forza deve stare l'etichetta e lo fa sempre il
 * pc reparto»; frasi approvate parola per parola («Sì, va bene»). Mai più «avvisa l'ufficio» come rimedio dell'etichetta.
 */
export const APPLICATOR_REMEDY_PRINT = 'Se l’etichetta non esce, stampala dal PC del reparto.';
export const APPLICATOR_REMEDY_OTHER_DAY = 'Se il lotto è di un altro giorno, lotto e scadenza devono essere quelli della lavorazione, non quelli di oggi.';

/** Frasi del riquadro, tutte qui (brief G3-2, «Testi»). Testo nero, peso 400: il tono lo dà il riquadro (info). */
export const APPLICATOR_TEXT = {
  /** Caso 1. when: ora dell'invio scritta con sentClock; vuota se non è nota, e allora senza «alle», come la riga. */
  first: (when: string) => `Prima etichetta mandata alla Zebra${when ? ` alle ${when}` : ''}: guarda se è uscita sull’applicatore.`,
  /** Caso 1, un invio più recente uscito mentre il riquadro è visibile (cambio di IDENT.). */
  updated: (when: string) => `Etichetta aggiornata mandata alla Zebra${when ? ` alle ${when}` : ''}: guarda se è uscita sull’applicatore.`,
  /** Caso 1, la stessa etichetta mandata di nuovo dalla Linea (G3-3) mentre il riquadro è visibile: stessi dati, non «aggiornata». Proposta della #79. */
  resent: (when: string) => `Etichetta mandata di nuovo alla Zebra${when ? ` alle ${when}` : ''}: guarda se è uscita sull’applicatore.`,
  /** Caso 2 con il lotto del giorno: ripete la riga dell'etichetta, che ha già il suo rimedio. */
  notSent: (row: string) => `Prima etichetta di questa lavorazione: ${row}`,
  /**
   * Caso 2 con il lotto di un altro giorno: il riquadro non ripete la riga dell'etichetta; il rimedio (stampala dal PC del
   * reparto, con lotto e scadenza della lavorazione) sta sotto, con lotto e scadenza in grande.
   */
  notSentOtherDay: 'Prima etichetta di questa lavorazione: guarda l’applicatore.',
  /** Caso 2, articolo senza etichetta, con la stampa automatica accesa in Configurazione (decisione di Teo del 15/12). */
  noLabel: 'Per questo articolo l’etichetta non parte da sola: stampala dal PC del reparto e guarda l’applicatore.',
  noLabelOtherDay: `Per questo articolo l’etichetta non parte da sola: stampala dal PC del reparto. ${APPLICATOR_REMEDY_OTHER_DAY}`,
  /** Caso 3 sotto i 2 minuti: n secondi (40, 45, 50…) e una sola ora, quella del segnale nuovo. */
  returnSeconds: (n: number, to: string) => `Il ponte non ha risposto per circa ${n} secondi (fino alle ${to}): guarda se sull’applicatore c’è l’etichetta giusta.`,
  /** Caso 3 da 2 minuti in su: n minuti fra le due ore scritte, quella del segnale di prima e quella del segnale nuovo. */
  returnMinutes: (n: number, from: string, to: string) => `Il ponte non ha risposto per circa ${n} minuti (dalle ${from} alle ${to}): guarda se sull’applicatore c’è l’etichetta giusta.`,
  /**
   * Rimedio, uno solo e grande come il resto del riquadro. Decisione di Teo del 15/12: il rimedio è sempre il PC del
   * reparto; con il lotto di un altro giorno la seconda frase ricorda che lotto e scadenza sono quelli della lavorazione,
   * che il riquadro mostra in grande (stampando da ZebraDesigner la Zebra calcolerebbe la scadenza da oggi,
   * docs/ETICHETTE-ZEBRA.md). until: hhmm(waitUntil) della riga, quando la riga dice di aspettare il ponte; allora la frase
   * comincia con l'ora: non stamparla a mano prima di quell'ora.
   */
  remedy: (otherDay: boolean, until: string | null) => {
    const print = until ? `Il ponte può ancora mandarla fino alle ${until}. Se dopo quell’ora l’etichetta non esce, stampala dal PC del reparto.` : APPLICATOR_REMEDY_PRINT;
    return otherDay ? `${print} ${APPLICATOR_REMEDY_OTHER_DAY}` : print;
  },
  /** In grande: codice e nome del prodotto. */
  product: (code: string, name: string) => `${code} · ${name}`,
  /**
   * In grande: lotto, scadenza e IDENT. Per un articolo senza etichetta la scadenza c'è solo con il lotto di un altro giorno
   * (la scadenza della lavorazione, che la frase del rimedio chiede di usare).
   */
  facts: (lot: string, expiry: string | null, ident: string) => `Lotto ${lot}${expiry ? ` · Scadenza ${expiry}` : ''} · IDENT. ${ident}`,
} as const;

/** Un invio di questa lavorazione visto dalla pagina (printer.lastJob di una lettura riuscita). */
export type SeenJob = {
  readonly id: string;
  readonly result: string | null;
  /**
   * Ora dell'invio T in ms, sull'ora del server, fermata alla prima lettura che ha mostrato questo id con questo esito: i
   * tentativi dopo non la spostano. Serve solo per i 3 minuti; null se non è nota.
   */
  readonly at: number | null;
  /** T della prima lettura che ha mostrato questo id, con qualsiasi esito: da qui partono i 3 minuti del caso 2. */
  readonly since: number | null;
  readonly lotText: string | null;
  readonly ident: string | null;
};

/**
 * Memoria del riquadro, una per lavorazione: sta in RunView (key=current.id), quindi riparte da capo con ogni lavorazione.
 * Solo fatti delle letture riuscite; quello che cambia fra due letture (invii, IDENT., Configurazione, riga dell'etichetta)
 * applicatorBox lo legge al momento.
 */
export type ApplicatorMemory = {
  readonly sessionId: string;
  /** receivedAt dell'ultima lettura elaborata: una lettura già elaborata non cambia niente (effetti doppi in sviluppo). */
  readonly receivedAt: number | null;
  /** Ultima lettura riuscita elaborata: ora del server e lastSeenAt, in ms. */
  readonly prev: { readonly serverTime: number; readonly lastSeenAt: number | null } | null;
  /**
   * 'start' (modo «dall'inizio»): alla prima lettura lastJob non era di questa lavorazione, o era il suo :1 non ancora
   * «inviata». 'reload' (modo «ricarica»): tutti gli altri casi, e dopo un buco nelle letture continue fino alla fine della
   * lavorazione. null prima della prima lettura.
   */
  readonly mode: 'start' | 'reload' | null;
  /** Ultimo invio di questa lavorazione visto dalla pagina. */
  readonly job: SeenJob | null;
  /** La pagina ha visto un'«inviata» di questa lavorazione: il caso 2 non vale più e il caso 1 non parte più. */
  readonly sent: boolean;
  /** Caso 1: fine dei 3 minuti e invio «inviata» da mostrare; updated: è un invio più recente del primo. */
  readonly first: { readonly until: number; readonly job: SeenJob; readonly updated: boolean } | null;
  /** Caso 3: ultimo ritorno del ponte mostrato (lastSeenAt di prima e nuovo, fine dei 3 minuti); conta per i 15 minuti. */
  readonly back: { readonly from: number; readonly to: number; readonly until: number } | null;
};

/** Dati grezzi di una lettura riuscita di /api/workspace/live (polled di useLiveCount). */
export type ApplicatorReading = { receivedAt: number | null | undefined; serverTime: string | null | undefined; live: Live | null | undefined };

/** Cosa mostrare adesso. Tono sempre info, nessun pulsante. */
export type ApplicatorBox = {
  sessionId: string;
  /** 'first': caso 1; 'notSent': caso 2; 'return': caso 3. */
  kind: 'first' | 'notSent' | 'return';
  tone: 'info';
  title: string;
  /** In grande: codice e nome del prodotto. */
  product: string;
  /**
   * In grande: «Lotto X · Scadenza Y · IDENT. Z». Per un articolo senza etichetta la Scadenza (della lavorazione) c'è solo
   * con il lotto di un altro giorno.
   */
  facts: string;
  /** Il rimedio, grande come il resto; null quando c'è già (caso 2: nella riga ripetuta o nel titolo dell'articolo senza etichetta). */
  remedy: string | null;
  /** Ora del server (ms) in cui il riquadro sparisce: a quell'ora esatta applicatorBox dà null. */
  until: number;
  /** Chiave stabile dei valori: la pagina confronta questa, non l'oggetto (niente giri di render). */
  key: string;
};

/** Quello che la pagina sa adesso, oltre alla memoria: gli stessi dati con cui RunView calcola la riga dell'etichetta. */
export type ApplicatorView = {
  /** La lavorazione di RunView com'è adesso (invii, IDENT., etichetta fissata all'avvio). */
  session: Session;
  /** Lo stato di adesso: Configurazione (stampa automatica) e catalogo, per l'invio che il ponte può ancora mandare. */
  state: State;
  /** La riga dell'etichetta che RunView calcola già (sessionLabelLine), con waitUntil; null senza etichetta. */
  labelLine: LabelLine | null;
  /** Dato dal vivo della pagina (liveData.live): l'ora di un invio si scrive come nella riga. */
  live: Live | null | undefined;
};

type PrinterJob = NonNullable<NonNullable<Live['printer']>['lastJob']>;
type OwnJob = PrinterJob & { id: string };

const ms = (v: string | null | undefined): number | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const iso = (t: number) => new Date(t).toISOString();
const firstId = (sessionId: string) => `${sessionId}:1`;

/** Lotto di un altro giorno: productionLotDay(lotto) !== giorno della lavorazione, anche quando il lotto non è una data. */
export function otherDayLot(session: Pick<Session, 'lotCode' | 'day'>): boolean {
  return productionLotDay(session.lotCode) !== session.day;
}

/** lastJob della lettura, se è un invio di questa lavorazione: gli id sono «sessionId:n». */
function ownJob(live: Live | null | undefined, sessionId: string): OwnJob | null {
  const job = live?.printer?.lastJob;
  return job && typeof job.id === 'string' && job.id.startsWith(`${sessionId}:`) ? { ...job, id: job.id } : null;
}

/**
 * Ora dell'invio T (ms, ora del server): bridgeTimeToServer(lastJob.at, live, serverTime) della lettura, mai prima della
 * creazione dello stesso invio (LabelJob.at, se è ancora fra gli invii della lavorazione) e mai dopo il serverTime della
 * lettura. LabelJob.at non è mai l'ora dell'invio. Con un'ora del ponte non valida: in modo «dall'inizio» il serverTime
 * della lettura (letture continue, quindi pochi secondi dopo l'invio); in modo «ricarica» non è nota.
 */
function sendTime(job: OwnJob, live: Live | null, server: number, session: Session, mode: 'start' | 'reload'): number | null {
  const sent = ms(bridgeTimeToServer(job.at, live, iso(server))) ?? (mode === 'start' ? server : null);
  if (sent === null) return null;
  const created = ms(session.label?.jobs.find(j => j.id === job.id)?.at);
  return Math.min(created === null ? sent : Math.max(sent, created), server);
}

/** Memoria vuota per la lavorazione (all'apertura di RunView). */
export function newApplicatorMemory(sessionId: string): ApplicatorMemory {
  return { sessionId, receivedAt: null, prev: null, mode: null, job: null, sent: false, first: null, back: null };
}

/**
 * Aggiorna la memoria con una lettura riuscita nuova (la pagina la chiama quando cambia polled.receivedAt), con i dati
 * grezzi della lettura e la lavorazione di adesso. Una lettura già elaborata (stesso receivedAt) o assente restituisce
 * la stessa memoria. Non cambia mai la memoria ricevuta.
 */
export function applicatorStep(memory: ApplicatorMemory, reading: ApplicatorReading, session: Session): ApplicatorMemory {
  const received = reading.receivedAt;
  if (received == null || received === memory.receivedAt) return memory;
  const base = memory.sessionId === session.id ? memory : newApplicatorMemory(session.id);
  const server = ms(reading.serverTime);
  // Lettura senza un'ora del server valida: non conta come lettura e interrompe le letture continue.
  if (server === null) return { ...base, receivedAt: received, prev: null, mode: base.mode === null ? null : 'reload' };
  const live = reading.live ?? null;
  const seen = ms(live?.lastSeenAt);
  const prev = base.prev;
  const continuous = prev !== null && Math.abs(server - prev.serverTime) < APPLICATOR_CONTINUOUS_MS;
  const one = firstId(session.id);
  const own = ownJob(live, session.id);
  // Modo: deciso alla prima lettura; poi basta un buco nelle letture continue per restare in «ricarica».
  const mode: 'start' | 'reload' = base.mode === null ? (!own || (own.id === one && own.result !== 'inviata') ? 'start' : 'reload')
    : continuous ? base.mode : 'reload';

  // Ultimo invio di questa lavorazione visto, con la sua ora T fermata per id ed esito.
  let job = base.job;
  if (own && (!job || job.id !== own.id || job.result !== own.result)) {
    const at = sendTime(own, live, server, session, mode);
    job = { id: own.id, result: own.result, at, since: job?.id === own.id ? job.since : at, lotText: own.lotText ?? null, ident: own.ident ?? null };
  }

  // Caso 1. In «dall'inizio» la prima «inviata» di qualsiasi invio; in «ricarica» solo il :1. Da T per 3 minuti.
  let sent = base.sent;
  let first = base.first;
  if (own?.result === 'inviata' && job) {
    if (!sent) {
      sent = true;
      if ((mode === 'start' || own.id === one) && job.at !== null && server < job.at + APPLICATOR_SHOW_MS) first = { until: job.at + APPLICATOR_SHOW_MS, job, updated: false };
    } else if (first && mode === 'start' && server < first.until && own.id !== first.job.id) {
      // Un altro invio «inviata» mentre il riquadro è visibile (cambio di IDENT. o la stessa etichetta mandata di nuovo dalla
      // Linea, G3-3): i suoi dati e la sua ora, gli stessi 3 minuti.
      first = { ...first, job, updated: true };
    }
  }
  // In «ricarica» (anche dopo un buco con il riquadro già visibile) il riquadro vale solo mentre lastJob è il :1 «inviata»:
  // mai per gli invii successivi.
  if (first && mode === 'reload' && !(first.job.id === one && own?.id === one && own.result === 'inviata')) first = null;

  // Caso 3. Solo con le fotocellule e la stampa automatica della lavorazione, e se l'ultimo invio visto è «inviata». A una
  // lettura con lastSeenAt più nuovo della lettura prima, solo se le due letture sono continue: (a) quella vedeva il ponte
  // senza risposta da almeno 40 s, oppure (b) lastSeenAt è avanzato di almeno 40 s. Dopo un buco delle letture (iPad
  // addormentato, rete della pagina giù) la durata comprenderebbe anche il buco e sarebbe più lunga del vero: niente
  // riquadro (correzione del PC reparto, 14/12). Non compare e non conta mentre è visibile la prima etichetta; al massimo
  // uno ogni 15 minuti, contati dall'ultimo mostrato.
  let back = base.back;
  if (prev && prev.lastSeenAt !== null && seen !== null && seen > prev.lastSeenAt && session.source === 'device' && session.label?.auto === true && job?.result === 'inviata') {
    const silentBefore = continuous && prev.serverTime - prev.lastSeenAt >= APPLICATOR_SILENCE_MS;
    const longStep = continuous && seen - prev.lastSeenAt >= APPLICATOR_SILENCE_MS;
    const firstVisible = first !== null && server < first.until;
    const spaced = back === null || seen - back.to >= APPLICATOR_RETURN_EVERY_MS;
    if ((silentBefore || longStep) && !firstVisible && spaced) back = { from: prev.lastSeenAt, to: seen, until: seen + APPLICATOR_SHOW_MS };
  }
  return { sessionId: session.id, receivedAt: received, prev: { serverTime: server, lastSeenAt: seen }, mode, job, sent, first, back };
}

/**
 * Il ponte non ha ancora dato l'esito dell'invio attuale e può ancora mandarlo: l'invio che il gestionale gli passa
 * (labelJobDue, come la pagina), il ponte in stampa automatica sul PC e non oltre notAfter. È la riga «etichetta in attesa
 * del ponte», senza waitUntil: con l'etichetta del ponte ferma nella coda diventa ambra.
 */
function bridgeCanStillSend(state: State, session: Session, live: Live | null | undefined, serverNow: number): boolean {
  const due = labelJobDue(state, session.label, session);
  const printer = live?.printer;
  const notAfter = ms(due?.notAfter);
  return Boolean(due && printer && printer.mode === 'automatica' && printer.lastJob?.id !== due.id && notAfter !== null && serverNow <= notAfter);
}

/**
 * Il riquadro da mostrare adesso, oppure null. serverNow: ora del server adesso (serverNowOf); null al ritorno visibile
 * finché non arriva una lettura nuova: niente riquadro, la memoria resta. Sparisce esattamente a 3:00 (until), alla
 * chiusura della lavorazione e per le lavorazioni manuali (il PC manda le etichette solo con le fotocellule).
 */
export function applicatorBox(memory: ApplicatorMemory, serverNow: number | null, view: ApplicatorView): ApplicatorBox | null {
  const s = view.session;
  if (serverNow === null || !Number.isFinite(serverNow) || memory.mode === null || memory.sessionId !== s.id || s.status !== 'active' || s.source !== 'device') return null;
  // La stessa ora del server della riga e di «Ultimo invio alla Zebra» (liveData.serverTime è questa).
  const serverTime = iso(serverNow);
  const T = APPLICATOR_TEXT;
  const other = otherDayLot(s);
  const line = view.labelLine;
  const product = T.product(s.productCode, s.productName);
  const ident = s.ident ?? '—';
  const remedy = (otherDay: boolean) => T.remedy(otherDay, line?.waitUntil ? hhmm(line.waitUntil) : null);
  const printOn = view.state.settings?.labelPrint === 'automatica';
  // Casi 1 e 3 con la stampa automatica spenta in Configurazione e la riga non info («Prima aspettare 2 minuti dallo
  // spegnimento», esito incerto): la riga dice cosa fare prima di stamparla a mano e il rimedio del riquadro («stampala dal
  // PC del reparto», senza l'ora) la contraddirebbe. Niente riquadro, come il caso 2 con il lotto di un altro giorno.
  const holdManual = !printOn && line !== null && line.tone !== 'info';
  const box = (kind: ApplicatorBox['kind'], title: string, facts: string, remedyText: string | null, until: number): ApplicatorBox =>
    ({ sessionId: s.id, kind, tone: 'info', title, product, facts, remedy: remedyText, until, key: JSON.stringify([s.id, kind, title, product, facts, remedyText, until]) });

  // 1. Prima etichetta partita.
  const first = memory.first;
  if (first && serverNow < first.until) {
    if (holdManual) return null;
    const shown = first.job;
    const cur = ownJob(view.live, s.id);
    // Stesso invio di lastJob: l'ora come la riga e «Ultimo invio alla Zebra», con gli stessi ingressi, quindi lo stesso
    // minuto. lastJob passato a un invio non «inviata»: titolo, dati e ora restano quelli dell'ultima «inviata».
    const when = cur && cur.id === shown.id && cur.result === shown.result ? sentClock(bridgeTimeToServer(cur.at, view.live, serverTime), serverTime)
      : shown.at !== null ? sentClock(iso(shown.at), serverTime) : '';
    const lot = shown.lotText ?? s.label?.lotText ?? s.lotCode;
    const sentIdent = shown.ident ?? s.label?.jobs.find(j => j.id === shown.id)?.ident ?? ident;
    const resent = resentJob(s, shown.id);
    return box('first', first.updated ? (resent ? T.resent(when) : T.updated(when)) : T.first(when), T.facts(lot, s.label?.expiryText ?? null, sentIdent), remedy(other), first.until);
  }

  // 3. Ritorno del ponte: d = lastSeenAt nuovo − lastSeenAt di prima, tutte e due ore del server.
  const back = memory.back;
  if (back && serverNow < back.until) {
    if (holdManual) return null;
    const d = back.to - back.from;
    const to = sentClock(iso(back.to), serverTime);
    // Da 2 minuti in su: minuti fra le due ore troncate al minuto, così il numero non contraddice mai le ore scritte.
    const title = d < RETURN_SECONDS_UNDER_MS ? T.returnSeconds(Math.floor(d / 1000 / RETURN_SECONDS_STEP) * RETURN_SECONDS_STEP, to)
      : T.returnMinutes(Math.floor(back.to / 60_000) - Math.floor(back.from / 60_000), sentClock(iso(back.from), serverTime), to);
    return box('return', title, T.facts(s.label?.lotText ?? s.lotCode, s.label?.expiryText ?? null, ident), remedy(other), back.until);
  }

  // 2. Prima etichetta non partita, o articolo senza etichetta automatica: finché la pagina non ha visto un'«inviata».
  if (memory.sent || ownJob(view.live, s.id)?.result === 'inviata') return null;
  // Lotto di un altro giorno con la stampa automatica spenta in Configurazione: la riga dice di aspettare 2 minuti dallo
  // spegnimento, il riquadro direbbe subito di stamparla dal PC del reparto. Niente riquadro.
  if (other && !printOn) return null;
  const startedAt = ms(s.startedAt);
  if (!s.label) {
    // Articolo senza etichetta, stampa automatica accesa: dall'avvio, per 3 minuti.
    if (!printOn || startedAt === null || serverNow >= startedAt + APPLICATOR_SHOW_MS) return null;
    // Con il lotto di un altro giorno anche la scadenza della lavorazione (aaaa-mm-gg, scritta come sulle etichette).
    const expiry = other && s.expiry ? labelExpiryText(s.expiry) : null;
    return box('notSent', other ? T.noLabelOtherDay : T.noLabel, T.facts(s.lotCode, expiry, ident), null, startedAt + APPLICATOR_SHOW_MS);
  }
  // Stampa automatica spenta per la lavorazione (modello stampabile e file uguale al catalogo): niente riquadro, anche
  // quando l'etichetta del ponte ferma nella coda fa diventare ambra la riga.
  if (!s.label.auto && LABEL_PRINTABLE.includes(s.label.status) && !s.label.fileMismatch) return null;
  if (!line || (line.tone !== 'amber' && line.tone !== 'bad')) return null;
  // In «ricarica» solo se l'ultimo invio della lavorazione è il :1, o se non ce ne sono.
  const lastSend = s.label.jobs.at(-1);
  if (memory.mode === 'reload' && lastSend && lastSend.id !== firstId(s.id)) return null;
  // Da T dell'ultimo invio di questa lavorazione visto dalla pagina (la prima lettura con quell'invio: un esito nuovo dello
  // stesso invio non allunga i 3 minuti), altrimenti dall'avvio (ora del server).
  const start = memory.job?.since ?? startedAt;
  if (start === null || serverNow >= start + APPLICATOR_SHOW_MS) return null;
  // Lotto di un altro giorno: mai «stampala dal PC del reparto» senza l'ora mentre il ponte può ancora mandare l'invio attuale.
  if (other && !line.waitUntil && bridgeCanStillSend(view.state, s, view.live, serverNow)) return null;
  return box('notSent', other ? T.notSentOtherDay : T.notSent(line.text), T.facts(s.label.lotText, s.label.expiryText, ident), other ? remedy(true) : null, start + APPLICATOR_SHOW_MS);
}
