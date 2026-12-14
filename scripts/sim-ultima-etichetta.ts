/**
 * npm run sim:ultima-etichetta — rapporto per Teo sulla simulazione di «Ultima etichetta» (G4-4).
 *
 * Fa girare tests/ultima-etichetta-sim.test.ts nello stesso processo (node:test, isolation 'none') con la raccolta accesa:
 * scenario completo, casi difficili e tabella delle varianti sono le STESSE prove di npm test, e ogni catena lascia qui il suo
 * registro (ore simulate). Poi scrive prove/g4-ultima-etichetta/RAPPORTO.md e, accanto, CASI-DIFFICILI.md con la tabella di ogni
 * caso difficile (il rapporto resta sotto il limite di 65 536 caratteri della descrizione di una PR, dove va incollato).
 *
 * Riproducibile: solo ore e date simulate (l'orologio del ponte simulato parte il 13/11/2026 alle 08:00), nessuna data vera,
 * nessuna durata, nessun identificativo, nessuna porta o cartella temporanea. Due esecuzioni danno lo stesso file.
 * Solo dati PROVA. Mai la Zebra vera, la porta 9100, la coda di Windows o powershell.exe: la guardia è accesa anche qui.
 * Fuori dall'elenco FILES di scripts/package-logo.py (una prova lo controlla). Esce con 1 se una prova non passa.
 */
import { run } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { installaGuardia } from '../bridge/tests/helpers/guardia.mjs';
import { oraSimulata, giornoSimulato, etichettaInBreve } from '../bridge/tests/helpers/registro-sim.mjs';
import { raccoltaRapporto, VUOTO, type Catena } from '../tests/helpers/catena-ultima.ts';
import { righe, nomeRiga, risultatiRaccolti, PERCHE, RITARDO_VARIANTI_MS, VUOTI_OGNI_MS, type Riga, type Risultato, type Categoria } from '../tests/helpers/varianti-ultima.ts';

const FILE_PROVA = fileURLToPath(new URL('../tests/ultima-etichetta-sim.test.ts', import.meta.url));
const CARTELLA = new URL('../prove/g4-ultima-etichetta/', import.meta.url);
const NOME_SCENARIO = 'scenario completo, passo per passo';
const NOME_VARIANTI = 'tabella delle varianti';

// ----------------------------------------------------------------------------------------------------------------------
// 1. Le prove, con la raccolta accesa.
// ----------------------------------------------------------------------------------------------------------------------
type Esito = { nome: string; ok: boolean; todo: boolean; errore: string | null; sotto: Esito[] };

async function faiGirareLeProve() {
  // La stessa guardia del file di prova (una sola per processo, guardia.mjs): le violazioni di tutte le prove finiscono qui.
  const guardia = installaGuardia();
  raccoltaRapporto.attiva = true;
  const radice: Esito[] = [];
  let inAttesa: Esito[] = [];
  const stream = run({ files: [FILE_PROVA], isolation: 'none' } as Parameters<typeof run>[0]);
  type Dati = { name: string; nesting: number; todo?: string | boolean; skip?: string | boolean; details?: { error?: { message?: string; cause?: { message?: string } } } };
  const segna = (d: Dati, ok: boolean) => {
    const e: Esito = { nome: d.name, ok, todo: Boolean(d.todo), errore: ok ? null : String(d.details?.error?.cause?.message ?? d.details?.error?.message ?? 'errore').split('\n')[0], sotto: [] };
    // Le sotto-prove finiscono prima della loro prova: si attaccano alla prima prova di livello 0 che finisce dopo.
    if (d.nesting > 0) { inAttesa.push(e); return; }
    e.sotto = inAttesa; inAttesa = [];
    radice.push(e);
  };
  stream.on('test:pass', d => segna(d as Dati, true));
  stream.on('test:fail', d => segna(d as Dati, false));
  for await (const evento of stream) void evento;
  raccoltaRapporto.attiva = false;
  guardia.rimuovi();
  return { radice, violazioni: guardia.violazioni.map(v => v.cosa) };
}

// ----------------------------------------------------------------------------------------------------------------------
// 2. Pezzi del markdown.
// ----------------------------------------------------------------------------------------------------------------------
/** Cella di tabella: niente «|» né a capo; ~PP e ~PS fra apici inversi (altrimenti GitHub li legge come barrato). */
const cella = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').replace(/~P[PS]/g, m => `\`${m}\``);
/** Testo dentro un tag HTML (<summary>): niente markdown, ~PP e ~PS in <code>. */
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/~P[PS]/g, m => `<code>${m}</code>`);
const testo = (s: string) => s.replace(/~P[PS]/g, m => `\`${m}\``);
const tabella = (intestazione: string[], righeTab: string[][]) => [
  `| ${intestazione.map(cella).join(' | ')} |`,
  `|${intestazione.map(() => '---').join('|')}|`,
  ...righeTab.map(r => `| ${r.map(cella).join(' | ')} |`),
].join('\n');

