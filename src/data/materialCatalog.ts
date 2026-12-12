import {
  GravityRegime,
  HabitatMaterialsConfig,
  HullMaterialId,
  HullType,
  InteriorMaterialId,
  LaunchProviderId,
  ShieldingMaterialId,
} from '../types/habitat';

export interface HullMaterialSpec {
  id: HullMaterialId;
  name: string;
  shortName: string;
  summary: string;
  preferredHullType: HullType;
  /** Effective structural shell density across wall thickness (kg/m³ of structural shell volume). */
  effectiveShellDensityKgPerM3: number;
  /** Parametric fabrication/engineering cost in USD per kg of structural mass. */
  fabCostUsdPerKg: number;
  /** Fraction of structural mass launched from Earth (0.28 for surface ISRU regolith + binder/liner; 1.0 Earth-launched). */
  launchMassFraction: number;
  /** Baseline hull structural shielding areal density (g/cm²). */
  radiationBaseGcm2: number;
  /** Acoustic structure-borne transmission damping bonus relative to baseline hull (dB). */
  acousticDampeningDb: number;
  /** Surface gravity only (`1/6g` Lunar or `3/8g` Mars ISRU). */
  surfaceOnly: boolean;
  /** 3D shell appearance hints. */
  colorHex: string;
  metalness: number;
  roughness: number;
}

export interface InteriorMaterialSpec {
  id: InteriorMaterialId;
  name: string;
  shortName: string;
  summary: string;
  /** Multiplier relative to default zone outfitting mass. */
  massFactor: number;
  /** Parametric fabrication/outfitting cost in USD per kg of interior rack/partition mass. */
  fabCostUsdPerKg: number;
  /** Extra bulkhead acoustic attenuation bonus (dB). */
  acousticBonusDb: number;
  colorHex: string;
}

export interface ShieldingMaterialSpec {
  id: ShieldingMaterialId;
  name: string;
  shortName: string;
  summary: string;
  /** Extra radiation areal shielding added across storm refuge & crew envelope (g/cm²). */
  extraGcm2: number;
  /** Mass per m² of usable deck floor area (kg/m²). */
  massPerM2FloorKg: number;
  /** Parametric manufacturing/deployment cost USD per kg (or liner/excavation equipment eqv. for ISRU regolith). */
  fabCostUsdPerKg: number;
  /** Fraction of shielding mass launched from Earth (0.08 for local surface regolith bags + emplacer hardware). */
  launchMassFraction: number;
  surfaceOnly: boolean;
}

export interface LaunchProviderSpec {
  id: LaunchProviderId;
  name: string;
  shortName: string;
  summary: string;
  /** Cost in USD per kg delivered to destination (`0g` LEO, `1/6g` Lunar surface, `3/8g` Mars surface). */
  costPerKgByGravity: Record<GravityRegime, number>;
}

export const COST_BASIS_DISCLAIMER =
  'Parametric conceptual planning cost/mass trade model (USD millions) — NOT flight hardware procurement quotes, NASA NAFCOM vendor pricing, or launch manifest bids.';

