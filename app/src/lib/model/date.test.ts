import { describe, expect, it } from "vitest";
import { formatDate } from "./date";

const t = new Date(2026, 11, 5, 19, 26, 7).getTime();

describe("formatDate", () => {
  it("formats tokens", () => {
    expect(formatDate(t, "MMM D, h:mm A")).toBe("Dec 5, 7:26 PM");
    expect(formatDate(t, "YYYY-MM-DD HH:mm")).toBe("2026-12-05 19:26");
    expect(formatDate(t, "[on] dddd")).toBe("on Saturday");
    expect(formatDate(t, "MMMM M YY ddd hh:mm:ss a")).toBe(
      "December 12 26 Sat 07:26:07 pm",
    );
  });
  it("handles midnight and noon", () => {
    expect(
      formatDate(new Date(2026, 0, 1, 0, 5).getTime(), "h:mm A H hh"),
    ).toBe("12:05 AM 0 12");
    expect(formatDate(new Date(2026, 0, 1, 12, 5).getTime(), "h A")).toBe(
      "12 PM",
    );
  });
});
