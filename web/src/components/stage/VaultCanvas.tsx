"use client";

import { useEffect, useRef, useState } from "react";
import { lightBus } from "@/lib/ui/lightBus";
import { createSilkScene, type SilkSceneController } from "./silkScene";

export function VaultCanvas({ containerRef }: { containerRef: React.RefObject<HTMLElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const params = new URLSearchParams(window.location.search);
    const still = params.get("still") === "1";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;

    let ctrl: SilkSceneController | null = null;
    try {
      ctrl = createSilkScene(canvas, {
        still,
        reducedMotion,
        onContextLost: () => setFailed(true),
      });
      setReady(true);
      if (!still && !reducedMotion) {
        ctrl.start();
      }
    } catch {
      setFailed(true);
      return;
    }

    const unsubPtr = isCoarsePointer ? () => {} : lightBus.subscribePointer((v) => ctrl?.setPointer(v));
    const unsubPulse = lightBus.subscribePulse((k) => ctrl?.pulse(k));

    const onResize = () => ctrl?.resize();
    window.addEventListener("resize", onResize, { passive: true });

    const onVisibility = () => {
      if (document.hidden) ctrl?.stop();
      else if (!still && !reducedMotion) ctrl?.start();
    };
    document.addEventListener("visibilitychange", onVisibility);

    let io: IntersectionObserver | null = null;
    if (containerRef.current && "IntersectionObserver" in window) {
      io = new IntersectionObserver(
        (entries) => {
          const vis = entries[0]?.isIntersecting ?? true;
          if (!vis) ctrl?.stop();
          else if (!document.hidden && !still && !reducedMotion) ctrl?.start();
        },
        { threshold: 0.02 },
      );
      io.observe(containerRef.current);
    }

    return () => {
      unsubPtr();
      unsubPulse();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      io?.disconnect();
      ctrl?.dispose();
    };
  }, [containerRef]);

  if (failed) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-500 ${
        ready ? "opacity-100" : "opacity-0"
      }`}
    />
  );
}
