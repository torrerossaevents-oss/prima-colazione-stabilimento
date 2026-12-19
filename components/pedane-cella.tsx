"use client";
/**
 * Pagina Cella dell'iPad (P4, 15/12/2026): pistola, scheda e coda dei salvataggi. Una sola pagina, senza menu: dal 17/12/2026
 * è la pagina /cella con il suo pacchetto leggero (app/cella/page.tsx, components/cella-app.tsx); #cella del gestionale porta lì.
 * A interruttore spento dice «Pedane spente» e niente altro. Ogni scritta viene da lib/pedane-parole.ts.
 *
 * Pistola: scrive come una tastiera e chiude con Invio. Si legge con il fuoco sul campo (inputMode none: nessuna tastiera
 * di sistema) e anche senza fuoco (tasti in fila a meno di 50 ms fino a Invio). Ogni scansione passa da nextStep (unico
 * punto dell'ordine delle letture) ed entra subito nella coda: un salvataggio alla volta, in ordine, anche a rete persa.
 * La coda resta anche nella memoria dell'iPad (queueStore): se la pagina si ricarica senza rete, le letture ripartono
 * alla riapertura con gli stessi requestId (collaudo P4, difetto 1; prova tests/ui/pedane-cella.mjs, passo 5b).
 * Bip con Web Audio: 1 verde, 2 arancione, 3 rosso FERMO.
 *
 * Revisione del reparto alla #89 (17/12/2026, prove tests/rev89-r2-*.test.ts e tests/ui/rev89-r2-cella.mjs):
 * - pagina di una versione vecchia (409 page-outdated) o accesso scaduto (401): la coda si ferma senza togliere niente e
 *   la pagina lo dice in grande con il tasto Ricarica;
 * - ogni 20 s la pagina prende le code delle schede chiuse da oltre 1 minuto e finché ce ne sono non dice «Tutto mandato»;
 * - prima di una scheda con uno stato più vecchio di 45 s si legge la versione (/api/workspace/live, al massimo 2 s) e,
 *   se è cambiata, lo stato: un lotto bloccato dopo l'apertura dà FERMO.
 * Ricontrollo del reparto (18/12/2026, prove tests/rev89b-s2-*.test.ts):
 * - la coda presa da un'altra scheda: si tolgono solo gli elementi presi, quelli fatti dopo restano (C1);
 * - rete lenta o assente: lettura leggera al massimo 2 s, stato al massimo 3 s, poi 15/30/60 s senza riprovare e un
 *   ricontrollo in sottofondo (C2); ogni lettura dalla rete ha un tetto anche sul corpo (lib/cella-net.ts);
 * - accesso scaduto (rinvio, pagina HTML, 401): «Accedi di nuovo», mai «Rete assente».
 * Quarto ricontrollo (19/12/2026, prove tests/rev89d-u2-coda.test.ts):
 * - memoria dell'iPad piena: avviso grande «Non riesco a salvare sull'iPad: tieni aperta questa pagina, non ricaricare»;
 *   se la coda chiede la ricarica e ci sono letture che non sono nella memoria, lo dice prima (U1);
 * - 400/413/422 senza la risposta del gestionale 20 volte di fila: «Il gestionale non accetta questa lettura: chiama
 *   l'ufficio» con Riprova, al posto di «Rete assente»; la lettura resta in coda (U3).
 */
import { useEffect, useRef, useState } from 'react';
import './pedane-cella.css';
import { palletsOn, type CellPallet, type PalletAction, type PalletRead } from '../lib/pallets';
import { nextStep, canUndo, cartonsOk, freshGate, freshLive, resetGate, stopGate, queueLine, queueStore, CODA, LIGHT_MS, QUEUE_ALIVE_MS, QUEUE_KEY, SaveQueue, claimTab, showDiskFull, type TabSession, type Fresh, type Halt, type QueueDisk, type QueueSnapshot, type SendResult, type Step } from '../lib/pallets-read';
import { notFoundStep } from '../lib/pallets-load';
import { fixChoice, undoAction, SPOSTA } from '../lib/pallets-move';
import { palletRule } from '../lib/pallet-plan';
import { CELLA, PEDANE } from '../lib/pedane-parole';
import { cellaJson } from '../lib/cella-net';
import { APP_VERSION } from '../lib/app-version';
import { todayRome, type State } from '../lib/domain';

