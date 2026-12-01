import type { TranslationKey } from '../i18n/translations';
import type {
  CargoLicenseTier,
  OrderEconomyState,
  RandomEventId,
  RandomEventPool,
  RandomEventTone,
  ReputationLevel,
} from '../types/orders';

export interface RandomEventChoiceDefinition {
  id: string;
  labelKey: TranslationKey;
  /** Base upfront USD cost at Reputation Level 1 (scaled by reputation; 0 = free) */
  baseUpfrontCost: number;
  /** Optional non-spoiler dependency hint key (e.g. satisfaction, fleet condition, warehouse space, or luck) */
  outcomeHintKey?: TranslationKey;
}

export interface RandomEventDefinition {
  id: RandomEventId;
  pool: RandomEventPool;
  tone: RandomEventTone;
  /** Optional minimum unlocked cargo license tier required for this event (used in 'cargo_licenses' pool) */
  minCargoTier?: CargoLicenseTier;
  /** Optional minimum combined motorized fleet count (`scooters.length + vans.length`) */
  minMotorizedCount?: number;
  /** Optional van-count alternative to `minMotorizedCount` (eligible if motorizedCount >= minMotorizedCount || vansCount >= minVansAlternative) */
  minVansAlternative?: number;
  /** Optional minimum number of hired non-owner employees */
  minHiredEmployees?: number;
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  choices: readonly [RandomEventChoiceDefinition, RandomEventChoiceDefinition];
}

/** All 6 independent event pools (city + 5 progression-gated company pools) */
export const ALL_RANDOM_EVENT_POOLS: readonly RandomEventPool[] = [
  'city',
  'fuel_fleet',
  'employees',
  'warehouse',
  'quickbox',
  'cargo_licenses',
] as const;

/**
 * Money scaling factor by company reputation tier:
 * Lv.1 = 1.0x, Lv.2 = 1.4x, Lv.3 = 1.9x, Lv.4 = 2.5x.
 */
export function getEventMoneyScale(reputationLevel: ReputationLevel): number {
  switch (reputationLevel) {
    case 2:
      return 1.4;
    case 3:
      return 1.9;
    case 4:
      return 2.5;
    default:
      return 1.0;
  }
}

/**
 * Scales a base USD event amount by company reputation and rounds to full $10 increments.
 */
export function scaleEventMoney(baseUsd: number, reputationLevel: ReputationLevel): number {
  if (baseUsd === 0) return 0;
  const sign = baseUsd < 0 ? -1 : 1;
  const scaled = Math.abs(baseUsd) * getEventMoneyScale(reputationLevel);
  return sign * Math.max(10, Math.round(scaled / 10) * 10);
}

