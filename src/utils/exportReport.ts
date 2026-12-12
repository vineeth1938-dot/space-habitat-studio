import {
  EvaluationReport,
  LayoutSnapshot,
  MissionConfig,
  SpaceWeatherTelemetry,
  StormStressResult,
  ZoneNode,
} from '../types/habitat';

export interface AuditExportPayload {
  schemaVersion: 'NASA-STD-3001-SHS-CARBON4-1.0';
  generatedAtUtc: string;
  mission: MissionConfig;
  readinessSummary: {
    score: number;
    criticalViolations: number;
    warnings: number;
    passedChecks: number;
    nhvPerCrewM3: number;
    requiredNhvPerCrewM3: number;
    grossVolumeM3: number;
    estimatedMassKg: number;
    estimatedLaunchCostUsdM: number;
    worstEgressDistanceM: number;
    worstEgressTransitSec: number;
    waterWallBonusGcm2: number;
    minCorridorIlluminanceLux: number;
  };
  solarStormVerification: {
    telemetrySource: string;
    eventLabel: string;
    xrayClass: string;
    protonFluxPfu: number;
    verdict: StormStressResult['verdict'];
    shieldingArealDensityGcm2: number;
    waterWallBonusGcm2: number;
    unshieldedDoseMsv: number;
    shieldedDoseMsv: number;
    doseReductionFromWaterWallMsv: number;
    acuteLimitMsv: number;
  };
  zones: ZoneNode[];
  diagnostics: EvaluationReport['violations'];
  snapshotsIncluded: Array<{
    name: string;
    score: number;
    nhvPerCrewM3: number;
    estimatedMassKg: number;
  }>;
}

