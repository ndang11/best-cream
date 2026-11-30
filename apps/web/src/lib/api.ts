export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

export function formatXAF(amount: number): string {
  return `${Math.round(amount).toLocaleString()} XAF`;
}

