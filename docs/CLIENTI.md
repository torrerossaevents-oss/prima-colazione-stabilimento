# Anagrafica clienti

Richiesta di Teo dal PC reparto, 02/12/2026; unione e pubblicazione solo con l'ok di Teo. La prima parte è l'anagrafica, con la pagina «Clienti» e l'import da file; la seconda è la scelta tra consegna e ritiro nel nuovo ordine (sezione «Nuovo ordine» qui sotto).

**Privacy.** Il repository è pubblico. I dati veri dei clienti stanno solo nell'archivio riservato del gestionale e nel backup. Non vanno mai in Git: niente codice, test, esempi, schermate, `STATO.md` o testi delle PR. Nei test e nella modalità prova ci sono solo clienti inventati, con «PROVA» nel nome e partita IVA e codice fiscale calcolati.

## Che cosa c'è per ogni cliente

| Campo | Note |
| --- | --- |
| Codice cliente | Obbligatorio e unico, è la chiave. È il codice di TeamSystem: il numero **prima** della barra nel report «Progressivi IVA clienti per elenchi». Lettere e cifre (anche `.` e `-`), al massimo 20 caratteri. |
| Codice secondario | Il numero **dopo** la barra. Si conserva soltanto. |
| Ragione sociale | Obbligatoria, al massimo 120 caratteri. |
| Partita IVA | 11 cifre, controllate con la cifra di controllo. Spazi, punti e il prefisso `IT` si tolgono da soli. |
| Codice fiscale | 16 caratteri di persona, anche per una ditta individuale, controllati con il carattere di controllo; oppure 11 cifre, controllate come la partita IVA. |
| Sede legale | Indirizzo, CAP (5 cifre), comune e provincia: la sigla italiana di 2 lettere (per esempio RM, NA, SU), oppure EE per l'estero; ogni altra sigla è un errore. Non è un indirizzo di consegna. |
| Consegna abituale | Facoltativa: «La consegniamo noi», «Ritira il cliente (a suo carico)» oppure non indicata. Nel nuovo ordine compare solo come suggerimento («Di solito: …»): la scelta si fa ogni volta. |
| Indirizzi di consegna | Da 0 a 5, ognuno con un nome facoltativo (per esempio «Magazzino»). Diversi dalla sede legale. |
| Listino | Facoltativo, da 1 a 8 come in TeamSystem; vuoto = listino predefinito delle impostazioni (5 di base). Nel file dei clienti un listino che non c'è (0, 9, un nome che non è nelle impostazioni) non blocca l'import: la riga ha un avviso e il cliente resta senza listino, quindi predefinito «da controllare» (`tests/listino-spento.test.ts`). Si sceglie nella sezione «Listino» della scheda oppure arriva con «Importa listino» del catalogo (vedi `CATALOGO.md`, «Importa listino da TeamSystem»). Colonna facoltativa «listino» anche nel file dei clienti (numero, «Listino 3» o il nome del listino). Se il file ha sia «Listino articolo» (o «listino») sia «Listino generale», vale il listino articolo; dove è vuoto vale il generale di quella riga (revisione del reparto del 17/12/2026, `tests/revisione-reparto-g5.test.ts`). |
| Sconti di TeamSystem | Fino a 3 percentuali, solo da mostrare: arrivano con «Importa listino», nella scheda sono in sola lettura e li applica TeamSystem. La scheda e l'import dei clienti non li cancellano (`tests/listino-import.test.ts`, «sconti del cliente: la scheda e l’import dell’anagrafica non li cancellano»). |
| Note | Facoltative, al massimo 300 caratteri. |
| Attivo | Un cliente disattivato non compare nei nuovi ordini; i suoi dati e lo storico restano. Si può riattivare. |

**Da completare: decisione di Teo del 02/12/2026.** Le sue parole: «elenco completo ; il cliente si puo salvare anche senza tutti i dati e deve uscire da completare ;». Quando? «Se manca qualcosa».

