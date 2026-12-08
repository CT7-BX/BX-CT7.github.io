## BX World Bridge 4.0.0 Candidate

Pré-lançamento para investigar o erro CE-34878-0. Os testes de compilação, formato e host não substituem a validação em PS4 físico.

- **Safe** usa um ícone separado e retorna ao menu após um teste mínimo do executável, da memória e da escrita do log. O último checkpoint fica em `/data/bx-world/startup-safe.log`.
- **Legacy** mantém o receptor de envio integral da recuperação 3.5.1 e o editor web atualizado. O último checkpoint fica em `/data/bx-world/startup-legacy.log`.
- **Editor local** abre separadamente para preparar mapas, add-ons, inventário e backups. A conexão com o PS4 usa a página servida pela variante Legacy.
- Envio por blocos e Turbo permanecem desativados. A abertura preserva backups e trabalhos interrompidos.

Copie apenas o arquivo de checkpoint com seu gerenciador de arquivos e registre o código de erro antes de abrir outra vez. Preserve os saves e os dados existentes. Consulte o arquivo `DIAGNOSTICS.md` no pacote de fontes para a sequência completa de testes e a comparação dos builds.
