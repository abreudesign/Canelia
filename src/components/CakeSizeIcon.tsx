import React from 'react';

interface CakeSizeIconProps {
  tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Visual icons requested by user:
 * - Torta Grande: 1 Círculo Grande
 * - Torta Pequeña: 4 Círculos Pequeños (grid 2x2)
 * - Porción: Triángulo / Porción de Pastel
 */
export const CakeSizeIcon: React.FC<CakeSizeIconProps> = ({ 
  tipo = 'grande', 
  className = '', 
  size = 'md' 
}) => {
  const pixelSize = size === 'sm' ? 16 : size === 'lg' ? 24 : 20;

  if (tipo === 'pequena') {
    return (
      <svg 
        width={pixelSize} 
        height={pixelSize} 
        viewBox="0 0 24 24" 
        className={className} 
        aria-label="Torta Pequeña (4 círculos)"
      >
        <circle cx="7" cy="7" r="4" fill="currentColor" />
        <circle cx="17" cy="7" r="4" fill="currentColor" />
        <circle cx="7" cy="17" r="4" fill="currentColor" />
        <circle cx="17" cy="17" r="4" fill="currentColor" />
      </svg>
    );
  }

  if (tipo === 'porcion') {
    return (
      <svg 
        width={pixelSize} 
        height={pixelSize} 
        viewBox="0 0 24 24" 
        className={className} 
        fill="none" 
        stroke="currentColor" 
        strokeWidth="2" 
        strokeLinecap="round" 
        strokeLinejoin="round"
        aria-label="Porción"
      >
        <path d="M12 3a9 9 0 0 1 9 9h-9V3z" fill="currentColor" fillOpacity="0.6" />
        <circle cx="12" cy="12" r="9" />
      </svg>
    );
  }

  // Default: Torta Grande (1 Círculo Grande)
  return (
    <svg 
      width={pixelSize} 
      height={pixelSize} 
      viewBox="0 0 24 24" 
      className={className} 
      fill="none" 
      stroke="currentColor" 
      strokeWidth="2.5"
      aria-label="Torta Grande (1 círculo grande)"
    >
      <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.25" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
};
