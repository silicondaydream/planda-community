import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { useBrand } from "./brand";
import { Wordmark } from "./ui";

/**
 * The screens the app shows instead of itself: the password (when PLANDA_PASSWORD is
 * set), or the server couldn't be reached.
 */

/** Asks for the password, then loads the app. */
export function SignedOut({ onIn }: { onIn: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    const { status, data } = await api<{ error?: string }>("/api/login", { method: "POST", body: JSON.stringify({ password }) });
    setBusy(false);
    if (status === 200) return onIn();
    setPassword("");
    setMessage(status === 0 ? "Couldn't reach the server. Try again." : (data.error ?? "That's not the password."));
  };

  return (
    <div class="lock">
      <form class="lock-top lock-form" onSubmit={submit}>
        <img src={useBrand().logo} alt="" class="lock-logo" />
        <div class="lock-name">
          <Wordmark />
        </div>
        <label class="lock-prompt" for="lock-password">
          Enter your password
        </label>
        <input
          id="lock-password"
          class="lock-input"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
        <p class="lock-message" role="status">
          {message}
        </p>
        <button type="submit" class="lock-go" disabled={busy || !password}>
          {busy ? "Checking…" : "Open Planda"}
        </button>
      </form>
    </div>
  );
}

/** The server couldn't be reached (offline, or it isn't set up yet). */
export function Offline({ problem, onRetry }: { problem: string; onRetry: () => void }) {
  const { name } = useBrand();
  useEffect(() => {
    // Try again by itself as soon as the connection is back.
    window.addEventListener("online", onRetry);
    return () => window.removeEventListener("online", onRetry);
  }, []);
  return (
    <div class="lock">
      <div class="lock-top">
        <div class="lock-name">
          <Wordmark />
        </div>
        <p class="lock-prompt">{problem ? `${name} isn't available` : "You're offline"}</p>
        <p class="lock-message">{problem || "Check your connection, then try again."}</p>
        <button type="button" class="lock-skip" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}

/** Signs this device out (only when a password is set). */
export async function signOut() {
  await api("/api/logout", { method: "POST" });
  try {
    localStorage.removeItem("planda:outbox");
  } catch {
    // Fine.
  }
  location.reload();
}
