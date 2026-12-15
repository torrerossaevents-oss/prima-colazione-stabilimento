'use client';
/**
 * Scheda per TeamSystem a sezioni (richiesta di Teo del 14/12/2026: «mi metti tutti i dati che li servono a teamsystem…
 * cosi quando lo compilo ina tutto correttamente»). Sezioni e campi vengono solo da schedaSezioni (lib/ts-scheda.ts),
 * cioè dall'elenco unico TS_SCHEDA: per cambiare l'ordine a schermo si sposta la riga là.
 * - 'copia': il valore del gestionale con «Copia»;
 * - 'controlla': sfondo grigio e il nostro valore per confronto (TeamSystem lo riempie dal codice cliente), spiegato una
 *   volta sola nel titolo della sezione;
 * - 'fisso': il valore che TeamSystem mette già (Sez. 0, Num. 0, Dep. 0, C.t. 1), da guardare e basta, senza «Copia»;
 * - 'teamsystem': solo l'aiuto, mai un valore del gestionale; pagamento, banca, listino… in una riga sola;
 * - nelle righe il Prezzo è 'controlla' (PR H, G4): il prezzo atteso del gestionale si legge accanto a quello di
 *   TeamSystem e non ha «Copia»; senza prezzi (laboratorio) la cella dice «da TeamSystem»; la cella si costruisce dalle
 *   parti di SchedaRiga.prezzo (rowPriceParts), mai dividendo il testo: «sconti di listino 10 + 5 %» resta intero;
 * - 'lascia': in breve, sotto «Non serve toccarli».
 * Le mancanze (lib/ts-mancanze.ts) sono pulsanti che portano dove si sistemano; nessuna disattiva «Copia».
 */
import { Fragment, useEffect, useState } from 'react';
import { ArrowRight, Check, CircleAlert, ClipboardCopy } from 'lucide-react';
import type { BollaDraft } from '../lib/bolla';
import { SCONTI_DI_LISTINO, type PrezzoCella, type PrezzoParte } from '../lib/teamsystem-export';
import { copiaSezione, schedaSezioni, type SchedaCampo, type SchedaSezione } from '../lib/ts-scheda';
import type { Dove, Mancanza } from '../lib/ts-mancanze';
import { TS_PROPONE } from '../lib/ts-scheda-ordine';

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select(); const ok = document.execCommand('copy'); area.remove(); return ok;
  }
}

/** Pulsante «Copia»: «Copiato» per due secondi dopo il clic. */
export function CopyButton({ text, label, children = 'Copia', className = 'button ghost small ts-copy', iconOnly = false }: { text: string; label: string; children?: string; className?: string; iconOnly?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 2000); return () => clearTimeout(t); }, [done]);
  return <button type="button" className={className} aria-label={done ? `${label}: copiato` : `Copia ${label}`} disabled={!text} onClick={() => { void copyText(text).then(ok => setDone(ok)); }}>
    {done ? <Check size={15} aria-hidden="true"/> : <ClipboardCopy size={15} aria-hidden="true"/>}{done ? 'Copiato' : iconOnly ? null : children}
  </button>;
}

/** Testo della scritta «Ordine dei campi da confermare»: righe e piede non sono ancora stati visti nelle foto di TeamSystem. */
export const TS_DA_CONFERMARE_TEXT = 'Ordine dei campi da confermare';

/** Le mancanze: pulsanti che portano dove si sistemano (se la pagina sa aprirli), altrimenti un elenco. */
export function MancanzeList({ items, onFix, canFix, lead = 'Da sistemare. Intanto puoi copiare lo stesso.' }: { items: Mancanza[]; onFix?: (dove: Dove) => void; canFix?: (dove: Dove) => boolean; lead?: string }) {
  if (!items.length) return null;
  return <div className="ts-manca">
    <p className="ts-manca-lead"><CircleAlert size={17} aria-hidden="true"/>{lead}</p>
    <ul>{items.map(m => <li key={m.key}>{onFix && (canFix?.(m.dove) ?? true)
      ? <button type="button" className="ts-manca-item" onClick={() => onFix(m.dove)}><span>{m.testo}</span><ArrowRight size={15} aria-hidden="true"/></button>
      : <span className="ts-manca-text">{m.testo}</span>}</li>)}</ul>
  </div>;
}

