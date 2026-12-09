import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme';

/**
 * The primary control of the whole app. Three states:
 * idle (tap to talk), listening (pulsing, tap or silence to stop), busy.
 */
export function MicButton({
  listening,
  disabled,
  onPress,
  onLongPress,
}: {
  listening: boolean;
  disabled?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}): React.ReactElement {
  const theme = useTheme();
  const pulse = useRef(new Animated.Value(0)).current;
  const loop = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (listening) {
      loop.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        ]),
      );
      loop.current.start();
    } else {
      loop.current?.stop();
      pulse.setValue(0);
    }
    return () => loop.current?.stop();
  }, [listening, pulse]);

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] });

  return (
    <View style={styles.wrap}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ring,
          {
            backgroundColor: listening ? theme.accent : theme.surfaceAlt,
            opacity: listening ? ringOpacity : 0,
            transform: [{ scale: ringScale }],
          },
        ]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={listening ? 'Stop listening' : 'Speak to Kit'}
        accessibilityHint="Tap to start talking, tap again to send"
        accessibilityState={{ disabled, busy: listening }}
        disabled={disabled}
        onPress={onPress}
        onLongPress={onLongPress}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: listening ? theme.accent : theme.surface,
            borderColor: listening ? theme.accent : theme.border,
            opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.glyph,
            { backgroundColor: listening ? theme.accentText : theme.text },
            listening ? styles.glyphStop : null,
          ]}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', height: 168 },
  ring: { position: 'absolute', width: 132, height: 132, borderRadius: 66 },
  button: {
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  // A calm waveform-ish mark rather than a literal microphone glyph.
  glyph: { width: 26, height: 34, borderRadius: 13 },
  glyphStop: { width: 26, height: 26, borderRadius: 6 },
});
