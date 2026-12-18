import express from "express";
import {
  login,
  verifyOTP,
  googleLogin,
  forgotPassword,
  verifyResetOTP,
  verifyResetOTPTicket,
  resetPassword,
  changePassword,
  confirmDbAccess,
  getSession,
  logout,
  verifySession,
  createDesktopHandoff,
  redeemDesktopHandoff,
} from "../controllers/authController";
import { authenticate, authenticateFor, authenticateIdentityRead } from "../middleware/auth";
import { getMySchools, linkSchool, switchSchool } from "../controllers/schoolSwitchController";
import { databaseToolGuard } from "./databaseRoutes";
import { impersonationStatus, startImpersonation, stopImpersonation } from "../controllers/impersonationController";
import { requireCapability } from "../services/access/policy";
import { LOGIN_AS_CAP } from "../services/impersonation";

const router = express.Router();

router.post("/login", login);
router.post("/google", googleLogin);
// NGA desktop app: browser sign-in hand-off (utils/desktopHandoff.ts)
router.post("/desktop-handoff", authenticate, createDesktopHandoff);
router.post("/desktop-handoff/redeem", redeemDesktopHandoff);
router.post("/logout", authenticate, logout);
router.get("/session", authenticate, getSession);
// One person, several schools (TENANT_SWITCHING_PLAN.md §4.3).
router.get("/my-schools", authenticate, getMySchools);
router.post("/switch-school", authenticate, switchSchool);
router.post("/link-school", authenticate, linkSchool);
// "Sign in as this user" (docs/LOGIN_AS_USER.md): super administrators only -- the
// access engine decides, whatever ACCESS_V2_MIS_MODE says (a v2-only capability).
router.post("/impersonation/start", authenticate, requireCapability(LOGIN_AS_CAP, () => ({ type: "SCHOOL" }) as any), startImpersonation);
router.get("/impersonation", authenticate, impersonationStatus);
router.post("/impersonation/stop", authenticate, stopImpersonation);
// Cheap "is this token still valid" check -- authenticate() already does
// the token_version revocation check, this just returns without the
// heavy profile/roles/systems payload getSession assembles. Meant to be
// polled periodically by spoke apps (TaskMentor, Tendo, ...) so an MIS
// logout ends their session too, not just this one.
router.get("/verify", authenticateIdentityRead, verifySession);
// The narrow tokens (middleware/auth.ts authenticateFor): `authenticate` refuses them.
router.post("/verify-otp", authenticateFor.loginOtp, verifyOTP);
router.post("/forgot-password", forgotPassword);
router.post("/verify-reset-otp", verifyResetOTPTicket, authenticateFor.resetRequest, verifyResetOTP);
router.post("/reset-password", authenticateFor.resetConfirm, resetPassword);
router.post("/change-password", authenticate, changePassword);
// The DB tool's step-up: primary tenant + platform owner only, like the tool (MIS-ISO-1).
router.post("/confirm-db-access", ...databaseToolGuard, confirmDbAccess);

export default router;
