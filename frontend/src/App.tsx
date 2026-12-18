import React, { Suspense, lazy, useEffect } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  useNavigate,
  Navigate,
  useLocation,
} from "react-router-dom";
import Login from "./components/Login";
import TenantGate from "./components/auth/TenantGate";
import OnboardingPending from "./components/auth/OnboardingPending";
// Tenant management (MULTI_TENANCY_TENANT_MANAGEMENT_PLAN.md §8)
const RegisterSchoolPage = lazy(() => import("./components/tenantMgmt/register/RegisterSchoolPage"));
const OnboardingTracker = lazy(() => import("./components/tenantMgmt/onboarding/OnboardingTracker"));
const PlatformConsole = lazy(() => import("./components/tenantMgmt/platform/PlatformConsole"));
const SwitchSchoolPage = lazy(() => import("./components/school/SwitchSchoolPage"));
const MyProjects = lazy(() => import("./components/sideProjects/MyProjects"));
const ProjectsMonitor = lazy(() => import("./components/sideProjects/monitor/ProjectsMonitor"));
const MarksCompletionPage = lazy(() => import("./components/marks/MarksCompletionPage"));
const MarksPerformancePage = lazy(() => import("./components/marks/MarksPerformancePage"));
const AssignedProjects = lazy(() => import("./components/sideProjects/AssignedProjects"));
const ProjectCustomers = lazy(() => import("./components/sideProjects/customers/CustomersPage"));
const SubscriptionPage = lazy(() => import("./components/tenantMgmt/account/SubscriptionPage"));
const SupportAccessPage = lazy(() => import("./components/tenantMgmt/account/SupportAccessPage"));
const SupportSessionLanding = lazy(() => import("./components/tenantMgmt/platform/SupportSessionLanding"));
import { isRegistrationSite, misHref, useRegistrationSiteHead } from "./utils/registrationSite";
const LandingPage = lazy(() => import("./components/landing/LandingPage"));
const DevelopersPage = lazy(() => import("./components/developers/DevelopersPage"));
const ParentDeskPage = lazy(() => import("./components/parentDesk/public/ParentDeskPage"));
const ParentTrackPage = lazy(() => import("./components/parentDesk/public/TrackPage"));
const ParentShortLink = lazy(() => import("./components/parentDesk/public/TrackPage").then((m) => ({ default: m.ShortLinkPage })));
const ParentDeskInbox = lazy(() => import("./components/parentDesk/staff/ParentDeskInbox"));
const StaffDocsPage = lazy(() => import("./components/docs/StaffDocsPage"));
import Profile from "./components/Profile";
import Dashboard from "./components/Dashboard";
import SuperAdminDashboard from "./components/SuperAdminDashboard";
import TeacherWelcome from "./components/TeacherWelcome";
import TeacherDashboard from "./components/teacher/TeacherDashboard";
import Permissions from "./components/Permissions";
import Users from "./components/Users";
import SystemLayout from "./components/SystemLayout";
import { useUser } from "./contexts/UserContext";
import { ToastProvider, useToast } from "./contexts/ToastContext";
import UpdateBanner from "./components/ui/UpdateBanner";
import CodePlaygroundHost from "./components/codePlayground/CodePlaygroundHost";
// The editor and runner load with the page, not with the app.
const CodePlaygroundPage = lazy(() => import("./components/codePlayground/CodePlaygroundPage"));
// My AI: people's own AI keys and which AI answers what (PERSONAL_AI_PROVIDERS_PLAN.md §9).
const MyAiPage = lazy(() => import("./components/myAi/MyAiPage"));
const OAuthConsentPage = lazy(() => import("./components/oauth/OAuthConsentPage"));
const OpenRouterCallback = lazy(() => import("./components/myAi/OpenRouterCallback"));
import DesktopUpdateBanner from "./components/apps/DesktopUpdateBanner";
import { NotificationProvider } from "./contexts/NotificationContext";
import { ConfirmProvider } from "./contexts/ConfirmContext";
import { ToastStore } from "./services/api";
import "./App.css";
import Documents from "./components/documents/Documents";
import Academics from "./components/Academics";
import TeacherAssignedSubjects from "./components/TeacherAssignedSubjects";
import MyStudents from "./components/MyStudents";
import MyEnrolledSubjects from "./components/MyEnrolledSubjects";
import ProgramUsersPage from "./components/ProgramUsersPage";
import ProgramAcademicPage from "./components/ProgramAcademicPage";
import ClassTeacherUsersPage from "./components/ClassTeacherUsersPage";
import ClassTeacherSubjectsPage from "./components/ClassTeacherSubjectsPage";
import ClassTeacherCalendarPage from "./components/ClassTeacherCalendarPage";
import Schools from "./components/Schools";
import Systems from "./components/Systems";
import SystemDetails from "./components/SystemDetails";
import SchemeOfWorkList from "./components/SchemeOfWorkList";
import SchemeOfWorkCalendar from "./components/SchemeOfWorkCalendar";
import AcademicCalendar from "./components/AcademicCalendar";
import DatabaseManagement from "./components/DatabaseManagement";
import AllTeachersSchemeOfWork from "./components/AllTeachersSchemeOfWork";
import SchemeDetails from "./components/SchemeDetails";
import ReportingModule from "./components/reporting/ReportingModule";
import AdminReporting from "./components/reporting/AdminReporting";
import MyMentor from "./components/reporting/MyMentor";
import MentoringHub from "./components/reporting/MentoringHub";
import { MenteeInboxPage, MenteeProfilePage } from "./components/reporting/MyMenteesPages";
import OfficeHoursHub from "./components/officeHours/OfficeHoursHub";
import ScheduleDetail from "./components/officeHours/ScheduleDetail";
import MyOfficeHours from "./components/officeHours/MyOfficeHours";
import OfficeHoursAdmin from "./components/officeHours/admin/OfficeHoursAdmin";
import DesktopToolsAdmin from "./components/desktopTools/DesktopToolsAdmin";
import FamilyTutor from "./components/desktopTools/FamilyTutor";
import SettingsPage from "./components/settings/SettingsPage";
import MyChildren from "./components/families/MyChildren";
import ImportParents from "./components/families/ImportParents";
import StaffCover from "./components/cover/StaffCover";
import EarlyWarning from "./components/earlyWarning/EarlyWarning";
import CompetencyMap from "./components/competency/CompetencyMap";
import MyCompetences from "./components/competency/MyCompetences";
import Safeguarding from "./components/safeguarding/Safeguarding";
import Wellbeing from "./components/safeguarding/Wellbeing";
import { Student360, Teacher360 } from "./components/officeHours/reports/Person360";
import { CheckInPage } from "./components/officeHours/CheckIn";
import { MetadataProvider } from "./contexts/MetadataContext";
import { AcademicPeriodProvider } from "./contexts/AcademicPeriodContext";
import SubjectDetailPage from "./components/curriculum/SubjectDetailPage";
import LessonNotesListPage from "./components/lessonNotes/LessonNotesListPage";
import LessonNoteEditorPage from "./components/lessonNotes/LessonNoteEditorPage";
import SharedLessonNotesPage from "./components/lessonNotes/SharedLessonNotesPage";
import SharedLessonNoteViewPage from "./components/lessonNotes/SharedLessonNoteViewPage";
import EnrollmentManager from "./components/enrollment/EnrollmentManager";
import SchemeVerifyPage from "./components/SchemeVerifyPage";
import MyLearningHome from "./components/elearning/learner/MyLearningHome";
import CoursePage from "./components/elearning/learner/CoursePage";
import MePage from "./components/elearning/learner/MePage";
import CourseBuilderPage from "./components/elearning/builder/CourseBuilderPage";
import LessonStudioPage from "./components/elearning/studio/LessonStudioPage";
import MyCoursesPage from "./components/elearning/builder/MyCoursesPage";
import ElearningAdminPage from "./components/elearning/admin/ElearningAdminPage";
import DevKitchenSink from "./components/elearning/DevKitchenSink";
import AccessStudio from "./components/access/AccessStudio";
import InsightsHub from "./components/access/InsightsHub";
import HomePage from "./components/home/HomePage";
import { ActivityRouterTracker } from "./vendor/nga-activity/react";
import AnalyticsRoutes from "./components/analytics/AnalyticsRoutes";
import MyActivity from "./components/analytics/MyActivity";
import ActivityNotice from "./components/analytics/ActivityNotice";
import RemindersPage from "./components/reminders/RemindersPage";
import AppsInstallerPage from "./components/apps/AppsInstallerPage";
import DesktopBrowserSignIn from "./components/DesktopBrowserSignIn";
import DesktopSignInComplete from "./components/DesktopSignInComplete";
import { AutoInstallPrompt } from "./components/apps/AutoInstallPrompt";
import { webAppInstallFits } from "./components/apps/desktopDownload";

