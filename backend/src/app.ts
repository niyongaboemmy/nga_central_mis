import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import config from "./config";
import { requestLogger } from "./middleware/requestLogger";
import { errorHandler } from "./middleware/errorHandler";
import authRoutes from "./routes/auth";
import userRoutes from "./routes/users";
import permissionRoutes from "./routes/permissions";
import healthRoutes from "./routes/health";
import documentRoutes from "./routes/documents";
import academicRoutes from "./routes/academics";
import dashboardRoutes from "./routes/dashboard";
import parentingRoutes from "./routes/parenting";
import schoolRoutes from "./routes/schoolRoutes";
import systemRoutes from "./routes/systemRoutes";
import ssoRoutes from "./routes/ssoRoutes";
import schemeOfWorkRoutes from "./routes/schemeOfWork";
import lessonPlanRoutes from "./routes/lessonPlan";
import calendarRoutes from "./routes/calendar";
import reportRoutes from "./routes/reportRoutes";
import curriculumRoutes from "./routes/curriculum";
import mentorshipRoutes from "./routes/mentorship";
import lessonNoteRoutes from "./routes/lessonNotes";
import databaseRoutes from "./routes/databaseRoutes";
import integrationRoutes from "./routes/integrationRoutes";
import notificationRoutes from "./routes/notifications";
import accessRoutes from "./routes/access";
import homeRoutes from "./routes/home";
import codePlaygroundRoutes from "./routes/codePlayground";
import marksEntryRoutes from "./routes/marksEntry";
import elearningRoutes from "./routes/elearning";
import aiPolicyRoutes from "./routes/aiPolicy";
import myAiRoutes from "./routes/myAi";
import aiGatewayRoutes from "./routes/aiGateway";
import { wireFilesModule } from "./services/files/assets";

// File previews + file text for the Lesson Studio (job handlers, context-pack source).
wireFilesModule();
import reminderRoutes from "./routes/reminders";
import activityRoutes from "./routes/activity";
import monitorRoutes from "./routes/monitor";
import officeHoursRoutes from "./routes/officeHours";
import familiesRoutes from "./routes/families";
import staffCoverRoutes from "./routes/staffCover";
import earlyWarningRoutes from "./routes/earlyWarning";
import competencyRoutes from "./routes/competency";
import safeguardingRoutes from "./routes/safeguarding";
import searchRoutes from "./routes/search";
import sideProjectsRoutes from "./routes/sideProjects";
import sideProjectsGitRoutes from "./routes/sideProjectsGit";
import { githubIntegrationRouter } from "./routes/githubIntegration";
import desktopRoutes from "./routes/desktop";
import { desktopToolsRouter } from "./routes/desktopTools";
import { authenticate } from "./middleware/auth";
import { serveAvatar, serveCover } from "./controllers/avatarController";
import { jwks, ssoIssuer } from "./services/sso/signingKey";
import { mcpConnectionsRouter, mcpConsentRouter, mcpPublicRouter } from "./services/mcp/routes";
import platformRoutes from "./routes/platform";
import tenantBrandingRoutes from "./routes/tenantBranding";
import onboardingRoutes, { publicPackagesRouter } from "./routes/onboarding";
import platformConsoleRoutes from "./routes/platformConsole";
import { parentDeskLiveStream, platformParentDeskRouter, publicParentDeskRouter, schoolParentDeskRouter } from "./routes/parentDesk";
import platformTenantRoutes from "./routes/platformTenants";
import tenantAccountRoutes from "./routes/tenantAccount";
import { installExpressTenantBinding, tenantMiddleware } from "./tenancy/express";
import { requireFeature, requireStorage } from "./services/tenantMgmt/featureGate";

// Multi-tenancy: handlers resumed from stream callbacks (multer...) re-enter
// their request's tenant context (tenancy/express.ts).
installExpressTenantBinding();

const app = express();

// nginx terminates TLS on the same box and forwards X-Forwarded-For. Without this,
// req.ip is always 127.0.0.1 (plan G1), and analytics, rate limits and logs all see one client.
app.set("trust proxy", "loopback");

// Every request runs in a tenant context: the MIS JWT's tenant, or (shadow
// mode only) the primary tenant. authenticate / service auth / sign-in narrow
// it further (tenancy/express.ts, CONTRACT.md §6).
app.use(tenantMiddleware);

// The NGA connector (REUSING_AI_SUBSCRIPTIONS_ANALYSIS.md §3.1): OAuth metadata, client
// registration, token endpoint and POST /mcp. Before the app's CORS (these are called by
// Anthropic's / OpenAI's servers, with open CORS and no cookies), its 30 MB parser and the
// request log (token requests carry secrets). services/mcp/routes.ts.
app.use(mcpPublicRouter());

