'use client';
/**
 * Magazzino dal vivo (pedane P11, 15/12/2026; architetto.md v3.1, «Magazzino dal vivo (P11)», passo 5b del percorso).
 * Una pagina dell'ufficio in sola lettura: FERMO in corso in cima (con il rimedio scritto e «Cambia il lotto»), ordini in
 * carico, una riga per ogni scansione (anche a metà gesto), pedane per posto, pedane da sistemare. La pagina non salva
 * niente: nessuna chiamata POST, i tasti aprono pagine che esistono già.
 *
 * Aggiornamento come useLiveCount: una lettura alla volta di /api/workspace/magazzino-vivo, ogni 3 s se nell'ultimo quarto
 * d'ora c'è stata una lettura, altrimenti ogni 10 s (liveDelay, VIVO_RITMO in lib/pallets-live.ts), contando con l'ora
 * del server (serverTime), non con l'orologio del PC; nessuna a pagina
 * nascosta, una subito al ritorno. Lo stato si rilegge (onReload, ?leggero=1) solo quando la versione cambia, al massimo
 * ogni 5 s. Un bip a ogni FERMO nuovo (risposta di Teo, giro 5). Prove: tests/pallets-live.test.ts,
 * tests/magazzino-vivo-api.test.ts, tests/ui/magazzino-vivo.mjs.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import './magazzino-vivo.css';
import { jsonWithin, request } from '../lib/client-api';
import { palletsOn, type PalletRead } from '../lib/pallets';
import { addRows, codeText, fermoRemedy, liveDelay, liveModel, M0_ALTO, minutesSince, orderLine, palletsByPlace, readLot, serverSkew, VIVO, VIVO_RITMO, type LiveRead, type LiveRow } from '../lib/pallets-live';
import { palletIssues, splitIssues, type Issue } from '../lib/pallets-issues';
import { PEDANE } from '../lib/pedane-parole';
import type { State } from '../lib/domain';

const TIMEOUT_MS = 8_000;
const time = (at: string, seconds = false) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), timeZone: 'Europe/Rome' }).format(new Date(at));
const outcome: Record<PalletRead['esito'], string> = { ok: PEDANE.right, att: PEDANE.notThat, fermo: PEDANE.stop };

/** Un bip breve (Web Audio): se il browser non lo permette, resta la riga rossa. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.frequency.value = 880; gain.gain.value = 0.15; osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.2); osc.onended = () => { void ctx.close(); };
  } catch { /* niente suono: la riga rossa basta */ }
}

type Props = {
  state: State;
  today: string;
  /** Versione dello stato che la pagina ha adesso (per capire quando rileggerlo). */
  version: number;
  /** Rilegge lo stato (?leggero=1). */
  onReload: () => Promise<unknown> | void;
  /** «Cambia il lotto»: apre l'ordine (openOrderOf). */
  onOpenOrder: (orderId: string) => void;
  /** «Conferma del carico»: apre la conferma (open('prepare', id)). */
  onConfirm: (orderId: string) => void;
  /** Verso Magazzino (pedane da sistemare). */
  onMagazzino: () => void;
};

