import { useState } from "react";
import { View } from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { BANNER_UNIT_ID, useAds } from "@/lib/ads";

/** Banner discreto, ancorado. Some sozinho se não houver consentimento ou anúncio para mostrar. */
export function AdBanner() {
  const ready = useAds((s) => s.ready);
  const [failed, setFailed] = useState(false);
  if (!ready || failed) return null;
  return (
    <View style={{ alignItems: "center" }}>
      <BannerAd
        unitId={BANNER_UNIT_ID}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        onAdFailedToLoad={() => setFailed(true)}
      />
    </View>
  );
}
