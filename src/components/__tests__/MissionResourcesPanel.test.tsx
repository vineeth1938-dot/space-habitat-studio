import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { useHabitatStore } from '../../store/habitatStore';
import { MissionResourcesPanel } from '../MissionResourcesPanel';

// Server rendering otherwise reads Zustand's initial snapshot instead of the configured study.
vi.mock('../../store/habitatStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../store/habitatStore')>();
  return {
    ...actual,
    useHabitatStore: Object.assign(() => actual.useHabitatStore.getState(), actual.useHabitatStore),
  };
});

it('reports stored oxygen as sufficient without generation, and flags a real shortage', () => {
  const initialState = useHabitatStore.getState();
  const render = () => renderToStaticMarkup(<MissionResourcesPanel onEditMission={() => {}} />);
  try {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
    useHabitatStore.getState().updateMission({ crewSize: 6, durationDays: 30 });
    useHabitatStore.getState().initResourcesPreset('open_loop_table1');
    expect(useHabitatStore.getState().mission.resources?.o2GenerationCapacityKgPerDay).toBe(0);
    expect(render()).toContain('Oxygen (O2): mission demand and reserves met');

    useHabitatStore.getState().updateResources({ storedOxygenKg: 0 });
    expect(render()).toContain('Oxygen (O2): demand or reserve shortfall');
  } finally {
    useHabitatStore.setState(initialState, true);
  }
});
