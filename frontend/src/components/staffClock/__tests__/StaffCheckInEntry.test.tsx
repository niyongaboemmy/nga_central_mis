import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "../../../contexts/ToastContext";

const apiGet = vi.fn();
vi.mock("../../../services/api", () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));

import StaffCheckInEntry from "../StaffCheckInEntry";

const ui = () => render(<ToastProvider><StaffCheckInEntry /></ToastProvider>);

beforeEach(() => {
  apiGet.mockReset();
  localStorage.clear();
});

describe("sign-in page: staff check-in", () => {
  it("searches only after 2 letters, picks a school, remembers it and opens its check-in page", async () => {
    apiGet.mockResolvedValue({ data: { data: { schools: [{ slug: "nga", name: "New Generation Academy", logoUrl: null }] } } });
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: window } as unknown as Window);
    ui();
    await userEvent.click(screen.getByRole("button", { name: /staff check-in/i }));
    const box = screen.getByRole("textbox", { name: /school name or code/i });
    await userEvent.type(box, "n");
    expect(screen.getByText(/at least 2 letters/i)).toBeTruthy();
    expect(apiGet).not.toHaveBeenCalled();
    await userEvent.type(box, "ew");
    await userEvent.click(await screen.findByRole("button", { name: /new generation academy/i }, { timeout: 2000 }));
    expect(apiGet).toHaveBeenCalledWith("/tenant/find", { params: { q: "new" } });
    await userEvent.click(screen.getByRole("button", { name: /open check-in/i }));
    expect(open).toHaveBeenCalledWith("https://tendo.amashuri.com/c/nga", "_blank");
    expect(JSON.parse(localStorage.getItem("amashuri.checkin.school")!)).toMatchObject({ slug: "nga" });
    // Next time: one tap.
    expect(await screen.findByRole("button", { name: /^check in or out$/i })).toBeTruthy();
    expect(screen.getAllByText("New Generation Academy").length).toBeGreaterThan(0);
  });

  it("says when nothing matches", async () => {
    apiGet.mockResolvedValue({ data: { data: { schools: [] } } });
    ui();
    await userEvent.click(screen.getByRole("button", { name: /staff check-in/i }));
    await userEvent.type(screen.getByRole("textbox", { name: /school name or code/i }), "zzz");
    expect(await screen.findByText(/no school matches/i, {}, { timeout: 2000 })).toBeTruthy();
  });
});
