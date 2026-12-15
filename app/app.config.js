// Completa o app.json com os IDs reais do AdMob, que chegam por variável de ambiente só no
// build de release (secrets do repositório). Sem eles (forks, builds locais, CI de PR), o app
// usa os IDs de teste do Google, para que builds de terceiros não exibam anúncios da conta oficial.
// https://developers.google.com/admob/android/test-ads
const GOOGLE_TEST_ANDROID_APP_ID = "ca-app-pub-3940256099942544~3347511713";

module.exports = ({ config }) => {
  const androidAppId = process.env.ADMOB_ANDROID_APP_ID || GOOGLE_TEST_ANDROID_APP_ID;
  return {
    ...config,
    plugins: (config.plugins ?? []).map((plugin) =>
      Array.isArray(plugin) && plugin[0] === "react-native-google-mobile-ads"
        ? [plugin[0], { ...plugin[1], androidAppId }]
        : plugin,
    ),
  };
};
