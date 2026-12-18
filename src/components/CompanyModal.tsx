import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Award,
  Ban,
  Bike,
  Building2,
  Car,
  Check,
  ChevronDown,
  Fuel,
  Lock,
  Package,
  ParkingSquare,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import { getMonthName, t, translateOrderText } from '../i18n/translations';
import type {
  ActiveVehicleSelection,
  CargoCategory,
  CompanyCourier,
  CourierQualification,
  OrderEconomyState,
  OwnedScooter,
  OwnedVan,
  ScooterModelId,
  VanCondition,
  VanModelId,
  VanTier,
  WarehouseTier,
} from '../types/orders';
import type { SupportedLanguage } from '../utils/settingsSystem';
import { MINUTES_PER_DAY } from '../utils/gameClock';
import {
  AUTO_REFUEL_THRESHOLD_RATIO,
  BASE_FUEL_PRICE_PER_LITER,
  BICYCLE_PURCHASE_COST,
  BIKE_COURIER_CAPACITY,
  CARGO_CATEGORIES,
  CAT_B_COURSE_COST,
  COURIER_INSURANCE_COST,
  HIRED_BIKE_COURIER_SALARY,
  HIRED_VAN_DRIVER_SALARY,
  INITIAL_COMPANY_SATISFACTION,
  LOW_DURABILITY_SPEED_THRESHOLD,
  MAX_CARGO_LICENSE_TIER,
  MAX_EMPLOYEES,
  MAX_PARKING_SPOTS,
  MAX_TWO_WHEELERS,
  MAX_VANS,
  MAX_WAREHOUSE_TIER,
  PARKING_SPOT_COST,
  QUICKBOX_BUILD_COST,
  QUICKBOX_LICENSE_COST,
  QUICKBOX_MAX_SLOTS,
  REFUEL_AVAILABLE_THRESHOLD_RATIO,
  REPAIR_AVAILABLE_DURABILITY_THRESHOLD,
  SCOOTER_MODELS,
  SCOOTER_MODEL_IDS_ORDER,
  STANDARD_CARGO_CATEGORY,
  VAN_MODELS,
  VAN_MODEL_IDS_BY_CONDITION,
  WAREHOUSE_TIERS,
  calculateMonthlyCompanyCosts,
  calculateVehicleRefuelCost,
  calculateVehicleRepairCost,
  canCourierDriveVehicle,
  clampCargoLicenseTier,
  countHiredCouriers,
  createEmptyCurrentMonthLedger,
  findCourierAssignedToVehicle,
  formatCurrencyUsd,
  getCourierProratedSalaryForMonth,
  getEmployeeLicenseCost,
  getNextParkingSpotUpgrade,
  getNextWarehouseUpgrade,
  getOwnedFleetVehicles,
  getOwnedScooterByIndex,
  getOwnedScooters,
  getOwnedVanByIndex,
  getOwnedVans,
  getRepairCourierReadiness,
  getRolling30DaySatisfaction,
  getScooterModelSpec,
  getTotalOwnedVehiclesCount,
  getTotalTwoWheelersCount,
  getVanModelSpec,
  getVehicleDurability,
  getVehicleSellRefund,
  getWarehouseTierConfig,
  isCourierInTraining,
  isVehicleRepairPending,
  vehiclesEqual,
} from '../utils/orderEconomy';

type CompanyTabId = 'base' | 'fleet' | 'employees' | 'licenses' | 'finances';

function formatMissingFunds(cost: number, balance: number, lang: SupportedLanguage): string {
  const missing = Math.round(Math.max(0, cost - balance) * 100) / 100;
  const hasCents = Math.abs(missing - Math.round(missing)) > 0.001;
  return t(lang, 'company.missingFunds', { amount: formatCurrencyUsd(missing, hasCents) });
}

function getVanConditionLabel(lang: SupportedLanguage, condition: VanCondition): string {
  return condition === 'new'
    ? t(lang, 'company.vanConditionNew')
    : t(lang, 'company.vanConditionUsed');
}

function getVanTierLabel(lang: SupportedLanguage, tier: VanTier): string {
  if (tier === 'lite') return t(lang, 'company.vanTierLite');
  if (tier === 'pro') return t(lang, 'company.vanTierPro');
  return t(lang, 'company.vanTierStandard');
}

function getVanRoofLabel(lang: SupportedLanguage, tier: VanTier): string {
  if (tier === 'lite') return t(lang, 'company.vanRoofLow');
  if (tier === 'pro') return t(lang, 'company.vanRoofHigh');
  return t(lang, 'company.vanRoofMid');
}

function getDurabilityTextClass(durability: number): string {
  if (durability >= 80) return 'text-[#15803d]';
  if (durability >= 35) return 'text-[#b45309]';
  return 'text-[#b91c1c]';
}

function getDurabilityBadgeClass(durability: number): string {
  if (durability >= 80) {
    return 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]';
  }
  if (durability >= 35) {
    return 'bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]';
  }
  return 'bg-[#fee2e2] border-[#b91c1c]/55 text-[#991b1b]';
}

function getScooterModelDisplayName(lang: SupportedLanguage, modelId: ScooterModelId): string {
  return modelId === 'scooter_cargo'
    ? t(lang, 'company.scooterCargoTitle')
    : t(lang, 'company.scooterCityTitle');
}

function formatVehicleDisplayLabel(
  lang: SupportedLanguage,
  economyState: OrderEconomyState,
  vehicle: ActiveVehicleSelection
): string {
  if (vehicle.type === 'bike') {
    return t(lang, 'company.vehicleBike', { index: vehicle.index });
  }
  if (vehicle.type === 'scooter') {
    const ownedScooter = getOwnedScooterByIndex(economyState, vehicle.index);
    if (!ownedScooter) {
      return t(lang, 'company.vehicleScooter', { index: vehicle.index });
    }
    return t(lang, 'company.vehicleScooterFull', {
      index: vehicle.index,
      model: getScooterModelDisplayName(lang, ownedScooter.modelId),
    });
  }
  const ownedVan = getOwnedVanByIndex(economyState, vehicle.index);
  if (!ownedVan) {
    return t(lang, 'company.vehicleVan', { index: vehicle.index });
  }
  return t(lang, 'company.vehicleVanFull', {
    index: vehicle.index,
    condition: getVanConditionLabel(lang, ownedVan.condition),
    tier: getVanTierLabel(lang, ownedVan.tier),
  });
}

const ScooterBadgeIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <circle cx="6.5" cy="17.5" r="2.75" />
    <circle cx="18" cy="17.5" r="2.75" />
    <path d="M9.5 17.5h4.2l1.8-6h2" />
    <path d="M5 13h5l1.5-2.5H15" />
    <path d="M14.5 7.5h2.2l1.3 4" />
    <rect x="3" y="9" width="4.5" height="3.5" rx="0.8" />
  </svg>
);

const ScooterPreviewIllustration: React.FC<{ modelId: ScooterModelId }> = ({ modelId }) => {
  const isCargo = modelId === 'scooter_cargo';
  const bodyColor = isCargo ? '#ea580c' : '#0284c7';
  const accentColor = isCargo ? '#fb923c' : '#38bdf8';

  return (
    <div className="w-full h-10 [@media(min-width:1024px)_and_(min-height:541px)]:h-16 rounded-md bg-[#e5d6bc] border border-[#b9a180] flex items-center justify-center px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 overflow-hidden">
      <svg
        viewBox="0 0 120 58"
        className="w-full max-w-[96px] h-9 [@media(min-width:1024px)_and_(min-height:541px)]:max-w-[144px] [@media(min-width:1024px)_and_(min-height:541px)]:h-14"
        aria-hidden="true"
        focusable="false"
      >
        <ellipse cx="60" cy="50.5" rx="38" ry="3.2" fill="rgba(45, 34, 24, 0.24)" />
        {/* Courier Rear Top-Box */}
        {isCargo ? (
          <>
            <rect x="20" y="15" width="22" height="16" rx="2" fill="#ea580c" stroke="#1e293b" strokeWidth="1.4" />
            <rect x="22" y="18" width="18" height="3" rx="0.6" fill="#f8fafc" />
          </>
        ) : (
          <rect x="25" y="19" width="16" height="12" rx="2" fill="#f97316" stroke="#1e293b" strokeWidth="1.4" />
        )}
        {/* Step-through Scooter Body */}
        <path
          d="M 28 36 Q 32 29 52 30 L 58 39 L 76 39 L 80 23 L 89 24 L 91 39 L 79 44 L 30 43 Z"
          fill={bodyColor}
          stroke="#1e293b"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        {/* Saddle */}
        <path d="M 38 28 Q 48 26 57 29 L 55 32 L 36 32 Z" fill="#0f172a" stroke="#334155" strokeWidth="1" />
        {/* Front apron + headlight + cargo windscreen */}
        <path d="M 81 24 L 88 25 L 89 35 L 82 35 Z" fill={isCargo ? '#f8fafc' : '#e0f2fe'} />
        <circle cx="90.5" cy="27.5" r="2.2" fill="#fde047" stroke="#1e293b" strokeWidth="0.9" />
        <line x1="78" y1="22" x2="83" y2="17" stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />
        {isCargo && (
          <path d="M 80 18 L 83 11 L 85 18 Z" fill="rgba(186, 230, 253, 0.72)" stroke="#334155" strokeWidth="0.9" />
        )}
        {/* Front & Rear Wheels */}
        <circle cx="36" cy="43" r="7.2" fill="#0f172a" stroke="#1e293b" strokeWidth="1.4" />
        <circle cx="36" cy="43" r="3.4" fill="#94a3b8" />
        <circle cx="84" cy="43" r="7.2" fill="#0f172a" stroke="#1e293b" strokeWidth="1.4" />
        <circle cx="84" cy="43" r="3.4" fill="#94a3b8" />
        <rect x="44" y="34" width="12" height="2.4" rx="1" fill={accentColor} />
      </svg>
    </div>
  );
};

interface VanPreviewIllustrationProps {
  condition: VanCondition;
  tier: VanTier;
}

