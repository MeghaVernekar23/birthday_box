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
  setLineDiscount,
  clearLineDiscount,
  fetchFinance,
  addExpense,
  updateExpense,
  deleteExpense,
} from "../services/backofficeService";
import ExpensePie from "../components/ExpensePie";
import "../css/Backoffice.css";

// Losses show as "−₹399".
const inr = (n) => {
  const v = Number(n || 0);
  return (v < 0 ? "−₹" : "₹") + Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
};
const lossClass = (n) => (Number(n) < 0 ? "bo-loss" : "");
const pill = (n) => <span className={`bo-pill${Number(n) < 0 ? " bo-pill--loss" : ""}`}>{pct(n)}</span>;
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
const CUSTOM = "__custom__";

function ItemsTab({ items, reload, otherPackages }) {
  const [form, setForm] = useState(emptyForm);
  const [custom, setCustom] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const profitRef = useRef(null);
  const customRef = useRef(null);

  // Every package name on the menu (any duration) plus active packages that aren't on it.
  const packageNames = useMemo(() => {
    const names = [];
    const add = (n) => { if (n && !names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n); };
    DURATIONS.forEach((d) => catalogPackages(d.value).forEach((p) => add(p.name)));
    otherPackages.forEach((p) => add(p.name));
    return names;
  }, [otherPackages]);
  const isAddon = (name) => ADDON_PICKS.some((a) => a.name.toLowerCase() === name.toLowerCase());
  // Exact match: the select only shows a value that is one of its options.
  const known = (name) => ADDON_PICKS.some((a) => a.name === name) || packageNames.includes(name);

  // Price for an item at a duration: the menu price for that duration, else the add-on / package price.
  const priceFor = (name, duration) => {
    const lower = name.toLowerCase();
    const menu = catalogPackages(duration).find((p) => p.name.toLowerCase() === lower);
    if (menu) return menu.price;
    const addon = ADDON_PICKS.find((a) => a.name.toLowerCase() === lower);
    if (addon) return addon.price;
    const other = otherPackages.find((p) => p.name.toLowerCase() === lower);
    return other ? other.price : null;
  };
  const taken = (name, duration) =>
    items.some((i) => i.item_id !== editingId && sameItem(i, name, duration));

  const chooseItem = (value) => {
    if (value === CUSTOM) {
      setCustom(true);
      setForm({ ...form, name: "" });
      setTimeout(() => customRef.current?.focus(), 0);
      return;
    }
    setCustom(false);
    if (!value) return setForm({ ...form, name: "" });
    // Add-ons cost the same for every duration.
    const duration = isAddon(value) ? "" : form.duration;
    const price = priceFor(value, duration);
    setForm({ ...form, name: value, duration, price: price != null ? String(price) : form.price });
    setTimeout(() => profitRef.current?.focus(), 0);
  };

  const chooseDuration = (duration) => {
    const price = form.name && !custom ? priceFor(form.name, duration) : null;
    setForm({ ...form, duration, price: price != null ? String(price) : form.price });
  };

  const optionLabel = (name) => {
    const duration = isAddon(name) ? "" : form.duration;
    const price = priceFor(name, duration);
    return `${name}${price != null ? ` · ${inr(price)}` : ""}${taken(name, duration) ? " (added)" : ""}`;
  };

  const totals = useMemo(() => {
    const price = items.reduce((s, i) => s + i.price, 0);
    const profit = items.reduce((s, i) => s + i.profit, 0);
    return { price, profit, percent: pctOf(profit, price) };
  }, [items]);

  const reset = () => { setForm(emptyForm); setCustom(false); setEditingId(null); };

  const submit = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    const price = Number(form.price);
    const profit = Number(form.profit);
    if (!name) return notify.warning("Select an item.");
    if (taken(name, form.duration)) return notify.warning("That item is already on the list for this duration.");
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
    setCustom(false);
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

        <div className="bo-form-row">
          <label className="bo-field">
            <span>Duration</span>
            <select value={form.duration} onChange={(e) => chooseDuration(e.target.value)}>
              <option value="">Any duration</option>
              {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.value}</option>)}
            </select>
          </label>
          <label className="bo-field bo-field--item">
            <span>Item</span>
            <select value={custom ? CUSTOM : form.name} onChange={(e) => chooseItem(e.target.value)}>
              <option value="">Select an item…</option>
              {form.name && !custom && !known(form.name) && <option value={form.name}>{form.name}</option>}
              <optgroup label="Packages">
                {packageNames.map((n) => (
                  <option key={n} value={n} disabled={taken(n, form.duration)}>{optionLabel(n)}</option>
                ))}
              </optgroup>
              <optgroup label="Add-ons (any duration)">
                {ADDON_PICKS.map((a) => (
                  <option key={a.name} value={a.name} disabled={taken(a.name, "")}>{optionLabel(a.name)}</option>
                ))}
              </optgroup>
              <option value={CUSTOM}>Other item…</option>
            </select>
            {custom && (
              <input ref={customRef} placeholder="Item name" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} />
            )}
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
              <tr><td colSpan={6} className="bo-empty">No items yet. Select a package or add-on above.</td></tr>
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
// Each line's charged price can be discounted; the item's cost stays fixed, so the
// discount comes off the profit (selling below cost shows a loss). The discount is
// saved on the booking itself, so its total matches everywhere else in the app.
function Breakdown({ booking, onChanged }) {
  const [editKey, setEditKey] = useState(null);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const lines = booking.lines;
  const listedTotal = lines.reduce((s, l) => s + l.listed_amount, 0);
  // Price changes made on the booking itself: its total differs from its lines.
  const diff = Math.round((booking.listed_amount - listedTotal) * 100) / 100;

  const startEdit = (l) => { setEditKey(l.line_key); setValue(String(l.amount)); };
  const cancel = () => { setEditKey(null); setValue(""); };

  const save = async (l) => {
    const charged = Number(value);
    if (value === "" || isNaN(charged) || charged < 0) return notify.warning("Enter the amount the customer paid.");
    setSaving(true);
    try {
      await setLineDiscount(booking.booking_id, l.line_key, charged);
      cancel();
      await onChanged();
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const reset = async (l) => {
    setSaving(true);
    try {
      await clearLineDiscount(booking.booking_id, l.line_key);
      await onChanged();
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bo-breakdown" onClick={(e) => e.stopPropagation()}>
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
          {lines.map((l) => (
            <tr key={l.line_key} className={l.discounted ? "bo-line-discounted" : ""}>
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
              <td className="num bo-charged" data-label="Charged">
                {editKey === l.line_key ? (
                  <form className="bo-charge-edit" onSubmit={(e) => { e.preventDefault(); save(l); }}>
                    <input type="number" min="0" step="any" value={value} autoFocus
                      aria-label={`Amount charged for ${l.label}`}
                      onChange={(e) => setValue(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && cancel()} />
                    <button className="bo-btn bo-btn--sm" disabled={saving}>{saving ? "…" : "Save"}</button>
                    <button type="button" className="bo-btn bo-btn--sm bo-btn--ghost" onClick={cancel}>Cancel</button>
                  </form>
                ) : (
                  <>
                    {l.discounted && <span className="bo-strike">{inr(l.listed_amount)}</span>}
                    <span className={l.discounted ? "bo-discounted" : ""}>{inr(l.amount)}</span>
                    <span className="bo-charge-actions">
                      <button type="button" className="bo-link" disabled={saving} onClick={() => startEdit(l)}>
                        {l.discounted ? "Edit" : "Discount"}
                      </button>
                      {l.discounted && (
                        <button type="button" className="bo-link bo-link--muted" disabled={saving} onClick={() => reset(l)}>
                          Reset
                        </button>
                      )}
                    </span>
                  </>
                )}
              </td>
              <td className={`num ${lossClass(l.profit)}`} data-label="Profit">{inr(l.profit)}</td>
              <td className={`num ${lossClass(l.profit)}`} data-label="Profit %">{l.matched_item ? pct(l.profit_percent) : "—"}</td>
            </tr>
          ))}
          {diff !== 0 && (
            <tr>
              <td className="bo-cell-title"><span className="bo-kind">Other</span>{diff < 0 ? "Discount on booking" : "Extra charge"}</td>
              <td className="bo-cell-full"><span className="bo-muted">Booking total differs from its items</span></td>
              <td className="num" data-label="Charged">{diff < 0 ? "−" : ""}{inr(Math.abs(diff))}</td>
              <td className="num" data-label="Profit">{inr(0)}</td>
              <td className="num" data-label="Profit %">—</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2} className="bo-cell-title">
              Booking #{booking.booking_id} total
              {booking.discount > 0 && <span className="bo-disc-note"> · {inr(booking.discount)} discount given</span>}
            </td>
            <td className="num" data-label="Charged">{inr(booking.amount)}</td>
            <td className={`num ${lossClass(booking.profit)}`} data-label="Profit">{inr(booking.profit)}</td>
            <td className={`num ${lossClass(booking.profit)}`} data-label="Profit %">{pct(booking.profit_percent)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="bo-hint">
        Gave a customer a discount? Click <strong>Discount</strong> on that line and enter what they paid.
        The item's cost stays the same, so the discount comes off the profit: BASIC ₹999 with ₹500 profit
        costs ₹499, so ₹899 earns ₹400 and ₹100 is a ₹399 loss. The booking's price and total change too, so the dashboard shows the same amount; Reset puts the original price back.
        {booking.unmatched_items.length > 0 && " Lines marked \"Not on cost sheet\" add no profit until you add them on the Items & margins tab."}
      </p>
    </div>
  );
}

function SummaryCard({ title, totals, accent }) {
  return (
    <div className={`bo-sum${accent ? " bo-sum--accent" : ""}`}>
      <div className="bo-sum-title">{title}</div>
      <div className="bo-sum-grid">
        <div><span>Amount</span><strong>{inr(totals.amount)}</strong></div>
        <div><span>Profit</span><strong className={lossClass(totals.profit)}>{inr(totals.profit)}</strong></div>
        <div><span>Profit %</span><strong className={lossClass(totals.profit)}>{pct(totals.profit_percent)}</strong></div>
      </div>
      <div className="bo-sum-foot">{totals.bookings} active booking{totals.bookings === 1 ? "" : "s"}</div>
    </div>
  );
}

function BookingsTab({ data, onMonthChange, onChanged, loading }) {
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
                  <td className="num" data-label="Amount">
                    {inr(b.amount)}
                    {b.discount > 0 && <div className="bo-disc-tag">−{inr(b.discount)} discount</div>}
                  </td>
                  <td className={`num ${lossClass(b.profit)}`} data-label="Profit">{inr(b.profit)}</td>
                  <td className="num" data-label="Profit %">{pill(b.profit_percent)}</td>
                </tr>
                {open && (
                  <tr className="bo-row-detail">
                    <td colSpan={9} className="bo-cell-full"><Breakdown booking={b} onChanged={onChanged} /></td>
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

// ---- Month summary & expenses ----------------------------------------------
const EXPENSE_SUGGESTIONS = ["Rent", "Electricity", "Salaries", "Internet", "Maintenance", "Decor supplies"];
const emptyExpense = (month) => ({ name: "", amount: "", kind: "fixed", start_month: month, end_month: "" });
const addMonths = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const shortMonth = (m) => {
  const [y, mo] = (m || "").split("-").map(Number);
  return y ? new Date(y, mo - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" }) : "";
};
const expenseWhen = (e) =>
  e.kind === "one_off"
    ? "This month only"
    : `Every month · from ${shortMonth(e.start_month)}${e.end_month ? ` to ${shortMonth(e.end_month)}` : ""}`;

function MonthTab() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(null); // null until the first load gives the month
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = async (m) => {
    setLoading(true);
    try {
      const d = await fetchFinance(m);
      setData(d);
      return d;
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load().then((d) => d && setForm(emptyExpense(d.month)));
  }, []);

  if (!data || !form) return <div className="bo-card bo-empty">Loading…</div>;

  const s = data.summary;
  const months = data.months;
  const idx = months.findIndex((r) => r.month === data.month);
  const reset = (m = data.month) => { setForm(emptyExpense(m)); setEditingId(null); };
  const go = (m) => { reset(m); load(m); };

  // Months offered for "from" / "to": every month in the table plus the next year.
  const monthOptions = [...new Set([
    ...months.map((r) => r.month),
    ...Array.from({ length: 12 }, (_, i) => addMonths(data.month, i + 1)),
  ])].sort().reverse();

  const submit = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    const amount = Number(form.amount);
    if (!name) return notify.warning("Enter what the expense is for.");
    if (!(amount > 0)) return notify.warning("Enter an amount greater than 0.");
    const fixed = form.kind === "fixed";
    if (fixed && form.end_month && form.end_month < form.start_month)
      return notify.warning("The last month can't be before the first month.");
    const body = {
      name, amount, kind: form.kind,
      start_month: fixed ? form.start_month : data.month,
      end_month: fixed ? form.end_month || null : null,
    };
    setSaving(true);
    try {
      if (editingId) await updateExpense(editingId, body);
      else await addExpense(body);
      notify.success(editingId ? "Expense updated." : "Expense added.");
      reset();
      await load(data.month);
    } catch (err) {
      notify.error(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const edit = (x) => {
    setEditingId(x.expense_id);
    setForm({ name: x.name, amount: String(x.amount), kind: x.kind, start_month: x.start_month, end_month: x.end_month || "" });
  };

  const remove = async (x) => {
    const message = x.kind === "fixed"
      ? `Delete "${x.name}"? It's removed from every month it was counted in. To stop it from a month onwards, edit it and set the last month instead.`
      : `Delete "${x.name}"?`;
    if (!await confirmDialog({ message, title: "Delete expense?", confirmText: "Delete", tone: "danger" })) return;
    try {
      await deleteExpense(x.expense_id);
      if (editingId === x.expense_id) reset();
      await load(data.month);
    } catch (err) {
      notify.error(readError(err));
    }
  };

  return (
    <>
      <div className="bo-card bo-monthbar">
        <div className="bo-month-picker">
          <button type="button" className="bo-month-step" aria-label="Previous month"
            disabled={idx < 0 || idx >= months.length - 1} onClick={() => go(months[idx + 1].month)}>
            <ChevronLeft size={16} />
          </button>
          <select className="bo-month-select" value={data.month} aria-label="Month" onChange={(e) => go(e.target.value)}>
            {months.map((r) => <option key={r.month} value={r.month}>{monthLabel(r.month)}</option>)}
          </select>
          <button type="button" className="bo-month-step" aria-label="Next month"
            disabled={idx <= 0} onClick={() => go(months[idx - 1].month)}>
            <ChevronRight size={16} />
          </button>
          {loading && <span className="bo-muted">Loading…</span>}
        </div>
        <div className="bo-stats">
          <div className="bo-stat"><span>Revenue</span><strong>{inr(s.amount)}</strong>
            <small>{s.bookings} booking{s.bookings === 1 ? "" : "s"}</small></div>
          <div className="bo-stat"><span>Booking profit</span><strong className={lossClass(s.profit)}>{inr(s.profit)}</strong>
            <small>{pct(pctOf(s.profit, s.amount))} of revenue</small></div>
          <div className="bo-stat"><span>Expenses</span><strong>{inr(s.expenses)}</strong>
            <small>{inr(s.fixed_expenses)} fixed · {inr(s.other_expenses)} other</small></div>
          <div className={`bo-stat bo-stat--net${s.net_profit < 0 ? " bo-stat--loss" : ""}`}>
            <span>Net profit</span><strong>{inr(s.net_profit)}</strong>
            <small>{pct(s.net_percent)} of revenue</small></div>
        </div>
      </div>

      <form className="bo-card bo-form" onSubmit={submit}>
        <h2 className="bo-card-title">{editingId ? "Edit expense" : `Add expense · ${monthLabel(data.month)}`}</h2>
        <div className="bo-form-row bo-form-row--expense">
          <label className="bo-field bo-field--item">
            <span>Expense</span>
            <input list="bo-expense-names" placeholder="e.g. Rent" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <datalist id="bo-expense-names">
              {EXPENSE_SUGGESTIONS.map((n) => <option key={n} value={n} />)}
            </datalist>
          </label>
          <label className="bo-field">
            <span>Amount (₹)</span>
            <input type="number" min="0" step="any" inputMode="decimal" placeholder="25000" value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </label>
          <label className="bo-field">
            <span>Repeats</span>
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="fixed">Every month</option>
              <option value="one_off">This month only</option>
            </select>
          </label>
          {form.kind === "fixed" && (
            <>
              <label className="bo-field">
                <span>From</span>
                <select value={form.start_month} onChange={(e) => setForm({ ...form, start_month: e.target.value })}>
                  {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
              </label>
              <label className="bo-field">
                <span>Until</span>
                <select value={form.end_month} onChange={(e) => setForm({ ...form, end_month: e.target.value })}>
                  <option value="">Ongoing</option>
                  {monthOptions.filter((m) => m >= form.start_month).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
              </label>
            </>
          )}
          <div className="bo-form-actions">
            {editingId && <button type="button" className="bo-btn bo-btn--ghost" onClick={() => reset()}>Cancel</button>}
            <button className="bo-btn" disabled={saving}>{saving ? "Saving…" : editingId ? "Save" : "Add expense"}</button>
          </div>
        </div>
        <p className="bo-hint">
          Fixed expenses like rent are counted in every month from the "From" month on. If rent changes,
          set "Until" on the old one and add the new amount from the month it changes.
        </p>
      </form>

      <div className="bo-card">
        <h2 className="bo-card-title">Where {monthLabel(data.month)}'s expenses go</h2>
        <ExpensePie expenses={data.expenses} revenue={s.amount} monthLabel={monthLabel(data.month)} />
      </div>

      <div className="bo-card">
        <h2 className="bo-card-title">Expenses in {monthLabel(data.month)}</h2>
        <table className="bo-table bo-stack bo-table--expenses">
          <thead>
            <tr><th>Expense</th><th>Repeats</th><th className="num">Amount</th><th></th></tr>
          </thead>
          <tbody>
            {data.expenses.length === 0 ? (
              <tr><td colSpan={4} className="bo-empty">No expenses for this month yet. Add rent or other costs above.</td></tr>
            ) : data.expenses.map((x) => (
              <tr key={x.expense_id}>
                <td className="bo-cell-title" data-label="Expense">{x.name}</td>
                <td data-label="Repeats"><span className="bo-muted">{expenseWhen(x)}</span></td>
                <td className="num" data-label="Amount">{inr(x.amount)}</td>
                <td className="bo-row-actions bo-cell-full">
                  <button className="bo-link" onClick={() => edit(x)}>Edit</button>
                  <button className="bo-link bo-link--danger" onClick={() => remove(x)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
          {data.expenses.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={2} className="bo-cell-title">Total expenses</td>
                <td className="num" data-label="Amount">{inr(s.expenses)}</td>
                <td className="bo-hide-sm"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="bo-card">
        <h2 className="bo-card-title">All months</h2>
        <table className="bo-table bo-stack bo-table--months">
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">Bookings</th>
              <th className="num">Revenue</th>
              <th className="num">Booking profit</th>
              <th className="num">Expenses</th>
              <th className="num">Net profit</th>
              <th className="num">Net %</th>
            </tr>
          </thead>
          <tbody>
            {(showAll ? months : months.slice(0, 12)).map((r) => (
              <tr key={r.month} tabIndex={0}
                className={`bo-row-click${r.month === data.month ? " bo-row-current" : ""}`}
                onClick={() => go(r.month)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go(r.month))}>
                <td className="bo-cell-title" data-label="Month">{monthLabel(r.month)}</td>
                <td className="num" data-label="Bookings">{r.bookings}</td>
                <td className="num" data-label="Revenue">{inr(r.amount)}</td>
                <td className={`num ${lossClass(r.profit)}`} data-label="Booking profit">{inr(r.profit)}</td>
                <td className="num" data-label="Expenses">{r.expenses ? inr(r.expenses) : <span className="bo-muted">—</span>}</td>
                <td className={`num bo-strong ${lossClass(r.net_profit)}`} data-label="Net profit">{inr(r.net_profit)}</td>
                <td className="num" data-label="Net %">{pill(r.net_percent)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="bo-cell-title">All months</td>
              <td className="num" data-label="Bookings">{data.overall.bookings}</td>
              <td className="num" data-label="Revenue">{inr(data.overall.amount)}</td>
              <td className={`num ${lossClass(data.overall.profit)}`} data-label="Booking profit">{inr(data.overall.profit)}</td>
              <td className="num" data-label="Expenses">{inr(data.overall.expenses)}</td>
              <td className={`num bo-strong ${lossClass(data.overall.net_profit)}`} data-label="Net profit">{inr(data.overall.net_profit)}</td>
              <td className="num" data-label="Net %">{pill(data.overall.net_percent)}</td>
            </tr>
          </tfoot>
        </table>
        {months.length > 12 && (
          <button type="button" className="bo-more" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show last 12 months" : `Show all ${months.length} months`}
          </button>
        )}
        <p className="bo-hint">
          Net profit = profit from that month's active bookings − that month's expenses. Tap a month to open it above.
        </p>
      </div>
    </>
  );
}

const Backoffice = () => {
  const [tab, setTab] = useState("month");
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
        <button role="tab" aria-selected={tab === "month"}
          className={`bo-tab${tab === "month" ? " bo-tab--active" : ""}`} onClick={() => setTab("month")}>
          This month
        </button>
        <button role="tab" aria-selected={tab === "items"}
          className={`bo-tab${tab === "items" ? " bo-tab--active" : ""}`} onClick={() => setTab("items")}>
          Items &amp; margins
        </button>
        <button role="tab" aria-selected={tab === "bookings"}
          className={`bo-tab${tab === "bookings" ? " bo-tab--active" : ""}`} onClick={() => setTab("bookings")}>
          Booked customers
        </button>
      </div>

      {tab === "month" && <MonthTab />}
      {tab === "items" && <ItemsTab items={items} reload={reload} otherPackages={packages} />}
      {tab === "bookings" && <BookingsTab data={bookingData} onMonthChange={changeMonth} loading={loadingMonth}
            onChanged={async () => setBookingData(await fetchBookingProfits(bookingData?.month))} />}

      {tab !== "month" && bookingData && (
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
