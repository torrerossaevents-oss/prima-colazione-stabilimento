/**
 * Avvisi della pagina Linea (G1-3, pre-consegna G1 del PC reparto dell'11/12/2026). Modulo puro: nessuna lettura e
 * nessun orologio qui, l'ora del server arriva dalla pagina. Usa solo i campi del contratto 1.2
 * (docs/CONTRATTO-PONTE-SERVER.md). Gli avvisi del ponte nuovo restano spenti finché il ponte non dichiara la sua
 * capability: con il ponte 1.4.6 si accendono solo l'aggancio e il numero fermo. Nessun suono; nessuna frase
 * «ferma la linea»: le frasi dicono dove guardare o la procedura di sempre.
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
} as const;

export type AlertKind = 'hook' | 'closePending' | 'unattributed' | 'sensor' | 'stalled';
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
};
export type AlertInput = {
  live: Live | null | undefined;
  /** Ora del server adesso, in ms: ora dell'ultima lettura più il tempo passato qui da allora. null = nessuna lettura. */
  serverNow: number | null;
  /** Lavorazione aperta contata dalle fotocellule; null se non c'è o se è manuale. */
  session: { id: string; startedAt: string } | null;
  devicesEnabled: boolean;
  trial?: boolean;
};
export type AlertsView = {
  alerts: LineAlert[];
  /** Avvisi accesi: quelli che possono comparire con il ponte e il server di adesso. */
  armed: AlertKind[];
  /** Riga di stato: quali avvisi sono accesi. */
  status: string;
  /** A riposo si legge ogni 3 s solo mentre c'è un avviso. */
  fastPoll: boolean;
};

const ORDER: AlertKind[] = ['hook', 'stalled', 'closePending', 'unattributed', 'sensor'];
const NAMES: Record<AlertKind, string> = { hook: 'aggancio', stalled: 'numero fermo', closePending: 'CHIUDI in attesa', unattributed: 'cartoni senza lavorazione', sensor: 'fotocellula coperta' };
/** Capability del contratto 1.2 che accende ciascun avviso del ponte nuovo. */
const CAPABILITY: Partial<Record<AlertKind, string>> = { closePending: 'closePending', unattributed: 'unattributed', sensor: 'sensors' };
const TONE_RANK: Record<AlertTone, number> = { red: 0, amber: 1, green: 2 };
const SHOW_ORDER: AlertKind[] = ['hook', 'closePending', 'unattributed', 'sensor', 'stalled'];

const hhmm = (ms: number) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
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

