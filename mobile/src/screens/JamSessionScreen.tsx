import React, { useState } from "react";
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
import { Plus, Radio, Users, X } from "lucide-react-native";
import { kuroApi } from "../api/client";
import { jamClient } from "../services/jamClient";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";

interface JamSessionModalProps {
  visible: boolean;
  onClose: () => void;
}

export const JamSessionModal: React.FC<JamSessionModalProps> = ({
  visible,
  onClose,
}) => {
  const jamRoom = useAppStore((s) => s.jamRoom);
  const currentTrack = useAppStore((s) => s.currentTrack);
  const [roomName, setRoomName] = useState("Late Night OLED Jam");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);

  const handleCreate = async () => {
    setBusy(true);
    try {
      const created = await kuroApi.createJamRoom(roomName.trim() || "Kuro Jam");
      jamClient.connect(created.room_code);
      if (currentTrack) {
        setTimeout(() => jamClient.playTrack(currentTrack), 400);
      }
    } catch {
      Alert.alert("Jam Error", "Could not create Jam room. Check server connection.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      Alert.alert("Invalid Code", "Enter a 6-character Jam room code.");
      return;
    }
    setBusy(true);
    try {
      await kuroApi.getJamRoom(code);
      jamClient.connect(code);
      setJoinCode("");
    } catch {
      Alert.alert("Not Found", `No active Jam room found for code ${code}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Radio size={20} color={theme.colors.accent.success} />
            <Text style={styles.title}>Jam Session</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={10}>
            <X size={22} color={theme.colors.text.primary} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {jamRoom ? (
            <View style={styles.card}>
              <View style={styles.liveRow}>
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>LIVE ROOM • {jamRoom.room_code}</Text>
              </View>
              <Text style={styles.roomName}>{jamRoom.name}</Text>
              <Text style={styles.roomSub}>Host: {jamRoom.host_username}</Text>

              <View style={styles.participantsBox}>
                <Users size={15} color={theme.colors.text.secondary} />
                <Text style={styles.participantsText}>
                  {jamRoom.participant_count} listening:{" "}
                  {jamRoom.participants.map((p) => p.username).join(", ") || "Connecting..."}
                </Text>
              </View>

              {jamRoom.current_track && (
                <View style={styles.nowBox}>
                  <Text style={styles.nowLabel}>SYNCED TRACK</Text>
                  <Text style={styles.nowTitle}>{jamRoom.current_track.title}</Text>
                  <Text style={styles.nowArtist}>{jamRoom.current_track.artist}</Text>
                </View>
              )}

              {currentTrack && (
                <Pressable
                  onPress={() => jamClient.addToQueue(currentTrack)}
                  style={styles.secondaryBtn}
                >
                  <Plus size={16} color={theme.colors.text.primary} />
                  <Text style={styles.secondaryBtnText}>
                    Queue &ldquo;{currentTrack.title}&rdquo; in Jam
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => jamClient.disconnect()}
                style={styles.leaveBtn}
              >
                <Text style={styles.leaveBtnText}>Leave Jam Session</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Start a Listen-Together Room</Text>
                <Text style={styles.cardSub}>
                  Share a real-time WebSocket playback queue with anyone on your Kuro server.
                </Text>
                <TextInput
                  value={roomName}
                  onChangeText={setRoomName}
                  placeholder="Room Name"
                  placeholderTextColor={theme.colors.text.muted}
                  style={styles.input}
                />
                <Pressable onPress={handleCreate} disabled={busy} style={styles.primaryBtn}>
                  {busy ? (
                    <ActivityIndicator color={theme.colors.bg.base} />
                  ) : (
                    <Text style={styles.primaryBtnText}>Create Jam Room</Text>
                  )}
                </Pressable>
              </View>

              <View style={styles.card}>
                <Text style={styles.cardTitle}>Join with Room Code</Text>
                <TextInput
                  value={joinCode}
                  onChangeText={setJoinCode}
                  placeholder="e.g. A7K9P2"
                  placeholderTextColor={theme.colors.text.muted}
                  autoCapitalize="characters"
                  maxLength={8}
                  style={styles.input}
                />
                <Pressable onPress={handleJoin} disabled={busy} style={styles.secondaryBtn}>
                  <Text style={styles.secondaryBtnText}>Join Jam</Text>
                </Pressable>
              </View>
            </>
          )}
        </ScrollView>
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
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glass.borderSubtle,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
  },
  body: {
    padding: 18,
    gap: 16,
  },
  card: {
    backgroundColor: theme.colors.bg.elevated,
    borderRadius: theme.radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    gap: 10,
  },
  cardTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h3,
  },
  cardSub: {
    color: theme.colors.text.secondary,
    fontSize: 13,
  },
  input: {
    backgroundColor: theme.colors.bg.base,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    color: theme.colors.text.primary,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  primaryBtn: {
    backgroundColor: theme.colors.text.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 13,
    alignItems: "center",
  },
  primaryBtnText: {
    color: theme.colors.bg.base,
    fontWeight: "700",
    fontSize: 14,
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: theme.colors.glass.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    paddingVertical: 12,
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontWeight: "600",
    fontSize: 14,
  },
  liveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.accent.success,
  },
  liveText: {
    color: theme.colors.accent.success,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  roomName: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  roomSub: {
    color: theme.colors.text.secondary,
    fontSize: 13,
  },
  participantsBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg.base,
  },
  participantsText: {
    flex: 1,
    color: theme.colors.text.secondary,
    fontSize: 12,
  },
  nowBox: {
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.glass.surface,
  },
  nowLabel: {
    color: theme.colors.text.muted,
    ...theme.typography.micro,
    marginBottom: 4,
  },
  nowTitle: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
  },
  nowArtist: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
  leaveBtn: {
    paddingVertical: 12,
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(239, 68, 68, 0.14)",
    alignItems: "center",
  },
  leaveBtnText: {
    color: theme.colors.accent.danger,
    fontWeight: "700",
    fontSize: 13,
  },
});
