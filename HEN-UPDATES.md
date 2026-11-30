# Revisão de HENs — 30/11/2026

O pacote de atualização usa arquivos fixados do WebKitty no commit
`bb5b65b8b7935f91a61516f06dbddb9f07674cd6`.
nexHEN e os dois carregadores ELF vêm do mesmo conjunto atualizado no commit
`554cacbd1a24883531952cbdc5deb6d95100b09f`.
As identidades Git de todos os arquivos antigos e novos são conferidas antes de qualquer substituição.

| Componente | Resultado |
| --- | --- |
| GoldHEN | Padrão v2.4b18.14 mantido; fallback .13 atualizado; preferências inválidas normalizadas |
| PS4HEN | Binário de 501152 bytes atualizado; opção disponível no perfil reconhecido 13.52 |
| nexHEN | ELF atualizado em conjunto com elfldr.bin e elfldr.elf |
| PhantomHEN | Fontes oficiais já fixadas na revisão consultada; três opções e binários existentes preservados |
| DeadHEN | Continua pendente: nenhum payload compilado disponível no arquivo inspecionado |

A versão de PS4HEN tem SHA-256
`44af7f94709355bc5c7b9cef78e83d83583d04be6b151d5f4eec683d4163fffb`,
igual ao asset hen.bin da pre-release-main-184 do Scene-Collective/ps4-hen.

A seleção usa uma única política de compatibilidade e interrompe o carregamento quando não há HEN compatível. Alterar a preferência do GoldHEN preserva outro HEN selecionado ou um payload personalizado. O cache inclui o inventário hen-updates.json.

A atualização não adiciona novos firmwares à lista reconhecida pelo host. Os caminhos dedicados 4.55, 4.74 e 14.02 foram preservados. As cadeias de kernel e o visual permanecem como na base anterior. Testes automatizados de construção e seleção não equivalem a validação física em um PS4.
