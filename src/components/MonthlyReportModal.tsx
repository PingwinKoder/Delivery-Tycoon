import React, { useEffect } from 'react';
import { Calendar, CheckCircle2, Frown, Meh, Smile, TrendingDown, TrendingUp, X } from 'lucide-react';
import { getMonthName, t } from '../i18n/translations';
import type { MonthlySettlementRecord } from '../types/orders';
import { formatCurrencyUsd } from '../utils/orderEconomy';
import type { SupportedLanguage } from '../utils/settingsSystem';

interface MonthlyReportModalProps {
  record: MonthlySettlementRecord | null;
  language: SupportedLanguage;
  onClose: () => void;
}

export const MonthlyReportModal: React.FC<MonthlyReportModalProps> = ({
  record,
  language,
  onClose,
}) => {
  useEffect(() => {
    if (!record) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [record, onClose]);

  if (!record) return null;

  const prevMonthIndex = (record.monthIndex + 11) % 12;
  const prevMonthYear = record.monthIndex === 0 ? record.year - 1 : record.year;
  const periodTitle = `${getMonthName(language, prevMonthIndex, false)} ${t(language, 'hud.yearFull', { year: prevMonthYear })}`;

  const totalRevenue =
    typeof record.totalRevenue === 'number'
      ? record.totalRevenue
      : (record.shortTermRevenue ?? 0) + record.longTermContractPayout;
  const totalExpenses =
    typeof record.totalExpenses === 'number'
      ? record.totalExpenses
      : record.totalFixedCosts +
        (record.fuelExpenses ?? 0) +
        (record.repairExpenses ?? 0) +
        (record.penaltyExpenses ?? 0);
  const netResult = totalRevenue - totalExpenses;
  const completedOrders = record.completedOrdersCount ?? 0;
  const avgSat = Math.round(
    Math.max(0, Math.min(100, record.averageSatisfaction ?? 80))
  );
  const satColorClass =
    avgSat >= 80 ? 'text-[#15803d]' : avgSat >= 60 ? 'text-[#b45309]' : 'text-[#b91c1c]';
  const SatIcon = avgSat >= 80 ? Smile : avgSat >= 60 ? Meh : Frown;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthly-report-heading"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div className="w-[92vw] max-w-md max-h-[92vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden touch-auto">
        {/* Kraft Folder Header with grommet & close X */}
        <div className="dt-kraft-header flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#f8f2e6] border-[1.5px] border-[#8a6d4b] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.35)]">
              <Calendar className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="monthly-report-heading"
                className="dt-font-display uppercase text-base sm:text-xl font-extrabold tracking-wide text-[#231c16] leading-tight truncate"
              >
                {t(language, 'monthlyReport.title')}
              </h2>
              <p className="dt-font-hand text-sm text-[#7c2d12] font-semibold leading-tight truncate">
                {periodTitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="dt-grommet" aria-hidden="true" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t(language, 'monthlyReport.closeAria')}
              className="min-w-[34px] min-h-[34px] p-1.5 rounded-lg flex items-center justify-center shrink-0 dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Cream Accounting Balance Sheet / Invoice Body */}
        <div className="overflow-y-auto overscroll-contain p-3.5 sm:p-4">
          <div className="dt-paper-card p-3.5 sm:p-4 space-y-3">
            <span className="dt-tape-strip" aria-hidden="true" />
            <div className="grid grid-cols-2 gap-2.5 font-mono-nums">
              <div className="dt-paper-inset p-3">
                <div className="dt-font-hand text-xs sm:text-sm font-semibold text-[#5c4e3f] mb-0.5">
                  {t(language, 'monthlyReport.earned')}
                </div>
                <div className="text-base sm:text-lg font-extrabold text-[#166534]">
                  {formatCurrencyUsd(totalRevenue, false)}
                </div>
              </div>

              <div className="dt-paper-inset p-3">
                <div className="dt-font-hand text-xs sm:text-sm font-semibold text-[#5c4e3f] mb-0.5">
                  {t(language, 'monthlyReport.spent')}
                </div>
                <div className="text-base sm:text-lg font-extrabold text-[#b91c1c]">
                  {formatCurrencyUsd(totalExpenses, false)}
                </div>
              </div>
            </div>

            {/* Dashed Ledger Divider + Net Monthly Result with Accounting Stamp */}
            <div className="border-t-[1.5px] border-dashed border-[#b8a080] pt-3">
              <div
                className={`rounded-lg border-[1.5px] p-3 flex items-center justify-between gap-2 ${
                  netResult >= 0
                    ? 'bg-[#166534]/8 border-[#15803d]/65'
                    : 'bg-[#b91c1c]/8 border-[#b91c1c]/65'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {netResult >= 0 ? (
                    <TrendingUp className="w-5 h-5 text-[#15803d] shrink-0" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-5 h-5 text-[#b91c1c] shrink-0" aria-hidden="true" />
                  )}
                  <span className="dt-font-display uppercase text-sm sm:text-base font-extrabold tracking-wide text-[#231c16] truncate">
                    {t(language, 'monthlyReport.netResult')}
                  </span>
                </div>
                <span
                  className={`px-2.5 py-1 text-base sm:text-lg font-extrabold font-mono-nums shrink-0 ${
                    netResult >= 0
                      ? 'dt-price-stamp text-[#166534]'
                      : 'dt-price-stamp border-[#b91c1c] bg-[#b91c1c]/10 text-[#b91c1c]'
                  }`}
                >
                  {netResult >= 0 ? '+' : '-'}
                  {formatCurrencyUsd(Math.abs(netResult), false)}
                </span>
              </div>
            </div>

            {/* Operational Metrics Row */}
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-dashed border-[#cbb697]">
              <div className="dt-paper-inset px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                  <span className="dt-font-hand text-xs sm:text-sm font-semibold text-[#5c4e3f] truncate">
                    {t(language, 'monthlyReport.completedOrders')}
                  </span>
                </div>
                <span className="text-sm sm:text-base font-extrabold font-mono-nums text-[#231c16] shrink-0">
                  {completedOrders}
                </span>
              </div>

              <div className="dt-paper-inset px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <SatIcon className={`w-4 h-4 shrink-0 ${satColorClass}`} aria-hidden="true" />
                  <span className="dt-font-hand text-xs sm:text-sm font-semibold text-[#5c4e3f] truncate">
                    {t(language, 'monthlyReport.avgSatisfaction')}
                  </span>
                </div>
                <span className={`text-sm sm:text-base font-extrabold font-mono-nums shrink-0 ${satColorClass}`}>
                  {avgSat}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
