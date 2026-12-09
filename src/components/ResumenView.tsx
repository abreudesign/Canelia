import React from 'react';
import { Download, FileSpreadsheet, Layers } from 'lucide-react';
import {
  CostDistributionConfig,
  CurrencyMode,
  ExpenseItem,
  ExternalInvestment,
  Sale,
  SummaryTotals,
} from '../types';
import { generateCSV, getCaracasTodayDate } from '../utils/calculations';
import { SummaryCards } from './SummaryCards';
import { VisualDashboard } from './VisualDashboard';
import { AcumuladoSummaryView } from './AcumuladoSummaryView';
import { ExternalInvestmentsView } from './ExternalInvestmentsView';

interface ResumenViewProps {
  sales: Sale[];
  allSales: Sale[];
  expenses: ExpenseItem[];
  investments: ExternalInvestment[];
  selectedYear: number;
  selectedMonth: number | 'all';
  summary: SummaryTotals;
  config: CostDistributionConfig;
  currencyMode: CurrencyMode;
  defaultTasa: number;
  tasaDolarActual: number;
  producerName?: string;
  onSelectMonth: (month: number | 'all') => void;
  onOpenSheetsSync: () => void;
  onSaveInvestment: (inv: ExternalInvestment) => void;
  onDeleteInvestment: (id: string) => void;
}

export const ResumenView: React.FC<ResumenViewProps> = ({
  sales,
  allSales,
  expenses,
  investments,
  selectedYear,
  selectedMonth,
  summary,
  config,
  currencyMode,
  defaultTasa,
  tasaDolarActual,
  producerName = '',
  onSelectMonth,
  onOpenSheetsSync,
  onSaveInvestment,
  onDeleteInvestment,
}) => {
  const handleExportSalesCSV = () => {
    const csvContent = generateCSV(sales, config, producerName);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `ventas_registro_${getCaracasTodayDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      {/* Unified Page Title & Single Export Hub */}
      <div className="bg-[#151821] rounded-2xl p-4 sm:p-5 border border-[#292f42] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="p-2 rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              <Layers className="w-5 h-5" />
            </span>
            <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight truncate">
              Resumen
            </h1>
          </div>
          <p className="text-xs text-slate-300 mt-1">
            Gráficos financieros, auditoría acumulada, inversión externa y exportaciones
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportSalesCSV}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-[#1c202c] hover:bg-[#252b3d] border border-[#2d3448] rounded-xl transition-colors shadow-xs cursor-pointer"
            title="Descargar archivo CSV compatible con Google Sheets y Excel"
          >
            <Download className="w-4 h-4 text-slate-300 shrink-0" />
            <span>Exportar CSV</span>
          </button>

          <button
            type="button"
            onClick={onOpenSheetsSync}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-200 bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-700/50 rounded-xl transition-colors shadow-xs cursor-pointer"
            title="Sincronizar o exportar registros a Google Sheets"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Exportar Sheets</span>
          </button>
        </div>
      </div>

      {/* KPI Financial Cards + Arqueo */}
      <SummaryCards
        summary={summary}
        config={config}
        currencyMode={currencyMode}
        averageExchangeRate={defaultTasa}
        showArqueo={true}
        producerName={producerName}
      />

      {/* 1. Gráficos y Métricas (Arriba) */}
      <VisualDashboard
        sales={sales}
        allSales={allSales}
        selectedYear={selectedYear}
        selectedMonth={selectedMonth}
        summary={summary}
        config={config}
        currencyMode={currencyMode}
        onSelectMonth={onSelectMonth}
        producerName={producerName}
        embedded
      />

      {/* 2. Resumen Acumulado y Auditoría de Caja (Debajo) */}
      <AcumuladoSummaryView
        allSales={allSales}
        expenses={expenses}
        selectedYear={selectedYear}
        selectedMonth={selectedMonth}
        config={config}
        currencyMode={currencyMode}
        onSelectMonth={(month) => {
          onSelectMonth(month);
        }}
        summary={summary}
        producerName={producerName}
        embedded
      />

      {/* 3. Inversión Externa (Sección dentro de Resumen) */}
      <ExternalInvestmentsView
        investments={investments}
        tasaDolarActual={tasaDolarActual}
        currencyMode={currencyMode}
        onSaveInvestment={onSaveInvestment}
        onDeleteInvestment={onDeleteInvestment}
        embedded
      />
    </div>
  );
};
