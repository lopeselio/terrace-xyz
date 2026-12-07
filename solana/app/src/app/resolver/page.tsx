import type { Metadata } from "next";
import { ResolverPlayground } from "@/components/ResolverPlayground";

export const metadata: Metadata = {
  title: "Terrace · Resolver Playground",
  description: "The open-source resolution layer behind Terrace: reporter quorum, a public dispute window, and answers any Solana market can read.",
};

export default function ResolverPage() {
  return <ResolverPlayground />;
}
