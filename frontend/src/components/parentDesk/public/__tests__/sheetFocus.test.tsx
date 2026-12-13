import React, { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Sheet from "../Sheet";

/** A parent that re-renders on every keystroke and passes a fresh onClose each time, like the child window. */
const Host: React.FC<{ onBehindFocus: () => void }> = ({ onBehindFocus }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  return (
    <>
      <button type="button" onFocus={onBehindFocus} onClick={() => setOpen(true)}>
        Add a child
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add a child" closeLabel="Close">
        <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      </Sheet>
    </>
  );
};

describe("Sheet", () => {
  it("keeps focus in the field while typing (no jump to the page behind)", async () => {
    vi.useFakeTimers();
    const behind = vi.fn();
    render(<Host onBehindFocus={behind} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a child" }));
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    const field = screen.getByLabelText("Name");
    expect(document.activeElement).toBe(field);
    behind.mockClear();
    // Any focus() call while typing means the window reset itself (old bug: focus went to the
    // page behind and back on every keystroke).
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    for (const v of ["I", "IS", "ISI", "ISIM", "ISIMB", "ISIMBI"]) {
      fireEvent.change(field, { target: { value: v } });
      // Right after the keystroke, before any timer: focus must not have left the field.
      expect(document.activeElement).toBe(field);
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(document.activeElement).toBe(field);
    }
    expect(behind).not.toHaveBeenCalled();
    expect(focusSpy).not.toHaveBeenCalled();
    focusSpy.mockRestore();
    expect(field).toHaveValue("ISIMBI");
    vi.useRealTimers();
  });
});
