/**
 * Righe dell'etichetta sulla pagina Linea: cosa deve fare l'operatore, confrontando l'invio del gestionale con quello
 * che il ponte dice di aver fatto. Solo lettura dello stato e del segnale del ponte.
 * Regola fissa: nessuna riga dice di stampare a mano mentre il ponte può ancora stampare lo stesso invio
 * (ponte che riprova o ponte muto prima di notAfter), altrimenti si avrebbero due etichette.
 * Parole vere (G3-1, 11/12/2026): «inviata» vuol dire solo «uscita dalla coda di Windows», non «stampata». Nessuna riga
 * è verde: un invio riuscito dice l'ora dell'ultimo invio alla Zebra e manda a guardare l'applicatore.
 */
import { LABEL_PRINTABLE, activeSession, labelJobDue, todayRome, type LabelJob, type Session, type SessionLabel, type State } from './domain.ts';
import type { LivePrinter } from './live.ts';

/**
 * Riga dell'etichetta: mai verde (G3-1), il tono 'ok' non esiste. waitUntil (G3-2) è l'ora notAfter dell'invio attuale e
 * c'è solo nei rami ambra in cui la riga dice di aspettare il ponte («il ponte riprova da solo fino alle…», anche con
 * l'etichetta del ponte ferma nella coda, e le due frasi del ponte che non risponde): fino a quell'ora il ponte può ancora
 * mandarla, quindi il riquadro «Guarda l'applicatore» (lib/applicator-check.ts) non consiglia un'etichetta a mano prima.
 */
export type LabelLine = { text: string; tone: 'info' | 'amber' | 'bad'; waitUntil?: string };
type PrinterJob = NonNullable<LivePrinter['lastJob']>;

/**
 * Nome del riquadro con l'ultimo invio del ponte (G3-1): vuol dire «uscita dalla coda del PC», non «stampata», quindi si
 * guarda l'applicatore. Il nome «Ultima etichetta» resta libero per il pulsante di G4. Fino al ponte nuovo STATO-PONTE.cmd e
 * i documenti del pacchetto del ponte chiamano ancora così questo riquadro.
 */
export const LAST_SEND_BOX = 'Ultimo invio alla Zebra';
/**
 * Capability dell'orologio del contratto 1.2 (docs/CONTRATTO-PONTE-SERVER.md, «Orologio»). Il nome deve essere in
 * BRIDGE_CAPABILITIES (lib/server/devices.ts): lo controlla una prova. Questo modulo non importa mai lib/server/**.
 */
export const CLOCK_CAPABILITY = 'clockSkew';
/**
 * Dato dal vivo che serve per l'ora degli invii: ora del heartbeat scritta dal ponte (at), ora del server del suo arrivo
 * (lastSeenAt) e capability dichiarate. Lo scarto misurato dal ponte non c'è di proposito: è solo diagnostica e non sposta
 * mai un'ora. Il dato dal vivo della pagina (Live, lib/live.ts) si passa così com'è.
 */
export type LiveClock = { at?: string | null; lastSeenAt?: string | null; capabilities?: readonly string[] | null } | null | undefined;

/**
 * Porta sull'ora del server un'ora scritta dal ponte (lastJob.at, printer.lastSentAt). Tre regole, in quest'ordine:
 * 1. il heartbeat dichiara la capability dell'orologio (ponte nuovo): l'ora è già del server, si usa com'è;
 * 2. senza la capability (ponte 1.4.6, o ponte nuovo prima della sua prima lettura riuscita), con at e lastSeenAt validi:
 *    ora + (lastSeenAt − at). Le tre ore vengono dallo stesso heartbeat: l'errore è solo il tempo di rete;
 * 3. altrimenti l'ora com'è.
 * Il risultato non va mai oltre serverTime (ora del server della lettura), se valido. Un'ora non valida dà null (ora non
 * nota). I confronti fra due ore del ponte dello stesso heartbeat restano sulle ore grezze: sono sullo stesso orologio.
 */
