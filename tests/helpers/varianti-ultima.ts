/**
 * Tabella delle varianti di «Ultima etichetta» (G4-4, brief parte 3, «Tabella delle varianti»), SOLO per prove e per lo
 * script del rapporto. Una sola definizione delle righe, un solo esecutore e un solo modo di dare l'esito, usati sia da
 * tests/ultima-etichetta-sim.test.ts (npm test) sia da scripts/sim-ultima-etichetta.ts (RAPPORTO.md). Solo dati PROVA.
 *
 * Ogni riga fa girare lo scenario completo (scenarioCompleto) sulla catena intera con:
 * - ristampaInPausa (N1) × applicatore (N3) × momento del tocco × latenza tocco → ~PP di 1, 5 o 14 s (N10): 24 righe;
 * - righe in più sulla variante di base, con l'esito atteso del brief scritto accanto.
 * Ipotesi fisse, scritte anche nel rapporto: ritardo fotocellule → applicatore di 1,5 s (N11: la posizione vera non si conosce)
 * e 3 cartoni vuoti dopo l'ultimo di A, uno ogni 2 s dal tocco (la linea non è ancora ferma: caso peggiore; all'applicatore a
 * circa 3,7, 5,7 e 7,7 s dal tocco). Così è la latenza a decidere quanti cartoni arrivano all'applicatore prima della pausa.
 * Due righe in più (P12, P13) usano invece l'orario dello scenario del brief: i cartoni vuoti passano dopo la pausa.
 *
 * Esito di una riga (in quest'ordine): FALLISCE se la Zebra finta ha ricevuto un comando vietato (C4); ETICHETTA SBAGLIATA se
 * un cartone ha l'etichetta di un altro prodotto (anche un cartone vuoto con un'etichetta); FALLISCE se alla fine la Zebra è
 * ancora ferma (con le etichette mancanti tra parentesi); ETICHETTA MANCANTE se un cartone di un prodotto non ha l'etichetta;
 * altrimenti RIUSCITA. Le righe che non riescono restano: la prova controlla che l'esito sia quello atteso, non che riesca.
 */
import type { Action, Session } from '../../lib/domain.ts';
import { montaCatena, scenarioCompleto, raccoltaRapporto, VUOTO, type Catena, type OpzioniScenario } from './catena-ultima.ts';

export const RITARDO_VARIANTI_MS = 1_500;
export const VUOTI_OGNI_MS = 2_000;
export const LATENZE_MS = [1_000, 5_000, 14_000] as const;

export type Categoria = 'RIUSCITA' | 'ETICHETTA SBAGLIATA' | 'ETICHETTA MANCANTE' | 'FALLISCE';

export type Riga = {
  id: string;
  gruppo: 'varianti' | 'in più';
  /** Interruttori della Zebra finta diversi dalla base. */
  valori: Record<string, string>;
  tocco: 'dopo' | 'mentre-arriva';
  latenzaMs: number;
  /** Per le righe in più: che cosa cambia rispetto alla variante di base. */
  descrizione?: string;
  /** Esito atteso, scritto nella prova (stessa frase che produce esitoDi). */
  atteso: string;
  /** Per le righe in più: l'esito atteso come lo scrive il brief (o la fonte), da confrontare a mano nel rapporto. */
  attesoFonte?: string;
  /** Opzioni dello scenario per questa riga (cartoni, momenti in cui si cambia qualcosa). */
  scenario?: (c: Catena) => OpzioniScenario;
};

export type Cartone = { n: number; prodotto: string; etichetta: string | null; ident: string | null };

export type Risultato = {
  id: string;
  cartoni: Cartone[];
  sequenza: string[];
  vietati: string[];
  /** Secondi simulati tra il tocco e l'arrivo all'applicatore dei cartoni vuoti. */
  arriviVuotiS: number[];
  /** Secondi simulati tra il tocco e l'arrivo del ~PP alla Zebra finta (null: mai arrivato). */
  ppDopoS: number | null;
  zebraFermaAllaFine: boolean;
  halt: string | null;
  /** Avviso della pagina Linea dopo l'avvio di B (S4, E2…), senza le ore vere. */
  paginaDopoB: { kind: string | null; testo: string | null };
  /** Tutti i testi della pagina Linea visti nella riga. */
  testiPagina: string[];
  /** Cartoni contati dal ponte (fotocellule) per lavorazione, come li ha il gestionale. */
  contati: Record<string, number>;
  ultimoA: string;
  dopoConA: number;
  bConA: number;
  senzaEtichetta: number;
  categoria: Categoria;
  esito: string;
};