export default function MagazzinoVivo({ state, today, version, onReload, onOpenOrder, onConfirm, onMagazzino }: Props) {
  const on = palletsOn(state);
  const [reads, setReads] = useState<LiveRead[]>([]);
  const [dataAt, setDataAt] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const versionRef = useRef(version); versionRef.current = version;
  const reloadRef = useRef(onReload); reloadRef.current = onReload;
  const readsRef = useRef(reads); readsRef.current = reads;
  /** Scarto fra l'orologio del server e quello del PC (serverSkew): ritmo e minuti dei FERMO contano con l'ora del server. */
  const skewRef = useRef(0);

  useEffect(() => {
    if (!on) return;
    let stopped = false; let timer: ReturnType<typeof setTimeout> | undefined;
    let flying = false; let dopo: string | null = null; let lastState = 0; let fails = 0;
    const visible = () => document.visibilityState === 'visible';
    const delay = () => liveDelay(readsRef.current, Date.now() + skewRef.current, M0_ALTO);
    const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(tick, ms); };
    function tick() { if (visible()) void read(); else wait(delay()); }
    async function read() {
      if (stopped || flying) return;
      clearTimeout(timer); flying = true;
      const started = performance.now(); let full = false;
      try {
        const res = await request('/api/workspace/magazzino-vivo' + (dopo ? '?dopo=' + encodeURIComponent(dopo) : ''), {}, TIMEOUT_MS);
        const body = await jsonWithin(res, started + TIMEOUT_MS - performance.now(), TIMEOUT_MS) as { serverTime?: unknown; version?: unknown; letture?: unknown; dopo?: unknown } | null;
        if (!res.ok || !body || typeof body.serverTime !== 'string' || !Array.isArray(body.letture) || typeof body.dopo !== 'string') throw new Error('risposta');
        if (stopped) return;
        const rows = body.letture as LiveRow[];
        skewRef.current = serverSkew(body.serverTime, Date.now());
        dopo = body.dopo; fails = 0; full = rows.length >= VIVO_RITMO.page;
        if (rows.length) { const next = addRows(readsRef.current, rows); readsRef.current = next; setReads(next); }
        setDataAt(body.serverTime); setFailures(0); setNow(Date.now());
        const rhythm = M0_ALTO ? VIVO_RITMO.alto : VIVO_RITMO.normale;
        // Revisione #89: con un modulo aperto (.modal) lo stato non si rilegge, come la rilettura dei 15 s della pagina;
        // alla chiusura la lettura dopo vede ancora la versione nuova e rilegge (tests/ui/magazzino-vivo.mjs).
        if (typeof body.version === 'number' && body.version !== versionRef.current && Date.now() - lastState >= rhythm.state && !document.querySelector('.modal')) { lastState = Date.now(); void reloadRef.current(); }
      } catch {
        // Errore, tempo scaduto o rete persa: restano i dati dell'ultima lettura riuscita.
        if (stopped) return;
        fails++; setFailures(fails);
      } finally {
        flying = false;
        // Pagina piena (100): il resto subito; altrimenti il ritmo normale.
        if (!stopped) wait(full ? 0 : delay());
      }
    }
    const back = () => { if (visible() && !flying) void read(); };
    document.addEventListener('visibilitychange', back);
    void read();
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [on]);

  // I minuti dei FERMO vanno avanti anche senza letture nuove.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const live = useMemo(() => liveModel(state, reads, today), [state, reads, today]);
  const places = useMemo(() => on ? palletsByPlace(state) : [], [state, on]);
  const issues = useMemo(() => { try { return on ? splitIssues(palletIssues(state, today)) : { toFix: [], mixed: [] }; } catch { return { toFix: [], mixed: [] }; } }, [state, today, on]);

  // Un bip a ogni FERMO nuovo, non per quelli che c'erano già all'apertura della pagina.
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!dataAt) return;
    const ids = live.fermi.map(f => (f as LiveRead).id ?? f.at + f.code);
    if (heard.current === null) { heard.current = new Set(ids); return; }
    let fresh = false;
    for (const id of ids) if (!heard.current.has(id)) { heard.current.add(id); fresh = true; }
    if (fresh) beep();
  }, [live.fermi, dataAt]);

  if (!on) return <section className="panel" data-testid="vivo-spento"><div className="panel-body"><h2>{PEDANE.off}</h2><p>{VIVO.offNote}</p></div></section>;

  const orderName = (id?: string) => id ? state.orders.find(o => o.id === id)?.customer ?? id.slice(0, 8) : '';
  const late = failures >= VIVO_RITMO.failAfter;
  const issueList = (title: string, items: Issue[], testId: string) => <section data-testid={testId}>
    <h2>{title} ({items.length})</h2>
    {items.length ? <ul className="vivo-remedy">{items.slice(0, 5).map((i, n) => <li key={i.kind + i.code + n}>{i.text}{i.remedy ? ` · ${i.remedy}` : ''}</li>)}</ul> : null}
    {items.length > 5 && <p className="vivo-empty">{VIVO.more(items.length - 5)}</p>}
    {items.length > 0 && <button type="button" className="button secondary small" onClick={onMagazzino}>{VIVO.toMagazzino}</button>}
  </section>;

  const openStops = new Set(live.fermi.map(f => (f as LiveRead).id));
  const readCard = (r: LiveRead) => <div key={r.id} className="vivo-read-m" data-esito={r.esito}>
    <div>{time(r.at, true)} · {codeText(r.code)}{r.l ? ` → ${r.l}` : ''}{r.n ? ` · ${PEDANE.cartons(r.n)}` : ''}</div>
    <div><span className="vivo-tag" data-esito={r.esito}>{outcome[r.esito]}</span>{r.esito === 'fermo' && !openStops.has(r.id) ? ` ${VIVO.solved}` : ''}{r.why ? ` ${r.why}` : ''}{(r.fatto ?? []).map(f => ` · ${VIVO.done(f.text)}`).join('')}</div>
  </div>;
  return <div className="vivo" data-testid="magazzino-vivo">
    <section className={live.fermi.length ? 'vivo-fermo' : ''} data-testid="vivo-fermi" role={live.fermi.length ? 'alert' : undefined}>
      <h2>{PEDANE.stopNow} ({live.fermi.length})</h2>
      {live.fermi.length === 0 && <p className="vivo-empty">{VIVO.noStop}</p>}
      {live.fermi.map(f => <div className="vivo-fermo-item" key={(f as LiveRead).id ?? f.at + f.code} data-code={f.code}>
        <div className="vivo-fermo-head"><span className="vivo-tag" data-esito="fermo">{PEDANE.stop}</span> {time(f.at)} · {VIVO.since(minutesSince(f.at, now + skewRef.current))}{f.o ? ` · ${VIVO.order(orderName(f.o))}` : ''}</div>
        <div>{codeText(f.code)}{f.why ? ` · ${f.why}` : ''}{f.dopo ? ` · ${PEDANE.nextText(f.dopo)}` : ''}</div>
        <ul className="vivo-remedy">{fermoRemedy(state, f, today).map(t => <li key={t}>{t}</li>)}</ul>
        {f.o && <div><button type="button" className="button primary small" onClick={() => onOpenOrder(f.o!)}>{PEDANE.changeLot}</button></div>}
      </div>)}
    </section>

    <section data-testid="vivo-ordini">
      <h2>{VIVO.loading}</h2>
      {live.ordini.length === 0 && <p className="vivo-empty">{VIVO.noLoading}</p>}
      <div className="vivo-orders">{live.ordini.map(o => { const line = orderLine(state, o.orderId, today); return <div className="vivo-order" key={o.orderId} data-order={o.orderId}>
        <div>{VIVO.order(line.name)} · {VIVO.ofDue(o.letti, o.dovuti)}{line.truck !== undefined ? ` · ${VIVO.truck(line.truck)}` : ''}</div>
        <div className="vivo-bar" role="progressbar" aria-valuemin={0} aria-valuemax={o.dovuti} aria-valuenow={o.letti} aria-label={VIVO.ofDue(o.letti, o.dovuti)}><span style={{ width: `${o.dovuti ? Math.min(100, Math.round(o.letti / o.dovuti * 100)) : 0}%` }}/></div>
        <div>{line.done ? PEDANE.orderDone : PEDANE.nextText(line.next)}</div>
        {line.done && <div><button type="button" className="button primary small" onClick={() => onConfirm(o.orderId)}>{PEDANE.confirmLoad}</button></div>}
      </div>; })}</div>
    </section>

    <section data-testid="vivo-letture">
      <h2>{VIVO.reads} ({live.letture.length})</h2>
      {live.letture.length === 0 ? <p className="vivo-empty">{VIVO.noReads}</p> : <table className="vivo-reads">
        <thead><tr><th>{VIVO.colTime}</th><th>{VIVO.colWho}</th><th>{VIVO.colCode}</th><th>{VIVO.colPlace}</th><th>{VIVO.colLot}</th><th>{VIVO.colCartons}</th><th>{VIVO.colOutcome}</th></tr></thead>
        <tbody>{live.letture.map(r => { const lr = r as LiveRead; return [
          <tr key={lr.id} data-esito={r.esito} data-code={r.code}>
            <td>{time(r.at, true)}</td><td>{lr.chi ?? ''}</td><td>{codeText(r.code)}</td><td>{r.l ?? ''}</td><td>{readLot(state, r)}</td><td>{r.n ?? ''}</td>
            <td><span className="vivo-tag" data-esito={r.esito}>{outcome[r.esito]}</span>{r.esito === 'fermo' && !openStops.has(lr.id) ? ` ${VIVO.solved}` : ''}{r.why ? ` ${r.why}` : ''}</td>
          </tr>,
          ...(lr.fatto ?? []).map(f => <tr key={f.id} className="vivo-done" data-esito={r.esito}><td/><td colSpan={6}>{VIVO.done(f.text)}</td></tr>),
        ]; })}</tbody>
      </table>}
      {/* Telefono (sotto 640 px): una scheda per lettura su due righe, fondo colorato su tutta la riga, le giuste insieme e chiuse. */}
      {live.letture.length > 0 && <div className="vivo-reads-m" data-testid="vivo-letture-telefono">
        {live.letture.filter(r => r.esito !== 'ok').map(r => readCard(r as LiveRead))}
        {live.letture.some(r => r.esito === 'ok') && <details><summary>{VIVO.okGroup(live.letture.filter(r => r.esito === 'ok').length)}</summary>{live.letture.filter(r => r.esito === 'ok').map(r => readCard(r as LiveRead))}</details>}
      </div>}
    </section>

    <section data-testid="vivo-posti">
      <h2>{VIVO.byPlace}</h2>
      {places.length === 0 ? <p className="vivo-empty">{VIVO.noPallets}</p> : <ul className="vivo-places">{places.map(g => <li key={g.place || '-'}>
        <div>{g.place ? PEDANE.placeOf(g.place) : VIVO.noPlace}</div>
        {g.pallets.map(p => <div key={p.code} className="vivo-pallet" data-mixed={p.mixed} data-blocked={p.blocked}>{codeText(p.code)} · {p.text}{p.mixed ? ` · ${PEDANE.mixed}` : ''}</div>)}
      </li>)}</ul>}
    </section>

    {issueList(PEDANE.toFix, issues.toFix, 'vivo-sistemare')}
    {issueList(PEDANE.mixedToSplit, issues.mixed, 'vivo-miste')}

    <p className="vivo-foot" data-testid="vivo-dati" data-late={late} role="status">{dataAt ? (late ? PEDANE.cannotUpdate(time(dataAt)) : PEDANE.dataOf(time(dataAt, true))) : (late ? PEDANE.cannotUpdate('—') : '…')}</p>
  </div>;
}
