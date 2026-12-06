import React, { forwardRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, TextInputProps, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts, radius, space } from '../../theme/tokens';
import { AppText } from './AppText';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  hint?: string;
  error?: string | null;
  /** Высота многострочного поля в строках. */
  lines?: number;
}

export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField(
  { label, hint, error, lines, multiline, onFocus, onBlur, ...rest },
  ref,
) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.negative : focused ? colors.text : colors.control;
  const minHeight = multiline ? Math.max(1, lines ?? 4) * 22 + 24 : 50;

  return (
    <View style={styles.wrap}>
      {label ? (
        <AppText variant="label" tone="text">
          {label}
        </AppText>
      ) : null}
      <TextInput
        ref={ref}
        {...rest}
        multiline={multiline}
        placeholderTextColor={colors.faint}
        selectionColor={colors.accent}
        cursorColor={colors.text}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        accessibilityLabel={rest.accessibilityLabel ?? label}
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.raised,
            borderColor,
            minHeight,
            textAlignVertical: multiline ? 'top' : 'center',
          },
          Platform.OS === 'web' && ({ outlineStyle: 'none' } as object),
        ]}
      />
      {error ? (
        <AppText variant="meta" tone="negative">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="meta" tone="muted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  input: {
    borderWidth: 1,
    borderRadius: radius.field,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 22,
  },
});
