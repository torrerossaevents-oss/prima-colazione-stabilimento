"use client";
/**
 * App «Linea» per l'iPad della produzione (/linea, installabile dalla schermata Home).
 * 1. Etichetta scelta dalle cartelle, dal file .nlbl (impronta) o con il codice → articolo del gestionale.
 * 2. Avvio con lotto (AAMMGG di oggi) e scadenza calcolati, operatore ricordato.
 * 3. Contatore grande, chiusura con carico in magazzino.
 * Stesso archivio e stesse regole del gestionale: ogni operazione passa da /api/workspace con
 * versione attesa e identificativo stabile (una risposta persa non crea doppioni).
 */
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ChangeEvent } from 'react';
import { Check, CircleAlert, Eye, FileUp, FolderOpen, LayoutDashboard, Maximize, Minimize, PenLine, Play, RefreshCw, Save, ScanLine, Wheat, X } from 'lucide-react';
import { activeSession, addDays, DEFAULT_SHELF_LIFE_MONTHS, LABEL_PRINTABLE, labelJobDue, labelProducts, labelsFor, lotHeld, manualLotCheck, manualLotStartText, previousLotFor, productByScan, productionArea, productionDay, productionExpiry, productionLot, proposedLot, todayLotFor, todayRome, type Action, type LabelJob, type LabelTemplate, type Product, type State } from '../lib/domain';
import { bridgeText, bridgeTimeToServer, LAST_SEND_BOX, lastJobView, lateWarningText, sentClock, sessionLabelLine, type LiveClock } from '../lib/label-line';
import { canRecord, roleNames, type Role } from '../lib/permissions';
import { describeError, listPending, readWorkspaceResponse, removePending, request, writePending } from '../lib/client-api';
import { APP_VERSION, pageOutdated, PAGE_OUTDATED_TEXT } from '../lib/app-version';
import LabelPreview from './label-preview';
import { useLiveCount, type LiveCount } from './live-count';
import { lastLineClose, type LineClose } from '../lib/line-close';
import { bridgeStatus, freshLoadInFlight, fullReloadAt, liveChangeMark, liveMessage, linePollMs, liveView, startBridgeWarning, versionReloadDue, LINE_IDLE_POLL_MS, LIVE_STALE_MS, START_WARNING_GRACE_MS, type BridgeStatus, type Live, type LiveChangeMark, type LivePrinter } from '../lib/live';
import { ALERT_LIMITS, lastCloseDetails, lineAlerts, manualCloseOf, sensorCells, serverNowAfterAbsence, serverNowOf, type LineAlert, type SensorCell } from '../lib/line-alerts';
import { applicatorBox, applicatorStep, newApplicatorMemory, type ApplicatorBox } from '../lib/applicator-check';

