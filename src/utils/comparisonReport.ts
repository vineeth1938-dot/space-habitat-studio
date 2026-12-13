import { ENGINEERING_REFERENCES, NON_CERTIFICATION_NOTICE } from '../data/engineeringReferences';
import { getZoneEffectiveCatalog } from '../data/zoneCatalog';
import { egressEndpointFromReport, formatEgressEndpoint, formatEgressTransition } from '../engine/egressSummary';
import { getResolvedFootprint } from '../engine/hullMath';
import { LayoutSnapshot } from '../types/habitat';

type Section = { title: string; rows: string[][]; headings: string[] } |
  { title: string; layouts: Array<{ label: string; snapshot: LayoutSnapshot; deck: number }> };

const title = 'Space Habitat Studio · Layout Comparison Report';
const money = (value: number) => `$${value.toFixed(2)}M`;
const egress = (snapshot: LayoutSnapshot) => formatEgressEndpoint(egressEndpointFromReport(snapshot.report.egress), true);
const statusLabel = (input: string) => input.replaceAll('_', ' ').replace(/^./, (char) => char.toUpperCase());
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char
));

function comparisonSections(baseline: LayoutSnapshot, candidate: LayoutSnapshot): Section[] {
  const sides = [{ label: 'Baseline', snapshot: baseline }, { label: 'Candidate', snapshot: candidate }];
  const compare = (label: string, value: (snapshot: LayoutSnapshot) => string) =>
    [label, ...sides.map(({ snapshot }) => value(snapshot))];
  const pair = (s: LayoutSnapshot) => s.report.costBreakdown;
  const budgetStatus = (s: LayoutSnapshot) => {
    const cost = pair(s);
    if (cost.targetBudgetM === null || cost.withinBudget === null) return 'No budget cap';
    const remaining = cost.targetBudgetM - cost.totalProgramCostM;
    return `${money(cost.targetBudgetM)} cap · ${money(Math.abs(remaining))} ${cost.withinBudget ? 'remaining' : 'over cap'}`;
  };
  const transition = formatEgressTransition(
    egressEndpointFromReport(baseline.report.egress), egressEndpointFromReport(candidate.report.egress), true
  );
  const delta = candidate.report.score - baseline.report.score;
  const sections: Section[] = [
    {
      title: 'Before and after',
      headings: ['Measure', 'Baseline', 'Candidate'],
      rows: [
        compare('Design', (s) => s.name),
        compare('Mission', (s) => `${s.mission.crewSize} crew · ${s.mission.durationDays} days · ${s.mission.gravity}`),
        compare('Geometry', (s) => `${statusLabel(s.mission.hull.footprintPreset ?? s.mission.hull.type)} · ${s.mission.hull.decks} deck(s) · ${s.report.usableFootprintAreaM2} m² usable footprint`),
        compare('Modeled layout score', (s) => `${s.report.score}/100`),
        ['Score change', '—', `${delta >= 0 ? '+' : ''}${delta} points`],
        compare('Checks', (s) => `${s.report.criticalCount} critical · ${s.report.warningCount} warnings · ${s.report.passCount} passed`),
        compare('Volume per crew', (s) => `${s.report.nhvPerCrewM3} m³ / modeled target ${s.report.requiredNhvPerCrewM3} m³`),
        compare('Gross volume and mass', (s) => `${s.report.grossVolumeM3} m³ · ${s.report.estimatedMassKg.toLocaleString()} kg`),
        compare('Worst emergency route', egress),
        ['Emergency route change', '—', transition.valueText],
        compare('Resources', (s) => statusLabel(s.report.resources.status)),
        compare('Estimated cost', (s) => `${money(pair(s).totalProgramCostM)} ${pair(s).configured ? 'program estimate' : 'launch only'}`),
        compare('Budget', budgetStatus),
      ],
    },
    ...Array.from({ length: Math.max(baseline.mission.hull.decks, candidate.mission.hull.decks) }, (_, deck) => ({
      title: `Deck ${deck + 1} floor plans`, layouts: sides.map((side) => ({ ...side, deck })),
    })),
  ];
  for (const { label, snapshot } of sides) {
    const { report, zones } = snapshot;
    const resources = report.resources;
    const cost = report.costBreakdown;
    sections.push({
      title: `${label} · Layout checks and suggestions`,
      headings: ['Check', 'Result and suggested action'],
      rows: report.violations.length ? report.violations.map((check) => [
        `${statusLabel(check.severity.toLowerCase())} · ${check.title} · ${check.ruleCode}`,
        [check.detail, check.measuredValue && `Measured: ${check.measuredValue}`,
          check.requiredThreshold && `Target: ${check.requiredThreshold}`, check.recommendation].filter(Boolean).join(' · '),
      ]) : [['Layout checks', 'No findings recorded']],
    }, {
      title: `${label} · Emergency routes`,
      headings: ['Route', 'Modeled access'],
      rows: [
        ['Worst route', egress(snapshot)],
        ...[...report.egress.airlockPaths, ...report.egress.shelterPaths].map((path) => [
          `${path.fromLabel} → ${path.targetLabel}`, path.reachable
            ? `Reachable · ${path.distanceM} m · ${path.transitTimeSec} s · ${path.minClearanceM} m minimum clearance`
            : 'Blocked',
        ]),
      ],
    }, {
      title: `${label} · Life support and reserves`,
      headings: ['Resource', 'Modeled result'],
      rows: resources.assessed ? [
        ['Assessment', `${statusLabel(resources.status)} · ${resources.modeledSupportedDays} supported days of ${resources.missionDays} · reserves ${resources.reservesMet ? 'met' : 'short'}`],
        ['Equipment power', `${resources.powerDemandKw} kW required of ${resources.availableEclssPowerKw} kW available`],
        ...Object.values(resources.subsystems).map((item) => [
          item.label, item.subsystem === 'co2_removal'
            ? `${item.dailyGrossDemandKg} kg/day load · ${item.effectiveCapacityKgPerDay} kg/day effective capacity · ${item.shortfallKg} kg shortfall`
            : `${item.missionTotalDemandKg} kg mission demand · ${item.initialStoredKg} kg initially stored · ${item.endingInventoryKg} kg remaining · ${item.shortfallKg} kg shortfall`,
        ]),
        ...resources.warnings.map((warning) => [warning.title, warning.detail]),
        ...resources.assumptions.map((item) => [item.parameter, `${item.value} · ${statusLabel(item.basis)}`]),
        ...resources.unmodeledDependencies.map((item) => ['Outside model', item]),
      ] : [['Assessment', 'Not assessed. Configure inventories and equipment to model resource endurance.']],
    }, {
      title: `${label} · Materials, cost and bill of materials`,
      headings: ['Item', 'Basis and modeled cost'],
      rows: [
        ['Estimate', `${money(cost.totalProgramCostM)} · ${cost.configured ? 'program estimate' : 'launch only'} · ${budgetStatus(snapshot)}`],
        ...cost.items.map((item) => [item.label, `${item.materialOrSystem} · ${item.launchedMassKg.toLocaleString()} kg launched · ${cost.configured || item.category === 'launch' ? money(item.costM) : 'Not estimated'} · ${item.notes}`]),
        ['Basis', cost.basisNotice],
      ],
    }, {
      title: `${label} · Zone inventory`,
      headings: ['Zone', 'Deck and dimensions'],
      rows: zones.length ? [...zones].sort((a, b) => a.deck - b.deck).map((zone) => [
        zone.label, `Deck ${zone.deck + 1} · ${zone.width} × ${zone.height} × ${zone.zHeight} m · Position (${zone.x}, ${zone.y}) m${zone.locked ? ' · Locked' : ''}`,
      ]) : [['Zones', 'No zones placed']],
    });
  }
  sections.push({
    title: 'References and limitations',
    headings: ['Reference', 'Scope'],
    rows: [
      ['Model scope', NON_CERTIFICATION_NOTICE],
      ...ENGINEERING_REFERENCES.map((ref) => [ref.title, [ref.limitations, ref.url].filter(Boolean).join(' · ')]),
    ],
  });
  return sections;
}

