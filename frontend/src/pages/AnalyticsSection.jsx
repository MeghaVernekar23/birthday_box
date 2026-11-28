import React, { useEffect, useState, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend, LineChart, Line, LabelList
} from "recharts";
import { fetchBookingsByFilter } from "../services/bookingServices";
import "../css/Dashboard.css";

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

const STATUS_COLORS = {
  confirmed: "#2bba8f",
  pending: "#f7941d",
  cancelled: "#f05537",
  unconfirmed: "#9ca3af",
};

const BAR_COLORS = ["#3d38a8","#e91e8c","#2bba8f","#f7941d","#f05537","#a9a6e6"];

// Revenue figures use what was actually billed/paid on each booking, not the
// package list price (which ignores duration, add-ons, extra guests, hall...).
// Cancelled and unconfirmed bookings never count towards any figure.
const INACTIVE = new Set(["cancelled", "canceled", "unconfirmed"]);
const isCancelled = (b) => INACTIVE.has((b.status || "").toLowerCase());
const bookingTotal = (b) =>
  Number(b.payment_total) || Number(b.package_price) || 0;
const bookingPaid = (b) => Number(b.payment_paid) || 0;

function getMonthlyData(bookings) {
  bookings = bookings.filter((b) => !isCancelled(b));
  const now = new Date();
  const counts = {};
  for (let i = 12; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    counts[key] = { label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, count: 0 };
  }
  bookings.forEach((b) => {
    if (!b.event_date) return;
    const [y, m] = b.event_date.split("-");
    const key = `${y}-${m}`;
    if (counts[key]) counts[key].count += 1;
  });
  return Object.values(counts);
}

// Days in each of the same 13 months as Monthly Bookings with zero active bookings.
// Only days that have already happened count (today's and future days can still be
// booked), and days before the very first booking are skipped (nothing to measure yet).
function getNoBookingDaysData(bookings) {
  const active = bookings.filter((b) => !isCancelled(b) && b.event_date);
  const bookedDays = new Set(active.map((b) => b.event_date));
  const firstDay = active.reduce((min, b) => (min && min < b.event_date ? min : b.event_date), null);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const rows = [];
  for (let i = 12; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    let empty = 0;
    let counted = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(start.getFullYear(), start.getMonth(), day);
      if (d >= today) break;
      const key = iso(d);
      if (!firstDay || key < firstDay) continue;
      counted += 1;
      if (!bookedDays.has(key)) empty += 1;
    }
    rows.push({ label: `${MONTHS[start.getMonth()]} ${start.getFullYear()}`, count: empty, days: counted });
  }
  return rows;
}

function getStatusData(bookings) {
  const counts = {};
  bookings.forEach((b) => {
    const s = (b.status || "unknown").toLowerCase();
    counts[s] = (counts[s] || 0) + 1;
  });
  return Object.entries(counts).map(([name, value]) => ({ name, value }));
}

function getCelebrationData(bookings) {
  bookings = bookings.filter((b) => !isCancelled(b));
  const counts = {};
  bookings.forEach((b) => {
    const name = b.celebration_name || "Unknown";
    counts[name] = (counts[name] || 0) + 1;
  });
  return Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
}

