import React, { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { authorizeSSO } from "../../api/auth";
import { buildLaunchHref, buildLoginHref, resolveRedirectUri, useLaunchLinks } from "./appLaunch";
import { useToast } from "../../contexts/ToastContext";
import { System } from "../../api/systems";
import { AppSwitcher } from "../appSwitcher/AppSwitcher";
import { requestAppsDialog } from "../apps/openAppsDialog";
import { useAppNotes } from "./useAppNotes";

/** Amashuri's app switcher: the shared card, fed with the signed-in person's systems and SSO links. */
const AppsSwitcher: React.FC<{ systems: System[] }> = ({ systems }) => {
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const notes = useAppNotes(open, systems.map((s) => s.client_id ?? ""));

  const { links, consume } = useLaunchLinks(systems, open);

  /**
   * Tiles are real links so Chrome can open an app in its installed window
   * (see appLaunch.ts). This handler only covers the moments no link is
   * ready yet -- the code is still being minted -- by falling back to the
   * scripted flow, which always works but opens in a browser tab.
   */
  const fallbackLaunch = async (system: System) => {
    const redirectUri = resolveRedirectUri(system, window.location.origin);
    if (!redirectUri) {
      showToast("No callback or home URL configured for this system", "error");
      return;
    }
    const newWindow = window.open("about:blank", "_blank");
    if (!newWindow) {
      showToast("Popup blocked! Please allow popups for this site.", "error");
      return;
    }
    if (!system.client_id) {
      newWindow.location.href = redirectUri;
      return;
    }
    const state = Math.random().toString(36).substring(2, 15);
    try {
      const result = await authorizeSSO(system.client_id, redirectUri, "code", state);
      newWindow.location.href = result && result.code ? buildLaunchHref(redirectUri, result.code, result.state) : redirectUri;
    } catch (error: any) {
      if (error.response?.status === 401) {
        newWindow.close();
        window.location.href = buildLoginHref(window.location.origin, system.client_id, redirectUri, state);
        return;
      }
      showToast(error.response?.data?.message || "SSO Authentication failed", "error");
      newWindow.location.href = redirectUri;
    }
  };

  const linkProps = (system: System) => {
    const link = links[system.system_id];
    if (link?.status === "ready" || link?.status === "error") {
      return {
        href: link.href,
        target: "_blank",
        rel: "noopener noreferrer",
        onClick: () => {
          consume(system.system_id);
          // After the browser has followed the link: a link removed from
          // the page mid-click can't navigate.
          window.setTimeout(close, 0);
        },
      };
    }
    if (link?.status === "signed-out") {
      // MIS session expired: sign in here first, then continue to the app.
      return { href: link.loginHref, onClick: () => window.setTimeout(close, 0) };
    }
    return {
      href: resolveRedirectUri(system, window.location.origin) || undefined,
      "aria-busy": true,
      onClick: (e: React.MouseEvent) => {
        e.preventDefault();
        void fallbackLaunch(system);
      },
    };
  };

  return (
    <AppSwitcher
      current="mis"
      open={open}
      onOpenChange={setOpen}
      onHome={() => navigate("/home")}
      installLink={{
        href: "/apps",
        onClick: (e) => {
          e.preventDefault();
          if (!requestAppsDialog()) navigate("/apps");
        },
      }}
      apps={systems.map((s) => ({
        id: String(s.system_id),
        name: s.name,
        description: s.description,
        iconUrl: s.icon_url,
        clientId: s.client_id,
        waiting: s.client_id ? notes[s.client_id] : null,
        link: linkProps(s),
      }))}
    />
  );
};

export default AppsSwitcher;
