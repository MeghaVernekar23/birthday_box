import React, { useState } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import "../css/ExpensePie.css";

// Validated categorical slots in fixed order (colour-blind safe for neighbouring slices).
// Several sit below 3:1 on white, so every slice is also named in the list beside it.
export const SLICE_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const OTHER_COLOR = "#9ca3af";
const MAX_SLICES = 5; // the rest fold into "Other"

const inr = (n) => `₹${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
const pct = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);

function slices(expenses) {
  // Same names (e.g. two "Repairs" entries) are one slice.
  const byName = {};
  expenses.forEach((e) => {
    const key = e.name.trim().toLowerCase();
    if (!byName[key]) byName[key] = { name: e.name.trim(), amount: 0, kinds: new Set() };
    byName[key].amount += e.amount;
    byName[key].kinds.add(e.kind);
  });
  const sorted = Object.values(byName).sort((a, b) => b.amount - a.amount);
  const top = sorted.length > MAX_SLICES + 1 ? sorted.slice(0, MAX_SLICES) : sorted;
  const rest = sorted.slice(top.length);
  const rows = top.map((s, i) => ({
    name: s.name,
    amount: s.amount,
    tag: s.kinds.size > 1 ? "Fixed + one-off" : s.kinds.has("fixed") ? "Every month" : "One-off",
    color: SLICE_COLORS[i],
  }));
  if (rest.length) {
    rows.push({
      name: `Other (${rest.length})`,
      amount: rest.reduce((t, s) => t + s.amount, 0),
      tag: rest.map((s) => s.name).join(", "),
      color: OTHER_COLOR,
    });
  }
  return rows;
}

// Where one month's expenses go: a donut plus a list naming every slice with its
// amount and share, and how much of the month's revenue the expenses take.
export default function ExpensePie({ expenses, revenue, monthLabel, emptyAction }) {
  const [active, setActive] = useState(null);
  const rows = slices(expenses || []);
  const total = rows.reduce((t, r) => t + r.amount, 0);

  if (!rows.length) {
    return (
      <div className="xp-empty">
        <p>No expenses added for {monthLabel} yet.</p>
        {emptyAction}
      </div>
    );
  }

  const shown = active != null ? rows[active] : null;

  return (
    <div className="xp-wrap">
    <div className="xp">
      <div className="xp-chart">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={rows} dataKey="amount" nameKey="name" innerRadius="62%" outerRadius="96%"
              paddingAngle={rows.length > 1 ? 2 : 0} stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270}
              onMouseEnter={(_, i) => setActive(i)} onMouseLeave={() => setActive(null)} isAnimationActive={false}>
              {rows.map((r, i) => (
                <Cell key={r.name} fill={r.color} opacity={active == null || active === i ? 1 : 0.35} />
              ))}
            </Pie>
            <Tooltip content={() => null} />
          </PieChart>
        </ResponsiveContainer>
        <div className="xp-center">
          <span>{shown ? shown.name : "Total"}</span>
          <strong>{inr(shown ? shown.amount : total)}</strong>
          {shown && <small>{pct(shown.amount, total).toFixed(0)}%</small>}
        </div>
      </div>

      <ul className="xp-list">
        {rows.map((r, i) => (
          <li key={r.name} className={active === i ? "xp-row xp-row--active" : "xp-row"}
            onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}>
            <span className="xp-swatch" style={{ background: r.color }} />
            <span className="xp-name">
              {r.name}
              <small>{r.tag}</small>
            </span>
            <span className="xp-amt">
              {inr(r.amount)}
              <small>{pct(r.amount, total).toFixed(0)}%</small>
            </span>
          </li>
        ))}
        <li className="xp-row xp-row--total">
          <span className="xp-name">Total expenses</span>
          <span className="xp-amt">{inr(total)}</span>
        </li>
      </ul>

      {revenue > 0 && (
        <p className="xp-note">
          Expenses take <strong>{pct(total, revenue).toFixed(0)}%</strong> of {monthLabel}'s revenue ({inr(revenue)}).
        </p>
      )}
    </div>
    </div>
  );
}
