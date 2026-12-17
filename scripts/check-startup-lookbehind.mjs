/**
 * Controllo del pacchetto costruito (revisione del reparto del 17/12/2026, PR #75): nessun lookbehind «(?<=» / «(?<!»
 * nei file che partono con la pagina. Safari dell'iPad prima della 16.4 non lo conosce e la pagina non partirebbe.
 * Partono con la pagina: l'ingresso, le pagine (components/*-app.tsx) e quello che importano in modo statico; i file
 * caricati solo con import() dinamico (per esempio lib/label-reader.ts) non fermano l'avvio.
 * È un passo di npm run build (scripts/run-framework.mjs): senza manifest o senza pagine la build si ferma, non salta.
 * Prove: tests/item-search-correzioni.test.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const LOOKBEHIND = /\(\?<[=!]/;

/** File del pacchetto (in clientDir) che partono con la pagina e contengono un lookbehind. */
export function startupLookbehind(clientDir = "dist/client") {
  const manifestPath = join(clientDir, ".vite/manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`Controllo del pacchetto: manca il manifest ${manifestPath}.`);
  /** @type {Record<string, { file: string; src?: string; isEntry?: boolean; imports?: string[] }>} */
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  const todo = Object.keys(m).filter(k => m[k].isEntry || /^components\/[^/]+-app\.tsx$/.test(m[k].src ?? ""));
  const seen = new Set();
  while (todo.length) { const k = todo.pop(); if (seen.has(k) || !m[k]) continue; seen.add(k); todo.push(...(m[k].imports ?? [])); }
  if (![...seen].some(k => /^components\/[^/]+-app\.tsx$/.test(m[k].src ?? ""))) throw new Error("Controllo del pacchetto: manifest senza pagine (components/*-app.tsx).");
  return [...seen].map(k => m[k].file).filter(file => LOOKBEHIND.test(readFileSync(join(clientDir, file), "utf8"))).sort();
}

/** Passo della build: true se il pacchetto va bene; se no scrive cosa non va. */
export function checkStartupBundle(clientDir = "dist/client") {
  try {
    const bad = startupLookbehind(clientDir);
    if (!bad.length) { console.log("Controllo del pacchetto: nessun lookbehind nei file che partono con la pagina."); return true; }
    console.error(`Controllo del pacchetto: lookbehind «(?<» nei file che partono con la pagina (Safari dell'iPad prima della 16.4 non li apre): ${bad.join(", ")}`);
  } catch (err) { console.error(err instanceof Error ? err.message : String(err)); }
  return false;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(checkStartupBundle(process.argv[2]) ? 0 : 1);
