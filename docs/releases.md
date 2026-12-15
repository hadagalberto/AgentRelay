# Builds e releases

O workflow [`release.yml`](../.github/workflows/release.yml) compila o **APK Android** e empacota o **CLI** (`agentrelay`) nos runners do GitHub. Em repositório público os runners padrão são gratuitos.

| Quando | O que acontece |
| - | - |
| Pull request que mexe em `app/`, `bridge/` ou `scripts/` | Gera o APK e o `.tgz` do CLI como *artifacts* do run (aba Actions) |
| Push na `main` que **muda a versão** em `app/app.json` | Release completo: APK, **GitHub Release** (o workflow cria a tag `v<versão>`) e CLI no npm |
| Push na `main` com uma versão de `bridge/package.json` que **ainda não está no npm** | Publica só o CLI no npm e cria a tag `cli-v<versão>` |
| Push na `main` sem versão nova | Nada é publicado |
| Push de uma tag `v*` ou `cli-v*` feita à mão | Mesmo efeito: completo (`v*`) ou só o CLI (`cli-v*`) |
| Manual (Actions > Build e release > Run workflow) | Campo **release**: `nenhum` só gera os artifacts; `cli` publica o CLI; `completo` faz o release completo com a versão do `app/app.json`. Publicação manual só a partir da `main` |

As tags criadas pelo próprio workflow não disparam outro run, então nada é publicado duas vezes.

## Publicar uma versão

O jeito mais simples é não criar tag nenhuma: suba a versão num PR e faça o merge.

- **Release completo (APK + CLI):** mude `expo.version` em `app/app.json` (e, por consistência, `version` em `app/package.json` e `bridge/package.json`). No merge, o workflow cria a tag `v<versão>` e o Release.
- **Só o CLI:** mude `version` em `bridge/package.json`. No merge, o workflow publica no npm e cria a tag `cli-v<versão>`.
- **Publicar a versão atual sem mudar nada:** Actions > Build e release > Run workflow na `main`, com release `completo` ou `cli`. O `completo` só aceita uma tag `v<versão>` que já exista se ela apontar para o commit atual da `main` (serve para completar um release que falhou no meio); em outro commit, suba a versão.

Ainda dá para criar a tag à mão, se preferir:

```bash
git tag v0.1.0
git push origin v0.1.0
```

No release completo, a versão (da tag ou do `app.json`) é aplicada no app e no CLI pelo `scripts/set-version.mjs`. Versões com hífen (ex.: `0.2.0-beta.1`) viram *pre-release* e vão para a tag `next` do npm. O `versionCode` do Android é o número do run, então sempre cresce.

## Publicar o CLI no npm (para `npm install -g @hadagalberto.junior/agentrelay`)

O pacote se chama `@hadagalberto.junior/agentrelay` (o npm recusou `agentrelay` por ser parecido com `agent-relay`). O comando instalado continua sendo `agentrelay`. O pacote fica no escopo do usuário do npm.

O workflow publica com **Trusted Publishing** (OIDC): o GitHub Actions prova ao npm que o pacote veio deste repositório, sem token guardado em secret, e o npm gera a *provenance* automaticamente.

O npm só deixa cadastrar o Trusted Publisher num pacote que já existe. Por isso a primeira versão sai à mão, uma vez:

1. No seu PC, publique uma versão inicial direto do código:

   ```bash
   git clone https://github.com/hadagalberto/AgentRelay.git
   cd AgentRelay/bridge
   npm ci
   npm version 0.0.1 --no-git-tag-version
   npm login
   npm publish --access public
   ```

   (Se a primeira versão for uma pré-release, use `npm publish --access public --tag next`.)

