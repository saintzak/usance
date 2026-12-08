"use client";

import { useEffect, useRef, useState } from "react";
import { lightBus } from "@/lib/ui/lightBus";

interface TiltSurfaceProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Hardware-accelerated 3D tilt & light sheen synced with the Three.js VaultStage key light.
 * Snaps transform back to "none" on mouse leave so Chrome text stays razor-sharp (zero blurry subpixel text).
 */
export function TiltSurface({ children, className = "" }: TiltSurfaceProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [hovering, setHovering] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 22, gy: 18 });
  const [disabled, setDisabled] = useState(true);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    setDisabled(reduced || coarse);
  }, []);

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    if (disabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = (px - 0.5) * 7.5; // max ~3.75 deg
    const rx = (0.5 - py) * 6.5; // max ~3.25 deg
    setHovering(true);
    setTilt({ rx, ry, gx: Math.round(px * 100), gy: Math.round(py * 100) });
    lightBus.setPointer(px * 2 - 1, py * 2 - 1);
  }

  function onLeave() {
    setHovering(false);
    setTilt({ rx: 0, ry: 0, gx: 22, gy: 18 });
  }

  return (
    <div
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      className={`relative ${className}`}
      style={{
        transform: hovering ? `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)` : "none",
        transition: hovering ? "transform 90ms ease-out" : "transform 340ms cubic-bezier(0.2, 0.8, 0.2, 1)",
        willChange: hovering ? "transform" : "auto",
      }}
    >
      {children}
      {!disabled && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[15px] transition-opacity duration-300"
          style={{
            opacity: hovering ? 0.2 : 0,
            mixBlendMode: "soft-light",
            background: `radial-gradient(circle 280px at ${tilt.gx}% ${tilt.gy}%, rgba(255,244,210,0.95), transparent 72%)`,
          }}
        />
      )}
    </div>
  );
}
