# Builds e releases

O workflow [`release.yml`](../.github/workflows/release.yml) compila o **APK Android** e empacota o **CLI** (`agentrelay`) nos runners do GitHub. Em repositório público os runners padrão são gratuitos.

| Quando | O que acontece |
| - | - |
| Pull request que mexe em `app/`, `bridge/` ou `scripts/` | Gera o APK e o `.tgz` do CLI como *artifacts* do run (aba Actions) |
| Push de uma tag `v*` | Gera tudo e cria um **GitHub Release** com o APK e o `.tgz`; publica o CLI no npm via Trusted Publishing |
| Push de uma tag `cli-v*` (ex.: `cli-v0.1.0`) | Só publica o CLI no npm, sem compilar o APK nem criar Release |
| Manual (Actions > Build e release > Run workflow) | Gera os artifacts (APK com a chave de debug), sem publicar nada, mesmo se você escolher uma tag |

## Publicar uma versão

```bash
git tag v0.1.0
git push origin v0.1.0
```

A versão vem da tag (aplicada no app e no CLI pelo `scripts/set-version.mjs`). Tags com hífen (ex.: `v0.2.0-beta.1`) viram *pre-release* e vão para a tag `next` do npm. O `versionCode` do Android é o número do run, então sempre cresce.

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

Da próxima tag em diante a publicação é automática. Numa tag `v*` o npm é publicado num job próprio, logo que o CLI fica pronto, sem esperar o APK. O passo do npm não bloqueia o Release: depois de cada tag, confira o resultado do passo "Publicar no npm" no Actions e a versão em `npm view @hadagalberto.junior/agentrelay version`. Se nenhuma tag publicar em até 2 dias depois do cadastro, a configuração expira; aí é só cadastrar de novo.

Alternativa: se existir o secret `NPM_TOKEN`, o workflow usa esse token (serve para a primeira publicação sem passar pelo PC). Apague-o depois de cadastrar o Trusted Publisher.

Enquanto o pacote não está no npm, o CLI instala pelo link do Release: `npm install -g https://github.com/hadagalberto/AgentRelay/releases/download/v0.1.0/agentrelay-cli-0.1.0.tgz`.

## Chave de assinatura do APK (recomendado)

Sem configuração, o APK sai assinado com a chave de debug do template. A chave do projeto só é usada em builds de tag; APKs de PR sempre usam a de debug. Ele instala normalmente, mas qualquer pessoa tem essa chave. Para assinar com uma chave sua (e poder publicar na Play Store no futuro):

1. Gere a keystore uma vez, no seu PC (precisa de um JDK):

   ```bash
   keytool -genkeypair -v -keystore agentrelay.keystore -alias agentrelay \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Converta para base64:

   - Linux: `base64 -w0 agentrelay.keystore > keystore.b64` (macOS: `base64 -i agentrelay.keystore > keystore.b64`)
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("agentrelay.keystore")) > keystore.b64`

3. Em **Settings > Secrets and variables > Actions**, crie:

   | Secret | Valor |
   | - | - |
   | `ANDROID_KEYSTORE_BASE64` | conteúdo do `keystore.b64` |
   | `ANDROID_KEYSTORE_PASSWORD` | senha da keystore |
   | `ANDROID_KEY_ALIAS` | `agentrelay` |
   | `ANDROID_KEY_PASSWORD` | senha da chave |

Guarde a keystore num lugar seguro: sem ela não dá para publicar atualizações com a mesma chave. Nunca faça commit dela.

> Ao trocar da chave de debug para a sua, o Android não deixa atualizar por cima: desinstale a versão antiga uma vez.
