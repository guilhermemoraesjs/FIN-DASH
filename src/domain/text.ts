/** Para comparar nomes: ignora acentos, maiúsculas e espaços a mais. */
export const normalize = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
