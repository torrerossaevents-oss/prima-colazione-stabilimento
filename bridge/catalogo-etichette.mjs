/**
 * Sul PC del reparto: controllo a secco dei modelli ZPL e preparazione del catalogo da importare nel gestionale
 * (Configurazione → Modelli di etichetta). Non stampa e non contatta la Zebra.
 *
 *   node bridge/catalogo-etichette.mjs [cartella dei modelli]
 *
 * Legge nella cartella i file .zpl, mappa-prodotti-etichette.json ed elenco-etichette.json (preparati con E1),
 * controlla ogni modello con le stesse regole del ponte (core/zpl.mjs) e scrive catalogo-etichette.json nella
 * stessa cartella. Il catalogo contiene solo nomi, codici articolo, stato e impronte: mai il testo ZPL.
 * Un modello che il ponte non saprebbe comporre diventa «bloccata»: si stampa da ZebraDesigner.
 * A video solo conteggi e nomi dei file: i nomi possono contenere clienti, non vanno copiati fuori dal PC.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTemplate, splitBlocks, zplFileAccepted } from './core/zpl.mjs';

const RANK = { ok: 0, avviso: 1, bloccata: 2, manca: 3 };
// Testi che il gestionale rifiuta nei campi del catalogo (lib/domain.ts, cleanLabels): sostituiti, così una riga non blocca l'import.
const clean = text => String(text).replace(/[\^~\x00-\x1f]/g, '-');
const HEX64 = /^[0-9a-f]{64}$/;
const BAD_TEXT = /[\^~\x00-\x1f]/;
const PRINTABLE = ['ok', 'avviso'];
/** Impronta in minuscolo (PowerShell Get-FileHash la scrive in maiuscolo); null se non è un'impronta SHA-256. */
export const sha256Text = value => { const v = typeof value === 'string' ? value.trim().toLowerCase() : ''; return HEX64.test(v) ? v : null; };
/**
 * Stesse regole di cleanLabels (lib/domain.ts) su ogni voce, prima di scrivere il catalogo: una voce che il gestionale
 * rifiuterebbe diventa «bloccata» (o perde il dato sbagliato) con un avviso, così l'import non viene mai rifiutato tutto.
 * Un test in tests/label-catalog.test.ts fa passare il risultato da cleanLabels.
 */
export function fitEntry(entry, notes = []) {
  const e = { ...entry, warnings: [...(entry.warnings ?? [])] };
  const codes = [];
  for (const c of e.codes ?? []) { const v = String(c).trim(); if (v && v.length <= 80 && !BAD_TEXT.test(v)) codes.push(v); else notes.push(`Codice articolo non valido tolto dalla voce ${e.name}: ${JSON.stringify(String(c).slice(0, 90))}.`); }
  // Un codice tolto lascia quell'articolo senza etichetta: la voce passa ad «avviso», così compare in «Da controllare».
  if (codes.length !== (e.codes ?? []).length) { e.warnings.unshift('Un codice articolo non valido è stato tolto: controllare la mappa.'); if (e.status === 'ok') e.status = 'avviso'; }
  e.codes = [...new Set(codes)].slice(0, 20);
  for (const k of ['folder', 'name', 'title']) if (e[k] !== undefined) e[k] = String(e[k]).replace(/[\^~\x00-\x1f]/g, '-').trim().slice(0, k === 'title' ? 160 : 120);
  if (!e.name) e.name = 'Etichetta senza nome';
  if (!e.title) delete e.title;
  if (e.nlblSha256 !== undefined) { const v = sha256Text(e.nlblSha256); if (v) e.nlblSha256 = v; else { delete e.nlblSha256; e.warnings.push('Impronta del file .nlbl non valida: il file si riconosce solo dal nome.'); } }
  if (e.zplSha256 !== undefined) { const v = sha256Text(e.zplSha256); if (v) e.zplSha256 = v; else delete e.zplSha256; }
  if (e.zplFile !== undefined && !nameAccepted(e.zplFile)) { delete e.zplFile; delete e.zplSha256; }
  if (PRINTABLE.includes(e.status) && (!e.zplFile || !e.zplSha256)) { e.status = 'bloccata'; e.warnings.unshift('Senza file .zpl o impronta valida: si stampa da ZebraDesigner.'); }
  if (e.expiryMonths !== undefined && !(Number.isSafeInteger(e.expiryMonths) && e.expiryMonths >= 1 && e.expiryMonths <= 60)) delete e.expiryMonths;
  const warnings = e.warnings.map(w => String(w).trim().slice(0, 200)).filter(Boolean).slice(0, 10);
  if (warnings.length) e.warnings = warnings; else delete e.warnings;
  return e;
}
// Il gestionale toglie gli spazi iniziali e finali prima di controllare il nome: qui un nome con spazi ai lati è rifiutato,
// perché sul PC indicherebbe un file diverso da quello che il gestionale salverebbe.
const nameAccepted = name => typeof name === 'string' && name === name.trim() && zplFileAccepted(name);
/**
 * Impostazioni della stampante scritte nel blocco 1 (quello con ^JUS, che il ponte non invia mai): tipo di supporto,
 * velocità e scurezza. Se ZebraDesigner stampa un modello con impostazioni diverse, la Zebra le salva e anche le etichette
 * del ponte (solo blocco 2) uscirebbero così. Un modello con impostazioni diverse dalla maggioranza diventa «bloccata».
 */
