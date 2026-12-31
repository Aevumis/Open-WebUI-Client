import React from "react";
import {
  ActivityIndicator,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useTheme } from "../lib/theme";

/** Text button, at least 44pt tall so it is easy to hit. */
export function LinkButton({
  label,
  onPress,
  danger,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const C = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 8,
        justifyContent: "center",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: danger ? C.danger : C.accent, fontWeight: "600" }}>{label}</Text>
    </TouchableOpacity>
  );
}

export function PrimaryButton({
  label,
  onPress,
  busy,
  style,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const C = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy, disabled: !!busy }}
      disabled={busy}
      onPress={onPress}
      style={[
        {
          minHeight: 44,
          paddingHorizontal: 16,
          borderRadius: 10,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: C.button,
        },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={C.onButton} />
      ) : (
        <Text style={{ color: C.onButton, fontWeight: "700" }}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

export function ScreenHeader({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children?: React.ReactNode;
}) {
  const C = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 8,
        borderBottomWidth: 1,
        borderBottomColor: C.separator,
      }}
    >
      <LinkButton label="‹ Back" accessibilityLabel="Back" onPress={onBack} />
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={{ flex: 1, fontSize: 17, fontWeight: "700", color: C.text, marginHorizontal: 4 }}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}
