// #231: a resposta do GET /v1/catalogo fica pronta em memória (corpo e ETag) e só é
// refeita quando o catálogo é relido ou uma conclusão é gravada, atualizada ou apagada.
// O GET /v1/itens usa as mesmas trilhas já juntadas com as conclusões.
//
// Escrita feita por outro processo (outra instância da API ou um script no banco) não
// passa por aqui. Para ela, o limite é o tempo de vida do catálogo (TEMPO_DO_CACHE_EM_SEGUNDOS,
// padrão 60 s): quando o catálogo é relido, a resposta também é refeita.
import { etagDe } from './cache.mjs';
import { comConclusoes } from './catalogo.mjs';

/** As funções do repositório que mudam o que o /v1/catalogo mostra. */
export const ESCRITAS = ['gravarCatalogo', 'registrarConclusao', 'atualizarConclusao', 'apagarConclusao'];

const CONTADOR = Symbol('escritasDoRepositorio');

/**
 * Conta as escritas do repositório, embrulhando as funções de ESCRITAS no próprio objeto.
 * Assim, quem tiver o mesmo repositório (as rotas, a sincronização, os testes) conta junto.
 * Embrulha uma vez só, mesmo que dois apps usem o mesmo repositório.
 * @returns {() => number} A versão atual: muda a cada escrita terminada (com ou sem erro).
 */
export function contarEscritas(repositorio) {
  if (!repositorio[CONTADOR]) {
    const estado = { versao: 0 };
    for (const nome of ESCRITAS) {
      const original = repositorio[nome];
      repositorio[nome] = async function (...argumentos) {
        try {
          return await original.apply(this, argumentos);
        } finally {
          estado.versao += 1;
        }
      };
    }
    Object.defineProperty(repositorio, CONTADOR, { value: estado });
  }
  return () => repositorio[CONTADOR].versao;
}

/**
 * O catálogo com as conclusões, o corpo JSON e o ETag, guardados até mudar a versão do
 * repositório ou as trilhas (o objeto novo que vem de uma releitura do catálogo).
 * @param {{ trilhas: () => Promise<object[]>, repositorio: object }} opcoes
 */
export function criarRespostaPronta({ trilhas, repositorio }) {
  const versaoAtual = contarEscritas(repositorio);
  let guardada = null;
  async function obter() {
    // As trilhas primeiro: a releitura do catálogo grava no repositório e muda a versão.
    const base = await trilhas();
    const versao = versaoAtual();
    if (guardada && guardada.base === base && guardada.versao === versao) return guardada.valor;
    const juntas = comConclusoes(base, await repositorio.listarConclusoes());
    const corpo = JSON.stringify({ trilhas: juntas });
    const valor = { trilhas: juntas, corpo, etag: etagDe(corpo) };
    // Guarda com a versão de antes da leitura: se algo foi gravado no meio, o próximo pedido refaz.
    guardada = { base, versao, valor };
    return valor;
  }
  return obter;
}
