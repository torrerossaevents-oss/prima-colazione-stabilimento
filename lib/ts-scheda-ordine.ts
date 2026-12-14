/**
 * Elenco unico dei campi della scheda per TeamSystem, nell'ordine della maschera FATTRA «Fattura immediata Ddt» di
 * TeamSystem Azienda Cloud (foto di Teo del 14/12/2026: testata, «DATI AGGIUNTIVI», «RIFERIMENTI E NOTE ANAGRAFICA»).
 * È l'unico posto dove si cambia l'ordine: scheda, «Copia la sezione», «Copia tutto» (TS_VOCI_ORDINE) e le colonne delle
 * righe (TS_RIGHE_COLONNE) lo seguono. Per riordinare basta spostare una riga.
 *
 * Righe e piede non sono ancora stati visti nelle foto: hanno posto 'ipotesi' e la scheda li segna «Ordine da confermare».
 * Nessun import: solo dati.
 */

export type TsSezione = 'testata' | 'dati-aggiuntivi' | 'riferimenti' | 'righe' | 'piede';

/**
 * Da dove viene il valore:
 * - 'copia': lo dà il gestionale, si copia in TeamSystem;
 * - 'controlla': TeamSystem lo riempie da solo (dal codice cliente; il prezzo dal suo listino); il gestionale mostra il suo
 *   valore per confronto e non lo fa copiare;
 * - 'fisso': TeamSystem lo mette già; la scheda mostra il valore che deve avere (Sez. 0, Num. 0, Dep. 0, C.t. 1), preso
 *   da questa tabella e mai dal gestionale;
 * - 'teamsystem': lo propone TeamSystem; il gestionale non ha mai un valore (pagamento, listino, IVA…);
 * - 'lascia': non serve toccarlo; si elenca in breve, senza valore.
 */
export type TsFonte = 'copia' | 'controlla' | 'fisso' | 'teamsystem' | 'lascia';

export type TsCampo = {
  sezione: TsSezione;
  /** La scritta della maschera di TeamSystem («Cli», «Sez.», «C.t.»). */
  campo: string;
  /** Spiegazione semplice accanto alla scritta. */
  parola: string;
  /** Chiave unica del campo (le 17 voci di VoceKey più quelle solo della scheda). */
  voce: string;
  fonte: TsFonte;
  /** 'foto': posto visto nelle foto della maschera; 'ipotesi': da confermare. */
  posto: 'foto' | 'ipotesi';
  aiuto?: string;
  /** Solo per fonte 'fisso': il valore che il campo deve avere in TeamSystem. */
  fisso?: string;
  /** Nella testata: il campo sta nel riquadro di destra della maschera (Data, Sez., Num., Dep., C.t.). */
  destra?: true;
};

/** Aiuto dei campi che TeamSystem riempie dal codice cliente: la scheda li raccoglie in una riga sola. */
export const TS_PROPONE = 'Lo propone TeamSystem dal codice cliente: controlla';
const PROPONE = TS_PROPONE;
const LASCIA = 'Non serve toccarlo';
/**
 * Prezzo della riga (PR H, G4): la scheda mostra il prezzo atteso del gestionale accanto a quello che propone TeamSystem.
 * Senza prezzi (laboratorio, cliente scritto a mano, articolo senza prezzo) resta l'aiuto di prima.
 */
export const TS_PREZZO_AIUTO = 'Quello scritto è il listino del gestionale, sconti del cliente esclusi; controlla che TeamSystem proponga lo stesso';
export const TS_PREZZO_AIUTO_SENZA = 'Lo propone TeamSystem dal listino: controlla';
/** Campi che in TeamSystem sono codici con la lente (Porto, Spedizione, Aspetto beni): la scheda dà la parola. */
const CODICE = 'In TeamSystem è un codice: con la lente scegli quello di questa parola';

export const TS_SEZIONI_TITOLI: Record<TsSezione, string> = {
  testata: 'Testata', 'dati-aggiuntivi': 'Dati aggiuntivi', riferimenti: 'Riferimenti e note anagrafica', righe: 'Righe', piede: 'Piede',
};

