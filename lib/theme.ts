import { useColorScheme } from "react-native";

const light = {
  bg: "#ffffff",
  card: "#f6f7f8",
  text: "#111111",
  muted: "#5f6670",
  border: "#dddfe3",
  separator: "#eceef0",
  /** Links and icons on the background. */
  accent: "#0a7ea4",
  /** Filled buttons, with onButton text. */
  button: "#0a7ea4",
  onButton: "#ffffff",
  danger: "#c4231c",
  userBubble: "#e9f2ff",
  code: "#eef0f3",
};

const dark: Theme = {
  bg: "#0d0f12",
  card: "#14181d",
  text: "#e6e6e6",
  muted: "#9aa4b2",
  border: "#2a2f36",
  separator: "#1b1f24",
  accent: "#4fb3d9",
  button: "#0a7ea4",
  onButton: "#ffffff",
  danger: "#ff7b72",
  userBubble: "#0f2a3d",
  code: "#1f2937",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}
