"""Controlla che il pacchetto del ponte nel repository corrisponda ai sorgenti (CI e prima di un commit).

Apre public/downloads/ponte-logo-preparazione.zip e verifica:
- l'elenco delle voci e' esattamente FILES di scripts/package-logo.py, piu' MANIFEST.json, tutto sotto prima-colazione-logo/;
- ogni voce e' uguale, byte per byte, al file sorgente;
- le impronte SHA-256 del MANIFEST sono quelle delle voci, per gli stessi file;
- la versione del MANIFEST e' uguale a BRIDGE_VERSION in bridge/core/service.mjs;
- le guide copiate accanto allo ZIP sono uguali ai sorgenti.
Non usa git diff sullo ZIP (la compressione puo' cambiare tra versioni di zlib): confronta i contenuti.
Uso: python3 scripts/check-logo-package.py   (esce con 1 e l'elenco dei problemi se qualcosa non torna)
"""
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from zipfile import ZipFile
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
            source = (ROOT / name).read_bytes()
            if data != source:
                problems.append(f"{name}: la voce nello ZIP e' diversa dal sorgente (rifare il pacchetto con python3 scripts/package-logo.py e una versione nuova).")
            if hashes.get(name) != sha256(data).hexdigest():
                problems.append(f"{name}: impronta SHA-256 del MANIFEST diversa dalla voce dello ZIP.")
    for copy, source in COPIES.items():
        if (ROOT / "public/downloads" / copy).read_bytes() != (ROOT / source).read_bytes():
            problems.append(f"public/downloads/{copy} diverso da {source}.")
    # Confronto con la base (per esempio origin/main in una PR): file del pacchetto cambiati con la stessa versione = due
    # pacchetti diversi con lo stesso numero. Uso: --base origin/main (se la base non si legge, il confronto si salta e lo dice).
    if "--base" in sys.argv:
        base = sys.argv[sys.argv.index("--base") + 1]
        try:
            raw = subprocess.run(["git", "show", f"{base}:public/downloads/ponte-logo-preparazione.zip"], cwd=ROOT, capture_output=True, check=True).stdout
            with ZipFile(io.BytesIO(raw)) as old:
                old_manifest = json.loads(old.read(PREFIX + "MANIFEST.json").decode("utf-8"))
                old_hashes = old_manifest.get("sha256", {})
            changed = sorted(n for n in set(files) | set(old_hashes) if old_hashes.get(n) != sha256((ROOT / n).read_bytes()).hexdigest() if (ROOT / n).exists()) + sorted(n for n in old_hashes if not (ROOT / n).exists())
            if changed and old_manifest.get("version") == bridge_version:
                problems.append(f"File del pacchetto cambiati rispetto a {base} ({', '.join(changed[:8])}{'…' if len(changed) > 8 else ''}) con la stessa versione {bridge_version}: serve una versione nuova del ponte.")
            else:
                print(f"Confronto con {base}: {len(changed)} file del pacchetto cambiati, versione {old_manifest.get('version')} -> {bridge_version}.")
        except (subprocess.CalledProcessError, KeyError, ValueError) as error:
            print(f"Confronto con {base} non eseguito: {error}")
    if problems:
        print("PACCHETTO DEL PONTE NON ALLINEATO AI SORGENTI:")
        for p in problems:
            print("- " + p)
        sys.exit(1)
    print(f"Pacchetto del ponte allineato: {len(files)} file piu' MANIFEST, versione {bridge_version}.")


if __name__ == "__main__":
    main()
