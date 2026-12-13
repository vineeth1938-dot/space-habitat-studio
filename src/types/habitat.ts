export type GravityRegime = '0g' | '1/6g' | '3/8g';

export type HullType = 'rigid_cylinder' | 'inflatable' | 'surface_dome';

export type LightingMode = 'day' | 'sleep' | 'emergency';

export type ZoneType =
  | 'crew_quarters'
  | 'galley'
  | 'hygiene'
  | 'exercise'
  | 'eclss'
  | 'medical'
  | 'work'
  | 'airlock'
  | 'storm_shelter'
  | 'storage'
  | 'custom';

export type DrillScenario = 'none' | 'hull_breach' | 'eclss_failure' | 'solar_particle_event';

export interface CustomZoneSpec {
  color: string;
  noiseEmitDba: number;
  illuminanceLux: number;
  isWaterMassShield: boolean;
  shortLabel?: string;
}

export interface CustomZoneTemplate {
  id: string;
  label: string;
  width: number;
  height: number;
  noiseEmitDba: number;
  illuminanceLux: number;
  isWaterMassShield: boolean;
  color: string;
}

export type Severity = 'CRITICAL' | 'WARNING' | 'PASS';

export type RuleCategory =
  | 'NHV'
  | 'ACOUSTIC'
  | 'CONTAMINATION'
  | 'EGRESS'
  | 'CREW_SUPPORT'
  | 'GEOMETRY'
  | 'ORIENTATION'
  | 'LIGHTING'
  | 'AIRFLOW'
  | 'RADIATION';

export interface Point2D {
  x: number;
  y: number;
}

export type FootprintPresetId =
  | 'legacy_hull'
  | 'rectangle'
  | 'rounded_rectangle'
  | 'circle'
  | 'ellipse'
  | 'regular_polygon'
  | 'l_shape'
  | 't_shape'
  | 'custom_polygon';

export interface FootprintShapeConfig {
  cornerRadiusM?: number;
  polygonSides?: number;
  wingRatio?: number;
}

export interface HullGeometry {
  type: HullType;
  diameter: number; // meters (Y span / footprint height on 2D floorplan)
  length: number; // meters (X span / footprint width on 2D floorplan; equals diameter for legacy dome/circle)
  decks: number; // 1 to 5
  wallThickness: number; // meters
  deckHeight?: number; // meters per deck (explicit override; defaults by hull type)
  totalHeight?: number; // total height = deckHeight * decks (or dome zenith if legacy dome)
  footprintPreset?: FootprintPresetId;
  shapeConfig?: FootprintShapeConfig;
  customOutline?: Point2D[];
  holes?: Point2D[][];
}

export interface ResupplyEvent {
  id: string;
  day: number;
  label: string;
  oxygenKg: number;
  potableWaterKg: number;
  dryFoodKg: number;
}

export interface MissionResourcesConfig {
  configured: boolean;
  // Daily per-crewmember study assumptions (defaulting to NASA NTRS 20160005782 Table 1)
  o2KgPerCmDay: number;
  dryFoodKgPerCmDay: number;
  drinkingFoodWaterKgPerCmDay: number;
  hygieneFlushWaterKgPerCmDay: number;
  co2KgPerCmDay: number;
  // Initial stored inventories (kg)
  storedOxygenKg: number;
  storedPotableWaterKg: number;
  storedDryFoodKg: number;
  // Explicit hardware capacities & availability (an ECLSS room never grants unlimited capacity!)
  o2GenerationCapacityKgPerDay: number;
  o2GenerationAvailability: number; // 0..1
  o2GenerationPowerKwPerKgDay: number; // studio heuristic (~0.35 kW per kg/d)
  co2RemovalCapacityKgPerDay: number;
  co2RemovalAvailability: number; // 0..1
  co2RemovalPowerKw: number;
  wastewaterCollectionFraction: number; // 0..1 of used water actually captured
  waterRecoveryEfficiency: number; // 0..0.98 fraction of captured wastewater recovered (never defaulted to 98% automatically)
  waterProcessingCapacityKgPerDay: number;
  waterProcessingAvailability: number; // 0..1
  waterProcessingPowerKw: number;
  availableEclssPowerKw: number;
  // Contingencies & logistics
  emergencyReserveDays: number;
  plannedOutageDays: number;
  resupplyEvents: ResupplyEvent[];
}

