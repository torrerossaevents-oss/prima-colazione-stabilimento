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
  - **Etichettatrice** e **Ultimo invio alla Zebra**, con il ponte 1.4.0 o successivo. Parole vere (G3-1, 11/12/2026): il ponte sa solo che l'etichetta è uscita dalla coda di Windows del PC, non che la Zebra l'ha stampata. Per questo il riquadro si chiama «Ultimo invio alla Zebra» (prima «Ultima etichetta»), vuol dire «uscita dalla coda del PC», non «stampata», e l'etichetta si guarda sull'applicatore. Niente verde e niente «Pronta». Fino al ponte nuovo `STATO-PONTE.cmd` e i documenti del pacchetto del ponte chiamano ancora questo riquadro «Ultima etichetta».
    - **Etichettatrice**, ponte in stampa automatica e pronto: «Ultimo invio alla Zebra alle hh:mm: guarda l’applicatore» solo con una lavorazione aperta e l'ultimo invio fatto dopo il suo avvio; altrimenti «Ultimo invio alla Zebra alle hh:mm», senza «: guarda l’applicatore» (per esempio la mattina, fra l'avvio e il primo invio, l'ultimo invio è di ieri sera). Un invio di un altro giorno porta la data: «alle 18:05 del 10/12». Senza l'ora dell'invio: «Ultimo invio alla Zebra: ora non nota». In anteprima: «Solo anteprima: nessun invio alla Zebra». Un problema resta in rosso con la frase del ponte, che nomina il riquadro con il nome nuovo: «L’ultima etichetta non è partita (vedi «Ultimo invio alla Zebra»): controllare la Zebra e la coda di Windows…» e «L’ultima etichetta ha un esito incerto (vedi «Ultimo invio alla Zebra»): guardare l’applicatore prima di ristamparla…».
    - **Ultimo invio alla Zebra**: ora dell'invio, esito, lotto e IDENT. Un'etichetta tolta dalla coda dopo l'invio è «non partita: guarda l’applicatore», in rosso: la Zebra può avere già ricevuto i dati. Nel messaggio del ponte «tolta dalla coda, NON stampata» diventa «tolta dalla coda: non partita, guarda l’applicatore».
    - **Riga dell'etichetta** nella lavorazione: un invio uscito dalla coda è azzurro, «ultimo invio alla Zebra alle hh:mm (IDENT. …): guarda l’applicatore.», mai verde; tolta dalla coda dopo l'invio, in rosso, «etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. …).» (il rimedio di sempre).
    - **Ore degli invii**: tutte sull'ora del server, scritte da una sola funzione (`sentClock`, ora italiana con i minuti troncati). Con il ponte 1.4.6 le ore del ponte sono quelle del PC: la pagina le sposta dello scarto dello stesso segnale (`lastSeenAt − at`, `bridgeTimeToServer`), mai oltre l'ora del server; con il ponte nuovo, che dichiara la capability `clockSkew`, sono già ore del server e si usano così come sono. `clockSkewMs` non sposta mai un'ora (contratto, `docs/CONTRATTO-PONTE-SERVER.md`, «Orologio»).
    - «Non ancora partita, il ponte riprova» compare solo con il ponte in stampa automatica sul PC, se è l'invio ancora aperto della lavorazione e prima della sua scadenza (10 minuti, ora del server); altrimenti «non partita, non stampata», in rosso (anche con il ponte in anteprima, che non stampa mai, con la stampa spenta in Configurazione o con la lavorazione chiusa). La riga dell'etichetta nella lavorazione usa la stessa regola; con il ponte in anteprima dice di stampare da ZebraDesigner.
  - Con il ponte 1.4.4, una riga ambra in più quando un'etichetta del ponte è sparita dalla coda senza conferma: «forse stampata in ritardo», controllare l'etichetta sull'applicatore. Dal ponte 1.4.6 la riga resta 30 minuti anche dopo un'etichetta uscita, mentre il riquadro «Etichettatrice» torna a dire «Ultimo invio alla Zebra alle hh:mm…»: per questo la riga scrive l'ora dell'avviso (ora italiana, con i secondi); un caso nuovo ha un'ora nuova. La riga dell'etichetta lo ripete solo per un invio partito verso la coda (esito incerto o «NON RAGGIUNGIBILE») e non più nuovo dell'avviso, con l'IDENT. e il lotto da cercare sull'applicatore; un'etichetta scaduta o non partita dopo l'avviso resta «NON stampata», una tolta dalla coda dopo l'avviso dice «non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner».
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
  - Se intanto il ponte la manda alla Zebra (uscita dalla coda): azzurra, mai verde, «ultimo invio alla Zebra alle hh:mm (IDENT. …): guarda l’applicatore. Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.» Con esito incerto (o «forse stampata in ritardo»): ambra, guardare sull'applicatore l'etichetta con quell'IDENT. e quel lotto prima di stamparla da ZebraDesigner.
  - Accendendo la stampa automatica con una lavorazione aperta e un invio ancora valido (con l'ora del server dell'ultima lettura, se c'è), la conferma lo dice: il ponte può stamparlo; se l'etichetta è già stata stampata da ZebraDesigner, non accendere prima di quell'ora.
- **Aggiornamento** (G2-2, 12/12/2026):
  - una lettura dal vivo alla volta: la successiva parte solo dopo la fine della precedente, riuscita o no, all'intervallo qui sotto (`linePollMs` in `lib/live.ts`, solo ore del server). Una lettura dura al massimo 8 s, compresa una risposta che arriva e si ferma a metà: alla scadenza la pagina la chiude, così non resta nessuna richiesta aperta;
  - dopo «Avvia produzione» una lettura al secondo finché il ponte non aggancia la lavorazione, al massimo per 60 s dall'avvio;
  - con una lavorazione da fotocellule aperta ogni **3 s**; il ponte manda un segnale ogni 6 s, quindi il numero arriva con al massimo ~9 s di ritardo;
  - dopo 5 minuti senza cambi del ponte (lavorazione seguita e cartoni) e senza avvisi accesi ogni 10 s; al primo cambio di nuovo ogni 3 s (quindi il primo cartone dopo una pausa arriva con al massimo ~16 s di ritardo); con un avviso acceso sempre ogni 3 s;
  - senza lavorazione ogni 10 s, solo per lo stato del ponte; ogni 3 s solo mentre c'è un avviso che può cambiare presto, non per l'ambra «da correggere» dei cartoni senza lavorazione (vedi «Avvisi»);
  - con la pagina nascosta nessuna lettura; al ritorno una lettura subito;
  - la lettura dal vivo porta anche la versione dell'archivio (una riga, senza i dati) e quella del programma. La pagina rilegge tutto (lavorazioni, articoli, impostazioni) quando la versione dell'archivio cambia: la prima volta subito, poi al massimo una volta ogni 15 s, con una lettura finale per i cambi arrivati nel frattempo; mai durante un salvataggio e mai due insieme (una lettura completa ancora in corso dopo 15 s si considera ferma: non si aspetta più e non ferma le altre letture). Per sicurezza rilegge comunque tutto 2 minuti dopo l'ultima lettura completa riuscita; se i 2 minuti scadono durante un salvataggio, alla sua fine; se quella lettura resta ferma a metà, di nuovo 2 minuti dopo;
  - senza la versione (lettura dal vivo spenta o non riuscita, ultima lettura completa non riuscita, un'operazione in attesa di conferma) rilegge tutto ogni 15 s, come prima, mai durante un salvataggio;
  - errori della lettura dal vivo: al primo la pagina rilegge tutto subito, e di nuovo alla prima lettura riuscita dopo gli errori (se una lettura completa è già in corso da meno di 15 s basta quella); dal secondo errore di fila il riquadro degli errori dice cosa non va, con i testi di sempre (testo del server, «Nessuna risposta dal server entro 8 secondi.», «Connessione al server non riuscita.» o «Archivio non raggiungibile: controlla la rete dell’iPad.»); la X lo toglie fino all'errore successivo (vale solo per quella serie di errori) e sparisce da solo alla prima lettura riuscita;
  - una pagina aperta prima di una pubblicazione se ne accorge alla prima lettura dal vivo: «Pagina non aggiornata», come con la lettura completa;
  - costo (stima su carta, una pagina, 9 ore con una lavorazione aperta, 6 avvii, 1 ora senza cambi): circa 10.000–10.200 letture dal vivo e 300–570 letture complete al giorno, invece di 10.800 e 2.160; il conto è nella PR di G2-2.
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
  - **numero fermo**: se il numero non sale da 10 minuti, ambra: «Il numero non sale da N min. Se la linea gira, o hai premuto CHIUDI e non si chiude, guarda le fotocellule.». In una pausa è normale. Con il ponte 1.4.6 è l'unico avviso anche durante un CHIUDI che non si chiude: il «Perché?» ricorda che dopo il CHIUDI la lavorazione si chiude solo quando le due fotocellule sono libere.
- **Promemoria dopo una chiusura a mano (G6-3, decisione di Teo dell'11/12/2026):**
  - quando? Se una lavorazione con le fotocellule si chiude a mano e il ponte la segue ancora;
  - cosa compare: sulla schermata di avvio, in ambra, «La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.»;
  - compare solo con un segnale del ponte di meno di 30 s e sparisce quando il ponte lascia quella lavorazione;
  - non blocca «Avvia produzione»;
  - dopo una chiusura dal pulsante della linea non compare mai;
  - non è nella riga «Avvisi accesi».
- **Con il ponte nuovo** (quando sarà installato, con l'OK di Teo) si accendono anche: CHIUDI in attesa, cartoni passati senza lavorazione, fotocellula coperta da 2 minuti, il riquadro delle fotocellule nello stato del ponte e i passaggi non contati (ANOM) nell'«Ultima chiusura». Si accendono solo se il ponte dice di saperli dare.
- La riga **«Avvisi accesi: …»** nello stato del ponte dice quali avvisi sono accesi.
- **«Perché?»** spiega l'avviso e resta aperto finché l'episodio è lo stesso, anche se passa da ambra a rosso o il numero sale, e anche dopo un ritorno sulla pagina o mentre il ponte non risponde. Un episodio nuovo parte chiuso, per esempio la riga verde dopo l'aggancio o un'altra attesa dell'aggancio. Come «Ho visto», si chiude quando l'avviso sparisce con un dato fresco.
- **«Ho visto»** riduce l'avviso a una riga, senza toglierlo; «Apri» lo riapre.
  - Se cambia qualcosa (un'altra attesa dell'aggancio, il passaggio al rosso, un cartone in più senza lavorazione) l'avviso si riapre da solo.
  - «Ho visto» resta anche mentre il ponte non risponde o dopo un ritorno sulla pagina: senza un dato fresco la pagina non sa quali avvisi ci sono e non toglie niente.
  - Un avviso che sparisce con un dato fresco e poi torna si riapre, per esempio il numero fermo dopo «LOGO! non raggiungibile» per un momento: la pagina, che resta aperta per giorni, tiene solo gli avvisi presenti.
- **Dopo un cambio del ponte** (si aggancia, lascia o cambia lavorazione):
  - con la versione dell'archivio nella lettura dal vivo (G2-2) la pagina non fa letture in più: una chiusura cambia la versione e la lettura completa arriva da lì, una volta sola. L'attesa dell'avviso d'aggancio finisce alla fine della prima lettura completa partita dopo il cambio, comunque sia partita, o al tetto qui sotto;
  - senza la versione la pagina rilegge le lavorazioni subito e dopo 4 s, come prima.
  - Se il ponte lascia la lavorazione aperta qui, l'avviso d'aggancio aspetta dalla lettura che lo mostra fino alla fine della rilettura (senza la versione: della seconda): così dopo una chiusura dal pulsante il banner non lo mostra per un attimo.
  - L'attesa dura al massimo 10 s (`ALERT_LIMITS.rereadMaxMs`), con un timer suo: una rilettura che non risponde non la allunga.
  - La pagina parte dalla prima lettura del ponte. Se già lì il ponte non segue la lavorazione aperta, l'avviso compare subito. Se la lascia in una lettura dopo, anche pochi secondi dopo l'apertura della pagina o dopo un aggancio, l'avviso aspetta. Un cambio nuovo del ponte fa ripartire l'attesa.
  - Per una lavorazione diversa da quella lasciata dal ponte non si aspetta.
  - La riga del conteggio, come prima, può dire per un attimo «Ponte non ancora agganciato…» finché la pagina non vede la chiusura.
- **Orologio:** le ore degli avvisi sono ore del server, anche quelle che manderà il ponte nuovo (contratto 1.2, «Orologio»): si usano così come arrivano.
  - L'ora del server «adesso» è una sola per tutta la pagina: l'ora del server dell'ultima lettura riuscita più il tempo passato da allora. Il tempo passato si misura con un orologio che non torna indietro (`performance.now()`), mai come differenza di ore dell'iPad o del PC. Così l'orologio del PC del reparto o dell'iPad, anche se salta avanti o indietro, non sposta gli avvisi.
  - Mentre la pagina è nascosta (coperta del tutto da un'altra finestra, browser ridotto a icona, standby) la pagina non legge e il dato non invecchia: al ritorno non compare un avviso nato mentre nessuno guardava. Una finestra che la copre solo in parte non la nasconde: la pagina continua a leggere.
  - Al ritorno sulla pagina (standby dell'iPad, finestra coperta del tutto o ridotta a icona) l'ultima lettura non vale più finché non ne arriva una nuova, come all'apertura: niente avvisi calcolati sul dato vecchio e nessun numero vecchio mostrato come attuale (il conteggio dice «Lettura del conteggio dal vivo…»).
  - Sulla schermata di avvio, in quell'attesa, «Il ponte non risponde» resta com'era al ritorno, acceso o spento: niente lampi sopra «Avvia produzione». Se la lettura nuova non arriva, l'avviso compare dopo 10–15 s (`START_WARNING_GRACE_MS`, 10 s, come nella finestra di avvio dell'ufficio; la pagina controlla ogni 5 s). Un altro ritorno senza una lettura nuova non fa ripartire l'attesa.
  - Con una lavorazione aperta vale lo stesso ripiego (correzione chiesta dal PC reparto il 14/12, «le funzionalità di prima non si devono rompere»): se dopo il ritorno la lettura nuova non arriva entro 10–15 s, l'ultima lettura torna a valere, invecchiata anche del tempo dello standby (orologio della pagina), e compare «Ponte non risponde da N s» come prima della G1-3. Il conteggio dice «Il ponte non si aggiorna da N s», mai «agganciato»; gli avvisi della linea restano spenti fino alla lettura nuova.
  - Durante il ripiego (revisione del 14/12) le fotocellule dell'ultima lettura non si mostrano accanto a «Ponte non risponde»; con un ponte che non ha mai mandato niente il conteggio resta «Nessun dato dal ponte…», senza età.
  - Limiti del ripiego (note del PC reparto del 14/12):
    - due ritorni di fila senza una lettura in mezzo: l'attesa di 10–15 s non riparte dal secondo ritorno, e «Ponte non risponde» può comparire subito e lampeggiare finché arriva la lettura (non peggio di prima della G1-3);
    - il numero N usa anche l'orologio della pagina, per contare lo standby: se l'orologio del PC o dell'iPad salta in avanti, N risulta più grande del vero;
    - N può essere sotto 30 s: il ripiego parte dopo 10–15 s senza letture della pagina, non dopo i 30 s di silenzio del ponte;
    - anche la schermata di avvio, nello «Stato del ponte», mostra «Ponte non risponde» dopo il ripiego.
  - Un'ora di un altro giorno porta anche la data, per esempio «18:05 del 10/12».
- **Nessun avviso nuovo** con il ponte che non risponde (resta «Ponte non risponde»), con il LOGO! non raggiungibile (niente numero fermo, fotocellule o CHIUDI) o senza contapezzi.
- Nessun suono. Le frasi dicono solo dove guardare o la procedura di sempre.
- Soglie e frasi stanno in un solo file, `lib/line-alerts.ts`.

## «Ultima etichetta» (14/12/2026, G4-2: solo simulazione)

Teo, 10/12 e 14/12: a fine prodotto l'etichettatrice si deve fermare dopo l'etichetta dell'ultimo cartone, in automatico, e ripartire con l'etichetta del prodotto dopo. Contratto: `docs/CONTRATTO-PONTE-SERVER.md`, «G4: labelStop e printer.halt».

- **Cosa fa:** il pulsante chiede al ponte di mettere in pausa la Zebra (`~PP`) dopo l'etichetta in corso. Non stampa un'etichetta in più e non chiude la lavorazione: CHIUDI resta l'unica chiusura. Il ponte la fa ripartire (`~PS`) solo dopo che l'etichetta del prodotto dopo è uscita dalla coda di Windows. Il gestionale non manda mai comandi alla Zebra: manda solo la richiesta.
- **Quando compare il pulsante** (in una lavorazione, sotto «Cambia IDENT.»), solo con tutto questo insieme; altrimenti non c'è, senza scritte:
  - lavorazione da contapezzi con la stampa automatica possibile adesso (accesa in Configurazione, modello ancora stampabile);
  - casella «Pulsante "Ultima etichetta" sulla Linea» accesa in Configurazione → Produzione ed etichette (spenta di default, solo amministrazione);
  - ponte nuovo che dichiara la capability `labelStop` (chiave `printer.lastLabelStop` accesa sul PC del reparto), con un segnale fresco: niente pulsante con il ponte 1.4.6, con il ponte muto o dopo un ritorno sulla pagina senza letture nuove;
  - nessuna «Ultima etichetta» già chiesta in questa lavorazione e nessun fermo ancora aperto sulla linea;
  - per ora solo l'amministrazione lo vede (domanda 1 a Teo).
  Il controllo vero è sul server (`production.labelLast`): accetta solo con un heartbeat del ponte con la capability arrivato da al massimo 75 s.
- **Conferma:** «Ultima etichetta di {codice}?», «L'etichettatrice si ferma dopo l'etichetta dell'ultimo cartone e riparte da sola quando avvii il prossimo prodotto.», la regola «Premi quando l'ultimo cartone di questo prodotto ha già l'etichetta.» (costante `LAST_LABEL_RULE_TEXT`: la risposta di Teo alla domanda 2 può cambiarla), il nome dell'operatore, «Indietro» e «Sì, è l'ultima». Doppio tocco: una sola richiesta (stesso identificativo).
- **Avvisi**, nella stessa fascia degli avvisi della Linea, su ogni schermata (avvio, lavorazione di A, lavorazione di B). Uno solo alla volta. Testi esatti e regole in `lib/last-label.ts`:
  - S1 ambra, richiesta non ancora eseguita: «Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.»; dopo 2 minuti senza risposta del ponte diventa E1;
  - S2 azzurro, sulla lavorazione di A: «Comando di pausa mandato alla Zebra alle {hh:mm}. … Ora puoi premere CHIUDI.»;
  - E1 rosso (`non-eseguita`, `incerta`, o S1 scaduta): «L'etichettatrice potrebbe non essere ferma. Guarda la spia PAUSE … se NON è gialla premi PAUSE, se è gialla non toccarla. …». Sulla lavorazione di B solo finché l'etichetta di B non risulta inviata; dall'ora (senza risposta del ponte per lo stop) mai dopo la chiusura della lavorazione partita dopo quella dello stop;
  - S3 «Zebra in pausa da "Ultima etichetta" di {codice} del {gg/mm} alle {hh:mm}. …» sulla schermata di avvio e sulla lavorazione dopo: ambra lo stesso giorno, rossa dal giorno dopo (ora italiana). Dipende solo da `printer.halt` (`in-pausa`);
  - S4 verde per 3 minuti: «Comando di ripresa mandato alla Zebra alle {hh:mm}, dopo l'etichetta di {codice}: controlla che la spia PAUSE sia spenta.» Mai «ripartita»: il ponte non legge la Zebra;
  - E2 rosso (`ripresa-mancata`, due testi secondo la causa) ed E3 (`ferma-a-mano`, due testi; ambra, rosso dal giorno dopo con «Avviso aperto dal {gg/mm} alle {hh:mm}.»): restano anche dopo CHIUDI, sulle lavorazioni dopo e con il ponte muto, finché qualcuno tocca «Fatto» (`production.labelLastDone`, anche il laboratorio), al massimo 7 giorni dalla richiesta (dopo, lo stop non conta più). Con una causa sconosciuta si usa il testo prudente con la spia;
  - dopo «Annulla: non era l'ultima» (con conferma, solo in S1, S2 ed E1 e con la lavorazione di A aperta): per 3 minuti «Comando di ripresa mandato alla Zebra … controlla che la spia PAUSE sia spenta.» oppure «Annullato. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: …». Fra «Annulla» e la risposta del ponte, con la lavorazione di A ancora aperta, nessun avviso (niente S2, S3 o E1 da uno stato di prima); se il ponte legge l'Annulla quando A è già chiusa segue la ripresa normale e la Linea mostra E1, S3, S4, E2 o E3 come senza Annulla;
  - con il dato del ponte non aggiornato niente S2, S3, S4: se l'ultimo stato noto era una pausa, la riga «Ultimo stato noto: Zebra in pausa dalle {hh:mm} del {gg/mm}. Il PC del reparto non risponde.» (ambra, rossa dal giorno dopo). S1, E1, E2 ed E3 restano.
  - Ogni frase che parla del tasto PAUSE dice cosa fare in base alla spia: il tasto commuta.
- **Riga dell'etichetta nella lavorazione dopo lo stop:** finché lo stop non è annullato il gestionale non dà più invii di questa lavorazione, quindi la riga non dice «stamparla da ZebraDesigner» ma ««Ultima etichetta» richiesta: il ponte non manda altre etichette di questa lavorazione (IDENT. …).» (costante `LAST_LABEL_STOP_LINE` in `lib/label-line.ts`, testo da confermare); resta la riga dell’invio se l’etichetta attuale risulta inviata; con un esito negativo o incerto la riga lo dice («L’ultimo invio non risulta stampato con sicurezza: guarda l’applicatore. Non stampare da ZebraDesigner adesso: …», testo da confermare) e non chiede mai la stampa a mano finché lo stop non è annullato, perché con la Zebra in pausa l’etichetta uscirebbe dopo la ripresa sul primo cartone del prodotto dopo. Un IDENT. cambiato dopo lo stop non parte (riga di storico «IDENT. cambiato dopo «Ultima etichetta»: nessuna etichetta inviata»); con «Annulla» l'etichetta con il nuovo IDENT. parte subito.
- **Limiti:**
  - solo simulazione: serve il ponte nuovo (G4-3, mai installato) con la chiave `printer.lastLabelStop` accesa, che si accende solo con un OK nuovo di Teo dopo la prova sulla Zebra vera (G4-1). Nessuna prova è stata fatta sulla Zebra vera: cosa fa davvero la Zebra in pausa con l'applicatore (N1-N13 del brief) non è dimostrato;
  - «in pausa» vuol dire solo «il comando di pausa è uscito dalla coda di Windows»;
  - dopo «Annulla», con il ponte che risponde ma non manda mai `annullata` (ponte senza la funzione o difetto del ponte), la Linea non mostra nessun avviso dello stop; con il ponte muto resta «Ultimo stato noto» se l'ultima pausa nota era `in-pausa`;
  - nessuna riga di storico per `superata` né per i rifiuti di «Ultima etichetta» (il brief le chiede): il heartbeat non scrive lo stato operativo e un errore non salva niente. Da decidere con G4-3;
  - il testo della conferma di «Annulla» non è nel brief (proposta: «Il PC del reparto toglie la pausa che ha messo lui, se l’ha messa. Annulla solo se questo prodotto continua.»).

## Dati e sicurezza

- Niente foto dal 28/11/2026. Del file .nlbl l'iPad calcola solo l'impronta SHA-256: il file non va al server né a servizi esterni (al server va solo l'impronta, e solo quando non corrisponde al catalogo). Nessun servizio esterno. I file `/ocr` del vecchio lettore si copiano ancora nella build (`scripts/run-framework.mjs`) ma nessuna pagina li usa.
- Ogni operazione passa da `/api/workspace` con versione attesa e identificativo stabile. Una risposta persa lascia l'operazione «da verificare»: ripeterla non crea doppioni (ricevuta sul server).
- Valgono i profili: creare o aggiornare articoli è dell'amministrazione; avvio, conteggio e chiusura anche del laboratorio.

## Limiti

- Superati il 28/11/2026: la lettura della foto dell'etichetta e i suoi limiti. Il lettore (`lib/label-reader.ts`, `components/label-camera.tsx`) resta nel repository ma nessuna pagina lo usa, nemmeno la finestra di avvio del gestionale; i file `/ocr` si copiano ancora nella build senza essere usati. La pulizia è un pezzo a parte (vedi `STATO.md`).
- Non comanda la linea. Con la stampa automatica accesa in Configurazione, l'avvio e il cambio di IDENT. preparano l'invio che il ponte manda alla Zebra.
- Parole vere sull'etichetta (G3-1), limiti noti:
  - `docs/ETICHETTE-ZEBRA.md` (pacchetto del ponte, non toccato qui) cita ancora i testi vecchi della pagina, «Pronta…» e «Ultima etichetta»; anche `docs/CONTRATTO-PONTE.md` (pacchetto del ponte) chiama ancora il riquadro «Ultima etichetta» e `STATO-PONTE.cmd` ha ancora la riga «Ultima etichetta».
  - Con il lotto di un altro giorno la riga dell'etichetta (anche la frase della stampa spenta «le prossime si stampano da ZebraDesigner» e quella di «tolta dalla coda») e le frasi del ponte che la pagina mostra in «Ultimo invio alla Zebra» (`bridge/core/printer.mjs:95` e `:184`) dicono ancora di stamparla da ZebraDesigner, come prima: G3-1 cambia le parole, non il rimedio. Quale rimedio vale per gli operatori con il lotto di un altro giorno lo decide Teo: il PC reparto gli fa la domanda.
  - Con la stampa automatica spenta in Configurazione la riga di un invio tolto dalla coda resta «stampa automatica spenta in Configurazione: si stampa da ZebraDesigner.»; «Ultimo invio alla Zebra» dice «non partita: guarda l’applicatore».
  - L'ora dell'avviso «forse stampata in ritardo» (ponte 1.4.4–1.4.6) resta quella del PC del ponte: G3-1 porta sull'ora del server solo le ore degli invii. Con i secondi, l'ora dell'avviso deve restare uguale da una lettura all'altra per riconoscere un caso nuovo, mentre lo scarto di ogni segnale contiene anche il ritardo della rete. Anche l'ora di «Ultima chiusura» (chiusura dal pulsante della linea) è quella scritta dal ponte: con il ponte 1.4.6 l'ora del PC.
  - Con il ponte 1.4.6 l'ora di un invio è portata sull'ora del server con lo scarto di ogni segnale: a cavallo di un minuto due letture possono dire due minuti diversi. Se l'orologio del PC cambia dopo l'invio, l'ora è sbagliata dello stesso salto, mai oltre l'ora del server della lettura. Con il ponte nuovo (capability `clockSkew`) le ore sono già del server.

## Verifiche

- `tests/label-line.test.ts`: righe dell'etichetta sulla Linea e riquadro «Ultimo invio alla Zebra» (`lib/label-line.ts`), con i messaggi veri del ponte; regola fissa: mentre il ponte può ancora stampare lo stesso invio nessuna riga dice di stamparla subito. G3-1, con ore fisse: nessun esito verde né «Pronta» (stampa automatica accesa e spenta), «tolta dalla coda» nella riga e nel riquadro, le due frasi del ponte 1.4.6 confrontate con `bridge/core/printer.mjs`, ore degli invii (`sentClock`, anche a mezzanotte) e conversione sull'ora del server (`bridgeTimeToServer`: PC avanti e indietro di 2 minuti, capability dell'orologio con `clockSkewMs` ±120 000, mai oltre l'ora del server), nome della capability in `BRIDGE_CAPABILITIES`; lotto di un altro giorno (scritto a mano o continuato): le stesse parole del lotto di oggi.
- `tests/last-label.test.ts` (G4-2): pulsante «Ultima etichetta» (ogni condizione), avvisi S1-S4, E1-E3, dopo Annulla e «Ultimo stato noto», colori, cambio di giorno in ora italiana (anche quando UTC e Roma non coincidono), dato non aggiornato, ripiego della causa, frasi del tasto PAUSE; `tests/ui/linea-ultima.mjs` (archivio vuoto, dispositivo di prova, «Sì, è l'ultima», «Annulla» e «Fatto» sul server vero, `printer.halt` simulato nella lettura dal vivo; 1180×820, 820×1180 e 1600×900).
- `tests/line-alerts.test.ts`: avvisi della Linea (`lib/line-alerts.ts`), soglie, quando non compaiono, ordine e frasi; orologio della pagina spostato di un'ora avanti o indietro fra due letture e ritorno sulla pagina (`serverNowOf`).
- `tests/live.test.ts` (G2-2): ritmo della lettura dal vivo (`linePollMs`, anche con l'orologio della pagina spostato di un'ora), ripiego senza `cartonsChangedAt` (`liveChangeMark`), quando rileggere tutto (`versionReloadDue`); `tests/live-version.test.ts`: versione dell'archivio e del programma in `/api/workspace/live` (anche senza la riga e con la lettura della versione che fallisce) e `request()` con un segnale.
- `tests/ui/linea-avvisi.mjs`, con un archivio vuoto e un dispositivo di prova:
  - avvisi con il ponte 1.4.6 e con il ponte nuovo, «Perché?» e «Ho visto»;
  - attesa della rilettura senza lampi (anche pochi secondi dopo un aggancio) e solo per la lavorazione lasciata dal ponte; tetto di 10 s con una rilettura che non risponde;
  - lampi dell'avviso d'aggancio contati in quattro chiusure dal pulsante; con l'argomento `lampi` fa solo queste;
  - ritorno sulla pagina con le letture dal vivo bloccate; sulla schermata di avvio con il ponte che risponde, con il ponte che non risponde, con la lettura nuova che chiude l'attesa e dopo 36 s con la pagina nascosta;
  - «Perché?» resta aperto dopo il ritorno e mentre il ponte non risponde, e si chiude dopo «LOGO! non raggiungibile»; «Ho visto» resta mentre il ponte non risponde e si riapre dopo «LOGO! non raggiungibile»;
  - frase del numero fermo a 1180, 820 e 390 px e riga ridotta di «Ho visto»;
  - tipografia, pulsanti di almeno 44 px e nessuna sovrapposizione su iPad (orizzontale e verticale), PC del reparto e telefono;
  - misure dello spostamento della pagina quando sparisce il promemoria dopo una chiusura a mano; letture a riposo.
  - G2-2, con la versione dell'archivio nella lettura dal vivo: (a) il ponte resta sulla lavorazione chiusa a mano e ne parte un'altra: avviso d'aggancio ambra appena la pagina ha la nuova, rosso a 30 s; (b) chiusura dal pulsante: una sola lettura completa nei 15 s dopo e nessun lampo; (c) il ponte lascia la lavorazione senza chiuderla: nessuna lettura completa, avviso al tetto di 10 s; (c-bis) lo stesso con una lettura completa partita e mai finita.
- `tests/ui/overlap.mjs`, sui dati di prova inventati: anche gli avvisi del ponte 1.4.6 e il promemoria dopo una chiusura a mano, in orizzontale e in verticale.
- `tests/ui/linea.mjs`, con un archivio vuoto e dati di prova inventati, su una vista da iPad (1180×820, tocco) e da PC del reparto (1600×900):
  1-3. scelta dell'etichetta dalle cartelle, etichetta di più articoli, file .nlbl (impronta giusta e diversa), codice con due etichette;
  4. avvio con lotto automatico, IDENT. cambiato durante la lavorazione, +5 e +10;
  5. chiusura con carico di 15 cartoni;
  7. PC del reparto: stato del ponte, numeri grandi, ponte muto, chiusura dal ponte;
  8. «Ultima chiusura» fissa, carico fatto e non fatto;
  9. etichetta con la stampa automatica accesa: file .nlbl diverso, «il ponte riprova», etichetta ferma in coda, stampa spenta e riaccesa, ponte muto, «forse stampata in ritardo», lavorazione chiusa; alla fine (anche dopo un errore) la stampa automatica si rispegne e il dispositivo di prova si revoca.
     G3-1: «Etichettatrice» con l'invio di 36 ore prima (con la data, senza «guarda l’applicatore»), di adesso (con) e senza ora («ora non nota»); ponte 1.4.6 «pronta» e «inviata» con il PC 2 minuti indietro: ora dell'invio sull'ora del server, riga azzurra, niente verde né «Pronta» in tutta la pagina, testo nero o bianco con peso 400, schermate `g3-1-1180x820.png`, `g3-1-820x1180.png` e `g3-1-1600x900.png`; «tolta dalla coda» senza «NON stampata»; le due frasi del ponte, lette da `bridge/core/printer.mjs`, con il nome nuovo del riquadro; dopo la chiusura «Ultimo invio alla Zebra alle hh:mm» senza «guarda l’applicatore»; con una lavorazione a mano aperta «guarda l’applicatore» solo per un invio dopo il suo avvio. Nel punto 7 l'anteprima dice «Solo anteprima: nessun invio alla Zebra».
  10. G2-2, su una pagina con un dispositivo di prova: un salvataggio da fuori dà una sola lettura completa; «Pagina non aggiornata» alla prima lettura dal vivo con un'altra versione del programma; dopo l'avvio una lettura al secondo finché il ponte non aggancia, mai oltre 60 s; ogni 3 s agganciata, ogni 10 s dopo 5 minuti fermi; mai due letture dal vivo in volo, anche lente e con i ritorni sulla pagina; la catena riparte dopo un'eccezione, una pagina HTML con 200, un 500 e una lettura senza risposta (fermata dopo 8 s), con il riquadro degli errori dal secondo errore; una risposta che si ferma a metà è fermata e chiusa dopo 8 s e la catena va avanti, una lettura alla volta, con il riquadro ancora presente al terzo errore di fila; i 2 minuti scaduti durante un salvataggio, con una lettura completa ferma a metà in volo: nessuna lettura completa durante il salvataggio, una alla sua fine e, rimasta ferma anche quella, la successiva 2 minuti dopo; con letture complete ferme in volo un salvataggio da fuori si ricarica subito e al primo errore della lettura dal vivo la lettura completa parte subito; alla prima lettura riuscita dopo gli errori, con la versione nuova, una sola lettura completa; nessuna richiesta con la pagina nascosta.
  Il punto 6 controlla la regola tipografica e i pulsanti di almeno 44 px.
