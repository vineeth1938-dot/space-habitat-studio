import React, { useEffect, useRef } from 'react';
import { Box, ShieldAlert } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { LeftSidebar } from './components/LeftSidebar';
import { Floorplan2D } from './components/Floorplan2D';
import { Viewport3D } from './components/Viewport3D';
import { EngineeringInspector } from './components/EngineeringInspector';
import { CompareView } from './components/CompareView';
import { SolarStormView } from './components/SolarStormView';
import { JudgeTourBanner } from './components/JudgeTourBanner';
import { AuditReportModal } from './components/AuditReportModal';
import { BudgetBuilderModal } from './components/BudgetBuilderModal';
import { CustomModuleModal } from './components/CustomModuleModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { keepDialogFocus } from './components/StudioModal';
import { useShallow } from 'zustand/react/shallow';
import { useHabitatStore } from './store/habitatStore';

function WorkspaceDrawer({ side, onClose }: { side: 'left' | 'right'; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    const desktop = window.matchMedia('(min-width: 1024px)');
    if (desktop.matches) {
      useHabitatStore.getState().setMobileDrawer('none');
      return;
    }
    const closeOnDesktop = () => {
      if (desktop.matches) useHabitatStore.getState().setMobileDrawer('none');
    };
    desktop.addEventListener('change', closeOnDesktop);
    dialog?.showModal();
    return () => {
      desktop.removeEventListener('change', closeOnDesktop);
      dialog?.close();
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);
  return (
    <dialog ref={dialogRef} aria-label={side === 'left' ? 'Design settings' : 'Layout checks and improvement'}
      onCancel={onClose} onKeyDown={keepDialogFocus} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={`m-0 h-dvh max-h-none max-w-[90vw] bg-white p-0 shadow-xl backdrop:bg-slate-900/35 ${side === 'right' ? 'left-auto right-0' : ''}`}>
      {side === 'left' ? <LeftSidebar isMobileDrawer /> : <EngineeringInspector isMobileDrawer />}
    </dialog>
  );
}

export const App: React.FC = () => {
  const {
    activeView,
    viewportMode,
    mobileDrawer,
    score,
    setMobileDrawer,
    fetchLiveWeather,
    refreshAiStatus,
  } = useHabitatStore(
    useShallow((s) => ({
      activeView: s.activeView,
      viewportMode: s.viewportMode,
      mobileDrawer: s.mobileDrawer,
      score: s.report.score,
      setMobileDrawer: s.setMobileDrawer,
      fetchLiveWeather: s.fetchLiveWeather,
      refreshAiStatus: s.refreshAiStatus,
    }))
  );

  useEffect(() => {
    void fetchLiveWeather();
    void refreshAiStatus();
  }, [fetchLiveWeather, refreshAiStatus]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }

      const state = useHabitatStore.getState();
      if (e.key === 'Escape') {
        if (state.budgetModalOpen) {
          state.setBudgetModalOpen(false);
        } else if (state.auditModalOpen) {
          state.setAuditModalOpen(false);
        } else if (state.mobileDrawer !== 'none') {
          state.setMobileDrawer('none');
        } else if (state.selectedZoneId || state.highlightedZoneIds.length > 0) {
          state.selectZone(null);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) state.redo();
        else state.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        state.redo();
      } else if (e.key.toLowerCase() === 'r' && state.selectedZoneId && state.activeView === 'studio') {
        e.preventDefault();
        state.rotateZone(state.selectedZoneId);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        state.selectedZoneId &&
        state.activeView === 'studio'
      ) {
        e.preventDefault();
        state.deleteZone(state.selectedZoneId);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isFullScreen3DWalk = activeView === 'studio' && viewportMode === '3d';

  return (
    <ErrorBoundary panelName="Space Habitat Studio">
      <div className="h-dvh w-screen flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)] overflow-hidden">
        <TopBar />
        <JudgeTourBanner />

        {isFullScreen3DWalk && (
          <main className="flex-1 w-full h-full min-h-0 relative">
            <ErrorBoundary panelName="3D Cabin Walkthrough">
              <Viewport3D fullScreenWalk />
            </ErrorBoundary>
          </main>
        )}

        {activeView === 'studio' && !isFullScreen3DWalk && (
          <div className="flex-1 flex min-h-0 overflow-hidden relative">
            {/* Desktop Collapsible Left Panel (~220px) */}
            <div className="hidden lg:flex h-full">
              <ErrorBoundary panelName="Zones & Mission Panel">
                <LeftSidebar />
              </ErrorBoundary>
            </div>

            {mobileDrawer !== 'none' && (
              <WorkspaceDrawer side={mobileDrawer} onClose={() => setMobileDrawer('none')} />
            )}

            {/* Center Drafting & Split Workspace */}
            <main className="flex-1 flex flex-col min-w-0 min-h-0 relative bg-[var(--surface-canvas)]">
              {/* Mobile Quick-Access Floating Pills */}
              <div className="lg:hidden absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between pointer-events-none">
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => setMobileDrawer('left')}
                    className="frosted-pill rounded-full px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                  >
                    <Box className="w-3 h-3 text-sky-700" />
                    <span>Design</span>
                  </button>
                </div>

                <button
                  type="button"
                  aria-label={`Checks, modeled layout score ${score} of 100`}
                  onClick={() => setMobileDrawer('right')}
                  className="pointer-events-auto frosted-pill rounded-full px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  <ShieldAlert className="w-3 h-3 text-amber-600" />
                  <span>Checks {score}/100</span>
                </button>
              </div>

              {viewportMode === '2d' ? (
                <div className="flex-1 w-full h-full min-h-0 relative">
                  <ErrorBoundary panelName="2D Blueprint Viewport">
                    <Floorplan2D />
                  </ErrorBoundary>

                </div>
              ) : (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="h-[52%] w-full min-h-0 border-b border-[var(--border-subtle)]">
                    <ErrorBoundary panelName="2D Blueprint Viewport">
                      <Floorplan2D />
                    </ErrorBoundary>
                  </div>
                  <div className="h-[48%] w-full min-h-0">
                    <ErrorBoundary panelName="3D Cabin Viewport">
                      <Viewport3D />
                    </ErrorBoundary>
                  </div>
                </div>
              )}
            </main>

            {/* Desktop Collapsible Right Panel (~260px) */}
            <div className="hidden lg:flex h-full">
              <ErrorBoundary panelName="Engineering Inspector">
                <EngineeringInspector />
              </ErrorBoundary>
            </div>
          </div>
        )}

        {activeView === 'compare' && (
          <ErrorBoundary panelName="Compare Mode">
            <CompareView />
          </ErrorBoundary>
        )}

        {activeView === 'weather' && (
          <ErrorBoundary panelName="Solar-Flare Stress Test">
            <SolarStormView />
          </ErrorBoundary>
        )}

        <AuditReportModal />
        <CustomModuleModal />
        <BudgetBuilderModal />
      </div>
    </ErrorBoundary>
  );
};

export default App;
