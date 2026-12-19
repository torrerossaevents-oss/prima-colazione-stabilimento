/**
 * Pedane P1 (15/12/2026): l'unico vocabolario delle pedane, della cella, del camion e di «Cerca il lotto».
 * Ogni scritta a video dei pezzi delle pedane viene da qui (architetto.md v3.1, «Vocabolario»; progetto-pezzi.json, «parole»).
 * Regole fisse: in cella «posto» è solo il cartello L (posto LA03); sul camion sempre «camion n. 4», mai «posto».
 * Una sola parola per fermarsi: FERMO. Bip e colori uguali in cella e in ufficio: 1 verde «Giusta», 2 arancione
 * «Non è quella», 3 rosso FERMO. Le parole vietate a video sono in PAROLE_VIETATE: le controlla tests/pallets-base.test.ts.
 * TRUCK_TEXT (dal camion disegnato, P10a) e TIMELINE_WORDS (da Cerca il lotto, P0) sono stati spostati qui senza cambiare
 * una lettera; lib/truck-plan.ts e lib/lot-timeline.ts li riesportano, così chi li importava non cambia.
 */

/** Scritte del camion, a video e in stampa (spostate da lib/truck-plan.ts, P10a). */
export const TRUCK_TEXT = {
  sheet: 'Foglio del camion',
  sheetUpper: 'FOGLIO DEL CAMION',
  sheets: 'Fogli del camion',
  cab: 'cabina',
  doors: 'porte',
  lift: 'SPONDA IDRAULICA',
  acrossLabel: 'Pedane affiancate',
  acrossHelp: '2 o 3 pedane una accanto all’altra, dalla cabina alle porte.',
  liftLabel: 'Sponda idraulica',
  number: (n: number) => `camion n. ${n}`,
  numbers: (first: number, last: number) => first === last ? `camion n. ${first}` : `camion n. ${first}-${last}`,
  step: (k: number, stop: number) => `Carica ${k}°: fermata ${stop}`,
  out: (count: number, stops: number[]) => `${count} ${count === 1 ? 'pedana non entra' : 'pedane non entrano'}: ${stops.length === 1 ? 'fermata' : 'fermate'} ${stops.join(', ')}`,
  free: 'libero',
  spot: (n: number, stop?: number, customer?: string, pallet?: string) => `${TRUCK_TEXT.number(n)}: ${stop ? `fermata ${stop}${customer ? `, ${customer}` : ''}` : TRUCK_TEXT.free}${pallet ? ` · ${TRUCK_TEXT.read(pallet)}` : ''}`,
  // P10b (17/12/2026): pedane lette nei numeri del camion, fila e lato, stampa per il reparto.
  read: (code: string) => `${shortCode(code)} letta`,
  /** Lati della fila guardando dalle porte, come entra il magazziniere: [destra, (centro,) sinistra]. */
  sideNames: { 2: ['destra', 'sinistra'], 3: ['destra', 'centro', 'sinistra'] } as Record<2 | 3, readonly string[]>,
  where: (row: number, side: string) => `fila ${row}, ${side}`,
  sides: 'Fila 1 = cabina; destra e sinistra guardando dalle porte',
  /** Collaudo P10b, difetto 1: fermate o mezzo cambiati dopo che delle pedane sono già sul camion (truckMovedAfterLoad). */
  movedAfterLoad: (codes: readonly string[]) => `Piano cambiato dopo il carico: ${codes.length === 1 ? `${shortCode(codes[0])} è già sul camion` : `${codes.map(shortCode).join(', ')} sono già sul camion`} e i numeri non sono più sicuri. Controlla il camion con il magazziniere.`,
  printRepartoHelp: 'Il Foglio di carico di ogni ordine, in ordine di carico, e il Foglio del camion: tutto in una stampa.',
} as const;

