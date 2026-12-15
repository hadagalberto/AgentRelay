// AdMob (IDs reais só no build de release; veja app/app.config.js). Antes de qualquer anúncio, pede o consentimento do
// usuário pelo UMP do Google (obrigatório na UE/Reino Unido e em alguns estados dos EUA)
// e só inicializa o SDK se o consentimento permitir.
import mobileAds, { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus, TestIds } from "react-native-google-mobile-ads";
import { Platform } from "react-native";
import { create } from "zustand";

export const useAds = create<{ ready: boolean; privacyOptions: boolean }>(() => ({ ready: false, privacyOptions: false }));

/**
 * O bloco real chega no build de release (secret EXPO_PUBLIC_ADMOB_BANNER_ID, embutido pelo Metro).
 * Em desenvolvimento, forks e builds sem o secret, usa o bloco de teste do Google.
 */
const RELEASE_BANNER_ID = process.env.EXPO_PUBLIC_ADMOB_BANNER_ID;
export const BANNER_UNIT_ID = !__DEV__ && RELEASE_BANNER_ID ? RELEASE_BANNER_ID : TestIds.ADAPTIVE_BANNER;

/** Ainda sem App ID do AdMob para iOS: lá o SDK não pode ser inicializado. */
const SUPPORTED = Platform.OS === "android";

/**
 * Todo trabalho de consentimento passa por esta fila, um passo por vez: assim uma leitura antiga
 * nunca termina depois de uma revisão mais nova e religa o banner.
 */
let queue: Promise<void> = Promise.resolve();
function serial(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Lê o consentimento vigente e liga/desliga os anúncios conforme ele. Falhou a leitura: desliga. */
async function syncWithConsent(): Promise<void> {
  try {
    const info = await AdsConsent.getConsentInfo();
    useAds.setState({
      privacyOptions: info.privacyOptionsRequirementStatus === AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
    });
    if (!info.canRequestAds) return useAds.setState({ ready: false });
    if (!useAds.getState().ready) {
      await mobileAds().initialize();
      useAds.setState({ ready: true });
    }
  } catch {
    // Anúncio nunca pode derrubar o app; sem confirmação do consentimento, nada de banner.
    useAds.setState({ ready: false });
  }
}

/** Pode ser chamada de novo (ex.: app voltou ao primeiro plano): só refaz o trabalho se ainda não ficou pronto. */
export function initAds(): Promise<void> {
  if (!SUPPORTED || useAds.getState().ready) return Promise.resolve();
  return serial(async () => {
    if (useAds.getState().ready) return;
    try {
      await AdsConsent.gatherConsent();
    } catch {
      // Sem rede ou formulário indisponível: segue com o consentimento que já existir.
    }
    await syncWithConsent();
  });
}

/** Deixa o usuário rever ou mudar o consentimento (exigido quando o UMP diz que é necessário). */
export function showAdPrivacyOptions(): Promise<void> {
  if (!SUPPORTED) return Promise.resolve();
  return serial(async () => {
    try {
      await AdsConsent.showPrivacyOptionsForm();
    } catch {
      // Formulário indisponível: o consentimento continua o mesmo, mas é relido abaixo.
    }
    // Se a nova escolha não permite mais pedir anúncios, o banner some na hora. Recusar só a
    // personalização mantém canRequestAds=true: aí o SDK passa a servir anúncios não personalizados.
    await syncWithConsent();
  });
}