/** Tasti della pistola senza fuoco: oltre questo intervallo la fila ricomincia (architetto.md, «Pistola sull'iPad»). */
const KEY_GAP_MS = 50;
type Live = Fresh;
type Spy = { bips: number[]; scans: string[] };
/** sessionStorage di questa scheda (resta alla ricarica); vietata: nessuna, l'id vale solo per questa pagina (claimTab). */
function tabSession(): TabSession | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}
/** Memoria dell'iPad; senza (Safari privato o vietata) una finta vuota: la coda resta solo in memoria come prima. */
function disk(): QueueDisk {
  try { return window.localStorage; } catch { return { length: 0, key: () => null, getItem: () => null, setItem: () => undefined, removeItem: () => undefined }; }
}
const spy = () => { const w = window as unknown as { __cella?: Spy }; return (w.__cella ??= { bips: [], scans: [] }); };

function beep(ctx: AudioContext | null, count: 1 | 2 | 3) {
  spy().bips.push(count);
  if (!ctx) return;
  const freq = count === 1 ? 1200 : count === 2 ? 700 : 400;
  for (let k = 0; k < count; k++) {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    const t = ctx.currentTime + k * 0.22; g.gain.setValueAtTime(0.4, t); g.gain.setValueAtTime(0, t + 0.15);
    o.start(t); o.stop(t + 0.16);
  }
}

/** Le pedane che un'azione tocca (per «Annulla l'ultima»). */
function codesOf(a: PalletAction): string[] {
  const x = a as unknown as { code?: string; from?: string; to?: string };
  return [x.code, x.from, x.to].filter((c): c is string => typeof c === 'string');
}
/** Gesti che lasciano la pedana «da confermare» nel server: Sposta cartoni e carico su PEDANA NUOVA. */
function setsToConfirm(a: PalletAction): boolean {
  const x = a as unknown as { type: string; to?: string; ok?: true };
  return (x.type === 'pallet.move' && x.ok !== true) || (x.type === 'pallet.load' && typeof x.to === 'string');
}

/**
 * version: versione dello stato appena letto dalla pagina (assente in prova o prima della lettura). Con la versione la
 * Cella parte da quello stato e non lo richiede una seconda volta (collaudo di chiusura, difetto 5; prova:
 * tests/ui/pedane-cella.mjs «una sola lettura dello stato»).
 */
