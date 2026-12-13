import { StudioModal } from './StudioModal';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Coins,
  Layers,
  Rocket,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getCompatibleHullMaterials,
  getCompatibleShieldingMaterials,
  INTERIOR_MATERIALS,
  LAUNCH_PROVIDERS,
} from '../data/materialCatalog';
import {
  BudgetDesignAlternative,
  BudgetDesignPriority,
  synthesizeHabitatForBudget,
} from '../engine/budgetSynthesizer';
import { useHabitatStore } from '../store/habitatStore';
import {
  FootprintPresetId,
  GravityRegime,
  HullMaterialId,
  InteriorMaterialId,
  LaunchProviderId,
  ShieldingMaterialId,
} from '../types/habitat';

const BUDGET_QUICK_PRESETS = [75, 250, 500, 1200];

const FOOTPRINT_CHOICES: Array<{ id: 'auto' | FootprintPresetId; label: string }> = [
  { id: 'auto', label: 'Auto (Optimal)' },
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'rounded_rectangle', label: 'Rounded Rect' },
  { id: 'circle', label: 'Circle / Dome' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'regular_polygon', label: 'Octagon' },
  { id: 'l_shape', label: 'L-Shape' },
  { id: 't_shape', label: 'T-Shape' },
];

export const BudgetBuilderModal: React.FC = () => {
  const { budgetModalOpen, setBudgetModalOpen, mission, applyBudgetDesign } = useHabitatStore();

  const [targetBudgetM, setTargetBudgetM] = useState(350);
  const [budgetInput, setBudgetInput] = useState('350');
  const [sliderDraftM, setSliderDraftM] = useState<number>(350);
  const [crewSize, setCrewSize] = useState<number>(mission.crewSize || 6);
  const [durationDays, setDurationDays] = useState<number>(mission.durationDays || 180);
  const [gravity, setGravity] = useState<GravityRegime>(mission.gravity || '3/8g');
  const [launchProvider, setLaunchProvider] = useState<LaunchProviderId>('super_heavy_reusable');
  const [customRateUsdKg, setCustomRateUsdKg] = useState<number>(5000);
  const [footprintPreference, setFootprintPreference] = useState<'auto' | FootprintPresetId>('auto');
  const [priority, setPriority] = useState<BudgetDesignPriority>('balanced');
  const [hullMaterial, setHullMaterial] = useState<HullMaterialId | 'auto'>('auto');
  const [interiorMaterial, setInteriorMaterial] = useState<InteriorMaterialId | 'auto'>('auto');
  const [shieldingMaterial, setShieldingMaterial] = useState<ShieldingMaterialId | 'auto'>('auto');
  const [reserveDays, setReserveDays] = useState<number>(5);
  const [selectedAltIdx, setSelectedAltIdx] = useState<number>(0);

  const [applyFailure, setApplyFailure] = useState<{ option: BudgetDesignAlternative; message: string } | null>(null);

  const enteredBudget = Number(budgetInput);
  const validBudget = budgetInput !== '' && Number.isFinite(enteredBudget) && enteredBudget >= 0;

  useEffect(() => {
    if (!validBudget || sliderDraftM === targetBudgetM) return;
    const timer = window.setTimeout(() => {
      setTargetBudgetM(sliderDraftM);
      setSelectedAltIdx(0);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sliderDraftM, targetBudgetM, validBudget]);

  const commitSliderDraft = () => {
    if (sliderDraftM !== targetBudgetM) {
      setTargetBudgetM(sliderDraftM);
      setSelectedAltIdx(0);
    }
  };

  const compatibleHulls = useMemo(() => getCompatibleHullMaterials(gravity), [gravity]);
  const compatibleShields = useMemo(() => getCompatibleShieldingMaterials(gravity), [gravity]);

  const result = useMemo(() => {
    if (!budgetModalOpen) return null;
    return synthesizeHabitatForBudget({
      targetBudgetM,
      crewSize,
      durationDays,
      gravity,
      launchProvider,
      customLaunchCostPerKgUsd: launchProvider === 'custom' ? customRateUsdKg : undefined,
      footprintPreference,
      priority,
      hullMaterial,
      interiorMaterial,
      shieldingMaterial,
      reserveDays,
    });
  }, [
    budgetModalOpen,
    targetBudgetM,
    crewSize,
    durationDays,
    gravity,
    launchProvider,
    customRateUsdKg,
    footprintPreference,
    priority,
    hullMaterial,
    interiorMaterial,
    shieldingMaterial,
    reserveDays,
  ]);

  useEffect(() => {
    if (!budgetModalOpen) setApplyFailure(null);
  }, [budgetModalOpen]);

  if (!budgetModalOpen || !result) return null;

  const activeAlt: BudgetDesignAlternative =
    result.alternatives[selectedAltIdx] ?? result.recommended;
  const cost = activeAlt.costBreakdown;
  const activeMaterials = activeAlt.mission.materials;

  const handleApply = () => {
    if (!validBudget || !result.feasibleWithinBudget || !activeAlt.withinBudget || sliderDraftM !== targetBudgetM) return;
    const applied = applyBudgetDesign(
      activeAlt.mission,
      activeAlt.zones,
      `Budget design — ${activeAlt.title}`
    );
    if (!applied.ok) setApplyFailure({ option: activeAlt, message: applied.error });
  };

  return (
    <StudioModal label="Budget & Materials Full-Habitat Synthesizer" onDismiss={() => setBudgetModalOpen(false)}>
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-white border border-[var(--border-subtle)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3 bg-[var(--surface-elevated)]/85 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Coins className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                Budget &amp; Materials Full-Habitat Synthesizer
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                Generate hull geometry, structural &amp; shielding materials, launch vehicle,
                life-support supplies, and optimized rooms for a target USD budget
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Budget Builder"
            onClick={() => setBudgetModalOpen(false)}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two-Column Interactive Synthesizer */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-subtle)] text-xs">
          {/* Left Column: Mission & Budget Inputs */}
          <div className="lg:col-span-5 p-4 space-y-3.5 bg-[var(--surface-elevated)]/35 overflow-y-auto">
            {/* Target Budget */}
            <div className="p-3 rounded-xl bg-white border border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="budget-target-m" className="font-semibold text-[var(--text-primary)]">
                  Target Program Budget
                </label>
                <div className="flex items-center gap-1">
                  <span className="font-mono-telemetry text-[var(--text-muted)]">$</span>
                  <input
                    id="budget-target-m"
                    type="number"
                    min={0}
                    step="any"
                    value={budgetInput}
                    aria-invalid={!validBudget}
                    onChange={(e) => {
                      const value = e.target.value;
                      setBudgetInput(value);
                      const amount = Number(value);
                      if (value !== '' && Number.isFinite(amount) && amount >= 0) {
                        setSliderDraftM(amount);
                      }
                    }}
                    className="w-28 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry font-bold text-sky-800"
                  />
                  <span className="font-mono-telemetry text-[var(--text-muted)]">M</span>
                </div>
              </div>
              <input
                aria-label="Target Budget Slider"
                type="range"
                min={25}
                max={2000}
                step={25}
                value={Math.min(2000, sliderDraftM)}
                onChange={(e) => {
                  setBudgetInput(e.target.value);
                  setSliderDraftM(Number(e.target.value));
                }}
                onPointerUp={commitSliderDraft}
                onMouseUp={commitSliderDraft}
                onKeyUp={commitSliderDraft}
                className="cad-slider"
              />
              <div className="grid grid-cols-4 gap-1">
                {BUDGET_QUICK_PRESETS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      setBudgetInput(String(b));
                      setSliderDraftM(b);
                      setTargetBudgetM(b);
                      setSelectedAltIdx(0);
                    }}
                    className={`py-1 rounded border text-[10.5px] font-mono-telemetry cursor-pointer ${
                      sliderDraftM === b
                        ? 'bg-sky-600 text-white border-sky-700 font-semibold'
                        : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    ${b}M
                  </button>
                ))}
              </div>
            </div>

            {/* Crew, Duration, Destination */}
            <div className="grid grid-cols-3 gap-2">
              <div className="p-2 rounded-lg bg-white border border-[var(--border-subtle)] space-y-1">
                <label htmlFor="budget-crew" className="block text-[10.5px] text-[var(--text-secondary)]">
                  Crew (2–12)
                </label>
                <input
                  id="budget-crew"
                  type="number"
                  min={2}
                  max={12}
                  value={crewSize}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setCrewSize(Math.max(2, Math.min(12, Math.round(v))));
                  }}
                  className="w-full px-1.5 py-0.5 rounded border border-[var(--border-subtle)] font-mono-telemetry font-semibold"
                />
              </div>
              <div className="p-2 rounded-lg bg-white border border-[var(--border-subtle)] space-y-1">
                <label htmlFor="budget-days" className="block text-[10.5px] text-[var(--text-secondary)]">
                  Days (7–1000)
                </label>
                <input
                  id="budget-days"
                  type="number"
                  min={7}
                  max={1000}
                  value={durationDays}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setDurationDays(Math.max(7, Math.min(1000, Math.round(v))));
                  }}
                  className="w-full px-1.5 py-0.5 rounded border border-[var(--border-subtle)] font-mono-telemetry font-semibold"
                />
              </div>
              <div className="p-2 rounded-lg bg-white border border-[var(--border-subtle)] space-y-1">
                <label htmlFor="budget-reserve" className="block text-[10.5px] text-[var(--text-secondary)]">
                  Reserve (d)
                </label>
                <input
                  id="budget-reserve"
                  type="number"
                  min={0}
                  max={60}
                  value={reserveDays}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setReserveDays(Math.max(0, Math.min(60, Math.round(v))));
                  }}
                  className="w-full px-1.5 py-0.5 rounded border border-[var(--border-subtle)] font-mono-telemetry font-semibold"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--text-primary)]">
                Destination Gravity Regime
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: '0g', label: '0g Orbital' },
                    { id: '1/6g', label: '1/6g Lunar' },
                    { id: '3/8g', label: '3/8g Mars' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setGravity(g.id);
                      if (g.id === '0g') {
                        if (hullMaterial === 'sintered_regolith') setHullMaterial('auto');
                        if (shieldingMaterial === 'regolith_berm') setShieldingMaterial('auto');
                      }
                    }}
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      gravity === g.id
                        ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                        : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Launch Architecture */}
            <div className="space-y-1.5">
              <label
                htmlFor="budget-launch"
                className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]"
              >
                <Rocket className="w-3.5 h-3.5 text-sky-700" />
                Launch Architecture
              </label>
              <select
                id="budget-launch"
                value={launchProvider}
                onChange={(e) => setLaunchProvider(e.target.value as LaunchProviderId)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[var(--border-subtle)] text-[11px]"
              >
                {Object.values(LAUNCH_PROVIDERS).map((lp) => (
                  <option key={lp.id} value={lp.id}>
                    {lp.name} ($
                    {lp.costPerKgByGravity[gravity].toLocaleString()}/kg)
                  </option>
                ))}
              </select>
              {launchProvider === 'custom' && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--text-secondary)]">Custom Rate ($/kg)</span>
                  <input
                    aria-label="Custom Launch Cost USD per kg"
                    type="number"
                    min={100}
                    max={100000}
                    step={250}
                    value={customRateUsdKg}
                    onChange={(e) =>
                      setCustomRateUsdKg(Math.max(100, Number(e.target.value) || 5000))
                    }
                    className="w-24 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry"
                  />
                </div>
              )}
            </div>

            {/* Priority & Shape */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label htmlFor="budget-priority" className="text-[11px] font-semibold text-[var(--text-primary)]">
                  Optimization Priority
                </label>
                <select
                  id="budget-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as BudgetDesignPriority)}
                  className="w-full px-2 py-1.5 rounded-lg bg-white border border-[var(--border-subtle)] text-[11px]"
                >
                  <option value="balanced">Balanced Cost + Score</option>
                  <option value="min_cost">Minimum Total Cost</option>
                  <option value="max_volume">Maximum Crew Volume</option>
                  <option value="max_shielding">Maximum SPE Shielding</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="budget-shape" className="text-[11px] font-semibold text-[var(--text-primary)]">
                  Hull Footprint Shape
                </label>
                <select
                  id="budget-shape"
                  value={footprintPreference}
                  onChange={(e) =>
                    setFootprintPreference(e.target.value as 'auto' | FootprintPresetId)
                  }
                  className="w-full px-2 py-1.5 rounded-lg bg-white border border-[var(--border-subtle)] text-[11px]"
                >
                  {FOOTPRINT_CHOICES.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Materials Selection / Override */}
            <div className="p-2.5 rounded-xl bg-white border border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                <Layers className="w-3.5 h-3.5 text-sky-700" />
                Material Selection Policy
              </div>

              <div className="space-y-1.5 text-[11px]">
                <div>
                  <label htmlFor="budget-hull-mat" className="block text-[10px] text-[var(--text-muted)]">
                    Outer Pressure Shell Material
                  </label>
                  <select
                    id="budget-hull-mat"
                    value={hullMaterial}
                    onChange={(e) => setHullMaterial(e.target.value as HullMaterialId | 'auto')}
                    className="w-full px-2 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    <option value="auto">Auto-Select Best Material for Budget</option>
                    {compatibleHulls.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.radiationBaseGcm2} g/cm²)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="budget-int-mat" className="block text-[10px] text-[var(--text-muted)]">
                    Interior Partitions &amp; Racks
                  </label>
                  <select
                    id="budget-int-mat"
                    value={interiorMaterial}
                    onChange={(e) =>
                      setInteriorMaterial(e.target.value as InteriorMaterialId | 'auto')
                    }
                    className="w-full px-2 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    <option value="auto">Auto-Select Interior Material</option>
                    {Object.values(INTERIOR_MATERIALS).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (+{m.acousticBonusDb} dB)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="budget-shield-mat" className="block text-[10px] text-[var(--text-muted)]">
                    Radiation Shielding System
                  </label>
                  <select
                    id="budget-shield-mat"
                    value={shieldingMaterial}
                    onChange={(e) =>
                      setShieldingMaterial(e.target.value as ShieldingMaterialId | 'auto')
                    }
                    className="w-full px-2 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    <option value="auto">Auto-Select Radiation Shielding</option>
                    {compatibleShields.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (+{m.extraGcm2} g/cm²)
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Synthesized Design + Itemized BOM */}
          <div className="lg:col-span-7 p-4 space-y-3 overflow-y-auto">
            {/* Feasibility Status Banner */}
            <div
              data-testid="budget-feasibility-banner"
              role="status"
              className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                result.feasibleWithinBudget
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {result.feasibleWithinBudget ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-bold text-xs">
                    {result.feasibleWithinBudget
                      ? `Complete Habitat Fits Budget ($${cost.totalProgramCostM.toFixed(2)}M ≤ $${targetBudgetM.toFixed(2)}M)`
                      : result.minimumFeasibleBudgetM === null
                        ? 'No viable habitat found for the selected mission and materials'
                        : `Minimum viable budget $${result.minimumFeasibleBudgetM.toFixed(2)}M (target $${targetBudgetM.toFixed(2)}M)`}
                  </div>
                  <div className="text-[10.5px] opacity-90">
                    Screened {result.candidatesEvaluatedCount} material, hull, and life-support combinations.
                  </div>
                </div>
              </div>
              <span className="font-mono-telemetry text-sm font-bold px-2.5 py-1 rounded-lg bg-white/90 border border-black/10 shrink-0">
                ${cost.totalProgramCostM.toFixed(2)}M
              </span>
            </div>

            {/* Trade-Off Alternative Switcher */}
            <div className="flex flex-wrap items-center gap-1.5">
              {result.alternatives.map((alt, idx) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => setSelectedAltIdx(idx)}
                  className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    idx === selectedAltIdx
                      ? 'bg-sky-50 border-sky-400 text-sky-950 font-semibold'
                      : 'bg-white border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <div className="text-[10px] uppercase tracking-wide font-mono-telemetry text-sky-700">
                    {alt.badge}
                  </div>
                  <div className="text-[11px] font-mono-telemetry font-bold">
                    ${alt.costBreakdown.totalProgramCostM.toFixed(2)}M • Layout {alt.report.score}/100
                  </div>
                </button>
              ))}
            </div>

            {/* Selected Alternative Engineering Scorecard */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-telemetry">
              <div className="p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55">
                <div className="text-[10px] text-[var(--text-muted)]">Modeled layout score</div>
                <div className="text-sm font-bold text-sky-800">{activeAlt.report.score} / 100</div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {activeAlt.zones.length} bays • {activeAlt.mission.hull.decks}D
                </div>
              </div>
              <div className="p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55">
                <div className="text-[10px] text-[var(--text-muted)]">Envelope &amp; NHV</div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {activeAlt.report.nhvPerCrewM3} m³/CM
                </div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {activeAlt.mission.hull.length}×{activeAlt.mission.hull.diameter}m{' '}
                  {activeAlt.mission.hull.footprintPreset}
                </div>
              </div>
              <div className="p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55">
                <div className="text-[10px] text-[var(--text-muted)]">Endurance</div>
                <div className="text-sm font-bold text-emerald-700">
                  {activeAlt.report.resources.modeledSupportedDays} / {durationDays}d
                </div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {activeAlt.eclssMode === 'regenerative' ? 'Regen ECLSS' : 'Open-Loop Table 1'}
                  <div>{activeAlt.mission.resources?.storedDryFoodKg} kg dry food</div>
                  <div>{activeAlt.mission.resources?.emergencyReserveDays} / {reserveDays} reserve days allocated</div>
                </div>
              </div>
              <div className="p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55">
                <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1">
                  <Shield className="w-3 h-3 text-sky-700" />
                  X10 Shield
                </div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {activeAlt.stormStress.shieldingArealDensityGcm2} g/cm²
                </div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {activeAlt.stormStress.shieldedDoseMsv} mSv ({activeAlt.stormStress.verdict})
                </div>
              </div>
            </div>

            {/* Itemized Materials & Systems BOM Table */}
            <div className="border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-white">
              <div className="px-3 py-2 bg-[var(--surface-elevated)]/70 border-b border-[var(--border-subtle)] flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Itemized Bill of Materials &amp; Launch Allocation
                </span>
                <span className="font-mono-telemetry text-[10.5px] text-[var(--text-secondary)]">
                  Launched: {cost.totalLaunchedMassKg.toLocaleString()} kg / Dry+Wet:{' '}
                  {cost.totalDryAndWetMassKg.toLocaleString()} kg
                </span>
              </div>
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-slate-50 text-[10px] uppercase text-[var(--text-muted)]">
                    <th className="py-1.5 px-2.5">Component</th>
                    <th className="py-1.5 px-2.5">Selected Material / System</th>
                    <th className="py-1.5 px-2.5 text-right">Launched</th>
                    <th className="py-1.5 px-2.5 text-right">Cost</th>
                    <th className="py-1.5 px-2.5 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/70">
                  {cost.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-1.5 px-2.5 font-medium text-[var(--text-primary)]">
                        <div>{item.label}</div>
                        <div className="text-[9.5px] text-[var(--text-muted)]">{item.notes}</div>
                      </td>
                      <td className="py-1.5 px-2.5 text-[var(--text-secondary)]">
                        {item.materialOrSystem}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono-telemetry">
                        {item.launchedMassKg > 0 ? `${item.launchedMassKg.toLocaleString()} kg` : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono-telemetry font-semibold">
                        ${item.costM.toFixed(1)}M
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono-telemetry text-[var(--text-muted)]">
                        {item.sharePct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Selected Material Choices & Trade-Off Notes */}
            {activeMaterials && (
              <div className="rounded-xl bg-[var(--surface-elevated)]/55 border border-[var(--border-subtle)] p-2.5 space-y-1 text-[10.5px] text-[var(--text-secondary)]">
                {result.tradeoffNotes.map((note, idx) => (
                  <div key={idx}>• {note}</div>
                ))}
                <div className="text-[9.5px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
                  {result.disclaimer}
                </div>
              </div>
            )}
          </div>
        </div>

        {applyFailure?.option === activeAlt && (
          <p role="alert" className="border-t border-rose-200 bg-rose-50 px-5 py-2 text-xs text-rose-900">
            Design was not applied. {applyFailure.message}
          </p>
        )}

        {/* Footer */}
        <div className="px-5 py-3 bg-[var(--surface-elevated)]/85 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Applying replaces layout, geometry, materials &amp; resources cleanly with full Undo &amp; Compare snapshot.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBudgetModalOpen(false)}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={!validBudget || !result.feasibleWithinBudget || !activeAlt.withinBudget || sliderDraftM !== targetBudgetM}
              className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-3.5 h-3.5" />
              <Sparkles className="w-3.5 h-3.5" />
              <span>Apply Complete Habitat (${cost.totalProgramCostM.toFixed(2)}M)</span>
            </button>
          </div>
        </div>
      </div>
    </StudioModal>
  );
};
