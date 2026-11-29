@echo off
setlocal
rem Controllo a secco dei modelli ZPL e catalogo da importare nel gestionale. Non stampa.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "cartella=%~1"
if not defined cartella set /p "cartella=Cartella dei modelli ZPL (es. C:\Users\Ufficio\ZPL-etichette): "
rem Toglie le virgolette di "Copia come percorso" e tutte le barre finali (con \" Windows unirebbe la virgoletta alla cartella).
rem Con una variabile vuota l'ultimo carattere non si puo' leggere nemmeno dentro un if: si salta con goto.
if not defined cartella goto :vuota
set "cartella=%cartella:"=%"
if not defined cartella goto :vuota
:barra
if not "%cartella:~-1%"=="\" if not "%cartella:~-1%"=="/" goto :barra_fatta
set "cartella=%cartella:~0,-1%"
if not defined cartella goto :vuota
goto :barra
:barra_fatta
node "bridge\catalogo-etichette.mjs" "%cartella%"
goto :end
:vuota
echo Nessuna cartella indicata: niente fatto.
:end
echo.
pause
popd
exit /b 0
