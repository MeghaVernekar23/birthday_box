import React, { useMemo, useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LabelList, ReferenceLine, ResponsiveContainer,
} from "recharts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Validated categorical slots, fixed order (colour follows the entity, not its rank).
const C = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const GRAY = "#9ca3af";

const INACTIVE = new Set(["cancelled", "canceled", "unconfirmed"]);
const isActive = (b) => !INACTIVE.has((b.status || "").toLowerCase());
const bookingTotal = (b) => Number(b.payment_total) || Number(b.package_price) || 0;
const pad = (n) => String(n).padStart(2, "0");
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const ordinal = (n) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
};
const inr = (n) => `₹${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
const compact = (v) => (v >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}K` : `₹${v}`);

// created_at is stored in UTC without a zone; the shop runs on Indian time, so a
// booking taken at 1 a.m. IST belongs to that IST day, not the previous UTC day.
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
function takenOn(b) {
  if (!b.created_at) return null;
  const raw = String(b.created_at).replace(" ", "T");
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  return isNaN(d) ? null : IST_DAY.format(d); // "YYYY-MM-DD"
}
const todayIST = () => IST_DAY.format(new Date());

// Old bookings were bulk-imported long after their event; they say nothing about
// when bookings come in. A booking entered more than a week after its event is one of those.
const IMPORT_GAP_DAYS = 7;
function isBackfilled(b, taken) {
  if (!b.event_date || !taken) return false;
  return (new Date(taken) - new Date(b.event_date)) / 86400000 > IMPORT_GAP_DAYS;
}

