import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        canvas: "#F7F6F3",
        surface: "#FFFFFF",
        ink: "#171717",
        muted: "#66645E",
        hairline: "#E5E3DD",
        pastel: {
          greenBg: "#EDF3EC",
          greenInk: "#2B5B30",
          amberBg: "#FBF3DB",
          amberInk: "#8A5A00",
          blueBg: "#E1F3FE",
          blueInk: "#1A5E8A",
          redBg: "#FDEBEC",
          redInk: "#9F2F2D",
          orangeBg: "#FCE8D5",
          orangeInk: "#9A4300",
          stoneBg: "#EFEEEB",
          stoneInk: "#595854",
        },
      },
    },
  },
  plugins: [],
};

export default config;
