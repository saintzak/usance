"use client";

export interface LightVector {
  /** Normalized horizontal pointer (-1 left to +1 right) */
  nx: number;
  /** Normalized vertical pointer (-1 top to +1 bottom) */
  ny: number;
}

export type VaultPulseKind = "settle" | "factor" | "dishonor" | "revert";

type PointerListener = (v: LightVector) => void;
type PulseListener = (kind: VaultPulseKind) => void;

const pointerListeners = new Set<PointerListener>();
const pulseListeners = new Set<PulseListener>();

let currentVector: LightVector = { nx: -0.25, ny: -0.2 };

export const lightBus = {
  getPointer(): LightVector {
    return currentVector;
  },
  setPointer(nx: number, ny: number) {
    currentVector = {
      nx: Math.max(-1, Math.min(1, nx)),
      ny: Math.max(-1, Math.min(1, ny)),
    };
    pointerListeners.forEach((fn) => fn(currentVector));
  },
  subscribePointer(fn: PointerListener): () => void {
    pointerListeners.add(fn);
    return () => pointerListeners.delete(fn);
  },
  emitPulse(kind: VaultPulseKind) {
    pulseListeners.forEach((fn) => fn(kind));
  },
  subscribePulse(fn: PulseListener): () => void {
    pulseListeners.add(fn);
    return () => pulseListeners.delete(fn);
  },
};