type Resp = { state: State; version: number; role?: Role; error?: string; duplicate?: boolean; devicesEnabled?: boolean; appVersion?: string };
// noRead: dopo un ritorno sulla pagina nessuna lettura nuova da START_WARNING_GRACE_MS: il ponte conta come muto.
type LiveData = { live: Live | null; serverTime: string | null; receivedAt?: number | null; noRead?: boolean };
/** Stato del ponte; con noRead il ponte è «non risponde», come l'avviso all'avvio dopo la stessa attesa. */
function statusOf(d: LiveData, sessionId: string | null): BridgeStatus {
  const st = bridgeStatus(d.live, d.serverTime, sessionId);
  return d.noRead && !st.silent ? { ...st, silent: true, hooked: sessionId ? false : null, plcReachable: null } : st;
}
const OPERATOR_KEY = 'prima-colazione-linea-operatore';
const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const itDate = (d: string) => d.split('-').reverse().join('/');
const time = (v: string) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(v));
const clock = (v: string) => { const d = new Date(v); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Rome' }).format(d) : '—'; };
/** G2-2, D3: segnale di versione valido adesso (ref aggiornato a ogni render) e nessuna operazione incerta in questo browser. */
const versionSignalOn = (signal: { current: boolean }) => signal.current && listPending().length === 0;

export default function LineApp() {
  const [state, setState] = useState<State | null>(null);
  const [version, setVersion] = useState(0);
  const [role, setRole] = useState<Role>('laboratorio');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const today = todayRome(new Date(now));
  const can = (type: Action['type']) => canRecord(role, type);

  const [devicesEnabled, setDevicesEnabled] = useState(false);
  // La chiusura dal pulsante della linea non usa più un avviso che sparisce: resta il riquadro «Ultima chiusura».
  // Pagina aperta prima di una pubblicazione: avviso fisso e niente salvataggi finché non si ricarica (lib/app-version.ts).
  const [outdated, setOutdated] = useState(false);
  // G2-2: ore di performance.now() di questa pagina per le ricariche (D2, D3, D4), mai differenze di Date.now().
  const appliedAt = useRef<number | null>(null);      // ultimo apply(): lettura completa o risposta di un invio
  const loadStartedAt = useRef<number | null>(null);  // partenza dell'ultima lettura completa
  const loadsStarted = useRef(0);                     // letture complete partite: la prima dopo un cambio del ponte (D4)
  const flyingSince = useRef(new Map<number, number>()); // letture complete in volo: numero → partenza (performance.now())
  const loadEnded = useRef(new Set<(seq: number) => void>()); // chi aspetta la fine di una lettura completa (D4)
  const [loadOk, setLoadOk] = useState(false);        // l'ultima lettura completa è riuscita (D3, D5)
  const [lastOkLoad, setLastOkLoad] = useState<number | null>(null); // performance.now() dell'ultima riuscita (D3)
  const [loadEnds, setLoadEnds] = useState(0);        // letture complete finite: D2 ricontrolla
  const busyNow = useRef(false);                      // invio in corso, letto dai timer
  const apply = (data: Resp) => {
    if (pageOutdated(data.appVersion)) setOutdated(true);
    appliedAt.current = performance.now();
    setState(data.state); setVersion(data.version); if (data.role) setRole(data.role); if (typeof data.devicesEnabled === 'boolean') setDevicesEnabled(data.devicesEnabled);
  };
  const load = useCallback(async () => {
    const seq = ++loadsStarted.current; const startedAt = performance.now(); loadStartedAt.current = startedAt; flyingSince.current.set(seq, startedAt);
    try {
      const res = await request('/api/workspace'); const data = await readWorkspaceResponse<Resp>(res);
      if (!res.ok) throw new Error(data.error || 'Archivio non raggiungibile.');
      apply(data); setError(''); setNow(Date.now()); setLoadOk(true); setLastOkLoad(performance.now());
      // An operation left uncertain (lost answer) is checked on the server receipt before anything else.
      for (const p of listPending()) {
        const r = await request('/api/workspace/receipt?id=' + encodeURIComponent(p.id)); const body = await r.json() as { committed?: boolean };
        if (r.ok && body.committed) removePending(p.id); else setUncertain(true);
      }
    } catch (e) { setLoadOk(false); setError(describeError(e, 'Archivio non raggiungibile: controlla la rete dell’iPad.')); }
    finally { flyingSince.current.delete(seq); setLoadEnds(k => k + 1); for (const ended of [...loadEnded.current]) ended(seq); }
  }, []);
  // Segnale di versione (D3): con /live attivo, l'ultima lettura /live riuscita con la versione, l'ultima lettura completa
  // riuscita e nessuna operazione incerta, la pagina rilegge tutto quando cambia la versione e ogni 2 minuti. Altrimenti
  // come prima: ogni 15 s. Mai una lettura completa automatica durante un invio.
  const versionSignal = useRef(false);
  const pendingLoad = useRef(false);
  // Lettura completa automatica (D3, D5): durante un invio si rimanda alla sua fine. Quella di D5 non parte se ce n'è già
  // una in volo da meno di 15 s (quella mostra o toglie gli errori); una in volo da più tempo è ferma a metà e non conta
  // (freshLoadInFlight). I 2 minuti e la lettura rimandata partono comunque.
  const autoLoad = useCallback((unlessLoading = false) => { if (busyNow.current) pendingLoad.current = true; else if (!unlessLoading || !freshLoadInFlight(flyingSince.current.values(), performance.now())) void load(); }, [load]);
  useEffect(() => {
    const first = setTimeout(() => { void load(); }, 0);
    const tick = setInterval(() => { if (document.visibilityState === 'visible' && !busyNow.current && !versionSignalOn(versionSignal)) void load(); }, 15_000);
    const visible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(first); clearInterval(tick); document.removeEventListener('visibilitychange', visible); };
  }, [load]);
  useEffect(() => { if (!busy && pendingLoad.current) { pendingLoad.current = false; autoLoad(); } }, [busy, autoLoad]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  /** Same protocol as the main app: expected version + stable id; an uncertain answer keeps the id for the retry. */
  async function send(action: Action, message: string): Promise<boolean> {
    if (busy) return false;
    if (outdated) { setError(PAGE_OUTDATED_TEXT); return false; }
    const key = JSON.stringify(action);
    const previous = listPending().find(p => p.key === key);
    const id = previous?.id ?? crypto.randomUUID();
    writePending({ key, id, version, label: message, at: new Date().toISOString(), status: 'sending' });
    busyNow.current = true; setBusy(true); setError('');
    let sure = false;
    try {
      const res = await request('/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: previous?.version ?? version, requestId: id, appVersion: APP_VERSION }) }, 20_000);
      const data = await readWorkspaceResponse<Resp>(res); if (pageOutdated(data.appVersion)) setOutdated(true);
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) { sure = true; removePending(id); }
        if (res.status === 409 && data.state) apply(data);
        throw new Error(data.error || 'Operazione non riuscita.');
      }
      apply(data); removePending(id); setUncertain(false);
      setToast(data.duplicate ? 'Operazione già registrata: nessun doppione.' : message);
      return true;
    } catch (e) {
      if (!sure) { writePending({ key, id, version: previous?.version ?? version, label: message, at: new Date().toISOString(), status: 'uncertain' }); setUncertain(true); }
      setError(describeError(e, 'Operazione non riuscita.') + (sure ? '' : ' Risposta non arrivata: ripeti la stessa operazione, non verrà registrata due volte.'));
      return false;
    } finally { busyNow.current = false; setBusy(false); }
  }

  const current = state ? activeSession(state) : undefined;
  const day = state ? productionDay(state.sessions, today) : null;
  const lastClose = state && !current ? lastLineClose(state) : null;
  // Stato del ponte e conteggio dal vivo, ogni linePollMs (lib/live.ts, G2-2): 1 s dopo «Avvia» finché il ponte non
  // aggancia (al massimo 60 s), 3 s con una lavorazione da fotocellule aperta (sempre 1 s con il ponte agganciato, Teo 18/12, anche
  // con un avviso e dopo ore ferme, A1), 10 s dopo 5 minuti senza cambi e senza avvisi solo con un dato fresco del ponte su
  // un'altra lavorazione o su nessuna (dato vecchio o nessun dato: 3 s); senza
  // lavorazione 10 s (3 s solo mentre c'è un avviso della Linea, G1-3).
  // L'intervallo dipende dalla lettura stessa: si calcola più sotto e arriva qui con lo stato pollMs.
  const deviceRun = current?.source === 'device';
  const [pollMs, setPollMs] = useState(LINE_IDLE_POLL_MS);
  const polled = useLiveCount(devicesEnabled || deviceRun, pollMs);
  // Ora del server adesso, una sola per tutta la pagina (avvisi, riquadri, conteggio, avviso all'avvio): ora del server
  // dell'ultima lettura riuscita più il tempo passato qui da allora, misurato con performance.now(), che non torna
  // indietro come l'orologio dell'iPad o del PC (serverNowOf in lib/line-alerts.ts). Se questa pagina non riesce più a
  // leggere (rete del PC, accesso scaduto) il dato invecchia lo stesso e compare «Ponte non risponde». Mentre la pagina è
  // nascosta (coperta del tutto da un'altra finestra, browser ridotto a icona, standby) non legge e anche questo giro si
  // ferma: il dato non invecchia dove nessuno lo vede, così al ritorno non c'è un avviso nato nel frattempo (niente
  // lampi). Al ritorno vale l'assenza qui sotto. Una finestra che la copre solo in parte non la nasconde.
  const [monoNow, setMonoNow] = useState(() => performance.now());
  // Lo stesso battito legge anche Date.now() per il giorno di produzione (today, G2-2 D7): a mezzanotte cambia entro 5 s.
  const [wallNow, setWallNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') { setMonoNow(performance.now()); setNow(Date.now()); setWallNow(Date.now()); } }, 5_000); return () => clearInterval(t); }, []);
  // Ora monotona di ogni lettura riuscita. receivedAt (ora locale di arrivo) serve solo a riconoscere la lettura.
  const [readMark, setReadMark] = useState<{ at: number; mono: number } | null>(null);
  const lastRead = useRef<number | null>(null);
  useEffect(() => {
    const at = polled.receivedAt; lastRead.current = at;
    if (at == null) return;
    const mono = performance.now();
    queueMicrotask(() => setReadMark({ at, mono }));
  }, [polled.receivedAt]);
  // Ritorno sulla pagina (standby dell'iPad, finestra coperta del tutto o ridotta a icona): mentre il dispositivo dorme
  // performance.now() può non andare avanti, quindi l'ultima lettura non vale più. Finché non ne arriva una nuova il dato
  // è assente, come all'apertura: nessun avviso calcolato sul dato vecchio e nessun numero vecchio mostrato come attuale.
  // away: lettura che non vale più, ora monotona del ritorno e avviso all'avvio di quel momento (warned). Un altro ritorno
  // senza una lettura nuova in mezzo non cambia niente: l'attesa dell'avviso all'avvio non riparte.
  const [away, setAway] = useState<{ at: number; mono: number; warned: boolean } | null>(null);
  const warnedNow = useRef(false);
  // performance.now() dell'ultimo ritorno visibile, di ogni ritorno anche senza una lettura nuova in mezzo (per G3-2 e G5-2;
  // away resta l'ora del primo ritorno dopo l'ultima lettura).
  const lastReturn = useRef<number | null>(null);
  useEffect(() => {
    const mark = () => {
      lastReturn.current = performance.now();
      const at = lastRead.current; if (at == null) return;
      const mono = performance.now(), warned = warnedNow.current;
      setAway(prev => prev && prev.at === at ? prev : { at, mono, warned });
    };
    const back = () => { if (document.visibilityState === 'visible') mark(); };
    const shown = (e: PageTransitionEvent) => { if (e.persisted) mark(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pageshow', shown);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('pageshow', shown); };
  }, []);
  const absent = away && polled.receivedAt === away.at ? away : null;
  // Ripiego (come la schermata di avvio): senza una lettura nuova entro START_WARNING_GRACE_MS dal ritorno (fra 10 e 15 s)
  // l'ultima lettura torna a valere, invecchiata anche dello standby, e il ponte conta come muto: «Ponte non risponde da
  // N s», come prima della G1-3. Gli avvisi della linea restano spenti fino alla lettura nuova.
  const noRead = absent !== null && monoNow - absent.mono >= START_WARNING_GRACE_MS;
  const serverNow = noRead ? serverNowAfterAbsence(polled, readMark, monoNow, wallNow) : serverNowOf(polled, readMark, away?.at ?? null, monoNow);
  const liveData: LiveData = serverNow === null ? { live: null, serverTime: null } : { live: polled.live, serverTime: new Date(serverNow).toISOString(), ...(noRead ? { noRead } : {}) };
  const alertServerNow = absent ? null : serverNow;
  // Il ponte ha appena lasciato la lavorazione aperta qui (per esempio con CHIUDI): la pagina rilegge le lavorazioni subito
  // e 4 s dopo, e fino ad allora l'avviso d'aggancio aspetta, al massimo ALERT_LIMITS.rereadMaxMs (10 s). Si calcola qui,
  // non in un effetto, così non compare nemmeno per un attimo: nel giro in cui il dato cambia, bridgeSeen ha ancora la
  // lavorazione di prima. Si parte dalla prima lettura vera: all'apertura della pagina non si aspetta. Si segue l'ultima
  // lettura arrivata anche quando il dato è assente dopo un ritorno sulla pagina: l'assenza non è un cambio del ponte.
  const liveSession = polled.live?.sessionId ?? null;
  const hasReading = polled.receivedAt != null;
  const [bridgeSeen, setBridgeSeen] = useState<{ live: string | null; left: string | null } | null>(null);
  const justLeft = !bridgeSeen ? null : bridgeSeen.live !== liveSession ? bridgeSeen.live : bridgeSeen.left;
  const rereading = justLeft !== null && current?.id === justLeft && liveSession !== justLeft;
  const alertView = lineAlerts({ live: absent ? null : liveData.live, serverNow: alertServerNow, session: deviceRun && current ? { id: current.id, startedAt: current.startedAt } : null, devicesEnabled: Boolean(state) && (devicesEnabled || deviceRun),
    // G6-3: promemoria dopo una chiusura a mano, solo sulla schermata di avvio (nessuna lavorazione aperta qui).
    manualClose: state ? manualCloseOf(state.sessions, absent ? null : liveData.live, Boolean(current)) : null, rereading });
  // G3-2: riquadro «Guarda l'applicatore» (lib/applicator-check.ts). La memoria sta in RunView, una per lavorazione: RunView
  // passa qui il riquadro di adesso, o null, e lo toglie quando si smonta (chiusura della lavorazione). Si disegna nella
  // section degli avvisi, dopo i rossi e gli ambra e prima della riga verde. Un riquadro con la stessa chiave non cambia lo
  // stato: niente giri di render.
  const [applicator, setApplicator] = useState<ApplicatorBox | null>(null);
  const onApplicator = useCallback((box: ApplicatorBox | null) => setApplicator(prev => (prev?.key ?? null) === (box?.key ?? null) ? prev : box), []);
  // Si mostra solo per la lavorazione aperta qui e con un dato valido: al ritorno sulla pagina, finché non arriva una
  // lettura nuova, niente riquadro, come per gli avvisi (la memoria in RunView resta). Mai dopo i suoi 3 minuti sull'ora
  // del server, anche prima che RunView lo tolga.
  const applicatorShown = applicator && current && applicator.sessionId === current.id && alertServerNow !== null && alertServerNow < applicator.until ? applicator : null;
  // Ripiego senza cartonsChangedAt in /live: la pagina segna quando cambiano lavorazione seguita o cartoni (liveChangeMark).
  const [changeMark, setChangeMark] = useState<LiveChangeMark | null>(null);
  useEffect(() => {
    if (polled.receivedAt == null) return;
    const live = polled.live, serverTime = polled.serverTime;
    queueMicrotask(() => setChangeMark(m => liveChangeMark(m, live, serverTime)));
  }, [polled.receivedAt, polled.live, polled.serverTime]);
  const wantPollMs = linePollMs({ run: deviceRun && current ? { id: current.id, startedAt: current.startedAt } : null, alertsFast: alertView.fastPoll, serverNow: alertServerNow, live: absent ? null : liveData.live, seenChangeAt: changeMark?.at ?? null, returning: absent !== null && !noRead });
  useEffect(() => { if (wantPollMs !== pollMs) queueMicrotask(() => setPollMs(wantPollMs)); }, [wantPollMs, pollMs]);
  // «Ho visto»: l'avviso resta, ridotto a una riga, finché il suo valore non cambia (seenKey) e finché resta nel banner. Si
  // tengono solo le chiavi degli avvisi presenti, perché la pagina resta aperta per giorni: un avviso che sparisce con un
  // dato fresco (per esempio LOGO! non raggiungibile per un momento) e poi torna si riapre. Con il dato assente (apertura,
  // ritorno sulla pagina) o vecchio (ponte muto) la pagina non sa quali avvisi ci sono e non toglie niente.
  const [seenAlerts, setSeenAlerts] = useState<ReadonlySet<string>>(() => new Set());
  const markSeen = (key: string, seen: boolean) => setSeenAlerts(prev => { const next = new Set(prev); if (seen) next.add(key); else next.delete(key); return next; });
  // «Perché?» aperto (whyKey): sta qui e non nel banner, così resta aperto anche quando il banner sparisce per un momento
  // (ritorno sulla pagina, ponte muto) e torna con lo stesso episodio. Come «Ho visto», si chiude quando l'avviso sparisce
  // con un dato fresco: un episodio che torna più tardi con la stessa chiave parte chiuso.
  const [whyOpen, setWhyOpen] = useState<string | null>(null);
  const presentKeys = alertView.alerts.map(a => a.seenKey).join('\n');
  const presentWhy = alertView.alerts.map(a => a.whyKey).join('\n');
  const freshData = !absent && serverNow !== null && liveData.live != null && serverNow - Date.parse(liveData.live.lastSeenAt) <= LIVE_STALE_MS;
  useEffect(() => {
    if (!freshData) return;
    const keys = new Set(presentKeys.split('\n')), whys = new Set(presentWhy.split('\n'));
    queueMicrotask(() => {
      setSeenAlerts(prev => [...prev].every(k => keys.has(k)) ? prev : new Set([...prev].filter(k => keys.has(k))));
      setWhyOpen(w => w !== null && !whys.has(w) ? null : w);
    });
  }, [presentKeys, presentWhy, freshData]);
  // Segnale di versione (D3) di questo render, letto dai timer e, al momento di un cambio del ponte, dall'effetto qui sotto
  // (da un ref: non è una sua dipendenza, così l'effetto riparte solo quando cambia la lavorazione seguita).
  const versionOn = (devicesEnabled || deviceRun) && polled.receivedAt != null && polled.failures === 0 && polled.version !== null && loadOk && state !== null && !uncertain;
  useEffect(() => { versionSignal.current = versionOn; });
  // Il ponte ha lasciato o preso una lavorazione (chiusura dal pulsante, avvio da un altro dispositivo): ricarica subito.
  // Con il segnale di versione (G2-2, D4) no: la chiusura alza la versione e la ricarica arriva da D2, una volta sola.
  // L'effetto resta sempre attivo e riparte solo quando cambia la lavorazione seguita.
  const seenLiveSession = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!hasReading) return;
    const prev = seenLiveSession.current;
    seenLiveSession.current = liveSession;
    if (prev === undefined) { queueMicrotask(() => setBridgeSeen({ live: liveSession, left: null })); return; }
    if (prev === liveSession) return;
    const signal = versionSignalOn(versionSignal);
    if (!signal) void load();
    queueMicrotask(() => setBridgeSeen({ live: liveSession, left: prev }));
    // Il ponte manda il segnale di stato prima della chiusura: una seconda lettura poco dopo la trova di sicuro.
    // Alla fine di questa lettura, o dopo ALERT_LIMITS.rereadMaxMs con un timer suo (una lettura che non risponde non
    // allunga l'attesa), l'avviso d'aggancio non aspetta più: niente lampo dopo una chiusura dal pulsante. Un cambio
    // nuovo del ponte prende il posto di questo.
    let active = true;
    const release = () => { if (active) setBridgeSeen(s => s && s.live === liveSession && s.left !== null ? { ...s, left: null } : s); };
    const limit = setTimeout(release, ALERT_LIMITS.rereadMaxMs);
    if (signal) {
      // Con il segnale di versione l'attesa finisce alla fine (riuscita o no) della prima lettura completa partita dopo
      // questo cambio, comunque sia partita (versione, errori di /live, «Aggiorna», ritorno, 2 minuti), o al tetto.
      const after = loadsStarted.current, waiting = loadEnded.current;
      const ended = (seq: number) => { if (seq > after) release(); };
      waiting.add(ended);
      return () => { active = false; clearTimeout(limit); waiting.delete(ended); };
    }
    const again = setTimeout(() => { void load().finally(release); }, 4_000);
    return () => { active = false; clearTimeout(again); clearTimeout(limit); };
  }, [liveSession, load, hasReading]);
  // D2: ricarica completa quando /live porta un'altra versione dell'archivio (versionReloadDue). Dopo l'effetto qui sopra,
  // così una ricarica partita nello stesso giro del cambio del ponte conta come «partita dopo il cambio».
  const lastVersionReload = useRef<number | null>(null);
  const [reloadCheck, setReloadCheck] = useState(0);
  useEffect(() => {
    if (document.visibilityState !== 'visible') return;
    const now = performance.now();
    const due = versionReloadDue({ liveVersion: polled.version, sentAt: polled.sentAt, pageVersion: state ? version : null, appliedAt: appliedAt.current, loadStartedAt: loadStartedAt.current,
      loading: freshLoadInFlight(flyingSince.current.values(), now), lastReloadAt: lastVersionReload.current, busy, rereading, now });
    if (due === 'now') { lastVersionReload.current = performance.now(); void load(); return; }
    if (typeof due === 'number') { const t = setTimeout(() => setReloadCheck(k => k + 1), due); return () => clearTimeout(t); }
  }, [polled.version, polled.sentAt, state, version, busy, rereading, reloadCheck, loadEnds, load]);
  // D3: con il segnale di versione, una lettura completa 2 minuti dopo l'ultima riuscita (senza segnale ci pensa il giro dei 15 s).
  // Se scade durante un invio la lettura si rimanda alla fine dell'invio (autoLoad), non si perde; a pagina nascosta ci
  // pensa la lettura al ritorno. Il timer riparte anche da quando è scattato (fullReloadAt): se la lettura partita allora
  // resta ferma a metà, la successiva parte comunque 2 minuti dopo.
  const fullTimerAt = useRef<number | null>(null);
  const [fullTimerRuns, setFullTimerRuns] = useState(0);
  useEffect(() => {
    if (!versionOn || lastOkLoad === null) return;
    const t = setTimeout(() => {
      fullTimerAt.current = performance.now();
      if (document.visibilityState === 'visible') autoLoad();
      setFullTimerRuns(k => k + 1);
    }, Math.max(0, fullReloadAt(lastOkLoad, fullTimerAt.current) - performance.now()));
    return () => clearTimeout(t);
  }, [versionOn, lastOkLoad, autoLoad, fullTimerRuns]);
  // D5: al primo errore di /live dopo una lettura riuscita, e alla prima lettura riuscita dopo gli errori, lettura completa
  // (mostra o toglie gli errori di oggi; se una è già in volo da meno di 15 s basta quella); intanto il giro dei 15 s (il
  // segnale di versione è spento).
  const lastFailures = useRef(0);
  useEffect(() => {
    const prev = lastFailures.current; lastFailures.current = polled.failures;
    if ((prev === 0 && polled.failures === 1 && polled.receivedAt != null) || (prev > 0 && polled.failures === 0)) autoLoad(true);
  }, [polled.failures, polled.receivedAt, autoLoad]);
  // D6: pagina vecchia riconosciuta alla prima lettura di /live.
  useEffect(() => { if (pageOutdated(polled.appVersion)) queueMicrotask(() => setOutdated(true)); }, [polled.appVersion]);
  // Avviso all'avvio con il ponte muto, sullo stesso serverNow: l'età è già in liveData.serverTime, niente da aggiungere.
  const silentWarning = devicesEnabled ? startBridgeWarning(liveData.noRead ? { lastSeenAt: null, serverTime: null, now: 0 } : { lastSeenAt: liveData.live?.lastSeenAt, serverTime: liveData.serverTime, receivedAt: null, now: 0 }) : '';
  // Dopo un ritorno sulla pagina il dato è assente: fino alla lettura nuova l'avviso resta com'era al ritorno, acceso o
  // spento (niente lampi sopra «Avvia produzione»), al massimo START_WARNING_GRACE_MS (10 s, come nella finestra di avvio
  // dell'ufficio; la pagina controlla ogni 5 s, quindi fra 10 e 15 s). Poi, senza lettura nuova, compare.
  const isAbsent = absent !== null;
  useEffect(() => { if (!isAbsent) warnedNow.current = silentWarning !== ''; }, [isAbsent, silentWarning]);
  const bridgeWarning = absent && monoNow - absent.mono < START_WARNING_GRACE_MS ? (absent.warned ? silentWarning : '') : silentWarning;
  // D5: lettura completa riuscita ma /live fallita 2 o più volte di fila: nello stesso riquadro degli errori, con i testi di
  // oggi (describeError). Nasce dai dati e sparisce alla prima lettura /live riuscita; la X lo toglie fino all'errore dopo.
  // La X vale per quella serie di errori (since: arrivo dell'ultima lettura riuscita) e per quel numero di errori.
  const [liveErrorHidden, setLiveErrorHidden] = useState<{ since: number | null; failures: number } | null>(null);
  const liveErrorClosed = liveErrorHidden !== null && liveErrorHidden.since === polled.receivedAt && liveErrorHidden.failures === polled.failures;
  const liveError = (devicesEnabled || deviceRun) && loadOk && polled.failures >= 2 && !liveErrorClosed ? describeError(polled.lastError, 'Archivio non raggiungibile: controlla la rete dell’iPad.') : '';
  const shownError = error || liveError;
  const [fullscreen, setFullscreen] = useState({ can: false, on: false });
  useEffect(() => {
    const update = () => setFullscreen({ can: Boolean(document.fullscreenEnabled), on: Boolean(document.fullscreenElement) });
    queueMicrotask(update);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  const toggleFullscreen = () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { /* non consentito: resta la finestra */ }); };
  return <div className="ipad-app">
    <div className="ipad-head">
    <header className="ipad-top">
      <div className="ipad-brand"><span className="ipad-mark"><Wheat size={22} aria-hidden="true"/></span><div><span className="ipad-title">Linea 1</span><span className="ipad-sub">{current ? 'In lavorazione' : 'Ferma'} · {roleNames[role]}</span></div></div>
      <div className="ipad-top-actions">
        <span className={'ipad-status ' + (error && !state ? 'off' : 'on')}>{error && !state ? 'Non collegata' : 'Collegata al gestionale'}</span>
        {fullscreen.can && <button className="ipad-icon" aria-label={fullscreen.on ? 'Esci dallo schermo intero' : 'Schermo intero'} onClick={toggleFullscreen}>{fullscreen.on ? <Minimize size={22}/> : <Maximize size={22}/>}</button>}
        <button className="ipad-icon" aria-label="Aggiorna" onClick={() => void load()}><RefreshCw size={22}/></button>
        <button className="ipad-icon" aria-label="Apri il gestionale completo" onClick={() => window.location.assign('/')}><LayoutDashboard size={22}/></button>
      </div>
    </header>
    {(alertView.alerts.length > 0 || applicatorShown) && <LineAlerts alerts={alertView.alerts} applicator={applicatorShown} seen={seenAlerts} onSeen={markSeen} why={whyOpen} onWhy={setWhyOpen}/>}
    </div>
    <main className="ipad-main">
      {outdated && <div className="ipad-alert" role="alert"><CircleAlert size={22}/><span>Pagina non aggiornata: ricarica (F5). È uscita una versione nuova del gestionale: finché non ricarichi la pagina non si salva niente.</span><button className="ipad-btn" onClick={() => location.reload()}><RefreshCw size={20}/>Ricarica</button></div>}
      {shownError && <div className="ipad-alert" role="alert"><CircleAlert size={22}/><span>{shownError}</span><button className="ipad-icon" aria-label="Chiudi avviso" onClick={() => { if (error) setError(''); else setLiveErrorHidden({ since: polled.receivedAt, failures: polled.failures }); }}><X size={20}/></button></div>}
      {uncertain && !shownError && <div className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>Un’operazione è in attesa di conferma: se la ripeti non viene registrata due volte.</span></div>}
      {state && devicesEnabled && <BridgeStatusPanel status={statusOf(liveData, deviceRun ? current!.id : null)} loading={!liveData.serverTime} noRun={current ? 'Lavorazione manuale' : 'Nessuna lavorazione'} printer={liveData.live?.printer ?? null} due={current?.label ? labelJobDue(state, current.label, current) : null} serverTime={liveData.serverTime} live={liveData.live} startedAt={current?.startedAt ?? null} sensors={sensorCells(liveData.noRead ? null : liveData.live, serverNow)} alertStatus={alertView.status}/>}
      {!state ? <p className="ipad-loading"><RefreshCw size={20} className="spin"/> Collegamento al gestionale…</p>
        : current ? <RunView key={current.id} state={state} sessionId={current.id} busy={busy} can={can} send={send} now={now} serverNow={serverNow} liveData={liveData} polled={polled} onApplicator={onApplicator}/>
        : <>{lastClose && <LastCloseCard close={lastClose} details={lastCloseDetails(liveData.live, lastClose.sessionId)}/>}<StartView state={state} busy={busy} can={can} send={send} today={today} devicesEnabled={devicesEnabled} bridgeWarning={bridgeWarning}/></>}
      {day && day.totals.runs > 0 && <section className="ipad-card ipad-today" aria-label="Produzione di oggi">
        <h2>Oggi</h2>
        <div className="ipad-today-totals"><span><b>{n(day.totals.confirmedCartons)}</b> cartoni confermati</span><span><b>{n(day.totals.runs)}</b> lavorazioni</span>{day.totals.activeCartons > 0 && <span><b>{n(day.totals.activeCartons)}</b> in corso</span>}</div>
        <ol className="ipad-runs">{day.flow.map(r => <li key={r.id}><span>{time(r.startedAt)}</span><span>{r.productCode} · {r.productName}</span><span>{n(r.cartons)} cartoni{r.status === 'active' ? ' · in corso' : ''}</span></li>)}</ol>
      </section>}
    </main>
    {toast && <div className="ipad-toast" role="status"><Check size={20}/>{toast}</div>}
  </div>;
}