/** La mancanza che spiega un valore vuoto della scheda (codice cliente, partita IVA, sede, destinazione), se c'è. */
function mancanzaDi(voce: string, mancanze: Mancanza[]): Mancanza | undefined {
  const campo = ({ codiceCliente: 'code', ragioneSociale: 'code', partitaIva: 'vatNumber', codiceFiscale: 'vatNumber', sede: 'legalAddress', destinazione: 'addresses' } as Record<string, string>)[voce];
  return campo ? mancanze.find(m => m.dove.kind === 'cliente' && m.dove.campo === campo) : undefined;
}

type Fix = { mancanze: Mancanza[]; onFix?: (dove: Dove) => void; canFix?: (dove: Dove) => boolean };

/**
 * Una riga della scheda (testata, dati aggiuntivi, riferimenti, piede). Nessun bollino ripetuto: lo sfondo grigio dice
 * «lo riempie TeamSystem», spiegato una volta nel titolo della sezione. Il giallo solo dove manca davvero qualcosa.
 */
function CampoRow({ c, prefix, proposta, fix }: { c: SchedaCampo; prefix: string; proposta: boolean; fix: Fix }) {
  const helpId = c.aiuto ? `${prefix}-${c.voce}-aiuto` : undefined;
  const key = c.voce === 'codiceCliente';
  const manca = c.valore ? undefined : mancanzaDi(c.voce, fix.mancanze);
  const canGo = manca && fix.onFix && (fix.canFix?.(manca.dove) ?? true);
  // «Copia» solo sui valori del gestionale: i campi che TeamSystem riempie o ha già (anagrafica, Sez., Num., Dep., C.t.)
  // si guardano e basta (osservatore, 14/12).
  const copy = c.fonte === 'copia' && c.valore;
  return <div className={`ts-row ts-row-${c.fonte}${key ? ' ts-row-key' : ''}`}>
    <div className="ts-row-name">
      <span className="ts-row-campo">{c.campo}</span>
      {c.parola !== c.campo && <span className="ts-row-parola">{c.parola}</span>}
    </div>
    <div className="ts-row-value">
      {c.fonte !== 'teamsystem' && <>
        {c.valore ? <span className="ts-val">{c.valore}</span>
          : canGo ? <button type="button" className="ts-tag ts-tag-warn ts-tag-fix" aria-label={`${manca.testo}: vai a sistemare`} onClick={() => fix.onFix!(manca.dove)}>non c’è · sistema<ArrowRight size={13} aria-hidden="true"/></button>
          : <span className={manca ? 'ts-tag ts-tag-warn' : 'ts-val ts-none'}>non c’è</span>}
        {proposta && <span className="ts-tag">proposta</span>}
      </>}
      {c.aiuto && <p id={helpId} className="ts-row-help">{c.aiuto}</p>}
    </div>
    <div className="ts-row-act">{copy ? <CopyButton text={c.valore} label={c.campo} className={key ? 'button secondary small ts-copy' : undefined}/> : null}</div>
  </div>;
}

/** Nome del campo dentro una frase: minuscolo, ma le sigle restano maiuscole («TMC», «IVA»). */
const labelOf = (campo: string) => campo === campo.toUpperCase() ? campo : campo.toLowerCase();

/** Testo sotto le righe quando il pronto è confermato: solo allora lotti e quantità sono quelli caricati. */
export const TS_RIGHE_CONFERMATE = 'Lotti e quantità sono quelli confermati dal magazzino con «Conferma il carico».';
/** Al posto di TS_RIGHE_CONFERMATE finché una riga spuntata «ha preso un altro lotto» non ha il cambio registrato (collaudo 14/12). */
export const TS_RIGHE_LOTTO_DA_CAMBIARE = 'Manca il lotto preso davvero: nelle righe segnate c’è ancora il lotto proposto, non quello caricato. Prima registra «Lotto preso diverso», poi copia.';

