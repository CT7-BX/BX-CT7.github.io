# BX AI

Primeira versão experimental da BX AI, publicada como página estática em GitHub Pages.

## Objetivo

Assistente técnico gratuito para apoiar o desenvolvimento dos projetos BX, com processamento local no navegador quando o dispositivo oferece WebGPU.

## Como abrir

Depois que o GitHub Pages publicar a alteração:

- https://ct7-bx.github.io/BX-CT7.github.io/BX-AI/

## Como funciona

- Interface estática: HTML, CSS e JavaScript.
- Inferência local: WebLLM com o modelo Llama 3.2 1B Instruct quantizado.
- A primeira inicialização baixa os arquivos do modelo; isso pode consumir bastante tráfego e armazenamento.
- As mensagens do chat são processadas localmente pelo modelo.
- O leitor de repositórios usa a API pública do GitHub em modo somente leitura.

## Limitações importantes

- Gratuito não significa ilimitado: o modelo usa recursos do próprio dispositivo.
- É necessário navegador compatível com WebGPU, memória suficiente e conexão para baixar o modelo na primeira execução.
- Alguns celulares e o navegador do PS4 podem não oferecer WebGPU. Nesses casos, a interface abre, mas a inferência local não funciona.
- Esta versão não faz commits, não altera repositórios e não possui agente autônomo. Isso exige uma camada segura de autenticação e permissões, que será planejada separadamente.
- Não inserir tokens, senhas ou chaves privadas no código público.

## Próximas etapas

1. Testar carregamento do modelo em navegadores compatíveis.
2. Melhorar o histórico de conversa e tratamento de falhas.
3. Criar leitura de arquivos públicos selecionados para análise.
4. Projetar integração segura para propor alterações por Pull Request, sem expor credenciais.

## Custo

O projeto não exige chave de API paga nem servidor próprio para a inferência local. O usuário fornece o hardware e a conexão para baixar o modelo.