type ViewProps = { state: State; busy: boolean; can: (t: Action['type']) => boolean; send: (a: Action, m: string) => Promise<boolean> };

/** Stato del ponte, leggibile da lontano sul PC del reparto: agganciato, LOGO!, ultimo segnale, coda. */
/**
 * Stato dell'etichettatrice in parole semplici: ultimo invio alla Zebra, stampa spenta o problema. Dopo un invio riuscito
 * il ponte sa solo che l'etichetta è uscita dalla coda di Windows, non che la Zebra l'ha stampata (G3-1): niente verde,
 * l'ora dell'invio sull'ora del server (bridgeTimeToServer, sentClock) e «guarda l’applicatore» solo con una lavorazione
 * aperta e un invio fatto dopo il suo avvio (startedAt). Un invio di ieri sera non si manda a guardare.
 */
function printerView(printer: LivePrinter, serverTime: string | null, live: LiveClock, startedAt: string | null): { tone: '' | 'bad'; text: string } {
  if (printer.mode === 'spenta') return { tone: '', text: 'Stampa spenta' };
  if (printer.state === 'pronta') {
    // In anteprima «pronta» vuol dire solo cartella dei modelli leggibile: non si invia niente alla Zebra.
    if (printer.mode === 'anteprima') return { tone: '', text: 'Solo anteprima: nessun invio alla Zebra' };
    const sent = bridgeTimeToServer(printer.lastSentAt, live, serverTime);
    if (!sent) return { tone: '', text: `${LAST_SEND_BOX}: ora non nota` };
    const look = startedAt && Date.parse(sent) >= Date.parse(startedAt) ? ': guarda l’applicatore' : '';
    return { tone: '', text: `${LAST_SEND_BOX} alle ${sentClock(sent, serverTime)}${look}` };
  }
  // Windows dice «pronta» anche con la Zebra spenta: la conferma arriva solo da un'etichetta uscita dalla coda.
  if (printer.state === 'da-verificare') return { tone: '', text: 'Da verificare: la coda di Windows è libera, la stampante si conferma con la prima etichetta' };
  if (printer.state === 'in-verifica') return { tone: '', text: 'In verifica' };
  return { tone: 'bad', text: bridgeText(printer.message) || 'Non risponde' };
}

