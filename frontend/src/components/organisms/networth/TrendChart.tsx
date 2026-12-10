import { useState } from "react";
import type { NetWorthTrend } from "../../../types/netWorthTrend";
import { displayAmount } from "../../../utils/accountPresentation";

const colors = ["#126f72", "#7954b3", "#b65025", "#326abd", "#a53770", "#547532"];
export function TrendChart({
  report,
  currency,
  showAccounts,
}: {
  report: NetWorthTrend;
  currency: string;
  showAccounts: boolean;
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const accounts = report.accounts.filter((a) => a.currency === currency);
  const lines = [
    {
      name: "Selected total",
      values: report.points.map(
        (p) => p.currencies.find((c) => c.currency === currency)?.value ?? null,
      ),
    },
    ...(showAccounts
      ? accounts.map((a) => ({
          name: a.name,
          values: report.points.map(
            (p) => p.accounts.find((v) => v.accountId === a.id)?.value ?? null,
          ),
        }))
      : []),
  ];
  // Floating point is confined to chart coordinates. Exact financial values remain strings.
  const numbers = lines.flatMap((l) => l.values.filter((v): v is string => v !== null).map(Number));
  if (!numbers.length)
    return <p>No complete valuation is available for this range. See missing data below.</p>;
  const minimum = numbers.reduce((a, b) => Math.min(a, b), numbers[0]);
  const maximum = numbers.reduce((a, b) => Math.max(a, b), numbers[0]);
  // A flat series needs a nonzero domain to stay visible, including a zero balance.
  const padding = minimum === maximum ? Math.max(1, Math.abs(minimum) * 0.01) : 0;
  const low = minimum - padding;
  const high = maximum + padding;
  const span = high - low;
  const integer = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
  const labels = [high, (high + low) / 2, low].map((value) => integer.format(value));
  const left = Math.max(70, Math.max(...labels.map((label) => label.length)) * 8 + 16);
  const width = 780 - left;
  const x = (index: number) => left + (index * width) / Math.max(1, report.points.length - 1);
  const y = (value: string) => 230 - ((Number(value) - low) * 200) / span;
  const ticks = [
    ...new Set(
      Array.from({ length: Math.min(5, report.points.length) }, (_, i) =>
        Math.round(
          (i * (report.points.length - 1)) / Math.max(1, Math.min(5, report.points.length) - 1),
        ),
      ),
    ),
  ];
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const dateLabel = (date: string) => {
    const [year, month, day] = date.split("-");
    if (report.bucket === "YEAR") return year;
    return report.startDate.slice(0, 4) === report.endDate.slice(0, 4)
      ? `${Number(day)} ${months[Number(month) - 1]}`
      : `${months[Number(month) - 1]} ${year}${report.bucket === "DAY" || report.bucket === "WEEK" ? ` · ${Number(day)}` : ""}`;
  };
  const selected = cursor === null ? null : report.points[cursor];
  const detail = selected
    ? `${selected.period.endDate}${selected.period.partial ? " (partial)" : ""} · ${lines.map((line) => `${line.name}: ${line.values[cursor!] === null ? "No complete valuation" : `${currency} ${line.values[cursor!]}`}`).join(" · ")}`
    : "Move across the chart or focus a point for exact closing values.";
  return (
    <>
      <svg
        className="trend-chart"
        viewBox="0 0 820 280"
        preserveAspectRatio="xMinYMid meet"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const scale = Math.min(bounds.width / 820, bounds.height / 280);
          if (!scale) return;
          const position = (event.clientX - bounds.left) / scale;
          setCursor(
            Math.max(
              0,
              Math.min(
                report.points.length - 1,
                Math.round(((position - left) / width) * (report.points.length - 1)),
              ),
            ),
          );
        }}
        onPointerLeave={() => setCursor(null)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setCursor(null);
        }}
        role="group"
        aria-label={`${currency} net-worth trend chart`}
      >
        <title>{currency} closing balances; gaps indicate unavailable valuations</title>
        {labels.map((label, index) => (
          <g key={index}>
            <line
              x1={left}
              x2="780"
              y1={30 + index * 100}
              y2={30 + index * 100}
              stroke="currentColor"
              opacity="0.15"
            />
            <text x={left - 12} y={35 + index * 100} textAnchor="end" fontSize="12">
              {label}
            </text>
          </g>
        ))}
        {ticks.map((index, tick) => (
          <text
            key={index}
            x={x(index)}
            y="265"
            textAnchor={tick === 0 ? "start" : tick === ticks.length - 1 ? "end" : "middle"}
            fontSize="12"
          >
            {dateLabel(report.points[index].period.endDate)}
          </text>
        ))}
        {selected && (
          <line
            aria-label={`Value cursor: ${selected.period.endDate}`}
            x1={x(cursor!)}
            x2={x(cursor!)}
            y1="30"
            y2="230"
            stroke="currentColor"
            strokeDasharray="3 3"
            pointerEvents="none"
          />
        )}
        {lines.map((line, lineIndex) => {
          let previous = false;
          const path = line.values
            .map((v, i) => {
              if (v === null) {
                previous = false;
                return "";
              }
              const command = `${previous ? "L" : "M"}${x(i)},${y(v)}`;
              previous = true;
              return command;
            })
            .join(" ");
          return (
            <g key={line.name + lineIndex}>
              <path
                d={path}
                fill="none"
                stroke={colors[lineIndex % colors.length]}
                strokeWidth={lineIndex ? 1.5 : 3}
                strokeDasharray={lineIndex ? `${4 + lineIndex} 3` : undefined}
              />
              {line.values.map((v, i) =>
                v === null ? null : (
                  <circle
                    key={i}
                    cx={x(i)}
                    cy={y(v)}
                    r="3"
                    fill={colors[lineIndex % colors.length]}
                    onFocus={() => setCursor(i)}
                    onMouseEnter={() => setCursor(i)}
                    tabIndex={0}
                    role="img"
                    aria-label={`${line.name}, ${report.points[i].period.endDate}: ${currency} ${displayAmount(v)}`}
                  >
                    <title>
                      {line.name} · {report.points[i].period.endDate}: {currency} {v}
                    </title>
                  </circle>
                ),
              )}
            </g>
          );
        })}
      </svg>
      <p role="status" className="help">
        {detail}
      </p>
      <ul className="trend-legend" aria-label={`${currency} chart legend`}>
        {lines.map((l, i) => (
          <li key={l.name + i}>
            <span aria-hidden="true" style={{ color: colors[i % colors.length] }}>
              ━{" "}
            </span>
            {l.name}
            {i > 0 ? ` (dashed ${i})` : ""}
          </li>
        ))}
      </ul>
    </>
  );
}
