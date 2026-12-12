import React, { useState } from 'react';
import { Droplets, Plus, Sparkles, Sun, Volume2, X } from 'lucide-react';
import { formatDeckLabel, useHabitatStore } from '../store/habitatStore';

const ACCENT_SWATCHES = [
  { hex: '#6366f1', label: 'Indigo' },
  { hex: '#0ea5e9', label: 'Sky' },
  { hex: '#10b981', label: 'Emerald' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#ec4899', label: 'Rose' },
  { hex: '#8b5cf6', label: 'Violet' },
];

export const CustomModuleModal: React.FC = () => {
  const {
    customModalOpen,
    activeDeck,
    mission,
    setCustomModalOpen,
    createCustomModule,
  } = useHabitatStore();

  const [label, setLabel] = useState('Hydroponic Greenhouse');
  const [width, setWidth] = useState(2.25);
  const [height, setHeight] = useState(1.75);
  const [noiseEmitDba, setNoiseEmitDba] = useState(46);
  const [illuminanceLux, setIlluminanceLux] = useState(380);
  const [isWaterMassShield, setIsWaterMassShield] = useState(true);
  const [color, setColor] = useState('#10b981');

  if (!customModalOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createCustomModule(
      {
        label: label.trim() || 'Custom Payload Bay',
        width,
        height,
        noiseEmitDba,
        illuminanceLux,
        isWaterMassShield,
        color,
      },
      true
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Custom Mission Module Builder"
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={() => setCustomModalOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[var(--surface-elevated)]/80 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-sky-600/12 border border-sky-600/25 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-sky-700" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Custom Mission Module Builder
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Places onto {formatDeckLabel(activeDeck, mission.hull.decks)} • Integrated with 3D &amp; NASA-STD-3001
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Custom Module Modal"
            onClick={() => setCustomModalOpen(false)}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
          {/* Name */}
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              Module Name
            </label>
            <input
              type="text"
              required
              maxLength={36}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g., Hydroponic Greenhouse, EVA Workshop"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs outline-none focus:border-sky-600"
            />
          </div>

          {/* Width x Length */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="font-medium text-[var(--text-secondary)]">Width (X)</span>
                <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                  {width.toFixed(2)} m
                </span>
              </div>
              <input
                aria-label="Custom Module Width"
                type="range"
                min={1.0}
                max={5.0}
                step={0.25}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="cad-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="font-medium text-[var(--text-secondary)]">Length (Y)</span>
                <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                  {height.toFixed(2)} m
                </span>
              </div>
              <input
                aria-label="Custom Module Length"
                type="range"
                min={1.0}
                max={4.5}
                step={0.25}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                className="cad-slider"
              />
            </div>
          </div>

          {/* Noise & Lighting */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)]/70 border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Volume2 className="w-3.5 h-3.5 text-slate-600" />
                  <span>Noise</span>
                </span>
                <span
                  className={`font-mono-telemetry font-bold ${
                    noiseEmitDba >= 60 ? 'text-amber-700' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {noiseEmitDba} dBA
                </span>
              </div>
              <input
                aria-label="Custom Module Noise"
                type="range"
                min={20}
                max={82}
                step={2}
                value={noiseEmitDba}
                onChange={(e) => setNoiseEmitDba(Number(e.target.value))}
                className="cad-slider"
              />
              <div className="text-[10px] text-[var(--text-muted)]">
                {noiseEmitDba >= 60 ? '≥60 dBA enforces sleep buffer' : 'Quiet payload (<60 dBA)'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)]/70 border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Sun className="w-3.5 h-3.5 text-amber-600" />
                  <span>Lighting</span>
                </span>
                <span
                  className={`font-mono-telemetry font-bold ${
                    illuminanceLux >= 320 ? 'text-sky-700' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {illuminanceLux} lx
                </span>
              </div>
              <input
                aria-label="Custom Module Lighting"
                type="range"
                min={40}
                max={650}
                step={20}
                value={illuminanceLux}
                onChange={(e) => setIlluminanceLux(Number(e.target.value))}
                className="cad-slider"
              />
              <div className="text-[10px] text-[var(--text-muted)]">
                {illuminanceLux >= 320 ? '≥320 lx checks circadian spill' : 'Standard task lighting'}
              </div>
            </div>
          </div>

          {/* H2O Shielding Toggle */}
          <label className="flex items-center justify-between p-2.5 rounded-xl bg-sky-50/70 border border-sky-200 cursor-pointer">
            <div className="flex items-center gap-2">
              <Droplets className="w-4 h-4 text-sky-700 shrink-0" />
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  TransHab H₂O Mass Shielding
                </div>
                <div className="text-[10.5px] text-[var(--text-secondary)]">
                  Contributes parasitic water/biomass SPE radiation attenuation (+g/cm²)
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isWaterMassShield}
              onChange={(e) => setIsWaterMassShield(e.target.checked)}
              className="w-4 h-4 accent-sky-600 cursor-pointer"
            />
          </label>

          {/* Accent Tint */}
          <div>
            <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-1.5">
              Architectural Accent Tint
            </div>
            <div className="flex items-center gap-2">
              {ACCENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.label}
                  aria-label={`Select ${sw.label} accent`}
                  onClick={() => setColor(sw.hex)}
                  className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                    color.toLowerCase() === sw.hex.toLowerCase()
                      ? 'border-slate-900 scale-110 shadow-xs'
                      : 'border-white ring-1 ring-slate-300'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
              <input
                aria-label="Custom Hex Color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="w-7 h-7 rounded-md border border-[var(--border-subtle)] cursor-pointer bg-white p-0.5 ml-auto"
              />
            </div>
          </div>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setCustomModalOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create &amp; Place Module</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
