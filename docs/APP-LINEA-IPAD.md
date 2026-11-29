# App «Linea» per l'iPad della produzione

Richiesta di Teo del 14/11/2026: un'app sull'iPad della linea che parte dalla foto (o dal file) dell'etichetta del cartone, ricava i dati e avvia la produzione.

## Che cos'è

Un'app web installabile, non un'app dell'App Store. Si trova all'indirizzo del gestionale seguito da `/linea`. Ha la sua icona, si apre a schermo intero e usa **lo stesso archivio e lo stesso accesso** del gestionale (Cloudflare Access, codice via email).

## Installazione sull'iPad

1. Apri **Safari** e vai su `https://<indirizzo del gestionale>/linea`.
2. Entra con l'email autorizzata e il codice ricevuto via email.
3. Tocca **Condividi** (il quadrato con la freccia), poi **Aggiungi alla schermata Home**, poi **Aggiungi**.
4. Apri l'icona **Linea**. Alla prima lettura di un'etichetta l'iPad scarica il lettore (circa 13 MB, una volta sola).

## Uso

1. **Etichetta** (dal 28/11/2026, decisione di Teo: niente fotocamera).
   - Si sceglie **la cartella e poi l'etichetta**, come in ZebraDesigner. L'elenco viene dal catalogo importato in Configurazione → Modelli di etichetta, e compaiono solo le etichette abbinate a un articolo del gestionale.
   - Oppure **«Carica il file dell'etichetta (.nlbl)»**: il file si riconosce dall'impronta (SHA-256) e l'etichetta si sceglie da sola.
     - Con un'impronta diversa (file risalvato o cambiato) compaiono le etichette del catalogo con lo stesso nome, con cartella e articolo: si sceglie a mano, mai in automatico, anche se ce n'è una sola.
     - Con una di quelle etichette, scelta dall'elenco, dalla cartella o con il codice, la lavorazione parte **senza stampa automatica** (l'impronta va al server, `labelFileSha256`, e la lavorazione porta `fileMismatch`): l'etichetta si stampa da ZebraDesigner e il catalogo va rifatto sul PC del reparto. Un'altra etichetta, o un altro file, toglie l'impronta.
   - Oppure si scrive il **codice o l'EAN**.
   - Gli articoli nuovi li crea l'amministrazione nel catalogo del gestionale: dalla pagina Linea non si creano più dalla foto.
2. **Calcolati in automatico**:
   - peso del pezzo e peso netto: il peso nel nome («90g») vince sul testo letto male;
   - durata in mesi, dalla differenza tra il lotto stampato (data di produzione AAMMGG) e la scadenza stampata;
   - lotto e scadenza della nuova produzione (oggi AAMMGG, oggi + durata).
3. **Articolo**:
   - se c'è già nel catalogo (riconosciuto da EAN o codice), compare con l'anteprima dell'etichetta;
   - se l'etichetta è diversa dalla scheda (EAN, pezzi, peso, durata), l'amministrazione la aggiorna con un tocco;
   - se manca, l'amministrazione lo crea dai dati letti (unità CRT); il laboratorio vede un avviso.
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
  - **Etichettatrice** e **Ultima etichetta**, con il ponte 1.4.0 o successivo. «Non ancora partita, il ponte riprova» compare solo se è l'invio ancora aperto della lavorazione e prima della sua scadenza (10 minuti, ora del server); altrimenti «non partita, non stampata», in rosso. La riga dell'etichetta nella lavorazione usa la stessa regola.
  - Con il ponte 1.4.4, una riga ambra in più quando un'etichetta del ponte è sparita dalla coda senza conferma: «forse stampata in ritardo», controllare l'etichetta sull'applicatore.
- **Etichetta forse ferma nella coda di Windows** (avviso del ponte): ogni riga dell'etichetta aggiunge «toglierla e non accendere la Zebra finché c'è un lavoro del ponte, anche «Eliminazione in corso»», e una riga azzurra diventa ambra.
  - Se intanto il ponte riprova lo stesso invio: toglierla (Annulla), poi accendere la Zebra; il ponte riprova da solo fino all'ora scritta. Non stamparla da ZebraDesigner prima di quell'ora, a meno di spegnere la stampa automatica in Configurazione.
  - Con il ponte che non risponde resta la regola di Teo: non stamparla a mano prima dell'ora dell'invio. La riga dice solo di togliere l'etichetta ferma prima di accendere la Zebra.
- **Aggiornamento**:
  - con una lavorazione da fotocellule aperta si legge ogni **3 s**; il ponte manda un segnale ogni 6 s, quindi il numero arriva con al massimo ~9 s di ritardo;
  - senza lavorazione si legge ogni 10 s, solo per lo stato del ponte;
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

## Dati e sicurezza

- Foto e testo sono letti **sull'iPad** (`@zxing/library` per il codice a barre, `tesseract.js` con il modello italiano per il testo, entrambi Apache-2.0). I file del lettore sono serviti dal nostro dominio protetto (`/ocr`, copiati da `node_modules` a ogni compilazione da `scripts/copy-ocr-assets.mjs`). Nessun servizio esterno, nessuna foto salvata.
- Ogni operazione passa da `/api/workspace` con versione attesa e identificativo stabile. Una risposta persa lascia l'operazione «da verificare»: ripeterla non crea doppioni (ricevuta sul server).
- Valgono i profili: creare o aggiornare articoli è dell'amministrazione; avvio, conteggio e chiusura anche del laboratorio.

## Limiti

- La lettura dipende dalla foto: serve buona luce, etichetta intera e niente riflessi. I campi non letti restano vuoti con un avviso; niente viene inventato.
- Come legge: immagine portata a 3000 px sul lato lungo, prima lettura in grigio con contrasto aumentato, seconda lettura a colori solo se manca qualche dato; i dati si uniscono campo per campo. Le parole tipiche delle etichette sbagliate di una lettera vengono corrette («orudo» → «crudo») e una dicitura già presente nel catalogo viene ripresa identica.
- Sulla foto reale del Fagottino (16/11/2026), sia ridotta sia originale, l'app legge codice, descrizione articolo, dicitura in etichetta, EAN, pezzi, peso, lotto, scadenza e durata senza errori. L'IDENT. stampato viene ignorato.
- I PDF non vengono letti: si carica una foto o un'immagine.
- Non comanda la linea e non stampa etichette.

## Verifiche

- `tests/label-parse.test.ts`: testo dell'etichetta pulito, testo OCR reale della foto (con produttore e indirizzo sostituiti), errori tipici dell'OCR.
- `tests/ui/linea.mjs`: su una vista da iPad (1180×820, tocco) prova questo percorso, con un'etichetta di prova generata dalla modalità prova (il lettore dal vivo con una fotocamera simulata che inquadra l'etichetta: riconoscimento, chiusura automatica, articolo pronto all'avvio):
  1. immagine letta, con il codice a barre;
  2. articolo creato;
  3. avvio con lotto automatico;
  4. +5 e +10;
  5. chiusura con carico di 15 cartoni;
  6. regola tipografica e pulsanti di almeno 44 px.
