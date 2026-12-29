/** The design lives in src/styles/global.css as CSS variables; Tailwind supplies the
 *  reset and a few one-off utilities that read the same tokens. */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,ts,md}'],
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
