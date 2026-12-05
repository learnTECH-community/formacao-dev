// #241: o CSV em blocos de 100 linhas não trava no Node 26.
// Este arquivo roda também no passo do Node 26 do CI (o csv.test.mjs ainda fica
// de fora lá, e voltar com ele é mudança de workflow, do responsável).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { emBlocos, LINHAS_POR_BLOCO } from '../src/rotas/csv.mjs';
import { subir } from './apoio.mjs';

const ITENS = 10_000;

function catalogoComItens(n) {
  const linhas = ['# Catálogo', '', '## T1 · Uma trilha fictícia'];
  for (let i = 1; i <= n; i++) linhas.push(`- [${i % 3 === 0 ? 'x' : ' '}] **T1.${i}** Item fictício número ${i}, com vírgula.`);
  return `${linhas.join('\n')}\n`;
}

function ler(url) {
  return new Promise((pronto, falhar) => {
    get(url, (resposta) => {
      resposta.setEncoding('utf8');
      let partes = 0;
      let texto = '';
      resposta.on('data', (pedaco) => {
        partes++;
        texto += pedaco;
      });
      resposta.on('end', () => pronto({ partes, texto }));
      resposta.on('error', falhar);
    }).on('error', falhar);
  });
}

test('emBlocos junta as linhas de 100 em 100 e entrega o resto no fim', () => {
  const linhas = Array.from({ length: 250 }, (_, i) => `${i}\r\n`);
  const blocos = [...emBlocos(linhas)];
  assert.equal(LINHAS_POR_BLOCO, 100);
  assert.equal(blocos.length, 3);
  assert.equal(blocos[0].split('\r\n').filter(Boolean).length, 100);
  assert.equal(blocos[2].split('\r\n').filter(Boolean).length, 50);
  assert.equal(blocos.join(''), linhas.join(''));
  assert.deepEqual([...emBlocos([])], []);
  assert.deepEqual([...emBlocos(['a', 'b', 'c'], 2)], ['ab', 'c']);
});

test(`a rota entrega ${ITENS} linhas em várias partes, sem travar (Node ${process.version})`, { timeout: 20_000 }, async (t) => {
  const api = await subir({ lerCatalogo: async () => catalogoComItens(ITENS) });
  t.after(api.fechar);
  const inicio = performance.now();
  const { partes, texto } = await ler(`${api.base}/v1/progresso.csv`);
  t.diagnostic(`${partes} partes em ${Math.round(performance.now() - inicio)} ms`);
  const linhas = texto.replace(/^﻿/, '').split('\r\n').filter(Boolean);
  assert.equal(linhas.length, ITENS + 1);
  assert.equal(linhas[0], 'trilha,codigo,texto,feito,usuarios,prs');
  assert.equal(linhas[ITENS].split(',')[1], `T1.${ITENS}`);
  assert.ok(partes > 1, `chegou em ${partes} parte(s)`);
});

// O caso mínimo da trava (variação A da rodada 2 da #241): 1 linha por write,
// esperando o "drain". Passa no Node 22 e trava no 24 e no 26. Fica como "todo",
// que roda e mostra o resultado no log sem derrubar o CI, até a correção no Node.
test('caso mínimo da trava do Node: 1 linha por write com drain', { todo: 'trava no Node 24 e 26 (#241)', timeout: 5_000 }, async (t) => {
  const servidor = createServer(async (_p, r) => {
    for (let i = 1; i <= ITENS; i++) {
      if (!r.write(`T1,T1.${i},"Item fictício número ${i}, com vírgula.",não,,\r\n`)) await new Promise((ok) => r.once('drain', ok));
    }
    r.end();
  });
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  t.after(() => {
    servidor.closeAllConnections();
    return new Promise((pronto) => servidor.close(pronto));
  });
  const { texto } = await ler(`http://127.0.0.1:${servidor.address().port}`);
  assert.equal(texto.split('\r\n').filter(Boolean).length, ITENS);
});
