import React, { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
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

export const MissionResourcesPanel: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const {
    mission,
    report,
    initResourcesPreset,
    updateResources,
    clearResourcesConfig,
    addResupplyEvent,
    removeResupplyEvent,
  } = useHabitatStore();

  const [sectionOpen, setSectionOpen] = useState<'rates' | 'inventory' | 'equipment' | 'resupply' | 'sources' | null>(null);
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

  const backButton = (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-white px-2 py-1.5 font-semibold hover:bg-sky-50 focus-visible:outline-sky-600"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      Back
    </button>
  );

  if (!cfg || !cfg.configured) {
    return (
      <div className="p-3 space-y-3 text-xs">
        {backButton}
        <div className={`p-2.5 rounded-lg border ${style.bg} ${style.border} space-y-1.5`}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              Resource Adequacy
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-slate-300 text-slate-700">
              Not Assessed
            </span>
          </div>
          <p className="text-xs text-slate-700">Configure inventories and equipment to assess life support separately from the layout score.</p>
          <dl className="grid grid-cols-2 gap-1 text-[11px] text-slate-600">
            <dt>Oxygen</dt><dd>Not assessed</dd>
            <dt>Water</dt><dd>Not assessed</dd>
            <dt>Food</dt><dd>Not assessed</dd>
            <dt>CO₂ removal</dt><dd>Not assessed</dd>
            <dt>Supported duration</dt><dd>Not assessed</dd>
            <dt>Reserves</dt><dd>Not assessed</dd>
          </dl>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-primary)]">
            Example resource presets ({mission.crewSize} crew × {mission.durationDays}d)
          </div>
          <button
            type="button"
            onClick={() => initResourcesPreset('open_loop_table1')}
            className="w-full py-2 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Load open-loop example</div>
            <div className="text-[10px] font-normal text-sky-100">
              0.84 O₂ • 0.62 Food • 3.52 H₂O • 1.00 CO₂ kg/CM-d
            </div>
          </button>
          <button
            type="button"
            onClick={() => initResourcesPreset('regenerative_study')}
            className="w-full py-2 px-2.5 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[11px] font-semibold text-left transition-colors cursor-pointer"
          >
            <div>Load regenerative example</div>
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
      <div className="p-2.5">{backButton}</div>
      {/* Status Summary */}
      <div className="p-2.5 space-y-2">
        <div className={`p-2 rounded-lg border ${style.bg} ${style.border} space-y-1`}>
          <div className="flex items-center justify-between gap-1">
            <span className={`text-[11px] font-semibold ${style.text}`}>{style.label}</span>
            <span className="font-mono-telemetry text-[11px] font-semibold text-[var(--text-primary)]">
              {resReport.assessed ? `${resReport.modeledSupportedDays} of ${resReport.missionDays} days` : 'Not assessed'}
            </span>
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] flex items-center justify-between">
            <span>Limiting: {resReport.limitingSubsystem}</span>
            <span className="font-mono-telemetry">
              Reserves: {resReport.assessed ? (resReport.reservesMet ? 'Met' : 'Short') : 'Not assessed'}
            </span>
          </div>
        </div>

        <dl className="divide-y divide-slate-100 rounded-md border border-slate-200 px-2" aria-label="Resource summary">
          {subsystemList.map((resource, index) => (
            <div key={resource.subsystem} className="flex items-baseline justify-between gap-2 py-1.5">
              <dt>{['Oxygen', 'Water', 'Food', 'CO₂ removal'][index]}</dt>
              <dd className={resource.supportedDays < resReport.missionDays ? 'font-semibold text-rose-800' : 'text-slate-700'}>
                {resReport.assessed ? `${resource.supportedDays} / ${resReport.missionDays} days` : 'Not assessed'}
              </dd>
            </div>
          ))}
        </dl>

        <details className="rounded-md border border-slate-200 p-2">
          <summary className="cursor-pointer font-semibold">Example presets and reset</summary>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => initResourcesPreset('open_loop_table1')} className="rounded border border-slate-200 bg-white px-2 py-1">Open-loop example</button>
            <button type="button" onClick={() => initResourcesPreset('regenerative_study')} className="rounded border border-slate-200 bg-white px-2 py-1">Regenerative example</button>
            <button type="button" onClick={clearResourcesConfig} className="rounded border border-slate-200 bg-white px-2 py-1">Clear assessment</button>
          </div>
        </details>
      </div>

      {/* Subsystem Demand / Capacity / Ending Inventory Matrix */}
      <details className="space-y-2 p-2.5">
        <summary className="cursor-pointer font-semibold">Endurance and throughput details</summary>
        <p className="text-slate-600">Carried mass {resReport.carriedConsumablesMassKg.toFixed(1)} kg · Power {resReport.powerDemandKw.toFixed(2)} / {resReport.availableEclssPowerKw.toFixed(2)} kW</p>
        <div className="space-y-2">
          {subsystemList.map((s) => {
            const isCo2 = s.subsystem === 'co2_removal';
            const deficit = s.shortfallKg > 0.001 || (isCo2 && s.capacityDeficitKgPerDay > 0.001) ||
              s.supportedDays < mission.durationDays;
            const tone = deficit ? 'red' : s.reserveMet ? 'green' : 'amber';
            const colors = {
              red: { badge: 'bg-rose-100 text-rose-900', bar: 'bg-rose-500', status: 'Shortfall' },
              amber: { badge: 'bg-amber-100 text-amber-950', bar: 'bg-amber-500', status: 'Reserve below target' },
              green: { badge: 'bg-emerald-100 text-emerald-900', bar: 'bg-emerald-500', status: 'On target' },
            }[tone];
            const missionNeedKg = s.missionTotalDemandKg +
              (s.subsystem === 'potable_water' ? resReport.o2WaterFeedTotalKg : 0);
            const metrics = [
              ['Daily Demand', `${s.dailyGrossDemandKg.toFixed(2)} kg/d`],
              ['Total Mission Need', `${missionNeedKg.toFixed(1)} kg`],
              isCo2
                ? ['Capacity', `${s.effectiveCapacityKgPerDay.toFixed(2)} kg/d`]
                : ['End Reserve', `${s.endingInventoryKg.toFixed(1)} kg`],
            ];
            const coverage = isCo2 && s.dailyGrossDemandKg > 0
              ? s.effectiveCapacityKgPerDay / s.dailyGrossDemandKg
              : s.supportedDays / mission.durationDays;
            const percent = Math.max(0, Math.min(100, Math.round(100 * coverage)));
            return (
              <article key={s.subsystem} className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs">
                <h3 className="text-xs font-semibold text-slate-900">
                  {s.subsystem === 'oxygen' ? 'Oxygen (O₂)' : isCo2 ? 'CO₂ Removal' : s.label}
                </h3>
                <div className={`inline-flex flex-wrap items-center gap-x-1.5 rounded px-1.5 py-1 text-[10px] font-semibold ${colors.badge}`}>
                  <span>Endurance {s.supportedDays}d / {mission.durationDays}d target</span>
                  <span>· {colors.status}</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${s.label} ${isCo2 ? 'throughput' : 'mission endurance'}`}
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                >
                  <div className={`h-full rounded-full ${colors.bar}`} style={{ width: `${percent}%` }} />
                </div>
                <dl className="grid grid-cols-3 gap-1">
                  {metrics.map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-md bg-slate-50 px-1 py-1 text-center">
                      <dt className="text-[9px] leading-tight text-slate-600">{label}</dt>
                      <dd className="mt-1 break-words font-mono-telemetry text-[10px] font-semibold text-slate-900">{value}</dd>
                    </div>
                  ))}
                </dl>
                {s.shortfallKg > 0 && (
                  <p className="text-[10px] text-rose-800">
                    {s.shortfallKg.toFixed(1)} kg shortfall{s.depletionDay ? ` · Day ${s.depletionDay}` : ''}
                  </p>
                )}
              </article>
            );
          })}
        </div>
        {(resReport.o2WaterFeedTotalKg > 0 || resReport.recoveredWaterTotalKg > 0) && (
          <div className="text-[10px] font-mono-telemetry text-sky-800 bg-sky-50 border border-sky-200 rounded px-2 py-1 space-y-0.5">
            <div>O₂ Electrolysis H₂O feed: {resReport.o2WaterFeedTotalKg.toFixed(1)} kg</div>
            <div>Wastewater recovered: {resReport.recoveredWaterTotalKg.toFixed(1)} kg</div>
          </div>
        )}
      </details>

      {/* Collapsible Input Sections */}
      {/* 1. Study Assumptions */}
      <div>
        <button
          type="button"
          onClick={() => setSectionOpen(sectionOpen === 'rates' ? null : 'rates')}
          aria-expanded={sectionOpen === 'rates'}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Crew demand rates</span>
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
          onClick={() => setSectionOpen(sectionOpen === 'inventory' ? null : 'inventory')}
          aria-expanded={sectionOpen === 'inventory'}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Inventory and reserves</span>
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
          onClick={() => setSectionOpen(sectionOpen === 'equipment' ? null : 'equipment')}
          aria-expanded={sectionOpen === 'equipment'}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span className="flex items-center gap-1">
            <Zap className="w-3 h-3 text-amber-600" />
            ECLSS capacities, recycling &amp; power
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
          onClick={() => setSectionOpen(sectionOpen === 'resupply' ? null : 'resupply')}
          aria-expanded={sectionOpen === 'resupply'}
          className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <span>Scheduled resupply ({cfg.resupplyEvents.length})</span>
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
          onClick={() => setSectionOpen(sectionOpen === 'sources' ? null : 'sources')}
          aria-expanded={sectionOpen === 'sources'}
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
