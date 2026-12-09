import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CheckCircle2, ClipboardPaste, Globe, Lock, RotateCcw, X } from "lucide-react-native";
import { WebView, WebViewMessageEvent } from "react-native-webview";
import {
  clearNativeWebViewCookies,
  getNativeWebViewCookies,
  hasNativeCookieBridge,
} from "../../modules/kuro-cookie-bridge";
import { kuroApi } from "../api/client";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";

interface YTMAuthWebViewModalProps {
  visible: boolean;
  onClose: () => void;
  onConnected?: () => void;
}

const CAPTURE_SESSION_JS = `
  (function() {
    try {
      var c = document.cookie || '';
      var hasAuth = c.indexOf('SAPISID=') !== -1 || c.indexOf('__Secure-3PAPISID=') !== -1 || c.indexOf('SID=') !== -1;
      var loggedIn = false;
      var authUser = '0';
      if (window.ytcfg && typeof window.ytcfg.get === 'function') {
        loggedIn = Boolean(window.ytcfg.get('LOGGED_IN'));
        var idx = window.ytcfg.get('SESSION_INDEX');
        if (idx !== undefined && idx !== null && String(idx) !== '') {
          authUser = String(idx);
        }
      }
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'kuro_ytm_session',
        hasAuth: hasAuth || loggedIn,
        loggedIn: loggedIn,
        authUser: authUser,
        cookies: c,
        userAgent: navigator.userAgent,
        url: window.location.href
      }));
    } catch (e) {}
  })();
  true;
`;

