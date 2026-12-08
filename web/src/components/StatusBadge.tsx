"use client";

import { Prohibit, SealCheck, Stamp, Tag, Timer, Vault } from "@phosphor-icons/react";

interface StatusBadgeProps {
  status: number;
  listed?: boolean;
  protestedAt?: number;
  activeLineId?: string;
  pastDue?: boolean;
}

export function StatusBadge({ status, listed, protestedAt, activeLineId, pastDue }: StatusBadgeProps) {
  let label = "Unknown";
  let classes = "border-[#cfd8dd] bg-pastel-stoneBg text-pastel-stoneInk";
  let Icon = Timer;

  if (status === 1) {
    if (protestedAt && protestedAt > 0) {
      label = "Protested";
      classes = "border-[#ebd0ae] bg-pastel-orangeBg text-pastel-orangeInk";
      Icon = Timer;
    } else if (activeLineId && activeLineId !== "0") {
      label = "Factored";
      classes = "border-[#c7d3f7] bg-pastel-blueBg text-pastel-blueInk";
      Icon = Vault;
    } else if (listed) {
      label = "Listed";
      classes = "border-[#c7d3f7] bg-pastel-blueBg text-pastel-blueInk";
      Icon = Tag;
    } else if (pastDue) {
      label = "Past Due";
      classes = "border-[#ebd0ae] bg-pastel-amberBg text-pastel-amberInk";
      Icon = Timer;
    } else {
      label = "Active";
      classes = "border-[#b7dfd0] bg-pastel-greenBg text-pastel-greenInk";
      Icon = Timer;
    }
  } else if (status === 2) {
    label = "Settled";
    classes = "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk";
    Icon = SealCheck;
  } else if (status === 3) {
    label = "Dishonored";
    classes = "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk";
    Icon = Stamp;
  } else if (status === 4) {
    label = "Lapsed";
    classes = "border-[#cfd8dd] bg-pastel-stoneBg text-pastel-stoneInk";
    Icon = Prohibit;
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider ${classes}`}
    >
      <Icon size={12} weight="duotone" />
      {label}
    </span>
  );
}