const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <Login
      onLoginSuccess={() => {
        // Home is the post-login landing page for every user
        // (HOME_OVERVIEW_IMPLEMENTATION_PLAN.md).
        navigate("/home");
      }}
    />
  );
};

// Protected Route wrapper
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { isAuthenticated, isLoading } = useUser();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background-light dark:bg-background-dark">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // The school must be usable (pending -> /onboarding); see components/auth/TenantGate.tsx.
  return <TenantGate>{children}</TenantGate>;
};

// Public Route wrapper (redirects to dashboard if already logged in, unless explicit SSO request)
const PublicRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading } = useUser();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isSSORequest =
    searchParams.has("client_id") && searchParams.has("redirect_uri");

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background-light dark:bg-background-dark">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  // If logged in and NOT an SSO request, redirect to dashboard
  // If it IS an SSO request, let them through to the Login page which handles the consent UI
  if (isAuthenticated && !isSSORequest) {
    return <Navigate to="/home" replace />;
  }

  return <>{children}</>;
};

// System layout with sidebar for authenticated users
const SystemLayoutWrapper: React.FC<{
  children: React.ReactNode;
  fullWidth?: boolean;
}> = ({ children, fullWidth }) => {
  return (
    <SystemLayout showSidebar={true} fullWidth={fullWidth}>
      {children}
    </SystemLayout>
  );
};