/** Righe: tabella sopra i 600 px, una piccola scheda per riga sotto (ogni cella porta il nome della colonna). */
function RigheTable({ s, daCambiare }: { s: SchedaSezione; daCambiare: Set<string> }) {
  // Aiuti sotto la tabella: quelli di TeamSystem e quelli dei valori da controllare (il prezzo atteso).
  const helps = s.campi.filter(c => (c.fonte === 'teamsystem' || c.fonte === 'controlla') && c.aiuto);
  const cols = s.campi.map((c, k) => [c, k] as const).filter(([c]) => c.fonte === 'copia').map(([, k]) => k);
  return <>
    <div className="table-scroll"><table className="data-table ts-rows">
      <thead><tr><th className="num">N.</th>{s.campi.map(c => <th key={c.voce} className={c.voce === 'quantita' ? 'num' : undefined}>{c.campo}</th>)}<th><span className="sr-only">Copia la riga</span></th></tr></thead>
      <tbody>{(s.righe ?? []).map((r, i) => <tr key={r.lotId} className={daCambiare.has(r.lotId) ? 'ts-row-dacambiare' : undefined}>
        <td className="num ts-col-n" data-label="Riga">{i + 1}</td>
        {s.campi.map((c, k) => { const v = r.valori[k]; return <td key={c.voce} className={`ts-col-${c.voce}${c.voce === 'quantita' ? ' num' : ''}`} data-label={c.campo}>
          {c.fonte === 'teamsystem' || (c.fonte === 'controlla' && !v)
            ? <span className="ts-auto-cell">da TeamSystem</span>
            : c.fonte === 'controlla'
            ? <span className="ts-cell ts-cell-controlla">{(c.voce === 'prezzo' ? r.prezzo : [{ testo: v }]).map((p: PrezzoCella, j) => <Fragment key={j}><span className="ts-price-part"><span className="ts-price-unit">{j ? '+ ' : ''}{p.testo}{p.sconti ? ',' : ''}</span>{p.sconti ? <> {SCONTI_DI_LISTINO} <span className="ts-price-sconti">{p.sconti}</span></> : null}</span>{p.segno ? <span className="ts-tag ts-tag-warn ts-price-check">{p.segno}</span> : null}</Fragment>)}</span>
            : <span className="ts-cell">{v || '—'}{c.voce !== 'descrizione' && r.copie[k] ? <CopyButton text={r.copie[k]} label={`${labelOf(c.campo)}, riga ${i + 1}`} className="ts-copy-icon" iconOnly/> : null}{c.voce === 'lotto' && daCambiare.has(r.lotId) ? <span className="ts-tag ts-tag-warn">da cambiare</span> : null}</span>}
        </td>; })}
        <td className="ts-col-copia"><CopyButton text={cols.map(k => r.copie[k]).join('\t')} label={`riga ${i + 1}`}>Copia la riga</CopyButton></td>
      </tr>)}</tbody>
    </table></div>
    {daCambiare.size > 0 && <p className="notice amber ts-rows-dacambiare" role="status"><CircleAlert size={17} aria-hidden="true"/>{TS_RIGHE_LOTTO_DA_CAMBIARE}</p>}
    <p className="ts-row-help ts-rows-help">{daCambiare.size > 0 ? '' : TS_RIGHE_CONFERMATE + ' '}Quantità: «Copia» prende solo il numero, nell’unità dell’articolo (CRT, pz, kg): in TeamSystem controlla che l’unità della riga sia la stessa.{helps.length > 0 ? ' ' + helps.map(c => `${c.campo}: ${c.aiuto}.`).join(' ') : ''}</p>
  </>;
}

