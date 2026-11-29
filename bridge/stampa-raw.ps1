# Invio RAW di un'etichetta ZPL alla coda di stampa di Windows (stessa strada di ZebraDesigner), oppure stato della coda.
# Uso (dal ponte, core/printer.mjs; a mano solo a linea ferma):
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Stato -Coda "TERMICO DIRETTO"
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Invia -Coda "TERMICO DIRETTO" -File etichetta.zpl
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
param([ValidateSet('Invia', 'Stato')][string]$Azione = 'Stato', [string]$Coda, [string]$File, [ValidateRange(5, 60)][int]$AttesaSecondi = 15)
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
    $s = [string]$p.PrinterStatus
    $Leggi = { Get-PrintJob -PrinterName $Coda -ErrorAction Stop }
    $Togli = { param($id) Remove-PrintJob -PrinterName $Coda -ID $id -ErrorAction Stop }
    # Un'etichetta del ponte rimasta in coda oltre l'attesa (invio interrotto: ponte chiuso o riavviato durante l'attesa)
    # si toglie: altrimenti uscirebbe alla riaccensione della Zebra, in ritardo. Solo i lavori del ponte, mai gli altri.
    $limit = (Get-Date).AddSeconds(-($AttesaSecondi + 10))
    $tutti = @(& $Leggi)
    $vecchi = @($tutti | Where-Object { $_.DocumentName -eq $NomeDocumento -and $_.SubmittedTime -lt $limit -and -not (([string]$_.JobStatus) -match $StatiStampato) })
    $tolte = 0; $rimaste = 0; $incerte = 0
    if ($vecchi.Count -gt 0) {
      $r = Remove-LavoriPonte -Vecchi $vecchi -Leggi $Leggi -Togli $Togli -Ora $Ora -Pausa $Pausa
      $tolte = $r.Tolte; $rimaste = $r.Rimaste; $incerte = $r.Incerte
      $tutti = @(& $Leggi)
    }
    # I lavori gia' stampati e conservati da Windows ("Mantieni i documenti stampati") non contano come in attesa.
    $attesa = @($tutti | Where-Object { -not (([string]$_.JobStatus) -match $StatiStampato) })
    $ponte = @($attesa | Where-Object { $_.DocumentName -eq $NomeDocumento }).Count
    if ($rimaste -gt 0) { Write-Output ("NON PRONTA: CODA BLOCCATA: {0} etichette del ponte ancora in coda dopo la rimozione: toglierle a mano e non accendere la Zebra finche' c'e' un lavoro del ponte, anche in eliminazione; lavori del ponte {1}" -f $rimaste, $ponte); exit 0 }
    if ($incerte -gt 0) { Write-Output ("NON PRONTA: ESITO INCERTO: {0} etichette del ponte sparite dalla coda senza conferma della rimozione: forse stampate in ritardo, controllare l'etichetta sull'applicatore; lavori del ponte {1}" -f $incerte, $ponte); exit 0 }
    if ($tolte -gt 0) { Write-Output ("NON PRONTA: tolte dalla coda {0} etichette del ponte rimaste da un invio interrotto, non stampate; lavori del ponte {1}" -f $tolte, $ponte); exit 0 }
    if (($s -eq 'Normal' -or $s -eq '0') -and $attesa.Count -eq 0) { Write-Output 'PRONTA' } else { Write-Output ("NON PRONTA: stato {0}, lavori in coda {1}, lavori del ponte {2}" -f $s, $attesa.Count, $ponte) }
    exit 0
  }
  if (-not $File -or -not (Test-Path -LiteralPath $File)) { throw 'File dell''etichetta non trovato.' }
  $bytes = [System.IO.File]::ReadAllBytes($File)
  if ($bytes.Length -lt 6 -or $bytes.Length -gt 65536) { throw 'Dimensione dell''etichetta non valida.' }
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  if (-not $text.StartsWith('^XA') -or -not $text.TrimEnd().EndsWith('^XZ')) { throw 'Il file non e'' un''etichetta ZPL composta dal ponte.' }
  # Il ponte invia solo etichette composte e controllate; qui un secondo controllo: niente ~ (comandi di controllo),
  # niente cambio del prefisso dei comandi (^CC ^CT ^CD) e niente impostazioni salvate o caricate.
  if ($text.Contains('~') -or $text -match '\^(CC|CT|CD|JU|JS|DF|XF|DG|MT|MN|PR|LT|LH)') { throw 'Comando non ammesso nel file: invio rifiutato.' }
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
    IntPtr h; jobId = 0; LastJobId = 0;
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
        EndPagePrinter(h);
        ok = true;
      } finally {
        // Scrittura non riuscita: il lavoro si annulla (AbortPrinter), non si chiude a meta' con EndDocPrinter.
        if (ok) EndDocPrinter(h); else AbortPrinter(h);
      }
      return written;
    } finally { ClosePrinter(h); }
  }
}
"@
  $jobId = 0
  $written = [PrimaColazioneRaw]::Send($Coda, $bytes, [ref]$jobId)
  if ($written -ne $bytes.Length) { throw ("Inviati {0} byte su {1}." -f $written, $bytes.Length) }
  # Il lavoro deve uscire dalla coda (o risultare stampato, se Windows conserva i documenti stampati), senza stati di errore.
  $Leggi = { Get-PrintJob -PrinterName $Coda -ErrorAction Stop }
  $Togli = { param($id) Remove-PrintJob -PrinterName $Coda -ID $id -ErrorAction Stop }
  $w = Wait-UscitaLavoro -JobId $jobId -AttesaSecondi $AttesaSecondi -Leggi $Leggi -Togli $Togli -Ora $Ora -Pausa $Pausa
  $visti = if ($w.Stati) { $w.Stati } else { 'nessuno' }
  switch ($w.Esito) {
    'uscita' { Write-Output ("INVIATA {0} byte, uscita dalla coda in {1} s (stati: {2})" -f $written, $w.Secondi, $visti); exit 0 }
    'tolta' { throw ("NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per {0} s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: {1})." -f $w.Secondi, $visti) }
    'tolta-incerta' { throw ("ESITO INCERTO: lettura della coda non riuscita durante l'attesa; l'etichetta e' stata tolta dalla coda dopo {0} s (stati: {1}): controllare se e' uscita prima di ristamparla." -f $w.Secondi, $visti) }
    'non-confermata' { throw ("NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata (stato {0}): toglierla dalla coda {1} e non accendere la Zebra finche' c'e' un lavoro del ponte, anche in eliminazione." -f $w.Ultimo, $Coda) }
    'non-tolta' { throw ("NON RAGGIUNGIBILE: CODA BLOCCATA: etichetta non tolta dalla coda: toglierla a mano dalla coda {0} e non accendere la Zebra finche' c'e' un lavoro del ponte, anche in eliminazione." -f $Coda) }
    'uscita-tardi' { throw ("ESITO INCERTO: rimozione non riuscita ma l'etichetta non e' piu' in coda: forse stampata in ritardo (stati: {0}). Controllare prima di ristamparla." -f $visti) }
    'non-leggibile' { throw ("ESITO INCERTO: CODA BLOCCATA: coda di Windows non leggibile dopo l'invio: controllare la coda {0} prima di accendere la Zebra." -f $Coda) }
    default { throw ("ESITO INCERTO: etichetta uscita dalla coda dopo stati di errore o letture non riuscite (stati: {0}): controllare se e' stampata prima di ristamparla." -f $visti) }
  }
} catch {
  $messaggio = $_.Exception.Message
  # Nessun lavoro creato (controlli, coda occupata, Add-Type, OpenPrinter, StartDocPrinter): rifiuto certo, si puo' riprovare.
  $avviato = $false
  try { $avviato = ([PrimaColazioneRaw]::LastJobId -ne 0) } catch { $avviato = $false }
  if ($Azione -eq 'Invia' -and -not $avviato) { Write-Output ("RIFIUTATA: " + $messaggio); exit 2 }
  Write-Output ("ERRORE: " + $messaggio)
  exit 1
}
