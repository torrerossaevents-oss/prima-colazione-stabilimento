@echo off
setlocal
rem Cambia SOLO intervals.heartbeatMs e intervals.syncMs in bridge\ponte.local.json (copia del file prima, controllo,
rem scrittura senza BOM). Stampa solo i due valori. Uso: IMPOSTA-INTERVALLI.cmd 2000 10000   (heartbeat, poi sync)
rem Senza numeri mostra i valori di adesso e li chiede (Invio = resta quello di prima).
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "hb=%~1"
set "sync=%~2"
if not "%hb%%sync%"=="" goto :scrivi
node "bridge\imposta-intervalli.mjs"
set /p "hb=heartbeatMs nuovo (Invio = quello di prima): "
set /p "sync=syncMs nuovo (Invio = quello di prima): "
:scrivi
rem Virgolette e spazi tolti: il programma accetta solo cifre e dice cosa non va. Con una variabile vuota la sostituzione
rem non si puo' scrivere nemmeno dentro un if: si salta con goto (come in IMPOSTA-ETICHETTATRICE.cmd).
if not defined hb goto :hb_fatto
set "hb=%hb:"=%"
if not defined hb goto :hb_fatto
set "hb=%hb: =%"
:hb_fatto
if not defined sync goto :sync_fatto
set "sync=%sync:"=%"
if not defined sync goto :sync_fatto
set "sync=%sync: =%"
:sync_fatto
set "args="
if defined hb set "args=--heartbeat-ms %hb%"
if defined sync set "args=%args% --sync-ms %sync%"
if not defined args (
  echo Nessun valore nuovo: niente cambia.
  goto :end
)
node "bridge\imposta-intervalli.mjs" %args%
:end
echo.
pause
popd
exit /b 0