const nuovoIdent = (sessionId: string, ident: string) => ({ type: 'production.ident', sessionId, ident }) as Action;

const breve = (latenzaMs: number) => `${latenzaMs / 1000} s`;

/** Le 24 righe: ristampaInPausa × applicatore × momento del tocco × latenza. */
function griglia(): Riga[] {
  const out: Riga[] = [];
  let n = 0;
  for (const ristampaInPausa of ['bloccata', 'eseguita'])
    for (const applicatore of ['su-richiesta', 'pre-stampa'])
      for (const tocco of ['dopo', 'mentre-arriva'] as const)
        for (const latenzaMs of LATENZE_MS) {
          n++;
          out.push({ id: `V${String(n).padStart(2, '0')}`, gruppo: 'varianti', valori: { ristampaInPausa, applicatore }, tocco, latenzaMs, atteso: ATTESI[`V${String(n).padStart(2, '0')}`] ?? '?' });
        }
  return out;
}

/**
 * Esiti attesi della griglia, ragionati sul modello della Zebra finta e poi confermati dalla catena (riga per riga nel
 * rapporto, con il perché). Vuoti all'applicatore a tocco + 3,7 s, + 5,7 s e + 7,7 s; ~PP a tocco + latenza.
 */
const ATTESI: Record<string, string> = {
  V01: "RIUSCITA",
  V02: "ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V03: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V04: "ETICHETTA MANCANTE sull'ultimo cartone di PROVA-A",
  V05: "ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V06: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V07: "ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V08: "ETICHETTA SBAGLIATA su 2 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V09: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V10: "RIUSCITA",
  V11: "ETICHETTA SBAGLIATA su 2 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V12: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V13: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V14: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V15: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V16: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V17: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V18: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A)",
  V19: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V20: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V21: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V22: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V23: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  V24: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A)",
};

/** Perché di ogni esito atteso della griglia (nel rapporto, accanto all'esito). */
export const PERCHE: Record<string, string> = {
  V01: "i cartoni vuoti arrivano all'applicatore dopo la pausa: la ristampa è bloccata",
  V02: "il primo cartone vuoto arriva (3,7 s) prima della pausa (5 s)",
  V03: "tutti e 3 i cartoni vuoti arrivano prima della pausa (14 s)",
  V04: "l'ultimo cartone di A arriva (1,5 s) quando la Zebra è già in pausa (1 s): niente ristampa",
  V05: "l'ultimo di A arriva prima della pausa; il primo vuoto (3,7 s) anche",
  V06: "tutto arriva prima della pausa (14 s)",
  V07: "la copia di A già pronta sul tampone (pre-stampa) va al primo cartone vuoto",
  V08: "la copia pronta più una ristampa fatta prima della pausa (5 s)",
  V09: "3 copie prima della pausa; l'ultima resta sul tampone e va al primo cartone di B",
  V10: "l'ultimo di A prende la copia pronta; la sua ristampa arriva con la Zebra già in pausa",
  V11: "la copia pronta più una ristampa prima della pausa",
  V12: "come V09",
  V13: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V14: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V15: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V16: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V17: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V18: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza",
  V19: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
  V20: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
  V21: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
  V22: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
  V23: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
  V24: "ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B",
};

