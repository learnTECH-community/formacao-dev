// Página inicial: trilhas com o progresso, itens com filtro e como participar.
// T4.2: o filtro vive no endereço (?trilha=T2&situacao=feitos).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { CartaoTrilha } from '../componentes/CartaoTrilha';
import { Fixados } from '../componentes/Fixados';
import { Filtros } from '../componentes/Filtros';
import { GrupoDeItens } from '../componentes/GrupoDeItens';
import { ComoParticipar } from '../componentes/Moldura';
import { Ranking } from '../componentes/Ranking';
import { useAcoesDePreferencias, useFixados } from '../estado/usePreferencias';
import { filtrarItens, textoDaContagem } from '../filtro';
import { NOVA_ISSUE } from '../proposta';

/** #155: onde quem mantém o catálogo corrige as linhas fora do formato. */
const CATALOGO_NO_GITHUB = 'https://github.com/learnTECH-community/formacao-dev/blob/main/CATALOGO.md';
import {
  escreverFiltro,
  lerFiltro,
  textoDaTrilhaInexistente,
  trilhaInexistente,
  type FiltroEscolhido,
} from '../filtroNoEndereco';
import type { PropsDePagina } from '../rotas';
import type { Trilha } from '../tipos';
import { useFocoNoTitulo, useTituloDaAba } from '../useFocoNoTitulo';

const SEM_TRILHAS: Trilha[] = [];