export function bridgeTimeToServer(at: string | null | undefined, live: LiveClock, serverTime: string | null | undefined): string | null {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return null;
  let ms = t;
  if (!live?.capabilities?.includes(CLOCK_CAPABILITY)) {
    const pc = live?.at ? Date.parse(live.at) : NaN;
    const seen = live?.lastSeenAt ? Date.parse(live.lastSeenAt) : NaN;
    if (Number.isFinite(pc) && Number.isFinite(seen)) ms = t + (seen - pc);
  }
  const server = serverTime ? Date.parse(serverTime) : NaN;
  if (Number.isFinite(server)) ms = Math.min(ms, server);
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

const ROME_HM = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const ROME_DM = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' });
/**
 * Ora di un invio alla Zebra: l'unica funzione per ogni «alle hh:mm» di un invio. Ora di Roma con i minuti troncati
 * (07:26:39 → 07:26), mai arrotondata: hhmm() arrotonda per eccesso e resta per le scadenze. «hh:mm» se il giorno di Roma
 * è quello di serverTime, altrimenti «hh:mm del gg/mm», come gli avvisi (lib/line-alerts.ts); senza un serverTime valido
 * c'è sempre la data. Dentro non c'è mai «alle»: le frasi la mettono dopo «alle», «fino alle» o «dalle». Ora non valida: ''.
 */
export function sentClock(at: string | null | undefined, serverTime: string | null | undefined): string {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return '';
  const server = serverTime ? Date.parse(serverTime) : NaN;
  const time = ROME_HM.format(new Date(t));
  return Number.isFinite(server) && todayRome(new Date(t)) === todayRome(new Date(server)) ? time : `${time} del ${ROME_DM.format(new Date(t))}`;
}

/** Frase del ponte 1.4.6 (bridge/core/printer.mjs, controllo di stato) sull'esito incerto, copiata dal file: una prova la confronta. */
export const BRIDGE_UNCERTAIN_TEXT = 'L’ultima etichetta ha un esito incerto (vedi «Ultima etichetta»): guardare l’applicatore prima di ristamparla. Si riprova con la prossima.';
/** Frase del ponte 1.4.6 (bridge/core/printer.mjs, controllo di stato) dopo un invio non uscito, copiata dal file: una prova la confronta. */
export const BRIDGE_NOT_PRINTED_TEXT = 'L’ultima etichetta non è stata stampata (vedi «Ultima etichetta»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.';

/**
 * Testi del ponte 1.4.6 per la pagina (printer.message e lastJob.message). Cambiano solo: la frase BRIDGE_NOT_PRINTED_TEXT
 * («non è partita» e il nome nuovo del riquadro), ogni altro «Ultima etichetta» fra virgolette basse (il nome nuovo) e
 * «tolta dalla coda, NON stampata»: dopo l'invio la Zebra può avere già ricevuto i dati. «L’ultima etichetta» non si tocca.
 */
export function bridgeText(message: string | null | undefined): string {
  if (!message) return '';
  return message
    .replaceAll(BRIDGE_NOT_PRINTED_TEXT, `L’ultima etichetta non è partita (vedi «${LAST_SEND_BOX}»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.`)
    .replaceAll('«Ultima etichetta»', `«${LAST_SEND_BOX}»`)
    .replaceAll('tolta dalla coda, NON stampata', 'tolta dalla coda: non partita, guarda l’applicatore');
}

/** Etichetta del ponte forse ferma nella coda di Windows (stessa frase del ponte). */
export const QUEUE_SUSPECT_TEXT = 'Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».';
/** Con il ponte muto la stampa a mano aspetta notAfter: qui si dice solo di togliere l'etichetta ferma, mai di stampare. */
export const QUEUE_SILENT_TEXT = 'C’è un’etichetta del ponte ferma nella coda di Windows: toglierla e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso».';
/** Un'etichetta del ponte è uscita dalla coda senza conferma (dal ponte 1.4.4, campo lateWarning). */
export const LATE_WARNING_TEXT = 'Un’etichetta del ponte è sparita dalla coda senza conferma: forse stampata in ritardo. Controllare l’etichetta sull’applicatore.';

/**
 * hh:mm nell'ora italiana, arrotondata per eccesso al minuto: ogni uso è «fino alle» o «non prima delle», quindi
 * 09:10:37 si scrive 09:11 (con 09:10 alle 09:10:05 si riaccenderebbe mentre l'invio vale ancora). 09:10:00 resta 09:10.
 */
export function hhmm(v: string): string {
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(Math.ceil(t / 60_000) * 60_000)) : '—';
}

