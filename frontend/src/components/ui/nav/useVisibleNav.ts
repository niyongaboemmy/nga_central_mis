import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useUser } from "../../../contexts/UserContext";
import { useAccess } from "../../../hooks/useAccess";
import { useMentorshipRole } from "../../../hooks/useMentorshipRole";
import { useOptionalAcademicPeriod } from "../../../contexts/AcademicPeriodContext";
import { useSupervisingCount } from "../../sideProjects/useSupervising";
import { requestAppsDialog } from "../../apps/openAppsDialog";
import { useParentDeskNew } from "../../parentDesk/staff/useParentDeskNew";
import { buildAccountLinks, buildNavAreas, NavArea, NavLink } from "./navModel";

export interface VisibleNav {
  /** The menu as this person sees it: hidden pages, empty groups and empty areas removed. */
  areas: NavArea[];
  /** Profile, My activity, Reminders… (the account menu), already filtered. */
  accountLinks: NavLink[];
  /** UserProfile.user_type, upper case. */
  userType: string;
  isVisible: (l: NavLink) => boolean;
  hasPermission: (perm?: string | string[]) => boolean;
}

/**
 * One gate for every place that lists pages: the sidebar and universal
 * search. A page shows only when every condition on it holds -- the v1
 * permission, the access-control v2 capability (or its legacy permission),
 * the user type and any runtime relation ("has mentees").
 */
export function useVisibleNav({ liveBadges = true }: { liveBadges?: boolean } = {}): VisibleNav {
  const navigate = useNavigate();
  const { user } = useUser();
  const access = useAccess();
  const selectedYearId = useOptionalAcademicPeriod()?.selectedYearId;
  const mentorship = useMentorshipRole(user?.user?.user_id, selectedYearId);
  const userType = String(user?.profile?.user_type ?? "").toUpperCase();
  const supervising = useSupervisingCount(userType !== "STUDENT" && userType !== "PARENT" && !!user);
  // Polled badge: the sidebar wants it, search only needs which pages exist.
  const parentDeskNew = useParentDeskNew(
    liveBadges && !!user && access.can(["PARENT_DESK_VIEW", "PARENT_DESK_SAFETY", "PARENT_DESK_RESPOND"]),
  );

  const hasPermission = useCallback(
    (perm?: string | string[]) => {
      if (!perm) return true;
      const required = Array.isArray(perm) ? perm : [perm];
      return !!user?.roles?.some((role) => role.permissions?.some((p) => required.includes(p.name)));
    },
    [user],
  );

  const ctx = {
    isMentor: !!mentorship?.is_mentor,
    menteeCheckins: mentorship?.new_checkins ?? 0,
    hasMentor: !!mentorship?.has_mentor,
    supervising: supervising || 0,
    parentDeskNew,
    hasPermission,
    openApps: () => {
      if (!requestAppsDialog()) navigate("/apps");
    },
  };

  /** Both gates: the v1 permission and, where set, an access-control v2 capability. */
  const isVisible = (l: NavLink): boolean =>
    l.when !== false &&
    (!l.userTypes || l.userTypes.includes(userType)) &&
    hasPermission(l.requiredPermission) &&
    (!l.requiredCapability || access.can(l.requiredCapability) || (!!l.orPermission?.length && hasPermission(l.orPermission)));

  const areas: NavArea[] = buildNavAreas(ctx)
    .map((a) => {
      if (a.link) return isVisible(a.link) ? a : null;
      const groups = (a.groups ?? []).map((g) => ({ ...g, items: g.items.filter(isVisible) })).filter((g) => g.items.length > 0);
      return groups.length ? { ...a, groups } : null;
    })
    .filter((a): a is NavArea => !!a);

  return { areas, accountLinks: buildAccountLinks(ctx).filter(isVisible), userType, isVisible, hasPermission };
}