/** Parole della vista «Cerca il lotto» (spostate da lib/lot-timeline.ts, P0). */
export const TIMELINE_WORDS = {
  title: 'A chi, quando, quanto',
  balance: 'Dove è andato il lotto',
  when: 'Quando',
  who: 'A chi e quanto',
  produced: 'Prodotto',
  fromCodeNote: 'giorno dal codice del lotto',
  producedUnknown: 'Giorno di produzione non noto',
  noneLeft: 'nessuna partenza',
  departed: 'Partito',
  shipped: 'partiti',
  stock: 'in magazzino',
  scrapped: 'scartati',
  consumed: 'consumati',
  adjustedOut: 'rettifiche in meno',
  missing: 'mancano: da verificare',
  noDepartures: 'Nessuna partenza registrata per questo lotto.',
  inProgress: 'lavorazione in corso',
  // Pedane del lotto (P8): «Cerca il lotto» con le pedane accese.
  pallets: 'Pedane',
  palletsLeft: 'Partite',
  palletsHere: 'Ancora qui',
  palletWord: (mixed: boolean) => mixed ? 'Pedana mista' : 'Pedana',
  palletOf: (mixed: boolean, index: number, of: number) => `${mixed ? 'pedana mista' : 'pedana'} ${index} di ${of}`,
  samePallet: 'sulla stessa pedana',
  lastRead: 'ultima lettura',
  neverRead: 'mai letta',
  pending: 'da confermare',
  otherLot: 'altro lotto',
  withoutPallet: (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'} senza pedana`,
  checkNumbers: (onPallets: number, stock: number) => `Sulle pedane ${onPallets} ${onPallets === 1 ? 'cartone' : 'cartoni'}, in magazzino ${stock}: una pedana è stata spostata senza leggerla. Guarda queste pedane e leggile.`,
  checkDeparture: 'partito su una pedana che non lo dice: unione non letta',
  noPallets: 'Nessuna pedana con questo lotto.',
} as const;

/** Ultime 4 cifre di un codice pedana, come si scrivono a video: «…0031». */
export const shortCode = (code: string) => `…${code.slice(-4)}`;
const cartoniText = (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'}`;

/** Parole e frasi delle pedane (architetto.md v3.1, «Vocabolario», «Ordine delle letture», carico guidato, Magazzino dal vivo). */
export const PEDANE = {
  // Nomi
  pallet: 'pedana',
  pallets: 'pedane',
  whole: 'intera',
  rest: 'resto',
  mixed: 'mista',
  palletSheet: 'Foglio pedana',
  palletSheets: 'Fogli pedana',
  newPallet: 'PEDANA NUOVA',
  newPalletSheet: 'foglio PEDANA NUOVA',
  loadSheet: 'Foglio di carico',
  truckSheet: TRUCK_TEXT.sheet,
  place: 'posto',
  placeOf: (place: string) => `posto ${place}`,
  truckNumber: TRUCK_TEXT.number,
  cartons: cartoniText,
  // Gesti e tasti
  read: 'Leggi',
  putAway: 'Metti al posto',
  moveCartons: 'Sposta cartoni',
  load: 'Carica',
  goTo: (place: string, code: string) => `Vai al posto ${place}, pedana ${shortCode(code)}`,
  notFound: 'Non la trovo',
  ok: 'OK',
  notSo: 'Non è così',
  undoLast: 'Annulla l’ultima',
  all: 'Tutta',
  summary: 'Riepilogo',
  tapToStart: 'Tocca per iniziare',
  tapToRead: 'Tocca qui per leggere',
  readWhere: 'Leggi dove metti, oppure OK',
  // Ordine delle letture (una sola regola: [Foglio di carico] → pedana da cui togli → dove metti)
  firstPallet: 'Prima leggi la pedana',
  readAgainNew: (code: string) => `Leggi di nuovo PEDANA NUOVA ${shortCode(code)}`,
  writeOn: (n: number, code: string) => `Scrivi ${n} su ${shortCode(code)}`,
  readAgain: 'Leggi di nuovo',
  next: 'Dopo:',
  nextText: (what: string) => `Dopo: ${what}`,
  // Esiti: bip e colori uguali in cella e in ufficio
  right: 'Giusta',
  notThat: 'Non è quella',
  stop: 'FERMO',
  stopNow: 'FERMO in corso',
  // Motivi
  otherLot: 'Lotto diverso',
  lotBlocked: 'Lotto bloccato',
  // Revisione PR #89, gruppo r1 (17/12/2026). A1: uscita parziale. M3: lotto sparito. M4: lotto bloccato in parte.
  leftFrom: (n: number, code: string) => `${n} ${n === 1 ? 'cartone partito' : 'cartoni partiti'} da ${shortCode(code)}: conta`,
  notLeftWith: (code: string, exit: string) => `${shortCode(code)} caricata ma non partita con ${exit}`,
  // Revisione 89, terzo giro (gruppo t1): uscite in più volte.
  exitsTogether: (es: number[]) => `Uscite ${es.slice(0, -1).join(', ')} e ${es.at(-1)} partite insieme dalle stesse pedane: divise per codice`,
  openNoPallet: (es: number[]) => `${es.length === 1 ? `Uscita ${es[0]}` : `Uscite ${es.join(', ')}`}: nessuna pedana in uscita per i cartoni da confermare, riconta il lotto in cella`,
  notLeftRemedy: 'Se è ancora in cella: Scarica (torna in cella); se è sul camion partirà con la prossima uscita. Conta i cartoni',
  lotGone: (lot: string) => `Il lotto ${lot} non è più in giacenza: conta la pedana o chiudila`,
  lotGoneRemedy: 'In cella: conta i cartoni della pedana; se non ci sono, chiudila con un motivo',
  // Correzione del collaudo r1: storno «Non parte più», «Lotto partito diverso» e lotto trasferito (righe 17-20 di A1, M3).
  exitsTogetherBack: (n: number, codes: string) => `Uscita ${n} non parte più, ma era partita insieme ad altre uscite dalle stesse pedane (${codes}): non si sa quali sono tornate. Restano «da confermare»: leggi in cella quelle che ci sono`,
  backFromExit: (code: string, place?: string) => `${shortCode(code)} torna in cella${place ? ` (posto ${place})` : ' senza posto'}: controlla che ci sia e conta i cartoni`,
  stillGone: (code: string, n: number) => `${shortCode(code)} resta segnata partita con l’uscita ${n}: se è ancora in cella, tienila da parte fino alla partenza`,
  checkGoneDay: (day: string) => `Controlla le pedane partite il ${day}: non si sa con quale uscita sono partite`,
  lotSwapped: (n: number, from: string, to: string, codes: string) => `${n} ${n === 1 ? 'cartone' : 'cartoni'} delle pedane partite (${codes}) passati dal lotto ${from} al lotto ${to}`,
  lotAlsoInCell: (lot: string, codes: string) => `Il lotto ${lot} è anche su pedane in cella (${codes}): conta, il gestionale non toglie i cartoni da solo`,
  lotMoved: (codes: string) => `Pedane passate al lotto nella nuova area: ${codes}`,
  lotPartMoved: (lot: string, codes: string) => `Il lotto ${lot} è su pedane (${codes}) e si è spostato solo in parte: conta le pedane`,
  partBlocked: (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'} di questo lotto ${n === 1 ? 'è bloccato' : 'sono bloccati'}: chiedi all’ufficio quali separare`,
  partBlockedLot: (n: number, lot: string) => `${n} ${n === 1 ? 'cartone bloccato' : 'cartoni bloccati'} del lotto ${lot}: chiedi all’ufficio quali separare`,
  // Revisione PR #89, secondo giro (gruppo s1, 18/12/2026). A1: uscita che più combinazioni di pedane coprono; recupero.
  whichGone: (n: number, lot: string, exit: number, codes: string) => `${n} ${n === 1 ? 'cartone' : 'cartoni'} del lotto ${lot} partiti con l’uscita ${exit} da ${codes}: quali sono partite?`,
  whichGoneRemedy: 'In cella leggi quelle rimaste e poi il posto: tornano in cella',
  goneHere: (code: string, exit?: number) => `${shortCode(code)} risulta partita${exit !== undefined ? ` con l’uscita ${exit}` : ''}. Se è qui leggi il posto: torna in cella`,
  maybeGone: (exit: number) => `Da confermare: è partita con l’uscita ${exit}? Se è qui leggi il posto`,
  backHere: (code: string) => `${shortCode(code)} era segnata partita ed è in cella`,
  // D1: merce tornata da «Non parte più».
  stornoFermo: (exit: number) => `Merce non partita con l’uscita ${exit}, bloccata: portala al posto BLOCCATI`,
  // Correzione 3 89f (difetto E/F del reparto): l'uscita con una pedana caricata nella rete del lotto non parte (exitFermo).
  exitFermoNext: 'Toglila dal camion con Scarica, poi registra la partenza',
  // Correzione 4 89f (M-w del reparto): con la rete su tutte le pedane del lotto (w) Scarica non basta: lo sblocco è dell'ufficio.
  exitFermoOffice: 'Chiama l’ufficio: deve togliere il blocco del lotto',
  exitPaperFermo: (lot: string, exit: number) => `lotto ${lot}: merce tornata con l’uscita ${exit}, non si sa su quale pedana: niente partenza senza pedana`,
  archivedBack: (day: string, n: number) => `Le pedane partite il ${day} sono già in archivio: i ${n} ${n === 1 ? 'cartone tornato è senza pedana' : 'cartoni tornati sono senza pedana'}. Stampa un foglio PEDANA NUOVA e mettili al posto BLOCCATI`,
  paperNoSwap: (code: string) => `${shortCode(code)} era segnata partita a carta: se è in cella leggila e poi il posto`,
  notInOrder: 'Articolo non dell’ordine',
  expiryTooClose: 'Scadenza troppo vicina per il cliente',
  noneInCell: 'Nessuna pedana giusta in cella: chiama l’ufficio',
  /** Pedana tutta di lotto bloccato letta da sola in cella: come «Pedane da sistemare» (SISTEMA.blockedAlone). */
  blockedWhole: 'Porta la pedana intera al posto BLOCCATI',
  orderDone: 'Ordine completo',
  orderDoneNext: 'Ordine completo · Dopo: leggi il prossimo Foglio di carico, oppure Riepilogo',
  toTruck: (code: string, n: number, where?: string) => `Porta ${shortCode(code)} al camion: n. ${n}${where ? ` · ${where}` : ''}`,
  // Ufficio e Magazzino
  notRead: 'Da controllare: pedane non lette',
  toFix: 'Pedane da sistemare',
  mixedToSplit: 'Pedane miste da sciogliere',
  sheetsToPrint: (n: number) => `Fogli pedana da stampare (${n})`,
  // Produzione (P2): pedane nate oggi a fine produzione
  bornToday: (n: number) => `${n} ${n === 1 ? 'pedana nata' : 'pedane nate'} oggi`,
  printAll: 'Stampa tutti',
  sheetsOk: 'I fogli sono usciti bene?',
  bringSheets: 'Porta i fogli in reparto',
  // P3b (17/12/2026): i Fogli pedana li stampa chi segue la produzione, dalla pagina Produzione del gestionale.
  attachSheets: 'attacca i fogli alle pedane',
  printBlock: 'Stampa il blocchetto',
  printForFloor: 'Stampa per il reparto',
  follow: 'Segui il carico',
  changeLot: 'Cambia il lotto',
  updated: 'AGGIORNATO',
  copy: 'COPIA',
  blocked: 'BLOCCATI',
  off: 'Pedane spente',
  unprepareBlock: 'Annulla pronto e blocca',
  confirmLoad: 'Conferma del carico',
  findLot: 'Cerca il lotto',
  live: 'Magazzino dal vivo',
  dataOf: (when: string) => `Dati delle ${when}`,
  cannotUpdate: (when: string) => `Non riesco ad aggiornare: dati delle ${when}`,
  // Pagina Cella (iPad) e riquadro in Magazzino (P1)
  cellTitle: 'Cella',
  openCell: 'Apri la Cella',
  openCellHelp: 'Sull’iPad della cella: questo indirizzo con /cella alla fine.',
  cellOffHelp: 'Il gestionale lavora come prima. Le accende l’amministrazione dal gestionale, con #pedane alla fine dell’indirizzo.',
  cellWaiting: 'La lettura con la pistola arriva con il prossimo aggiornamento.',
  palletsTitle: 'Pedane',
  openPallets: 'Apri pedane',
  inCell: 'in cella',
  noPlace: 'senza posto',
  outgoing: 'in uscita',
  count: (n: number) => `${n} ${n === 1 ? 'pedana' : 'pedane'}`,
  // Interruttore (Configurazione)
  switchLabel: 'Pedane con codice',
  switchOn: 'accese',
  switchOff: 'spente',
  switchHelp: 'Spente: il gestionale lavora come prima. Accenderle solo con l’OK di Teo.',
  switchConfirm: 'Accendere le pedane con codice? Si potranno sempre spegnere senza perdere niente, ma dopo non si potrà più tornare alla versione di prima del gestionale.',
  switchSaved: (on: boolean) => `Pedane con codice ${on ? 'accese' : 'spente'}`,
  // Errori del server (DomainError)
  errOff: 'Pedane spente: le accende l’amministrazione dal gestionale, con #pedane alla fine dell’indirizzo.',
  errNotYet: 'Questa operazione delle pedane non è ancora disponibile.',
  errCode: 'Codice letto non valido: leggi di nuovo.',
  errPallet: 'Pedana non trovata: leggi di nuovo.',
  errRead: 'Lettura non valida: leggi di nuovo.',
} as const;

/**
 * Pagina Cella (P4, 15/12/2026): scritte della pistola, della scheda e della coda dei salvataggi. Stesse regole di PEDANE
 * («posto» solo per i cartelli L, «camion n.» verso il camion); controllate con le altre da tutteLeScritte().
 */
export const CELLA = {
  readPallet: 'Leggi la pedana',
  readPalletOrSheet: 'Leggi la pedana, oppure il Foglio di carico',
  readWhere: 'Leggi dove metti: posto, pedana o PEDANA NUOVA',
  orOk: 'oppure OK',
  readNewForFermo: 'Leggi un foglio PEDANA NUOVA per i cartoni bloccati',
  // Il cartello BLOCCATI non ha codice (pedane-foglio.tsx, SignHalf): si legge il cartello del posto dove si lascia la pedana
  // (collaudo cella leggera, 17/12/2026; prova: tests/ui/pedane-cella.mjs, passo 5c).
  readBlockedPlace: 'Lasciala sotto il cartello BLOCCATI e leggi il cartello del posto',
  // Pagina /cella (cella leggera, 17/12/2026): apertura.
  opening: 'Apro la cella…',
  openError: 'Il gestionale non risponde. Controlla la rete e riprova.',
  openRetry: 'Riprova',
  callOffice: 'Non caricarla. Chiama l’ufficio',
  placed: (code: string, place: string) => `${shortCode(code)} al posto ${place}`,
  placedDetail: (code: string, place: string, from?: string) => `Metti al posto: ${code} al posto ${place}${from && from !== place ? ` (prima ${from})` : ''}`,
  already: (code: string, place: string) => `${shortCode(code)} è già al posto ${place}`,
  closed: (code: string, into?: string) => into ? `${shortCode(code)} è chiusa: unita in ${shortCode(into)}` : `${shortCode(code)} è chiusa`,
  gone: (code: string) => `${shortCode(code)} è già partita`,
  ofOrder: (code: string, order: string) => `${shortCode(code)} è dell’ordine ${order}`,
  cannotPlace: (code: string) => `${shortCode(code)} non si mette al posto: guarda l’iPad`,
  unknown: 'Codice non conosciuto: leggi di nuovo',
  order: (n: string) => `Ordine ${n}`,
  zero: 'Zero cartoni: niente da spostare',
  undoDone: 'Ultima lettura annullata',
  undoLate: 'Sono passati più di 2 minuti: chiama l’ufficio',
  queueWaiting: (n: number) => `Da mandare: ${n}`,
  queueOffline: (n: number) => `Rete assente: ${n} da mandare, partono da sole`,
  queueSent: 'Tutto mandato',
  saveError: (why: string) => `Non salvato: ${why}`,
  changed: 'Il magazzino è cambiato: guarda di nuovo',
  goToEmpty: 'Nessuna proposta: leggi la pedana',
  lastFour: 'Ultime 4 cifre della pedana',
  cartons: (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'}`,
} as const;

/**
 * Parole vietate a video (progetto-pezzi.json, «parole»; architetto.md v3.1). Si cercano come parole intere, senza
 * badare a maiuscole e minuscole: per questo FERMA è vietata e FERMO no.
 */
export const PAROLE_VIETATE = ['unisci', 'dividi', 'accorpa', 'trasferisci', 'prelievo', 'picking', 'unità', 'strati', 'prendi', 'STOP', 'FERMA', 'dato incerto', 'foglio del mezzo', 'foglio di preparazione'] as const;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Niente lookbehind: questo file parte con la pagina e su Safari dell'iPad prima della 16.4 il lookbehind la ferma
// (tests/item-search-correzioni.test.ts). Il segno prima della parola va nel gruppo 1, la parola è il gruppo 2: stesso
// risultato della regola di prima (tests/pallets-base.test.ts, 300 testi a caso).
const VIETATE_RE = new RegExp(`(^|[^\\p{L}\\p{N}])(${PAROLE_VIETATE.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** La prima parola vietata trovata nel testo, oppure undefined. */
export function parolaVietata(text: string): string | undefined {
  return VIETATE_RE.exec(text)?.[2];
}

/** Tutte le scritte del vocabolario, con le frasi calcolate su valori di prova (per il controllo delle vietate). */
export function tutteLeScritte(): string[] {
  const out: string[] = [];
  const sample = (fn: (...a: never[]) => unknown) => {
    for (const pick of [[1, 1], [2, 5], ['LA03', 'P2612150031'], ['P2612150031', 4], ['10:30'], [4, [1, 2]], [4, 2, 'Cliente A PROVA'], [3]]) {
      try { const v = (fn as (...a: unknown[]) => unknown)(...pick); if (typeof v === 'string') out.push(v); } catch { /* firma diversa */ }
    }
  };
  for (const group of [TRUCK_TEXT, TIMELINE_WORDS, PEDANE, CELLA, FOGLI, LINEA] as Record<string, unknown>[])
    for (const value of Object.values(group)) {
      if (typeof value === 'string') out.push(value);
      else if (typeof value === 'function') sample(value as (...a: never[]) => unknown);
      else if (Array.isArray(value)) out.push(...value.filter((v): v is string => typeof v === 'string'));
    }
  return out;
}

/**
 * Fogli in ufficio (P3, 15/12/2026): coda dei Fogli pedana, blocchetto PEDANA NUOVA, fogli stampati e cartelli. Stesse
 * regole di PEDANE; controllate con le altre da tutteLeScritte() (tests/pallets-sheets.test.ts).
 */
export const FOGLI = {
  queueEmpty: 'Nessun foglio da stampare.',
  yes: 'Sì, tutti bene',
  no: 'No, stampa di nuovo',
  saved: (n: number) => `${n === 1 ? 'Foglio segnato come stampato' : `${n} fogli segnati come stampati`}`,
  blankLeft: (n: number) => `Fogli PEDANA NUOVA rimasti in reparto: ${n}`,
  blankWarn: (n: number) => n === 0 ? 'Fogli PEDANA NUOVA finiti: stampa il blocchetto.' : n === 1 ? 'Resta 1 foglio PEDANA NUOVA: stampa il blocchetto.' : `Restano ${n} fogli PEDANA NUOVA: stampa il blocchetto.`,
  blankToPrint: (n: number) => `Fogli PEDANA NUOVA da stampare (${n})`,
  blankOnlyAdmin: 'Il blocchetto lo stampa l’amministrazione.',
  blankSaved: 'Blocchetto PEDANA NUOVA pronto: 20 fogli',
  printedDetail: (codes: string[]) => `Fogli pedana stampati: ${codes.length} (${codes.map(shortCode).join(', ')})`,
  blankDetail: (n: number, first: string, last: string) => `Blocchetto PEDANA NUOVA: ${n} fogli, da ${shortCode(first)} a ${shortCode(last)}`,
  reprint: 'Stampa di nuovo un foglio',
  reprintHelp: 'Codice della pedana o ultime 4 cifre. Il foglio uscirà con COPIA, oppure AGGIORNATO se è cambiato un lotto.',
  reprintNone: 'Nessuna pedana con questo codice.',
  reprintButton: 'Stampa',
  // Foglio pedana (A4 in due metà A5 uguali)
  article: 'Articolo',
  lot: 'Lotto',
  expiry: 'Scadenza',
  cartons: 'Cartoni',
  produced: 'Prodotto il',
  mixedSheet: 'Pedana mista',
  wholeLine: (n: number) => `Totale: ${cartoniText(n)}`,
  writeHere: 'Se cambiano i cartoni scrivi qui il numero nuovo:',
  printedAt: (when: string) => `Stampato il ${when}`,
  trial: 'PROVA: foglio di esempio, non attaccarlo a una pedana vera',
  blankTitle: 'PEDANA NUOVA',
  blankHelp: 'Scrivi lotto e cartoni di ogni riga che metti su questa pedana.',
  blankFirst: 'Prima leggi la pedana da cui togli, poi questo foglio.',
  // Cartelli A5
  signs: 'Cartelli',
  signsHelp: 'Cartello d’ingresso, cartelli dei posti, BLOCCATI e CASSETTA. Si stampano su A4 in due metà A5.',
  entrySignButton: 'Cartello d’ingresso',
  entrySignTitle: 'Cella: come si legge',
  entrySign: [
    '1. Leggi la pedana da cui togli i cartoni.',
    '2. Poi leggi dove metti: posto, pedana o PEDANA NUOVA.',
    '3. Per un ordine: prima il Foglio di carico, poi vai dove dice l’iPad e fai 1 e 2.',
    '4. Un bip: va bene. Due bip: guarda l’iPad. Tre bip: FERMO.',
    '5. All’uscita guarda l’iPad: Riepilogo.',
  ] as readonly string[],
  placesLabel: 'Posti dei cartelli',
  placesHelp: 'Scrivi i posti separati da uno spazio, per esempio LA01 LA02 LB01.',
  placesButton: 'Cartelli dei posti',
  placesBad: (list: string[]) => `Non sono posti: ${list.join(', ')}`,
  placeTitle: (code: string) => `posto ${code}`,
  blockedButton: 'Cartello BLOCCATI',
  blockedHelp: 'Qui solo pedane con un lotto bloccato. Non caricarle.',
  boxButton: 'Cartello CASSETTA',
  boxTitle: 'CASSETTA',
  boxHelp: 'Fogli staccati: mettili qui. A fine turno si leggono.',
  // Errori del server
  errPrinted: 'Fogli stampati: codici non validi.',
  errCodesOver: 'Codici delle pedane finiti per oggi.',
} as const;

/**
 * Fogli pedana dalla pagina «Produzione» del gestionale (P3b, 17/12/2026; Teo, 15/12 ore 14:55): chi segue la
 * produzione preme «Stampa i fogli pedana (N)», la stampa del browser va alla stampante del reparto, la domanda, poi
 * «Dopo: attacca i fogli alle pedane». Non sull'iPad della Linea (Teo, 17/12). Stesse regole di PEDANE; controllate con
 * le altre da tutteLeScritte() (tests/pallets-linea.test.ts).
 */
export const LINEA = {
  title: PEDANE.palletSheets,
  printSheets: (n: number) => `Stampa i fogli pedana (${n})`,
  help: 'Un foglio A4 per pedana, sulla stampante del reparto.',
  sheetsOk: PEDANE.sheetsOk,
  yes: FOGLI.yes,
  no: 'No, restano da stampare',
  stillToPrint: 'I fogli restano da stampare: premi di nuovo il tasto quando la stampante è pronta.',
  next: PEDANE.nextText(PEDANE.attachSheets),
  reprint: 'Stampa di nuovo',
  saved: FOGLI.saved,
} as const;
