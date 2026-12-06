import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ReferenceLine, ResponsiveContainer,
} from "recharts";
import { fetchFinance } from "../services/backofficeService";
import ExpensePie from "../components/ExpensePie";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Validated categorical slots 1-3 (all pairs pass colour-blind checks); orange and
// aqua sit below 3:1 on white, so the legend and tooltip always name each series.
const COLORS = { profit: "#257de0", expenses: "#f47230", net: "#00b894" };

const compact = (v) => {
  const n = Number(v || 0);
  const a = Math.abs(n);
  const s = a >= 100000 ? `${(a / 100000).toFixed(1)}L` : a >= 1000 ? `${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}K` : `${a}`;
  return `${n < 0 ? "−" : ""}₹${s}`;
};
const full = (v) => {
  const n = Number(v || 0);
  return `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
};

// The last `count` calendar months ending this month, oldest first, with zeros
// for months that have no bookings or expenses.
function lastMonths(rows, count) {
  const byMonth = Object.fromEntries(rows.map((r) => [r.month, r]));
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const r = byMonth[key] || {};
    return {
      key,
      label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`,
      longLabel: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      bookings: r.bookings || 0,
      profit: r.profit || 0,
      expenses: r.expenses || 0,
      net: r.net_profit || 0,
    };
  });
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  const row = (color, name, value, bold) => (
    <div className="pc-tip-row">
      <span className="pc-swatch" style={{ background: color }} />
      <span className="pc-tip-name">{name}</span>
      <span className={`pc-tip-val${bold ? " pc-tip-val--bold" : ""}${value < 0 ? " pc-neg" : ""}`}>{full(value)}</span>
    </div>
  );
  return (
    <div className="pc-tip">
      <div className="pc-tip-title">{r.longLabel} · {r.bookings} booking{r.bookings === 1 ? "" : "s"}</div>
      {row(COLORS.profit, "Booking profit", r.profit)}
      {row(COLORS.expenses, "Expenses", r.expenses)}
      {row(COLORS.net, "Net profit", r.net, true)}
    </div>
  );
}

// Profit & expenses chart and this month's expense donut. Profit figures come from
// the backoffice, so only backoffice users see this section.
export default function FinanceSection({ isMobile }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetchFinance().then(setData).catch(() => setError(true));
  }, []);

  if (error) return null;
  const monthName = data ? `${MONTHS[Number(data.month.slice(5)) - 1]} ${data.month.slice(0, 4)}` : "";

  return (
    <div className="pc-grid">
      <ProfitChart rows={data?.months || null} isMobile={isMobile} />
      <div className="analytics-card pc-pie-card">
        <div className="pc-head">
          <h6>Expenses — {monthName || "This Month"}</h6>
          <Link to="/backoffice" className="pc-link">Manage →</Link>
        </div>
        {!data ? (
          <div className="card-spinner-wrapper">
            <div className="spinner-border text-primary" role="status">
              <span className="visually-hidden">Loading...</span>
            </div>
          </div>
        ) : (
          <ExpensePie expenses={data.expenses} revenue={data.summary.amount} monthLabel={monthName}
            emptyAction={<Link to="/backoffice" className="pc-link">Add rent or other expenses →</Link>} />
        )}
      </div>
    </div>
  );
}

// Booking profit vs expenses per month, with net profit (profit − expenses) as a line.
function ProfitChart({ rows, isMobile }) {
  const data = useMemo(() => (rows ? lastMonths(rows, isMobile ? 6 : 12) : []), [rows, isMobile]);
  const current = data[data.length - 1];
  const totals = useMemo(
    () => data.reduce((t, r) => ({ net: t.net + r.net, expenses: t.expenses + r.expenses }), { net: 0, expenses: 0 }),
    [data]
  );

  return (
    <div className="analytics-card pc-card">
      <div className="pc-head">
        <h6>Profit &amp; Expenses — Last {isMobile ? 6 : 12} Months</h6>
        <Link to="/backoffice" className="pc-link">Add expenses →</Link>
      </div>

      {!rows ? (
        <div className="card-spinner-wrapper">
          <div className="spinner-border text-primary" role="status">
            <span className="visually-hidden">Loading...</span>
          </div>
        </div>
      ) : (
        <>
          <div className="pc-stats">
            <div className="pc-stat">
              <span>{current.longLabel} net profit</span>
              <strong className={current.net < 0 ? "pc-neg" : ""}>{full(current.net)}</strong>
            </div>
            <div className="pc-stat">
              <span>Net profit, {data.length} months</span>
              <strong className={totals.net < 0 ? "pc-neg" : ""}>{full(totals.net)}</strong>
            </div>
            <div className="pc-stat">
              <span>Expenses, {data.length} months</span>
              <strong>{full(totals.expenses)}</strong>
            </div>
          </div>

          <ResponsiveContainer width="100%" height={isMobile ? 240 : 300}>
            <ComposedChart data={data} margin={{ top: 8, right: isMobile ? 4 : 12, left: 0, bottom: 0 }}
              barGap={2} barCategoryGap={isMobile ? "22%" : "28%"}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f4" />
              <XAxis dataKey="label" tick={{ fontSize: isMobile ? 10 : 11, fill: "#666" }}
                tickLine={false} axisLine={{ stroke: "#e2e8f0" }} interval={0} />
              <YAxis tickFormatter={compact} tick={{ fontSize: isMobile ? 10 : 11, fill: "#666" }}
                tickLine={false} axisLine={false} width={isMobile ? 46 : 56} />
              <ReferenceLine y={0} stroke="#cbd5e1" />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgba(37, 125, 224, 0.06)" }} />
              <Legend formatter={(v) => <span style={{ color: "#444" }}>{v}</span>} verticalAlign="top" align={isMobile ? "left" : "right"} iconSize={10}
                wrapperStyle={{ fontSize: isMobile ? 11 : 12, color: "#444", paddingBottom: 8 }} />
              <Bar dataKey="profit" name="Booking profit" fill={COLORS.profit} radius={[4, 4, 0, 0]}
                maxBarSize={22} stroke="#fff" strokeWidth={1} />
              <Bar dataKey="expenses" name="Expenses" fill={COLORS.expenses} radius={[4, 4, 0, 0]}
                maxBarSize={22} stroke="#fff" strokeWidth={1} />
              <Line dataKey="net" name="Net profit" type="linear" stroke={COLORS.net} strokeWidth={2}
                dot={{ r: 3, fill: COLORS.net, stroke: "#fff", strokeWidth: 2 }}
                activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
          <p className="pc-note">Net profit = profit from that month's bookings − rent and other expenses.</p>
        </>
      )}
    </div>
  );
}