export function lineAlerts(input: AlertInput): AlertsView {
  if (input.trial || !input.devicesEnabled) return { alerts: [], armed: [], status: '', fastPoll: false };
  const live = input.live ?? null;
  const caps = capabilities(live);
  // Aggancio e numero fermo li calcola il server anche con il ponte 1.4.6; gli altri solo con la capability.
  const armed = ORDER.filter(k => !CAPABILITY[k] || caps.has(CAPABILITY[k]!));
  const view = (alerts: LineAlert[]): AlertsView => ({ alerts, armed, status: alertStatus(armed), fastPoll: alerts.length > 0 });
  const now = input.serverNow;
  if (!live || now == null || !Number.isFinite(now)) return view([]);
  // Ponte muto o dato vecchio: nessun avviso nuovo, resta «Ponte non risponde» (stesso criterio di bridgeStatus).
  const seen = Date.parse(live.lastSeenAt);
  if (!Number.isFinite(seen) || now - seen > LIVE_STALE_MS) return view([]);

  // Ore del server (hookedAt, cartonsChangedAt) e ore del ponte, riportate all'ora del server con lo scarto misurato.
  const skew = caps.has('clockSkew') && typeof live.clockSkewMs === 'number' && Number.isFinite(live.clockSkewMs) ? live.clockSkewMs : 0;
  const serverAt = (t: unknown) => { const v = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(v) ? v : null; };
  const bridgeAt = (t: unknown) => { const v = serverAt(t); return v === null ? null : v - skew; };
  const session = input.session;
  const hooked = Boolean(session && live.sessionId === session.id);
  // LOGO! non raggiungibile: niente numero fermo, fotocellule o CHIUDI; resta «LOGO! non raggiungibile».
  const plc = live.plcReachable === true;
  const alerts: LineAlert[] = [];

  // (A) Aggancio: la stessa frase della riga del conteggio. Ambra, rosso dopo 30 s; poi una riga verde per 2 minuti.
  if (session && !hooked) {
    // Si aspetta dall'avvio, o dall'ultimo cambio del ponte se è più tardi: dopo una chiusura dal pulsante il ponte lascia
    // la lavorazione qualche secondo prima che il gestionale la chiuda, e l'avviso riparte ambra invece di essere subito rosso.
    const from = Math.max(serverAt(session.startedAt) ?? now, serverAt(live.cartonsChangedAt) ?? -Infinity);
    const tone: AlertTone = now - from >= ALERT_LIMITS.hookRedMs ? 'red' : 'amber';
    alerts.push({ kind: 'hook', tone, text: HOOK_WAIT_TEXT, seenKey: `hook:${session.id}:${tone}`,
      why: 'I cartoni si contano solo dopo l’aggancio. Di solito il ponte si aggancia entro una decina di secondi dall’avvio. Se non succede, guarda il PC del reparto: ponte acceso e rete.' });
  } else if (session && hooked) {
    const at = serverAt(live.hookedAt);
    if (at !== null && now - at < ALERT_LIMITS.hookOkMs) alerts.push({ kind: 'hook', tone: 'green', text: 'Ponte agganciato: i cartoni vengono contati.', seenKey: `hook-ok:${session.id}`,
      why: 'Il ponte del PC del reparto segue questa lavorazione: da adesso i cartoni che passano davanti alle fotocellule vengono contati.' });
  }

  // (B) CHIUDI in attesa (capability closePending): ambra subito, rosso dopo 60 s; il testo cambia se riguarda un'altra lavorazione.
  const pending = caps.has('closePending') && plc ? live.closePending : null;
  if (pending) {
    const since = bridgeAt(pending.since);
    const tone: AlertTone = since !== null && now - since >= ALERT_LIMITS.closeRedMs ? 'red' : 'amber';
    const covered = (['a', 'b'] as const).filter(k => pending.sensors?.[k] === true).map(k => k.toUpperCase());
    const look = covered.length === 2 ? 'guarda le fotocellule A e B: devono essere libere' : covered.length === 1 ? `guarda la fotocellula ${covered[0]}: deve essere libera` : 'guarda le fotocellule: devono essere libere';
    const at = since !== null ? ` alle ${hhmm(since)}` : '';
    const other = !session || (pending.sessionId !== null && pending.sessionId !== session.id);
    alerts.push({ kind: 'closePending', tone, seenKey: `close:${pending.sessionId}:${pending.since}:${tone}`,
      text: other ? `CHIUDI premuto${at} per un’altra lavorazione, non per quella aperta qui: ${look}.` : `CHIUDI premuto${at}, la lavorazione non si è ancora chiusa: ${look}.`,
      why: 'Il ponte chiude la lavorazione solo quando le due fotocellule sono libere da qualche secondo, così l’ultimo cartone non si perde. Finché il CHIUDI resta in attesa la lavorazione resta aperta e il magazzino non si carica.' });
  }

  // (C) Cartoni senza lavorazione (capability unattributed): rosso solo se l'ultimo ha meno di 10 minuti, poi ambra
  // «da correggere»; il giorno dopo non compare più sulla Linea. Il numero è uno solo, quello del ponte.
  const loose = caps.has('unattributed') ? live.unattributed : null;
  if (loose && typeof loose.count === 'number' && loose.count > 0) {
    const last = bridgeAt(loose.lastAt), first = bridgeAt(loose.firstAt);
    const ref = last ?? first;
    if (ref === null || todayRome(new Date(ref)) === todayRome(new Date(now))) {
      const recent = last !== null && now - last < ALERT_LIMITS.unattributedRedMs;
      const from = first !== null ? ` dalle ${hhmm(first)}` : '';
      const what = loose.count > ALERT_LIMITS.unattributedMax ? `Cartoni passati senza lavorazione${from}: numero da verificare`
        : `${loose.count} ${loose.count === 1 ? 'cartone passato' : 'cartoni passati'} senza lavorazione${from}`;
      alerts.push({ kind: 'unattributed', tone: recent ? 'red' : 'amber', seenKey: `unattributed:${loose.count}:${loose.lastAt}`,
        text: `${what}: ${recent ? 'non sono contati in nessuna lavorazione' : 'da correggere'}. Avvisa l’amministrazione.`,
        why: 'Sono passati davanti alle fotocellule quando il ponte non seguiva nessuna lavorazione: non sono nel conteggio e non entrano in magazzino da soli. L’amministrazione li corregge nella lavorazione giusta.' });
    }
  }

  // Fotocellula coperta (capability sensors): solo ambra, dopo 2 minuti, solo con una lavorazione agganciata.
  const sensors = caps.has('sensors') && plc && hooked ? live.sensors : null;
  if (sensors) {
    const covered = (['a', 'b'] as const).flatMap(k => {
      const s = sensors[k]; const since = s?.covered === true ? bridgeAt(s.since) : null;
      return since !== null && now - since >= ALERT_LIMITS.sensorMs ? [{ name: k.toUpperCase(), since, raw: s!.since }] : [];
    });
    if (covered.length) {
      const longest = minutes(now - Math.min(...covered.map(c => c.since)));
      alerts.push({ kind: 'sensor', tone: 'amber', seenKey: `sensor:${covered.map(c => `${c.name}${c.raw}`).join('|')}`,
        text: covered.length === 2 ? `Fotocellule A e B coperte da ${longest} min: guarda se c’è un cartone fermo davanti.` : `Fotocellula ${covered[0].name} coperta da ${longest} min: guarda se c’è un cartone fermo davanti.`,
        why: 'Una fotocellula coperta a lungo non vede passare i cartoni: possono non essere contati. Di solito è un cartone fermo davanti o la fotocellula spostata.' });
    }
  }

  // Numero fermo (N2): dal più tardi fra aggancio e ultimo cambio del numero, anche se il numero non è mai cambiato.
  // Un solo avviso per causa: «fotocellula coperta» e «CHIUDI in attesa» lo nascondono.
  if (session && hooked && plc && !alerts.some(a => a.kind === 'closePending' || a.kind === 'sensor')) {
    const times = [serverAt(live.hookedAt), serverAt(live.cartonsChangedAt)].filter((v): v is number => v !== null);
    const from = times.length ? Math.max(...times) : null;
    if (from !== null && now - from >= ALERT_LIMITS.stalledMs) alerts.push({ kind: 'stalled', tone: 'amber', seenKey: `stalled:${session.id}:${from}`,
      text: `Il numero non sale da ${minutes(now - from)} min. Se la linea gira, una fotocellula può essere coperta: guarda le fotocellule.`,
      why: 'Il numero dei cartoni è fermo. In una pausa è normale. Se la linea gira, i cartoni non vengono contati: di solito è una fotocellula coperta o spostata.' });
  }

  alerts.sort((x, y) => TONE_RANK[x.tone] - TONE_RANK[y.tone] || SHOW_ORDER.indexOf(x.kind) - SHOW_ORDER.indexOf(y.kind));
  return view(alerts);
}