2. Em [npmjs.com](https://www.npmjs.com/package/@hadagalberto.junior/agentrelay), abra **Settings** do pacote e, em **Trusted Publisher**, escolha **GitHub Actions** e preencha:

   | Campo | Valor |
   | - | - |
   | Organization or user | `hadagalberto` |
   | Repository | `AgentRelay` |
   | Workflow filename | `release.yml` |
   | Environment name | (vazio) |

   Deixe a publicação (`npm publish`) permitida. Pelo terminal, o equivalente é `npm trust github @hadagalberto.junior/agentrelay --file release.yml --repo hadagalberto/AgentRelay --allow-publish` (precisa de um npm recente, 11.15 ou mais novo, e 2FA ligada na conta).

3. Opcional, mas recomendado: na mesma página, em **Publishing access**, marque *Require two-factor authentication and disallow tokens*. O Trusted Publishing continua funcionando.

Daí em diante a publicação é automática. No release completo o npm é publicado num job próprio, logo que o CLI fica pronto, sem esperar o APK. O passo do npm não bloqueia o Release: depois de cada publicação, confira o resultado do passo "Publicar no npm" no Actions e a versão em `npm view @hadagalberto.junior/agentrelay version`. Se nada for publicado pelo workflow em até 2 dias depois do cadastro, a configuração expira; aí é só cadastrar de novo.

Alternativa: se existir o secret `NPM_TOKEN`, o workflow usa esse token (serve para a primeira publicação sem passar pelo PC). Apague-o depois de cadastrar o Trusted Publisher.

Enquanto o pacote não está no npm, o CLI instala pelo link do Release: `npm install -g https://github.com/hadagalberto/AgentRelay/releases/download/v0.1.0/agentrelay-cli-0.1.0.tgz`.

## Chave de assinatura do APK (recomendado)

Sem configuração, o APK sai assinado com a chave de debug do template. A chave do projeto só é usada em releases completos; APKs de PR sempre usam a de debug. Ele instala normalmente, mas qualquer pessoa tem essa chave. Para assinar com uma chave sua (e poder publicar na Play Store no futuro):

1. Gere a keystore uma vez, no seu PC (precisa de um JDK):

   ```bash
   keytool -genkeypair -v -keystore agentrelay.keystore -alias agentrelay \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Converta para base64:

   - Linux: `base64 -w0 agentrelay.keystore > keystore.b64` (macOS: `base64 -i agentrelay.keystore > keystore.b64`)
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("agentrelay.keystore")) > keystore.b64`

3. Crie o environment `release` em **Settings > Environments > New environment** (o primeiro release completo também o cria, sem regras). Nele:

   - Em **Deployment branches and tags**, escolha *Selected branches and tags* e adicione a branch `main` e a regra de tag `v*`.
   - Em **Environment secrets**, crie:

   | Secret | Valor |
   | - | - |
   | `ANDROID_KEYSTORE_BASE64` | conteúdo do `keystore.b64` |
   | `ANDROID_KEYSTORE_PASSWORD` | senha da keystore |
   | `ANDROID_KEY_ALIAS` | `agentrelay` |
   | `ANDROID_KEY_PASSWORD` | senha da chave |

   Só o job `sign` usa esse environment, e ele só roda em release completo. O build do APK e do AAB acontece antes, em outro job, sem acesso à keystore; builds de PR nunca chegam ao `sign`.

   > Se esses secrets ainda estão em **Repository secrets** (configuração antiga), o release continua funcionando, mas qualquer job do repositório consegue lê-los. Recrie-os no environment `release` e apague os do repositório.

   > Depois de apagar os secrets do repositório, um release a partir de uma tag que aponta para um commit anterior a essa mudança roda o workflow antigo, que não usa o environment, e sai com a chave de debug. Para publicar de novo uma versão antiga, suba a versão num commit novo da `main`.

Guarde a keystore num lugar seguro: sem ela não dá para publicar atualizações com a mesma chave. Nunca faça commit dela.

> Ao trocar da chave de debug para a sua, o Android não deixa atualizar por cima: desinstale a versão antiga uma vez.

## IDs do AdMob

Os IDs reais do AdMob não ficam no código. O job `android` do release lê dois secrets do repositório (Settings > Secrets and variables > Actions):

| Secret | Valor |
|---|---|
| `ADMOB_ANDROID_APP_ID` | App ID do AdMob (`ca-app-pub-…~…`) |
| `ADMOB_BANNER_ID` | bloco do banner da lista de sessões (`ca-app-pub-…/…`) |

O `app/app.config.js` usa o primeiro no manifesto e o Metro embute o segundo no bundle (como `EXPO_PUBLIC_ADMOB_BANNER_ID`). Sem os secrets (forks, builds locais, CI de PR), o app usa os [IDs de teste do Google](https://developers.google.com/admob/android/test-ads), então builds de terceiros não exibem anúncios da conta oficial.

## AAB para a Google Play

No release completo, com a keystore configurada, o workflow também gera o **AAB** assinado com a chave do projeto. Ele fica só como *artifact* do run, com o nome `play-aab`, na aba Actions. Não entra no GitHub Release. Baixe esse arquivo e envie na Play Console (**Produção > Criar nova versão**). O `versionCode` é o número do run, então cada release sai com um código maior que o anterior.
