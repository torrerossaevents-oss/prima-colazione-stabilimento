"use client";
/**
 * Pagina Cella dell'iPad (P4, 15/12/2026): pistola, scheda e coda dei salvataggi. Una sola pagina, senza menu (#cella).
 * A interruttore spento dice «Pedane spente» e niente altro. Ogni scritta viene da lib/pedane-parole.ts.
 *
 * Pistola: scrive come una tastiera e chiude con Invio. Si legge con il fuoco sul campo (inputMode none: nessuna tastiera
 * di sistema) e anche senza fuoco (tasti in fila a meno di 50 ms fino a Invio). Ogni scansione passa da nextStep (unico
 * punto dell'ordine delle letture) ed entra subito nella coda: un salvataggio alla volta, in ordine, anche a rete persa.
 * La coda resta anche nella memoria dell'iPad (queueStore): se la pagina si ricarica senza rete, le letture ripartono
 * alla riapertura con gli stessi requestId (collaudo P4, difetto 1; prova tests/ui/pedane-cella.mjs, passo 5b).
 * Bip con Web Audio: 1 verde, 2 arancione, 3 rosso FERMO.
 */
import { useEffect, useRef, useState } from 'react';
import './pedane-cella.css';
import { palletsOn, type PalletAction, type PalletRead } from '../lib/pallets';
import { nextStep, cartonsOk, queueStore, QUEUE_ALIVE_MS, SaveQueue, type QueueDisk, type SendResult, type Step } from '../lib/pallets-read';
import { notFoundStep } from '../lib/pallets-load';
import { fixChoice, SPOSTA } from '../lib/pallets-move';
import { palletRule } from '../lib/pallet-plan';
import { CELLA, PEDANE } from '../lib/pedane-parole';
import { request } from '../lib/client-api';
import { APP_VERSION } from '../lib/app-version';
import type { State } from '../lib/domain';

