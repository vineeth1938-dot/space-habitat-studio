import { afterEach, expect, it, vi } from 'vitest';
import { HABITAT_PRESETS } from '../../data/presets';

const params = { mission: HABITAT_PRESETS[0].mission, zones: HABITAT_PRESETS[0].zones, activeDeck: 0 };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([200, 405])('handles an HTML response with status %i without exposing its markup', async (status) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html><h1>405 Not Allowed</h1></html>', { status })));
  const { runAiSafetyAnalysis } = await import('../aiClient');
  const error = await runAiSafetyAnalysis(params).catch(error => error);
  expect(error).toMatchObject({ code: 'INVALID_RESPONSE', status });
  expect(error.message).not.toContain('<html>');
});

it('does not send AI requests to unconfigured GitHub Pages hosting', async () => {
  vi.stubEnv('VITE_API_BASE_URL', '');
  vi.stubGlobal('window', { location: { hostname: 'example.github.io' } });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const client = await import('../aiClient');
  const status = await client.fetchAiStatus();
  expect(status).toMatchObject({ backendReachable: false, errorCode: 'BACKEND_NOT_CONFIGURED' });
  await expect(client.askHabitatCopilot({ ...params, question: 'Check this layout', history: [] })).rejects.toMatchObject({ code: 'BACKEND_NOT_CONFIGURED' });
  expect(fetch).not.toHaveBeenCalled();
});

it('uses the configured HTTPS backend from GitHub Pages', async () => {
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com/');
  vi.stubGlobal('window', { location: { hostname: 'example.github.io' } });
  const response = { aiAvailable: false, summary: 'Local checks only', findings: [] };
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)));
  vi.stubGlobal('fetch', fetch);
  const client = await import('../aiClient');
  expect(await client.runAiSafetyAnalysis(params)).toEqual(response);
  expect(fetch).toHaveBeenCalledWith('https://api.example.com/api/ai/analyze', expect.objectContaining({ method: 'POST' }));
});

it('preserves actionable JSON errors and rejects markup in error messages', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'RATE_LIMIT_EXCEEDED', message: 'Retry in 30 seconds.' }), { status: 429 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ message: '<html>proxy error</html>' }), { status: 502 }));
  vi.stubGlobal('fetch', fetch);
  const client = await import('../aiClient');
  await expect(client.runAiSafetyAnalysis(params)).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', status: 429, message: 'Retry in 30 seconds.' });
  await expect(client.runAiSafetyAnalysis(params)).rejects.toMatchObject({ status: 502, message: 'AI service request failed (HTTP 502). Please try again.' });
});

it.each(['null', '[]', '"unexpected"'])('rejects malformed success payload %s', async (body) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
  const client = await import('../aiClient');
  await expect(client.runAiSafetyAnalysis(params)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it('reports an invalid status response as unavailable without claiming AI readiness', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ unrelated: true }))));
  const client = await import('../aiClient');
  expect(await client.fetchAiStatus()).toMatchObject({ backendReachable: false, adaptionConfigured: false, adaptionReachable: false });
});
