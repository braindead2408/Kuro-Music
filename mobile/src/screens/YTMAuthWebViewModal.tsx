import React, { useEffect, useRef, useState } from "react";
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
import { CheckCircle2, Lock, RotateCcw, X } from "lucide-react-native";
import { WebView, WebViewMessageEvent } from "react-native-webview";
import {
  clearNativeWebViewCookies,
  getNativeWebViewCookies,
  hasNativeCookieBridge,
} from "../../modules/kuro-cookie-bridge";
import { kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { ytmDirect } from "../services/ytmDirect";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";

interface YTMAuthWebViewModalProps {
  visible: boolean;
  onClose: () => void;
  onConnected?: () => void;
}

const GOOGLE_SIGNIN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F&hl=en";

const CAPTURE_SESSION_JS = `
  (function() {
    try {
      var c = document.cookie || '';
      var hasSapisid = c.indexOf('SAPISID=') !== -1 || c.indexOf('__Secure-3PAPISID=') !== -1;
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
        hasAuth: hasSapisid || loggedIn,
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

function mergeSessionHeaders(...sources: (string | null | undefined)[]): string {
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

function hasCompleteAuthTokens(raw: string): boolean {
  const hasSapisid =
    /(?:^|;\s*)(?:__Secure-3PAPISID|SAPISID|__Secure-1PAPISID)=/.test(raw);
  const hasSid = /(?:^|;\s*)(?:__Secure-3PSID|SID|HSID|SSID)=/.test(raw);
  return hasSapisid && hasSid;
}

export const YTMAuthWebViewModal: React.FC<YTMAuthWebViewModalProps> = ({
  visible,
  onClose,
  onConnected,
}) => {
  const activeTheme = useTheme();
  const webViewRef = useRef<WebView>(null);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);
  const setYtmSession = useAppStore((s) => s.setYtmSession);

  const [detectedUA, setDetectedUA] = useState<string | undefined>(undefined);
  const [detectedAuthUser, setDetectedAuthUser] = useState<string>("0");
  const [webSourceUrl, setWebSourceUrl] = useState<string>(GOOGLE_SIGNIN_URL);
  const [saving, setSaving] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);

  const lastAttemptedTokenRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      lastAttemptedTokenRef.current = null;
      setSaving(false);
      setSessionReady(false);
    }
  }, [visible]);

  const completeConnection = async (
    mergedTokens: string,
    userAgent?: string,
    authUser = "0",
    silentOnFailure = false
  ) => {
    if (saving) return;
    setSaving(true);
    try {
      let accountLabel = "YouTube Music Account";
      if (isStandaloneYtm) {
        const res = await ytmDirect.connectAccount(mergedTokens, userAgent, authUser);
        setYtmSession(res.session);
        accountLabel = res.status.account_label ?? accountLabel;
      } else {
        const status = await kuroApi.connectYtmAuth(mergedTokens, userAgent, authUser);
        setYtmAuthState(status.connected, status.account_label);
        accountLabel = status.account_label ?? accountLabel;
      }

      if (!mountedRef.current) return;
      setSessionReady(true);
      Alert.alert("YouTube Music Connected", `Signed in as ${accountLabel}`);
      onConnected?.();
      onClose();
    } catch (err: unknown) {
      if (!silentOnFailure && mountedRef.current) {
        const apiDetail = (err as { response?: { data?: { detail?: string } } })?.response
          ?.data?.detail;
        const msg =
          apiDetail ??
          (err instanceof Error
            ? err.message
            : "Please finish signing into your Google account and try again.");
        Alert.alert("Sign-In Incomplete", msg);
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const tryCaptureAndConnect = async (
    fallbackInline = "",
    ua?: string,
    authUser = "0",
    silentOnFailure = true
  ) => {
    if (saving || !visible) return;
    const nativeYtm = await getNativeWebViewCookies("https://music.youtube.com");
    const nativeYt = await getNativeWebViewCookies("https://www.youtube.com");
    const merged = mergeSessionHeaders(nativeYt, nativeYtm, fallbackInline);

    if (!merged || !hasCompleteAuthTokens(merged)) {
      if (!silentOnFailure) {
        Alert.alert(
          "Sign In Required",
          "Complete Google sign-in above first, then tap Connect."
        );
      }
      return;
    }

    if (silentOnFailure && lastAttemptedTokenRef.current === merged) {
      return;
    }
    lastAttemptedTokenRef.current = merged;
    setSessionReady(true);
    await completeConnection(merged, ua ?? detectedUA, authUser, silentOnFailure);
  };

  const handleMessage = async (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        hasAuth?: boolean;
        loggedIn?: boolean;
        authUser?: string;
        cookies?: string;
        userAgent?: string;
        url?: string;
      };
      if (msg.type !== "kuro_ytm_session") return;
      if (msg.userAgent) setDetectedUA(msg.userAgent);
      if (msg.authUser) setDetectedAuthUser(msg.authUser);

      const isOnYtm = (msg.url ?? "").startsWith("https://music.youtube.com");
      if (isOnYtm && (msg.loggedIn || msg.hasAuth)) {
        await tryCaptureAndConnect(
          msg.cookies ?? "",
          msg.userAgent,
          msg.authUser ?? "0",
          true
        );
      }
    } catch {
      // Ignore unrelated WebView messages
    }
  };

  const handleResetSignIn = async () => {
    lastAttemptedTokenRef.current = null;
    setSessionReady(false);
    await clearNativeWebViewCookies();
    setWebSourceUrl(`${GOOGLE_SIGNIN_URL}&_r=${Date.now()}`);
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
            <Text style={styles.title}>Sign in to YouTube Music</Text>
          </View>
          <View style={styles.headerRight}>
            <Pressable onPress={handleResetSignIn} hitSlop={10} style={styles.iconBtn}>
              <RotateCcw size={17} color={theme.colors.text.secondary} />
            </Pressable>
            <Pressable
              onPress={() => tryCaptureAndConnect("", detectedUA, detectedAuthUser, false)}
              disabled={saving}
              style={[
                styles.syncBtn,
                sessionReady && { backgroundColor: theme.colors.accent.success },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={theme.colors.bg.base} />
              ) : (
                <Text style={styles.syncBtnText}>Connect</Text>
              )}
            </Pressable>
          </View>
        </View>

        {!nativeReady && (
          <View style={[styles.banner, { backgroundColor: "rgba(245, 158, 11, 0.14)" }]}>
            <Text style={[styles.bannerText, { color: theme.colors.accent.warning }]}>
              Rebuild the app with native modules enabled for automatic 1-click Google sign-in.
            </Text>
          </View>
        )}

        {(saving || sessionReady) && (
          <View style={styles.banner}>
            {saving ? (
              <ActivityIndicator size="small" color={theme.colors.accent.success} />
            ) : (
              <CheckCircle2 size={16} color={theme.colors.accent.success} />
            )}
            <Text style={styles.bannerText}>
              {saving
                ? "Linking your YouTube Music account..."
                : "Google account detected! Finishing connection..."}
            </Text>
          </View>
        )}

        <WebView
          ref={webViewRef}
          source={{ uri: webSourceUrl }}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScript={CAPTURE_SESSION_JS}
          onNavigationStateChange={(nav) => {
            if (!nav.loading && nav.url.startsWith("https://music.youtube.com")) {
              webViewRef.current?.injectJavaScript(CAPTURE_SESSION_JS);
            }
          }}
          onLoadEnd={() => {
            webViewRef.current?.injectJavaScript(CAPTURE_SESSION_JS);
          }}
          onMessage={handleMessage}
          style={{ flex: 1, backgroundColor: activeTheme.colors.bg.base }}
        />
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
});
