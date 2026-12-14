/**
 * Avvisi della pagina Linea (G1-3, pre-consegna G1 del PC reparto dell'11/12/2026) e promemoria dopo una chiusura a mano
 * (G6-3, decisione di Teo dell'11/12/2026). Modulo puro: nessuna lettura e nessun orologio qui, l'ora del server arriva
 * dalla pagina. Usa solo i campi del contratto 1.2 (docs/CONTRATTO-PONTE-SERVER.md). Gli avvisi del ponte nuovo restano
 * spenti finché il ponte non dichiara la sua capability: con il ponte 1.4.6 si accendono solo l'aggancio, il numero fermo
 * e il promemoria dopo una chiusura a mano. Nessun suono; nessuna frase «ferma la linea»: le frasi dicono dove guardare
 * o la procedura di sempre.
 *
 * Orologio (contratto 1.2, «Orologio»): qui si usano solo ore scritte dal server (lastSeenAt, hookedAt, cartonsChangedAt) e
 * i campi del ponte nuovo; l'età è sempre ora del server − ora del campo. Con il ponte 1.4.6 at e le ore di printer
 * (lastJob.at, lastSentAt, queueSuspect.at, lateWarning.at) sono ore del PC e qui non si usano (le ore degli invii le porta
 * sull'ora del server lib/label-line.ts, bridgeTimeToServer). clockSkewMs serve solo per la diagnosi: qui non si usa;
 * bridgeStartedAt e le altre ore del ponte nuovo si usano così come sono. Il tempo passato dall'ultima lettura la pagina
 * lo misura con un orologio che non torna indietro (performance.now(), serverNowOf), mai come differenza di Date.now().
 */
import { todayRome } from './domain.ts';
import { HOOK_WAIT_TEXT, LIVE_STALE_MS, type Live } from './live.ts';

/** Soglie degli avvisi, solo qui. Cambiarle dopo questo giro vuol dire una versione nuova, con l'OK di Teo. */
export const ALERT_LIMITS = {
  /** (A) Aggancio: ambra subito, rosso dopo 30 s senza aggancio. */
  hookRedMs: 30_000,
  /** (A) Dopo l'aggancio, una riga verde per 2 minuti. */
  hookOkMs: 120_000,
  /** Numero fermo (N2): dopo 10 minuti senza un cartone in più. */
  stalledMs: 600_000,
  /** (B) CHIUDI in attesa: ambra subito, rosso dopo 60 s. */
  closeRedMs: 60_000,
  /** Fotocellula coperta: ambra dopo 2 minuti, solo con una lavorazione agganciata. */
  sensorMs: 120_000,
  /** (C) Cartoni senza lavorazione: rosso se l'ultimo ha meno di 10 minuti, poi ambra «da correggere». */
  unattributedRedMs: 600_000,
  /** (C) Oltre questo numero il conteggio non si mostra: «numero da verificare». */
  unattributedMax: 1_000,
  /**
   * (A) Dopo che il ponte ha lasciato la lavorazione aperta qui, l'avviso d'aggancio aspetta la rilettura delle
   * lavorazioni al massimo per questo tempo, con un timer suo che non dipende dalla fine della lettura.
   */
  rereadMaxMs: 10_000,
} as const;

