# Invio RAW di un'etichetta ZPL alla coda di stampa di Windows (stessa strada di ZebraDesigner), oppure stato della coda.
# Uso (dal ponte, core/printer.mjs; a mano solo a linea ferma):
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Stato -Coda "TERMICO DIRETTO"
#   powershell -NoProfile -ExecutionPolicy Bypass -File stampa-raw.ps1 -Azione Invia -Coda "TERMICO DIRETTO" -File etichetta.zpl
# Il file deve contenere SOLO il blocco dell'etichetta composto dal ponte (mai il blocco con ^JUS): qui si ricontrolla.
# Nessuna impostazione della stampante o di Windows viene cambiata.
# Dopo l'invio l'etichetta deve uscire dalla coda entro AttesaSecondi: con la Zebra spenta Windows dice comunque
# "Normal" e terrebbe il lavoro per mandarlo alla riaccensione (etichetta in ritardo, magari a lavorazione cambiata).
# Se resta in coda si toglie e la risposta e' "ERRORE: NON RAGGIUNGIBILE: ...": l'etichetta vale non stampata.
param([ValidateSet('Invia', 'Stato')][string]$Azione = 'Stato', [string]$Coda, [string]$File, [ValidateRange(5, 60)][int]$AttesaSecondi = 15)
$ErrorActionPreference = 'Stop'
# Messaggi in UTF-8 verso il ponte (Node legge UTF-8).
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try {
  if (-not $Coda) { throw 'Manca il nome della coda di stampa.' }
  if ($Azione -eq 'Stato') {
    $p = Get-Printer -Name $Coda
    $s = [string]$p.PrinterStatus
    # Un'etichetta del ponte rimasta in coda oltre l'attesa (invio interrotto: ponte chiuso o riavviato durante l'attesa)
    # si toglie: altrimenti uscirebbe alla riaccensione della Zebra, in ritardo. Solo i lavori del ponte, mai gli altri.
    $limit = (Get-Date).AddSeconds(-($AttesaSecondi + 10))
    $stale = @(Get-PrintJob -PrinterName $Coda -ErrorAction SilentlyContinue | Where-Object { $_.DocumentName -eq 'Prima Colazione - etichetta' -and $_.SubmittedTime -lt $limit -and -not (([string]$_.JobStatus) -match 'Printed|Complete') })
    foreach ($j in $stale) { try { Remove-PrintJob -PrinterName $Coda -ID $j.Id -ErrorAction Stop } catch { } }
    if ($stale.Count -gt 0) { Write-Output ("NON PRONTA: tolte dalla coda {0} etichette del ponte rimaste da un invio interrotto, non stampate." -f $stale.Count); exit 0 }
    # I lavori gia' stampati e conservati da Windows ("Mantieni i documenti stampati") non contano come in attesa.
    $jobs = @(Get-PrintJob -PrinterName $Coda -ErrorAction SilentlyContinue | Where-Object { -not (([string]$_.JobStatus) -match 'Printed|Complete') }).Count
    if (($s -eq 'Normal' -or $s -eq '0') -and $jobs -eq 0) { Write-Output 'PRONTA' } else { Write-Output ("NON PRONTA: stato {0}, lavori in coda {1}" -f $s, $jobs) }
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
  $pending = @(Get-PrintJob -PrinterName $Coda -ErrorAction SilentlyContinue | Where-Object { -not (([string]$_.JobStatus) -match 'Printed|Complete') }).Count
  if ($pending -gt 0) { throw ("Nella coda ci sono {0} lavori in attesa: etichetta non inviata, per non stamparla in ritardo." -f $pending) }
  Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PrimaColazioneRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] data, int count, out int written);
  public static int Send(string printer, byte[] data, out int jobId) {
    IntPtr h; jobId = 0;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      DOCINFO info = new DOCINFO(); info.pDocName = "Prima Colazione - etichetta"; info.pDataType = "RAW";
      jobId = StartDocPrinter(h, 1, info);
      if (jobId == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
      int written = 0;
      try {
        if (!StartPagePrinter(h)) throw new Win32Exception(Marshal.GetLastWin32Error());
        if (!WritePrinter(h, data, data.Length, out written)) throw new Win32Exception(Marshal.GetLastWin32Error());
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
      return written;
    } finally { ClosePrinter(h); }
  }
}
"@
  $jobId = 0
  $written = [PrimaColazioneRaw]::Send($Coda, $bytes, [ref]$jobId)
  if ($written -ne $bytes.Length) { throw ("Inviati {0} byte su {1}." -f $written, $bytes.Length) }
  # Il lavoro deve uscire dalla coda (o risultare stampato, se Windows conserva i documenti stampati).
  $deadline = (Get-Date).AddSeconds($AttesaSecondi)
  $left = $false
  do {
    Start-Sleep -Milliseconds 500
    try { $job = @(Get-PrintJob -PrinterName $Coda -ErrorAction Stop) | Where-Object { $_.Id -eq $jobId } | Select-Object -First 1 }
    catch { throw ("NON RAGGIUNGIBILE: coda di Windows non leggibile dopo l'invio, esito non verificabile: {0}" -f $_.Exception.Message) }
    if (-not $job -or ([string]$job.JobStatus) -match 'Printed|Complete') { $left = $true; break }
  } while ((Get-Date) -lt $deadline)
  if (-not $left) {
    $removed = $false
    try { Remove-PrintJob -PrinterName $Coda -ID $jobId -ErrorAction Stop; $removed = $true } catch { }
    if ($removed) { throw ("NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per {0} s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata." -f $AttesaSecondi) }
    throw ("NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per {0} s e non tolta: toglierla a mano dalla coda {1} prima di riaccendere la Zebra." -f $AttesaSecondi, $Coda)
  }
  Write-Output ("INVIATA {0} byte, uscita dalla coda" -f $written)
  exit 0
} catch {
  Write-Output ("ERRORE: " + $_.Exception.Message)
  exit 1
}