/** Le righe di una parte della sezione: i campi uno sotto l'altro. */
function RowsList({ campi, s, prefix, fix }: { campi: SchedaCampo[]; s: SchedaSezione; prefix: string; fix: Fix }) {
  return <div className="ts-rows-list">{campi.map(c => <CampoRow key={c.voce} c={c} prefix={prefix} proposta={!s.daConfermare && c.posto === 'ipotesi'} fix={fix}/>)}</div>;
}

/**
 * Tutte le sezioni della scheda di una bozza, nell'ordine di TS_SCHEDA. Come nella maschera: la testata ha due riquadri
 * (a sinistra Cli e anagrafica, a destra data e numerazione; una colonna sotto i 900 px). I campi che TeamSystem riempie
 * dal codice cliente (pagamento, banca, listino…) stanno in una riga sola, da guardare e basta.
 */
export function SchedaView({ draft, idPrefix, prezzi, mancanze = [], onFix, canFix }: { draft: BollaDraft; idPrefix: string; prezzi?: PrezzoParte[][] } & Partial<Fix>) {
  const sezioni = schedaSezioni(draft, undefined, prezzi);
  const fix: Fix = { mancanze, onFix, canFix };
  const daCambiare = new Set(mancanze.flatMap(m => m.dove.kind === 'lottoPreso' ? [m.dove.lotId] : []));
  return <div className="ts-scheda">{sezioni.map(s => {
    const titleId = `${idPrefix}-${s.sezione}`;
    const auto = s.campi.filter(c => c.fonte === 'teamsystem' && c.aiuto === TS_PROPONE);
    const shown = s.campi.filter(c => c.fonte !== 'lascia' && !auto.includes(c));
    const lascia = s.campi.filter(c => c.fonte === 'lascia');
    const sinistra = shown.filter(c => !c.destra); const destra = shown.filter(c => c.destra);
    // Nelle righe il grigio è il prezzo atteso, spiegato sotto la tabella: il suggerimento sul codice cliente non vale.
    const grigi = s.sezione !== 'righe' && shown.some(c => c.fonte === 'controlla');
    const fissi = shown.filter(c => c.fonte === 'fisso').map(c => c.campo).join(', ').replace(/, ([^,]*)$/, ' e $1');
    const all = copiaSezione(s);
    return <section key={s.sezione} className="ts-sez" aria-labelledby={titleId} data-sezione={s.sezione}>
      <header className="ts-sez-head">
        <h3 id={titleId}>{s.titolo}</h3>
        {s.daConfermare && <span className="ts-sez-note">{TS_DA_CONFERMARE_TEXT}</span>}
        {/* Solo le righe si copiano tutte insieme (una riga per lotto, colonne separate da Tab): gli altri campi hanno il loro «Copia». */}
        {s.sezione === 'righe' && all && <CopyButton text={all} label="tutte le righe" className="button ghost small ts-sez-copy">Copia tutte le righe</CopyButton>}
        {(grigi || fissi) && <p className="ts-sez-hint">{[grigi && 'Le righe grigie le riempie TeamSystem dal codice cliente: controlla che corrispondano.', fissi && `${fissi} TeamSystem li mette già così.`].filter(Boolean).join(' ')}</p>}
      </header>
      {auto.length > 0 && <p className="ts-auto">Li riempie TeamSystem dal codice cliente, dai solo un’occhiata: {auto.map(c => c.campo).join(' · ')}</p>}
      {s.sezione === 'righe'
        ? <RigheTable s={s} daCambiare={daCambiare}/>
        : destra.length && sinistra.length
          ? <div className="ts-cols"><RowsList campi={sinistra} s={s} prefix={idPrefix} fix={fix}/><RowsList campi={destra} s={s} prefix={idPrefix} fix={fix}/></div>
          : <RowsList campi={shown} s={s} prefix={idPrefix} fix={fix}/>}
      {lascia.length > 0 && <p className="ts-lascia"><span>Non serve toccarli:</span> {lascia.map(c => c.campo).join(' · ')}</p>}
    </section>;
  })}</div>;
}
