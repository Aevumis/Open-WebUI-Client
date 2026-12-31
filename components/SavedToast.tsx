import React from "react";
import { Text, TouchableOpacity, View } from "react-native";
import type { ToastConfigParams } from "react-native-toast-message";
import { useTheme } from "../lib/theme";
import { LinkButton } from "./ui";

/** Shown after a download, see lib/downloads.ts. */
export function SavedToast({
  text1,
  text2,
  props,
}: ToastConfigParams<{ onOpen: () => void; onShare: () => void }>) {
  const C = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        width: "92%",
        maxWidth: 480,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 14,
        paddingRight: 6,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: C.border,
        backgroundColor: C.card,
        elevation: 4,
      }}
    >
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`${text1}: ${text2}. Open`}
        onPress={props.onOpen}
        style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ color: C.text, fontWeight: "700" }}>{text1}</Text>
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: C.muted, fontSize: 12 }}>
          {text2}
        </Text>
      </TouchableOpacity>
      <LinkButton label="Share" onPress={props.onShare} />
      <LinkButton label="Open" onPress={props.onOpen} />
    </View>
  );
}
