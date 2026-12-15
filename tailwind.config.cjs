/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./js/**/*.js"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Source Sans 3"', "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      colors: {
        app: "var(--c-app)",
        bar: "var(--c-bar)",
        panel: "var(--c-panel)",
        canvas: "var(--c-canvas)",
        line: "var(--c-line)",
        ink: "var(--c-ink)",
        muted: "var(--c-muted)",
        subtle: "var(--c-subtle)",
        hover: "var(--c-hover)",
        press: "var(--c-press)",
        sel: "var(--c-sel)",
        accent: "var(--c-accent)",
        "accent-ink": "var(--c-accent-ink)",
        "accent-hover": "var(--c-accent-hover)",
        danger: "var(--c-danger)",
      },
      boxShadow: {
        float: "0 1px 4px rgba(0,0,0,.12), 0 4px 16px rgba(0,0,0,.10)",
        pop: "0 2px 8px rgba(0,0,0,.16), 0 12px 32px rgba(0,0,0,.14)",
      },
      fontSize: { "2xs": ["0.6875rem", "0.875rem"], xs2: ["0.75rem", "1rem"], sm2: ["0.8125rem", "1.125rem"] },
    },
  },
  plugins: [],
};
