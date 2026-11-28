import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import logo from "../images/logo_mark.png";
import { BASE_URL } from "../services/utils";
import "./BookNow.css";
import "./Availability.css";

const toISODate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Bookings store the slot as text in two formats: the public form saves "3:00 PM",
// the staff form saves 24-hour "15:00". Both are IST wall-clock times.
// Returns minutes after midnight, or null if unreadable.
function slotMinutes(slot) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec((slot || "").trim());
  if (!m) return null;
  let h = Number(m[1]);
  const meridiem = (m[3] || "").toUpperCase();
  if (meridiem) h = (h % 12) + (meridiem === "PM" ? 12 : 0);
  return h * 60 + Number(m[2]);
}

const fmtMinutes = (total) => {
  const h = Math.floor(total / 60) % 24;
  return `${h % 12 || 12}:${String(total % 60).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

// "15:00" or "3:00 PM" -> "3:00 PM"; anything unreadable is shown as stored
function formatSlot(slot) {
  const mins = slotMinutes(slot);
  return mins === null ? slot : fmtMinutes(mins);
}

// start + "1.5 Hours (Classic)" -> end time, e.g. "4:30 PM"
function endTime(slot, duration) {
  const start = slotMinutes(slot);
  const hours = parseFloat(duration);
  if (start === null || Number.isNaN(hours)) return null;
  return fmtMinutes(start + Math.round(hours * 60));
}

// "2026-11-20" -> local Date (new Date("2026-11-20") would be UTC midnight)
function fromISODate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

const STATUS_LABEL = { confirmed: "Confirmed", pending: "Pending" };

// Public page (/availability): pick a date, see that day's bookings as cards.
// The public API returns the schedule, celebrant name and the phone's last 4 digits.
// The full phone number comes from a login-only endpoint and is shown just to
// signed-in staff; everyone else gets a "View booking details" link via login.
export default function Availability() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [date, setDateState] = useState(() => fromISODate(searchParams.get("date")) || new Date());
  const [token, setToken] = useState(() => localStorage.getItem("access_token"));
  const [contacts, setContacts] = useState({});

  // keep ?date= in the URL so login can bring staff back to the same day
  const setDate = (d) => {
    setDateState(d);
    if (d) setSearchParams({ date: toISODate(d) }, { replace: true });
  };
  const [bookings, setBookings] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // "YYYY-MM-DD" -> number of bookings, for the month shown in the calendar
  const [month, setMonth] = useState(date);
  const [busyDays, setBusyDays] = useState({});

  const monthKey = toISODate(month).slice(0, 7);
  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE_URL}/public/availability/month?month=${monthKey}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => !cancelled && setBusyDays(data.days || {}))
      .catch(() => !cancelled && setBusyDays({}));
    return () => { cancelled = true; };
  }, [monthKey]);

  useEffect(() => {
    if (!date) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    fetch(`${BASE_URL}/public/availability?date=${toISODate(date)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => !cancelled && setBookings(data.bookings))
      .catch(() => !cancelled && setError("Couldn't load bookings for this date. Please try again."))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [date]);

  // Signed-in staff: fetch name + phone for this day's bookings.
  const dayKey = date ? toISODate(date) : "";
  useEffect(() => {
    if (!token || !dayKey) { setContacts({}); return; }
    let cancelled = false;
    fetch(`${BASE_URL}/bookings/contacts-by-event-date?date=${dayKey}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => {
        if (r.status === 401) {
          // expired session: fall back to the public view with login links
          ["access_token", "current_user", "role"].forEach((k) => localStorage.removeItem(k));
          if (!cancelled) setToken(null);
          return {};
        }
        return r.ok ? r.json() : {};
      })
      .then((data) => !cancelled && setContacts(data || {}))
      .catch(() => !cancelled && setContacts({}));
    return () => { cancelled = true; };
  }, [token, dayKey]);

  const goLogin = () =>
    navigate(`/login?next=${encodeURIComponent(`/availability?date=${dayKey}`)}`);

  const label = date?.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const count = bookings?.length ?? 0;

  return (
    <div className="bn-root av-page">
      <nav className="bn-nav">
        <img src={logo} alt="Birthday Box" className="bn-logo" onClick={() => navigate("/")} />
        <span className="bn-nav-title">Check Availability</span>
        <button className="bn-nav-back" onClick={() => navigate("/login")}>← Login</button>
      </nav>

      <div className="av-wrap">
        <h2 className="av-h2">Pick a date</h2>
        <p className="av-sub">See which time slots are already booked on that day.</p>

        <div className="av-layout">
          <div className="av-picker">
            <DatePicker
              selected={date}
              onChange={(d) => { setDate(d); if (d) setMonth(d); }}
              onMonthChange={setMonth}
              inline
              renderDayContents={(day, d) => {
                const n = busyDays[toISODate(d)];
                return (
                  <span className="av-daycell" title={n ? `${n} ${n === 1 ? "booking" : "bookings"}` : undefined}>
                    {day}
                    {n ? <span className="av-dot" aria-hidden="true" /> : null}
                  </span>
                );
              }}
            />
            <p className="av-legend"><span className="av-dot av-dot--legend" aria-hidden="true" /> Has bookings</p>
          </div>

          <section className="av-day" aria-live="polite">
            <header className="av-day-head">
              <span className="av-date">{label}</span>
              {!loading && !error && bookings && (
                <span className="av-badge">{count} {count === 1 ? "booking" : "bookings"}</span>
              )}
            </header>

            {loading ? (
              <p className="av-muted">Loading…</p>
            ) : error ? (
              <p className="av-error">{error}</p>
            ) : count === 0 ? (
              <div className="av-empty">
                <span aria-hidden="true">🎉</span>
                <p>No bookings yet. The whole day is open.</p>
              </div>
            ) : (
              <ul className="av-cards">
                {bookings.map((b, i) => {
                  const end = endTime(b.time_slot, b.duration);
                  const status = (b.status || "").toLowerCase();
                  return (
                    <li className="av-card" key={`${b.time_slot}-${i}`}>
                      <div className="av-time">
                        <strong>{b.time_slot ? formatSlot(b.time_slot) : "Time TBD"}</strong>
                        {end && <span>to {end}</span>}
                      </div>
                      <div className="av-info">
                        <div className="av-info-top">
                          <span className="av-pkg">{b.package_name || "Package"}</span>
                          {STATUS_LABEL[status] && (
                            <span className={`av-status av-status--${status}`}>{STATUS_LABEL[status]}</span>
                          )}
                        </div>
                        <div className="av-meta">
                          {b.celebration_name && <span>🎈 {b.celebration_name}</span>}
                          {b.duration && <span>⏱ {b.duration}</span>}
                        </div>
                        {(() => {
                          const c = token ? contacts[b.booking_id] : null;
                          const name = c?.name || b.celebrant_name;
                          return (
                            <div className="av-contact">
                              {name && (
                                <span className="av-name" title={name}>👤 {name}</span>
                              )}
                              {c?.phone_number ? (
                                <a className="av-phone" href={`tel:${c.phone_number}`}>📞 {c.phone_number}</a>
                              ) : b.phone_last4 ? (
                                <span className="av-phone av-phone--masked" aria-label={`Phone ending in ${b.phone_last4}`}>
                                  📞 •••• {b.phone_last4}
                                </span>
                              ) : null}
                              {!token && (
                                <button type="button" className="av-login-link" onClick={goLogin}>
                                  🔒 View booking details
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
