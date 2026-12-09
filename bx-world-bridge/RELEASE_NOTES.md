## BX World Bridge 5.0.3 Candidate — Mundo ativo

Um painel global de fonte compartilhada, um seletor instalado, seleção local imediata, navegação reduzida a seis áreas, ferramentas avançadas recolhidas, envio direto da última cópia local preparada, validação da referência e controles de transferência conforme o suporte do receptor. Não sobrescreve saves. Edições independentes partem da fonte selecionada. Teste físico pendente.

## BX World Bridge 5.0.2 Candidate — Editor workspace

Interface por áreas, seletor independente de mundo instalado, abertura de snapshot protegido e gravação de uma cópia sem depender do filtro de importação. Ajustes de estruturas/packs podem preparar uma cópia para envio. Cada edição parte da fonte original; não há edição direta do save. Corrige sintaxe do preparo 5.0.1. Teste físico pendente.

## BX World Bridge 5.0.1 Candidate — Import stability hotfix

Corrige a compilação dos testes de recepção, reduz a pressão na pilha de importação com buffers alocados no heap, acrescenta checkpoints de gravação e verifica APP_VER/VERSION no SFO. Publicação separada da 5.0.0, sem substituir o pacote anterior. Ajuste leve de nitidez do ícone ampliado; a fonte de 160 × 160 ainda limita a resolução. Causa do fechamento e estabilidade no console ainda não comprovadas. Faça backup e teste com um mundo pequeno.

## BX World Bridge 5.0.0 Candidate — Native Performance Update

Consolida as melhorias da branch next: editor de snapshots de mundos existentes, cópia editada em novo save, comparação de metadados e arquivos com mundos de referência, verificação CRC32 do LevelDB, perfil de simulação sem alterar packs, diagnóstico por chunk, reaproveitamento de compressão, tratamento de falhas nativas e nova identidade visual BX.

A interface web recebe a central de navegação; a tela do PS4 é uma abertura estática leve com conexão local. O ícone do PKG é derivado da opção 4 aprovada e redimensionado ao tamanho do pacote. Sem animação pesada. O editor completo continua no navegador.

Candidata experimental: ainda não prova a solução do CE-34878-0 ou ganhos de FPS no console. Edição direta sobre save original, resumable upload nativo, reparo completo do LevelDB e outras funções do roadmap permanecem pendentes. O mundo original é preservado. Teste no console com Minecraft fechado.

## BX World Bridge 4.1.4 Candidate — Import hardening

Retains 4.1.3 startup and current import engine. PS4 HTTP threads use an explicit checked 512 KiB stack, validates POST size before a new receipt, guards null ZIP entry names, and records the last import step independently in `/data/bx-world/import.log`. Existing saves and receipts preserved. Exact crash cause and physical validation remain pending.

## BX World Bridge 4.1.3 Candidate — Startup hardening

The 4.1.2 physical log stopped at `screen_visible`. This update disables unrelated Apollo background music/audio startup and decorative animations, checks system and pad initialization, reduces connection redraw to approximately 10 Hz, handles controller read failure without using stale button state, records stages across the first three frame cycles, and replaces receiver startup error dialogs with diagnostic checkpoints. Network address retrieval is checked. Save import, editor and backup logic are retained. Physical validation is pending; the exact crash cause is not proven.

## BX World Bridge 4.1.2 Candidate — Connection screen recovery

Physical 4.1.1 logs showed `safe_complete` and `receiver_ready`. This build removes the system message dialog from the successful connection path and displays the IP and pairing code through the existing SDL renderer instead. Circle closes the receiver. First-frame checkpoints isolate font setup, clear, text rendering and presentation; no IP or key is written to diagnostic logs. The original cause is not yet proven. No changes to world import or saves. Physical test pending.

## BX World Bridge 4.1.1 Candidate

Use **Conectar ao PS4 salvo** no mesmo navegador e endereço para entrar sem digitar o código. Se o pareamento foi revogado, entre com o código atual e escolha **Atualizar pareamento salvo**. A reconexão automática continua disponível.

Esta candidata preserva os limites de mapas da 4.1.0. Teste físico pendente.
