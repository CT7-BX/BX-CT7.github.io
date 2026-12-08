# BX World Bridge — roadmap da próxima atualização

**Política:** manter a arquitetura atual, proteger saves, testar cada módulo e não publicar PKG na branch de desenvolvimento. A gravação in-place só será habilitada com backup verificável, verificação de origem, edição transacional e recuperação. A falha física CE-34878-0 da importação permanece em investigação.

| Funcionalidade | Estado inicial |
| --- | --- |
| Editor de mundos instalados | Snapshot protegido e integração com ferramentas existentes; sobrescrita ainda não habilitada |
| Duplicação diretamente no console | Duplicação com ida e volta pelo navegador já existe; execução nativa pendente |
| Conversão entre versões compatíveis | Pendente; não alterar número de versão sem migração comprovada |
| Transferência entre perfis locais | Pendente; verificar autorização e compatibilidade |
| Gerenciar Nether, End e Overworld | Visualização de dimensões observadas existe; gerenciamento pendente |
| Transferir construções | Exportação/importação de estruturas reconhecidas em cópias existe; transferência de regiões pendente |
| Terreno 2D | Cobertura de chunks existente; blocos e terreno real pendentes |
| Editor de baús | Pendente |
| Editor de aldeões e trocas | Pendente |
| Editor de spawners | Pendente |
| Biblioteca de construções | Pendente |
| Regras do mundo | Editor de cópias existente; snapshot integrado |
| Otimização automática | Otimização experimental em cópias existente |
| Regiões com lag | Contagem de chunks e entidades existente; medição real de lag pendente |
| Excesso de entidades | Análise existente; sem exclusão automática |
| Chunks problemáticos | Análise parcial existente; validação profunda pendente |
| Perfis Fat/Slim/Pro | Perfis conservadores existentes; medir console |
| Reparação de mundos | Recuperação de level.dat_old e diagnóstico existentes; reparo de DB pendente |
| Backups incrementais automáticos | Diferencial local existe; automação nativa pendente |
| Desfazer alterações | Pendente; journal e snapshots |
| Integridade LevelDB | Validação parcial/reconciliação existente |
| Simular alterações | Prévia de jogador existente; ampliar |
| Espaço livre | Pendente; medir volume de destino |
| Retomar transferências | Cliente e helpers experimentais existentes; integração nativa pendente |
| Velocidade adaptável | Cliente Turbo experimental existente; integração nativa pendente |
| Integridade de transferências | Verificação de cópia existente; hash de transporte pendente |
| Reconexão automática | Pareamento/reconexão existentes; ampliar recuperação |
| Fila de importações | Fila existente; teste físico pendente |
| Assistente de diagnóstico | Regras locais e relatório existentes; unificar logs |
| Recomendar otimizações | Recomendações existentes; ampliar |
| Incompatibilidades de add-ons | Auditoria existente; ampliar |
| Sugestões para importação | Assistente existente; adicionar diagnóstico nativo |

Próximos marcos: reproduzir requisição HTTP e corrigir falha; transferências em blocos nativas; transações de edição com backup; editores de registros reconhecidos; desempenho e recuperação. Nenhuma função experimental é apresentada como comprovada no PS4.

### Performance — próxima etapa
Perfil isolado de simulação até 4 chunks sem alterar pacotes por padrão no Performance Studio; permite comparação A/B. Diagnóstico de concentração de atores por chunk e dimensão, com coordenadas e tipos. A cópia otimizada pode ser selecionada para gravação em novo mundo. Nenhuma remoção automática de entidades/chunks; FPS não medido. Testes físicos pendentes.

### Native Compatibility Engine
Comparação de campos conhecidos de level.dat e índices de arquivos entre original e cópia do PS4 ou referência fornecida pelo usuário; verificação CRC32 de db/ no fluxo padrão de importação, sem reescrever banco nem copiar configurações arbitrárias do modelo. Modo grande continua com verificação no receptor. A comparação requer amostras equivalentes; não replica o Realms, não certifica origem ou compatibilidade lógica e não mede FPS.

### Estabilidade — consolidação
Validação de nomes ZIP por ordenação O(n log n), sem busca quadrática; proteção contra caminhos truncados e leitura de caminho não inicializado na instalação; reaproveitamento da compressão original já validada também no envio integral. Testes de regressão de nomes ZIP e integridade de payload. Não altera os dados do mundo nem comprova correção do CE-34878-0 ou FPS.
