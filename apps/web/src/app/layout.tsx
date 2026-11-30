import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Best Cream And Pancakes — Artisanal Gelato & Fluffy Stacks',
  description: 'Order artisanal ice cream, fluffy pancakes, and combos in Yaoundé with MTN MoMo & Orange Money.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-creamBg text-chocolateBrown antialiased">{children}</body>
    </html>
  );
}

