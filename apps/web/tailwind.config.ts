import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        creamBg: '#FCF8F3',
        surfaceSecondary: '#F6EFE6',
        hoverSurface: '#EDE3D7',
        vanillaCream: '#F6EFE6',
        vanillaCreamDark: '#E6D9CC',
        strawberryPink: '#D93B62',
        strawberryPinkDark: '#B8284B',
        strawberryPinkLight: '#FDECEF',
        chocolateBrown: '#2B1B17',
        chocolateBrownDark: '#1C100D',
        chocolateBrownLight: '#5C433B',
        chocolateBrownMuted: '#8F756C',
        butterYellow: '#F5B82E',
        butterYellowLight: '#FFF4DE',
        mapleGold: '#D98A1C',
        pistachioGreen: '#2E8B57',
        pistachioGreenLight: '#EAF6EE',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"DM Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        display: ['"Fraunces"', '"Playfair Display"', 'Georgia', 'ui-serif', 'serif'],
      },
    },
  },
  plugins: [],
};

export default config;

