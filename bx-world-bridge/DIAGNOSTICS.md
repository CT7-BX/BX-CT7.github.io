# Diagnóstico de startup do BX World Bridge 4.0.0 Candidate

## O que mudou entre os pacotes publicados

| Versão | Observação | Evidência no pacote de fontes publicado |
| --- | --- | --- |
| 0.6.0 | Última abertura bem-sucedida relatada no PS4 | Receptor clássico. Página embarcada menor. |
| 0.7.1 | Ponto intermediário para comparação | Mesmo startup Apollo. Receptor difere da 0.6.0 em strings de versão. A página embarcada cresceu. O arquivo de fontes traz diretórios de compilação SDL/curl ausentes na 0.6.0. |
| 3.5.0 | CE-34878-0 relatado pelo usuário | Mesmo startup Apollo. Acrescenta o módulo de blocos e a criação do diretório de transferências antes de abrir a rede. A página cresceu e a rota de blocos passou a aceitar até 16 MiB por alocação, durante um pedido de upload. |
| 3.5.1 | CI compilou, validou e publicou o PKG | Mesmo startup Apollo. Receptor da 0.6.0 com strings atualizadas e sem bx_transfer no código compilado. A página maior continua embarcada. |

Foram conferidos os quatro PKGs e respectivos arquivos de fontes pelos SHA-256 publicados na API de releases. `source/main.c` e o ZIP `assets/misc/appdata.zip` são idênticos nos quatro arquivos de fontes. A 0.7.4 introduziu a inicialização do diretório de transferência por blocos. A 3.3.0 introduziu o Turbo adaptativo. Alocações da rota de upload acontecem após uma requisição, portanto são candidatas para travamentos durante transferência, enquanto uma falha antes da tela de conexão exige investigar o loader, as bibliotecas e as chamadas de inicialização.

O log da execução 47955698043 registra cache hit para SDL2 e curl com chaves sem SHA de origem. Os arquivos de checkout de dependências relevantes são iguais nas fontes arquivadas, descontadas saídas geradas. Os arquivos de fontes excluem bibliotecas estáticas, o ELF e o toolchain, portanto não permitem reconstruir quais bytes dos caches entraram nos executáveis antigos. Os PKGs da 3.5.0 e 3.5.1 têm o mesmo tamanho e hashes distintos. A candidata fixa as revisões dos checkouts observadas no CI 3.5.1, recompila SDL/curl, reutiliza o mesmo appdata verificado e publica as revisões e hashes das entradas efetivas em `BUILD-INPUTS.txt`.

## Teste no PS4 sem apagar saves

1. Instale **Safe** ao lado do BX existente. Ele usa o identificador separado `BXWB00002`. Abra o ícone uma vez. O programa deve retornar ao menu sem tela própria. Ele testa a entrada do executável, a escrita do checkpoint e uma alocação de 8 KiB com leitura e escrita. Ele não inicializa SDL, áudio, rede, Apollo ou o banco de saves.
2. Com um gerenciador de arquivos que você já usa no console, copie **somente** `/data/bx-world/startup-safe.log` para um pendrive ou computador. Se o arquivo não existir, registre isso junto com o erro observado e a variante. Falhas antes de `main` e falhas de acesso a `/data` podem produzir o mesmo resultado. Em um segundo teste, copie os logs antes de reabrir, pois cada arquivo guarda o último checkpoint concluído da variante.
3. Teste a **Legacy** no mesmo console. Ela mantém o identificador `BXWB00001` e é instalada sobre a versão anterior do BX quando o instalador aceitar. Se o instalador pedir exclusão de dados, interrompa a instalação. Para o primeiro teste, não faça upload. Confira se a tela de conexão aparece, feche pelo botão OK e copie `/data/bx-world/startup-legacy.log` da mesma forma. Após uma falha, copie o log antes de reabrir a aplicação.
4. Com a inicialização aprovada, teste conexão, lista e leitura de um modelo. Use um mapa de teste para criar um **novo save**, confira o resultado no Minecraft e teste o backup e a restauração em outro mundo novo. Confira se o mundo original continua acessível. Repita após reiniciar o console.

Envie a variante, o código de erro e as duas linhas do arquivo, se existirem. Os checkpoints contêm somente a versão e o nome da etapa. Evite anexar logs do Apollo, prints da tela de pareamento ou arquivos do usuário. Não é preciso remover o Minecraft, os seus saves ou as pastas `backups`, `history`, `jobs` e `transfers`.

`safe_complete` indica que o teste mínimo chegou ao fim. Na Legacy, `receiver_ready` é gravado depois de iniciar o servidor e antes da caixa de diálogo. `receiver_server_stop` marca a chamada de encerramento do servidor e `legacy_complete` marca o fim da limpeza explícita, antes dos callbacks de saída. As demais etapas indicam o ponto imediatamente anterior à operação que estava prestes a iniciar.

## Editor opcional e compatibilidade

A Legacy serve o editor por padrão. Para testar o receptor sem servir o HTML, crie o arquivo vazio `/data/bx-world/no-web-ui` antes de abrir o BX. Remova apenas esse marcador para voltar a servir a página. A API autenticada de envio integral continua disponível nesse modo. O editor também pode ser aberto separadamente a partir de `BX-World-Bridge-editor.html` para trabalhar em arquivos locais. A integração com o console usa a página servida pelo BX na mesma origem.

A preparação local de mapas, add-ons, inventário e backups permanece no editor. O receptor mantém o envio integral clássico e não anuncia blocos, pausa ou Turbo. A candidata preserva as pastas interrompidas ao abrir e recusa reutilizar trabalhos existentes. Consulte o histórico antes de repetir um envio incerto. Revisão física no jogo ainda é necessária para confirmar os recursos dependentes do formato Bedrock.

## 4.1.2: teste dirigido pela evidência física

Logs da 4.1.1: Safe `safe_complete`; Legacy `receiver_ready`. A chamada MsgDialog foi removida do caminho de conexão bem-sucedida. O novo log usa `screen_enter`, `screen_font`, `screen_clear`, `screen_text`, `screen_present`, `screen_visible`, `screen_closed`, `screen_no_renderer` e `screen_render_error`. Envie apenas as duas linhas do log após falha. A tela usa CIRCULO para sair. Não apague mundos nem backups. O checkpoint `screen_visible` significa que SDL_RenderPresent retornou, não que o usuário necessariamente viu a tela. O teste host simula o renderizador; não prova compatibilidade física.

## 4.1.3: endurecimento após a primeira apresentação

O arquivo da 4.1.2 informa `screen_visible`. A próxima chamada era a leitura do controle, mas falhas assíncronas também são possíveis. Esta candidata desativa áudio e animações decorativas, verifica inicialização de serviços e controle, limita redesenho e registra `screen_pad_read`, `screen_pad_button`, `screen_delay`, `screen_cycle_complete` e `screen_running`. `screen_running` indica que três ciclos retornaram. `screen_pad_unavailable` pode significar controle desconectado; a tela continua funcionando. Nenhum IP ou código é gravado no log. A causa exata do travamento e a execução física seguem pendentes.

## 4.1.4 — Import diagnostics

The user confirmed startup and template read, but import closes the app before progress. Send `/data/bx-world/import.log` if the problem persists. It contains only the version and stage; no pairing key or paths to user saves. The absence of a new trace means the import handler did not reach its first checkpoint, or writing it failed. The current import engine remains; PS4 HTTP worker stack is explicitly sized. No claim of confirmed cause or physical validation.
