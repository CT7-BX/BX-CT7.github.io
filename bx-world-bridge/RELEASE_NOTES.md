Aplicativo PS4 experimental para receber mapas Bedrock do celular por uma página servida pelo próprio console, sem Realms, computador durante a transferência ou Apollo instalado separadamente.

**Alvo:** Minecraft CUSA00265; atualização 03.43 informada pelo usuário. A página compara a versão Bedrock do mapa com a registrada em um mundo local do jogo.

1. Tenha um mundo salvo no Minecraft e feche o jogo.
2. Instale e abra o PKG BX World Bridge.
3. No celular na mesma rede, abra o endereço mostrado no PS4, digite o código e selecione o mapa `.mcworld`.
4. Aguarde a confirmação, feche o aplicativo no PS4 e teste o novo mundo no Minecraft.

A importação cria uma nova identidade de save e dimensiona seu contêiner. O mundo usado como referência não é substituído. Limite de 64 MiB no mapa compactado e 128 MiB expandidos. Não faz downgrade nem conversão de mundos Java/Legacy Console.

**Verificado:** compilação nativa, 27 verificações de empacotamento Bedrock/ZIP, 171 verificações dos helpers nativos com sanitizadores e validação da estrutura, hashes e assinaturas do PKG. Outros 17 testes locais conferem o fluxo da página e seus erros de rede.

**Pendente:** execução no PS4, montagem/criação real de PFS e carregamento do mundo no Minecraft. Um PKG estruturalmente válido não comprova funcionamento no console. Esta publicação é experimental.

Baseado em Apollo Save Tool, sob GPL-3.0-or-later. Os créditos e a licença da base são preservados. O arquivo de fontes contém o checkout Apollo com o adaptador e seus componentes. O código web preferencial e os scripts de geração estão em `bx-world-bridge/` no código-fonte da tag, disponível pelo link de source code desta publicação.
