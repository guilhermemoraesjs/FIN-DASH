# FIN-DASH

Gestão financeira do Gui e da Tati: entradas, saídas, cartões, planejamento, relatórios e metas.

## Colocar no ar (uma vez)

No [console do Firebase](https://console.firebase.google.com/project/fin-dash-fc0a8), nesta ordem:

1. **Authentication › Sign-in method**: ative **Google**.
2. **Authentication › Settings › Authorized domains**: adicione o endereço do site na Vercel.
3. **Firestore › Dados**: crie a coleção `members` com dois documentos. O ID de cada um é o e-mail do Google, em minúsculas, e o campo `person` (string) é `gui` ou `tati`.
4. **Firestore › Regras**: cole o conteúdo de `firestore.rules` e publique.

Publicar as regras fecha o banco para quem não está em `members`. A versão antiga do site deixa de funcionar nesse momento, e o documento dela (`findash/dados_compartilhados`) fica guardado, sem uso.

Não coloque os e-mails no repositório: ele é público.

## Regras do sistema

- **Dinheiro** é sempre um inteiro em centavos.
- **Cartão**: a compra pesa no mês em que a fatura vence. Pagar a fatura só dá baixa e nunca vira outra despesa. Compra no dia do fechamento vai para a fatura seguinte.
- **Meses são independentes**: nenhum saldo passa para o mês seguinte. Contas atrasadas aparecem como aviso, fora da soma.
- **Repetições e parcelas** são uma regra só (`series`) e cada mês é calculado a partir dela. Só vira documento próprio (`entries`) o mês que foi pago, editado ou removido. "Este e os próximos" cria uma revisão e não altera o que já foi pago.
- **Trocar os dias do cartão** vale a partir da próxima fatura. As antigas guardam as datas que tinham (`past` no cartão).
- **Cartões, contas, categorias e metas** são arquivados, nunca apagados. O arquivado sai das opções de novos lançamentos e continua nos antigos. As regras do Firestore também impedem a exclusão.
- **Metas**: guardar dinheiro não é despesa; reduz o excedente livre do mês.

## Dois aparelhos ao mesmo tempo

- Cada alteração entra em uma fila no aparelho e é enviada em uma transação, que compara o que a pessoa viu, o que ela mudou e o que está no servidor (`merge.ts`).
- Campos diferentes são combinados. O mesmo campo mudado pelos dois nunca é decidido pelo app: a alteração espera, e um aviso no topo pede a escolha.
- Cada pagamento é um documento próprio, então pagamentos simultâneos se somam. Se passarem do total da fatura, o app pergunta antes de gravar (`check.ts`).

## O que fica no aparelho

- Uma cópia dos dados e a fila de envio, em IndexedDB (`vault.ts`). O cache do Firestore fica só na memória.
- **Sair**, trocar de conta ou perder o acesso apaga tudo, em todas as abas. Sair avisa se algo ainda não foi enviado.
- **Aparelho compartilhado**, na tela de entrada, não guarda nada em disco e encerra o acesso ao fechar a aba.
- Quem perde o acesso enquanto o aparelho está sem internet ainda vê a cópia local até a próxima conexão.

## Backup

Restaurar confere o arquivo inteiro antes de gravar e mostra o que vai mudar. Registros que só existem no app não são apagados. A gravação é feita em lotes; se um falhar, os anteriores são desfeitos. Se a conexão cair de vez, os dois aparelhos mostram que a restauração está incompleta, e quem começou pode terminar ou desfazer.

## Código

| Pasta | Papel |
|---|---|
| `src/domain` | Regras e cálculos, sem interface. `ledger.ts` calcula, `commands.ts` valida e altera |
| `src/data` | Persistência: `sync.ts` (fila e envio), `restore.ts`, `vault.ts`, `firebase.ts` (real) e `localStore.ts` (desenvolvimento) |
| `src/pages`, `src/ui`, `src/app` | Telas, componentes e estrutura |
| `firestore.rules` | Quem acessa e o que pode ser gravado |

O formato dos registros está em dois lugares que precisam andar juntos: `src/domain/schema.ts` (app e backup) e `firestore.rules` (servidor). As categorias iniciais também: `src/domain/seed.ts` e a função `builtIn` das regras. No Firestore, as revisões de uma repetição ficam em documentos próprios (`revisions`), porque as regras não conseguem conferir uma lista longa.

Ao mudar o formato dos dados, mantenha a leitura dos documentos antigos e aumente `SCHEMA_VERSION` em `src/domain/backup.ts`.

## Desenvolvimento

```bash
npm install
npm run dev:local    # dados só no navegador, sem login
npm test             # cálculos e validações
npm run test:e2e     # fluxos pela interface (requer Playwright)
npm run test:rules   # regras de segurança (requer firebase-tools e Java)
npm run test:sync    # Gui e Tati ao mesmo tempo, contra os emuladores
npm run test:restore # backup e restauração com falhas, contra os emuladores
```