export const TS_SCHEDA: readonly TsCampo[] = [
  // Testata (foto): a sinistra «Cli» e l'anagrafica che TeamSystem riempie da solo, a destra data e numerazione.
  { sezione: 'testata', campo: 'Procedura', parola: 'Tipo di documento', voce: 'tipo', fonte: 'controlla', posto: 'foto', aiuto: 'Apri in TeamSystem la procedura di questo tipo di documento' },
  { sezione: 'testata', campo: 'Cli', parola: 'Codice cliente TeamSystem', voce: 'codiceCliente', fonte: 'copia', posto: 'foto', aiuto: 'Scrivilo in «Cli»: TeamSystem riempie da solo anagrafica, pagamento, spese di incasso e listino' },
  { sezione: 'testata', campo: 'Ragione sociale', parola: 'Nome del cliente', voce: 'ragioneSociale', fonte: 'controlla', posto: 'foto' },
  { sezione: 'testata', campo: 'Partita IVA', parola: 'Partita IVA', voce: 'partitaIva', fonte: 'controlla', posto: 'foto' },
  { sezione: 'testata', campo: 'Codice fiscale', parola: 'Codice fiscale', voce: 'codiceFiscale', fonte: 'controlla', posto: 'foto' },
  { sezione: 'testata', campo: 'Sede', parola: 'Indirizzo della sede legale', voce: 'sede', fonte: 'controlla', posto: 'foto' },
  { sezione: 'testata', campo: 'Destinazione', parola: 'Dove va la merce', voce: 'destinazione', fonte: 'controlla', posto: 'foto', aiuto: 'Se è diversa dalla sede, scegli in TeamSystem la destinazione giusta' },
  { sezione: 'testata', campo: 'Data', parola: 'Data del documento', voce: 'dataDocumento', fonte: 'teamsystem', posto: 'foto', destra: true, aiuto: 'La propone TeamSystem: controlla che sia il giorno giusto' },
  { sezione: 'testata', campo: 'Sez.', parola: 'Sezionale (serie dei numeri)', voce: 'sezionale', fonte: 'fisso', fisso: '0', posto: 'foto', destra: true },
  { sezione: 'testata', campo: 'Num.', parola: 'Numero del documento', voce: 'numero', fonte: 'fisso', fisso: '0', posto: 'foto', destra: true, aiuto: 'Lascia 0: il numero lo dà TeamSystem. Poi salvalo qui nel gestionale' },
  { sezione: 'testata', campo: 'Rag.', parola: LASCIA, voce: 'raggruppamento', fonte: 'lascia', posto: 'foto', destra: true },
  { sezione: 'testata', campo: 'Dep.', parola: 'Deposito', voce: 'deposito', fonte: 'fisso', fisso: '0', posto: 'foto', destra: true },
  { sezione: 'testata', campo: 'C.t.', parola: 'Causale del documento', voce: 'causaleTipo', fonte: 'fisso', fisso: '1', posto: 'foto', destra: true, aiuto: '1 = Vendita' },
  { sezione: 'testata', campo: 'Dep.c.', parola: LASCIA, voce: 'depositoCollegato', fonte: 'lascia', posto: 'foto', destra: true },

  // Dati aggiuntivi (foto): pagamento, banca e listino li propone TeamSystem dal codice cliente.
  { sezione: 'dati-aggiuntivi', campo: 'Cond. Pagam.', parola: 'Condizioni di pagamento', voce: 'condPagamento', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Data dec. pag.', parola: LASCIA, voce: 'dataDecPagamento', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Spese bolli', parola: LASCIA, voce: 'speseBolli', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Cond. Pag. bloccata', parola: LASCIA, voce: 'condPagBloccata', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Spese incasso', parola: 'Spese di incasso', voce: 'speseIncasso', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Banca', parola: 'Banca di appoggio', voce: 'banca', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Agenzia', parola: LASCIA, voce: 'agenzia', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Agente', parola: 'Agente', voce: 'agente', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Capozona', parola: LASCIA, voce: 'capozona', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Spesa fissa 1 e 2', parola: LASCIA, voce: 'speseFisse', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Tipo IVA', parola: 'Regime IVA del cliente', voce: 'tipoIva', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Valuta', parola: LASCIA, voce: 'valuta', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Data cambio', parola: LASCIA, voce: 'dataCambio', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Cambio', parola: LASCIA, voce: 'cambio', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Listino', parola: 'Listino dei prezzi', voce: 'listino', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Lettera di intento', parola: 'Esportatore abituale', voce: 'letteraIntento', fonte: 'teamsystem', posto: 'foto', aiuto: PROPONE },
  { sezione: 'dati-aggiuntivi', campo: 'Riferimento fattura', parola: LASCIA, voce: 'riferimentoFattura', fonte: 'lascia', posto: 'foto' },
  { sezione: 'dati-aggiuntivi', campo: 'Ns. ordine', parola: 'Riferimento del gestionale', voce: 'nsOrdine', fonte: 'copia', posto: 'ipotesi', aiuto: 'Proposta: serve a ritrovare il documento nel gestionale. Chiedi all’amministrazione se lo vuole qui' },
  { sezione: 'dati-aggiuntivi', campo: 'Vs. ordine', parola: 'Ordine del cliente (OdA)', voce: 'oda', fonte: 'copia', posto: 'foto', aiuto: 'Numero e data dell’ordine del cliente' },
  { sezione: 'dati-aggiuntivi', campo: 'Note', parola: 'Annotazioni del documento', voce: 'annotazioni', fonte: 'copia', posto: 'ipotesi' },

  // Riferimenti e note anagrafica (foto): solo il porto si scrive, il resto lo lascia TeamSystem.
  { sezione: 'riferimenti', campo: 'Commessa', parola: LASCIA, voce: 'commessa', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Fase', parola: LASCIA, voce: 'fase', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'C.d.c.', parola: LASCIA, voce: 'centroDiCosto', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Contropartite', parola: LASCIA, voce: 'contropartite', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'V.d.s.', parola: LASCIA, voce: 'vds', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Segno', parola: LASCIA, voce: 'segno', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Porto', parola: 'Chi paga il trasporto', voce: 'porto', fonte: 'copia', posto: 'foto', aiuto: CODICE },
  { sezione: 'riferimenti', campo: 'Operatore', parola: LASCIA, voce: 'operatore', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Moneta stampa', parola: LASCIA, voce: 'monetaStampa', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Moneta doc.', parola: LASCIA, voce: 'monetaDoc', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Das cumulativo', parola: LASCIA, voce: 'dasCumulativo', fonte: 'lascia', posto: 'foto' },
  { sezione: 'riferimenti', campo: 'Nr. das', parola: LASCIA, voce: 'nrDas', fonte: 'lascia', posto: 'foto' },

  // Righe (da confermare): una riga per lotto. IVA la propone TeamSystem dall'articolo. Prezzo (PR H, G4): TeamSystem lo
  // propone dal suo listino; la scheda mostra il prezzo atteso del listino del gestionale, da confrontare (non si copia).
  { sezione: 'righe', campo: 'Codice articolo', parola: 'Codice dell’articolo', voce: 'codiceArticolo', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'righe', campo: 'Descrizione', parola: 'Nome dell’articolo', voce: 'descrizione', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'righe', campo: 'Quantità', parola: 'Quantità', voce: 'quantita', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'righe', campo: 'Lotto', parola: 'Lotto', voce: 'lotto', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'righe', campo: 'TMC', parola: 'Da consumarsi entro', voce: 'tmc', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'righe', campo: 'Prezzo', parola: 'Prezzo', voce: 'prezzo', fonte: 'controlla', posto: 'ipotesi', aiuto: TS_PREZZO_AIUTO },
  { sezione: 'righe', campo: 'IVA', parola: 'Aliquota IVA', voce: 'iva', fonte: 'teamsystem', posto: 'ipotesi', aiuto: 'La propone TeamSystem dall’articolo: controlla' },

  // Piede (da confermare in FATTRA): prima i «Dati accompagnamento merce» con le parole della guida ufficiale di TeamSystem
  // (mini guida degli ordini clienti, «Dati del piede»: Spedizione, Imballo, Aspetto beni, 1^ Vettore, 2^ Vettore,
  // Destinatario; il Porto sta nei Riferimenti, come nella foto di FATTRA); poi causale, data, colli, peso ed EPAL.
  // In TeamSystem sono codici con la lente: la scheda dà la parola, il codice lo sceglie chi compila.
  { sezione: 'piede', campo: 'Spedizione', parola: 'Chi porta la merce: mezzo mittente o destinatario', voce: 'trasporto', fonte: 'copia', posto: 'ipotesi', aiuto: CODICE },
  { sezione: 'piede', campo: 'Imballo', parola: LASCIA, voce: 'imballo', fonte: 'lascia', posto: 'ipotesi' },
  { sezione: 'piede', campo: 'Aspetto beni', parola: 'Come è imballata la merce', voce: 'aspetto', fonte: 'copia', posto: 'ipotesi', aiuto: CODICE },
  { sezione: 'piede', campo: '1^ Vettore', parola: 'Trasportatore esterno', voce: 'vettore', fonte: 'teamsystem', posto: 'ipotesi', aiuto: 'Con il nostro mezzo o con il ritiro del cliente resta vuoto' },
  { sezione: 'piede', campo: '2^ Vettore', parola: LASCIA, voce: 'vettore2', fonte: 'lascia', posto: 'ipotesi' },
  { sezione: 'piede', campo: 'Destinatario', parola: 'Dove va la merce', voce: 'destinatario', fonte: 'teamsystem', posto: 'ipotesi', aiuto: 'TeamSystem la riprende dalla destinazione della testata: controlla il codice' },
  { sezione: 'piede', campo: 'Causale del trasporto', parola: 'Perché viaggia la merce', voce: 'causale', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'piede', campo: 'Data del trasporto', parola: 'Giorno del carico', voce: 'dataTrasporto', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'piede', campo: 'Colli', parola: 'Numero di cartoni', voce: 'colli', fonte: 'copia', posto: 'ipotesi' },
  { sezione: 'piede', campo: 'Peso', parola: 'Peso lordo', voce: 'peso', fonte: 'teamsystem', posto: 'ipotesi', aiuto: 'Il gestionale non conosce il peso: lo scrivi in TeamSystem se serve' },
  { sezione: 'piede', campo: 'Pedane EPAL', parola: 'Pedane consegnate', voce: 'epal', fonte: 'copia', posto: 'ipotesi' },
];
