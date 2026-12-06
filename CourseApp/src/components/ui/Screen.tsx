import React from 'react';
import { RefreshControl, ScrollView, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Edge, SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { ArrowLeft, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { layout, space, type as typeScale } from '../../theme/tokens';
import { AppText } from './AppText';
import { Header } from './Header';
import { IconButton } from './IconButton';

export interface ScreenProps {
  title?: string;
  subtitle?: string;
  /** back — стрелка назад, close — крестик для модальных экранов, none — без кнопки. */
  nav?: 'back' | 'close' | 'none';
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  edges?: Edge[];
  contentStyle?: StyleProp<ViewStyle>;
  footer?: React.ReactNode;
  /**
   * Крупный заголовок засечками в начале содержимого; в шапку он переезжает, когда его пролистали.
   * По умолчанию — у разделов; у модальных редакторов (nav="close") шапка обычная.
   */
  largeTitle?: boolean;
  children: React.ReactNode;
}

/** Сколько нужно пролистать, чтобы крупный заголовок ушёл под шапку. */
const LARGE_TITLE_SWAP = 44;

/** Каркас экрана: безопасные зоны, шапка, колонка не шире 720 pt на планшете и в браузере. */
export function Screen({
  title,
  subtitle,
  nav = 'back',
  headerLeft,
  headerRight,
  scroll = true,
  refreshing,
  onRefresh,
  edges = ['top', 'left', 'right'],
  contentStyle,
  footer,
  largeTitle,
  children,
}: ScreenProps) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const [offset, setOffset] = React.useState(0);
  const scrolled = offset > 4;
  const large = Boolean(title) && scroll && (largeTitle ?? nav !== 'close');
  const headerTitle = large && offset < LARGE_TITLE_SWAP ? undefined : title;

  const left =
    headerLeft ??
    (nav === 'none' ? null : (
      <IconButton
        icon={nav === 'close' ? X : ArrowLeft}
        label={nav === 'close' ? 'Закрыть' : 'Назад'}
        onPress={() => navigation.goBack()}
      />
    ));

  const body = scroll ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.content, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onScroll={(event) => setOffset(event.nativeEvent.contentOffset.y)}
      scrollEventThrottle={32}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.muted} />
        ) : undefined
      }
    >
      <View style={styles.column}>
        {large ? (
          <View style={styles.largeTitle}>
            <AppText style={[typeScale.pageTitle, { color: colors.text }]} accessibilityRole="header" numberOfLines={3}>
              {title}
            </AppText>
            {subtitle ? (
              <AppText variant="small" tone="muted">
                {subtitle}
              </AppText>
            ) : null}
          </View>
        ) : null}
        {children}
      </View>
    </ScrollView>
  ) : (
    <View style={[styles.flex, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.ground }]} edges={edges}>
      {title !== undefined || left || headerRight ? (
        <Header
          title={headerTitle}
          subtitle={large ? undefined : subtitle}
          left={left}
          right={headerRight}
          bordered={scrolled}
        />
      ) : null}
      {body}
      {footer}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: space.xxxl * 2, alignItems: 'center' },
  column: { width: '100%', maxWidth: layout.maxReadable },
  largeTitle: { gap: space.xs, paddingTop: space.xs, paddingBottom: space.xl },
});
