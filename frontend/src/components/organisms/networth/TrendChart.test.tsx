import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TrendChart } from "./TrendChart";
import type { NetWorthTrend } from "../../../types/netWorthTrend";

function report(
  values: (string | null)[],
  dates = ["2026-01-01", "2026-01-15", "2026-01-31"],
): NetWorthTrend {
  return {
    startDate: dates[0],
    endDate: dates.at(-1)!,
    bucket: "DAY",
    businessDate: dates.at(-1)!,
    calculatedAt: "2026-02-01T00:00:00Z",
    accounts: [
      {
        id: "bank",
        name: "Synthetic bank",
        currency: "CHF",
        type: "CHECKING",
        active: true,
        openingDate: dates[0],
      },
    ],
    points: values.map((value, index) => ({
      period: { startDate: dates[index], endDate: dates[index], partial: false },
      currencies: [
        {
          currency: "CHF",
          value,
          knownSubtotal: value,
          missingPositions: value === null ? 1 : 0,
          stale: false,
        },
      ],
      accounts: [
        {
          accountId: "bank",
          value: value === null ? null : "50",
          opened: true,
          knownSubtotal: "50",
          missingPositions: 0,
          stale: false,
          sources: [],
        },
      ],
    })),
  };
}

it("scales to visible extrema with integer labels and optional accounts", () => {
  const data = report(["1200000.25", "1250000.5", "1300000.75"]);
  const { container, rerender } = render(
    <TrendChart report={data} currency="CHF" showAccounts={false} />,
  );
  expect(screen.getByText("1,200,000")).toBeInTheDocument();
  expect(screen.getByText("1,300,001")).toBeInTheDocument();
  expect(container.querySelector("path")).toHaveAttribute(
    "d",
    expect.stringMatching(/^M[^,]+,230 L[^,]+,130 L[^,]+,30$/),
  );
  rerender(<TrendChart report={data} currency="CHF" showAccounts />);
  expect(screen.getByText("50", { selector: "text" })).toBeInTheDocument();
});

it("handles negative, flat and single-point series", () => {
  const { container, rerender } = render(
    <TrendChart report={report(["-30", "-20", "-10"])} currency="CHF" showAccounts={false} />,
  );
  expect(screen.getByText("-10")).toBeInTheDocument();
  expect(screen.getByText("-30")).toBeInTheDocument();
  for (const value of ["0", "1200000.25"]) {
    rerender(
      <TrendChart report={report([value], ["2026-01-01"])} currency="CHF" showAccounts={false} />,
    );
    expect(container.querySelector("circle")).toHaveAttribute("cy", "130");
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  }
});

it("uses readable dates for short and multi-year ranges", () => {
  const { rerender } = render(
    <TrendChart report={report(["1", "2", "3"])} currency="CHF" showAccounts={false} />,
  );
  expect(screen.getByText("15 Jan")).toBeInTheDocument();
  const data = report(["1", "2", "3"], ["2024-01-01", "2025-01-01", "2026-01-01"]);
  data.bucket = "MONTH";
  rerender(<TrendChart report={data} currency="CHF" showAccounts={false} />);
  expect(screen.getByText("Jan 2025")).toBeInTheDocument();
  rerender(<TrendChart report={{ ...data, bucket: "YEAR" }} currency="CHF" showAccounts={false} />);
  expect(screen.getByText("2025")).toBeInTheDocument();
});

it("tracks closing values across the plot, preserves gaps and supports focus", () => {
  const { container } = render(
    <TrendChart report={report(["100.12345678", null, "300"])} currency="CHF" showAccounts />,
  );
  const chart = screen.getByRole("group", { name: "CHF net-worth trend chart" });
  vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 820,
    height: 280,
  } as DOMRect);
  const move = new Event("pointermove", { bubbles: true });
  Object.defineProperty(move, "clientX", { value: 425 });
  fireEvent(chart, move);
  expect(screen.getByRole("status")).toHaveTextContent(
    "2026-01-15 · Selected total: No complete valuation",
  );
  expect(screen.getByLabelText("Value cursor: 2026-01-15")).toHaveAttribute("x1", "425");
  expect(container.querySelector("path")?.getAttribute("d")).toMatch(/^M[^L]+ M/);
  fireEvent.focus(screen.getByRole("img", { name: /Selected total, 2026-01-01/ }));
  expect(screen.getByRole("status")).toHaveTextContent("CHF 100.12345678");
  expect(screen.getByRole("status")).toHaveTextContent("Synthetic bank: CHF 50");
  fireEvent.pointerLeave(chart);
  expect(screen.queryByLabelText(/Value cursor:/)).not.toBeInTheDocument();
});

it("does not draw entirely missing valuations", () => {
  render(<TrendChart report={report([null, null, null])} currency="CHF" showAccounts={false} />);
  expect(screen.getByText(/No complete valuation/)).toBeInTheDocument();
  expect(screen.queryByRole("group")).not.toBeInTheDocument();
});
