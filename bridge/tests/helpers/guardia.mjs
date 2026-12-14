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
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';

const require = createRequire(import.meta.url);
const POWERSHELL = /(^|[\\/])(powershell|pwsh)(\.exe)?$/i;
const PORTA_ZEBRA = 9100;

/** Porta di una chiamata a Socket.prototype.connect: (port, host), (options) o ([options, cb]) normalizzati da node:net. */
function portOf(args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];
  if (first && typeof first === 'object') return Number(first.port);
  return Number(first);
}

export function installaGuardia() {
  const cp = require('node:child_process');
  const net = require('node:net');
  const violazioni = [];
  const originali = {};
  const ferma = (cosa) => { const e = new Error(`GUARDIA G4-4: ${cosa} vietato nella simulazione (C11).`); violazioni.push({ cosa, stack: e.stack }); throw e; };
  for (const name of ['execFile', 'execFileSync', 'spawn', 'spawnSync', 'exec', 'execSync', 'fork']) {
    const orig = cp[name];
    originali[name] = orig;
    cp[name] = function guarded(command, ...rest) {
      const line = String(command ?? '').trim();
      // execFile, spawn, fork: il primo argomento è il programma; exec ed execSync: una riga di comando intera.
      const shell = name === 'exec' || name === 'execSync';
      if (POWERSHELL.test(line) || (shell && /(^|[\s\\/"'])(powershell|pwsh)(\.exe)?(\s|"|'|$)/i.test(line))) ferma(`${name}('${line}')`);
      return orig.call(this, command, ...rest);
    };
  }
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    if (portOf(args) === PORTA_ZEBRA) ferma(`collegamento alla porta ${PORTA_ZEBRA}`);
    return connect.apply(this, args);
  };
  syncBuiltinESMExports();
  return {
    violazioni,
    /** Toglie dall'elenco le violazioni provocate apposta da una prova di controllo (le ultime n). */
    dimentica(n) { violazioni.splice(violazioni.length - n, n); },
    rimuovi() {
      for (const [name, fn] of Object.entries(originali)) cp[name] = fn;
      net.Socket.prototype.connect = connect;
      syncBuiltinESMExports();
    },
  };
}