function getReferralData(bookings) {
  bookings = bookings.filter((b) => !isCancelled(b));
  const counts = {};
  bookings.forEach((b) => {
    let source = b.referral_source;
    if (!source) {
      const match = (b.addons_note || "").match(/Heard from:\s*([^|]+)/i);
      source = match ? match[1].trim() : null;
    }
    if (source) counts[source] = (counts[source] || 0) + 1;
  });
  return Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

function getPackageData(bookings) {
  bookings = bookings.filter((b) => !isCancelled(b));
  const counts = {};
  bookings.forEach((b) => {
    const name = b.package_name || "Unknown";
    counts[name] = (counts[name] || 0) + 1;
  });
  return Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
}

function getPackageRevenueData(bookings) {
  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth();
  const data = {};
  bookings.forEach((b) => {
    if (!b.event_date) return;
    const [y, m] = b.event_date.split("-").map(Number);
    if (y !== thisYear || m - 1 !== thisMonth || isCancelled(b)) return;
    const pkg = b.package_name || "Unknown";
    if (!data[pkg]) data[pkg] = { name: pkg, revenue: 0, count: 0 };
    data[pkg].revenue += bookingTotal(b);
    data[pkg].count += 1;
  });
  return Object.values(data).sort((a, b) => b.revenue - a.revenue);
}

function getThisMonthRevenue(bookings) {
  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth();
  let total = 0;
  bookings.forEach((b) => {
    if (!b.event_date) return;
    const [y, m] = b.event_date.split("-").map(Number);
    if (y !== thisYear || m - 1 !== thisMonth || isCancelled(b)) return;
    total += bookingTotal(b);
  });
  return total;
}

function getMonthlyRevenueData(bookings) {
  const now = new Date();
  const rows = {};
  for (let i = 12; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    rows[key] = { label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` };
  }
  bookings.forEach((b) => {
    if (!b.event_date) return;
    const [y, m] = b.event_date.split("-");
    const key = `${y}-${m}`;
    if (!rows[key] || isCancelled(b)) return;
    const pkg = b.package_name || "Unknown";
    const price = bookingTotal(b);
    rows[key][pkg] = (rows[key][pkg] || 0) + price;
    rows[key]._total = (rows[key]._total || 0) + price;
    const countKey = `_count_${pkg}`;
    rows[key][countKey] = (rows[key][countKey] || 0) + 1;
  });
  return Object.values(rows);
}

function getDailyComparisonData(bookings) {
  bookings = bookings.filter((b) => !isCancelled(b));
  const now = new Date();
  const todayDay = now.getDate();

  // Build list of months to compare: this month + 3 prior
  const months = Array.from({ length: 4 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { year: d.getFullYear(), month: d.getMonth(), label: MONTHS[d.getMonth()] };
  });

  // Per-day counts keyed by label
  const counts = {};
  months.forEach(({ label }) => {
    counts[label] = {};
    for (let d = 1; d <= todayDay; d++) counts[label][d] = 0;
  });

  bookings.forEach((b) => {
    if (!b.created_at) return;
    // Exclude migrated historical bookings where event already passed before booking was entered.
    if (b.event_date && b.created_at) {
      const createdDay = b.created_at.split("T")[0];
      if (b.event_date < createdDay) return;
    }
    const date = new Date(b.created_at);
    const y = date.getFullYear();
    const mo = date.getMonth();
    const day = date.getDate();
    if (day > todayDay) return;
    const match = months.find((m) => m.year === y && m.month === mo);
    if (match) counts[match.label][day] = (counts[match.label][day] || 0) + 1;
  });

  return Array.from({ length: todayDay }, (_, i) => {
    const row = { day: i + 1 };
    months.forEach(({ label }) => { row[label] = counts[label][i + 1] || 0; });
    return row;
  });
}

function formatCurrency(val) {
  if (val >= 100000) return `₹${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `₹${(val / 1000).toFixed(1)}K`;
  return `₹${val}`;
}

const AnalyticsSection = () => {
  const [windowWidth, setWindowWidth] = React.useState(window.innerWidth);
  React.useEffect(() => {
    const handler = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);
  const isMobile = windowWidth <= 480;
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [revenueModal, setRevenueModal] = useState(null); // { label, bookings }

  useEffect(() => {
    fetchBookingsByFilter("all")
      .then((bookingData) => {
        setBookings(Array.isArray(bookingData) ? bookingData : (bookingData?.data ?? []));
      })
      .catch((err) => { console.error("Analytics fetch error", err); setError("Failed to load analytics."); })
      .finally(() => setLoading(false));
  }, []);

  const monthlyData = useMemo(() => getMonthlyData(bookings), [bookings]);
  const noBookingDaysData = useMemo(() => getNoBookingDaysData(bookings), [bookings]);
  const statusData = useMemo(() => getStatusData(bookings), [bookings]);
  const celebrationData = useMemo(() => getCelebrationData(bookings), [bookings]);
  const packageData = useMemo(() => getPackageData(bookings), [bookings]);
  const referralData = useMemo(() => getReferralData(bookings), [bookings]);
  const dailyComparisonData = useMemo(() => getDailyComparisonData(bookings), [bookings]);
  const packageRevenueData = useMemo(() => getPackageRevenueData(bookings), [bookings]);
  const thisMonthRevenue = useMemo(() => getThisMonthRevenue(bookings), [bookings]);
  const monthlyRevenueData = useMemo(() => getMonthlyRevenueData(bookings), [bookings]);
  const revenuePackageNames = useMemo(
    () => Array.from(new Set(bookings.filter((b) => !isCancelled(b)).map((b) => b.package_name || "Unknown"))),
    [bookings]
  );

  const now = new Date();
  const comparisonMonths = Array.from({ length: 4 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return MONTHS[d.getMonth()];
  });

  const { totalBilled, totalCollected } = useMemo(
    () =>
      bookings.filter((b) => !isCancelled(b)).reduce(
        (acc, b) => ({
          totalBilled: acc.totalBilled + bookingTotal(b),
          totalCollected: acc.totalCollected + bookingPaid(b),
        }),
        { totalBilled: 0, totalCollected: 0 }
      ),
    [bookings]
  );
  const totalPending = Math.max(0, totalBilled - totalCollected);

  if (loading) {
    return (
      <div className="dashboard-grid-analytics">
        <div className="analytics-card">
          <div className="card-spinner-wrapper">
            <div className="spinner-border text-primary" role="status">
              <span className="visually-hidden">Loading...</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="dashboard-grid-analytics">
        <div className="analytics-card">
          <p style={{ color: "#f05537", margin: 0 }}>{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-grid-analytics">
      {/* Monthly Bookings */}
      <div className="analytics-card">
        <h6>Monthly Bookings</h6>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={monthlyData} margin={{ top: 4, right: 16, left: 0, bottom: 40 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: isMobile ? 10 : 11 }}
              angle={-35}
              textAnchor="end"
              interval={isMobile ? 2 : 0}
            />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Bar dataKey="count" name="Bookings" fill="#3d38a8" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Days With No Bookings */}
      <div className="analytics-card">
        <h6>Days With No Bookings <span style={{ fontSize: 11, color: "#888", fontWeight: 400 }}>(days so far with not a single booking)</span></h6>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={noBookingDaysData} margin={{ top: 16, right: 16, left: 0, bottom: 40 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: isMobile ? 10 : 11 }}
              angle={-35}
              textAnchor="end"
              interval={isMobile ? 2 : 0}
            />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip
              formatter={(val, name, props) => [
                props.payload.days ? `${val} of ${props.payload.days} days` : "No data yet",
                "No-booking days",
              ]}
            />
            <Bar dataKey="count" name="No-booking days" fill="#f05537" radius={[4, 4, 0, 0]}>
              <LabelList
                dataKey="count"
                position="top"
                formatter={(v) => (v > 0 ? v : "")}
                style={{ fontSize: 10, fill: "#555", fontWeight: 600 }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Revenue Cards */}
      <div className="analytics-card">
        <h6>Revenue Overview</h6>
        <div className="analytics-revenue-grid">
          <div className="analytics-revenue-card analytics-revenue-card--green">
            <div className="rev-label">Total Billed</div>
            <div className="rev-value">{formatCurrency(totalBilled)}</div>
          </div>
          <div className="analytics-revenue-card analytics-revenue-card--blue">
            <div className="rev-label">Total Collected</div>
            <div className="rev-value">{formatCurrency(totalCollected)}</div>
          </div>
          <div className="analytics-revenue-card analytics-revenue-card--amber">
            <div className="rev-label">Pending</div>
            <div className="rev-value">{formatCurrency(totalPending)}</div>
          </div>
          <div className="analytics-revenue-card analytics-revenue-card--blue">
            <div className="rev-label">{MONTHS[now.getMonth()]} Revenue</div>
            <div className="rev-value">{formatCurrency(thisMonthRevenue)}</div>
          </div>
        </div>
      </div>

      {/* Overall Monthly Revenue */}
      <div className="analytics-card">
        <h6>Overall Revenue — Last 12 Months <span style={{ fontSize: 11, color: "#888", fontWeight: 400 }}>(click bar to see details)</span></h6>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart
            data={monthlyRevenueData}
            margin={{ top: 4, right: 16, left: isMobile ? 42 : 8, bottom: isMobile ? 50 : 40 }}
          >
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: isMobile ? 9 : 11 }}
              angle={-45}
              textAnchor="end"
              interval={isMobile ? 2 : 0}
            />
            <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 11 }} width={isMobile ? 52 : 60} />
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const total = payload[0]?.payload?._total || 0;
                return (
                  <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 8, padding: "10px 14px", fontSize: 12 }}>
                    <p style={{ margin: "0 0 6px", fontWeight: 600 }}>{label}</p>
                    {payload.map((p) => {
                      const count = p.payload[`_count_${p.name}`] || 0;
                      return (
                        <p key={p.name} style={{ margin: "2px 0", color: p.fill }}>
                          {p.name} ({count}): ₹{p.value.toLocaleString("en-IN")}
                        </p>
                      );
                    })}
                    <p style={{ margin: "6px 0 0", fontWeight: 700, borderTop: "1px solid #e5e7eb", paddingTop: 6 }}>
                      Total: ₹{total.toLocaleString("en-IN")}
                    </p>
                  </div>
                );
              }}
            />
            {!isMobile && <Legend verticalAlign="top" wrapperStyle={{ fontSize: 11 }} />}
            {revenuePackageNames.map((pkg, i, arr) => (
              <Bar
                key={pkg}
                dataKey={pkg}
                name={pkg}
                stackId="rev"
                fill={BAR_COLORS[i % BAR_COLORS.length]}
                radius={i === arr.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                cursor="pointer"
                onClick={(data) => {
                  const { label } = data;
                  const [mon, yr] = label.split(" ");
                  const monthIdx = MONTHS.indexOf(mon);
                  const year = parseInt(yr, 10);
                  const filtered = bookings.filter((b) => {
                    if (!b.event_date || isCancelled(b)) return false;
                    const [y, m] = b.event_date.split("-").map(Number);
                    return y === year && m - 1 === monthIdx;
                  });
                  setRevenueModal({ label, bookings: filtered });
                }}
              >
                {i === arr.length - 1 && (
                  <LabelList
                    dataKey="_total"
                    position="top"
                    formatter={(v) => v > 0 ? formatCurrency(v) : ""}
                    style={{ fontSize: 10, fill: "#555", fontWeight: 600 }}
                  />
                )}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Revenue Drill-down Modal */}
      {revenueModal && (
        <div className="ps-modal-overlay" onClick={() => setRevenueModal(null)}>
          <div className="rev-modal" onClick={(e) => e.stopPropagation()}>

            {/* Header */}
            <div className="rev-modal__header">
              <div>
                <span className="rev-modal__eyebrow">Revenue Breakdown</span>
                <h4 className="rev-modal__title">{revenueModal.label}</h4>
              </div>
              <button className="rev-modal__close" onClick={() => setRevenueModal(null)} aria-label="Close">×</button>
            </div>

            {/* Summary chips */}
            {revenueModal.bookings.length > 0 && (() => {
              const total = revenueModal.bookings.reduce((s, b) => s + bookingTotal(b), 0);
              return (
                <div className="rev-modal__chips">
                  <div className="rev-chip rev-chip--green">
                    <span className="rev-chip__label">Total Revenue</span>
                    <span className="rev-chip__value">{formatCurrency(total)}</span>
                  </div>
                  <div className="rev-chip rev-chip--blue">
                    <span className="rev-chip__label">Bookings</span>
                    <span className="rev-chip__value">{revenueModal.bookings.length}</span>
                  </div>
                  <div className="rev-chip rev-chip--purple">
                    <span className="rev-chip__label">Avg / Booking</span>
                    <span className="rev-chip__value">{formatCurrency(Math.round(total / revenueModal.bookings.length))}</span>
                  </div>
                </div>
              );
            })()}

            {/* Body */}
            <div className="rev-modal__body">
              {revenueModal.bookings.length === 0 ? (
                <div className="rev-modal__empty">No bookings found for this month.</div>
              ) : (
                <div className="rev-modal__scroll">
                  <table className="rev-table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Package</th>
                        <th>Event Date</th>
                        <th>Status</th>
                        <th className="rev-table__right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {revenueModal.bookings.map((b) => (
                        <tr key={b.booking_id}>
                          <td>
                            <a
                              className="rev-table__link"
                              href={`/bookings/older?id=${b.booking_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {b.customer_name || "—"}
                            </a>
                          </td>
                          <td>{b.package_name || "—"}</td>
                          <td>{b.event_date || "—"}</td>
                          <td>
                            <span className={`rev-status rev-status--${(b.status || "unknown").toLowerCase()}`}>
                              {b.status || "unknown"}
                            </span>
                          </td>
                          <td className="rev-table__right rev-table__amount">
                            {formatCurrency(bookingTotal(b))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Month-over-Month Daily Comparison */}
      <div className="analytics-card">
        <h6>Daily Bookings — Last 4 Months</h6>
        <div className="analytics-month-summary">
          {comparisonMonths.map((mon, i) => {
            const total = dailyComparisonData.reduce((s, row) => s + (row[mon] || 0), 0);
            const colors = ["#3d38a8", "#f7941d", "#2bba8f", "#e91e8c"];
            return (
              <div key={mon} className="analytics-month-badge" style={{ borderLeft: `3px solid ${colors[i]}` }}>
                <span style={{ color: "#666" }}>{mon} (till {now.getDate()}th): </span>
                <strong style={{ color: colors[i] }}>{total} booking{total !== 1 ? "s" : ""}</strong>
              </div>
            );
          })}
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={dailyComparisonData} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={isMobile ? 14 : 5} label={{ value: "Day of Month", position: "insideBottom", offset: -2, fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend verticalAlign="top" />
            <Line type="monotone" dataKey={comparisonMonths[0]} stroke="#3d38a8" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
            <Line type="monotone" dataKey={comparisonMonths[1]} stroke="#f7941d" strokeWidth={2} dot={false} activeDot={{ r: 4 }} strokeDasharray="5 5" />
            <Line type="monotone" dataKey={comparisonMonths[2]} stroke="#2bba8f" strokeWidth={2} dot={false} activeDot={{ r: 4 }} strokeDasharray="4 4" />
            <Line type="monotone" dataKey={comparisonMonths[3]} stroke="#e91e8c" strokeWidth={2} dot={false} activeDot={{ r: 4 }} strokeDasharray="2 4" />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Package Revenue This Month */}
      <div className="analytics-card">
        <h6>Package Revenue — {MONTHS[now.getMonth()]} {now.getFullYear()}</h6>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={packageRevenueData} margin={{ top: 4, right: 16, left: 8, bottom: 40 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 11 }} angle={-25} textAnchor="end" interval={0} />
            <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(val, name, props) => [`₹${val.toLocaleString("en-IN")} (${props.payload.count} booking${props.payload.count !== 1 ? "s" : ""})`, "Revenue"]} />
            <Bar dataKey="revenue" name="Revenue" radius={[4, 4, 0, 0]}>
              {packageRevenueData.map((entry, i) => (
                <Cell key={entry.name} fill={BAR_COLORS[i % BAR_COLORS.length]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Bottom row: Status + Celebrations + Packages */}
      <div className="analytics-charts-grid">
        {/* Booking Status Donut */}
        <div className="analytics-card">
          <h6>Booking Status</h6>
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie
                data={statusData}
                cx="50%"
                cy="45%"
                innerRadius={50}
                outerRadius={80}
                paddingAngle={3}
                dataKey="value"
              >
                {statusData.map((entry, i) => (
                  <Cell
                    key={entry.name}
                    fill={STATUS_COLORS[entry.name] || BAR_COLORS[i % BAR_COLORS.length]}
                  />
                ))}
              </Pie>
              <Legend
                formatter={(value) => value.charAt(0).toUpperCase() + value.slice(1)}
              />
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Top Celebrations */}
        <div className="analytics-card">
          <h6>Top Celebrations</h6>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart
              data={celebrationData}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={90} />
              <Tooltip />
              <Bar dataKey="count" name="Bookings" radius={[0, 4, 4, 0]}>
                {celebrationData.map((entry, i) => (
                  <Cell key={entry.name} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Package Popularity */}
        <div className="analytics-card">
          <h6>Package Popularity</h6>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart
              data={packageData}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={90} />
              <Tooltip />
              <Bar dataKey="count" name="Bookings" radius={[0, 4, 4, 0]}>
                {packageData.map((entry, i) => (
                  <Cell key={entry.name} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Referral Sources */}
        <div className="analytics-card">
          <h6>How Did Customers Hear About Us?</h6>
          {referralData.length === 0 ? (
            <p style={{ color: "#888", fontSize: 13 }}>No referral data available.</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart
                data={referralData}
                margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="Customers" radius={[4, 4, 0, 0]}>
                  {referralData.map((entry, i) => (
                    <Cell key={entry.name} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                  ))}
                  <LabelList dataKey="count" position="top" style={{ fontSize: 12, fontWeight: 600 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
};

export default AnalyticsSection;