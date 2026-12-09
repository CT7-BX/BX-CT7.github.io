# BX World Bridge 5.1.0 Alpha 1 Candidate

Correção 5.1.0 Alpha 1: buffers de importação alocados no heap, diagnóstico de montagem/cópia/verificação, teste do receptor corrigido e versão SFO conferida na CI. A arte de 160 × 160 continua como fonte provisória; a nitidez foi ajustada na ampliação. Teste físico pendente.

O motor atual de importação foi preservado. Diagnóstico separado em `/data/bx-world/import.log` e pilha explícita nas threads HTTP do PS4. Teste físico pendente.

Inicialização simplificada: sem áudio ou animações do Apollo, leitura do controle verificada, tela de conexão redesenhada em frequência reduzida e etapas detalhadas nos três primeiros quadros. Sem alteração nos mapas e backups.

A tela de conexão agora usa o renderizador SDL já inicializado, sem a caixa de diálogo do sistema. Pressione CIRCULO para encerrar. O diagnóstico físico da 4.1.1 parou em `receiver_ready`; ainda não comprova a causa do travamento.

O pré-lançamento inclui duas variantes para teste físico. **Safe** faz uma sondagem mínima de startup com ícone próprio. **Legacy** mantém o receptor clássico e o editor atualizado. Veja a [comparação, os checkpoints e a sequência de teste](DIAGNOSTICS.md).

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
- Preservação de backups e pastas temporárias de operações interrompidas ao abrir a candidata.
- Parada da fila após o mapa atual, sem interromper uma gravação já em andamento.

## Primeiro uso

1. Instale o PKG BX World Bridge no PS4 já desbloqueado.
2. Tenha um mundo salvo no Minecraft CUSA00265 e feche o jogo.
3. Abra o BX e mantenha a tela de conexão aberta.
4. Pelo celular na mesma rede, abra http://IP-DO-PS4:8087 e digite o código mostrado no console.
5. Escolha o modelo e os mapas, e importe a fila.
6. Após a confirmação, feche o BX no PS4 e abra o Minecraft para testar os novos mundos.

O pacote Minecraft 03.43 é o alvo informado pelo usuário. A ferramenta compara as versões Bedrock registradas nos mundos; não comprova o número de atualização do jogo só pelo save. O firmware mostrado é informativo e não promete compatibilidade com qualquer versão.

## Comparar o mundo com e sem packs

Em **Texturas e add-ons do mundo**, escolha **Manter packs existentes** ou **Remover todos os packs na cópia**. A opção vale para verificar mapas, preparar uma cópia .mcworld e importar na fila. Para um teste A/B, use o mesmo arquivo original e o perfil Original nas duas importações. Cada importação cria um save com nova identificação.

A remoção exclui os diretórios de packs incorporados e as listas e históricos de packs de recursos e comportamento do mundo. Os arquivos LevelDB são copiados. Ao abrir a cópia, o Minecraft pode descartar blocos, itens ou criaturas que dependam dos add-ons. Packs globais ativos no jogo são configurados no próprio Minecraft. A restauração comum preserva os packs do backup.

## Backup e recuperação

Selecione um mundo e use Criar backup do mundo. O ZIP completo fica em /data/bx-world/backups/. O link permite baixar outra cópia. O seletor permite restaurar em um mundo novo ou preparar um .mcworld para celular.

As importações têm identificadores aleatórios registrados em /data/bx-world/history/. O registro terminal é escrito antes de informar sucesso ao navegador. Na próxima abertura, operações sem confirmação terminal são marcadas como interrompidas. Consultar o mesmo identificador não executa outra importação.

A página lembra o último identificador durante a sessão do navegador. Se a conexão cair, reconecte e use Conferir último envio. A conveniência para reconhecer o mesmo arquivo usa CRC32, tamanho e modelo; não é uma assinatura de segurança. O controle de repetição do servidor usa o identificador de 128 bits da operação.

Se o resultado permanecer desconhecido, confira o jogo antes de iniciar outra transferência. Uma queda de energia pode deixar um novo save incompleto. O programa não apaga um save que não conseguiu desmontar com segurança. Arquivos temporários ficam em /data/bx-world/jobs/.

## Diagnóstico do modelo

