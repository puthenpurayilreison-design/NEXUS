/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Inter Variable"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Segoe UI Variable Display"',
          '"Segoe UI"',
          'Inter',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          '"Cascadia Code"',
          '"JetBrains Mono"',
          'ui-monospace',
          'monospace',
        ],
      },
      borderRadius: {
        'nexus-xs': 'var(--nexus-radius-xs)',
        'nexus-sm': 'var(--nexus-radius-sm)',
        'nexus-md': 'var(--nexus-radius-md)',
        'nexus-lg': 'var(--nexus-radius-lg)',
        'nexus-xl': 'var(--nexus-radius-xl)',
      },
      boxShadow: {
        'nexus-glass': 'var(--glass-shadow)',
        'nexus-solid': 'var(--solid-shadow)',
        'nexus-elevated': 'var(--solid-shadow-elevated)',
      },
    },
  },
  plugins: [],
};