export type HullMaterialId =
  | 'al_li_2195'
  | 'kevlar_vectran'
  | 'cfrp_composite'
  | 'ti_6al_4v'
  | 'sintered_regolith';

export type InteriorMaterialId = 'al_isogrid' | 'nomex_honeycomb' | 'acoustic_aerogel';

export type ShieldingMaterialId =
  | 'hdpe_polyethylene'
  | 'water_wall_bladders'
  | 'borated_pe_composite'
  | 'regolith_berm';

export type LaunchProviderId =
  | 'super_heavy_reusable'
  | 'commercial_heavy'
  | 'heritage_expendable'
  | 'custom';

export interface HabitatMaterialsConfig {
  hullMaterial: HullMaterialId;
  interiorMaterial: InteriorMaterialId;
  shieldingMaterial: ShieldingMaterialId;
  launchProvider: LaunchProviderId;
  customLaunchCostPerKgUsd?: number;
  targetBudgetM?: number;
}

export interface BomLineItem {
  id: string;
  category:
    | 'structure'
    | 'interior'
    | 'shielding'
    | 'eclss_resources'
    | 'launch'
    | 'integration';
  label: string;
  materialOrSystem: string;
  massKg: number;
  launchedMassKg: number;
  costM: number;
  sharePct: number;
  notes: string;
}

export interface HabitatCostBreakdown {
  configured: boolean;
  targetBudgetM: number | null;
  totalProgramCostM: number;
  fabricationAndHardwareCostM: number;
  launchCostM: number;
  integrationContingencyM: number;
  totalDryAndWetMassKg: number;
  totalLaunchedMassKg: number;
  launchCostPerKgUsd: number;
  withinBudget: boolean | null;
  budgetDeltaM: number | null;
  items: BomLineItem[];
  basisNotice: string;
}

export interface MissionConfig {
  name: string;
  crewSize: number; // 2 - 12
  durationDays: number; // 1 - 1000
  gravity: GravityRegime;
  hull: HullGeometry;
  resources?: MissionResourcesConfig;
  materials?: HabitatMaterialsConfig;
}

export interface HullChangePreview {
  proposedHull: HullGeometry;
  valid: boolean;
  errors: string[];
  invalidZoneIds: string[];
  lockedInvalidZoneIds: string[];
  removedDeckZoneIds: string[];
  relocatableZoneIds: string[];
  unrelocatableZoneIds: string[];
  beforeAreaM2: number;
  afterAreaM2: number;
  beforeVolumeM3: number;
  afterVolumeM3: number;
}

export interface ZoneNode {
  id: string;
  type: ZoneType;
  label: string;
  deck: number; // 0-indexed deck
  x: number; // meters from hull left edge (snapped to 0.25m)
  y: number; // meters from hull top edge (snapped to 0.25m)
  width: number; // meters
  height: number; // meters
  zHeight: number; // meters
  rotation: 0 | 90 | 180 | 270;
  locked?: boolean;
  customSpec?: CustomZoneSpec;
}

export interface ZoneCatalogEntry {
  type: ZoneType;
  label: string;
  shortLabel: string;
  description: string;
  defaultWidth: number;
  defaultHeight: number;
  minWidth: number;
  minHeight: number;
  defaultZHeight: number;
  color: string;
  accentColor: string;
  noiseEmitDba: number;
  illuminanceLux: number; // nominal operational task lux (NASA-STD-3001 Table 8.7-1)
  isQuietZone: boolean;
  isContaminationSource: boolean;
  isContaminationSensitive: boolean;
  isOccupied: boolean;
  isEquipmentOnly: boolean;
  isWaterMassShield: boolean; // contributes hydrogen-rich radiation attenuation
  equipmentFraction: number;
  massDensityKgPerM3: number;
}

export interface RuleViolation {
  id: string;
  ruleCode: string;
  category: RuleCategory;
  severity: Severity;
  title: string;
  detail: string;
  metric: string;
  requiredThreshold: string;
  measuredValue: string;
  affectedZoneIds: string[];
  recommendation: string;
}

