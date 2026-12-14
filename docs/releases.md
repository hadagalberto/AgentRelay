# Builds e releases

O workflow [`release.yml`](../.github/workflows/release.yml) compila o **APK Android** e empacota o **CLI** (`agentrelay`) nos runners do GitHub. Em repositório público os runners padrão são gratuitos.

| Quando | O que acontece |
| - | - |
| Pull request que mexe em `app/`, `bridge/` ou `scripts/` | Gera o APK e o `.tgz` do CLI como *artifacts* do run (aba Actions) |
| Push de uma tag `v*` | Gera tudo e cria um **GitHub Release** com o APK e o `.tgz`; publica no npm se houver `NPM_TOKEN` |
| Manual (Actions > Build e release > Run workflow) | Gera os artifacts (APK com a chave de debug), sem publicar nada, mesmo se você escolher uma tag |

## Publicar uma versão

```bash
git tag v0.1.0
git push origin v0.1.0
```

A versão vem da tag (aplicada no app e no CLI pelo `scripts/set-version.mjs`). Tags com hífen (ex.: `v0.2.0-beta.1`) viram *pre-release* e vão para a tag `next` do npm. O `versionCode` do Android é o número do run, então sempre cresce.

## Publicar o CLI no npm (para `npm install -g agentrelay`)

1. Crie uma conta em [npmjs.com](https://www.npmjs.com/) e um token **Granular Access Token** com permissão de publicar pacotes (ou "Automation").
2. Em **Settings > Secrets and variables > Actions**, crie o secret `NPM_TOKEN` com esse token.
3. A próxima tag publica `agentrelay` no npm com *provenance*.

Sem o `NPM_TOKEN`, o CLI fica só no Release e instala pelo link: `npm install -g https://github.com/hadagalberto/AgentRelay/releases/download/v0.1.0/agentrelay-0.1.0.tgz`.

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