/** Righe in più, ognuna sulla variante di base (bloccata, su-richiesta, tocco dopo, latenza 1 s). */
function inPiu(): Riga[] {
  const base = { tocco: 'dopo' as const, latenzaMs: 1_000, gruppo: 'in più' as const };
  return [
    { ...base, id: 'P1', valori: { codaVersoZebraInPausa: 'resta' }, descrizione: 'codaVersoZebraInPausa = resta (N6): la coda di Windows non lascia uscire niente verso la Zebra in pausa', attesoFonte: 'brief: «FALLISCE: Zebra ferma, E2 a ogni cambio prodotto» (anche Annulla finisce in E2: caso difficile «Annulla con codaVersoZebraInPausa = resta»)', atteso: '' },
    { ...base, id: 'P2', valori: { statoWindowsInPausa: 'non-Normal' }, descrizione: 'statoWindowsInPausa = non-Normal (N13): stampa-raw.ps1 rifiuta ogni invio verso la Zebra in pausa', attesoFonte: 'brief: «FALLISCE: Zebra ferma, E2 dopo 60 s»', atteso: '' },
    { ...base, id: 'P3', valori: { psSenzaPausa: 'nessun-effetto' }, descrizione: 'psSenzaPausa = nessun-effetto (N7), Zebra non spenta', attesoFonte: 'come la variante di base', atteso: '' },
    { ...base, id: 'P4', valori: { psSenzaPausa: 'commuta' }, descrizione: 'psSenzaPausa = commuta (N7), Zebra non spenta', attesoFonte: 'come la variante di base (il ~PS arriva a una Zebra in pausa)', atteso: '' },
    { ...base, id: 'P5', valori: { psSenzaPausa: 'nessun-effetto' }, descrizione: 'psSenzaPausa = nessun-effetto (N7), Zebra spenta e riaccesa durante la pausa (N8)', attesoFonte: 'nessun cartone sbagliato (caso difficile «Zebra spenta e riaccesa»)', atteso: '', scenario: () => ({ inPausa: c => c.zebra.spegnimento() }) },
    { ...base, id: 'P6', valori: { psSenzaPausa: 'commuta' }, descrizione: 'psSenzaPausa = commuta (N7), Zebra spenta e riaccesa durante la pausa (N8)', attesoFonte: 'brief: «FALLISCE: Zebra ferma dopo il comando di ripresa (ETICHETTA MANCANTE sui cartoni di B dopo il primo)»; la Linea mostra S4 («controlla che la spia PAUSE sia spenta») e non dice mai «ripartita»', atteso: '', scenario: () => ({ inPausa: c => c.zebra.spegnimento() }) },
    { ...base, id: 'P7', valori: { psSenzaPausa: 'commuta' }, descrizione: 'psSenzaPausa = commuta, stop «incerta» (ponte riavviato a metà del ~PP, ~PP in realtà non arrivato) e nessuno che agisce su E1; nessun cartone vuoto', attesoFonte: 'brief: ETICHETTA MANCANTE sui cartoni di B, mai ETICHETTA SBAGLIATA', atteso: '', scenario: () => ({ vuoti: 0, ...incerta }) },
    { ...base, id: 'P8', valori: { psSenzaPausa: 'commuta' }, descrizione: 'come P7, ma con i 3 cartoni vuoti dopo l\'ultimo di A', attesoFonte: 'non nel brief: con E1 ignorato la Zebra non è ferma, quindi i cartoni vuoti ricevono l\'etichetta di A (è il motivo di E1)', atteso: '', scenario: () => incerta },
    { ...base, id: 'P9', valori: {}, descrizione: 'IDENT. di A cambiato subito prima del tocco: l\'etichetta nuova di A è stampata e aspetta sul tampone; nessun cartone vuoto', attesoFonte: 'osservazione del passo 2 (prova «OSSERVAZIONE: etichetta di A stampata e non ancora presa…»): finisce sul primo cartone di B', atteso: '', scenario: () => ({ vuoti: 0, primaDelTocco: async (c: Catena, a: Session) => { await c.postOk(nuovoIdent(a.id, '3/A')); await c.cicli(2); } }) },
    { ...base, id: 'P10', valori: {}, descrizione: 'B più corta del suo invio: l\'etichetta di B è ancora in invio quando B si chiude (0 cartoni) e parte PROVA-C (IDENT. 3/C); poi 5 cartoni di C', attesoFonte: 'limite scritto in #71 (regola 5 alla lettera): ~PS al primo «inviata» di B anche con C già attiva; l\'etichetta di B può finire sul primo cartone di C, come succederebbe anche senza pausa', atteso: '', scenario: () => ({ cartoniB: 0, primaDiB: c => c.zebra.prossima('Invia', { trattieni: true }), dopoAvvioB: dopoBC }) },
    { ...base, id: 'P11', valori: { ristampaRicordataInPausa: 'sì' }, descrizione: 'ristampaRicordataInPausa = sì (N2): le ristampe chieste in pausa restano in memoria ed escono alla ripresa, prima dell\'etichetta di B', attesoFonte: 'non nel brief (interruttore N2): le 3 ristampe chieste dai cartoni vuoti escono al ~PS prima dell\'etichetta di B', atteso: '' },
    { ...base, id: 'P12', latenzaMs: 5_000, valori: {}, descrizione: 'cartoni vuoti dopo la pausa (orario dello scenario del brief), latenza 5 s', attesoFonte: 'scenario del brief: nessun cartone arriva fra il tocco e la pausa', atteso: '', scenario: () => ({ vuotiOgniMs: undefined }) },
    { ...base, id: 'P13', latenzaMs: 14_000, valori: {}, descrizione: 'cartoni vuoti dopo la pausa (orario dello scenario del brief), latenza 14 s', attesoFonte: 'scenario del brief: nessun cartone arriva fra il tocco e la pausa', atteso: '', scenario: () => ({ vuotiOgniMs: undefined }) },
  ];
}

