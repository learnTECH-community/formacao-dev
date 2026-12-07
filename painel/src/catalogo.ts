// T3.1: transforma o texto do CATALOGO.md em dados.
// Função pura: recebe o texto e devolve as trilhas. Não mexe na página.
import type { Pedaco, Trilha } from './tipos';

const TRILHA = /^## (T\d+) · (.+)$/;
const ITEM = /^- \[( |x)\] \*\*(T\d+\.\d+)\*\* (.+)$/;
const ROADMAPS = /^Roadmaps? de referência:/;
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
// #155: toda linha que parece item ("- [", "* [", indentada ou "-[") é candidata, como no
// scripts/catalogo.mjs. Se não casar com o ITEM, vira problema, em vez de sumir calada.
const CANDIDATO = /^\s*[-*]\s*\[/;

/** Uma linha do catálogo com problema: o número (a partir de 1) e o motivo. */
export interface ProblemaDoCatalogo {
  linha: number;
  motivo: string;
}

/**
 * #155: lê as trilhas e lista as linhas com problema, com os mesmos motivos do
 * scripts/catalogo.mjs. O item fora do formato ou antes de qualquer trilha fica de
 * fora; o item na trilha errada ou repetido entra e é apontado.
 */
export function lerCatalogoComProblemas(texto: string): { trilhas: Trilha[]; problemas: ProblemaDoCatalogo[] } {
  const trilhas: Trilha[] = [];
  const problemas: ProblemaDoCatalogo[] = [];
  const vistos = new Set<string>();
  for (const [i, linha] of texto.split(/\r?\n/).entries()) {
    const trilha = linha.match(TRILHA);
    if (trilha) {
      trilhas.push({ codigo: trilha[1], nome: trilha[2].trim(), roadmaps: [], itens: [] });
      continue;
    }
    const atual = trilhas.at(-1);
    if (atual && ROADMAPS.test(linha)) {
      for (const [, nome, url] of linha.matchAll(LINK)) atual.roadmaps.push({ nome, url });
      continue;
    }
    if (!CANDIDATO.test(linha)) continue;
    const item = linha.match(ITEM);
    if (!item) {
      problemas.push({ linha: i + 1, motivo: 'item fora do formato "- [ ] **Tn.m** texto"' });
      continue;
    }
    const codigo = item[2];
    if (!atual) {
      problemas.push({ linha: i + 1, motivo: `item ${codigo} antes de qualquer trilha` });
      continue;
    }
    if (!codigo.startsWith(`${atual.codigo}.`)) problemas.push({ linha: i + 1, motivo: `${codigo} está na trilha ${atual.codigo}` });
    if (vistos.has(codigo)) problemas.push({ linha: i + 1, motivo: `código ${codigo} repetido` });
    vistos.add(codigo);
    atual.itens.push({ codigo, texto: item[3].trim(), feito: item[1] === 'x' });
  }
  return { trilhas, problemas };
}

export function lerCatalogo(texto: string): Trilha[] {
  return lerCatalogoComProblemas(texto).trilhas;
}

/** Divide o texto de um item em pedaços de texto e de código (entre crases). */
export function pedacosDoTexto(texto: string): Pedaco[] {
  return texto
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((p) =>
      p.length > 2 && p.startsWith('`') && p.endsWith('`') ? { codigo: true, texto: p.slice(1, -1) } : { codigo: false, texto: p },
    );
}
