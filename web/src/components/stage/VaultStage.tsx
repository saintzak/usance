"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { lightBus } from "@/lib/ui/lightBus";

// Next.js 15 safe pattern: next/dynamic with ssr:false inside a Client Component
const LazyVaultCanvas = dynamic(
  () => import("./VaultCanvas").then((m) => m.VaultCanvas),
  { ssr: false },
);

export function VaultStage({ children }: { children: React.ReactNode }) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [mountWebGL, setMountWebGL] = useState(false);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const still = new URLSearchParams(window.location.search).get("still") === "1";
    // Under reduced motion we display the crisp static stage poster directly (zero WebGL overhead)
    if (reduced && !still) return;

    const trigger = () => setMountWebGL(true);
    if ("requestIdleCallback" in window && !still) {
      const id = window.requestIdleCallback(trigger, { timeout: 600 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(trigger, still ? 0 : 80);
    return () => clearTimeout(t);
  }, []);

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType === "touch" || !sectionRef.current) return;
    const rect = sectionRef.current.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    lightBus.setPointer(nx, ny);
  }

  return (
    <section
      ref={sectionRef}
      onPointerMove={handlePointerMove}
      className="relative overflow-hidden border-b-2 border-[#e6c77e]/45 text-vault-text"
      style={{
        backgroundColor: "#07382E",
        backgroundImage: "url('/stage-poster.png'), linear-gradient(180deg, #07382E 0%, #07382E 100%)",
        backgroundSize: "cover",
        backgroundPosition: "center",
      }}
    >
      {mountWebGL && <LazyVaultCanvas containerRef={sectionRef} />}
      <div className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-12 pt-8 sm:px-6 sm:pb-14 sm:pt-10 lg:px-8">
        {children}
      </div>
    </section>
  );
}
