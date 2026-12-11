# App «Linea» per l'iPad della produzione

Richiesta di Teo del 14/11/2026: un'app sull'iPad della linea che parte dall'etichetta del cartone e avvia la produzione. Dal 28/11/2026 niente foto: vedi «Uso», punto 1.

## Che cos'è

Un'app web installabile, non un'app dell'App Store. Si trova all'indirizzo del gestionale seguito da `/linea`. Ha la sua icona, si apre a schermo intero e usa **lo stesso archivio e lo stesso accesso** del gestionale (Cloudflare Access, codice via email).

## Installazione sull'iPad

1. Apri **Safari** e vai su `https://<indirizzo del gestionale>/linea`.
2. Entra con l'email autorizzata e il codice ricevuto via email.
3. Tocca **Condividi** (il quadrato con la freccia), poi **Aggiungi alla schermata Home**, poi **Aggiungi**.
4. Apri l'icona **Linea**.

## Uso

1. **Etichetta** (dal 28/11/2026, decisione di Teo: niente fotocamera).
   - Si sceglie **la cartella e poi l'etichetta**, come in ZebraDesigner. L'elenco viene dal catalogo importato in Configurazione → Modelli di etichetta, e compaiono solo le etichette abbinate a un articolo del gestionale.
   - Oppure **«Carica il file dell'etichetta (.nlbl)»**: il file si riconosce dall'impronta (SHA-256).
     - Una sola etichetta del catalogo con quell'impronta: si sceglie da sola; se vale per più articoli, si chiede per quale.
     - Più etichette con quell'impronta: si sceglie la cartella giusta.
     - Con un'impronta diversa (file risalvato o cambiato) compaiono le etichette del catalogo con lo stesso nome, con cartella e articolo: si sceglie a mano, mai in automatico, anche se ce n'è una sola.
     - Con una di quelle etichette, scelta dall'elenco, dalla cartella o con il codice, la lavorazione parte **senza stampa automatica** (l'impronta va al server, `labelFileSha256`, e la lavorazione porta `fileMismatch`): l'etichetta si stampa da ZebraDesigner e il catalogo va rifatto sul PC del reparto.
     - Un'altra etichetta (non omonima) parte con la stampa automatica normale. L'impronta però resta in memoria fino a un altro file, alla ricarica della pagina o all'avvio: se poi si torna su una delle omonime, la lavorazione parte di nuovo senza stampa automatica.
   - Oppure si scrive il **codice o l'EAN**.
   - Gli articoli nuovi li crea l'amministrazione nel catalogo del gestionale: dalla pagina Linea non si creano più dalla foto.
