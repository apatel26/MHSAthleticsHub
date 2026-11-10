import type { Config } from 'tailwindcss';

// Every colour comes from a CSS variable so themes (data-theme) work everywhere.
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        'bg-2': 'var(--bg-2)',
        'bg-3': 'var(--bg-3)',
        line: 'var(--border)',
        'line-2': 'var(--border-2)',
        ink: 'var(--text)',
        'ink-2': 'var(--text-2)',
        'ink-3': 'var(--text-3)',
        accent: 'var(--accent)',
        'accent-2': 'var(--accent-2)',
        'accent-sub': 'var(--accent-sub)',
        'accent-ink': 'var(--accent-btn)',
        danger: 'var(--danger)',
        'danger-sub': 'var(--danger-sub)',
        success: 'var(--success)',
        'success-sub': 'var(--success-sub)',
        warning: 'var(--warning)',
      },
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
export default config;
