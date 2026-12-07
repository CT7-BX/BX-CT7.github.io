# BX World Bridge 0.2 — aplicativo PS4 independente

Aplicativo experimental para importar mapas Bedrock do celular para Minecraft PS4 CUSA00265. Alvo informado pelo usuário: atualização 03.43. A versão de conteúdo é comparada com a registrada em um mundo da instalação local, não deduzida do número da atualização PS4.

## Funcionamento

1. Instale o PKG BX World Bridge no PS4 já desbloqueado. Não exige que o aplicativo Apollo esteja instalado: o pacote incorpora sua base aberta de gerenciamento de saves.
2. Tenha pelo menos um mundo salvo no Minecraft CUSA00265 e feche o jogo.
3. Abra BX World Bridge. Ele apresenta o IP local, porta 8087 e código de conexão. Mantenha essa tela aberta.
4. No celular na mesma rede, abra o endereço exibido, informe o código e selecione o mapa `.mcworld`.
5. A página lê os metadados de referência diretamente do console, confere versões e integridade, e envia um ZIP local para o PS4.
6. O aplicativo cria uma NOVA identidade de save, dimensiona seu contêiner, copia os arquivos, atualiza os metadados e desmonta o save. O mundo de referência não é substituído.
7. Depois da confirmação, feche o aplicativo no console e teste o mapa no Minecraft.

Sem Realms, computador durante o uso, exportação manual de saves ou FTP do navegador. A página fica hospedada no próprio PS4 e usa HTTP na rede local. O aplicativo precisa estar aberto para montar os saves e receber os arquivos.

## Estado real

- Interface web, validação Bedrock/ZIP e integração nativa implementadas.
- A compilação deve produzir um PKG experimental e validar sua estrutura.
- Instalação, acesso ao gerador aleatório, criação de PFS, montagem/desmontagem e carregamento do mapa ainda exigem teste em um PS4 real, incluindo o firmware usado pelo usuário. Compilação bem-sucedida não comprova essas etapas.
- A confirmação da API informa que o código de gravação terminou. Somente abrir o mundo no jogo confirma que o mapa é jogável.

## Limites

64 MiB por mapa compactado, 128 MiB de conteúdo expandido, 12.000 arquivos por ZIP. Não faz downgrade, conversão Java, conversão da antiga Legacy Console Edition ou instalação de conteúdo protegido do Marketplace. Packs externos ao mapa não são baixados. As verificações não validam todos os chunks e entidades.

Pelo menos um mundo Bedrock CUSA00265 no usuário atual é necessário como referência. Se o console não puder montar esse save, o programa interrompe a operação. Não usa offsets de firmware inventados nem escreve diretamente por FTP nos contêineres criptografados.

Os trabalhos temporários ficam em `/data/bx-world/jobs/` e são removidos após cada solicitação. Uma queda de energia pode deixar arquivos temporários ou um novo save incompleto. Os saves existentes não são selecionados como destino. Nenhuma porta deve ser exposta na Internet; a conexão foi projetada para a mesma rede local. O código muda a cada abertura do aplicativo.

## Compilação

O workflow `scripts/build-workflow.yml` usa o processo de compilação do projeto Apollo, com o código de origem fixado no commit `83e9912b31fa06ad59cbc24dd17ba31e06cb406d`. Ele faz checkout dos componentes necessários, executa `scripts/prepare.py` sobre o checkout Apollo e compila um PKG separado:

    IV0000-BXWB00001_00-BXWORLDBRIDGE001.pkg

O overlay incorpora o HTML e o núcleo JS no executável, abre o servidor após a inicialização do Apollo e adapta as chamadas do servidor web para a API POST atual do dbglogger. O conteúdo original do Apollo, incluindo créditos e licença, é preservado. O aplicativo usa sua própria identificação e pasta de dados.

## Fontes e licença

Este projeto deriva de Apollo Save Tool e é distribuído sob GPL-3.0-or-later. Os créditos da base e as licenças das dependências devem acompanhar as distribuições. A compilação preserva o código-fonte correspondente em um artefato separado.

- Apollo: https://github.com/bucanero/apollo-ps4/tree/83e9912b31fa06ad59cbc24dd17ba31e06cb406d
- dbglogger e servidor HTTP: https://github.com/bucanero/dbglogger
- OpenOrbis: https://github.com/OpenOrbis/OpenOrbis-PS4-Toolchain
- Referência do formato Bedrock PS4: https://github.com/BlameItOnKirby/minecraft-mcworld-to-ps4

Projeto independente, sem vínculo com Mojang, Microsoft ou Sony.
