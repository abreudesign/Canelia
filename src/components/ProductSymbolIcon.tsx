import React from 'react';
import { normalizeText } from '../utils/recipeCostEngine';

export type ProductSymbolKey =
  | 'pina'
  | 'vainilla'
  | 'chocolate'
  | 'zanahoria'
  | 'manzana'
  | 'roles'
  | 'galletas'
  | 'borek'
  | 'generico';

export interface ProductSymbolMeta {
  key: ProductSymbolKey;
  label: string;
  badgeClass: string;
}

export const PRODUCT_SYMBOL_OPTIONS: ProductSymbolMeta[] = [
  {
    key: 'pina',
    label: 'Torta de Piña',
    badgeClass:
      'bg-amber-100/90 dark:bg-amber-950/70 border-amber-300/80 dark:border-amber-700/60',
  },
  {
    key: 'vainilla',
    label: 'Vainilla',
    badgeClass:
      'bg-yellow-50 dark:bg-amber-950/50 border-amber-200/90 dark:border-amber-800/50',
  },
  {
    key: 'chocolate',
    label: 'Chocolate',
    badgeClass:
      'bg-stone-100 dark:bg-stone-900/90 border-stone-300/80 dark:border-stone-700/70',
  },
  {
    key: 'zanahoria',
    label: 'Zanahoria',
    badgeClass:
      'bg-orange-100/90 dark:bg-orange-950/60 border-orange-300/80 dark:border-orange-800/50',
  },
  {
    key: 'manzana',
    label: 'Tarta de Manzana',
    badgeClass:
      'bg-rose-50 dark:bg-rose-950/60 border-rose-200/90 dark:border-rose-800/50',
  },
  {
    key: 'roles',
    label: 'Roles de Canela',
    badgeClass:
      'bg-amber-50 dark:bg-orange-950/60 border-orange-200/90 dark:border-orange-800/50',
  },
  {
    key: 'galletas',
    label: 'Galletas Craqueladas',
    badgeClass:
      'bg-slate-100 dark:bg-slate-900/90 border-slate-300/80 dark:border-slate-700/70',
  },
  {
    key: 'borek',
    label: 'Börek / Hojaldre',
    badgeClass:
      'bg-yellow-100/80 dark:bg-yellow-950/50 border-amber-300/70 dark:border-amber-700/50',
  },
  {
    key: 'generico',
    label: 'Repostería General',
    badgeClass:
      'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700',
  },
];

const VALID_KEYS = new Set<ProductSymbolKey>(PRODUCT_SYMBOL_OPTIONS.map((o) => o.key));

export function resolveProductSymbol(
  name: string,
  explicitIcon?: string,
  id?: string
): ProductSymbolKey {
  if (explicitIcon && VALID_KEYS.has(explicitIcon as ProductSymbolKey)) {
    return explicitIcon as ProductSymbolKey;
  }

  const combined = normalizeText(`${name || ''} ${id || ''}`);

  if (combined.includes('pina') || combined.includes('piña')) return 'pina';
  if (combined.includes('chocolate') || combined.includes('cacao') || combined.includes('brownie')) return 'chocolate';
  if (combined.includes('zanahoria') || combined.includes('carrot')) return 'zanahoria';
  if (combined.includes('manzana') || combined.includes('apple') || combined.includes('pie')) return 'manzana';
  if (combined.includes('rol') || combined.includes('canela') || combined.includes('cinnamon')) return 'roles';
  if (combined.includes('galleta') || combined.includes('craquelada') || combined.includes('cookie')) return 'galletas';
  if (combined.includes('borek') || combined.includes('börek') || combined.includes('empanada') || combined.includes('turca')) return 'borek';
  if (combined.includes('vainilla') || combined.includes('vanilla')) return 'vainilla';

  return 'generico';
}

export function getProductSymbolMeta(symbol: ProductSymbolKey): ProductSymbolMeta {
  return (
    PRODUCT_SYMBOL_OPTIONS.find((o) => o.key === symbol) ||
    PRODUCT_SYMBOL_OPTIONS[PRODUCT_SYMBOL_OPTIONS.length - 1]
  );
}