export function Inicio({ catalogo, pedidoDeFoco }: PropsDePagina) {
  const [parametros, setParametros] = useSearchParams();
  const titulo = useRef<HTMLHeadingElement>(null);
  useTituloDaAba();
  useFocoNoTitulo(titulo, pedidoDeFoco);

  const fixados = useFixados();
  const despachar = useAcoesDePreferencias();
  // Função estável: com ela, o memo do ItemDoCatalogo pula os itens que não mudaram (T4.5).
  const alternarFixado = useCallback((codigo: string) => despachar({ tipo: 'alternar-fixado', codigo }), [despachar]);

  const carregando = catalogo.situacao === 'carregando';
  const pronto = catalogo.situacao === 'pronto';
  const trilhas = pronto ? catalogo.trilhas : SEM_TRILHAS;

  // O endereço é a fonte do filtro. A cópia local existe porque o React Router troca o
  // endereço numa transição: sem ela, o <select> controlado volta ao valor antigo até a
  // transição terminar, e uma segunda seta do teclado se perde.
  const codigos = trilhas.map((t) => t.codigo).join(' ');
  const lido = () => lerFiltro(parametros, codigos.split(' '));
  const [filtro, setFiltro] = useState<FiltroEscolhido>(lido);
  // Voltar, Avançar, link com filtro ou catálogo recém-chegado: o endereço manda.
  // Ajuste durante a renderização, sem efeito (padrão da documentação do React).
  const fonte = `${parametros.toString()}|${codigos}`;
  const [fonteVista, setFonteVista] = useState(fonte);
  if (fonteVista !== fonte) {
    setFonteVista(fonte);
    setFiltro(lido());
  }

  // #348: trilha pedida que não existe (?trilha=T99). O filtro já caiu em "todas" no lerFiltro;
  // aqui a página avisa e limpa o endereço, para o link copiado não levar o erro adiante.
  // O aviso fica guardado até a pessoa mexer no filtro, porque o endereço limpo não tem mais o código.
  const inexistente = pronto ? trilhaInexistente(parametros, codigos.split(' ')) : null;
  const [avisoDeTrilha, setAvisoDeTrilha] = useState<string | null>(null);
  // O aviso liga só quando aparece um código inexistente novo. O React Router aplica o endereço
  // numa transição: se a pessoa mexe no filtro antes de a limpeza do endereço chegar, há um render
  // com o endereço velho (ainda com o T99), e ele não pode religar o aviso que ela fechou.
  const [inexistenteVisto, setInexistenteVisto] = useState<string | null>(null);
  if (inexistente !== inexistenteVisto) {
    setInexistenteVisto(inexistente);
    if (inexistente) setAvisoDeTrilha(inexistente);
  }
  const { pathname, hash } = useLocation();
  const navegar = useNavigate();
  useEffect(() => {
    if (!inexistente) return;
    // replace: corrigir o endereço não cria uma entrada nova no histórico. O setSearchParams
    // descartaria a âncora (#itens), então o endereço é montado aqui com ela (R19 UX/UI do #349).
    const busca = escreverFiltro(lerFiltro(parametros, codigos.split(' '))).toString();
    navegar({ pathname, search: busca ? `?${busca}` : '', hash }, { replace: true });
  }, [inexistente, parametros, codigos, pathname, hash, navegar]);

  // Cada mudança vira uma entrada no histórico, para Voltar e Avançar restaurarem o filtro.
  const aoMudar = (novo: FiltroEscolhido) => {
    setAvisoDeTrilha(null);
    setFiltro(novo);
    setParametros(escreverFiltro(novo));
  };

  const visiveis = filtrarItens(trilhas, filtro);
  const total = trilhas.flatMap((t) => t.itens).length;
  const mostrados = visiveis.flatMap((t) => t.itens).length;

  return (
    <>
      <section className="faixa" id="trilhas" aria-labelledby="titulo-trilhas" aria-busy={carregando}>
        <h2 id="titulo-trilhas" tabIndex={-1} ref={titulo}>
          Trilhas
        </h2>
        <ol className="trilhas" id="lista-trilhas">
          {trilhas.map((t) => (
            <CartaoTrilha key={t.codigo} trilha={t} />
          ))}
        </ol>
      </section>
      {pronto && (
        <Fixados
          trilhas={trilhas}
          fixados={fixados}
          aoAlternarFixado={alternarFixado}
          aoLimpar={() => despachar({ tipo: 'limpar-fixados' })}
        />
      )}
      <section className="faixa" id="itens" aria-labelledby="titulo-itens" aria-busy={carregando}>
        <h2 id="titulo-itens">Itens</h2>
        <Filtros trilhas={trilhas} filtro={filtro} ligado={pronto} aoMudar={aoMudar} />
        <p className="contagem" id="contagem" aria-live="polite">
          {pronto && avisoDeTrilha ? `${textoDaTrilhaInexistente(avisoDeTrilha)} ` : ''}
          {pronto ? textoDaContagem(mostrados, total) : ''}
        </p>
        {/* #155: aviso discreto, fechado por padrão, sem esconder o resto do catálogo. */}
        {pronto && catalogo.problemas?.length ? (
          <details className="aviso-do-catalogo">
            <summary>
              {catalogo.problemas.length === 1
                ? 'Algumas tarefas podem não aparecer: 1 linha do CATALOGO.md está fora do formato.'
                : `Algumas tarefas podem não aparecer: ${catalogo.problemas.length} linhas do CATALOGO.md estão fora do formato.`}
            </summary>
            <ul>
              {catalogo.problemas.map((p) => {
                // R19 do #155: o formato esperado sai em <code>, e não como Markdown cru.
                const [antes, formato] = p.motivo.split(/ "(.+)"$/);
                return (
                  <li key={`${p.linha}-${p.motivo}`}>
                    Linha {p.linha}: {antes}
                    {formato ? (
                      <>
                        {' '}
                        <code>{formato}</code>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p>
              Quem mantém o catálogo pode corrigir essas linhas no <a href={CATALOGO_NO_GITHUB}>CATALOGO.md</a>. Viu isso?{' '}
              <a href={NOVA_ISSUE}>Avise numa issue</a>.
            </p>
          </details>
        ) : null}
        <div id="lista-itens">
          {visiveis.map((t) => (
            <GrupoDeItens key={t.codigo} trilha={t} fixados={fixados} aoAlternarFixado={alternarFixado} />
          ))}
        </div>
      </section>
      <Ranking />
      <ComoParticipar />
    </>
  );
}