/**
 * Riga ambra a parte dell'avviso «forse stampata in ritardo», con l'ora dell'avviso (ora italiana con i secondi): dal
 * ponte 1.4.6 l'avviso resta 30 minuti anche dopo un'etichetta uscita e il riquadro «Etichettatrice» torna a dire l'ultimo
 * invio alla Zebra, quindi è l'ora che dice se l'avviso è nuovo. Per questo l'ora resta quella scritta dal ponte (con il
 * ponte 1.4.6 ora del PC): portata sull'ora del server con lo scarto di ogni heartbeat, che contiene anche il ritardo
 * della rete, cambierebbe di un secondo da una lettura all'altra. Senza ora valida, niente ora; senza avviso, null.
 */
export function lateWarningText(w: { at: string | null } | null | undefined): string | null {
  if (!w) return null;
  const t = w.at ? Date.parse(w.at) : NaN;
  const when = Number.isFinite(t) ? `avviso delle ${new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(t))}; ` : '';
  return `${LATE_WARNING_TEXT} (${when}resta 30 minuti, anche dopo un’etichetta uscita)`;
}

/** Ora per la conferma dell'accensione: l'ora del server dell'ultima lettura, se c'è e valida, altrimenti del browser. */
export function confirmNow(serverTime: string | null | undefined, browserNow: number): number {
  const t = serverTime ? Date.parse(serverTime) : NaN;
  return Number.isFinite(t) ? t : browserNow;
}

/**
 * Avviso della conferma quando si accende la stampa automatica (L1, F17 aperta): con una lavorazione aperta e un invio
 * che riaccendendo tornerebbe valido, il ponte può stamparlo. now è l'ora del server dell'ultima lettura se c'è (confirmNow),
 * altrimenti quella del browser: mai le due nello stesso confronto. Testo vuoto se non serve.
 */
export function switchOnWarning(state: State, now: number): string {
  const run = activeSession(state);
  const due = run?.label ? labelJobDue({ ...state, settings: { ...state.settings, labelPrint: 'automatica' } }, run.label, run) : null;
  return due && Date.parse(due.notAfter) > now ? `C’è una lavorazione aperta con un invio valido fino alle ${hhmm(due.notAfter)}: accendendo ora il ponte può stamparlo. Se l’etichetta è già stata stampata da ZebraDesigner, non accendere prima di quell’ora.` : '';
}

/**
 * Errore che il ponte riprova da solo finché vale l'invio: rifiutata prima di partire (RIFIUTATA) e, dal ponte 1.4.4
 * (85c1c78), ogni «errore» prima della creazione del lavoro (cartella dei modelli non pronta, modello diverso, nome non
 * valido, composizione), registrati come «errore». Non si riprovano gli esiti dopo l'invio: «NON RAGGIUNGIBILE» (tolta o
 * ferma in coda) ed «ESITO INCERTO».
 */
const refusedJob = (job: PrinterJob | null | undefined) => Boolean(job && job.result === 'errore' && !notRetried(job) && !/NON RAGGIUNGIBILE|ESITO INCERTO|CODA BLOCCATA/.test(job.message ?? ''));
/**
 * Errore prima dell'invio che il ponte segna fatto e non riprova (proposta F1 (NON RIPROVA, ramo claude/ponte-1-4-6-proposta-20261129), non approvata da Teo): solo i
 * messaggi che iniziano con «NON RIPROVA:». I ponti 1.4.4, 1.4.5 e 1.4.6 non li scrivono mai, quindi con loro non cambia niente.
 */
const notRetried = (job: PrinterJob) => job.result === 'errore' && /^NON RIPROVA:/.test(job.message ?? '');
/**
 * «Tolta dalla coda» (G3-1): il ponte 1.4.6 ha tolto l'etichetta dalla coda di Windows dopo l'invio, ma la Zebra può avere
 * già ricevuto i dati: «non partita», si guarda l'applicatore. Senza questa frase «NON RAGGIUNGIBILE» resta come prima.
 */
const removedFromQueue = (job: PrinterJob) => job.result === 'errore' && /tolta dalla coda/.test(job.message ?? '');
const pastDeadline = (serverTime: string | null | undefined, notAfter: string) => Boolean(serverTime && Date.parse(serverTime) > Date.parse(notAfter));
/** Causa dell'errore come la scrive il ponte (al massimo 200 caratteri), senza il prefisso. */
const causeOf = (job: PrinterJob) => (job.message ?? '').replace(/^(?:RIFIUTATA|ERRORE):\s*/, '').slice(0, 200);

