// AdMob (conta hadagalberto.tec). Antes de qualquer anúncio, pede o consentimento do
// usuário pelo UMP do Google (obrigatório na UE/Reino Unido e em alguns estados dos EUA)
// e só inicializa o SDK se o consentimento permitir.
import mobileAds, { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus, TestIds } from "react-native-google-mobile-ads";
import { create } from "zustand";

export const useAds = create<{ ready: boolean; privacyOptions: boolean }>(() => ({ ready: false, privacyOptions: false }));

/** Em desenvolvimento usa os blocos de teste do Google, para não gerar cliques inválidos. */
export const BANNER_UNIT_ID = __DEV__ ? TestIds.ADAPTIVE_BANNER : "ca-app-pub-7290497423353678/9632846690";

let started: Promise<void> | undefined;

export function initAds(): Promise<void> {
  started ??= (async () => {
    try {
      await AdsConsent.gatherConsent();
    } catch {
      // Sem rede ou formulário indisponível: segue com o consentimento que já existir.
    }
    try {
      const info = await AdsConsent.getConsentInfo();
      useAds.setState({
        privacyOptions: info.privacyOptionsRequirementStatus === AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
      });
      if (!info.canRequestAds) return;
      await mobileAds().initialize();
      useAds.setState({ ready: true });
    } catch {
      // Anúncio nunca pode derrubar o app.
    }
  })();
  return started;
}

/** Deixa o usuário rever ou mudar o consentimento (exigido quando o UMP diz que é necessário). */
export async function showAdPrivacyOptions(): Promise<void> {
  try {
    await AdsConsent.showPrivacyOptionsForm();
    const info = await AdsConsent.getConsentInfo();
    // Se o usuário retirou o consentimento, o banner some na hora.
    if (!info.canRequestAds) return useAds.setState({ ready: false });
    if (!useAds.getState().ready) {
      await mobileAds().initialize();
      useAds.setState({ ready: true });
    }
  } catch {
    /* formulário indisponível */
  }
}
