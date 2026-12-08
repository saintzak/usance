"use client";

interface StatusBadgeProps {
  status: number;
  listed?: boolean;
  protestedAt?: number;
  activeLineId?: string;
  pastDue?: boolean;
}

export function StatusBadge({ status, listed, protestedAt, activeLineId, pastDue }: StatusBadgeProps) {
  let label = "Unknown";
  let classes = "bg-pastel-stoneBg text-pastel-stoneInk";

  if (status === 1) {
    if (protestedAt && protestedAt > 0) {
      label = "Protested";
      classes = "bg-pastel-orangeBg text-pastel-orangeInk";
    } else if (activeLineId && activeLineId !== "0") {
      label = "Factored";
      classes = "bg-pastel-blueBg text-pastel-blueInk";
    } else if (listed) {
      label = "Listed";
      classes = "bg-pastel-blueBg text-pastel-blueInk";
    } else if (pastDue) {
      label = "Past Due";
      classes = "bg-pastel-amberBg text-pastel-amberInk";
    } else {
      label = "Active";
      classes = "bg-pastel-amberBg text-pastel-amberInk";
    }
  } else if (status === 2) {
    label = "Settled";
    classes = "bg-pastel-greenBg text-pastel-greenInk";
  } else if (status === 3) {
    label = "Dishonored";
    classes = "bg-pastel-redBg text-pastel-redInk";
  } else if (status === 4) {
    label = "Lapsed";
    classes = "bg-pastel-stoneBg text-pastel-stoneInk";
  }

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider ${classes}`}
    >
      {label}
    </span>
  );
}
