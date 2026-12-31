/**
 * CivicAI application root: global providers + the route table (BUILD_SPEC 5.5).
 *
 * Providers (outermost first): MotionConfig (honours prefers-reduced-motion for every framer-motion
 * animation) -> Theme -> Config -> Toast -> Auth -> Notification -> Realtime -> Confirm -> RouterProvider.
 * Auth sits inside Toast so it can announce an expired session; Notification needs Auth to know whom to poll.
 *
 * Routing: `createBrowserRouter` (data router). Every page is code-split with React.lazy, so a visitor only
 * downloads the screens they open; the layouts render <Suspense> around their <Outlet />, so the shell stays
 * visible while a page chunk loads. Each area has a pathless child route with `errorElement`, which keeps the
 * layout on screen when a page crashes; the root errorElement is the last resort.
 */
import { LazyMotion, MotionConfig } from 'framer-motion'
import { Suspense, lazy } from 'react'
import { Navigate, Outlet, RouterProvider, createBrowserRouter, useParams } from 'react-router-dom'
import {
  GuestRoute,
  ProtectedRoute,
  PublicLayout,
  RouteErrorBoundary,
  ScrollToTop,
} from '@/components/layout'
import { ConfirmProvider } from '@/components/ui/ConfirmProvider'
import { PageLoader } from '@/components/ui/PageLoader'
import { AuthProvider } from '@/context/AuthContext'
import { ConfigProvider } from '@/context/ConfigContext'
import { NotificationProvider } from '@/context/NotificationContext'
import { RealtimeProvider } from '@/context/RealtimeContext'
import { I18nProvider } from '@/context/I18nContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { ToastProvider } from '@/context/ToastContext'
import { PUBLIC_PAGES } from '@/routes/publicPages'
import { setNavigator } from '@/services/api'
import { STORAGE_KEYS, storage } from '@/utils/storage'

/* ---- Public pages ---- */
/** /citizen/complaints/:id/track -> the details page's updates (tracking merged into it, redesign phase 5). */
function TrackRedirect() {
  const { id } = useParams()
  return <Navigate to={`/citizen/complaints/${id}#timeline`} replace />
}

// The signed-in shell (sidebar, top bar, command palette, notification bell) is its own chunk, so public pages do
// not download it. With a saved session it starts loading at once, in parallel with the entry, instead of after it.
// Animation features (layout, drag, gestures) are fetched after start-up; components use the small `m` shell.
const loadMotionFeatures = () => import('@/components/motion/features').then((module) => module.default)

const loadDashboardLayout = () => import('@/components/layout/DashboardLayout')
const DashboardLayout = lazy(loadDashboardLayout)
if (storage.get(STORAGE_KEYS.refreshToken) || storage.get(STORAGE_KEYS.accessToken)) loadDashboardLayout()

// Preloadable: main.jsx loads the current one before taking over from its pre-rendered first paint.
const LandingPage = PUBLIC_PAGES['/']
const AboutPage = PUBLIC_PAGES['/about']
const HowItWorksPage = PUBLIC_PAGES['/how-it-works']
const ContactPage = PUBLIC_PAGES['/contact']
const LoginPage = PUBLIC_PAGES['/login']
const RegisterPage = PUBLIC_PAGES['/register']
const NotFoundPage = lazy(() => import('@/pages/public/NotFoundPage'))
const UnauthorizedPage = lazy(() => import('@/pages/public/UnauthorizedPage'))

/* ---- Citizen ---- */
const CitizenDashboard = lazy(() => import('@/pages/citizen/CitizenDashboard'))
const SubmitComplaint = lazy(() => import('@/pages/citizen/SubmitComplaint'))
const MyComplaints = lazy(() => import('@/pages/citizen/MyComplaints'))
const CitizenComplaintsMap = lazy(() => import('@/pages/citizen/ComplaintsMap'))
const ComplaintDetails = lazy(() => import('@/pages/citizen/ComplaintDetails'))
const FeedbackPage = lazy(() => import('@/pages/citizen/FeedbackPage'))

/* ---- Officer ---- */
const OfficerDashboard = lazy(() => import('@/pages/officer/OfficerDashboard'))
const AssignedComplaints = lazy(() => import('@/pages/officer/AssignedComplaints'))
const JobMap = lazy(() => import('@/pages/officer/JobMap'))
const OfficerComplaintDetails = lazy(() => import('@/pages/officer/OfficerComplaintDetails'))
const ResolutionUpdate = lazy(() => import('@/pages/officer/ResolutionUpdate'))
const ResolutionVerification = lazy(() => import('@/pages/officer/ResolutionVerification'))

/* ---- Admin ---- */
const AdminDashboard = lazy(() => import('@/pages/admin/AdminDashboard'))
const AllComplaints = lazy(() => import('@/pages/admin/AllComplaints'))
const ComplaintManagement = lazy(() => import('@/pages/admin/ComplaintManagement'))
const DuplicateReview = lazy(() => import('@/pages/admin/DuplicateReview'))
const UserManagement = lazy(() => import('@/pages/admin/UserManagement'))
const OfficerManagement = lazy(() => import('@/pages/admin/OfficerManagement'))
const DepartmentManagement = lazy(() => import('@/pages/admin/DepartmentManagement'))
const AIAnalytics = lazy(() => import('@/pages/admin/AIAnalytics'))
const HotspotMap = lazy(() => import('@/pages/admin/HotspotMap'))
const CityMap = lazy(() => import('@/pages/admin/CityMap'))
const VisionWorkspace = lazy(() => import('@/pages/admin/VisionWorkspace'))
const FeedbackAnalytics = lazy(() => import('@/pages/admin/FeedbackAnalytics'))
const Reports = lazy(() => import('@/pages/admin/Reports'))
const SystemSettings = lazy(() => import('@/pages/admin/SystemSettings'))
const AuditLogs = lazy(() => import('@/pages/admin/AuditLogs'))

