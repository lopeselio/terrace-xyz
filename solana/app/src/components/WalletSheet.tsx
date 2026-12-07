"use client";
import { useEffect, useState } from "react";
import { useExportWallet } from "@privy-io/react-auth/solana";
import { Icon } from "./Icon";
import { SolanaMark } from "./SolanaMark";
import { Badge, Sheet, SheetHead, Switch, money } from "./ui";
import { useAccount } from "@/lib/account";
import { balanceChanged, useBalance } from "@/lib/useBalance";
import { callStoppage } from "@/lib/errors";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

/** Wallet & payouts (screen-wallet.html): the one drawer where the chain shows through. */
export function WalletSheet({ inBets, feesEarned, onClose }: { inBets: number; feesEarned: number | null; onClose: () => void }) {
  const { address, logout } = useAccount();
  const { exportWallet } = useExportWallet();
  const { balance } = useBalance();
  const [details, setDetails] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [toppingUp, setToppingUp] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy(what: string, value: string) {
    await navigator.clipboard.writeText(value).catch(() => {});
    setCopied(what);
  }
  async function addFunds() {
    setToppingUp(true);
    const ok = await fetch("/api/onboard", { method: "POST", body: JSON.stringify({ address }) }).then((r) => r.ok, () => false);
    setToppingUp(false);
    if (!ok) callStoppage(navigator.onLine ? "kit_bag" : "offline", { primary: { label: "Try again", run: addFunds }, secondary: { label: "Not now" } });
    balanceChanged();
  }

  return (
    <Sheet onClose={onClose}>
      <SheetHead title="Wallet & payouts" onClose={onClose} />
      <div className="card" style={{ marginTop: 14 }}>
        <div className="kv flush"><span className="k">Available</span><span className="v cond" style={{ fontSize: 22 }}>{balance ? money(balance.usd) : "…"}</span></div>
        <div className="kv"><span className="k">In open bets</span><span className="v">{money(inBets)}</span></div>
        {feesEarned !== null && (
          <div className="kv" style={{ paddingBottom: 0 }}><span className="k">Creator fees earned</span><span className="v amber">{money(feesEarned)}</span></div>
        )}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="cta cta-sm" disabled={toppingUp} onClick={addFunds}>{toppingUp ? "Adding…" : "Add funds"}</button>
        <button className="cta cta-ghost cta-sm" disabled>Withdraw</button>
      </div>
      <div className="umeta" style={{ textAlign: "center", marginTop: 6 }}>Test dollars while we&apos;re in preview. Withdrawals open at launch.</div>

      <div className="flabel" style={{ marginTop: 20 }}>Advanced</div>
      <div className="card" style={{ padding: "4px 14px" }}>
        {address && (
          <button className="kv" onClick={() => copy("account", address)}>
            <span className="k">Account</span>
            <span className="v row" style={{ gap: 6, color: "var(--ink-2)", fontSize: 12.5 }}>
              {copied === "account" ? "Copied" : short(address)} <Icon name="copy" size={14} />
            </span>
          </button>
        )}
        <div className="kv">
          <div>
            <div className="v">Show network details</div>
            <div className="umeta">Solana devnet · balances · your key</div>
          </div>
          <Switch on={details} onChange={setDetails} label="Show network details" />
        </div>
        {details && (
          <>
            <div className="kv"><span className="k row" style={{ gap: 8 }}><SolanaMark size={18} /> Network</span><span className="v">Solana devnet</span></div>
            <div className="kv"><span className="k">Test dollars (tUSD)</span><span className="v">{balance ? money(balance.usd) : "…"}</span></div>
            <div className="kv"><span className="k">SOL for fees</span><span className="v">{balance ? (Number(balance.sol) / 1e9).toFixed(4) : "…"}</span></div>
            {address && (
              <a className="kv" href={`https://explorer.solana.com/address/${address}?cluster=devnet`} target="_blank" rel="noreferrer">
                <span className="k">View on Solana Explorer</span>
                <Icon name="share" size={16} />
              </a>
            )}
            <button className="kv" onClick={() => address && exportWallet({ address }).catch(() => {})}>
              <div style={{ textAlign: "left" }}>
                <div className="v">Export key</div>
                <div className="umeta">Opens a secure Privy window with your account&apos;s private key</div>
              </div>
              <Icon name="lock" size={16} />
            </button>
            <div className="kv">
              <div><div className="v">Sealing key</div><div className="umeta">Seals private-league picks and sealed bets; reveal them from any device</div></div>
              <Icon name="lock" size={16} />
            </div>
            <div className="umeta" style={{ padding: "4px 0 12px" }}>
              Test dollars on Solana devnet, with fees topped up by Terrace. Your key lives in Privy&apos;s secure enclave: sign in with your email on any device and it all comes back.
            </div>
          </>
        )}
      </div>
      <div className="row" style={{ justifyContent: "center", gap: 6, marginTop: 14 }}>
        <Badge tone="terrace">Non-custodial</Badge>
        <Badge tone="sealed">Sealed bets</Badge>
      </div>
      <button
        className="cta cta-ghost cta-sm"
        style={{ marginTop: 14 }}
        onClick={() => {
          logout();
          onClose();
        }}
      >
        <Icon name="logout" size={16} /> Sign out
      </button>
    </Sheet>
  );
}
