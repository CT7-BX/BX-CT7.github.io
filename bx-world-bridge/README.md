# BX World Bridge 0.8.1

Aplicativo PS4 experimental com página hospedada no próprio console para transferir mapas Bedrock entre celular e Minecraft CUSA00265. Incorpora componentes abertos do Apollo Save Tool em um pacote separado. Não exige Apollo instalado, Realms, exportação manual de saves ou computador durante o uso.

## Recursos implementados

- Importação de um ou vários mapas .mcworld/ZIP em fila sequencial.
- Modelo obtido diretamente de um mundo do usuário atual, com identificações estáveis após atualizar a lista.
- Comparação de versões Bedrock, validação ZIP/CRC32, manifesto e assinaturas de tabelas LevelDB. O servidor confere o cabeçalho de armazenamento e a referência ao manifesto.
- Criação de um save com nova identificação e capacidade calculada, preservando o mundo de referência.
- Progresso do recebimento, validação, preparação, criação, cópia, conferência e finalização.
- Leitura e comparação dos arquivos gravados antes dos metadados finais e da desmontagem.
- Registro persistente de operações. O mesmo identificador consulta o resultado existente, sem repetir a gravação.
- Recuperação do último envio e histórico das 32 operações mais recentes. Uma interrupção é marcada como interrompida, nunca como sucesso.
- Backup completo guardado no PS4 e download ZIP para o celular.
- Restauração de backup em outro mundo, com metadados obtidos novamente da instalação local.
- Exportação de backup para .mcworld, removendo sce_sys, para abrir no Minecraft do celular em versão compatível.
- Diagnóstico de conexão, versão do aplicativo, firmware informativo, etapa de falha e relatório JSON sem o código de conexão.
- Limpeza das pastas temporárias de transferências interrompidas na próxima abertura. Backups concluídos são preservados.
- Parada da fila após o mapa atual, sem interromper uma gravação já em andamento.

## Primeiro uso

1. Instale o PKG BX World Bridge no PS4 já desbloqueado.
2. Tenha um mundo salvo no Minecraft CUSA00265 e feche o jogo.
3. Abra o BX e mantenha a tela de conexão aberta.
4. Pelo celular na mesma rede, abra http://IP-DO-PS4:8087 e digite o código mostrado no console.
5. Escolha o modelo e os mapas, e importe a fila.
6. Após a confirmação, feche o BX no PS4 e abra o Minecraft para testar os novos mundos.

O pacote Minecraft 03.43 é o alvo informado pelo usuário. A ferramenta compara as versões Bedrock registradas nos mundos; não comprova o número de atualização do jogo só pelo save. O firmware mostrado é informativo e não promete compatibilidade com qualquer versão.

## Backup e recuperação

Selecione um mundo e use Criar backup do mundo. O ZIP completo fica em /data/bx-world/backups/. O link permite baixar outra cópia. O seletor permite restaurar em um mundo novo ou preparar um .mcworld para celular.

As importações têm identificadores aleatórios registrados em /data/bx-world/history/. O registro terminal é escrito antes de informar sucesso ao navegador. Na próxima abertura, operações sem confirmação terminal são marcadas como interrompidas. Consultar o mesmo identificador não executa outra importação.

A página lembra o último identificador durante a sessão do navegador. Se a conexão cair, reconecte e use Conferir último envio. A conveniência para reconhecer o mesmo arquivo usa CRC32, tamanho e modelo; não é uma assinatura de segurança. O controle de repetição do servidor usa o identificador de 128 bits da operação.

Se o resultado permanecer desconhecido, confira o jogo antes de iniciar outra transferência. Uma queda de energia pode deixar um novo save incompleto. O programa não apaga um save que não conseguiu desmontar com segurança. Arquivos temporários ficam em /data/bx-world/jobs/.

## Diagnóstico do modelo