/**
 * Avvisi della Linea (G1-3): banner degli avvisi del ponte, fisso in alto. Frasi corte con «Perché?»;
 * «Ho visto» riduce l'avviso a una riga ma non lo nasconde, un valore nuovo lo riapre. Nessun suono.
 * «Perché?» resta aperto per lo stesso episodio (whyKey): non si chiude da solo quando il colore o il numero cambiano.
 * Lo stato di «Ho visto» e di «Perché?» lo tiene la pagina (LineApp), non il banner, che sparisce quando non ci sono avvisi
 * né il riquadro «Guarda l'applicatore».
 * G3-2: nella stessa section, con lo stesso stile, il riquadro «Guarda l'applicatore» (lib/applicator-check.ts): tono info,
 * nessun pulsante, nessun «Ho visto», nessun suono. Ordine: avvisi rossi e ambra, riquadro, riga verde (parla solo
 * dell'aggancio). Ruoli: la section non ne ha (resta la regione «Avvisi della linea»); role="alert" solo sul testo degli
 * avvisi rossi e ambra, role="status" sul testo della riga verde e sul riquadro; i pulsanti stanno fuori dal ruolo.
 */
function LineAlerts({ alerts, applicator, seen, onSeen, why, onWhy }: { alerts: LineAlert[]; applicator: ApplicatorBox | null; seen: ReadonlySet<string>; onSeen: (key: string, seen: boolean) => void; why: string | null; onWhy: (key: string | null) => void }) {
  // «Perché?» segue l'episodio dell'avviso (whyKey): resta aperto da ambra a rosso e quando il numero sale; un episodio
  // nuovo parte chiuso. «Ho visto» lo chiude, così «Apri» riporta l'avviso senza la spiegazione.
  const shown = (a: LineAlert) => {
    const small = seen.has(a.seenKey); const open = !small && why === a.whyKey;
    return <div key={a.kind} className={`line-alert ${a.tone}${small ? ' seen' : ''}`}>
      <div className="line-alert-row">
        {a.tone === 'green' ? <Check size={small ? 20 : 26} aria-hidden="true"/> : <CircleAlert size={small ? 20 : 26} aria-hidden="true"/>}
        <span className="line-alert-text" role={a.tone === 'green' ? 'status' : 'alert'}>{a.text}</span>
        {small ? <button className="ipad-btn" onClick={() => onSeen(a.seenKey, false)}>Apri</button>
          : <><button className="ipad-btn" aria-expanded={open} onClick={() => onWhy(open ? null : a.whyKey)}>Perché?</button><button className="ipad-btn" onClick={() => { if (open) onWhy(null); onSeen(a.seenKey, true); }}>Ho visto</button></>}
      </div>
      {open && <p className="line-alert-why">{a.why}</p>}
    </div>;
  };
  return <section className="line-alerts" aria-label="Avvisi della linea">
    {alerts.filter(a => a.tone !== 'green').map(shown)}
    {/* Riquadro «Guarda l'applicatore»: titolo, prodotto e dati in grande, poi il rimedio grande come il titolo. */}
    {applicator && <div className="line-alert info" role="status">
      <div className="line-alert-row">
        <Eye size={26} aria-hidden="true"/>
        <span className="line-alert-text">
          <span>{applicator.title}</span>
          <span className="line-alert-big">{applicator.product}</span>
          <span className="line-alert-big">{applicator.facts}</span>
          {applicator.remedy && <span>{applicator.remedy}</span>}
        </span>
      </div>
    </div>}
    {alerts.filter(a => a.tone === 'green').map(shown)}
  </section>;
}