function TipBox({ title, rows }) {
  return (
    <div className="bc-tip">
      <div className="bc-tip-title">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="bc-tip-row">
          {r.color && <span className="bc-swatch" style={{ background: r.color }} />}
          <span className="bc-tip-name">{r.name}</span>
          <span className={`bc-tip-val${r.bold ? " bc-bold" : ""}`}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Booking pace: bookings taken this month vs the same days of earlier months,
   plus every booking whose celebration falls in this month, day by day.
--------------------------------------------------------------------------- */
export function BookingPace({ bookings, isMobile }) {
  const today = todayIST();
  const [ty, tm, td] = today.split("-").map(Number);

  const { months, days, thisMonth } = useMemo(() => {
    const active = bookings.filter(isActive);
    const list = Array.from({ length: 4 }, (_, i) => {
      const d = new Date(ty, tm - 1 - (3 - i), 1);
      const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return { key: monthKey(d), label: MONTHS[d.getMonth()], long: MONTHS_LONG[d.getMonth()], cutoff: Math.min(td, dim), dim, sameDays: 0, wholeMonth: 0, events: 0 };
    });
    const byKey = Object.fromEntries(list.map((m) => [m.key, m]));
    const curKey = list[3].key;
    const perDay = Array.from({ length: list[3].dim }, (_, i) => ({ day: i + 1, count: 0 }));

    active.forEach((b) => {
      const taken = takenOn(b);
      if (taken && !isBackfilled(b, taken)) {
        const m = byKey[taken.slice(0, 7)];
        if (m) {
          m.wholeMonth += 1;
          if (Number(taken.slice(8, 10)) <= m.cutoff) m.sameDays += 1;
        }
      }
      if (b.event_date) {
        const m = byKey[b.event_date.slice(0, 7)];
        if (m) m.events += 1;
        if (b.event_date.slice(0, 7) === curKey) perDay[Number(b.event_date.slice(8, 10)) - 1].count += 1;
      }
    });
    return { months: list, days: perDay, thisMonth: list[3] };
  }, [bookings, ty, tm, td]);

  const prev = months[2];
  const diff = thisMonth.sameDays - prev.sameDays;
  const upcoming = days.slice(td).reduce((t, d) => t + d.count, 0);

  return (
    <div className="analytics-card">
      <h6>Booking Pace — {thisMonth.long}</h6>

      <div className="bc-stats">
        <div className="bc-stat">
          <span>Bookings taken in {thisMonth.long}</span>
          <strong>{thisMonth.wholeMonth}</strong>
          <small>
            {diff === 0 ? "Same as" : `${Math.abs(diff)} ${diff > 0 ? "more" : "fewer"} than`} {prev.long} by the {ordinal(thisMonth.cutoff)} ({prev.sameDays})
          </small>
        </div>
        <div className="bc-stat">
          <span>Celebrations in {thisMonth.long}</span>
          <strong>{thisMonth.events}</strong>
          <small>{thisMonth.events - upcoming} done · {upcoming} still to come</small>
        </div>
      </div>

      <div className="bc-two">
        <div className="bc-panel">
          <div className="bc-panel-title">Bookings taken by the {ordinal(td)}, vs whole month</div>
          <ResponsiveContainer width="100%" height={isMobile ? 220 : 250}>
            <BarChart data={months} margin={{ top: 18, right: 8, left: -12, bottom: 0 }} barGap={2} barCategoryGap="24%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f4" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#666" }} tickLine={false} axisLine={{ stroke: "#e2e8f0" }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#666" }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: "rgba(37,125,224,0.06)" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const m = payload[0].payload;
                  const isCur = m.key === thisMonth.key;
                  return <TipBox title={m.long} rows={[
                    { name: `Taken by the ${ordinal(m.cutoff)}`, value: m.sameDays, color: C[0] },
                    { name: isCur ? "Taken so far" : "Taken in whole month", value: m.wholeMonth, color: C[2], bold: true },
                  ]} />;
                }} />
              <Legend formatter={(v) => <span style={{ color: "#444" }}>{v}</span>} verticalAlign="top" align="left" iconSize={10} wrapperStyle={{ fontSize: 11, paddingBottom: 6 }} />
              <Bar dataKey="sameDays" name={`By the ${ordinal(td)}`} fill={C[0]} radius={[4, 4, 0, 0]} maxBarSize={28}>
                <LabelList dataKey="sameDays" position="top" style={{ fontSize: 10, fill: "#444", fontWeight: 600 }} />
              </Bar>
              <Bar dataKey="wholeMonth" name="Whole month" fill={C[2]} radius={[4, 4, 0, 0]} maxBarSize={28}>
                <LabelList dataKey="wholeMonth" position="top" style={{ fontSize: 10, fill: "#444", fontWeight: 600 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bc-panel">
          <div className="bc-panel-title">Celebrations per day in {thisMonth.long}</div>
          <ResponsiveContainer width="100%" height={isMobile ? 220 : 250}>
            <BarChart data={days} margin={{ top: 18, right: 8, left: -12, bottom: 0 }} barCategoryGap="18%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f4" />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: "#666" }} tickLine={false} axisLine={{ stroke: "#e2e8f0" }}
                ticks={days.filter((d) => d.day === 1 || d.day % 5 === 0).map((d) => d.day)} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#666" }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: "rgba(37,125,224,0.06)" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload;
                  return <TipBox title={`${d.day} ${thisMonth.long}${d.day > td ? " (upcoming)" : ""}`}
                    rows={[{ name: "Celebrations", value: d.count, bold: true }]} />;
                }} />
              <ReferenceLine x={td} stroke="#94a3b8" strokeDasharray="3 3"
                label={{ value: "Today", position: "top", fontSize: 10, fill: "#64748b" }} />
              <Bar dataKey="count" name="Celebrations" radius={[3, 3, 0, 0]} maxBarSize={14}
                shape={(p) => {
                  const { x, y, width, height, payload } = p;
                  if (!height) return null;
                  const r = Math.min(3, width / 2);
                  return (
                    <path fill={payload.day > td ? "#a9cdf5" : C[0]}
                      d={`M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`} />
                  );
                }} />
            </BarChart>
          </ResponsiveContainer>
          <div className="bc-key">
            <span><i style={{ background: C[0] }} /> Done</span>
            <span><i style={{ background: "#a9cdf5" }} /> Upcoming (already booked)</span>
          </div>
        </div>
      </div>

      <p className="bc-note">
        "Taken" counts a booking on the day it was entered (Indian time), whatever its celebration date.
        Cancelled and unconfirmed bookings are left out, as are old bookings imported in bulk.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Package revenue for one month, each package split by hour (duration).
--------------------------------------------------------------------------- */
const DURATIONS = [
  { key: "30 min", match: /^30\s*min/i },
  { key: "1 hr", match: /^1\s*hour/i },
  { key: "1.5 hr", match: /^1\.5\s*hour/i },
  { key: "2 hr", match: /^2\s*hour/i },
  { key: "3 hr", match: /^3\s*hour/i },
];
const DUR_COLORS = { "30 min": C[4], "1 hr": C[0], "1.5 hr": C[1], "2 hr": C[2], "3 hr": C[3], "Not saved": GRAY };
const durationKey = (d) => DURATIONS.find((x) => x.match.test((d || "").trim()))?.key || (d ? d.trim() : "Not saved");
const titleCase = (t) => String(t).toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

