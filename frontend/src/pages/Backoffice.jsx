import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { notify, confirmDialog } from "../components/Notify";
import { fetchPackage } from "../services/bookingServices";
import {
  MENU_DURATIONS,
  ADDONS,
  priceToNumber,
} from "../data/packageCatalog";
import {
  canUseBackoffice,
  fetchBackofficeItems,
  addBackofficeItem,
  updateBackofficeItem,
  deleteBackofficeItem,
  fetchBookingProfits,
} from "../services/backofficeService";
import "../css/Backoffice.css";

const inr = (n) =>
  "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const pct = (n) => `${Number(n || 0).toFixed(1)}%`;
const pctOf = (profit, price) => (Number(price) > 0 ? (Number(profit) / Number(price)) * 100 : 0);

// Durations exactly as bookings store them, so a cost-sheet row matches its bookings.
const DURATIONS = [
  { value: "30 Minutes", short: "30 min", packages: [] },
  ...MENU_DURATIONS.map((d) => ({
    value: d.timeSlot,
    short: d.title.replace(" Hours", " hr").replace(" Hour", " hr"),
    packages: d.packages,
  })),
];
const monthLabel = (m) => {
  const [y, mo] = (m || "").split("-").map(Number);
  return y ? new Date(y, mo - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" }) : "";
};

const shortDuration = (v) => DURATIONS.find((d) => d.value === v)?.short || v;

// Package chips per duration, with the price the menu charges for that duration.
const catalogPackages = (duration) =>
  (DURATIONS.find((d) => d.value === duration)?.packages || []).map((p) => ({
    name: p.label.split(" = ")[0].trim(),
    price: priceToNumber(p.price),
    duration,
  }));

// Add-on chips: the name as it starts the booking line ("Fog Entry - ₹750" -> "Fog Entry").
const ADDON_PICKS = [
  ...ADDONS.map((a) => ({ name: a.label.split(" - ")[0].trim(), price: a.price, duration: null })),
  { name: "Extra guests", price: 100, duration: null },
];

const readError = (err) => {
  try {
    const d = JSON.parse(err.message)?.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((x) => x.msg).join(", ");
  } catch { /* not JSON */ }
  return err.message || "Something went wrong.";
};

const sameItem = (i, name, duration) =>
  i.name.toLowerCase() === name.toLowerCase() && (i.duration || null) === (duration || null);

const emptyForm = { name: "", duration: "", price: "", profit: "" };

function Chip({ pick, active, onPick }) {
  return (
    <button type="button" className={`bo-chip${active ? " bo-chip--active" : ""}`} onClick={() => onPick(pick)}>
      {pick.name}
      {pick.price != null && <span className="bo-chip-price">{inr(pick.price)}</span>}
    </button>
  );
}

function ItemsTab({ items, reload, otherPackages }) {
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pickDuration, setPickDuration] = useState("1 Hour (Quick)");
  const profitRef = useRef(null);

  const notAdded = (p) => !items.some((i) => sameItem(i, p.name, p.duration));
  const packagePicks = catalogPackages(pickDuration).filter(notAdded);
  const otherPicks = otherPackages
    .filter((n) => !catalogPackages(pickDuration).some((p) => p.name.toLowerCase() === n.name.toLowerCase()))
    .map((p) => ({ ...p, duration: pickDuration }))
    .filter(notAdded);
  const addonPicks = ADDON_PICKS.filter(notAdded);

  // Quick pick: fill in name, duration and price, then jump to profit.
  const pick = (p) => {
    setEditingId(null);
    setForm({
      name: p.name,
      duration: p.duration || "",
      price: p.price != null ? String(p.price) : "",
      profit: "",
    });
    setTimeout(() => profitRef.current?.focus(), 0);
  };

  const totals = useMemo(() => {
    const price = items.reduce((s, i) => s + i.price, 0);
    const profit = items.reduce((s, i) => s + i.profit, 0);
    return { price, profit, percent: pctOf(profit, price) };
  }, [items]);

  const reset = () => { setForm(emptyForm); setEditingId(null); };

  const submit = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    const price = Number(form.price);
    const profit = Number(form.profit);
    if (!name) return notify.warning("Enter the item name.");
    if (!(price > 0)) return notify.warning("Enter a price greater than 0.");
    if (form.profit === "" || isNaN(profit)) return notify.warning("Enter the profit.");
    if (profit > price) return notify.warning("Profit can't be more than the price.");
    const body = { name, duration: form.duration || null, price, profit };
    setSaving(true);
    try {
      if (editingId) await updateBackofficeItem(editingId, body);
      else await addBackofficeItem(body);
      notify.success(editingId ? "Item updated." : "Item added.");
      reset();
      reload();
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const edit = (item) => {
    setEditingId(item.item_id);
    setForm({
      name: item.name,
      duration: item.duration || "",
      price: String(item.price),
      profit: String(item.profit),
    });
  };

  const remove = async (item) => {
    const what = item.duration ? `${item.name} (${shortDuration(item.duration)})` : item.name;
    if (!await confirmDialog({ message: `Delete "${what}"?`, title: "Delete item?", confirmText: "Delete", tone: "danger" })) return;
    try {
      await deleteBackofficeItem(item.item_id);
      if (editingId === item.item_id) reset();
      reload();
    } catch (err) {
      notify.error(readError(err));
    }
  };

  return (
    <>
      <form className="bo-card bo-form" onSubmit={submit}>
        <h2 className="bo-card-title">{editingId ? "Edit item" : "Add item"}</h2>

        {!editingId && (
          <div className="bo-quick">
            <div className="bo-quick-group">
              <span className="bo-quick-label">Packages for</span>
              <div className="bo-seg" role="tablist">
                {DURATIONS.map((d) => (
                  <button type="button" key={d.value} role="tab" aria-selected={pickDuration === d.value}
                    className={`bo-seg-btn${pickDuration === d.value ? " bo-seg-btn--active" : ""}`}
                    onClick={() => setPickDuration(d.value)}>
                    {d.short}
                  </button>
                ))}
              </div>
              <div className="bo-chips">
                {packagePicks.map((p) => (
                  <Chip key={p.name} pick={p} onPick={pick}
                    active={form.name === p.name && form.duration === p.duration} />
                ))}
                {otherPicks.map((p) => (
                  <Chip key={`o-${p.name}`} pick={p} onPick={pick}
                    active={form.name === p.name && form.duration === p.duration} />
                ))}
                {packagePicks.length + otherPicks.length === 0 && (
                  <span className="bo-hint bo-hint--inline">All packages for {shortDuration(pickDuration)} are on the list.</span>
                )}
              </div>
            </div>
            {addonPicks.length > 0 && (
              <div className="bo-quick-group">
                <span className="bo-quick-label">Add-ons (same for every duration)</span>
                <div className="bo-chips">
                  {addonPicks.map((p) => (
                    <Chip key={p.name} pick={p} onPick={pick} active={form.name === p.name && !form.duration} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="bo-form-row">
          <label className="bo-field">
            <span>Item</span>
            <input placeholder="e.g. BASIC or Fog Entry" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="bo-field">
            <span>Duration</span>
            <select value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })}>
              <option value="">Any duration</option>
              {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.value}</option>)}
            </select>
          </label>
          <label className="bo-field">
            <span>Price (₹)</span>
            <input type="number" min="0" step="any" placeholder="999" value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </label>
          <label className="bo-field">
            <span>Profit (₹)</span>
            <input ref={profitRef} type="number" step="any" placeholder="600" value={form.profit}
              onChange={(e) => setForm({ ...form, profit: e.target.value })} />
          </label>
          <div className="bo-field bo-field--readout">
            <span>Profit %</span>
            <strong>{form.price && form.profit !== "" ? pct(pctOf(form.profit, form.price)) : "—"}</strong>
          </div>
          <div className="bo-form-actions">
            {editingId && <button type="button" className="bo-btn bo-btn--ghost" onClick={reset}>Cancel</button>}
            <button className="bo-btn" disabled={saving}>{saving ? "Saving…" : editingId ? "Save" : "Add item"}</button>
          </div>
        </div>
        <p className="bo-hint">
          Packages earn a different profit for each duration, so add one row per duration you sell.
          A row with "Any duration" is used when there's no row for the booking's exact duration.
        </p>
      </form>

      <div className="bo-card">
        <table className="bo-table bo-stack bo-table--items">
          <thead>
            <tr>
              <th>Item</th>
              <th>Duration</th>
              <th className="num">Price</th>
              <th className="num">Profit</th>
              <th className="num">Profit %</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td colSpan={6} className="bo-empty">No items yet. Pick a package or add-on above.</td></tr>
            ) : items.map((i) => (
              <tr key={i.item_id}>
                <td className="bo-cell-title" data-label="Item">{i.name}</td>
                <td data-label="Duration">{i.duration ? shortDuration(i.duration) : <span className="bo-muted">Any</span>}</td>
                <td className="num" data-label="Price">{inr(i.price)}</td>
                <td className="num" data-label="Profit">{inr(i.profit)}</td>
                <td className="num" data-label="Profit %"><span className="bo-pill">{pct(i.profit_percent)}</span></td>
                <td className="bo-row-actions bo-cell-full">
                  <button className="bo-link" onClick={() => edit(i)}>Edit</button>
                  <button className="bo-link bo-link--danger" onClick={() => remove(i)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
          {items.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={2} className="bo-cell-title">Total ({items.length} items)</td>
                <td className="num" data-label="Price">{inr(totals.price)}</td>
                <td className="num" data-label="Profit">{inr(totals.profit)}</td>
                <td className="num" data-label="Profit %">{pct(totals.percent)}</td>
                <td className="bo-hide-sm"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}

// Where a booking's profit comes from: one line per package / add-on.
function Breakdown({ booking }) {
  const lines = booking.lines;
  const linesTotal = lines.reduce((s, l) => s + l.amount, 0);
  // Discounts or manual price changes: the booking total differs from its lines.
  const diff = Math.round((booking.amount - linesTotal) * 100) / 100;
  return (
    <div className="bo-breakdown">
      <table className="bo-table bo-table--inner bo-stack">
        <thead>
          <tr>
            <th>Item</th>
            <th>Profit taken from</th>
            <th className="num">Charged</th>
            <th className="num">Profit</th>
            <th className="num">Profit %</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="bo-cell-title">
                <span className="bo-kind">{l.kind === "package" ? "Package" : "Add-on"}</span>
                {l.label}
                {l.detail && <span className="bo-muted"> · {l.detail}</span>}
              </td>
              <td className="bo-cell-full" data-label="Profit taken from">
                {l.matched_item
                  ? <>{l.matched_item}{l.quantity > 1 && <span className="bo-muted"> × {l.quantity}</span>}</>
                  : <span className="bo-warn">Not on cost sheet</span>}
              </td>
              <td className="num" data-label="Charged">{inr(l.amount)}</td>
              <td className="num" data-label="Profit">{inr(l.profit)}</td>
              <td className="num" data-label="Profit %">{l.matched_item ? pct(l.profit_percent) : "—"}</td>
            </tr>
          ))}
          {diff !== 0 && (
            <tr>
              <td className="bo-cell-title"><span className="bo-kind">Other</span>{diff < 0 ? "Discount" : "Extra charge"}</td>
              <td className="bo-cell-full"><span className="bo-muted">Booking total differs from its items</span></td>
              <td className="num" data-label="Charged">{diff < 0 ? "−" : ""}{inr(Math.abs(diff))}</td>
              <td className="num" data-label="Profit">{inr(0)}</td>
              <td className="num" data-label="Profit %">—</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2} className="bo-cell-title">Booking #{booking.booking_id} total</td>
            <td className="num" data-label="Charged">{inr(booking.amount)}</td>
            <td className="num" data-label="Profit">{inr(booking.profit)}</td>
            <td className="num" data-label="Profit %">{pct(booking.profit_percent)}</td>
          </tr>
        </tfoot>
      </table>
      {booking.unmatched_items.length > 0 && (
        <p className="bo-hint">
          Lines marked "Not on cost sheet" add no profit. Add them on the Items &amp; margins tab
          (for packages, with this booking's duration) and the profit updates here.
        </p>
      )}
    </div>
  );
}

function SummaryCard({ title, totals, accent }) {
  return (
    <div className={`bo-sum${accent ? " bo-sum--accent" : ""}`}>
      <div className="bo-sum-title">{title}</div>
      <div className="bo-sum-grid">
        <div><span>Amount</span><strong>{inr(totals.amount)}</strong></div>
        <div><span>Profit</span><strong>{inr(totals.profit)}</strong></div>
        <div><span>Profit %</span><strong>{pct(totals.profit_percent)}</strong></div>
      </div>
      <div className="bo-sum-foot">{totals.bookings} active booking{totals.bookings === 1 ? "" : "s"}</div>
    </div>
  );
}

function BookingsTab({ data, onMonthChange, loading }) {
  const [openId, setOpenId] = useState(null);
  const [query, setQuery] = useState("");
  if (!data) return <div className="bo-card bo-empty">Loading…</div>;

  const months = data.months;
  const idx = months.findIndex((m) => m.month === data.month);
  const go = (m) => { setOpenId(null); setQuery(""); onMonthChange(m); };

  const q = query.trim().toLowerCase();
  const bookings = q
    ? data.bookings.filter((b) =>
        String(b.booking_id).includes(q) ||
        (b.customer_name || "").toLowerCase().includes(q) ||
        (b.package_name || "").toLowerCase().includes(q))
    : data.bookings;

  return (
    <>
    <div className="bo-card bo-monthbar">
      <div className="bo-month-picker">
        <button type="button" className="bo-month-step" aria-label="Previous month"
          disabled={idx < 0 || idx >= months.length - 1} onClick={() => go(months[idx + 1].month)}>
          <ChevronLeft size={16} />
        </button>
        <select className="bo-month-select" value={data.month} aria-label="Month"
          onChange={(e) => go(e.target.value)}>
          {months.map((m) => (
            <option key={m.month} value={m.month}>{monthLabel(m.month)} ({m.bookings})</option>
          ))}
        </select>
        <button type="button" className="bo-month-step" aria-label="Next month"
          disabled={idx <= 0} onClick={() => go(months[idx - 1].month)}>
          <ChevronRight size={16} />
        </button>
        {loading && <span className="bo-muted">Loading…</span>}
      </div>
      <div className="bo-sums">
        <SummaryCard title={monthLabel(data.month)} totals={data.month_totals} accent />
        <SummaryCard title="Overall (all months)" totals={data.overall_totals} />
      </div>
    </div>

    <div className="bo-card">
      <div className="bo-toolbar">
        <input className="bo-search" placeholder="Search this month: customer, booking # or package"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="bo-muted">Tap a booking to see the profit on each item.</span>
      </div>
      <table className="bo-table bo-stack bo-table--bookings">
        <thead>
          <tr>
            <th></th>
            <th>Booking</th>
            <th>Customer</th>
            <th>Date</th>
            <th>Package</th>
            <th>Duration</th>
            <th className="num">Amount</th>
            <th className="num">Profit</th>
            <th className="num">Profit %</th>
          </tr>
        </thead>
        <tbody>
          {bookings.length === 0 ? (
            <tr><td colSpan={9} className="bo-empty">
              {q ? "No bookings match your search." : `No active bookings in ${monthLabel(data.month)}.`}
            </td></tr>
          ) : bookings.map((b) => {
            const open = openId === b.booking_id;
            return (
              <Fragment key={b.booking_id}>
                <tr className={`bo-row-click${open ? " bo-row-open" : ""}`}
                  onClick={() => setOpenId(open ? null : b.booking_id)}
                  tabIndex={0} aria-expanded={open}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpenId(open ? null : b.booking_id))}>
                  <td className="bo-caret">{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                  <td className="bo-cell-id" data-label="Booking">#{b.booking_id}</td>
                  <td className="bo-cell-title" data-label="Customer">{b.customer_name || "—"}</td>
                  <td data-label="Date">{b.event_date || "—"}</td>
                  <td data-label="Package">
                    {b.package_name || "—"}
                    {b.unmatched_items.length > 0 && (
                      <div className="bo-unmatched">{b.unmatched_items.length} not on cost sheet</div>
                    )}
                  </td>
                  <td data-label="Duration">{b.duration ? shortDuration(b.duration) : <span className="bo-muted">—</span>}</td>
                  <td className="num" data-label="Amount">{inr(b.amount)}</td>
                  <td className="num" data-label="Profit">{inr(b.profit)}</td>
                  <td className="num" data-label="Profit %"><span className="bo-pill">{pct(b.profit_percent)}</span></td>
                </tr>
                {open && (
                  <tr className="bo-row-detail">
                    <td colSpan={9} className="bo-cell-full"><Breakdown booking={b} /></td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        {bookings.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={6} className="bo-cell-title">{monthLabel(data.month)} total ({bookings.length} bookings{q ? " shown" : ""})</td>
              <td className="num" data-label="Amount">{inr(bookings.reduce((s, b) => s + b.amount, 0))}</td>
              <td className="num" data-label="Profit">{inr(bookings.reduce((s, b) => s + b.profit, 0))}</td>
              <td className="num" data-label="Profit %">
                {pct(pctOf(bookings.reduce((s, b) => s + b.profit, 0), bookings.reduce((s, b) => s + b.amount, 0)))}
              </td>
            </tr>
          </tfoot>
        )}
      </table>
      <p className="bo-hint">
        Active bookings only (unconfirmed and cancelled are left out). Each package uses the profit for
        the booking's duration; older bookings with no duration saved use the duration whose price matches
        what was charged.
      </p>
    </div>
    </>
  );
}

const Backoffice = () => {
  const [tab, setTab] = useState("items");
  const [items, setItems] = useState([]);
  const [bookingData, setBookingData] = useState(null);
  const [packages, setPackages] = useState([]);
  const [month, setMonth] = useState(null); // null = this month (server decides)
  const [loadingMonth, setLoadingMonth] = useState(false);
  const allowed = canUseBackoffice();

  const reload = async (m = month) => {
    try {
      const [its, bp] = await Promise.all([fetchBackofficeItems(), fetchBookingProfits(m)]);
      setItems(its);
      setBookingData(bp);
    } catch (err) {
      notify.error(readError(err));
    }
  };

  const changeMonth = async (m) => {
    setMonth(m);
    setLoadingMonth(true);
    try {
      setBookingData(await fetchBookingProfits(m));
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setLoadingMonth(false);
    }
  };

  useEffect(() => {
    if (!allowed) return;
    reload();
    // Active packages that aren't on the menu (e.g. IPL streaming), offered too.
    fetchPackage()
      .then((pkgs) => setPackages(
        pkgs.filter((p) => p.is_active !== 0).map((p) => ({ name: p.package_name, price: p.price }))
      ))
      .catch(() => {});
  }, [allowed]);

  if (!allowed) return <Navigate to="/dashboard" replace />;

  return (
    <div className="bo-page">
      <header className="bo-header">
        <div>
          <h1 className="bo-title">Backoffice</h1>
          <p className="bo-subtitle">Item costs, profit per booking and overall profit.</p>
        </div>
      </header>

      <div className="bo-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "items"}
          className={`bo-tab${tab === "items" ? " bo-tab--active" : ""}`} onClick={() => setTab("items")}>
          Items &amp; margins
        </button>
        <button role="tab" aria-selected={tab === "bookings"}
          className={`bo-tab${tab === "bookings" ? " bo-tab--active" : ""}`} onClick={() => setTab("bookings")}>
          Booked customers
        </button>
      </div>

      {tab === "items"
        ? <ItemsTab items={items} reload={reload} otherPackages={packages} />
        : <BookingsTab data={bookingData} onMonthChange={changeMonth} loading={loadingMonth} />}

      {bookingData && (
        <div className="bo-total">
          <div>
            <div className="bo-total-label">Total profit · {monthLabel(bookingData.month)}</div>
            <div className="bo-total-sub">
              from {bookingData.month_totals.bookings} bookings worth {inr(bookingData.month_totals.amount)}
              {" · "}overall {inr(bookingData.overall_totals.profit)} profit on {inr(bookingData.overall_totals.amount)}
            </div>
          </div>
          <div className="bo-total-figures">
            <div className="bo-total-value">{inr(bookingData.month_totals.profit)}</div>
            <div className="bo-total-pct">{pct(bookingData.month_totals.profit_percent)} margin</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Backoffice;
