#!/usr/bin/env node
/**
 * Mostra lo stato del ponte dal file stato.json (scritto dal servizio a ogni ciclo).
 *   node bridge/status.mjs [--impianto | --simulazione] [--dati cartella]
 * Non apre l'archivio e non contatta PLC o gestionale.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LATE_MESSAGE, QUEUE_SUSPECT_MESSAGE } from './core/printer.mjs';

const args = process.argv.slice(2);
let mode = 'impianto'; let dataDir = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--impianto' || args[i] === '--simulazione') mode = args[i].slice(2);
  else if (args[i] === '--dati' && args[i + 1]) dataDir = resolve(args[++i]);
}
dataDir ??= fileURLToPath(new URL(`./data/${mode}`, import.meta.url));

/**
 * Esito dell'ultima etichetta (dal ponte 1.4.6, stessa regola della pagina Linea, lib/label-line.ts): un errore prima della
 * creazione del lavoro (RIFIUTATA, file del modello, modello diverso…) non è l'esito. In automatica, con la lavorazione
 * dell'invio ancora attiva sul gestionale, il ponte la riprova finché vale l'invio; altrimenti non è partita e non è stampata.
 */
function outcomeOf(u, e, s) {
  const refused = u.result === 'errore' && !/NON RAGGIUNGIBILE|ESITO INCERTO|CODA BLOCCATA/.test(u.message ?? '');
  if (!refused) return u.result ?? 'n.d.';
  const session = typeof u.id === 'string' ? u.id.replace(/:\d+$/, '') : null;
  if (e.modalita === 'automatica' && session && session === s.gestionale?.lavorazioneAttiva?.id) return 'NON ANCORA PARTITA: il ponte la riprova finché vale l’invio (non è l’esito)';
  return 'non partita, non stampata';
}

try {
  const s = JSON.parse(readFileSync(join(dataDir, 'stato.json'), 'utf8'));
  const ageS = Math.round((Date.now() - Date.parse(s.aggiornato)) / 1000);
  const yes = value => (value ? 'sì' : 'NO');
  console.log(`PONTE — ${s.tipo} — linea ${s.linea} — versione ${s.versione}`);
  console.log(`Ultimo aggiornamento: ${s.aggiornato} (${ageS} s fa)${ageS > 90 ? '  ATTENZIONE: il servizio potrebbe essere fermo' : ''}`);
  console.log(`PLC raggiungibile: ${yes(s.plc.raggiungibile)}; ultima lettura ${s.plc.ultimaLettura ?? 'n.d.'}; cumulativo ${s.plc.cumulativo ?? 'n.d.'}${s.plc.errore ? `; errore: ${s.plc.errore}` : ''}`);
  console.log(`Gestionale raggiungibile: ${yes(s.gestionale.raggiungibile)}; ultimo contatto ${s.gestionale.ultimoContatto ?? 'n.d.'}${s.gestionale.tokenRifiutato ? '; TOKEN RIFIUTATO (401)' : ''}${s.gestionale.errore ? `; errore: ${s.gestionale.errore}` : ''}`);
  // Stessa condizione di PROVA-ETICHETTA (checkBridgeIdle, dal ponte 1.4.5): senza una lettura valida la prova non parte.
  const g = s.gestionale;
  if (g.tokenRifiutato === true || g.raggiungibile !== true || !('lavorazioneAttiva' in g)) {
    const causa = g.tokenRifiutato === true ? 'token rifiutato' : g.raggiungibile !== true ? 'gestionale non raggiungibile' : 'mai lette o token di un’altra linea: vedere ponte.log';
    console.log(`Lavorazioni del ponte sul gestionale: non lette (${causa}): PROVA-ETICHETTA non parte.`);
  }
  if (s.gestionale.lavorazioneAttiva) console.log(`Lavorazione del ponte attiva sul gestionale: ${s.gestionale.lavorazioneAttiva.id}${s.lavorazione?.id === s.gestionale.lavorazioneAttiva.id ? '' : ' (non seguita dal ponte)'}`);
  // Il ponte legge solo le lavorazioni con le fotocellule della sua linea: le manuali non le vede.
  console.log('Lavorazioni manuali: il ponte non le vede; si controllano nel gestionale, in Produzione.');
  console.log(s.lavorazione ? `Lavorazione seguita: ${s.lavorazione.id} (${s.lavorazione.stato}), ${s.lavorazione.cartoni} cartoni${s.lavorazione.anomalie.length ? `, anomalie: ${s.lavorazione.anomalie.join(', ')}` : ''}` : 'Nessuna lavorazione seguita.');
  console.log(`Eventi: ${s.coda['in-coda']} in coda, ${s.coda.confermato} confermati, ${s.coda['da-verificare']} da verificare.`);
  if (s.etichettatrice) {
    const e = s.etichettatrice;
    console.log(`Etichettatrice: ${e.modalita}${e.stato ? `, ${e.stato}` : ''}${e.messaggio ? ` — ${e.messaggio}` : ''}`);
    // Stesse frasi del ponte e della pagina Linea (core/printer.mjs).
    // Ultima etichetta: ora (UTC), esito, IDENT., lotto e id dell'invio, come «Ultima etichetta» sulla pagina Linea.
    // In modalità spenta il servizio non scrive l'ultima etichetta: la riga non dice «nessuna».
    if (!('ultima' in e)) console.log('Ultima etichetta: non mostrata in modalità spenta (vedere ponte.log).');
    else {
      const u = e.ultima;
      console.log(u ? `Ultima etichetta: ${u.at ?? 'n.d.'} (ora UTC), ${outcomeOf(u, e, s)}${u.ident ? `, IDENT. ${u.ident}` : ''}${u.lotText ? `, lotto ${u.lotText}` : ''}${u.message && u.result !== 'inviata' ? ` — ${u.message}` : ''}${u.id ? `, invio ${u.id}` : ''}` : 'Ultima etichetta: nessuna.');
    }
    if (e.etichettaFermaInCoda) console.log(`ATTENZIONE: ${QUEUE_SUSPECT_MESSAGE}`);
    if (e.etichettaForseInRitardo) console.log(`ATTENZIONE: ${LATE_MESSAGE} (dalle ${e.etichettaForseInRitardo.at ?? 'n.d.'}, ora UTC)`);
    // «Ultima etichetta» (G4, ponte di prova): stato della pausa della Zebra, solo con la chiave printer.lastLabelStop accesa.
    const h = e.pausaUltimaEtichetta;
    if (h) console.log(`Pausa della Zebra («Ultima etichetta» ${h.stopId ?? 'n.d.'}): ${h.state ?? 'n.d.'}${h.pausedSince ? `, comando di pausa dalle ${h.pausedSince} (ora UTC)` : ''}${h.message ? ` — ${h.message}` : ''}`);
  }
  console.log(`Scritture sul LOGO!: ${s.scrittureAbilitate ? 'abilitate' : 'disabilitate'}. Ultimo heartbeat inviato: ${s.ultimoHeartbeatInviato ?? 'n.d.'}`);
  console.log(`Log: ${join(dataDir, 'log', 'ponte.log')}`);
} catch (error) {
  console.error(error.code === 'ENOENT' ? `Nessuno stato in ${dataDir}: il servizio non è mai stato avviato in questa modalità.` : `Stato non leggibile: ${error.message}`);
  process.exitCode = 1;
}