export type AlertKind = 'hook' | 'closePending' | 'unattributed' | 'sensor' | 'stalled' | 'manualClose';
export type AlertTone = 'red' | 'amber' | 'green';
export type LineAlert = {
  kind: AlertKind;
  tone: AlertTone;
  /** Frase corta: dove guardare o la procedura di sempre. */
  text: string;
  /** Spiegazione dietro «Perché?». */
  why: string;
  /** Il valore dell'avviso: «Ho visto» vale finché resta uguale, un valore nuovo riapre l'avviso. */
  seenKey: string;
  /**
   * L'episodio dell'avviso, senza colore e senza numeri che cambiano: la spiegazione aperta con «Perché?» resta aperta
   * quando l'avviso passa da ambra a rosso o il numero sale, e un episodio nuovo parte chiuso.
   */
  whyKey: string;
};
export type AlertInput = {
  live: Live | null | undefined;
  /**
   * Ora del server adesso, in ms: ora dell'ultima lettura più il tempo passato qui da allora, misurato con un orologio che
   * non torna indietro (serverNowOf). null = nessuna lettura valida.
   */
  serverNow: number | null;
  /** Lavorazione aperta contata dalle fotocellule; null se non c'è o se è manuale. */
  session: { id: string; startedAt: string } | null;
  devicesEnabled: boolean;
  trial?: boolean;
  /**
   * (G6-3) Lavorazione da fotocellule chiusa a mano (closedBy 'manual-override') che il dato dal vivo indica ancora,
   * quando qui non c'è nessuna lavorazione aperta. La pagina la passa solo in questo caso; null altrimenti.
   */
  manualClose?: { sessionId: string } | null;
  /**
   * Il ponte ha appena lasciato la lavorazione aperta qui e la pagina sta rileggendo le lavorazioni (subito e 4 s dopo,
   * al massimo ALERT_LIMITS.rereadMaxMs): l'avviso d'aggancio aspetta la lettura nuova, così dopo una chiusura dal pulsante
   * il banner non lo mostra per un attimo. La riga del conteggio della pagina, fuori da questo modulo, non aspetta (come
   * prima). All'apertura della pagina, dopo un aggancio e per un'altra lavorazione non si aspetta.
   */
  rereading?: boolean;
};
export type AlertsView = {
  alerts: LineAlert[];
  /** Avvisi accesi: quelli che possono comparire con il ponte e il server di adesso. */
  armed: AlertKind[];
  /** Riga di stato: quali avvisi sono accesi. */
  status: string;
  /** A riposo si legge ogni 3 s solo mentre c'è un avviso che può cambiare presto (non per l'ambra «da correggere»). */
  fastPoll: boolean;
};

/** Avvisi della riga di stato. Il promemoria dopo una chiusura a mano non c'è: la riga resta quella della pre-consegna. */
type StatusKind = Exclude<AlertKind, 'manualClose'>;
const ORDER: readonly StatusKind[] = ['hook', 'stalled', 'closePending', 'unattributed', 'sensor'];
const NAMES: Record<StatusKind, string> = { hook: 'aggancio', stalled: 'numero fermo', closePending: 'CHIUDI in attesa', unattributed: 'cartoni senza lavorazione', sensor: 'fotocellula coperta' };
/** Capability del contratto 1.2 che accende ciascun avviso del ponte nuovo. */
const CAPABILITY: Partial<Record<AlertKind, string>> = { closePending: 'closePending', unattributed: 'unattributed', sensor: 'sensors' };
const TONE_RANK: Record<AlertTone, number> = { red: 0, amber: 1, green: 2 };
const SHOW_ORDER: AlertKind[] = ['manualClose', 'hook', 'closePending', 'unattributed', 'sensor', 'stalled'];
/** (G6-3) Promemoria dopo una chiusura a mano: non blocca «Avvia» e non promette niente. */
export const MANUAL_CLOSE_TEXT = 'La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.';

const hhmm = (ms: number) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const ddmm = (ms: number) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
/** Ora nelle frasi: «18:20» se è di oggi, «18:20 del 10/12» se è di un altro giorno (ora di Roma). */
const when = (ms: number, now: number) => todayRome(new Date(ms)) === todayRome(new Date(now)) ? hhmm(ms) : `${hhmm(ms)} del ${ddmm(ms)}`;
const minutes = (ms: number) => Math.max(0, Math.floor(ms / 60_000));

