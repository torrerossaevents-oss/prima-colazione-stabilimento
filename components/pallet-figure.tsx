"use client";
/**
 * Pedana disegnata DI LATO (configuratore dell'11/12/2026; la useranno anche stampe e schermata «Carichi»):
 * - una fascia per strato, dal basso, divisa in «cartoni per strato» quadretti; base EPAL sotto;
 * - cartoni pieni colorati per articolo (fino a 4: --primary-soft, --info-soft, --warn-soft, --wheat-soft; dal quinto
 *   righe diagonali; mai il rosso), cartoni vuoti tratteggiati, strati liberi solo con il contorno tratteggiato;
 * - gli sciolti di più articoli stanno insieme negli strati in cima;
 * - in stampa (mono) solo nero su bianco: cartoni con il contorno, il primo articolo bianco, il secondo a righe, il terzo
 *   nero pieno (poi di nuovo da capo), così gli strati si contano anche con la stampante in bianco e nero.
 */
import { useId } from 'react';
import type { Pallet } from '../lib/pallet-plan';

const SIZES = { small: { width: 54, height: 40 }, big: { width: 150, height: 112 }, print: { width: '30mm', height: '22mm' } } as const;
const FILLS = [
  { fill: 'var(--primary-soft)', stroke: 'var(--primary)' },
  { fill: 'var(--info-soft)', stroke: 'var(--info)' },
  { fill: 'var(--warn-soft)', stroke: 'var(--warn)' },
  { fill: 'var(--wheat-soft)', stroke: '#b98a12' },
];
const KIND_NAMES: Record<Pallet['kind'], string> = { intera: 'intera', strati: 'a strati', mista: 'mista' };

/** «4 strati 00123 + 6 sciolti 00124» */
export function palletContentText(pallet: Pick<Pallet, 'layers'>): string {
  const byCode = new Map<string, { layers: number; loose: number }>();
  for (const l of pallet.layers) { const x = byCode.get(l.code) ?? { layers: 0, loose: 0 }; if (l.full) x.layers++; else x.loose += l.cartons; byCode.set(l.code, x); }
  return [...byCode].flatMap(([code, x]) => [x.layers ? `${x.layers} ${x.layers === 1 ? 'strato' : 'strati'} ${code}` : '', x.loose ? `${x.loose} ${x.loose === 1 ? 'sciolto' : 'sciolti'} ${code}` : '']).filter(Boolean).join(' + ');
}

/**
 * pallet: pedana del piano (strati pieni e sciolti); perLayer e layers: la base e gli strati della pedana; label: inizio
 * dell'aria-label («Pedana 3 di 3»); codes: ordine degli articoli per i colori (uguale su tutte le pedane dell'ordine).
 */
export default function PalletFigure({ pallet, perLayer, layers, size = 'big', mono = false, label, codes }: { pallet: Pick<Pallet, 'kind' | 'cartons' | 'layers'>; perLayer: number; layers: number; size?: 'small' | 'big' | 'print'; mono?: boolean; label: string; codes?: string[] }) {
  const pattern = useId().replace(/:/g, '');
  const order = codes ?? [...new Set(pallet.layers.map(l => l.code))];
  const colorOf = (code: string) => {
    const i = Math.max(0, order.indexOf(code));
    if (mono) return { fill: [ '#fff', `url(#${pattern})`, '#000' ][i % 3], stroke: '#000' };
    return i < FILLS.length ? FILLS[i] : { fill: `url(#${pattern})`, stroke: '#33505f' };
  };
  // Righe di cartoni dal basso: gli strati pieni, poi gli sciolti in fila negli strati in cima.
  const per = Math.max(1, perLayer);
  const rows: (string | null)[][] = [];
  for (const l of pallet.layers.filter(x => x.full)) rows.push(Array.from({ length: per }, (_, i) => i < l.cartons ? l.code : null));
  const loose = pallet.layers.filter(x => !x.full).flatMap(l => Array.from({ length: l.cartons }, () => l.code));
  for (let i = 0; i < loose.length; i += per) rows.push(Array.from({ length: per }, (_, k) => loose[i + k] ?? null));
  const total = Math.max(layers, rows.length, 1);
  const W = 150, H = 112, baseH = 12, gap = 1;
  const cellW = W / per, cellH = (H - baseH - gap) / total;
  const y = (r: number) => H - baseH - gap - (r + 1) * cellH;
  const name = `${label} · ${KIND_NAMES[pallet.kind]} · ${pallet.cartons} CRT${pallet.layers.length ? `: ${palletContentText(pallet)}` : ''}`;
  const dims = SIZES[size];
  return <svg className={`palfig palfig-${size}${mono ? ' palfig-mono' : ''}`} role="img" aria-label={name} viewBox={`0 0 ${W} ${H}`} width={dims.width} height={dims.height} preserveAspectRatio="none">
    <defs><pattern id={pattern} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fff"/><line x1="0" y1="0" x2="0" y2="6" stroke={mono ? '#000' : '#33505f'} strokeWidth="2"/></pattern></defs>
    {Array.from({ length: total }, (_, r) => {
      const row = rows[r];
      if (!row) return <rect key={'free' + r} className="palfig-free" x={0.5} y={y(r) + 0.5} width={W - 1} height={cellH - 1} fill="none" stroke={mono ? '#000' : '#8aa5bd'} strokeDasharray="3 2" vectorEffect="non-scaling-stroke"/>;
      return <g key={'row' + r}>{row.map((code, k) => code
        ? <rect key={k} x={k * cellW + 0.5} y={y(r) + 0.5} width={cellW - 1} height={cellH - 1} fill={colorOf(code).fill} stroke={colorOf(code).stroke} vectorEffect="non-scaling-stroke"/>
        : <rect key={k} x={k * cellW + 0.5} y={y(r) + 0.5} width={cellW - 1} height={cellH - 1} fill="#fff" stroke={mono ? '#000' : '#8aa5bd'} strokeDasharray="2 2" vectorEffect="non-scaling-stroke"/>)}</g>;
    })}
    <g className="palfig-base" fill={mono ? '#000' : '#9a7b4f'}>
      <rect x={0} y={H - baseH} width={W} height={3}/>
      <rect x={0} y={H - baseH + 3} width={18} height={baseH - 3}/>
      <rect x={W / 2 - 9} y={H - baseH + 3} width={18} height={baseH - 3}/>
      <rect x={W - 18} y={H - baseH + 3} width={18} height={baseH - 3}/>
    </g>
  </svg>;
}