/* ---- Shared (used under every role prefix) ---- */
const AskComplaints = lazy(() => import('@/pages/shared/AskComplaints'))
const ProfilePage = lazy(() => import('@/pages/shared/ProfilePage'))
const NotificationsPage = lazy(() => import('@/pages/shared/NotificationsPage'))

/** Root route element: scroll handling for every navigation + a last-resort Suspense boundary. */
function RootLayout() {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={<PageLoader fullScreen />}>
        <Outlet />
      </Suspense>
    </>
  )
}

/**
 * A role area (`/citizen`, `/officer`, `/admin`): guarded by role, rendered in the dashboard shell,
 * `/<role>` redirects to `/<role>/dashboard`, unknown sub-paths show NotFound inside the shell.
 */
function roleArea(role, children) {
  return {
    path: role,
    element: (
      <ProtectedRoute roles={[role]}>
        <DashboardLayout />
      </ProtectedRoute>
    ),
    children: [
      {
        errorElement: <RouteErrorBoundary />,
        children: [
          { index: true, element: <Navigate to={`/${role}/dashboard`} replace /> },
          ...children,
          { path: 'profile', element: <ProfilePage /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  }
}

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        element: <PublicLayout />,
        children: [
          {
            errorElement: <RouteErrorBoundary />,
            children: [
              { index: true, element: <LandingPage /> },
              { path: 'about', element: <AboutPage /> },
              // Features was merged into How it works (redesign phase 5); old links still land on the right page.
              { path: 'features', element: <Navigate to="/how-it-works" replace /> },
              { path: 'how-it-works', element: <HowItWorksPage /> },
              { path: 'contact', element: <ContactPage /> },
              {
                element: <GuestRoute />,
                children: [
                  { path: 'login', element: <LoginPage /> },
                  { path: 'register', element: <RegisterPage /> },
                ],
              },
              { path: 'unauthorized', element: <UnauthorizedPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
      roleArea('citizen', [
        { path: 'dashboard', element: <CitizenDashboard /> },
        { path: 'report', element: <SubmitComplaint /> },
        { path: 'complaints', element: <MyComplaints /> },
        { path: 'map', element: <CitizenComplaintsMap /> },
        { path: 'complaints/:id', element: <ComplaintDetails /> },
        // Tracking merged into the details page (redesign phase 5): old links land on its updates.
        { path: 'complaints/:id/track', element: <TrackRedirect /> },
        { path: 'feedback', element: <FeedbackPage /> },
      ]),
      roleArea('officer', [
        { path: 'dashboard', element: <OfficerDashboard /> },
        { path: 'complaints', element: <AssignedComplaints /> },
        { path: 'ask', element: <AskComplaints /> },
        { path: 'map', element: <JobMap /> },
        { path: 'complaints/:id', element: <OfficerComplaintDetails /> },
        { path: 'complaints/:id/resolve', element: <ResolutionUpdate /> },
        { path: 'complaints/:id/verify', element: <ResolutionVerification /> },
      ]),
      roleArea('admin', [
        { path: 'dashboard', element: <AdminDashboard /> },
        { path: 'complaints', element: <AllComplaints /> },
        { path: 'complaints/:id', element: <ComplaintManagement /> },
        { path: 'duplicates', element: <DuplicateReview /> },
        { path: 'ask', element: <AskComplaints /> },
        { path: 'users', element: <UserManagement /> },
        { path: 'officers', element: <OfficerManagement /> },
        { path: 'departments', element: <DepartmentManagement /> },
        { path: 'ai-analytics', element: <AIAnalytics /> },
        { path: 'vision', element: <VisionWorkspace /> },
        { path: 'hotspots', element: <HotspotMap /> },
        { path: 'map', element: <CityMap /> },
        { path: 'feedback', element: <FeedbackAnalytics /> },
        { path: 'reports', element: <Reports /> },
        { path: 'settings', element: <SystemSettings /> },
        { path: 'audit-logs', element: <AuditLogs /> },
      ]),
    ],
  },
])

// Session-expiry redirects from the API layer stay inside the SPA (no full page reload).
setNavigator((to) => router.navigate(to, { replace: true }))

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadMotionFeatures}>
      <ThemeProvider>
        <I18nProvider>
        <ConfigProvider>
          <ToastProvider>
            <AuthProvider>
              <NotificationProvider>
                <RealtimeProvider>
                  <ConfirmProvider>
                    <RouterProvider router={router} />
                  </ConfirmProvider>
                </RealtimeProvider>
              </NotificationProvider>
            </AuthProvider>
          </ToastProvider>
        </ConfigProvider>
        </I18nProvider>
      </ThemeProvider>
      </LazyMotion>
    </MotionConfig>
  )
}
