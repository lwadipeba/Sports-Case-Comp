import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        arena: {
          bg: "var(--arena-bg)",
          surface: "var(--arena-surface)",
          elevated: "var(--arena-elevated)",
          border: "var(--arena-border)",
          "border-cyan": "var(--arena-border-cyan)",
          "border-amber": "var(--arena-border-amber)",
        },
        cyan: {
          glow: "var(--accent-cyan)",
          soft: "var(--accent-cyan-soft)",
        },
        amber: {
          court: "var(--accent-amber)",
          warm: "var(--accent-amber-soft)",
        },
        ink: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)"],
        mono: ["var(--font-mono)"],
      },
      boxShadow: {
        "bento-glass": "var(--shadow-bento)",
        "glow-cyan": "var(--shadow-glow-cyan)",
        "glow-amber": "var(--shadow-glow-amber)",
      },
      borderRadius: {
        bento: "1.25rem",
      },
    },
  },
  plugins: [],
};

export default config;
