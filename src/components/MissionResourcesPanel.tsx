import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import { ENGINEERING_REFERENCES, NON_CERTIFICATION_NOTICE } from '../data/engineeringReferences';
import {
  NTRS_20160005782_TABLE1_RATES,
  NTRS_TABLE1_MINIMAL_HYGIENE_FLUSH_KG_CM_D,
} from '../engine/resourcesEngine';
import { useHabitatStore } from '../store/habitatStore';
import { MissionResourcesConfig, ResourceAdequacyStatus } from '../types/habitat';

const STATUS_STYLE: Record<
  ResourceAdequacyStatus,
  { label: string; bg: string; border: string; text: string }
> = {
  not_assessed: {
    label: 'Not Assessed',
    bg: 'bg-slate-50',
    border: 'border-slate-300',
    text: 'text-slate-700',
  },
  incomplete: {
    label: 'Incomplete',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
    text: 'text-amber-800',
  },
  adequate: {
    label: 'Adequate (Modeled)',
    bg: 'bg-emerald-50',
    border: 'border-emerald-300',
    text: 'text-emerald-800',
  },
  deficit: {
    label: 'Deficit',
    bg: 'bg-amber-50',
    border: 'border-amber-400',
    text: 'text-amber-900',
  },
  critical_shortfall: {
    label: 'Critical Shortfall',
    bg: 'bg-rose-50',
    border: 'border-rose-300',
    text: 'text-rose-800',
  },
};

interface NumFieldProps {
  id: string;
  label: string;
  value: number;
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
}

const NumField: React.FC<NumFieldProps> = ({
  id,
  label,
  value,
  unit,
  min = 0,
  max = 1000000,
  step = 0.1,
  onChange,
}) => (
  <div className="flex items-center justify-between gap-2 text-[11px]">
    <label htmlFor={id} className="text-[var(--text-secondary)] truncate" title={label}>
      {label}
    </label>
    <div className="flex items-center gap-1 shrink-0">
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed)) {
            onChange(Math.max(min, Math.min(max, parsed)));
          }
        }}
        className="w-16 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
      />
      <span className="text-[10px] font-mono-telemetry text-[var(--text-muted)] w-11 text-left">
        {unit}
      </span>
    </div>
  </div>
);

