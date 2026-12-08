"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CircleNotch } from "@phosphor-icons/react";

export type ButtonVariant =
  | "primary-workspace"
  | "primary-hero"
  | "secondary-workspace"
  | "secondary-hero"
  | "ghost-workspace"
  | "ghost-hero"
  | "danger-outline";

export type ButtonSize = "sm" | "md" | "lg";

interface SharedProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  /** Render a machined circular icon medallion on the right (signature primary CTA detail) */
  trailingCircle?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  className?: string;
  children: ReactNode;
}

type ButtonProps = SharedProps & ButtonHTMLAttributes<HTMLButtonElement>;

interface LinkButtonProps extends SharedProps {
  href: string;
  target?: string;
  rel?: string;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-xs gap-2",
  md: "h-11 px-5 text-[13.5px] gap-2.5",
  lg: "h-12 px-5 text-sm gap-3",
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  "primary-workspace":
    "btn-sheen rounded-full border border-[#074F3A] bg-gradient-to-b from-[#11805F] to-[#0B6B4F] text-white font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_10px_22px_-12px_rgba(6,50,42,0.68)] hover:from-[#15936E] hover:to-[#0D795A] hover:-translate-y-px active:translate-y-0 active:scale-[0.985]",
  "primary-hero":
    "btn-sheen rounded-full border border-[#dce8e2] bg-gradient-to-b from-[#FFFFFF] to-[#EDF5F1] text-[#083A2E] font-bold shadow-[inset_0_1px_0_#FFFFFF,0_14px_28px_-12px_rgba(2,20,15,0.68)] hover:from-[#FFFFFF] hover:to-[#E2EFE9] hover:-translate-y-px active:translate-y-0 active:scale-[0.985]",
  "secondary-workspace":
    "rounded-full border border-[#c3d3cc] bg-surface text-ink font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_4px_12px_-8px_rgba(8,62,46,0.28)] hover:border-[#8fa89e] hover:bg-[#f6faf8] active:scale-[0.985]",
  "secondary-hero":
    "rounded-full border border-white/25 bg-[#062922]/85 text-[#ecf6f2] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:border-[#e6c77e]/60 hover:bg-[#093a30]/95 active:scale-[0.985]",
  "ghost-workspace":
    "rounded-full border border-transparent bg-transparent text-[#2443B8] font-semibold hover:bg-[#eef2fd] active:scale-[0.985]",
  "ghost-hero":
    "rounded-full border border-transparent bg-transparent text-vault-muted font-medium hover:bg-white/10 hover:text-white active:scale-[0.985]",
  "danger-outline":
    "rounded-full border border-[#e3b2ac] bg-[#fceae8] text-[#a92616] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] hover:border-[#c2321f] hover:bg-[#f9dcd9] active:scale-[0.985]",
};

function renderInner({
  variant,
  leadingIcon,
  trailingIcon,
  trailingCircle,
  loading,
  loadingLabel,
  children,
}: Pick<
  SharedProps,
  "variant" | "leadingIcon" | "trailingIcon" | "trailingCircle" | "loading" | "loadingLabel" | "children"
>) {
  const circleStyle =
    variant === "primary-hero"
      ? "bg-[#0B6B4F] text-white"
      : variant === "primary-workspace"
        ? "bg-white/18 text-white"
        : variant === "secondary-hero"
          ? "bg-white/12 text-[#e6c77e]"
          : "bg-[#e3ebe7] text-ink";

  return (
    <>
      {loading ? (
        <CircleNotch size={16} weight="bold" className="shrink-0 animate-spin" />
      ) : leadingIcon ? (
        <span className="inline-flex shrink-0 items-center">{leadingIcon}</span>
      ) : null}
      <span className="truncate">{loading && loadingLabel ? loadingLabel : children}</span>
      {trailingIcon && !loading && (
        trailingCircle ? (
          <span
            className={`-mr-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-transform duration-150 group-hover:translate-x-0.5 ${circleStyle}`}
          >
            {trailingIcon}
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center transition-transform duration-150 group-hover:translate-x-0.5">
            {trailingIcon}
          </span>
        )
      )}
    </>
  );
}

const BASE =
  "group inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-cobalt disabled:pointer-events-none disabled:opacity-55";

export function Button({
  variant = "primary-workspace",
  size = "md",
  leadingIcon,
  trailingIcon,
  trailingCircle = false,
  loading = false,
  loadingLabel,
  disabled,
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={`${BASE} ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${loading ? "btn-loading-bar" : ""} ${className}`}
      {...rest}
    >
      {renderInner({ variant, leadingIcon, trailingIcon, trailingCircle, loading, loadingLabel, children })}
    </button>
  );
}

export function LinkButton({
  href,
  target,
  rel,
  variant = "primary-workspace",
  size = "md",
  leadingIcon,
  trailingIcon,
  trailingCircle = false,
  className = "",
  children,
}: LinkButtonProps) {
  return (
    <Link
      href={href}
      target={target}
      rel={rel}
      className={`${BASE} ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {renderInner({ variant, leadingIcon, trailingIcon, trailingCircle, loading: false, children })}
    </Link>
  );
}
