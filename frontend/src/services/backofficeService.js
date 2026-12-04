import { apiRequest } from "../utils/APIrequest";
import { BASE_URL } from "./utils";

// The backoffice is only for this account (the backend enforces it too).
export const BACKOFFICE_USERS = ["rohit"];

export const canUseBackoffice = () => {
  try {
    const user = JSON.parse(localStorage.getItem("current_user") || "null");
    return BACKOFFICE_USERS.includes(user?.username);
  } catch {
    return false;
  }
};

export const fetchBackofficeItems = () =>
  apiRequest({ url: `${BASE_URL}/backoffice/items` });

export const addBackofficeItem = (item) =>
  apiRequest({ url: `${BASE_URL}/backoffice/items`, method: "POST", data: item });

export const updateBackofficeItem = (id, item) =>
  apiRequest({ url: `${BASE_URL}/backoffice/items/${id}`, method: "PUT", data: item });

export const deleteBackofficeItem = (id) =>
  apiRequest({ url: `${BASE_URL}/backoffice/items/${id}`, method: "DELETE" });

// month: "YYYY-MM"; omitted = current month.
export const fetchBookingProfits = (month) =>
  apiRequest({
    url: `${BASE_URL}/backoffice/booking-profits${month ? `?month=${encodeURIComponent(month)}` : ""}`,
  });

// Discount one line of a booking (backoffice only; the booking itself is unchanged).
export const setLineDiscount = (bookingId, lineKey, charged) =>
  apiRequest({
    url: `${BASE_URL}/backoffice/bookings/${bookingId}/discount`,
    method: "PUT",
    data: { line_key: lineKey, charged },
  });

export const clearLineDiscount = (bookingId, lineKey) =>
  apiRequest({
    url: `${BASE_URL}/backoffice/bookings/${bookingId}/discount?line_key=${encodeURIComponent(lineKey)}`,
    method: "DELETE",
  });