- Un cliente si salva e si importa anche senza tutti i dati: un dato mancante non blocca mai.
- Un valore scritto sbagliato invece è sempre un errore: cifra di controllo, CAP, provincia, segnaposto.
- Il cliente è **«da completare»** quando manca almeno una di queste cose:
  - partita IVA;
  - codice fiscale;
  - sede legale (indirizzo, CAP, comune, provincia);
  - se la consegna abituale è «noi», almeno un indirizzo di consegna.
- Il modo di consegna abituale **non** rende un cliente «da completare»: decisione di Teo del 02/12/2026, «No, toglila». È facoltativo.
- La regola è una sola, `customerMissing` in `lib/domain.ts`. Il cliente da completare compare:
  - nell'elenco, con l'etichetta «Da completare» e il filtro «Da completare»;
  - nella scheda, con l'elenco di quello che manca;
  - nell'anteprima dell'import, riga per riga.
- Una consegna abituale vuota resta «non indicata»: consegna o ritiro si sceglie comunque in ogni ordine.

**Limiti:**
- al massimo 300 clienti in tutto e 300 righe per file;
- l'anagrafica sta nello stato operativo, che ha il limite di 2 MB, e non va in archivio;
- per questo non serve una migrazione del database, e il backup completo la contiene già.

## Pagina «Clienti»

Si apre dal menu laterale, sotto «Ordini». Contiene:
- l'elenco con la ricerca per codice, ragione sociale, partita IVA, codice fiscale, comune o indirizzo;
- i filtri Attivi, Disattivati e Tutti;
- la scheda del cliente.

Solo l'amministrazione può:
- aggiungere un cliente («Nuovo cliente»);
- modificarlo («Modifica»);
- aggiungere e togliere indirizzi di consegna;
- disattivarlo o riattivarlo.

Il profilo laboratorio vede soltanto. Ogni modifica è un'operazione nello storico, nel gruppo «Ordini».

## Import da file (Configurazione → Anagrafica clienti → «Importa clienti»)

In modalità prova l'import non è disponibile: un file di clienti veri resterebbe nei dati di prova del browser e nelle loro esportazioni. Il modello si può scaricare anche in prova.

Si può importare anche dalla pagina «Clienti», con «Importa da file». I passi sono:
1. Si sceglie un file `.xlsx`, oppure un `.csv` con le colonne separate da punto e virgola, in UTF-8 con o senza BOM.
2. L'anteprima divide le righe in **nuovi**, **aggiornati** (per codice), **già uguali** e **errori**.
3. Finché c'è un errore non si importa niente.
4. La conferma è una sola operazione nello storico, con l'elenco dei clienti nuovi e aggiornati.

Con «Scarica il modello Excel» si scarica il modello: tutte le colonne sono Testo, così restano gli zeri iniziali.

### Colonne

```
codice;cod_secondario;ragione_sociale;partita_iva;codice_fiscale;sede_legale_indirizzo;sede_legale_cap;sede_legale_comune;sede_legale_prov;consegna;indirizzo_consegna;note;telefono;email;gdo;vita_residua_min;orario_consegna
```

Le ultime cinque colonne ci sono dal 11/12/2026 (vedi «Contatti, GDO e consegna»).