Use Testar leitura do modelo antes de enviar um mapa. A busca no save montado encontra um único level.dat válido junto de db/CURRENT na raiz ou em subpastas; usa level.dat_old apenas como referência quando o atual não passa na validação estrutural. A busca tem limite de 12 níveis e 12.000 entradas, não segue links simbólicos e rejeita candidatos múltiplos ou falhas de acesso. O diagnóstico mostra contagens e, em caso de sucesso, caminho, tamanho e versão. A gravação em novo save mantém a pasta encontrada e sce_sys na raiz. Outros arquivos específicos de uma estrutura desconhecida não são reproduzidos; compatibilidade no jogo continua experimental. Erros distinguem montagem, level.dat, param.sfo, keystone, limite, leitura, criação ZIP, desmontagem e envio. Metadados são compactados com Deflate e limitados a 32 MiB; o save original não é editado pelo teste. Feche o Minecraft e tente um mundo novo se a montagem falhar.

## Limites e estado real

256 MiB por mapa/backup compactado, 512 MiB expandidos e 12.000 entradas por ZIP. O processamento no navegador ainda usa memória proporcional ao mapa; o envio usa Blob e o receptor grava em blocos. Limites experimentais, dependentes de memória, espaço disponível e restrições do save no PS4. Não aceita ZIP64, senha, links simbólicos, arquivos divididos ou compressão diferente de Store/Deflate. Caminhos extraídos no console são limitados a 180 bytes e profundidade de 32 diretórios.

Não faz downgrade, conversão Java/Legacy Console, download de packs externos ou remoção de proteção de Marketplace. A integridade dos arquivos não prova que todos os chunks, entidades, inventários e recursos experimentais serão interpretados pelo jogo.

Formatos, fluxo da página, caminhos/SFO e registro de operações têm testes automatizados com dados simulados e sanitizadores. Esses testes não executam APIs PS4. Execução real, criação/montagem de PFS, funcionamento no firmware do usuário e carregamento no Minecraft dependem de teste em console. Confirmação de gravação não comprova que o mundo abriu no jogo.

O servidor é destinado à rede local. Não abre portas do roteador, não processa mapas em um serviço público e não armazena credenciais PSN. O código de sessão muda a cada abertura. Após conectar, use Salvar este PS4 para guardar uma credencial aleatória por navegador (até oito por usuário do console). O pareamento persistente só é criado com o código atual; Esquecer revoga a credencial, e Revogar todos requer o código atual. O navegador guarda a credencial localmente por endereço; mudanças de IP exigem novo pareamento. HTTP não é criptografado: use somente rede e dispositivos de confiança.

## Testes e compilação

    python3 tests/test-fixtures.py
    node tests/test.js
    node tests/test_ui.cjs
    python3 scripts/test_native_helpers.py
    python3 scripts/test_state.py

Requer Node 24, Python 3 e Clang com AddressSanitizer/UBSan. As fixtures são sintéticas e não devem ser importadas no PS4.

A base Apollo está fixada no commit 83e9912b31fa06ad59cbc24dd17ba31e06cb406d. scripts/prepare.py incorpora HTML/JS, integra o adaptador e adapta a API HTTP para POST. O pacote tem identificação BXWB00001 e versão 00.81. A distribuição inclui hashes e fontes, inclusive os arquivos web na forma preferencial.

## Fontes e licença

GPL-3.0-or-later; os créditos e licenças da base e dependências são preservados.

- https://github.com/bucanero/apollo-ps4/tree/83e9912b31fa06ad59cbc24dd17ba31e06cb406d
- https://github.com/bucanero/dbglogger
- https://github.com/OpenOrbis/OpenOrbis-PS4-Toolchain
- https://github.com/BlameItOnKirby/minecraft-mcworld-to-ps4

Projeto independente, sem vínculo com Mojang, Microsoft ou Sony.

A suíte 0.6.0 inclui casos determinísticos adicionais de profundidade, links simbólicos, cabeçalhos truncados, múltiplos candidatos e estruturas aleatórias, além de reconexão com credencial revogada. Os testes de host não substituem o console.

Na versão 0.6.0, a consulta de atributos tenta lstat e, se indisponível, abre o arquivo sem seguir links simbólicos e verifica o descritor. A suíte força a alternativa em host (pareamento, busca de modelo e histórico). O diagnóstico inclui errno. A execução em PS4 continua pendente.

## Revisão 0.6.0

