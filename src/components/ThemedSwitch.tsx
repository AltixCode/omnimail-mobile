import React from "react";
import { Switch } from "react-native";
import { useTheme } from "../context/ThemeContext";

/** A switch that can also be seen while it is off, in light and dark. */
export function ThemedSwitch({ label, value, disabled, onChange }: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors } = useTheme();
  return (
    <Switch
      accessibilityLabel={label}
      // On iOS the switch aligns itself to the top of its row by default.
      style={{ alignSelf: "center" }}
      value={value}
      disabled={disabled}
      onValueChange={onChange}
      trackColor={{ false: colors.textMuted, true: colors.primary }}
      thumbColor="#FFFFFF"
      // Not the track colour: iOS shows it as a rim around the track.
      ios_backgroundColor={colors.surface}
    />
  );
}