// Dashboard page with sidebar
const DashboardPage: React.FC = () => {
  const { logout, user } = useUser();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  // Check if user has any role with SUPER_ADMIN_DASHBOARD permission
  const hasSuperAdminDashboard =
    user?.roles?.some((role) =>
      role.permissions?.some((perm) => perm.name === "SUPER_ADMIN_DASHBOARD"),
    ) || false;

  // Check if user has any role with TEACHER_DASHBOARD permission
  const hasTeacherDashboard =
    user?.roles?.some((role) =>
      role.permissions?.some((perm) => perm.name === "TEACHER_DASHBOARD"),
    ) || false;

  if (hasSuperAdminDashboard) {
    return <SuperAdminDashboard onLogout={handleLogout} />;
  }

  // A teacher's landing page is the welcome page: a greeting and their weekly
  // timetable. The figures and reminders live on /teacher-dashboard.
  if (hasTeacherDashboard) {
    return <TeacherWelcome onLogout={handleLogout} />;
  }

  return <Dashboard onLogout={handleLogout} />;
};

// Profile page with sidebar
const ProfilePage: React.FC = () => {
  return <Profile />;
};

// Documents page with sidebar
const DocumentsPage: React.FC = () => {
  return <Documents />;
};

// Academics page with sidebar
const AcademicsPage: React.FC = () => {
  return <Academics />;
};

// Teacher Assigned Subjects page with sidebar
const TeacherAssignedSubjectsPage: React.FC = () => {
  return <TeacherAssignedSubjects />;
};

// My Students page with sidebar
const MyStudentsPage: React.FC = () => {
  return <MyStudents />;
};

// Student's Enrolled Subjects page with sidebar
const MyEnrolledSubjectsPage: React.FC = () => {
  return <MyEnrolledSubjects />;
};

// Permissions page with sidebar
const PermissionsPage: React.FC = () => {
  return <Permissions />;
};

// Bulk subject enrollment page with sidebar
const EnrollmentPage: React.FC = () => {
  return <EnrollmentManager />;
};

// Users page with sidebar
const UsersPage: React.FC = () => {
  return <Users />;
};

// Program Users page with sidebar
const ProgramUsersPageWrapper: React.FC = () => {
  return <ProgramUsersPage />;
};

// Program Academic page with sidebar
const ProgramAcademicPageWrapper: React.FC = () => {
  return <ProgramAcademicPage />;
};

// Class Teacher Users page with sidebar
const ClassTeacherUsersPageWrapper: React.FC = () => {
  return <ClassTeacherUsersPage />;
};