/** Tabella del registro di una catena: ora simulata | cosa è successo | Zebra finta | in pausa | cartone → etichetta. */
function tabellaRegistro(c: Catena) {
  const ordinate = c.registro.ordinate();
  const primoGiorno = ordinate.length ? giornoSimulato(ordinate[0].t) : '';
  let giorno = primoGiorno;
  const out = ordinate.map(r => {
    const g = giornoSimulato(r.t);
    const ora = g !== giorno ? `${g} ${oraSimulata(r.t)}` : oraSimulata(r.t);
    giorno = g;
    return [
      ora, r.cosa ?? '', r.zebra ?? '', r.inPausa === null ? '' : r.inPausa ? 'sì' : 'no',
      r.cartone ? `${r.cartone.n} (${r.cartone.prodotto === VUOTO ? 'vuoto' : r.cartone.prodotto}) → ${etichettaInBreve(r.cartone.etichetta)}` : '',
    ];
  });
  return `Giorno simulato: ${primoGiorno}.\n\n` + tabella(['Ora simulata', 'Cosa è successo', 'Cosa ha ricevuto la Zebra finta', 'In pausa', 'Cartone n. → etichetta messa'], out);
}

/** Totali per prodotto nella forma del brief. */
function totali(c: Catena) {
  const t = c.applicatore.totali();
  const con = (p: string, e: string) => t[p]?.conEtichetta[e] ?? 0;
  return `cartoni di A: ${t['PROVA-A']?.cartoni ?? 0}, con l'etichetta di A: ${con('PROVA-A', 'PROVA-A')}; ` +
    `cartoni dopo l'ultima etichetta: ${t[VUOTO]?.cartoni ?? 0}, con l'etichetta di A: ${con(VUOTO, 'PROVA-A')}; ` +
    `cartoni di B: ${t['PROVA-B']?.cartoni ?? 0}, con l'etichetta di B: ${con('PROVA-B', 'PROVA-B')}`;
}

/** «1,5 s»: secondi all'italiana. */
const secondi = (ms: number) => `${String(ms / 1000).replace('.', ',')} s`;
/** «V02-V03, V05-V09…»: righe consecutive raccolte. */
function intervalli(ids: string[]) {
  const out: string[] = [];
  for (let i = 0; i < ids.length;) {
    const pre = ids[i].replace(/\d+$/, ''); const n = Number(ids[i].slice(pre.length));
    let j = i;
    while (j + 1 < ids.length && ids[j + 1].replace(/\d+$/, '') === pre && Number(ids[j + 1].slice(pre.length)) === n + (j + 1 - i)) j++;
    out.push(j > i ? `${ids[i]}-${ids[j]}` : ids[i]);
    i = j + 1;
  }
  return out.join(', ');
}
/** Latenza misurata fra il tocco e l'arrivo del ~PP alla Zebra finta (la prova controlla che sia quella della riga). */
const misurata = (r: Riga, x: Risultato) => x.ppDopoS === null ? 'mai arrivato' : `${secondi(x.ppDopoS * 1000)}${x.ppDopoS * 1000 === r.latenzaMs ? '' : ` (ATTESA: ${secondi(r.latenzaMs)})`}`;
const conta = (lista: Risultato[], k: Categoria) => lista.filter(x => x.categoria === k).length;
const parolaTocco = (r: Riga) => r.tocco === 'dopo' ? 'dopo l\'ultimo cartone' : 'mentre l\'ultimo cartone arriva';
const conteggioEsiti = (lista: Risultato[]) => (['RIUSCITA', 'ETICHETTA SBAGLIATA', 'ETICHETTA MANCANTE', 'FALLISCE'] as Categoria[])
  .map(k => `${k}: ${conta(lista, k)}`).join(' · ');

// ----------------------------------------------------------------------------------------------------------------------
// 3. Il rapporto.
// ----------------------------------------------------------------------------------------------------------------------
/** Righe in più con un'etichetta sbagliata, in parole per la riga 2 in cima. */
const SBAGLIATA_BREVE: Record<string, string> = {
  P8: 'con E1 ignorato dopo un riavvio a metà del comando di pausa',
  P9: 'con l\'IDENT. di A cambiato subito prima del tocco',
  P10: 'con B più corta del suo invio e C avviata subito',
  P11: 'con le ristampe chieste in pausa tenute in memoria dalla Zebra',
};

