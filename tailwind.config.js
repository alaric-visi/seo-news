/** The design lives in src/styles/global.css as CSS variables; Tailwind supplies the
 *  reset and a few one-off utilities that read the same tokens. */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,ts,md}'],
  // Built from data (`impact-${level}`), so Tailwind can't see them in the source.
  safelist: ['impact-act', 'impact-watch', 'impact-fyi'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter Variable', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Funnel Display', 'Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        paper: 'var(--paper)',
        ink: 'var(--ink)',
        body: 'var(--body)',
        mute: 'var(--mute)',
        teal: 'var(--teal)',
      },
    },
  },
  plugins: [],
};
