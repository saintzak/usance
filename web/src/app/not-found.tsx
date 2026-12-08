import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { LinkButton } from "@/components/ui/Button";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <div className="bezel-shell">
        <div className="bezel-core space-y-4 p-8 text-center">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-muted">404 · Instrument Not Found</p>
          <h1 className="font-display text-3xl font-extrabold tracking-[-0.025em] text-ink">
            This bill or page does not exist on Usance.
          </h1>
          <p className="mx-auto max-w-md text-sm text-muted">
            Check the bill ID against the live Aevum 44005 ledger or return to the main clearing dashboard.
          </p>
          <div className="pt-2">
            <LinkButton href="/" variant="primary-workspace" size="md" leadingIcon={<ArrowLeft size={14} weight="bold" />}>
              Back to Live Ledger
            </LinkButton>
          </div>
        </div>
      </div>
    </div>
  );
}