const NON_DIMOSTRA: [string, string, string][] = [
  ['N1', 'Se la Zebra in pausa esegue lo stesso la ristampa chiesta dall\'applicatore. Se la esegue, il fermo non funziona (righe V13-V24) e nessuna strada software dentro le regole di oggi lo copre: si torna da Teo.', 'passo 3'],
  ['N2', 'Se una ristampa chiesta durante la pausa resta in memoria ed esce alla ripresa, prima dell\'etichetta nuova. Se succede, i primi cartoni di B ricevono l\'etichetta di A (riga P11).', 'passo 5'],
  ['N3', 'Se l\'applicatore prepara in anticipo la copia per il cartone dopo (copia già sul tampone: righe con «pre-stampa»).', 'passo 1'],
  ['N4', 'Cosa fa l\'applicatore con SERVICE REQUIRED, che la Zebra accende in pausa (allarme, nastro fermo, niente). La Zebra finta lo segna soltanto.', 'passo 2'],
  ['N5', 'Se ~PP e ~PS tengono o cancellano l\'ultima etichetta tenuta per la ristampa.', 'passo 5'],
  ['N6', 'Se la coda di Windows lascia uscire un lavoro (etichetta di B, ~PS) verso una Zebra in pausa. Se NON lo lascia uscire («resta», riga P1) si blocca anche il ~PS di Annulla, e il fermo automatico finisce in E2 a ogni cambio prodotto: con questa ipotesi la funzione non serve. L\'attesa nella coda è simulata con i 15 s del ponte (queueWaitMs): E2 arriva 16 s dopo l\'avvio di B; quella vera dipende anche dall\'avvio di PowerShell (N10).', 'passo 4'],
  ['N7', 'Se ~PS su una Zebra non in pausa non fa niente (il tasto PAUSE invece commuta: righe P4, P6, P7).', 'passo 10'],
  ['N8', 'Se spegnere la Zebra toglie la pausa e la memoria della ristampa (oggi è solo una deduzione: righe P5, P6).', 'passo 7'],
  ['N9', 'Se ^PQ1,1,0,N in modo Strappo mette in pausa dopo l\'unica etichetta. Vale solo per la riserva (UE-B), che qui non c\'è.', 'solo se si passa alla riserva'],
  ['N10', 'I tempi veri fra il tocco e la pausa: lettura del ponte ogni 10 s, avvio di PowerShell, attesa nella coda di Windows. Qui sono 1, 5 e 14 s per ipotesi: con un cartone che arriva all\'applicatore prima della pausa il cartone riceve l\'etichetta di A (righe V02, V03…), senza cartoni in quel tempo anche 14 s vanno bene (righe P12, P13).', 'passo 8, con l\'ora segnata al tocco e all\'accensione della spia PAUSE'],
  ['N11', 'La posizione vera dell\'applicatore e quanti cartoni ci sono fra le fotocellule e l\'applicatore. Qui 0 s nello scenario completo e 1,5 s nelle varianti, per ipotesi.', 'passo 0'],
  ['N12', 'L\'azione Comando di stampa-raw.ps1: la simulazione usa un sender finto e non la esegue mai.', 'passo 8, primo uso vero, solo con l\'OK di Teo'],
  ['N13', 'Lo stato che Windows dà alla stampante quando la Zebra è in pausa. Se non è «Normal», stampa-raw.ps1 rifiuta l\'etichetta di B a ogni cambio prodotto (riga P2).', 'passo 4'],
];

const LIMITI_NOTI = [
  'Nessuna riga di storico nel gestionale per `superata` né per i rifiuti di «Ultima etichetta» (#70): da decidere con Teo.',
  'Un\'etichetta di A ancora in attesa quando arriva lo stop non parte più, come dice il brief (#70).',
  'Dopo «Annulla», se il ponte risponde ma non manda mai `annullata`, la Linea non mostra nessun avviso dello stop; con il ponte muto resta «Ultimo stato noto» (#70).',
  'Il controllo di «Ultima etichetta» legge l\'ultimo ponte registrato, non quello della linea: va bene solo per il pilota a una linea (#70).',
  '«Fatto» su una lavorazione già archiviata (oltre 30 giorni) non è gestito; E2 ed E3 finiscono comunque dopo 7 giorni (#70).',
  'La casella in Configurazione e il heartbeat più vecchio di 75 s sono provati dal dominio e dalla route, non cliccati nel browser (#70).',
  'Testi nuovi da confermare: la riga dell\'etichetta dopo lo stop, la conferma di Annulla, il testo `LAST_LABEL_STOP_NO_MANUAL`; la regola della conferma può cambiare con la domanda 2 a Teo (#70).',
  'Media, blocca l\'accensione della chiave: dopo Annulla con l\'etichetta di A già inviata ad A chiusa (o con esito incerto) un\'etichetta di A può essere nella Zebra in pausa, ed E2 non dice che la prima etichetta che esce è di A e va tolta; lo dice solo ponte.log (#71).',
  'Regola 5 alla lettera: se B dura meno del suo invio e parte subito C, il ~PS parte al primo «inviata» di B anche con C attiva, e l\'etichetta di B può finire sul primo cartone di C (#71; riga P10).',
  'Dopo CHIUDI dal pulsante della linea, fino alla lettura seguente (10 s), il ponte vede ancora A: è la latenza di lettura di sempre (#71).',
  'L\'etichetta di A RIFIUTATA dopo Annulla, con una lettura che mostra B, finisce in `ripresa-mancata` invece che `superata`: sicuro (c\'è E2) ma incoerente (#71).',
  '`stampa-raw.ps1 -Azione Comando` non è mai stato eseguito e `bridge/tests/stampa-raw-coda.tests.ps1` non è aggiornato: da controllare sul PC del reparto, senza la Zebra vera (#71).',
  '`^PP` scritto dentro un file etichetta oggi non è filtrato da stampa-raw.ps1 (il ponte non lo manda mai; la Zebra finta lo segnerebbe come vietato) (#71).',
  'Le route del gestionale usano l\'orologio vero: «scaduto» è provato scrivendo nei dati PROVA una scadenza già passata; i tempi esatti (2 minuti, 31/45/76 s, 60 s) sono provati nel dominio (tests/label-last.test.ts) e nel ponte (npm run test:bridge).',
  '`superata` non può succedere nella catena intera: è provata solo in npm run test:bridge, costruendo lo stato del ponte.',
  'La Zebra finta non ha il tasto PAUSE a mano: nei casi E1, E2 ed E3 la prova guarda i comandi e la pagina, non quello che farebbe una persona.',
];