function BridgeStatusPanel({ status, loading, noRun, printer, due, serverTime, live, startedAt, sensors, alertStatus }: { status: BridgeStatus; loading: boolean; noRun: string; printer: LivePrinter | null; due: LabelJob | null; serverTime: string | null; live: LiveClock; startedAt: string | null; sensors: SensorCell[] | null; alertStatus: string }) {
  const pv = printer && !status.silent ? printerView(printer, serverTime, live, startedAt) : null;
  const job = printer?.lastJob;
  // Rifiutata prima di creare il lavoro: «il ponte riprova» (ambra) solo con il ponte in automatica, per l'invio ancora aperto
  // e prima della sua scadenza; altrimenti non partirà più ed è «non partita, non stampata» (rosso), come la riga dell'etichetta.
  // L'ora dell'invio è sull'ora del server (live), come nella riga dell'etichetta.
  const jv = job ? lastJobView(job, due, serverTime, printer?.mode, live) : null;
  const tone = (v: boolean | null) => v === null ? '' : v ? 'ok' : 'bad';
  const yesNo = (v: boolean | null, none: string) => v === null ? none : v ? 'Sì' : 'No';
  return <section className="line-status" aria-label="Stato del ponte">
    {status.silent && <p className="line-silent" role="alert"><CircleAlert size={26}/><span>{status.known ? `Ponte non risponde da ${status.ageS ?? '?'} s` : 'Ponte non risponde: nessun segnale ricevuto'}. Controlla il PC del reparto: ponte acceso, finestra non bloccata, rete.</span></p>}
    <dl className="line-status-grid">
      <div className={tone(status.hooked)}><dt>Ponte agganciato</dt><dd>{loading ? '…' : yesNo(status.hooked, noRun)}</dd></div>
      <div className={tone(status.plcReachable)}><dt>LOGO! raggiungibile</dt><dd>{loading ? '…' : yesNo(status.plcReachable, 'Non noto')}</dd></div>
      {/* Riquadro «Fotocellule»: solo con il ponte nuovo che lo dichiara (capability sensors). */}
      {sensors?.map(c => <div key={c.name}><dt>{c.name}</dt><dd>{c.state === 'coperta' ? 'Coperta' : c.state === 'libera' ? 'Libera' : 'Non nota'}{c.since && <small> dalle {c.since}</small>}</dd></div>)}
      <div className={status.silent ? 'bad' : ''}><dt>Ultimo segnale del ponte</dt><dd>{loading ? '…' : status.lastSeenAt ? <>{clock(status.lastSeenAt)} <small>{status.ageS} s fa</small></> : 'Nessuno'}</dd></div>
      {(status.queueLength ?? 0) > 0 && <div className="warn"><dt>Eventi in coda</dt><dd>{n(status.queueLength!)} <small>da inviare</small></dd></div>}
      {pv && <div className={pv.tone}><dt>Etichettatrice</dt><dd>{pv.text}</dd></div>}
      {pv && job?.at && jv && <div className={jv.tone}><dt>{LAST_SEND_BOX}</dt><dd>{jv.time || 'ora non nota'} <small>{jv.text}{job.lotText ? ` · lotto ${job.lotText}` : ''}{job.ident ? ` · IDENT. ${job.ident}` : ''}{job.result !== 'inviata' && job.message ? ` · ${bridgeText(job.message)}` : ''}</small></dd></div>}
    </dl>
    {/* Etichetta uscita dalla coda senza conferma (dal ponte 1.4.4): avviso a parte, anche quando lo stato è un altro, con
        l'ora dell'avviso (dal ponte 1.4.6 resta 30 minuti anche dopo un'etichetta uscita). */}
    {printer?.lateWarning && <p className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>{lateWarningText(printer.lateWarning)}</span></p>}
    {alertStatus && <p className="line-alert-status">{alertStatus}</p>}
  </section>;
}

/** Riquadro fisso dopo una chiusura dal pulsante della linea: resta finché non parte la lavorazione successiva. */
function LastCloseCard({ close, details }: { close: LineClose; details: string | null }) {
  return <section className={'ipad-card line-last-close ' + (close.problem ? 'bad' : 'ok')} aria-label="Ultima chiusura">
    <h2>Ultima chiusura: ore {time(close.at)} – {n(close.cartons)} cartoni – lotto {close.lotCode}</h2>
    <p className="line-last-product">{close.productCode} · {close.productName}</p>
    <p className={close.problem ? 'line-load bad' : 'line-load'}>{close.problem ? <CircleAlert size={24}/> : <Check size={24}/>}<span>{close.load}</span></p>
    {close.todo && <p className="line-last-todo">{close.todo}</p>}
    {close.anomalies.length > 0 && <p className="line-last-todo">Anomalie da verificare: {close.anomalies.join(', ')}.</p>}
    {/* ANOM e attesa del CHIUDI dal ponte nuovo, solo per questa lavorazione (G1-3): mai come avviso. */}
    {details && <p className="line-last-todo">{details}</p>}
  </section>;
}