2. **Calcolati in automatico**: lotto e scadenza della nuova produzione (oggi AAMMGG, oggi + durata della scheda, 12 mesi se non indicata), oppure il lotto dell'ultimo giorno di produzione entro 7 giorni con «continua il lotto».
3. **Articolo**: quello del gestionale abbinato all'etichetta (per codice). Superati il 28/11/2026, con la foto: peso e durata ricavati dal testo letto, aggiornamento della scheda e creazione dell'articolo dai dati letti.
4. **Avvio**: operatore (ricordato sull'iPad), lotto e scadenza mostrati, «Avvia produzione».
5. **In lavorazione**:
   - contatore grande con +1, +5, +10 o un numero libero;
   - con il contapezzi collegato il conteggio arriva dalla linea.
   - il numero grande mostra i **cartoni letti dalle fotocellule**, aggiornati ogni pochi secondi, con lo stato del ponte: «agganciato» (si può avviare la linea), «non ancora agganciato» (non avviare la linea) oppure «non si aggiorna da … s» (controllare il PC di linea). Il numero entra in magazzino solo alla chiusura.
6. **Chiusura**: scarti con motivo, conferma. I cartoni buoni entrano in magazzino nell'area di carico scelta in Configurazione. Se il contapezzi è fermo si indicano i cartoni contati a mano.

## Sul PC del reparto (27/11/2026)

La stessa pagina `/linea` serve anche come schermo della linea sul PC del reparto, da leggere a distanza.

- Su uno schermo largo (dai 1200 px in su, anche un Full HD con lo zoom di Windows al 150%) prodotto, lotto, scadenza e cartoni dal vivo sono molto più grandi. Sull'iPad resta tutto come prima.
- In alto c'è sempre lo **stato del ponte**:
  - **Ponte agganciato** sì/no: se c'è una lavorazione con fotocellule, dice se il ponte la sta seguendo;
  - **LOGO! raggiungibile** sì/no;
  - **ultimo segnale del ponte**, con l'ora e i secondi passati;
  - **eventi in coda**, solo se ce ne sono.
  - Se il ponte tace da più di 30 s compare la scritta rossa **«Ponte non risponde»**. Compare anche quando è il PC stesso a non raggiungere più il gestionale (rete, accesso scaduto): lo stato non resta fermo su «Sì».
  - All'avvio di una lavorazione con il contapezzi (qui e nella finestra di avvio del gestionale, con «Fotocellule tramite ponte»), se il ponte tace da più di 30 s o non ha mai mandato un segnale, sopra il pulsante di avvio compare l'avviso «Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.». Non blocca l'avvio (bloccare è una decisione di Teo): la lavorazione si apre, ma i cartoni fatti prima che il ponte la agganci non le vengono attribuiti.
  - **Etichettatrice** e **Ultimo invio alla Zebra**, con il ponte 1.4.0 o successivo. Fino al ponte 1.4.6 compreso `STATO-PONTE.cmd` e i documenti del pacchetto del ponte chiamano ancora questo riquadro «Ultima etichetta»: è lo stesso riquadro. «Non ancora partita, il ponte riprova» compare solo con il ponte in stampa automatica sul PC, se è l'invio ancora aperto della lavorazione e prima della sua scadenza (10 minuti, ora del server); altrimenti «non partita, non stampata», in rosso (anche con il ponte in anteprima, che non stampa mai, con la stampa spenta in Configurazione o con la lavorazione chiusa). La riga dell'etichetta nella lavorazione usa la stessa regola; con il ponte in anteprima dice di stampare da ZebraDesigner.
  - **Parole vere** (G3-1): la coda di Windows dice solo che i dati sono usciti dal PC, non che l'etichetta è uscita dalla Zebra. Per questo un'etichetta mandata alla Zebra non è mai verde né «Pronta»: il riquadro «Etichettatrice» e la riga dell'etichetta, azzurra, dicono «Ultimo invio alla Zebra alle hh:mm: guarda l'applicatore» (ora italiana, con la data se l'invio è di un altro giorno). Con il ponte in anteprima sul PC il riquadro «Etichettatrice» dice ancora «Pronta (solo anteprima, nessun invio)»: in anteprima niente va alla Zebra.
  - Le due frasi del ponte 1.4.6 che rimandano a «Ultima etichetta» (esito incerto e «non è stata stampata») compaiono sulla pagina con il nome nuovo: «(vedi «Ultimo invio alla Zebra»)».
  - Dopo «tolta dalla coda», o con la coda bloccata, il ponte scrive «NON RAGGIUNGIBILE», ma la Zebra può avere già ricevuto i dati. Il riquadro «Ultimo invio alla Zebra» e la riga, in rosso, dicono «non partita: guarda l'applicatore; se manca, stampala da ZebraDesigner» e non ripetono «NON stampata» come se fosse certo. Anche «Etichettatrice», subito dopo, mostra la risposta del ponte senza «NON stampata» e con «Vedi «Ultimo invio alla Zebra»». Le azioni restano quelle di oggi.
  - Restano come le scrive il ponte 1.4.6, da decidere con il PC reparto: «L’ultima etichetta non è stata stampata (vedi «Ultimo invio alla Zebra»)…», che «Etichettatrice» mostra dopo il controllo di stato seguente, e «NON PRONTA: tolte dalla coda … etichette del ponte rimaste da un invio interrotto, non stampate…».
  - **Prova finale E5, passo 9** (`docs/ETICHETTE-ZEBRA.md`, aggiornato con il pacchetto del ponte nuovo): con G3-1 pubblicato la pagina dice altre parole per gli stessi esiti (tabella da confermare dal PC reparto prima della prova):
    - «etichetta inviata» (la linea parte solo dopo) → riga «Ultimo invio alla Zebra alle hh:mm: guarda l'applicatore (IDENT. …).» e «Ultimo invio alla Zebra» «inviata»;
    - riga rossa «etichetta NON stampata: stampare da ZebraDesigner.» (Zebra spenta) → riga rossa «non partita: guarda l'applicatore; se manca, stampala da ZebraDesigner (IDENT. …).»;
    - «Etichettatrice» rossa «NON RAGGIUNGIBILE … tolta dalla coda» → la stessa risposta senza «, NON stampata», con «Vedi «Ultimo invio alla Zebra»»; poi «L’ultima etichetta non è stata stampata (vedi «Ultimo invio alla Zebra»)…»;
    - «Ultima etichetta» rossa «non inviata … NON stampata» → «Ultimo invio alla Zebra» rossa «non partita: guarda l'applicatore; se manca, stampala da ZebraDesigner»;
    - «Ultima etichetta» «inviata» (Zebra accesa) → «Ultimo invio alla Zebra» «inviata»;
    - «Etichettatrice» «Pronta: ultima etichetta uscita dalla coda alle hh:mm» → «Ultimo invio alla Zebra alle hh:mm: guarda l'applicatore», senza colore;
    - passo 10, «l'esito in «Ultima etichetta»» → «l'esito in «Ultimo invio alla Zebra»».
  - Con il ponte 1.4.4, una riga ambra in più quando un'etichetta del ponte è sparita dalla coda senza conferma: «forse stampata in ritardo», controllare l'etichetta sull'applicatore. Dal ponte 1.4.6 la riga resta 30 minuti anche dopo un'etichetta uscita, mentre il riquadro «Etichettatrice» torna a dire l'ultimo invio: per questo la riga scrive l'ora dell'avviso (ora italiana, con i secondi); un caso nuovo ha un'ora nuova. La riga dell'etichetta lo ripete solo per un invio partito verso la coda (esito incerto o «NON RAGGIUNGIBILE») e non più nuovo dell'avviso, con l'IDENT. e il lotto da cercare sull'applicatore; un'etichetta scaduta o non partita dopo l'avviso resta «NON stampata»; una tolta dalla coda dopo l'avviso dice «non partita: guarda l'applicatore; se manca, stampala da ZebraDesigner».
  - Preparato e inattivo finché Teo non approva la proposta F1 (NON RIPROVA, ramo `claude/ponte-1-4-6-proposta-20261129`): un messaggio che inizia con «NON RIPROVA:» vuol dire che il ponte ha segnato fatto l'invio e non lo stamperà più. «Ultimo invio alla Zebra» dice «non partita, non stampata» e la riga, rossa, dice la causa, di stamparla da ZebraDesigner con l'IDENT. e di avvisare l'amministrazione. I ponti 1.4.4, 1.4.5 e 1.4.6 non scrivono mai questi messaggi.
- **Etichetta forse ferma nella coda di Windows** (avviso del ponte): ogni riga dell'etichetta aggiunge «toglierla e non accendere la Zebra finché c'è un lavoro del ponte, anche «Eliminazione in corso»», e una riga azzurra diventa ambra.
  - Se intanto il ponte riprova lo stesso invio perché la coda è occupata («RIFIUTATA»): toglierla (Annulla) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»; il ponte riprova da solo fino all'ora scritta. Non stamparla da ZebraDesigner prima di quell'ora, a meno di spegnere la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima di quell'ora.
  - Con un altro errore prima dell'invio (file del modello mancante, modello diverso dal catalogo, nome non valido, composizione) la riga dice la causa, che il ponte riprova fino all'ora scritta, e aggiunge la frase della coda.
  - Con il ponte che non risponde resta la regola di oggi, finché Teo non decide (F2): non stamparla a mano prima dell'ora dell'invio. La riga dice solo di toglierla e di accendere la Zebra quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso».
- **Ponte che non risponde con l'ultima modalità anteprima (o spenta)**, prima dell'ora dell'invio: «non stamparla a mano prima delle hh:mm», anche con un errore prima dell'invio, perché un ponte ripartito in automatica stamperebbe lo stesso invio. Dopo quell'ora si stampa da ZebraDesigner. Se Teo decide di stampare subito (F2), questa riga cambia.
- **Errore prima dell'invio dopo l'ora dell'invio** (per esempio il file del modello mancante): finché il ponte non segna l'invio «scaduto» la riga rossa «etichetta NON stampata» scrive anche la causa (con il ponte che non risponde resta così); alla lettura dopo del ponte la riga torna «etichetta NON stampata: stampare da ZebraDesigner.» e la causa resta in «Ultimo invio alla Zebra» (dal ponte 1.4.6, «Ultimo errore: …»).
- **Stampa automatica spenta in Configurazione con una lavorazione aperta** (comportamento di oggi; decisione F17 di Teo aperta): lo spegnimento non chiude l'invio già fatto.
  - Se il ponte, in automatica sul PC, non ha ancora chiuso l'invio (rifiutata, errore prima dell'invio o invio mai ricevuto) e l'ora dell'invio non è passata, la riga è ambra: aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra», perché il ponte può avere già in invio quell'etichetta; non riaccendere la stampa automatica prima dell'ora scritta con quella lavorazione aperta, o il ponte la stamperebbe anche lui. Con il ponte che non risponde «Ultimo invio alla Zebra» non si vede: dopo 2 minuti si guarda sull'applicatore l'etichetta con quell'IDENT. e quel lotto. Se dopo lo spegnimento il catalogo è cambiato (riaccesa, l'invio non ripartirebbe) la riga non dice «Non riaccendere…».
  - Le ore («fino alle», «non prima delle») sono arrotondate per eccesso al minuto: si riaccende dal minuto scritto, non prima.
  - Se intanto l'etichetta risulta inviata: azzurra, «Ultimo invio alla Zebra alle hh:mm: guarda l'applicatore (IDENT. …)», e le prossime si stampano da ZebraDesigner. Con esito incerto (o «forse stampata in ritardo»): ambra, guardare sull'applicatore l'etichetta con quell'IDENT. e quel lotto prima di stamparla da ZebraDesigner.
  - Accendendo la stampa automatica con una lavorazione aperta e un invio ancora valido (con l'ora del server dell'ultima lettura, se c'è), la conferma lo dice: il ponte può stamparlo; se l'etichetta è già stata stampata da ZebraDesigner, non accendere prima di quell'ora.
- **Aggiornamento**:
  - con una lavorazione da fotocellule aperta si legge ogni **3 s**; il ponte manda un segnale ogni 6 s, quindi il numero arriva con al massimo ~9 s di ritardo;
  - senza lavorazione si legge ogni 10 s, solo per lo stato del ponte; ogni 3 s solo mentre c'è un avviso che può cambiare presto, non per l'ambra «da correggere» dei cartoni senza lavorazione (vedi «Avvisi»);
  - quando il ponte chiude o prende una lavorazione la pagina si ricarica subito, invece di aspettare il giro di 15 s;
  - costo: circa 1.200 letture all'ora per schermo aperto, entro i limiti gratuiti di Cloudflare insieme ai segnali del ponte.
- **Ultima chiusura** (riquadro fisso): dopo una chiusura dal pulsante della linea compare «Ultima chiusura: ore hh:mm – N cartoni – lotto X» con l'esito del carico a magazzino. Resta finché non parte la lavorazione successiva, anche se si ricarica la pagina.
  - Carico fatto: quantità, lotto e area.
  - Carico **NON** fatto: bianco su rosso, con il motivo e cosa fare. I motivi sono area di carico non impostata, carico automatico disattivato, oppure nessun cartone buono da caricare (questo non è un errore).
  - Al posto dell'avviso «Chiusa dal contapezzi» che spariva dopo 4 s.
- **Schermo intero**: il pulsante con le quattro frecce in alto, dove il browser lo consente; sull'iPad non compare.
- **Apertura automatica all'accensione** (Edge come app): conviene aprire direttamente `/linea`, cioè `msedge.exe --app=https://<indirizzo del gestionale>/linea --start-fullscreen`.
  - Usare il profilo normale di Edge, **non** `--kiosk`: il kiosk usa una navigazione privata e chiederebbe il codice di Cloudflare Access a ogni avvio.
  - Dal pulsante in alto a destra si passa al gestionale completo.

## Avvisi (11/12/2026, G1-3 e G6-3)

Sull'iPad e sul PC del reparto, sotto la barra in alto, compare una fascia fissa con gli avvisi del ponte. Resta visibile anche scorrendo la pagina.

- **Con il ponte 1.4.6 sono accesi due avvisi:**
  - **aggancio**: all'avvio di una lavorazione con le fotocellule, «Ponte non ancora agganciato a questa lavorazione: non avviare la linea.», ambra e dopo 30 s rosso.
    - Se il ponte lascia la lavorazione dopo l'avvio, i 30 s contano da quando l'ha lasciata: succede per esempio dopo una chiusura dal pulsante non ancora arrivata al gestionale.
    - Se il ponte segue un'altra lavorazione, i 30 s contano dall'avvio.
    - Appena il ponte si aggancia, con il LOGO! raggiungibile, diventa per 2 minuti una riga verde «Ponte agganciato: i cartoni vengono contati.»;
  - **numero fermo**: se il numero non sale da 10 minuti, ambra: «Il numero non sale da N min. Se la linea gira, una fotocellula può essere coperta: guarda le fotocellule.». In una pausa è normale.
- **Promemoria dopo una chiusura a mano (G6-3, decisione di Teo dell'11/12/2026):**
  - quando? Se una lavorazione con le fotocellule si chiude a mano e il ponte la segue ancora;
  - cosa compare: sulla schermata di avvio, in ambra, «La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.»;
  - compare solo con un segnale del ponte di meno di 30 s e sparisce quando il ponte lascia quella lavorazione;
  - non blocca «Avvia produzione»;
  - dopo una chiusura dal pulsante della linea non compare mai;
  - non è nella riga «Avvisi accesi».
- **Con il ponte nuovo** (quando sarà installato, con l'OK di Teo) si accendono anche: CHIUDI in attesa, cartoni passati senza lavorazione, fotocellula coperta da 2 minuti, il riquadro delle fotocellule nello stato del ponte e i passaggi non contati (ANOM) nell'«Ultima chiusura». Si accendono solo se il ponte dice di saperli dare.
- La riga **«Avvisi accesi: …»** nello stato del ponte dice quali avvisi sono accesi.
- **«Perché?»** spiega l'avviso e resta aperto finché l'episodio è lo stesso, anche se passa da ambra a rosso o il numero sale. Un episodio nuovo parte chiuso, per esempio la riga verde dopo l'aggancio o un'altra attesa dell'aggancio. **«Ho visto»** lo riduce a una riga, senza toglierlo; «Apri» lo riapre. Se cambia qualcosa (un'altra attesa dell'aggancio, il passaggio al rosso, un cartone in più senza lavorazione) l'avviso si riapre da solo.
- **Dopo un cambio del ponte** (si aggancia, lascia o cambia lavorazione) la pagina rilegge le lavorazioni subito e dopo 4 s. Se il ponte ha lasciato la lavorazione aperta qui, fino alla seconda lettura l'avviso d'aggancio aspetta, al massimo 12 s: così dopo una chiusura dal pulsante non compare per un attimo. All'apertura della pagina e dopo un aggancio non si aspetta.
- **Orologio:** le ore degli avvisi sono ore del server, anche quelle che manderà il ponte nuovo (contratto 1.2, «Orologio»). L'orologio del PC del reparto o dell'iPad non sposta gli avvisi. Un'ora di un altro giorno porta anche la data, per esempio «18:05 del 10/12».
- **Nessun avviso nuovo** con il ponte che non risponde (resta «Ponte non risponde»), con il LOGO! non raggiungibile (niente numero fermo, fotocellule o CHIUDI) o senza contapezzi.
- Nessun suono. Le frasi dicono solo dove guardare o la procedura di sempre.
- Soglie e frasi stanno in un solo file, `lib/line-alerts.ts`.

## Dati e sicurezza

- Niente foto dal 28/11/2026. Del file .nlbl l'iPad calcola solo l'impronta SHA-256: il file non va al server né a servizi esterni (al server va solo l'impronta, e solo quando non corrisponde al catalogo). Nessun servizio esterno. I file `/ocr` del vecchio lettore si copiano ancora nella build (`scripts/run-framework.mjs`) ma nessuna pagina li usa.
- Ogni operazione passa da `/api/workspace` con versione attesa e identificativo stabile. Una risposta persa lascia l'operazione «da verificare»: ripeterla non crea doppioni (ricevuta sul server).
- Valgono i profili: creare o aggiornare articoli è dell'amministrazione; avvio, conteggio e chiusura anche del laboratorio.

## Limiti

- Superati il 28/11/2026: la lettura della foto dell'etichetta e i suoi limiti. Il lettore (`lib/label-reader.ts`, `components/label-camera.tsx`) resta nel repository ma nessuna pagina lo usa, nemmeno la finestra di avvio del gestionale; i file `/ocr` si copiano ancora nella build senza essere usati. La pulizia è un pezzo a parte (vedi `STATO.md`).
- Non comanda la linea. Con la stampa automatica accesa in Configurazione, l'avvio e il cambio di IDENT. preparano l'invio che il ponte manda alla Zebra.

## Verifiche

- `tests/label-line.test.ts`: righe dell'etichetta sulla Linea e riquadro «Ultimo invio alla Zebra» (`lib/label-line.ts`), con i messaggi veri del ponte; regola fissa: mentre il ponte può ancora stampare lo stesso invio nessuna riga dice di stamparla subito. Parole vere (G3-1): nessuna riga è mai verde né dice «Pronta», le due frasi del ponte 1.4.6 lette da `bridge/core/printer.mjs` compaiono con il nome nuovo, «tolta dalla coda» non dice «NON stampata».
- `tests/line-alerts.test.ts`: avvisi della Linea (`lib/line-alerts.ts`), soglie, quando non compaiono, ordine e frasi.
- `tests/ui/linea-avvisi.mjs`, con un archivio vuoto e un dispositivo di prova: avvisi con il ponte 1.4.6 e con il ponte nuovo, «Perché?» e «Ho visto», tipografia, pulsanti di almeno 44 px e nessuna sovrapposizione su iPad (orizzontale e verticale), PC del reparto e telefono, letture a riposo.
- `tests/ui/linea.mjs`, con un archivio vuoto e dati di prova inventati, su una vista da iPad (1180×820, tocco) e da PC del reparto (1600×900):
  1-3. scelta dell'etichetta dalle cartelle, etichetta di più articoli, file .nlbl (impronta giusta e diversa), codice con due etichette;
  4. avvio con lotto automatico, IDENT. cambiato durante la lavorazione, +5 e +10;
  5. chiusura con carico di 15 cartoni;
  7. PC del reparto: stato del ponte, numeri grandi, ponte muto, chiusura dal ponte;
  8. «Ultima chiusura» fissa, carico fatto e non fatto;
  9. etichetta con la stampa automatica accesa: file .nlbl diverso, «il ponte riprova», parole vere (G3-1: un invio senza verde né «Pronta» nella riga, in «Etichettatrice» e in «Ultimo invio alla Zebra», testo nero 400, «tolta dalla coda» senza «NON stampata», le due frasi del ponte 1.4.6 con il nome nuovo), etichetta ferma in coda, stampa spenta e riaccesa, ponte muto, «forse stampata in ritardo», lavorazione chiusa; alla fine (anche dopo un errore) la stampa automatica si rispegne e il dispositivo di prova si revoca.
  Il punto 6 controlla la regola tipografica e i pulsanti di almeno 44 px.
