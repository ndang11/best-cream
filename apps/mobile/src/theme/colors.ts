export const COLORS = {
  // Core Brand Colors — Artisan Gelateria & Warm Griddle
  pageBg: '#FCF8F3',              // Whipped Vanilla Milk screen canvas
  surfaceBright: '#FFFFFF',       // Pure Milk elevated card & modal surface
  surfaceSecondary: '#F6EFE6',    // Warm Waffle Batter input & pill fill
  hoverSurface: '#EDE3D7',        // Soft Biscuit hover/pressed surface
  borderSubtle: '#E6D9CC',        // Toasted Cone hairline border
  vanillaCream: '#F6EFE6',        // Warm Waffle Batter accent fill
  vanillaCreamDark: '#E6D9CC',    // Toasted Cone divider & border
  strawberryPink: '#D93B62',      // Ripe Berry Gelato primary CTA (>=4.8:1 w/ white text)
  strawberryPinkDark: '#B8284B',  // Raspberry Reduction pressed/hover state
  strawberryPinkLight: '#FDECEF', // Strawberry Milk Foam pill/badge background
  chocolateBrown: '#2B1B17',      // Dark Belgian Cocoa headings, prices & dark CTA
  chocolateBrownDark: '#1C100D',  // Dark Espresso pressed/hover state
  chocolateBrownLight: '#5C433B', // Milk Chocolate body text & descriptions
  chocolateBrownMuted: '#8F756C', // Cinnamon Dust hint text & timestamps
  white: '#FFFFFF',               // Product cards & light button labels
  butterYellow: '#F5B82E',        // Warm Maple Butter badge background (high contrast w/ dark text)
  butterYellowLight: '#FFF4DE',   // Melted Butter Cream banner/offer tint
  mapleGold: '#D98A1C',           // Warm Maple Syrup icon & star accent
  mapleGoldDark: '#BC7310',       // Caramelized Amber active/hover state
  pistachioGreen: '#2E8B57',      // Fresh Pistachio live/in-stock indicator
  pistachioGreenLight: '#EAF6EE', // Fresh Mint stock/success badge background
  amberWarning: '#C97A16',        // Warm Amber pending/draft status
  amberWarningLight: '#FFF5E5',   // Warm Amber tint

  // System & Shadows
  cardShadow: 'rgba(43, 27, 23, 0.08)',
  glowShadow: 'rgba(217, 59, 98, 0.24)',

  // Validation / System states
  errorRed: '#C83232',            // Cherry Reduction error
  errorRedLight: '#FDECEC',       // Soft error input background
  errorRedBorder: '#F5B7B7',      // Soft error border
  outOfStockBg: '#FDECEC',        // Out-of-stock badge background
  outOfStockText: '#9E1F1F',      // Out-of-stock text color
} as const;

export type ColorKey = keyof typeof COLORS;