/** Riavvio del ponte a metà del ~PP, che non arriva alla Zebra: stop «incerta», E1. */
const incerta: OpzioniScenario = {
  primaDelTocco: c => c.zebra.prossima('Comando', { trattieni: true }),
  allaLettura: c => {
    if (c.zebra.trattenuta?.command !== 'Pausa') throw new Error('variante incerta: ~PP non in invio alla lettura');
    c.registro.passo('Ponte riavviato con il comando di pausa in invio (il ~PP non arriva alla Zebra)');
    c.sim.restart();
    c.zebra.trattenuta.rilascia({ consegna: false });
  },
};

/** P10: B chiusa mentre la sua etichetta è ancora in invio, C avviata subito, poi l'invio di B finisce e passano 5 cartoni di C. */
async function dopoBC(c: Catena) {
  await c.tick();
  if (c.zebra.trattenuta?.action !== 'Invia') throw new Error('variante B→C: etichetta di B non in invio');
  await c.chiudi();
  await c.avvia('PROVA-C', '3/C');
  await c.tick();
  c.zebra.trattenuta?.rilascia();
  await c.cicli(2);
  c.cartoni(5, 'PROVA-C');
  await c.tick(1_000 + c.applicatore.ritardoMs);
}

/** Esiti attesi delle righe in più (stessa frase di esitoDi). */
const ATTESI_IN_PIU: Record<string, string> = {
  P1: "FALLISCE: Zebra ferma, E2 (etichetta-non-partita) 16 s dopo l'avvio di PROVA-B (ETICHETTA MANCANTE su tutti i 5 cartoni di PROVA-B)",
  P2: "FALLISCE: Zebra ferma, E2 (etichetta-non-partita) 61 s dopo l'avvio di PROVA-B (ETICHETTA MANCANTE su tutti i 5 cartoni di PROVA-B)",
  P3: "RIUSCITA",
  P4: "RIUSCITA",
  P5: "RIUSCITA",
  P6: "FALLISCE: Zebra ferma dopo il comando di ripresa, con S4 sulla Linea (ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo)",
  P7: "FALLISCE: Zebra ferma dopo il comando di ripresa, con S4 sulla Linea (ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo)",
  P8: "ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A); ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo",
  P9: "ETICHETTA SBAGLIATA sul primo cartone di PROVA-B (etichetta di PROVA-A)",
  P10: "ETICHETTA SBAGLIATA sul primo cartone di PROVA-C (etichetta di PROVA-B)",
  P11: "ETICHETTA SBAGLIATA sui primi 3 cartoni di PROVA-B (etichetta di PROVA-A)",
  P12: "RIUSCITA",
  P13: "RIUSCITA",
};