export function buildAuditJsonPayload(
  mission: MissionConfig,
  zones: ZoneNode[],
  report: EvaluationReport,
  weather: SpaceWeatherTelemetry,
  stormStress: StormStressResult,
  snapshots: LayoutSnapshot[]
): AuditExportPayload {
  return {
    schemaVersion: 'NASA-STD-3001-SHS-CARBON4-1.0',
    generatedAtUtc: new Date().toISOString(),
    mission,
    readinessSummary: {
      score: report.score,
      criticalViolations: report.criticalCount,
      warnings: report.warningCount,
      passedChecks: report.passCount,
      nhvPerCrewM3: report.nhvPerCrewM3,
      requiredNhvPerCrewM3: report.requiredNhvPerCrewM3,
      grossVolumeM3: report.grossVolumeM3,
      estimatedMassKg: report.estimatedMassKg,
      estimatedLaunchCostUsdM: report.estimatedLaunchCostM,
      worstEgressDistanceM: report.egress.worstCaseDistanceM,
      worstEgressTransitSec: report.egress.worstCaseTimeSec,
      waterWallBonusGcm2: report.waterWall.shieldingBonusGcm2,
      minCorridorIlluminanceLux: report.illuminance.minCorridorLux,
    },
    solarStormVerification: {
      telemetrySource: weather.source,
      eventLabel: weather.label,
      xrayClass: weather.xrayClass,
      protonFluxPfu: weather.protonFluxPfu,
      verdict: stormStress.verdict,
      shieldingArealDensityGcm2: stormStress.shieldingArealDensityGcm2,
      waterWallBonusGcm2: stormStress.waterWallBonusGcm2,
      unshieldedDoseMsv: stormStress.unshieldedDoseMsv,
      shieldedDoseMsv: stormStress.shieldedDoseMsv,
      doseReductionFromWaterWallMsv: stormStress.doseReductionFromWaterWallMsv,
      acuteLimitMsv: stormStress.acuteLimitMsv,
    },
    zones,
    diagnostics: report.violations,
    snapshotsIncluded: snapshots.map((s) => ({
      name: s.name,
      score: s.report.score,
      nhvPerCrewM3: s.report.nhvPerCrewM3,
      estimatedMassKg: s.report.estimatedMassKg,
    })),
  };
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPrintableAuditHtml(payload: AuditExportPayload): string {
  const { mission, readinessSummary: rs, solarStormVerification: sp, zones, diagnostics } = payload;

  const diagRows = diagnostics
    .map(
      (d) => `
      <tr>
        <td><span class="sev sev-${d.severity.toLowerCase()}">${escapeHtml(d.severity)}</span></td>
        <td class="mono">${escapeHtml(d.ruleCode)}</td>
        <td><strong>${escapeHtml(d.title)}</strong><div class="sub">${escapeHtml(d.detail)}</div></td>
        <td class="mono">${escapeHtml(d.metric)}</td>
      </tr>`
    )
    .join('');

  const zoneRows = zones
    .map(
      (z) => `
      <tr>
        <td>${escapeHtml(z.label)}</td>
        <td class="mono">Deck ${z.deck + 1}</td>
        <td class="mono">(${z.x.toFixed(2)}, ${z.y.toFixed(2)}) m</td>
        <td class="mono">${z.width.toFixed(2)} × ${z.height.toFixed(2)} × ${z.zHeight.toFixed(1)} m</td>
        <td class="mono">${z.rotation}°</td>
        <td class="mono">${(z.width * z.height * z.zHeight).toFixed(1)} m³</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>NASA-STD-3001 Habitat Verification Report — ${escapeHtml(mission.name)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 28px; line-height: 1.45; }
    h1 { font-size: 20px; margin: 0 0 4px; letter-spacing: 0.02em; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 2px solid #0f172a; padding-bottom: 4px; margin-top: 22px; }
    .meta { font-size: 12px; color: #475569; font-family: ui-monospace, monospace; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px; }
    .card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; background: #f8fafc; }
    .card .k { font-size: 10px; text-transform: uppercase; color: #64748b; }
    .card .v { font-size: 17px; font-weight: 700; font-family: ui-monospace, monospace; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; color: #334155; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
    .sub { color: #475569; font-size: 11px; margin-top: 2px; }
    .sev { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; font-family: ui-monospace, monospace; }
    .sev-critical { background: #fee2e2; color: #991b1b; }
    .sev-warning { background: #fef3c7; color: #92400e; }
    .sev-pass { background: #dcfce7; color: #166534; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <h1>SPACE HABITAT STUDIO — NASA-STD-3001 ENGINEERING VERIFICATION REPORT</h1>
  <div class="meta">
    Mission: ${escapeHtml(mission.name)} | Crew: ${mission.crewSize} | Duration: ${mission.durationDays}d | Gravity: ${escapeHtml(mission.gravity)} | Hull: ${escapeHtml(mission.hull.type)} (${mission.hull.diameter}m × ${mission.hull.length}m, ${mission.hull.decks}D) | Generated: ${escapeHtml(payload.generatedAtUtc)}
  </div>

  <div class="grid">
    <div class="card"><div class="k">Readiness Score</div><div class="v">${rs.score} / 100</div></div>
    <div class="card"><div class="k">NHV / Crewmember</div><div class="v">${rs.nhvPerCrewM3} / ${rs.requiredNhvPerCrewM3} m³</div></div>
    <div class="card"><div class="k">Pressurized Mass &amp; Cost</div><div class="v">${(rs.estimatedMassKg / 1000).toFixed(1)} t ($${rs.estimatedLaunchCostUsdM}M)</div></div>
    <div class="card"><div class="k">SPE Storm Verdict</div><div class="v">${escapeHtml(sp.verdict)} (${sp.shieldedDoseMsv} mSv)</div></div>
  </div>

  <h2>1. Solar Particle Event &amp; Water-Wall Shielding Summary</h2>
  <table>
    <thead>
      <tr>
        <th>Telemetry Profile</th>
        <th>X-Ray / Proton Flux</th>
        <th>Total Areal Shielding</th>
        <th>Water-Wall Bonus</th>
        <th>Shielded vs Limit Dose</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escapeHtml(sp.eventLabel)}</td>
        <td class="mono">${escapeHtml(sp.xrayClass)} / ${sp.protonFluxPfu.toLocaleString()} pfu</td>
        <td class="mono">${sp.shieldingArealDensityGcm2} g/cm²</td>
        <td class="mono">+${sp.waterWallBonusGcm2} g/cm² (−${sp.doseReductionFromWaterWallMsv} mSv)</td>
        <td class="mono">${sp.shieldedDoseMsv} mSv / ${sp.acuteLimitMsv} mSv</td>
      </tr>
    </tbody>
  </table>

  <h2>2. NASA-STD-3001 Rule Diagnostics (${rs.criticalViolations} Critical, ${rs.warnings} Warning, ${rs.passedChecks} Pass)</h2>
  <table>
    <thead>
      <tr><th>Status</th><th>Standard Ref</th><th>Engineering Finding</th><th>Measured Metric</th></tr>
    </thead>
    <tbody>${diagRows}</tbody>
  </table>

  <h2>3. Pressurized Module Manifest (${zones.length} Placed Modules)</h2>
  <table>
    <thead>
      <tr><th>Module</th><th>Deck</th><th>Origin (X, Y)</th><th>Envelope (W×D×H)</th><th>Orient</th><th>Volume</th></tr>
    </thead>
    <tbody>${zoneRows || '<tr><td colspan="6">No modules placed.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

function triggerBlobDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadAuditJson(payload: AuditExportPayload) {
  const slug = payload.mission.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerBlobDownload(
    `${slug}-nasa-std-3001-audit.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

export function downloadAuditHtml(payload: AuditExportPayload) {
  const slug = payload.mission.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerBlobDownload(
    `${slug}-nasa-std-3001-audit.html`,
    buildPrintableAuditHtml(payload),
    'text/html;charset=utf-8'
  );
}

export function printAuditSheet(payload: AuditExportPayload) {
  const html = buildPrintableAuditHtml(payload);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }, 150);
  }
}

