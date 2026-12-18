import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** "Sign in as this user" in MIS (backend docs/LOGIN_AS_USER.md). */

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../../services/api", () => ({ default: http, API_BASE_URL: "http://api.test", ToastStore: { getShowToast: () => null } }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("../../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: toast }) }));
vi.mock("../../ui/UserAvatar", () => ({ default: () => null }));

import { LoginAsError, actingClaims, fmtTimeLeft, returnPath, returnToMyAccount, startLoginAs, watchPersonChanges } from "../../../lib/loginAs";
import { isSupportToken } from "../../tenantMgmt/account/TenantStatusBanner";
import LoginAsDialog from "../LoginAsDialog";
import LoginAsBanner from "../LoginAsBanner";

const jwtOf = (claims: Record<string, unknown>) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, "")}.s`;
const ACTING = jwtOf({ userId: 7, tid: 1, imp: 12, act: { sub: "1" }, exp: Math.floor(Date.now() / 1000) + 3000 });
const OWN = jwtOf({ userId: 1, tid: 1, exp: Math.floor(Date.now() / 1000) + 3000 });
const assign = vi.fn();

beforeEach(() => {
  http.get.mockReset();
  http.post.mockReset();
  toast.mockReset();
  assign.mockReset();
  localStorage.clear();
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, pathname: "/users", search: "?q=jane", assign, reload: vi.fn() } });
  (globalThis as any).BroadcastChannel = class {
    postMessage() {}
    close() {}
  };
});

describe("the session's claims", () => {
  it("tell an acting session from an ordinary one", () => {
    expect(actingClaims(ACTING)).toMatchObject({ sessionId: 12, actorId: 1, userId: 7 });
    expect(actingClaims(OWN)).toBeNull();
    expect(actingClaims(null)).toBeNull();
    expect(actingClaims("not-a-token")).toBeNull();
  });

  it("an acting session is not a platform support session", () => {
    expect(isSupportToken({ userId: 7, imp: 12, act: { sub: "1" } })).toBe(false);
    expect(isSupportToken({ userId: 7, act: { sub: "1" }, support: { sid: 3, mode: "READ" } })).toBe(true);
    expect(isSupportToken({ userId: 7 })).toBe(false);
  });

  it("formats the time left", () => {
    expect(fmtTimeLeft(20)).toBe("under a minute");
    expect(fmtTimeLeft(42 * 60 + 10)).toBe("42 min");
    expect(fmtTimeLeft(65 * 60)).toBe("1 h 05 min");
  });
});

describe("startLoginAs() / returnToMyAccount()", () => {
  it("stores the new session and remembers where the visit started", async () => {
    http.post.mockResolvedValue({ data: { data: { token: ACTING, user: { user_id: 7, username: "jane" }, profile: { first_name: "Jane", last_name: "Doe" } } } });
    expect(await startLoginAs(7, "  checking  ")).toEqual({ name: "Jane Doe" });
    expect(http.post).toHaveBeenCalledWith("/auth/impersonation/start", { userId: 7, reason: "checking" });
    expect(localStorage.getItem("token")).toBe(ACTING);
    expect(returnPath()).toBe("/users?q=jane");
  });

  it("keeps the session untouched when the server refuses", async () => {
    localStorage.setItem("token", OWN);
    http.post.mockRejectedValue({ response: { data: { code: "TARGET_PROTECTED", message: "You can't sign in as another super administrator." } } });
    const err = await startLoginAs(7).catch((e) => e);
    expect(err).toBeInstanceOf(LoginAsError);
    expect(err.code).toBe("TARGET_PROTECTED");
    expect(localStorage.getItem("token")).toBe(OWN);
  });

  it("returns to the administrator's token and the starting page", async () => {
    localStorage.setItem("token", ACTING);
    localStorage.setItem("nga.loginAs.returnTo", "/users?q=jane");
    http.post.mockResolvedValue({ data: { data: { token: OWN, user: { user_id: 1 } } } });
    expect(await returnToMyAccount()).toEqual({ to: "/users?q=jane" });
    expect(http.post).toHaveBeenCalledWith("/auth/impersonation/stop");
    expect(localStorage.getItem("token")).toBe(OWN);
    expect(returnPath()).toBe("/users");
  });

  it("never returns to an outside address", () => {
    localStorage.setItem("nga.loginAs.returnTo", "//evil.example/x");
    expect(returnPath()).toBe("/users");
    localStorage.setItem("nga.loginAs.returnTo", "https://evil.example");
    expect(returnPath()).toBe("/users");
  });
});

describe("other tabs", () => {
  it("reload when the token becomes another person's, not otherwise", () => {
    const onChange = vi.fn();
    const off = watchPersonChanges(() => 1, onChange);
    window.dispatchEvent(new StorageEvent("storage", { key: "token", oldValue: OWN, newValue: jwtOf({ userId: 1, tid: 1 }) }));
    expect(onChange).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: "token", oldValue: OWN, newValue: ACTING }));
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("LoginAsDialog", () => {
  const target = { userId: 7, name: "Jane Doe", detail: "jane@school.test" };

  it("says who and what happens, then signs in and loads Home", async () => {
    http.post.mockResolvedValue({ data: { data: { token: ACTING, user: { user_id: 7 }, profile: { first_name: "Jane", last_name: "Doe" } } } });
    render(<LoginAsDialog target={target} onClose={() => undefined} />);
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText(/Their own devices stay signed in/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Reason/), "support call");
    await userEvent.click(screen.getByRole("button", { name: /Sign in as this user/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/home"));
    expect(http.post).toHaveBeenCalledWith("/auth/impersonation/start", { userId: 7, reason: "support call" });
    expect(toast).toHaveBeenCalledWith("Signed in as Jane Doe", "success");
  });

  it("shows the server's refusal and stays open", async () => {
    http.post.mockRejectedValue({ response: { data: { code: "TARGET_PROTECTED", message: "You can't sign in as another super administrator." } } });
    render(<LoginAsDialog target={target} onClose={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: /Sign in as this user/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("another super administrator");
    expect(toast).toHaveBeenCalledWith("You can't sign in as another super administrator.", "error");
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Sign in as this user/ })).toBeEnabled();
  });
});

describe("LoginAsBanner", () => {
  it("renders nothing in an ordinary session", () => {
    localStorage.setItem("token", OWN);
    const { container } = render(<LoginAsBanner />);
    expect(container).toBeEmptyDOMElement();
    expect(http.get).not.toHaveBeenCalled();
  });

  it("names both people and returns to the administrator's account", async () => {
    localStorage.setItem("token", ACTING);
    localStorage.setItem("nga.loginAs.returnTo", "/users");
    http.get.mockResolvedValue({
      data: {
        data: {
          active: true,
          session: { id: 12, actor: { id: 1, name: "Ada Admin" }, target: { id: 7, name: "Jane Doe" }, reason: null, startedAt: new Date().toISOString(), secondsLeft: 3000, expiresAt: new Date(Date.now() + 3000_000).toISOString() },
        },
      },
    });
    http.post.mockResolvedValue({ data: { data: { token: OWN, user: { user_id: 1 } } } });
    render(<LoginAsBanner />);
    expect(await screen.findByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText(/your account: Ada Admin/)).toBeInTheDocument();
    expect(screen.getByText(/50 min left/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Return to my account/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/users"));
    expect(localStorage.getItem("token")).toBe(OWN);
    expect(toast).toHaveBeenCalledWith("You are back in your own account", "success");
  });

  it("still offers the way back when the details can't be loaded", async () => {
    localStorage.setItem("token", ACTING);
    http.get.mockRejectedValue(new Error("offline"));
    render(<LoginAsBanner />);
    expect(await screen.findByText("another user")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Return to my account/ })).toBeEnabled();
  });

  it("sends an ended visit to the sign-in page", async () => {
    localStorage.setItem("token", ACTING);
    http.get.mockResolvedValue({ data: { data: { active: false, session: null } } });
    http.post.mockRejectedValue({ response: { data: { code: "IMPERSONATION_ENDED", message: "ended" } } });
    render(<LoginAsBanner />);
    await userEvent.click(await screen.findByRole("button", { name: /Return to my account/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(localStorage.getItem("token")).toBeNull();
  });
});
