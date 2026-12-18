# Invio RAW di un'etichetta ZPL alla coda di stampa di Windows (stessa strada di ZebraDesigner), oppure stato della coda.
# Uso (dal ponte, core/printer.mjs; a mano solo a linea ferma):
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Stato -Coda "TERMICO DIRETTO"
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Stato -Coda "TERMICO DIRETTO" -SoloLettura
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Invia -Coda "TERMICO DIRETTO" -File etichetta.zpl
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Comando -Coda "TERMICO DIRETTO" -Comando Pausa
# Il file deve contenere SOLO il blocco dell'etichetta composto dal ponte (mai il blocco con ^JUS): qui si ricontrolla.
# Nessuna impostazione della stampante o di Windows viene cambiata.
# Dopo l'invio l'etichetta deve uscire dalla coda entro AttesaSecondi: con la Zebra spenta Windows dice comunque
# "Normal" e terrebbe il lavoro per mandarlo alla riaccensione (etichetta in ritardo, magari a lavorazione cambiata).
# Se resta in coda si toglie e la risposta e' "ERRORE: NON RAGGIUNGIBILE: ...": l'etichetta vale non stampata.
# Risposte di Invia (ultima riga):
#   INVIATA ... uscita dalla coda             -> stampata (uscita da Windows senza stati di errore)
#   ERRORE: NON RAGGIUNGIBILE: ... tolta      -> NON stampata, tolta dalla coda (rilettura confermata)
#   ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA  -> rimozione non riuscita o non confermata: togliere a mano prima di accendere la Zebra
#   ERRORE: ESITO INCERTO: ...                -> non si sa se e' uscita: controllare prima di ristamparla
#   RIFIUTATA: ... (codice di uscita 2)       -> rifiutata PRIMA di creare il lavoro (StartDocPrinter): niente e' partito, si puo' riprovare
#   ERRORE: altro                             -> errore dopo la creazione del lavoro: esito incerto, non si riprova
# Stato: con -SoloLettura (ponte in anteprima) legge la coda e basta; senza (automatica) toglie i lavori del ponte rimasti
# da un invio interrotto (Get-StatoCoda in stampa-raw-coda.ps1).
# Comando (G4, "Ultima etichetta", ponte di prova 1.4.6.4): solo Pausa (~PP) o Ripresa (~PS), con i byte costruiti qui;
# con Comando -File e' rifiutato. Stessi controlli e stesse risposte dell'invio (INVIATA, NON RAGGIUNGIBILE, ESITO INCERTO,
# RIFIUTATA). Il lavoro ha lo stesso nome di documento delle etichette: un comando rimasto in coda lo toglie anche l'azione
# Stato (un ~PP uscito in ritardo fermerebbe la Zebra a caso). Nei file delle etichette i '~' restano vietati (riga sotto).
param([ValidateSet('Invia', 'Stato', 'Comando')][string]$Azione = 'Stato', [string]$Coda, [string]$File, [ValidateRange(5, 60)][int]$AttesaSecondi = 15, [switch]$SoloLettura, [ValidateSet('Pausa', 'Ripresa')][string]$Comando)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'stampa-raw-coda.ps1')
$NomeDocumento = 'Prima Colazione - etichetta'
$Pausa = { Start-Sleep -Milliseconds 500 }
$Cronometro = [Diagnostics.Stopwatch]::StartNew()
$Ora = { $Cronometro.Elapsed.TotalMilliseconds }
# Messaggi in UTF-8 verso il ponte (Node legge UTF-8).
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try {
  if (-not $Coda) { throw 'Manca il nome della coda di stampa.' }
  if ($Azione -eq 'Stato') {
    $p = Get-Printer -Name $Coda
    $Leggi = { Get-PrintJob -PrinterName $Coda -ErrorAction Stop }
    $Togli = { param($id) Remove-PrintJob -PrinterName $Coda -ID $id -ErrorAction Stop }
    # Un'etichetta del ponte rimasta in coda oltre l'attesa (invio interrotto: ponte chiuso o riavviato durante l'attesa)
    # si toglie solo senza -SoloLettura (ponte in automatica). Solo i lavori del ponte, mai gli altri.
    $rispostaStato = Get-StatoCoda -Documento $NomeDocumento -StatoStampante ([string]$p.PrinterStatus) -AttesaSecondi $AttesaSecondi -Adesso (Get-Date) -SoloLettura:$SoloLettura -Leggi $Leggi -Togli $Togli -Ora $Ora -Pausa $Pausa
    Write-Output $rispostaStato
    exit 0
  }
  # Azione Comando: elenco chiuso di due comandi, byte costruiti qui e mai letti da un file o dal gestionale.
  if ($Azione -eq 'Comando') {
    if ($File) { throw 'Con -Azione Comando non si indica -File: comando non inviato.' }
    if (-not $Comando) { throw 'Manca il comando (Pausa o Ripresa): comando non inviato.' }
    $ByteDelComando = @{ 'Pausa' = '~PP'; 'Ripresa' = '~PS' }
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($ByteDelComando[$Comando])
  }
  # Righe dell'invio di un file: le stesse del ponte 1.4.6, non reindentate apposta; con Comando si saltano.
  if ($Azione -eq 'Invia') {
  if (-not $File -or -not (Test-Path -LiteralPath $File)) { throw 'File dell''etichetta non trovato.' }
  $bytes = [System.IO.File]::ReadAllBytes($File)
  if ($bytes.Length -lt 6 -or $bytes.Length -gt 65536) { throw 'Dimensione dell''etichetta non valida.' }
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  if (-not $text.StartsWith('^XA') -or -not $text.TrimEnd().EndsWith('^XZ')) { throw 'Il file non e'' un''etichetta ZPL composta dal ponte.' }
  # Il ponte invia solo etichette composte e controllate; qui un secondo controllo: niente ~ (comandi di controllo),
  # niente cambio del prefisso dei comandi (^CC ^CT ^CD) e niente impostazioni salvate o caricate.
  if ($text.Contains('~') -or $text -match '\^(CC|CT|CD|JU|JS|DF|XF|DG|MT|MN|PR|LT|LH)') { throw 'Comando non ammesso nel file: invio rifiutato.' }
  }
  # Prima di inviare: stampante pronta e coda vuota. Un'etichetta non deve restare in attesa e uscire piu' tardi,
  # magari a lavorazione gia' cambiata.
  $printer = Get-Printer -Name $Coda
  $status = [string]$printer.PrinterStatus
  if ($status -ne 'Normal' -and $status -ne '0') { throw ("Stampante non pronta (stato {0}): etichetta non inviata." -f $status) }
  # Coda letta con -ErrorAction Stop: se non si legge, l'invio e' rifiutato (RIFIUTATA), non si manda alla cieca.
  $pending = @(Get-PrintJob -PrinterName $Coda -ErrorAction Stop | Where-Object { -not (([string]$_.JobStatus) -match $StatiStampato) }).Count
  if ($pending -gt 0) { throw ("Nella coda ci sono {0} lavori in attesa: etichetta non inviata, per non stamparla in ritardo." -f $pending) }
  Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PrimaColazioneRaw {
  // Id del lavoro creato da StartDocPrinter: 0 finche' nessun lavoro e' stato creato (rifiuto certo, niente e' partito).
  public static int LastJobId = 0;
  // Scrittura non riuscita: AbortTried = annullamento tentato, Aborted = AbortPrinter riuscito.
  public static bool AbortTried = false;
  public static bool Aborted = false;
  // Chiusura non riuscita (EndDocPrinter) o annullamento non riuscito (AbortPrinter): testo dell'errore di Windows.
  public static string EndError = null;
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool AbortPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] data, int count, out int written);
  public static int Send(string printer, byte[] data, out int jobId) {
    IntPtr h; jobId = 0; LastJobId = 0; AbortTried = false; Aborted = false; EndError = null;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      DOCINFO info = new DOCINFO(); info.pDocName = "Prima Colazione - etichetta"; info.pDataType = "RAW";
      jobId = StartDocPrinter(h, 1, info);
      if (jobId == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
      LastJobId = jobId;
      int written = 0;
      bool ok = false;
      try {
        if (!StartPagePrinter(h)) throw new Win32Exception(Marshal.GetLastWin32Error());
        if (!WritePrinter(h, data, data.Length, out written)) throw new Win32Exception(Marshal.GetLastWin32Error());
        // Scritti meno byte del file: il lavoro si annulla (AbortPrinter nel finally), non si chiude a meta'.
        if (written != data.Length) throw new Exception("Inviati " + written + " byte su " + data.Length + ": lavoro annullato.");
        if (!EndPagePrinter(h)) throw new Win32Exception(Marshal.GetLastWin32Error());
        ok = true;
      } finally {
        // Scrittura non riuscita: il lavoro si annulla (AbortPrinter), non si chiude a meta' con EndDocPrinter.
        // Il ritorno di EndDocPrinter e AbortPrinter si legge: un errore li' vuol dire lavoro forse ancora in coda.
        if (ok) {
          if (!EndDocPrinter(h)) EndError = "EndDocPrinter: " + new Win32Exception(Marshal.GetLastWin32Error()).Message;
        } else {
          AbortTried = true;
          Aborted = AbortPrinter(h);
          if (!Aborted) EndError = "AbortPrinter: " + new Win32Exception(Marshal.GetLastWin32Error()).Message;
        }
      }
      return written;
    } finally { ClosePrinter(h); }
  }
}
"@
  $jobId = 0
  $written = [PrimaColazioneRaw]::Send($Coda, $bytes, [ref]$jobId)
  # Send non torna mai con meno byte del file: in quel caso lancia "Inviati N byte su M: lavoro annullato." (vedi sopra).
  # Chiusura del lavoro non riuscita: non si sa se e' completo ne' se resta in coda. Errore di Windows accorciato a 40 caratteri
  # e "Zebra spenta" prima del nome della coda: la risposta resta entro i 200 caratteri che il ponte tiene.
  if ([PrimaColazioneRaw]::EndError) {
    $erroreChiusura = [string][PrimaColazioneRaw]::EndError
    if ($erroreChiusura.Length -gt 40) { $erroreChiusura = $erroreChiusura.Substring(0, 40) }
    throw ("ESITO INCERTO: CODA BLOCCATA: chiusura del lavoro non riuscita: Zebra spenta finche' c'e' un lavoro del ponte; controllare la coda {1} ({0})." -f $erroreChiusura, $Coda)
  }
  # Il lavoro deve uscire dalla coda (o risultare stampato, se Windows conserva i documenti stampati), senza stati di errore.
  $Leggi = { Get-PrintJob -PrinterName $Coda -ErrorAction Stop }
  $Togli = { param($id) Remove-PrintJob -PrinterName $Coda -ID $id -ErrorAction Stop }
  $w = Wait-UscitaLavoro -JobId $jobId -AttesaSecondi $AttesaSecondi -Leggi $Leggi -Togli $Togli -Ora $Ora -Pausa $Pausa
  $visti = if ($w.Stati) { $w.Stati } else { 'nessuno' }
  # Ultimo stato visto, accorciato a 22 caratteri: la risposta, con "ERRORE: " davanti, resta entro i 200 caratteri che il
  # ponte tiene anche con "Deleting, Printing"; "Eliminazione in corso" viene prima del nome della coda.
  $ultimoStato = [string]$w.Ultimo
  if ($ultimoStato.Length -gt 22) { $ultimoStato = $ultimoStato.Substring(0, 22) }
  switch ($w.Esito) {
    'uscita' { Write-Output ("INVIATA {0} byte, uscita dalla coda in {1} s (stati: {2})" -f $written, $w.Secondi, $visti); exit 0 }
    'tolta' { throw ("NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per {0} s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: {1})." -f $w.Secondi, $visti) }
    'tolta-incerta' { throw ("ESITO INCERTO: lettura della coda non riuscita durante l'attesa; l'etichetta e' stata tolta dalla coda dopo {0} s (stati: {1}): controllare se e' uscita prima di ristamparla." -f $w.Secondi, $visti) }
    'non-confermata' { throw ("NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata ({0}): Zebra spenta finche' c'e' un lavoro del ponte, anche 'Eliminazione in corso'; toglierla da {1}." -f $ultimoStato, $Coda) }
    'non-tolta' { throw ("NON RAGGIUNGIBILE: CODA BLOCCATA: etichetta non tolta: Zebra spenta finche' c'e' un lavoro del ponte, anche 'Eliminazione in corso'; toglierla a mano dalla coda {0}." -f $Coda) }
    'uscita-tardi' { throw ("ESITO INCERTO: rimozione non riuscita ma l'etichetta non e' piu' in coda: forse stampata in ritardo (stati: {0}). Controllare prima di ristamparla." -f $visti) }
    'non-leggibile' { throw ("ESITO INCERTO: CODA BLOCCATA: coda di Windows non leggibile dopo l'invio: controllare la coda {0} prima di accendere la Zebra." -f $Coda) }
    default { throw ("ESITO INCERTO: etichetta uscita dalla coda dopo stati di errore o letture non riuscite (stati: {0}): controllare se e' stampata prima di ristamparla." -f $visti) }
  }
} catch {
  # Il ponte legge solo l'ultima riga: gli a capo del messaggio diventano spazi (ConvertTo-RigaUnica in stampa-raw-coda.ps1).
  # Dal ponte 1.4.6 la causa e' l'eccezione interna (Get-CausaEccezione), senza il testo di PowerShell sulla chiamata di Send.
  $messaggio = Get-CausaEccezione $_.Exception
  # Nessun lavoro creato (controlli, coda occupata, Add-Type, OpenPrinter, StartDocPrinter): rifiuto certo, si puo' riprovare.
  $avviato = $false
  try { $avviato = ([PrimaColazioneRaw]::LastJobId -ne 0) } catch { $avviato = $false }
  # Comando (G4): stesse risposte dell'invio. Nessun lavoro creato: RIFIUTATA, niente e' partito.
  if ($Azione -eq 'Comando' -and -not $avviato) { Write-Output ("RIFIUTATA: " + $messaggio); exit 2 }
  if ($Azione -eq 'Invia' -and -not $avviato) { Write-Output ("RIFIUTATA: " + $messaggio); exit 2 }
  # Scrittura non riuscita dopo la creazione del lavoro: annullamento tentato. "Tolto dalla coda" solo se la rilettura della
  # coda non trova piu' quell'Id; anche cosi' l'esito resta incerto (la Zebra puo' avere gia' ricevuto una parte dei dati).
  $tentato = $false
  try { $tentato = [bool][PrimaColazioneRaw]::AbortTried } catch { $tentato = $false }
  # Comando con la scrittura non riuscita dopo la creazione del lavoro: esito incerto, il lavoro puo' essere ancora in coda.
  if ($Azione -eq 'Comando' -and $tentato) { Write-Output (Join-Causa ("ERRORE: ESITO INCERTO: CODA BLOCCATA: comando non completo, annullamento tentato: Zebra spenta finche' c'e' un lavoro del ponte; controllare la coda {0}" -f $Coda) $messaggio); exit 1 }
  if ($Azione -eq 'Invia' -and $tentato) {
    $annullato = $false
    try { $annullato = [bool][PrimaColazioneRaw]::Aborted } catch { $annullato = $false }
    $esitoCoda = 'non-leggibile'
    if ($annullato) {
      $LeggiDopo = { Get-PrintJob -PrinterName $Coda -ErrorAction Stop }
      try { $esitoCoda = Wait-SparizioneLavoro -JobId ([PrimaColazioneRaw]::LastJobId) -ConfermaSecondi 5 -Leggi $LeggiDopo -Ora $Ora -Pausa $Pausa } catch { $esitoCoda = 'non-leggibile' }
    }
    # Causa in fondo e accorciata (Join-Causa): entro i 200 caratteri restano sempre ESITO INCERTO, CODA BLOCCATA e "Zebra
    # spenta", scritti prima del nome della coda. Nell'annullamento non riuscito l'errore di AbortPrinter viene prima della causa.
    if ($esitoCoda -eq 'sparito') { Write-Output (Join-Causa ("ERRORE: ESITO INCERTO: invio non completo, lavoro annullato e tolto dalla coda: guardare se e' uscita un'etichetta, anche rovinata, prima di ristamparla" -f $Coda) $messaggio); exit 1 }
    if (-not $annullato) { Write-Output (Join-Causa ("ERRORE: ESITO INCERTO: CODA BLOCCATA: annullamento non riuscito: Zebra spenta finche' c'e' un lavoro del ponte; toglierla a mano dalla coda {0}" -f $Coda) ("{0}; {1}" -f [PrimaColazioneRaw]::EndError, $messaggio)); exit 1 }
    Write-Output (Join-Causa ("ERRORE: ESITO INCERTO: CODA BLOCCATA: lavoro annullato ma ancora in coda o coda non leggibile: Zebra spenta finche' c'e' un lavoro del ponte; toglierlo a mano dalla coda {0}" -f $Coda) $messaggio)
    exit 1
  }
  Write-Output ("ERRORE: " + $messaggio)
  exit 1
}
