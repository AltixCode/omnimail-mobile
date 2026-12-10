import React, { useRef } from "react";
import { Animated, PanResponder, View, Text, StyleSheet } from "react-native";
import { AlarmClock, Archive, Mail, ShieldAlert, Star, Trash2 } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { usePreferences } from "../context/PreferencesContext";
import { SwipeSpec, swipeSpec } from "../services/swipe";
import { MessageCard } from "./MessageCard";
import { MessageListItem } from "../types";

/** Must be referentially stable, or every row re-renders on every change. */
export interface RowActions {
  open: (message: MessageListItem) => void;
  longPress: (message: MessageListItem) => void;
  toggleStar: (message: MessageListItem) => void;
  toggleSelect: (id: string) => void;
  swipe: (action: SwipeSpec["action"], message: MessageListItem) => void;
}

interface SwipeableMessageRowProps {
  message: MessageListItem;
  selectMode: boolean;
  selected: boolean;
  /** Deleting asks first, so the row must not slide away before the answer. */
  confirmsDelete: boolean;
  actions: RowActions;
}

const ICONS = {
  archive: Archive,
  trash: Trash2,
  spam: ShieldAlert,
  read: Mail,
  star: Star,
  snooze: AlarmClock,
};

const SWIPE_THRESHOLD = 80;

function SwipeableMessageRowImpl({
  message,
  selectMode,
  selected,
  confirmsDelete,
  actions,
}: SwipeableMessageRowProps) {
  const { colors } = useTheme();
  const { preferences } = usePreferences();
  const translateX = useRef(new Animated.Value(0)).current;

  // A scheduled message is not in a mailbox yet, so mailbox actions cannot apply.
  const specFor = (action: typeof preferences.swipeLeft) =>
    message.isScheduled ? null : swipeSpec(action, message);
  const left = specFor(preferences.swipeLeft);
  const right = specFor(preferences.swipeRight);

  // The responder is created once, so it reads the current props through a ref;
  // closing over them would act on the first render's mode and callbacks.
  const latest = useRef({ selectMode, left, right, confirmsDelete, message, actions });
  latest.current = { selectMode, left, right, confirmsDelete, message, actions };

  const settle = () =>
    Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) => {
        const { selectMode, left, right } = latest.current;
        if (selectMode || !(gesture.dx < 0 ? left : right)) return false;
        return (
          Math.abs(gesture.dx) > 12 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5
        );
      },
      onPanResponderMove: (_, gesture) => {
        const spec = gesture.dx < 0 ? latest.current.left : latest.current.right;
        translateX.setValue(spec ? gesture.dx : 0);
      },
      onPanResponderRelease: (_, gesture) => {
        const spec = gesture.dx < 0 ? latest.current.left : latest.current.right;
        if (!spec || Math.abs(gesture.dx) < SWIPE_THRESHOLD) {
          settle();
          return;
        }
        const run = () => latest.current.actions.swipe(spec.action, latest.current.message);
        const asksFirst = spec.action === "trash" && latest.current.confirmsDelete;
        if (!spec.removesRow || asksFirst) {
          settle();
          run();
          return;
        }
        Animated.timing(translateX, {
          toValue: gesture.dx < 0 ? -500 : 500,
          duration: 180,
          useNativeDriver: true,
        }).start(() => {
          translateX.setValue(0);
          run();
        });
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  const background = (spec: SwipeSpec | null, side: "left" | "right") => {
    if (!spec) return null;
    const Icon = ICONS[spec.action];
    return (
      <View
        style={[
          styles.actionBg,
          side === "left" ? styles.actionLeft : styles.actionRight,
          { backgroundColor: colors[spec.tone] },
        ]}
      >
        <Icon size={20} color="#FFFFFF" />
        <Text style={styles.actionLabel}>{spec.label}</Text>
      </View>
    );
  };

  return (
    <View style={styles.wrapper}>
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {/* Swiping right uncovers the left side, and the other way round. */}
        {background(right, "left")}
        {background(left, "right")}
      </View>
      <Animated.View
        style={{ transform: [{ translateX }] }}
        {...panResponder.panHandlers}
      >
        <MessageCard
          message={message}
          onPress={selectMode ? () => actions.toggleSelect(message.id) : () => actions.open(message)}
          onLongPress={() => actions.longPress(message)}
          onToggleStar={selectMode || message.isScheduled ? undefined : () => actions.toggleStar(message)}
          selectMode={selectMode}
          selected={selected}
          swipeActions={selectMode ? [] : [left, right].filter((spec) => spec !== null)}
          onSwipeAction={(action) => actions.swipe(action, message)}
        />
      </Animated.View>
    </View>
  );
}

export const SwipeableMessageRow = React.memo(SwipeableMessageRowImpl);

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
    overflow: "hidden",
  },
  actionBg: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "50%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionLabel: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  actionLeft: {
    left: 0,
    justifyContent: "flex-start",
    paddingLeft: 24,
  },
  actionRight: {
    right: 0,
    justifyContent: "flex-end",
    paddingRight: 24,
  },
});
