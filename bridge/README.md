# Ponte LOGO! ↔ gestionale — pacchetto per il PC dello stabilimento

Versione del 20 novembre 2026, per il LOGO! 24CE 8.4 del progetto PC-CC01 (fotocellule su I3 e I4, pulsante su I1). Il ponte è un programma che gira sul PC vicino alla linea: legge il contatore del LOGO! sulla rete locale e manda le chiusure delle lavorazioni al gestionale.

## Stato sull'impianto al 20 novembre 2026

- Programma conta-cartoni caricato sul LOGO! (`docs/PROGRAMMA-LOGO-24CE.md`).
- Ingressi **I1, I3 e I4 verificati**. Un filo allentato su I3 è stato trovato e sistemato.
- **Lettura Modbus verificata**: i registri letti coincidono con TOT, CHIUS e ANOM del display. La porta Modbus si trova provando le porte da 502 a 510 (sull'impianto non era la 502).
- **Ponte collegato al gestionale** con il token del dispositivo e il token di servizio di Cloudflare Access.
- **Prima chiusura dal pulsante della linea: 6 cartoni**, uguali al conteggio a mano; evento confermato dal gestionale.
- **Collaudo in corso**: almeno 100 cartoni contati anche a mano e i casi particolari di `docs/COLLEGAMENTO-LOGO.md`. Fino al suo esito non ci si fida del conteggio.

Il conteggio dei cartoni lo fa il **LOGO!**, con il programma di `docs/PROGRAMMA-LOGO-24CE.md`. Il ponte non conta i sensori: legge il numero totale del LOGO! e fa le differenze. Il conteggio non sostituisce arresti o sicurezze della macchina, e il pulsante di chiusura non è un arresto.

## Stato, in tre colonne

| Simulato e testato (su PC, senza hardware) | Implementato, da verificare sull'impianto | Non implementato |
| --- | --- | --- |
| Logica dei sensori `00→10→11→01→00`, soste, arretramenti, salti, rimbalzi (`core/sensors.mjs`, riferimento per il programma LOGO!) | Programma LOGO! conta-cartoni: ingressi e prima chiusura verificati il 20/11/2026, soste, arretramenti e salti da collaudare. Lettura Modbus del LOGO! reale: verificata il 20/11/2026 | |
| Contatore cumulativo, baseline, superamento del limite, contatore diminuito, letture corrotte (`core/counter.mjs`) | Lettura del contatore a 32 bit «doppia» durante il moto | |
| Chiusura con pulsante: attesa sensori liberi, salvataggio unico in SQLite, riscontro, nuova baseline, pressione ripetuta ignorata | Scrittura del riscontro sul LOGO! (funzioni 06/16), **spenta per default** | Registrazione come servizio di Windows (si usa l'Utilità di pianificazione) |
| Coda eventi con ritentativi, stesso `eventId`, tabella delle risposte del contratto (`core/transmitter.mjs`) | Collegamento al gestionale reale (`/api/devices/production`, token del dispositivo, token di servizio di Access): prima chiusura confermata il 20/11/2026; Internet assente e ritentativi da provare sull'impianto | Apertura di lavorazioni dal PC (non prevista: si aprono nel gestionale) |
| Internet assente, PLC non raggiungibile, PLC riavviato, PC riavviato (simulati) | File `.cmd` per Windows: scritti e controllati su Linux, da confermare uno per uno sul PC della linea durante il collaudo | |
| Backup e ripristino dell'archivio (`backup.mjs`) | Avvio automatico con l'Utilità di pianificazione (istruzioni sotto, non eseguite) | |

## Prova di oggi: simulazione (nessun hardware)

Serve Node.js 22.13 o superiore. Estrarre tutto lo ZIP in una cartella (vanno bene anche percorsi con spazi).

**Node.js portatile** (cartella estratta, senza installazione): cercare in Windows «variabili d'ambiente» → **Modifica le variabili d'ambiente relative al tuo account** → variabile **Path** dell'utente → **Modifica** → **Nuovo** → la cartella di Node (quella che contiene `node.exe`). Aprire un **nuovo** prompt dei comandi e controllare con `node --version`.

1. Doppio clic su `bridge\AVVIA-PROVA.cmd`. È la simulazione di protocollo completa: lavorazione A da 200 cartoni, B da 150, con sosta, arretramenti, rimbalzi, Internet perso a metà, riavvio del programma, riavvio del PLC. Alla fine deve comparire `SIMULAZIONE SUPERATA` e il totale **350**. Il rapporto `RISULTATO-SIMULAZIONE.json` è marcato `"tipo": "SIMULAZIONE"`.
2. (Facoltativo) Doppio clic su `bridge\AVVIA-SERVIZIO-SIMULAZIONE.cmd`: il servizio gira «dal vivo» con un PLC finto che produce un cartone ogni 0,3 secondi e chiude ogni 20. Si ferma con Ctrl+C. Con `STATO-PONTE.cmd` → `S` si vede lo stato.

Dal terminale, dalla cartella che contiene `bridge`:

```sh
node bridge/simulate.mjs                 # simulazione di protocollo con rapporto finale
node bridge/service.mjs --simulazione    # servizio in simulazione (Ctrl+C per fermare)
node --test bridge/tests/*.test.mjs      # test automatici
```

`service.test.mjs` lancia anche `service.mjs --impianto` con il file di esempio `ponte.config.example.json`: deve essere rifiutato («non parte»), perché il file di esempio non ha i dati dell'impianto. Non tocca il LOGO! né il gestionale.

I dati della simulazione stanno in una cartella temporanea o in `bridge\data\simulazione`, separati dall'impianto: l'archivio di simulazione non può essere aperto in modalità impianto.

## File per Windows

| File | A cosa serve |
| --- | --- |
| `AVVIA-PROVA.cmd` | Simulazione di protocollo con rapporto finale. |
| `AVVIA-SERVIZIO-SIMULAZIONE.cmd` | Servizio con PLC e gestionale finti. |
| `AVVIA-SERVIZIO-IMPIANTO.cmd` | Servizio sull'impianto. Rifiuta di partire se manca un dato. Con `/automatico` è adatto all'Utilità di pianificazione. |
| `STATO-PONTE.cmd` | Mostra l'ultimo stato (PLC, Internet, lavorazione, coda). |
| `BACKUP-ARCHIVIO.cmd` | Copia coerente dell'archivio dell'impianto (`VACUUM INTO`), anche a servizio acceso. |
| `RIPRISTINA-ARCHIVIO.cmd` | Ripristino da un backup (servizio fermo). Si può trascinare il file di backup sopra il `.cmd`. |
| `INSTALLA-AVVIO-AUTOMATICO.cmd` | Avvio automatico del ponte all'accesso a Windows e backup giornaliero (Utilità di pianificazione). |
| `RIMUOVI-AVVIO-AUTOMATICO.cmd` | Toglie l'avvio automatico e il backup giornaliero. |
| `LEGGI-LOGO.cmd` | Lettura diagnostica del solo contatore, a linea ferma (usa `logo.config.local.json`; modello `logo.config.24ce.json`). |
| `PROVA-INGRESSI.cmd` | Mostra dal vivo pulsante (I1) e fotocellule A (I3) e B (I4). Sola lettura, funzione Modbus 02. |
| `IMPOSTA-INTERVALLI.cmd` | Dal ponte 1.4.8. Cambia solo `intervals.heartbeatMs` e `intervals.syncMs` di `ponte.local.json` (vedi «Cambiare gli intervalli»). |

**Importante:** questi `.cmd` sono stati scritti e controllati in un ambiente Linux. Ogni file va confermato sul PC dello stabilimento prima di affidarsi a esso.

## Cambiare gli intervalli (dal ponte 1.4.8)

`IMPOSTA-INTERVALLI.cmd 2000 10000` (prima il heartbeat, poi il sync, in millisecondi) cambia **solo** `intervals.heartbeatMs` (ogni quanto il ponte manda lo stato con il numero dei cartoni) e `intervals.syncMs` (ogni quanto chiede al gestionale la lavorazione attiva). Senza numeri mostra i valori di adesso e li chiede; Invio lascia quello di prima. Il resto di `ponte.local.json` non cambia.
- Stampa solo i due valori, prima e dopo: mai indirizzi, token o altri campi.
- Prima di scrivere salva una copia del file (`ponte.prima-AAAAMMGG-hhmmss.local.json`, nella stessa cartella, fuori da Git) e controlla i valori con le regole del ponte (syncMs 1000-600000, heartbeatMs 1000-85000). Con un valore sbagliato risponde «NON MODIFICATO» e il file resta com'era.
- Un heartbeat **sotto 5000** lo accetta solo se il gestionale salva già un numero cambiato dopo 1 s (A2, 17/12/2026): lo chiede al gestionale con una lettura della lavorazione attiva, con le credenziali del ponte. Se il gestionale non risponde o è quello di prima, rifiuta: con il gestionale di prima un segnale ogni meno di 5 s non verrebbe salvato.
- Non cambia il conteggio, la chiusura o le etichette. Il ponte legge gli intervalli solo all'avvio: dopo si riavvia il ponte come al punto 3 di «Verifica dopo l'installazione» (con la stampa delle etichette accesa: prima interruttore spento e 2 minuti di attesa, `docs/ETICHETTE-ZEBRA.md`, «Come si cambia e si riavvia il ponte»). **Non servono i diritti di amministratore**: l'attività pianificata gira con l'utente del PC (Interactive, Limited) e `Stop-Process` sul suo `node` lo può fare lo stesso utente.
- Funziona anche copiato da solo nella cartella del ponte 1.4.6 (`IMPOSTA-INTERVALLI.cmd` e `imposta-intervalli.mjs` in `bridge\`): usa solo `core/config.mjs` e, di `core/transmitter.mjs`, `PATH` e `requestJson`, che ci sono anche nella 1.4.6 (senza il parametro `signal` della 1.4.9, che lo strumento non usa).
- Fino al ponte 1.4.8, con il gestionale A2 si può scendere a heartbeat 2000 (sync 10000 come oggi); dal ponte 1.4.9, con l'heartbeat al cambio, il valore lo sceglie Teo fra le possibilità di «Heartbeat dopo l'installazione della 1.4.9» in «Come lavora il ponte» (1000, 2000 o 6000). Il cambio **lo decide Teo**, e il cambio di `ponte.local.json` e il riavvio si fanno solo con il suo OK. Costo: un heartbeat ogni 2 s sono circa 1.800 richieste all'ora a linea accesa (circa 14.400 in un turno di 8 ore); il gestionale scrive solo quando il numero cambia o ogni 5 s. Il ciclo del ponte è uno solo (LOGO!, gestionale, invio): banco simulato del 17/12, 40 s per caso, lettura del LOGO! ogni 250 ms. Con 150 ms di rete l'intervallo fra due letture del LOGO! resta lo stesso con 2000 e con 6000 (mediano 254 ms, il più lungo circa 0,6 s). Con 800 ms di rete le letture scendono di circa un terzo (85 invece di 123 in 40 s), ma l'intervallo più lungo resta circa 1,9 s, come con 6000. Il conteggio non perde cartoni (il contatore del LOGO! è assoluto).

## Messa in servizio sull'impianto (con il tecnico)

1. Si ricopia il programma di `docs/PROGRAMMA-LOGO-24CE.md`, lo si prova nella simulazione di LOGO!Soft Comfort e lo si trasferisce; si trova la porta Modbus (prova delle porte 502–510, passo 5 del programma); `PROVA-INGRESSI.cmd` (chiede indirizzo e porta) verifica I1, I3 e I4.
2. Copiare `ponte.config.24ce.json` (mappa del programma del progetto) in `ponte.local.json` e compilare **tutti** i campi `null` con i valori verificati, e `plc.port` con la porta che risponde. Per un altro impianto si parte da `ponte.config.example.json`. Mettere `mapConfirmed` a `true` solo dopo la verifica. Lasciare `writesEnabled` a `false` finché il riscontro non è collaudato.
3. In Configurazione del gestionale creare il dispositivo: il token `pcd_…` compare **una sola volta**. Copiare `token.example.json` in `token.local.json` e incollarlo lì, insieme a Client ID e Client Secret del token di servizio di Cloudflare Access (`docs/CLOUDFLARE.md`). Non mandarli via chat o e-mail.
4. Prima prova a linea ferma con `LEGGI-LOGO.cmd`.
5. Avviare `AVVIA-SERVIZIO-IMPIANTO.cmd`. Se manca anche un solo dato, il servizio elenca i campi mancanti e non parte.

`ponte.local.json`, `token.local.json`, `logo.config.local.json` e la cartella `bridge\data` sono esclusi da Git: non vanno mai pubblicati.

## Come lavora il ponte

- **Lavorazione:** si apre nel gestionale (codice, lotto, scadenza, operatore). Il ponte la vede entro pochi secondi e la segue partendo dal valore del contatore letto prima della richiesta al gestionale (baseline). Dal ponte 1.4.9 (A1 del 17/12/2026) la richiesta va in sottofondo: se la risposta arriva tardi, i cartoni passati durante l'attesa sono della lavorazione nuova, come nella 1.4.6, solo se in quel momento nessuna lavorazione era seguita, nel frattempo non c'è stata nessuna chiusura né una richiesta CHIUDI già valutata (vedi sotto) e il contatore ha fatto solo passi puliti in avanti (niente salto scartato, contatore diminuito o azzerato, sospensione; il superamento del limite del contatore, `modulo`, accettato come passo plausibile conta come un passo normale, come nella 1.4.6). Altrimenti parte dal valore attuale (parziale 0) e il registro lo dice con un AVVISO. CHIUDI premuto durante l'attesa della risposta, con nessuna lavorazione seguita (rilievo R3, scelta (b): come nella 1.4.6), si valuta quando la lettura è finita: se la risposta porta la lavorazione nuova, la pressione la chiude con i cartoni dell'attesa (dopo i sensori liberi e stabili, come sempre); se la lettura non riesce, è di un'altra linea o non porta nessuna lavorazione, la pressione viene ignorata come prima. Se la risposta porta la lavorazione nuova ma il ponte non la può ancora seguire (AVVISO «manca una lettura PLC valida: attendo prima di seguirla»: il LOGO! non risponde all'arrivo della risposta e la baseline della partenza non si può usare), la pressione aspetta anche la lettura seguente, che parte quando il LOGO! risponde di nuovo: la lavorazione parte dal contatore attuale e la pressione la chiude, come nella 1.4.6. Una pressione aspetta di solito una sola lettura (`server.timeoutMs`); in quel caso aspetta che il LOGO! risponda di nuovo e poi un'altra lettura; il registro scrive una riga INFO «letta mentre il ponte aspetta la risposta del gestionale». Se il ponte si ferma durante l'attesa la pressione non si perde: al riavvio è «trovata all'avvio» e chiude la lavorazione se era già seguita prima dello spegnimento. Unica differenza dalla 1.4.6: una pressione letta proprio nel giro del LOGO! in cui parte la richiesta (circa 250 ms) si valuta subito e viene ignorata, e la lavorazione nuova parte dal contatore attuale. Se proprio nel ciclo in cui arriva la risposta il LOGO! non risponde, la lavorazione si segue lo stesso con la baseline della partenza (come nella 1.4.6): la lettura seguente del LOGO! si controlla come sempre, e un contatore azzerato nel frattempo porta la lavorazione a «da verificare». Durante l'attesa il registro scrive comunque «non attribuiti»; quando la lavorazione è seguita, una riga INFO dice quanti di quei cartoni le sono attribuiti e la riga «seguita» dice «parziale N». Se manca Internet continua la lavorazione già seguita, ma non ne inizia di nuove. Avviare la linea solo quando `STATO-PONTE` mostra la lavorazione seguita: i cartoni passati prima vengono segnalati nel log come «non attribuiti».
- **Parziale:** cumulativo del LOGO! − baseline. Il ponte non somma mai le letture.
- **Chiusura:** il pulsante fa crescere sul LOGO! un contatore di richieste. Il ponte vede il nuovo valore, aspetta i sensori liberi e stabili per il tempo configurato, poi salva in **un'unica transazione** SQLite lavorazione chiusa, evento da inviare e nuova baseline. Solo dopo, se `writesEnabled` è `true`, scrive il riscontro sul LOGO!. La stessa richiesta letta di nuovo non produce una seconda chiusura.
- **Invio:** ogni evento ha un identificativo fisso, creato prima del primo invio. Senza risposta, il ponte ritenta con lo stesso identificativo e attese crescenti (fino a 5 minuti). Risposte 409/422/400/413 → «da verificare» (non ritenta). 401 → invii fermi e allarme, nessun evento perso: sistemare il token e riavviare. Una pagina di accesso al posto della risposta JSON non conta come conferma.
- **Heartbeat:** ogni 30 secondi per impostazione predefinita lo stato del ponte (PLC raggiungibile, coda, parziale). Ne resta solo l'ultimo; non si accumula. Quando cambiano la lavorazione o il numero dei cartoni il ponte lo manda subito, ma mai due heartbeat a meno della distanza minima: quella che il gestionale dichiara (`heartbeatGapMs.changed`) più 100 ms di margine, cioè 1,1 s con A2, così il gestionale non risponde «non salvato»; altrimenti 6 s (gestionale di prima, che ne salva uno ogni 5 s). Se una risposta riuscita non porta più `heartbeatGapMs`, si torna a 6 s. Un heartbeat non riuscito, o un cambio che il gestionale risponde di non aver salvato, si ritenta dopo la stessa distanza minima, non al periodo successivo. Lettura della lavorazione attiva, heartbeat e invio della coda vanno in sottofondo, uno per tipo alla volta: un gestionale lento non ferma la lettura del LOGO! né la gestione di CHIUDI con una lavorazione seguita (decisioni di Teo del 17/12/2026). Senza lavorazione seguita una richiesta CHIUDI letta mentre è in corso una lettura della lavorazione attiva si valuta dopo la risposta, di solito entro `server.timeoutMs`, come nella 1.4.6 (vedi «Lavorazione»); all'avvio la prima richiesta CHIUDI si valuta dopo la prima risposta del gestionale. Per il conteggio dal vivo sull'iPad impostare `intervals.heartbeatMs` a 6000 in `ponte.local.json` e riavviare il servizio; con il gestionale che salva subito un numero cambiato (A2, 17/12/2026) anche 2000 fino al ponte 1.4.8; dal ponte 1.4.9 vedi il punto seguente. Si cambia con `IMPOSTA-INTERVALLI.cmd`.
- **Heartbeat dopo l'installazione della 1.4.9 (scelta di Teo):** con l'heartbeat al cambio i cambi del ponte verso il gestionale (cartoni, lavorazione seguita) partono comunque in circa 1,1 s, con qualsiasi valore di `intervals.heartbeatMs`. Il valore decide invece quanto aspettano, a linea ferma, i cambi del gestionale verso il ponte (Avvia di una lavorazione, nuovo IDENT., quindi la prima etichetta): arrivano con la `stateKey` della risposta al heartbeat. Le possibilità, senza una scelta già fatta:
  - **1000:** in pratica non meno di 1,1 s fra due heartbeat (la distanza minima del gestionale con A2, 1000 ms più 100 ms di margine), e con la lettura del LOGO! ogni 250 ms (`plc.pollIntervalMs`) circa 1,25 s: Avvia, nuovo IDENT. e prima etichetta visti dal ponte in circa 1,25 s a linea ferma; circa 69.000 heartbeat al giorno (al massimo circa 78.500), di cui il gestionale salva solo uno ogni 5 s a stato uguale (banco simulato del 18/12, 60 s per valore);
  - **2000:** circa 2 s; circa 43.200 heartbeat al giorno (stesso banco);
  - **6000:** circa 6 s; circa 14.400 heartbeat al giorno, come oggi con la 1.4.6 (stesso banco).

  Le richieste al giorno si confrontano con il piano Cloudflare in uso. Si cambia con `IMPOSTA-INTERVALLI.cmd` (per esempio `IMPOSTA-INTERVALLI.cmd 2000 10000`; heartbeatMs resta minore o uguale a syncMs), solo con l'OK di Teo. Non 5000: il gestionale salva un heartbeat a stato uguale solo dopo 5000 ms dal precedente (`heartbeatGapMs.same`), senza margine, e un ritardo della rete fa rispondere «non salvato».
- **Lettura della lavorazione attiva:** con il gestionale che nella risposta al heartbeat dice quando l'archivio cambia (`stateKey`, A3 del 17/12/2026) il ponte la rilegge solo a un cambio, e comunque almeno ogni 60 s: una lavorazione avviata si vede dopo il heartbeat successivo. Ogni `intervals.syncMs` come prima all'avvio, dopo una lettura o un heartbeat non riusciti, con un gestionale senza `stateKey` o con `stateKey` nulla, con i heartbeat più radi di `syncMs` e finché un invio di etichetta è da fare. Il registro dice quando il ponte passa alla lettura al cambio. Dettagli in `docs/CONTRATTO-PONTE.md` («Ritmo di heartbeat e lettura»).
- **Limiti noti della rete in sottofondo (ponte 1.4.9):**
  - con il LOGO! non raggiungibile e una lavorazione attiva non ancora seguita, il ponte rilegge la lavorazione e scrive l'AVVISO «manca una lettura PLC valida» a ogni giro, come la 1.4.6;
  - heartbeat e chiusura possono essere in corso insieme: un heartbeat partito prima della chiusura può arrivare al gestionale dopo, e per circa 1 s il gestionale mostra ancora la lavorazione chiusa con il numero di prima (lo corregge il heartbeat seguente);
  - l'arresto con Ctrl+C dura il più lungo fra l'attesa delle richieste al gestionale (fino a `server.timeoutMs` + 0,5 s) e la fine di un invio di etichetta già partito (vedi «Arresto» sotto);
  - il tempo reale di `stampa-raw.ps1` sul PC del reparto, con il nuovo ordine fra invio e controllo di stato, resta da misurare.
- **Contatore diminuito** (PLC riavviato senza memoria, reset esterno): la lavorazione passa a «da verificare», il parziale resta fermo all'ultimo valore valido, nessuna quantità viene ricostruita. La chiusura successiva porta l'anomalia `contatore-diminuito` al gestionale.
- **Letture corrotte:** valori fuori intervallo o salti oltre `maxStepPerSecond` × secondi trascorsi vengono scartati e segnalati.
- **Contatore a 32 bit su due registri:** il ponte legge due volte e accetta solo letture uguali, oppure con la stessa parola alta e valore non diminuito. È una **mitigazione**, non una prova che la lettura sia atomica: va verificata sull'impianto. Meglio ancora se il programma LOGO! offre una copia congelata del contatore.

## Etichette Zebra (ponte 1.4.6, 29/11/2026)

Piano e decisioni in `docs/ETICHETTE-ZEBRA.md`. **La stampa è spenta**: senza il blocco `printer` in `ponte.local.json`, oppure con `"mode": "spenta"`, il ponte funziona esattamente come prima.

- **Cosa fa il ponte:**
  - riceve dal gestionale, nella lettura della lavorazione, l'etichetta fissata all'avvio: modello, impronta, lotto, scadenza, IDENT. e l'ultimo invio;
  - compone l'etichetta dal modello `.zpl` che sta sul PC (`core/zpl.mjs`) e la manda alla coda di Windows (`stampa-raw.ps1`, invio RAW come ZebraDesigner);
  - **parte solo il blocco dell'etichetta, mai quello con `^JUS`**.
- **Separata dal conteggio:** la stampa ha una coda propria (`core/printer.mjs`) che il ciclo non aspetta mai. Una stampante spenta o bloccata non ferma né rallenta il conteggio e la chiusura.
- **Una stampa per invio:**
  - ogni invio si stampa una sola volta, anche dopo un riavvio, e mai dopo 10 minuti;
  - se il modello sul PC è diverso da quello del catalogo (impronta SHA-256), non si stampa;
  - un esito incerto non si ritenta da solo: la ristampa è un nuovo invio dal gestionale, per esempio un nuovo IDENT.
- **Modalità** (`printer.mode`):
  - `spenta`: predefinita;
  - `anteprima`: compone in `bridge\data\impianto\etichette` senza inviare;
  - `automatica`: invia; solo dopo la prova finale a linea ferma.
- **Coda di Windows** (dal ponte 1.4.1, rivista nell'1.4.2, nell'1.4.3 e nell'1.4.4): dopo l'invio l'etichetta deve uscire dalla coda entro `printer.queueWaitMs` (15 s). Se resta, si toglie e si rilegge la coda per confermarlo; un esito non certo lo dice con gli stati visti. Una scrittura non riuscita annulla il lavoro e rilegge la coda per quell'Id (esito comunque incerto). Le funzioni sono in `stampa-raw-coda.ps1`, provate senza stampante da `tests\stampa-raw-coda.tests.ps1`.
- **Controllo di stato** (`stampa-raw.ps1 -Azione Stato`): in `automatica` toglie le etichette del ponte rimaste in coda da oltre 25 s (invio interrotto) e scrive un ALLARME con il numero; dal ponte 1.4.4 in `anteprima` è in sola lettura (`-SoloLettura`): un lavoro fermo si toglie a mano con Annulla. Invio e controllo di stato non si incrociano mai: un invio arrivato durante un controllo parte appena il controllo finisce (di solito pochi secondi; al massimo il tempo massimo del controllo, circa 30 s, se PowerShell non risponde). Dal ponte 1.4.9 un controllo di stato non parte mentre un invio aspetta in coda (salvo quello dovuto dopo un errore prima dell'invio, vedi sotto), e nel ciclo parte dopo l'esito della lettura del gestionale: un invio appena arrivato non aspetta un controllo avviato nello stesso ciclo (resta l'attesa se l'esito arriva fra due cicli, con un controllo già in corso).
- **Tentativi di un invio:** si riprova da solo, alla lettura seguente (ogni `syncMs`) e finché vale l'invio (`notAfter`, 10 minuti), solo un errore **certo prima** di consegnare i dati alla coda di Windows (cartella o modello, `RIFIUTATA` di `stampa-raw.ps1` con codice di uscita 2), come nella 1.4.6, senza un numero massimo di tentativi. Dal ponte 1.4.9 (A2 del 17/12/2026) fra un tentativo e il successivo gira sempre un controllo di stato, che in `automatica` toglie le etichette del ponte rimaste in coda: un lavoro fermo nella coda di Windows non blocca l'etichetta fino alla scadenza, e l'etichetta parte alla prima lettura dopo che la coda si è liberata o la Zebra è pronta. Costo: un PowerShell in più (`Stato`) per ogni tentativo. Un esito incerto o dopo l'invio non si riprova mai.
- **Stati dell'etichettatrice:** `pronta` solo dopo un'etichetta uscita dalla coda (in anteprima: cartella dei modelli leggibile); `da-verificare` prima della prima etichetta; `non-raggiungibile` se l'ultima è rimasta in coda o se un'etichetta del ponte può essere ancora ferma lì. Quest'ultimo è un avviso fisso, dal ponte 1.4.3 anche in anteprima e anche in `STATO-PONTE.cmd`, e resta finché un controllo della coda non la trova senza lavori del ponte. `errore` per gli altri problemi. Un'etichetta sparita dalla coda senza rimozione confermata (forse stampata in ritardo: controllare l'applicatore) è, dal ponte 1.4.4, un avviso a parte (`lateWarning`, in `stato.json` `etichettaForseInRitardo`); vale 30 minuti (dal ponte 1.4.6 anche dopo un'etichetta uscita dalla coda) e lo dicono anche lo stato (`errore`) e il messaggio dell'etichettatrice finché l'avviso è più nuovo dell'ultima etichetta uscita, salvo l'avviso dell'etichetta ferma, che ha la precedenza. Dal ponte 1.4.5, se l'etichetta sparita così era l'ultima ed era segnata come ferma nella coda, «Ultima etichetta» passa da «non stampata» a `incerta`. Esito `incerta` dell'ultima etichetta: non si sa se è uscita, si guarda l'applicatore prima di ristamparla; in `automatica` «Etichettatrice» dice lo stesso (in `anteprima` resta «pronta», salvo gli avvisi). Il controllo di stato gira a ogni ciclo, anche con il gestionale non raggiungibile, mai durante un invio.
- **Arresto:** con Ctrl+C il ponte aspetta la fine dell'invio in corso (circa un minuto al massimo). Dal ponte 1.4.9 (A3) l'etichettatrice smette di accettare invii appena comincia l'arresto: una lettura del gestionale ancora in corso non fa partire una stampa nuova. L'arresto dura il più lungo fra l'attesa delle richieste al gestionale (fino a `server.timeoutMs` + 0,5 s) e la fine dell'invio già partito. Con Stop-Process, come nel riavvio automatico, si chiude **di colpo** e il PowerShell di un'etichetta in invio muore con lui (provato sul PC): per questo prima di un riavvio l'interruttore va spento e si aspettano 2 minuti, e dopo si controlla la coda (`docs/ETICHETTE-ZEBRA.md`, «Come si cambia e si riavvia il ponte»).
- **Cambiare il blocco printer:** `IMPOSTA-ETICHETTATRICE.cmd anteprima` (o `spenta`, `automatica`) cambia solo quel blocco di `ponte.local.json`, con una copia del file di prima e il controllo delle regole del ponte; poi si riavvia il ponte (`docs/ETICHETTE-ZEBRA.md`, «Come si cambia e si riavvia il ponte»). Il ponte legge `ponte.local.json` anche se salvato con il BOM.
- **Catalogo:** un modello con impostazioni della stampante (blocco 1) diverse dagli altri, per esempio con il nastro, diventa «bloccata».
- **Campi del blocco `printer`:** oltre a `mode`, ci sono `templatesDir` (cartella dei `.zpl`) e `queue` (nome della coda, per esempio `TERMICO DIRETTO`).
- **Strumenti per il PC del reparto:**
  - `CATALOGO-ETICHETTE.cmd`: controlla a secco tutti i modelli e scrive `catalogo-etichette.json` da importare nel gestionale (Configurazione → Modelli di etichetta). Non stampa;
  - `PROVA-ETICHETTA.cmd`: compone un'etichetta, la salva su file e la manda alla stampante **solo se confermato**. Da usare **solo a linea ferma**. Non parte senza uno stato del ponte di meno di 2 minuti, con una lavorazione seguita dal ponte o con l'avviso dell'etichetta ferma nella coda. Dal ponte 1.4.4 non parte nemmeno con una lavorazione del ponte (con le fotocellule) attiva sul gestionale che il ponte non segue (per esempio con il LOGO! giù), né in automatica con il LOGO! o il gestionale non raggiungibili. Dal ponte 1.4.5, in tutti i modi, non parte se il ponte non ha una lettura valida del gestionale: gestionale non raggiungibile, token rifiutato, token di un'altra linea, nessuna lettura dall'avvio. Le lavorazioni **manuali** il ponte non le vede: prima della prova si controlla nel gestionale, in Produzione, che non ce ne sia nessuna aperta.
  - dal ponte 1.4.6: con il token rifiutato `PROVA-ETICHETTA.cmd` lo dice (401) invece di nominare la lavorazione dell'ultima lettura; `IMPOSTA-ETICHETTATRICE.cmd` con un modo scritto male risponde «NON MODIFICATO» e non chiede cartella e coda;
  - `STATO-PONTE.cmd`, riga «Ultima etichetta» (ora UTC): dal ponte 1.4.6 un errore prima dell'invio che il ponte riprova (in automatica, lavorazione dell'invio ancora attiva) dice «NON ANCORA PARTITA … (non è l'esito)», gli altri errori prima dell'invio «non partita, non stampata»; in fondo l'id dell'invio («invio S2:1»); in modalità spenta «non mostrata». Con una lettura del gestionale non valida, una riga «Lavorazioni del ponte sul gestionale: non lette (causa): PROVA-ETICHETTA non parte.»
- **Stato nel gestionale:** il heartbeat porta lo stato dell'etichettatrice e l'ultima etichetta; la pagina Linea li mostra.

## Diagnosi

- **«Timeout del collegamento Modbus»**: il LOGO! non accetta connessioni su quella porta. Controllare che l'accesso Modbus sia abilitato sul dispositivo e provare le porte da 502 a 510. **«Timeout della risposta Modbus»**: il collegamento c'è, ma il LOGO! non risponde alla richiesta: provare `unitId` 255.
- Il pulsante CHIUDI va tenuto premuto almeno 2 secondi. Se viene premuto a ponte spento, alla ripartenza il ponte chiude la lavorazione solo se la seguiva già prima dello spegnimento; una lavorazione seguita solo da quell'avvio non viene chiusa e nel log compare «fatta mentre il ponte era spento … NON viene chiusa»: premere di nuovo CHIUDI (dal ponte 1.3.1).

- `bridge\data\impianto\stato.json`: ultimo ciclo, ultima lettura PLC, ultimo contatto e heartbeat, lavorazione, coda. `STATO-PONTE.cmd` lo mostra in chiaro e avvisa se è vecchio di oltre 90 secondi.
- `bridge\data\impianto\log\ponte.log`: righe leggibili con data UTC e livello (`INFO`, `AVVISO`, `ALLARME`). Rotazione automatica: 5 file da 1 MB al massimo.
- Messaggi distinti per: Internet/gestionale assente, LAN/PLC non raggiungibile, PLC riavviato (contatore diminuito), ripresa dopo riavvio del PC, token rifiutato.
- Un solo servizio per archivio: un secondo avvio sulla stessa cartella viene rifiutato.

## Avvio automatico (21/11/2026)

`INSTALLA-AVVIO-AUTOMATICO.cmd` registra con l'Utilità di pianificazione di Windows, per l'utente che lo lancia, due attività:

| Attività | Quando | Cosa fa |
| --- | --- | --- |
| «Prima Colazione Ponte» | all'accesso a Windows di quell'utente | avvia `AVVIA-SERVIZIO-IMPIANTO.cmd /automatico` in una finestra ridotta a icona; se il servizio si ferma con errore riprova ogni 60 s |
| «Prima Colazione Backup ponte» | ogni giorno alle 13:10, oppure appena possibile se il PC era spento | `BACKUP-ARCHIVIO.cmd /automatico`: copia verificata dell'archivio, restano gli ultimi 30 |

- Prima di installare chiudere la finestra del ponte aperta a mano (Ctrl+C, poi S): l'installatore si rifiuta se trova un ponte già in funzione.
- **Estrarre prima lo ZIP** in una cartella sul disco del PC, per esempio `PonteLOGO` nella cartella dell'utente, e lanciare l'installatore da lì. Dal pacchetto 1.3.1 l'installatore si rifiuta, senza modificare nulla, se è aperto da dentro lo ZIP o da una cartella temporanea («ESTRAI PRIMA LO ZIP»), da una chiavetta o da un'unità di rete: le attività punterebbero a file che poi spariscono (è successo il 21/11/2026).
- In modalità automatica nulla viene scritto nella finestra (un clic non può metterla in pausa): ogni avvio, errore e nuovo tentativo è in `bridge\data\impianto\avvio-automatico.log`, il resto nel log del ponte. L'esito dei backup è in `backup-automatico.log`.
- Il blocco «un solo servizio» (`ponte.lock`) registra anche l'istante di accensione del PC: dopo un'interruzione di corrente o un arresto forzato non impedisce il riavvio.
- `RIMUOVI-AVVIO-AUTOMATICO.cmd` toglie le due attività; non ferma un ponte già in funzione. `powershell -NoProfile -ExecutionPolicy Bypass -File bridge\avvio-automatico.ps1 -Azione Stato` mostra lo stato delle attività.
- **Limite:** l'avvio è all'accesso dell'utente. Se Windows si riavvia di notte (aggiornamenti), il ponte resta fermo finché qualcuno non accede. Impostare le «ore di attività» di Windows Update (vedi sotto). Accesso automatico o avvio senza accesso con un account dedicato sono scelte di sicurezza da decidere con chi gestisce il PC: non sono configurati.

### Verifica dopo l'installazione

1. Entro 30 secondi `STATO-PONTE.cmd` mostra il ponte aggiornato e nel gestionale (Configurazione → Dispositivi) il PC di linea è «Attivo».
2. Riavviare il PC e accedere: entro un minuto di nuovo «Attivo», senza aprire nulla a mano.
3. Da PowerShell, solo il `node` del ponte (mai `taskkill /IM node.exe`, che ferma anche altri programmi Node): `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*service.mjs*--impianto*' } | ForEach-Object { Stop-Process -Id $_.ProcessId }`. Dopo poco più di 60 secondi il ponte riparte da solo (riga «nuovo tentativo» nel log di avvio). Con la stampa delle etichette accesa: prima interruttore spento e 2 minuti di attesa, dopo controllo della coda (docs/ETICHETTE-ZEBRA.md, «Come si cambia e si riavvia il ponte»).
4. Un doppio clic su `AVVIA-SERVIZIO-IMPIANTO.cmd` mentre il ponte automatico è attivo viene rifiutato con «Servizio già in esecuzione»: corretto.

## PC della linea: impostazioni consigliate

- **Sospensione:** Impostazioni → Sistema → Alimentazione e sospensione → Sospensione: **Mai**. Lo schermo può spegnersi.
- **Windows Update:** Impostazioni → Aggiornamento e sicurezza → Windows Update → **Modifica orario di attività**, coprendo i turni della linea: Windows non si riavvia in quelle ore.
- **Scheda di rete:** Gestione dispositivi → Schede di rete → scheda Ethernet → Proprietà → Risparmio energia → togliere «Consenti al computer di spegnere il dispositivo per risparmiare energia».
- **Finestre nere:** clic destro sulla barra del titolo → Proprietà → Opzioni → togliere «Modalità Modifica rapida». Con la finestra manuale un clic dentro mette in pausa il programma.
- **Non disconnettere l'utente** a fine turno: bloccare lo schermo (Windows + L) va bene, la disconnessione ferma il ponte.

## Backup

`BACKUP-ARCHIVIO.cmd` crea in `bridge\data\impianto\backup` una copia verificata dell'archivio (con l'avvio automatico installato succede ogni giorno da sola). `RIPRISTINA-ARCHIVIO.cmd` richiede il servizio fermo, controlla il file e salva prima una copia dell'archivio attuale (`prima-del-ripristino-…`).

**Copia fuori dal PC (chiavetta o archivio riservato), dopo ogni modifica e almeno una volta al mese:**
- il programma LOGO! (`.lsc` salvato da LOGO!Soft Comfort);
- `bridge\ponte.local.json` e `bridge\logo.config.local.json`;
- la cartella `bridge\data\impianto\backup`.

`token.local.json` **non** va copiato: se il PC si guasta si revoca il dispositivo in Configurazione e se ne crea uno nuovo; il token di servizio di Cloudflare si rigenera nello stesso modo. La chiavetta contiene comunque indirizzi e configurazioni della rete interna: va conservata come documento riservato.

## Dati ancora necessari

Firmware del LOGO!, distanza e posizione delle fotocellule, riserva dell'indirizzo del LOGO! nel router, PC e versione di Windows, modalità di avvio (all'accesso o all'accensione), registro di riscontro, comportamento con ritenzione allo spegnimento, tempi misurati (sensori liberi prima della chiusura, intervallo di lettura) e cartoni al secondo massimi. L'elenco aggiornato è in `docs/COLLEGAMENTO-LOGO.md`. Indirizzi di rete, MAC e token restano solo nei file locali del PC.

## Nota sui file interni

`core/ledger.mjs` è l'archivio della prova del 9 novembre ed è conservato con i suoi test; il servizio usa `core/store.mjs`. I moduli `sim-*.mjs` e `modbus-sim-server.mjs` servono solo alla simulazione e ai test: la loro mappa di registri è di comodo e non va copiata nella configurazione reale.
