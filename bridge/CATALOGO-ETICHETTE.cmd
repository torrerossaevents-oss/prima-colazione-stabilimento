@echo off
setlocal
rem Controllo a secco dei modelli ZPL e catalogo da importare nel gestionale. Non stampa.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "cartella=%~1"
if "%cartella%"=="" set /p "cartella=Cartella dei modelli ZPL (es. C:\Users\Ufficio\ZPL-etichette): "
rem Toglie le virgolette di "Copia come percorso" e la barra finale.
set "cartella=%cartella:"=%"
if "%cartella:~-1%"=="\" set "cartella=%cartella:~0,-1%"
node "bridge\catalogo-etichette.mjs" "%cartella%"
:end
echo.
pause
popd
exit /b 0