const SCHERMATE: [string, string][] = [
  ['pulsante', 'pulsante «Ultima etichetta»'], ['conferma', 'conferma'], ['s1', 'S1'], ['s2', 'S2 con «Ora puoi premere CHIUDI»'],
  ['e1-lavorazione-a', 'E1 sulla lavorazione di A'], ['e1-avvio', 'E1 sulla schermata di avvio'], ['e1-lavorazione-b', 'E1 sulla lavorazione di B'],
  ['s3-ambra', 'S3 «Zebra in pausa da …» in ambra, sulla schermata di avvio'], ['s3-rossa', 'S3 «Zebra in pausa da …» in rosso'], ['s4', 'S4'],
  ['annulla-conferma', 'conferma di Annulla'], ['annulla-con-comando', 'testo dopo Annulla, con comando'], ['annulla-senza-comando', 'testo dopo Annulla, senza comando'],
  ['e2-etichetta-non-partita', 'E2 «etichetta non partita» con «Fatto»'], ['e2-ripresa-non-riuscita', 'E2 «ripresa non riuscita» con «Fatto»'],
  ['e3-senza-invio', 'E3 «senza invio» con «Fatto»'], ['e3-etichetta-partita', 'E3 «etichetta partita» con «Fatto»'],
  ['e3-dopo-chiudi', 'E3 sulla lavorazione dopo (dopo CHIUDI)'], ['e3-rossa', 'E3 in rosso, il giorno dopo'],
  ['ultimo-noto', 'dato non aggiornato con «Ultimo stato noto»'], ['ponte-146', 'pagina con il ponte 1.4.6, senza pulsante'],
];

function cerca(radice: Esito[], inizio: string) { return radice.find(e => e.nome.startsWith(inizio)); }
/** «3 prove su 3 passate», oppure le non passate per nome. */
function gruppo(radice: Esito[], inizio: string) {
  const g = radice.filter(e => e.nome.startsWith(inizio));
  const ko = g.filter(e => !e.ok);
  return ko.length ? `NON PASSATE: ${ko.map(e => e.nome).join('; ')}` : `${g.length} prove su ${g.length} passate`;
}
const stato = (e: Esito | undefined) => !e ? 'non trovata' : e.todo ? 'da fare (non provata)' : e.ok ? 'passata' : `NON PASSATA: ${e.errore}`;

/** Nome dell'ultima prova del file: la guardia vista da node:test. */
const NOME_GUARDIA_FINALE = 'guardia (C11): nessun powershell.exe e nessuna porta 9100 in tutto il file';

