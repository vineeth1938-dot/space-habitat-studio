import { useEffect, useRef } from 'react';
import { Coins, X } from 'lucide-react';
import {
  getCompatibleHullMaterials,
  getCompatibleShieldingMaterials,
  INTERIOR_MATERIALS,
  LAUNCH_PROVIDERS,
} from '../data/materialCatalog';
import { HullMaterialId, InteriorMaterialId, LaunchProviderId, ShieldingMaterialId } from '../types/habitat';
import { useHabitatStore } from '../store/habitatStore';
import { keepDialogFocus } from './StudioModal';

export function MaterialsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { mission, report, updateMaterials, setBudgetModalOpen } = useHabitatStore();
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={dialogRef} aria-labelledby="materials-title" onCancel={onClose} onKeyDown={keepDialogFocus}
      className="m-auto max-h-[85dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white text-xs shadow-xl backdrop:bg-slate-950/35">
      <header className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
        <h2 id="materials-title" className="font-semibold">Advanced cost estimate</h2>
        <button type="button" aria-label="Close cost estimate" onClick={onClose} className="rounded p-1 hover:bg-slate-100">
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1">
            <Coins className="w-3.5 h-3.5 text-emerald-700" />
            Materials &amp; Launch
          </span>
          <span className="font-mono-telemetry text-[10.5px] font-bold text-emerald-800">
            ${report.costBreakdown.totalProgramCostM}M
          </span>
        </div>

        <div className="space-y-1.5 text-[10.5px]">
          <div>
            <label htmlFor="mat-hull-select" className="block text-[10px] text-[var(--text-muted)]">
              Hull Material
            </label>
            <select
              id="mat-hull-select"
              value={mission.materials?.hullMaterial ?? 'al_li_2195'}
              onChange={(e) =>
                updateMaterials({ hullMaterial: e.target.value as HullMaterialId })
              }
              className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
            >
              {getCompatibleHullMaterials(mission.gravity).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortName} ({m.radiationBaseGcm2} g/cm²)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="mat-int-select" className="block text-[10px] text-[var(--text-muted)]">
              Interior &amp; Acoustic Panels
            </label>
            <select
              id="mat-int-select"
              value={mission.materials?.interiorMaterial ?? 'nomex_honeycomb'}
              onChange={(e) =>
                updateMaterials({ interiorMaterial: e.target.value as InteriorMaterialId })
              }
              className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
            >
              {Object.values(INTERIOR_MATERIALS).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortName} (+{m.acousticBonusDb} dB)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="mat-shield-select" className="block text-[10px] text-[var(--text-muted)]">
              Radiation Shielding
            </label>
            <select
              id="mat-shield-select"
              value={mission.materials?.shieldingMaterial ?? 'hdpe_polyethylene'}
              onChange={(e) =>
                updateMaterials({ shieldingMaterial: e.target.value as ShieldingMaterialId })
              }
              className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
            >
              {getCompatibleShieldingMaterials(mission.gravity).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortName} (+{m.extraGcm2} g/cm²)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="mat-launch-select" className="block text-[10px] text-[var(--text-muted)]">
              Launch Provider
            </label>
            <select
              id="mat-launch-select"
              value={mission.materials?.launchProvider ?? 'heritage_expendable'}
              onChange={(e) =>
                updateMaterials({ launchProvider: e.target.value as LaunchProviderId })
              }
              className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
            >
              {Object.values(LAUNCH_PROVIDERS).map((lp) => (
                <option key={lp.id} value={lp.id}>
                  {lp.shortName} ($
                  {lp.costPerKgByGravity[mission.gravity].toLocaleString()}/kg)
                </option>
              ))}
            </select>
          </div>
        </div>

        {mission.materials?.launchProvider === 'custom' && (
          <label className="block text-xs">
            Custom launch price ($/kg)
            <input
              type="number"
              min={100}
              max={100000}
              value={mission.materials.customLaunchCostPerKgUsd ?? 5000}
              onChange={(event) => {
                if (Number.isFinite(event.currentTarget.valueAsNumber)) {
                  updateMaterials({ customLaunchCostPerKgUsd: event.currentTarget.valueAsNumber });
                }
              }}
              className="mt-1 block w-full rounded border border-slate-200 px-2 py-1"
            />
          </label>
        )}
        <details className="rounded-lg border border-slate-200 px-2 py-1.5">
          <summary className="cursor-pointer font-semibold">Bill of materials</summary>
          <dl className="mt-2 space-y-1 text-xs">
            {report.costBreakdown.items.map((item) => (
              <div key={item.id} className="flex justify-between gap-2">
                <dt>{item.label}</dt>
                <dd className="whitespace-nowrap font-mono-telemetry">{item.costM.toFixed(2)} M USD</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-slate-600">{report.costBreakdown.basisNotice}</p>
        </details>

        <button
          type="button"
          onClick={() => { onClose(); setBudgetModalOpen(true); }}
          className="w-full py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Coins className="w-3 h-3" />
          Open Budget Builder
        </button>
      </div>
    </dialog>
  );
}