/** Tasti della pistola senza fuoco: oltre questo intervallo la fila ricomincia (architetto.md, «Pistola sull'iPad»). */
const KEY_GAP_MS = 50;
type Live = { state: State; version: number };
type Spy = { bips: number[]; scans: string[] };
/** Questa scheda del browser: resta uguale se la pagina si ricarica (sessionStorage), così ritrova la sua coda. */
function tabId(): string {
  try {
    const k = 'pedane-cella-scheda';
    return sessionStorage.getItem(k) ?? (sessionStorage.setItem(k, crypto.randomUUID()), sessionStorage.getItem(k) ?? 'una');
  } catch { return 'una'; }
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

export default function PedaneCella({ state, loaded }: { state: State; loaded: boolean }) {
  const on = palletsOn(state);
  const live = useRef<Live | null>(null);
  const gesture = useRef<PalletRead[]>([]);
  const order = useRef<string | undefined>(undefined);
  const audio = useRef<AudioContext | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const buffer = useRef({ text: '', at: 0 });
  const queue = useRef<SaveQueue | null>(null);
  const lastAction = useRef<string | undefined>(undefined);
  const [step, setStep] = useState<Step | null>(null);
  const [started, setStarted] = useState(false);
  const [adjust, setAdjust] = useState<number | null>(null);
  const [choice, setChoice] = useState<{ ask: string; lots: { id: string; label: string }[] } | null>(null);
  const [info, setInfo] = useState({ waiting: 0, offline: false });

  // Stato e versione propri della pagina: la coda salva sulla versione più nuova che conosce.
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const fetchLive = async () => {
      try {
        const res = await request('/api/workspace?leggero=1');
        const data = await res.json() as { state?: State; version?: number };
        if (!stop && data.state && Number.isSafeInteger(data.version)) live.current = { state: data.state, version: data.version! };
      } catch { /* la coda riprova da sola */ }
    };
    // Pagina aperta senza rete: lo stato si rilegge al primo invio, altrimenti la coda non partirebbe mai.
    let ready = fetchLive();
    const send = async (action: PalletAction, requestId: string): Promise<SendResult> => {
      if (!live.current) await ready;
      if (!live.current) { ready = fetchLive(); await ready; }
      if (!live.current) return { ok: false, status: 0 };
      const res = await request('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: live.current.version, requestId, appVersion: APP_VERSION }) }, 20_000);
      let data: { state?: State; version?: number; error?: string } = {};
      try { data = await res.json(); } catch { return { ok: false, status: res.status >= 500 ? res.status : 0 }; }
      if (data.state && Number.isSafeInteger(data.version)) live.current = { state: data.state, version: data.version! };
      return res.ok ? { ok: true, state: data.state } : { ok: false, status: res.status, state: data.state, error: data.error };
    };
    const store = queueStore(disk(), tabId());
    const q = new SaveQueue(send, () => crypto.randomUUID(), {
      onSave: snap => store.save(snap),
      onChange: i => setInfo({ waiting: i.waiting, offline: i.offline }),
      onConflict: () => { gesture.current = []; beep(audio.current, 2); setStep(s => ({ card: { kind: 'vuota', title: CELLA.changed }, bip: 2, dopo: s?.dopo ?? CELLA.readPallet, reads: [] })); },
      onError: why => { beep(audio.current, 2); setStep(s => ({ card: { kind: 'vuota', title: CELLA.saveError(why) }, bip: 2, dopo: s?.dopo ?? CELLA.readPallet, reads: [] })); },
    });
    queue.current = q;
    const saved = store.load();
    if (saved) q.restore(saved);
    // Con letture in attesa la scheda dice «sono ancora aperta», così un'altra scheda non prende la sua coda.
    const alive = setInterval(() => { if (q.waiting) store.save(q.snapshot()); }, QUEUE_ALIVE_MS);
    const wake = () => q.wake();
    window.addEventListener('online', wake);
    return () => { stop = true; q.stop(); clearInterval(alive); window.removeEventListener('online', wake); };
  }, [on]);

  function scan(raw: string) {
    const code = raw.trim();
    if (!code) return;
    spy().scans.push(code);
    const current = live.current?.state ?? state;
    const now = new Date().toISOString();
    const read: PalletRead = { at: now, code, esito: 'ok' };
    const before = gesture.current; const beforeOrder = order.current;
    const next = nextStep(current, [...before, read], { now, orderId: beforeOrder });
    gesture.current = next.reads; order.current = next.order;
    setAdjust(null); setStep(next); beep(audio.current, next.bip);
    if (next.read) queue.current?.push({ kind: 'read', read: next.read });
    if (next.action) {
      lastAction.current = now;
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
  function closeOk() {
    // OK sulla scheda: il numero è giusto, il gesto si chiude (la lettura è già nello storico). Correzione 2 (difetti 3
    // e 9): con «Non è così» e un numero diverso parte pallet.fix (con il lotto se la pedana è mista); dopo Sposta cartoni
    // l'OK conferma la pedana (pallet.confirm). Prima l'OK buttava il numero e dava il bip verde.
    const cur = live.current?.state ?? state;
    const code = step?.card.code;
    const shown = step?.card.n ?? 0;
    // Dopo Sposta cartoni o un Carica verso una PEDANA NUOVA il numero della pedana è «da confermare» (ok: false).
    const confirms = step?.action?.type === 'pallet.move' || (step?.action?.type === 'pallet.load' && !!(step.action as { to?: string }).to);
    if (code && adjust !== null && adjust !== shown && !confirms) {
      const ask = fixChoice(cur, code, adjust);
      if (ask && !choice) { setChoice(ask); beep(audio.current, 2); return; }
      queue.current?.push({ kind: 'action', action: { type: 'pallet.fix', code, n: adjust } as unknown as PalletAction });
    } else if (code && confirms) {
      queue.current?.push({ kind: 'action', action: { type: 'pallet.confirm', code } as unknown as PalletAction });
    }
    setChoice(null);
    gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => s && { card: { kind: 'vuota', title: PEDANE.ok }, bip: 1, dopo: order.current ? s.dopo : CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) });
  }
  /** Lotto scelto (o «Non so») dopo «Non è così» su una pedana mista. */
  function fixWith(lot: string | undefined) {
    const code = step?.card.code;
    if (!code || adjust === null) return;
    queue.current?.push({ kind: 'action', action: { type: 'pallet.fix', code, n: adjust, ...(lot ? { lot } : { unknown: true }) } as unknown as PalletAction });
    setChoice(null); gesture.current = []; setAdjust(null); beep(audio.current, 1);
    setStep(s => s && { card: { kind: 'vuota', title: PEDANE.ok }, bip: 1, dopo: order.current ? s.dopo : CELLA.readPalletOrSheet, reads: [], ...(order.current ? { order: order.current } : {}) });
  }
  function notFound(code: string) {
    const now = new Date().toISOString();
    const orderId = order.current;
    const read: PalletRead = { at: now, code, esito: 'att', why: PEDANE.notFound };
    if (!orderId) { queue.current?.push({ kind: 'read', read }); beep(audio.current, 2); return; }
    // «Non la trovo» nel carico guidato (G10): la pedana va «da cercare» e la scheda propone la successiva; nessuna = FERMO.
    const plan = (st: State) => notFoundStep(st, orderId, code, now.slice(0, 10));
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
  const orderName = order.current ? all.orders.find(o => o.id === order.current)?.customer : undefined;

  return <main id="contenuto" className="page-content pedane-cella" tabIndex={-1} aria-labelledby="pedane-cella-title">
    <div className="page-heading"><div><h1 id="pedane-cella-title">{PEDANE.cellTitle}</h1>
      {loaded && on && <><p className="cella-step">{orderName ? CELLA.order(orderName) : PEDANE.read}</p>
        <p className="cella-dopo" data-testid="cella-dopo">{PEDANE.nextText(dopo)}</p></>}
    </div></div>
    {loaded && !on && <section className="panel" role="status"><div className="panel-body"><p style={{ fontSize: 40, margin: 0 }}>{PEDANE.off}</p><p className="form-help">{PEDANE.cellOffHelp}</p></div></section>}
    {loaded && on && <>
      {!started && !step && <button type="button" className="cella-start" onClick={start}>{PEDANE.tapToStart}</button>}
      {step && card && <section className="cella-card" data-bip={step.bip} data-kind={card.kind} data-warn={card.warn ? '1' : undefined} role="status" aria-live="assertive" data-testid="cella-card">
        {card.kind === 'pedana' ? <>
          <p className="cella-number" data-testid="cella-numero">{n}</p>
          <p className="cella-sub">{PEDANE.cartons(n)}{card.place ? ` · ${PEDANE.placeOf(card.place)}` : ''} · {card.code}</p>
          {tooFew && <p className="cella-sub">{tooFew}</p>}
          {card.warn && <p className="cella-warn" data-testid="cella-giallo">{card.warn}</p>}
          {choice && <><p className="cella-sub">{choice.ask}</p><div className="cella-keys">
            {choice.lots.map(l => <button type="button" key={l.id} className="cella-small" onClick={() => fixWith(l.id)}>{l.label}</button>)}
            <button type="button" className="cella-small" onClick={() => fixWith(undefined)}>{SPOSTA.dontKnow}</button>
          </div></>}
          <div className="cella-keys">
            <button type="button" className="cella-big ok" onClick={closeOk}>{PEDANE.ok}</button>
            {adjust === null && step.action?.type !== 'pallet.move' && step.action?.type !== 'pallet.load' && <button type="button" className="cella-big warn" onClick={() => setAdjust(card.n ?? 0)}>{PEDANE.notSo}</button>}
          </div>
          {adjust !== null && <div className="cella-keys">
            <button type="button" className="cella-small" onClick={() => setAdjust(card.n ?? 0)}>{PEDANE.all}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(Math.max(0, n - layer))}>{`-${layer}`}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(n + layer)}>{`+${layer}`}</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(Math.max(0, n - 1))}>-1</button>
            <button type="button" className="cella-small" onClick={() => setAdjust(n + 1)}>+1</button>
          </div>}
        </> : <>
          <p className="cella-title" data-testid="cella-titolo">{card.title}</p>
          {card.kind !== 'vai' && card.why && card.code && card.place && <p className="cella-sub">{PEDANE.goTo(card.place, card.code)}</p>}
          {(card.kind === 'vai' || (card.kind === 'fermo' && card.place && order.current)) && card.code && <div className="cella-keys"><button type="button" className="cella-big warn" onClick={() => notFound(card.code!)}>{PEDANE.notFound}</button></div>}
        </>}
      </section>}
      <input ref={field} className="cella-strip" aria-label={PEDANE.tapToRead} placeholder={PEDANE.tapToRead} inputMode="none" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" value="" onChange={() => undefined} onFocus={() => setStarted(true)} />
      <p className="cella-queue" data-offline={info.offline} data-testid="cella-coda">{info.offline ? CELLA.queueOffline(info.waiting) : info.waiting ? CELLA.queueWaiting(info.waiting) : CELLA.queueSent}</p>
    </>}
  </main>;
}
