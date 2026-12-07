/** Prints the agents' public keys and balances (never the secrets). Fund them with devnet SOL. */
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection, key, usd, usdBalance } from "./lib";
for (const name of ["GAFFER_KEY", "HOUSE_KEY"]) {
  try {
    const k = key(name);
    const sol = await connection.getBalance(k.publicKey);
    console.log(`${name.padEnd(10)} ${k.publicKey.toBase58()}  ${(sol / LAMPORTS_PER_SOL).toFixed(3)} SOL  ${usd(await usdBalance(k.publicKey))} tUSD`);
  } catch (e) {
    console.log(`${name.padEnd(10)} ${(e as Error).message}`);
  }
}
process.exit(0);