export interface AppliedRuleFixSummary {
  ruleId: string;
  ruleCode: string;
  category: RuleCategory;
  title: string;
  actionTaken: string;
  beforeScore: number;
  afterScore: number;
  affectedZoneIds: string[];
  timestamp: number;
}

export interface AcousticPair {
  sourceId: string;
  sourceLabel: string;
  targetId: string;
  targetLabel: string;
  sourceDba: number;
  receivedDba: number;
  limitDba: number;
  distanceM: number;
  violates: boolean;
}

export interface ContaminationPair {
  hygieneId: string;
  hygieneLabel: string;
  targetId: string;
  targetLabel: string;
  distanceM: number;
  minRequiredM: number;
  violates: boolean;
}

export interface EgressPoint {
  x: number;
  y: number;
}

export interface EgressPath {
  fromZoneId: string;
  fromLabel: string;
  targetZoneId: string;
  targetLabel: string;
  targetType: 'airlock' | 'storm_shelter';
  deck: number;
  reachable: boolean;
  distanceM: number; // finite number (0 if unreachable)
  transitTimeSec: number; // finite number (0 if unreachable)
  points: EgressPoint[];
  minClearanceM: number;
}

export interface BottleneckPoint {
  x: number;
  y: number;
  deck: number;
  clearanceM: number;
}

export interface EgressResult {
  airlockPaths: EgressPath[];
  shelterPaths: EgressPath[];
  overallReachable: boolean;
  shelterReachable: boolean;
  worstCaseDistanceM: number;
  worstCaseTimeSec: number;
  worstShelterDistanceM: number;
  worstShelterTimeSec: number;
  bottleneckPoints: BottleneckPoint[];
  gridResolutionM: number;
}

export interface AirflowLink {
  fromEclssId: string;
  toZoneId: string;
  toLabel: string;
  deck: number;
  distanceM: number;
  openDoorCells: number;
  stagnantRisk: boolean;
  points: EgressPoint[];
}

export interface OrientationConflict {
  zoneAId: string;
  zoneALabel: string;
  zoneBId: string;
  zoneBLabel: string;
  deltaDeg: number;
}

export interface WaterWallBonus {
  shieldingBonusGcm2: number;
  bufferedPerimeterRatio: number;
  contributingZoneIds: string[];
  doseSavedPct: number;
}

export interface IlluminanceReport {
  minCorridorLux: number;
  targetCorridorLux: number;
  lightSpillZoneIds: string[];
  underlitZoneIds: string[];
}

export type ResourceAdequacyStatus =
  | 'not_assessed'
  | 'incomplete'
  | 'adequate'
  | 'deficit'
  | 'critical_shortfall';

export interface SubsystemEnduranceSummary {
  subsystem: 'oxygen' | 'potable_water' | 'dry_food' | 'co2_removal';
  label: string;
  dailyGrossDemandKg: number;
  dailyRecoveredOrGeneratedKg: number;
  dailyNetDrawKg: number;
  missionTotalDemandKg: number;
  initialStoredKg: number;
  resuppliedKg: number;
  endingInventoryKg: number;
  reserveRequiredKg: number;
  reserveMet: boolean;
  shortfallKg: number;
  depletionDay: number | null;
  supportedDays: number;
  capacityKgPerDay: number;
  effectiveCapacityKgPerDay: number;
  capacityDeficitKgPerDay: number;
}

export interface ResourceWarning {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  subsystem: string;
  title: string;
  detail: string;
  sourceRef?: string;
}

export interface MissionResourceReport {
  status: ResourceAdequacyStatus;
  assessed: boolean;
  configured: boolean;
  missionDays: number;
  crewSize: number;
  modeledSupportedDays: number;
  limitingSubsystem: string;
  reservesMet: boolean;
  co2RemovalAdequate: boolean;
  o2WaterFeedTotalKg: number;
  recoveredWaterTotalKg: number;
  powerDemandKw: number;
  availableEclssPowerKw: number;
  powerLimited: boolean;
  initialCarriedConsumablesMassKg: number;
  resuppliedConsumablesMassKg: number;
  carriedConsumablesMassKg: number;
  consumablesMassBasis: 'explicit_resource_model' | 'legacy_lumped_estimate';
  subsystems: {
    oxygen: SubsystemEnduranceSummary;
    potableWater: SubsystemEnduranceSummary;
    dryFood: SubsystemEnduranceSummary;
    co2Removal: SubsystemEnduranceSummary;
  };
  warnings: ResourceWarning[];
  unmodeledDependencies: string[];
  assumptions: Array<{
    parameter: string;
    value: string;
    basis: 'published_study_baseline' | 'studio_heuristic' | 'user_configured';
    referenceId?: string;
  }>;
  references: Array<{
    id: string;
    title: string;
    url?: string;
  }>;
}