/**
 * «Il ponte riprova» solo se è vero: ponte in stampa automatica sul PC (in anteprima o spento non stampa mai), rifiutata
 * prima di partire, proprio l'invio ancora aperto (labelJobDue) e prima della sua scadenza sull'ora del server.
 * Stessa regola per la riga dell'etichetta e per il riquadro «Ultimo invio alla Zebra».
 */
export function labelRetrying(job: PrinterJob | null | undefined, due: LabelJob | null | undefined, serverTime: string | null | undefined, mode: LivePrinter['mode'] | null | undefined): boolean {
  return Boolean(mode === 'automatica' && job && due && refusedJob(job) && job.id === due.id && !pastDeadline(serverTime, due.notAfter));
}

/**
 * Riquadro «Ultimo invio alla Zebra» dello stato del ponte; mode è quello del ponte (printer.mode). time è l'ora dell'invio
 * (bridgeTimeToServer e sentClock), vuota se non è nota: con il dato dal vivo (live) portata sull'ora del server, senza
 * l'ora del ponte com'è; in tutti e due i casi mai oltre serverTime.
 */
export function lastJobView(job: PrinterJob, due: LabelJob | null | undefined, serverTime: string | null | undefined, mode: LivePrinter['mode'] | null | undefined, live?: LiveClock): { text: string; tone: '' | 'warn' | 'bad'; time: string } {
  const retrying = labelRetrying(job, due, serverTime, mode);
  const text = job.result === 'inviata' ? 'inviata' : job.result === 'anteprima' ? 'anteprima, non stampata' : job.result === 'scaduta' ? 'scaduta, non stampata'
    : refusedJob(job) ? (retrying ? 'non ancora partita, il ponte riprova' : 'non partita, non stampata')
    : notRetried(job) ? 'non partita, non stampata'
    : job.result === 'incerta' ? 'esito incerto, guardare l’applicatore'
    : removedFromQueue(job) ? 'non partita: guarda l’applicatore' : 'non inviata';
  const tone = job.result === 'inviata' || job.result === 'anteprima' ? '' : retrying || job.result === 'incerta' ? 'warn' : 'bad';
  return { text, tone, time: sentClock(bridgeTimeToServer(job.at, live, serverTime), serverTime) };
}

/**
 * Riga di un invio uscito dalla coda di Windows (G3-1): l'ora dell'ultimo invio alla Zebra, sull'ora del server, e guardare
 * l'applicatore. Mai «inviata» o «stampata» come se l'etichetta fosse certa. Senza un'ora nota, senza «alle».
 */
function sentLine(last: PrinterJob, ident: string, live: LiveClock, serverTime: string | null): string {
  const when = sentClock(bridgeTimeToServer(last.at, live, serverTime), serverTime);
  return `ultimo invio alla Zebra${when ? ` alle ${when}` : ''} (IDENT. ${ident}): guarda l’applicatore.`;
}

/** Aggiunge, una sola volta, la frase dell'etichetta ferma nella coda; un tono blu diventa ambra. waitUntil resta com'è. */
function withQueue(printer: LivePrinter | null): (line: LabelLine) => LabelLine {
  if (!printer?.queueSuspect) return line => line;
  return line => ({ ...line, text: `${line.text} ${QUEUE_SUSPECT_TEXT}`, tone: line.tone === 'bad' ? 'bad' : 'amber' });
}

/** Riga di oggi con la stampa automatica spenta in Configurazione. */
export const SWITCHED_OFF_TEXT = 'stampa automatica spenta in Configurazione: si stampa da ZebraDesigner.';
/** Riga dell'etichetta dopo «Ultima etichetta» (G4-2), finché lo stop non è annullato. Testo da confermare. */
export const LAST_LABEL_STOP_LINE = '«Ultima etichetta» richiesta: il ponte non manda altre etichette di questa lavorazione';
/** Esito dell'ultimo invio negativo o incerto con lo stop aperto (testo da confermare dal PC reparto). */
export const LAST_LABEL_STOP_NO_MANUAL = 'L’ultimo invio non risulta stampato con sicurezza: guarda l’applicatore. Non stampare da ZebraDesigner adesso: con la Zebra in pausa l’etichetta uscirebbe dopo la ripresa, sul primo cartone del prodotto dopo.';

