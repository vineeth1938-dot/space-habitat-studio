import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  path.resolve('e2e_screenshots');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.text();
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        if (msg.params?.type === 'error') {
          const text = (msg.params.args || [])
            .map((a) => a.value ?? a.description ?? '')
            .join(' ');
          this.consoleErrors.push(text);
        }
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await sleep(300);
  }

  async screenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SCREENSHOT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  }

  close() {
    this.ws.close();
  }
}

async function main() {
  const previewProc = spawn('npx', ['vite', 'preview', '--port', '4173', '--host', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const chromeDir = '/tmp/shs-chrome-profile-' + Date.now();
  const chromeProc = spawn(
    '/usr/bin/google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-dev-shm-usage',
      `--user-data-dir=${chromeDir}`,
      '--remote-debugging-port=9222',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  try {
    await waitForHttp('http://127.0.0.1:4173/');
    const targetsJson = await waitForHttp('http://127.0.0.1:9222/json');
    const targets = JSON.parse(targetsJson);
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('No Chrome page target found');

    const cdp = new CdpSession(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // 1. Desktop 1440x900 Idea C Default Verification (2D CAD + Live 3D Corner PiP Card)
    await cdp.setViewport(1440, 900, false);
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4173/' });
    await sleep(1100);

    const initialState = await cdp.eval(`(() => {
      const pipCard = document.querySelector('[data-testid="pip-3d-card"]');
      const pipCanvas = pipCard?.querySelector('canvas');
      const pipRect = pipCard?.getBoundingClientRect();
      const svg = document.querySelector('svg');
      const expandBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Expand 3D'));
      const scoreMatch = document.body.innerText.match(/(\\d+)\\s*\\/\\s*100/);
      const bodyText = document.body.innerText;
      return {
        hasSvg: Boolean(svg),
        hasPipCanvas: Boolean(pipCanvas),
        pipWidth: pipRect ? Math.round(pipRect.width) : 0,
        pipHeight: pipRect ? Math.round(pipRect.height) : 0,
        hasExpand3D: Boolean(expandBtn),
        has3MetricRow:
          bodyText.includes('Volume') &&
          bodyText.includes('Acoustics') &&
          bodyText.includes('Bio-Sep'),
        score: scoreMatch ? Number(scoreMatch[1]) : -1,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);

    console.log('[Gate 4] Initial 1440x900 Idea C 2D + Live 3D PiP state:', initialState);
    if (
      !initialState.hasSvg ||
      !initialState.hasPipCanvas ||
      initialState.pipWidth !== 320 ||
      initialState.pipHeight !== 200 ||
      !initialState.hasExpand3D ||
      !initialState.has3MetricRow
    ) {
      throw new Error(
        'Expected Idea C 2D workspace with 320x200 Live 3D PiP card, Expand 3D button, and 3-metric row: ' +
          JSON.stringify(initialState)
      );
    }
    if (initialState.overflowX) {
      throw new Error('Horizontal overflow detected at 1440x900');
    }

    // Expand first audit checklist row to verify expandable 1-line rules
    await cdp.eval(`(() => {
      const ruleBtn = document.querySelector('button[aria-expanded="false"]');
      ruleBtn?.click();
    })()`);
    await sleep(180);
    await cdp.screenshot('01-frosted-2d-baseline-1440x900.png');

    // 2. Cycle all 4 Historical Reference Presets via <select>
    const presetScores = await cdp.eval(`(async () => {
      const sel = document.querySelector('select[aria-label="Habitat Preset"]');
      const ids = ['cramped-faulty-baseline', 'iss-destiny-node', 'transhab-mars-inflatable', 'artemis-lunar-dome'];
      const scores = {};
      for (const id of ids) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, id);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 120));
        const m = document.body.innerText.match(/(\\d+)\\s*\\/\\s*100/);
        scores[id] = m ? Number(m[1]) : -1;
      }
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, 'cramped-faulty-baseline');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      return scores;
    })()`);
    console.log('[Gate 4] Preset Readiness Scores:', presetScores);
    if (
      presetScores['iss-destiny-node'] < 85 ||
      presetScores['transhab-mars-inflatable'] < 85 ||
      presetScores['artemis-lunar-dome'] < 85
    ) {
      throw new Error('Heritage preset scored below 85: ' + JSON.stringify(presetScores));
    }

    // 3. Real Pointer Drag + Keyboard Rotate (R) + Undo/Redo on 2D Floorplan
    const zoneBox = await cdp.eval(`(() => {
      const el = document.querySelector('[data-zone-id="cq-1"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!zoneBox) throw new Error('Could not locate zone cq-1 in 2D SVG');

    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: zoneBox.x,
      y: zoneBox.y,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: zoneBox.x + 28,
      y: zoneBox.y + 14,
      button: 'left',
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: zoneBox.x + 28,
      y: zoneBox.y + 14,
      button: 'left',
      clickCount: 1,
    });
    await sleep(150);

    await cdp.eval(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    })()`);
    await sleep(150);

    // 4. Auto-Optimize Layout in 2D CAD
    const optResult = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('button'));
      const beforeMatch = document.body.innerText.match(/(\\d+)\\s*\\/\\s*100/);
      const beforeScore = beforeMatch ? Number(beforeMatch[1]) : 0;
      btns.find(b => b.textContent?.includes('Auto-Optimize'))?.click();
      await new Promise(r => setTimeout(r, 300));
      const afterMatch = document.body.innerText.match(/(\\d+)\\s*\\/\\s*100/);
      const afterScore = afterMatch ? Number(afterMatch[1]) : 0;
      const hasToast = document.body.innerText.includes('Optimized in');
      return { beforeScore, afterScore, hasToast };
    })()`);
    console.log('[Gate 4] Auto-Optimize result:', optResult);
    if (optResult.afterScore <= optResult.beforeScore || !optResult.hasToast) {
      throw new Error('Auto-Optimize failed to strictly improve score or show delta toast');
    }

    // 4a. Right-Click Point A (Start) -> Left-Click Point B (Destination) Custom A* Walkthrough Path
    const hullFloorTargets = await cdp.eval(`(() => {
      const floorRect = document.querySelector('svg rect[fill="#F9FBFD"]');
      const r = floorRect.getBoundingClientRect();
      const emptyPts = [];
      for (const fx of [0.16, 0.28, 0.42, 0.56, 0.72, 0.84]) {
        for (const fy of [0.5, 0.35, 0.65]) {
          const x = Math.round(r.left + r.width * fx);
          const y = Math.round(r.top + r.height * fy);
          const el = document.elementFromPoint(x, y);
          if (el && !el.closest('[data-zone-id]') && el.closest('svg')) {
            emptyPts.push({ x, y });
          }
        }
      }
      return {
        pointA: emptyPts[0] || { x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2) },
        pointB:
          emptyPts[emptyPts.length - 1] || {
            x: Math.round(r.right - 30),
            y: Math.round(r.top + r.height / 2),
          },
      };
    })()`);

    // Right-click on walkable corridor floor -> drops Green Point A
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: hullFloorTargets.pointA.x,
      y: hullFloorTargets.pointA.y,
      button: 'right',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: hullFloorTargets.pointA.x,
      y: hullFloorTargets.pointA.y,
      button: 'right',
      clickCount: 1,
    });
    await sleep(160);

    // Left-click on empty walkable corridor floor -> drops Coral Point B
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: hullFloorTargets.pointB.x,
      y: hullFloorTargets.pointB.y,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: hullFloorTargets.pointB.x,
      y: hullFloorTargets.pointB.y,
      button: 'left',
      clickCount: 1,
    });
    await sleep(220);

    const customABState = await cdp.eval(`(() => ({
      hasResetChip: document.body.innerText.includes('Reset A/B • Default Egress'),
    }))()`);
    console.log('[Gate 4] Custom A->B floorplan state:', customABState);
    if (!customABState.hasResetChip) {
      throw new Error('Right-click Point A / Left-click Point B did not activate custom A->B route chip');
    }
    await cdp.screenshot('02-frosted-2d-optimized-1440x900.png');

    // 4b. Click "Expand 3D" in Live 3D Corner PiP -> Full-Screen "3D Walk" Mode (Sidebars hidden, 100% WebGL Cabin)
    const walkState = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('button'));
      btns.find(b => b.textContent?.includes('Expand 3D'))?.click();
      await new Promise(r => setTimeout(r, 450));
      const canvas = document.querySelector('canvas');
      const aside = document.querySelector('aside');
      const r = canvas?.getBoundingClientRect();
      return {
        hasCanvas: Boolean(canvas && r && r.width >= 1435 && r.height >= 895),
        sidebarsHidden: aside === null,
        hasWalkABBtn: document.body.innerText.includes('Walk A→B Path'),
      };
    })()`);
    console.log('[Gate 4] Full-screen 3D Walk state via Expand 3D:', walkState);
    if (!walkState.hasCanvas || !walkState.sidebarsHidden || !walkState.hasWalkABBtn) {
      throw new Error('Expand 3D did not enter 100% full-screen 3D Walk with Walk A->B Path HUD');
    }
    await cdp.screenshot('03-frosted-3d-walk-day-1440x900.png');

    // Test Sleep circadian lighting transition
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Sleep')?.click();
    })()`);
    await sleep(550);
    await cdp.screenshot('03b-frosted-3d-walk-sleep-1440x900.png');

    // Return to Day + test Orbit architectural cutaway
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      btns.find(b => b.textContent?.trim() === 'Day')?.click();
      btns.find(b => b.textContent?.includes('Orbit'))?.click();
    })()`);
    await sleep(500);
    await cdp.screenshot('03c-frosted-3d-orbit-1440x900.png');

    // Test Walk A->B Path to completion inside the 3D cabin
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Walk A→B Path'))?.click();
    })()`);
    await sleep(3600);
    await cdp.screenshot('03d-frosted-3d-egress-complete-1440x900.png');

    // Switch back to 2D via centered top pill, test Reset A/B chip, then test Split mode
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '2D')?.click();
    })()`);
    await sleep(250);
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Reset A/B • Default Egress'))?.click();
    })()`);
    await sleep(150);
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Split'))?.click();
    })()`);
    await sleep(350);
    await cdp.screenshot('03e-frosted-split-1440x900.png');
    await cdp.eval(`(() => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('2D CAD'))?.click();
    })()`);
    await sleep(150);

    // 5. Solar-Flare Stress Test (X10 Extreme SPE)
    const stormCheck = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('header button'));
      btns.find(b => b.textContent?.includes('Solar Storm'))?.click();
      await new Promise(r => setTimeout(r, 200));
      const allBtns = Array.from(document.querySelectorAll('button'));
      allBtns.find(b => b.textContent?.includes('X10 Extreme SPE'))?.click();
      await new Promise(r => setTimeout(r, 250));
      const upper = document.body.innerText.toUpperCase();
      return {
        hasWaterWall: upper.includes('TRANSHAB WATER-WALL'),
        hasVerdict: upper.includes('CREW SURVIVABILITY VERDICT'),
      };
    })()`);
    console.log('[Gate 4] Solar Storm X10 check:', stormCheck);
    if (!stormCheck.hasWaterWall || !stormCheck.hasVerdict) {
      throw new Error('Solar Storm view missing Water-Wall or Survivability Verdict');
    }
    await cdp.screenshot('04-solar-storm-x10-1440x900.png');

    // 6. Side-by-Side Compare Mode + Check Unblocked Egress delta badge
    const compareCheck = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('header button'));
      btns.find(b => b.textContent?.includes('Compare'))?.click();
      await new Promise(r => setTimeout(r, 250));
      return {
        hasUnblocked: document.body.innerText.includes('UNBLOCKED'),
      };
    })()`);
    console.log('[Gate 4] Compare Mode check:', compareCheck);
    await cdp.screenshot('05-compare-mode-1440x900.png');

    // 7. Export NASA-STD-3001 Audit Modal + Escape close
    const auditCheck = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('header button'));
      btns.find(b => b.textContent?.includes('Export'))?.click();
      await new Promise(r => setTimeout(r, 200));
      const dialogOpen = Boolean(document.querySelector('[role="dialog"]'));
      return { dialogOpen };
    })()`);
    if (!auditCheck.dialogOpen) throw new Error('Audit Report Modal failed to open');
    await cdp.screenshot('06-audit-modal-1440x900.png');

    await cdp.eval(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    })()`);
    await sleep(150);

    // 8. Laptop Projector 1280x720 Verification + Judge Demo Mode
    await cdp.setViewport(1280, 720, false);
    const projectorCheck = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('header button'));
      btns.find(b => b.textContent?.includes('Demo Tour'))?.click();
      await new Promise(r => setTimeout(r, 300));
      return {
        tourVisible: document.body.innerText.includes('1. Faulty Baseline'),
        overflowX: document.documentElement.scrollWidth > 1280,
        overflowY: document.documentElement.scrollHeight > 720,
      };
    })()`);
    console.log('[Gate 4] Projector 1280x720 check:', projectorCheck);
    if (!projectorCheck.tourVisible || projectorCheck.overflowX) {
      throw new Error('1280x720 layout overflow or missing Demo Tour banner');
    }
    await cdp.screenshot('07-studio-judge-tour-1280x720.png');

    // Dismiss Judge Tour & test Mobile 390x844 Studio + Compare
    await cdp.eval(`(() => {
      document.querySelector('button[aria-label="Exit Judge Demo Walkthrough"]')?.click();
    })()`);
    await cdp.setViewport(390, 844, true);
    await sleep(300);
    const mobileCheck = await cdp.eval(`(() => ({
      overflowX: document.documentElement.scrollWidth > 390,
    }))()`);
    console.log('[Gate 4] Mobile 390x844 check:', mobileCheck);
    if (mobileCheck.overflowX) throw new Error('Mobile 390x844 horizontal overflow');
    await cdp.screenshot('08-mobile-studio-390x844.png');

    await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('header button'));
      btns.find(b => b.textContent?.includes('Compare'))?.click();
      await new Promise(r => setTimeout(r, 250));
    })()`);
    await cdp.screenshot('09-mobile-compare-390x844.png');

    console.log('[Gate 4] Console Errors:', cdp.consoleErrors.length);
    console.log('[Gate 4] Page Errors:', cdp.pageErrors.length);

    if (cdp.consoleErrors.length > 0 || cdp.pageErrors.length > 0) {
      throw new Error(
        `Runtime errors detected! Console: ${JSON.stringify(cdp.consoleErrors)} Page: ${JSON.stringify(cdp.pageErrors)}`
      );
    }

    cdp.close();
    console.log('[Gate 4] ALL E2E INTERACTIONS & VIEWPORTS PASSED WITH 0 ERRORS!');
  } finally {
    previewProc.kill('SIGKILL');
    chromeProc.kill('SIGKILL');
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[Gate 4 FAILED]', err);
  process.exit(1);
});