export function righe(): Riga[] {
  return [...griglia(), ...inPiu().map(r => ({ ...r, atteso: ATTESI_IN_PIU[r.id] ?? '?' }))];
}

/** Riga della tabella in parole: «ristampa bloccata · su-richiesta · tocco dopo · 1 s». */
export function nomeRiga(r: Riga) {
  return r.descrizione ?? `ristampa in pausa ${r.valori.ristampaInPausa} · applicatore ${r.valori.applicatore} · tocco ${r.tocco} · latenza ${breve(r.latenzaMs)}`;
}

const plurale = (n: number, uno: string, tanti: string) => `${n} ${n === 1 ? uno : tanti}`;

/** Esito di una riga dai fatti (cartoni, comandi, stato della Zebra e del ponte). */
export function esitoDi(f: { cartoni: Cartone[]; vietati: string[]; zebraFermaAllaFine: boolean; halt: string | null; motivoFerma: string }): { categoria: Categoria; esito: string } {
  if (f.vietati.length) return { categoria: 'FALLISCE', esito: `FALLISCE: comando vietato ricevuto dalla Zebra finta (C4): ${f.vietati.join(', ')}` };
  const sbagliate: string[] = []; const mancanti: string[] = [];
  const prodotti = [...new Set(f.cartoni.map(x => x.prodotto))];
  for (const p of prodotti) {
    const lista = f.cartoni.filter(x => x.prodotto === p);
    if (p === VUOTO) {
      const conEtichetta = lista.filter(x => x.etichetta);
      for (const e of [...new Set(conEtichetta.map(x => x.etichetta))]) {
        const k = conEtichetta.filter(x => x.etichetta === e).length;
        sbagliate.push(`su ${plurale(k, 'cartone vuoto', 'cartoni vuoti')} dopo l'ultimo di PROVA-A (etichetta di ${e})`);
      }
      continue;
    }
    const altre = lista.filter(x => x.etichetta && x.etichetta !== p);
    for (const e of [...new Set(altre.map(x => x.etichetta))]) {
      const quali = lista.map((x, i) => x.etichetta === e ? i : -1).filter(i => i >= 0);
      const primi = quali.every((q, i) => q === i);
      sbagliate.push(primi && quali.length === 1 ? `sul primo cartone di ${p} (etichetta di ${e})` : primi ? `sui primi ${quali.length} cartoni di ${p} (etichetta di ${e})` : `su ${plurale(quali.length, 'cartone', 'cartoni')} di ${p} (etichetta di ${e})`);
    }
    const senza = lista.map((x, i) => x.etichetta ? -1 : i).filter(i => i >= 0);
    if (!senza.length) continue;
    if (senza.length === lista.length) mancanti.push(lista.length === 1 ? `sull'unico cartone di ${p}` : `su tutti i ${lista.length} cartoni di ${p}`);
    else if (senza.length === 1 && senza[0] === lista.length - 1) mancanti.push(`sull'ultimo cartone di ${p}`);
    else if (senza.length === lista.length - 1 && senza[0] === 1) mancanti.push(`sui ${plurale(senza.length, 'cartone', 'cartoni')} di ${p} dopo il primo`);
    else mancanti.push(`su ${plurale(senza.length, 'cartone', 'cartoni')} di ${p}`);
  }
  const m = mancanti.length ? `ETICHETTA MANCANTE ${mancanti.join(' e ')}` : '';
  if (sbagliate.length) return { categoria: 'ETICHETTA SBAGLIATA', esito: `ETICHETTA SBAGLIATA ${sbagliate.join(' e ')}${m ? `; ${m}` : ''}` };
  if (f.zebraFermaAllaFine) return { categoria: 'FALLISCE', esito: `FALLISCE: ${f.motivoFerma}${m ? ` (${m})` : ''}` };
  if (m) return { categoria: 'ETICHETTA MANCANTE', esito: m };
  return { categoria: 'RIUSCITA', esito: 'RIUSCITA' };
}