interface ProductSymbolIconProps {
  name?: string;
  symbol?: string;
  recipeId?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  withBadge?: boolean;
  className?: string;
}

/**
 * Simplified, ultra-lightweight vector SVG icons per bakery product
 * for instant visual recognition without reading text.
 */
export const ProductSymbolIcon: React.FC<ProductSymbolIconProps> = ({
  name = '',
  symbol,
  recipeId,
  size = 'md',
  withBadge = true,
  className = '',
}) => {
  const resolved = resolveProductSymbol(name, symbol, recipeId);
  const meta = getProductSymbolMeta(resolved);

  const svgPx = size === 'sm' ? 22 : size === 'lg' ? 36 : size === 'xl' ? 44 : 28;
  const badgeDims =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : size === 'lg'
      ? 'w-12 h-12 rounded-xl'
      : size === 'xl'
      ? 'w-14 h-14 rounded-2xl'
      : 'w-11 h-11 rounded-xl';

  const renderSvg = () => {
    switch (resolved) {
      case 'pina':
        // Caramelized golden cake ring with iconic pineapple slice + red cherry center
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Torta de Piña">
            <circle cx="20" cy="20" r="17" fill="#D97706" />
            <circle cx="20" cy="20" r="14.5" fill="#FBBF24" />
            <circle cx="20" cy="20" r="11.5" fill="#FDE68A" stroke="#D97706" strokeWidth="1.2" />
            {/* Pineapple radial lines */}
            <path d="M20 8.5V15.5M20 24.5V31.5M8.5 20H15.5M24.5 20H31.5M11.9 11.9L16.8 16.8M23.2 23.2L28.1 28.1M28.1 11.9L23.2 16.8M16.8 23.2L11.9 28.1" stroke="#D97706" strokeWidth="1.3" strokeLinecap="round" />
            {/* Center cherry */}
            <circle cx="20" cy="20" r="4.5" fill="#DC2626" />
            <circle cx="18.6" cy="18.6" r="1.2" fill="#FCA5A5" />
          </svg>
        );

      case 'vainilla':
        // Classic golden vanilla sponge layer cake with cream swirl & vanilla flower/pod accent
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Torta de Vainilla">
            {/* Cake base */}
            <rect x="6" y="16" width="28" height="16" rx="4" fill="#F59E0B" />
            <rect x="6" y="16" width="28" height="10" rx="3" fill="#FDE68A" />
            {/* Center filling line */}
            <path d="M6 24.5H34" stroke="#FFFBEB" strokeWidth="2.5" />
            {/* Cream frosting top drip */}
            <path
              d="M6 16.5C6 13.5 8.5 11.5 11.5 11.5H28.5C31.5 11.5 34 13.5 34 16.5C34 18 32 19 30.5 18C29 17 28 20.5 26 20.5C24 20.5 23.5 17.5 21.5 17.5C19.5 17.5 19 21 17 21C15 21 14 17.5 12 17.5C10 17.5 9.5 19.5 8 19.5C6.8 19.5 6 18 6 16.5Z"
              fill="#FFFDF5"
              stroke="#F59E0B"
              strokeWidth="1.2"
            />
            {/* Vanilla bean curl & blossom */}
            <circle cx="20" cy="9" r="3.2" fill="#FEF3C7" stroke="#D97706" strokeWidth="1.2" />
            <circle cx="20" cy="9" r="1.1" fill="#92400E" />
          </svg>
        );

      case 'chocolate':
        // Rich dark chocolate cake with glossy fudge drip & cocoa square
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Torta de Chocolate">
            {/* Dark sponge body */}
            <rect x="6" y="16" width="28" height="16.5" rx="4" fill="#451A03" />
            {/* Filling stripe */}
            <path d="M6 25H34" stroke="#92400E" strokeWidth="2.5" />
            {/* Glossy chocolate ganache top & drips */}
            <path
              d="M6 16C6 13 8.5 11 11.5 11H28.5C31.5 11 34 13 34 16C34 18 32.5 19.5 31 19C29.5 18.5 29 22.5 27 22.5C25 22.5 24.5 17.5 22.5 17.5C20.5 17.5 20 23.5 18 23.5C16 23.5 15.5 18 13.5 18C11.5 18 11 21 9.5 21C8 21 6 18.5 6 16Z"
              fill="#78350F"
            />
            {/* Shine highlight */}
            <path d="M11 13.5H19" stroke="#D97706" strokeWidth="1.5" strokeLinecap="round" opacity="0.65" />
            {/* Tilted chocolate square on top */}
            <rect x="17" y="5.5" width="7.5" height="6.5" rx="1.2" transform="rotate(12 20 8.5)" fill="#5C260B" stroke="#B45309" strokeWidth="1" />
          </svg>
        );

      case 'zanahoria':
        // Spiced carrot cake with white cream-cheese frosting & crisp orange carrot emblem
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Torta de Zanahoria">
            {/* Spiced cake body */}
            <rect x="6" y="17" width="28" height="15" rx="4" fill="#C2410C" />
            <path d="M6 25H34" stroke="#FFFBEB" strokeWidth="2.4" />
            {/* White frosting cap */}
            <path
              d="M6 17C6 14 8.5 12 11.5 12H28.5C31.5 12 34 14 34 17C34 19 32 20 30 19C28 18 27 21 25 21C23 21 22 18.5 20 18.5C18 18.5 17 21 15 21C13 21 12 18.5 10 19C8 19.5 6 19 6 17Z"
              fill="#FFFFFF"
              stroke="#EA580C"
              strokeWidth="1.2"
            />
            {/* Minimalist carrot on top */}
            <path d="M16 10.5L25 7.5C26 7.2 26.8 8.2 26.3 9.1L21 15C20.2 15.8 18.8 15.5 18.5 14.5L16 10.5Z" fill="#F97316" />
            {/* Green carrot leaves */}
            <path d="M25.5 7.8C27 6 29 5.5 30 6.5M26 8.2C28 7.5 29.5 8.5 29.5 10" stroke="#16A34A" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        );

      case 'manzana':
        // Golden lattice pie rim with red apple silhouette
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Tarta de Manzana">
            {/* Pie crust outer ring */}
            <circle cx="20" cy="21" r="15.5" fill="#D97706" />
            <circle cx="20" cy="21" r="13" fill="#FDE68A" />
            {/* Subtle lattice lines */}
            <path d="M11 16H29M10 21H30M11 26H29M15 11V31M20 10V32M25 11V31" stroke="#F59E0B" strokeWidth="1.5" opacity="0.55" />
            {/* Stylized red apple centerpiece */}
            <path
              d="M20 14.5C17.2 13 13.5 14.5 13.5 19.2C13.5 24 16.5 28.5 18.8 28.5C19.5 28.5 19.8 28 20 28C20.2 28 20.5 28.5 21.2 28.5C23.5 28.5 26.5 24 26.5 19.2C26.5 14.5 22.8 13 20 14.5Z"
              fill="#DC2626"
            />
            {/* Stem & green leaf */}
            <path d="M20 14.5V10.5" stroke="#78350F" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M20 12C22 9.5 25 9.8 25.5 11.8C23.8 13.2 21.5 13 20 12Z" fill="#16A34A" />
            {/* Gloss */}
            <circle cx="16.5" cy="18" r="1.4" fill="#FCA5A5" opacity="0.8" />
          </svg>
        );

      case 'roles':
        // Classic cinnamon roll spiral with creamy white icing drizzle
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Roles de Canela">
            {/* Golden pastry base */}
            <circle cx="20" cy="20" r="15" fill="#D97706" />
            <circle cx="20" cy="20" r="13" fill="#FCD34D" />
            {/* Cinnamon spiral */}
            <path
              d="M20 20C20 18.2 21.8 17 23.4 18C25.5 19.3 25.2 22.8 22.8 24.2C19.5 26.2 15.2 24.4 14.2 20.6C12.9 15.8 16.4 11 21.4 10.6C27.2 10.1 31.6 15.2 31.2 21C30.8 27.6 24.8 32 18.2 31.2"
              stroke="#7C2D12"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            {/* Glaze drizzle streaks */}
            <path
              d="M11 15.5C15 13 24 12.5 29.5 16M10.5 22.5C15.5 20.5 24 20.5 29.5 23.5"
              stroke="#FFFBEB"
              strokeWidth="2.2"
              strokeLinecap="round"
              opacity="0.92"
            />
          </svg>
        );

      case 'galletas':
        // Dark cocoa crinkle cookie with iconic white powdered-sugar cracks
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Galletas Craqueladas">
            {/* Powdered sugar outer rim + dark cocoa crinkle body */}
            <circle cx="20" cy="20" r="15.5" fill="#E2E8F0" />
            <circle cx="20" cy="20" r="13.5" fill="#3F1D0B" />
            {/* Crinkle white cracks */}
            <path
              d="M20 7L18 14L11 11M29 12L23 17L26 23M32 22L24 22L21 31M9 21L15 20L13 29M17 17L23 19"
              stroke="#FFFFFF"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Cocoa chunk highlights */}
            <circle cx="15" cy="14" r="1.5" fill="#6D3315" />
            <circle cx="26" cy="16" r="1.3" fill="#6D3315" />
            <circle cx="19" cy="26" r="1.6" fill="#6D3315" />
          </svg>
        );

      case 'borek':
        // Golden flaky Turkish pastry triangle/spiral with sesame seeds
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Börek Empanada Turca">
            {/* Flaky golden triangle/roll pastry */}
            <path
              d="M20 6L34 29C34.8 30.3 33.8 32 32.3 32H7.7C6.2 32 5.2 30.3 6 29L20 6Z"
              fill="#D97706"
            />
            <path
              d="M20 9L31.5 28.5C32 29.3 31.4 30.2 30.5 30.2H9.5C8.6 30.2 8 29.3 8.5 28.5L20 9Z"
              fill="#FBBF24"
            />
            {/* Flaky pastry fold lines */}
            <path d="M13 26.5H27M15.5 22H24.5" stroke="#B45309" strokeWidth="1.5" strokeLinecap="round" opacity="0.65" />
            {/* Sesame / nigella seeds */}
            <ellipse cx="20" cy="16" rx="1.1" ry="1.8" fill="#FFFBEB" transform="rotate(15 20 16)" />
            <ellipse cx="16" cy="20" rx="1.1" ry="1.7" fill="#1E293B" transform="rotate(-20 16 20)" />
            <ellipse cx="24" cy="20" rx="1.1" ry="1.7" fill="#FFFBEB" transform="rotate(25 24 20)" />
            {/* Small green herb accent (spinach/ricotta hint) */}
            <circle cx="20" cy="25" r="2" fill="#16A34A" />
          </svg>
        );

      default:
        // Generic clean bakery cake symbol
        return (
          <svg width={svgPx} height={svgPx} viewBox="0 0 40 40" fill="none" aria-label="Receta de Repostería">
            <rect x="7" y="17" width="26" height="15" rx="4" fill="#F59E0B" />
            <path
              d="M7 17C7 14 9.5 12 12.5 12H27.5C30.5 12 33 14 33 17C33 19 31 20 29 19C27 18 26 21 24 21C22 21 21 18.5 19.5 18.5C18 18.5 17 21 15 21C13 21 12 18.5 10.5 19C9 19.5 7 19 7 17Z"
              fill="#FEF3C7"
              stroke="#D97706"
              strokeWidth="1.2"
            />
            <circle cx="20" cy="9" r="2.8" fill="#EA580C" />
          </svg>
        );
    }
  };

  if (!withBadge) {
    return <span className={`inline-flex items-center justify-center shrink-0 ${className}`}>{renderSvg()}</span>;
  }

  return (
    <span
      title={meta.label}
      className={`inline-flex items-center justify-center shrink-0 border shadow-2xs ${badgeDims} ${meta.badgeClass} ${className}`}
    >
      {renderSvg()}
    </span>
  );
};