function RunView({ state, sessionId, busy, can, send, now, serverNow, liveData, polled, onApplicator }: ViewProps & { sessionId: string; now: number; serverNow: number | null; liveData: LiveData; polled: LiveCount; onApplicator: (box: ApplicatorBox | null) => void }) {
  const s = state.sessions.find(x => x.id === sessionId)!; const p = state.products.find(x => x.id === s.productId);
  const [closing, setClosing] = useState(false); const [scrap, setScrap] = useState('0'); const [note, setNote] = useState(''); const [counted, setCounted] = useState(''); const [reason, setReason] = useState(''); const [ok, setOk] = useState(false); const [custom, setCustom] = useState('');
  // «all’ora» sull'ora del server adesso (G2-2, D7); senza letture /live sull'orologio della pagina, come prima.
  const hours = ((serverNow ?? now) - Date.parse(s.startedAt)) / 3_600_000;
  const area = productionArea(state); const autoLoad = state.settings?.autoLoad !== false;
  const add = (cartons: number) => { if (cartons > 0) void send({ type: 'production.count', sessionId, cartons }, `+${cartons} cartoni`); };
  const device = s.source === 'device';
  const [editingIdent, setEditingIdent] = useState(false); const [newIdent, setNewIdent] = useState('');
  async function changeIdent() {
    const value = newIdent.trim();
    if (await send({ type: 'production.ident', sessionId, ident: value }, `IDENT. cambiato: ${value}`)) { setEditingIdent(false); setNewIdent(''); }
  }
  // Con noRead (nessuna lettura nuova dopo il ritorno sulla pagina) il conteggio è vecchio: «non si aggiorna», mai «agganciato».
  // Solo da 'live' o 'waiting': 'unknown' (il ponte non ha mai mandato niente) resta «Nessun dato dal ponte…», senza età.
  const seenLive = liveView(liveData.live, liveData.serverTime, s.id);
  const live = liveData.noRead && (seenLive.state === 'live' || seenLive.state === 'waiting') ? { ...seenLive, state: 'stale' as const, cartons: liveData.live?.sessionId === s.id ? seenLive.cartons ?? liveData.live.cartons : null } : seenLive;
  const silentBridge = statusOf(liveData, s.id).silent;
  const labelLine = sessionLabelLine(s, state, liveData.live?.printer ?? null, liveData.serverTime, Boolean(liveData.serverTime && liveData.live), silentBridge, liveData.live);
  // G3-2, riquadro «Guarda l'applicatore»: memoria di questa lavorazione (key=current.id: riparte con ogni lavorazione).
  // Si aggiorna una volta per ogni lettura riuscita nuova (cambio di polled.receivedAt), con i dati grezzi della lettura e
  // mai con liveData, che dopo un ritorno sulla pagina è assente; una lettura già vista non cambia niente. Il passo si fa
  // nello stesso disegno che porta la lettura (stato aggiornato durante il disegno, come vuole React per i valori derivati):
  // così il riquadro passa dal caso 2 al caso 1 senza un disegno vuoto in mezzo, che lo farebbe sparire e ricomparire.
  const [applicatorMemory, setApplicatorMemory] = useState(() => newApplicatorMemory(sessionId));
  const steppedMemory = applicatorStep(applicatorMemory, { receivedAt: polled.receivedAt, serverTime: polled.serverTime, live: polled.live }, s);
  if (steppedMemory !== applicatorMemory) setApplicatorMemory(steppedMemory);
  // Cosa mostrare adesso, sull'ora del server di adesso: null al ritorno sulla pagina finché non arriva una lettura nuova.
  // Il riquadro si disegna in LineApp, nella section degli avvisi: si passa solo quando cambia la sua chiave (niente giri di
  // render) e si toglie quando RunView si smonta (chiusura della lavorazione).
  // Con noRead l'ora del server è stimata: il riquadro resta spento fino alla lettura nuova, come prima del ripiego (#60).
  const applicator = applicatorBox(steppedMemory, liveData.noRead ? null : serverNow, { session: s, state, labelLine, live: liveData.live });
  const applicatorKey = applicator?.key ?? null;
  const passApplicator = useEffectEvent(() => onApplicator(applicator));
  useEffect(() => { passApplicator(); }, [applicatorKey]);
  useEffect(() => () => onApplicator(null), [onApplicator]);
  async function close() {
    const scrapN = Number(scrap) || 0;
    const done = await send({ type: 'production.close', sessionId, ...(scrapN > 0 ? { scrapCartons: scrapN, note } : {}), ...(device ? { override: reason, cartons: Number(counted) } : {}) }, autoLoad && area ? 'Lavorazione chiusa e caricata in magazzino' : 'Lavorazione chiusa');
    if (done) setClosing(false);
  }
  return <section className="ipad-run" aria-label="Lavorazione in corso">
    <div className="ipad-card ipad-run-head">
      <div><span className="ipad-code">Codice {s.productCode}</span><h1>{s.productName}</h1></div>
      <dl className="ipad-facts"><div><dt>Lotto</dt><dd>{s.lotCode}</dd></div><div><dt>Scadenza</dt><dd>{itDate(s.expiry)}</dd></div><div><dt>IDENT.</dt><dd>{s.ident ?? '—'}</dd></div><div><dt>Operatore</dt><dd>{s.operator}</dd></div><div><dt>Avviata</dt><dd>{time(s.startedAt)}</dd></div></dl>
      {s.label && labelLine && <p className={'ipad-alert' + (labelLine.tone === 'bad' ? '' : ' ' + labelLine.tone)} role="status"><span>Etichetta {s.label.name}{s.label.folder ? ` (${s.label.folder})` : ''}: {labelLine.text}{s.label.status === 'avviso' ? ' Il modello ha un avviso per l’amministrazione.' : ''}</span></p>}
      {can('production.ident') && (editingIdent
        ? <div className="ipad-row"><label className="ipad-field grow"><span>Nuovo IDENT.</span><input value={newIdent} onChange={e => setNewIdent(e.target.value)} maxLength={8} placeholder={s.ident ?? 'Es. 63/1'} autoFocus/></label><button className="ipad-btn" disabled={busy} onClick={() => { setEditingIdent(false); setNewIdent(''); }}>Annulla</button><button className="ipad-btn primary" disabled={busy || !newIdent.trim() || newIdent.trim() === s.ident} onClick={() => void changeIdent()}><Check size={22}/>Salva IDENT.</button></div>
        : <button className="ipad-btn" disabled={busy} onClick={() => setEditingIdent(true)}>Cambia IDENT.</button>)}
      {editingIdent && <p className="ipad-help">Al massimo 8 caratteri: lettere, cifre, spazio e / . -. Il conteggio continua: non serve fermare né premere il pulsante. Il nuovo IDENT. resta nella lavorazione e nello storico.</p>}
    </div>
    <div className="ipad-card ipad-counter">
      {device ? <div className="ipad-count" aria-live="polite"><span className="ipad-count-n">{live.cartons == null ? '—' : n(live.cartons)}</span><span>cartoni letti dalle fotocellule{live.state === 'live' && live.cartons && hours >= 0.05 ? ` · ${n(Math.round(live.cartons / hours))} all’ora` : ''}</span></div>
        : <div className="ipad-count" aria-live="polite"><span className="ipad-count-n">{n(s.cartons)}</span><span>cartoni{hours >= 0.05 && s.cartons > 0 ? ` · ${n(Math.round(s.cartons / hours))} all’ora` : ''}</span></div>}
      {device && <p className={'ipad-alert ipad-live ' + (live.state === 'live' ? 'ok' : live.state === 'waiting' || live.state === 'loading' ? 'amber' : '')} role="status">{liveMessage(live)}</p>}
      {device ? <p className="ipad-help">Conteggio dal contapezzi, aggiornato ogni pochi secondi. A fine lavorazione tenete premuto per 2 secondi il pulsante sulla linea: la lavorazione si chiude e carica il magazzino da sola.</p>
        : can('production.count') && <div className="ipad-add">{[1, 5, 10].map(k => <button key={k} className="ipad-btn big" disabled={busy} onClick={() => add(k)}>+{k}</button>)}<div className="ipad-custom"><input type="number" inputMode="numeric" min="1" step="1" placeholder="Altro" aria-label="Cartoni da aggiungere" value={custom} onChange={e => setCustom(e.target.value)}/><button className="ipad-btn" disabled={busy || !(Number(custom) > 0)} onClick={() => { add(Math.floor(Number(custom))); setCustom(''); }}>Aggiungi</button></div></div>}
      {can('production.close') && !closing && <button className="ipad-btn primary wide" disabled={busy} onClick={() => setClosing(true)}><Save size={22}/>{autoLoad && area ? 'Chiudi e carica in magazzino' : 'Chiudi la lavorazione'}</button>}
      {closing && <div className="ipad-close">
        <h2>Chiusura di {s.productCode}</h2>
        {device && <><label className="ipad-field"><span>Cartoni contati a mano</span><input type="number" inputMode="numeric" min="0" step="1" value={counted} onChange={e => setCounted(e.target.value)}/></label><label className="ipad-field"><span>Motivo della chiusura manuale</span><input value={reason} onChange={e => setReason(e.target.value)} placeholder="Es. contapezzi fermo"/></label></>}
        <label className="ipad-field"><span>Cartoni scartati</span><input type="number" inputMode="numeric" min="0" step="1" value={scrap} onChange={e => setScrap(e.target.value)}/></label>
        {Number(scrap) > 0 && <label className="ipad-field"><span>Motivo degli scarti</span><input value={note} onChange={e => setNote(e.target.value)}/></label>}
        <p className="ipad-help">{!autoLoad ? 'Carico automatico disattivato: il magazzino si aggiorna a mano.' : !area ? 'Area di carico non impostata: la chiusura non carica il magazzino. Avvisa l’amministrazione.' : `Entrano in magazzino ${n(Math.max(0, (device ? Number(counted) || 0 : s.cartons) - (Number(scrap) || 0)))} cartoni nel lotto ${s.lotCode}, in ${area}.`}</p>
        <label className="ipad-check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)}/>Ho verificato articolo e cartoni.</label>
        <div className="ipad-row"><button className="ipad-btn" onClick={() => setClosing(false)} disabled={busy}>Indietro</button><button className="ipad-btn primary" disabled={busy || !ok || (Number(scrap) > 0 && !note.trim()) || (device && (!reason.trim() || counted === ''))} onClick={() => void close()}><Check size={22}/>Conferma chiusura</button></div>
      </div>}
    </div>
    {p && <div className="ipad-card"><LabelPreview product={{ ...p, piecesPerCarton: s.piecesPerCarton ?? p.piecesPerCarton, pieceWeightG: s.pieceWeightG ?? p.pieceWeightG }} lotCode={s.lotCode} expiry={s.expiry} ident={s.ident} settings={state.settings}/></div>}
  </section>;
}

