import React, { useEffect } from 'react';
import { Box, Maximize2, ShieldAlert, Sparkles } from 'lucide-react';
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
import { useHabitatStore } from './store/habitatStore';

export const App: React.FC = () => {
  const {
    activeView,
    viewportMode,
    mobileDrawer,
    report,
    setViewportMode,
    setMobileDrawer,
    runAutoOptimize,
    fetchLiveWeather,
    refreshAiStatus,
  } = useHabitatStore();

  useEffect(() => {
    void fetchLiveWeather();
    void refreshAiStatus();
  }, [fetchLiveWeather, refreshAiStatus]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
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
        {!isFullScreen3DWalk && <TopBar />}
        {!isFullScreen3DWalk && <JudgeTourBanner />}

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

            {/* Mobile Slide-Over Drawers */}
            {mobileDrawer !== 'none' && (
              <div
                className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-xs lg:hidden flex"
                onClick={() => setMobileDrawer('none')}
              >
                <div
                  className={`h-full shadow-xl ${mobileDrawer === 'right' ? 'ml-auto' : ''}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {mobileDrawer === 'left' ? (
                    <LeftSidebar isMobileDrawer />
                  ) : (
                    <EngineeringInspector isMobileDrawer />
                  )}
                </div>
              </div>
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
                    <span>Zones</span>
                  </button>
                  <button
                    type="button"
                    onClick={runAutoOptimize}
                    className="rounded-full px-2.5 py-1 inline-flex items-center gap-1 bg-sky-600 text-white text-[11px] font-semibold shadow-xs cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Optimize</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setMobileDrawer('right')}
                  className="pointer-events-auto frosted-pill rounded-full px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  <ShieldAlert className="w-3 h-3 text-amber-600" />
                  <span>{report.score}/100</span>
                </button>
              </div>

              {viewportMode === '2d' ? (
                <div className="flex-1 w-full h-full min-h-0 relative">
                  <ErrorBoundary panelName="2D Blueprint Viewport">
                    <Floorplan2D />
                  </ErrorBoundary>

                  {/* Idea C: Rounded Frosted-White Live 3D Picture-in-Picture Corner Card */}
                  <div
                    data-testid="pip-3d-card"
                    className="hidden sm:block absolute bottom-3 right-3 z-20 w-[248px] h-[156px] xl:w-[292px] xl:h-[184px] rounded-2xl p-1.5 frosted-pill shadow-lg"
                  >
                    <div className="w-full h-full rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-slate-900/5">
                      <ErrorBoundary panelName="Live 3D Corner Preview">
                        <Viewport3D pipMode />
                      </ErrorBoundary>
                    </div>
                  </div>

                  {/* Mobile Quick Expand 3D Pill (<640px) */}
                  <button
                    type="button"
                    onClick={() => setViewportMode('3d')}
                    className="sm:hidden absolute bottom-3 right-2.5 z-20 frosted-pill rounded-full px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3 text-sky-700" />
                    <span>Expand 3D</span>
                  </button>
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
