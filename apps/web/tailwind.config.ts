import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        creamBg: '#FFF9EF',
        vanillaCream: '#FFFDF0',
        vanillaCreamDark: '#F3E5D4',
        strawberryPink: '#FF6584',
        strawberryPinkLight: '#FFEBF0',
        chocolateBrown: '#3E2723',
        chocolateBrownLight: '#6D4C41',
        chocolateBrownMuted: '#9E857E',
        butterYellow: '#F5B700',
        butterYellowLight: '#FFF6D9',
      },
    },
  },
  plugins: [],
};

export default config;