Use Testar leitura do modelo antes de enviar um mapa. A busca no save montado encontra um único level.dat válido junto de db/CURRENT na raiz ou em subpastas; usa level.dat_old apenas como referência quando o atual não passa na validação estrutural. A busca tem limite de 12 níveis e 12.000 entradas, não segue links simbólicos e rejeita candidatos múltiplos ou falhas de acesso. O diagnóstico mostra contagens e, em caso de sucesso, caminho, tamanho e versão. A gravação em novo save mantém a pasta encontrada e sce_sys na raiz. Outros arquivos específicos de uma estrutura desconhecida não são reproduzidos; compatibilidade no jogo continua experimental. Erros distinguem montagem, level.dat, param.sfo, keystone, limite, leitura, criação ZIP, desmontagem e envio. Metadados são compactados com Deflate e limitados a 32 MiB; o save original não é editado pelo teste. Feche o Minecraft e tente um mundo novo se a montagem falhar.

## Limites e estado real

Até 1,5 GiB na entrada e 2 GiB descompactados no fluxo de mapas grandes, com até 12.000 entradas. Esse fluxo lê o ZIP por trechos e prepara uma cópia mantendo ou removendo packs. As funções avançadas do editor mantêm os limites de 256 MiB de entrada e 512 MiB expandidos. Para instalar, a cópia final precisa ter até 944 MiB descompactados, incluindo metadados. A reserva do save cabe no máximo de 32.768 blocos de 32 KiB do SDK. O receptor aceita até 948 MiB de ZIP para acomodar cabeçalhos. O processamento no navegador ainda usa memória proporcional ao mapa; o envio usa Blob e o receptor grava em blocos. Limites experimentais, dependentes de memória, espaço disponível e restrições do save no PS4. Não aceita ZIP64, senha, links simbólicos, arquivos divididos ou compressão diferente de Store/Deflate. Caminhos extraídos no console são limitados a 180 bytes e profundidade de 32 diretórios.

Não faz downgrade, conversão Java/Legacy Console, download de packs externos ou remoção de proteção de Marketplace. A integridade dos arquivos não prova que todos os chunks, entidades, inventários e recursos experimentais serão interpretados pelo jogo.

Formatos, fluxo da página, caminhos/SFO e registro de operações têm testes automatizados com dados simulados e sanitizadores. Esses testes não executam APIs PS4. Execução real, criação/montagem de PFS, funcionamento no firmware do usuário e carregamento no Minecraft dependem de teste em console. Confirmação de gravação não comprova que o mundo abriu no jogo.

O servidor é destinado à rede local. Não abre portas do roteador, não processa mapas em um serviço público e não armazena credenciais PSN. O código de sessão muda a cada abertura. Após conectar, use Salvar este PS4 para guardar uma credencial aleatória por navegador (até oito por usuário do console). O pareamento persistente só é criado com o código atual; Esquecer revoga a credencial, e Revogar todos requer o código atual. O navegador guarda a credencial localmente por endereço; mudanças de IP exigem novo pareamento. HTTP não é criptografado: use somente rede e dispositivos de confiança.

## Testes e compilação

    python3 tests/test-fixtures.py
    node tests/test.js
    node tests/test_ui.cjs
    python3 scripts/test_native_helpers.py
    python3 scripts/test_state.py
    python3 scripts/test_transfer.py
    python3 scripts/test_startup.py /caminho/do/dbglogger/include

Requer Node 24, Python 3 e Clang com AddressSanitizer/UBSan. As fixtures são sintéticas e não devem ser importadas no PS4.

A base Apollo está fixada no commit 83e9912b31fa06ad59cbc24dd17ba31e06cb406d. scripts/prepare.py incorpora HTML/JS, integra o adaptador e adapta a API HTTP para POST. O pacote Legacy tem identificação BXWB00001 e versão 04.11. Para o pacote Safe, limpe o build Legacy com `make clean` e execute `prepare.py APOLLO_CHECKOUT --safe` antes de compilar. O Safe usa BXWB00002. A distribuição inclui hashes e fontes, inclusive os arquivos web na forma preferencial.

## Fontes e licença

GPL-3.0-or-later; os créditos e licenças da base e dependências são preservados.

- https://github.com/bucanero/apollo-ps4/tree/83e9912b31fa06ad59cbc24dd17ba31e06cb406d
- https://github.com/bucanero/dbglogger
- https://github.com/OpenOrbis/OpenOrbis-PS4-Toolchain
- https://github.com/BlameItOnKirby/minecraft-mcworld-to-ps4