/**
 * Stampa automatica spenta in Configurazione (L1 e L2, ricontrollo del PC reparto del 29/11/2026). Lo spegnimento non
 * chiude l'invio già fatto: il ponte può avere già in invio l'etichetta (fine fino a circa 1-2 minuti dopo) e, riaccesa
 * prima di notAfter con la stessa lavorazione e lo stesso IDENT., stampa un invio non chiuso (decisione F17 di Teo
 * aperta: fino ad allora vale questo comportamento, con gli avvisi). expected è l'invio attuale (null se superato).
 * silent: ponte muto, «Ultimo invio alla Zebra» non si vede e si guarda l'applicatore. resend: riaccendendo ora, il gestionale
 * ridarebbe al ponte proprio questo invio (con un catalogo cambiato no: allora niente «Non riaccendere»). live: dato dal
 * vivo per l'ora dell'invio (bridgeTimeToServer).
 */
function switchedOff(expected: LabelJob | null, label: SessionLabel, last: PrinterJob | null, printer: LivePrinter | null, serverTime: string | null, silent: boolean, resend: boolean, live: LiveClock): LabelLine {
  const today: LabelLine = { text: SWITCHED_OFF_TEXT, tone: 'info' };
  if (!expected) return today;
  const same = last?.id === expected.id ? last : null;
  if (same?.result === 'inviata') return { text: `${sentLine(same, expected.ident, live, serverTime)} Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.`, tone: 'info' };
  const lateAt = printer?.lateWarning?.at ?? null;
  const sentToQueue = same && (same.result === 'incerta' || (same.result === 'errore' && /NON RAGGIUNGIBILE/.test(same.message ?? '')));
  if (same && (same.result === 'incerta' || (lateAt && sentToQueue && (/forse stampata in ritardo/.test(same.message ?? '') || Date.parse(lateAt) >= Date.parse(same.at ?? ''))))) {
    return { text: `esito incerto: guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText} prima di stamparla da ZebraDesigner (stampa automatica spenta in Configurazione).`, tone: 'amber' };
  }
  const open = !last || last.id !== expected.id || refusedJob(last);
  if (printer?.mode === 'automatica' && !pastDeadline(serverTime, expected.notAfter) && open) {
    const look = silent
      ? `Il ponte non risponde e l’esito non si vede: dopo 2 minuti dallo spegnimento guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText} prima di stamparla da ZebraDesigner.`
      : `Prima aspettare 2 minuti dallo spegnimento e guardare «${LAST_SEND_BOX}»: il ponte può avere già in invio questa etichetta.`;
    const relight = resend ? ` Non riaccendere la stampa automatica prima delle ${hhmm(expected.notAfter)} con questa lavorazione aperta: il ponte la stamperebbe anche lui.` : '';
    return { text: `${SWITCHED_OFF_TEXT} ${look}${relight}`, tone: 'amber' };
  }
  return today;
}

/**
 * Esito dell'ultima etichetta attesa per una lavorazione con stampa automatica.
 * Mai verde (G3-1): l'etichetta attuale uscita dalla coda dà l'ora dell'invio e «guarda l’applicatore», in azzurro; ambra
 * quando va stampata da ZebraDesigner (anche se il ponte non può stamparla). live: dato dal vivo per l'ora degli invii.
 */
export function labelProgress(label: SessionLabel, session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false, live?: LiveClock): LabelLine {
  const line = labelProgressBase(label, session, state, printer, serverTime, liveKnown, silent, live);
  // «Ultima etichetta» (G4) non annullata: mai «stampala da ZebraDesigner». Con la Zebra in pausa (o in arrivo) l'etichetta
  // stampata a mano resterebbe nella Zebra e uscirebbe dopo la ripresa, sul primo cartone del prodotto dopo (criterio C1).
  if (label.stop && !label.stop.cancelledAt && /ZebraDesigner/.test(line.text))
    return { text: `${LAST_LABEL_STOP_LINE} (IDENT. ${label.ident}). ${LAST_LABEL_STOP_NO_MANUAL}`, tone: line.tone === 'info' ? 'amber' : line.tone };
  return line;
}

