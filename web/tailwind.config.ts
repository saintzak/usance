import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        serif: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        canvas: "var(--canvas)",
        surface: "var(--surface)",
        elevated: "var(--elevated)",
        ink: "var(--ink)",
        muted: "var(--ink-secondary)",
        hairline: "var(--hairline)",
        vault: {
          top: "var(--stage-top)",
          mid: "var(--stage-mid)",
          bottom: "var(--stage-bottom)",
          text: "var(--stage-text)",
          muted: "var(--stage-muted)",
          mint: "var(--stage-mint)",
        },
        brand: {
          emerald: "var(--primary)",
          emeraldTop: "var(--primary-top)",
          emeraldBorder: "var(--primary-border)",
          cobalt: "var(--cobalt)",
          cobaltSoft: "var(--cobalt-soft)",
          brass: "var(--brass)",
          brassBright: "var(--brass-bright)",
          vermilion: "var(--status-dishonored)",
        },
        pastel: {
          greenBg: "var(--status-settled-bg)",
          greenInk: "var(--status-settled)",
          amberBg: "var(--status-protested-bg)",
          amberInk: "var(--status-protested)",
          blueBg: "var(--status-factored-bg)",
          blueInk: "var(--status-factored)",
          redBg: "var(--status-dishonored-bg)",
          redInk: "var(--status-dishonored)",
          orangeBg: "var(--status-protested-bg)",
          orangeInk: "var(--status-protested)",
          stoneBg: "var(--status-lapsed-bg)",
          stoneInk: "var(--status-lapsed)",
        },
      },
    },
  },
  plugins: [],
};

export default config;