/** First pack of 10 city-wide random events (pool: 'city') */
export const RANDOM_EVENTS: readonly RandomEventDefinition[] = [
  {
    id: 'market_festival',
    pool: 'city',
    tone: 'opportunity',
    titleKey: 'events.market_festival.title',
    descriptionKey: 'events.market_festival.desc',
    choices: [
      {
        id: 'support_festival',
        labelKey: 'events.market_festival.choice.support_festival',
        baseUpfrontCost: 250,
      },
      {
        id: 'flyers_only',
        labelKey: 'events.market_festival.choice.flyers_only',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'damaged_parcel_claim',
    pool: 'city',
    tone: 'dilemma',
    titleKey: 'events.damaged_parcel_claim.title',
    descriptionKey: 'events.damaged_parcel_claim.desc',
    choices: [
      {
        id: 'pay_compensation',
        labelKey: 'events.damaged_parcel_claim.choice.pay_compensation',
        baseUpfrontCost: 180,
      },
      {
        id: 'reject_claim',
        labelKey: 'events.damaged_parcel_claim.choice.reject_claim',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
    ],
  },
  {
    id: 'avenue_roadworks',
    pool: 'city',
    tone: 'crisis',
    titleKey: 'events.avenue_roadworks.title',
    descriptionKey: 'events.avenue_roadworks.desc',
    choices: [
      {
        id: 'buy_detours',
        labelKey: 'events.avenue_roadworks.choice.buy_detours',
        baseUpfrontCost: 200,
      },
      {
        id: 'wait_out',
        labelKey: 'events.avenue_roadworks.choice.wait_out',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'school_charity',
    pool: 'city',
    tone: 'opportunity',
    titleKey: 'events.school_charity.title',
    descriptionKey: 'events.school_charity.desc',
    choices: [
      {
        id: 'sponsor_school',
        labelKey: 'events.school_charity.choice.sponsor_school',
        baseUpfrontCost: 220,
      },
      {
        id: 'decline',
        labelKey: 'events.school_charity.choice.decline',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'cafe_order_surge',
    pool: 'city',
    tone: 'opportunity',
    titleKey: 'events.cafe_order_surge.title',
    descriptionKey: 'events.cafe_order_surge.desc',
    choices: [
      {
        id: 'accept_surge',
        labelKey: 'events.cafe_order_surge.choice.accept_surge',
        baseUpfrontCost: 0,
      },
      {
        id: 'stay_focused',
        labelKey: 'events.cafe_order_surge.choice.stay_focused',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'rainy_week',
    pool: 'city',
    tone: 'crisis',
    titleKey: 'events.rainy_week.title',
    descriptionKey: 'events.rainy_week.desc',
    choices: [
      {
        id: 'buy_rain_gear',
        labelKey: 'events.rainy_week.choice.buy_rain_gear',
        baseUpfrontCost: 160,
      },
      {
        id: 'drive_as_usual',
        labelKey: 'events.rainy_week.choice.drive_as_usual',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'local_press_article',
    pool: 'city',
    tone: 'opportunity',
    titleKey: 'events.local_press_article.title',
    descriptionKey: 'events.local_press_article.desc',
    choices: [
      {
        id: 'sponsored_article',
        labelKey: 'events.local_press_article.choice.sponsored_article',
        baseUpfrontCost: 260,
      },
      {
        id: 'independent_review',
        labelKey: 'events.local_press_article.choice.independent_review',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
    ],
  },
  {
    id: 'station_label_mixup',
    pool: 'city',
    tone: 'dilemma',
    titleKey: 'events.station_label_mixup.title',
    descriptionKey: 'events.station_label_mixup.desc',
    choices: [
      {
        id: 'hire_it_fix',
        labelKey: 'events.station_label_mixup.choice.hire_it_fix',
        baseUpfrontCost: 190,
      },
      {
        id: 'fix_manually',
        labelKey: 'events.station_label_mixup.choice.fix_manually',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintLuck',
      },
    ],
  },
  {
    id: 'city_hall_urgent',
    pool: 'city',
    tone: 'opportunity',
    titleKey: 'events.city_hall_urgent.title',
    descriptionKey: 'events.city_hall_urgent.desc',
    choices: [
      {
        id: 'take_task',
        labelKey: 'events.city_hall_urgent.choice.take_task',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
      {
        id: 'decline',
        labelKey: 'events.city_hall_urgent.choice.decline',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'competitor_price_cut',
    pool: 'city',
    tone: 'crisis',
    titleKey: 'events.competitor_price_cut.title',
    descriptionKey: 'events.competitor_price_cut.desc',
    choices: [
      {
        id: 'loyalty_program',
        labelKey: 'events.competitor_price_cut.choice.loyalty_program',
        baseUpfrontCost: 240,
      },
      {
        id: 'ignore_promo',
        labelKey: 'events.competitor_price_cut.choice.ignore_promo',
        baseUpfrontCost: 0,
      },
    ],
  },

  // ============================================================================
  // Pool A: 'fuel_fleet' (5 events — unlocked once player owns >= 1 scooter or van)
  // ============================================================================
  {
    id: 'roundabout_collision',
    pool: 'fuel_fleet',
    tone: 'dilemma',
    titleKey: 'events.roundabout_collision.title',
    descriptionKey: 'events.roundabout_collision.desc',
    choices: [
      {
        id: 'settle_fine',
        labelKey: 'events.roundabout_collision.choice.settle_fine',
        baseUpfrontCost: 380,
      },
      {
        id: 'go_to_court',
        labelKey: 'events.roundabout_collision.choice.go_to_court',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
    ],
  },
  {
    id: 'fleet_tech_inspection',
    pool: 'fuel_fleet',
    minMotorizedCount: 2,
    minVansAlternative: 1,
    tone: 'dilemma',
    titleKey: 'events.fleet_tech_inspection.title',
    descriptionKey: 'events.fleet_tech_inspection.desc',
    choices: [
      {
        id: 'submit_inspection',
        labelKey: 'events.fleet_tech_inspection.choice.submit_inspection',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintFleetCondition',
      },
      {
        id: 'quick_service',
        labelKey: 'events.fleet_tech_inspection.choice.quick_service',
        baseUpfrontCost: 210,
      },
    ],
  },
  {
    id: 'fuel_station_voucher',
    pool: 'fuel_fleet',
    minMotorizedCount: 3,
    minVansAlternative: 2,
    tone: 'opportunity',
    titleKey: 'events.fuel_station_voucher.title',
    descriptionKey: 'events.fuel_station_voucher.desc',
    choices: [
      {
        id: 'buy_fuel_pack',
        labelKey: 'events.fuel_station_voucher.choice.buy_fuel_pack',
        baseUpfrontCost: 240,
      },
      {
        id: 'skip_voucher',
        labelKey: 'events.fuel_station_voucher.choice.skip_voucher',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'mechanic_promo',
    pool: 'fuel_fleet',
    minMotorizedCount: 3,
    minVansAlternative: 2,
    tone: 'opportunity',
    titleKey: 'events.mechanic_promo.title',
    descriptionKey: 'events.mechanic_promo.desc',
    choices: [
      {
        id: 'full_tuneup',
        labelKey: 'events.mechanic_promo.choice.full_tuneup',
        baseUpfrontCost: 260,
      },
      {
        id: 'decline_tuneup',
        labelKey: 'events.mechanic_promo.choice.decline_tuneup',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'flat_tire_rush',
    pool: 'fuel_fleet',
    tone: 'crisis',
    titleKey: 'events.flat_tire_rush.title',
    descriptionKey: 'events.flat_tire_rush.desc',
    choices: [
      {
        id: 'call_mobile_assist',
        labelKey: 'events.flat_tire_rush.choice.call_mobile_assist',
        baseUpfrontCost: 170,
      },
      {
        id: 'limp_to_base',
        labelKey: 'events.flat_tire_rush.choice.limp_to_base',
        baseUpfrontCost: 0,
      },
    ],
  },

  // ============================================================================
  // Pool B: 'employees' (4 events — unlocked once player hires >= 1 non-owner courier)
  // ============================================================================
  {
    id: 'courier_sick_leave',
    pool: 'employees',
    tone: 'crisis',
    titleKey: 'events.courier_sick_leave.title',
    descriptionKey: 'events.courier_sick_leave.desc',
    choices: [
      {
        id: 'hire_temp_sub',
        labelKey: 'events.courier_sick_leave.choice.hire_temp_sub',
        baseUpfrontCost: 230,
      },
      {
        id: 'split_routes',
        labelKey: 'events.courier_sick_leave.choice.split_routes',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'team_bonus_request',
    pool: 'employees',
    minHiredEmployees: 2,
    tone: 'dilemma',
    titleKey: 'events.team_bonus_request.title',
    descriptionKey: 'events.team_bonus_request.desc',
    choices: [
      {
        id: 'grant_bonus',
        labelKey: 'events.team_bonus_request.choice.grant_bonus',
        baseUpfrontCost: 280,
      },
      {
        id: 'refuse_bonus',
        labelKey: 'events.team_bonus_request.choice.refuse_bonus',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
    ],
  },
  {
    id: 'eco_driving_course',
    pool: 'employees',
    minMotorizedCount: 2,
    minVansAlternative: 1,
    tone: 'opportunity',
    titleKey: 'events.eco_driving_course.title',
    descriptionKey: 'events.eco_driving_course.desc',
    choices: [
      {
        id: 'fund_training',
        labelKey: 'events.eco_driving_course.choice.fund_training',
        baseUpfrontCost: 250,
      },
      {
        id: 'skip_training',
        labelKey: 'events.eco_driving_course.choice.skip_training',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'team_referral',
    pool: 'employees',
    tone: 'opportunity',
    titleKey: 'events.team_referral.title',
    descriptionKey: 'events.team_referral.desc',
    choices: [
      {
        id: 'reward_courier',
        labelKey: 'events.team_referral.choice.reward_courier',
        baseUpfrontCost: 140,
      },
      {
        id: 'thank_verbally',
        labelKey: 'events.team_referral.choice.thank_verbally',
        baseUpfrontCost: 0,
      },
    ],
  },

  // ============================================================================
  // Pool C: 'warehouse' (3 events — unlocked at warehouseLevel >= 2)
  // ============================================================================
  {
    id: 'warehouse_safety_audit',
    pool: 'warehouse',
    tone: 'dilemma',
    titleKey: 'events.warehouse_safety_audit.title',
    descriptionKey: 'events.warehouse_safety_audit.desc',
    choices: [
      {
        id: 'upgrade_equipment',
        labelKey: 'events.warehouse_safety_audit.choice.upgrade_equipment',
        baseUpfrontCost: 260,
      },
      {
        id: 'rely_on_current',
        labelKey: 'events.warehouse_safety_audit.choice.rely_on_current',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintLuck',
      },
    ],
  },
  {
    id: 'temp_storage_sublease',
    pool: 'warehouse',
    tone: 'opportunity',
    titleKey: 'events.temp_storage_sublease.title',
    descriptionKey: 'events.temp_storage_sublease.desc',
    choices: [
      {
        id: 'rent_corner',
        labelKey: 'events.temp_storage_sublease.choice.rent_corner',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintWarehouseSpace',
      },
      {
        id: 'decline_storage',
        labelKey: 'events.temp_storage_sublease.choice.decline_storage',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'sorting_system_pilot',
    pool: 'warehouse',
    tone: 'opportunity',
    titleKey: 'events.sorting_system_pilot.title',
    descriptionKey: 'events.sorting_system_pilot.desc',
    choices: [
      {
        id: 'install_scanners',
        labelKey: 'events.sorting_system_pilot.choice.install_scanners',
        baseUpfrontCost: 290,
      },
      {
        id: 'keep_old_way',
        labelKey: 'events.sorting_system_pilot.choice.keep_old_way',
        baseUpfrontCost: 0,
      },
    ],
  },

  // ============================================================================
  // Pool D: 'quickbox' (3 events — unlocked once player owns >= 1 active QuickBox)
  // ============================================================================
  {
    id: 'quickbox_screen_glitch',
    pool: 'quickbox',
    tone: 'crisis',
    titleKey: 'events.quickbox_screen_glitch.title',
    descriptionKey: 'events.quickbox_screen_glitch.desc',
    choices: [
      {
        id: 'express_technician',
        labelKey: 'events.quickbox_screen_glitch.choice.express_technician',
        baseUpfrontCost: 210,
      },
      {
        id: 'remote_reboot',
        labelKey: 'events.quickbox_screen_glitch.choice.remote_reboot',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintLuck',
      },
    ],
  },
  {
    id: 'quickbox_local_promo',
    pool: 'quickbox',
    tone: 'opportunity',
    titleKey: 'events.quickbox_local_promo.title',
    descriptionKey: 'events.quickbox_local_promo.desc',
    choices: [
      {
        id: 'run_city_campaign',
        labelKey: 'events.quickbox_local_promo.choice.run_city_campaign',
        baseUpfrontCost: 220,
      },
      {
        id: 'sell_ad_space',
        labelKey: 'events.quickbox_local_promo.choice.sell_ad_space',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'quickbox_vandalism',
    pool: 'quickbox',
    tone: 'dilemma',
    titleKey: 'events.quickbox_vandalism.title',
    descriptionKey: 'events.quickbox_vandalism.desc',
    choices: [
      {
        id: 'repair_immediately',
        labelKey: 'events.quickbox_vandalism.choice.repair_immediately',
        baseUpfrontCost: 240,
      },
      {
        id: 'report_and_wait',
        labelKey: 'events.quickbox_vandalism.choice.report_and_wait',
        baseUpfrontCost: 0,
        outcomeHintKey: 'events.hintSatisfaction',
      },
    ],
  },

  // ============================================================================
  // Pool E: 'cargo_licenses' (3 events — unlocked at unlockedCargoTier >= 1 & minCargoTier)
  // ============================================================================
  {
    id: 'fashion_boutique_drop',
    pool: 'cargo_licenses',
    minCargoTier: 1,
    tone: 'opportunity',
    titleKey: 'events.fashion_boutique_drop.title',
    descriptionKey: 'events.fashion_boutique_drop.desc',
    choices: [
      {
        id: 'prioritize_drop',
        labelKey: 'events.fashion_boutique_drop.choice.prioritize_drop',
        baseUpfrontCost: 180,
      },
      {
        id: 'standard_handling',
        labelKey: 'events.fashion_boutique_drop.choice.standard_handling',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'clinic_urgent_supply',
    pool: 'cargo_licenses',
    minCargoTier: 4,
    tone: 'opportunity',
    titleKey: 'events.clinic_urgent_supply.title',
    descriptionKey: 'events.clinic_urgent_supply.desc',
    choices: [
      {
        id: 'express_medical_run',
        labelKey: 'events.clinic_urgent_supply.choice.express_medical_run',
        baseUpfrontCost: 220,
      },
      {
        id: 'decline_medical',
        labelKey: 'events.clinic_urgent_supply.choice.decline_medical',
        baseUpfrontCost: 0,
      },
    ],
  },
  {
    id: 'vip_jewelry_gala',
    pool: 'cargo_licenses',
    minCargoTier: 5,
    tone: 'dilemma',
    titleKey: 'events.vip_jewelry_gala.title',
    descriptionKey: 'events.vip_jewelry_gala.desc',
    choices: [
      {
        id: 'white_glove_service',
        labelKey: 'events.vip_jewelry_gala.choice.white_glove_service',
        baseUpfrontCost: 320,
        outcomeHintKey: 'events.hintSatisfaction',
      },
      {
        id: 'decline_gala',
        labelKey: 'events.vip_jewelry_gala.choice.decline_gala',
        baseUpfrontCost: 0,
      },
    ],
  },
] as const;

export const RANDOM_EVENT_BY_ID: Readonly<Record<RandomEventId, RandomEventDefinition>> =
  RANDOM_EVENTS.reduce(
    (acc, def) => {
      acc[def.id] = def;
      return acc;
    },
    {} as Record<RandomEventId, RandomEventDefinition>
  );

export function getRandomEventDefinition(id: RandomEventId): RandomEventDefinition {
  return RANDOM_EVENT_BY_ID[id];
}

export function getRandomEventsByPools(
  pools: readonly RandomEventPool[]
): RandomEventDefinition[] {
  const poolSet = new Set<RandomEventPool>(pools);
  return RANDOM_EVENTS.filter((evt) => poolSet.has(evt.pool));
}

export type RandomEventEligibilityState = Pick<
  OrderEconomyState,
  'scooters' | 'vans' | 'couriers' | 'warehouseLevel' | 'quickBoxes' | 'unlockedCargoTier'
>;

/**
 * Checks whether a random event definition is currently eligible for the player's company
 * based on its pool unlock gate as well as any per-event scale thresholds (`minCargoTier`,
 * `minMotorizedCount` / `minVansAlternative`, `minHiredEmployees`).
 */
export function isRandomEventEligible(
  def: RandomEventDefinition,
  state: RandomEventEligibilityState
): boolean {
  const scootersCount = Array.isArray(state.scooters) ? state.scooters.length : 0;
  const vansCount = Array.isArray(state.vans) ? state.vans.length : 0;
  const motorizedCount = scootersCount + vansCount;
  const hiredEmployeesCount = Array.isArray(state.couriers)
    ? state.couriers.filter((c) => c.hired && !c.isOwner).length
    : 0;

  switch (def.pool) {
    case 'city':
      break;
    case 'fuel_fleet':
      if (motorizedCount === 0) {
        return false;
      }
      break;
    case 'employees':
      if (hiredEmployeesCount === 0) {
        return false;
      }
      break;
    case 'warehouse':
      if ((state.warehouseLevel ?? 1) < 2) {
        return false;
      }
      break;
    case 'quickbox':
      if (
        !Array.isArray(state.quickBoxes) ||
        !state.quickBoxes.some((qb) => qb.status === 'active')
      ) {
        return false;
      }
      break;
    case 'cargo_licenses':
      if ((state.unlockedCargoTier ?? 0) < 1) {
        return false;
      }
      break;
  }

  if (def.minCargoTier !== undefined && (state.unlockedCargoTier ?? 0) < def.minCargoTier) {
    return false;
  }

  if (def.minMotorizedCount !== undefined) {
    const meetsMotorized = motorizedCount >= def.minMotorizedCount;
    const meetsVansAlt =
      def.minVansAlternative !== undefined && vansCount >= def.minVansAlternative;
    if (!meetsMotorized && !meetsVansAlt) {
      return false;
    }
  }

  if (def.minHiredEmployees !== undefined && hiredEmployeesCount < def.minHiredEmployees) {
    return false;
  }

  return true;
}

export function getEligibleRandomEvents(
  state: RandomEventEligibilityState
): RandomEventDefinition[] {
  return RANDOM_EVENTS.filter((evt) => isRandomEventEligible(evt, state));
}
