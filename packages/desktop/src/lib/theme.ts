import type { Settings } from '../state/store';

export const ACCENTS = [
  { name: 'Blue', color: '#005dff' },
  { name: 'Emerald', color: '#0b8f63' },
  { name: 'Purple', color: '#7c4dee' },
  { name: 'Amber', color: '#b86e00' },
  { name: 'Rose', color: '#dc2f55' },
  { name: 'Midnight', color: '#4658c9' },
];

const channels = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));

function mix(hex: string, other: number, amount: number) {
  const mixed = channels(hex).map((channel) => Math.round(channel + (other - channel) * amount));
  return `rgb(${mixed.join(', ')})`;
}

function isLightColor(hex: string) {
  const [red, green, blue] = channels(hex);
  return red * 0.299 + green * 0.587 + blue * 0.114 > 140;
}

/** The CSS variables that the settings change. Null leaves the one of the theme. */
export function colorsOf({ accent, background, surface }: Settings, isLight: boolean): Record<string, string | null> {
  // The text color comes from the theme, so a background only fits the theme it was made for
  const fits = (color: string | null) => (color && isLightColor(color) === isLight ? color : null);
  return {
    '--accent': accent,
    '--accent-text': isLight ? mix(accent, 0, 0.15) : mix(accent, 255, 0.52),
    '--accent-soft': `rgba(${channels(accent).join(', ')}, ${isLight ? 0.1 : 0.18})`,
    '--bg': fits(background),
    '--panel': fits(surface),
  };
}