export const MissionResourcesPanel: React.FC = () => {
  const {
    mission,
    report,
    initResourcesPreset,
    updateResources,
    clearResourcesConfig,
    addResupplyEvent,
    removeResupplyEvent,
  } = useHabitatStore();

  const [sectionOpen, setSectionOpen] = useState<'rates' | 'inventory' | 'equipment' | 'resupply' | 'sources'>('rates');
  const [resupplyDay, setResupplyDay] = useState(15);
  const [resupplyLabel, setResupplyLabel] = useState('Cargo Resupply');
  const [resupplyO2, setResupplyO2] = useState(50);
  const [resupplyWater, setResupplyWater] = useState(150);
  const [resupplyFood, setResupplyFood] = useState(40);

  const cfg = mission.resources;
  const resReport = report.resources;
  const style = STATUS_STYLE[resReport.status];

  const updateField = (patch: Partial<MissionResourcesConfig>) => {
    updateResources(patch);
  };

  if (!cfg || !cfg.configured) {
    return (
      <div className="p-3 space-y-3 text-xs">
        <div className={`p-2.5 rounded-lg border ${style.bg} ${style.border} space-y-1.5`}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              Resource Adequacy
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-slate-300 text-slate-700">
              Not Assessed
            </span>
          </div>
          <p className="text-[11px] text-slate-700 leading-snug">
            A high modeled design score evaluates layout geometry only—it does not establish crew
            life-support endurance. An <strong>ECLSS &amp; Water</strong> room never grants
            unlimited O₂, CO₂ scrubbing, or water recycling.
          </p>
          <p className="text-[10px] text-slate-600 font-mono-telemetry">
            Current mass uses legacy estimate (4.2 kg/CM-d). Configure explicit resources below to
            replace it without double-counting.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-primary)]">
            Initialize Resource Model ({mission.crewSize} crew × {mission.durationDays}d)
          </div>
          <button
            type="button"
            onClick={() => initResourcesPreset('open_loop_table1')}
            className="w-full py-2 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Load NTRS Table 1 Open-Loop Baseline</div>
            <div className="text-[10px] font-normal text-sky-100">
              0.84 O₂ • 0.62 Food • 3.52 H₂O • 1.00 CO₂ kg/CM-d
            </div>
          </button>
          <button
            type="button"
            onClick={() => initResourcesPreset('regenerative_study')}
            className="w-full py-2 px-2.5 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[11px] font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Load Regenerative ECLSS Study</div>
            <div className="text-[10px] font-normal text-[var(--text-secondary)]">
              Explicit O₂ electrolysis, CO₂ removal &amp; H₂O recovery caps
            </div>
          </button>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] space-y-1">
          <div className="font-semibold text-[var(--text-secondary)]">Reference Basis</div>
          <p>{NON_CERTIFICATION_NOTICE}</p>
        </div>
      </div>
    );
  }

  const subsystemList = [
    resReport.subsystems.oxygen,
    resReport.subsystems.potableWater,
    resReport.subsystems.dryFood,
    resReport.subsystems.co2Removal,
  ];

  return (
    <div className="divide-y divide-[var(--border-subtle)] text-xs">
      {/* Status Summary */}
      <div className="p-2.5 space-y-2">
        <div className={`p-2 rounded-lg border ${style.bg} ${style.border} space-y-1`}>
          <div className="flex items-center justify-between gap-1">
            <span className={`text-[11px] font-semibold ${style.text}`}>{style.label}</span>
            <span className="font-mono-telemetry text-[11px] font-semibold text-[var(--text-primary)]">
              {resReport.modeledSupportedDays}d / {resReport.missionDays}d
            </span>
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] flex items-center justify-between">
            <span>Limiting: {resReport.limitingSubsystem}</span>
            <span className="font-mono-telemetry">
              Reserves: {resReport.reservesMet ? 'Met' : 'Short'}
            </span>
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] flex items-center justify-between font-mono-telemetry">
            <span>Carried Mass: {resReport.carriedConsumablesMassKg.toFixed(1)} kg</span>
            <span>Power: {resReport.powerDemandKw.toFixed(2)}/{resReport.availableEclssPowerKw.toFixed(2)} kW</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => initResourcesPreset('open_loop_table1')}
            className="flex-1 py-1 px-1.5 rounded border border-[var(--border-subtle)] bg-white hover:bg-[var(--surface-hover)] text-[10px] font-medium cursor-pointer"
          >
            Open-Loop
          </button>
          <button
            type="button"
            onClick={() => initResourcesPreset('regenerative_study')}
            className="flex-1 py-1 px-1.5 rounded border border-[var(--border-subtle)] bg-white hover:bg-[var(--surface-hover)] text-[10px] font-medium cursor-pointer"
          >
            Regen Study
          </button>
          <button
            type="button"
            onClick={clearResourcesConfig}
            title="Clear assessment (revert to unassessed)"
            className="p-1 rounded border border-[var(--border-subtle)] bg-white hover:text-rose-700 text-[var(--text-muted)] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Subsystem Demand / Capacity / Ending Inventory Matrix */}
      <div className="p-2.5 space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--text-primary)]">
          Endurance &amp; Throughput Balance
        </div>
        <div className="space-y-1">
          {subsystemList.map((s) => {
            const ok = s.shortfallKg <= 0.001 && s.capacityDeficitKgPerDay <= 0.001 && s.reserveMet;
            return (
              <div
                key={s.subsystem}
                className="p-1.5 rounded border border-[var(--border-subtle)] bg-white space-y-0.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-primary)] flex items-center gap-1">
                    {ok ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                    )}
                    {s.label}
                  </span>
                  <span className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                    {s.supportedDays}d
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 text-[9.5px] font-mono-telemetry text-[var(--text-muted)]">
                  <span>Dem {s.dailyGrossDemandKg.toFixed(1)}/d</span>
                  <span>Tot {s.missionTotalDemandKg.toFixed(1)}kg</span>
                  <span>
                    {s.subsystem === 'co2_removal'
                      ? `Cap ${s.effectiveCapacityKgPerDay.toFixed(1)}/d`
                      : `End ${s.endingInventoryKg.toFixed(1)}kg`}
                  </span>
                </div>
                {s.shortfallKg > 0 && (
                  <div className="text-[10px] font-mono-telemetry text-rose-700">
                    Shortfall: {s.shortfallKg.toFixed(1)} kg
                    {s.depletionDay ? ` (depletes Day ${s.depletionDay})` : ''}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {(resReport.o2WaterFeedTotalKg > 0 || resReport.recoveredWaterTotalKg > 0) && (
          <div className="text-[10px] font-mono-telemetry text-sky-800 bg-sky-50 border border-sky-200 rounded px-2 py-1 space-y-0.5">
            <div>O₂ Electrolysis H₂O feed: {resReport.o2WaterFeedTotalKg.toFixed(1)} kg</div>
            <div>Wastewater recovered: {resReport.recoveredWaterTotalKg.toFixed(1)} kg</div>
          </div>
        )}
      </div>

      {/* Collapsible Input Sections */}
      {/* 1. Study Assumptions */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'rates' ? 'inventory' : 'rates')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>1. Crew Rates (Editable Study Baselines)</span>
          {sectionOpen === 'rates' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'rates' && (
          <div className="px-2.5 pb-2.5 space-y-1.5">
            <p className="text-[10px] text-[var(--text-muted)] leading-snug">
              Editable NTRS 20160005782 Table 1 baseline assumptions (kg/CM-d). Packaging, cabin
              leakage, and reserves are separate.
            </p>
            <NumField
              id="res-o2-rate"
              label="O₂ Metabolic"
              value={cfg.o2KgPerCmDay}
              unit="kg/CM-d"
              step={0.01}
              onChange={(v) => updateField({ o2KgPerCmDay: v })}
            />
            <NumField
              id="res-food-rate"
              label="Dry Food Solids"
              value={cfg.dryFoodKgPerCmDay}
              unit="kg/CM-d"
              step={0.01}
              onChange={(v) => updateField({ dryFoodKgPerCmDay: v })}
            />
            <NumField
              id="res-drink-rate"
              label="Drink & Food H₂O"
              value={cfg.drinkingFoodWaterKgPerCmDay}
              unit="kg/CM-d"
              step={0.01}
              onChange={(v) => updateField({ drinkingFoodWaterKgPerCmDay: v })}
            />
            <NumField
              id="res-hyg-rate"
              label="Hygiene & Flush H₂O"
              value={cfg.hygieneFlushWaterKgPerCmDay}
              unit="kg/CM-d"
              step={0.05}
              onChange={(v) => updateField({ hygieneFlushWaterKgPerCmDay: v })}
            />
            <NumField
              id="res-co2-rate"
              label="CO₂ Generated"
              value={cfg.co2KgPerCmDay}
              unit="kg/CM-d"
              step={0.01}
              onChange={(v) => updateField({ co2KgPerCmDay: v })}
            />
            <div className="flex gap-1 pt-1">
              <button
                type="button"
                onClick={() => updateField({ ...NTRS_20160005782_TABLE1_RATES })}
                className="flex-1 py-1 rounded border border-[var(--border-subtle)] bg-white text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Reset Table 1
              </button>
              <button
                type="button"
                onClick={() =>
                  updateField({
                    hygieneFlushWaterKgPerCmDay: NTRS_TABLE1_MINIMAL_HYGIENE_FLUSH_KG_CM_D,
                  })
                }
                className="flex-1 py-1 rounded border border-[var(--border-subtle)] bg-white text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                +1.79 Hygiene
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. Stored Inventories & Reserves */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'inventory' ? 'equipment' : 'inventory')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>2. Stored Inventories &amp; Reserves</span>
          {sectionOpen === 'inventory' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'inventory' && (
          <div className="px-2.5 pb-2.5 space-y-1.5">
            <NumField
              id="res-stored-o2"
              label="Stored Oxygen"
              value={cfg.storedOxygenKg}
              unit="kg"
              step={5}
              onChange={(v) => updateField({ storedOxygenKg: v })}
            />
            <NumField
              id="res-stored-water"
              label="Stored Potable H₂O"
              value={cfg.storedPotableWaterKg}
              unit="kg"
              step={10}
              onChange={(v) => updateField({ storedPotableWaterKg: v })}
            />
            <NumField
              id="res-stored-food"
              label="Stored Dry Food"
              value={cfg.storedDryFoodKg}
              unit="kg"
              step={5}
              onChange={(v) => updateField({ storedDryFoodKg: v })}
            />
            <NumField
              id="res-reserve-days"
              label="Emergency Reserve"
              value={cfg.emergencyReserveDays}
              unit="days"
              max={180}
              step={1}
              onChange={(v) => updateField({ emergencyReserveDays: v })}
            />
            <NumField
              id="res-outage-days"
              label="ECLSS Outage Days"
              value={cfg.plannedOutageDays}
              unit="days"
              max={mission.durationDays}
              step={1}
              onChange={(v) => updateField({ plannedOutageDays: v })}
            />
          </div>
        )}
      </div>

      {/* 3. Hardware Capacities & Power */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'equipment' ? 'resupply' : 'equipment')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span className="flex items-center gap-1">
            <Zap className="w-3 h-3 text-amber-600" />
            3. ECLSS Capacities &amp; Power
          </span>
          {sectionOpen === 'equipment' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'equipment' && (
          <div className="px-2.5 pb-2.5 space-y-1.5">
            <NumField
              id="res-eclss-power"
              label="Available ECLSS Power"
              value={cfg.availableEclssPowerKw}
              unit="kW"
              max={100}
              step={0.1}
              onChange={(v) => updateField({ availableEclssPowerKw: v })}
            />
            <NumField
              id="res-co2-cap"
              label="CO₂ Scrubber Cap"
              value={cfg.co2RemovalCapacityKgPerDay}
              unit="kg/d"
              step={0.5}
              onChange={(v) => updateField({ co2RemovalCapacityKgPerDay: v })}
            />
            <NumField
              id="res-co2-avail"
              label="CO₂ Scrubber Avail"
              value={cfg.co2RemovalAvailability}
              unit="0..1"
              max={1}
              step={0.05}
              onChange={(v) => updateField({ co2RemovalAvailability: v })}
            />
            <NumField
              id="res-o2gen-cap"
              label="O₂ Electrolysis Cap"
              value={cfg.o2GenerationCapacityKgPerDay}
              unit="kg/d"
              step={0.5}
              onChange={(v) => updateField({ o2GenerationCapacityKgPerDay: v })}
            />
            <NumField
              id="res-o2gen-avail"
              label="O₂ Gen Availability"
              value={cfg.o2GenerationAvailability}
              unit="0..1"
              max={1}
              step={0.05}
              onChange={(v) => updateField({ o2GenerationAvailability: v })}
            />
            <NumField
              id="res-ww-collect"
              label="Wastewater Collected"
              value={cfg.wastewaterCollectionFraction}
              unit="0..1"
              max={1}
              step={0.02}
              onChange={(v) => updateField({ wastewaterCollectionFraction: v })}
            />
            <NumField
              id="res-wrs-eff"
              label="H₂O Recovery Eff (≤0.98)"
              value={cfg.waterRecoveryEfficiency}
              unit="0..0.98"
              max={0.98}
              step={0.02}
              onChange={(v) => updateField({ waterRecoveryEfficiency: v })}
            />
            <NumField
              id="res-wrs-cap"
              label="H₂O Processor Cap"
              value={cfg.waterProcessingCapacityKgPerDay}
              unit="kg/d"
              step={1}
              onChange={(v) => updateField({ waterProcessingCapacityKgPerDay: v })}
            />
            <NumField
              id="res-wrs-power"
              label="H₂O Processor Power"
              value={cfg.waterProcessingPowerKw}
              unit="kW"
              max={50}
              step={0.1}
              onChange={(v) => updateField({ waterProcessingPowerKw: v })}
            />
          </div>
        )}
      </div>

      {/* 4. Scheduled Resupply */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'resupply' ? 'sources' : 'resupply')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>4. Scheduled Resupply ({cfg.resupplyEvents.length})</span>
          {sectionOpen === 'resupply' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'resupply' && (
          <div className="px-2.5 pb-2.5 space-y-2">
            {cfg.resupplyEvents.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-white text-[10px]"
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    Day {ev.day}: {ev.label}
                  </div>
                  <div className="font-mono-telemetry text-[var(--text-muted)]">
                    +{ev.oxygenKg} O₂ • +{ev.potableWaterKg} H₂O • +{ev.dryFoodKg} Food
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Remove resupply ${ev.label}`}
                  onClick={() => removeResupplyEvent(ev.id)}
                  className="p-1 text-[var(--text-muted)] hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
            <div className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 space-y-1.5">
              <div className="grid grid-cols-2 gap-1">
                <input
                  aria-label="Resupply Day"
                  type="number"
                  min={1}
                  max={mission.durationDays}
                  value={resupplyDay}
                  onChange={(e) => setResupplyDay(Math.max(1, Number(e.target.value) || 1))}
                  className="px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white text-[11px] font-mono-telemetry"
                  placeholder="Day"
                />
                <input
                  aria-label="Resupply Label"
                  type="text"
                  value={resupplyLabel}
                  onChange={(e) => setResupplyLabel(e.target.value)}
                  className="px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white text-[11px]"
                  placeholder="Label"
                />
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10px]">
                <input
                  aria-label="Resupply O2 kg"
                  type="number"
                  min={0}
                  value={resupplyO2}
                  onChange={(e) => setResupplyO2(Math.max(0, Number(e.target.value) || 0))}
                  className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white font-mono-telemetry"
                  title="O2 kg"
                />
                <input
                  aria-label="Resupply Water kg"
                  type="number"
                  min={0}
                  value={resupplyWater}
                  onChange={(e) => setResupplyWater(Math.max(0, Number(e.target.value) || 0))}
                  className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white font-mono-telemetry"
                  title="Potable H2O kg"
                />
                <input
                  aria-label="Resupply Food kg"
                  type="number"
                  min={0}
                  value={resupplyFood}
                  onChange={(e) => setResupplyFood(Math.max(0, Number(e.target.value) || 0))}
                  className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white font-mono-telemetry"
                  title="Dry Food kg"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  addResupplyEvent({
                    day: resupplyDay,
                    label: resupplyLabel.trim() || 'Resupply',
                    oxygenKg: resupplyO2,
                    potableWaterKg: resupplyWater,
                    dryFoodKg: resupplyFood,
                  })
                }
                className="w-full py-1 rounded bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Resupply
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Warnings & Unmodeled Dependencies */}
      {resReport.warnings.length > 0 && (
        <div className="p-2.5 space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-primary)]">
            Capacity &amp; Shortfall Warnings
          </div>
          {resReport.warnings.map((w) => (
            <div
              key={w.id}
              className={`p-1.5 rounded border text-[10px] leading-snug ${
                w.severity === 'CRITICAL'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : w.severity === 'WARNING'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <div className="font-semibold">{w.title}</div>
              <div>{w.detail}</div>
            </div>
          ))}
        </div>
      )}

      {/* Sources, Unmodeled Dependencies & Limitations */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'sources' ? 'rates' : 'sources')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span className="flex items-center gap-1">
            <BookOpen className="w-3 h-3 text-sky-700" />
            Assumptions &amp; NASA/ISRO Sources
          </span>
          {sectionOpen === 'sources' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'sources' && (
          <div className="px-2.5 pb-3 space-y-2 text-[10px] text-[var(--text-secondary)]">
            <div className="space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">Unmodeled Dependencies</div>
              <ul className="list-disc pl-3.5 space-y-0.5">
                {resReport.unmodeledDependencies.map((u, i) => (
                  <li key={i}>{u}</li>
                ))}
              </ul>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">Engineering References</div>
              {ENGINEERING_REFERENCES.map((ref) => (
                <div key={ref.id} className="p-1.5 rounded border border-[var(--border-subtle)] bg-white space-y-0.5">
                  <div className="flex items-start justify-between gap-1 font-medium text-[var(--text-primary)]">
                    <span>{ref.title}</span>
                    <a
                      href={ref.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-600 hover:text-sky-800 shrink-0"
                      title="Open official reference"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <div className="text-[9.5px] text-[var(--text-muted)]">
                    {ref.organization} ({ref.kind.replace(/_/g, ' ')}) • {ref.context}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[9.5px] text-[var(--text-muted)] leading-snug">
              {NON_CERTIFICATION_NOTICE}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