// Class Teacher Subjects page with sidebar
const ClassTeacherSubjectsPageWrapper: React.FC = () => {
  return <ClassTeacherSubjectsPage />;
};

// Class Teacher Calendar page with sidebar — the weekly timetable of the
// class group the signed-in teacher is assigned to.
const ClassTeacherCalendarPageWrapper: React.FC = () => {
  return <ClassTeacherCalendarPage />;
};

// The public registration site (amashuri.com): a school starts at "/", the MIS
// lives on its own host -- any other path is sent there (utils/registrationSite.ts).
const LeaveForMis: React.FC = () => {
  const { pathname, search, hash } = useLocation();
  useEffect(() => {
    window.location.replace(misHref(`${pathname}${search}${hash}`));
  }, [pathname, search, hash]);
  return null;
};

const RegistrationSiteRoutes: React.FC = () => {
  useRegistrationSiteHead();
  return (
    <Routes>
      <Route path="/" element={<Suspense fallback={null}><LandingPage /></Suspense>} />
      <Route path="/register" element={<Suspense fallback={null}><RegisterSchoolPage /></Suspense>} />
      <Route path="/register-school" element={<Navigate to="/register" replace />} />
      <Route path="/developers" element={<Suspense fallback={null}><DevelopersPage /></Suspense>} />
      <Route path="/parents" element={<Suspense fallback={null}><ParentDeskPage /></Suspense>} />
      <Route path="/parents/track" element={<Suspense fallback={null}><ParentTrackPage /></Suspense>} />
      <Route path="/parents/:slug" element={<Suspense fallback={null}><ParentDeskPage /></Suspense>} />
      <Route path="/p/:token" element={<Suspense fallback={null}><ParentShortLink /></Suspense>} />
      <Route
        path="/onboarding"
        element={<Suspense fallback={null}><OnboardingTracker /></Suspense>}
      />
      <Route path="*" element={<LeaveForMis />} />
    </Routes>
  );
};

// Initialize toast store for API interceptor
const ToastInitializer: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { showToast } = useToast();

  useEffect(() => {
    ToastStore.setShowToast(showToast);
  }, [showToast]);

  return <>{children}</>;
};

