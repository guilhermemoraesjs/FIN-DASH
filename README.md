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
- **Metas**: guardar dinheiro não é despesa; reduz o excedente livre do mês.

## Código

| Pasta | Papel |
|---|---|
| `src/domain` | Regras e cálculos, sem interface. `ledger.ts` calcula, `commands.ts` valida e altera |
| `src/data` | Persistência: `firebase.ts` (real) e `localStore.ts` (desenvolvimento) |
| `src/pages`, `src/ui`, `src/app` | Telas, componentes e estrutura |
| `firestore.rules` | Quem acessa e o que pode ser gravado |

Ao mudar o formato dos dados, mantenha a leitura dos documentos antigos e aumente `SCHEMA_VERSION` em `src/domain/backup.ts`.

## Desenvolvimento

```bash
npm install
npm run dev:local    # dados só no navegador, sem login
npm test             # cálculos e validações
npm run test:e2e     # fluxos pela interface (requer Playwright)
npm run test:rules   # regras de segurança (requer firebase-tools e Java)
npm run test:sync    # dois aparelhos contra os emuladores
```
