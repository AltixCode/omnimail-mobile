import { useRef, useState } from "react";
import { GestureResponderEvent, Platform, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { mailLayout } from "../services/mailView";

const MIN_HEIGHT = 300;

interface Props {
  html: string;
  backgroundColor: string;
  /** Returns true when the view itself should load the address. */
  onNavigate: (url: string) => boolean;
  /** The mail was zoomed: scroll the page by this much to stay at the same text. */
  onShift: (distance: number) => void;
}

/** One HTML mail, as tall as its content, inside a page that does the scrolling. */
export function MailBody({ html, backgroundColor, onNavigate, onShift }: Props) {
  const [height, setHeight] = useState(MIN_HEIGHT);
  const shown = useRef(MIN_HEIGHT);
  const [pinching, setPinching] = useState(false);
  const trackFingers = (event: GestureResponderEvent) => setPinching(event.nativeEvent.touches.length > 1);

  if (Platform.OS === "web") {
    return (
      <View style={styles.view}>
        <iframe
          srcDoc={html}
          style={{ width: "100%", minHeight: 240, border: "none", backgroundColor }}
          sandbox="allow-same-origin allow-popups"
        />
      </View>
    );
  }

  return (
    <View style={styles.view} onTouchStart={trackFingers} onTouchEnd={trackFingers} onTouchCancel={trackFingers}>
      <WebView
        originWhitelist={["*"]}
        source={{ html }}
        style={[styles.view, { height, backgroundColor }]}
        scalesPageToFit={false}
        // The view is as tall as the mail, so this only pans sideways and after a pinch.
        scrollEnabled
        bounces={false}
        overScrollMode="never"
        directionalLockEnabled
        // On Android this takes the whole touch away from the page, so only while two fingers are down.
        nestedScrollEnabled={pinching}
        setDisplayZoomControls={false}
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={(request) => onNavigate(request.url)}
        onMessage={(event) => {
          const layout = mailLayout(event.nativeEvent.data);
          if (!layout || layout.height === shown.current) return;
          shown.current = layout.height;
          setHeight(layout.height);
          if (layout.shift) onShift(layout.shift);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  view: {
    minHeight: MIN_HEIGHT,
    width: "100%",
  },
});
