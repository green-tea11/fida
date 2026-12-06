import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { layout, radius, space } from '../../theme/tokens';
import { AppText } from './AppText';

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

/**
 * Нижний лист: появляется снизу, закрывается тапом по затемнению.
 * Единственный плавающий элемент кроме поля ввода, поэтому у него есть тень.
 */
export function Sheet({ visible, onClose, title, children }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {visible ? (
        <KeyboardAvoidingView
          style={styles.fill}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={StyleSheet.absoluteFill}>
            <Pressable
              style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Закрыть"
            />
          </Animated.View>
          <View style={styles.dock} pointerEvents="box-none">
            <Animated.View
              entering={SlideInDown.duration(260)}
              exiting={SlideOutDown.duration(180)}
              style={[
                styles.sheet,
                {
                  backgroundColor: colors.raised,
                  paddingBottom: Math.max(insets.bottom, space.lg) + space.sm,
                  shadowColor: colors.shadow,
                },
              ]}
              accessibilityViewIsModal
            >
              <View style={[styles.grabber, { backgroundColor: colors.control }]} />
              {title ? (
                <AppText variant="section" style={styles.title}>
                  {title}
                </AppText>
              ) : null}
              {children}
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dock: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: layout.maxReadable,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: space.md },
  title: { paddingHorizontal: space.md, paddingBottom: space.sm },
});