export interface EvaluationReport {
  score: number; // 0 - 100 modeled design score (distinct from MissionResourceReport survival adequacy)
  geometryValid: boolean;
  geometryErrors: string[];
  grossFootprintAreaM2: number;
  usableFootprintAreaM2: number;
  grossVolumeM3: number;
  structureVolumeM3: number;
  equipmentVolumeM3: number;
  deadSpaceM3: number;
  nhvM3: number;
  nhvPerCrewM3: number;
  requiredNhvPerCrewM3: number;
  estimatedMassKg: number;
  estimatedLaunchCostM: number;
  consumablesMassBasis: 'explicit_resource_model' | 'legacy_lumped_estimate';
  conceptualLayoutNotice?: string;
  resources: MissionResourceReport;
  costBreakdown: HabitatCostBreakdown;
  violations: RuleViolation[];
  criticalCount: number;
  warningCount: number;
  passCount: number;
  acousticPairs: AcousticPair[];
  contaminationPairs: ContaminationPair[];
  egress: EgressResult;
  airflowLinks: AirflowLink[];
  stagnantZoneIds: string[];
  orientationConflicts: OrientationConflict[];
  waterWall: WaterWallBonus;
  illuminance: IlluminanceReport;
  computeTimeMs: number;
}

export interface LayoutSnapshot {
  schemaVersion?: number;
  id: string;
  name: string;
  timestamp: number;
  mission: MissionConfig;
  zones: ZoneNode[];
  report: EvaluationReport;
}

export interface TelemetryPoint {
  timestamp: string;
  value: number;
}

export type WeatherSource = 'LIVE_NOAA_GOES' | 'SIMULATED_PRESET';

export type StormPresetId = 'live' | 'quiet_b' | 'moderate_m5' | 'extreme_x10';

export interface SpaceWeatherTelemetry {
  source: WeatherSource;
  presetId: StormPresetId;
  label: string;
  fetchedAt: string;
  xrayFluxWm2: number;
  xrayClass: string;
  protonFluxPfu: number;
  noaaRScale: string;
  noaaSScale: string;
  xraySeries: TelemetryPoint[];
  protonSeries: TelemetryPoint[];
  warningWindowSec: number;
}

export interface StormStressResult {
  verdict: 'PASS' | 'MARGINAL' | 'FAIL';
  hasShelter: boolean;
  shelterVolumeM3: number;
  shelterVolumePerCrewM3: number;
  requiredVolumePerCrewM3: number;
  allCrewReachable: boolean;
  worstTransitSec: number; // finite number (0 if unreachable)
  warningWindowSec: number;
  baseShieldingGcm2: number;
  waterWallBonusGcm2: number;
  shieldingArealDensityGcm2: number;
  unshieldedDoseMsv: number;
  shieldedDoseMsv: number;
  doseReductionFromWaterWallMsv: number;
  acuteLimitMsv: number;
  diagnostics: Array<{
    severity: Severity;
    title: string;
    detail: string;
  }>;
}

export interface OptimizationSummary {
  applied?: boolean;
  beforeScore: number;
  afterScore: number;
  beforeCritical: number;
  afterCritical: number;
  beforeWarning: number;
  afterWarning: number;
  violationsFixed: number;
  beforeWorstEgressM: number;
  afterWorstEgressM: number;
  beforeEgressReachable?: boolean | null;
  afterEgressReachable?: boolean | null;
  beforeEgressAssessed?: boolean;
  afterEgressAssessed?: boolean;
  elapsedMs: number;
  iterations: number;
  addedZonesCount?: number;
  hullCapacityNotice?: string;
  previousMission?: MissionConfig;
  previousZones: ZoneNode[];
}
