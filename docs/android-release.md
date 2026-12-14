# Builds e releases do app Android

O workflow [`android.yml`](../.github/workflows/android.yml) compila o APK nos runners do GitHub. Em repositório público os runners padrão são gratuitos.

| Quando | O que acontece |
| - | - |
| Pull request que mexe em `app/` | Gera o APK e anexa como *artifact* do run (aba Actions) |
| Push de uma tag `v*` | Gera o APK e cria um **GitHub Release** com ele |
| Manual (Actions > Android APK > Run workflow) | Gera o APK como artifact |

## Publicar uma versão

```bash
git tag v0.1.0
git push origin v0.1.0
```

Tags com hífen (ex.: `v0.2.0-beta.1`) viram *pre-release*. O `versionCode` do Android é o número do run, então sempre cresce.

## Chave de assinatura (recomendado)

Sem configuração, o APK sai assinado com a chave de debug do template. Ele instala normalmente, mas qualquer pessoa tem essa chave. Para assinar com uma chave sua (e poder publicar na Play Store no futuro):

1. Gere a keystore uma vez, no seu PC (precisa de um JDK):

   ```bash
   keytool -genkeypair -v -keystore agentrelay.keystore -alias agentrelay \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Converta para base64:

   - Linux/macOS: `base64 -w0 agentrelay.keystore > keystore.b64` (no macOS, sem `-w0`)
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("agentrelay.keystore")) > keystore.b64`

3. Em **Settings > Secrets and variables > Actions** do repositório, crie:

   | Secret | Valor |
   | - | - |
   | `ANDROID_KEYSTORE_BASE64` | conteúdo do `keystore.b64` |
   | `ANDROID_KEYSTORE_PASSWORD` | senha da keystore |
   | `ANDROID_KEY_ALIAS` | `agentrelay` |
   | `ANDROID_KEY_PASSWORD` | senha da chave |

Guarde a keystore num lugar seguro: sem ela não dá para publicar atualizações assinadas com a mesma chave. Nunca faça commit dela.

> Ao trocar da chave de debug para a sua, o Android não deixa atualizar por cima: desinstale a versão antiga uma vez.