Verificar mapas sem importar testa o ZIP, CRC, cabeçalho NBT, versão, manifesto, tabelas e limites de caminhos de maneira independente do modelo PS4. Não grava mundos. Testar armazenamento cria e remove apenas um arquivo temporário próprio, verificando escrita, leitura, descritor, consulta de atributos e diretório. Falhas de resposta após envio são tratadas como resultado incerto, consultando o recibo em vez de reenviar. Diagnóstico distingue falha de preparação de metadados de falha de validação do mapa. Referências: https://github.com/orbis-ports/orbis-compat e https://minecraft.wiki/w/Bedrock_Edition_level_format . Não garante compatibilidade de chunks, nem substitui teste em console.

## 0.6.0 — diagnóstico de complementos

Analisa manifestos, UUIDs, versões, subpacks, dependências, scripts, shaders legados e faces ausentes de cubemap. O modo opcional de compatibilidade do céu retira referências ativas somente de shaders legados de recursos independentes, mantendo seus arquivos e os demais pacotes. Não modifica o original nem o LevelDB. Não converte GLSL para RenderDragon, não garante suporte de scripts ou pacotes de comportamento, e não baixa dependências ausentes. Referências: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/manifestreference/packmanifestdocument e https://minecraft.wiki/w/Shaders .

## Perfil de desempenho 0.6.0

Diagnóstico de cabeçalhos PNG, estimativa RGBA, maiores texturas, tamanho do banco e tabelas. Original preserva dados; equilibrado isola shaders de céu independentes e limita simulação existente a 6; desempenho isola também recursos independentes com PNG de 16 MiB RGBA ou mais e limita simulação a 4. Não modifica LevelDB, não redimensiona atlas, não apaga entidades, não converte shaders. Cada importação cria um novo save; restauração ignora perfis. Ajustes de simulação afetam alcance de fazendas. Não é patch de executável nem benchmark em PS4. Referência: https://learn.microsoft.com/en-us/minecraft/creator/documents/simulationrenderdistanceguide .

## 0.7.0 — diagnóstico local e editor de cópia

O painel analisa manifestos v2 de pacotes de recursos e comportamento em .mcpack e nos .mcpack internos de um .mcaddon, incluindo dependências entre os pacotes fornecidos. O relatório não garante compatibilidade com o jogo. Mundos incorporados e outros formatos de manifesto estão fora desse diagnóstico.

O editor renomeia um único mapa válido em uma nova cópia .mcworld sem compressão, limitada a 256 MiB. Preserva os bytes do banco e dos complementos e atualiza apenas LevelName e levelname.txt dentro da cópia. A verificação de estrutura pode apontar problemas na origem, mas não tenta consertar LevelDB.

## 0.8.0 — edição, recuperação e transferências

O editor prepara uma cópia .mcworld com prévia. Pode alterar campos NBT conhecidos quando já existem com o tipo esperado. Para complementos, aceita manifestos v2, detecta colisões de UUID e exige dependências ativas no mundo. Rejeita pacotes de script na instalação pelo editor. A recuperação pode copiar level.dat_old para um level.dat ausente ou ilegível. LevelDB permanece intacto.

As importações usam blocos de 1 MiB com confirmação de posição e registro de instalação separado. Reescolher o mesmo arquivo e modelo na mesma aba permite retomar um envio. A área parcial aceita uma operação por vez e é descartada ao reiniciar o receptor ou após 15 minutos de inatividade, na próxima consulta de transferência. Os backups usados pela restauração, exportação e duplicação são lidos em blocos com novas tentativas. Os limites de tamanho continuam válidos e a preparação do ZIP ainda usa a memória do navegador.

A fila pode guardar um backup do mundo de referência antes da importação. A duplicação faz backup e importa em um novo save. A consulta de atualização acessa a API pública do GitHub quando acionada.

## 0.8.1 — compatibilidade de abertura

A versão de diagnóstico volta ao transporte em arquivo único, carrega a lista de saves só ao conectar pelo navegador e faz as consultas iniciais em sequência. A tela do console verifica se há um endereço de rede. Os recursos de edição local permanecem disponíveis. Esta versão precisa ser validada no PS4 13.52 para confirmar o comportamento após o relato de CE-34878-0.