export const HULL_MATERIALS: Record<HullMaterialId, HullMaterialSpec> = {
  al_li_2195: {
    id: 'al_li_2195',
    name: 'Al-Li 2195 Aluminum-Lithium',
    shortName: 'Al-Li 2195',
    summary: 'Flight-proven metallic pressure shell; low fab risk and good micrometeoroid durability.',
    preferredHullType: 'rigid_cylinder',
    effectiveShellDensityKgPerM3: 390,
    fabCostUsdPerKg: 3200,
    launchMassFraction: 1.0,
    radiationBaseGcm2: 6.5,
    acousticDampeningDb: 0,
    surfaceOnly: false,
    colorHex: '#eef3f9',
    metalness: 0.16,
    roughness: 0.44,
  },
  kevlar_vectran: {
    id: 'kevlar_vectran',
    name: 'Kevlar / Vectran Inflatable Softgoods',
    shortName: 'Kevlar/Vectran',
    summary: 'TransHab-style multi-layer expandable restraints; lowest launched structural mass per m³.',
    preferredHullType: 'inflatable',
    effectiveShellDensityKgPerM3: 210,
    fabCostUsdPerKg: 5400,
    launchMassFraction: 1.0,
    radiationBaseGcm2: 7.5,
    acousticDampeningDb: 2.0,
    surfaceOnly: false,
    colorHex: '#f1eefb',
    metalness: 0.04,
    roughness: 0.62,
  },
  cfrp_composite: {
    id: 'cfrp_composite',
    name: 'Carbon-Epoxy CFRP Composite',
    shortName: 'CFRP Composite',
    summary: 'High stiffness-to-weight composite shell; cuts launch mass vs Al-Li at higher tooling cost.',
    preferredHullType: 'rigid_cylinder',
    effectiveShellDensityKgPerM3: 280,
    fabCostUsdPerKg: 6200,
    launchMassFraction: 1.0,
    radiationBaseGcm2: 7.0,
    acousticDampeningDb: 1.5,
    surfaceOnly: false,
    colorHex: '#e7edf5',
    metalness: 0.1,
    roughness: 0.42,
  },
  ti_6al_4v: {
    id: 'ti_6al_4v',
    name: 'Ti-6Al-4V Titanium Alloy Frame',
    shortName: 'Ti-6Al-4V',
    summary: 'Ultra-durable high-pressure titanium shell; heavy and costly for niche thermal/impact duties.',
    preferredHullType: 'rigid_cylinder',
    effectiveShellDensityKgPerM3: 470,
    fabCostUsdPerKg: 7800,
    launchMassFraction: 1.0,
    radiationBaseGcm2: 8.5,
    acousticDampeningDb: 1.0,
    surfaceOnly: false,
    colorHex: '#dde5ef',
    metalness: 0.35,
    roughness: 0.34,
  },
  sintered_regolith: {
    id: 'sintered_regolith',
    name: 'ISRU Sintered Regolith + Vectran Liner',
    shortName: 'ISRU Regolith',
    summary: 'Surface-only in-situ regolith shell over Earth-launched pressure bladder; cuts launch mass ~72%.',
    preferredHullType: 'surface_dome',
    effectiveShellDensityKgPerM3: 440,
    fabCostUsdPerKg: 1450,
    launchMassFraction: 0.28,
    radiationBaseGcm2: 14.0,
    acousticDampeningDb: 3.5,
    surfaceOnly: true,
    colorHex: '#ebe6df',
    metalness: 0.03,
    roughness: 0.78,
  },
};

export const INTERIOR_MATERIALS: Record<InteriorMaterialId, InteriorMaterialSpec> = {
  al_isogrid: {
    id: 'al_isogrid',
    name: 'Aluminum Isogrid Racks',
    shortName: 'Al Isogrid',
    summary: 'Standard durable aluminum ISPR racks and bulkhead partitions.',
    massFactor: 1.0,
    fabCostUsdPerKg: 2800,
    acousticBonusDb: 0,
    colorHex: '#f1f5f9',
  },
  nomex_honeycomb: {
    id: 'nomex_honeycomb',
    name: 'Nomex Honeycomb Core Panels',
    shortName: 'Nomex Core',
    summary: 'Lightweight flame-retardant aramid honeycomb bulkheads; lowers launch mass 22%.',
    massFactor: 0.78,
    fabCostUsdPerKg: 4200,
    acousticBonusDb: 1.5,
    colorHex: '#f7f7f4',
  },
  acoustic_aerogel: {
    id: 'acoustic_aerogel',
    name: 'Acoustic Aerogel + Melamine Partitions',
    shortName: 'Acoustic Aerogel',
    summary: 'Multi-layer silica aerogel + acoustic foam core (+4.5 dB attenuation for quiet sleep zones).',
    massFactor: 0.86,
    fabCostUsdPerKg: 5900,
    acousticBonusDb: 4.5,
    colorHex: '#eef6f9',
  },
};

export const SHIELDING_MATERIALS: Record<ShieldingMaterialId, ShieldingMaterialSpec> = {
  hdpe_polyethylene: {
    id: 'hdpe_polyethylene',
    name: 'HDPE Polyethylene Liners',
    shortName: 'HDPE Liners',
    summary: 'Hydrogen-rich HDPE slabs around sleep & storm core (+4.5 g/cm² SPE shielding).',
    extraGcm2: 4.5,
    massPerM2FloorKg: 18,
    fabCostUsdPerKg: 1900,
    launchMassFraction: 1.0,
    surfaceOnly: false,
  },
  water_wall_bladders: {
    id: 'water_wall_bladders',
    name: 'Lightweight Water-Jacket Bladders',
    shortName: 'H₂O Jacket',
    summary: 'Modular fluid containment bladders leveraging habitat water stores (+3.5 g/cm²).',
    extraGcm2: 3.5,
    massPerM2FloorKg: 12,
    fabCostUsdPerKg: 2600,
    launchMassFraction: 1.0,
    surfaceOnly: false,
  },
  borated_pe_composite: {
    id: 'borated_pe_composite',
    name: 'Borated Polyethylene + Whipple Armor',
    shortName: 'Borated PE',
    summary: 'High-attenuation neutron/proton composite shield (+7.5 g/cm²) for long-duration solar storms.',
    extraGcm2: 7.5,
    massPerM2FloorKg: 28,
    fabCostUsdPerKg: 4800,
    launchMassFraction: 1.0,
    surfaceOnly: false,
  },
  regolith_berm: {
    id: 'regolith_berm',
    name: 'ISRU Regolith Berm Sandbags',
    shortName: 'Regolith Berm',
    summary: 'Surface-only local soil overburden over habitat roof (+16.0 g/cm² SPE shield; minimal launch mass).',
    extraGcm2: 16.0,
    massPerM2FloorKg: 65,
    fabCostUsdPerKg: 420,
    launchMassFraction: 0.08,
    surfaceOnly: true,
  },
};

