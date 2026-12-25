import React, { useEffect, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, Text } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Button } from "../src/components/Button";
import { FormScreen } from "../src/components/FormParts";
import { useTheme } from "../src/context/ThemeContext";
import { api } from "../src/services/api";
import { errorMessage, toast } from "../src/services/feedback";
import { openServerFile } from "../src/services/serverFile";

/** One text view cannot hold a mail with big attachments; the shared file has all of it. */
const SHOWN = 60_000;

export default function SourceScreen() {
  const { id, subject } = useLocalSearchParams<{ id: string; subject?: string }>();
  const { colors } = useTheme();
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.messages.source(id).then(
      (text) => current && setSource(text),
      (err) => current && setError(errorMessage(err)),
    );
    return () => void (current = false);
  }, [id]);

  const share = async () => {
    try {
      const file = { id: `source-${id}`, filename: `${subject || "message"}.eml`, contentType: "message/rfc822" };
      await openServerFile(`/api/messages/${encodeURIComponent(id)}/source?download=1`, file, "share");
    } catch (err) {
      toast.error("Sharing failed", { description: errorMessage(err) });
    }
  };

  return (
    <FormScreen title="Original message">
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text>
      ) : source === null ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          <Button title="Share as .eml file" variant="secondary" onPress={() => void share()} style={{ marginBottom: 16 }} />
          <ScrollView horizontal>
            <Text
              selectable
              style={{ color: colors.textPrimary, fontSize: 12, lineHeight: 18, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) }}
            >
              {source.slice(0, SHOWN)}
            </Text>
          </ScrollView>
          {source.length > SHOWN ? (
            <Text style={{ color: colors.textSecondary, marginTop: 12 }}>
              Only the beginning is shown. The shared file has all of it.
            </Text>
          ) : null}
        </>
      )}
    </FormScreen>
  );
}
