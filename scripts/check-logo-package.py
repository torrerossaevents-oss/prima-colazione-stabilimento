"""Controlla che il pacchetto del ponte nel repository corrisponda ai sorgenti (CI e prima di un commit).

Apre public/downloads/ponte-logo-preparazione.zip e verifica:
- l'elenco delle voci e' esattamente FILES di scripts/package-logo.py, piu' MANIFEST.json, tutto sotto prima-colazione-logo/;
- ogni voce e' uguale, byte per byte, al file sorgente;
- le impronte SHA-256 del MANIFEST sono quelle delle voci, per gli stessi file;
- la versione del MANIFEST e' uguale a BRIDGE_VERSION in bridge/core/service.mjs;
- le guide copiate accanto allo ZIP sono uguali ai sorgenti.
Con --base <riferimento> (origin/main in una PR; nella CI, per un push su main, il commit prima del push) confronta anche
con lo ZIP di quel riferimento: se un file del pacchetto o l'elenco FILES e' cambiato, la versione deve essere piu' alta,
confrontata a numeri (1.4.10 dopo 1.4.9). Una base non leggibile (riferimento assente, ZIP mancante o rovinato, MANIFEST
illeggibile) e' un problema; il confronto si salta, dicendolo, solo con una base vuota o di soli zeri (primo push di un ramo).
Non usa git diff sullo ZIP (la compressione puo' cambiare tra versioni di zlib): confronta i contenuti.
Uso: python3 scripts/check-logo-package.py [--base origin/main]   (esce con 1 e l'elenco dei problemi se qualcosa non torna)
"""
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from zipfile import BadZipFile, ZipFile
import io
import json
import subprocess
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "prima-colazione-logo/"
COPIES = {
    "guida-collegamento-logo.md": "docs/COLLEGAMENTO-LOGO.md",
    "programma-logo-24ce.md": "docs/PROGRAMMA-LOGO-24CE.md",
    "foglio-collaudo-linea.md": "docs/FOGLIO-COLLAUDO-LINEA.md",
}