const VanPreviewIllustration: React.FC<VanPreviewIllustrationProps> = ({ condition, tier }) => {
  const isNew = condition === 'new';
  const roofY = tier === 'lite' ? 16 : tier === 'pro' ? 6 : 11;
  const bodyFill = isNew ? '#ffffff' : '#f1efe9';
  const roofTopFill = isNew ? '#f8fafc' : '#e7e4dc';
  const sillFill = isNew ? '#cbd5e1' : '#334155';
  const bumperFill = isNew ? '#f1f5f9' : '#334155';
  const headlightFill = isNew ? '#e0f2fe' : '#fef08a';
  const headlightStroke = isNew ? '#38bdf8' : '#b45309';

  const stripes: ReadonlyArray<readonly [number, number]> =
    tier === 'lite'
      ? [[34, 3.2]]
      : tier === 'pro'
        ? [
          [30, 2.3],
          [33.8, 2.3],
          [37.6, 2.3],
        ]
        : [
          [31.5, 2.8],
          [36.0, 2.8],
        ];

  return (
    <div className="w-full h-10 [@media(min-width:1024px)_and_(min-height:541px)]:h-16 rounded-md bg-[#e5d6bc] border border-[#b9a180] flex items-center justify-center px-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 overflow-hidden">
      <svg
        viewBox="0 0 128 58"
        className="w-full max-w-[104px] h-9 [@media(min-width:1024px)_and_(min-height:541px)]:max-w-[156px] [@media(min-width:1024px)_and_(min-height:541px)]:h-14"
        aria-hidden="true"
        focusable="false"
      >
        {/* Subtle ground shadow */}
        <ellipse cx="64" cy="51.5" rx="49" ry="3.5" fill="rgba(45, 34, 24, 0.24)" />

        {/* Main van side silhouette (adapts roof height for Lite / Standard / Pro) */}
        <path
          d={`M 14 ${roofY + 2} Q 14 ${roofY} 17 ${roofY} L 83 ${roofY} L 97 ${Math.min(25, roofY + 12)} L 112 29 Q 114 30 114 33 L 114 44 L 14 44 Z`}
          fill={bodyFill}
          stroke="#1e293b"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />

        {/* Roof bevel highlight + longitudinal ribs on used vans */}
        <rect
          x="16"
          y={roofY + 1}
          width="66"
          height="3.2"
          rx="1"
          fill={roofTopFill}
          opacity="0.85"
        />
        {!isNew && (
          <g stroke="#94a3b8" strokeWidth="0.9" opacity="0.85">
            <line x1="20" y1={roofY + 2.4} x2="77" y2={roofY + 2.4} />
            <line x1="20" y1={roofY + 4.3} x2="77" y2={roofY + 4.3} />
          </g>
        )}

        {/* Orange roof ID bar near cab edge */}
        <rect x="74" y={roofY + 0.8} width="7.5" height="2.4" rx="0.6" fill="#f97316" />

        {/* Cab windshield & side window */}
        <path
          d={`M 83 ${roofY + 3.2} L 95 ${Math.min(25.5, roofY + 13.2)} L 83 ${Math.min(25.5, roofY + 13.2)} Z`}
          fill={isNew ? '#0ea5e9' : '#38bdf8'}
          stroke="#1e293b"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <rect
          x="74.5"
          y={roofY + 3.6}
          width="6.8"
          height={Math.max(6, Math.min(25.5, roofY + 13.2) - (roofY + 3.6))}
          rx="1"
          fill={isNew ? '#0ea5e9' : '#38bdf8'}
          stroke="#1e293b"
          strokeWidth="1"
        />

        {/* Cargo / cab vertical door seam */}
        <line
          x1="72"
          y1={roofY + 1.2}
          x2="72"
          y2="43"
          stroke={isNew ? 'rgba(30,41,59,0.35)' : 'rgba(30,41,59,0.58)'}
          strokeWidth="1"
        />

        {/* Lower sill trim (prominent dark plastic on used vs slim body-colored skirt on new) */}
        <rect
          x="14.8"
          y={isNew ? 41.2 : 39.8}
          width="98.4"
          height={isNew ? 2.6 : 4.2}
          fill={sillFill}
        />

        {/* 1 / 2 / 3 full-length horizontal orange stripes */}
        {stripes.map(([yPos, h], idx) => (
          <rect
            key={idx}
            x="15"
            y={yPos}
            width="98"
            height={h}
            rx="0.4"
            fill="#f97316"
          />
        ))}

        {/* Front bumper & grille/air intake */}
        <rect
          x="108.5"
          y="38.2"
          width="6"
          height="5.8"
          rx="1"
          fill={bumperFill}
          stroke="#1e293b"
          strokeWidth="1"
        />
        {isNew ? (
          <rect x="110.2" y="39.8" width="3.8" height="2.8" rx="0.5" fill="#0f172a" />
        ) : (
          <g stroke="#64748b" strokeWidth="0.7">
            <line x1="110" y1="35" x2="113.4" y2="35" />
            <line x1="110" y1="36.8" x2="113.4" y2="36.8" />
          </g>
        )}

        {/* Headlight (LED cyan on new vs halogen warm on used) */}
        <polygon
          points={isNew ? '107,30.2 113.4,31.4 113.4,34.4 107.6,34.4' : '108.5,31.2 113.4,31.2 113.4,35 108.5,35'}
          fill={headlightFill}
          stroke={headlightStroke}
          strokeWidth="0.9"
        />

        {/* Taillight */}
        <rect x="14.2" y="31.5" width="2.8" height="6.2" rx="0.6" fill="#ef4444" stroke="#1e293b" strokeWidth="0.7" />

        {/* Wheels (Steel rims on used vs black alloys with spokes on new) */}
        {[34, 93].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="45.5" r="7.2" fill="#0f172a" stroke="#1e293b" strokeWidth="1.2" />
            {isNew ? (
              <>
                <circle cx={cx} cy="45.5" r="4.2" fill="#0f172a" stroke="#64748b" strokeWidth="1.1" />
                <line x1={cx - 3.1} y1="45.5" x2={cx + 3.1} y2="45.5" stroke="#64748b" strokeWidth="0.9" />
                <line x1={cx} y1="42.4" x2={cx} y2="48.6" stroke="#64748b" strokeWidth="0.9" />
                <circle cx={cx} cy="45.5" r="1.3" fill="#94a3b8" />
              </>
            ) : (
              <>
                <circle cx={cx} cy="45.5" r="4.1" fill="#475569" stroke="#cbd5e1" strokeWidth="1.2" />
                <circle cx={cx} cy="45.5" r="1.4" fill="#1e293b" />
              </>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};

interface CompanyModalProps {
  isOpen: boolean;
  language: SupportedLanguage;
  economyState: OrderEconomyState;
  gameMinutes?: number;
  isOwnerAtBase: boolean;
  courierAtBaseBySlot?: Readonly<Record<number, boolean>>;
  onClose: () => void;
  onUpgradeWarehouse: () => void;
  onDevSetWarehouseTier?: (tier: WarehouseTier) => void;
  onBuyParkingSpot: () => void;
  onBuyBicycle: () => void;
  onBuyScooter: (modelId: ScooterModelId) => void;
  onBuyVan: (modelId: VanModelId) => void;
  onSellVehicle: (vehicle: ActiveVehicleSelection) => void;
  onRequestVehicleRepair: (vehicle: ActiveVehicleSelection) => void;
  onRequestVehicleRefuel: (vehicle: ActiveVehicleSelection) => void;
  refuelingVehicleKeys?: readonly string[];
  onSelectActiveVehicle: (vehicle: ActiveVehicleSelection) => void;
  onBuyEmployeeLicense: () => void;
  onHireCourier: (slotIndex: number, qualification: CourierQualification) => void;
  onPromoteCourier: (slotIndex: number) => void;
  onFireCourier: (slotIndex: number) => void;
  onAssignCourierVehicle: (slotIndex: number, vehicle: ActiveVehicleSelection | null) => void;
  onBuyQuickBoxLicense: () => void;
  onEnterQuickBoxPlacementMode: () => void;
  onBuyNextCargoLicense: () => void;
}

function getCargoBonusBadgeClass(category: CargoCategory): string {
  switch (category) {
    case 'clothing':
      return 'bg-[#dbeafe] border-[#2563eb]/50 text-[#1d4ed8]';
    case 'furniture':
      return 'bg-[#fef3c7] border-[#b45309]/50 text-[#92400e]';
    case 'electronics':
      return 'bg-[#e0e7ff] border-[#4338ca]/50 text-[#3730a3]';
    case 'medical':
      return 'bg-[#dcfce7] border-[#15803d]/50 text-[#166534]';
    case 'luxury':
      return 'bg-[#fae8ff] border-[#a21caf]/50 text-[#86198f]';
    default:
      return 'bg-[#ede2ce] border-[#9a8368] text-[#5c4e3f]';
  }
}

interface CourierVehicleDropdownProps {
  language: SupportedLanguage;
  economyState: OrderEconomyState;
  courier: CompanyCourier;
  effectiveAssigned: ActiveVehicleSelection | null;
  availableVehicles: readonly ActiveVehicleSelection[];
  disabled: boolean;
  isOpen: boolean;
  openUpward: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelect: (vehicle: ActiveVehicleSelection | null) => void;
}

const CourierVehicleDropdown: React.FC<CourierVehicleDropdownProps> = ({
  language,
  economyState,
  courier,
  effectiveAssigned,
  availableVehicles,
  disabled,
  isOpen,
  openUpward,
  onToggle,
  onClose,
  onSelect,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isOpen, onClose]);

  const triggerLabel = effectiveAssigned
    ? formatVehicleDisplayLabel(language, economyState, effectiveAssigned)
    : t(language, 'company.noVehicle');
  const triggerDurability = effectiveAssigned
    ? Math.round(getVehicleDurability(economyState, effectiveAssigned))
    : null;
  const courierAriaName = courier.isOwner
    ? t(language, 'orders.ownerBadge')
    : t(language, 'orders.courierBadge', { slot: courier.slotIndex });

  return (
    <div ref={containerRef} className="relative">
      <button
        id={`courier-vehicle-${courier.slotIndex}`}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={`courier-vehicle-menu-${courier.slotIndex}`}
        onClick={() => {
          if (!disabled) onToggle();
        }}
        className={`w-full rounded-md px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-mono-nums flex items-center justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 transition-colors touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${disabled
            ? 'dt-btn-disabled'
            : isOpen
              ? 'bg-[#fbf6ec] border-[1.5px] border-[#ea580c] text-[#231c16] shadow-[0_1.5px_0_#9a3412] cursor-pointer'
              : 'bg-[#fbf6ec] border-[1.5px] border-[#7a6650] text-[#231c16] hover:bg-[#fffdf8] cursor-pointer'
          }`}
      >
        <span className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0 truncate">
          {effectiveAssigned?.type === 'van' ? (
            <Car className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
          ) : effectiveAssigned?.type === 'scooter' ? (
            <ScooterBadgeIcon className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#0369a1] shrink-0" />
          ) : effectiveAssigned?.type === 'bike' ? (
            <Bike className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#1d4ed8] shrink-0" aria-hidden="true" />
          ) : (
            <Ban className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#766654] shrink-0" aria-hidden="true" />
          )}
          <span className="font-semibold truncate">{triggerLabel}</span>
          {triggerDurability !== null && (
            <span
              className={`text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${getDurabilityTextClass(triggerDurability)}`}
            >
              {triggerDurability}%
            </span>
          )}
        </span>

        <ChevronDown
          className={`w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180 text-[#c2410c]' : 'text-[#5c4e3f]'
            }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && !disabled && (
        <ul
          id={`courier-vehicle-menu-${courier.slotIndex}`}
          role="listbox"
          aria-label={t(language, 'company.selectVehicleAria', { name: courierAriaName })}
          className={`absolute left-0 right-0 z-30 rounded-md bg-[#fbf6ec] border-[1.5px] border-[#7a6650] shadow-lg py-1 max-h-44 [@media(min-width:1024px)_and_(min-height:541px)]:max-h-60 overflow-y-auto overscroll-contain ${openUpward ? 'bottom-full mb-1' : 'top-full mt-1'
            }`}
        >
          {!courier.isOwner && (
            <li role="option" aria-selected={effectiveAssigned === null}>
              <button
                type="button"
                onClick={() => {
                  onSelect(null);
                  onClose();
                }}
                className={`w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-left text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-mono-nums flex items-center justify-between gap-2 transition-colors cursor-pointer ${effectiveAssigned === null
                    ? 'bg-[#ea580c]/15 text-[#9a3412] font-bold'
                    : 'text-[#5c4e3f] hover:bg-[#efe4cf] hover:text-[#231c16]'
                  }`}
              >
                <span className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0 truncate">
                  <Ban className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#766654] shrink-0" aria-hidden="true" />
                  <span className="truncate">{t(language, 'company.noVehicle')}</span>
                </span>
                {effectiveAssigned === null && (
                  <Check className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                )}
              </button>
            </li>
          )}

          {availableVehicles.map((vehicle) => {
            const isSelected = vehiclesEqual(effectiveAssigned, vehicle);
            const isVan = vehicle.type === 'van';
            const isScooter = vehicle.type === 'scooter';
            const label = formatVehicleDisplayLabel(language, economyState, vehicle);
            const optionDurability = Math.round(getVehicleDurability(economyState, vehicle));

            return (
              <li
                key={`${vehicle.type}:${vehicle.index}`}
                role="option"
                aria-selected={isSelected}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(vehicle);
                    onClose();
                  }}
                  className={`w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-left text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-mono-nums flex items-center justify-between gap-2 transition-colors cursor-pointer ${isSelected
                      ? 'bg-[#ea580c]/15 text-[#9a3412] font-bold'
                      : 'text-[#231c16] hover:bg-[#efe4cf] hover:text-[#9a3412]'
                    }`}
                >
                  <span className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0 truncate">
                    {isVan ? (
                      <Car className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                    ) : isScooter ? (
                      <ScooterBadgeIcon className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#0369a1] shrink-0" />
                    ) : (
                      <Bike className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{label}</span>
                    <span
                      className={`text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold shrink-0 ${getDurabilityTextClass(optionDurability)}`}
                    >
                      {optionDurability}%
                    </span>
                  </span>

                  {isSelected && (
                    <Check className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })}

          {availableVehicles.length === 0 && (
            <li className="px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#766654]">
              {t(language, 'company.noFreeVehicles')}
            </li>
          )}
        </ul>
      )}
    </div>
  );
};

export const CompanyModal: React.FC<CompanyModalProps> = ({
  isOpen,
  language,
  economyState,
  gameMinutes = 0,
  isOwnerAtBase,
  courierAtBaseBySlot,
  onClose,
  onUpgradeWarehouse,
  onDevSetWarehouseTier,
  onBuyParkingSpot,
  onBuyBicycle,
  onBuyScooter,
  onBuyVan,
  onSellVehicle,
  onRequestVehicleRepair,
  onRequestVehicleRefuel,
  refuelingVehicleKeys,
  onSelectActiveVehicle,
  onBuyEmployeeLicense,
  onHireCourier,
  onPromoteCourier,
  onFireCourier,
  onAssignCourierVehicle,
  onBuyQuickBoxLicense,
  onEnterQuickBoxPlacementMode,
  onBuyNextCargoLicense,
}) => {
  const [activeTab, setActiveTab] = useState<CompanyTabId>('base');
  const [vanShopCondition, setVanShopCondition] = useState<VanCondition>('used');
  const [openVehicleSlot, setOpenVehicleSlot] = useState<number | null>(null);
  const [confirmSellKey, setConfirmSellKey] = useState<string | null>(null);
  const [confirmCourseSlot, setConfirmCourseSlot] = useState<number | null>(null);
  const currentGameDay = Math.floor(Math.max(0, gameMinutes) / MINUTES_PER_DAY) + 1;

  useEffect(() => {
    if (!isOpen) {
      setOpenVehicleSlot(null);
      setConfirmCourseSlot(null);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmCourseSlot !== null) {
          setConfirmCourseSlot(null);
        } else if (openVehicleSlot !== null) {
          setOpenVehicleSlot(null);
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, openVehicleSlot, confirmCourseSlot, onClose]);

  useEffect(() => {
    setOpenVehicleSlot(null);
    setConfirmSellKey(null);
  }, [activeTab, isOpen]);

  const warehouseLevel = economyState.warehouseLevel ?? economyState.warehouseTier;
  const bikesCount = Math.max(0, economyState.bikesCount ?? economyState.bicyclesCount ?? 0);
  const ownedScooters: OwnedScooter[] = useMemo(
    () => getOwnedScooters(economyState),
    [economyState]
  );
  const scootersCount = ownedScooters.length;
  const twoWheelersCount = getTotalTwoWheelersCount(economyState);
  const ownedVans: OwnedVan[] = useMemo(() => getOwnedVans(economyState), [economyState]);
  const vansCount = ownedVans.length;
  const totalOwnedVehicles = getTotalOwnedVehiclesCount(economyState);
  const activeVehicle: ActiveVehicleSelection = economyState.activeVehicle ?? {
    type: 'bike',
    index: 1,
  };

  const inRouteVehicleKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const courier of economyState.couriers) {
      if (courier.hired && courier.assignedVehicle && courierAtBaseBySlot?.[courier.slotIndex] === false) {
        keys.add(`${courier.assignedVehicle.type}:${courier.assignedVehicle.index}`);
      }
    }
    return keys;
  }, [economyState.couriers, courierAtBaseBySlot]);

  const refuelingKeySet = useMemo(
    () => new Set<string>(refuelingVehicleKeys ?? []),
    [refuelingVehicleKeys]
  );

  const currentFuelPrice =
    typeof economyState.currentFuelPricePerLiter === 'number' &&
    Number.isFinite(economyState.currentFuelPricePerLiter)
      ? economyState.currentFuelPricePerLiter
      : BASE_FUEL_PRICE_PER_LITER;
  const previousFuelPrice =
    typeof economyState.previousFuelPricePerLiter === 'number' &&
    Number.isFinite(economyState.previousFuelPricePerLiter)
      ? economyState.previousFuelPricePerLiter
      : currentFuelPrice;
  const fuelPriceDelta = currentFuelPrice - previousFuelPrice;
  const isFuelCheaper = fuelPriceDelta < -0.004;
  const isFuelMoreExpensive = fuelPriceDelta > 0.004;

  const monthlyCosts = useMemo(
    () => calculateMonthlyCompanyCosts(economyState, currentGameDay),
    [economyState, currentGameDay]
  );

  const warehouseConfig = useMemo(
    () => getWarehouseTierConfig(warehouseLevel),
    [warehouseLevel]
  );

  const nextWarehouseUpgrade = useMemo(
    () => getNextWarehouseUpgrade(economyState),
    [economyState]
  );

  const nextParkingUpgrade = useMemo(
    () => getNextParkingSpotUpgrade(economyState),
    [economyState]
  );

  const costsBreakdownTitle = useMemo(() => {
    const parts: string[] = [
      t(language, 'company.costBase', {
        level: warehouseLevel,
        amount: formatCurrencyUsd(monthlyCosts.baseUpkeepAndTaxCost, false),
      }),
    ];
    if (monthlyCosts.courierInsuranceCost > 0) {
      parts.push(
        t(language, 'company.costBikes', {
          amount: formatCurrencyUsd(monthlyCosts.courierInsuranceCost, false),
        })
      );
    }
    if (monthlyCosts.scooterInsuranceCost > 0) {
      parts.push(
        t(language, 'company.costScooters', {
          amount: formatCurrencyUsd(monthlyCosts.scooterInsuranceCost, false),
        })
      );
    }
    if (monthlyCosts.vanInsuranceCost > 0) {
      parts.push(
        t(language, 'company.costVans', {
          amount: formatCurrencyUsd(monthlyCosts.vanInsuranceCost, false),
        })
      );
    }
    if (monthlyCosts.salariesCost > 0) {
      parts.push(
        t(language, 'company.costSalaries', {
          amount: formatCurrencyUsd(monthlyCosts.salariesCost, false),
        })
      );
    }
    return parts.join(', ');
  }, [language, monthlyCosts, warehouseLevel]);

  if (!isOpen) return null;

  const perMonth = t(language, 'company.perMonth');
  const canUpgradeWarehouse =
    nextWarehouseUpgrade !== null && economyState.balance >= nextWarehouseUpgrade.cost;
  const canBuyParkingSpot =
    nextParkingUpgrade !== null && economyState.balance >= nextParkingUpgrade.cost;
  const twoWheelersMaxed = twoWheelersCount >= MAX_TWO_WHEELERS;
  const canBuyBicycle = !twoWheelersMaxed && economyState.balance >= BICYCLE_PURCHASE_COST;
  const vansMaxed = vansCount >= MAX_VANS;
  const hasFreeParkingForVan = vansCount < economyState.parkingSpots;

  const hiredCouriersCount = countHiredCouriers(economyState);
  const ownedFleet = getOwnedFleetVehicles(economyState);
  const couriers = economyState.couriers;

  const isSlotAtBase = (slotIndex: number): boolean => {
    if (courierAtBaseBySlot && typeof courierAtBaseBySlot[slotIndex] === 'boolean') {
      return courierAtBaseBySlot[slotIndex];
    }
    return slotIndex === 1 ? isOwnerAtBase : true;
  };

  const warehouseFillPercent =
    economyState.warehouseCapacity > 0
      ? Math.min(100, Math.round((economyState.warehousePackages / economyState.warehouseCapacity) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 dt-modal-backdrop touch-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="company-modal-heading"
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        className="w-[94vw] max-w-4xl max-h-[84vh] [@media(max-height:540px)]:max-h-[95vh] [@media(min-width:1024px)_and_(min-height:541px)]:w-[90vw] [@media(min-width:1024px)_and_(min-height:541px)]:max-w-[1160px] [@media(min-width:1024px)_and_(min-height:541px)]:max-h-[90vh] flex flex-col rounded-xl dt-kraft-shell overflow-hidden text-[#231c16] touch-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Handcrafted Kraft Header & Paper Mini-Tag Summary Strip (zero | separators) */}
        <div className="flex items-center justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 px-2.5 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 dt-kraft-header">
          <div className="flex flex-wrap items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs min-w-0 leading-tight">
            <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 mr-0.5 shrink-0">
              <div className="w-6 h-6 [@media(min-width:1024px)_and_(min-height:541px)]:w-8 [@media(min-width:1024px)_and_(min-height:541px)]:h-8 rounded-lg bg-[#fcf8ef] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.38)]">
                <Building2 className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              </div>
              <h2 id="company-modal-heading" className="dt-font-display uppercase text-base [@media(min-width:1024px)_and_(min-height:541px)]:text-2xl font-extrabold text-[#231c16] leading-none">
                {t(language, 'company.title')}
              </h2>
            </div>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#fcf8ef] border border-[#a98d68] shadow-[0_1px_0_rgba(74,56,39,0.2)]">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.cash')} </span>
              <span className="font-bold text-[#166534] dt-font-mono">
                {formatCurrencyUsd(economyState.balance)}
              </span>
            </span>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#f5ebda] border border-[#b49b77]">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.warehouse')} </span>
              <span className="font-bold text-[#9a3412] dt-font-mono">
                {economyState.warehousePackages}/{economyState.warehouseCapacity}
              </span>
            </span>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#f5ebda] border border-[#b49b77]">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.bikes')} </span>
              <span className="font-bold text-[#1d4ed8] dt-font-mono">
                {twoWheelersCount}/{MAX_TWO_WHEELERS}
              </span>
            </span>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#f5ebda] border border-[#b49b77]">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.vans')} </span>
              <span className="font-bold text-[#9a3412] dt-font-mono">
                {vansCount}/{economyState.parkingSpots}
              </span>
            </span>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#f5ebda] border border-[#b49b77]">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.team')} </span>
              <span className="font-bold text-[#166534] dt-font-mono">
                {hiredCouriersCount}/{MAX_EMPLOYEES}
              </span>
            </span>

            <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-[#fbf0ec] border border-[#b91c1c]/45">
              <span className="text-[#5c4e3f] font-medium">{t(language, 'company.fixedCosts')} </span>
              <span className="font-bold text-[#b91c1c] dt-font-mono">
                -{formatCurrencyUsd(monthlyCosts.totalFixedCosts, false)}
                {perMonth}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 shrink-0">
            <span className="dt-grommet hidden sm:inline-block" aria-hidden="true" />
            <button
              type="button"
              onClick={onClose}
              aria-label={t(language, 'company.closeAria')}
              className="min-w-[26px] min-h-[26px] [@media(min-width:1024px)_and_(min-height:541px)]:min-w-[38px] [@media(min-width:1024px)_and_(min-height:541px)]:min-h-[38px] p-1 [@media(min-width:1024px)_and_(min-height:541px)]:p-1.5 rounded-lg flex items-center justify-center shrink-0 dt-btn-paper cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c]"
            >
              <X className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Trapezoidal Manila Folder Tabs Bar */}
        <div className="px-2 pt-1.5 pb-0 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:pb-0 dt-folder-tabs-bar">
          <div
            className="flex items-end gap-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 overflow-x-auto overscroll-x-contain"
            role="tablist"
            aria-label={t(language, 'company.tabsAria')}
          >
            <button
              id="company-tab-base"
              type="button"
              role="tab"
              aria-selected={activeTab === 'base'}
              aria-controls="company-panel-base"
              onClick={() => setActiveTab('base')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'base'
                  ? 'dt-folder-tab-active font-extrabold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Warehouse className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'company.tabBase')}</span>
            </button>

            <button
              id="company-tab-fleet"
              type="button"
              role="tab"
              aria-selected={activeTab === 'fleet'}
              aria-controls="company-panel-fleet"
              onClick={() => setActiveTab('fleet')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'fleet'
                  ? 'dt-folder-tab-active font-extrabold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Bike className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'company.tabFleet')}</span>
            </button>

            <button
              id="company-tab-employees"
              type="button"
              role="tab"
              aria-selected={activeTab === 'employees'}
              aria-controls="company-panel-employees"
              onClick={() => setActiveTab('employees')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'employees'
                  ? 'dt-folder-tab-active font-extrabold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Users className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'company.tabEmployees')}</span>
            </button>

            <button
              id="company-tab-licenses"
              type="button"
              role="tab"
              aria-selected={activeTab === 'licenses'}
              aria-controls="company-panel-licenses"
              onClick={() => setActiveTab('licenses')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'licenses'
                  ? 'dt-folder-tab-active font-extrabold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Award className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'company.tabLicenses')}</span>
              <span
                className={`dt-font-mono text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${activeTab === 'licenses' ? 'text-[#9a3412]' : 'text-[#5c4e3f]'}`}
              >
                ({clampCargoLicenseTier(economyState.unlockedCargoTier ?? 0)}/{MAX_CARGO_LICENSE_TIER})
              </span>
            </button>

            <button
              id="company-tab-finances"
              type="button"
              role="tab"
              aria-selected={activeTab === 'finances'}
              aria-controls="company-panel-finances"
              onClick={() => setActiveTab('finances')}
              className={`px-3 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base dt-font-display uppercase flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${activeTab === 'finances'
                  ? 'dt-folder-tab-active font-extrabold'
                  : 'dt-folder-tab font-bold'
                }`}
            >
              <Wallet className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
              <span>{t(language, 'company.tabFinances')}</span>
            </button>
          </div>
        </div>

        {/* Stacked paper edge peeking beneath active folder tab */}
        <div className="dt-folder-stack" aria-hidden="true" />

        {/* Scrollable Content */}
        <div
          className="flex-1 overflow-y-auto overscroll-contain p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4"
          onWheel={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          {/* TAB 1: BASE & PARKING */}
          {activeTab === 'base' && (
            <div
              id="company-panel-base"
              role="tabpanel"
              aria-labelledby="company-tab-base"
              className="grid grid-cols-1 md:grid-cols-2 [@media(max-height:540px)]:grid-cols-2 gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-4 pt-1"
            >
              {/* Card 1: Base Warehouse */}
              <article className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                <span className="dt-tape-strip" aria-hidden="true" />
                <div className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2.5">
                  <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-dashed border-[#c9b496]">
                    <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                      <Warehouse className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                      <h3 className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] truncate leading-none">
                        {t(language, 'company.warehouseTitle')}
                      </h3>
                    </div>
                    <span className="dt-font-hand dt-tilt-r px-2 py-0.5 rounded bg-[#fef3c7] border-[1.5px] border-[#d97706]/70 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] font-bold text-[#92400e] shrink-0 leading-none">
                      {t(language, 'company.levelBadge', {
                        level: warehouseLevel,
                        max: MAX_WAREHOUSE_TIER,
                      })}
                    </span>
                  </div>

                  <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] leading-tight">
                    {t(language, 'company.warehouseDesc', {
                      tierName: translateOrderText(language, warehouseConfig.name),
                    })}
                  </p>

                  {/* Indexed warehouse file cards (Poz. 1–4) */}
                  <div className="grid grid-cols-4 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-center">
                    {WAREHOUSE_TIERS.map((tier) => {
                      const isCurrent = tier.tier === warehouseLevel;
                      const isUnlocked = tier.tier <= warehouseLevel;
                      const isNext = nextWarehouseUpgrade?.nextTier === tier.tier;
                      return (
                        <div
                          key={tier.tier}
                          className={`relative rounded-md border-[1.5px] px-1 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 text-[9.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-tight ${isCurrent
                              ? 'bg-[#fef3c7] border-[#ea580c] border-t-[3px] text-[#9a3412] font-bold shadow-[0_1.5px_0_rgba(154,52,18,0.28)]'
                              : isNext
                                ? 'bg-[#dbeafe] border-[#2563eb]/70 border-dashed text-[#1d4ed8] font-semibold'
                                : isUnlocked
                                  ? 'bg-[#e8dcc7] border-[#b9a180] text-[#4a3a2b]'
                                  : 'bg-[#f4ebd9] border-[#cbb697] border-dashed text-[#7d6d5a]'
                            }`}
                        >
                          <div className="dt-font-display uppercase text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold">
                            {t(language, 'company.tierShort', { tier: tier.tier })}
                          </div>
                          <div className="dt-font-mono font-semibold">
                            {t(language, 'company.pcsShort', { count: tier.capacity })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Form-ruled specs */}
                  <div className="dt-paper-inset px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 divide-y divide-dashed divide-[#cbb697] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">{t(language, 'company.capacityLabel')}</span>
                      <span className="text-[#231c16] dt-font-mono font-bold">
                        {nextWarehouseUpgrade
                          ? t(language, 'company.capacityUpgrade', {
                            from: nextWarehouseUpgrade.currentCapacity,
                            to: nextWarehouseUpgrade.nextCapacity,
                          })
                          : t(language, 'company.capacityMax', {
                            count: warehouseConfig.capacity,
                          })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">{t(language, 'company.baseUpkeepLabel')}</span>
                      <span className="text-[#b91c1c] dt-font-mono font-bold">
                        {nextWarehouseUpgrade
                          ? `${formatCurrencyUsd(nextWarehouseUpgrade.currentMonthlyUpkeepCost, false)} → ${formatCurrencyUsd(nextWarehouseUpgrade.nextMonthlyUpkeepCost, false)}${perMonth}`
                          : `${formatCurrencyUsd(warehouseConfig.monthlyUpkeepCost, false)}${perMonth}`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">{t(language, 'company.occupancyLabel')}</span>
                      <span className="text-[#9a3412] dt-font-mono font-bold">
                        {economyState.warehousePackages}/{economyState.warehouseCapacity} ({warehouseFillPercent}%)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex items-center justify-between gap-2">
                  <div className="min-w-0 leading-tight">
                    <span className="block text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] font-medium dt-font-mono">
                      {nextWarehouseUpgrade
                        ? t(language, 'company.costLabel', {
                          amount: formatCurrencyUsd(nextWarehouseUpgrade.cost, false),
                        })
                        : t(language, 'company.maxLevelReached')}
                    </span>
                    {nextWarehouseUpgrade && !canUpgradeWarehouse && (
                      <span className="block dt-font-hand text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] font-bold text-[#b91c1c]">
                        {formatMissingFunds(
                          nextWarehouseUpgrade.cost,
                          economyState.balance,
                          language
                        )}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!canUpgradeWarehouse}
                    onClick={onUpgradeWarehouse}
                    className={`dt-font-display uppercase px-3 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canUpgradeWarehouse
                        ? 'dt-btn-accept cursor-pointer'
                        : 'dt-btn-disabled'
                      }`}
                  >
                    {nextWarehouseUpgrade
                      ? t(language, 'company.upgradeBtn', {
                        amount: formatCurrencyUsd(nextWarehouseUpgrade.cost, false),
                      })
                      : t(language, 'company.maxLevelBtn')}
                  </button>
                </div>

                {/* DEV TEST: szybki podgląd poziomów Bazy (1–4) — sterowany flagą DEV_WAREHOUSE_TIER_PREVIEW w devVanTest.ts */}
                {onDevSetWarehouseTier && (
                  <div className="mt-1 pt-1.5 px-2 py-1.5 rounded-lg bg-[#f3e8ff] border border-dashed border-[#7e22ce] flex items-center justify-between gap-2">
                    <span className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#5b21b6] dt-font-mono truncate">
                      [DEV Podgląd Bazy] {warehouseLevel}/{MAX_WAREHOUSE_TIER}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={warehouseLevel <= 1}
                        onClick={() =>
                          onDevSetWarehouseTier(
                            Math.max(1, warehouseLevel - 1) as WarehouseTier
                          )
                        }
                        className={`px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold touch-manipulation ${
                          warehouseLevel > 1
                            ? 'dt-btn-paper cursor-pointer'
                            : 'dt-btn-disabled'
                        }`}
                      >
                        − Zdegraduj
                      </button>
                      <button
                        type="button"
                        disabled={warehouseLevel >= MAX_WAREHOUSE_TIER}
                        onClick={() =>
                          onDevSetWarehouseTier(
                            Math.min(MAX_WAREHOUSE_TIER, warehouseLevel + 1) as WarehouseTier
                          )
                        }
                        className={`px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold touch-manipulation ${
                          warehouseLevel < MAX_WAREHOUSE_TIER
                            ? 'dt-btn-accent cursor-pointer'
                            : 'dt-btn-disabled'
                        }`}
                      >
                        + Ulepsz
                      </button>
                    </div>
                  </div>
                )}
              </article>

              {/* Card 2: Parking Spots */}
              <article className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                <span className="dt-tape-strip dt-tape-strip-left" aria-hidden="true" />
                <div className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2.5">
                  <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-dashed border-[#c9b496]">
                    <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                      <ParkingSquare className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                      <h3 className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] truncate leading-none">
                        {t(language, 'company.parkingTitle')}
                      </h3>
                    </div>
                    <span className="dt-tilt-l px-2 py-0.5 rounded bg-[#dbeafe] border-[1.5px] border-[#2563eb]/65 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#1d4ed8] dt-font-mono shrink-0">
                      {economyState.parkingSpots} / {MAX_PARKING_SPOTS}
                    </span>
                  </div>

                  <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] leading-tight">
                    {t(language, 'company.parkingDesc')}
                  </p>

                  {/* 8-slot technical yard blueprint grid (P1–P8) */}
                  <div
                    className="grid grid-cols-4 gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 p-1.5 rounded-md bg-[#e8dcc6] border border-[#b49b77]"
                    aria-label={t(language, 'company.parkingGridAria', {
                      current: economyState.parkingSpots,
                      max: MAX_PARKING_SPOTS,
                    })}
                  >
                    {Array.from({ length: MAX_PARKING_SPOTS }, (_, idx) => {
                      const unlocked = idx < economyState.parkingSpots;
                      return (
                        <div
                          key={idx}
                          className={`rounded border-[1.5px] border-dashed px-1 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 text-center text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs dt-font-mono leading-tight flex items-center justify-center gap-1 ${unlocked
                              ? 'bg-[#dbeafe] border-[#1d4ed8] text-[#1d4ed8] font-bold shadow-[inset_0_0_0_1px_rgba(29,78,216,0.16)]'
                              : 'bg-[#f4ebd9] border-[#8c785f] text-[#766654]'
                            }`}
                        >
                          <span>P{idx + 1}</span>
                          {unlocked && (
                            <Check className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3 [@media(min-width:1024px)_and_(min-height:541px)]:h-3 stroke-[3] shrink-0" aria-hidden="true" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="dt-paper-inset px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 divide-y divide-dashed divide-[#cbb697] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">
                        {t(language, 'company.parkingSpotsLabel')}
                      </span>
                      <span className="text-[#231c16] dt-font-mono font-bold">
                        {t(language, 'company.parkingSpotsValue', {
                          current: economyState.parkingSpots,
                          max: MAX_PARKING_SPOTS,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">
                        {t(language, 'company.parkingPriceLabel')}
                      </span>
                      <span className="text-[#166534] dt-font-mono font-bold">
                        {formatCurrencyUsd(PARKING_SPOT_COST, false)} {t(language, 'company.oneTime')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-[#5c4e3f]">
                        {t(language, 'company.monthlyCostLabel')}
                      </span>
                      <span className="text-[#4a3a2b] dt-font-mono font-bold">$0{perMonth}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex items-center justify-between gap-2">
                  <div className="min-w-0 leading-tight">
                    <span className="block text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] font-medium">
                      {nextParkingUpgrade
                        ? t(language, 'company.parkingNextHint', {
                          spot: nextParkingUpgrade.nextSpotNumber,
                        })
                        : t(language, 'company.parkingAllBought')}
                    </span>
                    {nextParkingUpgrade && !canBuyParkingSpot && (
                      <span className="block dt-font-hand text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] font-bold text-[#b91c1c]">
                        {formatMissingFunds(
                          nextParkingUpgrade.cost,
                          economyState.balance,
                          language
                        )}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!canBuyParkingSpot}
                    onClick={onBuyParkingSpot}
                    className={`dt-font-display uppercase px-3 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canBuyParkingSpot
                        ? 'dt-btn-accept cursor-pointer'
                        : 'dt-btn-disabled'
                      }`}
                  >
                    {nextParkingUpgrade
                      ? t(language, 'company.buySpotBtn', {
                        amount: formatCurrencyUsd(nextParkingUpgrade.cost, false),
                      })
                      : t(language, 'company.maxSpotsBtn')}
                  </button>
                </div>
              </article>

              {/* QuickBox Parcel Locker Network Card */}
              {(() => {
                const licenseOwned = Boolean(economyState.quickBoxLicenseOwned);
                const ownedQuickBoxes = economyState.quickBoxes ?? [];
                const totalCount = ownedQuickBoxes.length;
                const buildingCount = ownedQuickBoxes.filter((qb) => qb.status === 'building').length;
                const canBuyLicense = !licenseOwned && economyState.balance >= QUICKBOX_LICENSE_COST;
                const allSlotsTaken = totalCount >= QUICKBOX_MAX_SLOTS;
                const canBuildQuickBox =
                  licenseOwned && !allSlotsTaken && economyState.balance >= QUICKBOX_BUILD_COST;

                return (
                  <article className="md:col-span-2 dt-paper-card border-[#c2410c]/70 p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                    <span className="dt-tape-strip" aria-hidden="true" />
                    <div className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-dashed border-[#c9b496]">
                        <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                          <Package className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                          <h3 className="dt-font-display uppercase text-sm [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] truncate leading-none">
                            {t(language, 'company.quickBoxTitle')}
                          </h3>
                        </div>

                        {licenseOwned && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {buildingCount > 0 && (
                              <span className="dt-font-hand dt-tilt-xs px-2 py-0.5 rounded bg-[#f3e8ff] border border-[#7e22ce]/55 text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#6d28d9]">
                                {t(language, 'company.quickBoxBuildingCount', { count: buildingCount })}
                              </span>
                            )}
                            <span className="dt-tilt-r px-2 py-0.5 rounded bg-[#dcfce7] border border-[#15803d]/55 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#166534] dt-font-mono">
                              {totalCount} / {QUICKBOX_MAX_SLOTS}
                            </span>
                          </div>
                        )}
                      </div>

                      <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#4a3a2b] leading-snug">
                        {licenseOwned
                          ? t(language, 'company.quickBoxActiveDesc')
                          : t(language, 'company.quickBoxLicenseDesc')}
                      </p>
                    </div>

                    <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 leading-tight">
                        {!licenseOwned && !canBuyLicense && (
                          <span className="block dt-font-hand text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] font-bold text-[#b91c1c]">
                            {formatMissingFunds(QUICKBOX_LICENSE_COST, economyState.balance, language)}
                          </span>
                        )}
                        {licenseOwned && !allSlotsTaken && !canBuildQuickBox && (
                          <span className="block dt-font-hand text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13.5px] font-bold text-[#b91c1c]">
                            {formatMissingFunds(QUICKBOX_BUILD_COST, economyState.balance, language)}
                          </span>
                        )}
                      </div>

                      {!licenseOwned ? (
                        <button
                          type="button"
                          disabled={!canBuyLicense}
                          onClick={onBuyQuickBoxLicense}
                          className={`dt-font-display uppercase px-3 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${canBuyLicense
                              ? 'dt-btn-accent cursor-pointer'
                              : 'dt-btn-disabled'
                            }`}
                        >
                          {t(language, 'company.quickBoxBuyLicenseBtn', {
                            amount: formatCurrencyUsd(QUICKBOX_LICENSE_COST, false),
                          })}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canBuildQuickBox}
                          onClick={onEnterQuickBoxPlacementMode}
                          className={`dt-font-display uppercase px-3 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canBuildQuickBox
                              ? 'dt-btn-accept cursor-pointer'
                              : 'dt-btn-disabled'
                            }`}
                        >
                          {allSlotsTaken
                            ? t(language, 'company.quickBoxAllBuiltBtn')
                            : t(language, 'company.quickBoxBuildBtn', {
                              amount: formatCurrencyUsd(QUICKBOX_BUILD_COST, false),
                            })}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })()}
            </div>
          )}

          {/* TAB 2: FLEET */}
          {activeTab === 'fleet' && (
            <div
              id="company-panel-fleet"
              role="tabpanel"
              aria-labelledby="company-tab-fleet"
              className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3.5"
            >
              {/* Delivery Vans 6-Model Dealership Panel */}
              <section className="rounded-lg dt-kraft-inner p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 pb-1 border-b border-dashed border-[#a98d68]">
                  <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                    <Car className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                    <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide">
                      {t(language, 'company.vansCatalogTitle')}
                    </h3>
                    <span
                      className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded bg-[#fef3c7] border border-[#d97706]/60 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold text-[#92400e] font-mono-nums dt-tilt-xs shrink-0"
                    >
                      {vansCount} / {economyState.parkingSpots}
                    </span>
                  </div>

                  {/* Used / New Category Switcher */}
                  <div
                    role="group"
                    aria-label={t(language, 'company.vansCategoryAria')}
                    className="inline-flex items-center rounded-lg dt-metal-plate p-0.5 gap-0.5 shrink-0"
                  >
                    <button
                      type="button"
                      aria-pressed={vanShopCondition === 'used'}
                      onClick={() => setVanShopCondition('used')}
                      className={`dt-font-display uppercase px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold tracking-wide transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ea580c] ${vanShopCondition === 'used'
                          ? 'dt-btn-accent'
                          : 'text-[#231c16] hover:bg-white/40'
                        }`}
                    >
                      {t(language, 'company.vansCategoryUsed')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={vanShopCondition === 'new'}
                      onClick={() => setVanShopCondition('new')}
                      className={`dt-font-display uppercase px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold tracking-wide transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d4ed8] ${vanShopCondition === 'new'
                          ? 'bg-[#2563eb] text-white border border-[#1e3a8a] shadow-[0_1.5px_0_#1e3a8a]'
                          : 'text-[#231c16] hover:bg-white/40'
                        }`}
                    >
                      {t(language, 'company.vansCategoryNew')}
                    </button>
                  </div>
                </div>

                {/* 3 Van Tier Cards (Lite / Standard / Pro) */}
                <div className="pt-1 grid grid-cols-1 sm:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  {VAN_MODEL_IDS_BY_CONDITION[vanShopCondition].map((modelId) => {
                    const spec = VAN_MODELS[modelId];
                    const canAfford = economyState.balance >= spec.purchasePrice;
                    const canPurchase = !vansMaxed && hasFreeParkingForVan && canAfford;
                    const condLabel = getVanConditionLabel(language, spec.condition);
                    const tierLabel = getVanTierLabel(language, spec.tier);

                    return (
                      <article
                        key={modelId}
                        className="dt-paper-card p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3"
                      >
                        <span className="dt-tape-strip" aria-hidden="true" />
                        <div className="space-y-1 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2.5">
                          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                            <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">
                              {condLabel} {tierLabel}
                            </h4>
                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums dt-tilt-r shrink-0 border ${spec.condition === 'new'
                                  ? 'bg-[#dbeafe] border-[#2563eb]/55 text-[#1d4ed8]'
                                  : 'bg-[#fef3c7] border-[#d97706]/55 text-[#92400e]'
                                }`}
                            >
                              {t(language, 'company.packagesCount', { count: spec.capacity })}
                            </span>
                          </div>

                          <VanPreviewIllustration condition={spec.condition} tier={spec.tier} />

                          <div className="dt-paper-inset px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 divide-y divide-dashed divide-[#cbb697] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">
                                {t(language, 'company.payloadLabel')}
                              </span>
                              <span className="text-[#231c16] font-bold">
                                {t(language, 'company.packagesCount', { count: spec.capacity })}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">
                                {t(language, 'company.vanInsuranceShort')}
                              </span>
                              <span className="text-[#b91c1c] font-bold">
                                {formatCurrencyUsd(spec.monthlyInsurance, false)}
                                {perMonth}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">
                                {t(language, 'company.fuelTankLabel')}
                              </span>
                              <span className="text-[#231c16] font-bold">
                                {t(language, 'company.fuelTankValue', {
                                  liters: spec.fuelTankCapacityLiters,
                                })}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">
                                {t(language, 'company.fuelConsumptionLabel')}
                              </span>
                              <span
                                className={`font-bold ${spec.fuelConsumptionRate <= 1.0
                                    ? 'text-[#166534]'
                                    : spec.fuelConsumptionRate <= 1.15
                                      ? 'text-[#b45309]'
                                      : 'text-[#b91c1c]'
                                  }`}
                              >
                                {t(language, 'company.fuelConsumptionValue', {
                                  rate: spec.fuelConsumptionRate.toFixed(2),
                                })}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1">
                          {!vansMaxed && !canPurchase && (
                            <div className="space-y-0.5 text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold leading-tight">
                              {!hasFreeParkingForVan && (
                                <p className="text-[#b45309]">
                                  {t(language, 'company.requiresFreeParking')}
                                </p>
                              )}
                              {!canAfford && (
                                <p className="text-[#b91c1c]">
                                  {formatMissingFunds(
                                    spec.purchasePrice,
                                    economyState.balance,
                                    language
                                  )}
                                </p>
                              )}
                            </div>
                          )}
                          <button
                            type="button"
                            disabled={!canPurchase}
                            onClick={() => onBuyVan(modelId)}
                            className={`dt-font-display uppercase tracking-wide w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canPurchase
                                ? 'dt-btn-accept cursor-pointer'
                                : 'dt-btn-disabled'
                              }`}
                          >
                            {vansMaxed
                              ? t(language, 'company.buyVanLimitReached', {
                                current: MAX_VANS,
                                max: MAX_VANS,
                              })
                              : t(language, 'company.buyModelBtn', {
                                amount: formatCurrencyUsd(spec.purchasePrice, false),
                              })}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Two-Wheelers Shelter Dealership (Bikes + 2 Scooter Models sharing 4-bay cap) */}
              <section className="rounded-lg dt-kraft-inner p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5 pb-1 border-b border-dashed border-[#a98d68]">
                  <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                    <ScooterBadgeIcon className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#0369a1] shrink-0" />
                    <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide">
                      {t(language, 'company.scootersCatalogTitle')}
                    </h3>
                  </div>
                </div>

                <div className="pt-1 grid grid-cols-1 md:grid-cols-3 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  {/* Bicycle Card */}
                  <article className="dt-paper-card p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5">
                    <span className="dt-tape-strip" aria-hidden="true" />
                    <div className="space-y-1 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2">
                      <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                        <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                          <Bike className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                          <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">
                            {t(language, 'company.bikesTitle')}
                          </h4>
                        </div>
                        <span className="px-1.5 py-0.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums dt-tilt-r border bg-[#dbeafe] border-[#2563eb]/55 text-[#1d4ed8] shrink-0">
                          {t(language, 'company.packagesCount', { count: BIKE_COURIER_CAPACITY })}
                        </span>
                      </div>
                      <div className="dt-paper-inset px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 divide-y divide-dashed divide-[#cbb697] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="font-sans text-[#5c4e3f]">{t(language, 'company.payloadLabel')}</span>
                          <span className="text-[#231c16] font-bold">
                            {t(language, 'company.packagesCount', { count: BIKE_COURIER_CAPACITY })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="font-sans text-[#5c4e3f]">{t(language, 'company.bikeInsuranceLabel')}</span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(COURIER_INSURANCE_COST, false)}
                            {perMonth}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {!twoWheelersMaxed && !canBuyBicycle && (
                        <p className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold text-[#b91c1c] leading-tight">
                          {formatMissingFunds(BICYCLE_PURCHASE_COST, economyState.balance, language)}
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={!canBuyBicycle}
                        onClick={onBuyBicycle}
                        className={`dt-font-display uppercase tracking-wide w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canBuyBicycle
                            ? 'dt-btn-accept cursor-pointer'
                            : 'dt-btn-disabled'
                          }`}
                      >
                        {twoWheelersMaxed
                          ? t(language, 'company.limitReached', {
                            current: twoWheelersCount,
                            max: MAX_TWO_WHEELERS,
                          })
                          : t(language, 'company.buyBikeBtn', {
                            amount: formatCurrencyUsd(BICYCLE_PURCHASE_COST, false),
                          })}
                      </button>
                    </div>
                  </article>

                  {/* 2 Scooter Models (City & Cargo) */}
                  {SCOOTER_MODEL_IDS_ORDER.map((scooterId) => {
                    const spec = SCOOTER_MODELS[scooterId];
                    const canAfford = economyState.balance >= spec.purchasePrice;
                    const canPurchase = !twoWheelersMaxed && canAfford;
                    const title = getScooterModelDisplayName(language, scooterId);

                    return (
                      <article
                        key={scooterId}
                        className="dt-paper-card p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5"
                      >
                        <span className="dt-tape-strip" aria-hidden="true" />
                        <div className="space-y-1 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2">
                          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                            <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                              <ScooterBadgeIcon
                                className={`w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 ${scooterId === 'scooter_cargo' ? 'text-[#c2410c]' : 'text-[#0369a1]'
                                  }`}
                              />
                              <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">
                                {title}
                              </h4>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums dt-tilt-r border shrink-0 ${scooterId === 'scooter_cargo'
                                  ? 'bg-[#ffedd5] border-[#ea580c]/55 text-[#9a3412]'
                                  : 'bg-[#e0f2fe] border-[#0284c7]/55 text-[#0369a1]'
                                }`}
                            >
                              {t(language, 'company.packagesCount', { count: spec.capacity })}
                            </span>
                          </div>

                          <ScooterPreviewIllustration modelId={scooterId} />

                          <div className="dt-paper-inset px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 divide-y divide-dashed divide-[#cbb697] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">{t(language, 'company.payloadLabel')}</span>
                              <span className="text-[#231c16] font-bold">
                                {t(language, 'company.packagesCount', { count: spec.capacity })}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">{t(language, 'company.vanInsuranceShort')}</span>
                              <span className="text-[#b91c1c] font-bold">
                                {formatCurrencyUsd(spec.monthlyInsurance, false)}
                                {perMonth}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">{t(language, 'company.fuelTankLabel')}</span>
                              <span className="text-[#231c16] font-bold">
                                {t(language, 'company.fuelTankValue', {
                                  liters: spec.fuelTankCapacityLiters,
                                })}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                              <span className="font-sans text-[#5c4e3f]">{t(language, 'company.fuelConsumptionLabel')}</span>
                              <span className="text-[#166534] font-bold">
                                {t(language, 'company.fuelConsumptionValue', {
                                  rate: spec.fuelConsumptionRate.toFixed(2),
                                })}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1">
                          {!twoWheelersMaxed && !canAfford && (
                            <p className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold text-[#b91c1c] leading-tight">
                              {formatMissingFunds(spec.purchasePrice, economyState.balance, language)}
                            </p>
                          )}
                          <button
                            type="button"
                            disabled={!canPurchase}
                            onClick={() => onBuyScooter(scooterId)}
                            className={`dt-font-display uppercase tracking-wide w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canPurchase
                                ? 'dt-btn-accept cursor-pointer'
                                : 'dt-btn-disabled'
                              }`}
                          >
                            {twoWheelersMaxed
                              ? t(language, 'company.limitReached', {
                                current: twoWheelersCount,
                                max: MAX_TWO_WHEELERS,
                              })
                              : t(language, 'company.buyScooterBtn', {
                                amount: formatCurrencyUsd(spec.purchasePrice, false),
                              })}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Owned Fleet Roster (Vans, Scooters, Bicycles with Repair + Sell 30%) */}
              <article className="rounded-lg dt-kraft-inner p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-dashed border-[#a98d68]">
                  <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide">
                    {t(language, 'company.ownedFleetTitle', {
                      count: ownedFleet.length,
                    })}
                  </h3>
                  <span className="px-2 py-0.5 rounded bg-[#f8f2e6] border border-[#bfa98b] text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums text-[#b91c1c] font-bold">
                    <span className="font-sans text-[#5c4e3f] font-semibold mr-1">{t(language, 'company.currentInsuranceLabel')}</span>
                    {formatCurrencyUsd(monthlyCosts.insuranceCost, false)}
                    {perMonth}
                  </span>
                </div>

                <div className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2 max-h-56 [@media(min-width:1024px)_and_(min-height:541px)]:max-h-80 overflow-y-auto overscroll-contain pr-0.5">
                  {ownedVans.map((van) => {
                    const vehicleSel: ActiveVehicleSelection = { type: 'van', index: van.index };
                    const vehicleKey = `van:${van.index}`;
                    const spec = getVanModelSpec(van.modelId);
                    const driver = findCourierAssignedToVehicle(couriers, vehicleSel);
                    const driverName = driver
                      ? driver.isOwner
                        ? t(language, 'orders.ownerBadge')
                        : t(language, 'orders.courierBadge', { slot: driver.slotIndex })
                      : null;
                    const durability = getVehicleDurability(economyState, vehicleSel);
                    const roundedDurability = Math.round(durability);
                    const isSlowed = durability <= LOW_DURABILITY_SPEED_THRESHOLD;
                    const repairPending = isVehicleRepairPending(economyState, vehicleSel);
                    const repairEligible =
                      !repairPending && durability < REPAIR_AVAILABLE_DURABILITY_THRESHOLD;
                    const repairCost = calculateVehicleRepairCost('van', durability, van.modelId);
                    const canAffordRepair = economyState.balance >= repairCost;
                    const repairReadiness = repairPending
                      ? getRepairCourierReadiness(economyState, vehicleSel)
                      : null;
                    const sellRefund = getVehicleSellRefund(economyState, vehicleSel);
                    const isVehicleInRoute = inRouteVehicleKeys.has(vehicleKey);
                    const isRefueling = refuelingKeySet.has(vehicleKey);
                    const fuelQuote = calculateVehicleRefuelCost(economyState, vehicleSel);
                    const fuelPercent = Math.round(fuelQuote.fillRatio * 100);
                    const isFuelEmpty = fuelQuote.currentFuel <= 0.001;
                    const isFuelLow = fuelQuote.fillRatio <= AUTO_REFUEL_THRESHOLD_RATIO;
                    const refuelEligible = fuelQuote.fillRatio < REFUEL_AVAILABLE_THRESHOLD_RATIO;
                    const canAffordRefuel = economyState.balance >= fuelQuote.cost;
                    const canRequestRefuel =
                      refuelEligible &&
                      !isRefueling &&
                      !repairPending &&
                      Boolean(driver) &&
                      canAffordRefuel;
                    const sellBlockedReason = isVehicleInRoute
                      ? t(language, 'company.sellBlockedInRoute')
                      : isRefueling
                        ? t(language, 'company.sellBlockedRefuel')
                        : repairPending
                          ? t(language, 'company.sellBlockedRepair')
                          : totalOwnedVehicles <= 1
                            ? t(language, 'company.sellBlockedLast')
                            : null;
                    const canSell = sellBlockedReason === null;
                    const isConfirmingSell = confirmSellKey === vehicleKey;

                    return (
                      <div
                        key={van.id}
                        className="dt-paper-card px-1.5 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 flex flex-col gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                            <Car className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#c2410c] shrink-0" aria-hidden="true" />
                            <span className="font-bold text-[#231c16] truncate">
                              {t(language, 'company.vehicleVanFull', {
                                index: van.index,
                                condition: getVanConditionLabel(language, van.condition),
                                tier: getVanTierLabel(language, van.tier),
                              })}
                            </span>
                            <span className="text-[#5c4e3f] shrink-0">
                              ({t(language, 'company.packagesCount', { count: spec.capacity })})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0">
                            <span
                              className={`px-1 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold border ${getDurabilityBadgeClass(durability)}`}
                            >
                              {roundedDurability}%{isSlowed ? ' (-20%)' : ''}
                            </span>
                            <span className="text-[#b91c1c] font-semibold hidden sm:inline">
                              {formatCurrencyUsd(spec.monthlyInsurance, false)}
                              {perMonth}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs border ${driverName
                                  ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                                  : 'bg-[#ede2ce] border-[#a98d68] text-[#5c4e3f]'
                                }`}
                            >
                              {driverName
                                ? t(language, 'company.assignedToLabel', { name: driverName })
                                : t(language, 'company.unassignedBadge')}
                            </span>
                            {isConfirmingSell && canSell ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmSellKey(null);
                                    onSellVehicle(vehicleSel);
                                  }}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-danger text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold cursor-pointer"
                                >
                                  {t(language, 'company.sellConfirmBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSellKey(null)}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-paper text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-semibold cursor-pointer"
                                >
                                  {t(language, 'company.sellCancelBtn')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!canSell}
                                onClick={() => setConfirmSellKey(vehicleKey)}
                                className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${canSell
                                    ? 'dt-btn-danger-outline cursor-pointer'
                                    : 'dt-btn-disabled'
                                  }`}
                              >
                                {sellBlockedReason ??
                                  t(language, 'company.sellBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Fuel Gauge Bar + Refuel Button */}
                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-dashed border-[#c9b496]">
                          <div className="flex-1 min-w-[140px] space-y-0.5">
                            <div className="flex items-center justify-between gap-2 text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                              <span className="inline-flex items-center gap-1 text-[#231c16] font-semibold">
                                <Fuel
                                  className={`w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0 ${isFuelLow ? 'text-[#b91c1c]' : 'text-[#15803d]'
                                    }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {t(language, 'company.fuelLevelLabel', {
                                    current: fuelQuote.currentFuel.toFixed(1),
                                    max: fuelQuote.tankCapacity,
                                    percent: fuelPercent,
                                  })}
                                </span>
                              </span>
                              {(isFuelEmpty || isFuelLow) && (
                                <span className="font-sans font-bold text-[#b91c1c]">
                                  {isFuelEmpty
                                    ? t(language, 'company.fuelReserveWarning')
                                    : t(language, 'company.fuelLowWarning')}
                                </span>
                              )}
                            </div>
                            <div className="w-full h-2 dt-progress-track">
                              <div
                                className={`dt-progress-fill ${isFuelLow
                                    ? 'dt-progress-fill-red'
                                    : fuelPercent <= 35
                                      ? 'dt-progress-fill-amber'
                                      : 'dt-progress-fill-green'
                                  }`}
                                style={{ width: `${Math.max(0, Math.min(100, fuelPercent))}%` }}
                              />
                            </div>
                          </div>

                          {isRefueling ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-bold border bg-[#dcfce7] border-[#15803d]/55 text-[#166534] shrink-0">
                              <Fuel className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t(language, 'company.refuelInProgressBadge')}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canRequestRefuel}
                              onClick={() => onRequestVehicleRefuel(vehicleSel)}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums shrink-0 ${canRequestRefuel
                                  ? 'dt-btn-accept cursor-pointer'
                                  : 'dt-btn-disabled'
                                }`}
                            >
                              <Fuel className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {t(language, 'company.refuelBtn', {
                                  amount: formatCurrencyUsd(fuelQuote.cost, true),
                                })}
                              </span>
                            </button>
                          )}
                        </div>

                        {(repairPending || repairEligible) && (
                          <div className="flex flex-wrap items-center justify-between gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 pt-1 border-t border-dashed border-[#c9b496]">
                            {repairPending ? (
                              <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-bold border bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]">
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>{t(language, 'company.repairQueuedBadge')}</span>
                                </span>
                                {repairReadiness && !repairReadiness.ready && (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-medium text-[#b45309]">
                                    {repairReadiness.reason === 'no_van_license'
                                      ? t(language, 'company.repairNeedsVanLicense')
                                      : t(language, 'company.repairNeedsCourier')}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <>
                                {!canAffordRepair ? (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#b91c1c] font-bold">
                                    {formatMissingFunds(repairCost, economyState.balance, language)}
                                  </span>
                                ) : (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans text-[#5c4e3f]">
                                    {isSlowed
                                      ? t(language, 'company.durabilitySlowHint')
                                      : t(language, 'company.repairReadyHint')}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={!canAffordRepair}
                                  onClick={() => onRequestVehicleRepair(vehicleSel)}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${canAffordRepair
                                      ? 'dt-btn-accent cursor-pointer'
                                      : 'dt-btn-disabled'
                                    }`}
                                >
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {t(language, 'company.sendToMechanicBtn', {
                                      amount: formatCurrencyUsd(repairCost, false),
                                    })}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {ownedScooters.map((scooter) => {
                    const vehicleSel: ActiveVehicleSelection = { type: 'scooter', index: scooter.index };
                    const vehicleKey = `scooter:${scooter.index}`;
                    const spec = getScooterModelSpec(scooter.modelId);
                    const driver = findCourierAssignedToVehicle(couriers, vehicleSel);
                    const driverName = driver
                      ? driver.isOwner
                        ? t(language, 'orders.ownerBadge')
                        : t(language, 'orders.courierBadge', { slot: driver.slotIndex })
                      : null;
                    const durability = getVehicleDurability(economyState, vehicleSel);
                    const roundedDurability = Math.round(durability);
                    const isSlowed = durability <= LOW_DURABILITY_SPEED_THRESHOLD;
                    const repairPending = isVehicleRepairPending(economyState, vehicleSel);
                    const repairEligible =
                      !repairPending && durability < REPAIR_AVAILABLE_DURABILITY_THRESHOLD;
                    const repairCost = calculateVehicleRepairCost(
                      'scooter',
                      durability,
                      scooter.modelId
                    );
                    const canAffordRepair = economyState.balance >= repairCost;
                    const repairReadiness = repairPending
                      ? getRepairCourierReadiness(economyState, vehicleSel)
                      : null;
                    const sellRefund = getVehicleSellRefund(economyState, vehicleSel);
                    const isVehicleInRoute = inRouteVehicleKeys.has(vehicleKey);
                    const isRefueling = refuelingKeySet.has(vehicleKey);
                    const fuelQuote = calculateVehicleRefuelCost(economyState, vehicleSel);
                    const fuelPercent = Math.round(fuelQuote.fillRatio * 100);
                    const isFuelEmpty = fuelQuote.currentFuel <= 0.001;
                    const isFuelLow = fuelQuote.fillRatio <= AUTO_REFUEL_THRESHOLD_RATIO;
                    const refuelEligible = fuelQuote.fillRatio < REFUEL_AVAILABLE_THRESHOLD_RATIO;
                    const canAffordRefuel = economyState.balance >= fuelQuote.cost;
                    const canRequestRefuel =
                      refuelEligible &&
                      !isRefueling &&
                      !repairPending &&
                      Boolean(driver) &&
                      canAffordRefuel;
                    const sellBlockedReason = isVehicleInRoute
                      ? t(language, 'company.sellBlockedInRoute')
                      : isRefueling
                        ? t(language, 'company.sellBlockedRefuel')
                        : repairPending
                          ? t(language, 'company.sellBlockedRepair')
                          : totalOwnedVehicles <= 1
                            ? t(language, 'company.sellBlockedLast')
                            : null;
                    const canSell = sellBlockedReason === null;
                    const isConfirmingSell = confirmSellKey === vehicleKey;

                    return (
                      <div
                        key={scooter.id}
                        className="dt-paper-card px-1.5 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 flex flex-col gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                            <ScooterBadgeIcon
                              className={`w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0 ${scooter.modelId === 'scooter_cargo' ? 'text-[#c2410c]' : 'text-[#0369a1]'
                                }`}
                            />
                            <span className="font-bold text-[#231c16] truncate">
                              {t(language, 'company.vehicleScooterFull', {
                                index: scooter.index,
                                model: getScooterModelDisplayName(language, scooter.modelId),
                              })}
                            </span>
                            <span className="text-[#5c4e3f] shrink-0">
                              ({t(language, 'company.packagesCount', { count: spec.capacity })})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0">
                            <span
                              className={`px-1 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold border ${getDurabilityBadgeClass(durability)}`}
                            >
                              {roundedDurability}%{isSlowed ? ' (-20%)' : ''}
                            </span>
                            <span className="text-[#b91c1c] font-semibold hidden sm:inline">
                              {formatCurrencyUsd(spec.monthlyInsurance, false)}
                              {perMonth}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs border ${driverName
                                  ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                                  : 'bg-[#ede2ce] border-[#a98d68] text-[#5c4e3f]'
                                }`}
                            >
                              {driverName
                                ? t(language, 'company.assignedToLabel', { name: driverName })
                                : t(language, 'company.unassignedBadge')}
                            </span>
                            {isConfirmingSell && canSell ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmSellKey(null);
                                    onSellVehicle(vehicleSel);
                                  }}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-danger text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold cursor-pointer"
                                >
                                  {t(language, 'company.sellConfirmBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSellKey(null)}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-paper text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-semibold cursor-pointer"
                                >
                                  {t(language, 'company.sellCancelBtn')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!canSell}
                                onClick={() => setConfirmSellKey(vehicleKey)}
                                className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${canSell
                                    ? 'dt-btn-danger-outline cursor-pointer'
                                    : 'dt-btn-disabled'
                                  }`}
                              >
                                {sellBlockedReason ??
                                  t(language, 'company.sellBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Fuel Gauge Bar + Refuel Button */}
                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-dashed border-[#c9b496]">
                          <div className="flex-1 min-w-[140px] space-y-0.5">
                            <div className="flex items-center justify-between gap-2 text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                              <span className="inline-flex items-center gap-1 text-[#231c16] font-semibold">
                                <Fuel
                                  className={`w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0 ${isFuelLow ? 'text-[#b91c1c]' : 'text-[#15803d]'
                                    }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {t(language, 'company.fuelLevelLabel', {
                                    current: fuelQuote.currentFuel.toFixed(1),
                                    max: fuelQuote.tankCapacity,
                                    percent: fuelPercent,
                                  })}
                                </span>
                              </span>
                              {(isFuelEmpty || isFuelLow) && (
                                <span className="font-sans font-bold text-[#b91c1c]">
                                  {isFuelEmpty
                                    ? t(language, 'company.fuelReserveWarning')
                                    : t(language, 'company.fuelLowWarning')}
                                </span>
                              )}
                            </div>
                            <div className="w-full h-2 dt-progress-track">
                              <div
                                className={`dt-progress-fill ${isFuelLow
                                    ? 'dt-progress-fill-red'
                                    : fuelPercent <= 35
                                      ? 'dt-progress-fill-amber'
                                      : 'dt-progress-fill-green'
                                  }`}
                                style={{ width: `${Math.max(0, Math.min(100, fuelPercent))}%` }}
                              />
                            </div>
                          </div>

                          {isRefueling ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-bold border bg-[#dcfce7] border-[#15803d]/55 text-[#166534] shrink-0">
                              <Fuel className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t(language, 'company.refuelInProgressBadge')}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canRequestRefuel}
                              onClick={() => onRequestVehicleRefuel(vehicleSel)}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums shrink-0 ${canRequestRefuel
                                  ? 'dt-btn-accept cursor-pointer'
                                  : 'dt-btn-disabled'
                                }`}
                            >
                              <Fuel className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {t(language, 'company.refuelBtn', {
                                  amount: formatCurrencyUsd(fuelQuote.cost, true),
                                })}
                              </span>
                            </button>
                          )}
                        </div>

                        {(repairPending || repairEligible) && (
                          <div className="flex flex-wrap items-center justify-between gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 pt-1 border-t border-dashed border-[#c9b496]">
                            {repairPending ? (
                              <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-bold border bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]">
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>{t(language, 'company.repairQueuedBadge')}</span>
                                </span>
                                {repairReadiness && !repairReadiness.ready && (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-medium text-[#b45309]">
                                    {t(language, 'company.repairNeedsCourier')}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <>
                                {!canAffordRepair ? (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#b91c1c] font-bold">
                                    {formatMissingFunds(repairCost, economyState.balance, language)}
                                  </span>
                                ) : (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans text-[#5c4e3f]">
                                    {isSlowed
                                      ? t(language, 'company.durabilitySlowHint')
                                      : t(language, 'company.repairReadyHint')}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={!canAffordRepair}
                                  onClick={() => onRequestVehicleRepair(vehicleSel)}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${canAffordRepair
                                      ? 'dt-btn-accent cursor-pointer'
                                      : 'dt-btn-disabled'
                                    }`}
                                >
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {t(language, 'company.sendToMechanicBtn', {
                                      amount: formatCurrencyUsd(repairCost, false),
                                    })}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {Array.from({ length: bikesCount }, (_, i) => {
                    const bikeIndex = i + 1;
                    const vehicleSel: ActiveVehicleSelection = { type: 'bike', index: bikeIndex };
                    const vehicleKey = `bike:${bikeIndex}`;
                    const driver = findCourierAssignedToVehicle(couriers, vehicleSel);
                    const driverName = driver
                      ? driver.isOwner
                        ? t(language, 'orders.ownerBadge')
                        : t(language, 'orders.courierBadge', { slot: driver.slotIndex })
                      : null;
                    const durability = getVehicleDurability(economyState, vehicleSel);
                    const roundedDurability = Math.round(durability);
                    const isSlowed = durability <= LOW_DURABILITY_SPEED_THRESHOLD;
                    const repairPending = isVehicleRepairPending(economyState, vehicleSel);
                    const repairEligible =
                      !repairPending && durability < REPAIR_AVAILABLE_DURABILITY_THRESHOLD;
                    const repairCost = calculateVehicleRepairCost('bike', durability);
                    const canAffordRepair = economyState.balance >= repairCost;
                    const repairReadiness = repairPending
                      ? getRepairCourierReadiness(economyState, vehicleSel)
                      : null;
                    const sellRefund = getVehicleSellRefund(economyState, vehicleSel);
                    const isVehicleInRoute = inRouteVehicleKeys.has(vehicleKey);
                    const sellBlockedReason = isVehicleInRoute
                      ? t(language, 'company.sellBlockedInRoute')
                      : repairPending
                        ? t(language, 'company.sellBlockedRepair')
                        : totalOwnedVehicles <= 1
                          ? t(language, 'company.sellBlockedLast')
                          : null;
                    const canSell = sellBlockedReason === null;
                    const isConfirmingSell = confirmSellKey === vehicleKey;

                    return (
                      <div
                        key={`bike-${bikeIndex}`}
                        className="dt-paper-card px-1.5 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 flex flex-col gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                            <Bike className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                            <span className="font-bold text-[#231c16] truncate">
                              {t(language, 'company.vehicleBike', { index: bikeIndex })}
                            </span>
                            <span className="text-[#5c4e3f] shrink-0">
                              ({t(language, 'company.packagesCount', { count: BIKE_COURIER_CAPACITY })})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 shrink-0">
                            <span
                              className={`px-1 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold border ${getDurabilityBadgeClass(durability)}`}
                            >
                              {roundedDurability}%{isSlowed ? ' (-20%)' : ''}
                            </span>
                            <span className="text-[#b91c1c] font-semibold hidden sm:inline">
                              {formatCurrencyUsd(COURIER_INSURANCE_COST, false)}
                              {perMonth}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs border shrink-0 ${driverName
                                  ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                                  : 'bg-[#ede2ce] border-[#a98d68] text-[#5c4e3f]'
                                }`}
                            >
                              {driverName
                                ? t(language, 'company.assignedToLabel', { name: driverName })
                                : t(language, 'company.unassignedBadge')}
                            </span>
                            {isConfirmingSell && canSell ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmSellKey(null);
                                    onSellVehicle(vehicleSel);
                                  }}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-danger text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold cursor-pointer"
                                >
                                  {t(language, 'company.sellConfirmBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSellKey(null)}
                                  className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded dt-btn-paper text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-semibold cursor-pointer"
                                >
                                  {t(language, 'company.sellCancelBtn')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!canSell}
                                onClick={() => setConfirmSellKey(vehicleKey)}
                                className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${canSell
                                    ? 'dt-btn-danger-outline cursor-pointer'
                                    : 'dt-btn-disabled'
                                  }`}
                              >
                                {sellBlockedReason ??
                                  t(language, 'company.sellBtn', {
                                    amount: formatCurrencyUsd(sellRefund, false),
                                  })}
                              </button>
                            )}
                          </div>
                        </div>

                        {(repairPending || repairEligible) && (
                          <div className="flex flex-wrap items-center justify-between gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 pt-1 border-t border-dashed border-[#c9b496]">
                            {repairPending ? (
                              <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-bold border bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]">
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>{t(language, 'company.repairQueuedBadge')}</span>
                                </span>
                                {repairReadiness && !repairReadiness.ready && (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans font-medium text-[#b45309]">
                                    {t(language, 'company.repairNeedsCourier')}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <>
                                {!canAffordRepair ? (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#b91c1c] font-bold">
                                    {formatMissingFunds(repairCost, economyState.balance, language)}
                                  </span>
                                ) : (
                                  <span className="text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-sans text-[#5c4e3f]">
                                    {isSlowed
                                      ? t(language, 'company.durabilitySlowHint')
                                      : t(language, 'company.repairReadyHint')}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={!canAffordRepair}
                                  onClick={() => onRequestVehicleRepair(vehicleSel)}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${canAffordRepair
                                      ? 'dt-btn-accent cursor-pointer'
                                      : 'dt-btn-disabled'
                                    }`}
                                >
                                  <Wrench className="w-2.5 h-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {t(language, 'company.sendToMechanicBtn', {
                                      amount: formatCurrencyUsd(repairCost, false),
                                    })}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  </div>
                </article>
            </div>
          )}

          {/* TAB 3: STAFF */}
          {activeTab === 'employees' && (
            <div
              id="company-panel-employees"
              role="tabpanel"
              aria-labelledby="company-tab-employees"
              className="pt-1 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3.5"
            >
              {/* Compact Team Overview Header (separate paper mini-tags, zero | or • separators) */}
              <div className="dt-paper-card px-2 py-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-3 flex flex-wrap items-center justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm">
                <span className="dt-tape-strip" aria-hidden="true" />
                <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 min-w-0">
                  <Users className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                  <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide">
                    {t(language, 'company.teamHeader', {
                      hired: hiredCouriersCount,
                      max: MAX_EMPLOYEES,
                    })}
                  </h3>
                  <span className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-0.5 dt-paper-inset text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums text-[#4a3a2b] dt-tilt-xs">
                    {t(language, 'company.licensesBadge', {
                      current: economyState.maxEmployees,
                      max: MAX_EMPLOYEES,
                    })}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs">
                  <span className="px-1.5 py-0.5 dt-paper-inset text-[#5c4e3f]">
                    <span>{t(language, 'company.salariesLabel')}</span>{' '}
                    <span className="font-mono-nums font-bold text-[#b91c1c]">
                      {formatCurrencyUsd(monthlyCosts.salariesCost, false)}
                      {perMonth}
                    </span>
                  </span>
                  <span className="px-1.5 py-0.5 dt-paper-inset inline-flex items-baseline gap-1 text-[#5c4e3f]">
                    <span className="dt-font-hand font-semibold text-[#1d4ed8] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px]">
                      {t(language, 'company.qualBike')}
                    </span>
                    <span className="font-mono-nums font-bold text-[#231c16]">
                      {formatCurrencyUsd(HIRED_BIKE_COURIER_SALARY, false)}
                    </span>
                  </span>
                  <span className="px-1.5 py-0.5 dt-paper-inset inline-flex items-baseline gap-1 text-[#5c4e3f]">
                    <span className="dt-font-hand font-semibold text-[#9a3412] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px]">
                      {t(language, 'company.qualBikeAndVan')}
                    </span>
                    <span className="font-mono-nums font-bold text-[#231c16]">
                      {formatCurrencyUsd(HIRED_VAN_DRIVER_SALARY, false)}
                    </span>
                  </span>
                </div>
              </div>

              {/* 6-Slot Staff Roster Grid */}
              <div className="pt-0.5 grid grid-cols-1 md:grid-cols-2 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3.5">
                {couriers.map((courier) => {
                  const slotAtBase = isSlotAtBase(courier.slotIndex);
                  const effectiveAssigned = courier.isOwner
                    ? courier.assignedVehicle ?? activeVehicle
                    : courier.assignedVehicle;

                  // 1. Unlocked & Hired Slot
                  if (courier.unlocked && courier.hired) {
                    const roleHeading = courier.isOwner
                      ? t(language, 'company.ownerRoleHeading')
                      : t(language, 'company.courierRoleHeading', { slot: courier.slotIndex });
                    const hasVanQualification =
                      courier.isOwner || courier.qualification === 'bike_and_van';
                    const inTraining = isCourierInTraining(courier, currentGameDay);
                    const qualificationLabel = hasVanQualification
                      ? t(language, 'company.qualBikeAndVan')
                      : t(language, 'company.qualBike');
                    const canStartCourse =
                      !hasVanQualification &&
                      !inTraining &&
                      slotAtBase &&
                      economyState.balance >= CAT_B_COURSE_COST;

                    const salaryForMonth = getCourierProratedSalaryForMonth(
                      courier,
                      currentGameDay
                    );
                    const availableVehicles = ownedFleet.filter(
                      (vehicle) =>
                        canCourierDriveVehicle(courier, vehicle.type) &&
                        findCourierAssignedToVehicle(couriers, vehicle, courier.slotIndex) === null
                    );

                    return (
                      <article
                        key={courier.id}
                        className="dt-paper-card p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm"
                      >
                        <span className="dt-tape-strip" aria-hidden="true" />
                        <div className="space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2.5">
                          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                            <div className="flex flex-wrap items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                              {effectiveAssigned?.type === 'van' ? (
                                <Car className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                              ) : effectiveAssigned?.type === 'scooter' ? (
                                <ScooterBadgeIcon className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#0369a1] shrink-0" />
                              ) : effectiveAssigned?.type === 'bike' ? (
                                <Bike className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                              ) : (
                                <Users className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#766654] shrink-0" aria-hidden="true" />
                              )}
                              <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">{roleHeading}</h4>
                              <span
                                className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs border shrink-0 ${inTraining
                                    ? 'bg-[#f3e8ff] border-[#7e22ce]/55 text-[#6d28d9]'
                                    : slotAtBase
                                      ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                                      : 'bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]'
                                  }`}
                              >
                                {inTraining
                                  ? t(language, 'company.trainingReturnStatus', {
                                      day: courier.trainingEndGameDay ?? currentGameDay + 2,
                                    })
                                  : slotAtBase
                                    ? t(language, 'company.statusAvailable')
                                    : t(language, 'company.statusOnRoute')}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-r border shrink-0 ${hasVanQualification
                                    ? 'bg-[#ffedd5] border-[#ea580c]/55 text-[#9a3412]'
                                    : 'bg-[#dbeafe] border-[#2563eb]/55 text-[#1d4ed8]'
                                  }`}
                              >
                                {qualificationLabel}
                              </span>
                            </div>

                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 rounded text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums border shrink-0 inline-flex items-baseline gap-1 ${courier.isOwner
                                  ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                                  : 'bg-[#fee2e2] border-[#b91c1c]/55 text-[#991b1b]'
                                }`}
                            >
                              {!courier.isOwner && salaryForMonth.isProrated ? (
                                <>
                                  <span>{formatCurrencyUsd(salaryForMonth.effectiveSalary, false)}</span>
                                  <span className="text-[8.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[10.5px] font-semibold text-[#7f1d1d]/85">
                                    ({formatCurrencyUsd(salaryForMonth.fullMonthlySalary, false)}
                                    {perMonth})
                                  </span>
                                </>
                              ) : (
                                <>
                                  {formatCurrencyUsd(courier.monthlySalary, false)}
                                  {perMonth}
                                </>
                              )}
                            </span>
                          </div>

                          {/* Custom filtered paper vehicle selector (available anytime except during Cat. B training) */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`courier-vehicle-${courier.slotIndex}`}
                                className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-medium text-[#5c4e3f]"
                              >
                                {t(language, 'company.assignedVehicleLabel')}
                              </label>
                            </div>

                            <CourierVehicleDropdown
                              language={language}
                              economyState={economyState}
                              courier={courier}
                              effectiveAssigned={effectiveAssigned}
                              availableVehicles={availableVehicles}
                              disabled={inTraining}
                              isOpen={openVehicleSlot === courier.slotIndex}
                              openUpward={courier.slotIndex >= 5}
                              onToggle={() =>
                                setOpenVehicleSlot((prev) =>
                                  prev === courier.slotIndex ? null : courier.slotIndex
                                )
                              }
                              onClose={() =>
                                setOpenVehicleSlot((prev) =>
                                  prev === courier.slotIndex ? null : prev
                                )
                              }
                              onSelect={(selectedVehicle) => {
                                if (courier.isOwner && selectedVehicle) {
                                  onSelectActiveVehicle(selectedVehicle);
                                } else {
                                  onAssignCourierVehicle(courier.slotIndex, selectedVehicle);
                                }
                              }}
                            />
                          </div>
                        </div>

                        <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f]">
                            {courier.isOwner
                              ? t(language, 'company.ownerFooterDesc')
                              : inTraining
                                ? t(language, 'company.trainingReturnStatus', {
                                    day: courier.trainingEndGameDay ?? currentGameDay + 2,
                                  })
                                : !effectiveAssigned
                                  ? hasVanQualification
                                    ? t(language, 'company.assignBikeOrVan')
                                    : t(language, 'company.assignBikeOrPromote')
                                  : null}
                          </span>

                          {!courier.isOwner && (
                            <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 shrink-0 ml-auto">
                              {!hasVanQualification && (
                                <button
                                  type="button"
                                  disabled={!canStartCourse}
                                  onClick={() => setConfirmCourseSlot(courier.slotIndex)}
                                  className={`dt-font-display uppercase tracking-wide px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold flex items-center gap-1 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${canStartCourse
                                      ? 'dt-btn-accent cursor-pointer'
                                      : 'dt-btn-disabled'
                                    }`}
                                >
                                  <ArrowUpCircle className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
                                  <span>{t(language, 'company.promoteBtn')}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={!slotAtBase || inTraining}
                                onClick={() => onFireCourier(courier.slotIndex)}
                                className={`dt-font-display uppercase tracking-wide px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold flex items-center gap-1 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dc2626] ${slotAtBase && !inTraining
                                    ? 'dt-btn-danger-outline cursor-pointer'
                                    : 'dt-btn-disabled'
                                  }`}
                              >
                                <UserMinus className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
                                <span>{t(language, 'company.fireBtn')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  }

                  // 2. Unlocked but Vacant Slot
                  if (courier.unlocked && !courier.hired) {
                    return (
                      <article
                        key={courier.id}
                        className="dt-paper-card border-[#2563eb]/65 p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm"
                      >
                        <span className="dt-tape-strip" aria-hidden="true" />
                        <div className="space-y-1 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2">
                          <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                            <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                              <UserPlus className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#1d4ed8] shrink-0" aria-hidden="true" />
                              <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">
                                {t(language, 'company.courierRoleHeading', {
                                  slot: courier.slotIndex,
                                })}
                              </h4>
                            </div>
                            <span className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 rounded bg-[#dbeafe] border border-[#2563eb]/55 text-[#1d4ed8] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-r shrink-0">
                              {t(language, 'company.vacantBadge')}
                            </span>
                          </div>

                          <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] leading-snug">
                            {t(language, 'company.vacantDesc')}
                          </p>
                        </div>

                        <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex flex-col gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2">
                          <button
                            type="button"
                            onClick={() => onHireCourier(courier.slotIndex, 'bike_only')}
                            className="dt-font-display uppercase tracking-wide w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold flex items-center justify-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 bg-[#dbeafe] hover:bg-[#bfdbfe] border-[1.5px] border-[#1d4ed8] text-[#1e3a8a] shadow-[0_2px_0_#1e3a8a] active:translate-y-[1px] transition-colors cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d4ed8]"
                          >
                            <Bike className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {t(language, 'company.hireBikeBtn', {
                                salary: formatCurrencyUsd(HIRED_BIKE_COURIER_SALARY, false),
                              })}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onHireCourier(courier.slotIndex, 'bike_and_van')}
                            className="dt-font-display uppercase tracking-wide w-full px-2 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold flex items-center justify-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2 dt-btn-accept cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a]"
                          >
                            <Car className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {t(language, 'company.hireVanBtn', {
                                salary: formatCurrencyUsd(HIRED_VAN_DRIVER_SALARY, false),
                              })}
                            </span>
                          </button>
                        </div>
                      </article>
                    );
                  }

                  // 3. Locked Slot
                  const licenseCost = getEmployeeLicenseCost(courier.slotIndex) ?? 0;
                  const isNextToUnlock = courier.slotIndex === economyState.maxEmployees + 1;
                  const canBuyLicense = isNextToUnlock && economyState.balance >= licenseCost;

                  return (
                    <article
                      key={courier.id}
                      className={`p-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm ${isNextToUnlock
                          ? 'dt-paper-card border-[#c2410c]/70'
                          : 'dt-paper-inset opacity-85'
                        }`}
                    >
                      {isNextToUnlock && <span className="dt-tape-strip" aria-hidden="true" />}
                      <div className="space-y-1 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-2">
                        <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-dashed border-[#c9b496]">
                          <div className="flex items-center gap-1 [@media(min-width:1024px)_and_(min-height:541px)]:gap-1.5 min-w-0">
                            <Lock className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#766654] shrink-0" aria-hidden="true" />
                            <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] truncate">
                              {t(language, 'company.lockedSlotHeading', {
                                slot: courier.slotIndex,
                              })}
                            </h4>
                          </div>
                          <span className="px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 rounded bg-[#e8dcc7] border border-[#a98d68] text-[#5c4e3f] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs shrink-0">
                            {t(language, 'company.lockedBadge')}
                          </span>
                        </div>

                        <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] leading-snug">
                          {isNextToUnlock
                            ? t(language, 'company.lockedNextDesc', { slot: courier.slotIndex })
                            : t(language, 'company.lockedPrevDesc', {
                              prevSlot: courier.slotIndex - 1,
                            })}
                        </p>
                      </div>

                      <div className="pt-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:pt-2.5 border-t border-dashed border-[#c3ae90] flex items-center justify-between gap-2">
                        <div className="min-w-0 leading-tight">
                          {!canBuyLicense && (
                            <span
                              className={`block text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold ${!isNextToUnlock ? 'text-[#b45309]' : 'text-[#b91c1c]'
                                }`}
                            >
                              {!isNextToUnlock
                                ? t(language, 'company.requiresPrevLicense', {
                                  prevSlot: courier.slotIndex - 1,
                                })
                                : formatMissingFunds(licenseCost, economyState.balance, language)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!canBuyLicense}
                          onClick={onBuyEmployeeLicense}
                          className={`dt-font-display uppercase tracking-wide px-2.5 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-4 [@media(min-width:1024px)_and_(min-height:541px)]:py-2 rounded-lg text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold shrink-0 touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16a34a] ${canBuyLicense
                              ? 'dt-btn-accept cursor-pointer'
                              : 'dt-btn-disabled'
                            }`}
                        >
                          {t(language, 'company.buyLicenseBtn', {
                            amount: formatCurrencyUsd(licenseCost, false),
                          })}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: FINANCES */}
          {activeTab === 'finances' && (() => {
            const companySat = getRolling30DaySatisfaction(economyState, currentGameDay);
            const rollingSatLabel =
              language === 'en'
                ? 'Client satisfaction (last 30 days)'
                : 'Zadowolenie klientów (ostatnie 30 dni)';
            const rollingSatText = `${Number.isInteger(companySat) ? companySat : companySat.toFixed(1)}%`;
            const rollingSatTone =
              companySat >= 80
                ? 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]'
                : companySat >= 65
                  ? 'bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]'
                  : 'bg-[#fee2e2] border-[#b91c1c]/55 text-[#991b1b]';
            const ledger =
              economyState.currentMonthLedger ?? createEmptyCurrentMonthLedger(companySat);
            const shortTermRev = ledger.shortTermRevenue;
            const longTermRev = economyState.activeOrders.reduce(
              (sum, order) =>
                order.status === 'active' && order.kind === 'long_term'
                  ? sum + order.estimatedMonthlyPayout
                  : sum,
              0
            );
            const totalLiveRevenue = shortTermRev + longTermRev;
            const totalOperatingExpenses =
              ledger.fuelExpenses +
              ledger.repairExpenses +
              ledger.penaltyExpenses +
              (ledger.trainingExpenses ?? 0) +
              (ledger.quickBoxExpenses ?? 0);
            const projectedTotalExpenses = totalOperatingExpenses + monthlyCosts.totalFixedCosts;
            const projectedMonthBalance = totalLiveRevenue - projectedTotalExpenses;
            const operatingMarginPct =
              totalLiveRevenue > 0
                ? Math.round(((totalLiveRevenue - projectedTotalExpenses) / totalLiveRevenue) * 100)
                : 0;
            const runwayMonths =
              monthlyCosts.totalFixedCosts > 0 && economyState.balance > 0
                ? economyState.balance / monthlyCosts.totalFixedCosts
                : 0;
            const diagnosis =
              projectedMonthBalance >= monthlyCosts.totalFixedCosts * 0.25 && totalLiveRevenue > 0
                ? {
                    text: t(language, 'company.financesDiagHealthy'),
                    tone: 'bg-[#dcfce7] border-[#15803d]/55 text-[#166534]',
                  }
                : projectedMonthBalance >= 0
                  ? {
                      text: t(language, 'company.financesDiagTight'),
                      tone: 'bg-[#fef3c7] border-[#b45309]/55 text-[#92400e]',
                    }
                  : {
                      text: t(language, 'company.financesDiagHighFixed'),
                      tone: 'bg-[#fee2e2] border-[#b91c1c]/55 text-[#991b1b]',
                    };
            const closedMonths = (economyState.monthlySettlements ?? []).slice(0, 12);

            return (
              <div
                id="company-panel-finances"
                role="tabpanel"
                aria-labelledby="company-tab-finances"
                className="pt-1 space-y-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3.5"
              >
                {/* Section 1: Current Month Live */}
                <section className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-2 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3">
                  <span className="dt-tape-strip" aria-hidden="true" />
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-dashed border-[#c9b496]">
                    <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide">
                      {t(language, 'company.financesCurrentTitle')}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2">
                      <div
                        className={`px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 font-mono-nums text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold ${projectedMonthBalance >= 0
                            ? 'dt-price-stamp text-[#166534]'
                            : 'dt-price-stamp border-[#b91c1c] bg-[#b91c1c]/10 text-[#b91c1c]'
                          }`}
                      >
                        <span className="font-sans font-semibold mr-1">
                          {t(language, 'company.financesLiveBalance')}
                        </span>
                        {projectedMonthBalance >= 0 ? '+' : '-'}
                        {formatCurrencyUsd(Math.abs(projectedMonthBalance), false)}
                      </div>
                      <div
                        className={`px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md border font-mono-nums text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold ${rollingSatTone}`}
                      >
                        <span className="font-sans font-semibold mr-1.5">{rollingSatLabel}:</span>
                        {rollingSatText}
                      </div>
                      <div
                        className={`px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md border text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs ${diagnosis.tone}`}
                      >
                        {diagnosis.text}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                    <div className="dt-paper-inset p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-3 space-y-1 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                      <div className="flex items-center justify-between text-[#166534] pb-1 border-b border-dashed border-[#bfa98b]">
                        <span className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold tracking-wide">
                          {t(language, 'company.financesRevenueTitle')}
                        </span>
                        <span className="font-mono-nums font-extrabold">
                          {formatCurrencyUsd(totalLiveRevenue, false)}
                        </span>
                      </div>
                      <div className="divide-y divide-dashed divide-[#cbb697]">
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesShortTermRev')}
                          </span>
                          <span className="text-[#166534] font-bold">
                            {formatCurrencyUsd(shortTermRev, false)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesLongTermRev')}
                          </span>
                          <span className="text-[#166534] font-bold">
                            {formatCurrencyUsd(longTermRev, false)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="dt-paper-inset p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-3 space-y-1 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                      <div className="flex items-center justify-between text-[#b91c1c] pb-1 border-b border-dashed border-[#bfa98b]">
                        <span className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold tracking-wide">
                          {t(language, 'company.financesOperatingTitle')}
                        </span>
                        <span className="font-mono-nums font-extrabold">
                          {formatCurrencyUsd(projectedTotalExpenses, false)}
                        </span>
                      </div>
                      <div className="divide-y divide-dashed divide-[#cbb697]">
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesFuel')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(ledger.fuelExpenses, true)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesRepairs')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(ledger.repairExpenses, false)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesPenalties')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(ledger.penaltyExpenses, false)}
                          </span>
                        </div>
                        {(ledger.trainingExpenses ?? 0) > 0 && (
                          <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                            <span className="text-[#5c4e3f] font-sans">
                              {t(language, 'company.financesTraining')}
                            </span>
                            <span className="text-[#b91c1c] font-bold">
                              {formatCurrencyUsd(ledger.trainingExpenses ?? 0, false)}
                            </span>
                          </div>
                        )}
                        {(ledger.quickBoxExpenses ?? 0) > 0 && (
                          <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                            <span className="text-[#5c4e3f] font-sans">
                              {t(language, 'company.quickBoxTitle')}
                            </span>
                            <span className="text-[#b91c1c] font-bold">
                              {formatCurrencyUsd(ledger.quickBoxExpenses ?? 0, false)}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="pt-1 mt-1 border-t-[1.5px] border-dashed border-[#bfa98b] divide-y divide-dashed divide-[#cbb697]">
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesBaseUpkeep')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(monthlyCosts.baseUpkeepAndTaxCost, false)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesSalaries')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(monthlyCosts.salariesCost, false)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1">
                          <span className="text-[#5c4e3f] font-sans">
                            {t(language, 'company.financesInsurance')}
                          </span>
                          <span className="text-[#b91c1c] font-bold">
                            {formatCurrencyUsd(monthlyCosts.insuranceCost, false)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Section 4: Closed Months History (max 12) */}
                <section className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 space-y-2">
                  <span className="dt-tape-strip" aria-hidden="true" />
                  <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16] tracking-wide pb-1 border-b border-dashed border-[#c9b496]">
                    {t(language, 'company.financesHistoryTitle')}
                  </h3>
                  {closedMonths.length === 0 ? (
                    <p className="text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm dt-font-hand text-[#5c4e3f]">
                      {t(language, 'company.financesHistoryEmpty')}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-mono-nums">
                        <thead>
                          <tr className="border-b-[1.5px] border-[#bfa98b] text-[#5c4e3f] dt-font-display uppercase tracking-wide text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm">
                            <th className="py-1 pr-2 font-extrabold">{t(language, 'company.financesColMonth')}</th>
                            <th className="py-1 px-2 font-extrabold text-right">{t(language, 'company.financesColRevenue')}</th>
                            <th className="py-1 px-2 font-extrabold text-right">{t(language, 'company.financesColExpenses')}</th>
                            <th className="py-1 px-2 font-extrabold text-right">{t(language, 'company.financesColNet')}</th>
                            <th className="py-1 px-2 font-extrabold text-right">{t(language, 'company.financesColOrders')}</th>
                            <th className="py-1 pl-2 font-extrabold text-right">{t(language, 'company.financesColSat')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#d9c8ae]">
                          {closedMonths.map((rec) => {
                            const rev =
                              typeof rec.totalRevenue === 'number'
                                ? rec.totalRevenue
                                : (rec.shortTermRevenue ?? 0) + rec.longTermContractPayout;
                            const exp =
                              typeof rec.totalExpenses === 'number'
                                ? rec.totalExpenses
                                : rec.totalFixedCosts +
                                  (rec.fuelExpenses ?? 0) +
                                  (rec.repairExpenses ?? 0) +
                                  (rec.penaltyExpenses ?? 0);
                            const net = rev - exp;
                            const sat = Math.round(rec.averageSatisfaction ?? 80);
                            const prevMonthIdx = (rec.monthIndex + 11) % 12;
                            const prevYear = rec.monthIndex === 0 ? rec.year - 1 : rec.year;
                            const periodLabel = `${getMonthName(language, prevMonthIdx, false)} ${t(language, 'hud.yearFull', { year: prevYear })}`;
                            return (
                              <tr key={rec.id} className="hover:bg-[#efe4cf]">
                                <td className="py-1.5 pr-2 font-sans font-bold text-[#231c16] whitespace-nowrap">
                                  {periodLabel}
                                </td>
                                <td className="py-1.5 px-2 text-right font-semibold text-[#166534] whitespace-nowrap">
                                  {formatCurrencyUsd(rev, false)}
                                </td>
                                <td className="py-1.5 px-2 text-right font-semibold text-[#b91c1c] whitespace-nowrap">
                                  {formatCurrencyUsd(exp, false)}
                                </td>
                                <td
                                  className={`py-1.5 px-2 text-right font-extrabold whitespace-nowrap ${net >= 0 ? 'text-[#166534]' : 'text-[#b91c1c]'
                                    }`}
                                >
                                  {net >= 0 ? '+' : '-'}
                                  {formatCurrencyUsd(Math.abs(net), false)}
                                </td>
                                <td className="py-1.5 px-2 text-right font-semibold text-[#231c16] whitespace-nowrap">
                                  {rec.completedOrdersCount ?? 0} /{' '}
                                  <span
                                    className={
                                      (rec.failedOrdersCount ?? 0) > 0
                                        ? 'text-[#b91c1c] font-bold'
                                        : 'text-[#766654]'
                                    }
                                  >
                                    {rec.failedOrdersCount ?? 0}
                                  </span>
                                </td>
                                <td
                                  className={`py-1.5 pl-2 text-right font-extrabold whitespace-nowrap ${sat >= 80
                                      ? 'text-[#15803d]'
                                      : sat >= 60
                                        ? 'text-[#b45309]'
                                        : 'text-[#b91c1c]'
                                    }`}
                                >
                                  {sat}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            );
          })()}

          {/* TAB 4: CARGO CATEGORY LICENSES */}
          {activeTab === 'licenses' && (() => {
            const unlockedTier = clampCargoLicenseTier(economyState.unlockedCargoTier ?? 0);
            return (
              <div
                id="company-panel-licenses"
                role="tabpanel"
                aria-labelledby="company-tab-licenses"
                className="pt-1 space-y-2 [@media(min-width:1024px)_and_(min-height:541px)]:space-y-3.5"
              >
                {/* Header Summary */}
                <section className="dt-paper-card p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  <span className="dt-tape-strip" aria-hidden="true" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-2">
                      <Award className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-5 [@media(min-width:1024px)_and_(min-height:541px)]:h-5 text-[#c2410c] shrink-0" aria-hidden="true" />
                      <h3 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-lg font-extrabold text-[#231c16] tracking-wide truncate">
                        {t(language, 'company.licensesTitle')}
                      </h3>
                    </div>
                    <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm text-[#5c4e3f] leading-snug">
                      {t(language, 'company.licensesSubtitle')}
                    </p>
                  </div>
                  <span className="self-start sm:self-center px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md bg-[#fef3c7] border border-[#d97706]/60 text-[#92400e] text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-sm dt-font-hand font-semibold dt-tilt-r whitespace-nowrap shrink-0">
                    {t(language, 'company.licensesLevelBadge', {
                      current: unlockedTier,
                      max: MAX_CARGO_LICENSE_TIER,
                    })}
                  </span>
                </section>

                {/* Free Base Category Card: Standard Parcels */}
                <article className="dt-paper-card border-[#15803d]/60 p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <Package className="w-3.5 h-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:w-4 [@media(min-width:1024px)_and_(min-height:541px)]:h-4 text-[#5c4e3f] shrink-0" aria-hidden="true" />
                      <h4 className="dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold text-[#231c16]">
                        {t(language, `cargo.${STANDARD_CARGO_CATEGORY.id}.name`)}
                      </h4>
                      <span className={`px-1.5 py-0.5 rounded border text-[9px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums ${getCargoBonusBadgeClass('standard')}`}>
                        +0%
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#ede2ce] border border-[#a98d68] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs text-[#4a3a2b]">
                        {t(language, 'company.licensesFreeBadge')}
                      </span>
                    </div>
                    <p className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#5c4e3f] leading-snug">
                      {t(language, `cargo.${STANDARD_CARGO_CATEGORY.id}.desc`)}
                    </p>
                  </div>
                  <span className="self-start sm:self-center inline-flex items-center gap-1 px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-3 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md bg-[#dcfce7] border border-[#15803d]/55 text-[#166534] text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-r whitespace-nowrap shrink-0">
                    <Check className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t(language, 'company.licensesStatusActive')}</span>
                  </span>
                </article>

                {/* Sequential 5 License Cards (Tier 1 -> Tier 5) */}
                <div className="pt-0.5 grid grid-cols-1 md:grid-cols-2 gap-1.5 [@media(min-width:1024px)_and_(min-height:541px)]:gap-3">
                  {CARGO_CATEGORIES.map((cfg) => {
                    const isUnlocked = cfg.tier <= unlockedTier;
                    const isNext = cfg.tier === unlockedTier + 1;
                    const isLocked = cfg.tier > unlockedTier + 1;
                    const canAfford = economyState.balance >= cfg.cost;

                    return (
                      <article
                        key={cfg.id}
                        className={`p-2 [@media(min-width:1024px)_and_(min-height:541px)]:p-3.5 flex flex-col justify-between gap-2 transition-colors ${
                          isUnlocked
                            ? 'dt-paper-card border-[#15803d]/65'
                            : isNext
                              ? 'dt-paper-card border-[#ea580c] shadow-[0_2px_0_#9a3412]'
                              : 'dt-paper-inset opacity-85'
                        }`}
                      >
                        {isNext && <span className="dt-tape-strip" aria-hidden="true" />}
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2 pb-1 border-b border-dashed border-[#c9b496]">
                            <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                              <span className="px-1.5 py-0.5 rounded bg-[#ede2ce] border border-[#a98d68] text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-xs text-[#4a3a2b] shrink-0">
                                {t(language, 'company.licensesTierLabel', { tier: cfg.tier })}
                              </span>
                              <h4 className={`dt-font-display uppercase text-xs [@media(min-width:1024px)_and_(min-height:541px)]:text-base font-extrabold leading-snug ${isLocked ? 'text-[#5c4e3f]' : 'text-[#231c16]'}`}>
                                {t(language, `cargo.${cfg.id}.name`)}
                              </h4>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2 rounded border text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-bold font-mono-nums dt-tilt-r whitespace-nowrap shrink-0 ${getCargoBonusBadgeClass(cfg.id)}`}
                            >
                              +{cfg.bonusPct}%
                            </span>
                          </div>
                          <p className={`text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs leading-snug ${isLocked ? 'text-[#766654]' : 'text-[#5c4e3f]'}`}>
                            {t(language, `cargo.${cfg.id}.desc`)}
                          </p>
                        </div>

                        <div className="pt-1.5 border-t border-dashed border-[#c3ae90] flex items-center justify-between gap-2">
                          <span className="text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs font-medium font-mono-nums text-[#5c4e3f]">
                            {t(language, 'company.licensesBonusRate', { bonus: `+${cfg.bonusPct}%` })}
                          </span>

                          {isUnlocked ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 [@media(min-width:1024px)_and_(min-height:541px)]:px-2.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1 rounded-md bg-[#dcfce7] border border-[#15803d]/55 text-[#166534] text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px] dt-font-hand font-semibold dt-tilt-r whitespace-nowrap shrink-0">
                              <Check className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t(language, 'company.licensesStatusUnlocked')}</span>
                            </span>
                          ) : isNext ? (
                            <div className="flex flex-col items-end gap-0.5 shrink-0">
                              <button
                                type="button"
                                disabled={!canAfford}
                                onClick={onBuyNextCargoLicense}
                                className={`dt-font-display uppercase tracking-wide px-2.5 py-1 [@media(min-width:1024px)_and_(min-height:541px)]:px-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:py-1.5 rounded-md text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-sm font-extrabold whitespace-nowrap touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 ${
                                  canAfford
                                    ? 'dt-btn-accent cursor-pointer focus-visible:outline-[#ea580c]'
                                    : 'dt-btn-disabled focus-visible:outline-[#7a6650]'
                                }`}
                              >
                                {t(language, 'company.licensesBuyBtn', {
                                  cost: formatCurrencyUsd(cfg.cost, false),
                                })}
                              </button>
                              {!canAfford && (
                                <span className="text-[10.5px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs dt-font-hand font-semibold text-[#b91c1c]">
                                  {formatMissingFunds(cfg.cost, economyState.balance, language)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-[10px] [@media(min-width:1024px)_and_(min-height:541px)]:text-xs text-[#766654] shrink-0">
                              <Lock className="w-3 h-3 [@media(min-width:1024px)_and_(min-height:541px)]:w-3.5 [@media(min-width:1024px)_and_(min-height:541px)]:h-3.5 shrink-0" aria-hidden="true" />
                              <span className="dt-font-hand font-semibold text-[11px] [@media(min-width:1024px)_and_(min-height:541px)]:text-[13px]">
                                {t(language, 'company.licensesStatusLocked')}
                              </span>
                              <span className="font-mono-nums text-[#5c4e3f]">
                                ({formatCurrencyUsd(cfg.cost, false)})
                              </span>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Category B driving course confirmation dialog */}
      {confirmCourseSlot !== null && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5 dt-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-confirm-title"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmCourseSlot(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-xl dt-kraft-shell overflow-hidden text-[#231c16]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 dt-kraft-header">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-md bg-[#fbf6ec] border-[1.5px] border-[#6b5239] text-[#c2410c] flex items-center justify-center shrink-0 shadow-[0_1.5px_0_rgba(74,56,39,0.35)]">
                  <ArrowUpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                </div>
                <h3 id="course-confirm-title" className="dt-font-display uppercase text-base sm:text-lg font-extrabold text-[#231c16] tracking-wide truncate">
                  {t(language, 'company.courseModalTitle')}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="dt-grommet" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setConfirmCourseSlot(null)}
                  aria-label={t(language, 'company.closeAria')}
                  className="p-1.5 rounded-lg dt-btn-paper cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-3">
              <div className="dt-paper-card p-3 sm:p-3.5 text-xs sm:text-sm text-[#231c16] leading-relaxed">
                <span className="dt-tape-strip" aria-hidden="true" />
                <p>
                  {t(language, 'company.courseModalDesc', {
                    cost: formatCurrencyUsd(CAT_B_COURSE_COST, false),
                  })}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCourseSlot(null)}
                  className="dt-font-display uppercase tracking-wide px-4 py-2 rounded-lg dt-btn-paper text-sm font-extrabold cursor-pointer touch-manipulation"
                >
                  {t(language, 'company.courseModalCancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetSlot = confirmCourseSlot;
                    setConfirmCourseSlot(null);
                    onPromoteCourier(targetSlot);
                  }}
                  className="dt-font-display uppercase tracking-wide px-4 py-2 rounded-lg dt-btn-accent text-sm font-extrabold cursor-pointer touch-manipulation"
                >
                  {t(language, 'company.courseModalAccept')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
