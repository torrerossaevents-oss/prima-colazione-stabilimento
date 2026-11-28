@echo off
setlocal
rem PROVA DELL'ETICHETTA A LINEA FERMA. Compone un'etichetta e, solo se confermato, la manda alla coda di stampa.
rem Parte solo il blocco dell'etichetta, mai le impostazioni della Zebra.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
echo PROVA DELL'ETICHETTA - SOLO A LINEA FERMA
set /p "modello=Nome del file .zpl (solo il nome): "
set /p "lotto=Lotto (AAMMGG): "
set /p "scadenza=Scadenza (gg/mm/aaaa): "
set /p "ident=IDENT.: "
node "bridge\prova-etichetta.mjs" --modello "%modello%" --lotto "%lotto%" --scadenza "%scadenza%" --ident "%ident%"
if errorlevel 1 goto :end
choice /C SN /N /M "Mandare questa etichetta alla stampante adesso? [S/N]: "
rem Ctrl+C o nessuna risposta (errorlevel 0) non vale come S.
if not errorlevel 1 goto :end
if errorlevel 2 goto :end
node "bridge\prova-etichetta.mjs" --modello "%modello%" --lotto "%lotto%" --scadenza "%scadenza%" --ident "%ident%" --invia
:end
echo.
pause
popd
exit /b 0