export function downloadJudgeComparisonPng(leftSnap: LayoutSnapshot, rightSnap: LayoutSnapshot) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Frosted-Silver Studio Canvas Background
  ctx.fillStyle = '#F4F7FA';
  ctx.fillRect(0, 0, 1600, 900);

  // Header Bar
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1600, 96);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 96);
  ctx.lineTo(1600, 96);
  ctx.stroke();

  ctx.fillStyle = '#0284C7';
  ctx.fillRect(36, 26, 8, 44);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px Inter, system-ui, sans-serif';
  ctx.fillText('SPACE HABITAT STUDIO — BEFORE VS. AFTER JUDGE TRADE-STUDY SUMMARY', 58, 52);
  ctx.fillStyle = '#475569';
  ctx.font = '500 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    `Baseline: ${leftSnap.name}  →  Candidate: ${rightSnap.name}  •  NASA-STD-3001 Verification`,
    58,
    76
  );

  // 4 Executive KPI Cards
  const scoreDelta = rightSnap.report.score - leftSnap.report.score;
  const leftIssues = leftSnap.report.criticalCount + leftSnap.report.warningCount;
  const rightIssues = rightSnap.report.criticalCount + rightSnap.report.warningCount;
  const issuesResolved = leftIssues - rightIssues;
  const timeSavedSec =
    leftSnap.report.egress.overallReachable && rightSnap.report.egress.overallReachable
      ? Number(
          (
            leftSnap.report.egress.worstCaseTimeSec - rightSnap.report.egress.worstCaseTimeSec
          ).toFixed(1)
        )
      : 0;
  const egressSummary =
    !leftSnap.report.egress.overallReachable && rightSnap.report.egress.overallReachable
      ? `UNBLOCKED (${rightSnap.report.egress.worstCaseDistanceM.toFixed(1)}m / ${rightSnap.report.egress.worstCaseTimeSec}s)`
      : rightSnap.report.egress.overallReachable
        ? `${rightSnap.report.egress.worstCaseDistanceM.toFixed(1)}m (${timeSavedSec >= 0 ? `-${timeSavedSec}s saved` : `+${Math.abs(timeSavedSec)}s`})`
        : 'BLOCKED';

  const kpis = [
    {
      title: 'READINESS SCORE DELTA',
      main: `${leftSnap.report.score} → ${rightSnap.report.score} / 100`,
      sub: `${scoreDelta >= 0 ? '+' : ''}${scoreDelta} pts NASA-STD-3001 readiness`,
      accent: scoreDelta >= 0 ? '#059669' : '#E11D48',
    },
    {
      title: 'WORST A* EGRESS & TIME SAVED',
      main: egressSummary,
      sub: `Baseline: ${
        leftSnap.report.egress.overallReachable
          ? `${leftSnap.report.egress.worstCaseDistanceM.toFixed(1)}m (${leftSnap.report.egress.worstCaseTimeSec}s)`
          : 'BLOCKED'
      }`,
      accent: '#0284C7',
    },
    {
      title: 'VOL / MASS / LAUNCH COST',
      main: `${rightSnap.report.grossVolumeM3}m³ • ${(rightSnap.report.estimatedMassKg / 1000).toFixed(1)}t • $${rightSnap.report.estimatedLaunchCostM}M`,
      sub: `Δ Cost: ${
        rightSnap.report.estimatedLaunchCostM - leftSnap.report.estimatedLaunchCostM >= 0 ? '+' : ''
      }${(rightSnap.report.estimatedLaunchCostM - leftSnap.report.estimatedLaunchCostM).toFixed(1)}M`,
      accent: '#475569',
    },
    {
      title: 'VIOLATIONS RESOLVED',
      main: `${Math.max(0, issuesResolved)} Resolved (${rightIssues} remaining)`,
      sub: `Critical: ${leftSnap.report.criticalCount} → ${rightSnap.report.criticalCount} • Warn: ${leftSnap.report.warningCount} → ${rightSnap.report.warningCount}`,
      accent: rightSnap.report.criticalCount === 0 ? '#059669' : '#D97706',
    },
  ];

  kpis.forEach((k, idx) => {
    const cx = 36 + idx * 384;
    const cy = 122;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx, cy, 368, 128, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = k.accent;
    ctx.fillRect(cx + 16, cy + 16, 4, 96);

    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 12px Inter, system-ui, sans-serif';
    ctx.fillText(k.title, cx + 30, cy + 36);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(k.main.slice(0, 28), cx + 30, cy + 72);

    ctx.fillStyle = '#475569';
    ctx.font = '500 13px Inter, system-ui, sans-serif';
    ctx.fillText(k.sub.slice(0, 44), cx + 30, cy + 104);
  });

  // Side-by-Side 2D Hull Floorplan Schematics (Deck 1)
  const drawMiniFloorplan = (snap: LayoutSnapshot, ox: number, oy: number, w: number, h: number, tag: string) => {
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(ox, oy, w, h, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 16px Inter, system-ui, sans-serif';
    ctx.fillText(`${tag}: ${snap.name} (${snap.report.score}/100)`, ox + 20, oy + 32);

    const hullW = snap.mission.hull.type === 'surface_dome' ? snap.mission.hull.diameter : snap.mission.hull.length;
    const hullD = snap.mission.hull.diameter;
    const scale = Math.min((w - 80) / Math.max(1, hullW), (h - 95) / Math.max(1, hullD));
    const hx = ox + (w - hullW * scale) / 2;
    const hy = oy + 52 + (h - 72 - hullD * scale) / 2;

    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(hx, hy, hullW * scale, hullD * scale, 18);
    ctx.fill();
    ctx.stroke();

    for (const z of snap.zones.filter((item) => item.deck === 0)) {
      const zx = hx + z.x * scale;
      const zy = hy + z.y * scale;
      const zw = z.width * scale;
      const zh = z.height * scale;
      ctx.fillStyle = '#E0F2FE';
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(zx, zy, zw, zh, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(z.label.slice(0, 16), zx + 6, zy + Math.min(zh - 6, 18));
    }
  };

  drawMiniFloorplan(leftSnap, 36, 274, 750, 586, 'BEFORE');
  drawMiniFloorplan(rightSnap, 814, 274, 750, 586, 'AFTER');

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'space-habitat-judge-summary.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, 'image/png');
}

export function printJudgeComparisonPdf(leftSnap: LayoutSnapshot, rightSnap: LayoutSnapshot) {
  const scoreDelta = rightSnap.report.score - leftSnap.report.score;
  const leftIssues = leftSnap.report.criticalCount + leftSnap.report.warningCount;
  const rightIssues = rightSnap.report.criticalCount + rightSnap.report.warningCount;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Judge Trade-Study Summary — Space Habitat Studio</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 28px; }
    h1 { font-size: 20px; margin: 0 0 6px; }
    .sub { font-size: 12px; color: #475569; font-family: ui-monospace, monospace; margin-bottom: 18px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 20px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; background: #f8fafc; }
    .k { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .v { font-size: 18px; font-weight: 700; font-family: ui-monospace, monospace; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; text-transform: uppercase; font-size: 11px; }
  </style>
</head>
<body>
  <h1>SPACE HABITAT STUDIO — BEFORE VS. AFTER JUDGE SUMMARY</h1>
  <div class="sub">Baseline: ${escapeHtml(leftSnap.name)} → Candidate: ${escapeHtml(rightSnap.name)}</div>
  <div class="grid">
    <div class="card"><div class="k">Readiness Score Delta</div><div class="v">${leftSnap.report.score} → ${rightSnap.report.score} (${scoreDelta >= 0 ? '+' : ''}${scoreDelta} pts)</div></div>
    <div class="card"><div class="k">Violations Resolved</div><div class="v">${Math.max(0, leftIssues - rightIssues)} Resolved (${rightIssues} open)</div></div>
    <div class="card"><div class="k">Worst A* Egress &amp; Time</div><div class="v">${leftSnap.report.egress.overallReachable ? `${leftSnap.report.egress.worstCaseDistanceM.toFixed(1)}m (${leftSnap.report.egress.worstCaseTimeSec}s)` : 'BLOCKED'} → ${rightSnap.report.egress.overallReachable ? `${rightSnap.report.egress.worstCaseDistanceM.toFixed(1)}m (${rightSnap.report.egress.worstCaseTimeSec}s)` : 'BLOCKED'}</div></div>
    <div class="card"><div class="k">Gross Vol / Mass / Launch</div><div class="v">${rightSnap.report.grossVolumeM3}m³ • ${(rightSnap.report.estimatedMassKg / 1000).toFixed(1)}t • $${rightSnap.report.estimatedLaunchCostM}M</div></div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }, 150);
  }
}
