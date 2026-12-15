import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { Button, SectionTitle } from "@/components/ui";
import { parsePairingLink } from "@/lib/hosts";
import { useStore } from "@/lib/store";
import { makeStyles, useColors } from "@/lib/theme";

/**
 * Pareia um PC. Abre também pelo link agentrelay://pair?... (QR lido pela
 * câmera do sistema), que chega aqui como parâmetros da rota.
 */
export default function Pair() {
  const styles = useStyles();
  const colors = useColors();
  const params = useLocalSearchParams<{ token?: string; url?: string | string[]; name?: string }>();
  const addHost = useStore((s) => s.addHost);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [link, setLink] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualToken, setManualToken] = useState("");
  const handled = useRef(false);

  const finish = async (data: { name: string; token: string; urls: string[] }) => {
    if (handled.current) return;
    handled.current = true;
    try {
      const h = await addHost(data);
      Alert.alert("PC pareado", `${h.name} adicionado. Conectando…`);
      router.dismissTo("/");
    } catch (e: any) {
      handled.current = false;
      Alert.alert("Erro", String(e?.message ?? e));
    }
  };

  // Chegou pelo deep link.
  useEffect(() => {
    if (params.token && params.url) {
      const urls = (Array.isArray(params.url) ? params.url : [params.url]).filter((u) => /^wss?:\/\//.test(u));
      if (urls.length) finish({ name: params.name || "PC", token: params.token, urls });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.token]);

  const fromLink = (text: string) => {
    const parsed = parsePairingLink(text);
    if (!parsed) {
      Alert.alert("Link inválido", "Cole o link agentrelay://pair?... que o agentrelay mostra no terminal.");
      return;
    }
    finish(parsed);
  };

  const startScan = async () => {
    if (!permission?.granted) {
      const r = await requestPermission();
      if (!r.granted) return;
    }
    setScanning(true);
  };

  if (scanning) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000" }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => {
            if (handled.current) return;
            const parsed = parsePairingLink(data);
            if (parsed) {
              setScanning(false);
              finish(parsed);
            }
          }}
        />
        <View style={styles.scanFooter}>
          <Text style={styles.scanText}>Aponte para o QR code mostrado pelo agentrelay no terminal</Text>
          <Button title="Cancelar" kind="secondary" onPress={() => setScanning(false)} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, gap: 8 }} keyboardShouldPersistTaps="handled">
      <Text style={styles.p}>
        No PC, rode <Text style={styles.code}>agentrelay</Text> (instale com{" "}
        <Text style={styles.code}>npm install -g agentrelay</Text>). Ele mostra um QR code e um link de pareamento.
      </Text>
      <Button title="📷 Ler QR code" onPress={startScan} />

      <SectionTitle>Ou cole o link</SectionTitle>
      <TextInput
        style={styles.input}
        value={link}
        onChangeText={setLink}
        placeholder="agentrelay://pair?..."
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          title="Colar"
          kind="secondary"
          style={{ flex: 1 }}
          onPress={async () => setLink(await Clipboard.getStringAsync())}
        />
        <Button title="Parear" style={{ flex: 2 }} onPress={() => fromLink(link)} disabled={!link.trim()} />
      </View>

      <SectionTitle>Ou configure à mão</SectionTitle>
      <TextInput
        style={styles.input}
        value={manualUrl}
        onChangeText={setManualUrl}
        placeholder="ws://100.x.y.z:8787 ou wss://pc.tailnet.ts.net"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <TextInput
        style={styles.input}
        value={manualToken}
        onChangeText={setManualToken}
        placeholder="Token (em ~/.agentrelay/config.json)"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Button
        title="Adicionar"
        kind="secondary"
        disabled={!/^wss?:\/\//.test(manualUrl.trim()) || !manualToken.trim()}
        onPress={() => finish({ name: "PC", urls: [manualUrl.trim()], token: manualToken.trim() })}
      />
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  p: { color: colors.text, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  code: { fontFamily: "monospace", color: colors.accent },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    color: colors.text,
    fontSize: 14,
  },
  scanFooter: { position: "absolute", bottom: 40, left: 16, right: 16, gap: 12 },
  scanText: { color: "#fff", textAlign: "center", fontSize: 15, textShadowColor: "#000", textShadowRadius: 4 },
}));
