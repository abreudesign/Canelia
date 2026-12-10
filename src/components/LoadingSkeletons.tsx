import React from 'react';

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <div
    className="bg-[#151821] rounded-2xl border border-[#292f42] overflow-hidden animate-pulse"
    aria-busy="true"
    aria-label="Cargando registros..."
  >
    <div className="px-4 py-3.5 bg-[#1c202c] border-b border-[#292f42] flex items-center justify-between gap-3">
      <div className="h-4 w-36 rounded bg-slate-700/60" />
      <div className="flex items-center gap-2">
        <div className="h-4 w-20 rounded bg-slate-700/50" />
        <div className="h-4 w-20 rounded bg-slate-700/50" />
      </div>
    </div>
    <div className="divide-y divide-[#242938]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="h-4 w-20 rounded bg-slate-800 shrink-0" />
            <div className="h-4 w-40 max-w-full rounded bg-slate-700/70" />
            <div className="hidden sm:block h-4 w-28 rounded bg-slate-800" />
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="h-4 w-16 rounded bg-amber-500/20" />
            <div className="h-7 w-16 rounded-lg bg-slate-800" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const CardsGridSkeleton: React.FC<{ cards?: number }> = ({ cards = 6 }) => (
  <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Cargando tarjetas...">
    <div className="bg-[#151821] rounded-2xl p-4 border border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="h-9 w-full sm:max-w-sm rounded-xl bg-slate-800" />
      <div className="flex items-center gap-2">
        <div className="h-9 w-20 rounded-xl bg-slate-800" />
        <div className="h-9 w-20 rounded-xl bg-slate-800" />
        <div className="h-9 w-24 rounded-xl bg-slate-800" />
      </div>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: cards }).map((_, i) => (
        <div
          key={i}
          className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-slate-800 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-3 w-16 rounded bg-slate-800" />
                <div className="h-4 w-3/4 rounded bg-slate-700/70" />
              </div>
            </div>
            <div className="h-7 w-16 rounded-xl bg-amber-500/20 shrink-0" />
          </div>
          <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#0f121a] border border-[#242938]">
            <div className="h-8 rounded bg-slate-800" />
            <div className="h-8 rounded bg-slate-800" />
          </div>
          <div className="pt-2 border-t border-[#242938] flex items-center justify-between">
            <div className="h-6 w-24 rounded-lg bg-slate-800" />
            <div className="flex gap-1.5">
              <div className="h-7 w-7 rounded-lg bg-slate-800" />
              <div className="h-7 w-7 rounded-lg bg-slate-800" />
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const ExpensesSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Cargando gastos e insumos...">
    <div className="bg-[#151821] rounded-xl p-3 border border-[#292f42] flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-slate-800" />
        <div className="space-y-1.5">
          <div className="h-4 w-44 rounded bg-slate-700/70" />
          <div className="h-3 w-28 rounded bg-slate-800" />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-8 w-28 rounded-xl bg-amber-500/25" />
        <div className="h-8 w-28 rounded-xl bg-slate-800" />
      </div>
    </div>
    <div className="bg-[#151821] rounded-2xl p-4 border border-[#292f42] space-y-3">
      <div className="h-4 w-36 rounded bg-slate-800" />
      <div className="h-7 w-48 rounded bg-slate-700/70" />
      <div className="h-3 w-full max-w-md rounded bg-slate-800" />
    </div>
    <TableSkeleton rows={6} />
  </div>
);

export const CatalogSkeleton: React.FC = () => (
  <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Cargando catálogo...">
    <div className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-800 shrink-0" />
        <div className="space-y-2">
          <div className="h-4 w-44 rounded bg-slate-700/70" />
          <div className="h-3 w-64 max-w-full rounded bg-slate-800" />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-9 w-24 rounded-xl bg-slate-800" />
        <div className="h-9 w-32 rounded-xl bg-amber-500/25" />
      </div>
    </div>
    <CardsGridSkeleton cards={6} />
  </div>
);

export const PageSectionSkeleton: React.FC = () => (
  <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Cargando sección...">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="bg-[#151821] rounded-2xl p-4 border border-[#292f42] space-y-3">
          <div className="h-3.5 w-28 rounded bg-slate-800" />
          <div className="h-6 w-36 rounded bg-slate-700/70" />
          <div className="h-3 w-24 rounded bg-slate-800" />
        </div>
      ))}
    </div>
    <TableSkeleton rows={5} />
  </div>
);