function scrivi({ radice, violazioni }: Awaited<ReturnType<typeof faiGirareLeProve>>) {
  const tutte = radice.flatMap(e => [e, ...e.sotto]);
  const passate = tutte.filter(e => e.ok && !e.todo).length;
  const nonPassate = tutte.filter(e => !e.ok).length;
  const daFare = tutte.filter(e => e.todo).length;
  const definite = righe();
  const risultati = new Map(risultatiRaccolti.map(x => [x.id, x]));
  const griglia = definite.filter(r => r.gruppo === 'varianti');
  const inPiu = definite.filter(r => r.gruppo === 'in più');
  const ris = (r: Riga) => risultati.get(r.id);
  const rGriglia = griglia.map(ris).filter((x): x is Risultato => Boolean(x));
  const rInPiu = inPiu.map(ris).filter((x): x is Risultato => Boolean(x));
  const uguali = definite.filter(r => ris(r)?.esito === r.atteso).length;
  const sbagliate = definite.filter(r => ris(r)?.categoria === 'ETICHETTA SBAGLIATA').map(r => r.id);
  const scenario = raccoltaRapporto.catene.find(x => x.nome.startsWith(NOME_SCENARIO))?.catena;
  if (!scenario) throw new Error('rapporto: catena dello scenario completo non raccolta');
  const cart = scenario.applicatore.cartoni;
  const ultimoA = cart.filter(x => x.prodotto === 'PROVA-A').at(-1);
  const primoB = cart.find(x => x.prodotto === 'PROVA-B');
  const L: string[] = [];
  const p = (...s: string[]) => L.push(...s);

  p('# «Ultima etichetta»: prova in simulazione (G4-4)', '');
  p(`1. **Prove automatiche: ${passate} su ${passate + nonPassate} passate${daFare ? `, ${daFare} da fare` : ''}.** Tabella delle varianti: ${rGriglia.filter(x => x.categoria === 'RIUSCITA').length} combinazioni riuscite su ${griglia.length}, più ${rInPiu.filter(x => x.categoria === 'RIUSCITA').length} righe in più riuscite su ${inPiu.length}; ${uguali} righe su ${definite.length} hanno l'esito che ci aspettavamo, anche quando l'esito è un fallimento. Attenzione: il numero delle combinazioni dipende da un'ipotesi scelta per la prova, non da un dato vero: nella tabella i cartoni vuoti continuano ad arrivare all'applicatore ogni 2 s dopo il tocco (il caso peggiore), quindi conta quanto tarda la pausa. Con i cartoni vuoti che arrivano dopo la pausa, come nello scenario del brief, la prova riesce anche con 5 e 14 s (righe P12 e P13).`);
  // Riga 2: tutte le righe che non riescono, per esito, prese dai risultati (non scritte a mano).
  const nonRiuscite = (k: Categoria) => definite.filter(r => ris(r)?.categoria === k).map(r => r.id);
  const riuscite = nonRiuscite('RIUSCITA');
  const elenco = (k: Categoria, parola: string) => { const ids = nonRiuscite(k); return ids.length ? `${parola} ${intervalli(ids)}` : ''; };
  const v04 = risultati.get('V04'); const v10 = risultati.get('V10');
  const v10Riga = definite.find(r => r.id === 'V10');
  p(`2. **Cosa vuol dire:** il programma fa quello che abbiamo deciso, ma il risultato dipende dalla Zebra, dall'applicatore e da quando si preme. Le righe riuscite (${intervalli(riuscite)}) hanno in comune la Zebra che in pausa non ristampa e non tiene a memoria le ristampe, e nessun cartone all'applicatore fra il tocco e la spia PAUSE gialla. In più si preme dopo che l'ultimo cartone di A ha la sua etichetta (regola della conferma)${v04 && v04.categoria !== 'RIUSCITA' ? `: premendo mentre arriva, ${v04.esito.replace(/^ETICHETTA MANCANTE /, 'l\'etichetta manca ')} anche con la pausa in tempo (V04)` : ''}${v10?.categoria === 'RIUSCITA' && v10Riga?.tocco === 'mentre-arriva' ? '; V10 riesce lo stesso solo perché l\'applicatore aveva già la copia pronta' : ''}. Non è una garanzia: anche così la Zebra può restare ferma o un cartone avere l'etichetta sbagliata per altri motivi (coda di Windows, Zebra spenta, IDENT. cambiato prima del tocco: righe in più). Righe che non riescono: ${[elenco('ETICHETTA SBAGLIATA', 'etichetta sbagliata'), elenco('ETICHETTA MANCANTE', 'etichetta mancante'), elenco('FALLISCE', 'fallisce')].filter(Boolean).join('; ')}${sbagliate.some(id => !id.startsWith('V')) ? `; fra le righe in più l'etichetta sbagliata arriva ${sbagliate.filter(id => !id.startsWith('V')).map(id => `${SBAGLIATA_BREVE[id] ?? 'in un altro caso'} (${id})`).join(', ')}` : ''}.`);
  p('3. **Da provare sulla Zebra vera (G4-1, con Teo, a linea ferma, etichette PROVA):** se in pausa la ristampa è bloccata (N1, passo 3) e se resta in memoria (N2, passo 5), se l\'applicatore prepara la copia in anticipo (N3, passo 1), quanto passa fra il tocco e la spia PAUSE gialla (N10, passo 8), se Windows lascia passare l\'etichetta verso la Zebra in pausa (N6 e N13, passo 4) e il comando di pausa vero (N12, passo 8).', '');
  p('> Rapporto generato da `npm run sim:ultima-etichetta` con la Zebra finta e l\'applicatore finto: nessuna stampante, nessuna porta 9100, nessuna coda di Windows, nessun PowerShell. Ore e date sono quelle simulate (il giorno simulato è il 13/11/2026), non quelle dell\'esecuzione: due esecuzioni danno lo stesso file. Solo dati PROVA.', '');
  // C11 da due fonti che devono dire la stessa cosa: l'elenco della guardia (una sola per processo) e l'esito delle prove della
  // guardia nel file (la prova di controllo, l'ultima prova del file e l'after() del file, che node:test segnala come prova
  // con il nome del file). Basta una delle due per dire NO.
  const provaFinale = cerca(radice, NOME_GUARDIA_FINALE);
  const provaControllo = cerca(radice, 'guardia (C11): powershellSender');
  const fileKo = radice.some(e => e.nome === FILE_PROVA && !e.ok);
  const c11Ok = !violazioni.length && !fileKo && provaFinale?.ok === true && provaControllo?.ok === true;
  const c11Ko = [
    violazioni.length ? `${violazioni.length} tentativi verso i sistemi veri: ${violazioni.join(', ')}` : '',
    provaFinale?.ok === true ? '' : `prova «${NOME_GUARDIA_FINALE}»: ${stato(provaFinale)}`,
    provaControllo?.ok === true ? '' : `prova di controllo della guardia: ${stato(provaControllo)}`,
    fileKo ? `after() del file di prova: ${stato(radice.find(e => e.nome === FILE_PROVA))}` : '',
  ].filter(Boolean);
  p(c11Ok ? 'Guardia (C11): nessun avvio di powershell.exe e nessun collegamento alla porta 9100 in tutte le prove (stessa guardia del file di prova, la sua prova finale è passata).' : `**GUARDIA (C11) NON RIUSCITA: ${c11Ko.join('; ')}.**`, '');

  p('## Come è fatta la prova', '');
  p('- Un gestionale vero su questo computer (le stesse regole e lo stesso archivio di prova), il ponte vero con la chiave `printer.lastLabelStop` accesa e la stampa automatica, un LOGO! simulato che fa passare i cartoni davanti alle fotocellule.');
  p('- Al posto della Zebra c\'è una Zebra finta: riceve i byte che il ponte manderebbe, stampa in modo Strappo, tiene le etichette ricevute in pausa e segna ogni comando. Qualunque comando diverso da `~PP` e `~PS` (e ^PP, ^JUS, ^JJ, setvar, do, ~JA, ^PR, ^LT, ^LH dentro un\'etichetta) sarebbe «comando vietato ricevuto».');
  p('- Un applicatore finto mette su ogni cartone l\'etichetta che la Zebra finta gli dà, oppure niente.');
  p('- Quello che non sappiamo della Zebra vera è un interruttore della Zebra finta (N1-N13): il rapporto mostra cosa succede con ogni valore.', '');

  p('## Scenario completo (variante di base)', '');
  p('Stampa automatica accesa, pulsante acceso, ponte nuovo. Avvio di PROVA-A (IDENT. 1/A), 10 cartoni, «Ultima etichetta» dopo il cartone 10, 3 cartoni vuoti, CHIUDI, avvio di PROVA-B (IDENT. 2/B), 5 cartoni. Latenza fra il tocco e il `~PP`: 1 s; applicatore subito dopo le fotocellule; i cartoni vuoti passano dopo la pausa. Le righe «Pagina Linea» sono gli avvisi calcolati come li mostra la Linea, con le ore sostituite da hh:mm.', '');
  p(tabellaRegistro(scenario), '');
  p('### Totali per prodotto', '');
  p(`${totali(scenario)}.`, '');
  p('### Criteri di riuscita', '');
  const seq = scenario.zebra.sequenza();
  p(tabella(['Criterio', 'Esito nella simulazione'], [
    ['C1', `cartoni dopo l'ultimo di A con l'etichetta di A: ${cart.filter(x => x.n > 10 && x.etichetta?.prodotto === 'PROVA-A').length}`],
    ['C2', `ultimo cartone di A: ${ultimoA ? etichettaInBreve(ultimoA.etichetta) : '—'}`],
    ['C3', `primo cartone di B: ${primoB ? etichettaInBreve(primoB.etichetta) : '—'}; ~PS dopo l'etichetta di B «inviata»: ${seq.indexOf('~PS') > seq.indexOf('etichetta PROVA-B') ? 'sì' : 'no'}`],
    ['C4', `la Zebra finta ha ricevuto: ${seq.join(', ')}; comandi vietati: ${scenario.zebra.vietati.length}`],
    ['C5', `pulsante premuto due volte: prova ${stato(cerca(radice, 'C5'))}`],
    ['C6', `ponte riavviato durante la pausa: prova ${stato(cerca(radice, 'C6'))}`],
    ['C7', `CHIUDI prima della lettura del ponte, anche con «Avvia» di B: ${gruppo(radice, 'C7')}`],
    ['C8', `lavorazione dopo senza stampa automatica o manuale: prova ${stato(cerca(radice, 'C8'))}`],
    ['C9', `ponte senza la funzione (chiave spenta; il ponte 1.4.6 vero è in tests/bridge-e2e.test.ts): prova ${stato(cerca(radice, 'C9'))}`],
    ['C10', `rete che cade (prima della lettura, durante la pausa, rete della pagina): ${gruppo(radice, 'C10')}`],
    ['C11', c11Ok ? 'nessun powershell.exe, nessuna porta 9100, nessuna coda di Windows' : `NON RIUSCITO: ${c11Ko.join('; ')}`],
    ['C12', `conteggio identico con e senza la funzione: prova ${stato(cerca(radice, 'C12'))}; counter.mjs e il calcolo dei cartoni non sono toccati`],
  ]), '');

  const v01 = risultati.get('V01')?.arriviVuotiS ?? [];
  const arrivi = v01.length ? `${v01.slice(0, -1).map(x => String(x).replace('.', ',')).join(', ')} e ${String(v01.at(-1)).replace('.', ',')} s` : '—';
  p('## Tabella delle varianti', '');
  p(`Lo scenario completo, con ogni combinazione di: ristampa in pausa (N1), applicatore (N3), momento del tocco e latenza fra il tocco e il \`~PP\` (N10: 1, 5 o 14 s). Ipotesi uguali per tutte le righe, perché i valori veri non si conoscono: l'applicatore è ${secondi(RITARDO_VARIANTI_MS)} dopo le fotocellule (N11) e, dopo l'ultimo cartone di A, passano 3 cartoni vuoti, uno ogni ${secondi(VUOTI_OGNI_MS)} dal tocco (la linea non si è ancora fermata: è il caso peggiore). Arrivano all'applicatore ${arrivi} dopo il tocco. Le righe P12 e P13 usano invece l'orario dello scenario del brief (cartoni vuoti dopo la pausa). «Mentre arriva» vuol dire che l'ultimo cartone di A è passato dalle fotocellule ma non è ancora all'applicatore quando si preme.`, '');
  p(tabella(['Riga', 'Ristampa in pausa (N1)', 'Applicatore (N3)', 'Tocco', 'Latenza tocco → ~PP (misurata alla Zebra finta)', 'Ultimo cartone di A', 'Cartoni vuoti con l\'etichetta di A', 'Cartoni di B con l\'etichetta di A', 'Cartoni di A o B senza etichetta', 'Esito', 'Perché'],
    griglia.map(r => {
      const x = ris(r);
      if (!x) return [r.id, r.valori.ristampaInPausa, r.valori.applicatore, parolaTocco(r), `${r.latenzaMs / 1000} s`, '—', '—', '—', '—', 'NON ESEGUITA', ''];
      return [r.id, r.valori.ristampaInPausa, r.valori.applicatore, parolaTocco(r), misurata(r, x), x.ultimoA, String(x.dopoConA), String(x.bConA), String(x.senzaEtichetta), x.esito === r.atteso ? x.esito : `${x.esito} (ATTESO: ${r.atteso})`, PERCHE[r.id] ?? ''];
    })), '');
  p(`Conteggio delle ${griglia.length} combinazioni: ${conteggioEsiti(rGriglia)}.`, '');
  p('### Righe in più (sulla variante di base: ristampa bloccata, su richiesta, tocco dopo l\'ultimo cartone, latenza 1 s, salvo dove è scritto)', '');
  p(tabella(['Riga', 'Cosa cambia', 'Cartoni vuoti con l\'etichetta di A', 'Cartoni di B con l\'etichetta di A', 'Cartoni senza etichetta (A, B, C)', 'Esito misurato', 'Esito atteso (brief o fonte)', 'Uguale all\'atteso scritto nella prova'],
    inPiu.map(r => {
      const x = ris(r);
      if (!x) return [r.id, nomeRiga(r), '—', '—', '—', 'NON ESEGUITA', r.attesoFonte ?? '', 'no'];
      return [r.id, nomeRiga(r), String(x.dopoConA), String(x.bConA), String(x.senzaEtichetta), x.esito, r.attesoFonte ?? '', x.esito === r.atteso ? 'sì' : `NO (atteso: ${r.atteso})`];
    })), '');
  p(`Conteggio delle ${inPiu.length} righe in più: ${conteggioEsiti(rInPiu)}. Le righe che falliscono restano nella tabella: la prova controlla che l'esito sia quello scritto, non che riesca.`, '');
  const p6 = risultati.get('P6');
  if (p6) p(`Riga P6: la Linea dopo l'avvio di B mostra ${p6.paginaDopoB.kind} «${testo(p6.paginaDopoB.testo ?? '')}»; nessun testo della pagina dice «ripartita»: ${p6.testiPagina.some(t => /ripartit/i.test(t)) ? 'NO' : 'sì'}.`, '');

  p('## Casi difficili', '');
  p('Ogni caso è una prova a sé sulla catena intera (tests/ultima-etichetta-sim.test.ts). La tabella di ogni caso (ore simulate) è in [CASI-DIFFICILI.md](CASI-DIFFICILI.md), per stare nel limite di lunghezza della descrizione di una PR.', '');
  const casi = radice.filter(e => !e.nome.startsWith(NOME_SCENARIO) && !e.nome.startsWith(NOME_VARIANTI));
  for (const e of casi) {
    p(`- **${testo(e.nome)}**: ${stato(e)}${e.sotto.length ? ` (${e.sotto.filter(s => s.ok).length} su ${e.sotto.length} parti passate)` : ''}`);
  }
  p('');
  const C: string[] = [];
  C.push('# «Ultima etichetta»: tabelle dei casi difficili (G4-4)', '', 'Compagno di [RAPPORTO.md](RAPPORTO.md), generato da `npm run sim:ultima-etichetta` nella stessa esecuzione. Ore simulate; solo dati PROVA. Aprire un caso per vedere la sua tabella.', '');
  for (const e of casi) {
    const catene = raccoltaRapporto.catene.filter(x => x.nome === e.nome || x.nome.startsWith(`${e.nome} > `));
    if (!catene.length) continue;
    C.push('<details>', `<summary>${html(e.nome)}: ${html(stato(e))}</summary>`, '');
    for (const [i, { nome, catena }] of catene.entries()) {
      if (nome !== e.nome) C.push(`**${testo(nome.slice(e.nome.length + 3))}**`, '');
      else if (catene.length > 1) C.push(`**Catena ${i + 1} di ${catene.length}**`, '');
      C.push(tabellaRegistro(catena), '');
    }
    C.push('</details>', '');
  }

  p('## Cosa questa prova NON dimostra', '');
  p('La simulazione mostra che il programma fa quello che abbiamo deciso, con la Zebra che si comporta come gli interruttori dicono. Non dice come si comporta la Zebra vera. Ogni punto ha il passo della prova vera G4-1 che risponde (solo con l\'OK di Teo, Teo presente, linea ferma, cartoni vuoti ed etichette PROVA).', '');
  p(tabella(['Punto', 'Cosa non sappiamo', 'Passo della prova vera G4-1'], NON_DIMOSTRA.map(([n, cosa, passo]) => [n, cosa, passo])), '');
  p('### Limiti già noti (revisioni di G4-2 e G4-3, PR #70 e #71)', '');
  for (const l of LIMITI_NOTI) p(`- ${testo(l)}`);
  p('- «Rimanda etichetta» rifiutata durante lo stop: non provata, perché «Rimanda» (G3-3) non è su questo ramo; si aggiunge al ribasamento.', '');

  p('## Schermate della Linea', '');
  p('Cartella `prove/g4-ultima-etichetta/schermate/`. Le produce `tests/ui/linea-ultima.mjs` sul gestionale locale con i dati PROVA (gli stati sono quelli di questa simulazione), non questo script. Ogni schermata c’è in tre misure: 1180×820 (iPad orizzontale, il link qui sotto), 820×1180 (iPad verticale) e 1600×900 (PC del reparto), con lo stesso nome e la misura in fondo; la pagina con il ponte 1.4.6 solo a 1180×820. Elenco:', '');
  for (const [f, d] of SCHERMATE) p(`- [${d}](schermate/ultima-${f}-1180x820.png)`);
  p('');
  p('## Come rifare la prova', '');
  p('`npm run sim:ultima-etichetta` (rigenera questo file) oppure `node --experimental-strip-types --test tests/ultima-etichetta-sim.test.ts` (le stesse prove, senza rapporto). Le prove girano anche in `npm test`.', '');
  return { md: L.join('\n'), casi: C.join('\n'), ok: nonPassate === 0 && c11Ok && uguali === definite.length };
}

const esito = await faiGirareLeProve();
const { md, casi, ok } = scrivi(esito);
await mkdir(CARTELLA, { recursive: true });
await writeFile(new URL('RAPPORTO.md', CARTELLA), md, 'utf8');
await writeFile(new URL('CASI-DIFFICILI.md', CARTELLA), casi, 'utf8');
console.log(`prove/g4-ultima-etichetta/RAPPORTO.md e CASI-DIFFICILI.md scritti${ok ? '' : ': ATTENZIONE, una prova non è passata o una riga ha un esito diverso da quello atteso'}.`);
process.exitCode = ok ? 0 : 1;
