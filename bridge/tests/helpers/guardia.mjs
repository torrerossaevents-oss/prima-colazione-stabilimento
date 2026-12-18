/**
 * Guardia della simulazione di «Ultima etichetta» (G4-4, criterio C11), SOLO per prove. Fuori dall'elenco FILES.
 * Dopo installaGuardia() ogni avvio di powershell.exe (o pwsh) da node:child_process e ogni collegamento a una porta 9100
 * (la porta delle stampanti Zebra) vengono fermati con un errore e segnati in `violazioni`: la prova che la usa controlla
 * alla fine che l'elenco sia vuoto, così fallisce tutto.
 *
 * Le funzioni di node:child_process si sostituiscono nell'oggetto del modulo e poi syncBuiltinESMExports() aggiorna anche i
 * collegamenti ESM già importati (per esempio `import { execFile } from 'node:child_process'` di core/printer.mjs): la prova
 * di controllo chiama powershellSender e deve trovare la guardia. I collegamenti di rete passano tutti da
 * net.Socket.prototype.connect (anche fetch e http).
 *
 * Si guarda la riga intera, programma più argomenti: così si ferma anche PowerShell avviato da una shell
 * (spawn('powershell.exe …', { shell: true })) o da un altro programma (execFile('cmd.exe', ['/c', 'powershell.exe', …])).
 *
 * UNA SOLA guardia per processo (su globalThis): lo script del rapporto e il file di prova che importa ricevono la stessa,
 * con lo stesso elenco `violazioni`. Due guardie una sopra l'altra non andrebbero: quella installata per ultima ferma per prima
 * e l'altra non vedrebbe mai niente. rimuovi() toglie la guardia solo quando l'ha rimossa ognuno di quelli che l'hanno chiesta.
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';

const require = createRequire(import.meta.url);
/** PowerShell come parola di una riga di comando (anche con percorso o fra virgolette). */
const POWERSHELL_IN_RIGA = /(^|[\s\\/"'=&|;(])(powershell|pwsh)(\.exe)?(?=$|[\s"'&|;)])/i;
const CHIAVE = Symbol.for('prima-colazione.g4-4.guardia');
const PORTA_ZEBRA = 9100;

/** Porta di una chiamata a Socket.prototype.connect: (port, host), (options) o ([options, cb]) normalizzati da node:net. */
function portOf(args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];
  if (first && typeof first === 'object') return Number(first.port);
  return Number(first);
}

/** Riga intera di una chiamata a node:child_process: programma più argomenti (se il secondo argomento è un elenco). */
function rigaDi(command, rest) {
  const args = Array.isArray(rest[0]) ? rest[0] : [];
  // Shell scelta per nome nelle opzioni ({ shell: 'powershell.exe' }): fa parte della riga anche lei.
  const opzioni = rest.find(r => r && typeof r === 'object' && !Array.isArray(r));
  const shell = typeof opzioni?.shell === 'string' ? [opzioni.shell] : [];
  return [...shell, command, ...args].map(a => String(a ?? '').trim()).join(' ');
}

/**
 * @typedef {{ violazioni: { cosa: string, stack: string | undefined }[], dimentica: (n: number) => void, rimuovi: () => void }} Guardia
 */

/** @returns {Guardia} */
export function installaGuardia() {
  const gia = globalThis[CHIAVE];
  if (gia) { gia.utenti++; return gia.api; }
  const cp = require('node:child_process');
  const net = require('node:net');
  const violazioni = [];
  const originali = {};
  const ferma = (cosa) => { const e = new Error(`GUARDIA G4-4: ${cosa} vietato nella simulazione (C11).`); violazioni.push({ cosa, stack: e.stack }); throw e; };
  for (const name of ['execFile', 'execFileSync', 'spawn', 'spawnSync', 'exec', 'execSync', 'fork']) {
    const orig = cp[name];
    originali[name] = orig;
    cp[name] = function guarded(command, ...rest) {
      // execFile, spawn, fork: programma ed elenco di argomenti; exec ed execSync: una riga di comando intera. Si guarda tutto.
      const line = rigaDi(command, rest);
      if (POWERSHELL_IN_RIGA.test(line)) ferma(POWERSHELL_IN_RIGA.test(String(command ?? '')) ? `${name}('${String(command).trim()}')` : `${name}('${line}')`);
      return orig.call(this, command, ...rest);
    };
  }
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    if (portOf(args) === PORTA_ZEBRA) ferma(`collegamento alla porta ${PORTA_ZEBRA}`);
    return connect.apply(this, args);
  };
  syncBuiltinESMExports();
  const stato = { utenti: 1, api: /** @type {Guardia} */ (/** @type {unknown} */ (null)) };
  stato.api = {
    violazioni,
    /** Toglie dall'elenco le violazioni provocate apposta da una prova di controllo (le ultime n). */
    dimentica(n) { violazioni.splice(violazioni.length - n, n); },
    /** Toglie la guardia quando l'ultimo che l'ha installata la rimuove (l'elenco `violazioni` resta leggibile). */
    rimuovi() {
      if (stato.utenti === 0) return;
      if (--stato.utenti > 0) return;
      for (const [name, fn] of Object.entries(originali)) cp[name] = fn;
      net.Socket.prototype.connect = connect;
      syncBuiltinESMExports();
      delete globalThis[CHIAVE];
    },
  };
  globalThis[CHIAVE] = stato;
  return stato.api;
}