Projeto independente, sem vínculo com Mojang, Microsoft ou Sony.

A suíte 0.7.5 inclui casos determinísticos adicionais de profundidade, links simbólicos, cabeçalhos truncados, múltiplos candidatos e estruturas aleatórias, além de reconexão com credencial revogada. Os testes de host não substituem o console.

Na versão 0.7.5, a consulta de atributos tenta lstat e, se indisponível, abre o arquivo sem seguir links simbólicos e verifica o descritor. A suíte força a alternativa em host (pareamento, busca de modelo e histórico). O diagnóstico inclui errno. A execução em PS4 continua pendente.

## Revisão 0.7.5

Verificar mapas sem importar testa o ZIP, CRC, cabeçalho NBT, versão, manifesto, tabelas e limites de caminhos de maneira independente do modelo PS4. Não grava mundos. Testar armazenamento cria e remove apenas um arquivo temporário próprio, verificando escrita, leitura, descritor, consulta de atributos e diretório. Falhas de resposta após envio são tratadas como resultado incerto, consultando o recibo em vez de reenviar. Diagnóstico distingue falha de preparação de metadados de falha de validação do mapa. Referências: https://github.com/orbis-ports/orbis-compat e https://minecraft.wiki/w/Bedrock_Edition_level_format . Não garante compatibilidade de chunks, nem substitui teste em console.

## 0.7.5 — diagnóstico de complementos

Analisa manifestos, UUIDs, versões, subpacks, dependências, scripts, shaders legados e faces ausentes de cubemap. O modo opcional de compatibilidade do céu retira referências ativas somente de shaders legados de recursos independentes, mantendo seus arquivos e os demais pacotes. Não modifica o original nem o LevelDB. Não converte GLSL para RenderDragon, não garante suporte de scripts ou pacotes de comportamento, e não baixa dependências ausentes. Referências: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/manifestreference/packmanifestdocument e https://minecraft.wiki/w/Shaders .

## Perfil de desempenho 0.7.5

Diagnóstico de cabeçalhos PNG, estimativa RGBA, maiores texturas, tamanho do banco e tabelas. Original preserva dados; equilibrado isola shaders de céu independentes e limita simulação existente a 6; desempenho isola também recursos independentes com PNG de 16 MiB RGBA ou mais e limita simulação a 4. Não modifica LevelDB, não redimensiona atlas, não apaga entidades, não converte shaders. Cada importação cria um novo save; restauração ignora perfis. Ajustes de simulação afetam alcance de fazendas. Não é patch de executável nem benchmark em PS4. Referência: https://learn.microsoft.com/en-us/minecraft/creator/documents/simulationrenderdistanceguide .

## 0.7.5 — classic continuation from 0.6.0

Prepare independent .mcworld copies: optional name, existing integer difficulty/game mode/spawn fields, manifest-checked .mcpack/.mcaddon/ZIP attachment with UUID/dependency checks; script packs rejected. Explicit fallback to valid level.dat_old only when primary NBT is invalid (may restore old settings). Count particle/animation definitions and repeated texture paths as diagnostics, not FPS measurements. Upload shows average rate. Existing backup/export/restore and job receipts retained. No chunk repair, inventory edits, code patch, texture resizing, range-resumable transport or console verification claimed. References: https://minecraft.wiki/w/Bedrock_Edition_level_format and https://learn.microsoft.com/en-us/minecraft/creator/reference/content/manifestreference/packmanifestdocument.

## 0.7.5 Classic

Adds read-only LevelDB footer and masked CRC32C checks of the two index blocks; failures are reported as suspect/non-verifiable, not repaired or automatically rejected. Adds standalone proportional nearest-neighbor PNG export (not atlas-safe, no automatic pack modification) and on-demand public release lookup. No inventory writer, byte-range resume, game binary patch, automatic installation or full chunk recovery. Sources: https://github.com/google/leveldb/blob/main/doc/table_format.md ; https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/imageSmoothingEnabled ; https://docs.github.com/en/rest/releases/releases .

## 0.7.5 Classic

Comparative performance diagnostics: rank independently isolatable resource packs, generate an optional new .mcworld with one active reference removed, preserve LevelDB and pack files. Unknown manifests and declared dependencies block isolation. No measured FPS gain or game patch. Compare identical routes and settings.

## 0.7.5 Classic — Transfer Engine (experimental)

