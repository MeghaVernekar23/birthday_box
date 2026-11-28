import React, { useState } from "react";
import "../css/Login.css";
import PartyLogo from "../components/PartyLogo";
import { apiRequest } from "../utils/APIrequest";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BASE_URL } from "../services/utils";

function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Where to go after signing in, e.g. back to /availability. Only same-site paths.
  const next = searchParams.get("next");
  const redirectTo = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  // Step 2 state: set once the password is accepted and a code was sent to Telegram
  const [otpSession, setOtpSession] = useState(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);

  // Backend errors come back as {"detail": "..."}; show just the sentence.
  const readError = (error) => {
    try {
      const parsed = JSON.parse(error.message);
      if (typeof parsed?.detail === "string") return parsed.detail;
    } catch { /* not JSON */ }
    return error.message || "Something went wrong. Please try again.";
  };

  const finishLogin = async (data) => {
    const user_email = await apiRequest({
      url: `${BASE_URL}/users/me`,
      method: "GET",
      headers: {
        Authorization: `Bearer ${data.access_token}`,
      },
    });

    // localStorage survives closing the browser/app, so the 72-hour login holds on phones too
    localStorage.setItem("current_user", JSON.stringify(user_email));
    localStorage.setItem("access_token", data.access_token);
    localStorage.setItem("role", data.role);
    navigate(redirectTo, { replace: true });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    setBusy(true);

    try {
      const formData = new URLSearchParams();
      formData.append("username", username);
      formData.append("password", password);

      const data = await apiRequest({
        url: `${BASE_URL}/users/login`,
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        data: formData.toString(),
      });

      if (data.otp_required) {
        setOtpSession(data.otp_session);
        setOtp("");
        setPassword("");
        return;
      }
      await finishLogin(data);
    } catch (error) {
      setErrorMessage(readError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    if (!/^\d{6}$/.test(otp)) {
      setErrorMessage("Enter the 6-digit code from Telegram.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${BASE_URL}/users/login/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp_session: otpSession, otp }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = typeof data.detail === "string" ? data.detail : "Couldn't verify the code. Please try again.";
        // expired / too many tries: the session is gone, go back to step 1
        if (/sign in again/i.test(msg)) setOtpSession(null);
        setErrorMessage(msg);
        setOtp("");
        return;
      }
      await finishLogin(data);
    } catch (error) {
      setErrorMessage(readError(error));
    } finally {
      setBusy(false);
    }
  };

  const backToPassword = () => {
    setOtpSession(null);
    setOtp("");
    setErrorMessage("");
  };

  return (
    <div className="login-page">
      <div className="login-card">
        {/* Form panel */}
        <div className="login-form-panel">
          <h1 className="login-title">{otpSession ? "Enter login code" : "Welcome back"}</h1>
          <p className="login-subtitle">
            {otpSession
              ? "We sent a 6-digit code to the Birthday Box Telegram group. It expires in 5 minutes."
              : "Sign in to your Birthday Box account"}
          </p>

          {otpSession ? (
          <form onSubmit={handleVerify} noValidate>
            <div className="form-group">
              <label htmlFor="otp">6-digit code</label>
              <input
                id="otp"
                className="otp-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="••••••"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                autoFocus
                required
              />
            </div>

            {errorMessage && (
              <div className="login-error" role="alert">
                {errorMessage}
              </div>
            )}

            <div className="login-actions">
              <button className="btn-login" type="submit" disabled={busy || otp.length !== 6}>
                {busy ? "Verifying…" : "Verify & Sign In"}
              </button>
              <button type="button" className="forgot-link otp-back" onClick={backToPassword}>
                ← Use a different account
              </button>
            </div>
          </form>
          ) : (
          <form onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="username">Username</label>
              <input
                id="username"
                type="text"
                placeholder="Enter your username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoComplete="username"
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>

            {errorMessage && (
              <div className="login-error" role="alert">
                {errorMessage}
              </div>
            )}

            <div className="login-actions">
              <button className="btn-login" type="submit" disabled={busy}>
                {busy ? "Checking…" : "Sign In"}
              </button>
              <a className="forgot-link" href="#!">
                Forgot password?
              </a>
            </div>
          </form>
          )}

          <button
            type="button"
            className="btn-availability"
            onClick={() => navigate("/availability")}
          >
            Check Availability
          </button>
        </div>

        {/* Logo panel */}
        <div className="login-banner">
          <PartyLogo />
        </div>
      </div>
    </div>
  );
}

export default Login;