def package_files():
    sys.dont_write_bytecode = True  # niente __pycache__ nel repository
    spec = spec_from_file_location("package_logo", ROOT / "scripts" / "package-logo.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)  # solo definizioni: main() parte solo da riga di comando
    return list(module.FILES)


def version_key(value):
    """Versione come tupla di numeri (1.4.10 > 1.4.9); None se non e' fatta solo di numeri separati da punti."""
    if not isinstance(value, str) or not re.fullmatch(r"\d+(\.\d+)*", value):
        return None
    return tuple(int(part) for part in value.split("."))


def compare_with_base(base, files, bridge_version, problems):
    """File del pacchetto (o elenco FILES) cambiati rispetto alla base vogliono una versione piu' alta, a numeri."""
    if not base.strip() or set(base.strip()) == {"0"}:
        print(f"Confronto con la base non eseguito: base {base!r} vuota o di soli zeri (primo push del ramo).")
        return
    try:
        raw = subprocess.run(["git", "show", f"{base}:public/downloads/ponte-logo-preparazione.zip"], cwd=ROOT, capture_output=True, check=True).stdout
        with ZipFile(io.BytesIO(raw)) as old:
            old_manifest = json.loads(old.read(PREFIX + "MANIFEST.json").decode("utf-8"))
    except (subprocess.CalledProcessError, OSError, KeyError, ValueError, BadZipFile) as error:
        detail = (error.stderr.decode("utf-8", "replace") if isinstance(error, subprocess.CalledProcessError) and error.stderr else str(error)).strip()
        problems.append(f"Confronto con {base} non riuscito ({type(error).__name__}: {detail[:200]}): base non leggibile.")
        return
    old_hashes = old_manifest.get("sha256") if isinstance(old_manifest, dict) else None
    old_version = old_manifest.get("version") if isinstance(old_manifest, dict) else None
    if not isinstance(old_hashes, dict) or not old_hashes:
        problems.append(f"Confronto con {base} non riuscito: MANIFEST della base senza impronte.")
        return
    changed = []
    for name in sorted(set(files) | set(old_hashes)):
        path = ROOT / name
        # Prima l'esistenza, poi la lettura: un file della base cancellato o tolto da FILES conta come cambiato.
        if name not in files or name not in old_hashes or not path.is_file() or sha256(path.read_bytes()).hexdigest() != old_hashes[name]:
            changed.append(name)
    if sorted(old_hashes) != sorted(files):
        changed.append("(elenco FILES)")
    old_key, new_key = version_key(old_version), version_key(bridge_version)
    if old_key is None or new_key is None:
        problems.append(f"Versione non confrontabile con {base}: base {old_version!r}, attuale {bridge_version!r} (servono numeri separati da punti).")
        return
    # Regola: tra due commit del main uno dopo l'altro mai due ZIP diversi con la stessa versione. Dentro una PR non ancora unita
    # lo ZIP puo' cambiare con lo stesso numero: vale solo quello della testa unita, e il PC del reparto lega ogni verifica allo
    # SHA-256 dello ZIP. Qui si confrontano le impronte dei file con il MANIFEST dello ZIP della base, non i byte dei due ZIP.
    if changed and new_key <= old_key:
        problems.append(f"File del pacchetto cambiati rispetto a {base} ({', '.join(changed[:8])}{'…' if len(changed) > 8 else ''}) con la versione {bridge_version}, non piu' alta di {old_version}: serve una versione nuova del ponte.")
        return
    if new_key < old_key:
        problems.append(f"Versione {bridge_version} piu' bassa di quella di {base} ({old_version}).")
        return
    print(f"Confronto con {base}: {len(changed)} file del pacchetto cambiati, versione {old_version} -> {bridge_version}.")


def main():
    problems = []
    files = package_files()
    if len(set(files)) != len(files):
        problems.append("FILES contiene nomi ripetuti.")
    match = re.search(r"export const BRIDGE_VERSION = '([^']+)';", (ROOT / "bridge/core/service.mjs").read_text(encoding="utf-8"))
    bridge_version = match.group(1) if match else None
    if not bridge_version:
        problems.append("BRIDGE_VERSION non trovato in bridge/core/service.mjs.")
    target = ROOT / "public/downloads/ponte-logo-preparazione.zip"
    with ZipFile(target) as archive:
        names = archive.namelist()
        expected = sorted([PREFIX + name for name in files] + [PREFIX + "MANIFEST.json"])
        if len(set(names)) != len(names):
            problems.append("Voci ripetute nello ZIP.")
        missing = sorted(set(expected) - set(names))
        extra = sorted(set(names) - set(expected))
        if missing:
            problems.append("Voci mancanti nello ZIP: " + ", ".join(missing))
        if extra:
            problems.append("Voci nello ZIP che non sono in FILES: " + ", ".join(extra))
        try:
            manifest = json.loads(archive.read(PREFIX + "MANIFEST.json").decode("utf-8"))
        except KeyError:
            manifest = {}
        if manifest.get("version") != bridge_version:
            problems.append(f"Versione del MANIFEST {manifest.get('version')!r} diversa da BRIDGE_VERSION {bridge_version!r}: rifare il pacchetto con una versione nuova.")
        hashes = manifest.get("sha256", {})
        if sorted(hashes) != sorted(files):
            problems.append("Le impronte del MANIFEST non sono esattamente quelle dei file di FILES.")
        for name in files:
            entry = PREFIX + name
            if entry not in names:
                continue
            data = archive.read(entry)
            if not (ROOT / name).is_file():
                problems.append(f"{name}: file di FILES mancante nei sorgenti.")
                continue
            source = (ROOT / name).read_bytes()
            if data != source:
                problems.append(f"{name}: la voce nello ZIP e' diversa dal sorgente (rifare il pacchetto con python3 scripts/package-logo.py e una versione nuova).")
            if hashes.get(name) != sha256(data).hexdigest():
                problems.append(f"{name}: impronta SHA-256 del MANIFEST diversa dalla voce dello ZIP.")
    for copy, source in COPIES.items():
        if not (ROOT / "public/downloads" / copy).is_file() or not (ROOT / source).is_file():
            problems.append(f"public/downloads/{copy} o {source} mancante.")
        elif (ROOT / "public/downloads" / copy).read_bytes() != (ROOT / source).read_bytes():
            problems.append(f"public/downloads/{copy} diverso da {source}.")
    # Confronto con la base: file del pacchetto cambiati con una versione non piu' alta = due pacchetti diversi con lo stesso
    # numero, o un numero tornato indietro. Uso: --base origin/main; nella CI, per un push su main, il commit prima del push.
    if "--base" in sys.argv:
        index = sys.argv.index("--base")
        if index + 1 >= len(sys.argv):
            problems.append("Manca il riferimento dopo --base.")
        else:
            compare_with_base(sys.argv[index + 1], files, bridge_version, problems)
    if problems:
        print("PACCHETTO DEL PONTE NON ALLINEATO AI SORGENTI:")
        for p in problems:
            print("- " + p)
        sys.exit(1)
    print(f"Pacchetto del ponte allineato: {len(files)} file piu' MANIFEST, versione {bridge_version}.")


if __name__ == "__main__":
    main()