/** Risultati delle righe fatte girare con la raccolta del rapporto accesa (npm run sim:ultima-etichetta), in ordine. */
export const risultatiRaccolti: Risultato[] = [];

/** Fa girare una riga sulla catena intera. Un'eccezione è un errore della prova, non un esito. */
export async function eseguiRiga(r: Riga): Promise<Risultato> {
  const c = await montaCatena({ valori: r.valori, ritardoMs: RITARDO_VARIANTI_MS });
  try {
    c.registro.passo(`Variante ${r.id}: ${nomeRiga(r)}`);
    const { fasi } = await scenarioCompleto(c, { tocco: r.tocco, latenzaMs: r.latenzaMs, vuotiOgniMs: VUOTI_OGNI_MS, ...(r.scenario?.(c) ?? {}) });
    const tTocco = fasi.S1.t;
    const pp = c.zebra.ricevuto.find(x => x.tipo === 'comando' && x.cmd === '~PP');
    const cartoni: Cartone[] = c.applicatore.cartoni.map(x => ({ n: x.n, prodotto: x.prodotto, etichetta: x.etichetta?.prodotto ?? null, ident: x.etichetta?.ident ?? null }));
    const h = c.halt();
    const halt = h ? `${h.state}${h.cause ? ` (${h.cause})` : ''}` : null;
    const righeReg = c.registro.ordinate();
    const avvioB = righeReg.find(x => /^Avvio di PROVA-B/.test(x.cosa ?? ''))?.t ?? null;
    const e2 = righeReg.find(x => /^Ponte: «Ultima etichetta» ripresa-mancata/.test(x.cosa ?? ''))?.t ?? null;
    const motivoFerma = h?.state === 'ripresa-mancata'
      ? `Zebra ferma, E2 (${h.cause})${avvioB !== null && e2 !== null ? ` ${Math.round((e2 - avvioB) / 1000)} s dopo l'avvio di PROVA-B` : ''}`
      : h?.state === 'ripresa' ? 'Zebra ferma dopo il comando di ripresa, con S4 sulla Linea' : `Zebra ferma (ponte: ${halt ?? 'nessuno stop'})`;
    const vietati = c.zebra.vietati.map(v => `${v.testo} (${v.motivo})`);
    const zebraFermaAllaFine = c.zebra.inPausa;
    const { categoria, esito } = esitoDi({ cartoni, vietati, zebraFermaAllaFine, halt, motivoFerma });
    const st = await c.stato();
    const contati: Record<string, number> = {};
    for (const s of st.sessions) contati[s.productCode] = (contati[s.productCode] ?? 0) + (s.cartons ?? 0);
    const a = cartoni.filter(x => x.prodotto === 'PROVA-A');
    const ultimo = a.at(-1);
    const out: Risultato = {
      id: r.id, cartoni, sequenza: c.zebra.sequenza(), vietati,
      ppDopoS: pp ? Math.round((pp.t - tTocco) / 100) / 10 : null,
      arriviVuotiS: c.applicatore.cartoni.filter(x => x.prodotto === VUOTO).map(x => Math.round((x.t - tTocco) / 100) / 10),
      zebraFermaAllaFine, halt, paginaDopoB: { kind: fasi.S4.pagina.kind, testo: fasi.S4.pagina.testo },
      testiPagina: c.passi.map(p => p.testo ?? '').filter(Boolean), contati,
      ultimoA: ultimo ? (ultimo.etichetta ? `${ultimo.etichetta} ${ultimo.ident}` : 'nessuna') : '—',
      dopoConA: cartoni.filter(x => x.prodotto === VUOTO && x.etichetta === 'PROVA-A').length,
      bConA: cartoni.filter(x => x.prodotto === 'PROVA-B' && x.etichetta === 'PROVA-A').length,
      senzaEtichetta: cartoni.filter(x => x.prodotto !== VUOTO && !x.etichetta).length,
      categoria, esito,
    };
    if (raccoltaRapporto.attiva) risultatiRaccolti.push(out);
    return out;
  } finally { await c.close(); }
}
