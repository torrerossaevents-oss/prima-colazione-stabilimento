# Anagrafica clienti

Richiesta di Teo dal PC reparto, 02/12/2026; unione e pubblicazione solo con l'ok di Teo. Questa è la prima parte: anagrafica, pagina «Clienti» e import da file. La scelta tra consegna e ritiro nel nuovo ordine arriva con una PR successiva; finché non c'è, l'ordine si fa come prima.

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
| Consegna abituale | «La consegniamo noi» oppure «Ritira il cliente (a suo carico)», oppure non indicata. Il nuovo ordine la proporrà e si potrà sempre cambiare. |
| Indirizzi di consegna | Da 0 a 5, ognuno con un nome facoltativo (per esempio «Magazzino»). Diversi dalla sede legale. |
| Note | Facoltative, al massimo 300 caratteri. |
| Attivo | Un cliente disattivato non compare nei nuovi ordini; i suoi dati e lo storico restano. Si può riattivare. |

**Da completare: decisione di Teo del 02/12/2026.** Le sue parole: «elenco completo ; il cliente si puo salvare anche senza tutti i dati e deve uscire da completare ;». Quando? «Se manca qualcosa».

- Un cliente si salva e si importa anche senza tutti i dati: un dato mancante non blocca mai.
- Un valore scritto sbagliato invece è sempre un errore: cifra di controllo, CAP, provincia, segnaposto.
- Il cliente è **«da completare»** quando manca almeno una di queste cose:
  - partita IVA;
  - codice fiscale;
  - sede legale (indirizzo, CAP, comune, provincia);
  - consegna (noi o ritira);
  - con consegna «noi», almeno un indirizzo di consegna.
- La regola è una sola, `customerMissing` in `lib/domain.ts`. Il cliente da completare compare:
  - nell'elenco, con l'etichetta «Da completare» e il filtro «Da completare»;
  - nella scheda, con l'elenco di quello che manca;
  - nell'anteprima dell'import, riga per riga.
- Una consegna vuota resta «non indicata»: la chiederà il nuovo ordine.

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
codice;cod_secondario;ragione_sociale;partita_iva;codice_fiscale;sede_legale_indirizzo;sede_legale_cap;sede_legale_comune;sede_legale_prov;consegna;indirizzo_consegna;note
```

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
- partita IVA e codice fiscale mancanti;
- consegna non indicata;
- la stessa partita IVA di un altro cliente.

## Backup

I clienti fanno parte dello stato operativo, quindi:
- il backup completo li contiene;
- il ripristino li controlla con le stesse regole della scheda (codice unico, partita IVA, codice fiscale, CAP, provincia, indirizzi);
- `scripts/verify-backup.ts` riporta quanti sono e quanti sono attivi.