function PkgTick({ x, y, payload, max }) {
  const full = titleCase(payload.value);
  const text = full.length > max ? `${full.slice(0, max - 1).trimEnd()}…` : full;
  return (
    <text x={x} y={y} dy={4} textAnchor="end" fontSize={11} fill="#555">
      <title>{full}</title>{text}
    </text>
  );
}

export function PackageRevenueByHour({ bookings, isMobile }) {
  const now = new Date();
  const options = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { key: monthKey(d), label: `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}` };
  });
  const [month, setMonth] = useState(options[0].key);

  const { rows, durations, total, count } = useMemo(() => {
    const pk = {};
    const seen = new Set();
    let total = 0, count = 0;
    bookings.forEach((b) => {
      if (!isActive(b) || !(b.event_date || "").startsWith(month)) return;
      const name = b.package_name || "Unknown";
      const dur = durationKey(b.duration);
      const amt = bookingTotal(b);
      seen.add(dur);
      if (!pk[name]) pk[name] = { name, total: 0, count: 0 };
      pk[name][dur] = (pk[name][dur] || 0) + amt;
      pk[name][`n:${dur}`] = (pk[name][`n:${dur}`] || 0) + 1;
      pk[name].total += amt;
      pk[name].count += 1;
      total += amt;
      count += 1;
    });
    const order = [...DURATIONS.map((d) => d.key), ...[...seen].filter((k) => !DUR_COLORS[k]).sort(), "Not saved"];
    return {
      rows: Object.values(pk).sort((a, b) => b.total - a.total),
      durations: order.filter((k) => seen.has(k)),
      total, count,
    };
  }, [bookings, month]);

  const labelMax = isMobile ? 13 : 20;
  const height = Math.max(160, rows.length * (isMobile ? 40 : 44) + 60);

  return (
    <div className="analytics-card">
      <div className="bc-head">
        <h6>Package Revenue by Hour</h6>
        <select className="bc-select" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </div>
      <div className="bc-sub">{inr(total)} from {count} booking{count === 1 ? "" : "s"}</div>

      {rows.length === 0 ? (
        <p className="bc-empty">No active bookings in this month.</p>
      ) : (
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: isMobile ? 44 : 56, left: 0, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#eef0f4" />
            <XAxis type="number" tickFormatter={compact} tick={{ fontSize: 10, fill: "#666" }} tickLine={false} axisLine={{ stroke: "#e2e8f0" }} />
            <YAxis type="category" dataKey="name" width={isMobile ? 92 : 140} interval={0} tickLine={false} axisLine={false}
              tick={<PkgTick max={labelMax} />} />
            <Tooltip cursor={{ fill: "rgba(37,125,224,0.06)" }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload;
                return <TipBox title={titleCase(r.name)} rows={[
                  ...durations.filter((d) => r[d]).map((d) => ({
                    name: `${d} · ${r[`n:${d}`]} booking${r[`n:${d}`] === 1 ? "" : "s"}`, value: inr(r[d]), color: DUR_COLORS[d] || GRAY,
                  })),
                  { name: `Total · ${r.count}`, value: inr(r.total), bold: true },
                ]} />;
              }} />
            <Legend formatter={(v) => <span style={{ color: "#444" }}>{v}</span>} verticalAlign="top" align="left" iconSize={10} wrapperStyle={{ fontSize: 11, paddingBottom: 6 }} />
            {durations.map((d, i) => (
              <Bar key={d} dataKey={d} name={d} stackId="rev" fill={DUR_COLORS[d] || GRAY} stroke="#fff" strokeWidth={1}
                maxBarSize={26}>
                {/* The package total sits after whichever segment ends that package's bar */}
                <LabelList dataKey={d} content={({ x, y, width, height, index }) => {
                  const r = rows[index];
                  if (!r || durations.filter((k) => r[k]).pop() !== d) return null;
                  return (
                    <text x={x + width + 6} y={y + height / 2} dy={4} fontSize={11} fontWeight={600} fill="#333">
                      {compact(r.total)}
                    </text>
                  );
                }} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
