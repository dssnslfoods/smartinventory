import { useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/authStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import { AppLayout } from '@/components/layout/AppLayout';
import { ForcedPasswordChangeGate } from '@/components/ForcedPasswordChangeGate';

// ─── Eager-loaded (always-on critical path) ─────────────────────────────────
// LoginPage stays eager so the very first paint is fast for unauthenticated
// users; AppLayout is part of the shell and already imported above.
import { LoginPage } from '@/pages/LoginPage';

// ─── Lazy-loaded routes — each becomes its own chunk ────────────────────────
// Pattern: lazy(() => import('...').then(m => ({ default: m.NamedExport })))
// This converts named exports to default for React.lazy.
const DashboardPage       = lazy(() => import('@/pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const StockOnHandPage     = lazy(() => import('@/pages/StockOnHandPage').then(m => ({ default: m.StockOnHandPage })));
const MovementHistoryPage = lazy(() => import('@/pages/MovementHistoryPage').then(m => ({ default: m.MovementHistoryPage })));
const AlertsPage          = lazy(() => import('@/pages/AlertsPage').then(m => ({ default: m.AlertsPage })));
const ValuationPage       = lazy(() => import('@/pages/ValuationPage').then(m => ({ default: m.ValuationPage })));
const ReportsPage         = lazy(() => import('@/pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const SmartReportPage     = lazy(() => import('@/pages/SmartReportPage').then(m => ({ default: m.SmartReportPage })));
const AskMePage           = lazy(() => import('@/pages/AskMePage').then(m => ({ default: m.AskMePage })));
const LotInventoryPage    = lazy(() => import('@/pages/LotInventoryPage').then(m => ({ default: m.LotInventoryPage })));
const ImportPage          = lazy(() => import('@/pages/admin/ImportPage').then(m => ({ default: m.ImportPage })));
const SettingsPage        = lazy(() => import('@/pages/admin/SettingsPage').then(m => ({ default: m.SettingsPage })));
const AuditLogPage        = lazy(() => import('@/pages/admin/AuditLogPage').then(m => ({ default: m.AuditLogPage })));
const UsersPage           = lazy(() => import('@/pages/admin/UsersPage').then(m => ({ default: m.UsersPage })));
const PermissionsPage     = lazy(() => import('@/pages/admin/PermissionsPage').then(m => ({ default: m.PermissionsPage })));
const VVMatrixGuidePage   = lazy(() => import('@/pages/admin/VVMatrixGuidePage').then(m => ({ default: m.VVMatrixGuidePage })));
const SuperAdminLayout    = lazy(() => import('@/pages/superadmin/SuperAdminLayout').then(m => ({ default: m.SuperAdminLayout })));
const SuperAdminDashboardPage = lazy(() => import('@/pages/superadmin/DashboardPage'));
const CompaniesPage       = lazy(() => import('@/pages/superadmin/CompaniesPage'));
const SuperAdminUsersPage = lazy(() => import('@/pages/superadmin/UsersPage'));
const FeaturesPage        = lazy(() => import('@/pages/superadmin/FeaturesPage'));
const TransactionTypesPage = lazy(() => import('@/pages/superadmin/TransactionTypesPage'));
const SuperAdminModulesPage = lazy(() => import('@/pages/superadmin/ModulesPage'));

// ─── Module platform ────────────────────────────────────────────────────────
const FishLandingPage     = lazy(() => import('@/pages/FishLandingPage').then(m => ({ default: m.FishLandingPage })));
const ModuleSelectPage    = lazy(() => import('@/pages/ModuleSelectPage').then(m => ({ default: m.ModuleSelectPage })));
const ModuleAccessPage    = lazy(() => import('@/pages/admin/ModuleAccessPage').then(m => ({ default: m.ModuleAccessPage })));

// ─── Fish MRP module (P1 Foundation) ────────────────────────────────────────
const FishLayout             = lazy(() => import('@/pages/fish/FishLayout').then(m => ({ default: m.FishLayout })));
const ManualPage             = lazy(() => import('@/pages/ManualPage'));
const FishManualPage         = lazy(() => import('@/pages/fish/FishManualPage'));
const FishManualV2Page       = lazy(() => import('@/pages/fish/FishManualV2Page'));
const FishHomePage           = lazy(() => import('@/pages/fish/FishHomePage'));
const MasterSpeciesPage      = lazy(() => import('@/pages/fish/MasterSpeciesPage'));
const MasterProcessingPage   = lazy(() => import('@/pages/fish/MasterProcessingPage'));
const MasterDepotsPage       = lazy(() => import('@/pages/fish/MasterDepotsPage'));
const MasterCustomersPage    = lazy(() => import('@/pages/fish/MasterCustomersPage'));
const MasterWeightClassesPage = lazy(() => import('@/pages/fish/MasterWeightClassesPage'));
const MasterCutOptionsPage   = lazy(() => import('@/pages/fish/MasterCutOptionsPage'));
const MasterLabelFormatsPage = lazy(() => import('@/pages/fish/MasterLabelFormatsPage'));
const FishSettingsPage       = lazy(() => import('@/pages/fish/FishSettingsPage'));
const FishNotificationsPage  = lazy(() => import('@/pages/fish/FishNotificationsPage'));
const FishAuditLogPage       = lazy(() => import('@/pages/fish/FishAuditLogPage'));
const FishLotsPage           = lazy(() => import('@/pages/fish/FishLotsPage'));
const FishLotNewPage         = lazy(() => import('@/pages/fish/FishLotNewPage'));
const FishLotDetailPage      = lazy(() => import('@/pages/fish/FishLotDetailPage'));
const FishPoolPage           = lazy(() => import('@/pages/fish/FishPoolPage'));
// Flow v2, R2 (migration_v57) — picked per company by FlowSwitch
const FishLotNewV2Page       = lazy(() => import('@/pages/fish/FishLotNewV2Page'));
const FishLotDetailV2Page    = lazy(() => import('@/pages/fish/FishLotDetailV2Page'));
const FishPoolV2Page         = lazy(() => import('@/pages/fish/FishPoolV2Page'));
// Flow v2, R3 (migration_v58)
const FishPricingV2Page      = lazy(() => import('@/pages/fish/FishPricingV2Page'));
const FishSellableV2Page     = lazy(() => import('@/pages/fish/FishSellableV2Page'));
// Flow v2, R4 (migration_v59) — bookings exist under v2 only
const FishBookingsV2Page     = lazy(() => import('@/pages/fish/FishBookingsV2Page'));
const FishBookingNewV2Page   = lazy(() => import('@/pages/fish/FishBookingNewV2Page'));
const FishBookingDetailV2Page = lazy(() => import('@/pages/fish/FishBookingDetailV2Page'));
// Flow v2, R5 (migration_v60)
const FishOrdersV2Page       = lazy(() => import('@/pages/fish/FishOrdersV2Page'));
const FishOrderNewV2Page     = lazy(() => import('@/pages/fish/FishOrderNewV2Page'));
const FishOrderDetailV2Page  = lazy(() => import('@/pages/fish/FishOrderDetailV2Page'));
const FishPricingPage        = lazy(() => import('@/pages/fish/FishPricingPage'));
const FishPriceRulesPage     = lazy(() => import('@/pages/fish/FishPriceRulesPage'));
const FishSellablePage       = lazy(() => import('@/pages/fish/FishSellablePage'));
const FishDemandsPage        = lazy(() => import('@/pages/fish/FishDemandsPage'));
const FishAllocationsPage    = lazy(() => import('@/pages/fish/FishAllocationsPage'));
const FishAllocateNewPage    = lazy(() => import('@/pages/fish/FishAllocateNewPage'));
const FishOrdersPage         = lazy(() => import('@/pages/fish/FishOrdersPage'));
const FishOrderNewPage       = lazy(() => import('@/pages/fish/FishOrderNewPage'));
const FishOrderDetailPage    = lazy(() => import('@/pages/fish/FishOrderDetailPage'));
const FishProductionPage     = lazy(() => import('@/pages/fish/FishProductionPage'));
const FishProductionDetailPage = lazy(() => import('@/pages/fish/FishProductionDetailPage'));
const FishProductionV2Page   = lazy(() => import('@/pages/fish/FishProductionV2Page'));
const FishProductionDetailV2Page = lazy(() => import('@/pages/fish/FishProductionDetailV2Page'));
const FishDeliveriesPage     = lazy(() => import('@/pages/fish/FishDeliveriesPage'));
const FishDeliveryDetailPage = lazy(() => import('@/pages/fish/FishDeliveryDetailPage'));
const FishDashboardPage      = lazy(() => import('@/pages/fish/FishDashboardPage'));
const FishDashboardV2Page    = lazy(() => import('@/pages/fish/FishDashboardV2Page'));
const FishDeliveryPrintPage  = lazy(() => import('@/pages/fish/FishDeliveryPrintPage'));
// Flow v2, R7 (migration_v62)
const FishDeliveriesV2Page      = lazy(() => import('@/pages/fish/FishDeliveriesV2Page'));
const FishDeliveryDetailV2Page  = lazy(() => import('@/pages/fish/FishDeliveryDetailV2Page'));
const FishDeliveryPrintV2Page   = lazy(() => import('@/pages/fish/FishDeliveryPrintV2Page'));
const FishInvoicePrintPage      = lazy(() => import('@/pages/fish/FishInvoicePrintPage'));
const FishDeliveryLabelsV2Page  = lazy(() => import('@/pages/fish/FishDeliveryLabelsV2Page'));

import type { PermissionKey } from '@/types/auth';
import { ModuleLanding, RequireModule } from '@/components/ModuleGate';
import { FlowSwitch } from '@/components/fish/FlowSwitch';
import type { FishRole } from '@/types/modules';

// ─── Suspense fallback ──────────────────────────────────────────────────────
function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[60vh]" aria-label="Loading page">
      <div className="w-10 h-10 border-3 border-[var(--color-primary)] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      // Keep fetched data in memory for 30 min after a query goes unused so
      // returning to a page renders instantly from cache (no reload spinner).
      gcTime: 30 * 60 * 1000,
      // Don't refetch every time the browser tab regains focus — staleTime
      // already governs freshness on navigation. Avoids a refetch storm /
      // re-render burst when the user alt-tabs back. (No logic change.)
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// ── Route guards ──────────────────────────────────────────────────────────────

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuthStore();

  if (!isSupabaseConfigured()) return <>{children}</>;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ backgroundColor: 'var(--bg)' }}>
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-[var(--color-primary)] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p style={{ color: 'var(--text-muted)' }}>Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/** Requires the user to be active (profile.is_active) */
function ActiveUserRoute({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useAuthStore();

  if (!isSupabaseConfigured()) return <>{children}</>;
  if (loading) return null;
  if (profile && !profile.is_active) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ backgroundColor: 'var(--bg)' }}>
        <div className="text-center p-8">
          <p className="text-lg font-semibold mb-2" style={{ color: 'var(--text)' }}>บัญชีถูกระงับ</p>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>ติดต่อผู้ดูแลระบบเพื่อเปิดใช้งาน</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

/** Requires the user to have a specific permission (or be admin/super_admin) */
function RequirePermission({
  permission,
  children,
}: {
  permission: PermissionKey;
  children: React.ReactNode;
}) {
  const { hasPermission, loading } = useAuthStore();
  if (!isSupabaseConfigured()) return <>{children}</>;
  if (loading) return null;
  if (!hasPermission(permission)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/**
 * Requires one of the given Fish MRP roles (migration_v12 user_module_roles).
 * RLS is the real boundary — this keeps the wrong role off a page that would
 * only render empty tables for them.
 */
function RequireFishRole({
  roles,
  children,
}: {
  roles: readonly FishRole[];
  children: React.ReactNode;
}) {
  const { moduleRole, loading } = useAuthStore();
  if (!isSupabaseConfigured()) return <>{children}</>;
  if (loading) return null;
  const role = moduleRole('fish_mrp') as FishRole | null;
  if (!role || !roles.includes(role)) return <Navigate to="/fish" replace />;
  return <>{children}</>;
}

/** Requires super_admin role */
function RequireSuperAdmin({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useAuthStore();
  if (!isSupabaseConfigured()) return <>{children}</>;
  if (loading) return null;
  if (profile && profile.role !== 'super_admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

// ── App ───────────────────────────────────────────────────────────────────────

function App() {
  const { initialize } = useAuthStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* Public SmartFishFlow landing page for prospects; no sign-in */}
          <Route path="/smartfishflow" element={<Suspense fallback={null}><FishLandingPage /></Suspense>} />

          {/* Super Admin routes (separate layout) */}
          <Route
            path="/superadmin/*"
            element={
              <ProtectedRoute>
                <RequireSuperAdmin>
                  <Suspense fallback={<PageLoader />}>
                    <SuperAdminLayout>
                      <Suspense fallback={<PageLoader />}>
                        <Routes>
                          <Route path="/"         element={<SuperAdminDashboardPage />} />
                          <Route path="/companies" element={<CompaniesPage />} />
                          <Route path="/users"     element={<SuperAdminUsersPage />} />
                          <Route path="/features"  element={<FeaturesPage />} />
                          <Route path="/modules"   element={<SuperAdminModulesPage />} />
                          <Route path="/transaction-types" element={<TransactionTypesPage />} />
                        </Routes>
                      </Suspense>
                    </SuperAdminLayout>
                  </Suspense>
                </RequireSuperAdmin>
              </ProtectedRoute>
            }
          />

          {/* Module launcher + post-login dispatcher (no module shell) */}
          <Route
            path="/modules"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <Suspense fallback={<PageLoader />}>
                      <ModuleSelectPage />
                    </Suspense>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />
          <Route
            path="/home"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <ModuleLanding />
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />

          {/* Fish MRP delivery note (FR-6.2) — same guards, no shell: only the A4 sheets print */}
          <Route
            path="/fish/deliveries/:id/print"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <RequireModule module="fish_mrp">
                      <RequireFishRole roles={['logistics', 'ho_sales', 'executive', 'admin', 'sales']}>
                        <Suspense fallback={<PageLoader />}>
                          <FlowSwitch v1={<FishDeliveryPrintPage />} v2={<FishDeliveryPrintV2Page />} />
                        </Suspense>
                      </RequireFishRole>
                    </RequireModule>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />
          {/* Flow v2 invoice (FR2-6.7, v68) — no shell: only the A4 sheet prints */}
          <Route
            path="/fish/invoices/:id/print"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <RequireModule module="fish_mrp">
                      <RequireFishRole roles={['logistics', 'ho_sales', 'executive', 'admin', 'sales']}>
                        <Suspense fallback={<PageLoader />}>
                          <FlowSwitch v1={<Navigate to="/fish" replace />} v2={<FishInvoicePrintPage />} />
                        </Suspense>
                      </RequireFishRole>
                    </RequireModule>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />
          {/* Flow v2 box labels (FR2-6.4) — no shell: only the stickers print */}
          <Route
            path="/fish/deliveries/:id/labels"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <RequireModule module="fish_mrp">
                      <RequireFishRole roles={['logistics', 'admin']}>
                        <Suspense fallback={<PageLoader />}>
                          <FlowSwitch v1={<Navigate to="/fish" replace />} v2={<FishDeliveryLabelsV2Page />} />
                        </Suspense>
                      </RequireFishRole>
                    </RequireModule>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />

          {/* Fish MRP module — SRS_Fish_MRP.md (own shell, own roles) */}
          <Route
            path="/fish/*"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                    <RequireModule module="fish_mrp">
                      <Suspense fallback={<PageLoader />}>
                        <FishLayout>
                          <Suspense fallback={<PageLoader />}>
                            <Routes>
                              <Route path="/"              element={<FishHomePage />} />
                              <Route path="/notifications" element={<FishNotificationsPage />} />
                              <Route path="/manual"        element={<FlowSwitch v1={<FishManualPage />} v2={<FishManualV2Page />} />} />
                              <Route
                                path="/master/species"
                                element={<RequireFishRole roles={['admin']}><MasterSpeciesPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/processing"
                                element={<RequireFishRole roles={['admin']}><MasterProcessingPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/depots"
                                element={<RequireFishRole roles={['admin']}><MasterDepotsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/weight-classes"
                                element={<RequireFishRole roles={['admin']}><MasterWeightClassesPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/cut-options"
                                element={<RequireFishRole roles={['admin']}><MasterCutOptionsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/labels"
                                element={<RequireFishRole roles={['admin']}><MasterLabelFormatsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/master/customers"
                                element={<RequireFishRole roles={['admin', 'sales']}><MasterCustomersPage /></RequireFishRole>}
                              />
                              <Route
                                path="/settings"
                                element={<RequireFishRole roles={['admin']}><FishSettingsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/audit"
                                element={<RequireFishRole roles={['admin']}><FishAuditLogPage /></RequireFishRole>}
                              />
                              {/* P2 — Module 1.0 (SRS section 7) */}
                              <Route
                                path="/lots"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'executive', 'admin']}><FishLotsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/lots/new"
                                element={<RequireFishRole roles={['purchase', 'admin']}><FlowSwitch v1={<FishLotNewPage />} v2={<FishLotNewV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/lots/:id"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishLotDetailPage />} v2={<FishLotDetailV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/pool"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'production', 'executive', 'admin']}><FlowSwitch v1={<FishPoolPage />} v2={<FishPoolV2Page />} /></RequireFishRole>}
                              />
                              {/* P3 — Module 2.0 (SRS section 7; /sellable added, migration_v28 decision 2) */}
                              <Route
                                path="/pricing"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishPricingPage />} v2={<FishPricingV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/pricing/rules"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishPriceRulesPage />} v2={<Navigate to="/fish/pricing" replace />} /></RequireFishRole>}
                              />
                              <Route
                                path="/sellable"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'sales', 'executive', 'admin']}><FlowSwitch v1={<FishSellablePage />} v2={<FishSellableV2Page />} /></RequireFishRole>}
                              />
                              {/* Flow v2, R4 — Module 3.0 v2 (SRS v2 5.3); a v1 company goes back to the overview */}
                              <Route
                                path="/bookings"
                                element={<RequireFishRole roles={['sales', 'purchase', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<Navigate to="/fish" replace />} v2={<FishBookingsV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/bookings/new"
                                element={<RequireFishRole roles={['sales', 'admin']}><FlowSwitch v1={<Navigate to="/fish" replace />} v2={<FishBookingNewV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/bookings/:id"
                                element={<RequireFishRole roles={['sales', 'purchase', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<Navigate to="/fish" replace />} v2={<FishBookingDetailV2Page />} /></RequireFishRole>}
                              />
                              {/* P4 — Module 3.0 (SRS section 7). /allocations/new checks allocator_roles itself. */}
                              <Route
                                path="/demands"
                                element={<RequireFishRole roles={['sales', 'purchase', 'ho_sales', 'executive', 'admin']}><FishDemandsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/allocations"
                                element={<RequireFishRole roles={['sales', 'purchase', 'ho_sales', 'executive', 'admin']}><FishAllocationsPage /></RequireFishRole>}
                              />
                              <Route
                                path="/allocations/new"
                                element={<RequireFishRole roles={['purchase', 'ho_sales', 'executive', 'admin']}><FishAllocateNewPage /></RequireFishRole>}
                              />
                              {/* P5 — Module 4.0 (SRS section 7) */}
                              <Route
                                path="/orders"
                                element={<RequireFishRole roles={['sales', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishOrdersPage />} v2={<FishOrdersV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/orders/new"
                                element={<RequireFishRole roles={['sales', 'admin']}><FlowSwitch v1={<FishOrderNewPage />} v2={<FishOrderNewV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/orders/:id"
                                element={<RequireFishRole roles={['sales', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishOrderDetailPage />} v2={<FishOrderDetailV2Page />} /></RequireFishRole>}
                              />
                              {/* P6 — Module 5.0 (SRS section 7) */}
                              <Route
                                path="/production"
                                element={<RequireFishRole roles={['production', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishProductionPage />} v2={<FishProductionV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/production/:id"
                                element={<RequireFishRole roles={['production', 'ho_sales', 'executive', 'admin']}><FlowSwitch v1={<FishProductionDetailPage />} v2={<FishProductionDetailV2Page />} /></RequireFishRole>}
                              />
                              {/* P7 — Module 6.0 (SRS section 7) */}
                              <Route
                                path="/deliveries"
                                element={<RequireFishRole roles={['logistics', 'ho_sales', 'executive', 'admin', 'sales']}><FlowSwitch v1={<FishDeliveriesPage />} v2={<FishDeliveriesV2Page />} /></RequireFishRole>}
                              />
                              <Route
                                path="/deliveries/:id"
                                element={<RequireFishRole roles={['logistics', 'ho_sales', 'executive', 'admin', 'sales']}><FlowSwitch v1={<FishDeliveryDetailPage />} v2={<FishDeliveryDetailV2Page />} /></RequireFishRole>}
                              />
                              {/* P8 — Module 7.0 (SRS section 7) */}
                              <Route
                                path="/dashboard"
                                element={<RequireFishRole roles={['executive', 'ho_sales', 'admin']}><FlowSwitch v1={<FishDashboardPage />} v2={<FishDashboardV2Page />} /></RequireFishRole>}
                              />
                              <Route path="*" element={<Navigate to="/fish" replace />} />
                            </Routes>
                          </Suspense>
                        </FishLayout>
                      </Suspense>
                    </RequireModule>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />

          {/* Smart Inventory module (the original app, at the root) */}
          <Route
            path="/*"
            element={
              <ProtectedRoute>
                <ActiveUserRoute>
                  <ForcedPasswordChangeGate>
                  <RequireModule module="inventory">
                  <AppLayout>
                    <Suspense fallback={<PageLoader />}>
                      <Routes>
                        <Route path="/" element={<DashboardPage />} />

                      <Route path="/stock"     element={<RequirePermission permission="menu.stock"><StockOnHandPage /></RequirePermission>} />
                      <Route path="/movement"  element={<RequirePermission permission="menu.movement"><MovementHistoryPage /></RequirePermission>} />
                      <Route path="/alerts"    element={<RequirePermission permission="menu.alerts"><AlertsPage /></RequirePermission>} />
                      <Route path="/valuation" element={<RequirePermission permission="menu.valuation"><ValuationPage /></RequirePermission>} />
                      <Route path="/reports"   element={<RequirePermission permission="menu.reports"><ReportsPage /></RequirePermission>} />
                      <Route path="/smart-report" element={<RequirePermission permission="menu.smart_report"><SmartReportPage /></RequirePermission>} />
                      <Route path="/ask-me"       element={<RequirePermission permission="menu.ask_me"><AskMePage /></RequirePermission>} />
                      <Route path="/lots"      element={<RequirePermission permission="menu.lots"><LotInventoryPage /></RequirePermission>} />

                      <Route path="/manual"    element={<ManualPage />} />

                      <Route path="/admin/import"       element={<RequirePermission permission="menu.admin.import"><ImportPage /></RequirePermission>} />
                      <Route path="/admin/settings"     element={<RequirePermission permission="menu.admin.settings"><SettingsPage /></RequirePermission>} />
                      <Route path="/admin/users"        element={<RequirePermission permission="menu.admin.users"><UsersPage /></RequirePermission>} />
                      <Route path="/admin/permissions"  element={<RequirePermission permission="menu.admin.users"><PermissionsPage /></RequirePermission>} />
                      <Route path="/admin/modules"      element={<RequirePermission permission="menu.admin.users"><ModuleAccessPage /></RequirePermission>} />
                      <Route path="/admin/audit"        element={<RequirePermission permission="menu.admin.audit"><AuditLogPage /></RequirePermission>} />
                      <Route path="/admin/vv-guide"    element={<RequirePermission permission="menu.admin.settings"><VVMatrixGuidePage /></RequirePermission>} />
                      </Routes>
                    </Suspense>
                  </AppLayout>
                  </RequireModule>
                  </ForcedPasswordChangeGate>
                </ActiveUserRoute>
              </ProtectedRoute>
            }
          />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