4 MiB sequential blocks, CRC32 per block, confirmed offset journal synchronized on PS4, one private staging slot per local user, retries with backoff and status reconciliation. Archive fingerprint uses CRC32 and length (not cryptographic authentication). Installation begins only after the final block, with the existing durable save receipt. Reselect identical source, model and profile to resume; discard only the staging slot when starting a different transfer. Legacy upload remains available. No larger input limits or FPS/throughput measurements; physical console and network-drop testing pending. The staging folder survives app restarts but an interrupted installation is not automatically repeated.

## 0.7.5 Classic

Only query confirmed offset when starting or recovering from a failed request. Use acknowledgement offsets during healthy transfers. Measure current-session acknowledged throughput and estimate remaining upload time. Remove redundant model metadata from chunk uploads (native creates its own). Preserve unresolved chunk context across browser restarts and prevent accidentally starting a different map. The chunk archive identity changed since 0.7.4; finish or explicitly discard older incomplete staging before upgrading. No measured PS4 throughput yet.

## 0.9.0 Classic — Unified Update

Native whole-archive CRC32 verification before creating the save; authenticated staging lookup and exact archive matching for resume from another browser; eight bounded retries; offline optimization profiles; conservative activation of independent resource packs; embedded texture-reference diagnostics; six existing NBT game rules; improved metadata recovery and download URL cleanup. No physical console or measured FPS/throughput verification. No automatic chunk repair, player inventory rewriting, game binary patch, larger archive limits or guaranteed support for scripted add-ons. CRC32 is accidental-corruption detection, not cryptographic authentication. Sources: https://minecraft.wiki/w/Bedrock_Edition_level_format ; https://github.com/Mojang/bedrock-schemas/blob/main/schemas/rp/textures/terrain_texture.schema.json .

## 1.0.0 Classic — Ultimate (experimental)

Experimental 320 MiB input/backup cap with unchanged 512 MiB expanded cap; cooperative pause between acknowledged blocks, confirmed network metrics, legacy fallback. Installed world search, safe duplication with backup, optional pre-import donor backup, backup size overview, temporary add-on library, independent resource-pack order editor, read-only recovery report. GitHub release lookup CSP fixed. Not measured on PS4; no claim of free space checking, turbo throughput, actual chunk repair, inventory writes, scripted add-on compatibility, or support for other CUSAs. No automatic installation.

## 2.0.0 Classic — Next Generation (experimental)

Optional compact resumable upload reuses validated Deflate bytes of unchanged source entries, avoiding recompression and preserving bytes after extraction. Existing 4 MiB protocol and legacy fallback remain. Read-only exact texture duplicate and high-resolution audit, bounded HTTP latency checks, recovery of missing level.dat from valid level.dat_old, and optional browser SHA-256 for sources up to 64 MiB when WebCrypto is available. No server SHA-256, measured throughput, larger limits, automatic texture mutation, chunk/player repair or conversion claims. All 61 selected roadmap items remain tracked; only features documented here are delivered.

## 2.1.0 Classic — Advanced World Editor (experimental)

Bounded read-only SST parser with CRC32C and compression IDs 0/2/4, candidate player and actor NBT inspection, dimension-separated subchunk coverage grid. Independent NBT record export edits existing experience, position, item count and enchantment-level fields with no database mutation. Scans table files only: MANIFEST/WAL reconciliation is not implemented, so observed records may be stale, missing or obsolete. This is not an in-world inventory editor or terrain renderer. Construction transfer and safe LevelDB writer remain pending. Format references: https://github.com/google/leveldb/blob/main/doc/table_format.md ; https://minecraft.wiki/w/Bedrock_Edition_level_format ; https://minecraft.wiki/w/Bedrock_Edition_level_format/Entity_format .

## 3.0.0 Classic — Ultimate Studio (experimental)

Strict CURRENT/MANIFEST and WAL reconciliation for supported classic LevelDB formats; bounded active-table scan, experimental local-player writeback in a new MCWORLD via a single existing active WAL, full re-read before output. Refuses unknown comparator/extensions, missing tables, invalid CRC, unsupported compression, inconsistent sequence, multiple logs and oversized scans. The original is never mutated. Existing item counts, enchantment levels, XP and position only. Coverage map center and radius, light/dark mode. Physical PS4 compatibility and Minecraft recovery are untested. Terrain rendering, general item insertion/removal, construction transfer, arbitrary LevelDB repair, adaptive blocks, streaming GB maps, addon editing and automatic PKG updates remain pending.