export default function PedaneCella({ state, loaded, version }: { state: State; loaded: boolean; version?: number }) {
  const on = palletsOn(state);
  const live = useRef<Live | null>(null);
  const gesture = useRef<PalletRead[]>([]);
  const order = useRef<string | undefined>(undefined);
  const audio = useRef<AudioContext | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const buffer = useRef({ text: '', at: 0 });
  const queue = useRef<SaveQueue | null>(null);
  const lastAction = useRef<string | undefined>(undefined);
  /** Ultimo gesto mandato: le pedane com'erano prima, per «Annulla l'ultima» e per «Non è così» dopo Sposta cartoni. */
  const lastGesture = useRef<{ at: string; prev: CellPallet[]; action: PalletAction } | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [started, setStarted] = useState(false);
  const [adjust, setAdjust] = useState<number | null>(null);
  const [choice, setChoice] = useState<{ ask: string; lots: { id: string; label: string }[] } | null>(null);
  const [info, setInfo] = useState<{ waiting: number; offline: boolean; inFlight?: boolean; halt?: Halt; stuck?: boolean; notAccepted?: boolean }>({ waiting: 0, offline: false });
  /** Memoria dell'iPad piena (U1) e letture che non ci sono (si perderebbero con una ricarica). */
  const [diskFull, setDiskFull] = useState(false);
  const [lost, setLost] = useState(0);
  /** Letture in attesa nelle code di altre schede (chiuse da meno di 1 minuto): niente «Tutto mandato» finché ci sono. */
  const [others, setOthers] = useState(0);
  /** La coda salvata nell'iPad è già stata letta: prima non si scrive «Tutto mandato» (correzione r2, tests/ui/rev89-r2-cella.mjs). */
  const [queueReady, setQueueReady] = useState(false);
  /** Secondi dello stato usato per l'ultima scheda, se la lettura leggera non ha risposto (avviso piccolo). */
  const [oldS, setOldS] = useState<number | undefined>(undefined);
  /** Le letture si trattano una alla volta, in ordine, anche quando una aspetta la lettura leggera. */
  const chain = useRef<Promise<void>>(Promise.resolve());
  /** Tentativi della lettura leggera: dopo uno andato male 15/30/60 s senza riprovare (C2). */
  const gate = useRef(freshGate());
  /** Le code delle altre schede si ricontano anche quando la mia si svuota (niente «Tutto mandato» per sbaglio, C1). */
  const recount = useRef<() => void>(() => undefined);

  // Stato e versione propri della pagina: la coda salva sulla versione più nuova che conosce.
  const seed = useRef({ state, version }); seed.current = { state, version };
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const fetchLive = async () => {
      const { data } = await cellaJson<{ state?: State; version?: number }>('/api/workspace?leggero=1', {}, 15_000);
      if (!stop && data?.state && Number.isSafeInteger(data.version)) live.current = { state: data.state, version: data.version!, at: Date.now() };
    };
    // Stato già letto dalla pagina: si parte da quello (una lettura sola all'apertura). Pagina aperta senza rete: lo
    // stato si rilegge al primo invio, altrimenti la coda non partirebbe mai.
    const first = seed.current;
    if (Number.isSafeInteger(first.version)) live.current = { state: first.state, version: first.version!, at: Date.now() };
    let ready = live.current ? Promise.resolve() : fetchLive();
    const send = async (action: PalletAction, requestId: string): Promise<SendResult> => {
      if (!live.current) await ready;
      if (!live.current) { ready = fetchLive(); await ready; }
      if (!live.current) return { ok: false, status: 0 };
      // 20 s in tutto (intestazioni e corpo): poi esito 0 e la coda ripete uguale, stesso requestId (C2 riga 10).
      const { status, data, odd } = await cellaJson<{ state?: State; version?: number; error?: string; code?: string }>('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: live.current.version, requestId, appVersion: APP_VERSION }) }, 20_000);
      if (!data) return { ok: false, status, ...(odd ? { odd } : {}) };
      if (data.state && Number.isSafeInteger(data.version)) live.current = { state: data.state, version: data.version!, at: Date.now() };
      // Invio riuscito: la rete c'è, il backoff della lettura leggera ricomincia da zero (89c, G3).
      if (status >= 200 && status < 300) resetGate(gate.current);
      return status >= 200 && status < 300 ? { ok: true, state: data.state } : { ok: false, status, state: data.state, error: data.error, ...(typeof data.code === 'string' ? { code: data.code } : {}) };
    };
    // Id della scheda: uguale alla ricarica, nuovo per una scheda duplicata con l'originale aperta (89c t2, difetto 2).
    const claim = claimTab(tabSession(), disk(), () => crypto.randomUUID());
    const store = queueStore(disk(), claim.id);
    recount.current = () => setOthers(store.others());
    const save = (snap: QueueSnapshot) => { store.save(snap); setDiskFull(store.full); setLost(store.unsaved(snap)); };
    const q = new SaveQueue(send, () => crypto.randomUUID(), {
      onSave: save,
      onChange: i => { setInfo({ waiting: i.waiting, offline: i.offline, inFlight: i.inFlight, halt: i.halt, stuck: i.stuck, notAccepted: i.notAccepted }); if (!i.waiting) recount.current(); },
      // Solo gli elementi presi da un'altra scheda escono; le code delle altre schede si ricontano subito (C1).
      taken: () => { const ids = store.takenIds(); if (ids) recount.current(); return ids; },
      // Memoria piena: parte solo quello che una ricarica rimanderebbe uguale (collaudo u2, difetto 1).
      saved: () => store.saved(),
      onConflict: () => { gesture.current = []; beep(audio.current, 2); setStep(s => ({ card: { kind: 'vuota', title: CELLA.changed }, bip: 2, dopo: s?.dopo ?? CELLA.readPallet, reads: [] })); },
      onError: why => { beep(audio.current, 2); setStep(s => ({ card: { kind: 'vuota', title: CELLA.saveError(why) }, bip: 2, dopo: s?.dopo ?? CELLA.readPallet, reads: [] })); },
    });
    queue.current = q;
    const saved = store.load();
    if (saved) q.restore(saved);
    setOthers(store.others()); setQueueReady(true);
    // Ogni 20 s: con letture in attesa la scheda dice «sono ancora aperta» (un'altra non prende la sua coda) e prende le
    // code delle schede chiuse da oltre 1 minuto (una /cella chiusa e riaperta subito ha un id nuovo).
    const alive = setInterval(() => {
      claim.refresh();
      if (q.waiting) save(q.snapshot());
      q.adopt(store.adopt());
      setOthers(store.others());
    }, QUEUE_ALIVE_MS);
    // Rete tornata: la coda riparte e il backoff della lettura leggera si azzera (89c, G2).
    const wake = () => { resetGate(gate.current); q.wake(); };
    window.addEventListener('online', wake);
    // Ricarica o chiusura: il segno della scheda si toglie (la pagina nuova ritrova lo stesso id); ritorno dalla cache: torna.
    const hide = () => claim.release();
    const show = () => claim.refresh();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    // Un'altra scheda ha cambiato la sua coda nella memoria: il conto «da mandare» si aggiorna subito, non dopo 20 s
    // (89c t2, difetto 3).
    const recountOthers = (e: StorageEvent) => { if (e.key === null || e.key.startsWith(QUEUE_KEY)) recount.current(); };
    window.addEventListener('storage', recountOthers);
    return () => {
      stop = true; q.stop(); stopGate(gate.current); clearInterval(alive); claim.release();
      window.removeEventListener('online', wake); window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', show); window.removeEventListener('storage', recountOthers);
    };
  }, [on]);

  /**
   * Lettura leggera della versione e, se è cambiata, lo stato intero. Qui il tetto è di 15 s in tutto: la scheda aspetta al
   * massimo 2 s (LIGHT_MS) e 3 s (FULL_MS) in freshLive, il resto continua in sottofondo e aggiorna lo stato (C2).
   */
  const lightVersion = async () => {
    const { status, data } = await cellaJson<{ version?: number | null }>('/api/workspace/live', {}, 15_000);
    return status === 200 && typeof data?.version === 'number' ? data.version : undefined;
  };
  const fullState = async () => {
    const { status, data } = await cellaJson<{ state?: State; version?: number }>('/api/workspace?leggero=1', {}, 15_000);
    return status === 200 && data?.state && Number.isSafeInteger(data.version) ? { state: data.state, version: data.version! } : undefined;
  };
  /** Il ricontrollo in sottofondo ha uno stato più nuovo: si usa e l'avviso «Dati di X s fa» sparisce. */
  const later = (got: Fresh) => { if (!live.current || got.version >= live.current.version) { live.current = got; setOldS(undefined); } };
  function scan(raw: string) {
    const code = raw.trim();
    if (!code) return;
    spy().scans.push(code);
    const now = new Date().toISOString();
    chain.current = chain.current.then(async () => {
      let old: number | undefined;
      if (live.current) {
        const got = await freshLive(live.current, Date.now(), lightVersion, fullState, LIGHT_MS, { gate: gate.current, later });
        // Un salvataggio arrivato intanto ha già uno stato più nuovo: si tiene quello.
        if (!live.current || got.live.version >= live.current.version) live.current = got.live;
        old = got.oldS;
      }
      setOldS(old);
      scanNow(code, now);
    }).catch(() => undefined);
  }
  function scanNow(code: string, now: string) {
    const current = live.current?.state ?? state;
    const read: PalletRead = { at: now, code, esito: 'ok' };
    const before = gesture.current; const beforeOrder = order.current;
    const next = nextStep(current, [...before, read], { now, orderId: beforeOrder });
    gesture.current = next.reads; order.current = next.order;
    setAdjust(null); setStep(next); beep(audio.current, next.bip);
    if (next.read) queue.current?.push({ kind: 'read', read: next.read });
    if (next.action) {
      lastAction.current = now;
      const codes = codesOf(next.action);
      lastGesture.current = { at: now, action: next.action, prev: structuredClone((current.pallets ?? []).filter(p => codes.includes(p.c))) };
      // 409: si ricalcola sul nuovo stato (recheckFrom) e si ripete una volta solo se l'esito è lo stesso; scritto come
      // dati, così vale anche dopo una ricarica della pagina.
      queue.current?.push({ kind: 'action', action: next.action, redo: { reads: [...before, read], now, ...(beforeOrder ? { orderId: beforeOrder } : {}), type: next.action.type, bip: next.bip } });
    }
  }

  // Pistola: con o senza fuoco, Invio (o Tab) chiude la lettura.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inScan = target === field.current;
      if (target && !inScan && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const t = performance.now(); const b = buffer.current;
      if (e.key === 'Enter' || e.key === 'Tab') { if (b.text) { e.preventDefault(); const text = b.text; b.text = ''; scan(text); } return; }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!inScan && b.text && t - b.at > KEY_GAP_MS) b.text = '';
      b.text += e.key; b.at = t; e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  function start() {
    try { audio.current ??= new AudioContext(); void audio.current.resume(); } catch { audio.current = null; }
    setStarted(true); field.current?.focus();
  }
  /** Pedane come le vede adesso l'iPad (stato della coda, o quello della pagina). */
  const nowPallets = (codes: string[]) => ((live.current?.state ?? state).pallets ?? []).filter(p => codes.includes(p.c));
  function undoLast() {
    // «Annulla l'ultima» (caso 17): il server rifà il conto e rimette le pedane com'erano, solo entro 2 minuti.
    const g = lastGesture.current;
    if (!g) return;
    const codes = codesOf(g.action);
    queue.current?.push({ kind: 'action', action: undoAction(g.prev, nowPallets(codes), g.at) });
    lastGesture.current = null; lastAction.current = undefined; gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => ({ card: { kind: 'vuota', title: PEDANE.undoLast }, bip: 1, dopo: s?.dopo ?? CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) }));
  }
  function closeOk() {
    // OK sulla scheda: il numero è giusto, il gesto si chiude (la lettura è già nello storico). Se il gesto ha lasciato la
    // pedana «da confermare» (Sposta cartoni, carico su PEDANA NUOVA) l'OK va al server (pallet.confirm, D1).
    const code = step?.card.code;
    const g = lastGesture.current;
    if (adjust !== null && code && adjust !== (step?.card.n ?? 0)) { fixCount(code, adjust); return; }
    if (code && step?.action && setsToConfirm(step.action)) queue.current?.push({ kind: 'action', action: { type: 'pallet.confirm', code } as unknown as PalletAction });
    gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => s && { card: { kind: 'vuota', title: PEDANE.ok }, bip: 1, dopo: order.current ? s.dopo : CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) });
  }
  /**
   * «Non è così» con il numero giusto. Dopo Sposta cartoni: si annulla il gesto e si rifà con i cartoni contati (stesse
   * regole del server). Sulla pedana letta da sola: pallet.fix; se serve sapere di che lotto sono (pedana mista o cartoni
   * in più) la Cella manda «Non so» e la pedana va in Pedane da sistemare, dove l'ufficio sceglie il lotto (casi 15 e 30).
   */
  function fixCount(code: string, n: number) {
    const g = lastGesture.current;
    const a = step?.action as unknown as { type: string; from?: string; to?: string; lot?: string } | undefined;
    if (a && a.type === 'pallet.move' && g && step?.action === g.action && a.from && a.to) {
      if (n <= 0) { beep(audio.current, 2); return; }
      queue.current?.push({ kind: 'action', action: undoAction(g.prev, nowPallets(codesOf(g.action)), g.at) });
      queue.current?.push({ kind: 'action', action: { type: 'pallet.move', from: a.from, to: a.to, n, ...(a.lot ? { lot: a.lot } : {}) } as unknown as PalletAction });
    } else {
      // Pedana mista o cartoni in più: prima si chiede di che lotto sono (correzione 2, difetto 9); «Non so» = Pedane da sistemare.
      const ask = fixChoice(live.current?.state ?? state, code, n);
      if (ask && !choice) { setChoice(ask); beep(audio.current, 2); return; }
      queue.current?.push({ kind: 'action', action: { type: 'pallet.fix', code, n } as unknown as PalletAction });
    }
    setChoice(null); lastGesture.current = null; gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => s && { card: { kind: 'vuota', title: PEDANE.ok }, bip: 1, dopo: order.current ? s.dopo : CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) });
  }
  /** Lotto scelto (o «Non so») dopo «Non è così» su una pedana mista. */
  function fixWith(lot: string | undefined) {
    const code = step?.card.code;
    if (!code || adjust === null) return;
    queue.current?.push({ kind: 'action', action: { type: 'pallet.fix', code, n: adjust, ...(lot ? { lot } : { unknown: true }) } as unknown as PalletAction });
    setChoice(null); lastGesture.current = null; gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => s && { card: { kind: 'vuota', title: PEDANE.ok }, bip: 1, dopo: order.current ? s.dopo : CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) });
  }
  function notFound(code: string) {
    const now = new Date().toISOString();
    const orderId = order.current;
    const read: PalletRead = { at: now, code, esito: 'att', why: PEDANE.notFound };
    if (!orderId) { queue.current?.push({ kind: 'read', read }); beep(audio.current, 2); return; }
    // «Non la trovo» nel carico guidato (G10): la pedana va «da cercare» e la scheda propone la successiva; nessuna = FERMO.
    // Il giorno di Roma (alle 00:30 di Roma è già il giorno dopo; ricontrollo 89b, prova tests/rev89b-s2-rete.test.ts).
    const plan = (st: State) => notFoundStep(st, orderId, code, todayRome(now));
    const next = plan(live.current?.state ?? state);
    const withRead = (a: PalletAction | undefined) => a && ({ ...a, read: { ...read, esito: next.bip === 3 ? 'fermo' : 'att' } } as PalletAction);
    gesture.current = []; setAdjust(null); setStep(next); beep(audio.current, next.bip);
    const action = withRead(next.action);
    if (!action) return;
    lastAction.current = now;
    queue.current?.push({ kind: 'action', action, recheck: st => { const again = plan(st); return again.bip === next.bip ? withRead(again.action) : undefined; } });
  }

  const all = live.current?.state ?? state;
  const card = step?.card;
  const n = adjust ?? card?.n ?? 0;
  const lotId = card?.code ? all.pallets?.find(p => p.c === card.code)?.r[0]?.[0] : undefined;
  const product = lotId ? all.products.find(p => p.id === all.lots.find(l => l.id === lotId)?.productId) : undefined;
  const layer = palletRule(product ?? {}).perLayer;
  const tooFew = adjust !== null ? cartonsOk(adjust, Number.MAX_SAFE_INTEGER) : undefined;
  const dopo = step?.dopo ?? CELLA.readPalletOrSheet;
  const warn = (card as { warn?: string } | undefined)?.warn;
  // Il passo del FERMO: con il gesto aperto il foglio PEDANA NUOVA; al carico la pedana giusta (mai quella appena letta,
  // lib/pallets-load.ts proposalOf), oppure «chiama l'ufficio».
  const fermoStep = step?.dopo || CELLA.callOffice;
  const fermoTitle = card?.title.replace(/^FERMO:\s*/, '') ?? '';
  const orderName = order.current ? all.orders.find(o => o.id === order.current)?.customer : undefined;

  return <main id="contenuto" className="page-content pedane-cella" tabIndex={-1} aria-labelledby="pedane-cella-title">
    <div className="page-heading"><div><h1 id="pedane-cella-title">{PEDANE.cellTitle}</h1>
      {loaded && on && <><p className="cella-step">{orderName ? CELLA.order(orderName) : PEDANE.read}</p>
        <p className="cella-dopo" data-testid="cella-dopo">{PEDANE.nextText(dopo)}</p></>}
    </div></div>
    {loaded && !on && <section className="panel" role="status"><div className="panel-body"><p style={{ fontSize: 40, margin: 0 }}>{PEDANE.off}</p><p className="form-help">{PEDANE.cellOffHelp}</p></div></section>}
    {loaded && on && <>
      {(info.halt || info.stuck || info.notAccepted) && <section className="cella-card" data-kind="fermo" data-bip={3} role="alert" data-testid="cella-ferma">
        <p className="cella-title" data-testid="cella-ferma-testo">{info.halt === 'login' ? CODA.login : info.halt === 'outdated' ? CODA.outdated : info.stuck ? CODA.stuck : CODA.notAccepted}</p>
        {info.waiting > 0 && <p className="cella-sub" data-testid="cella-ferma-non-salvate">{CODA.notSaved(info.waiting)}</p>}
        {/* Prima di chiedere la ricarica: le letture che non sono nella memoria dell'iPad si perderebbero (U1). */}
        {lost > 0 && (info.halt || info.stuck) && <p className="cella-title" data-testid="cella-ferma-perse">{CODA.lostOnReload(lost)}</p>}
        <div className="cella-keys cella-keys-neutral">{info.halt || info.stuck
          ? <button type="button" className="cella-big neutral" onClick={() => window.location.reload()}>{CODA.reload}</button>
          : <button type="button" className="cella-big neutral" onClick={() => queue.current?.wake()}>{CODA.retry}</button>}</div>
      </section>}
      {showDiskFull({ diskFull, ...info }) && <section className="cella-card" data-kind="fermo" role="alert" data-testid="cella-memoria-piena">
        <p className="cella-title">{CODA.diskFull}</p>
        {lost > 0 && <p className="cella-sub">{CODA.lostOnReload(lost)}</p>}
      </section>}
      {!started && !step && <button type="button" className="cella-start" onClick={start}>{PEDANE.tapToStart}</button>}
      {step && card && <section className="cella-card" data-bip={step.bip} data-kind={card.kind} data-warn={card.warn ? '1' : undefined} role="status" aria-live="assertive" data-testid="cella-card">
        {card.kind === 'pedana' ? <>
          <p className="cella-number" data-testid="cella-numero">{n}</p>
          <p className="cella-sub">{PEDANE.cartons(n)}{card.place ? ` · ${PEDANE.placeOf(card.place)}` : ''} · {card.code}</p>
          {tooFew && <p className="cella-sub">{tooFew}</p>}
          {warn && <p className="cella-warn" role="status" data-testid="cella-avviso">{warn}</p>}
          {choice && <><p className="cella-sub">{choice.ask}</p><div className="cella-keys">
            {choice.lots.map(l => <button type="button" key={l.id} className="cella-small" onClick={() => fixWith(l.id)}>{l.label}</button>)}
            <button type="button" className="cella-small" onClick={() => fixWith(undefined)}>{SPOSTA.dontKnow}</button>
          </div></>}
          <div className="cella-keys">
            <button type="button" className="cella-big ok" onClick={closeOk}>{PEDANE.ok}</button>
            {adjust === null && <button type="button" className="cella-big warn" onClick={() => setAdjust(card.n ?? 0)}>{PEDANE.notSo}</button>}
          </div>
          {adjust !== null && <div className="cella-keys">
            <button type="button" className="cella-small" onClick={() => setAdjust(card.n ?? 0)}>{PEDANE.all}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(Math.max(0, n - layer))}>{`-${layer}`}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(n + layer)}>{`+${layer}`}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(Math.max(0, n - 1))}>-1</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(n + 1)}>+1</button>
          </div>}
        </> : card.kind === 'fermo' ? <>
          {/* FERMO (D8, D9): fondo rosso pieno, la parola grande, una riga con il motivo e il passo giusto. */}
          <p className="cella-fermo-word" data-testid="cella-fermo">{PEDANE.stop}</p>
          <p className="cella-title" data-testid="cella-titolo">{fermoTitle}</p>
          {/* Una frase sola: se il passo dice già quello che dice il titolo («Nessuna pedana giusta in cella: chiama l’ufficio») non si ripete. */}
          {fermoStep !== fermoTitle && <p className="cella-sub" data-testid="cella-fermo-passo">{fermoStep}</p>}
          {card.place && order.current && card.code && <div className="cella-keys cella-keys-neutral"><button type="button" className="cella-big neutral" onClick={() => notFound(card.code!)}>{PEDANE.notFound}</button></div>}
        </> : <>
          <p className="cella-title" data-testid="cella-titolo">{card.title}</p>
          {card.kind !== 'vai' && card.why && card.code && card.place && <p className="cella-sub">{PEDANE.goTo(card.place, card.code)}</p>}
          {card.kind === 'vai' && card.code && <div className="cella-keys"><button type="button" className="cella-big warn" onClick={() => notFound(card.code!)}>{PEDANE.notFound}</button></div>}
        </>}
        {lastGesture.current && canUndo(lastAction.current, new Date().toISOString()) && <button type="button" className="cella-undo" onClick={undoLast}>{PEDANE.undoLast}</button>}
      </section>}
      <input ref={field} className="cella-strip" aria-label={PEDANE.tapToRead} placeholder={PEDANE.tapToRead} inputMode="none" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" value="" onChange={() => undefined} onFocus={() => setStarted(true)} />
      {oldS !== undefined && <p className="cella-sub" data-testid="cella-dati-vecchi">{CODA.oldData(oldS)}</p>}
      <p className="cella-queue" data-offline={info.offline} data-testid="cella-coda">{queueLine({ ready: queueReady, offline: info.offline, waiting: info.waiting, others, inFlight: info.inFlight })}</p>
    </>}
  </main>;
}
