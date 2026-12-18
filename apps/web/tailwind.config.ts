import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        atlas: {
          bg: "var(--atlas-background)",
          surface: "var(--atlas-surface)",
          border: "var(--atlas-border)",
          primary: "var(--atlas-primary)",
          text: "var(--atlas-text)",
          muted: "var(--atlas-muted)",
          nodata: "var(--atlas-no-data)",
          skyTint: "var(--atlas-sky-tint)",
          skySoft: "var(--atlas-sky-soft)",
          spaceDeep: "var(--atlas-space-deep)",
          spaceMid: "var(--atlas-space-mid)",
          spaceBorder: "var(--atlas-space-border)",
          spaceGlow: "var(--atlas-space-glow)",
        },
        severity: {
          healthy: "var(--atlas-severity-healthy)",
          mild: "var(--atlas-severity-mild)",
          moderate: "var(--atlas-severity-moderate)",
          severe: "var(--atlas-severity-severe)",
        },
      },
      fontFamily: {
        heading: ["var(--font-heading)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      borderRadius: {
        atlas: "var(--atlas-radius)",
      },
    },
  },
  plugins: [],
};

export default config;