function mergeCookieStrings(...sources: (string | null | undefined)[]): string {
  const map = new Map<string, string>();
  for (const src of sources) {
    if (!src) continue;
    for (const part of src.split(";")) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (k && v) {
        map.set(k, v);
      }
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function parseManualInput(raw: string): { cookies: string; authUser: string } {
  const trimmed = raw.trim();
  let authUser = "0";
  const authMatch = trimmed.match(/x-goog-authuser:\s*([^\r\n]+)/i);
  if (authMatch?.[1]) {
    authUser = authMatch[1].trim();
  }
  const cookieHeaderMatch = trimmed.match(/(?:^|\n)\s*cookie:\s*([^\r\n]+)/i);
  if (cookieHeaderMatch?.[1]) {
    return { cookies: cookieHeaderMatch[1].trim(), authUser };
  }
  return { cookies: trimmed, authUser };
}

export const YTMAuthWebViewModal: React.FC<YTMAuthWebViewModalProps> = ({
  visible,
  onClose,
  onConnected,
}) => {
  const activeTheme = useTheme();
  const webViewRef = useRef<WebView>(null);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);

  const [mode, setMode] = useState<"webview" | "paste">("webview");
  const [detectedCookies, setDetectedCookies] = useState<string | null>(null);
  const [detectedUA, setDetectedUA] = useState<string | undefined>(undefined);
  const [detectedAuthUser, setDetectedAuthUser] = useState<string>("0");
  const [manualInput, setManualInput] = useState("");
  const [saving, setSaving] = useState(false);

  const submitCookies = async (cookies: string, userAgent?: string, authUser = "0") => {
    if (saving) return;
    setSaving(true);
    try {
      const status = await kuroApi.connectYtmAuth(cookies, userAgent, authUser);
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

  const handleSyncFromWebView = async () => {
    setSaving(true);
    try {
      const nativeYtm = await getNativeWebViewCookies("https://music.youtube.com");
      const nativeYt = await getNativeWebViewCookies("https://www.youtube.com");
      const merged = mergeCookieStrings(nativeYt, nativeYtm, detectedCookies);
      if (!merged) {
        setSaving(false);
        webViewRef.current?.injectJavaScript(CAPTURE_SESSION_JS);
        Alert.alert(
          "Sign In Required",
          "Finish signing into your Google account on music.youtube.com first, then tap Sync Now."
        );
        return;
      }
      setSaving(false);
      await submitCookies(merged, detectedUA, detectedAuthUser);
    } catch {
      setSaving(false);
    }
  };

  const handleMessage = async (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        hasAuth?: boolean;
        authUser?: string;
        cookies?: string;
        userAgent?: string;
      };
      if (msg.type === "kuro_ytm_session") {
        if (msg.userAgent) setDetectedUA(msg.userAgent);
        if (msg.authUser) setDetectedAuthUser(msg.authUser);

        if (msg.hasAuth) {
          const nativeYtm = await getNativeWebViewCookies("https://music.youtube.com");
          const merged = mergeCookieStrings(nativeYtm, msg.cookies);
          if (merged) {
            setDetectedCookies(merged);
          }
        }
      }
    } catch {
      // Ignore unrelated WebView messages
    }
  };

  const handleClearSession = async () => {
    setDetectedCookies(null);
    await clearNativeWebViewCookies();
    webViewRef.current?.reload();
  };

  const nativeReady = hasNativeCookieBridge();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: activeTheme.colors.bg.base }]}>
        <View style={styles.header}>
          <Pressable onPress={onClose} hitSlop={10}>
            <X size={22} color={theme.colors.text.primary} />
          </Pressable>
          <View style={styles.titleRow}>
            <Lock size={14} color={theme.colors.accent.success} />
            <Text style={styles.title}>Connect YouTube Music</Text>
          </View>
          <View style={styles.headerRight}>
            <Pressable
              onPress={() => setMode((m) => (m === "webview" ? "paste" : "webview"))}
              hitSlop={10}
              style={styles.iconBtn}
            >
              {mode === "webview" ? (
                <ClipboardPaste size={18} color={theme.colors.text.secondary} />
              ) : (
                <Globe size={18} color={theme.colors.text.secondary} />
              )}
            </Pressable>
            {mode === "webview" && (
              <>
                <Pressable onPress={handleClearSession} hitSlop={10} style={styles.iconBtn}>
                  <RotateCcw size={17} color={theme.colors.text.secondary} />
                </Pressable>
                <Pressable
                  onPress={handleSyncFromWebView}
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
              </>
            )}
          </View>
        </View>

        {mode === "webview" ? (
          <>
            {!nativeReady && (
              <View style={[styles.banner, { backgroundColor: "rgba(245, 158, 11, 0.14)" }]}>
                <Text style={[styles.bannerText, { color: theme.colors.accent.warning }]}>
                  Install the latest preview APK for native HttpOnly cookie sync, or tap the paste icon above to paste cookies from browser DevTools.
                </Text>
              </View>
            )}

            {detectedCookies && (
              <View style={styles.banner}>
                <CheckCircle2 size={16} color={theme.colors.accent.success} />
                <Text style={styles.bannerText}>
                  Google session detected! Tap &ldquo;Sync Now&rdquo; to save encrypted credentials on your server.
                </Text>
              </View>
            )}

            <WebView
              ref={webViewRef}
              source={{ uri: "https://music.youtube.com" }}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
              javaScriptEnabled
              injectedJavaScript={CAPTURE_SESSION_JS}
              onNavigationStateChange={() => {
                webViewRef.current?.injectJavaScript(CAPTURE_SESSION_JS);
              }}
              onLoadEnd={() => {
                webViewRef.current?.injectJavaScript(CAPTURE_SESSION_JS);
              }}
              onMessage={handleMessage}
              style={{ flex: 1, backgroundColor: activeTheme.colors.bg.base }}
            />
          </>
        ) : (
          <ScrollView contentContainerStyle={styles.pasteBody} keyboardShouldPersistTaps="handled">
            <Text style={styles.pasteTitle}>Paste Cookie Header</Text>
            <Text style={styles.pasteDesc}>
              Open music.youtube.com in a desktop browser → DevTools → Network → copy the Cookie header (or raw request headers) from any /youtubei/v1 request and paste below.
            </Text>
            <TextInput
              value={manualInput}
              onChangeText={setManualInput}
              multiline
              placeholder="SAPISID=...; HSID=...; SSID=...; __Secure-3PSID=..."
              placeholderTextColor={theme.colors.text.muted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.pasteInput,
                {
                  backgroundColor: activeTheme.colors.bg.elevated,
                  borderColor: activeTheme.colors.glass.border,
                },
              ]}
            />
            <Pressable
              onPress={() => {
                const parsed = parseManualInput(manualInput);
                if (!parsed.cookies) {
                  Alert.alert("Missing Cookies", "Paste your YouTube Music cookie string first.");
                  return;
                }
                submitCookies(parsed.cookies, detectedUA, parsed.authUser);
              }}
              disabled={saving}
              style={[styles.pasteSubmitBtn, { backgroundColor: activeTheme.colors.accent.default }]}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.pasteSubmitText}>Connect YouTube Music</Text>
              )}
            </Pressable>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glass.borderSubtle,
    gap: 8,
  },
  titleRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 14.5,
    fontWeight: "700",
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.glass.surface,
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
  pasteBody: {
    padding: 20,
    gap: 12,
  },
  pasteTitle: {
    color: theme.colors.text.primary,
    fontSize: 18,
    fontWeight: "700",
  },
  pasteDesc: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  pasteInput: {
    minHeight: 150,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    padding: 12,
    color: theme.colors.text.primary,
    fontSize: 12.5,
    textAlignVertical: "top",
  },
  pasteSubmitBtn: {
    paddingVertical: 14,
    borderRadius: theme.radius.md,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  pasteSubmitText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});