- Le colonne `codice` e `ragione_sociale` devono esserci sempre. La cella `ragione_sociale` è obbligatoria per un cliente nuovo; per un cliente già presente una cella vuota tiene il nome salvato. Le altre colonne possono mancare.
- Nel `codice` si può scrivere anche «1234/56»: il gestionale lo divide da solo in codice 1234 e codice secondario 56.
- Attenzione: anche una colonna intitolata «Modo di consegna» o «Consegna abituale» ora si legge come `consegna`. Un testo libero lì («Vettore», «Corriere») è un errore della riga: rinomina la colonna oppure scrivi noi o ritira. Se nel file c'è anche la colonna `consegna`, quella secondaria si ignora con un avviso; lo stesso vale per «Località» accanto a «Comune» e per «Indirizzo di consegna» accanto a `indirizzo_consegna`.
- `consegna`: solo «noi», «ritira», «ritiro» oppure le due scritte della scheda, «La consegniamo noi» e «Ritira il cliente (a suo carico)». Maiuscole e minuscole non contano. Qualsiasi altro testo è un errore della riga. Vuota vuol dire non indicata, oppure, per un cliente già presente, invariata. L'anteprima mostra la consegna letta.
- Nel `codice` si può scrivere «101/1» anche con `cod_secondario` pieno, purché dica lo stesso numero; se i due numeri sono diversi è un errore della riga.
- `indirizzo_consegna`: più indirizzi si separano con « | ». Un nome facoltativo va tra parentesi quadre all'inizio, per esempio `[Magazzino] Via di Prova 1, 00100 Città | [Bar] Piazza Prova 2`.
- Nel file **.xlsx**, partita IVA, codice fiscale e CAP che Excel ha salvato come numeri riprendono da soli gli zeri iniziali, con un avviso (da controllare nelle colonne «P.IVA / Cod. fiscale» e «CAP» dell'anteprima). Un codice cliente o secondario salvato come numero ha solo un avviso: gli zeri persi non si possono indovinare.
- In un **CSV** salvato di nuovo da Excel gli zeri iniziali sono già persi: una partita IVA, un codice fiscale di cifre o un CAP con meno cifre è un errore della riga, «zeri iniziali persi: riapri il file originale o usa il modello .xlsx».
- Una data in `note` diventa testo gg/mm/aaaa. Una data, un collegamento o un errore di Excel nelle altre colonne è un errore di quella riga.
- Le colonne che non si riconoscono vengono ignorate, con un avviso. Si riconoscono anche alcune intestazioni scritte per esteso, per esempio «Codice cliente», «Ragione sociale», «Indirizzo di consegna», «Consegna abituale», «Modo di consegna», «Località». Due intestazioni per la stessa colonna sono un errore, e il messaggio le cita come sono scritte nel file.
- In un file Excel si legge il foglio che ha le intestazioni dei clienti; gli altri fogli, anche grandi, non contano.
- Le formule non vengono eseguite: si usa il valore salvato nel file.

### Aggiornamento: mai cancellazioni

Per un cliente già presente, la riga del file aggiorna solo le **celle piene**. Una cella che sembra piena ma non contiene un valore è un errore della riga, in **ogni** colonna: per tenere il valore salvato si lascia la cella vuota. Sono segnaposto:
- una cella senza lettere né cifre («-», «.», «—», «–», «--»);
- una cella con soli caratteri invisibili;
- n/a, n.d., n/d; na e nd tranne nel codice secondario; 0 tranne nel codice secondario, dove è un numero vero;
- IT o IT- dove non hanno senso: partita IVA, codice fiscale, CAP, comune e indirizzi.
- La provincia invece si controlla con l'elenco delle sigle italiane più EE: qualsiasi altro valore (ND, IT, XX, n/a) è un errore della riga.

Uno 0 numerico in un .xlsx (il risultato tipico di un CERCA.VERT o di un collegamento a una cella vuota) è un errore della cella, mai un CAP 00000; e 00000 non è mai un CAP valido.

In pratica:
- una cella vuota tiene il valore salvato;
- gli indirizzi di consegna del file si **aggiungono** a quelli salvati. Un indirizzo uguale non si duplica, e il suo nome si aggiorna se nel file c'è;
- l'import **non cancella e non disattiva** mai nessun cliente. Un cliente che non è nel file resta com'è.

Per togliere un dato o un indirizzo si usa la scheda del cliente.

**Avvisi, che non bloccano:**
- dati mancanti («da completare»: partita IVA, codice fiscale, sede legale; con consegna abituale «noi», un indirizzo di consegna);
- la stessa partita IVA di un altro cliente.

## Contatti, GDO e consegna (dal 11/12/2026)

Telefono ed email servono per il richiamo di un lotto. «Cliente GDO» e «Vita residua minima (%)» danno un avviso sulla scheda di carico quando il TMC è troppo vicino (non cambiano la scelta dei lotti). «Orario di consegna» (es. 06:00-08:00) mette in ordine il giro in «Carichi». Colonne del file in fondo: telefono, email, gdo, vita_residua_min, orario_consegna; una cella vuota tiene il valore salvato. Il saldo EPAL non è nella scheda: sta in «Carichi › EPAL dei clienti».

- Nella scheda del cliente: sezioni «Contatti per il richiamo» (Telefono, Email) e «Grande distribuzione e consegna» (casella «Cliente della grande distribuzione (GDO)», «Vita residua minima alla consegna (%)», «Orario di consegna»). Nell'elenco dei clienti il segno «GDO» accanto al nome.
- Controlli (gli stessi per scheda, file e server, `normalizeCustomer`): telefono con sole cifre, spazi e + ( ) . / -, almeno 6 cifre; email come nome@dominio.it; vita residua intera da 1 a 100.
- Nel file: `gdo` vale «sì», «si», «x» o «gdo» (sì) oppure «no»; altro testo è un errore della riga. `vita_residua_min` accetta 70, «70%» e «70 %»; 0,7 (una cella Excel in formato percentuale) è un errore: «scrivi 70 per il 70 per cento». Intestazioni accettate anche «tel», «cellulare», «mail», «cliente gdo», «grande distribuzione», «vita residua», «vita residua minima», «orario di consegna», «fascia oraria». L'anteprima dell'import ha la colonna «Contatti e GDO».
- **Regola per tornare indietro:** il codice di prima di questa versione, alla prima modifica o import di un cliente, cancella questi cinque campi: mentre gira il codice di prima non si modificano né si importano clienti.

## Nuovo ordine: consegna o ritiro

Decisioni di Teo del 02/12/2026: «per il ritira lui o consegnamo noi mettimi la scelta ogni volta che creiamo l'ordine» e «il ritira o consegnamo noi deve uscire al momento in cui si genera l ordine».

- Nella finestra «Nuovo ordine», dopo aver scelto il cliente e prima di «Conferma e prenota», ci sono sempre i due pulsanti «Ritira il cliente (a suo carico)» e «La consegniamo noi» (sotto 700 px uno sotto l'altro). Nessuno dei due parte scelto: senza la scelta l'ordine non si registra. Lo controlla anche il server (`order.create` in `lib/domain.ts`).
- Il modo abituale del cliente compare solo come suggerimento accanto ai pulsanti («Di solito: …»).
- Con «La consegniamo noi» si sceglie l'indirizzo nella stessa finestra: uno degli indirizzi del cliente oppure «Scritto a mano». Nessun indirizzo parte scelto. Massimo 300 caratteri.
- Con «Ritira il cliente (a suo carico)» l'ordine non ha indirizzo.
- Il cliente (Teo: «creami un menu a tendina in modo da agganciare velocemente il cliente»):
  - **elenco a tendina con ricerca**: scrivendo una parte del codice di TeamSystem, di «codice/secondario», del nome (parole in qualsiasi ordine), della P.IVA o del comune, l'elenco si restringe subito. Ogni voce è «codice/secondario · ragione sociale · comune» (più «da completare» se manca qualcosa). Si usa con le frecce e Invio o toccando la voce. Si scelgono solo i clienti attivi: un disattivato che corrisponde compare in fondo, «disattivato», e non si sceglie. Un cliente «da completare» si può usare;
  - ultima voce **«Cliente non in elenco: aggiungilo»** (solo amministrazione): apre la scheda «Nuovo cliente» nella stessa finestra. Codice e ragione sociale bastano, il resto risulta «da completare». Se quello che si è scritto è un codice («9105» o «9105/1»), va nel campo codice, altrimenti nella ragione sociale. Con «Salva il cliente», o Invio in uno dei due campi, il cliente entra nell'anagrafica ed è già scelto nell'ordine; l'ordine non parte. Un codice già usato: se è di un cliente disattivato il messaggio dice di riattivarlo nella pagina Clienti e poi sceglierlo dall'elenco, se è di un cliente attivo dice di chi è;
  - **«Cliente non in anagrafica: scrivilo a mano»**: l'ordine a mano resta sempre possibile ed è segnato «Cliente non in anagrafica». Senza clienti attivi (prima dell'import, o tutti disattivati) la finestra parte da qui; per l'amministrazione c'è «Aggiungi il cliente all'anagrafica», che apre la scheda «Nuovo cliente» con il nome già scritto.
  - Con un lotto scritto nella riga (non assegnato per scadenza) e la data consigliata, anche il server rifiuta un lotto che scade prima di quella data.
  - Senza cliente (né dall'elenco né scritto a mano) l'ordine non si registra.
  - **«Cambia cliente»** toglie il cliente scelto, consegna o ritiro e indirizzo e riapre l'elenco: finché non se ne sceglie un altro l'ordine non si registra (mai per il cliente di prima). Anche passare a «Scritto a mano» svuota l'indirizzo. Il messaggio dopo la conferma dice il cliente.
- L'ordine tiene id, codice e nome del cliente com'erano al momento dell'ordine: si legge anche se poi il cliente cambia o viene disattivato.
- Sulla scheda dell'ordine, nella ricerca degli ordini, nella ricerca rapida (Ctrl K) e nell'archivio compaiono codice cliente, consegna o ritiro e indirizzo.
- Gli ordini di prima hanno solo il testo «Destinazione»: si leggono come «Destinazione (scritta a mano): …».
- **Rif. ordine del cliente (dal 11/12/2026)**: dopo consegna e indirizzo, «Rif. ordine del cliente (facoltativo)» (fino a 40 caratteri, per esempio il numero d'ordine d'acquisto della GDO) e «Data dell'ordine del cliente» (non dopo oggi). Va in bolla e nel file per TeamSystem. Senza numero la data non si salva. «Cambia cliente» toglie anche il riferimento.
- **«Copia le righe dell'ultimo ordine» (dal 11/12/2026)**: con un cliente dell'anagrafica che ha già ordini, il pulsante «Copia le righe dell'ultimo ordine (12/12, 5 righe)» riempie le righe con articoli e quantità dell'ultimo ordine non annullato del cliente (le righe per lotto sommate per articolo, compresa la parte da produrre; la data è la data consigliata di quell'ordine, se c'era). I lotti si riassegnano da capo, prima quelli che scadono prima. Se ci sono già righe scritte chiede «Sostituire le righe scritte con quelle dell'ultimo ordine?».
- **Data consigliata, facoltativa** (decisione di Teo del 02/12/2026: «Nessuna data al momento poi piu avanti quanto è tutto in lienea capiamo cosa fare . sicuramente potremmo mettere una data consigliata che ne pensi ?», poi sulla proposta «Sì, va bene»). Il campo si chiama «Data consigliata (facoltativa)»: il giorno vero lo decide il magazziniere.
  - Senza data i lotti assegnati sono quelli validi oggi, come prima.
  - Con la data si assegnano solo lotti che scadono quel giorno o dopo, o senza scadenza: un lotto che scade il giorno prima è escluso, uno che scade quel giorno è incluso. Il messaggio «disponibili solo …» dice anche quante unità scadono prima della data consigliata, e l'anteprima dei lotti nella finestra segue la stessa regola.
  - Scheda e ricerca: «Data consigliata gg/mm» oppure «Senza data». In elenco prima gli ordini con la data, per data, poi quelli senza data nell'ordine in cui sono stati creati. Un ordine senza data non è mai «in ritardo».
  - Gli ordini di prima hanno tutti una data e restano validi; nello stato un ordine senza data non ha il campo `date`.

## Backup

I clienti fanno parte dello stato operativo, quindi:
- il backup completo li contiene;
- il ripristino li controlla con le stesse regole della scheda (codice unico, partita IVA, codice fiscale, CAP, provincia, indirizzi);
- `scripts/verify-backup.ts` riporta quanti sono e quanti sono attivi.