function App() {
  return (
    <ToastProvider>
      <UpdateBanner />
      <DesktopUpdateBanner />
      {/* "Run" on lesson code and playground blocks open the Code Playground here. */}
      <CodePlaygroundHost />
      <ToastInitializer>
        <NotificationProvider>
        <ConfirmProvider>
        <MetadataProvider>
          <AcademicPeriodProvider>
          <Router basename="/">
            {/* Asks to install the web app on load, where NGA Desktop doesn't run
                (phones, tablets, Chromebooks). Computers get NGA Desktop at /apps. */}
            {webAppInstallFits() && !isRegistrationSite() && <AutoInstallPrompt />}
            {/* Page views → Usage & Monitoring (patterns only, never ids). */}
            <ActivityRouterTracker />
            <ActivityNotice />
            {isRegistrationSite() ? <RegistrationSiteRoutes /> : (
            <Routes>

            {/* Landing page */}
            <Route
              path="/"
              element={
                <PublicRoute>
                  <LoginPage />
                </PublicRoute>
              }
            />

            {/* About page */}
            <Route
              path="/about"
              element={
                <PublicRoute>
                  <LoginPage />
                </PublicRoute>
              }
            />

            {/* Contact page */}
            <Route
              path="/contact"
              element={
                <PublicRoute>
                  <LoginPage />
                </PublicRoute>
              }
            />

            {/* Login page — no public navbar/footer, fixed full-viewport layout */}
            <Route
              path="/login"
              element={
                <PublicRoute>
                  <LoginPage />
                </PublicRoute>
              }
            />

            {/* Password recovery now lives inline inside the Login split-screen shell */}
            <Route
              path="/password-recovery"
              element={<Navigate to="/login" replace />}
            />

            {/* Public Scheme of Work verification page — the destination of the QR code printed
                on every exported PDF. Deliberately unwrapped (no ProtectedRoute/PublicRoute):
                it must render identically for an anonymous scanner and a logged-in user. */}
            <Route path="/verify/:schemeId" element={<SchemeVerifyPage />} />

            {/* Tenant management: a school registers itself, then follows its application.
                /onboarding serves applicants (onboarding token) and, with ?status=suspended,
                a signed-in school that is not usable (OnboardingPending). */}
            <Route path="/register-school" element={<Suspense fallback={null}><RegisterSchoolPage /></Suspense>} />
            <Route path="/register" element={<Navigate to="/register-school" replace />} />
            <Route path="/support-session" element={<Suspense fallback={null}><SupportSessionLanding /></Suspense>} />
            <Route
              path="/onboarding"
              element={
                new URLSearchParams(window.location.search).get("status") === "suspended" ? (
                  <OnboardingPending />
                ) : (
                  <Suspense fallback={null}>
                    <OnboardingTracker />
                  </Suspense>
                )
              }
            />
            {/* Every NGA app sends people here to change school (TENANT_SWITCHING_PLAN.md A.4). */}
            <Route
              path="/switch-school"
              element={
                <Suspense fallback={null}>
                  <SwitchSchoolPage />
                </Suspense>
              }
            />
            <Route
              path="/platform/*"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <PlatformConsole />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings/subscription"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <SubscriptionPage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings/support"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <SupportAccessPage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Dashboard - protected with sidebar */}
            {/* Home -- what needs me across every module, today, and how my
                areas are doing. The post-login landing page for everyone. */}
            <Route
              path="/home"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <HomePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Install every NGA app from one place. Public on purpose: a new
                device can be set up before anyone signs in (docs/APP_LAUNCH.md). */}
            <Route path="/apps" element={<AppsInstallerPage />} />
            {/* Integration guide for partner developers: SSO, sync, reminders. Public. */}
            <Route path="/developers" element={<Suspense fallback={null}><DevelopersPage /></Suspense>} />
            <Route path="/parents" element={<Suspense fallback={null}><ParentDeskPage /></Suspense>} />
            <Route path="/parents/track" element={<Suspense fallback={null}><ParentTrackPage /></Suspense>} />
            <Route path="/parents/:slug" element={<Suspense fallback={null}><ParentDeskPage /></Suspense>} />
            <Route path="/p/:token" element={<Suspense fallback={null}><ParentShortLink /></Suspense>} />
            {/* NGA desktop app: sign in through the browser, Postman-style (public, unwrapped). */}
            <Route path="/desktop/signin" element={<DesktopBrowserSignIn />} />
            <Route path="/desktop/complete" element={<DesktopSignInComplete />} />
            {/* The NGA connector: someone's own Claude / ChatGPT asks to connect (public, unwrapped;
                it shows the sign-in form itself when needed). Backend services/mcp/routes.ts. */}
            <Route
              path="/oauth/authorize"
              element={
                <Suspense fallback={null}>
                  <OAuthConsentPage />
                </Suspense>
              }
            />

            {/* Code Playground -- write and run code in any language, full screen
                (no sidebar). CODE_PLAYGROUND_USE, every role by default. */}
            <Route
              path="/code-playground"
              element={
                <ProtectedRoute>
                  {/* A page among the others (sidebar + top bar); it can expand to the whole window. */}
                  <SystemLayoutWrapper fullWidth>
                    <Suspense fallback={<div className="my-4 h-[calc(100dvh-6rem)] rounded-2xl bg-white dark:bg-[#0d1117] animate-pulse" />}>
                      <CodePlaygroundPage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Reminders -- set up this device, Now & Next, what to be
                reminded of (REMINDERS_SOLUTION_PROPOSAL.md). Everyone. */}
            <Route
              path="/reminders"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <RemindersPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <DashboardPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Teacher Dashboard - the teacher's working board (KPIs, today,
                reminders). /dashboard stays the timetable welcome page. */}
            <Route
              path="/teacher-dashboard"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <TeacherDashboard />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Profile - protected with sidebar */}
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ProfilePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Documents - protected with sidebar.
                fullWidth: a file manager with its own tree rail was being
                squeezed into the default max-w-7xl. */}
            <Route
              path="/documents"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <DocumentsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Academics - protected with sidebar */}
            <Route
              path="/academics"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <AcademicsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Bulk Subject Enrollment - protected with sidebar */}
            <Route
              path="/enrollment"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <EnrollmentPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Teacher Assigned Subjects - protected with sidebar */}
            <Route
              path="/my-subjects"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <TeacherAssignedSubjectsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* My Students - protected with sidebar */}
            <Route
              path="/my-students"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyStudentsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Student's Enrolled Subjects - protected with sidebar */}
            <Route
              path="/my-enrolled-subjects"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyEnrolledSubjectsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Subject Detail page - curriculum & materials.
                fullWidth: the page has its own edge-to-edge sticky header, and
                the default max-w-7xl centred it inside `main`, leaving an 80px
                dead gutter hard against the sidebar with the white header bar
                stopping short of it. */}
            <Route
              path="/subjects/:subjectId"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <SubjectDetailPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Lesson Notes - teacher authoring */}
            <Route
              path="/lesson-notes"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <LessonNotesListPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/lesson-notes/:id"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <LessonNoteEditorPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Lesson Notes - student read-only view */}
            <Route
              path="/shared-lesson-notes"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <SharedLessonNotesPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            {/* Reading a note is a full-screen job, so this one route renders
                without the app shell. Inside it, the sidebar (256px) and navbar
                competed with the contents rail and the AI panel and left the
                note itself a ~480px column of six-word lines. The page carries
                its own header and its own way back to the library. */}
            <Route
              path="/shared-lesson-notes/:id"
              element={
                <ProtectedRoute>
                  <SharedLessonNoteViewPage />
                </ProtectedRoute>
              }
            />

            {/* E-Learning — student (My Learning) */}
            <Route
              path="/my-learning"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyLearningHome />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-learning/me"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-learning/courses/:courseId"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <CoursePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-learning/courses/:courseId/items/:itemId"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <CoursePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* E-Learning — teacher course builder */}
            <Route
              path="/elearning/courses"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyCoursesPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/elearning/courses/:courseId/studio"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <LessonStudioPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/elearning/courses/:courseId/build"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <CourseBuilderPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* E-Learning — admin oversight */}
            <Route
              path="/admin/elearning"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <ElearningAdminPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {import.meta.env.DEV && (
              <Route
                path="/dev/elearning-ui"
                element={
                  <ProtectedRoute>
                    <SystemLayoutWrapper>
                      <DevKitchenSink />
                    </SystemLayoutWrapper>
                  </ProtectedRoute>
                }
              />
            )}

            {/* Users page - protected with sidebar */}
            <Route
              path="/users"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <UsersPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Program Users page - protected with sidebar */}
            <Route
              path="/program-users"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ProgramUsersPageWrapper />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Program Academic page - protected with sidebar */}
            <Route
              path="/program-academics"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ProgramAcademicPageWrapper />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Class Teacher Users page - protected with sidebar */}
            <Route
              path="/class-users"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ClassTeacherUsersPageWrapper />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Class Teacher Subjects page - protected with sidebar */}
            {/* Class Calendar - class teacher's own class group timetable */}
            <Route
              path="/class-calendar"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ClassTeacherCalendarPageWrapper />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            <Route
              path="/class-subjects"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ClassTeacherSubjectsPageWrapper />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* All Teachers SOW (Admin View) */}
            <Route
              path="/all-teachers-sow/*"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Routes>
                      <Route path="/" element={<AllTeachersSchemeOfWork />} />
                      <Route path="/details" element={<SchemeDetails />} />
                    </Routes>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Settings: the school AI policy for super admins (AI_USAGE_CONTROL_PLAN.md §4.6) */}
            <Route
              path="/settings"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <SettingsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* My AI: the signed-in person's own AI keys (PERSONAL_AI_PROVIDERS_PLAN.md §9.1) */}
            <Route
              path="/my-ai"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={<div className="m-6 h-40 animate-pulse rounded-3xl bg-white dark:bg-gray-800/30" />}>
                      <MyAiPage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-ai/openrouter-callback"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <OpenRouterCallback />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Leadership & Access (access control v2 Access Studio). The page
                gates each tab on the viewer's v2 capabilities itself. */}
            <Route
              path="/access-studio"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <AccessStudio />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Leadership Insights -- aggregates only, gated per widget by v2 access. */}
            <Route
              path="/insights"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <InsightsHub />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* My activity: what the platform records about me (everyone signed in). */}
            <Route
              path="/me/activity"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <MyActivity />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Usage & Monitoring (USAGE_ANALYTICS_IMPLEMENTATION_PLAN.md): every page
                gates itself on an ANALYTICS_* capability; the server enforces it too. */}
            <Route
              path="/analytics/*"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <AnalyticsRoutes />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Permissions page - protected with sidebar */}
            <Route
              path="/permissions"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <PermissionsPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Systems page - protected with sidebar */}
            <Route
              path="/systems"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Systems />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* System details page - protected with sidebar */}
            <Route
              path="/systems/:id"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <SystemDetails />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Assign System to School page - protected with sidebar */}
            <Route
              path="/schools"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Schools />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Scheme of Work - protected with sidebar */}
            <Route
              path="/scheme-of-work"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <SchemeOfWorkList />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/scheme-of-work/calendar"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <SchemeOfWorkCalendar />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Academic Calendar - protected with sidebar */}
            <Route
              path="/calendar"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <AcademicCalendar />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Reporting - protected with sidebar */}
            <Route
              path="/reporting"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ReportingModule />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* My Mentees — the mentor's own roster, for any mentor (teacher,
                staff or admin). Reached from the sidebar, the top-bar mentees
                button, search, Home and notifications; teachers also see it
                under Reporting > Mentoring. The inbox and each mentee have
                their own URL so links can open them directly. */}
            <Route
              path="/my-mentees"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <div className="p-3 md:p-6">
                      <div className="bg-white dark:bg-gray-800/30 rounded-3xl p-4 sm:p-6 border border-gray-100 dark:border-gray-700/20">
                        <MentoringHub />
                      </div>
                    </div>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-mentees/inbox"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MenteeInboxPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-mentees/:studentId"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MenteeProfilePage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* My Mentor (student-facing) - protected with sidebar */}
            <Route
              path="/my-mentor"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyMentor />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Mandatory office hours (OFFICE_HOURS_IMPLEMENTATION_PLAN.md). Each page gates itself. */}
            <Route
              path="/office-hours"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <OfficeHoursHub />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/office-hours/schedules/:id"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ScheduleDetail />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/parent-desk"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <Suspense fallback={null}>
                      <ParentDeskInbox />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/safeguarding"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Safeguarding />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-projects"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <MyProjects />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/project-customers"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <ProjectCustomers />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/assigned-projects"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <AssignedProjects />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/marks/completion"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <MarksCompletionPage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/marks/performance"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <MarksPerformancePage />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route path="/marks" element={<Navigate to="/marks/completion" replace />} />
            <Route
              path="/projects-monitor"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}>
                      <ProjectsMonitor />
                    </Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/wellbeing"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Wellbeing />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/early-warning"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <EarlyWarning />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-competences"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyCompetences />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/competency-map"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <CompetencyMap />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/cover"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <StaffCover />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            {/* Staff documentation: one folder of guides per app (src/docs/README.md). */}
            <Route
              path="/docs"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}><StaffDocsPage /></Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/docs/:module"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}><StaffDocsPage /></Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/docs/:module/:guide"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Suspense fallback={null}><StaffDocsPage /></Suspense>
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/family"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyChildren />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/families/import"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <ImportParents />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/family/ai-tutor"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <FamilyTutor />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/desktop-tools"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <DesktopToolsAdmin />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/office-hours/admin"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <OfficeHoursAdmin />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/office-hours/reports/students/:id"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Student360 />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/office-hours/reports/teachers/:id"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <Teacher360 />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/office-hours/checkin"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <CheckInPage />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-office-hours"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <MyOfficeHours />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Logs History moved into Usage & Monitoring → Audit log; keep old links working. */}
            <Route path="/logs-history" element={<Navigate to="/analytics/audit-log" replace />} />

            {/* Database Management - protected with sidebar, further gated by permission + step-up auth inside the page */}
            <Route
              path="/database-management"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper fullWidth>
                    <DatabaseManagement />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Admin Reporting - protected with sidebar */}
            <Route
              path="/admin/reports"
              element={
                <ProtectedRoute>
                  <SystemLayoutWrapper>
                    <AdminReporting />
                  </SystemLayoutWrapper>
                </ProtectedRoute>
              }
            />

            {/* Fallback route */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
            )}
        </Router>
        </AcademicPeriodProvider>
      </MetadataProvider>
        </ConfirmProvider>
      </NotificationProvider>
    </ToastInitializer>
  </ToastProvider>
);
}

export default App;
