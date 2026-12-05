import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CheckCircle2, Lock, X } from "lucide-react-native";
import { WebView, WebViewMessageEvent } from "react-native-webview";
import { kuroApi } from "../api/client";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";

interface YTMAuthWebViewModalProps {
  visible: boolean;
  onClose: () => void;
  onConnected?: () => void;
}

const CAPTURE_COOKIE_JS = `
  (function() {
    try {
      var c = document.cookie || '';
      var hasAuth = c.indexOf('SAPISID=') !== -1 || c.indexOf('__Secure-3PAPISID=') !== -1 || c.indexOf('SID=') !== -1;
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'kuro_cookie_check',
        hasAuth: hasAuth,
        cookies: c,
        userAgent: navigator.userAgent,
        url: window.location.href
      }));
    } catch (e) {}
  })();
  true;
`;

export const YTMAuthWebViewModal: React.FC<YTMAuthWebViewModalProps> = ({
  visible,
  onClose,
  onConnected,
}) => {
  const webViewRef = useRef<WebView>(null);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);
  const [detectedCookies, setDetectedCookies] = useState<string | null>(null);
  const [detectedUA, setDetectedUA] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const submitCapturedCookies = async (cookies: string, userAgent?: string) => {
    if (saving) return;
    setSaving(true);
    try {
      const status = await kuroApi.connectYtmAuth(cookies, userAgent);
      setYtmAuthState(status.connected, status.account_label);
      Alert.alert(
        "YouTube Music Connected",
        `Synced account: ${status.account_label ?? "Google Account"}`
      );
      onConnected?.();
      onClose();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ??
        "Could not validate session cookies. Make sure you finished signing in.";
      Alert.alert("Sync Failed", msg);
    } finally {
      setSaving(false);
    }
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        hasAuth?: boolean;
        cookies?: string;
        userAgent?: string;
      };
      if (msg.type === "kuro_cookie_check" && msg.hasAuth && msg.cookies) {
        setDetectedCookies(msg.cookies);
        setDetectedUA(msg.userAgent);
      }
    } catch {
      // Ignore unrelated WebView messages
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={onClose} hitSlop={10}>
            <X size={22} color={theme.colors.text.primary} />
          </Pressable>
          <View style={styles.titleRow}>
            <Lock size={14} color={theme.colors.accent.success} />
            <Text style={styles.title}>Connect YouTube Music</Text>
          </View>
          <Pressable
            onPress={() => {
              if (detectedCookies) {
                submitCapturedCookies(detectedCookies, detectedUA);
              } else {
                webViewRef.current?.injectJavaScript(CAPTURE_COOKIE_JS);
              }
            }}
            disabled={saving}
            style={[
              styles.syncBtn,
              detectedCookies && { backgroundColor: theme.colors.accent.success },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={theme.colors.bg.base} />
            ) : (
              <Text style={styles.syncBtnText}>
                {detectedCookies ? "Sync Now" : "Check"}
              </Text>
            )}
          </Pressable>
        </View>

        {detectedCookies && (
          <View style={styles.banner}>
            <CheckCircle2 size={16} color={theme.colors.accent.success} />
            <Text style={styles.bannerText}>
              Google session detected! Tap &ldquo;Sync Now&rdquo; to encrypt &amp; store credentials on your server.
            </Text>
          </View>
        )}

        <WebView
          ref={webViewRef}
          source={{ uri: "https://music.youtube.com" }}
          incognito
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScript={CAPTURE_COOKIE_JS}
          onNavigationStateChange={() => {
            webViewRef.current?.injectJavaScript(CAPTURE_COOKIE_JS);
          }}
          onLoadEnd={() => {
            webViewRef.current?.injectJavaScript(CAPTURE_COOKIE_JS);
          }}
          onMessage={handleMessage}
          style={{ flex: 1, backgroundColor: theme.colors.bg.base }}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glass.borderSubtle,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
  },
  syncBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.text.primary,
  },
  syncBtnText: {
    color: theme.colors.bg.base,
    fontSize: 12,
    fontWeight: "700",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "rgba(34, 197, 94, 0.14)",
  },
  bannerText: {
    flex: 1,
    color: theme.colors.accent.success,
    fontSize: 12,
    fontWeight: "600",
  },
});