function drawDeck(ctx: CanvasRenderingContext2D, snapshot: LayoutSnapshot, deck: number, x: number, y: number, width: number, height: number) {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(x, y, width, height);
  if (deck >= snapshot.mission.hull.decks) {
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText('No deck at this level', x + 16, y + 30);
    return;
  }

  const { outer, holes } = getResolvedFootprint(snapshot.mission.hull);
  if (!outer.length) return;
  const minX = Math.min(...outer.map((p) => p.x));
  const minY = Math.min(...outer.map((p) => p.y));
  const spanX = Math.max(1, Math.max(...outer.map((p) => p.x)) - minX);
  const spanY = Math.max(1, Math.max(...outer.map((p) => p.y)) - minY);
  const scale = Math.min((width - 24) / spanX, (height - 24) / spanY);
  const px = (value: number) => x + (width - spanX * scale) / 2 + (value - minX) * scale;
  const py = (value: number) => y + (height - spanY * scale) / 2 + (value - minY) * scale;
  ctx.beginPath();
  for (const ring of [outer, ...holes]) {
    ring.forEach((point, i) => i === 0 ? ctx.moveTo(px(point.x), py(point.y)) : ctx.lineTo(px(point.x), py(point.y)));
    ctx.closePath();
  }
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (const zone of snapshot.zones.filter((item) => item.deck === deck)) {
    const left = px(zone.x), top = py(zone.y), w = zone.width * scale, h = zone.height * scale;
    ctx.fillStyle = getZoneEffectiveCatalog(zone).color;
    ctx.globalAlpha = 0.23;
    ctx.fillRect(left, top, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeRect(left, top, w, h);
    if (w >= 16 && h >= 14) {
      ctx.font = '600 13px sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(zone.label, left + 3, top + 12, w - 6);
    }
  }
}

function deckImage(layout: Extract<Section, { layouts: unknown }>['layouts'][number]): string {
  const canvas = document.createElement('canvas');
  canvas.width = 660;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  drawDeck(ctx, layout.snapshot, layout.deck, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export function buildComparisonHtml(baseline: LayoutSnapshot, candidate: LayoutSnapshot): string {
  const sections = comparisonSections(baseline, candidate);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
    <style>
      @page { size: A4; margin: 13mm; }
      body { margin: 0; color: #0f172a; font: 11px/1.45 system-ui, sans-serif; print-color-adjust: exact; }
      h1 { font-size: 23px; margin: 0 0 4px; }
      h2 { font-size: 15px; color: #075985; margin: 19px 0 5px; break-after: avoid; }
      p { margin: 0 0 12px; color: #475569; }
      table { border-collapse: collapse; width: 100%; table-layout: fixed; overflow-wrap: anywhere; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      th,td { padding: 5px 7px; text-align: left; vertical-align: top; border-bottom: 1px solid #cbd5e1; }
      th { background: #eaf3fa; } th:first-child { width: 29%; }
      .deck { break-inside: avoid; }
      .plans { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
      figure { margin: 0; } figcaption { font-weight: 600; margin-bottom: 4px; }
      img { display: block; width: 100%; }
    </style></head><body><h1>${title}</h1><p>${escapeHtml(NON_CERTIFICATION_NOTICE)}</p>
    ${sections.map((section) => 'layouts' in section
      ? `<section class="deck"><h2>${escapeHtml(section.title)}</h2><div class="plans">${section.layouts.map((layout) =>
        `<figure><figcaption>${layout.label}</figcaption><img alt="${layout.label} deck ${layout.deck + 1} floor plan" src="${deckImage(layout)}"></figure>`
      ).join('')}</div></section>`
      : `<section><h2>${escapeHtml(section.title)}</h2><table><thead><tr>${section.headings.map((heading) =>
        `<th scope="col">${escapeHtml(heading)}</th>`).join('')}</tr></thead><tbody>${section.rows.map((row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`
      ).join('')}</tbody></table></section>`).join('')}</body></html>`;
}

export function renderComparisonCanvas(baseline: LayoutSnapshot, candidate: LayoutSnapshot): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const sections = comparisonSections(baseline, candidate);
  const width = 1280;
  const pad = 36;
  const inner = width - 2 * pad;
  const lineHeight = 23;

  const wrap = (text: string, maxWidth: number) => {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > maxWidth) {
        lines.push(line);
        line = '';
      }
      let rest = word;
      while (ctx.measureText(rest).width > maxWidth) {
        let end = 1;
        while (end < rest.length && ctx.measureText(rest.slice(0, end + 1)).width <= maxWidth) end++;
        lines.push(rest.slice(0, end));
        rest = rest.slice(end);
      }
      line = line ? `${line} ${rest}` : rest;
    }
    if (line) lines.push(line);
    return lines;
  };

  const render = (paint: boolean) => {
    let y = pad;
    const text = (value: string, x: number, top: number, font: string, color: string) => {
      if (!paint) return;
      ctx.font = font;
      ctx.fillStyle = color;
      ctx.fillText(value, x, top + 18);
    };
    text(title, pad, y, '700 29px sans-serif', '#0f172a');
    y += 44;
    ctx.font = '17px sans-serif';
    for (const line of wrap(NON_CERTIFICATION_NOTICE, inner)) {
      text(line, pad, y, '17px sans-serif', '#475569');
      y += lineHeight;
    }
    for (const section of sections) {
      y += 23;
      text(section.title, pad, y, '700 21px sans-serif', '#075985');
      y += 33;
      if ('layouts' in section) {
        const boxWidth = (inner - 16) / 2;
        section.layouts.forEach((layout, i) => {
          const x = pad + i * (boxWidth + 16);
          text(layout.label, x + 10, y, '600 17px sans-serif', '#334155');
          if (paint) drawDeck(ctx, layout.snapshot, layout.deck, x, y + 28, boxWidth, 248);
        });
        y += 276;
        continue;
      }
      const firstWidth = inner * 0.3;
      const otherWidth = (inner - firstWidth) / (section.headings.length - 1);
      [section.headings, ...section.rows].forEach((row, index) => {
        ctx.font = index === 0 ? '700 17px sans-serif' : '17px sans-serif';
        const font = ctx.font;
        const columns = row.map((cell, i) => wrap(cell, (i === 0 ? firstWidth : otherWidth) - 20));
        const rowHeight = Math.max(...columns.map((lines) => lines.length), 1) * lineHeight + 8;
        if (paint) {
          ctx.fillStyle = index === 0 ? '#eaf3fa' : index % 2 ? '#f8fafc' : '#ffffff';
          ctx.fillRect(pad, y, inner, rowHeight);
          columns.forEach((lines, i) => {
            const x = pad + 10 + (i === 0 ? 0 : firstWidth + (i - 1) * otherWidth);
            lines.forEach((line, lineIndex) => text(line, x, y + 4 + lineIndex * lineHeight, font, '#0f172a'));
          });
        }
        y += rowHeight;
      });
    }
    return y + pad;
  };

  const height = render(false);
  const scale = Math.min(1, 16384 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  render(true);
  return canvas;
}