## 3.1.0 Classic — Inventory & Stability

Experimental preview and structural operations on recognized Inventory/EnderChestInventory lists: remove, move/swap, clone simple vanilla items into an absent slot. Existing integer tag.Damage field editing, including zero for repair. Duplicate/invalid slots and unknown item layouts rejected; advanced items are not cloned. The original is retained, and 3.0.0 strict WAL writeback/re-read still applies. Tests use synthetic NBT; no physical PS4 validation. References: https://minecraft.wiki/w/Bedrock_Edition_level_format/Item_format and https://wiki.bedrock.dev/nbt/nbt-in-depth .

## 3.2.0 Classic — Inventory Expansion (experimental)

Searchable initial catalogue of 53 simple vanilla stackable identifiers; add recognized items to absent free slots; copy only recognized plain items between same-version worlds with a reconciled local-player record. No replacement or removal of donor items; reject insufficient space and unknown item types. Original source remains intact. Count limits enforced per supported item. Current official registry reference: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/vanillalistingsreference/items?view=minecraft-bedrock-stable . This is not a complete version-specific registry. PS4 validation pending. Terrain rendering, structure transfer, adaptive turbo, automatic texture resizing and larger streaming worlds remain pending.

## 3.3.0 Classic — Transfer Turbo (experimental)

Optional adaptive 4/8/16 MiB upload blocks; size halves on a failure, increases after three acknowledged blocks; fixed 4 MiB and legacy modes preserved. Browser input/backup cap 384 MiB; expanded cap unchanged at 512 MiB. Existing journal remains aligned to 4 MiB; finish any pending Turbo transfers before downgrading. Saved structures can be exported as MCSTRUCTURE when recognized in reconciled LevelDB records. The external Microsoft item listing is informational, not a full local insertable registry. No automatic terrain rendering, arbitrary construction transfer or automatic texture rewriting. Physical PS4 test, RAM and speed measurements pending.

## 3.4.0 Classic — Performance & Compatibility (experimental)

Conservative automatic optimization on independent simple item-only resource packs, optional 2x PNG resampling via browser canvas, bounded to 24 eligible images. Skip unknown assets, active overrides, animated PNGs, large files and cases without verified dimensions/file-size reduction. Compare estimated texture memory and simulation settings on re-read copies, proposed Fat/Slim/Pro profiles, region/actor observations from existing scans, larger curated item catalogue, existing recognized health/hunger attributes, dashboard and session error log, import preflight guidance. Physical PS4 validation pending. No automatic repair of ambiguous texture references, terrain rendering, structure import, incremental backup, persistent addon library, full streaming or GB size claim. Existing 384 MiB/512 MiB limits retained.

## 3.5.0 Classic — Integration Studio (experimental)

Persistent opt-in add-on library in IndexedDB; conservative independent resource pack version upgrades; unique case-only item texture reference correction; import verified simple MCSTRUCTURE templates via the existing strict single-WAL copy mechanism (no placement, no arbitrary terrain transfer); local differential backup with exact base length/CRC and changed-file comparison; sequential ZIP repack for player and structure copies, avoiding retention of all decoded entries; persistent bounded error history. Source input and verification still load archive buffers. No measured RAM or FPS improvement; 384/512 MiB limits unchanged. No native free-space measurement because the OpenOrbis statvfs implementation is not reliable without console testing. No terrain renderer. Physical PS4 validation pending. Structure format: https://wiki.bedrock.dev/nbt/mcstructure.html .

## Desenvolvimento: Live World Editor

Na branch de desenvolvimento, o mundo instalado selecionado é lido por snapshot protegido (backup nativo existente), sem seleção manual de um arquivo. As ferramentas de regras, jogadores, inventário, análise e estruturas usam esse snapshot. A gravação explícita de uma cópia preparada usa um novo save; o original não é sobrescrito. Limites do backup e do navegador continuam aplicáveis. Edição in-place e teste físico permanecem pendentes. Nenhum PKG é produzido pela branch de desenvolvimento.

## 5.0.0 Candidate — Native Performance Update

Nova identidade visual, navegação central e tela de conexão estática leve. Reúne as alterações de desenvolvimento descritas em ROADMAP.md. Não significa que todos os 31 itens estejam implementados. Consulte VALIDATION.json e as notas de versão; teste físico pendente.