function labelProgressBase(label: SessionLabel, session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false, live?: LiveClock): LabelLine {
  const q = withQueue(printer);
  const expected = label.jobs.at(-1);
  // Un invio creato prima dell'ultimo cambio di IDENT. non è quello attuale, anche se l'IDENT. è tornato uguale (A → B → A).
  const lastChange = session.identChanges?.at(-1)?.at;
  const current = Boolean(expected && expected.ident === label.ident && !(lastChange && Date.parse(expected.at) < Date.parse(lastChange)));
  const last = printer?.lastJob ?? null;
  if (state.settings?.labelPrint !== 'automatica') {
    // Riaccendendo ora, il gestionale ridarebbe al ponte lo stesso invio? (come la conferma dell'accensione)
    const resend = Boolean(current && labelJobDue({ ...state, settings: { ...state.settings, labelPrint: 'automatica' } }, label, session)?.id === expected!.id);
    return q(switchedOff(current ? expected! : null, label, last, printer, serverTime, silent, resend, live));
  }
  const manual = q({ text: `etichetta attuale (IDENT. ${label.ident}) non inviata: stamparla da ZebraDesigner.`, tone: 'amber' });
  // «Ultima etichetta» (G4): con uno stop non annullato il gestionale non dà più invii di questa lavorazione (labelJobDue
  // null), apposta. Dove prima si direbbe «stamparla da ZebraDesigner» perché non c'è un invio da aspettare, la riga dice
  // lo stop; gli esiti negativi o incerti dell'ultimo invio passano da labelProgress, senza l'istruzione di stampa a mano.
  const stopped = Boolean(label.stop && !label.stop.cancelledAt);
  const stopLine = q({ text: `${LAST_LABEL_STOP_LINE} (IDENT. ${label.ident}).`, tone: 'info' });
  if (!expected || !current) return stopped ? stopLine : manual;
  const due = labelJobDue(state, label, session);
  const until = hhmm(expected.notAfter);
  // Finché l'invio vale (notAfter) un ponte muto può ancora tornare e stamparlo: niente stampa a mano prima, o si avrebbero due etichette.
  // Le righe che aspettano il ponte (waitOther, waitSilent e «il ponte riprova») portano quell'ora in waitUntil (G3-2).
  const beforeDeadline = !pastDeadline(serverTime, expected.notAfter);
  // Ponte muto con l'ultima modalità anteprima (o spenta): se riparte in automatica prima di notAfter stampa lo stesso invio.
  const waitOther: LabelLine = { text: `ponte non risponde (ultima modalità: ${printer?.mode === 'anteprima' ? 'anteprima' : 'spenta'}): non stamparla a mano prima delle ${until}. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. ${expected.ident}).${printer?.queueSuspect ? ` ${QUEUE_SILENT_TEXT}` : ''}`, tone: 'amber', waitUntil: expected.notAfter };
  const otherMode = Boolean(printer && printer.mode !== 'automatica');
  const waitSilent: LabelLine = { text: `ponte non risponde: se torna entro le ${until} l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. ${expected.ident}).${printer?.queueSuspect ? ` ${QUEUE_SILENT_TEXT}` : ''}`, tone: 'amber', waitUntil: expected.notAfter };
  if (last?.id === expected.id) {
    if (last.result === 'inviata') return q({ text: sentLine(last, expected.ident, live, serverTime), tone: 'info' });
    // In anteprima il ponte compone solo un file: l'etichetta va stampata a mano.
    if (last.result === 'anteprima') return q({ text: 'etichetta composta in anteprima sul PC, non stampata: stamparla da ZebraDesigner.', tone: 'amber' });
    // Rifiutata prima di partire (coda occupata, stampante non pronta, cartella o modello): il ponte in automatica riprova
    // da solo finché vale l'invio.
    if (labelRetrying(last, due, serverTime, printer?.mode)) {
      if (silent) return waitSilent;
      // Coda occupata da un'etichetta del ponte ferma: il ponte riprova quando la coda è libera, quindi niente stampa a mano
      // prima di notAfter. Solo per «RIFIUTATA:»; gli altri errori dicono la loro causa, con la frase della coda.
      if (printer?.queueSuspect && /^RIFIUTATA:/.test(last.message ?? '')) return { text: `etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows. Toglierla (Annulla) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»: il ponte riprova da solo fino alle ${until}. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima delle ${until}.`, tone: 'amber', waitUntil: expected.notAfter };
      return q({ text: `etichetta non ancora partita (${causeOf(last)}): il ponte riprova da solo fino alle ${until}, poi stamparla da ZebraDesigner.`, tone: 'amber', waitUntil: expected.notAfter });
    }
    // «NON RIPROVA:»: il ponte ha segnato fatto questo invio e non lo stamperà più; si stampa subito e si avvisa l'amministrazione.
    if (notRetried(last)) return q({ text: `etichetta NON stampata (${(last.message ?? '').replace(/^NON RIPROVA:\s*/, '').slice(0, 200)}): il ponte non la riprova. Stamparla da ZebraDesigner (IDENT. ${expected.ident}) e avvisare l’amministrazione.`, tone: 'bad' });
    // Ponte muto, ultima modalità anteprima o spenta, prima di notAfter: ripartito in automatica stamperebbe lo stesso invio.
    if (refusedJob(last) && silent && beforeDeadline && otherMode) return waitOther;
    // Rifiutata con il ponte in anteprima o spento sul PC: il ponte non la stamperà, si stampa da ZebraDesigner.
    if (refusedJob(last) && printer && printer.mode !== 'automatica') return q({ text: `stampa del ponte ${printer.mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
    // Etichetta mandata alla coda e sparita senza rimozione confermata (lateWarning): forse stampata in ritardo. Solo per un
    // invio partito (incerta o NON RAGGIUNGIBILE) e se l'avviso non è più vecchio di questo invio, o il ponte lo dice per lui.
    const lateAt = printer?.lateWarning?.at ?? null;
    const sentToQueue = last.result === 'incerta' || (last.result === 'errore' && /NON RAGGIUNGIBILE/.test(last.message ?? ''));
    if (lateAt && sentToQueue && (/forse stampata in ritardo/.test(last.message ?? '') || Date.parse(lateAt) >= Date.parse(last.at ?? ''))) return q({ text: `forse stampata in ritardo: guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText}; se manca, stamparla da ZebraDesigner.`, tone: 'amber' });
    // Esito incerto: non si sa se l'etichetta è uscita. Si guarda l'applicatore prima di ristamparla.
    if (last.result === 'incerta') return q({ text: 'esito incerto: guardare se l’etichetta è uscita prima di ristamparla da ZebraDesigner.', tone: 'amber' });
    // Errore prima dell'invio dopo notAfter: la causa resta scritta (per esempio il file del modello mancante).
    if (refusedJob(last)) return q({ text: `etichetta NON stampata (${causeOf(last)}): stampare da ZebraDesigner.`, tone: 'bad' });
    // Tolta dalla coda dopo l'invio (G3-1): la Zebra può avere già ricevuto i dati, quindi si guarda l'applicatore. Il
    // rimedio resta quello di sempre: se manca, si stampa da ZebraDesigner.
    if (removedFromQueue(last)) return q({ text: `etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'bad' });
    return q({ text: 'etichetta NON stampata: stampare da ZebraDesigner.', tone: 'bad' });
  }
  // Modello reso non stampabile o tolto dal catalogo dopo l'avvio: il ponte non riceve l'invio.
  if (!due) return stopped ? stopLine : manual;
  // Ponte che non risponde: prima di notAfter si aspetta, dopo si stampa a mano.
  if (silent && beforeDeadline) return otherMode ? waitOther : waitSilent;
  if (silent) return q({ text: `ponte non risponde e invio scaduto: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  // Un ponte che non stampa (versione vecchia, stampa spenta o in anteprima sul PC) non toglierebbe mai l'attesa.
  if (liveKnown && !printer) return { text: `il ponte non stampa etichette (versione vecchia o stampa spenta sul PC): stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' };
  if (printer && printer.mode !== 'automatica') return q({ text: `stampa del ponte ${printer.mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  if (!beforeDeadline) return q({ text: `invio scaduto senza conferma dal ponte: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  return q({ text: `etichetta in attesa del ponte (IDENT. ${expected.ident}).`, tone: 'info' });
}

/** Riga dell'etichetta nel riquadro della lavorazione in corso, oppure null senza etichetta. live: dato dal vivo per l'ora degli invii. */
export function sessionLabelLine(session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false, live?: LiveClock): LabelLine | null {
  const label = session.label;
  if (!label) return null;
  const q = withQueue(printer);
  if (!LABEL_PRINTABLE.includes(label.status)) return q({ text: 'da stampare da ZebraDesigner (modello bloccato o mancante).', tone: 'amber' });
  if (label.fileMismatch) return q({ text: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo sul PC del reparto.', tone: 'amber' });
  if (label.auto) return labelProgress(label, session, state, printer, serverTime, liveKnown, silent, live);
  return q({ text: 'stampa automatica spenta: si stampa da ZebraDesigner come oggi.', tone: 'info' });
}