export const LAUNCH_PROVIDERS: Record<LaunchProviderId, LaunchProviderSpec> = {
  super_heavy_reusable: {
    id: 'super_heavy_reusable',
    name: 'Super-Heavy Reusable Class',
    shortName: 'Super-Heavy Reusable',
    summary: 'Lowest $/kg orbital & surface delivery via high-cadence reusable super-heavy lift.',
    costPerKgByGravity: {
      '0g': 2500,
      '1/6g': 5500,
      '3/8g': 8500,
    },
  },
  commercial_heavy: {
    id: 'commercial_heavy',
    name: 'Commercial Heavy-Lift Class',
    shortName: 'Commercial Heavy',
    summary: 'Mid-tier partially reusable heavy launcher architecture.',
    costPerKgByGravity: {
      '0g': 5500,
      '1/6g': 11000,
      '3/8g': 16000,
    },
  },
  heritage_expendable: {
    id: 'heritage_expendable',
    name: 'Heritage Expendable Class',
    shortName: 'Heritage Expendable',
    summary: 'High-margin heritage expendable rocket baseline ($12.5k LEO / $16k Lunar / $21k Mars per kg).',
    costPerKgByGravity: {
      '0g': 12500,
      '1/6g': 16000,
      '3/8g': 21000,
    },
  },
  custom: {
    id: 'custom',
    name: 'Custom Launch Rate',
    shortName: 'Custom $/kg',
    summary: 'User-entered target launch cost per delivered kg.',
    costPerKgByGravity: {
      '0g': 5000,
      '1/6g': 10000,
      '3/8g': 15000,
    },
  },
};

export const DEFAULT_MATERIALS_CONFIG: HabitatMaterialsConfig = {
  hullMaterial: 'al_li_2195',
  interiorMaterial: 'nomex_honeycomb',
  shieldingMaterial: 'hdpe_polyethylene',
  launchProvider: 'commercial_heavy',
};

export function getCompatibleHullMaterials(gravity: GravityRegime): HullMaterialSpec[] {
  return Object.values(HULL_MATERIALS).filter((m) => !m.surfaceOnly || gravity !== '0g');
}

export function getCompatibleShieldingMaterials(gravity: GravityRegime): ShieldingMaterialSpec[] {
  return Object.values(SHIELDING_MATERIALS).filter((m) => !m.surfaceOnly || gravity !== '0g');
}

export function getLaunchCostPerKg(
  gravity: GravityRegime,
  materials?: HabitatMaterialsConfig
): number {
  if (!materials) {
    return LAUNCH_PROVIDERS.heritage_expendable.costPerKgByGravity[gravity];
  }
  if (
    materials.launchProvider === 'custom' &&
    typeof materials.customLaunchCostPerKgUsd === 'number' &&
    Number.isFinite(materials.customLaunchCostPerKgUsd) &&
    materials.customLaunchCostPerKgUsd > 0
  ) {
    return materials.customLaunchCostPerKgUsd;
  }
  const spec = LAUNCH_PROVIDERS[materials.launchProvider] ?? LAUNCH_PROVIDERS.heritage_expendable;
  return spec.costPerKgByGravity[gravity];
}

export function getMaterialRadiationBaseGcm2(
  materials: HabitatMaterialsConfig | undefined,
  hullType: HullType
): number {
  if (!materials) {
    return hullType === 'surface_dome' ? 12 : hullType === 'inflatable' ? 7 : 6;
  }
  const hullSpec = HULL_MATERIALS[materials.hullMaterial] ?? HULL_MATERIALS.al_li_2195;
  const shieldSpec =
    SHIELDING_MATERIALS[materials.shieldingMaterial] ?? SHIELDING_MATERIALS.hdpe_polyethylene;
  return Number((hullSpec.radiationBaseGcm2 + shieldSpec.extraGcm2).toFixed(1));
}

export function getMaterialAcousticBonusDb(materials?: HabitatMaterialsConfig): number {
  if (!materials) return 0;
  const hullSpec = HULL_MATERIALS[materials.hullMaterial];
  const intSpec = INTERIOR_MATERIALS[materials.interiorMaterial];
  return (hullSpec?.acousticDampeningDb ?? 0) + (intSpec?.acousticBonusDb ?? 0);
}
