import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProfileRoleBadges } from "../UserProfileTabs/TabShared";

describe("ProfileRoleBadges", () => {
  it("shows the role first when a teacher holds an admin role", () => {
    render(<ProfileRoleBadges roles={["SUPER_ADMIN"]} userType="TEACHER" />);
    expect(screen.getByText("SUPER_ADMIN")).toBeInTheDocument();
    expect(screen.getByText("User type: Teacher")).toBeInTheDocument();
    expect(screen.queryByText("TEACHER")).not.toBeInTheDocument();
  });

  it("does not repeat the user type when the role says the same", () => {
    render(<ProfileRoleBadges roles={["TEACHER", "TEACHER"]} userType="TEACHER" />);
    expect(screen.getAllByText("TEACHER")).toHaveLength(1);
    expect(screen.queryByText(/User type/)).not.toBeInTheDocument();
  });

  it("falls back to the user type when there is no role", () => {
    render(<ProfileRoleBadges roles={[]} userType="STAFF" />);
    expect(screen.getByText("User type: Staff")).toBeInTheDocument();
  });
});