export function settingsSignature(text) {
  try {
    const block = splitBlocks(text).find(b => /\^JU/i.test(b));
    if (!block) return '';
    return (block.match(/\^MT[A-Z]|\^PR[^\^~\r\n]*|~SD[^\^~\r\n]*/gi) ?? []).map(t => t.toUpperCase()).join(' ');
  } catch { return ''; }
}
export const NAME_REJECTED = 'Nome del file .zpl non accettato dal gestionale: rinominare il file (anche nella mappa e nell\'elenco) e rifare il catalogo.';

export function buildCatalog({ dir, mappa, elenco, read = name => readFileSync(join(dir, name)) }) {
  const zplStats = { files: 0, ok: 0, problems: [], notes: [] };
  const analyzed = new Map();
  const analyze = name => {
    if (analyzed.has(name)) return analyzed.get(name);
    let result;
    try {
      const bytes = read(name);
      const a = analyzeTemplate(bytes.toString('utf8'));
      result = { sha: createHash('sha256').update(bytes).digest('hex'), settings: settingsSignature(bytes.toString('utf8')), ...a };
    } catch (error) { result = { ok: false, problems: [`File non leggibile: ${error.code ?? error.message}`] }; }
    analyzed.set(name, result);
    return result;
  };
  const byZpl = new Map();
  const entries = [];
  const products = Object.entries(mappa?.prodotti ?? {});
  for (const [code, p] of products) {
    const status = ['ok', 'avviso', 'bloccata', 'manca'].includes(p.stato) ? p.stato : 'bloccata';
    if (status === 'manca' || !p.zpl) {
      entries.push(fitEntry({ id: 'manca-' + createHash('sha256').update(code).digest('hex').slice(0, 10), folder: '', name: 'Nessuna etichetta', codes: [code], status: 'manca', warnings: [p.nota || 'Nessuna etichetta: stampare da ZebraDesigner.'].map(w => String(w).slice(0, 200)) }, zplStats.notes));
      continue;
    }
    const zplFile = String(p.zpl).split(/[\\/]/).pop();
    const nlbl = String(p.etichetta ?? '').replace(/\//g, '\\');
    const cut = nlbl.lastIndexOf('\\');
    const item = byZpl.get(zplFile) ?? { zplFile, folder: cut > 0 ? nlbl.slice(0, cut) : '', name: (cut >= 0 ? nlbl.slice(cut + 1) : nlbl) || zplFile, title: p.titoloEtichetta ?? undefined, codes: [], statuses: [], warnings: [], months: p.scadenza?.mesi };
    item.codes.push(code); item.statuses.push(status);
    if (p.nota) item.warnings.push(`${code}: ${p.nota}`);
    byZpl.set(zplFile, item);
  }
  const nlblSha = new Map((elenco?.etichette ?? []).filter(e => e.in100X80 !== false && e.zpl).map(e => [String(e.zpl).split(/[\\/]/).pop(), sha256Text(e.sha256) ?? e.sha256]));
  // Impostazioni più comuni tra i modelli abbinati: quelle della Zebra della linea (oggi termico diretto).
  const counts = new Map();
  for (const item of byZpl.values()) { if (!nameAccepted(item.zplFile)) continue; const sig = analyze(item.zplFile).settings; if (sig) counts.set(sig, (counts.get(sig) ?? 0) + 1); }
  const standard = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  zplStats.settings = standard;
  zplStats.mappedFiles = [...byZpl.keys()];
  for (const item of byZpl.values()) {
    zplStats.files++;
    // Un nome che il gestionale rifiuterebbe (per esempio «NOME..zpl») farebbe rifiutare tutto il catalogo:
    // la voce diventa «bloccata», senza file né impronta, e le altre si importano.
    const accepted = nameAccepted(item.zplFile);
    const a = accepted ? analyze(item.zplFile) : { ok: false, problems: [NAME_REJECTED] };
    let status = item.statuses.sort((x, y) => RANK[y] - RANK[x])[0];
    const warnings = [...item.warnings];
    if (!accepted) { status = 'bloccata'; warnings.unshift(NAME_REJECTED); zplStats.problems.push({ file: item.zplFile, problems: a.problems }); zplStats.rejectedNames = (zplStats.rejectedNames ?? 0) + 1; }
    else if (!a.ok) { status = 'bloccata'; warnings.unshift('Non componibile in automatico: ' + a.problems.join(' ')); zplStats.problems.push({ file: item.zplFile, problems: a.problems }); }
    else zplStats.ok++;
    if (accepted && a.settings && (a.settings !== standard || /\^MTT/.test(a.settings))) {
      status = 'bloccata';
      warnings.unshift(`Impostazioni della stampante nel modello (${a.settings}) diverse da quelle degli altri modelli (${standard || 'nessuna'})${/\^MTT/.test(a.settings) ? ', con trasferimento termico (nastro)' : ''}: se stampato da ZebraDesigner cambia la Zebra. Da controllare con Teo.`);
      zplStats.settingsDifferent = (zplStats.settingsDifferent ?? 0) + 1;
    }
    // Durata stampata oggi dalla Zebra (^SO) confrontata con la mappa. In automatico si stampa la durata della scheda del gestionale:
    // all'import una durata del modello diversa dalla scheda rende la voce «bloccata».
    // Durata non leggibile (^SO mancante o strano, con giorni, fuori da 1-60 mesi): voce «bloccata» e nessun mese della mappa nel
    // catalogo, perché il gestionale non potrebbe confrontarla con la scheda (dal ponte 1.4.4).
    if (accepted && a.ok && a.expiry?.kind === 'orologio') {
      const { months, days } = a.clockOffset ?? {};
      const readable = a.clockOffset && Number.isSafeInteger(months) && Number.isSafeInteger(days) && days === 0 && months >= 1 && months <= 60;
      if (!readable) {
        status = 'bloccata'; item.months = undefined;
        warnings.unshift(days ? `Durata del modello non leggibile (^SO): ${months} mesi e ${days} giorni, il gestionale stampa mesi interi. Controllare con Teo.` : 'Durata del modello non leggibile (^SO): controllare con Teo.');
      } else {
        if (Number.isSafeInteger(item.months) && item.months !== months) warnings.push(`Durata nel modello (orologio della Zebra) ${months} mesi, nella mappa ${item.months}: nel catalogo va quella del modello; in automatico si stampa la durata della scheda del gestionale, che all'import la confronta.`);
        item.months = months;
      }
    }
    if (a.ok && a.expiry?.kind === 'fissa' && status === 'ok') { status = 'avviso'; warnings.push('Scadenza scritta fissa nel modello: viene sostituita con quella del gestionale.'); }
    // Il gestionale accetta al massimo 20 codici per voce: un modello usato da più articoli diventa più voci.
    const allCodes = [...new Set(item.codes)];
    for (let part = 0; part * 20 < allCodes.length; part++) {
    const id = 'm' + createHash('sha256').update(item.zplFile).digest('hex').slice(0, 12) + (part ? `-${part + 1}` : '');
    entries.push(fitEntry({
      id, folder: clean(item.folder).slice(0, 120), name: clean(item.name).slice(0, 120), ...(item.title ? { title: clean(item.title).slice(0, 160) } : {}),
      codes: allCodes.slice(part * 20, part * 20 + 20), status,
      ...(accepted && a.sha ? { zplFile: item.zplFile, zplSha256: a.sha } : {}),
      ...(nlblSha.get(item.zplFile) ? { nlblSha256: nlblSha.get(item.zplFile) } : {}),
      ...(Number.isSafeInteger(item.months) && item.months > 0 && item.months <= 60 ? { expiryMonths: item.months } : {}),
      ...(warnings.length ? { warnings: warnings.slice(0, 10).map(w => w.slice(0, 200)) } : {}),
    }, zplStats.notes));
    }
  }
  return { catalog: { versione: 1, nota: 'Catalogo delle etichette per il gestionale: solo riferimenti, nessun testo ZPL.', etichette: entries }, zplStats };
}

/**
 * Controllo a secco di tutti i modelli della cartella, anche quelli non abbinati a un articolo: quanti sono, quanti componibili,
 * e quanti NON abbinati hanno impostazioni della stampante diverse da quelle dei modelli abbinati (o con il nastro, ^MTT).
 * Questi non entrano nel catalogo, ma se stampati da ZebraDesigner cambiano la Zebra: si conta solo il numero.
 */
export function scanTemplates({ files, mapped, standard, read }) {
  let all = 0, okAll = 0, otherSettings = 0;
  const known = new Set(mapped ?? []);
  for (const f of files) {
    all++;
    try {
      const text = read(f).toString('utf8');
      if (analyzeTemplate(text).ok) okAll++;
      const sig = settingsSignature(text);
      if (!known.has(f) && sig && ((standard && sig !== standard) || /\^MTT/.test(sig))) otherSettings++;
    } catch { /* contato come problema */ }
  }
  return { all, okAll, otherSettings };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const dir = resolve(process.argv[2] ?? '.');
  const need = name => { const f = join(dir, name); if (!existsSync(f)) { console.error(`Manca ${name} nella cartella ${dir}.`); process.exit(2); } return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); };
  const mappa = need('mappa-prodotti-etichette.json');
  const elenco = need('elenco-etichette.json');
  const zplFiles = readdirSync(dir).filter(f => f.toLowerCase().endsWith('.zpl'));
  const { catalog, zplStats } = buildCatalog({ dir, mappa, elenco });
  // Controllo a secco anche dei modelli non abbinati a un articolo.
  const { all, okAll, otherSettings } = scanTemplates({ files: zplFiles, mapped: zplStats.mappedFiles, standard: zplStats.settings, read: f => readFileSync(join(dir, f)) });
  writeFileSync(join(dir, 'catalogo-etichette.json'), JSON.stringify(catalog, null, 1) + '\n', 'utf8');
  const count = s => catalog.etichette.filter(e => e.status === s).length;
  console.log(`Modelli .zpl nella cartella: ${all}; componibili in automatico: ${okAll}.`);
  if (zplStats.settings) console.log(`Impostazioni della stampante nei modelli (blocco 1, mai inviato dal ponte): ${zplStats.settings}.`);
  if (zplStats.settingsDifferent) console.log(`Modelli con impostazioni diverse, bloccati: ${zplStats.settingsDifferent}.`);
  // Solo il numero: i modelli non abbinati non entrano nel catalogo, ma se stampati da ZebraDesigner cambiano la Zebra.
  if (otherSettings) console.log(`Modelli NON abbinati con impostazioni della stampante diverse (per esempio con il nastro): ${otherSettings}. Non entrano nel catalogo; la regola d'uso la decide Teo.`);
  if (zplStats.rejectedNames) console.log(`Nomi di file .zpl non accettati dal gestionale: ${zplStats.rejectedNames} (voci bloccate, il resto del catalogo si importa).`);
  console.log(`Catalogo: ${catalog.etichette.length} voci (${count('ok')} ok, ${count('avviso')} con avviso, ${count('bloccata')} bloccate, ${count('manca')} mancanti).`);
  for (const p of zplStats.problems) console.log(`- ${p.file}: ${p.problems.join(' ')}`);
  for (const n of zplStats.notes) console.log(`- ${n}`);
  console.log(`Scritto ${join(dir, 'catalogo-etichette.json')}: da importare nel gestionale, Configurazione → Modelli di etichetta.`);
}
