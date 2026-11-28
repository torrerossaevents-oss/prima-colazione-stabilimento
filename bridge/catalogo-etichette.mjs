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
import { analyzeTemplate } from './core/zpl.mjs';

const RANK = { ok: 0, avviso: 1, bloccata: 2, manca: 3 };

export function buildCatalog({ dir, mappa, elenco, read = name => readFileSync(join(dir, name)) }) {
  const zplStats = { files: 0, ok: 0, problems: [] };
  const analyzed = new Map();
  const analyze = name => {
    if (analyzed.has(name)) return analyzed.get(name);
    let result;
    try {
      const bytes = read(name);
      const a = analyzeTemplate(bytes.toString('utf8'));
      result = { sha: createHash('sha256').update(bytes).digest('hex'), ...a };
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
      entries.push({ id: 'manca-' + createHash('sha256').update(code).digest('hex').slice(0, 10), folder: '', name: 'Nessuna etichetta', codes: [code], status: 'manca', warnings: [p.nota || 'Nessuna etichetta: stampare da ZebraDesigner.'].map(w => String(w).slice(0, 200)) });
      continue;
    }
    const zplFile = String(p.zpl).split(/[\\/]/).pop();
    const nlbl = String(p.etichetta ?? '').replace(/\//g, '\\');
    const cut = nlbl.lastIndexOf('\\');
    const item = byZpl.get(zplFile) ?? { zplFile, folder: cut > 0 ? nlbl.slice(0, cut) : '', name: cut >= 0 ? nlbl.slice(cut + 1) : nlbl || zplFile, title: p.titoloEtichetta ?? undefined, codes: [], statuses: [], warnings: [], months: p.scadenza?.mesi };
    item.codes.push(code); item.statuses.push(status);
    if (p.nota) item.warnings.push(`${code}: ${p.nota}`);
    byZpl.set(zplFile, item);
  }
  const nlblSha = new Map((elenco?.etichette ?? []).filter(e => e.in100X80 !== false && e.zpl).map(e => [String(e.zpl).split(/[\\/]/).pop(), e.sha256]));
  for (const item of byZpl.values()) {
    const a = analyze(item.zplFile);
    zplStats.files++;
    let status = item.statuses.sort((x, y) => RANK[y] - RANK[x])[0];
    const warnings = [...item.warnings];
    if (!a.ok) { status = 'bloccata'; warnings.unshift('Non componibile in automatico: ' + a.problems.join(' ')); zplStats.problems.push({ file: item.zplFile, problems: a.problems }); }
    else zplStats.ok++;
    if (a.ok && a.expiry?.kind === 'fissa' && status === 'ok') { status = 'avviso'; warnings.push('Scadenza scritta fissa nel modello: viene sostituita con quella del gestionale.'); }
    // Il gestionale accetta al massimo 20 codici per voce: un modello usato da più articoli diventa più voci.
    const allCodes = [...new Set(item.codes)];
    for (let part = 0; part * 20 < allCodes.length; part++) {
    const id = 'm' + createHash('sha256').update(item.zplFile).digest('hex').slice(0, 12) + (part ? `-${part + 1}` : '');
    entries.push({
      id, folder: item.folder.slice(0, 120), name: item.name.slice(0, 120), ...(item.title ? { title: String(item.title).slice(0, 160) } : {}),
      codes: allCodes.slice(part * 20, part * 20 + 20), status,
      ...(a.sha ? { zplFile: item.zplFile, zplSha256: a.sha } : {}),
      ...(nlblSha.get(item.zplFile) ? { nlblSha256: nlblSha.get(item.zplFile) } : {}),
      ...(Number.isSafeInteger(item.months) && item.months > 0 && item.months <= 60 ? { expiryMonths: item.months } : {}),
      ...(warnings.length ? { warnings: warnings.slice(0, 10).map(w => w.slice(0, 200)) } : {}),
    });
    }
  }
  return { catalog: { versione: 1, nota: 'Catalogo delle etichette per il gestionale: solo riferimenti, nessun testo ZPL.', etichette: entries }, zplStats };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const dir = resolve(process.argv[2] ?? '.');
  const need = name => { const f = join(dir, name); if (!existsSync(f)) { console.error(`Manca ${name} nella cartella ${dir}.`); process.exit(2); } return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); };
  const mappa = need('mappa-prodotti-etichette.json');
  const elenco = need('elenco-etichette.json');
  const zplFiles = readdirSync(dir).filter(f => f.toLowerCase().endsWith('.zpl'));
  const { catalog, zplStats } = buildCatalog({ dir, mappa, elenco });
  // Controllo a secco anche dei modelli non abbinati a un articolo.
  let all = 0, okAll = 0;
  for (const f of zplFiles) { all++; try { if (analyzeTemplate(readFileSync(join(dir, f), 'utf8')).ok) okAll++; } catch { /* contato come problema */ } }
  writeFileSync(join(dir, 'catalogo-etichette.json'), JSON.stringify(catalog, null, 1) + '\n', 'utf8');
  const count = s => catalog.etichette.filter(e => e.status === s).length;
  console.log(`Modelli .zpl nella cartella: ${all}; componibili in automatico: ${okAll}.`);
  console.log(`Catalogo: ${catalog.etichette.length} voci (${count('ok')} ok, ${count('avviso')} con avviso, ${count('bloccata')} bloccate, ${count('manca')} mancanti).`);
  for (const p of zplStats.problems) console.log(`- ${p.file}: ${p.problems.join(' ')}`);
  console.log(`Scritto ${join(dir, 'catalogo-etichette.json')}: da importare nel gestionale, Configurazione → Modelli di etichetta.`);
}