// GitHub (GIT_AUTOMATED_REPORTING_ANALYSIS.md §9): webhook deliveries are verified over the
// exact bytes GitHub signed, so this sits before CORS and the JSON parser.
app.use("/integrations/github", githubIntegrationRouter());

// CORS configuration
app.use(
  cors({
    origin: config.cors.origin,
    credentials: config.cors.credentials,
    exposedHeaders: [
      "X-Total-Count",
      "X-Total-Pages",
      "X-Current-Page",
      "X-Per-Page",
    ],
  }),
);

// Platform activity collection (USAGE_ANALYTICS_IMPLEMENTATION_PLAN.md §5). Mounted
// before the 30 MB JSON parser below: it brings its own small parsers (sendBeacon
// posts text/plain, relays post gzip), and it is far too hot to log request bodies.
app.use("/activity", activityRoutes);

// Body parsing middleware
// 30mb (not the default 100kb, nor the old 10mb) because lesson note images are now
// embedded as base64 data URIs directly in content_json/content_html — a single PATCH
// carries the image twice (both fields) at ~1.33x its raw size once base64-encoded.
app.use(express.json({ limit: "30mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Request logging
app.use(requestLogger);

// Health check routes (no auth required)
app.use("/health", healthRoutes);

// NGA Desktop downloads, update checks and release files (public; stats need ANALYTICS_VIEW).
app.use("/desktop/tools", desktopToolsRouter(authenticate));
app.use("/desktop", desktopRoutes);

// SSO discovery + signing keys (public). Apps verify single-sign-out
// logout tokens against the JWKS (services/sso/backchannelLogout.ts).
app.get("/.well-known/jwks.json", (_req, res) => {
  res.set("Cache-Control", "public, max-age=3600");
  res.json(jwks());
});
app.get("/.well-known/openid-configuration", (_req, res) => {
  const issuer = ssoIssuer();
  res.set("Cache-Control", "public, max-age=3600");
  res.json({
    issuer,
    authorization_endpoint: `${issuer}/sso/authorize`,
    token_endpoint: `${issuer}/sso/token`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    backchannel_logout_supported: true,
    backchannel_logout_session_supported: false,
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
  });
});

// API routes
app.get("/", (req, res) => {
  res.json({
    message: "NGA Central MIS API",
    version: config.nodeEnv === "production" ? "1.0.0" : "dev",
    status: "running",
  });
});

// Package gates (MULTI_TENANCY_TENANT_MANAGEMENT_PLAN.md §3.1): MIS features whose routes are
// not all capability-gated answer 403 PACKAGE_FEATURE when the school's package lacks them
// (capability-gated ones are already handled by the snapshot compiler). Uploads of content
// stop at the storage limit. All pass through without a control plane (R7) and on Max.
// services/tenantMgmt/featureGate.ts.
for (const path of [
  "/elearning/studio",
  "/elearning/blueprints",
  "/elearning/courses/:id/studio",
  "/elearning/courses/:id/generation",
  "/elearning/generation",
  "/elearning/sections/:id/context-pack",
  "/elearning/sections/:id/drafts",
  "/elearning/items/:id/regenerate",
  "/elearning/items/:id/dismiss-draft",
  "/elearning/my/courses/:id/ask",
]) {
  app.use(path, requireFeature("feature.ai_lesson_studio"));
}
app.use("/elearning", requireFeature("feature.elearning"));
app.use("/office-hours", requireFeature("feature.office_hours"));
app.use("/safeguarding", requireFeature("feature.safeguarding"));
app.use("/side-projects", requireFeature("feature.student_projects"));
app.use("/mentorship", requireFeature("feature.mentorship"));
app.use("/competency", requireFeature("feature.competency_map"));
// Connecting a channel needs the feature; disconnecting never does (a downgrade keeps the way out).
app.use("/reminders/telegram/link", requireFeature("feature.reminders.telegram"));
app.use(["/reminders/google/connect", "/reminders/google/sync"], requireFeature("feature.reminders.google_calendar"));
// New partner tokens need the feature; existing ones keep working (data kept, §3.3).
app.post("/systems/integration-tokens", requireFeature("feature.integration_api"));
app.use(["/oauth", "/my-ai/connections"], requireFeature("feature.mcp"));
for (const path of ["/documents", "/elearning", "/lesson-notes", "/curriculum", "/scheme-of-work"]) {
  app.use(path, requireStorage());
}

app.use("/auth", authRoutes);
app.use("/users", userRoutes);
// Profile pictures: public but signed + versioned URLs (services/avatar/urls.ts).
app.get("/avatars/:userId/:version/:file", serveAvatar); // NGA (tenant 1)
app.get("/covers/:userId/:version/:file", serveCover);
app.get("/avatars/t/:tid/:userId/:version/:file", serveAvatar); // school <tid>
app.get("/covers/t/:tid/:userId/:version/:file", serveCover);
app.use("/permissions", permissionRoutes);
app.use("/documents", documentRoutes);
app.use("/academics", academicRoutes);
app.use("/dashboard", dashboardRoutes);
app.use("/parenting", parentingRoutes);
app.use("/schools", schoolRoutes);
app.use("/systems", systemRoutes);
app.use("/sso", ssoRoutes);
app.use("/scheme-of-work", schemeOfWorkRoutes);
app.use("/lesson-plans", lessonPlanRoutes);
app.use("/calendar", calendarRoutes);
app.use("/reports", reportRoutes);
app.use("/curriculum", curriculumRoutes);
app.use("/mentorship", mentorshipRoutes);
app.use("/lesson-notes", lessonNoteRoutes);
app.use("/elearning", elearningRoutes);
// School AI policy (AI_USAGE_CONTROL_PLAN.md §4): Settings -> AI and every AI button's pre-check.
app.use("/ai-policy", aiPolicyRoutes);
// My AI: people's own AI keys (PERSONAL_AI_PROVIDERS_PLAN.md §9-10).
// The consent page's API and My AI -> Connected AI apps (services/mcp/routes.ts).
app.use("/oauth", mcpConsentRouter());
app.use("/my-ai/connections", mcpConnectionsRouter());
app.use("/my-ai", myAiRoutes);
app.use("/database", databaseRoutes);
app.use("/notifications", notificationRoutes);
// Access control v2 (ACCESS_LEVELS_RBAC_IMPLEMENTATION_PLAN.md) -- snapshot,
// Access Studio and app-to-MIS endpoints.
app.use("/access", accessRoutes);
// Home -- the post-login overview across every module (HOME_OVERVIEW_IMPLEMENTATION_PLAN.md).
app.use("/home", homeRoutes);
// Code Playground -- run lesson code on Task Mentor's code runner (routes/codePlayground.ts).
app.use("/code-playground", codePlaygroundRoutes);
// Record marks -- the "Record marks" shortcut and "Marks this term" card, relayed to Task Mentor (routes/marksEntry.ts).
app.use("/marks-entry", marksEntryRoutes);
// Reminder Hub -- timetable/deadline reminders by Web Push, in-app and
// calendar feed (REMINDERS_SOLUTION_PROPOSAL.md).
app.use("/reminders", reminderRoutes);
// Machine-to-machine, IntegrationToken-authenticated, read-only. Mounted last
// among the API routers so it is obvious it shares no middleware with the
// user-session routes above it.
app.use("/integrations/ai", aiGatewayRoutes);
// Tenant registry for spoke apps (packages/tenancy/CONTRACT.md §4).
app.use("/platform", platformRoutes);
// Tenant management (MULTI_TENANCY_TENANT_MANAGEMENT_PLAN.md §7): public catalogue +
// self-registration, the applicant tracker, the primary console, the school's own account.
app.use("/packages", publicPackagesRouter);
app.use("/onboarding", onboardingRoutes);
// Parent Help Desk (PARENT_HELP_DESK_PLAN.md): public on amashuri.com, school inbox, platform console.
app.use("/parent-desk", publicParentDeskRouter());
// Live streams authenticate with a ticket, so they come before the routers' auth.
app.get("/school/parent-desk/live", parentDeskLiveStream("SCHOOL"));
app.get("/platform/parent-desk/live", parentDeskLiveStream("PLATFORM"));
app.use("/school/parent-desk", schoolParentDeskRouter());
app.use("/platform/parent-desk", platformParentDeskRouter());
app.use("/platform", platformConsoleRoutes);
app.use("/platform", platformTenantRoutes);
app.use("/tenant", tenantBrandingRoutes); // public branding (MIS-S10)
app.use("/tenant", tenantAccountRoutes);
app.use("/integrations", integrationRoutes);
// Usage analytics & live monitoring console (ANALYTICS_* capabilities).
app.use("/monitor", monitorRoutes);
// Mandatory office hours (OFFICE_HOURS_IMPLEMENTATION_PLAN.md).
app.use("/office-hours", officeHoursRoutes);
app.use("/families", familiesRoutes);
app.use("/cover", staffCoverRoutes);
app.use("/early-warning", earlyWarningRoutes);
app.use("/competency", competencyRoutes);
app.use("/safeguarding", safeguardingRoutes);
// Universal search behind the top bar (services/search): every kind gated like its page.
app.use("/search", searchRoutes);
app.use("/side-projects/git", sideProjectsGitRoutes);
app.use("/side-projects", sideProjectsRoutes);

app.post("/test-post", (req, res) =>
  res.json({ success: true, message: "Root POST test works" }),
);

// Error handling middleware (must be last)
app.use(errorHandler);

export default app;