function StartView({ state, busy, can, send, today, devicesEnabled, bridgeWarning }: ViewProps & { today: string; devicesEnabled: boolean; bridgeWarning: string }) {
  // Teo, 28/11/2026: niente fotocamera; si sceglie l'etichetta dalle cartelle di ZebraDesigner, dal file .nlbl
  // oppure scrivendo il codice. L'etichetta scelta va nella lavorazione e (con la stampa accesa) all'etichettatrice.
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [labelId, setLabelId] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [fileMatches, setFileMatches] = useState<LabelTemplate[] | null>(null);
  const [fileMismatch, setFileMismatch] = useState(false);
  // Impronta del file .nlbl caricato quando non corrisponde al catalogo, con le etichette omonime mostrate: se si avvia con
  // una di quelle (scelta dall'elenco, dalla cartella o con il codice) l'impronta va al server, che non attiva la stampa
  // automatica. Si azzera solo con un altro file o dopo l'avvio (revisione del PC reparto).
  const [mismatch, setMismatch] = useState<{ sha: string; ids: string[] } | null>(null);
  // Modello abbinato a più articoli: si chiede per quale articolo, non si sceglie da soli.
  const [askProduct, setAskProduct] = useState<LabelTemplate | null>(null);
  const [scanError, setScanError] = useState('');
  const [operator, setOperator] = useState('');
  // IDENT. e scelta del lotto valgono per l'articolo scelto: cambiando articolo tornano vuoti.
  const [identFor, setIdentFor] = useState<{ id: string; value: string } | null>(null);
  const [continueFor, setContinueFor] = useState<string | null>(null);
  // Lotto scritto a mano (Teo, 18/12/2026): solo se qualcuno tocca «Scrivi un altro lotto»; vale per l'articolo scelto.
  const [lotFor, setLotFor] = useState<{ id: string; value: string } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  // R4 (revisione del reparto, 18/12/2026): lotto scritto e «Continua» valgono per l'articolo scelto; cambiando articolo
  // (anche passando per nessuno) si azzerano, così tornando all'articolo di prima non ricompare un lotto non avviato.
  const choose = (id: string | null) => { setChosen(id); setLotFor(l => (l && l.id === id ? l : null)); setContinueFor(c => (c === id ? c : null)); };
  const startCard = useRef<HTMLDivElement>(null);
  useEffect(() => { try { const saved = localStorage.getItem(OPERATOR_KEY); if (saved) queueMicrotask(() => setOperator(saved)); } catch { /* not remembered */ } }, []);

  // Solo le etichette abbinate ad articoli del gestionale (per codice, come sul server) si possono scegliere.
  const productsOf = (l: LabelTemplate) => labelProducts(state, l);
  const usable = (state.labels ?? []).filter(l => productsOf(l).length > 0);
  const folderName = (l: LabelTemplate) => l.folder || 'Senza cartella';
  const folders = [...new Set(usable.map(l => l.folder))].sort((a, b) => a.localeCompare(b, 'it'));
  const inFolder = folder !== null ? usable.filter(l => l.folder === folder).sort((a, b) => a.name.localeCompare(b.name, 'it')) : [];
  const found: Product | undefined = chosen ? state.products.find(p => p.id === chosen) : undefined;
  // Un'etichetta scelta che non c'è più (catalogo reimportato) o non vale per l'articolo non si usa.
  const validLabelId = labelId && found && usable.some(l => l.id === labelId && productsOf(l).some(p => p.id === found.id)) ? labelId : null;
  const choices = found ? labelsFor(state, found.code) : [];
  const mustChoose = !validLabelId && choices.filter(l => LABEL_PRINTABLE.includes(l.status)).length > 1;
  const chosenLabel = validLabelId ? usable.find(l => l.id === validLabelId) : mustChoose ? undefined : choices[0];
  // L'etichetta che si userà è una delle omonime del file diverso: niente stampa automatica (anche scelta dalla cartella o con il codice).
  const fileSha = mismatch && chosenLabel && mismatch.ids.includes(chosenLabel.id) ? mismatch.sha : null;
  function pickLabel(l: LabelTemplate, current: Product | undefined | null = found) {
    const products = productsOf(l);
    setFileMatches(null); setFileMismatch(false); setScanError('');
    if (!products.length) { setScanError('Etichetta non abbinata a un articolo del gestionale.'); return; }
    // L'articolo già scelto resta, se il modello vale anche per lui; altrimenti si chiede quale.
    // Da un file caricato si riparte da zero: l'articolo della lavorazione precedente non conta (current = null).
    const product = current && products.some(p => p.id === current.id) ? current : products.length === 1 ? products[0] : null;
    if (!product) { setAskProduct(l); return; }
    setAskProduct(null); choose(product.id); setLabelId(l.id);
  }
  /** File .nlbl: prima l'impronta SHA-256 (su tutto il catalogo), poi il nome con scelta della cartella; mai indovinare. */
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    choose(null); setLabelId(null); setAskProduct(null); setFileMatches(null); setFileMismatch(false); setMismatch(null); setScanError('');
    // Un file .nlbl è di pochi kB: uno molto grande non è un'etichetta e non si legge tutto in memoria.
    if (file.size > 10_000_000) { setScanError(`Il file «${file.name}» è troppo grande per essere un’etichetta: sceglila dalle cartelle o scrivi il codice.`); return; }
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
      const bySha = (state.labels ?? []).filter(l => l.nlblSha256?.toLowerCase() === hex);
      if (bySha.length) {
        const ok = bySha.filter(l => usable.includes(l));
        if (ok.length === 1) { pickLabel(ok[0], null); return; }
        if (ok.length > 1) { setFileMatches(ok); return; }
        setScanError(`L’etichetta «${file.name}» è nel catalogo ma il suo articolo non è nel gestionale: stamparla da ZebraDesigner.`);
        return;
      }
      // Impronta diversa: lo stesso nome può essere un'altra etichetta, anche di un'altra cartella e di un altro articolo.
      // Niente scelta automatica: si mostrano cartella e articoli e si sceglie a mano (revisione del PC reparto).
      const byName = usable.filter(l => l.name.toLowerCase() === file.name.toLowerCase());
      if (byName.length) { setFileMatches(byName); setFileMismatch(true); setMismatch({ sha: hex, ids: byName.map(l => l.id) }); return; }
      setScanError(`Etichetta «${file.name}» non trovata nel catalogo: sceglila dalle cartelle o scrivi il codice.`);
    } catch { setScanError('File non leggibile: sceglila dalle cartelle o scrivi il codice.'); }
  }
  function findTyped() { const p = productByScan(state, typed); if (p) { choose(p.id); setLabelId(null); setAskProduct(null); setFileMatches(null); setScanError(''); } else setScanError(`Nessun prodotto finito con codice o EAN «${typed.trim()}».`); }

  const months = found?.shelfLifeMonths ?? DEFAULT_SHELF_LIFE_MONTHS;
  // Un solo lotto per prodotto e giorno; «continua il lotto» dell'ultimo giorno di produzione entro 7 giorni (Teo, 28/11/2026).
  const todaysLot = found ? todayLotFor(state, found.id, today) : undefined;
  const prevFound = found && !todaysLot ? previousLotFor(state, found.id, today) : undefined;
  // Un lotto FERMO (bloccato o reso) non si continua: il server lo rifiuta, qui il pulsante non c'è e lo si dice.
  const prevHeld = Boolean(found && prevFound && lotHeld(state, found.id, prevFound.lotCode));
  const prevLot = prevHeld ? undefined : prevFound;
  const continuing = Boolean(prevLot && found && continueFor === found.id);
  const ident = found && identFor?.id === found.id ? identFor.value : '';
  const setIdent = (value: string) => { if (found) setIdentFor({ id: found.id, value }); };
  // Lotto scritto a mano: stesso controllo del server (manualLotCheck), così i messaggi sono gli stessi.
  const proposed = found ? proposedLot(state, found.id, today) : '';
  const writing = Boolean(found && lotFor?.id === found.id);
  const typedLot = writing ? lotFor!.value : '';
  const typedCheck = found && typedLot.length === 6 && typedLot !== proposed ? manualLotCheck(state, found.id, typedLot, today) : null;
  const manualOk = typedCheck && !('error' in typedCheck) ? typedCheck : null;
  // Niente secondo tocco per i lotti vecchi (Teo, 17/12/2026: sulla Linea niente conferme in più): il controllo lo fa il
  // sistema e, per un lotto nuovo con più di 7 giorni, la data a parole è sul pulsante di avvio (manualLotStartText).
  const typedBlocks = writing && typedLot.length > 0 && (typedLot.length < 6 || Boolean(typedCheck && 'error' in typedCheck));
  // R3: con «Avvia» spento per il lotto scritto, il motivo anche vicino ad «Avvia» (solo testo, nessun tocco in più).
  const typedBlockText = !typedBlocks ? '' : typedLot.length < 6 ? 'Scrivi tutte e 6 le cifre del lotto.' : 'Il lotto scritto non si può usare: leggi il messaggio sopra.';
  // R5: «Scrivi un altro lotto» partendo da «Continua» non lo toglie: campo vuoto o «Usa il lotto continuato» tornano lì.
  // Scrivere il lotto di oggi vuol dire il lotto di oggi, non quello continuato.
  const useContinue = continuing && !manualOk && !(writing && typedLot === proposed);
  const fallbackText = continuing ? `continuato ${prevLot!.lotCode}` : `proposto ${proposed}`;
  // R2: lotto di oggi FERMO e nessun lotto scritto: lo stesso avviso giallo di «Continua» FERMO, senza tocchi in più.
  const proposedHeld = Boolean(found && !manualOk && !useContinue && lotHeld(state, found.id, proposed));
  const example = productionLot(addDays(today, -1));
  const lot = manualOk?.lotCode ?? todaysLot?.lotCode ?? (useContinue ? prevLot!.lotCode : productionLot(today));
  const expiry = manualOk?.expiry ?? todaysLot?.expiry ?? (useContinue ? prevLot!.expiry : productionExpiry(today, months));
  const lastIdent = found ? [...state.sessions].filter(x => x.productId === found.id && x.ident).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1)?.ident : undefined;

  // Once an article is chosen, bring the start card into view (the operator only types the name and the IDENT.).
  const foundId = found?.id;
  // La testa fissa (barra e avvisi) cambia altezza: il margine si misura qui, così la scheda non finisce sotto la testa.
  useEffect(() => {
    const card = startCard.current; if (!foundId || !card) return;
    const head = document.querySelector('.ipad-head')?.getBoundingClientRect().height ?? 0;
    if (head > 0) card.style.scrollMarginTop = `${Math.round(head) + 12}px`;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [foundId]);

  async function start() {
    if (!found) return;
    try { localStorage.setItem(OPERATOR_KEY, operator.trim()); } catch { /* not remembered */ }
    if (await send({ type: 'production.start', code: found.code, operator: operator.trim(), ident: ident.trim(), ...(manualOk ? { lotCode: manualOk.lotCode } : useContinue ? { continueLot: true } : {}), ...(fileSha && chosenLabel ? { labelId: chosenLabel.id, labelFileSha256: fileSha } : validLabelId ? { labelId: validLabelId } : {}), counting: devicesEnabled ? 'device' : 'manual' }, `Produzione avviata: ${found.code}, lotto ${lot}${manualOk ? ' (scritto a mano)' : ''}`)) { setChosen(null); setLabelId(null); setFolder(null); setAskProduct(null); setIdentFor(null); setContinueFor(null); setLotFor(null); setMismatch(null); }
  }
  return <section className="ipad-start" aria-label="Avvio della produzione">
    <div className="ipad-card">
      <h1 className="ipad-step"><span>1</span>Etichetta del prodotto</h1>
      {usable.length ? <>
        <p className="ipad-help">Scegli la cartella e poi l’etichetta, come in ZebraDesigner. Oppure carica il file .nlbl o scrivi il codice.</p>
        <div className="line-folders" role="group" aria-label="Cartelle delle etichette">
          {folders.map(f => <button key={f || '-'} className={'ipad-btn' + (folder === f ? ' primary' : '')} aria-pressed={folder === f} onClick={() => setFolder(folder === f ? null : f)}><FolderOpen size={22}/>{f || 'Senza cartella'}</button>)}
        </div>
        {folder !== null && <div className="line-labels" role="group" aria-label={`Etichette della cartella ${folder || 'Senza cartella'}`}>
          {inFolder.map(l => { const ps = productsOf(l); return <button key={l.id} className={'ipad-btn' + (validLabelId === l.id ? ' primary' : '')} aria-pressed={validLabelId === l.id} onClick={() => pickLabel(l)}><span className="line-label-name">{l.name.replace(/\.nlbl$/i, '')}</span><small>{ps.length === 1 ? `${ps[0].code} · ${ps[0].name}` : `${ps.length} articoli`}{l.status === 'bloccata' || l.status === 'manca' ? ' · da ZebraDesigner' : ''}</small></button>; })}
        </div>}
      </> : <p className="ipad-help">{(state.labels?.length ?? 0) > 0 ? 'Nel catalogo delle etichette nessuna voce è abbinata ad articoli del gestionale' : 'Il catalogo delle etichette non è ancora stato importato (Configurazione → Modelli di etichetta)'}: scrivi il codice o l’EAN.</p>}
      <div className="ipad-row">
        <input ref={upload} type="file" hidden onChange={onFile} aria-label="File dell’etichetta (.nlbl)"/>
        <button className="ipad-btn" onClick={() => upload.current?.click()}><FileUp size={22}/>Carica il file dell’etichetta (.nlbl)</button>
      </div>
      {fileMatches && <div className="line-labels" role="group" aria-label="Etichette con lo stesso nome">
        {fileMismatch ? <p className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>Il file caricato non corrisponde a nessuna etichetta del catalogo: {fileMatches.length === 1 ? 'nel catalogo c’è solo un’etichetta con lo stesso nome, che può essere' : `nel catalogo ci sono ${fileMatches.length} etichette con lo stesso nome, che possono essere`} di un’altra cartella o di un altro articolo. Scegli solo se cartella e articolo sono quelli giusti; altrimenti scegli dalle cartelle o scrivi il codice. Con una di queste etichette, anche scelta poi dalla cartella o con il codice, la lavorazione parte senza stampa automatica: si stampa da ZebraDesigner.</span></p> : <p className="ipad-help">Più etichette con questo nome: scegli la cartella giusta.</p>}
        {fileMatches.map(l => <button key={l.id} className="ipad-btn" aria-pressed={validLabelId === l.id} onClick={() => pickLabel(l, null)}><span className="line-label-name">{folderName(l)}</span><small>{l.name} · articolo {productsOf(l).map(p => p.code).join(', ')}</small></button>)}
      </div>}
      {askProduct && <div className="line-labels" role="group" aria-label="Per quale articolo">
        <p className="ipad-help">L’etichetta {askProduct.name} vale per più articoli: per quale articolo è la lavorazione?</p>
        {productsOf(askProduct).map(p => <button key={p.id} className="ipad-btn" onClick={() => { choose(p.id); setLabelId(askProduct.id); setAskProduct(null); }}><span className="line-label-name">{p.code}</span><small>{p.name}</small></button>)}
      </div>}
      <div className="ipad-row ipad-manual"><label className="ipad-field grow"><span>Oppure scrivi il codice o l’EAN</span><input value={typed} onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') findTyped(); }} inputMode="text" autoCapitalize="characters" placeholder="Es. 024 o 8000000004642"/></label><button className="ipad-btn" disabled={!typed.trim()} onClick={findTyped}><ScanLine size={22}/>Cerca</button></div>
      {scanError && <div className="ipad-alert" role="alert"><CircleAlert size={22}/><span>{scanError}</span></div>}
      {fileSha && found && <div className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>Il file caricato non è quello del catalogo: per questa lavorazione niente stampa automatica, l’etichetta si stampa da ZebraDesigner. Rifare il catalogo sul PC del reparto.</span></div>}
    </div>
    {found && <div className="ipad-card" ref={startCard}>
      <h1 className="ipad-step"><span>2</span>Avvio della produzione</h1>
      <div className="ipad-found"><span className="ipad-code">Codice {found.code}{found.ean ? ` · EAN ${found.ean}` : ''}</span><h2>{found.name}</h2></div>
      <div className="ipad-row ipad-lot-row" role="group" aria-label="Lotto">
        <button className={'ipad-btn' + (!continuing && !writing ? ' primary' : '')} aria-pressed={!continuing && !writing} onClick={() => { setContinueFor(null); setLotFor(null); }}>{todaysLot ? `Lotto già usato oggi ${todaysLot.lotCode}` : `Lotto di oggi ${productionLot(today)}`}</button>
        {prevLot && <button className={'ipad-btn' + (continuing && !writing ? ' primary' : '')} aria-pressed={continuing && !writing} onClick={() => { setContinueFor(found.id); setLotFor(null); }}>Continua il lotto del {itDate(prevLot.day)} · {prevLot.lotCode}</button>}
        <button className={'ipad-btn' + (writing ? ' primary' : '')} aria-pressed={writing} onClick={() => setLotFor({ id: found.id, value: '' })}><PenLine size={22}/>Scrivi un altro lotto</button>
      </div>
      {writing && <div className="ipad-lot-write">
        <label className="ipad-field ipad-lot-input"><span>Lotto scritto a mano (6 cifre: anno, mese, giorno)</span><input value={typedLot} onChange={e => setLotFor({ id: found.id, value: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="off" autoFocus placeholder={`es. ${example}`} aria-describedby="lotto-a-mano-esito"/></label>
        <div id="lotto-a-mano-esito" aria-live="polite">
          {!typedLot ? <p className="ipad-help">Campo vuoto: si usa il lotto {fallbackText}.</p>
            : typedLot.length < 6 ? <p className="ipad-help">Scrivi 6 cifre: anno, mese, giorno. Es. {example} = {itDate(addDays(today, -1))}.</p>
            : typedLot === proposed ? <p className="ipad-help">È il lotto proposto {proposed}.</p>
            : typedCheck && 'error' in typedCheck ? <p className="ipad-alert" role="alert"><CircleAlert size={22}/><span>{typedCheck.error}</span></p>
            : manualOk && <>
              <p className="ipad-alert info" role="status"><span>{manualOk.existing ? `Il lotto ${manualOk.lotCode} c’è già per questo articolo: si usa la sua scadenza ${itDate(manualOk.expiry)} e i cartoni entrano in quel lotto.` : `${manualOk.lotCode} = ${itDate(manualOk.day)}. Scadenza ${itDate(manualOk.expiry)} (data del lotto + ${months} mesi).`}</span></p>
              {todaysLot && <p className="ipad-help">Oggi questo articolo ha già il lotto {todaysLot.lotCode}: questa lavorazione userà il lotto {manualOk.lotCode}.</p>}
            </>}
        </div>
        {manualOk && <p className="ipad-help">Nel registro il lotto risulta scritto da: {operator.trim() || 'nessun nome'}. Se non sei tu, cambia il nome nel campo «Operatore» qui sotto.</p>}
        <button className="ipad-btn" onClick={() => setLotFor(null)}>Usa il lotto {fallbackText}</button>
      </div>}
      {proposedHeld && <p className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>Il lotto {proposed} di oggi è FERMO (merce bloccata o reso): avviando, i cartoni nuovi entrano in quel lotto. Se non va bene, scrivi un altro lotto o chiedi all’ufficio.</span></p>}
      {prevHeld && <p className="ipad-alert amber" role="status"><CircleAlert size={22}/><span>Il lotto del {itDate(prevFound!.day)} · {prevFound!.lotCode} è FERMO (merce bloccata o reso): non si può continuare.</span></p>}
      {todaysLot && !writing && <p className="ipad-help">Oggi questo articolo ha già il lotto {todaysLot.lotCode}: si usa questo, se non ne scrivi un altro.</p>}
      {(() => { const label = chosenLabel; return (state.labels?.length ?? 0) > 0 && !mustChoose && <p className={'ipad-alert ' + (label && LABEL_PRINTABLE.includes(label.status) ? 'info' : 'amber')} role="status"><span>{!label ? 'Nessuna etichetta nel catalogo per questo articolo: stampare da ZebraDesigner.' : LABEL_PRINTABLE.includes(label.status) ? `Etichetta: ${label.name}${label.folder ? ` (${label.folder})` : ''}.` : `Etichetta ${label.name}: modello bloccato, stampare da ZebraDesigner.`}</span></p>; })()}
      <dl className="ipad-facts big"><div><dt>Lotto</dt><dd>{lot}</dd></div><div><dt>Scadenza</dt><dd>{itDate(expiry)}</dd></div><div><dt>Cartone</dt><dd>{found.piecesPerCarton ? `${found.piecesPerCarton} pezzi` : '—'}</dd></div></dl>
      <p className="ipad-help">{devicesEnabled ? 'Conteggio dal contapezzi: a fine produzione basta il pulsante sulla linea, la chiusura e il carico avvengono da soli. ' : 'Contapezzi non collegato: conterete i cartoni qui e chiuderete dall’iPad. '}{manualOk ? `Lotto scritto a mano: ${itDate(manualOk.day)}; scadenza ${itDate(manualOk.expiry)}${manualOk.existing ? ', quella del lotto già esistente' : ` = data del lotto + ${months} mesi`}. ` : todaysLot ? 'Lotto e scadenza sono quelli già usati oggi. ' : useContinue ? `Lotto e scadenza del ${itDate(prevLot!.day)}. ` : `Lotto = data di oggi (AAMMGG); scadenza = oggi + ${months} mesi. `}{productionArea(state) ? `Alla chiusura i cartoni entrano in ${productionArea(state)}.` : 'Area di carico non impostata: la chiusura non caricherà il magazzino.'}</p>
      {mustChoose && <div className="line-labels" role="group" aria-label="Scegli l’etichetta">
        <p className="ipad-help">Più etichette nel catalogo per questo articolo: scegli quella giusta.</p>
        {choices.filter(l => LABEL_PRINTABLE.includes(l.status)).map(l => <button key={l.id} className="ipad-btn" aria-pressed={false} onClick={() => { setLabelId(l.id); setFileMatches(null); setAskProduct(null); }}><span className="line-label-name">{l.name.replace(/\.nlbl$/i, '')}</span><small>{folderName(l)}</small></button>)}
      </div>}
      <label className="ipad-field"><span>Operatore</span><input value={operator} onChange={e => setOperator(e.target.value)} placeholder="Nome di chi lavora sulla linea" autoComplete="name"/></label>
      <label className="ipad-field"><span>IDENT.{lastIdent ? ` (ultimo per questo articolo: ${lastIdent})` : ''}</span><input value={ident} onChange={e => setIdent(e.target.value)} maxLength={8} placeholder="Identificativo dell’impasto, es. 63/1"/></label>
      {/* Lavorazione da fotocellule con il ponte che non risponde: avviso, non blocca (bloccare lo decide Teo). */}
      {bridgeWarning && <p className="ipad-alert amber" role="alert"><CircleAlert size={22}/><span>{bridgeWarning}</span></p>}
      {typedBlockText && <p className="ipad-help ipad-start-why" role="status">{typedBlockText}</p>}
      <button className="ipad-btn primary wide" disabled={busy || mustChoose || typedBlocks || !operator.trim() || !ident.trim() || !can('production.start')} onClick={() => void start()}><Play size={24}/>{manualOk ? manualLotStartText(manualOk, today) : 'Avvia produzione'}</button>
      <LabelPreview product={found} lotCode={lot} expiry={expiry} ident={ident.trim()} settings={state.settings} rule={manualOk ? `lotto ${manualOk.lotCode} scritto a mano, scadenza ${itDate(manualOk.expiry)} (${manualOk.existing ? 'quella del lotto già esistente' : `data del lotto + ${months} mesi`})` : todaysLot ? `lotto e scadenza già usati oggi (${itDate(expiry)})` : useContinue ? `lotto e scadenza del lotto continuato (${itDate(expiry)})` : undefined}/>
    </div>}
  </section>;
}

