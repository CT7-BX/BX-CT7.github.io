## BX World Bridge 4.1.2 Candidate — Connection screen recovery

Physical 4.1.1 logs showed `safe_complete` and `receiver_ready`. This build removes the system message dialog from the successful connection path and displays the IP and pairing code through the existing SDL renderer instead. Circle closes the receiver. First-frame checkpoints isolate font setup, clear, text rendering and presentation; no IP or key is written to diagnostic logs. The original cause is not yet proven. No changes to world import or saves. Physical test pending.

## BX World Bridge 4.1.1 Candidate

Use **Conectar ao PS4 salvo** no mesmo navegador e endereço para entrar sem digitar o código. Se o pareamento foi revogado, entre com o código atual e escolha **Atualizar pareamento salvo**. A reconexão automática continua disponível.

Esta candidata preserva os limites de mapas da 4.1.0. Teste físico pendente.