/** Riquadro «Fotocellule» (capability sensors, LOGO! raggiungibile): stato di A e B con l'ora «da quando». null = spento. */
export type SensorCell = { name: string; state: 'coperta' | 'libera' | 'non nota'; since: string | null };
export function sensorCells(live: Live | null | undefined, serverNow: number | null): SensorCell[] | null {
  if (!live || !capabilities(live).has('sensors') || live.plcReachable !== true || !live.sensors) return null;
  const seen = Date.parse(live.lastSeenAt);
  if (serverNow == null || !Number.isFinite(seen) || serverNow - seen > LIVE_STALE_MS) return null;
  const skew = capabilities(live).has('clockSkew') && typeof live.clockSkewMs === 'number' ? live.clockSkewMs : 0;
  return (['a', 'b'] as const).map(k => {
    const s = live.sensors?.[k]; const at = s?.since ? Date.parse(s.since) : NaN;
    return { name: `Fotocellula ${k.toUpperCase()}`, state: s?.covered === true ? 'coperta' : s?.covered === false ? 'libera' : 'non nota', since: Number.isFinite(at) ? hhmm(at - skew) : null };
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
  if (typeof close.anomDelta === 'number') parts.push(`ANOM durante la lavorazione: +${close.anomDelta}`);
  if (typeof close.waitedMs === 'number') { const s = Math.round(close.waitedMs / 1000); parts.push(`attesa del CHIUDI: ${s < 120 ? `${s} s` : `${minutes(close.waitedMs)} min`}`); }
  return parts.length ? parts.join(' · ') + '.' : null;
}
