export default function RootLoading() {
  return (
    <div>
      <section className="border-b-2 border-[#e6c77e]/45 bg-[#07382E] text-vault-text">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="h-5 w-48 animate-pulse rounded-full bg-white/15" />
          <div className="mt-4 h-12 w-3/4 max-w-xl animate-pulse rounded-xl bg-white/15" />
          <div className="mt-3 h-4 w-2/3 max-w-lg animate-pulse rounded-lg bg-white/10" />
          <div className="mt-6 flex gap-3">
            <div className="h-11 w-44 animate-pulse rounded-full bg-white/20" />
            <div className="h-11 w-44 animate-pulse rounded-full bg-white/10" />
          </div>
        </div>
      </section>
      <div className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8">
        <div className="h-20 w-full animate-pulse rounded-2xl border border-hairline bg-surface" />
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="h-80 animate-pulse rounded-2xl border border-hairline bg-surface" />
          <div className="h-80 animate-pulse rounded-2xl border border-hairline bg-surface" />
        </div>
      </div>
    </div>
  );
}
