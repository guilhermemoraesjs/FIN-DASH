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
- **Essencial ou Outras** (`need`) não depende da categoria. Despesa antiga, sem escolha gravada, usa a sugestão da categoria e só muda no banco se alguém a editar.
- **Renda extra** (`extra.ts`): necessidade = despesas previstas − receitas previsíveis. Vale a maior entre a necessidade e a meta voluntária. Uber, plantões e as fontes marcadas como renda extra não são previsíveis: diminuem o que falta, não a necessidade.
- **Ganhos** de Uber e plantão são entradas comuns, lidas pelas duas telas, e por isso contam uma vez só.
- **Uber** (`extra.ts`): `amount` é o valor bruto, que vale em Entradas e na meta de renda extra. `fuel` é a gasolina daquele dia, só informativa: serve para o líquido e as médias e nunca muda o saldo. Registros antigos com `costs` guardam o líquido em `amount` e continuam como estavam.
- **Gasolina** (`fuel.ts`): cada abastecimento é uma despesa da categoria `exp-gasolina`, criada no primeiro deles, com `liters` em mililitros. É o único registro que tira dinheiro. A aba usa a data do abastecimento; no cartão, a despesa pesa no mês da fatura, como as outras compras.
- **Compras** (`shopping.ts`): lista mensal do casal, fora de todo cálculo. Marcar um item muda só o item. A despesa nasce apenas quando o formulário de Saídas é concluído, na mesma gravação que marca o item, com o id derivado dele (`compra-…`). A despesa pode ser um lançamento ou uma repetição (`linked.ts`): a transação que grava lê os dois lugares, e se um deles já existir a segunda é recusada, sem como insistir, mesmo que o item tenha sido apagado.
- **Uber e abastecimentos** são sempre do Gui, mesmo quando a Tati registra.
- **Metas do mês** ficam em `plans`, um documento por mês, e não passam para o seguinte. Só o valor padrão do plantão continua até ser trocado.
- **Hoje** (`today.ts`) só lê o `Ledger`, sempre no mês atual. As contas vêm de `bills`, onde a compra no cartão existe apenas dentro da fatura. Atrasadas de meses anteriores aparecem na agenda e ficam fora da conta do mês.
- **Disponível após compromissos** = recebido − pago − guardado em metas (menos o retirado no mês) − a pagar no mês. Não é saldo de banco.
- **O dia** é o de Brasília em qualquer aparelho (`dates.ts`).
- **Fontes de nome livre** são categorias de entrada. O mesmo nome, mesmo com outra grafia, usa a mesma fonte.

## Versões e novidades

O número, o texto e o histórico ficam em `src/domain/releases.json`, dentro do próprio app. Nada disso é gravado no Firestore.

1. Depois que uma versão estiver publicada, a primeira mudança no app abre a próxima: `npm run versao -- nova 1.1 "Título"`. A anterior recebe a data em que foi publicada. Se ela ainda não foi, `npm run versao -- datar` completa a data depois; sem isso, a conferência não passa. Cada versão vai à `main` separada, uma por vez.
2. Descreva no arquivo só o que foi feito.
3. `npm run versao -- verificar origin/main` falha se o app mudou sem versão nova ou se o texto de uma versão publicada foi alterado. O GitHub faz a mesma conferência em cada pull request para a `main`.

Quem define se é produção, prévia ou desenvolvimento é a Vercel, na compilação (`VERCEL_ENV`). Só a produção anuncia novidades. O app aberto consulta `/version.json`, que acompanha cada publicação, para oferecer a atualização. O que cada pessoa já viu fica no aparelho.

## Dois aparelhos ao mesmo tempo

- Cada alteração entra em uma fila no aparelho e é enviada em uma transação, que compara o que a pessoa viu, o que ela mudou e o que está no servidor (`merge.ts`).
- Campos diferentes são combinados. O mesmo campo mudado pelos dois nunca é decidido pelo app: a alteração espera, e um aviso no topo pede a escolha.
- Cada pagamento é um documento próprio, então pagamentos simultâneos se somam. Se passarem do total da fatura, o app pergunta antes de gravar (`check.ts`).

## O que fica no aparelho

- Uma cópia dos dados e a fila de envio, em IndexedDB (`vault.ts`). O cache do Firestore fica só na memória.
- **Sair**, trocar de conta ou perder o acesso apaga tudo, em todas as abas. Sair avisa se algo ainda não foi enviado.
- A entrada é igual em todo aparelho, e a base é uma só (`households/gui-tati`). A cópia local só adianta a abertura e o uso sem internet.
- Navegador que não deixa guardar nada, como algumas janelas privadas: funciona só na memória, avisa para não fechar antes do envio e não restaura backup.
- Quem perde o acesso enquanto o aparelho está sem internet ainda vê a cópia local até a próxima conexão.

## Backup

Restaurar confere o arquivo inteiro antes de gravar e mostra o que vai mudar. Registros que só existem no app não são apagados. A gravação é feita em lotes; se um falhar, os anteriores são desfeitos. Se a conexão cair de vez, os dois aparelhos mostram que a restauração está incompleta, e quem começou pode terminar ou desfazer.

## Publicar regras novas

Regras primeiro, site depois. As regras atuais aceitam tudo o que a versão anterior grava. Enquanto elas não forem publicadas, o app funciona sem o que depende delas (classificação gravada, plantões e metas de renda extra) e avisa em Planejamento › Renda extra. A gasolina do dia de Uber e os litros do abastecimento não têm esse modo: sem as regras novas, o servidor recusa o registro que os traz, e o app avisa. A lista de compras também depende das regras novas: até lá, a aba abre com um aviso e nada mais muda. Depois de publicar, recarregue o app.

## Código

| Pasta | Papel |
|---|---|
| `src/domain` | Regras e cálculos, sem interface. `ledger.ts` calcula, `commands.ts` valida e altera |
| `src/data` | Persistência: `sync.ts` (fila e envio), `restore.ts`, `vault.ts`, `firebase.ts` (real) e `localStore.ts` (desenvolvimento) |
| `src/pages`, `src/ui`, `src/app` | Telas, componentes e estrutura |
| `src/styles` | `tokens.css` tem todas as cores, espaços e raios, nos temas escuro e claro. `app.css` só usa esses valores |
| `marca` | Símbolo e logotipo em SVG, para fundo escuro e claro. No app, a marca está em `src/ui/Logo.tsx` |
| `firestore.rules` | Quem acessa e o que pode ser gravado |

O formato dos registros está em dois lugares que precisam andar juntos: `src/domain/schema.ts` (app e backup) e `firestore.rules` (servidor). As categorias iniciais também: `src/domain/seed.ts` e a função `builtIn` das regras. No Firestore, as revisões de uma repetição ficam em documentos próprios (`revisions`), porque as regras não conseguem conferir uma lista longa.

Ao mudar o formato dos dados, mantenha a leitura dos documentos antigos e aumente `SCHEMA_VERSION` em `src/domain/backup.ts`.

## Desenvolvimento

```bash
npm install
npm run dev:local    # dados só no navegador, sem login
npm test             # cálculos e validações
npm run test:e2e     # fluxos pela interface (requer Playwright)
npm run test:versions # novidades em produção e na prévia
npm run test:rules   # regras de segurança (requer firebase-tools e Java)
npm run test:sync    # Gui e Tati ao mesmo tempo, contra os emuladores
npm run test:race    # a mesma compra registrada pelos dois, em todas as combinações
npm run test:restore # backup e restauração com falhas, contra os emuladores
```