/** Riga di stato. Con il ponte 1.4.6: «aggancio e numero fermo», gli altri arrivano con il ponte nuovo; mai «non attivi» per tutti. */
export function alertStatus(armed: AlertKind[]): string {
  if (!armed.length) return '';
  const names = ORDER.filter(k => armed.includes(k)).map(k => NAMES[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
  return `Avvisi accesi: ${list}.${ORDER.every(k => armed.includes(k)) ? '' : ' Gli altri avvisi arrivano con il ponte nuovo.'}`;
}

function capabilities(live: Live | null | undefined): Set<string> {
  return new Set(Array.isArray(live?.capabilities) ? live.capabilities.filter((c): c is string => typeof c === 'string') : []);
}

/**
 * Ora del server adesso, in ms, una sola per tutta la pagina Linea (avvisi, riquadri, conteggio, avviso all'avvio): ora
 * del server dell'ultima lettura riuscita più il tempo passato qui da allora, misurato con un orologio che non torna
 * indietro (performance.now() della pagina), mai come differenza di Date.now(): l'orologio dell'iPad o del PC del reparto
 * può saltare avanti e indietro (revisione della PR 60, 11/12/2026). Funzione pura: le ore arrivano dalla pagina.
 * - read.receivedAt identifica la lettura (ora locale di arrivo, usata solo per riconoscerla, mai per un'età);
 * - mark: ora monotona che la pagina ha registrato per una lettura. Se è di un'altra lettura, questa è appena arrivata
 *   e il tempo passato è zero;
 * - monoNow: ora monotona dell'ultimo giro della pagina;
 * - staleAt: lettura che non vale più perché la pagina è tornata visibile (standby dell'iPad, finestra coperta del tutto
 *   o ridotta a icona): mentre il dispositivo dorme performance.now() può non andare avanti. Finché non arriva una
 *   lettura nuova il dato è assente, come all'apertura.
 * null = nessuna lettura valida.
 */
export function serverNowOf(read: { serverTime: string | null | undefined; receivedAt: number | null | undefined }, mark: { at: number; mono: number } | null, staleAt: number | null, monoNow: number): number | null {
  if (read.receivedAt == null || read.receivedAt === staleAt) return null;
  const server = read.serverTime ? Date.parse(read.serverTime) : NaN;
  if (!Number.isFinite(server)) return null;
  const since = mark && mark.at === read.receivedAt ? monoNow - mark.mono : 0;
  return server + (Number.isFinite(since) ? Math.max(0, since) : 0);
}

/**
 * Ripiego dopo un ritorno sulla pagina senza letture nuove per START_WARNING_GRACE_MS (la pagina controlla ogni 5 s:
 * fra 10 e 15 s): l'ultima lettura torna a valere, invecchiata del tempo passato da allora, come prima della G1-3. Il
 * tempo è il più lungo fra quello monotono (performance.now(), che durante lo standby può fermarsi) e quello
 * dell'orologio della pagina (wallNow, Date.now() dell'ultimo giro), che comprende lo standby. null = nessuna lettura.
 */
export function serverNowAfterAbsence(read: { serverTime: string | null | undefined; receivedAt: number | null | undefined }, mark: { at: number; mono: number } | null, monoNow: number, wallNow: number): number | null {
  if (read.receivedAt == null) return null;
  const server = read.serverTime ? Date.parse(read.serverTime) : NaN;
  if (!Number.isFinite(server)) return null;
  const mono = mark && mark.at === read.receivedAt ? monoNow - mark.mono : 0;
  const wall = wallNow - read.receivedAt;
  return server + Math.max(0, Number.isFinite(mono) ? mono : 0, Number.isFinite(wall) ? wall : 0);
}

export function lineAlerts(input: AlertInput): AlertsView {
  if (input.trial || !input.devicesEnabled) return { alerts: [], armed: [], status: '', fastPoll: false };
  const live = input.live ?? null;
  const caps = capabilities(live);
  // Aggancio e numero fermo li calcola il server anche con il ponte 1.4.6; gli altri solo con la capability.
  const armed = ORDER.filter(k => !CAPABILITY[k] || caps.has(CAPABILITY[k]!));
  // L'ambra «da correggere» cambia solo con un cartone nuovo, come quando non c'è nessun avviso: lettura ogni 10 s.
  const view = (alerts: LineAlert[]): AlertsView => ({ alerts, armed, status: alertStatus(armed), fastPoll: alerts.some(a => !(a.kind === 'unattributed' && a.tone === 'amber')) });
  const now = input.serverNow;
  if (!live || now == null || !Number.isFinite(now)) return view([]);
  // Ponte muto o dato vecchio: nessun avviso nuovo, resta «Ponte non risponde» (stesso criterio di bridgeStatus).
  const seen = Date.parse(live.lastSeenAt);
  if (!Number.isFinite(seen) || now - seen > LIVE_STALE_MS) return view([]);

  // Tutte le ore sono già in ora del server (contratto 1.2, «Orologio»): nessuna correzione con clockSkewMs.
  const serverAt = (t: unknown) => { const v = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(v) ? v : null; };
  const session = input.session;
  const hooked = Boolean(session && live.sessionId === session.id);
  // LOGO! non raggiungibile: niente numero fermo, fotocellule o CHIUDI; resta «LOGO! non raggiungibile».
  const plc = live.plcReachable === true;
  const alerts: LineAlert[] = [];

  // (A) Aggancio: la stessa frase della riga del conteggio. Ambra, rosso dopo 30 s; poi una riga verde per 2 minuti.
  if (session && !hooked && !input.rereading) {
    // Si aspetta dall'avvio. Se il ponte non segue nessuna lavorazione (sessionId null) e l'ha lasciata dopo l'avvio,
    // si aspetta da quando l'ha lasciata (cartonsChangedAt): l'avviso riparte ambra invece di essere subito rosso.
    // Con un sessionId diverso i due campi sono di un'altra lavorazione e non si usano (contratto 1.2, «Più dispositivi»):
    // un ponte che conta in un'altra lavorazione diventa rosso 30 s dopo l'avvio.
    const left = live.sessionId === null ? serverAt(live.cartonsChangedAt) : null;
    const from = Math.max(serverAt(session.startedAt) ?? now, left ?? -Infinity);
    const tone: AlertTone = now - from >= ALERT_LIMITS.hookRedMs ? 'red' : 'amber';
    // Nella chiave anche l'inizio dell'attesa: un'altra attesa nella stessa lavorazione riapre l'avviso. Con un ponte solo
    // per linea (contratto 1.2, «Più dispositivi») ogni attesa nuova ha un inizio diverso; un'attesa dovuta alla riga di un
    // secondo dispositivo con un'altra lavorazione conta dall'avvio e ha la stessa chiave della prima attesa dall'avvio.
    alerts.push({ kind: 'hook', tone, text: HOOK_WAIT_TEXT, seenKey: `hook:${session.id}:${from}:${tone}`, whyKey: `hook:${session.id}:${from}`,
      why: 'I cartoni si contano solo dopo l’aggancio. Di solito il ponte si aggancia entro una ventina di secondi dall’avvio. Se non succede, guarda il PC del reparto: ponte acceso e rete.' });
  } else if (session && hooked && plc) {
    // Riga verde solo con il LOGO! raggiungibile: senza, la riga del conteggio dice «LOGO! non raggiungibile».
    const at = serverAt(live.hookedAt);
    if (at !== null && now - at < ALERT_LIMITS.hookOkMs) alerts.push({ kind: 'hook', tone: 'green', text: 'Ponte agganciato: i cartoni vengono contati.', seenKey: `hook-ok:${session.id}:${at}`, whyKey: `hook-ok:${session.id}:${at}`,
      why: 'Il ponte del PC del reparto segue questa lavorazione: da adesso i cartoni che passano davanti alle fotocellule vengono contati.' });
  }

  // (B) CHIUDI in attesa (capability closePending): ambra subito, rosso dopo 60 s; il testo cambia se riguarda un'altra
  // lavorazione o se qui non c'è una lavorazione aperta con le fotocellule.
  const pending = caps.has('closePending') && plc ? live.closePending : null;
  if (pending) {
    const since = serverAt(pending.since);
    const tone: AlertTone = since !== null && now - since >= ALERT_LIMITS.closeRedMs ? 'red' : 'amber';
    const covered = (['a', 'b'] as const).filter(k => pending.sensors?.[k] === true).map(k => k.toUpperCase());
    const look = covered.length === 2 ? 'Guarda le fotocellule A e B: devono essere libere.' : covered.length === 1 ? `Guarda la fotocellula ${covered[0]}: deve essere libera.` : 'Guarda le fotocellule: devono essere libere.';
    const at = since !== null ? ` alle ${when(since, now)}` : '';
    const other = session !== null && pending.sessionId !== null && pending.sessionId !== session.id;
    alerts.push({ kind: 'closePending', tone, seenKey: `close:${pending.sessionId}:${pending.since}:${tone}`, whyKey: `close:${pending.sessionId}:${pending.since}`,
      text: !session ? `CHIUDI premuto${at}, ma qui non c’è una lavorazione aperta con le fotocellule.`
        : other ? `CHIUDI premuto${at} per un’altra lavorazione, non per quella aperta qui. ${look}` : `CHIUDI premuto${at}, la lavorazione non si è ancora chiusa. ${look}`,
      why: 'Il ponte chiude la lavorazione solo quando le due fotocellule sono libere da qualche secondo, così l’ultimo cartone non si perde. Finché il CHIUDI resta in attesa la lavorazione resta aperta e il magazzino non si carica.' });
  }

  // (C) Cartoni senza lavorazione (capability unattributed): rosso solo se l'ultimo ha meno di 10 minuti, poi ambra
  // «da correggere»; il giorno dopo non compare più sulla Linea, se il ponte manda l'ora. Senza nessuna ora valida
  // l'avviso resta ambra finché il ponte manda il numero: i cartoni persi restano visibili. Il numero è uno solo, quello del ponte.
  const loose = caps.has('unattributed') ? live.unattributed : null;
  if (loose && typeof loose.count === 'number' && loose.count > 0) {
    const last = serverAt(loose.lastAt), first = serverAt(loose.firstAt);
    const ref = last ?? first;
    if (ref === null || todayRome(new Date(ref)) === todayRome(new Date(now))) {
      const recent = last !== null && now - last < ALERT_LIMITS.unattributedRedMs;
      const from = first !== null ? ` dalle ${when(first, now)}` : '';
      const what = loose.count > ALERT_LIMITS.unattributedMax ? `Cartoni passati senza lavorazione${from} (numero da verificare)`
        : `${loose.count} ${loose.count === 1 ? 'cartone passato' : 'cartoni passati'} senza lavorazione${from}`;
      alerts.push({ kind: 'unattributed', tone: recent ? 'red' : 'amber', seenKey: `unattributed:${loose.count}:${loose.lastAt}`, whyKey: `unattributed:${loose.firstAt}`,
        text: `${what}: ${recent ? 'non sono contati in nessuna lavorazione' : 'da correggere'}. Avvisa l’amministrazione.`,
        why: 'Sono passati davanti alle fotocellule quando il ponte non seguiva nessuna lavorazione: non sono nel conteggio e non entrano in magazzino da soli. L’amministrazione li corregge nella lavorazione giusta.' });
    }
  }

  // Fotocellula coperta (capability sensors): solo ambra, dopo 2 minuti, solo con una lavorazione agganciata.
  const sensors = caps.has('sensors') && plc && hooked ? live.sensors : null;
  if (sensors) {
    const covered = (['a', 'b'] as const).flatMap(k => {
      const s = sensors[k]; const since = s?.covered === true ? serverAt(s.since) : null;
      return since !== null && now - since >= ALERT_LIMITS.sensorMs ? [{ name: k.toUpperCase(), since, raw: s!.since }] : [];
    });
    if (covered.length) {
      const longest = minutes(now - Math.min(...covered.map(c => c.since)));
      const key = `sensor:${covered.map(c => `${c.name}${c.raw}`).join('|')}`;
      alerts.push({ kind: 'sensor', tone: 'amber', seenKey: key, whyKey: key,
        text: covered.length === 2 ? `Fotocellule A e B coperte da ${longest} min: guarda se c’è un cartone fermo davanti.` : `Fotocellula ${covered[0].name} coperta da ${longest} min: guarda se c’è un cartone fermo davanti.`,
        why: 'Una fotocellula coperta a lungo non vede passare i cartoni: possono non essere contati. Di solito è un cartone fermo davanti o la fotocellula spostata.' });
    }
  }

  // Numero fermo (N2): dal più tardi fra aggancio e ultimo cambio del numero, anche se il numero non è mai cambiato.
  // Un solo avviso per causa: «fotocellula coperta» e «CHIUDI in attesa» lo nascondono. Con il ponte 1.4.6 è l'unico
  // avviso durante un CHIUDI che non si chiude (il 05/12 è durato 61 minuti): la frase vale anche a linea ferma.
  if (session && hooked && plc && !alerts.some(a => a.kind === 'closePending' || a.kind === 'sensor')) {
    const times = [serverAt(live.hookedAt), serverAt(live.cartonsChangedAt)].filter((v): v is number => v !== null);
    const from = times.length ? Math.max(...times) : null;
    if (from !== null && now - from >= ALERT_LIMITS.stalledMs) alerts.push({ kind: 'stalled', tone: 'amber', seenKey: `stalled:${session.id}:${from}`, whyKey: `stalled:${session.id}:${from}`,
      text: `Il numero non sale da ${minutes(now - from)} min. Se la linea gira, o hai premuto CHIUDI e non si chiude, guarda le fotocellule.`,
      why: 'Il numero dei cartoni è fermo. In una pausa è normale. Se la linea gira, i cartoni non vengono contati: di solito è una fotocellula coperta o spostata. Dopo il CHIUDI la lavorazione si chiude solo quando le due fotocellule sono libere.' });
  }

  // (G6-3) Dopo una chiusura a mano il ponte segue ancora la lavorazione chiusa fino alla sua lettura successiva: promemoria
  // ambra sulla schermata di avvio, finché il segnale fresco indica quella lavorazione. Mai dopo una chiusura del ponte
  // (closedBy 'device': la pagina non la passa). Non blocca «Avvia».
  const closedByHand = input.manualClose ?? null;
  if (!session && closedByHand && live.sessionId === closedByHand.sessionId) alerts.push({ kind: 'manualClose', tone: 'amber', text: MANUAL_CLOSE_TEXT, seenKey: `manual-close:${closedByHand.sessionId}`, whyKey: `manual-close:${closedByHand.sessionId}`,
    why: 'Il ponte del PC del reparto si accorge della chiusura a mano alla sua lettura successiva, di solito entro pochi secondi. Fino ad allora segue ancora la lavorazione chiusa. Questo avviso sparisce quando il ponte la lascia.' });

  alerts.sort((x, y) => TONE_RANK[x.tone] - TONE_RANK[y.tone] || SHOW_ORDER.indexOf(x.kind) - SHOW_ORDER.indexOf(y.kind));
  return view(alerts);
}

/**
 * (G6-3) Ingresso manualClose di lineAlerts: la lavorazione che il dato dal vivo indica, se è da fotocellule e chiusa a
 * mano (closedBy 'manual-override') e qui non c'è nessuna lavorazione aperta. Mai per una chiusura del ponte ('device').
 */
export function manualCloseOf(sessions: readonly { id: string; status: string; closedBy?: string }[], live: Live | null | undefined, openHere: boolean): { sessionId: string } | null {
  const id = live?.sessionId;
  if (openHere || typeof id !== 'string') return null;
  const followed = sessions.find(s => s.id === id);
  return followed && followed.status === 'closed' && followed.closedBy === 'manual-override' ? { sessionId: followed.id } : null;
}

/** Riquadro «Fotocellule» (capability sensors, LOGO! raggiungibile): stato di A e B con l'ora «da quando». null = spento. */
export type SensorCell = { name: string; state: 'coperta' | 'libera' | 'non nota'; since: string | null };
export function sensorCells(live: Live | null | undefined, serverNow: number | null): SensorCell[] | null {
  if (!live || !capabilities(live).has('sensors') || live.plcReachable !== true || !live.sensors) return null;
  const seen = Date.parse(live.lastSeenAt);
  if (serverNow == null || !Number.isFinite(seen) || serverNow - seen > LIVE_STALE_MS) return null;
  const now = serverNow;
  // Ore già in ora del server (contratto 1.2, «Orologio»); con la data se sono di un altro giorno.
  return (['a', 'b'] as const).map(k => {
    const s = live.sensors?.[k]; const at = s?.since ? Date.parse(s.since) : NaN;
    return { name: `Fotocellula ${k.toUpperCase()}`, state: s?.covered === true ? 'coperta' : s?.covered === false ? 'libera' : 'non nota', since: Number.isFinite(at) ? when(at, now) : null };
  });
}

/**
 * Scheda «Ultima chiusura»: ANOM e attesa del CHIUDI dal lastClose del heartbeat, solo con lo stesso sessionId
 * (capability lastClose). ANOM compare solo qui, mai come avviso. null = niente da aggiungere.
 */
export function lastCloseDetails(live: Live | null | undefined, sessionId: string): string | null {
  const close = live && capabilities(live).has('lastClose') ? live.lastClose : null;
  if (!close || close.sessionId !== sessionId) return null;
  const parts: string[] = [];
  if (typeof close.anomDelta === 'number') parts.push(`Passaggi non contati durante la lavorazione (ANOM sul display del LOGO!): +${close.anomDelta}`);
  if (typeof close.waitedMs === 'number') { const s = Math.round(close.waitedMs / 1000); parts.push(`${parts.length ? 'attesa' : 'Attesa'} del CHIUDI: ${s < 120 ? `${s} s` : `${minutes(close.waitedMs)} min`}`); }
  return parts.length ? parts.join(' · ') + '.' : null;
}
