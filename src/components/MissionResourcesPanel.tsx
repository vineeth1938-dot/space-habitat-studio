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
    <label htmlFor={id} className="min-w-0 text-[var(--text-secondary)] leading-snug">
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
        className="w-20 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
      />
      <span className="text-[10px] font-mono-telemetry text-[var(--text-muted)] w-11 text-left">
        {unit}
      </span>
    </div>
  </div>
);

export const MissionResourcesPanel: React.FC<{ onEditMission: () => void }> = ({ onEditMission }) => {
  const {
    mission,
    report,
    initResourcesPreset,
    updateResources,
    clearResourcesConfig,
    addResupplyEvent,
    removeResupplyEvent,
  } = useHabitatStore();

  const [sectionOpen, setSectionOpen] = useState<'rates' | 'inventory' | 'equipment' | 'resupply' | 'sources' | null>('inventory');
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

  const missionHeader = (
    <header className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">Resource adequacy</h2>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          Can your supplies and life-support systems sustain the crew for this mission?
        </p>
      </div>
      <div className="flex items-center justify-between gap-2 border-y border-[var(--border-subtle)] py-2">
        <span className="text-xs font-medium text-[var(--text-primary)]">
          {mission.crewSize} crew <span className="text-[var(--text-muted)]">·</span> {mission.durationDays} days
        </span>
        <button type="button" onClick={onEditMission} className="text-xs font-medium text-sky-700 underline underline-offset-2 hover:text-sky-900 cursor-pointer">
          Edit mission
        </button>
      </div>
    </header>
  );

  if (!cfg || !cfg.configured) {
    return (
      <section aria-label="Mission resources" className="p-3 space-y-4 text-xs">
        {missionHeader}
        <div className="space-y-1.5" role="status">
          <div className="flex items-center gap-1.5 font-semibold text-slate-700">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
            Not assessed
          </div>
          <p className="text-[var(--text-secondary)] leading-relaxed">
            No supplies or equipment have been configured. Choose an example to start, then enter your planned quantities.
          </p>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => initResourcesPreset('open_loop_table1')}
            className="w-full py-3 px-3 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Start with stored supplies</div>
            <div className="mt-1 text-[11px] leading-relaxed font-normal text-sky-50">
              Open-loop example. No oxygen generation or water recycling.
            </div>
          </button>
          <button
            type="button"
            onClick={() => initResourcesPreset('regenerative_study')}
            className="w-full py-3 px-3 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Explore recycling systems</div>
            <div className="mt-1 text-[11px] leading-relaxed font-normal text-[var(--text-secondary)]">
              Example oxygen generation, water recovery and CO₂ removal, with power limits.
            </div>
          </button>
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            Examples include assumed supplies and equipment sized for this mission. Review them before relying on the result.
          </p>
        </div>

        <details className="border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
          <summary className="font-medium text-[var(--text-secondary)] cursor-pointer">Assumptions &amp; limits</summary>
          <div className="mt-2 space-y-2 leading-relaxed">
            <p>NASA NTRS 20160005782, Table 1: per crew member per day, 0.84 kg oxygen, 0.62 kg dry food, 3.52 kg drinking/food water and 1.00 kg CO₂ to remove. Hygiene water is separate.</p>
            <p>The layout score evaluates geometry. An ECLSS &amp; Water room alone does not supply oxygen, remove CO₂ or recycle water.</p>
            <p>Mass currently uses a 4.2 kg per crew member per day allowance. Configuring resources replaces this allowance without double-counting.</p>
            <p>{NON_CERTIFICATION_NOTICE}</p>
          </div>
        </details>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">Design study only. Modeled adequacy is not flight certification.</p>
      </section>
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
      <div className="p-3 space-y-2">
        {missionHeader}
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Review the loaded supplies, reserves and equipment below. Example values are assumptions, not verified hardware.
        </p>
      </div>
      {/* Status Summary */}
      <div className="p-2.5 space-y-2">
        <div className={`p-2 rounded-lg border ${style.bg} ${style.border} space-y-1`}>
          <div className="flex flex-wrap items-center justify-between gap-1" role="status">
            <span className={`text-[11px] font-semibold ${style.text}`}>{style.label}</span>
            <span className="font-mono-telemetry text-[11px] font-semibold text-[var(--text-primary)]">
              {resReport.modeledSupportedDays} / {resReport.missionDays} days
            </span>
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-1">
            <span>Limited by: {resReport.limitingSubsystem}</span>
            <span className="font-mono-telemetry">
              Reserves: {resReport.reservesMet ? 'Met' : 'Short'}
            </span>
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-1 font-mono-telemetry">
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
            aria-label="Clear resource assessment"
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
          Supplies &amp; system capacity
        </div>
        <div className="space-y-1">
          {subsystemList.map((s) => {
            // Stored supplies can cover demand without onboard generation.
            const ok = s.shortfallKg <= 0.001 && s.reserveMet;
            return (
              <div
                key={s.subsystem}
                role="group"
                aria-label={`${s.label}: ${ok ? 'mission demand and reserves met' : 'demand or reserve shortfall'}`}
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
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] font-mono-telemetry text-[var(--text-muted)]">
                  <span>Daily {s.dailyGrossDemandKg.toFixed(1)}kg</span>
                  <span>Total {s.missionTotalDemandKg.toFixed(1)}kg</span>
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
          aria-expanded={sectionOpen === 'rates'}
          aria-controls="resource-section-rates"
          onClick={() => setSectionOpen(sectionOpen === 'rates' ? null : 'rates')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Crew demand rates</span>
          {sectionOpen === 'rates' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'rates' && (
          <div id="resource-section-rates" className="px-2.5 pb-2.5 space-y-1.5">
            <p className="text-[10px] text-[var(--text-muted)] leading-snug">
              NASA NTRS Table 1 assumptions. kg/CM-d means kilograms per crew member per day. Packaging, cabin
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
          aria-expanded={sectionOpen === 'inventory'}
          aria-controls="resource-section-inventory"
          onClick={() => setSectionOpen(sectionOpen === 'inventory' ? null : 'inventory')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Stored supplies &amp; reserves</span>
          {sectionOpen === 'inventory' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'inventory' && (
          <div id="resource-section-inventory" className="px-2.5 pb-2.5 space-y-1.5">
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
          aria-expanded={sectionOpen === 'equipment'}
          aria-controls="resource-section-equipment"
          onClick={() => setSectionOpen(sectionOpen === 'equipment' ? null : 'equipment')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span className="min-w-0 flex items-center gap-1">
            <Zap className="w-3 h-3 text-amber-600" />
            Life-support equipment &amp; power
          </span>
          {sectionOpen === 'equipment' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'equipment' && (
          <div id="resource-section-equipment" className="px-2.5 pb-2.5 space-y-1.5">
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

      {/* Scheduled resupply */}
      <div>
        <button
          type="button"
          aria-expanded={sectionOpen === 'resupply'}
          aria-controls="resource-section-resupply"
          onClick={() => setSectionOpen(sectionOpen === 'resupply' ? null : 'resupply')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Scheduled resupply ({cfg.resupplyEvents.length})</span>
          {sectionOpen === 'resupply' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'resupply' && (
          <div id="resource-section-resupply" className="px-2.5 pb-2.5 space-y-2">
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
          aria-expanded={sectionOpen === 'sources'}
          aria-controls="resource-section-sources"
          onClick={() => setSectionOpen(sectionOpen === 'sources' ? null : 'sources')}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span className="flex items-center gap-1">
            <BookOpen className="w-3 h-3 text-sky-700" />
            Assumptions &amp; NASA/ISRO Sources
          </span>
          {sectionOpen === 'sources' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {sectionOpen === 'sources' && (
          <div id="resource-section-sources" className="px-2.5 pb-3 space-y-2 text-[10px] text-[var(--text-secondary)]">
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
