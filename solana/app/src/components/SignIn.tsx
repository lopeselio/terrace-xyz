"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { useAccount } from "@/lib/account";

/** Email, then a 6-digit code. That's the whole sign-in: no passwords, nothing to install. */
export function EmailCode({ onDone, cta = "Send my code" }: { onDone?: () => void; cta?: string }) {
  const { status, error, sendCode, loginWithCode } = useAccount();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (status === "ready") onDone?.();
  }, [status, onDone]);

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setNote("That doesn't look like an email address.");
    setBusy(true);
    setNote(null);
    try {
      await sendCode(email.trim());
      setSent(true);
    } catch {
    } finally {
      setBusy(false);
    }
  };
  const verify = async (c = code) => {
    if (c.length !== 6) return;
    setBusy(true);
    setNote(null);
    try {
      await loginWithCode(c);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const working = busy || status === "signing-in";
  return (
    <div>
      {!sent ? (
        <>
          <label className="field">
            <input
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            aria-label="Your email"
          />
          </label>
          <button className="cta" style={{ marginTop: 8 }} onClick={send} disabled={working || !email}>
            <Icon name="check" size={18} />
            {working ? "Sending your code…" : cta}
          </button>
        </>
      ) : (
        <>
          <div className="umeta" style={{ marginBottom: 8 }}>We sent a 6-digit code to <b>{email}</b>.</div>
          <label className="field">
            <input
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            maxLength={6}
            value={code}
            onChange={(e) => {
              const c = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(c);
              if (c.length === 6) verify(c);
            }}
            aria-label="Your code"
            style={{ letterSpacing: "0.3em", textAlign: "center", fontSize: 22 }}
          />
          </label>
          <button className="cta" style={{ marginTop: 8 }} onClick={() => verify()} disabled={working || code.length !== 6}>
            {working ? "Getting you in…" : "Let me in"}
          </button>
          <button className="textbtn" style={{ marginTop: 8, width: "100%" }} onClick={() => { setSent(false); setCode(""); }}>
            Use a different email
          </button>
        </>
      )}
      {(note || error) && <p className="error" style={{ marginTop: 8, textAlign: "center" }}>{note || error}</p>}
    </div>
  );
}

export function SignIn({ reason = "Save your picks and join the chat.", bare }: { reason?: string; bare?: boolean }) {
  return (
    <div className={bare ? undefined : "card"} style={bare ? undefined : { marginTop: 12 }}>
      <div className="uname" style={{ marginBottom: 12 }}>{reason}</div>
      <EmailCode />
      <div className="umeta" style={{ textAlign: "center", marginTop: 10 }}>Just your email and a code. No password, no app to install.</div>
    </div>
  );
}
