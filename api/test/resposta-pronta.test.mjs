// #231: a resposta do /v1/catalogo fica pronta em memória e só é refeita quando
// o catálogo é relido ou uma conclusão é gravada, atualizada ou apagada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarRepositorioEmMemoria } from '../src/repositorios/memoria.mjs';
import { contarEscritas, criarRespostaPronta } from '../src/resposta-pronta.mjs';
import { CATALOGO_DE_TESTE, conclusao, subir } from './apoio.mjs';

/** Repositório em memória que conta as leituras de conclusões. */
function repositorioQueConta() {
  const repositorio = criarRepositorioEmMemoria();
  const original = repositorio.listarConclusoes;
  repositorio.leituras = 0;
  repositorio.listarConclusoes = async (...a) => {
    repositorio.leituras += 1;
    return original.apply(repositorio, a);
  };
  return repositorio;
}

async function catalogo(api) {
  const r = await fetch(`${api.base}/v1/catalogo`);
  return { etag: r.headers.get('etag'), corpo: await r.json() };
}

const feitosEm = (corpo) => corpo.trilhas.flatMap((t) => t.itens).filter((i) => i.conclusoes.length).map((i) => i.codigo);

test('dois pedidos seguidos: a mesma resposta, sem ler as conclusões de novo', async (t) => {
  const repositorio = repositorioQueConta();
  const api = await subir({ repositorio });
  t.after(api.fechar);
  const a = await catalogo(api);
  const leituras = repositorio.leituras;
  const b = await catalogo(api);
  assert.equal(b.etag, a.etag);
  assert.deepEqual(b.corpo, a.corpo);
  assert.equal(repositorio.leituras, leituras, 'o 2º pedido usou a resposta pronta');
});

test('uma conclusão nova (POST) muda o ETag e aparece na resposta', async (t) => {
  const api = await subir();
  t.after(api.fechar);
  const antes = await catalogo(api);
  const r = await fetch(`${api.base}/v1/conclusoes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: api.cookieDe() },
    body: JSON.stringify({ item: 'T2.1', usuario: 'pessoa-um', pr: 'https://github.com/exemplo/repo/pull/7' }),
  });
  assert.equal(r.status, 201);
  const depois = await catalogo(api);
  assert.notEqual(depois.etag, antes.etag);
  assert.ok(feitosEm(depois.corpo).includes('T2.1'));
});

test('escrita direta no repositório (sincronização, script) também refaz a resposta', async (t) => {
  const api = await subir();
  t.after(api.fechar);
  const e0 = (await catalogo(api)).etag;
  const { conclusao: c } = await api.repositorio.registrarConclusao(conclusao('T1.2', 'pessoa-dois', 8));
  const e1 = (await catalogo(api)).etag;
  assert.notEqual(e1, e0, 'registrar');
  await api.repositorio.atualizarConclusao(c.id, { pr: 'https://github.com/exemplo/repo/pull/9' });
  const e2 = (await catalogo(api)).etag;
  assert.notEqual(e2, e1, 'atualizar');
  await api.repositorio.apagarConclusao(c.id);
  const fim = await catalogo(api);
  assert.notEqual(fim.etag, e2, 'apagar');
  assert.equal(fim.etag, e0, 'sem a conclusão, volta ao mesmo corpo');
});

test('/v1/itens usa a lista já montada, sem ler as conclusões de novo', async (t) => {
  const repositorio = repositorioQueConta();
  const api = await subir({ repositorio });
  t.after(api.fechar);
  await catalogo(api);
  const leituras = repositorio.leituras;
  const r = await fetch(`${api.base}/v1/itens?limite=50`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).total, 4);
  assert.equal(repositorio.leituras, leituras);
});

test('o catálogo relido (texto novo) refaz a resposta', async (t) => {
  let texto = CATALOGO_DE_TESTE;
  const api = await subir({ lerCatalogo: async () => texto });
  t.after(api.fechar);
  const antes = await catalogo(api);
  texto = texto.replace('Quarto item.', 'Quarto item, com outro texto.');
  api.app.locals.limparCache();
  const depois = await catalogo(api);
  assert.notEqual(depois.etag, antes.etag);
  assert.ok(JSON.stringify(depois.corpo).includes('com outro texto'));
});

test('contarEscritas: conta escrita que falha e não embrulha duas vezes', async () => {
  const repositorio = criarRepositorioEmMemoria();
  repositorio.atualizarConclusao = async () => {
    throw new Error('banco fora');
  };
  const versao = contarEscritas(repositorio);
  const registrar = repositorio.registrarConclusao;
  assert.equal(contarEscritas(repositorio)(), 0);
  assert.equal(repositorio.registrarConclusao, registrar, 'o 2º embrulho não troca a função');
  // A escrita pode ter chegado ao banco antes de falhar: na dúvida, a resposta é refeita.
  await assert.rejects(repositorio.atualizarConclusao('x', {}), /banco fora/);
  assert.equal(versao(), 1);
  await repositorio.registrarConclusao(conclusao('T1.1', 'pessoa-tres'));
  assert.equal(versao(), 2);
});

// R19 do #383 (sev 1): a versão sobe DEPOIS da gravação. Se subisse antes, um GET no meio
// da escrita leria as conclusões velhas e as guardaria com a versão nova, e ficariam velhas.
test('ordem gravar → versão: um GET durante a escrita não prende a resposta velha', async () => {
  const guardadas = [];
  let liberar;
  const repositorio = {
    async listarConclusoes() {
      return [...guardadas];
    },
    async gravarCatalogo() {},
    async atualizarConclusao() {},
    async apagarConclusao() {},
    async registrarConclusao(c) {
      await new Promise((resolver) => (liberar = resolver));
      guardadas.push(c);
      return { conclusao: c };
    },
  };
  const base = [{ codigo: 'T1', itens: [{ codigo: 'T1.2', feito: false }] }];
  const obter = criarRespostaPronta({ trilhas: async () => base, repositorio });
  const doItem = async () => (await obter()).trilhas[0].itens[0].conclusoes;

  const escrita = repositorio.registrarConclusao({ item: 'T1.2', usuario: 'pessoa-dois', pr: 'https://github.com/exemplo/repo/pull/8' });
  assert.deepEqual(await doItem(), [], 'com a escrita em andamento, ainda não há conclusão');
  liberar();
  await escrita;
  assert.deepEqual(await doItem(), [{ usuario: 'pessoa-dois', pr: 'https://github.com/exemplo/repo/pull/8' }], 'depois da escrita, o GET seguinte mostra a conclusão');
});
