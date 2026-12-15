// AdMob (conta hadagalberto.tec). Antes de qualquer anúncio, pede o consentimento do
// usuário pelo UMP do Google (obrigatório na UE/Reino Unido e em alguns estados dos EUA)
// e só inicializa o SDK se o consentimento permitir.
import mobileAds, { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus, TestIds } from "react-native-google-mobile-ads";
import { Platform } from "react-native";
import { create } from "zustand";

export const useAds = create<{ ready: boolean; privacyOptions: boolean }>(() => ({ ready: false, privacyOptions: false }));

/** Em desenvolvimento usa os blocos de teste do Google, para não gerar cliques inválidos. */
export const BANNER_UNIT_ID = __DEV__ ? TestIds.ADAPTIVE_BANNER : "ca-app-pub-7290497423353678/9632846690";

/** Ainda sem App ID do AdMob para iOS: lá o SDK não pode ser inicializado. */
const SUPPORTED = Platform.OS === "android";

let started: Promise<void> | undefined;
/** Muda a cada revisão de consentimento: uma inicialização antiga não pode mais ligar o banner. */
let consentEpoch = 0;

/** Pode ser chamada de novo (ex.: app voltou ao primeiro plano): só refaz o trabalho se ainda não ficou pronto. */
export function initAds(): Promise<void> {
  if (!SUPPORTED || useAds.getState().ready) return Promise.resolve();
  started ??= (async () => {
    const epoch = consentEpoch;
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
      if (epoch === consentEpoch) useAds.setState({ ready: true });
    } catch {
      // Anúncio nunca pode derrubar o app.
    } finally {
      started = undefined; // só guarda a tentativa em andamento; `ready` evita refazer após o sucesso
    }
  })();
  return started;
}

/** Deixa o usuário rever ou mudar o consentimento (exigido quando o UMP diz que é necessário). */
export async function showAdPrivacyOptions(): Promise<void> {
  if (!SUPPORTED) return;
  const epoch = ++consentEpoch;
  try {
    await AdsConsent.showPrivacyOptionsForm();
    const info = await AdsConsent.getConsentInfo();
    // Se a nova escolha não permite mais pedir anúncios, o banner some na hora. Recusar só a
    // personalização mantém canRequestAds=true: aí o SDK passa a servir anúncios não personalizados.
    if (!info.canRequestAds) return useAds.setState({ ready: false });
    if (!useAds.getState().ready) {
      await mobileAds().initialize();
      if (epoch === consentEpoch) useAds.setState({ ready: true });
    }
  } catch {
    // Formulário indisponível: o consentimento não mudou, então refaz a inicialização que esta
    // revisão invalidou (depois que a tentativa em andamento terminar).
    void Promise.resolve(started).finally(() => void initAds());
  }
}
