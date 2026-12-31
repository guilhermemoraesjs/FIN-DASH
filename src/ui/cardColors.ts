export const CARD_COLORS: Record<string, { name: string; css: string }> = {
  graphite: { name: 'Grafite', css: 'linear-gradient(140deg,#48484d,#1d1d1f)' },
  purple: { name: 'Roxo', css: 'linear-gradient(140deg,#8a3ffc,#5b16b8)' },
  orange: { name: 'Laranja', css: 'linear-gradient(140deg,#e2620e,#a83f00)' },
  blue: { name: 'Azul', css: 'linear-gradient(140deg,#1c74d8,#0a3f86)' },
  green: { name: 'Verde', css: 'linear-gradient(140deg,#1f8a50,#0c5230)' },
  red: { name: 'Vermelho', css: 'linear-gradient(140deg,#d02b3a,#8c0f1d)' },
  gold: { name: 'Dourado', css: 'linear-gradient(140deg,#96753a,#5f471c)' },
  pink: { name: 'Rosa', css: 'linear-gradient(140deg,#cf3a7e,#8c1a50)' },
};
export const cardCss = (color: string) => (CARD_COLORS[color] ?? CARD_COLORS.graphite).css;
