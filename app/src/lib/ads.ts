// Anúncios: na web (e em testes) não há SDK do AdMob, então tudo aqui é vazio.
// A implementação de verdade está em ads.native.ts.
import { create } from "zustand";

export const useAds = create<{ ready: boolean; privacyOptions: boolean }>(() => ({ ready: false, privacyOptions: false }));

export async function initAds(): Promise<void> {}

export async function showAdPrivacyOptions(): Promise<void> {}

export const BANNER_UNIT_ID = "";
